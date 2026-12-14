"""The integration on a device and the 'used by' lookup: both are for people with the Devices section."""

from cave.state import Entity
from tests.conftest import lan_client, sign_in
from tests.test_config_api import GARAGE_AUTOMATION, put_file

DASHBOARD = """\
dashboard:
  title: Garage view
  views:
    - id: main
      title: Main
      sections:
        - title: Garage
          cards:
            - type: tile
              entity: cover.garage_door
"""


def as_admin(app, users):
    return sign_in(lan_client(app), "admin", "pw-admin-1234", users.admin_totp)


def test_admin_sees_the_integration_on_each_device(app, users, garage):
    app.state.states.register(Entity("switch.kasa_lamp", "Lamp", None, "switch", "kasa"))
    app.state.states.set("switch.kasa_lamp", "on")
    c = as_admin(app, users)
    states = {s["entity_id"]: s for s in c.get("/api/v1/states").json()}
    assert states["switch.kasa_lamp"]["integration"] == "kasa"
    assert states["cover.garage_door"]["integration"] is None
    assert c.get("/api/v1/states/switch.kasa_lamp").json()["integration"] == "kasa"


def test_household_never_sees_the_integration(app, users, garage):
    app.state.states.register(Entity("light.kids_lamp", "Kids lamp", "kids", "light", "zigbee"))
    app.state.states.set("light.kids_lamp", "on")
    sam = sign_in(lan_client(app), "sam", "pw-sam-1234")
    for s in sam.get("/api/v1/states").json():
        assert "integration" not in s


def test_dashboard_views_do_not_carry_the_integration(app, users, garage):
    put_file(app, "dashboard", "garage-view", DASHBOARD)
    app.state.config.load_all()
    c = as_admin(app, users)
    view = c.get("/api/v1/dashboards/garage-view/view").json()
    card = view["views"][0]["sections"][0]["cards"][0]
    assert "integration" not in card["entity"]


def test_used_by_lists_automations_and_dashboards(app, users, garage):
    put_file(app, "automation", "close-garage", GARAGE_AUTOMATION)
    put_file(app, "dashboard", "garage-view", DASHBOARD)
    app.state.config.load_all()
    c = as_admin(app, users)
    r = c.get("/api/v1/entities/cover.garage_door/used-by")
    assert r.status_code == 200
    assert r.json() == [
        {"kind": "automation", "id": "close-garage", "name": "Close garage at night"},
        {"kind": "dashboard", "id": "garage-view", "name": "Garage view"},
    ]


def test_used_by_is_empty_for_an_unused_device(app, users, garage):
    c = as_admin(app, users)
    assert c.get("/api/v1/entities/light.kids_room/used-by").json() == []


def test_used_by_needs_the_devices_section_and_control(app, users, garage):
    put_file(app, "automation", "close-garage", GARAGE_AUTOMATION)
    app.state.config.load_all()
    sam = sign_in(lan_client(app), "sam", "pw-sam-1234")
    assert sam.get("/api/v1/entities/cover.garage_door/used-by").status_code == 403
    op = sign_in(lan_client(app), "op", "pw-op-1234", users.op_totp)  # has Devices, can't control the garage
    assert op.get("/api/v1/entities/cover.garage_door/used-by").status_code == 403


def test_used_by_unknown_device(app, users):
    assert as_admin(app, users).get("/api/v1/entities/light.nope/used-by").status_code == 404


def test_used_by_only_lists_what_the_caller_may_manage(app, users, garage, monkeypatch):
    """Someone with Devices but not Automations learns nothing about automations."""
    from cave.api import entities

    put_file(app, "automation", "close-garage", GARAGE_AUTOMATION)
    put_file(app, "dashboard", "garage-view", DASHBOARD)
    app.state.config.load_all()
    real = entities.may_manage
    monkeypatch.setattr(entities, "may_manage", lambda req, p, section: section != "section:automations" and real(req, p, section))
    r = as_admin(app, users).get("/api/v1/entities/cover.garage_door/used-by")
    assert [x["kind"] for x in r.json()] == ["dashboard"]
