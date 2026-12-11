# Implementation plan — real_work_rows_20261211

Fix the real-work evidence rows. One row is one route at one effort and one
role type. Each row holds true counts. Spec: `spec.md`. Base commit:
`ec782e9`.

PM decision 2026-12-11 14:52: light lane. The fix ships first. No review round
runs before the ship. Review A runs after the ship. The track has no final
acceptance.

The track shares the checkout with `go_catalog_20261203`. The file
`measure/tracks/go_catalog_20261203/plan.md` is not the work of this track.
The untracked paths `.opencode/`, `harness/harness/`, and `harness/wt.txt` are
not the work of this track. Leave them alone.

## Marker use

- `[ ]` marks a task that is open and not started.
- `[~]` marks the task that is open now.
- `[x]` marks a task that is done. Its line carries a commit SHA.

## Commit messages

- `measure(real_work_rows):` for the plan edits and the registry edits.
- `test(real_work_rows):` for the Red test commits.
- `fix(real_work_rows):` for the Green and the review fixes.
- `docs(real_work_rows):` for the published file.

## Test commands

Run every test command through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`. Set
`TMPDIR=/tmp/pg-green` and `set -o pipefail` for each command.

Run one test file at a time. Exit code 75 means the load guard held the run.
Stop and retry the same command later.

Inner-loop command form:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run <file> --maxWorkers=1"
```

