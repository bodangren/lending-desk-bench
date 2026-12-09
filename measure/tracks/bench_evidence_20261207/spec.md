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
- `harness/model-guide/routes.json` (family per route) and an optional
  catalog file (canonical ids; `--catalog` / `BENCH_EVIDENCE_CATALOG`).
  A missing catalog file is allowed (see FR-2). Tests use the committed
  fixture `harness/tests/meta/fixtures/evidence/catalog.json`, never a
  live fetch. Part A makes no network call
- `runs/<run_id>/artifacts/` (the run records of FR-13:
  `execution-identity.json` and `executor/session-export.json`; seam
  `--runs-dir` / `BENCH_EVIDENCE_RUNS`). Tests read fixture copies only.
  The exporter, the gate test, and the evidence fixtures may change
  for FR-13.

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
- **Effort:** `high`, `medium`, `low`, `xhigh`, `default`, or
  `unrecorded` (FR-14).
- **Default effort:** launched with no variant. The value is the literal
  string `"default"` (FR-14).
- **Counted row:** a row that meets the count rule of FR-2.
- **Request file:** `~/Desktop/advantage-pr/measure/reports/bench-requests.json`
  (read-only; absent until advantage-pr publishes it).
- **Failed read:** a missing file (except a missing catalog file, which is
  allowed per FR-2), a file that is not JSON, or a JSON file that misses
  the envelope key the exporter reads.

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

## Round 3 findings fixed by this revision

- **F1:** the FR-2 count rule and required-field list are now one row per
  source file (`benchmark.json`, `tracks.json`, `review.json`,
  `real-work.json`); review rows count only complete-state passes.
- **F4:** FR-9a defines `harness/watch-catalog.py` (inputs, output,
  exit codes, seams, row effects); plan Phase 2 gains a Red task and a
  Green task for it.
- **F23:** FR-4 no longer splits by effort; one merged row becomes one
  `"unrecorded"` row with the aggregates once.
- **F25:** the catalog file is optional; a missing file is allowed, and
  tests use the committed fixture
  `harness/tests/meta/fixtures/evidence/catalog.json`.
- **F26:** v1 and Part B add no non-Go batch path; FR-9 step 1, FR-6, and
  FR-10 say so, and the run path is a Backlog follow-up.
- **F22:** plan task 1.12 names `npm run test:meta:logic` and the
  schedule-tests gate.
- **F33:** FR-9 names only steps 1 and 2 as retired.
- **Final card amendment 2026-12-07:** FR-4 states producer-rounds-only
  `tokens`, fractional `gate_runs`, and the run_check input filter
  with the `real_work_filter` key; FR-1 states the optional key;
  FR-2 states the `"unrecorded"`-for-suffixless-routes rule; FR-6
  states the answer-per-request rule.

## Accepted risks

- Each item below is accepted with no fix this round: the review round
  limit is reached, by owner decision (orchestrator default).
- The PM decision of 2026-12-08 04:45 ICT reverses that default.
  The items marked FIXED below are fixed and closed at 9ca1945.
  They are no longer accepted risks.
- **F8:** run-field sources (per-run dates, tokens, regrade marker,
  review suite revision) stay as written.
- **F10:** the `scheduled` answer keeps the routine-date rule; no
  scheduled-run record is added.
- **F12:** the dirty-tree rule keeps exit 2 with no `--bench-commit`
  exception.
- **C-F7 retained:** untracked paths stay ignored by the clean-tree
  check. F12 stays accepted.
- **B-F3 accepted:** the review suite revision stays null.
- **B-F4 accepted:** `has_batch_path` counts a historical opencode-go route as a batch path. The picker owns provider availability. The part B routine wiring notes this edge.
- **F14:** the budget keeps the README stop rule with no daily percent
  and no non-Go meter.
- **F24:** the token half is fixed by the 2026-12-07 amendment (null
  `tokens` with reason); the other field-mapping holes stay as written.
- **F27:** the pick keeps the routed-list-plus-requests rule with no
  order, cap, or trigger.
- **F28:** `acceptance` keeps its `real_work` rows against the card line.
- **F29:** `docs-and-ops` keeps its `build` mapping.
- **F30:** "file content changed" keeps the revision rule with no key
  list.
- **F31:** task 1.7 keeps the commit-with-output order ahead of reviews.
- **F32:** the schedule-tests gate keeps its deadlock risk; barred files
  stay barred.
- **F34:** AGENTS.md keeps no routine pointer, and the part C date is
  sent only at closeout.
- **A-F6:** Risk: the exporter route suffix fallback counts a `#default`
  suffix as an effort source. FR-14 and FR-21 require a named effort or
  a confirmed giving record. accepted by the orchestrator default
  2026-12-08 under the Round limit; no live row is affected; a
  hardening revision follows the Part A publication.
  FIXED and closed at 9ca1945 by FR-22 S3 per the PM decision of
  2026-12-08 04:45 ICT.
  This item is no longer an accepted risk.
- **A-F10 and C-F12:** Risk: the exporter breaks the FR-21 first-defect
  rule and the null derived rule on missing numeric inputs. A missing
  `accepted` value publishes a false zero value. accepted by the
  orchestrator default 2026-12-08 under the Round limit; no live row is
  affected; a hardening revision follows the Part A publication.
  FIXED and closed at 9ca1945 by FR-22 S1 and S2 per the PM
  decision of 2026-12-08 04:45 ICT.
  This item is no longer an accepted risk.
- **B-F-B1 and C-F15:** Risk: `benchmark_defect` and `map_usage` accept a
  null, string or boolean usage token. The row publishes counted true
  with the invalid token value. accepted by the orchestrator default
  2026-12-08 under the Round limit; no live row is affected; a
  hardening revision follows the Part A publication.
  FIXED and closed at 9ca1945 by FR-22 S1 and S2 per the PM
  decision of 2026-12-08 04:45 ICT.
  This item is no longer an accepted risk.
- **B-F-B2:** Risk: committed `measure/runs` logs hold the operator local
  home path. The leak-check scope covers staged files and `docs/` only.
  accepted by the orchestrator default 2026-12-08 under the Round limit;
  no live row is affected; a hardening revision follows the Part A
  publication.
- **ADV-F1:** Risk: a regrade duplicates one run id or keeps the old
  score. The exporter lines 789 to 805, 291 to 305 and 1385 to 1392 in
  `harness/export-evidence.py` permit both forms. accepted by the
  orchestrator default 2026-12-08 under the Round limit; no live row is
  affected as of revision 9 (zero duplicate run ids in any live row and
  zero regraded runs live); the hardening revision follows the Part A
  publication; F1 is due before the go_catalog Phase 5 publication.
  FIXED and closed at 9ca1945 by FR-22 S4 per the PM decision of
  2026-12-08 04:45 ICT.
  This item is no longer an accepted risk.
- **ADV-F2:** Risk: request matching compares only the last
  slash-delimited part of the model key. A counted `family-a/sibling`
  review answers a `family-b/sibling` request as scored. accepted by
  the orchestrator default 2026-12-08 under the Round limit; no live
  row is affected as of revision 9 (zero scored answers among the 77
  live requests; 39 scheduled and 38 skipped); the hardening revision
  follows the Part A publication; F1 is due before the go_catalog
  Phase 5 publication.
  FIXED and closed at 9ca1945 by FR-22 S5 per the PM decision of
  2026-12-08 04:45 ICT.
  This item is no longer an accepted risk.
- **ADV-F3:** Risk: coverage keys on model key and role alone. A second
  canonical id under one key gets no row in any role. accepted by the
  orchestrator default 2026-12-08 under the Round limit; no live row is
  affected as of revision 9 (every live canonical_id is null, so no
  live key holds two distinct canonical ids); the hardening revision
  follows the Part A publication; F1 is due before the go_catalog
  Phase 5 publication.
  FIXED and closed at 9ca1945 by FR-22 S6 per the PM decision of
  2026-12-08 04:45 ICT.
  This item is no longer an accepted risk.
- **ADV-F4:** Risk: a legacy real-work row and a decided outcome row on
  one identity merge. Ten decided runs disappear from the published
  document. accepted by the orchestrator default 2026-12-08 under the
  Round limit; no live row is affected as of revision 9 (no legacy
  identity overlaps an outcome identity; live legacy rows map to build
  and acceptance only); the hardening revision follows the Part A
  publication; F1 is due before the go_catalog Phase 5 publication.
  FIXED and closed at 9ca1945 by FR-22 S7 per the PM decision of
  2026-12-08 04:45 ICT.
  This item is no longer an accepted risk.
- **ADV-F5:** Risk: the evidence date uses the literal date prefix of
  `started_at`. A timestamp with an offset gives a non-UTC date.
  accepted by the orchestrator default 2026-12-08 under the Round limit;
  no live row is affected as of revision 9 (zero of 9140 live
  `started_at` values carry a non-Z offset); the hardening revision
  follows the Part A publication; F1 is due before the go_catalog
  Phase 5 publication.
  FIXED and closed at 9ca1945 by FR-22 S8 per the PM decision of
  2026-12-08 04:45 ICT.
  This item is no longer an accepted risk.

## Functional Requirements — Part A (evidence file v1)

### FR-1 — File shape and publication

- Top-level keys are `schema`, `revision`, `published_at`,
  `bench_commit`, `suites`, `rows`, `requests`, `ratings`, plus one
  optional key `real_work_filter` (string). `real_work_filter` appears
  only when the exporter applied the run_check filter (FR-4); otherwise
  it is absent, never null and never empty.
- `schema` is `"bench-evidence/1"`. A field removal or rename gets a new
  schema number. Adding the optional `real_work_filter` key does not
  change the number, because only a removal or rename changes it.
- `revision` is a whole number. It rises by 1 with each publication. The
  first publication (no previous file) is revision 1.
- `published_at` is the ISO time of the publication. It comes from the
  exporter `--clock` override (FR-12); tests pin it.
- `bench_commit` is the `HEAD` commit at export time. A dirty tree (any
  uncommitted change in the repository) is an error: exit 2, nothing written.
  Exception: a path that the `--job-output` flag names is not a dirty change
  (FR-26).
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
- A failed source read publishes nothing, as does a failed read of a
  catalog file that exists but is unparseable or has a renamed envelope.
  A missing catalog file is not a failed read. The last good revision
  stays live (fix for F7).
- A renamed catalog envelope is not an empty list: when the exporter cannot
  find the envelope key it reads (`allowedRoutes` for the routed list), the
  read failed and the exporter publishes nothing.
- An empty routed list (key present, zero entries) yields `counted: false`
  rows with `not_counted_reason` `"no evidence"`, never deleted rows.
- The exporter reads the previous evidence file (`--previous`) to keep
  `withdrawn` marks, to raise the revision, and to keep a stored
  `canonical_id` when a model leaves a catalog or when no catalog file
  is given.
- Superseded in part by FR-15 from revision 4: the exporter copies no
  previous row. Only withdrawn run marks and stored identity values
  carry forward.

### FR-2 — Row identity, the count rule, and the suite table

- One row is one model, one effort, one role type, one area.
- `model.key` is lower case, with no provider and no effort. Derivation from
  a route string (per `harness/model-guide/real-work.ts`): strip at the
  first `" ("` (free-text note), remove `[1m]`, split at `#` (the variant
  becomes the effort; a route with no variant is `"unrecorded"`), drop the
  provider prefix (text before the first `/`), lower-case the rest.
- `model.canonical_id` and `model.family` come from the catalog file when
  one is given. Both are `null` when no catalog gives one; when the
  previous evidence file holds a stored value, the exporter keeps it
  (a model that leaves a catalog, or a run with no catalog file).
- Rows are keyed by `(model.key, model.canonical_id, effort, role_type,
  area)` plus the sorted routes list. Equal keys with different canonical
  ids never merge. Two providers that serve the same key with null ids still
  give two rows, because their routes differ (fix for F2).
- Exception for outcome rows (FR-17): a `real_work` row built from
  `outcomes.sqlite` has identity `(model.key, effort, role_type, area)`.
  The row merges providers by the PM instruction quoted in FR-15. It lists
  every provider in `providers` (the sorted distinct provider prefixes of
  its `routes`). The ban on merging equal keys across providers stays for
  batch rows and for `real-work.json` rows. A catalog canonical id stands
  on an outcome row only when every route of the row resolves to that same
  canonical id. Otherwise `canonical_id` is null.
- `model.routes` lists each route that produced the evidence, as
  `<provider>/<model>`.
- `effort` is `high`, `medium`, `low`, `xhigh`, or `"unrecorded"`.
  A route with no effort suffix has effort `"unrecorded"`. The exporter
  never writes a provider default effort in its place. Evidence at one
  effort never counts for another effort. The `unrecorded` rule covers
  every area and suite (fix for F2). A real-work row always uses
  `"unrecorded"`, even when its routes carry `#variant`s (FR-4).
- Superseded in part by FR-14 from revision 3: the suffixless-route rule
  and the always-`"unrecorded"` real-work rule in this bullet.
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
- The count rule, one row per source file (fix for F1). Red must be able
  to test `counted` for every suite.

  | Source file | A row is `counted: true` only when |
  | --- | --- |
  | `benchmark.json` (build suite) | the entry carries `id`,
    `score.total`, and `usage` (`input`, `output`, `cacheRead`,
    `cacheWrite`); `ranked` is true; `trust.rankable` is true; and
    `repeats.n >= 1` |
  | `tracks.json` (bugfix, change, tests, docs-and-ops suites) | the
    entry carries `slug`, `total`, `repeats` (`n`, `runs`, `median`,
    `worst`), and `fixture_revision`; and `repeats.n >= 1`. This file
    holds no `usage`, so these rows carry null run tokens |
  | `review.json` (review suite) | the route entry carries `state`
    `complete`; at least `MIN_COUNT` (5, per
    `harness/model-guide/real-work.ts`) of its passes carry `state`
    `complete`; and every counted pass carries `blocker_recall` and
    `false_claims`. This file holds no `ranked` or `trust` fields |
  | `real-work.json` (real-work rows) | the merged count reaches
    `MIN_COUNT` (5, per `harness/model-guide/real-work.ts`
    `qualifies()`): producer `tasks >= 5`, gate `runs >= 5`, with a
    non-null rate value |

  Any other row is `counted: false` with a `not_counted_reason`.
- Superseded in part by FR-16 from revision 5: the `review.json` row of
  the table above.
- Required fields of a source row. A `benchmark.json` model entry must
  carry `id`, `score.total`, `usage`, `ranked`, `trust.rankable`,
  `repeats` (`n`, `runs`, `median`, `worst`), and `fixture_revision`; a
  regraded entry must also carry `sources.regrade`. A `tracks.json`
  suite-model entry must carry `slug`, `total`, `repeats` (`n`, `runs`,
  `median`, `worst`), and `fixture_revision`. A `review.json` route entry
  must carry `route`, `state`, and `passes`; a counted pass must carry
  `blocker_recall` and `false_claims`. A real-work entry must carry
  `model`, `kind`, `routes`, `roles`, and `tasks` (producer) or `runs`
  (gate) with its rate fields. A row that misses a required field is
  excluded per FR-1 (fix for F1).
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
- Superseded in part by FR-16 from revision 5: the counted-pass rule in
  this bullet extends to provisional passes.
- `tokens` is always `{input, output, cache_read, cache_write}`, mapped from
  `usage` (`input`, `output`, `cacheRead`, `cacheWrite`).
- An uncomputable value is `null`, never 0.
- The bugfix and change suites feed the `build` role type as separate rows
  per suite id. The tests suite feeds the `tests` role type. No row averages
  across suites (fix for F4).

### FR-4 — Real-work rows

- Superseded in part by FR-15 from revision 4: the source rule and the
  run-check filter rule in this section.
