# Tracks registry

## Tracks in progress

- [x] **Track: Duel ratings and nightly job on a second machine** — history guard, data gate, pace gate, portable unit files
  *Link: [./tracks/office_machine_jobs_20261230/](./tracks/office_machine_jobs_20261230/)*

## All tracks

| ID | Title | Type | Status | Created |
|---|---|---|---|---|
| methodology_ruler_20261203 | Methodology ruler sentence | Chore | completed | 2026-12-03 |
| runs_current_4models_20261127 | Current runs for deepseek-v4.1-flash, gpt-6-luna, minimax-m3.1-flash, and claude-haiku-5-5 | Chore | in progress; next 1.1 waits for opencode-go GO after 2026-12-18 20:16 (PM 2026-12-18 15:35) | 2026-11-27 |
| runs_tests_track_20261127 | Tests runs for glm-5.3-flash, mimo-v2.6-flash, and qwen3.8-flash | Chore | shelved, waits for the Go month reset 2026-12-18 | 2026-11-27 |
| runs_go_new_models_20261127 | Current runs for new Go models | Chore | shelved, not done (PM 2026-11-27) | 2026-11-27 |

## Backlog

These items have no date and no track yet.

- **Replay track:** real past tasks with hidden tests (PM 2026-11-14, order item 7). No date.

- Daily pick widen branch (PM 2026-11-30 10:45): widen the pick to the routes in ra-quota allowedRoutes and pins that are not on the board and reachable at no extra cost. Needs plan reachability, a policy refresh before each batch, and the cost rules. Open review findings F1 to F5 are in measure/archive/daily_pick_refill_20261130/review-a-*.json. No date.

## Shelved Tracks

- [~] **Track: Current runs for deepseek-v4.1-flash, gpt-6-luna, minimax-m3.1-flash, and claude-haiku-5-5** — Status: in progress; next 1.1 waits for opencode-go GO after 2026-12-18 20:16 (resume r-20261218-33) (PM 2026-12-18 15:35)
  - *Link: [runs_current_4models_20261127](./tracks/runs_current_4models_20261127/)*

- [ ] **Track: Tests runs for glm-5.3-flash, mimo-v2.6-flash, and qwen3.8-flash** — Status: shelved, waits for the Go month reset 2026-12-18 (PM 2026-11-28)
  - *Link: [runs_tests_track_20261127](./tracks/runs_tests_track_20261127/)*

- [ ] **Track: Current runs for new Go models** — Status: shelved, not done (PM 2026-11-27)
  - *Link: [runs_go_new_models_20261127](./tracks/runs_go_new_models_20261127/)*

## Archived Tracks

- [x] **Track: Publish the free class in the duel ratings**
  *Link: [free_ratings_20261217](./archive/free_ratings_20261217/)*
  *Free and paid duels are fitted together in one Bradley-Terry model per role type. Every published entry carries a free flag, so the cheap and free models are ranked for each job. The floors stay: 12 duels and 3 opponents. The PM made the change directly in eceb522; first live publish holds 3 entries, 1 free (hy4-flash-free high build). Review A passed at 0c94fc0 (runs 11737 and 11738, duel d-11737 tie). Notes in measure/tech-debt.md*

- [x] **Track: Duel ratings for the evidence file (part C)**
  *Link: [duel_ratings_20261207](./archive/duel_ratings_20261207/)*
  *Part C of the evidence card: Bradley-Terry duel ratings by model, effort, and role type in a 90-day window. Ratings need 12 duels and 3 opponents, and carry a 200-sample bootstrap interval. The publish command writes ratings and ratings_window to docs/assets/data/evidence.json. First live publish f732c4e leaves ratings empty and ratings_window 2026-09-17 to 2026-12-16. Backstop timer installed at 9194180; the PR duel publish and the daily timer run the next fits. Review A passed at e31ffda (run 11626, round 3). Notes in measure/tech-debt.md*

- [x] **Track: The evidence exporter ignores dirty Measure files**
  *Link: [clean_tree_measure_20261213](./archive/clean_tree_measure_20261213/)*
  *check_clean_tree in harness/export-evidence.py ignores every changed or untracked path under measure/ in both of its branches. Measure files are session records, never an evidence input. A dirty path outside measure/ still exits 2. Phases 1 and 2 done, Review A passed at d33eb9c (one round, no blocking finding). Notes in measure/tech-debt.md*

