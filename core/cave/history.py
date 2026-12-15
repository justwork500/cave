"""Records device state value changes so the console can show what a device did (docs/adr/0001-state-history.md)."""

import asyncio
import contextlib
import logging
from datetime import UTC, datetime, timedelta
from typing import Any

from cave.db import Database
from cave.state import OVERFLOW, EventBus, StateMachine

log = logging.getLogger(__name__)

KEEP = timedelta(days=14)
MAX_PER_DEVICE = 2000
PRUNE_EVERY = 3600.0
BATCH_WAIT = 0.5


def record(db: Database, rows: list[tuple[str, str, str]] | list[tuple[str, str, str, str | None]]) -> None:
    padded = [(r[0], r[1], r[2], r[3] if len(r) > 3 else None) for r in rows]
    with db.transaction() as conn:
        conn.executemany("INSERT INTO state_history (entity_id, ts, value, cause) VALUES (?, ?, ?, ?)", padded)


def prune(db: Database, now: datetime | None = None) -> None:
    cutoff = ((now or datetime.now(UTC)) - KEEP).isoformat()
    db.execute("DELETE FROM state_history WHERE ts < ?", (cutoff,))
    db.execute(
        "DELETE FROM state_history WHERE rowid IN (SELECT rowid FROM ("
        " SELECT rowid, ROW_NUMBER() OVER (PARTITION BY entity_id ORDER BY ts DESC, rowid DESC) AS n"
        " FROM state_history) WHERE n > ?)",
        (MAX_PER_DEVICE,),
    )


def recent(db: Database, entity_id: str, limit: int) -> list[dict[str, str | None]]:
    rows = db.execute(
        "SELECT ts, value, cause FROM state_history WHERE entity_id=? ORDER BY ts DESC, rowid DESC LIMIT ?",
        (entity_id, limit),
    )
    return [{"at": r["ts"], "value": r["value"], "cause": r["cause"]} for r in rows]


async def run(db: Database, bus: EventBus, states: StateMachine | None = None) -> None:
    """Writes value changes in small batches until cancelled. A write failure is logged, never fatal."""
    q = bus.subscribe()
    pending: list[tuple[str, str, str, str | None]] = []
    last_prune = 0.0
    loop = asyncio.get_running_loop()
    try:
        while True:
            try:
                event: Any = await asyncio.wait_for(q.get(), BATCH_WAIT if pending else PRUNE_EVERY)
            except TimeoutError:
                event = None
            if event is not None and event is not OVERFLOW and event.get("type") == "state_changed":
                old, new = event.get("old"), event.get("new")
                if old is not None and old != new:
                    cause = states.cause(event["entity_id"]) if states is not None else None
                    pending.append((event["entity_id"], datetime.now(UTC).isoformat(), str(new), cause))
            if pending and (event is None or q.empty()):
                rows, pending = pending, []
                try:
                    await asyncio.to_thread(record, db, rows)
                except Exception:
                    log.exception("could not record state history")
            if loop.time() - last_prune > PRUNE_EVERY:
                last_prune = loop.time()
                with contextlib.suppress(Exception):
                    await asyncio.to_thread(prune, db)
    finally:
        bus.unsubscribe(q)
