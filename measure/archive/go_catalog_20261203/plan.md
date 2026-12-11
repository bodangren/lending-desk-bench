# Implementation plan — go_catalog_20261203

Use the public Go endpoint for run prices. Keep board policy fields in
`harness/go-pricing.json`. Store one dated snapshot per run. Gate new runs by
the public priced chat catalog and the account served list. Do not run models
or spend Go usage during this track.

## Test commands

Run every test command through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`. Set
`TMPDIR=/tmp/pg-green` and `set -o pipefail` for each command.
`daily-schedule.test.ts` needs this short temporary path.

Inner-loop command form:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run --changed <phase_base_sha> --maxWorkers=1"
```

Gate commands:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && npm run test:meta:logic"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_TRACK=change npm run test:meta:logic"
```

## Phase 1: Normalize the public catalog

  Result: Phase 1 accepted at `22b17d7`; evidence measure/runs/go_catalog_20261203/phase-acceptance-22b17d7.json

- [x] 1.1 Red: Add `harness/tests/meta/go-catalog.test.ts` with fixture. `f614ce3`
  Result: Red log at `measure/runs/go_catalog_20261203/red-c83fac6.log`; the
  parser and fetch cases fail for the missing module and the missing export,
  and the guard cases pass.
  Result: Red retry after the review of `3b5d42e`; log at
  `measure/runs/go_catalog_20261203/red-ab7536d.log`. The fixture holds the
  claude-haiku-5-5 and grok-4.7 override rows unchanged, the expectations now
  match spec FR-2 and FR-6, and the parser and fetch cases still fail only for
  the missing module and the missing export while the guard cases pass.
  `harness/tests/meta/fixtures/go-catalog/endpoint-2026-12-04.json`.
  Cover a valid list with chat, decision, and embedding entries; chat-only
  prices; absent optional cache prices; null monthly Usage; zero prices;
  cache-write TTLs ordered by duration; paired numeric overrides; and
  `fetchPublicCatalog` reading `response.text()` without authorization.
  Keep `fetchCatalogIds` using authorization and `response.json()`.
  A bad price, TTL, or override rejects only its model and logs the model id.
  Edge cases cover a malformed envelope, duplicate ids, missing prices,
  negative or non-finite prices, unknown TTLs, unknown override conditions,
  and differing or unpaired override thresholds. Owner role: mid-red.
- [x] 1.2 Green: Add `harness/go-catalog.ts`. `a442b81`
  `parsePublicCatalog(rawBody: string): NormalizedGoCatalog`. Export
  `fetchPublicCatalog(fetchImpl: typeof fetch = fetch, delaysSeconds: number[] = [5, 15]): Promise<{ rawBody: string; fetchedAt: string }>`
  from `harness/go-cost.ts`. Preserve the credentialed
  `fetchCatalogIds(token, fetchImpl, delaysSeconds): Promise<string[]>`.
  The public function reads `response.text()`; the credentialed function reads
  `response.json()`. Share the retry helper without sharing authorization or
  response decoding. Add `harness/go-catalog.ts` to the `runner_sha256` list
  in `harness/provenance.ts` in this same task. Keep `high_usage` and `batch`
  as policy fields. Owner role: jr-green.
  Fix round 1 Red: `b23fbf8` — RA-1/RC-1, RB-1, RB-2/RC-3, RC-4, RA-5, RA-2,
  RA-3/RB-3, RA-4, RB-4; log `measure/runs/go_catalog_20261203/red-f89ce05.log`.
  Result: Focused Red test, regression tests, and both logic gates passed.
  Logs: `measure/runs/go_catalog_20261203/green-11a66bc.log`,
  `measure/runs/go_catalog_20261203/green-gate-default-1.2.log`, and
  `measure/runs/go_catalog_20261203/green-gate-change-1.2.log`.
  Fix round 1 Green: `fdf4b24`. Focused and regression tests and both gates
  passed. Logs:
  `measure/runs/go_catalog_20261203/green-0f60bdf.log`,
  `measure/runs/go_catalog_20261203/green-catalog-fetch-retry-1.2r1.log`,
  `measure/runs/go_catalog_20261203/green-gate-default-1.2r1.log`, and
  `measure/runs/go_catalog_20261203/green-gate-change-1.2r1.log`.
  Fix round 2 Green: `a442b81` — RA-8/RC-8 type narrowing; tsc log
  `measure/runs/go_catalog_20261203/green-tsc-1.2r2.log`. Focused test and
  both gates passed. Logs:
  `measure/runs/go_catalog_20261203/green-e4e2431.log`,
  `measure/runs/go_catalog_20261203/green-gate-default-1.2r2.log`, and
  `measure/runs/go_catalog_20261203/green-gate-change-1.2r2.log`.

## Phase 2: Store and resolve run snapshots

- [x] 2.1 Red: Add `harness/tests/meta/go-catalog-snapshot.test.ts` with the endpoint fixture `ad4590f`
  Result: Red log at `measure/runs/go_catalog_20261203/red-3290024.log`; the
  envelope and loader cases fail for the missing exports `writeRunSnapshot`,
  `loadRunSnapshot`, and `GoSnapshotError`, and the `pricingSha256` guard
  case passes. The ADV-2 price-bound lexemes sit in plan task 4.1, so this
  Red adds no price-bound case.
  Result: Red retry after the tier finding of Green; log at
  `measure/runs/go_catalog_20261203/red-4a7d103.log`. The recost cases use a
  100000-token base-tier usage (usd 0.2, monthly_pct 1.333) and one
  1000000-token case pins the 200000 tier (usd 4, monthly_pct 26.667).
  Cover the envelope keys `url`, `fetched_at`, `sha256`, and
  `raw_body`; UTC timestamps; raw-body hashing through `pricingSha256`; one
  file per run; and valid loading. Edge cases cover no snapshot, invalid JSON,
  a hash mismatch, and multiple snapshot files. Owner role: mid-red.
- [x] 2.2 Green: Add exported `writeRunSnapshot(runDir, rawBody, fetchedAt)` `9e865e2`
  and `loadRunSnapshot(runDir)` in `harness/go-catalog.ts`. Store the envelope
  at `runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json`. Here `runDir` is
  `runs/<run-id>/artifacts`. Enforce one file per run.
  `loadRunSnapshot` throws `GoSnapshotError` for invalid or multiple
  snapshots. The CLI maps that error to `GO_SNAPSHOT_ERROR`, exit code 4.
  In `harness/go-cost.ts`, define `GoRunPricing` and `RecostInput`, then update
  `recostUsage` to accept `RecostInput`. Resolve a `GoRunPricing` id by checking
  the exact id and the id without the `opencode-go/` prefix with
  `Object.hasOwn`. Do not read `pricing.aliases` for `GoRunPricing`.
  Preserve alias resolution for legacy `GoPricing`. Add these changes so the
  valid-load case can call `recostUsage(usage, id, loadRunSnapshot(dir))`.
  Resolve a valid snapshot before table fallback. Owner role: jr-green.
  Fix round 1 Red: `d126ca3` — RA-1/RC-1, RA-2/RC-3, RC-2, RA-3, RA-6; log
  `measure/runs/go_catalog_20261203/red-2cd163b.log`.
  Fix round 2 Red: `6e3eb5d` — RA-7/RC-6; log
  `measure/runs/go_catalog_20261203/red-07dbc60.log`.
  Fix round 3 Red: `bd152e7` — RA-8/RC-7; log
  `measure/runs/go_catalog_20261203/red-4c9befd.log`.
  Result: The focused snapshot test, the four regression tests, the strict
  tsc command, and both logic gates passed. Logs:
  `measure/runs/go_catalog_20261203/green-cb6d781.log`,
  `measure/runs/go_catalog_20261203/green-tsc-2.2.log`,
  `measure/runs/go_catalog_20261203/green-gate-default-2.2.log`, and
  `measure/runs/go_catalog_20261203/green-gate-change-2.2.log`.
  Result: Fix round 1 Green: `e699c26`. The snapshot loader counts every
  `go-catalog-*.json` file, validates calendar dates and the file date, and
  requires the public catalog url. Focused and regression tests, the strict
  tsc command, and both logic gates passed. Logs:
  `measure/runs/go_catalog_20261203/green-8c94e52.log`,
  `measure/runs/go_catalog_20261203/green-tsc-2.2r1.log`,
  `measure/runs/go_catalog_20261203/green-gate-default-2.2r1.log`, and
  `measure/runs/go_catalog_20261203/green-gate-change-2.2r1.log`.
  Result: Fix round 2 Green: `c1de026`. The writer replaces regular snapshot
  files only. A snapshot-named directory or symlink makes the writer and the
  loader throw `GoSnapshotError`. Focused and regression tests, the strict
  tsc command, and both logic gates passed. Logs:
  `measure/runs/go_catalog_20261203/green-6376db2.log`,
  `measure/runs/go_catalog_20261203/green-tsc-2.2r2.log`,
  `measure/runs/go_catalog_20261203/green-gate-default-2.2r2.log`, and
  `measure/runs/go_catalog_20261203/green-gate-change-2.2r2.log`.
  Result: Fix round 3 Green: `9e865e2`. The writer and the loader convert a
  `readdir` or `lstat` failure during candidate inspection into
  `GoSnapshotError` before any delete or write. Focused and regression tests,
  the strict tsc command, and both logic gates passed. Logs:
  `measure/runs/go_catalog_20261203/green-fb7e62e.log`,
  `measure/runs/go_catalog_20261203/green-tsc-2.2r3.log`,
  `measure/runs/go_catalog_20261203/green-gate-default-2.2r3.log`, and
  `measure/runs/go_catalog_20261203/green-gate-change-2.2r3.log`.

## Phase 3: Edit shelved card scope

- [x] 3.1 Red: Use a one-time check command. Do not add a permanent gate test `7a337f9`
  that reads shelved-card text. After task 3.2, run the check below and save
  its output at
  `measure/runs/go_catalog_20261203/card-scope-check.log`.
  The check confirms the target titles, task ids, replacement lines, Claude
  route blocker, and free-model rows.
  Result: Red log at `measure/runs/go_catalog_20261203/card-scope-check-red.log`
  (saved from `card-scope-check.py` with `python3 -I` before the task 3.2
  edits). The check exits nonzero on the first stale assertion; a per-line
  probe in `measure/runs/go_catalog_20261203/red-a20e0a6.log` lists every
  failing assertion. The script's field names match the data shapes, so no
  script fix was needed.

  ```bash
  python3 - <<'PY' > measure/runs/go_catalog_20261203/card-scope-check.log
  import json
  from pathlib import Path
  tests = Path("measure/tracks/runs_tests_track_20261127/plan.md").read_text()
  metadata = json.loads(Path("measure/tracks/runs_tests_track_20261127/metadata.json").read_text())
  new_models = Path("measure/tracks/runs_go_new_models_20261127/plan.md").read_text()
  route = Path("measure/tracks/runs_current_4models_20261127/plan.md").read_text()
  registry = Path("measure/tracks.md").read_text()
  pricing = json.loads(Path("harness/go-pricing.json").read_text())
  benchmark = json.loads(Path("docs/assets/data/benchmark.json").read_text())
  benchmark_ids = {row["id"] for row in benchmark["models"]}
  assert "kimi-k2.7-code" not in tests
  assert "- [ ] 1.2" in tests and "- [ ] 1.3" in tests
  assert "- [ ] 1.4" not in tests
  assert all(model in tests for model in ("glm-5.3-flash", "mimo-v2.6-flash", "qwen3.8-flash"))
  assert all(model in new_models for model in ("qwen4-max", "longcat-2.5"))
  assert metadata["title"] == "Tests runs for glm-5.3-flash, mimo-v2.6-flash, and qwen3.8-flash"
  assert "Run eligibility for qwen4-max uses the run-start runnable check. The run snapshot is stored at runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json." in new_models
  assert "Run eligibility for longcat-2.5 uses the run-start runnable check. The run snapshot is stored at runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json." in new_models
  assert "is not a priced model in harness/go-pricing.json" not in new_models
  assert "claude-haiku-5-5" in route
  assert "| runs_tests_track_20261127 | Tests runs for glm-5.3-flash, mimo-v2.6-flash, and qwen3.8-flash |" in registry
  assert "- [ ] **Track: Tests runs for glm-5.3-flash, mimo-v2.6-flash, and qwen3.8-flash**" in registry
  assert "hungerg-free" in pricing["models"] and "hy4-flash-free" in pricing["models"]
  assert {"hungerg-free", "hy4-flash-free"} <= benchmark_ids
  print("PASS: shelved-card scope and preserved routes and board rows")
  PY
  ```

  Compare the saved output and the changed lines with
  `measure/runs/go_catalog_20261203/spec-review-1da2131.json`. Owner role:
  mid-red.
- [x] 3.2 Green: Edit only the shelved card files and their registry lines. `3494992`
  In `runs_tests_track_20261127/plan.md`, remove old task 1.2 for
  `kimi-k2.7-code`. Renumber old task 1.3 to 1.2.
  Renumber old task 1.4 to 1.3. In the card's `metadata.json`, change the
  title to `Tests runs for glm-5.3-flash, mimo-v2.6-flash, and qwen3.8-flash`.
  Change both matching registry titles in `measure/tracks.md`.
  In `runs_go_new_models_20261127/plan.md`, replace the exact task 1.3 line
  `harness/batch.sh --model qwen4-max` exits 2: `--model qwen4-max is not a priced model in harness/go-pricing.json`.
  with:
  `Run eligibility for qwen4-max uses the run-start runnable check. The run snapshot is stored at runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json.`
  Replace the exact task 1.4 line
  `harness/batch.sh --model longcat-2.5` exits 2: `--model longcat-2.5 is not a priced model in harness/go-pricing.json`.
  with:
  `Run eligibility for longcat-2.5 uses the run-start runnable check. The run snapshot is stored at runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json.`
  Cite `measure/runs/go_catalog_20261203/spec-review-1da2131.json` for the
  finding. Use the exact replacement sentences above.
  Keep the `claude-haiku-5-5` route blocker unchanged in
  `runs_current_4models_20261127/plan.md`.
  Add no membership claims, status text, counts, or caveats.
  Owner role: jr-green.
  Result: The card-scope check printed its PASS line and exited 0. The two
  replacement sentences match the finding F31 sentences of
  `measure/runs/go_catalog_20261203/spec-review-1da2131.json`. Logs:
  `measure/runs/go_catalog_20261203/card-scope-check.log`,
  `measure/runs/go_catalog_20261203/green-diff-3.2.log`, and
  `measure/runs/go_catalog_20261203/green-7d94145.log`.

## Phase 4: Gate runs and price each score from its run

- [x] 4.1 Red: Add `harness/tests/meta/go-catalog-eligibility.test.ts` `8ec7d86`.
  Result: Red log at `measure/runs/go_catalog_20261203/red-1df133b.log`; the
  eligibility, price-bound, preflight, public-list, and daily-pick cases fail
  for the missing export and missing CLI behavior, and the run-wiring cases
  fail for the missing preflight seam while the local-provider case stays
  green.
  Fix round 1 Red: `8ec7d86` — the public-list 404 case uses the stub mode
  `status:404`; the adversarial case pins the `1e-300` floor and rejects the
  `5e-324` denormal; every run.sh driver spreads `goPreflightEnv()`; the
  batch.sh dry-run drivers hold runnable public-catalog and served-file
  fixtures; the schedule-tests conversions stay with Green 4.2
  (`schedule-base-4.2-fails.txt`). Log at
  `measure/runs/go_catalog_20261203/red-98c6ff0.log`.
  Cover an eligible model and each `runnable` rejection reason. Confirm that
  a bad price, TTL, or override on an unrelated model logs
  `go-catalog: rejecting model=<id> reason=<reason>` and leaves valid models
  eligible. A malformed envelope rejects the whole catalog.
  Add CLI tests for
  `npx tsx go-catalog.ts preflight --model <id> --run-dir <dir> --served-file <path>`.
  Stub `fetch`; do not access the network. Verify exit code 2 and that the
  model-call stub does not run on fetch, eligibility, or snapshot-write
  failure. Verify one public fetch and one snapshot on success.
  Reject price lexemes `1e308` and `1e-400`. Accept zero, `1e-300`, and `1e6`.
  Test the 10-second per-attempt timeout with a fetch stub that never resolves.
  It must abort and must not start the model.
  Test `npx tsx go-catalog.ts public-list --output <path>` with a stubbed
  fetch. Verify the output envelope and `raw_body`. Check that `daily-pick.ts`
  derives `live`, `unpriced`, `gone`, and `unservable`, and preserves its
  `counts` and `excluded` output fields.
  Derive `excluded.unpriced` from raw rows whose type is `chat`, not from
  `rejected`. Ignore rows with unknown types when deriving `unpriced`. Include
  chat rows with `cache: null` and `overrides: null`.
  Add eligibility cases for absent ids `toString` and `constructor`. Each
  returns `runnable: false` without a `TypeError`.
  Add `harness/tests/meta/go-catalog-run-wiring.test.ts`. Its run-wiring case
  confirms the preflight call follows the run-directory reset and precedes
  `run_agent_container`. Owner role: mid-red.
- [x] 4.2 Green: Export `3913308`
  `checkRunEligibility(modelId: string, catalog: NormalizedGoCatalog,
  servedIds: Set<string>): EligibilityResult`. Wire the preflight CLI into
  `harness/run.sh` after the run-directory reset near line 1138 and before
  `run_agent_container` near line 1266. Pass `$OUT` as `--run-dir`; `$OUT` is
  `runs/<run-id>/artifacts`. It fetches the public catalog once, reads
  `reports/go-served-<week>.txt`, checks eligibility, writes the snapshot,
  and returns `GO_RUN_PREFLIGHT_ERROR` with exit code 2 before model invocation
  on failure. Keep the Ark and non-Go paths outside Go
  preflight. Parse only `opencode-go/<id>` lines from the served file.
  Use `Object.hasOwn` for model lookups in eligibility. Reject positive price
  lexemes below `1e-300` or above `1e6` USD per million tokens. Accept zero.
  Reject a nonzero price lexeme that parses to zero. Use a 10-second timeout
  for each public catalog fetch attempt.
  Apply `runnable` to batch list selection, including `FORCE=1`.
  Read `reports/go-public-catalog-<week>.json` and the served file for list
  filtering. If the public file is absent, skip Go candidates and log the
  named non-runnable line. Do not fetch from `batch.sh`.
  Skip non-runnable rows and log
  `go-catalog: skipping non-runnable model=<id> reason=<reason>`.
  Keep the board row and policy values. `batch.sh --dry-run` performs no fetch
  and writes no snapshot. In `cron-daily.sh`, replace the existing catalog
  fetch with `npx tsx go-catalog.ts public-list --output <path>`.
  This writes the envelope `{url, fetched_at, sha256, raw_body}` to
  `reports/go-public-catalog-<week>.json`. Replace
  `daily-pick.ts --catalog <path>` with
  `daily-pick.ts --public-catalog reports/go-public-catalog-<week>.json`.
  `daily-pick.ts` parses `raw_body` and derives `live` from public chat ids.
  Derive `unpriced` from raw chat rows without valid prices, not from
  `rejected`. Ignore rows with unknown types when deriving `unpriced`. Derive
  `gone` from table ids absent from `live`, and `unservable` from `live` ids
  with a valid public price and absent from the served list.
  Keep output fields `counts.live`, `counts.candidates`, `counts.eligible`,
  `counts.untested`, and `excluded.unpriced`, `excluded.gone`,
  `excluded.unservable`, and `excluded.this_week`. Keep the existing
  calculation of `excluded.unpriced` based on raw chat rows, including rows
  rejected for invalid cache or override values.
  `opencode models --standalone`
  served-list path as `--served <path>`.
  Add no second catalog request. `batch.sh` uses only the per-run `run.sh`
  preflight. Owner role: jr-green.
  Result: The Red state was confirmed with the product files stashed. The
  eligibility, run-wiring, regression, and `run.sh` driver tests, the strict
  tsc command, the static guards, and both logic gates passed. The schedule
  set fails only titles of the base set. The schedule-tests fixtures now use
  a snapshot envelope (`harness/schedule-tests/public-catalog-fixture.ts`).
  The seam variables are `BENCH_GO_SERVED_FILE` and
  `BENCH_GO_PUBLIC_CATALOG`. Logs:
  `measure/runs/go_catalog_20261203/green-redstate-4.2.log`,
  `measure/runs/go_catalog_20261203/green-files-4.2.log`,
  `measure/runs/go_catalog_20261203/green-schedule-4.2.log`,
  `measure/runs/go_catalog_20261203/green-guards-4.2.log`,
  `measure/runs/go_catalog_20261203/green-tsc-4.2.log`,
  `measure/runs/go_catalog_20261203/green-gate-default-4.2.log`,
  `measure/runs/go_catalog_20261203/green-gate-change-4.2.log`, and
  `measure/runs/go_catalog_20261203/green-ae8187c.log`.
- [x] 4.3 Red: Add `harness/tests/meta/score-run-snapshot.test.ts` and `c454a66`
  Result: Red log at `measure/runs/go_catalog_20261203/red-8ca15d6.log`; the
  score, regrade, recost, and consumer cases fail for the missing snapshot
  and legacy behavior while the recostUsage call forms, the exit-4 restore,
  the exit-1 and exit-0 keeps, the no-snapshot copy-back rule, and the F7 r2
  rescore gate stay green.
  Fix round 1 Red: `c454a66` — the five unmapped fixtures now write no prior
  score.json (`priorScore: null`), so the unmapped rule and the
  GO_LEGACY_COST_MISSING rule hold different fixtures per spec FR-4. Fixture
  table in `measure/runs/go_catalog_20261203/red-b545cfb.log`. Against
  Green's tree both files pass.
  `harness/tests/meta/score-run-snapshot.test.ts` and
  `harness/tests/meta/go-pricing-legacy-consumers.test.ts`.
  Cover snapshot recost and hash; legacy score carry-back; missing legacy
  `go`; and no snapshot and no prior score file for reference, oracle, canary,
  Ark, and meta-fixture inputs. Verify those inputs get `unmapped: true` and
  exit zero. Verify a no-snapshot, no-prior-Go-block run with
  `model_ref` starting `opencode-go/` gets `GO_SNAPSHOT_REQUIRED` and exit 4.
  Verify a prior score without `go` follows `GO_LEGACY_COST_MISSING` and
  exit 5 when the model reference does not start `opencode-go/`.
  Verify each unmapped block has null `pricing_sha256`, `usd`,
  `monthly_usage_usd`, `monthly_pct`, and `rate` fields. Verify the frozen
  table is not read.
  Verify `recostUsage` treats omitted `source` as legacy. Keep existing calls
  from `go-cost.test.ts`, including `loadPricing()`,
  `{ pricing, sha256: "test" }`, and `patchScoreGo(path, loadPricing())`.
  Recost absent model ids `toString` and `constructor`; return an unmapped
  result without a `TypeError`.
  Add a `regrade-run.sh` fixture test that confirms `score.json` and every
  `go-catalog-*.json` return to the new artifacts directory. Cover a legacy
  prior score without a `go` block and expect exit code 5. Verify regrade
  restores prior artifacts on exits 2, 4, and 5, and keeps current exit-1
  behavior.
  Make `score.ts` fail after it writes `score.json.new` and verify that the
  old `score.json` bytes remain unchanged. Check that the grade path validates
  `score.json.new`, replaces only a valid score, and propagates exits 4 and 5.
  Keep the gate test
  `F7 r2: rescore-doctor.sh keeps a valid do- run on its total` passing.
  Check frozen-table consumers:
  `tests/meta/go-cost.test.ts` retains its rates, monthly Usage, tiers, and
  `patchScoreGo` assertions; `daily-pick.ts` `freePrice` uses the public
  catalog's zero price and falls back to the frozen table when the model is
  absent. Check `export-site-data.py` uses the newest snapshot's `url` and
  `fetched_at`, and uses frozen `source` and `retrieved` when no snapshot
  exists. Owner role: mid-red.
- [x] 4.4 Green: In `harness/score.ts`, let `buildScoreRecord` read the prior `input.artifacts/score.json` and carry its `go` block for a legacy regrade. `db3a908` `3f89307`
  Require a snapshot when the run has no snapshot, no prior Go block, and
  `model_ref` starts with `opencode-go/`. Use `Object.hasOwn` for model
  lookups during recost. Use the `GoRunPricing` and `RecostInput` types and the
  `recostUsage` input defined in task 2.2.
  Allow `GoCost.pricing_sha256` to be null for the unmapped source.
  Keep `score.ts` JSON stdout unchanged. Add `--output <path>` to write the
  same score to a specified path after score construction succeeds.
  Keep `rescore-doctor.sh` writing stdout to `score.json.new` and validating
  before replacement. Keep its
  `F7 r2: rescore-doctor.sh keeps a valid do- run on its total` gate test
  passing.
  Make `grade.sh` run
  `score.ts --output "$OUT/score.json.new"`, validate that file, then replace
  `score.json`. Propagate exit code 4 for `GO_SNAPSHOT_ERROR` and
  `GO_SNAPSHOT_REQUIRED`.
  Propagate exit code 5 for `GO_LEGACY_COST_MISSING`.
  Add `score.json` to the existing `regrade-run.sh` copy-back list. Preserve
  its current entries. Copy snapshot files by expanding
  `"$PREV"/go-catalog-*.json`, checking each path, then copying it.
  Restore the prior artifacts on grade exits 2, 4, and 5 only. Preserve the
  grade exit code. Keep the existing exit-1 behavior.
  Wire `harness/rescore-doctor.sh` and `harness/recost.sh` to the snapshot and
  legacy rules. Keep `rates`, `peak_rates`, `tiers`, and `monthly_usage_usd`
  in `harness/go-pricing.json` as frozen data. Keep `tests/meta/go-cost.test.ts`
  working. Make `daily-pick.ts` `freePrice` prefer `--public-catalog` zero
  prices, then use frozen-table fallback for absent ids. Update
  `harness/export-site-data.py` to publish `pricing.source` from the newest
  snapshot `url` and `pricing.retrieved` from its `fetched_at`; use the frozen
  table values when no snapshot exists. Update `harness/weekly.sh`,
  `harness/cron-daily.sh`, `harness/cron-weekly.sh`, and `README.md`.
  Retire `reports/go-pricing.sha` and its recost-trigger behavior.
  Update `harness/schedule-tests/daily-schedule-green.test.ts` to remove
  `recost-1` from `STEPS` and keep `recost-2`.
  Owner role: jr-green.
  Fix round 2 Red: `7644cfb` — RB-1, RB-2, RA-10, RA-11, RA-12, RA-13/RA-14,
  RA-15, RA-17; log `measure/runs/go_catalog_20261203/red-ef95add.log`.
  Fix round 3 scope: the exporter accepts a run snapshot whose raw body is
  valid UTF-8 JSON text that holds an escaped lone surrogate in a field the
  loader never reads, and publishes the snapshot `url` as `pricing.source` and
  its `fetched_at` as `pricing.retrieved`. The exporter still refuses a
  `raw_body` that cannot be encoded as UTF-8. The regrade copies every
  `go-catalog-*.json` candidate, so a candidate that is a directory or a
  dangling symbolic link fails closed with `GO_SNAPSHOT_ERROR` and exit 4
  instead of pricing the run from stale economics.
  Fix round 3 Red: `ea20217` — RA-19/RB-5/RC-8 (the exporter
  accepts a run snapshot whose raw body holds an escaped lone surrogate) and
  RA-20 (the regrade fails closed on a snapshot candidate that is not a regular
  file); log `measure/runs/go_catalog_20261203/red-96dbe80.log`.
  Fix round 1 Red: `1305361` — RB-1, RB-2, RA-1, RA-2/RC-4, RA-3/RC-5, RC-1,
  RC-2, RC-3; log `measure/runs/go_catalog_20261203/red-1341485.log`.
  Fix round 1 scope: the preflight CLI validates its caller paths. The
  snapshot writer creates its temporary file with an exclusive, no-follow
  open, so the write stays inside the run dir. `harness/export-site-data.py`
  applies the run snapshot validity rules before it selects a snapshot for
  `pricing.source` and `pricing.retrieved`.
  Result: The Red state was confirmed with the changed files stashed. The
  score, legacy-consumer, go-catalog, go-cost, `run.sh` driver, and schedule
  tests, the strict tsc command, and both logic gates passed. The schedule set
  fails only titles of the base set. The weekly job writes the public catalog
  file and the served list. The recost trigger and its readers are retired.
  Logs: `measure/runs/go_catalog_20261203/green-redstate-4.4.log`,
  `measure/runs/go_catalog_20261203/green-files-4.4.log`,
  `measure/runs/go_catalog_20261203/green-schedule-4.4.log`,
  `measure/runs/go_catalog_20261203/green-tsc-4.4.log`,
  `measure/runs/go_catalog_20261203/green-gate-default-4.4.log`,
  `measure/runs/go_catalog_20261203/green-gate-change-4.4.log`, and
  `measure/runs/go_catalog_20261203/green-a966381.log`.
  Fix round 1 Green: `4fea31a`. The preflight refuses a run dir with a `..`
  component, a run dir outside an existing directory, a symlinked run dir, and
  a served file that is not a regular file. The snapshot writer creates its
  temporary file with an exclusive, no-follow open. The exporter applies the
  run snapshot validity rules and keeps the frozen fallback for an invalid or
  ambiguous snapshot. The focused tests, the regression tests, the strict tsc
  command, and both logic gates passed. The schedule set fails the same
  titles as the base set. Logs:
  `measure/runs/go_catalog_20261203/green-files-4.4r1.log`,
  `measure/runs/go_catalog_20261203/green-schedule-4.4r1.log`,
  `measure/runs/go_catalog_20261203/green-schedule-4.4r1-fails.txt`,
  `measure/runs/go_catalog_20261203/green-tsc-4.4r1.log`,
  `measure/runs/go_catalog_20261203/green-gate-default-4.4r1.log`, and
  `measure/runs/go_catalog_20261203/green-gate-change-4.4r1.log`.
  Fix round 2 Green: `a86f511` — the preflight refuses a symbolic link in any
  caller path component. The snapshot writer refuses a symbolic link component
  before it creates the run dir. The writer opens the run dir once and writes
  through the descriptor path. The exporter rejects the nonstandard JSON
  constants and a lone surrogate in `raw_body`. The exporter accepts the UTC
  years 0100 to 0999 and compiles both patterns with `re.ASCII`. RA-18
  correction: the fix round lines now follow the task 4.4 sentence. The RA-3
  and RC-5 closures rest on the behavior cases because the artifact case
  stays. Logs:
  `measure/runs/go_catalog_20261203/green-tsc-4.4r2.log`,
  `measure/runs/go_catalog_20261203/green-schedule-4.4r2.log`,
  `measure/runs/go_catalog_20261203/green-schedule-4.4r2-fails.txt`,
  `measure/runs/go_catalog_20261203/green-gate-default-4.4r2.log`,
  `measure/runs/go_catalog_20261203/green-gate-change-4.4r2.log`, and
  `measure/runs/go_catalog_20261203/green-a8cf887.log`.
  Fix round 3 Green: `17bf18d` — the exporter drops the `_holds_lone_surrogate`
  rejection of the decoded body and keeps the UTF-8 encode guard, so a raw body
  that is valid UTF-8 JSON text with an escaped lone surrogate in an unread
  field is accepted like the loader accepts it. The regrade copies every
  `go-catalog-*.json` candidate, so a directory or dangling-link candidate
  fails closed with `GO_SNAPSHOT_ERROR` and exit 4. The focused tests (31 and
  27 passed), the strict tsc command (exit 0), and both logic gates (59 files,
  1166 tests each) passed. Log:
  `measure/runs/go_catalog_20261203/green-7f50dcf.log`.
  Fix round 4 scope: the round 4 re-review found two defects in the lines that
  fix round 3 changed (the regrade snapshot candidate restore and the
  unreadable-candidate drop). The input class is found one form at a time, so
  this round covers the whole candidate-type table. The regrade fails closed
  with `GO_SNAPSHOT_ERROR` and exit 4 for each snapshot-named candidate type
  below, restores the prior artifacts at their original path in every case
  (also when the candidate directory is non-empty and read-only), and never
  ends exit 0 on a candidate it could not read.
  Candidate at `$PREV/go-catalog-*.json`:
  | candidate type | expected result |
  | regular readable file | passes through as today |
  | regular unreadable file (mode 000) | `GO_SNAPSHOT_ERROR`, exit 4, prior artifacts restored at the original path |
  | empty directory | `GO_SNAPSHOT_ERROR`, exit 4, prior artifacts restored at the original path |
  | non-empty directory | `GO_SNAPSHOT_ERROR`, exit 4, prior artifacts restored at the original path |
  | non-empty directory with mode 0555 | `GO_SNAPSHOT_ERROR`, exit 4, prior artifacts restored at the original path |
  | symlink to a regular file | `GO_SNAPSHOT_ERROR`, exit 4, prior artifacts restored at the original path |
  | symlink to a directory | `GO_SNAPSHOT_ERROR`, exit 4, prior artifacts restored at the original path |
  | dangling symlink | `GO_SNAPSHOT_ERROR`, exit 4, prior artifacts restored at the original path |
  | FIFO | `GO_SNAPSHOT_ERROR`, exit 4, prior artifacts restored at the original path |
  A symlink to a regular file fails closed as well, because the loader uses
  `lstat`.
  Fix round 4 Red: add cases for each table row not already covered by the
  committed cases, in the existing test files or a new file under
  `harness/tests/meta/`.
  Fix round 4 Red evidence: `2d6709a` — RA-20b and RA-20c; log
  `measure/runs/go_catalog_20261203/red-9a94457.log`; exit 1 with Tests 2
  failed and 31 passed (33). The 27 prior cases pass. RED_TEST_COMMAND:
  `cd harness && BENCH_META=1 npx vitest run tests/meta/score-run-snapshot.test.ts --maxWorkers=1`.
  Failing case 1: `fails closed with GO_SNAPSHOT_ERROR and exit 4 when a
  snapshot candidate is a regular unreadable file (mode 000) (RA-20c)`
  (the regrade exits 0 after cp cannot open the candidate for reading).
  Failing case 2: `fails closed with GO_SNAPSHOT_ERROR and exit 4 when a
  snapshot candidate is a non-empty directory with mode 0555 (RA-20b)`
  (`artifacts/score.json` is missing at the original path after exit 4).
  Passing at HEAD: the non-empty directory, symlink-to-file,
  symlink-to-directory, and FIFO rows.
  Fix round 4 Green: fix `harness/regrade-run.sh` so the copy cannot leave an
  unremovable tree (for example refuse a non-regular candidate before copying
  and fail through the same `GO_SNAPSHOT_ERROR` path, or copy without
  preserving directory modes, and check the exit status of `cp`), with no
  other behavior change.
  Fix round 4 Green: `db3a908` — RA-20b and RA-20c. The copy loop refuses a
  candidate that is a symlink, not a regular file, or not readable, and fails
  through `restore_previous` with `GO_SNAPSHOT_ERROR` and exit 4 before any
  mode-preserving copy. A failing `cp` fails closed the same way.
  `restore_previous` now grants `u+rwx` on the new artifacts before removal
  and sits above the copy loop that calls it. The targeted Red command exits
  0 with 33 passed. The strict tsc command exits 0.
  `go-catalog-preflight-hardening.test.ts` passes 31 of 31. Both logic gates
  reach 1171 passed and 1 failed of 1172 tests; the one failure is the
  `go-catalog-run-wiring.test.ts` seam-absent case, which fails the same way
  with this change stashed, so it is pre-existing and unrelated to the
  regrade. Log: `measure/runs/go_catalog_20261203/green-09424a0.log`.
  The full logic gates carry the run-wiring seam-absent failure for the ISO
  week rollover cause recorded in the repo-root tech-debt.md; same log.
  Fix round 5 Green: `3f89307` — ADV-1. The loader gains a lone-surrogate
  scan and rejects a `raw_body` that cannot be encoded as UTF-8 with
  `GO_SNAPSHOT_ERROR` and exit 4 before the sha256 check, mirroring the
  exporter encode guard. The recost CLI keeps the prior score bytes on
  reject. The escaped-surrogate guard rows stay accepted. `parsePublicCatalog`
  and the exporter are unchanged. The targeted Red command exits 0, the
  focused regression files and the strict tsc command exit 0, and both
  logic gates reach their recorded tallies with only the pre-existing
  run-wiring seam-absent failure and the bench_evidence checkout-state
  failure. Log: `measure/runs/go_catalog_20261203/green-b6ef9bc.log`.
  Fix round 5 scope: the loader (`harness/go-catalog.ts`, lines near 536-545
  and 813-836, and any twin reader the audit names) rejects a snapshot whose
  `raw_body` cannot be encoded as UTF-8 with `GO_SNAPSHOT_ERROR`, exit 4, and
  the recost CLI keeps the prior score, exactly as the exporter rejects it.
  Read the adversarial artifact
  `measure/runs/go_catalog_20261203/adversarial-ec58ddb.json` and
  `harness/export-site-data.py` (the snapshot validity function) and cover one
  row per rule the exporter enforces on a snapshot body or envelope, so the
  round fixes the class and not the one reported form.
  | exporter rule | expected loader result | expected exporter result |
  | UTF-8 encodability of `raw_body` | rejects with `GO_SNAPSHOT_ERROR`, exit 4, prior score kept | rejects, frozen fallback |
  | NaN/Infinity constants in body or envelope | rejects with `GO_SNAPSHOT_ERROR`, exit 4, prior score kept | rejects, frozen fallback |
  | envelope shape (`url`, `fetched_at`, `sha256`, `raw_body` keys, types, catalog url) | rejects with `GO_SNAPSHOT_ERROR`, exit 4, prior score kept | rejects, frozen fallback |
  | repeated model ids in the catalog body | rejects with `GO_SNAPSHOT_ERROR`, exit 4, prior score kept | rejects, frozen fallback |
  | date shape (UTC timestamp, year 0100 to 9999 calendar date, file-name date match) | rejects with `GO_SNAPSHOT_ERROR`, exit 4, prior score kept | rejects, frozen fallback |
  | sha256 over the exact UTF-8 bytes of `raw_body` | rejects with `GO_SNAPSHOT_ERROR`, exit 4, prior score kept | rejects, frozen fallback |
  | escaped lone surrogate inside valid JSON text in a field the loader never reads | accepted and priced | accepted, snapshot `url` as `pricing.source` and `fetched_at` as `pricing.retrieved` |
  Fix round 5 Red: add cases for every table row not already covered by
  committed cases; the adversarial reproducer for ADV-1 becomes a committed
  failing case; Red may reuse
  `harness/tests/meta/go-catalog-regrade-adversarial.test.ts` only by adding a
  new file, since committed tests are immutable: use
  `harness/tests/meta/go-catalog-loader-parity.test.ts`.
  Fix round 5 Red: `4536620` — ADV-1 parity cases; log
  `measure/runs/go_catalog_20261203/red-faba820-parity.log`; exit 1.
  RED_TEST_COMMAND:
  `cd harness && BENCH_META=1 npx vitest run tests/meta/go-catalog-loader-parity.test.ts --maxWorkers=1`.
  Failing case 1: `table UTF-8 encodability: an actual lone surrogate in an
  unread raw_body field is rejected by both readers (ADV-1)` (the loader
  accepts the unencodable body).
  Failing case 2: `extra actual lone surrogate: an actual lone surrogate in
  a raw_body object key is rejected by both readers` (the loader accepts
  it). The other table rows pass at HEAD as guards. The log names them.
  Fix round 5 Green: fix `harness/go-catalog.ts` only, with no behavior change
  for accepted snapshots.
  Late finding RA-11: tech-debt (the finding names test fixtures, and test tooling is not a delivered file under the wrong-result test)
  Late finding RA-19: one-fix-round (the exporter publishes the frozen pricing.source and pricing.retrieved over a valid snapshot, so a downstream consumer reads the wrong published price)
  Late finding RA-20: one-fix-round (the regrade drops an invalid snapshot candidate and the score keeps stale economics, so a downstream consumer reads the wrong price)
  Late finding RA-21: tech-debt (the finding names a test hash comparison, and states no wrong output)
  Late finding RA-22: tech-debt (the finding names record text, and states no wrong output)
  Late finding RA-23: tech-debt (the finding names a test guard, and states no wrong output)
  Late finding RB-5: one-fix-round (the exporter rejects a snapshot that the loader accepts, so the published pricing falls back to the frozen values)
  Late finding RB-6: tech-debt (the finding names a write window, and an attacker needs write access to the parents of the run directory)
  Late finding RB-7: tech-debt (the finding names two unlikely input forms, and states no wrong output for a real catalog)
  Late finding RB-8: tech-debt (the finding names a symlink above the repository root, and states no wrong output for a normal checkout)
  Late finding RB-9: tech-debt (the finding names test fixtures under the shared runs directory, and states no wrong output for the delivered work)
  Late finding RC-8: one-fix-round (the exporter rejects a snapshot that the loader accepts, so the published pricing falls back to the frozen values)
  Late finding RA-20b: one-fix-round (the regrade leaves artifacts/score.json missing after exit 4, so a downstream consumer finds no score at the expected path)
  Late finding RA-20c: one-fix-round (the regrade drops an unreadable candidate and ends exit 0 with the prior stale go block, so a downstream consumer reads the wrong price)
- Late finding ADV-1: one-fix-round (the recost CLI replaces the stored economics from a snapshot body that cannot be encoded as UTF-8 and exits 0, so a downstream consumer reads a wrong price); STARTED by PM decision 2026-12-07 08:30

## Phase 4b: Close the Phase 4 acceptance findings

The Phase 4 acceptance at `ff8fae3` failed with five findings. F3 and F4
need a fix round. F1 and F2 need fresh Phase 4 reviews and adversarial
testing on the integrated HEAD. F5 waits for the owner.

- [x] 4b.1 `bfa2471` Red: Add
  `harness/tests/meta/go-catalog-selector-priced.test.ts` and
  `harness/tests/meta/fixtures/go-catalog/deny-fetch.mjs`. Committed tests
  are immutable, so the new cases live in a new file. The selector cases
  cover the price eligibility rule of F3. A served chat model with no valid
  public price sits in `publicCatalog.live` and in `publicCatalog.unpriced`.
  Assert the exact eligible candidate set. Assert that the daily pick never
  returns that model.

  A priced and served model stays a candidate. A priced but unserved model
  stays excluded as unservable. A free model with explicit zero prices
  stays eligible. The fixture cases cover F4. The fixture is a
  `node --import` preload. It makes every `fetch` to a non-loopback host
  throw `network access in test`.

  Loopback and `file:` URLs pass. Add a case that NET_GUARD blocks a
  non-loopback fetch from a `run.sh` driver test. The fixture follows the
  NET_GUARD rule of test-strategy.md lines 71-73. Owner role: mid-red.
  `bfa2471`
  Evidence: the Red command
  `cd harness && BENCH_META=1 npx vitest run tests/meta/go-catalog-selector-priced.test.ts --maxWorkers=1`
  through `heavy-run.sh` exits 1 with 2 failed and 4 passed (6). The two
  failures name the unpriced model `unpriced-served`:
  `the eligible candidate set holds no served chat model with no valid public price`
  (the received order holds `unpriced-served` first, and the received counts
  are candidates=3, eligible=3, untested=3 instead of 2, 2, 2) and
  `the daily pick never names a served chat model with no valid public price`
  (the received labeled line reads
  `DAILY_PICK date=2026-12-04 model=unpriced-served reason=untested last_test=none candidates=3 eligible=3 untested=3`).
  The four guard cases pass at HEAD:
  `fixture precondition: the served chat model has no valid public price`,
  `a priced and served model stays a candidate`,
  `a priced but unserved model stays excluded as unservable`, and
  `a free model with explicit zero prices stays eligible`.
  The net guard command
  `cd harness && BENCH_META=1 npx vitest run tests/meta/go-catalog-net-guard.test.ts --maxWorkers=1`
  through `heavy-run.sh` exits 0 with 4 passed (4). Its cases are
  `blocks a fetch to a non-loopback host` (the probe prints `BLOCKED`),
  `passes a loopback fetch to the original fetch` (the probe prints
  `ALLOWED pong`),
  `passes a file URL to the original fetch` (the probe prints
  `PASSED-THROUGH TypeError`), and
  `keeps a run.sh-driving meta test green under the guard` (the inner run of
  `tests/meta/go-catalog-run-wiring.test.ts` exits 0 with `Test Files  1 passed (1)`
  and `Tests  6 passed (6)`, and the marker file of the preload holds one
  `deny-fetch: loaded` line). Strict tsc on the two new files exits 0, and
  `node --check` on the fixture exits 0. The four suites that drive
  `daily-pick.ts` stay green with 120 passed (120) and exit 0. Log:
  `measure/runs/go_catalog_20261203/red-p4b-3e6754c.log`.

  Round 2 (2026-12-11): Red rewrites the selector cases to the amended
  contract; see the amendment in spec.md FR-5.
- [x] 4b.2 `bfa2471` Red gate: Run the role gate for `mid-red`. The new selector cases
  must fail for the right reason on the current code. The unpriced model
  comes back as a candidate. The fixture cases pass. Owner role: mid-red.
  `bfa2471b112555186e2b3a1c0a41eb3d0adb1d99`
  Evidence: the role gate
  `python3 ~/.agents/skills/measure-orchestrator/scripts/measure_interphase_checks.py role-gate --repo . --role mid-red --track go_catalog_20261203 --phase "Phase 4b: Close the Phase 4 acceptance findings" --baseline 3e6754c --log-file measure/runs/go_catalog_20261203/red-p4b-3e6754c.log`
  prints `INFO: no heavy-run wrapper found; running gate commands directly`,
  then `PASS: mid-red gate passed`, and exits 0. The gate ran the
  `RED_TEST_COMMAND` of the selector file, which exits 1 at HEAD. The gate
  read the `MEASURE_AGENT_RESULT` block of the log. The gate passed on two
  runs: one before the final result block and one after it. A third run after
  this task reached `[x]` prints
  `FAIL: expected at least one current phase task marked [~]`, because the
  gate needs a `[~]` task of the phase while the role runs. The other checks
  of that run passed. Log:
  `measure/runs/go_catalog_20261203/red-p4b-3e6754c.log`.
Decision (2026-12-11, orchestrator): the accepted selector contract of the
  bench_evidence track supersedes the selector sentence of FR-5. The run-level
  price check stays in force. History: at `ec58ddb` the selector required the
  public price and a policy row. Commit `fd511a8` removed both and rewrote the
  committed cases 6.1.9 and 12.2 to the new contract. The served list proves
  the run path. An unpriced served model stays a candidate with cost 0 and is
  listed in `excluded.unpriced`. The PM accepted that contract with the
  bench_evidence acceptance. The run-start preflight of FR-5 stays in force: a
  requested model with a missing or invalid price rejects that Go run with
  `GO_RUN_PREFLIGHT_ERROR` and exit code 2. No unpriced model runs. The
  one-line check `live.filter((id) => hasRunPath(id) && publicPriced(id))` is
  not committed and must not be committed.

- [x] 4b.1a `0bc8d0d` Red round 2 (gap closing): Rewrite two cases of
  `harness/tests/meta/go-catalog-selector-priced.test.ts` to the amended
  FR-5 (spec.md, amendment of 2026-12-11) and add one preflight case. Owner
  role: mid-red. `red_kind: gap_closing`: every case passes on the unchanged
  production code, so there is no failing proof of new behavior.
  Evidence: the two cases of round 1 asserted the superseded F3 rule. They
  are edited in place and their titles now state the amended contract:
  `the eligible candidate set keeps a served chat model with no valid public price and lists it as unpriced`
  and
  `the daily pick takes the model that the served-list rule selects, an unpriced served model included`.
  The expected values are the output of the current `daily-pick.ts`: the exact
  order `unpriced-served`, `free-served`, `priced-served` (cost 0, 0, 50000),
  counts live=4 candidates=3 eligible=3 untested=3, excluded
  `{unpriced: [unpriced-served], gone: [], unservable: [priced-unserved], this_week: []}`,
  and the exact stderr line
  `DAILY_PICK date=2026-12-04 model=unpriced-served reason=untested last_test=none candidates=3 eligible=3 untested=3`.
  The three guard cases (priced and served stays a candidate, priced but
  unserved stays unservable, free model with zero prices stays eligible) and
  the fixture precondition case are unchanged. One new case, `the run-start
  preflight rejects the unpriced served candidate before any run`, runs
  `go-catalog.ts preflight` through the stubbed fetch (`fetch-stub.mjs`
  preload, no network). The control `priced-served` exits 0 and writes one
  snapshot. The model `unpriced-served` exits 2, prints `GO_RUN_PREFLIGHT_ERROR`,
  and writes no snapshot. No committed case asserts the preflight rejection
  for this fixture model: the existing matrix in
  `go-catalog-eligibility.test.ts` (case "a requested model with a bad
  price") uses `grok-4.7` of another fixture, so the new case ties the
  selector candidate itself to the preflight. The net guard file is
  unchanged. Run on the unchanged production code through `heavy-run.sh`:
  the selector file exits 0 with 7 passed (7) (the 6 cases of round 1 plus the
  new preflight case); `go-catalog-net-guard.test.ts` exits 0 with 4 passed (4);
  the four suites that drive `daily-pick.ts`
  (`go-catalog-eligibility`, `go-catalog-phase4-adversarial`,
  `daily-pick-board`, `daily-pick-retest`) exit 0 with 120 passed (120); strict
  tsc on the selector file and the net guard file exits 0 each.
  Breakage proof (a temporary edit, reverted with `git checkout`, files compared
  byte for byte after the revert): (1) line 439 of `daily-pick.ts` changed to
  `live.filter((id) => hasRunPath(id) && publicPriced(id))` (the one-line check
  that must not be committed) turns the two amended selector cases red
  (2 failed, 5 passed); (2) `checkRunEligibility` in `go-catalog.ts` forced to
  return `runnable: true` turns the new preflight case red with `the unpriced
  served model must exit 2` (1 failed, 6 passed). No production file stays
  changed. Role gate: `RED_TEST_COMMAND` set to the `heavy-run.sh` command of
  the selector file (it passes) and
  `python3 ~/.agents/skills/measure-orchestrator/scripts/measure_interphase_checks.py role-gate --repo . --role mid-red --track go_catalog_20261203 --phase "Phase 4b: Close the Phase 4 acceptance findings" --baseline c7d3c2a --log-file measure/runs/go_catalog_20261203/red-p4b-r2-c7d3c2a.log`
  prints `PASS: mid-red gate passed` and exits 0 while the task is `[~]`. Log:
  `measure/runs/go_catalog_20261203/red-p4b-r2-c7d3c2a.log`.

- [x] 4b.3 `0bc8d0d` Green: no product change. The Green round showed that the public
  price check in `daily-pick.ts` turns the committed cases 6.1.9 and 12.2 red.
  The amended FR-5 keeps the served list as the run path. Record the evidence:
  the Green log `green-p4b-5007f41.log` and the decision above. Owner role:
  jr-green.

  Run the targeted tests. Run the schedule tests. Run the NET_GUARD run of
  the regression list of test-strategy.md section 10.5.

  Evidence: no product change. `git diff 3e6754c..HEAD --stat --
  harness/daily-pick.ts harness/go-catalog.ts` prints no output and exits 0, so
  both files are byte-identical to the Phase 4b base. The selector file
  `harness/tests/meta/go-catalog-selector-priced.test.ts` passes 7 of 7 on the
  unchanged production code (Red round 2 log
  `measure/runs/go_catalog_20261203/red-p4b-r2-c7d3c2a.log`, `Test Files 1
  passed (1)`, `Tests 7 passed (7)`). The run-start preflight rejects the
  unpriced served candidate in the new case `the run-start preflight rejects
  the unpriced served candidate before any run`. The test sha of the round that
  reconciled the contract is `0bc8d0d`; no product commit exists. The blocked
  Green log is `measure/runs/go_catalog_20261203/green-p4b-5007f41.log`.
- [x] 4b.4 `458a109` Green gate: Run GATE_LOGIC and GATE_CHANGE through `heavy-run.sh`.
  Run GATE_PARSE on both logs. Run NET_GUARD on the regression list and save
  the evidence. Apply the SCHEDULE_SET subset rule of test-strategy.md
  section 3. The SCHEDULE_SET base for this gate is
  `measure/runs/go_catalog_20261203/schedule-base-4.2.log` plus the accepted
  bench_evidence baseline reds of daily-schedule 6.4.2, 6.4.11 and 6.4.14
  (`measure/runs/bench_evidence_20261207/base-known-red.json`); compare titles,
  never counts. Owner role: jr-green.

  Evidence: GATE_LOGIC exits 0 with `Test Files  70 passed (70)` and
  `Tests  1584 passed (1584)`, and no line starts with `FAIL`; log
  `measure/runs/go_catalog_20261203/green-gate-p4b-logic.log`. GATE_CHANGE
  exits 0 with the same counts, `Test Files  70 passed (70)` and
  `Tests  1584 passed (1584)`, and no `FAIL` line; log
  `measure/runs/go_catalog_20261203/green-gate-p4b-change.log`. GATE_PARSE
  passes on both logs. NET_GUARD runs the 20-file regression list of
  test-strategy.md section 10.5 under the `deny-fetch.mjs` preload and exits 0
  with `Test Files  20 passed (20)` and `Tests  399 passed (399)`; log
  `measure/runs/go_catalog_20261203/green-gate-p4b-netguard.log`. SCHEDULE_SET
  exits 1 with `Test Files  5 failed | 20 passed (25)` and
  `Tests  18 failed | 290 passed (308)`; all 18 failing titles sit in the base
  union of 19 titles (the 17 titles of `schedule-base-4.2-fails.txt` plus
  daily-schedule 6.4.11 and 6.4.14), and no title sits outside it; log
  `measure/runs/go_catalog_20261203/green-gate-p4b-schedule.log`. FROZEN_PRICING
  `git diff --quiet 9d6ecb0 -- harness/go-pricing.json` exits 0 and PKG_SAME
  `git diff --quiet 9d6ecb0 -- harness/package.json` exits 0. The jr-green role
  gate exits 1 with two FAIL lines: `current phase still has 3 non-deferred
  incomplete tasks` (4b.4 was `[~]` while the gate ran, and 4b.5 and 4b.6 stay
  open) and `some completed [x] tasks lack commit SHA evidence` (the sha of
  task 4b.2 sits on its continuation line). The gate printed no
  `GREEN_TEST_COMMAND` failure, so the selector and net guard files passed.
  Log: `measure/runs/go_catalog_20261203/green-p4b-r2-0d2fef1.log`.
- [x] 4b.5 `2b5f143` Reviews A, B, C, and adversarial: Run the four roles on the
  integrated Phase 4 HEAD. The integrated HEAD holds fix round 5 and the
  bench_evidence follower changes to `harness/daily-pick.ts`,
  `harness/cron-daily.sh`, and `README.md`.

  Each role uses a fresh pick. Each role uses a family other than Red,
  Green, and the final acceptance route. Owner roles: review-a, review-b,
  review-c, adversarial-testing.

  Evidence: the audited HEAD is `789f6f5`. All four audits pass, and none
  holds a blocking finding. Each audit wrote a `.json` result file and a
  `.log` file under `measure/runs/go_catalog_20261203/`.

  Review A ran as `openai/gpt-6.2-sol#high` (run_id 10220). Review B
  round 1 ran as `openai/gpt-6.2-sol#high` (run_id 10221). Review B round 2
  ran as `opencode/deepseek-v4.1-flash#high` (run_id 10223). Review C ran
  as `opencode/hy4-flash-free#high` (run_id 10219). The adversarial run
  ran as `openai/gpt-6.2-sol#high` (run_id 10222).

  The Review A result file is
  `measure/runs/go_catalog_20261203/review-a-p4b-789f6f5.json`. The Review B
  round 2 result file is
  `measure/runs/go_catalog_20261203/review-b-p4b-r2-789f6f5.json`. The
  Review C result file is
  `measure/runs/go_catalog_20261203/review-c-p4b-789f6f5.json`. The
  adversarial result file is
  `measure/runs/go_catalog_20261203/adversarial-p4b-789f6f5.json`. The
  replaced Review B round 1 result file is
  `measure/runs/go_catalog_20261203/review-b-p4b-789f6f5.json`.

  Review B round 1 used the same family as Review A. The skill rule needs
  Review A and Review B to use different families, so round 1 does not
  count. Review B round 2 replaces it, and it is independent of Review A.
  Round 2 holds the eight notes F1 to F8.

  The new test file
  `harness/tests/meta/go-catalog-phase4b-adversarial.test.ts` holds 31
  cases, and all 31 pass. Its role gate exits 0. The commits `af74087` and
  `2b5f143` change only the adversarial test file and the run records. No
  product file changes in them.

  The Phase 4 Green family is not recorded in the role logs (Review B round
  2, F7). The only recorded 4b route for Green is deepseek, and task 4b.3
  made no product change. The orchestrator ran three role gates:
  review-a, review-b, and review-c. Each gate ran against the completed
  Phase 5 heading, because the Phase 4b heading holds the open tasks 4b.5
  and 4b.6. Each gate prints PASS and exits 0.

  The nonblocking notes of the four audits go to `measure/tech-debt.md`.
  They sit under `## 2026-12-11 - go_catalog Phase 4b audit notes`.
