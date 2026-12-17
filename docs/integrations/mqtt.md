# MQTT

MQTT is how most do-it-yourself and Zigbee devices talk. CAVE connects to an MQTT broker (Mosquitto) and **finds devices by itself**, as long as they announce themselves with the widely used MQTT discovery messages. Zigbee2MQTT, Tasmota, Shelly and ESPHome all do this. Everything stays on your network.

## Turn it on

Create `config/mqtt.yaml`:

```yaml
broker:
  host: mosquitto      # or the broker's IP address
  port: 1883
  username: cave
```

Set the broker password in the environment variable `CAVE_MQTT_PASSWORD`. It never goes in a config file, because config files are meant to be kept in Git. Then restart CAVE.

Or do it from the console: **System › Network and certificate › MQTT broker** edits the address, port, user name, TLS and prefix, and can save the password (kept encrypted in CAVE's database, never shown again). Saving reconnects straight away and keeps any hand-written entities, but removes comments from `mqtt.yaml`. A password saved there replaces `CAVE_MQTT_PASSWORD`.

The connection status, the device count and anything CAVE couldn't use are shown at `GET /api/v1/system/mqtt`, and later on the console's Home page. If the broker is down, CAVE keeps running and retries, waiting 1, 2, 4 … up to 60 seconds between tries.

## Make your devices announce themselves

| Software | Setting |
| --- | --- |
| Zigbee2MQTT | `homeassistant: enabled: true` in its `configuration.yaml` (the default) |
| Tasmota | `SetOption19 0` (turns on discovery messages in recent versions) |
| Shelly (Gen2+) | Settings › MQTT › enable, with "Generic status update" and discovery on |
| ESPHome | an `mqtt:` block with `discovery: true` (the default) |

CAVE listens on the discovery prefix `homeassistant/`, the name these tools use for the shared message format. Change it with `discovery_prefix:` in `mqtt.yaml` if yours differs.

## What CAVE understands

| Type | Shows | Accepts |
| --- | --- | --- |
| Light | on / off, brightness | `turn_on` (optional `brightness` 0–255), `turn_off`, `toggle` |
| Switch | on / off | `turn_on`, `turn_off`, `toggle` |
| Sensor | its value, with unit | — |
| Binary sensor (door, motion…) | on / off | — |
| Cover (blinds, garage doors) | open / closed / opening / closing | `open`, `close`, `stop` |
| Lock | locked / unlocked | `lock`, `unlock` |
| Button | — | `press` |

A device that goes offline shows **unavailable**. Colour lights work, but only on/off and brightness for now. Anything CAVE doesn't support yet (thermostats, fans, …) is listed under `unsupported` in the MQTT status, with the reason, instead of half-working.

## New devices are Admin-only until you add them to a dashboard

Anything that can reach your broker can announce a "device". So a newly found device starts out **Admin-only**. Household members, screens and API tokens get control only once an Admin puts it on a dashboard or in an action they're assigned to. Keep the broker password private, and keep anonymous access off (the shipped Mosquitto config does).

Each device's ID (for example `light.kitchen_lamp`) is fixed the first time CAVE sees it and never changes after that, even if you rename the device. Your automations and dashboards keep working.

## Devices that don't announce themselves

Describe them in `mqtt.yaml`, using the same keys as the discovery format:

```yaml
entities:
  - component: switch
    unique_id: garage_heater
    name: Garage heater
    state_topic: garage/heater/state
    command_topic: garage/heater/set
    payload_on: "1"
    payload_off: "0"
```

Typos are rejected with the exact key, for example `mqtt.yaml: entities[0].colour: Extra inputs are not permitted`, and MQTT stays off until the file is fixed. Wildcards (`+`, `#`) aren't allowed in topics CAVE publishes to.

## Safety limits

Messages from devices are treated as untrusted:
- configs are capped at 64 KiB and state messages at 256 KiB.
- **Value templates may only read and convert values.** That means picking fields, comparing, `if`/`else`, arithmetic, and the filters `float`, `int`, `round`, `default`, `lower`, `upper`, `trim`, `replace`, `length`, `first`, `last`, `abs`, `string` and `tojson`. Loops, function or method calls and other filters are refused when the device is first seen, and its entry appears under `unsupported`. Templates are capped at 2,000 characters and can't build huge strings or numbers.
- **A device belongs to the topic that first announced it.** If another discovery topic, or a device announced in `mqtt.yaml`, reuses an existing device's `unique_id`, it's refused, so nobody can redirect your lock's commands. The same `unique_id` announced as a different type (say, a plug re-flashed as a light) becomes a separate device.
- Topics with wildcards, NUL characters or invalid text are ignored. CAVE never publishes or subscribes to a wildcard topic.
- At most 5,000 MQTT devices are tracked, and the `unsupported` list keeps the latest 200 entries.
- One malformed message never stops MQTT: it's logged and CAVE carries on.
