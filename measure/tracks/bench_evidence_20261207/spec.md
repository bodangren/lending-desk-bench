# Bench evidence file and standing routine — bench_evidence_20261207

Author model: opencode-go/muse-spark-1.3-contributor

## Overview

The bench publishes one evidence file, `docs/assets/data/evidence.json`, on
`main`. The picker in advantage-pr reads only this file from this repository.
The file carries batch scores and real-work results by role type, with model
identity, effort, suite revision, and dates.

The track also rewrites the standing routine: the daily job, the session
instructions that invoke it, and the README method section. A design note
for the head-to-head ratings (part C) closes the track.

The track runs no model and spends no Go usage for part A. Part A uses only
data already on disk.

Card: `~/Desktop/advantage-pr/measure/sets/pm_orch_20261206.bench-card.md`
(sent 2026-12-07). Shared decisions: `pm_orch_20261206.md`, section
"Shared Decisions". Due dates: part A 2026-12-09, part B 2026-12-11,
part C 2026-12-20.

## Dependencies and order

This track shares files with two open tracks. `go_catalog_20261203`
(Phase 5 regrades the scores that part A reads; it also changes the catalog
step of `harness/cron-daily.sh`). `site_prose_20261206` (changes
`harness/cron-daily.sh` and `harness/export-site-data.py`, whose outputs part
A reads). The registry `dependencies` list in `metadata.json` stays empty
because this track takes no other track's output as its v1 input; the order
rules below carry the dependency instead (the revision brief forbids edits
to `metadata.json`).

- Part A v1 reads scores as of its export. A later `go_catalog` regrade
  becomes regraded-state input to a later evidence revision, never to v1.
- Part B Green rebases on latest `main` before touching the shared files
  (`harness/cron-daily.sh`, `harness/export-site-data.py`), and keeps each
  shared-file change in its own commit so the other tracks can rebase.

## Governed files

The track may change these files. It changes no other file outside `measure/`.

New files:

- `docs/assets/data/evidence.json` (published output)
- `harness/export-evidence.py` (the exporter; Python 3 standard library only)
- `harness/watch-catalog.py` (the watch module; Python 3 standard library
  only; run by the exporter and the daily job)
- `harness/standing-routine.md` (the routine text; the invoked text itself,
  see FR-9)
- `measure/tracks/bench_evidence_20261207/design-note-ratings.md` (part C note)

Changed files:

- `harness/cron-daily.sh` (the daily job follows the routine; its header
  comment is one of the two routine invokers; its `PUBLISH_ALLOW` near
  line 90 gains `docs/assets/data/evidence.json`)
- `harness/daily-pick.ts` (the pick widens from one served Go id to the
  routed list; the served-Go-id-plus-policy-row requirement is retired)
- `harness/model-guide/review-run.sh` and `harness/model-guide/review-set.ts`
  (the review-set step of the routine)