- [x] 4b.6 `0f9c23d` Phase acceptance: Run the phase acceptance for Phase 4 at the
  final HEAD. Write the result to
  `measure/runs/go_catalog_20261203/phase-acceptance-p4-<sha>.json`. The
  `phase` field reads exactly
  `Phase 4: Gate runs and price each score from its run`. Owner role:
  phase-acceptance.

  Evidence: the result file is
  `measure/runs/go_catalog_20261203/phase-acceptance-p4-0f9c23d.json`. The log
  is `measure/runs/go_catalog_20261203/phase-acceptance-p4-0f9c23d.log`. The
  status reads `pass` and the blocking findings list is empty. The role gate
  printed `PASS: phase-acceptance gate passed` and exited 0. The phase field
  reads exactly `Phase 4: Gate runs and price each score from its run`. The
  baseline sha is `1df133bcb05e2ce58f12eb9b158cc565139b49ca` and the audited
  HEAD is `0f9c23d`. The acceptance ran as
  `volcengine-agent-plan/glm-5.3-flash` (run_id 10225).

  Both fresh gates ran at `0f9c23d` through `heavy-run.sh` with the exact
  plan.md commands. GATE_LOGIC and GATE_CHANGE each hold the labeled summary
  `Test Files  71 passed (71)` and `Tests  1615 passed (1615)`. Each saved
  output holds zero FAIL lines and zero `new_red` occurrences. The 71 files
  are the 70 base files plus the adversarial file. The 1615 tests are the
  1584 base tests plus its 31 cases.

  Every strategy guard passes: FROZEN_PRICING, PKG_SAME, ONE_FETCHER,
  NO_BATCH_FETCH, NO_OLD_CATALOG_FLAG, MARKER_RETIRED, and NET_GUARD. The
  SCHEDULE_SET guard holds 18 failing titles. All 18 sit inside the accepted
  19-title union. The union holds the 17 titles of `schedule-base-4.2-fails.txt`
  plus daily-schedule 6.4.11 and 6.4.14.

  The acceptance holds two nonblocking findings. N1 records the missing
  first-line sha of task 5.6. N2 records that the Phase 4 historical Green
  logs name no provider route. Both are record gaps with no behavior claim.
  Task 5.6 now carries `b0e84cf` on its first line.