- The `real_work` source depends on the run_check database (below).
  When the database is absent, the exporter reads the committed
  `docs/assets/data/real-work.json` analysis output as its `real_work`
  source, as today. When the database exists, the exporter reads the
  outcome export input (the per-run outcome rows, which carry the run
  ids) from the `--outcomes-input` / `BENCH_EVIDENCE_OUTCOMES` seam
  (FR-12), keeps only the runs the filter passes, and feeds those rows into
  the existing `real-work.ts` aggregation unchanged: the filter is a
  documented input filter that chooses which runs enter the analysis,
  and it does not recompute rates differently. The exporter then maps
  the aggregates as today. Either way the exporter makes no second
  analysis of the logs (fix for the card rule "the picker makes no
  second analysis"). The live outcome input dir
  (`~/.local/share/lending-desk-bench/model-guide/input/`, refreshed by
  `ingest.sh`) is the runtime source for the daily job's refresh; the tests
  use fixture copies only. Each outcome row the filter reads must carry an
  integer `run_id`, the join key to `run_check.run_id`. A row with no
  integer `run_id` is excluded from the filtered sums and the exporter
  records that in its run output. The exact field names beyond `run_id`
  are fixed by the Red fixture and follow the committed `real-work.ts`
  input shape.
- `real-work.json` holds no per-route counts (`routeCounts` stays inside
  `harness/model-guide/real-work.ts`). The exporter does not split by
  effort: one merged model row becomes one real-work evidence row with
  effort `"unrecorded"`, listing all its routes, and carrying the merged
  aggregates once. Aggregates are never copied into several rows. Red
  checks that the sum of `tasks` over the rows equals the file's `tasks`.
- Superseded in part by FR-14 from revision 3: the no-split rule and the
  `tasks` sum rule stay. The always-`"unrecorded"` rule in the bullet
  above ends at revision 3.
- In a real-work row, `tokens` (`input`, `output`, `cache_read`,
  `cache_write`) is the sum for the producer rounds only: every round of
  the known tasks, never a gate run (a gate runs on another model, and the
  picker prices it by itself). A task with no gate result is in no sum.
  The committed `real-work.json` publishes only the scalar
  `tokens_per_accepted`, not four classes; that scalar appears only on
  producer outcome rows, so it is already producer-rounds-only, but
  `tokens_per_accepted` times `accepted` is not a producer-round sum.
  The exporter cannot build four-class producer-round sums from this
  source, so `tokens` is `null` with the reason `"real-work source has no
  four-class producer-round split"`, never an approximation and never 0.
- `gate_runs` stays a count. A gate run that checked the work of two
  producers counts as a half for each, so `gate_runs` may be fractional.
  The committed `real-work.json` carries no shared-run marks, so v1 rows
  carry the integer sum of `runs`.
- Run-check filter (final card amendment 2026-12-07, replacing the
  earlier left-pick rule). A run that left its pick is evidence for no
  model: a run where any call ran on a route other than the picked
  route. advantage-pr marks these runs in its own database at
  `~/.local/state/ra-quota/cost/cost-order.sqlite`, table `run_check`
  (`run_id` is `runs.id` of `outcomes.sqlite`; read it read-only). The
  join key is `run_check.run_id = runs.id` of `outcomes.sqlite`. The
  exporter opens the database read-only (a sqlite3 URI with `mode=ro`,
  Python 3 standard library) and sums into every `real_work` sum
  (`tasks`, `known`, `accepted`, `first_round_accepted`,
  `rework_rounds`, `gate_runs`, `escapes`, `provider_errors`, `tokens`)
  only the runs with `state = 'checked'` and `left_pick = 0`. When the
  exporter applied this filter, the file carries the top-level key
  `"real_work_filter": "cost-order/run_check/1"`.
- A missing database file means the filter is not applied: the
  `real_work_filter` key is absent, the rows are as before, and the
  exporter does not fail and records nothing beyond the run record. A
  database that exists but cannot be read, lacks the `run_check` table,
  or lacks a column is a failed read: exit 2, nothing published, so a
  partly built database never publishes unfiltered numbers under the
  filter key. The seam `BENCH_EVIDENCE_RUN_CHECK` (flag `--run-check`)
  overrides the database path; tests use temp-dir fixtures and never
  the real database.
- Honest limit: the committed `real-work.json` is aggregated by the
  existing `real-work.ts` and carries no run ids, so the filter applies
  only through the outcome export input reading above; when the
  database is absent the committed `real-work.json` is used as today.
- Field sources: `known` counts tasks with a gate verdict (`pass` plus
  `fail`; `error` and `no_result` are excluded). `gate_runs` is `runs`.
  `provider_errors` is `error`. `window.from` is `source.read_date` and
  `window.to` is `source.export_date` of the `real-work.json` source block.
- A real-work row adds `window` (`from`, `to`), `tasks`, `known`,
  `accepted`, `first_round_accepted`, `rework_rounds`, `gate_runs`,
  `escapes`, `provider_errors`, and `tokens`.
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
  request gets `{id, state, date, reason}`. The count of answers equals
  the count of requests, matched by `id`: every request gets an answer,
  also when the answer is `skipped` (the F26 non-Go `skipped` answers
  are included).
- `state` is `scored`, `scheduled`, or `skipped`.
- The reference date is `requested_at`. `scored` needs a `counted: true`
  row with a newer `evidence_date` for that exact model, effort, and role
  type; any area (`batch` or `real_work`) and any suite may match. The
  `date` of a `scored` answer is the matching row's `evidence_date`.
- `scheduled` carries the next routine run date: the daily-job schedule
  once the timer path resumes, else the next launched run.
- `skipped` carries the exporter rule name as reason: unknown model key,
  unknown effort, unknown role type, no evidence with no run scheduled,
  or no batch path for this provider (a routed non-Go model: FR-9 step 1).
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
  <path>] [--catalog <path>] [--requests <path>] [--run-check <path>]
  [--outcomes-input <dir>] [--runs-dir <dir>]`.
- Defaults point at the repo inputs named in Governed files and FR-1 to
  FR-6. `--run-check` defaults to
  `~/.local/state/ra-quota/cost/cost-order.sqlite`. `--outcomes-input`
  defaults to `~/.local/share/lending-desk-bench/model-guide/input/`
  (the live input dir named in FR-4) resolved through HOME. `--clock` defaults to
  the current UTC time. `--bench-commit`
  defaults to `git rev-parse HEAD` at export time. `--catalog` defaults
  to no catalog file; a `--catalog` path that names a missing file is
  allowed and behaves as no catalog. `--runs-dir` defaults to the
  `runs/` folder at the repository root.
- Env seams follow the `BENCH_DAILY_*` / `INGEST_*` convention:
  `BENCH_EVIDENCE_OUT`, `BENCH_EVIDENCE_PREV`, `BENCH_EVIDENCE_CLOCK`,
  `BENCH_EVIDENCE_COMMIT`, `BENCH_EVIDENCE_BENCHMARK`,
  `BENCH_EVIDENCE_TRACKS`, `BENCH_EVIDENCE_REAL_WORK`,
  `BENCH_EVIDENCE_ROUTES`, `BENCH_EVIDENCE_CATALOG`,
  `BENCH_EVIDENCE_REQUESTS`, `BENCH_EVIDENCE_RUN_CHECK`,
  `BENCH_EVIDENCE_OUTCOMES`, `BENCH_EVIDENCE_RUNS`. An explicit flag
  beats its env seam, which beats the default. The `--outcomes-input` /
  `BENCH_EVIDENCE_OUTCOMES` seam is read only when the run_check database
  exists; when the database is absent the exporter never opens this
  directory.
- Exit codes: 0 means a new revision was written; 3 means no content change,
  nothing written, reason on stdout; 2 means a usage error, a bad input, a
  failed read, or a dirty tree; 1 means an internal error. FR-26 amends the
  dirty-tree part of this sentence.
- Superseded in part by FR-15 from revision 4: this interface gains
  `--outcomes-db` / `BENCH_EVIDENCE_OUTCOMES_DB`.
- Plans 1.3 and 1.4 run the exporter against fixture dirs only (NFR-2).

### FR-13 — Revision 2: run date and run effort from run records

- **Run date.** For a batch run (build, bugfix, tests, change,
  docs-and-ops), the exporter reads the session start from
  `runs/<run_id>/artifacts/executor/session-export.json`. The file holds
  the field `info.time.created` as epoch milliseconds. The run date is
  the UTC calendar date (`YYYY-MM-DD`) of `info.time.created`. The run
  date is the date of the agent run. It is never the regrade date and
  never the export time. A run with no such file or no readable start
  gets date `null`. The run stays in the row.
- **Row date.** For a batch row, `evidence_date` is the newest run
  date among the runs whose state is not `withdrawn`. It is `null`
  when no such run has a date.
- **Run effort.** A run names an effort only when its record holds
  `high`, `medium`, `low`, or `xhigh`. The exporter takes the named
  effort only when `execution-identity.json` holds it in `variant`. The
  session export confirms it in `info.model.variant`. `null` and
  `"default"` name no effort. They never become an effort. The
  exporter collects the named efforts of the non-withdrawn runs of the
  row. When at least one run names an effort and every naming run
  names the same effort, the row effort is that effort. When no run
  names an effort, the row keeps the route-suffix effort, else
  `"unrecorded"`. When the runs name two different efforts, the row is
  `counted: false` with `not_counted_reason` `"mixed run effort"`. The
  exporter never merges two efforts and never guesses one effort.
- Superseded by FR-14 (batch bullet) from revision 3: `null` with a plain
  launched route and a `"default"` session variant gives effort
  `"default"`.
- **Today.** Today no run record proves a named effort. Every
  `execution-identity.json` under `runs/` holds `variant` `null`. Every
  readable session export holds `"default"` in `info.model.variant`.
  Revision 2 rows with a real effort are therefore exactly the rows
  with a route suffix. This rule applies to later runs.
- **Revision.** The file revision rises by 1 over revision 1 because
  the content changed. The exporter changes no other row field, no
  score, no token count, and no count rule. Review rows stay as they
  are. Review rows already carry pass dates.
- **No model, no network.** Part A still runs no model and makes no
  network call.
- **Seam.** The exporter reads the `runs/` folder through `--runs-dir`
  (env `BENCH_EVIDENCE_RUNS`). Tests read fixture copies only. Tests
  never read the live `runs/` folder.
- **Acceptance facts.** The Green report states three counts from the
  committed file. It states the number of rows with a real effort. It
  states the number of rows whose effort stays `"unrecorded"`
  ("left out"). It states the number of batch rows that gained an
  `evidence_date`.

### FR-14 — Revision 3: effort default and real-work effort from the route variant

- **Effort values.** The effort value set is `high`, `medium`, `low`,
  `xhigh`, `default`, and `unrecorded`. `default` means that the run was
  launched with no variant. `unrecorded` means that the launch record is
  missing for the batch row (see the batch bullet below). A real-work row
  with routes of mixed effort also takes `unrecorded` (see the real-work
  bullet below). A no-evidence row takes `unrecorded` (FR-2).
- **Replacement.** This requirement replaces two earlier rules. The first
  rule is the revision-1 rule in FR-2: a route with no suffix has effort
  `unrecorded`. The second rule is the FR-13 rule: `null` and `"default"`
  never become an effort. The PM card amendment of 2026-12-07 22:30 ICT
  amends the card sentence "Do not write the default effort of a provider
  in its place". The value is the literal string `"default"`. It means
  launched with no variant. It is not the provider default effort name.
- **Real-work effort source.** The effort of a real-work row comes from
  the route variant. Derivation follows FR-2. The exporter strips the
  note, removes `[1m]`, and splits at `#`. A route with `#variant` gives
  that variant as the effort. A route with no `#` gives `default`.
- **Real-work finding: no per-route figures.** The source holds no
  per-route figures and no per-effort figures. Exact paths:
  `docs/assets/data/real-work.json` `producer[]` and `checker[]` entries
  hold one aggregate set per model entry and one `routes` list. No entry
  holds a per-route count or a per-effort count. `by_role[]` entries hold
  the same shape. The exporter reads `producer[]` and `checker[]` only.
- **Real-work finding: internal counts only.** In
  `harness/model-guide/real-work.ts`, the accumulators hold `routeCounts`
  internally. The output rows from `producerRow` and `gateRow` do not emit
  `routeCounts`. `byEffort` exists only in the AA input index for the net
  score. No output row emits `byEffort`. In `harness/export-evidence.py`,
  the real-work row builder sets `"effort": "unrecorded"` for producer and
  checker entries. Revision 2 holds 35 `real_work` rows. Of these rows, 11
  rows merge routes of different efforts today. One row has one variant
  outside the value set. The other 23 rows have one in-set effort each
  (14 `high` rows and 9 `default` rows).
- **Real-work rows: no split.** The exporter does not split a real-work
  row by effort. The source gives no per-effort figures for a split. The
  exporter copies no aggregate into several rows. The exporter sums
  nothing across efforts. One mapped source entry stays one evidence row.
  Aggregates stay on that row once. A row whose routes all give one
  in-set effort takes that effort. Its counted value follows the FR-2
  count rule, as in revision 2.
- **Real-work rows: mixed and outside-set routes.** A row whose routes
  give different efforts takes effort `unrecorded`. The row is
  `counted: false` with reason `routes of mixed effort`. A row whose
  routes all give one variant outside the value set takes effort
  `unrecorded`. The row is `counted: false` with reason `route variant
  outside effort value set`. A mixed or outside-set reason replaces a
  count-rule reason when both apply. A row with no routes takes effort
  `unrecorded` and the FR-2 count rule. Window, evidence date, and tokens
  stay as in revision 2.
- **Batch launch record.** The launch record of a batch run is
  `runs/<run_id>/artifacts/execution-identity.json`. The record holds
  `variant` and `model_ref`. Live records also hold `cli_flags`. The
  `cli_flags` `--model` value names the launched route when the record
  carries it. The row route is the third source. It names the intended
  route of the row.
- **Batch run effort.** A batch run gets a named effort only under the
  FR-13 rule. The record holds `variant` in the named set. The session
  export confirms the same variant in `info.model.variant`. A batch run
  gets effort `default` only when all conditions hold. The identity file
  is readable and holds `variant` with value `null`. Field `model_ref` is
  a plain route with no `#`. The `cli_flags` `--model` value is absent or
  a plain route. The session export holds `"default"` in
  `info.model.variant`. A run with no readable identity file gets no
  effort. A run with an unconfirmed variant gets no effort. A run with a
  missing variant field gets no effort.
- **Batch row effort.** The exporter collects efforts from non-withdrawn
  runs only. When the runs give one effort only, the row effort is that
  effort. Runs with no effort do not block that effort. A row with
  `default` runs and missing-record runs takes `default`. The launch
  records that exist agree in that case. When the runs give two different
  efforts, the row is `counted: false` with reason `mixed run effort`. A
  named effort and `default` are two different efforts under this rule.
  The row effort then is the route-suffix effort when the suffix is in the
  named set, else `unrecorded`. When no non-withdrawn run gives an effort,
  the row effort is the route-suffix effort when the suffix is in the
  named set, else `unrecorded`. A plain route gives no suffix effort. A
  suffix outside the named set gives no route effort. A request with
  effort `default` matches rows with effort `default` (FR-6).
- **Batch finding: live records.** Revision 2 live evidence rows hold 93
  non-withdrawn batch runs with a full default record. Each such record
  holds `variant` `null`, a plain `model_ref`, a plain `cli_flags`
  `--model` value, and session variant `"default"`. These runs sit in 49
  rows. Those rows take `default` at revision 3 under this rule.
- **Suffix against record.** The route suffix names the intended effort.
  The run record is the launch evidence. The record wins when a record
  gives an effort. The suffix applies only when no run gives an effort.
  The Green report flags rows where a named suffix and a giving record
  disagree. The revision 2 live file holds no such row.
- **Review and no-evidence rows.** Review rows stay as in revision 2. The
  review builder reads no launch record. A review suffix in the named set
  gives the row effort. A plain review route gives `unrecorded`.
  No-evidence rows stay in the FR-2 shape with effort `unrecorded`.
- **Dates.** The FR-13 run-date rule and row-date rule stay unchanged.
  Revision 3 keeps every date of revision 2. Real-work dates, review pass
  dates, and batch run dates stay as they are.
- **Revision.** The exporter revision rule of FR-1 stays unchanged. The
  revision rises by 1 over the previous published revision. The live
  publication therefore rises from revision 2 to revision 3. No score, no
  token count, and no count threshold changes. Counted changes only from
  the mixed and outside-set reasons of this requirement.
- **Acceptance facts.** The Green report states four counts from the
  committed file. It states the number of rows with a variant effort
  (`high`, `medium`, `low`, `xhigh`). It states the number of rows with
  effort `default`. It states the number of rows still `unrecorded`. It
  states the number of rows with a non-null `evidence_date` for all areas
  and for batch rows only. It also states the suffix-against-record flag
  count of the suffix bullet above.
- **Tests that pin the old rule.** The EV-100 to EV-111 cases that pin the
  old FR-13 rule must change in the Red task (plan task 1.20). Cases
  elsewhere in `harness/tests/meta/evidence-file.test.ts` that assert
  `unrecorded` for real-work rows or for silent batch runs must change
  under this requirement too.
- **No model, no network.** Part A still runs no model and makes no
  network call.

### FR-15 — Revision 4: no stale rows, real-work rows from decided runs

- **Authority.** PM message 2026-12-07 23:45 ICT adds two steps. Step 1
  reads: "Real work, first, no run cost. Your evidence file has real-work
  rows only for build and acceptance. Read
  `~/.local/state/ra-quota/outcomes.sqlite` read only: it holds decided
  runs of red, review-a, review-b, review-c, spec-review, adversarial,
  record, and small, each with its route and its result. Add one
  real-work row for each model, effort (the variant of the route) and
  role type that has 10 or more decided runs." Step 2 reads: "Then role
  types review and record. Every batch row there has counted: false and
  no date (25 and 28 rows). If the runs exist and are valid, count them
  with their dates and say why they were not counted. If they are not
  valid, write what a valid run needs." Step 3 follows later. This
  requirement covers step 1 only.
- **Defect D1 (stale twins).** Revision 3 holds 49 stale twin rows. The
  exporter carries a previous-revision row forward as a separate row
  when its identity differs. Each twin pair holds one new `default` row
  and one old revision-2 `unrecorded` counted row. The pairs cover 33
  `build` batch rows and 16 `tests` batch rows. One further pair covers
  one `acceptance` real-work row. Cause: `harness/export-evidence.py`
  lines 1539-1544 append every previous row whose identity tuple is
  absent live. The identity tuple at lines 574-585 holds the effort.
  The effort changed from `unrecorded` to `default`. The old tuple then
  counts as absent. The carry loop pins the stale rows. Withdrawn marks
  stick by function `withdrawn_run_ids` at lines 588-602 and call sites
  at lines 707, 783 and 843. F1 at line 121 above forbids this carry:
  "The exporter never carries a stale counted score forward over a
  malformed input."
- **Defect D2 (real-work rows carried).** All 35 real-work rows in
  revision 3 equal the revision-2 rows. All 35 rows hold effort
  `unrecorded`. Cause: with the live run-check database present, the
  exporter reads the outcome export input. `build_document` at lines
  1520-1525 selects `filtered_real_work`. That function at lines
  1369-1388 keeps only rows with an integer `run_id`. No live input file
  exists. The live outcome rows hold no integer `run_id`. The exporter
  excluded 362 rows. The filtered sums then hold no producer or checker
  entry. `real_work_rows` builds no row. The carry loop at lines
  1539-1544 supplies all 35 previous rows. The FR-14 effort rule never
  ran on live data.
- **No row carry-forward.** The exporter copies no previous-revision row
  into a new revision. Every row comes from a current source entry. Only
  two things carry forward from the previous file. First, withdrawn run
  marks carry forward by `run_id`. Second, stored identity values
  (`canonical_id`, `family`) carry forward per FR-2. No score, count,
  date, effort or counted value carries forward.
- **Withdrawn marks.** A withdrawn mark matches by `run_id` inside the
  same model key, role type, area and suite id. The effort takes no part
  in the match. A mark from revision 2 therefore binds a revision-4 row
  with a new effort. The run keeps state `withdrawn`. It leaves `n`,
  `worst` and `median` per FR-3.
- **Vanished source.** A row survives a vanished source in one case
  only. The suite entry still exists. All its runs hold state
  `withdrawn`. The exporter rebuilds the row from the suite entry. The
  row takes `counted: false`. The reason reads `all runs withdrawn`.
  When the source entry itself vanishes, no row survives. The coverage
  rule of FR-5 then gives a no-evidence row for each routed model.
- **Superseded row.** A superseded row disappears in full. A superseded
  row shares model key, role type, area and suite id with a current row.
  It holds a different effort. Both rows derive from the same source
  entry. The exporter emits the current row only.
- **Real-work source.** The new-row source is
  `~/.local/state/ra-quota/outcomes.sqlite`. The exporter opens it read
  only. It uses a sqlite3 URI with `mode=ro`. It uses the Python 3
  standard library only. The seam is `--outcomes-db` with env
  `BENCH_EVIDENCE_OUTCOMES_DB`. The default path is the live database
  above. Tests create a fixture database in a temp folder. Tests never
  read the live file.
- **Columns.** Table `runs` holds `id`, `started_at`, `role`, `route`,
  `result`, `ended_at`, `plan`, `directory`, `session_id`, `task_tag`
  and `notes`. The exporter reads `id`, `started_at`, `role`, `route`
  and `result` only. It publishes counts, dates and cleaned route
  strings only. No other column reaches the evidence file. The leak
  check stays clean over the candidate file.
- **Decided run.** A decided run holds result `pass` or `fail`. Results
  `error`, `timeout`, `abandoned` and `no_verdict` take no count. A
  `NULL` result takes no count.
- **Route cleaning.** The exporter takes the text before the first
  whitespace in `route`. It then derives key and effort per FR-2. FR-2
  strips the provider prefix. It lower-cases the model part. The effort
  is the text after `#`. A route with no `#` gives effort `default`.
  FR-14 replaces the FR-2 `unrecorded` fallback for these rows. It
  removes `[1m]` per FR-2. A key may hold a slash. Nested provider
  routes keep the slash in the key.
- **Excluded route shapes.** The exporter excludes a route with no `/`.
  It excludes a route with an empty provider part. It excludes a route
  with an empty model part. It excludes the literal route `x/y`. Live
  counts on 2026-12-07 (all runs / decided runs): `unknown` 1074 / 1040;
  `PM override 2026-12-02 20:50, GLM (...)` 2 / 2, first token `PM`;
  bare `muse-spark-1.3-contributor` 2 / 2; bare `claude-sonnet-5-5`
  1 / 1; `x/y` 4 / 0. Empty provider or model shapes occur 0 times.
  Tokens with trailing punctuation (`.`, `;`, `,`) keep the punctuation
  in the derived effort. Live decided counts for such tokens stay below
  10 per group. They form no row at revision 4.
- **Excluded tally.** The exporter prints excluded decided runs to
  stderr. It never writes the tally into the evidence file. The tally
  counts decided runs by first exclusion reason: route shape, left pick,
  ran-on differs, role with no row. Undecided runs take no tally line.
- **Left-pick rule.** The card at line 79 of
  `pm_orch_20261206.bench-card.md` reads: "Sum into a `real_work` row
  only the runs with `state = 'checked'` and `left_pick = 0`." The
  `run_check` table in `~/.local/state/ra-quota/cost/cost-order.sqlite`
  holds 106 recent rows live. It holds 87 `checked` rows with
  `left_pick = 0`. It holds 3 rows with `left_pick = 1`. The remaining
  rows hold states `unknown` and `no messages`. Revision 4 excludes a
  run only when `run_check` holds a row for its `id` and the row proves
  a left pick. A row proves a left pick when `left_pick = 1`. It proves
  a left pick when `ran_on` is non-null and the cleaned `ran_on` differs
  from the cleaned `route`. The exporter opens `run_check` read-only.
  A differing `ran_on` still excludes the run. The exporter keeps each
  run with no `run_check` row. It keeps each run with `left_pick = 0` and null
  `ran_on`. Live effect on 2026-12-07: one decided run takes exclusion
  (run 8824, `left_pick = 1`, result `pass`). Zero kept runs show a
  differing `ran_on`.
- **Left-pick conflict.** The card sentence conflicts with the rule
  above. The card sentence alone excludes each run with no `checked`
  row. That reading drops the unchecked majority of decided runs. It
  drops decided passes with state `unknown` live (runs 8813, 8821-8823).
  The rule above keeps those runs. The PM confirmed this narrower
  reading on 2026-12-07 (reply 21:35 ICT).
  The strict card reading is not used.
- **`real_work_filter` key (revision 4 meaning).** The exporter writes
  `"real_work_filter": "cost-order/run_check/1"` when it consulted the
  `run_check` database. The value then means: left-pick exclusions
  applied where `run_check` holds proof. Runs with no `run_check` row
  stayed in the sums. The key takes no other meaning at revision 4. In
  revisions 2 and 3 the key meant strict `checked` plus
  `left_pick = 0` sums. The live revision-2 and revision-3 rows came
  from the carry loop. The key overstated those sums. A missing
  `run_check` database means no exclusion and no key. A database that
  lacks the table or a column is a failed read per FR-4: exit 2.
- **Role-type mapping (new rows).** `red` maps to `tests`. `review-a`,
  `review-b`, `review-c`, `spec-review` and `adversarial` map to
  `review`. `record` and `small` map to `record`. `green` and `coder`
  map to `build`. `acceptance`, `phase-acceptance` and
  `final-acceptance` map to `acceptance`. `strategy` maps to `strategy`.
  `vision-review` gets no row. Each run counts under its own source role
  only. The exporter sums nothing across role types.
- **Build and acceptance rows stay merged.** The PM asked for added rows
  for tests, review and record work. The existing `real-work.json` rows
  for `build` and `acceptance` stay. They get the FR-14 effort rule at
  revision 4. One in-set effort gives that effort. Mixed efforts give
  `unrecorded` with `counted: false` and reason `routes of mixed
  effort`. One outside-set variant gives `unrecorded` with
  `counted: false` and reason `route variant outside effort value set`.
  No aggregate copies into several rows. Aggregates sum across no
  effort.
- **Build and acceptance option (not taken).** The outcome database
  holds per-run routes for `build` and `acceptance` too. A later
  revision could split those role types per effort. Such a split could
  publish pass and fail counts per effort. This amendment does not split
  them. The PM may order the split later.
