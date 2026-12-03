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

- [ ] 1.1 Red: Add `harness/tests/meta/go-catalog.test.ts` with fixture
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
- [ ] 1.2 Green: Add `harness/go-catalog.ts` with exported
  `parsePublicCatalog(rawBody: string): NormalizedGoCatalog`. Export
  `fetchPublicCatalog(fetchImpl: typeof fetch = fetch, delaysSeconds: number[] = [5, 15]): Promise<{ rawBody: string; fetchedAt: string }>`
  from `harness/go-cost.ts`. Preserve the credentialed
  `fetchCatalogIds(token, fetchImpl, delaysSeconds): Promise<string[]>`.
  The public function reads `response.text()`; the credentialed function reads
  `response.json()`. Share the retry helper without sharing authorization or
  response decoding. Add `harness/go-catalog.ts` to the `runner_sha256` list
  in `harness/provenance.ts` in this same task. Keep `high_usage` and `batch`
  as policy fields. Owner role: jr-green.

## Phase 2: Store and resolve run snapshots

- [ ] 2.1 Red: Add `harness/tests/meta/go-catalog-snapshot.test.ts` with the
  endpoint fixture. Cover the envelope keys `url`, `fetched_at`, `sha256`, and
  `raw_body`; UTC timestamps; raw-body hashing through `pricingSha256`; one
  file per run; and valid loading. Edge cases cover no snapshot, invalid JSON,
  a hash mismatch, and multiple snapshot files. Owner role: mid-red.
- [ ] 2.2 Green: Add exported `writeRunSnapshot(runDir, rawBody, fetchedAt)`
  and `loadRunSnapshot(runDir)` in `harness/go-catalog.ts`. Store the envelope
  at `runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json`. Enforce one file
  per run. Return `GO_SNAPSHOT_ERROR` with exit code 4 for invalid or multiple
  snapshots. Resolve a valid snapshot before table fallback. Owner role:
  jr-green.

## Phase 3: Edit shelved card scope

- [ ] 3.1 Red: Use a one-time check command. Do not add a permanent gate test
  that reads shelved-card text. After task 3.2, run the check below and save
  its output at
  `measure/runs/go_catalog_20261203/card-scope-check.log`.
  The check confirms the target titles, task ids, replacement lines, Claude
  route blocker, and free-model rows.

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
  assert "The run-start runnable check determines whether qwen4-max can run. The run snapshot is stored at runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json." in new_models
  assert "The run-start runnable check determines whether longcat-2.5 can run. The run snapshot is stored at runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json." in new_models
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
  `measure/runs/go_catalog_20261203/spec-review-6000294.json`. Owner role:
  mid-red.
- [ ] 3.2 Green: Edit only the shelved card files and their registry lines.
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
  Cite `measure/runs/go_catalog_20261203/spec-review-6000294.json` as the
  evidence for both replacements.
  Keep the `claude-haiku-5-5` route blocker unchanged in
  `runs_current_4models_20261127/plan.md`.
  Add no membership claims, status text, counts, or caveats.
  Owner role: jr-green.

## Phase 4: Gate runs and price each score from its run

- [ ] 4.1 Red: Add `harness/tests/meta/go-catalog-eligibility.test.ts`.
  Cover an eligible model and each `runnable` rejection reason. Confirm that
  a bad price, TTL, or override on an unrelated model logs
  `go-catalog: rejecting model=<id> reason=<reason>` and leaves valid models
  eligible. A malformed envelope rejects the whole catalog.
  Add CLI tests for
  `npx tsx go-catalog.ts preflight --model <id> --run-dir <dir> --served-file <path>`.
  Stub `fetch`; do not access the network. Verify exit code 2 and that the
  model-call stub does not run on fetch, eligibility, or snapshot-write
  failure. Verify one public fetch and one snapshot on success. Check that
  `grade.sh` leaves prior `score.json` bytes unchanged when `score.ts` fails
  and propagates the failure code. Owner role: mid-red.
- [ ] 4.2 Green: Export
  `checkRunEligibility(modelId: string, catalog: NormalizedGoCatalog,
  servedIds: Set<string>): EligibilityResult`. Wire the preflight CLI into
  `harness/run.sh` before every Go model call. It fetches the public catalog
  once, reads `reports/go-served-<week>.txt`, checks eligibility, writes the
  snapshot, and returns `GO_RUN_PREFLIGHT_ERROR` with exit code 2 before model
  invocation on failure. Keep the Ark route and non-Go routes outside Go
  preflight. Parse only `opencode-go/<id>` lines from the served file.
  Apply `runnable` to batch list selection, including `FORCE=1`.
  Read `reports/go-public-catalog-<week>.json` and the served file for list
  filtering. If the public file is absent, skip Go candidates and log the
  named non-runnable line. Do not fetch from `batch.sh`.
  Skip non-runnable rows and log
  `go-catalog: skipping non-runnable model=<id> reason=<reason>`.
  Keep the board row and policy values. `batch.sh --dry-run` performs no fetch
  and writes no snapshot. In `cron-daily.sh`, replace the existing catalog
  fetch with the public catalog read and write
  `reports/go-public-catalog-<week>.json`. Pass it to
  `daily-pick.ts --public-catalog <path>`. Keep the existing
  `opencode models --standalone` served-list path as `--served <path>`.
  Add no second catalog request. `batch.sh` uses only the per-run `run.sh`
  preflight. Owner role: jr-green.
