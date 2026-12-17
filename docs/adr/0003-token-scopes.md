# ADR 0003: Limit what an API token may do

Status: accepted

## Context
An API token acts as its owner with everything the owner can do. A script that only reads a temperature, or only turns lights on, should not hold more power than that.

## Decision
- Each token has a `scope` (migration 0015): `read`, `control` or `full`. Existing tokens and tokens created without a scope are `full`, so nothing already issued changes.
- `read` may only make GET, HEAD and OPTIONS requests. `control` may also send a device command (`POST /entities/{id}/commands/{command}`) and run an automation, routine or script (`POST /{automations|sequences|scripts}/{id}/run`). `full` has no extra limit.
- A `read` or `control` token may never fetch `/system/backup`, which holds password hashes.
- The scope is checked in the request dependencies (`current_principal`, `current_user`) in `cave.auth.tokens.allows`. It only narrows: the owner's access decision (`cave.access.evaluate`, `can_control`) still applies to every request, so a scope can never grant more than the owner has.
- The scope is shown in the token list and written to the audit log when a token is created.

## Consequences
- Scopes are fixed at creation. To change one, create a new token and revoke the old one.
- The check is by method and path, so a new write route is blocked for scoped tokens by default; a new route that should be allowed to `control` needs adding to the allow-list.
