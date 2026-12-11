# Implementation plan — site_prose_20261206

Cut the published prose to short bullet notes and remove the elements that
show neither the benchmark measurement nor the method behind it. Spec:
`spec.md`. Base commit: `db3e6ac61ba2b32f7475647957a274ffd684797f`.

The base commit supplies the prose baseline. The fixture
`harness/site-tests/fixtures/prose-budget.json` holds the baseline count and
the current count. This plan holds no count.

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

Gate commands:

```bash
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && npm run test:meta:logic"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_TRACK=change npm run test:meta:logic"
TMPDIR=/tmp/pg-green /home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh -c "cd /home/daniebo/Desktop/lending-desk-bench/harness && set -o pipefail && BENCH_META=1 npx vitest run site-tests model-guide-tests --maxWorkers=1"
```

## Phase 1: Prose budget and removal tests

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
- [x] 1.7 Red: Run each new test file one at a time through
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

## Phase 2: Trim the prose and remove the extraneous elements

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
    `docs/index.html` outside the deletion set R1 to R6. Task 3b.11 holds
    that decision.
  The fix round is Phase 3b. The Red round fixes the test contract first. The
  Green round then fixes the published prose.

## Phase 3b: Close the Review A findings

Review A round 1 failed with three blocking findings. This phase fixes them.
The Red round fixes the test contract first. The Green round then fixes the
published prose. The review roles run again on the new HEAD.

Notes from the record role:

- FR-1 budget history at `b300fbf`: under the old fixture rule (baseline 5708,
  budget 570) an independent count gave 536 prose words (446 static, 90 data).
  Round 2 uses the implemented counted-text set: baseline 5734 words, budget
  573 words, the floor of one tenth.
- The Review A round 1 artifacts `review-a-b300fbf.{json,log}` stay as
  history. Round 2 runs on the new HEAD and takes the Green commit that
  closes 3b.3 as its phase base, not `eb9c7c9`.
- Red and Green use different model families. The Green role writes its model
  family into its log. The Phase 2 Green family was never recorded: record it
  as a deviation, flagged by two reviews.
- A2 settles the reading: the failure-mode lines keep their base text and the
  note rule reads neither block.

- [~] 3b.1 Spec review of the amendments A1 to A3 and of this phase. The role
  reads `spec.md` and this plan. It paraphrases the spec, it zooms out on the
  track, and it looks for decisions the spec leaves open. It reads the
  Review A round 1 result file
  `measure/runs/site_prose_20261206/review-a-b300fbf.json`. The role writes
  `measure/runs/site_prose_20261206/spec-review-<short head>.json`. Owner
  role: spec-review.
  History: round 1 at cc954e7: fail, F1 F2 blocking, artifacts
  spec-review-cc954e7.{json,log}; amended in the task 3b.1 commit
  `measure(site_prose): amend the spec and strategy after the spec review`,
  reported with its SHA; round 2 at fdd4e8b: fail, F11 blocking, artifacts
  spec-review-fdd4e8b.{json,log}; amended again in the commit named by its
  message; round 3 on the amended HEAD by a third family (not deepseek, not
  claude).