Gate commands:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && npm run test:meta:logic"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_TRACK=change npm run test:meta:logic"
```

The two gate commands run the G-META-1 and G-META-2 forms of
`measure/archive/bench_evidence_20261207/test-strategy.md` section 3.4. They
compare the labeled result with the baseline file
`measure/runs/bench_evidence_20261207/base-known-red-meta.json`. The expected
result is exit 0 with `new_red` 0.

## Phase 1: Fix the real-work rows

- [x] 1.1 `a56c744` Red: Write the tests of FR-2, FR-3, FR-4, and FR-5.
  Owner role: mid-red.
  Evidence:
  - Commit `a56c744` holds the three test files, the fixture folder, and the
    Red log. It holds no production code.
  - `harness/model-guide-tests/real-work-routes.test.ts` — FR-2 and FR-1.
  - `harness/schedule-tests/ingest-known.test.ts` — FR-3.
  - `harness/tests/meta/evidence-real-work-routes.test.ts` — FR-4 and FR-5.
  - Fixture folder: `harness/model-guide-tests/fixtures/real-work-routes/`.
  - Red log: `measure/runs/real_work_rows_20261211/red-p1-5720b88.log`.
  - Run 1: `BENCH_META=1 npx vitest run model-guide-tests/real-work-routes.test.ts --maxWorkers=1` → exit 1. Nine cases red, two green.
  - Run 2: `BENCH_META=1 npx vitest run schedule-tests/ingest-known.test.ts --maxWorkers=1` → exit 1. Two cases red, one green.
  - Run 3: `BENCH_META=1 npx vitest run tests/meta/evidence-real-work-routes.test.ts --maxWorkers=1` → exit 1. Ten cases red, one green.
  - Every run went through `heavy-run.sh` with `TMPDIR=/tmp/pg-green`.
  - Each red case fails on the missing behaviour of its requirement.
  - The four green cases are the legacy guards. They pass at HEAD by design.
  - `npx tsc --noEmit --strict --target es2022 --module esnext --moduleResolution bundler --skipLibCheck --types node` on the three files → exit 0.
  - Deviation: this task named `harness/schedule-tests/ingest.test.ts`. The committed test files are immutable, so the FR-3 cases live in the new file `harness/schedule-tests/ingest-known.test.ts`.
  - Note for Green: `harness/schedule-tests/ingest.test.ts` compares the producer key sets with `harness/model-guide/data/ra-outcomes-2026-11-17.json`. That reference file needs a `known` key when the producer rows grow one.
  Add `harness/model-guide-tests/real-work-routes.test.ts` for FR-2. It reads
  `harness/model-guide/real-work.ts`. Cover one row per route and role type,
  the effort of the variant, the `default` and `unrecorded` efforts, the
  role-type mapping, the sums over the source rows, and the unchanged
  `producer`, `checker`, `top`, and `by_role` tables.
  Add the ingest cases of FR-3 to `harness/schedule-tests/ingest.test.ts`.
  They check that `known` counts the tasks with a verdict or an acceptance,
  that `accepted <= known <= tasks`, that `allowed_fields()` accepts `known`,
  and that an old producer row without `known` gives null.
  Add `harness/tests/meta/evidence-real-work-routes.test.ts` for FR-4 and
  FR-5. It runs `harness/export-evidence.py` on fixtures. Cover the three
  cases, the counted rules, the reason strings, and the legacy path with a
  fixture that holds no `producer_routes` table.
  Write no production code in this task. Run no model and no network call in
  each case. Owner role: mid-red.
- [x] 1.2 `b3b55b4` Red gate: Run the role gate for `mid-red`. The new cases must fail
  for the right reason on the current code. The Red log names each failing
  case. Owner role: mid-red.
  Evidence:
  - Command: `python3 /home/daniebo/.agents/skills/measure-orchestrator/scripts/measure_interphase_checks.py role-gate --repo /home/daniebo/Desktop/lending-desk-bench --role mid-red --track real_work_rows_20261211 --phase "Phase 1: Fix the real-work rows" --baseline 5720b881d5089c3e8103fa922951008d236b2957 --log-file /home/daniebo/Desktop/lending-desk-bench/measure/runs/real_work_rows_20261211/red-p1-5720b88.log`
  - Output: `PASS: mid-red gate passed`. Exit code 0.
  - The gate ran the RED_TEST_COMMAND with the three new files. The command exits 1 with 25 checks, 21 red, and 4 green.
  - The Red log names each failing case: `measure/runs/real_work_rows_20261211/red-p1-5720b88.log`.
  - The log ends with the `MEASURE_AGENT_RESULT` block and the handoff for Green.
- [x] 1.1a `7c0f8a4` Red test fix: Fix the self-contradictory FR-2 checker row case in
  `harness/tests/meta/evidence-real-work-routes.test.ts`. The case asserts one
  acceptance row and one more acceptance row over the same two-row checker
  fixture, so no exporter output meets it. Assert the two acceptance rows,
  pick the sonnet row and the deepseek row by their route, and keep every other
  expectation of the case. Change no other case and no production file.
  Owner role: mid-red.
  Evidence:
  - The case `FR-2 the checker route rows` now asserts two acceptance rows and
    picks the sonnet row and the deepseek row by their route. Every other
    expectation of the case stays the same. No other case changed.
  - Run: `BENCH_META=1 npx vitest run tests/meta/evidence-real-work-routes.test.ts --maxWorkers=1` → exit 0. Eleven checks, eleven pass.
  - Run of the three Red files → exit 0. Twenty-five checks, twenty-five pass.
  - Breakage proof: the old exporter of commit `4bf3cb9~1` makes the case fail
    with `two acceptance rows: expected 1 to be 2`.
  - The exporter path was restored after the proof.
    `git diff --stat -- harness/export-evidence.py` is empty and the stash list
    is empty.
  - `npx tsc --noEmit --strict` on the three Red test files → exit 0.
  - The commit holds one test file and no production file.
  - Red log: `measure/runs/real_work_rows_20261211/red-p1-fix-ec6cbe5.log`.
  - Note for Green: task 1.3 is unblocked. The fixed case passes with the
    Green exporter of commit `4bf3cb9`.
- [x] 1.3 `4bf3cb9` Green: Change the three product files in the smallest way that
  passes the Red cases. Owner role: jr-green.
  Evidence:
  - Implementation commit `4bf3cb9`. It holds the three product files and no
    test file.
  - Run of the three Red files in one command through `heavy-run.sh` with
    `TMPDIR=/tmp/pg-green` → exit 0. Twenty-five checks, twenty-five pass.
    `harness/model-guide-tests/real-work-routes.test.ts` → 11 passed.
    `harness/schedule-tests/ingest-known.test.ts` → 3 passed.
    `harness/tests/meta/evidence-real-work-routes.test.ts` → 11 passed.
    Log: `measure/runs/real_work_rows_20261211/green-p1-red3-854bf1e.log`.
  - `real-work-routes.test.ts` → 11 passed. `ingest-known.test.ts` → 3 passed.
  - `evidence-real-work-routes.test.ts` → 10 passed, 1 failed:
    `FR-2 the checker route rows: one acceptance row: expected 2 to be 1`.
    The case contradicts itself: line 861 wants two non-build rows
    (`claude-agent/sonnet#high`, `deepseek/deepseek-flash#low`), line 863
    wants one acceptance row, and line 873 wants one acceptance row that is
    not `claude-agent/sonnet#high`. No exporter output meets both.
  - The other 24 checks pass, including the three real cases, the count
    floor, the order reason, the missing known, the null rate, the default and
    unrecorded efforts, the tests row, and the legacy path.
  - Regression files: `tests/meta/evidence-file.test.ts` 165 passed,
    `tests/meta/standing-routine.test.ts` 111 passed,
    `tests/meta/watch-catalog.test.ts` 23 passed.
  - Pre-existing red at HEAD with the same counts (the change is stashed):
    `model-guide-tests/real-work.test.ts` 16 failed (the case reads a
    `.tmp/model-guide-preview/real-work.html` that `preview.sh` does not
    write), `model-guide-tests/guide.test.ts` 1 failed (DS26).
  - `python3 -m py_compile` on `ingest.py` and `export-evidence.py` → exit 0.
    Strict `tsc` on `real-work.ts` → exit 0.
  - The filtered aggregate of `filtered_real_work` keeps the legacy tables,
    because its rows are one row per run and hold no task-based known. This
    keeps the EV-43 cases of `evidence-file.test.ts` green (FR-4 legacy path).
  - Blocker cleared: the Red fix of task 1.1a changed the acceptance-row case.
    The three Red files pass with the exporter of commit `4bf3cb9`: twenty-five
    checks, twenty-five pass. The Green role confirms the implementation and
    runs the Green gate of task 1.4.
