# Overnight Decisions (for owner review)

Decisions made while the owner was asleep, 2026-12-09. Each is reversible; say which to change.

1. **Branch cash vs Division cashbox:** cash lands in the Branch drawer; Division shares tracked by Inter-Unit Clearing; owner settles partners with one "Settle Division Cash" action. (Neon xhigh recommended; design §5.11.2.)
2. **Agent worktrees started from `main`**, so each lane's commit is cherry-picked onto `simplified-shop-flows`.
3. **3 Postgres tests fail on untouched `main` too** (Better Auth sign-up FK, onboarding CRUD, quotation workbench). Treated as pre-existing, not fixed tonight.
4. **Cash-basis P&L:** each side of an unbalanced Division subset is scaled by the same settled ratio (keeps totals equal; possible 1-paisa rounding per subset). Cash toggle stays visible.
5. **Report party filter:** tax/WHT engines reject a party filter with 400 instead of ignoring it (filter not built for them yet).
6. **POS:** editing a cart after a failed attempt and retrying returns 409 (idempotency kept strict); Clear Cart starts a fresh sale.
