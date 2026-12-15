"""One line for the automation list: what starts it, and when it will next run on its own."""

from datetime import datetime, timedelta

from cave.config.models import (
    Automation,
    NumericStateTrigger,
    StartupTrigger,
    StateTrigger,
    TimePatternTrigger,
    TimeTrigger,
)


def next_time(a: Automation, now: datetime) -> datetime | None:
    """The soonest time trigger after now, in now's zone. Other triggers have no clock time, and conditions
    can still stop a run, so this is when it will be tried, not a promise that it will act."""
    if not a.enabled:
        return None
    soonest: datetime | None = None
    for t in a.triggers:
        if isinstance(t, TimeTrigger):
            day = now.replace(hour=t.at.hour, minute=t.at.minute, second=t.at.second, microsecond=0)
            at = day if day > now else day + timedelta(days=1)
            soonest = at if soonest is None or at < soonest else soonest
    return soonest


def when_text(a: Automation) -> str:
    parts: list[str] = []
    for t in a.triggers:
        if isinstance(t, TimeTrigger):
            parts.append(f"Every day at {t.at.strftime('%H:%M')}")
        elif isinstance(t, TimePatternTrigger):
            parts.append("On a repeating schedule")
        elif isinstance(t, StateTrigger):
            parts.append("When a device changes")
        elif isinstance(t, NumericStateTrigger):
            parts.append("When a reading crosses a value")
        elif isinstance(t, StartupTrigger):
            parts.append("When CAVE starts")
    return "; ".join(dict.fromkeys(parts))
