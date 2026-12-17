"""Editing the MQTT broker in the console: saved to config/mqtt.yaml, password kept encrypted, reconnects now."""

from __future__ import annotations

import asyncio
from typing import ClassVar

import pytest
import yaml
from fastapi.testclient import TestClient

from cave.integrations.mqtt import control
from cave.integrations.mqtt.config import MqttConfig
from tests.conftest import sign_in


class FakeService:
    """Stands in for the real connection: tests never reach a broker."""

    started: ClassVar[list[FakeService]] = []

    def __init__(self, cfg: MqttConfig, db, states, password) -> None:
        self.cfg, self.password = cfg, password
        self.status, self.last_error = "connected", None
        FakeService.started.append(self)

    async def run(self) -> None:
        await asyncio.sleep(3600)


@pytest.fixture(autouse=True)
def fake_service(monkeypatch):
    FakeService.started = []
    monkeypatch.setattr(control, "MqttService", FakeService)
    monkeypatch.delenv("CAVE_MQTT_PASSWORD", raising=False)


def admin(app, users):
    c = TestClient(app, base_url="https://testserver", client=("192.168.1.5", 50000))
    c.__enter__()
    sign_in(c, "admin", "pw-admin-1234", users.admin_totp)
    return c


BODY = {"host": "mosquitto", "port": 1883, "username": "cave", "tls": False, "discovery_prefix": "homeassistant"}


def test_saves_the_broker_and_keeps_hand_written_entities(app, users, tmp_path):
    (tmp_path / "mqtt.yaml").write_text(
        "broker:\n  host: old\nentities:\n  - component: switch\n    unique_id: heater\n    name: Heater\n"
        "    command_topic: heater/set\n", encoding="utf-8")
    c = admin(app, users)
    r = c.put("/api/v1/system/mqtt/settings", json=BODY | {"host": "10.0.0.5", "port": 8883, "tls": True})
    assert r.status_code == 200, r.text
    saved = yaml.safe_load((tmp_path / "mqtt.yaml").read_text())
    assert saved["broker"] == {"host": "10.0.0.5", "port": 8883, "username": "cave", "tls": True}
    assert saved["entities"][0]["unique_id"] == "heater"
    assert FakeService.started[-1].cfg.broker.host == "10.0.0.5"  # reconnected with the new broker
    assert c.get("/api/v1/system/mqtt/settings").json()["manual_entities"] == 1


def test_password_is_stored_encrypted_used_and_never_returned_or_written(app, users, tmp_path):
    c = admin(app, users)
    r = c.put("/api/v1/system/mqtt/settings", json=BODY | {"password": "s3cret-pass"})
    assert r.status_code == 200
    assert "s3cret-pass" not in r.text and r.json()["password_source"] == "console"
    assert FakeService.started[-1].password == "s3cret-pass"
    assert "s3cret-pass" not in (tmp_path / "mqtt.yaml").read_text()
    assert "s3cret-pass" not in "\n".join(app.state.db._conn.iterdump())
    audit = c.get("/api/v1/audit?limit=50").json()
    assert "s3cret-pass" not in str(audit)
    assert any(e["action"] == "mqtt.settings" for e in audit)
    # leaving the password out keeps it
    c.put("/api/v1/system/mqtt/settings", json=BODY | {"port": 1884})
    assert FakeService.started[-1].password == "s3cret-pass"
    # and it can be removed
    r = c.put("/api/v1/system/mqtt/settings", json=BODY | {"clear_password": True})
    assert r.json()["password_source"] == "none" and FakeService.started[-1].password is None


def test_environment_password_still_works_until_one_is_saved(app, users, monkeypatch):
    monkeypatch.setenv("CAVE_MQTT_PASSWORD", "from-env")
    c = admin(app, users)
    assert c.get("/api/v1/system/mqtt/settings").json()["password_source"] == "environment"
    c.put("/api/v1/system/mqtt/settings", json=BODY)
    assert FakeService.started[-1].password == "from-env"


def test_refuses_a_bad_host_and_changes_nothing(app, users, tmp_path):
    c = admin(app, users)
    assert c.put("/api/v1/system/mqtt/settings", json=BODY | {"host": "mqtt://broker"}).status_code == 422
    assert c.put("/api/v1/system/mqtt/settings", json=BODY | {"port": 70000}).status_code == 422
    assert not (tmp_path / "mqtt.yaml").exists()


def test_only_people_with_the_system_section_may_edit(app, users):
    c = TestClient(app, base_url="https://testserver", client=("192.168.1.5", 50000))
    sign_in(c, "sam", "pw-sam-1234")
    assert c.get("/api/v1/system/mqtt/settings").status_code == 403
    assert c.put("/api/v1/system/mqtt/settings", json=BODY).status_code == 403
