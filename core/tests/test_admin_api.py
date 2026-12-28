from tests.conftest import lan_client, sign_in


def as_admin(client, users):
    return sign_in(client, "admin", "pw-admin-1234", users.admin_totp)


def test_builtins_seeded_on_startup(app):
    assert app.state.db.execute("SELECT count(*) FROM items WHERE builtin=1").fetchone()[0] == 13


def test_last_admin_cannot_be_disabled_or_demoted(client, users):
    as_admin(client, users)
    url = f"/api/v1/users/{users.admin.id}"
    r = client.patch(url, json={"enabled": False})
    assert r.status_code == 409 and r.json() == {"detail": "CAVE needs at least one enabled Admin."}
    assert client.patch(url, json={"role": "household"}).status_code == 409
    r = client.post("/api/v1/users", json={"username": "admin2", "password": "pw-admin2-1234", "role": "admin"})
    assert r.status_code == 201
    assert client.patch(url, json={"role": "operator"}).status_code == 200


def test_operator_cannot_manage_users(client, users):
    sign_in(client, "op", "pw-op-1234", users.op_totp)
    assert client.get("/api/v1/users").status_code == 403
    assert client.patch(f"/api/v1/users/{users.sam.id}", json={"role": "admin"}).status_code == 403


def test_create_user_rejects_short_password(client, users):
    as_admin(client, users)
    r = client.post("/api/v1/users", json={"username": "kid", "password": "short", "role": "guest"})
    assert r.status_code == 422


def test_item_patch_is_audited_with_old_and_new(client, users):
    as_admin(client, users)
    assert client.patch("/api/v1/items/dashboard:home", json={"visibility": "show"}).status_code == 200
    entry = client.get("/api/v1/audit").json()[0]
    assert entry["action"] == "item.update" and entry["target"] == "item:dashboard:home"
    assert entry["old"]["visibility"] == "restrict" and entry["new"]["visibility"] == "show"
    assert entry["actor"] == f"user:{users.admin.id}"


def test_item_patch_rejects_bad_value(client, users):
    as_admin(client, users)
    assert client.patch("/api/v1/items/dashboard:home", json={"visibility": "everyone"}).status_code == 422


def test_assignment_change_takes_effect_immediately(app, client, users, garage):
    sam = sign_in(lan_client(app), "sam", "pw-sam-1234")
    assert sam.post("/api/v1/entities/cover.garage_door/commands/open", json={}).status_code == 403
    as_admin(client, users)
    r = client.put("/api/v1/items/dashboard:garage/assignments", json=[{"kind": "user", "id": users.sam.id}])
    assert r.status_code == 200
    assert client.get("/api/v1/items/dashboard:garage/assignments").json() == [{"kind": "user", "id": users.sam.id}]
    assert sam.post("/api/v1/entities/cover.garage_door/commands/open", json={}).status_code == 202


def test_get_items_respects_others_see(client, users, garage):
    sign_in(client, "sam", "pw-sam-1234")
    items = {i["id"]: i for i in client.get("/api/v1/items").json()}
    assert items["dashboard:garage"]["allowed"] is False  # Restrict, others see it locked
    assert items["dashboard:kids"]["allowed"] is True
    assert items["dashboard:home"]["allowed"] is True
    assert "section:users" not in items  # built-in: others see nothing


def test_auditor_reads_audit_but_cannot_patch_items(client, users):
    sign_in(client, "aud", "pw-aud-1234")
    assert client.get("/api/v1/audit").status_code == 200
    assert client.patch("/api/v1/items/dashboard:home", json={"visibility": "show"}).status_code == 403


def test_disabling_user_ends_sessions(app, client, users):
    sam = sign_in(lan_client(app), "sam", "pw-sam-1234")
    as_admin(client, users)
    assert client.patch(f"/api/v1/users/{users.sam.id}", json={"enabled": False}).status_code == 200
    assert sam.get("/api/v1/me").status_code == 401


def test_groups_and_membership(client, users):
    as_admin(client, users)
    g = client.post("/api/v1/groups", json={"name": "Lab crew"}).json()
    assert client.put(f"/api/v1/groups/{g['id']}/members", json=[users.sam.id]).status_code == 200
    groups = client.get("/api/v1/groups").json()
    assert groups == [{"id": g["id"], "name": "Lab crew", "members": [users.sam.id]}]
    assert client.delete(f"/api/v1/groups/{g['id']}").status_code == 204
    assert client.get("/api/v1/groups").json() == []


def test_group_membership_grants_access(app, client, users, garage):
    as_admin(client, users)
    g = client.post("/api/v1/groups", json={"name": "Garage users"}).json()
    client.put("/api/v1/items/dashboard:garage/assignments", json=[{"kind": "group", "id": g["id"]}])
    sam = sign_in(lan_client(app), "sam", "pw-sam-1234")
    assert sam.post("/api/v1/entities/cover.garage_door/commands/open", json={}).status_code == 403
    client.put(f"/api/v1/groups/{g['id']}/members", json=[users.sam.id])
    assert sam.post("/api/v1/entities/cover.garage_door/commands/open", json={}).status_code == 202


