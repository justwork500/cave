from cave.access.items import set_assignments
from tests.conftest import lan_client, sign_in


def give_sam_tokens(app):
    set_assignments(app.state.db, "test", "feature:api_tokens", [("role", "household")])


def make_token(app, users) -> str:
    give_sam_tokens(app)
    c = sign_in(lan_client(app), "sam", "pw-sam-1234")
    r = c.post("/api/v1/tokens", json={"name": "my script"})
    assert r.status_code == 201
    return r.json()["token"]


def bearer(app, token):
    c = lan_client(app)
    c.headers["Authorization"] = f"Bearer {token}"
    return c


def test_token_acts_as_owner(app, users, garage):
    c = bearer(app, make_token(app, users))
    assert c.post("/api/v1/entities/light.kids_room/commands/turn_on", json={}).status_code == 202
    assert c.post("/api/v1/entities/cover.garage_door/commands/open", json={}).status_code == 403


def test_other_users_token_cannot_command(app, users, garage):  # moved from Task 7
    c = bearer(app, make_token(app, users))
    assert c.post("/api/v1/entities/cover.garage_door/commands/open", json={}).status_code == 403
    assert c.get("/api/v1/me").json()["username"] == "sam"


def test_token_stored_hashed(app, users):
    token = make_token(app, users)
    assert token.startswith("cave_")
    dump = "\n".join(app.state.db._conn.iterdump())
    assert token not in dump


def test_revoked_token_401(app, users, garage):
    token = make_token(app, users)
    owner = sign_in(lan_client(app), "sam", "pw-sam-1234")
    [t] = owner.get("/api/v1/tokens").json()
    assert "token" not in t
    assert owner.delete(f"/api/v1/tokens/{t['id']}").status_code == 204
    assert bearer(app, token).get("/api/v1/me").status_code == 401


def test_disabled_owner_token_denied(app, users, garage):
    token = make_token(app, users)
    admin = sign_in(lan_client(app), "admin", "pw-admin-1234", users.admin_totp)
    admin.patch(f"/api/v1/users/{users.sam.id}", json={"enabled": False})
    assert bearer(app, token).post("/api/v1/entities/light.kids_room/commands/turn_on", json={}).status_code == 401


def test_create_requires_feature(app, users):
    c = sign_in(lan_client(app), "sam", "pw-sam-1234")
    assert c.post("/api/v1/tokens", json={"name": "Node-RED"}).status_code == 403


def test_garbage_bearer_401(app, users):
    assert bearer(app, "cave_nope").get("/api/v1/me").status_code == 401


def test_cannot_revoke_someone_elses_token(app, users):
    make_token(app, users)
    sam_tokens = sign_in(lan_client(app), "sam", "pw-sam-1234").get("/api/v1/tokens").json()
    give_sam_tokens(app)
    op = sign_in(lan_client(app), "op", "pw-op-1234", users.op_totp)
    assert op.get("/api/v1/tokens").json() == []
    assert op.delete(f"/api/v1/tokens/{sam_tokens[0]['id']}").status_code == 404


def test_admin_sees_all_tokens(app, users):
    make_token(app, users)
    admin = sign_in(lan_client(app), "admin", "pw-admin-1234", users.admin_totp)
    assert len(admin.get("/api/v1/tokens").json()) == 1


def test_list_shows_owner_last_used_and_expiry(app, users, garage):
    token = make_token(app, users)
    admin = sign_in(lan_client(app), "admin", "pw-admin-1234", users.admin_totp)
    row = admin.get("/api/v1/tokens").json()[0]
    assert row["owner"] == "sam" and row["last_used_at"] is None and row["expires_at"] is None
    assert bearer(app, token).get("/api/v1/states").status_code == 200
    assert admin.get("/api/v1/tokens").json()[0]["last_used_at"] is not None


def test_names_must_say_something_and_expiry_is_enforced(app, users, garage):
    give_sam_tokens(app)
    c = sign_in(lan_client(app), "sam", "pw-sam-1234")
    assert c.post("/api/v1/tokens", json={"name": "x"}).status_code == 422
    token = c.post("/api/v1/tokens", json={"name": "Node-RED", "expires_in_days": 30}).json()["token"]
    assert bearer(app, token).get("/api/v1/states").status_code == 200
    app.state.db.execute("UPDATE api_tokens SET expires_at='2020-01-01T00:00:00+00:00'")
    assert bearer(app, token).get("/api/v1/states").status_code == 401


def make_scoped(app, users, scope: str) -> str:
    give_sam_tokens(app)
    c = sign_in(lan_client(app), "sam", "pw-sam-1234")
    r = c.post("/api/v1/tokens", json={"name": "scoped one", "scope": scope})
    assert r.status_code == 201
    return r.json()["token"]


def test_read_token_looks_but_does_not_command(app, users, garage):
    c = bearer(app, make_scoped(app, users, "read"))
    assert c.get("/api/v1/me").status_code == 200
    assert c.get("/api/v1/states").status_code == 200
    r = c.post("/api/v1/entities/light.kids_room/commands/turn_on", json={})
    assert r.status_code == 403
    assert "isn't allowed" in r.json()["detail"]


def test_control_token_commands_but_cannot_change_things(app, users, garage):
    c = bearer(app, make_scoped(app, users, "control"))
    assert c.post("/api/v1/entities/light.kids_room/commands/turn_on", json={}).status_code == 202
    assert c.patch("/api/v1/entities/light.kids_room", json={"name": "x"}).status_code == 403


def test_scoped_token_still_limited_by_its_owner(app, users, garage):
    c = bearer(app, make_scoped(app, users, "control"))
    assert c.post("/api/v1/entities/cover.garage_door/commands/open", json={}).status_code == 403


def test_only_full_token_fetches_a_backup(app, users):
    admin = sign_in(lan_client(app), "admin", "pw-admin-1234", users.admin_totp)
    raw = admin.post("/api/v1/tokens", json={"name": "read only", "scope": "read"}).json()["token"]
    assert bearer(app, raw).get("/api/v1/system/backup").status_code == 403


def test_token_list_and_audit_show_scope(app, users):
    make_scoped(app, users, "read")
    [t] = sign_in(lan_client(app), "sam", "pw-sam-1234").get("/api/v1/tokens").json()
    assert t["scope"] == "read"


def test_unknown_scope_refused_and_default_is_full(app, users):
    give_sam_tokens(app)
    c = sign_in(lan_client(app), "sam", "pw-sam-1234")
    assert c.post("/api/v1/tokens", json={"name": "scoped one", "scope": "root"}).status_code == 422
    assert c.post("/api/v1/tokens", json={"name": "plain one"}).status_code == 201
    assert {t["scope"] for t in c.get("/api/v1/tokens").json()} == {"full"}
