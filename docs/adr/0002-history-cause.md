# ADR 0002: Record what caused a state change

Status: accepted

## Context
ADR 0001 keeps 14 days of state history per device (`state_history`). Administrators cannot tell whether a change came from a person, an API token, a wall tablet, an automation, or the device itself.

## Decision
- Add a nullable `cause` column to `state_history` (migration 0014), holding `kind:id` such as `user:3`, `token:7`, `screen:2`, `automation:night-lamps`.
- `StateMachine.command` remembers the source of the last command per entity for 30 seconds. The history recorder tags a change with that source if it falls inside the window; otherwise `cause` stays empty (device or unknown).
- `GET /entities/{id}/history` resolves `cause` to a readable `cause_name`. Names are looked up at read time, so renames show up and deleted sources fall back to a generic label.
- `GET /entities/{id}/details` (devices section and control rights required) returns the address, hardware id and model from the integration tables.

## Consequences
- No change to retention or access rules; the cause is shown only to people who can already read history.
- Changes made at the device itself within 30 seconds of a command may be attributed to that command. This is an accepted approximation.
