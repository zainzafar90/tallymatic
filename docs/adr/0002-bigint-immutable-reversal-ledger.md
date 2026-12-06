# Exact BIGINT Minor Units and Immutable Reversal-Only Ledger

Status: accepted

All monetary amounts are stored as integer minor units (`BIGINT`) and calculated with integer arithmetic and deterministic largest-remainder rounding, never IEEE-754 floats. Posted `journal_entries` and `journal_lines` are physically protected against `UPDATE` and `DELETE` by PostgreSQL triggers; corrections always post an explicit reversing entry.
