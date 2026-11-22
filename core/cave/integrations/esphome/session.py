"""The ESPHome native API (aioesphomeapi), reduced to what CAVE needs. The only module importing aioesphomeapi.

The encryption key is passed to the library and never logged or put in an error.
"""

import logging
import math
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Protocol

from aioesphomeapi import (
    BinarySensorInfo,
    BinarySensorState,
    ButtonInfo,
    CoverInfo,
    CoverOperation,
    CoverState,
    LightColorCapability,
    LightInfo,
    LightState,
    LockCommand,
    LockEntityState,
    LockInfo,
    LockState,
    NumberInfo,
    NumberState,
    SelectInfo,
    SelectState,
    SensorInfo,
    SensorState,
    SwitchInfo,
    SwitchState,
    TextSensorInfo,
    TextSensorState,
)
from aioesphomeapi.client import APIClient
from aioesphomeapi.core import (
    EncryptionPlaintextAPIError,
    InvalidAuthAPIError,
    InvalidEncryptionKeyAPIError,
    RequiresEncryptionAPIError,
)

log = logging.getLogger(__name__)
PORT = 6053
CAPABILITIES: dict[type, str] = {
    SwitchInfo: "switch", LightInfo: "light", SensorInfo: "sensor", TextSensorInfo: "sensor",
    BinarySensorInfo: "binary_sensor", NumberInfo: "number", SelectInfo: "select", ButtonInfo: "button",
    CoverInfo: "cover", LockInfo: "lock",
}
# MQTT's words, plus "jammed" so a person sees it; locking and unlocking keep the last state
LOCK_WORDS = {LockState.LOCKED: "locked", LockState.UNLOCKED: "unlocked", LockState.OPEN: "unlocked",
              LockState.JAMMED: "jammed"}
# capability -> the commands the real session sends; the service refuses anything else before it gets here
COMMANDS: dict[str, set[str]] = {
    "switch": {"turn_on", "turn_off"}, "light": {"turn_on", "turn_off"}, "number": {"set_value"},
    "select": {"select_option"}, "button": {"press"}, "cover": {"open", "close", "stop"}, "lock": {"lock", "unlock"},
}
COVER_MOVING = {CoverOperation.IS_OPENING: "opening", CoverOperation.IS_CLOSING: "closing"}


@dataclass(frozen=True)
class EspInfo:
    mac: str  # lowercase hex, no separators
    name: str  # friendly_name, else name
    model: str


@dataclass(frozen=True)
class EspEntity:
    key: int
    capability: str  # switch, light, sensor, binary_sensor, number, select, button, cover, lock
    object_id: str  # cleaned; unique per device (a duplicate gets "_<key>")
    name: str
    attributes: dict[str, Any]  # unit / min, max, step / options / brightness support, as the capability needs


class EncryptionRequired(Exception):
    """The device has a key and none was given."""


class WrongKey(Exception):
    """The key didn't work, or the device wants the old API password."""


OnState = Callable[[int, str, dict[str, Any]], None]  # key, state value, attribute changes
OnStop = Callable[[], Awaitable[None]]


class EspSession(Protocol):
    async def start(self, on_state: OnState, on_stop: OnStop) -> tuple[EspInfo, list[EspEntity]]: ...
    async def command(self, entity: EspEntity, command: str, args: dict[str, Any]) -> None: ...
    async def stop(self) -> None: ...


Connect = Callable[[str, str | None], EspSession]  # (host, encryption key or None)


