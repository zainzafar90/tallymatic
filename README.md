# TezAccount ERP — Multi-Division Khata & Accounting Platform

Clean-room, multi-tenant SaaS accounting ERP built for **100% Octal Accounts Executive parity** plus **two industry-agnostic differentiators** and an **Easy Khata × Linear Dual-Lens UI**.

## Packages & Apps

- `packages/shared` — Exact integer minor-unit money helpers (`BIGINT` paisa/cents, zero float math), enums, 148+ currencies, Zod schemas, and the 23-engine / 413-preset report registry.
- `packages/accounting-core` — Pure, zero-I/O financial kernel:
  - Immutable double-entry ledger validator, reversal builder, lock-date guard, Trial Balance & P&L (Accrual + Cash basis)
  - **Differentiator #1 (Generic):** Multi-Business-Unit Tranche Settlement (`pro_rata` largest-remainder, `priority_waterfall`, `manual`, multi-invoice FIFO, mid-installment claim re-weighting & late over-credit **Inter-Division Clearing**)
  - **Differentiator #2 (Generic):** Dual-Clock Lot Expiry & Supplier Shelf-Warranty (`capped_by_supplier`, `sale_relative`, `lot_fixed`), claim eligibility evaluation, and Quarantine Stock / Supplier RMA flows
  - Per-lot FIFO / FEFO cost-layer consumption & proportional Landed Cost allocation
- `packages/db` — Complete multi-tenant Drizzle PostgreSQL schema (`organization_id` + RLS SQL + immutable posted-journal DB trigger) + Octal-verified 6-digit COA seed.
- `apps/api` — Hono + `@hono/zod-openapi` + Scalar OpenAPI 3.1 docs (`/docs`) powered by `@tezaccount/accounting-core`.
- `apps/web` — React 19 + Vite 6 + Tailwind CSS v4 **Dual-Lens UI**:
  - **Khata / Counter Mode** (Easy Khata-inspired green/red party timeline, 2-tap Tranche Payments with live division preview, Combined Multi-Division Billing with live Shelf-Warranty warnings, Warranty Claims, 1-tap WhatsApp reminder, Live Shareable Khata Link, English/Urdu toggle)
  - **Accountant / ERP Mode** (Trial Balance & P&L with Accrual/Cash toggle, Division Cashbox Settlement, Shelf-Warranty & Supplier RMA Board, 413-Preset Reports Center, `⌘K` Command Palette)
- `docs/MASTER_SPEC.md` — Locked Phase 0 Architecture & Ledger Spec.

## Quick Start

```bash
pnpm install
pnpm test        # Run all Vitest financial invariant & Codex parity tests
pnpm typecheck   # Full monorepo TypeScript verification
pnpm build       # Production build across all packages & apps
pnpm dev         # Starts API on :4001 (Scalar docs /docs) & Web on :4000
```

## Self-Hosted VPS PostgreSQL 16 + Cloudflare R2 Backups

Zero managed-DB markup — PostgreSQL 16 runs directly on your VPS with automated AES-256 encrypted backups to Cloudflare R2 (\$0 egress):

```bash
# Production VPS stack (PostgreSQL 16 + Hono API + 6-hourly encrypted R2 backups)
docker compose -f docker-compose.prod.yml up -d

# Push Drizzle schema + apply strict multi-tenant RLS & immutable journal triggers
pnpm db:push
psql "$DATABASE_ADMIN_URL" -f packages/db/src/sql/rls-and-invariants.sql

# Zero-cost local parallel agent DB cloning (~80ms per lane via Postgres TEMPLATE)
./ops/create-agent-db.sh lane_sales
```

Restore verification from Cloudflare R2:
```bash
./ops/restore-from-r2.sh tezaccount-YYYY-MM-DDTHH-MM-SSZ.dump.enc tezaccount_verify
```
