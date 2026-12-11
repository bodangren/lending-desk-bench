# Implementation plan — duel_ratings_20261207

Duel ratings for the evidence file (part C of the evidence card). The
work starts after the Go reset of 2026-12-18. The date for part C is
2026-12-20.

PM decision 2026-12-07: light lane. No spec, no review, no gates.

Source (read only): `~/Desktop/advantage-pr/measure/reports/duel-results.json`
on master, schema `duel-results/1`. Use only results with
`counted: true`. The outcome rates quality only. It rates no cost and
no subscription.

## Phase 1

- [x] C1 `35f3716` Design note at `measure/tracks/duel_ratings_20261207/design-note.md`.
  The note is one page. It states the rolling window. It states the
  tie rule. It states the smallest duel count for a published rating.
  It states the Bradley-Terry fit by model, effort, and role type,
  with an interval. It states the batch-score start value for a new
  model. It keeps a free offer (`b.free` true) apart from a later paid
  offer of the same route when the fit needs it. Owner role: jr-green.
- [b] C2 Fit the ratings from `duel-results.json` into
  `docs/assets/data/evidence.json` key `ratings`. Each entry holds
  `model.key`, `effort`, `role_type`, `rating`, interval `low` and
  `high`, `duels`, and `window` `from` and `to`. Use counted results
  only. Owner role: jr-green. Counted duel results do not exist yet: the
  file holds 0 results at revision 0, generated 2026-12-07T18:27:39+07:00.
  (deferred:date 2026-12-19) PM 2026-12-12 03:40: on 2026-12-19 run
  scripts/jobs/duel publish --dry-run in ~/Desktop/advantage-pr
  (read-only). With 1 or more counted results, do C2 and C3. With 0,
  report the count and move the date by 7 days.
- [ ] C3 Report to the PM tools session with the commit ids and the
  facts-changed list. Report the date for part C (2026-12-20) and the
  design note path in the report. Owner role: jr-green.
