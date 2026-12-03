# Refresh the OpenCode Go catalog from the public models endpoint — go_catalog_20261203

## Overview

The price source for new runs is the public Go endpoint:
`GET https://opencode.ai/inference/go/v1/models`. This request uses no key.
Each run stores the endpoint body in a dated snapshot. Costing for that run
uses only its snapshot.

Run eligibility requires a chat model with numeric prices in the public
endpoint and membership in the account's served list. Existing board policy
fields remain separate from run eligibility.

## Definitions

- **Live catalog:** the response body from the public Go endpoint.
- **Served list:** the model ids available to the account through the existing
  credentialed catalog path. `fetchCatalogIds` and `catalogDiff` in
  `harness/go-cost.ts` read this catalog. `reports/go-served-*.txt` records
  served-list evidence.
- **Run snapshot:** the raw public endpoint body and its envelope, stored at
  `runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json`.
- **Matching run snapshot:** the single valid snapshot file in the run's
  artifact directory. No other run's snapshot or latest catalog can match it.
- **Legacy run:** a run whose artifact directory has no `go-catalog-*.json`
  snapshot.
- **Published ranked totals:** the model and arm totals in
  `docs/assets/data/benchmark.json` at the baseline commit.
- **Run eligibility:** the named `runnable` check that requires membership in
  both the priced public chat catalog and the account's served list.

## Functional Requirements

### FR-1 — Catalog reads and validation

- Read prices with an unauthenticated `GET` to the public Go endpoint.
- Extend the existing fetch implementation in `harness/go-cost.ts`. Do not add
  a second network fetcher.
- Keep the retry behavior tested by
  `harness/schedule-tests/catalog-fetch-retry.test.ts`: retry network errors,
  HTTP 429, and HTTP 500-599. Do not retry other non-200 responses.
- Keep `fetchCatalogIds` and `catalogDiff` for the credentialed account
  catalog. Use their ids as the served list.
- Parse the public `{ "object": "list", "data": [...] }` response.
- Store decision and embedding entries in the raw snapshot. Only chat entries
  with numeric, finite, non-negative input and output prices are priced models.
- Reject a malformed envelope, an item without a string `id` or `type`, a
  repeated id, an invalid price, or an invalid cache-write TTL.
- A missing input or output price is invalid. A missing cache-read or
  cache-write price maps to zero.
- Preserve all response fields in the raw snapshot, including fields that
  pricing does not use.

### FR-2 — Price and policy mapping

- Map `cost.text.input.price` to `rates.input`.
- Map `cost.text.input.cache.read` to `rates.cacheRead`.
- Map numeric `cost.text.input.cache.write` to `rates.cacheWrite`.
- If `cache.write` is absent, map it to zero.
- For object-valued cache-write rates, parse positive integer TTLs with `m`
  or `h` units. Order tiers by duration, so `5m < 30m < 1h < 12h`. Use the
  shortest tier for the scalar `rates.cacheWrite`.
- Reject an unknown TTL unit, a non-positive duration, or duplicate durations.
- Map `cost.text.output.price` to `rates.output`.
- Keep rates in USD per million tokens. `go-cost.ts` multiplies each usage
  field by its matching rate, divides by one million, and rounds USD to six
  decimal places.
- Require input and output overrides to pair one-to-one on supported
  `when.context.gt` thresholds. Fail closed when a threshold is non-numeric,
  non-finite, or unpaired, when thresholds differ, or when an override uses
  another condition.
- Sort matching context thresholds numerically. Map them to
  `tiers[].inputTokensAbove`, with their matching input, cache, and output
  rates. Keep the existing selector, which compares the threshold with input,
  cache-read, and cache-write token usage.
- Map `go.monthly_usage.go` to `monthly_usage_usd`. Preserve `null`.
- Compute `monthly_pct` only when `monthly_usage_usd` is positive. Return
  `null` for a null or zero value.
- Keep zero input and output prices as zero prices, including for a model with
  null monthly Usage.
- Reject negative or non-finite price values.

### FR-3 — Policy, board, and site fields

- Keep `high_usage` and `batch` as board and site policy fields in
  `harness/go-pricing.json`. Do not derive them from price or monthly Usage.
- Keep `high_usage` and `batch` unchanged when a model leaves the public list.
  Keep its published board row and existing page.
- Use `runnable` only for new-run eligibility. Do not use it to filter the
  published board or its totals.
- A new model uses `high_usage: false` and `batch: false`. A separate reviewed
  policy change can change those values.
- Keep `schema`, provider, API routes, aliases, request thresholds,
  `high_usage_min_requests_per_month`, `pick_min_requests_per_month`,
  `requests_source`, `requests_read`, and `deepseek_rate` in
  `harness/go-pricing.json`.
- Keep model names, API names, routes, aliases, request estimates,
  `requests_unlimited`, page order, supersession links, context metadata, and
  site presentation fields in `harness/go-pricing.json`.
- Keep `high_usage`, `batch`, `requests_per_month`, and request thresholds for
  `harness/export-site-data.py`. Keep the model and route metadata used by the
  model pages.
- Move `source` and `retrieved` into each run snapshot as `url` and
  `fetched_at`.
