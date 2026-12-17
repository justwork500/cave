# ADR 0004: Edit the MQTT broker from the console

Status: accepted

## Context
The MQTT broker is set by hand in `config/mqtt.yaml`, and its password only by the `CAVE_MQTT_PASSWORD` environment variable, so changing a broker means editing files on the server and restarting.

## Decision
- `GET`/`PUT /api/v1/system/mqtt/settings` (the System section) read and change the broker address, port, user name, TLS and discovery prefix.
- These stay in `config/mqtt.yaml`, so config-as-code still holds. Saving rewrites only `broker` and `discovery_prefix`; hand-written `entities` are kept. Comments in the file are not kept. The file is checked with the same loader CAVE starts with, and the old file is put back if that refuses it.
- A password typed in the console is stored encrypted in the database (`Credentials`, integration `mqtt`), never in the YAML file, and is never returned by any endpoint. It wins over `CAVE_MQTT_PASSWORD`; removing it falls back to the variable.
- Saving reconnects at once: the MQTT service is started and stopped through `cave.integrations.mqtt.control`, which the app's startup also uses.
- The old and new settings (without the password) are written to the audit log as `mqtt.settings`; the credential change is audited as `credential.set` or `credential.delete`.

## Consequences
- Devices that disappear from a changed setup are removed from the list at the next restart; new ones appear immediately.
- The environment variable keeps working, so existing installs are unchanged.
