"""Admin API: users, groups, access items and their assignments, the audit log and API tokens."""

import uuid
from dataclasses import asdict, replace
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from cave import audit
from cave.access.evaluate import evaluate
from cave.access.items import get_assignments, get_item, list_items, remove_item, set_assignments, upsert_item
from cave.access.model import NetworkCond, OthersSee, Principal, Purpose, Status, TargetKind, Visibility
from cave.api.deps import client_ip, current_principal, get_db, net
from cave.auth import sessions, tokens
from cave.auth.users import (
    LastAdminError,
    Role,
    User,
    create_user,
    delete_user,
    get_user,
    list_users,
    reset_password,
    update_user,
)
from cave.db import Database
from cave.state import EventBus

router = APIRouter(prefix="/api/v1")
Caller = Annotated[Principal, Depends(current_principal)]
MIN_PASSWORD = 12  # the same minimum as first-run setup and changing your own password


def _actor(p: Principal) -> str:
    return f"{p.kind}:{p.id}"


def _require(request: Request, p: Principal, item_id: str, purpose: Purpose = "manage") -> None:
    item = get_item(get_db(request), item_id)
    if item is None or not evaluate(
        get_db(request), p, item, client_ip(request), net(request).local_ranges, purpose
    ).allowed:
        raise HTTPException(403, "You don't have access to this.")


def _admin_only(p: Principal, *roles: str) -> None:
    """Handing out the Admin role, or changing an Admin, is for Admins: someone who only manages users must not be
    able to make themselves (or a friend) an Admin."""
    if "admin" in roles and not p.is_admin:
        raise HTTPException(403, "Only an Admin can create or change an Admin.")


def _access_changed(request: Request) -> None:
    bus: EventBus = request.app.state.bus
    bus.publish({"type": "access_changed"})


def _user_out(u: User, last_sign_in: str | None = None) -> dict[str, Any]:
    return {
        "id": u.id, "username": u.username, "display_name": u.display_name, "role": u.role,
        "enabled": u.enabled, "expires_at": u.expires_at.isoformat() if u.expires_at else None,
        "has_totp": u.has_totp, "last_sign_in": last_sign_in,
    }


# ---- users ----

class NewUser(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=MIN_PASSWORD)
    role: Role
    display_name: str = ""


class UserPatch(BaseModel):
    display_name: str | None = None
    role: Role | None = None
    enabled: bool | None = None
    expires_at: datetime | None = None


@router.get("/users")
def get_users(request: Request, p: Caller) -> list[dict[str, Any]]:
    _require(request, p, "section:users")
    db = get_db(request)
    last = {r["username"].lower(): r["at"] for r in
            db.execute("SELECT username, max(at) AS at FROM login_attempts WHERE ok=1 GROUP BY username").fetchall()}
    return [_user_out(u, last.get(u.username.lower())) for u in list_users(db)]


@router.post("/users", status_code=201)
def post_user(body: NewUser, request: Request, p: Caller) -> dict[str, Any]:
    _require(request, p, "section:users")
    _admin_only(p, body.role)
    try:
        u = create_user(get_db(request), _actor(p), body.username, body.password, body.role, body.display_name)
    except Exception as e:
        if "UNIQUE" in str(e):
            raise HTTPException(409, "That username is taken.") from e
        raise
    _access_changed(request)
    return _user_out(u)


@router.patch("/users/{user_id}")
def patch_user(user_id: str, body: UserPatch, request: Request, p: Caller) -> dict[str, Any]:
    _require(request, p, "section:users")
    db = get_db(request)
    before = get_user(db, user_id)
    if before is None:
        raise HTTPException(404, "No such user.")
    _admin_only(p, before.role, body.role or before.role)
    changes = body.model_dump(exclude_unset=True)
    clear_expiry = "expires_at" in changes and changes["expires_at"] is None
    if clear_expiry:
        changes.pop("expires_at")
    try:
        u = update_user(db, _actor(p), user_id, clear_expiry=clear_expiry, **changes)
    except KeyError as e:
        raise HTTPException(404, "No such user.") from e
    except LastAdminError as e:
        raise HTTPException(409, str(e)) from e
    bus: EventBus = request.app.state.bus
    if u.role != before.role or not u.enabled:
        # a new role can mean a second factor is now required: sign them in again so it is asked for
        sessions.end_for_user(db, user_id)
        bus.publish({"type": "principal_disabled", "user_id": user_id})
    _access_changed(request)
    return _user_out(u)


