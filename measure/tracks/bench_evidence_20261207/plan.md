# Implementation plan — bench_evidence_20261207

Publish the bench evidence file and rewrite the standing routine. Spec:
`spec.md`. Base commit: `9f4ff1f17ee3bfd2120cb0977b88aedae6697492`.

The routed list is the key `allowedRoutes` of
`~/.config/ra-quota/routes.json` (read-only). The request file is
`~/Desktop/advantage-pr/measure/reports/bench-requests.json` (read-only;
absent until advantage-pr publishes it, so v1 ships `"requests": []`).

Order with the open tracks: part A v1 reads scores as of its export; a later
`go_catalog_20261203` Phase 5 regrade becomes regraded-state input to a
later revision, never to v1. Part B Green rebases on latest `main` before
touching the shared files (`harness/cron-daily.sh`,
`harness/export-site-data.py`), and keeps each shared-file change in its own
commit.

Due dates: part A 2026-12-09, part B 2026-12-11, part C 2026-12-20 (two
routine publication days after the Go reset of 2026-12-18).

## Marker use

- `[ ]` marks a task that is open and not started.
- `[~]` marks the task that is open now.
- `[b]` marks a task that waits. It carries `deferred:<owner>` on its line.
- `[x]` marks a task that is done. Its line carries a commit SHA.

## Commit messages

- `measure(bench_evidence):` for the plan edits and the registry edits.
- `test(bench_evidence):` for the Red test commits.
- `docs(bench_evidence):` for the export, publication, doc, and routine changes.
- `fix(bench_evidence):` for the review fixes.

## Test commands

Run every test command through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`. Set
`TMPDIR=/tmp/pg-green` and `set -o pipefail` for each command.

Run one test file at a time. Exit code 75 means the load guard held the run.
Stop and retry the same command later.

Inner-loop command form:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run tests/meta/evidence-file.test.ts --maxWorkers=1"
```

