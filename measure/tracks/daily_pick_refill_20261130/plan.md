# Daily pick refill

Purpose: when no untested high-use model is left, refill the daily pick from the routes our agents use every day, then re-test the oldest board entry when that set is empty. Keep the go-guard and the cost limits.

## Phase 1

- [x] 1.1 Tests for both branches fail first. `harness/schedule-tests/daily-pick-refill.test.ts`, 7 cases W1 to W7. Red run: `Test Files 1 failed (1)`, `Tests 7 failed (7)`; full log `measure/tracks/daily_pick_refill_20261130/red-1.1.txt`. W1, W2, W3, W4, W5 fail on `daily-pick: unknown argument --routes` (exit 2). W6 and W7 fail on `DAILY SKIP not high-use`.
- [x] 1.2 The pick widens, then re-tests. `harness/daily-pick.ts` adds `--routes` and `--quota`, reuses `onBoard` for the D26 filter and the widen branch, and re-tests the oldest published board entry with `reason=retest`. `harness/cron-daily.sh` passes the two read-only inputs, accepts `reason=widen` and `reason=retest` at the high-use guard, adds the reason to the notice, and keeps the go-guard. New tests W1 to W7 pass, 7 of 7. Existing tests changed: none. `daily-catchup.test.ts` C14 still covers the night when the selector has no model at all (exit 3) and passes unchanged.
- [ ] 1.3 The schedule tests pass.
- [ ] 1.4 Dry run names the next pick.
- [ ] 1.5 Review pass.
- [ ] 1.6 Report to the PM.
