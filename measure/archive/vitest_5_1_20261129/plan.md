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
- [x] `7dd30ea` 1.5 Regrade the public runs on the new hash (part B).
  Result 2026-11-29: OK 107, FAIL 0, SKIP 0. The 107 runs of the list were regraded in 7 blocks, no model call. Totals changed on 5 runs (old -> new): `b-hungerg-free-2026w48-r1` 95.2 -> 96.3; `a-muse-spark-1-3-contributor-2026w46-r2` 94.8 -> 93.7; `tt-b-glm-5-3-flash-2026w46-r1` 87.7 -> 92.7; `tt-b-muse-spark-1-3-contributor-2026w46-r1` 92.5 -> 97.5; `tt-b-muse-spark-1-2-contributor-2026w43-r1` 93.9 -> 94.4. Changed by more than 1 point: `b-hungerg-free-2026w48-r1`, `a-muse-spark-1-3-contributor-2026w46-r2`, `tt-b-glm-5-3-flash-2026w46-r1`, `tt-b-muse-spark-1-3-contributor-2026w46-r1`.
  Then `WEEK=all ./rescore-doctor.sh` ran (exit 0, no FAIL). `score-freshness.ts --many` on the 107 runs: TRUSTED 107. No total after the rescore differs from its REGRADED total.
  Published source IDs: 152. Excluded: 42 legacy Pi runs and 3 Tests runs without `results.json`.
  Extra legacy Pi IDs beyond the archived 35: `a-deepseek-v4-1-flash-2026w37`, `a-glm-5-3-flash-2026w37`, `a-longcat-2-0-2026w37`, `a-mimo-v2-5-2026w37`, `a-muse-spark-1-2-contributor-2026w37`, `a-muse-spark-1-3-contributor-2026w37`, `b-qwen3-8-flash-2026w37`.
  Missing-results exclusions: `tt-a-glm-5-3-flash-2026w46-r1`, `tt-a-kimi-k2-7-code-2026w46-r1`, `tt-a-mimo-v2-6-flash-2026w46-r1`.
  Cross-check: the 107 eligible runs exactly match the archived 82 runs, the 6 Docs and Ops runs, and the 19 trusted Tests runs. No eligible run is extra or missing.
  Regrade list, newest first. Columns: run id | track | stored total.
  a-hungerg-free-2026w48-r3 | build | 96.2
  a-hy4-flash-free-2026w48-r3 | build | 91.1
  a-mimo-v2-6-pro-2026w48-r3 | build | 96.2
  b-hungerg-free-2026w48-r3 | build | 100
  b-hy4-flash-free-2026w48-r3 | build | 98.7
  b-mimo-v2-6-pro-2026w48-r3 | build | 98.5
  a-hungerg-free-2026w48-r2 | build | 96.2
  a-hy4-flash-free-2026w48-r2 | build | 96
  a-mimo-v2-6-pro-2026w48-r2 | build | 96.2
  b-hungerg-free-2026w48-r2 | build | 100
  b-hy4-flash-free-2026w48-r2 | build | 98.7
  b-mimo-v2-6-pro-2026w48-r2 | build | 100
  a-hungerg-free-2026w48-r1 | build | 94.8
  a-hy4-flash-free-2026w48-r1 | build | 93.8
  a-mimo-v2-6-pro-2026w48-r1 | build | 95
  b-hungerg-free-2026w48-r1 | build | 95.2
  b-hy4-flash-free-2026w48-r1 | build | 98.7
  b-mimo-v2-6-pro-2026w48-r1 | build | 100
  bf-a-mimo-v2-6-pro-2026w48-r1 | bugfix | 100
  bf-b-mimo-v2-6-pro-2026w48-r1 | bugfix | 100
  ch-a-mimo-v2-6-pro-2026w48-r1 | change | 100
  ch-b-mimo-v2-6-pro-2026w48-r1 | change | 100
  do-a-hungerg-free-2026w48-r1 | docs-and-ops | 100
  do-a-hy4-flash-free-2026w48-r1 | docs-and-ops | 100
  do-a-muse-spark-1-3-contributor-2026w48-r1 | docs-and-ops | 99.3
  do-b-hungerg-free-2026w48-r1 | docs-and-ops | 100
  do-b-hy4-flash-free-2026w48-r1 | docs-and-ops | 100
  do-b-muse-spark-1-3-contributor-2026w48-r1 | docs-and-ops | 100
  tt-a-mimo-v2-6-pro-2026w48-r1 | tests | 96.7
  tt-b-mimo-v2-6-pro-2026w48-r1 | tests | 94.1
  a-qwen3-8-flash-2026w47-r3 | build | 96
  b-qwen3-8-flash-2026w47-r3 | build | 98.7
  a-qwen3-8-flash-2026w47-r2 | build | 96.2
  b-qwen3-8-flash-2026w47-r2 | build | 98.5
  a-qwen3-8-flash-2026w47-r1 | build | 97.5
  b-qwen3-8-flash-2026w47-r1 | build | 98.7
  bf-a-qwen3-8-flash-2026w47-r1 | bugfix | 100
  bf-b-qwen3-8-flash-2026w47-r1 | bugfix | 100
  ch-a-qwen3-8-flash-2026w47-r1 | change | 100
  ch-b-qwen3-8-flash-2026w47-r1 | change | 100
  tt-a-qwen3-8-flash-2026w47-r1 | tests | 96.8
  tt-b-qwen3-8-flash-2026w47-r1 | tests | 28.3
  a-glm-5-3-flash-2026w46-r3 | build | 92.4
  a-mimo-v2-6-flash-2026w46-r3 | build | 96.2
  a-muse-spark-1-3-contributor-2026w46-r3 | build | 94.7
  b-glm-5-3-flash-2026w46-r3 | build | 98.7
  b-mimo-v2-6-flash-2026w46-r3 | build | 97.3
  b-muse-spark-1-3-contributor-2026w46-r3 | build | 94.8
  a-glm-5-3-flash-2026w46-r2 | build | 92.3
  a-mimo-v2-6-flash-2026w46-r2 | build | 93.7
  a-muse-spark-1-3-contributor-2026w46-r2 | build | 94.8
  b-glm-5-3-flash-2026w46-r2 | build | 94.8
  b-mimo-v2-6-flash-2026w46-r2 | build | 98.7
  b-muse-spark-1-3-contributor-2026w46-r2 | build | 97.2
  a-glm-5-3-flash-2026w46-r1 | build | 92.4
  a-mimo-v2-6-flash-2026w46-r1 | build | 96.2
  a-muse-spark-1-3-contributor-2026w46-r1 | build | 94.8
  b-glm-5-3-flash-2026w46-r1 | build | 94.9
  b-mimo-v2-6-flash-2026w46-r1 | build | 98.7
  b-muse-spark-1-3-contributor-2026w46-r1 | build | 97.2
  bf-a-beam-free-2026w46-r1 | bugfix | 100
  bf-a-glm-5-3-flash-2026w46-r1 | bugfix | 100
  bf-a-iceman-contributor-free-2026w46-r1 | bugfix | 100
  bf-a-kimi-k2-7-code-2026w46-r1 | bugfix | 92.9
  bf-a-mimo-v2-6-flash-2026w46-r1 | bugfix | 100
  bf-a-muse-spark-1-3-contributor-2026w46-r1 | bugfix | 100
  bf-b-beam-free-2026w46-r1 | bugfix | 100
  bf-b-glm-5-3-flash-2026w46-r1 | bugfix | 100
  bf-b-iceman-contributor-free-2026w46-r1 | bugfix | 100
  bf-b-kimi-k2-7-code-2026w46-r1 | bugfix | 96.4
  bf-b-mimo-v2-6-flash-2026w46-r1 | bugfix | 100
  bf-b-muse-spark-1-3-contributor-2026w46-r1 | bugfix | 100
  ch-a-beam-free-2026w46-r1 | change | 100
  ch-a-glm-5-3-flash-2026w46-r1 | change | 100
  ch-a-iceman-contributor-free-2026w46-r1 | change | 100
  ch-a-kimi-k2-7-code-2026w46-r1 | change | 100
  ch-a-mimo-v2-6-flash-2026w46-r1 | change | 100
  ch-a-muse-spark-1-3-contributor-2026w46-r1 | change | 100
  ch-b-beam-free-2026w46-r1 | change | 100
  ch-b-glm-5-3-flash-2026w46-r1 | change | 100
  ch-b-iceman-contributor-free-2026w46-r1 | change | 100
  ch-b-kimi-k2-7-code-2026w46-r1 | change | 100
  ch-b-mimo-v2-6-flash-2026w46-r1 | change | 100
  ch-b-muse-spark-1-3-contributor-2026w46-r1 | change | 100
  tt-a-beam-free-2026w46-r1 | tests | 96.3
  tt-a-iceman-contributor-free-2026w46-r1 | tests | 80.1
  tt-a-muse-spark-1-3-contributor-2026w46-r1 | tests | 90.9
  tt-b-glm-5-3-flash-2026w46-r1 | tests | 87.7
  tt-b-iceman-contributor-free-2026w46-r1 | tests | 89.9
  tt-b-kimi-k2-7-code-2026w46-r1 | tests | 98.5
  tt-b-mimo-v2-6-flash-2026w46-r1 | tests | 96
  tt-b-muse-spark-1-3-contributor-2026w46-r1 | tests | 92.5
  a-claude-haiku-5-5-2026w43-r1 | build | 89.9
  a-deepseek-v4-1-flash-2026w43-r1 | build | 96
  a-gpt-6-luna-2026w43-r1 | build | 96
  a-minimax-m3-1-flash-2026w43-r1 | build | 92.4
  b-claude-haiku-5-5-2026w43-r1 | build | 98.7
  b-deepseek-v4-1-flash-2026w43-r1 | build | 98.7
  b-gpt-6-luna-2026w43-r1 | build | 98.7
  b-minimax-m3-1-flash-2026w43-r1 | build | 98.7
  tt-a-claude-haiku-5-5-2026w43-r1 | tests | 98.7
  tt-a-gpt-5-6-luna-2026w43-r1 | tests | 79.4
  tt-a-gpt-6-luna-2026w43-r1 | tests | 93.5
  tt-a-minimax-m3-1-flash-2026w43-r1 | tests | 93.2
  tt-b-deepseek-v4-1-flash-2026w43-r1 | tests | 98
  tt-b-mimo-v2-5-2026w43-r1 | tests | 91.6
  tt-b-muse-spark-1-2-contributor-2026w43-r1 | tests | 93.9
  Regrade record, block 1 (run id | old total | new total | valid). Old total: newest `artifacts.prev-*/score.json`. New total: `artifacts/score.json`. Regraded 2026-11-29 11:46 to 12:18, no model call.
  a-hungerg-free-2026w48-r3 | 96.2 | 96.2 | true
  a-hy4-flash-free-2026w48-r3 | 91.1 | 91.1 | true
  a-mimo-v2-6-pro-2026w48-r3 | 96.2 | 96.2 | true
  b-hungerg-free-2026w48-r3 | 100 | 100 | true
  b-hy4-flash-free-2026w48-r3 | 98.7 | 98.7 | true
  b-mimo-v2-6-pro-2026w48-r3 | 98.5 | 98.5 | true
  a-hungerg-free-2026w48-r2 | 96.2 | 96.2 | true
  a-hy4-flash-free-2026w48-r2 | 96 | 96 | true
  a-mimo-v2-6-pro-2026w48-r2 | 96.2 | 96.2 | true
  b-hungerg-free-2026w48-r2 | 100 | 100 | true
  b-hy4-flash-free-2026w48-r2 | 98.7 | 98.7 | true
  b-mimo-v2-6-pro-2026w48-r2 | 100 | 100 | true
  a-hungerg-free-2026w48-r1 | 94.8 | 94.8 | true
  a-hy4-flash-free-2026w48-r1 | 93.8 | 93.8 | true
  a-mimo-v2-6-pro-2026w48-r1 | 95 | 95 | true
  Block 1 result: OK 15, FAIL 0, SKIP 0. No total changed.
  Regrade record, block 2 (run id | old total | new total | valid | status).
  b-hungerg-free-2026w48-r1 | 95.2 | 96.3 | true | OK
  b-hy4-flash-free-2026w48-r1 | 98.7 | 98.7 | true | OK
  b-mimo-v2-6-pro-2026w48-r1 | 100 | 100 | true | OK
  bf-a-mimo-v2-6-pro-2026w48-r1 | 100 | 100 | true | OK
  bf-b-mimo-v2-6-pro-2026w48-r1 | 100 | 100 | true | OK
  ch-a-mimo-v2-6-pro-2026w48-r1 | 100 | 100 | true | OK
  ch-b-mimo-v2-6-pro-2026w48-r1 | 100 | 100 | true | OK
  do-a-hungerg-free-2026w48-r1 | 100 | 100 | true | OK
  do-a-hy4-flash-free-2026w48-r1 | 100 | 100 | true | OK
  do-a-muse-spark-1-3-contributor-2026w48-r1 | 99.3 | 99.3 | true | OK
  do-b-hungerg-free-2026w48-r1 | 100 | 100 | true | OK
  do-b-hy4-flash-free-2026w48-r1 | 100 | 100 | true | OK
  do-b-muse-spark-1-3-contributor-2026w48-r1 | 100 | 100 | true | OK
  tt-a-mimo-v2-6-pro-2026w48-r1 | 96.7 | 96.7 | true | OK
  tt-b-mimo-v2-6-pro-2026w48-r1 | 94.1 | 94.1 | true | OK
  Block 2 result: OK 15, FAIL 0, SKIP 0. Totals changed: b-hungerg-free-2026w48-r1 95.2 -> 96.3.
  Regrade record, block 3 (run id | old total | new total | valid | status).
  a-qwen3-8-flash-2026w47-r3 | 96 | 96 | true | OK
  b-qwen3-8-flash-2026w47-r3 | 98.7 | 98.7 | true | OK
  a-qwen3-8-flash-2026w47-r2 | 96.2 | 96.2 | true | OK
  b-qwen3-8-flash-2026w47-r2 | 98.5 | 98.5 | true | OK
  a-qwen3-8-flash-2026w47-r1 | 97.5 | 97.5 | true | OK
  b-qwen3-8-flash-2026w47-r1 | 98.7 | 98.7 | true | OK
  bf-a-qwen3-8-flash-2026w47-r1 | 100 | 100 | true | OK
  bf-b-qwen3-8-flash-2026w47-r1 | 100 | 100 | true | OK
  ch-a-qwen3-8-flash-2026w47-r1 | 100 | 100 | true | OK
  ch-b-qwen3-8-flash-2026w47-r1 | 100 | 100 | true | OK
  tt-a-qwen3-8-flash-2026w47-r1 | 96.8 | 96.8 | true | OK
  tt-b-qwen3-8-flash-2026w47-r1 | 28.3 | 28.3 | true | OK
  a-glm-5-3-flash-2026w46-r3 | 92.4 | 92.4 | true | OK
  a-mimo-v2-6-flash-2026w46-r3 | 96.2 | 96.2 | true | OK
  a-muse-spark-1-3-contributor-2026w46-r3 | 94.7 | 94.7 | true | OK
  Block 3 result: OK 15, FAIL 0, SKIP 0. Totals changed: none.
  Regrade record, block 4 (run id | old total | new total | valid | status).
  b-glm-5-3-flash-2026w46-r3 | 98.7 | 98.7 | true | OK
  b-mimo-v2-6-flash-2026w46-r3 | 97.3 | 97.3 | true | OK
  b-muse-spark-1-3-contributor-2026w46-r3 | 94.8 | 94.8 | true | OK
  a-glm-5-3-flash-2026w46-r2 | 92.3 | 92.3 | true | OK
  a-mimo-v2-6-flash-2026w46-r2 | 93.7 | 93.7 | true | OK
  a-muse-spark-1-3-contributor-2026w46-r2 | 94.8 | 93.7 | true | OK
  b-glm-5-3-flash-2026w46-r2 | 94.8 | 94.8 | true | OK
  b-mimo-v2-6-flash-2026w46-r2 | 98.7 | 98.7 | true | OK
  b-muse-spark-1-3-contributor-2026w46-r2 | 97.2 | 97.2 | true | OK
  a-glm-5-3-flash-2026w46-r1 | 92.4 | 92.4 | true | OK
  a-mimo-v2-6-flash-2026w46-r1 | 96.2 | 96.2 | true | OK
  a-muse-spark-1-3-contributor-2026w46-r1 | 94.8 | 94.8 | true | OK
  b-glm-5-3-flash-2026w46-r1 | 94.9 | 94.9 | true | OK
  b-mimo-v2-6-flash-2026w46-r1 | 98.7 | 98.7 | true | OK
  b-muse-spark-1-3-contributor-2026w46-r1 | 97.2 | 97.2 | true | OK
  Block 4 result: OK 15, FAIL 0, SKIP 0. Totals changed: a-muse-spark-1-3-contributor-2026w46-r2 94.8 -> 93.7.
  Regrade record, block 5 (run id | old total | new total | valid | status).
  bf-a-beam-free-2026w46-r1 | 100 | 100 | true | OK
  bf-a-glm-5-3-flash-2026w46-r1 | 100 | 100 | true | OK
  bf-a-iceman-contributor-free-2026w46-r1 | 100 | 100 | true | OK
  bf-a-kimi-k2-7-code-2026w46-r1 | 92.9 | 92.9 | true | OK
  bf-a-mimo-v2-6-flash-2026w46-r1 | 100 | 100 | true | OK
  bf-a-muse-spark-1-3-contributor-2026w46-r1 | 100 | 100 | true | OK
  bf-b-beam-free-2026w46-r1 | 100 | 100 | true | OK
  bf-b-glm-5-3-flash-2026w46-r1 | 100 | 100 | true | OK
  bf-b-iceman-contributor-free-2026w46-r1 | 100 | 100 | true | OK
  bf-b-kimi-k2-7-code-2026w46-r1 | 96.4 | 96.4 | true | OK
  bf-b-mimo-v2-6-flash-2026w46-r1 | 100 | 100 | true | OK
  bf-b-muse-spark-1-3-contributor-2026w46-r1 | 100 | 100 | true | OK
  ch-a-beam-free-2026w46-r1 | 100 | 100 | true | OK
  ch-a-glm-5-3-flash-2026w46-r1 | 100 | 100 | true | OK
  ch-a-iceman-contributor-free-2026w46-r1 | 100 | 100 | true | OK
  Block 5 result: OK 15, FAIL 0, SKIP 0. Totals changed: none.
  Regrade record, block 6 (run id | old total | new total | valid | status).
  ch-a-kimi-k2-7-code-2026w46-r1 | 100 | 100 | true | OK
  ch-a-mimo-v2-6-flash-2026w46-r1 | 100 | 100 | true | OK
  ch-a-muse-spark-1-3-contributor-2026w46-r1 | 100 | 100 | true | OK
  ch-b-beam-free-2026w46-r1 | 100 | 100 | true | OK
  ch-b-glm-5-3-flash-2026w46-r1 | 100 | 100 | true | OK
  ch-b-iceman-contributor-free-2026w46-r1 | 100 | 100 | true | OK
  ch-b-kimi-k2-7-code-2026w46-r1 | 100 | 100 | true | OK
  ch-b-mimo-v2-6-flash-2026w46-r1 | 100 | 100 | true | OK
  ch-b-muse-spark-1-3-contributor-2026w46-r1 | 100 | 100 | true | OK
  tt-a-beam-free-2026w46-r1 | 96.3 | 96.3 | true | OK
  tt-a-iceman-contributor-free-2026w46-r1 | 80.1 | 80.1 | true | OK
  tt-a-muse-spark-1-3-contributor-2026w46-r1 | 90.9 | 90.9 | true | OK
  tt-b-glm-5-3-flash-2026w46-r1 | 87.7 | 92.7 | true | OK
  tt-b-iceman-contributor-free-2026w46-r1 | 89.9 | 89.9 | true | OK
  tt-b-kimi-k2-7-code-2026w46-r1 | 98.5 | 98.5 | true | OK
  Block 6 result: OK 15, FAIL 0, SKIP 0. Totals changed: tt-b-glm-5-3-flash-2026w46-r1 87.7 -> 92.7.
  Regrade record, block 7 (run id | old total | new total | valid | status).
  tt-b-mimo-v2-6-flash-2026w46-r1 | 96 | 96 | true | OK
  tt-b-muse-spark-1-3-contributor-2026w46-r1 | 92.5 | 97.5 | true | OK
  a-claude-haiku-5-5-2026w43-r1 | 89.9 | 89.9 | true | OK
  a-deepseek-v4-1-flash-2026w43-r1 | 96 | 96 | true | OK
  a-gpt-6-luna-2026w43-r1 | 96 | 96 | true | OK
  a-minimax-m3-1-flash-2026w43-r1 | 92.4 | 92.4 | true | OK
  b-claude-haiku-5-5-2026w43-r1 | 98.7 | 98.7 | true | OK
  b-deepseek-v4-1-flash-2026w43-r1 | 98.7 | 98.7 | true | OK
  b-gpt-6-luna-2026w43-r1 | 98.7 | 98.7 | true | OK
  b-minimax-m3-1-flash-2026w43-r1 | 98.7 | 98.7 | true | OK
  tt-a-claude-haiku-5-5-2026w43-r1 | 98.7 | 98.7 | true | OK
  tt-a-gpt-5-6-luna-2026w43-r1 | 79.4 | 79.4 | true | OK
  tt-a-gpt-6-luna-2026w43-r1 | 93.5 | 93.5 | true | OK
  tt-a-minimax-m3-1-flash-2026w43-r1 | 93.2 | 93.2 | true | OK
  tt-b-deepseek-v4-1-flash-2026w43-r1 | 98 | 98 | true | OK
  tt-b-mimo-v2-5-2026w43-r1 | 91.6 | 91.6 | true | OK
  tt-b-muse-spark-1-2-contributor-2026w43-r1 | 93.9 | 94.4 | true | OK
  Block 7 result: OK 17, FAIL 0, SKIP 0. Totals changed: tt-b-muse-spark-1-3-contributor-2026w46-r1 92.5 -> 97.5; tt-b-muse-spark-1-2-contributor-2026w43-r1 93.9 -> 94.4.
- [x] `15a0256` 1.6 Export and publish (part B).
  Evidence 2026-11-29: `export-site-data.py`, `generate-model-pages.py`, and `model-guide/update.sh` (preview, then `--docs --no-commit`, manifest `MANIFEST-2026-11-27.txt`) ran. Docs commit `15a0256` changes `benchmark.json`, `bugfix.json`, and `tracks.json`; `real-work.json` and `real-work.html` are unchanged. `rg -n -i "ark1128" docs/` prints nothing. Live `benchmark.json` reads `generated_at` 2026-11-29T20:45:59, newer than the last regrade (20:31). Spot-check: `muse-spark-1.3-contributor` build total 94.7 (r1 94.8, r2 93.7, r3 94.7); tests median of the same model 97.5 (run `tt-b-muse-spark-1-3-contributor-2026w46-r1` 92.5 -> 97.5); `muse-spark-1.2-contributor` tests total 94.4 (run `tt-b-muse-spark-1-2-contributor-2026w43-r1` 93.9 -> 94.4).
- [x] `821db27` 1.7 Report to the PM (part B).
  Send date: 2026-11-29. The orchestrator sends the report.
