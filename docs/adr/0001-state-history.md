# ADR 0001: Local device state history

Status: accepted, 2026-12-14

## Context

CAVE keeps only the current state of each device in memory. The Devices drawer cannot show what a device did earlier, and an admin cannot tell whether a light was switched an hour ago or never. The console needs a per-device History tab.

## Decision

- The core records every state *value change* (not attribute-only updates) in the existing SQLite database, in a new table `state_history(entity_id, ts, value)`. A subscriber on the event bus writes the rows in small batches, so a slow disk never delays a device update.
- Rows older than 14 days are deleted once an hour, and each device keeps at most 2,000 rows. The window is a constant in code for now, not a setting.
- `GET /api/v1/entities/{id}/history?limit=` returns the newest changes first. It needs `section:devices` and `can_control` on the entity, the same rule as `used-by`.
- Nothing leaves the host. No third-party service, no new process.

## Consequences

- One small table; the 14-day cap bounds disk use (an entity that flaps is capped by the row limit).
- Sensors that change often (power, temperature) are recorded as values; the cap makes this cheap enough for a house.
- Long-term statistics and charts are out of scope and would need their own ADR.
- Values are device states, not secrets. Attributes are not stored.
