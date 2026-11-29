# Daily pick refill

Purpose: when no untested high-use model is left, refill the daily pick from the routes our agents use every day, then re-test the oldest board entry when that set is empty. Keep the go-guard and the cost limits.

## Phase 1

- [x] 1.1 Tests for both branches fail first. `harness/schedule-tests/daily-pick-refill.test.ts`, 7 cases W1 to W7. Red run: `Test Files 1 failed (1)`, `Tests 7 failed (7)`; full log `measure/tracks/daily_pick_refill_20261130/red-1.1.txt`. W1, W2, W3, W4, W5 fail on `daily-pick: unknown argument --routes` (exit 2). W6 and W7 fail on `DAILY SKIP not high-use`.
- [~] 1.2 The pick widens, then re-tests.
- [ ] 1.3 The schedule tests pass.
- [ ] 1.4 Dry run names the next pick.
- [ ] 1.5 Review pass.
- [ ] 1.6 Report to the PM.
