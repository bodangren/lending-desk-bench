# Test strategy — review_json_refresh_20261212

This strategy tells Red, Green, Review A, and the orchestrator how the track
is proved. Spec: `spec.md`. Plan: `plan.md`.

The track changes one product file: `harness/model-guide/update.sh`. It
changes no other product file.

Every case runs on a temp repo built by the fixture helpers of the test file.
No case reads the live tree, the network, a model, the private folder, or a
live data file. No case runs `harness/cron-daily.sh`.

## 1. Test files and Red cases

| File | Role | Covers |
|---|---|---|
| `harness/model-guide-tests/update-pages.test.ts` | Red, task 1.1 | FR-1 to FR-4 |
| `harness/model-guide-tests/review-refresh-adversarial.test.ts` | Adversarial, task 2.3 | Section 6 |

Add the cases to the existing `describe` block of `update-pages.test.ts`.
Reuse `updateRepo`, `scoreDoc`, `scoresDirOf`, `SIX_DOCS_FILES`, `git`, and
the approval helper of the file. Read how P1 and P4 build the fixture root and
run `update.sh`. Edit no existing case.

| Case | Fixture | Expectation |
|---|---|---|
| R1 | The temp repo holds a published `docs/assets/data/review.json` and a newer score file with other bytes. | The run copies the score bytes to `docs/assets/data/review.json`. The commit lists `docs/assets/data/review.json`. The output holds one `update: committed docs/assets/data/review.json` line. |
| R2 | The published `review.json` has the same bytes as the newest score file. | `review.json` keeps its bytes. The commit does not list it. |
| R3 | A score file with no route in state `complete`. No published `review.json`. | No `docs/assets/data/review.json` exists after the run. No commit lists it. |
| R4 | A score file with one complete route. No published `review.json`. (D1) | The run publishes the file in the commit set. |
| R5 | Any R1 or R4 run. | No `docs/review.html` and no `docs/real-work.html` exists. No commit lists an HTML file other than `docs/index.html`. |
| R6 | The R1 run, then a read of the path in `export-evidence.py`. | The path `docs/assets/data/review.json` that the exporter source reads is the path the run wrote. The exporter file has no diff against the base commit. |

R3 and R4 may need the temp repo without a published `review.json`. Use a
fixture that removes the file before the run. The Red cases R1, R4, and R6
fail at HEAD because `update.sh` does not copy the file. R2, R3, and R5 pass
at HEAD by design. They guard the Green change. The Red log records which
case failed and which case passed.

## 2. Commands

Run every command through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`. Set
`TMPDIR=/tmp/pg-green` and `set -o pipefail`. Run one test file at a time
with `--maxWorkers=1` and `BENCH_META=1`. Exit code 75 means the load guard
held the run. Stop and retry the same command later.

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run model-guide-tests/update-pages.test.ts --maxWorkers=1"
```

The two logic gates of the repo `AGENTS.md` run once, in the final
acceptance role. The expected result is exit 0 with `new_red` 0.

## 3. The proof of each requirement

| Requirement | Proof |
|---|---|
| FR-1 | R1 and R4 of `update-pages.test.ts`; the restored lines in the Review A task |
| FR-2 | R5, and `git diff 8eec15a -- harness/model-guide/preview.sh harness/cron-daily.sh` empty |
| FR-3 | R2, R3, and the rerun of the R1 fixture (P4 form) |
| FR-4 | R6, and `git diff 8eec15a -- harness/export-evidence.py` empty |
| AC-1 | R1, R2 |
| AC-2 | R3, R4 |
| AC-3 | R5 |
| AC-4 | The rerun case and the three empty diffs |
| AC-5 | The adversarial leak case of section 6 |

## 4. The shell script

`update.sh` is tested through TypeScript cases that spawn `bash` on a copy of
the script in a temp repo, as `update-pages.test.ts` does today. `bash -n`
checks the syntax in `PROJECT_LINT`.

## 5. Contract applicability per role

