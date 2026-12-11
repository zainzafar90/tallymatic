# TezAccount v2 Engineering Standards

Read `CONTEXT.md` first and use canonical domain terms everywhere. Never invent synonyms.

## Commands (Run Before Claiming Done)
- Full check: `pnpm check` (`lint:structure` + `lint` + `typecheck` + accounting-core tests + web tests + web build)
- Real PostgreSQL 17 suite: `RUN_PG_TESTS=1 pnpm --filter @tezaccount/api test`
- Schema push + RLS + triggers: `pnpm db:push` (never run raw `drizzle-kit push` alone; Drizzle drops unmanaged RLS policies and `CHECK` constraints)
- Isolated parallel worktree DB (~80ms): `./ops/create-agent-db.sh <lane_name>` (pass `--reset` to recreate an existing DB)

## Automated Gates (`pnpm lint:structure` & `pnpm lint`)
- `scripts/check-standards.mjs` enforces `<= 220` lines per TS/TSX file (200 target, +10% tolerance; static catalogs allowlisted), `kebab-case` paths, zero `any`, zero `console.log`, zero `//` comments, zero `try/catch` in `*.routes.ts`, zero raw 6-digit nominal strings outside `nominal-codes.ts`, zero `X-Org-Id` runtime reads, zero hardcoded date/FY literals in non-test code, and no frontend root `utils`/`helpers`/`hooks`/`lib`/`types` folders.
- `eslint.config.mjs` enforces multiline braces (`curly`, `brace-style`), `code-spacing` blank lines, zero `no-nested-ternary`, zero non-null `!`, named exports only in `src/`, and centralized `process.env` reads via `apps/api/src/config/env.ts`.

## Repo Skills (`.agents/skills/`)
- Before building a new subsystem or boundary: `architect`
- Stateful lifecycles (journals, invoices/bills, PO/SO, PDCs, claims, transfers, jobs): `statechart-machines`
- Unfamiliar code, build scripts, or safeguards: `trace-first`
- Before merging schema/enum/API/shared-type changes: `blast-radius`
- Adversarial spec/diff review: `interrogate`
- Post-diff simplification and flattening: `lean`
- Turning repeat bugs into mechanical checks: `encode-rule`

## Operational Contracts (API & Web)
- **Auth & Tenant Scoping:** `organizationId`, `actorId`, and RBAC flags (`actorRole`, `canOverrideWarranty`) come ONLY from the verified session (`Better Auth` + `org_member_policies`) or non-production dev fallback. Never read `X-Org-Id` or any client-supplied org header.
- **Error Handling:** Services throw `DomainError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `StateConflictError`, `AccountingValidationError`, or `InvalidTransitionError`. Route handlers never wrap calls in `try/catch`; `app.onError(handleApiError)` maps domain, transition, and Postgres `23505`/`23503` errors to clean HTTP status codes without leaking internal traces.
- **Idempotency:** Every money- or stock-mutating service runs inside `runIdempotentTx` with a SHA-256 request payload hash. Identical retries replay cleanly; same key with different payload returns `409`.
- **Exact Money Wire Format:** Accept exact decimal strings (`"1250.50"`) or integer minor-unit strings (`"125050"`) parsed via `@tezaccount/shared` (`toMinor` / `minorStringToBigInt`). Frontend split previews import `@tezaccount/accounting-core` directly (never re-implement float math).

## Code Quality & Style
- **Boring, concrete code first:** prefer ordinary functions and vertical slices (`apps/api/src/modules/<domain>/`, `apps/web/src/features/<feature>/`, `packages/db/src/schema/<aggregate>.schema.ts`). No `BaseService`, speculative DI, or catch-all `utils`/`common` files. Rule of three before abstracting.
- **Multiline control flow and vertical spacing:** always use braces and multiline blocks (never `if (x) return;`). Separate imports, declarations, `const`/`let` groups, control blocks, and `return` with blank lines (`code-spacing`). No nested ternaries.
- **Comments:** keep only when removing one hides a constraint, using `/* */` in 8 words or fewer. No `//` narration or section banners.
- **Build it as if from scratch:** ship the version you would write with no history. If a shared primitive misbehaves, fix it there; never patch callers with remount keys, timeouts, or focus hacks. Split files by responsibility, never just to pass the line limit.
- **Every behaviour ships with a test:** pure logic gets a Vitest test; keyboard, focus, dialogs, and layout get a Playwright spec in `e2e/`. A bug fix adds a test that fails without it.
- **Boundaries:** thin routes, centralized env config (`apps/api/src/config/env.ts`), explicit DTO serialization (never spread `bigint` rows into JSON), named exports only unless the framework requires default.
- **React:** anatomy order `types -> constants -> hooks -> derived -> handlers -> multiline guards -> render`; TanStack Query owns server data (`apps/web/src/app/query-keys.ts`), URL owns filters/nav (`useUrlParam`), local/form owns UI state, derive instead of syncing.

## Financial & Multi-Tenant Invariants
- Exact `bigint` minor units from `@tezaccount/shared` for all money math (zero JS floats).
- Every tenant DB call runs inside `withTenantTx(db, organizationId, ...)` as non-superuser `tezaccount_app`.
- Every posted journal writes as `draft`, inserts lines, and finalizes atomically to `posted`; never mutate or delete posted journals; reversals must link a valid same-org posted `reversed_by_entry_id`.
- Never mock Postgres to claim a DB, RLS, trigger, or concurrency guarantee; prove it under `RUN_PG_TESTS=1`.
- Never commit `.env` or secrets. One-line imperative commits, empty body, zero AI attribution.