- **New row.** One new row covers one model key, one effort and one
  role type. The group holds 10 or more decided runs. The row holds:
  `model` (`key`, `canonical_id`, `family`), `effort`, `role_type`,
  `area` `real_work`, `suite` null, `evidence_date`, `routes`,
  `providers`, `counted`, `not_counted_reason`, `window` (`from`, `to`), `decided`,
  `runs_checked`, `runs_unchecked`, `pass`, `fail`, `pass_rate`, `roles`,
  `tokens` null and `tokens_note`. `evidence_date` is the UTC date part
  of the newest `started_at` in the group. `window.from` is the oldest
  decided run date. `window.to` is the newest decided run date. `routes` holds the
  cleaned route strings, sorted, with duplicates removed. `providers`
  holds the sorted distinct provider prefixes of those routes (FR-17).
  `decided`
  counts pass plus fail. `pass_rate` is `pass` over `decided`, rounded
  to 4 decimals. `runs_checked` and `runs_unchecked` are integers.
  The count uses the decided runs that remain after the left-pick exclusion.
  `runs_checked` counts the remaining decided runs with a `run_check` row
  in state `checked` and with `left_pick` 0. `runs_unchecked` counts
  every other remaining decided run. A remaining decided run with no
  `run_check` row counts as unchecked. A remaining decided run with a
  `run_check` state other than `checked` counts as unchecked.
  `runs_checked` plus `runs_unchecked` equals `decided`. A run with
  `left_pick` 1 takes exclusion before the count. It stands in neither
  field. The existing `build` and `acceptance` real-work rows from
  `real-work.json` carry no per-run data. They do not get `runs_checked`
  or `runs_unchecked`. They stay as they are.
  `roles` holds the sorted source roles in the group.
  `tokens_note` reads `outcome database holds no token counts`.
  `canonical_id` and `family` come from the catalog when one is given.
  They hold stored values per FR-2 otherwise, else null.
- **Small groups.** A group with fewer than 10 decided runs gets no row.
  It gets no `counted: false` row. A routed model with no row of a role
  type keeps the FR-5 no-evidence handling.
- **Outside-set effort.** An effort outside `high`, `medium`, `low`,
  `xhigh` and `default` still gets a row at 10 or more decided runs.
  The row effort holds the variant text. Examples: `max`, `none`,
  `thinking`. The row takes `counted: false`. The reason reads
  `variant outside effort set`. Decided counts stay on the row. The
  exporter merges no efforts. Live decided counts on 2026-12-07: `max`
  reaches 10 in three new-row groups. `thinking` reaches 10 in one
  new-row group. `none` reaches 0 decided runs live.
- **Revision.** The revision rises by 1 to 4. No batch row changes
  except D1 removals. The 49 stale twin rows disappear. Real-work rows
  rebuild in full. No batch score, token count or count threshold
  changes.
- **Acceptance facts.** The Green report states facts per role type for
  the new rows. It states counted rows. It states rows with a real
  effort (`high`, `medium`, `low`, `xhigh`). It states rows with
  `default`. It states rows with a date. It states outside-set rows.
  It states, per role type, the sum of `runs_checked` across the new rows.
  It states, per role type, the sum of `runs_unchecked` across the new rows.
  It also states the stderr tally by exclusion reason. It states the
  existing `build` and `acceptance` row counts under FR-14.
- **Seam addition.** FR-12 gains `--outcomes-db` and
  `BENCH_EVIDENCE_OUTCOMES_DB`. An explicit flag beats the env seam. The
  env seam beats the default path. The existing `--outcomes-input` seam
  keeps its directory meaning for the FR-4 path. The new-row builder
  reads no outcome input directory.
- **No model, no network.** Part A still runs no model and makes no
  network call.

### FR-16 — Revision 5: review rows count provisional passes

- **Authority.** This requirement covers step 2 of the PM message of
  2026-12-07 23:45 ICT (quoted in FR-15). FR-16 also covers the `record`
  part of step 2.
- **Verified review facts.** `docs/assets/data/review.json` holds set
  `mg-2026-11a` with 8 routes and 19 passes. Six routes hold state
  `complete` with 3 passes each. Five of those routes hold provisional
  passes only (15 passes). One route holds 1 complete pass and 2
  provisional passes (`opencode-go/hy4-flash-free#high`). Each of the 18
  passes on the six routes carries a date. Each carries
  `blocker_recall`. Each carries `false_claims`, including value 0. Two
  routes hold state `incomplete`: `opencode-go/deepseek-v4.1-flash` with
  1 provisional pass, and `opencode-go/mimo-v2.6-flash` with 0 passes.
  Revision 3 counts none of the six routes. Each fails with reason
  `fewer than 5 complete passes`.
- **Site rule.** `harness/model-guide/guide.ts` line 94 sets
  `TRACK_A_PASSES = 3`. Lines 260-266 qualify a route with state
  `complete`. A provisional pass counts toward the threshold (spec D13).
  Lines 264-265 state the rule in a comment. The site ranks each
  complete route with 3 passes.
- **Exporter rule before revision 5.** `review_rows` in
  `harness/export-evidence.py` at lines 816-817 counts complete passes
  only. Line 38 sets `MIN_COUNT = 5`. Line 859 rejects each route below
  5 complete passes. Five routes hold 0 complete passes. One route
  holds 1 complete pass. Each route fails the floor.
- **Why note.** The six rows stayed uncounted for two reasons. First,
  the exporter excluded provisional passes. Second, the floor held 5
  complete passes. The site rule counts provisional passes at floor 3.
  The six routes meet the site rule. Revision 5 aligns the batch rule
  with the site rule.
- **Counted pass.** A pass counts when its state is `complete` or
  `provisional`. A counted pass must carry `blocker_recall`. A counted
  pass must carry `false_claims`. Value 0 counts as carried. A null or
  missing value fails the row per FR-1. Other pass states take no count.
- **Floor.** The review floor is `REVIEW_MIN_COUNT = 3` counted passes.
  The exporter names the constant `REVIEW_MIN_COUNT`. Real-work rows
  keep `MIN_COUNT = 5`. Batch rows of other suites keep FR-2.
- **Route state.** The route entry must hold state `complete`. Each
  other route state gives `counted: false`.
- **Row fields.** `evidence_date` is the newest counted pass date.
  `n` counts counted passes. `worst` and `median` cover counted passes.
  The `runs` list holds one run per counted pass. Each run holds
  `run_id`, `date`, `score`, `state`, `tokens`, `blocker_recall`,
  `false_claims` and `pass_state`. `pass_state` holds the source pass
  state (`complete` or `provisional`). Run `state` keeps the FR-3
  values. Withdrawn stickiness per FR-15 still applies by `run_id`.
- **Reasons stay.** A non-complete route keeps reason
  `route state is not complete`. A route below the floor takes reason
  `fewer than 3 counted passes`. A missing-field pass keeps the FR-2
  missing-field texts. Pass numbers in reasons keep the source `pass`
  value.
- **Record batch rows: no suite.** Every record batch row takes
  `counted: false` with reason `no evidence` and no date. No record
  batch suite exists in the repo. Checks on 2026-12-07: `SUITE_IDS` in
  `harness/export-evidence.py` line 28 lists
  build, bugfix, tests, change, review and docs-and-ops only. The test
  suite list in `harness/tests/meta/evidence-file.test.ts` line 377
  lists the same six suites. The `harness/` suite folders hold `bugfix`,
  `change` and `docs-and-ops` only. A grep of `harness/` for a record
  suite finds day-record code only, no task set, fixture or grader. No
  source file holds record run states or dates for the exporter.
- **Valid record run.** A valid record run needs each item below. A
  record task set with fixtures and a grader. One scored run per pass.
  At least 3 passes per route. Run states and dates in a source file
  the exporter reads. A suite id and revision for the suite table. No
  such suite exists. This amendment creates none. Every record batch
  row stays `counted: false` at revision 5.
- **Record reason text.** The rows keep reason `no evidence` unless the
  gate tests allow the text `no record suite`. Green changes the text
  only when each pin still holds with the new text. Green otherwise
  keeps `no evidence` and reports the choice. Green weakens no pin.
- **Review routes with no passes.** Revision 3 holds 21 review batch
  rows with no passes (`no evidence`, no date). Each such route needs
  3 passes of the review set. The set id is `mg-2026-11a` in
  `review.json`. Each pass runs through
  `harness/model-guide/review-run.sh` with scores. Each pass carries
  `blocker_recall` and `false_claims`. The reason text stays
  `no evidence` at revision 5.
- **Revision.** The revision rises by 1 to 5. No batch row changes
  except review rows under this requirement and the record reason text
  rule above. No real-work row changes at revision 5. No score rule
  changes for other suites.
- **Acceptance facts.** The Green report states counted rows and dated
  rows per role type. It reports `review` and `record` separately. It
  states pass-state counts for review runs (`complete`, `provisional`).
- **No model, no network.** Part A still runs no model and makes no
  network call.

### FR-17 — Revision 6: Part A fix round 1 (review findings at b9907f1)

- **Authority.** Reviews A, B and C at `b9907f1` failed Part A.
  Review A holds F1 to F5. Review B holds F1, F2 and F3.
  Review C holds F-C1 to F-C7. FR-17 fixes the bench defects.
  PM decisions of 2026-12-07 23:35 ICT settle the picker split.
  PM correction 2026-12-08 00:30 ICT replaces item 1(b) of that
  decision. The correction withdraws the tasks fault for outcome
  rows.
  The same decisions keep the outcome provider merge. This
  requirement publishes revision 6.
- **Arms (A-F1).** The exporter merges the two arms of each track
  suite into one row today. It keeps the first arm's aggregates.
  The row keeps one row per FR-2 identity. Every run carries `arm`:
  `a` or `b`. The run id prefix gives the arm. Track run ids read
  `bf-a-...` and `tt-b-...`. Build run ids read `a-...` and `b-...`.
  `n`, `worst`, `median` and `evidence_date` recompute over the live
  runs of the merged row. Live means not withdrawn. `n` equals the
  live run count. `worst` and `median` match the live run scores.
  Note for the PM: arms are not repeats. Two arms with one run each
  give `n` 2. The PM floor `n >= 3` wants repeats. The picker
  meaning of repeat stays out of scope in this round.

  | Suite | Source | Arm source | Arms merge today |
  | --- | --- | --- | --- |
  | build | `benchmark.json` models | `repeats.runs` ids `a-` and `b-` | No duplicate route entries live |
  | bugfix | `tracks.json` | run ids `bf-a-` and `bf-b-` | Yes, without recompute |
  | tests | `tracks.json` | run ids `tt-a-` and `tt-b-` | Yes, without recompute |
  | change | `tracks.json` | run ids `ch-a-` and `ch-b-` | Yes, without recompute |
  | docs-and-ops | `tracks.json` | run ids `do-a-` and `do-b-` | Yes, without recompute |
  | review | `review.json` | none; pass numbers only | No arms exist |
- **Withdrawn review passes (A-F3, C-F3).** A withdrawn review pass
  stays in the run list with state `withdrawn`. It leaves `n`,
  `worst`, `median`, `evidence_date` and the floor. The floor is
  `REVIEW_MIN_COUNT` 3 live passes. FR-3 excludes withdrawn runs
  for build and track rows the same way.
- **Required fields (A-F4).** FR-2 requires the fields in this table.
  A missing field gives `counted: false`. The reason names the
  defect. No row counts with a null required aggregate. Tests cover
  each table row.

  | Source entry | Required field | Reason when missing or invalid |
  | --- | --- | --- |
  | `benchmark.json` | `id` | `missing id` |
  | `benchmark.json` | `score.total` | `missing score.total` |
  | `benchmark.json` | `usage` (`input`, `output`, `cacheRead`, `cacheWrite`) | `missing usage` |
  | `benchmark.json` | `ranked` true | `ranked is not true` |
  | `benchmark.json` | `trust.rankable` true | `trust.rankable is not true` |
  | `benchmark.json` | `repeats.n` integer, at least 1 | `repeats.n below 1` |
  | `benchmark.json` | `repeats.runs` | `missing repeats.runs` |
  | `benchmark.json` | `repeats.median` | `missing repeats.median` |
  | `benchmark.json` | `repeats.worst` | `missing repeats.worst` |
  | `benchmark.json` | `fixture_revision` | `missing fixture_revision` |
  | `benchmark.json` regraded entry | `sources.regrade` | `missing sources.regrade` |
  | `tracks.json` | `slug` | `missing slug` |
  | `tracks.json` | `total` | `missing total` |
  | `tracks.json` | `repeats.n` integer, at least 1 | `repeats.n below 1` |
  | `tracks.json` | `repeats.runs` | `missing repeats.runs` |
  | `tracks.json` | `repeats.median` | `missing repeats.median` |
  | `tracks.json` | `repeats.worst` | `missing repeats.worst` |
  | `tracks.json` | `fixture_revision` | `missing fixture_revision` |
  | `review.json` route | `route` | entry makes no row |
  | `review.json` route | `state` complete | `route state is not complete` |
  | `review.json` route | `passes` | `no evidence` on a complete route with no passes |
  | `review.json` counted pass | `blocker_recall` | `pass <n> missing blocker_recall` |
  | `review.json` counted pass | `false_claims` | `pass <n> missing false_claims` |
  | `review.json` counted pass | `score` numeric | `pass <n> missing score` |
  | `real-work.json` producer | `model` | entry makes no row |
  | `real-work.json` producer | `tasks` | `tasks <n> below MIN_COUNT 5` |
  | `real-work.json` producer | `first_round.value` rate | `null rate` |
  | `real-work.json` checker | `model` | entry makes no row |
  | `real-work.json` checker | `runs` | `runs <n> below MIN_COUNT 5` |
  | `real-work.json` checker | `pass_rate.value` rate | `null rate` |
  | `real_work` build row (producer) | `accepted <= known <= tasks` | `accepted, known and tasks out of order` |
- **Identity restore (A-F5).** Stored identity restores from the
  previous file only when the model key matches. The exact route
  list must match too. A mismatch takes null. A mismatch can take
  the current catalog identity. No stored value crosses a route
  change.
- **Nested envelopes (C-F4).** A present source file with a missing
  nested envelope key is a failed read per FR-1. The exit code is
  2. Nothing publishes. The last good file stays live. A suite
  absent from `tracks.json` stays skipped, as today.

  | Source file | Nested envelope key | Missing key result |
  | --- | --- | --- |
  | `benchmark.json` | `models` | failed read, exit 2 (today) |
  | `tracks.json` | `tracks` object | failed read, exit 2 (today) |
  | `tracks.json` present suite | `tracks.<suite>.models` | failed read, exit 2 (fix) |
  | `tracks.json` present suite, null or non-object value | `tracks.<suite>` object | failed read, exit 2 (fix, FR-19) |
  | `review.json` | `routes` | failed read, exit 2 (today) |
  | `real-work.json` | `producer` | failed read, exit 2 (today) |
  | `real-work.json` | `checker` | failed read, exit 2 (fix) |
- **Request file (B-F1, B-F2, C-F2).** The orchestrator acts on
  this default. The PM can reverse it. The exporter reads requests
  by default from
  `/home/daniebo/Desktop/advantage-pr/measure/reports/bench-requests.json`.
  The file is read only. The seam `--requests` and
  `BENCH_EVIDENCE_REQUESTS` keep priority over the default. A
  missing default file gives `"requests": []`, as before. The
  exporter accepts a bare JSON list. It accepts the envelope
  `{"version"?, "generated_at", "requests": [...]}` too. Any other
  shape is a failed read with exit 2. Tests use a fixture copy
  only. Tests never read the live request file.
  Every request gets one answer per FR-6. A duplicate request id
  is a failed read under the existing rule. `scored` needs a
  counted row with a newer `evidence_date`. `scheduled` carries
  the next routine run date per FR-6. `skipped` carries the rule
  name: `unknown model key`, `unknown effort`, `unknown role
  type`, or `no batch path for this provider`.
- **Outcome provider merge (A-F2, C-F5).** The PM decision keeps
  one outcome row per model key, effort and role type. FR-15
  quotes the PM instruction of 2026-12-07 23:45 ICT. FR-2 states
  the outcome identity now. Each new outcome row carries
  `providers`. The list holds sorted distinct provider prefixes
  of its routes. `routes` lists every provider route. The
  canonical rule in FR-2 governs the row identity value. The FR-2
  provider ban stays for batch and `real-work.json` rows.
- **Picker rules, bench side (C-F1 split).** A row that breaks the
  card rules is not counted. No tokens, dates or tasks get invented.
  A build `real_work` row from `real-work.json` must satisfy
  `accepted <= known <= tasks`. The three values come straight
  from the producer source. `known` is `pass` plus `fail`. A
  broken order gives `counted: false` with reason `accepted,
  known and tasks out of order`. Four live build rows break the
  order at revision 5 (evidence rows 58 to 61). They take
  `counted: false` with that reason.
  Outcome rows of every role type count by the FR-15 count rule.
  Tests and record outcome rows take part in that rule. The rule
  needs 10 or more decided runs. It needs an effort in the
  allowed set. An outcome row has no `tasks` field by design.
  The FR-15 field list for a new row holds no `tasks` field.
  An outcome row needs no `tasks` field. A row with no `tasks`
  field is a valid outcome row. It is not a fault.
  The 9 live tests and record outcome rows (5 tests and 4 record)
  have the same valid shape as the 26 review outcome rows. Each
  shape holds decided, pass, fail and roles. The 9 rows count as
  the FR-15 count rule says. The 9 rows are the only real-work
  evidence for the roles red, record and small.
  The fault was in the tools reader, not in these rows. The tools
  reader now accepts outcome rows for build, tests, review and
  record. That reader sits in advantage-pr. It is consumer-owned.
  Consumer-owned, out of bench scope: null batch tokens, picker
  real-work role types (acceptance, review, strategy),
  docs-and-ops absent from the picker `suiteRoleTypes`, and the
  date window. The reader no longer rejects an outcome row for
  lack of a `tasks` field.
- **Test helper (C-F6).** The scratch git helper in
  `harness/tests/meta/evidence-file.test.ts` runs with a scratch
  `HOME`. It isolates git config, as the exporter helper does.
- **Retained items.** C-F7 stays accepted under F12. B-F3 stays
  accepted. The Accepted risks list holds one line for each.
- **Revision.** The revision rises by 1 to 6. No schema number
  changes. `providers` adds to outcome rows only.
- **Acceptance facts.** Green reports facts per role type after
  the export. It reports rows, counted, real effort, `default`,
  unrecorded and dated rows. It reports the number of track rows
  whose `n` differs from the live run count. That number must
  be 0. It reports requests answered by state (`scored`,
  `scheduled`, `skipped`). It reports the counted counts
  after the bench order rule. Tests and record outcome rows
  count as before. It reports how many of the 9 tests and
  record outcome rows are `counted: true`.
- **No model, no network.** Part A still runs no model and makes
  no network call. The request file read is a local file read.

### FR-19 — Revision 7: Part A fix round 2 (review findings at 0a0bcf9)

- **Authority.** Reviews A and C at `0a0bcf9` failed Part A.
  Review A holds F6, F7 and F8.
  Review B passed at `0a0bcf9` and holds F4.
  Review C holds F-C2, F-C4, F-C8, F-C9 and F-C10.
  Review C withdraws F-C1.
  The picker accepts revision 6 with zero bench-owned faults.
  FR-19 fixes the five code defects.
  FR-19 records the two record defects in the plan.
  FR-18 stays reserved for the tests-repeats requirement.
  This requirement publishes revision 7.
- **Merged withdrawal eligibility (A-F6).** The defect sits at
  `harness/export-evidence.py:1239-1246`.
  That code propagates `all runs withdrawn` from one arm.
  It applies the reason to a merged row with live runs.
  Withdrawal eligibility comes from the merged live runs.
  A row is `all runs withdrawn` only when no live run remains.
  Source validation defects of any arm still apply.
  The reproducer uses `tracks-two-arms.json`.
  The previous row marks `tt-b-kimi-r1` withdrawn.
  The rebuilt row gets `counted` true.
  The rebuilt row gets `n` 1, `worst` 98.5 and `median` 98.5.
  The rebuilt row gets `evidence_date` 2026-12-02.
  The run list holds the arm-b run with state `withdrawn`.
- **Stored canonical id (A-F7, C-F8).** A stored canonical id never
  overrides the current catalog on an outcome row.
  The current catalog resolves each route of the row.
  Different routes can resolve to different canonical ids.
  The row then gets `canonical_id` null.
  This rule holds with an exact-route previous row.
  This rule holds even when that row held an id.
  A stored id applies only with no current resolution.
  The current catalog must give no resolution for any route.
  A stored id then applies only on the exact route list.
  That limit is the FR-17 identity-restore rule.
  The reproducer holds ten decided runs.
  The runs use `provider-a/same#high` and `provider-b/same#high`.
  The previous row holds `old/id` on the same routes.
  The current catalog resolves `new/a` and `new/b`.
  The row gets `canonical_id` null.
- **Request path file type (C-F2).** A non-regular file at the
  default request path is a failed read.
  A directory at that path is a failed read.
  A socket at that path is a failed read.
  The exit code is 2 for a failed read.
  Nothing publishes after a failed read.
  Only an absent default path gives `requests` `[]`.
  The same rule applies to the seam path.
- **Present null suite (C-F4).** A present suite in `tracks.json`
  must hold an object value.
  A null suite value is a failed read.
  Any non-object suite value is a failed read.
  The exit code is 2 for a failed read.
  Nothing publishes after a failed read.
  Only an absent suite key is skipped.
  The FR-17 nested-envelope table holds the new row.
- **Review pass score (C-F9).** A counted review pass must carry
  a numeric `score`.
  A missing score gives `counted` false.
  A non-numeric score gives `counted` false.
  The reason reads `pass <n> missing score`.
  This reason uses the blocker_recall mechanism.
  This reason uses the false_claims mechanism too.
  The FR-17 required-fields table holds the new row.
  A counted row never carries a null required aggregate.
  This rule covers every suite.
  A review row never counts with null `n`.
  A review row never counts with null `worst`.
  A review row never counts with null `median`.
