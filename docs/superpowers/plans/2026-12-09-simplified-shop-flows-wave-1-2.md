# Simplified Shop Flows — Waves 1–2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the launch-blocker fixes and the first simplification slice (familiar nav, action-first Dashboard, one Receive Payment drawer, paged lists) on branch `simplified-shop-flows`, deployed to a Railway `staging` fork.

**Architecture:** UI-layer changes over the existing API and posting engines. Small, explicit API changes only where an audit fix needs them. Each task is one lane in its own git worktree with its own Postgres DB.

**Tech Stack:** pnpm monorepo, React 19 + Tailwind v4 + @headlessui/react, Hono API, Drizzle + PostgreSQL 17, Vitest, Better Auth.

**Spec:** `docs/superpowers/specs/2026-12-09-simplified-shop-flows-design.md`. Defect details and acceptance criteria for P0 items: `/Users/zainzafar/.gemini/antigravity/brain/ab327b80-0b6d-44ae-bb63-5cc981bbe57e/scratch/opus-prelaunch-audit/FINAL_REPORT.md` §2 (P0-xx). Executors read both.

## Global Constraints

- Follow `CLAUDE.md` exactly: ≤220 lines per TS/TSX file, kebab-case, zero `any`, zero `console.log`, zero `//` comments (use `/* */`, ≤8 words, only when needed), no `try/catch` in `*.routes.ts`, braces on every block, blank lines between groups, no nested ternaries, no non-null `!`, named exports only.
- Money is `bigint` minor units via `@tallymatic/shared`; browser previews use `@tallymatic/accounting-core`. Zero float money math.
- Every tenant DB call inside `withTenantTx`; money/stock mutations inside `runIdempotentTx`. Posted journals never mutated.
- UI copy uses common accounting-software words (Sales, Purchases, Invoice, Bill, Receive Payment, Khata, Post Invoice). No Dr/Cr, nominal codes, "Tranche", "Waterfall", "Slice", "Exact Paisa Math" outside Accounts screens.
- Locales: `en` and `roman` only after Task 6.
- Never pre-select a party, product or nominal. `Enter` never posts; it advances. `Ctrl+Enter` posts.
- Isolated DB per lane: `./ops/create-agent-db.sh <lane>` then `DATABASE_URL` pointing at `tallymatic_<lane>`; never the shared DB.
- Done means: `pnpm check` green, plus `RUN_PG_TESTS=1 pnpm --filter @tallymatic/api test` green when the task touches API posting/queries.
- One-line imperative commit messages, empty body, no AI attribution.

## Review Focus

1. **Double submit / retry on any money form** — a second click or a network retry must never create a second document (same idempotency key per form session). Test in Task 2 (POS) and Task 3 (Receive Payment).
2. **Party with zero open bills receiving money** — Receive Payment must offer "Keep as advance" explicitly, not silently. Test in Task 3.
3. **Very large amounts and long names on 390px screens** — no money is ever truncated. Test in Task 6 (DOM test, no `text-overflow: ellipsis` on currency nodes).
4. **Roman Urdu user with stored `ur` locale** — loads as `roman`, never a blank or crash. Test in Task 6.
5. **List filters + paging + totals** — totals reflect the filtered set, not the page. Test in Task 9.

---

## Wave 1 (parallel lanes)

### Task 1: Safe posting forms (P0-02, P0-03)

**Files:**
- Create: `apps/web/src/components/ui/use-posting-form.ts` (+ test)
- Modify: the forms named in P0-02 **except** Record Receipt and the Khata payment drawer (owned by Task 3): `new-sales-invoice-page.tsx`, `invoice-header-card.tsx`, `inline-receipt-panel.tsx`, `batch-invoice-drawer.tsx`, `quick-return-drawer.tsx`, `new-supplier-bill-page.tsx`, `manual-journal-drawer.tsx`, `bank-reconciliation-panel.tsx`; every picker with a `[0]`/`?? first` default named in P0-03 (supplier bill, batch invoices, contra drawer, stock adjustment, manual journal); `dashboard-page.tsx:199` top-supplier row; `apps/api/src/modules/banking/contra-payment.service.ts`.

