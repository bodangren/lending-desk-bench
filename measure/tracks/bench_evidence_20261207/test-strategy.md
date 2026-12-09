# Test strategy — bench_evidence_20261207

This strategy tells Red, Green, Review A, Review B, Review C, the adversarial
role and the final acceptance role how the track is proved. Spec: `spec.md`.
Plan: `plan.md`. Card: `~/Desktop/advantage-pr/measure/sets/pm_orch_20261206.bench-card.md`.

This strategy follows the spec and plan at commit `05924ec` (the final card
amendment, the run_check filter). It replaces every earlier left-pick rule.

The track makes one data file and one routine. Part A (Phase 1) makes
`docs/assets/data/evidence.json` with `harness/export-evidence.py`. Part B
(Phase 2) rewrites the daily routine and adds `harness/watch-catalog.py`.
Part C (Phase 3) is a one-page note. Three facts decide the gates:

- The exporter is a Python script. Vitest runs it as a child process on
  fixtures. A test never reads a live file or the network (NFR-2).
- Part B changes `harness/cron-daily.sh` and `harness/daily-pick.ts`. The
  `harness/schedule-tests` folder pins both files, and the track must not edit
  that folder (spec F32). The schedule gate therefore compares against a
  recorded baseline (section 2.4).
- The checkout is shared with the tracks `go_catalog_20261203` and
  `site_prose_20261206`. Section 1.4 gives the rules.

## 1. Scope, risk and phase bases

### 1.1 Files the track owns

| File | Owner | Kind | State at base |
|---|---|---|---|
| `harness/tests/meta/evidence-file.test.ts` | Red, Phase 1 | live behavior (exporter on fixtures) plus one artifact family (EV-90) | absent |
| `harness/tests/meta/standing-routine.test.ts` | Red, Phase 2 | artifact (routine text, README, header) plus wiring behavior (job copy in a scratch repo) | absent |
| `harness/tests/meta/watch-catalog.test.ts` | Red, Phase 2 | live behavior (watch module and exporter on fixtures); see default D1 | absent |
| `harness/tests/meta/fixtures/evidence/**` | Red | fixtures, section 4.3 | absent |
| `harness/export-evidence.py`, `harness/watch-catalog.py`, `harness/standing-routine.md` | Green | product | absent |
| `docs/assets/data/evidence.json` | Green, task 1.7 | published output | absent |
| `measure/tracks/bench_evidence_20261207/design-note-ratings.md` | Phase 3 | document | absent |

### 1.2 Risk class and review applicability

| | Phase 1 (Part A) | Phase 2 (Part B) | Phase 3 (Part C) |
|---|---|---|---|
| Risk class | high | critical | low |
| Review A, correctness | applicable | applicable | applicable, light |
| Review B, security and data | applicable | applicable | not applicable |
| Review C, API and contract | applicable | applicable | not applicable |
| Adversarial testing | applicable | applicable | not applicable |
| UX browser review | not applicable | not applicable (rule below) | not applicable |

Why these classes:

- Phase 1 publishes a public file that advantage-pr reads to choose models.
  A wrong row misleads a cost decision. It holds no secret and changes no
  existing pipeline. Class: high.
- Phase 2 edits the job that commits and pushes to `main` every day. It
  retires the Go-only pick and the scoreless skip. A fault publishes wrong or
  leaking data daily, or stops the daily publication. Class: critical.
- Phase 3 writes one document. Class: low.

Review scopes. These add to the plan wording of tasks 1.10 to 1.13 and 2.10 to
2.13. They do not replace it.

| Review | Phase 1 scope | Phase 2 scope |
|---|---|---|
| A | count rule for each source file, identity keying, tokens producer-only, request answers, no-evidence rows, suite hashes, the run_check filter (a `left_pick = 1` run, a state other than `checked`, an unmarked run or a NULL mark never enters a sum; the key appears only when the filter applied) | routine text against FR-9 and FR-9a: five steps, two retired steps, five watch events, request-file input |
| B | no private path or key field in `evidence.json`; the leak check runs on the publish candidate before the push; `PUBLISH_ALLOW` gains exactly one path; the run_check database opens read-only and nothing writes it | the leak scan still precedes the push when the evidence step runs; the routine and README name no private path; the budget stop holds |
| C | schema stability (the optional `real_work_filter` key adds no schema number), atomic publication, exit codes 0/1/2/3, seams (eleven), no network import | exit codes 0/2 of the watch module, the three followers agree, no parallel old path, `cron-daily.sh` rebased before the edit |
| Adversarial | hostile rows: malformed, duplicate, null `canonical_id` collision, renamed envelope, empty routed list, failed catalog read must not retire a route, a `left_pick = 1` run that leaks into a sum, a state other than `checked` that leaks in, a table or column that is missing, and the other attacks of plan task 1.13 | keep the old behavior alive: Go-only pick, skipped watch event, scoreless run that drops changes, budget without a stop |

UX browser review rule. The spec governs no page, template, page script or
stylesheet. `evidence.json` is data. No page reads it. The review is not
applicable unless the check below prints a path:

```bash
git diff --name-only <phase2_base_sha>..HEAD -- harness/generate-model-pages.py harness/build-html-report.py docs/assets/js docs/assets/css
```

The daily job regenerates `docs/index.html` and `docs/models/*.html` from
data with generators that this track does not change. That is no page change
of this track. Plan task 2.14 closes as "not applicable" with this check as its
evidence. If the check prints a path, the orchestrator runs task 2.14 with the
`PROJECT_DEV_URL` of section 3.1.

### 1.3 Phase base capture points

No SHA sits in this file, because this file sits inside the first commit.

| Base | SHA to capture | Capture point |
|---|---|---|
| Phase 1 base | the strategy commit `measure(bench_evidence): write the test strategy` | right after it lands, before the Red role starts: `git log -1 --format=%H --grep='^measure(bench_evidence): write the test strategy$'` |
| Phase 1 Green base | the last Part A Red commit (the commit that closes plan task 1.5) | right after task 1.5, before task 1.6 |
| Phase 2 base | the commit that closes plan task 1.15 (the last Phase 1 commit) | right after Phase 1 closes, before task 2.1 |
| Phase 2 Green base | the last Part B Red commit (the commit that closes plan task 2.4 and its Red run log) | right after task 2.4, before task 2.5 |
| Phase 3 base | the commit that closes plan task 2.16 | right after Phase 2 closes, before task 3.1 |

Rules:

- Find the strategy commit by its subject, not by `HEAD`. Commits of the other
  tracks may land after it. The role handoff also states its SHA.
- The `role_base_sha` `4ec059bd8f124b45cf7a531e624c0e422b6a4b0c` and the spec
  base `9f4ff1f17ee3bfd2120cb0977b88aedae6697492` are history. They are not
  phase bases.
- The `--changed <sha>` inner loop of the root `AGENTS.md` is not valid proof
  for this track. Vitest selects tests through the module graph. A Python
  script and a JSON fixture that a test reads with `fs` or a child process
  are outside that graph. A change to `export-evidence.py` can select no test.
  Every Red and Green command below names its test files. The orchestrator
  never reads an empty `--changed` selection as a pass (A4).

### 1.4 Shared checkout facts

- At the start of this role, `harness/export-site-data.py` and
  `harness/regrade-run.sh` carried uncommitted edits of `go_catalog_20261203`.
  They landed as `17bf18d` during the role. `HEAD` then moved from `4ec059b`
  to `ec58ddb`. The range holds ten `go_catalog` commits and `05924ec`, the
  final card amendment to this track's spec and plan. The files outside
  `measure/` that changed are `harness/export-site-data.py`,
  `harness/regrade-run.sh`, `harness/tests/meta/score-run-snapshot.test.ts` and
  `tech-debt.md`. No file that a schedule test reads changed.
- `harness/export-site-data.py` is modified by other tracks (`go_catalog`,
  `site_prose`). It is not a governed file of this track. Part A tests must
  not read the live tree. Part A reads site data only through the committed
  files `docs/assets/data/*.json`, and tests read fixture copies of them.
- The paths `.opencode/`, `harness/harness/` and `harness/wt.txt` are
  untracked and not the work of this track. Leave them alone.
- Rule T1: no Part A or Part B test reads the live tree, `HOME`, or a live
  data file. Section 4.2 gives the scratch repository that replaces them.
- Rule T2: task 1.7 runs the real export in a clean checkout (a `git worktree`
  of the commit). The shared checkout is dirty by the FR-1 reading "any
  uncommitted change" (accepted risk F12).
- Rule T3: do not run two heavy jobs in this checkout at the same moment during
  a `test:meta:logic` gate. The guard in
  `tests/meta/executor-model-route.test.ts` (F9/FR3) lists the real `runs/`,
  `reports/` and `.tmp/` before and after. A parallel job adds entries there.
  See section 2.3.

## 2. Base evidence

