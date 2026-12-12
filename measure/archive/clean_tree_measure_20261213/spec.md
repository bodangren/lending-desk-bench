# Specification — clean_tree_measure_20261213

The evidence exporter ignores dirty Measure files. Plan: `plan.md`.
Test strategy: `test-strategy.md`.

## Problem (facts)

The daily job `lending-desk-daily` failed on 2026-12-12 with
`evidence: exporter exited 2`. The function `check_clean_tree` in
`harness/export-evidence.py` (line 436) refused two uncommitted edits:
`measure/tech-debt.md` and
`measure/tracks/review_json_refresh_20261212/plan.md`. A session edits the
Measure board files while a track runs. Measure files are session records.
They are never an evidence input.

`check_clean_tree` has two branches:

- `job_outputs` is `None`: it reads `git status --porcelain`.
- `job_outputs` is given: it reads `git status --porcelain -z` and handles
  rename and copy entries with two paths.

## Requirements

### FR-1 — Ignore the paths under measure/

In both branches, `check_clean_tree` ignores every changed or untracked path
under `measure/`. For a rename or copy entry, it ignores the entry only when
both paths are under `measure/`.

### FR-2 — Everything else still fails

- A dirty path outside `measure/` (for example under `harness/` or `docs/`)
  still fails with exit 2 and the same dirty-tree reason.
- A path whose name only starts with `measure` is not ignored. Examples:
  `measure-x/a`, `measures/a`, `docs/measure/a`.
- A path with a `..` part, and an absolute path, is never ignored.
- A rename from outside `measure/` into `measure/` fails.

### FR-3 — No other change

No other behavior of `export-evidence.py` changes. `harness/cron-daily.sh`
and every other production file stay unchanged.

## Acceptance criteria

- AC-1: A dirty tracked `measure/` file with an otherwise clean tree gives
  exit 0 in both branches.
- AC-2: An untracked `measure/` file gives exit 0 in both branches.
- AC-3: A dirty `harness/` file gives exit 2 with the dirty-tree reason.
- AC-4: The look-alike names of FR-2 give exit 2.
- AC-5: A rename inside `measure/` gives exit 0. A rename from outside into
  `measure/` gives exit 2.
- AC-6: The existing cases of `harness/tests/meta/evidence-file.test.ts` and
  `harness/tests/meta/standing-routine.test.ts` pass. Case ADV-DT-4 changes
  (test-strategy.md section 4).
