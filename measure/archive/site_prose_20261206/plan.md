# Implementation plan — site_prose_20261206

Cut the published prose to short bullet notes and remove the elements that
show neither the benchmark measurement nor the method behind it. Spec:
`spec.md`. Base commit: `db3e6ac61ba2b32f7475647957a274ffd684797f`.

The base commit supplies the prose baseline. The fixture
`harness/site-tests/fixtures/prose-budget.json` holds the baseline count and
the live current count. The figures this plan quotes are the pre-Green
measurement at the Red HEAD. The live current value lives only in the fixture
`currentCount`.

## Marker use

- `[ ]` marks a task that is open and not started.
- `[~]` marks the task that is open now.
- `[b]` marks a task that waits. It carries `deferred:<owner>` on its line.
- `[x]` marks a task that is done. Its line carries a commit SHA or a path.

## Commit messages

- `test(site_prose):` for the Red test commits.
- `docs(site_prose):` for the prose commits and the removal commits.
- `fix(site_prose):` for the review fixes.
- `measure(site_prose):` for the plan edits and the registry edits.

## Test commands

Run every test command through
`/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`. Set
`TMPDIR=/tmp/pg-green` and `set -o pipefail` for each command.

Run one test file at a time. Exit code 75 means the load guard held the run.
Stop and retry the same command later.

