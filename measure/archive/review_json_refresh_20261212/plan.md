# Implementation plan — review_json_refresh_20261212

Restore the review.json refresh in the model-guide update. Spec: `spec.md`.
Test strategy: `test-strategy.md`. Base commit: `8eec15a`.

Origin: finding F5 of the final acceptance of `site_prose_20261206`. The
orchestrator deferred it to this track under the PM instruction of
2026-12-12 13:30.

The track runs the normal gates at the lightest the risk allows. Review B,
Review C, and the UX browser review are not applicable. Section 5 of
`test-strategy.md` gives the reason for each role.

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

- `measure(review_json_refresh):` for the plan edits and the registry edits.
- `test(review_json_refresh):` for the Red test commits and the adversarial
  test commit.
- `fix(review_json_refresh):` for the Green fix.

Every commit body holds the line `track_id: review_json_refresh_20261212`.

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

The two logic gates of the repo `AGENTS.md` run once, in the final
acceptance role at the end of the track:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && npm run test:meta:logic"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_TRACK=change npm run test:meta:logic"
```

The expected result is exit 0 with `new_red` 0.

## Phase 1: Red [checkpoint: 980351c]

- [x] 1.1 Write the failing cases in `harness/model-guide-tests/update-pages.test.ts`. — `fb044dc791fe529db3452c3369f7a298a1cf6c2b`
  Evidence: `TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run model-guide-tests/update-pages.test.ts --maxWorkers=1"` exited 1. R1, R4, and R6 failed for the missing JSON refresh. R2, R3, and R5 passed. Full output: `measure/runs/review_json_refresh_20261212/red-cbfbffb.log`.
  Evidence (hermetic fixtures): The rerun exited 1 with R1, R4, and R6 failing; 10 cases passed. Each fixture excludes live review scores and asserts that the score directory is absent before case setup. Output: `/tmp/pg-green/update-pages-hermetic.log`.

- [x] 1.2 Red role gate. Run the gate for `mid-red`. The new cases must fail at HEAD for the right reason. Owner role: mid-red. — `2e499f80c1f16bbb4a684e6ef9b5f82a5275ae2d`
  Evidence: `MEASURE_HEAVY_RUN=/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh RED_TEST_COMMAND="TMPDIR=/tmp/pg-green cd harness && BENCH_META=1 npx vitest run model-guide-tests/update-pages.test.ts --maxWorkers=1" python3 ~/.agents/skills/measure-orchestrator/scripts/measure_interphase_checks.py role-gate --repo /home/daniebo/Desktop/lending-desk-bench --role measure-mid-red --track review_json_refresh_20261212 --phase "Phase 1: Red" --baseline cbfbffb21583945d99ece8e5051acb268efbb3cf --log-file measure/runs/review_json_refresh_20261212/red-cbfbffb.log` returned `PASS: mid-red gate passed` with exit code 0. The test run had the expected failures in R1, R4, and R6. Full evidence: `measure/runs/review_json_refresh_20261212/red-cbfbffb.log`.

- [x] 1.3 Red round 2: add the daily-path cases of `test-strategy.md` — `5a5609f`
  section 8 (RJ-D1 to RJ-D4, and the change of the seven-path cases to eight
  paths). Owner role: mid-red. Record its Red gate evidence: the new and
  changed cases fail at HEAD for the right reason, and the guard cases pass.
  Review A F1 of 2026-12-12 and spec amendment A1 cause this task.
  Evidence: base at `e294218` (heavy-run, one file at a time): `evidence-file.test.ts`
  exit 0, 167 passed; `standing-routine.test.ts` exit 0, 111 passed. After the
  edits, `cron-daily.sh` unchanged: `evidence-file.test.ts` exit 0, 169 passed
  (guards RJ-D1, RJ-D2); `standing-routine.test.ts` exit 1, 10 failed | 104
  passed (R-DT-5, R-DT-5b, R-DT-6, RJ-D3, RJ-D4, ADV-DT-11 x4, ADV-DT-26: the
  job passes seven paths, not eight). Guard RJ-D5 passes. Gate: `role-gate
  --role measure-mid-red --phase "Phase 1: Red" --baseline e294218` returned
  `PASS: mid-red gate passed`, exit 0. Logs:
  `measure/runs/review_json_refresh_20261212/{red-e294218,base-*-e294218,red2-*-e294218}.log`.