**Interfaces:**
- Produces: `usePostingForm(onPost: () => void): { formProps: { onSubmit, onKeyDown }, postButtonProps: { type: 'submit', name: 'post' } }` — submits only when `submitter.name === 'post'` or on `Ctrl/Cmd+Enter`; plain `Enter` moves focus to the next focusable field (`textarea` exempt; Enter inside an open combobox selects).

- [ ] Write failing tests: `use-posting-form.test.ts` — Enter in a text input does not call `onPost` and focuses the next input; Ctrl+Enter calls `onPost`; clicking the post button calls `onPost`.
- [ ] Implement the hook; wire every listed form to it.
- [ ] Remove every first-item default; pickers start empty with required validation. Supplier Bill rejects partially filled rows with a message instead of dropping them.
- [ ] Top-supplier dashboard row opens the supplier's Khata statement, not Pay Supplier.
- [ ] Contra service: reject a customer/supplier pair that is not linked (`AccountingValidationError`); PG test proves 4xx and no journal written.
- [ ] `pnpm check` and PG suite green; commit "Stop Enter and default pickers from posting documents".

### Task 2: POS retry safety and offline queue (P0-04, P0-01 cart)

**Files:** `apps/web/src/features/pos/pos-page.tsx`, `pos-offline-queue.ts`, `pos.api.ts`, `en/pos.json`, `roman/pos.json`, tests beside them.

**Interfaces:** Produces `createPosOfflineQueue(orgId: string, userId: string)` with `enqueue`, `list`, `remove`, `markFailed(id, message)`; storage key `tallymatic_pos_offline_queue_v3:<orgId>:<userId>`; read-merge-write so two tabs don't overwrite.

- [ ] Failing tests: retrying the same cart reuses the same `clientOfflineId`; it resets only after success or Clear; queue keys differ per org/user; two enqueues from two "tabs" both survive.
- [ ] Implement: `clientOfflineId` in a `useRef` per cart; queue per org/user; auto-sync on `window` `online`; failed items stay listed under "Needs attention" with the server message; no silent `catch {}`; toast copy matches behaviour.
- [ ] Persist the current cart in `sessionStorage` per org so a mis-tap navigation doesn't empty it.
- [ ] PG test (API): same key + same payload replays 200 with one invoice; same key + different payload returns 409.
- [ ] `pnpm check` + PG green; commit "Make POS checkout retry-safe and queue offline sales per user".

### Task 3: One Receive Payment drawer (P0-05, P0-10, spec §5.2/§5.3)

**Files:**
- Create: `apps/web/src/features/khata/receive-payment-drawer.tsx` (+ small parts, each ≤220 lines) and test.
- Modify: `khata-page`/party page, `sales-invoices-page.tsx` receipt action, `record-receipt-page.tsx` (becomes a thin page that opens the drawer or redirects), quick-create entry, `apps/api/src/modules/khata/khata-paginated.query.ts:107` (oldest first), `tranche-payment-drawer.tsx` (delete after replacement).
- API: `POST /api/sales/tranches` stays the single posting path; `POST /api/banking/pdcs` for future-dated cheques.

**Interfaces:** Produces `<ReceivePaymentDrawer partyId?: string, invoiceId?: string, open, onClose />`. Fields: Customer (empty unless passed), Amount, Received into (Cash drawer default, or a bank account), `Full balance` button. More options: pick bills, WHT, cheque (no., bank, date), notes, keep as advance. Split across Divisions shown as one plain line, e.g. `Panels 3,000 · Batteries 2,280`, computed by `@tallymatic/accounting-core` oldest-first.

- [ ] Failing tests: default allocation is oldest bill first; `Full balance` fills the party's open balance; when the amount exceeds open bills the user must choose "Keep as advance"; a cheque dated after today calls the PDC endpoint, not tranches; a cheque dated today posts as a bank receipt; double click posts once (one idempotency key per drawer session).
- [ ] Implement drawer; route every receive door (Khata, Invoices, New menu, ⌘K, Record Receipt route) to it. Remove "Exact Paisa Math", "Allocation Mode", "Target Invoice" wording from this flow.
- [ ] API: open bills sorted oldest first in `khata-paginated.query.ts`; PG test asserts order.
- [ ] `pnpm check` + PG green; commit "Merge receipt flows into one Receive Payment drawer".

