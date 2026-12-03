# Implementation plan — go_catalog_20261203

Use the public Go models endpoint as the price source, store a dated snapshot
with each run, preserve historical recost results, and re-scope the shelved
cards. Do not run models or spend Go usage.

Red and Green inner loop:

- `cd harness && BENCH_META=1 npx vitest run --changed <phase_base_sha> --maxWorkers=1`

Gates:

- `cd harness && npm run test:meta:logic`
- `cd harness && BENCH_TRACK=change npm run test:meta:logic`

## Phase 1: Define and verify the catalog contract

- [ ] 1.1 Red: Add fixture-backed tests for the endpoint response shape,
  chat-only eligibility, price and Usage mapping, zero-price and null-Usage
  behavior, context overrides, ignored multipliers, cache-write tiers, and
  invalid payloads. Keep all network calls out of tests. Owner role:
  mid-red.
- [ ] 1.2 Green: Implement the minimum catalog normalization that satisfies the
  fixture tests. Preserve existing benchmark policy fields and prevent new or
  removed models from entering the batch by default. Owner role: jr-green.

## Phase 2: Pin snapshots and recost by run

- [ ] 2.1 Store the raw endpoint response with its URL and UTC date at
  `runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json` before a run uses a
  model. Make `score.go.pricing_sha256` identify the normalized prices used by
  that run. Owner role: jr-green.
- [ ] 2.2 Wire `go-cost.ts` and `recost.sh` to use the matching run snapshot.
  Fail closed when a snapshot is missing or invalid. Keep existing score files
  unchanged. Compare ranked totals before and after. Owner role: jr-green.

## Phase 3: Re-scope shelved run cards

- [ ] 3.1 Update the three shelved plans with listed-and-priced results from
  the 2026-12-04 endpoint snapshot. Keep absent models in history and remove
  them from new-run scope. Do not run models. Owner role: jr-green.

## Phase 4: Review and closeout

- [ ] 4.1 Run Review A for catalog mapping, snapshot provenance, historical
  recost behavior, and shelved-card scope. Resolve findings through tests and
  implementation changes. Owner role: review-a.
- [ ] 4.2 Close and archive the track. Record the final commit and evidence
  paths in the registry and closeout artifact. Owner role: closeout.