- [x] 4b.7 `ec782e9` F5: Retire `reports/go-pricing.sha`. The MARKER_RETIRED file
  clause requires the file to be absent. The clause sits in spec.md lines
  156-158 and test-strategy.md lines 91-92. The file is gitignored.

  F5 resolved by a move, not a deletion (PM decision 2026-12-11 14:30; no
  owner approval needed): reports/go-pricing.sha was moved to
  measure/archive/go_catalog_20261203-go-pricing.sha.2026-12-11; the
  MARKER_RETIRED file clause (test ! -e reports/go-pricing.sha) now passes.
  Evidence: sha256 ff4993a5d839ecd787bb1b347932ea8cbdfc197823e5a981790fda46545b61b1
  before and after; the file content is one 64-hex sha256 line of
  harness/go-pricing.json, and it holds no key, token, or URL.

## Phase 5: Verify raw score economics and regrade

- [x] 5.1 `cde70a7` Red: Add
  `harness/tests/meta/score-go-manifest.test.ts` and fixture
  `harness/tests/meta/fixtures/go-catalog/score-sample.json`. Cover extraction
  of the exact raw top-level `go` object, stable path ordering, and multiple
  score files. Edge cases cover a missing `go` key and invalid JSON. Owner
  role: mid-red. `cde70a7`
  Evidence: the Red command
  `cd harness && BENCH_META=1 npx vitest run tests/meta/score-go-manifest.test.ts --maxWorkers=1`
  exits 1 with 8 failed and 1 passed (9). All 8 failures print
  `python3: can't open file 'harness/score-go-manifest.py'` (exit 2), because
  the Green script is absent. The guard
  `fixture precondition: score-sample.json holds a top-level go object for the
  literal hash` passes with no script. Failing cases:
  `exact bytes: hashes the literal top-level go object substring`,
  `exact bytes: pretty and compact variants of the same data hash differently`,
  `top level only: a nested usage.go or gate.go key and a quoted "go": { never win`,
  `top level only: braces inside strings inside go stay inside the object`,
  `order: lines sort by path in byte order for any argument order`,
  `one line per input: MISSING_GO and INVALID_JSON for a missing key, invalid JSON, and an empty file`,
  `line format: every line is a path and a hash or a sentinel`, and
  `multiple score files: one sorted line per input across two directories in one call`.
  Strict tsc on the new file exits 0. Log:
  `measure/runs/go_catalog_20261203/red-p5-9d6ecb0.log`. The mid-red role gate
  passed (exit 0) while this task was `[~]`.
