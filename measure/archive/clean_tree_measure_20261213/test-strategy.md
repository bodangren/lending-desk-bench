# Test strategy — clean_tree_measure_20261213

Spec: `spec.md`. Plan: `plan.md`. The track changes one product function:
`check_clean_tree` in `harness/export-evidence.py`.

Every case runs on a scratch repo built by the fixture helpers of
`harness/tests/meta/evidence-file.test.ts`. No case reads the live tree, the
network, or a model. No case runs the live `harness/cron-daily.sh`.

## 1. Red cases

File: `harness/tests/meta/evidence-file.test.ts`, task 1.1, owner mid-red.
Each case runs the exporter in both branches: without `--job-output`, and with
one `--job-output` path that is not the dirty path.

| Case | Fixture | Expectation |
|---|---|---|
| CT-1 | A tracked `measure/tech-debt.md` is edited. The rest is clean. | Exit 0, the evidence file is written, both branches. |
| CT-2 | An untracked file `measure/tracks/x/plan.md` exists. | Exit 0, both branches. |
| CT-3 | A tracked file under `harness/` is edited. | Exit 2, the dirty-tree reason, no file. Passes at HEAD (guard). |
| CT-4 | A tracked file under `docs/` is edited beside a dirty `measure/` file. | Exit 2, the dirty-tree reason. Passes at HEAD (guard). |
| CT-5 | The tracked look-alike paths `measure-x/a`, `measures/a`, `docs/measure/a` are edited, one per run. | Exit 2 each, both branches. Pass at HEAD (guard). |
| CT-6 | A rename of one `measure/` file to another `measure/` path, staged. | Exit 0, both branches. |
| CT-7 | A rename from `harness/x` into `measure/x`, staged. | Exit 2, both branches. Passes at HEAD (guard). |
| CT-8 | A rename from `measure/x` out to `harness/x`, staged. | Exit 2, both branches. Passes at HEAD (guard). |
| CT-9 | Paths with a `..` part or an absolute form, such as `../measure/a` or `/abs/measure/a`, reach `check_clean_tree`. | The path is never ignored: exit 2. A unit case on the function may stand in for a git fixture. |

At HEAD, CT-1, CT-2, and CT-6 fail with exit 2 (the cause of the bug). The
guard cases pass by design. The Red log records which case failed.

## 2. Commands

Run every command through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`. Set
`TMPDIR=/home/daniebo/pg` (EV-154 needs 23 bytes or less) and
`set -o pipefail`. Run one file at a time with `--maxWorkers=1`. Exit code 75
means the load guard held the run: retry the same command later.

```bash
TMPDIR=/home/daniebo/pg /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run tests/meta/evidence-file.test.ts --maxWorkers=1"
```

Gate values:

```text
PROJECT_LINT = cd harness && bash -n cron-daily.sh && python3 -m py_compile export-evidence.py
PROJECT_CHECKS = two runs, one file at a time, each through TMPDIR=/home/daniebo/pg heavy-run of 'cd harness && BENCH_META=1 npx vitest run <file> --maxWorkers=1' with <file> = tests/meta/evidence-file.test.ts, then tests/meta/standing-routine.test.ts
PROJECT_TESTS = TMPDIR=/home/daniebo/pg heavy-run of 'cd harness && BENCH_META=1 npx vitest run tests/meta/evidence-file.test.ts --maxWorkers=1'
```

The two logic gates of the repo `AGENTS.md` run once, at the end of Phase 2:
`npm run test:meta:logic` and `BENCH_TRACK=change npm run test:meta:logic`,
both with `TMPDIR=/home/daniebo/pg`. The expected result is exit 0 with
`new_red` 0.

## 3. The proof of each requirement

| Requirement | Proof |
|---|---|
| FR-1 | CT-1, CT-2, CT-6 |
| FR-2 | CT-3, CT-4, CT-5, CT-7, CT-8, CT-9 |
| FR-3 | `git diff <base> --stat` lists only `harness/export-evidence.py` and the test file; both gate files pass |

## 4. The existing case that Red changes

Case ADV-DT-4 of `evidence-file.test.ts` (line 941) lists `measure/notes.json`
among the unlisted paths that must give exit 2. This conflicts with FR-1.
Red removes `measure/notes.json` from that list in task 1.1 and records the
change. Red changes no other existing case. Case R-DT-6 of
`standing-routine.test.ts` (line 1485) only checks that a job path is not a
tree path: it needs no change.

## 5. Contract applicability per role

| Role | Applicable | Reason |
|---|---|---|
| Red (mid-red) | Yes | Task 1.1 and its role gate, task 1.2. |
| Green (jr-green) | Yes | Task 2.1 and the gates, task 2.2. |
| Review A | Yes, one round | Task 3.1. The change widens an acceptance rule of a guard. |
| Review B (security) | No | Light lane. The change adds no input, no network, and no write path. Review A checks the path rules of FR-2. |
| Review C (API, route, UX) | No | No UI, API, or route changes. |
| Adversarial | No | Light lane. CT-5 and CT-9 cover the boundary names. |
| UX browser review | No | No page changes. |
| Phase acceptance | No | Light lane. |
| Final acceptance | No | Light lane. The closeout check prints `INFO: light lane, no final acceptance`. |
| Closeout | Yes | Task 4.1. |
