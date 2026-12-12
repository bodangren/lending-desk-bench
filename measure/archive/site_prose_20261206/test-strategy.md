# Test strategy — site_prose_20261206

This strategy tells Red, Green, Review A, Review B, Review C, the adversarial
role and the browser role how the track is proved. Spec: `spec.md`. Plan:
`plan.md`. Prose baseline commit: `db3e6ac61ba2b32f7475647957a274ffd684797f`.

The product of this track is a shorter published site. Two facts decide the
gates. The first: the site suite is red at base for reasons no task of this
track owns. The second: the track deletes six published elements and rewrites
the published prose. The gates therefore name only the files this track owns.

## 1. Scope, risk and phase bases

### 1.1 Scope of the strategy

The strategy covers five delivery phases and the review and closeout phases:

- Phase 1 writes the Red tests (plan tasks 1.1 to 1.7).
- Phase 2 trims the prose and deletes the removal set (plan tasks 2.1 to 2.11).
- Phase 3 ran the first review round (history: plan task 3.1).
- Phase 3b closes the Review A findings in three tasks (plan tasks 3b.1 to
  3b.3: spec review, Red and Green).
- Phase 3c runs the reviews, the phase acceptances and the remediation after
  the fix round (plan tasks 3c.1 to 3c.12).
- Phase 3d closes the Review A round 2 findings (plan tasks 3d.1 to 3d.3).
- The Closeout section is not a phase. It holds the final acceptance, a
  workflow step, and the closeout, plan task 3e.3. It delivers nothing, so it
  needs no acceptance of its own.

The files this track owns, and the only files the gates name:

| File | Owner phase | Base state |
|---|---|---|
| `harness/site-tests/prose-budget.test.ts` | Red (new) | does not exist |
| `harness/site-tests/fixtures/prose-budget.json` | Red (new) | does not exist |
| `harness/site-tests/one-header.test.ts` | Red (task 1.6) | green at base |
| `harness/model-guide-tests/update-pages.test.ts` | Red (task 1.6) | red at base, owned by this track |

### 1.2 Risk table

| Risk | Effect | Defense |
|---|---|---|
| The prose counter counts the wrong text | The budget passes while the page still reads long | The fixture holds one worked example on a fixed HTML snippet with a labeled expected count (section 8.2) |
| A bullet note names no element on its page | The site reads as a list of claims | The Red case of FR-2 checks each note against the visible labels of its own page (section 8.5) |
| The generator and the published page drift apart | The published page holds text no generator owns | The Phase 2 regeneration check (section 7.4) and FR-8 |
| The export loses its snapshot or pricing rule | The published numbers change under a prose-only track | The `harness/export-site-data.py` guardrail (section 7.1) and `PROJECT_CHECKS` |
| A pipeline still commits a removed page | The deletion set is half applied | The three pipeline files are read by the Red test (section 8.4) |
| The nav keeps seven labels on one page | The site breaks at one page only | The nav case reads every published page (section 8.3) |
| A gate names a file that is red for another track | The phase gate fails for a reason the track cannot fix | The known-failure list of section 2.3 and the gate file rule of section 3.7 |
| The Red file is green at Red | A vacuous Red round records no gap | The Phase 1 closeout gate names the failing case names (section 4.4) |

### 1.3 The phase base SHAs

Three SHAs matter. The orchestrator captures each one at one exact point. No
SHA below is embedded in this file, because this file sits inside the first
commit.

| Phase | Base SHA | Capture point |
|---|---|---|
| Phase 1 (Red) | the commit `measure(site_prose): write the test strategy` | right after that commit lands, before the Red role starts. Run `git rev-parse HEAD` in the repo root. |
| Phase 2 (Green) | the last Red commit of Phase 1 (the commit that closes plan task 1.7) | right after the Red phase closes, before the Green role starts. Run `git rev-parse HEAD`. |
| Phase 3 (review) | the last Green commit of Phase 2 (the commit that closes plan task 2.11) | right after the Green phase closes, before Review A starts. Run `git rev-parse HEAD`. |
| Phase 3b (fix round) | the commit that closes plan task 3b.1, the amended spec, strategy and plan | right after that commit lands, before the Red role of task 3b.2 starts. Run `git rev-parse HEAD`. |
| Phase 3c (review and acceptance) | the last Green commit of Phase 3b (the commit that closes plan task 3b.3) | right after that commit lands, before task 3c.1 starts. Run `git rev-parse HEAD`. |

Rules for the capture:

- The Phase 1 base SHA is the SHA of the commit that adds this file. It never
  predates this commit.
- The repository HEAD when this strategy was written was
  `741657ecc1ccce2684874e06d3d6922ecf0add24`. That SHA is the parent of the
  Phase 1 base. It is not a phase base. Do not use it.
- The spec base commit `db3e6ac61ba2b32f7475647957a274ffd684797f` is the prose
  baseline for the fixture. It is not a phase base.
- The orchestrator records the four values in the track metadata and in the
  plan. A phase runs with the base of its own phase.

## 2. Base evidence

### 2.1 The command and the log