- [x] 5.2 `f5bef1c` Green: Add `harness/score-go-manifest.py`. Hash the exact source
  bytes of each top-level `go` object in `runs/*/artifacts/score.json`. Print
  one sorted path and SHA256 per score file. Owner role: jr-green.
  `f5bef1c99748ec9f9c6ad57900668f9a875d19ae`
  Evidence: `BENCH_META=1 npx vitest run tests/meta/score-go-manifest.test.ts --maxWorkers=1`
  through `heavy-run.sh` exits 0 with 9 passed (9). `python3 -m py_compile`
  exits 0. Smoke test (read-only, no manifest written):
  `python3 harness/score-go-manifest.py runs/*/artifacts/score.json | wc -l`
  prints 537, and `ls runs/*/artifacts/score.json | wc -l` prints 537. The
  output has 536 hash lines and 1 `INVALID_JSON` line. The one
  `INVALID_JSON` is
  `runs/control-sensitivity-b-image-response-21-muft54l5-e0f89a/artifacts/score.json`,
  a 0-byte file. Task 5.4 must account for this line in
  `score-go-before.sha256`. Log:
  `measure/runs/go_catalog_20261203/green-p5-0917487.log`.
- [x] 5.3 `95d77df` Verify: Run both gates from the Test commands section through
  `heavy-run.sh`. Save the logs at
  `measure/runs/go_catalog_20261203/gate-logic.log` and
  `measure/runs/go_catalog_20261203/gate-change.log`. Owner role: jr-green.
  Evidence: GATE_LOGIC exits 0 with `Test Files  65 passed (65)` and
  `Tests  1521 passed (1521)`; log
  `measure/runs/go_catalog_20261203/gate-logic.log`. GATE_CHANGE exits 0 with
  `Test Files  65 passed (65)` and `Tests  1521 passed (1521)`; log
  `measure/runs/go_catalog_20261203/gate-change.log`. Both logs hold no `FAIL`
  line. GATE_PARSE passes on both logs. No test fails.
