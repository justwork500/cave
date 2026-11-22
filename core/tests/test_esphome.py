import asyncio
import json
import logging
import math
from typing import Any

import pytest
from aioesphomeapi import (
    BinarySensorInfo,
    BinarySensorState,
    ButtonInfo,
    ClimateInfo,
    ColorMode,
    CoverInfo,
    CoverOperation,
    CoverState,
    LightInfo,
    LightState,
    LockEntityState,
    LockInfo,
    LockState,
    NumberInfo,
    NumberState,
    SelectInfo,
    SensorInfo,
    SensorState,
    SwitchInfo,
    SwitchState,
    TextSensorInfo,
)

from cave.credentials import Credentials
from cave.db import Database
from cave.integrations.base import Device, Found, PairingError
from cave.integrations.esphome import service
from cave.integrations.esphome.service import EsphomeIntegration
from cave.integrations.esphome.session import (
    EncryptionRequired,
    EspEntity,
    EspInfo,
    OnState,
    OnStop,
    WrongKey,
    describe,
    value_of,
)
from cave.state import Entity, EventBus, StateMachine

HOST = "192.168.1.60"
MAC = "aabbccddeeff"
KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="
INFO = EspInfo(MAC, "Workshop node", "esp32dev")
RELAY = EspEntity(1, "switch", "relay", "Relay", {})
TEMP = EspEntity(2, "sensor", "temperature", "Temperature", {"unit": "°C"})
FAN = EspEntity(3, "switch", "fan", "Fan", {})


class FakeSession:
    def __init__(self, result: tuple[EspInfo, list[EspEntity]] | Exception) -> None:
        self.result = result
        self.on_state: OnState | None = None
        self.on_stop: OnStop | None = None
        self.stopped = False
        self.fail = False
        self.sent: list[tuple[int, str, dict[str, Any]]] = []

    async def start(self, on_state: OnState, on_stop: OnStop) -> tuple[EspInfo, list[EspEntity]]:
        self.on_state, self.on_stop = on_state, on_stop
        if isinstance(self.result, Exception):
            raise self.result
        return self.result

    async def command(self, entity: EspEntity, command: str, args: dict[str, Any]) -> None:
        if self.fail:
            raise RuntimeError(f"boom {KEY}")
        self.sent.append((entity.key, command, args))

    async def stop(self) -> None:
        self.stopped = True


class FakeConnect:
    def __init__(self, *results: tuple[EspInfo, list[EspEntity]] | Exception) -> None:
        self.results = list(results)
        self.calls: list[tuple[str, str | None]] = []
        self.sessions: list[FakeSession] = []

    def __call__(self, host: str, key: str | None) -> FakeSession:
        self.calls.append((host, key))
        result = self.results.pop(0) if len(self.results) > 1 else self.results[0]
        self.sessions.append(FakeSession(result))
        return self.sessions[-1]


def make(db: Database, fake: FakeConnect, encrypted: bool = True) -> tuple[EsphomeIntegration, StateMachine]:
    creds = Credentials(db, bytes(range(32)))
    if encrypted:
        creds.set("esphome", f"{MAC}:key", KEY, "test")
    states = StateMachine(EventBus())
    esp = EsphomeIntegration(states, creds, fake)
    esp.attach(Device("esphome", MAC, HOST, "esp32dev", "Workshop node", {"encrypted": encrypted}))
    return esp, states


def value(states: StateMachine, entity: str) -> str:
    s = states.get(entity)
    assert s is not None
    return s.value


