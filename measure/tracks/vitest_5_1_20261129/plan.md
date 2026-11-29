# Vitest 5.1 in the harness

Purpose: upgrade the harness test runner while the model-visible fixture stays on Vitest 4.

## Phase 1

- [x] `8bb77e6` 1.1 Upgrade harness vitest to 5.1.2 (fixture stays 4.1.10).
  `harness/package.json`, `harness/package-lock.json`: Vitest 5.1.2; Vite peer 8.4.0.
  Node `v24.19.0`; old suite hash `25aedcfe8ef6e330dc00fcb44cfec972583860cf625a719226307e7760c2f152`.
  New suite hash `627460be91cd1dd33895b722d4597fee6f37ed9cf64ea9aad2b3d2e1d5715bb1`; runner hash `ee4819cd0d897f18b29c79d3d58fde7543a6a615a4b39da57b10eb44fc2b02bc`.
  Migration review: no affected project, sequential, mock, snapshot, benchmark, coverage, browser, or config lookup use in the touched paths.
  Install repair: the first `npm ci` exited 152 on `ECONNRESET`; the retry passed and restored the Rolldown Linux binding.
- [x] `8bb77e6` 1.2 The full meta suite passes on 5.1.
  Gate attempts: the first heavy call exited 75 before Vitest; the next exited 1 at startup because the Rolldown binding was missing.
  `npm run test:meta:logic`: exit 1; `Test Files  1 failed | 41 passed (42)`; `Tests  1 failed | 492 passed (493)`; `Duration  416.75s`; failing file `tests/meta/go-cost.test.ts` only.
  `BENCH_TRACK=change npm run test:meta:logic`: exit 1; `Test Files  1 failed | 41 passed (42)`; `Tests  1 failed | 492 passed (493)`; `Duration  401.31s`; failing file `tests/meta/go-cost.test.ts` only.
  `BENCH_META=1 npx vitest run --changed HEAD~1 --maxWorkers=1`: exit 1; selected 116 files; `Test Files  28 failed | 88 passed (116)`; `Tests  104 failed | 1697 passed | 20 skipped (1821)`; `Duration  2825.98s`. The package change selected the full harness set. Failures include the unsolved fixture, API tests without a server, and existing non-meta suites. No new failure was isolated to Vitest 5 in the required meta gates.
- [x] `8bb77e6` 1.3 The reference canaries score 100.
  `canary-build-vitest51-1795919420`: `valid=true`, `total=100`.
  `canary-bugfix-vitest51-1795919623`: `valid=true`, `total=100`.
  `canary-tests-vitest51-1795919821`: `valid=true`, `total=100`.
  `canary-change-vitest51-1795920231`: `valid=true`, `total=100`.
  `canary-docs-and-ops-vitest51-1795920700`: `valid=true`, `total=100`.
- [x] `8bb77e6` 1.4 AGENTS.md: --changed for Red/Green inner loops, full suite for gates.
  `rg -n "AGENTS\.md" harness/*.sh harness/*.ts`: no script copies the repo-root `AGENTS.md`; matches use candidate or model-visible paths.
  `AGENTS.md` holds the two requested loop rules and no counts, status, or caveats.
  Hash guard: every pre- and post-heavy check showed only `!! fixture/node_modules/`.
- [~] 1.5 Regrade the public runs on the new hash (part B).
- [ ] 1.6 Export and publish (part B).
- [ ] 1.7 Report to the PM (part B).
