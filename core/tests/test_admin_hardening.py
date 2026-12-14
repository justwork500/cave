"""Administration review fixes: who may hand out the Admin role, role changes, group deletion, expiry, password reset."""

from datetime import UTC, datetime, timedelta

from cave.__main__ import main
from cave.auth.users import check_password, create_user, reset_password
from tests.conftest import lan_client, sign_in


def as_admin(client, users):
    return sign_in(client, "admin", "pw-admin-1234", users.admin_totp)


def users_manager(app, client, users):
    """An operator who has been given the Users section (a delegated user manager), signed in on its own client."""
    as_admin(client, users)
    r = client.put("/api/v1/items/section:users/assignments", json=[{"kind": "user", "id": users.op.id}])
    assert r.status_code == 200
    return sign_in(lan_client(app), "op", "pw-op-1234", users.op_totp)


def test_user_manager_cannot_create_an_admin(app, client, users):
    mgr = users_manager(app, client, users)
    r = mgr.post("/api/v1/users", json={"username": "evil", "password": "pw-evil-123456", "role": "admin"})
    assert r.status_code == 403
    ok = mgr.post("/api/v1/users", json={"username": "kid", "password": "pw-kid-123456", "role": "guest"})
    assert ok.status_code == 201  # managing ordinary users still works


def test_user_manager_cannot_promote_themselves_or_touch_an_admin(app, client, users):
    mgr = users_manager(app, client, users)
    assert mgr.patch(f"/api/v1/users/{users.op.id}", json={"role": "admin"}).status_code == 403
    assert mgr.patch(f"/api/v1/users/{users.sam.id}", json={"role": "admin"}).status_code == 403
    assert mgr.patch(f"/api/v1/users/{users.admin.id}", json={"enabled": False}).status_code == 403
    assert mgr.patch(f"/api/v1/users/{users.admin.id}", json={"display_name": "x"}).status_code == 403
    assert mgr.patch(f"/api/v1/users/{users.sam.id}", json={"display_name": "Sam J"}).status_code == 200


def test_admin_can_still_create_and_change_admins(client, users):
    as_admin(client, users)
    r = client.post("/api/v1/users", json={"username": "admin2", "password": "pw-admin2-1234", "role": "admin"})
    assert r.status_code == 201


def test_new_users_need_the_same_password_length_as_setup(client, users):
    as_admin(client, users)
    r = client.post("/api/v1/users", json={"username": "kid", "password": "eleven-char", "role": "guest"})
    assert r.status_code == 422
    r = client.post("/api/v1/users", json={"username": "kid", "password": "twelve-chars", "role": "guest"})
    assert r.status_code == 201


def test_changing_a_role_signs_the_user_out(app, client, users):
    sam = sign_in(lan_client(app), "sam", "pw-sam-1234")
    assert sam.get("/api/v1/me").status_code == 200
    as_admin(client, users)
    assert client.patch(f"/api/v1/users/{users.sam.id}", json={"role": "operator"}).status_code == 200
    assert sam.get("/api/v1/me").status_code == 401  # signs in again, and is asked for the second factor then
    r = lan_client(app).post("/api/v1/auth/login", json={"username": "sam", "password": "pw-sam-1234"})
    assert r.json() == {"mfa_required": True, "mfa_setup": True}


def test_an_expiry_can_be_cleared(client, users):
    as_admin(client, users)
    url = f"/api/v1/users/{users.sam.id}"
    soon = (datetime.now(UTC) + timedelta(days=3)).isoformat()
    assert client.patch(url, json={"expires_at": soon}).json()["expires_at"] is not None
    assert client.patch(url, json={"display_name": "Sam"}).json()["expires_at"] is not None  # untouched when omitted
    assert client.patch(url, json={"expires_at": None}).json()["expires_at"] is None


def test_deleting_a_group_audits_the_access_it_took_away(client, users):
    as_admin(client, users)
    group = client.post("/api/v1/groups", json={"name": "kids"}).json()["id"]
    client.put("/api/v1/items/dashboard:home/assignments", json=[{"kind": "group", "id": group}])
    assert client.delete(f"/api/v1/groups/{group}").status_code == 204
    entries = client.get("/api/v1/audit").json()
    lost = [e for e in entries if e["action"] == "item.assignments" and e["new"] == [] and e["old"] == [["group", group]]]
    assert lost and lost[0]["target"] == "item:dashboard:home"