- Late finding T1: tech-debt (the finding names a test assertion that uses `toContain`, and states no wrong output for a consumer)
- Late finding T2: tech-debt (the finding names a missing Red case in the phase 1 table, and states no wrong output for a consumer)
- Late finding T3: tech-debt (the finding names a test that reads the exporter source text, and states no wrong output for a consumer)
- Late finding T4: tech-debt (the finding names a stale comment, and states no wrong output for a consumer)

## Phase 2: Green [checkpoint: f2d0e18]

- [x] 2.1 Restore the JSON refresh in `harness/model-guide/update.sh`: the — `6a281410`
  variables `PUBLISH_REVIEW` and `PUBLISH_SCORE`, the helper
  `score_has_complete_route`, the `cmp` rule, the copy of the score file to
  `$CAND/docs/assets/data/review.json`, and the entry in `COMMIT_REL`. Read
  `git show 48e0e57 -- harness/model-guide/update.sh` for the removed lines.
  Restore no HTML part. Copy `$SCORES` directly (spec, Problem). Update the
  header comment. Change no other file. Owner role: jr-green.
  Evidence: `git diff 8eec15a -- harness/model-guide/preview.sh
  harness/cron-daily.sh harness/export-evidence.py` is empty. The restored
  lines match `48e0e57` except that the D1 branch also sets `PUBLISH_SCORE=1`
  (spec FR-1, decision D1) and the copy reads `$SCORES` directly (spec,
  Problem). Full log: `measure/runs/review_json_refresh_20261212/green-98d80c5.log`.

- [x] 2.2 Run the gates of this phase: the update-pages test file alone, then — `de8fe74`
  `PROJECT_LINT`, `PROJECT_CHECKS`, and `PROJECT_TESTS` of test-strategy.md
  section 7. Record the logs under `measure/runs/review_json_refresh_20261212/`.
  The two logic gates run once, in the final acceptance. Owner role:
  jr-green.
  Evidence: all through `heavy-run.sh`, `TMPDIR=/tmp/pg-green`,
  `--maxWorkers=1`. Red rerun at `98d80c5` before the change: exit 1,
  3 failed | 10 passed (13), R1/R4/R6 fail on the missing review.json.
  After `6a281410`: `PROJECT_LINT` (bash -n on the three scripts) exit 0;
  `update-pages.test.ts` exit 0, 13 passed (13); `update-exec.test.ts`
  exit 0, 6 passed (6); `update-approval.test.ts` exit 0, 6 passed (6);
  `PROJECT_TESTS` exit 0, 13 passed (13). Logs:
  `measure/runs/review_json_refresh_20261212/green-{red-rerun,update-pages,update-exec,update-approval}-98d80c5.log`.
  No exit code 75 occurred.