- **Accepted edge (B-F4).** The Accepted risks list records B-F4.
  `has_batch_path` counts a historical opencode-go route as a batch path.
  The picker owns provider availability.
  The part B routine wiring notes this edge.
- **Record defects (A-F8, C-F10).** The plan records both defects.
  The defects need no code change.
  Phase 1g in the plan holds the clarification.
  Phase 1h in the plan holds the log supersession.
- **Revision.** The revision rises by 1 to 7.
  No schema number changes.
  The tests-repeats revision moves to 8.
- **Acceptance facts.** Green reports facts per role type and area.
  Green reports rows, counted and dated rows.
  Green reports real effort in the allowed set.
  Green reports `default` rows and unrecorded rows.
  Green compares every row with revision 6.
  Every row equals revision 6 apart from the named fields.
  Green reports requests answered by state.
- **No model, no network.** Part A still runs no model and makes
  no network call.

### FR-20 — Revision 8: Part A fix round 3 (review findings at bc76629)

- **Authority.** Reviews A and C at `bc76629` failed Part A.
  Review B passed at `bc76629` with no findings.
  This requirement publishes revision 8.
- **Authority (findings).** Review A holds F6 and F9.
  F6 stays partly open after FR-19.
  Review C holds F-C11, F-C12 and F-C10.
  FR-20 fixes the three blockers.
  FR-20 records the two nits in the plan.
  FR-18 stays reserved for the tests-repeats requirement.
- **Merged row identity (A-F6).** The identity of a merged row
  comes from its source entries.
  The identity holds model key, canonical id, effort, role type,
  area and suite.
  The identity comes from all runs of the source entries.
  Withdrawn runs take part in the identity.
  A withdrawn mark changes the state of its run only.
  The mark removes the run from `n`, `worst`, `median`,
  `evidence_date` and the floor.
  The mark never changes the effort of the row.
  The mark never splits the row.
  Each withdrawn run stays in the run list with state `withdrawn`.
- **Effort from all runs (A-F6).** The exporter collects giving
  efforts from all runs of the row.
  Live state takes no part in that collection.
  One giving effort gives the row effort.
  Two giving efforts give `counted: false` with reason
  `mixed run effort`.
  The record wins over the route suffix per FR-14.
  With no giving run, a named suffix gives the row effort.
  With no giving run and no named suffix, the row effort is
  `unrecorded`.
  `unrecorded` therefore needs no giving run and no named suffix.
  This requirement supersedes the non-withdrawn-runs clause in
  the FR-14 batch row effort rule.

  | Effort case | Sticky mark withdraws a run | Old suite revision withdraws runs |
  | --- | --- | --- |
  | Runs give one named effort | One row with that effort | One row with that effort |
  | Runs give `default` only | One row with effort `default` | One row with effort `default` |
  | No run gives an effort; route suffix is named | One row with the suffix effort | One row with the suffix effort |
  | No run gives an effort; route has no named suffix | One row with effort `unrecorded` | One row with effort `unrecorded` |
  | Runs give two efforts, live or withdrawn | One row, `mixed run effort` | One row, `mixed run effort` |
  | Every run is withdrawn | One row, `all runs withdrawn` | One row, `all runs withdrawn` |

- **Review rows.** Review effort keeps the FR-14 route rule.
  The review builder reads no launch record.
  A sticky withdrawn pass leaves `n`, `worst`, `median`,
  `evidence_date` and the floor per FR-17.
  A withdrawn pass never splits a review row.
  Old suite revision withdrawal does not apply to review rows.
- **Reproducer (A-F6).** The live `tracks.json` plus the
  revision-7 row for `opencode-go/kimi-k2.7-code` tests gives
  the case.
  The previous row marks the arm-b run withdrawn.
  The route holds no suffix.
  The exporter emits one row for that model, role type and suite.
  The row effort is `default`.
  The row is `counted: true`.
  `n` is 1.
  Worst and median hold the live arm values.
  The run list holds the withdrawn arm-b run with state
  `withdrawn`.
  The same result holds for a `tracks-two-arms.json` copy with
  no route suffix.
  The fixture records for both runs give `default` in that copy.
- **Named paths are required (C-F11).** A flag or an env seam
  names a path.
  A named path that is absent is a failed read.
  A named path that is not a regular file is a failed read.
  A named runs folder that is not a directory is a failed read.
  A named empty file is a failed read.
  A named path with invalid content for its type is a failed
  read.
  A failed read gives exit 2.
  Nothing publishes after a failed read.
  The last good file stays unchanged.
- **Default paths (C-F11).** Only an unnamed default path can
  mean no input.
  An absent default request file gives `"requests": []`.
  An absent default outcomes database gives no new rows.
  An absent default run_check database gives no filter and no
  filter key.
  An absent catalog is allowed only with no named catalog path.
  A named catalog path that is absent is a failed read.
  These defaults keep the FR-2, FR-4 and FR-6 results for
  unnamed paths only.

  `2` means a failed read with exit 2. A named cell gives that
  result for a flag path and for an env seam path. The requests
  row covers the named seam and the unnamed default path.

  | Source and seam | Absent | Directory or not a regular file | Empty file | Invalid content | Wrong top-level type | Null nested envelope |
  | --- | --- | --- | --- | --- | --- | --- |
  | `benchmark.json` (`--benchmark`) | `2`, named or default | `2` | `2` | `2` | `2` | `2` (`models` null or not a list) |
  | `tracks.json` (`--tracks`) | `2`, named or default | `2` | `2` | `2` | `2` | `2` (`tracks`, suite, or `models` null or wrong type) |
  | `review.json` (`--review`) | `2`, named or default | `2` | `2` | `2` | `2` | `2` (`routes` null or not a list) |
  | `real-work.json` (`--real-work`) | `2`, named or default | `2` | `2` | `2` | `2` | `2` (`producer` or `checker` null or not a list) |
  | routes (`--routes`) | `2`, named or default | `2` | `2` | `2` | `2` | `2` (`allowedRoutes` null or not a list) |
  | catalog (`--catalog`) | `2` if named; no catalog if unnamed | `2` | `2` | `2` | `2` | `2` (`data` null or not a list) |
  | requests (`--requests`; default path) | `2` if named; `requests` `[]` if the default path is absent | `2` | `2` | `2` | `2` | `2` (`generated_at` or `requests` null or wrong type) |
  | runs folder (`--runs-dir`) | `2` if named; no run records if the default path is absent | `2` if not a directory; publication if a directory | `2` for a file; publication for an empty directory | Publication per run record | Publication per run record | Publication per run record |
  | outcomes database (`--outcomes-db`) | `2` if named; no new rows if the default path is absent | `2` | `2` | `2` | not applicable | not applicable |
  | run_check database (`--run-check`) | `2` if named; no filter if the default path is absent | `2` | `2` | `2` | not applicable | not applicable |

- **Changed cells (C-F11).** Four absent cells change from
  publication to exit 2.
  The cells are catalog, outcomes database, run_check database
  and runs folder with a named absent path.
  A named runs-folder path that is a regular file also changes
  to exit 2.
  The bc76629 code reaches publication in each changed cell.
  This requirement supersedes the FR-12 sentence that allows a
  named missing catalog file.
- **Database and nested notes (C-F11).** SQLite sources hold no
  JSON envelope.
  A missing `runs` or `run_check` table is a failed read.
  A missing required column is a failed read.
  The required run_check columns are `run_id`, `state` and
  `left_pick`.
  `ran_on` stays optional in the reader as today.
  An absent suite key in `tracks.json` stays skipped per FR-17
  and FR-19.
  A present suite with a null or non-object value is a failed
  read per FR-19.
  Missing or unreadable records inside a present runs folder
  keep the FR-13 result.
  Each such run gets date null and no effort.
- **Paths outside the table (C-F11).** Paths outside this table
  keep their present rules.
  `--out` already needs a path per FR-12.
  An absent `--previous` path still gives no previous document.
  `--outcomes-input` opens only on the FR-4 filtered path per
  FR-12.
- **Reproducer (C-F11).** A missing path in `--outcomes-db` or
  `BENCH_EVIDENCE_OUTCOMES_DB` gives exit 2.
  The previous file holds 42 outcome rows in the reproducer.
  The last file stays byte-identical after that run.
- **Non-finite numbers (C-F12).** Python JSON reading accepts
  `NaN`, `Infinity` and `-Infinity`.
  JSON text `1e309` also reads as infinity in Python.
  A non-finite numeric field of a source entry is a malformed
  value.
  The row gets `counted: false`.
  The reason names the field as `non-finite <field>`.
  The published value of that field is null where the field
  publishes directly.
  No document contains `NaN` or `Infinity`.

  | Source entry | Numeric fields | Reason and published result |
  | --- | --- | --- |
  | `benchmark.json` model | `score.total` | `non-finite score.total`; `counted: false` |
  | `benchmark.json` model | `usage.input`, `usage.output`, `usage.cacheRead`, `usage.cacheWrite` | `non-finite usage.<field>`; that token value is null |
  | `benchmark.json` model | `repeats.totals` run scores | `non-finite score`; run score is null |
  | `tracks.json` model | `total` | `non-finite total`; `counted: false` |
  | `tracks.json` model | `repeats.totals` run scores | `non-finite score`; run score is null |
  | `benchmark.json` and `tracks.json` models | `repeats.n` | `non-finite repeats.n`; `counted: false` |
  | `benchmark.json` and `tracks.json` models | `repeats.median`, `repeats.worst` | `non-finite repeats.median` or `non-finite repeats.worst`; `counted: false` |
  | `review.json` counted pass | `score` | `pass <n> non-finite score`; run score is null |
  | `review.json` counted pass | `blocker_recall`, `false_claims` | `pass <n> non-finite <field>`; run value is null |
  | `real-work.json` producer | `tasks`, `accepted`, `pass`, `fail`, `error`, `escapes`, `runs` | `non-finite <field>`; `counted: false`; the published count is null |
  | `real-work.json` producer | `first_round.value`, `mean_rework` | `non-finite <field>`; `counted: false`; the derived value is null |
  | `real-work.json` checker | `runs`, `pass`, `fail`, `error`, `escapes` | `non-finite <field>`; `counted: false`; the published count is null |
  | `real-work.json` checker | `pass_rate.value` | `non-finite pass_rate.value`; `counted: false` |
  | outcomes database | `decided`, `pass`, `fail`, `pass_rate` | No copied numeric field; computed values stay finite |

- **Non-finite precedence (C-F12).** A missing or null field
  keeps its FR-17 reason.
  A non-finite field takes the non-finite reason for that field.
  One row takes the first defect in the FR-17 field order.
  Worst and median cover finite live scores only.
  Worst and median are null when no finite live score remains.
- **Serializer backstop (C-F12).** The publication serializer
  uses `allow_nan` false.
  A serialization violation is a failed read.
  The exporter exits 2 and publishes nothing for that violation.
  The last good file stays unchanged.
- **Reproducers (C-F12).** A complete review route holds three
  passes with score `NaN` in one case.
  The same route holds score `1e309` in the second case.
  Each row is `counted: false` with reason
  `pass <n> non-finite score`.
  The output document parses as strict JSON.
- **Aggregate guard (A-F9).** The FR-19 guard stays in force.
  A counted row with null `n`, `worst` or `median` gets
  `counted: false`.
  The reason is `missing score`.
- **Revision.** The revision rises by 1 to 8.
  No schema number changes.
  The tests-repeats revision moves to 9.
- **Acceptance facts.** Green compares every row of revision 8
  with revision 7.
  Each row equals revision 7 apart from revision,
  `published_at` and `bench_commit`.
  A row changed by new live data lists its cause in the Green
  report.
  Green reports rows by role type and area.
  Green reports counted, real effort in the allowed set,
  `default`, unrecorded and dated rows.
  Green reports requests by state.
- **No model, no network.** Part A still runs no model and makes
  no network call.

### FR-21 — Revision 9: Part A fix round 4 (review findings at e0cf57b)

- **Authority.** Reviews A and C at `e0cf57b` failed Part A.
  Review B passed at `e0cf57b` with one nit.
  FR-21 is the next free number after FR-20.
  FR-18 stays reserved for the tests-repeats requirement.
  This requirement publishes revision 9.
- **Authority (findings).** Review A holds F6 and F10.
  Review C holds F-C12 and F-C13.
  Review C records F-C14 as a nit.
  Review B records F1 as a nit.
  FR-21 fixes the four blockers.
  The plan records the two nits as tech debt.
  The tech-debt file is `measure/tech-debt.md`.
  This round adds no code for the two nits.
- **One function for effort (A-F6, C-F13).** The FR-14 and FR-20
  all-runs effort rule applies to every batch row.
  The rule covers a row from a single source entry.
  The rule covers a row from several source entries.
  The exporter computes effort over all runs of the row.
  The exporter computes the mixed-effort test over all runs.
  The exporter computes row identity over all runs.
  Live and withdrawn runs take part in those computations.
  One function serves every suite and every group size.
  A withdrawal mark changes the state of its run only.
  The mark never changes effort, identity, or group size.
  The mark removes the run from `n`, `worst`, `median`,
  `evidence_date` and the floor.
  This requirement extends the FR-20 merged-row rule.
  The extension covers single-entry rows without exception.
- **Giving efforts.** A run with a record that gives an effort
  contributes that effort.
  A run with no record contributes no effort.
  A run with an unconfirmed record contributes no effort.
  Giving efforts come from live and withdrawn runs alike.
  One giving effort gives the row effort.
  Two giving efforts give a mixed-effort row.
  No giving effort leaves the route suffix to decide.
  A named suffix gives the suffix effort in that case.
  No named suffix gives effort `unrecorded` in that case.
  The record wins over the route suffix per FR-14.
- **Effort table premise.** The LIVE, STICKY and ALLWD rows
  apply with one source entry and with several entries.
  The expected effort, counted value and reason are the same.
  The OLDREV rows split by entry count in the next table.
  `fixture_revision` is an entry-level field in both sources.
  An old suite revision on a single entry withdraws every run.
  A single-entry OLDREV row therefore takes the all-withdrawn form.
  An old suite revision on several entries can withdraw
  the runs of one entry only.
  A several-entry OLDREV row keeps the one-withdrawn form.
  One withdrawn run in a single entry comes only from
  a sticky mark in the previous file.
  The table assumes that all other count rules pass.
  The table assumes that at least one live run remains.
  The all-withdrawn rows state the exception to that assumption.
  The single-entry OLDREV rows state that exception too.
  Mixed-effort rows in the table use a plain route.
  A mixed row takes effort `unrecorded` on a plain route.
  A mixed row with a named suffix takes the suffix effort.
  The counted value and the reason stay the same then.
  `all runs withdrawn` wins over `mixed run effort`.
  That precedence applies when no live run remains.
  Field defects keep the first-defect reason in the numeric rule.
  The effort table excludes rows with a field defect.

  | Case | Entries | Giving efforts over all runs | Run state | Effort | counted | Reason |
  | --- | --- | --- | --- | --- | --- | --- |
  | E-DEF-LIVE | one or several | all `default` | all live | `default` | true | null |
  | E-DEF-STICKY | one or several | all `default` | one withdrawn by sticky mark | `default` | true | null |
  | E-DEF-OLDREV-1 | one | all `default` | all runs withdrawn by old suite revision | `default` | false | `all runs withdrawn` |
  | E-DEF-OLDREV-N | several | all `default` | runs of one entry withdrawn by old suite revision | `default` | true | null |
  | E-DEF-ALLWD | one or several | all `default` | all withdrawn | `default` | false | `all runs withdrawn` |
  | E-NAMED-LIVE | one or several | all one named effort, high | all live | `high` | true | null |
  | E-NAMED-STICKY | one or several | all one named effort, high | one withdrawn by sticky mark | `high` | true | null |
  | E-NAMED-OLDREV-1 | one | all one named effort, high | all runs withdrawn by old suite revision | `high` | false | `all runs withdrawn` |
  | E-NAMED-OLDREV-N | several | all one named effort, high | runs of one entry withdrawn by old suite revision | `high` | true | null |
  | E-NAMED-ALLWD | one or several | all one named effort, high | all withdrawn | `high` | false | `all runs withdrawn` |
  | E-MIXHL-LIVE | one or several | high and low | all live | `unrecorded` | false | `mixed run effort` |
  | E-MIXHL-STICKY | one or several | high and low | one withdrawn by sticky mark | `unrecorded` | false | `mixed run effort` |
  | E-MIXHL-OLDREV-1 | one | high and low | all runs withdrawn by old suite revision | `unrecorded` | false | `all runs withdrawn` |
  | E-MIXHL-OLDREV-N | several | high and low | runs of one entry withdrawn by old suite revision | `unrecorded` | false | `mixed run effort` |
  | E-MIXHL-ALLWD | one or several | high and low | all withdrawn | `unrecorded` | false | `all runs withdrawn` |
  | E-MIXDEF-LIVE | one or several | `default` and high | all live | `unrecorded` | false | `mixed run effort` |
  | E-MIXDEF-STICKY | one or several | `default` and high | one withdrawn by sticky mark | `unrecorded` | false | `mixed run effort` |
  | E-MIXDEF-OLDREV-1 | one | `default` and high | all runs withdrawn by old suite revision | `unrecorded` | false | `all runs withdrawn` |
  | E-MIXDEF-OLDREV-N | several | `default` and high | runs of one entry withdrawn by old suite revision | `unrecorded` | false | `mixed run effort` |
  | E-MIXDEF-ALLWD | one or several | `default` and high | all withdrawn | `unrecorded` | false | `all runs withdrawn` |
  | E-NOREC-SUFFIX-LIVE | one or several | no giving run; named suffix high | all live | `high` | true | null |
  | E-NOREC-SUFFIX-STICKY | one or several | no giving run; named suffix high | one withdrawn by sticky mark | `high` | true | null |
  | E-NOREC-SUFFIX-OLDREV-1 | one | no giving run; named suffix high | all runs withdrawn by old suite revision | `high` | false | `all runs withdrawn` |
  | E-NOREC-SUFFIX-OLDREV-N | several | no giving run; named suffix high | runs of one entry withdrawn by old suite revision | `high` | true | null |
  | E-NOREC-SUFFIX-ALLWD | one or several | no giving run; named suffix high | all withdrawn | `high` | false | `all runs withdrawn` |
  | E-NOREC-PLAIN-LIVE | one or several | no giving run; plain route | all live | `unrecorded` | true | null |
  | E-NOREC-PLAIN-STICKY | one or several | no giving run; plain route | one withdrawn by sticky mark | `unrecorded` | true | null |
  | E-NOREC-PLAIN-OLDREV-1 | one | no giving run; plain route | all runs withdrawn by old suite revision | `unrecorded` | false | `all runs withdrawn` |
  | E-NOREC-PLAIN-OLDREV-N | several | no giving run; plain route | runs of one entry withdrawn by old suite revision | `unrecorded` | true | null |
  | E-NOREC-PLAIN-ALLWD | one or several | no giving run; plain route | all withdrawn | `unrecorded` | false | `all runs withdrawn` |

- **Effort reproducers.** The Red cases take these rows verbatim.
  Each reproducer is a named row for the generated tests.
  R-E-A1 (Review A F6): the single build entry for
  `opencode-go/longcat-2.5` holds three runs.
  The three run records all give `default`.
  The previous row marks all three runs withdrawn.
  The exporter emits one row with effort `default`.
  The row is `counted: false` with `all runs withdrawn`.
  The row `n` is 0.
  R-E-A2 (Review A F6): one `tracks-two-arms.json` entry holds
  `repeats.runs` `[xh-a-fr20-r1, xl-b-fr20-r1]`.
  The plain route is `opencode-go/kimi-fr17`.
  The live records give high and low.
  The previous row withdraws the low run.
  The exporter emits `counted: false` with `mixed run effort`.
  The row effort is `unrecorded`.
  The row `n` is 1.
  Worst and median hold the live high score 98.5.
  R-E-C1 (Review C F-C13): a single benchmark entry holds
  two runs on a plain route.
  The records give high and low.
  A sticky mark withdraws the low run.
  The exporter emits `counted: false` with `mixed run effort`.
  The row effort is `unrecorded`.
  R-E-C2 (Review C F-C13): a single entry holds two runs.
  The two records both give `default`.
  An old suite revision on that entry withdraws every run.
  The exporter emits one row with effort `default`.
  The row is `counted: false` with `all runs withdrawn`.
  The one-withdrawn form of R-E-C2 uses a sticky mark.
  That form withdraws one run by sticky mark only.
  That form emits effort `default` with `counted: true`.
  That form takes a null reason.
- **Non-finite values (A-F10, C-F12).** Python JSON reading
  accepts `NaN`, `Infinity` and `-Infinity`.
  JSON text `1e309` also reads as infinity in Python.
  A non-finite numeric field is a malformed value.
  The row takes `counted: false` for that defect class.
  No document contains `NaN` or `Infinity`.
- **First-defect precedence.** The exporter checks fields in
  the fixed order of the next table.
  The first defect in that order names the reason.
  A defect is a missing field or a null required field.
  A defect is an invalid field value.
  A defect is a non-finite field value.
  A missing field wins over a non-finite later field.
  A missing `score.total` wins over non-finite `repeats.n`.
  A missing `blocker_recall` wins over a non-finite `score`.
  A non-finite earlier field wins over a missing later field.
  Later defects change published values under the null rule.
  Later defects never replace the first-defect reason.
  Missing-field reasons keep the FR-17 reason text.
  Non-finite reasons read `non-finite <field>`.
  Review pass reasons keep the `pass <n>` prefix.
  Run-score reasons read `non-finite score` for batch rows.
  Run-score reasons read `pass <n> non-finite score` for review.
