import asyncio
import io
import json
import logging
import threading
from pathlib import Path
from typing import Any

import pytest
from smbprotocol.exceptions import LogonFailure

from cave.credentials import Credentials
from cave.db import Database
from cave.integrations.airvisual import service
from cave.integrations.airvisual.service import AirVisualIntegration
from cave.integrations.base import Device, PairingError
from cave.integrations.http import MAX_BYTES, DeviceError
from cave.state import EventBus, StateMachine

FIX = Path(__file__).parent / "fixtures" / "airvisual"
HOST = "192.168.1.90"
SERIAL = "00000abcde"
PW = "smb-pass-123"


def fixture(name: str) -> Any:
    return json.loads((FIX / f"{name}.json").read_text())


def make(db: Database, data: Any, saved: bool = True) -> tuple[AirVisualIntegration, StateMachine]:
    creds = Credentials(db, bytes(range(32)))
    if saved:
        creds.set("airvisual", f"{SERIAL}:password", PW, "test")

    async def read(host: str, password: str) -> Any:
        if isinstance(data, Exception):
            raise data
        assert (host, password) == (HOST, PW)
        return data

    states = StateMachine(EventBus())
    air = AirVisualIntegration(states, creds, read)
    air.attach(Device("airvisual", SERIAL, HOST, "AirVisual Pro", "Office air", {}))
    return air, states


def readings(states: StateMachine) -> dict[str, str]:
    return {k: states.get(f"sensor.airvisual_{SERIAL}_{k}").value for k in  # type: ignore[union-attr]
            ("aqi", "pm25", "co2", "temperature", "humidity", "battery")}


def test_both_file_layouts_give_the_same_readings(db: Database) -> None:
    out = []
    for name in ("measurements_list", "measurements_dict"):
        air, states = make(db, fixture(name))
        asyncio.run(air.poll())
        out.append(readings(states))
    assert out[0] == out[1] == {"aqi": "52", "pm25": "12.3", "co2": "612", "temperature": "21.5",
                                "humidity": "45", "battery": "80"}
    assert states.get(f"sensor.airvisual_{SERIAL}_pm25").attributes["unit"] == "µg/m³"  # type: ignore[union-attr]


def test_aqi_follows_the_unit_setting(db: Database) -> None:
    data = fixture("measurements_dict")
    data["settings"]["is_aqi_usa"] = False
    air, states = make(db, data)
    asyncio.run(air.poll())
    assert readings(states)["aqi"] == "17"


def test_missing_reading_is_unavailable(db: Database) -> None:
    data = fixture("measurements_dict")
    del data["measurements"]["co2_ppm"]
    data["measurements"]["humidity_RH"] = "nan"
    air, states = make(db, data)
    asyncio.run(air.poll())
    got = readings(states)
    assert got["co2"] == got["humidity"] == "unavailable"
    assert got["pm25"] == "12.3"


def test_pair_messages(db: Database, monkeypatch: pytest.MonkeyPatch) -> None:
    creds = Credentials(db, bytes(range(32)))

    def pair(result: Any) -> AirVisualIntegration:
        async def read(host: str, password: str) -> Any:
            if isinstance(result, Exception):
                raise result
            return result

        return AirVisualIntegration(StateMachine(EventBus()), creds, read)

    with pytest.raises(PairingError, match="That password didn't work"):
        asyncio.run(pair(DeviceError("wrong password")).pair(HOST, PW))
    for bad in (DeviceError("no answer"), {"settings": {}}, ["x"]):
        with pytest.raises(PairingError, match="doesn't look like an AirVisual Pro"):
            asyncio.run(pair(bad).pair(HOST, PW))
    found, saved = asyncio.run(pair(fixture("measurements_list")).pair(HOST, PW))
    assert (found.device_id, found.model, found.name, saved) == (SERIAL, "AirVisual Pro", "Office air", {"password": PW})


def test_probe_needs_the_samba_port(db: Database, monkeypatch: pytest.MonkeyPatch) -> None:
    air, _ = make(db, {})
    for open_, expect in ((True, ""), (False, None)):
        async def port_open(host: str, port: int, open_: bool = open_) -> bool:
            assert port == 445
            return open_

        monkeypatch.setattr(service, "_port_open", port_open)
        found = asyncio.run(air.probe(HOST))
        assert (found.device_id if found else None) == expect


def test_password_never_logged(db: Database, caplog: pytest.LogCaptureFixture) -> None:
    air, states = make(db, DeviceError("no answer"))
    with caplog.at_level(logging.DEBUG):
        asyncio.run(air.poll())
    assert PW not in caplog.text
    assert set(readings(states).values()) == {"unavailable"}


def test_unreadable_saved_password(db: Database, caplog: pytest.LogCaptureFixture) -> None:
    air, states = make(db, fixture("measurements_dict"), saved=False)
    with caplog.at_level(logging.WARNING):
        asyncio.run(air.poll())
    assert set(readings(states).values()) == {"unavailable"}
    assert "Remove the unit and add it again" in caplog.text