- [x] 1.4 `6e86596` Green gate: Run the new test files one at a time. Run the existing
  `tests/meta/evidence-file.test.ts`, `tests/meta/standing-routine.test.ts`,
  `tests/meta/watch-catalog.test.ts`, and `model-guide-tests/real-work.test.ts`.
  Run G-META-1 and G-META-2 through `heavy-run.sh`. Compare the labeled
  result with the baseline reds of test-strategy.md section 3. The expected
  result is `new_red` 0. Owner role: jr-green.
  Evidence:
  - Gate log commit `6e86596`. It holds the gate logs and the base logs under
    `measure/runs/real_work_rows_20261211/`.
  - Every run went through `heavy-run.sh` with `TMPDIR=/tmp/pg-green`, one test
    file at a time.
  - The three new files: exit 0. `real-work-routes.test.ts` 11 passed,
    `ingest-known.test.ts` 3 passed, `evidence-real-work-routes.test.ts` 11
    passed. Logs `green-gate-real-work-routes.log`,
    `green-gate-ingest-known.log`, `green-gate-evidence-real-work-routes.log`.
  - The regression files: exit 0. `evidence-file.test.ts` 165 passed,
    `standing-routine.test.ts` 111 passed, `watch-catalog.test.ts` 23 passed.
    Logs `green-gate-evidence-file.log`, `green-gate-standing-routine.log`,
    `green-gate-watch-catalog.log`.
  - The legacy ingest: exit 0. `schedule-tests/ingest.test.ts` 26 passed. Log
    `green-gate-ingest.log`.
  - The red files: `model-guide-tests/real-work.test.ts` 16 failed,
    `guide.test.ts` 1 failed, `update.test.ts` 2 failed, `review-score.test.ts`
    1 failed, `adversarial-wuf.test.ts` 1 failed. The same titles fail at the
    base commit `5720b88`. Logs `green-gate-real-work.log`,
    `green-gate-guide.log`, `green-gate-update.log`,
    `green-gate-review-score.log`, `green-gate-adversarial-wuf.log`, and the
    base logs `base-5720b88-real-work.log`, `base-5720b88-guide.log`,
    `base-5720b88-update.log`, `base-5720b88-review-score.log`,
    `base-5720b88-adversarial-wuf.log`. No new red.
  - G-META-1: exit 1. `files=69 tests=1576 failed=2 known_red=3 new_red=2`.
    G-META-2: exit 1. The same counts. Logs `green-gate-g-meta-1.log`,
    `green-gate-g-meta-2.log`.
  - The two new reds of the compare are the Red cases of the other track
    `go_catalog_20261203`. Commit `bfa2471`, task 4b.1 of its plan, names the
    file `tests/meta/go-catalog-selector-priced.test.ts`. The keys are
    `tests/meta/go-catalog-selector-priced.test.ts::daily selector price
    eligibility the daily pick never names a served chat model with no valid
    public price` and
    `tests/meta/go-catalog-selector-priced.test.ts::daily selector price
    eligibility the eligible candidate set holds no served chat model with no
    valid public price`. The file fails the same way at the base commit
    `5720b88`. The compare of
    `measure/archive/bench_evidence_20261207/test-strategy.md` section 3.4
    accepts a printed key whose file is named as a Red file in the
    `go_catalog` plan. This track adds no red.
  - PROJECT_CHECKS: exit 0. `files=29 tests=498 failed=34 known_red=35
    new_red=0`. The 34 failures are the allowed baseline reds. Log
    `green-gate-project-checks.log`.
  - Role log: `measure/runs/real_work_rows_20261211/green-p1-r2-854bf1e.log`.
  - The jr-green role gate exits 1. Its only FAIL line is
    `current phase still has 1 non-deferred incomplete tasks`. That line names
    task 1.5, the publish task of the orchestrator. The GREEN_TEST_COMMAND of
    the gate exits 0 with 25 checks and 25 pass.
