"""IQAir AirVisual Pro air monitors: air quality, CO2, temperature, humidity and battery, polled.

The unit shares its latest readings as a JSON file over Samba. The Samba password is never logged, put in an
error or returned.
"""

import asyncio
import json
import logging
import math
import re
import threading
from collections.abc import Awaitable, Callable
from typing import Any

import smbclient
from smbprotocol.exceptions import LogonFailure

from cave.credentials import Credentials
from cave.integrations.base import Device, Found, Pairing, PairingError
from cave.integrations.http import MAX_BYTES, DeviceError
from cave.state import Entity, StateMachine

log = logging.getLogger(__name__)
POLL_SECONDS = 30.0
READ_SECONDS = 15.0
SMB_PORT = 445
BAD_REPLY = (KeyError, TypeError, ValueError, AttributeError, IndexError)
_running: set[str] = set()  # hosts whose read thread hasn't ended yet
_claim = threading.Lock()
Read = Callable[[str, str], Awaitable[Any]]
NOT_AIRVISUAL = "This doesn't look like an AirVisual Pro."
# suffix -> (label, unit)
SENSORS = {
    "aqi": ("Air quality index", ""),
    "pm25": ("PM2.5", "µg/m³"),
    "co2": ("CO₂", "ppm"),
    "temperature": ("Temperature", "°C"),
    "humidity": ("Humidity", "%"),
    "battery": ("Battery", "%"),
}


def _clean(serial: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(serial).lower())


def _read_sync(host: str, password: str) -> Any:
    with _claim:  # claimed here, in the thread, so a read that never starts never holds the host
        if host in _running:
            raise DeviceError("no answer")
        _running.add(host)
    try:
        return _read(host, password)
    finally:
        _running.discard(host)  # when the thread really ends, not when the caller gave up


def _read(host: str, password: str) -> Any:
    cache: dict[str, Any] = {}  # private, because smbclient's global pool reuses a session whatever the password
    try:
        smbclient.register_session(host, username="airvisual", password=password, connection_timeout=5,
                                   connection_cache=cache)
        with smbclient.open_file(rf"\\{host}\airvisual\latest_config_measurements.json", mode="rb",
                                 connection_cache=cache) as f:
            raw = f.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise DeviceError("too large")
        return json.loads(raw)
    except LogonFailure:
        raise DeviceError("wrong password") from None
    except DeviceError:
        raise
    except Exception:  # noqa: BLE001 - the library's text may hold the path, so none of it is kept
        raise DeviceError("no answer") from None
    finally:
        smbclient.reset_connection_cache(connection_cache=cache)


async def read_file(host: str, password: str) -> Any:
    # connection_timeout only bounds connecting; the rest of a stalled unit's read is cut off here.
    # The thread can't be cancelled, so a host whose thread is still running gets no second one.
    if host in _running:
        raise DeviceError("no answer")
    try:
        return await asyncio.wait_for(asyncio.to_thread(_read_sync, host, password), READ_SECONDS)
    except TimeoutError:
        raise DeviceError("no answer") from None


async def _port_open(host: str, port: int) -> bool:
    try:
        _, writer = await asyncio.wait_for(asyncio.open_connection(host, port), 3)
    except (OSError, TimeoutError):
        return False
    writer.close()
    return True


def _number(v: Any) -> float:
    n = float(v)
    if not math.isfinite(n):
        raise ValueError  # "nan" and "inf" read as missing
    return n


def _values(data: dict[str, Any]) -> dict[str, str]:
    """The reading of each sensor; one that is missing or not a finite number is left out."""
    m = data.get("measurements")
    m = m[0] if isinstance(m, list) else m
    usa = (data.get("settings") or {}).get("is_aqi_usa", True)
    sources: dict[str, tuple[Any, str, Callable[[float], str]]] = {
        "aqi": (m, "pm25_AQIUS" if usa else "pm25_AQICN", lambda n: str(round(n))),
        "pm25": (m, "pm25_ugm3", lambda n: f"{n:g}"),
        "co2": (m, "co2_ppm", lambda n: str(round(n))),
        "temperature": (m, "temperature_C", lambda n: f"{n:.1f}"),
        "humidity": (m, "humidity_RH", lambda n: str(round(n))),
        "battery": (data.get("status"), "battery", lambda n: str(round(n))),
    }
    out = {}
    for suffix, (where, key, fmt) in sources.items():
        try:
            out[suffix] = fmt(_number(where[key]))
        except BAD_REPLY:
            pass
    return out