def test_rename_group_and_screen_are_audited_with_old_and_new(app, client, users):
    from datetime import UTC, datetime

    from cave import audit
    from cave.auth import screens
    from tests.conftest import sign_in

    c = sign_in(client, "admin", "pw-admin-1234", users.admin_totp)
    g = c.post("/api/v1/groups", json={"name": "Kids"}).json()
    assert c.patch(f"/api/v1/groups/{g['id']}", json={"name": "Children"}).json()["name"] == "Children"
    assert c.patch("/api/v1/groups/nope", json={"name": "x"}).status_code == 404
    screens.create(app.state.db, "test", "Hall", datetime(2026, 1, 1, tzinfo=UTC), screen_id="hall")
    assert c.patch("/api/v1/screens/hall", json={"name": "Hallway"}).json()["name"] == "Hallway"
    assert c.patch("/api/v1/screens/nope", json={"name": "x"}).status_code == 404
    log = {e["action"]: e for e in audit.list_entries(app.state.db, 1000)}
    assert log["group.rename"]["old"] == {"name": "Kids"} and log["group.rename"]["new"] == {"name": "Children"}
    assert log["screen.rename"]["old"] == {"name": "Hall"} and log["screen.rename"]["new"] == {"name": "Hallway"}


def test_about_says_which_build_is_running(app, client, users, monkeypatch):
    from tests.conftest import sign_in

    monkeypatch.setenv("CAVE_BUILD", "abc1234 (2026-12-27)")
    c = sign_in(client, "admin", "pw-admin-1234", users.admin_totp)
    assert c.get("/api/v1/system/about").json()["build"] == "abc1234 (2026-12-27)"
    monkeypatch.delenv("CAVE_BUILD")
    assert c.get("/api/v1/system/about").json()["build"] == "unknown"


def test_about_needs_the_system_section(app, client, users):
    from tests.conftest import sign_in

    c = sign_in(client, "admin", "pw-admin-1234", users.admin_totp)
    about = c.get("/api/v1/system/about").json()
    assert about["version"] and about["uptime_seconds"] >= 0 and about["people"] >= 1
    assert about["timezone"] and about["server_time"]
    assert "password" not in str(about).lower()


def test_people_list_shows_mfa_and_last_sign_in_and_admin_can_reset_and_sign_out(app, client, users):
    from cave import audit
    from tests.conftest import lan_client, sign_in

    sign_in(lan_client(app), "sam", "pw-sam-1234")
    c = sign_in(client, "admin", "pw-admin-1234", users.admin_totp)
    sam = next(u for u in c.get("/api/v1/users").json() if u["username"] == "sam")
    assert sam["last_sign_in"] and sam["has_totp"] is False
    assert c.post(f"/api/v1/users/{sam['id']}/password", json={"password": "short"}).status_code == 422
    assert c.post(f"/api/v1/users/{sam['id']}/password", json={"password": "a-new-password-1"}).status_code == 204
    assert sign_in(lan_client(app), "sam", "a-new-password-1")
    assert c.post(f"/api/v1/users/{sam['id']}/sign-out").status_code == 204
    assert c.post("/api/v1/users/nope/sign-out").status_code == 404
    log = audit.list_entries(app.state.db, 1000)
    assert {"user.password_reset", "user.sign_out"} <= {e["action"] for e in log}
    assert "a-new-password-1" not in str(log)


def test_backup_is_admin_only_audited_and_holds_the_database(app, client, users, tmp_path):
    import io
    import sqlite3
    import tarfile

    from cave import audit
    from tests.conftest import lan_client, sign_in

    assert sign_in(lan_client(app), "op", "pw-op-1234", users.op_totp).get("/api/v1/system/backup").status_code == 403
    c = sign_in(client, "admin", "pw-admin-1234", users.admin_totp)
    r = c.get("/api/v1/system/backup")
    assert r.status_code == 200 and r.headers["content-disposition"].startswith("attachment; filename=\"cave-backup-")
    with tarfile.open(fileobj=io.BytesIO(r.content), mode="r:gz") as tar:
        names = tar.getnames()
        assert "data/cave.db" in names
        tar.extract("data/cave.db", tmp_path, filter="data")
    names_in_db = {row[0] for row in sqlite3.connect(tmp_path / "data" / "cave.db").execute("SELECT username FROM users")}
    assert {"admin", "sam"} <= names_in_db
    assert not any(n.startswith(("secrets", ".env")) for n in names)
    assert any(e["action"] == "system.backup" for e in audit.list_entries(app.state.db, 1000))
