"""System API: local network ranges and trusted proxies, the HTTPS certificate, and MQTT status."""

import tarfile
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any

from cryptography import x509
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask

from cave import audit, tls
from cave.access import netconfig
from cave.access.evaluate import evaluate
from cave.access.items import get_item
from cave.access.model import Principal
from cave.api.admin import _actor, _require
from cave.api.deps import client_ip, current_principal, get_db, net
from cave.clock import local_now, zone_name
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