- **Finite aggregates.** One aggregate function serves every
  suite and every group size for batch rows.
  The same function serves review rows over live passes.
  Worst and median cover finite live scores only.
  A group size makes no exception to that computation.
  A non-finite run score enters no aggregate.
  A missing or null run score enters no aggregate.
  `n` counts live runs with a finite score.
  `n` also counts live runs with a missing score.
  `n` excludes live runs with a non-finite score.
  The non-finite run keeps state `counted` in the run list.
  That run publishes score null.
  A non-finite score is a malformed value and enters no count
  or aggregate, while the run list keeps the run visible.
  Worst and median are null with no finite live score.
  The row is `counted: false` in that case.
  The existing `missing score` guard stays in force.
  That guard applies to missing-score rows with null aggregates.
  This bullet supersedes the FR-17 invariant `n` equals the
  live run count for non-finite scores only.
- **Published null rule.** Every published numeric field with
  a non-finite source value publishes null.
  No published field publishes 0 for a non-finite source.
  A derived field publishes null when an input is non-finite.
  A derived field publishes null when an input is missing.
  A finite direct field keeps its source value.
  A row never publishes one null field and one related 0.
  A producer with `tasks` NaN and `accepted` Infinity
  publishes null for `tasks` and null for `accepted`.
  That producer publishes no 0 for either field.
- **Numeric field order.** The next table fixes the order.
  The table extends the FR-20 numeric fields table.
  The FR-2 required-fields table in FR-17 gives the base order.
  This requirement supersedes the FR-20 published-value cells
  for `repeats.n`, `repeats.median` and `repeats.worst`.
  A defect in those fields makes the row uncounted.
  Published `n`, `worst` and `median` then come from runs.
  The run computation follows the finite aggregates bullet.

  | Source | Field order | Published value when a field is non-finite |
  | --- | --- | --- |
  | `benchmark.json` model | `id`; `score.total`; `usage.input`, `usage.output`, `usage.cacheRead`, `usage.cacheWrite`; `ranked`; `trust.rankable`; `repeats.n`; `repeats.runs` with run scores in run order; `repeats.median`; `repeats.worst`; `fixture_revision`; `sources.regrade` for regraded entries | `score.total` has no direct published field; the row is uncounted. Each non-finite `usage` token is null. Run score is null for that run. Published `n`, `worst` and `median` come from runs. |
  | `tracks.json` model | `slug`; `total`; `repeats.n`; `repeats.runs` with run scores in run order; `repeats.median`; `repeats.worst`; `fixture_revision` | `total` has no direct published field; the row is uncounted. Run score is null for that run. Published `n`, `worst` and `median` come from runs. |
  | `review.json` route and passes | `route`; `state`; `passes`; then passes in pass order; per pass `blocker_recall`, `false_claims`, `score` | `blocker_recall` and `false_claims` are null for that pass. `score` is null for that pass. Published `n`, `worst` and `median` cover finite live passes. |
  | `real-work.json` producer | `model`; `tasks`; `accepted`; `pass`; `fail`; `error`; `escapes`; `runs`; `first_round.value`; `mean_rework` | Each non-finite count publishes null. `known` is null when `pass` or `fail` is non-finite. `gate_runs`, `escapes` and `provider_errors` are null for non-finite `runs`, `escapes` and `error`. Derived round fields are null with a non-finite input. |
  | `real-work.json` checker | `model`; `runs`; `pass`; `fail`; `error`; `escapes`; `pass_rate.value` | Each non-finite published count is null. `pass_rate` is null for non-finite `pass_rate.value`. |
  | outcomes database | `decided`, `pass`, `fail`, `pass_rate` are computed values | No copied numeric field exists. Computed values stay finite. |

- **Numeric combination cases.** The Red cases take these rows
  verbatim.
  Each case is a named row for the generated tests.
  Rows N-B1 to N-B3 keep the fixture source aggregates.
  The fixture aggregates are worst 88 and median 90.
  Other rows use finite totals `[80, 90]` unless stated.
  Other rows use source median 85 and source worst 80.
  Other rows meet all other count rules unless stated.
  Review rows in the table hold three passes unless stated.
  Producer rows in the table hold finite `pass` and `fail`
  unless the row states a defect in those fields.
  The published values in each row follow the null rule.

  | Case | Defects | Reason | counted | Published values |
  | --- | --- | --- | --- | --- |
  | N-B1 (Review A F10) | benchmark `repeats.totals` `[NaN, NaN]` | `non-finite score` | false | run scores `[null, null]`; `n` 0; `worst` null; `median` null |
  | N-B2 (Review A F10) | benchmark `repeats.totals` `[NaN, 90]` | `non-finite score` | false | run scores `[null, 90]`; `n` 1; `worst` 90; `median` 90 |
  | N-B3 (Review C F-C12) | benchmark `repeats.totals` `[Infinity, 90]` | `non-finite score` | false | run scores `[null, 90]`; `n` 1; `worst` 90; `median` 90 |
  | N-B4 (Review A F10) | missing `id`; `score.total` NaN | `missing id` | false | run scores `[80, 90]`; `n` 2; `worst` 80; `median` 85; `score.total` publishes no field |
  | N-B5 (Review C F-C12) | missing `score.total`; `repeats.n` Infinity | `missing score.total` | false | run scores `[80, 90]`; `n` 2; `worst` 80; `median` 85 |
  | N-B6 | `score.total` NaN; `repeats.n` Infinity | `non-finite score.total` | false | run scores `[80, 90]`; `n` 2; `worst` 80; `median` 85 |
  | N-B7 | `repeats.median` Infinity; totals `[80, 90]` | `non-finite repeats.median` | false | run scores `[80, 90]`; `n` 2; `worst` 80; `median` 85 |
  | N-B8 | `repeats.median` Infinity; `repeats.worst` Infinity | `non-finite repeats.median` | false | run scores `[80, 90]`; `n` 2; `worst` 80; `median` 85 |
  | N-B9 | `usage.output` Infinity; totals `[80, 90]` | `non-finite usage.output` | false | output token null; other tokens keep finite values; `n` 2; `worst` 80; `median` 85 |
  | N-T1 (Review C F-C12) | tracks single run score Infinity; source worst and median 92 | `non-finite score` | false | run score null; `n` 0; `worst` null; `median` null |
  | N-T2 | tracks `repeats.totals` `[NaN, 90]` | `non-finite score` | false | run scores `[null, 90]`; `n` 1; `worst` 90; `median` 90 |
  | N-R1 (Review C F-C12) | pass 1 missing `blocker_recall`; pass 1 `score` NaN; passes 2 and 3 finite 90 and 80 | `pass 1 missing blocker_recall` | false | pass 1 `blocker_recall` null and `score` null; `n` 2; `worst` 80; `median` 85 |
  | N-R2 | three review passes with score NaN; the `1e309` form gives the same row | `pass 1 non-finite score` | false | run scores `[null, null, null]`; `n` 0; `worst` null; `median` null |
  | N-R3 | pass 1 `blocker_recall` NaN and finite `score` 90; other passes finite 80 and 70 | `pass 1 non-finite blocker_recall` | false | pass 1 `blocker_recall` null; pass 1 `score` 90; `n` 3; `worst` 70; `median` 80 |
  | N-P1 (Review C F-C12) | producer `tasks` NaN; `accepted` Infinity | `non-finite tasks` | false | `tasks` null; `accepted` null; `known` keeps the finite `pass` plus `fail` sum; derived round fields null |
  | N-P2 | producer `tasks` 20; `accepted` NaN; `pass` Infinity | `non-finite accepted` | false | `tasks` 20; `accepted` null; `known` null; derived round fields null |
  | N-C1 | checker `pass_rate.value` Infinity; counts finite | `non-finite pass_rate.value` | false | `pass_rate` null; finite counts keep their values |

- **Table-driven tests.** The Red cases for the effort class
  come from the effort table and the reproducer rows.
  The Red cases for the numeric class come from the two
  numeric tables.
  The test file loops over the table rows.
  One assertion group runs for each table row.
  The row name appears in each failure message.
  A hand-written case per reproducer takes no place of the loop.
  A fixture builder may build the input for each row.
  The builder changes no expected value in the table.
  Each output document parses as strict JSON in the cases.
- **Serializer.** The FR-20 serializer backstop stays.
  The serializer uses `allow_nan` false.
  A serialization violation exits 2 and publishes nothing.
  The last good file stays unchanged for that violation.
- **Revision.** The revision rises by 1 to 9.
  No schema number changes.
  The tests-repeats revision moves to 10.
- **Acceptance facts.** Green compares every row of revision 9
  with revision 8.
  Each row equals revision 8 apart from revision,
  `published_at` and `bench_commit`.
  A row changed by new live data lists its cause.
  Green reports rows by role type and area.
  Green reports counted rows the same way.
  Green reports real effort in the allowed set the same way.
  Green reports `default`, unrecorded and dated rows the same way.
  Green reports requests by state.
- **No model, no network.** Part A still runs no model and
  makes no network call.

### FR-22 — Revision 10: Part A hardening round (open findings at a308268 and 3c66bc9)

- **Authority.** The PM decision of 2026-12-08 04:45 ICT reads:
  "Do not accept the FR-20 edge cases as risks; fix them in the card,
  as you did. Continue as planned: the adversarial pass, then phase
  acceptance, then the push of main."
  This requirement reverses the orchestrator default of 2026-12-08.
  The default recorded the findings as accepted risks.
  FR-22 fixes the findings before phase acceptance and the push.
- **Number used.** FR-22 is the next free number after FR-21.
  FR-18 stays reserved for the tests-repeats requirement.
  This requirement publishes revision 10.
  The tests-repeats revision moves to 11.
  That move supersedes the FR-21 revision sentence.
- **Findings fixed.** Review A holds F6 and F10 at `a308268`.
  Review B holds F-B1 at `a308268`.
  Review C holds F-C12 and F-C15 at `a308268`.
  Adversarial testing holds F1 to F5 at `3c66bc9`.
  FR-22 fixes each finding in S1 to S8 below.
  B-F-B2 stays an accepted risk and open tech debt.
  F-C14 stays open tech debt.
  The raw `run_id` path-join nit stays open tech debt.
- **Table rule.** Each sub-requirement S1 to S8 holds a complete table.
  Each table cell holds an expected value.
  Red generates the test for a cell by looping over the table rows.
  A cell with no expected value blocks Red.
  Each table states its premise in the text before the table.
  A premise row assumes all other count rules pass.
  A premise row assumes no field defect outside the cells it names.

- **S1 usage tokens (B-F-B1, C-F15, A-F10a).** The benchmark source
  holds four usage fields.
  The fields are `input`, `output`, `cacheRead` and `cacheWrite`.
  The published tokens are `input`, `output`, `cache_read` and
  `cache_write`.
  The table applies to each source field independently.
  A valid token publishes its source integer value.
  A defective token publishes null.
  A defect gives `counted: false` when other rules pass.
  The reason comes from the first defect in S2 field order.
  The text `1e309` reads as Infinity in Python.
  A boolean is a wrong type, never an integer.

  | Value kind for one usage field | Published token for that field | Reason when that field is the first defect | counted effect |
  | --- | --- | --- | --- |
  | Finite integer, for example `12` | `12` | no defect from that field | no change from that field |
  | Zero, value `0` | `0` | no defect from that field | no change from that field |
  | Negative integer, for example `-1` | null | `invalid usage` | false |
  | Finite float, for example `1.5` or `12.0` | null | `invalid usage` | false |
  | Null | null | `missing usage` | false |
  | String, for example `"12"` | null | `missing usage` | false |
  | Boolean, `true` or `false` | null | `missing usage` | false |
  | Object, for example `{}` or `{"x": 1}` | null | `missing usage` | false |
  | List, for example `[]` or `[12]` | null | `missing usage` | false |
  | NaN | null | `non-finite usage.<field>` | false |
  | Infinity, also the text `1e309` | null | `non-finite usage.<field>` | false |
  | Missing key in the `usage` object | null | `missing usage` | false |

  The next table fixes combinations of defective usage fields.
  `<field>` holds the source field name of the first defect.
  The valid tokens in the token block keep their source values.
  A defective token in the block publishes null.

  | Defective usage fields, in field order | Reason | counted |
  | --- | --- | --- |
  | `input` null; `output` NaN | `missing usage` | false |
  | `input` NaN; `output` null | `non-finite usage.input` | false |
  | `input` `-1`; `output` null | `invalid usage` | false |
  | `input` valid; `output` string; `cacheRead` Infinity | `missing usage` | false |
  | `input` valid; `output` valid; `cacheRead` `-2`; `cacheWrite` missing | `invalid usage` | false |
  | `usage` missing, null or not an object | `missing usage`; whole `tokens` block null | false |

- **S2 first-defect order and derived nulls (A-F10b, C-F12).**
  The exporter checks fields in the fixed order of the next tables.
  The first defect in that order names the reason.
  A later defect never replaces the first-defect reason.
  A later defect still nulls its published value.
  Missing means the key is absent.
  Null means the JSON value `null`.
  Wrong type means a value of a type the field does not allow.
  A count field allows an integer only.
  A boolean is a wrong type for a count field.
  A finite float is a wrong type for a count field.
  A rate field allows a finite integer or a finite float.
  A defect in a required field gives `counted: false`.
  Run scores hold one exception in the batch tables below.
  A derived field holds null when an input holds a defect.
  A derived field never holds 0 from a defective input.
  A direct field holds null when its value holds a defect.
  The floor fields hold one reason exception.
  A missing producer `tasks` value takes the floor reason.
  A missing checker `runs` value takes the floor reason.
  The published floor count is still null in that case.
  The reason text keeps the value 0 in that case.
  The next tables give the reason for each field and defect kind.
  `<field>` holds the field name in the row.
  `<n>` holds the pass number for a review row.

  | Benchmark field, in order | Missing or null | Wrong type | Non-finite | Published value on a defect |
  | --- | --- | --- | --- | --- |
  | `id` | `missing id` | `missing id` | `missing id` | `counted: false` |
  | `score.total` | `missing score.total` | `missing score.total` | `non-finite score.total` | no direct field; `counted: false` |
  | `usage.input` | `missing usage` | `missing usage` | `non-finite usage.input` | `tokens.input` null |
  | `usage.output` | `missing usage` | `missing usage` | `non-finite usage.output` | `tokens.output` null |
  | `usage.cacheRead` | `missing usage` | `missing usage` | `non-finite usage.cacheRead` | `tokens.cache_read` null |
  | `usage.cacheWrite` | `missing usage` | `missing usage` | `non-finite usage.cacheWrite` | `tokens.cache_write` null |
  | `ranked` | `ranked is not true` | `ranked is not true` | `ranked is not true` | `counted: false` |
  | `trust.rankable` | `trust.rankable is not true` | `trust.rankable is not true` | `trust.rankable is not true` | `counted: false` |
  | `repeats.n` | `repeats.n below 1` | `repeats.n below 1` | `non-finite repeats.n` | `n` from runs; `counted: false` |
  | `repeats.runs` | `missing repeats.runs` | `missing repeats.runs` | `missing repeats.runs` | run list empty; `counted: false` |
  | Run scores in `repeats.totals` | no row reason from the score alone | no row reason from the score alone | `non-finite score` | run score null |
  | `repeats.median` | `missing repeats.median` | `missing repeats.median` | `non-finite repeats.median` | `median` from runs; `counted: false` |
  | `repeats.worst` | `missing repeats.worst` | `missing repeats.worst` | `non-finite repeats.worst` | `worst` from runs; `counted: false` |
  | `fixture_revision` | `missing fixture_revision` | `missing fixture_revision` | `missing fixture_revision` | `counted: false` |
  | `sources.regrade`, regraded entry only | `missing sources.regrade` | `missing sources.regrade` | `missing sources.regrade` | `counted: false` |
  | `sources.regrade`, other entries | not required | not required | not required | no defect from that field |

  | Tracks field, in order | Missing or null | Wrong type | Non-finite | Published value on a defect |
  | --- | --- | --- | --- | --- |
  | `slug` | `missing slug` | `missing slug` | `missing slug` | `counted: false` |
  | `total` | `missing total` | `missing total` | `non-finite total` | no direct field; `counted: false` |
  | `repeats.n` | `repeats.n below 1` | `repeats.n below 1` | `non-finite repeats.n` | `n` from runs; `counted: false` |
  | `repeats.runs` | `missing repeats.runs` | `missing repeats.runs` | `missing repeats.runs` | run list empty; `counted: false` |
  | Run scores in `repeats.totals` | no row reason from the score alone | no row reason from the score alone | `non-finite score` | run score null |
  | `repeats.median` | `missing repeats.median` | `missing repeats.median` | `non-finite repeats.median` | `median` from runs; `counted: false` |
  | `repeats.worst` | `missing repeats.worst` | `missing repeats.worst` | `non-finite repeats.worst` | `worst` from runs; `counted: false` |
  | `fixture_revision` | `missing fixture_revision` | `missing fixture_revision` | `missing fixture_revision` | `counted: false` |

  A run score with no row reason still enters no aggregate.
  Worst and median cover finite live scores only.
  The row takes `counted: false` with `missing score` in one case.
  That case holds when no finite live score remains.
  The FR-21 finite aggregates rule governs `n` for run scores.
  That rule counts a missing-score run in `n`.
  That rule counts a wrong-type-score run in `n`.
  That rule excludes a non-finite-score run from `n`.

  | Review field, in order | Missing or null | Wrong type | Non-finite | Published value on a defect |
  | --- | --- | --- | --- | --- |
  | `route` | entry makes no row | entry makes no row | entry makes no row | no row for that entry |
  | `state` | `route state is not complete` | `route state is not complete` | `route state is not complete` | `counted: false` |
  | `passes` | `no evidence` | `no evidence` | `no evidence` | `counted: false` |
  | Pass `blocker_recall` | `pass <n> missing blocker_recall` | `pass <n> missing blocker_recall` | `pass <n> non-finite blocker_recall` | that pass value null |
  | Pass `false_claims` | `pass <n> missing false_claims` | `pass <n> missing false_claims` | `pass <n> non-finite false_claims` | that pass value null |
  | Pass `score` | `pass <n> missing score` | `pass <n> missing score` | `pass <n> non-finite score` | that pass score null |

  Passes take part in the order in pass order.
  Each pass takes part in the order `blocker_recall` first.
  Each pass then takes `false_claims`.
  Each pass then takes `score`.
  A counted pass needs each field with a valid value.
  Value 0 counts as carried for `blocker_recall`.
  Value 0 counts as carried for `false_claims`.

  | Producer field, in order | Missing or null | Wrong type | Non-finite | Published value on a defect |
  | --- | --- | --- | --- | --- |
  | `model` | entry makes no row | entry makes no row | entry makes no row | no row for that entry |
  | `tasks` | `tasks 0 below MIN_COUNT 5` | `tasks 0 below MIN_COUNT 5` | `non-finite tasks` | `tasks` null |
  | `accepted` | `missing accepted` | `missing accepted` | `non-finite accepted` | `accepted` null |
  | `pass` | `missing pass` | `missing pass` | `non-finite pass` | `known` null |
  | `fail` | `missing fail` | `missing fail` | `non-finite fail` | `known` null |
  | `error` | `missing error` | `missing error` | `non-finite error` | `provider_errors` null |
  | `escapes` | `missing escapes` | `missing escapes` | `non-finite escapes` | `escapes` null |
  | `runs` | `missing runs` | `missing runs` | `non-finite runs` | `gate_runs` null |
  | `first_round.value` | `null rate` | `null rate` | `non-finite first_round.value` | `first_round_accepted` null |
  | `mean_rework` | `missing mean_rework` | `missing mean_rework` | `non-finite mean_rework` | `rework_rounds` null |

  | Checker field, in order | Missing or null | Wrong type | Non-finite | Published value on a defect |
  | --- | --- | --- | --- | --- |
  | `model` | entry makes no row | entry makes no row | entry makes no row | no row for that entry |
  | `runs` | `runs 0 below MIN_COUNT 5` | `runs 0 below MIN_COUNT 5` | `non-finite runs` | `gate_runs` null |
  | `pass` | `missing pass` | `missing pass` | `non-finite pass` | `known` null |
  | `fail` | `missing fail` | `missing fail` | `non-finite fail` | `known` null |
  | `error` | `missing error` | `missing error` | `non-finite error` | `provider_errors` null |
  | `escapes` | `missing escapes` | `missing escapes` | `non-finite escapes` | `escapes` null |
  | `pass_rate.value` | `null rate` | `null rate` | `non-finite pass_rate.value` | `counted: false`; no rate field publishes |

  A valid producer `tasks` value below 5 takes the floor reason.
  The reason reads `tasks <n> below MIN_COUNT 5`.
  `<n>` holds that valid value in that case.
  A valid checker `runs` value below 5 takes the floor reason.
  The reason reads `runs <n> below MIN_COUNT 5`.
  A valid count of 0 or more publishes that count direct.
  The order rule of FR-17 keeps its place after the field defects.
  A built row breaks that order only with valid field values.
  The reason then reads `accepted, known and tasks out of order`.
  That reason never replaces a first field defect.
  A checker row keeps the revision 9 field set.
  A checker row publishes no `pass_rate` field at revision 10.
  The checker rate value gates `counted` only.

  The next table fixes each derived field.
  A row with no finite input publishes null for that field.
  `counted: false` holds for each defect row in the tables above.

  | Derived or direct field | Row kind | Inputs | Value when an input holds a defect | Value with valid inputs |
  | --- | --- | --- | --- | --- |
  | `n`, `worst`, `median` | batch and review | live run scores after S4 dedup | `worst` and `median` null with no finite live score | FR-21 finite aggregates over live scores |
  | `tasks` | producer | `tasks` direct | null | source integer |
  | `accepted` | producer | `accepted` direct | null | source integer |
  | `known` | producer and checker | `pass` plus `fail` | null | `pass` plus `fail` |
  | `first_round_accepted` | producer | `first_round.value` times `accepted` | null | rounded product per FR-4 |
  | `rework_rounds` | producer | `mean_rework` times `tasks` | null | rounded product per FR-4 |
  | `gate_runs` | producer and checker | `runs` direct | null | source integer |
  | `escapes` | producer and checker | `escapes` direct | null | source integer |
  | `provider_errors` | producer and checker | `error` direct | null | source integer |
  | `pass_rate` | checker `real-work.json` row | `pass_rate.value` | no published field; `counted: false` | no published field; rate gates `counted` |
  | `pass_rate` | outcome row | `pass` over `decided` | no defect input exists; never null | rounded rate per FR-15 |
  | `decided`, `pass`, `fail` | outcome row | counts of database runs | no defect input exists; never null | counted integers |

  The next table holds the reviewer reproducers verbatim.
  Each reproducer is a named row for the generated tests.
  Each reproducer assumes all other fields hold valid values.

  | Case | Defects | Reason | counted | Published values |
  | --- | --- | --- | --- | --- |
  | R-S2-1 producer without `tasks`, `accepted` Infinity | `tasks` missing; `accepted` Infinity | `tasks 0 below MIN_COUNT 5` | false | `tasks` null; `accepted` null; `first_round_accepted` null; `rework_rounds` null |
  | R-S2-2 checker without `runs`, `pass_rate.value` Infinity | `runs` missing; `pass_rate.value` Infinity | `runs 0 below MIN_COUNT 5` | false | `gate_runs` null |
  | R-S2-3 producer without `accepted` | `accepted` missing; `tasks` valid at 5 or more | `missing accepted` | false | `accepted` null; `first_round_accepted` null; `known` finite |
  | R-S2-4 checker `pass` null | `pass` null; `runs` valid at 5 or more | `missing pass` | false | `known` null; `gate_runs` finite |
  | R-S2-5 producer without `tasks` alone | `tasks` missing; all other fields valid | `tasks 0 below MIN_COUNT 5` | false | `tasks` null; `rework_rounds` null |
  | R-S2-6 benchmark `usage.input` null, `repeats.n` Infinity | `usage.input` null; `repeats.n` Infinity | `missing usage` | false | `tokens.input` null |

