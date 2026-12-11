# Test strategy — real_work_rows_20261211

This strategy tells Red, Green, Review A, and the orchestrator how the track
is proved. Spec: `spec.md`. Plan: `plan.md`.

The track changes three product files and publishes one file:

- `harness/model-guide/real-work.ts` (FR-2)
- `harness/model-guide/ingest.py` (FR-3)
- `harness/export-evidence.py` (FR-4)
- `docs/assets/data/evidence.json` (FR-6)

Every test runs on fixtures. No test reads the live tree, the network, or a
live data file.

## 1. Test files

| File | Role | Covers |
|---|---|---|
| `harness/model-guide-tests/real-work-routes.test.ts` | Red, task 1.1 | FR-1 and FR-2, the tables `producer_routes` and `checker_routes` |
| `harness/schedule-tests/ingest-known.test.ts` | Red, task 1.1 | FR-3, the field `known` of the ingest |
| `harness/tests/meta/evidence-real-work-routes.test.ts` | Red, task 1.1 | FR-4 and FR-5, the exporter on fixtures |

Regression files. They must stay green:

| File | Covers |
|---|---|
| `harness/tests/meta/evidence-file.test.ts` | the legacy path of the exporter |
| `harness/tests/meta/standing-routine.test.ts` | the text of the daily job |
| `harness/tests/meta/watch-catalog.test.ts` | the watch module |
| `harness/model-guide-tests/real-work.test.ts` | the tables `producer`, `checker`, `top`, and `by_role` |
| `harness/schedule-tests/ingest.test.ts` | the legacy ingest path |

## 2. Commands

Run every command through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`. Set
`TMPDIR=/tmp/pg-green` and `set -o pipefail`. Run one test file at a time.
Exit code 75 means the load guard held the run. Retry the same command later.

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run model-guide-tests/real-work-routes.test.ts --maxWorkers=1"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run schedule-tests/ingest-known.test.ts --maxWorkers=1"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run tests/meta/evidence-real-work-routes.test.ts --maxWorkers=1"
```

The two gate commands:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && npm run test:meta:logic"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_TRACK=change npm run test:meta:logic"
```

Both gate commands run the G-META-1 and G-META-2 forms of
`measure/archive/bench_evidence_20261207/test-strategy.md` section 3.4. They
compare the labeled result with
`measure/runs/bench_evidence_20261207/base-known-red-meta.json`. The expected
result is exit 0 with `new_red` 0.

The publish command of plan task 1.5:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && ./cron-daily.sh"
```

## 3. Baseline reds

The gates compare titles, never counts. A known red that turns green is
allowed. A red that is not in the baseline list is a new red. It fails the
gate.

The meta baseline is `measure/runs/bench_evidence_20261207/base-known-red-meta.json`.
It holds 59 files, 1172 tests, and 3 keys. The keys are the `go_catalog` red
RA-24 (the seam-absent case of `tests/meta/go-catalog-run-wiring.test.ts`),
RA-20b, and RA-20c. RA-24 may pass now. The file
`reports/go-served-2026w50.txt` exists, so the case finds its served file.

The schedule baseline is `measure/runs/bench_evidence_20261207/base-known-red.json`.
It holds 28 files, 495 tests, and 35 keys. The known reds of this track are:

| Suite | Known reds |
|---|---|
| `schedule-tests/daily-schedule.test.ts` | 6.4.2, 6.4.11, 6.4.14 |
| `schedule-tests/daily-publish-notice.test.ts` | N1, N3, N4, N5, N7, N9 |

The baseline file holds the full list of keys. The orchestrator reads the file
for the exact title of each key.

## 4. The proof of each requirement

| Requirement | Proof |
|---|---|
| FR-1 | the effort cases of `real-work-routes.test.ts` and the published rows of plan task 1.5 |
| FR-2 | the table cases of `real-work-routes.test.ts` |
| FR-3 | the ingest cases of `schedule-tests/ingest-known.test.ts` |
| FR-4 | the exporter cases of `evidence-real-work-routes.test.ts` |
| FR-5 | the three cases of `evidence-real-work-routes.test.ts` |
| FR-6 | the published `docs/assets/data/evidence.json` of plan task 1.5 and the output of `cost-order show green` |
| AC-4 | G-META-1 and G-META-2 with `new_red` 0 |
