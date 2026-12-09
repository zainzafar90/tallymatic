# Overnight Decisions (for owner review)

Decisions made while the owner was asleep, 2026-12-09. Each is reversible; say which to change.

1. **Branch cash vs Division cashbox:** cash lands in the Branch drawer; Division shares tracked by Inter-Unit Clearing; owner settles partners with one "Settle Division Cash" action. (Neon xhigh recommended; design §5.11.2.)
2. **Agent worktrees started from `main`**, so each lane's commit is cherry-picked onto `simplified-shop-flows`.
3. **3 Postgres tests looked broken but aren't:** they read `DATABASE_AUTH_URL`, which defaults to the shared `tallymatic` DB. Lane runs must set `DATABASE_AUTH_URL` to the lane DB too; then the suite is green.
7. **Octal import:** no "force" override for a second opening import (409 `OPENING_ALREADY_IMPORTED`); cutover date must be entered.
8. **Tax annex:** period (from/to) now required; products without HS code show `MISSING`; export disabled without NTN/STRN; PDFs say "Tax" (not GST) when unregistered. Buyer NTN and rate not printed yet.
9. **Security headers:** HSTS, nosniff, X-Frame-Options DENY, Referrer-Policy, frame-ancestors 'none', `no-store` on `/api/*`. Full CSP skipped (inline styles + Google Fonts need review).
10. **Pre-filled pickers:** cleared everywhere found, including PO, supplier credit/payment and FX drawers. Pay Supplier: Cash pays from cash; Bank/IBFT/Cheque must pick a bank account. Quotation workbench still has a `230901` fallback (untouched).
11. **Quick Expense heads:** Salary advance removed (it isn't an expense). The seeded chart only has "Shop Rent & Utilities", so Rent and Electricity map there; Tea, Courier and Other are hidden until matching expense accounts exist. **Want me to add those expense accounts to the chart?**
12. **Navigation:** Task Center moved to the Settings menu; Warehouses under Settings; banking sub-views are tabs in Cash & Bank; Workforce has Employees · Targets · Recurring tabs. ⌘K finds customers, suppliers and products, not document numbers yet (needs an API).
13. **Smart Modules:** new keys (quotations, orders, purchase orders, PDC) default ON for existing orgs, so nothing disappears.
14. **Receive Payment:** Cash | Bank | Cheque at the top; Bank/Cheque must pick a bank. A post-dated cheque can't carry WHT or bill picks (they apply oldest-first when cleared). Full balance = net balance after unapplied credits. After a lost response it retries the exact same request until you press "Start over".
15. **Onboarding:** sign-up asks language + shop type; "Business Unit Label" removed (first Division = "General"). Presets: Retail → POS; Wholesale → quotes/orders/POs, POS off; Mobile & electronics → POS + warranty; Manufacturer → manufacturing.
16. **Stock Transfer:** base unit only (UoM picker dropped). Multiple lines post one by one, each idempotent.
17. **Bank ledger:** real paging, 50 rows per page, each page shows its own opening and closing.
19. **Invoice / Bill toggle defaults to Credit** (not Cash) so nothing is recorded as paid by accident. Cash posts the full amount into the cash drawer; Bank needs an explicit bank account. Clicking the "last rate" hint fills the rate. Discount and Tax stay per line, under More options.
20. **Staging sign-in:** production users were copied into staging, but I can't sign in as you. For browser testing I created a separate test login on staging only (never on production).
21. **Double-click guard:** the shared posting hook now ignores a second submit while the first is in flight (all 14 posting forms).
22. **Staging test data:** browser tests posted 6 expenses (EP-MAIN-2627-0001..0006, 10 each, "UAT test") and 1 receipt (SR-MAIN-2627-0005, 10) on staging only.
23. **Not pushed:** branch `simplified-shop-flows` is local only (not pushed to GitHub). Production (tezaccount.com) was never deployed or changed.
24. **Known leftovers:** cost-hidden users' bank ledger still scans hidden-entry ids unpaged (performance only); `/api/shell/summary` returns an expiring-lot count to all members by design; a stock transfer drawer closed mid-retry forgets its pending key.
18. **Khata:** biggest balance first, zero balances hidden (chip to show; search includes them). Running balance is a new ledger timeline above the existing invoice/receipt feed.
4. **Cash-basis P&L:** each side of an unbalanced Division subset is scaled by the same settled ratio (keeps totals equal; possible 1-paisa rounding per subset). Cash toggle stays visible.
5. **Report party filter:** tax/WHT engines reject a party filter with 400 instead of ignoring it (filter not built for them yet).
6. **POS:** editing a cart after a failed attempt and retrying returns 409 (idempotency kept strict); Clear Cart starts a fresh sale.
25. **POS Credit (Khata):** named customers can buy on full or partial credit at POS (`saleType: 'credit'`); walk-in / blank customer stays paid-only. Cash remains default; credit checks the customer's credit limit (`0` = unlimited, matching New Invoice) with manager/owner override gated by `credit_limit_override:approve` and `restrictAboveCreditLimit`. Credit sales are disabled while offline because credit limits cannot be verified offline and failed queued sales would leave stock out with nothing on the khata. Definitive 4xx checkout rejections clear the frozen payload while keeping `clientOfflineId` so the cashier can adjust and retry without double-posting.
