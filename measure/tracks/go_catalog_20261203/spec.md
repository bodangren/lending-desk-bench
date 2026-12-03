# Refresh the OpenCode Go catalog from the public models endpoint — go_catalog_20261203

## Overview

The public OpenCode Go models endpoint becomes the price source for new runs:
`GET https://opencode.ai/inference/go/v1/models`. The endpoint needs no key.
Each run stores a dated snapshot of the response with its artifacts. A run uses
the prices from its own snapshot when recosting.

The catalog contains chat, decision, and embedding models. Only `type: "chat"`
models can become benchmark candidates. A model that leaves the live list stays
available to history and recosting. It cannot enter a new run.

## Definitions

- **Live catalog:** the response from the public Go models endpoint.
- **Run snapshot:** the raw endpoint response with its source and UTC retrieval
  date, stored at `runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json`.
- **Priced model:** a chat model with input and output price values in its
  snapshot.
- **Historical model:** a model retained to resolve an existing run, including
  a model absent from the live catalog.
- **Candidate:** a live chat model whose benchmark `high_usage` and `batch`
  policy fields both permit scheduling.

## Functional Requirements

### FR-1 — Public catalog source

- Fetch `https://opencode.ai/inference/go/v1/models` with an unauthenticated
  `GET`.
- Parse the `{ "object": "list", "data": [...] }` response.
- Reject an invalid response shape and an item without a string `id` or `type`.
- Include only `type: "chat"` entries in the priced candidate catalog.
- Keep decision and embedding entries in the raw snapshot, but do not price or
  schedule them as benchmark models.
- Record the endpoint URL and UTC retrieval date with each snapshot.

### FR-2 — Price and policy mapping

- Map `cost.text.input.price` to `rates.input`.
- Map `cost.text.input.cache.read` to `rates.cacheRead`; use zero when absent.
- Map numeric `cost.text.input.cache.write` to `rates.cacheWrite`.
- For an object-valued cache-write rate, map the shortest-TTL tier to
  `rates.cacheWrite`. Keep every tier in the raw run snapshot.
- Map `cost.text.output.price` to `rates.output`.
- Keep all endpoint prices in USD per million tokens. `go-cost.ts` multiplies
  each usage field by its matching `GoRates` value, divides by one million,
  and rounds USD to six decimal places.
- Collect the context thresholds from input and output `overrides`. Create one
  `tiers` entry per threshold, starting with the base rates. Apply input price
  and cache rates from the input override. Apply output price from the output
  override. Keep base rates for fields without a matching override.
- Store each threshold as `tiers[].inputTokensAbove`. Keep the current selector:
  it compares the threshold with input plus cache-read and cache-write tokens.
- Map `go.monthly_usage.go` to `monthly_usage_usd`. Preserve `null` when the
  endpoint returns `null`. Do not treat a null monthly value as a zero price.
- Compute `monthly_pct` from `monthly_usage_usd` when it is positive. Return
  `null` when the value is null or zero.
- A zero input and output price remains a zero-price model, including when
  `go.monthly_usage` is null.
- The endpoint defines neither `high_usage` nor `batch`. Keep these policy
  fields separate from price conversion. Preserve them for known models.
- New models use `high_usage: false` and `batch: false`. A separate reviewed
  policy change can set them. A historical model absent from the live list has
  both fields false.
- Keep request estimates, aliases, provider routes, and page order as local
  benchmark metadata. Do not infer them from API price or Usage values.

### FR-3 — API fields outside the current recost table

- Store the full response, including `cost.multipliers`, `overrides`, and
  cache-write tiers, in each run snapshot.
- Do not apply `cost.multipliers` during recosting. Keep the current
  off-peak-rate convention for `deepseek_rate`; do not apply a clock-dependent
  factor to a stored score.
- Apply context `overrides` through the existing `GoRates` tier representation
  and selector.
- Use the shortest-TTL cache-write tier for the scalar `cacheWrite` rate. The
  recost input has one cache-write token count and no TTL breakdown.

### FR-4 — Snapshot and recost

- Create the dated raw catalog snapshot under the run's `artifacts` directory
  before the run uses a model.
- Compute the normalized pricing hash from the normalized price data used by
  that run. Store that hash in `score.go.pricing_sha256`.
- Make `go-cost.ts` recost a run from its own snapshot, not from the latest
  catalog.
- Keep `recost.sh` run-specific. A missing or invalid run snapshot must not
  silently fall back to the current catalog.
- Keep existing stored `score.json` bytes and their `go` blocks unchanged.
  Do not recost legacy runs as part of catalog refresh.
- Preserve published ranked totals.
- Keep removed models in historical run snapshots and recost records. Do not
  schedule a removed model in a new run.

### FR-5 — Shelved run-card scope

Re-scope the three shelved cards using the endpoint response retrieved on
2026-12-04. State whether each named model is listed and priced. Do not run
models or spend Go usage.

- `runs_current_4models_20261127`: `deepseek-v4.1-flash`,
  `gpt-6-luna`, `minimax-m3.1-flash`, and `claude-haiku-5-5` are listed
  chat models with prices.
- `runs_tests_track_20261127`: `glm-5.3-flash`, `mimo-v2.6-flash`, and
  `qwen3.8-flash` are listed chat models with prices. `kimi-k2.7-code` is
  absent from the list and has no live price.
- `runs_go_new_models_20261127`: `qwen4-max` and `longcat-2.5` are listed
  chat models with prices. `hungerg-free` and `hy4-flash-free` are absent
  from the list and have no live prices. The listed `hy4-flash` id is a
  distinct model.

## Non-Functional Requirements

- Tests use a committed fixture snapshot. Tests do not call the network.
- Catalog refresh and recost do not call a model or consume Go usage.
- No credential is required or sent to the endpoint.
- Historical `score.json` files remain byte-identical during this track.

## Acceptance Criteria

- Fixture tests cover the response envelope, chat filtering, all price mappings,
  null monthly Usage, zero-price models, overrides, multipliers, and object
  cache-write tiers.
- A new run stores the dated raw catalog response and recost uses that run's
  snapshot.
- Existing stored `score.json` files remain unchanged, and published ranked
  totals remain unchanged.
- Each shelved card records the live-list and price result for its models.
- No model run or Go spend occurs.

## Out of Scope

- Running any model.
- Changing benchmark scores, criteria, or ranking policy.
- Changing published ranked totals.
- Adding models to the batch policy without a separate reviewed policy change.
- Rewriting historical score records.
