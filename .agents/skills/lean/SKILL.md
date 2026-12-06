---
name: lean
description: Cuts a change down to the least code and indirection that works, flattens pass-through layers and signal threading, strips narrating comments, and applies the fixes. Use when asked to simplify, clean up, de-slop, or ponytail a change, before adding onto messy code, or as the cleanup step before committing. Quality only; it does not hunt for bugs.
metadata:
  version: "2.0.0"
---

# Lean

Make the change smaller, flatter, and quieter. Behavior stays the same. Counter how cheap code is to write by borrowing a human maintainer's fatigue.

## 1. Scope

- Default: uncommitted work, `git diff HEAD` plus untracked files from `git status`.
- On a branch with nothing uncommitted: `git diff <base>...HEAD`.
- The user names files or a commit: use those.
- Refactoring or adding onto existing code: subtract dead code, speculative guards, and stale stubs first, then build on the simpler base.

Touch only changed code and what it directly calls. Anything else that looks bad gets one line under "Noticed".

## 2. Cut, hunk by hunk

Stop at the first rung that holds:

1. **Does it need to exist?** Unused parameter, dead branch, option nobody passes, speculative validator, code "for later": delete.
2. **Already in the repo?** Search for an existing helper, type, or hook before keeping a new one. Reuse it, unless it gives a different result for some input; then keep the code and list it under "Noticed".
3. **Standard library or platform covers it?** Use that. CSS over JS, a native input over a widget.
4. **An installed dependency covers it?** Use it. Never add a new one.
5. **Does the structure cost more than it saves?**
   - **Flatten indirection:** collapse chains deeper than 3 files or layers, and drop pass-through layers (even with multiple callers) that repeat the same methods and arguments without changing the abstraction.
   - **Stop signal threading:** if a flag, option, or context value is drilled through intermediate types, schemas, or pipelines, resolve it once at the boundary or take a direct path.
   - **Consolidate decisions:** do not re-evaluate the same rule across files; put it behind one source of truth and pass the simple result.
   - **Shrink scope and code:** pull mutable state down (pure return > local > field > module > global), stop leaking raw DB or wire shapes across boundaries, inline one-use wrappers, flatten nesting with early returns, and merge duplicate branches.

Also fix obvious waste: work repeated inside a loop, the same request fired twice, a value stored when it can be derived.

**The 30-second test:** if a new reader cannot answer "where does X come from?" and "what can change X?" in under 30 seconds, cut layers or cut state.

## 3. Comments

House rule: a comment stays only if removing it hides a constraint. It is `/* */`, 8 words or fewer, naming the constraint.

- Delete: comments that say what the next line does, repeat a name or type, section banners, "Added X" or "Now we...", commented-out code, docblocks that restate the signature.
- Keep: TODOs with an owner or issue, license headers, lint and compiler directives, `ponytail:` notes, a why that the code cannot say.
- Rewrite kept ones to `/* */`, 8 words or fewer. Languages without block comments use their own syntax with the same limit.

The repo's `AGENTS.md` or `CLAUDE.md` overrides this section when it says otherwise.

## 4. Never cut

Input validation on data from users, the network, storage, or untyped callers; error handling that prevents silent failure or data loss, security checks, accessibility, public behavior, and anything the user asked for.

## 5. Apply and prove

1. List every change first: `file:line · cut or replace · with what`.
2. Apply them all.
3. Run the repo's lint, typecheck, and tests for the touched area. A change that breaks one gets reverted, not argued. A check that cannot run is reported as not run, never as passing.
4. Report: line counts before and after (`git add -N` untracked files first so `git diff --stat` sees them), one line per change, what was left and why, and "Noticed" items. Nothing is committed; the `commit` skill does that.

Bugs are out of scope. If you see one, put it under "Noticed" and leave it.
