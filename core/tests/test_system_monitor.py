from cave.api.app import create_app
from cave.integrations.system.service import SystemMonitor
from cave.settings import Settings
from cave.state import EventBus, StateMachine


def _monitor(tmp_path):
    states = StateMachine(EventBus())
    proc, sys = tmp_path / "proc", tmp_path / "sys"
    proc.mkdir()
    return SystemMonitor(states, tmp_path, proc, sys), states, proc, sys


def _val(states, key):
    return states.get(f"sensor.cave_host_{key}")


def test_readings_from_fake_host(tmp_path):
    m, states, proc, sys = _monitor(tmp_path)
    (proc / "stat").write_text("cpu 100 0 100 800 0 0 0 0\n")
    (proc / "meminfo").write_text("MemTotal: 1000 kB\nMemFree: 10 kB\nMemAvailable: 250 kB\n")
    (proc / "uptime").write_text("7300.5 100.0\n")
    for name, temp in (("thermal_zone0", "41500"), ("thermal_zone1", "55250")):
        (sys / "class/thermal" / name).mkdir(parents=True)
        (sys / "class/thermal" / name / "temp").write_text(temp)
    m.start()
    assert _val(states, "cpu").value == "20"
    (proc / "stat").write_text("cpu 200 0 200 1400 0 0 0 0\n")
    m.poll()
    expected = {"cpu": "25", "memory": "75", "temperature": "55.2", "uptime": "2"}
    for key, value in expected.items():
        assert _val(states, key).value == value
        assert _val(states, key).attributes["unit"] == {"cpu": "%", "memory": "%", "temperature": "°C", "uptime": "h"}[key]
    disk = _val(states, "disk")
    assert disk.value.isdigit() and disk.attributes["unit"] == "%"


def test_source_absent_at_start_is_not_registered(tmp_path):
    m, states, proc, _ = _monitor(tmp_path)
    (proc / "stat").write_text("cpu 100 0 100 800 0 0 0 0\n")
    (proc / "uptime").write_text("3600 1\n")
    m.start()
    (proc / "stat").write_text("cpu 200 0 200 1400 0 0 0 0\n")
    m.poll()
    assert _val(states, "temperature") is None and _val(states, "memory") is None
    assert _val(states, "cpu").value == "25" and _val(states, "uptime").value == "1"


def test_source_lost_later_is_unavailable_alone(tmp_path):
    m, states, proc, _ = _monitor(tmp_path)
    (proc / "stat").write_text("cpu 100 0 100 800 0 0 0 0\n")
    (proc / "meminfo").write_text("MemTotal: 1000 kB\nMemAvailable: 250 kB\n")
    (proc / "uptime").write_text("3600 1\n")
    m.start()
    (proc / "meminfo").write_text("garbage\n")
    (proc / "uptime").unlink()
    (proc / "stat").write_text("cpu 200 0 200 1400 0 0 0 0\n")
    m.poll()
    assert _val(states, "memory").value == "unavailable" and _val(states, "uptime").value == "unavailable"
    assert _val(states, "cpu").value == "25"


def test_garbage_file_is_unavailable(tmp_path):
    m, states, proc, _ = _monitor(tmp_path)
    (proc / "stat").write_text("cpu 1 0 1 8 0 0 0 0\n")
    (proc / "meminfo").write_text("MemTotal: 1000 kB\nMemAvailable: 250 kB\n")
    (proc / "uptime").write_text("3600 1\n")
    m.start()
    (proc / "stat").write_text("cpu a b c\n")
    (proc / "meminfo").write_text("MemTotal: 0 kB\nMemAvailable: 0 kB\n")
    (proc / "uptime").write_text("soon\n")
    m.poll()
    for key in ("cpu", "memory", "uptime"):
        assert _val(states, key).value == "unavailable"
    (proc / "meminfo").write_text("MemTotal: lots kB\nMemAvailable: 1 kB\n")
    m.poll()
    assert _val(states, "memory").value == "unavailable"


def test_registered_in_the_app(tmp_path):
    app = create_app(Settings(db_path=tmp_path / "c.db", config_dir=tmp_path / "config"))
    try:
        assert app.state.states.get("sensor.cave_host_disk") is not None
    finally:
        app.state.db.close()


def test_cpu_has_a_value_right_after_start(tmp_path):
    m, states, proc, _ = _monitor(tmp_path)
    (proc / "stat").write_text("cpu 100 0 100 800 0 0 0 0"+chr(10))
    m.start()
    assert _val(states, "cpu").value == "20"


def test_unreadable_thermal_zone_is_skipped(tmp_path):
    m, states, _, sys = _monitor(tmp_path)
    zones = sys / "class/thermal"
    (zones / "thermal_zone0/temp").mkdir(parents=True)  # a directory: reading it raises OSError
    (zones / "thermal_zone1").mkdir()
    (zones / "thermal_zone1/temp").write_text("garbage")  # ValueError
    (zones / "thermal_zone2").mkdir()
    (zones / "thermal_zone2/temp").write_text("48000")
    m.start()
    assert _val(states, "temperature").value == "48.0"