- [ ] 3b.2 Red round 2 (gap closing): Close F3, F4, F5, F6, F7 and F8 of
  Review A round 1 in `harness/site-tests/prose-budget.test.ts` and
  `harness/site-tests/fixtures/prose-budget.json`. Owner role: mid-red.
  The note case reads the note list of the fixture and the per-page element
  list of the fixture. Each page entry holds its elements and the visible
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
  the first-cell text of a table row. The note holds one fixture label of its
  own page as a whole word sequence, case-insensitive, with a trailing plural
  `s` ignored. A case checks that every fixture label occurs as visible text on
  its own page, so the fixture cannot invent a label. Each fixture note entry
  also holds a `names` field with the label that the note is about. The case
  checks that `names` occurs in the note and on the page.
  The fixture holds `baselineCount`, the rule text and `currentCount`.
  Counted prose is the text nodes of a published page after the `script`,
  `style`, `nav`, heading, `thead`/`th` and `button` blocks are removed, plus the
  page title text and the prose values of the data files; baseline 5734, current
  536, budget `floor(5734 / 10)` = 573. The test derives the budget as the floor
  of one tenth of `baselineCount`: 573 words. Red writes the fixture at its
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
- [ ] 3b.3 Green: Close F1 and F2 of Review A round 1 in the published pages
  and in the generators. Owner role: jr-green.
  Every note holds the visible label of an element that its own page shows, as
  FR-2 holds after the amendment A1. A note that holds no element label of its
  page leaves the page. A note whose text holds a label but is not true of the
  element that the label names leaves the page, as FR-2 and AC-2 hold. The
  notes to fix include the hero ledes of every published page: `docs/index.html`
  (`#hero-lede`, from `benchmark.tagline` and `benchmark.purpose`),
  `docs/methodology.html`, `docs/results.html`, `docs/tracks.html` and
  `docs/models/index.html`. The failure-mode block of `docs/results.html`
  returns to the markup and the text of the base commit `db3e6ac`: `ul` and
  `li` in the inline module. Amendment A2 allows that restoration, and FR-4
  holds. The failure-mode text stays. It is data of the trust matrix.
  Green edits only the `currentCount` field of
  `harness/site-tests/fixtures/prose-budget.json`, in the same commit as the
  last page change. Green writes the live count at that commit into the field.
  Green does not re-pin the worked example: the snippet is Red's fixed text. No
  test pins the word count of a real page, except through `currentCount`. Green
  edits no other fixture field and no test file.
- [ ] 3b.4 Review A round 2: Run Review A again on the Green HEAD. It reads
  the routed findings of round 1. The role writes
  `measure/runs/site_prose_20261206/review-a-<short head>.json`. Owner role:
  review-a.
- [ ] 3b.5 Review B. Check the removal set against spec FR-10 to FR-17. Check
  that the track deleted nothing outside the deletion set and that the keep
  list K1 to K5 holds. The role writes
  `measure/runs/site_prose_20261206/review-b-<short head>.json`. Owner role:
  review-b.
- [ ] 3b.6 Review C. Check the nav contract and the page wiring on every
  published page. Check that every nav target resolves on disk and that the
  pipelines no longer build, preview or commit a removed page. The role writes
  `measure/runs/site_prose_20261206/review-c-<short head>.json`. Owner role:
  review-c.
- [ ] 3b.7 Adversarial. Write cases that try to make the site look trimmed
  while it still carries prose. The cases cover prose in a data value, prose
  in a table cell, prose in a chart label and prose split over two elements.
  They cover a bullet note that names no element on its page. The role writes
  `measure/runs/site_prose_20261206/adversarial-<short head>.json`. Owner role:
  adversarial-testing.
- [ ] 3b.8 UX browser review. Open the published pages at desktop and mobile
  widths. Check that each page shows one nav, one hero and one active nav
  link, and that the shorter prose leaves no empty box. The role writes
  `measure/runs/site_prose_20261206/ux-browser-review-<short head>.json`.
  Owner role: ux-browser-review.
- [ ] 3b.9 Phase acceptance. Check the phase against the spec and the plan.
  Run the site gate and the two logic gates from the Test commands section.
  The role writes
  `measure/runs/site_prose_20261206/phase-acceptance-<short head>.json`.
  Owner role: phase-acceptance.
- [ ] 3b.10 Final acceptance. Check the whole track at the final HEAD. The role
  writes
  `measure/runs/site_prose_20261206/final-acceptance-<short head>.json`. Owner
  role: final-acceptance.
- [b] 3b.11 F9 deletion gate: The trim deleted the kicker (R7) and the footer
  caveat (R8) of `docs/index.html`. Both sit outside the deletion set R1 to R6.
  The owner decides whether each line returns. A line that returns comes back as
  a note under FR-2, or it needs a spec change. Task 3b.11 waits for both
  answers. (deferred:deletion)
