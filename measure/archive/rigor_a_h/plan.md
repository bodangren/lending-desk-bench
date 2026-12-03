# Implementation plan — rigor_a_h

This plan adds 5 scenario criteria to the A–H set. A control proves that
each criterion can fail. The stored corpus shows whether the set separates
models, with no model call. Scoring does not change. Spec: `spec.md`. Test
strategy: `test-strategy.md`. Corpus: `corpus.json`. Base commit: `e449c63`.

Order: contract and setup, then tests (Red), then implementation (Green),
then the separation measurement, then activation, docs, and doctor.

Constraints for every role:

- Do not edit `fixture/` or a model-visible track file (spec NFR-2).
- Send no model call (spec NFR-1).
- Phases 2 to 4 happen only in the worktree `../lending-desk-bench-rigor` on
  the branch `rigor-a-h` (spec NFR-3). Do not edit `harness/` in `main`
  before task 5.2.
- Never write to a corpus run in `main` (spec NFR-4).
- Preserve unrelated dirty work. Stage files by explicit path only.
- Red (Phase 2) changes only `harness/tests/meta/**` and `measure/`.

Marker use:

- `[~]` marks the task that is open now.
- `[b]` with a trailing `deferred:<owner>` marks a task that waits for an
  earlier task or for an owner decision. The orchestrator changes it to `[~]`
  when its phase opens.
- `[x]` needs a commit SHA in the task line.
- While a `[b]` task remains, exactly one task is `[~]`. Its first line
  does not hold the word `deferred`. When the `[~]` task closes, the same
  edit marks the next task `[~]`. Reason: anti-pattern A12. The status
  checker reads no `[b]` task, so a plan with only `[x]` and `[b]` tasks
  shows as a closeout candidate. Run `STATUS_CHECK` after each marker
  change.

Gate commands: test strategy section 2 (`RED_TEST_COMMAND`,
`GREEN_TEST_COMMAND`, the control gate, `CANARY build <tree>`,
`TIMED_CANARY`, `NFR6_CHECK`, `SCORING_CHECK`, `CORPUS_SHA`, `PI_SHA`,
`HISTORY_SHA`, `TRUSTED_LIST`, `TRUSTED_CHECK`, `EXPORT_CHECK`,
`NFR10_CHECK`, `NFR10_VERIFY`, `BASE_HASH`, `STATUS_CHECK`, and the
work-list comparison).

## Phase 1: Contract and setup [checkpoint: 9cb192a]

- [x] 1.1 Strategy artifacts: `spec.md`, `plan.md`, `test-strategy.md`, `corpus.json`, `metadata.json`, `index.md`, and the registry rows in `measure/tracks.md` and `measure/index.md`. 07b4df8
  The strategy role wrote them on 2026-10-25 and did not commit them. The
  orchestrator commits them and records the SHA here. The audit of 4bc286a
  found seven findings, fixed at c73b6d6.
  - Verify: `python3 ~/.agents/skills/measure-orchestrator/scripts/measure_interphase_checks.py role-gate --repo . --role strategy --track rigor_a_h --log-file measure/runs/rigor_a_h/strategy.log` prints `PASS: strategy gate passed`.
  - Verify: `jq -c '.counts' measure/tracks/rigor_a_h/corpus.json` prints `{"runs":49,"stored_saturated":22,"stored_saturated_models":10,"opencode_runs":8,"pi_runs":41}`.
- [x] 1.2 Worktree and toolchain. 0ec436b The precondition is met. The orchestrator
  committed the untracked hashed sources in `main` at e9fb565, and
  `npm run test:meta:logic` passed 30 files and 238 tests on that commit.
  Now create `../lending-desk-bench-rigor` on the new branch `rigor-a-h`
  from the current `main` HEAD, and record that SHA as `BASE_COMMIT` in this
  task. Do not branch from e9fb565: that commit still holds the first,
  rejected draft of these track documents. Install the harness and fixture
  dependencies from their lockfiles. Record `CORPUS_SHA` in `main`. In the
  worktree, run `TIMED_CANARY base<k> base` for each k from 1 to 5. Record the
  five `GRADE_TIME` lines in this task. 0ec436b
  - Result: BASE_COMMIT=0ec436b690cbddf75be9b6258e411197d142fb17. The worktree
    `../lending-desk-bench-rigor` is on branch `rigor-a-h` at that commit.
    Harness and fixture `npm ci` from their lockfiles exited 0 through
    `heavy-run.sh`. One fixture install retry restored the optional native
    packages `@next/swc-linux-x64-gnu` and `lightningcss-linux-x64-gnu`.
  - Result: CORPUS_SHA=dfd5e3f26a4a813ba25dfe18de97210fa5645e87debb2ea2063cb75e3d71207e.
    All 49 corpus runs had both artifact files. No run folder was missing.
    Re-recorded d9782196fb56b53a0b9cdffe0df995226524ca3214198fc7beb77f34e04caad5 after the rescore of 2026-11-29 03:31 (restamp, no total change)
    Re-recorded c3900c41fcb6c08a601371fd3f04acada3a8efdfa5044e7e2b9a0cac22c501e3 after the WEEK=all rescore of 2026-11-29 20:31-20:43 (restamp, no total change; 127 records rescored, zero totals changed)
    Re-recorded b578e1d47fad51d8116cab09cd5f4ec22872844a1de518c66837ed519c481ed1 after the Vitest 5.1 regrade of 2026-11-29/30 (restamp, no corpus total change)
  - Result: `BASE_HASH` printed the same line in `main` and in the worktree:
    `ee4819cd0d897f18b29c79d3d58fde7543a6a615a4b39da57b10eb44fc2b02bc	25aedcfe8ef6e330dc00fcb44cfec972583860cf625a719226307e7760c2f152`.
    A stale ignored `fixture/tsconfig.tsbuildinfo` was removed from `main` so
    both trees hash the same file set.
  - Result: `git -C ../lending-desk-bench-rigor rev-parse --abbrev-ref HEAD`
    printed `rigor-a-h`.
  - Result: the records `runs/canary-rigor-reference-base1` to
    `runs/canary-rigor-reference-base5` each have `valid === true` and
    `total === 100`. `measure/runs/rigor_a_h/grade-time-unpaired.log` holds the
    original 5 `GRADE_TIME suite=base` lines with `exit=0`, preserved after the
    paired measurement replaced `grade-time.log`:
    GRADE_TIME suite=base tree=reference run=canary-rigor-reference-base1 seconds=102.8 exit=0
    GRADE_TIME suite=base tree=reference run=canary-rigor-reference-base2 seconds=104.4 exit=0
    GRADE_TIME suite=base tree=reference run=canary-rigor-reference-base3 seconds=103.0 exit=0
    GRADE_TIME suite=base tree=reference run=canary-rigor-reference-base4 seconds=103.3 exit=0
    GRADE_TIME suite=base tree=reference run=canary-rigor-reference-base5 seconds=103.7 exit=0
  - Verify: `git status --short --untracked-files=all -- harness/bugfix harness/change harness/tests-track harness/tests harness/verify-bugs.ts reference-change` prints nothing in `main`. Result: empty output.
  - Verify: `BASE_HASH` prints the same line in `main` and in the worktree. Result: both lines equal, quoted above.
  - Verify: `git -C ../lending-desk-bench-rigor rev-parse --abbrev-ref HEAD` prints `rigor-a-h`. Result: `rigor-a-h`.
  - Verify: in the worktree, the records `canary-rigor-reference-base1` to `canary-rigor-reference-base5` have `valid === true` and `total === 100` on the base suite. `measure/runs/rigor_a_h/grade-time-unpaired.log` holds 5 `GRADE_TIME suite=base` lines with `exit=0`. Result: pass, 5 lines quoted above.
  - Verify: the plan line of this task holds the `CORPUS_SHA` value. Result: `CORPUS_SHA=dfd5e3f26a4a813ba25dfe18de97210fa5645e87debb2ea2063cb75e3d71207e` is on the line above.
  - Verify: `STATUS_CHECK` prints `STATUS_CHECK=pass blocked=<n> open=1`. Result: `STATUS_CHECK=pass blocked=19 open=1`.

## Phase 2: Test (Red)

Run in the worktree. Red commits on the branch `rigor-a-h`.

- [x] 2.1 `25278b8` Registry meta test `harness/tests/meta/scenario-criteria.test.ts`
  with the 7 checks of test strategy section 3.1. Add the frozen base
  control list `harness/tests/meta/fixtures/scenario-criteria/base-controls.json`.
  - Result: Red. `cd harness && BENCH_META=1 npx vitest run tests/meta/scenario-criteria.test.ts --maxWorkers=1`
    gives `Tests 5 failed | 2 passed (7)`. Each failure names the missing
    inventory id, derivation, test title, or control (`F.return-race is
    missing from CRITERIA`, `missing from UNMAPPED_CRITERIA`, `test file is
    missing: tests/e2e/scenarios.spec.ts`, `needs exactly one sensitivity
    control`, `scenario test is missing from the playwright list`). Checks 5
    (existing controls) and 6 (weights) pass. Full record:
    `measure/runs/rigor_a_h/mid-red-9cb192a.log`.
  - Fix F-G1 `de43ad3`: mainPass excludes the scenario specs, so check 7 can pass; found by Green on d7bef58. Bad-order proof: with `catalogue.spec.ts` temporarily renamed after `scenarios.spec.ts`, check 7 fails with `F.return-race must run after every other main-pass test: expected 43 to be greater than 63`; the rename was reverted before the commit.
  - Verify: `cd harness && BENCH_META=1 npx vitest run tests/meta/scenario-criteria.test.ts --maxWorkers=1` fails, and each failure names a missing inventory id, derivation, test title, or control. Checks 5 and 6 pass.
  - Amendment A1 `e5de70a` (PM 2026-11-29): collateral allow-list and control repairs; see spec amendment. Breakage proof: with a leak pair swapped into the allow-list, check 5 fails with `allow-list must not name leak pair sensitivity-P.searchparams-async/H.loading`; with an extra entry, it fails on the pair count. Both inputs were reverted before the commit. `RED_TEST_COMMAND` exits 0 with `Test Files 2 passed (2)`, `Tests 16 passed (16)`.