def test_describe_maps_real_info_types() -> None:
    infos = [
        SwitchInfo(key=1, object_id="relay", name="Relay"),
        LightInfo(key=2, object_id="desk_lamp", name="Desk lamp", supported_color_modes=[ColorMode.BRIGHTNESS]),
        SensorInfo(key=3, object_id="temperature", name="Temperature", unit_of_measurement="°C",
                   accuracy_decimals=1),
        BinarySensorInfo(key=4, object_id="motion", name="Motion"),
        TextSensorInfo(key=5, object_id="wifi_ssid", name="WiFi SSID"),
        NumberInfo(key=6, object_id="level", name="Level", min_value=0, max_value=10, step=0.5,
                   unit_of_measurement="%"),
        SelectInfo(key=7, object_id="mode", name="Mode", options=["eco", "boost"]),
        ButtonInfo(key=8, object_id="restart", name="Restart"),
        CoverInfo(key=9, object_id="garage_door", name="Garage door"),
        LockInfo(key=10, object_id="front_lock", name="Front lock"),
        ClimateInfo(key=11, object_id="thermostat", name="Thermostat"),
        SwitchInfo(key=12, object_id="relay", name="Relay"),
        SwitchInfo(key=13, object_id="", name="Pump-Main"),
    ]
    entities, skipped = describe(infos)
    got = {e.key: (e.capability, e.object_id, e.name, e.attributes) for e in entities}
    assert got == {
        1: ("switch", "relay", "Relay", {}),
        2: ("light", "desk_lamp", "Desk lamp", {"supports_brightness": True}),
        3: ("sensor", "temperature", "Temperature", {"unit": "°C"}),
        4: ("binary_sensor", "motion", "Motion", {}),
        5: ("sensor", "wifi_ssid", "WiFi SSID", {}),
        6: ("number", "level", "Level", {"min": 0, "max": 10, "step": 0.5, "unit": "%"}),
        7: ("select", "mode", "Mode", {"options": ["eco", "boost"]}),
        8: ("button", "restart", "Restart", {}),
        9: ("cover", "garage_door", "Garage door", {}),
        10: ("lock", "front_lock", "Front lock", {}),
        12: ("switch", "relay_12", "Relay", {}),
        13: ("switch", "pump_main", "Pump-Main", {}),
    }
    assert skipped == ["ClimateInfo"]
    on_off, _ = describe([LightInfo(key=1, object_id="strip", name="Strip", supported_color_modes=[ColorMode.ON_OFF])])
    assert on_off[0].attributes == {"supports_brightness": False}


def test_value_of() -> None:
    assert value_of(SensorState(key=3, state=1.0, missing_state=True)) == (3, "unavailable", {})
    assert value_of(SensorState(key=3, state=math.nan)) == (3, "unavailable", {})
    assert value_of(NumberState(key=6, state=math.nan)) == (6, "unavailable", {})
    assert value_of(SensorState(key=3, state=21.456), decimals=1) == (3, "21.5", {})
    assert value_of(NumberState(key=6, state=2.5)) == (6, "2.5", {})
    assert value_of(LightState(key=2, state=True, brightness=0.5)) == (2, "on", {"brightness": 128})
    assert value_of(SwitchState(key=1, state=False)) == (1, "off", {})
    assert value_of(BinarySensorState(key=4, state=True)) == (4, "on", {})
    assert value_of(CoverState(key=9, position=0.0)) == (9, "closed", {})
    assert value_of(CoverState(key=9, position=1.0)) == (9, "open", {})
    assert value_of(CoverState(key=9, position=0.4, current_operation=CoverOperation.IS_OPENING)) == (9, "opening", {})
    assert value_of(CoverState(key=9, position=0.4, current_operation=CoverOperation.IS_CLOSING)) == (9, "closing", {})
    assert value_of(LockEntityState(key=10, state=LockState.LOCKED)) == (10, "locked", {})
    assert value_of(LockEntityState(key=10, state=LockState.UNLOCKED)) == (10, "unlocked", {})
    assert value_of(LockEntityState(key=10, state=LockState.NONE)) is None