def test_stalled_read_does_not_freeze_poll(db: Database, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(service, "READ_SECONDS", 0.05)
    release = asyncio.Event()
    calls = 0

    async def stuck(host: str, password: str) -> Any:
        nonlocal calls
        calls += 1
        await release.wait()
        return fixture("measurements_dict")

    async def go() -> None:
        creds = Credentials(db, bytes(range(32)))
        creds.set("airvisual", f"{SERIAL}:password", PW, "test")
        states = StateMachine(EventBus())
        air = AirVisualIntegration(states, creds, stuck)
        air.attach(Device("airvisual", SERIAL, HOST, "AirVisual Pro", "Office air", {}))
        await air.poll()
        await air.poll()  # the first read is still in flight: no second one starts
        assert calls == 1
        assert set(readings(states).values()) == {"unavailable"}
        release.set()
        await asyncio.sleep(0.01)
        await air.poll()  # and a unit that recovers reads again
        assert calls == 2
        assert readings(states)["pm25"] == "12.3"

    asyncio.run(go())


class Logon(LogonFailure):
    def __str__(self) -> str:  # the real one needs a response header, which a test has none of
        return "logon failure"


class FakeSmb:
    """Stands in for smbclient: records the connection caches and serves one file."""

    def __init__(self, raw: bytes = b"{}", error: Exception | None = None) -> None:
        self.raw, self.error = raw, error
        self.caches: list[Any] = []
        self.reset: list[Any] = []

    def register_session(self, host: str, **kw: Any) -> None:
        assert kw["password"] and kw["connection_timeout"] == 5
        self.caches.append(kw["connection_cache"])
        if self.error:
            raise self.error

    def open_file(self, path: str, mode: str, connection_cache: Any) -> Any:
        assert connection_cache is self.caches[-1] and path.endswith(r"\airvisual\latest_config_measurements.json")
        return io.BytesIO(self.raw)

    def reset_connection_cache(self, connection_cache: Any) -> None:
        self.reset.append(connection_cache)


def read_with(monkeypatch: pytest.MonkeyPatch, fake: FakeSmb) -> Any:
    monkeypatch.setattr(service, "smbclient", fake)
    return asyncio.run(service.read_file(HOST, PW))


def test_read_file_parses_and_uses_a_private_cache(monkeypatch: pytest.MonkeyPatch) -> None:
    fake = FakeSmb(b'{"serial_number": "x"}')
    assert read_with(monkeypatch, fake) == {"serial_number": "x"}
    read_with(monkeypatch, fake)
    assert fake.caches[0] is not fake.caches[1] and fake.caches == fake.reset  # fresh each call, always reset


@pytest.mark.parametrize("fake, message", [
    (FakeSmb(error=Logon.__new__(Logon)), "wrong password"),
    (FakeSmb(error=OSError(rf"\{HOST}\airvisual {PW}")), "no answer"),
    (FakeSmb(raw=b" " * (MAX_BYTES + 1)), "too large"),
    (FakeSmb(raw=b"<html>" + PW.encode()), "no answer"),
])
def test_read_file_errors_carry_no_secret(fake: FakeSmb, message: str, monkeypatch: pytest.MonkeyPatch,
                                          caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.DEBUG), pytest.raises(DeviceError) as e:
        read_with(monkeypatch, fake)
    assert str(e.value) == message and e.value.__cause__ is None and (e.value.__context__ is None or e.value.__suppress_context__)
    assert PW not in caplog.text
    assert fake.reset == fake.caches and len(fake.reset) == 1


def test_read_file_times_out(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(service, "READ_SECONDS", 0.05)
    gate = threading.Event()

    class Slow(FakeSmb):
        def register_session(self, host: str, **kw: Any) -> None:
            gate.wait(2)

    monkeypatch.setattr(service, "smbclient", Slow())

    async def go() -> None:
        try:
            with pytest.raises(DeviceError, match="no answer"):
                await service.read_file(HOST, PW)
        finally:
            gate.set()  # before asyncio.run waits for the thread

    asyncio.run(go())


def test_a_read_that_never_started_leaves_the_host_free(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(service, "READ_SECONDS", 0.05)
    real = asyncio.to_thread

    async def queued_forever(*a: Any, **k: Any) -> Any:  # a saturated pool: the work item never starts
        await asyncio.sleep(10)

    async def go() -> None:
        monkeypatch.setattr(service.asyncio, "to_thread", queued_forever)
        with pytest.raises(DeviceError, match="no answer"):
            await service.read_file(HOST, PW)
        assert HOST not in service._running
        monkeypatch.setattr(service.asyncio, "to_thread", real)
        monkeypatch.setattr(service, "smbclient", FakeSmb(b'{"serial_number": "x"}'))
        assert await service.read_file(HOST, PW) == {"serial_number": "x"}

    asyncio.run(go())


def test_a_stuck_host_gets_no_second_thread(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(service, "READ_SECONDS", 0.05)
    gate = threading.Event()

    class Stuck(FakeSmb):
        def __init__(self) -> None:
            super().__init__(b'{"serial_number": "x"}')
            self.sessions: list[str] = []

        def register_session(self, host: str, **kw: Any) -> None:
            self.sessions.append(host)
            super().register_session(host, **kw)

        def open_file(self, path: str, mode: str, connection_cache: Any) -> Any:
            if HOST in path:
                gate.wait(5)
            return super().open_file(path, mode, connection_cache)

    fake = Stuck()
    monkeypatch.setattr(service, "smbclient", fake)

    async def go() -> None:
        with pytest.raises(DeviceError, match="no answer"):
            await service.read_file(HOST, PW)  # times out, the thread is still blocked
        with pytest.raises(DeviceError, match="no answer"):
            await service.read_file(HOST, PW)  # refused at once
        assert fake.sessions == [HOST]
        assert await service.read_file("192.168.1.91", PW) == {"serial_number": "x"}  # another unit is fine
        gate.set()
        for _ in range(100):  # the thread ends, so the host is free again
            await asyncio.sleep(0.02)
            if HOST not in service._running:
                break
        assert await service.read_file(HOST, PW) == {"serial_number": "x"}

    try:
        asyncio.run(go())
    finally:
        gate.set()