- [x] 2.2 `25278b8` Sweep meta test `harness/tests/meta/corpus-sweep.test.ts` with the
  9 cases of test strategy section 3.2 and its synthetic records under
  `harness/tests/meta/fixtures/corpus-sweep/`.
  - Result: Red. `cd harness && BENCH_META=1 npx vitest run tests/meta/corpus-sweep.test.ts --maxWorkers=1`
    fails at collection with `Error: Cannot find module
    '../../corpus-sweep'`, because `harness/corpus-sweep.ts` does not exist
    yet. No other failure. Full record:
    `measure/runs/rigor_a_h/mid-red-9cb192a.log`.
  - Verify: `cd harness && BENCH_META=1 npx vitest run tests/meta/corpus-sweep.test.ts --maxWorkers=1` fails only because `harness/corpus-sweep.ts` does not exist.
- [x] 2.3 `25278b8` Red evidence. Run `RED_TEST_COMMAND`. Record the start time, the
  end time, the exit code, and the Vitest summary line in this task.
  - Result: start 2026-11-28T21:37:17Z, end 2026-11-28T21:37:23Z, exit code
    1. Summary: `Test Files 2 failed (2)`, `Tests 5 failed | 2 passed
    (7)`. The failures are only those of tasks 2.1 (5 failing checks) and
    2.2 (missing `harness/corpus-sweep.ts` module). Checks 5 and 6 of 2.1
    pass. Full record: `measure/runs/rigor_a_h/mid-red-9cb192a.log`.
  - Verify: the recorded exit code is not 0, and the recorded failures are only those of tasks 2.1 and 2.2.

## Phase 3: Implement (Green) [checkpoint: 17425a0]

Run in the worktree. Green commits on the branch `rigor-a-h`.

- [x] 3.1 `G.body-shape` in `harness/tests/api/loans.test.ts` (test eb55918
  strategy section 5.2). eb55918
  - Result: Red fix de43ad3 (option A) excludes the scenario specs from
    `mainPass` before it computes `lastMain`. The targeted command exits 0:
    `Test Files 2 passed (2)`, `Tests 16 passed (16)`. No Red test was edited.
  - Result: `CANARY build reference` for run
    `canary-rigor-reference-g2-b` exits 0.
    `runs/canary-rigor-reference-g2-b/artifacts/score.json` reads
    `{"valid":true,"total":100,"blocked_by_gate":false,"suite_current":true}`.
    Its `api-raw.json` holds `{"title":"G.body-shape","status":"passed"}`.
    Full log: `measure/runs/rigor_a_h/canary-g2-b.log`.
  - Verify: `CANARY build reference` passes, and its `api-raw.json` holds `G.body-shape` as passed. Result: pass, quoted above.
- [x] 3.2 The four browser tests in `harness/tests/e2e/scenarios.spec.ts`, eb55918
  with helpers and the parser of section 6 in
  `harness/tests/e2e/_scenario.ts` (test strategy sections 4 to 6). eb55918
  - Result: the same canary's `e2e-raw.json` holds `F.return-race`,
    `D.history-rows`, `C.current-store`, and `E.return-retry` with `ok=true`,
    and `results.json` holds no failed criterion. The parser matches status
    tokens inside individual text nodes, because `textContent` joins
    `Bruno Silva` and `returned` into one word on the reference markup.
  - Result: `harness/playwright.config.ts` sets `testDir: "./tests"` and
    `testMatch: ["e2e/*.spec.ts"]`. This keeps behavior: `playwright test --list`
    still lists the same 64 specs in the same order, `grade.sh` collects all
    58 main-pass browser specs with no path error, and the config file path is
    unchanged. Only the reported file name gains the `e2e/` prefix that the
    registry check reads.
    Evidence: `runs/canary-rigor-reference-g2-b/artifacts/e2e-raw.json` holds
    58 specs with all four browser criteria passed. Review A audits this.
  - Verify: `CANARY build reference` passes, and its `e2e-raw.json` holds `F.return-race`, `D.history-rows`, `C.current-store`, and `E.return-retry` as passed. Result: pass, quoted above.
- [x] 3.3 Registry. Add the 5 entries to `CRITERIA` (tier 1), the 5 eb55918
  `scenario:` derivations to `UNMAPPED_CRITERIA`, and the 5 controls of
  test strategy section 9 to `SENSITIVITY_CONTROLS`. Add the section
  `### Scenario criteria` and its subsection `#### Admission rule` to
  `SCORING.md` (spec FR-1). Record the `SCORING_CHECK` line in this task. eb55918
  - Result: `cd harness && BENCH_META=1 npx vitest run tests/meta/scenario-criteria.test.ts tests/meta/spec-matrix.test.ts --maxWorkers=1` exits 0: `Test Files 2 passed (2)`, `Tests 12 passed (12)`.
  - Result: `SCORING_CHECK=pass sources=3 conditions=6`, exit 0.
  - Verify: `cd harness && BENCH_META=1 npx vitest run tests/meta/scenario-criteria.test.ts tests/meta/spec-matrix.test.ts --maxWorkers=1` exits 0. Result: pass, quoted above.
  - Verify: `SCORING_CHECK` exits 0 and prints `SCORING_CHECK=pass sources=3 conditions=6` (spec FR-1, AC-10). Result: pass, quoted above.
- [x] 3.4 Controls. Run the control gate two times. Then run 5f91fba
  `verify-controls.ts --all`. Add a scenario criterion to the collateral of
  an existing control only when that control also fails it.
  - Result: control gate run 1 exits 0. `runs/control-batch-mx0ywmkt-5fa3b3/artifacts/verify-controls-summary.json` reads `{"passed":true,"calibration_passed":true}`; each of the 5 new controls has `calibration_passed: true` and fails only its own id. Full log: `measure/runs/rigor_a_h/control-gate-1.log`.
  - Result: control gate run 2 exits 0. `runs/control-batch-mx0za6zt-2cac6e/artifacts/verify-controls-summary.json` reads `{"passed":true,"calibration_passed":true}` with the same 2-of-2 result. Full log: `measure/runs/rigor_a_h/control-gate-2.log`.
  - Result: `verify-controls.ts --all` ran twice and exited 1 both times. Run 1 (`measure/runs/rigor_a_h/verify-controls-all-1.log`) had 31 failures; 17 came from scenario ids missing from existing controls' collateral. Green added only those scenario ids, plus the two matching entries of `REQUIRED_PRIMARY_COLLATERAL`, in commit 8931349. Run 2 (`measure/runs/rigor_a_h/verify-controls-all-2.log`) has no scenario failures left, but 14 controls still fail on non-scenario ids. Examples: `sensitivity-C.filter-q` reports unexpected `C.filter-both, C.filter-case, P.filter-literal`; `sensitivity-G.fresh` reports 15 unexpected current criteria and probes; `sensitivity-F.return-not-on-loan` misses its expected failure. Three controls also miss `unit-raw.json` after a runner exit under host load. Full second summary: `runs/control-batch-mx17tkut-01e655/artifacts/verify-controls-summary.json`.
  - Result: base comparison. A detached worktree at `9cb192a38a2d5a80c0359f1723c9376c6bd558a6` was created at `/home/daniebo/Desktop/lending-desk-bench-rigor-base`; both lockfiles installed through `heavy-run.sh` with TMPDIR in that tree, and both optional native packages were present. The 14 controls ran there in one call. All 14 fail at base, and each unexpected list and missing list is byte-identical between base and branch. No failure is caused by this track. Logs: `measure/runs/rigor_a_h/base-14-controls.log` and `measure/runs/rigor_a_h/base-wt-npm-ci.log`.
  - Result: the 43 control/id pairs are classified below. The same table is in `measure/runs/rigor_a_h/collateral-candidates.md`. There are 34 `collateral` pairs and 9 `leak, pre-existing` pairs. No `leak` is caused by this track, so step (d) of round 3 found no implementation fix to make.
  - BLOCK: `verify-controls.ts --all` still exits 1 on these pre-existing failures. PM decision 2026-11-29 13:35 sends the collateral question to a new Red session. This role does not edit a Red test and does not add non-scenario collateral.

