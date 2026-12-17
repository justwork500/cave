"""API tokens: stored hashed, shown once, revocable."""

import hashlib
import re
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from cave import audit
from cave.db import Database

PREFIX = "cave_"
Scope = Literal["read", "control", "full"]
SCOPES: tuple[Scope, ...] = ("read", "control", "full")


def _hash(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


TOUCH_EVERY = timedelta(minutes=5)  # "last used" is kept to the nearest few minutes, so a busy token isn't a write per call


def create(db: Database, actor: str, user_id: str, name: str, expires_in_days: int | None = None,
           scope: Scope = "full") -> str:
    """Returns the raw token once. Only its SHA-256 is stored."""
    raw = PREFIX + secrets.token_urlsafe(32)
    token_id = uuid.uuid4().hex
    now = datetime.now(UTC)
    expires = (now + timedelta(days=expires_in_days)).isoformat() if expires_in_days else None
    db.execute(
        "INSERT INTO api_tokens (id, user_id, name, token_hash, created_at, expires_at, scope) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (token_id, user_id, name, _hash(raw), now.isoformat(), expires, scope),
    )
    audit.record(db, actor, "token.create", f"token:{token_id}", None,
                 {"user_id": user_id, "name": name, "expires_at": expires, "scope": scope})
    return raw


def lookup(db: Database, raw: str) -> tuple[str, str, Scope] | None:
    """(token_id, owner user_id, scope) for a live token."""
    row = db.execute(
        "SELECT id, user_id, last_used_at, expires_at, scope FROM api_tokens WHERE token_hash=? AND revoked_at IS NULL",
        (_hash(raw),),
    ).fetchone()
    if row is None:
        return None
    now = datetime.now(UTC)
    if row["expires_at"] and datetime.fromisoformat(row["expires_at"]) <= now:
        return None
    if row["last_used_at"] is None or now - datetime.fromisoformat(row["last_used_at"]) >= TOUCH_EVERY:
        db.execute("UPDATE api_tokens SET last_used_at=? WHERE id=?", (now.isoformat(), row["id"]))
    return row["id"], row["user_id"], row["scope"]


def list_tokens(db: Database, user_id: str | None) -> list[dict[str, Any]]:
    """Live tokens for one user, or for everyone when user_id is None. Never includes the token itself."""
    sql = (
        "SELECT t.id, t.user_id, t.name, t.created_at, t.last_used_at, t.expires_at, t.scope, u.username AS owner, "
        "u.display_name AS owner_name FROM api_tokens t LEFT JOIN users u ON u.id = t.user_id "
        "WHERE t.revoked_at IS NULL"
    )
    rows = db.execute(sql + " AND t.user_id=?", (user_id,)) if user_id else db.execute(sql)
    return [dict(r) for r in rows.fetchall()]


def revoke(db: Database, actor: str, token_id: str) -> None:
    db.execute("UPDATE api_tokens SET revoked_at=? WHERE id=?", (datetime.now(UTC).isoformat(), token_id))
    audit.record(db, actor, "token.revoke", f"token:{token_id}")


_RUN = re.compile(r"^/api/v1/(entities/[^/]+/commands/[^/]+|(automations|sequences|scripts)/[^/]+/run)$")


def allows(scope: Scope, method: str, path: str) -> bool:
    """Whether a token with this scope may make this request. Applied on top of what its owner may do, never instead.

    read: look only (GET). control: also send a device command or run an automation, routine or script. A backup holds
    password hashes, so only a full token may fetch one."""
    if scope == "full":
        return True
    if path.startswith("/api/v1/system/backup"):
        return False
    if method in ("GET", "HEAD", "OPTIONS"):
        return True
    return scope == "control" and method == "POST" and _RUN.match(path) is not None