def test_probe_and_pair_paths(db: Database, caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG)

    def esp(*results: tuple[EspInfo, list[EspEntity]] | Exception) -> tuple[EsphomeIntegration, FakeConnect]:
        fake = FakeConnect(*results)
        return EsphomeIntegration(StateMachine(EventBus()), Credentials(db, bytes(range(32))), fake), fake

    found = Found(MAC, HOST, "esp32dev", "Workshop node")
    e, fake = esp((INFO, [RELAY]))
    assert asyncio.run(e.probe(HOST)) == found
    assert fake.calls == [(HOST, None)] and fake.sessions[0].stopped
    e, fake = esp(EncryptionRequired())
    assert asyncio.run(e.probe(HOST)) == Found("", HOST, "ESPHome", "ESPHome device")
    assert fake.sessions[0].stopped
    e, fake = esp(OSError("no route"))
    assert asyncio.run(e.probe(HOST)) is None
    assert fake.sessions[0].stopped

    e, fake = esp((INFO, [RELAY]))
    assert asyncio.run(e.pair(HOST, KEY)) == (Found(MAC, HOST, "esp32dev", "Workshop node", {"encrypted": True}),
                                              {"key": KEY})
    assert fake.calls == [(HOST, KEY)] and fake.sessions[0].stopped
    e, fake = esp((INFO, [RELAY]))
    assert asyncio.run(e.pair(HOST, "")) == (Found(MAC, HOST, "esp32dev", "Workshop node", {"encrypted": False}), {})
    assert fake.calls == [(HOST, None)]
    for error, message in ((EncryptionRequired(), "This device needs its encryption key."),
                           (WrongKey(), "That key didn't work. Copy it from the device's YAML (api: encryption: key)."),
                           (OSError("refused"), "This doesn't look like an ESPHome device.")):
        e, fake = esp(error)
        with pytest.raises(PairingError) as info:
            asyncio.run(e.pair(HOST, KEY))
        assert str(info.value) == message
        assert fake.sessions[0].stopped
    assert KEY not in caplog.text


def test_connect_registers_and_streams_states(db: Database) -> None:
    fake = FakeConnect((INFO, [RELAY, TEMP]))
    esp, states = make(db, fake)

    async def go() -> None:
        assert await esp.connect_device(MAC)
        assert fake.calls == [(HOST, KEY)]
        session = fake.sessions[0]
        assert session.on_state is not None and session.on_stop is not None
        relay, temp = f"switch.esphome_{MAC}_relay", f"sensor.esphome_{MAC}_temperature"
        assert states.entity(relay) == Entity(relay, "Workshop node Relay", None, "switch")
        assert value(states, temp) == "unknown"
        session.on_state(1, "on", {})
        session.on_state(2, "21.5", {})
        session.on_state(99, "ignored", {})  # a key CAVE skipped
        assert value(states, relay) == "on"
        assert states.get(temp).attributes == {"unit": "°C"}  # type: ignore[union-attr]
        await session.on_stop()
        assert value(states, relay) == value(states, temp) == "unavailable"
        assert states.get(temp).attributes == {"unit": "°C"}  # type: ignore[union-attr]

    asyncio.run(go())


def test_failed_sensor_reads_unavailable(db: Database) -> None:
    fake = FakeConnect((INFO, [TEMP]))
    esp, states = make(db, fake)
    temp = f"sensor.esphome_{MAC}_temperature"

    async def go() -> None:
        assert await esp.connect_device(MAC)
        on_state = fake.sessions[0].on_state
        assert on_state is not None
        on_state(*value_of(SensorState(key=2, state=21.5)))  # type: ignore[misc]
        assert value(states, temp) == "21.5"
        on_state(*value_of(SensorState(key=2, state=math.nan)))  # type: ignore[misc]
        assert value(states, temp) == "unavailable"
        assert states.get(temp).attributes == {"unit": "°C"}  # type: ignore[union-attr]

    asyncio.run(go())


