"""Device state history: what is recorded, what is kept, and who may read it."""

import asyncio
from datetime import UTC, datetime, timedelta

from cave import history
from tests.conftest import lan_client, sign_in
from tests.test_used_by import as_admin


def rows(db, entity_id="cover.garage_door"):
    return history.recent(db, entity_id, 100)


def test_recent_is_newest_first_and_limited(app):
    db = app.state.db
    history.record(db, [("cover.garage_door", f"2026-12-14T00:00:0{i}+00:00", v) for i, v in enumerate(["a", "b", "c"])])
    assert [r["value"] for r in history.recent(db, "cover.garage_door", 2)] == ["c", "b"]


def test_prune_drops_old_rows_and_caps_each_device(app):
    db = app.state.db
    now = datetime(2026, 12, 14, tzinfo=UTC)
    old = (now - timedelta(days=15)).isoformat()
    history.record(db, [("light.a", old, "on")])
    fresh = [("light.b", (now - timedelta(seconds=i)).isoformat(), "on") for i in range(history.MAX_PER_DEVICE + 5)]
    history.record(db, fresh)
    history.prune(db, now)
    assert history.recent(db, "light.a", 10) == []
    assert len(history.recent(db, "light.b", 5000)) == history.MAX_PER_DEVICE


def test_run_records_value_changes_only(app, garage):
    states, db = app.state.states, app.state.db

    async def go():
        task = asyncio.create_task(history.run(db, app.state.bus))
        await asyncio.sleep(0)
        states.set("cover.garage_door", "open")
        states.set("cover.garage_door", "open", {"x": 1})  # same value, attributes only
        states.set("cover.garage_door", "closed")
        await asyncio.sleep(0.2)
        task.cancel()

    states.set("cover.garage_door", "closed")
    asyncio.run(go())
    assert [r["value"] for r in rows(db)] == ["closed", "open"]


def test_history_endpoint_for_an_admin(app, users, garage):
    history.record(app.state.db, [("cover.garage_door", "2026-12-14T01:00:00+00:00", "open")])
    r = as_admin(app, users).get("/api/v1/entities/cover.garage_door/history?limit=5")
    assert r.status_code == 200
    assert r.json() == [{"at": "2026-12-14T01:00:00+00:00", "value": "open"}]


def test_history_needs_the_devices_section_and_control(app, users, garage):
    sam = sign_in(lan_client(app), "sam", "pw-sam-1234")
    assert sam.get("/api/v1/entities/cover.garage_door/history").status_code == 403
    op = sign_in(lan_client(app), "op", "pw-op-1234", users.op_totp)
    assert op.get("/api/v1/entities/cover.garage_door/history").status_code == 403


def test_history_unknown_device(app, users):
    assert as_admin(app, users).get("/api/v1/entities/light.nope/history").status_code == 404