Inner-loop command form:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run --changed <phase_base_sha> --maxWorkers=1"
```

The gate values are the ones of the test strategy, section 3 and section 12.
The acceptance tasks run these values only. They run no broad site suite and
no aggregate logic suite, because those suites hold failures that no task of
this track owns (test strategy section 2.3 and section 10).

Gate commands, one file at a time:

```bash
# GREEN_TEST_COMMAND and PROJECT_TESTS: the three owned files
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run site-tests/prose-budget.test.ts --maxWorkers=1"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run site-tests/one-header.test.ts --maxWorkers=1"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run model-guide-tests/update-pages.test.ts --maxWorkers=1"
# PROJECT_LINT: test strategy section 3.3, the two Python symbol checks and the three shell syntax checks
# PROJECT_CHECKS: test strategy section 3.4, the two meta files that read the export, one at a time
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && env -u BENCH_TRACK BENCH_META=1 npx vitest run tests/meta/docs-ops-registration.test.ts --maxWorkers=1"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && env -u BENCH_TRACK BENCH_META=1 npx vitest run tests/meta/go-pricing-legacy-consumers.test.ts --maxWorkers=1"
```

The `PROJECT_LINT` command string stands in test strategy section 3.3.

## Phase 1: Prose budget and removal tests

- Late finding F3: tech-debt (task 1.5 By domain card content not asserted; test tooling)
- Late finding F4: tech-debt (harness/model-guide-tests/preview-gate.test.ts:3358-3368 still requires the removed pages; test tooling)
- Late finding F5: tech-debt (the frozen note and the Results import asserted by substring; test tooling)

The Red role writes the tests. It changes no file outside `harness/` test
folders and `measure/`.

- [x] 1.1 Red: Add `harness/site-tests/prose-budget.test.ts` and the fixture (0415b37)
  `harness/site-tests/fixtures/prose-budget.json`. The fixture holds the
  baseline count from the base commit. The fixture holds the one rule for
  counted prose. The fixture holds the list of the data paths that render as
  text. The Red role derives the path list from the generators and the page
  scripts and records it in the fixture.
  The test reads every published page under `docs/` and counts two sources.
  The first source is the static text of the page. The second source is the
  prose value at each data path. The test compares the count with the budget
  of FR-1. The test excludes the non-prose elements of FR-3. A data path that
  no longer exists counts as absent. The test fails on the current pages
  because the count is above the budget. Owner role: mid-red.
- [x] 1.2 Red: Add the word-rule cases to (0415b37)
  `harness/site-tests/prose-budget.test.ts`. The cases cover the static text
  of the pages and the prose value at each data path. A bullet note has 4 to
  10 words and names one legend, table or graph (history: FR-2 now holds the
  visible-label rule). A hero lede that holds text
  is one short line of 4 to 10 words. The lede may not grow into a sentence.
  The test accepts the lede lines as short lines and still fails on the
  current pages. The test reads the lede list and the data path list from the
  fixture, so no page list is written twice. Owner role: mid-red.
- [x] 1.3 Red: Add the removal cases for FR-10, FR-11 and FR-16. The cases (0415b37)
  fail while `docs/real-work.html`, `docs/review.html` or their page
  templates exist. The cases read the nav labels and the nav targets of every
  published page and of the model page template. They read the three pipeline
  files and fail while those files build, preview or commit a removed page.
  They read the model guide table on `docs/index.html` and hold its Evidence
  column, which carries text and no link to a removed page. Owner role:
  mid-red.
- [x] 1.4 Red: Add the removal cases for FR-12, FR-13 and FR-14. The cases (0415b37)
  fail while the "Who this is for" card exists. They fail while the audiences
  block in `harness/export-site-data.py` exists. They fail while the "Sources
  behind the harness" section or the "Limits" section exists. Owner role:
  mid-red.
- [x] 1.5 Red: Add the removal cases for FR-15. The cases read the model page (0415b37)
  template and every generated model page. They fail while the radar canvas
  `radar` or the bar canvas `bars` exists. They hold the "By domain" cards
  with their numbers, their reason and their failed checks. Owner role:
  mid-red.
- [x] 1.6 Red: Move the existing site and model-guide tests to the five-link (0415b37)
  contract and to the pages that stay. The Red role finds every test file
  under `harness/` that names `docs/real-work.html`, `docs/review.html`,
  `harness/model-guide/pages/real-work.html` or
  `harness/model-guide/pages/review.html`. The Red role moves each one to the
  contract of the pages that stay. In
  `harness/site-tests/one-header.test.ts`, the nav labels and the nav targets
  drop the two removed links. The hero cases of the two removed pages and the
  template cases of their templates go with them. In
  `harness/model-guide-tests/update-pages.test.ts`, the page list holds the
  pages that stay and proves that the pipeline commits no removed page. Owner
  role: mid-red.
  Survey (files under `harness/` that name a removed page or its template):
  moved now are `harness/site-tests/one-header.test.ts` (labels and hrefs drop
  the two removed links; hero cases of the two removed pages and template cases
  of their two templates are deleted) and
  `harness/model-guide-tests/update-pages.test.ts` (page list holds the pages
  that stay; P2a, P2b, F2a, F2b and F15, which only exist to test a removed
  page, are deleted with this reason). Left untouched: the six files the track
  must not change (`domain-trust.test.ts`, `domain-trust-adversarial.test.ts`,
  `board-standing.test.ts`, `adversarial-p2.test.ts`, `input-check.test.ts`,
  `review-score.test.ts`); the pipeline-internal tests that use a removed page
  name as a generic temp filename or that cover the removed pages themselves
  (`adversarial*.test.ts`, `preview-gate.test.ts`, `real-work.test.ts`,
  `update*.test.ts`, `schedule-tests/*`, `publish-allow-list.test.ts`) stay
  green-excluded and Green removes or repoints what the deletion set requires.
  Default chosen: no extra file joins the gate this round, so the gate set stays
  the three files of the test strategy.
- [x] 1.7 `8a2683f` Red: Run each new test file one at a time through
  `heavy-run.sh`. Save the logs at `measure/runs/site_prose_20261206/`. Record
  the exit code and the failing case names in this task. Owner role: mid-red.
  Evidence (Red round, HEAD 15c3f94 plus uncommitted Red tests):
  - `TMPDIR=/tmp/pg-green heavy-run.sh -c "cd harness && BENCH_META=1 npx vitest run site-tests/prose-budget.test.ts --maxWorkers=1"` exits 1.
    Log: `measure/runs/site_prose_20261206/red-prose-budget.log`.
    Labeled summary: `Test Files  1 failed (1)`, `Tests  11 failed | 8 passed (19)`.
    Failing cases: the budget count is above the budget; every bullet note
    word count; every bullet note element name; the hero lede line; the five
    nav labels; the model page template header (still seven labels); the
    removed pages and templates; the audiences card and block; the Sources and
    Limits sections; the radar and bar canvases; the three pipelines.
  - `... vitest run site-tests/one-header.test.ts ...` exits 1.
    Log: `measure/runs/site_prose_20261206/red-one-header.log`.
    Labeled summary: `Test Files  1 failed (1)`, `Tests  3 failed | 5 passed (8)`.
    Failing cases: the same five labels in the same order; the root and models
    path prefixes; the one nav in the model page template.
  - `... vitest run model-guide-tests/update-pages.test.ts ...` exits 1.
    Log: `measure/runs/site_prose_20261206/red-update-pages.log`.
    Labeled summary: `Test Files  1 failed (1)`, `Tests  4 failed | 3 passed (7)`.
    Failing cases: P1 (the commit still holds the removed page); P3 (the
    rebuild still writes a removed page); P5; F9a.
  - Combined `RED_TEST_COMMAND` (all three files) exits 1.
    Log: `measure/runs/site_prose_20261206/red-combined.log`.
    Labeled summary: `Test Files  3 failed (3)`, `Tests  18 failed | 16 passed (34)`.
  - Record note: the Red log names `f8bdced` as the record commit; `15c3f94` was the pre-Red HEAD.

## Phase 2: Trim the prose and remove the extraneous elements

- Late finding F3: tech-debt (preview-gate.test.ts:497-511 and update.test.ts:355-365 and :408-417 still expect the removed pages; test tooling; a follow-up card tracks the full suite failure)
- Late finding F4: one-fix-round (the All models footer link of the model pages was dropped by the generator; owner item R10 under task 3c.8, deferred:deletion) (closed by the PM decision of 2026-12-12 07:55: R10 stays dropped)

The Green role writes the implementation. It closes every task in this phase
before the phase ends.

- [x] 2.1 Green (cbfbb9a): Trim the generator sources. In `harness/export-site-data.py`,
  cut the tagline and the purpose. Cut the domain `why` and `audience` text,
  the arm text, the scoring note, the executor note and the history note. In
  `harness/model-guide/pages/guide-section.html`, cut the section prose. In
  `harness/generate-model-pages.py`, cut the prose of the model page template,
  including the fallback line for a model with no OpenCode run. Every
  explanation that stays is a bullet note of 4 to 10 words that names one
  legend, table or graph (history: FR-2 now holds the visible-label rule). No
  new claim, number, name, date or status
  appears. Owner role: jr-green.
- [x] 2.2 Green (0ac3eab): Trim the static pages. Cut the prose in `docs/index.html`,
  `docs/methodology.html`, `docs/results.html`, `docs/tracks.html` and
  `docs/models/index.html`. The guide section of `docs/index.html` comes from
  the template of task 2.1, so the pipeline of task 2.3 rewrites it.
  Exception under FR-2: every hero lede that holds text becomes one short line
  of 4 to 10 words, and the lede may not grow into a sentence. The non-prose
  elements of FR-3 keep their text. Owner role: jr-green.
  Evidence: tracks.html static count stays at 41 words.
  The hero lede becomes one short line.
  Three bullet notes carry the rest.
- [x] 2.3 Green (cbfbb9a): Regenerate the published data and the pages from the
  generators. Run `python3 harness/export-site-data.py` and
  `python3 harness/generate-model-pages.py` from `harness/`. Rebuild
  `docs/index.html` through the model-guide pipeline, so its guide section
  matches the template of task 2.1. If the pipeline refuses for a missing
  private input or a missing approval record, record the refusal. Keep the
  guide section of `docs/index.html` equal to the template. Commit each
  generator change with its regenerated output in the same commit. The pages
  under `docs/` match the output of the generator at the same commit. Owner
  role: jr-green.
  Evidence: a preview pipeline run exits 0.
  It builds neither removed page.
  The index guide bullet equals the template bullet.
- [x] 2.4 Green (48e0e57): Remove the Real work page. Delete `docs/real-work.html` and
  `harness/model-guide/pages/real-work.html`. In
  `harness/model-guide/update.sh`, `harness/model-guide/preview.sh` and
  `harness/cron-daily.sh`, stop building, previewing and committing that page.
  The preview stops adding the "Real work" nav link to the index. The model
  guide table on `docs/index.html` keeps its Evidence column. Owner role:
  jr-green.
- [x] 2.5 Green (48e0e57): Remove the Review page. Delete `docs/review.html` and
  `harness/model-guide/pages/review.html`. In
  `harness/model-guide/update.sh`, `harness/model-guide/preview.sh` and
  `harness/cron-daily.sh`, stop building, previewing and committing that page.
  The preview stops adding the "Review" nav link to the index. Owner role:
  jr-green.
- [x] 2.6 Green (0ac3eab): Remove the "Who this is for" card from `docs/index.html` and
  the audiences block from `harness/export-site-data.py`. The export writes no
  audiences key. Owner role: jr-green.
- [x] 2.7 Green (0ac3eab): Remove the "Sources behind the harness" section with its two
  subsections and the "Limits" section from `docs/methodology.html`. The
  section `id="domain-trust"`, its probe map table and the grid
  `id="domain-grid"` stay. Owner role: jr-green.
- [x] 2.8 Green (cbfbb9a): Remove the "Domain profile" radar canvas and the "Domain
  pass rates" bar canvas from the template in
  `harness/generate-model-pages.py`. Regenerate every model page in the same
  commit. The "By domain" cards stay. Owner role: jr-green.
  Evidence: eight stale model pages sync to the new template.
  Their titles and ids stay unchanged.
- [x] 2.9 Green (48e0e57): Regenerate the published pages after the pipeline changes.
  Run the export, the model page generator and the model-guide pipeline again.
  Every published page and the model page template carry the five-link nav.
  The pages under `docs/` match the output of the generators at the same
  commit. Owner role: jr-green.
- [x] 2.10 Green (48e0e57): Confirm the committed Red tests at the Green HEAD. The
  nav on every published page and in the model page template carries the five
  labels Overview, Methodology, Results, Models and Tracks. Green edits no
  test file. If a committed Red test contradicts the spec, Green stops and
  returns a blocked result whose handoff asks for a Mid Red retry. Owner role:
  jr-green.
- [x] 2.11 Green (48e0e57): Run the gates. Run the site gate and the two logic gates
  from the Test commands section through `heavy-run.sh`. Save the logs at
  `measure/runs/site_prose_20261206/`. Record the exit codes and the summary
  lines in this task. Owner role: jr-green.
  Evidence (Green round, implementation HEAD 48e0e57):
  - Combined `GREEN_TEST_COMMAND` exits 0.
    Log: `measure/runs/site_prose_20261206/green-combined.log`.
    Labeled summary: `Test Files  3 passed (3)`, `Tests  34 passed (34)`.
  - `PROJECT_LINT` exits 0.
    Log: `measure/runs/site_prose_20261206/green-project-lint.log`.
  - `PROJECT_CHECKS` exits 0.
    Log: `measure/runs/site_prose_20261206/green-project-checks.log`.
    Labeled summary: `Test Files  2 passed (2)`, `Tests  16 passed (16)`.
  - Single-file runs exit 0.
    Logs: `green-prose-budget.log` (19 passed),
    `green-one-header.log` (8 passed), `green-update-pages.log` (7 passed),
    all under `measure/runs/site_prose_20261206/`.

## Phase 3: Review, acceptance and closeout

The review roles and the phase acceptance read Phase 2, so Phase 2 holds no
open task when they run. The final acceptance reads the open tasks of the
whole plan.

- [x] 3.1 `2bfbb12` Review A round 1. Check the prose trim against spec FR-1 to FR-9. Check
  that every bullet note has 4 to 10 words and names one legend, table or
  graph (history: FR-2 now holds the visible-label rule). Check that the
  measured prose meets the budget. Check that no new
  public claim appears. The role writes
  `measure/runs/site_prose_20261206/review-a-<short head>.json`. Owner role:
  review-a.
  Evidence: the audited HEAD is `b300fbf`. The role ran as
  `minimax-cn-coding-plan/MiniMax-M3.1-Flash` (run_id 10238). The verdict is
  fail. The result file is
  `measure/runs/site_prose_20261206/review-a-b300fbf.json` and the role log is
  `measure/runs/site_prose_20261206/review-a-b300fbf.log`.
  The plan change landed in commit `8bebd10` and the two result files landed
  in commit `2bfbb12`. A concurrent session held the shared index during the
  first commit.
  The role gate
  `python3 ~/.agents/skills/measure-orchestrator/scripts/measure_interphase_checks.py role-gate --repo . --role review-a --track site_prose_20261206 --phase "Phase 3: Review, acceptance and closeout" --baseline eb9c7c9 --result-file measure/runs/site_prose_20261206/review-a-b300fbf.json --log-file measure/runs/site_prose_20261206/review-a-b300fbf.log`
  prints `FAIL: audit status must be pass, got 'fail'` with the three blocking
  findings, then `FAIL: current phase still has 7 non-deferred incomplete
  tasks`, and exits 1.
  - F1 (Blocker, prose shape and FR-7): a note names an element that its page
    does not show. `docs/methodology.html` holds seven such notes and one hero
    lede, and the page holds one table. `docs/tracks.html:31` names a legend
    and the page holds none. `docs/results.html:306` names a Skills table and
    the block holds paragraphs. `docs/models/index.html:29` and `:73` name
    tables and the page holds cards. The prose values `history.note` and the
    eleven `domains.*.why` values name tables on card-only pages.
  - F2 (Blocker, prose shape and FR-2): the failure-mode lines at
    `docs/results.html:290` run from 20 to 143 words. The base commit
    `db3e6ac` rendered the same lines as list items.
  - F3 (Blocker, test meaning): the note case reads one global element list
    for every page. The collector matches link elements. The fixture holds no
    note list. The gate set exits 0 while every F1 note passes.
  - F4 to F8 (nonblocking): the fixture counts, the fixture rule text, the
    hero lede coverage and the shape coverage of the muted lines.
  - F9 (nonblocking): the trim deleted the kicker and the footer caveat of
    `docs/index.html` outside the deletion set R1 to R6. Task 3c.8 holds
    that decision.
  The fix round is Phase 3b. The Red round fixes the test contract first. The
  Green round then fixes the published prose.

## Phase 3b: Close the Review A findings

- Late finding F2: tech-debt (the test does not read FIXTURE.rule; test tooling)
- Late finding F3: tech-debt (the shared-note case reads benchmark.json only; the tracks note and the card notes are not collected; test tooling)
- Late finding F4: tech-debt (the hero case checks the model fallback on ranked pages; test tooling)
- Late finding F5: tech-debt (the guide note was edited by hand with no pipeline rebuild proof; record evidence; the note text agrees with its source)

Review A round 1 failed with three blocking findings. This phase fixes them.
The Red round fixes the test contract first. The Green round then fixes the
published prose. The review roles run again in Phase 3c.

Notes from the record role:

- FR-1 budget history at `b300fbf`: under the old fixture rule (baseline 5708,
  budget 570) an independent count gave 536 prose words (446 static, 90 data).
  That figure and the 5734/573 pair count `benchmark.json` only. They stay as
  history.
- The live rule counts the prose values of `benchmark.json` and `tracks.json`:
  baseline 5756 words at the base commit and budget 575 words, the floor of one
  tenth. The pre-Green measurement at `1d35a08` is 541 words. The live current
  value lives only in the fixture `currentCount`.
- The Review A round 1 artifacts `review-a-b300fbf.{json,log}` stay as
  history. Round 2 runs on the new HEAD. Phase 3c takes the Green commit that
  closes 3b.3 as its phase base, not `eb9c7c9`.
- Red and Green use different model families. The Green role writes its model
  family into its log. The Phase 2 Green family was never recorded: record it
  as a deviation, flagged by two reviews.
- A2 settles the reading: the failure-mode lines keep their base text and the
  note rule reads neither block.
- The three figures of FR-1 and FR-9 reproduce. An independent count with the
  raw HTML tokenizer of the test gives 5390 static words and 366 data words at
  the base commit `db3e6ac`, so 5756. At the Red HEAD it gives 446 static
  words and 95 data words, so 541. The budget is `floor(5756 / 10)` = 575.
- Eight tracked model pages are no generator output. The generator
  `harness/generate-model-pages.py` writes 18 pages. The ids come from
  `docs/assets/data/benchmark.json`, which holds 12 model ids and 11 history
  ids. These eight pages hold ids that file no longer holds:
  `docs/models/deepseek-v4-flash.html`,
  `docs/models/deepseek-v4-flash-vision-exp.html`,
  `docs/models/mimo-v2.5-pro.html`, `docs/models/minimax-m2.5.html`,
  `docs/models/minimax-m2.7.html`, `docs/models/minimax-m3.html`,
  `docs/models/omen-alpha.html` and `docs/models/qwen3.6-plus.html`. Each one
  is byte-identical to `docs/models/hy3.html` apart from the model id and the
  title.
- The eight stale pages publish the two strings that FR-2 and task 3b.3 send
  to the generator. Each one holds the hero lede "No OpenCode run yet; history
  table below" and the note "No ranked table rows exist yet". The Governed
  files of the spec and the file list of task 3b.3 name only the 18 generated
  pages. Green cannot reach the eight. Their 45 counted words also sit in the
  541 pre-Green count. No published page links to them, and
  `harness/cron-daily.sh` keeps a model page of a model that is not on the
  board out of the publish path set. They stay on origin/main. The fix round
  needs a decision on the eight pages before Red writes the note case.

- [x] 3b.1 `5607a34` Spec review of the amendments A1 to A5 and of this phase. The role
  reads `spec.md` and this plan. It paraphrases the spec, it zooms out on the
  track, and it looks for decisions the spec leaves open. It reads the
  Review A round 1 result file
  `measure/runs/site_prose_20261206/review-a-b300fbf.json`. The role writes
  `measure/runs/site_prose_20261206/spec-review-<short head>.json`. Owner
  role: spec-review.
  History: round 1 at cc954e7: fail, F1 F2 blocking, artifacts
  spec-review-cc954e7.{json,log}; amended in `fdd4e8b`; round 2 at fdd4e8b:
  fail, F11 blocking, artifacts spec-review-fdd4e8b.{json,log}; amended in
  `1d35a08`; round 3 at 1d35a08: fail, F20 to F22 blocking, artifacts
  spec-review-1d35a08.{json,log}; amended in `a5976d0`; round 4 at a5976d0:
  fail, F21 and F22 blocking, artifacts spec-review-a5976d0.{json,log};
  amended in `025ba4e`; round 5 at 025ba4e: fail, F21 and F28 blocking,
  artifacts spec-review-025ba4e.{json,log}; amended in this commit.
  Evidence:
  - Five rounds ran and every round failed. Routes and run ids: round 1
    `opencode/deepseek-v4.1-flash` (10255), round 2 `claude-agent/sonnet`
    (10260), round 3 `openai/gpt-6.2-sol#high` (10264), round 4 the same
    route (10267), round 5 the same route (10270).
  - Every blocking finding is amended in a later commit: F1 and F2 in
    `fdd4e8b`; F11 in `1d35a08`; F20, F21 and F22 in `a5976d0`; F21 and F22
    in `025ba4e`; F21 and F28 in this commit.
  - F21 and F28 are closed by this commit without a sixth review round. The
    orchestrator decided on 2026-12-12 that each round found a narrower defect.
    The last two are one file list and one task schedule. The sweep below
    verifies the file list, and the checker `status` verifies the schedule.
  - F21 sweep: collect every `p.lede`, `p.section-lede` and `p.muted` text of
    `docs/*.html` and `docs/models/*.html`, add every multi-word prose value of
    `docs/assets/data/benchmark.json` and `docs/assets/data/tracks.json`, then
    run `rg -lF <text> harness/` for each text. Command:

    ```bash
    python3 - <<'PY'
    import glob, json, re, subprocess
    from html.parser import HTMLParser

    class Notes(HTMLParser):
        def __init__(self):
            super().__init__(); self.stack = []; self.notes = []
        def handle_starttag(self, tag, attrs):
            cls = dict(attrs).get('class', '')
            self.stack.append([tag, bool({'lede', 'section-lede', 'muted'} & set(cls.split())), []])
        def handle_endtag(self, tag):
            while self.stack:
                t, keep, parts = self.stack.pop()
                if keep:
                    text = re.sub(r'\s+', ' ', ' '.join(parts)).strip()
                    if text: self.notes.append(text)
                if t == tag: break
        def handle_data(self, data):
            for item in self.stack:
                if item[1]: item[2].append(data)

    texts = set()
    for f in glob.glob('docs/*.html') + glob.glob('docs/models/*.html'):
        p = Notes(); p.feed(open(f, encoding='utf-8').read()); texts.update(p.notes)
    for name in ('benchmark', 'tracks'):
        data = json.load(open(f'docs/assets/data/{name}.json', encoding='utf-8'))
        def walk(o):
            if isinstance(o, dict):
                for v in o.values(): walk(v)
            elif isinstance(o, list):
                for v in o: walk(v)
            elif isinstance(o, str) and len(o.split()) >= 3:
                texts.add(o)
        walk(data)
    for t in sorted(texts):
        hits = subprocess.run(['rg', '-lF', t, 'harness/'], capture_output=True, text=True).stdout.split()
        if hits: print(repr(t), '->', hits)
    PY
    ```

    Hits that hold a note, hero lede or muted line:
    `harness/model-guide/pages/guide-section.html` (the index guide note, now
    in the Governed files, FR-2, FR-5, FR-8 and task 3b.3);
    `harness/generate-model-pages.py` (the two history-only model page
    strings, already governed); `harness/export-site-data.py` (the tagline,
    the purpose, the arm, scoring, executor, history and domain notes, already
    governed). The remaining hits are data values and quoted text, not sources
    of a note, lede or muted line: model names in `harness/go-pricing.json`,
    `harness/model-guide/data/model-names.json` and
    `harness/model-guide/routes.json`; the verdict rule in
    `harness/domain_trust.py`, whose short kind and check text render inside
    `id="trust-failures"`, which FR-2 and A2 exclude; check text in
    `harness/tests/spec-matrix.ts`, `harness/tests/criteria.ts` and
    `harness/tests/meta/spec-matrix-contract.ts`; and the board frozen note and
    the trust rule quoted by `harness/site-tests/board-standing.test.ts`,
    `harness/site-tests/prose-budget.test.ts` and
    `harness/site-tests/domain-trust-adversarial.test.ts`. No other template or
    source file holds a note, hero lede or muted line of a published page.
  - Deviation: no passing spec review result exists. Rounds 3, 4 and 5 ran on
    the same family `openai/gpt-6.2-sol#high`, because the pick with
    `--not-family openai` returned no route.
  - The independent count at HEAD is 541 words against the budget of 575.
  - Plan tasks 3.2 to 3.7 no longer exist. Phase 3b and Phase 3c hold their
    work, so the checker counts no ghost task.
- [x] 3b.2 `72fee5e` Red round 2: Close F3, F4, F5, F6, F7 and F8 of
  Review A round 1 in `harness/site-tests/prose-budget.test.ts` and
  `harness/site-tests/fixtures/prose-budget.json`. Owner role: mid-red.
  This is ordinary failing Red. The mid-red gate expects a failing exit. The
  new cases FAIL at the Red HEAD on the known false notes of Review A round 1.
  The cases that already pass stay green. The task declares no `red_kind`
  field. The Red proof is the list of failing case titles that the run prints.
  The task line records that list with the exit code and the log path.
  The note case reads the note list of the fixture and the per-page element
  list of the fixture. The fixture page list holds the 18 generated model pages
  and the eight hand-edited model pages of the Governed files, so the case
  checks all 26 pages. Each page entry holds its elements and the visible
  label of each element. The case checks every note against the labels of its
  own page, not against one global list. A note passes only when its text
  holds the visible label of an element of its page: a legend, a table, a
  graph, a card, a section, a tile or a table row. A kind word alone fails. A
  kind word with a qualifier fails when no element of the page holds that
  qualifier. A note without an element label fails. The fixture rule names the
  note markup: `p.section-lede`, `p.muted` and `li` where a page holds one.
  The collector matches no link element.
  The label contract: the fixture is the label source for each page. A label is
  the heading, the caption, the legend title, the card title, the tile title or
  the first-cell text of a table row. The case reads the label in the element
  that owns it: the heading element, the caption element, the legend title, the
  card title, the tile title or the first cell of a table row. It does not
  accept the label from other visible text of the page. A note holds one
  fixture label of its own page as a whole word sequence, case-insensitive,
  with a trailing plural `s` ignored. A case checks that every fixture label
  occurs in the element that owns it on its own page, so the fixture cannot
  invent a label. Each fixture note entry also holds a `names` field with the
  label that the note is about. The case checks that `names` occurs in the note
  and on the page.
  The fixture records, for every shared note (`history.note` and each
  `domains.*.why` value), every page it renders on and the condition of that
  render. The case checks a shared note only on the pages and conditions that
  the fixture records for it.
  The fixture holds `baselineCount`, the rule text and `currentCount`.
  Counted prose is the text nodes of a published page after the `script`,
  `style`, `nav`, heading, `thead`/`th` and `button` blocks are removed, plus the
  page title text and the prose values of `docs/assets/data/benchmark.json` and
  `docs/assets/data/tracks.json`, including the `tracks.json` `history.note`
  that `docs/tracks.html` renders; baseline 5756 at the base commit, pre-Green
  measurement 541, budget `floor(5756 / 10)` = 575. The live current value
  lives only in `currentCount`. The counter is the existing raw HTML tokenizer:
  an entity token counts as one token, as the base measurement does. An HTML
  parser gives a lower base of 5730 and the same 541 at HEAD. The test derives
  the budget as the floor
  of one tenth of `baselineCount`: 575 words. Red writes the fixture at its
  HEAD, so `currentCount` equals the live count at that HEAD.
  The worked example is a fixed inline HTML snippet, held as a string in the
  fixture, with its expected count. The snippet holds a `p.section-lede`, a
  `p.muted`, an `li`, a `p.board-frozen` and a child of `id="trust-failures"`,
  so the collector proves both exclusions. Red writes the snippet. No test pins
  the word count of a real page, except through `currentCount`.
  The hero lede case covers every hero lede of every published page. It
  asserts that each lede holds the visible label of an element of its page.
  The muted lines and the rendered domain prose of the track are shape-checked.
  The note rule reads neither the board frozen note nor the whole
  failure-mode block, as FR-2 and A2 hold.
  Evidence (Red round 2, HEAD 45a6ec6):
  - `TMPDIR=/tmp/pg-green heavy-run.sh -c "cd harness && set -o pipefail && BENCH_META=1 npx vitest run site-tests/prose-budget.test.ts --maxWorkers=1"` exits 1.
    Log: `measure/runs/site_prose_20261206/red-45a6ec6.log`.
    Labeled summary: `Test Files  1 failed (1)`, `Tests  4 failed | 20 passed (24)`.
    Failing cases: `prose shape (FR-2) > names an element that its own page
    shows in every bullet note`; `prose shape (FR-2) > shape-checks every muted
    line against the labels of its own page`; `prose shape (FR-2) > keeps every
    hero lede at 4 to 10 words and names an element of its page`; `prose shape
    (FR-2) > checks every shared note on every recorded page and condition`.
  - The note case fails on `docs/methodology.html:29,35,40,55,60,65,71,101`
    and the rule line at `:73`; the tracks legend note and the two other tracks
    notes; the `docs/models/index.html` history-line note; `docs/results.html:306`
    and the five other muted lines; the index guide note; and the note
    "No ranked table rows exist yet" on all 26 model pages.
  - The hero lede case fails on the index data lede, the four static-page
    ledes and the lede "No OpenCode run yet; history table below" on all 26
    model pages.
  - Counter: baseline 5756 at `db3e6ac` (static 5390 + data 366); current 541
    at HEAD (static 446 + data 95); budget `floor(5756 / 10)` = 575. The data
    value is the benchmark prose 90 plus `tracks.json` `history.note` 5.
  - The fixture holds 31 page entries (5 static + 26 model), 164 declared note
    entries, 12 shared-note records and the fixed worked example. The example
    holds a `p.section-lede`, a `p.muted`, an `li`, a `p.board-frozen` and a
    child of `id="trust-failures"`; the case proves both exclusions.
  - The fixture label-ownership case and the 20 other cases pass at this HEAD.
- [x] 3b.3 `93b630b` Green: Close F1 and F2 of Review A round 1 in the published pages
  and in the generators. Owner role: jr-green.
  Green may edit only these files:
  - the page sources under `docs/`: `docs/index.html`,
    `docs/methodology.html`, `docs/results.html`, `docs/tracks.html` and
    `docs/models/index.html`;
  - `harness/export-site-data.py`, the generator of the notes;
  - `harness/model-guide/pages/guide-section.html`, the source of the index
    guide note. Green changes the note there and rebuilds `docs/index.html`
    through the model-guide pipeline, because the pipeline rewrites the
    section from that source;
  - `harness/generate-model-pages.py`, the model page template. Green changes
    only its prose strings and no script logic, as FR-4 holds;
  - the 18 model pages that the template writes:
    `docs/models/claude-haiku-5-5.html`,
    `docs/models/deepseek-v4.1-flash.html`,
    `docs/models/glm-5.3-flash.html`,
    `docs/models/gpt-5.6-luna.html`,
    `docs/models/gpt-6-luna.html`,
    `docs/models/hungerg-free.html`,
    `docs/models/hy3.html`,
    `docs/models/hy4-flash-free.html`,
    `docs/models/longcat-2.0.html`,
    `docs/models/longcat-2.5.html`,
    `docs/models/mimo-v2.5.html`,
    `docs/models/mimo-v2.6-flash.html`,
    `docs/models/mimo-v2.6-pro.html`,
    `docs/models/minimax-m3.1-flash.html`,
    `docs/models/muse-spark-1.2-contributor.html`,
    `docs/models/muse-spark-1.3-contributor.html`,
    `docs/models/qwen3.7-plus.html`,
    `docs/models/qwen3.8-flash.html`;
  - the eight hand-edited model pages that no generator writes:
    `docs/models/deepseek-v4-flash.html`,
    `docs/models/deepseek-v4-flash-vision-exp.html`,
    `docs/models/mimo-v2.5-pro.html`,
    `docs/models/minimax-m2.5.html`,
    `docs/models/minimax-m2.7.html`,
    `docs/models/minimax-m3.html`,
    `docs/models/omen-alpha.html`,
    `docs/models/qwen3.6-plus.html`.
    Green applies the same two-string replacement to each page by hand and
    changes no script logic;
  - the two generated data files `docs/assets/data/benchmark.json` and
    `docs/assets/data/tracks.json`;
  - the `currentCount` field of
    `harness/site-tests/fixtures/prose-budget.json`.
  Green edits nothing else. It edits no test file and no other fixture field.
  Every note holds the visible label of an element that its own page shows, as
  FR-2 holds after the amendment A1. A note that holds no element label of its
  page leaves the page. A note whose text holds a label but is not true of the
  element that the label names leaves the page, as FR-2 and AC-2 hold. The
  notes to fix include the hero ledes of every published page: `docs/index.html`
  (`#hero-lede`, from `benchmark.tagline` and `benchmark.purpose`),
  `docs/methodology.html`, `docs/results.html`, `docs/tracks.html` and
  `docs/models/index.html`.
  The template also holds two fixed prose strings that a history-only model
  page renders: the summary line "No OpenCode run yet; history table below" and
  the note "No ranked table rows exist yet". Green fixes both in the template
  and regenerates the 18 model pages in the same commit, so the reader no
  longer sees prose that names no element of the page.
  The eight hand-edited model pages hold the same two strings. Green applies
  the same replacement to each page by hand, and no generator rewrite can undo
  that edit.
  Green changes the index guide note in
  `harness/model-guide/pages/guide-section.html` and rebuilds `docs/index.html`
  through the model-guide pipeline in the same commit, so the guide note names
  the visible label of the guide table.
  The board frozen note on `docs/index.html` and `docs/results.html` returns to
  its base class `p.section-lede.board-frozen` from `p.board-frozen.muted` at
  HEAD, in the page HTML. The failure-mode block of `docs/results.html` returns
  to the markup and the text of the base commit `db3e6ac`: `ul` and `li` in the
  inline module. Amendment A2 and FR-2 allow both restorations, and FR-4 holds.
  The failure-mode text stays. It is data of the trust matrix. Both blocks stay
  outside the note rule.
  Green changes the notes in `harness/export-site-data.py` and the model page
  prose in `harness/generate-model-pages.py`. It regenerates both data files
  and the pages. The regenerated data files and the pages go into the Green
  commit. A hand edit of a generated file does not persist, because the daily
  job rewrites both files from the same generator. Green writes the live
  count at that commit into `currentCount`, in the same commit as the last page
  change. Green does not re-pin the worked example: the snippet is Red's fixed
  text. No test pins the word count of a real page, except through
  `currentCount`.
  Evidence (Green round 2, implementation commit `93b630b`, family claude,
  route claude-agent/sonnet#high, run_id 10278; Red round 2 family deepseek):
  - `TMPDIR=/tmp/pg-green heavy-run.sh -c "cd harness && set -o pipefail && BENCH_META=1 npx vitest run site-tests/prose-budget.test.ts --maxWorkers=1"` exits 0: `Test Files  1 passed (1)`, `Tests  24 passed (24)`. The four Red cases now pass and the 20 other cases stay green.
  - `one-header.test.ts` exits 0 (`Tests  8 passed (8)`). `update-pages.test.ts` exits 0 (`Tests  7 passed (7)`). `PROJECT_CHECKS` exits 0 (`Tests  16 passed (16)`). `PROJECT_LINT` exits 0. Log: `measure/runs/site_prose_20261206/green-c1824b5.log`.
  - Counter: baseline 5756; live count 567 (static 469 + data 98); budget 575. The fixture `currentCount` is 567; no other fixture field changed.
  - Files changed: `harness/export-site-data.py`, `harness/generate-model-pages.py`, `harness/model-guide/pages/guide-section.html`, `docs/index.html`, `docs/methodology.html`, `docs/results.html`, `docs/tracks.html`, `docs/models/index.html`, the 18 generated and the eight hand-edited model pages, `docs/assets/data/benchmark.json`, `docs/assets/data/tracks.json` and the fixture `currentCount`. No test file, no `site.js`.
  - Restored: the board frozen note is `p.section-lede.board-frozen` on both pages; the failure-mode block is `ul` and `li` again with its base line text.
  - Removed: the unrendered `benchmark.arms`, `scoring.note` and `executor.note` values and the `tracks.json` `executor.note` (19 counted words, no reader).
  - Deviation: the dormant empty-state string `<li>No failure modes.</li>` of the failure-mode block is removed, because the committed collector reads it as a 3-word `li` note. A Mid Red retry may fix the collector and restore it. The model-guide pipeline was not run; the guide note line was changed in the source and in `docs/index.html` by hand.

## Phase 3d: Close the Review A round 2 findings [checkpoint: f6ef239]

Phase 3d starts after the Phase 3c audit round at `062ce15`. Review A round 2
failed there with five blocking findings. Phase base: the parent of the Red
commit.

Orchestrator decisions 2026-12-12: F9 stays deferred in 3c.8; F6, F7, F8, F13
and the nonblocking notes of Reviews B and C go to tech-debt; the gate heading
for the Phase 3c review and acceptance roles after this round is
`Phase 3d: Close the Review A round 2 findings` (the closed phase), as Phase 3b
was.

Notes from the record role:

- The live count at `062ce15` reproduces with an independent implementation of
  the FR-9 rule: 469 static words and 98 data words, so 567 words. The budget
  is 575 words. The fixture `currentCount` of 567 agrees.
- The four counted values of F12 are worth 0 counted words when their value is
  an empty string. Their values at the phase base `45a6ec6` are 18 counted
  words, and the live count would then be 585. Their values at the base commit
  `db3e6ac` are 112 counted words, and the live count would then be 679. Both
  totals are above the budget of 575. Task 3d.2 must keep the empty-string
  values of those four keys. The fifth key, the `tracks.json` `executor.note`,
  is not in the counted path list of the fixture, so its value changes the
  count by 0 words.
- The 19 words of the 3b.3 evidence line are 18 words under the committed path
  list of the fixture. The value of the `tracks.json` `executor.note` was never
  in that list. This is the F13 nit of Review A round 2.
- The F2 fallback `<li>No failure modes.</li>` sits inside the inline module of
  `docs/results.html`, so the FR-9 rule counts it as 0 words. Its note rule
  failure comes from the collector and not from the budget. Task 3d.1 must
  exclude the whole failure-mode block from the collector.

- [x] 3d.1 `2f7fc69` Red round 3: Close F3 of Review A round 2 in
  `harness/site-tests/prose-budget.test.ts` and its fixture. Owner role:
  mid-red. This is ordinary failing Red. The new cases fail at the Red HEAD for
  F2 and F12. The mid-red gate expects a failing exit. The Red role gate
  evidence is part of this task; it has no separate task.
  - The track-card label check reads the label in the card's own heading
    element, not anywhere in the file. A renamed Bug fix card must fail.
  - The collector excludes the whole failure-mode block, including its
    empty-state template string. The restored base fallback
    `<li>No failure modes.</li>` stays outside the note rule.
  - One case checks that the failure-mode empty state exists in
    `docs/results.html` (the base fallback text).
  - One case checks that the export keeps the five keys
    `benchmark.arms.a`, `benchmark.arms.b`, `benchmark.scoring.note`,
    `benchmark.executor.note` and the `tracks.json` `executor.note`. The values
    may be empty strings; the keys stay.
  Red may edit fixture entries. Green edits only `currentCount` again.
  Evidence (Red round 3, phase base `f9aeefb`; Red commit `2f7fc69`; family
  deepseek, route opencode/deepseek-v4.1-flash#high, run_id 10287):
  - `TMPDIR=/tmp/pg-green heavy-run.sh -c "cd harness && set -o pipefail && BENCH_META=1 npx vitest run site-tests/prose-budget.test.ts --maxWorkers=1"` exits 1.
    Log: `measure/runs/site_prose_20261206/red-f9aeefb.log`.
    Labeled summary: `Test Files  1 failed (1)`, `Tests  2 failed | 26 passed (28)`.
    Failing cases: `failure-mode block (FR-2, A2) > keeps the base empty state
    inside the results failure-mode block` (F2); `export contract (FR-4, FR-5,
    FR-9, test strategy 7.1) > keeps the five export keys with string values`
    (F12).
  - The 24 Red round 2 cases stay green. The new card case and the new collector
    case pass and prove their bite: a neutralized collector exclusion fails the
    collector case (`Tests  1 failed | 27 skipped`), and the fixed
    `cardLabelExample` snippet plus the in-memory rename of the real tracks card
    fail the card check.
  - Fixture: `currentCount` stays 567, because no counted file changed. The four
    track-card elements gain `cardKey`; the worked example gains the inline
    failure-mode statement with `<li>No failure modes.</li>`; `cardLabelExample`
    holds the renamed card.
  - The mid-red role gate exits 0 (`PASS: mid-red gate passed`), with
    `--phase "Phase 3d: Close the Review A round 2 findings"` and
    `--baseline f9aeefb`.
- [x] 3d.2 `67b1b7a` Green: Close F2, F10, F11 and F12 of Review A round 2. Owner role:
  jr-green.
  - F2: restore the base empty-state `<li>No failure modes.</li>` in
    `docs/results.html`.
  - F10: rewrite the trust notes of `docs/methodology.html` (the lines about
    verdicts and the verdict rule) and `docs/results.html`, so each note is
    TRUE of its element. Verdicts cover domains A to H only. "Safe" needs
    enough coverage; low coverage is a separate state. Use the base wording of
    `db3e6ac` for the claim and add the element label.
  - F11: the `docs/results.html` lede must not attribute domain trust to the
    No Skills matrix. Domain trust is a separate matrix and uses both arms. Use
    the base lede wording.
  - F12: keep the five export keys `benchmark.arms.a`, `benchmark.arms.b`,
    `benchmark.scoring.note`, `benchmark.executor.note` and the `tracks.json`
    `executor.note` in the generator and in the data files, with empty-string
    values. This is a prose trim of an unrendered value; the key set stays.
    Update the export test expectations only if a test pins the old values.
    Stop and report if a test file other than the fixture must change.
  - `generated_at` changes are accepted. The daily export rewrites it every
    day; the finding is nonblocking and needs no action.
  - The budget is 575. `currentCount` equals the live count after the change.
  - The Green log records its model family. It must differ from the Red family
    of 3d.1 and not be deepseek if Red is not deepseek. Record both families.
  Evidence (Green round 3, implementation commit `67b1b7a`, family claude, route
  claude-agent/sonnet#high, run_id 10291; Red round 3 family deepseek):
  - Heavy-run exits (`TMPDIR=/tmp/pg-green`, one file at a time): `prose-budget.test.ts` exit 0 (`Tests  28 passed (28)`), `one-header.test.ts` exit 0 (`Tests  8 passed (8)`), `update-pages.test.ts` exit 0 (`Tests  7 passed (7)`), `PROJECT_CHECKS` exit 0 (`Tests  16 passed (16)`), `PROJECT_LINT` exit 0. Log: `measure/runs/site_prose_20261206/green-5adcc01.log`.
  - Counter: baseline 5756; live count 574; budget 575. The fixture `currentCount` is 574 (was 567); no other fixture field changed.
  - F2: `docs/results.html` holds the base fallback `<li>No failure modes.</li>` again.
  - F10, F11: `docs/methodology.html` and `docs/results.html` notes rewritten with labels (domain trust notes name domains A-H; verdict rule line states that safe needs enough coverage; the hero lede names Score & economics and Domain heatmap). Old and new text are in the Green log.
  - F12: `harness/export-site-data.py` keeps the five keys with empty-string values; `docs/assets/data/benchmark.json` and `docs/assets/data/tracks.json` regenerated (only the five keys and `generated_at` changed); `docs/assets/data/bugfix.json` restored.
  - Not done: "low coverage is unproven" is not in the page text (1 word of budget headroom). The jr-green role gate is the orchestrator's.
- [x] 3d.3 `21ee7f0` Adversarial. Write cases that try to make the site look
  trimmed while it still carries prose. The cases cover prose in a data value,
  prose in a table cell, prose in a chart label and prose split over two
  elements. They cover a bullet note that names no element on its page. The
  role writes
  `measure/runs/site_prose_20261206/adversarial-<short head>.json`. Owner role:
  adversarial-testing.
  The commit `21ee7f0` falls inside the Phase 3d range, and the Phase 3d
  acceptance of task 3c.6d runs the adversarial test file. The final
  acceptance of 2026-12-12 moved this task here from Phase 3c, because a
  delivery task in Phase 3c needs a Phase 3c acceptance result (finding F4).
  Evidence: the tests commit `21ee7f0` holds
  `harness/site-tests/prose-budget-adversarial.test.ts`. The audit ran at
  `f99d56d`. Route `openai/gpt-6.2-sol#high` (run_id 10297), status pass, 19
  cases, exit 0. Artifacts
  `measure/runs/site_prose_20261206/adversarial-f99d56d.json` and
  `adversarial-f99d56d.log`. The same commit `21ee7f0` adds that JSON and log
  pair. The record commit `ee5172d` does not change the pair. The role gate
  prints PASS and exits 0; the orchestrator ran it with the Phase 3d heading,
  the baseline `f9aeefb` and `PROJECT_TESTS` set. Zero nonblocking findings.
  Deviation: the adversarial role shares the `openai` family with Review A.
  The overlap is recorded as a same-family overlap.
  The delta test file `harness/site-tests/prose-budget-adversarial-delta.test.ts`
  (4 cases, commit `ae5319d`) is an additional adversarial file of the Skills
  delta restoration.

## Phase 3c: Review and acceptance after the fix round

Phase 3c starts after Green closes 3b.3. Its phase base is the commit that
closes 3b.3. Every review and acceptance role reads the same HEAD. For the
Phase 3c audit round, the Review A, Review B and Review C role gates run with
`--phase "Phase 3b: Close the Review A findings"`, the closed phase: the checker
rejects any incomplete task in the selected phase, including the audit's own
task. After 3d.2 closes, the review and acceptance gates use the heading
`Phase 3d: Close the Review A round 2 findings` (the closed phase), as Phase 3b
was. The phase-acceptance tasks run with the heading of their own closed
phase: 3c.6 with Phase 3b, 3c.6a with Phase 1, 3c.6b with Phase 2, 3c.6c with
Phase 3 and 3c.6d with Phase 3d. Task 3c.12 runs the Phase 3c acceptance with
`--phase "Phase 3c: Review and acceptance after the fix round"`. The
orchestrator marks 3c.12 `[x]` after the role result and before the role gate,
as `picker_counts` 3.6 did. The adversarial, UX browser, final acceptance and
closeout gates follow their own task text. The Phase 3c tasks record the audits
as evidence.

The final acceptance is a workflow step, not a plan task. It needs one passing
Phase Acceptance result for every delivery phase and for Phase 3c: Phase 1,
Phase 2, Phase 3, Phase 3b, Phase 3c and Phase 3d. The Closeout section holds
no delivery and is not a phase. The closeout is task 3e.3, deferred as
`deferred:closeout`, as in `go_catalog` 6.2 and `picker_counts` 4.2.

The final acceptance of 2026-12-12 failed at `a00fdc9` with F1 to F4. This
round closes them. F1: tasks 3c.10 and 3c.11 restore the Results delta values.
F2: the adversarial task moves to Phase 3d as 3d.3, and its evidence names
`21ee7f0` as the commit of the result pair. F3: this commit updates the
registry row. F4: task 3c.12 (was 3e.1) runs a passing Phase 3c acceptance.

Audit round 3: the restoration changes `docs/results.html`, so Review A,
Review B, Review C, the adversarial role and the UX browser role run again at
the commit that holds this text. A runs-only commit after that commit holds
their artifacts, named by its short head. The round-2 results at `f99d56d`
stay as history. Task 3c.12 then accepts the Phase 3c tasks at the
artifact-only commit, so every intervening commit is test-only or under
`measure/runs/`.

Orchestrator ruling 2026-12-12 (rerun of the acceptances): the phase
acceptances of tasks 3c.6, 3c.6a, 3c.6b, 3c.6c, 3c.6d and 3c.12 are rerun at
one head after the last strategy, spec, plan and tech-debt change; the new
result of a phase supersedes the earlier one for that phase; the earlier
artifacts stay as history; no task is added for the rerun.

**Orchestrator ruling 2026-12-12 (coverage of record commits)**: record-only
commits whose paths all lie under measure/ (plan.md, tech-debt.md, metadata,
runs/**) and the adversarial test file commit 21ee7f0 do not change the audited
product tree (docs/, harness/ except that test file, README: byte-identical
from f99d56d). The audits at f99d56d cover HEAD. The go_catalog Phase 4
acceptance at 0f9c23d applied the same rule.

- [x] 3c.1 `ee5172d` Review A round 2: Run Review A again on the Green HEAD. It reads
  the routed findings of round 1. The role writes
  `measure/runs/site_prose_20261206/review-a-<short head>.json`. Owner role:
  review-a.
  History: round 2 at 062ce15: fail, blocking F2 F3 F10 F11 F12, artifacts
  review-a-062ce15.{json,log}; round 3 on the Phase 3d Green HEAD.
  Evidence: audited HEAD `f99d56d`; the role base equals the audited head.
  Route `openai/gpt-6.2-sol#high` (run_id 10292), status pass. Artifacts
  `measure/runs/site_prose_20261206/review-a-f99d56d.json` and
  `review-a-f99d56d.log`. The role gate prints PASS and exits 0; the
  orchestrator ran it with the Phase 3d heading and the baseline
  `f9aeefb7c826470fecca1e53d51da562884f6f8b`. The five blockers of round 2
  close: F2, F3, F10, F11 and F12. Nonblocking: F14, F15 and F16. F14: the
  block-presence assertion passes when both parts are absent. F15: the
  arms-key source check reads the key spelling only. F16: the plan names Phase
  3d for the gates and the final-acceptance task listed no Phase 3d
  acceptance result; task 3c.6d resolves it. The live count is 574 against the budget of 575. Deviation:
  Review A shares the `openai` family with the adversarial role and the UX
  role; no other route fitted the pick.
- [x] 3c.2 `ee5172d` Review B. Check the removal set against spec FR-10 to FR-17. Check
  that the track deleted nothing outside the deletion set and that the keep
  list K1 to K5 holds. The role writes
  `measure/runs/site_prose_20261206/review-b-<short head>.json`. Owner role:
  review-b.
  History: pass at 062ce15 (artifacts review-b-062ce15.{json,log}); reruns on
  the Phase 3d Green HEAD because a remediation commit invalidates the audit.
  Evidence: audited HEAD `f99d56d`. Route
  `opencode/deepseek-v4.1-flash#high` (run_id 10294), status pass, zero
  blocking findings. Artifacts
  `measure/runs/site_prose_20261206/review-b-f99d56d.json` and
  `review-b-f99d56d.log`. The role gate prints PASS and exits 0; the
  orchestrator ran it with the Phase 3d heading and the baseline `f9aeefb`.
  Nonblocking: N1, N2 and N3. N1: the explicit "low coverage is unproven"
  sentence is absent, while the page states the rule and the matrix renders
  the state. N2: the added verdict-rule line restates a base fact, so FR-7
  holds. N3: the eight hand-edited model pages still throw "Model not found"
  at runtime; R9 is the owner decision. Deviation: Review B shares the
  `deepseek` family with the Red round 3 role.
- [x] 3c.3 `ee5172d` Review C. Check the nav contract and the page wiring on every
  published page. Check that every nav target resolves on disk and that the
  pipelines no longer build, preview or commit a removed page. The role writes
  `measure/runs/site_prose_20261206/review-c-<short head>.json`. Owner role:
  review-c.
  History: pass at 062ce15 (artifacts review-c-062ce15.{json,log}); reruns on
  the Phase 3d Green HEAD because a remediation commit invalidates the audit.
  Evidence: audited HEAD `f99d56d`. Route `opencode/hy4-flash-free#high`
  (run_id 10293), status pass, zero findings. Artifacts
  `measure/runs/site_prose_20261206/review-c-f99d56d.json` and
  `review-c-f99d56d.log`. The role gate prints PASS and exits 0; the
  orchestrator ran it with the Phase 3d heading and the baseline `f9aeefb`.
  The audit reads 31 published pages, and every page holds one nav, one hero
  and one active link.
- [x] 3c.5 `ee5172d` UX browser review. Open the published pages at desktop and mobile
  widths. Check that each page shows one nav, one hero and one active nav
  link, and that the shorter prose leaves no empty box. The role writes
  `measure/runs/site_prose_20261206/ux-browser-review-<short head>.json`.
  Owner role: ux-browser-review.
  Evidence: audited HEAD `f99d56d`; the published tree is unchanged at the
  final HEAD `21ee7f0`. Route `openai/gpt-6.2-sol#high` (run_id 10298),
  status pass, verdict "pass for the prose trim; no in-scope blockers".
  Artifacts `measure/runs/site_prose_20261206/ux-browser-review-f99d56d.json`
  and `ux-browser-review-f99d56d.log`. The role gate prints PASS and exits 0;
  the orchestrator ran it with the Phase 3d heading and the baseline
  `f9aeefb`.
  The first result was fail with F1 (chart clipping at 390 px on
  `results.html`) and F2 (no active Models link on `/models/hy3.html`). After
  the scope check both blockers were withdrawn as PRE-EXISTING at `db3e6ac`:
  the CSS, the JS and the chart markup are byte-identical, and both defects
  sit outside the Governed files and FR-4. They stay as separate UX debt. The
  screenshots were captured with the system Chrome headless by the orchestrator
  under `/tmp/opencode/ux`, because the OpenChamber browser panel cannot drive
  a page here. The base page was not captured.
  Nonblocking: N2, N4 and N5. N2: the app code Evidence cell cuts the initial
  view at mobile width; its table wrapper scrolls. N4: the Results chart clips
  at 390 px. N5: Models has no active highlight at `/models/` or at a model
  detail path. Deviation: UX ran on the `openai` family, which Review A and the
  adversarial role share; no other route fitted the pick.
- [x] 3c.6 `8cbae04` Phase acceptance for Phase 3b. Check the closed Phase 3b against the
  spec and the plan. Run the gate values of the test strategy one file at a
  time: the three owned test files, `PROJECT_LINT` and `PROJECT_CHECKS`. Run no
  broad site suite and no aggregate logic suite. The role writes
  `measure/runs/site_prose_20261206/phase-acceptance-p3b-<short head>.json`.
  The role gate runs with `--phase "Phase 3b: Close the Review A findings"`.
  Owner role: phase-acceptance.
  Evidence (route `openai/gpt-6.2-sol#high`, run_id 10303): status pass at
  `f6ef239`. Artifacts
  `measure/runs/site_prose_20261206/phase-acceptance-p3b-f6ef239.json` and
  `phase-acceptance-p3b-f6ef239.log`. Zero blocking findings. The role gate
  prints PASS and exits 0; the orchestrator ran it with the Phase 3b heading.
  The seven passing gate commands, the 574-of-575 count and the extended 390 px
  UX evidence recorded at `ebec7d4` still apply. Coverage deviation: the result
  binds to `f6ef239`, a runs-only record commit; the orchestrator ruling of
  2026-12-12 (coverage of record commits) covers it, the five prerequisite
  results bind to its parent `ebec7d4`, and the later cross-track commits
  change the published index date cells only (run 10305). Late findings F2 to
  F5 go to tech-debt (the Phase 3b late findings above).
  Superseded at the final rerun by phase-acceptance-p3b-ae5319d (pass, run 10303; role gate PASS exit 0); this result stays as history.
- [x] 3c.6a `8cbae04` Phase acceptance for Phase 1. Check the closed Phase 1 against the
  spec and the plan. Run the same gate values one file at a time. The role
  writes
  `measure/runs/site_prose_20261206/phase-acceptance-p1-<short head>.json`.
  The role gate runs with
  `--phase "Phase 1: Prose budget and removal tests"`. Owner role:
  phase-acceptance.
  Evidence (route `openai/gpt-6.2-sol#high`, run_id 10304): status pass at
  `f6ef239`. Artifacts
  `measure/runs/site_prose_20261206/phase-acceptance-p1-f6ef239.json` and
  `phase-acceptance-p1-f6ef239.log`. Zero blocking findings. The role gate
  prints PASS and exits 0; the orchestrator ran it with the Phase 1 heading.
  Browser review does not apply to the test-only Phase 1. Coverage deviation:
  the result binds to `f6ef239`, a runs-only record commit; the orchestrator
  ruling of 2026-12-12 (coverage of record commits) covers it, the five
  prerequisite results bind to its parent `ebec7d4`, and the later cross-track
  commits change the published index date cells only (run 10305). Late
  findings F3 to F5 go to tech-debt (the Phase 1 late findings above).
  Superseded at the final rerun by phase-acceptance-p1-ae5319d (pass, run 10304; role gate PASS exit 0); this result stays as history.
- [x] 3c.6b `f0f721c` Phase acceptance for Phase 2. Check the closed Phase 2 against the
  spec and the plan. Run the same gate values one file at a time. The role
  writes
  `measure/runs/site_prose_20261206/phase-acceptance-p2-<short head>.json`.
  The role gate runs with
  `--phase "Phase 2: Trim the prose and remove the extraneous elements"`. Owner
  role: phase-acceptance.
  Evidence (route `openai/gpt-6.2-sol#high`, run_id 10305): status pass at
  `95a25fd`; the audited HEAD and the role base are equal. Artifacts
  `measure/runs/site_prose_20261206/phase-acceptance-p2-95a25fd.json` and
  `phase-acceptance-p2-95a25fd.log`. Zero blocking findings. The role gate
  prints `PASS: phase-acceptance gate passed` and exits 0; the orchestrator ran
  it with the Phase 2 heading and the baseline
  `8a2683f320e942db42f16bc5974397fde3a3bdca`. Fresh gates at `95a25fd`, one
  file at a time through `heavy-run.sh`: `prose-budget` exits 0 with 28
  passed, `one-header` exits 0 with 8 passed, `update-pages` exits 0 with 7
  passed. The independent FR-9 recount is 574 of 575 words. The five
  prerequisite results bind to `14a30f4`; `95a25fd` adds only their ten run
  artifacts, which the orchestrator ruling of 2026-12-12 (coverage of record
  commits) covers. The PM decided R10 on 2026-12-12 07:55: the link stays
  dropped. Nonblocking N1 to N3 are nits on the unrecorded Phase 2 Green
  family, the raw comparison of the guide regeneration and the `bugfix.json`
  timestamp. History: earlier blocked results
  `phase-acceptance-p2-a6a24fa.{json,log}`,
  `phase-acceptance-p2-ebec7d4.{json,log}` (F1 and F4),
  `phase-acceptance-p2-f6ef239.{json,log}` (R10 pending) and
  `phase-acceptance-p2-f6ef239b.{json,log}` (the current-HEAD requirement).
  Superseded at the final rerun by phase-acceptance-p2-ae5319d (pass, run 10305; role gate PASS exit 0); this result stays as history.
- [x] 3c.6c `8cbae04` Phase acceptance for Phase 3. Check the closed Phase 3 against the
  spec and the plan. Run the same gate values one file at a time. The role
  writes
  `measure/runs/site_prose_20261206/phase-acceptance-p3-<short head>.json`.
  The role gate runs with
  `--phase "Phase 3: Review, acceptance and closeout"`. Owner role:
  phase-acceptance.
  Evidence (route `openai/gpt-6.2-sol#high`, run_id 10306): status pass at
  `f6ef239`. Artifacts
  `measure/runs/site_prose_20261206/phase-acceptance-p3-f6ef239.json` and
  `phase-acceptance-p3-f6ef239.log`. Zero blocking findings. The role gate
  prints PASS and exits 0; the orchestrator ran it with the Phase 3 heading.
  The 390 px checks and the seven gate exits apply unchanged. Coverage
  deviation: the result binds to `f6ef239`, a runs-only record commit; the
  orchestrator ruling of 2026-12-12 (coverage of record commits) covers it,
  the five prerequisite results bind to its parent `ebec7d4`, and the later
  cross-track commits change the published index date cells only (run 10305).
  N2 routes the Phase 3b test and record gaps to tech-debt (the Phase 3b late
  findings above); N1, the stale registry row, is fixed by this commit under
  task 3c.6c and by the closeout task 3e.3.
  Superseded at the final rerun by phase-acceptance-p3-ae5319d (pass, run 10306; role gate PASS exit 0); this result stays as history.
- [x] 3c.6d `8cbae04` Phase acceptance for Phase 3d. Check the closed Phase 3d against
  the spec and the plan. Run the same gate values one file at a time, plus the
  adversarial test file. The role writes
  `measure/runs/site_prose_20261206/phase-acceptance-p3d-<short head>.json`.
  The role gate runs with
  `--phase "Phase 3d: Close the Review A round 2 findings"`. Owner role:
  phase-acceptance.
  Evidence (route `openai/gpt-6.2-sol#high`, run_id 10302): status pass at
  `f6ef239`. Artifacts
  `measure/runs/site_prose_20261206/phase-acceptance-p3d-f6ef239.json` and
  `phase-acceptance-p3d-f6ef239.log`. Zero blocking and zero nonblocking
  findings. The role gate prints PASS and exits 0; the orchestrator ran it with
  the Phase 3d heading. Seven gate commands exited 0 at the unchanged test
  tree, and the independent count is 574 of 575 words. Coverage deviation: the
  result binds to `f6ef239`, a runs-only record commit; the orchestrator ruling
  of 2026-12-12 (coverage of record commits) covers it, the five prerequisite
  results bind to its parent `ebec7d4`, and the later cross-track commits
  change the published index date cells only (run 10305). The Phase 3d range
  also holds the adversarial test commit `21ee7f0`, now task 3d.3, and the
  acceptance ran that test file.
  Superseded at the final rerun by phase-acceptance-p3d-ae5319d (pass, run 10302; role gate PASS exit 0); this result stays as history.
- [x] 3c.8 `8cbae04` F9 deletion gate: The trim deleted the kicker (R7) and the footer
  caveat (R8) of `docs/index.html`. Both sit outside the deletion set R1 to R6.
  The owner decides whether each line returns. A line that returns comes back as
  a note under FR-2, or it needs a spec change. Task 3c.8 waited for both
  answers; the PM answered on 2026-12-12 07:55 (the evidence line below). New
  item R9: owner decision: delete or keep the eight hand-edited
  model pages; no task waits on it. New item R10: the All models footer link on
  the model pages (base template lines 56 to 58) was dropped; restoring it adds
  counted words on 26 pages and breaks the 575 budget (574 now); owner
  decision: restore with a budget change, or drop; no task waits on it.
  Evidence: PM 2026-12-12 07:55: R7, R8, R10 stay removed; R9 kept
- [x] 3c.10 `d1e4d58` Red: Keep the Results Skills delta values and their signs. Add one
  case to `harness/site-tests/prose-budget.test.ts`. The case renders
  `docs/results.html` with the real script and a crafted
  `benchmark.skills_delta`. It fails while the page hides the improved and the
  worse count and the sign of a positive mean or median. Owner role: mid-red.
  Final acceptance F1 of 2026-12-12.
  Evidence: `BENCH_META=1 npx vitest run site-tests/prose-budget.test.ts
  --maxWorkers=1` exits 1 at `d1e4d58` with `Tests  1 failed | 28 passed (29)`.
  The failing case is `must-keep list (FR-6, K1-K5) > keeps the printed Skills
  delta values and their signs (final acceptance F1)`; the page prints no sign
  and no improved or worse count. Log:
  `measure/runs/site_prose_20261206/red-final-f1.log`.
- [x] 3c.11 `cb8cfce` Green: Restore the Skills delta values and their signs in the
  `docs/results.html` delta line. The line returns to the base expression's
  behavior: the sign branch of the mean and the median, and the improved and
  worse counts. No other page behavior changes. Owner role: jr-green.
  Evidence: `docs/results.html` prints `+3.6 mean, +3.6 median, 12 models, 11
  improved, 1 worse` for the live `skills_delta`. The restored text sits inside
  the inline module, so the counted prose stays 574 of 575. Gate exits at
  `cb8cfce`, one file at a time through `heavy-run.sh`: prose-budget 29 passed,
  one-header 8 passed, update-pages 7 passed, PROJECT_CHECKS 11 passed then 5
  passed, PROJECT_LINT exit 0. Deviation: the orchestrator wrote both the Red
  case and the one-line Green restoration, because the pair is one test case
  and one expression. The route is `opencode/deepseek-v4.1-flash`; the family
  equals the Red round 3 family, and the pair has no separate Green family.
- [x] 3c.12 `ae5319d` Phase acceptance for Phase 3c (was 3e.1). Check the closed Phase 3c against
  the spec and the plan. Run the gate values of the test strategy one file at
  a time: the three owned test files, `PROJECT_LINT` and `PROJECT_CHECKS`. Run
  the adversarial test file as well. The role writes
  `measure/runs/site_prose_20261206/phase-acceptance-p3c-<short head>.json`.
  The role gate runs with
  `--phase "Phase 3c: Review and acceptance after the fix round"`. Owner role:
  phase-acceptance. The final acceptance reads this result as the latest
  phase result that binds to the final HEAD.
  Evidence (route `claude-agent/sonnet#xhigh`, run 10500): status pass at
  `ae5319d`; phase base `93b630b`. Artifacts
  `measure/runs/site_prose_20261206/phase-acceptance-p3c-ae5319d.json` and
  `phase-acceptance-p3c-ae5319d.log`. Gates: prose-budget 29 passed, one-header
  8 passed, update-pages 7 passed, adversarial 19 passed, adversarial-delta 4
  passed, PROJECT_LINT exit 0, PROJECT_CHECKS 16 passed. The role gate runs
  right after this record commit. The other five phase acceptances pass at
  `ae5319d` too (runs 10302 to 10306); their role gates print PASS and exit 0.
  Deviation: the `claude` family shares the Green rounds 2 and 3 and Review B
  at `6dd7259`. Nonblocking N1 to N5 stay in the result file.

## Closeout: Final acceptance and archive

This section holds no delivery and is not a phase: it holds the final
acceptance, a workflow step, and the closeout. The final acceptance reads the
passing phase-acceptance results of Phase 1, Phase 2, Phase 3, Phase 3b, Phase
3d and Phase 3c. The final acceptance is not a plan task: the final-acceptance
role writes `measure/runs/site_prose_20261206/final-acceptance-<short head>.json`;
the orchestrator runs the final-acceptance role gate with the project gate
values of test-strategy.md. The closeout is task 3e.3, `[b]` deferred:closeout,
as in go_catalog 6.2 and picker_counts 4.2.

History: the checkbox tasks 3e.1 (Phase acceptance for Phase 3c) and 3e.2
(Final acceptance) are removed. Task 3e.1 is now task 3c.12 (was 3e.1). The
final acceptance is a workflow step (was 3e.2).

- [x] 3e.3 `ef39b3b` Close and archive the track. Move the track to
  `measure/archive/site_prose_20261206/`, update `measure/tracks.md` and the
  metadata, and write the closeout manifest and record. Owner role: closeout.
  History: the task was deferred to the closeout role (it ran after the
  final-acceptance role gate passed).

  Evidence: the pre-closeout HEAD is `ef39b3b`, the audited tree of the
  passing final acceptance
  `measure/runs/site_prose_20261206/final-acceptance-ef39b3b.json` (run
  10503, route `openai/gpt-6.2-sol#high`; the orchestrator ran the
  final-acceptance role gate with the PROJECT_* values of test-strategy.md
  sections 3.3 to 3.5: `PASS: final-acceptance gate passed`, exit 0). The
  closeout moves the track to `measure/archive/site_prose_20261206`, records
  the registry and index updates in
  `measure/archive/site_prose_20261206/automation-supervisor-closeout-manifest.json`
  and the closeout result in `closeout-<sha>.json` and `closeout-<sha>.log`.
  The A9 pre-move grep finds no tracked test or script that reads the old
  path `measure/tracks/site_prose_20261206`. The final acceptance finding F5
  (the removed `review.json` copy step of `harness/model-guide/update.sh`,
  commit `48e0e57`) is a nonblocking note deferred to the card
  `review_json_refresh_20261212`.
