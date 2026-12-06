---
name: encode-rule
description: Use when a coding agent or developer repeats the same mistake, violates a documented convention in AGENTS.md or CLAUDE.md, or when a post-mortem reveals a bug class that prose instructions failed to prevent.
metadata:
  version: "1.0.0"
---

# Encode Rule

Turn recurring mistakes into hard mechanical checks, then delete the redundant prose. Prose rules in `AGENTS.md` are probabilistic and degrade under context pressure; types, linters, database constraints, and tests enforce at 100%.

## Enforcement Ladder (Pick the Highest Feasible Rung)

Always enforce at the strongest layer that fits the bug class:

1. **Type system:** strict `tsconfig` flags, discriminated unions, branded types, `satisfies`, `noImplicitAny`.
2. **Database invariant:** `NOT NULL`, `UNIQUE`, `CHECK`, foreign keys, `FORCE RLS`, immutability/terminal triggers.
3. **Static check / lint script:** ESLint rule or fast repo script (`scripts/check-*.mjs`) wired into `pnpm lint` and pre-commit/CI.
4. **Automated regression test:** deterministic unit, property, or integration test proving the invariant.
5. **Prose in `AGENTS.md`:** ONLY for genuine judgment calls that cannot be checked mechanically.

## Mandatory 4-Step Execution

1. **Reproduce the failure (RED).** Create or point to a concrete snippet or scenario that triggers the repeated mistake.
2. **Implement the mechanical check.** Add the constraint at the highest rung on the ladder above and wire it into the repo's default check command (`pnpm check` / `lint` / `test` / CI / hook).
3. **Prove it blocks and passes (RED -> GREEN).** Run the check against the failing reproduction to confirm it fails loudly with a clear fix message, fix any existing repo violations, and re-run to confirm green.
4. **Subtract the redundant prose.** Delete or trim the matching prose rule from `AGENTS.md` or `CLAUDE.md` so the check owns the enforcement and the prompt stays lean. Keep at most the single command name if it is not already listed.

## Rationalization Table

| Excuse | Reality |
|---|---|
| "Add a BOLD warning in `AGENTS.md` so agents stop doing it" | Louder prose still fails under context pressure and bloats every future prompt. |
| "Keep the prose rule alongside the new linter just in case" | Duplicate prose wastes tokens and drifts out of sync with the actual check. Delete it. |
| "The linter config is obvious, no need to test it on a violation" | Misconfigured globs or ignored paths fail silently. Always prove RED before GREEN. |
