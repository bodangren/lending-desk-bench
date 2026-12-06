# Implementation plan — bench_evidence_20261207

Publish the bench evidence file and rewrite the standing routine. Spec:
`spec.md`. Base commit: `9f4ff1f17ee3bfd2120cb0977b88aedae6697492`.

The routed list is the key `allowedRoutes` of
`~/.config/ra-quota/routes.json` (read-only). The request file is
`~/Desktop/advantage-pr/measure/reports/bench-requests.json` (read-only;
absent until advantage-pr publishes it, so v1 ships `"requests": []`).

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
```

## Phase 1: Evidence file version 1

The Red role writes the tests. It changes no file outside `harness/`
test folders, fixtures, and `measure/`.

- [ ] 1.1 Red: Add `harness/tests/meta/evidence-file.test.ts` with
  fixtures under `harness/tests/meta/fixtures/evidence/`. The test checks
  the FR-1 top-level keys, the `bench-evidence/1` schema, whole-number
  revision, ISO `published_at`, and the five suite entries with `id`,
  `revision`, and `hash`. The test fails on the current tree because the
  file does not exist. Owner role: mid-red.
- [ ] 1.2 Red: Add the row-identity cases to the same file. One row is one
  model, one effort, one role type, one area. Keys are lower case with no
  provider and no effort. Equal keys with different canonical ids never
  merge (F2). `unrecorded` covers every area and suite (F2). `evidence_date`
  is a run or task date, never the export time. Owner role: mid-red.
- [ ] 1.3 Red: Add the batch-row cases. Runs carry `run_id`, `date`,
  `score`, `state`, and four-class `tokens`. States are `counted`,
  `regraded`, `withdrawn`. A regrade keeps `run_id`. An old-revision run is
  `withdrawn`, never deleted (F3). Review rows carry per-run
  `blocker_recall` and `false_claims`, or they do not count (F1). A malformed
  source row yields `counted: false` with a named reason, never a carried
  stale score (F1). Uncomputable is `null`, never 0. Owner role: mid-red.
- [ ] 1.4 Red: Add the real-work, coverage, and request cases. Real-work
  rows exist only for `build`, `tests`, and `record`, with checker rows
  separate (F4). Coverage holds one row or more, or one `counted: false`
  row with `"no evidence"`, for each routed model and role type. Requests
  are `[]` until the request file exists; then each request gets `scored`,
  `scheduled`, or `skipped` with an exact model/effort/role/date match
  (F13). A failed source read publishes nothing (F7). Owner role: mid-red.
- [ ] 1.5 Red: Run the gate test file through `heavy-run.sh`, one file at
  a time. Save the logs at `measure/runs/bench_evidence_20261207/`. Record
  the exit code and the failing case names in this task. Owner role:
  mid-red.
- [ ] 1.6 Green: Write `harness/export-evidence.py` (Python 3 standard
  library only). It reads `docs/assets/data/benchmark.json`,
  `docs/assets/data/tracks.json`, `harness/go-catalog.ts` allowances,
  `harness/go-cost.ts` token shapes, `harness/export-site-data.py` outputs,
  `harness/model-guide/data/ra-outcomes-*.json`, review scores, and
  `SCORING.md` suite rules. It writes to a temp name and renames (FR-1).
  Part A runs no model and makes no network call. Owner role: jr-green.
- [ ] 1.7 Green: Publish `docs/assets/data/evidence.json` revision 1 on
  `main` with `ratings: []` and `"requests": []`. Commit the exporter with
  its output in the same commit. Owner role: jr-green.
- [ ] 1.8 Green: Confirm the committed Red tests at the Green HEAD. Green
  edits no test file. If a committed Red test contradicts the spec, Green
  stops and returns a blocked result whose handoff asks for a Mid Red retry.
  Owner role: jr-green.
- [ ] 1.9 Green: Run the gates. Run the two logic gates from the Test
  commands section through `heavy-run.sh`. Save the logs at
  `measure/runs/bench_evidence_20261207/`. Record the exit codes and the
  summary lines in this task. Owner role: jr-green.
- [ ] 1.10 Review A. Check the file shape, row identity, and batch rows
  against spec FR-1 to FR-3. Owner role: review-a.
- [ ] 1.11 Review B. Check real-work rows, coverage, requests, and ratings
  against spec FR-4 to FR-8. Owner role: review-b.
- [ ] 1.12 Review C. Check the exporter wiring: sources read, atomic
  publication, no live file and no network in tests, and the `npm test`
  membership of each added or changed test file. Owner role: review-c.
- [ ] 1.13 Adversarial. Try to make the file look complete while it hides a
  gap: a merged identity, a carried stale score, a filled gap from a nearby
  model, an averaged cross-suite row, a cost in a rating. Owner role:
  adversarial-testing.
- [ ] 1.14 Phase acceptance. Check Phase 1 against the spec and the plan.
  Run the two logic gates from the Test commands section. Owner role:
  phase-acceptance.

## Phase 2: Standing routine

The Red role writes the tests. It changes no file outside `harness/`
test folders, fixtures, and `measure/`.

- [ ] 2.1 Red: Add `harness/tests/meta/standing-routine.test.ts` with
  fixtures. The test checks that `harness/standing-routine.md` exists and
  names the five routine steps of FR-9, the dated Go rule of FR-10 with its
  2026-12-18 end date, the daily budget with its stop limit, and each
  retired step the routine replaces. The test fails on the current tree
  because the routine does not exist. Owner role: mid-red.
- [ ] 2.2 Red: Add the follower cases to the same file. The daily job, the
  invoking session instructions, and the README method section follow the
  routine text. The cases fail while `harness/cron-daily.sh` still runs the
  old Go-only pick without the watch, the real-work read, and the
  one-publication rule. Owner role: mid-red.
- [ ] 2.3 Red: Run the gate test file through `heavy-run.sh`, one file at
  a time. Save the logs at `measure/runs/bench_evidence_20261207/`. Record
  the exit code and the failing case names in this task. Owner role:
  mid-red.
- [ ] 2.4 Green: Write `harness/standing-routine.md` with the five steps of
  FR-9 and the dated Go rule of FR-10. Survey the current daily job first
  and name each retired step the routine replaces. Owner role: jr-green.
- [ ] 2.5 Green: Change `harness/cron-daily.sh`, the invoking session
  instructions, and the README method section to follow the routine. Each
  change goes with its routine text in matching commits. Owner role:
  jr-green.
- [ ] 2.6 Green: Run the routine twice on successive days. Each run ends
  with one new revision of the evidence file, or with no publication and a
  recorded reason. A scoreless run still publishes when real-work rows or
  the watch changed. Record both revision numbers in this task. Owner role:
  jr-green.
- [ ] 2.7 Green: Confirm the committed Red tests at the Green HEAD and run
  the gates from the Test commands section through `heavy-run.sh`. Save the
  logs at `measure/runs/bench_evidence_20261207/`. Owner role: jr-green.
- [ ] 2.8 Review A. Check the routine text against FR-9: the five steps,
  the routed-list and request-file inputs, the watch events, and the named
  retired steps. Owner role: review-a.
- [ ] 2.9 Review B. Check the budget, the stop limit, and the dated Go rule
  of FR-10. Owner role: review-b.
- [ ] 2.10 Review C. Check that the daily job, the session instructions,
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
  Run the two logic gates from the Test commands section. Owner role:
  phase-acceptance.

## Phase 3: Ratings design note and track closeout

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
- [b] 3.4 Part C build (duel ratings in the exporter and the `ratings`
  entries). It waits for the second card with the duel result format.
  `deferred:pm` with Task part-C card. Owner role: jr-green.
