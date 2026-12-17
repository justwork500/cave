"""Who can control a device: the items that hold it, and a preview as a chosen person or tablet.

Control of a device comes only through an item that holds it (see `can_control`). This lists those items with their
assignments, and answers "what would this person see?" with the same `evaluate` every request goes through."""

import ipaddress
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from cave.access.evaluate import can_control, evaluate
from cave.access.items import get_assignments, get_item, items_containing, list_items
from cave.access.model import Item, Principal
from cave.api.deps import current_principal, get_db, net, now, principal_for_user, screen_principal
from cave.api.entities import get_states, may_manage
from cave.auth import screens
from cave.auth.users import get_user
from cave.db import Database

router = APIRouter(prefix="/api/v1")
Caller = Annotated[Principal, Depends(current_principal)]
AWAY = ipaddress.ip_address("203.0.113.9")  # documentation range: never on a home network


def _name(db: Database, kind: str, ident: str) -> str:
    table, column = {"user": ("users", "display_name"), "group": ("user_groups", "name"),
                     "screen": ("screens", "name")}.get(kind, ("", ""))
    if not table:
        return ident  # a role: its id is its name
    row = db.execute(f"SELECT {column} AS n FROM {table} WHERE id=?", (ident,)).fetchone()
    return str(row["n"]) if row and row["n"] else ident


def _item(db: Database, item: Item) -> dict[str, Any]:
    return {
        "id": item.id, "name": item.name, "kind": item.kind, "status": item.status,
        "visibility": item.visibility, "network": item.network,
        "assigned": [{"kind": k, "id": i, "name": _name(db, k, i)} for k, i in get_assignments(db, item.id)],
    }


def _who(db: Database, spec: str) -> tuple[Principal, str]:
    kind, _, ident = spec.partition(":")
    if kind == "user" and ident:
        user = get_user(db, ident)
        if user is None:
            raise HTTPException(404, "No such person.")
        return principal_for_user(db, user, now()), user.username
    if kind == "screen" and ident:
        screen = screens.get_screen(db, ident)
        if screen is None:
            raise HTTPException(404, "No such wall tablet.")
        return screen_principal(screen), screen.name
    raise HTTPException(422, "Use as=user:<id> or as=screen:<id>.")


def _reason(item: Item, away: bool) -> str:
    if item.status == "disabled":
        return "It's turned off."
    if item.network == "local" and away:
        return "It only works on the home network."
    return "They aren't assigned to it."


@router.get("/entities/{entity_id}/access")
def entity_access(
    entity_id: str,
    request: Request,
    p: Caller,
    as_: Annotated[str | None, Query(alias="as")] = None,
    where: Annotated[Literal["home", "away"], Query()] = "home",
) -> dict[str, Any]:
    if not (may_manage(request, p, "section:devices") and may_manage(request, p, "section:users")):
        raise HTTPException(403, "You don't have access to this.")
    if get_states(request).entity(entity_id) is None:
        raise HTTPException(404, "No such device control.")
    db = get_db(request)
    items = [i for i in (get_item(db, x) for x in items_containing(db, entity_id)) if i is not None]
    preview: dict[str, Any] | None = None
    if as_ is not None:
        who, label = _who(db, as_)
        ranges = net(request).local_ranges
        ip = AWAY if where == "away" else ipaddress.ip_network(ranges[0]).network_address if ranges else AWAY
        via = [i for i in items if evaluate(db, who, i, ip, ranges).allowed]
        preview = {
            "who": label,
            "where": where,
            "can_control": can_control(db, who, entity_id, ip, ranges),
            "via": [i.id for i in via],
            "blocked": [{"id": i.id, "name": i.name, "reason": _reason(i, where == "away")}
                        for i in items if i not in via and not who.is_admin],
        }
    return {"items": [_item(db, i) for i in items], "preview": preview}


def _why_not(item: Item, away: bool) -> str:
    if item.status == "disabled":
        return "It's turned off."
    if item.visibility == "hide":
        return "It's hidden from everyone but Admins."
    if item.network == "local" and away:
        return "It only works on the home network."
    return "They aren't assigned to it."


@router.get("/users/{user_id}/access")
def person_access(
    user_id: str, request: Request, p: Caller, where: Annotated[Literal["home", "away"], Query()] = "home",
) -> dict[str, Any]:
    """Everything one person can open or use, and why not for the rest: the same `evaluate` their own requests go
    through, asked as them. Needs the People section. Device control is counted from the same check."""
    if not may_manage(request, p, "section:users"):
        raise HTTPException(403, "You don't have access to this.")
    db = get_db(request)
    who, label = _who(db, f"user:{user_id}")
    ranges = net(request).local_ranges
    ip = AWAY if where == "away" else ipaddress.ip_network(ranges[0]).network_address if ranges else AWAY
    config = request.app.state.config
    items: list[dict[str, Any]] = []
    for item in list_items(db):
        d = evaluate(db, who, item, ip, ranges)
        row: dict[str, Any] = {"id": item.id, "name": item.name, "kind": item.kind, "allowed": d.allowed}
        if item.kind == "dashboard" and config.get("dashboard", item.id.removeprefix("dashboard:")) is None:
            row["missing"] = True  # a deleted dashboard keeps its settings but is no longer anything to open
        if not d.allowed:
            row["reason"] = _why_not(item, where == "away")
        items.append(row)
    states = get_states(request).entities()
    controllable = sum(1 for e in states if can_control(db, who, e.entity_id, ip, ranges))
    return {"who": label, "where": where, "items": items, "devices": {"controllable": controllable, "total": len(states)}}