class NewPassword(BaseModel):
    password: str = Field(min_length=MIN_PASSWORD)


@router.post("/users/{user_id}/password", status_code=204)
def reset_user_password(user_id: str, body: NewPassword, request: Request, p: Caller) -> None:
    """An Admin sets a new password for someone who forgot theirs. They are signed out everywhere and their
    sign-in lockout is cleared. The password is never logged."""
    _require(request, p, "section:users")
    db = get_db(request)
    target = get_user(db, user_id)
    if target is None:
        raise HTTPException(404, "No such user.")
    _admin_only(p, target.role)
    reset_password(db, _actor(p), target.username, body.password)
    request.app.state.bus.publish({"type": "principal_disabled", "user_id": user_id})


@router.post("/users/{user_id}/sign-out", status_code=204)
def sign_user_out(user_id: str, request: Request, p: Caller) -> None:
    """End every session the person has, so they have to sign in again."""
    _require(request, p, "section:users")
    db = get_db(request)
    target = get_user(db, user_id)
    if target is None:
        raise HTTPException(404, "No such user.")
    _admin_only(p, target.role)
    sessions.end_for_user(db, user_id)
    audit.record(db, _actor(p), "user.sign_out", f"user:{user_id}")
    request.app.state.bus.publish({"type": "principal_disabled", "user_id": user_id})


@router.delete("/users/{user_id}", status_code=204)
def delete_user_route(user_id: str, request: Request, p: Caller) -> None:
    _require(request, p, "section:users")
    db = get_db(request)
    target = get_user(db, user_id)
    if target is None:
        raise HTTPException(404, "No such user.")
    if p.kind == "user" and p.id == user_id:
        raise HTTPException(409, "You can't delete your own account. Ask another Admin.")
    _admin_only(p, target.role)
    try:
        delete_user(db, _actor(p), user_id)
    except LastAdminError as e:
        raise HTTPException(409, str(e)) from e
    request.app.state.bus.publish({"type": "principal_disabled", "user_id": user_id})
    _access_changed(request)


# ---- groups ----

class NewGroup(BaseModel):
    name: str = Field(min_length=1, max_length=64)


def _members(request: Request, group_id: str) -> list[str]:
    rows = get_db(request).execute(
        "SELECT user_id FROM group_members WHERE group_id=? ORDER BY user_id", (group_id,)
    ).fetchall()
    return [r["user_id"] for r in rows]


@router.get("/groups")
def get_groups(request: Request, p: Caller) -> list[dict[str, Any]]:
    _require(request, p, "section:users")
    rows = get_db(request).execute("SELECT id, name FROM user_groups ORDER BY name").fetchall()
    return [{"id": r["id"], "name": r["name"], "members": _members(request, r["id"])} for r in rows]


@router.post("/groups", status_code=201)
def post_group(body: NewGroup, request: Request, p: Caller) -> dict[str, Any]:
    _require(request, p, "section:users")
    group_id = uuid.uuid4().hex
    try:
        get_db(request).execute("INSERT INTO user_groups (id, name) VALUES (?, ?)", (group_id, body.name))
    except Exception as e:
        if "UNIQUE" in str(e):
            raise HTTPException(409, "A group with that name exists.") from e
        raise
    audit.record(get_db(request), _actor(p), "group.create", f"group:{group_id}", None, {"name": body.name})
    return {"id": group_id, "name": body.name, "members": []}


