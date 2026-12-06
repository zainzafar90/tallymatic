---
name: architect
description: Use before writing implementation code for a new feature, subsystem, module boundary, or structural refactor when you need to design types, caller ergonomics, data ownership, and reversibility boundaries before committing to tables, routes, or internals.
metadata:
  version: "1.0.0"
---

# Architect

Design from the outside in, in real types and call sites, before writing implementation or routes. Good architecture makes illegal states unrepresentable, isolates side effects at the edges, and invests rigor only in one-way doors.

## Required Design Order

Produce these five sections in order before creating implementation files:

### 1. Call-Site Sketch (Usage First)
Write 2 to 4 concrete caller snippets showing how real consumers (UI action, background worker, report query, reversal path) will invoke the subsystem. Never start with DB columns or HTTP endpoints.

### 2. Core Types & Unrepresentable Illegal States
Define the domain types in code:
- Use discriminated unions so state-dependent fields cannot be `null` or mismatched (for example, `status: 'cleared'` requires `settlementId: string`; `status: 'received'` forbids it).
- Use domain value types for precision-critical values (`bigint` minor units, branded IDs, explicit ISO dates) instead of raw `number` or loose `string`.

### 3. Pure Core vs Side-Effect Shell
Split the design explicitly into:
- **Pure core (zero I/O):** validation, math, state transitions, and declarative side-effect intents.
- **I/O shell (thin boundary):** locking, persistence, ledger/queue writes, and external calls inside one transaction.

### 4. One-Way Doors vs Two-Way Doors
Classify every major decision explicitly:
- **One-way doors (lock now, high rigor):** persisted schema shapes, accounting/money representation, multi-tenant isolation, unique constraints, public wire contracts, terminal state semantics.
- **Two-way doors (keep cheap, defer polish):** internal file splits, helper names, UI layout tweaks, private route paths.

### 5. Minimal First Slice
Define the smallest end-to-end vertical slice that proves the boundary under real tests before building secondary screens or options.

## Rationalization Table

| Excuse | Reality |
|---|---|
| "Start with the DB table and REST routes to move fast" | Routes and nullable columns bake in weak invariants that every caller has to work around forever. |
| "A nullable `paymentId` is simpler than a discriminated union" | Nullable fields let illegal states compile and slip into production bugs. |
| "Put persistence and state rules in one service method" | Mixing I/O with domain rules makes exhaustive testing slow and encourages hidden side effects. |
