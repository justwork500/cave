# CAVE Phase 2, Plan 3: Sensors and ESPHome — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** CAVE reads its own host's health, any NUT-managed UPS, IQAir AirVisual Pro monitors, and any ESPHome device. ESPHome devices are also controlled from CAVE, and all of them are usable on dashboards, in automations and under access control.

**Architecture:**
- **System monitor** is built in rather than added. It reads `/proc`, `/sys` and the data folder's disk inside the core, with no network, and registers `sensor.cave_host_*` entities at start.
- **NUT, AirVisual Pro and ESPHome** are plan 1 `Integration`s, registered in `INTEGRATIONS` like plan 2's. Each takes its transport as a constructor argument, so tests pass a fake device instead:
  - NUT: an `exchange` function.
  - AirVisual: a `read` function.
  - ESPHome: a `connect` factory.
- **ESPHome is push.** CAVE holds one connection per device and gets state changes as they happen; the other two are polled.

**Tech Stack:**
- Python 3.13 standard library (`asyncio` streams, `asyncio.to_thread`).
- New dependency `aioesphomeapi` (MIT), for ESPHome's native API, which is protobuf with Noise encryption.
- New dependency `smbprotocol` (MIT), for the AirVisual Pro's file share.
- Licences were checked on 2026-11-22. `aioesphomeapi` pulls in `zeroconf`, which is LGPL-2.1: a weak-copyleft library used unmodified as its own package. It's not GPL, so the spec's anti-goal allows it. Every other library it brings in is MIT, BSD, Apache or PSF.

**Spec:** `docs/superpowers/specs/2026-11-08-cave-phase2-design.md` (sections "Batch 1", "How an integration fits in", "Constraints", "Anti-goals").

**Where this plan sits.** Plan 3 of six. Plans 1 and 2 are merged, so the following already exist:
- The registry in `core/cave/integrations/base.py` (`Found.settings` included).
- `Credentials`.
- `cave/integrations/http.py` (`DeviceError`, `NOT_RESPONDING`).
- `check_command` in `cave/controls.py`.
- WLED, Shelly, Hue and Fully Kiosk, as patterns to copy:
  - Entities are registered at `attach` and read `unavailable` until the first reading.
  - `_poll_one` returns if the device was detached.
  - `poll()` gathers with `return_exceptions=True` and logs only the device id and the exception's type name.

## Decisions (builder's calls; the spec leaves libraries, entity names and intervals to the builder)

- **Built for any household.** CAVE is an open-source platform. Nothing in code, defaults or docs assumes a particular home, network, server or device model. Each integration covers its device family broadly:
  - Any `upsd` and any UPS driver.
  - Any AirVisual Pro firmware's file layout.
  - Every common ESPHome entity type.
  - Whatever a device doesn't report reads `unavailable`; it doesn't fail the device.
- **System monitor is always on,** not an entry in Add device. It has no address or pairing, and every install has a host. It runs on Linux, which is what CAVE ships on. Where a reading doesn't exist (no thermal sensor in a VM, or a development machine that isn't Linux), that sensor reads `unavailable` and the rest still work.
- **NUT: CAVE talks to `upsd` on TCP port 3493,** never to a web front end.
  - One added device is one NUT server, and every UPS it lists becomes a set of entities.
  - Reading needs no sign-in in NUT, so pairing is `none`. CAVE sends no commands to the UPS.
  - Identity: a UPS name in `ups.conf` is stable and the server address isn't. So the device id is the cleaned name of the server's first UPS in name order, and entity ids use each UPS's cleaned name.
  - Adding a second server that has a UPS name already in use is refused, with a message saying to rename one.
  - Polled every 5 seconds, so an "on battery" automation reacts quickly.
- **AirVisual Pro:** the unit's Samba share `airvisual` with username `airvisual` and the password shown on the unit. CAVE reads `latest_config_measurements.json` every 30 seconds.
  - The file's layout differs between firmware versions, so CAVE accepts `measurements` as either an object or a one-item list, and values as numbers or numeric strings.
  - The AQI follows the unit's own US or China setting.