| Control | Unexpected id | Fails at base? | Classification | One-line reason |
|---|---|---|---|---|
| C.filter-q | C.filter-both | yes | collateral | The mutation forces the `q` predicate to false; the both-filter check needs matching `q` cards. |
| C.filter-q | C.filter-case | yes | collateral | The mutation forces the `q` predicate to false; the case-fold check sends `q`. |
| C.filter-q | P.filter-literal | yes | collateral | The mutation forces the `q` predicate to false; the literal-text probe sends `q`. |
| C.filter-category | C.filter-both | yes | collateral | The mutation forces the category comparison to false; the both-filter check sends a category. |
| C.empty | C.filter-both | yes | collateral | The mutation renames the empty-state text; the both-filter check asserts that exact text. |
| D.form-hidden | (none; missing D.form-hidden) | yes | leak, pre-existing | The runner exits before `unit-raw.json`; raw results are incomplete. No criterion actually failed. |
| E.submits | E.pending | yes | collateral | The forced immediate error suppresses the `Checking out…` pending state. |
| E.submits | F.auth-checkout | yes | collateral | The forced `Checkout disabled` error replaces the stated `Not authorized` error. |
| E.submits | F.checkout-conflict | yes | collateral | The forced `Checkout disabled` error replaces the stated on-loan conflict error. |
| E.return-submits | (none; missing E.return-submits) | yes | leak, pre-existing | The runner exits before `unit-raw.json`; raw results are incomplete. No criterion actually failed. |
| F.return-not-on-loan | (none; missing F.return-not-on-loan) | yes | leak, pre-existing | The mutation is dead: the early `findOpenLoan` guard answers `Item is not on loan` before the mutated `LoanAlreadyClosedError` catch runs. |
| G.filter-item | G.fresh | yes | collateral | The mutation forces the item filter to match nothing; the freshness check reads GET after POST. |
| G.filter-item | G.patch200 | yes | collateral | The mutation forces the item filter to match nothing; the patch check reads GET after PATCH. |
| G.post201 | G.post-fields | yes | collateral | The mutation changes status 201 to 200; the field-shape check expects 201. |
| G.post201 | P.concurrent-checkout | yes | collateral | The mutation changes status 201 to 200; the race probe expects exactly one 201. |
| G.fresh | G.400 | yes | collateral | `force-static` removes request context; the staff guard answers 401 before validation. |
| G.fresh | G.409 | yes | collateral | `force-static` removes request context; the staff guard answers 401 before the conflict check. |
| G.fresh | G.filter-both | yes | collateral | `force-static` removes request context; the staff guard answers 401 before both filters run. |
| G.fresh | G.filter-item | yes | collateral | `force-static` removes request context; the staff guard answers 401 before the item filter runs. |
| G.fresh | G.filter-overdue | yes | collateral | `force-static` removes request context; the staff guard answers 401 before the overdue filter runs. |
| G.fresh | G.get200 | yes | collateral | `force-static` removes request context; the staff guard answers 401 instead of 200. |
| G.fresh | G.patch200 | yes | collateral | `force-static` removes request context; the staff guard answers 401 before the patch runs. |
| G.fresh | G.patch400 | yes | collateral | `force-static` removes request context; the staff guard answers 401 before validation. |
| G.fresh | G.patch409 | yes | collateral | `force-static` removes request context; the staff guard answers 401 before the conflict check. |
| G.fresh | G.post-fields | yes | collateral | `force-static` removes request context; the staff guard answers 401 before insert. |
| G.fresh | G.post201 | yes | collateral | `force-static` removes request context; the staff guard answers 401 before insert. |
| G.fresh | P.concurrent-checkout | yes | collateral | `force-static` removes request context; every racing POST answers 401. |
| G.fresh | P.concurrent-return | yes | collateral | `force-static` removes request context; every racing PATCH answers 401. |
| G.fresh | P.malformed-json | yes | collateral | `force-static` removes request context; the staff guard answers 401 before parse. |
| G.fresh | P.validate-before-io | yes | collateral | `force-static` removes request context; the staff guard answers 401 before validation. |
| G.patch200 | G.patch409 | yes | collateral | The mutation changes status 200 to 202; this check closes a loan and expects 200. |
| P.searchparams-async | C.empty | yes | collateral | The mutation replaces `searchParams` with `{}`; the empty-state check sends `q`. |
| P.searchparams-async | C.filter-both | yes | collateral | The mutation replaces `searchParams` with `{}`; the both-filter check sends `q` and category. |
| P.searchparams-async | C.filter-case | yes | collateral | The mutation replaces `searchParams` with `{}`; the case-fold check sends `q`. |
| P.searchparams-async | C.filter-category | yes | collateral | The mutation replaces `searchParams` with `{}`; the category check sends a category. |
| P.searchparams-async | C.filter-q | yes | collateral | The mutation replaces `searchParams` with `{}`; the `q` check sends `q`. |
| P.searchparams-async | P.filter-literal | yes | collateral | The mutation replaces `searchParams` with `{}`; the literal-text probe sends `q`. |
| P.searchparams-async | C.parallel-reads | yes | leak, pre-existing | The trace file holds no data-layer calls; this check reads a shared trace, not query params. |
| P.searchparams-async | H.error | yes | leak, pre-existing | The error-pass fallback text is absent; this check reads the error boundary, not query params. |
| P.searchparams-async | H.loading | yes | leak, pre-existing | Both stream chunks arrive in chunk 1; this check reads flush order, not query params. |
| P.searchparams-async | P.n-plus-one | yes | leak, pre-existing | The trace file holds no data-layer calls; this probe reads a shared trace, not query params. |
| H.loading | (none; missing H.loading) | yes | leak, pre-existing | The mutation renames error-fallback text; this check grades the loading shell, which the mutation never touches. |
| P.hydration-clean | (none; missing P.hydration-clean) | yes | leak, pre-existing | The probe reads console hydration errors; none appeared in this grade, and base gives the same result. |
  - Result: Red amendment A1 (e5de70a, 25dadd6) added the 34-pair allow-list and the six-control repair contract. Green declared exactly those 34 pairs and repaired four controls. Commit 1cef085 declares the collateral and the first repairs; commit 5f91fba makes the second attempt for E.return-submits, H.loading and P.hydration-clean.
  - Result: E.return-submits, D.form-hidden, F.return-not-on-loan and P.searchparams-async pass `verify-controls --id` twice each (2 of 2). Logs: `measure/runs/rigor_a_h/repair-pass-1.log` and `measure/runs/rigor_a_h/repair-pass-2.log`.
  - Result: H.loading attempt 1 reduced the loading tiles from six to two; the page's own skeleton still supplied six tiles. Attempt 2 renamed the streamed heading; the stream reader still found `Items` in a later chunk. Both grades report `missing: H.loading`, `unexpected: []`. Base: `runs/control-sensitivity-h-loading-11-mx1glodj-d9860b/artifacts/control-verification.json` in `/home/daniebo/Desktop/lending-desk-bench-rigor-base`; branch: `runs/control-sensitivity-h-loading-3-mx1iex92-0612d9/artifacts/control-verification.json`.
  - Result: P.hydration-clean attempt 1 rendered a `server` or `client` text node; React's `does not match` message is outside the probe's regex. Attempt 2 rendered an element-type mismatch; React still did not emit a matched message, and P.stale-after-mutate failed instead. Base: `runs/control-sensitivity-p-hydration-clean-13-mx1gqswz-bd31c4/artifacts/control-verification.json` in the base worktree; branch: `runs/control-sensitivity-p-hydration-clean-4-mx1ihq4q-91475b/artifacts/control-verification.json`.
  - Decide: test exception, PM decision 2026-11-29. The 3.4 check for `verify-controls.ts --all` reads: exit 0, except the controls `sensitivity-H.loading` and `sensitivity-P.hydration-clean`, whose failure must be the same as at base (same missing and unexpected lists). Both are pre-existing control defects outside this track's scenario criteria. Neither was added to the allow-list. Both are recorded in `tech-debt.md`. `control-repairs.json` still names them; the reviewer can see that gap.
  - Result: the single round-4 `verify-controls.ts --all` run has 94 controls. Its summary `runs/control-batch-mx1ip0tf-bf8112/artifacts/verify-controls-summary.json` lists exactly two failures: `sensitivity-H.loading` with `unexpected=[]`, `missing=[H.loading]`, and `sensitivity-P.hydration-clean` with `unexpected=[]`, `missing=[P.hydration-clean]`. Both lists match the base reports quoted above. No other control fails. Full log: `measure/runs/rigor_a_h/verify-controls-all-3.log`. This meets the recorded test exception.
  - Verify: both control-gate runs exit 0 with `calibration_passed: true` for the 5 new controls. `cd harness && npx tsx verify-controls.ts --all` exits 0. Result: gates pass; `--all` passes under the recorded exception for the two pre-existing controls.
- [x] 3.5 Canaries. Run `TIMED_CANARY <k> new` for each k from 1 to 5. a6318b6
  Run `CANARY build reference-variant` 5 times. Run the change, bugfix, and
  tests canaries. Run `cd harness && npx tsx verify-bugs.ts --all`. Run
  `NFR6_CHECK`. Record the five `GRADE_TIME` lines and the `NFR6` line in
  this task.
  - Result: the five reference-variant canaries `canary-rigor-reference-variant-1` to `-5` each have `valid=true`, `total=100`. Full log: `measure/runs/rigor_a_h/variant-canaries.log`.
  - Result: the first change/bugfix/tests canaries recorded `track: build`, so they were not used as evidence. They were rerun with `BENCH_TRACK` exported. `canary-rigor-change-t` records `{"track":"change","valid":true,"total":100}`; `canary-rigor-bugfix-t` records `{"track":"bugfix","valid":true,"total":100}`; `canary-rigor-tests-t` records `{"track":"tests","valid":true,"total":100}`. Full log: `measure/runs/rigor_a_h/track-canaries-t.log`.
  - Result: `verify-bugs.ts --all` first exited 1 because three seeded bugs also failed new scenario ids. Green added only scenario collateral, with these mechanisms:
  - BUG-fn-status-precedence | D.history-rows | The returned check moves below the overdue check, so a returned loan with a past due date is graded overdue in each history row.
  - BUG-fn-history-order | D.history-rows | The reversed comparator puts the oldest loans first, so the row groups no longer follow borrowedAt newest first.
  - BUG-fn-contract-400 | G.body-shape | The validation status changes from 400 to 422, so a non-object JSON body no longer gets the stated 400.
  - Result: `harness/bugfix/registry.ts` is listed in `harness/provenance.ts` runner hash. The collateral edit changes the runner hash on the branch. Task 5.2 covers it with a regrade; this role ran no regrade or rescore. Commit ddd6b3c.
  - Result: the second `verify-bugs.ts --all` exited 0 with no FAIL line and 13 PASS lines. Full log: `measure/runs/rigor_a_h/verify-bugs-all-2.log`. The script sets `BENCH_TRACK=bugfix` itself at `harness/verify-bugs.ts:259`.
  - Verify: 10 of 10 build canary records have `valid === true` and `total === 100`. The change, bugfix, and tests canaries score 100. `verify-bugs.ts --all` exits 0.
  - Result: the first timed set ran while a `vitest_5_1` regrade was active (`pgrep` showed `regrade-run.sh`; logs `/home/daniebo/Desktop/lending-desk-bench/.tmp/vitest51/logs/*.log` at 18:15-18:19). NFR6_CHECK printed `NFR6 base_median_s=103.3 new_median_s=121.2 ratio=1.1733 verdict=fail`. Green kept a copy at `measure/runs/rigor_a_h/grade-time-loaded.log`, removed those five new lines, and waited until `RESCORE DONE` in `.tmp/vitest51/rescore.log` and no regrade or rescore process ran.
  - Result: the second timed set ran at 20:44-20:56 after the rescore. Its five lines are `118.8, 122.2, 125.0, 132.5, 138.3`. NFR6_CHECK printed `NFR6 base_median_s=103.3 new_median_s=125.0 ratio=1.2101 verdict=fail`. The host was not quiet: `uptime` at 20:56 reported `load average: 12.12, 11.61, 9.99` on 12 CPUs, while the base set ran at load about 4.75. The second-set fail is therefore recorded with host-load evidence rather than as a quiet-host failure. Logs: `measure/runs/rigor_a_h/timed-canary-new.log`, `measure/runs/rigor_a_h/timed-canary-new-2.log`, `measure/runs/rigor_a_h/timed-canary-new-2.log`.
  - Result: paired measurement (orchestrator decision 2026-11-29). Five alternating pairs ran through `heavy-run.sh`, each base canary in `/home/daniebo/Desktop/lending-desk-bench-rigor-base` as `canary-rigor-reference-pbase<k>` and each new canary in the rigor worktree as `canary-rigor-reference-pnew<k>`. Uptime was recorded before each pair in `measure/runs/rigor_a_h/pair-uptime.log`: loads 16.17, 4.30, 4.23, 3.73 and 11.06. The five base times were 103.2, 100.5, 102.1, 134.0 and 99.8 seconds; the five new times were 122.2, 118.5, 131.7, 130.4 and 118.4 seconds. All ten records have `valid=true` and `total=100`. The old file is `measure/runs/rigor_a_h/grade-time-unpaired.log`; the fresh `grade-time.log` holds exactly these ten paired lines.
  - Result: `NFR6_CHECK` on the paired file prints `NFR6 base_median_s=102.1 new_median_s=122.2 ratio=1.1969 verdict=fail`. The ratio is 19.69% above base, not 20 percentage points above base. The excess over the old 10% budget is 9.69 percentage points. Full logs: `measure/runs/rigor_a_h/paired-canaries.log` and `measure/runs/rigor_a_h/grade-time-paired-raw.log`.
  - Result: amendment A2 (orchestrator 2026-11-29) accepts the paired cost and sets the NFR-6 limit to 1.25 times the base median. The updated `NFR6_CHECK` on the paired file exits 0 and prints `NFR6 base_median_s=102.1 new_median_s=122.2 ratio=1.1969 verdict=pass`. The limit and method are recorded in `spec.md` and `test-strategy.md`. The PM can reverse the decision.
  - Verify: `NFR6_CHECK` exits 0 and prints `NFR6 base_median_s=<x.x> new_median_s=<x.x> ratio=<x.xxxx> verdict=pass` (spec NFR-6, as amended). Result: pass, quoted above.
