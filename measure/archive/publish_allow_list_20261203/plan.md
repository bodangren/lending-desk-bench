# Daily publish allow-list for bugfix data and model pages

Purpose: the daily publish allow-list (`PUBLISH_ALLOW` in `harness/cron-daily.sh`) omits `docs/assets/data/bugfix.json` and the model pages `docs/models/<id>.html`. The daily job already builds both (`cron-daily.sh` runs `export-site-data.py` and `generate-model-pages.py`). A new board model then has a live 404 model page and stale bugfix data until a hand commit. The fix adds both paths to the allow-list and to the `INGEST_ALLOW` handling, with a test. Source: `tech-debt.md` entry 2026-12-02 go_cost_selfcheck. No Go spend and no bench model runs. Proof is a dry publish with no push.

## Phase 1

- [x] 1.1 Red: tests that a new board model gets its model page and the bugfix data in the publish set, and that other paths stay outside the allow-list. f2a177d
  - Result: the new cases in `harness/schedule-tests/publish-allow-list.test.ts` fail for the expected reasons and the guard cases pass. Log: `measure/runs/publish_allow_list_20261203/mid-red-f2a177d.log`. Command: `cd harness && TMPDIR=/home/daniebo/Desktop/lending-desk-bench/.tmp/publish-red BENCH_META=1 npx vitest run schedule-tests/publish-allow-list.test.ts --maxWorkers=1`.
- [x] 1.2 Green: the allow-list and the publish path set in `cron-daily.sh`, a dry publish with no push, and the full meta suite. eea8922
  - Result: `PUBLISH_ALLOW` gains `docs/assets/data/bugfix.json`. The new function `publication_model_page` accepts `docs/models/<id>.html` for one safe segment. The new function `publication_path_set` builds the publish set, and the main flow uses it. Red file: 10 of 10 pass. Log: `measure/runs/publish_allow_list_20261203/green-part1.log`.
  - Result: dry publish with no push: the allow check returned ALLOWED for a 30-path set (`bugfix.json` and 27 model pages). Log: `measure/runs/publish_allow_list_20261203/dry-publish.log`. The job itself did not run.
  - Result: `npm run test:meta:logic` and `BENCH_TRACK=change npm run test:meta:logic` both pass (44 files, 528 tests each). Logs: `green-part2.log`, `green-part3.log` in the same folder.
  - Known failure, not caused by this track: `daily-schedule.test.ts` case 6.4.2 fails at the phase base `0182def` too. The expected scrub line in the test lacks `-u REPS_DOCS_AND_OPS`. `harness/batch.sh` already holds it, so the test is stale and `batch.sh` is right. With a short `TMPDIR` this is the only failure (`green-part1b.log`, `green-r2-part1b.log`). The first run with the long `TMPDIR` also failed case 12.6 on a socket path that was too long (`green-part1b-longtmp.log`).

## Phase 2

- [x] 2.1 Review A: one review pass on the Green HEAD, with one fix round at most. b35c1e6
  - Fix round 1: Review A F1-F3 (review-a-6347b21.json); Red 9a9e468.
  - Green fix round 1: 5857633; F1 and F2 fixed; F3 corrected; dry-publish-r2.log; logs green-r2-part1..3.log.
  - Result: Review A fail on 6347b21 (F1-F3), fix round 1, Review A pass on b35c1e6 (review-a-6347b21.json, review-a-b35c1e6.json). Dry publish without push: dry-publish-r2.log.
- [x] 2.2 Close the 2026-12-02 tech-debt line with the commits, archive the card, and push main. eea8922 5857633
  - Result: tech-debt.md line closed; case 6.4.2 recorded; card archived 2026-12-03.
