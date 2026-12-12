# Specification — review_json_refresh_20261212

Restore the review.json refresh in the model-guide update. Plan: `plan.md`.
Test strategy: `test-strategy.md`.

Origin: finding F5 of the final acceptance of `site_prose_20261206`. The
orchestrator deferred it to this track under the PM instruction of
2026-12-12 13:30.

## Problem (facts, verified at base commit `8eec15a`)

Commit `48e0e57` removed the Review page and the Real work page. The commit
also removed the step of `harness/model-guide/update.sh` that published a
newer review score. The spec of `site_prose` approved the removal of the
Review page only.

- `update.sh` still finds the newest score file with `newest_score_file` and
  passes it to `guide.ts` with `--scores`. It no longer compares the file
  with the published `docs/assets/data/review.json`. It no longer copies the
  file. The file is not in the commit set `COMMIT_REL`.
- `harness/export-evidence.py` (line 2471) reads
  `docs/assets/data/review.json`.
- `harness/cron-daily.sh` publishes `docs/assets/data/review.json` (lines 104
  and 115). It does not pass the path to the exporter with `--job-output`
  (lines 1332 to 1338). Amendment A1 below changes this.
- Today nothing is wrong: no score is newer than the published file. After a
  future new score, the published review rows stay stale.

Before `48e0e57`, `preview.sh` copied the score file to `review.json` in the
preview folder, and `update.sh` copied that file to the candidate set. The
preview copy was a byte copy of the score file (`cp "$SCORES"`). The restored
step copies the score file directly. No `preview.sh` change is needed.

## Requirements

### FR-1 — The refresh in update.sh

`update.sh` detects a newer review score file and publishes it:

- The newest score file is the file that `newest_score_file` returns.
- When `docs/assets/data/review.json` exists and the score file differs from
  it (`cmp -s`), the script copies the score file to the candidate set as
  `docs/assets/data/review.json`.
- When `docs/assets/data/review.json` does not exist and the score file holds
  one route with `state` equal to `complete` (helper `score_has_complete_route`,
  as before `48e0e57`), the script copies the score file to the candidate set
  in the same way. Decision D1 below.
- The copied path is in the commit set `COMMIT_REL`. The leak check scans it
  with the other candidate files. The symlink refusal list keeps
  `$REVIEW_JSON_OUT`.
- The script restores only these JSON parts of `48e0e57`: `PUBLISH_REVIEW`,
  `PUBLISH_SCORE`, the helper `score_has_complete_route`, the `cmp` rule, and
  the copy of the JSON. It updates the header comment of the script for the
  restored step.

Decision D1 (author, 2026-12-12): before `48e0e57`, a first publication with
no published file put the rendered score in the leak-scan candidates and
published only the Review page. The page is gone. The score file now goes in
the commit set in this case too, or no publication would ever happen. The
orchestrator or the PM can reverse this decision.

### FR-2 — No page returns

`docs/review.html`, `docs/real-work.html`, and their templates stay deleted.
`preview.sh` and `cron-daily.sh` build and commit no page. The track does not
edit `preview.sh`. The only edit of `cron-daily.sh` is the one path of FR-4.

### FR-3 — A run with no newer score changes nothing

A refresh run with no score file, with a score file equal to the published
file, or with no complete route and no published file, changes no file under
`docs/`, makes no commit, and prints `update: no change` as today.

### FR-4 — The evidence exporter reads the refreshed file

`harness/export-evidence.py` reads the refreshed `docs/assets/data/review.json`
with no change to the exporter. A Red case proves that the path the exporter
reads is the path the update writes.

`export-evidence.py` stays untouched. `cron-daily.sh` changes by exactly one
path: the case list that feeds `--job-output` (line 1334) gains
`docs/assets/data/review.json`. No other line of `cron-daily.sh` changes.
Without the path, the exporter refuses a changed tracked `review.json` with
`dirty tree` and exit 2 (amendment A1).

## Acceptance criteria

- **AC-1:** A newer score that differs from the published `review.json` is
  copied to `docs/assets/data/review.json` and is listed in the commit and in
  the `update: committed` lines. An equal score changes nothing.
- **AC-2:** A score with no complete route and no published `review.json` is
  not published. A score with a complete route and no published file is
  published (D1).
- **AC-3:** No HTML file is created or committed by the update. The two
  deleted pages and their templates stay absent.
- **AC-4:** A rerun after a refresh exits 0, prints `update: no change`, and
  makes no commit. `export-evidence.py` and `preview.sh` have no diff against
  the base commit. The diff of `cron-daily.sh` against the base commit is
  exactly the one path of FR-4 (AC-6).
- **AC-5:** The leak check scans the refreshed file. A score file that
  carries a leak refuses with one `update: leak <path>` line and leaves
  `docs/` byte-identical.

- **AC-6:** The job passes `docs/assets/data/review.json` to the exporter
  with `--job-output`, so the job passes eight paths. A daily exporter run
  with a changed tracked `docs/assets/data/review.json` passes the
  clean-tree check. A changed tracked file outside the list still fails the
  check with `dirty tree` and exit 2.

## Amendments

- **A1 (2026-12-12):** FR-4 first said that `cron-daily.sh` and
  `export-evidence.py` stay untouched. Review A, round 1 at `aa6259d`, found
  finding F1: `check_clean_tree` of `harness/export-evidence.py` (line 436)
  exits 2 on a changed tracked `docs/assets/data/review.json`, because the
  `--job-output` case list of `cron-daily.sh` (lines 1332 to 1338) does not
  name the path. After the refresh, the daily publication would refuse. The
  orchestrator decided option A: extend the daily contract inside this card
  by the one path of FR-4. `export-evidence.py` stays unchanged. The
  artifacts of round 1 are `measure/runs/review_json_refresh_20261212/review-a-aa6259d.{json,log}`.

## Out of scope

- Every other part of `update.sh`, `preview.sh`, `cron-daily.sh` (except the
  one path of FR-4), and `export-evidence.py`.
- The Review page and the Real work page.
- The published `docs/assets/data/review.json` of today. The track does not
  refresh the live file.
- The failing cases of `preview-gate.test.ts`, `update.test.ts`, and
  `update-leak.test.ts` at the base commit. Section 7 of `test-strategy.md`
  gives the reason and the exclusion.
- Every other file.
