# CAVE

**Command, Automation, Virtual Environment**

CAVE is a self-hosted smart-home hub built for IT administrators. It runs on hardware you own, controls devices over your local network, and needs no vendor cloud. After installation it works with the internet unplugged.

It pairs an enterprise-style admin console and server-enforced access control with reliable automations and scripts in PowerShell, Python and Bash.

## What it does

- **Admin console.** Manage devices, rooms, users, groups, screens, automations, scripts and dashboards from one web console. Every change is written to an audit log with the old and new values. A separate sign-in log records every attempt.
- **Access control.** Every dashboard, action, script and console section has the same settings: Status (enabled or disabled), Visibility (show, hide or restrict) and, when restricted, assignments to users, groups, roles or specific screens. An item can also be limited to your local network. The server checks every request, so hiding something in the interface is never the only protection. Access settings are stored in the database, not in config files.
- **Accounts.** Local accounts with Argon2id password hashing, authenticator-app (TOTP) codes, recovery codes, sign-in lockout, account expiry and five built-in roles: Admin, Operator, Household member, Guest and Auditor. API tokens are available for other programs.
- **Dashboards.** Plain-language dashboards of tiles, gauges, lists and buttons that household members can use without seeing entity IDs. Build them in a visual editor or in YAML. Anything a user can't use shows as locked.
- **Wall tablets.** Enroll a tablet as a *screen*: it signs in as itself, holds a key that can't be exported, and sees only the dashboards assigned to it.
- **Automations.** Write them with a sentence builder or as YAML. Triggers include device state changes, sensor readings crossing a value, and set times. Add conditions, notifications, device commands, reusable routines and scripts. Start from a recipe for common cases.
- **Scripts.** PowerShell 7, Python 3 and Bash scripts are first-class automation steps. They run in a separate sandbox container as their own user, with memory and CPU limits, no access to CAVE's files or database, and no Docker socket. Declared secrets are handed only to the script that asks for them.
- **Test Center.** Run an automation or routine without side effects. Set the device readings to pretend, optionally start at a given step, and see what each step would have done. Nothing is switched, sent or run.
- **Config as code.** Dashboards, automations, routines and scripts are files under `config/`. Keep them in Git and edit them in any editor or in the console. JSON Schemas for editor autocompletion are in [`schemas/`](schemas), and mistakes are reported with the file and line.

## Screenshots

| | |
|---|---|
| ![Overview: status strip and setup steps](docs/screenshots/overview.png) | ![Devices: filterable list with room, state and integration](docs/screenshots/devices.png) |
| **Overview** shows what needs attention. | **Devices** lists every device with its entity ID, integration and state. |
| ![A device drawer with Details, Used by, History and Access tabs](docs/screenshots/device-drawer.png) | ![Who can use what: access settings for dashboards, actions and console sections](docs/screenshots/access.png) |
| **Device drawer** shows details, what uses the device, its history and who can control it. | **Who can use what** sets access for every dashboard, action and console section. |
| ![The Home app: a household dashboard](docs/screenshots/home.png) | |
| **Home** is what household members and wall tablets see. | |

These are taken from the console's sample-data preview.

## Supported devices

| Integration | What it provides |
| --- | --- |
| [MQTT](docs/integrations/mqtt.md) | Devices that announce themselves with MQTT discovery, such as Zigbee2MQTT, Tasmota, Shelly and ESPHome. A Mosquitto broker is included. |
| [TP-Link Kasa](docs/integrations/kasa.md) | Plugs and switches, controlled directly on your network. |
| [WLED](docs/integrations/wled.md) | Light strips and presets. |
| [Shelly](docs/integrations/shelly.md) | Relays, with power and energy readings. |
| [Philips Hue](docs/integrations/hue.md) | Lights, motion sensors and temperature sensors through the Hue bridge. |
| [Fully Kiosk Browser](docs/integrations/fully-kiosk.md) | Screen on and off, brightness and battery level for wall tablets. |

Add a device from **Devices › Add device**. See [Adding a device](docs/integrations/README.md).

## Quick start

You need a Debian 13 machine (amd64 or arm64) with 2 GB of RAM and Docker Compose. Internet access is needed only while installing and upgrading.

```bash
sudo apt update
sudo apt install docker.io docker-compose docker-buildx git
sudo usermod -aG docker $USER   # sign out and back in afterwards

git clone https://github.com/justwork500/cave.git
cd cave
deploy/install.sh
```

The installer asks before it starts, builds the images and prints CAVE's address, its certificate fingerprint and a one-time setup code. Open the address, enter the code, create the owner account and set up your authenticator app. Running the installer again never replaces your data, config or secrets.

The full steps, including backup, restore, upgrade and your own certificate, are in the [Debian install guide](docs/install/debian.md).

## Documentation

- [Install on Debian 13](docs/install/debian.md)
- [The console](docs/console.md)
- [Dashboards](docs/dashboards.md)
- [Automations, routines and the Test Center](docs/automations.md)
- [Scripts](docs/scripts.md)
- [Wall tablets](docs/install/tablets.md)
- [Integrations](docs/integrations/README.md)
- [Roadmap](docs/roadmap.md)

## Known limitations

- This is an early release. Expect rough edges.
- There is no backup screen yet. Back up by copying `data/`, `config/`, `secrets/` and `.env` as described in the install guide.
- Scripts run only in the sandbox container. Running over SSH or on the CAVE host is not available yet.
- Notifications go to the console only. Push and email targets are not available yet.
- Authenticator (TOTP) secrets are stored unencrypted in the database. Single sign-on and passkeys are not available.
- CAVE serves HTTPS only and uses its own certificate unless you provide one. Some tablet browsers need a trusted certificate before a screen can be enrolled. Check the [tablet guide](docs/install/tablets.md) for which browsers have been tested.
- Only the integrations listed above are available. Kasa support covers KLAP devices only.

## Development

```bash
python -m venv .venv
.venv/bin/pip install -e "core[dev]"
cd core
../.venv/bin/ruff check .
../.venv/bin/mypy --strict cave
../.venv/bin/pytest
```

The console is in `console/` (React, TypeScript and Fluent UI). See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License

Apache-2.0. See [LICENSE](LICENSE).
