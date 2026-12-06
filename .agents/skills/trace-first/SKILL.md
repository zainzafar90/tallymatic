---
name: trace-first
description: Use before modifying, removing, or debugging unfamiliar code, build scripts, migrations, configs, or constraints when a workaround or deletion is requested or when you do not yet know why an existing safeguard or behavior exists.
metadata:
  version: "1.0.0"
---

# Trace First

Read the code path and its history before proposing edits or deletions. Never guess why a strange line exists and never patch a symptom before proving the root cause.

## Mandatory Read-Only Pass (Before Any Edit)

Complete all four steps read-only before proposing a change:

1. **Trace the execution path (`How`).** Follow the exact runtime flow from entry point (CLI script, route, hook, job, component) through every called function, config file, and database query. Cite exact `file:line` anchors.
2. **Excavate the rationale (`Why`).** Run `git log -p -S "<symbol-or-line>"`, `git blame`, and search `docs/`, ADRs, `AGENTS.md`, and tests to learn *why* the code or constraint was added. Check whether it guards a past incident.
3. **Find every consumer.** Search the whole repo (CI workflows, Dockerfiles, `package.json`, docs, tests) for every place that invokes or relies on the target behavior.
4. **Separate facts from hypotheses.** List what you directly observed in files, git history, or command output separately from anything inferred or unverified.

## Required Output Before Proposing a Fix

Present a compact trace summary with four parts:
- **Observed path:** `entry -> call -> persistence` with `file:line` citations.
- **Why it exists:** commit SHA, ADR, or test proving the constraint (or explicitly note `No history found`).
- **Affected consumers:** exact files/workflows that depend on it.
- **Root-cause fix:** preserves the underlying invariant while fixing the actual problem (never deletes a safeguard to silence a symptom).

## Red Flags

- Proposing an edit or deletion from general intuition before reading the target file and its git history.
- Removing a script step, constraint, or check because "it works locally" or "CI failed on a missing binary."
- Mixing verified code observations with unverified guesses in the same sentence.
