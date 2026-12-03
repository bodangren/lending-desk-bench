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
- **Served list:** the model ids in the current
  `reports/go-served-<week>.txt`, written by the existing
  `opencode models --standalone` path. Parse only `opencode-go/<id>` lines.
  This file is the sole served-list source.
- **Console catalog inventory:** ids returned by `fetchCatalogIds` in
  `harness/go-cost.ts`. `catalogDiff` compares this inventory with the pricing
  table. It is not the served list.
- **Run snapshot:** the raw public endpoint body and its envelope, stored at
  `runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json`.
- **Matching run snapshot:** the single valid snapshot file in the run's
  artifact directory. No other run's snapshot or latest catalog can match it.
- **Legacy run:** a run whose artifact directory has no `go-catalog-*.json`
  snapshot and which does not meet the post-cutoff Go-run rule.
- **Post-cutoff Go run:** a run whose `execution-identity.json` identifies
  `route` as `opencode-go` and whose `started_at` is later than
  `GO_CATALOG_REQUIRED_AFTER`. Set this constant to the UTC committer
  timestamp of the Green implementation commit that activates preflight.
- **Published ranked totals:** the model and arm totals in
  `docs/assets/data/benchmark.json` at baseline commit
  `6000294f53121a86651186fb751e57de2b0a0ebd`.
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
  catalog inventory. Do not use its ids as the served list.
- Export
  `fetchPublicCatalog(fetchImpl: typeof fetch = fetch, delaysSeconds: number[] = [5, 15]): Promise<{ rawBody: string; fetchedAt: string }>`
  from `harness/go-cost.ts`. It performs an unauthenticated GET, reads
  `response.text()`, and shares the existing retry policy.
- Define `NormalizedGoCatalog` as
  `{ models: Record<string, GoRunModel>; rejected: Array<{ id: string; reason: string }> }`.
  Define `GoRunModel` with `rates: GoRates`, `tiers: GoRates[]`, and
  `monthly_usage_usd: number | null`.
- Define `GoRunPricing` as
  `{ models: Record<string, GoRunModel>; deepseek_rate: string }`.
- Define `RecostInput` as the union
  `{ source: "snapshot" | "legacy"; pricing: GoRunPricing; sha256: string }`
  or `{ source: "unmapped"; pricing: null; sha256: null }`.
- Define `EligibilityResult` as
  `{ runnable: boolean; reason: string | null }`.
- Export `parsePublicCatalog(rawBody: string): NormalizedGoCatalog` from
  `harness/go-catalog.ts`. It validates the envelope, normalizes valid models,
  and logs rejected model rows.
- Parse the public `{ "object": "list", "data": [...] }` response.
- Store decision and embedding entries in the raw snapshot. Only chat entries
  with numeric, finite, non-negative input and output prices are priced models.
- Reject a malformed envelope or repeated id as a whole-catalog error.
- Reject only the affected model for a malformed item or invalid price, TTL,
  or override.
  Log `go-catalog: rejecting model=<id> reason=<reason>` and normalize other
  valid models. Use `id=<unknown>` when the item has no string id.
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

- Keep `rates`, `peak_rates`, `tiers`, and `monthly_usage_usd` in
  `harness/go-pricing.json` as frozen legacy data. Do not edit these fields
  after this track lands.
- New runs use only their run snapshot for prices. The frozen table supports
  legacy-compatible helpers and free-model detection.
- Regrade preserves a prior legacy `score.go` block. It does not recalculate
  that block from the frozen table.
- `tests/meta/go-cost.test.ts` continues to read the frozen rates,
  `monthly_usage_usd`, tiers, and `patchScoreGo` values.
- `daily-pick.ts` `freePrice` checks the public catalog file for an explicit
  zero price. If the public file has no model entry, it checks the frozen
  table.
- `export-site-data.py` keeps frozen table metadata and board policy fields.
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
- New snapshots use `url` and `fetched_at`. The published
  `pricing.source` and `pricing.retrieved` fields use those values from the
  valid run snapshot with the greatest `fetched_at` across
  `runs/*/artifacts/go-catalog-*.json`. If no valid snapshot exists, they
  retain the frozen table's `source` and `retrieved` values.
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
- A legacy run with a prior score keeps its stored `score.go` block
  byte-for-byte during regrade. `recost.sh` logs an explicit legacy skip and
  exits zero.
- A run with no snapshot and no prior score gets a `go` block with
  `unmapped: true` and exits zero unless it is a post-cutoff Go run. Set its
  `pricing_sha256`, `usd`, `monthly_usage_usd`, `monthly_pct`, and `rate` to
  `null`; do not read the frozen table.
- A post-cutoff Go run without a snapshot returns `GO_SNAPSHOT_REQUIRED` and
  exit code 4.