The base run ran through the heavy wrapper at HEAD
`741657ecc1ccce2684874e06d3d6922ecf0add24`:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd harness && BENCH_META=1 npx vitest run site-tests model-guide-tests/update-pages.test.ts model-guide-tests/adversarial-p2.test.ts model-guide-tests/review-score.test.ts model-guide-tests/input-check.test.ts --maxWorkers=1"
```

The full output is at `measure/runs/site_prose_20261206/site-gate-base.log`.
The last lines of that log hold the labeled counts:

- `Test Files  7 failed | 1 passed (8)`
- `Tests  9 failed | 90 passed (99)`
- `EXIT_CODE=1`

The wider base run of the orchestrator covered `site-tests model-guide-tests`.
It reported 7 test files failed and 33 passed, 9 tests failed, 993 passed and
20 skipped, in 912.62 s. The 9 failures are the same 9. This strategy uses
the log of this track for every case name.

### 2.2 The failing files, cases and reasons

| File | Failing case | Reason at base |
|---|---|---|
| `site-tests/domain-trust.test.ts` | none collected; the file fails at import | `Error: ENOENT: no such file or directory, open 'measure/tracks/domain_trust/preview.json'` at line 14. The track moved to `measure/archive/domain_trust/`. |
| `site-tests/domain-trust-adversarial.test.ts` | none collected; the file fails at import | the same ENOENT at line 24 |
| `site-tests/board-standing.test.ts` | `boardStanding > marks the four frozen rows of the published board` | the published board holds seven provisional rows; the expected list holds four |
| `model-guide-tests/adversarial-p2.test.ts` | `P2ADV-6 stale page mark (spec D19): evidence older than 14 days shows the stale mark above the table` | `45-day-old evidence is stale: expected false to be true` |
| `model-guide-tests/adversarial-p2.test.ts` | `P2ADV-14 stale boundary (spec D19, FR-6): 14 days is fresh, 15 days is stale` | `evidence 2026-10-20 against --today 2026-11-04: expected false to be true` |
| `model-guide-tests/input-check.test.ts` | `FX3 no real dated file name in a test > FX3: no test file names a real dated data file or the real MANIFEST` | `adversarial-p4g.test.ts` names the real `MANIFEST-2026-11-17.txt` |
| `model-guide-tests/review-score.test.ts` | `R6 the score file shape and the write flags > R6 satisfies the guide.ts reader and names the route in the Code review row` | the input check exits 2 with `input-check: benchmark` |
| `model-guide-tests/update-pages.test.ts` | `P1: the approved run commits the two data files plus index.html and real-work.html` | the commit holds `docs/review.html` beside the four expected paths |
| `model-guide-tests/update-pages.test.ts` | `P2b: with no score file docs/review.html stays out of the commit` | `no review.html appears: expected true to be false` |
| `model-guide-tests/update-pages.test.ts` | `P5: staging uses explicit paths, so an unrelated dirty file stays uncommitted` | the commit holds five paths, the case expects four |
| `model-guide-tests/update-pages.test.ts` | `F9a: a commit prints one update: committed line per committed path` | the run prints five `update: committed` lines, the case expects four |

The four `update-pages.test.ts` cases belong to this track. FR-11 deletes the
Review page and FR-16 stops `harness/model-guide/update.sh` from building and
committing it. Red task 1.6 moves that file to the contract of the pages that
stay.

### 2.3 The known base failures this track does not own

Six test files are red at base for a reason no task of this track owns:

- the two `site-tests/domain-trust*.test.ts` files, which read an archived
  path,
- the one `site-tests/board-standing.test.ts` case about the board rows,
- the two `model-guide-tests/adversarial-p2.test.ts` stale-mark cases,
- the one `model-guide-tests/input-check.test.ts` FX3 case,
- the one `model-guide-tests/review-score.test.ts` R6 case.

This track does not repoint the two domain-trust files. It does not change the
board-standing expectation. It does not touch the three model-guide files. No
gate command names any of them. Section 8.1 explains why the track keeps its
own must-keep assertions instead.

### 2.4 The aggregate suites that are red at base

`npm run test:meta:logic` is red at base. The paused track
`go_catalog_20261203` owns two failing Red test files there:
`harness/tests/meta/go-catalog-preflight-hardening.test.ts` and
`harness/tests/meta/score-run-snapshot.test.ts`. A base run of those two files
gave 4 failed and 54 passed. The exclusion list of `test:meta:logic` in
`harness/package.json` is frozen policy. Growing it to reach green is
forbidden. This track names no meta file that the paused track owns.

## 3. The gate values

Every value below is one shell command string. It starts with `cd harness &&`.
The orchestrator runs each one through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh` with
`TMPDIR=/tmp/pg-green`. The wrapper returns the exit code of the command.

Exit code 75 means the load guard held the run. Stop and retry the same
command later. Exit codes 65, 77 and 201 are deny-list, disk-hold and
lock-timeout results. They are infrastructure results, not test results. A
plan line records them as such.

### 3.1 RED_TEST_COMMAND

```
cd harness && BENCH_META=1 npx vitest run site-tests/prose-budget.test.ts site-tests/one-header.test.ts model-guide-tests/update-pages.test.ts --maxWorkers=1
```

The mid-red gate runs it and expects a failure. The failure must name the
cases of section 4.3. An exit 0 at Red is a vacuous Red round. The Red round of
Phase 3b (task 3b.2) runs the same command and expects a failure. Its failure
names the false-note cases of its own run.

### 3.2 GREEN_TEST_COMMAND

```
cd harness && BENCH_META=1 npx vitest run site-tests/prose-budget.test.ts site-tests/one-header.test.ts model-guide-tests/update-pages.test.ts --maxWorkers=1
```

The jr-green gate runs it and expects exit 0. The same three files hold the
whole track contract.

The command string is the same string as `RED_TEST_COMMAND` on purpose. The
Red gate expects a failure and the Green gate expects exit 0.

The acceptance tasks run the three files one at a time through the heavy
wrapper, as section 4.1 shows. The list of gate values is the same, whether the
files run in one command or one at a time. The acceptance tasks add
`PROJECT_LINT` and `PROJECT_CHECKS` to the list. That list is the whole gate
set.

