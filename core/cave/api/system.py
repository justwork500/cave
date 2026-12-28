"""System API: local network ranges and trusted proxies, the HTTPS certificate, and MQTT status."""

import os
import tarfile
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any

from cryptography import x509
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from cave import audit, tls
from cave.access import netconfig
from cave.access.evaluate import evaluate
from cave.access.items import get_item
from cave.access.model import Principal
from cave.api.admin import _actor, _require
from cave.api.deps import client_ip, current_principal, get_db, net
from cave.clock import local_now, zone_name
from cave.config.store import write_atomic
from cave.integrations.mqtt import config as mqtt_config
from cave.integrations.mqtt import control as mqtt_control
from cave.integrations.mqtt.client import MqttService
from cave.state import EventBus, StateMachine

router = APIRouter(prefix="/api/v1/system")
Caller = Annotated[Principal, Depends(current_principal)]


class Networks(BaseModel):
    local_ranges: list[str]
    trusted_proxies: list[str]


def _out(cfg: netconfig.NetConfig) -> dict[str, list[str]]:
    return {"local_ranges": list(cfg.local_ranges), "trusted_proxies": list(cfg.trusted_proxies)}


@router.get("/backup")
def download_backup(request: Request, p: Caller) -> FileResponse:
    """The database and the config folder as one archive. It holds password hashes and authenticator secrets, so only
    an Admin may take it; it leaves out secrets/ and .env, which stay on the server."""
    _require(request, p, "section:system")
    if not p.is_admin:
        raise HTTPException(403, "Only an Admin can download a backup.")
    db = get_db(request)
    config_dir: Path = request.app.state.settings.config_dir
    tmp = tempfile.TemporaryDirectory(prefix="cave-backup-")
    snapshot = Path(tmp.name) / "cave.db"
    db.backup_to(snapshot)
    archive = Path(tmp.name) / "backup.tgz"
    with tarfile.open(archive, "w:gz") as tar:
        tar.add(snapshot, arcname="data/cave.db")
        if config_dir.exists():
            tar.add(config_dir, arcname="config")
    audit.record(db, _actor(p), "system.backup", "system:backup", None, {"bytes": archive.stat().st_size})
    name = f"cave-backup-{local_now().strftime('%Y%m%d-%H%M%S')}.tgz"
    return FileResponse(archive, media_type="application/gzip", filename=name,
                        background=BackgroundTask(tmp.cleanup),
                        headers={"Cache-Control": "no-store"})


@router.get("/time")
def get_time(p: Caller) -> dict[str, str]:
    """The server's time zone and clock: what "at 16:00" in an automation means. Any signed-in person may read it."""
    now = local_now()
    return {"timezone": zone_name(), "now": now.isoformat(), "utc_offset": now.strftime("%z")}