- [x] 2.3 Adversarial round. Run the cases of test-strategy.md section 6 in a — `e68801a`
  new test file `harness/model-guide-tests/review-refresh-adversarial.test.ts`.
  Owner role: adversarial-testing.
  Evidence: `measure/runs/review_json_refresh_20261212/adversarial-aa6259d.log`.
  Note (2026-12-12): the round 1 result binds `aa6259d`. The round rebinds at
  `e1fbd95` (run 10618, route `claude-agent/sonnet#xhigh`).
  Artifacts: `measure/runs/review_json_refresh_20261212/adversarial-e1fbd95.{json,log}`.
  The 13 cases of `review-refresh-adversarial.test.ts` rebound.
  The daily-path file `harness/tests/meta/review-daily-adversarial.test.ts`
  holds 35 cases. Its commits are `37f2fd0` and `7847670`.
  The role gate run by the orchestrator returned `PASS` with exit code 0.
  The gate output of the round-3 run is in
  `measure/runs/review_json_refresh_20261212/role-gates-f2d0e18.log`.
  The file passed 35 of 35. The stability fix at `7847670` uses light copies,
  cleanup and longer timeouts. The result holds the nonblocking notes N1 to N3.
  The route shares the family of Red round 2.
  Round 3 rebinds at `f2d0e18` (run_id 10689, route
  `openai/gpt-6.3-astra#high`), status pass, artifacts
  `measure/runs/review_json_refresh_20261212/adversarial-f2d0e18.{json,log}`.
  All 48 cases of the two adversarial files exit 0. Notes N1 to N3 still hold.
  The round adds the late finding ADV-4. It adds no test file and no commit.
  Round 4 rebinds at `19fdca1` (run_id 10699, route
  `openai/gpt-6.3-astra#high`), status pass, artifacts
  `measure/runs/review_json_refresh_20261212/adversarial-19fdca1.{json,log}`.
  All 48 cases exit 0. Notes N1 to N3 still hold. The round adds the late
  finding ADV-5. It adds no test file and no commit. Its role gate returned
  `PASS` with exit code 0. The gate output is in
  `measure/runs/review_json_refresh_20261212/role-gates-19fdca1.log`.

- [x] 2.4 Green: add `docs/assets/data/review.json` to the `--job-output` case — `7ee6475`
  list in `harness/cron-daily.sh` (line 1334; one path, no other change), then
  rerun the gates: `PROJECT_LINT`, `PROJECT_CHECKS`, and `PROJECT_TESTS` of
  `test-strategy.md` section 7. Record the logs under
  `measure/runs/review_json_refresh_20261212/`. Owner role: jr-green.
  Evidence: the change adds the path to the pattern list of the `case "$path"`
  statement that feeds `EVIDENCE_ARGS+=(--job-output "$path")`. The diff
  against the track base `8eec15a` is one line in one file. The exporter and
  `preview.sh` hold an empty diff against `8eec15a`. The committed Red tests
  hold an empty diff against `980351c`.
  Targeted Red rerun before the change (heavy-run, one file at a time,
  `TMPDIR=/tmp/pg-green`, `BENCH_META=1`, `--maxWorkers=1`):
  `tests/meta/standing-routine.test.ts` exit 1, 10 failed | 104 passed (114).
  The failures were R-DT-5, R-DT-5b, RJ-D3, RJ-D4, R-DT-6, ADV-DT-11 x4, and
  ADV-DT-26, all on the seven-path list.
  After the change: `standing-routine.test.ts` exit 0, 114 passed (114);
  `evidence-file.test.ts` exit 0, 169 passed (169); `PROJECT_LINT` exit 0;
  `PROJECT_CHECKS` update-pages 13/13 exit 0, update-exec 6/6 exit 0,
  update-approval 6/6 exit 0, standing-routine 114/114 exit 0,
  evidence-file 169/169 exit 0; `PROJECT_TESTS` 13/13 exit 0; the adversarial
  file 13/13 exit 0. No exit code 75 occurred. Logs:
  `measure/runs/review_json_refresh_20261212/green-{980351c,red-rerun-980351c,standing-routine-980351c,evidence-file-980351c,lint-980351c,checks-*-980351c,tests-update-pages-980351c,adversarial-980351c}.log`.
  The lint log of that round holds no bytes. The lint at `f2d0e18` exits 0 and
  its log is
  `measure/runs/review_json_refresh_20261212/green-lint-f2d0e18.log`.
  The two logic gates stay with the final acceptance.

- Late finding ADV-4: tech-debt (the finding names a record, and states no wrong output for a consumer)
- Late finding F3: tech-debt (the finding names a test stub, and states no wrong output for a consumer)
- Late finding F4: tech-debt (the finding names a debt register, and states no wrong output for a consumer)
- Late finding ADV-5: tech-debt (the finding names a debt register, and states no wrong output for a consumer)
- Late finding NB2: tech-debt (the finding names plan claims without a gate log, and states no wrong output for a consumer)
- Late finding NB3: tech-debt (the finding names an empty lint log, and states no wrong output for a consumer)
- Late finding NB4: tech-debt (the finding names a plan record, and states no wrong output for a consumer)