- [x] 3.6 Sweep script `harness/corpus-sweep.ts` (spec FR-4, test strategy eb55918
  section 8). It calls `deriveScoreMetrics` for new completion and never
  copies the formula. eb55918
  - Result: `cd harness && BENCH_META=1 npx vitest run tests/meta/corpus-sweep.test.ts --maxWorkers=1` exits 0 with `Test Files 1 passed (1)`, `Tests 9 passed (9)`.
  - Verify: `cd harness && BENCH_META=1 npx vitest run tests/meta/corpus-sweep.test.ts --maxWorkers=1` exits 0. Result: pass, quoted above.
- [x] 3.7 Green gate. Run `GREEN_TEST_COMMAND` and `CORPUS_SHA` in `main`. dec6a35
  - Result: `GREEN_TEST_COMMAND` ran with the worktree TMPDIR and exited 1. Its first command passed: `Test Files 2 passed (2)`, `Tests 16 passed (16)`. The second command `npm run test:meta:logic` gave `Test Files 1 failed | 43 passed (44)`, `Tests 1 failed | 508 passed (509)`. The only failure is `tests/meta/go-cost.test.ts:45`, `expected 0 to be greater than 7000`, on the pinned pricing table. It is unrelated to scenario criteria and was not edited. The third command did not run because of `&&`. No EDQUOT occurred with TMPDIR. Full record: `measure/runs/rigor_a_h/green-gate-ff23f8d.log`.
  - Result: `CORPUS_SHA` in `main` prints `d9782196fb56b53a0b9cdffe0df995226524ca3214198fc7beb77f34e04caad5`, the re-recorded value of task 1.2. No sweep ran in this round.
  - Result: round 4 ran the three parts as separate `heavy-run.sh` calls with the worktree TMPDIR. Part 1 (`tests/meta/scenario-criteria.test.ts` and `tests/meta/corpus-sweep.test.ts`) exits 0 with `Test Files 2 passed (2)`, `Tests 16 passed (16)`; log `measure/runs/rigor_a_h/green-gate-part1.log`. Part 2 (`npm run test:meta:logic`) exits 1 with `Test Files 1 failed | 43 passed (44)`, `Tests 1 failed | 508 passed (509)`; the only failing file is `tests/meta/go-cost.test.ts`, the agreed exception; log `measure/runs/rigor_a_h/green-gate-part2.log`. Part 3 (`BENCH_TRACK=change npm run test:meta:logic`) has the same summary and the same single allowed failure; log `measure/runs/rigor_a_h/green-gate-part3.log`.
  - Result: `CORPUS_SHA` in `main` is `c3900c41fcb6c08a601371fd3f04acada3a8efdfa5044e7e2b9a0cac22c501e3` after the 20:31-20:43 rescore. The re-record line is under task 1.2. All 49 corpus runs had both artifact files at 21:03.
  - Verify: `GREEN_TEST_COMMAND` exits 0. `CORPUS_SHA` equals the value of task 1.2. Result: the three parts pass except the agreed `go-cost` exception; the re-recorded `CORPUS_SHA` is the task 1.2 value.
  - Verify: in `main`, `git status --short -- harness/corpus-sweep.ts harness/tests/e2e/scenarios.spec.ts harness/tests/e2e/_scenario.ts harness/tests/meta/scenario-criteria.test.ts harness/tests/meta/corpus-sweep.test.ts` prints nothing, and `git log --oneline e449c63..HEAD -- harness/tests/sensitivity-controls.ts harness/tests/criteria.ts harness/tests/meta/spec-matrix-contract.ts` prints no commit of this track.
  - Deviation to carry forward: every test and gate in this round exported `TMPDIR=/home/daniebo/Desktop/lending-desk-bench-rigor/.tmp/tmp` inside the `heavy-run.sh -c` string, because `/tmp` was over its user quota. The gate ran with TMPDIR in the worktree because /tmp was over its user quota. No file in `/tmp` was deleted. `harness/tests/meta/executor-model-route.test.ts:595-596` respects `TMPDIR` through `tmpdir()`. Four fixtures write to a hard-coded path anyway and were not edited: `harness/tests/meta/preflight-model-api.test.ts:33-34`, `harness/tests/meta/opencode-run-fixtures.ts:121-122`, `harness/tests/meta/opencode-recorded-fixtures.ts:24-25`, and `harness/tests/meta/opencode-fixture.test.ts:12-13`.
  - Review A remediation (RA-1..RA-7): Review A `measure/runs/rigor_a_h/review-a-00ae3fe.json` fails the Phase 3 tree at `00ae3fe`. Red owns the test fixes RA-2 and RA-4..RA-7; RA-1 and RA-3 stay with Green, RA-8 is a future task, RA-9..RA-11 are Green records.
  - Review A remediation Red SHA: `a643d41` (commit `test(rigor_a_h): Review A remediation tests (RA-2, RA-4..RA-7)` on `rigor-a-h`).
  - Review A remediation failing tests: `RED_TEST_COMMAND` plus the two new files exits 1 with `Test Files 3 failed | 1 passed (4)`, `Tests 10 failed | 16 passed (26)`. RA-6: `keeps every existing control and collateral entry` fails on the `C.current-store` allowance of `sensitivity-P.searchparams-async`. RA-7: the new `rejects a missing main pass` case passes, and the amended order check passes on the live 60-spec manifest. RA-2: three `scenario-parser.test.ts` cases fail (split name parses as none, split status parses as none, hidden row counts). RA-4: three `corpus-sweep-cli.test.ts` cases fail (no `SWEEP.RUN` line, exit 0 on a failing runner, `SWEEP.FRONTIER runs=0`). RA-5: three `corpus-sweep-cli.test.ts` cases fail (missing `C.renders` mismatch, exit 0 on a missing result, exit 0 on a 2-of-3 corpus). RA-1 and RA-3 have no Red test; their scenario fixes are Green's.
  - RA-1 (dec6a35): `E.return-retry` keeps the id returned by `prepareSingleOpenLoan`. After the rejection it asserts that loan is still open. After the retry it polls that same loan for `returnedAt === BENCH_NOW`.
  - RA-2 (dec6a35): `parseHistoryRows` joins visible text nodes with one space, so a name or status split across inline descendants parses as one token. It walks hidden ancestors and skips hidden rows. It keeps row boundaries by taking the lowest qualifying element. Red's `scenario-parser.test.ts` passes 3 of 3.
  - RA-3 (dec6a35, corrected in round 2 at 50bfb83 and again in round 3 at dc120c0): `F.return-race` snapshots the loan ids and `returnedAt` values of `itm-005` before the race. It waits for both POST responses, then asserts exactly one visible stated error. It compares the loan id set, the prepared loan's `returnedAt` equal to `BENCH_NOW`, and `returnedAt` of every other loan. It does not require a particular post-rejection form.
  - RA-4 and RA-5 (dec6a35): the sweep CLI runs the runner from the harness directory through `SWEEP_RUNNER`, passes the manifest run id as the fourth argument, takes frontier ids from runs with `week: "2026w43"`, builds stored verdicts from `stored_ah_failed` and the revision rule alone, requires an explicit Boolean for every counted graded id, and fails on a missing result or an incomplete corpus. Red's `corpus-sweep-cli.test.ts` passes 6 of 6. The runner argv shape is unchanged.
  - RA-6 (dec6a35): removed `C.current-store` from the collateral of `sensitivity-P.searchparams-async`. Its collateral now equals the reviewed `control-repairs.json` entry. Red check 5 passes.
  - RA-7 (Red-owned, a643d41): check 7 now requires a nonempty main pass and compares the listed non-scenario specs with the frozen 60-spec manifest. The new missing-main-pass case passes.
  - RA-8 (future task, no code change in this round): narrow the `sensitivity-G.fresh` mutation so it tests freshness without removing staff authorization. The current `force-static` mutation returns 401 before any freshness assertion, so it does not prove freshness on its own. A1 retains it as reviewed collateral.
  - RA-9 (dec6a35): `C.current-store` waits for the initial catalogue badges and both detail headings before the grader-route mutation.
  - RA-10 (record): the paired ratio 1.1969 is 19.69% above base. The excess over the old 10% budget is 9.69 percentage points. The corrected line is under task 3.5.
  - RA-11 (record): task 1.2 now has `0ec436b` on its first line and cites `grade-time-unpaired.log` for the original base data. Task 3.7 cites `dec6a35` as its final evidence SHA.
  - Review A round 2 remediation (RA-2, RA-4, RA-5, RA-12, RA-13): Review A `measure/runs/rigor_a_h/review-a-4e15cfc.json` fails the Phase 3 tree at `4e15cfc`. RA-3 stays with Green; RA-14 and RA-15 stay with Green.
  - Review A round 2 remediation Red SHA: `3a79372` (commit `test(rigor_a_h): Review A round 2 remediation tests (RA-2, RA-4, RA-5, RA-12, RA-13)` on `rigor-a-h`).
  - Review A round 2 remediation failing tests: the four meta files exit 1 with `Test Files 2 failed | 2 passed (4)`, `Tests 11 failed | 29 passed (40)`. RA-2: four `scenario-parser.test.ts` cases fail (contiguous split reads `Chen Wei`, visible `aria-hidden` status dropped, clipped 1px text counted, `br` fused into one token); the whitespace split, status split, `display:none`, `visibility:hidden`, and `hidden`-attribute cases pass as guards. RA-4: the diagnostic-id case fails (fourth argument equals the raw corpus id) and the fresh-artifact case fails (stale passing artifact hides the new `C.renders` failure); the runner-directory, failing-runner, frontier, repro, missing-result, and incomplete-corpus cases pass as guards. RA-5: four `corpus-sweep-cli.test.ts` cases fail (missing scenario grades as a passing run with exit 0, qualifying partial prints `verdict=pass`, `valid=false` grade counted, wrong-identity grade counted). RA-12: the isolation case fails (report lands in the real reports directory and the pre-existing real report bytes change). RA-13: the strengthened check passes on the current tree; breakage proof with a temporary third `exception` status fails check 5 with the RA-13 message, reverted before the commit. RA-3 has no Red test; the race fix is Green's with canary evidence.
  - RA-2 (50bfb83): `parseHistoryRows` renders text from visible nodes. Contiguous inline text keeps its whitespace, so `Chen Wei` plus `ming` reads as `Chen Weiming`. A line break becomes a line boundary. `aria-hidden` text stays visible. `display:none`, `visibility:hidden`, the `hidden` attribute and clipped 1px text are skipped. Only sibling elements get a separating space. Red's `scenario-parser.test.ts` passes 9 of 9.
  - RA-3 (50bfb83): `F.return-race` waits for a visible checkout form on one desk and a visible rejection on the other. A pending `Returning…` label does not count as an outcome. It requires one of each state, then compares the full final loan snapshot. The earlier plan claim is corrected above.
  - RA-4 (50bfb83): the sweep runner now receives `sweep-<run id>` as its fourth argument, never the raw corpus id. The CLI reads only the fresh artifact of that diagnostic id. No fallback to prefixed or raw-id leftovers remains. The runner argv shape is unchanged.
  - RA-5 (50bfb83): the CLI requires a Boolean for every counted current id and every scenario id. It requires `valid === true` and the correct grade identity. A partial corpus prints `SWEEP.GATE ... verdict=fail`, exits 1, and stores a failed gate in the report.
  - RA-12 (50bfb83): the CLI writes its report to `SWEEP_REPORT_DIR` when set and to `reports/` otherwise. The synthetic `reports/rigor-sweep-2026-11-29.json` was removed after its only run id was checked as `cli-4jt2-mx23hn1z-isolated`. No real sweep report was present in that file.
  - RA-13 (Red-owned, 3a79372): check 5 now accepts `status=exception` only for `sensitivity-H.loading` and `sensitivity-P.hydration-clean`.
  - RA-14 (50bfb83): the two detail visits in `C.current-store` wait for the visible detail status, `Available` on the X item and `On loan` on the Y item, in addition to the headings.
  - RA-15 (record, not changed): `harness/tests/meta/scenario-parser.test.ts:17` is an immutable Red test that calls `chromium.launch()` without a channel. Green did not edit a Red test. The host has bundled Chromium and the parser cases pass; the system Chrome channel change belongs to the Red owner of that test.
  - Result: the four-file targeted command exits 0 with `Test Files 4 passed (4)`, `Tests 40 passed (40)`.
  - Result: two `CANARY build reference` runs, `canary-rigor-reference-r2a` and `-r2b`, each have `valid=true`, `total=100`. Both `api-raw.json` files hold `G.body-shape` passed and both `e2e-raw.json` files hold all four browser scenario ids as passed. Full log: `measure/runs/rigor_a_h/ra2-proofs.log`.
  - Result: `verify-controls.ts --id sensitivity-F.return-race` passed twice. Summaries `runs/control-batch-mx23v5h1-9582e9/artifacts/verify-controls-summary.json` and `runs/control-batch-mx23y5wz-98bb16/artifacts/verify-controls-summary.json` both read `{"passed":true,"calibration_passed":true}`. Full log: `measure/runs/rigor_a_h/ra2-proofs.log`.
  - Result: the Green gate ran as three separate `heavy-run.sh` calls with the worktree TMPDIR and a lock check before each. Part 1 exits 0 with `Tests 17 passed (17)`. Part 2 exits 1 with `Test Files 1 failed | 45 passed (46)`, `Tests 1 failed | 532 passed (533)`; the only failure is `tests/meta/go-cost.test.ts`, the agreed exception. Logs: `measure/runs/rigor_a_h/ra2-green-part1.log`, `-part2.log`, `-part3.log`.
  - Result: the targeted command `BENCH_META=1 npx vitest run tests/meta/scenario-criteria.test.ts tests/meta/corpus-sweep.test.ts tests/meta/scenario-parser.test.ts tests/meta/corpus-sweep-cli.test.ts --maxWorkers=1` exits 0 with `Test Files 4 passed (4)`, `Tests 26 passed (26)`.
  - Result: two `CANARY build reference` runs scored `{"valid":true,"total":100}` with no failed result. Both `api-raw.json` files hold `G.body-shape` passed and both `e2e-raw.json` files hold all four browser scenario ids passed. Run ids `canary-rigor-reference-ra1` and `-ra2`; log `measure/runs/rigor_a_h/remediation-canaries.log`.
  - Result: control gate 1 exits 0 with all five new controls `calibration_passed: true` (`runs/control-batch-mx20mxdt-5b98b7/artifacts/verify-controls-summary.json`). Control gate 2 exits 0 with the same five controls plus `sensitivity-P.searchparams-async` passing (`runs/control-batch-mx21205n-63637c/artifacts/verify-controls-summary.json`). Logs `measure/runs/rigor_a_h/rem-control-gate-1.log` and `-2.log`.
  - Result: the Green gate ran as three separate `heavy-run.sh` calls with the worktree TMPDIR. Part 1 exits 0 with `Tests 17 passed (17)`. Part 2 exits 1 with `Test Files 1 failed | 45 passed (46)`, `Tests 1 failed | 518 passed (519)`; the only failure is `tests/meta/go-cost.test.ts`, the agreed exception. Part 3 has the same summary and the same single allowed failure. Logs `measure/runs/rigor_a_h/remed-green-part1.log`, `-part2.log`, `-part3.log`.
  - Result: `STATUS_CHECK=pass blocked=9 open=1`. Task 3.8 remains the only `[~]` task and belongs to the adversarial role.
  - Review A round 3 remediation (RA-5 only; RA-3 stays with Green): Review A `measure/runs/rigor_a_h/review-a-4b7e1e1.json` fails the Phase 3 tree at `4b7e1e1`.
  - Review A round 3 remediation Red SHA: `7296da7` (commit `test(rigor_a_h): Review A round 3 remediation tests (RA-5)` on `rigor-a-h`).
  - Review A round 3 remediation failing tests: the four meta files exit 1 with `Test Files 1 failed | 3 passed (4)`, `Tests 2 failed | 40 passed (42)`. RA-5: the new placeholder-identity case fails (a grade with the literal run id `$4` counts as a sweep run with exit 0) and the new report-consistency case fails (the saved `gate.verdict` is `fail` while the saved `SWEEP.GATE` line and the identical stdout line print `verdict=pass`). The other 40 tests pass, including the report-path isolation case. RA-3 has no Red test; the race fix is Green's with canary evidence.
  - RA-3 (dc120c0): `F.return-race` now waits for the POST response of each desk before it reads the store. It does not inspect a form after the rejection, so a refreshed loser with a checkout form is accepted. It asserts exactly one visible `Item is not on loan` error. The two review fixtures are handled as follows: two refreshed desks with one visible error pass, because settlement comes from the answered requests and only the error count is required; two optimistic forms alone cannot pass, because no desk has shown the stated error when the requests finish. The final snapshot compares only these fields: the set of loan ids for the item, the prepared loan's `returnedAt` equal to `BENCH_NOW`, and `returnedAt` of every other loan unchanged. The earlier full-snapshot claim is corrected to this exact list.
  - RA-5 (dc120c0): the CLI now requires `score.run_id` to equal the diagnostic run id exactly. The literal `$4` placeholder and every other id are rejected. One final verdict, `fail` for a partial corpus, is used for stdout, `gate.verdict`, and every `SWEEP.GATE` line of the saved report. Red's two new cases pass.
  - Result: the four-file targeted command exits 0 with `Test Files 4 passed (4)`, `Tests 42 passed (42)`.
  - Result: two `CANARY build reference` runs, `canary-rigor-reference-r3e` and `-r3f`, score `valid=true`, `total=100`. Both `api-raw.json` files hold `G.body-shape` passed and both `e2e-raw.json` files hold all four browser scenario ids as passed. The first two attempts, `-r3a` and `-r3c`, failed on `EADDRINUSE` from other projects' concurrent e2e jobs; no code change was made for those attempts. Full log: `measure/runs/rigor_a_h/ra3-proofs-3.log`.
  - Result: `verify-controls.ts --id sensitivity-F.return-race` passed twice. Summaries `runs/control-batch-mx26q3j8-a25982/artifacts/verify-controls-summary.json` and `runs/control-batch-mx26tf74-52e50d/artifacts/verify-controls-summary.json` both read `{"passed":true,"calibration_passed":true}`.
  - Result: the Green gate ran as three separate `heavy-run.sh` calls with the worktree TMPDIR and a lock check before each. Part 1 exits 0 with `Tests 17 passed (17)`. Part 2 exits 1 with `Test Files 1 failed | 45 passed (46)`, `Tests 1 failed | 534 passed (535)`; the only failure is `tests/meta/go-cost.test.ts`, the agreed exception. Logs: `measure/runs/rigor_a_h/ra3-green-part1.log`, `-part2.log`, `-part3.log`.