| Role | Applicable | Reason |
|---|---|---|
| Review A | Yes | The track changes the publication rule of a data file in a product script. |
| Review B (security) | No | The script copies one existing data file to a path it already guards: the symlink refusal list holds `$REVIEW_JSON_OUT`, and the leak check scans exactly the candidate files. The step adds no input, no network, and no new write path. Review A checks that the leak candidate and the symlink list hold the path. The adversarial round covers the symlink and the leak. |
| Review C (API, route, UX) | No | The track changes no UI, no API, and no route. |
| Adversarial | Yes | The step has boundary cases: equal score, older score, malformed JSON, symlinked path, no complete route, leak in the score. |
| UX browser review | No | The track publishes no page and changes no page. |
| Phase acceptance | Yes | Task 3.2 accepts Phase 1 and Phase 2; task 3.3 accepts Phase 3. Each acceptance runs the gate values of section 7. |
| Final acceptance | Yes | The workflow step reads the passing phase-acceptance results and runs the two logic gates and the gate values of section 7 at the final HEAD. |
| Closeout | Yes | Task 4.1 archives the track and updates the registry. |

## 6. The adversarial cases

The adversarial round adds no product file edit. It adds the test file named
in task 2.3 and confirms these cases:

- an equal score changes nothing and makes no commit;
- an older score file in the folder does not override the newest file
  (`newest_score_file` picks by modification time);
- a malformed JSON score with no published `review.json` is not published and
  does not crash the run with a partial write; with a published
  `review.json`, the run keeps the existing behavior of `guide.ts` and
  leaves `docs/` byte-identical on a refusal;
- a symlinked `docs/assets/data/review.json` refuses with
  `update: refused path <path>` and leaves `docs/` byte-identical;
- a score with no complete route and no published file is not published;
- a score file that carries a leak (`new_lines` key or a private-path
  string) refuses with one `update: leak <path>` line, exit 2, no commit, and
  `docs/` byte-identical;
- with `--no-commit`, the run prints `update: written docs/assets/data/review.json`
  and makes no commit.

## 7. Project gate values

Facts at base commit `8eec15a` (run 2026-12-12 through `heavy-run.sh`):

| File | Result at HEAD |
|---|---|
| `model-guide-tests/update-pages.test.ts` | 7 of 7 pass |
| `model-guide-tests/update-exec.test.ts` | 6 of 6 pass |
| `model-guide-tests/update-approval.test.ts` | 6 of 6 pass |
| `model-guide-tests/preview-gate.test.ts` | 122 of 122 fail: `production file is missing: harness/model-guide/pages/real-work.html` (the template that `48e0e57` deleted) |
| `model-guide-tests/update.test.ts` | 2 of 11 fail (U2, U4): they expect the two removed pages in the commit set |
| `model-guide-tests/update-leak.test.ts` | 3 of 6 fail (L1, L2, F4a): the same stale expectation of a removed page |

The failing files fail at HEAD for one stale reason: they still expect the
pages that `48e0e57` deleted. The `site_prose` track left them. They are
known debt and out of scope. The gate values exclude them. The track does
not fix them. The final acceptance records them as a nonblocking item for
`measure/tech-debt.md`.

```
PROJECT_LINT = cd harness && bash -n model-guide/update.sh && bash -n model-guide/preview.sh && bash -n cron-daily.sh
PROJECT_CHECKS = three runs, one test file at a time, each through TMPDIR=/tmp/pg-green heavy-run of 'cd harness && BENCH_META=1 npx vitest run <file> --maxWorkers=1' with <file> = model-guide-tests/update-pages.test.ts, then model-guide-tests/update-exec.test.ts, then model-guide-tests/update-approval.test.ts
PROJECT_TESTS = TMPDIR=/tmp/pg-green heavy-run of 'cd harness && BENCH_META=1 npx vitest run model-guide-tests/update-pages.test.ts --maxWorkers=1'
```

The orchestrator passes them to the final-acceptance role gate.

Gate headings. The final acceptance runs with the phase heading
`Phase 4: Final acceptance and closeout`. The phase acceptances run with the
headings `Phase 1: Red` and `Phase 2: Green` (the two results of task 3.2)
and `Phase 3: Review and acceptance` (the result of task 3.3). The plan has
no `## Phase 4` heading: the closing section is `## Closeout: Final
acceptance and archive`. The refusal `track still has 1 non-deferred
incomplete tasks` cannot occur: task 4.1 is `[b]` with `deferred:closeout`.