## Phase 3: Review and acceptance

Phase 3 holds no delivery: Review A, the phase acceptances of Phase 1 and
Phase 2, and the Phase 3 acceptance (task 3.3).

- [x] 3.1 Review A. Check FR-1 to FR-4, the restored lines against — `e1fbd95`
  `48e0e57`, the leak candidate path, the symlink refusal list, D1, and the
  one-path change of `cron-daily.sh` (AC-6). Rerun at the new HEAD after task
  2.4 and the adversarial rebind round. Owner role: review-a.
  History: round 1 at `aa6259d`: blocked F1, artifacts
  `measure/runs/review_json_refresh_20261212/review-a-aa6259d.{json,log}`.
  Evidence: Review A round 2. Artifacts:
  `measure/runs/review_json_refresh_20261212/review-a-e1fbd95.{json,log}`.
  Route `claude-agent/opus#high`, run_id 10617, status pass.
  F1 of round 1 is closed. `harness/cron-daily.sh:1334` gains exactly
  `docs/assets/data/review.json`. `harness/export-evidence.py` and
  `harness/model-guide/preview.sh` hold no diff.
  `harness/model-guide/update.sh` holds no diff since `6a28141`.

  The probe of the real `check_clean_tree` exited 0. A changed tracked
  `review.json` is allowed. An unlisted tracked change is refused.
  `tests/meta/standing-routine.test.ts` passed 114 of 114.
  `tests/meta/evidence-file.test.ts` passed 169 of 169. Today's live score
  equals the published `docs/assets/data/review.json`. The role gate run by
  the orchestrator returned `PASS: review-a gate passed` with exit code 0.
  Its phase was `Phase 2: Green`. Its baseline was
  `98d80c592372e109cf396599aad0dcd41ed2c9e9`.
  The gate output of the round-3 run at `f2d0e18` is in
  `measure/runs/review_json_refresh_20261212/role-gates-f2d0e18.log`.

  F3 is nonblocking. It is a late finding for tech debt. The ingest stub at
  `harness/tests/meta/standing-routine.test.ts:1312` has a bash syntax error.
  RJ-D4 failed on the list assertion at Red with exit 3, not the exit 2 of the
  strategy. AC-6 stays covered by RJ-D3, RJ-D1, the probe and the adversarial
  file. Family overlap: Review A and the adversarial role (claude) share the
  family of Red round 2 (`claude-agent/sonnet#high`, run 10544).
  Round 3 rebinds at `f2d0e18` (run_id 10688, route
  `openai/gpt-6.3-astra#high`), status pass, artifacts
  `measure/runs/review_json_refresh_20261212/review-a-f2d0e18.{json,log}`.
  F1 stays closed. F3 still holds and stays nonblocking. The round adds no
  commit.
  Round 4 rebinds at `19fdca1` (run_id 10698, route
  `openai/gpt-6.3-astra#high`), status pass, artifacts
  `measure/runs/review_json_refresh_20261212/review-a-19fdca1.{json,log}`.
  F1 stays closed. F3 still holds. The round adds the late finding F4. It adds
  no commit. Its role gate returned `PASS` with exit code 0. The gate output
  is in
  `measure/runs/review_json_refresh_20261212/role-gates-19fdca1.log`.

