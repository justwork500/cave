-- Device state value changes, newest 14 days / 2000 per device (docs/adr/0001-state-history.md). Values only, no attributes.
CREATE TABLE state_history (
    entity_id TEXT NOT NULL,
    ts TEXT NOT NULL,
    value TEXT NOT NULL
);
CREATE INDEX state_history_entity ON state_history (entity_id, ts)