- `README.md` (the "Public results site" method section and the "Daily model
  schedule" link, the second routine invoker)
- `harness/tests/meta/evidence-file.test.ts` (part A gate test)
- `harness/tests/meta/standing-routine.test.ts` (part B gate test)
- `harness/tests/meta/fixtures/evidence/` (fixture inputs for the exporter
  tests; fixtures only, never live files)

Read-only inputs (the exporter reads them; this track never writes them):

- `docs/assets/data/benchmark.json`, `docs/assets/data/tracks.json`,
  `docs/assets/data/review.json`
- `docs/assets/data/real-work.json` (the committed real-work analysis
  output; the exporter makes no second analysis of the logs)
- `harness/model-guide/routes.json` (family per route) and the committed
  public-catalog snapshot `reports/go-public-catalog-<week>.json`
  (canonical ids); together they are the on-disk serving catalog for part A,
  which makes no network call

## Definitions

- **Evidence file:** `docs/assets/data/evidence.json`, schema `bench-evidence/1`.
- **Publication:** one revision of the evidence file. Written to a temp name
  and renamed, so a reader never sees a mix of two revisions.
- **Routed model:** one entry of the key `allowedRoutes` in
  `~/.config/ra-quota/routes.json` (read-only source).
- **Role type:** `build` (coder, green), `tests` (red), `review` (review-a,
  review-b, review-c, adversarial, spec-review), `acceptance` (phase and
  final acceptance), `record` (record, small), `strategy`.
- **Area:** `batch` or `real_work`.
- **Row:** one model, one effort, one role type, one area.
- **Counted row:** a row that meets the count rule of FR-2.
- **Request file:** `~/Desktop/advantage-pr/measure/reports/bench-requests.json`
  (read-only; absent until advantage-pr publishes it).
- **Failed read:** a missing file, a file that is not JSON, or a JSON file
  that misses the envelope key the exporter reads.

## Round 2 findings fixed by this spec

Each finding below comes from round 2 of
`~/Desktop/advantage-pr/measure/archive/pm_orchestration_20261206/spec-review.md`.
The spec fixes each one before its own review.

- **F1 (malformed row):** a missing field must not silently keep or drop a
  promotion. Fix: FR-1 validation and the FR-2 count rule. A source row that
  misses a required field is excluded from the new revision. Its
  model/effort/role row becomes `counted: false` with a `not_counted_reason`
  that names the defect. The exporter never carries a stale counted score
  forward over a malformed input. A review row counts only when every run
  carries `blocker_recall` and `false_claims`. Three pass objects never
  qualify a reviewer by themselves: a batch review row counts only with
  per-run recall and false-claim values.
- **F2 (model identity collision):** equal model strings across providers must
  not merge, and one stored effort must not cover another. Fix: FR-2 identity
  rule and the FR-2 suite-to-role-type table. Rows are keyed by
  `(model.key, model.canonical_id, effort, role_type, area)` plus the sorted
  routes list, so two providers with null ids still give two rows. The
  `unrecorded` effort rule applies to every area and every suite, including
  unsuffixed review routes.
- **F3 (suite change, regrade, withdrawal):** an old score must not survive a
  suite change, and a regrade must not double-count. Fix: FR-2 revision
  sources and FR-3 run states. `suites[]` carries the hash of each suite. A
  regrade keeps `run_id` and replaces the score with state `regraded`. A run
  on an old suite revision is `withdrawn`, never deleted without a mark.
  When no counted run remains for a row, the row becomes `counted: false`
  with a reason.
- **F4 (Red, record, small evidence; build vs bugfix):** every role type needs
  a named source, and build and bugfix scores need a rule. Fix: the FR-2
  table and FR-4. The tests suite feeds the `tests` role type as its own
  rows (Red test-writing); a test-writing score never publishes as `build`.
  The bugfix and change suites feed the `build` role type as separate rows
  per suite id. The picker never averages across suites. `real_work` rows
  exist for `build`, `tests`, `record`, and `acceptance`. Checker rows are
  separate from producer rows.
- **F7 (freshness and publication boundary):** a partial publication must not
  mix revisions, and a failed read must not retire a working route. Fix: FR-1
  publication rule. One run ends in at most one new revision, written
  atomically. A failed catalog or source read publishes nothing and keeps the
  last good revision. A renamed catalog envelope is not an empty list. An
  empty routed list yields `counted: false` rows with a reason, never deleted
  rows.
- **F13 (request answers):** an old score must not acknowledge a new request,
  and an unservable request must not hang. Fix: FR-6. Each request
  `{id, model_key, effort, role_type, requested_at}` gets `{id, state, date,
  reason}` with state `scored`, `scheduled`, or `skipped`. `scored` needs a
  counted row with a newer `evidence_date` for that exact model, effort, and
  role type. The check matches request date, not only presence. Until the
  request file exists, `"requests": []`.

## Functional Requirements — Part A (evidence file v1)

### FR-1 — File shape and publication

- Top-level keys are exactly: `schema`, `revision`, `published_at`,
  `bench_commit`, `suites`, `rows`, `requests`, `ratings`.
- `schema` is `"bench-evidence/1"`. A field removal or rename gets a new
  schema number.
- `revision` is a whole number. It rises by 1 with each publication. The
  first publication (no previous file) is revision 1.
- `published_at` is the ISO time of the publication. It comes from the
  exporter `--clock` override (FR-12); tests pin it.
- `bench_commit` is the `HEAD` commit at export time. A dirty tree (any
  uncommitted change in the repository) is an error: exit 2, nothing written.
- `suites` holds one entry per batch suite (build, bugfix, tests, change,
  review, docs-and-ops) with `id`, `revision`, and `hash` of the suite
  content. `suites[].hash` is the sha256 over the normalized JSON of the
  suite's scored input slice: the suite's model entries with their scores,
  repeats, and fixture revisions, plus the suite scoring weights. Any
  scored-content change alters the hash.
- `ratings` is `[]` in v1.
- Atomic publication: the exporter writes to a temp name and renames.
- Validation: a source row that misses a required field (FR-2) is excluded.
  Its row becomes `counted: false` with a `not_counted_reason` that names
  the defect (fix for F1).
- A failed source or catalog read publishes nothing. The last good revision
  stays live (fix for F7).
- A renamed catalog envelope is not an empty list: when the exporter cannot
  find the envelope key it reads (`allowedRoutes` for the routed list), the
  read failed and the exporter publishes nothing.
- An empty routed list (key present, zero entries) yields `counted: false`
  rows with `not_counted_reason` `"no evidence"`, never deleted rows.
- The exporter reads the previous evidence file (`--previous`) to keep
  `withdrawn` marks, to raise the revision, and to keep a stored
  `canonical_id` when a model leaves a catalog.

### FR-2 — Row identity, the count rule, and the suite table

- One row is one model, one effort, one role type, one area.
- `model.key` is lower case, with no provider and no effort. Derivation from
  a route string (per `harness/model-guide/real-work.ts`): strip at the
  first `" ("` (free-text note), remove `[1m]`, split at `#` (the variant
  becomes the effort; a route with no variant is `"unrecorded"`), drop the
  provider prefix (text before the first `/`), lower-case the rest.
- `model.canonical_id` and `model.family` come from the serving catalog.
  Both are `null` when no catalog gives one. The file keeps the stored value
  when a model leaves a catalog.
- Rows are keyed by `(model.key, model.canonical_id, effort, role_type,
  area)` plus the sorted routes list. Equal keys with different canonical
  ids never merge. Two providers that serve the same key with null ids still
  give two rows, because their routes differ (fix for F2).
- `model.routes` lists each route that produced the evidence, as
  `<provider>/<model>`.
- `effort` is `high`, `medium`, `low`, `xhigh`, or `"unrecorded"`.
  Evidence at one effort never counts for another effort. The `unrecorded`
  rule covers every area and suite (fix for F2).
- `role_type` is `build`, `tests`, `review`, `acceptance`, `record`, or
  `strategy`. The mapping from job roles is: build covers coder and green;
  tests covers red; review covers review-a, review-b, review-c, adversarial,
  and spec-review; acceptance covers phase and final acceptance; record
  covers record and small.
- The suite-to-role-type table (fix for F4):

  | Suite (input) | Role type |
  | --- | --- |
  | build (`benchmark.json` models) | build |
  | bugfix (`tracks.json` bugfix) | build |
  | change (`tracks.json` change) | build |
  | tests (`tracks.json` tests) | tests |
  | review (`review.json`) | review |
  | docs-and-ops (`tracks.json` docs-and-ops) | build |

  Acceptance, strategy, and record have no batch suite in v1; they get
  `real_work` rows or no-evidence rows. A test-writing score never publishes
  as `build`.
- `area` is `batch` or `real_work`.
- The count rule. A batch row is `counted: true` only when all hold:
  `ranked` is true, `trust.rankable` is true, and `repeats.n >= 1` (at
  least one recorded run). A review row is `counted: true` only when, in
  addition, every run carries `blocker_recall` and `false_claims`. A
  real-work row is `counted: true` only when the merged count reaches
  `MIN_COUNT` (5, per `harness/model-guide/real-work.ts` `qualifies()`):
  producer tasks `>= 5`, gate runs `>= 5`, with a non-null rate value. Any
  other row is `counted: false` with a `not_counted_reason` (fix for F1).
- Required fields of a source row. A batch model entry must carry `id`,
  `score.total`, `ranked`, `trust.rankable`, `repeats` (`n`, `runs`,
  `median`, `worst`), `fixture_revision`, and `usage` (`input`, `output`,
  `cacheRead`, `cacheWrite`); a regraded entry must also carry
  `sources.regrade`; a review run must also carry `blocker_recall` and
  `false_claims`. A real-work entry must carry `model`, `kind`, `routes`,
  `roles`, and `tasks` (producer) or `runs` (gate) with its rate fields.
  A row that misses a required field is excluded per FR-1 (fix for F1).
- `counted` is `true` when the row meets the count rule, else `false` with a
  `not_counted_reason`.
- `evidence_date` is the newest run or task date in the row, never the
  export time.
- A `counted: false` `"no evidence"` row carries: `model` (key,
  canonical_id, family as known, nulls allowed), `effort` `"unrecorded"`,
  the covered `role_type`, `area` `"batch"`, `suite` null, `evidence_date`
  null, `routes` `[]`, `counted` false, `not_counted_reason` `"no evidence"`,
  and null tokens.

### FR-3 — Batch rows

- A batch row adds `suite` (`id`, `revision`), `runs`, `n`, `worst`, `median`.
- Each run holds `run_id`, `date`, `score`, `state`, and `tokens`.
- The suite revision of a run comes from its `fixture_revision`
  (`benchmark.json` models, `tracks.json` models); the global
  `FIXTURE_REVISION` in `harness/revisions.ts` (2) names the current
  revision. The regrade marker is `sources.regrade` in `benchmark.json`.
  The `run_id` source is `repeats.runs` (`benchmark.json`) and the
  `run_id` fields (`tracks.json`).
- `state` is `counted`, `regraded`, or `withdrawn`.
- A regrade keeps `run_id` and replaces the score. The state is `regraded`.
- A run on an old suite revision is `withdrawn`, never silently deleted.
  Withdrawn runs are excluded from `n`, `worst`, and `median`. When no
  counted run remains, the row becomes `counted: false` with a reason
  (fix for F3).
- A review row adds `blocker_recall` and `false_claims` for each run.
  A review row without per-run recall and false-claim values is not counted
  (fix for F1).
- `tokens` is always `{input, output, cache_read, cache_write}`, mapped from
  `usage` (`input`, `output`, `cacheRead`, `cacheWrite`).
- An uncomputable value is `null`, never 0.
- The bugfix and change suites feed the `build` role type as separate rows
  per suite id. The tests suite feeds the `tests` role type. No row averages
  across suites (fix for F4).

### FR-4 — Real-work rows

- The exporter reads the committed `docs/assets/data/real-work.json`
  analysis output as its `real_work` source. It makes no second analysis of
  the logs (fix for the card rule "the picker makes no second analysis").
  The live outcome input dir
  (`~/.local/share/lending-desk-bench/model-guide/input/`, refreshed by
  `ingest.sh`) is the runtime source for the daily job's refresh; the tests
  use fixture copies only.
- `real-work.ts` merges efforts in one row (routes carry `#variant`;
  `routeCounts` per route). The exporter splits one merged row into one
  evidence row per effort variant found in its routes (`#high`, `#medium`,
  `#low`, `#xhigh`; a route with no variant is `"unrecorded"`). Each split
  row carries the merged aggregates with `routes` limited to that effort's
  routes; the counted flag follows the merged count against `MIN_COUNT`.
- The real-work analysis publishes only the scalar `tokens_per_accepted`,
  not four classes. A real-work row carries `tokens_total` (the sum over the
  known tasks only: `tokens_per_accepted` times accepted) and `tokens`
  `{input, output, cache_read, cache_write}` all null with the reason
  `"real-work source has no class split"`.
- Field sources: `known` counts tasks with a gate verdict (`pass` plus
  `fail`; `error` and `no_result` are excluded). `gate_runs` is `runs`.
  `provider_errors` is `error`. `window.from` is `source.read_date` and
  `window.to` is `source.export_date` of the `real-work.json` source block.
- A real-work row adds `window` (`from`, `to`), `tasks`, `known`,
  `accepted`, `first_round_accepted`, `rework_rounds`, `gate_runs`,
  `escapes`, `provider_errors`, `tokens_total`, and `tokens`.
- `real_work` rows exist only for `build`, `tests`, `record`, and
  `acceptance` role types. Outcome-role mapping: red goes to `tests`;
  green and coder go to `build` (producer rows); review-a, review-b,
  review-c, adversarial, and spec-review go to `review` (checker rows);
  acceptance, phase-acceptance, and final-acceptance go to `acceptance`
  (checker rows); record and small go to `record` (checker rows, when the
  outcomes carry them). Checker rows are separate from producer rows.
- Strategy takes no row in v1: no batch suite maps to it, and the outcome
  export carries strategy only merged inside producer role lists (for
  example `["green", "strategy"]`), which cannot be attributed to strategy
  tasks alone. Coverage for `strategy` is a no-evidence row. FR-4 states no
  batch-row rule for `tests` (that mapping lives in the FR-2 table) and no
  outcome-export mapping for `strategy`.
- Task evidence for `record` and `acceptance` comes from this machine's
  outcome export, never from batch scores (fix for F4).

### FR-5 — Coverage

- For each routed model and each role type: one row or more, or one
  `counted: false` row with `not_counted_reason` `"no evidence"` in the
  FR-2 no-evidence shape.
- No gap is filled with a nearby model. One score says nothing about another
  kind of work.
- In tests, coverage reads a fixture copy of the routes file, never
  `~/.config/ra-quota/routes.json` (NFR-2).

### FR-6 — Requests

- Until the request file exists, `"requests": []`.
- After it exists, each `{id, model_key, effort, role_type, requested_at}`
  request gets `{id, state, date, reason}`.
- `state` is `scored`, `scheduled`, or `skipped`.
- The reference date is `requested_at`. `scored` needs a `counted: true`
  row with a newer `evidence_date` for that exact model, effort, and role
  type; any area (`batch` or `real_work`) and any suite may match. The
  `date` of a `scored` answer is the matching row's `evidence_date`.
- `scheduled` carries the next routine run date: the daily-job schedule
  once the timer path resumes, else the next launched run.
- `skipped` carries the exporter rule name as reason: unknown model key,
  unknown effort, unknown role type, or no evidence with no run scheduled.
- A malformed request file (bad JSON or wrong shape) is a failed read:
  the exporter exits 2 and publishes nothing.
- A model the daily pick cannot take today still gets an answer (fix
  for F13).

### FR-7 — Ratings in v1

- `ratings` is `[]` in v1.
- The part C format is fixed now for forward compatibility. Each entry holds
  `model.key`, `effort`, `role_type`, `rating`, `interval` (`low`, `high`),
  `duels`, and `window` (`from`, `to`).

### FR-8 — Quality evidence scope

- Quality evidence covers every routed model, not only Go models.
- Cost lives with the picker, never in a rating.
- Token counts are published so cost can be recomputed when an allowance
  changes. A changed allowance changes no stored score.

### FR-12 — Exporter interface

- Usage: `python3 harness/export-evidence.py --out <path> [--previous
  <path>] [--clock <ISO-8601>] [--bench-commit <sha>] [--benchmark <path>]
  [--tracks <path>] [--review <path>] [--real-work <path>] [--routes
  <path>] [--catalog <path>] [--requests <path>]`.
- Defaults point at the repo inputs named in Governed files and FR-1 to
  FR-6. `--clock` defaults to the current UTC time. `--bench-commit`
  defaults to `git rev-parse HEAD` at export time.
- Env seams follow the `BENCH_DAILY_*` / `INGEST_*` convention:
  `BENCH_EVIDENCE_OUT`, `BENCH_EVIDENCE_PREV`, `BENCH_EVIDENCE_CLOCK`,
  `BENCH_EVIDENCE_COMMIT`, `BENCH_EVIDENCE_BENCHMARK`,
  `BENCH_EVIDENCE_TRACKS`, `BENCH_EVIDENCE_REAL_WORK`,
  `BENCH_EVIDENCE_ROUTES`, `BENCH_EVIDENCE_CATALOG`,
  `BENCH_EVIDENCE_REQUESTS`. An explicit flag beats its env seam.
- Exit codes: 0 means a new revision was written; 3 means no content change,
  nothing written, reason on stdout; 2 means a usage error, a bad input, a
  failed read, or a dirty tree; 1 means an internal error.
- Plans 1.3 and 1.4 run the exporter against fixture dirs only (NFR-2).

## Functional Requirements — Part B (standing routine)

### FR-9 — The routine text and its followers

- The routine text lives at `harness/standing-routine.md`. It is itself the
  invoked text: the repository survey found no tracked session-instructions
  file (the root `AGENTS.md` holds only the test workflow; no tracked file
  except `README.md` and `tech-debt.md` names the daily job). Its two
  invokers are the `harness/cron-daily.sh` header comment and the README
  "Daily model schedule" link; both point at the routine file.
- The daily job, the two invokers, and the README method section all follow
  the routine text.
- The routine holds these steps:
  1. Evidence by role type for each routed model, from the routed list and
     the request file, with review sets as a routine step
     (`harness/model-guide/review-run.sh`, `harness/model-guide/review-set.ts`).
  2. The availability/allowance watch from the public catalogs
     (`harness/watch-catalog.py` over the catalog fetch output): new model,
     left model, new/ended free offer, changed allowance, newer model in a
     routed family. A new or changed model enters the next pick. Scores
     keep their tokens. A changed allowance changes no stored score.
  3. The real-work area from this machine's outcome export (the live outcome
     input dir, read-only).
  4. One publication per run: a new revision if and only if file content
     changed. A watch event that matters always changes file content: a new
     routed model adds a `counted: false` `"no evidence"` row; a left model
     marks its rows `counted: false` with a reason that names the
     departure; an allowance change with no row change means no publication,
     with the reason recorded in the day record.
  5. The daily budget in percent of each subscription used, with the README
     stop rule: stop batches above 80 percent on the Go weekly and monthly
     windows.
