import asyncio
import json
import logging
from pathlib import Path
from typing import Any

import pytest

from cave.credentials import Credentials
from cave.db import Database
from cave.integrations.airvisual import service
from cave.integrations.airvisual.service import AirVisualIntegration
from cave.integrations.base import Device, PairingError
from cave.integrations.http import DeviceError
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