@router.get("/about")
def get_about(request: Request, p: Caller) -> dict[str, Any]:
    """What is running: version, uptime, how much is stored, and what is connected. Read-only; no secrets."""
    _require(request, p, "section:system")
    db = get_db(request)
    started: datetime = request.app.state.started_at
    path: Path = request.app.state.settings.db_path

    def count(table: str) -> int:
        return int(db.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"])  # fixed names, never input

    states: StateMachine = request.app.state.states
    return {
        "version": request.app.version,
        "build": os.environ.get("CAVE_BUILD", "unknown"),
        "started_at": started.isoformat(),
        "timezone": zone_name(),
        "server_time": local_now().isoformat(),
        "uptime_seconds": int((datetime.now(UTC) - started).total_seconds()),
        "database_bytes": path.stat().st_size if path.exists() else 0,
        "devices": len(states.entities()),
        "people": count("users"),
        "groups": count("user_groups"),
        "wall_tablets": count("screens"),
        "config_errors": len(request.app.state.config.errors),
    }


@router.get("/networks")
def get_networks(request: Request, p: Caller) -> dict[str, list[str]]:
    _require(request, p, "section:system")
    return _out(netconfig.load(get_db(request)))


@router.put("/networks")
def put_networks(body: Networks, request: Request, p: Caller) -> dict[str, list[str]]:
    _require(request, p, "section:system")
    try:
        cfg = netconfig.save(get_db(request), _actor(p), body.local_ranges, body.trusted_proxies)
    except netconfig.InvalidRange as e:
        raise HTTPException(422, str(e)) from e
    bus: EventBus = request.app.state.bus
    bus.publish({"type": "access_changed"})
    return _out(cfg)


@router.get("/certificate")
def get_certificate(request: Request, p: Caller) -> dict[str, Any]:
    _require(request, p, "section:system")
    cert: Path | None = getattr(request.app.state, "cert_path", None)
    if cert is None or not cert.exists():
        raise HTTPException(404, "CAVE isn't serving a certificate it can read.")
    c = x509.load_pem_x509_certificate(cert.read_bytes())
    return {
        "fingerprint": tls.fingerprint(cert),
        "not_after": tls.not_after(cert).isoformat(),
        "self_signed": c.issuer == c.subject,
    }


@router.get("/mqtt")
def get_mqtt(request: Request, p: Caller) -> dict[str, Any]:
    db = get_db(request)
    allowed = any(
        evaluate(db, p, item, client_ip(request), net(request).local_ranges).allowed
        for item in (get_item(db, "section:devices"), get_item(db, "section:system"))
        if item is not None
    )
    if not allowed:
        raise HTTPException(403, "You don't have access to this.")
    service: MqttService | None = request.app.state.mqtt
    error: str | None = request.app.state.mqtt_error
    if service is None:
        return {"status": "failed" if error else "disabled", "broker": None, "last_error": error,
                "entities": 0, "unsupported": []}
    b = service.cfg.broker
    return {"status": service.status, "broker": f"{b.host}:{b.port}", "last_error": service.last_error,
            **service.bridge.status()}


class MqttSettings(BaseModel):
    host: str = Field(min_length=1, max_length=253, pattern=r"^[A-Za-z0-9._:\-]+$")
    port: int = Field(default=1883, ge=1, le=65535)
    username: str | None = Field(default=None, max_length=256)
    tls: bool = False
    discovery_prefix: str = Field(default="homeassistant", min_length=1, max_length=128, pattern=r"^[^#+\s]+$")
    password: str | None = None  # None keeps the saved one. Never echoed back, never logged.
    clear_password: bool = False


def _mqtt_settings_out(request: Request) -> dict[str, Any]:
    raw = mqtt_control.read_raw(request.app.state.settings.config_dir)
    broker = raw.get("broker")
    b: dict[str, Any] = broker if isinstance(broker, dict) else {}
    _, source = mqtt_control.password(request.app)
    return {
        "configured": bool(b), "host": b.get("host", ""), "port": b.get("port", 1883), "username": b.get("username"),
        "tls": bool(b.get("tls", False)), "discovery_prefix": raw.get("discovery_prefix", "homeassistant"),
        "password_source": source, "manual_entities": len(raw.get("entities") or []),
    }


@router.get("/mqtt/settings")
def get_mqtt_settings(request: Request, p: Caller) -> dict[str, Any]:
    _require(request, p, "section:system")
    return _mqtt_settings_out(request)


@router.put("/mqtt/settings")
async def put_mqtt_settings(body: MqttSettings, request: Request, p: Caller) -> dict[str, Any]:
    """Saves the broker in config/mqtt.yaml (hand-written entities stay), keeps the password encrypted in the
    database, and reconnects now. The old and new values go to the audit log; the password never does."""
    _require(request, p, "section:system")
    if body.password is not None and len(body.password) > 256:  # not a model limit: FastAPI's 422 would echo it
        raise HTTPException(422, "That's too long to be a broker password.")
    config_dir: Path = request.app.state.settings.config_dir
    old = _mqtt_settings_out(request)
    broker = {"host": body.host, "port": body.port, "username": body.username or None, "tls": body.tls or None}
    previous = (config_dir / "mqtt.yaml").read_text(encoding="utf-8") if (config_dir / "mqtt.yaml").exists() else None
    mqtt_control.write_broker(config_dir, broker, body.discovery_prefix)
    try:  # the same loader CAVE starts with: a file it would refuse is never left behind
        mqtt_config.load(config_dir / "mqtt.yaml")
    except mqtt_config.ConfigError as e:
        if previous is None:
            (config_dir / "mqtt.yaml").unlink()
        else:
            write_atomic(config_dir / "mqtt.yaml", previous)
        raise HTTPException(422, str(e)) from e
    creds = request.app.state.credentials
    if body.clear_password:
        creds.delete(*mqtt_control.CREDENTIAL, _actor(p))
    elif body.password:
        creds.set(*mqtt_control.CREDENTIAL, body.password, _actor(p))
    await mqtt_control.restart(request.app)
    new = _mqtt_settings_out(request)
    audit.record(get_db(request), _actor(p), "mqtt.settings", "system:mqtt", old, new)
    return new
