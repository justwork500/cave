"""The server's local time follows TZ, and says so; without TZ it is UTC."""

from datetime import timedelta

from cave import clock
from tests.conftest import sign_in


def test_follows_tz(monkeypatch):
    monkeypatch.setenv("TZ", "America/Los_Angeles")
    assert clock.zone_name() == "America/Los_Angeles"
    assert clock.local_now().utcoffset() in (timedelta(hours=-8), timedelta(hours=-7))


def test_unset_or_unknown_is_utc(monkeypatch):
    monkeypatch.delenv("TZ", raising=False)
    assert clock.zone_name() == "UTC" and clock.local_now().utcoffset() == timedelta(0)
    monkeypatch.setenv("TZ", "Mars/Olympus")
    assert clock.zone_name() == "UTC"


def test_anyone_signed_in_can_read_the_zone(app, client, users, monkeypatch):
    monkeypatch.setenv("TZ", "Europe/Berlin")
    sam = sign_in(client, "sam", "pw-sam-1234")
    got = sam.get("/api/v1/system/time").json()
    assert got["timezone"] == "Europe/Berlin" and got["now"] and got["utc_offset"] in ("+0100", "+0200")