### 3.3 PROJECT_LINT

```
cd harness && python3 -c "import ast,pathlib,sys;t=pathlib.Path('export-site-data.py').read_text(encoding='utf-8');ast.parse(t,filename='export-site-data.py');need=['def load_go_pricing(','def batch_models(','def _valid_catalog_body(','def _valid_snapshot(','def newest_snapshot_source(','def domain_trust_block(','def main(','docs-and-ops','go-catalog-','fetched_at','retrieved'];missing=[n for n in need if n not in t];sys.exit('export-site-data.py lost: '+', '.join(missing)) if missing else None" && python3 -c "import ast,pathlib,sys;t=pathlib.Path('generate-model-pages.py').read_text(encoding='utf-8');ast.parse(t,filename='generate-model-pages.py');need=['TEMPLATE = ','hero hero-model wrap','By domain'];missing=[n for n in need if n not in t];sys.exit('generate-model-pages.py lost: '+', '.join(missing)) if missing else None" && bash -n model-guide/update.sh && bash -n model-guide/preview.sh && bash -n cron-daily.sh
```

This command parses the two Python generators and the three shell pipelines.
It also holds the named symbols of section 7.1 and of section 7.2. The base
run of this exact command gave exit 0.

### 3.4 PROJECT_CHECKS

```
cd harness && env -u BENCH_TRACK BENCH_META=1 npx vitest run tests/meta/docs-ops-registration.test.ts tests/meta/go-pricing-legacy-consumers.test.ts --maxWorkers=1
```

The base run of this exact command gave exit 0, with 2 files passed and 16
tests passed. The `env -u BENCH_TRACK` part is the hermeticity guard of A11.
The two files read `harness/export-site-data.py` and hold its contract.

### 3.5 PROJECT_TESTS

```
cd harness && BENCH_META=1 npx vitest run site-tests/prose-budget.test.ts site-tests/one-header.test.ts model-guide-tests/update-pages.test.ts --maxWorkers=1
```

The adversarial role and the final acceptance run it. It must exit 0 at track
end.

### 3.6 PROJECT_DEV_URL

```
cd harness && printf '%s\n' 'http://127.0.0.1:8765/index.html'
```

The browser role reads the URL from this value. It takes the last `http://`
token of the value. The plain URL form is
`http://127.0.0.1:8765/index.html`. The orchestrator may set either form.
The command form is the value of this track, because the brief asks for a
single shell command string for every gate value.

The browser role starts the server first, in a second job:

```
cd harness && python3 -m http.server 8765 --bind 127.0.0.1 --directory ../docs
```

The server runs from the `harness/` folder, so `--directory ../docs` serves
the committed `docs/` tree. A base run of this command answered 200 for
`/index.html`, `/methodology.html` and `/models/`.

The pages load their data with `fetch`. A `file://` URL does not work. The
site has no build step, so the server serves the committed files as they are.

### 3.7 The gate file rule

A gate command names a test file only when this track owns the cause of its
failure. The rule has two parts:

1. The three files of section 3.2 are the gate set.
2. When Red task 1.6 moves a further harness test file to the new contract,
   that file joins `GREEN_TEST_COMMAND` and `PROJECT_TESTS` in the same commit
   that moves it. The gate never names a file that the track has not touched.

The rule keeps the gate honest. A file that the track moves into the contract
and leaves green again is inside the gate.

## 4. Phase 1 — Red (plan tasks 1.1 to 1.7)

**Risk class: medium.** The phase writes the measurement that the whole track
depends on. A wrong counter gives a false budget. Nothing is published yet.

### 4.1 Targeted Red command

Run one file at a time, as the plan requires.

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd harness && BENCH_META=1 npx vitest run site-tests/prose-budget.test.ts --maxWorkers=1"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd harness && BENCH_META=1 npx vitest run site-tests/one-header.test.ts --maxWorkers=1"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd harness && BENCH_META=1 npx vitest run model-guide-tests/update-pages.test.ts --maxWorkers=1"
```

The `--changed` form of the plan applies to the inner loop after the Phase 1
base SHA is known:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd harness && BENCH_META=1 npx vitest run --changed <phase1_base_sha> --maxWorkers=1"
```

### 4.2 The Green gate for Phase 1

Phase 1 has no Green role. Its green gate is the Red gate in reverse: the
three files must fail, and each failure must name a case of section 4.3. A
file that passes at Red is a defect in the Red round.

### 4.3 The failing case names the Red round must produce

The Red role records these case names in plan task 1.7 with the exit code and
the log path:

- the prose count of the published pages is above the budget of FR-1,
- a bullet note of the published pages has more than ten words,
- a bullet note holds no visible label of an element of its page: a legend,
  table, graph, card, section, tile or table row,
- a hero lede of the published pages is not one short line,
- `docs/real-work.html` and `docs/review.html` still exist,
- the page templates of the two removed pages still exist,
- the nav of a published page still holds seven labels,
- the pipeline files still build, preview or commit a removed page,
- the "Who this is for" card and the audiences block still exist,
- the "Sources behind the harness" section and the "Limits" section still
  exist,
- a model page still holds the radar canvas or the bar canvas.

### 4.4 The closeout gate for Phase 1

- The three files are committed under a `test(site_prose):` message.
- The Red run of each file is logged under `measure/runs/site_prose_20261206/`.
- The plan task 1.7 line holds the exit code, the labeled counts and the
  failing case names.
- The orchestrator captures the Phase 2 base SHA (section 1.3).

### 4.5 Fixtures and mocks of Phase 1

