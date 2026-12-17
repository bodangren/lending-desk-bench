# Tech debt

## 2026-12-12 - site_prose closeout notes

- Track: `site_prose_20261206`, archived to `measure/archive/site_prose_20261206` at the pre-closeout HEAD `ef39b3b`. The passing final acceptance `measure/runs/site_prose_20261206/final-acceptance-ef39b3b.json` (run 10503, route `openai/gpt-6.2-sol#high`) binds the audited tree `ef39b3b`, which equals the pre-closeout HEAD: the provenance matches. The first final acceptance at `a00fdc9` failed with F1 to F4; the fix round closed all four.
- F5 deferral: the removed `review.json` copy step of `harness/model-guide/update.sh` (commit `48e0e57`). Stale rows are possible only after a future new review score. The final acceptance records it as a nonblocking note, owner-accepted by the orchestrator under the PM instruction of 2026-12-12 13:30. It moves to the card `review_json_refresh_20261212` (the orchestrator creates it). Fix: restore the review JSON copy step without restoring either retired HTML page.
- Review B round 4 notes at `6dd7259` (`measure/runs/site_prose_20261206/review-b-6dd7259.json`):
  - N4 [Nit] review-b: the range since 14a30f4 also carries picker_counts commits. Their test constant at harness/tests/meta/picker-counts-adversarial.test.ts:48 repeats the absolute path /home/daniebo/Desktop/advantage-pr/scripts/jobs. The same path is already tracked at f99d56d:harness/model-guide/ingest.py:44 and harness/cron-daily.sh:759, and the file is a test outside docs/, so no public exposure and no new host, username or credential. It is a portability nit for that track, not for this phase.
  - N5 [Nit] review-b: docs/results.html:301 interpolates delta.n, delta.improved and delta.worse into innerHTML without escapeHtml or a Number coercion (mean and median pass through toFixed, which throws on a non-number). The base expression at db3e6ac:docs/results.html:312-314 did the same. The values come from the committed same-origin benchmark.json; the generator writes them as ints from len(pairs) and sum(1 ...) (export-site-data.py:706-736). No user-controlled input reaches the line, so the risk is nil today. A later change could wrap the three values in Number(...) or escapeHtml(String(...)); this phase restores the base behavior and need not.
- Delta test file: `harness/site-tests/prose-budget-adversarial-delta.test.ts` guards the printed Skills delta (values and signs). The adversarial round 3 note N1 (`prose-budget.test.ts:700` accepts `11 worse` when it expects `1 worse`, a substring match) stays a test gap; the new delta suite catches the worse-count mutation.
- Final acceptance nonblocking notes N1 to N5 (`final-acceptance-ef39b3b.json`):
  - N1 [Nit] Test debt: the fixture rule text, shared-note conditions, ranked hero coverage, guide rebuild proof, and old preview/update expectations remain disclosed in the plan and debt.
  - N2 [Nit] UX debt: local Evidence scrolling, Results chart clipping, and the missing live Models highlight remain recorded. R9 keeps the eight unlinked base pages.
  - N3 [Nit] Historical records: the early Review A binding lives in its log. The early UX result mistypes phase_base_sha, but its baseline_sha and audited_head_sha are valid.
  - N4 [Nit] Late notes: the new delta suite catches the worse-count mutation. Measure debt still lists the narrower substring gap and omits the final Review B N5 note (recorded above).
  - N5 [Nit] Docs contract: README.md:332 still describes the retired HTML outputs. Do not use it as proof of the current candidate list.
- Model-family overlaps (deviation, accepted by the orchestrator): Review A, the adversarial pass, Review C and the UX review ran on `openai/gpt-6.2-astra#high`, and the phase acceptances and the final acceptance ran on `openai/gpt-6.2-sol#high` (family `openai`). The `claude` family (`claude-agent/sonnet`) ran Green rounds 2 and 3, Review B and the Phase 3c acceptance. The Green round of Phase 3c (tasks 3c.10 and 3c.11) ran on the family of Red round 3 (`deepseek`). The Phase 2 Green family was never recorded. Each role still ran independently.
- Spec review: five rounds (at `cc954e7`, `fdd4e8b`, `1d35a08`, `a5976d0` and `025ba4e`) all ended `fail`; no spec review result passes. Rounds 3, 4 and 5 ran on `openai/gpt-6.2-sol#high` because the pick with `--not-family openai` returned no route. The orchestrator accepted the amendments and went on; the plan task 3b.1 records the history.
- Lifecycle: the plan was restructured several times (Phases 3b, 3d and 3c were added after Review A and the first final acceptance; tasks 3e.1 and 3e.2 became task 3c.12 and a workflow step). The picker_counts commits interleaved with this track (`80f9193` and others) and the two tracks were serialized; this track was paused while picker_counts closed out.
- A9: the pre-move grep finds no tracked test, script or README that reads `measure/tracks/site_prose_20261206`; only the track's own documents and its run logs carry the path. `harness/site-tests/prose-budget.test.ts:2` names the loose track id in a comment. The closeout runs the PROJECT_CHECKS and PROJECT_TESTS values once through heavy-run; the full-suite evidence stays the final acceptance gates at `ef39b3b` (72 files, 1631 tests, exit 0 each).

## 2026-12-12 - picker_counts closeout notes

- Track: `picker_counts_20261212`, archived to `measure/archive/picker_counts_20261212` at the pre-closeout HEAD `43d1ed0`. The passing final acceptance `measure/runs/picker_counts_20261212/final-acceptance-43d1ed0.json` binds the audited tree `43d1ed0`, which equals the pre-closeout HEAD: the provenance matches.
- Deviations of the track lifecycle: model-family overlaps (Review A and the adversarial pass both on `glm-5.4`; the phase acceptances and the final acceptance on `openai/gpt-6.2-sol`), and the interleaved site_prose commits (`80f9193` and others) that forced the audit rebinds and the serialization of the two tracks.
- A9: the pre-move grep finds no tracked test or script that reads `measure/tracks/picker_counts_20261212`; only the track's own documents and its run logs carry the path. The closeout runs the section 7 project gates once through heavy-run; the full-suite evidence stays the final acceptance gates at `eb30f76` (72 files, 1631 tests, exit 0 each).

## 2026-12-12 - picker_counts audit notes (a00fdc9)

- Track: `picker_counts_20261212`. Phase 2 audit round at HEAD `a00fdc9`.
- Review A route: `volcengine-agent-plan/glm-5.4#high`, run_id 10411. Result file: `measure/runs/picker_counts_20261212/review-a-a00fdc9.json`. Status: pass; no blocking finding. These notes are the nonblocking findings.
- RA-P2-1 [Minor] review-a: The two logic gates do not run harness/schedule-tests/ingest-known.test.ts. The gate command is `vitest run tests/meta`, and the file sits in `schedule-tests`. The FR-1 case and the T18d case (the FR-3 schema case) are in that file. Thus the gates give no proof of FR-1 at the audited HEAD. This audit ran the file once through heavy-run: exit 0, 4 passed. Record this run in the task 3.1 evidence. Add the file to a gate in a later test-only change.
- RA-P2-2 [Minor] review-a: Task 2.4 of the plan states `new_red` 0 and exit 0 for each gate. Each gate log holds the labeled lines `Test Files  71 passed (71)` and `Tests  1617 passed (1617)`. Each log holds no `new_red` line and no exit-code line. The claims agree with the labeled summaries. The exit codes rest on the report of the Green role.
- RA-P2-3 [Minor] review-a: Two public task rows of docs/assets/data/real-work.json hold tasks and `known: null`: `opencode/deepseek-v4.1-flash#high` (build, 6 tasks) and `opencode/subq-savant-1.4-free` (build, 2 tasks). harness/model-guide/real-work.ts:599 writes null when one row of the group has no `known` field. The result is 17 of 19 public task rows with a known task (359 of 382 tasks). The bench ingest reads 26 of 26 groups with a known task (367 of 382 tasks). The builder is outside the scope of this track. Send this row to measure/tech-debt.md.
- RA-P2-4 [Note] review-a: Commit 11018bf changed three public files in addition to evidence.json: docs/assets/data/real-work.json, docs/assets/data/model-guide.json, and docs/index.html. The rebuild moved daily numbers that the facts-changed list of the Green log does not name: the rate or the count of 4 top picks, the producer rank of muse-spark-1.3-contributor (5 to none), one new checker route (gpt-6.2-astra), and 3 evidence dates. No pick model changed. A later push put these files on origin/main at 97b80a5. The plan rebuild command produces these files by design. Record the changed public numbers in the facts-changed list of the track.
- RA-P2-5 [Nit] review-a: The order `accepted <= known` no longer holds by construction. A task with a PASS acceptance and no verdict on its own round reads accepted and not known. The Green role removed the claim from the docstring of `task_counts`. The rebuilt files hold no such row: 0 of 19 public task rows in real-work.json, 0 of 110 task rows in evidence.json, and 0 of 26 ingest rows break the order.
- RA-P2-6 [Nit] review-a: harness/model-guide/ingest.py:131 counts a task as known only when the field is the Python value `True`. The value 1 or the text `true` reads as not known. The field is always a bool from `outcomes_tasks.py` line 494, so the rule is safe with the task list of today.
- RA-P2-7 [Minor] review-a: The query now names the `notes` column, so a runs table without that column stops the export. An in-memory table without the column gives `OperationalError no such column: notes` on the query of AC-1. Before this track the same table exported. The adversarial round records the same result (ADV-P2-1) and pins the refusal with case ADV-PC-6. The live database holds the column. Keep this note with ADV-P2-1.
- Adversarial route: `volcengine-agent-plan/glm-5.4#high`, run_id 10412; the same family as Review A. The brief records the overlap, and no other route fitted. Result file: `measure/runs/picker_counts_20261212/adversarial-a00fdc9.json`. Status: pass; no blocking finding. 14 cases in harness/tests/meta/picker-counts-adversarial.test.ts (tests commit `9a6e06e`), all pass.
- ADV-P2-1 [Note] adversarial-testing: A database without the `notes` column now stops the export. `read_outcomes_db` raises `outcomes-db: cannot read table runs: no such column: notes`, the exporter exits 2, and it writes no file. Before this track the same table exported, because the query did not name `notes`. The oldest commit of `scripts/jobs/outcomes_db.py` that holds the text `notes` is c0b00cfa of 2026-11-07 (the first outcomes database commit), and the hand-off names no old database. ADV-PC-6 pins the refusal and a control with the column added. Judgment: no action for this track.
- ADV-P2-2 [Major] adversarial-testing: A task with a PASS acceptance and no verdict on its own round makes its build row not counted. Reproduction 1 (ADV-PC-8, the real ingest on a fixture): task 1.1 has a work round with no verdict and a PASS acceptance; task 1.2 has both. The producer row reads tasks 2, accepted 2, known 1. Reproduction 2 (ADV-PC-9, the real exporter): a `producer_routes` build row with tasks 6, accepted 6, known 5 reads `counted` false with the reason `accepted, known and tasks out of order`; the same row with known 6 reads `counted` true. The order rule is at harness/export-evidence.py:1289-1292 and dates from 4bf3cb92. Before this track the gate-list rule gave each accepted task a known count, so the rule did not fire on an accepted task. FR-1 keeps the meaning of accepted (spec), so ADV-PC-8 and ADV-PC-9 pin the behavior and pass. The public files hold no such row at a00fdc9 (review-a, RA-P2-5: 0 of 19, 0 of 110 and 0 of 26). Decision for the PM: a coder group that holds one accepted task without a verdict loses its build row from the counted set. Send the item to measure/tech-debt.md or to the PM.
- ADV-P2-3 [Nit] adversarial-testing: The new file sits in tests/meta, so the two logic gates now run it. The gates thus run direct FR-1 cases (ADV-PC-7) for the first time. The file harness/schedule-tests/ingest-known.test.ts and the full-ingest case ADV-PC-8 of the new file still run only when a role names the file. The next gate run holds one test file more than the 71 of plan task 2.4 and 14 tests more than the 1617.
- facts changed for the PM: bench known count of the public real-work file 102 -> 359 of 382 tasks; the three public data files (real-work.json, model-guide.json, evidence.json) moved daily numbers in the rebuild (RA-P2-4).
- Status: non-blocking.

