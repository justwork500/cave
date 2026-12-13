# CAVE — notes for Claude Code and contributors

- Python core lives in `core/` (package `cave`). Run from `core/`: `ruff check .`, `mypy --strict cave`, `pytest`.
- Specs: `docs/superpowers/specs/`. Plans: `docs/superpowers/plans/`. The Phase 1 design wins over `docs/CAVE-Design-Framework.md` where they differ.
- Never call real devices or the network in tests.
- Never log secrets, passwords, tokens or keys.
- Every access check goes through `cave.access.evaluate` (and `can_control` / `assert_can_save` built on it).
- Access settings live in the database, never in `/config` files.
- Every user or access change is written to the audit log with old and new values.
- Commits: Conventional Commits, signed off (`git commit -s`).

## Tooling

- Superpowers: for every feature or bug fix, brainstorm, then write a plan before coding. Use TDD and systematic-debugging for any failure. Run verification-before-completion before saying it is done: in `core/` `ruff check .`, `mypy --strict cave`, `pytest`; in `console/` `pnpm lint`, `pnpm test`.
- Context7: look up current docs before writing or changing code that uses a library API (React 19, react-router 8, Fluent UI React v9, TanStack Query 5, Vite, Vitest, monaco-editor/monaco-yaml, and the core's dependencies). Pass the version pinned in `console/package.json` or `core/pyproject.toml`.
- Pyright and TypeScript LSP: use go-to-definition, find-references and diagnostics in `core/cave` and `console/src` instead of grepping for symbols. Fix LSP diagnostics; `mypy --strict` stays the Python gate.
- Modern Web Guidance: consult it before any HTML/CSS or client-side JS in `console/` (dialogs, forms, accessibility, dark mode, layout, performance). Prefer Fluent UI v9 components; use it for what Fluent doesn't cover.
- Playwright MCP: after a console UI change, run `pnpm dev` in `console/` and check the page with a snapshot, a screenshot and the console messages, including the wall-tablet viewport. Localhost only; never point it at real devices.
- security-guidance: heed its warnings. The access, logging and audit rules above still apply.
- GitHub MCP: use it for issues, PRs and reviews on `justwork500/cave`. Search issues before creating one and follow any PR template in `.github/`. Ask before you create, merge or close anything.
