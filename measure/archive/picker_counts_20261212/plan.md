# Implementation plan — picker_counts_20261212

Bench counts agree with the picker: known tasks and inferred rows. Spec:
`spec.md`. Test strategy: `test-strategy.md`. Base commit: `f6ef239`.

PM hand-off of 2026-12-12 07:25. Priority: ahead of the other open cards.
Needed 2026-12-14.

The track runs the normal gates at the lightest the risk allows. Review B
and Review C are not applicable. Section 5 of `test-strategy.md` gives the
reason for each role.

The checkout holds untracked paths that are not the work of this track:
`.opencode/`, `harness/harness/`, and `harness/wt.txt`. The PM owns them.
Leave them alone.

## Marker use

- `[ ]` marks a task that is open and not started.
- `[~]` marks the task that is open now.
- `[x]` marks a task that is done. Its line carries a commit SHA.

## Commit messages

- `measure(picker_counts):` for the plan edits and the registry edits.
- `test(picker_counts):` for the Red test commits.
- `fix(picker_counts):` for the Green fix.
- `docs(picker_counts):` for the rebuilt evidence file.

## Test commands

Run every command through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`. Set
`TMPDIR=/tmp/pg-green` and `set -o pipefail`. Run one test file at a time
with `--maxWorkers=1`. Exit code 75 means the load guard held the run. Stop
and retry the same command later.

Inner-loop command form:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run <file> --maxWorkers=1"
```

Gate commands:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && npm run test:meta:logic"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_TRACK=change npm run test:meta:logic"
```

The two gate commands follow the repo `AGENTS.md`. The expected result is
exit 0 with `new_red` 0.

The rebuild command of task 2.3:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && ./cron-daily.sh"
```

The daily job calls `python3 harness/export-evidence.py` with
`--out docs/assets/data/evidence.json` and the publish allow-list. The
archived track `real_work_rows_20261211` and the daily job use this command.

## Phase 1: Red

- [x] 1.1 Write the failing case for FR-1 in `c6cbd43`
  `harness/schedule-tests/ingest-known.test.ts`. Load `ingest.py` with
  `importlib`. Call `task_counts` on the two-task list of test-strategy.md
  section 1.2. Assert `tasks` 2 and `known` 1. Edit no existing case. Owner
  role: mid-red.

  Evidence: at HEAD the new case
  `FR-1: task_counts counts a task as known from the task list field` failed
  with `the known count of the task list field: expected 2 to be 1` (the old
  gate-list rule read task A's PASS and task B's FAIL); the three existing
  FR-3 cases passed. Run: exit 1,
  `harness/schedule-tests/ingest-known.test.ts`, 1 failed | 3 passed. Log:
  `measure/runs/picker_counts_20261212/red-6895f29.log`.
  Follow-up: the Green block showed the old FR-3 fixture only passed on the
  gate-list rule; its work rounds now end with `RESULT: PASS`, so the FR-3
  case reads known 2 under both rules while FR-1 still separates them.

- [x] 1.2 Write the failing case for FR-2 and FR-3 in `c6cbd43`
  `harness/tests/meta/evidence-file.test.ts`. Put case EV-132a inside the
  block `EV-120 to EV-132 FR-15 revision 4 outcomes rows`. Build the fixture
  database with `buildOutcomesDb`. Use 10 runs with the notes text
  `inferred: closed by close-runs: the caller reports pass` and 10 runs
  without notes. Assert decided 10. Add the four traps of test-strategy.md
  section 1.1. Keep EV-129 as it is. Owner role: mid-red.

  Evidence: at HEAD the new case
  `EV-132a the inferred filter drops the inferred rows from the decided count`
  failed with `EV-132a the decided count must read 10, not 20: expected 20 to
  be 10` (HEAD has no filter). The EV-132a guard case (`Inferred:`,
  ` inferred:`, `''`, NULL are kept) and EV-129 passed. Run: exit 1,
  `harness/tests/meta/evidence-file.test.ts`, 1 failed | 166 passed. Log:
  `measure/runs/picker_counts_20261212/red-6895f29.log`.

- [x] 1.3 Red role gate in `ea6f4c8`. Run the gate for `mid-red`. The new cases must fail
  at HEAD for the right reason. Record each failing case in the Red log.
  Owner role: mid-red.

  Evidence: `measure_interphase_checks.py role-gate --role measure-mid-red`
  printed `PASS: mid-red gate passed`, exit 0, at HEAD `d712dad` (baseline
  `6895f295`). The gate ran the joined Red command and saw exit 1. Both
  failing cases are recorded in
  `measure/runs/picker_counts_20261212/red-6895f29.log`.

## Phase 2: Green

- [x] 2.1 Change the known rule in `harness/model-guide/ingest.py` in `30a70cb`, function
  `task_counts`, in one line. A task is known when the field `known` of the
  task list is true. Keep the accepted count as it is. Owner role:
  jr-green.

  Evidence: the docstring of `task_counts` states the new rule. Run:
  `schedule-tests/ingest-known.test.ts` exit 0, 4 passed. Log:
  `measure/runs/picker_counts_20261212/green-a99c00d.log`.

