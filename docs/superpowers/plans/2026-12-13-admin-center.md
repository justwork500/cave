# Admin center implementation plan

Implements [the admin center design](../specs/2026-12-13-admin-center-design.md). Each stage is one small PR that keeps the console installable and tested. Commits are Conventional Commits, signed off.

## Stage 1: new shell and Home app

- [ ] Replace the sidebar (`app/shell/MenuBar.tsx`, `app/nav.ts`) with a top bar and per-area sub-menu; keep `navFor` filtering by section.
- [ ] Add redirects so every existing `/admin/...` path still resolves.
- [ ] Split the Home app layout from the admin layout in `app/routes.tsx`; show **Manage** only with a console section.
- [ ] Narrow-screen drawer for areas; keep the bell and account menu.
- [ ] Tests: nav visibility per role, redirects, axe on both shells. Playwright check at desktop, phone and wall-tablet sizes.

## Stage 2: list component v2

- [ ] Extend `DataTable` (`admin/Page.tsx`): row selection and bulk bar, column picker, saved views (browser storage), keyboard navigation.
- [ ] Keep the current API so unmigrated pages still work.
- [ ] Tests: selection, sorting with selection, keyboard, axe.

## Stage 3: core additions

- [ ] `integration` on the entity view for `section:devices` only.
- [ ] `GET /entities/{entity_id}/used-by` using `config/refs.py`.
- [ ] pytest including denial cases; `ruff`, `mypy --strict`, `pytest` green.
- [ ] Update `console/src/api/types.ts` and the preview fixtures.

## Stage 4: Devices list and drawer

- [ ] Devices page on list v2 with entity ID, integration, last seen and access columns.
- [ ] Drawer with Details and Used by; edit and save through `PATCH /entities/{id}`.
- [ ] Unsaved-changes guard from `LeaveGuard` applies to the drawer.

## Stage 5: access tab and bulk actions

- [ ] Preview endpoint `GET /entities/{entity_id}/access` (pytest first, with denials) and the drawer's read-only Access tab with its "check what this person or tablet can do" control.
- [ ] Bulk Move to room, with per-item audit entries, partial-failure report and Undo. (Change access and Disable were dropped: devices have no access settings; see the spec.)

## Stage 6: command palette

- [ ] Ctrl K palette and top-bar search over pages and the lists the person can already fetch.
- [ ] Verbs: Add device, New automation, Open Test Center.
- [ ] Tests: results limited by section; keyboard only.

## Stage 7: other lists adopt the pattern

- [x] Automations and routines as one list with a type filter and the last outcome with its time.
- [x] Column picker and saved views on Scripts, People, Groups, Wall tablets, Who can use what, API tokens, Dashboards, Audit and Sign-in logs.
- [ ] Reuse the drawer for People and Wall tablets (not done: their pages edit in place today, and a drawer adds no new information yet; revisit with the Access tab for a person).

## Stage 8: Overview and docs

- [x] Overview: a status strip (broker, devices responding, failed runs) first; the setup checklist collapses when done.
- [x] Update `docs/console.md`; no mention of other products.
- [ ] README screenshots (none are in the README today).
- [ ] Optional: History tab if the core can supply it cheaply (not done: it needs a per-device history endpoint the core doesn't have).

## Verification, every stage

- Core: `ruff check .`, `mypy --strict cave`, `pytest` from `core/`.
- Console: `pnpm lint`, `pnpm test` from `console/`.
- Playwright against `pnpm dev`: snapshot, screenshot, console messages, wall-tablet viewport.