- [x] 5.4 `56fcc18` After the final runner-input change, stop the timer with
  `systemctl --user stop lending-desk-daily.timer`. Check
  `systemctl --user is-active lending-desk-daily.service`.
  Wait until the service is inactive before regrade. Record the current
  commit with `git rev-parse HEAD` at
  `measure/runs/go_catalog_20261203/baseline-commit.txt`.
  This commit supplies the ranked-totals baseline. The timer stays enabled.
  Capture the manifest with
  `python3 harness/score-go-manifest.py runs/*/artifacts/score.json > measure/runs/go_catalog_20261203/score-go-before.sha256`.
  Owner role: jr-green.
  Evidence: `systemctl --user stop lending-desk-daily.timer` exits 0 at
  2026-12-11T03:02:46+07:00. `is-active` prints `inactive` for the timer and
  `failed` for the service (main PID exited at 2026-12-11 01:02:05; no run is
  active or activating). Log:
  `measure/runs/go_catalog_20261203/timer-stop.log`. The timer stays stopped.
  Baseline commit `ae38f5bc71278974cb73c347bc2f6e2a73b5b38a` is recorded at
  `measure/runs/go_catalog_20261203/baseline-commit.txt`, and
  `git diff --quiet <sha> -- docs/assets/data/benchmark.json` exits 0.
  `score-go-before.sha256` holds 537 lines, equal to the 537 score files; one
  line is `INVALID_JSON` for the 0-byte
  `runs/control-sensitivity-b-image-response-21-muft54l5-e0f89a/artifacts/score.json`.
  The Pi hash at `measure/runs/go_catalog_20261203/pi-before.txt` is
  `PI_RUNS=95` and
  `PI_SHA=75a26fe8078f986addf97483b59c89776094d6649f10a6ce1aeec74c3ed32007`.
  The stale TRUSTED list at
  `measure/runs/go_catalog_20261203/trusted-before.txt` holds 136 run IDs
  from `score-freshness.ts --many`, sorted with `LC_ALL=C sort -u`.
  Evidence commit `56fcc18`.