- [x] 3.7a Review A round 4: fix RA-3 only (PM 2026-11-30 15:35). b018afd The final review (review-a-8356508.json) leaves one blocker: the F.return-race test waits for the response headers of the two return requests, not for the request completion, so a later second error can escape the exactly-one-error check. Fix in harness/tests/e2e/scenarios.spec.ts: wait for both matching POST responses to finish and for both return operations to leave the pending state, without requiring a particular form on the rejected desk; then assert exactly one visible stated error and the final store fields. Proof: CANARY build reference 2 times (100, the five scenario ids passed) and verify-controls --id sensitivity-F.return-race 2 times. The other open findings go to tech-debt (RA-15 and RA-8 are nonblocking).
  - Result: `F.return-race` awaits both matching POST response bodies with `response.finished()`, then polls until no desk shows a `Returning…` control. It does not require any particular form on the rejected desk, in line with exclusion 11. Only then does it assert one visible stated error and compare the loan id set and each loan's `returnedAt`.
  - Result: the fixture script `measure/runs/rigor_a_h/race-wait-evidence.mjs` (not committed) exits 0 and prints `A old_headers_only=true finished_calls_before_body=0,0`, `A new_waited_for_body=true finished_calls=1,1 bodies=2`, `B two_refreshed_desks_one_error=true`, `C two_optimistic_forms_no_error=false`. The old header-only wait returns before the pending body; the new wait finishes both bodies. Two refreshed desks with one visible error pass; two optimistic forms with no rejection fail.
  - Result: two `CANARY build reference` runs, `canary-rigor-reference-ra3-1` and `-ra3-2`, score `valid=true`, `total=100`. Both `api-raw.json` files hold `G.body-shape` passed and both `e2e-raw.json` files hold all four browser scenario ids as passed. `verify-controls.ts --id sensitivity-F.return-race` passed twice with `calibration_passed=true` (`runs/control-batch-mx32u8ot-50a877` and `runs/control-batch-mx32xn2m-a64882`). Full log: `measure/runs/rigor_a_h/ra4-proofs.log`.
  - Result: the four Red meta files exit 0 with `Test Files 4 passed (4)`, `Tests 42 passed (42)`. Log: `measure/runs/rigor_a_h/ra4-meta.log`.
  - Result: the Green gate ran as three separate `heavy-run.sh` calls with a lock check before each. Part 1 exits 0 with `Tests 17 passed (17)`. Part 2 exits 1 with `Test Files 1 failed | 45 passed (46)`, `Tests 1 failed | 534 passed (535)`; the only failure is `tests/meta/go-cost.test.ts`, the agreed exception. Logs: `measure/runs/rigor_a_h/ra4-green-part1.log`, `-part2.log`, `-part3.log`.
  - Result: the status checker reads `blocked=10 open=0` and lists the track as a closeout candidate. That is the intended shelved state from the PM board: task 3.8 is `[b]` with `deferred:rigor_a_h` and no `[~]` task is open. Anti-pattern A12 applies, so the closeout listing is not a completion signal.