All base runs went through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh` with
`TMPDIR=/tmp/pg-green`, one test file at a time for `schedule-tests`. Each run
set `RESULT_FILE` to a private `/tmp/be-strategy/` path, so no run overwrote
`harness/results.json`. The base tree is `HEAD e909959`. Logs sit in
`measure/runs/bench_evidence_20261207/`.

### 2.1 Run table

| Run | Command (shortened) | Result | Log |
|---|---|---|---|
| Aggregate, at `e909959` | `test:meta:logic` (same vitest arguments as the script) | exit 0; `Test Files  59 passed (59)`; `Tests  1166 passed (1166)` | `base-meta-logic.log` |
| Aggregate, `BENCH_TRACK=change`, at `e909959` | `BENCH_TRACK=change npm run test:meta:logic` | exit 1: one suite-level failure in `executor-model-route.test.ts` (section 2.3); `Tests  1166 passed (1166)` | `base-meta-logic-track-change.log` |
| `go_catalog` Red files, at `09424a0` | `score-run-snapshot` and `go-catalog-preflight-hardening` | exit 1; `Tests  2 failed | 62 passed (64)`; both failures in `score-run-snapshot` | `base-go-catalog-red-files.log` |
| G-META-1, at `09424a0` plus an uncommitted `regrade-run.sh` fix | the value of section 3.4 | exit 1; `files=59 tests=1172 failed=1 known_red=2 new_red=1` with the first baseline (two keys); the one failure is the run-wiring case of section 2.2; the same report against the final baseline (three keys) gives `known_red=3 new_red=0`, exit 0 | `base-g-meta-1.log` |
| G-META-2, same tree | the value of section 3.4 | exit 1; `failed=2`; against the final baseline `new_red=1`: the `executor-model-route` suite guard (section 2.3) | `base-g-meta-2.log` |
| `go-catalog-run-wiring`, alone | one file | exit 1; `Tests  1 failed | 5 passed (6)`; the failure is not a flake | `base-go-catalog-run-wiring-alone.log` |
| `executor-model-route`, alone, twice | one file | exit 0 both times; `Tests  81 passed (81)` | `base-executor-model-route-alone.log`, `base-executor-model-route-alone-2.log` |
| Schedule, 24 files | one `vitest run schedule-tests/<file>` each | 19 failed cases in 5 files, section 2.2 | `base-schedule-<name>.log` |
| Guard files | `leak-check`, `real-work`, `review-set`, `review-run` in `model-guide-tests` | `Test Files  1 failed | 3 passed (4)`; `Tests  16 failed | 174 passed (190)` | `base-model-guide-guards.log` |
| PROJECT_CHECKS value, at the `e909959` tree | section 3.1, one command through `heavy-run.sh` | exit 0; `files=28 tests=495 failed=35 known_red=35 new_red=0`; 803.72 s | `base-project-checks.log` |

The strategy makes no claim that G-META-1 or G-META-2 passed at base. I did
not run either one, end to end, on a quiet and clean tree. The two real runs
happened beside another session's aggregate and an uncommitted `go_catalog`
edit. Section 2.3 gives the rule for that hazard.

### 2.2 Red at base, and why

The meta aggregate. At `e909959`, `test:meta:logic` passed. The `go_catalog`
Green `17bf18d` had made its first Red files pass
(`tests/meta/go-catalog-preflight-hardening.test.ts`, 31 cases, and
`tests/meta/score-run-snapshot.test.ts`, 27 cases). Three things then changed
the aggregate during this role:

- `2d6709a` (`go_catalog` fix round 4) added two Red cases to
  `tests/meta/score-run-snapshot.test.ts`: `RA-20b` (a snapshot candidate that
  is a non-empty directory with mode 0555) and `RA-20c` (a regular unreadable
  file, mode 000). The file holds 33 cases. At `09424a0` the two fail by design.
  `db3a908` (the Green of that round) landed later and made them pass. The
  baseline still lists them, and a known-red case that turns green is allowed.
- On 2026-12-07 at 00:00 UTC the ISO week became `2026w50`. The case `run.sh Go
  preflight wiring keeps the preflight running when the served-file seam is
  absent` in `tests/meta/go-catalog-run-wiring.test.ts` fails alone and in the
  aggregate. With `BENCH_GO_SERVED_FILE` absent, `run.sh` reads
  `reports/go-served-<ISO week>.txt` (`run.sh` line 1271). Only `2026w49` exists,
  so the preflight stops before it fetches. The case passed before the rollover.
  `go_catalog` recorded the cause in the repo-root `tech-debt.md` (`ec58ddb`).
  The case fails again each Monday until the daily job writes that week's served
  file. This track does not own it.
- The aggregate holds 59 files and 1172 cases (1166 at `e909959`, plus six new
  cases in `score-run-snapshot`).

The baseline of section 2.4 holds the exact names.

Red at base, with no owner in this track (35 cases in 6 files):

| File | Failed cases | Reason at base |
|---|---|---|
| `schedule-tests/daily-heavy-steps.test.ts` | H5, H6, H7 (3 of 7) | the scratch repo copies `run.sh` but not `ark-provider.sh`; `run.sh` line 26 sources it |
| `schedule-tests/daily-publish-label.test.ts` | L1 to L5 (5 of 5) | `publish: leak check unavailable`; the scratch repo holds no `model-guide/leak-check.ts` |
| `schedule-tests/daily-publish-notice.test.ts` | N1, N3, N4, N5, N7, N9, N14 (7 of 16) | the same missing leak check |
| `schedule-tests/daily-schedule.test.ts` | 6.4.2, 6.4.11, 6.4.14 (3 of 118) | 6.4.2: the `batch.sh` self-check scrub list; 6.4.11 and 6.4.14: `publish: path outside the allowlist: docs/real-work.html` (the page left the pipeline, the test did not follow) |
| `schedule-tests/opencode-host-isolation.test.ts` | the FR-7 case (1 of 11) | `the run made no OpenCode call` |
| `model-guide-tests/real-work.test.ts` | 16 cases of DS4 to DS26, DS17, RA-4 | `missing .../real-work.html`; the page builder was removed by `site_prose` |

Green at base: the other 19 schedule files. They include
`publish-allow-list.test.ts` (16 cases), `daily-pick-retest.test.ts` (24),
`daily-pick-board.test.ts` (13), `daily-catchup.test.ts` (21) and
`ingest.test.ts` (26). Green at base also: `leak-check`, `review-set` and
`review-run` in `model-guide-tests`.

The track makes none of these failures pass. It never edits a schedule test.

### 2.3 The concurrency hazard

Two sessions run aggregates in this one checkout. They share `runs/`,
`reports/` and `.tmp/`, and the `run.sh` port locks. The test
`tests/meta/executor-model-route.test.ts` lists the real `runs/`, `reports/`
and `.tmp/` before and after its suite (guard F9/FR3). A parallel run adds
entries there, and the guard fails at suite level. This happened in the
`BENCH_TRACK=change` run at `e909959` and in G-META-2. All case counts were
full. Run alone, the same file passed twice: `Tests  81 passed (81)`. The
cause is the concurrency, not the code.

Rule: an aggregate gate runs with no other heavy job in this checkout. Check
`ps` before the run. If only the suite-level key listed under `flaky_suite_guard`
in `base-known-red-meta.json` fails, the orchestrator reruns that one file
alone through `heavy-run.sh`. One alone run with exit 0 clears that key. No
other `NEW RED` key may be cleared this way:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd harness && set -o pipefail && BENCH_META=1 npx vitest run tests/meta/executor-model-route.test.ts --maxWorkers=1"
```

### 2.4 The known-red baselines

Two files in `measure/runs/bench_evidence_20261207/` record what is red at
base. Each holds `base_head`, `files`, `tests_min` and `known_red`, a list of
exact keys of the form `<test file>::<full case name>`.

| File | Covers | `files` | `tests_min` | `known_red` |
|---|---|---|---|---|
| `base-known-red.json` | the 24 schedule files and the four guard files; used by `PROJECT_CHECKS` | 28 | 495 | 35 keys of section 2.2 |
| `base-known-red-meta.json` | the meta aggregate; used by G-META-1 and G-META-2 | 59 | 1172 | 3 keys: `RA-20b`, `RA-20c` and the run-wiring case of section 2.2. The file also holds `flaky_suite_guard` (section 2.3) and the owner text |

The strategy commit adds both. Nobody edits them later. A change needs the
orchestrator, with the reason in the plan.

The compare fails on any red case that is not in `known_red`, on fewer files
than `files`, and on fewer cases than `tests_min`. A known-red case that turns
green is allowed. The compare never filters by a word (A7). I tested the
compare offline on the merged real reports of the base run:

| Input | Result |
|---|---|
| merged base report | exit 0, `files=28 tests=495 failed=35 known_red=35 new_red=0` |
| one passing case flipped to failed | exit 1, `new_red=1`, the case is named |
| a new suite that failed to load | exit 1, `new_red=1` |
| three files missing | exit 1 |
| empty report | exit 1 |
| every case green | exit 0 |

The schedule gate ran end to end once (`base-project-checks.log`). The two
aggregate gates ran end to end as section 2.1 states. Both gates exit 1 on a
new red case, so the mechanics work.

## 3. The gate values

Each value is one shell command string that starts with `cd harness &&`. The
orchestrator runs it through `heavy-run.sh` with `TMPDIR=/tmp/pg-green`. Exit
code 75 means the load guard held the run: retry the same command later. Exit
codes 65, 77 and 201 are infrastructure results, not test results.

### 3.1 The six values (track-end forms)

`RED_TEST_COMMAND` (expects a non-zero exit at each Red round; use the
per-phase form of section 3.2 at Phase 1 and Phase 2):

```
cd harness && BENCH_META=1 npx vitest run tests/meta/evidence-file.test.ts tests/meta/standing-routine.test.ts tests/meta/watch-catalog.test.ts --maxWorkers=1
```

`GREEN_TEST_COMMAND` (expects exit 0):

```
cd harness && BENCH_META=1 npx vitest run tests/meta/evidence-file.test.ts tests/meta/standing-routine.test.ts tests/meta/watch-catalog.test.ts --maxWorkers=1
```

`PROJECT_LINT` (expects exit 0 at track end; at Phase 1 end use the one-file
form of section 3.3):

```
cd harness && python3 -I -c "import ast,sys,glob,json,pathlib;net={'socket','ssl','requests','aiohttp','httpx','ftplib','smtplib','telnetlib','urllib.request','http.client','http.server','xmlrpc.client'};mods=lambda t:['.'*n.level+(n.module or '') for n in ast.walk(t) if isinstance(n,ast.ImportFrom)]+[n.module+'.'+a.name for n in ast.walk(t) if isinstance(n,ast.ImportFrom) and n.level==0 and n.module for a in n.names]+[a.name for n in ast.walk(t) if isinstance(n,ast.Import) for a in n.names];bad=[(p,m) for p in sys.argv[2:] for m in mods(ast.parse(pathlib.Path(p).read_text(encoding='utf-8'),filename=p)) if m.split('.')[0] not in sys.stdlib_module_names or m in net or m.split('.')[0] in net];fx=sorted(glob.glob(sys.argv[1]+'/**/*.json',recursive=True));[json.load(open(f,encoding='utf-8')) for f in fx];sys.exit('lint: '+str(bad)) if bad else sys.exit('lint: fewer than 12 evidence fixtures: '+str(len(fx))) if len(fx)<12 else None" tests/meta/fixtures/evidence export-evidence.py watch-catalog.py && bash -n cron-daily.sh && bash -n model-guide/review-run.sh
```

`PROJECT_CHECKS` (expects exit 0; prints `new_red=0`):

```
cd harness && rm -f /tmp/bench-evidence-checks.json && { env -u BENCH_TRACK RESULT_FILE=/tmp/bench-evidence-checks.json BENCH_META=1 npx vitest run schedule-tests model-guide-tests/leak-check.test.ts model-guide-tests/real-work.test.ts model-guide-tests/review-set.test.ts model-guide-tests/review-run.test.ts --maxWorkers=1 || true; } && python3 -I -c "import json,sys,os;r=json.load(open(sys.argv[1]));b=json.load(open(sys.argv[2]));p=os.getcwd()+'/';f={t['name'].replace(p,'')+'::'+x['fullName'] for t in r['testResults'] for x in t['assertionResults'] if x['status']=='failed'}|{t['name'].replace(p,'')+'::<suite>' for t in r['testResults'] if t['status']!='passed' and not any(x['status']=='failed' for x in t['assertionResults'])};n=sorted(f-set(b['known_red']));print('files=%d tests=%d failed=%d known_red=%d new_red=%d'%(len(r['testResults']),r['numTotalTests'],len(f),len(b['known_red']),len(n)));[print('NEW RED',x) for x in n];sys.exit(1 if n or len(r['testResults'])<b['files'] or r['numTotalTests']<b['tests_min'] else 0)" /tmp/bench-evidence-checks.json ../measure/runs/bench_evidence_20261207/base-known-red.json
```

`PROJECT_TESTS` (expects exit 0):

```
cd harness && BENCH_META=1 npx vitest run tests/meta/evidence-file.test.ts tests/meta/standing-routine.test.ts tests/meta/watch-catalog.test.ts --maxWorkers=1
```

`PROJECT_DEV_URL` (expects exit 0; browser review is not applicable, section
1.2):

```
cd harness && printf '%s\n' 'http://127.0.0.1:8765/index.html'
```

The browser role, if the rule of section 1.2 calls it, starts the server first:
`cd harness && python3 -m http.server 8765 --bind 127.0.0.1 --directory ../docs`.
I checked the same server form on port 8766: `/index.html`, `/methodology.html`
and `/assets/data/benchmark.json` answered 200. The site has no build step.

### 3.2 Per-phase forms

| Phase | Red command | Green command |
|---|---|---|
| 1 | `cd harness && BENCH_META=1 npx vitest run tests/meta/evidence-file.test.ts --maxWorkers=1` | the same string |
| 2 | `cd harness && BENCH_META=1 npx vitest run tests/meta/standing-routine.test.ts tests/meta/watch-catalog.test.ts --maxWorkers=1` | the track-end `GREEN_TEST_COMMAND` (it adds `evidence-file.test.ts` as a regression guard, because Part B edits `export-evidence.py`) |
| 3 | none | none |

