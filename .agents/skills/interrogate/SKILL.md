---
name: interrogate
description: Use when stress-testing a spec, architecture plan, financial or security-critical diff, or high-stakes PR before building or shipping, especially when you need an adversarial pass to uncover hidden assumptions, race conditions, data-corruption paths, or spec drift.
metadata:
  version: "1.0.0"
---

# Interrogate

Cross-examine a design, spec, or diff with the explicit goal of breaking it. Do not soften findings, praise the code, or offer vague suggestions like "consider adding more tests." Every claim must either point to a concrete failure trace or be dropped.

## Attack Sequence

Run all five checks in order against the target diff or spec:

1. **Attack the premise.** Before reviewing lines, ask if the operation itself models the wrong domain action (for example: mutating a posted financial record instead of posting a reversing document, or caching mutable state that should be derived).
2. **Trace coupled side effects.** List every related aggregate or invariant touched or *omitted* by this change (payments, inventory/COGS layers, balances, audit trails, locks, background jobs). Flag any path that updates one table while leaving coupled state orphaned.
3. **Break concurrency, retries, and ordering.** Simulate two simultaneous callers, a mid-flight failure between writes, and a network retry after commit. Verify atomicity, locking, idempotency, and state-transition guards.
4. **Attack trust and tenant boundaries.** Check authorization, tenant/org scoping (`WHERE organization_id = ...` / RLS), input shapes, empty/zero/negative edge cases, and lock-date or period constraints.
5. **Check spec and parity drift.** Compare behavior against the originating spec, ADRs, or reference system. Flag any silent divergence that is not explicitly documented.

## Required Output Contract

Output exactly three sections in this order:

### 1. Proven Blockers
Numbered list. Each item MUST contain:
- **Location:** `file:line` or exact section of the spec.
- **Failure trace:** exact inputs or sequence of events that breaks the system (step 1 -> step 2 -> corrupt state).
- **Minimal fix:** the concrete structural change that closes the bug.

### 2. Premise & Coupled-State Gaps
Bulleted list of design assumptions or omitted side effects (stock, payments, audit, downstream contracts) that fail under real usage, with concrete scenarios.

### 3. Open Questions / Verified Safe
Only questions that cannot be answered from the code/spec, plus 1-line confirmations of critical invariants you explicitly checked and found sound.

## Rules

- **Read-only.** Never edit files during an interrogation unless asked afterward.
- **No filler.** Zero compliments, zero "looks good overall", zero speculative style nitpicks.
- **No unverified claims.** If you did not trace a path in the code or spec, label it unverified instead of guessing.