- **S3 effort source (A-F6).** This sub-requirement governs batch rows.
  A named suffix is `high`, `medium`, `low` or `xhigh`.
  A `default` suffix is not a named suffix.
  An unknown-word suffix is not a named suffix.
  No suffix means the route holds no `#` part.
  A giving record holds confirmed launch evidence per FR-14.
  A named record kind holds giving runs with one named effort.
  A `default` record kind holds giving runs that give `default`.
  A missing record kind holds no giving run.
  No record, an unconfirmed record and a missing field give the
  missing record kind.
  A giving record wins over the route suffix.
  The suffix applies only with the missing record kind.
  A named suffix then gives that suffix effort.
  Each other suffix then gives effort `unrecorded`.
  The table assumes the giving records agree on one effort.
  The FR-21 mixed-effort rows govern disagreeing records.
  The table assumes all other count rules pass.
  Each cell gives the row effort and the reason.

  | Route suffix kind | Record named | Record `default` | Record missing |
  | --- | --- | --- | --- |
  | Named, `high`, `medium`, `low` or `xhigh` | record effort; reason null | `default`; reason null | suffix effort; reason null |
  | `default` | record effort; reason null | `default`; reason null | `unrecorded`; reason null |
  | Unknown word | record effort; reason null | `default`; reason null | `unrecorded`; reason null |
  | None, no `#` part | record effort; reason null | `default`; reason null | `unrecorded`; reason null |

  A `default` suffix never qualifies as a named effort.
  An unknown-word suffix never qualifies as a named effort.
  The Green report flags a named suffix against a giving record.
  The flag holds when the suffix effort differs from the record effort.
  Real-work effort keeps the FR-14 route rule.
  Review and no-evidence rows keep the FR-14 rule.

- **S4 regrade (adversarial F1).** The exporter deduplicates by
  `run_id` inside one row.
  One run id publishes exactly one run in the run list.
  A regraded occurrence holds `sources.regrade` as a string.
  That string differs from `sources.agent`.
  A regraded occurrence wins over a plain occurrence.
  Order in the source holds no part in that choice.
  The last regraded occurrence wins over an earlier regraded one.
  The first plain occurrence wins with no regraded occurrence.
  State `withdrawn` wins over state `regraded`.
  State `regraded` wins over state `counted`.
  `n`, `worst` and `median` cover the deduplicated live runs.
  A regraded run counts in those aggregates once.
  A withdrawn run leaves those aggregates per FR-3.
  The table assumes the run id is live unless a row states a mark.
  The table assumes scores hold finite values unless a row states one.
  The double listing of one run id never publishes.

  | Case | Source shape | Published runs for that run id | Aggregates basis |
  | --- | --- | --- | --- |
  | R-S4-1 | One entry; run id once; not regraded; score 20 | one run, score 20, state `counted` | that score once |
  | R-S4-2 | One entry; run id once; regraded; score 90 | one run, score 90, state `regraded` | that score once |
  | R-S4-3 | One entry; run id twice in `repeats.runs`; totals 20 then 90; regraded | one run, score 90, state `regraded` | score 90 once; `n` gains 1 for that id |
  | R-S4-4 | One entry; run id twice; totals 20 then 90; not regraded | one run, score 20, state `counted` | score 20 once; `n` gains 1 for that id |
  | R-S4-5 | Two entries; run id in plain entry score 20 and in regraded entry score 90 | one run, score 90, state `regraded` | score 90 once; `n` gains 1 for that id |
  | R-S4-6 | Two entries in reverse order; regraded entry first with score 90; plain entry second with score 20 | one run, score 90, state `regraded` | score 90 once; `n` gains 1 for that id |
  | R-S4-7 | Two entries; two run ids; second entry regraded for its own run id | two runs; each score once; regrade run state `regraded` | each score once |
  | R-S4-8 | Regraded occurrence score equals the plain score, both 20 | one run, score 20, state `regraded` | score 20 once |
  | R-S4-9 | Winning regraded score 90; sticky withdrawn mark on that run id | one run, score 90, state `withdrawn` | run excluded from `n`, `worst`, `median` |
  | R-S4-10 | Winning regraded score non-finite | one run, score null, state `regraded` | run excluded from aggregates per FR-21 |

- **S5 request matching (adversarial F2).** A request matches a row
  only on the full model key.
  The exporter compares the full requested `model_key` string.
  The exporter compares that string to the row `model.key` string.
  No last-segment comparison takes part.
  No provider stripping takes part in the request comparison.
  A provider-qualified request key matches no row key.
  The row key never holds a stripped provider prefix.
  `scored` still needs the FR-6 conditions in full.
  The count rule, effort, role type and newer date still hold.
  The table assumes a routed model with a batch path.
  The table assumes a known effort and a known role type.
  The table states falls to `scheduled` under that premise.
  A request with an unknown effort takes `skipped` per FR-6.
  A request with an unknown role type takes `skipped` per FR-6.
  A request with no routed derived key takes `skipped`.
  The skipped reason then reads `unknown model key`.

  | Case | Requested `model_key` | Rows with that role type and effort | State | date or reason |
  | --- | --- | --- | --- | --- |
  | R-S5-1 | `family-a/sibling` | counted row key `family-a/sibling`, newer date | `scored` | row `evidence_date` |
  | R-S5-2 | `family-a/sibling` | row key `family-a/sibling`, counted false, reason `no evidence` | `scheduled` | next routine run date per FR-6 |
  | R-S5-3 | `family-a/sibling` | counted row key `family-a/sibling`, date not newer | `scheduled` | next routine run date per FR-6 |
  | R-S5-4 | `family-b/sibling` | counted newer row key `family-a/sibling` only | `scheduled` | next routine run date per FR-6 |
  | R-S5-5 | `sibling` | counted newer row key `family-a/sibling` only; no routed key `sibling` | `skipped` | `unknown model key` |
  | R-S5-6 | `opencode-go/family-a/sibling` | counted newer row key `family-a/sibling` | `skipped` | `unknown model key` |
  | R-S5-7 | `family-a/sibling` | counted newer row key `family-a/sibling`; effort differs | `scheduled` | next routine run date per FR-6 |
  | R-S5-8 | `family-a/sibling` | counted newer row key `family-a/sibling`; role type differs | `scheduled` | next routine run date per FR-6 |

- **S6 coverage identity (adversarial F3).** Coverage keys on model
  key, canonical id and role type.
  The identity holds `model.key` and `model.canonical_id`.
  The identity adds the covered role type.
  Distinct canonical ids under one key give distinct cells.
  One canonical id under one key gives one cell per role.
  A null canonical id gives one cell per role for that key.
  The canonical id resolves per FR-2.
  The current catalog resolution wins over a stored value.
  A cell holds one row or more.
  An uncovered cell holds one no-evidence row in the FR-2 shape.
  That row holds effort `unrecorded`, area `batch` and suite null.
  That row holds routes `[]` and a null `evidence_date`.
  That row holds `counted: false` with reason `no evidence`.
  Evidence rows inside a cell follow FR-2 identity.
  The table counts cells over the six role types.
  The table counts one no-evidence row for each uncovered cell.

  | Case | Routed models and catalog | Canonical identities | Cells per role type | Cells over six role types | Uncovered cell result |
  | --- | --- | --- | --- | --- | --- |
  | R-S6-1 | One routed key; no catalog resolution | one, canonical id null | 1 | 6 | one no-evidence row per cell |
  | R-S6-2 | One key from two routes; catalog gives `lab/a` and `lab/b` | two, `lab/a` and `lab/b` | 2 | 12 | one no-evidence row per uncovered cell |
  | R-S6-3 | One key from two routes; catalog gives `lab/a` for both routes | one, `lab/a` | 1 | 6 | one no-evidence row per uncovered cell |
  | R-S6-4 | Stored id `lab/a`; current catalog gives `lab/b` | one, `lab/b` | 1 | 6 | one no-evidence row per uncovered cell |
  | R-S6-5 | `lab/a` holds a counted review row; `lab/b` holds no row | two, `lab/a` and `lab/b` | 2 | 12 | `lab/b` review cell holds one no-evidence row |

- **S7 legacy and outcome rows on one identity (adversarial F4).**
  This rule is an orchestrator default.
  The PM may reverse this rule.
  A legacy row comes from `real-work.json`.
  An outcome row comes from the outcomes database.
  The two rows never merge into one row.
  Neither row disappears through that collision.
  The identity tuple holds five fields.
  The fields are model key, canonical id, effort, role type and area.
  Routes take no part in that tuple.
  One differing tuple field gives two ordinary rows.
  Each ordinary row keeps its own counted value and reason.
  A full tuple match gives two rows also.
  The outcome row keeps its FR-15 counted value and fields.
  The legacy row then takes `counted: false`.
  The legacy reason reads `duplicate identity: outcome row published`.
  The legacy row keeps its numbers.
  The legacy row keeps its tokens value and tokens note.
  The legacy row keeps its evidence date and window.
  The duplicate reason wins over a count reason on the legacy row.
  The outcome row carries decided-run counts from the run filter.
  The legacy aggregate carries no per-run filter proof.
  One identity therefore counts the outcome evidence once only.
  EV-127 keeps its legacy tests row under this rule.
  That fixture holds no colliding outcome row.
  That legacy row therefore keeps its FR-14 counted value.
  The EV-127 presence pin holds unchanged.

  | Case | Legacy row present | Outcome row present | Tuple fields | Published rows |
  | --- | --- | --- | --- | --- |
  | R-S7-1 | yes | no | not applicable | legacy row only, own counted value |
  | R-S7-2 | no | yes | not applicable | outcome row only, own counted value |
  | R-S7-3 | yes | yes | canonical id differs | two rows, each own counted value |
  | R-S7-4 | yes | yes | effort differs | two rows, each own counted value |
  | R-S7-5 | yes | yes | role type differs | two rows, each own counted value |
  | R-S7-6 | yes | yes | all five fields equal | outcome row own value; legacy row counted false, reason `duplicate identity: outcome row published`, numbers kept |
  | R-S7-7 | yes | yes | all five equal; legacy order defect also holds | outcome row own value; legacy row counted false, duplicate reason, numbers kept |
  | R-S7-8 | yes | group under 10 decided runs | not applicable | legacy row only, own counted value |

- **S8 UTC dates (adversarial F5).** The date of a run is the UTC
  calendar date of its instant.
  The exporter parses `started_at` to an instant.
  The exporter then takes the UTC calendar date of that instant.
  The literal date prefix of `started_at` takes no part.
  `evidence_date` is the newest UTC date in the outcome group.
  `window.from` is the oldest UTC date in the group.
  `window.to` is the newest UTC date in the group.
  Instant order governs the oldest and newest choices.
  A `Z` suffix marks a UTC instant.
  An offset shifts the instant to UTC before the date.
  A value with no offset counts as a UTC instant.
  A date-only value counts as midnight UTC on that date.
  A fractional seconds part parses with the instant.
  An unparseable timestamp makes the run undecided.
  That run takes no count in `decided`, `pass` or `fail`.
  That run enters no window and no `evidence_date`.
  The stderr tally counts that run under `bad_started_at`.
  A group at 10 or more parsed decided runs still gets its row.
  A group under that floor with bad runs gets no row.
  Batch run dates keep the FR-13 epoch rule.
  Legacy real-work dates keep the FR-4 source rule.

  | Case | `started_at` value | UTC date | Run counts as decided |
  | --- | --- | --- | --- |
  | R-S8-1 | `2026-12-05T01:00:00Z` | `2026-12-05` | yes |
  | R-S8-2 | `2026-12-05T01:00:00+07:00` | `2026-12-04` | yes |
  | R-S8-3 | `2026-12-05T01:00:00-05:00` | `2026-12-05` | yes |
  | R-S8-4 | `2026-12-05T23:00:00-05:00` | `2026-12-06` | yes |
  | R-S8-5 | `2026-12-05T01:00:00+00:00` | `2026-12-05` | yes |
  | R-S8-6 | `2026-12-05T01:00:00` with no offset | `2026-12-05` | yes |
  | R-S8-7 | `2026-12-05` date only | `2026-12-05` | yes |
  | R-S8-8 | `2026-12-05T01:00:00.123+07:00` | `2026-12-04` | yes |
  | R-S8-9 | null | no date; tally `bad_started_at` | no, run undecided |
  | R-S8-10 | empty string | no date; tally `bad_started_at` | no, run undecided |
  | R-S8-11 | `not-a-date` | no date; tally `bad_started_at` | no, run undecided |
  | R-S8-12 | `2026-13-40T01:00:00Z` | no date; tally `bad_started_at` | no, run undecided |

- **Revision.** The revision rises by 1 to 10.
  No schema number changes.
  No field gets removed or renamed.
- **Acceptance facts.** Green compares every row of revision 10
  with revision 9.
  Each row equals revision 9 apart from revision, `published_at`
  and `bench_commit`.
  Each row changed by new live data lists its cause.
  No live row falls in the S1 to S8 defect classes.
  A live row change beyond new live data is a defect.
  Green reports that defect in the Green report.
  Green reports rows by role type and area.
  Green reports counted rows the same way.
  Green reports real effort in the allowed set the same way.
  Green reports `default`, unrecorded and dated rows the same way.
  Green reports requests by state.
- **No model, no network.** Part A still runs no model and makes
  no network call.

### FR-23 — Part A final fix round (findings at fa7a630)

- **Authority.** The PM decision of 2026-12-08 04:45 ICT fixes
  the finding classes below in the card.
  The classes take no accepted-risk disposition.
  The orchestrator default orders one last fix round for all
  open items below.
  No new fix round starts for reviewer findings after this round.
  A later finding starts a round only on a live input fault
  in a published row.
  A later hypothetical finding goes to `measure/tech-debt.md`.
  The next re-review is a closure check only.
  The closure check covers the findings below and the live file.
- **Number used.** FR-23 is the next free number after FR-22.
  FR-18 stays reserved for the tests-repeats requirement.
- **Findings fixed.** Review A holds F11 to F14 at `fa7a630`.
  Review A holds the nit F15 at `fa7a630`.
  Review B passes at `fa7a630` and holds no finding.
  Review C holds F-C16 at `fa7a630`.
  Review C holds the nits F-C17 to F-C19 at `fa7a630`.
  Adversarial testing holds F6 and F7 at `fa7a630`.
  Adversarial F1 and F2 stay open in the cells T1 and T3 name.
  FR-23 fixes the findings in T1 to T4 below.
  The plan carries F15 and F-C19.
- **Table rule.** Each rule T1 to T4 holds a complete table.
  Each table cell holds an expected value.
  Red generates the test for a cell by looping over the table rows.
  A cell with no expected value blocks Red.
  Each table states its premise in the text before the table.

- **T1 run-id dedup (A-F11, C-F16, adversarial F1).** The exporter
  chooses the winner of one run id by the score rule first.
  A regraded occurrence beats a plain occurrence.
  The last regraded occurrence beats an earlier regraded one.
  The first plain occurrence beats a later plain one.
  The exporter applies the state to the winner next.
  A sticky withdrawn mark sets state `withdrawn` on the winner.
  An old suite revision on the winner entry sets `withdrawn`.
  An old suite revision on the losing entry takes no part.
  State `withdrawn` beats state `regraded` on the winner.
  State `regraded` beats state `counted` on the winner.
  `P<score>` denotes a plain occurrence with that score.
  `R<score>` denotes a regraded occurrence with that score.
  Source order reads left to right in each row.
  A benchmark regraded entry holds `sources.regrade` as a string.
  That string differs from `sources.agent` per FR-22 S4.
  A tracks entry holds no regrade marker.
  Each tracks occurrence is a plain occurrence.
  The regrade flag is an entry flag in one benchmark entry.
  Both occurrences in one entry hold the same kind.
  A mixed-kind pair in one entry is no possible source shape.
  The table holds one run id in the row premise.
  The table assumes finite scores and valid other fields.
  The table assumes no run-record effort or date effect.
  A live winner gives `n` 1 and `worst` and `median` at its score.
  A withdrawn winner gives `n` 0 and null `worst` and `median`.
  A review pass pair takes the first counted-state occurrence per T2.
  Rows R-T1-1 to R-T1-12 hold the permutation matrix cells.
  The matrix sits at `evidence_replay2.py:55`.
  Rows R-T1-13 to R-T1-20 hold the one-entry benchmark shapes.
  Rows R-T1-21 to R-T1-28 hold the tracks shapes.
  Rows R-T1-29 to R-T1-32 hold the review-pass shapes.
  Rows R-T1-33 to R-T1-37 hold the old-revision shapes.

  | Case | Run source and placement | Occurrences in source order | Sticky mark | Published score | Published state | Aggregates basis |
  | --- | --- | --- | --- | --- | --- | --- |
  | R-T1-1 | benchmark, two entries | `P20`, `R90` | none | 90 | `regraded` | live: `n` 1, worst and median 90 |
  | R-T1-2 (A-F11, C-F16) | benchmark, two entries | `P20`, `R90` | set | 90 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-3 (C-F16 reverse) | benchmark, two entries | `R90`, `P20` | none | 90 | `regraded` | live: `n` 1, worst and median 90 |
  | R-T1-4 (C-F16 reverse) | benchmark, two entries | `R90`, `P20` | set | 90 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-5 | benchmark, two entries | `R90`, `R70` | none | 70 | `regraded` | live: `n` 1, worst and median 70 |
  | R-T1-6 (A-F11) | benchmark, two entries | `R90`, `R70` | set | 70 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-7 | benchmark, two entries | `R70`, `R90` | none | 90 | `regraded` | live: `n` 1, worst and median 90 |
  | R-T1-8 | benchmark, two entries | `R70`, `R90` | set | 90 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-9 | benchmark, two entries | `P20`, `P90` | none | 20 | `counted` | live: `n` 1, worst and median 20 |
  | R-T1-10 | benchmark, two entries | `P20`, `P90` | set | 20 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-11 | benchmark, two entries | `P90`, `P20` | none | 90 | `counted` | live: `n` 1, worst and median 90 |
  | R-T1-12 | benchmark, two entries | `P90`, `P20` | set | 90 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-13 | benchmark, one entry, id twice | `P20`, `P90` | none | 20 | `counted` | live: `n` 1, worst and median 20 |
  | R-T1-14 | benchmark, one entry, id twice | `P20`, `P90` | set | 20 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-15 | benchmark, one entry, id twice | `P90`, `P20` | none | 90 | `counted` | live: `n` 1, worst and median 90 |
  | R-T1-16 | benchmark, one entry, id twice | `P90`, `P20` | set | 90 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-17 | benchmark, one entry, id twice | `R20`, `R90` | none | 90 | `regraded` | live: `n` 1, worst and median 90 |
  | R-T1-18 | benchmark, one entry, id twice | `R20`, `R90` | set | 90 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-19 | benchmark, one entry, id twice | `R90`, `R70` | none | 70 | `regraded` | live: `n` 1, worst and median 70 |
  | R-T1-20 | benchmark, one entry, id twice | `R90`, `R70` | set | 70 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-21 | tracks, one entry, id twice | `P20`, `P90` | none | 20 | `counted` | live: `n` 1, worst and median 20 |
  | R-T1-22 | tracks, one entry, id twice | `P20`, `P90` | set | 20 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-23 | tracks, one entry, id twice | `P90`, `P20` | none | 90 | `counted` | live: `n` 1, worst and median 90 |
  | R-T1-24 | tracks, one entry, id twice | `P90`, `P20` | set | 90 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-25 | tracks, two entries | `P20`, `P90` | none | 20 | `counted` | live: `n` 1, worst and median 20 |
  | R-T1-26 | tracks, two entries | `P20`, `P90` | set | 20 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-27 | tracks, two entries | `P90`, `P20` | none | 90 | `counted` | live: `n` 1, worst and median 90 |
  | R-T1-28 | tracks, two entries | `P90`, `P20` | set | 90 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-29 | review, one entry, pass id twice | complete 90, complete 10 | none | 90 | `counted` | live: `n` 1, worst and median 90 |
  | R-T1-30 | review, one entry, pass id twice | complete 90, complete 10 | set | 90 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-31 | review, two entries | complete 90, complete 10 | none | 90 | `counted` | live: `n` 1, worst and median 90 |
  | R-T1-32 | review, two entries | complete 10, complete 90 | none | 10 | `counted` | live: `n` 1, worst and median 10 |
  | R-T1-33 | benchmark, one entry old revision | `R20`, `R90` | none | 90 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-34 | benchmark, two entries; old revision on regraded entry | `P20` current, `R90` old | none | 90 | `withdrawn` | withdrawn: `n` 0, worst and median null |
  | R-T1-35 | benchmark, two entries; old revision on plain entry | `P20` old, `R90` current | none | 90 | `regraded` | live: `n` 1, worst and median 90 |
  | R-T1-36 | benchmark, two entries; old revision on first entry | `R90` old, `R70` current | none | 70 | `regraded` | live: `n` 1, worst and median 70 |
  | R-T1-37 | benchmark, one entry old revision | `P20`, `P90` | none | 20 | `withdrawn` | withdrawn: `n` 0, worst and median null |

  A regraded tracks occurrence is no possible source shape.
  A mixed-kind pair in one benchmark entry is no possible shape.
  Red generates no case for a shape with no possible source.
  FR-22 R-S4-1, R-S4-2, R-S4-9 and R-S4-10 keep their cells.
  A single occurrence is the winner in those cells.
  The sticky mark in R-S4-9 sets `withdrawn` on that winner.