The plan runs one file at a time through `heavy-run.sh`. Use this form for each
file of a command above:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd harness && set -o pipefail && BENCH_META=1 npx vitest run tests/meta/<file>.test.ts --maxWorkers=1"
```

### 3.3 The Phase 1 lint form

At Phase 1 end `watch-catalog.py` does not exist. Use:

```
cd harness && python3 -I -c "import ast,sys,glob,json,pathlib;net={'socket','ssl','requests','aiohttp','httpx','ftplib','smtplib','telnetlib','urllib.request','http.client','http.server','xmlrpc.client'};mods=lambda t:['.'*n.level+(n.module or '') for n in ast.walk(t) if isinstance(n,ast.ImportFrom)]+[n.module+'.'+a.name for n in ast.walk(t) if isinstance(n,ast.ImportFrom) and n.level==0 and n.module for a in n.names]+[a.name for n in ast.walk(t) if isinstance(n,ast.Import) for a in n.names];bad=[(p,m) for p in sys.argv[2:] for m in mods(ast.parse(pathlib.Path(p).read_text(encoding='utf-8'),filename=p)) if m.split('.')[0] not in sys.stdlib_module_names or m in net or m.split('.')[0] in net];fx=sorted(glob.glob(sys.argv[1]+'/**/*.json',recursive=True));[json.load(open(f,encoding='utf-8')) for f in fx];sys.exit('lint: '+str(bad)) if bad else sys.exit('lint: fewer than 12 evidence fixtures: '+str(len(fx))) if len(fx)<12 else None" tests/meta/fixtures/evidence export-evidence.py && bash -n cron-daily.sh && bash -n model-guide/review-run.sh
```

The lint parses each Python file. It fails on any import outside the standard
library, any relative import, and any network module: `socket`, `ssl`,
`urllib.request`, `http.client`, `http.server`, `ftplib`, `smtplib`,
`telnetlib`, `xmlrpc.client`, `requests`, `aiohttp`, `httpx` (NFR-1, NFR-2). It
parses every `*.json` under the fixture folder and fails on fewer than 12 of
them (A4). Malformed fixtures use the extension `.bad`, never `.json`.
`bash -n` checks the two shell followers.

I ran the Python half on 12 constructed cases. Results: a clean file, exit 0;
a clean one-file form, exit 0; `import socket`, exit 1; `import yaml`, exit 1;
`from urllib import request`, exit 1; `urllib.parse`, exit 0; `from . import x`,
exit 1; a syntax error, exit 1; a missing file, exit 1; a broken JSON fixture,
exit 1; one fixture, exit 1; zero fixtures, exit 1. At base, `bash -n
cron-daily.sh` and `bash -n model-guide/review-run.sh` exit 0. The Python half
fails at base because the two Python files do not exist. That is the expected
state before Green.

### 3.4 Aggregate gates and the intentionally-red handling

The plan names three gate commands. This strategy maps them. The two
aggregate gates run `test:meta:logic` and compare the labeled result with
`base-known-red-meta.json`. They never filter by a word.

| Plan gate | This strategy |
|---|---|
| `npm run test:meta:logic` | G-META-1, below |
| `BENCH_TRACK=change npm run test:meta:logic` | G-META-2, below |
| `vitest run schedule-tests` | the compare inside `PROJECT_CHECKS` (section 2.4) |

G-META-1 (expects exit 0 and `new_red=0`):

```
cd harness && rm -f /tmp/bench-evidence-meta.json && { env -u BENCH_TRACK RESULT_FILE=/tmp/bench-evidence-meta.json npm run test:meta:logic || true; } && python3 -I -c "import json,sys,os;r=json.load(open(sys.argv[1]));b=json.load(open(sys.argv[2]));p=os.getcwd()+'/';f={t['name'].replace(p,'')+'::'+x['fullName'] for t in r['testResults'] for x in t['assertionResults'] if x['status']=='failed'}|{t['name'].replace(p,'')+'::<suite>' for t in r['testResults'] if t['status']!='passed' and not any(x['status']=='failed' for x in t['assertionResults'])};n=sorted(f-set(b['known_red']));print('files=%d tests=%d failed=%d known_red=%d new_red=%d'%(len(r['testResults']),r['numTotalTests'],len(f),len(b['known_red']),len(n)));[print('NEW RED',x) for x in n];sys.exit(1 if n or len(r['testResults'])<b['files'] or r['numTotalTests']<b['tests_min'] else 0)" /tmp/bench-evidence-meta.json ../measure/runs/bench_evidence_20261207/base-known-red-meta.json
```

G-META-2 (the A11 run under `BENCH_TRACK=change`; expects exit 0 and `new_red=0`):

```
cd harness && rm -f /tmp/bench-evidence-meta-change.json && { env BENCH_TRACK=change RESULT_FILE=/tmp/bench-evidence-meta-change.json npm run test:meta:logic || true; } && python3 -I -c "import json,sys,os;r=json.load(open(sys.argv[1]));b=json.load(open(sys.argv[2]));p=os.getcwd()+'/';f={t['name'].replace(p,'')+'::'+x['fullName'] for t in r['testResults'] for x in t['assertionResults'] if x['status']=='failed'}|{t['name'].replace(p,'')+'::<suite>' for t in r['testResults'] if t['status']!='passed' and not any(x['status']=='failed' for x in t['assertionResults'])};n=sorted(f-set(b['known_red']));print('files=%d tests=%d failed=%d known_red=%d new_red=%d'%(len(r['testResults']),r['numTotalTests'],len(f),len(b['known_red']),len(n)));[print('NEW RED',x) for x in n];sys.exit(1 if n or len(r['testResults'])<b['files'] or r['numTotalTests']<b['tests_min'] else 0)" /tmp/bench-evidence-meta-change.json ../measure/runs/bench_evidence_20261207/base-known-red-meta.json
```

Handling of red aggregates:

- The aggregate is red by design during a Red round, because the new test
  files fail. A Red round runs only its named files and never reads the
  aggregate as a pass.
- After a Green round, G-META-1 and G-META-2 must exit 0 with `new_red=0`. The
  printed `files=` must be at least 60 after Phase 1 and at least 62 after
  Phase 2 (59 at base, one added file in Phase 1, two in Phase 2). The printed
  `tests=` must be above 1172. Parse the labeled counts (A3).
- The `known_red` cases of `go_catalog` may turn green. That is allowed. The
  run-wiring case fails each Monday until the daily job writes that week's
  served file (section 2.2). If `go_catalog` lands more Red files, the compare
  prints them as `NEW RED`. The orchestrator may accept a printed key only
  when its file is named as a Red file in the `go_catalog` plan. It records
  the keys in the plan line. It never adds a word filter, and it never edits
  `base-known-red-meta.json` without a plan line that gives the reason. No
  `NEW RED` key may belong to this track.
- The suite-level key in `flaky_suite_guard` follows the alone-run rule of
  section 2.3. No other key does.
- Run the aggregate with no other heavy job in the checkout (rule T3).
- The exclude list of `test:meta:logic` in `harness/package.json` is frozen
  policy. This track does not grow it (A7). Check:
  `git diff <phase_base_sha>..HEAD -- harness/package.json` prints nothing.

### 3.5 Scope guard

After each phase, run this from the repository root. It reads only commits
whose subject holds `(bench_evidence)`, so commits of other tracks do not
count:

```bash
git log --format=%H --grep='(bench_evidence)' <phase_base_sha>..HEAD | xargs -r -n1 git diff-tree --no-commit-id --name-only -r | sort -u | python3 -I -c "import sys,fnmatch;a=['measure/*','harness/tests/meta/evidence-file.test.ts','harness/tests/meta/fixtures/evidence/*','harness/export-evidence.py','harness/cron-daily.sh','docs/assets/data/evidence.json'];bad=[p for p in sys.stdin.read().split() if not any(fnmatch.fnmatch(p,x) for x in a)];print('out_of_scope=%d'%len(bad));[print('OUT',p) for p in bad];sys.exit(1 if bad else 0)"
```

The list `a` is the Phase 1 allow-list. For Phase 2 add
`harness/tests/meta/standing-routine.test.ts`,
`harness/tests/meta/watch-catalog.test.ts`, `harness/standing-routine.md`,
`harness/watch-catalog.py`, `harness/daily-pick.ts`,
`harness/model-guide/review-run.sh`, `harness/model-guide/review-set.ts` and
`README.md`. For Phase 3 keep only `measure/*`. I ran the command on
`9f4ff1f..HEAD`: `out_of_scope=0`, exit 0. With an allow-list that omits
`measure/*` it printed `out_of_scope=8`, exit 1.

The Part A scope also allows `harness/tests/meta/adversarial/evidence_replay*.py` adversarial probes, and no gate runs them.

## 4. Fixtures and live-behavior proof

### 4.1 Rules

- NFR-2: no test reads a live file, `HOME`, `~/.config`, `~/Desktop/advantage-pr`,
  `~/.local/share`, `~/.local/state`, the real run_check database, or the
  network. Tests read fixtures only. A test builds each sqlite database in
  its scratch folder, with the Python 3 standard library `sqlite3`, run as a
  child process of the test.
- A test copies a fixture into its scratch folder before use and never edits
  the fixture. Guard EV-G5 compares the sha256 of the fixture folder and of
  `docs/assets/data/evidence.json` before and after the suite.
- A test builds its child environment from nothing: `PATH`, `LANG`, `HOME` set
  to the scratch folder, and the seams under test. It never spreads
  `process.env` (A11). Guard G-ENV in section 6.6 runs the file under hostile
  `BENCH_EVIDENCE_*` and `BENCH_WATCH_*` values.
- Negative cases need a positive control. Python exits 2 when the script is
  absent. Every case that expects exit 2 and "nothing written" would pass
  vacuously at Red. Rule RN-1: each such case first runs the same scratch repo
  with good inputs and expects exit 0, then runs the hostile input. It also
  asserts that the failure text names the failed source, for example
  `benchmark`, not the script path. With the exporter absent, every negative
  case must fail at Red (A4). The same rule holds for `watch-catalog.py`.

### 4.2 The scratch repository

The dirty-tree rule of FR-1 makes the live checkout unusable (section 1.4).
Each exporter case runs in a scratch Git repository:

1. `git init` in a folder under `os.tmpdir()`, with a local user.
2. Copy `harness/export-evidence.py` to `<scratch>/harness/export-evidence.py`.
3. Copy fixtures to the repo-relative defaults:
   `docs/assets/data/{benchmark,tracks,review,real-work}.json` and
   `harness/model-guide/routes.json`. Commit them. The tree is clean.
4. Run `python3 harness/export-evidence.py` with `cwd` set to the scratch
   root and `HOME` set to the scratch folder. Pass the other inputs through the
   `BENCH_EVIDENCE_*` seams or flags that point into the scratch folder.
5. Write `--out` outside the scratch repo when a case runs the exporter twice.
   A written `evidence.json` inside the repo makes the next run dirty.
6. For the run_check cases (section 4.6), also copy
   `harness/model-guide/real-work.ts` to the scratch `harness/model-guide/`
   and symlink `<scratch>/harness/node_modules` to the repo `harness/node_modules`.
   The link gives the exporter the `tsx` tool. It is a tool, not data. The
   spec has no seam for the outcome input folder, so the test places the
   fixture folder at the default path under the scratch `HOME`:
   `<scratch>/.local/share/lending-desk-bench/model-guide/input/`. It places
   the sqlite file at `<scratch>/.local/state/ra-quota/cost/cost-order.sqlite`
   for the default-path case, and elsewhere in the scratch folder for the
   flag and seam cases.

This makes both readings of "the repository" (the working directory and the
script folder) point at the scratch repo. Guard G4 asserts the builder gives a
clean tree. The dirty-tree case adds one edit to a tracked file and expects
exit 2 and no output. A new untracked file is unpinned (accepted risk F12).

### 4.3 The fixture set

All fixtures sit in `harness/tests/meta/fixtures/evidence/`. A `README.md`
beside them records the derivation and the labeled expected counts. A file
`expected.json` holds the expected values the tests compare (A3).

| Fixture | Shape | Purpose |
|---|---|---|
| `benchmark.json` | `benchmark.json`-shaped: `models[]` with `id`, `score.total`, `usage`, `ranked`, `trust.rankable`, `repeats`, `fixture_revision`, `sources` | counted entry; `ranked` false; `rankable` false; missing `usage`; `repeats.n` 0; one run on `fixture_revision` 1; `sources.regrade` different from `sources.agent`; the real shape where both are equal |
| `tracks.json` | `tracks.json`-shaped: `tracks.{bugfix,tests,change,docs-and-ops}.models[]` | one counted entry for each suite; a missing `slug`; `repeats.n` 0; no `usage` |
| `review.json` | `review.json`-shaped: `routes[]` and `passes[]` | five complete passes (counted); four complete passes; a provisional route; a pass without `blocker_recall`; a pass without `false_claims` |
| `real-work.json` | `real-work.json`-shaped: `source`, `producer[]`, `checker[]` | the filter-absent path: merged efforts; tasks 4 and 5; null rate; `source.read_date` different from `source.export_date`; roles `["green","strategy"]`, `["red"]` and a mixed list; checker rows with review roles |
| `outcome-input/` | the three dated files that `real-work.ts` reads: `ra-outcomes-<date>.json`, `aa-reliability-<date>.json`, `allowed-routes-<date>.json`. The outcomes file holds per-run rows: the `real-work.ts` input keys plus an integer `run_id` (default D8) | the filter-present path, section 4.6. The test writes the `MANIFEST-<date>.txt` at run time with the computed sha256 and size, so no stale hash sits in a fixture |
| `run-check-rows.json` | the rows for the sqlite builder: `run_id`, `state`, `left_pick` | clean, left-pick, other-state, unmarked and NULL runs, section 4.6 |
| `catalog.json` | `{"object":"list","data":[...]}` (the real catalog shape) | two entries with the same `id` and different `canonical_id`; the subq entry; one `go` block |
| `catalog-renamed.json` | the same entries under another envelope key | renamed-envelope failure |
| `routes.json` | ra-quota shaped, key `allowedRoutes`, 8 routes | two Go routes, one `claude-agent` route, one `opencode/subq-savant-1.4-free`, two providers with one key and null ids, a route with `#variant` and `[1m]` and a ` (note)` |
| `routes-empty.json` | `allowedRoutes: []` | empty routed list |
| `routes-renamed.json` | key `allowed_routes` | renamed envelope |
| `model-guide-routes.json` | list shaped like `harness/model-guide/routes.json` | the family source, copied to the scratch default path |
| `requests.json` | list of request objects, section 4.4 | the PM request and one scorable request |
| `requests-edge.json` | list of request objects | stale evidence, wrong effort, unknown key, unknown effort, unknown role type, duplicate id, a `role_type` list |
| `previous.json` | an earlier `evidence.json` (revision 4) | stored `canonical_id` of a model that left the catalog; a withdrawn run mark; a counted score whose source row turns malformed |
| `watch/state-prev.json`, `watch/catalog-now.json`, `watch/catalog-now-renamed.json` | watch module state and catalogs | Phase 2, FR-9a cases |
| `*.bad` | unparseable text | not-JSON failures |

The set holds at least 12 `.json` files at the end of Phase 1. That count
already includes the three outcome-input files and excludes the watch files.
The sqlite files are not fixtures. The test builds them and deletes them.
`PROJECT_LINT` enforces the floor.

### 4.4 The requests fixture

The real file `~/Desktop/advantage-pr/measure/reports/bench-requests.json` does
not exist yet. The PM sent one real request by message. The fixture uses it
as the shape and the content. The spec gives a request one `role_type`, so the
fixture expands the PM request into one entry for each role type. Each entry
keeps the PM fields and adds the role type to the id:

| Field | Value |
|---|---|
| `id` | `pm-20261207-subq-build`, `-tests`, `-review`, `-acceptance`, `-record`, `-strategy` |
| `model_key` | `subq-savant-1.4` |
| `effort` | `unrecorded` |
| `role_type` | the role type of the id |
| `requested_at` | `2026-12-07` |
| `reason` | `measured on 2026-12-06: its free limit stopped it after 497 calls in 3 hours, then a step fell to a paid route.` |

The PM text says "every role type that can be scored with the free allowance".
The fixture takes all six as a superset. The skip rule is provider-wide, so
the answer does not depend on the role type.

The fixture adds one scorable request, `syn-20261201-alpha-build`. It names a
fixture model with a counted `build` row at the same effort. The row has
`evidence_date` `2026-12-05`. Its `requested_at` is `2026-12-01`.

`requests.json` therefore holds 7 requests. The count 7 is a labeled field
in `expected.json`. The Red cases pin these answers:

| Request | Expected answer |
|---|---|
| each of the 6 `pm-20261207-subq-*` entries | `state` `skipped`; `reason` `"no batch path for this provider"` |
| `syn-20261201-alpha-build` | `state` `scored`; `date` `2026-12-05` |
| count | `requests` holds 7 answers, one for each `id` |

Fact about `subq-savant-1.4`. It is served as `opencode/subq-savant-1.4-free`
(canonical id `subquadratic/subq-savant-1.4`, family `subq-savant`, free, 4M
context). It is not a routed model now and not an `opencode-go` model, and
`run.sh` has no non-Go run path. Three fixture variants pin the answer:

- Variant A: the routes fixture lists `opencode/subq-savant-1.4-free` and the
  catalog fixture holds the model. The answer is `skipped` with `"no batch
  path for this provider"` (FR-6, the F26 rule).
- Variant B: the routes fixture lacks the route, the catalog fixture holds the
  model, and the catalog entry has no `go` block. The answer is `skipped`
  with `"no batch path for this provider"`. The model key is known through
  the catalog.
- Variant C: neither routes, catalog nor rows hold the key. The answer is
  `skipped` with `"unknown model key"`.

The coverage test reads the routes fixture copy. The live `routes.json` does
not list the subq route, so the real model adds no coverage row today. The
fixture route is a deliberate test choice. It does not claim the live list
changed.

The real file will carry this same request when advantage-pr publishes it.
The one real publication (task 1.7) keeps `"requests": []` until that file
exists. If the file exists at task 1.7, the exporter must answer every
request in it. The committed-file check pins no value for `requests` beyond
its shape, because later revisions may carry answers.

Open point for the PM. The live routes do not list the subq route. The daily
job passes a catalog that holds only Go models. With those live inputs, the
exporter answers this request with `"unknown model key"`. It does not answer
`"no batch path for this provider"`. That answer needs the route in
`routes.json` or a catalog that holds the model. Section 9 repeats this.

### 4.5 The real publication proof

The one real publication (task 1.7) is proved without live data. Case family
EV-90 reads the committed `docs/assets/data/evidence.json` and checks its
shape against the spec table. It pins no value that changes between
revisions. Checks:

- the eight top-level keys, plus at most one optional key `real_work_filter`.
  When it is present, it is the string `cost-order/run_check/1`, never null,
  never empty. Task 1.7 publishes without it (the database does not exist
  yet), and the closeout blob check of this section pins that;
- `schema` is `bench-evidence/1`; `revision` is an integer of at least 1;
  `published_at` parses as ISO; `bench_commit` is 40 lowercase hex;
- `suites` holds the six ids with `id`, `revision` and a 64-hex `hash`;
- `rows` is not empty (A4); every row has the keys of its area; a counted row
  has `not_counted_reason` null; a not-counted row has a non-empty reason;
  every token value is an integer or null; `real_work` rows use effort
  `unrecorded` and only the four role types of FR-4; no `strategy` row has
  `area` `real_work`;
- `ratings` equals `[]`; `requests` is a list whose items have exactly
  `id`, `state`, `date`, `reason`;
- no string in the file holds `/home/`, `/Users/`, `private`, or a key field
  name `new_lines`, `witness` or `operator` (the leak check of Review B).

The same validator runs on 9 constructed bad copies. It must reject each one:

- a removed key;
- an extra key other than `real_work_filter`;
- `rows: []`;
- a non-empty `ratings`;
- a `revision` of 0;
- a `tokens` value that is a string;
- a `real_work_filter` of null;
- a `real_work_filter` of the empty string;
- a `real_work_filter` of any other string.

These 9 self-test cases pass at Red. They show that the validator does not
pass vacuously (A4).

The Phase 1 closeout adds one command that is not a Vitest case. It reads
the blob of the task 1.7 commit. It checks `"requests": []`, `"ratings": []`,
and that the key `real_work_filter` is absent:

```bash
git show <task_1_7_commit>:docs/assets/data/evidence.json | python3 -I -c "import json,sys;d=json.load(sys.stdin);sys.exit(0 if d['requests']==[] and d['ratings']==[] and d['revision']>=1 and 'real_work_filter' not in d and len(d)==8 else 1)"
```

### 4.6 The run_check filter fixtures

The final card amendment of 2026-12-07 replaced the earlier left-pick rule.
The spec (FR-1, FR-4, FR-12) and plan task 1.4 now carry the run_check
filter. No test, fixture or line of this strategy depends on a `left_pick`
flag in an outcome export.

Facts that shape the cases:

- The filter source is `~/.local/state/ra-quota/cost/cost-order.sqlite`,
  table `run_check`, columns `run_id`, `state`, `left_pick`. The database
  does not exist yet. The `real_work_filter` key is absent from the v1
  publication, never null.
- The real outcome export (`ra-outcomes-2026-12-02.json`, 362 rows) is
  aggregated for each route and role. It carries no run id. The filter
  cannot act on today's export. The spec states this limit. The filter-present
  cases therefore use a per-run fixture shape that Red defines (default D8).
- There are two paths. Database absent: the exporter reads the committed
  `real-work.json` and writes no key. Database present: it reads the outcome
  input with run ids, keeps the passing runs, aggregates them with the
  unchanged `real-work.ts`, and writes the key `cost-order/run_check/1`.

The sqlite builder lives in the test. It runs `python3 -I -c` with the
standard library `sqlite3`, in the default rollback-journal mode (no WAL). It
creates `run_check(run_id INTEGER, state TEXT, left_pick INTEGER)` in the scratch
folder from `run-check-rows.json`. Options drop the table or one column.

The run mix. One model has these per-run outcome rows. Each excluded run
carries a different non-zero value in every summed field. The fields are
`tasks`, `accepted`, the first-round rate, the rework rounds, `runs`,
`escaped_findings`, `error`, and the `pass` and `fail` that make `known`. A
filter that covers only some fields then shows on the field it missed.

| Run | `run_check` row | In the sums |
|---|---|---|
| 101 | `checked`, `left_pick` 0 | yes, the only one |
| 102 | `checked`, `left_pick` 1 | no |
| 103 | `pending`, `left_pick` 0 | no |
| 104 | `failed`, `left_pick` 0 | no |
| 105 | no row | no |
| 106 | `checked`, `left_pick` NULL | no |
| 107 | `CHECKED`, `left_pick` 0 | no |
| 108 | state NULL, `left_pick` 0 | no |

A second model holds five clean runs, so its row counts. A third model holds
only excluded runs, so `real-work.ts` makes no row for it and the coverage
grid shows its cells as `no evidence`. `expected.json` holds the clean-run
sums as labeled integers.

| ID | Case | Falsified by |
|---|---|---|
| EV-43a | database absent (no flag, no seam, no file at the default path under the scratch `HOME`): the output has no `real_work_filter` key (not null, not empty); the rows equal the rows of a run that names a missing file; a poisoned outcome file in the scratch input folder changes nothing | a null key; a read of the outcome input when the database is absent |
| EV-43b | the run mix: only run 101 reaches the sums `tasks`, `known`, `accepted`, `first_round_accepted`, `rework_rounds`, `gate_runs`, `escapes`, `provider_errors`; `tokens` stays null; the key equals the string `cost-order/run_check/1`; the all-excluded model has no row with tasks 0 | a `left_pick` 1 run that leaks; a state other than `checked` that leaks; an unmarked run that leaks; a NULL mark that leaks; `CHECKED` read as `checked`; a filter on some fields only; a missing or null key |
| EV-43c | a database without the table, then without each column in turn (`run_id`, `state`, `left_pick`), and a file that is not a sqlite database: exit 2, no output, `previous.json` bytes unchanged, a message that names the table or column; the database bytes and table list are the same after the run; RN-1 control: the complete database gives exit 0 | a fallback to unfiltered numbers under the key; `CREATE TABLE IF NOT EXISTS`; a silent skip |
| EV-43d | read-only open: the database file at mode 0444 in a folder at mode 0555 gives exit 0 and the key; the sha256 of the file and the folder listing are the same after the run (no `-journal`, `-wal` or `-shm`); the exporter source holds `mode=ro` (artifact) | an open for writing; a journal file |
| EV-43e | database present: the outcome input is the source and `real-work.json` is not. The `--real-work` fixture holds other numbers and none reach the rows. For the clean runs, the row values equal the values that the test gets by running `real-work.ts` directly on the same rows | a second aggregation; a filter on the aggregated file |
| EV-43f | database present and the outcome input folder missing or empty: exit 2 and no output | a fallback to `real-work.json` under the filter key |
| EV-43g | `--run-check` and the seam name a missing file: exit 0 and no key; the flag beats the seam; with no flag and no seam, the default path under the scratch `HOME` applies the filter when the file is there and does not when it is absent | a hard-coded path (this bites once the real database exists); a failed run on a missing file |

Guard `EV-G7` asserts the suite does not run as root. A root user ignores the
0444 and 0555 modes, so `EV-43d` would pass vacuously. The test restores the
folder mode before it deletes the scratch folder.

The tests build every database in a scratch folder and never open the real
one. `BENCH_EVIDENCE_RUN_CHECK` is a hostile value in the G-ENV run of section
6.6. The test child environment is built from nothing and never carries it.

### 4.7 Artifact tests and live-behavior tests

| Kind | Cases | Rule |
|---|---|---|
| Live behavior | all `EV-*` except `EV-90` and the source-string checks of `EV-8` and `EV-43d`; `WC-*`; `SR-W*` | the case runs the exporter, the watch module or a job copy and reads its output, exit code and files |
| Artifact | `EV-90`, the `EV-8` and `EV-43d` source-string checks, `SR-1` to `SR-9` | the case reads a committed text: the file, the exporter source, the routine, the README, the job header |

An artifact test never stands alone for a behavior claim. `EV-8` pairs its
source-string check with the leftover-file and failure-keeps-bytes cases.
`SR-W*` runs the job so the followers are more than a text match.

## 5. Architecture guardrails and changed-contract risks

| Item | Rule | Check |
|---|---|---|
| `export-evidence.py` | new, read-only on inputs, writes only `--out` through a temp file and a rename, standard library only, no network | EV-8, `PROJECT_LINT`, the scratch repo |
| `PUBLISH_ALLOW` | gains exactly `docs/assets/data/evidence.json`; the allow check stays an exact match | SR-W6 on hostile paths; `schedule-tests/publish-allow-list.test.ts` in `PROJECT_CHECKS` |
| Leak scan | `publication_scan` still runs on the candidate that holds `evidence.json` before the push | EV-81, SR-W5 |
| Shared files | `harness/cron-daily.sh` and `harness/export-site-data.py` are touched by other tracks. Part B rebases on latest `main` first. Each shared-file change is its own commit. `export-site-data.py` is not governed; this track does not edit it | scope guard, section 3.5 |
| No other contract | no snapshot validity, publish step, price source, `go-pricing.json`, `run.sh`, `batch.sh` or `package.json` edit | scope guard (section 3.5): its allow-list omits these files, and it reads only `(bench_evidence)` commits |
| Schedule tests | barred files. Green keeps the legacy output of `daily-pick.ts` unchanged when the new inputs are absent, and the evidence step of `cron-daily.sh` writes nothing in the live repo under the existing test seams | the compare in `PROJECT_CHECKS` (`new_red=0`) |
| `real-work.ts`, `qualifies()` | not edited. `MIN_COUNT` 5 is the one source of the FR-2 real-work rule. The run_check filter only chooses which runs enter its unchanged aggregation | `model-guide-tests/real-work.test.ts` in `PROJECT_CHECKS` (16 known-red cases stay the same); EV-43e differential; scope guard |
| run_check database | read-only (`mode=ro`); never written, never created; never the real file in a test; a missing file means no filter and no key; a present but unreadable or incomplete file is exit 2 | EV-43a to EV-43g; `PROJECT_LINT` bans no module the filter needs (`sqlite3` is standard library) |
| Governed list | the watch test file is not in the spec governed list (default D1) | Review C confirms |
| Archive path | the baseline sits under `measure/runs/`, which stays after the archive move. Tests read no `measure/tracks/**` path | A9 check, section 6.7 |

Changed-contract risks:

- R1. Part B changes `cron-daily.sh`. About 20 schedule test files run copies of
  it. A new unconditional call to a missing script fails them all. Defense:
  the compare gate and the compatibility rule above.
- R2. Part B retires behavior that schedule tests pin: `daily-schedule.test.ts`
  case 6.3.9 (`none` publishes nothing, exit 3) and `daily-pick-retest.test.ts`
  R4 (`excluded.unservable`). The spec accepts the deadlock risk (F32). If
  Green cannot keep them green without a barred edit, it stops with
  `status: blocked` and the orchestrator decides. It never edits the test.
- R3. `export-evidence.py` changes in Phase 2 (left-model marks). The
  `evidence-file.test.ts` regression guard runs in the Phase 2 Green command.
- R4. The exporter reads sources that other tracks regrade. v1 reads scores as
  of its export. A later regrade is regraded-state input to a later revision.
- R5. With the database present, the Python exporter starts the Node tool
  `real-work.ts` (through `tsx`) on a filtered copy of the outcome input. The
  EV-43 cases therefore need the scratch `node_modules` link of section 4.2
  and a longer run. The `BENCH_META` timeout is 180 seconds for each case.
  Review C checks that the child process gets a list of arguments and no
  shell string.
- R6. The filter has no live proof yet. The database does not exist, and the
  real outcome export carries no run id (section 4.6). The first real filtered
  revision needs a new export from advantage-pr. Until then every published
  revision carries no `real_work_filter` key, and the cases above are the only
  proof of the filter.

## 6. Phase 1 — Part A, the evidence file (plan tasks 1.1 to 1.15)

**Risk class: high.** Review A, B, C and the adversarial role apply. Browser
review does not apply.

### 6.1 Targeted commands

Red and Green use the Phase 1 form of section 3.2 for
`tests/meta/evidence-file.test.ts`. The Green gate and the closeout gate are
in sections 6.5 and 6.6.

### 6.2 Red case families

Every family below must fail for the stated defect. The cases of one task sit
in one `describe`. Negative cases follow rule RN-1. Case ids appear in test
titles so the Red log names them (A5).

Task 1.1, file shape and publication:

| ID | Case | Falsified by |
|---|---|---|
| EV-1 | top-level keys equal the eight keys of FR-1 as a set, and with the filter applied the same eight plus `real_work_filter`; with no filter the key is not in the object (never null, never empty) | an exporter that adds `generated_at`, or drops `ratings`, or writes `real_work_filter: null` |
| EV-2 | `schema` equals `bench-evidence/1` | `bench-evidence/2`, a missing schema |
| EV-3 | first run gives revision 1; `--previous` at revision 4 gives 5; a previous revision of 4.5, `"4"` or `true` gives exit 2; a `--previous` path that does not exist gives revision 1 (D3) | a counter that always writes 1; a string revision |
| EV-4 | `published_at` equals the `--clock` value; without `--clock` it parses as ISO UTC | a clock read that ignores the flag |
| EV-5 | `bench_commit` equals the scratch `HEAD` (40 hex); `--bench-commit` beats it | a constant or a short SHA |
| EV-6 | a tracked edit gives exit 2 and no file; a staged edit gives exit 2; a clean tree gives exit 0 | a missing dirty check; a check that reads another repo |
| EV-7 | `suites` holds the six ids once; each hash is 64 hex; one score edit changes only its suite hash; a key reorder changes no hash; `revision` is an integer or null | a constant hash; one hash over the whole file; an unstable hash |
| EV-8 | after success the output folder holds only the output file; after failure the previous bytes stay and no temp file stays; the exporter source holds `os.replace(` or `os.rename(` (artifact) | a direct write; a leftover temp file |
| EV-9 | exit 0 for a new revision; exit 3 with the output bytes unchanged and a reason on stdout when only the clock changes, and when only `--bench-commit` changes (D2); exit 2 for an unknown flag and for a missing `--out` | a revision that rises on a clock-only change |
| EV-10 | each of the eleven `BENCH_EVIDENCE_*` seams (the ten of the first revision and `BENCH_EVIDENCE_RUN_CHECK`) works alone; a flag beats its seam; the table holds 11 rows (labeled) | a seam that is ignored; a seam that beats a flag |
| EV-11 | with `HOME` at the scratch folder and no `--routes`, exit 2 | a hard-coded `/home/...` path (a live read) |

Task 1.2, identity and count rule:

| ID | Case | Falsified by |
|---|---|---|
| EV-20 | the key table of `expected.json` (at least 8 labeled route strings): note, `[1m]`, `#variant`, provider and case rules; a route with no `#variant` has effort `unrecorded` | a default effort; a lower-case step before the provider split |
| EV-21 | two providers with one key and null ids give two rows with different `routes` | a merge on the key alone |
| EV-22 | one key with two `canonical_id` values gives two rows | a merge across ids |
| EV-23 | evidence at `high` never counts for `unrecorded` or `xhigh` | an effort fallback |
| EV-24 | `tests` suite rows have role type `tests`; `bugfix`, `change` and `docs-and-ops` rows have `build`; no row with suite `tests` has role type `build`; no row averages two suites | the F4 mapping errors |
| EV-25 | table-driven count rule, one block for each of the four source files; boundary at 4 and 5 for `MIN_COUNT`; each malformed field gives `counted: false` and a reason that holds the field name; a counted row has a null reason | `> 5`; `>= 4`; a generic reason; a counted row with a reason |
| EV-26 | `evidence_date` is a source date; with `--clock` far after every source date it never equals the clock date; a row with no date source has `null` (D6); a review row takes the newest pass date | the export time as the date |

Task 1.3, batch rows:

| ID | Case | Falsified by |
|---|---|---|
| EV-30 | each run holds `run_id`, `date`, `score`, `state`, `tokens`; `tokens` keys are `input`, `output`, `cache_read`, `cache_write` | a missing class; camel case |
| EV-31 | `tracks.json` rows give four `null` tokens; a `benchmark.json` row with `repeats.n` 1 maps `usage` one to one; no token is 0 where the source is absent | a zero for null |
| EV-32 | `sources.regrade` different from `sources.agent` gives state `regraded` and keeps `run_id`; the real shape (equal) gives state `counted` (D5); a run on `fixture_revision` below the `FIXTURE_REVISION` of `harness/revisions.ts` (read by the test) is `withdrawn` and stays in `runs`; withdrawn runs leave `n`, `worst`, `median`; all runs withdrawn gives `counted: false` with a reason | every run marked `regraded`; a deleted old run |
| EV-33 | a source row that misses a required field gives `counted: false` and never the counted score that `previous.json` holds for it | a carried stale score |
| EV-34 | review rows carry `blocker_recall` and `false_claims` for each run; a pass without one is excluded; fewer than five complete passes is not counted | a count on pass objects alone |
| EV-35 | a withdrawn mark in `previous.json` stays withdrawn in the output | a lost mark |

Task 1.4, real-work, coverage, requests and read failures:

| ID | Case | Falsified by |
|---|---|---|
| EV-40 | one merged model gives one row, effort `unrecorded`, all routes (sorted), aggregates once; the sum of `tasks` over `real_work` rows equals the producer sum of the source (labeled integers) | a split by effort; a copy into two role types |
| EV-41 | `tokens` is `null` with the phrase `no four-class producer-round split` in a string field of the row (D9); `gate_runs` is a number and equals `runs`; `known` is `pass` plus `fail`; `provider_errors` is `error`; `window.from` is `read_date` and `window.to` is `export_date` (fixture dates differ) | an approximation; swapped window keys; 0 for null |
| EV-42 | `real_work` rows use only `build`, `tests`, `record`, `acceptance`; no `review` or `strategy` row has area `real_work`; a producer and a checker of one model stay two rows | a graded reviewer; a merged checker |
| EV-43a to EV-43g | the run_check filter cases of section 4.6 (plan task 1.4 cases a to d, plus the differential, the missing-input and the default-path cases) | a leak of a `left_pick` 1 run, a state other than `checked`, an unmarked run or a NULL mark; a null or early key; a write to the database |
| EV-44 | real-work counts at 5 tasks and at 5 gate runs, not at 4; a null rate is not counted | the `qualifies()` rule drifting |
| EV-50 | coverage grid: for each routed model of the fixture and each of the six role types, one row or more, or one `counted: false` row in the exact FR-2 no-evidence shape; the grid size is labeled (routes times 6) and the covered count equals it | a missing cell; a loose shape |
| EV-51 | a routed model with no evidence gets a no-evidence row and never the score or routes of a sibling model or family | a filled gap |
| EV-52 | `allowedRoutes: []` gives `rows` that are not empty, none deleted from `previous.json`, each `counted: false` with reason `no evidence`; a renamed envelope gives exit 2; a missing routes file gives exit 2 | an empty `rows`; an empty list read as a rename |
| EV-53 | a catalog file that exists and is not JSON, or has a renamed envelope, gives exit 2 and no row marked; a missing catalog file is allowed; `canonical_id` and `family` come from the catalog, else from `previous.json`, else `null` | a failed read that retires a route |
| EV-60 | with no request source, `requests` is `[]` | a missing key |
| EV-61 | answers equal requests by `id`, 7 of 7 for `requests.json` (labeled); each answer holds `id`, `state`, `date`, `reason` | a dropped `skipped` answer |
| EV-62 | the PM request: six `skipped` answers with the exact reason; variants A, B and C of section 4.4 | a wrong or generic reason |
| EV-63 | the scorable request is `scored` with `date` `2026-12-05` | a hang or a `scheduled` answer |
| EV-64 | `requests-edge.json`: an older `evidence_date`, another effort, and a `counted: false` row do not score; a clear later date scores; the same-day case is unpinned (accepted risk F10) | an old score that acknowledges a new request |
| EV-65 | an unknown key, effort or role type gives `skipped` with the rule name | a crash; a dropped request |
| EV-66 | a bad-JSON request file and a non-list file give exit 2; a duplicate `id` gives exit 2 or an answer for each request with unique ids; a `role_type` list gives exit 2 or a `skipped` answer for that `id` | a silent merge or drop |
| EV-70 | read-failure matrix: for each source (benchmark, tracks, review, real-work, routes, and a request or catalog file that exists) and each of missing, not JSON and missing envelope key: exit 2, no output, `previous.json` bytes unchanged, a message that names the source. Each row has its RN-1 control. The matrix size is labeled and asserted | a vacuous loop; a partial write |
| EV-80 | hostile source rows that carry the fixture private path and the key fields `new_lines`, `witness`, `operator` give an output with none of them | a row copied whole |
| EV-81 | `leak-check.ts` over a scratch repo that holds the exporter output exits 0 | a leaking field |
| EV-82 | control: `leak-check.ts` on a copy with a planted private path exits non-zero | a check that never bites |
| EV-90 | the committed-file check of section 4.5 | a file that drifts from the table |

Guards that pass at Red (A4):

| ID | Case |
|---|---|
| EV-G1 | every fixture file parses, and the file count equals the labeled count in `expected.json` |
| EV-G2 | the coverage helper on `rows: []` reports 0 covered cells and its assertion throws |
| EV-G3 | the key table holds at least 8 rows |
| EV-G4 | the scratch builder gives a clean tree |
| EV-G5 | the sha256 of the fixture folder and of `docs/assets/data/evidence.json` is the same before and after the suite |
| EV-G6 | the EV-90 validator rejects the 9 bad copies |
| EV-G7 | the suite does not run as root (a root user ignores the file modes of `EV-43d`) |

### 6.3 Expected Red result

With `export-evidence.py` and `evidence.json` absent, every case of 6.2 fails
except the seven guards. The Red log must show `Tests  N failed | M passed` with
M at least 7 and the failing case ids. A file that passes at Red, or a Red
log with 0 passed cases, is a defect of the Red round (A4). Plan task 1.5
records the exit code (non-zero), the labeled counts and the failing ids.

### 6.4 Fixtures and mocks

Section 4. No mock replaces the exporter. The only stand-in is the fixture
data. No model runs. No network call runs.

### 6.5 Green gate

After tasks 1.6 to 1.9, with the Phase 1 forms:

1. Phase 1 Green command: exit 0, `Test Files  1 passed (1)`.
2. `PROJECT_LINT` Phase 1 form: exit 0.
3. `PROJECT_CHECKS`: exit 0, `new_red=0`.
4. G-META-1 and G-META-2: exit 0, labeled counts of section 3.4.
5. The Green role edits no test file (task 1.8).

### 6.6 Closeout gate (tasks 1.9 to 1.15)

All of section 6.5, and:

- G-ENV: the Phase 1 Green command under hostile values gives the same
  result:
  `cd harness && env BENCH_EVIDENCE_OUT=/nonexistent/x.json BENCH_EVIDENCE_REQUESTS=/nonexistent/r.json BENCH_EVIDENCE_RUN_CHECK=/nonexistent/db.sqlite BENCH_EVIDENCE_CLOCK=1999-01-01T00:00:00Z BENCH_TRACK=change BENCH_META=1 npx vitest run tests/meta/evidence-file.test.ts --maxWorkers=1`
  (exit 0).
- Scope guard of section 3.5, Phase 1 list: `out_of_scope=0`.
- `PUBLISH_ALLOW` holds the new path once. `git show <task_1_7_commit> -- harness/cron-daily.sh`
  shows one added line (the path) and no removed line.
- The task 1.7 blob check of section 4.5.
- The task 1.7 real export ran in a clean checkout (rule T2); the plan line
  names that checkout.
- Review A, B, C and the adversarial role report no open finding, or the plan
  records each accepted finding.
- The orchestrator captures the Phase 2 base (section 1.3).
- The plan line of each gate carries the exit code, the labeled counts and a
  log path. It never says "all checks pass" for the schedule gate. It prints
  the compare line (A5).

### 6.7 Anti-pattern coverage, Phase 1

| Class | Defense | Falsification condition |
|---|---|---|
| A3 | counts are labeled fields in `expected.json` (requests 7, key table at least 8, matrix size, seam table 11, grid size, the clean-run sums of the run mix) and parsed as integers; the Red and gate logs are read as `Test Files  N`, `Tests  N`; never a digit grep | a count test that passes on a bare digit; the log check of a gate that matches `[0-9]+` |
| A4 | RN-1 positive controls; EV-G1 to EV-G7; EV-50 asserts the grid size before it loops; EV-70 asserts the matrix size; EV-90 rejects `rows: []`; EV-43b needs run 101 in the sums, so a filter that drops every run fails; `--changed` is not proof | an exporter that is absent still passes a negative case; a coverage test that passes on an empty `rows`; a filter that sums nothing |
| A5 | plan tasks 1.5 and 1.9 carry exit code, labeled counts and log path; the schedule line prints `new_red` and `known_red`, not "pass" | a plan line that says pass while a log holds exit 1 |
| A7 | `known_red` lists exact keys; the `package.json` exclude list stays frozen; no filter by a word such as `never`, `unrecorded` or `review`; the leak and `real_work` role checks use exact keys; the run mix tests the exact value `checked` against `CHECKED` and NULL, so the filter is not a loose truth test | a compare that drops a file for a bare word; a grown exclude list; `not left_pick` or a case-insensitive state compare |
| A9 | tests read no `measure/tracks/**` path; the baseline sits in `measure/runs/` | a test that reads `measure/tracks/bench_evidence_20261207/` and breaks after the archive move |
| A11 | child env built from nothing; G-ENV under hostile seams; the aggregate runs under `BENCH_TRACK=change` | a case whose verdict changes under the hostile values |
| A13 | the track writes nothing under `runs/`; EV-G5 hashes the fixtures and the output path | a test that edits a fixture or writes `evidence.json` in the live tree |

## 7. Phase 2 — Part B, the standing routine (plan tasks 2.1 to 2.16)

**Risk class: critical.** Review A, B, C and the adversarial role apply.
Browser review does not apply, by the rule of section 1.2.

### 7.1 Targeted commands

Phase 2 Red uses the Phase 2 form of section 3.2. The Phase 2 Green gate uses
the track-end `GREEN_TEST_COMMAND`. Run each file alone through `heavy-run.sh`.

### 7.2 Red case families

`standing-routine.test.ts`, tasks 2.1 and 2.2. Cases `SR-1` to `SR-9` are
artifact tests. Cases `SR-W1` to `SR-W6` are behavior tests of a job copy.

| ID | Case | Falsified by |
|---|---|---|
| SR-1 | `harness/standing-routine.md` exists and holds five numbered steps in order. Step 1 names `review-run.sh`, `review-set.ts`, the routed list and the request file. Step 2 names `watch-catalog.py` and the five event kinds. Step 3 names the outcome export. Step 4 names one publication and file content. Step 5 names the budget | a routine with a missing step or the wrong order |
| SR-2 | the exact sentence `A new or changed model enters the next pick` | a paraphrase |
| SR-3 | one sentence holds `2026-12-18`, `Go` and the new-batch freeze, and the file holds no undated "never" freeze | a permanent rule; a date in another sentence |
| SR-4 | the budget names `80 percent` with the weekly and monthly windows and a stop. It is parsed as the label `80 percent` | a bare `80` on a date |
| SR-5 | the section `Retired steps` lists exactly two items: the Go-only pick (names `select_model` and `daily-pick.ts`) and the scoreless-run skip (names `publish_none_exit`); a third item fails (F33) | a padded list; a missing symbol |
| SR-6 | the `cron-daily.sh` header (first 40 lines) holds `harness/standing-routine.md` | a missing invoker |
| SR-7 | the README section `Daily model schedule` links `harness/standing-routine.md` and the target exists | a dead link |
| SR-8 | the README section `Public results site` names `docs/assets/data/evidence.json` and `harness/standing-routine.md`; exact base fragments listed in `expected.json` as `readme_retired_fragments` are gone | a method section that keeps the old text |
| SR-9 | no step of the routine adds a non-Go batch path: the text states the rule, and `run.sh` is unchanged | a hidden non-Go path |
| SR-W1 | job copy in a scratch repo with stub `watch-catalog.py` and `export-evidence.py`: the call log shows watch, then export, each once, before the publish commit | a skipped or reordered step |
| SR-W2 | a scoreless day (zero runs) with an exporter stub that exits 0 and writes `evidence.json` publishes a commit that holds that file; the line is not `DAILY PUBLISH none` | the old `publish_none_exit` on "no docs change" |
| SR-W3 | an exporter stub that exits 3 publishes nothing, exits 3, and the reason text appears in the day log | a silent skip; a publish on exit 3 |
| SR-W4 | an exporter stub that exits 2 makes the job exit non-zero and commit nothing | a swallowed failure |
| SR-W5 | an exporter stub that writes the fixture private path makes the leak scan refuse the push; `origin` is unchanged | a push before the scan |
| SR-W6 | `PUBLISH_ALLOW` accepts `docs/assets/data/evidence.json` and rejects `docs/assets/data/evidence.jsonx`, `evidence.json.bak` and `other.json`; the check is an exact match | a prefix match |

The scratch builder copies the pattern of
`schedule-tests/daily-publish-notice.test.ts` (copy, do not import). It also
copies `model-guide/leak-check.ts` and `ark-provider.sh`. Their absence is why
five schedule files are red at base. Guard `SR-G1` runs the builder with no
evidence stub and a docs change, and expects a normal publication. It passes at
Red and proves the builder is sound. The cases `SR-W1` to `SR-W5` must fail at
Red, because the old job has no evidence step.

`watch-catalog.test.ts`, task 2.4. The module inputs are the flags
`--catalog`, `--previous`, `--clock` and the seams `BENCH_WATCH_CATALOG`,
`BENCH_WATCH_PREV`, `BENCH_WATCH_CLOCK`. The event names are default D4.

| ID | Case | Falsified by |
|---|---|---|
| WC-1 | each of the three seams works alone; a flag beats its seam | an ignored seam |
| WC-2 | stdout is one JSON object with a list `events`; each event holds `type`, `model_key`, `detail`; saved as `--previous`, the same catalog gives `events == []` | a state that does not round-trip; a flood on the second run |
| WC-3 | events `new_model`, `left_model`, `free_offer_new`, `free_offer_ended`, `allowance_changed`, `newer_model_in_family` each fire on their fixture, and the `left_model` detail names the departure | a missed event; a swapped type |
| WC-4 | exit 0 with events and exit 0 with none; exit 2 for a catalog that is not JSON, a renamed envelope, and an unparseable previous state; a missing previous file gives exit 0 and `events == []` (D4) | a wrong exit code |
| WC-5 | a missing catalog file gives exit 0, no `left_model` event, and the record says no catalog state | a left mark on a missing file |
| WC-6 | with a failed read (not JSON, renamed envelope) the output holds no `left_model` event for any model of the previous state | a renamed envelope read as an empty list |
| WC-7 | through the exporter with `--previous` and `--catalog`: a catalog that lacks a model of `previous.json` gives its rows `counted: false`, a reason that holds the word `left`, and the stored `canonical_id` and `family`; a failed catalog read gives exit 2 and no row marked (D6) | a lost identity; a retired route on a failed read |
| WC-8 | through the exporter: a change of allowance alone gives exit 3 and a reason that holds `allowance`; a new or ended free offer alone gives exit 3 and the event in the watch record | a publication on an allowance change |
| WC-9 | a new routed model in the routes fixture gives a `no evidence` row for each of the six role types | a missing row |
| WC-G1 | the fixture catalog parses and holds the labeled model count | a vacuous catalog |

Rule RN-1 holds for `WC-4` to `WC-8`. Case `WC-7` needs the exporter to apply
the watch effects. Plan task 2.7 says "event-to-row effects", and no plan task
changes `export-evidence.py` for them. The case pins behavior and not wiring
(default D6). The orchestrator reads task 2.7 as covering the exporter edit.

The routine has no Red case for the widened pick order, daily cap or trigger
(accepted risk F27). Review A reads `daily-pick.ts` against FR-9 step 1. The
only automatic guard is the compatibility rule and the schedule compare.

### 7.3 Expected Red result

`SR-1` to `SR-9` fail (no routine file; the header and README lack the path).
`SR-W1` to `SR-W5` fail (no evidence step). `WC-*` fail except `WC-G1`.
`SR-G1`, `WC-G1` and the fixture guards pass. The Red log of each file shows
the labeled counts and the failing ids. Task 2.3 records `standing-routine.test.ts`.
The Red role also runs `watch-catalog.test.ts` once after task 2.4 and saves the
log as `red-watch-<sha>.log`. The plan has no line for that run. This
strategy adds it as a condition of the Phase 2 Green base.

### 7.4 Green gate

After tasks 2.5 to 2.9:

1. the track-end `GREEN_TEST_COMMAND`: exit 0, `Test Files  3 passed (3)`;
2. `PROJECT_LINT` track-end form: exit 0;
3. `PROJECT_CHECKS`: exit 0, `new_red=0`, printed `failed` not above 35;
4. G-META-1 and G-META-2: exit 0, N at least 62;
5. the Green role edits no test file, and rebased on latest `main` before it
   touched `cron-daily.sh`.

### 7.5 Closeout gate (tasks 2.9 to 2.16)

All of section 7.4, and:

- G-ENV for the two Phase 2 files, with `BENCH_WATCH_CATALOG=/nonexistent/c.json`
  added to the hostile values; exit 0.
- Scope guard of section 3.5, Phase 2 list: `out_of_scope=0`.
- Frozen files unchanged by this track: the scope guard lists none of
  `harness/package.json`, `harness/go-pricing.json`, `harness/run.sh`,
  `harness/batch.sh`, `harness/export-site-data.py` and
  `harness/model-guide/real-work.ts`. Their commits from other tracks do not
  count, because the guard reads only `(bench_evidence)` commits.
- The browser rule of section 1.2 runs. Task 2.14 closes as "not applicable"
  when it prints nothing.
- Two-day check (AC-4). Task 2.8 records both revision numbers. Phase
  acceptance runs this read-only command from the repository root. It exits 0
  when the newest two committed revisions differ by 1 and their `published_at`
  dates are consecutive days. A no-change day records its reason in
  `reports/daily/<date>.json` instead:

```bash
cd harness && python3 -I -c "import json,subprocess,sys,datetime as d;g=lambda a:subprocess.run(['git']+a,capture_output=True,text=True,check=True).stdout;h=g(['log','--format=%H','-n','2','--','../docs/assets/data/evidence.json']).split();v=[json.loads(g(['show',x+':docs/assets/data/evidence.json'])) for x in h];t=[d.datetime.fromisoformat(x['published_at'].replace('Z','+00:00')).date() for x in v];ok=len(v)==2 and v[0]['revision']==v[1]['revision']+1 and (t[0]-t[1]).days==1;print('revisions=%s dates=%s'%([x['revision'] for x in v],[str(x) for x in t]));sys.exit(0 if ok else 1)"
```

I tested this command on a scratch Git repository. One commit gave exit 1.
Two consecutive days gave exit 0. The same day twice, a skipped day and a
revision jump each gave exit 1.

- Review A, B, C and the adversarial role report no open finding, or the plan
  records each accepted finding.
- The orchestrator captures the Phase 3 base.

### 7.6 Anti-pattern coverage, Phase 2

| Class | Defense | Falsification condition |
|---|---|---|
| A3 | `80 percent` and `2026-12-18` are parsed as labeled tokens in their sentence; the retired list count is parsed; the gate logs are read as labeled counts | a routine that holds `80` or `18` only in an unrelated number |
| A4 | RN-1 controls for `WC-4` to `WC-8`; `SR-G1` and `WC-G1`; `SR-5` asserts exactly two items; the schedule compare fails on fewer than 28 files | a missing `watch-catalog.py` passes an exit 2 case; an emptied routine passes |
| A5 | the plan lines of 2.3, 2.9 and 2.15 carry exit codes, counts and log paths; the schedule line prints the compare line; AC-4 records both revision numbers | a claim of two publication days with no revision numbers |
| A7 | the compare uses exact keys; `SR-6` to `SR-8` match section-scoped text and exact base fragments; `SR-W6` tests exact path match | a README check that drops a line for the word `retired`; a prefix allow check |
| A9 | `SR-*` read `harness/standing-routine.md`, `README.md` and `cron-daily.sh`, not `measure/tracks/**`; the baseline path stays under `measure/runs/` | a test that breaks when the track moves to `measure/archive/` |
| A11 | child env built from nothing; G-ENV; G-META-2 under `BENCH_TRACK=change` | a verdict that changes under the hostile values |
| A13 | the job-copy cases run in a scratch repo; no case writes the live `reports/`, `runs/` or `docs/` | a new entry under the real `reports/` after the suite |

### 7.7 FR-25 skip-day Red rows (plan task 2.22)

`standing-routine.test.ts` holds the FR-25 cases. The job-copy builder of
section 7.2 runs each case in a scratch repository. The pick stub of the
FR-24 U1 cases gives the pinned skip. The files
`harness/schedule-tests/daily-publish-notice.test.ts` and
`harness/schedule-tests/daily-schedule.test.ts` change for no FR-25 case.

| ID | Case | Falsified by |
|---|---|---|
| R-SK-1 | a job copy in list mode with a pick stub that exits 3: the job writes `reports/daily/<date>.json`, the record holds `reason` `no high-use model`, and `run_ids` is `[]` | no day record on a skip day |
| R-SK-2 | the same job copy: the call log holds the watch and the export, each once, and the export follows the watch | a skipped step; a wrong order |
| R-SK-3 | the same job copy with an exporter stub that exits 3: the job exits 3, the origin stays unchanged, and the record holds the export reason | a missing reason; a push on exit 3 |
| R-SK-4 | the same job copy with an exporter stub that writes a revision: the origin moves, the commit holds `docs/assets/data/evidence.json`, and the job exits 0 | an exit 3 after a push; a missing push |
| R-SK-5 | a job copy outside list mode with a pick stub that exits 3: the record holds `reason` `no eligible model`, and the watch, the export, and the publication run as in R-SK-2 | a list-only rule |
| R-SK-6 | a job copy with `--dry-run` and a pick stub that exits 3: no day record, no watch, no export, no publication, exit 0 | a dry-run refresh |
| R-SK-7 | a job copy with `BENCH_DAILY_PUBLISH=0` and a pick stub that exits 3: the record holds the skip reason, no watch, no export, no publication, exit 3 | a publication under the publish-off switch |
| R-SK-8 | a job copy that holds the lock: no day record, no watch, no export, no publication, exit 3 | a lock stop that refreshes |
| R-SK-9 | a job copy with `BENCH_DAILY_NOW` at or after `BENCH_DAILY_LAST_START`: no day record, no watch, no export, no publication, exit 0 | a last-start stop that refreshes |
| R-SK-10 | the FR-24 U1 rows R-U1-2, R-U1-4, R-U1-8, R-U1-10, R-U1-14, R-U1-16, R-U1-20, R-U1-22, R-U1-26 and R-U1-28: the watch and the export run, the publication runs, and the exit code is 0 with the writing exporter stub | a stale U1 expectation |

The premise of the rows follows. The list mode needs
`pick_min_requests_per_month` set to 1 in the pricing copy. The pick stub
exits 3 with `model` null. The job date is on or after 2026-12-18, so the
Go freeze line never prints. The day record path is the seam
`BENCH_DAILY_DIR`. The lock path is the seam `BENCH_DAILY_LOCK`. The local
time is the seam `BENCH_DAILY_NOW`. Each case runs in a scratch repository.
No case writes the live `reports/`, `runs/` or `docs/` (A13).

### 7.8 FR-26 job-output Red rows (plan tasks 2.31 and 2.39)

`harness/tests/meta/standing-routine.test.ts` holds the R-DT-5, R-DT-6,
ADV-DT-11 and ADV-DT-12 cases. The evidence-file test file that holds EV-6
holds R-DT-1 to R-DT-4. Each case runs in a scratch repository. No case
writes the live `reports/`, `runs/` or `docs/` (A13).

The list holds seven paths after the Phase 2e amendment: the six ingest
outputs plus the exporter's own output `docs/assets/data/evidence.json`.

| ID | Case | Falsified by |
|---|---|---|
| R-DT-1 | the flag is given, the seven listed paths are modified, and nothing else is dirty: exit 0, and the evidence file is written | a flag that is read but ignored; an exit 2 on the log state |
| R-DT-2 | the flag is given, one listed path is dirty, and one unlisted tracked file is dirty: exit 2, and no file | a prefix match or an allow-all |
| R-DT-3 | no flag is given, and one listed path is dirty: exit 2, and EV-6 is unchanged | a default allow that breaks the old rule |
| R-DT-4 | a staged change in a listed path with the flag is allowed; a staged change in an unlisted path gives exit 2 | a check that reads only unstaged changes |
| R-DT-5 | a job copy: the ingest rewrites `docs/` files, then the watch and the export run, and the job exits 0 or 3, not 1; the exporter stub receives the `--job-output` list | a job that exits 1 on the ingest outputs |
| R-DT-6 | the list the job passes equals the six ingest outputs plus `docs/assets/data/evidence.json` and holds no other path | a list that holds `docs/`, `harness/`, `measure/` or `reports/`; a list that omits `evidence.json` |
| ADV-DT-13 | two job days with local `main` equal to `origin/main`: day 1 publishes an evidence revision, and day 2 exports that dirty `evidence.json` and exits 0 or 3 | a day 2 exit 2 after a publish day |
| ADV-DT-14 | the same two days with local `main` ahead of `origin/main`: day 2 exports the dirty `evidence.json` and exits 0 or 3 | a day 2 exit 2 after a publish day |
| ADV-DT-15 | the control: after day 1, a restore of `evidence.json` alone leaves day 2 at exit 0 or 3 | a rule that needs the restore |

ADV-DT-11 asserts that the job passes the seven paths on a normal picked
day, on the FR-25 skip day, and in list mode. ADV-DT-12 asserts that a
publish-off run and a dry run pass no export call.

EV-6 at section 6.2 keeps its meaning. The new flag adds a narrower path set,
not a weaker dirty check. An unlisted tracked change still gives exit 2
with the same message and no file.

## 8. Phase 3 — Part C, the note and closeout (plan tasks 3.1 to 3.4)

**Risk class: low.** Review A applies in a light form (the six topics and the
date). Review B, Review C, adversarial testing and browser review do not
apply: the phase writes one document and no code or data.

The note is a documentation artifact. No Vitest file covers it. The check is
an artifact check, and no behavior claim rests on it. It needs a labeled line
`Smallest duel count: <integer>` so the count is parsed (A3). Run from
`harness/`:

```
cd harness && python3 -I -c "import re,sys,pathlib;t=pathlib.Path(sys.argv[1]).read_text(encoding='utf-8');L=t.splitlines();w=len(t.split());lo=t.lower();miss=[x for x in ['Bradley-Terry','rolling window','start value','interval','subscription','cost'] if x.lower() not in lo];m=re.search(r'^Smallest duel count: *([0-9]+) *$',t,re.M);bad=[('words',w)]*(w>650)+[('lines',len(L))]*(len(L)>80)+[('missing',miss)]*bool(miss)+[('smallest duel count line',0)]*(m is None or int(m.group(1))<1)+[('part C date line',0)]*(not [l for l in L if '2026-12-20' in l and 'part c' in l.lower()])+[('reset reason line',0)]*(not [l for l in L if '2026-12-18' in l and 'reset' in l.lower()]);sys.exit('note: '+str(bad)) if bad else None" ../measure/tracks/bench_evidence_20261207/design-note-ratings.md
```

The command exits 0 when all of these hold:

- the note has at most 650 words and at most 80 lines;
- the note names the Bradley-Terry fit, the rolling window, the start value,
  the interval, subscription and cost;
- a line reads `Smallest duel count: N` with N of at least 1;
- one line holds `2026-12-20` and `part C`;
- one line holds `2026-12-18` and `reset`.

I tested it on a good note (exit 0) and on five bad notes. They lacked the
count, the date line, the fit name or the reset line, or they held 761 words.
Each gave exit 1. Run the check before the archive move (A9). After the move
the path is `measure/archive/bench_evidence_20261207/`.

Phase 3 closeout:

- the note check exits 0;
- the Phase 3 scope guard (`measure/*` only) gives `out_of_scope=0`;
- G-META-1 and G-META-2 still pass at the final head, with the schedule
  compare at `new_red=0`;
- `PROJECT_LINT`, `PROJECT_CHECKS` and `PROJECT_TESTS` exit 0 at the final head;
- task 3.4 stays `[b]` with `deferred:orchestrator`. The plan allows closeout with it open;
- the closeout report carries the "facts changed" list.

Anti-pattern coverage, Phase 3: A3 (the labeled count line), A5 (no "done"
without the check output), A7 (exact phrases, not bare words), A9 (check
before the archive move). A4, A11 and A13 do not apply: the phase has no
test file, no environment seam and no write under `runs/`.

## 9. Defaults chosen and open items for the orchestrator

No question tool was used. Each default below is the choice made.

| ID | Default | Why |
|---|---|---|
| D1 | the watch cases live in a new file `harness/tests/meta/watch-catalog.test.ts`; the spec governed list does not name it | the plan has no file name for task 2.4; a separate file keeps the task 2.3 Red log valid. If Review C refuses the new file, move the cases into `standing-routine.test.ts` and rerun the 2.3 log after task 2.4 |
| D2 | `published_at`, `bench_commit` and `revision` are metadata. Any change under `suites`, `rows`, `requests` or `ratings` is content | accepted risk F30; the only reading under which exit 3 can happen on a day with a new commit |
| D3 | a `--previous` path that does not exist behaves as no previous file (revision 1) | the only reading under which the daily job can start; the spec calls a missing previous file "no previous file" in FR-1 |
| D4 | watch event types: `new_model`, `left_model`, `free_offer_new`, `free_offer_ended`, `allowance_changed`, `newer_model_in_family`. A missing previous state is a baseline run with no events. A "routed family" is a family present in the previous state, because FR-9a gives the module no routes input. The record saved as `--previous` round-trips | FR-9a names no type strings and no route input |
| D5 | `sources.regrade` equal to `sources.agent` means `counted`; different means `regraded` | accepted risk F8; all 12 current build entries have them equal |
| D6 | `evidence_date` for a row with no date source is `null`. Left-model marks and allowance handling are tested through the exporter | accepted risks F8 and F24; no plan task wires the watch module into the exporter |
| D7 | the PROJECT_CHECKS compare reads a recorded baseline, not a file list | F32: a file-level gate would hide a new break inside four files that are partly red at base |
| D8 | the per-run outcome rows of `outcome-input/` are the `real-work.ts` input keys plus an integer `run_id`. Red records the shape in the fixture README. The exporter filters the rows by `run_id` and passes the others through unchanged | FR-4 says the outcome input "carries the run ids" and gives no key name; the real export has none today |
| D9 | the reason string of a null real-work `tokens` sits in a string field of the row | FR-4 names no field for it, and the amendment removed the `note` field |
| D10 | browser review is not applicable, with the rule of section 1.2 | the track governs no page |
| D11 | the PM request expands to one entry for each of six role types with suffixed ids | the spec gives a request one role type |
| D12 | a run with no `run_check` row is not `checked`, so it is out of the sums; `state` is compared exactly (`CHECKED` is out); a NULL `left_pick` is out; a database that exists with the outcome input missing is exit 2 | FR-4 says "only the runs with `state = 'checked'` and `left_pick = 0`" and defines a missing file as a failed read |
| D13 | the default path of `--run-check` is `~/.local/state/ra-quota/cost/cost-order.sqlite`, read through `HOME`; the outcome input default is `~/.local/share/lending-desk-bench/model-guide/input/`, read through `HOME`, because FR-12 gives no seam for it | the tests set `HOME` to the scratch folder |
Open items, none blocking:

- O1. The live answer for `pm-20261207-subq-*` is `unknown model key` unless
  `routes.json` lists the route or the daily job passes a catalog that holds
  the model. The PM expects `no batch path for this provider`. Tell the PM.
- O2. `npm run test:meta:logic` was green at `e909959`. It is red now for
  `go_catalog` reasons, not for a reason of this track. At `09424a0` two fix
  round 4 Red cases failed (RA-20b and RA-20c in
  `tests/meta/score-run-snapshot.test.ts`); `db3a908` made them pass. From
  2026-12-07 00:00 UTC one `go-catalog-run-wiring.test.ts` case fails, because
  `reports/go-served-2026w50.txt` does not exist (section 2.2). The three cases
  are the `known_red` of `base-known-red-meta.json`. More `go_catalog` Red files
  print as `NEW RED`. Section 3.4 gives the handling.
- O10. The run-wiring case of O2 fails every Monday until the daily job
  writes that week's `reports/go-served-<week>.txt`. `go_catalog` owns the test
  and recorded the debt in `tech-debt.md`. Tell the `go_catalog` owner that
  the aggregate gate of this track carries it as `known_red`.
- O3. No plan task changes `export-evidence.py` in Part B for the left-model
  mark (FR-9a effects). Read task 2.7 as covering it.
- O4. The schedule-tests deadlock (F32) stays. R2 lists the two pinned
  behaviors at risk. A blocked Green result goes to the orchestrator.
- O5. The real request file shape for a request that spans role types is an
  advantage-pr decision. Red pins only the spec shape and the two safe
  outcomes for a `role_type` list.
- O6. The plan names one Red run log for task 2.3 only. The watch Red log of
  section 7.3 is an added condition.
- O7. The real outcome export has no run id: `ra-outcomes-2026-12-02.json`
  holds 362 rows aggregated for each route and role. The spec calls its rows
  "per-run rows that carry the run ids". The filter cannot act on today's
  export, and the database does not exist. The first filtered revision needs a
  new export from advantage-pr. The tests use a fixture shape (D8).
- O8. Plan task 1.6 still says the exporter "reads no `ra-outcomes-*.json`".
  FR-4 says it reads the outcome input when the database exists. The strategy
  pins both: with the database absent, a poisoned outcome file changes
  nothing (EV-43a); with the database present, the outcome input is the source
  (EV-43e). Read the plan sentence as the database-absent rule.
- O9. FR-4 says the Python exporter feeds filtered rows into the TypeScript
  `real-work.ts`. The spec names no way to start it. The strategy pins the
  result (EV-43e) and the argument-list rule (R5), not the mechanism.