Gate commands:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && npm run test:meta:logic"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_TRACK=change npm run test:meta:logic"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run schedule-tests --maxWorkers=1"
```

The third gate runs `harness/schedule-tests/*`, which pins
`harness/cron-daily.sh` that Green changes in part B. No gate may pass while
a schedule test fails.

## Phase 1: Evidence file version 1 (Part A, due 2026-12-09)

The Red role writes the tests. It changes no file outside `harness/`
test folders, fixtures, and `measure/`.

- [ ] 1.1 Red: Add `harness/tests/meta/evidence-file.test.ts` with
  fixtures under `harness/tests/meta/fixtures/evidence/`. The test checks
  the FR-1 top-level keys, the `bench-evidence/1` schema, whole-number
  revision starting at 1, ISO `published_at` from the exporter clock
  override, `bench_commit` as export-time HEAD, and one suite entry per
  suite in the suite list with `id`, `revision`, and `hash`. The test fails
  on the current tree because the file does not exist. Owner role: mid-red.
- [ ] 1.2 Red: Add the row-identity and count-rule cases to the same file.
  One row is one model, one effort, one role type, one area. Keys derive
  from route strings per FR-2 (strip note, `[1m]`, `#variant`, provider;
  lower case). Equal keys with different canonical ids never merge; two
  providers with null ids still give two rows because their routes differ
  (F2). `unrecorded` covers every area and suite (F2). A batch row counts
  only with `ranked`, `trust.rankable`, and `repeats.n >= 1`; a review row
  counts only with per-run `blocker_recall` and `false_claims`; a
  real-work row counts only at or above `MIN_COUNT` (5) with a non-null
  rate. `evidence_date` is a run or task date, never the export time. The
  suite-to-role-type table holds, and a test-writing score never publishes
  as `build`. Owner role: mid-red.
- [ ] 1.3 Red: Add the batch-row cases. Runs carry `run_id`, `date`,
  `score`, `state`, and four-class `tokens`. States are `counted`,
  `regraded`, `withdrawn`. A regrade keeps `run_id` with the
  `sources.regrade` marker. An old-revision run (below `FIXTURE_REVISION`)
  is `withdrawn`, never deleted (F3); withdrawn runs leave `n`, `worst`,
  and `median`. Review rows carry per-run `blocker_recall` and
  `false_claims`, or they do not count (F1). A malformed source row (a
  missing required field of FR-2) yields `counted: false` with a named
  reason, never a carried stale score (F1). Uncomputable is `null`, never
  0. The exporter runs against fixture dirs only, with a pinned `--clock`
  and `--bench-commit`. Owner role: mid-red.
- [ ] 1.4 Red: Add the real-work, coverage, request, and read-failure cases.
  The exporter reads the committed `real-work.json` analysis output as its
  `real_work` source (no second analysis); one merged row splits into one
  row per effort variant in its routes; real-work tokens are a total with
  null classes and a stated reason. Real-work rows exist only for `build`,
  `tests`, `record`, and `acceptance`, with checker rows separate (F4);
  `strategy` takes no row. Coverage holds one row or more, or one
  `counted: false` row with `"no evidence"` in the FR-2 shape
  (`"unrecorded"`, `batch`, null suite, null date, empty routes), for each
  routed model and role type, read from a fixture routes copy. Requests
  are `[]` until the request file exists; then each request gets `scored`,
  `scheduled`, or `skipped` with a `requested_at` reference, a counted-row
  match, and the FR-6 date and reason sources (F13). The renamed-envelope
  and empty-list cases hold: a missing envelope key publishes nothing; an
  empty routed list yields `"no evidence"` rows (F7). A failed source or
  request read (missing file, bad JSON, missing envelope key) publishes
  nothing. Owner role: mid-red.
- [ ] 1.5 Red: Run the gate test file through `heavy-run.sh`, one file at
  a time. Save the logs at `measure/runs/bench_evidence_20261207/`. Record
  the exit code and the failing case names in this task. Owner role:
  mid-red.
- [ ] 1.6 Green: Write `harness/export-evidence.py` (Python 3 standard
  library only) with the FR-12 interface (flags, env seams, `--clock`,
  `--bench-commit`, exit codes 0/1/2/3). It reads
  `docs/assets/data/benchmark.json`, `docs/assets/data/tracks.json`,
  `docs/assets/data/review.json`, the committed
  `docs/assets/data/real-work.json` analysis output,
  `harness/model-guide/routes.json` with the committed public-catalog
  snapshot, the request file when present, and the previous evidence file.
  It reads no `ra-outcomes-*.json` and makes no network call. It writes to
  a temp name and renames (FR-1). Part A runs no model and makes no network
  call. Owner role: jr-green.
- [ ] 1.7 Green: Add `docs/assets/data/evidence.json` to `PUBLISH_ALLOW`
  in `harness/cron-daily.sh`, and run the leak check
  (`harness/model-guide/leak-check.ts`) over the publish candidate before
  publication. After reviews 1.10 to 1.14 pass, publish
  `docs/assets/data/evidence.json` revision 1 on `main` with `ratings: []`
  and `"requests": []`. Commit the exporter with its output in the same
  commit. Owner role: jr-green.
- [ ] 1.8 Green: Confirm the committed Red tests at the Green HEAD. Green
  edits no test file. If a committed Red test contradicts the spec, Green
  stops and returns a blocked result whose handoff asks for a Mid Red retry.
  Owner role: jr-green.
- [ ] 1.9 Green: Run the gates. Run the three gate commands from the Test
  commands section through `heavy-run.sh`. Save the logs at
  `measure/runs/bench_evidence_20261207/`. Record the exit codes and the
  summary lines in this task. Owner role: jr-green.
- [ ] 1.10 Review A. Check the file shape, row identity, the count rule,
  and the batch rows against spec FR-1 to FR-3. Owner role: review-a.
- [ ] 1.11 Review B. Check real-work rows, coverage, requests, and ratings
  against spec FR-4 to FR-8 and FR-12. Owner role: review-b.
- [ ] 1.12 Review C. Check the exporter wiring: sources read, atomic
  publication, no live file and no network in tests, and the `npm test`
  membership of each added or changed test file. Owner role: review-c.
- [ ] 1.13 Adversarial. Try to make the file look complete while it hides a
  gap: a merged identity, a carried stale score, a filled gap from a nearby
  model, an averaged cross-suite row, a test-writing score published as
  build, a cost in a rating. Owner role: adversarial-testing.
- [ ] 1.14 Phase acceptance. Check Phase 1 against the spec and the plan.
  Run the three gate commands from the Test commands section. Owner role:
  phase-acceptance.
- [ ] 1.15 Report to the PM tools session: the part A commit id on `main`
  and the "facts changed" list (evidence file live, schema, revision, row
  counts by area and role type). Send before the 2026-12-09 due date. Owner
  role: jr-green.

## Phase 2: Standing routine (Part B, due 2026-12-11)

The Red role writes the tests. It changes no file outside `harness/`
test folders, fixtures, and `measure/`.

- [ ] 2.1 Red: Add `harness/tests/meta/standing-routine.test.ts` with
  fixtures. The test checks that `harness/standing-routine.md` exists and
  names each routine step of FR-9, the card sentence "A new or changed model
  enters the next pick", the dated Go rule of FR-10 with its 2026-12-18 end
  date, the daily budget with the 80 percent stop rule, and each retired
  step the routine replaces (the Go-only pick, the scoreless-run skip, the
  multi-file site-data set as the standing record). The test fails on the
  current tree because the routine does not exist. Owner role: mid-red.
- [ ] 2.2 Red: Add the follower cases to the same file. The daily job, the
  two routine invokers (the `harness/cron-daily.sh` header comment and the
  README "Daily model schedule" link), and the README method section follow
  the routine text. The cases fail while `harness/cron-daily.sh` still runs
  the old Go-only pick without the watch, the real-work read, and the
  one-publication rule. Owner role: mid-red.
- [ ] 2.3 Red: Run the gate test file through `heavy-run.sh`, one file at
  a time. Save the logs at `measure/runs/bench_evidence_20261207/`. Record
  the exit code and the failing case names in this task. Owner role:
  mid-red.
- [ ] 2.4 Green: Rebase on latest `main` first (shared files with
  `go_catalog_20261203` and `site_prose_20261206`). Write
  `harness/standing-routine.md` with the steps of FR-9, the watch module
  path `harness/watch-catalog.py`, and the dated Go rule of FR-10. Survey
  the current daily job first and name each retired step the routine
  replaces per FR-9. Owner role: jr-green.
- [ ] 2.5 Green: Change `harness/cron-daily.sh` (including `PUBLISH_ALLOW`
  and the header comment), `harness/daily-pick.ts` (retire the
  served-Go-id-plus-policy-row requirement; non-Go routes run through
  `harness/run.sh`), `harness/model-guide/review-run.sh`,
  `harness/model-guide/review-set.ts`, the README method section and
  schedule link to follow the routine. Each change goes with its routine
  text in matching commits. Owner role: jr-green.
- [ ] 2.6 Green: Run the routine on two successive days as launched runs
  through `heavy-run.sh` (the systemd timer path is not installed, so no
  timer run exists; NFR-4 adds none). Each run ends with one new revision
  of the evidence file, or with no publication and a recorded reason. A
  scoreless run still publishes when real-work rows or the watch changed.
  The two-in-a-row demonstration counts days with a content change; a day
  with no content change records its reason and the PM grants the
  exception (`deferred:pm`). Record both revision numbers (or the recorded
  reason with the PM exception) in this task. Owner role: jr-green.
- [ ] 2.7 Green: Confirm the committed Red tests at the Green HEAD and run
  the three gate commands from the Test commands section through
  `heavy-run.sh` (including the schedule-tests gate, which pins
  `cron-daily.sh`). Save the logs at
  `measure/runs/bench_evidence_20261207/`. Owner role: jr-green.
- [ ] 2.8 Review A. Check the routine text against FR-9: the steps, the
  routed-list and request-file inputs, the watch events, and the named
  retired steps. Owner role: review-a.
- [ ] 2.9 Review B. Check the budget, the 80 percent stop rule, and the
  dated Go rule of FR-10 (end date 2026-12-18; non-Go batches may run).
  Owner role: review-b.
- [ ] 2.10 Review C. Check that the daily job, the two routine invokers,
  and the README method section all follow the routine text, with no
  parallel path left. Owner role: review-c.
- [ ] 2.11 Adversarial. Try to keep the old behavior alive: a Go-only pick,
  a skipped watch event, a scoreless run that silently drops real-work
  changes, a budget without a stop. Owner role: adversarial-testing.
- [ ] 2.12 UX browser review. Open the published results pages at desktop
  and mobile widths after a routine publication. Check that the new revision
  renders with no empty box and no broken link. Owner role:
  ux-browser-review.
- [ ] 2.13 Phase acceptance. Check Phase 2 against the spec and the plan.
  Run the three gate commands from the Test commands section. Owner role:
  phase-acceptance.
- [ ] 2.14 Report to the PM tools session: the part B commit ids on `main`,
  the routine path, and the "facts changed" list (routine live, retired
  steps, follower files changed, two publication days). Send before the
  2026-12-11 due date. Owner role: jr-green.

## Phase 3: Ratings design note and track closeout (Part C, due 2026-12-20)

- [ ] 3.1 Write the one-page design note at
  `measure/tracks/bench_evidence_20261207/design-note-ratings.md`. It covers
  the Bradley-Terry fit, the rolling window, the batch-score start value,
  the rating interval, blindness to subscription and cost, the smallest duel
  count for a published rating, and the part C date of 2026-12-20 with its
  reason. Owner role: jr-green.
- [ ] 3.2 Final acceptance. Check the whole track at the final HEAD. Owner
  role: final-acceptance.
- [ ] 3.3 Closeout. Archive the track record and report to the PM tools
  session with what changed, the commit ids, and the "facts changed" list.
  Closeout may pass with task 3.4 still open: 3.4 waits on a card that does
  not exist yet, so it is deferred work, not unfinished work.
- [b] 3.4 Part C build (duel ratings in the exporter and the `ratings`
  entries). It waits for the expected second card with the duel result
  format; when the card arrives the work moves to its own track.
  `deferred:pm` with Task part-C card. Owner role: jr-green.