- [x] `493285e` 1.5 Publish: Run the daily job once by hand through `heavy-run.sh`
  before 20:00 ICT. Use the command of
  `measure/archive/bench_evidence_20261207/plan.md` task 2.8. Check the
  published `docs/assets/data/evidence.json`. Check rows 58, 59, and 62 and
  the new rows. Run `scripts/jobs/cost-order show green` in
  `/home/daniebo/Desktop/advantage-pr` and record its output. Owner role:
  orchestrator.

  Done 2026-12-11 18:00 ICT. The hand ingest refreshed the source. Publish
  commit `493285e` holds `docs/assets/data/evidence.json` only. Evidence
  revision 14, bench_commit `b161570`, 301 rows, 75 requests. The count of
  `routes of mixed effort` rows is 0. The `cost-order show green` step stays
  open for the orchestrator.

## Phase 1b: Count rows on task counts (Review A F1)

- [x] 1b.1 `4558ecb` Red: Add `harness/tests/meta/evidence-real-work-counted.test.ts`.
  The three live rows give `counted` true, `first_round_accepted` null, and no
  reason `null rate`. The rows are `deepseek-flash#high` (tasks 23, known 4,
  accepted 1), `minimax-m3.1-flash` (28, 8, 4), and `tinsel-alpha-free`
  (45, 2, 2). A row with tasks 3 stays `tasks 3 below MIN_COUNT 5`. A row
  with `known > tasks` stays `accepted, known and tasks out of order`.
  Amend the existing FR-4 case that expects `null rate` for a producer route
  row. The case is `harness/tests/meta/evidence-real-work-routes.test.ts`,
  title `FR-4: a source without a rate is not counted and names the null
  rate` (check label `FR-4 the null rate reason`). The Red round edits that
  case with the spec amendment of 2026-12-11 as its reason, as the 1.1a round
  did. New cases go in the new file. The checker route row keeps its rate
  rule. Owner role: mid-red.

  Evidence:
  - Red commit `4558ecb`. It holds the new test file and the amended case of
    `evidence-real-work-routes.test.ts`. It holds no production file.
  - New file `evidence-real-work-counted.test.ts`: 7 checks, 3 fail and 4 pass,
    exit 1. The failures are `AC-5 the three live rows` (reason `null rate`
    on `deepseek-flash#high`), `FR-4 tests and record rows without a rate`
    (reason `null rate` on the tests row), and `FR-4 guard the order with a
    null rate` (the current code gives `null rate` and the amended rule
    gives `accepted, known and tasks out of order`).
  - Guards that pass at HEAD: the floor with a null rate (`tasks 3 below
    MIN_COUNT 5`), the missing known with a null rate (`missing known`), the
    checker route row with a null pass rate (`null rate`), and the legacy
    path with a null rate (`null rate`).
  - Amended committed case: `FR-4: a source without a rate is not counted and
    names the null rate` (label `FR-4 the null rate reason`) became `FR-4
    (amended 2026-12-11): a source without a rate is counted on its task
    counts` (label `FR-4 the null rate is counted`). The reason is the spec
    amendment of 2026-12-11. It now asserts counted true, a reason other than
    `null rate`, and `first_round_accepted` null. No other assertion changed.
    The file gives 10 pass and 1 fail at HEAD.
  - `npx tsc --noEmit --strict` on the two files, exit 0.
  - Red log: `measure/runs/real_work_rows_20261211/red-p1b-7640dbf.log`.
  - Note for Green: the record route row case stops at the tests row at HEAD.
    The record row is not yet proven.