def test_reset_password_signs_out_clears_lockout_and_never_logs_it(app, users):
    db = app.state.db
    for _ in range(5):
        client = lan_client(app)
        client.post("/api/v1/auth/login", json={"username": "sam", "password": "wrong-password"})
    locked = lan_client(app).post("/api/v1/auth/login", json={"username": "sam", "password": "pw-sam-1234"})
    assert locked.status_code == 401  # locked out, even with the right password
    reset_password(db, "cli", "sam", "brand-new-password-1")
    assert check_password(db, "sam", "brand-new-password-1", "127.0.0.1", datetime.now(UTC)).username == "sam"
    entry = db.execute("SELECT actor, action, old, new FROM audit WHERE action='user.password_reset'").fetchone()
    assert entry["actor"] == "cli" and "brand-new" not in f"{entry['old']}{entry['new']}"


def test_reset_password_command(tmp_path, monkeypatch, capsys):
    from cave.db import Database

    db = Database.open(tmp_path / "cave.db")
    create_user(db, "system", "owner", "old-password-123", "admin")
    db.close()
    answers = iter(["a-new-password-9", "a-new-password-9"])
    monkeypatch.setattr("getpass.getpass", lambda prompt="": next(answers))
    try:
        main(["reset-password", "owner", "--data", str(tmp_path)])
    except SystemExit as e:
        assert e.code == 0
    out = capsys.readouterr().out
    assert "Password changed for owner" in out and "a-new-password-9" not in out
    db = Database.open(tmp_path / "cave.db")
    assert check_password(db, "owner", "a-new-password-9", "127.0.0.1", datetime.now(UTC)).username == "owner"
    db.close()


def test_reset_password_command_rejects_a_short_password_and_an_unknown_user(tmp_path, monkeypatch, capsys):
    from cave.db import Database

    db = Database.open(tmp_path / "cave.db")
    create_user(db, "system", "owner", "old-password-123", "admin")
    db.close()
    answers = iter(["short", "short"])
    monkeypatch.setattr("getpass.getpass", lambda prompt="": next(answers))
    for name, code in (("owner", 1), ("nobody", 1)):
        try:
            main(["reset-password", name, "--data", str(tmp_path)])
        except SystemExit as e:
            assert e.code == code
    db = Database.open(tmp_path / "cave.db")
    assert check_password(db, "owner", "old-password-123", "127.0.0.1", datetime.now(UTC)).username == "owner"
    db.close()


def test_api_description_is_not_public(client):
    for path in ("/docs", "/redoc", "/openapi.json"):  # the console's own page may answer; the API description may not
        r = client.get(path)
        assert "swagger" not in r.text.lower() and "openapi" not in r.text.lower()
        assert "application/json" not in r.headers.get("content-type", "")


def test_every_response_carries_hsts_and_no_framing(client):
    for path in ("/api/v1/health", "/api/v1/me", "/"):
        h = client.get(path).headers
        assert h["strict-transport-security"].startswith("max-age=")
        assert h["x-frame-options"] == "DENY"
        assert h["x-content-type-options"] == "nosniff"


def test_assignments_must_name_something_that_exists(client, users):
    as_admin(client, users)
    url = "/api/v1/items/dashboard:home/assignments"
    for bad in ({"kind": "user", "id": "0" * 32}, {"kind": "group", "id": "nope"}, {"kind": "role", "id": "boss"},
                {"kind": "screen", "id": "nope"}):
        assert client.put(url, json=[bad]).status_code == 422
    good = [{"kind": "user", "id": users.sam.id}, {"kind": "role", "id": "household"}]
    assert client.put(url, json=good).status_code == 200


def test_audit_entries_carry_readable_names(client, users):
    as_admin(client, users)
    client.patch(f"/api/v1/users/{users.sam.id}", json={"display_name": "Sam J"})
    entry = next(e for e in client.get("/api/v1/audit").json() if e["action"] == "user.update")
    assert entry["actor"] == f"user:{users.admin.id}" and entry["actor_name"] == "admin"
    assert entry["target"] == f"user:{users.sam.id}" and entry["target_name"] == "sam"
    item = next(e for e in client.get("/api/v1/audit").json() if e["action"] == "user.create")
    assert item["actor_name"] is None  # "system" has no account


# ---- round two: code reuse, lockout, drafts, forgotten access settings ----

def test_an_authenticator_code_works_once(app, users):
    from cave.auth.users import verify_second_factor

    db, at = app.state.db, datetime.now(UTC) + timedelta(hours=2)
    code = users.admin_totp.at(at)
    assert verify_second_factor(db, users.admin.id, code, at)
    assert not verify_second_factor(db, users.admin.id, code, at)  # the same code, even inside its window
    assert not verify_second_factor(db, users.admin.id, users.admin_totp.at(at - timedelta(seconds=30)), at)  # older
    assert verify_second_factor(db, users.admin.id, users.admin_totp.at(at + timedelta(seconds=30)), at)  # newer