- **T2 one aggregate function (adversarial F6, A-F12, C-F18).**
  The exporter computes the aggregates in one function.
  The function runs once for each suite row.
  The function runs after the entry merge step.
  The function runs after the run-id dedup step.
  The function reads the deduplicated live run list.
  Live means state is not `withdrawn` per FR-17.
  The function sets `n`, `worst`, `median` and `evidence_date`.
  The function sets the review floor from that same list.
  Each suite keeps its floor rule in FR-2 and FR-21.
  The review floor is 3 unique counted passes per FR-16.
  A review run id is `<route>#pass<n>` for pass number `<n>`.
  One run per pass id publishes inside one entry.
  One run per pass id publishes across merged entries.
  The first counted-state occurrence wins a pass id.
  A counted-state pass is `complete` or `provisional` per FR-16.
  FR-16 gives `complete` and `provisional` the same count value.
  FR-16 sets no rank of `complete` over `provisional`.
  A pass in another state makes no run and takes no count.
  A second counted-state occurrence of that pass id wins then.
  The table assumes route state `complete` in each row.
  The table assumes valid pass fields in each counted pass.
  The table assumes finite scores in each counted pass.
  The table states a sticky mark in a row that names one.
  `evidence_date` is the newest date among live runs.
  A discarded duplicate gives no date to the row.
  A withdrawn run gives no date to the row.

  | Case | Pass list in source order | `n` | `worst` | `median` | `evidence_date` | counted | not_counted_reason |
  | --- | --- | --- | --- | --- | --- | --- | --- |
  | R-T2-1 (A-F12) | one entry: pass 1 score 80 date `2026-12-03`; pass 1 score 80 date `2026-12-03`; pass 2 score 90 date `2026-12-03` | 2 | 80 | 85 | `2026-12-03` | false | `fewer than 3 counted passes` |
  | R-T2-2 | one entry: pass 1 score 90 date `2026-12-03`; pass 1 score 10 date `2026-12-07`; pass 2 score 80 date `2026-12-03` | 2 | 80 | 85 | `2026-12-03` | false | `fewer than 3 counted passes` |
  | R-T2-3 | one entry: pass 1 score 90 date `2026-12-03`; pass 2 score 10 date `2026-12-05`; pass 3 score 50 date `2026-12-04` | 3 | 10 | 50 | `2026-12-05` | true | null |
  | R-T2-4 | one entry: pass 1 score 30 date `2026-12-03`; pass 1 score 99 date `2026-12-07`; pass 2 score 10 date `2026-12-04`; pass 3 score 20 date `2026-12-05` | 3 | 10 | 20 | `2026-12-05` | true | null |
  | R-T2-5 | one entry: pass 1 score 70 date `2026-12-03` three times | 1 | 70 | 70 | `2026-12-03` | false | `fewer than 3 counted passes` |
  | R-T2-6 | one entry: no passes | 0 | null | null | null | false | `no evidence` |
  | R-T2-7 | one entry: three passes in a non-counted state, score 70 date `2026-12-03` each | 0 | null | null | null | false | `fewer than 3 counted passes` |
  | R-T2-8 | one entry: pass 1 state other score 5 date `2026-12-01`; pass 1 `complete` score 91 date `2026-12-04`; pass 2 `complete` score 60 date `2026-12-02`; pass 3 `provisional` score 40 date `2026-12-03` | 3 | 40 | 60 | `2026-12-04` | true | null |
  | R-T2-9 | one entry: pass 1 `complete` score 90 date `2026-12-03`; pass 1 `provisional` score 10 date `2026-12-07`; pass 2 score 80 date `2026-12-03`; pass 3 score 70 date `2026-12-03` | 3 | 70 | 80 | `2026-12-03` | true | null |
  | R-T2-10 | one entry: pass 1 `provisional` score 10 date `2026-12-07`; pass 1 `complete` score 90 date `2026-12-03`; pass 2 score 80 date `2026-12-03`; pass 3 score 70 date `2026-12-03` | 3 | 10 | 70 | `2026-12-07` | true | null |
  | R-T2-11 (adversarial F6) | two entries: first entry passes 1 to 3 scores 90, 90, 90 date `2026-12-03`; second entry passes 4 to 6 scores 10, 10, 10 date `2026-12-07` | 6 | 10 | 50 | `2026-12-07` | true | null |
  | R-T2-12 (adversarial F6 reverse) | two entries in reverse order: passes 4 to 6 scores 10, 10, 10 date `2026-12-07` first; passes 1 to 3 scores 90, 90, 90 date `2026-12-03` second | 6 | 10 | 50 | `2026-12-07` | true | null |
  | R-T2-13 | two entries: first entry passes 1 to 3 scores 90, 80, 70 date `2026-12-03`; second entry passes 1 to 3 scores 10, 20, 30 date `2026-12-07` | 3 | 70 | 80 | `2026-12-03` | true | null |
  | R-T2-14 | two entries in reverse order: passes 1 to 3 scores 10, 20, 30 date `2026-12-07` first; passes 1 to 3 scores 90, 80, 70 date `2026-12-03` second | 3 | 10 | 20 | `2026-12-07` | true | null |
  | R-T2-15 | one entry: pass 1 score 90 date `2026-12-03`; pass 2 score 80 date `2026-12-03`; pass 3 score 10 date `2026-12-07` with sticky mark on pass 3 | 2 | 80 | 85 | `2026-12-03` | false | `fewer than 3 counted passes` |

  A merged review row publishes six runs in R-T2-11 and R-T2-12.
  A merged review row publishes three runs in R-T2-13 and R-T2-14.
  Entry order changes no aggregate in R-T2-11 and R-T2-12.
  Entry order changes the winner in R-T2-13 and R-T2-14.

- **T3 request matching (A-F13, C-F17, adversarial F7).**
  The exporter matches the full requested model key.
  The scored check compares the full key string.
  The known-model check compares the full key string.
  The batch-path check compares the full key string.
  No last-segment comparison takes part in any check.
  No provider stripping takes part in any check.
  No `-free` stripping takes part in any check.
  The known-model check reads the routed keys only.
  A key is known on a routed derived key with full equality.
  A row key alone makes no key known.
  A catalog entry alone makes no key known.
  An unknown key takes `skipped` before the scored check.
  The skipped reason then reads `unknown model key`.
  The scored check keeps FR-6 in full after that check.
  A counted row needs full key, effort and role type equality.
  A counted row needs a newer `evidence_date` than `requested_at`.
  The batch-path check runs only with no scored match.
  A batch path holds on an `opencode-go` route with full equality.
  The routed routes take part in that check.
  The row routes take part in that check per B-F4.
  A catalog entry takes part with full string equality only.
  A catalog entry gives a batch path on `go` true only.
  A catalog match never makes an unknown key known.
  The table assumes a known effort and a known role type.
  The table sets `requested_at` to `2026-12-05` in each row.
  The table sets a newer row date to `2026-12-07` in each row.
  `next routine run date` denotes the FR-6 scheduled date.

  | Case | Requested key and routed route providers | Catalog premise | Evidence rows | State | date or reason |
  | --- | --- | --- | --- | --- | --- |
  | R-T3-1 (adversarial F7) | requested `unrouted`; routed keys: `control` on `opencode-go` only | no catalog entry for `unrouted` | counted row key `unrouted`, matching effort and role, date `2026-12-07` | `skipped` | `unknown model key` |
  | R-T3-2 | requested `sibling`; routed keys: `family-a/sibling` on `opencode-go` only | no catalog entry for `sibling` | counted row key `family-a/sibling`, matching effort and role, date `2026-12-07` | `skipped` | `unknown model key` |
  | R-T3-3 | requested `opencode-go/family-a/sibling`; routed keys: `family-a/sibling` on `opencode-go` | no catalog entry for the requested key | counted row key `family-a/sibling`, matching effort and role, date `2026-12-07` | `skipped` | `unknown model key` |
  | R-T3-4 (A-F13) | requested `family-b/sibling`; routed: `family-a/sibling` on `opencode-go`, `family-b/sibling` on `claude-agent` | no catalog entry for `family-b/sibling` | no counted matching row | `skipped` | `no batch path for this provider` |
  | R-T3-5 (A-F13 inverse) | requested `family-b/sibling`; routed: `family-a/sibling` on `claude-agent` first, `family-b/sibling` on `opencode-go` second | catalog in order: `family-a/sibling` with `go` false, then `family-b/sibling` with `go` true | no counted matching row | `scheduled` | next routine run date |
  | R-T3-6 (B-F4) | requested `family-b/sibling`; routed: `family-b/sibling` on `claude-agent` only | no catalog entry for `family-b/sibling` | no counted matching row; row route `opencode-go/family-b/sibling#high` held | `scheduled` | next routine run date |
  | R-T3-7 | requested `family-b/sibling`; routed: `family-b/sibling` on `claude-agent` only | catalog entry `family-b/sibling` with `go` true | no counted matching row | `scheduled` | next routine run date |
  | R-T3-8 | requested `family-b/sibling`; routed: `family-b/sibling` on `claude-agent` only | catalog entry `other/family-b/sibling` with `go` true only | no counted matching row | `skipped` | `no batch path for this provider` |
  | R-T3-9 | requested `family-a/sibling`; routed: `family-a/sibling` on `opencode-go` | no catalog entry needed | counted row key `family-a/sibling`, matching effort and role, date `2026-12-07` | `scored` | `2026-12-07` |
  | R-T3-10 | requested `family-b/sibling`; routed: `family-b/sibling` on `opencode-go` | no catalog entry needed | no row with a newer date for that key, effort and role | `scheduled` | next routine run date |
  | R-T3-11 (FR-22 R-S5-4) | requested `family-b/sibling`; routed: `family-b/sibling` on `opencode-go`, `family-a/sibling` on `opencode-go` | no catalog entry needed | counted row key `family-a/sibling` only, date `2026-12-07` | `scheduled` | next routine run date |
  | R-T3-12 (FR-22 R-S5-2, R-S5-3, R-S5-7, R-S5-8) | requested `family-a/sibling`; routed with a batch path for that key | no catalog entry needed | row for that key fails count, date, effort or role in turn | `scheduled` | next routine run date |

  FR-22 R-S5-1 to R-S5-8 keep their cells under this rule.
  R-T3-9 to R-T3-12 restate the FR-22 cells in this table.
  R-T3-1 to R-T3-8 add the unrouted and batch-path cells.
  B-F4 keeps its meaning in R-T3-6.
  B-F4 covers a same-key historical `opencode-go` route only.
  B-F4 covers a different sibling key in no row.

- **T4 usage wrong-type cells (A-F14).** The FR-22 S1 table gains
  the object and list rows in the next table.
  The rule applies to each usage field in turn.
  The fields are `input`, `output`, `cacheRead` and `cacheWrite`.
  A wrong-type token is a missing token per FR-22 S2.
  A wrong-type token publishes null for that field.
  A wrong-type token gives `counted: false` on a premise row.
  Only numeric kinds take `invalid usage` or a non-finite reason.
  A finite integer at 0 or more publishes its value.
  A negative integer or a finite float takes `invalid usage`.
  NaN or Infinity takes `non-finite usage.<field>`.
  Each other kind takes `missing usage`.
  The other kinds are null, string and boolean values.
  The other kinds are object and list values.
  The other kinds are a missing key in the `usage` object.
  A boolean is a wrong type in this rule.
  A boolean never counts as an integer in this rule.

  | Value kind for one usage field | Published token for that field | Reason when that field is the first defect | counted effect |
  | --- | --- | --- | --- |
  | Object, for example `{}` or `{"x": 1}` | null | `missing usage` | false |
  | List, for example `[]` or `[12]` | null | `missing usage` | false |

  The next table holds two combination rows for the same loop.

  | Defective usage fields, in field order | Reason | counted | Published tokens |
  | --- | --- | --- | --- |
  | `input` object; `output` NaN; other fields valid | `missing usage` | false | `input` null; `output` null; valid fields keep values |
  | `cacheWrite` list; other fields valid | `missing usage` | false | `cache_write` null; valid fields keep values |

  Red loops each field over the object and list kinds.
  Red takes each expected value from the T4 tables.
  FR-23 inserts the two kind rows into the FR-22 S1 table.
  The inserted rows hold the values in the first T4 table.

- **Revision.** The revision rises by 1 to 10 on a publish.
  No publish holds on the exit 3 path in FR-12.
  The live file at `fa7a630` is revision 9.
  Revision 9 stays published on the exit 3 path.
  No schema number changes on a publish.
  No field gets removed or renamed on a publish.
- **Acceptance facts.** Green runs the hardened exporter on
  the live inputs.
  Green reports exit 3 with no revision on that path.
  Green reports each changed row on a publish path.
  Each changed row names its T1 to T4 cause.
  Each row changed by new live data states that cause.
  A live row change in no T1 to T4 class states its cause.
  Green reports rows by role type and area for the
  published revision.
  Green reports counted, real effort, `default`, unrecorded
  and dated rows in that report.
  Green reports requests by state in that report.
- **No model, no network.** Part A still runs no model and makes
  no network call.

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
     The pick schedules only models that have a run path; there is no
     non-Go batch path in v1 or Part B.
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
- There is no non-Go batch path in v1 or Part B: `harness/run.sh`
  accepts only opencode-go (plus local and one Ark route) and is not a
  governed file. A routed non-Go model gets a `counted: false`
  `"no evidence"` row, and a request for it answers `skipped` with reason
  `"no batch path for this provider"` (FR-6). A non-Go run path is outside
  this track; it is a Backlog follow-up, not a task. The
  served-Go-id-plus-policy-row requirement in `harness/daily-pick.ts` is
  what Green retires.
- The routine names each retired step it replaces (read against the current
  job before the routine was written):
  1. The Go-only pick: `select_model()` in `harness/cron-daily.sh` picks one
     served Go id through `harness/daily-pick.ts` with the `--served`
     go-served list, and `batch.sh --model` pins one priced model from
     `harness/go-pricing.json`.
  2. The scoreless-run skip: `publish_none_exit` exits 3 on `"no docs
     change"`, so a run with no docs change publishes nothing.
  The Go hand-kept price copy (README: add a price to
  `harness/go-pricing.json`) is not retired here; it belongs to
  `go_catalog_20261203`, which already makes `go-pricing.json` legacy data.

### FR-9a — Catalog watch module

- `harness/watch-catalog.py` (Python 3 standard library only) reads a
  catalog JSON file and a previous-state JSON file, and reports what
  changed.
- Inputs: a catalog JSON path (via `--catalog`, env seam
  `BENCH_WATCH_CATALOG`), a previous-state JSON path (via `--previous`,
  env seam `BENCH_WATCH_PREV`), and a clock override (via `--clock`, env
  seam `BENCH_WATCH_CLOCK`). The `BENCH_WATCH_*` names follow the
  `BENCH_EVIDENCE_*` convention of FR-12.
- Output: one watch record JSON plus a list of events. Each event holds
  `type`, `model_key`, and `detail`.
- Exit codes: 0 means the read worked (events or none); 2 means a failed
  read.
- A missing catalog file is not a failed read: the module records no
  catalog state and emits no left-model events. A failed read applies
  only to a file that exists and is unparseable, or whose envelope key
  was renamed. The module never marks a model as left on a failed or
  renamed-envelope read.
- Event effects on evidence rows:
  - New routed model: a `counted: false` row with `not_counted_reason`
    `"no evidence"`.
  - Left model: its rows keep their stored identity (`canonical_id`,
    `family`) and are marked `counted: false` with a reason that names
    the departure.
  - Changed allowance: no row change; the reason is recorded in the day
    record, and there is no publication.
  - New or ended free offer, newer model in a routed family: no row
    change; the model enters the next pick (FR-9 step 2).

### FR-10 — Go month constraint

- The freeze ends on 2026-12-18. Until then, no new Go batch runs start.
- The routine states this as a dated rule with its end date, not as
  permanent prose.
- The freeze is Go-batch-only. A non-Go batch path is outside this track
  (FR-9 step 1), so no non-Go batch runs until a later track adds one.
  The 80 percent stop rule of FR-9 step 5 stays in force for every batch.

### FR-24 — Part B fix round (review findings at 0895423)

- **Authority.** The PM decision of 2026-12-08 04:45 ICT orders a fix.
  The decision does not accept the Part B findings.
  Review A fails at `0895423`.
  Review C fails at `0895423`.
  Review B passes at `0895423`.
  The review artifacts sit under
  `measure/runs/bench_evidence_20261207/review-*-p2-0895423.*`.
- **Number used.** FR-24 is the next free number after FR-23.
  FR-18 stays reserved for the tests-repeats requirement.
- **Findings fixed.** U1 fixes A-F1 and C-F3.
  U2 fixes A-F2.
  U3 fixes A-F3 and C-F2.
  U4 fixes C-F1, A-F6 and C-F3.
  The plan records the seven nits in `measure/tech-debt.md`.
  This round adds no code for the seven nits.
- **Orchestrator defaults.** The placement and exit path in U1 are orchestrator defaults.
  The catalog derivation and reason precedence in U2 are orchestrator defaults.
  The PM may reverse each default.
- **Late-finding stop rule.** No new fix round starts for reviewer findings after this round.
  A later finding starts a round only on a live input fault in a published row.
  A later hypothetical finding goes to `measure/tech-debt.md`.
  The next re-review is a closure check on the findings listed here.
  The closure check also covers the live file.
- **Table rule.** Each rule U1 to U4 holds a complete table.
  Each table cell holds an expected value.
  Red generates the test for a cell by looping over the table rows.
  A cell with no expected value blocks Red.
  Each table states its premise in the text before the table.