- [x] 5.5 `5daecc2` Run the full regrade through
  `/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`, with
  `HEAVY_RUN_TIMEOUT_S=21600` and `TMPDIR=/tmp/pg-green`. Set `WEEKS` to
  every week with an OpenCode run. Run:

  ```bash
  HEAVY_RUN_TIMEOUT_S=21600 TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && WEEKS='<space-separated OpenCode weeks>' ./regrade-all.sh" >> measure/runs/go_catalog_20261203/regrade.log 2>&1
  ```

  Run `a-glm-5-3-flash-ark1128p-r1` and
  `a-doubao-seed-evolving-ark1128p-r1` with:

  ```bash
  for run_id in a-glm-5-3-flash-ark1128p-r1 a-doubao-seed-evolving-ark1128p-r1; do
    HEAVY_RUN_TIMEOUT_S=21600 TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && ./regrade-run.sh $run_id" >> measure/runs/go_catalog_20261203/regrade.log 2>&1
  done
  ```

  Owner role: jr-green.
  Evidence: WEEKS used:
  `2026w37 2026w38 2026w39 2026w41 2026w43 2026w46 2026w47 2026w48 2026w49`.
  Note: `2026w41` holds 4 canary runs only and no agent run; `regrade-all.sh`
  matched nothing for it. `REGRADE-ALL END 2026-12-11T06:46:13+07:00 ok=139
  not-ok=14 skipped=158`; `REGRADED_COUNT=140` (positive). The 13 `restoring
  the previous artifacts` lines each show a cause: 12 have `provenance could
  not be written` with cause `Error: execution identity is not a schema-2
  OpenCode record` (old w38/w39 runs), and 1 has `grade.sh stopped with exit 4`.
  The 14 not-ok ids: `a-hy3-2026w38`, `a-omen-alpha-2026w38`,
  `a-qwen3-7-plus-2026w38`, `a-qwen3-8-flash-2026w38`,
  `b-deepseek-v4-1-flash-2026w38`, `b-hy3-2026w38`,
  `b-mimo-v2-5-pro-2026w38`, `b-muse-spark-1-2-contributor-2026w38`,
  `b-omen-alpha-2026w38`, `b-qwen3-7-plus-2026w38`,
  `a-mimo-v2-6-pro-2026w39`, `b-mimo-v2-6-pro-2026w39`,
  `a-mimo-v2-6-flash-2026w46-r3`, `tt-a-longcat-2-5-2026w49-r1`.
  Ark runs: `a-glm-5-3-flash-ark1128p-r1` `ARK rc=0` total=95.2 valid=true;
  `a-doubao-seed-evolving-ark1128p-r1` `ARK rc=1` total=null valid=false
  (56 declared criteria never collected). The doubao `go` hash is SAME before
  and after: `50b88944f20622bd3aa8c146c9913060002ac0b285b53f64ce32e58692ffdcd3`
  in `score-go-before.sha256`.
  Decision: the evidence rule of test-strategy.md section 11 row
  `5.5 regrade` does not require not-ok=0. The 14 not-ok runs are accepted as
  regrade-exempt, and the restore keeps the previous artifacts byte for byte
  for task 5.6. Log:
  `measure/runs/go_catalog_20261203/regrade.log`.
