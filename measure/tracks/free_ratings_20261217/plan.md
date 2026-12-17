# Implementation plan — free_ratings_20261217

Publish the free class in the duel ratings. PM card 2026-12-17 11:20: rank 2, outcome bench-evidence, start now.
Due 2026-12-17 13:00 ICT (PM 11:06).

PM decision 2026-12-17: light lane. One Red, one Green, Review A only. No spec, no final acceptance.

At plan creation, `harness/duel_ratings.py` `select_duels` dropped every duel with a free side at line 263. The design note of the archived track states in section 7 that the free class is fitted but not published. Daniel's goal is to rank the cheap and free models for each job. The live duel file holds 19 counted green duels of role type build for `hy4-flash-free#high`. No entry reaches a rating.

Source (read only): `~/Desktop/advantage-pr/measure/reports/duel-results.json`, schema `duel-results/1`. Use only results with `counted: true`.

Input note: the live file holds counted results today. The fit reads the duel file read-only. The publish command writes the keys `ratings` and `ratings_window` of `docs/assets/data/evidence.json`.

## Decisions

Decisions of 2026-12-17, orchestrator. No open question. The amendments of 2026-12-17 follow the PM change section.

1. Free and paid duels are fitted together in one Bradley-Terry model per role type. `select_duels` no longer drops a duel for a free side. A duel of an entry against itself is still dropped.
2. An entry is keyed by model key, effort and the free flag. The free flag is true only when `side.free` is True. An absent or false flag is paid. A free offer and a later paid offer of the same route are two entries. Each entry has its own duel count and its own start value from the batch score of the model key. Amended 2026-12-17 below.
3. Every published entry carries `free: true` or `free: false`. The entry key order is: model, effort, role_type, free, rating, low, high, duels, cost, window.
4. The floors stay: 12 duels and 3 distinct opponent entries. The window holds counted duels of the last 90 days. The tie rule stays. The prior is worth 4 pseudo-duels. The interval is a 200-sample bootstrap with the date seed.
5. Cost stays a separate axis. Each entry keeps `cost` with `accepted`, `tokens_in` and `tokens_out`, free entries too. The rating rates quality only.
6. The exporter carry-over in `harness/export-evidence.py` changes with the entry shape. The EV-90 shape validator and the EV-G6 bad copies in `harness/tests/meta/evidence-file.test.ts` change with the entry shape. The module docstring names the entry shape. A `free` key is a required boolean on each ratings entry. A missing or non-boolean `free` is a bad copy. Amended 2026-12-17 below.

### PM change eceb522

The PM made the change directly on 2026-12-17. The commit `eceb522` follows Decisions 1, 2, and 3 where the code shows it.

Differences from the Decisions, one line each:

- Decision 2: the entry key holds `(model, effort)` only, without the free flag. The flag is a separate boolean. It is true when any duel of the route had a free side. A free offer and a paid offer of the same route become one entry with one duel count and one cost block. A duel of one route against itself is dropped.
- Decision 3: the published key order matches the Decision. The order is model, effort, role_type, free, rating, low, high, duels, cost, window.
- Decision 6: the module docstring still says a free duel stays out of the paid entries. The commit did not change it.
- Decision 6: the EV-90 validator requires the `free` key, so a missing `free` is a bad copy. The validator has no type check, so a non-boolean `free` passes.
- Decision 6: the EV-G6 bad copies did not change. The commit changed the key list and the good fixture only.
- Decision 6: the exporter carry-over in `harness/export-evidence.py` did not change. It copies the `ratings` list from the previous document as it is, so the new key needs no code there.

### Amendments of 2026-12-17, orchestrator. No open question.

- Decision 2 is amended to the delivered rule: one entry per (model key, effort). The free flag is true when any counted duel of that entry had a free side. A model key with both states in one effort pools into one entry. The live file holds no such route.
- Decision 6 is amended: the EV-90 boolean check on `free` and its EV-G6 bad copies are open. They stay in `measure/tech-debt.md`.

## Phase 1

- [x] F1 Red: tests. A Red test case in `harness/tests/meta/duel-ratings.test.ts` covers a free-vs-paid duel set. It gives a published free entry with `free` true and a paid entry with `free` false. The floors hold in the same case: an entry needs 12 duels and 3 opponents. Owner role: mid-red. Red command: `cd harness && BENCH_META=1 npx vitest run tests/meta/duel-ratings.test.ts --maxWorkers=1` through `heavy-run.sh`. Evidence: commit `eceb522`. The PM made the change directly. The PM stopped Red at 2026-12-17 11:05, so no Red role and no Green role ran. The commit holds the test cases and the implementation together.
- [x] F2 Green: change `select_duels`, the entry key, `fit_ratings`, `collect_cost`, the docstring, the exporter carry-over and the EV-90 validator. Green updates the EV-G6 bad copies. A missing `free` and a non-boolean `free` are bad copies. Owner role: jr-green. Evidence: commit `eceb522`. The PM made the change directly. The PM stopped Red at 2026-12-17 11:05, so no Red role and no Green role ran. The diff shows `select_duels`, `fit_ratings` and the EV-90 key list. The parts the diff does not show are listed in the PM change section. The PM commit did not make the docstring, the EV-G6 bad copies or the boolean check on `free`. They stay open in `measure/tech-debt.md`.
- [x] F3 Live run: run `python3 harness/duel_ratings.py publish` once on the live file. Report the entry count and the free entries to the PM. Done when the published ratings hold free entries. Owner role: jr-green. Evidence: commit `eceb522`. The PM made the change directly. The live result: 3 published entries, 1 free (`hy4-flash-free` high build). The commit holds the code, the tests and the data together. The window runs 2026-09-18 to 2026-12-17.
- [x] F4 Review A on `eceb522` (audit only). Evidence: runs 11737 and 11738 passed at 0c94fc0, duel d-11737, nonblocking findings in tech-debt.md. Owner role: review-a. Result files: `measure/runs/free_ratings_20261217/review-a-0c94fc0.json` and `measure/runs/free_ratings_20261217/review-a-duel-0c94fc0.json`.