- [x] **Track: Restore the review.json refresh in the model-guide update**
  *Link: [review_json_refresh_20261212](./archive/review_json_refresh_20261212/)*
  *Restore the review.json refresh in the model-guide update: update.sh copies a newer complete review score file to docs/assets/data/review.json and puts it in the commit set when it differs from the published file; no page returns. The daily exporter accepts the path as job output (amendment A1, cron-daily.sh). Phases 1 to 3 accepted; final acceptance 0f34499. Notes in measure/tech-debt.md*

- [x] **Track: Cut the site prose to short bullet notes**
  *Link: [site_prose_20261206](./archive/site_prose_20261206/)*
  *Cut the site prose to short bullet notes: counted prose 5,756 -> 574 words (budget 575); the Real work page, the Review page, the audiences card and the sources section removed; notes name an element of their own page; the Skills delta line keeps its values and signs. R7 kicker, R8 footer caveat and R10 All models footer link stay removed and R9 (eight unlinked model pages) kept by the PM decision of 2026-12-12; final acceptance ef39b3b; the review.json refresh step is deferred to card review_json_refresh_20261212. Notes in measure/tech-debt.md*

- [x] **Track: Bench counts agree with the picker: known tasks and inferred rows**
  *Link: [picker_counts_20261212](./archive/picker_counts_20261212/)*
  *Bench counts agree with the picker: a task is known when its own round ends with a verdict (task list field known, contract 19.8 rule 1); the outcomes query drops inferred rows in SQL, case sensitive; evidence revision 17 rebuilt. Public bench known count 102 -> 359 of 382 tasks. Phases 1 to 3 accepted; final acceptance 43d1ed0. Notes in measure/tech-debt.md*

- [x] **Track: Refresh the OpenCode Go catalog from the public models endpoint**
  *Link: [go_catalog_20261203](./archive/go_catalog_20261203/)*
  *OpenCode Go catalog from the public endpoint: one fetcher, one dated snapshot per run, run gate by the public catalog and the served list (FR-5 amended 2026-12-11: unpriced served model stays a selector candidate and the run-start preflight rejects it), regrade of stored scores with unchanged published totals, NET_GUARD fixture. Phases 1 to 6 accepted; final acceptance 5e26ea0 with the daily-publication waiver. Notes in measure/tech-debt.md*

- [x] **Track: Real-work evidence rows: one route at one effort, true counts**
  *Link: [real_work_rows_20261211](./archive/real_work_rows_20261211/)*
  *Real-work evidence rows: one route at one effort, true counts. Published evidence revision 15 (cb4ecb3): no mixed-effort rows, true known counts, route rows counted on task counts. Deferred: batch build rows for deepseek-v4.1-flash (Go reset 2026-12-18) and gpt-6-luna (no run path); follow-ups FR-27 and the opencode symlink.*

- [x] **Track: Publish the bench evidence file and rewrite the standing routine**
  *Link: [bench_evidence_20261207](./archive/bench_evidence_20261207/)*
  *Evidence file published (revision 12 on origin/main), standing routine live, two frozen publication days 2026-12-10 and 2026-12-11, design note done, deferred: 1.32 (Go reset 2026-12-18) and 3.4 (Part C, 2026-12-20).*

- [x] **Track: Suite hash reads tracked files only**
  *Link: [provenance_untracked_20261203](./archive/provenance_untracked_20261203/)*
  *Hash only Git-tracked files in suite folders.*

- [x] **Track: Methodology ruler sentence**
  *Link: [methodology_ruler_20261203](./archive/methodology_ruler_20261203/)*
  *Ruler sentence corrected to describe the ranked runs regraded on the r2 tree. Closed and archived 2026-12-03 at 41bde9b7da1bf858b530e95320c03ad92761f586.*

- [x] **Track: Daily publish allow-list for bugfix data and model pages**
  *Link: [publish_allow_list_20261203](./archive/publish_allow_list_20261203/)*
  *The daily publish takes the bugfix data and the model pages of the board and history models.*