- A batch for a non-Go route runs through the same provider path the bench
  already uses for non-Go models: `harness/run.sh <provider> <model>
  <arm> <run-id>`. The served-Go-id-plus-policy-row requirement in
  `harness/daily-pick.ts` is what Green retires.
- The routine names each retired step it replaces (read against the current
  job before the routine was written):
  1. The Go-only pick: `select_model()` in `harness/cron-daily.sh` picks one
     served Go id through `harness/daily-pick.ts` with the `--served`
     go-served list, and `batch.sh --model` pins one priced model from
     `harness/go-pricing.json`.
  2. The scoreless-run skip: `publish_none_exit` exits 3 on `"no docs
     change"`, so a run with no docs change publishes nothing.
  3. The multi-file site-data set as the standing record:
     `publication_path_set` with the `PUBLISH_ALLOW` multi-path set as the
     record of standing work, replaced by the single evidence file revision
     (site data still publishes through the same job).
  The Go hand-kept price copy (README: add a price to
  `harness/go-pricing.json`) is not retired here; it belongs to
  `go_catalog_20261203`, which already makes `go-pricing.json` legacy data.

### FR-10 — Go month constraint

- The freeze ends on 2026-12-18. Until then, no new Go batch runs start.
- The routine states this as a dated rule with its end date, not as
  permanent prose.
