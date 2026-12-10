# Master Architecture & Immutable Double-Entry Ledger Spec

> [!IMPORTANT]
> **Status:** Architecture & Contract Lock (Phase 0 Deliverable)  
> **Grounded In:** 50-file live Octal Accounts trial audit ([SUMMARY.md](file:///Users/zainzafar/Documents/Codex/2026-12-06/https-o1-octalaccounts-com-index-php-2/outputs/specs/SUMMARY.md), [FEATURE-GUIDE.md](file:///Users/zainzafar/Documents/Codex/2026-12-06/https-o1-octalaccounts-com-index-php-2/outputs/specs/FEATURE-GUIDE.md), [11-gl-posting-matrix.md](file:///Users/zainzafar/Documents/Codex/2026-12-06/https-o1-octalaccounts-com-index-php-2/outputs/specs/11-gl-posting-matrix.md), [01-role-permissions.md](file:///Users/zainzafar/Documents/Codex/2026-12-06/https-o1-octalaccounts-com-index-php-2/outputs/specs/01-role-permissions.md), [10-reports-catalog.md](file:///Users/zainzafar/Documents/Codex/2026-12-06/https-o1-octalaccounts-com-index-php-2/outputs/specs/10-reports-catalog.md)) + existing `zainzafar90/tezaccount` audit.  
> **Intended Review Gate:** Hand this spec to **Opus 5.5** (accounting/schema verification) and **Codex GPT-6 Sol** (adversarial invariant & multi-tenant security audit) before spawning Wave 1 implementation worktrees.

---

## 1. Product Vision & Dual-Lens UX Doctrine

**Goal:** 100% functional parity with **Octal Accounts (Executive + All Add-ons)** as a **multi-tenant SaaS** — enhanced with **two industry-agnostic differentiators** (Multi-Business-Unit Tranche Settlement + Dual-Clock Shelf-Warranty & Claims RMA) and an **Easy Khata × Linear/Stripe UX** that replaces Octal's legacy 2016 PHP forms.

### Two Lenses Over One Immutable Ledger
Every user operates on the **exact same double-entry ledger**, viewed through two tailored workspace modes (switchable in one click or defaulted by role):

| Workspace Lens | Inspired By | Target Users | Core UX Characteristics |
|---|---|---|---|
| **Khata / Counter Mode** *(Default for Shop Owners & Staff)* | **Easy Khata** | Merchants, counter clerks, cashiers | Zero accounting jargon (`You'll Get` green / `You'll Give` red); party timeline cards showing combined bills, tranches, claims, and bill-photo snaps; 2-tap **Record Payment / Quick Bill / Log Claim**; live division split preview; **1-tap WhatsApp reminder & live shareable read-only Khata link**; mobile-first resilient PWA; English + Urdu (`react-i18next`) support. |
| **Accountant / ERP Mode** | **Linear + Stripe + Ramp** | Accountants, finance managers, auditors | `Cmd+K` global search across vouchers/accounts/parties/reports; keyboard-first multi-line voucher grids; sticky action footers with live **GL Preview Drawer** before posting; dense customizable tables; drill-through from any statement row → ledger → source voucher → FIFO cost layers. |

### Ten Octal Flaws Eliminated By Design
Directly addressing all 10 findings from the live trial audit ([12-ux-redesign-opportunities.md](file:///Users/zainzafar/Documents/Codex/2026-12-06/https-o1-octalaccounts-com-index-php-2/outputs/specs/12-ux-redesign-opportunities.md)):
1. **3-way quantity tracking** (`Ordered` / `Received` / `Billed` / `Open`) on every PO/SO line — a partial bill never prematurely marks a PO closed, and overbilling requires explicit approval.
2. **Real FIFO cost + consumed cost-layer breakdown** visible on every Stock Adjustment Out (`ADO`), Invoice, and Claim (never `0.00` in the register).
3. **Explicit Fiscal Transmission Mode badge** (`FBR: Off / Sandbox / Live`) right beside every Post/Approve action with separate `fiscal_status` and timestamp.
4. **Unified settlement header** showing `Cash + WHT = Total Settled`, `Allocated`, `Unapplied Credit`, and **Division Split** side-by-side.
5. **Strict Zod + server-side quantity/sign validation** (no `--2` double-minus or inverted totals; blank rows rejected cleanly).
6. **Transparent commission eligibility & tax basis** (`Commission on Net Ex-Tax` vs `Tax-Inclusive` configurable in settings, displayed inline on quotes/invoices).
7. **Entitlement badges directly in the Reports & Module Directory** (never let a user fill criteria only to hit an upgrade wall on Run).
8. **Separate `created_by`, `approved_by`, `posted_by`, and `event_type`** in an immutable field-diff audit log (never stamping `Approved` on logins).
9. **Least-privilege user creation** (never defaults to `Admin`; ships default role templates on org creation so role pickers are never empty).
10. **Strict-reader-verified XLSX exports** (`exceljs` validated on CI) and distinct empty/error/missing-prerequisite states on every report.

---

## 2. Modernized Multi-Tenant SaaS Stack

Clean monorepo bootstrapped with `pnpm` + Turborepo (cherry-picking reusable conventions/currency data from `tezaccount` while retiring Express 4, Joi, Passport, Swagger JSDoc YAML, Yarn 1, Jest/Vitest split, and Redis):

```mermaid
flowchart LR
    subgraph Clients["Clients (Cloudflare Pages — Static SPA + PWA)"]
        Web["ERP + Khata Web App (React 19, Vite, Tailwind v4, shadcn/ui, TanStack Query/Table)"]
        POS["Offline-Capable POS Terminal (IndexedDB + ESC/POS Thermal Print)"]
        Portal["Live Khata Link & Customer Portal"]
    end

    subgraph API["API & Workers (Hono on Node 22 / Bun)"]
        Hono["Hono + @hono/zod-openapi (Typed RPC + Public REST API Docs)"]
        Auth["Better Auth (Orgs, 2FA, Dynamic RBAC, API Keys, Magic Links)"]
        Ledger["Immutable Double-Entry Engine + FIFO + Tranche + Claims Core"]
        Queue["pg-boss Transactional Job Queue (Scheduled Reports, Recurrence, FBR Outbox, Shopify, WhatsApp/Email, Backups)"]
    end

    subgraph Data["Data & Storage"]
        PG["Self-Hosted VPS PostgreSQL 16 (ACID, Row Locks, FORCE RLS, pg-boss)"]
        R2["Cloudflare R2 (6-Hourly AES-256 Backups, Bill Photos, PDF Letterheads — $0 Egress)"]
    end

    Clients --> Hono
    Hono --> Auth
    Hono --> Ledger
    Ledger --> PG
    Ledger --> Queue
    Queue --> PG
    Hono --> R2
```

* **Exact Financial Math Rule:** Every monetary amount in Postgres is stored as **`BIGINT` minor units** (e.g., `100` = `PKR 1.00`, or `NUMERIC(19,4)` for unit rates/FX rates). **Zero native JS float arithmetic** anywhere in posting, tax, rounding, FIFO, or Pro-Rata math (use integer `bigint` + deterministic largest-remainder rounding).
* **Parallel Agent Hygiene ($0 Cost):** Locally, each implementation git worktree gets its own isolated PostgreSQL database cloned in ~80ms via `CREATE DATABASE ... WITH TEMPLATE` (`./ops/create-agent-db.sh`) — zero managed branching fees.

---

## 3. Multi-Tenant SaaS Isolation, Governance & Entitlements

### Core Tenant & SaaS Tables
* `organizations` (`id`, `name`, `slug`, `base_currency`, `timezone`, `fiscal_year_end_mmdd`, `fiscal_mode`, `business_unit_label` default `'Business Unit'`, `tranche_default_mode` default `'pro_rata'`, `commission_tax_basis`, `status`)
* `branches` (`id`, `organization_id`, `name`, `code`, `address`, `pos_defaults_json`, `is_default`)
* `plans`, `plan_entitlements`, `org_subscriptions`, `org_addons` — drives clean feature gating across all SaaS tiers; your cousin's org gets `plan = 'enterprise_all_unlocked'`.
* **Strict Tenant Isolation:** Every business table carries `organization_id UUID NOT NULL` with composite indexes `(organization_id, ...)` AND PostgreSQL **Row-Level Security (RLS)** enforced via `SET LOCAL app.current_org_id` inside every request/job transaction (audited by Codex GPT-6 Sol).

### Governance & Per-User Controls (100% Parity With Codex `01-role-permissions.md`)
* **Dynamic RBAC:** `roles` + `role_permissions` mapping all **16 form groups / 124 permission scopes** (`view`, `add`, `modify`, `delete`, `print`, `import`, `approve`, `finish`, `void`) + **General & Analytical Report rights** (`view`, `share`, `modify`).
* **Per-User Commercial Guardrails (`org_member_policies`):** `allowed_branch_ids`, `allowed_bank_account_ids`, `allowed_team_member_ids`, `ip_allowlist`, `lock_mode` (`none | fixed_date | rolling_days`), `lock_date`, `unlock_days`, `fixed_sale_rate`, `fixed_discount`, `fixed_gst_sales`, `fixed_gst_bills`, `restrict_above_credit_limit`, `show_last_purchase_price`, `hide_cost_and_margin`, `default_dashboard_id`.
* **Polymorphic Platform Tables:** `approval_requests(entity_type, entity_id)`, `audit_logs(entity_type, entity_id, actor_id, event_type, diff_json, ip, user_agent)`, `attachments(entity_type, entity_id, r2_key, mime, size)` (supports Easy Khata bill-photo snaps + PDF appendices), `tasks(entity_type, entity_id, assignee_id, status, due_at)` (Task Center), `custom_field_defs` & `custom_field_values` (Octal's Fields 1–4 lookups + A–D text + Column Management).

---

## 4. Immutable Double-Entry Ledger Core

### Schema Structure (Grounded in Octal's 78 Sections & 221 Nominal Accounts)
* `account_categories`: `asset | liability | equity | income | expense` (normal balance `debit` or `credit`)
* `account_sections`: 78 seeded reporting sections (`id`, `organization_id`, `category`, `code`, `name`, `display_order`)
* `accounts` (Chart of Accounts / Nominals): 221 seeded 6-digit accounts per new org (matching verified codes like `110101 Accruals`, `120101 Trade Creditors`, `120301 General Sales Tax`, `120401 WHT Deductions`, `230101 Stock`, `230102 Quarantine/Claim Stock`, `230201 Debtors`, `230901 Cash on hand`, `230902 Current account 1`, `230990 Inter-Division Clearing`, `310201 General Reserves`, `410101 Sales of Product Income`, `510201 Supplies and materials`, `510205 Cost of Goods Sold`, `711901 Office Machine Maintenance`, plus flags `is_bank_or_cash`, `is_control_account`, `allow_payment_receipt`, `currency_code`).
* `document_sequences`: PostgreSQL row-locked atomic sequence counter per `(organization_id, branch_id, doc_type, fiscal_year)` — replaces TezAccount's racy `COUNT(*)+1`.
* `journal_entries` (Immutable Header):
  * `id`, `organization_id`, `branch_id`, `voucher_type`, `voucher_no`, `entry_date`, `reference`, `memo`, `source_entity_type`, `source_entity_id`, `status` (`draft | pending_approval | posted | reversed`), `reversed_by_entry_id`, `reversal_of_entry_id`, `currency_code`, `exchange_rate`, `created_by`, `approved_by`, `posted_by`, `posted_at`
* `journal_lines` (Immutable Lines — **Every Future-Proof Hook Baked In**):
  * `id`, `organization_id`, `journal_entry_id`, `line_no`, `account_id`
  * **Dual-currency exact math:** `currency_code`, `exchange_rate`, `debit_txn_minor`, `credit_txn_minor`, `debit_base_minor`, `credit_base_minor`
  * **Analytical dimensions:** `branch_id`, `business_unit_id` *(nullable)*, `project_id` *(nullable)*, `cost_center_id` *(nullable)*, `party_type` (`customer | supplier | employee | null`), `party_id` *(nullable)*, `product_id` *(nullable)*, `tax_rate_id` *(nullable)*
  * **Cash-basis link:** `cash_settled_at` / derived via `payment_allocations` so **Accrual AND Cash Accounting** financial statements both run directly off Postgres SQL!

### Core Ledger Invariants (Enforced by DB Constraints + Codex Audits)
1. **Strict Balance:** For every posted `journal_entry`, `SUM(debit_base_minor) === SUM(credit_base_minor)` AND `SUM(debit_txn_minor) === SUM(credit_txn_minor)`.
2. **Immutability:** Posted `journal_entries` and `journal_lines` are **never `UPDATE`d or `DELETE`d** (blocked by service contract + DB trigger). Corrections generate an explicit reversing entry (`reversal_of_entry_id`) + replacement entry.
3. **Single-Transaction Atomicity:** Every business action (Invoice, Bill, Payment, Return, Claim, Stock Issue, BOM Finish) creates the document, consumes/creates FIFO cost layers, updates `invoice_unit_balances`, posts `journal_entries`, and enqueues any `pg-boss` job inside **one single PostgreSQL transaction (`tx`)**.
4. **Lock Date Guard:** Before posting any `entry_date`, verify `entry_date > effective_lock_date(org, user)` and check fiscal period status.

### Verified Voucher & Posting Matrix (100% Parity With Codex Audit)

| Code | Document / Event | Debit (`Dr`) | Credit (`Cr`) | Key Rules |
|---|---|---|---|---|
| `OS` | Opening Stock | `230101 Stock` `[unit]` | `310201 General Reserves` `[unit]` | Creates initial FIFO cost layer (`qty × rate`). |
| `SI` | Sales Invoice *(incl. POS)* | `230201 Debtors` `[unit slice]`<br>`510205 COGS` `[unit, per FIFO layer]` | `410101 Sales Income` `[unit]`<br>`120301 GST / ADT / FED` `[tax]`<br>`230101 Stock` `[unit, per FIFO layer]` | Customer discount overrides item discount; tax calculated **after** discount; stamps `claim_expires_at` per line. |
| `SC` | Sales Credit / Return | `410101 Sales Returns` `[unit]`<br>`120301 GST / ADT / FED`<br>`230101 Stock` *(or `230102 Claim Stock`)* | `230201 Debtors` `[unit slice]`<br>`510205 COGS` | Reduces **only** the returned item's `business_unit_id` slice; restores Good Stock or Quarantine Stock. |
| `SR` | Customer Receipt *(Allocated or Advance)* | `2309xx Bank / Cash` `[unit or shared till]`<br>`120402 Customer WHT` *(if any)* | `230201 Debtors` `[unit slices per Tranche Engine]` | Excess beyond open invoices stays unallocated on Debtors control; supports Pro-Rata / Waterfall / Manual. |
| `RSR` / `SCP` / `RSCP` | Return of Advance / Credit Note Refund | `230201 Debtors` `[unit]` | `2309xx Bank / Cash` | Reduces unallocated balance or settles open credit note cleanly without deletion. |
| `VI` | Supplier Bill | `230101 Stock` *(or Expense)* `[unit]`<br>`120301 Input GST / ADT / FED` | `120101 Trade Creditors` `[unit slice]` | Creates FIFO cost layer + `stock_lot` with `shelf_expiry_date` & `supplier_warranty_until`; updates 3-way PO qty. |
| `VC` | Supplier Credit / Return | `120101 Trade Creditors` `[unit]` | `230101 Stock` *(or `230102 Claim Stock`)*<br>`120301 Input GST` | Clean reversal — **eliminates** Octal's redundant offsetting `510201` Dr/Cr lines! |
| `VP` + `VPW` | Supplier Payment + Settlement WHT | `120101 Trade Creditors` `[unit slices]` | `2309xx Bank / Cash`<br>`120401 WHT Deductions` *(if withheld)* | `Cash + WHT = Total Settled`; supports WHT auto-calc OR manual override; excess stays unapplied. |
| `VCR` / `RVP` / `RVCR` | Supplier Credit Refund / Advance Return | `2309xx Bank / Cash` | `120101 Trade Creditors` | Symmetric settlement reversal. |
| `EP` / `ER` | Operating Expense / Other Receipt | Expense Nominal *(or Bank)* | Bank/Cash *(or Income Nominal)* | Direct cash/bank vouchers; taggable to `business_unit_id` & `project_id`. |
| `TRI` / `TRO` | Inter-Bank / Cash Transfer | `2309xx Dest Bank/Cash` | `2309xx Source Bank/Cash` | Single atomic balanced entry linked across both registers. |
| `CN` | Contra Payment *(AR ↔ AP Offset)* | `120101 Trade Creditors` `[supplier]` | `230201 Debtors` `[customer]` *(via optional clearing account)* | Powers **Combined Customer & Supplier Statements**. |
| `PDC` | Post-Dated Cheque (`PDCR` / `PDCP`) | **Off-ledger** (`Received → Presented → Returned / Void / Stopped`) | Posts `SR` or `VP` **only on `Cleared`** | Matches exact verified Octal PDC behavior + previews bank & bill allocation before clearing. |
| `ADI` / `ADO` | Stock Adjustment In / Out | `ADI`: `Dr Stock / Cr Offset`<br>`ADO`: `Dr Offset / Cr Stock` *(per FIFO layer)* | — | Displays computed FIFO total & consumed layers directly in the register. |
| `LC` / `LND` | Landed Costs & Letter of Credit | `230101 Stock` *(allocated across lot cost layers)* | `120101 Creditors / Bank / LC Margin` | Proportionally adjusts existing lot cost layers (and posts COGS catch-up if portion already sold!). |
| `CLM` | Customer / Supplier Warranty Claim | See Section 6 below | See Section 6 below | Separates Good Stock vs Quarantine Claim Stock + Supplier RMA Receivable. |
| `ASM` / `DEP` / `FXR` / `JN` | Manufacturing, Depreciation, FX Revaluation, Manual JV | Standard balanced entries tagged with `branch_id`, `business_unit_id`, `project_id` | — | Recurrence templates (`daily/weekly/monthly/ordinal/yearly`) run via `pg-boss` with Missed Recurrence recovery UI. |

---

## 5. Differentiator #1 (Generic): Multi-Business-Unit Combined Billing & Tranche Settlement

Completely industry-agnostic: every tenant names their own units (e.g., *Panels / Batteries / Accessories*, *Hardware / Plumbing / Electrical*, or *Apparel / Footwear*). Tenants with 1 unit simply get one default unit transparently.

### Schema
* `business_units`: `id`, `organization_id`, `code`, `name`, `priority_rank` *(for Priority Waterfall)*, `default_cash_account_id` *(optional — supports both shared till and separate division cashboxes)*, `status`
* `products.default_business_unit_id` *(overridable on every invoice/bill line)*
* `invoice_unit_slices`: `(id, organization_id, invoice_id, business_unit_id, original_amount_minor, credited_amount_minor, paid_amount_minor, remaining_amount_minor)`
  * **Invariant:** `SUM(remaining_amount_minor) === invoice.balance_due_minor` at all times.
* `receipt_unit_allocations`: `(id, organization_id, receipt_id, invoice_id, business_unit_id, allocation_mode, allocated_amount_minor, cash_account_id)`
* `inter_unit_clearing_entries`: tracks whenever **Shared Till** collects combined cash (`Shop Cashbox Owes Unit X`) OR when a **Late Claim Over-Credit** on Unit A offsets an unpaid balance on Unit B (`Unit A Owes Unit B`).

### Tranche Settlement Algorithm (`allocateTranche`)
When a receipt of amount `T` (in minor units) is applied to an invoice with open division slices $r_1, r_2, \dots, r_k$ (total $R = \sum r_i$):

1. **Mode A — `pro_rata` *(Default)*:**
   * Exact share for unit $i$: $s_i = \lfloor T \times r_i / R \rfloor$.
   * Distribute remainder pennies $T - \sum s_i$ one-by-one in descending order of fractional remainder `(T * r_i) mod R` (tie-broken by `priority_rank`, then `business_unit_id`).
   * **Guarantee:** Deterministic, exact integer sum $\sum a_i = T$, and $0 \le a_i \le r_i$.
2. **Mode B — `priority_waterfall`:**
   * Sort open units by `priority_rank ASC`; greedily clear unit 1 to `0` (`PAID`), then unit 2, etc.
3. **Mode C — `manual`:**
   * User enters explicit amounts per unit; server validates $0 \le a_i \le r_i$ and $\sum a_i = T$.
4. **Multi-Invoice Lump-Sum Payments:**
   * FIFO settles oldest open invoice first, applying the selected mode inside each invoice; any leftover sits as `unallocated_credit` (shown cleanly on Party Khata card).

### Mid-Installment & Late Claims Under Pro-Rata
* **Normal Credit Claim (`claim_amount <= unit.remaining_amount_minor`):** Reduces **only** that unit's `remaining_amount_minor` (`credited_amount_minor += claim_amount`). Future Pro-Rata tranches automatically re-weight to the updated remaining slices.
* **Late Over-Credit Claim (`claim_amount > unit.remaining_amount_minor`):**
  1. First zeroes out the claimed unit's remaining AR.
  2. For the surplus $S = \text{claim\_amount} - r_{\text{unit}}$, cashier chooses (or uses org default):
     * **`cross_offset_with_clearing`:** Applies $S$ against other open units on the same invoice AND posts an automatic **Inter-Unit Clearing** ledger entry (`Dr Due-From Claimed Unit / Cr Due-To Other Units`) so healthy divisions never lose cash because of another division's defect.
     * **`unit_customer_credit`:** Leaves surplus as unallocated credit earmarked to that specific `business_unit_id` for future purchases.
     * **`cash_refund`:** Issues an immediate refund (`SCP` / `RSR`) from that unit's cashbox/shared till.

---

## 6. Differentiator #2 (Generic): Dual-Clock Shelf-Warranty, Lot Expiry & Claims (RMA) Engine

Designed to work for **any trade** (electronics, mobile parts, auto parts, solar/batteries, appliances, pharma, FMCG) — zero industry hardcoding.

### Schema
* `warehouses`: supports normal warehouses PLUS a system **`quarantine_claim`** location type (defective/returned claim items NEVER pollute sellable `Good Stock`).
* `products` / `variants` generic warranty & expiry config:
  * `track_lots: boolean`, `track_serials: boolean`, `track_shelf_expiry: boolean`
  * `default_shelf_life_days: int?`
  * `default_supplier_warranty_days: int?` *(how long suppliers cover sitting stock)*
  * `default_customer_warranty_days: int?` *(customer claim window)*
  * `warranty_cap_policy`: `none | sale_relative | capped_by_supplier | lot_fixed`
  * `supplier_warranty_buffer_days: int` *(default `0`, e.g. `3` days safety margin to ship claims back to supplier)*
  * `replacement_warranty_policy`: `inherit_remaining | fresh_window | capped_by_supplier`
* `stock_lots` (Created per GRN / Bill / Opening Stock / Production Job):
  * `id`, `organization_id`, `product_id`, `variant_id`, `warehouse_id`, `lot_code` *(batch/supplier stamp code)*, `supplier_id`, `source_doc_id`
  * **Clock 1 (Physical Shelf Life):** `mfg_date`, `shelf_expiry_date`
  * **Clock 2 (Supplier Shelf-Warranty):** `received_date`, `supplier_warranty_until` *(computed from `received_date + supplier_warranty_days` or overridden on GRN/Bill)*
  * `qty_received_base`, `qty_remaining_base`, `unit_cost_minor`, `landed_cost_minor`

### How Shelf-Warranty Protects the Business Automatically
Suppose Lot `LOT-09` arrives Jan 1 with a **90-day supplier warranty** (`supplier_warranty_until = Apr 1`) and product has `default_customer_warranty_days = 30` with `warranty_cap_policy = 'capped_by_supplier'`:
1. **Sold on Jan 15:** Customer gets full 30 days (`claim_expires_at = Feb 14`), safely inside Apr 1.
2. **Sold on Mar 20 (sat 2.5 months on shelf):** System automatically calculates `min(Apr 19, Apr 1 - buffer)` → warns cashier *"Only 12 days of supplier warranty left on LOT-09 — customer claim capped to Apr 1 (or select newer lot)"*.
3. **Still sitting on Apr 2 (3+ months on shelf):**
   * **Proactive Alert Dashboard** already warned at 30d / 15d / 7d before Apr 1 so the shop could either **push it first via FEFO**, **discount for clearance**, or **return unsold stock to supplier before warranty lapses**!
   * If sold on Apr 2, cashier sees an explicit red badge: **`Supplier Warranty Expired — Sell As No-Claim / Clearance`**.

### End-to-End Claims & Supplier RMA Tables
* `claims`: `id`, `organization_id`, `claim_no`, `direction` (`customer_claim | supplier_rma`), `customer_id`, `supplier_id`, `source_invoice_id`, `source_invoice_line_id`, `business_unit_id`, `lot_id`, `serial_number`, `qty_base`, `claim_status` (`logged | inspected | approved | rejected | settled`), `resolution_type` (`direct_swap | invoice_credit | partial_allowance | cash_refund | supplier_replacement | supplier_credit | written_off`), `approved_amount_minor`, `warranty_override_by`, `photo_attachment_ids`, `linked_supplier_rma_id`
* **GL & Stock Side Effects:**
  * **Customer Claim Logged:** Defective item moves into `Quarantine / Claim Stock (230102)` (at original lot cost or `Warranty Expense` if supplier warranty expired/unrecoverable).
  * **Direct Swap:** Issues fresh item from `Good Stock (230101)` (`-1`); zero AR change; links defective unit to an open **Supplier RMA Claim**.
  * **Invoice Credit / Partial Allowance:** Posts `CLM` credit strictly against the item's `business_unit_id` slice (triggering Section 5's Pro-Rata re-weighting or Inter-Unit Clearing!).
  * **Supplier RMA Settled:** When supplier sends replacement stock (`Dr Good Stock / Cr Claim Stock`) or Supplier Credit Note (`Dr Trade Creditors / Cr Claim Stock`), the claim closes with full audit traceability — or if supplier rejects it, posts `Dr Warranty Loss Expense [unit] / Cr Claim Stock`.

---

## 7. Inventory Valuation, FIFO Cost Layers & Multi-UOM

Verified against Codex's `ADO 5` mixed-cost proof (16 units split into 5 exact receipt layers):
* `uoms` & `product_uoms`: every product has 1 `base_uom` plus optional secondary UOMs (`pack`, `box`, `carton`) with exact rational `conversion_factor`. All stock ledgers and cost layers store `base_qty`.
* `inventory_cost_layers`: `(id, organization_id, warehouse_id, product_id, variant_id, lot_id, source_type, source_id, layer_date, qty_in_base, qty_remaining_base, unit_cost_minor, landed_cost_per_unit_minor)`
* `cost_layer_consumptions`: links every outbound movement (`SI`, `ADO`, `VC`, `ASM`, `CLM`, `Transfer`) to the **exact consumed cost layers** (FIFO or FEFO ordered, with `SELECT ... FOR UPDATE` row locking!).
* **Landed Cost Hook:** Adding freight/customs/clearing to a shipment creates `landed_cost_allocations` that increment `landed_cost_per_unit_minor` on the target cost layers (and auto-posts a COGS adjustment if any units from those layers were already sold).

---

## 8. Tax Engine & FBR-Ready Boundary

* **Active on Day 1:** Full regional tax rules (`GST`, `ADT`, `FED`, `WHT`, `GST Withheld`), **Filer vs Non-Filer** product rates, inclusive/exclusive pricing, tax groups, settlement-stage WHT (`VPW`) + `WHT Payments` voucher, and all **79 tax reports** (including IRIS **Annexure H1** & **Annexure J** exports).
* **Deferred (Zero-Rework Plug-in Ready):** Live FBR S.R.O. 709 / PRAL Digital Invoicing and FBR POS Tier-1 transmission are kept OFF initially (`organization.fiscal_mode = 'off'`), while schema columns (`ntn`, `stn`, `cnic`, `hs_code`, `tax_schedule`, `fbr_status`, `fbr_invoice_no`, `fbr_qr_payload`, `fbr_submitted_at`, `fbr_error_json`) and the `pg-boss` async outbox worker contract are built in so enabling live FBR later touches **only** the PRAL adapter worker.

---

## 9. Collapsing Octal's 399 Reports Into 22 Parameterized Engines

All **399 directory entries across 33 families** from [10-reports-catalog.md](file:///Users/zainzafar/Documents/Codex/2026-12-06/https-o1-octalaccounts-com-index-php-2/outputs/specs/10-reports-catalog.md) map cleanly onto **22 reusable SQL/CTE report engines** + a declarative `REPORT_REGISTRY` of presets:

| # | Core Report Engine | Octal Report Families Covered (~Count) |
|---|---|---:|
| 1 | `financial_statements_engine` (`accrual \| cash`) | P&L (Summary/Detailed), Income Statement, Balance Sheet, Periodic BS, Trial Balance (2-col & 6-col), Periodic TB, Expenses Nominal Summary (**23**) |
| 2 | `ledger_activity_engine` (`accrual \| cash`) | Nominal Activities, Journal Day Book, Nominal Accounts List (**5**) |
| 3 | `sales_register_engine` | Sales/Credits by Date/Customer/Product/Project/Invoice/FX/Recovery/Detail (**28**) |
| 4 | `receivables_aging_engine` | Unpaid/Part-Paid Invoices, Sales Recovery, Unallocated Receipts, Aged Debtors, Customer Balances/Activity/Variance, Customer PDCs (**23**) |
| 5 | `party_statement_engine` | Customer, Supplier & **Combined Customer+Supplier Statements** (Style 1, Style 2, Invoice Detail, Outstanding, Opening Balance) (**21**) |
| 6 | `order_pipeline_engine` | Sales Quotations, Sales Orders, Purchase Orders (By Date/Party/Status/Product/Closed/Pending/Overbilled/Rejected/Aged) (**38**) |
| 7 | `fulfillment_notes_engine` | GDN & GRN Registers + Pending-Invoice GDN / Pending-Bill GRN (By Date/Party/Product/Location) (**32**) |
| 8 | `purchase_payables_engine` | Purchase Bills/Credits, Unpaid/Part-Paid Bills, Supplier Payments, Unallocated Payments, Aged Creditors, Supplier PDCs (**30**) |
| 9 | `cash_bank_reconciliation_engine` | Bank Balances, Bank Activity (by Type/Group/Project), Receipts/Payments/Transfers, Reconciled/Unreconciled/Reconciliation, PDCs (**15**) |
| 10 | `inventory_stock_valuation_engine` | Products List, Price/Multi-Unit Lists, Stock Qty/Valuation (by Location/Batch), Opening Stock, Movement, Adjustments, Transfers, Fast/Slow/Aged Stock (**36**) |
| 11 | `serial_batch_warranty_engine` | Serial Stock/Trace/Sales/Reconciliation + **New:** Shelf-Warranty Expiry Alerts, Customer Claims & Supplier RMA Ledger (**4 + New**) |
| 12 | `landed_cost_lc_engine` | Landed Cost Detail, Letter of Credit Statement (**2**) |
| 13 | `tax_compliance_engine` (`GST \| ADT \| FED`) | Sales/Purchase Tax Details, Summaries (Date/Party/Rate/Annual/Schedule), GST Return, Withheld, Rate Lists, **IRIS Annex H1 & J** (**37**) |
| 14 | `wht_compliance_engine` | Customer & Supplier WHT Deductions, FBR WHT Payments, Advance/Deduction Summaries (Date/Party/Month/Rate), WHT Rate List (**22**) |
| 15 | `workforce_commission_engine` | Salesperson Summary/Detail, Commission Statement/Payable, Target vs Actual, Performance, Coverage, Pipeline, Top Performers (**10**) |
| 16 | `projects_accounting_engine` | Project Listing, Nominal Activity, Project P&L, Payments, Receipts, Cash Flow (**7**) |
| 17 | `manufacturing_costing_engine` | Assembly Jobs List, Job Cost Summary/Detail by Finished Product, Material Qty Details, Assembly Nominal Activity (**7**) |
| 18 | `budget_variance_engine` | Budget Income Statement, Budget P&L, Comparative P&L & Project Budget Variance (**4**) |
| 19 | `fixed_assets_engine` | Asset Register/Details, Depreciation Details/Journals, Disposal Details/Journals (**6**) |
| 20 | `analytical_crosstab_engine` | All **63 Analytical datasets** (12-month columns + annual total + selectable Measure 1 & Measure 2 across Sales, SO, Bills, PO, Bank, Inventory, Management) (**63**) |
| 21 | `governance_audit_engine` | Log List Report, User List (**2**) |
| 22 | `business_unit_settlement_engine` *(New)* | **Division P&L, Division Cash Collected (Pro-Rata/Waterfall), Division AR Aging, Shop Cashbox Owes Division X, Inter-Division Clearing** (**New**) |

---

## 10. Updated 4-Wave Parallel Execution Plan & Budget

**Updated Total Active Agent-Hours:** **~475–595 agent-hours** *(midpoint **~530h**)* · **Human Steering/Review:** **~95–130h** · **Calendar:** **6–8 weeks** (at ~20h/wk) or **~3 months** (at ~12h/wk).

| Wave | Scope | Agent Hours | Parallel Lanes |
|---|---|---:|---|
| **Wave 1 — Core Books, Khata UX & Both Differentiators** | Clean monorepo bootstrap + Better Auth/Multi-Tenant RLS + Immutable Ledger Core (221 COA, FIFO cost layers, 3-way PO/SO, Dual-Currency/Dimension hooks) + Sales/Purchases/Banking/PDC/Reconciliation + **Differentiator #1 (Multi-Business-Unit Pro-Rata Tranches + Clearing)** + **Differentiator #2 (Dual-Clock Shelf-Warranty, Lot Expiry & Claims/RMA)** + **Easy Khata × Linear Dual-Lens UI** | **210–265h** | **Opus 5.5** (Ledger/FIFO/Tranche/Claims core) · **Neon** (Design system + Khata & ERP UI + browser QA) · **Sonnet 5.5** (Sales/Purchases/Banking/Tests) · **Codex GPT-6 Sol** (PR & invariant gate) |
| **Wave 2 — Tax Depth, POS, Multi-Currency & Governance** | GST/ADT/FED/WHT + Filer/Non-Filer + IRIS Annex H1/J + FBR-ready outbox + Offline-capable Thermal POS + Multi-Warehouse/Transfers/Multi-UOM/Barcode-QR Labels/Bulk Actions + 148-Currency FX & Revaluation + Dynamic 124-row RBAC/Approvals/Per-User Lock Dates & Guardrails/Audit/2FA/Task Center | **115–145h** | 3 parallel Neon DB-branched build lanes + Codex review lane |
| **Wave 3 — Manufacturing, Imports, Assets, Projects, Budgets & Workforce** | Multi-level BOM & Assembly Costing + Landed Costs & LC + Fixed Assets & Depreciation + Projects + Budgets & Variance + Workforce Commissions/Targets + Recurring Templates (`pg-boss`) & Missed Recurrence + Vehicles | **75–95h** | 3 parallel build lanes + Codex review lane *(backed by on-demand daily Codex live Octal checks on unlocked add-ons)* |
| **Wave 4 — All 399 Reports (22 Engines), Portal, Integrations & SaaS Hardening** | All 22 SQL report engines + 399 presets + strict-Excel/PDF exports + Role Dashboards + Live Khata Share Link & Customer Portal + Public REST API (Scalar/OpenAPI) + Shopify/WhatsApp/Email/SMS/Online Payments + SaaS Plans/Entitlements + Octal Data Migration Importers + Accounting Fuzz/Property Tests | **75–90h** | 3 parallel build lanes + Codex full-repo security & accounting audit |

---

## Next Step (Before Writing Code)

1. **Review & sign off on this spec** — or forward it straight to **Opus 5.5 + Codex GPT-6 Sol** for one adversarial review pass on the ledger, Pro-Rata rounding, late-claim Inter-Division Clearing, and PostgreSQL RLS isolation rules.
2. Once signed off, **Wave 1 Day 1** bootstraps the clean monorepo (`pnpm` + Hono + Zod-OpenAPI + Drizzle/Neon + Better Auth + `pg-boss` + React 19/Tailwind v4/shadcn) inside a dedicated project workspace and ships the immutable Ledger Core + `tezaccount` port first.