- A run with an invalid snapshot or multiple snapshot files fails closed with
  `GO_SNAPSHOT_ERROR` and exit code 4.
- `recostUsage(usage: TokenUsage, model: string | undefined, loaded: RecostInput): GoCost`
  receives an explicit price source. Snapshot prices never fall back to the
  frozen table.
- `buildScoreRecord` in `harness/score.ts` reads an existing
  `input.artifacts/score.json` before writing. It carries the prior `go` block
  into the new score when the run is legacy.
- `score.ts` writes the complete score to a temporary sibling file. It moves
  that file to `score.json` only after scoring succeeds. A failure leaves the
  prior score file unchanged.
- `grade.sh` does not redirect stdout into `score.json`. It propagates score
  exit code 4 for `GO_SNAPSHOT_ERROR` or `GO_SNAPSHOT_REQUIRED` and exit code 5
  for `GO_LEGACY_COST_MISSING`.
- Add `score.json` and every `go-catalog-*.json` to the existing
  `regrade-run.sh` copy-back list. Preserve all existing list entries.
  Copy these files from `artifacts.prev-<stamp>` into the new artifacts
  directory before grading.
  It restores the complete prior artifacts directory on any nonzero grade
  exit or invalid score. It preserves the grade exit code.
- `rescore-doctor.sh` uses the same snapshot and legacy rules. A rescore never
  reads current table prices for a run with a snapshot.
- `GO_LEGACY_COST_MISSING` with exit code 5 applies only when a legacy run has
  a prior score without a `go` block.
- Do not change published ranked totals.

### FR-5 — Run-start eligibility

- `run.sh` runs
  `npx tsx go-catalog.ts preflight --model <id> --run-dir <dir> --served-file <path>`
  before a Go model call. It passes
  `reports/go-served-<week>.txt` as the served file. The CLI fetches the public
  catalog once for that run, checks both lists, and writes the run snapshot.
  `run.sh` starts the model after the CLI succeeds.
- The CLI returns `GO_RUN_PREFLIGHT_ERROR` with exit code 2 before any model
  call if the fetch, requested-model validation, eligibility check, or snapshot
  write fails.
- `batch.sh` adds no fetch of its own. Its Go runs use the `run.sh` preflight.
- Automatic batch list selection reads
  `reports/go-public-catalog-<week>.json` and
  `reports/go-served-<week>.txt`. If the public catalog file is absent, it
  skips Go candidates with the named non-runnable log line.
- `cron-daily.sh` replaces its existing catalog fetch with the public catalog
  read and writes `reports/go-public-catalog-<week>.json`. Keep its existing
  `opencode models --standalone` served-list path. Add no second catalog
  request. `daily-pick.ts` reads the public file through
  `--public-catalog <path>` and the sole served list through `--served <path>`.
- `batch.sh --dry-run` performs no catalog fetch and writes no run snapshot.
- Export `checkRunEligibility(modelId: string, catalog: NormalizedGoCatalog,
  servedIds: Set<string>): EligibilityResult` from `harness/go-catalog.ts`.
  It returns `runnable: true` only for a valid priced chat model present in
  the public catalog and served-list file.
- Return `runnable: false` when the model leaves either catalog. Keep its
  board policy fields unchanged.
- Apply `runnable` to Go `PIN_MODEL`, `daily-pick.ts`, and weekly batch
  selection, including `FORCE=1`. Automatic selection also keeps its existing
  `high_usage` and `batch` checks. The Ark `PIN_MODEL` route bypasses Go
  preflight.
- List selection skips a non-runnable model and logs
  `go-catalog: skipping non-runnable model=<id> reason=<reason>`. Its board
  row and policy fields remain unchanged.
- A malformed envelope, a failed fetch, an empty list, or a requested model
  with a missing or invalid price, TTL, or override rejects that Go run.
- An invalid price, TTL, or override on another model rejects only that model.
  The run proceeds if the requested model is valid and runnable.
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
  `runs_go_new_models_20261127/plan.md` with the exact run-start eligibility
  and snapshot path text in plan task 3.2. Keep `qwen4-max` and `longcat-2.5`
  in scope.
- Keep the existing `hungerg-free` and `hy4-flash-free` board rows and policy
  fields. Do not add them to new-run scope through this track.
- Keep the `claude-haiku-5-5` route blocker on
  `runs_current_4models_20261127`.
- Record the scope edits with
  `measure/runs/go_catalog_20261203/spec-review-c1ac8b0.json`. Use
  `measure/runs/go_catalog_20261203/spec-review-6000294.json` as the evidence
  for the exact replacement wording. Do not add catalog membership claims,
  status text, counts, or caveats to the shelved cards.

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
