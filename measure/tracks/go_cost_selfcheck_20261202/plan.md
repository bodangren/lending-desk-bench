# Go cost self-check fix

Purpose: the nightly self-check failed on 2026-12-02 01:00 because free batch models have no request budget. Fix the test, then rerun the nightly pick of 2026-12-01.

## Phase 1

- [~] 1.1 The test exempts free batch models.
- [ ] 1.2 The self-check passes.
- [ ] 1.3 The nightly pick of 2026-12-01 runs and longcat-2.5 has a scored run on the board.
- [ ] 1.4 Report to the PM.
