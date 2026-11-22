# System monitor

CAVE shows how its own host is doing, as sensors you can put on dashboards and use in automations. It is always on: there is nothing to add or set up.

| Sensor | Shows |
|---|---|
| `sensor.cave_host_cpu` | How busy the processor was since the previous reading, in %. Right after CAVE starts it is the average since the host booted. |
| `sensor.cave_host_memory` | Memory in use, in %. |
| `sensor.cave_host_disk` | How full the disk holding CAVE's data folder is, in %. |
| `sensor.cave_host_temperature` | The hottest temperature sensor on the host, in °C. |
| `sensor.cave_host_uptime` | Hours since the host started. |

Readings refresh every 15 seconds.

## If a sensor is missing

The readings come from Linux. A reading the host doesn't have isn't shown at all: a virtual machine or small board often has no temperature sensor, so you won't see one. A container can hide or change the CPU and memory figures. If a sensor that was working stops getting readings, it reads `unavailable` until they return. Each sensor works on its own, so the others keep updating.