- [ ] 4.3 Red: Add
  `harness/tests/meta/score-run-snapshot.test.ts` and
  `harness/tests/meta/go-pricing-legacy-consumers.test.ts`.
  Cover snapshot recost and hash; legacy score carry-back; missing legacy
  `go`; no snapshot and no prior score for reference, oracle, canary, Ark,
  and meta-fixture inputs; and an `opencode-go` run whose `started_at` is
  later than `GO_CATALOG_REQUIRED_AFTER` without a snapshot. Verify the first
  set gets `unmapped: true` and exit zero.
  Verify its `pricing_sha256`, `usd`, `monthly_usage_usd`, `monthly_pct`, and
  `rate` fields are null and that the frozen table is not read.
  Add a `regrade-run.sh` fixture test that confirms `score.json` and every
  `go-catalog-*.json` return to the new artifacts directory. Cover a legacy
  prior score without a `go` block and expect exit code 5.
  Make `score.ts` fail after it begins writing and verify that the old
  `score.json` bytes remain unchanged. Check frozen-table consumers:
  `tests/meta/go-cost.test.ts` retains its rates, monthly Usage, tiers, and
  `patchScoreGo` assertions; `daily-pick.ts` `freePrice` uses the public
  catalog's zero price and falls back to the frozen table when the model is
  absent. Check `export-site-data.py` uses the newest snapshot's `url` and
  `fetched_at`, and uses frozen `source` and `retrieved` when no snapshot
  exists. Owner role: mid-red.
- [ ] 4.4 Green: In `harness/score.ts`, let `buildScoreRecord` read the prior
  `input.artifacts/score.json` and carry its `go` block for a legacy regrade.
  Implement the no-snapshot and post-cutoff rules from FR-4.
  Set `GO_CATALOG_REQUIRED_AFTER` to the UTC committer timestamp of this Green
  commit. Use `recostUsage(usage: TokenUsage, model: string | undefined,
  loaded: RecostInput): GoCost`.
  Allow `GoCost.pricing_sha256` to be null for the unmapped source.
  In `score.ts`, write a temporary sibling score and rename it into place
  only after success. In `grade.sh`, remove stdout redirection to
  `score.json` and propagate exit code 4 for
  `GO_SNAPSHOT_ERROR` or `GO_SNAPSHOT_REQUIRED`; propagate exit code 5 for
  `GO_LEGACY_COST_MISSING`.
  Add the prior `score.json` and every `go-catalog-*.json` to the existing
  `regrade-run.sh` copy-back list. Keep its current entries.
  Restore the prior artifacts directory for any
  nonzero grade exit or invalid score, and preserve the exit code.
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
  Owner role: jr-green.

## Phase 5: Verify raw score economics and regrade

- [ ] 5.1 Red: Add
  `harness/tests/meta/score-go-manifest.test.ts` and fixture
  `harness/tests/meta/fixtures/go-catalog/score-sample.json`. Cover extraction
  of the exact raw top-level `go` object, stable path ordering, and multiple
  score files. Edge cases cover a missing `go` key and invalid JSON. Owner
  role: mid-red.
- [ ] 5.2 Green: Add `harness/score-go-manifest.py`. Hash the exact source
  bytes of each top-level `go` object in `runs/*/artifacts/score.json`. Print
  one sorted path and SHA256 per score file. Owner role: jr-green.
- [ ] 5.3 Verify: Run both gates from the Test commands section through
  `heavy-run.sh`. Save the logs at
  `measure/runs/go_catalog_20261203/gate-logic.log` and
  `measure/runs/go_catalog_20261203/gate-change.log`. Owner role: jr-green.
- [ ] 5.4 After the final runner-input change, stop the timer with
  `systemctl --user stop lending-desk-daily.timer`. The timer stays enabled.
  Capture the manifest with
  `python3 harness/score-go-manifest.py runs/*/artifacts/score.json > measure/runs/go_catalog_20261203/score-go-before.sha256`.
  Owner role: jr-green.
- [ ] 5.5 Run the full regrade through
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
- [ ] 5.6 Capture the after manifest with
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
- [ ] 5.7 Run `python3 export-site-data.py` and
  `python3 generate-model-pages.py` from `harness/`. Save output at
  `measure/runs/go_catalog_20261203/export.log`. From each benchmark JSON,
  extract sorted `(id, arm, score.total)` rows from each `models[]` row whose
  `ranked` value is `true`. Use
  `git show 6000294f53121a86651186fb751e57de2b0a0ebd:docs/assets/data/benchmark.json`
  for the baseline. Save the before and after rows at
  `measure/runs/go_catalog_20261203/ranked-totals-before.json` and
  `measure/runs/go_catalog_20261203/ranked-totals-after.json`. Save their
  `diff -u` output at
  `measure/runs/go_catalog_20261203/ranked-totals.diff`. Require an empty
  diff. Restart the timer with
  `systemctl --user start lending-desk-daily.timer` only after the trusted-list
  check and ranked-totals diff pass. Owner role: jr-green.

## Phase 6: Review and closeout

- [ ] 6.1 Run Review A for catalog mapping, run eligibility, snapshot use,
  legacy preservation, and unchanged published totals. Resolve findings with
  tests and implementation changes. Owner role: review-a.
- [ ] 6.2 Close and archive the track. Record commit and evidence paths in the
  registry and closeout artifact. Owner role: closeout.