def _clean(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


def _attributes(info: Any) -> dict[str, Any]:
    if isinstance(info, SensorInfo):
        return {"unit": info.unit_of_measurement} if info.unit_of_measurement else {}
    if isinstance(info, NumberInfo):
        unit = {"unit": info.unit_of_measurement} if info.unit_of_measurement else {}
        return {"min": info.min_value, "max": info.max_value, "step": info.step, **unit}
    if isinstance(info, SelectInfo):
        return {"options": list(info.options)}
    if isinstance(info, LightInfo):
        modes = info.supported_color_modes
        return {"supports_brightness": info.legacy_supports_brightness
                or any(m & LightColorCapability.BRIGHTNESS for m in modes)}
    return {}


def describe(infos: list[Any]) -> tuple[list[EspEntity], list[str]]:
    """The entities CAVE maps, and the type names of those it skips."""
    entities: list[EspEntity] = []
    skipped: list[str] = []
    used: set[str] = set()
    for info in infos:
        capability = CAPABILITIES.get(type(info))
        if capability is None:
            skipped.append(type(info).__name__)
            continue
        object_id = _clean(info.object_id or info.name) or str(info.key)  # newer devices may send no object_id
        if object_id in used:
            object_id = f"{object_id}_{info.key}"
        used.add(object_id)
        entities.append(EspEntity(info.key, capability, object_id, info.name, _attributes(info)))
    return entities, skipped


def _number(n: float, decimals: int | None) -> str:
    if not math.isfinite(n):
        return "unavailable"  # a failed sensor sends NaN
    return f"{n:g}" if decimals is None else f"{round(n, decimals):.{max(decimals, 0)}f}"


def value_of(state: Any, decimals: int | None = None) -> tuple[int, str, dict[str, Any]] | None:
    """(key, value, attribute changes) for a state, or None to keep the last state (lock locking or unlocking).

    A NaN number or a missing state reads "unavailable", so a failed sensor doesn't keep its stale value.

    `decimals` is the sensor's accuracy_decimals, which ESPHome sends with the entity, not the state.
    """
    if getattr(state, "missing_state", False):
        return state.key, "unavailable", {}
    value: str | None
    attrs: dict[str, Any] = {}
    if isinstance(state, SensorState):
        value = _number(state.state, decimals)
    elif isinstance(state, NumberState):
        value = _number(state.state, None)
    elif isinstance(state, SwitchState | BinarySensorState):
        value = "on" if state.state else "off"
    elif isinstance(state, LightState):
        value, attrs = ("on" if state.state else "off"), {"brightness": round(state.brightness * 255)}
    elif isinstance(state, TextSensorState | SelectState):
        value = state.state
    elif isinstance(state, CoverState):
        moving = COVER_MOVING.get(state.current_operation)  # type: ignore[arg-type]
        value = moving or ("closed" if state.position == 0.0 else "open")
    elif isinstance(state, LockEntityState):
        value = LOCK_WORDS.get(state.state)  # type: ignore[arg-type]
    else:
        value = None
    return None if value is None else (state.key, value, attrs)


def _mac(raw: str) -> str:
    return re.sub(r"[^0-9a-f]", "", raw.lower())


class _Session:
    def __init__(self, host: str, key: str | None) -> None:
        # Built on the event loop: APIClient needs a running one. An empty password, as CAVE has no API password.
        self._client = APIClient(host, PORT, "", noise_psk=key, client_info="CAVE")

    async def start(self, on_state: OnState, on_stop: OnStop) -> tuple[EspInfo, list[EspEntity]]:
        async def stopped(_expected: bool) -> None:
            await on_stop()

        try:
            await self._client.connect(on_stop=stopped, login=True, log_errors=False)  # its text holds host and MAC
            device = await self._client.device_info()
            infos, _services = await self._client.list_entities_services()
        except RequiresEncryptionAPIError:
            raise EncryptionRequired from None
        except (InvalidEncryptionKeyAPIError, EncryptionPlaintextAPIError, InvalidAuthAPIError):
            raise WrongKey from None
        info = EspInfo(_mac(device.mac_address), device.friendly_name or device.name, device.model)
        entities, skipped = describe(infos)
        if skipped:
            log.info("ESPHome %s: CAVE doesn't support these entity types yet: %s.", info.mac,
                     ", ".join(sorted(set(skipped))))
        decimals = {i.key: i.accuracy_decimals for i in infos if isinstance(i, SensorInfo)}

        def changed(state: Any) -> None:
            if (v := value_of(state, decimals.get(state.key))) is not None:
                on_state(*v)

        # Nothing is awaited after this, so no state arrives before the caller has registered the entities.
        self._client.subscribe_states(changed)
        return info, entities

    async def command(self, entity: EspEntity, command: str, args: dict[str, Any]) -> None:
        c, key = self._client, entity.key
        match entity.capability, command:
            case "switch", "turn_on" | "turn_off":
                c.switch_command(key, command == "turn_on")
            case "light", "turn_off":
                c.light_command(key, state=False)
            case "light", "turn_on":
                level = args.get("brightness")  # 0-255 in CAVE, 0-1 in ESPHome
                c.light_command(key, state=True, brightness=None if level is None else level / 255)
            case "number", "set_value":
                c.number_command(key, float(args["value"]))
            case "select", "select_option":
                c.select_command(key, str(args["option"]))
            case "button", "press":
                c.button_command(key)
            case "cover", "open" | "close":
                c.cover_command(key, position=1.0 if command == "open" else 0.0)
            case "cover", "stop":
                c.cover_command(key, stop=True)
            case "lock", "lock" | "unlock":
                c.lock_command(key, LockCommand.LOCK if command == "lock" else LockCommand.UNLOCK)
            case _:
                raise ValueError(f"This device can't {command.replace('_', ' ')}.")

    async def stop(self) -> None:
        await self._client.disconnect()


def connect(host: str, key: str | None) -> EspSession:
    """The real aioesphomeapi session, on port 6053."""
    return _Session(host, key)