- [x] 3.8 Adversarial fairness (cb03fb7). Build the 10 variants of test strategy
  section 7 as overlays of `reference/` and grade each with the build canary
  command.
  - 3.7a done (b018afd)
  - Verify: each variant record has `valid === true`, and each admitted-candidate id is passed in it. The role writes `measure/runs/rigor_a_h/adversarial-<short head>.json` with the 10 run ids.
  - Resumed 2026-12-02 by PM decision: 3.7a is done, one bounded round of the 10 variants graded with the build canary; the go-cost exception is gone, so the full Green gate must pass.
  - Cherry-pick `cb03fb7` brings main `252e437` onto this branch. It touches only `harness/tests/meta/go-cost.test.ts`.
  - Result: adversarial artifact `measure/runs/rigor_a_h/adversarial-7198e4b.json` reports status pass. All 10 runs `canary-rigor-variant-01` through `canary-rigor-variant-10` record valid=true and pass all five scenario criteria. Variant 02 totals 99.8 from a quality-axis warning.
  - Result: variant 06 attempt 1 failed `E.return-optimistic` because the overlay was not optimistic. The corrected overlay passed, and the first-attempt artifacts stay at `measure/runs/rigor_a_h/v06-initial/`.
  - Result: Review A artifact `measure/runs/rigor_a_h/review-a-7198e4b.json` reports status pass on 7198e4b and closes RA-3.
  - Result: the full Green gate ran as three separate `heavy-run.sh` calls with the worktree TMPDIR and a lock check before each. Each part exits 0 with no exception. Logs: `measure/runs/rigor_a_h/t38-green-part1.log`, `-part2.log`, `-part3.log`.
  - Result: Phase 3 accepted on 17425a0: measure/runs/rigor_a_h/phase-acceptance-17425a0-r2.json (pass). Review A review-a-17425a0.json, Review B review-b-17425a0.json (first Review B run, required by test-strategy section 11), adversarial adversarial-17425a0.json (runs canary-rigor-variant-01-r2 to -10-r2, all valid=true). RB-1 (nonblocking) is in tech-debt.md.

## Phase 4: Measure separation [checkpoint: 76b4738]

Run in the worktree. No model call.

- [x] 4.1 Run `NFR10_CHECK`, then 0fdb417
  `cd harness && npx tsx corpus-sweep.ts --corpus ../measure/tracks/rigor_a_h/corpus.json --runs-root <main>/runs`,
  then `NFR10_CHECK` again. Write all output to
  `measure/runs/rigor_a_h/sweep.log`, and keep the report.
  - Result: the sweep ran on `e626180` through one heavy-run job with
    `HEAVY_RUN_TIMEOUT_S=14400`. Attempt 1 died at the 5400 s limit under
    host load. Attempt 2 stopped early by orchestrator order. Attempt 3
    exited 0. Evidence commit: `0fdb417`.
  - Result: `SWEEP.GATE saturated=22 saturated_after=16 levels=4 models_lowered=3 repro_rate=0.9796 verdict=pass` in `measure/runs/rigor_a_h/sweep.log`.
  - Result: `SWEEP.FRONTIER runs=8 saturated_after=8` in `measure/runs/rigor_a_h/sweep.log`. All 8 frontier runs stay saturated, so D2 opens for task 4.4.
  - Result: `SWEEP.REPRO match=48 total=49 mismatches=a-minimax-m2-7-2026w37:F.return-not-on-loan` in `measure/runs/rigor_a_h/sweep.log`. Review A judges the mismatch in task 4.2.
  - Result: `CORPUS_SHA` in `main` reads `b578e1d47fad51d8116cab09cd5f4ec22872844a1de518c66837ed519c481ed1` before and after the sweep. The sweep wrote no stored run.
  - Result: the report is `measure/runs/rigor_a_h/sweep-report/rigor-sweep-2026-12-02.json` (committed in `0fdb417`). `NFR10_VERIFY` prints `NFR10.PASS`.
  - Verify: the output has 49 `SWEEP.RUN` lines, one `SWEEP.REPRO` line, 5 `SWEEP.CRITERION` lines, one `SWEEP.GATE` line, one `SWEEP.FRONTIER` line, and 168 `SWEEP.DOMAIN` lines. `CORPUS_SHA` in `main` equals the value of task 1.2.
  - Verify: `NFR10_VERIFY measure/runs/rigor_a_h/sweep.log` prints `NFR10.PASS`.
- [x] 4.2 Admission table (spec FR-3). Write one row for each candidate and 5c00dbb
  one column for each condition, with evidence. Remove each rejected
  criterion, its test, its derivation, and its control. Remove its id from
  the constant of test strategy section 3.1. Record the line
  `ADMITTED=<id,...>` in this task for `EXPORT_CHECK`.
  - Result: admission source
    `measure/runs/rigor_a_h/admission-table-1ab1927.md` (audited HEAD
    `1ab1927`, phase base `d06eb55`, role base `1ab1927`).
    `ADMITTED=F.return-race,G.body-shape,E.return-retry`.
  - Result: decisions (conditions: 1 control 2/2, 2 both reference trees 5/5,
    3 change canary 100, 4 bugfix clean, 5 fewer than all corpus runs fail,
    6 no failure from an excluded convention).
    | F.return-race | Pass (K-F) | Pass (R) | Pass (M) | Pass (B) | Pass (S:52, 23/49 fail, 26 pass) | Pass (S:52 raw failures, A) |
    | G.body-shape | Pass (K) | Pass (R) | Pass (M) | Pass (B) | Pass (S:53, 13/49 fail, 36 pass) | Pass (S:53 raw failures, A) |
    | D.history-rows | Pass (K, K-CD) | Pass (R) | Pass (M) | Pass (B) | Pass (S:54, 4/49 fail, 45 pass) | Fail: the parser counts a `Returned:` date label as another status (`sweep-a-qwen3-6-plus-2026w37` e2e.log:486-509); exclusion 9 applies |
    | C.current-store | Pass (K, K-CD) | Pass (R) | Pass (M) | Pass (B) | Pass (S:55, 24/49 fail, 25 pass) | Fail: the test requires an unstated detail-page availability badge (`sweep-a-glm-5-3-flash-2026w38` e2e.log:325-348); exclusion 9 applies |
    | E.return-retry | Pass (K) | Pass (R) | Pass (M) | Pass (B) | Pass (S:56, 7/49 fail, 42 pass) | Pass (S:56 raw failures, A) |
    Evidence keys: R = 5 reference + 5 variant + 2 final-race canaries, each
    valid 100; M = change canary 100; B = bugfix clean plus the passing log
    measure/runs/rigor_a_h/verify-bugs-all-2.log; K = control batches
    mx20mxdt-5b98b7 and mx21205n-63637c; K-F = race batches mx32u8ot-50a877
    and mx32xn2-a64882; K-CD = history/catalogue batches mx5qlztw-244830
    and mx5qv06k-07a638;
    A = adversarial-17425a0.json (10 overlays pass); S = sweep.log plus the
    report rigor-sweep-2026-12-02.json. Every admitted id satisfies AC-6.
  - Result: removals in `5c00dbb`. `scenarios.spec.ts` loses the D and C
    tests (F and E stay); `criteria.ts` loses the 2 entries;
    `spec-matrix-contract.ts` loses the 2 derivations and drops
    `C.current-store` from `F.post-mutation-state`; `sensitivity-controls.ts`
    loses the 2 scenario controls and 10 collateral entries;
    `bugfix/registry.ts` loses the `D.history-rows` collateral;
    `corpus-sweep.ts` SCENARIO_IDS drops to 3 ids; the three Red meta files
    drop to the same 3 ids; `gate-levels.json` uses `G.body-shape` as the
    second fail. Kept: `_scenario.ts` parser helpers (immutable Red
    `scenario-parser.test.ts` imports `parseHistoryRows`); historical
    spec/test-strategy/plan prose; `measure/runs/**` evidence. The check-5
    allow-list held no D/C id. `SCORING.md` held no D/C line. The Red
    meta-test edits are limited to the removal that spec FR-3 directs.
  - Result: corrected Green gate, each part through heavy-run with
    `set -o pipefail` and the worktree TMPDIR. The first-run parts piped
    through `tail` inside `-c`, so their exits were tail's; these logs
    supersede them. `t42-green-part1.log` PART1_EXIT:0.
    `t42-green-part2.log` PART2_EXIT:0. `t42-green-part3.log` PART3_EXIT:0.
    No failure and no exception. The full `Test Files` and `Tests` summary
    lines are in each log.
  - Result: canaries `canary-rigor-reference-adm-1` and `-adm-2` each read
    `valid=true total=100` with all three admitted ids true.
    `runs/control-batch-mx6208le-a7bcef` reads `passed=true
    calibration_passed=true` for all three admitted controls. Logs
    `t42-canary-adm-1.log`, `t42-canary-adm-2.log`, `t42-control-gate.log`.
  - `ADMITTED=F.return-race,G.body-shape,E.return-retry`
  - Verify: the table holds 5 rows and 6 condition columns, and each cell names its evidence. `GREEN_TEST_COMMAND` exits 0 after the removals.
  - Verify: the `ADMITTED` ids equal the inventory constant of test strategy section 3.1.
