# CAVE admin center: console redesign

Dec 13, 2026 · Status: direction chosen by the owner, Dec 13, 2026; details below await review

Builds on the [Phase 1 design](2026-10-25-cave-phase1-design.md), which still holds where this document says nothing. Access control, the audit log and the config-as-code model do not change.

## Intent and the why

The console works, but one shell serves two audiences. Household members and administrators share the same sidebar, an administrator sees thirteen pages in one column, and the device table shows only name, room, state and an edit button. This redesign gives administrators an **admin center** built for lists and bulk work, and gives household members a separate, simple **Home** app.

## Decided in conversation

- The owner chose the "Admin center" direction from four proposals: a top bar with global search and areas, a sub-menu per area, dense tables, bulk actions and a right-hand detail drawer.
- Household members get a separate Home app, with no admin chrome.

## Goals, non-goals

**Goals**

- Administrators can find, inspect, change and bulk-change devices, automations, people and access without leaving the list.
- Entity IDs, integration and last-seen appear in admin tables only. Household views stay plain-language.
- A person with no console section never loads admin code (already true; stays true).
- Every existing capability stays reachable, and every URL under `/admin` keeps working or redirects.

**Non-goals**

- No change to the access model, the audit log, or `cave.access.evaluate`.
- No new technology: React 19, Fluent UI v9, TanStack Query, Vite stay.
- No live event board and no service-health API (deferred to Phase 2).
- No visual-builder work beyond keeping the dashboard editor reachable.

## The shell

### Admin center (`/admin/...`)

- **Top bar:** CAVE mark, six areas, global search (Ctrl K), an **Admin | Home** switch, the bell, the account menu. On narrow screens the areas move into a drawer.
- **Areas and sub-menus.** An area shows only if the person has a console section in it; the sub-menu lists only pages they can open.

| Area | Sub-menu | Section needed |
|---|---|---|
| Overview | Overview | any |
| Devices | All devices, Rooms, Add device, Add integration, saved views | `section:devices` |
| Dashboards | All dashboards | `section:dashboards` |
| Automations | Automations, Routines, Scripts, Test Center | `section:automations`, `section:scripts` |
| Access | People, Groups, Wall tablets, Who can use what, API tokens | `section:users` |
| System | Network and certificate, Audit log, Sign-in log, Configuration errors | `section:system`, `section:audit`, `section:signin_log` |

- Scripts and the Test Center are shown under Automations because that is where people look for them. Their routes and sections do not change.
- The mockup showed five areas; Dashboards is its own area here so no sub-menu mixes household content with admin tools.

### Home app (`/`, `/d/:slug`)

- Top bar only: mark, dashboard picker, room chips, account menu, and **Manage** when the person has any console section.
- No sidebar. Wall tablets get the same app with the account menu hidden and larger touch targets.
- Everything on these pages stays server-filtered; restricted items keep the locked treatment.

## Lists

One list component serves every admin list. It extends today's `DataTable`:

- Row selection with a bulk bar (count, actions, clear).
- Column picker; the choice is remembered per person in the browser.
- Saved views: a named filter, search and column set, remembered per person in the browser. Views are conveniences, not access settings, so they are not stored in the database or audited.
- Sort, search and filter pills as today; 50 rows a page.
- Keyboard: arrow keys move between rows, Space selects, Enter opens the drawer.

### Devices columns

Name, entity ID (monospace), integration, room, state, last seen, who can use it. Household views never show the entity ID or integration.

## Detail drawer

Opens from a row without leaving the list. Tabs:

- **Details:** name, room, integration, type, state, last change. Edit and Save here.
- **Access:** read-only. Devices are not access items: control of a device comes only through the dashboards and actions that hold it. The tab lists those items with their status, network condition and who they are assigned to, and a "check what this person or tablet can do" control asks the server whether a chosen person or tablet could control the device, through which items, and why not. The answer comes from `cave.access.evaluate` and `can_control`, never from the console. Changing who has access stays on the Who can use what page. (Amended in Stage 5; the first draft had editable device access, which the model does not have.)
- **Used by:** automations, routines and dashboards that reference the device (server-computed from `config/refs.py`).
- **History:** recent state changes and audit entries for the device. Scheduled after the other tabs; it ships only when the core can return it cheaply.

The drawer pattern is reused for People, Wall tablets and Automations in later stages.

## Bulk actions

On the Devices list: **Move to room** (including "No room"). Change access and Disable do not apply, because devices have no access settings of their own (see the Access tab above). The bulk bar is a place for more actions later. Rules:

- The console sends one request per item through the existing endpoints, so every change is access-checked and audited with old and new values, one entry per item.
- A partial failure lists which items failed and why; the rest stay changed, with an Undo bar as on other pages.
- Bulk actions never bypass `evaluate` and never touch access settings from `/config`.

## Global search and command palette

- Ctrl K (and a search field in the top bar) opens one palette.
- It searches pages, devices, automations, routines, scripts, people and dashboards, limited to what the signed-in person can already list through the existing APIs.
- It also offers verbs: Add device, New automation, Open Test Center.
- No new data leaves the server that the person could not already fetch.

## Core API additions (additive, access-checked)

1. `integration` on the entity view for people with `section:devices` (for example `kasa`, `mqtt`). Household and restricted views do not include it.
2. `GET /entities/{entity_id}/used-by`, same section check, returning references from `config/refs.py`.
3. `GET /entities/{entity_id}/access?as=user:<id>|screen:<id>&where=home|away`, which needs both `section:devices` and `section:users`. It returns the items that hold the device with their assignments and, when `as` is given, the preview computed by `evaluate` and `can_control`.

Each gets pytest coverage that uses fixtures only (no devices, no network).

## Accessibility and themes

- Light, dark and high-contrast themes stay. Tables use real table semantics; the drawer is a labelled region with focus management and Escape to close.
- The existing axe tests extend to the new shell, list and drawer.
- Targets: keyboard-only use of every flow; 44 px touch targets in the Home app.

## Testing

- Vitest and Testing Library for components; axe for accessibility.
- pytest for the three API additions, including denial cases.
- Playwright against `pnpm dev` after each console stage: snapshot, screenshot, console messages, and the wall-tablet viewport. Localhost only.
- Before each PR: in `core/` `ruff check .`, `mypy --strict cave`, `pytest`; in `console/` `pnpm lint`, `pnpm test`.

## Risks

- Dense tables are hard to make accessible; mitigated by building the list once and testing it with axe and keyboard.
- Moving pages breaks bookmarks; mitigated by redirects from every old path.
- The preview endpoint must never reveal more than the Access page already may; covered by denial tests.

## Not decided here

- Dark kiosk variant for wall tablets (the owner may add it after Stage 1).
- Scenes on the Home app, built from existing routines.
