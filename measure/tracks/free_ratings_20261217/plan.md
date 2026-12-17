# Implementation plan — free_ratings_20261217

Publish the free class in the duel ratings. PM card 2026-12-17 11:20: rank 2, outcome bench-evidence, start now.
Due 2026-12-17 13:00 ICT (PM 11:06).

PM decision 2026-12-17: light lane. One Red, one Green, Review A only. No spec, no final acceptance.

`harness/duel_ratings.py` `select_duels` drops every duel with a free side at line 263. The design note of the archived track states in section 7 that the free class is fitted but not published. Daniel's goal is to rank the cheap and free models for each job. The live duel file holds 19 counted green duels of role type build for `hy4-flash-free#high`. No entry reaches a rating.

Source (read only): `~/Desktop/advantage-pr/measure/reports/duel-results.json`, schema `duel-results/1`. Use only results with `counted: true`.

Input note: the live file holds counted results today. The fit reads the duel file read-only. The publish command writes the keys `ratings` and `ratings_window` of `docs/assets/data/evidence.json`.

## Decisions

Decisions of 2026-12-17, orchestrator. No open question.

1. Free and paid duels are fitted together in one Bradley-Terry model per role type. `select_duels` no longer drops a duel for a free side. A duel of an entry against itself is still dropped.
2. An entry is keyed by model key, effort and the free flag. The free flag is true only when `side.free` is True. An absent or false flag is paid. A free offer and a later paid offer of the same route are two entries. Each entry has its own duel count and its own start value from the batch score of the model key.
3. Every published entry carries `free: true` or `free: false`. The entry key order is: model, effort, role_type, free, rating, low, high, duels, cost, window.
4. The floors stay: 12 duels and 3 distinct opponent entries. The window holds counted duels of the last 90 days. The tie rule stays. The prior is worth 4 pseudo-duels. The interval is a 200-sample bootstrap with the date seed.
5. Cost stays a separate axis. Each entry keeps `cost` with `accepted`, `tokens_in` and `tokens_out`, free entries too. The rating rates quality only.
6. The exporter carry-over in `harness/export-evidence.py` changes with the entry shape. The EV-90 shape validator and the EV-G6 bad copies in `harness/tests/meta/evidence-file.test.ts` change with the entry shape. The module docstring names the entry shape. A `free` key is a required boolean on each ratings entry. A missing or non-boolean `free` is a bad copy.

## Phase 1

- [~] F1 Red: tests. A Red test case in `harness/tests/meta/duel-ratings.test.ts` covers a free-vs-paid duel set. It gives a published free entry with `free` true and a paid entry with `free` false. The floors hold in the same case: an entry needs 12 duels and 3 opponents. Owner role: mid-red. Red command: `cd harness && BENCH_META=1 npx vitest run tests/meta/duel-ratings.test.ts --maxWorkers=1` through `heavy-run.sh`.
- [ ] F2 Green: change `select_duels`, the entry key, `fit_ratings`, `collect_cost`, the docstring, the exporter carry-over and the EV-90 validator. Green updates the EV-G6 bad copies. A missing `free` and a non-boolean `free` are bad copies. Owner role: jr-green.
- [ ] F3 Live run: run `python3 harness/duel_ratings.py publish` once on the live file. Report the entry count and the free entries to the PM. The data commit holds only `docs/assets/data/evidence.json`. Done when the published ratings hold free entries. Owner role: jr-green.