- The fixture `harness/site-tests/fixtures/prose-budget.json` holds the one
  rule for counted prose, `baselineCount` from the base commit, `currentCount`,
  one worked example as a fixed inline HTML snippet, the list of the data paths
  that render as text, the list of the hero ledes, the per-page element list
  with the visible labels of FR-2, the `names` field of each note entry, and the
  list of the harness files that must no longer name a removed page. The
  per-page element list covers the 18 generated model pages and the eight
  hand-edited model pages of the Governed files, so the note case checks all 26
  pages.
- The Red role derives the path list from the generators and the page scripts.
  It records the derivation in the fixture.
- The Red test reads the real `docs/` tree. It writes nothing.
- No Red test runs a model, calls a network endpoint, or reads the private
  folder.

### 4.6 Anti-pattern coverage of Phase 1

| Class | Defense in Phase 1 | Falsification condition |
|---|---|---|
| A3 | The fixture holds labeled fields, and the budget case compares two labeled integers. The count is never a digit grep. The Red log is read as `Test Files  N`, `Tests  N`. | A counter that matches any digit in the page passes the case. The worked example of section 8.2 fails when the counter changes. |
| A4 | The Red round must fail with the named cases of section 4.3. A Red file that is green at Red fails the Phase 1 closeout gate. | A Red file with zero cases fails the gate. |
| A5 | Plan task 1.7 records the exit code and the failing case names of each run. A line without a log path is not a done line. | A claimed pass with a log that holds a non-zero exit code fails the gate. |
| A7 | The Red sweep finds the files that name a removed page by an explicit name list. It never excludes files by a bare word such as `review`. | A sweep that drops `model-guide-tests/review-score.test.ts` because of the word `review` fails the gate. |
| A9 | The two domain-trust files stay out of every gate. The track holds its own must-keep assertions in `prose-budget.test.ts` (section 8.1). | A gate command that names a known-failure file fails the gate. |
| A11 | The Red test scrubs `BENCH_TRACK` from the environment of every child process. | A Red case that changes its verdict under `BENCH_TRACK=change` fails the gate. |
| A13 | The Red commit changes no file under `runs/`. The check compares `git diff --name-only <phase1_base_sha>..HEAD` and `git status --porcelain`. | A new file under an ignored `runs/` path fails the gate. |

## 5. Phase 2 — Green (plan tasks 2.1 to 2.11)

**Risk class: critical.** The phase deletes six published elements and
rewrites the published prose. It edits the export that writes the published
data and the pipelines that publish the pages.

### 5.1 Targeted Red command

Phase 2 runs no new test. It confirms the committed Red tests at the Green
HEAD. The targeted command is the changed-files form over the Phase 2 base:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd harness && BENCH_META=1 npx vitest run --changed <phase2_base_sha> --maxWorkers=1"
```

Plan task 2.10 states the rule: Green edits no test file. A committed Red test
that contradicts the spec stops Green and returns a blocked result.

The fixture is the one exception. The fixture holds `baselineCount`, the rule
text and `currentCount`. Red writes the fixture at its HEAD. Green may edit
only the `currentCount` field of the fixture, in the same commit as the last
page change. Green edits no other field. The budget case computes the live
count, asserts that `currentCount` equals the live count, and then compares the
live count with the budget. The fixture also holds the worked example as a fixed
inline HTML snippet. Red writes the snippet. Green does not re-pin it. No test
pins the word count of a real page, except through `currentCount`. The same rule
covers the Green round of Phase 3b (task 3b.3).

### 5.2 The Green gate for Phase 2

The gate is `GREEN_TEST_COMMAND` of section 3.2. It must exit 0. The labeled
summary must show `Tests  N passed` with N above zero.

The plan also names two project gates. This track does not run
`npm run test:meta:logic`, for the reason of section 2.4. The two project gates
of this track are `PROJECT_CHECKS` of section 3.4 and `PROJECT_LINT` of
section 3.3. Both must exit 0.

### 5.3 The closeout gate for Phase 2

- `GREEN_TEST_COMMAND` exits 0.
- `PROJECT_CHECKS` exits 0.
- `PROJECT_LINT` exits 0.
- The removal set on disk holds exactly R1 to R6 of the spec, and nothing else.
- The published pages match the output of the generators at the same commit.
- The plan tasks 2.1 to 2.11 are `[x]` with a commit SHA on each line.
- The orchestrator captures the Phase 3 base SHA (section 1.3).

### 5.4 Live behavior proof of Phase 2

The artifact cases cannot prove that a reader sees a trimmed page. The live
proof has two parts.

1. The export runs. `PROJECT_CHECKS` runs `harness/export-site-data.py` in a
   temp tree and reads the data files it writes. The published data still
   holds the model rows.
2. The pages render. The browser role opens
   `http://127.0.0.1:8765/index.html` at 1280 px and 390 px and checks that
   one nav, one hero and one active link show, that the shorter prose leaves
   no empty box, and that the model guide table still shows its Evidence
   column.

### 5.5 Anti-pattern coverage of Phase 2

