# Simplified Shop Flows Design

**Date:** 2026-12-09
**Status:** Draft, awaiting approval
**Supersedes:** navigation and RTL parts of `2026-12-06-tallymatic-v2-ui-ux-design.md`

## 1. Intent

Tallymatic was built to make accounts and business management simple for Pakistani traders, inspired by Octal Accounts. Today it does too much at once: 46 sections, 30 sidebar links, 15 "New" items, the same job reachable through 3 to 5 doors with different screens, and forms that show every field and engine term up front.

The first real user owns mobile, battery and accessory shops across 3 Branches. He manages suppliers, stock per Branch, customer and supplier balances, invoicing and balance sheets. Other businesses will use features he doesn't (manufacturing, FX, fixed assets, projects, workforce, PDC), so features stay, but out of sight until needed.

Users are shop owners and counter staff who are not accountants and not heavy readers.

## 2. Goals, non-goals, anti-goals

**Goals**
- Every daily job has one screen, reachable in 2 taps from Dashboard.
- Daily screens show only the fields the job needs; the rest is one click away.
- Common accounting-software words everywhere; engine terms only under Accounts.
- Stock per Branch is easy to see and move.
- Every list pages on the server with search, filters and totals.

**Non-goals**
- No rewrite of the ledger, settlement or stock engines; posting rules and invariants stay. The API grows only where §5.11 lists it.
- No deletion of features. Rare features are hidden, not removed.
- No new UI library (stay on `@headlessui/react` + Tailwind v4).

**Anti-goals (failure even if it works)**
- Renaming familiar terms to "friendlier" invented words.
- A Simple/Full mode switch that splits the app in two.
- Hiding a field a business actually needs with no way to find it.
- Any change to posted-journal immutability, idempotency or tenant scoping.

## 3. Constraints

- Canonical terms from `CONTEXT.md`: Branch, Business Unit, Khata, Claim, PDC, Nominal.
- Repo gates: 220 lines per file, `pnpm check`, money in `bigint` minor units, previews via `@tallymatic/accounting-core`.
- Locales: English and Roman Urdu only. Urdu script and RTL are removed.
- Fontec Distribution is live; no data is changed except through app flows.

## 4. Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. One door per job, familiar nav, rare features hidden by module and by need** | Builds on existing Smart Modules and API; most work is UI | **Chosen** |
| B. Simple / Full mode switch | Two UIs to maintain; users get stuck when a task needs the other mode | Rejected |
| C. Role-based menus only | Owner still sees everything; doesn't fix cluttered forms | Rejected (roles still filter on top of A) |
| D. Rewrite from scratch | Engine is sound (Trial Balance ties to the paisa); confusion lives in screens | Rejected |

An independent pass by Antigravity Neon reached the same shape; its picks are adopted where noted.

**Benchmark target:** DigiKhata/Khatabook-level ease on daily screens, with real double-entry accounting and full stock (Branches, batches, IMEI, warranty, claims) underneath, which those apps lack. Depth patterns come from Vyapar, Octal, TallyPrime and Busy; counter and multi-Branch patterns from Loyverse and Square. Round 1 adopted from them: action-first Dashboard, quick Expense, Cash/Credit toggle, inline balance/last rate/cross-Branch stock, inline add, post-save Print/WhatsApp/New, running Khata balance and reminders, blind Close Day, IMEI lookup, 2-question onboarding.

## 5. Design

### 5.1 Navigation

```
Dashboard
POS
Sales        Invoices · Receipts · Returns & Claims   (+ Quotations, Orders if on)
Purchases    Bills · Payments                         (+ Purchase Orders if on)
Inventory    Products · Stock Transfer · Adjustments  (+ Price Lists, Warranty, Manufacturing if on)
Khata        Customers | Suppliers
Accounts     Cash & Bank · Journals · Chart of Accounts · Tax   (+ PDC, FX, Fixed Assets, Projects if on)
Reports
```