- [x] 2.2 Change the query in `harness/export-evidence.py` in `30a70cb`, function
  `read_outcomes_db`, to
  `SELECT id, started_at, role, route, result FROM runs WHERE substr(coalesce(notes, ''), 1, 9) <> 'inferred:'`.
  Change no other line of the file. Owner role: jr-green.

  Evidence: `tests/meta/evidence-file.test.ts` exit 0, 167 passed (EV-132a,
  its guard case, EV-129). On the live outcomes database the filter gives 48
  groups and 3,951 decided runs; without it 55 groups and 5,018.

- [x] 2.3 Rebuild in `11018bf` `docs/assets/data/evidence.json` with the rebuild command
  above. Report the counts: known against tasks, groups with a known task,
  and the groups total. Owner role: orchestrator.

  Evidence: local steps only, in job order: `ingest.sh` (exit 0, writes
  `real-work.json`, `model-guide.json`, `index.html`), then
  `export-evidence.py` (exit 0, revision 16 to 17, `bench_commit` `30a70cb`).
  No `cron-daily.sh`, no push, no network; the catalog flag was left out.
  Counts of the ingest producer rows (route and role): 26 groups, 26 with a
  known task; 9 coder groups, 9 with a known task; tasks 382, known 367,
  accepted 77. Public `real-work.json`: known 359 of 382 tasks (102 of 372
  before). `evidence.json`: 17 of 19 task rows hold a known task (14 before);
  48 decided outcome rows before and after (decided sum 3,921 before, 3,951
  after). Log: `measure/runs/picker_counts_20261212/green-a99c00d.log`.

- [x] 2.4 `55d2a3d` Run the two logic gates. The result must read exit 0 with
  `new_red` 0. Record the logs under
  `measure/runs/picker_counts_20261212/`. Owner role: jr-green.

  Evidence: both gates ran on HEAD `11633db` through `heavy-run.sh`, one at a
  time. `npm run test:meta:logic`: exit 0, Test Files 71 passed (71), Tests
  1617 passed (1617), `new_red` 0 (no failing test). `BENCH_TRACK=change npm run
  test:meta:logic`: exit 0, Test Files 71 passed (71), Tests 1617 passed
  (1617), `new_red` 0. Logs:
  `measure/runs/picker_counts_20261212/gate-logic-11633db.log` and
  `measure/runs/picker_counts_20261212/gate-change-11633db.log`.

- [x] 2.5 `9a6e06e` Adversarial round. Run the cases of test-strategy.md
  section 6. Owner role: adversarial-testing.

  Moved from Phase 3 task 3.2 by the orchestrator ruling of 2026-12-12 after
  final acceptance FA-2: a delivery task in the review phase needs a Phase 3
  acceptance result; the Phase 2 acceptance ran this file.

  Evidence: result files
  `measure/runs/picker_counts_20261212/adversarial-a00fdc9.json` and
  `adversarial-a00fdc9.log`, committed in `9a6e06e` with the test file. Route
  `volcengine-agent-plan/glm-5.4#high`, run_id 10412; the same family as
  Review A. The brief records the overlap, and no other route fitted. Status
  pass at `a00fdc9`. 14 cases in
  `harness/tests/meta/picker-counts-adversarial.test.ts` (tests commit
  `9a6e06e`), all pass. No blocking finding; nonblocking ADV-P2-1, ADV-P2-2
  and ADV-P2-3, copied to `measure/tech-debt.md`. The orchestrator ran the
  role gate: PASS, exit 0.

## Phase 3: Review and acceptance

Phase 3 holds no delivery: Review A, the two phase acceptances and the
Phase 3 acceptance (task 3.6). The final acceptance and the closeout are
closeout-section items: the final acceptance is a workflow step and the
closeout is task 4.2. The orchestrator ruling of 2026-12-12 (final acceptance
answers 2 and 4) moved them, as in go_catalog Phase 6 and site_prose Phase 3e.

Orchestrator ruling 2026-12-12: record-commit coverage: after the Phase 1,
2 and 3 acceptances at the amended HEAD, only plan files and measure/runs
artifacts are committed; the final acceptance reads them.

- [x] 3.1 `7ba5113` Review A. Check FR-1 to FR-4, the case-sensitive filter, the
  notes column, and the rebuilt counts. Owner role: review-a.

  Evidence: result files
  `measure/runs/picker_counts_20261212/review-a-a00fdc9.json` and
  `review-a-a00fdc9.log`. Route `volcengine-agent-plan/glm-5.4#high`, run_id
  10411. Status pass at `a00fdc9`, phase `Phase 2: Green`, baseline
  `a99c00d2292bf59ae60732ebc27c5237925714e0`. No blocking finding;
  nonblocking RA-P2-1 to RA-P2-6, copied to `measure/tech-debt.md`. The
  orchestrator ran the role gate: `PASS: review-a gate passed`, exit 0. The
  audit also closed the open point of Green: revisions 16 and 17 of
  `evidence.json` hold the same 48 outcome rows, so the filter removed no
  published row (the database content, the picker's close-runs notes,
  explains the 48).

