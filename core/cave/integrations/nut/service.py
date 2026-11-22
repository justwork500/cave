"""NUT (Network UPS Tools) servers: battery, runtime, load, input voltage and power state of each UPS, polled."""

import asyncio
import logging
import math
import re
from collections.abc import Callable
from dataclasses import replace
from typing import Any

from cave.credentials import Credentials
from cave.integrations.base import Device, Found, Pairing, PairingError
from cave.integrations.nut.client import Exchange, NutError, exchange
from cave.state import Entity, StateMachine

log = logging.getLogger(__name__)
POLL_SECONDS = 5.0
NOT_NUT = "This doesn't look like a NUT server. CAVE needs upsd on port 3493."
# suffix -> (label, value variable, unit, how to turn the reading into the value)
SENSORS: dict[str, tuple[str, str, str, Callable[[str], str]]] = {
    "battery": ("Battery", "battery.charge", "%", lambda v: str(round(_number(v)))),
    "runtime": ("Runtime", "battery.runtime", "min", lambda v: str(round(_number(v) / 60))),
    "load": ("Load", "ups.load", "%", lambda v: str(round(_number(v)))),
    "input_voltage": ("Input voltage", "input.voltage", "V", lambda v: f"{_number(v):.1f}"),
}
FLAGS = {"on_battery": ("On battery", "OB"), "low_battery": ("Low battery", "LB")}  # words of ups.status


def _number(v: str) -> float:
    n = float(v)
    if not math.isfinite(n):
        raise ValueError(v)  # "nan" and "inf" read as missing
    return n


def _clean(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower())


class NutIntegration:
    domain = "nut"
    title = "NUT (UPS)"
    pairing: Pairing = "none"
    pairing_hint = ""

    def __init__(self, states: StateMachine, credentials: Credentials, exchange: Exchange = exchange) -> None:
        self.states, self.credentials, self.exchange = states, credentials, exchange
        self._hosts: dict[str, str] = {}  # server id -> address
        self._ups: dict[str, dict[str, tuple[str, str]]] = {}  # server id -> clean name -> (name, description)
        self._entities: dict[str, set[str]] = {}  # server id -> its registered entities

    async def probe(self, host: str) -> Found | None:
        try:
            rows = await self.exchange(host, ["LIST UPS"])
        except NutError:
            return None
        ups = {r[1]: r[2] if len(r) > 2 else "" for r in rows if r[0] == "UPS" and len(r) > 1 and _clean(r[1])}
        if not ups:
            return None
        return Found(_clean(next(iter(ups))), host, "NUT server", "UPS server", {"ups": ups})

    async def pair(self, host: str, secret: str | None) -> tuple[Found, dict[str, str]]:
        found = await self.probe(host)
        if found is None:
            raise PairingError(NOT_NUT)
        names = {_clean(n) for n in found.settings["ups"]}
        for other, ups in self._ups.items():
            if names & ups.keys():
                if self._hosts[other] == host:  # the same server, whatever its first UPS is now
                    return replace(found, device_id=other), {}
                if other == found.device_id:  # the same server at a new address: an update
                    continue
                for name in found.settings["ups"]:
                    if _clean(name) in ups:
                        raise PairingError(f"Another NUT server already has a UPS called {_clean(name)}. Rename one in ups.conf.")
        return found, {}

    def attach(self, device: Device) -> None:
        s = device.device_id
        self._hosts[s] = device.host
        self._ups[s] = {}
        self._entities[s] = set()
        for name, description in device.settings.get("ups", {}).items():
            self._add_ups(s, name, description)

    def _add_ups(self, server: str, name: str, description: str) -> None:
        u = _clean(name)
        self._ups[server][u] = (name, description)
        shown = description or name
        entities: dict[str, tuple[str, dict[str, Any]]] = {
            f"sensor.nut_{u}_{k}": (f"{shown} {label}", {"unit": unit}) for k, (label, _, unit, _) in SENSORS.items()}
        entities |= {f"binary_sensor.nut_{u}_{k}": (f"{shown} {label}", {}) for k, (label, _) in FLAGS.items()}
        for entity, (label, attributes) in entities.items():  # so an offline server shows as unavailable
            self.states.register(Entity(entity, label, None, entity.split(".", 1)[0]))
            self._entities[server].add(entity)
            self.states.set(entity, "unavailable", attributes)

    def detach(self, device_id: str) -> None:
        self._hosts.pop(device_id, None)
        self._ups.pop(device_id, None)
        for entity in self._entities.pop(device_id, set()):
            self.states.remove(entity)

    def _set(self, entity: str, value: str) -> None:
        current = self.states.get(entity)
        if current is None:  # it may have been detached meanwhile
            return
        self.states.set(entity, value, dict(current.attributes))  # keep the attributes so tiles still draw

    def _all_unavailable(self, server: str) -> None:
        for entity in self._entities.get(server, set()):
            self._set(entity, "unavailable")

    async def _variables(self, server: str, host: str, name: str) -> list[list[str]]:
        try:
            return await self.exchange(host, [f"LIST VAR {name}"])
        except NutError as e:
            if not str(e).startswith("refused"):  # no answer, too large: the whole server is unavailable
                raise
            log.warning("NUT server %s, UPS %s: %s", server, _clean(name), e)
            return []  # this UPS alone reads unavailable

    async def _poll_one(self, server: str) -> None:
        host = self._hosts.get(server)
        if host is None:  # detached since poll() listed it
            return
        try:
            listed = {r[1]: r[2] if len(r) > 2 else "" for r in await self.exchange(host, ["LIST UPS"])
                      if r[0] == "UPS" and len(r) > 1 and _clean(r[1])}
            # One exchange per UPS: upsd refuses a stale or gone UPS, and that must not fail the others.
            rows = [r for got in await asyncio.gather(*(self._variables(server, host, n) for n in listed)) for r in got]
        except NutError as e:
            log.warning("NUT server %s: %s", server, e)
            self._all_unavailable(server)
            return
        if server not in self._hosts:  # detached while we waited
            return
        variables: dict[str, dict[str, str]] = {}
        for r in rows:
            if r[0] == "VAR" and len(r) > 3:
                variables.setdefault(r[1], {})[r[2]] = r[3]
        known = self._ups[server]
        for name, description in listed.items():
            if _clean(name) not in known:  # new since pairing
                self._add_ups(server, name, description)
        present = {_clean(n) for n in listed}
        for u, (name, _) in known.items():
            have = variables.get(name, {}) if u in present else {}
            for k, (_, var, _, convert) in SENSORS.items():
                try:
                    value = convert(have[var])
                except (KeyError, ValueError, OverflowError):  # missing, "n/a", "inf"
                    value = "unavailable"
                self._set(f"sensor.nut_{u}_{k}", value)
            status = have.get("ups.status")
            for k, (_, word) in FLAGS.items():
                self._set(f"binary_sensor.nut_{u}_{k}",
                          "unavailable" if status is None else "on" if word in status.split() else "off")

    async def poll(self) -> None:
        servers = list(self._hosts)
        # One server's unexpected error is logged and must not stop the others, or run().
        results = await asyncio.gather(*(self._poll_one(s) for s in servers), return_exceptions=True)
        for server, result in zip(servers, results, strict=True):
            if isinstance(result, Exception):
                log.error("NUT server %s: polling failed (%s).", server, type(result).__name__)

    async def run(self) -> None:
        while True:
            await self.poll()
            await asyncio.sleep(POLL_SECONDS)