## 2026-12-12 - site_prose Phase 3c audit notes (062ce15)

- Track: `site_prose_20261206`. Phase 3b audit round at HEAD `062ce15`.
- Review A route: `openai/gpt-6.2-sol#high`, run_id 10281. Result file: `measure/runs/site_prose_20261206/review-a-062ce15.json`. Status: fail; blocking F2, F3, F10, F11 and F12. These notes are the nonblocking findings.
- F6 [Major] review-a: The fixture rule now describes the agreed tokenizer and counted text. The test hardcodes the rule at harness/site-tests/prose-budget.test.ts:95-146 and never reads FIXTURE.rule. Rationale: FR-9 and AC-1 require the test to read that definition, so the original wording mismatch is fixed but drift can recur.
- F7 [Major] review-a: Static hero ledes now have coverage, but harness/site-tests/prose-budget.test.ts:312-325 checks the fallback on every model page without evaluating the render branch. Rationale: Six model pages render it at HEAD. Twelve render empty ranked summaries. Eight reach the model-not-found path before the summary assignment. The test does not cover the ranked branch when it holds text.
- F8 [Major] review-a: Muted literals and benchmark domain prose now have coverage, but the collector skips interpolation at harness/site-tests/prose-budget.test.ts:249-252. It misses the rendered track ledes and Skills delta. The shared-note case at :419-438 also ignores file and condition. Rationale: The tracks.json history note is counted, but a same-length invalid replacement can pass the shape check.
- F9 [Major] review-a: The kicker and footer caveat still sit outside the deletion set R1–R6. Plan task 3c.8 and spec A3 explicitly defer both decisions. Rationale: This audit does not need either decision to evaluate Phase 3b.
- F13 [Nit] review-a: Plan task 3b.3 says the five deleted values saved 19 counted words, but they saved 18 under the committed path list. The tracks executor note was never in that list. Rationale: The independent count and currentCount still agree.
- Review B route: `opencode/deepseek-v4.1-flash#high`, run_id 10284. Result file: `measure/runs/site_prose_20261206/review-b-062ce15.json`. Status: pass.
- F1 [Minor] review-b: FR-2/A2 require the results.html failure-mode block to return to the base text and base markup. The markup is restored (ul/li at docs/results.html:293-295) and the live failure-mode lines are the base lines, but the dormant empty-state text is gone: base db3e6ac had `${modes.join("") || "<li>No failure modes.</li>"}` and HEAD has `${modes.join("")}`. The block shows the failure modes, so K2 holds; the removed string appears only when no mode exists, and plan 3b.3 discloses the removal as a deviation with a possible Mid Red retry. A strict reading of A2 still misses the base text.
- F2 [Minor] review-b: plan 3b.3 requires the index guide note to be rebuilt through the model-guide pipeline. Green changed the note in harness/model-guide/pages/guide-section.html:4 and in docs/index.html:36 by hand and did not run the pipeline (Green log deviation). The two lines agree, and preview.sh bases the index on the live docs/index.html (preview.sh:274), so the next pipeline run keeps the new note; byte equality of a rebuilt section is unverified here.
- F3 [Nit] review-b: Phase 2 commit cbfbb9a changed docs/assets/data/bugfix.json (generated_at only, no prose and no number), and bugfix.json is outside the Governed files. Phase 3b and HEAD 45a6ec6..062ce15 keep the file unchanged, and the Green log records that the export's write was restored. No value moved; record for scope honesty.
- F4 [Nit] review-b: the eight hand-edited model pages hold ids that appear nowhere in benchmark.json or its history, so each page throws "Model not found: <id>" at runtime (docs/models/hy3.html:55, copied). The condition exists at base db3e6ac (the pages exist, the ids are absent), so the track did not introduce it; R9 is the owner decision to delete or keep them.
- F5 [Nit] review-b: one historical reference to benchmark.arms.b survives in /home/daniebo/Desktop/advantage-pr/measure/reports/paper1-data/trial-evidence.csv:42 as the provenance text of a count definition. It is a static report line and not a reader of the live file; no code reads the removed values.
- Review C route: `opencode/hy4-flash-free#high`, run_id 10282. Result file: `measure/runs/site_prose_20261206/review-c-062ce15.json`. Status: pass.
- Review C records no nonblocking finding and no test-strategy, live-contract, prod-wiring or route-parity violation.

## 2026-12-12 - go_catalog closeout notes

- Owner: `orchestrator`.
- Source: `measure/runs/go_catalog_20261203/final-acceptance-5e26ea0.json`.
- Source log: `measure/runs/go_catalog_20261203/final-acceptance-5e26ea0.log`.
- The track closed on 2026-12-12. No plan task waits on a human, so the archived plan holds no deferred task and no open task.
- Final acceptance N7 (metadata lane label): `metadata.json` says `"lane": "light"`. The track ran full phases, gates and a final acceptance, and the final acceptance passed at the audited tree `5e26ea0`. The lane label stays as the orchestrator brief requires. A later track that runs a full final acceptance should set the lane label that matches its lane.
- Final acceptance N8 (test-strategy fidelity): `harness/go-catalog.ts:563` sets `deepseek_rate` to the literal `off-peak` instead of reading `harness/go-pricing.json`. The frozen table at `harness/go-pricing.json:9` holds the same value, so the recost output and every test stay unchanged. The fix shape is to read the frozen table.
- Final acceptance N3 (record): the Phase 4 acceptance saved no raw `accept-p4-*.log` gate log. The final acceptance reran both gates at `5e26ea0` and reproduced 71 files and 1615 tests, so the gate claim is verified. The durable record gap stays open.
- Final acceptance N4 (record): `PROJECT_LINT`, `PROJECT_CHECKS` and `PROJECT_TESTS` are unset in this repository, and `measure/gates.json` and `measure/doctor.sh` do not exist. The repository gates live in `AGENTS.md` as `npm run test:meta:logic` and `BENCH_TRACK=change npm run test:meta:logic`.
- Final acceptance N9 (environment): the enabled nightly timer published the site data as `eea9bd9`, and the PM merge `9058ca1` brought it into the branch. The orchestrator waiver of 2026-12-12 01:30 ICT covers that delta. The closeout touched no timer and no site data file.
- A9 (record): the archive move changes no test. No test, script or fixture reads `measure/tracks/go_catalog_20261203`. The root `tech-debt.md` line 637 names the pre-archive plan path in a finding closed on 2026-12-05; it is a historic note and no code reads it.
- Status: non-blocking. Every item above is a record note or a fidelity note.

## 2026-12-11 - Deferred work from bench_evidence_20261207 closeout

- Owner: `orchestrator`.
- The track closed on 2026-12-11 with two dated waits still open.
- Deferred from bench_evidence_20261207: 1.32 Write FR-18 after revision 6 publishes. The tests repeats of FR-18 wait for the Go reset of 2026-12-18 and then publish revision 11 of the tests suite.
- Deferred from bench_evidence_20261207: 3.4 Part C build (duel ratings in the exporter and the `ratings` entries). It waits for the expected second card with the duel result format and for the Part C date of 2026-12-20.
- Status: non-blocking; both lines stay visible in the archived plan.

## 2026-12-10 - Phase 2d and 2e acceptance notes

- Owner: `bench_evidence`.
- Source: `measure/runs/bench_evidence_20261207/phase-acceptance-p2e-a9afd6c.json`.
- Source log: `measure/runs/bench_evidence_20261207/phase-acceptance-p2e-a9afd6c.log`.
- No test asserts the pick facts or `watch_events` in the FR-25 skip-day record. Row R-SK-1 asserts the date, the reason and the run ids only. The code writes both facts, so the gap is test meaning only.
- The Phase 2d Red route is not recorded. The log `measure/runs/bench_evidence_20261207/red-p2d-d1fa94c.log` holds no model route. The family rule of tasks 2.35 to 2.38 cannot be shown for Phase 2d.
- Tasks 2.26 to 2.29 hold no role-gate line. Their role logs hold no role-gate exit code, so the record gap stays here.
- FR-25 was not exercised live on day 1. The day was a picked day stopped by the Go guard, so the skip-day path had no live run.
- Status: non-blocking.

## 2026-12-10 - Phase 2e second round notes

- Owner: `bench_evidence`.
- Source: `measure/runs/bench_evidence_20261207/review-a-p2e-2399332.json`, `review-b-p2e-2399332.json`, `review-c-p2e-2399332.json`, and `adversarial-p2e-2399332.json`.
- Source logs use the matching `.log` filenames.
- Review A F1: no case observes the day-2 revision. ADV-DT-23 now covers three days.
- Review B B-F5: a dirty `evidence.json` is read as the previous document with a light check.
- B-F6: the working-tree read and the `--previous` read judge one document differently. The revision can repeat or fall.
- B-F7: this note overlaps Review A F1. Rows ADV-DT-16 to ADV-DT-26 now cover it.
- Review C N1: `--job-output` has no help string (`harness/export-evidence.py` near line 388).
- N2: `harness/standing-routine.md` lines 17 to 24 and `README.md` lines 318 to 322 omit the dirty-tree rule, the flag and the seven paths.
- N3: a stale comment at `harness/tests/meta/evidence-file.test.ts` near lines 1051 to 1052 states the pre-amendment rule.
- N4: `test-strategy.md` 7.8 names no ADV-DT-1 to ADV-DT-10 row.
- N5: no row forces exit 3 with the flag.
- Adversarial F1: a tampered or stale working-tree previous `evidence.json` keeps a withdrawn mark sticky. A bad revision such as `"9"` lowers the published revision 2 to 1. Fix shape: validate the previous document by schema == `"bench-evidence/1"` and fail closed on a bad revision. A foreign or placeholder file at the output path must keep the ignore behavior, or ADV-DT-29 breaks. Two red rows ADV-DT-21 and ADV-DT-30 were removed. Their text is in the appendix of `measure/runs/bench_evidence_20261207/adversarial-p2e-2399332.log`.
- Adversarial F2: a tampered whole number is carried into the publication.
- Adversarial F3: the post-push fast-forward is refused behind `|| true` in `cron-daily.sh` when the files are dirty or local main is ahead. The published `bench_commit` can then be stale. Check this on the first live day before you call it fixed.
- Adversarial F4: a stale ADV-DT-10 comment, same as Review C N3.
- Status: non-blocking.

## 2026-12-10 — Phase 2e review and adversarial notes