def test_light_brightness_attribute_is_merged(db: Database) -> None:
    lamp = EspEntity(4, "light", "lamp", "Lamp", {"supports_brightness": True})
    fake = FakeConnect((INFO, [lamp]))
    esp, states = make(db, fake, encrypted=False)

    async def go() -> None:
        assert await esp.connect_device(MAC)
        assert fake.calls == [(HOST, None)]
        fake.sessions[0].on_state(4, "on", {"brightness": 128})  # type: ignore[misc]
        s = states.get(f"light.esphome_{MAC}_lamp")
        assert s is not None and s.value == "on"
        assert s.attributes == {"supports_brightness": True, "brightness": 128}

    asyncio.run(go())


def test_reconnect_picks_up_changes(db: Database) -> None:
    fake = FakeConnect((INFO, [RELAY, TEMP]), (INFO, [RELAY, FAN]))
    esp, states = make(db, fake)

    async def go() -> None:
        assert await esp.connect_device(MAC)
        fake.sessions[0].on_state(2, "20.0", {})  # type: ignore[misc]
        assert await esp.connect_device(MAC)
        assert fake.sessions[0].stopped  # the old session is closed first
        await fake.sessions[0].on_stop()  # type: ignore[misc]  # a stale session's stop changes nothing
        fake.sessions[1].on_state(3, "on", {})  # type: ignore[misc]
        assert value(states, f"sensor.esphome_{MAC}_temperature") == "unavailable"
        assert value(states, f"switch.esphome_{MAC}_fan") == "on"
        assert value(states, f"switch.esphome_{MAC}_relay") == "unknown"

    asyncio.run(go())


def test_failed_connect_is_unavailable_and_retried(db: Database, monkeypatch: pytest.MonkeyPatch,
                                                   caplog: pytest.LogCaptureFixture) -> None:
    monkeypatch.setattr(service, "BACKOFF", (0, 0))
    fake = FakeConnect((INFO, [RELAY]), OSError(KEY), OSError(KEY), (INFO, [RELAY]))
    esp, states = make(db, fake)
    relay = f"switch.esphome_{MAC}_relay"

    async def go() -> None:
        assert await esp.connect_device(MAC)
        fake.sessions[0].on_state(1, "on", {})  # type: ignore[misc]
        assert not await esp.connect_device(MAC)
        assert value(states, relay) == "unavailable"
        assert fake.sessions[1].stopped
        runner = asyncio.create_task(esp.run())
        for _ in range(100):
            await asyncio.sleep(0)
            if len(fake.sessions) == 4 and fake.sessions[3].on_state:
                break
        assert len(fake.sessions) == 4
        fake.sessions[3].on_state(1, "off", {})  # type: ignore[misc]
        assert value(states, relay) == "off"
        runner.cancel()
        with pytest.raises(asyncio.CancelledError):
            await runner
        assert all(s.stopped for s in fake.sessions)

    asyncio.run(go())
    assert "OSError" in caplog.text and KEY not in caplog.text


def test_unreadable_key_is_unavailable(db: Database, caplog: pytest.LogCaptureFixture) -> None:
    fake = FakeConnect((INFO, [RELAY]))
    esp, _ = make(db, fake)
    esp.credentials = Credentials(db, bytes(32))  # a different master key: the saved one can't be read

    assert not asyncio.run(esp.connect_device(MAC))
    assert fake.calls == []
    assert "add it again" in caplog.text


def test_detach_stops_session_and_removes_entities(db: Database) -> None:
    fake = FakeConnect((INFO, [RELAY, TEMP]))
    esp, states = make(db, fake)

    async def go() -> None:
        runner = asyncio.create_task(esp.run())
        for _ in range(100):
            await asyncio.sleep(0)
            if fake.sessions and fake.sessions[0].on_state:
                break
        assert states.get(f"switch.esphome_{MAC}_relay") is not None
        esp.detach(MAC)
        for _ in range(10):
            await asyncio.sleep(0)
        assert fake.sessions[0].stopped
        assert states.entities() == []
        assert len(fake.sessions) == 1  # no reconnect after detach
        esp.detach("unknown")
        runner.cancel()
        with pytest.raises(asyncio.CancelledError):
            await runner

    asyncio.run(go())


