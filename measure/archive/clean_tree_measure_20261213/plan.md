# Implementation plan — clean_tree_measure_20261213

The evidence exporter ignores dirty Measure files. Spec: `spec.md`.
Test strategy: `test-strategy.md`. Base commit: `cc15331`.

Origin: the daily job failed on 2026-12-12 with `evidence: exporter exited 2`
(PM order of 2026-12-13 01:10, decision 3).

This is a light track. It has one Review A round. It has no Review B, Review
C, UX review, adversarial round, phase acceptance, or final acceptance.
Section 5 of `test-strategy.md` gives the reason for each role.

The checkout holds untracked paths that are not the work of this track:
`.opencode/`, `harness/harness/`, and `harness/wt.txt`. The PM owns them.
Leave them alone. Stage by explicit path only. Do not push. Do not touch the
timer. Do not run `harness/cron-daily.sh`.

## Marker use

- `[ ]` marks a task that is open and not started.
- `[~]` marks the task that is open now.
- `[x]` marks a task that is done. Its line carries a commit SHA or an
  `Evidence:` line.
- `[b]` marks a task that waits. Its line names the owner of the wait.

## Commit messages

- `measure(clean_tree_measure):` for the plan edits and the registry edits.
- `test(clean_tree_measure):` for the Red test commit.
- `fix(clean_tree_measure):` for the Green fix.

Every commit body holds the line `track_id: clean_tree_measure_20261213`.

## Test commands

Run every command through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`. Set
`TMPDIR=/home/daniebo/pg` (a path of 23 bytes or less, for EV-154) and
`set -o pipefail`. Run one test file at a time with `--maxWorkers=1`. Exit
code 75 means the load guard held the run. Stop and retry the same command
later.

Inner-loop command form:

```bash
TMPDIR=/home/daniebo/pg /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run <file> --maxWorkers=1"
```

The two logic gates of the repo `AGENTS.md` run once, at the end of task 2.2:

```bash
TMPDIR=/home/daniebo/pg /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && npm run test:meta:logic"
TMPDIR=/home/daniebo/pg /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_TRACK=change npm run test:meta:logic"
```

The expected result is exit 0 with `new_red` 0.

## Phase 1: Red

- [x] 1.1 Write the failing cases CT-1 to CT-9 of `test-strategy.md` in — `23622f0982aee4261ace374173e22703716e53c9`
  `harness/tests/meta/evidence-file.test.ts`. Remove `measure/notes.json` from
  the unlisted list of case ADV-DT-4 (section 4 of the strategy). Change no
  other existing case. Owner role: mid-red.
  Evidence: base at `1233b73` (`evidence-file.test.ts` through heavy-run):
  exit 0, 169 passed (173 checks, PASS=173, FAIL=0). Red run at `23622f0`
  (exporter unchanged): exit 1, 3 failed | 175 passed (178); 182 checks
  (PASS=179, FAIL=3). Failing: CT-1, CT-2 (staged-new state; `??` already
  exits 0 at HEAD), and CT-6, each with exit 2 and the dirty-tree reason in
  both branches. Guards CT-3, CT-4, CT-5, CT-7, CT-8, CT-9 and ADV-DT-4 pass.
  `harness/export-evidence.py` is unchanged. Logs:
  `measure/runs/clean_tree_measure_20261213/{red-1233b73,base-evidence-file-1233b73,red-evidence-file-1233b73}.log`.

- [x] 1.2 Red role gate. Run the gate for `mid-red`. CT-1, CT-2, and CT-6 must — `23622f0982aee4261ace374173e22703716e53c9`
  fail at HEAD for the right reason. The guard cases must pass. Owner role:
  mid-red.
  Evidence: task 1.2 stayed `[~]` during the run. Command:
  `MEASURE_HEAVY_RUN=/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh RED_TEST_COMMAND="TMPDIR=/home/daniebo/pg cd harness && BENCH_META=1 npx vitest run tests/meta/evidence-file.test.ts --maxWorkers=1" python3 ~/.agents/skills/measure-orchestrator/scripts/measure_interphase_checks.py role-gate --repo /home/daniebo/Desktop/lending-desk-bench --role measure-mid-red --track clean_tree_measure_20261213 --phase "Phase 1: Red" --baseline 1233b735c8b19e2461dc38d48c8f6791df87f170 --log-file measure/runs/clean_tree_measure_20261213/red-1233b73.log`
  returned `PASS: mid-red gate passed` with exit code 0. The gate reran
  `evidence-file.test.ts` and read the expected failures in CT-1, CT-2, and
  CT-6. Full record: `measure/runs/clean_tree_measure_20261213/red-1233b73.log`.

## Phase 2: Green

- [x] 2.1 Change `check_clean_tree` in `harness/export-evidence.py` only, in both branches (spec FR-1 and FR-2). Code commit: `b368456d3fea0943e61b76a891d713e1b304b72c`.
  Change no other function and no other file. Owner role: jr-green.
  Evidence: final `evidence-file.test.ts` run exited 0 (178 passed; 182
  checks PASS, 0 FAIL). CT-1 to CT-9 passed. Implementation commit:
  `b368456d3fea0943e61b76a891d713e1b304b72c`.

- [x] 2.2 Run the gates: `evidence-file.test.ts`, then `standing-routine.test.ts`, syntax and Python checks, then both logic gates at the end. Code commit: `b368456d3fea0943e61b76a891d713e1b304b72c`.
  Expect exit 0 and `new_red` 0. Record logs under
  `measure/runs/clean_tree_measure_20261213/`. Owner role: jr-green.
  Evidence: `evidence-file.test.ts` exited 0 (178 passed; 182 checks PASS,
  0 FAIL); `standing-routine.test.ts` exited 0 (114 passed; 114 checks PASS,
  0 FAIL). `bash -n harness/model-guide/update.sh harness/model-guide/preview.sh
  harness/cron-daily.sh` and `python3 -I -m py_compile
  harness/export-evidence.py` exited 0. Both logic gates exited 0: 73 files
  and 1,680 tests passed; `BENCH_TRACK=change` was set for the second gate.
  Implementation commit: `b368456d3fea0943e61b76a891d713e1b304b72c`.

## Phase 3: Review

- [x] 3.1 `d33eb9c` Review A, one round. Check FR-1 to FR-3, the look-alike names, the
  rename and copy rule, and the diff scope (`export-evidence.py` and the test
  file only). Owner role: review-a.
  Evidence: run 10771, route `minimax-cn-coding-plan/MiniMax-M3.1-Flash`,
  status pass at the audited HEAD `d33eb9ca5246a129b6e1cbf59d34242f2efd1ec6`.
  No blocking finding. Two nonblocking findings, both in `measure/tech-debt.md`:
  F1 (the `-z` switch in the branch of `check_clean_tree` without
  `--job-output`) and F2 (the pre-existing `??` skip). The orchestrator ran
  the review-a role gate (phase `Phase 2: Green`, baseline `1233b73`):
  `PASS: review-a gate passed`, exit code 0. Family note: Red kimi (run
  10762), Green openai (run 10764), Review A minimax; the three families are
  independent. Records:
  `measure/runs/clean_tree_measure_20261213/review-a-d33eb9c.{json,log}`.

## Closeout: Archive

This section holds no delivery and is not a phase. The light lane has no final
acceptance.

- [b] 4.1 `d33eb9c` Closeout. Archive the track and update the registry. Owner role:
  closeout. (deferred:closeout) The pre-closeout HEAD is `d33eb9c`. The closeout
  archives the track at `measure/archive/clean_tree_measure_20261213`.