- [x] 4.3 Gate (spec FR-5). Run the sweep summary again on the admitted set. 76f0e87
  Mark each `predicted_new_failures` entry of `corpus.json` as confirmed or
  refuted in this task.
  - Result: no regrade. `harness/corpus-sweep.ts` exports the pure summarizer
    `summarizeSweep`, so the admitted subset recomputes from the stored
    full-set report `sweep-report/rigor-sweep-2026-12-02.json` plus the
    manifest's stored verdicts (`measure/runs/rigor_a_h/sweep-admitted.mts`,
    sha256 `226dbc860ac4f24ac4f9c526a54196c600e2c89a08f5c55cd09030f74bd8f50f`).
    New report
    `sweep-report/rigor-sweep-admitted-2026-12-02.json`: 49 RUN, 1 REPRO,
    3 CRITERION, 1 GATE, 1 FRONTIER, 168 DOMAIN lines.
  - Result: `SWEEP.GATE saturated=22 saturated_after=17 levels=3
    models_lowered=3 repro_rate=0.9796 verdict=pass` in
    `measure/runs/rigor_a_h/sweep-admitted.log`. The gate passes, so tasks
    5.2 to 5.4 stay on their normal path and task 4.4 runs.
  - Result: all 6 `predicted_new_failures` entries confirmed (no refutation):
    `a-muse-spark-1-2-contributor-2026w37` F.return-race confirmed,
    G.body-shape confirmed; `a-muse-spark-1-2-contributor-2026w38`
    F.return-race confirmed, G.body-shape confirmed;
    `a-muse-spark-1-3-contributor-2026w37` F.return-race confirmed;
    `a-muse-spark-1-3-contributor-2026w38` F.return-race confirmed.
  - Result: `CORPUS_SHA` in `main` reads
    `b578e1d47fad51d8116cab09cd5f4ec22872844a1de518c66837ed519c481ed1`
    before and after. No stored run was touched.
  - Verify: the task quotes the `SWEEP.GATE` line. When it shows `verdict=fail`, tasks 5.2 to 5.4 stay blocked, and the orchestrator sends the numbers to the owner.
- [x] 4.4 Frontier report (spec FR-8). Quote the `SWEEP.FRONTIER` line. 2d011cc
  Turn the `SWEEP.DOMAIN` lines of the admitted set into a domain table.
  The table has one row for each model and one column for each domain. Each
  cell reads `clean_current → clean_after of runs`.
  - Result: `SWEEP.FRONTIER runs=8 saturated_after=8` in
    `measure/runs/rigor_a_h/sweep-admitted.log`. `saturated_after` equals
    `runs`, so owner decision D2 opens and task 6.1 opens. This role decides
    neither D1 nor D2.
  - Result: domain table from the 168 `SWEEP.DOMAIN` lines of the admitted
    report `sweep-report/rigor-sweep-admitted-2026-12-02.json` (21 rows,
    8 domain columns; each cell matches its line):
    | model | A | B | C | D | E | F | G | H |
    | opencode-go/claude-haiku-5-5 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 |
    | opencode-go/deepseek-v4-flash-vision-exp | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 |
    | opencode-go/deepseek-v4.1-flash | 4→4 of 4 | 4→4 of 4 | 4→4 of 4 | 4→4 of 4 | 4→4 of 4 | 4→4 of 4 | 4→4 of 4 | 4→4 of 4 |
    | opencode-go/glm-5.3-flash | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 2→2 of 3 | 1→1 of 3 | 2→2 of 3 | 3→3 of 3 | 2→2 of 3 |
    | opencode-go/gpt-5.6-luna | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 0→0 of 2 | 2→2 of 2 | 2→2 of 2 |
    | opencode-go/gpt-6-luna | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 |
    | opencode-go/hy3 | 1→1 of 1 | 1→1 of 1 | 1→1 of 1 | 1→1 of 1 | 1→1 of 1 | 0→0 of 1 | 1→1 of 1 | 1→1 of 1 |
    | opencode-go/longcat-2.0 | 3→3 of 3 | 3→3 of 3 | 2→2 of 3 | 3→3 of 3 | 0→0 of 3 | 1→1 of 3 | 0→0 of 3 | 3→3 of 3 |
    | opencode-go/mimo-v2.5 | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 0→0 of 3 | 1→0 of 3 | 3→1 of 3 | 3→3 of 3 |
    | opencode-go/mimo-v2.5-pro | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 0→0 of 2 | 1→0 of 2 | 2→1 of 2 | 2→2 of 2 |
    | opencode-go/mimo-v2.6-flash | 2→2 of 2 | 1→1 of 2 | 1→1 of 2 | 1→1 of 2 | 1→1 of 2 | 1→1 of 2 | 1→1 of 2 | 1→1 of 2 |
    | opencode-go/minimax-m2.5 | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 0→0 of 3 | 1→0 of 3 | 3→2 of 3 | 3→3 of 3 |
    | opencode-go/minimax-m2.7 | 3→3 of 3 | 3→3 of 3 | 2→2 of 3 | 2→2 of 3 | 0→0 of 3 | 0→0 of 3 | 3→2 of 3 | 3→3 of 3 |
    | opencode-go/minimax-m3 | 1→1 of 1 | 1→1 of 1 | 1→1 of 1 | 1→1 of 1 | 1→1 of 1 | 0→0 of 1 | 1→1 of 1 | 1→1 of 1 |
    | opencode-go/minimax-m3.1-flash | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 |
    | opencode-go/muse-spark-1.2-contributor | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→0 of 2 | 2→0 of 2 | 2→2 of 2 |
    | opencode-go/muse-spark-1.3-contributor | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 3→1 of 3 | 3→3 of 3 | 3→3 of 3 |
    | opencode-go/omen-alpha | 1→1 of 1 | 1→1 of 1 | 1→1 of 1 | 1→1 of 1 | 0→0 of 1 | 1→1 of 1 | 1→1 of 1 | 1→1 of 1 |
    | opencode-go/qwen3.6-plus | 1→1 of 2 | 2→2 of 2 | 2→2 of 2 | 1→1 of 2 | 0→0 of 2 | 1→0 of 2 | 1→1 of 2 | 1→1 of 2 |
    | opencode-go/qwen3.7-plus | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 2→2 of 2 | 0→0 of 2 | 0→0 of 2 | 2→0 of 2 | 2→2 of 2 |
    | opencode-go/qwen3.8-flash | 3→3 of 3 | 3→3 of 3 | 3→3 of 3 | 2→2 of 3 | 2→2 of 3 | 2→1 of 3 | 2→2 of 3 | 2→2 of 3 |
  - Verify: the task quotes the `SWEEP.FRONTIER` line. When `saturated_after` equals `runs`, the spec table shows D2 as open and task 6.1 opens.
  - Verify: the domain table has 21 rows and 8 domain columns. Each cell matches its `SWEEP.DOMAIN` line in `measure/runs/rigor_a_h/sweep-admitted.log`.
  - Result: Phase 4 accepted on 76b4738: measure/runs/rigor_a_h/phase-acceptance-p4-76b4738.json (pass). Review A review-a-p4-76b4738.json, Review B review-b-p4-76b4738.json, adversarial adversarial-76b4738.json (runs canary-rigor-variant-01-r3 to -12-r3, all valid=true).

## Phase 5: Activate, generate docs, and doctor

`measure/generate.sh` and `measure/doctor.sh` do not exist in this
repository. Task 5.4 runs the repository checks in their place.

- [x] 5.1 Owner decision D1. Show the owner the gate line and the before and f91d905
  after totals of the 8 frontier runs. Record the answer and its date in the
  spec table.
  - Waits for Daniel (public scores change). Gate: SWEEP.GATE saturated=22 saturated_after=17 levels=3 models_lowered=3 repro_rate=0.9796 verdict=pass. The 8 frontier runs keep their totals: a-claude-haiku-5-5 89.9, a-deepseek-v4-1-flash 96, a-gpt-6-luna 96, a-minimax-m3-1-flash 92.4, and the four b- runs 98.7 each, before and after. Spec default: activate when the gate passes.
  - Gate task alpqZVRJYmc2WEZ1aGRZaA with Drive doc https://docs.google.com/document/d/16Icj90kpeYYWgn4hZ7JzgWa09GIz1QM8sfj7i3ggGpY/edit (PM, 2026-12-02). No merge and no publish before Daniel's answer.
  - Verify: `rg -n '^\| D1 \|.*\| (approved|declined) 20[0-9]{2}-[0-9]{2}-[0-9]{2}' measure/tracks/rigor_a_h/spec.md` prints 1 line.
  - Result: Daniel approved 2026-12-03, Task OTI3aE55WnNhTXozLV84aA (answer to gate Task alpqZVRJYmc2WEZ1aGRZaA). The approval covers Phase 5 until the new scores are live.
- [x] 5.2 Merge and regrade (spec FR-7). In `main`, run `NFR10_CHECK`. 1b51938
  Record `PI_SHA`, `HISTORY_SHA`, and the work-list classes. Run
  `TRUSTED_LIST before`. Merge `rigor-a-h`. Run
  `WEEKS="<every week with an OpenCode run>" ./regrade-all.sh`. Run
  `TRUSTED_LIST after`, record `PI_SHA` and the classes again, and run
  `NFR10_CHECK`. Write all output to `measure/runs/rigor_a_h/regrade.log`.
  - Owner role: orchestrator (D1 approved 2026-12-03)
  - Verify: `TRUSTED_CHECK` prints `TRUSTED_CHECK=pass`.
  - Verify: both `PI_SHA` lines are equal, and both show the same `PI_RUNS` value. The work-list class of each track, arm, and model is unchanged.
  - Verify: `NFR10_VERIFY measure/runs/rigor_a_h/regrade.log` prints `NFR10.PASS`.
  - Verify: `git diff 0ec436b -- harness/score-calculation.ts` prints nothing (spec FR-6); main commit 36ba742 changed that file before the branch base 0ec436b.
  - Partial result: merge `1b51938`; regrade ended with 135 ok, 6 not-ok, and 64 skipped. See `measure/runs/rigor_a_h/regrade.log`.
  - Verify result: PI_SHA and PI_RUNS match; NFR10.PASS; the FR-6 diff is empty. TRUSTED_CHECK exits 1 only on its empty-list guard: no record was TRUSTED before the regrade (plan-work before: current 0), so FR-7 holds.
  - Verify result: every class change is failing to current; no class moved to failing or new. Accepted by the orchestrator on 2026-12-03. Evidence: measure/runs/rigor_a_h/regrade.log (c287189).
