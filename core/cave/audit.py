"""The audit log: every user, access and config change, with old and new values."""

import json
from datetime import UTC, datetime
from typing import Any

from cave.db import Database


def record(db: Database, actor: str, action: str, target: str, old: Any = None, new: Any = None) -> None:
    db.execute(
        "INSERT INTO audit (time, actor, action, target, old, new) VALUES (?, ?, ?, ?, ?, ?)",
        (datetime.now(UTC).isoformat(), actor, action, target, json.dumps(old), json.dumps(new)),
    )


_NAMES = {
    "user": "SELECT username FROM users WHERE id=?",
    "group": "SELECT name FROM user_groups WHERE id=?",
    "screen": "SELECT name FROM screens WHERE id=?",
}


def _name(db: Database, ref: str | None, cache: dict[str, str | None]) -> str | None:
    """A readable name for 'user:<id>', 'group:<id>' or 'screen:<id>' (None when it has none or is gone)."""
    if not ref or ":" not in ref:
        return None
    if ref not in cache:
        kind, _, ident = ref.partition(":")
        row = db.execute(_NAMES[kind], (ident,)).fetchone() if kind in _NAMES else None
        cache[ref] = row[0] if row else None
    return cache[ref]


def list_entries(db: Database, limit: int = 100) -> list[dict[str, Any]]:
    """Newest first. actor_name and target_name are for reading and searching; the ids stay the record."""
    rows = db.execute(
        "SELECT time, actor, action, target, old, new FROM audit ORDER BY id DESC LIMIT ?", (limit,)
    ).fetchall()
    names: dict[str, str | None] = {}
    return [
        dict(r)
        | {
            "old": json.loads(r["old"]),
            "new": json.loads(r["new"]),
            "actor_name": _name(db, r["actor"], names),
            "target_name": _name(db, r["target"], names),
        }
        for r in rows
    ]
