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

## Governed files

The track may change these files. It changes no other file outside `measure/`.

New files:

- `docs/assets/data/evidence.json` (published output)
- `harness/export-evidence.py` (the exporter; Python 3 standard library only)
- `harness/standing-routine.md` (the routine text; default path)
- `measure/tracks/bench_evidence_20261207/design-note-ratings.md` (part C note)

Changed files:

- `harness/cron-daily.sh` (the daily job follows the routine)
- `README.md` (the "Public results site" method section follows the routine)
- Session instructions that invoke the daily job (follow the routine)
- `harness/tests/meta/evidence-file.test.ts` (part A gate test)
- `harness/tests/meta/standing-routine.test.ts` (part B gate test)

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
- **Counted row:** a row that meets the count rule of FR-2 and FR-3/FR-4.
- **Request file:** `~/Desktop/advantage-pr/measure/reports/bench-requests.json`
  (read-only; absent until advantage-pr publishes it).

## Round 2 findings fixed by this spec

Each finding below comes from round 2 of
`~/Desktop/advantage-pr/measure/archive/pm_orchestration_20261206/spec-review.md`.
The spec fixes each one before its own review.

- **F1 (malformed row):** a missing field must not silently keep or drop a
  promotion. Fix: FR-1 validation. A source row that misses a required field
  is excluded from the new revision. Its model/effort/role row becomes
  `counted: false` with a `not_counted_reason` that names the defect. The
  exporter never carries a stale counted score forward over a malformed input.
  A review row counts only when every run carries `blocker_recall` and
  `false_claims`. Three pass objects never qualify a reviewer by themselves:
  a batch review row counts only with per-run recall and false-claim values.
- **F2 (model identity collision):** equal model strings across providers must
  not merge, and one stored effort must not cover another. Fix: FR-2 identity
  rule. Rows are keyed by `(model.key, model.canonical_id, effort, role_type,
  area)`. Two providers that serve the same key with different canonical ids
  get separate rows. The `unrecorded` effort rule applies to every area and
  every suite, including unsuffixed review routes.
- **F3 (suite change, regrade, withdrawal):** an old score must not survive a
  suite change, and a regrade must not double-count. Fix: FR-3 run states.
  `suites[]` carries the hash of each suite. A regrade keeps `run_id` and
  replaces the score with state `regraded`. A run on an old suite revision is
  `withdrawn`, never deleted without a mark. When no counted run remains for
  a row, the row becomes `counted: false` with a reason.
- **F4 (Red, record, small evidence; build vs bugfix):** every role type needs
  a named source, and build and bugfix scores need a rule. Fix: FR-2 and FR-4.
  Task evidence for `tests`, `record`, and `strategy` role types comes from
  this machine's outcome export, never from batch scores. The bugfix, tests,
  and change suites feed the `build` role type as separate rows per suite id.
  The picker never averages across suites. `real_work` rows exist only for
  `build`, `tests`, and `record`. Checker rows are separate from producer
  rows.
- **F7 (freshness and publication boundary):** a partial publication must not
  mix revisions, and a failed read must not retire a working route. Fix: FR-1
  publication rule. One run ends in at most one new revision, written
  atomically. A failed catalog or source read publishes nothing and keeps the
  last good revision. A renamed catalog envelope is not an empty list. An
  empty routed list yields `counted: false` rows with a reason, never deleted
  rows.
- **F13 (request answers):** an old score must not acknowledge a new request,
  and an unservable request must not hang. Fix: FR-6. Each request
  `{id, model_key, effort, role_type}` gets `{id, state, date, reason}` with
  state `scored`, `scheduled`, or `skipped`. `scored` needs a row with a newer
  `evidence_date` for that exact model, effort, and role type. The check
  matches request date, not only presence. Until the request file exists,
  `"requests": []`.

## Functional Requirements — Part A (evidence file v1)

### FR-1 — File shape and publication

- Top-level keys are exactly: `schema`, `revision`, `published_at`,
  `bench_commit`, `suites`, `rows`, `requests`, `ratings`.
- `schema` is `"bench-evidence/1"`. A field removal or rename gets a new
  schema number.
- `revision` is a whole number. It rises by 1 with each publication.
- `published_at` is the ISO time of the publication.
- `bench_commit` is the commit of the bench that made the file.
- `suites` holds one entry per batch suite (build, bug fix, tests, change,
  review) with `id`, `revision`, and `hash` of the suite content.
- `ratings` is `[]` in v1.
- Atomic publication: the exporter writes to a temp name and renames.
- Validation: a source row that misses a required field is excluded. Its row
  becomes `counted: false` with a `not_counted_reason` that names the defect
  (fix for F1).
- A failed source or catalog read publishes nothing. The last good revision
  stays live (fix for F7).

### FR-2 — Row identity

- One row is one model, one effort, one role type, one area.
- `model.key` is lower case, with no provider and no effort.
- `model.canonical_id` and `model.family` come from the serving catalog.
  Both are `null` when no catalog gives one. The file keeps the stored value
  when a model leaves a catalog.
- Rows are keyed by `(model.key, model.canonical_id, effort, role_type,
  area)`. Equal keys with different canonical ids never merge (fix for F2).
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
- `area` is `batch` or `real_work`.
- `counted` is `true` when the row meets the count rule, else `false` with a
  `not_counted_reason`.