- [x] **Track: Frozen arm-B skill folders in the harness**
  *Link: [arm_b_frozen_skills_20261203](./archive/arm_b_frozen_skills_20261203/)*
  *Arm B reads the pinned skill folders in `harness/skills-arm-b/` by default, and `run.sh` checks the mounted snapshot copy against the pins.*

- [x] **Track: Preflight pin check for the five arm-B skill folders**
  *Link: [preflight_skill_pins_20261202](./archive/preflight_skill_pins_20261202/)*
  *Before an arm-B agent starts, `run.sh` checks the five skill folders against the pinned hashes and stops on a missing or drifted folder.*

- [x] **Track: Go cost self-check fix**
  *Link: [go_cost_selfcheck_20261202](./archive/go_cost_selfcheck_20261202/)*
  *The self-check exempts free batch models from the 7000 request check, and the nightly pick of 2026-12-01 ran.*

- [x] **Track: Daily pick refill**
  *Link: [daily_pick_refill_20261130](./archive/daily_pick_refill_20261130/)*
  *When no untested high-use model is left, the daily pick re-tests the oldest free, served board entry.*

- [x] **Track: Vitest 5.1 in the harness**
  *Link: [vitest_5_1_20261129](./archive/vitest_5_1_20261129/)*
  *The harness runs Vitest 5.1; the public runs are regraded on the new suite hash.*

- [x] **Track: Incremental benchmark runs — new models and failures only**
  *Link: [bench_incremental](./archive/bench_incremental/)*
  *The batch runs only new models and failing runs, from a work list that the freshness check drives.*

- [x] **Track: Bug-fixing benchmark — lending_desk_bugfix**
  *Link: [bugfix_bench](./archive/bugfix_bench/)*
  *The bug-fixing benchmark: seeded bugs, detectors, a grader and scoring, with the clean-set canary and the detector check at 100.*

- [x] **Track: Benchmark v2 — validity, fixture r2, scoring rebalance**
  *Link: [bench_v2](./archive/bench_v2/)*
  *Benchmark v2 adds the validity fixes, fixture revision r2, the new checks and the rebalanced scoring; the regrade and the publication were done by grader_system_chrome.*

- [x] **Track: OpenCode host isolation: no benchmark opencode uses the shared store**
  *Link: [opencode_host_isolation](./archive/opencode_host_isolation/)*
  *Every opencode that the benchmark starts uses its own job store, and the live days clean it up.*

- [x] **Track: Grader browser: grade with the system Chrome and regrade the stale scores**
  *Link: [grader_system_chrome](./archive/grader_system_chrome/)*
  *The grader uses the system Chrome. The regrade of the 82 reachable public runs is published on the live site.*

- [x] **Track: Harness audit — verified grading defects**
  *Link: [harness_audit](./archive/harness_audit/)*
  *The verified grading defects are fixed, the reference variant grades at 100 in the full self-check, and the due-date locator finds a labelled input.*

- [x] **Track: GLM-5.3 Flash against Doubao Seed Evolving on the Ark Agent Plan**
  *Link: [ark_glm_flash_vs_evolving_20261128](./archive/ark_glm_flash_vs_evolving_20261128/)*
  *Build pair: GLM-5.3-Flash 96.2 (pass) against Doubao Seed Evolving 92.7 (pass). Daniel ended the trial 2026-11-28 16:00 after one Build run per model: GLM-5.3-Flash assigned, Doubao Seed Evolving shut off (9694713). Closed and archived 2026-11-28.*

- [x] **Track: Change-request benchmark — lending_desk_change**
  *Link: [change_bench](./archive/change_bench/)*
  *Change-request benchmark for lending_desk_change: change set c1, the X.* criteria, the variant tree, provenance, and calibration. Sources at e9fb565 and 2346ef0. Archived 2026-11-18 on a passing archive check (mechanical); no quality acceptance ran.*

- [x] **Track: Test-writing benchmark — lending_desk_tests**
  *Link: [tests_bench](./archive/tests_bench/)*
  *Test-writing benchmark for lending_desk_tests: mutant and set contracts, the tests candidate mode, the model-visible tree, oracle admission, grading, scoring, and calibration. Sources committed at e9fb565 and 2346ef0. Two task lines carry PM-deferred proof outside git. Archived 2026-11-18 on a passing archive check (mechanical); no quality acceptance ran.*

