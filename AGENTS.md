# Test workflow

- Red and Green inner loops: run only the tests that a change can affect: `cd harness && BENCH_META=1 npx vitest run --changed <phase_base_sha> --maxWorkers=1`.
- Gates: run the full suite: `cd harness && npm run test:meta:logic` and `BENCH_TRACK=change npm run test:meta:logic`.
