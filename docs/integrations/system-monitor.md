# System monitor

CAVE shows how its own host is doing, as sensors you can put on dashboards and use in automations. It is always on: there is nothing to add or set up.

| Sensor | Shows |
|---|---|
| `sensor.cave_host_cpu` | How busy the processor was since the last reading, in %. |
| `sensor.cave_host_memory` | Memory in use, in %. |
| `sensor.cave_host_disk` | How full the disk holding CAVE's data folder is, in %. |
| `sensor.cave_host_temperature` | The hottest temperature sensor on the host, in °C. |
| `sensor.cave_host_uptime` | Hours since the host started. |

Readings refresh every 15 seconds. CPU shows `unavailable` until the second reading.

## If a sensor reads unavailable

Each sensor works on its own. The readings come from Linux, so one is unavailable when the host doesn't provide it. A virtual machine, a container or a small board often has no temperature sensor, and a container can hide or change CPU and memory figures. CAVE keeps running and the other sensors still update.