class AirVisualIntegration:
    domain = "airvisual"
    title = "IQAir AirVisual Pro"
    pairing: Pairing = "password"
    pairing_hint = "The Samba password shown in the unit's network settings."

    def __init__(self, states: StateMachine, credentials: Credentials, read: Read = read_file) -> None:
        self.states, self.credentials, self.read = states, credentials, read
        self._hosts: dict[str, str] = {}  # serial -> address
        self._entities: dict[str, dict[str, str]] = {}  # serial -> suffix -> entity id
        self._reads: dict[str, asyncio.Task[Any]] = {}  # serial -> its read, while it is still running

    async def probe(self, host: str) -> Found | None:
        if not await _port_open(host, SMB_PORT):
            return None
        return Found("", host, "AirVisual Pro", "AirVisual Pro")  # the serial is known after pairing

    async def pair(self, host: str, secret: str | None) -> tuple[Found, dict[str, str]]:
        password = secret or ""
        try:
            data = await self.read(host, password)
            serial = _clean(data["serial_number"])
            if not serial:
                raise ValueError
            found = Found(serial, host, str((data.get("status") or {}).get("model") or "AirVisual Pro"),
                          str((data.get("settings") or {}).get("node_name") or "AirVisual Pro"))
        except DeviceError as e:
            if str(e) == "wrong password":
                raise PairingError("That password didn't work. It's shown in the unit's network settings.") from None
            raise PairingError(NOT_AIRVISUAL) from None
        except BAD_REPLY:
            raise PairingError(NOT_AIRVISUAL) from None
        return found, {"password": password}

    def attach(self, device: Device) -> None:
        s = device.device_id
        self._hosts[s] = device.host
        self._entities[s] = {}
        for suffix, (label, unit) in SENSORS.items():  # so an offline unit shows as unavailable
            entity = f"sensor.airvisual_{s}_{suffix}"
            self.states.register(Entity(entity, f"{device.name} {label}", None, "sensor"))
            self._entities[s][suffix] = entity
            self.states.set(entity, "unavailable", {"unit": unit})

    def detach(self, device_id: str) -> None:
        self._hosts.pop(device_id, None)
        if task := self._reads.pop(device_id, None):
            task.cancel()
        for entity in self._entities.pop(device_id, {}).values():
            self.states.remove(entity)

    def _set(self, entity: str, value: str) -> None:
        current = self.states.get(entity)
        if current is None:  # it may have been detached meanwhile
            return
        self.states.set(entity, value, dict(current.attributes))  # keep the unit so tiles still draw

    async def _poll_one(self, serial: str) -> None:
        host = self._hosts.get(serial)
        if host is None:  # detached since poll() listed it
            return
        known = self._entities.get(serial, {})
        password = self.credentials.get("airvisual", f"{serial}:password")
        values: dict[str, str] = {}
        if password is None:
            log.warning("AirVisual %s: its saved password can't be read. Remove the unit and add it again.", serial)
        else:
            running = self._reads.get(serial)
            if running and not running.done():  # a stalled read is still holding a thread: don't start another
                log.warning("AirVisual %s: the last read hasn't finished.", serial)
            else:
                task = self._reads[serial] = asyncio.ensure_future(self.read(host, password))
                task.add_done_callback(lambda t: t.cancelled() or t.exception())  # never "not retrieved"
                await asyncio.wait({task}, timeout=READ_SECONDS)
                try:
                    if not task.done():
                        log.warning("AirVisual %s: no answer.", serial)
                    else:
                        values = _values(task.result())
                except (DeviceError, *BAD_REPLY) as e:
                    log.warning("AirVisual %s: %s", serial, e if isinstance(e, DeviceError) else "unexpected reply")
        if serial not in self._hosts:  # detached while we waited
            return
        for suffix, entity in known.items():
            self._set(entity, values.get(suffix, "unavailable"))

    async def poll(self) -> None:
        units = list(self._hosts)
        results = await asyncio.gather(*(self._poll_one(u) for u in units), return_exceptions=True)
        for unit, result in zip(units, results, strict=True):
            if isinstance(result, Exception):
                log.error("AirVisual %s: polling failed (%s).", unit, type(result).__name__)

    async def run(self) -> None:
        while True:
            await self.poll()
            await asyncio.sleep(POLL_SECONDS)
