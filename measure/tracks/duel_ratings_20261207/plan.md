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
- [~] C2a Red: tests on fixtures for the Bradley-Terry fit (window 90
  days, tie rule, batch-score start value worth 4 pseudo-duels,
  200-sample bootstrap interval with a date seed, smallest count 12
  duels and 3 opponents, free class kept apart, source marker replay
  counted as a duel). Owner role: mid-red.
- [ ] C2b Green: the fit module and the exporter write of key ratings in
  `docs/assets/data/evidence.json`. Each entry holds `model.key`,
  `effort`, `role_type`, `rating`, `low`, `high`, `duels`, `window` from
  and to. Owner role: jr-green.
- [ ] C2c Green: one output for Daniel. Per role type, each lower model
  with rating, interval, duel count, and the cost axis (share of the
  subscription per accepted result, from the stored token counts). Opus,
  Sonnet, Astra, Sol, Terra and Fable are reference rows only. Owner
  role: jr-green.
- [ ] C3 Run the fit on Sat 2026-12-19 09:00 and report to the PM with the
  table path, the commit ids and the facts-changed list. Report the design
  note path too. Owner role: jr-green. Date for the run: 2026-12-19.