- **Temperatures are in °C** for AirVisual, as Hue's are. A household-wide unit setting is a later, cross-cutting change.
- **ESPHome:** CAVE maps whichever of these types a device exposes:
  - `switch`, `light` (brightness 0–255 ⇄ ESPHome's 0–1), `sensor` and `text_sensor` (both become `sensor`), `binary_sensor`, `number`, `select`, `button`, `cover` and `lock`.
  - Other types (climate, fan, media player and so on) are skipped and named once in the log and in the doc.
  - Pairing is `key`. The encryption key is optional, because a device without `api: encryption:` has none. The deprecated API password isn't supported: CAVE refuses it with a message saying to switch the device to an encryption key.
  - Entity ids are `<capability>.esphome_<mac>_<object_id>`. A duplicate `object_id` on one device (sub-devices) gets `_<key>` appended.
  - Reconnects back off from 5 to 60 seconds.

## Global Constraints

- Tests never touch real devices or the network (`CLAUDE.md`). Integrations are tested with fake transports.
- Integration settings live in the database, not in `/config` files.
- Credentials are never stored in plain text, never logged, and never sent back to the browser. Log a library exception by its type name only, because its text may hold addresses or secrets.
- Every command goes through `can_control` and `check_command` (unchanged: `StateMachine.command` does both).
- No GPL library in the core. This plan adds exactly `aioesphomeapi>=46,<47` and `smbprotocol>=1.15,<2`.
- A device's stable identity is its MAC address, serial number or (NUT) its UPS name, never its IP address.
- A device that stops answering reads as `unavailable` and comes back on its own.
- Nothing specific to one household: no addresses, hostnames, device names or models as defaults, in code or docs.
- Each integration gets a page in `docs/integrations/`, written like `kasa.md`, linked from `docs/integrations/README.md`.
- Run from `core/`: `ruff check .`, `mypy --strict cave`, `pytest`. From `console/`: `pnpm lint`, `pnpm test`.
- Commits: Conventional Commits, `git commit -s`.

## Review Focus

1. **A device that vanishes mid-connection** (unplugged, Wi-Fi drop, half-open socket). NUT and AirVisual read `unavailable` within one poll and never wait longer than their timeout. An ESPHome device's entities go `unavailable` when its connection stops, and come back when the device does. Pinned in Tasks 2, 3 and 4.
2. **A reading that isn't a number:**
   - NUT's missing variables or text in a numeric one.
   - AirVisual's string values or missing keys.
   - ESPHome's `missing_state` or `NaN`.

   Each reads `unavailable`, never `nan`, `None` or a crash. Pinned in Tasks 2, 3 and 4.
3. **A host that lacks a reading** (no thermal zone, a VM, no `/proc` at all). Only that sensor reads `unavailable`. Pinned in Task 1.
4. **A device whose setup changes:**
   - A UPS added to `ups.conf`, or ESPHome entities added or removed by an update.
   - New ones appear on the next poll or reconnect; removed ones read `unavailable` rather than vanishing from dashboards.
   - Pinned in Tasks 2 and 4.
5. **A secret reaching a log or an error:** the AirVisual password, the ESPHome encryption key, a wrong key. The message is fixed and plain, and the secret's text is absent from `caplog.text`. Pinned in Tasks 3 and 4.

---

### Task 1: System monitor

**Files:**
- Create: `core/cave/integrations/system/__init__.py` (empty), `core/cave/integrations/system/service.py`
- Modify: `core/cave/api/app.py` (create it and call `start()` in `create_app` as `app.state.system`; create and cancel its `run()` task in `lifespan` beside `integrations_task`)
- Create: `docs/integrations/system-monitor.md`; modify `docs/integrations/README.md`
- Test: `core/tests/test_system_monitor.py`

**Interfaces:**
- Produces: `SystemMonitor(states: StateMachine, data_dir: Path, proc: Path = Path("/proc"), sys: Path = Path("/sys"))`, with `POLL_SECONDS = 15.0`, `start() -> None` (registers the entities and takes the first CPU sample), `poll() -> None` and `run() -> None`. `data_dir` is `settings.db_path.parent`.
- Entities, all `sensor`, all registered at `start()` as `unavailable`:

| Entity | Name | Value | Attribute `unit` |
|---|---|---|---|
| `sensor.cave_host_cpu` | CAVE host CPU | busy share of `/proc/stat`'s `cpu` line between two samples, whole % | `%` |
| `sensor.cave_host_memory` | CAVE host memory | `(MemTotal − MemAvailable) / MemTotal` from `/proc/meminfo`, whole % | `%` |
| `sensor.cave_host_disk` | CAVE host disk | `shutil.disk_usage(data_dir)` used share, whole % | `%` |
| `sensor.cave_host_temperature` | CAVE host temperature | highest `/sys/class/thermal/thermal_zone*/temp` ÷ 1000, one decimal | `°C` |
| `sensor.cave_host_uptime` | CAVE host uptime | first field of `/proc/uptime` ÷ 3600, whole hours | `h` |

- [ ] **Step 1: Write the failing tests** with fake `proc`/`sys` trees under `tmp_path`:
  - `test_readings_from_fake_host`: after `start()`, rewrite `stat` and call `poll()`. Each sensor holds the value computed from the fake files (for example `cpu 100 0 100 800 0 0 0 0` then `cpu 200 0 200 1400 0 0 0 0` gives `25`) and carries its `unit`.
  - `test_missing_reading_is_unavailable_alone`: with no `thermal_zone*` and no `meminfo`, those two read `unavailable` and the others still have values.
  - `test_no_proc_at_all`: a `proc` that doesn't exist gives no exception, and CPU, memory and uptime read `unavailable`.
  - `test_garbage_file_is_unavailable`: a `meminfo` with `MemTotal: 0 kB` or text where numbers belong reads `unavailable`, not a crash or a division error.
  - `test_registered_in_the_app`: `create_app` with test settings lists `sensor.cave_host_cpu` in `app.state.states`.

- [ ] **Step 2: Run and see them fail**

Run: `pytest tests/test_system_monitor.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'cave.integrations.system'`.

- [ ] **Step 3: Implement `SystemMonitor`** and wire it into `create_app` and `lifespan`. Each reading is its own small function, and its errors only make that one sensor `unavailable`. Write `docs/integrations/system-monitor.md` (what it shows, that it's always on, why a reading can be unavailable in a VM or container) and link it.

- [ ] **Step 4: Run the tests and the suite**

Run: `pytest tests/test_system_monitor.py -v && pytest -q && ruff check . && mypy --strict cave`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add core/cave/integrations/system core/cave/api/app.py core/tests/test_system_monitor.py docs/integrations/system-monitor.md docs/integrations/README.md
git commit -s -m "feat(integrations): system monitor for the CAVE host"
```

### Task 2: NUT (UPS)

**Files:**
- Create: `core/cave/integrations/nut/__init__.py` (empty), `core/cave/integrations/nut/client.py`, `core/cave/integrations/nut/service.py`
- Modify: `core/cave/api/app.py` (append `NutIntegration` to `INTEGRATIONS`)
- Create: `docs/integrations/nut.md`; modify `docs/integrations/README.md`
- Test: `core/tests/test_nut.py`

**Interfaces:**
- Produces, in `client.py`:

```python
PORT = 3493
TIMEOUT_SECONDS = 5.0
MAX_LINES = 2000

class NutError(Exception): ...  # fixed messages: "no answer", "refused <ERR word>", "too large"

Exchange = Callable[[str, list[str]], Awaitable[list[list[str]]]]

def parse_line(line: str) -> list[str]: ...
    # splits on spaces; a "quoted value" is one word, with \" and \\ unescaped
async def exchange(host: str, commands: list[str]) -> list[list[str]]: ...
    # one connection: sends each command, collects its reply lines (a LIST reply runs to its
    # "END LIST" line; any other reply is one line), sends LOGOUT, closes. An "ERR x" reply raises
    # NutError("refused x"). The whole exchange is bounded by TIMEOUT_SECONDS.
```

- Produces, in `service.py`: `NutIntegration(states: StateMachine, credentials: Credentials, exchange: Exchange = exchange)` with `domain = "nut"`, `title = "NUT (UPS)"`, `pairing = "none"`, `pairing_hint = ""`, `POLL_SECONDS = 5.0`.
  - `probe`: `LIST UPS`. With at least one UPS it gives `Found(<cleaned first UPS name>, host, "NUT server", "UPS server")` with `settings={"ups": {name: description}}`. An error or no UPS gives `None`.
  - `pair(host, None)`: the same as `probe`. It raises `PairingError("This doesn't look like a NUT server. CAVE needs upsd on port 3493.")` when nothing is found, and `PairingError("Another NUT server already has a UPS called <name>. Rename one in ups.conf.")` when a cleaned name is already used by another attached NUT device.
  - Names are cleaned to lowercase, with runs of anything outside `[a-z0-9]` becoming `_`.
  - Entities per UPS `u`, named `<description or name> <label>`:

| Entity | From | Value | `unit` |
|---|---|---|---|
| `sensor.nut_<u>_battery` | `battery.charge` | whole number | `%` |
| `sensor.nut_<u>_runtime` | `battery.runtime` (seconds) | whole minutes | `min` |
| `sensor.nut_<u>_load` | `ups.load` | whole number | `%` |
| `sensor.nut_<u>_input_voltage` | `input.voltage` | one decimal | `V` |
| `binary_sensor.nut_<u>_on_battery` | `ups.status` contains the word `OB` | `on`/`off` | — |
| `binary_sensor.nut_<u>_low_battery` | `ups.status` contains the word `LB` | `on`/`off` | — |

  - A poll sends `LIST UPS`, then `LIST VAR <name>` for each UPS, in one exchange. A missing or non-numeric variable makes only its entity `unavailable`. A UPS that's new since pairing gets its entities on that poll; a UPS no longer listed reads `unavailable`.

- [ ] **Step 1: Write the failing tests:**
  - `test_parse_line`: `VAR ups battery.charge "100"` gives `["VAR", "ups", "battery.charge", "100"]`, and `UPS ups "Back \"UPS\" \\ 1"` gives the description `Back "UPS" \ 1`.
  - `test_exchange_reads_list_replies`: monkeypatch `asyncio.open_connection` to return a `StreamReader` fed a `LIST UPS` reply and a fake writer. The result is one reply per command, `LOGOUT` was written, and an `ERR ACCESS-DENIED` line raises `NutError("refused ACCESS-DENIED")`.
  - `test_exchange_times_out`: a reader that never ends a `LIST` raises `NutError("no answer")` after a patched `TIMEOUT_SECONDS = 0.05`.
  - `test_probe_and_pair`: a fake exchange with UPSes `rack` and `desk` gives the device id `desk` and `settings["ups"]` with both, and no UPS gives `None` and the `PairingError` above.
  - `test_poll_sets_entities`: `ups.status "OB DISCHRG"`, `battery.charge "87"` and `battery.runtime "1260"` give on_battery `on`, low_battery `off`, battery `87` with `unit: "%"`, and runtime `21`.
  - `test_missing_and_odd_values`: no `input.voltage`, and `ups.load "n/a"`, make only those two `unavailable`.
  - `test_new_ups_appears_and_gone_ups_unavailable`.
  - `test_name_collision_refused`: a second server with a UPS `desk` raises the collision `PairingError`.
  - `test_offline_reads_unavailable`: an exchange raising `NutError("no answer")` makes every entity of that server `unavailable` and leaves another server's alone.
  - `test_detach_removes_entities`.

- [ ] **Step 2: Run and see them fail**

Run: `pytest tests/test_nut.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'cave.integrations.nut'`.

- [ ] **Step 3: Implement** `client.py` and `NutIntegration`, and append it to `INTEGRATIONS`. Write `docs/integrations/nut.md`:
  - CAVE connects to any existing NUT server's `upsd` on port 3493.
  - `upsd.conf` must `LISTEN` on an address CAVE can reach, not only `127.0.0.1`.
  - No sign-in is needed.
  - Each UPS gets these entities.
  - Example automation: "when *UPS on battery* turns on, notify".
  - What to do if it says not responding.

- [ ] **Step 4: Run the tests and the suite**

Run: `pytest tests/test_nut.py -v && pytest -q && ruff check . && mypy --strict cave`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add core/cave/integrations/nut core/cave/api/app.py core/tests/test_nut.py docs/integrations/nut.md docs/integrations/README.md
git commit -s -m "feat(integrations): NUT UPS servers"
```

### Task 3: IQAir AirVisual Pro

**Files:**
- Modify: `core/pyproject.toml` (add `smbprotocol>=1.15,<2`)
- Create: `core/cave/integrations/airvisual/__init__.py` (empty), `core/cave/integrations/airvisual/service.py`
- Modify: `core/cave/api/app.py` (append `AirVisualIntegration` to `INTEGRATIONS`)
- Create: `core/tests/fixtures/airvisual/measurements_list.json` and `measurements_dict.json`. Both have the same readings: `serial_number`, `settings.node_name`, `settings.is_aqi_usa`, and `status.battery` and `status.model`. One has `measurements` as `[{...}]` with string values, the other as `{...}` with numbers. The readings are `pm25_ugm3`, `pm25_AQIUS`, `pm25_AQICN`, `co2_ppm`, `temperature_C` and `humidity_RH`.
- Create: `docs/integrations/airvisual.md`; modify `docs/integrations/README.md`
- Test: `core/tests/test_airvisual.py`

**Interfaces:**
- Consumes: `DeviceError`, `NOT_RESPONDING` from `cave/integrations/http.py`.
- Produces: `AirVisualIntegration(states: StateMachine, credentials: Credentials, read: Read = read_file)`, where `Read = Callable[[str, str], Awaitable[Any]]` takes `(host, password)` and returns the parsed JSON. It has `domain = "airvisual"`, `title = "IQAir AirVisual Pro"`, `pairing = "password"`, `pairing_hint = "The Samba password shown in the unit's network settings."` and `POLL_SECONDS = 30.0`.
  - `read_file(host, password)` uses `smbclient` in `asyncio.to_thread` to read `\\<host>\airvisual\latest_config_measurements.json` as user `airvisual`. Connection timeout is 5 s, the file is capped at 1 MB, and any failure raises `DeviceError("no answer")`, or `DeviceError("wrong password")` for a logon failure. Its message never holds the password.
  - `probe(host)` gives `Found("", host, "AirVisual Pro", "AirVisual Pro")` when TCP port 445 accepts within the probe time, and `None` otherwise. The id is only known after pairing, as with Fully Kiosk.
  - `pair(host, password)`: `read`, then `Found(<cleaned serial_number>, host, status.model or "AirVisual Pro", settings.node_name or "AirVisual Pro")`. A `DeviceError("wrong password")` raises `PairingError("That password didn't work. It's shown in the unit's network settings.")`. Any other failure, or a reply without `serial_number`, raises `PairingError("This doesn't look like an AirVisual Pro.")`.
  - Entities for serial `s`, all `sensor`:

| Entity | Value | `unit` |
|---|---|---|
| `sensor.airvisual_<s>_aqi` | `pm25_AQIUS`, or `pm25_AQICN` when `is_aqi_usa` is false | — |
| `sensor.airvisual_<s>_pm25` | `pm25_ugm3` | `µg/m³` |
| `sensor.airvisual_<s>_co2` | `co2_ppm` | `ppm` |
| `sensor.airvisual_<s>_temperature` | `temperature_C`, one decimal | `°C` |
| `sensor.airvisual_<s>_humidity` | `humidity_RH` | `%` |
| `sensor.airvisual_<s>_battery` | `status.battery` | `%` |

- [ ] **Step 1: Write the failing tests** with a fake `read` serving the fixtures:
  - `test_both_file_layouts_give_the_same_readings`: the list layout with strings and the dict layout with numbers give identical states.
  - `test_aqi_follows_the_unit_setting`: `is_aqi_usa: false` uses `pm25_AQICN`.
  - `test_missing_reading_is_unavailable`: a fixture without `co2_ppm` (older units) makes only CO₂ `unavailable`.
  - `test_pair_messages`: the wrong-password and not-an-AirVisual paths raise the two `PairingError`s above.
  - `test_password_never_logged`: with a `read` that raises `DeviceError("no answer")`, after `poll()` the password text is absent from `caplog.text` and the entities read `unavailable`.
  - `test_unreadable_saved_password`: with `credentials.get` returning `None`, the entities read `unavailable` and the log says to remove and add the unit again.

- [ ] **Step 2: Run and see them fail**

Run: `pytest tests/test_airvisual.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'cave.integrations.airvisual'`.

- [ ] **Step 3: Install and implement.** Run `pip install -e ".[dev]"` from `core/` after editing `pyproject.toml`, then implement and append to `INTEGRATIONS`. Write `docs/integrations/airvisual.md`:
  - Turn on the unit's file sharing.
  - Where the password is shown.
  - The readings CAVE shows, and that some models lack CO₂.
  - Temperatures are in °C.

- [ ] **Step 4: Run the tests and the suite**

Run: `pytest tests/test_airvisual.py -v && pytest -q && ruff check . && mypy --strict cave`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add core/pyproject.toml core/cave/integrations/airvisual core/cave/api/app.py core/tests/fixtures/airvisual core/tests/test_airvisual.py docs/integrations/airvisual.md docs/integrations/README.md
git commit -s -m "feat(integrations): IQAir AirVisual Pro"
```

### Task 4: ESPHome: connect, entities and live states

**Files:**
- Modify: `core/pyproject.toml` (add `aioesphomeapi>=46,<47`)
- Create: `core/cave/integrations/esphome/__init__.py` (empty), `core/cave/integrations/esphome/session.py`, `core/cave/integrations/esphome/service.py`
- Modify: `core/cave/api/app.py` (append `EsphomeIntegration` to `INTEGRATIONS`)
- Create: `docs/integrations/esphome.md`; modify `docs/integrations/README.md`
- Test: `core/tests/test_esphome.py`

**Interfaces:**
- Produces, in `session.py`, the only module that imports `aioesphomeapi`:

```python
@dataclass(frozen=True)
class EspInfo:
    mac: str            # lowercase hex, no separators
    name: str           # friendly_name, else name
    model: str

@dataclass(frozen=True)
class EspEntity:
    key: int
    capability: str     # switch, light, sensor, binary_sensor, number, select, button, cover, lock
    object_id: str      # cleaned; unique per device (a duplicate gets "_<key>")
    name: str
    attributes: dict[str, Any]   # unit / min, max, step / options / brightness support, as the capability needs

class EncryptionRequired(Exception): ...   # the device has a key and none was given
class WrongKey(Exception): ...             # the key didn't work, or the device wants the old API password

OnState = Callable[[int, str, dict[str, Any]], None]          # key, state value, attribute changes
OnStop = Callable[[], Awaitable[None]]

class EspSession(Protocol):
    async def start(self, on_state: OnState, on_stop: OnStop) -> tuple[EspInfo, list[EspEntity]]: ...
    async def command(self, entity: EspEntity, command: str, args: dict[str, Any]) -> None: ...
    async def stop(self) -> None: ...

Connect = Callable[[str, str | None], EspSession]   # (host, encryption key or None)

def connect(host: str, key: str | None) -> EspSession: ...  # the real aioesphomeapi session, port 6053
def describe(infos: list[Any]) -> tuple[list[EspEntity], list[str]]: ...  # mapped entities, skipped type names
def value_of(state: Any) -> tuple[int, str, dict[str, Any]] | None: ...
    # "unavailable" for a state with missing_state set or a NaN number; None only to keep the last
    # state (lock locking or unlocking); sensors rounded to accuracy_decimals;
    # light brightness 0-1 -> 0-255; cover and lock states use the same words as MQTT's mapping in
    # cave/integrations/mqtt/mapping.py
```

- Produces, in `service.py`: `EsphomeIntegration(states: StateMachine, credentials: Credentials, connect: Connect = connect)` with `domain = "esphome"`, `title = "ESPHome"`, `pairing = "key"`, `pairing_hint = "The API encryption key from the device's YAML (api: encryption: key). Leave it empty if the device has none."`.
  - `probe(host)`: a session with no key. If it starts, the result is `Found(info.mac, host, info.model, info.name)`. `EncryptionRequired` gives `Found("", host, "ESPHome", "ESPHome device")`. Anything else gives `None`. The session is always stopped.
  - `pair(host, key)` returns `(Found(...), {"key": key} if key else {})`. Errors:
    - `EncryptionRequired` raises `PairingError("This device needs its encryption key.")`.
    - `WrongKey` raises `PairingError("That key didn't work. Copy it from the device's YAML (api: encryption: key).")`.
    - Anything else raises `PairingError("This doesn't look like an ESPHome device.")`.
  - `async connect_device(device_id: str) -> bool` makes one connection attempt:
    - Start a session, register entities `<capability>.esphome_<mac>_<object_id>` for any that are new, and set handlers on the controllable ones.
    - Entities the device no longer has read `unavailable`.
    - `on_state` sets states, keeping attributes.
    - `on_stop` sets all the device's entities `unavailable`.
    - A failure leaves them `unavailable`, logs the type name only, and returns `False`.
  - `run()` keeps one live session per attached device. It reconnects after a stop or failure, backing off 5, 10, 20, 40, then 60 seconds, and resets after a good connection.
  - `detach` stops the session and removes the entities.
  - Commands come in Task 5. Here, handlers raise `ValueError(NOT_RESPONDING)`.

- [ ] **Step 1: Write the failing tests:**
  - `test_describe_maps_real_info_types`: build `aioesphomeapi` info objects (`SwitchInfo`, `LightInfo` with brightness, `SensorInfo` with a unit and `accuracy_decimals=1`, `BinarySensorInfo`, `TextSensorInfo`, `NumberInfo`, `SelectInfo`, `ButtonInfo`, `CoverInfo`, `LockInfo`, `ClimateInfo`). Every type but climate maps to the capability above with its attributes. `ClimateInfo` comes back in the skipped list, and two infos sharing an `object_id` get distinct ids.
  - `test_value_of`: `SensorState(missing_state=True)` and a NaN give `"unavailable"`. A light at brightness `0.5` gives `128`. A sensor of `21.456` with 1 decimal gives `"21.5"`. Cover and lock states use MQTT's words.
  - `test_probe_and_pair_paths`, with a fake `Connect`: started, `EncryptionRequired`, `WrongKey` and other errors give the `Found`s and `PairingError`s above. The key is saved only when given, and its text is absent from `caplog.text`.
  - `test_connect_registers_and_streams_states`: after `connect_device`, pushing a state through the fake's `on_state` updates the entity. Calling `on_stop` makes every entity `unavailable`.
  - `test_reconnect_picks_up_changes`: a second `connect_device` with one entity removed and one added makes the removed one `unavailable` and registers the new one.
  - `test_failed_connect_is_unavailable_and_retried`: a failing fake leaves the entities `unavailable` and returns `False`. `run()` retries it with the patched backoff, and once the fake succeeds the states arrive.
  - `test_detach_stops_session_and_removes_entities`.

- [ ] **Step 2: Run and see them fail**

Run: `pytest tests/test_esphome.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'cave.integrations.esphome'`.

- [ ] **Step 3: Install and implement.** Run `pip install -e ".[dev]"` from `core/`, then implement `session.py` (the real session wraps `aioesphomeapi.APIClient`) and `EsphomeIntegration`, and append it to `INTEGRATIONS`. Write `docs/integrations/esphome.md`:
  - Add with or without an encryption key.
  - The API password isn't supported.
  - Which entity types work, and which are skipped.
  - Devices update CAVE instantly.
  - What to do if it says not responding.

- [ ] **Step 4: Run the tests and the suite**

Run: `pytest tests/test_esphome.py -v && pytest -q && ruff check . && mypy --strict cave`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add core/pyproject.toml core/cave/integrations/esphome core/cave/api/app.py core/tests/test_esphome.py docs/integrations/esphome.md docs/integrations/README.md
git commit -s -m "feat(integrations): ESPHome devices with live states"
```

### Task 5: ESPHome commands

**Files:**
- Modify: `core/cave/integrations/esphome/session.py` (the real `command`), `core/cave/integrations/esphome/service.py` (handlers)
- Modify: `docs/integrations/esphome.md` (what each type can do)
- Test: `core/tests/test_esphome.py`

**Interfaces:**
- Consumes: Task 4's `EspSession.command`, `EspEntity`; `check_command` already cleans `light` (`brightness` 0–255), `number` (`value` in range) and `select` (`option` in `options`).
- Commands per capability, sent as `session.command(entity, command, args)`; the real session calls the matching `aioesphomeapi` method:

| Capability | Commands | Sent as |
|---|---|---|
| `switch` | `turn_on`, `turn_off`, `toggle` | `switch_command(key, state)`, toggle from the current state |
| `light` | `turn_on {brightness?}`, `turn_off`, `toggle` | `light_command(key, state=…, brightness=level/255)` |
| `number` | `set_value {value}` | `number_command(key, value)` |
| `select` | `select_option {option}` | `select_command(key, option)` |
| `button` | `press` | `button_command(key)` |
| `cover` | `open`, `close`, `stop` | `cover_command(key, position=1.0 / 0.0, stop=True)` |
| `lock` | `lock`, `unlock` | `lock_command(key, LockCommand.LOCK / UNLOCK)` |

- An unknown command for a capability raises `ValueError(f"This device can't {command.replace('_', ' ')}.")`, never a default action.
- A device with no live session raises `ValueError(NOT_RESPONDING)`.

- [ ] **Step 1: Write the failing tests**:
  - `test_commands_reach_the_session`: for each table row, `StateMachine.command` on the entity records the expected `(command, args)` on the fake session. Light `turn_on {brightness: 255}` passes `255` and the real-session mapping test checks it becomes `1.0`.
  - `test_real_session_calls_the_library`: with `aioesphomeapi.APIClient` methods replaced by recorders, each row's library call and arguments match the table.
  - `test_unknown_command_refused`: `switch` with `press` raises `ValueError("This device can't press.")` and sends nothing.
  - `test_offline_command_says_not_responding`.

- [ ] **Step 2: Run and see them fail**

Run: `pytest tests/test_esphome.py -v`
Expected: the new tests FAIL (handlers still raise `NOT_RESPONDING`).

- [ ] **Step 3: Implement** the handlers and the real `command`, and update the doc.

- [ ] **Step 4: Run the tests and the suite**

Run: `pytest tests/test_esphome.py -v && pytest -q && ruff check . && mypy --strict cave`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add core/cave/integrations/esphome core/tests/test_esphome.py docs/integrations/esphome.md
git commit -s -m "feat(integrations): control ESPHome switches, lights, numbers, selects, buttons, covers and locks"
```

## Plan 3 done when

- `pytest`, `ruff check .` and `mypy --strict cave` pass from `core/`, and `pnpm lint` and `pnpm test` pass from `console/`.
- The Docker image builds for amd64 and arm64 with the two new dependencies (CI's image job).
- A fresh install shows the `sensor.cave_host_*` entities without adding anything.
- NUT, AirVisual Pro and ESPHome appear in Devices → Add device, and each one's doc is linked from `docs/integrations/README.md`.