- Move rates, tiers, and monthly Usage values from `harness/go-pricing.json`
  into run snapshots. Remove derived `peak_rates` from the price table.
- `export-site-data.py` keeps its current board policy inputs. The site reads
  each run's cost from its stored `score.go` block.
- Retire `reports/go-pricing.sha` as a recost trigger. Remove its readers and
  the marker during migration. `score.go.pricing_sha256` becomes the
  per-run price marker and hashes the raw snapshot body.

### FR-4 — Snapshot envelope and recost

- Store one snapshot file per run at
  `runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json`.
- The envelope has exactly these contract keys: `url`, `fetched_at`,
  `sha256`, and `raw_body`. `fetched_at` is a UTC timestamp. `raw_body` holds
  the exact public response body.
- Compute `sha256` and `score.go.pricing_sha256` with the existing
  `pricingSha256` function over the exact UTF-8 bytes in `raw_body`. Do not
  hash the serialized envelope.
- A run with one valid snapshot recosts only from that snapshot.
- A legacy run keeps its stored `score.go` block byte-for-byte.
  `recost.sh` logs an explicit legacy skip and exits zero.
- A run with an invalid snapshot or multiple snapshot files fails closed with
  `GO_SNAPSHOT_ERROR` and exit code 4.
- `buildScoreRecord` in `harness/score.ts` resolves the snapshot beside
  `input.artifacts/score.json` and passes its parsed pricing and raw hash to
  `recostUsage`. `grade.sh` and `rescore-doctor.sh` use this path. A rescore
  never reads current table prices for that run.
- When a legacy run is regraded, preserve its prior `score.go` block. Fail
  closed with `GO_LEGACY_COST_MISSING` and exit code 5 if the prior score has
  no `go` block.
- Do not change published ranked totals.

### FR-5 — Run-start eligibility

- Run `checkRunEligibility` before any model starts. It returns `runnable`
  only when the requested model is a priced chat model in the public snapshot
  and appears in the served list.
- Return `runnable: false` when the model leaves either catalog. Keep its
  board policy fields unchanged.
- Apply `runnable` to `batch.sh` `PIN_MODEL`, `daily-pick.ts`, and weekly batch
  selection. Automatic selection also keeps its existing `high_usage` and
  `batch` policy checks.
- A fetch failure, non-200 response, malformed envelope, empty list, missing
  or non-numeric input or output price, repeated id, negative or non-finite
  price, invalid TTL or override, or a model absent from either list stops the
  run before model invocation.
- Return `GO_RUN_PREFLIGHT_ERROR` (exit code 2) for a run-start rejection.
  The check starts no model and spends no Go usage.

### FR-6 — API fields outside recost

- Keep `cost.multipliers` in the snapshot. Ignore peak multipliers and log
  `go-catalog: ignoring cost.multipliers for model=<id>`. Use off-peak rates.
- Keep cache-write tiers in the raw snapshot. The compatibility scalar uses
  the shortest duration tier.
- Ignore `cost.audio` when normalizing chat prices.
- Ignore input-only overrides on decision models. Decision models are not
  priced or scheduled as benchmark models.

### FR-7 — Shelved card scope edits

- Edit task 1.2 from `runs_tests_track_20261127/plan.md` out of scope.
  Renumber its tasks 1.3 and 1.4 to 1.2 and 1.3. Change the title in
  `runs_tests_track_20261127/metadata.json` and both registry titles in
  `measure/tracks.md` to remove `kimi-k2.7-code`.
- Replace the false error text under tasks 1.3 and 1.4 in
  `runs_go_new_models_20261127/plan.md` with the snapshot and `runnable`
  evidence path. Keep `qwen4-max` and `longcat-2.5` in scope.
- Keep the existing `hungerg-free` and `hy4-flash-free` board rows and policy
  fields. Do not add them to new-run scope through this track.
- Keep the `claude-haiku-5-5` route blocker on
  `runs_current_4models_20261127`.
- Record the scope edits with the evidence path
  `measure/runs/go_catalog_20261203/spec-review-c1ac8b0.json`. Do not add
  catalog membership claims, status text, counts, or caveats to the shelved
  cards.

## Non-Functional Requirements

- Tests use the fixture at
  `harness/tests/meta/fixtures/go-catalog/endpoint-2026-12-04.json`.
- Tests do not access the network.
- `test:meta:logic` discovers every new test.
- No model run or Go spend occurs during catalog refresh or recost.
- Existing published ranked totals remain byte-identical.

## Acceptance Criteria

- Fixture tests cover valid normalization, chat filtering, monthly Usage,
  cache-write TTL ordering, matching context overrides, ignored fields, and
  invalid payloads.
- Run eligibility checks both catalogs before a model starts.
- Snapshot creation, score generation, and recost use the same raw snapshot
  hash.
- Legacy runs keep their `score.go` bytes during recost and regrading.
- Snapshot errors fail closed. Legacy recost skips exit zero.
- The three shelved cards receive the scope edits in FR-7.
- The ranked totals match the baseline data.

## Out of Scope

- Running a model.
- Changing board policy fields for removed models.
- Changing the published board rows or ranked totals.
- Changing benchmark criteria or ranking policy.