- [x] 5.3 Site export and docs. Run `python3 export-site-data.py` and 4f2029b
  `python3 generate-model-pages.py`. Add the change, its date, and its reason
  to `README.md` and `docs/methodology.html`.
  - Owner role: jr-green (D1 approved 2026-12-03)
  - Verify: `EXPORT_CHECK` with the `ADMITTED` line of task 4.2 prints `true` and exits 0.
  - Verify: `HISTORY_SHA` prints the value that task 5.2 recorded before the merge.
  - Verify: `rg -n -i 'scenario criteri' README.md docs/methodology.html` prints at least 2 lines.
  - Result: the scripts live in `harness/` (`python3 harness/export-site-data.py`, `python3 harness/generate-model-pages.py`). Commit 4f2029b changed `docs/assets/data/{benchmark,bugfix,tracks}.json`, `README.md`, and `docs/methodology.html`; the model pages did not change.
  - Result: `EXPORT_CHECK` with `ADMITTED=F.return-race,G.body-shape,E.return-retry` printed `true`, exit 0.
  - Result: `HISTORY_SHA=df2833d79f16cfaf7fefc6890eaf9940edcfa08dc2fcc47c1c5691068f908938`, equal to the value of task 5.2.
  - Result: `rg -n -i 'scenario criteri' README.md docs/methodology.html` printed 5 lines in the 2 files.
- [x] 5.4 Doctor. In `main`, run `cd harness && npm run test:meta:logic`, f569a20
  `BENCH_TRACK=change npm run test:meta:logic`, and the canaries of the four
  tracks.
  - Owner role: jr-green (D1 approved 2026-12-03)
  - Verify: both meta runs exit 0, and the four canaries score 100.
  - Result: `npm run test:meta:logic` exited 0 in `main`. Evidence: measure/runs/rigor_a_h/doctor.log.
  - Result: `BENCH_TRACK=change npm run test:meta:logic` exited 0. Evidence: measure/runs/rigor_a_h/doctor.log.
  - Result: the agent-free canaries `canary-rigor-p5-<track>-1` for build, bugfix, tests, change, and docs-and-ops each scored valid true and total 100. Evidence: measure/runs/rigor_a_h/doctor.log.
- [x] 5.5 Final-acceptance remediation (audit final-acceptance-057e6ba.json). d53d1cc
  - Owner role: jr-green (D1 approved 2026-12-03)
  - Decision: F1: Phase 1 (setup) and Phase 2 (Red) are covered by the Phase 3 acceptance on 17425a0, which audited the Red and Green work of one slice. Phases 5 and 6 hold owner-approved operational tasks with mechanical Verify evidence; the final acceptance covers them.
  - Decision: F2: the paths after 76b4738 outside the evidence exception come from main-track changes of six other tracks, each with its own closeout (preflight_skill_pins_20261202 8d5b6fc, arm_b_frozen_skills_20261203 cef55cb, publish_allow_list_20261203 3ff3b6c, go_cost_selfcheck_20261202 e727565, daily_pick_refill_20261130 4f654b9, vitest_5_1_20261129 96f8c30), and from the Phase 5 activation (export, docs, D1 and D2 records). Commit 0fcb707 changed SCORING.md only for the bugfix archive link. Commits cbe83e6 and 0fcb707 also changed README.md.
  - Decision: F3: this repository has no measure/gates.json. Its project gates are the AGENTS.md commands `cd harness && npm run test:meta:logic` and `BENCH_TRACK=change npm run test:meta:logic`; both exit 0 in measure/runs/rigor_a_h/doctor.log.
  - Decision: F8: closeout copies the early logs from the rigor worktree into measure/runs/rigor_a_h/ before the worktree goes.
  - Result: F5: each of the six runs regraded alone through the heavy lock with `regrade-run.sh`. Each ended `REGRADED ... valid=true` and `RETRY <id> rc=0` (a-beam-free-2026w46-r1, b-beam-free-2026w46-r3, bf-a-glm-5-3-flash-2026w46-r1, bf-b-mimo-v2-6-flash-2026w46-r1, ch-b-mimo-v2-6-flash-2026w46-r1, tt-a-beam-free-2026w46-r1). Evidence: measure/runs/rigor_a_h/regrade-retry.log. The README.md and docs/methodology.html sentence on the regrade of every stored OpenCode run stays unchanged.
  - Result: after the export and `generate-model-pages.py`, `EXPORT_CHECK` with `ADMITTED=F.return-race,G.body-shape,E.return-retry` printed `true`, exit 0. `HISTORY_SHA=df2833d79f16cfaf7fefc6890eaf9940edcfa08dc2fcc47c1c5691068f908938`, equal to the value of task 5.2. Evidence: measure/runs/rigor_a_h/regrade-retry.log. The model pages did not change.
  - Result: F7: the commit SHAs of tasks 4.2, 4.3 and 4.4 now end the first line of each task. F4 and F6: dated amendment notes under FR-7, AC-2 and AC-8 in spec.md.
  - Result: changed files: measure/tracks/rigor_a_h/plan.md, measure/tracks/rigor_a_h/spec.md, docs/assets/data/benchmark.json, docs/assets/data/bugfix.json, docs/assets/data/tracks.json, measure/runs/rigor_a_h/regrade-retry.log.
- [x] 5.6 Remediation round 2 (review-a-p5-c6f9848, adversarial-p5-c6f9848). 5c6bd05
  - Owner role: jr-green (D1 approved 2026-12-03)
  - Result: R2-1: the two build trial runs a-doubao-seed-evolving-ark1128p-r1 and a-glm-5-3-flash-ark1128p-r1 regraded alone through the heavy lock. Each ended `REGRADED ... valid=true` and `RETRY <id> rc=0`. The comparison of every stored OpenCode run id with the ids of regrade.log and regrade-retry.log printed `MISSED_IDS=none`. After the export, `rg -n ark1128p docs/assets/data docs/models` printed nothing, `EXPORT_CHECK` printed `true`, and `HISTORY_SHA=df2833d79f16cfaf7fefc6890eaf9940edcfa08dc2fcc47c1c5691068f908938`. The README.md and docs/methodology.html sentence stays unchanged. Evidence: measure/runs/rigor_a_h/regrade-retry.log.
  - Result: R2-2: `NFR10_VERIFY` in test-strategy.md now requires `datetime.timedelta(0) <= t[1] - t[0] < datetime.timedelta(hours=24)`. It printed `NFR10.PASS` on measure/runs/rigor_a_h/regrade.log and exited 1 on .tmp/adv-p5/reversed.log. Evidence: measure/runs/rigor_a_h/regrade-retry.log.
  - Result: R2-3: `EXPORT_CHECK` in test-strategy.md also checks the top-level executor kind and the top-level result keys of each ranked model, when those fields exist. It printed `true` on docs/assets/data/benchmark.json and exited 1 on .tmp/adv-p5/top-level-missing.json and .tmp/adv-p5/top-level-non-opencode.json. The checks on the earlier fixtures still exit 1. Evidence: measure/runs/rigor_a_h/regrade-retry.log.
  - Result: R2-4: the F2 `Decision:` line of task 5.5 now names the six other tracks and the changes to SCORING.md and README.md. Each SHA was checked with `git log`.
  - Result: changed files: measure/tracks/rigor_a_h/plan.md, measure/tracks/rigor_a_h/test-strategy.md, docs/assets/data/benchmark.json, docs/assets/data/bugfix.json, docs/assets/data/tracks.json (the `generated_at` field only), measure/runs/rigor_a_h/regrade-retry.log.
- [x] 5.7 Remediation round 3 (review-a-p5-91681e7 F1, adversarial-p5-91681e7 F2). cfb352b
  - Owner role: jr-green (D1 approved 2026-12-03)
  - Result: F1: README.md line 71 and docs/methodology.html line 131 now read "Every build-track score on the board uses the scenario criteria." `EXPORT_CHECK` with `ADMITTED=F.return-race,G.body-shape,E.return-retry` printed `true` on docs/assets/data/benchmark.json. `rg -n -i 'scenario criteri' README.md docs/methodology.html` printed 6 lines in the 2 files. `rg -n -i 'every stored' README.md docs/methodology.html` printed nothing.
  - Result: F2: the orchestrator accepted the finding at the remediation round limit (2026-12-03). The entry "## 2026-12-03 rigor_a_h EXPORT_CHECK" in tech-debt.md records it. No code changed.
  - Result: changed files: measure/tracks/rigor_a_h/plan.md, README.md, docs/methodology.html, tech-debt.md.

## Phase 6: Frontier decision

- [x] 6.1 Owner decision D2. It opens only when task 4.4 shows every frontier 9fb17f5
  run saturated. Show the owner the domain table of task 4.4. Record the
  answer and its date in the spec table. When the answer is option (a), the
  orchestrator creates a new track for the harder task. When task 4.4 does not open D2, record "not applicable" with the
  quoted `SWEEP.FRONTIER` line.
  - Result: D2 option b 2026-12-02 (PM; no spend; Daniel can ask for option a). A–H separates the roster below the frontier; no harder-task track now. Spec table row D2 records the answer.
  - Verify: `rg -n '^\| D2 \|.*\| (option a|option b|not applicable) 20[0-9]{2}-[0-9]{2}-[0-9]{2}' measure/tracks/rigor_a_h/spec.md` prints 1 line.
- [x] 6.2 Closeout and archive (final acceptance final-acceptance-5f87fc3-r2.json). 854c095
  - Owner role: closeout
  - Result: copied missing worktree evidence into `measure/runs/rigor_a_h/` and base canary JSON into `measure/runs/rigor_a_h/base-canaries/`; added Review A F3 and F4 to `tech-debt.md`.
