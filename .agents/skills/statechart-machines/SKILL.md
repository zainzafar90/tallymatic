---
name: statechart-machines
description: Use when designing, implementing, or reviewing stateful domain lifecycles, status enums, multi-step approval, payment, order, cheque, or claim workflows, or fixing illegal state transitions, double-posting bugs, or concurrent status race conditions in TypeScript and PostgreSQL.
metadata:
  version: "1.0.0"
---

# Statechart Machines

Encode stateful lifecycles as pure, event-driven finite state machines verified by BFS state-space exploration and enforced atomically in PostgreSQL. Never manage lifecycles with scattered booleans or inline `if (row.status === ...)` checks.

## When to Use

- Any aggregate with 3+ statuses or irreversible terminal states (journals, invoices, orders, cheques, claims, transfers, jobs).
- Bugs involving double-posting, stale status overwrites, or illegal state jumps under retries or concurrency.
- Skip for simple active/archived toggles with zero side effects or invariants.

## Required 4-Layer Contract

Build every stateful entity with all four pieces in order:

### 1. Pure event-driven machine (`<entity>.machine.ts`, zero I/O)
Define `State`, `Event`, `GuardContext`, `terminalStates`, and a transition map `(state, event, ctx) -> { from, to, event, effects } | InvalidTransitionError`.
- Never use raw `from -> to` string lists without named events and guard predicates.
- Expose `transition(state, event, ctx)` and `getAllowedEvents(state, ctx)` so API handlers and UI controls share one source of truth.
- Compute derived statuses (like `approved | partially_paid | paid`) deterministically from numeric invariants (`balanceDueMinor`), never from caller guesswork.

### 2. BFS model check and exhaustive matrix tests
Every machine test suite runs:
1. **Exhaustive `(state x event)` matrix:** every allowed edge succeeds and every forbidden `(state, event)` throws `InvalidTransitionError`.
2. **BFS state-space check (`checkStatechart`):** starting from initial state(s), explore every reachable state and verify zero unreachable states, zero deadlocks, absorbing terminal states, and domain invariants (returning the shortest counterexample trace on failure).
3. **Mermaid `stateDiagram-v2` export** generated directly from the transition table.

### 3. Atomic PostgreSQL transition handler
Inside one database transaction:
1. Check `idempotency_keys` on `(organization_id, scope, idempotency_key)` first and replay the stored response on network retries instead of returning a false `409`.
2. Lock the target row(s) with `SELECT ... FOR UPDATE` (plus child rows in deterministic ID order).
3. Call `transition(row.status, event, ctx)`. Never duplicate status checks inline.
4. Persist with compare-and-swap: `UPDATE ... SET status = $next WHERE id = $id AND status = $from` (0 rows updated rolls back with `409 Conflict`).
5. Commit side-effect rows (ledger entries, stock moves) and the idempotency record in the same transaction.

### 4. PostgreSQL terminal and consistency guards
Add a `BEFORE UPDATE OR DELETE` trigger blocking exits from terminal states (`cleared`, `reversed`, `settled`, `void`, `stopped`) and `CHECK` constraints coupling status to numeric invariants (`status = 'paid'` requires `balance_due_minor = 0`).

## Rationalization Table

| Excuse | Reality |
|---|---|
| "A `Record<Status, Status[]>` map is enough under a deadline" | Raw status lists hide event intent, skip guards, and drift from service code. |
| "Conditional `UPDATE ... WHERE status = ...` handles retries" | Retries after commit get a false `409` without `idempotency_keys` replay. |
| "App code already checks terminal states, skip DB triggers" | Migrations, scripts, or new routes bypass app code. DB triggers make corruption impossible. |
| "Two or three unit tests cover the happy path" | Cherry-picked tests miss unreachable states, deadlocks, and illegal edges. Run BFS plus the full matrix. |

## Red Flags

- Scattered `isPaid`, `isApproved`, or `isVoided` booleans instead of one status union.
- Inline `if (row.status === 'presented')` inside a service instead of calling `transition()`.
- Hardcoded UI button visibility conditions instead of `getAllowedEvents(row.status, ctx)`.
- Status updates committed without `FOR UPDATE`, compare-and-swap, or idempotency replay.