def test_lock_open_and_jammed() -> None:
    assert value_of(LockEntityState(key=10, state=LockState.OPEN)) == (10, "unlocked", {})
    assert value_of(LockEntityState(key=10, state=LockState.JAMMED)) == (10, "jammed", {})
    assert value_of(LockEntityState(key=10, state=LockState.LOCKING)) is None
    assert value_of(LockEntityState(key=10, state=LockState.UNLOCKING)) is None


def test_crash_outside_start_is_logged_and_retried(db: Database, monkeypatch: pytest.MonkeyPatch,
                                                   caplog: pytest.LogCaptureFixture) -> None:
    monkeypatch.setattr(service, "BACKOFF", (0,))
    fake = FakeConnect((INFO, [RELAY]))
    calls = 0

    def flaky(host: str, key: str | None) -> FakeSession:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise RuntimeError(KEY)
        return fake(host, key)

    esp, states = make(db, fake)
    esp.connect = flaky

    async def go() -> None:
        runner = asyncio.create_task(esp.run())
        for _ in range(100):
            await asyncio.sleep(0)
            if fake.sessions and fake.sessions[0].on_state:
                break
        assert calls == 2
        fake.sessions[0].on_state(1, "on", {})  # type: ignore[misc]
        assert value(states, f"switch.esphome_{MAC}_relay") == "on"
        runner.cancel()
        with pytest.raises(asyncio.CancelledError):
            await runner
        assert fake.sessions[0].stopped

    asyncio.run(go())
    assert "RuntimeError" in caplog.text and KEY not in caplog.text


def test_real_session_turns_off_library_error_logs(monkeypatch: pytest.MonkeyPatch) -> None:
    from aioesphomeapi.client import APIClient
    from aioesphomeapi.core import RequiresEncryptionAPIError

    from cave.integrations.esphome.session import connect

    seen: dict[str, Any] = {}

    async def recorder(self: Any, **kwargs: Any) -> None:
        seen.update(kwargs)
        raise RequiresEncryptionAPIError("needs a key")

    monkeypatch.setattr(APIClient, "connect", recorder)

    async def go() -> None:
        session = connect(HOST, None)
        with pytest.raises(EncryptionRequired):
            await session.start(lambda *_: None, FakeSession((INFO, [])).stop)
        await session.stop()

    asyncio.run(go())
    assert seen["log_errors"] is False and seen["login"] is True


LAMP = EspEntity(4, "light", "lamp", "Lamp", {"supports_brightness": True})
LEVEL = EspEntity(5, "number", "level", "Level", {"min": 0.0, "max": 10.0, "step": 1.0})
MODE = EspEntity(6, "select", "mode", "Mode", {"options": ["eco", "fast"]})
BELL = EspEntity(7, "button", "bell", "Bell", {})
BLIND = EspEntity(8, "cover", "blind", "Blind", {})
DOOR = EspEntity(9, "lock", "door", "Door", {})
ALL = [RELAY, LAMP, LEVEL, MODE, BELL, BLIND, DOOR]


def ent(e: EspEntity) -> str:
    return f"{e.capability}.esphome_{MAC}_{e.object_id}"


