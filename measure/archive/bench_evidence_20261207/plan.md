# Implementation plan — bench_evidence_20261207

Publish the bench evidence file and rewrite the standing routine. Spec:
`spec.md`. Base commit: `9f4ff1f17ee3bfd2120cb0977b88aedae6697492`.

The routed list is the key `allowedRoutes` of
`~/.config/ra-quota/routes.json` (read-only). The request file is
`~/Desktop/advantage-pr/measure/reports/bench-requests.json` (read-only;
absent until advantage-pr publishes it, so v1 ships `"requests": []`).

Order with the open tracks: part A v1 reads scores as of its export; a later
`go_catalog_20261203` Phase 5 regrade becomes regraded-state input to a
later revision, never to v1. Part B Green rebases on latest `main` before
touching the shared files (`harness/cron-daily.sh`,
`harness/export-site-data.py`), and keeps each shared-file change in its own
commit.

Due dates: part A 2026-12-09, part B 2026-12-11, part C 2026-12-20 (two
routine publication days after the Go reset of 2026-12-18).

## Marker use

- `[ ]` marks a task that is open and not started.
- `[~]` marks the task that is open now.
- `[b]` marks a task that waits. It carries `deferred:<owner>` on its line.
- `[x]` marks a task that is done. Its line carries a commit SHA.

- Later-role tasks (reviews, adversarial testing, phase acceptance,
  publication, report) live in the "b" phases, so that the phase under
  review holds no open task.

## Commit messages

- `measure(bench_evidence):` for the plan edits and the registry edits.
- `test(bench_evidence):` for the Red test commits.
- `docs(bench_evidence):` for the export, publication, doc, and routine changes.
- `fix(bench_evidence):` for the review fixes.

## Test commands

Run every test command through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`. Set
`TMPDIR=/tmp/pg-green` and `set -o pipefail` for each command.

Run one test file at a time. Exit code 75 means the load guard held the run.
Stop and retry the same command later.

Inner-loop command form:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run tests/meta/evidence-file.test.ts --maxWorkers=1"
```

