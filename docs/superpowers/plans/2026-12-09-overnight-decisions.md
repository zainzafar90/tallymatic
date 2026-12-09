# Overnight Decisions (for owner review)

Decisions made while the owner was asleep, 2026-12-09. Each is reversible; say which to change.

1. **Branch cash vs Division cashbox:** cash lands in the Branch drawer; Division shares tracked by Inter-Unit Clearing; owner settles partners with one "Settle Division Cash" action. (Neon xhigh recommended; design §5.11.2.)
2. **Agent worktrees started from `main`**, so each lane's commit is cherry-picked onto `simplified-shop-flows`.
3. **3 Postgres tests looked broken but aren't:** they read `DATABASE_AUTH_URL`, which defaults to the shared `tallymatic` DB. Lane runs must set `DATABASE_AUTH_URL` to the lane DB too; then the suite is green.
7. **Octal import:** no "force" override for a second opening import (409 `OPENING_ALREADY_IMPORTED`); cutover date must be entered.
8. **Tax annex:** period (from/to) now required; products without HS code show `MISSING`; export disabled without NTN/STRN; PDFs say "Tax" (not GST) when unregistered. Buyer NTN and rate not printed yet.
9. **Security headers:** HSTS, nosniff, X-Frame-Options DENY, Referrer-Policy, frame-ancestors 'none', `no-store` on `/api/*`. Full CSP skipped (inline styles + Google Fonts need review).
10. **Still pre-filling first item (follow-up):** PO drawer, supplier credit/payment drawers, FX drawer, inline-receipt bank fallback.
4. **Cash-basis P&L:** each side of an unbalanced Division subset is scaled by the same settled ratio (keeps totals equal; possible 1-paisa rounding per subset). Cash toggle stays visible.
5. **Report party filter:** tax/WHT engines reject a party filter with 400 instead of ignoring it (filter not built for them yet).
6. **POS:** editing a cart after a failed attempt and retrying returns 409 (idempotency kept strict); Clear Cart starts a fresh sale.