- [x] 1b.2 `4558ecb` Red gate: Run the role gate for `mid-red`. The baseline is the
  Phase 1b `role_base_sha`. The new cases must fail for the right reason on
  the current code. Owner role: mid-red.

  Evidence:
  - Command: `measure_interphase_checks.py role-gate --role mid-red
    --baseline 7640dbf9aa75f78448c31c5e08f12b877ed3dcd1` with
    `RED_TEST_COMMAND` set to the heavy-run command of the new file and
    `--log-file measure/runs/real_work_rows_20261211/red-p1b-7640dbf.log`.
  - Output: `INFO: no heavy-run wrapper found; running gate commands directly`
    then `PASS: mid-red gate passed`. Exit 0. A first run before the
    `MEASURE_AGENT_RESULT` block gave `FAIL: missing MEASURE_AGENT_RESULT
    block`, exit 1.
  - The new cases fail at HEAD with the reason `null rate`: 3 of 7 in the new
    file and 1 of 11 in the amended file. The Red commit is `4558ecb`.

- [x] 1b.3 `5ac1d00` Green: Make the smallest change in `harness/export-evidence.py`.
  Change the new path only. A producer route row is counted on its task
  counts alone: `tasks >= 5`, no count missing, and
  `accepted <= known <= tasks`. A null rate leaves `first_round_accepted`
  null and does not block the count. The legacy path does not change.
  Owner role: jr-green.

  Evidence:
  - `evidence-real-work-counted.test.ts` 7 passed; `evidence-real-work-routes.test.ts`
    11 passed; `real-work-routes.test.ts` 11 passed; `ingest-known.test.ts`
    3 passed; `evidence-file.test.ts` 165 passed; `standing-routine.test.ts`
    111 passed; `python3 -m py_compile harness/export-evidence.py` exit 0.
