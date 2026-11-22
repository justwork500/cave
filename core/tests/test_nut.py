import asyncio
import functools
from collections.abc import Awaitable, Callable
from typing import Any

import pytest

from cave.credentials import Credentials
from cave.db import Database
from cave.integrations.base import Device, PairingError
from cave.integrations.nut import client
from cave.integrations.nut.client import NutError, parse_line
from cave.integrations.nut.service import NutIntegration
from cave.state import EventBus, StateMachine

HOST, OTHER = "192.168.1.60", "192.168.1.61"


def runs(test: Callable[..., Awaitable[None]]) -> Callable[..., None]:
    @functools.wraps(test)
    def run(*args: Any, **kwargs: Any) -> None:
        asyncio.run(test(*args, **kwargs))
    return run


Server = dict[str, Any]  # {"ups": {name: description}, "vars": {name: {variable: value}}}


class FakeWriter:
    def __init__(self) -> None:
        self.written: list[bytes] = []

    def write(self, data: bytes) -> None:
        self.written.append(data)

    async def drain(self) -> None: ...

    def close(self) -> None: ...

    async def wait_closed(self) -> None: ...


def reader_with(*lines: str, eof: bool = True) -> asyncio.StreamReader:
    r = asyncio.StreamReader()
    r.feed_data("".join(f"{line}\n" for line in lines).encode())
    if eof:
        r.feed_eof()
    return r


def connect(monkeypatch: pytest.MonkeyPatch, reader: asyncio.StreamReader) -> FakeWriter:
    writer = FakeWriter()

    async def open_connection(host: str, port: int) -> tuple[asyncio.StreamReader, FakeWriter]:
        assert port == 3493
        return reader, writer

    monkeypatch.setattr(asyncio, "open_connection", open_connection)
    return writer


def test_parse_line() -> None:
    assert parse_line('VAR ups battery.charge "100"') == ["VAR", "ups", "battery.charge", "100"]
    assert parse_line(r'UPS ups "Back \"UPS\" \\ 1"')[2] == r'Back "UPS" \ 1'


@runs
async def test_exchange_reads_list_replies(monkeypatch: pytest.MonkeyPatch) -> None:
    writer = connect(monkeypatch, reader_with(
        "BEGIN LIST UPS", 'UPS rack "Rack UPS"', "END LIST UPS",
        "BEGIN LIST VAR rack", 'VAR rack ups.load "12"', "END LIST VAR rack"))
    rows = await client.exchange(HOST, ["LIST UPS", "LIST VAR rack"])
    assert rows == [["UPS", "rack", "Rack UPS"], ["VAR", "rack", "ups.load", "12"]]
    assert writer.written == [b"LIST UPS\n", b"LIST VAR rack\n", b"LOGOUT\n"]


@runs
async def test_exchange_refused_and_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    connect(monkeypatch, reader_with("ERR ACCESS-DENIED"))
    with pytest.raises(NutError, match="^refused ACCESS-DENIED$"):
        await client.exchange(HOST, ["LIST UPS"])
    connect(monkeypatch, reader_with("BEGIN LIST UPS"))  # the server hangs up mid-reply
    with pytest.raises(NutError, match="^no answer$"):
        await client.exchange(HOST, ["LIST UPS"])


