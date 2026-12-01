# Go cost self-check fix

Purpose: the nightly self-check failed on 2026-12-02 01:00 because free batch models have no request budget. Fix the test, then rerun the nightly pick of 2026-12-01.

## Phase 1

- [x] `252e437` 1.1 The test exempts free batch models.
  Evidence 2026-12-02: before the fix, `BENCH_META=1 npx vitest run tests/meta/go-cost.test.ts --maxWorkers=1` gave `Tests  1 failed | 8 passed (9)` (`expected 0 to be greater than 7000`, line 45). The free marker is `requests_unlimited: true` (records `hungerg-free` and `hy4-flash-free`: `requests_per_month` 0, four rates 0). The loop at lines 44-46 now checks free batch models for `requests_per_month` 0 and four zero rates, and keeps `toBeGreaterThan(7000)` for every other batch model. After the fix: `Test Files  1 passed (1)`, `Tests  9 passed (9)`. Proof that both branches bite, on temporary copies in `.tmp/gcproof/` (the real pricing file and the real test were not changed): `mimo-v2.6-flash` with `requests_per_month` 5000 fails (`expected 5000 to be greater than 7000`); `hungerg-free` with `rates.output` 0.1 fails (`expected { input: +0, output: 0.1, ... } to deeply equal`).
  Hash fact: `harness/tests/**` is in `suite_sha256`, so this edit changes the suite hash. No graded test (`tests/api`, `tests/e2e`) changed, so no run needs a regrade. The nightly job runs `rescore-doctor.sh` with `WEEK=all` on a changed hash and restamps the stored runs without a model call (as on 2026-11-29). Suite hash before: `627460be91cd1dd33895b722d4597fee6f37ed9cf64ea9aad2b3d2e1d5715bb1`. Suite hash after: `e08a0f4bd72582395631dc5516468df692b0131cc94d3d002ff9b908295a3c53` (`cd harness && npx tsx provenance.ts --shell`; the first field `ee4819cd...` did not change).
- [x] `f5005b8` 1.2 The self-check passes.
  Evidence 2026-12-02: the self-check command of `cron-daily.sh` and `batch.sh` is `env -u BENCH_TRACK -u REPS -u REPS_BUILD -u REPS_BUGFIX -u REPS_TESTS -u REPS_CHANGE -u REPS_DOCS_AND_OPS npm run --silent test:meta:logic` (default `BENCH_SELFCHECK=logic`). It ran through `heavy-run.sh` at the fix commit `252e437`, exit 0: `Test Files  42 passed (42)`, `Tests  493 passed (493)`. `BENCH_TRACK=change npm run --silent test:meta:logic` ran through `heavy-run.sh`, exit 0: `Test Files  42 passed (42)`, `Tests  493 passed (493)`. No failing file.
- [~] 1.3 The nightly pick of 2026-12-01 runs and longcat-2.5 has a scored run on the board.
- [ ] 1.4 Report to the PM.
