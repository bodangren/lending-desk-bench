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
  cache-write TTLs ordered by duration; and paired numeric overrides. Check
  that `fetchCatalogIds` keeps its retry behavior. Edge cases cover a malformed
  envelope, duplicate ids, missing or non-numeric prices, negative or
  non-finite prices, unknown TTLs, unknown override conditions, and differing
  or unpaired override thresholds. Owner role: mid-red.
- [ ] 1.2 Green: Add `harness/go-catalog.ts` with exported
  `parsePublicCatalog(rawBody)` and `normalizeGoCatalog(payload)`. Extend the
  existing request and retry implementation in `harness/go-cost.ts` for the
  no-key public read and credentialed id read. Keep one shared fetch path.
  Preserve `high_usage` and `batch` as policy fields. Owner role: jr-green.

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
  snapshots. Owner role: jr-green.

## Phase 3: Edit shelved card scope

- [ ] 3.1 Red: Add
  `harness/tests/meta/go-catalog-card-scope.test.ts`. Check the target card
  title, task list, and registry titles. Retain `glm-5.3-flash`,
  `mimo-v2.6-flash`, and `qwen3.8-flash` in the Tests card.
  Retain `qwen4-max` and `longcat-2.5` in the new-models card.
  Remove the obsolete Kimi task and both stale price-error lines.
  Preserve the Claude route blocker and the free-model board rows.
  Use `measure/runs/go_catalog_20261203/spec-review-c1ac8b0.json` as evidence.
  Owner role: mid-red.
- [ ] 3.2 Green: Edit only the shelved card files and their registry lines.
  In `runs_tests_track_20261127/plan.md`, remove old task 1.2 for
  `kimi-k2.7-code`. Renumber old task 1.3 to 1.2.
  Renumber old task 1.4 to 1.3. In the card's `metadata.json`, change the
  title to `Tests runs for glm-5.3-flash, mimo-v2.6-flash, and qwen3.8-flash`.
  Change both matching registry titles in `measure/tracks.md`.
  In `runs_go_new_models_20261127/plan.md`, replace the false
  `go-pricing.json` error text under tasks 1.3 and 1.4.
  Use the snapshot and `runnable` evidence reference.
  Keep the `claude-haiku-5-5` route blocker unchanged in
  `runs_current_4models_20261127/plan.md`.
  Add no membership claims, status text, counts, or caveats.
  Owner role: jr-green.

## Phase 4: Gate runs and price each score from its run

- [ ] 4.1 Red: Add `harness/tests/meta/go-catalog-eligibility.test.ts`.
  Normal case: a model is chat, priced, and present in both catalogs. Edge
  cases: fetch failure, non-200 response, malformed or empty public list,
  missing or non-numeric input or output price, repeated id, negative or
  non-finite price, invalid TTL or override, and absence from either catalog.
  Owner role: mid-red.
- [ ] 4.2 Green: Export `checkRunEligibility(modelId, publicCatalog,
  servedIds)` from `harness/go-catalog.ts`. Extend `harness/batch.sh`
  `PIN_MODEL`, `harness/daily-pick.ts`, and weekly batch selection to use the
  `runnable` result. Automatic selection also keeps its existing `high_usage`
  and `batch` checks. Return `GO_RUN_PREFLIGHT_ERROR` with exit code 2 before
  model invocation when eligibility fails. Owner role: jr-green.
- [ ] 4.3 Red: Add `harness/tests/meta/score-run-snapshot.test.ts`.
  Normal case: fresh grading and recost use one valid run snapshot and its raw
  hash. Edge cases: a legacy run preserves its prior `score.go`; a legacy
  score without `go` fails; invalid or multiple snapshots fail; and recost
  logs a legacy skip and exits zero. Check that rescoring never reads current
  table prices. Owner role: mid-red.
- [ ] 4.4 Green: Wire `harness/score.ts`, `harness/go-cost.ts`,
  `harness/grade.sh`, `harness/rescore-doctor.sh`, and `harness/recost.sh`.
  In `buildScoreRecord`, resolve the snapshot beside `input.artifacts/score.json`.
  Pass its pricing and hash to `recostUsage`.
  Preserve prior `score.go` data for legacy runs.
  Use `GO_SNAPSHOT_ERROR` (exit code 4) for invalid or multiple snapshots.
  Use `GO_LEGACY_COST_MISSING` (exit code 5) when legacy `score.go` is absent.
  Make `recost.sh` log a legacy skip and exit zero.
  Remove rates, peak rates, tiers, and monthly Usage from `harness/go-pricing.json`.
  Retain its policy and site fields.
  Update `harness/weekly.sh`, `harness/cron-daily.sh`,
  `harness/cron-weekly.sh`, and `README.md`.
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
  HEAVY_RUN_TIMEOUT_S=21600 TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && WEEKS='<space-separated OpenCode weeks>' ./regrade-all.sh"
  ```

  Run each `ark1128p` trial with:

  ```bash
  HEAVY_RUN_TIMEOUT_S=21600 TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && ./regrade-run.sh <run-id>"
  ```

  Append both command outputs to
  `measure/runs/go_catalog_20261203/regrade.log`. Owner role: jr-green.
- [ ] 5.6 Capture the after manifest with
  `python3 harness/score-go-manifest.py runs/*/artifacts/score.json > measure/runs/go_catalog_20261203/score-go-after.sha256`.
  Compare it with the before manifest and require identical hashes. Run
  `./node_modules/.bin/tsx score-freshness.ts --many runs/*/artifacts/score.json`
  from `harness/`. Pipe its JSON output to Python. Keep entries whose `state`
  is `TRUSTED`; write their `run_id` values to
  `measure/runs/go_catalog_20261203/trusted-after.txt`. Run
  `LC_ALL=C comm -23` once for each reference list:
  `measure/runs/rigor_a_h/trusted-after.txt` and
  `measure/runs/provenance_untracked_20261203/trusted-after-ra1-final.txt`.
  Save output at
  `measure/runs/go_catalog_20261203/trusted-list-diff.log`. No reference
  record may be missing. Owner role: jr-green.
- [ ] 5.7 Run `python3 export-site-data.py` and
  `python3 generate-model-pages.py` from `harness/`. Save output at
  `measure/runs/go_catalog_20261203/export.log`. From each benchmark JSON,
  extract sorted `(id, arm, total)` rows for models whose `ranked` value is
  true. Use `git show c1ac8b0:docs/assets/data/benchmark.json` for the
  baseline. Save the before and after rows at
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
