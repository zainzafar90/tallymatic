---
name: blast-radius
description: Use before merging or refactoring a schema, API payload, status enum, shared type, database trigger, auth rule, or core helper when changes could silently break callers, non-TypeScript artifacts, database constraints, caches, or external consumers outside the edited files.
metadata:
  version: "1.0.0"
---

# Blast Radius

Hunt for everything *outside* the current diff that a change can silently break. Compilers only catch typed imports; real outages happen in SQL, JSON payloads, caches, queues, and string literals.

## Audit Surface (Check All 6 Layers)

Run targeted searches across the entire repository for every changed symbol, table, column, enum value, route, and field name across all six layers:

1. **Compiled callers:** TypeScript/code imports, re-exports, test fixtures, seed scripts, and mock builders outside the changed files.
2. **Database & raw SQL:** Drizzle/ORM schemas, raw SQL files, migrations, `CHECK` constraints, DB triggers, RLS policies, views, and `pgEnum` ordering (`ADD VALUE` vs backfill vs drop).
3. **Wire & serialized contracts:** REST/OpenAPI schemas, RPC payloads, webhooks, public share links, CSV/XLSX/PDF report presets, and background job payloads (`pg-boss`, queues, cron) already persisted in the DB.
4. **Frontend & runtime lookups:** String-keyed status badge maps, i18n dictionaries, URL query params, form defaults, and client caches (`localStorage`, IndexedDB, TanStack Query keys).
5. **Deployment & mixed-version rollouts:** Check whether old app instances and new DB migrations (or cached browsers and the new API) coexist during deploy. Require expand -> backfill -> contract or dual-emission when they do.
6. **External & ops boundaries:** CLI scripts, Dockerfiles, CI workflows, environment variables, and backup/restore scripts.

## Required Output Contract

Produce an explicit impact table before any merge:

| Layer | Target (`file:line` or artifact) | Verdict (`BROKEN` / `MIGRATE` / `SAFE` / `UNVERIFIED`) | Required Action |
|---|---|---|---|

Follow the table with:
- **Commands run:** exact search/check commands executed to gather the table.
- **Rollout order:** explicit deployment sequence if DB, API, and clients cannot flip atomically.
- **Blind spots:** anything outside the repo (mobile apps, third-party webhooks, stored queue payloads) that could not be verified locally.

## Rules

- Never rely on `tsc` alone; string literals, SQL triggers, JSONB payloads, and `localStorage` pass typecheck while breaking production.
- Mark every unchecked layer `UNVERIFIED` explicitly; never omit a layer or silently assume it is safe.