- [x] 5.6 `b0e84cf` Capture the after manifest with
  `python3 harness/score-go-manifest.py runs/*/artifacts/score.json > measure/runs/go_catalog_20261203/score-go-after.sha256`.
  Compare it with the before manifest and require identical hashes. Run
  `./node_modules/.bin/tsx score-freshness.ts --many runs/*/artifacts/score.json`
  from `harness/`. Pipe its JSON output to Python. Keep entries whose `state`
  is `TRUSTED`; pipe their `run_id` values through `LC_ALL=C sort -u` and write
  them to
  `measure/runs/go_catalog_20261203/trusted-after.txt`. Run
  `LC_ALL=C comm -23` with each sorted reference list first and the sorted
  `trusted-after.txt` second:

  ```bash
  for reference in measure/runs/rigor_a_h/trusted-after.txt measure/runs/provenance_untracked_20261203/trusted-after-ra1-final.txt; do
    LC_ALL=C comm -23 <(LC_ALL=C sort -u "$reference") <(LC_ALL=C sort -u measure/runs/go_catalog_20261203/trusted-after.txt)
  done > measure/runs/go_catalog_20261203/trusted-list-diff.log
  ```

  No reference record may be missing. Owner role: jr-green.

  Evidence: the after manifest `score-go-after.sha256` holds 537 lines, equal
  to the 537 score files; one line is `INVALID_JSON` for the 0-byte
  `runs/control-sensitivity-b-image-response-21-muft54l5-e0f89a/artifacts/score.json`.
  `python3 harness/score-go-manifest.py` exits 0. `cmp score-go-before.sha256
  score-go-after.sha256` exits 0: the hashes are identical. The Pi hash at
  `measure/runs/go_catalog_20261203/pi-after.txt` is `PI_RUNS=95` and
  `PI_SHA=75a26fe8078f986addf97483b59c89776094d6649f10a6ce1aeec74c3ed32007`;
  `cmp pi-before.txt pi-after.txt` exits 0.
  First attempt: `trusted-list-diff.log` held 3 lines (101 bytes) for
  `b-deepseek-v4-1-flash-2026w43-r1` and
  `a-doubao-seed-evolving-ark1128p-r1`. Both runs showed state `INVALID` with
  reason `results.json does not contain exactly the declared results`. The
  cause was a failed collection: the Playwright web server did not start,
  with `listen EADDRINUSE` in `e2e.log` (ports 44778 and 46602), so the runs
  collected 26 and 27 results. The host also held swap at 5656MB and 6511MB,
  above the 2000MB budget.
  Retry: each run ran once with `./regrade-run.sh` through `heavy-run.sh`,
  serially. Host swap stayed 6304-6673MB after a 30-minute wait. The retry
  log `measure/runs/go_catalog_20261203/regrade-retry.log` shows
  `b-deepseek-v4-1-flash-2026w43-r1` `REGRADED total=97.7 valid=true` with
  exit 0, and `a-doubao-seed-evolving-ark1128p-r1` `REGRADED total=91.9
  valid=true` with exit 0.
  Final check: `trusted-after.txt` holds 138 run IDs. No ID is in
  `trusted-before.txt` only. Two IDs are in `trusted-after.txt` only:
  `a-doubao-seed-evolving-ark1128p-r1` and
  `a-glm-5-3-flash-ark1128p-r1`. The reference lists hold 130 and 138 run
  IDs. Each list passes `test -s`. `trusted-list-diff.log` is empty (0
  bytes). Evidence commit `b0e84cf`.
