"""Device API: current states and sending commands, limited to what the caller can control."""

from collections.abc import Sequence
from typing import Annotated, Any

from fastapi import APIRouter, Body, Depends, HTTPException, Request

from cave import history
from cave.access.evaluate import can_control, evaluate
from cave.access.items import get_item
from cave.access.model import Principal
from cave.access.network import IPAddress
from cave.api.deps import client_ip, current_principal, get_db, net
from cave.config.store import ConfigStore, Kind
from cave.db import Database
from cave.state import Entity, State, StateMachine

router = APIRouter(prefix="/api/v1")
DENIED = "You don't have access to this control."


def get_states(request: Request) -> StateMachine:
    states: StateMachine = request.app.state.states
    return states


@router.post("/entities/{entity_id}/commands/{command}", status_code=202)
async def run_command(
    entity_id: str,
    command: str,
    request: Request,
    p: Annotated[Principal, Depends(current_principal)],
    args: Annotated[dict[str, Any] | None, Body()] = None,
) -> dict[str, bool]:
    states = get_states(request)
    allowed = can_control(get_db(request), p, entity_id, client_ip(request), net(request).local_ranges)
    if not allowed:
        raise HTTPException(403, DENIED)
    if states.entity(entity_id) is None:
        raise HTTPException(404, "No such device control.")
    try:
        await states.command(entity_id, command, args or {}, f"{p.kind}:{p.id}")
    except KeyError as e:
        raise HTTPException(409, "This device can't take commands right now.") from e
    except ValueError as e:
        raise HTTPException(409, str(e)) from e
    return {"accepted": True}


def may_manage(request: Request, p: Principal, section: str) -> bool:
    """Whether p can open this console section. The same check as every admin page makes."""
    db = get_db(request)
    item = get_item(db, section)
    return item is not None and evaluate(db, p, item, client_ip(request), net(request).local_ranges, "manage").allowed


def entity_view(
    db: Database,
    p: Principal,
    entity: Entity,
    state: State | None,
    ip: IPAddress,
    local_ranges: Sequence[str],
    *,
    integration: bool = False,
) -> dict[str, Any]:
    """Full view of what p controls; for everything else only that it exists and is restricted.

    `integration` adds which integration owns the device. Only the Devices pages ask for it, for admins."""
    row = db.execute("SELECT name, area_id FROM entity_overrides WHERE entity_id=?", (entity.entity_id,)).fetchone()
    name = (row["name"] if row else None) or entity.name
    area = (row["area_id"] if row else None) or entity.area_id
    if not can_control(db, p, entity.entity_id, ip, local_ranges):
        return {"entity_id": entity.entity_id, "name": name, "area_id": area, "restricted": True}
    view: dict[str, Any] = {
        "entity_id": entity.entity_id,
        "name": name,
        "area_id": area,
        "capability": entity.capability,
        "state": state.value if state else None,
        "attributes": dict(state.attributes) if state else {},
        "last_changed": state.last_changed.isoformat() if state else None,
    }
    if integration:
        view["integration"] = entity.integration
    return view


@router.get("/states")
def list_states(request: Request, p: Annotated[Principal, Depends(current_principal)]) -> list[dict[str, Any]]:
    states, db, ip, ranges = get_states(request), get_db(request), client_ip(request), net(request).local_ranges
    show = may_manage(request, p, "section:devices")
    return [entity_view(db, p, e, states.get(e.entity_id), ip, ranges, integration=show) for e in states.entities()]


@router.get("/states/{entity_id}")
def get_state(entity_id: str, request: Request, p: Annotated[Principal, Depends(current_principal)]) -> dict[str, Any]:
    states = get_states(request)
    entity = states.entity(entity_id)
    if entity is None:
        raise HTTPException(404, "No such device control.")
    return entity_view(
        get_db(request), p, entity, states.get(entity_id), client_ip(request), net(request).local_ranges,
        integration=may_manage(request, p, "section:devices"),
    )


_USED_BY: tuple[tuple[Kind, str], ...] = (
    ("automation", "section:automations"),
    ("sequence", "section:automations"),
    ("dashboard", "section:dashboards"),
)