- POS is top level and on by default for retail businesses (today it is off and nested under Sales).
- Top bar: **Branch switcher** (`Branch: Main ▾`, plus `All Branches` for owners), ⌘K, New, settings.
- Task Center becomes a badge on Dashboard.
- Settings keeps business, users and roles, Features (Smart Modules), Import from Octal, activity log.
- Mobile bottom bar: Dashboard · Khata · (+) New · POS · More (POS slot shows Inventory when POS is off).
- Staff have a **default Branch** (from `org_member_policies`); the app opens on it and shows a clear banner when they switch to another Branch.
- Roles filter nav, New and ⌘K. Hidden numbers show "Hidden for your role", never `0.00`.

### 5.1a Dashboard (action first)

```
Branch: Main ▾   Division: All ▾
┌ To Receive ───────┐ ┌ To Pay ──────────┐ ┌ Cash in Hand (Main) ┐ ┌ Today's Sales ┐
│ 1,790,889  green  │ │ 412,300   red    │ │ 84,500              │ │ 46,200 · 18   │
└───────────────────┘ └──────────────────┘ └─────────────────────┘ └───────────────┘
[+ Sale]  [+ Receive Payment]  [+ Purchase]  [+ Expense]
Needs attention: 3 overdue customers · 2 claims due · 1 offline sale · approvals
```

Cards open the matching Khata or Cash list. Charts move below the fold. Figures a role can't see show "Hidden for your role".

### 5.1b Expense (cash out)

One-tap `+ Expense` from Dashboard and POS: Amount, Paid from (current Branch cash drawer by default), Expense head (Rent, Electricity, Tea & Refreshment, Courier, Salary advance, Other; editable list mapped to nominals), optional note and photo. It posts a normal payment journal. Pay In (owner adds float) sits next to it in the Cash list.

### 5.2 One door per job

| Job | Today | After |
|---|---|---|
| Receive Payment | 5 doors, 2 screens (Record Receipt page, Khata drawer) | One drawer, opened from Khata, Invoices, Dashboard, ⌘K |
| Pay Supplier | Separate pages | Same drawer, supplier side |
| Returns & Claims | 4 doors in 2 menus | One flow, from an Invoice or Khata |
| Customers / Suppliers / Customer Ledger / Directory | 4 screens | Khata (Customers \| Suppliers) |
| Chart of Accounts / General Ledger | 4 doors, conflicting breadcrumbs | Accounts only |
| `masters`, `sales-pipeline`, `platform` routes | Orphans or duplicates | Redirect to canonical page |
| Batch Invoices | Separate entry | "Add another" on New Invoice |

Every door opens the same component; there is never a second UI posting the same API.

### 5.3 Form rules (every screen)

A field shows only if one of these is true:
1. The business turned it on (Smart Module).
2. The item, party or Branch needs it (e.g. warranty fields only for warranty-tracked items; Tax % only when the business has an NTN/STRN).
3. The user opened **More options**.

Defaults: today's date, current Branch, Cash, oldest bill first. Never pre-select a party, product or nominal.

Keyboard: `Enter` picks the highlighted option and moves to the next field; it never posts. `Ctrl+Enter` posts. `Save & New` keeps the party and clears lines.

No confirm dialog on normal posts. Server policy decides what is allowed; the UI never overrides it. Confirm only for exceptions the actor is authorized for: going over a credit limit (only users with override rights), a backdated entry, a reversal. Operations the server forbids (e.g. paying a non-overdraft account below zero) are blocked with a plain message, not confirmed. After posting, a small sheet offers `Print` · `WhatsApp` · `New` (WhatsApp never sends on its own).

Inline create: every party and product picker has `+ Add Customer` / `+ Add Supplier` / `+ Add Product` (name, phone or rate, Division) without leaving the form.

