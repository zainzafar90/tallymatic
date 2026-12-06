# Engineering Standards (All Coding Agents)

Every agent working in this repository (Opus 5.5, Sonnet 5.5, Gemini 4 Neon, Codex GPT-6 Sol) must follow these non-negotiable standards.

## Domain Language
- Read `CONTEXT.md` first and use canonical domain terms everywhere. Do not invent synonyms.

## Module & File Structure
- **200-line target (220-line hard ceiling, +10% tolerance) per source file** (page orchestrators ~100 lines). Split before crossing 220 lines. *(Pure static catalogs like `currencies.ts` and `report-registry.ts` are the only exceptions.)*
- **kebab-case file and folder names everywhere.** Zero PascalCase filenames.
- **Deep modules (`codebase-design`):** Hide complexity behind small interfaces at clean seams; accept dependencies (`db`, `tx`) instead of creating globals; delete pass-through wrappers.
- **Backend vertical slices (`apps/api/src/modules/<domain>/`):** One domain per folder (`*.routes.ts`, `*.service.ts`, `*.query.ts`, `*.test.ts`). Keep `apps/api/src/app.ts` under 70 lines (composition only).
- **Database schemas (`packages/db/src/schema/`):** One aggregate per `*.schema.ts` file, under 180 lines each. Use `.default(sql\`0\`)` for `bigint` columns so `drizzle-kit` serializes cleanly.
- **Frontend feature-colocated (`apps/web/src/features/<feature>/`):** Group by feature, never by type. No root `utils/`, `helpers/`, `hooks/`, or `types/` dump folders. Generic primitives only in `src/components/ui/`.
- **No broad root barrels:** Import directly from source modules (feature `index.ts` exposes public surface only). Lazy-load feature pages in `app-shell.tsx`.

## React & TypeScript Discipline
- Component anatomy order: types → scoped constants → hooks → derived values → handlers → multiline guard returns → render.
- Hooks run before the first guard return. Guards are multiline blocks. No nested ternaries.
- Naming: boolean `is/has/should/can`, event props `on…`, internal handlers `handle…`, hooks `use…`.
- Zero `any`, zero `console.log` in app code, explicit DTO serialization (never spread `bigint` domain rows into JSON).

## Comments & Lean Code
- Keep comments only when removing them hides a constraint: `/* 8 words or fewer */`. Delete narrating comments, section banners, and signature-repeating docblocks.

## Financial & Multi-Tenant Invariants
- Never use floating-point math for money; use `bigint` minor units from `@tallymatic/shared`.
- Every tenant DB operation runs inside `withTenantTx(db, organizationId, ...)` as non-superuser `tallymatic_app`.
- **Never run raw `drizzle-kit push` alone** — Drizzle drops unmanaged SQL RLS policies & CHECK constraints; always run `pnpm db:push` (which automatically re-applies `packages/db/src/sql/rls-and-invariants.sql`).
- Never mutate or delete posted journals; always post a balancing reversal.
- **Deterministic State Machines:** Every stateful lifecycle (journals, invoices/bills, PO/SO orders, PDCs, claims, transfers, jobs) MUST follow `.agents/skills/statechart-machines/SKILL.md` — pure event-driven machines in `packages/accounting-core/src/state-machines/` verified by `checkStatechart` BFS + exhaustive matrix tests, plus `SELECT ... FOR UPDATE`, compare-and-swap, `runIdempotentTx`, and Postgres terminal triggers.
- Never commit `.env` or secrets. Follow one-line imperative commits with zero AI attribution.