@router.get("/entities/{entity_id}/used-by")
def used_by(
    entity_id: str, request: Request, p: Annotated[Principal, Depends(current_principal)]
) -> list[dict[str, str]]:
    """The automations, routines and dashboards that read or control this device. Admins with the Devices section
    who can control it; each kind is listed only if the caller also has that kind's console section."""
    if not may_manage(request, p, "section:devices"):
        raise HTTPException(403, "You don't have access to this.")
    if get_states(request).entity(entity_id) is None:
        raise HTTPException(404, "No such device control.")
    if not can_control(get_db(request), p, entity_id, client_ip(request), net(request).local_ranges):
        raise HTTPException(403, DENIED)
    config: ConfigStore = request.app.state.config
    return [
        {"kind": kind, "id": ident, "name": loaded.name}
        for kind, section in _USED_BY
        if may_manage(request, p, section)
        for ident, loaded in config.list(kind)
        if entity_id in loaded.refs.entities
    ]


def _cause_name(db: Database, cause: str | None) -> str | None:
    """A person, wall tablet or automation by name; a token as its owner's token. None when CAVE can't tell."""
    if not cause or ":" not in cause:
        return None
    kind, _, ident = cause.partition(":")
    if kind == "user":
        row = db.execute("SELECT display_name, username FROM users WHERE id=?", (ident,)).fetchone()
        return (row["display_name"] or row["username"]) if row else "A deleted person"
    if kind == "token":
        row = db.execute("SELECT t.name, u.username FROM api_tokens t LEFT JOIN users u ON u.id=t.user_id "
                         "WHERE t.id=?", (ident,)).fetchone()
        return f"API token {row['name']} ({row['username']})" if row else "A removed API token"
    if kind == "screen":
        row = db.execute("SELECT name FROM screens WHERE id=?", (ident,)).fetchone()
        return row["name"] if row else "A removed wall tablet"
    if kind in ("automation", "sequence"):
        item = get_item(db, cause)
        return f"{'Routine' if kind == 'sequence' else 'Automation'} {item.name if item else ident}"
    return None


@router.get("/entities/{entity_id}/details")
def entity_details(entity_id: str, request: Request, p: Annotated[Principal, Depends(current_principal)]) -> dict[str, Any]:
    """What the device is on the network: address, hardware id and model, for the integrations that keep them.
    Entity ids carry the device id (switch.kasa_<mac>, light.wled_<mac>), which is how the row is found. Same rule as
    history. Credentials are never kept in these rows."""
    if not may_manage(request, p, "section:devices"):
        raise HTTPException(403, "You don't have access to this.")
    entity = get_states(request).entity(entity_id)
    if entity is None:
        raise HTTPException(404, "No such device control.")
    db = get_db(request)
    if not can_control(db, p, entity_id, client_ip(request), net(request).local_ranges):
        raise HTTPException(403, DENIED)
    rows: list[dict[str, str]] = []
    if entity.integration == "kasa":
        rows = [{"device_id": r["mac"], "host": r["host"], "model": r["model"], "name": r["name"]}
                for r in db.execute("SELECT mac, host, model, name FROM kasa_devices").fetchall()]
    elif entity.integration:
        rows = [{"device_id": r["device_id"], "host": r["host"], "model": r["model"], "name": r["name"]}
                for r in db.execute("SELECT device_id, host, model, name FROM integration_devices WHERE integration=?",
                                    (entity.integration,)).fetchall()]
    found = next((r for r in rows if f"_{r['device_id'].lower()}" in entity_id.lower()), None)
    return {"integration": entity.integration, **(found or {})}


@router.get("/entities/{entity_id}/history")
def entity_history(
    entity_id: str, request: Request, p: Annotated[Principal, Depends(current_principal)], limit: int = 100
) -> list[dict[str, str | None]]:
    """The device's recent value changes, newest first (kept 14 days), each with who or what caused it when CAVE
    knows. Same rule as used-by."""
    if not may_manage(request, p, "section:devices"):
        raise HTTPException(403, "You don't have access to this.")
    if get_states(request).entity(entity_id) is None:
        raise HTTPException(404, "No such device control.")
    if not can_control(get_db(request), p, entity_id, client_ip(request), net(request).local_ranges):
        raise HTTPException(403, DENIED)
    db = get_db(request)
    rows = history.recent(db, entity_id, max(1, min(limit, 500)))
    for r in rows:
        r["cause_name"] = _cause_name(db, r["cause"])
    return rows
