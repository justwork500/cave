"""The CAVE host's own CPU, memory, disk, temperature and uptime, read from /proc and /sys and polled."""

import asyncio
import logging
import shutil
from collections.abc import Callable
from pathlib import Path

from cave.state import Entity, StateMachine

log = logging.getLogger(__name__)
POLL_SECONDS = 15.0
BAD = (OSError, ValueError, IndexError, KeyError, ZeroDivisionError)  # a missing, empty or garbled file
SENSORS = {
    "cpu": ("CAVE host CPU", "%"),
    "memory": ("CAVE host memory", "%"),
    "disk": ("CAVE host disk", "%"),
    "temperature": ("CAVE host temperature", "°C"),
    "uptime": ("CAVE host uptime", "h"),
}


class SystemMonitor:
    def __init__(self, states: StateMachine, data_dir: Path, proc: Path = Path("/proc"), sys: Path = Path("/sys")) -> None:
        self.states, self.data_dir, self.proc, self.sys = states, data_dir, proc, sys
        self._cpu: tuple[int, int] | None = None  # (busy, total) jiffies at the last sample

    def _cpu_times(self) -> tuple[int, int]:
        fields = [int(x) for x in (self.proc / "stat").read_text().splitlines()[0].split()[1:]]
        return sum(fields) - fields[3] - fields[4], sum(fields)  # not idle, not iowait

    def _cpu_reading(self) -> str:
        previous, self._cpu = self._cpu, self._cpu_times()
        if previous is None:
            raise ValueError("no earlier sample")
        return str(round(100 * (self._cpu[0] - previous[0]) / (self._cpu[1] - previous[1])))

    def _memory(self) -> str:
        info = {k: int(v.split()[0]) for k, _, v in (line.partition(":") for line in (self.proc / "meminfo").read_text().splitlines()) if v}
        return str(round(100 * (info["MemTotal"] - info["MemAvailable"]) / info["MemTotal"]))

    def _disk(self) -> str:
        usage = shutil.disk_usage(self.data_dir)
        return str(round(100 * usage.used / usage.total))

    def _temperature(self) -> str:
        zones = [int(p.read_text()) for p in (self.sys / "class/thermal").glob("thermal_zone*/temp")]
        return f"{max(zones) / 1000:.1f}"

    def _uptime(self) -> str:
        return str(int(float((self.proc / "uptime").read_text().split()[0]) / 3600))

    def _readings(self) -> dict[str, Callable[[], str]]:
        return {"cpu": self._cpu_reading, "memory": self._memory, "disk": self._disk,
                "temperature": self._temperature, "uptime": self._uptime}

    def start(self) -> None:
        """Registers only the readings this host has: one whose first read fails (no thermal zone in a VM) is left out."""
        self._keys: list[str] = []
        for key, read in self._readings().items():
            try:
                read()
            except BAD:
                if key != "cpu":  # the first cpu read has no earlier sample to compare, so judge it by the file alone
                    continue
                try:
                    self._cpu = self._cpu_times()
                except BAD:
                    continue
            name, unit = SENSORS[key]
            entity = f"sensor.cave_host_{key}"
            self.states.register(Entity(entity, name, None, "sensor"))
            self.states.set(entity, "unavailable", {"unit": unit})
            self._keys.append(key)
        self.poll()  # so every reading but the cpu (which needs two samples) has a value from the start

    def poll(self) -> None:
        for key in self._keys:
            read = self._readings()[key]
            try:
                value = read()
            except BAD:
                value = "unavailable"
            self.states.set(f"sensor.cave_host_{key}", value, {"unit": SENSORS[key][1]})

    async def run(self) -> None:
        while True:
            try:
                self.poll()
            except Exception as e:  # noqa: BLE001 - never let one bad poll stop the monitor
                log.error("System monitor: polling failed (%s).", type(e).__name__)
            await asyncio.sleep(POLL_SECONDS)
