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
        await states.command(entity_id, command, args or {})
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


@router.get("/entities/{entity_id}/history")
def entity_history(
    entity_id: str, request: Request, p: Annotated[Principal, Depends(current_principal)], limit: int = 100
) -> list[dict[str, str]]:
    """The device's recent value changes, newest first (kept 14 days). Same rule as used-by."""
    if not may_manage(request, p, "section:devices"):
        raise HTTPException(403, "You don't have access to this.")
    if get_states(request).entity(entity_id) is None:
        raise HTTPException(404, "No such device control.")
    if not can_control(get_db(request), p, entity_id, client_ip(request), net(request).local_ranges):
        raise HTTPException(403, DENIED)
    return history.recent(get_db(request), entity_id, max(1, min(limit, 500)))