- Owner: `bench_evidence`.
- Source: `measure/runs/bench_evidence_20261207/review-a-p2e-a260e1c.json`, `review-b-p2e-a260e1c.json`, and `adversarial-p2e-a260e1c.json`.
- Source logs use the matching `.log` filenames.
- A-F2: no R-DT row covers a rename, a quoted path, a deleted tracked file, an untracked file beside the flag, or an absolute path or a `..` value. The ADV-DT rows now cover most of these cases.
- A-F3: `test-strategy.md` 7.8 omits R-DT-5b.
- A-F4: the `harness/export-evidence.py` docstring at lines 11 to 13 lacks the FR-26 exception.
- A-F5: `harness/cron-daily.sh` near line 1334 repeats the six paths as literals next to `PUBLISH_ALLOW`.
- B-F1: the check accepts a typechange or an unmerged state on a listed path. The leak scan stays the control for that content.
- B-F2: the `INGEST SKIPPED` branch near lines 1449 to 1455 publishes `evidence.json` without the ingest paths.
- B-F3: `generate-model-pages.py` rewrites the tracked `docs/models/<id>.html` pages before the export. The export then exits 2, so the job fails closed.
- B-F4: the R-DT rows lack a rename, an absolute path, a typechange and a delete case.
- ADV-F2: `harness/export-evidence.py` near line 391 rejects any value with two dots, for example `docs/a..b.json`. The check fails closed.
- ADV-F3: the PROJECT_LINT log of plan task 2.34 is 0 bytes.
- ADV-F4: `harness/cron-daily.sh` near lines 1333 to 1334 holds a second hard-coded copy of the six paths.
- Status: non-blocking.
- Blocking finding F1 of the adversarial pass is not an item here. Spec FR-26 now holds `docs/assets/data/evidence.json` as the seventh job output, and plan tasks 2.39 to 2.42 carry the fix.

## 2026-12-09 — Phase 2d review and adversarial notes

- Owner: `bench_evidence`.
- Source: `measure/runs/bench_evidence_20261207/review-a-p2d-0e94144.json`, `review-b-p2d-0e94144.json`, `review-c-p2d-0e94144.json`, and `adversarial-p2d-0e94144.json`.
- Source logs use the matching `.log` filenames.
- A-F1: `test-strategy.md:1033` says `daily-schedule.test.ts` changes for no FR-25 case, but cases 6.3.9 and 6.5.21 changed (task 2.22a).
- A-F2: plan task 2.24 quotes 86 passed for the `863916b` log, which records 112 tests in 2 files.
- A-F3: the post-fix schedule result (115 passed, 3 known failures) has only a narrative log.
- B-F1: the test-strategy 7.7 file list is stale.
- B-F2: `skip_day_record` resets a same-day record to `run_ids: []`. Adversarial F1 found that an empty-pick rerun erases a completed run list; FR-25 defines this as a pinned skip.
- B-F3: the `skip_day_record` call result is unchecked.
- B-F4: the “no docs change” reason in `publish_none_exit` is unreachable (pre-existing).
- C-N1: the routine text and README omit FR-25 skip text.
- C-N2: no assertion checks the skip-day commit message or the `DAILY SKIP` line.
- Status: non-blocking.

## 2026-12-08 — Arbitrary-size integers overflow `math.isfinite`

- Owner: `bench_evidence`.
- Source: `measure/runs/bench_evidence_20261207/review-c-e0cf57b.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-c-e0cf57b.log`.
- Finding: F-C14 [Nit] review-c at `e0cf57b`.
- The exporter uses `math.isfinite` on arbitrary Python integers.
- A JSON integer with 401 digits raises `OverflowError`.
- The defect cases are benchmark `score.total` and tracks `total`.
- The defect cases also cover real-work `tasks` and review `score`.
- The main handler returns exit 1 for that overflow.
- Exit 1 keeps the last good file unchanged.
- No wrong file publishes from that overflow.
- FR-21 gives no finite-integer range for source integers.
- Harden later with a finite-integer range for source fields.
- A value outside that range takes the non-finite rule later.

## 2026-12-08 — Raw `run_id` joins the runs folder without a check

- Owner: `bench_evidence`.
- Source: `measure/runs/bench_evidence_20261207/review-b-e0cf57b.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-b-e0cf57b.log`.
- Finding: F1 [Nit] review-b at `e0cf57b`.
- `run_record_date` joins `runs_dir` with the raw `run_id`.
- `run_record_effort` joins `runs_dir` with the raw `run_id`.
- The exporter lines are 67 and 125 in `harness/export-evidence.py`.
- A crafted `run_id` can hold `../` or an absolute path.
- Such a value can read a file outside the runs folder.
- The extractor pulls only a date and a variant from that file.
- A read failure returns `None` in the present code.
- The spec gives no `run_id` shape rule in FR-21.
- This item is hardening and not a rule break in FR-21.
- Reject a `run_id` with a path separator later.
- Reject a `run_id` with `..` later.

## 2026-12-08 — Route suffix fallback counts a `#default` suffix as effort

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-a-a308268.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-a-a308268.log`.
- Finding: F6 [Blocker] review-a at `a308268`.
- Reproducer: a benchmark entry with `provider_model` `opencode-go/audit#default` and two nonexistent run IDs publishes effort `default` and counted true.
- The exporter uses `VALUE_EFFORTS` in the route suffix fallback.
- The fallback sits at lines 223 to 240 in `harness/export-evidence.py`.
- FR-14 and FR-21 require a named effort or a confirmed giving record.
- Fix: use `NAMED_EFFORTS` instead of `VALUE_EFFORTS` in the route suffix fallback.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — First-defect order and false zero values on missing numeric inputs

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-a-a308268.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-a-a308268.log`.
- Source: `measure/runs/bench_evidence_20261207/review-c-a308268.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-c-a308268.log`.
- Finding: F10 [Blocker] review-a and F-C12 [Blocker] review-c at `a308268`.
- Reproducer: remove `accepted` alone from a producer fixture; the document publishes `first_round_accepted` 0 with counted true.
- With a non-finite `repeats.n` value, the reason is not `missing usage`.
- With `tasks` removed and `accepted` Infinity, the reason is not `tasks 0 below MIN_COUNT 5`.
- The checker publishes `known` 1 when `pass` is null.
- FR-21 requires a null derived value when an input is missing.
- Fix: apply the FR-21 first-defect order first and publish null for a derived value with a missing input.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — Null or wrong-type usage tokens pass as valid

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-b-a308268.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-b-a308268.log`.
- Source: `measure/runs/bench_evidence_20261207/review-c-a308268.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-c-a308268.log`.
- Finding: F-B1 [Blocker] review-b and F-C15 [Blocker] review-c at `a308268`.
- Reproducer: set `usage.input` to null on a live benchmark entry copy; the row publishes counted true and `tokens.input` null.
- `benchmark_defect` tests presence and non-finite numeric values only.
- `map_usage` copies the token value into the published `tokens` block.
- A string or boolean usage token also publishes counted true.
- FR-17 and FR-21 require the reason `missing usage` for such a token.
- Fix: treat a null or non-numeric usage token as the defect `missing usage`.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — Committed logs hold the operator local home path

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-b-a308268.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-b-a308268.log`.
- Finding: F-B2 [Nit] review-b at `a308268`.
- Reproducer: search a committed `measure/runs` log and find the operator local home path.
- The leak-check scope covers staged files and `docs/` only.
- The published evidence file holds no local path.
- Fix: extend the leak check to committed `measure/runs` logs or redact the path before commit.
- Status: open: hardening revision after Part A.

## 2026-12-08 — adversarial-F1: a regrade counts one run twice or keeps the old score

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.log`.
- Finding: F1 [Blocker] adversarial-testing at `3c66bc9`.
- Reproducer: `evidence_replay.py:106` counts one run id twice with `n` 2.
- Reproducer: `evidence_replay.py:116` keeps score 20 and state `counted`.
- The defect sits at lines 789 to 805, 291 to 305 and 1385 to 1392 in `harness/export-evidence.py`.
- Fix: keep one run per run id and let the regraded entry replace the prior score.
- PRIORITY: before go_catalog Phase 5 regrade scores are published.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — adversarial-F2: request matching uses the last model key part only

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.log`.
- Finding: F2 [Blocker] adversarial-testing at `3c66bc9`.
- Reproducer: `evidence_replay.py:128` answers a `family-b/sibling` request as scored from `family-a/sibling` evidence.
- The defect sits at lines 527 to 534 and 1618 to 1630 in `harness/export-evidence.py`.
- Fix: compare the full model key in request matching.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — adversarial-F3: coverage keys on model key and role alone

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.log`.
- Finding: F3 [Blocker] adversarial-testing at `3c66bc9`.
- Reproducer: `evidence_replay.py:142` gives no coverage row for canonical id `lab/b`.
- The defect sits at lines 1429 to 1467 in `harness/export-evidence.py`.
- Fix: key coverage on model key, canonical id and role type.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — adversarial-F4: a legacy row and an outcome row merge into one row

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.log`.
- Finding: F4 [Blocker] adversarial-testing at `3c66bc9`.
- Reproducer: `evidence_replay.py:151` loses ten decided `beta-2` tests runs.
- The defect sits at lines 1359 to 1406 and line 2173 in `harness/export-evidence.py`.
- Fix: add the row kind to the merge group key.
- Live check: no legacy identity overlaps an outcome identity at revision 9.
- The live producer rows map to `build` only.
- The live checker rows that make rows map to `acceptance` only.
- The live outcome rows hold `tests`, `review`, `record` and `strategy` only.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — adversarial-F5: the evidence date takes the literal started_at date prefix

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.log`.
- Finding: F5 [Blocker] adversarial-testing at `3c66bc9`.
- Reproducer: `evidence_replay.py:161` publishes 2026-12-05 for a `+07:00` timestamp.
- The defect sits at lines 1849 to 1854 in `harness/export-evidence.py`.
- Fix: parse `started_at` and take the UTC calendar date.
- Live check: zero live `started_at` values end with a non-Z offset.
- The count covers 9140 timestamps in the live outcomes database.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — Second tracks entry defect check only on the repeated run id

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-9ca1945.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-9ca1945.log`.
- Finding: F8 [Nit] adversarial-testing at `9ca1945`.
- `harness/export-evidence.py:1484-1493` checks the second entry defect only on the repeated run-id path.
- A later malformed tracks entry with distinct run ids could lose its defect.
- All live tracks entries have valid required fields.
- This hypothetical case was not reproduced.
- Status: open.

## 2026-12-08 — Part B review-a nits at 0895423

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-a-p2-0895423.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-a-p2-0895423.log`.
- Finding: F4 [Nit] review-a at `0895423`.
- The line `rm -rf "$PUBLISH_SCAN"` lost its two-space indent.
- The line sits at `harness/cron-daily.sh:274` in `daily_exit`.
- The indent change adds noise to a reviewed commit.
- The behaviour stays the same under that change.
- Fix: restore the two-space indent in a later cleanup.
- Status: open.
- Finding: F5 [Nit] review-a at `0895423`.
- The new `safeRunId` regex sits at `harness/daily-pick.ts:407`.
- The spec names the run-path rule.
- The spec names no id pattern for that regex.
- The regex narrows the served id set.
- Fix: add a spec line or a plan note for the pattern later.
- Status: open.
- Finding: F7 [Nit] review-a at `0895423`.
- The function `onList` sits at `harness/daily-pick.ts:502`.
- The function `model_on_list` sits at `harness/cron-daily.sh:553`.
- Each function now answers on list with no price policy row.
- FR-9 retires the served-Go-id-plus-policy-row rule.
- Schedule cases 6.1.9 and 12.2 match that change.
- The new expectation admits an unpriced served id into the pick.
- Fix: check that pick list in a later review round.
- Status: open.