@runs
async def test_exchange_too_large(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(client, "MAX_LINES", 5)
    connect(monkeypatch, reader_with("BEGIN LIST UPS", *['UPS a "b"'] * 10))
    with pytest.raises(NutError, match="^too large$"):
        await client.exchange(HOST, ["LIST UPS"])


@runs
async def test_exchange_times_out(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(client, "TIMEOUT_SECONDS", 0.05)
    connect(monkeypatch, reader_with("BEGIN LIST UPS", eof=False))  # never ends the LIST
    with pytest.raises(NutError, match="^no answer$"):
        await client.exchange(HOST, ["LIST UPS"])


class FakeNut:
    def __init__(self) -> None:
        self.servers: dict[str, Server | Exception] = {}

    async def __call__(self, host: str, commands: list[str]) -> list[list[str]]:
        server = self.servers[host]
        if isinstance(server, Exception):
            raise server
        rows: list[list[str]] = []
        for command in commands:
            if command == "LIST UPS":
                rows += [["UPS", n, d] for n, d in server["ups"].items()]
            else:
                name = command.removeprefix("LIST VAR ")
                if name not in server["ups"]:
                    raise NutError("refused UNKNOWN-UPS")
                if word := server.get("refused", {}).get(name):
                    raise NutError(f"refused {word}")
                rows += [["VAR", name, k, v] for k, v in server["vars"].get(name, {}).items()]
        return rows


def make(db: Database) -> tuple[NutIntegration, StateMachine, FakeNut]:
    fake = FakeNut()
    fake.servers[HOST] = {"ups": {"rack": "Rack UPS", "desk": "Desk UPS"}, "vars": {
        "desk": {"ups.status": "OB DISCHRG", "battery.charge": "87", "battery.runtime": "1260",
                 "ups.load": "23", "input.voltage": "230.04"}}}
    states = StateMachine(EventBus())
    return NutIntegration(states, Credentials(db, bytes(range(32))), fake), states, fake


def attach(nut: NutIntegration, host: str = HOST, device_id: str = "rack") -> None:
    ups = {"rack": "Rack UPS", "desk": "Desk UPS"} if host == HOST else {"attic": ""}
    nut.attach(Device("nut", device_id, host, "NUT server", "UPS server", {"ups": ups}))


def value(states: StateMachine, entity: str) -> str:
    current = states.get(entity)
    assert current is not None
    return current.value


def attribute(states: StateMachine, entity: str, key: str) -> Any:
    current = states.get(entity)
    assert current is not None
    return current.attributes[key]


@runs
async def test_probe_and_pair(db: Database) -> None:
    nut, _, fake = make(db)
    found = await nut.probe(HOST)
    assert found is not None
    assert (found.device_id, found.host, found.settings) == ("rack", HOST, {"ups": {"rack": "Rack UPS", "desk": "Desk UPS"}})
    fake.servers["192.168.1.62"] = {"ups": {}, "vars": {}}
    fake.servers["192.168.1.63"] = NutError("no answer")
    for host in ("192.168.1.62", "192.168.1.63"):
        assert await nut.probe(host) is None
        with pytest.raises(PairingError, match=r"^This doesn't look like a NUT server\. CAVE needs upsd on port 3493\.$"):
            await nut.pair(host, None)


@runs
async def test_device_id_is_first_ups_cleaned(db: Database) -> None:
    nut, _, fake = make(db)
    fake.servers[HOST] = {"ups": {"Desk UPS-1": ""}, "vars": {}}
    found, creds = await nut.pair(HOST, None)
    assert found.device_id == "desk_ups_1" and creds == {}


@runs
async def test_poll_sets_entities(db: Database) -> None:
    nut, states, _ = make(db)
    attach(nut)
    assert value(states, "sensor.nut_desk_battery") == "unavailable"
    await nut.poll()
    assert value(states, "binary_sensor.nut_desk_on_battery") == "on"
    assert value(states, "binary_sensor.nut_desk_low_battery") == "off"
    assert value(states, "sensor.nut_desk_battery") == "87"
    assert attribute(states, "sensor.nut_desk_battery", "unit") == "%"
    assert value(states, "sensor.nut_desk_runtime") == "21"
    assert value(states, "sensor.nut_desk_load") == "23"
    assert value(states, "sensor.nut_desk_input_voltage") == "230.0"
    assert attribute(states, "sensor.nut_desk_input_voltage", "unit") == "V"
    assert value(states, "sensor.nut_rack_battery") == "unavailable"  # the rack UPS reported nothing
    entity = states.entity("sensor.nut_desk_battery")
    assert entity is not None and entity.name == "Desk UPS Battery"


@runs
async def test_missing_and_odd_values(db: Database) -> None:
    nut, states, fake = make(db)
    desk = fake.servers[HOST]["vars"]["desk"]  # type: ignore[index]
    del desk["input.voltage"]
    desk["ups.load"] = "n/a"
    attach(nut)
    await nut.poll()
    assert value(states, "sensor.nut_desk_input_voltage") == "unavailable"
    assert value(states, "sensor.nut_desk_load") == "unavailable"
    assert value(states, "sensor.nut_desk_battery") == "87"
    assert value(states, "sensor.nut_desk_runtime") == "21"


@runs
async def test_new_ups_appears_and_gone_ups_unavailable(db: Database) -> None:
    nut, states, fake = make(db)
    attach(nut)
    await nut.poll()
    fake.servers[HOST] = {"ups": {"desk": "Desk UPS", "new-one": ""}, "vars": {
        "desk": {"ups.status": "OL", "battery.charge": "100"}, "new-one": {"battery.charge": "55"}}}
    await nut.poll()
    assert value(states, "sensor.nut_new_one_battery") == "55"
    entity = states.entity("sensor.nut_new_one_battery")
    assert entity is not None and entity.name == "new-one Battery"
    assert value(states, "sensor.nut_desk_battery") == "100"
    assert value(states, "binary_sensor.nut_desk_on_battery") == "off"
    assert value(states, "sensor.nut_rack_battery") == "unavailable"
    assert value(states, "binary_sensor.nut_rack_on_battery") == "unavailable"


@runs
async def test_name_collision_refused(db: Database) -> None:
    nut, _, fake = make(db)
    attach(nut)
    fake.servers[OTHER] = {"ups": {"Desk": ""}, "vars": {}}
    with pytest.raises(PairingError, match=r"^Another NUT server already has a UPS called desk\. Rename one in ups\.conf\.$"):
        await nut.pair(OTHER, None)
    found, _ = await nut.pair(HOST, None)  # the same server again, at any address, is an update
    assert found.device_id == "rack"
    fake.servers["192.168.1.71"] = {"ups": {"rack": "Rack UPS"}, "vars": {}}  # the same server at a new address is an update
    found, _ = await nut.pair("192.168.1.71", None)
    assert found.device_id == "rack"


@runs
async def test_offline_reads_unavailable(db: Database) -> None:
    nut, states, fake = make(db)
    fake.servers[OTHER] = {"ups": {"attic": ""}, "vars": {"attic": {"battery.charge": "70"}}}
    attach(nut)
    attach(nut, OTHER, "attic")
    await nut.poll()
    assert value(states, "sensor.nut_desk_battery") == "87"
    fake.servers[HOST] = NutError("no answer")
    await nut.poll()
    assert value(states, "sensor.nut_desk_battery") == "unavailable"
    assert value(states, "binary_sensor.nut_desk_on_battery") == "unavailable"
    assert value(states, "sensor.nut_attic_battery") == "70"


@runs
async def test_stale_ups_does_not_blank_its_neighbour(db: Database) -> None:
    nut, states, fake = make(db)
    fake.servers[HOST]["refused"] = {"rack": "DATA-STALE"}  # type: ignore[index]
    attach(nut)
    await nut.poll()
    assert value(states, "sensor.nut_desk_battery") == "87"
    assert value(states, "binary_sensor.nut_desk_on_battery") == "on"
    assert value(states, "sensor.nut_rack_battery") == "unavailable"
    assert value(states, "binary_sensor.nut_rack_on_battery") == "unavailable"


@runs
async def test_detach_removes_entities(db: Database) -> None:
    nut, states, _ = make(db)
    attach(nut)
    nut.detach("rack")
    assert states.get("sensor.nut_desk_battery") is None
    assert states.get("binary_sensor.nut_rack_low_battery") is None
    await nut.poll()  # nothing attached, nothing happens
    nut.detach("rack")


@runs
async def test_exchange_oversized_line_is_too_large(monkeypatch: pytest.MonkeyPatch) -> None:
    connect(monkeypatch, reader_with("BEGIN LIST UPS", "UPS a " + "x" * 200_000))
    with pytest.raises(NutError, match="^too large$"):
        await client.exchange(HOST, ["LIST UPS"])


@runs
async def test_too_large_reply_reads_unavailable(db: Database) -> None:
    nut, states, fake = make(db)
    attach(nut)
    await nut.poll()
    fake.servers[HOST] = NutError("too large")
    await nut.poll()
    assert value(states, "sensor.nut_desk_battery") == "unavailable"


@runs
async def test_same_server_repairs_to_its_old_id(db: Database) -> None:
    nut, _, fake = make(db)
    attach(nut)  # attached as "rack"
    fake.servers[HOST] = {"ups": {"desk": "Desk UPS"}, "vars": {}}  # its first UPS was removed
    found, _ = await nut.pair(HOST, None)
    assert found.device_id == "rack"
    fake.servers[OTHER] = {"ups": {"zzz": "", "rack": ""}, "vars": {}}  # another server with an overlapping name
    with pytest.raises(PairingError, match="already has a UPS called rack"):
        await nut.pair(OTHER, None)


@runs
async def test_non_finite_readings_are_unavailable(db: Database) -> None:
    nut, states, fake = make(db)
    desk = fake.servers[HOST]["vars"]["desk"]  # type: ignore[index]
    desk.update({"input.voltage": "nan", "battery.charge": "inf", "ups.load": "-inf", "battery.runtime": "nan"})
    attach(nut)
    await nut.poll()
    for key in ("input_voltage", "battery", "load", "runtime"):
        assert value(states, f"sensor.nut_desk_{key}") == "unavailable"