- [x] `1c03619` 1b.4 Green gate: Run one test file at a time through `heavy-run.sh`.
  Run `evidence-real-work-counted.test.ts`,
  `evidence-real-work-routes.test.ts`, `real-work-routes.test.ts`,
  `ingest-known.test.ts`, `evidence-file.test.ts`,
  `standing-routine.test.ts`, and `watch-catalog.test.ts`. Then run G-META-1
  and G-META-2 against the baseline. `new_red` may name only the two
  `go_catalog` Red keys of
  `tests/meta/go-catalog-selector-priced.test.ts`. Owner role: jr-green.

  Evidence:
  - Gate log commit `1c03619` holds the logs under
    `measure/runs/real_work_rows_20261211/`.
  - Every run went through `heavy-run.sh` with `TMPDIR=/tmp/pg-green`, one test
    file at a time, `--maxWorkers=1`.
  - Group (a): exit 0. `evidence-real-work-counted.test.ts` 7 passed,
    `evidence-real-work-routes.test.ts` 11 passed,
    `real-work-routes.test.ts` 11 passed, `ingest-known.test.ts` 3 passed.
    Logs `green-gate-p1b-counted.log`,
    `green-gate-p1b-evidence-routes.log`,
    `green-gate-p1b-real-work-routes.log`,
    `green-gate-p1b-ingest-known.log`.
  - Group (b): exit 0. `evidence-file.test.ts` 165 passed,
    `standing-routine.test.ts` 111 passed, `watch-catalog.test.ts` 23 passed,
    `schedule-tests/ingest.test.ts` 26 passed. Logs
    `green-gate-p1b-evidence-file.log`,
    `green-gate-p1b-standing-routine.log`,
    `green-gate-p1b-watch-catalog.log`, `green-gate-p1b-ingest.log`.
  - Group (c): the failing titles equal the base-commit titles.
    `real-work.test.ts` 16 failed, `guide.test.ts` 1 failed,
    `update.test.ts` 2 failed, `review-score.test.ts` 1 failed,
    `adversarial-wuf.test.ts` 1 failed. The compare of the FAIL lines with
    `base-5720b88-*.log` and `green-gate-*.log` gives no new title. Logs
    `green-gate-p1b-real-work.log`, `green-gate-p1b-guide.log`,
    `green-gate-p1b-update.log`, `green-gate-p1b-review-score.log`,
    `green-gate-p1b-adversarial-wuf.log`.
  - G-META-1: exit 1. `files=70 tests=1583 failed=2 known_red=3 new_red=2`.
    G-META-2: exit 1. The same counts. The two new reds are the accepted
    `go_catalog` keys of `tests/meta/go-catalog-selector-priced.test.ts`. Logs
    `green-gate-p1b-g-meta-1.log`, `green-gate-p1b-g-meta-2.log`.
  - PROJECT_CHECKS: exit 0. `files=29 tests=498 failed=34 known_red=35
    new_red=0`. Log `green-gate-p1b-project-checks.log`.
  - The jr-green role gate: exit 0, `PASS: jr-green gate passed`. The
    GREEN_TEST_COMMAND of the gate exits 0 with 7 and 11 checks. Log
    `green-p1b-8f305cb.log`.
- [x] `40f893c` 1b.5 Publish: Run the hand ingest, then the job, as in task 1.5. Add the
  opencode binary override. The three ingest outputs stay in the working
  tree. Owner role: orchestrator.

  Evidence:
  - The hand ingest exited 0 with 465 rows. The job exited 0 and ran as a
    skip day. Publish commit `cb4ecb3` holds
    `docs/assets/data/evidence.json` only.
  - Published evidence revision 15, bench_commit `40f893c`, 301 rows, 72
    requests. The count of `routes of mixed effort` rows is 0. The count of
    `null rate` rows among build rows is 0.
  - The rows `deepseek/deepseek-flash#high`, `minimax-cn-coding-plan/MiniMax-M3.1-Flash`
    (default) and `opencode/tinsel-alpha-free` (default) are counted.
  - The last daily record moved to
    `reports/daily-handrun-aside/2026-12-11.json.run3`. The three ingest
    outputs stay dirty for the next skip-day export (tech-debt F2).

## Phase 2: After shipping

- [x] 2.1 `d30138e` Review A for the fix. Check the row identity, the effort mapping,
  the count units, the counted rules, the legacy path, and the published rows.
  Owner role: review-a.

  Evidence:
  - Review A at HEAD `d30138e3857fb37d951ee10e795f1eb5274a3c17`. Route
    `volcengine-agent-plan/glm-5.4#high`, run_id 10194. Artifacts
    `measure/runs/real_work_rows_20261211/review-a-p2-d30138e.json` and
    `.log`.
  - FR-1, FR-2, FR-3, FR-5 and FR-6 hold in the diff `5720b88..d30138e`. The
    three Red files pass at HEAD with 11, 11 and 3 checks. Revision 14 holds
    0 rows with the reason `routes of mixed effort`, and every build row
    keeps `accepted <= known <= tasks`.
  - F1 is blocking: the `null rate` counted rule hides three below-floor
    build rows from the picker. Fix round for Phase 1b.
  - F2 to F7 are nonblocking and go to `measure/tech-debt.md`.
