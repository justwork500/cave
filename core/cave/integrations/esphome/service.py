"""ESPHome devices over the native API: entities come from the device and states are pushed as they change.

Each attached device keeps one live session, reconnected with a backoff. The encryption key is never logged,
put in an error or returned.
"""

import asyncio
import logging
from collections.abc import Callable, Coroutine
from typing import Any

from cave.credentials import Credentials
from cave.integrations.base import Device, Found, Pairing, PairingError
from cave.integrations.esphome.session import (
    COMMANDS,
    Connect,
    EncryptionRequired,
    EspEntity,
    EspInfo,
    EspSession,
    WrongKey,
    connect,
)
from cave.integrations.http import NOT_RESPONDING
from cave.state import Entity, StateMachine

log = logging.getLogger(__name__)
BACKOFF = (5, 10, 20, 40, 60)  # seconds before each retry; the last repeats
CONTROLLABLE = {"switch", "light", "number", "select", "button", "cover", "lock"}
NOT_ESPHOME = "This doesn't look like an ESPHome device."


class EsphomeIntegration:
    domain = "esphome"
    title = "ESPHome"
    pairing: Pairing = "key"
    pairing_hint = "The API encryption key from the device's YAML (api: encryption: key). Leave it empty if the device has none."

    def __init__(self, states: StateMachine, credentials: Credentials, connect: Connect = connect, *,
                 save_settings: Callable[[str, dict[str, Any]], None] | None = None) -> None:
        self.states, self.credentials, self.connect = states, credentials, connect
        self.save_settings = save_settings  # (mac, settings): keeps the entity list so tiles survive a restart
        self._saved: dict[str, list[dict[str, Any]]] = {}  # mac -> the entity list last saved
        self._devices: dict[str, Device] = {}
        self._entities: dict[str, dict[str, EspEntity]] = {}  # mac -> entity id -> entity, all ever seen
        self._keys: dict[str, dict[int, str]] = {}  # mac -> the live session's key -> entity id
        self._sessions: dict[str, EspSession] = {}
        self._stopped: dict[str, asyncio.Event] = {}  # mac -> set when its session stops
        self._tasks: dict[str, asyncio.Task[None]] = {}  # mac -> its reconnect loop, while run() runs
        self._later: set[asyncio.Task[None]] = set()
        self._running = False

    async def _try(self, host: str, key: str | None) -> EspInfo:
        session = self.connect(host, key)
        try:
            info, _ = await session.start(lambda *_: None, self._nothing)
            return info
        finally:
            await self._stop(session)

    @staticmethod
    async def _nothing() -> None:
        pass

    async def probe(self, host: str) -> Found | None:
        try:
            info = await self._try(host, None)
        except EncryptionRequired:
            return Found("", host, "ESPHome", "ESPHome device")  # the id is known after pairing
        except Exception:  # noqa: BLE001 - not an ESPHome device, or not answering
            return None
        return Found(info.mac, host, info.model, info.name)

    async def pair(self, host: str, secret: str | None) -> tuple[Found, dict[str, str]]:
        key = secret or None
        try:
            info = await self._try(host, key)
        except EncryptionRequired:
            raise PairingError("This device needs its encryption key.") from None
        except WrongKey:
            raise PairingError("That key didn't work. Copy it from the device's YAML (api: encryption: key).") from None
        except Exception:  # noqa: BLE001 - the library's text isn't shown
            raise PairingError(NOT_ESPHOME) from None
        if not info.mac:
            raise PairingError(NOT_ESPHOME)
        return Found(info.mac, host, info.model, info.name, {"encrypted": key is not None}), ({"key": key} if key else {})

    def attach(self, device: Device) -> None:
        mac = device.device_id
        self._devices[mac] = device
        known = self._entities.setdefault(mac, {})
        self._saved[mac] = device.settings.get("entities", [])
        for saved in self._saved[mac]:  # until the device connects, so one that's off still has its tiles
            entity, capability = saved["entity"], saved["capability"]
            if entity in known:
                continue
            self.states.register(Entity(entity, f"{device.name} {saved['name']}", None, capability))
            if capability in CONTROLLABLE:
                self.states.set_entity_handler(entity, self._handler)
            object_id = entity.removeprefix(f"{capability}.esphome_{mac}_")
            known[entity] = EspEntity(-1, capability, object_id, saved["name"], saved["attributes"])  # no live key
            self.states.set(entity, "unavailable", saved["attributes"])
        if self._running:
            self._tasks[mac] = asyncio.get_running_loop().create_task(self._keep(mac))

    def detach(self, device_id: str) -> None:
        self._devices.pop(device_id, None)
        self._saved.pop(device_id, None)
        self._keys.pop(device_id, None)
        self._stopped.pop(device_id, None)
        if task := self._tasks.pop(device_id, None):
            task.cancel()
        if session := self._sessions.pop(device_id, None):
            self._background(self._stop(session))
        for entity in self._entities.pop(device_id, {}):
            self.states.remove(entity)

    def _background(self, coro: Coroutine[Any, Any, None]) -> None:
        task = asyncio.get_running_loop().create_task(coro)
        self._later.add(task)
        task.add_done_callback(self._later.discard)

    @staticmethod
    async def _stop(session: EspSession) -> None:
        try:
            await session.stop()
        except Exception as e:  # noqa: BLE001 - type name only
            log.warning("ESPHome: closing a session failed (%s).", type(e).__name__)

    def _set(self, entity: str, value: str, changes: dict[str, Any] | None = None) -> None:
        current = self.states.get(entity)
        if current is None:  # it may have been detached meanwhile
            return
        self.states.set(entity, value, {**current.attributes, **(changes or {})})  # keep the attributes

    def _all_unavailable(self, mac: str) -> None:
        for entity in self._entities.get(mac, {}):
            self._set(entity, "unavailable")

    async def connect_device(self, device_id: str) -> bool:
        """One connection attempt. True when the device is connected and streaming states."""
        mac = device_id
        device = self._devices.get(mac)
        if device is None:
            return False
        if old := self._sessions.pop(mac, None):
            await self._stop(old)
        key = self.credentials.get("esphome", f"{mac}:key")
        if key is None and device.settings.get("encrypted"):
            log.warning("ESPHome %s: its saved key can't be read. Remove the device and add it again.", mac)
            self._all_unavailable(mac)
            return False
        session = self.connect(device.host, key)
        stopped = asyncio.Event()

        def on_state(k: int, value: str, changes: dict[str, Any]) -> None:
            if self._sessions.get(mac) is session and (entity := self._keys.get(mac, {}).get(k)):
                self._set(entity, value, changes)

        async def on_stop() -> None:
            if self._sessions.get(mac) is session:  # not a session already replaced or closed
                del self._sessions[mac]
                self._all_unavailable(mac)
            stopped.set()

        try:
            _, entities = await session.start(on_state, on_stop)
        except asyncio.CancelledError:
            await self._stop(session)
            raise
        except Exception as e:  # noqa: BLE001 - type name only: the text may hold the key
            log.warning("ESPHome %s: can't connect (%s).", mac, type(e).__name__)
            await self._stop(session)
            self._all_unavailable(mac)
            return False
        if self._devices.get(mac) is not device:  # detached, or re-added, while connecting
            await self._stop(session)
            return False
        self._sessions[mac], self._stopped[mac] = session, stopped
        self._register(mac, device.name, entities)
        return True

    def _register(self, mac: str, device_name: str, entities: list[EspEntity]) -> None:
        known = self._entities[mac]
        keys: dict[int, str] = {}
        for e in entities:
            entity = f"{e.capability}.esphome_{mac}_{e.object_id}"
            if entity not in known:
                self.states.register(Entity(entity, f"{device_name} {e.name}", None, e.capability))
            if e.capability in CONTROLLABLE:
                self.states.set_entity_handler(entity, self._handler)
            known[entity] = e
            keys[e.key] = entity
            self.states.set(entity, "unknown", e.attributes)  # the device sends every state straight after
        self._keys[mac] = keys
        for entity in known.keys() - keys.values():  # gone from the device's firmware
            self._set(entity, "unavailable")
        listed = [{"entity": entity, "capability": e.capability, "name": e.name, "attributes": e.attributes}
                  for entity, e in known.items()]
        if self.save_settings is not None and listed != self._saved.get(mac):
            try:
                self.save_settings(mac, {"entities": listed})
                self._saved[mac] = listed
            except Exception as e:  # noqa: BLE001 - type name only; the live states still work
                log.warning("ESPHome %s: saving its entity list failed (%s).", mac, type(e).__name__)

    async def _keep(self, mac: str) -> None:
        failures = 0
        try:
            while mac in self._devices:
                try:
                    if await self.connect_device(mac):
                        failures = 0
                        await self._stopped[mac].wait()
                    else:
                        failures += 1
                except Exception as e:  # noqa: BLE001 - type name only; the loop must go on
                    log.error("ESPHome %s: connecting failed unexpectedly (%s).", mac, type(e).__name__)
                    self._all_unavailable(mac)
                    failures += 1
                await asyncio.sleep(BACKOFF[min(max(failures - 1, 0), len(BACKOFF) - 1)])
        finally:
            if session := self._sessions.pop(mac, None):
                await self._stop(session)

    async def run(self) -> None:
        self._running = True
        try:
            for mac in self._devices:
                self._tasks[mac] = asyncio.create_task(self._keep(mac))
            await asyncio.Event().wait()  # until cancelled; attach starts loops for devices added meanwhile
        finally:
            self._running = False
            tasks = [*self._tasks.values(), *self._later]
            self._tasks.clear()
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

    async def _handler(self, entity: str, command: str, args: dict[str, Any]) -> None:
        capability = entity.split(".", 1)[0]
        toggles = capability in ("switch", "light") and command == "toggle"
        if command not in COMMANDS[capability] and not toggles:
            raise ValueError(f"This device can't {command.replace('_', ' ')}.")
        found = next(((m, e) for m, known in self._entities.items() if (e := known.get(entity))), None)
        if found is None or (session := self._sessions.get(found[0])) is None                 or self._keys.get(found[0], {}).get(found[1].key) != entity:  # no live session, or gone from the firmware
            raise ValueError(NOT_RESPONDING)
        if toggles:
            current = self.states.get(entity)
            command = "turn_off" if current is not None and current.value == "on" else "turn_on"
        try:
            await session.command(found[1], command, args)
        except Exception as e:  # noqa: BLE001 - type name only: the text may hold the key
            log.warning("ESPHome %s: a command failed (%s).", found[0], type(e).__name__)
            raise ValueError(NOT_RESPONDING) from None