### Task 4: Report and ledger correctness (P0-07, P0-08, P0-09)

**Files:** `packages/accounting-core/src/cash-basis-scaler.ts` (+ test), `apps/api/src/modules/reports/*` engines and registry, `packages/shared/src/sales-pipeline-integrations-schemas.ts`, `apps/api/src/modules/banking/bank-activity.query.ts`, `apps/web/src/features/banking/bank-account-ledger-drawer.tsx`, report runner UI.

- [ ] Cash basis: failing accounting-core test with a cross-division stock line asserting cash revenue ≤ settled receipts; fix by scaling the whole entry once when a per-division subset is unbalanced. PG regression test on statements.
- [ ] Party filter: registry declares `supportsParty`; implement `partyId` for sales register, AR/AP aging, party statements, orders, tax/WHT; unsupported params return 400; picker renders only where supported. PG test: Aged Debtors filtered by one customer returns only that customer.
- [ ] Bank ledger: when truncating, opening = running balance before the first visible row (bigint), plus `totalRows`; UI shows "Showing last N of M"; PG test asserts opening + in − out = closing for the visible window.
- [ ] `pnpm check` + PG green; commit "Fix cash-basis P&L, report party filter and bank ledger opening".

### Task 5: Import, tax, headers, shell payload (P0-12, P0-13, P1-Q, P1-R)

**Files:** `apps/web/src/features/platform/octal-import-drawer.tsx`, `apps/api/src/modules/platform/octal-balances-importer.helper.ts`, `apps/api/src/modules/tax/iris-annex.query.ts`, `tax-annex-section.tsx`, `pdf-layout.helper.ts`, `invoice-pdf.renderer.ts`, API app middleware, `apps/web/src/app/app-shell.tsx`.

- [ ] Octal import: samples become placeholders; Commit enabled only after a passing Validate of the same payload hash; confirm sheet with row count and totals; server refuses a second opening JN (PG test).
- [ ] Tax: exclude opening-balance documents; require a tax month; no fake HS codes (flag missing); when NTN/STRN empty, annex export disabled and no GST label on PDFs. PG test for the annex query.
- [ ] Security headers on all responses (HSTS, `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`/`X-Frame-Options: DENY`, `Referrer-Policy`), `Cache-Control: no-store` on `/api/*`. API test.
- [ ] Replace the shell's `/api/khata/overview?limit=1&slim=1` call with data already in `/api/session` or a tiny count endpoint; prove payload < 5 KB in a test.
- [ ] `pnpm check` + PG green; commit "Gate Octal import, guard tax annex, add security headers, slim shell fetch".

### Task 6: Remove Urdu script and never truncate money (spec §3, decision 10; P0-06)

**Files:** `apps/web/src/app/locale-context.tsx`, locale index and `ur` JSON files, `apps/web/index.html`, `apps/web/src/index.css`, dashboard chart files from P0-06, API PDF renderers and `defaultInvoiceTemplate` handling, report i18n.

- [ ] Failing tests: stored `ur` locale resolves to `roman`; currency nodes never have `truncate`/ellipsis (DOM test over dashboard charts).
- [ ] Remove `ur` locale, RTL `dir` switching, Noto Naskh font; language switch is EN / Roman Urdu. PDFs: `urdu` template maps to the bilingual Roman template; migration/normalizer maps stored `ur`/`urdu` values.
- [ ] Money KPIs wrap or stack instead of truncating.
- [ ] `pnpm check` + PG green; commit "Drop Urdu script and stop truncating money".

## Wave 2 (after Wave 1 merges)

### Task 7: Familiar navigation (spec §5.1, §5.2)

**Files:** `apps/web/src/app/nav-items.ts` (+ test), `section-labels.ts`, `section-router.tsx`, `mobile-bottom-nav.tsx`, `quick-create-items.ts`, `command-palette.tsx`, `settings-menu.tsx`, `apps/api/src/modules/platform/smart-settings.service.ts`.