- **U1 Go freeze guard (A-F1, C-F3).** The job refuses to start a Go batch
  while the job date is before 2026-12-18.
  The job date is `BENCH_DAILY_DATE`.
  The default job date is the UTC today date.
  The job reads that date at `harness/cron-daily.sh` line 41.
  The date 2026-12-18 is named once as a constant in that file.
  The constant name is `GO_FREEZE_END`.
  One comment beside the constant cites FR-10.
  The job prints exactly one freeze line for a frozen picked model.
  The line reads `DAILY GO FROZEN until 2026-12-18`.
  The guard sits after a model pick.
  The guard sits before the first batch of that model.
  The guard sits before the dry-run planned batches.
  A frozen live model takes the guard-stop path after the pick.
  The post-batch steps still run for that model.
  The watch step still runs.
  The export step still runs.
  The publication step still runs on an export that writes a revision.
  The job exits 3 for that frozen live model.
  A frozen dry run exits 0 with no planned batch.
  A frozen dry run runs no watch, export or publication step.
  No model pick means no freeze line.
  The `no_model_end` exit stays unchanged with no model pick.
  The placement after the pick is an orchestrator default.
  The guard-stop exit path is an orchestrator default.
  The PM may reverse the placement and the exit path.
  The table premise follows.

  - Mode `live` means no `--dry-run` flag and no list mode.
  - Mode `list` means list mode with no `--dry-run` flag.
  - Mode `dry` means the `--dry-run` flag.
  - The quota guard passes in each non-frozen row.
  - The exporter stub exits 0 in each live or list picked row.
  - The job sets `BENCH_DAILY_POST` to 0 in each row.
  - The pick stub returns a model in each `yes` row.
  - The pick stub exits 3 in each `no` row.
  - `FROZEN` in the line column means the one freeze line.
  - `none` in the line column means no freeze line.
  - The watch column values are watch, export and publication in that order.
  - The batch column for a dry row means a batch dry run starts.

  | Job date | Mode | Model picked | Batch started | Job exit code | Output line | Watch, export, publication |
  | --- | --- | --- | --- | --- | --- | --- |
  | 2026-12-07 | live | yes | no | 3 | `FROZEN` | yes, yes, yes |
  | 2026-12-07 | live | no | no | 3 | none | no, no, no |
  | 2026-12-07 | list | yes | no | 3 | `FROZEN` | yes, yes, yes |
  | 2026-12-07 | list | no | no | 3 | none | no, no, no |
  | 2026-12-07 | dry | yes | no | 0 | `FROZEN` | no, no, no |
  | 2026-12-07 | dry | no | no | 0 | none | no, no, no |
  | 2026-12-17 | live | yes | no | 3 | `FROZEN` | yes, yes, yes |
  | 2026-12-17 | live | no | no | 3 | none | no, no, no |
  | 2026-12-17 | list | yes | no | 3 | `FROZEN` | yes, yes, yes |
  | 2026-12-17 | list | no | no | 3 | none | no, no, no |
  | 2026-12-17 | dry | yes | no | 0 | `FROZEN` | no, no, no |
  | 2026-12-17 | dry | no | no | 0 | none | no, no, no |
  | 2026-12-18 | live | yes | yes | 0 | none | yes, yes, yes |
  | 2026-12-18 | live | no | no | 3 | none | no, no, no |
  | 2026-12-18 | list | yes | yes | 0 | none | yes, yes, yes |
  | 2026-12-18 | list | no | no | 3 | none | no, no, no |
  | 2026-12-18 | dry | yes | yes | 0 | none | no, no, no |
  | 2026-12-18 | dry | no | no | 0 | none | no, no, no |
  | 2026-12-19 | live | yes | yes | 0 | none | yes, yes, yes |
  | 2026-12-19 | live | no | no | 3 | none | no, no, no |
  | 2026-12-19 | list | yes | yes | 0 | none | yes, yes, yes |
  | 2026-12-19 | list | no | no | 3 | none | no, no, no |
  | 2026-12-19 | dry | yes | yes | 0 | none | no, no, no |
  | 2026-12-19 | dry | no | no | 0 | none | no, no, no |
  | 2027-01-01 | live | yes | yes | 0 | none | yes, yes, yes |
  | 2027-01-01 | live | no | no | 3 | none | no, no, no |
  | 2027-01-01 | list | yes | yes | 0 | none | yes, yes, yes |
  | 2027-01-01 | list | no | no | 3 | none | no, no, no |
  | 2027-01-01 | dry | yes | yes | 0 | none | no, no, no |
  | 2027-01-01 | dry | no | no | 0 | none | no, no, no |

  A frozen dry row also prints `DAILY DRY-RUN planned=0`.
  A non-frozen dry picked row plans four batch dry runs.
  The plan reads `DAILY DRY-RUN planned=4`.
  Existing tests run batches with older fixture dates.
  The Red role finds each such case by search.
  The search covers `BENCH_DAILY_DATE` in the schedule tests.
  The search covers the batch stub calls in each case.
  Known files with older fixture dates are these.
  The files are `daily-catchup.test.ts` in `harness/schedule-tests/`.
  The files also include `daily-schedule.test.ts`.
  The files also include `daily-schedule-green.test.ts`.
  The files also include `daily-publish-notice.test.ts`.
  The files also include `daily-publish-label.test.ts`.
  The files also include `daily-pick-retest.test.ts`.
  The files also include `daily-pick-board.test.ts`.
  The files also include `daily-pick-board-filter.test.ts`.
  The files also include `daily-unit-gate.test.ts`.
  The files also include `notice-seam-guard.test.ts`.
  The files also include `harness/tests/meta/standing-routine.test.ts`.
  The Red task names the exact cases that need a batch.
  Green moves a fixture date only where a case needs a batch.
  The new fixture date is on or after 2026-12-18.
  Green never weakens an assertion in such a case.
  A date-derived expectation recomputes from the new date.
  The batch assertions keep their full strength.

- **U2 left-model effect (A-F2).** This rule is an orchestrator default.
  The PM may reverse this rule.
  The exporter derives departure from the current catalog.
  The catalog is the `--catalog` input the exporter already receives.
  The exporter reads no watch input for this rule.
  The watch module `left_model` event stays a day-record event only.
  A left base is a routed Go base with no catalog entry.
  A routed Go base is `catalog_base(route)` for one routed route.
  The routed route provider is `opencode-go`.
  A successful catalog read holds a non-empty entry table.
  A missing catalog file marks nothing.
  An unparseable catalog file marks nothing.
  An unparseable file exits 2 per FR-20.
  A renamed envelope marks nothing.
  A renamed envelope exits 2 per FR-20.
  An empty catalog list marks nothing.
  A named absent catalog path exits 2 per FR-20.
  An unnamed absent catalog path gives no catalog.
  A non-Go routed model marks nothing.
  The non-Go route kinds are claude-agent, local and Ark routes.
  A row is marked only through a left base in its own routes.
  A counted row takes the left rule only when it would count.
  A would-be counted marked row takes `counted: false`.
  The reason reads `model left the public catalog`.
  The identity fields keep their no-rule values.
  The stored identity restore of FR-2 and FR-17 still applies.
  The row numbers keep their no-rule values.
  An already uncounted marked row keeps its own reason.
  A no-evidence marked row keeps reason `no evidence`.
  A row returns to its normal rule when the model returns.
  The model returns when a later catalog lists the base.
  This rule is new behaviour for the exporter.
  The rule may change live rows on a live catalog omission.
  The acceptance facts list each changed row with this rule as cause.
  A live publish under this rule is revision 10.
  The tests-repeats revision then becomes 11.
  Green updates only the lines that name that revision.
  The exit 3 path keeps revision 9 published.
  The applicability table premise follows.

  - The catalog states name the `--catalog` input state.
  - `lists the model` means a successful non-empty read with the base.
  - `omits the model` means a successful non-empty read with no base.
  - `missing file` means no catalog from an unnamed absent path.
  - `unparseable` means a present file with invalid JSON.
  - `renamed envelope` means a file with no `data` list.
  - `empty list` means a successful read with zero entries.
  - `exit 2` means no revision publishes in that row.

  | Routed route kind | Catalog state | Rule applies | Export result |
  | --- | --- | --- | --- |
  | opencode-go | lists the model | no | normal export |
  | opencode-go | omits the model | yes | marked rows per the effect table |
  | opencode-go | missing file | no | normal export |
  | opencode-go | unparseable | no | exit 2 |
  | opencode-go | renamed envelope | no | exit 2 |
  | opencode-go | empty list | no | normal export |
  | claude-agent | lists the model | no | normal export |
  | claude-agent | omits the model | no | normal export |
  | claude-agent | missing file | no | normal export |
  | claude-agent | unparseable | no | exit 2 |
  | claude-agent | renamed envelope | no | exit 2 |
  | claude-agent | empty list | no | normal export |
  | local | lists the model | no | normal export |
  | local | omits the model | no | normal export |
  | local | missing file | no | normal export |
  | local | unparseable | no | exit 2 |
  | local | renamed envelope | no | exit 2 |
  | local | empty list | no | normal export |
  | Ark | lists the model | no | normal export |
  | Ark | omits the model | no | normal export |
  | Ark | missing file | no | normal export |
  | Ark | unparseable | no | exit 2 |
  | Ark | renamed envelope | no | exit 2 |
  | Ark | empty list | no | normal export |

  The effect table premise follows.
  Each marked row holds a left base in its routes.
  Each unmarked row holds no left base in its routes.
  Each counted row would count with no rule.
  Each uncounted row holds one own not-counted reason.
  Each no-evidence row holds reason `no evidence`.
  The previous file holds the same identity and numbers.
  The previous counted row holds `counted: true`.
  The previous uncounted row holds its own reason.
  The previous no-evidence row holds `no evidence`.

  | Rule state | Row kind | counted | not_counted_reason | Identity fields kept | Numbers kept | Revision effect of the rule |
  | --- | --- | --- | --- | --- | --- | --- |
  | marked | counted row | false | `model left the public catalog` | canonical_id and family unchanged | scores, runs and tokens unchanged | content changes; revision rises by 1 on publish |
  | marked | uncounted row | false | own reason unchanged | canonical_id and family unchanged | all numbers unchanged | no change from the rule |
  | marked | no-evidence row | false | `no evidence` | canonical_id and family unchanged | null tokens and zero counts unchanged | no change from the rule |
  | unmarked | counted row | true | null | canonical_id and family unchanged | scores, runs and tokens unchanged | no change from the rule |
  | unmarked | uncounted row | false | own reason unchanged | canonical_id and family unchanged | all numbers unchanged | no change from the rule |
  | unmarked | no-evidence row | false | `no evidence` | canonical_id and family unchanged | null tokens and zero counts unchanged | no change from the rule |

  Red loops the applicability table rows.
  Red loops the effect table rows.
  Red crosses each marked applicability row with each effect row.
  Red crosses each unmarked applicability row with each effect row.
  The row name appears in each failure message.

- **U3 monthly stop (A-F3, C-F2).** The `guard_read` function stops a batch
  when the Go monthly window is above 80 percent.
  The weekly window stops above 80 percent per FR-9 step 5.
  The monthly comparison uses `> 80` as the weekly code does.
  The table premise follows.
  The other window holds value 10 in each row.
  Each valid reading otherwise passes the guard.
  The stop line holds the source value in that row.
  A no-stop row prints no `DAILY SKIP go-guard:` line.
  A no-stop row prints the clean `DAILY GO-GUARD` line.

  | Window | Used percent | Stop | Guard line |
  | --- | --- | --- | --- |
  | weekly | 79 | no | no stop line |
  | weekly | 80 | no | no stop line |
  | weekly | 80.5 | yes | `DAILY SKIP go-guard: weekly used 80.5 percent` |
  | weekly | 99 | yes | `DAILY SKIP go-guard: weekly used 99 percent` |
  | weekly | 100 | yes | `DAILY SKIP go-guard: weekly used 100 percent` |
  | monthly | 79 | no | no stop line |
  | monthly | 80 | no | no stop line |
  | monthly | 80.5 | yes | `DAILY SKIP go-guard: monthly used 80.5 percent` |
  | monthly | 99 | yes | `DAILY SKIP go-guard: monthly used 99 percent` |
  | monthly | 100 | yes | `DAILY SKIP go-guard: monthly used 100 percent` |

  Existing schedule tests pin 100 percent for the monthly window.
  The pin sits in `harness/schedule-tests/daily-publish-notice.test.ts`.
  The cases are N14 and N15 in that file.
  The pin sits in `harness/schedule-tests/daily-schedule.test.ts`.
  The continuation cases are 6.5.32 and 6.5.37 in that file.
  The value table is case 12.19 in that file.
  Case 6.5.31 pins monthly 80 as a continuation.
  Case 6.5.31 keeps its expectation under this rule.
  The stop cases above 100 keep their stop lines.
  Green changes only the continuation expectations.
  The changed expectations are N14, 6.5.32 and 6.5.37.
  Green changes no other expectation in those cases.
  Green updates a case name only where the name states the expectation.

- **U4 README and routine text (C-F1, A-F6, C-F3).** The README states
  the nightly timer value from the committed timer file.
  The timer file is `harness/systemd/lending-desk-daily.timer`.
  The freeze sentence attributes the freeze to the job guard of U1.
  The README restores the go-pricing price-copy paragraph.
  The lost text comes from `f526b8a` in `README.md`.
  Green restores that paragraph unchanged.
  The paragraph stands in the Daily model schedule section.
  The routine text and the README state the 80 percent stop.
  The 80 percent statement covers both windows after U3.
  The table premise follows.
  Each row names one claim and one exact fragment.
  The fragment is required text in the named file.
  Red turns each table row into one standing-routine test row.

  | Claim | File | Required exact fragment |
  | --- | --- | --- |
  | Nightly timer calendar | `README.md` | `OnCalendar=*-*-* 01:00:00` |
  | Freeze attributed to the job guard | `README.md` | `The daily job guard starts no new Go batch run until 2026-12-18.` |
  | Go price-copy paragraph restored unchanged | `README.md` | When a day record lists an unpriced model, add its price to `harness/go-pricing.json`. Copy the price from `https://opencode.ai/docs/go/`. The model then becomes an untested candidate. |
  | Eighty percent stop on either window | `README.md` | `It stops batches above 80 percent on either window.` |
  | Eighty percent stop on either window | `harness/standing-routine.md` | `Stop batches above 80 percent on either the Go weekly or monthly window.` |

  The README holds no `OnCalendar=Wed,Sun` text after this fix.
  The price paragraph text matches `f526b8a` byte for byte.
  The paragraph holds no other change in text or order.

- **Revision.** No schema number changes under FR-24.
  No field gets removed or renamed under FR-24.
  The live file is revision 9 at the writing of this requirement.
  A U2 live publish rises to revision 10.
  The exit 3 path keeps revision 9 published.
- **Acceptance facts.** Green runs the gates for this round.
  Green runs the exporter on the live inputs.
  Green reports exit 3 on the no-change path.
  Green lists each changed live row with cause U2 on a publish path.
  Green proves the frozen day by the new U1 cases.
  Green reports the U3 and U4 table rows as passing.
- **No model, no network.** The exporter adds no model run.
  The exporter adds no network call under U2.

### FR-25 — Skip-day refresh (the pinned skip of 2026-12-09)

- **Authority.** The orchestrator decision of 2026-12-09 orders this
  amendment. The PM may reverse it.
- **Number used.** FR-25 is the next free number after FR-24.
  FR-18 stays reserved for the tests-repeats requirement.
- **Finding.** The live run of 2026-12-09 exited 3 at the line
  `DAILY SKIP no high-use model`. The pick held `candidates=7` and
  `eligible=0`. The job left through `no_model_end` before the watch, the
  export, and the publication. The job wrote no
  `reports/daily/2026-12-09.json` and made no evidence revision. The run of
  2026-12-08 stopped at the last-start stop. Neither day was a routine day.
  A week in which every high-use model ran never refreshes the evidence file.
- **Rule.** A pinned skip day refreshes the evidence file.
  A pinned skip is a `no_model_end` exit with `MODELS_RAN=0`.
  A pinned skip happens in list mode and in non-list mode.
  On a pinned skip day the job:
  1. writes the day record `reports/daily/<date>.json`,
  2. runs the catalog watch,
  3. runs the evidence export,
  4. runs the publication of the `PUBLISH_ALLOW` paths only, and
  5. exits 3 when nothing changed, or exits 0 after a push.
  The day record holds the pick facts of the day.
  The field `date` holds the day string.
  The field `run_ids` holds an empty list.
  The field `reason` holds the skip reason.
  The watch events go into the day record, as on any other day.
  The export reason goes into the day record, as on any other day.
  A skip day starts no model batch.
  The Go freeze of FR-10 does not apply to a skip day.
  The 80 percent stop of FR-9 step 5 does not apply to a skip day.
  The ingest does not run on a skip day.
  `DRY_RUN` and `BENCH_DAILY_PUBLISH=0` keep their current meaning.
- **Exit reasons.** The exit 3 carries the reason of the unchanged path.
  The reason strings stay `evidence: <exporter reason>` and `no docs change`.
  A push on a skip day exits 0.
  The skip reason stays in the day record after a push.
- **Relation to FR-24.** FR-25 changes the FR-24 U1 table rows where the
  model pick is `no` and the mode is `live` or `list`. The FR-25 table gives
  the expected values of those rows. The dry rows stay unchanged. The other
  FR-24 U1 rows stay unchanged. The FR-24 U1 sentence "The `no_model_end`
  exit stays unchanged with no model pick" holds for the exit code. The work
  before that exit changes.
- **Scope.** Only the `no_model_end` path changes.
  The lock stop (`DAILY SKIP lock held`) does not change.
  The memory stop (`DAILY SKIP memory: ...`) does not change.
  The not-high-use stop (`DAILY SKIP not high-use: <model>`) does not change.
  The last-start stop (`DAILY STOP last-start <time>`) does not change.
  The max-models stop does not change.
- The premise of the table follows.
  A pinned skip is a `no_model_end` exit with `MODELS_RAN=0`.
  The live mode is the default mode of the job.
  The publication covers the `PUBLISH_ALLOW` paths only.
  A change is a new evidence revision.
  The exit 3 means the day changed nothing.
  The exit 0 means the job pushed.
- Each row of the table names one case.
  Each cell of the table holds one expected value.

  | Case | Day record | Watch | Export | Publication | Exit code |
  | --- | --- | --- | --- | --- | --- |
  | Pinned skip, list mode | written; `reason` reads `no high-use model` | runs once | runs once | runs | 3 without a change; 0 after a push |
  | Pinned skip, non-list mode | written; `reason` reads `no eligible model` | runs once | runs once | runs | 3 without a change; 0 after a push |
  | Caught-up stop after a model ran | written by the model cycle | ran in the model cycle | ran in the model cycle | ran in the model cycle | 0 |
  | Last-start stop | none | none | none | none | 0 |
  | Lock stop | none | none | none | none | 3 |
  | Dry run | none | none | none | none | 0 |
  | `BENCH_DAILY_PUBLISH=0` | written; `reason` holds the skip reason | none | none | none | 3 |

- The caught-up stop keeps its current meaning.
  The last-start stop keeps its current meaning.
  The lock stop keeps its current meaning.
  The dry run keeps its current meaning.
  The publish-off run keeps its current meaning for the watch, the export,
  the publication, and the push.

### FR-26 — The exporter accepts the job's own docs/ outputs

- **Authority.** The orchestrator decision of 2026-12-09 orders this
  amendment. The PM may reverse it.
- **Number used.** FR-26 is the next free number after FR-25.
  FR-18 stays reserved for the tests-repeats requirement.
- **Finding.** The live run of 2026-12-09 printed
  `DAILY INGEST OK 2026-12-09` and `DAILY WATCH events=0`.
  It then printed `DAILY FAIL evidence: exporter exited 2`.
  The log held `dirty tree: the repository has uncommitted changes`.
  The ingest step of the same job rewrites six tracked files:
  `docs/assets/data/benchmark.json`, `docs/assets/data/bugfix.json`,
  `docs/assets/data/model-guide.json`, `docs/assets/data/real-work.json`,
  `docs/assets/data/tracks.json`, and `docs/index.html`.
  `harness/export-evidence.py` then refuses that tree.
  Every live day fails this way.
  Task 2.8 cannot pass while this defect stays.
- **Rule.** The exporter gets one optional flag, `--job-output`
  `<repo-relative path>`.
  The flag is repeatable.
  The flag name is a design default.
  Green may pick another name inside these constraints.
  With the flag, the clean-tree check ignores a tracked change only when
  its path is exactly one of the given paths.
  A tracked change is a modified, a staged, or an unstaged change.
  Any other tracked change still gives exit 2.
  That exit keeps the message `dirty tree: the repository has uncommitted
  changes`.
  That exit writes nothing.
  EV-6 keeps its meaning.
  Without the flag, the behavior is unchanged.
  `harness/cron-daily.sh` passes the job outputs on every export call.
  The output list holds seven paths.
  Six paths are the ingest outputs of the finding.
  The seventh path is the exporter's own output
  `docs/assets/data/evidence.json`.
  The job writes that file itself and overwrites it on every run.
  The exporter reads the previous revision from that working-tree file.
  A dirty `docs/assets/data/evidence.json` from the previous publication day
  passes with the flag.
  The job must not restore that file after the push, because a restore resets
  the revision.
  The ingest paths come from `PUBLISH_ALLOW`.
  The list never holds the whole `docs/` tree.
  The list never holds a `harness/`, a `measure/`, or a `reports/` path.
  `bench_commit` stays `HEAD` at export time.
  A dirty path outside the list gives exit 2, even when listed paths are
  dirty too.
  The state in the log must export.
  That state holds the six files dirty and nothing else.
  The export then exits 0 or the normal exit 3.
  A listed path must not change the exit 3 meaning.
- **Scope.** Only the dirty-tree check and the job's export call change.
  The revision rule, the atomic write, and the exit 3 reason do not change.
  The flag adds no model run and no network call.
- **Relation to FR-1 and FR-12.** The FR-1 dirty-tree sentence and the
  FR-12 exit-code sentence point to this requirement.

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
  its reason in `reports/daily/<date>.json`. A skip day records its reason
  there too (FR-25).
- AC-5: The one-page design note exists and names the part C date.

## Out of Scope

- New model runs for part A.
- The picker, its tariffs, and its cost order (advantage-pr member).
- The head-to-head duels and their intake (a later card gives the format).
- The catalog reader for routing (the picker owns it; this repo keeps its
  own catalog reader for its site).
- `spec-review.md` and `test-strategy.md` (those roles write them).
