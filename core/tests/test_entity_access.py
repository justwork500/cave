"""'Who can control this device?': the items that grant it, and a preview as a chosen person or tablet."""

from cave.auth import screens
from tests.conftest import T0, lan_client, sign_in


def as_admin(app, users):
    return sign_in(lan_client(app), "admin", "pw-admin-1234", users.admin_totp)


def garage_tablet(app, status="approved"):
    screens.create(app.state.db, "test", "Garage tablet", T0, screen_id="garage")
    app.state.db.execute("UPDATE screens SET status=? WHERE id='garage'", (status,))


def get(c, entity, **params):
    return c.get(f"/api/v1/entities/{entity}/access", params=params)


def test_lists_the_items_that_grant_control_and_who_is_assigned(app, users, garage):
    garage_tablet(app)
    r = get(as_admin(app, users), "cover.garage_door")
    assert r.status_code == 200
    body = r.json()
    assert body["preview"] is None
    [item] = body["items"]
    assert item["id"] == "dashboard:garage" and item["name"] == "Garage Door Control"
    assert item["kind"] == "dashboard" and item["network"] == "local" and item["status"] == "enabled"
    assert item["assigned"] == [{"kind": "screen", "id": "garage", "name": "Garage tablet"}]


def test_names_users_and_groups(app, users, garage):
    [item] = get(as_admin(app, users), "light.kids_room").json()["items"]
    assert item["assigned"] == [{"kind": "group", "id": "kids", "name": "Kids"}]


def test_a_device_in_no_item_lists_nothing(app, users, garage):
    from cave.state import Entity

    app.state.states.register(Entity("switch.spare", "Spare", None, "switch"))
    assert get(as_admin(app, users), "switch.spare").json()["items"] == []


def test_preview_as_a_person_who_can_control_it(app, users, garage):
    p = get(as_admin(app, users), "light.kids_room", **{"as": f"user:{users.sam.id}"}).json()["preview"]
    assert p["who"] == "sam" and p["can_control"] is True and p["via"] == ["dashboard:kids"] and p["blocked"] == []


def test_preview_as_a_person_who_cannot(app, users, garage):
    p = get(as_admin(app, users), "cover.garage_door", **{"as": f"user:{users.sam.id}"}).json()["preview"]
    assert p["can_control"] is False and p["via"] == []
    assert p["blocked"] == [{"id": "dashboard:garage", "name": "Garage Door Control",
                             "reason": "They aren't assigned to it."}]


def test_preview_as_a_tablet_at_home_and_away(app, users, garage):
    garage_tablet(app)
    c = as_admin(app, users)
    home = get(c, "cover.garage_door", **{"as": "screen:garage", "where": "home"}).json()["preview"]
    assert home["can_control"] is True and home["via"] == ["dashboard:garage"] and home["who"] == "Garage tablet"
    away = get(c, "cover.garage_door", **{"as": "screen:garage", "where": "away"}).json()["preview"]
    assert away["can_control"] is False
    assert away["blocked"][0]["reason"] == "It only works on the home network."


def test_preview_as_an_unapproved_tablet_cannot(app, users, garage):
    garage_tablet(app, "pending")
    p = get(as_admin(app, users), "cover.garage_door", **{"as": "screen:garage"}).json()["preview"]
    assert p["can_control"] is False


def test_preview_as_an_admin_can_control_everything(app, users, garage):
    p = get(as_admin(app, users), "cover.garage_door", **{"as": f"user:{users.admin.id}"}).json()["preview"]
    assert p["can_control"] is True


def test_a_turned_off_item_is_explained(app, users, garage):
    app.state.db.execute("UPDATE items SET status='disabled' WHERE id='dashboard:kids'")
    p = get(as_admin(app, users), "light.kids_room", **{"as": f"user:{users.sam.id}"}).json()["preview"]
    assert p["can_control"] is False and p["blocked"][0]["reason"] == "It's turned off."


def test_bad_requests(app, users, garage):
    c = as_admin(app, users)
    assert get(c, "light.nope").status_code == 404
    assert get(c, "light.kids_room", **{"as": "nobody"}).status_code == 422
    assert get(c, "light.kids_room", **{"as": "robot:1"}).status_code == 422
    assert get(c, "light.kids_room", **{"as": "user:missing"}).status_code == 404
    assert get(c, "light.kids_room", **{"as": "screen:missing"}).status_code == 404
    assert get(c, "light.kids_room", **{"as": f"user:{users.sam.id}", "where": "mars"}).status_code == 422


def test_needs_both_the_devices_and_users_sections(app, users, garage):
    sam = sign_in(lan_client(app), "sam", "pw-sam-1234")
    assert get(sam, "light.kids_room").status_code == 403
    op = sign_in(lan_client(app), "op", "pw-op-1234", users.op_totp)  # has Devices, not Users and permissions
    assert get(op, "light.kids_room").status_code == 403
    assert get(op, "light.kids_room", **{"as": f"user:{users.sam.id}"}).status_code == 403


def person(c, user, **params):
    return c.get(f"/api/v1/users/{user}/access", params=params)


def test_person_access_lists_what_they_can_use_and_why_not(app, users, garage):
    r = person(as_admin(app, users), users.sam.id)
    assert r.status_code == 200
    body = r.json()
    by_id = {i["id"]: i for i in body["items"]}
    assert body["who"] == "sam"
    assert by_id["dashboard:kids"]["allowed"] is True
    assert by_id["dashboard:garage"]["allowed"] is False
    assert by_id["dashboard:garage"]["reason"] == "They aren't assigned to it."
    assert body["devices"]["controllable"] < body["devices"]["total"]


def test_person_access_away_shows_the_home_network_rule(app, users, garage):
    app.state.db.execute("UPDATE items SET network='local' WHERE id='dashboard:kids'")
    by_id = {i["id"]: i for i in person(as_admin(app, users), users.sam.id, where="away").json()["items"]}
    assert by_id["dashboard:kids"]["allowed"] is False
    assert by_id["dashboard:kids"]["reason"] == "It only works on the home network."


def test_person_access_admin_can_use_everything_enabled(app, users, garage):
    body = person(as_admin(app, users), users.admin.id).json()
    assert all(i["allowed"] for i in body["items"] if i["id"] != "x")
    assert body["devices"]["controllable"] == body["devices"]["total"]


def test_person_access_needs_the_people_section(app, users, garage):
    c = sign_in(lan_client(app), "sam", "pw-sam-1234")
    assert person(c, users.admin.id).status_code == 403


def test_person_access_unknown_person_404(app, users, garage):
    assert person(as_admin(app, users), "nobody").status_code == 404