- [ ] Nav groups exactly: Dashboard · POS · Sales (Invoices, Receipts, Returns & Claims, + Quotations/Orders) · Purchases (Bills, Payments, + Purchase Orders) · Inventory (Products, Stock Transfer, Adjustments, + Price Lists, Warranty, Manufacturing) · Khata (Customers | Suppliers) · Accounts (Cash & Bank, Journals, Chart of Accounts, Tax, + PDC, FX, Fixed Assets, Projects, Workforce) · Reports. `nav-items.test.ts` asserts the order and labels.
- [ ] POS top level; `divisions` module no longer gates Khata; orphan routes `masters`, `sales-pipeline`, `platform` redirect to canonical pages; one breadcrumb for Chart of Accounts.
- [ ] New smart-module keys `quotations`, `orders`, `purchaseOrders`, `pdc`, default **on** for existing orgs.
- [ ] Mobile bar: Dashboard · Khata · (+) New · POS · More.
- [ ] ⌘K searches parties, products and document numbers via `GET /api/masters/search`; duplicate "Go to" entries removed.
- [ ] `pnpm check`; commit "Regroup navigation under familiar accounting sections".

### Task 8: Action-first Dashboard and quick Expense (spec §5.1a, §5.1b)

- [ ] Dashboard top: To Receive, To Pay, Cash in Hand, Today's Sales cards + `+ Sale`, `+ Receive Payment`, `+ Purchase`, `+ Expense`; Needs attention row; charts below. Hidden-by-role figures show "Hidden for your role" (API returns `null`).
- [ ] `+ Expense` drawer: Amount, Paid from (cash default), Expense head, note → existing payment posting path, idempotent. PG test: posts one balanced journal; retry replays.
- [ ] `pnpm check` + PG green; commit "Add action-first dashboard and quick expense".

### Task 9: Paging on remaining lists (spec §5.6, decision 11)

- [ ] Move bank ledger, products, adjustments, returns, audit log, claims and warehouses to `limit`/`offset` + server total + `PaginationBar`; remove hard caps (50/150/500); totals are for the filtered set (API tests per endpoint).
- [ ] `pnpm check` + PG green; commit "Page every remaining list on the server".

## Wave 3 (UI on the existing API, after Wave 2)

### Task 10: Invoice and Bill form (spec §5.3, §5.10)
- [ ] `Cash | Credit` toggle at the top of New Invoice and `Credit | Paid` on New Bill; Cash posts the full amount received into the current drawer through the existing inline-receipt path.
- [ ] Under the customer: current balance and credit limit. Per line: last rate sold to this customer (new read-only query if none exists, tenant-scoped) and stock per location from existing stock data.
- [ ] Supplier Bill # visible on New Bill; Due Date/Ref/Notes/Discount/Tax under "More options"; Tax % hidden unless the org has NTN/STRN.
- [ ] Inline `+ Add Customer` / `+ Add Supplier` / `+ Add Product` modals in pickers (existing create endpoints).
- [ ] Post-save sheet `Print · WhatsApp · New` and `Save & New`; WhatsApp never auto-sends.
- [ ] Tests per behaviour; `pnpm check`; commit "Add cash/credit toggle, inline context and post-save actions to invoices and bills".

### Task 11: Khata upgrades (spec §5.3)
- [ ] Running balance on every party timeline row (computed server-side in bigint).
- [ ] Search by name, phone or account code; default sort biggest balance first with zeros hidden, done in SQL before paging; typing a search includes zero balances.
- [ ] `WhatsApp Reminder` with previewed polite text in English / Roman Urdu.
- [ ] PG tests for running balance and sort; `pnpm check`; commit "Add running balance, phone search and reminders to Khata".

### Task 12: Stock transfer and onboarding (spec §5.5, §5.8)
- [ ] Stock Transfer shows `From: 12 → 7 · To: 0 → 5` per line; launchable from a product row.
- [ ] Sign-up asks language + one shop-type preset; preset maps to Smart Modules.
- [ ] Tests; `pnpm check`; commit "Show transfer before/after stock and add shop-type onboarding".

## Wave 4 (backend, spec §5.11) — next

Branch-aware posting, Branch drawer vs Division cashbox (decision pending Neon), Branch-aware claims, Close Day subsystem, IMEI capture and lookup, Branch/Division filters, Branch provisioning + staff default Branch, session/masking contract. Then: password reset (email provider decision), RBAC catalog cleanup (P0-11), photo attachments (storage).