- [x] **Track: Refresh the OpenCode Go catalog and benchmark the new models**
  *Link: [go_catalog_w43](./archive/go_catalog_w43/)*
  *Refresh of the OpenCode Go catalog and benchmark of the new models: pricing table, recost of 230 stored scores, OpenCode executor, three new models, and the published results. Sources committed at f61a422, 8b6bf37, and 3ae55c6. One task line carries PM-deferred proof outside git. Completed 2026-10-25 and archived 2026-11-18 on a passing archive check (mechanical); no quality acceptance ran.*

- [x] **Track: Dependency refresh: update the harness packages and clear the audit**
  *Link: [deps_refresh](./archive/deps_refresh/)*
  *Dependency refresh: update the harness packages and clear the audit. The harness lock refresh fixed all six high advisories and left five moderate advisories with recorded reasons. All gates and the same-code A/B passed. The work was pushed at 6fdea72 and final acceptance passed at d67d668. Three plan-only nits (F6, F10, F11) stay open.*

- [x] **Track: Model guide: seeded-defect review, real-work outcomes, and the use-this-model table**
  *Link: [model_guide](./archive/model_guide/)*
  *Model guide: seeded-defect review, real-work outcomes, and the use-this-model table. Track A scored seeded defects from real diffs; page B published sanitized real-work outcomes; the overview table holds the use-this-model rows. Final acceptance passed at 3ba285f. The pilot gate (4.11) and the first weekly update (5.4) stay PM-deferred.*

- [x] **Track: Weekly update fix: approval path, page refresh, leak check, and executable bit**
  *Link: [weekly_update_fix](./archive/weekly_update_fix/)*
  *Weekly update fix: the stable approval path, the HTML refresh, the leak check, and the executable bit. The track also carries the moved model_guide rows 4.11 (deferred pilot gate) and 5.4 (the first weekly update).*
  *Closeout 2026-11-23: Phase 1 FR-1 to FR-5 passed; final acceptance at ae0c116. Phase 2 rows 2.1 and 2.2 stay PM-deferred until the board unfreezes. No push ran.*

- [x] **Track: Domain trust matrix: safe and risk domains for each model, with failure modes**
  *Link: [domain_trust](./archive/domain_trust/)*
  *Domain trust matrix: safe and risk domains for each model, with failure modes. The track publishes one verdict for each model and domain A-H, with the failure mode, next to the leaderboard. Final acceptance passed at 7aeaba8; the owner approved publication on 2026-11-25.*
  *Closeout 2026-11-25: 15 tasks complete with commit SHAs. Final acceptance passed at 7aeaba8 with 112 published cells verified. The 58-run preview replaced the first 34-run golden preview. Late findings are recorded in root tech-debt.md. The two site-test files read the old track path and need repointing (FA2-N1).*

- [x] **Track: Migrate the benchmark executor from Pi to OpenCode 2 with Console login**
  *Link: [opencode_executor](./archive/opencode_executor/)*
  *Migrate the benchmark executor from Pi to OpenCode 2 with Console login. Closed by PM 2026-11-27: not needed.*

- [x] **Track: Daily model schedule: one model per day, untested first, then the stalest**
  *Link: [daily_model_schedule](./archive/daily_model_schedule/)*
  *Daily model schedule: one model per day, untested first, then the stalest. Closed by PM 2026-11-27: not needed.*

- [x] **Track: Daily real-world ingest**
  *Link: [ingest_daily_20261127](./archive/ingest_daily_20261127/)*
  *Daily real-world ingest: the ingest code, trust rule A, legacy outcome mapping, timer enablement, and the live guide check. Live evidence in plan.md. Closed 2026-11-27 and archived 2026-11-27 by the PM board review.*

- [x] **Track: Model guide app code row** — The app code row names its pick from the current Build scores.
  *Link: [guide_app_code_20261127](./archive/guide_app_code_20261127/)*
  *Model guide app code row: route selection from the current Build scores and the refreshed app code row. Closed by PM decision 2026-11-27 and archived 2026-11-27 by the PM board review.*