- [x] 3.2 Phase acceptance. Run one acceptance for Phase 1 and one acceptance — `f2d0e18`
  for Phase 2. Owner role: phase-acceptance.
  Evidence: two results at the audited HEAD
  `f2d0e18f51da5f2da5a4e95aa3ada30ca2d53a88`. Route `claude-agent/sonnet#xhigh`,
  run_id 10690. Both status pass with zero blocking findings.
  Phase 1: Red, base `8eec15a`, artifacts
  `measure/runs/review_json_refresh_20261212/phase-acceptance-p1-f2d0e18-r2.{json,log}`.
  Phase 2: Green, base `98d80c5`, artifacts
  `measure/runs/review_json_refresh_20261212/phase-acceptance-p2-f2d0e18.{json,log}`.
  The role gates for both run at this HEAD. The four gate outputs are in
  `measure/runs/review_json_refresh_20261212/role-gates-f2d0e18.log`. Each gate
  returned `PASS` with exit code 0.
  Both roles ran the gate values of test-strategy.md section 7 through
  `heavy-run.sh`, one file at a time. `PROJECT_LINT` exit 0. update-pages
  13/13, update-exec 6/6, update-approval 6/6, standing-routine 114/114,
  evidence-file 169/169, each exit 0. `PROJECT_TESTS` 13/13 exit 0. No exit
  code 75 occurred.
  The Phase 1 role checked the Red bite at the Red base. The update-pages cases
  fail 3 of 13 (R1, R4, R6). The standing-routine cases fail 10 of 114
  (R-DT-5, R-DT-5b, R-DT-6, ADV-DT-11 x4, ADV-DT-26, RJ-D3, RJ-D4). RJ-D5
  passes as a guard. No Green commit edited a Red test.
  The Phase 2 role checked tasks 2.1 to 2.4 against the commits and the logs:
  `6a28141`, `de8fe74`, `e68801a` with `37f2fd0` and `7847670`, and `7ee6475`.
  The blocked attempt of 2026-12-12 stays on disk as
  `measure/runs/review_json_refresh_20261212/phase-acceptance-p1-f2d0e18.{json,log}`.
  Its finding G1 is withdrawn. Both prerequisite results name `f2d0e18`, so no
  carry-forward exception applies.
  Nonblocking findings: F3 (carried), T1 to T3, N1 to N3, and the three stale
  test files of test-strategy.md section 7. All of them are in
  `measure/tech-debt.md`.
  Note: this plan commit moves HEAD past `f2d0e18`. A plan commit touches no
  test file, so the prerequisite results of task 3.3 must name the new HEAD.
  Task 3.3 needs fresh Review A, adversarial and acceptance results.
  The round rebinds at `19fdca1` (run_id 10700, route
  `claude-agent/sonnet#xhigh`), status pass, artifacts
  `measure/runs/review_json_refresh_20261212/phase-acceptance-p1-19fdca1.{json,log}`
  and
  `measure/runs/review_json_refresh_20261212/phase-acceptance-p2-19fdca1.{json,log}`.
  The phase bases stay `8eec15a` for Phase 1 and `98d80c5` for Phase 2. Both
  role gates returned `PASS` with exit code 0. The gate outputs are in
  `measure/runs/review_json_refresh_20261212/role-gates-19fdca1.log`.

- [x] 3.3 Phase acceptance for Phase 3. Check the closed Phase 3 (Review A and — `19fdca1`
  the two phase acceptances) against the spec and the plan. Run the gate
  values of test-strategy.md section 7 once. The role gate runs with
  `--phase "Phase 3: Review and acceptance"`. Owner role: phase-acceptance.
  Evidence: status pass at the audited HEAD
  `19fdca16039d35a004a4a79d1977166a75cf7a72`, route `claude-agent/sonnet#xhigh`,
  run_id 10706, zero blocking findings. Artifacts
  `measure/runs/review_json_refresh_20261212/phase-acceptance-p3-19fdca1.{json,log}`.
  The phase base is `f2d0e18`. The phase holds no delivery:
  `git diff f2d0e18 19fdca1 -- harness docs` is empty.
  All four prerequisite results name the audited HEAD: Review A round 4, the
  adversarial round 4, and the two phase acceptances of task 3.2. Their role
  gates returned `PASS` with exit code 0. The gate outputs are in
  `measure/runs/review_json_refresh_20261212/role-gates-19fdca1.log`.
  The role ran the gate values of test-strategy.md section 7 once through
  `heavy-run.sh`, one file at a time. `PROJECT_LINT` exit 0. update-pages
  13/13, update-exec 6/6, update-approval 6/6, standing-routine 114/114,
  evidence-file 169/169, each exit 0. `PROJECT_TESTS` 13/13 exit 0. No exit
  code 75 occurred. The role did not run the two logic gates; they stay with
  the final acceptance.
  The role checked the claims of tasks 3.1, 2.3 and 3.2 against the logs and
  the commits. It found no masking, no stale intentional-red case, and no
  plan or commit-SHA mismatch. The late-finding lines of this track match the
  required form.
  The finding G1 of the blocked attempt of 2026-12-12 is withdrawn.
  Nonblocking findings: F3, F4, ADV-5, T1 to T4, N1 to N3, ADV-4, NB2 to
  NB4, and G2. All of them are in `measure/tech-debt.md`.
  Note: this commit moves HEAD past `19fdca1`. It changes the plan of the
  track, the debt register of the repo and the run artifacts of the track.
  The debt register is a path of the track, so the final acceptance needs a
  rebind round at the new HEAD: Review A, the adversarial pass and the three
  phase acceptances run again there, and the final acceptance reads those
  results. The round 5 artifacts and the role gates are in
  `measure/runs/review_json_refresh_20261212/`.