Buttons: `Post Invoice`, `Post Bill`, `Receive Payment`, `Pay Supplier`. Unsent Invoice/Bill forms keep a browser-local draft; server drafts stay only where they exist today (Quotations, Journals). No marketing subtitles, no engine badges.

**Receive Payment**
```
Receive Payment — Adil (Aljazeerah Mobiles)        Balance 329,634
Amount   [ 5,280 ]        Into  (•) Cash  ( ) Bank ▾
Settles oldest bills first   ▸ More options (pick bills, WHT, cheque, notes)
                                             [ Receive Payment ]
```

**New Invoice:** `Cash | Credit` toggle at the top (Cash fills the full amount as received into the drawer; Credit leaves received at 0), Customer, Date, lines (Product, Qty, Rate, Amount). Under the customer: their current balance and credit limit. On each line: stock at this Branch with the other Branches on hover/tap (`Main 12 · Shop 2 4 · Shop 3 0`) and the last rate sold to this customer. Scan or type an IMEI/serial to add the exact unit. Under More options: Due Date, Ref #, Notes, Discount, Tax, part payment.

**New Bill (Purchases):** Supplier, Branch (receiving), Date, lines (Product, Qty, Cost). Batch, Expiry, Warranty days appear per line only for tracked items. Linked PO, Supplier Invoice #, Expenses under More options.

**POS:** scan or search first, autofocus. One "Pay via" picker (Cash / Bank / EasyPaisa) instead of till + method. Change due shown. Card shows stock at current Branch. Offline is detected, not a button.

**Khata party page:** balance, timeline sorted newest first with a **running balance on every row**, buttons `Receive Payment`, `New Invoice`, `Statement`, `WhatsApp Reminder`. Receive Payment has a one-tap `Full balance`. Reminder text is polite, in English or Roman Urdu, previewed before sending. Khata search matches name, phone and account code. No warranty or supplier-claim KPIs on a customer page.

**Close Day (per Branch):** Open day with starting cash. During the day, cash sales, receipts, expenses and Pay In/Out update the expected amount. Close: staff enter the counted cash; with "blind count" on (default for clerks) they don't see the expected amount. Owner sees expected, counted and difference; the difference posts to a cash over/short account. A Z-report per day is kept.

**Returns:** find the original sale by invoice number, receipt scan, IMEI/serial or customer phone. Photo attachments are **deferred**: the `attachments` table has no upload/read API or storage yet.

### 5.4 Divisions (Business Units)

Owner confirmed: divisions are separate mini-businesses inside the shops, each with different partners. They need separate tracking **and** a combined view, because there is one owner. Divisions are a separate thing from Branches (locations) and from product categories. The whole split engine stays; only how it is shown changes.

- UI label is **Division** (common word); `Business Unit` stays the code/domain term.
- A product belongs to a Division, so invoice and bill lines get their Division automatically. No Division picker on the line; it shows as a small tag.
- Receive Payment splits automatically: bills are settled oldest first; within one bill the split across Divisions follows the Organization's payment split setting (`trancheDefaultMode`, proportional or by priority), wired into the drawer so preview and posted split always match and shows one plain line: `Panels 3,000 · Batteries 2,280`. Changing the split is under More options. The words "Allocation Mode", "Slice", "Waterfall" and "Exact Paisa Math" never appear outside Accounts.
- A **Division filter** sits next to the Branch switcher on Dashboard, Khata and Reports: `All Divisions` (combined, default for the owner) or one Division. Each Division gets its own P&L, cash and Khata balances for its partners.
- Inter-Unit Clearing stays automatic; it is visible under Accounts only.
- When an Organization has one Division, all Division tags and filters are hidden.

### 5.5 Branch and stock

Owner confirmed: 3 physical locations, each with its own stock. Fontec has 1 Branch today, so 2 more are added through Settings by the owner.

