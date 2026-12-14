"""Deleting a user: server-enforced, audited with the old values, never yourself or the last Admin."""

import pytest

from cave import audit
from cave.auth.users import LastAdminError, create_user, delete_user
from tests.conftest import lan_client, sign_in


def as_admin(client, users):
    return sign_in(client, "admin", "pw-admin-1234", users.admin_totp)


def entries(db, action):
    return [e for e in audit.list_entries(db, 1000) if e["action"] == action]


def test_admin_deletes_a_user_and_it_is_audited(app, client, users):
    sam = sign_in(lan_client(app), "sam", "pw-sam-1234")
    as_admin(client, users)
    assert client.delete(f"/api/v1/users/{users.sam.id}").status_code == 204
    assert sam.get("/api/v1/me").status_code == 401
    assert all(u["username"] != "sam" for u in client.get("/api/v1/users").json())
    (e,) = entries(app.state.db, "user.delete")
    assert e["target"] == f"user:{users.sam.id}"
    assert e["old"]["username"] == "sam" and e["old"]["role"] == "household" and e["new"] is None


def test_direct_access_goes_with_the_user_and_each_loss_is_audited(app, client, users):
    db = app.state.db
    db.execute("INSERT INTO assignments (item_id, target_kind, target_id) VALUES ('section:audit','user',?)",
               (users.sam.id,))
    as_admin(client, users)
    assert client.delete(f"/api/v1/users/{users.sam.id}").status_code == 204
    assert db.execute("SELECT count(*) FROM assignments WHERE target_id=?", (users.sam.id,)).fetchone()[0] == 0
    (e,) = [x for x in entries(db, "item.assignments") if x["actor"] != "system"]
    assert e["target"] == "item:section:audit" and e["old"] == [["user", users.sam.id]] and e["new"] == []


def test_you_cannot_delete_yourself(client, users):
    as_admin(client, users)
    r = client.delete(f"/api/v1/users/{users.admin.id}")
    assert r.status_code == 409 and "own account" in r.json()["detail"]


def test_unknown_user(client, users):
    as_admin(client, users)
    assert client.delete("/api/v1/users/nope").status_code == 404


def test_only_someone_with_the_users_section_can_delete(app, users):
    op = sign_in(lan_client(app), "op", "pw-op-1234", users.op_totp)
    assert op.delete(f"/api/v1/users/{users.sam.id}").status_code == 403
    sam = sign_in(lan_client(app), "sam", "pw-sam-1234")
    assert sam.delete(f"/api/v1/users/{users.op.id}").status_code == 403


def test_the_last_enabled_admin_cannot_be_deleted(app, users):
    db = app.state.db
    with pytest.raises(LastAdminError):
        delete_user(db, "system", users.admin.id)
    spare = create_user(db, "system", "spare", "pw-spare-1234", "admin")
    delete_user(db, "system", spare.id)  # fine: another Admin remains
    assert db.execute("SELECT count(*) FROM users WHERE id=?", (users.admin.id,)).fetchone()[0] == 1


def test_audit_keeps_the_name_of_a_deleted_user(app, client, users):
    audit.record(app.state.db, f"user:{users.sam.id}", "script.run", "script:x.sh")
    as_admin(client, users)
    assert client.delete(f"/api/v1/users/{users.sam.id}").status_code == 204
    (run,) = entries(app.state.db, "script.run")
    (gone,) = entries(app.state.db, "user.delete")
    assert run["actor_name"] == "sam" and gone["target_name"] == "sam"