## 2026-12-08 — Part B review-b nits at 0895423

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-b-p2-0895423.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-b-p2-0895423.log`.
- Finding: F1 [Nit] review-b at `0895423`.
- The watch state write sits at `harness/cron-daily.sh:1251`.
- The day record write sits at `harness/cron-daily.sh:1257`.
- Each write uses a direct file write.
- Neither write uses a temp file with a rename.
- A kill at the wrong moment leaves truncated JSON.
- The next run fails clean with exit 2 on that state.
- FR-9a names no atomicity rule for those writes.
- Fix: write each file through a temp name and a rename later.
- Status: open.
- Finding: F2 [Nit] review-b at `0895423`.
- The notice echo sits at `harness/cron-daily.sh:200` and `:213`.
- The commit message echo sits at `harness/cron-daily.sh:1331-1340`.
- Each echo prints the picked model id with no character filter.
- The id is bounded and passed as one quoted argument.
- The id comes from the public catalog and the served list.
- The spec names no id shape rule for notices.
- Fix: add a character filter for the id in notices later.
- Status: open.

## 2026-12-08 — Part B review-c nits at 0895423

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-c-p2-0895423.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-c-p2-0895423.log`.
- Finding: F4 [Nit] review-c at `0895423`.
- Three Phase 2 role logs add three extra fields.
- The fields are `baseline_sha`, `role_base_sha` and `resulting_head`.
- The logs are `red-6a75531.log`, `green-1ef0769.log` and `green-798c276.log`.
- The template at `contracts.md` lists eleven fields only.
- Each `resulting_head` value is correct in those logs.
- Phase 1 closed the same issue through the handoff field.
- Fix: keep the value in the handoff field in later logs.
- Status: open.
- Finding: F5 [Nit] review-c at `0895423`.
- Plan task 2.9 records PROJECT_LINT exit 0.
- The named evidence log is `green-p2-project-lint.log`.
- That log file holds 0 bytes.
- That file holds no exit code for the claim.
- The lint command prints nothing on a pass.
- Fix: keep the exit code with the log in later gate runs.
- Status: open.

## 2026-12-08 — Phase 2c review-b nits at 17265f1

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-b-p2c-17265f1.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-b-p2c-17265f1.log`.
- Finding: F1 [Nit] review-b at `17265f1`.
- A non-empty catalog omits every routed Go base in that case.
- That case marks all counted Go rows.
- The spec prescribes that mark.
- The PM may reverse that rule later.
- Status: open.
- Finding: F2 [Nit] review-b at `17265f1`.
- `BENCH_DAILY_GO_FREEZE_END` has no live-run lock.
- An operator sets the value in a live run.
- An unparseable value over-freezes the Go batches.
- That over-freeze takes the safe side.
- Status: open.
- Finding: F3 [Nit] review-b at `17265f1`.
- A catalog nested 100000 deep gives exit 1.
- The spec text says exit 2 for that catalog.
- No file writes from that catalog case.
- Status: open.

## 2026-12-08 — Phase 2c review-c nits at 17265f1

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-c-p2c-17265f1.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-c-p2c-17265f1.log`.
- Finding: F2 [Nit] review-c at `17265f1`.
- The three Phase 2c role logs hold extra fields.
- The fields are `baseline_sha`, `role_base_sha` and `resulting_head`.
- The template lists no such fields.
- This nit matches the open F4 nit at `0895423`.
- Status: open.
- Finding: F3 [Nit] review-c at `17265f1`.
- The file `harness/schedule-tests/daily-publish-notice.test.ts:27` keeps a stale label.
- The label is `D18 monthly guard 100`.
- The monthly stop is now above 80.
- No assertion depends on that label text.
- Fix: rename the label in a later cleanup.
- Status: open.
- Finding: F4 [Nit] review-c at `17265f1`.
- The Green freeze seam replaced the fixture-date move.
- FR-24 U1 asked Green for that date move.
- The plan records that choice for Green.
- Status: open.
- Finding: F5 [Nit] review-c at `17265f1`.
- The log `measure/runs/bench_evidence_20261207/green-p2c-standing-routine-final.log` holds a failing Red control run.
- The name `final` misleads a reader.
- Status: open.
- Finding: F6 [Nit] review-c at `17265f1`.
- Lines 522 to 549 in `harness/cron-daily.sh` keep a due count.
- That count uses Wednesday and Sunday.
- The code predates this track.
- Status: open.

## 2026-12-08 — Phase 2c adversarial nits at 17265f1

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-p2c-17265f1.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-p2c-17265f1.log`.
- Finding: F1 [Nit] adversarial-testing at `17265f1`.
- The U2 rule marks only routed Go bases.
- `harness/standing-routine.md:20` says `a left model`.
- FR-9a says the same phrase.
- 47 live rows sit on 16 non-routed Go bases.
- Those rows stay outside the U2 rule.
- Status: open.
- Finding: F2 [Nit] adversarial-testing at `17265f1`.
- A left mark changes one scored request state.
- That request becomes `scheduled` after the mark.
- The reason is `next routine run`.
- Status: open.
- Finding: F3 [Nit] adversarial-testing at `17265f1`.
- The catalog read ignores the entry type.
- The read matches ids in a case-sensitive way.
- Status: open.
- Finding: F4 [Nit] adversarial-testing at `17265f1`.
- `harness/weekly.sh:100` starts Go batches.
- That line has no freeze guard.
- No timer entry runs that file.
- No crontab entry runs that file.
- Status: open.

## 2026-12-08 — Phase 2 acceptance nits at `77ba5f4`

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/phase-acceptance-77ba5f4.json`.
- Source log: `measure/runs/bench_evidence_20261207/phase-acceptance-77ba5f4.log`.
- Finding: F1 [Nit] phase-acceptance at `77ba5f4`.
- Section 3.5 in `test-strategy.md` names a scope-guard allow-list.
- The allow-list is out of date.
- The guard prints 16 paths as out of scope.
- The plan names each of the 16 paths.
- Ten paths are schedule tests.
- Six paths are fixtures.
- Status: open.
- Finding: F2 [Nit] phase-acceptance at `77ba5f4`.
- Section 7.4 item 5 in `test-strategy.md` gives a Green rule.
- The rule says Green edits no test file.
- Plan tasks 2.6 and 2.19 name Green schedule-test edits.
- FR-24 U1 and U3 name the same Green edits.
- Status: open.
- Finding: F3 [Nit] phase-acceptance at `77ba5f4`.
- The plan lines of tasks 2.10 and 2.12 carry sha `1682500`.
- Sha `1682500` holds the failed first round.
- The passing closure artifacts sit in `20c66df`.
- Status: open.
- Finding: F4 [Nit] phase-acceptance at `77ba5f4`.
- The log `green-p2c-project-checks.log` prints `known_red=34`.
- The committed baseline gives `known_red=35`.
- FR-24 U3 renamed one baseline case.
- The old case name is `N14 monthly 99.9: the day runs and exits 0`.
- That case now passes under the new name.
- Eighteen schedule reds remain.
- The remaining count is not 19.
- Status: open.

## 2026-12-08 — The enabled nightly timer runs as a frozen day

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/phase-acceptance-77ba5f4.json`.
- Source log: `measure/runs/bench_evidence_20261207/phase-acceptance-77ba5f4.log`.
- The nightly `lending-desk-daily.timer` is enabled.
- The timer is linked in `~/.config/systemd/user/timers.target.wants`.
- The timer has only an `ExecCondition` drop-in.
- The drop-in name is `hold.conf`.
- The freeze guard of FR-24 U1 controls a run before 2026-12-18.
- An unattended run before that date is a frozen day.
- A frozen day starts no Go batch.
- A frozen day still runs watch, export and publication.
- Status: open.

## 2026-12-11 - go_catalog Phase 5 and 6 notes

- Owner: `orchestrator`.
- Source: `measure/runs/go_catalog_20261203/review-a-p6-32ade5d.json`, `review-a-p6-d54579f.json` and `adversarial-p5-d54579f.json`.
- Grading reliability defect: the Playwright web server hits `listen EADDRINUSE` on the random port that the grader chooses. A contended host also pushes swap above the 2000MB budget (about 6 GB used during the regrade). Both conditions make grading criteria fail to collect, or drop one criterion. Affected runs: `b-deepseek-v4-1-flash-2026w43-r1` and `a-doubao-seed-evolving-ark1128p-r1` (total null, 56-57 criteria never collected, retried valid); `a-mimo-v2-6-flash-2026w46-r1` (95.7 to 94.6, T1 98 percent); `a-hy4-flash-free-2026w48-r2` (94.5 to 93.4); `b-longcat-2-5-2026w49-r1` (94.2 to 93.1); and `b-qwen3-8-flash-2026w47-r1` (97.5 to 96.4). Each run retried once and matched the baseline. Fix shape: pick a free port per run, or fail the run and restore when a collection error shows. Do not publish a regrade that was graded on a contended host.
- 14 not-ok regrade runs: 12 old 2026w38 and 2026w39 runs fail with `execution identity is not a schema-2 OpenCode record` at `harness/provenance-record.ts:63`. They keep their previous artifacts. `a-mimo-v2-6-flash-2026w46-r3` fails with `grade.sh stopped with exit 4`. `tt-a-longcat-2-5-2026w49-r1` has gate `typecheck=false`.
- Review A round 1 F2: the plan misnames the 14th not-ok result. The DeepSeek arm-B result at `regrade.log:397` is invalid with exit 1. The LongCat tests-track result is valid with total 0 and a blocked gate. The 140 valid REGRADED lines and the two invalid lines reconcile the batch. Both restored or retried trusted records stay trusted.
- Review A round 1 F3: grading under host contention is a harness reliability defect, not a candidate defect. The preserved e2e logs show EADDRINUSE on ports 44778 and 46602. `regrade-run.sh:162-172` checks for free ports without reserving them. `grade.sh:293-300` does not separately classify a web-server bind failure. A later valid retry replaces each invalid result. Add a port reservation or retry policy and a harness-failure classification. Do not reopen the catalog for this defect.
- Review A round 1 F4: the manifest script uses Python's permissive JSON decoder at `harness/score-go-manifest.py:105`. It accepts bare `NaN` and `Infinity`. Lines 89-90 select the first duplicate `go` property while `JSON.parse` selects the last. Add strict constant rejection and one duplicate-key rule with literal expected hashes. The live 537 score files show neither condition, so the live manifest evidence stays valid.
- Review A round 1 F5: later `bench_evidence` commits `fd511a8` and `81ff7c6` removed the `publicPriced` condition from `daily-pick.ts:435-440`. A new candidate can pass selection without a priced policy row. `batch.sh:176-184` still requires that row. This is a cross-track selector gap outside Phase 5. Record it with the existing `bench_evidence` pick-rule debt.
- Review A round 1 F6: the old `reports/go-pricing.sha` file remains on the host. The repo-root `tech-debt.md:591` records it as RA-4. The delivered scripts do not use it as a recost trigger. No tracked change is needed.
- Review A round 2 F3: the load-dependent grading failure class remains open. This file now records it above. The final retries match the baseline, so it is not a catalog blocker.
- Adversarial ADV-P5-1: the scanner selects the first duplicate top-level `go` key at `harness/score-go-manifest.py:89-90`. `JSON.parse` and the Python decoder select the last. Three synthetic inputs produce a wrong hash or a wrong sentinel. No live score has a duplicate top-level key.
- Adversarial ADV-P5-2: the decoder accepts bare `NaN`, `Infinity` and `-Infinity` at `harness/score-go-manifest.py:105`. Three invalid JSON inputs produce hashes instead of `INVALID_JSON`. The strict reference agrees on all 537 live scores.
- Adversarial ADV-P5-3: Python rejects a valid JSON integer with 10000 digits at `harness/score-go-manifest.py:105`. The script returns `INVALID_JSON` instead of the literal `go` hash. No live score uses this input class.
- Adversarial ADV-P5-4: the script writes a literal newline from a path at `harness/score-go-manifest.py:117`. One argument then makes two physical lines. A space in a path stays intact, but the format regex in strategy section 11 rejects it. All 537 live paths use the supported format.
- Status: non-blocking. All synthetic findings use synthetic inputs only.

## 2026-12-11 - real_work_rows notes

- Owner: `orchestrator`.
- Source: `measure/runs/real_work_rows_20261211/review-a-p2-d30138e.json` and `.log`.
- F2: the committed `docs/assets/data/real-work.json` holds no `producer_routes` table. An export without a fresh ingest republishes the mixed-effort rows. The job does not ingest on a skip day (FR-25). The hand ingest outputs stay dirty in the working tree. Follow-up: FR-27 ingest on a skip day.
- F3: the new path publishes the placeholder route `x/y` as a build row with the model key `y`. The source is one green test-session row with 4 open runs. The legacy path dropped the row. Fix: `route_row_identity` returns None for the literal route `x/y`.
- F4: a route row takes `known` null when one source row lacks the key. The case is live for `opencode/deepseek-v4.1-flash#high`. Fix: `apply_known` sets `known` 0 on a producer row whose tasks equal 0. Add a mixed-row Red case.
- F5: a document with `producer_routes` and without `checker_routes` loses every checker row without an error. Fix: raise the renamed-envelope Fail when `checker_routes` is not a list.
- F6: no test covers a gate row without `known`, mixed `known` values, or a missing `checker_routes`.
- F7: AC-4 as written fails. G-META shows `new_red=2` from the `go_catalog` Red file `tests/meta/go-catalog-selector-priced.test.ts`. The closeout states this exception.
- Job fault: the skip-day rerun fails. The selector resumes from a skip-day record with no model. The model is null, then the log says `DAILY FAIL pick`.
- Job fault: the `opencode` symlink is missing after the 14:49 update of `@opencode/cli`.
- Status: non-blocking.

