"""The server's local time. Time triggers, "between" conditions and templates all read it.

It follows the TZ setting (an IANA name such as America/Los_Angeles), which deploy/install.sh writes to .env from the
host. Without it a container runs on UTC, and "at 16:00" would fire at 16:00 UTC. The zone data ships with the
`tzdata` package, so it doesn't depend on what the container image has installed.
"""

import os
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def zone_name() -> str:
    """The configured zone's name, or "UTC" when TZ is unset or not a zone this server knows."""
    name = os.environ.get("TZ", "").strip().lstrip(":")
    if not name:
        return "UTC"
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError, OSError):
        return "UTC"
    return name


def local_now() -> datetime:
    """Now, in the server's time zone, with the zone attached."""
    return datetime.now(ZoneInfo(zone_name()))