def test_a_stranger_cannot_lock_the_owner_out_from_another_address(app, users):
    stranger = lan_client(app, "192.168.1.66")
    for _ in range(7):
        stranger.post("/api/v1/auth/login", json={"username": "sam", "password": "wrong"})
    again = stranger.post("/api/v1/auth/login", json={"username": "sam", "password": "pw-sam-1234"})
    assert again.status_code == 401 and "Too many" in again.json()["detail"]  # the stranger is stopped
    sam = lan_client(app, "192.168.1.5").post("/api/v1/auth/login", json={"username": "sam", "password": "pw-sam-1234"})
    assert sam.status_code == 200  # sam, at home, is not


def test_guessing_from_many_addresses_still_locks_the_account(app, users):
    for n in range(25):
        lan_client(app, f"192.168.1.{100 + n}").post("/api/v1/auth/login", json={"username": "sam", "password": "x"})
    sam = lan_client(app, "192.168.1.5").post("/api/v1/auth/login", json={"username": "sam", "password": "pw-sam-1234"})
    assert sam.status_code == 401 and "Too many" in sam.json()["detail"]


def test_one_address_trying_many_accounts_is_stopped(app, users):
    c = lan_client(app, "192.168.1.77")
    for n in range(25):
        c.post("/api/v1/auth/login", json={"username": f"user{n}", "password": "x"})
    r = c.post("/api/v1/auth/login", json={"username": "sam", "password": "pw-sam-1234"})
    assert r.status_code == 401 and "Too many" in r.json()["detail"]


DRAFT_AUTOMATION = """\
automation:
  id: kids-off
  name: Draft
  triggers:
    - type: startup
  actions:
    - type: notify
      message: hello
"""


def test_a_draft_may_reuse_the_id_of_something_you_cannot_use(app, users):
    from tests.test_config_api import KIDS_AUTOMATION, put_file

    put_file(app, "automation", "kids-off", KIDS_AUTOMATION)
    app.state.config.load_all()
    op = sign_in(lan_client(app), "op", "pw-op-1234", users.op_totp)
    saved = op.post("/api/v1/test-center/run", json={"kind": "automation", "id": "kids-off"})
    assert saved.status_code == 403  # the saved one is still off limits
    draft = op.post("/api/v1/test-center/run", json={"kind": "automation", "id": "kids-off",
                                                     "yaml": DRAFT_AUTOMATION})
    assert draft.status_code == 200


def test_deleting_content_forgets_its_access_settings(client, users):
    from tests.test_config_api import KIDS_AUTOMATION

    as_admin(client, users)
    url = "/api/v1/automations/kids-off"
    assert client.put(url + "?create=true", json={"yaml": KIDS_AUTOMATION}).status_code == 200
    client.patch("/api/v1/items/automation:kids-off", json={"status": "disabled", "network": "local"})
    client.put("/api/v1/items/automation:kids-off/assignments", json=[{"kind": "role", "id": "guest"}])
    assert client.delete(url).status_code == 204
    gone = next(e for e in client.get("/api/v1/audit").json() if e["action"] == "item.delete")
    assert gone["target"] == "item:automation:kids-off"
    assert gone["old"]["status"] == "disabled" and gone["old"]["assignments"] == [["role", "guest"]]
    assert client.put(url + "?create=true", json={"yaml": KIDS_AUTOMATION}).status_code == 200  # same name again
    item = next(i for i in client.get("/api/v1/items").json() if i["id"] == "automation:kids-off")
    assert item["status"] == "enabled" and item["network"] == "anywhere"
    assert client.get("/api/v1/items/automation:kids-off/assignments").json() == []


def test_forgetting_an_item_whose_file_is_gone(app, client, users):
    from tests.test_config_api import KIDS_AUTOMATION, put_file

    as_admin(client, users)
    put_file(app, "automation", "kids-off", KIDS_AUTOMATION)
    app.state.config.load_all()
    assert client.delete("/api/v1/items/automation:kids-off").status_code == 409  # it still exists
    (app.state.settings.config_dir / "automations" / "kids-off.yaml").unlink()
    app.state.config.load_all()
    assert client.delete("/api/v1/items/automation:kids-off").status_code == 204
    assert client.delete("/api/v1/items/automation:kids-off").status_code == 404
    assert client.delete("/api/v1/items/section:users").status_code == 409  # built-ins stay


def test_creating_a_script_never_replaces_one(client, users):
    as_admin(client, users)
    text = "# cave:\n#   name: Hello\nprint('{}')\n"
    assert client.put("/api/v1/scripts/hello.py?create=true", json={"text": text}).status_code == 200
    again = client.put("/api/v1/scripts/hello.py?create=true", json={"text": text.replace("Hello", "Other")})
    assert again.status_code == 409
    assert client.get("/api/v1/scripts/hello.py").json()["name"] == "Hello"  # untouched
    assert client.put("/api/v1/scripts/hello.py", json={"text": text.replace("Hello", "Renamed")}).status_code == 200
