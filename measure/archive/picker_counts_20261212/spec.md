# Specification — picker_counts_20261212

Bench counts agree with the picker: known tasks and inferred rows. Plan:
`plan.md`. Test strategy: `test-strategy.md`.

PM hand-off of 2026-12-12 07:25. Priority: ahead of the other open cards.
Needed 2026-12-14.

## Problem (facts, verified)

The bench and the picker count the same runs in two different ways.

- The bench reads 101 of 370 tasks of the last 7 days as known. It reads a
  known task on 14 groups of 26.
- Contract 19.8 rule 1 gives 356 of 370 known tasks, 26 of 26 groups, and
  9 of 9 coder groups.
- The picker filters 1,978 inferred rows. 1,763 pass and 215 fail. The bench
  does not filter them.
- The bench holds 55 groups today and 48 without the inferred rows. 7 groups
  drop out. About 42 groups change.

## Definitions

- **Known task.** A task whose own round ends with a verdict. The task list
  that `scripts/jobs/outcomes_tasks.py` in `~/Desktop/advantage-pr` writes
  holds the field `known`. Contract 19.8 rule 1 is live since `6e4ace31`.
- **Inferred row.** A run whose `notes` column starts at character 1 with
  the exact text `inferred:`. The match is case sensitive.

## Requirements

### FR-1 — Known rule in the ingest

In `harness/model-guide/ingest.py`, function `task_counts`, a task is known
when the field `known` of the task list is true. The gate list no longer
decides. The change is one line.

The accepted column keeps its meaning of today. No claim about acceptance
changes.

### FR-2 — Inferred filter in the SQL query

In `harness/export-evidence.py`, function `read_outcomes_db`, the query at
the `runs` table adds the filter:

```
SELECT id, started_at, role, route, result FROM runs
 WHERE substr(coalesce(notes, ''), 1, 9) <> 'inferred:'
```

The filter is case sensitive. `Inferred:` and `INFERRED:` do not match.

No other place of that file changes. `build_outcomes_rows` and its call site
read the rows of this query.

### FR-3 — The notes column never leaves the query

The `notes` column stays out of the row dict and out of the evidence file.
The database opens read-only. The database file keeps its hash. Case EV-129
proves this.

### FR-4 — Evidence rebuild

Rebuild `docs/assets/data/evidence.json` with the exporter command. Report
the new counts: known tasks against tasks, groups with a known task, and the
groups total.

## Acceptance criteria

- **AC-1:** The filter sits in the query in the case-sensitive form
  `substr(coalesce(notes, ''), 1, 9) <> 'inferred:'`.
- **AC-2:** The test holds. A fixture database with decided runs of one route
  and one role, half with the notes text
  `inferred: closed by close-runs: the caller reports pass` and half without
  it, reads 10 decided runs and not 20. The EV-129 case still holds. The
  T18d case holds.
- **AC-3:** In the bench export, `known` is close to the number of tasks.
  Every group of 26 holds a known task.
- **AC-4:** The rebuilt evidence file reads the counts without the inferred
  rows.

## Out of scope

- Every other part of `harness/model-guide/ingest.py` and
  `harness/export-evidence.py`.
- The picker in `~/Desktop/advantage-pr`.
- The public pages under `docs/`.
- Every other file.

## No action

The default output of `ra-quota outcomes --json` keeps the 14 keys of before
`ff9e26e1`. The key check of `ingest.py` accepts it again.

## Publication note

Until AC-3 and AC-4 hold, a bench number that comes from an inferred row is
a bench number. It is not a tool measure. Nothing public cites it as a tool
measure.
