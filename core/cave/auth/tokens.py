"""API tokens: stored hashed, shown once, revocable."""

import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from cave import audit
from cave.db import Database

PREFIX = "cave_"


def _hash(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


TOUCH_EVERY = timedelta(minutes=5)  # "last used" is kept to the nearest few minutes, so a busy token isn't a write per call


def create(db: Database, actor: str, user_id: str, name: str, expires_in_days: int | None = None) -> str:
    """Returns the raw token once. Only its SHA-256 is stored."""
    raw = PREFIX + secrets.token_urlsafe(32)
    token_id = uuid.uuid4().hex
    now = datetime.now(UTC)
    expires = (now + timedelta(days=expires_in_days)).isoformat() if expires_in_days else None
    db.execute(
        "INSERT INTO api_tokens (id, user_id, name, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
        (token_id, user_id, name, _hash(raw), now.isoformat(), expires),
    )
    audit.record(db, actor, "token.create", f"token:{token_id}", None,
                 {"user_id": user_id, "name": name, "expires_at": expires})
    return raw


def lookup(db: Database, raw: str) -> tuple[str, str] | None:
    """(token_id, owner user_id) for a live token."""
    row = db.execute(
        "SELECT id, user_id, last_used_at, expires_at FROM api_tokens WHERE token_hash=? AND revoked_at IS NULL",
        (_hash(raw),),
    ).fetchone()
    if row is None:
        return None
    now = datetime.now(UTC)
    if row["expires_at"] and datetime.fromisoformat(row["expires_at"]) <= now:
        return None
    if row["last_used_at"] is None or now - datetime.fromisoformat(row["last_used_at"]) >= TOUCH_EVERY:
        db.execute("UPDATE api_tokens SET last_used_at=? WHERE id=?", (now.isoformat(), row["id"]))
    return row["id"], row["user_id"]


def list_tokens(db: Database, user_id: str | None) -> list[dict[str, Any]]:
    """Live tokens for one user, or for everyone when user_id is None. Never includes the token itself."""
    sql = (
        "SELECT t.id, t.user_id, t.name, t.created_at, t.last_used_at, t.expires_at, u.username AS owner, "
        "u.display_name AS owner_name FROM api_tokens t LEFT JOIN users u ON u.id = t.user_id "
        "WHERE t.revoked_at IS NULL"
    )
    rows = db.execute(sql + " AND t.user_id=?", (user_id,)) if user_id else db.execute(sql)
    return [dict(r) for r in rows.fetchall()]


def revoke(db: Database, actor: str, token_id: str) -> None:
    db.execute("UPDATE api_tokens SET revoked_at=? WHERE id=?", (datetime.now(UTC).isoformat(), token_id))
    audit.record(db, actor, "token.revoke", f"token:{token_id}")