- [x] 2.1a `d0476ff` Close Review A F1 (rerun Review A on the final HEAD after 1b.4)
  Owner role: review-a.

  Evidence:
  - The Review A rerun at `d0476ff` passes with empty `blocking_findings`.
    Artifacts `measure/runs/real_work_rows_20261211/review-a-p2-d0476ff.json`
    and `.log`. Route `openai/gpt-6.2-sol#high`, run_id 10206.
  - F1 is closed. The exporter counts a producer route row on its task
    counts alone. The null rate leaves `first_round_accepted` null.
  - The focused file `harness/tests/meta/evidence-real-work-counted.test.ts`
    gives 7 checks, 7 pass, exit 0 at `d0476ff` (log line: `PASS=7, FAIL=0`).
  - Revision 15 holds the three required build rows counted
    (`deepseek/deepseek-flash#high` 23/4/1,
    `minimax-cn-coding-plan/MiniMax-M3.1-Flash` 28/8/4,
    `opencode/tinsel-alpha-free` 45/2/2) and one tests row
    (`opencode/deepseek-v4.1-flash#high` 5/3/1).
  - HEAD advanced to `cbd9b23` by two log-only commits.
    `git diff --name-only d0476ff..cbd9b23` lists only
    `measure/runs/real_work_rows_20261211/compare-titles-p1b.log` and
    `measure/runs/real_work_rows_20261211/green-p1b-92b9232.log`.
    The result stays bound to `d0476ff`.
  - Role gate: `python3
    /home/daniebo/.agents/skills/measure-orchestrator/scripts/measure_interphase_checks.py
    role-gate --repo . --role measure-review-a-correctness --track
    real_work_rows_20261211 --phase "Phase 1b: Count rows on task counts
    (Review A F1)" --baseline
    7640dbf9aa75f78448c31c5e08f12b877ed3dcd1 --result-file
    measure/runs/real_work_rows_20261211/review-a-p2-d0476ff.json --log-file
    measure/runs/real_work_rows_20261211/review-a-p2-d0476ff.log`
    → output `PASS: review-a gate passed`, exit code 0. The gate refused
    nothing. It reads the Phase 1b heading, and every Phase 1b task is
    `[x]`. The open task 2.2 does not block this gate.
  - F8, F9 and F10 are nonblocking notes. They go to
    `measure/tech-debt.md`.
- [x] 2.2 `cbd9b23` Closeout. The track is a light lane. No final acceptance runs.
  Archive the track and update the registry. Owner role: orchestrator.

  Evidence:
  - Pre-closeout HEAD is `cbd9b23`. The track moves with git mv to
    `measure/archive/real_work_rows_20261211`. The archive commit `19651f1`
    holds the move, the registry and metadata edits, the closeout manifest and
    the index rows. The closeout record commit writes
    `measure/runs/real_work_rows_20261211/closeout-19651f1.json`.
  - The light lane runs no final acceptance. The last quality check is the
    Review A rerun at `d0476ff`, which passes with empty blocking findings.
  - The registry entry under `## Archived Tracks` reads: "Real-work evidence
    rows: one route at one effort, true counts. Published evidence revision 15
    (cb4ecb3): no mixed-effort rows, true known counts, route rows counted on
    task counts. Deferred: batch build rows for deepseek-v4.1-flash (Go reset
    2026-12-18) and gpt-6-luna (no run path); follow-ups FR-27 and the opencode
    symlink." The metadata description holds the same text.
  - The A9 grep found no test, script or fixture that reads
    `measure/tracks/real_work_rows_20261211`. The project test gate runs after
    the move.
  - `measure/tech-debt.md` holds the Review A rerun notes F8, F9 and F10 and
    the record notes of 2026-12-11.