- [x] **Track: Publish the 2026-11-25 daily results**
  *Link: [publish_daily_1125_20261127](./archive/publish_daily_1125_20261127/)*
  *Publish the 2026-11-25 daily results: publication for mimo-v2.6-pro and the live site check. Daily results at 162c7a2; live evidence in plan.md. Closed 2026-11-27 and archived 2026-11-27 by the PM board review.*

- [x] **Track: Executor model API input limit is optional** — The helper accepts a model API entry whose limit holds context and output only.
  *Link: [executor_input_limit_optional_20261127](./archive/executor_input_limit_optional_20261127/)*
  *Executor model API input limit is optional: light lane, phase acceptance at 4a727d4; artifact measure/runs/executor_input_limit_optional_20261127/phase-acceptance-4a727d4.json. Closed 2026-11-27 and archived 2026-11-27 by the PM board review.*

- [x] **Track: Preflight model list from the OpenChamber API**
  *Link: [preflight_model_api](./archive/preflight_model_api/)*
  *Preflight model list from the OpenChamber API: review-data refresh at fbb72b3 and live evidence at 80fd940. Closed 2026-11-27 and archived 2026-11-27 by the PM board review.*

- [x] **Track: Executor model route for catalog-missing Console models**
  *Link: [executor_model_route_20261126](./archive/executor_model_route_20261126/)*
  *Executor model route for catalog-missing Console models: light lane, phase acceptance at 7b6f063; artifact measure/runs/executor_model_route_20261126/phase-acceptance-7b6f063.json. Closed 2026-11-27 and archived 2026-11-27 by the PM board review.*

- [x] **Track: Model guide code review row**
  *Link: [guide_code_review_20261127](./archive/guide_code_review_20261127/)*
  *Model guide code review row: review passes, route ranking, publication, and the live site check. The deepseek-v4.1-flash and mimo-v2.6-flash passes sit in the plan Backlog and run when ra-quota shows GO for opencode-go. Closed 2026-11-27 and archived 2026-11-27 by the PM board review.*

- [x] **Track: Model guide docs and ops row** — The guide has a docs and ops row from the docs-and-ops track.
  *Link: [guide_docs_ops_20261127](./archive/guide_docs_ops_20261127/)*
  *Model guide docs and ops row: the docs-and-ops fixture, grader and registration, the session routes, and the published docs and ops row. Phase acceptance passed at 071a4d1; publication at 656207d. The hungerg-free run moved to runs_docs_ops_hungerg_20261128. Closed 2026-11-27 and archived 2026-11-27 by the PM board review.*

- [x] **Track: Go price table for the new Go models** — The price table holds gemini-4-argon, longcat-2.5, and qwen4-max.
  *Link: [go_pricing_3models_20261128](./archive/go_pricing_3models_20261128/)*
  *Go price table for the new Go models: the live rates, the monthly usage, the flags, the source URL, the read date, and the alias lines. The price table commit is a6b0b99; the dry run for 2026-11-29 names no model. The LongCat 2.5 route needs the Global region in the workspace privacy settings. Closed 2026-11-28 and archived 2026-11-28 by the PM board review.*

- [x] **Track: Repair the schedule tests after the price table and archive moves**
  *Link: [schedule_test_repair_20261128](./archive/schedule_test_repair_20261128/)*
  *The schedule tests follow the archived oracle path and the current on-list data.*

- [x] **Track: Docs and ops runs for hungerg-free** — The docs-and-ops track has hungerg-free runs.
  *Link: [runs_docs_ops_hungerg_20261128](./archive/runs_docs_ops_hungerg_20261128/)*
  *Docs and ops runs for hungerg-free: the grader repair for the release recogniser, the regrade of the docs-and-ops runs, the hand check of the documentation verdicts, and the publication at 7442133. Closed 2026-11-28 and archived 2026-11-28 by the PM board review.*

- [x] **Track: Harder A–H criteria from interleavings, state sequences, and robustness variants**
  *Link: [rigor_a_h](./archive/rigor_a_h/)*
  *Harder A–H criteria from interleavings, state sequences, and robustness variants*