Gate commands:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && npm run test:meta:logic"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_TRACK=change npm run test:meta:logic"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run schedule-tests --maxWorkers=1"
```

The third gate runs `harness/schedule-tests/*`, which pins
`harness/cron-daily.sh` that Green changes in part B. No gate may pass while
a schedule test fails.

## Phase 1: Evidence file version 1 (Part A, due 2026-12-09) [checkpoint: 9255df7]

The Red role writes the tests. It changes no file outside `harness/`
test folders, fixtures, and `measure/`.

- [x] 1.1 `b0c0aaa` Red: Add `harness/tests/meta/evidence-file.test.ts` with
  fixtures under `harness/tests/meta/fixtures/evidence/`. The test checks
  the FR-1 top-level keys, the `bench-evidence/1` schema, whole-number
  revision starting at 1, ISO `published_at` from the exporter clock
  override, `bench_commit` as export-time HEAD, and one suite entry per
  suite in the suite list with `id`, `revision`, and `hash`. The test fails
  on the current tree because the file does not exist. Owner role: mid-red. Evidence: b0c0aaae8c22b11d1b063838d0e2656b4ed22398 (test file and fixtures).
- [x] 1.2 `b0c0aaa` Red: Add the row-identity and count-rule cases to the same file.
  One row is one model, one effort, one role type, one area. Keys derive
  from route strings per FR-2 (strip note, `[1m]`, `#variant`, provider;
  lower case). Equal keys with different canonical ids never merge; two
  providers with null ids still give two rows because their routes differ
  (F2). `unrecorded` covers every area and suite (F2). A batch row counts
  only with `ranked`, `trust.rankable`, and `repeats.n >= 1`; a review row
  counts only with per-run `blocker_recall` and `false_claims`; a
  real-work row counts only at or above `MIN_COUNT` (5) with a non-null
  rate. `evidence_date` is a run or task date, never the export time. The
  suite-to-role-type table holds, and a test-writing score never publishes
  as `build`, with one case per source row of the FR-2 count table
  (`benchmark.json`, `tracks.json`, `review.json`, `real-work.json`).
  One case pins that a route with no `#variant` takes effort
  `"unrecorded"` and never a provider default. Owner role: mid-red. Evidence: b0c0aaae8c22b11d1b063838d0e2656b4ed22398 (row identity and count-rule cases).
- [x] 1.3 `b0c0aaa` Red: Add the batch-row cases. Runs carry `run_id`, `date`,
  `score`, `state`, and four-class `tokens`. States are `counted`,
  `regraded`, `withdrawn`. A regrade keeps `run_id` with the
  `sources.regrade` marker. An old-revision run (below `FIXTURE_REVISION`)
  is `withdrawn`, never deleted (F3); withdrawn runs leave `n`, `worst`,
  and `median`. Review rows carry per-run `blocker_recall` and
  `false_claims`, or they do not count (F1). A malformed source row (a
  missing required field of FR-2) yields `counted: false` with a named
  reason, never a carried stale score (F1). Uncomputable is `null`, never
  0. The exporter runs against fixture dirs only, with a pinned `--clock`
  and `--bench-commit`. Owner role: mid-red. Evidence: b0c0aaae8c22b11d1b063838d0e2656b4ed22398 (batch-row cases).
- [x] 1.4 `b0c0aaa` Red: Add the real-work, coverage, request, and read-failure cases.
  The exporter reads the committed `real-work.json` analysis output as its
  `real_work` source (no second analysis); one merged model row becomes one
  row with effort `"unrecorded"` that lists all its routes and carries the
  merged aggregates once, never copied into several rows; the Red case
  checks the sum of `tasks` over rows equals the file's `tasks`.
  Real-work `tokens` is null with the stated reason (no four-class
  producer-round split, never an approximation and never 0); `gate_runs`
  may be fractional with halves for shared runs. The run_check filter
  cases build their fixture databases in temp dirs and never read the
  real database: (a) database absent -> no `real_work_filter` key, rows
  as before; (b) database present with a `checked` / `left_pick = 0`
  run, a `left_pick = 1` run, and a run whose state is not `checked` ->
  only the first is summed and the key equals
  `"cost-order/run_check/1"`, with the fixture directory passed through
  `--outcomes-input` / `BENCH_EVIDENCE_OUTCOMES`; (c) database present but missing the
  table or a column -> exit 2, nothing published; (d) the filter never
  reads for writing (opened with `mode=ro`; a test with a read-only
  file). Real-work rows exist only for `build`,
  `tests`, `record`, and `acceptance`, with checker rows separate (F4);
  `strategy` takes no row. Coverage holds one row or more, or one
  `counted: false` row with `"no evidence"` in the FR-2 shape
  (`"unrecorded"`, `batch`, null suite, null date, empty routes), for each
  routed model and role type, read from a fixture routes copy. Requests
  are `[]` until the request file exists; then each request gets `scored`,
  `scheduled`, or `skipped` with a `requested_at` reference, a counted-row
  match, and the FR-6 date and reason sources (F13); the count of answers
  equals the count of requests, matched by `id`, and one Red case pins a
  `skipped` answer (a routed non-Go model: "no batch path for this
  provider"). The renamed-envelope and empty-list cases hold: a missing
  envelope key publishes nothing; an empty routed list yields `"no
  evidence"` rows (F7). A failed source or request read (missing file, bad
  JSON, missing envelope key) publishes nothing; a missing catalog file is
  allowed and yields null (or stored) identity, with a catalog fixture at
  `harness/tests/meta/fixtures/evidence/catalog.json`. Owner role: mid-red. Evidence: b0c0aaae8c22b11d1b063838d0e2656b4ed22398 (real-work, coverage, request and read-failure cases).
- [x] 1.5 `b0c0aaa` Red: Run the gate test file (stays [~] until Green starts) through `heavy-run.sh`, one file at
  a time. Save the logs at `measure/runs/bench_evidence_20261207/`. Record
  the exit code and the failing case names in this task. Owner role:
  mid-red. Evidence: b0c0aaae8c22b11d1b063838d0e2656b4ed22398. Red exit code: 1. Failing families: EV-1 to EV-11, EV-20 to EV-26, EV-30 to EV-35, EV-40 to EV-44 (EV-43a to EV-43g), EV-50 to EV-53, EV-60 to EV-66, EV-70, EV-80, EV-81, EV-82, EV-90. Log: measure/runs/bench_evidence_20261207/red-evidence-file.log. Green rerun at 24b9786: 51 failed | 7 passed (guards EV-G1 to EV-G7 pass), log measure/runs/bench_evidence_20261207/green-red-rerun.json.
- [x] 1.6 `2c4237c` Green: Write `harness/export-evidence.py` (Python 3 standard
  library only) with the FR-12 interface (flags, env seams, `--clock`,
  `--bench-commit`, exit codes 0/1/2/3). It reads
  `docs/assets/data/benchmark.json`, `docs/assets/data/tracks.json`,
  `docs/assets/data/review.json`, the committed
  `docs/assets/data/real-work.json` analysis output,
  `harness/model-guide/routes.json` with the optional catalog file (a
  missing file is allowed; fixture
  `harness/tests/meta/fixtures/evidence/catalog.json` in tests), the
  request file when present, and the previous evidence file. It reads
  the run_check database through the `BENCH_EVIDENCE_RUN_CHECK` seam
  when present (fixture copies only in tests; the database is absent in
  v1, so the key stays absent).
  With no run_check database it reads no outcome export and no `ra-outcomes-*.json` file in the repository (the `real_work` rows come from the committed `real-work.json`); with the database present it reads the outcome export input FR-4 names (fixture copies only in tests, never a live file) through `--outcomes-input` / `BENCH_EVIDENCE_OUTCOMES`; it makes no network call in either case. It writes to
  a temp name and renames (FR-1). Part A runs no model and makes no network
  call. Owner role: jr-green. Mid Red retry 3b4deb5 fixed EV-24 (no
  alpha-1 docs-and-ops row; docs-and-ops rows are gamma-3 build).
  Evidence: 2c4237cf7b76011727d56bedb20053fa2ff4374d (exporter,
  PUBLISH_ALLOW entry, revision-1 evidence file in one commit).
- [x] 1.7 `2c4237c` Green: Add `docs/assets/data/evidence.json` to `PUBLISH_ALLOW`
  in `harness/cron-daily.sh`, and run the leak check
  (`harness/model-guide/leak-check.ts`) over the candidate before
  publication. Generate `docs/assets/data/evidence.json` revision 1 on
  local `main` with `ratings: []` and `"requests": []` (no
  `real_work_filter` key). Commit the exporter with its output in ONE
  commit on local `main`, NOT pushed. The push of `main` is task 1.7p
  in Phase 1b. Owner role: jr-green. Evidence:
  2c4237cf7b76011727d56bedb20053fa2ff4374d. Export ran in a clean
  worktree of 3b4deb5 with --bench-commit
  3b4deb575a0e0a28e4a363e2b3cdd43b10529ebc (recorded value; the shared
  checkout held another session's uncommitted edit, so the run used
  strategy rule T2). Leak check over the candidate exited 0. Blob
  check on the commit (requests [], ratings [], revision 1, 8 keys, no
  filter) exited 0.
- [x] 1.8 `2c4237c` Green: Confirm the committed Red tests at the Green HEAD. Green
  edits no test file. If a committed Red test contradicts the spec, Green
  stops and returns a blocked result whose handoff asks for a Mid Red retry.
  Owner role: jr-green. Evidence: diff 3b4deb5..2c4237c on
  harness/tests/ is empty; 2c4237cf7b76011727d56bedb20053fa2ff4374d.
- [x] 1.9 `2c4237c` Green: Run the gates. Run the three gate commands from the Test
  commands section through `heavy-run.sh`. Save the logs at
  `measure/runs/bench_evidence_20261207/`. Record the exit codes and the
  summary lines in this task. Owner role: jr-green. Evidence:
  2c4237cf7b76011727d56bedb20053fa2ff4374d. Green command exit 0
  (log green-6.console, report green-6.json). Phase 1 lint form exit 0
  (log lint-2.console; watch-catalog.py half skipped per the strategy,
  recorded here). Blob check exit 0. The aggregate gates G-META-1,
  G-META-2 and the schedule compare belong to phase acceptance per the
  strategy section 3.4 (they run after Green against the Green HEAD).

## Phase 1a: Evidence file revision 2 (card amendment, 2026-12-07) [checkpoint: 125aa4d]

Revision 2 adds the run date and the run effort of FR-13. It publishes
before the reviews of Phase 1b.

- [x] 1.16 `a2fb7df` Red: Extend `harness/tests/meta/evidence-file.test.ts` with
  the FR-13 cases and fixture `runs/` copies. The cases cover a dated
  run and a run with no session export. They cover a regraded run and
  a withdrawn run. They cover a named effort on all runs and on some
  runs only. Two different efforts give `"mixed run effort"`. The
  cases pin that `"default"` and `null` never become an effort. They
  pin that a route-suffix effort stays and that the revision is 2.
  They pin that no network call runs. The cases fail on the current
  tree. Owner role: mid-red. Evidence:
  a2fb7dfab7ce6dbc33cab77ef0915a14ad2714a8 (test file and fixtures).
  The cases are EV-100 to EV-111. The fixture folder is
  `harness/tests/meta/fixtures/evidence/runs/`. The root ignore rule
  `runs/` covers that folder. The commit adds it by an explicit
  force-add path. The scratch builder copies the fixture runs and
  `revisions.ts` into each scratch repo. The seam count label is now
  13. The fixture JSON count label is now 58.
- [x] 1.17 `a2fb7df` Red: Run the gate test file (stays `[~]` until
  Green starts) through `heavy-run.sh`, one file at a time. Save the logs under
  `measure/runs/bench_evidence_20261207/`. Record the exit code and
  the failing case names in this task. Owner role: mid-red. Evidence:
  a2fb7dfab7ce6dbc33cab77ef0915a14ad2714a8. Red exit code: 1. The
  summary is 12 failed, 58 passed, 70 total. The failing cases are
  EV-100 to EV-111. Each case fails on a date or effort value. The
  exporter returns the source decoy date or effort. No case fails on
  a fixture fault or a syntax fault. Log:
  measure/runs/bench_evidence_20261207/red-p1a-evidence-file.log.
  Green rerun at b90dfa1: 70 passed | 0 failed (guards EV-G1 to EV-G7
  pass), log
  measure/runs/bench_evidence_20261207/green-p1a-evidence-file.log.
- [x] 1.18 `b90dfa1` Green: Implement FR-13 in `harness/export-evidence.py`.
  Regenerate `docs/assets/data/evidence.json` as revision 2 from a
  clean detached worktree of the Green base. Use an explicit
  `--bench-commit` as task 1.7 did. Run the leak check
  (`harness/model-guide/leak-check.ts`) over the candidate. Commit
  the exporter and the revision-2 file in one commit on local `main`.
  Do not push. Owner role: jr-green. Evidence:
  b90dfa1 (exporter plus revision-2 evidence file in one commit).
  Export ran in a clean detached worktree of 21d317a with
  --bench-commit 21d317afe2e0ef4889b5cdaa14320b049710b625 (recorded
  value) and --runs-dir pointing at the real runs folder. Leak check
  over the staged candidate exited 0. The live run_check database
  exists, so revision 2 carries "real_work_filter":
  "cost-order/run_check/1"; the live outcome rows carry no integer
  run_id (362 excluded, noted on stdout) and the real-work rows are
  unchanged from revision 1. FR-13 f counts from the committed file:
  4 rows with a real effort (all route-suffix high on review rows, no
  run-named effort live), 219 rows with effort "unrecorded", 50 batch
  rows with a non-null evidence_date and 138 batch rows with null.
- [x] 1.19 `b90dfa1` Green: Run the gate commands from the Test commands
  section through `heavy-run.sh`. Record the exit codes in this task.
  Record the three counts of FR-13 f from the committed file. Save
  the logs under `measure/runs/bench_evidence_20261207/`. Owner role:
  jr-green. Evidence: the targeted gate file exits 0 (70 passed, log
  green-p1a-evidence-file.log). `npm run test:meta:logic` exits 1
  with 1282 passed and 1 failed (log green-p1a-meta-logic.log); the
  one failure is the known unrelated go_catalog RA-24 case
  ("keeps the preflight running when the served-file seam is absent",
  ISO week rollover, this track does not own it and fixes nothing).
  `BENCH_TRACK=change npm run test:meta:logic` exits 1 with the same
  single known failure (log
  green-p1a-meta-logic-track-change.log). `BENCH_META=1 npx vitest run
  schedule-tests` exits 1 with 286 passed and 19 failed (log
  green-p1a-schedule.log); the 19 failures are exactly the 19 known
  schedule reds at base (H5 to H7, L1 to L5, N1, N3, N4, N5, N7, N9,
  N14, 6.4.2, 6.4.11, 6.4.14, the FR-7 host-isolation case), none
  from this track. Phase 1 lint form exits 0. FR-13 f counts: 4 real
  effort, 219 unrecorded, 50 dated batch rows and 138 null.

## Phase 1c: Evidence file revision 3 (card amendment, 2026-12-07 22:30) [checkpoint: 6b28d91]

Revision 3 adds the FR-14 effort rules. It publishes before the reviews
of Phase 1b.

- [x] 1.20 `b0fc0a9` Red: Update EV-100 to EV-111 where they pin the old FR-13 rule
  (EV-105 named plus default, EV-107 silent runs, EV-108 suffix against
  record, EV-109 revision). Update effort assertions elsewhere in the
  same file that FR-14 changes (real-work rows and silent batch runs).
  Add FR-14 cases with fixtures: real-work uniform route effort, default
  for no-variant routes, real-work routes of mixed effort with aggregates
  once and never copied, real-work variant outside the value set, a batch
  run with a default record, a batch run with no launch record (row takes
  the suffix else `unrecorded`), default runs plus missing-record runs
  (row takes `default`), a named run plus a default run (`mixed run
  effort`), suffix against record (record wins), revision 3 over a
  previous revision 2 file, and no network call. Owner role: mid-red.
  Evidence: b0fc0a9c9a67a93c4675ee40160daeb76c2100b1 (test file and
  fixtures). EV-101 stays `medium`. EV-105 is `mixed run effort`. EV-107
  and EV-108 give `default`. EV-109 gives revision 3. New cases are
  EV-112 to EV-118. The fixture `previous-rev2.json` holds revision 2.
  Runs `fr14-noident-r1` and `fr14-novar-r1` hold the no-effort records.
  The JSON fixture count label is now 62.
- [x] 1.21 `b0fc0a9` Red: Run the gate test file (stays `[~]` until Green starts)
  through `heavy-run.sh`, one file at a time. Save the logs under
  `measure/runs/bench_evidence_20261207/`. Record the exit code and the
  failing case names in this task. Owner role: mid-red. Evidence:
  b0fc0a9c9a67a93c4675ee40160daeb76c2100b1. Red exit code: 1. The
  summary is 20 failed, 57 passed, 77 total. The failing cases are
  EV-23, EV-40, EV-42, EV-43b, EV-44, EV-63, EV-64, EV-100, EV-102,
  EV-103, EV-105, EV-107, EV-108, EV-109, EV-113, EV-114, EV-115,
  EV-116, EV-117 and EV-118. Each case fails on an effort value, a
  counted value, or a request state. No case fails on a fixture fault
  or a syntax fault. Log:
  measure/runs/bench_evidence_20261207/red-p1c-evidence-file.log.
- [x] 1.22 `5a48090` Green: Implement FR-14 in `harness/export-evidence.py`.
  Publish revision 3 from a clean detached worktree of the Green base
  with an explicit `--bench-commit` and `--runs-dir` at the real runs
  folder. Run the leak check (`harness/model-guide/leak-check.ts`) over
  the candidate. Commit the exporter and the revision-3 file in one
  commit on local `main`. Do not push. Owner role: jr-green. Evidence:
  5a48090 (exporter plus revision-3 evidence file in one commit).
  Export ran in a clean detached worktree of 985aa9c with
  --bench-commit 985aa9cd013bcba984a4e22372f0b5ce5e19760b (recorded
  value) and --runs-dir at the real runs folder. The worktree carried
  a throwaway exporter commit. Leak check over the staged candidate
  exited 0 (worktree and main). Targeted gate file exits 0 (77 passed).
  The live run_check database exists, so revision 3 carries
  "real_work_filter": "cost-order/run_check/1". The live outcome rows
  carry no integer run_id (362 excluded, noted on stdout). The 35
  real-work rows are carried unchanged from revision 2. FR-14 counts
  from the committed file: 4 rows with a variant effort (all high on
  review rows), 49 rows with "default", 219 rows "unrecorded", 134
  rows with a non-null evidence_date (99 batch), 0 real-work rows
  counted:false with "routes of mixed effort".
- [x] 1.23 `5a48090` Green: Run the gate commands from the Test commands section
  through `heavy-run.sh`. Save the logs under
  `measure/runs/bench_evidence_20261207/`. Record the exit codes in this
  task. Record the four FR-14 acceptance counts and the
  suffix-against-record flag count from the committed file. Owner role:
  jr-green. Evidence: targeted gate file exits 0 (77 passed, log
  green-p1c-evidence-file.log). `npm run test:meta:logic` exits 1 with
  1289 passed and 1 failed (log green-p1c-meta-logic.log); the one
  failure is the known unrelated go_catalog RA-24 case (served-file
  seam absent, ISO week rollover; this track owns nothing).
  `BENCH_TRACK=change npm run test:meta:logic` exits 1 with the same
  single known failure (log
  green-p1c-meta-logic-track-change.log). `BENCH_META=1 npx vitest run
  schedule-tests` exits 1 with 286 passed and 19 failed (log
  green-p1c-schedule.log); the 19 failures are exactly the 19 known
  schedule reds at base, none from this track. Phase 1 lint form exits
  0. FR-14 counts: 4 variant effort, 49 default, 219 unrecorded, 134
  dated rows (99 batch), 0 real-work mixed-effort counted:false.

## Phase 1d: Evidence file revision 4 (card amendment, 2026-12-07 23:45) [checkpoint: fa33723]

Revision 4 adds the FR-15 rules. It publishes before the reviews
of Phase 1b.

- [x] 1.24 `3d103b9` Red: Extend `harness/tests/meta/evidence-file.test.ts` with
  the FR-15 cases and fixture outcome and run-check databases. The
  cases cover: a previous row with a changed effort takes no copy
  (no stale twin); withdrawn marks carry by `run_id` across an effort
  change; a vanished source entry takes no row; an all-withdrawn suite
  entry rebuilds as `counted: false`; real-work rows rebuild from the
  fixture outcomes database with no carry-over; route cleaning takes
  the first token and derives key and effort per FR-15; excluded
  shapes (`unknown`, `x/y`, no-slash tokens) count in the stderr tally
  only; the left-pick rule keeps runs with no `run_check` row and
  excludes `left_pick = 1` and differing `ran_on` runs; a group needs
  10 decided runs; an outside-set effort takes `counted: false` with
  reason `variant outside effort set`; build and acceptance rows keep
  the FR-14 merged shape; `vision-review` takes no row; no
  `plan`, `directory`, `session_id`, `task_tag`, `notes` or `ended_at`
  text reaches the file; revision 4 over a previous revision 3 file.
  Tests use fixture databases only, never the live files. Owner role:
  mid-red.
  Evidence: 3d103b9e05a8ee41a27c9fc41d970bc83b31223a (test file and
  fixtures). New cases are EV-120 to EV-132. EV-120 pins no copied
  previous row. EV-121 and EV-122 pin withdrawn marks by `run_id`
  across an effort change. EV-123 pins the new-row fields. EV-124
  pins ten decided runs. EV-125 pins route cleaning and the stderr
  tally. EV-126 pins the narrow left-pick rule. EV-127 pins the
  role mapping. EV-128 pins the outside-set effort. EV-129 pins the
  leak columns and the read-only open. EV-130 pins revision 4.
  EV-131 pins the outcomes-db seam. EV-132 pins `runs_checked` and
  `runs_unchecked` with the invariant on every new row. EV-52 moves
  to the no-copy rule. The EV-90 validator allows `review` and
  `strategy` real-work rows and outside-set effort text. The test
  builds each outcomes and run-check database in its scratch folder
  with the Python 3 standard library. The fixture
  `previous-rev3.json` holds revision 3 with stale twins. The JSON
  fixture count label is now 63. The seam count label is now 14.
- [x] 1.25 `dc1c515` Red: Run the gate test file (stays `[~]` until Green starts)
  through `heavy-run.sh`, one file at a time. Save the logs under
  `measure/runs/bench_evidence_20261207/`. Record the exit code and
  the failing case names in this task. Owner role: mid-red.
  Evidence: 3d103b9e05a8ee41a27c9fc41d970bc83b31223a. Red exit code: 1.
  The summary is 14 failed, 76 passed, 90 total. The failing cases
  are EV-52 and EV-120 to EV-132. EV-52, EV-120, EV-121 and EV-122
  fail on a copied previous row. EV-123 to EV-132 fail on the
  missing `--outcomes-db` seam. No case fails on a fixture fault
  or a syntax fault. Log:
  measure/runs/bench_evidence_20261207/red-p1d-evidence-file.log.
  Red retry dc1c515 fixed the EV-123 key-order literal
  ("effort" before "evidence_date"); clean-worktree rerun keeps 14
  failed / 76 passed with EV-123 failing on the missing seam only
  (log red-p1d-r2-evidence-file.log, role log d0aa405). Green rerun
  at 8d052cf: 90 passed, 0 failed.
- [x] 1.26 `8d052cf` Green: Implement FR-15 in `harness/export-evidence.py`.
  Publish revision 4 from a clean detached worktree of the Green base
  with an explicit `--bench-commit`, `--runs-dir` at the real runs
  folder and `--outcomes-db` at the real `outcomes.sqlite`
  (`~/.local/state/ra-quota/outcomes.sqlite`). Run the leak check
  (`harness/model-guide/leak-check.ts`) over the candidate. Commit
  the exporter and the revision-4 file in one commit on local `main`.
  Do not push. Owner role: jr-green. Evidence: 8d052cf (exporter
  plus revision-4 evidence file in one commit). Export ran in a clean
  detached worktree of d0aa405 with --bench-commit
  d0aa4056295b92e6f5090d24549f183a7818a0de (recorded value),
  --runs-dir at the real runs folder and --outcomes-db at the real
  outcomes database; the worktree carried a throwaway exporter commit.
  Exit 0 with stderr tally route_shape=1045 left_pick=1
  ran_on_differs=0 role_no_row=1321. Leak check over the staged
  candidate exited 0 (worktree and main). The candidate holds none
  of "notes", "plan", "directory", "session_id", "task_tag",
  "ended_at", "/home/", "/Users/", "private". Revision 4 holds 247
  rows: 41 new outcomes rows (tests 5, review 29 with 3 outside-set,
  record 4, strategy 3, exactly the predicted counts) and the 35
  rebuilt real-work.json rows (build 9, acceptance 26). Zero twin
  groups. Targeted gate file exits 0 (90 passed).
- [x] 1.27 `8d052cf` Green: Run the gate commands from the Test commands section
  through `heavy-run.sh`. Save the logs under
  `measure/runs/bench_evidence_20261207/`. Record the exit codes in
  this task. Record the FR-15 acceptance facts per role type
  (counted rows, real-effort rows, `default` rows, dated rows,
  outside-set rows), the stderr excluded tally by reason, and the
  existing build and acceptance counts from the committed file.
  Owner role: jr-green. Evidence: the gates ran on 8d052cf with
  TMPDIR=/tmp/pg-green through `heavy-run.sh`, one at a time. Logs:
  green-p1d-evidence-file.log, green-p1d-meta-logic.log,
  green-p1d-meta-logic-track-change.log, green-p1d-schedule.log.
  - Gate exit codes. Targeted gate file: exit 0, 90 passed, 0 failed
    (rerun by the finishing Green at 22:28: exit 0, same counts).
    `npm run test:meta:logic`: exit 1, 1302 passed, 1 failed.
    `BENCH_TRACK=change npm run test:meta:logic`: exit 1, 1302 passed,
    1 failed. Schedule gate: exit 1, 286 passed, 19 failed. The three
    logs hold no exit line. The exit 1 follows from the failed counts.
  - Failure names. The one meta-logic failure is the known unrelated
    go_catalog RA-24 case (tests/meta/go-catalog-run-wiring.test.ts,
    served-file seam absent, ISO week rollover). The 19 schedule
    failures equal the 19 known reds of Phase 1c (H5, H6, H7, L1 to
    L5, N1, N3, N4, N5, N7, N9, N14, 6.4.2, 6.4.11, 6.4.14, the FR-7
    host-isolation case). None comes from this track. No gate is fully
    green, so no gate passes the full rule of the Test commands
    section. The owner of the base reds is not this track.
  - Verification by the finishing Green on the committed file. A
    `python3 -I` read-only check found revision 4 with 247 rows, zero
    twin groups, and 41 new outcomes rows. Each new row holds
    decided >= 10, runs_checked + runs_unchecked = decided, pass +
    fail = decided, the exact 19-field set of FR-15 g, tokens null
    with the tokens_note, suite null, and sorted routes and roles.
    The 35 build and acceptance rows carry neither runs_checked nor
    runs_unchecked. The 3 outside-set rows have counted false with
    reason `variant outside effort set`. The file holds no match for
    "substitution", "ra-quota pick", "PM override", "/home/" or
    "/Users/". The leak check (`harness/model-guide/leak-check.ts`,
    `--repo` the main checkout) exited 0 over the committed file.
  - FR-15 i facts, new outcomes rows per role type: total, counted,
    real effort (high, medium, low, xhigh), default, unrecorded,
    dated, outside-set, sum runs_checked, sum runs_unchecked.
    tests: 5, 5, 3, 2, 0, 5, 0, 11, 370.
    review: 29, 26, 20, 6, 0, 29, 3, 1, 2843.
    record: 4, 4, 2, 2, 0, 4, 0, 0, 121.
    strategy: 3, 3, 3, 0, 0, 3, 0, 0, 81.
    build: 0 new rows. acceptance: 0 new rows. The new rows hold 41
    decided-run groups, all with a non-null evidence_date and none
    with effort unrecorded. These counts equal the predicted counts.
  - Counts per role type over all rows of the committed file: total,
    counted, real effort, default, unrecorded, dated.
    tests 41, 21, 3, 18, 20, 21. review 49, 26, 24, 6, 16, 30.
    record 29, 4, 2, 2, 25, 4. strategy 28, 3, 3, 0, 25, 3.
    build 60, 37, 1, 39, 20, 42. acceptance 40, 13, 13, 3, 24, 26.
    The file holds 247 rows: 171 batch and 76 real_work. Of the 76
    real_work rows, 64 hold an effort other than unrecorded (41 new,
    23 rebuilt). The 35 rebuilt build and acceptance rows split as
    build 9 and acceptance 26 under FR-14.
  - Stderr excluded tally of the revision-4 export (from the 1.26
    record; the export stdout log is not kept): route_shape=1045,
    left_pick=1, ran_on_differs=0, role_no_row=1321.
  - Red retry record. Commit dc1c515 fixed the EV-123 key-order
    literal in the committed Red test. It is a Mid Red retry, owned
    by the Red role.
  - Deviation (route change). The first Green route
    (opencode-go/muse-spark-1.3-contributor#high) hit a workspace
    usage limit mid-task. ra-quota run 8971 chose claude-agent/sonnet#high
    to finish tasks 1.26 and 1.27. The pick excluded muse, tinsel and
    deepseek. The Red model of this phase was opencode/tinsel-alpha-free,
    a different family. The implementation commit 8d052cf came from
    the first route. This finishing route made no code change and no
    delegation.

## Phase 1e: Evidence file revision 5 (card amendment, 2026-12-07 23:45) [checkpoint: ea8068b]

Revision 5 adds the FR-16 rules. It publishes before the reviews
of Phase 1b.

- [x] 1.28 `a4318dc` Red: Extend `harness/tests/meta/evidence-file.test.ts` with
  the FR-16 cases and fixtures. The cases cover: a provisional pass
  counts with `blocker_recall` and `false_claims`; value 0 counts as
  carried; a route needs state `complete`; the floor is 3 counted
  passes (`REVIEW_MIN_COUNT`); `evidence_date` is the newest counted
  pass date; each run carries `pass_state`; a missing recall or
  false-claims value fails the row; the incomplete routes stay
  uncounted; record batch rows stay `counted: false` (reason text per
  the FR-16 allow-rule); revision 5 over a previous revision 4 file.
  Owner role: mid-red.
  Evidence: a4318dc1bbc6a5897dd42aa3f5f474faad94af1b (test file and
  fixtures). New cases are EV-133 to EV-140. EV-25 and EV-34 move to
  the new rule. The fixture `previous-rev4.json` holds revision 4
  with a withdrawn mark on run `prov/fr16-wd#high#pass2`. The
  eta-7 pass 6 fixture carries `blocker_recall` 0.8 and
  `false_claims` 0. The JSON fixture count label is now 64.
- [x] 1.29 `24928d4` Red: Run the gate test file (stays `[~]` until Green starts)
  through `heavy-run.sh`, one file at a time. Save the logs under
  `measure/runs/bench_evidence_20261207/`. Record the exit code and
  the failing case names in this task. Owner role: mid-red. Evidence:
  a4318dc1bbc6a5897dd42aa3f5f474faad94af1b. Red exit code: 1. The
  summary is 10 failed, 88 passed, 98 total. The failing cases are
  EV-25, EV-34 and EV-133 to EV-140. Each case fails on a counted
  value, a floor reason, a missing-field reason, or a run list. No
  case fails on a fixture fault or a syntax fault. Log:
  measure/runs/bench_evidence_20261207/red-p1e-evidence-file.log.
  - Red retry r2 record. Green found a contradiction in the committed
    Red test: EV-23 required every counted `beta-2` row to have effort
    `default`, but EV-25, EV-138 and EV-139 require the review row
    `opencode-go/beta-2#low` to count at the floor of 3. A `python3 -I`
    check of `derive_route("opencode-go/beta-2#low")` returned
    `('beta-2', 'low')`, so the literal was correct. Green returned
    blocked and asked for a Mid Red retry. Commit d7a1387 fixed the
    EV-23 filter (batch, role build, counted true). It is a Mid Red
    retry, owned by the Red role. Run log d1b562c, role log 61b6f91.
- [x] 1.30 `4231ddb` Green: Implement FR-16 in `harness/export-evidence.py`.
  Publish revision 5 from a clean detached worktree of the Green base
  with an explicit `--bench-commit`, `--runs-dir` at the real runs
  folder and `--outcomes-db` at the real `outcomes.sqlite`
  (`~/.local/state/ra-quota/outcomes.sqlite`). Run the leak check
  (`harness/model-guide/leak-check.ts`) over the candidate. Commit
  the exporter and the revision-5 file in one commit on local `main`.
  Do not push. Owner role: jr-green.
  Evidence: 4231ddb (exporter plus revision-5 evidence file in one
  commit on local `main`; pushed nothing). The exporter now holds
  `REVIEW_MIN_COUNT = 3`. A review pass counts when its state is
  `complete` or `provisional`. Each review run carries `pass_state`.
  The floor reason is `fewer than 3 counted passes`. A route with an
  empty `passes` list keeps `no evidence`. A non-complete route keeps
  `route state is not complete`. Real-work rows keep `MIN_COUNT = 5`.
  The export ran in a clean detached worktree of 61b6f91 with a
  throwaway exporter commit (the worktree was removed afterwards).
  It used `--bench-commit 61b6f91853b73ab5811a312f3194427b2b001e81`
  (recorded value), `--previous` the committed revision-4 file,
  `--runs-dir` at the real runs folder and `--outcomes-db` at the real
  `outcomes.sqlite`, with the live run_check database. Exit 0. Stderr
  tally: route_shape=1045 left_pick=1 ran_on_differs=0
  role_no_row=1322 (log: green-p1e-export.log). The leak check
  (`harness/model-guide/leak-check.ts`, `--repo` the main checkout,
  file staged) exited 0. The candidate holds none of "notes", "plan",
  "directory", "session_id", "task_tag", "ended_at", "/home/",
  "/Users/", "private", "substitution", "ra-quota pick" and
  "PM override". The gate file exits 0 (98 passed, 0 failed).
  - Diff against revision 4 (`python3 -I`). Both files hold 247 rows.
    The top-level fields that changed are `revision` (4 to 5),
    `published_at` and `bench_commit` (d0aa405 to 61b6f91). Eight rows
    differ. Seven are review batch rows: six now count (route state
    `complete`, 3 passes) and `deepseek-v4.1-flash` (`incomplete`, 1
    provisional pass) stays uncounted but gains `n` 1 and the date
    2026-11-22. One row differs outside the batch review rows: the
    real-work review row `deepseek-v4.1-flash` `high` has
    `model.family` `DeepSeek Flash` where revision 4 held null. This is
    an environment change, not an exporter change: the revision-4
    exporter (61b6f91) run in the same worktree gives the same family.
    The live `~/.config/ra-quota/routes.json` changed at 19:32 after
    the revision-4 export. Every other row is identical.
  - Deviation (route change). The first Green route
    (opencode-go/muse-spark-1.3-contributor#high, ra-quota run 8974)
    hit a workspace usage limit before any edit. ra-quota run 8975
    chose claude-agent/sonnet#high. The pick excluded muse, tinsel and
    deepseek. The Red model of this phase was
    opencode/tinsel-alpha-free, a different family. This route made
    the code change and spawned no coder.

- [x] 1.31 `4231ddb` Green: Run the gate commands from the Test commands section
  through `heavy-run.sh`. Save the logs under
  `measure/runs/bench_evidence_20261207/`. Record the exit codes in
  this task. Record the FR-16 acceptance facts from the committed
  file (counted and dated rows for `review` and `record`, pass-state
  counts). Owner role: jr-green.
  Evidence: the gates ran on 4231ddb with TMPDIR=/tmp/pg-green through
  `heavy-run.sh`, one at a time, with the exit code of each command
  captured by `echo $?` in the same shell. Logs: green-p1e-evidence-file.log,
  green-p1e-meta-logic.log, green-p1e-meta-logic-track-change.log,
  green-p1e-schedule.log.
  - Gate exit codes. Gate file: exit 0, 98 passed, 0 failed.
    `npm run test:meta:logic`: exit 1, 1310 passed, 1 failed (1311
    total). `BENCH_TRACK=change npm run test:meta:logic`: exit 1, 1310
    passed, 1 failed. `BENCH_META=1 npx vitest run schedule-tests
    --maxWorkers=1`: exit 1, 286 passed, 19 failed (305 total).
  - Failure names. The one meta-logic failure is the known unrelated
    go_catalog RA-24 case (tests/meta/go-catalog-run-wiring.test.ts,
    served-file seam absent). The 19 schedule failures equal the 19
    known reds (H5, H6, H7, L1 to L5, N1, N3, N4, N5, N7, N9, N14,
    6.4.2, 6.4.11, 6.4.14, the FR-7 host-isolation case). None comes
    from this track. No gate except the gate file is fully green.
  - FR-16 acceptance facts, committed file, revision 5, 247 rows (171
    batch, 76 real_work). Columns: total, counted, with real effort
    (not `default`, not `unrecorded`), `default`, `unrecorded`, dated.
    Review batch rows: 20, 6, 4, 0, 16, 7. Record batch rows: 25, 0, 0,
    0, 25, 0. Review batch rows hold 8 rows with the review suite and
    12 rows with `suite` null and reason `no evidence`. All 25 record
    batch rows hold `no evidence` and no date. The record reason text
    stays `no evidence`.
  - Review batch rows now counted (route, passes, evidence_date).
    claude-agent/sonnet#high, 3, 2026-11-27.
    openai/gpt-6.2-sol#high, 3, 2026-11-25.
    opencode-go/hy4-flash-free#high, 3, 2026-11-25.
    minimax-cn-coding-plan/MiniMax-M3.1-Flash, 3, 2026-11-25.
    opencode-go/muse-spark-1.3-contributor#high, 3, 2026-11-27.
    opencode-go/hungerg-free, 3, 2026-11-27.
  - Uncounted review batch rows with passes. deepseek-v4.1-flash
    (`opencode-go/deepseek-v4.1-flash`): 1 pass, reason `route state is
    not complete`, date 2026-11-22. mimo-v2.6-flash
    (`opencode-go/mimo-v2.6-flash`): 0 passes, reason `route state is
    not complete`, no date. The other 12 review batch rows hold `no
    evidence` with no date.
  - Pass states of review runs: 19 runs, 18 `provisional` and 1
    `complete`. The 6 counted rows hold 18 runs: 17 `provisional` and
    1 `complete` (the `complete` pass belongs to hy4-flash-free#high).
    The 19th run is the deepseek-v4.1-flash provisional pass.
  - Counts over all rows by role type: total, counted, real effort,
    `default`, `unrecorded`, dated.
    tests 41, 21, 3, 18, 20, 21. review 49, 32, 27, 6, 16, 36.
    record 29, 4, 2, 2, 25, 4. strategy 28, 3, 3, 0, 25, 3.
    build 60, 37, 1, 39, 20, 42. acceptance 40, 13, 13, 3, 24, 26.
    All rows: 247, 110, 49, 68, 130, 132.
  - Counts by role type and area (batch / real_work), same columns.
    tests batch 36, 16, 0, 16, 20, 16; real_work 5, 5, 3, 2, 0, 5.
    review batch 20, 6, 4, 0, 16, 7; real_work 29, 26, 23, 6, 0, 29.
    record batch 25, 0, 0, 0, 25, 0; real_work 4, 4, 2, 2, 0, 4.
    strategy batch 25, 0, 0, 0, 25, 0; real_work 3, 3, 3, 0, 0, 3.
    build batch 51, 33, 0, 33, 18, 33; real_work 9, 4, 1, 6, 2, 9.
    acceptance batch 14, 0, 0, 0, 14, 0; real_work 26, 13, 13, 3, 10, 26.
    Change against revision 4: review counted 26 to 32 (+6) and review
    dated 30 to 36 (+6 from the 7 changed batch rows, one of which
    already held a date). No other role type changes.
  - Red retry record. Commit d7a1387 (Mid Red retry r2, owner Red
    role). See task 1.29.
  - Phase 1c checkpoint: owed, handoff line only.

## Phase 1g: Part A fix round 1 (review findings at b9907f1)

Revision 6 adds the FR-17 rules. It publishes before the re-run
reviews of Phase 1b. The Part A reviews at `b9907f1` failed.
The review artifacts sit under
`measure/runs/bench_evidence_20261207/review-*-b9907f1.*`.

PM correction 00:30 ICT, 2026-12-08: item 1(b) of the PM decision
of 2026-12-07 23:35 ICT is superseded. FR-17 keeps the bench
order rule only. Tests and record outcome rows stay counted by
the FR-15 count rule.

Record clarification (review findings at `0a0bcf9`, A-F8 and C-F10):

- Task 1.36 keeps its text. This note corrects its counts.
  The text says 27 review rows with a real effort.
  The text says 49 rows with a real effort.
  Those counts mean the allowed set plus `max` and `thinking`.
  The file has 24 review rows in the allowed set.
  The allowed set is `high`, `medium`, `low` and `xhigh`.
  The file has 46 rows in the allowed set.
- The text says four order failures.
  Nine build real-work rows fail the order rule.
  Four of those rows counted before revision 6.
  Five of those rows already had count reasons.
- The Green role log `green-9c89a31.log` lacks the template.
  It uses status pass with no role and no track.
  It uses multiline fields in place of the template.
  Green supersedes that log in Phase 1h task 1.40.
  Green writes a new `green-<sha>.log` role log there.

Finding dispositions:

- A-F1 [Blocker] review-a: FIX (arm merge recompute, FR-17).
- A-F2 [Blocker] review-a: FIX of the spec (FR-2 identity and
  FR-15 `providers`; the merge stays by PM decision).
- A-F3 [Blocker] review-a: FIX (withdrawn review passes leave
  the aggregates and the floor).
- A-F4 [Blocker] review-a: FIX (required fields table in FR-17).
- A-F5 [Blocker] review-a: FIX (identity restore needs the
  model key and the exact route list).
- B-F1 [Blocker] review-b: FIX (default request path, FR-17).
- B-F2 [Major] review-b: FIX (request envelope shapes, FR-17).
- B-F3 [Nit] review-b: ACCEPT (review suite revision null; one
  line in Accepted risks).
- C-F1 [Blocker] review-c: ESCALATE split (bench picker rules
  FIX in FR-17; picker shapes stay consumer-owned, see below).
- C-F2 [Blocker] review-c: FIX (default request path and both
  envelope shapes).
- C-F3 [Blocker] review-c: FIX (withdrawn review passes leave
  the aggregates and the floor).
- C-F4 [Blocker] review-c: FIX (nested envelope keys fail the
  read, FR-17 table).
- C-F5 [Blocker] review-c: FIX of the spec (FR-2 identity and
  FR-15 `providers`; the merge stays by PM decision).
- C-F6 [Nit] review-c: FIX (scratch git helper isolation).
- C-F7 [Nit] review-c: ACCEPT (untracked paths ignored; F12
  stays, one line in Accepted risks).

Escalations:

- C-F1 split by owner (PM decision 2026-12-07 23:35 ICT, corrected
  2026-12-08 00:30 ICT). Bench side FIX: the order rule only in
  FR-17. The correction replaces item 1(b) of the 23:35 decision.
  The tools reader now accepts outcome rows for build, tests,
  review and record. Tools side, not bench work: null tokens on
  batch rows, the picker real-work role types (acceptance,
  review, strategy), docs-and-ops absent from the picker
  `suiteRoleTypes`, and the date window. The PM passes that list
  to the tools session.
- A-F1 arm note for the PM: arms are not repeats. Two arms with
  one run each give `n` 2. The PM floor `n >= 3` wants repeats.
- Provider merge (A-F2, C-F5): the PM decision keeps one outcome
  row per model key, effort and role type. The spec changes in
  FR-2 and FR-15. No open escalation stays on the merge.

- [x] 1.33 `5d31d9d` Red: Extend `harness/tests/meta/evidence-file.test.ts`
  with the FR-17 cases and fixtures. The cases cover: a merged
  track row recomputes `n`, `worst`, `median` and `evidence_date`
  over live runs and each run carries `arm`; a withdrawn review
  pass leaves `n`, `worst`, `median`, `evidence_date` and the
  `REVIEW_MIN_COUNT` floor; each row of the FR-17 required-fields
  table (benchmark and tracks `repeats.median` and
  `repeats.worst` give `counted: false` with the named reason,
  never counted with null); stored identity restores only on the
  model key and the exact route list; each nested envelope key
  in the FR-17 table gives exit 2 and publishes nothing; the
  request file answers every request under the default path
  rule, both envelope shapes, the duplicate-id failed read, and
  fixture copies only; one merged outcome row with the
  `providers` list and the FR-2 canonical-id rule; the bench
  picker rules (the order reason on a counted build row, tests
  and record outcome rows stay counted by the FR-15 count rule,
  and outcome rows of every role type take no tasks fault); the
  scratch git helper runs with a scratch `HOME` and isolated
  git config.
  Owner role: mid-red.
  Evidence: 5d31d9d4d90086d5568ad4ccd8f45720d4279cc7 (test file and
  fixtures). New cases are EV-141 to EV-151.
  EV-141 pins merged arm aggregates, arms on runs and review runs
  with no arm. EV-142 pins withdrawn review passes.
  EV-143 and EV-144 pin each FR-17 required-fields table row.
  EV-145 pins the order reason and the missing-tasks reason.
  EV-146 pins identity restore on the exact route list.
  EV-147 pins the nested envelope fix rows.
  EV-148 pins the request default path, both shapes and duplicates.
  EV-149 pins providers and the canonical-id rule.
  EV-150 pins revision 6 and no network import.
  EV-151 pins the scratch git helper isolation.
  The helper fix ships in this commit.
  Changed cases: EV-123 gains providers, loses counted true and
  pins missing tasks.
  EV-127 and EV-128 gain the missing-tasks pins for outcome rows.
  EV-128 keeps the max reason as one of two named defects.
  EV-23 is unchanged and passes.
  The JSON fixture count label is now 79.
- [x] 1.34 `457edcc` Red: Run the gate test file through `heavy-run.sh`, one file at a time. Save the
  logs under `measure/runs/bench_evidence_20261207/`. Record the
  exit code and the failing case names in this task. Owner
  role: mid-red.
  Evidence: 5d31d9d4d90086d5568ad4ccd8f45720d4279cc7. Red exit
  code: 1. The summary is 13 failed, 96 passed, 109 total.
  The failing cases are EV-123, EV-127, EV-128 and EV-141 to
  EV-150. Each case fails on a counted value, a reason text,
  an aggregate, an arm, a providers field or an exit code.
  No case fails on a fixture fault or a syntax fault.
  Log: measure/runs/bench_evidence_20261207/red-p1g-evidence-file.log.
- [x] 1.35 `9c89a31` Green: Implement FR-17 in `harness/export-evidence.py`.
  Tests and record outcome rows count by the FR-15 count rule.
  Publish revision 6 from a clean detached worktree of the Green
  base with an explicit `--bench-commit`, `--runs-dir` at the
  real runs folder, `--outcomes-db` at the real `outcomes.sqlite`
  (`~/.local/state/ra-quota/outcomes.sqlite`) and `--requests`
  at the real request file
  (`/home/daniebo/Desktop/advantage-pr/measure/reports/bench-requests.json`).
  Run the leak check (`harness/model-guide/leak-check.ts`) over
  the candidate. Commit the exporter and the revision-6 file in
  one commit on local `main`. Do not push. Owner role: jr-green.
  Evidence: revision 6 is commit 9c89a31. Pushed nothing. The
  exporter changes sit in two earlier commits on local main:
  e38d10d (first FR-17 code, blocked attempt) and 66a046f (drops
  the missing-tasks block after the PM correction). The revision-6
  commit holds the evidence file only. A single commit was not
  possible after the blocked attempt, because the exporter was
  already committed.
  - Export. Clean detached worktree of 66a046f (removed after the
    run). Flags: --bench-commit
    45e12a1f0ad2cad94a34e5b2c85baa21f2448dda, --previous the
    committed revision-5 file (4231ddb), --runs-dir the real runs
    folder, --outcomes-db the real outcomes.sqlite, --requests the
    real request file, the live run_check database. Exit 0. Stderr:
    `outcomes: excluded decided runs: route_shape=1045 left_pick=1
    ran_on_differs=0 role_no_row=1323` (green-p1g-export.log).
  - Leak check (`model-guide/leak-check.ts`, file staged): exit 0.
  - Diff against revision 5, `python3 -I`, 247 rows each. Top level:
    revision, published_at and bench_commit only. Suites equal. No
    row added or removed. 21 rows: only the new `arm` field on
    runs. 18 rows: arm merge, `n` 1 to 2 with the same median and
    worst. 9 rows: arm merge, `n`, `median`, `worst` recomputed
    (kimi-k2.7-code tests 98.5 to 49.25, worst 0.0; longcat-2.5,
    mimo-v2.6-flash and glm-5.3-flash tests drop the same way). 1
    row (mimo-v2.6-pro tests): arm merge and `evidence_date`
    2026-11-25 to 2026-11-26. 4 rows: build real-work rows (haiku,
    hungerg-free, minimax-m3.1-flash, muse-spark-1.3-contributor
    high) go `counted: false` with `accepted, known and tasks out
    of order`. 41 outcome rows gain `providers`. Two of them also
    hold new live data (muse-spark-1.3-contributor tests: checked
    runs 12 instead of 11; gpt-6.2-sol review: decided 631
    instead of 630). Requests: 0 answers at revision 5,
    90 now (the real request file is read by default). Arms are not
    repeats; the PM floor `n >= 3` stays open.
  - Red retries and route. r2 (237072b): EV-10, EV-53 and the
    fixture pin the exact route list; the block of the first Green
    attempt is in green-e38d10d.log. The PM correction ec26fc2
    removed the missing-tasks rule. r3 (4059a4a) changed EV-123,
    EV-127, EV-128 and EV-145 to count tests and record outcome
    rows. Green route: claude-agent/sonnet#high (ra-quota run
    8995). No coder spawned. Red model: opencode/tinsel-alpha-free.
- [x] 1.36 `9c89a31` Green: Run the gate commands from the Test commands
  section through `heavy-run.sh`. Save the logs under
  `measure/runs/bench_evidence_20261207/`. Record the exit codes
  in this task. Record the FR-17 acceptance facts from the
  committed file: per role type rows, counted, real effort,
  `default`, unrecorded and dated; the number of track rows
  whose `n` differs from the live run count (must be 0); the
  requests answered by state. Record the counted counts after
  the bench order rule. Tests and record outcome rows count as
  before. Report how many of the 9 tests and record outcome
  rows are `counted: true`. Owner role: jr-green.
  Evidence: the gates ran on 9c89a31 with TMPDIR=/tmp/pg-green
  through `heavy-run.sh`, one at a time, exit code captured by
  `echo $?`. Logs: green-p1g-evidence-file.log,
  green-p1g-meta-logic.log, green-p1g-meta-logic-track-change.log,
  green-p1g-schedule.log.
  - Gate exit codes. Gate file: exit 0, 109 passed, 0 failed.
    `npm run test:meta:logic`: exit 1, 1321 passed, 1 failed (1322
    total). `BENCH_TRACK=change npm run test:meta:logic`: exit 1,
    1321 passed, 1 failed. `BENCH_META=1 npx vitest run
    schedule-tests --maxWorkers=1`: exit 1, 286 passed, 19 failed
    (305 total). The one meta-logic failure is the known go_catalog
    RA-24 case. The 19 schedule failures are the known reds. None
    comes from this track.
  - FR-17 acceptance facts, committed file, revision 6, 247 rows
    (171 batch, 76 real_work). Columns: rows, counted, real effort,
    `default`, `unrecorded`, dated.
    By role type: tests 41, 21, 3, 18, 20, 21. review 49, 32, 27, 6,
    16, 36. record 29, 4, 2, 2, 25, 4. strategy 28, 3, 3, 0, 25, 3.
    build 60, 33, 1, 39, 20, 42. acceptance 40, 13, 13, 3, 24, 26.
    All rows: 247, 106, 49, 68, 130, 132.
    By role type and area (batch / real_work): tests batch 36, 16,
    0, 16, 20, 16; real_work 5, 5, 3, 2, 0, 5. review batch 20, 6, 4,
    0, 16, 7; real_work 29, 26, 23, 6, 0, 29. record batch 25, 0, 0,
    0, 25, 0; real_work 4, 4, 2, 2, 0, 4. strategy batch 25, 0, 0, 0,
    25, 0; real_work 3, 3, 3, 0, 0, 3. build batch 51, 33, 0, 33,
    18, 33; real_work 9, 0, 1, 6, 2, 9. acceptance batch 14, 0, 0,
    0, 14, 0; real_work 26, 13, 13, 3, 10, 26.
    Change against revision 5: build counted 37 to 33 (-4), all
    from the four build real-work rows. No other count changes.
  - Track and build batch rows (49) whose `n` differs from the live
    run count: 0. Review rows whose `n` differs: 0.
  - Requests answered: 90 (the 90 requests of the real file). By
    state: scored 0, scheduled 45, skipped 45. Skip reason: `no
    batch path for this provider` (45). Scheduled reason: `next
    routine run` (45).
  - Tests and record outcome rows: 9 (5 tests, 4 record). Counted
    at revision 5: 5 and 4. Counted now: 5 and 4. All 9 are
    `counted: true` with `not_counted_reason` null.
  - Build real-work rows with the order rule (accepted, known,
    tasks): haiku 9, 2, 15; hungerg-free 14, 46, 43;
    minimax-m3.1-flash 7, 123, 15; muse-spark-1.3-contributor high
    29, 272, 61. All four break `accepted <= known <= tasks`. Count
    now: 0 of 4 (counted at revision 5: 4).
  - Outcome rows with more than one provider: 4 of 41 (minimax-m3
    high review; kimi-k3.1-pro high review, 3 providers; glm-5.3
    high review; hy4-flash-free high review). Each has canonical_id
    null, because the routes do not resolve to one id.

## Phase 1f: Evidence file revision 10 (tests repeats revision 11; Phase 1l exit 3 keeps revision 10)

Phase 1l live export exited 3 at `2d85d8b`. Phase 2c then published revision 10 at `b5c0bba`, so the tests-repeats file is revision 11.

- [b] 1.32 Write FR-18 after revision 6 publishes (deferred:orchestrator). Orchestrator
  decision 2026-12-08 (default; the PM can reverse it). Scope:
  the PM request of 2026-12-07 23:45 step 3. It asks for two
  more counted repeats of the tests suite. Each model of the
  role list red gets those repeats. Batch path: the harness
  runs only opencode-go routes. It runs the Ark glm-5.3-flash
  route too (`harness/run.sh` line 30; `harness/ark-provider.sh`).
  Models with no batch path are not run. Those models are
  `opencode/tinsel-alpha-free`, `minimax-cn-coding-plan` and
  claude-agent sonnet. Their rows keep `no evidence`. GLM 5.3
  Flash on Ark runs now. It gets 2 repeats for arm a and 2
  repeats for arm b (4 runs). Routes come from `ra-quota pick`
  as always. Muse 1.3 contributor, MiMo 2.6 Flash and DeepSeek
  Flash on opencode-go start after the Go reset of 2026-12-18.
  The Go month is over its stop. That date is a start condition
  in this sentence. Arms are not repeats. The floor needs `n`
  repeats of one arm. FR-18 itself is written after revision 6
  publishes. Owner: orchestrator.
  Runs after 2026-12-18. (deferred:orchestrator) waits for the Go reset
  of 2026-12-18. The Go month is frozen until then. The tests repeats of
  FR-18 run after the reset and publish revision 11 of the tests suite.
  Closeout may pass with this task open: it is deferred work, not
  unfinished work.

## Phase 1h: Part A fix round 2 (review findings at 0a0bcf9)

Revision 7 adds the FR-19 rules.
It publishes before the re-run reviews of Phase 1b.
The Part A reviews at `0a0bcf9` failed in part.
Review A failed on F6 and F7.
Review C failed on F-C2, F-C4, F-C8 and F-C9.
Review B passed at `0a0bcf9`.
Review C withdrew F-C1.
The picker accepts revision 6 with zero bench-owned faults.
The review artifacts sit under
`measure/runs/bench_evidence_20261207/review-*-0a0bcf9.*`.

Finding dispositions:

- A-F6 [Blocker] review-a: FIX (merged withdrawal eligibility
  from the merged live runs, FR-19).
- A-F7 [Blocker] review-a: FIX (a stored canonical id never
  overrides a current catalog conflict, FR-19).
- A-F8 [Nit] review-a: FIX (record; the Phase 1g clarification
  above corrects the effort counts and the order counts).
- B-F4 [Nit] review-b: ACCEPT (`has_batch_path` counts a
  historical opencode-go route as a batch path; the picker
  owns provider availability; note for the part B routine
  wiring; one line in Accepted risks).
- C-F1 [Blocker] review-c: WITHDRAWN (the picker accepts
  revision 6 with zero bench-owned faults).
- C-F2 [Blocker] review-c: FIX (a non-regular file at the
  default request path is a failed read, FR-19).
- C-F4 [Blocker] review-c: FIX (a present null or non-object
  suite is a failed read, FR-19).
- C-F8 [Blocker] review-c: FIX (a stored canonical id never
  overrides a current catalog conflict, FR-19).
- C-F9 [Blocker] review-c: FIX (a missing or non-numeric score
  gives `counted: false`, FR-19).
- C-F10 [Nit] review-c: FIX (record; the Phase 1g clarification
  above records the log defect, and task 1.40 supersedes it).

- [x] 1.37 `037c0cb` Red: Extend `harness/tests/meta/evidence-file.test.ts`
  with the FR-19 cases and fixtures. Owner role: mid-red.
  The merged-row case marks `tt-b-kimi-r1` withdrawn.
  The case uses `tracks-two-arms.json` as its base.
  The row counts true with `n` 1 after that mark.
  The row holds `worst` 98.5 and `median` 98.5.
  The row holds `evidence_date` 2026-12-02.
  The list holds the arm-b run with state `withdrawn`.
  The stored-id case holds ten decided runs.
  The runs use `provider-a/same#high` and `provider-b/same#high`.
  The previous row holds `old/id` on the same routes.
  The current catalog resolves `new/a` and `new/b`.
  The row gets `canonical_id` null in that case.
  The request-path case puts a directory at the default path.
  The case also covers a socket at the default path.
  Each case gives exit 2 and publishes nothing.
  The absent-default case still gives `requests` `[]`.
  The same file-type rule covers the seam path.
  The null-suite case sets one `tracks.json` suite to null.
  The case also covers a non-object suite value.
  Each case gives exit 2 and publishes nothing.
  Only an absent suite key stays skipped.
  The score case gives live counted passes with no score.
  The case also covers a non-numeric score value.
  Each row gets `counted` false in that case.
  The reason reads `pass <n> missing score`.
  No counted row carries a null required aggregate.
  Evidence: 037c0cbebcd2721d04c9c3f02e8c31be86408608 (test file and
  fixtures). New cases are EV-152 to EV-157. EV-152 pins merged
  withdrawal eligibility from the merged live runs. EV-153 pins
  the stored canonical id rule with its two controls. EV-154
  pins a directory or socket at a request path. EV-155 pins a
  present null or non-object suite. EV-156 pins the missing
  score reason and the numeric aggregate rule. EV-157 pins
  revision 7 over previous revision 6. The fixture
  `previous-rev6.json` holds revision 6 with the withdrawn
  `tt-b-kimi-r1` mark. The JSON fixture count label is now 80.
  Changed cases: none. EV-141, EV-146, EV-147, EV-148, EV-149
  and EV-150 keep their pins. EV-150 stays revision 6 over
  revision 5. EV-157 adds revision 7 over revision 6.
- [x] 1.38 `037c0cb` Red: Run the gate test file through `heavy-run.sh`, one file at a time. Save the
  logs under `measure/runs/bench_evidence_20261207/`. Record the
  exit code and the failing case names in this task. Owner
  role: mid-red.
  Evidence: 037c0cbebcd2721d04c9c3f02e8c31be86408608. Red exit
  code: 1. The summary is 6 failed, 109 passed, 115 total.
  The failing cases are EV-152 to EV-157. EV-152 and EV-157
  fail on a counted value. EV-153 fails on the stored
  canonical id. EV-154 and EV-155 fail on exit code 0.
  EV-156 fails on a counted value. No case fails on a
  fixture fault or a syntax fault.
  Log: measure/runs/bench_evidence_20261207/red-p1h-evidence-file.log.
- [x] 1.39 `d426a54` Green: Implement FR-19 in `harness/export-evidence.py`.
  Publish revision 7 from a clean detached worktree of the Green
  base. Use an explicit `--bench-commit` flag.
  Use `--runs-dir` at the real runs folder.
  Use `--outcomes-db` at the real `outcomes.sqlite`.
  The path is `~/.local/state/ra-quota/outcomes.sqlite`.
  Use `--requests` at the real request file.
  The path is `/home/daniebo/Desktop/advantage-pr/measure/reports/bench-requests.json`.
  Run the leak check (`harness/model-guide/leak-check.ts`) over
  the candidate. Commit the exporter as soon as the gate file
  passes. The evidence file may form one separate commit.
  That split holds when the exporter is already committed.
  Phase 1g recorded that split already.
  Make exactly one evidence-file commit for revision 7.
  Do not push anything. Owner role: jr-green.
  Evidence: revision 7 is commit d426a54cec9fab794e29669430676fd8b2939f8f.
  Pushed nothing. The exporter is commit
  2610eb1f9c69beb9e1a295c32ab376df85cabb01. The exporter was
  committed first, as soon as the gate file passed. The revision-7
  commit holds the evidence file only. This is the same recorded
  split as Phase 1g. Green route: claude-agent/sonnet#high (ra-quota
  run 9020). No coder spawned. Red model: opencode/tinsel-alpha-free.
  - Fixes in `harness/export-evidence.py`. Merged rows keep only the
    source validation defects of every arm. A merged row is `all runs
    withdrawn` only when no live run remains (A-F6). A stored
    canonical id applies to an outcome row only when the current
    catalog resolves no route, on the exact route list (A-F7, C-F8).
    A non-regular file at the default request path or at the seam path
    is a failed read, exit 2 (C-F2). A present tracks suite that is
    null or not an object is a failed read, exit 2; an absent suite key
    is skipped (C-F4). A live counted review pass with a missing or
    non-numeric score gives `counted: false` with `pass <n> missing
    score`; a counted row never keeps a null `n`, `worst` or `median`
    (C-F9). Part A runs no model and no network call.
  - Export. Clean detached worktree of 2610eb1 (removed after the
    run). Flags: `--bench-commit` 2610eb1f9c69beb9e1a295c32ab376df85cabb01
    (the Green code commit), `--previous` the committed revision-6
    file (9c89a31), `--runs-dir` the real runs folder, `--outcomes-db`
    the real `outcomes.sqlite`, `--requests` the real request file, the
    live run_check database. No catalog, as in revision 6. Exit 0.
    Stderr: `outcomes: excluded decided runs: route_shape=1045
    left_pick=1 ran_on_differs=0 role_no_row=1326`
    (green-p1h-export.log).
  - Leak check (`model-guide/leak-check.ts`, file staged): exit 0.
    The file holds 0 matches for `substitution`, `ra-quota pick`, `PM
    override`, `/home/` and `/Users/`.
  - Diff against revision 6, `python3 -I`, 247 rows each. Top level:
    `revision` 6 to 7, `published_at` and `bench_commit` only. Suites,
    `ratings` and `real_work_filter` are equal. Requests: 90 each, all
    equal (no request added, removed or changed). 245 rows are
    identical. 2 rows differ, both from new live data after 9c89a31:
    (1) gpt-6.2-sol high review real_work: `runs_checked` 0 to 1 and
    `runs_unchecked` 631 to 630. Cause: run_check row 8983 was checked
    at 2026-12-07T17:16:13Z, after the revision-6 clock. `decided`
    stays 631. (2) The coverage row tinsel-alpha-free unrecorded tests
    (`no evidence`) is now a real_work row: tinsel-alpha-free default
    tests, decided 11, pass 11, window 2026-12-06 to 2026-12-07,
    counted true. Cause: the Phase 1h Red run (outcomes run started
    2026-12-07T17:18:04Z) is the eleventh decided run; the row needs
    10. The relative order of the other 245 rows is unchanged. No
    other difference. No defect found. The kimi-k2.7-code default tests
    row (revision-6 value `n` 2, `worst` 0.0, `median` 49.25) is
    identical.
- [x] 1.40 `d426a54` Green: Run the gate commands from the Test commands
  section through `heavy-run.sh`. Save the logs under
  `measure/runs/bench_evidence_20261207/`.
  Record the exit codes in this task. Owner role: jr-green.
  Record the FR-19 acceptance facts from the committed file.
  Report rows by role type and area.
  Report counted rows per role type and area.
  Report real effort in the allowed set per role type and area.
  Report `default`, unrecorded and dated rows the same way.
  Compare every row with revision 6.
  The five fixes change no live row.
  Every row equals revision 6 apart from named fields.
  The named fields are revision and `published_at`.
  The named fields are `bench_commit` and request data.
  The requests list may change if the request file grew.
  Report any such change in those terms.
  Report requests answered by state (`scored`, `scheduled`,
  `skipped`). Write a proper Green role log in this task.
  The log name is `green-<sha>.log` under the runs folder.
  That log supersedes `green-9c89a31.log` from Phase 1g.
  The old log lacks the Agent Result Block template.
  The new log holds role, status, track and phase fields.
  The new log holds commits and tests_run fields.
  The new log holds files_changed and plan_updates fields.
  The new log holds known_failures and handoff fields.
  Evidence: the gates ran on d426a54 with TMPDIR=/tmp/pg-green
  through `heavy-run.sh`, one at a time, exit code captured by
  `echo $?`. Logs: green-p1h-evidence-file.log,
  green-p1h-meta-logic.log, green-p1h-meta-logic-track-change.log,
  green-p1h-schedule.log.
  - Gate exit codes. Gate file: exit 0, 115 passed, 0 failed.
    `npm run test:meta:logic`: exit 1, 1327 passed, 1 failed (1328
    total). `BENCH_TRACK=change npm run test:meta:logic`: exit 1,
    1327 passed, 1 failed. `BENCH_META=1 npx vitest run
    schedule-tests --maxWorkers=1`: exit 1, 286 passed, 19 failed
    (305 total). The one meta-logic failure is the known go_catalog
    RA-24 case (`keeps the preflight running when the served-file
    seam is absent`). The 19 schedule failures are the known reds.
    None comes from this track.
  - FR-19 acceptance facts, committed file, revision 7, 247 rows
    (170 batch, 77 real_work). Columns: rows, counted, real effort in
    the allowed set (high, medium, low, xhigh), `default`,
    `unrecorded`, dated.
    By role type and area: tests batch 35, 16, 0, 16, 19, 16;
    real_work 6, 6, 3, 3, 0, 6. review batch 20, 6, 4, 0, 16, 7;
    real_work 29, 26, 20, 6, 0, 29. record batch 25, 0, 0, 0, 25, 0;
    real_work 4, 4, 2, 2, 0, 4. strategy batch 25, 0, 0, 0, 25, 0;
    real_work 3, 3, 3, 0, 0, 3. build batch 51, 33, 0, 33, 18, 33;
    real_work 9, 0, 1, 6, 2, 9. acceptance batch 14, 0, 0, 0, 14, 0;
    real_work 26, 13, 13, 3, 10, 26.
    By role type: tests 41, 22, 3, 19, 19, 22. review 49, 32, 24, 6,
    16, 36. record 29, 4, 2, 2, 25, 4. strategy 28, 3, 3, 0, 25, 3.
    build 60, 33, 1, 39, 20, 42. acceptance 40, 13, 13, 3, 24, 26.
    All rows: 247, 107, 46, 69, 129, 133. Three rows hold an effort
    outside the set and outside `default` and `unrecorded` (`max` 2,
    `thinking` 1); they are in no column.
    Change against revision 6: tests counted 21 to 22, tests
    real_work rows 5 to 6, tests batch rows 36 to 35 (the coverage row
    became the new outcome row), dated rows 132 to 133. No other
    count changes.
  - Unchanged-row result versus revision 6: 245 of 247 rows are
    identical. The 2 differing rows and their causes are in task 1.39.
    Top-level differences: `revision`, `published_at`, `bench_commit`
    only.
  - Track and build batch rows whose `n` differs from the live run
    count: 0. Counted rows with a null `n`, `worst` or `median`: 0.
  - Requests answered: 90 (the 90 requests of the real file; equal to
    revision 6). By state: scored 0, scheduled 45, skipped 45. Skip
    reason: `no batch path for this provider` (45). Scheduled reason:
    `next routine run` (45).
  - Tests and record outcome rows: 10 (6 tests, 4 record), all
    `counted: true`. Revision 6 held 9 (5 and 4). The new row is
    tinsel-alpha-free default tests.
  - Record defect C-F10 (log supersession). The role log
    `green-d426a54.log` supersedes the malformed `green-9c89a31.log`
    from Phase 1g. The old log lacks the Agent Result Block template.
    The new log holds the full template.

## Phase 1i: Part A fix round 3 (review findings at bc76629)

Revision 8 adds the FR-20 rules.
It publishes before the re-run reviews of Phase 1b.
The Part A reviews at `bc76629` failed in part.
Review A failed on F6.
Review A records F9 as a nit.
Review B passed at `bc76629` with no findings.
Review C failed on F-C11 and F-C12.
Review C records F-C10 as a nit.
The review artifacts sit under
`measure/runs/bench_evidence_20261207/review-*-bc76629.*`.

Finding dispositions:

- F6 [Blocker] review-a: FIX (merged row identity and effort
  from all runs, FR-20).
- F9 [Nit] review-a: FIX (one Red case for the aggregate guard
  in task 1.41).
- F-C11 [Blocker] review-c: FIX (named path required table,
  FR-20).
- F-C12 [Blocker] review-c: FIX (non-finite malformed values
  and the serializer backstop, FR-20).
- F-C10 [Nit] review-c: FIX (record only; task 1.44 gives the
  log rule; old logs keep their text).

- [x] 1.41 `f1fdc34` Red: Extend `harness/tests/meta/evidence-file.test.ts`
  with the FR-20 cases and fixtures. Owner role: mid-red.
  The plain-route case uses a `tracks-two-arms.json` copy.
  The copy holds no route suffix.
  The previous file marks the arm-b run withdrawn.
  The fixture records for both runs give `default`.
  The exporter emits one row with effort `default`.
  The row is `counted: true` with `n` 1.
  Worst and median hold the live arm values.
  The run list holds the arm-b run with state `withdrawn`.
  A control case withdraws the runs by old suite revision.
  The control gives the same one-row result.
  A case gives two giving efforts across all runs.
  The case pins `mixed run effort` on one row.
  The guard case uses a `tracks-two-arms.json` copy.
  Both totals arrays in that copy hold only null.
  The row gets `counted: false` with reason `missing score`.
  The named-absent cases cover `--outcomes-db`,
  `BENCH_EVIDENCE_OUTCOMES_DB`, `--catalog`, `--run-check` and
  `--runs-dir`.
  Each case gives exit 2 and keeps the sentinel bytes.
  The outcomes case uses a previous file with outcome rows.
  The default-absent cases keep their present results.
  The absent default request file gives `requests` `[]`.
  The unnamed catalog path gives no catalog.
  The absent default run_check database gives no filter key.
  The absent default outcomes database gives no new rows.
  Spot cases pin the directory, empty, invalid, wrong
  top-level and null nested cells of the FR-20 table.
  The non-finite cases cover each row of the FR-20 numeric
  fields table.
  A complete review route holds three passes with score `NaN`.
  A second case holds score `1e309` on the same route shape.
  Each row gets `counted: false`.
  The reason reads `pass <n> non-finite score`.
  Each output parses as strict JSON.
  The cases pin revision 8 over a previous revision 7 file.
  Changed cases in this task: EV-10, EV-43g and EV-53 give
  exit 2 for a named absent catalog or run_check path.
  EV-3 keeps the missing previous pin unchanged.
  Evidence: commit `f1fdc34` adds EV-158 to EV-167.
  It updates EV-10, EV-43g and EV-53 to the FR-20 rule.
  EV-10: the catalog seam and the run_check seam name a
  missing file. Each case exits 2.
  The unnamed catalog path keeps the stored identity.
  EV-43g: the flag and the seam name a missing run_check file.
  Each case exits 2.
  EV-53: a named missing catalog path exits 2.
  The unnamed catalog path keeps the stored identity.
  EV-3 keeps the named absent `--previous` pin unchanged.
  Fixtures: `previous-rev7.json` holds revision 7.
  Run records `xx-a-fr20-r1` and `xx-b-fr20-r1` give `default`.
  Run records `xh-a-fr20-r1` and `xl-b-fr20-r1` give high and low.
  The labeled fixture count is 89.
  F6 cases: EV-158 is the plain-route sticky-mark reproducer.
  EV-159 covers the FR-20 table.
  The table covers sticky marks and old suite revisions.
  It covers named, `default`, suffix-only and no-record efforts.
  It covers mixed efforts and all runs withdrawn.
  F9 case: EV-160 holds both totals arrays `[null]`.
  The row gets `counted: false` with reason `missing score`.
  F-C11 cases: EV-161 names each changed absent cell.
  EV-162 pins directory, empty, invalid, wrong top-level and
  null nested cells for each source in the FR-20 table.
  EV-163 pins the unnamed default absent results.
  F-C12 cases: EV-164 covers review score `NaN` and `1e309`.
  EV-165 covers each row of the FR-20 numeric fields table.
  The cases write source text with `NaN` and `1e309`.
  Each output parses as strict JSON in the cases.
  EV-166 pins `allow_nan=False` in the serializer.
  No source field outside the table publishes a number.
  The backstop is covered by the row-level cases only.
  Already satisfied at `f1fdc34`: EV-160, EV-162, EV-163 and
  EV-167 pass at HEAD. They pin the guard, the spot cells,
  the defaults and the revision rule.
  Sorted-list check: `python3 -I` read each new `toEqual`
  literal. Each literal is sorted.
- [x] 1.42 `f1fdc34` Red: Run the gate test file through `heavy-run.sh`,
  one file at a time. Save the logs under
  `measure/runs/bench_evidence_20261207/`. Record the exit
  code and the failing case names in this task.
  Owner role: mid-red.
  Evidence: the gate ran at `f1fdc34` through `heavy-run.sh`.
  Exit code is 1. Tests: 9 failed, 116 passed, 125 total.
  Failing cases: EV-10, EV-43g, EV-53, EV-158, EV-159, EV-161,
  EV-164, EV-165 and EV-166.
  Log: `measure/runs/bench_evidence_20261207/red-f1fdc34.log`.
  Green reran the same command before editing. It failed with the same
  nine cases. The targeted Green run then passed 125 of 125 checks.
- [x] 1.43 `242f64c` Green: Implement FR-20 in `harness/export-evidence.py`.
  Publish revision 8 from a clean detached worktree of the
  Green base.
  Use an explicit `--bench-commit` flag.
  Use `--runs-dir` at the real runs folder.
  Use `--outcomes-db` at the real `outcomes.sqlite`.
  The path is `~/.local/state/ra-quota/outcomes.sqlite`.
  Use `--requests` at the real request file.
  The path is `/home/daniebo/Desktop/advantage-pr/measure/reports/bench-requests.json`.
  Run the leak check (`harness/model-guide/leak-check.ts`) over
  the candidate.
  Commit the exporter as soon as the gate file passes.
  Commit the evidence file in its own commit after that commit.
  Make exactly one evidence-file commit for revision 8.
  Do not push anything.
  Owner role: jr-green.
  Evidence: exporter commit `9da2534` implements FR-20. Revision 8 is
  commit `242f64c`, created from a clean detached worktree. The export
  used `--bench-commit` `9da253446a79ae6409554deb78385202cdd56b1e`,
  revision 7 as `--previous`, the real runs directory, the real outcomes
  database, the live run_check database and the real request file.
  Export exit code: 0. Stderr:
  `outcomes: excluded decided runs: route_shape=1045 left_pick=1
  ran_on_differs=0 role_no_row=1327`.
  The leak check passed. No model ran and no network call was made.
  Revision 8 has 247 rows. Compared with revision 7, 245 rows are
  identical. The changed rows are row 122, gpt-6.2-sol high review
  real_work, and row 133, tinsel-alpha-free default tests real_work.
  Their new pass runs are 9017 and 9026 for gpt-6.2-sol, and 9021 and
  9046 for tinsel-alpha-free. No other row changed. The live request
  source now has 77 entries. Thirteen revision-7 request ids are absent
  from that source; no request ids were added. The top-level revision is
  8, and only `published_at` and `bench_commit` also changed.
  Pushed nothing.
- [x] 1.44 `242f64c` Green: Run the gate commands from the Test commands
  section through `heavy-run.sh`. Save the logs under
  `measure/runs/bench_evidence_20261207/`.
  Record the exit codes in this task. Owner role: jr-green.
  Record the FR-20 acceptance facts from the committed file.
  Every row equals revision 7 apart from `revision`,
  `published_at` and `bench_commit`.
  List each row changed by new live data with its cause.
  Report rows by role type and area.
  Report counted rows the same way.
  Report real effort in the allowed set the same way.
  Report `default`, unrecorded and dated rows the same way.
  Report requests answered by state (`scored`, `scheduled`,
  `skipped`).
  Write a proper Green role log in this task.
  The log name is `green-<sha>.log` under the runs folder.
  The log holds the exact `MEASURE_AGENT_RESULT` template.
  The status word is `complete`, `blocked` or `partial`.
  No other status word stands in that log.
  The log holds role, status, track and phase fields.
  The log holds commits and tests_run fields.
  The log holds files_changed and plan_updates fields.
  The log holds known_failures and handoff fields.
  The log ends with the whole line
  `END_MEASURE_AGENT_RESULT`.
  Evidence: gates ran through `heavy-run.sh`, one at a time. Targeted
  evidence-file gate: exit 0, 125 passed. `npm run test:meta:logic`:
  exit 1, 1337 passed and the known RA-24 failure. The
  `BENCH_TRACK=change` meta gate: exit 1, 1337 passed and the same
  known RA-24 failure. The schedule gate: exit 1, 286 passed and the
  19 known schedule failures. Logs:
  `green-p1i-meta-logic.log`,
  `green-p1i-meta-logic-track-change.log`, and
  `green-p1i-schedule.log`.
  FR-20 acceptance facts for revision 8, columns rows, counted, allowed
  real effort, default, unrecorded, dated:
  - acceptance batch 14, 0, 0, 0, 14, 0; real_work 26, 13, 13, 3, 10, 26.
  - build batch 51, 33, 0, 33, 18, 33; real_work 9, 0, 1, 6, 2, 9.
  - record batch 25, 0, 0, 0, 25, 0; real_work 4, 4, 2, 2, 0, 4.
  - review batch 20, 6, 4, 0, 16, 7; real_work 29, 26, 20, 6, 0, 29.
  - strategy batch 25, 0, 0, 0, 25, 0; real_work 3, 3, 3, 0, 0, 3.
  - tests batch 35, 16, 0, 16, 19, 16; real_work 6, 6, 3, 3, 0, 6.
  - All rows: 247, 107, 46, 69, 129, 133.
  Requests answered: 77; scored 0, scheduled 39, skipped 38.
  Scheduled reason: `next routine run` (39). Skip reason:
  `no batch path for this provider` (38).
  Role log: `measure/runs/bench_evidence_20261207/green-242f64c.log`.

## Phase 1j: Part A fix round 4 (review findings at e0cf57b)

Revision 9 adds the FR-21 rules.
It publishes before the re-run reviews of Phase 1b.
The Part A reviews at `e0cf57b` failed in part.
Review A failed on F6 and F10.
Review B passed at `e0cf57b` with nit F1.
Review C failed on F-C12 and F-C13.
Review C records F-C14 as a nit.
The review artifacts sit under
`measure/runs/bench_evidence_20261207/review-*-e0cf57b.*`.
Red block 2026-12-08 resolved by option A (orchestrator default).

Finding dispositions:

- F6 [Blocker] review-a: FIX (all-runs effort and eligibility
  for every batch row; single-entry rows included, FR-21).
- F10 [Blocker] review-a: FIX (first-defect precedence and
  finite aggregates for non-finite scores, FR-21).
- F-C12 [Blocker] review-c: FIX (the same numeric class;
  non-finite and malformed numeric values, FR-21).
- F-C13 [Blocker] review-c: FIX (single-entry batch rows can
  count mixed efforts after a withdrawal, FR-21).
- F-C14 [Nit] review-c: TECH DEBT (401-digit integers overflow
  `math.isfinite`; exit 1 keeps the last file; harden later).
- F1 [Nit] review-b: TECH DEBT (raw `run_id` joins `runs_dir`
  at exporter lines 67 and 125; reject a path separator and
  `..` later; no code in this round).

- [x] 1.45 `5c3a1ef` Red: Extend `harness/tests/meta/evidence-file.test.ts`
  with the FR-21 cases and fixtures. Owner role: mid-red.
  Generate the effort cases from the FR-21 effort table.
  Generate the cases from reproducer rows R-E-A1, R-E-A2,
  R-E-C1 and R-E-C2 in FR-21.
  Loop over the table rows in the test file.
  Run one assertion group for each table row.
  Put the row name in each failure message.
  Cover one source entry and several source entries per row.
  Build single-entry OLDREV rows with an old entry revision.
  Expect all runs withdrawn for each single-entry OLDREV row.
  Build several-entry OLDREV rows with one old entry.
  Expect only the runs of that entry withdrawn for those rows.
  Build the R-E-C2 one-withdrawn form with a sticky mark.
  Cover R-E-A1 with three default records and all runs withdrawn.
  Cover R-E-C1 on a plain benchmark route with sticky withdrawal.
  Generate the numeric cases from the FR-21 numeric tables.
  Loop over each named row in the combination table.
  Put the row name in each failure message.
  Build each row input with a fixture builder.
  Take each expected value from the FR-21 tables.
  Write `NaN`, `Infinity` and `1e309` as JSON text.
  Parse each output document as strict JSON in the cases.
  Update EV-159 to the FR-21 single-entry effort rule.
  Update EV-165 to the generated numeric loop.
  Update EV-165 published values to the FR-21 computed rule.
  Keep the EV-160 missing-score pin unchanged.
  Pin revision 9 over a previous revision 8 file.
  Evidence: commit `5c3a1ef` adds EV-168 and EV-169. It rewrites
  EV-159 as the FR-21 effort table loop (30 rows; one or several
  entries per row as the table states; benchmark.json and
  tracks.json sources; single-entry OLDREV rows built with an old
  entry revision and expect all runs withdrawn; several-entry
  OLDREV rows built with one old entry). It updates EV-165 to the
  FR-21 numeric loop (rows N-B1 to N-B9, N-T1, N-T2, N-R1, N-R2 in
  NaN and 1e309 forms, N-R3, N-P1, N-P2 and N-C1) and to the FR-21
  computed published values for repeats.n, repeats.median and
  repeats.worst (benchmark n 2, worst 88, median 89; tracks n 2,
  worst 80, median 84) and for non-finite run scores (n 0, worst
  and median null). EV-160 keeps its pin unchanged (n 2 for
  `[null, null]`). EV-168 pins R-E-A1 with three default records
  and all runs withdrawn, R-E-C1 on a plain benchmark route with
  sticky withdrawal, R-E-A2 on tracks-two-arms runs, and R-E-C2 in
  old-revision and sticky forms. EV-169 pins revision 9 over
  `previous-rev8.json`. The JSON fixture count label is now 90.
  Sorted-list check: `python3 -I` parsed each fixture. Each new
  sorted literal sorts to itself.
  Already satisfied at `5c3a1ef`: EV-160 and EV-169 pass at HEAD.
  In EV-159, 84 of 96 row-form-source combinations pass at HEAD;
  the 12 failing combinations are named in task 1.46. In EV-165,
  rows N-B9, N-R3 and N-C1 pass at HEAD. In EV-168, the R-E-C2
  sticky form passes at HEAD.
- [x] 1.46 `5c3a1ef` Red: Run the gate test file through `heavy-run.sh`,
  one file at a time. Save the logs under
  `measure/runs/bench_evidence_20261207/`. Record the exit
  code and the failing case names in this task.
  Owner role: mid-red.
  Each failing case names a FR-21 row or a changed EV case.
  Evidence: the gate ran at `5c3a1ef` through `heavy-run.sh`.
  Exit code is 1. Tests: 3 failed, 124 passed, 127 total.
  Failing cases: EV-159, EV-165 and EV-168. EV-159 fails on 12
  combinations: E-DEF-OLDREV-1 and E-DEF-ALLWD in one-entry
  benchmark and tracks forms (effort unrecorded, not default);
  E-MIXHL-STICKY and E-MIXDEF-STICKY in one-entry benchmark and
  tracks forms (a withdrawn effort counts); E-MIXHL-ALLWD and
  E-MIXDEF-ALLWD in several-entry benchmark and tracks forms
  (reason mixed run effort, not all runs withdrawn). EV-165
  fails on the benchmark and tracks non-finite run-score counts
  and on rows N-B1, N-B2, N-B3, N-B4, N-B5, N-B6, N-B7, N-B8,
  N-T1, N-T2, N-R1, N-R2-NaN, N-R2-1e309, N-P1 and N-P2. EV-168
  fails on R-E-A1 (effort), R-E-C1 (effort), R-E-A2 (effort) and
  R-E-C2-oldrev (effort). No case fails on a fixture fault or a
  syntax fault. Log:
  `measure/runs/bench_evidence_20261207/red-p1j-evidence-file.log`.
  Retry record (r3, Mid Red retry after the blocked Green
  attempt): commit `2dbe9f1` fixed two Red literals. EV-103 now
  expects effort `low` for the withdrawn run record that gives
  `low`. The EV-165 run-score cases now use one-run entries, so
  `n` 0 stays right. Commits `822d305` and `4b534ec` hold the
  retry logs. The file `green-p1j-blocked.log` belongs to the
  blocked Green attempt (HEAD `234f784`), not to the final
  result.
- [x] 1.47 `92f745b` Green: Implement FR-21 in `harness/export-evidence.py`.
  Use one effort function for every suite and group size.
  Use one aggregate function over finite live scores.
  Apply the first-defect order and the published null rule.
  Publish revision 9 from a clean detached worktree of the
  Green base.
  Use an explicit `--bench-commit` flag.
  Use `--runs-dir` at the real runs folder.
  Use `--outcomes-db` at the real `outcomes.sqlite`.
  The path is `~/.local/state/ra-quota/outcomes.sqlite`.
  Use `--requests` at the real request file.
  The path is `/home/daniebo/Desktop/advantage-pr/measure/reports/bench-requests.json`.
  Run the leak check (`harness/model-guide/leak-check.ts`) over
  the candidate.
  Commit the exporter as soon as the gate file passes.
  Commit the evidence file in its own commit after that commit.
  Make exactly one evidence-file commit for revision 9.
  Do not push anything.
  Owner role: jr-green.
  Evidence: exporter commit `92f745b` on main. The gate file
  passed after the Red retry: exit 0, 127 checks, PASS=127,
  FAIL=0 (log `green-p1j-evidence-file.log`).
  Exporter change: one all-runs effort function (`all_run_efforts`
  and `resolve_effort`), one `set_batch_state` (first defect, then
  all runs withdrawn, then mixed run effort), one `run_aggregate`
  over finite live scores, field-order defect checks for
  benchmark, tracks and review, and null for each non-finite
  real-work count with null derived round fields.
  Revision 9: commit `e68a12f` on main holds
  `docs/assets/data/evidence.json` (revision 9, previous revision
  8 at `242f64c`). A clean detached worktree of `92f745b` made the
  file with `--bench-commit 92f745b8f6060821c929d7d2e3920bb8f18740c2`,
  the real runs folder, the real `outcomes.sqlite`, the real
  request file and the live run_check database. Exit 0. Stderr is
  `outcomes: excluded decided runs: route_shape=1056 left_pick=1
  ran_on_differs=0 role_no_row=1376` in `green-p1j-export.log`.
  The leak check (`model-guide/leak-check.ts`) exited 0 over the
  candidate and over the committed file. Nothing was pushed.
  The earlier file `green-p1j-blocked.log` and the patch
  `green-p1j-wip.patch` belong to the blocked attempt.
- [x] 1.48 `e68a12f` Green: Run the gate commands from the Test commands
  section through `heavy-run.sh`. Save the logs under
  `measure/runs/bench_evidence_20261207/`.
  Record the exit codes in this task. Owner role: jr-green.
  Record the FR-21 acceptance facts from the committed file.
  Compare revision 9 with revision 8 row by row.
  Each row equals revision 8 apart from revision,
  `published_at` and `bench_commit`.
  List each row changed by new live data with its cause.
  Report rows by role type and area.
  Report rows, counted, real effort in the allowed set,
  `default`, unrecorded and dated rows the same way.
  Report requests by state.
  Write a proper Green role log in this task.
  The log name is `green-<sha>.log` under the runs folder.
  The log holds the exact `MEASURE_AGENT_RESULT` template.
  The status word is `complete`, `blocked` or `partial`.
  No other status word stands in that log.
  The log holds role, status, track and phase fields.
  The log holds commits and tests_run fields.
  The log holds files_changed and plan_updates fields.
  The log holds known_failures and handoff fields.
  The log ends with the whole line
  `END_MEASURE_AGENT_RESULT`.
  Evidence (gates through `heavy-run.sh`, one at a time, cwd
  `harness`, `TMPDIR=/tmp/pg-green`; logs under
  `measure/runs/bench_evidence_20261207/`):
  - Gate file `tests/meta/evidence-file.test.ts`: exit 0, PASS=127,
    FAIL=0 (`green-p1j-evidence-file.log`).
  - `npm run test:meta:logic`: exit 1. Tests: 1 failed, 1339
    passed (1340). Files: 1 failed, 61 passed (62). The one failure
    is the known unrelated go_catalog RA-24 case
    ("keeps the preflight running when the served-file seam is
    absent", `tests/meta/go-catalog-run-wiring.test.ts`).
    The evidence-file gate shows PASS=127, FAIL=0 in this run
    (`green-p1j-meta-logic.log`).
  - `BENCH_TRACK=change npm run test:meta:logic`: exit 1. The same
    1 failed, 1339 passed (1340), the same go_catalog RA-24 case
    (`green-p1j-meta-logic-track-change.log`).
  - `BENCH_META=1 npx vitest run schedule-tests --maxWorkers=1`:
    exit 1. Tests: 19 failed, 286 passed (305). Files: 5 failed,
    19 passed (24). These are the 19 known schedule reds
    (`green-p1j-schedule.log`).
  Acceptance facts from the committed file `e68a12f` (python3 -I
  read-only check; 247 rows, equal to revision 8):
  - Rows by role type and area: rows, counted, real effort
    (high, medium, low, xhigh), `default`, unrecorded, dated.
    acceptance batch: 14, 0, 0, 0, 14, 0.
    acceptance real_work: 26, 13, 13, 3, 10, 26.
    build batch: 51, 33, 0, 33, 18, 33.
    build real_work: 9, 0, 1, 6, 2, 9.
    record batch: 24, 0, 0, 0, 24, 0.
    record real_work: 5, 5, 2, 3, 0, 5.
    review batch: 20, 6, 4, 0, 16, 7.
    review real_work: 29, 26, 20, 6, 0, 29.
    strategy batch: 24, 0, 0, 0, 24, 0.
    strategy real_work: 4, 4, 3, 1, 0, 4.
    tests batch: 35, 16, 0, 16, 19, 16.
    tests real_work: 6, 6, 3, 3, 0, 6.
    Totals: 247 rows, 109 counted. Effort values over all rows:
    unrecorded 127, `default` 71, high 44, xhigh 2, max 2,
    thinking 1. The `max` and `thinking` rows are outside the
    allowed set.
  - Revision 9 against revision 8 (row identity: key, role type,
    area, suite, effort, routes): top-level fields equal apart
    from `revision` (8 to 9), `published_at` and `bench_commit`.
    `suites`, `requests`, `ratings` and `real_work_filter` are
    equal. 237 of 247 rows are identical. All 168 batch rows that
    exist in both files are identical. The 10 other rows differ
    only through new live data:
    - 8 real_work rows hold new decided outcome runs and new
      run_check results since `242f64c` (fields decided, pass,
      fail, pass_rate, runs_checked, runs_unchecked, and for 4
      review rows window and evidence_date): minimax-m3.1-flash
      review (decided 138 to 143), kimi-for-coding review (155 to
      163), muse-spark-1.3-contributor tests (266 to 269),
      gpt-6.2-sol review (633 to 668), mimo-v2.6-flash-free review
      (18 to 19), opus review (42 to 44), sonnet review (90 to 98),
      tinsel-alpha-free tests (13 to 21). Each row holds pass plus
      fail equal to decided.
    - 2 batch coverage rows with reason `no evidence`
      (minimax-m3.1-flash strategy and tinsel-alpha-free record)
      are replaced by 2 new real_work rows. The new rows hold 10
      and 17 decided runs from the outcomes database.
    - No request-file change and no exporter-rule change shows in
      any row. FR-21 changes no revision 8 batch row.
  - Requests by state: 77 requests. scheduled 39 (reason
    `next routine run`), skipped 38 (reason `no batch path for
    this provider`). Equal to revision 8.
  - Role log: `measure/runs/bench_evidence_20261207/green-e68a12f.log`.

## Phase 1k: Part A hardening round (open findings at a308268 and 3c66bc9)

Exporter commit `cc8a47e` adds the FR-22 rules.
The export returned exit 3, so revision 9 stays published.
The PM decision of 2026-12-08 preserves FR-12 exit 3.
The PM decision of 2026-12-08 04:45 ICT orders the fixes.
That decision reverses the orchestrator default of 2026-12-08.
The review artifacts sit under
`measure/runs/bench_evidence_20261207/review-*-a308268.*`.
The adversarial artifacts sit under
`measure/runs/bench_evidence_20261207/adversarial-3c66bc9.*`.
The replay script sits at
`harness/tests/meta/adversarial/evidence_replay.py`.

Finding dispositions:

- F6 [Blocker] review-a: FIX (route suffix effort source, FR-22 S3).
- F10 [Blocker] review-a: FIX (first-defect order and derived
  nulls, FR-22 S1 and S2).
- F-B1 [Blocker] review-b: FIX (usage tokens, FR-22 S1).
- F-C12 [Blocker] review-c: FIX (first-defect order and derived
  nulls, FR-22 S2).
- F-C15 [Blocker] review-c: FIX (usage tokens, FR-22 S1).
- F1 [Blocker] adversarial: FIX (one run per run id on regrade,
  FR-22 S4).
- F2 [Blocker] adversarial: FIX (request match on the full model
  key, FR-22 S5).
- F3 [Blocker] adversarial: FIX (coverage on model key and
  canonical id, FR-22 S6).
- F4 [Blocker] adversarial: FIX (legacy and outcome rows on one
  identity, FR-22 S7).
- F5 [Blocker] adversarial: FIX (UTC date of `started_at`,
  FR-22 S8).

Orchestrator default for S7:

- The S7 duplicate-identity rule is an orchestrator default.
- The PM may reverse the S7 rule.
- No other S1 to S8 rule needs a PM decision in this round.

- [x] 1.50 `1358c26` Red: Extend `harness/tests/meta/evidence-file.test.ts`
  with the FR-22 cases and fixtures. Owner role: mid-red.
  Generate the S1 cases from the S1 tables.
  Loop over each value kind and each usage field.
  Loop over each combination row in the S1 table.
  Write `NaN`, `Infinity` and `1e309` as JSON text.
  Generate the S2 cases from the S2 field tables.
  Loop over each source table row.
  Cover missing, null, wrong type and non-finite defects.
  Cover the derived field table for each field row.
  Cover R-S2-1 to R-S2-6 from FR-22 verbatim.
  Generate the S3 cases from the S3 table.
  Cover each suffix kind and each record kind.
  Cover the `#default` suffix reproducer from F6.
  Generate the S4 cases from the S4 table.
  Cover R-S4-1 to R-S4-10 from FR-22.
  Cover one entry and two entries for one run id.
  Generate the S5 cases from the S5 table.
  Cover R-S5-1 to R-S5-8 from FR-22.
  Cover the `family-a/sibling` and `family-b/sibling` pair.
  Generate the S6 cases from the S6 table.
  Cover R-S6-1 to R-S6-5 from FR-22.
  Cover canonical ids `lab/a` and `lab/b` under one key.
  Update the coverage case to key on canonical id.
  Generate the S7 cases from the S7 table.
  Cover R-S7-1 to R-S7-8 from FR-22.
  Keep the EV-127 legacy tests row pin.
  Generate the S8 cases from the S8 table.
  Cover R-S8-1 to R-S8-12 from FR-22.
  Cover the `bad_started_at` tally label in the cases.
  Put the row name in each failure message.
  Take each expected value from the FR-22 tables.
  Parse each output document as strict JSON in the cases.
  Pin revision 10 over a previous revision 9 file.
  Keep fixture copies only in each case.
  Run no model and no network call in each case.
  Evidence: 1358c26baea71cbffb43e39b9be6df5d8e35655a (test file and
  fixtures). New cases are EV-170 to EV-179. Each case loops its FR-22
  table as a data array. Each failure message names its table row.
  EV-170 loops S1 usage values by field and the S1 combinations.
  EV-171 loops the S2 benchmark and tracks field tables, run scores,
  and R-S2-6. EV-172 loops the S2 review, producer, checker, and
  derived tables and R-S2-1 to R-S2-5. EV-173 loops the S3 suffix by
  record table and the F6 `#default` reproducer. EV-174 loops R-S4-1
  to R-S4-10 and ADV-F1a and ADV-F1b. EV-175 loops R-S5-1 to R-S5-8
  and ADV-F2. EV-176 loops R-S6-1 to R-S6-5 and ADV-F3. EV-177 loops
  R-S7-1 to R-S7-8, ADV-F4, and the EV-127 legacy pin. EV-178 loops
  R-S8-1 to R-S8-12, instant window order, the bad-started tally, the
  under-floor group, and ADV-F5. EV-179 pins revision 10 over the
  fixture `previous-rev9.json` at revision 9. The JSON fixture count
  label is now 91.
  Changed cases: EV-62 variants A and B and the EV-148 PM reason now
  expect `unknown model key` under the S5 full-key rule. EV-50 gains
  canonical-id coverage asserts; its 36-cell grid count stays. EV-127
  stays unchanged and passes, per S7. No other case changes.
  R-S7-7 note: a build outcome row cannot exist under the FR-15 role
  map, so no fixture gives a build order defect with a colliding
  outcome row. The row uses a tests producer with order-shaped
  numbers, and R-S7-7b pins duplicate-wins over the floor reason.
  Pins at this HEAD: EV-170 finite, zero, and non-finite token kinds,
  combination C2, and C6a to C6c; EV-171 all rows except bool
  fixture_revision in both sources and R-S2-6; EV-172 all review
  rows; EV-173 all rows except R-S3-default-recordMissing-F6;
  EV-174 R-S4-1, R-S4-2, R-S4-6, R-S4-7, R-S4-9, and R-S4-9b; EV-175
  R-S5-1, R-S5-2, R-S5-3, R-S5-7, and R-S5-8; EV-176 R-S6-1, R-S6-3,
  and R-S6-4; EV-177 EV-127-pin and R-S7-1 to R-S7-5 and R-S7-8;
  EV-178 R-S8-1, R-S8-3, R-S8-5, R-S8-6, and R-S8-7; EV-179.
- [x] 1.51 `1358c26` Red: Run the gate test file through `heavy-run.sh`,
  one file at a time. Save the logs under
  `measure/runs/bench_evidence_20261207/`.
  Record the exit code and the failing case names in this task.
  Owner role: mid-red.
  Each failing case names a FR-22 table row.
  Evidence: 1358c26baea71cbffb43e39b9be6df5d8e35655a. Red exit code: 1.
  The summary is 11 failed, 126 passed, 137 total. The failing cases
  are EV-62, EV-148, and EV-170 to EV-178. EV-170 fails on 36 S1 rows.
  EV-171 fails on bool fixture_revision in both sources and R-S2-6.
  EV-172 fails on one internal error from a bool producer pass value;
  its review rows pass. EV-173 fails on R-S3-default-recordMissing-F6.
  EV-174 fails on R-S4-3, ADV-F1a, R-S4-3last, R-S4-4, R-S4-5,
  ADV-F1b, R-S4-8, and R-S4-10. EV-175 fails on R-S5-4, R-S5-5,
  R-S5-6, and ADV-F2. EV-176 fails on R-S6-2 and R-S6-5-ADV-F3.
  EV-177 fails on R-S7-6, ADV-F4, R-S7-7, and R-S7-7b. EV-178 fails
  on R-S8-2, R-S8-4, R-S8-8 to R-S8-12, the bad-started tally, window
  order, the under-floor group, and ADV-F5. Each case fails on a
  counted value, a reason, a token, an effort, a run list, a request
  state, a coverage cell, a date, or the EV-172 internal error. No
  case fails on a fixture fault or a syntax fault. This task stays
  `[~]` until Green starts. Log:
  measure/runs/bench_evidence_20261207/red-p1k-evidence-file.log.
- [x] 1.52 `cc8a47e` Green: Implement FR-22 in
  `harness/export-evidence.py`.
  Evidence: exporter commit `cc8a47e` is on `main`.
  The targeted gate passed: exit 0, 137 passed.
  The clean detached export used an explicit `--bench-commit`, the
  committed revision 9 as `--previous`, the real runs folder,
  `outcomes.sqlite`, run_check database and request file.
  The export returned exit 3 with `no content change: the evidence file is current`.
  The read-only export check wrote no candidate file.
  FR-12 exit 3 is preserved by orchestrator decision option A.
  The sentence is: exit 3, no content change, revision 9 stays published (orchestrator decision option A).
  No revision 10 file was published.
  No evidence-file commit was made.
  No leak check was needed because no candidate was written.
  Do not push anything.
  Owner role: jr-green.
- [x] 1.53 `cc8a47e` Green: Run the Phase 1 gates through
  `heavy-run.sh`. Logs are under
  `measure/runs/bench_evidence_20261207/`. Owner role: jr-green.
  Gate exits: evidence-file test 0 (137 passed); `npm run
  test:meta:logic` 1; `BENCH_TRACK=change npm run
  test:meta:logic` 1; schedule tests 1 (19 known failures).
  Both aggregate runs had 1 failed and 61 passed files, with 1,349
  passed and 1 failed tests. The only failure was the known go_catalog
  RA-24 run-wiring case. Schedule tests had 19 failed and 286 passed
  cases across 5 failed and 19 passed files. These are the 19 known
  schedule failures. No new test failure was found.
  Export dry run exit 3 confirms the exporter document equals revision 9
  apart from `revision`, `published_at` and `bench_commit`.
  The dry run wrote no candidate. Revision 9 remains published.
  The current request input has 77 requests and no
  `subq-savant-1.4` model key. Revision 9 has no subq answer.
  The S5 exact-key behavior therefore changes no current request answer.
  No live row is affected by FR-22 S1 to S8.
  Acceptance facts from committed revision 9:
  - acceptance batch: 14 rows, 0 counted; effort unrecorded 14; 0 dated.
  - acceptance real_work: 26 rows, 13 counted; high 13, default 3,
    unrecorded 10; 26 dated.
  - build batch: 51 rows, 33 counted; default 33, unrecorded 18;
    33 dated.
  - build real_work: 9 rows, 0 counted; high 1, default 6,
    unrecorded 2; 9 dated.
  - record batch: 24 rows, 0 counted; unrecorded 24; 0 dated.
  - record real_work: 5 rows, 5 counted; high 2, default 3; 5 dated.
  - review batch: 20 rows, 6 counted; high 4, unrecorded 16;
    7 dated.
  - review real_work: 29 rows, 26 counted; high 19, xhigh 1,
    default 6; 29 dated.
  - strategy batch: 24 rows, 0 counted; unrecorded 24; 0 dated.
  - strategy real_work: 4 rows, 4 counted; high 2, xhigh 1,
    default 1; 4 dated.
  - tests batch: 35 rows, 16 counted; default 16, unrecorded 19;
    16 dated.
  - tests real_work: 6 rows, 6 counted; high 3, default 3; 6 dated.
  - The only effort values outside the allowed set are `max` 2 and
    `thinking` 1, both in review real_work.
  Requests by state: 77 total; scheduled 39; skipped 38.
  FR-22 changes tested: S1 usage tokens; S2 defect ordering and derived
  nulls; S3 effort suffixes; S4 run-id deduplication; S5 exact model
  keys; S6 coverage identity; S7 legacy/outcome identity; S8 UTC dates.
  No live row affected.
  The role log is
  `measure/runs/bench_evidence_20261207/green-cc8a47e.log`.
  It uses the exact `MEASURE_AGENT_RESULT` template and ends with
  `END_MEASURE_AGENT_RESULT`.

## Phase 1l: Part A final fix round (findings at fa7a630)

The PM decision of 2026-12-08 04:45 ICT fixes the classes below.
The orchestrator default orders one last fix round for all items.
No new fix round starts for reviewer findings after this round.
A later finding starts a round only on a live input fault.
A later hypothetical finding goes to `measure/tech-debt.md`.
The next re-review is a closure check on the listed findings.
The closure check also covers the live file.
The review artifacts sit under
`measure/runs/bench_evidence_20261207/*-fa7a630.*`.
Commit `724972c` holds the four audit records.
The replay script sits at
`harness/tests/meta/adversarial/evidence_replay2.py`.
Commit `724972c` holds that script.

Finding dispositions:

- F11 [Blocker] review-a: FIX (score rule before state, FR-23 T1).
- F-C16 [Blocker] review-c: FIX (score rule before state, FR-23 T1).
- F1 [Blocker] adversarial: FIX (permutation matrix, FR-23 T1).
- F12 [Blocker] review-a: FIX (one run per pass id, FR-23 T2).
- F-C18 [Nit] review-c: FIX (one run per pass id, FR-23 T2).
- F6 [Blocker] adversarial: FIX (one aggregate function, FR-23 T2).
- F13 [Blocker] review-a: FIX (full key batch path, FR-23 T3).
- F-C17 [Nit] review-c: FIX (full key batch path, FR-23 T3).
- F2 [Blocker] adversarial: FIX (full key request match, FR-23 T3).
- F7 [Blocker] adversarial: FIX (routed keys only, FR-23 T3).
- F14 [Blocker] review-a: FIX (object and list tokens, FR-23 T4).
- F15 [Nit] review-a: FIX (revision numbers in Phase 1b below).
- F-C19 [Nit] review-c: FIX (Green role log form in task 1.57).

Revision note (F15):

- The live file is revision 9 at `fa7a630`.
- Phase 1k published no revision.
- The tests-repeats revision reads 10 on the exit 3 path.
- A Phase 1l publish of revision 10 moves that revision to 11.
- Phase 1b text now states the two numbers apart.
- Phase 1b calls the pushed file the last published revision.

Role log note (F-C19):

- Green writes the Phase 1l role log last.
- The last commit before the log commit holds the Green code.
- The log uses exactly the template fields.
- Green adds no provenance field before the commits field.
- resulting_head names the last commit before the log commit.

- [x] 1.54 `c4e62ee` Red: Extend `harness/tests/meta/evidence-file.test.ts`
  with the FR-23 cases and fixtures. Owner role: mid-red.
  Generate the T1 cases from the T1 table.
  Loop over each T1 row in the table.
  Cover R-T1-1 to R-T1-37 with the named reproducers A-F11,
  C-F16 and the `evidence_replay2.py:55` matrix cells.
  Cover one entry and two entries in each source kind.
  Cover the sticky mark and the old-revision rows.
  Generate the T2 cases from the T2 table.
  Loop over each pass list in source order.
  Cover R-T2-1 to R-T2-15 with A-F12 and adversarial F6.
  Cover entry order in each two-entry row.
  Generate the T3 cases from the T3 table.
  Loop over each requested key and routed route set.
  Cover R-T3-1 to R-T3-12 with A-F13, C-F17 and adversarial F7.
  Cover the B-F4 historical-route row R-T3-6.
  Generate the T4 cases from the T4 tables.
  Loop over each usage field and each value kind row.
  Cover the object and list rows in the S1 insert.
  Put the table row name in each failure message.
  Take each expected value from the FR-23 tables.
  Parse each output document as strict JSON in the cases.
  Pin a publish over the fixture revision 9 file.
  Keep fixture copies only in each case.
  Run no model and no network call in each case.
  Evidence: commit `c4e62ee` adds EV-180 to EV-184 at the end of
  `harness/tests/meta/evidence-file.test.ts`.
  No fixture file under `harness/tests/meta/fixtures/evidence/` changed.
  Each case builds its inputs in a scratch folder.
  EV-180 loops over R-T1-1 to R-T1-37 in one data array.
  Benchmark entries hold `sources.regrade` apart from `sources.agent`
  for a regraded occurrence. Tracks occurrences stay plain.
  Run ids hold no fixture run record.
  Route suffix `#high` agrees with the row effort in each case.
  Each one-entry run list matches its totals list length.
  EV-180 fails at Red on R-T1-2, R-T1-6, R-T1-8, R-T1-29, R-T1-30,
  R-T1-35 and R-T1-36.
  The other 30 T1 rows pass at Red as pins.
  EV-181 loops over R-T2-1 to R-T2-15 in source order.
  EV-181 fails at Red on R-T2-1, R-T2-2, R-T2-4, R-T2-5, R-T2-9,
  R-T2-10, R-T2-11 and R-T2-12.
  R-T2-3, R-T2-6, R-T2-7, R-T2-8, R-T2-13, R-T2-14 and R-T2-15
  pass at Red as pins.
  EV-182 loops over R-T3-1 to R-T3-12.
  R-T3-12 runs as count, date, effort and role subcases.
  The R-T3-7 catalog holds the table entry in bare key form and in
  provider-qualified form, each with `go` true.
  EV-182 fails at Red on R-T3-1, R-T3-4, R-T3-5 and R-T3-8.
  R-T3-2, R-T3-3, R-T3-6, R-T3-7, R-T3-9, R-T3-10, R-T3-11 and the
  four R-T3-12 subcases pass at Red as pins.
  EV-183 loops over each usage field and the object and list kinds.
  The object kinds are `{}` and `{"x": 1}`.
  The list kinds are `[]` and `[12]`.
  EV-183 adds the two T4 combination rows.
  All 18 EV-183 rows fail at Red on the reason only.
  The current reason reads `invalid usage`.
  The table reason reads `missing usage`.
  EV-184 pins revision 10 over `previous-rev9.json`.
  EV-184 passes at Red as a pin.
  No old case changed its expectation in commit `c4e62ee`.
  EV-62 and EV-148 keep the `unknown model key` pin.
  FR-23 T3 keeps that outcome for the subq request.
  EV-170 stays unchanged.
  EV-183 covers the two inserted S1 kind rows.
  EV-174 stays unchanged.
  FR-23 T1 keeps the single-occurrence cells of R-S4-1, R-S4-2,
  R-S4-9 and R-S4-10.
  EV-175 stays unchanged.
  FR-23 T3 restates R-S5-1 to R-S5-8 with the same outcomes.
- [x] 1.55 `c4e62ee` Red: Run the gate test file through `heavy-run.sh`,
  one file at a time. Save the logs under
  `measure/runs/bench_evidence_20261207/`.
  Record the exit code and the failing case names in this task.
  Each failing case names a FR-23 table row.
  Owner role: mid-red.
  Evidence: exit code 1.
  The summary is 4 failed, 138 passed, 142 total.
  The failing cases are EV-180, EV-181, EV-182 and EV-183.
  EV-180 fails on R-T1-2, R-T1-6, R-T1-8, R-T1-29, R-T1-30,
  R-T1-35 and R-T1-36.
  EV-181 fails on R-T2-1, R-T2-2, R-T2-4, R-T2-5, R-T2-9, R-T2-10,
  R-T2-11 and R-T2-12.
  EV-182 fails on R-T3-1, R-T3-4, R-T3-5 and R-T3-8.
  EV-183 fails on all 16 field and kind rows and both combination
  rows, each on `invalid usage` in place of `missing usage`.
  EV-184 and all 137 earlier cases pass.
  The log sits at
  `measure/runs/bench_evidence_20261207/red-p1l-evidence-file.log`.
   Green rerun at `a2a4138`: exit code 1; 4 failed, 138 passed, 142 total.
   Failing cases: EV-180, EV-181, EV-182 and EV-183, with the same row
   failures listed above. The run used the Phase 1l command through
   `heavy-run.sh`.
- [x] 1.56 `2d85d8b` Green: Implement FR-23 in `harness/export-evidence.py`.
  Commit the Green work on `main`.
  Run the exporter on the live inputs.
  Exit 3 publishes no revision and revision 9 stays published.
  A live-row change publishes the next revision 10.
  A publish changes a row only in a T1 to T4 class on that path.
  T1 rows may change in batch and review run lists.
  T2 rows may change in review aggregates, dates and floors.
  T3 rows may change in request answers only.
  T4 rows may change in usage tokens and counted values.
  Do not push anything.
  Owner role: jr-green.
- [x] 1.57 `2d85d8b` Green: Run the Phase 1 gates through
  `heavy-run.sh`. Logs are under
  `measure/runs/bench_evidence_20261207/`. Owner role: jr-green.
  Record each gate exit and each failing case name in this task.
  State the exporter outcome on the live inputs in this task.
  State exit 3 and revision 9 on the no-publish path.
  State each changed row with its T-number cause on a publish.
  State each row changed by new live data with that cause.
  Report rows by role type and area for the published revision.
  Report rows, counted, real effort, `default`, unrecorded
  and dated rows in that report.
  Report requests by state in that report.
  Write the role log last with exactly the template fields.
  resulting_head names the last commit before the log commit.
  Do not push anything.
  Evidence commits: implementation `a03e843`, integration fix
  `2d85d8b`. Live export on a clean detached worktree at `2d85d8b`
  exited 3 with “no content change: the evidence file is current”.
  The exit-3 invocation wrote no candidate. Revision 9 stays published;
  no row changed.
  T1, T2, T3 and T4 did not affect live rows or request answers.
  The tests-repeats revision stays 10.
  The baseline comparison gates all exited 0: G-META-1 reported
  `files=62 tests=1355 failed=1 known_red=3 new_red=0`;
  G-META-2 reported the same counts; PROJECT_CHECKS reported
  `files=28 tests=495 failed=35 known_red=35 new_red=0`.
  The known meta failure was
  `go-catalog-run-wiring.test.ts::run.sh Go preflight wiring keeps the preflight running when the served-file seam is absent`.
  The known PROJECT_CHECKS failures were `real-work.test.ts` DS4–DS13,
  DS25, both DS26 cases, both DS17 cases and RA-4;
  `daily-heavy-steps.test.ts` H5–H7; `daily-publish-label.test.ts`
  L1–L5; `daily-publish-notice.test.ts` N1, N3–N5, N7, N9 and N14;
  `daily-schedule.test.ts` 6.4.2, 6.4.14 and 6.4.11;
  `opencode-host-isolation.test.ts` FR-7.
  The direct schedule run reported 19 failed and 286 passed of 305.
  The Phase 1 lint command exited 0. The targeted file exited 0:
  142 passed, 0 failed.
  Published revision 9 facts (rows, counted, high, medium, low,
  xhigh, default, unrecorded, dated):
  acceptance batch 14,0,0,0,0,0,0,14,0; acceptance real_work
  26,13,13,0,0,0,3,10,26; build batch 51,33,0,0,0,0,33,18,33;
  build real_work 9,0,1,0,0,0,6,2,9; record batch
  24,0,0,0,0,0,0,24,0; record real_work 5,5,2,0,0,0,3,0,5;
  review batch 20,6,4,0,0,0,0,16,7; review real_work
  29,26,19,0,0,1,6,0,29; strategy batch 24,0,0,0,0,0,0,24,0;
  strategy real_work 4,4,2,0,0,1,1,0,4; tests batch
  35,16,0,0,0,0,16,19,16; tests real_work 6,6,3,0,0,0,3,0,6.
  Requests: 77 total; 39 scheduled; 38 skipped. All 38 skipped
  requests had reason `no batch path for this provider`.
  New files: `green-p1l-evidence-file.log`,
  `green-p1l-meta-logic.log`, `green-p1l-meta-logic-change.log`,
  `green-p1l-project-checks.log`; the existing export tally is
  `green-p1l-export.log`.

## Phase 1b: Part A reviews, acceptance and publication (Part A, due 2026-12-09) [checkpoint: 6d2b7a0]

Tasks 1.10 to 1.14 re-run as a closure check on the HEAD after
task 1.57, not to 9255df7. The closure check covers the FR-23
findings and the live file. Task 1.7p pushes the last revision.
The live file is revision 9. Phase 1k published no revision.
Phase 1l publishes revision 10 only on a live-row change.
The tests-repeats revision reads 10 on the exit 3 path.
A Phase 2c publish moves the tests-repeats revision to 11.

### Part A review result (final) (2026-12-08)

- Reviews A, B and C at `a308268` first failed with findings.
- The adversarial pass at `3c66bc9` first failed with findings F1 to F5.
- The PM decision of 2026-12-08 04:45 ICT required the fixes.
- Phase 1k and Phase 1l delivered the fixes.
- No accepted-risk entry remains for the FR-20 classes.
- Tasks 1.14, 1.7p and 1.15 stay open.

- [x] 1.10 Review A. Check the file shape, row identity, the count rule, `3b46e5f`
  and the batch rows against spec FR-1 to FR-3. Owner role: review-a.
  Review A PASS at the closure check `9ca1945` after fix rounds. The
  first review at `b9907f1` failed, and the re-reviews at `0a0bcf9`,
  `bc76629`, `e0cf57b`, `a308268` and `fa7a630` failed with findings
  that the rounds fixed.
- [x] 1.11 Review B. Check real-work rows, coverage, requests, and ratings `3b46e5f`
  against spec FR-4 to FR-8 and FR-12. Owner role: review-b.
  Review B PASS at the closure check `9ca1945`.
- [x] 1.12 Review C. Check the exporter wiring: sources read, atomic `3b46e5f`
  publication, no live file and no network in tests, and the `npm run
  test:meta:logic` and schedule-tests gate membership of each added or
  changed test file. Owner role: review-c.
  Review C product checks PASS at the closure check `9ca1945`.
  F-C19 closed by 5ffea2e.
- [x] 1.13 Adversarial. Try to make the file look complete while it hides a `3b46e5f`
  gap: a merged identity, a carried stale score, a filled gap from a nearby
  model, an averaged cross-suite row, a test-writing score published as
  build, a cost in a rating. Owner role: adversarial-testing.
  Adversarial closure PASS at `9ca1945` (F1 to F7 closed; F8 nit in
  tech debt).
- [x] 1.14 `fa9c543` Phase acceptance. Check "Phase 1: Evidence file version 1 (Part
  A, due 2026-12-09)" against the spec and the plan. Run the three gate
  commands from the Test commands section. Owner role: phase-acceptance.
  Phase acceptance PASS at c6fda31 (gates: gate file 142 passed; G-META-1, G-META-2 and PROJECT_CHECKS compares new_red 0; lint, leak check, blob check exit 0); Nit F1 recorded.
- [x] 1.7p `6d2b7a0` Publish. Push local `main` with the last published
  revision of `docs/assets/data/evidence.json` (revision 9 on
  the Phase 1l exit 3 path; revision 10 only if Phase 1l
  publishes it) after tasks 1.10 to 1.14 pass. Owner:
  orchestrator through a one-off coder session with the PM card as
  authorization. Record the pushed range and `git rev-parse origin/main`.
  Evidence: pushed range 9f4ff1f..6d2b7a0, 148 commits, push exit 0,
  origin/main = 6d2b7a0 (coder one-off, PM card authorization and PM
  decision 2026-12-08 04:45). Revision 9 is the published evidence file.
- [x] 1.15 `6d2b7a0` Report to the PM tools session: the part A commit id on `main`
  and the "facts changed" list (evidence file live, schema, revision, row
  counts by area and role type). Send before the 2026-12-09 due date. Owner
  role: jr-green.
  Evidence: report sent in the orchestrator reply of 2026-12-08. Part A
  commit id 6d2b7a0 is on origin/main. Revision is 9. Row counts by role
  type: tests 41 rows 22 counted 3 real 19 default 19 unrecorded 22 dated.
  review 49/32/24/6/16/36; record 29/4/2/2/25/4; strategy 28/3/3/0/25/3;
  build 60/33/1/39/20/42; acceptance 40/13/13/3/24/26; total 247 rows
  109 counted. Facts changed: evidence file live on main, schema
  bench-evidence/1, revision 9, 77 request answers (39 scheduled,
  38 skipped).
- Note 1.49: superseded by Phase 1k per the PM decision of
  2026-12-08 04:45 ICT. Tasks 1.50 to 1.53 carry the work.
  The `[x]` marker holds only a task with a commit SHA.
  This superseded item holds no commit SHA.
  This item therefore carries no `[x]` marker.

## Phase 2: Standing routine (Part B, due 2026-12-11)

The Red role writes the tests. It changes no file outside `harness/`
test folders, fixtures, and `measure/`.

- [x] 2.1 `6a75531` Red: Add `harness/tests/meta/standing-routine.test.ts` with
  fixtures. The test checks that `harness/standing-routine.md` exists and
  names each routine step of FR-9, the card sentence "A new or changed model
  enters the next pick", the dated Go rule of FR-10 with its 2026-12-18 end
  date, the daily budget with the 80 percent stop rule, and each retired
  step the routine replaces (the Go-only pick and the scoreless-run skip).
  The test fails on the
  current tree because the routine does not exist. Owner role: mid-red.
  Evidence: 6a755318b89b5e8fdcc4cfff878f51fef5beb195 (test file and
  fixtures). Cases SR-1 to SR-5 and SR-9 run as one row per FR-9 step.
  Each failure message names its row. Fixtures sit in
  `harness/tests/meta/fixtures/standing/expected.json`.
- [x] 2.2 `6a75531` Red: Add the follower cases to the same file. The daily job, the
  two routine invokers (the `harness/cron-daily.sh` header comment and the
  README "Daily model schedule" link), and the README method section follow
  the routine text. The cases fail while `harness/cron-daily.sh` still runs
  the old Go-only pick without the watch, the real-work read, and the
  one-publication rule. Owner role: mid-red.
  Evidence: 6a755318b89b5e8fdcc4cfff878f51fef5beb195. Cases SR-6 to SR-8
  and SR-F-watch, SR-F-export and SR-F-order check the followers. Cases
  SR-W1 to SR-W6 run a job copy in a scratch repository. Guard SR-G1
  passes at Red. Schedule tests that pin the old Go-only pick and need
  Green changes or Green guards: `daily-schedule.test.ts` case 6.3.9
  and the served-list cases; `daily-pick-retest.test.ts` case R4;
  `daily-pick-board.test.ts`; `daily-pick-board-filter.test.ts`;
  `go-pick-list.test.ts`; `daily-publish-notice.test.ts` cases N2 and
  N13. Red pins no removal of the `daily-pick.ts` legacy output.
- [x] 2.3 `6a75531` Red: Run the gate test file through `heavy-run.sh`, one file at
  a time. Save the logs at `measure/runs/bench_evidence_20261207/`. Record
  the exit code and the failing case names in this task. Owner role:
  mid-red.
  Evidence: 6a755318b89b5e8fdcc4cfff878f51fef5beb195. Standing-routine
  exit code: 1. Tests: 22 failed, 7 passed, 29 total. Failing cases:
  SR-1, SR-1-step1 to SR-1-step5, SR-2, SR-3, SR-4, SR-5, SR-9, SR-6,
  SR-7, SR-8, SR-F-watch, SR-F-export, SR-F-order, SR-W1 to SR-W5.
  Log: `measure/runs/bench_evidence_20261207/red-p2-standing-routine.log`.
  Watch-catalog exit code: 1. Tests: 22 failed, 1 passed, 23 total.
  Failing cases: WC-1 (7 seam rows), WC-2, WC-3 (6 event rows), WC-4
  (4 exit rows), WC-5 (2 rows), WC-6 (2 rows). Log:
  `measure/runs/bench_evidence_20261207/red-p2-watch-catalog.log`.
  Green reran both targeted commands before editing. The standing-routine
  command exited 1 with 22 failed and 7 passed; the watch-catalog command
  exited 1 with 22 failed and 1 passed. The failures match the committed Red
  evidence. Green starts at role base `f6d0cc2`.
- [x] 2.4 `6a75531` Red: Add the watch-module cases with fixtures (catalog copy,
  previous-state copy, clock override). The cases pin the FR-9a inputs
  (`BENCH_WATCH_CATALOG`, `BENCH_WATCH_PREV`, `BENCH_WATCH_CLOCK`), the
  output of one watch record plus events with `type`, `model_key`, and
  `detail`, exit 0 with or without events, exit 2 on a failed read, no
  events from a missing catalog file, and no left-model mark on a failed
  or renamed-envelope read. Fixture-only. Owner role: mid-red.
  Evidence: 6a755318b89b5e8fdcc4cfff878f51fef5beb195. Cases WC-1 to
  WC-6 sit in `harness/tests/meta/watch-catalog.test.ts`. Fixtures sit
  in `harness/tests/meta/fixtures/watch/`. WC-3 loops the six event
  types from the watch expected file. WC-4 loops the read-failure
  classes. No exporter seam case is added for row effects. FR-9a names
  no exporter watch input seam.
- [x] 2.5 `f5d4bdb` Green: Rebase on latest `main` first (shared files with
  `go_catalog_20261203` and `site_prose_20261206`). Write
  `harness/standing-routine.md` with the steps of FR-9, the watch module
  path `harness/watch-catalog.py`, and the dated Go rule of FR-10. Survey
  the current daily job first and name each retired step the routine
  replaces per FR-9. Owner role: jr-green. Commit `f5d4bdb` adds the routine
  and names the Go-only pick and scoreless-run skip it replaces.
- [x] 2.6 `798c276` Green: Change `harness/cron-daily.sh` (including `PUBLISH_ALLOW`
  and the header comment), `harness/daily-pick.ts` (retire the
  served-Go-id-plus-policy-row requirement; schedule only models that have
  a run path; add no non-Go batch path), `harness/model-guide/review-run.sh`,
  `harness/model-guide/review-set.ts`, the README method section and
  schedule link to follow the routine. Each change goes with its routine
  text in matching commits. Owner role: jr-green. Commit `798c276` adds a
  one-shot guard for the watch and export steps. one evidence export per job;
  publication stays per model (orchestrator default 2026-12-08).
  Schedule-test changes:
  `daily-schedule.test.ts` retires 6.1.9 because a served Go model stays
  eligible when its policy row is absent. It retires 12.2 because alias
  metadata does not gate a valid run path. It also copies the watcher and
  exporter stub into scratch job repositories.
  `daily-publish-notice.test.ts` and `daily-catchup.test.ts` add those fixture
  dependencies so copied jobs can exercise the watch and export steps.
- [x] 2.7 `1ef0769` Green: Write `harness/watch-catalog.py` (Python 3 standard
  library only) with the FR-9a interface (flags, `BENCH_WATCH_*` seams,
  exit codes 0/2) and the FR-9a event-to-row effects. Owner role: jr-green.
  The module is committed at `1ef0769`. Its targeted gate exits 0 with 23
  passed.
- [x] 2.8 `30e03fc` Green: Run the routine on two successive
  calendar days as launched runs. Do not run or publish during Green. Launch
  each run with
  `TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && ./cron-daily.sh"`.
  Each day must show one new evidence revision, or exit 3 with
  `no content change` and the reason recorded in
  `reports/daily/<date>.json`. Record both dates, revision numbers, and day
  records. Before launch, confirm no Go batch will start before 2026-12-18.
  Stop batches above 80 percent of either Go budget window. A successful push
  may carry only files in `PUBLISH_ALLOW`. Before each live run, the
  orchestrator checks `git diff --stat origin/main..main` before the push.
  The live runs follow task 2.21, the Phase 2c closure check, which passed
  at 17265f1. Until 2026-12-18 a live run is a frozen day: it starts no
  Go batch, runs the watch, export and publication, and exits 3 when
  nothing changed; the first Go batch is the run of 2026-12-19 UTC.
  `BENCH_DAILY_PUBLISH=0` runs the selected batch, then skips the watch, export,
  publication, and push. `--dry-run` sets `DRY_RUN`; it plans the four batches
  and skips ingest, watch, export, publication, and push. The orchestrator
  launches both live runs later. Owner role: orchestrator.
  Live attempts so far: 2026-12-08 stopped at last-start 20:00 (launched 20:39 ICT); 2026-12-09 took the pinned skip (eligible=0) before the watch and wrote no day record. Neither is a routine day. The two live days run after Phase 2d passes.
  Live day 1: 2026-12-10. The run started 09:28:41 ICT and ended 09:30:25.
  The launch was the `heavy-run.sh` command of this task. A Build session of
  the orchestrator started it. The timer did not start it.
  The code at launch was HEAD `b583195`. It follows the FR-26 seventh-path fix
  `b6f813d`. Before the launch the tree had only the six ingest outputs
  dirty: `docs/assets/data/benchmark.json`, `docs/assets/data/bugfix.json`,
  `docs/assets/data/model-guide.json`, `docs/assets/data/real-work.json`,
  `docs/assets/data/tracks.json` and `docs/index.html`.
  The frozen-day path ran. The job printed `DAILY GO FROZEN until
  2026-12-18`. It printed `DAILY SKIP go-guard: monthly used 100 percent`.
  No Go batch started. It printed `DAILY INGEST OK 2026-12-10`. It printed
  `DAILY WATCH events=0`.
  The result was one new evidence revision. The revision is 11. The revision
  before the run was 10. The file holds 250 rows and 77 requests. Its
  `bench_commit` is `b583195`.
  The publish commit is `7801ba4` on `origin/main`. The job printed `DAILY
  PUSH 11d8367..7801ba4 commits=1`. That commit holds exactly seven files. All
  seven sit in `PUBLISH_ALLOW`: `docs/assets/data/benchmark.json`,
  `docs/assets/data/bugfix.json`, `docs/assets/data/evidence.json`,
  `docs/assets/data/model-guide.json`, `docs/assets/data/real-work.json`,
  `docs/assets/data/tracks.json` and `docs/index.html`.
  The wrapper exit code was 3. The job exits 3 after a successful publish
  with a skip reason. The timer maps exit 3 to SKIP.
  The day record is `reports/daily/2026-12-10.json`. It holds the date, the
  week 2026w50, the model beam-contributor and the reason untested. It holds
  the go-guard stop reason `monthly used 100 percent`. It has no revision
  key. The revision comes from the published evidence file.
  After the run, `evidence.json` and the six ingest outputs stayed dirty.
  Their content equals the published copy. Local main was ahead of
  `origin/main`, so the job did not advance it. The merge `a9afd6c` brought
  `origin/main` into main without a rebase. That merge made the tree clean.
  The run did not write `reports/cron-daily.log`. A hand-started run prints
  to stdout. Part B is due 2026-12-11. Day 2 is the next calendar day.
  Live day 2: 2026-12-11. The `lending-desk-daily` timer unit ran it from
  01:00:14 to 01:02:04 ICT. The log shows `DAILY NOTIFY lending-desk-daily
  SKIP 2026-12-10 exit=3`.
  The frozen-day path ran. The job printed `DAILY GO FROZEN until 2026-12-18`.
  It printed `DAILY SKIP go-guard: monthly used 100 percent`. No Go batch
  started. It printed `DAILY INGEST OK 2026-12-10`. It printed `DAILY WATCH
  events=0`. The pick line was `DAILY_PICK date=2026-12-10
  model=beam-contributor reason=resume`.
  The result was one new evidence revision. The revision is 12. The revision
  before the run was 11. The file shows 250 rows and 75 requests. Its
  `bench_commit` is `313e5e2`, the HEAD at export. Its `published_at` is
  `2026-12-10T18:01:52Z`.
  The publish commit is `30e03fc` on `origin/main`. The job printed `DAILY
  PUSH 7801ba4..30e03fc commits=1`. That commit holds exactly seven files. All
  seven sit in `PUBLISH_ALLOW`: `docs/assets/data/benchmark.json`,
  `docs/assets/data/bugfix.json`, `docs/assets/data/evidence.json`,
  `docs/assets/data/model-guide.json`, `docs/assets/data/real-work.json`,
  `docs/assets/data/tracks.json` and `docs/index.html`.
  The wrapper exit code was 3. The job exits 3 after a successful publish
  with a skip reason. The notice says SKIP, not FAIL. The reason is the Go
  guard stop: monthly used 100 percent.
  The day record is `reports/daily/2026-12-10.json`. The timer labels its day
  with the previous date. The day 2 run rewrote the file that day 1 wrote.
  The file mtime is 2026-12-11 01:01.
  Both days show one new evidence revision: 11 on 2026-12-10 and 12 on
  2026-12-11. Both show a skip reason from the Go guard.
  Before day 2 the tree was clean at HEAD `313e5e2`. After the run the seven
  docs files were dirty. Their content equaled the published copy; a `cmp`
  check against `30e03fc` passed. Local main was ahead of `origin/main`, so
  the job could not advance it. The merge `33b99e5` brought `origin/main`
  into main without a rebase, with a path-limited stash, and with no hand
  commit of the docs files. That merge made the tree clean again. This repeats
  after every published day until main is pushed. The fast-forward of local
  main needs main to be an ancestor of `origin/main`.
  The Go month stays frozen until 2026-12-18 (20:16 ICT). No Go batch ran on
  either day.
  Evidence: day 1 2026-12-10 (revision 11, `7801ba4`); day 2 2026-12-11
  (revision 12, `30e03fc`).
- [x] 2.9 `86a1f94` Green: Confirm the committed Red tests at the Green HEAD and
  run the Phase 2 gates through `heavy-run.sh`. Owner role: jr-green.
  Standing-routine exits 0 (29 passed). Watch-catalog exits 0 (23 passed).
  Evidence-file exits 0 (142 passed). G-META-1 exits 0: 64 files, 1407 tests,
  1 known failure, `new_red=0`. G-META-2 exits 0 with the same counts and
  `new_red=0`. The remaining meta failure is the known
  `go-catalog-run-wiring.test.ts` case. PROJECT_CHECKS exits 0: 28 files,
  495 tests, 35 known failures, `new_red=0` (19 schedule and 16 real-work
  cases). PROJECT_LINT exits 0. Daily-catchup exits 0 (21 passed).
  Daily-schedule exits 1 (115 passed, 3 known baseline failures).
  Daily-publish-notice exits 1 (9 passed, 7 known baseline failures).
  Logs: `green-p2-standing-routine.log`, `green-p2-watch-catalog.log`,
  `green-p2-evidence-file.log`, `green-p2-g-meta-1.log`,
  `green-p2-g-meta-2.log`, `green-p2-project-checks.log`, and
  `green-p2-project-lint.log`.
## Phase 2c: Part B fix round (findings at 0895423)

FR-24 adds the U1 to U4 rules.
It fixes the Part B reviews at `0895423`.
The PM decision of 2026-12-08 04:45 ICT orders the fix.
The decision does not accept the findings.
The review artifacts sit under
`measure/runs/bench_evidence_20261207/review-*-p2-0895423.*`.
No new fix round starts for reviewer findings after this round.
A later finding starts a round only on a live input fault.
A later hypothetical finding goes to `measure/tech-debt.md`.
The next re-review is a closure check on the FR-24 findings.
The closure check also covers the live file.

Finding dispositions:

- A-F1 [Blocker] review-a: FIX (Go freeze guard in the job, FR-24 U1).
- A-F2 [Blocker] review-a: FIX (left-model effect from the catalog, FR-24 U2).
- A-F3 [Major] review-a: FIX (monthly stop above 80 percent, FR-24 U3).
- A-F6 [Major] review-a: FIX (price-copy paragraph restored, FR-24 U4).
- C-F1 [Blocker] review-c: FIX (nightly timer text, FR-24 U4).
- C-F2 [Blocker] review-c: FIX (monthly stop above 80 percent, FR-24 U3).
- C-F3 [Nit] review-c: FIX (freeze attributed to the job guard, FR-24 U1 and U4).

- [x] 2.17 `3c8b330` Red: Extend `harness/tests/meta/standing-routine.test.ts` with
  the FR-24 U1 cases and the FR-24 U4 claim rows. Owner role: mid-red.
  Generate the U1 cases from the U1 table.
  Loop over each U1 table row in the test file.
  Cover each job date, mode and pick state in the table.
  Put the U1 row name in each failure message.
  Take each expected value from the U1 table.
  Generate the U4 cases from the U4 table.
  Loop over each claim row in the table.
  Check each required fragment in its named file.
  Find each existing case that runs a batch with an older fixture date.
  Record the exact case names in this task.
  Move no fixture date in this task.
  Extend `harness/tests/meta/evidence-file.test.ts` with the FR-24 U2 cases.
  Generate the U2 cases from the two U2 tables.
  Loop over each applicability row and each effect row.
  Cross each row pair as FR-24 U2 states.
  Put the table row names in each failure message.
  Add the U3 loop cases to the schedule tests.
  Loop over each U3 window and percent row.
  Cover `daily-publish-notice.test.ts` and `daily-schedule.test.ts`.
  Change no continuation expectation in this task.
  Green changes the continuation expectations per FR-24 U3.
  Keep fixture copies only in each case.
  Run no model and no network call in each case.
  Evidence: U1 holds 30 looped job-copy rows, R-U1-1 to R-U1-30.
  A pick stub returns the model or exits 3.
  A batch stub logs each call and prints DRY-RUN START in dry mode.
  The quota stub passes at 10 and 10.
  The exporter stub writes a revision in live and list rows.
  List rows set pick_min_requests_per_month to 1 in the pricing copy.
  Frozen picked rows R-U1-1, 3, 5, 7, 9 and 11 fail on the freeze line count.
  The other 24 U1 rows pass as pins.
  R-U1-31 fails.
  The freeze date occurs zero times in cron-daily.sh at HEAD.
  U3 holds 10 looped dry job-copy rows, R-U3-1 to R-U3-10, at date 2026-12-18.
  R-U3-8 (monthly 80.5) and R-U3-9 (monthly 99) fail on the stop line.
  The other 8 U3 rows pass as pins.
  U4 holds 6 looped claim rows, R-U4-1 to R-U4-6.
  R-U4-1, R-U4-2, R-U4-3 and R-U4-6 fail at HEAD.
  R-U4-4 and R-U4-5 pass as pins.
  U2 in EV-185 loops 24 applicability cells, R-U2-1 to R-U2-24.
  Only R-U2-2 (opencode-go omits the model) fails.
  U2 in EV-186 crosses the effect rows over four route kinds.
  Each kind holds a counted benchmark row, an uncounted tracks row and a no-evidence review row.
  Only R-U2-25 (omits, go, counted) fails.
  Marked rows keep identity and numbers as pins.
  The lists run over its revision 9 previous file exits 3 as a pin.
  The omits run over revision 9 publishes revision 10 as a pin.
  Existing schedule cases that need a batch follow.
  Green moves a fixture date to on or after 2026-12-18 only in these cases.
  Green weakens no assertion in a moved case.
  `daily-catchup.test.ts`: C3, C5, C6, C9, C10, C12, C15, C17, C18, C19, C20, C21.
  `daily-schedule.test.ts`: 6.3.1, 6.3.4, 6.3.5, 6.3.6, 6.3.10, 6.3.12, 12.1, 12.2, 12.4, 12.5.
  `daily-schedule.test.ts` guard cases: 6.5.2, 6.5.3, 6.5.8, 6.5.9, 6.5.10, 6.5.11, 6.5.13.
  `daily-schedule.test.ts` guard cases: 6.5.30, 6.5.31, 6.5.32, 6.5.33, 6.5.34, 6.5.37.
  `daily-schedule.test.ts` guard cases: 12.11, 12.18 and the 12.19 continuation subcases.
  `daily-schedule.test.ts` copied-job publish cases: 6.4.8, 6.4.12, 6.4.14, 6.5.14, 6.5.15, 6.5.16, 6.5.23, 12.13.
  `daily-schedule-green.test.ts`: the step 5 to 9 case and the self-check marker case.
  `daily-publish-notice.test.ts`: N3, N4, N5, N6, N7, N14.
  `daily-publish-label.test.ts`: L1, L2, L4, L5.
  `daily-pick-retest.test.ts`: R3, retest half only.
  `daily-unit-gate.test.ts`: U3.
  `daily-selfcheck-default.test.ts`: both cases, as the job date defaults to today.
  `daily-served-retry.test.ts`: the two dry-run plan cases, as the job date defaults to today.
  No date move is needed for a stop-before-batch-1 case.
  `notice-seam-guard.test.ts` fails at the catalog before the pick.
  `daily-pick-board.test.ts` and `daily-pick-board-filter.test.ts` run the picker directly.
  `opencode-host-trap.test.ts` dry cases need no batch.
  Green sets a date there only if the freeze check precedes the quota read in dry mode.
  The SR-W cases in standing-routine.test.ts stop at the quota guard first.
  They need no batch and no date move.
  U3 changes only these schedule expectations: N14, 6.5.32 and 6.5.37.
  N15, 6.5.31 and 12.19 keep their expectations.
  Fixture fix for U2, after the Green conflict report: EV-175 and EV-182 only.
  EV-175 catalog input now lists opencode-go/family-a/sibling and opencode-go/family-b/sibling.
  EV-182 default-catalog rows now list each routed Go base in the catalog input.
  Both additions use bare id entries.
  Canonical id and family stay null, as omission gave before.
  No expected value in EV-175 or EV-182 changed.
  Every other catalog case was checked against its routed Go models.
  The default catalog lists alpha-1 and beta-2.
  Delta-4 rows stay uncounted with their own reasons in EV-31, EV-33 and EV-44.
  Custom entry keys outside the routed list cannot be left bases.
  EV-149, EV-153, EV-176 and EV-177 expect counted prov or provider rows only.
  EV-182 custom catalog rows already list the routed Go base or route no Go model.
  Empty, missing, renamed and bad catalog inputs mark nothing or exit 2.
  EV-20 checks row existence only for its routed Go routes.
  EV-10 checks seamonly-1 coverage existence only.
  EV-178 ADV-F5 expects a scheduled answer under either counted state.
- [x] 2.18 `3c8b330` Red: Run the gate test files through `heavy-run.sh`, one file at a time. Save the
  logs under `measure/runs/bench_evidence_20261207/`. Record the exit
  code and the failing case names in this task.
  Each failing case names a FR-24 table row.
  Owner role: mid-red.
  Evidence: standing-routine exits 1 with 13 failed and 63 passed, 76 total.
  Failing: R-U1-1, R-U1-3, R-U1-5, R-U1-7, R-U1-9, R-U1-11 and R-U1-31.
  Failing: R-U3-8 and R-U3-9.
  Failing: R-U4-1, R-U4-2, R-U4-3 and R-U4-6.
  Log: measure/runs/bench_evidence_20261207/red-p2c-standing-routine.log.
  Evidence-file exits 1 with 2 failed and 142 passed, 144 total.
  Failing it EV-185 names only R-U2-2-omits-go.
  Failing it EV-186 names only R-U2-25-omits-go-counted.
  Log: measure/runs/bench_evidence_20261207/red-p2c-evidence-file.log.
  The first EV-186 run also failed the lists exit 3 pin.
  A JS round-trip had turned float 85.0 into 85 in the previous file.
  The test now patches the revision on the raw output bytes and passes that pin.
  Rerun after the EV-175 and EV-182 fixture fix: standing-routine exits 1 with the same 13 failed rows.
  Rerun evidence-file exits 1 with the same 2 failed its, EV-185 and EV-186, 142 passed.
  EV-175 and EV-182 pass in the rerun.
  No other case turned red in the rerun.
  Red evidence: commit 09540a34d17700933629ad6cb9b1b5064804dfbb.
- [x] 2.19 `2081e8c` `a16d1f7` `97ed437` `cd65bb5` `787a888` `85fcf33` `57c0fef` Green: Implement FR-24 on local `main`. Owner role: jr-green.
  Add the U1 Go freeze guard in `harness/cron-daily.sh`.
  Name the freeze date once as `GO_FREEZE_END`.
  Put the FR-10 citation comment beside the constant.
  Print `DAILY GO FROZEN until 2026-12-18` for a frozen picked model.
  Implement the U2 left-model effect in `harness/export-evidence.py`.
  Derive departure from the `--catalog` input only.
  Change `guard_read` for the U3 monthly stop above 80 percent.
  Apply the U4 README and routine text changes.
  Restore the price-copy paragraph from `f526b8a` unchanged.
  Move a fixture date only where a case needs a batch.
  Each new fixture date is on or after 2026-12-18.
  Weaken no assertion in a moved case.
  Change only the U3 continuation expectations.
  The changed cases are N14, 6.5.32 and 6.5.37.
  Run the exporter on the live inputs.
  Publish revision 10 only on a live-row change.
  The fresh catalog contains all five routed Go bases, so U2 changed no row.
  Published revision 10 at `b5c0bba`; the file records code commit `57c0fef`.
  The live row changes came from new decided runs and `run_check` updates.
  The exporter returned 1 added row, 10 changed rows and 0 removed rows.
  The added `opus/review/real_work/medium` row reached the live-data threshold.
  New live decided runs and `run_check` updates changed these rows:
  `glm-5.4/review/high`, `gpt-6.2-sol/review/high`,
  `kimi-for-coding/review/default`, `minimax-m3/review/high`,
  `minimax-m3.1-flash/review/default`,
  `muse-spark-1.3-contributor/tests/high`, `sonnet/review/xhigh`,
  `sonnet/strategy/xhigh`, `tinsel-alpha-free/record/default` and
  `tinsel-alpha-free/tests/default`.
  The 39 scheduled requests moved to 2026-12-09; 38 skipped requests remain
  skipped because they have no batch path. No scored request changed.
  Revision 10 has 248 rows and 77 requests. Role totals (rows, counted,
  high, medium, low, xhigh, default, unrecorded, dated):
  acceptance 40/13/13/0/0/0/3/24/26; build 60/33/1/0/0/0/39/20/42;
  record 29/5/2/0/0/0/3/24/5; review 50/33/23/1/0/1/6/16/37;
  strategy 28/4/2/0/0/1/1/24/4; tests 41/22/3/0/0/0/19/19/22.
  Three uncounted review rows retain out-of-set efforts: `max` twice and
  `thinking` once.
  Update only the lines that name the tests-repeats revision.
  The tests-repeats revision becomes 11 on a publish.
  Exit 3 keeps revision 9 published on the no-change path.
  Commit the Green work on local `main`.
  Do not push anything.
  U1 freeze seam commit: 85fcf3327911366b929a0efe81cc15633d308664.
  Schedule fixture seam commits: f348f93ab0a5f9084fcc8ec91a4d0ab761fcb637 and 4d67715f03b5dc4c5d42bc2f6da6dfbe818148a0.
  The catch-up date move commit 3a4a175991ad9e03ac6cb966de165260f3718719 was reverted by f9e0e87832b797e0d2f33db774b2e1fa778f2b7c.
- [x] 2.20 `cc09f62` Green: Run the Phase 2 gates through `heavy-run.sh`. Logs are under
  `measure/runs/bench_evidence_20261207/`. Owner role: jr-green.
  Standing-routine exits 0: 76 passed; watch-catalog exits 0: 23 passed;
  evidence-file exits 0: 144 passed.
  G-META-1 and G-META-2 each exit 0: 64 files, 1456 tests, 1 failure,
  3 known reds and 0 new reds. The failure is the known
  `go-catalog-run-wiring` served-file case.
  PROJECT_CHECKS exits 0: 28 files, 495 tests, 34 failures, 34 known reds,
  0 new reds. The baseline has 35 keys; 34 reproduced.
  PROJECT_LINT exits 0.
  The schedule-only run exits 1: 24 files, 305 tests, 18 failures,
  18 known reds and 0 new reds. Failures remain H5-H7; L1-L5;
  N1, N3-N5, N7 and N9; schedule 6.4.2, 6.4.11 and 6.4.14; and
  the FR-7 OpenCode host-isolation case. These match the baseline.
  The comparison exits 0. Logs: `green-p2c-schedule-full.log` and
  `green-p2c-project-checks.log`.
  The ten schedule seam helpers are `daily-schedule`, `daily-catchup`,
  `daily-publish-notice`, `daily-publish-label`, `daily-pick-retest`,
  `daily-unit-gate`, `daily-schedule-green`, `notice-seam-guard`,
  `daily-served-retry` and `daily-selfcheck-default`. Their fixture dates
  isolate batches from the Go freeze on 2026-12-18.
  With the seam unset, U1 R-U1-1 and R-U1-7 freeze picked Go on
  2026-12-07 and 2026-12-17. R-U1-13, R-U1-19 and R-U1-25 pass on or
  after 2026-12-18. The source constant is `GO_FREEZE_END=2026-12-18`.
  U3 R-U3-8 and R-U3-9 pass. U4 R-U4-1, R-U4-2, R-U4-3 and R-U4-6 pass.
  The 41 green logs are committed at `cc09f62`.
  Live export published revision 10 at `b5c0bba`; it did not exit 3.
  The per-row causes and live-data counts are recorded in task 2.19 above.
  Write the role log last with exactly the template fields.
  The log holds role, status, track and phase fields.
  The log holds commits and tests_run fields.
  The log holds files_changed and plan_updates fields.
  The log holds known_failures and handoff fields.
  The log ends with the whole line `END_MEASURE_AGENT_RESULT`.
  resulting_head names the last commit before the log commit.
  Do not push anything.

## Phase 2d: Part B skip-day fix round (FR-25)

FR-25 adds the skip-day rule.
It fixes the live finding of 2026-12-09.
The live run of 2026-12-09 exited 3 at `DAILY SKIP no high-use model`.
The pick held `candidates=7` and `eligible=0`.
The job left through `no_model_end` before the watch, the export, and the publication.
The job wrote no `reports/daily/2026-12-09.json` and made no evidence revision.
The run of 2026-12-08 stopped at the last-start stop.
Neither day was a routine day.
The two live days of task 2.8 run after this phase passes.
The review tasks sit in this phase by the orchestrator decision of 2026-12-09.
The preamble rule that later-role tasks live in a `b` phase does not apply here.

- [x] 2.22 `46897ac` Red: Extend `harness/tests/meta/standing-routine.test.ts` with the
  FR-25 cases. Owner role: mid-red.
  Generate the cases from the FR-25 table.
  Loop over each FR-25 table row in the test file.
  Put the FR-25 row name in each failure message.
  Take each expected value from the FR-25 table.
  Cover the pinned skip in list mode and in non-list mode.
  Cover the export exit 3 path and the push path of the pinned skip.
  Cover the dry run, the publish-off run, the lock stop, and the last-start stop.
  Reuse the job-copy builder and the pick stub of the FR-24 U1 cases.
  Update the FR-24 U1 rows that FR-25 supersedes.
  Change no other U1 row.
  Weaken no assertion.
  Write no production code in this task.
  Run no model and no network call in each case.
  Task-start plan commit: `020aa82`. Test commit: `46897ac`.
  `RED_TEST_COMMAND`: `TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run tests/meta/standing-routine.test.ts --maxWorkers=1"`.
  Run exit: 1; 16 failed, 70 passed, 86 total. Log:
  `measure/runs/bench_evidence_20261207/red-p2d-d1fa94c.log`.
  Expected failures: R-U1-2, R-U1-4, R-U1-8, R-U1-10, R-U1-14,
  R-U1-16, R-U1-20, R-U1-22, R-U1-26, R-U1-28, R-SK-1 to R-SK-5,
  and R-SK-7. The old skip exits 3 before it writes the day record or
  runs the watch, export, and publication. No failure came from syntax
  or imports.
  Passing skip rows: R-SK-6 dry run, R-SK-8 lock stop, R-SK-9 last-start
  stop, and R-SK-10 row mapping. All other existing cases passed,
  including the unchanged dry U1 rows. Production code stayed unchanged.
- [x] 2.22a `80a3323` Red test fix: Commits edb257d and 80a3323. Update schedule cases 6.3.9 and 6.5.21 to pin the FR-25 skip-day record, watch/export order, publication path, and exit 3. Evidence: before, both cases failed against 863916b on the obsolete no-record expectation; after, both pass. Neutralized-code runs in scratch job copies lose the day record and watch/export calls. The full schedule file has 115 passed and 3 known failures. Log: `measure/runs/bench_evidence_20261207/red-p2d-fix-5dc3d14.log`.
- [x] 2.23 `afa1470` Red gate: Run the gate test files through `heavy-run.sh`, one file
  at a time. Save the logs under `measure/runs/bench_evidence_20261207/`.
  Record the exit code and the failing case names in this task.
  Each failing case names a FR-25 table row.
  Owner role: mid-red.
  Gate command: `measure_interphase_checks.py role-gate --role mid-red --track
  bench_evidence_20261207 --phase "Phase 2d: Part B skip-day fix round (FR-25)"
  --baseline d1fa94c0cf90aef1c24aeb76642772d2cd01f797 --log-file
  measure/runs/bench_evidence_20261207/red-p2d-d1fa94c.log`.
  Gate exit: 0. Gate HEAD: `afa1470`. The gate printed `PASS: mid-red gate passed`.
  The gate ran the Red command. The Red command exited 1, as the Red phase expects.
  Failing rows: R-U1-2, R-U1-4, R-U1-8, R-U1-10, R-U1-14, R-U1-16, R-U1-20,
  R-U1-22, R-U1-26, R-U1-28, R-SK-1, R-SK-2, R-SK-3, R-SK-4, R-SK-5, and R-SK-7.
  The count and the row names are in the role log:
  `measure/runs/bench_evidence_20261207/red-p2d-d1fa94c.log`.
  The gate run output is in:
  `measure/runs/bench_evidence_20261207/red-p2d-gate-afa1470.log`.
- [x] 2.24 `863916b` Green: Implement FR-25 in `harness/cron-daily.sh`. Owner role:
  jr-green. Evidence: 863916bce83e1a7d19abd20f7fed28166e58f10d (routine change
  in one commit; nothing pushed). The pinned skip (`no_model_end` with
  `MODELS_RAN=0`) now writes the day record through the new `skip_day_record`
  helper (pick facts, `date`, `run_ids` `[]`, `reason` `no high-use model` in
  list mode or `no eligible model` otherwise), falls through to the watch, the
  export, and the publication of the `PUBLISH_ALLOW` paths only, and exits 3,
  or 0 after a push. The ingest stays off the skip path: the one-shot
  `INGEST_DONE` guard is consumed on the skip path, so the pinned ingest
  condition line stays byte-for-byte (schedule ingest artifact test passes).
  The dry run keeps no record, no watch, and exit 0. The publish-off run
  writes the record and exits 3 before the watch. The skip-day commit message
  names the skip reason; a push on a skip day exits 0. Lock, memory,
  not-high-use, last-start, max-models and caught-up stops stay unchanged;
  the Go freeze and the 80 percent stop do not apply on the skip path.
  Task-start commit `7c2f3c0`; plan-evidence commit follows this task line.
  - Verification. Red rerun at `11d8367` before edits: exit 1, 16 failed,
    70 passed (the expected rows). Targeted command at `863916b`: exit 0,
    112 passed, 0 failed in two files, the standing-routine file and the
    ingest schedule file (log green-p2d-standing-routine-863916b.log).
    G-META-1 and G-META-2 at `863916b`: exit 0 each, 64 files, 1466 passed,
    0 failed (logs green-p2d-meta-logic-863916b.log,
    green-p2d-meta-logic-track-change-863916b.log). Schedule gate at
    `863916b`: exit 1, 20 failed, 285 passed (log
    green-p2d-schedule-863916b.log): the 18 known reds plus two new
    failures, `daily-schedule.test.ts` 6.3.9 and 6.5.21, which pin the
    pre-FR-25 skip day (no day record, no watch or export) that FR-25
    supersedes. Both cases fail only on the day-record and call-log
    expectations; their exit-code and `DAILY PUBLISH none` expectations hold.
    Green may not edit committed tests. Role log:
    `measure/runs/bench_evidence_20261207/green-p2d-11d8367.log` (status
    blocked; handoff asks the orchestrator to route the two superseded
    schedule cases to a test-owning role before task 2.25).
  Write the day record on a pinned skip.
  Set the reason to `no high-use model` in list mode.
  Set the reason to `no eligible model` in non-list mode.
  Run the watch, the export, and the publication on a pinned skip.
  Keep the ingest off the skip path.
  Exit 0 after a push on a skip day.
  Keep the lock stop, the memory stop, the not-high-use stop, and the last-start stop unchanged.
  Change no other exit path.
  Run the gates on local `main`.
  Do not push anything.
- [x] 2.25 `07cd0e6` Green gate: Run the Phase 2 gates through `heavy-run.sh`. Save the
  logs under `measure/runs/bench_evidence_20261207/`. Owner role: jr-green.
  Run the standing-routine file, the watch-catalog file, and the evidence-file file.
  Run G-META-1, G-META-2, PROJECT_CHECKS, and PROJECT_LINT.
  Record the exit codes and the counts in this task. Evidence commit:
  `07cd0e6`.
  - Standing routine: exit 0; 86 passed, 0 failed. Log:
    `measure/runs/bench_evidence_20261207/green-p2d-gate-21963d1-standing-routine.log`.
  - Watch catalog: exit 0; 23 passed, 0 failed. Log:
    `measure/runs/bench_evidence_20261207/green-p2d-gate-21963d1-watch-catalog.log`.
  - Evidence file: exit 0; 144 passed, 0 failed. Log:
    `measure/runs/bench_evidence_20261207/green-p2d-gate-21963d1-evidence-file.log`.
  - G-META-1: exit 0; 64 files, 1,466 tests passed. Log:
    `measure/runs/bench_evidence_20261207/green-p2d-gate-21963d1-g-meta-1.log`.
  - G-META-2: exit 0; 64 files, 1,466 tests passed. Log:
    `measure/runs/bench_evidence_20261207/green-p2d-gate-21963d1-g-meta-2.log`.
  - PROJECT_CHECKS: exit 0; 28 files, 495 tests, 34 failures, 35 baseline
    reds, `new_red=0`. Log:
    `measure/runs/bench_evidence_20261207/green-p2d-gate-21963d1-project-checks.log`.
  - PROJECT_LINT: exit 0. Log:
    `measure/runs/bench_evidence_20261207/green-p2d-gate-21963d1-project-lint.log`.
Tasks 2.26-2.30 run under Phase 2b so the Green gate can pass (same move as task 2.21).

## Phase 2e: Part B ingest dirty-tree fix (FR-26)

FR-26 adds the job-output rule.
It fixes the ingest dirty-tree defect of 2026-12-09.
The ingest rewrites six tracked `docs/` files.
The exporter then refuses the tree and exits 2.
Task 2.8 cannot pass while the defect stays.

- [x] 2.31 `91b70eb` Red: Add the FR-26 tests R-DT-1 to R-DT-6. Owner role: mid-red.
  Put R-DT-5 and R-DT-6 in `harness/tests/meta/standing-routine.test.ts`.
  Put R-DT-1 to R-DT-4 in the evidence-file test file that holds EV-6.
  Write tests only.
  Add new reds for the R-DT rows only.
  Weaken no existing assertion.
  Keep EV-6 unchanged in meaning.
  Run no model and no network call in each case.
  Evidence: `91b70eb766b8ee8744f2ef5c970e413782d64c9a` adds R-DT-1 to
  R-DT-4 in `harness/tests/meta/evidence-file.test.ts` and R-DT-5 to R-DT-6
  in `harness/tests/meta/standing-routine.test.ts`.
  `heavy-run.sh` on the evidence file gave exit 1, 145 passed, 3 failed.
  The failing cases are R-DT-1, R-DT-2 and R-DT-4.
  Each fails on the current code with exit 2 and the message
  `unrecognized arguments: --job-output`.
  R-DT-3 passes on purpose as the EV-6 guard (no flag, listed path dirty:
  exit 2 with the dirty-tree message).
  `heavy-run.sh` on the standing-routine file gave exit 1, 95 passed,
  2 failed.
  The failing cases are R-DT-5 and R-DT-6.
  The job copy leaves the six ingest outputs dirty and the exporter stub
  receives no `--job-output` value (`[]`), so the job exits 2.
- [x] 2.32 `96050f8` Red gate: Run the gate test files through `heavy-run.sh`, one file
  at a time. Save the logs under `measure/runs/bench_evidence_20261207/`.
  Owner role: mid-red.
  Gate command: `measure_interphase_checks.py role-gate --role mid-red --track
  bench_evidence_20261207 --phase "Phase 2e: Part B ingest dirty-tree fix (FR-26)"
  --baseline e3d7f0b`.
  Record the exit code and the failing R-DT case names in this task.
  Evidence: gate exit code 0 (`PASS: mid-red gate passed`) with
  `RED_TEST_COMMAND` on both files at `91b70eb`.
  Failing R-DT cases: R-DT-1, R-DT-2, R-DT-4 in the evidence-file run (145
  passed, 3 failed) and R-DT-5, R-DT-6 in the standing-routine run (95
  passed, 2 failed).
  R-DT-3 passes as the EV-6 guard.
  Log: `measure/runs/bench_evidence_20261207/red-p2e-a8cf717.log`.
- [x] 2.31a `4b22cdd` Red test fix: Make R-DT-5 model the real job. Owner role: mid-red.
  Install the exporter stub before the job-copy seed commit.
  The stub then counts only the six ingest outputs as dirty.
  Keep the contract: the job exits 0 or 3 and the stub receives six paths.
  Add R-DT-5b: an unrelated tracked change still fails the job with exit 2
  and the list passed.
  Weaken no assertion.
  Evidence: `4b22cdd` repairs R-DT-5 in
  `harness/tests/meta/standing-routine.test.ts`.
  With Green's implementation in the working tree, `heavy-run.sh` gave
  exit 0; 98 passed, 0 failed.
  With the two implementation files stashed, the same command gave exit 1;
  95 passed, 3 failed: R-DT-5, R-DT-5b and R-DT-6.
  R-DT-5 and R-DT-6 fail on the missing `--job-output` list, not on a
  setup error.
  Log: `measure/runs/bench_evidence_20261207/red-p2e-fix-96050f8.log`.
- [x] 2.33 `f291a55` Green: Implement FR-26 in `harness/export-evidence.py` and
  `harness/cron-daily.sh`. Owner role: jr-green.
  Make the smallest change.
  Add the repeatable `--job-output` flag to the clean-tree check.
  Pass the six ingest outputs from `PUBLISH_ALLOW` on every export call.
  Keep the exit 2 message and the no-write rule for an unlisted path.
  Change no other exit path.
  Run the gates on local `main`.
  Do not push anything. Evidence: `f291a55`. The exporter ignores only exact
  listed tracked paths when the flag is present. The flag rejects absolute
  paths and any path containing `..`. Without the flag, the existing check
  stays unchanged. The job derives its six output arguments from
  `PUBLISH_ALLOW`; no broader tree is allowed. `evidence-file.test.ts` exits
  0 (148 passed), `standing-routine.test.ts` exits 0 (98 passed),
  `bash -n harness/cron-daily.sh` exits 0, and `python3 -m py_compile
  harness/export-evidence.py` exits 0. The gate run is recorded in task 2.34.
- [x] 2.34 `f291a55` Green gate: Run the Phase 2e gates through `heavy-run.sh`. Save the
  logs under `measure/runs/bench_evidence_20261207/`. Owner role: jr-green.
  Run the standing-routine file, the watch-catalog file, and the evidence-file
  file.
  Run G-META-1, G-META-2, PROJECT_CHECKS, and PROJECT_LINT.
  Require `new_red=0` on PROJECT_CHECKS.
  Record the exit codes and the counts in this task. Evidence at HEAD
  `7754d4f` with the Phase 2e implementation `f291a55` in the tree.
  - Standing routine: exit 0; 98 passed, 0 failed. Log:
    `measure/runs/bench_evidence_20261207/green-gate-p2e-standing-routine-7754d4f.log`.
  - Watch catalog: exit 0; 23 passed, 0 failed. Log:
    `measure/runs/bench_evidence_20261207/green-gate-p2e-watch-catalog-7754d4f.log`.
  - Evidence file: exit 0; 148 passed, 0 failed. Log:
    `measure/runs/bench_evidence_20261207/green-gate-p2e-evidence-file-7754d4f.log`.
  - G-META-1: exit 0; 64 files, 1,482 tests passed. Log:
    `measure/runs/bench_evidence_20261207/green-gate-p2e-g-meta-1-7754d4f.log`.
    The first attempt exited 1 on one suite. The suite
    `tests/meta/scenario-parser.test.ts` could not launch a browser: the
    Playwright cache held no browser build 1234. A `npx playwright
    install chromium` run through `heavy-run.sh` added build 1234 to the
    cache. No repository file changed. The re-run gave the result above.
  - G-META-2: exit 0; 64 files, 1,482 tests passed. Log:
    `measure/runs/bench_evidence_20261207/green-gate-p2e-g-meta-2-7754d4f.log`.
  - PROJECT_CHECKS: exit 0; `files=28 tests=495 failed=34 known_red=35
    new_red=0`. The 34 failures are the allowed baseline reds. Log:
    `measure/runs/bench_evidence_20261207/green-gate-p2e-project-checks-7754d4f.log`.
  - PROJECT_LINT: exit 0. The log of this run is 0 bytes. The readable log
    is
    `measure/runs/bench_evidence_20261207/green-gate-p2e2-project-lint-e138911.log`
    and it holds `exit=0`.
  The six PM-owned `docs/` files stayed dirty during every gate run. No
  gate read them as a new red.

- [x] 2.39 `827a24a` Red: Update the tests that assert six paths to seven. Owner role:
  mid-red.
  `827a24a`. The seven-path list is the six ingest outputs plus
  `docs/assets/data/evidence.json`. `JOB_OUTPUT_PATHS` is the new constant;
  `INGEST_DOC_PATHS` and `INGEST_OUTPUTS` stay six for the ingest hook.
  R-DT-5, R-DT-5b, R-DT-6 and the four ADV-DT-11 rows now require seven
  values and the exact seven-path list. R-DT-1 commits and dirties the
  seven listed paths. ADV-DT-12 is unchanged (no export call, so no path);
  ADV-DT-15 stays the control.
  Evidence at HEAD `8be8e97` (production unchanged):
  - `tests/meta/evidence-file.test.ts`: exit 0; 158 passed. R-DT-1 passes
    as the flag guard.
  - `tests/meta/standing-routine.test.ts`: exit 1; 9 failed | 97 passed
    (106). Failing: R-DT-5, R-DT-5b, R-DT-6, ADV-DT-11 (normal picked day,
    FR-25 skip day, list mode picked day, list mode skip day),
    ADV-DT-13, ADV-DT-14.
  - R-DT-5, R-DT-5b, R-DT-6 and ADV-DT-11 fail on the six-versus-seven
    count. ADV-DT-13 and ADV-DT-14 fail because day 2 exits 2 with
    `dirty tree: the repository has uncommitted changes`.
  Weaken no assertion.
  Write tests only.
- [x] 2.40 `0429562` Red gate: Run the gate test files through `heavy-run.sh`, one file
  at a time. Save the logs under
  `measure/runs/bench_evidence_20261207/`. Owner role: mid-red.
  Run the role gate `measure_interphase_checks.py role-gate --role mid-red
  --track bench_evidence_20261207` with baseline `e3d7f0b`.
  ADV-DT-13 and ADV-DT-14 are red by design.
  Record the exit code and the failing case names in this task.
  Gate at baseline `e3d7f0b`: exit 1.
  `FAIL: Mid Red changed non-test/non-Measure files`;
  `FAIL: - harness/cron-daily.sh`; `FAIL: - harness/export-evidence.py`.
  Cause: the phase baseline predates the Phase 2e Green commit `f291a55`,
  so the gate reads Green's production files in `e3d7f0b..HEAD`.
  The RED_TEST_COMMAND ran and failed as expected (9 failing cases listed
  in task 2.39).
  Control at `role_base_sha` `8be8e97`: exit 0, `PASS: mid-red gate passed`.
  The Red commit `827a24a` holds tests and Measure docs only.
  Log: `measure/runs/bench_evidence_20261207/red-p2e-seventh-8be8e97.log`.
- [x] 2.39a `9eba371` Red test fix: Assert on the path values that the R-DT-5 stub logs.
  Owner role: mid-red.
  `exportArgvStub` logs only the `--job-output` path values.
  `jobOutputValues` then finds no flag token and counts zero.
  Assert the seven logged values, equal to `JOB_OUTPUT_PATHS` sorted, with
  no duplicate.
  Keep every R-DT-5 contract: the job exits 0 or 3, the watch then the export
  run once, and the ingest runs once.
  Weaken no assertion.
  Evidence: `9eba371` repairs R-DT-5 in
  `harness/tests/meta/standing-routine.test.ts`.
  With Green's one-line `harness/cron-daily.sh` edit in the working tree,
  `heavy-run.sh` gave exit 0; 106 passed, 0 failed.
  With that edit stashed by an explicit path, the same command gave exit 1;
  97 passed, 9 failed: R-DT-5, R-DT-5b, R-DT-6, the four ADV-DT-11 rows,
  ADV-DT-13 and ADV-DT-14.
  R-DT-5, R-DT-5b, R-DT-6 and ADV-DT-11 fail on the six-versus-seven count,
  not on a setup error.
  ADV-DT-13 and ADV-DT-14 fail on the day-2 exit 2 for the unlisted dirty
  `evidence.json`.
  Log: `measure/runs/bench_evidence_20261207/red-p2e-seventh-fix-0429562.log`.
- [x] 2.41 `b6f813d` Green: Make the smallest change. Owner role: jr-green.
  Pass `docs/assets/data/evidence.json` from `harness/cron-daily.sh` as the
  seventh `--job-output` value.
  Change the exporter only if a defect shows.
  Change no other exit path.
  Run the gates on local `main`.
  Do not push anything.
  Evidence: `standing-routine.test.ts` 106 passed; `evidence-file.test.ts`
  158 passed; `bash -n harness/cron-daily.sh` and
  `python3 -m py_compile harness/export-evidence.py` exited 0.
- [x] 2.42 `b6f813d` Green gate: Run the Phase 2e gates through `heavy-run.sh`. Save the
  logs under `measure/runs/bench_evidence_20261207/`. Owner role: jr-green.
  Run the same gates as task 2.34.
  Require `new_red=0` on PROJECT_CHECKS.
  Record the exit codes and the counts in this task. Evidence at HEAD
  `e138911` with the Phase 2e implementation `b6f813d` in the tree.
  - Standing routine: exit 0; 106 passed, 0 failed. Log:
    `measure/runs/bench_evidence_20261207/green-gate-p2e2-standing-routine-e138911.log`.
  - Watch catalog: exit 0; 23 passed, 0 failed. Log:
    `measure/runs/bench_evidence_20261207/green-gate-p2e2-watch-catalog-e138911.log`.
  - Evidence file: exit 0; 158 passed, 0 failed. Log:
    `measure/runs/bench_evidence_20261207/green-gate-p2e2-evidence-file-e138911.log`.
  - G-META-1: exit 0; `files=64 tests=1500 failed=0 known_red=3 new_red=0`.
    Log: `measure/runs/bench_evidence_20261207/green-gate-p2e2-g-meta-1-e138911.log`.
  - G-META-2: exit 0; `files=64 tests=1500 failed=0 known_red=3 new_red=0`.
    Log: `measure/runs/bench_evidence_20261207/green-gate-p2e2-g-meta-2-e138911.log`.
  - PROJECT_CHECKS: exit 0; `files=28 tests=495 failed=34 known_red=35
    new_red=0`. The 34 failures are the allowed baseline reds. Log:
    `measure/runs/bench_evidence_20261207/green-gate-p2e2-project-checks-e138911.log`.
  - PROJECT_LINT: exit 0 (`exit=0` in the log). Log:
    `measure/runs/bench_evidence_20261207/green-gate-p2e2-project-lint-e138911.log`.
  The seven gates ran one at a time through `heavy-run.sh` with
  `--maxWorkers=1`. The six PM-owned `docs/` files stayed dirty during every
  gate run. No gate read them as a new red.

## Phase 2b: Part B reviews and acceptance (Part B, due 2026-12-11)

- [x] 2.21 `20c66df` Closure check. Re-run reviews A, B and C as a closure
  check. Re-run adversarial testing as a closure check.
  Check only the FR-24 findings at `0895423`.
  Check the live file in the same pass.
  Owner roles: review-a, review-b, review-c, adversarial-testing.
  Review A passed at `17265f1`.
  Review B passed at `17265f1`.
  Review C passed at `17265f1`.
  Adversarial testing passed at `17265f1`.
  Artifacts: `measure/runs/bench_evidence_20261207/review-a-p2c-17265f1.json`,
  `measure/runs/bench_evidence_20261207/review-a-p2c-17265f1.log`,
  `measure/runs/bench_evidence_20261207/review-b-p2c-17265f1.json`,
  `measure/runs/bench_evidence_20261207/review-b-p2c-17265f1.log`,
  `measure/runs/bench_evidence_20261207/review-c-p2c-17265f1.json`,
  `measure/runs/bench_evidence_20261207/review-c-p2c-17265f1.log`,
  `measure/runs/bench_evidence_20261207/adversarial-p2c-17265f1.json`, and
  `measure/runs/bench_evidence_20261207/adversarial-p2c-17265f1.log`.
  The nits went to `measure/tech-debt.md` at `b623ab4`.
  New findings after this round go to `measure/tech-debt.md`.
  A new finding starts a round only on a live input fault.
- [x] 2.26 `0e94144` Review A: Check the routine text against FR-9 and FR-25. Owner role:
  review-a.
  Check the skip-day rule, the day record, and the exit codes.
-   PASS at `0e94144` (deepseek/deepseek-flash#high, run_id 9809).
- [x] 2.27 `0e94144` Review B: Check the budget rules and the dated Go rule of FR-10
  against FR-25. Owner role: review-b.
  Check that a skip day starts no batch and reads no budget.
-   PASS at `0e94144` (deepseek/deepseek-flash#high, run_id 9810).
- [x] 2.28 `0e94144` Review C: Check that the daily job and the routine text follow
  FR-25. Owner role: review-c.
  Check the job paths, the day record, and the publication allowlist.
-   PASS at `0e94144` (opencode/hy4-flash-free#high, run_id 9799).
- [x] 2.29 `b008bd2` Adversarial: Try to keep the old behavior alive. Owner role:
  adversarial-testing.
  Try a skip day that publishes nothing, a skip day that skips the export,
  and a skip day that writes no record.
  PASS (deepseek/deepseek-flash#high, run_id 9813); tests commit `b008bd2`:
  9 cases ADV-SK-1..8, standing-routine 95 passed.
- [x] 2.30 `a9afd6c` Phase acceptance: Check Phase 2d and Phase 2e against the spec and
  the plan at the final HEAD after task 2.42.
  It audits the HEAD after task 2.42.
  Run the three gate commands from the Test commands section. Owner role:
  phase-acceptance.
  Evidence: PASS at `a9afd6c`. No blocking finding is open. The route was
  claude-agent/sonnet#xhigh, run_id 9919. The role gate ran at baseline
  `77ba5f4` and printed `PASS: phase-acceptance gate passed`. Its exit code
  is 0.
  - Standing routine: exit 0; 111 passed, 0 failed. Log:
    `measure/runs/bench_evidence_20261207/accept-p2e-standing-routine-a9afd6c.log`.
  - Watch catalog: exit 0; 23 passed, 0 failed. Log:
    `measure/runs/bench_evidence_20261207/accept-p2e-watch-catalog-a9afd6c.log`.
  - Evidence file: exit 0; 165 passed, 0 failed. Log:
    `measure/runs/bench_evidence_20261207/accept-p2e-evidence-file-a9afd6c.log`.
  - G-META-1: exit 0; `files=64 tests=1512 failed=0 known_red=3 new_red=0`. Log:
    `measure/runs/bench_evidence_20261207/accept-p2e-g-meta-1-a9afd6c.log`.
  - G-META-2: exit 0; `files=64 tests=1512 failed=0 known_red=3 new_red=0`. Log:
    `measure/runs/bench_evidence_20261207/accept-p2e-g-meta-2-a9afd6c.log`.
  - PROJECT_CHECKS: exit 0; `files=28 tests=495 failed=34 known_red=35
    new_red=0`. Log:
    `measure/runs/bench_evidence_20261207/accept-p2e-project-checks-a9afd6c.log`.
  - PROJECT_LINT: exit 0. Log:
    `measure/runs/bench_evidence_20261207/accept-p2e-project-lint-a9afd6c.log`.
  Live day 1 agrees with FR-26. Commit `7801ba4` holds the seven job-output
  paths only. The evidence revision rose from 10 to 11. The `bench_commit`
  `b583195` was the local HEAD at export time. The day record is
  `reports/daily/2026-12-10.json`.
  The artifacts are
  `measure/runs/bench_evidence_20261207/phase-acceptance-p2e-a9afd6c.json` and
  `measure/runs/bench_evidence_20261207/phase-acceptance-p2e-a9afd6c.log`,
  with the seven `accept-p2e-*-a9afd6c.log` files.
  The four nits went to this plan and to `measure/tech-debt.md`.
  Day 2 and task 2.8 stay open.
- [x] 2.35 `2399332` Review A: Check the routine text against FR-26 for Phase 2e. Owner
  role: review-a. Assign a fresh pick. Use a model family other than Red and
  Green.
  Check the flag, the exact-path rule, and the exit 2 path on the new HEAD.
  Rerun on the HEAD after 2.42: done at `2399332`.
  - History: the a260e1c round passed with role gate exit 0 on route
    volcengine-agent-plan/glm-5.4#high and five nonblocking notes.
  - Evidence: PASS at `2399332`, role gate exit 0, route
    minimax-cn-coding-plan/MiniMax-M3.1-Flash.
    Test counts: evidence-file 158, standing-routine 106.
    One nonblocking note (F1).
    Artifacts: `review-a-p2e-2399332.json` and `.log`.
- [x] 2.36 `2399332` Review B: Check the budget rules and the dated Go rule of FR-10
  against the Phase 2e change. Owner role: review-b. Assign a fresh pick. Use
  a model family other than Red and Green.
  Check that the new export call reads no budget and starts no batch.
  Rerun on the HEAD after 2.42: done at `2399332`.
  - History: the a260e1c round passed with role gate exit 0 on route
    volcengine-agent-plan/glm-5.4#high and four nonblocking notes.
  - Evidence: PASS at `2399332`, role gate exit 0, route
    minimax-cn-coding-plan/MiniMax-M3#high.
    Nonblocking notes: B-F5, B-F6, B-F7.
    Artifacts: `review-b-p2e-2399332.json` and `.log`.
- [x] 2.37 `2399332` Review C: Check that the daily job and the routine text follow
  FR-26. Owner role: review-c. Assign a fresh pick. Use a model family other
  than Red and Green.
  Check the passed path list, the `PUBLISH_ALLOW` source, and the excluded
  trees.
  Rerun on the HEAD after 2.42: done at `2399332`.
  - History: the a260e1c round had no route: two opencode/hy4-flash-free
    attempts hit the free limit.
  - Evidence: PASS at `2399332`, role gate exit 0, route
    minimax-cn-coding-plan/MiniMax-M3.1-Flash.
    Nonblocking notes: N1 to N5.
    Artifacts: `review-c-p2e-2399332.json` and `.log`.
- [x] 2.38 `2399332` Adversarial: Try to keep the old exit 2 alive for Phase 2e. Owner
  role: adversarial-testing. Assign a fresh pick. Use a model family other
  than Red and Green.
  Try an unlisted dirty path beside a listed path, a staged unlisted change,
  a prefix path, and a path list that holds `docs/`.
  Rerun on the HEAD after 2.42: done at `2399332`.
  - History: the a260e1c round failed with blocking finding F1; tests
    f11f626 (ADV-DT-1..15); result 260c7d7; role gate exit 1.
  - Evidence: PASS at `2399332`, route
    minimax-cn-coding-plan/MiniMax-M3.1-Flash.
    Tests: `f11f626` (ADV-DT-1..15) and `cf86262`/`714ea10` (ADV-DT-16..29
    less two removed rows).
    Final counts: evidence-file 165, standing-routine 111, 0 failed.
    Role gate exit 0 at `e54037e`.
    Mutation runs turned rows red.
    Artifacts: `adversarial-p2e-2399332.json` and `.log`.
  - Late finding F1: tech-debt (a hand edit of the job's own evidence.json
    triggers it, not a live input of task 2.8; the lenient previous read
    predates FR-26; Review B graded the same issue B-F5/B-F6 as nits).
  - Late finding F2: a tampered whole number is carried into the publication
    (`measure/tech-debt.md`, Adversarial F2).
  - Late finding F3: the post-push fast-forward is refused behind `|| true`
    when the files are dirty or local main is ahead. The published
    `bench_commit` can then be absent from the origin history until main is
    pushed (`measure/tech-debt.md`, Adversarial F3).
  - Late finding F4: a stale ADV-DT-10 comment
    (`measure/tech-debt.md`, Adversarial F4).
- [x] 2.10 `1682500` Review A. Check the routine text against FR-9 and FR-9a: the steps, the
  routed-list and request-file inputs, the watch events, and the named
  retired steps. Owner role: review-a.
  Evidence: The first round at `0895423` failed with F1 (Go freeze guard).
  The first round at `0895423` failed with F2 (left-model effect).
  Phase 2c fixed both findings.
  U1 is `787a888` with seam `85fcf33`.
  U2 commits are `2081e8c` and `57c0fef`.
  The closure pass is at `17265f1`.
  Artifact: `measure/runs/bench_evidence_20261207/review-a-p2c-17265f1.json`.
- [x] 2.11 `1682500` Review B. Check the budget, the 80 percent stop rule, and the
  dated Go rule of FR-10 (end date 2026-12-18; no non-Go batch path in
  this track). Owner role: review-b.
  Evidence: Review B passed at `0895423`.
  Artifact: `review-b-p2-0895423.json`.
  Review B passed again at `17265f1`.
  Artifact: `review-b-p2c-17265f1.json`.
- [x] 2.12 `1682500` Review C. Check that the daily job, the two routine invokers,
  and the README method section all follow the routine text, with no
  parallel path left. Owner role: review-c.
  Evidence: The first round at `0895423` failed with README timer text (C-F1).
  The first round at `0895423` failed with the monthly 80 percent claim (C-F2).
  Phase 2c fixed both findings.
  U3 is `a16d1f7`.
  U4 commits are `97ed437` and `cd65bb5`.
  The closure pass is at `17265f1`.
  Artifact: `review-c-p2c-17265f1.json`.
- [x] 2.13 `20c66df` Adversarial. Try to keep the old behavior alive: a Go-only pick,
  a skipped watch event, a scoreless run that silently drops real-work
  changes, a budget without a stop. Owner role: adversarial-testing.
  Evidence: Adversarial testing passed at `17265f1`.
  Artifact: `adversarial-p2c-17265f1.json`.
  The Phase 2 Red rows cover the routine-level cases.
  The cases are the Go-only pick, the skipped watch event, the scoreless run, and the budget without stop.
  The closure replay covers the routine-level cases.
  The fix round changed the audited code.
  The closure replay replaced the adversarial replay at `0895423`.
- [x] 2.14 `3cbbe5a` UX browser review. NOT APPLICABLE per test-strategy.md default
  D10 (the track governs no page; `evidence.json` is data and no page
  reads it). Closed under the section 1.2 browser rule with the strategy
  commit `3cbbe5a0f8d5600ec99c8687f32a5aeb9d252fee` on this line as
  evidence; no browser run. Owner role: ux-browser-review.
- [x] 2.15 `b08ea66` Phase acceptance. Check Phase 2 against the spec and the plan.
  Run the three gate commands from the Test commands section. Owner role:
  phase-acceptance.
  Phase 2 acceptance passed at `77ba5f4` with no blocking finding.
  The artifacts are `phase-acceptance-77ba5f4.json` and
  `phase-acceptance-77ba5f4.log`.
  The nits went to tech debt in commit 2 at `e687f4c`.
  The targeted files gave 76, 23 and 144 passed checks.
  G-META-1 and G-META-2 gave `new_red` 0.
  PROJECT_CHECKS gave `new_red` 0 with 34 baseline failures.
  PROJECT_LINT gave exit 0.
- [x] 2.16 `b6f813d` Report to the PM tools session: the part B commit ids on `main`,
  the routine path, and the "facts changed" list (routine live, retired
  steps, follower files changed, two publication days). Send before the
  2026-12-11 due date. Owner role: jr-green.
  The orchestrator sends this report to the PM in its reply on 2026-12-11.
  Report text:
  - Part B commit ids on `main`. Every id resolves. Local `main` is
    `f232203`.
    - Routine text and followers. The routine text is `f5d4bdb`
      (`harness/standing-routine.md`).
      `git show` confirms these follower files:
      `682d126` changes `README.md` and `harness/standing-routine.md`;
      `a25da2e`, `d7bc6a3` and `8cc7bbf` change `harness/cron-daily.sh`;
      `94432eb` changes `harness/model-guide/review-run.sh` and
      `harness/model-guide/review-set.ts`;
      `fd511a8` changes `harness/daily-pick.ts`;
      `798c276` changes `harness/cron-daily.sh` and adds the once-per-job
      guard (4 lines);
      `97ed437` and `cd65bb5` change the `README.md` method section.
    - Watch module: `1ef0769` (`harness/watch-catalog.py`).
    - Once-per-job guard: `798c276`.
    - Phase 2c: Red `09540a3`; Green `17265f1`; acceptance `77ba5f4`.
    - Phase 2d FR-25: Red `46897ac`; Green `863916b`; role gate
      `0e94144`.
    - Phase 2e FR-26: Red `91b70eb`, `4b22cdd`, `827a24a` and
      `9eba371`; Green `f291a55` and `b6f813d`.
    - Phase acceptance 2.30: `a9afd6c`.
    - Live day 1: 2026-12-10, revision 11, publish `7801ba4`.
    - Live day 2: 2026-12-11, revision 12, publish `30e03fc`.
    - `origin/main` is `30e03fc`. It holds the two publish commits.
    - Local `main` holds the merge `33b99e5` and then `f232203`.
    - Local `main` is 49 commits ahead of `origin/main`.
  - Routine path: `harness/standing-routine.md`.
  - Facts changed:
    - The routine is live on `main`. The daily job runs the routine, the
      watch, the exporter once, and the publish. The timer at 01:00 ICT
      wrote day 2.
    - Two steps are retired. They are the Go-only pick and the
      scoreless-run skip. `harness/standing-routine.md` names both in
      "Retired steps".
    - The follower files changed. `git show` confirms the file list
      above.
    - Two publication days exist. Revision 11 is 2026-12-10 and revision
      12 is 2026-12-11. Both are frozen days under the Go freeze until
      2026-12-18. Both exit 3 SKIP with the reason `go-guard monthly used
      100 percent`.
    - The exporter now accepts the job's own seven `docs/` outputs
      (FR-26).
    - FR-25 gives a skip-day refresh.
    - Local `main` is not pushed. `origin/main` holds only the two publish
      commits. The job cannot fast-forward local `main` until main is
      pushed. Each publish day needs a merge of `origin/main` into
      `main`.
    - Go batches resume only after 2026-12-18. The revision 11 test
      repeats after the reset.
    - Part C is dated 2026-12-20.

## Phase 3: Ratings design note and track closeout (Part C, due 2026-12-20)

- [x] 3.1 `5ecfcba` Write the one-page design note at
  `measure/tracks/bench_evidence_20261207/design-note-ratings.md`. It covers
  the Bradley-Terry fit, the rolling window, the batch-score start value,
  the rating interval, blindness to subscription and cost, the smallest duel
  count for a published rating, and the part C date of 2026-12-20 with its
  reason. Owner role: jr-green.
  Evidence: the note is 449 words on 61 lines, with the fact `wc -w` gave.
  The note holds the count line `Smallest duel count: 12`, the part C date
  line, and the 2026-12-18 reset line of the design. It adds no code and no
  data change.
- [x] 3.2 `fce53f2` Final acceptance. Check the whole track at the final HEAD. Owner
  role: final-acceptance.
  Evidence: PASS at HEAD `fce53f2`, no blocking finding. Audit record:
  `measure/runs/bench_evidence_20261207/final-acceptance-fce53f2.json` and
  `measure/runs/bench_evidence_20261207/final-acceptance-fce53f2.log`.
  Route deepseek/deepseek-flash#high (run_id 10035).
  Route deviation: deepseek-flash wrote only Red tests in Phases 2d and 2e and
  never product code, so it may accept. It differs from Review A
  (minimax-cn-coding-plan) and from phase acceptance
  (claude-agent/sonnet#xhigh; glm for Phase 1). The PM accepted the deviation
  on 2026-12-11 01:35.
  Gates at `fce53f2`: evidence-file 165 passed (PASS=169, FAIL=0);
  standing-routine 111 (PASS=111, FAIL=0); watch-catalog 23 (PASS=23);
  PROJECT_TESTS 299 passed; G-META-1 and G-META-2 files=64 tests=1512
  new_red=0; PROJECT_CHECKS files=28 tests=495 failed=34 known_red=35
  new_red=0; PROJECT_LINT exit 0.
  Plan state: 102 `[x]` tasks, each with a commit SHA. Task 1.32 and task 3.4
  stay deferred (Go reset 2026-12-18; Part C date 2026-12-20).
  Four nonblocking record nits F1 to F4: a task 1.14 Review C wording claim, a
  0-byte Phase 2e lint log, a later-commit coverage note, and the carried
  Phase 2d/2e record nits. None blocks acceptance.
- [x] 3.3 `62d77b9` Closeout. Archive the track record and report to the PM tools
  session with what changed, the commit ids, and the "facts changed" list.
  Closeout may pass with task 3.4 still open: 3.4 waits on a card that does
  not exist yet, so it is deferred work, not unfinished work.
  Evidence: pre-closeout HEAD 62d77b9 (final acceptance passed at fce53f2
  and the closeout base is 62d77b9). The archive commit b8b69e6 moves the
  track to measure/archive/bench_evidence_20261207 and the closeout record
  commit writes measure/runs/bench_evidence_20261207/closeout-b8b69e6.json.
- [b] 3.4 Part C build (duel ratings in the exporter and the `ratings` entries) (deferred:orchestrator). It waits for the expected second card with the duel result format; when the card arrives the work moves to its own track. It waits for the 2026-12-20 Part C date. Owner role: jr-green.

## Backlog

Follow-up items, not tasks. No item here carries a marker or blocks
closeout.

- Non-Go batch run path: `harness/run.sh` accepts only opencode-go (plus
  local and one Ark route). A later track adds a run path for routed
  non-Go models; until then they get `counted: false` `"no evidence"`
  rows and `skipped` answers.