- Late finding G2: tech-debt (the finding names a plan record, and states no wrong output for a consumer)

## Closeout: Final acceptance and archive

This section holds no delivery and is not a phase. It holds the final
acceptance and the closeout. The final acceptance reads the passing
phase-acceptance results of Phase 1, Phase 2, and Phase 3.

Final acceptance (workflow step, not a plan task): the final-acceptance role
writes `measure/runs/review_json_refresh_20261212/final-acceptance-<short head>.json`.
The role runs the two logic gates once and the three `PROJECT_*` values of
test-strategy.md section 7. The orchestrator runs the final-acceptance role
gate with the same three values. The plan lists no open non-deferred task for
it, so the gate counts only the closeout, which is deferred. The result is
recorded in the closeout record.

Round 5 record (commit `0f34499`). The commit holds the audits and the
acceptances at `dbec4ab`:

- Review A: `review-a-dbec4ab`, run 10707, route `openai/gpt-6.3-astra#high`.
- Adversarial pass: `adversarial-dbec4ab`, run 10710, same route.
- Phase acceptances: p1 run 10712, p2 run 10713, p3 run 10714, each on route
  `claude-agent/sonnet#xhigh`.
- The five role gates returned `PASS` with exit code 0. The gate outputs are
  in `measure/runs/review_json_refresh_20261212/role-gates-dbec4ab.log`.
- Late findings of round 5: ADV-6 (this plan pinned a count of late-finding
  lines; the Phase 3 acceptance text now holds no count) and G3 (the gate log
  of the round held one gate block; `0f34499` completes it). Both are in
  `measure/tech-debt.md`.

Final acceptance record. Result:
`measure/runs/review_json_refresh_20261212/final-acceptance-0f34499.{json,log}`,
run 10721, route `openai/gpt-6.2-sol#high`, status pass at the audited HEAD
`0f3449928dabafb82672da0bbc7470ee900abd38`, baseline `8eec15a`.

- Both logic gates exit 0 with 73 files, 1671 tests and `new_red` 0.
  `TMPDIR=/home/daniebo/pg` was set.
- `PROJECT_LINT`, the five `PROJECT_CHECKS` files and `PROJECT_TESTS` exit 0.
- The orchestrator ran the final-acceptance role gate with phase
  `Phase 4: Final acceptance and closeout`: `PASS`, exit code 0.
- Family deviation: the final acceptance shares the OpenAI family with
  Review A (`openai/gpt-6.3-astra`). The picks left no other family: the
  phase acceptances use Claude, DeepSeek is metered and not approved, and
  there is no Green family left.

- [b] 4.1 `0f34499` Closeout. Archive the track and update the registry.
  Owner role: closeout. (deferred:closeout) The closeout role runs after the
  final-acceptance role gate passes. The final-acceptance gate counts no
  other open task. The pre-closeout HEAD is `0f34499`. The closeout archives
  the track at `measure/archive/review_json_refresh_20261212`.