### Review A rerun at d0476ff (2026-12-11)

- Owner: `orchestrator`.
- Source: `measure/runs/real_work_rows_20261211/review-a-p2-d0476ff.json` and `.log`.
- F8 [Nit] review-a: harness/export-evidence.py:1260-1270 now ignores every rate_defect, not only `null rate`. A synthetic producer row with a non-finite first_round.value can now be counted. The archived bench_evidence spec at line 2017 distinguishes non-finite rates from null rates. Revision 15 has no such observed defect. Record the input distinction and add a guard in a follow-up.
- F9 [Nit] review-a: harness/export-evidence.py:1289 limits the order rule to build rows, as before. The new tests and record rows bypass the rate condition but lack a guard for malformed task order. costorder.py:1902-1906 checks the order for all task rows. No counted live row breaks the order. Record this synthetic input gap for a follow-up.
- F10 [Nit] review-a: the new test file uses opencode-go/deepseek-flash#high and opencode-go/minimax-m3.1-flash, not the provider prefixes of two published rows. It proves the task-count rule with the correct numeric values. The revision 15 comparison proves the actual routes. Use the exact route strings in a future fixture update.

### Record notes (2026-12-11)

- AC-3 evidence: the orchestrator ran `cost-order show green` at 18:38 after the refresh. The output reads revision 15. It names `deepseek-flash#high`, `sonnet#high`, `haiku` and `gpt-6-luna#high` as `below`, each with true counts (23/4/1; 74/21/12; 32/6/5; 19/10/5). It names `deepseek-v4.1-flash#high` as `none` (tasks 3, no counted batch row).
- AC-4 exception: G-META shows `new_red=2`. The two reds are the `go_catalog` Red cases of `tests/meta/go-catalog-selector-priced.test.ts`. The same two keys fail at the base commit. The exception stands.
- Deferred: batch build rows for `deepseek-v4.1-flash` (Go model: waits for the Go reset 2026-12-18 20:16; needs at least 3 counted runs, suite build revision 2, worst score at least 90) and for `gpt-6-luna` (no batch run path for an OpenAI route; backlog `non-Go batch run path`).
- Follow-up for the PM: FR-27. The job runs the ingest on a skip day, and a rerun on a skip day resumes as a skip day instead of `DAILY FAIL pick`.
- Follow-up for the PM: the `opencode` symlink is missing after the 14:49 update of `@opencode/cli`.
- Stop-gap for the PM: three ingest outputs stay dirty by design. The day records moved aside in `reports/daily-handrun-aside/`.
- Status: non-blocking.

## 2026-12-11 - go_catalog Phase 4b audit notes

- Owner: `orchestrator`.
- Source: `measure/runs/go_catalog_20261203/review-a-p4b-789f6f5.json`, `review-b-p4b-789f6f5.json`, `review-b-p4b-r2-789f6f5.json`, `review-c-p4b-789f6f5.json`, and `adversarial-p4b-789f6f5.json`.
- Audited HEAD: `789f6f5`. The four audits pass, and none holds a blocking finding.
- Status: non-blocking.

### Review A (run_id 10220)

- Route: `openai/gpt-6.2-sol#high`.
- Result file: `measure/runs/go_catalog_20261203/review-a-p4b-789f6f5.json`.
- RA-P4B-1 [Nit] review-a: The loader and exporter differ on a snapshot file with invalid UTF-8 source bytes. At harness/go-catalog.ts:539, Node replaces invalid bytes during decoding. The exporter at harness/export-site-data.py:224 uses strict UTF-8 decoding. A synthetic file with a valid model price and a malformed byte in an unused text field gives valid rates in the loader but no snapshot in the exporter. The valid UTF-8 control passes both. This differs from the actual lone surrogate string fixed in round 5. The live runs tree has no snapshot candidates, and the public week file decodes and hashes correctly. Send this synthetic input case to tech debt, not Green in this phase. Add strict source-byte decoding and a parity case in a later hardening change.
- RA-P4B-2 [Nit] review-a: The NET_GUARD integration test at harness/tests/meta/go-catalog-net-guard.test.ts:151-174 proves that the preload loads in the nested test runner. It does not independently prove that the preflight child keeps that preload. The helper at harness/tests/meta/go-catalog-fixtures.ts:42 and :66 replaces NODE_OPTIONS with fetch-stub.mjs. That stub supplies the separate no-network boundary for the preflight child. The direct non-loopback and loopback test cases provide real guard coverage. Record the distinction and make the integration test check the child environment in a later test-only change.

### Review B round 2 (run_id 10223)