def test_commands_reach_the_session(db: Database) -> None:
    fake = FakeConnect((INFO, ALL))
    esp, states = make(db, fake)

    async def go() -> None:
        assert await esp.connect_device(MAC)
        session = fake.sessions[0]
        session.on_state(1, "on", {})
        session.on_state(4, "off", {})
        rows = [
            (RELAY, "turn_on", {}, "turn_on", {}), (RELAY, "turn_off", {}, "turn_off", {}),
            (RELAY, "toggle", {}, "turn_off", {}),  # it is on
            (LAMP, "turn_on", {"brightness": 255}, "turn_on", {"brightness": 255}),
            (LAMP, "turn_on", {}, "turn_on", {}), (LAMP, "turn_off", {}, "turn_off", {}),
            (LAMP, "toggle", {}, "turn_on", {}),  # it is off
            (LEVEL, "set_value", {"value": 4}, "set_value", {"value": 4}),
            (MODE, "select_option", {"option": "eco"}, "select_option", {"option": "eco"}),
            (BELL, "press", {}, "press", {}),
            (BLIND, "open", {}, "open", {}), (BLIND, "close", {}, "close", {}), (BLIND, "stop", {}, "stop", {}),
            (DOOR, "lock", {}, "lock", {}), (DOOR, "unlock", {}, "unlock", {}),
        ]
        for e, command, args, sent, sent_args in rows:
            session.sent.clear()
            await states.command(ent(e), command, args)
            assert session.sent == [(e.key, sent, sent_args)], (e.object_id, command)
        session.on_state(1, "off", {})
        session.sent.clear()
        await states.command(ent(RELAY), "toggle", {})
        assert session.sent == [(1, "turn_on", {})]

    asyncio.run(go())


def test_real_session_calls_the_library(monkeypatch: pytest.MonkeyPatch) -> None:
    from aioesphomeapi import LockCommand
    from aioesphomeapi.client import APIClient

    from cave.integrations.esphome.session import connect

    calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []
    for name in ("switch_command", "light_command", "number_command", "select_command", "button_command",
                 "cover_command", "lock_command"):
        monkeypatch.setattr(APIClient, name, lambda self, *a, _n=name, **k: calls.append((_n, a, k)))
    rows: list[tuple[EspEntity, str, dict[str, Any], tuple[str, tuple[Any, ...], dict[str, Any]]]] = [
        (RELAY, "turn_on", {}, ("switch_command", (1, True), {})),
        (RELAY, "turn_off", {}, ("switch_command", (1, False), {})),
        (LAMP, "turn_on", {"brightness": 255}, ("light_command", (4,), {"state": True, "brightness": 1.0})),
        (LAMP, "turn_on", {}, ("light_command", (4,), {"state": True, "brightness": None})),
        (LAMP, "turn_off", {}, ("light_command", (4,), {"state": False})),
        (LEVEL, "set_value", {"value": 4}, ("number_command", (5, 4.0), {})),
        (MODE, "select_option", {"option": "eco"}, ("select_command", (6, "eco"), {})),
        (BELL, "press", {}, ("button_command", (7,), {})),
        (BLIND, "open", {}, ("cover_command", (8,), {"position": 1.0})),
        (BLIND, "close", {}, ("cover_command", (8,), {"position": 0.0})),
        (BLIND, "stop", {}, ("cover_command", (8,), {"stop": True})),
        (DOOR, "lock", {}, ("lock_command", (9, LockCommand.LOCK), {})),
        (DOOR, "unlock", {}, ("lock_command", (9, LockCommand.UNLOCK), {})),
    ]

    async def go() -> None:
        session = connect(HOST, None)
        for e, command, args, expected in rows:
            calls.clear()
            await session.command(e, command, args)
            assert calls == [expected], (e.object_id, command)
        calls.clear()
        with pytest.raises(ValueError, match="can't press"):
            await session.command(RELAY, "press", {})
        assert calls == []

    asyncio.run(go())


def test_unknown_command_refused(db: Database) -> None:
    fake = FakeConnect((INFO, ALL))
    esp, states = make(db, fake)

    async def go() -> None:
        assert await esp.connect_device(MAC)
        for e, command in [(RELAY, "press"), (BELL, "turn_on"), (BLIND, "toggle"), (DOOR, "open_latch"),
                           (DOOR, "toggle")]:
            with pytest.raises(ValueError, match="^" + f"This device can't {command.replace('_', ' ')}."):
                await states.command(ent(e), command, {})
        assert fake.sessions[0].sent == []

    asyncio.run(go())