- Each Branch has one default stock location; stock lists show a column per Branch or a Branch pill bar (`All | Main | Shop 2 | Shop 3`).
- Stock Transfer: From Branch → To Branch, products + qty, showing `From: 12 → 7 · To: 0 → 5` per line, `Post Transfer`. Also launchable from a product row, or from an invoice line when this Branch is out but another has stock.
- Sales and Bills default to the current Branch's stock.
- The quarantine warehouse is kept and renamed **Claim Stock** (one per Branch when claims are on). Returned defective units go there automatically; it is never offered as a place to sell from.
- Warehouse is not a word users see; they see Branch stock and Claim Stock. Extra stock locations per Branch stay possible under Inventory settings.

### 5.6 Lists

One shared list pattern: search box first, server `limit`/`offset` paging with page numbers (existing `PaginationBar`); sorting and zero-filtering happen before paging, filter chips in the URL (`useUrlParam`), totals of the filtered set from the server, meaningful default sort (Khata: biggest balance first, zeros hidden; documents: newest first). Removes the hard caps (journals 50, bank ledger 500, audit 150, adjustments 50, labels 500). Bank ledger carries opening balance forward per page.

### 5.7 Reports

Up front: Who Owes Me (Aged Debtors), Who I Owe (Aged Creditors), Sales by Branch / Day, Stock Value by Branch, Profit & Loss, Cash Book. Everything else under "All Reports". Customer/Supplier filter actually applied by the engines.

### 5.8 Setup

Sign-up asks only two things: language (English / Roman Urdu) and one shop type preset (Retail shop with counter · Wholesale / credit trader · Mobile & electronics with warranty · Manufacturer · Other). The preset turns on the matching Smart Modules. Everything is changeable later in Settings → Features. A first-run checklist on Dashboard: add Branches, import from Octal, set credit days, invite staff.

### 5.9 Copy

Common accounting-software words. Dr/Cr, nominal codes, "Tranche", "Waterfall", "Slice", "Contra" appear only under Accounts. Contra Payment appears on a party page as "Settle against what we owe".

### 5.10 Round 2 additions (day-in-the-life walkthrough)