| Class | Defense in Phase 2 | Falsification condition |
|---|---|---|
| A3 | Plan task 2.11 records the labeled summary lines, never a digit grep. The budget case reads two labeled integers from the fixture. | A plan line that claims a count from an unlabeled number fails the gate. |
| A4 | The green gate requires `Tests  N passed` with N above zero. An empty suite is not a green suite. | A gate run that collects zero tests fails the gate. |
| A5 | Every `[x]` line in Phase 2 names a commit SHA and a log path. A line that says "all checks pass" without the exit code is a defect. | A `[x]` line whose log holds a non-zero exit fails the gate. |
| A7 | The exclusion list of `test:meta:logic` stays frozen. The gate names two meta files by name. | A change to the exclusion list in `harness/package.json` fails the gate. |
| A9 | The track writes no file under `measure/tracks/domain_trust/`. The two domain-trust test files stay as they are. | A diff that touches `measure/tracks/domain_trust/` fails the gate. |
| A11 | `PROJECT_CHECKS` runs with `BENCH_TRACK` unset. The Green run of the site gate also runs with it unset. | A meta case that changes its verdict under `BENCH_TRACK=change` fails the gate. |
| A12 | The plan holds no `[b]` task. A task that must wait becomes `[b]` with `deferred:<owner>` on its line. | A plan that reads as complete while it holds a `[b]` task fails the closeout gate. |
| A13 | The diff holds no path under `runs/` and no new ignored artifact. | A changed run record or score file fails the gate. |

## 6. Phase 3 — review, acceptance and closeout (history task 3.1 and plan tasks 3c.1 to 3c.12 and 3e.3)

**Risk class: high.** The phase accepts the published result. The artifact
cases read bytes on disk. Only the browser role proves that a reader sees a
trimmed page.

### 6.1 Targeted Red command