- [x] 3.3 `acf2dfb` Phase acceptance. Run one acceptance for Phase 1 and one
  acceptance for Phase 2. Owner role: phase-acceptance.

  Evidence: result files
  `measure/runs/picker_counts_20261212/phase-acceptance-p1-6ff6f78.json`
  and `phase-acceptance-p1-6ff6f78.log` (Phase 1: Red),
  `phase-acceptance-p2-6ff6f78.json` and `phase-acceptance-p2-6ff6f78.log`
  (Phase 2: Green). Route `openai/gpt-6.2-sol#high`, run_id 10422 (Phase 1)
  and 10423 (Phase 2). Both status pass at `6ff6f78`, zero blocking
  findings. Phase 1 baseline
  `6895f295e89e763b91490e24ede16221782f5bd2`; Phase 2 baseline
  `a99c00d2292bf59ae60732ebc27c5237925714e0`. The orchestrator ran the role
  gate for each: `PASS: phase-acceptance gate passed`, exit 0. Focused tests
  at `6ff6f78`: `ingest-known` 4, `evidence-file` 167,
  `picker-counts-adversarial` 14, all exit 0. The prerequisite audits Review
  A and adversarial bound to `3cdcf6b` (pairs `-3cdcf6b`); the only commit
  between is `6ff6f78` (eight run artifacts). Public export 359 known of 382
  tasks, 48 decided rows, 3951 runs. History: earlier blocked results at
  `8200582` and `f2270ed`; the interleaved site_prose commit `80f9193`
  caused the blocks, and the tracks were serialized after.
  Rerun at `3d8b1cc` after the plan restructure and the strategy section 7:
  phase-acceptance-p1-3d8b1cc (run 10422) and phase-acceptance-p2-3d8b1cc
  (run 10423), both pass; role gates PASS exit 0 (run by the orchestrator);
  the 6ff6f78 results stay as history.

- [x] 3.6 `3d8b1cc` Phase acceptance for Phase 3. Check the closed Phase 3
  (Review A, the two phase acceptances) against the spec and the plan. Run
  the gate values of test-strategy.md section 7 once. The role writes
  `measure/runs/picker_counts_20261212/phase-acceptance-p3-<short head>.json`.
  The role gate runs with `--phase "Phase 3: Review and acceptance"`. Owner
  role: phase-acceptance.

  Evidence: result files
  `measure/runs/picker_counts_20261212/phase-acceptance-p3-3d8b1cc.json` and
  `phase-acceptance-p3-3d8b1cc.log`. Run 10468, route
  `openai/gpt-6.2-sol#high`. Status pass at `3d8b1cc`, zero blockers. Gate
  values: PROJECT_LINT exit 0; PROJECT_CHECKS exit 0 (1 file, 167 tests, 171
  checks); PROJECT_TESTS exit 0 (2 files, 18 tests). Review A and adversarial
  bound to `24092ac`; only four run artifacts follow it (`3d8b1cc`).

## Closeout: Final acceptance and archive

This section holds no delivery and is not a phase: it holds the final
acceptance and the closeout, which gate the track as in go_catalog Phase 6 and
site_prose Phase 3e. The final acceptance reads the passing phase-acceptance
results of Phase 1, Phase 2 and Phase 3.

Final acceptance (workflow step, was task 3.4): the final-acceptance role
writes measure/runs/picker_counts_20261212/final-acceptance-<short head>.json;
the orchestrator runs the final-acceptance role gate with PROJECT_LINT,
PROJECT_CHECKS and PROJECT_TESTS from test-strategy.md section 7. The plan
lists no open non-deferred task for it, so the gate counts only the closeout,
which is deferred. The result of the final acceptance is recorded in the
closeout record.

- [x] 4.2 `43d1ed0` Closeout (was 3.5). Archive the track and update the registry.
  Owner role: closeout. (deferred:closeout) The closeout role runs after the
  final-acceptance role gate passes; the final-acceptance gate counts no other
  open task.

  Evidence: the pre-closeout HEAD is `43d1ed0`, the audited tree of the
  passing final acceptance
  `measure/runs/picker_counts_20261212/final-acceptance-43d1ed0.json`
  (run 10458, route `openai/gpt-6.2-sol#high`; the orchestrator ran the
  final-acceptance role gate with the three PROJECT_* values of
  test-strategy.md section 7: `PASS: final-acceptance gate passed`, exit 0).
  The closeout moves the track to `measure/archive/picker_counts_20261212`,
  records the registry and index updates in
  `measure/archive/picker_counts_20261212/automation-supervisor-closeout-manifest.json`
  and the closeout result in `closeout-<sha>.json` and `closeout-<sha>.log`.
  The A9 pre-move grep finds no tracked test or script that reads the old
  path `measure/tracks/picker_counts_20261212`.