- `evidence_date` is the newest run or task date in the row, never the
  export time.

### FR-3 — Batch rows

- A batch row adds `suite` (`id`, `revision`), `runs`, `n`, `worst`, `median`.
- Each run holds `run_id`, `date`, `score`, `state`, and `tokens`.
- `state` is `counted`, `regraded`, or `withdrawn`.
- A regrade keeps `run_id` and replaces the score. The state is `regraded`.
- A run on an old suite revision is `withdrawn`, never silently deleted.
  When no counted run remains, the row becomes `counted: false` with a
  reason (fix for F3).
- A review row adds `blocker_recall` and `false_claims` for each run.
  A review row without per-run recall and false-claim values is not counted
  (fix for F1).
- `tokens` is always `{input, output, cache_read, cache_write}`.
- An uncomputable value is `null`, never 0.
- The bugfix, tests, and change suites feed the `build` role type as
  separate rows per suite id. No row averages across suites (fix for F4).

### FR-4 — Real-work rows

- A real-work row adds `window` (`from`, `to`), `tasks`, `known`, `accepted`,
  `first_round_accepted`, `rework_rounds`, `gate_runs`, `escapes`,
  `provider_errors`, and `tokens`.
- `known` counts tasks with a gate result. `tokens` sums all rounds and gate
  runs of the known tasks only. A task with no gate result enters no sum.
- `real_work` rows exist only for `build`, `tests`, and `record` role types.
  Checker rows are separate from producer rows.
- Task evidence for `tests`, `record`, and `strategy` comes from this
  machine's outcome export, never from batch scores (fix for F4).
- The analysis of this machine's outcome records goes into these rows. The
  picker does no second analysis of the logs.

### FR-5 — Coverage

- For each routed model and each role type: one row or more, or one
  `counted: false` row with `not_counted_reason` `"no evidence"`.
- No gap is filled with a nearby model. One score says nothing about another
  kind of work.

### FR-6 — Requests

- Until the request file exists, `"requests": []`.
- After it exists, each `{id, model_key, effort, role_type}` request gets
  `{id, state, date, reason}`.
- `state` is `scored`, `scheduled`, or `skipped`.
- `scored` needs a row with a newer `evidence_date` for that exact model,
  effort, and role type. The check matches the request date.
- `scheduled` carries the date. `skipped` carries the reason.
- A model the daily pick cannot take today still gets an answer (fix
  for F13).

### FR-7 — Ratings in v1

- `ratings` is `[]` in v1.
- The part C format is fixed now for forward compatibility. Each entry holds
  `model.key`, `effort`, `role_type`, `rating`, `interval` (`low`, `high`),
  `duels, and `window` (`from`, `to`).

### FR-8 — Quality evidence scope

- Quality evidence covers every routed model, not only Go models.
- Cost lives with the picker, never in a rating.
- Token counts are published so cost can be recomputed when an allowance
  changes. A changed allowance changes no stored score.

## Functional Requirements — Part B (standing routine)

### FR-9 — The routine text and its followers

- The routine text lives at `harness/standing-routine.md` (default path;
  the plan records any change with its reason).
- The daily job, the session instructions that invoke it, and the README
  method section all follow the routine text.
- The routine holds these steps:
  1. Evidence by role type for each routed model, from the routed list and
     the request file, with review sets as a routine step.
  2. The availability/allowance watch from the public catalogs: new model,
     left model, new/ended free offer, changed allowance, newer model in a
     routed family. Scores keep their tokens. A changed allowance changes no
     stored score.
  3. The real-work area from this machine's outcome export.
  4. One publication per run: a new revision, or no publication. A scoreless
     run still publishes when real-work rows or the watch changed.
  5. The daily budget in percent of each subscription used, with its stop
     limit.
- The routine names each retired step it replaces. Candidate retired steps:
  the Go-only daily pick, the separate-copy publication, the hand-kept price
  copy, and the scoreless-run skip. The Green role confirms the list against
  the current job before it writes the routine.

### FR-10 — Go month constraint

- At 97% until the 2026-12-18 reset, new Go batch runs wait for the reset.
- The routine states this as a dated rule with its end date, not as
  permanent prose.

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
  names the command that runs it.
- NFR-4: No member adds a timer unit.
- NFR-5: A fault becomes a replay case, not a new prose rule.
- NFR-6: Each member removes more process than it adds, and names what it
  retires.

## Acceptance Criteria

- AC-1: `docs/assets/data/evidence.json` is on `main` with every key of
  FR-1, and the part A gate test passes against the file.
- AC-2: Every routed model and role type has one row or more, or one
  `counted: false` row with `"no evidence"`.
- AC-3: The daily job, the invoking session instructions, and the README
  method section all follow `harness/standing-routine.md`.
- AC-4: Two days in a row end with a new revision of the evidence file.
- AC-5: The one-page design note exists and names the part C date.

## Out of Scope

- New model runs for part A.
- The picker, its tariffs, and its cost order (advantage-pr member).
- The head-to-head duels and their intake (a later card gives the format).
- The catalog reader for routing (the picker owns it; this repo keeps its
  own catalog reader for its site).
- `spec-review.md` and `test-strategy.md` (those roles write them).
