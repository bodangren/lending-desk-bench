# Test strategy — picker_counts_20261212

This strategy tells Red, Green, Review A, and the orchestrator how the track
is proved. Spec: `spec.md`. Plan: `plan.md`.

The track changes two product files and rebuilds one file:

- `harness/model-guide/ingest.py` (FR-1)
- `harness/export-evidence.py` (FR-2 and FR-3)
- `docs/assets/data/evidence.json` (FR-4)

Every case runs on fixtures. No case reads the live tree, the network, or a
live data file.

## 1. Test files

| File | Role | Covers |
|---|---|---|
| `harness/tests/meta/evidence-file.test.ts` | Red, task 1.2 | FR-2 and FR-3, the inferred filter |
| `harness/schedule-tests/ingest-known.test.ts` | Red, task 1.1 | FR-1, the known rule of `task_counts` |

### 1.1 The inferred filter case

Add one case inside the block `EV-120 to EV-132 FR-15 revision 4 outcomes
rows` of `harness/tests/meta/evidence-file.test.ts`. The block starts at
line 3294. The case id is EV-132a.

The fixture database holds 20 decided pass runs of one route and one role.
10 runs carry the notes text
`inferred: closed by close-runs: the caller reports pass`. 10 runs carry no
notes. The decided count of the evidence row reads 10, not 20.

The case holds four more traps:

- an empty notes string is not filtered;
- a NULL notes value is not filtered;
- the notes text `Inferred: closed by close-runs` is not filtered;
- the notes text ` inferred: closed by close-runs` is not filtered.

The case reads the file text and proves that no `notes` column and no
`inferred:` text reaches the file.

Keep EV-129 at line 3617. It proves that the file holds no `notes` column
and that the database file keeps its hash.

### 1.2 The known rule case

Add one case to `harness/schedule-tests/ingest-known.test.ts`. Put it beside
the existing `FR-3` cases. The existing file is the test of the `known`
field, so the new case belongs there. Do not edit the existing cases.

The case loads `harness/model-guide/ingest.py` with `importlib`. It calls
`task_counts` on a hand-written task list of one route and one role:

| Task | `known` field | Gate list |
|---|---|---|
| A | false | one PASS verdict |
| B | true | one FAIL verdict |

The result holds `tasks` 2 and `known` 1.

The fixture separates the two rules. The old code reads the gate list: task A
has a PASS and task B has a FAIL, so it gives `known` 2. The new code reads
the `known` field: A is false and B is true, so it gives `known` 1. The case
fails at HEAD for the right reason.

## 2. Commands

Run every command through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`. Set
`TMPDIR=/tmp/pg-green` and `set -o pipefail`. Run one test file at a time
with `--maxWorkers=1` and `BENCH_META=1`. Exit code 75 means the load guard
held the run. Stop and retry the same command later.

Inner-loop command form:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run tests/meta/evidence-file.test.ts --maxWorkers=1"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run schedule-tests/ingest-known.test.ts --maxWorkers=1"
```

Gate commands:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && npm run test:meta:logic"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_TRACK=change npm run test:meta:logic"
```

The two gate commands compare the labeled result with the baseline file. The
repo `AGENTS.md` names them. The expected result is exit 0 with `new_red` 0.

## 3. The proof of each requirement

| Requirement | Proof |
|---|---|
| FR-1 | the `task_counts` case of `ingest-known.test.ts` |
| FR-2 | EV-132a and the four traps of `evidence-file.test.ts` |
| FR-3 | EV-129 of `evidence-file.test.ts` |
| FR-4 | the rebuilt `docs/assets/data/evidence.json` of plan task 2.3 |
| AC-1 | the query source line, read in the Review A task |
| AC-2 | the Red cases and the two gate runs |
| AC-3 | the counts that task 2.3 records from the rebuilt file |
| AC-4 | the counts of the rebuilt file against the picker counts |

## 4. The Python files

`ingest.py` is tested through TypeScript cases. The case spawns `python3` on
the ingest file with a fixture outcomes database, a fixture OpenCode
database, and an env seam for the jobs folder. `harness/schedule-tests/ingest.test.ts`
checks the row schema and the metrics. `harness/schedule-tests/ingest-known.test.ts`
checks the `known` field. The new case loads the file with `importlib` and
calls `task_counts` on a hand-written list.

`export-evidence.py` is tested through `harness/tests/meta/evidence-file.test.ts`.
The case spawns `python3` on the exporter with a fixture outcomes database.

## 5. Contract applicability per role

| Role | Applicable | Reason |
|---|---|---|
| Review A | Yes | The track changes the count rules of two product files. |
| Review B (security) | No | The change is read-only SQL with a constant filter. It adds no input. The notes column stays out of the row dict and the file. EV-129 keeps the read-only open and the hash check. |
| Review C (API, route, UX) | No | The track changes no UI, no API, and no route. |
| Adversarial | Yes | The filter has boundary cases: the prefix in lower case, empty notes, NULL notes, and mixed case `Inferred:` that must not match. |
| UX browser review | No | The track publishes no page and changes no page. |
| Phase acceptance | Yes | Task 3.3 accepts Phase 1 and Phase 2; task 3.6 accepts Phase 3. Each acceptance runs the gate values of section 7. |
| Final acceptance | Yes | Task 4.1 reads the passing phase-acceptance results of Phases 1, 2 and 3 and runs the gate values of section 7 at the final HEAD. |
| Closeout | Yes | Task 4.2 archives the track and updates the registry. |

## 6. The adversarial cases

The adversarial round adds no product file edit. It confirms these cases:

- `inferred:` at character 1 is filtered;
- `inferred:` after a leading space is not filtered;
- the empty string is not filtered;
- NULL is not filtered;
- `Inferred:` and `INFERRED:` are not filtered;
- a note that holds `inferred:` after other text is not filtered;
- the `notes` column does not reach the evidence file.

## 7. Project gate values

```
PROJECT_LINT = bash -n harness/cron-daily.sh && python3 -I -m py_compile harness/model-guide/ingest.py harness/export-evidence.py (run from the repo root; py_compile writes __pycache__ only if allowed: use PYTHONDONTWRITEBYTECODE=1 python3 -I -c "import ast,sys;[ast.parse(open(p).read(),p) for p in sys.argv[1:]]" harness/model-guide/ingest.py harness/export-evidence.py instead)
PROJECT_CHECKS = TMPDIR=/tmp/pg-green heavy-run of 'cd harness && BENCH_META=1 npx vitest run tests/meta/evidence-file.test.ts --maxWorkers=1'
PROJECT_TESTS = TMPDIR=/tmp/pg-green heavy-run of 'cd harness && BENCH_META=1 npx vitest run schedule-tests/ingest-known.test.ts tests/meta/picker-counts-adversarial.test.ts --maxWorkers=1'
```

The orchestrator passes them to the final-acceptance role gate.

Gate headings. The final acceptance runs with the phase heading
`Phase 4: Final acceptance and closeout`. The three phase acceptances run
with the headings `Phase 1: Red` and `Phase 2: Green` (the two results of
task 3.3) and `Phase 3: Review and acceptance` (the result of task 3.6).
The orchestrator marks plan task 4.1 `[x]` before the final-acceptance gate
runs and task 4.2 stays open; the gate refusal
`track still has 1 non-deferred incomplete tasks` is the expected closeout
state, as in `go_catalog` tasks 6.3 and 6.2.