- The freeze is Go-batch-only: non-Go batch runs may run during the freeze.
  The 80 percent stop rule of FR-9 step 5 stays in force for every batch.

## Functional Requirements — Part C (ratings design note)

### FR-11 — Design note contents

- The note is one page at
  `measure/tracks/bench_evidence_20261207/design-note-ratings.md`.
- The note covers: the Bradley-Terry fit, the rolling window, the batch-score
  start value, the rating interval, blindness to subscription and cost, and
  the smallest duel count for a published rating.
- The note states the part C date: 2026-12-20. Reason: the Go month resets on
  2026-12-18, and two routine days must publish first.

## Non-Functional Requirements

- NFR-1: New code is Python 3 with the standard library only.
- NFR-2: No new test reads a live file or the network. Fixtures only.
- NFR-3: Each added or changed test file runs in `npm test`, or the plan
  names the command that runs it. (`harness/package.json` has no `test`
  script; the plan names `npm run test:meta:logic` plus the schedule-tests
  gate, which meets the "or names the command" clause.)
- NFR-4: No member adds a timer unit.
- NFR-5: A fault becomes a replay case, not a new prose rule.
- NFR-6: Each member removes more process than it adds, and names what it
  retires.

## Acceptance Criteria

- AC-1: `docs/assets/data/evidence.json` is on `main` with every key of
  FR-1, and the part A gate test passes against the file.
- AC-2: Every routed model and role type has one row or more, or one
  `counted: false` row with `"no evidence"`. Tests feed a fixture copy of
  the routes file.
- AC-3: The daily job, the two routine invokers, and the README method
  section all follow `harness/standing-routine.md`.
- AC-4: Two days in a row end with a new revision of the evidence file.
  Each counted day has a content change (a new row, a changed row, or a
  watch event that changes content). A day with no content change records
  its reason, and the PM grants the exception for that day (`deferred:pm`).
- AC-5: The one-page design note exists and names the part C date.

## Out of Scope

- New model runs for part A.
- The picker, its tariffs, and its cost order (advantage-pr member).
- The head-to-head duels and their intake (a later card gives the format).
- The catalog reader for routing (the picker owns it; this repo keeps its
  own catalog reader for its site).
- `spec-review.md` and `test-strategy.md` (those roles write them).