- **POS:** customer defaults to the Walk-in Customer account (a named walk-in party, not "the first customer"); optional phone for warranty. Scan IMEI/serial in POS. One-tap exact-cash `Charge` posts and resets the cart; Print/WhatsApp appear as a toast, not a modal. `Hold Cart`. Products out of stock here but in stock at another Branch show `0 here · Main 5` and a `Request from Main` action (creates a transfer request the sending Branch confirms).
- **Open / Close Day live in the POS header.** Opening POS prompts `Open Day` prefilled with yesterday's float. Close Day shows cash count (expected hidden for clerks), a confirm on the typed count, non-cash totals (EasyPaisa, bank) for checking, and `Leaving as float` vs `Handed to owner`. Unclosed days and cash differences appear in Dashboard "Needs attention".
- **Returns & claims from POS header:** IMEI lookup shows warranty expiry; actions `Swap` (scan the replacement unit), `Refund`, `Credit to Khata`.
- **Expenses and Divisions:** Branch expenses default to the organization's shared Division (Fontec: "General / Main") and show as "Shared overhead" in Division reports.
- **New Bill (Purchases):** `Credit | Paid` toggle at the top (same as Invoice). Supplier Bill # and photo visible, not under More. Serialized lines show `Scan IMEIs (0/Qty)`.
- **Stock Transfer:** batch/IMEI picker on tracked lines; `Print / WhatsApp slip`.
- **Payments:** `Cash | Bank | Cheque` is a top-level choice in Receive Payment and Pay Supplier; Cheque shows Cheque # and Date inline. A future date shows "Post-dated cheque" and never posts to the bank today.
- **Dashboard:** with All Branches selected, a 3-row Branch strip (Cash, Today's Sales, Cash difference). Org-wide cards are labelled "All Branches".
- **Division P&L:** one report with a column per Division plus "Shared / Unassigned" and Total; Cash/Accrual toggle; Excel/CSV export. Same for Trial Balance filters.
- **Bank reconcile:** statement closing balance, tick to clear, difference bar that must reach 0, inline bank charge entry, CSV statement import.
- **Tax:** FBR annexes live in Accounts → Tax (linked from Reports). GST features gate on STRN; withholding on NTN. Missing NTN/CNIC on parties flagged before export.

### 5.11 Backend work this design needs (from GPT-6.1 Sol review)

Each is tenant-scoped, idempotent where it moves money or stock, and never mutates posted journals.

1. **Branch-aware posting:** invoices, bills, POS and stock adjustments resolve the stock location from the Branch server-side (validated same-Organization, included in the idempotency payload). Today invoices default to Main's warehouse and bills hard-code the default Branch.
2. **Branch drawer vs Division cashbox — decided (Neon xhigh, Option A):** all cash collected at a Branch lands in that Branch's drawer nominal (`businessUnitId: null`); each Division's share is recorded in Inter-Unit Clearing (existing shared-till path). Business Unit `defaultCashAccountId` is no longer a receipt override; it becomes the optional destination of a **Settle Division Cash** action (4-line clearing settlement). Close Day counts one nominal. Changes: tranche journal/slice writer/plan, POS checkout (Branch + drawer), claim cash refunds, `branches.default_cash_account_id`, new settlement endpoint.
3. **Branch-aware claims:** Claim, Sales Credit Note, swap and Supplier RMA resolve that Branch's Claim Stock / sellable stock instead of the org-wide quarantine default.
4. **Close Day subsystem:** new `cash_days` aggregate (Branch, date, opening, counted, expected, status), one open day per Branch (unique constraint), atomic idempotent close posting the over/short journal, a posting cutoff, Z-report read API.
5. **IMEI/serial:** capture on purchase receipt, tenant/Branch-scoped lookup, pin the sale line to the lot holding that serial, persist on the invoice line, lookup for returns.
6. **Filters:** `branchId` and `businessUnitId` params on Dashboard, Khata and report queries, with scoped totals and query keys; per-location stock in product search.
7. **Branch provisioning and staff default Branch:** create Branch transactionally with its stock location, Claim Stock and cash account; add `defaultBranchId` to member policy and its API.
8. **Session and masking contract:** `/api/session` returns permissions, `canViewBanks`, `isOrgAdmin`; masked figures return `null` (nullable DTO types) instead of `0`.
9. **Khata sort:** balance sort and zero filtering done in SQL before paging.

## 6. Delivery order

1. Hotfix: restore `lg:ps-64` on `<main>` in `sidebar-layout.tsx`.
2. Money-safety P0s in parallel (mostly API): POS idempotency and offline queue, cash-basis P&L, bank ledger opening, report party filter, FBR Annex guards, Octal import gate, security headers, shell over-fetch.
3. Remove Urdu script / RTL.
4. New nav, Branch switcher, role filtering.
5. One-door flows (Receive Payment drawer first), with Enter/pre-select/confirm fixes built in.
6. Form rules per screen (Invoice, Bill, POS, Khata).
7. Shared list pattern and paging.
8. Setup questions and Reports front page.

Each step ships on its own and passes `pnpm check` (and `RUN_PG_TESTS=1` where it touches posting).

## 7. Decisions from the builder review

Calls marked *(my call)* were made by Claude and are open to the owner's correction.

1. **Money-safety P0s:** exact defects and acceptance criteria are P0-04, 07, 08, 09, 12, 13 and P1-Q/P1-R in the audit (`opus-prelaunch-audit/FINAL_REPORT.md`, section 2 and Phase 1 exit criteria). The plan links each fix to its audit id. Cash-basis P&L: cross-division stock lines on imported invoices hit the unbalanced fallback in `cash-basis-scaler.ts:131-163`. Octal import: Commit stays disabled until Validate passes on the same payload hash, plus a server guard against a second opening JN. FBR Annex: exclude opening-balance documents, require a tax period, block export and the GST label when NTN/STRN is empty.
2. **POS offline sale that fails on sync** *(my call)*: kept in a "Needs attention" list on the POS screen with the reason; the user fixes and retries or cancels it. Never auto-discarded, never force-posted.
3. **Tranche split mode** *(my call)*: keep honouring `organizations.trancheDefaultMode`. Show it in Settings as "Payment split: proportional / by priority".
4. **`divisions` Smart Module** *(my call)*: retired as a nav gate. Division tags and filters show when an Organization has more than one Business Unit. Khata is always visible.
5. **Smart Module defaults** *(my call)*: add `quotations`, `orders`, `purchaseOrders`, `pdc` keys. Existing orgs get every key **on**, so nothing they use disappears; new sign-ups get defaults from the setup questions. Fontec also gets POS turned on.
6. **Where features without a nav line live** *(my call)*:
   - Barcode Labels: an action on Inventory → Products.
   - Stock locations (warehouses): Inventory → Settings.
   - Transfers between bank/cash, Contra, Reconcile, Cheque Printing: tabs inside Accounts → Cash & Bank.
   - Workforce (Employees, Targets, Recurring): its own nav item under Accounts when the module is on.
   - Integrations (Shopify, API, WhatsApp queue) and Plan: Settings.
7. **Roles** *(my call)*: `/api/session` returns the fine-grained permission list plus `canViewBanks` and `isOrgAdmin`; nav, New and ⌘K filter on `resource:view` / `resource:add`. Hidden figures come back from the API as `null` and render as "Hidden for your role". Scope is limited to the flags that already exist (cost/margin, banks).
8. **Returns & Claims** *(my call)*: one drawer that asks "Return to stock" (Sales Credit Note) or "Faulty item / claim" (Claim → Claim Stock; only when the Warranty module is on). The list has two tabs reusing existing queries. Supplier RMA lives with Claim Stock under Inventory; supplier returns stay under Purchases.
9. **Cheque in Receive Payment / Pay Supplier** *(my call)*: a cheque dated today posts as a normal bank receipt. A future-dated cheque, with PDC on, creates a PDC (`POST /api/banking/pdcs`) that posts when cleared. This also fixes audit P0-10.
10. **Urdu removal** *(my call, following the earlier decision to keep English + Roman Urdu)*: remove Urdu script from the app, PDFs and report i18n. Migrate stored `ur` locale to `roman` and the `urdu` invoice template to the bilingual Roman template.
11. **Paging** *(my call)*: 11 lists already page with `limit`/`offset` + total and `PaginationBar` (commit `323897f`). Every other list (bank ledger, products, adjustments, returns, audit log, reports, warehouses, claims) moves to the same pattern; hard caps are removed and totals come from the server. Typing in Khata search includes zero-balance parties.
12. **Branch per stock location** *(my call)*: creating a Branch auto-creates its default stock location and Claim Stock. Fontec's existing "Main Shop Stock" links to Main Branch.
13. **Cash drawer per Branch** (owner confirmed): each Branch has its own cash account; POS, Receive Payment and Close Day default to the current Branch's drawer.
14. **Branch switcher scope** (owner: decide later): for now every user sees all Branches; the switcher sets the default Branch for new documents and filters Stock, Sales/Purchase lists, Dashboard sales and cash. Khata balances stay org-wide. Nothing in this phase may block adding server-side `allowedBranchIds` enforcement later.

## Deferred

- **Per-Branch staff restriction:** enforce `org_member_policies.allowedBranchIds` on API reads/writes so Shop 2 staff see only Shop 2. Revisit before inviting branch staff. Reason deferred: it touches most modules' queries.

## 8. Left to the builder

- Component boundaries and file splits under the 220-line rule.
- Exact copy per key in EN and Roman Urdu.
- How the shared list pattern is parameterized per screen.
- Migration of existing routes to redirects.