- Route: `opencode/deepseek-v4.1-flash#high`.
- Result file: `measure/runs/go_catalog_20261203/review-b-p4b-r2-789f6f5.json`.
- Round 2 replaces round 1, because the skill rule needs Review A and Review B to use different families.
- F1 [Nit] review-b: Set a response size limit and an explicit redirect policy on the public catalog fetch. harness/go-cost.ts:345-346 bounds each attempt in time and reads the complete body, but it uses the default redirect behavior and has no size cap. Rationale: a hostile or broken response can consume memory in the daily job, and a redirect can move the request; the initial URL is a fixed HTTPS constant and the request carries no credential, so no live evidence shows a fault.
- F2 [Nit] review-b: Use an exclusive, no-follow temporary file for public-list. harness/go-catalog.ts:755-761 builds `${output}.tmp-${process.pid}` and writes with a normal open before the rename. Rationale: a planted link at the predictable temporary path can redirect the write; the run snapshot writer at :420-427 has the stronger create, and the daily job uses a fixed reports path.
- F3 [Nit] review-b: Replace the recost score file atomically. harness/go-catalog.ts:853 writes score.json in place after the snapshot read. Rationale: a kill during that write can leave a truncated score; grade.sh:105-120 writes score.json.new and validates it before the replace, and no such interruption appears in the evidence.
- F4 [Nit] review-b: State the limits of the NET_GUARD evidence. harness/tests/meta/fixtures/go-catalog/deny-fetch.mjs:42-46 checks only the first fetch destination and only globalThis.fetch. harness/tests/meta/go-catalog-fixtures.ts:42 and :66 replace the child preload with the offline fetch stub. Rationale: a loopback redirect or a direct node:https call bypasses the guard; the stub throws on any URL other than the catalog URL, so no guarded child reaches the network.
- F5 [Nit] review-b: Validate the url and fetched_at of the daily public catalog envelope. harness/go-catalog.ts:670-695 checks the envelope shape and the raw_body hash only. Rationale: a hand-written envelope with a recomputed hash passes the selector, while loadRunSnapshot at :543-556 also checks the canonical URL and the UTC timestamp; the served list and the run preflight still gate the run, so no spend follows.
- F6 [Nit] review-b: Refuse a symbolic link in the run directory that newest_snapshot_source reads. harness/export-site-data.py:270 selects each runs/* entry with path.is_dir(), which follows a link; the leaf snapshot file is checked at :214. Rationale: a planted link makes the exporter read outside runs/; only the fixed canonical URL and a UTC timestamp publish, so no text leaks.
- F7 [Nit] review-b: Record the model family of the Phase 4 work. The Phase 4 Red and Green logs red-1df133b.log, red-8ca15d6.log, green-ae8187c.log and green-a966381.log name commits but no route. green-p4b-5007f41.log:9 names deepseek as the Green family of task 4b.3, and that task made no product change. Rationale: this review runs as deepseek, and the records do not show which family wrote the Phase 4 product code; no deviation is recorded from the available evidence, and the orchestrator owns the independence decision.
- F8 [Nit] review-b: Record the HEAD advance after the audit. git rev-parse HEAD now returns 2b5f143e552365510998a790131c60e91aa4c68b. Rationale: the pinned audited HEAD 789f6f5 is an ancestor, and the delta 789f6f5..2b5f143 holds only harness/tests/meta/go-catalog-phase4b-adversarial.test.ts and the adversarial-p4b-789f6f5.json and .log records; the orchestrator decides whether to re-run this review at the new HEAD.

### Review B round 1 (run_id 10221, replaced)

- Route: `openai/gpt-6.2-sol#high`.
- Result file: `measure/runs/go_catalog_20261203/review-b-p4b-789f6f5.json`.
- This round used the same family as Review A, so it does not count.
- Its F1 to F4 name the same defect classes as the round 2 F1 to F4, with different wording.
- Its F5 is the record note that the round 2 F7 restates.
- F1 [Nit] review-b: Add a public response size limit and an explicit HTTPS destination and redirect policy. harness/go-cost.ts:345-346 sets a fixed HTTPS initial URL but uses the default fetch redirect behavior and reads the complete response into memory. The parser validates the body after download. No live response in the audit evidence triggers a fault, and the request carries no credential. Route to tech debt.
- F2 [Nit] review-b: Use an exclusive, private temporary file for public-list. harness/go-catalog.ts:755-761 uses a process-id temporary name and a normal write before rename. The run snapshot writer has stronger file protections. The daily job supplies a fixed reports path and no live input shows an unsafe path. Route to tech debt.
- F3 [Nit] review-b: Make the recost score replacement atomic. harness/go-catalog.ts:853 writes the score directly after validation, unlike grade.sh:103-119. An interrupted write can leave an incomplete score. No such interruption appears in the live evidence. Route to tech debt.
- F4 [Nit] review-b: NET_GUARD evidence does not establish that the guard is active in every spawned process. harness/tests/meta/go-catalog-net-guard.test.ts:172-173 checks only a positive marker count. harness/tests/meta/go-catalog-fixtures.ts:42 and :66 set the child preload to the offline stub. The stub itself makes no network request, but the test does not independently prove the guard in that child. Also, deny-fetch.mjs:42-46 checks the initial fetch destination only. Add child coverage and a destination policy for redirects in a follow-up. This is a test-tooling finding, not a delivered run failure. Route to tech debt.
- F5 [Nit] review-b: Independence record deviation. The Phase 4 Green implementation logs do not identify their own model routes, and Review A's provisional artifact records the same route as this review. The available logs do not establish that this review family wrote production code. Record the missing route evidence and the duplicated review family; the orchestrator owns the independent review assignment.

### Review C (run_id 10219)

- Route: `opencode/hy4-flash-free#high`.
- Result file: `measure/runs/go_catalog_20261203/review-c-p4b-789f6f5.json`.
- F1 [Nit] review-c: README.md:316 still says to add an unpriced model's price to harness/go-pricing.json and that it then becomes an untested candidate. The amended FR-5 (spec.md:272-276) makes an unpriced served model a candidate already, and FR-3 (spec.md:118-120) freezes that table, so the instruction cannot change selection or allow a run. The line is unchanged across 1df133b..789f6f5 and is not triggered by a live input. This is the Phase 4 acceptance N4 item and is not yet in measure/tech-debt.md. Route to tech-debt as a nonblocking doc note. Rationale: keep operational guidance consistent with the frozen table and served-list run path.

### Adversarial testing (run_id 10222)

- Route: `openai/gpt-6.2-sol#high`.
- Result file: `measure/runs/go_catalog_20261203/adversarial-p4b-789f6f5.json`.
- The new test file `harness/tests/meta/go-catalog-phase4b-adversarial.test.ts` holds 31 cases, and all 31 pass.
- F1 [Nit] adversarial-testing: harness/go-catalog.ts:675-687 accepts cached public report files with missing or extra envelope keys or an invalid fetched_at. The real daily picker accepts all three synthetic forms and exits zero. Rationale: the sole saved public report has the four contract keys, the correct digest and a UTC timestamp. The run-start preflight fetches its own catalog. No observed live input triggers this defect. Route to measure/tech-debt.md, not Green.

## 2026-12-12 - site_prose Phase 3c audit notes (f99d56d)

- Owner: `orchestrator`.
- Source: `measure/runs/site_prose_20261206/review-a-f99d56d.json`, `review-b-f99d56d.json`, `review-c-f99d56d.json`, `adversarial-f99d56d.json` and `ux-browser-review-f99d56d.json`.
- Audited HEAD: `f99d56d`. The five results pass, and none holds a blocking finding.
- Status: non-blocking.

### Review A (run_id 10292)

- Route: `openai/gpt-6.2-sol#high`.
- Result file: `measure/runs/site_prose_20261206/review-a-f99d56d.json`.
- F14 [Nit] review-a: The presence assertion at harness/site-tests/prose-budget.test.ts:461 passes when both parts of the block are absent. Rationale: The helper returns a newline, not an empty string. The fallback assertion fails on that fixture, and the keep-list case still requires the container.
- F15 [Nit] review-a: The source assertion at harness/site-tests/prose-budget.test.ts:617-618 checks only the spelling of the arms key. Rationale: Removing a note from the generator alone can leave this case green against existing data files. The generator AST and the committed data agree at this HEAD.
- F16 [Nit] review-a: plan.md:734-744 names Phase 3d for the current gates, but task 3c.7 lists no Phase 3d acceptance result. Rationale: The final-acceptance role requires a passing result for each delivery phase. Reconcile the routing before final acceptance. Task 3c.6d and its Phase 3d result close this note.
- Prose budget margin: the live count is 574 words against the budget of 575. A generated model title that grows by two words reaches 576 and fails the budget. A one-word growth reaches 575 and needs a fixture `currentCount` change.

### Review B (run_id 10294)

- Route: `opencode/deepseek-v4.1-flash#high`.
- Result file: `measure/runs/site_prose_20261206/review-b-f99d56d.json`.
- N1 [Nit] review-b: plan task 3d.2 records that the sentence 'low coverage is unproven' is not in the page text because the budget holds one word of headroom. docs/methodology.html:73 states 'Verdict rule: safe needs enough coverage', and the trust matrix renders the unproven state in its cells (docs/results.html:235 and :254-257). K2 holds; the explicit unproven sentence is absent, as the plan discloses.
- N2 [Nit] review-b: docs/methodology.html:73 adds the line 'Verdict rule: safe needs enough coverage' as page text. The base commit db3e6ac published the same fact inside the verdict rule list (db3e6ac:docs/methodology.html:162 'N_MIN is the coverage that safe needs for each check'), so FR-7 holds in substance. The line adds no number, name, date or status.
- N3 [Nit] review-b: the eight hand-edited model pages still throw 'Model not found: <id>' at runtime (docs/models/omen-alpha.html:55, copied from hy3.html:55), because their ids are absent from benchmark.json. The condition exists at base db3e6ac, R9 is the owner decision, and this round changes none of the eight.

### Review C (run_id 10293)

- Route: `opencode/hy4-flash-free#high`.
- Result file: `measure/runs/site_prose_20261206/review-c-f99d56d.json`.
- The result holds zero nonblocking findings.

### Adversarial testing (run_id 10297)

- Route: `openai/gpt-6.2-sol#high`.
- Result file: `measure/runs/site_prose_20261206/adversarial-f99d56d.json`.
- The result holds zero nonblocking findings. The 19 cases pass at `f99d56d`.
- Note from the result: it reviewed the prior F6 to F8 and F14 to F16 notes. Quoted: "This run does not close those notes or change acceptance routing."
- Deviation: the adversarial role shares the `openai` family with Review A.

### UX browser review (run_id 10298)

- Route: `openai/gpt-6.2-sol#high`.
- Result file: `measure/runs/site_prose_20261206/ux-browser-review-f99d56d.json`.
- N2 persists: The app code row still has a long Evidence cell. The mobile screenshot cuts the initial view of the cell at the named, focusable table wrapper. The CSS permits local horizontal scroll. Touch and keyboard scrolling were not verified.
- F1 (chart clipping at 390 px on `results.html`): PRE-EXISTING at `db3e6ac`. The first result raised it as a blocker, and the scope check withdrew it. Evidence: `results-390.png` shows the clip; the chart grid, the two canvas elements, the setup, the data inputs and the styles are identical at base and HEAD. The base page was not captured. Suggested fix: in a separate track, let the chart grid and its children shrink to the card width. Verify the full chart at 390 px.
- F2 (no active Models link on `/models/<id>.html`): PRE-EXISTING at `db3e6ac`. The first result raised it as a blocker, and the scope check withdrew it. Evidence: `model-hy3-390.png` shows the missing highlight; the Models links and the `setActiveNav` code are identical, and the path condition clears the active class in both revisions. The base page was not captured. Suggested fix: in a separate track, match both Models paths in the active-link path rule of `docs/assets/js/site.js`, and keep the active style and the ARIA state consistent.
- N4 [Nit] ux-browser-review: The Results chart clips at 390 px. The defect predates the track at db3e6ac and a layout fix is outside FR-4. Evidence: results-390.png and identical chart grid, canvas, setup, data inputs and styles. In a separate track, let the chart grid and its children shrink to the card width. Verify the full chart at 390 px.
- N5 [Nit] ux-browser-review: Models has no active highlight at /models/ or /models/<id>.html. The defect predates the track at db3e6ac and a path-rule fix is outside FR-4. Evidence: model-hy3-390.png and identical Models links and setActiveNav code. In a separate track, match both Models paths and keep the active style and ARIA state consistent.

## 2026-12-12 - site_prose acceptance late findings

- Owner: `orchestrator`.
- Source: the five phase-acceptance results at `a6a24fa` under `measure/runs/site_prose_20261206/`: `phase-acceptance-p1-a6a24fa.json` (run_id 10304), `phase-acceptance-p2-a6a24fa.json` (run_id 10305), `phase-acceptance-p3-a6a24fa.json` (run_id 10306), `phase-acceptance-p3b-a6a24fa.json` (run_id 10303) and `phase-acceptance-p3d-a6a24fa.json` (run_id 10302).
- Audited HEAD: `a6a24fa`. The five results report fail.
- Status: late findings after the second remediation round. The plan holds the disposition of each finding under its phase heading.

### Phase 1: Prose budget and removal tests (run_id 10304)

Blocking findings:

- F1 [Blocker] phase-acceptance: The five prerequisite audits name f99d56d, not a6a24fa. The test-and-run-record exception covers 21ee7f0. It does not cover ee5172d or a6a24fa, which touch plan.md or measure/tech-debt.md outside measure/runs/. The product tree is unchanged, but the required HEAD binding fails. Owner: orchestrator.
- F2 [Blocker] phase-acceptance: Task 1.7 at plan.md:134–158 cites the pre-Red HEAD 15c3f94, not a commit that delivers its result. The Red log at lines 68 and 73 names f8bdced as the record commit. The commit on the audited branch that closes task 1.7 is 8a2683f, as green-8a2683f.log:5–7 confirms. Record the reachable evidence commit and reconcile the Red log's stale reference. Owner: plan and record.
- F3 [Blocker] phase-acceptance: Task 1.5 promises to keep the By domain cards and their numbers, reason, and failed checks. The Red assertion at 0415b37:harness/site-tests/prose-budget.test.ts:297–307 checks only the template's heading and both canvases' absence. The current case at lines 730–741 still does not check the card content on any page. The scoped browser result also states that it did not view a ranked model page. Owner: Green for the test, or plan and record for the claim.
- F4 [Blocker] phase-acceptance: Task 1.6 and FR-16 require the affected tests to move to the five-link contract. Task 1.6 leaves some files for Green, but harness/model-guide-tests/preview-gate.test.ts:3358–3368 still runs the preview and requires both removed pages and both removed links. This is an obsolete positive assertion, not a generic filename or a negative check. The three-file gate does not exercise it. Owner: Green.
- F5 [Blocker] phase-acceptance: Strategy section 8.3 requires exact text for the frozen board note and the named Results import. The Red assertions at 0415b37:harness/site-tests/prose-budget.test.ts:216–230 use substring checks. The current assertions at lines 647–660 do the same. Appending text to the displayed note, or removing just the named import, can pass those assertions. Owner: Green for the test, or plan and record for the claim.

Nonblocking findings:

- N1 [Nit] phase-acceptance: The 390 px UX extension is pending. ux-browser-review-f99d56d.json:35 and :40 still report no ranked-page view or measured overflow. Browser review does not apply to the historical test-only Phase 1.

### Phase 2: Trim the prose and remove the extraneous elements (run_id 10305)

Blocking findings:

- F1 [Blocker] phase-acceptance: All five prerequisite results name f99d56d, not a6a24fa. Commit 21ee7f0 qualifies for the test-only exception. Commits ee5172d and a6a24fa change the plan, and ee5172d also changes tech debt. The orchestrator's ruling confirms identical product files, but those paths are outside the role's tests-or-measure/runs exception. Refresh the prerequisites on the current HEAD without another plan commit after the refresh.
- F2 [Blocker] phase-acceptance: The browser extension is pending. The UX result at lines 35 and 40 says it did not inspect a ranked model page or measure document overflow. Test strategy lines 808–816 require those 390 px checks. The scoped pass does not prove them.
- F3 [Blocker] phase-acceptance: FR-16 still fails in tests that exercise the changed pipelines. preview-gate.test.ts:497–511 requires the removed Real work page and the old nav. update.test.ts:355–365 and :408–417 require the two removed HTML outputs. These are live expectations, not generic filenames. Plan task 1.6 excludes the tests, but the failure cause is the Phase 2 change. Update those callers or move tests for retired behavior out of the suite with a recorded reason.
- F4 [Blocker] phase-acceptance: The Phase 2 generator change removed the All models footer link from all model detail pages. The base template has it at lines 56–58. FR-3 and FR-4 preserve non-prose navigation outside R1–R6, and R7/R8 cover only the index lines. Review C already reported this removal in review-c-eb9c7c9.json:7. The top nav still works, but it does not restore the destination at the footer.

Nonblocking findings:

- N1 [Nit] phase-acceptance: The Phase 2 Green log gives no route or model family. Plan lines 319–321 record the deviation. The record cannot prove Green independence for the original phase.
- N2 [Nit] phase-acceptance: The generator and index guide note match at both checked HEADs. The template change is in cbfbb9a, while the matching index change is in 0ac3eab. The Green log cites a preview pass but gives no raw preview output or complete regeneration comparison. Commit 48e0e57 carries the pipeline edits and no regenerated files. This does not prove the same-commit and rerun claims in tasks 2.3 and 2.9.
- N3 [Nit] phase-acceptance: cbfbb9a changed only generated_at in docs/assets/data/bugfix.json. The spec lists benchmark.json and tracks.json as governed generated data. No value used for a score changed.

### Phase 3: Review, acceptance and closeout (run_id 10306)

Blocking findings:

- F1 [Blocker] phase-acceptance: The five prerequisite results target f99d56d, not a6a24fa. Commit 21ee7f0 qualifies for the test-only exception. Commits ee5172d and a6a24fa change plan or debt records outside measure/runs/. The orchestrator ruling confirms product coverage. The acceptance role still requires the same HEAD or the specified test-only exception.
- F2 [Blocker] UX browser review: The 390 px extension is pending. The result does not measure page overflow or show the By domain cards on a ranked model page. Test strategy lines 808–816 require this live evidence. Static checks do not replace it.
- F3 [Blocker] Phase 3b remediation: Phase 3b acceptance reports open test and rebuild gaps. The shared-note checker uses benchmark data and ignores the render condition at prose-budget.test.ts:518–537. Tracks renders its note from tracks.json at docs/tracks.html:109–124,138–140. This leaves part of the original test finding open. Route implementation findings through the Phase 3b result.

Nonblocking findings:

- N1 [Nit] track record: The registry row still says Phase 3b fix round. Test strategy lines 440–455 still name the pre-3d routing and four acceptance results. The current successor map in plan.md:727–749 includes Phase 3d. Align the records before final acceptance.

### Phase 3b: Close the Review A findings (run_id 10303)

Blocking findings:

- F1 [Blocker] orchestrator: Review A/B/C, adversarial and UX all target f99d56d. The test-only exception permits 21ee7f0, but ee5172d and a6a24fa also change the plan and tech-debt records outside measure/runs/. Rebind the prerequisite results to the new HEAD after remediation.
- F2 [Blocker] mid-red: FR-9 and AC-1 require the test to read the fixture rule text. The suite reads the two counts and the path list at prose-budget.test.ts:19-27, but hardcodes the counting rule at :102-159 and never reads FIXTURE.rule. The passing budget assertion proves the count but not the single-source rule. This is Review A round 2 F6.
- F3 [Blocker] mid-red: The shared-note case does not check the file or render condition required by plan.md:478-481 and AC-2. The lookup always reads benchmark.json (prose-budget.test.ts:87-98, :518-537). The fixture lists tracks.html against that file (prose-budget.json:3595-3617), but the live page calls loadTracks and reads its own history note (docs/tracks.html:109-124, :138-140). A same-length false tracks note leaves both the budget and shared-note assertions green. The collector also skips the rendered track-card and Skills delta notes (prose-budget.test.ts:269-286; docs/tracks.html:94-95; docs/results.html:298-306).
- F4 [Blocker] mid-red: Task 3b.2 and AC-3 cover every hero lede that holds text. prose-budget.test.ts:396-409 checks the model fallback even for ranked pages and never checks their m.summary branch. The 12 current ranked summaries are empty, but a future invalid visible summary would not fail the shape test. This is Review A round 2 F7.
- F5 [Blocker] jr-green: FR-2, spec amendment A5 and task 3b.3 require a model-guide pipeline rebuild. green-c1824b5.log:115 says Green edited the source and the published index by hand. The note lines agree, but update-pages.test.ts:374-386 asserts the fixture section marker, not the published note or rebuilt section. Provide a reproducible rebuild or amend the required evidence.
- F6 [Blocker] ux-browser-review: The browser result admits it did not view a ranked model detail page and did not complete the 390 px check (ux-browser-review-f99d56d.json:35,40). Strategy section 11.6 requires browser proof for the By domain cards and blocks an incomplete mobile check. The history-only Hy3 screenshot and ranked source inspection cannot prove that behavior.

Nonblocking findings:

- N1 [Nit] orchestrator: plan.md:621 and green-c1824b5.log:110 record 19 counted words saved. Plan lines 649-651 correct that record to 18 because the tracks executor note was not in the path list. The current count and budget agree.
- N2 [Nit] orchestrator: green-c1824b5.log:8 calls c1824b5 the phase base and the role base. It is the Green role base and the parent of 93b630b. The Phase 3b base is 45a6ec6, the parent of 72fee5e.
- N3 [Nit] orchestrator: Spec A5 and strategy section 6 still list four phase results. The later plan lists five, including Phase 3d. The current task 3c.6 maps correctly to Phase 3b. Align the final acceptance records before task 3c.7.

### Phase 3d: Close the Review A round 2 findings (run_id 10302)

Blocking findings:

- F1 [Blocker] phase-acceptance: All five prerequisite results bind to f99d56d, not a6a24fa. Commit 21ee7f0 qualifies for the test-only exception. Commits ee5172d and a6a24fa do not: they modify plan.md or tech-debt.md outside measure/runs/. The product bytes are unchanged, but the acceptance rule requires every intervening commit to qualify.
- F2 [Blocker] phase-acceptance: The browser review does not complete the required 390 px checks. It does not verify document overflow or view the By domain cards on a ranked model page. The two pre-existing UX defects can remain in debt. Their disposition does not replace the checks in test-strategy.md:808-816.

Nonblocking findings:

- None.

### Pre-existing UX defects (listed again from the 2026-12-12 notes above)

- F1 (chart clipping at 390 px on `results.html`): PRE-EXISTING at `db3e6ac`. The Results chart grid and its children do not shrink to the card width, and the chart clips in the 390 px view. Evidence: `results-390.png`; the chart grid, the two canvas elements, the setup, the data inputs and the styles are identical at base and HEAD. Suggested fix: in a separate track, let the chart grid and its children shrink to the card width. Verify the full chart at 390 px.
- F2 (no active Models link on `/models/<id>.html`): PRE-EXISTING at `db3e6ac`. The Models links and the `setActiveNav` code are identical, and the path condition clears the active class in both revisions. Evidence: `model-hy3-390.png`. Suggested fix: in a separate track, match both Models paths in the active-link path rule of `docs/assets/js/site.js`, and keep the active style and the ARIA state consistent.

follow-up card: stale pipeline tests (preview-gate.test.ts, update.test.ts, update-leak.test.ts) and the two base UX defects

R7 to R10 decided by the PM 2026-12-12 07:55; the owner question is closed.


## 2026-12-12 - site_prose adversarial round 3 notes (3cdcf6b)

- Owner: `orchestrator`.
- Source: `measure/runs/site_prose_20261206/adversarial-3cdcf6b.json`.
- adversarial N1 (round 3 at 3cdcf6b): harness/site-tests/prose-budget.test.ts:700 accepts 11 worse when it expects 1 worse (substring match); the HEAD output is correct; test gap, tech debt.


## 2026-12-12 - review_json_refresh notes

- Owner: `orchestrator`.
- Source: `measure/runs/review_json_refresh_20261212/adversarial-aa6259d.json` and `measure/runs/review_json_refresh_20261212/review-a-aa6259d.json`.
- Source (round 2 and the rebind): `measure/runs/review_json_refresh_20261212/review-a-e1fbd95.json` and `measure/runs/review_json_refresh_20261212/adversarial-e1fbd95.json`.
- adversarial finding (aa6259d): modification time selects the score; an older incomplete score can replace differing published bytes under FR-1; malformed and empty scores refuse before publication.
- Review A F1 (round 1 at `aa6259d`, 2026-12-12): the daily exporter refused a changed tracked `docs/assets/data/review.json`, because `cron-daily.sh` did not pass the path with `--job-output`. Fixed inside the track by amendment A1 (spec FR-4, AC-6; plan tasks 1.3 and 2.4).
- Review A F3 (round 2 at `e1fbd95`, 2026-12-12, late finding): test-strategy 8.1 says that RJ-D4 fails at HEAD with exit 2. At Red the job exited 3, because the ingest stub at `harness/tests/meta/standing-routine.test.ts:1312` has a bash syntax error. The line `mkdir -p "$(dirname ${JSON.stringify(repo)}/$rel)"` leaves an unbalanced quote. Every job run prints `DAILY INGEST FAIL ... ingest.sh: line 6: 'done'` and rewrites no docs path. Thus RJ-D4 failed on the list assertion only, and it never makes `review.json` dirty. The defect dates from `91b70eb` and also empties the dirty-ingest premise of R-DT-5 and R-DT-5b. AC-6 stays covered by RJ-D3 (the job list), RJ-D1 (the real exporter), the probe of the Review A audit, and the adversarial file `harness/tests/meta/review-daily-adversarial.test.ts` (`37f2fd0`). Fix the quoting in a later card. Then confirm that RJ-D4 exits 0 or 3 with a dirty `review.json`.
- adversarial N1 (rebind at `e1fbd95`, 2026-12-12): `export-evidence.py` follows a symlinked `docs/assets/data/review.json`. `check_clean_tree` sees a type change on a listed path and passes, and the read follows the link (E7b: exit 0, file written). A private marker in the outside target did not reach `evidence.json`. `update.sh` refuses a symlinked `review.json`, so the daily update never writes one. The spec has no rule for it.
- adversarial N2 (rebind at `e1fbd95`, 2026-12-12): Git reports the modified source of a copy as its own M entry, so the C-entry source test of `check_clean_tree` cannot be isolated. E6a proves the C entry parses. E6b and E6c prove the destination test.
- adversarial N3 (rebind at `e1fbd95`, 2026-12-12): the exporter stub of R-DT-5b, RJ-D4 and RJ-D5 (`standing-routine.test.ts:1320-1357`) tests only the rename destination. The real exporter tests both paths of an R or C entry (`export-evidence.py:474-481`). E5a, E5b, JR1 and JR3 cover the real rule.

## 2026-12-13 - review_json_refresh round 3 notes

- Owner: `orchestrator`.
- Source (round 3 at `f2d0e18`): `measure/runs/review_json_refresh_20261212/review-a-f2d0e18.json`, `measure/runs/review_json_refresh_20261212/adversarial-f2d0e18.json`, `measure/runs/review_json_refresh_20261212/phase-acceptance-p1-f2d0e18-r2.json`, and `measure/runs/review_json_refresh_20261212/phase-acceptance-p2-f2d0e18.json`.
- adversarial ADV-4 (round 3 at `f2d0e18`, late finding): the plan cited a role gate exit that no log held. The gate outputs of the round-3 runs are now in `measure/runs/review_json_refresh_20261212/role-gates-f2d0e18.log`. The gate exits of the earlier rounds stay unlogged.
- phase-acceptance NB2 (at `f2d0e18`, late finding): the plan cited gate passes of the earlier rounds without a log file. The round-3 gates are logged. The earlier gate exits have no log.
- phase-acceptance NB3 (at `f2d0e18`, late finding): `measure/runs/review_json_refresh_20261212/green-lint-980351c.log` holds no bytes. The lint at `f2d0e18` exits 0. Its log is `measure/runs/review_json_refresh_20261212/green-lint-f2d0e18.log`.
- phase-acceptance T1 (at `f2d0e18`, late finding): R1 and R4 of `harness/model-guide-tests/update-pages.test.ts` use `toContain`. A duplicate `update: committed` line passes. `COMMIT_REL` holds each path once, so the output holds one line.
- phase-acceptance T2 (at `f2d0e18`, late finding): test-strategy section 3 lists a rerun of the R1 fixture as proof of FR-3 and AC-4. Section 1 holds no such Red case. The proof sits in `harness/model-guide-tests/review-refresh-adversarial.test.ts`.
- phase-acceptance T3 (at `f2d0e18`, late finding): R6 reads the exporter source text and does not run the exporter. RJ-D1, RJ-D2 and JR2 run the real exporter.
- adversarial ADV-5 (round 4 at `19fdca1`, late finding): the debt register named only two of the three excluded test files. `harness/model-guide-tests/update-leak.test.ts` was missing. The register now names all three.
- review-a F4 (round 4 at `19fdca1`, late finding): the plan claims that the debt register lists all three excluded test files. The register named only `preview-gate.test.ts` and `update.test.ts`. The register now names `update-leak.test.ts` too. The excluded cases check score leaks, not HTML output.
- phase-acceptance T4 (at `19fdca1`, late finding): the comment of ADV-DT-24 at `harness/tests/meta/standing-routine.test.ts:1801` says "seven listed paths". The job list holds eight paths. The comment predates the track.
- phase-acceptance NB4 (at `19fdca1`, late finding): the plan held no late finding line for F3, F4 and ADV-5. The plan now holds the lines.
- phase-acceptance G2 (at `19fdca1`, late finding): the plan of task 3.2 named only the two acceptances at `f2d0e18`. It named neither `phase-acceptance-p1-19fdca1` nor `phase-acceptance-p2-19fdca1` of run 10700. The plan now names both.

## 2026-12-13 - review_json_refresh closeout notes

- Owner: `orchestrator`.
- Source: `measure/runs/review_json_refresh_20261212/final-acceptance-0f34499.json`, `measure/runs/review_json_refresh_20261212/adversarial-dbec4ab.json` and `measure/runs/review_json_refresh_20261212/phase-acceptance-p3-dbec4ab.json`.
- Earlier notes: F3, T1 to T4, NB2 to NB4, N1 to N3 and ADV-4 are in the sections of 2026-12-12 and 2026-12-13 above.
- adversarial ADV-6 (round 5 at `dbec4ab`, late finding): the plan text of the Phase 3 acceptance pinned a count of late-finding lines (11 at `19fdca1`). Git shows 6 lines then and 12 later. The count came from an uncommitted working copy. Fixed in the closeout commit: the sentence names the late-finding lines of the track and holds no count.
- phase-acceptance G3 (round 5 at `dbec4ab`, late finding): `role-gates-dbec4ab.log` held one gate block when the acceptance ran. Commit `0f34499` records all five passing role gate blocks.
- final-acceptance EV-154 [Nit] harness fixture (`0f34499`): `harness/tests/meta/evidence-file.test.ts:5029` builds a Unix socket path under `TMPDIR`. The test fails when `TMPDIR` is longer than 23 bytes, as with `/tmp/pg-green` on a quota-limited tmpfs. The defect predates the track and is not a track defect. The logic gates need a short `TMPDIR`, such as `/home/daniebo/pg`.
- process note (round 5): a plan commit or a debt-register commit after an audit forces a new audit round, because the debt register is a track path. Keep record commits to `measure/runs/<track>/` until the final acceptance.

## 2026-12-13 - clean_tree_measure notes

- Owner: `orchestrator`.
- Source: `measure/runs/clean_tree_measure_20261213/review-a-d33eb9c.json`.
- Review A F1 [Nit] (round 1 at `d33eb9c`, 2026-12-13): the branch without `--job-output` now reads `git status --porcelain -z` in bytes. The base at `1233b73` read the plain form. The change is required by FR-1: the plain form prints a path with a space as `"measure/odd name.txt"`, so the code cannot see the Measure prefix. One difference stays outside the ignore rule: a malformed porcelain entry now reports `dirty tree: git status failed` instead of the dirty-tree reason. No real git output reaches that line. The reachable reason text and exit code 2 are unchanged.
- Review A F2 [Nit] (round 1 at `d33eb9c`, 2026-12-13): the `??` skip stays in both branches, so an untracked path outside `measure/` is still not refused. A dirty tracked `harness/` file gives exit 2 with the dirty-tree reason. The base at `1233b73` had the same skip in both branches, FR-3 forbids another change, and AC-3 names a tracked file. A reader of FR-2 may expect every dirty path outside `measure/` to fail. The untracked case is unchanged on purpose.
- The daily job refuses a dirty tree outside measure/ only; a Measure board file edited during a run no longer stops the evidence export.

## 2026-12-16 - duel_ratings_20261207 review notes

- Owner: `orchestrator`.
- Source: `measure/runs/duel_ratings_20261207/review-a-cf5ab5b.json`, `measure/runs/duel_ratings_20261207/review-a-duel-cf5ab5b.json` and `measure/runs/duel_ratings_20261207/review-a-e31ffda.json`.
- F3 reviewer b: one bootstrap random stream serves all role types; defer one stream per role type.
- F4 reviewer b: the bootstrap interval widens by an invented 0.001 when low equals high; defer the widening rule.
- F7 reviewer b: the tests do not pin 200 resamples, the date seed, the prior of 4, or the read-only mode; defer those assertions.
- F5 reviewer a (round 1): the free check accepts free values other than Boolean true. The date compare lets a short date like "2026-1" enter the window. Real data holds no such value. Defer the strict checks.
- F8 reviewer b: the code prior is stronger because its pseudo-opponent sits at the entry start value, not at rating 0. Both forms agree at start value 0. The 12-win case at start 2.5 gives 0.893. Live start values run from -2.065 to 0.853. Decided 2026-12-16: keep the implemented form, the prior centred on the entry's own start value. The design note holds the amendment.
- F10 reviewer b: argparse usage is 4 lines; defer the one-line catch.
- F6 reviewer a (round 3): no test pins the timing of the missing database note. Add one case with a read-only evidence folder and a missing database. Assert exit 2 and one stderr line.
- F7 reviewer a (round 3): the F8 line named the wrong cause and read as a full range. Both prior forms peak at the start value and differ in strength: curvature 1.000 against 0.420 at start 2.0. The gap 0.37 to 0.73 holds for a sweep only; other outcomes give 0.003 to 0.193.
- F8 reviewer a (round 3): the F5 line and the F8 line broke the 25-word limit. Both lines now hold sentences of 25 words or less.
- F9 reviewer a (round 3): the Green log says TR-3 fails on key order on the old module. It fails earlier, at duel-ratings-tokens.test.ts:253, on null tokens. The claim in the plan stays true. Correct the log line.
- F10 reviewer a (round 3): the plan input note said the duel file holds revision 17. The live file holds revision 20, with 18 results and 13 counted. The note no longer names a revision.
- P1: evidence_replay.py and evidence_replay2.py use a one-argument lambda for check_clean_tree since f291a55; pre-existing, not of this track.
- Green route: the Green role of this track ran on `deepseek/deepseek-flash#high` (run 11619), the route that ra-quota pick printed. The PM confirmation of the route is open as a note only.
- Closeout 2026-12-16: the track is archived at `measure/archive/duel_ratings_20261207` at the pre-closeout HEAD `70eea45`. Light lane: no final acceptance. The last audit is Review A at `e31ffda` (run 11626, round 3, pass). The pre-move A9 grep finds no fixed path outside `measure/`.
- Next fits: the PR duel publish and the daily `lending-desk-ratings.timer` run `python3 harness/duel_ratings.py publish`. Start no other card for this work.
- Deferred items stay in the 2026-12-16 review notes above: F3, F4, F5, F6, F7, F8, F9, F10, and P1.

## 2026-12-17 - free_ratings_20261217 review notes

- Owner: `orchestrator`.
- Source: `measure/runs/free_ratings_20261217/review-a-0c94fc0.json`.
- Source: `measure/runs/free_ratings_20261217/review-a-duel-0c94fc0.json`.
- Side a ran as run 11737 on `claude-agent/sonnet#xhigh`. Side b ran as run 11738 on `claude-agent/opus#high`. Duel `d-11737` ended in a tie.
- Review A passed at `0c94fc0` with no blocking finding.
- F1 review-a: no test covers a route with free and paid duels. The flag rule is not pinned. Both sides report it.
- F2 review-a: the EV-90 validator has no boolean check on `free`. EV-G6 has no bad copy for `free`. The count 41 would become 43.
- F3 review-a: the docstrings at `harness/duel_ratings.py` lines 14 and 338 still say free duels stay out of the paid entries.
- F4 review-a: the `expectedCost` oracle at `harness/tests/meta/duel-ratings.test.ts:228` still skips free duels. The CARRIED fixture entry has no `free` key.
- F5 review-a: the entry tokens are null. The cost database stops at run id 11703. The duel file holds `side.tokens`, which the module does not read. The defect is pre-existing. Route it to a token card.
- F6 review-a: the plan text named items that the PM commit did not make. The F2 line overstated the delivery. The F3 line said the data commit holds only the data file. The plan text is corrected now.
- The rule amendments of 2026-12-17 are in the Decisions section of the plan.
- Closeout 2026-12-17: the track is archived at `measure/archive/free_ratings_20261217` at the pre-closeout HEAD `897a4ef`. Light lane: no final acceptance. The last audit is Review A at `0c94fc0` (runs 11737 and 11738, duel `d-11737` tie, pass). The pre-move A9 grep finds no fixed path outside `measure/`.
- Deferred items stay in the 2026-12-17 review notes above: F1, F2, F3, F4, F5 and F6.
