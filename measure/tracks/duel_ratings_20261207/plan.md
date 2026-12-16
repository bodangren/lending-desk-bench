# Implementation plan — duel_ratings_20261207

Duel ratings for the evidence file (part C of the evidence card). PM
2026-12-16 20:10: funded at rank 2; ratings due Sat 2026-12-19; C2 needs
no Go route.

PM decision 2026-12-07: light lane. No spec, no review, no gates.

Source (read only): `~/Desktop/advantage-pr/measure/reports/duel-results.json`
on master, schema `duel-results/1`. Use only results with
`counted: true`. The outcome rates quality only. It rates no cost and
no subscription.

Input note: From Fri 2026-12-18 the PR replay bench adds paired results
with source marker replay; treat them as counted duels. Today the file
holds counted results (revision 17).

## Phase 1

- [x] C1 `35f3716` Design note at `measure/tracks/duel_ratings_20261207/design-note.md`.
  The note is one page. It states the rolling window. It states the
  tie rule. It states the smallest duel count for a published rating.
  It states the Bradley-Terry fit by model, effort, and role type,
  with an interval. It states the batch-score start value for a new
  model. It keeps a free offer (`b.free` true) apart from a later paid
  offer of the same route when the fit needs it. Owner role: jr-green.
- [x] C2a `ae30f5e` Red: tests on fixtures for the Bradley-Terry fit (window 90
  days, tie rule, batch-score start value worth 4 pseudo-duels,
  200-sample bootstrap interval with a date seed, smallest count 12
  duels and 3 opponents, free class kept apart, source marker replay
  counted as a duel). Owner role: mid-red.
  Scope of the tests after the PM change of 2026-12-16 21:00: the fit with a cost block,
  `load_tokens`, the `publish` command, the exporter carry-over of `ratings` and
  `ratings_window`, and the timer units. No table and no exporter option.
  Evidence: test file `harness/tests/meta/duel-ratings.test.ts`, fixtures in
  `harness/tests/meta/fixtures/duel-ratings/`.
  Red command: `cd harness && BENCH_META=1 npx vitest run tests/meta/duel-ratings.test.ts --maxWorkers=1`
  through `heavy-run.sh`. Result: see
  `measure/runs/duel_ratings_20261207/mid-red-04b18b7.log`. The one pass,
  DR-20, is a guard on the unchanged exporter output.
  Failure reasons: `ModuleNotFoundError: duel_ratings` (fit and `load_tokens` cases),
  `can't open file harness/duel_ratings.py` (publish cases), exporter writes `[]` instead
  of the previous `ratings` (DR-21), and the two timer unit files are absent (DR-40).
  Proof that the tests can pass: a scratch reference fit, a scratch exporter patch, and
  scratch unit files made the checks pass. Those scratch files were removed and are not
  committed.
- [x] C2b `4580685` `8519b42` Green: the fit module `harness/duel_ratings.py` and the
  exporter carry-over of `ratings` and `ratings_window` in
  `harness/export-evidence.py`. Each entry holds `model.key`, `effort`,
  `role_type`, `rating`, `low`, `high`, `duels`, `cost`, and `window` from
  and to. The publish command writes only the two keys. Targeted test exit
  0; logs: `measure/runs/duel_ratings_20261207/jr-green-a7fbf62.log` and
  `measure/runs/duel_ratings_20261207/jr-green-cf5ab5b.log`. Owner role:
  jr-green.
- [x] C2c `4580685` `8519b42` Green: the publish entry point, token inputs per entry,
  and the daily backstop timer files. PM 2026-12-16 21:00 dropped the table
  for Daniel. `publish` reads the default cost database read-only when
  `--tokens` is absent; `harness/duel_ratings.py tokens` builds the run id
  token map. The timer units are
  `harness/systemd/lending-desk-ratings.{service,timer}`, not installed.
  Logs: `measure/runs/duel_ratings_20261207/jr-green-a7fbf62.log` and
  `measure/runs/duel_ratings_20261207/jr-green-cf5ab5b.log`. Owner role:
  jr-green.
- [x] C2d `8519b42` Review A remediation round: update the EV-90 shape
  validator and add its bad copies. Publish reads the default cost database.
  It checks the evidence schema, drops self duels, and orders the ratings
  keys as the exporter writes them. The stale count is removed. The deferred
  findings are in `measure/tech-debt.md`. Log:
  `measure/runs/duel_ratings_20261207/jr-green-cf5ab5b.log`. Owner role:
  jr-green.
- [x] C2e `0d6c025` Review A round 2 remediation: TR-3, TR-6, TR-7, and TR-8
  fail on the old module. EV-G6 holds 41 bad copies and pins the count. The
  module docstring names DUEL_RATINGS_COST_DB, and the missing database note
  prints only on exit 0. Log:
  `measure/runs/duel_ratings_20261207/jr-green-bbda3eb.log`. Owner role:
  jr-green.
- [~] C3 Run the fit on Sat 2026-12-19 09:00 and report to the PM with the
  entry point command, the commit ids, the design note path and the
  facts-changed list. The entry point command is
  `python3 harness/duel_ratings.py publish`. Owner role: jr-green.
  PM 2026-12-16 21:30: run now.