def test_offline_command_says_not_responding(db: Database, caplog: pytest.LogCaptureFixture) -> None:
    fake = FakeConnect((INFO, [RELAY]))
    esp, states = make(db, fake)

    async def go() -> None:
        assert await esp.connect_device(MAC)
        session = fake.sessions[0]
        await session.on_stop()  # the session is gone
        with pytest.raises(ValueError, match="isn't responding"):
            await states.command(ent(RELAY), "turn_on", {})
        assert await esp.connect_device(MAC)
        session = fake.sessions[-1]
        session.fail = True  # the library fails while sending
        with caplog.at_level(logging.WARNING), pytest.raises(ValueError, match="isn't responding") as err:
            await states.command(ent(RELAY), "turn_on", {})
        assert err.value.__suppress_context__ and KEY not in str(err.value)
        assert session.sent == []

    asyncio.run(go())
    assert "RuntimeError" in caplog.text and KEY not in caplog.text


SAVED = [
    {"entity": f"switch.esphome_{MAC}_relay", "capability": "switch", "name": "Relay", "attributes": {}},
    {"entity": f"sensor.esphome_{MAC}_temperature", "capability": "sensor", "name": "Temperature",
     "attributes": {"unit": "°C"}},
]


def saving(db: Database, fake: FakeConnect, settings: dict[str, Any]
           ) -> tuple[EsphomeIntegration, StateMachine, list[tuple[str, dict[str, Any]]]]:
    creds = Credentials(db, bytes(range(32)))
    states = StateMachine(EventBus())
    saved: list[tuple[str, dict[str, Any]]] = []
    esp = EsphomeIntegration(states, creds, fake, save_settings=lambda mac, s: saved.append((mac, s)))
    esp.attach(Device("esphome", MAC, HOST, "esp32dev", "Workshop node", {"encrypted": False, **settings}))
    return esp, states, saved


def test_saved_entities_are_unavailable_before_any_connect(db: Database) -> None:
    esp, states, saved = saving(db, FakeConnect(OSError()), {"entities": SAVED})
    relay, temp = ent(RELAY), ent(TEMP)
    assert states.entity(relay) == Entity(relay, "Workshop node Relay", None, "switch")
    assert value(states, relay) == value(states, temp) == "unavailable"
    assert states.get(temp).attributes == {"unit": "°C"}  # type: ignore[union-attr]
    with pytest.raises(ValueError, match="isn't responding"):  # controllable, but no session yet
        asyncio.run(states.command(relay, "turn_on", {}))
    esp.detach(MAC)
    assert states.entities() == [] and saved == []


def test_connect_saves_a_changed_entity_list(db: Database) -> None:
    fake = FakeConnect((INFO, [RELAY, TEMP]), (INFO, [RELAY, TEMP]), (INFO, [RELAY, FAN]))
    esp, _, saved = saving(db, fake, {})

    async def go() -> None:
        assert await esp.connect_device(MAC)
        assert saved == [(MAC, {"entities": SAVED})]
        assert await esp.connect_device(MAC)
        assert len(saved) == 1  # unchanged: not saved again
        assert await esp.connect_device(MAC)
        fan = {"entity": ent(FAN), "capability": "switch", "name": "Fan", "attributes": {}}
        assert saved[-1] == (MAC, {"entities": [*SAVED, fan]})

    asyncio.run(go())
    json.dumps(saved)  # what's saved is JSON


def test_restart_shows_saved_entities_unavailable(db: Database) -> None:
    first, _, saved = saving(db, FakeConnect((INFO, [RELAY, TEMP])), {})
    assert asyncio.run(first.connect_device(MAC))
    _, states, _ = saving(db, FakeConnect(OSError()), json.loads(json.dumps(saved[-1][1])))  # CAVE restarts, the device is off
    assert value(states, ent(RELAY)) == value(states, ent(TEMP)) == "unavailable"