@router.patch("/groups/{group_id}")
def rename_group(group_id: str, body: NewGroup, request: Request, p: Caller) -> dict[str, Any]:
    _require(request, p, "section:users")
    db = get_db(request)
    row = db.execute("SELECT name FROM user_groups WHERE id=?", (group_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "No such group.")
    try:
        db.execute("UPDATE user_groups SET name=? WHERE id=?", (body.name, group_id))
    except Exception as e:
        if "UNIQUE" in str(e):
            raise HTTPException(409, "A group with that name exists.") from e
        raise
    audit.record(db, _actor(p), "group.rename", f"group:{group_id}", {"name": row["name"]}, {"name": body.name})
    _access_changed(request)  # open consoles re-read group names
    return {"id": group_id, "name": body.name, "members": _members(request, group_id)}


@router.put("/groups/{group_id}/members")
def put_members(group_id: str, members: list[str], request: Request, p: Caller) -> dict[str, Any]:
    _require(request, p, "section:users")
    db = get_db(request)
    if db.execute("SELECT 1 FROM user_groups WHERE id=?", (group_id,)).fetchone() is None:
        raise HTTPException(404, "No such group.")
    old = _members(request, group_id)
    try:
        with db.transaction() as conn:
            conn.execute("DELETE FROM group_members WHERE group_id=?", (group_id,))
            conn.executemany(
                "INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)",
                [(group_id, m) for m in members],
            )
    except Exception as e:
        if "FOREIGN KEY" in str(e):
            raise HTTPException(422, "One of those users doesn't exist.") from e
        raise
    new = _members(request, group_id)
    audit.record(db, _actor(p), "group.members", f"group:{group_id}", old, new)
    _access_changed(request)
    return {"id": group_id, "members": new}


@router.delete("/groups/{group_id}", status_code=204)
def delete_group(group_id: str, request: Request, p: Caller) -> None:
    _require(request, p, "section:users")
    db = get_db(request)
    row = db.execute("SELECT name FROM user_groups WHERE id=?", (group_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "No such group.")
    held = db.execute(
        "SELECT item_id FROM assignments WHERE target_kind='group' AND target_id=? ORDER BY item_id", (group_id,)
    ).fetchall()
    with db.transaction() as conn:
        conn.execute("DELETE FROM assignments WHERE target_kind='group' AND target_id=?", (group_id,))
        conn.execute("DELETE FROM user_groups WHERE id=?", (group_id,))
    for r in held:  # the group's access goes with it: each loss is an access change of its own
        audit.record(db, _actor(p), "item.assignments", f"item:{r['item_id']}", [["group", group_id]], [])
    audit.record(db, _actor(p), "group.delete", f"group:{group_id}", {"name": row["name"]}, None)
    _access_changed(request)


# ---- items and assignments ----

class ItemPatch(BaseModel):
    status: Status | None = None
    visibility: Visibility | None = None
    others_see: OthersSee | None = None
    network: NetworkCond | None = None


class Assignment(BaseModel):
    kind: TargetKind
    id: str = Field(min_length=1)


@router.get("/items")
def get_items(request: Request, p: Caller) -> list[dict[str, Any]]:
    db, ip, ranges = get_db(request), client_ip(request), net(request).local_ranges
    config = request.app.state.config
    out = []
    for item in list_items(db):
        d = evaluate(db, p, item, ip, ranges)
        if d.listed:
            out.append({"id": item.id, "kind": item.kind, "name": item.name, "allowed": d.allowed} | (
                # a deleted dashboard keeps its item and access settings; menus leave it out
                {"missing": config.get("dashboard", item.id.removeprefix("dashboard:")) is None}
                if item.kind == "dashboard" else {}
            ) | (
                {"status": item.status, "visibility": item.visibility, "others_see": item.others_see,
                 "network": item.network, "builtin": item.builtin} if p.is_admin else {}
            ))
    return out


@router.patch("/items/{item_id}")
def patch_item(item_id: str, body: ItemPatch, request: Request, p: Caller) -> dict[str, Any]:
    _require(request, p, "section:users")
    db = get_db(request)
    item = get_item(db, item_id)
    if item is None:
        raise HTTPException(404, "No such item.")
    updated = replace(item, **body.model_dump(exclude_unset=True, exclude_none=True))
    upsert_item(db, _actor(p), updated)
    _access_changed(request)
    return asdict(updated)


_ROLES = ("admin", "operator", "household", "guest", "auditor")


def _target_exists(db: Database, a: Assignment) -> bool:
    if a.kind == "role":
        return a.id in _ROLES
    table = {"user": "users", "group": "user_groups", "screen": "screens"}[a.kind]
    return db.execute(f"SELECT 1 FROM {table} WHERE id=?", (a.id,)).fetchone() is not None


@router.delete("/items/{item_id}", status_code=204)
def delete_item(item_id: str, request: Request, p: Caller) -> None:
    """Forget the access settings of something whose file is gone (for example one deleted from disk by hand)."""
    _require(request, p, "section:users")
    db = get_db(request)
    item = get_item(db, item_id)
    if item is None:
        raise HTTPException(404, "No such item.")
    if item.builtin or item.kind not in ("dashboard", "action"):
        raise HTTPException(409, "Built-in settings can't be forgotten.")
    kind, _, ident = item_id.partition(":")
    config = request.app.state.config
    still_there = (
        request.app.state.scripts.get(ident) is not None if kind == "script"
        else config.get(kind, ident) is not None
    )
    if still_there:
        raise HTTPException(409, "That still exists. Delete it first.")
    remove_item(db, _actor(p), item_id)
    _access_changed(request)


@router.get("/items/{item_id}/assignments")
def get_item_assignments(item_id: str, request: Request, p: Caller) -> list[dict[str, str]]:
    _require(request, p, "section:users")
    return [{"kind": k, "id": t} for k, t in get_assignments(get_db(request), item_id)]


@router.put("/items/{item_id}/assignments")
def put_item_assignments(
    item_id: str, body: list[Assignment], request: Request, p: Caller
) -> list[dict[str, str]]:
    _require(request, p, "section:users")
    db = get_db(request)
    if get_item(db, item_id) is None:
        raise HTTPException(404, "No such item.")
    for a in body:
        if not _target_exists(db, a):
            raise HTTPException(422, f"There is no {a.kind} called {a.id!r}.")
    set_assignments(db, _actor(p), item_id, [(a.kind, a.id) for a in body])
    _access_changed(request)
    return [{"kind": k, "id": t} for k, t in get_assignments(db, item_id)]


# ---- audit ----

@router.get("/audit")
def get_audit(request: Request, p: Caller, limit: int = 100) -> list[dict[str, Any]]:
    _require(request, p, "section:audit", "use")
    return audit.list_entries(get_db(request), min(max(limit, 1), 1000))


# ---- API tokens ----

class NewToken(BaseModel):
    name: str = Field(min_length=3, max_length=64)  # a name that says what uses it, not "x"
    expires_in_days: int | None = Field(default=None, ge=1, le=3650)
    scope: tokens.Scope = "full"


@router.post("/tokens", status_code=201)
def post_token(body: NewToken, request: Request, p: Caller) -> dict[str, str]:
    if p.kind == "token":
        raise HTTPException(403, "An API token can't create more tokens.")
    _require(request, p, "feature:api_tokens", "use")
    assert p.user_id is not None
    return {"token": tokens.create(get_db(request), _actor(p), p.user_id, body.name.strip(), body.expires_in_days,
                                body.scope)}


@router.get("/tokens")
def get_tokens(request: Request, p: Caller) -> list[dict[str, Any]]:
    return tokens.list_tokens(get_db(request), None if p.is_admin else p.user_id)


@router.delete("/tokens/{token_id}", status_code=204)
def delete_token(token_id: str, request: Request, p: Caller) -> None:
    mine = {t["id"] for t in tokens.list_tokens(get_db(request), None if p.is_admin else p.user_id)}
    if token_id not in mine:
        raise HTTPException(404, "No such token.")
    tokens.revoke(get_db(request), _actor(p), token_id)