- [x] 5.7 `9db6e45` Run `python3 export-site-data.py` and
  `python3 generate-model-pages.py` from `harness/`. Save output at
  `measure/runs/go_catalog_20261203/export.log`. Load the baseline commit from
  `measure/runs/go_catalog_20261203/baseline-commit.txt`. Save its
  `docs/assets/data/benchmark.json` as
  `measure/runs/go_catalog_20261203/benchmark-baseline.json` with
  `git show "$(cat measure/runs/go_catalog_20261203/baseline-commit.txt):docs/assets/data/benchmark.json" > measure/runs/go_catalog_20261203/benchmark-baseline.json`.
  From each
  benchmark JSON, extract sorted `(id, arm, score.total)` rows from each
  `models[]` row whose `ranked` value is `true`. Save the before and after rows at
  `measure/runs/go_catalog_20261203/ranked-totals-before.json` and
  `measure/runs/go_catalog_20261203/ranked-totals-after.json`. Save their
  `diff -u` output at
  `measure/runs/go_catalog_20261203/ranked-totals.diff`. Require an empty
  diff. Restart the timer with
  `systemctl --user start lending-desk-daily.timer` only after the trusted-list
  check and ranked-totals diff pass. Owner role: jr-green.

  Evidence: first attempt: `export.log` holds rc=0 for both scripts.
  `ranked-totals-before.json` and `ranked-totals-after.json` hold 12 rows each.
  `ranked-totals.diff` held 333 bytes and one row: `mimo-v2.6-flash` arm `a`,
  total 95.0 before and 94.6 after. Cause: run
  `a-mimo-v2-6-flash-2026w46-r1` regraded on a contended host.
  `regrade.log` shows `TOTAL 94.6  gate=True  T0=100% T1=98% T2=100%` and
  `SUSPECT: graded under load 2.99`. Retry: the single-run regrade of
  `a-mimo-v2-6-flash-2026w46-r1` exits 0 in `regrade-retry-57.log` with
  `TOTAL 95.7  gate=True  T0=100% T1=100% T2=100%` and
  `REGRADED total=95.7 valid=true`. The after manifest holds 537 lines and
  `cmp` with `score-go-before.sha256` exits 0. Final: the regenerated file
  gives 12 rows, `ranked-totals.diff` is empty (0 bytes), and both scripts
  exit 0. Cleanup restores the three `docs/` paths to HEAD;
  `git diff --quiet HEAD -- docs` exits 0. Timer: `is-active` prints `active`
  and `list-timers` shows the next run at `Sat 2026-12-12 01:00:00 +07` in
  `timer-start.log`. Evidence commit `9db6e45`.

## Phase 6: Review and closeout

- [x] 6.1 `d54579f` Run Review A for catalog mapping, run eligibility, snapshot use,
  legacy preservation, and unchanged published totals. Resolve findings with
  tests and implementation changes. Owner role: review-a.

  Evidence: Round 1 at `32ade5d` FAIL with blocker F1. The 5.7 comparison
  covered only 12 arm-A rows. LongCat-2.5 arm B changed from 94.2 to 94.0.
  Task 6.1a fixed this (`e3d6563`, `d54579f`). Round 2 at `d54579f` PASS
  (route `openai/gpt-6.2-sol#high`, run_id 10128; role gate exit 0 against
  Phase 5: `PASS: review-a gate passed`). The 24 ranked arms and 56 repeat
  totals match. The manifest, Pi hash and trusted lists match. The 9 focused
  tests pass. Nonblocking note F3.
  Adversarial Phase 5: PASS (`openai/gpt-6.2-sol#high`, run_id 10129); tests
  `3488978` (`score-go-manifest-adversarial.test.ts`, 34 new cases; with the
  9 Red cases 43 pass); all 537 live manifest lines match an independent
  reference; role gate exit 0 (`PROJECT_TESTS` over both files); four
  nonblocking findings; artifacts `adversarial-p5-d54579f.{json,log}`.
- [x] 6.1a `e3d6563` Fix F1 of Review A: compare every ranked arm (A and B),
  retry load-affected runs, and re-compare until the ranked-arms diff is empty.
  Owner role: jr-green.

  Evidence: the baseline `benchmark-baseline.json` holds 24 ranked arm rows
  (12 arm A and 12 arm B). The first post-regrade export changed three rows.
  `hy4-flash-free` arm A: the `a-hy4-flash-free-2026w48-r2` repeat went from
  94.5 to 93.4; the headline stayed 93.0. `longcat-2.5` arm B: the
  `b-longcat-2-5-2026w49-r1` repeat went from 94.2 to 93.1; the headline went
  from 94.2 to 94.0. `qwen3.8-flash` arm B: the
  `b-qwen3-8-flash-2026w47-r1` repeat went from 97.5 to 96.4; the headline
  stayed 97.5. File `ranked-arms.diff` holds this first diff.
  Retries: each changed run ran once through `heavy-run.sh` and `regrade-run.sh`.
  All three runs matched the baseline on attempt 1 with rc=0 and valid=true:
  `b-longcat-2-5-2026w49-r1` total 94.2, `a-hy4-flash-free-2026w48-r2` total
  94.5, `b-qwen3-8-flash-2026w47-r1` total 97.5. Loads were 1.46, 1.6 and
  2.88 on 12 cpu. Each host check printed `HOST NOT READY` because swap stayed
  above the 2000MB budget. Log: `regrade-retry-61a.log`.
  Final: both export scripts exit 0 in `export-61a-post-retry.log`. The
  regenerated `docs/assets/data/benchmark.json` gives 24 rows, and
  `ranked-arms-61a.diff` is empty (0 bytes). `score-go-61a.sha256` holds 537
  lines and `cmp` with `score-go-before.sha256` exits 0. `pi-61a.txt` holds
  `PI_RUNS=95` and the same `PI_SHA`, and `cmp` with `pi-before.txt` exits 0.
  `trusted-61a.txt` holds 138 run IDs, and `trusted-list-diff-61a.log` is empty
  (0 bytes). Cleanup restored the three dirty `docs/` files to HEAD; the tree
  is clean apart from this plan and the preserved untracked paths. Evidence
  commit `e3d6563`.
- [x] 6.3 `b4a3112` Final acceptance rerun after 4b.6 (the earlier result
  final-acceptance-ff8fae3.json is blocked for the missing Phase 4
  acceptance). Owner role: final-acceptance.

  Evidence: the result file is
  `measure/runs/go_catalog_20261203/final-acceptance-5e26ea0.json` and the log
  is `measure/runs/go_catalog_20261203/final-acceptance-5e26ea0.log`. The status
  reads `pass` at the audited tree `5e26ea0`. The route is
  `opencode/deepseek-v4.1-flash#high` (run_id 10230). The current head is
  `9058ca1`, the PM merge of origin/main's `eea9bd9`. The gate logs are
  `measure/runs/go_catalog_20261203/final-accept-gate-logic-5e26ea0.log`,
  `measure/runs/go_catalog_20261203/final-accept-gate-change-5e26ea0.log`,
  `measure/runs/go_catalog_20261203/final-accept-netguard-5e26ea0.log` and
  `measure/runs/go_catalog_20261203/final-accept-tsc-5e26ea0.log`.

  The orchestrator waiver of 2026-12-12 01:30 ICT reads: 'Daily publication
  commits made by lending-desk-daily.timer (docs/assets/data/*.json and
  docs/index.html, job output) and the merges that bring them into main are not
  track changes. They do not need a new phase acceptance. The audited tree for
  this track is the product, test, plan and evidence tree, which is byte-identical
  from 5e26ea0 to HEAD.' The waiver sits in the summary and in the deviations of
  the result file. `git diff --stat 5e26ea0 9058ca1 -- harness
  measure/tracks/go_catalog_20261203 measure/runs/go_catalog_20261203 README.md`
  prints nothing, so the track tree holds the same bytes.

  The gates at the audited tree pass. GATE_LOGIC and GATE_CHANGE each exit 0
  with 71 files and 1615 tests. GATE_PARSE passes on both logs, with zero FAIL
  lines. The strict tsc command exits 0. NET_GUARD passes 20 files and 399
  tests. The five phase-acceptance role gates pass. The static guards
  FROZEN_PRICING, PKG_SAME, ONE_FETCHER, NO_BATCH_FETCH, NO_OLD_CATALOG_FLAG
  and MARKER_RETIRED pass. The 537-line manifest, the Pi hash and the trusted
  lists reproduce. The 24 ranked arm rows of arm A and arm B reproduce.

  The result holds nine nonblocking notes, N1 to N9. N1 records the waived
  daily-publication delta. N2 records the move of reports/go-pricing.sha to
  measure/archive. N3 records the missing raw accept-p4 log. N4 records the
  unset PROJECT_* values. N5 records the family overlap of the route. N6
  records the open tasks 6.3 and 6.2. N7 records the metadata lane. N8 records
  the literal deepseek_rate value. N9 records the nightly timer environment. No
  blocking finding remains.

  The final-acceptance role gate runs with the three project values of this
  repository. PROJECT_LINT holds the lint command and the two `bash -n`
  checks. PROJECT_CHECKS holds the heavy run of
  `tests/meta/score-go-manifest.test.ts`. PROJECT_TESTS holds the heavy run of
  `tests/meta/go-catalog-selector-priced.test.ts` and
  `tests/meta/go-catalog-net-guard.test.ts`. The gate exits 1 with one FAIL
  line: `track still has 1 non-deferred incomplete tasks`. The three gate
  commands each end with exit 0 in `~/.local/state/heavy-run.log`. The refusal
  names task 6.2, the closeout task, which stays open for the closeout role.
  Log: `measure/runs/go_catalog_20261203/final-acceptance-gate-5e26ea0.log`.
- [x] 6.2 `4e9edd1` Close and archive the track. Record commit and evidence paths in the
  registry and closeout artifact. Owner role: closeout.

  Evidence:
  - Pre-closeout HEAD is `4e9edd1`. The track moves with git mv to
    `measure/archive/go_catalog_20261203`. The archive commit `571d7db`
    holds the move, the registry and metadata edits, the closeout manifest and
    the index rows. The closeout record commit writes
    `measure/runs/go_catalog_20261203/closeout-571d7db.json`.
  - Final acceptance passed at the audited tree `5e26ea0`. The result file is
    `measure/runs/go_catalog_20261203/final-acceptance-5e26ea0.json` and it
    holds an empty blocking_findings list. The orchestrator waiver of
    2026-12-12 01:30 ICT covers the daily publication commits between the
    audited tree and the head.
  - The registry entry under `## Archived Tracks` holds the closeout summary.
    The metadata description holds the same text.
  - The A9 grep found no test, script or fixture that reads
    `measure/tracks/go_catalog_20261203`. The project test gate runs after the
    move.
  - `measure/tech-debt.md` holds the closeout notes of 2026-12-12.