Phase 3 runs no new test before the reviews. The targeted command is the gate
set of section 3.2, run once at the final HEAD before the acceptance roles:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd harness && BENCH_META=1 npx vitest run site-tests/prose-budget.test.ts site-tests/one-header.test.ts model-guide-tests/update-pages.test.ts --maxWorkers=1"
```

The adversarial role adds its own cases. It runs them one file at a time and
saves the logs under `measure/runs/site_prose_20261206/`.

### 6.2 The Green gate for Phase 3

`GREEN_TEST_COMMAND` of section 3.2 must exit 0 at the final HEAD. The
adversarial role runs `PROJECT_TESTS` of section 3.5 and it must exit 0.

### 6.3 The closeout gate for Phase 3

- `PROJECT_LINT`, `PROJECT_CHECKS` and `PROJECT_TESTS` all exit 0.
- The history review JSON of plan task 3.1 exists under
  `measure/runs/site_prose_20261206/`.
- The Review A, Review B and Review C role gates run with
  `--phase "Phase 3b: Close the Review A findings"`, the closed phase. The
  phase-acceptance tasks run with their own closed phase heading: 3c.6 with
  Phase 3b, 3c.6a with Phase 1, 3c.6b with Phase 2, 3c.6c with Phase 3, 3c.6d
  with Phase 3d and 3c.12 with Phase 3c. The checker rejects any incomplete task
  in the selected phase, including the audit's own task. The adversarial, UX
  browser, final acceptance and closeout gates follow their own task text.
- The review JSON files exist under `measure/runs/site_prose_20261206/` by
  short head: the spec review of 3b.1 under Phase 3b, the Review A of 3c.1,
  Review B of 3c.2, Review C of 3c.3, the adversarial result of 3d.3, the
  browser review of 3c.5, the phase acceptances of 3c.6, 3c.6a, 3c.6b, 3c.6c,
  3c.6d and 3c.12, the final acceptance (a workflow step) and the closeout of
  3e.3. The PM
  2026-12-12 07:55 closed the deletion gate of 3c.8: R7, R8 and R10 stay
  removed; R9 kept.
- The final acceptance needs the six passing phase results: Phase 1, Phase 2,
  Phase 3, Phase 3b, Phase 3c and Phase 3d. Task 3c.12 (was 3e.1) supplies the
  Phase 3c result after tasks 3c.1 to 3c.11 close. The final acceptance is a
  workflow step (was 3e.2), not a plan task. The final-acceptance role writes
  `measure/runs/site_prose_20261206/final-acceptance-<short head>.json`, and the
  orchestrator runs the final-acceptance role gate with the project gate values
  of this strategy. The closeout is task 3e.3, `[b]` deferred:closeout, as in
  `go_catalog` 6.2 and `picker_counts` 4.2. The closeout role runs after the
  final-acceptance role gate passes.
- The plan holds no open task except the deferred closeout task 3e.3.
- The registry row of `measure/tracks.md` names the closed track.

### 6.4 Anti-pattern coverage of Phase 3

| Class | Defense in Phase 3 | Falsification condition |
|---|---|---|
| A3 | The acceptance JSON records the labeled counts and the exit code. | A JSON that claims a count without the labeled source fails the gate. |
| A4 | The final acceptance needs a non-zero `Tests  N passed` and a written review JSON for each task. | A missing review JSON fails the gate. |
| A5 | The closeout line of the plan names the log path of each gate run. | A closeout claim without a log fails the gate. |
| A7 | The gate set does not grow by exclusion. | A new exclude rule in the gate command fails the gate. |
| A9 | The closeout moves the track to `measure/archive/site_prose_20261206/`. The two domain-trust test files keep reading their archived path. | A closeout that repoints the domain-trust files fails the gate. |
| A14 | The registry row of `measure/tracks.md` names the same phase as the first open plan task. | A stale registry phase note fails the gate. |

## 7. Architecture guardrails and changed-contract risks

### 7.1 The `harness/export-site-data.py` guardrail

Green may change the prose of the export. Green may remove the audiences
block of FR-12. Green may not change the export contract.

The export must keep these named parts:

| Part | Why it stays |
|---|---|
| `load_go_pricing` | the frozen pricing fallback |
| `batch_models` | the catalog model list |
| `_valid_catalog_body` | the catalog body check |
| `_valid_snapshot` | the run snapshot check |
| `newest_snapshot_source` | the snapshot choice by `fetched_at` |
| `domain_trust_block` | the domain trust data of the site |
| `main` | the publish step |
| the string `docs-and-ops` | the public track list |
| the string `go-catalog-` | the snapshot file name |
| the string `fetched_at` | the snapshot freshness |
| the string `retrieved` | the frozen pricing fallback |

`PROJECT_LINT` of section 3.3 holds this guardrail. A base run of the command
gave exit 0. A copy of the file with `def _valid_snapshot(` renamed gave exit
1 with `export-site-data.py lost: def _valid_snapshot(`.

The two meta files of `PROJECT_CHECKS` hold the same guard from the other
side. `tests/meta/docs-ops-registration.test.ts` reads the source for
`docs-and-ops` and for `"docs-and-ops": "do-"`.
`tests/meta/go-pricing-legacy-consumers.test.ts` reads the source for the
catalog snapshot, the `fetched_at` comparison and the frozen `retrieved`.

### 7.2 The `harness/generate-model-pages.py` guardrail

Green removes the radar canvas and the bar canvas of FR-15. Green keeps:

- the `TEMPLATE` block,
- the string `hero hero-model wrap` in the hero header of FR-6,
- the "By domain" cards, with their numbers, their reason and their failed
  checks,
- the peer chart,
- the five-link nav of FR-16.

`PROJECT_LINT` holds this guardrail. A copy of the file with
`hero hero-model wrap` changed to `hero wrap` gave exit 1 with
`generate-model-pages.py lost: hero hero-model wrap`.

### 7.3 The three pipelines

Green changes `harness/model-guide/update.sh`,
`harness/model-guide/preview.sh` and `harness/cron-daily.sh`. They must keep:

- the refusal before any write,
- the explicit-path staging rule,
- one `update: committed` line per committed path,
- the private folder outside the repository,
- the approval record check of the publish step.

They must stop building, previewing and committing the two removed pages. The
data files `docs/assets/data/real-work.json` and
`docs/assets/data/review.json` stay, because the spec removes no data file.

### 7.4 The published pages and the data files

Green changes the generator first and then runs it. Each generator change and
its regenerated pages go into one commit. The export writes
`docs/assets/data/benchmark.json` and `docs/assets/data/tracks.json`; both
regenerated files go into that same commit. The pages under `docs/` match the
output of the generator at the same commit.

The proof of that rule is the regeneration check of the Phase 2 closeout gate:
run the export and the model page generator into a temp tree and compare the
result with the committed `docs/` tree. A difference is a failure.

### 7.5 The changed-contract risk table

| Changed contract | Who reads it | Risk | Defense |
|---|---|---|---|
| the audiences key leaves `benchmark.json` | `docs/index.html` renders `b.audiences` into `#audiences` | the page script throws, and every block after it stays empty | the card and the script line go in the same commit; the browser role checks the page |
| the tagline and the purpose become one short line | `docs/index.html` sets `#hero-lede` from `b.tagline + " " + b.purpose` | the lede grows into a sentence, and FR-2 fails | the lede case of the Red file reads the rendered text of the fixture rule |
| the two page templates leave the tree | the model-guide tests copy `harness/model-guide` into a temp tree | a test that expects the preview pages fails | Red task 1.6 moves each such file, and each moved file joins the gate set of section 3.7 |
| `update.sh` stops committing the two pages | `harness/model-guide-tests/update-pages.test.ts` | the four base failures of section 2.2 stay red | Red task 1.6 moves the file to the contract of the pages that stay |
| the two canvases leave the model pages | `docs/assets/js/site.js` and the page scripts | the page script reads a missing canvas | the chart script lines go with the canvases; the browser role opens a model page |
| the "Sources behind the harness" and "Limits" sections leave `methodology.html` | the page script that fills the domain grid | a script writes into a missing element | the browser role opens `methodology.html` |

## 8. The must-keep assertions

### 8.1 Why the track holds its own must-keep assertions

`harness/site-tests/board-standing.test.ts` and the two
`harness/site-tests/domain-trust*.test.ts` files are red at base. They cannot
guard the track. Every must-keep assertion of FR-6 and of the keep list K1 to
K5 therefore goes into `harness/site-tests/prose-budget.test.ts`, the file the
track owns.

### 8.2 The budget case and the worked example

The fixture holds the baseline count, the current count and one worked
example: a fixed inline HTML snippet, held as a string in the fixture, and its
expected count as a labeled integer. Red writes the snippet. No test pins the
word count of a real page, except through `currentCount`. Green does not re-pin
the snippet. The snippet holds a `p.section-lede`, a `p.muted`, an `li`, a
`p.board-frozen` and a child of `id="trust-failures"`, so the collector proves
both exclusions. The worked example pins the counter. Without it, a counter that
reads the wrong text still meets the ratio.

The budget case compares two labeled integers. It never greps a digit. Its
message names the baseline count, the current count and the budget.

Counted prose is the text nodes of a published page after the `script`,
`style`, `nav`, heading, `thead`/`th` and `button` blocks are removed, plus the
page title text and the prose values of `docs/assets/data/benchmark.json` and
`docs/assets/data/tracks.json`; baseline 5756 at the base commit, pre-Green
measurement 541, budget `floor(5756 / 10)` = 575. The live current value lives
only in the fixture `currentCount`. A data path that no longer exists counts as
absent. The counter is the existing raw HTML tokenizer of the test. An entity
token counts as one token, as the base measurement does. An HTML parser decodes
the entities, gives a lower base of 5730 and the same 541 at HEAD.

### 8.3 The must-keep case list

Red task 1.1 creates the file and the fixture. The cases below ride with the
tasks that cover the matching requirement. The plan holds no separate
must-keep task, so the Red role records the task mapping in plan task 1.7.

| Case | Assertion |
|---|---|
| the board frozen note | `docs/assets/js/site.js` exports `BOARD_FROZEN_NOTE` with the exact text of FR-6; `docs/index.html` holds the same text at `id="board-frozen-note"`; `docs/results.html` imports `BOARD_FROZEN_NOTE` from `./assets/js/site.js` |
| the results page import | `docs/results.html` holds the module import from `./assets/js/site.js` and the link `href="./methodology.html#domain-trust"` |
| the domain trust section | `docs/methodology.html` holds `id="domain-trust"`, the rule text "no failure in the checks that ran", and the grid `id="domain-grid"` |
| the probe map table | `docs/methodology.html` holds a probe map table with a check id such as `P.action-race` |
| the five-link nav | every published page holds one `<nav class="site-nav">`, the labels Overview, Methodology, Results, Models and Tracks in order, one `class="active"` link, and every nav target that resolves on disk |
| the model page nav | the template in `harness/generate-model-pages.py` holds the same five labels and `<header class="hero hero-model wrap">` |
| the hero lede | `docs/index.html` holds `<p class="lede" id="hero-lede">`, and its rendered text is one line of 4 to 10 words that holds the visible label of an element of the page |
| the model guide table | `docs/index.html` holds `id="model-guide"` and `id="model-guide-title"`, and its Evidence column holds text with no link to a removed page |
| the keep list | `docs/results.html` holds `id="trust-table"`, `id="trust-failures"`, `id="chart-domains"`, `id="heatmap"` and `id="full-table"`; `docs/tracks.html` holds its four track rows; the set of model pages does not change |

The board frozen note assertion is an exact-text assertion. A `toContain` of a
fragment would pass a changed note.

### 8.4 The removal case list

Red tasks 1.3 to 1.5 add these cases to
`harness/site-tests/prose-budget.test.ts`:

| Case | Assertion |
|---|---|
| the removed pages | `docs/real-work.html`, `docs/review.html`, `harness/model-guide/pages/real-work.html` and `harness/model-guide/pages/review.html` do not exist |
| the audiences card | `docs/index.html` holds no "Who this is for" heading and no `#audiences` list; `harness/export-site-data.py` holds no `audiences` key |
| the removed sections | `docs/methodology.html` holds no "Sources behind the harness" section, no "Limits" section, and no `id="sources"` or `id="limits"` |
| the two canvases | no model page and no model page template holds the canvas `radar` or the canvas `bars`; the "By domain" cards stay |
| the three pipelines | `harness/model-guide/update.sh`, `harness/model-guide/preview.sh` and `harness/cron-daily.sh` hold no `real-work.html` and no `review.html` |
| the moved test files | every file of the fixture list holds no `real-work.html` and no `review.html` |

The pipeline case targets the page names. The data files `real-work.json` and
`review.json` stay, and their names stay.

### 8.5 The prose shape cases

Every explanation that stays is a bullet note of 4 to 10 words in the note
markup. The note markup is a `p.section-lede` line, a `p.muted` line, or an `li`
item where a page holds one. The note holds the visible label of one element
that its own page shows. The element is a legend, a table, a graph, a card, a
section, a tile or a table row.

The note rule excludes two blocks. It skips the board frozen note, which holds
the class `board-frozen`. It skips the whole failure-mode block of
`docs/results.html`, which holds the trust failure modes in `id="trust-failures"`
as `li` or `p` items. Both keep their base text and their base markup. The
board frozen note on both pages returns to its base class
`p.section-lede.board-frozen` from `p.board-frozen.muted` at HEAD. The
failure-mode block returns to `ul` and `li`.

The label contract: the fixture is the label source for each page. A label is
the heading, the caption, the legend title, the card title, the tile title or
the first-cell text of a table row. The case reads each label in the element
that owns it: the heading element, the caption element, the legend title, the
card title, the tile title or the first cell of a table row. It does not accept
the label from other visible text of the page, because a false note can supply
visible text for its own invented label. A test checks that every fixture label
occurs in the element that owns it on its own page, so the fixture cannot
invent a label. A note passes the name rule only when its text holds one
fixture label of its own page as a whole word sequence, case-insensitive, with
a trailing plural `s` ignored.

The fixture records, for every shared note (`history.note` and each
`domains.*.why` value), every page it renders on and the condition of that
render. The case checks a shared note only on the pages and conditions that the
fixture records for it.

The name rule is a necessary condition only. Each fixture note entry also holds
a `names` field with the label that the note is about. The case checks that
`names` occurs in the note and on the page. Review A checks that the note is
true of the element that the label names.

The case reads the note list and the per-page element list of the fixture. A
note that holds no element label of its own page fails. A kind word alone fails,
and so does a qualifier that no element of the page holds. A hero lede is one
short line of 4 to 10 words that holds an element label of its page.

### 8.6 The falsification conditions

| Test group | Falsification condition |
|---|---|
| the budget case | the worked example of the fixture no longer matches the counter, or `currentCount` differs from the live count |
| the bullet note cases | a note of 3 words or of 11 words passes, a note that holds no element label passes, or a kind word alone passes |
| the hero lede case | a lede of two sentences passes, or a lede that holds no element label passes |
| the five-link nav case | a page with six labels, with a wrong order, or with a dead target passes |
| the board frozen note case | a changed note text passes |
| the domain trust case | a missing probe map row, or a missing rule text, passes |
| the removal cases | a removed page, card, section or canvas survives and the case passes |
| the pipeline cases | a pipeline that still commits a removed page passes |
| the moved file cases | a file that still names a removed page passes |
| the export guardrail | an export that lost `_valid_snapshot` or `docs-and-ops` passes `PROJECT_LINT` |

## 9. Artifact tests and live behavior tests

### 9.1 The artifact tests

The artifact tests read bytes on disk. They cover the prose count, the bullet
note word counts, the nav label set, the file existence of the deleted pages,
the absent card and sections, the canvas ids, the pipeline sources and the
export source.

An artifact test cannot tell a reader's view from a file's bytes. Two traps
follow, and both are closed:

- A raw text count reads the script and the style blocks. The counter strips
  them, and the worked example of section 8.2 pins the result.
- A word count over raw HTML reads the markup as words. The counter reads the
  text nodes only.

### 9.2 The live behavior tests

The live proof has three parts:

1. The export runs and writes the data files. `PROJECT_CHECKS` proves it in a
   temp tree.
2. The pipeline builds the pages that stay and commits no removed page.
   `harness/model-guide-tests/update-pages.test.ts` proves it in a temp git
   repo.
3. The pages render in a browser. The browser role proves it over HTTP at
   1280 px and 390 px.

## 10. Intentionally-red aggregate suites

The aggregate suite `npm run test:meta:logic` is red at base. The paused track
`go_catalog_20261203` owns the two Red test files that fail there. This track
does not own them.

- No gate command runs `npm run test:meta:logic`.
- No gate command names a file that the paused track owns.
- The exclusion list of `test:meta:logic` in `harness/package.json` stays
  frozen. Growing it to reach green is forbidden (A7).
- `PROJECT_CHECKS` names two meta files by name. Both are green at base and
  both read a file this track changes.

The wider site suite `npx vitest run site-tests model-guide-tests` stays red
for the six red files of section 2.3. This track names no file of that set
except the one it owns.

## 11. Review applicability

### 11.1 The table

| Phase | Review A | Review B (security) | Review C (UX and API) | Adversarial | Browser review |
|---|---|---|---|---|---|
| 1 | no | yes, narrow | yes, narrow | yes | no |
| 2 | yes | yes | yes | yes | yes |
| 3 | yes | yes | yes | yes | yes |
| 3b (fix round: Red and Green) | no | yes, narrow | yes, narrow | no | no |
| 3c (review and acceptance) | yes | yes | yes | yes | yes |

### 11.2 Review A

Review A applies to Phase 2, Phase 3 and Phase 3c. It reads the prose trim
against FR-1 to FR-9, the removal set against FR-10 to FR-17, and the keep list
K1 to K5. It checks that every bullet note has 4 to 10 words and holds the
visible label of an element of its page: a legend, table, graph, card, section,
tile or table row. It checks that a kind word alone and an unmatched qualifier
both fail. It checks that each note is true of the element that its `names`
label names. It checks that the measured prose meets the budget, and that no new
public claim appears.

### 11.3 Review B (security)

Review B applies to all five phases, at a narrow scope.

- Phase 1: the Red test runs no model, calls no network endpoint, and reads
  no file of the private folder. It writes nothing outside the temp folder.
- Phase 2: the export keeps its snapshot validity rules and its publish step.
  The three pipelines keep their refusal before any write and their explicit
  path staging. No private path and no token enters the repository.
- Phase 3, Phase 3b and Phase 3c: the final diff holds no credential, no private
  path, and no new network edge.

### 11.4 Review C (UX and API)

Review C applies to all five phases.

- Phase 1: the Red file names the nav labels, the nav targets and the page
  wiring. It reads the page files and the pipeline sources.
- Phase 2: every published page holds one nav, one hero and one active link.
  Every nav target resolves on disk. The pipelines no longer build, preview or
  commit a removed page.
- Phase 3, Phase 3b and Phase 3c: the same checks over the final tree.

### 11.5 Adversarial testing

Adversarial testing applies to Phase 2, Phase 3 and Phase 3c. The cases try to
make the site look trimmed while it still carries prose:

- prose inside a data value,
- prose inside a table cell,
- prose inside a chart label,
- prose split over two elements,
- a bullet note that names no element on its page,
- a counted value that hides in a script or a style block,
- a removed page that survives in a pipeline path,
- a nav link that points at a removed page.

The adversarial role runs `PROJECT_TESTS` and it must exit 0.

### 11.6 Browser review

The browser review applies to Phase 2, Phase 3 and Phase 3c. It does not apply
to Phase 1, because Phase 1 changes no published byte.

The role starts the server and opens the pages:

```bash
cd harness && python3 -m http.server 8765 --bind 127.0.0.1 --directory ../docs
```

It opens `http://127.0.0.1:8765/index.html`, `/methodology.html`,
`/results.html`, `/tracks.html` and `/models/`. It checks at 1280 px and at
390 px that each page shows one nav, one hero and one active link, that the
shorter prose leaves no empty box, that the model guide table still shows its
Evidence column, and that the page needs no horizontal scroll at 390 px. It
opens a model page and checks that the "By domain" cards still show their
numbers and that the removed canvases left no empty box.

A missing 390 px check blocks the phase.

## 12. The gate summary

| Value | Command | Exits 0 at track end |
|---|---|---|
| `RED_TEST_COMMAND` | the three Red files, one vitest run | no, it fails at Red by design |
| `GREEN_TEST_COMMAND` | the three Red files, one vitest run | yes |
| `PROJECT_LINT` | the two Python symbol checks and the three shell syntax checks | yes |
| `PROJECT_CHECKS` | the two meta files that read the export | yes |
| `PROJECT_TESTS` | the three Red files, one vitest run | yes |
| `PROJECT_DEV_URL` | `cd harness && printf '%s\n' 'http://127.0.0.1:8765/index.html'` | the command prints the URL and exits 0 |
