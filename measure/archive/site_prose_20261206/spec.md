# Cut the site prose to short bullet notes — site_prose_20261206

Author model: minimax-cn-coding-plan/MiniMax-M3.1-Flash

## Overview

The published site under `docs/` carries long explanatory prose. The owner
asked for two changes on 2026-12-06.

First, cut the prose. Keep short bullet notes. Each note has 4 to 10 words and
holds the visible label of one element that its page shows. The counted prose
across the published pages must fall to at most one tenth of the counted prose
at the base commit.

Second, remove the elements that do not serve the core objective. The core
objective is to measure how well each model completes real implementation work
on the benchmark tracks. The site also publishes the ranked scores with their
economics. A page, graph, table, card or section that shows neither that
measurement nor the method that produces it is extraneous and goes.

The track touches the published pages, the generators that write them and the
tests that pin their contract. It changes no benchmark result, no score and no
run.

## Governed files

The track may change these files. It changes no other file outside `measure/`.

Published pages and assets:

- `docs/index.html`
- `docs/methodology.html`
- `docs/results.html`
- `docs/tracks.html`
- `docs/models/index.html`
- `docs/assets/js/site.js`

Model pages (the output of `harness/generate-model-pages.py`):

- `docs/models/claude-haiku-5-5.html`
- `docs/models/deepseek-v4.1-flash.html`
- `docs/models/glm-5.3-flash.html`
- `docs/models/gpt-5.6-luna.html`
- `docs/models/gpt-6-luna.html`
- `docs/models/hungerg-free.html`
- `docs/models/hy3.html`
- `docs/models/hy4-flash-free.html`
- `docs/models/longcat-2.0.html`
- `docs/models/longcat-2.5.html`
- `docs/models/mimo-v2.5.html`
- `docs/models/mimo-v2.6-flash.html`
- `docs/models/mimo-v2.6-pro.html`
- `docs/models/minimax-m3.1-flash.html`
- `docs/models/muse-spark-1.2-contributor.html`
- `docs/models/muse-spark-1.3-contributor.html`
- `docs/models/qwen3.7-plus.html`
- `docs/models/qwen3.8-flash.html`

The generator writes one page for each model id of
`docs/assets/data/benchmark.json` and each history-only id. The 18 pages above
are that output.

Hand-edited model pages (no generator writes them):

- `docs/models/deepseek-v4-flash.html`
- `docs/models/deepseek-v4-flash-vision-exp.html`
- `docs/models/mimo-v2.5-pro.html`
- `docs/models/minimax-m2.5.html`
- `docs/models/minimax-m2.7.html`
- `docs/models/minimax-m3.html`
- `docs/models/omen-alpha.html`
- `docs/models/qwen3.6-plus.html`

These eight pages are copies of `docs/models/hy3.html` apart from the model id
and the title. No generator writes them. Green edits their prose by hand under
the same rules as the template strings. They stay published.

Generated data files (the output of `harness/export-site-data.py`):

- `docs/assets/data/benchmark.json`
- `docs/assets/data/tracks.json`

Generators and pipelines:

- `harness/export-site-data.py`
- `harness/generate-model-pages.py`
- `harness/model-guide/pages/guide-section.html`
- `harness/model-guide/pages/real-work.html`
- `harness/model-guide/pages/review.html`
- `harness/model-guide/update.sh`
- `harness/model-guide/preview.sh`
- `harness/cron-daily.sh`

Tests:

- `harness/site-tests/prose-budget.test.ts`
- `harness/site-tests/fixtures/prose-budget.json`
- `harness/site-tests/one-header.test.ts`
- `harness/site-tests/board-standing.test.ts`
- `harness/site-tests/domain-trust.test.ts`
- `harness/model-guide-tests/update-pages.test.ts`
- every test file under `harness/` that names a removed page or its template

FR-10 deletes `harness/model-guide/pages/real-work.html`. FR-11 deletes
`harness/model-guide/pages/review.html`.

The two generated data files carry the prose values that the pages render.
Green changes the notes in the generator source and regenerates both files.
Green commits the regenerated files with the Green commit. The daily job
regenerates them from the same generator, so the generator edit is what
persists.

## Definitions

- **Published page:** an HTML file under `docs/` that GitHub Pages serves.
- **Prose:** the sentences and phrases a reader reads as explanation.
- **Data value:** a value under `docs/assets/data/`. A page renders it as
  text.
- **Prose value:** a data value that holds prose.
- **Plain value:** a data value that holds no prose. It holds a number, a
  score, a name, a date, a flag, a path or an id.
- **Non-prose element:** the text of a site nav label, a page heading, a table
  header or a legend label.
- **Non-prose element:** the text of a chart label, an axis label, a button
  label or a plain value.
- **Counted prose:** the prose of every published page, measured by the rule in
  FR-9.
- **Counted-text set:** counted prose is the text nodes of a published page
  after the `script`, `style`, `nav`, heading, `thead`/`th` and `button` blocks
  are removed, plus the page title text and the prose values of
  `docs/assets/data/benchmark.json` and `docs/assets/data/tracks.json`;
  baseline 5756 at the base commit, pre-Green measurement 541, budget
  `floor(5756 / 10)` = 575. The live current value lives only in the fixture
  `currentCount`. The counter is the existing raw HTML tokenizer of the test.
  An entity token counts as one token, as the base measurement does. An HTML
  parser decodes the entities, gives a lower base of 5730 and the same 541 at
  HEAD.
- **Base commit:** `db3e6ac61ba2b32f7475647957a274ffd684797f`.
- **Bullet note:** a bullet of 4 to 10 words in the note markup that names one
  element that the same page shows. The element is a legend, a table, a graph,
  a card, a section, a tile or a table row.
- **Note markup:** a `p.section-lede` line, a `p.muted` line, or an `li` item
  where a page holds one.
- **Visible label:** the heading, the caption, the legend title, the card
  title, the tile title or the first-cell text of a table row of an element
  that its page shows. A label is read in the element that owns it, never in
  any other visible text of the page. The fixture is the label source for each
  page, and a test checks that each fixture label occurs in the element that
  owns it on its own page.
- **Shared note:** a prose value that more than one page renders, such as
  `history.note` and `domains.*.why`. The fixture records every page that
  renders a shared note and the condition of that render.
- **Generator source:** a file under `harness/` that writes published text or
  published pages.
- **Core objective:** measure how well each model completes real implementation
  work on the benchmark tracks. Publish the ranked scores with their
  economics.
- **Extraneous element:** a page, graph, table, card or section that shows
  neither the measurement nor the method that produces it.
- **Deletion set:** the six items of FR-10 to FR-15. The track deletes nothing
  else.

## Functional Requirements

### FR-1 — Prose budget

- The counted prose across every published page is at most one tenth of the
  counted prose at the base commit.
- The counted prose follows the counted-text set of the Definitions. The test
  implements that set.
- The baseline count is the count of the base commit under the same rule.
- The fixture `harness/site-tests/fixtures/prose-budget.json` holds
  `baselineCount`, the rule text and `currentCount`. The test computes the live
  count. The live current value lives only in the fixture `currentCount`.
- The figures this spec quotes are measurements: baseline 5756 at the base
  commit and pre-Green current 541 at the Red HEAD. They record the rule and
  its first result. They do not replace the fixture value.

### FR-2 — Prose shape

- Every explanation that stays in the published site is a bullet note.
- A bullet note has 4 to 10 words.
- A bullet note names an element that the same page shows. The element is a
  legend, a table, a graph, a card, a section, a tile or a table row.
- A note names an element only when its text holds the visible label of that
  element. The fixture lists each page's elements with their labels.
- A note passes the name rule only when its text holds one fixture label of its
  own page as a whole word sequence, case-insensitive, with a trailing plural
  `s` ignored. The fixture is the label source per page: a heading, a caption, a
  legend title, a card title, a tile title or the first-cell text of a table
  row. The test reads the label in the element that owns it. A test checks that
  every fixture label occurs in the element that owns it on its own page, so the
  fixture cannot invent a label.
- The name rule is a necessary condition only. Each fixture note entry also
  holds a `names` field with the label that the note is about. The test checks
  that `names` occurs in the note and on the page. Review A checks that the note
  is true of the element that the label names. `docs/methodology.html:40` holds
  "Isolation precedes trust table" and names "Isolation": the note must describe
  that element or leave the page.
- A kind word alone does not name an element. The words "table" and "legend"
  name a kind.
- A kind word with a qualifier does not name an element when no element of the
  page holds that qualifier. The note "Grading table" fails when the page shows
  no grading table.
- `docs/methodology.html:55` holds the note "Grading table shows weights". The
  page's only table is the probe map, and that table holds no such label. The
  note names no element label, so the note fails and leaves the page.
- The note rule reads only the `p.section-lede` lines and the `p.muted` lines,
  and an `li` item where a page holds one. It excludes the board frozen note of
  K1, which holds the class `board-frozen`, and the whole failure-mode block of
  `docs/results.html`, which holds the trust failure modes in
  `id="trust-failures"` as `li` or `p` items. Both keep their base text and
  their base markup. The board frozen note returns to its base class
  `p.section-lede.board-frozen` from `p.board-frozen.muted` at HEAD, on both
  pages that hold it. The failure-mode block returns to `ul` and `li`. Both
  blocks stay outside the note rule.
- Exception: a hero lede that holds text is one short line of 4 to 10 words.
  The lede may not grow into a sentence. A hero lede names an element label that
  its page shows.
- The hero ledes of `docs/real-work.html` and `docs/review.html` use this
  exception. FR-10 and FR-11 delete both pages, so the exception has no
  target after Phase 2.
- A model page takes its hero lede and its notes from the template in
  `harness/generate-model-pages.py`. The template holds two fixed prose strings
  for a history-only model page: the summary line "No OpenCode run yet;
  history table below" and the note "No ranked table rows exist yet". The page
  renders both, and neither names an element that the page shows, as F21
  found.
  Green changes those strings in the template and regenerates the 18 model
  pages of the Governed files. A hand edit of a model page does not persist,
  because the generator rewrites it.
- The eight hand-edited model pages of the Governed files hold the same two
  strings. No generator writes those pages, so Green edits the strings in the
  pages by hand in the same commit.
- The guide note of `docs/index.html` comes from
  `harness/model-guide/pages/guide-section.html`. The note names the visible
  label of the guide table. Green changes the note in that file and rebuilds
  the index section through the model-guide pipeline. A page-only edit does not
  persist, because the pipeline rewrites the section from that source.

### FR-3 — Non-prose elements stay

- These elements keep their text: site nav labels, page headings, table
  headers, legend labels, chart labels, axis labels, button labels and plain
  values.
- FR-16 changes the nav label set. No other rule changes these elements.

### FR-4 — Text-only change

- The prose trim changes the words of the prose. It changes the static text
  of the pages, the prose values of the data files and the prose inside the
  generator templates.
- The prose trim changes no script logic, no stylesheet, no chart and no
  plain value.
- The generated data files `docs/assets/data/benchmark.json` and
  `docs/assets/data/tracks.json` take their changed prose from
  `harness/export-site-data.py`. Green regenerates both files and commits them
  with the generator change.
- FR-15 is one removal that edits a script and drops two charts. It is
  an exception to this rule. FR-16 changes the nav links in the same
  template and drops no chart.
- Amendment A2 allows one markup restoration in a script. The failure-mode
  block in the inline module of `docs/results.html` returns to its base markup
  (`ul` and `li`). The change restores markup and changes no script logic.
- The track removes only the elements of FR-10 to FR-15. It adds no new page,
  section, card, table or graph.

### FR-5 — Generators are the source of truth

- `harness/export-site-data.py` holds the prose text it publishes.
- The export writes `docs/assets/data/benchmark.json` and
  `docs/assets/data/tracks.json`. The prose values live in the export source.
- `harness/generate-model-pages.py` holds the model page template.
- `harness/generate-model-pages.py` writes the 18 model pages of the Governed
  files. The template holds their hero lede and note prose.
- `harness/model-guide/pages/guide-section.html` holds the overview guide
  section. The model-guide pipeline rewrites the index section from that
  source.
- A model page that no generator writes holds no generator text. The eight
  hand-edited model pages of the Governed files hold the same prose strings,
  and Green edits them by hand under the rules of this section.
- Change the generator source first. Then run the generator.
- A published page holds no hand-edited text that a generator overwrites.
- The daily job runs the same export, so a note changes only in the generator
  source.

### FR-6 — Must-keep list

- The nav carries the five labels Overview, Methodology, Results, Models and
  Tracks. One nav link per page holds `class="active"`.
- `docs/index.html` keeps `<p class="lede" id="hero-lede">`.
- `docs/methodology.html` keeps the section `id="domain-trust"` and its probe
  map table with the check ids such as `P.action-race`.
- `docs/methodology.html` keeps the rule text "no failure in the checks that
  ran" and the grid `id="domain-grid"`.
- `docs/results.html` keeps the module import from `./assets/js/site.js` and
  the link `href="./methodology.html#domain-trust"`.
- `docs/assets/js/site.js` keeps `BOARD_FROZEN_NOTE` and `boardStanding`. The
  note text stays word for word: "This board is frozen. The current task no
  longer separates the top models. A harder test on real code from our own
  repositories will replace it."
- `harness/generate-model-pages.py` keeps `<header class="hero hero-model
  wrap">` in its template.

### FR-7 — No new public claims

- The trim adds no claim, number, name, date or status that the base commit
  did not publish.
- The trim removes words. It does not replace a removed sentence with a new
  one.
- A bullet note names an element that the same page already shows.

### FR-8 — Generators and published pages stay in step

- Each generator change and its regenerated pages go into one commit.
- The two regenerated data files `docs/assets/data/benchmark.json` and
  `docs/assets/data/tracks.json` go into that same commit.
- The template `harness/generate-model-pages.py` and the 18 model pages it
  writes go into one commit. Those 18 pages under `docs/models/` match the
  output of the template at the same commit.
- The eight hand-edited model pages of the Governed files hold no generator
  output. Green edits their prose by hand in the same commit. They stay
  published and hold the same prose strings as the template.
- The pages under `docs/` that a generator writes match the output of that
  generator at the same commit. The eight hand-edited model pages are the only
  exception.
- The daily job regenerates both data files from the same generator.

### FR-9 — Prose measurement defined once

- The fixture `harness/site-tests/fixtures/prose-budget.json` holds the one
  definition of counted prose, the baseline count from the base commit and the
  current count.
- Counted prose is the text nodes of a published page after the `script`,
  `style`, `nav`, heading, `thead`/`th` and `button` blocks are removed, plus the
  page title text and the prose values of `docs/assets/data/benchmark.json` and
  `docs/assets/data/tracks.json`; baseline 5756 at the base commit, pre-Green
  measurement 541, budget `floor(5756 / 10)` = 575. The live current value
  lives only in the fixture `currentCount`.
- The counter is the existing raw HTML tokenizer of the test. An entity token
  counts as one token, as the base measurement does. An HTML parser decodes the
  entities, gives a lower base of 5730 and the same 541 at HEAD. These figures
  do not change: baseline 5756, pre-Green 541, budget 575.
- The rule text of the fixture states this rule. The test and the
  implementation read that one text.
- The fixture holds the list of the data paths that render as text. The list
  covers every prose value of `docs/assets/data/benchmark.json` and
  `docs/assets/data/tracks.json`, including `tracks.json` `history.note`, which
  `docs/tracks.html` renders at its history line. The test and the
  implementation read that one list.
- The fixture lists each page's elements with their visible labels for FR-2.
  The label test checks each label in the element that owns it: the heading
  element, the caption element, the legend title, the card title, the tile title
  or the first cell of a table row. It does not accept the label from other
  visible text of the page.
- The fixture records, for every shared note, each page it renders on and the
  condition of that render. A shared note passes only when its label belongs to
  a page that renders it, under a condition that holds.
- The fixture holds one worked example: a fixed inline HTML snippet, held as a
  string in the fixture, and its expected count. No test pins the word count of
  a real page, except through `currentCount`.
- The fixture holds `baselineCount`, `currentCount` and the rule text. The Red
  role writes the snippet and the fixture at its HEAD. Green may edit only the
  `currentCount` field, in the same commit as the last page change. The test
  asserts that `currentCount` equals the live count.
- The Red role derives the list from the generators and the page scripts and
  records it in the fixture.
- A data path that no longer exists counts as absent. It never fails the
  test.
- Counted prose excludes the non-prose elements of FR-3.
- FR-3 and FR-9 name the same set of excluded elements. No element falls
  between them.
- Every test that measures prose reads this rule. No test holds a second
  rule.

### FR-10 — Remove the Real work page (R1)

- Delete `docs/real-work.html` and its template
  `harness/model-guide/pages/real-work.html`.
- Reason: the page publishes real work outcomes. A real work run is not a
  benchmark track. The page shows neither the measurement nor the method that
  produces it.

### FR-11 — Remove the Review page (R2)

- Delete `docs/review.html` and its template
  `harness/model-guide/pages/review.html`.
- Reason: the page publishes a seeded-defect review. A seeded-defect review is
  not one of the benchmark tracks. The page shows neither the measurement nor
  the method that produces it.

### FR-12 — Remove the "Who this is for" card (R3)

- Remove the card and its list from `docs/index.html`.
- Remove the audiences block from `harness/export-site-data.py`.
- The fixture path list keeps the audiences path. A path that no longer
  exists counts as absent, not as a failure.
- Reason: the card lists audiences. It shows no result and no method.

### FR-13 — Remove the "Sources behind the harness" section (R4)

- Remove the section and its two subsections from `docs/methodology.html`.
- Reason: the section describes the harness's influences. It shows neither the
  measurement nor the method that produces it.

### FR-14 — Remove the "Limits" section (R5)

- Remove the section from `docs/methodology.html`.
- Reason: the section is a caveat list. It shows no result.

### FR-15 — Remove the two domain graphs on the model pages (R6)

- Remove the "Domain profile" radar canvas and the "Domain pass rates" bar
  canvas from the template in `harness/generate-model-pages.py`.
- Regenerate every model page.
- Reason: the "By domain" cards on the same page show the same rates with the
  numbers, the reason and the failed checks. The two graphs add no fact.

### FR-16 — Five-link nav and the pipelines that follow

- The nav on every published page carries five links: Overview, Methodology,
  Results, Models and Tracks.
- The model page template in `harness/generate-model-pages.py` carries the
  same five links.
- `harness/model-guide/update.sh`, `harness/model-guide/preview.sh` and
  `harness/cron-daily.sh` stop building, previewing and committing the two
  removed pages.
- Every test under `harness/` that names the two removed pages or the seven
  nav labels moves to the five-link contract.
- The model guide table on `docs/index.html` keeps its Evidence column. The
  column holds text and no link to either removed page.

### FR-17 — Keep list

- K1. The board frozen note on `docs/index.html` and `docs/results.html`, and
  the `site.js` exports it uses.
- K2. The domain heatmap, the domain trust matrix and the failure modes on
  `docs/results.html`.
- K3. The "For this kind of work, use this model" table on `docs/index.html`.
- K4. `docs/tracks.html`, which publishes the four track results.
- K5. The set of model pages. The trim adds and drops no model page.

## Non-Functional Requirements

- NFR-1: The track runs no model and spends no Go usage.
- NFR-2: The track changes no benchmark suite, no benchmark fixture and no
  runner hash. It changes no run and no score.
- NFR-3: Every published page keeps one nav, one hero header and one active
  nav link.
- NFR-4: The published pages stay static files under `docs/`. The site needs
  no build step.
- NFR-5: The deletion set stays reversible. Each deleted file returns from the
  base commit.

## Acceptance Criteria

- AC-1: The prose budget test passes. It counts the counted-text set of the
  pages and the prose values that the pages render from
  `docs/assets/data/benchmark.json` and `docs/assets/data/tracks.json`. It reads
  `baselineCount`, `currentCount`, the rule text and the data path list from the
  fixture. It asserts that `currentCount` equals the live count.
- AC-2: Every bullet note in the published pages and in the prose values
  has 4 to 10 words and holds the visible label of an element that the same
  page shows: a legend, a table, a graph, a card, a section, a tile or a table
  row. A kind word alone fails. A qualifier that no element of the page holds
  fails. `docs/methodology.html:55` holds "Grading table shows weights", and
  the page's only table is the probe map. That note fails. The test checks the
  `names` field of each fixture note entry against the note and the page.
  The label test reads each label in the element that owns it: the heading
  element, the caption element, the legend title, the card title, the tile title
  or the first cell of a table row. A shared note passes only on a page that the
  fixture records for it, under the recorded condition.
  Review A checks that the note is true of the element that its label names.
- AC-3: Every hero lede that holds text is one short line of 4 to 10 words.
  Every hero lede holds the visible label of an element that its page shows.
- AC-4: The nav on every published page carries the five labels in order, and
  every nav target resolves on disk.
- AC-5: `docs/real-work.html` and `docs/review.html` do not exist. Their page
  templates do not exist.
- AC-6: The "Who this is for" card and the audiences block do not exist.
- AC-7: The "Sources behind the harness" section, its two subsections and the
  "Limits" section do not exist.
- AC-8: No model page holds the radar canvas `radar` or the bar canvas
  `bars`. The "By domain" cards stay.
- AC-9: The keep list K1 to K5 holds.
- AC-10: The board frozen note text is unchanged.
- AC-11: The three owned test files, `PROJECT_LINT` and `PROJECT_CHECKS` of
  the test strategy pass.

## Deletion gate

Daniel owns deletion. The deletion set is the list R1 to R6 and nothing else.

- R1 (FR-10): the Real work page and its template.
- R2 (FR-11): the Review page and its template.
- R3 (FR-12): the "Who this is for" card and the audiences block.
- R4 (FR-13): the "Sources behind the harness" section with its two
  subsections.
- R5 (FR-14): the "Limits" section.
- R6 (FR-15): the two domain graphs on the model pages.
- R7 (removed, approved by the PM 2026-12-12 07:55): the kicker of
  `docs/index.html`. The Phase 2 trim deleted it.
  The line sits outside R1 to R6. It names no element of the page. It stays
  removed.
- R8 (removed, approved by the PM 2026-12-12 07:55): the site footer caveat of
  `docs/index.html`. The Phase 2 trim
  deleted it. The line sits outside R1 to R6. It is prose and no element of
  the page carries it. It stays removed.
- R9 kept, nothing deleted (PM 2026-12-12 07:55): delete or keep the eight
  hand-edited model pages of the Governed files. This track changes their
  prose and does not delete them.
- R10 (removed, approved by the PM 2026-12-12 07:55): the All models footer
  link of the model pages. The Phase 2 trim dropped it. It stays removed, and
  the 575-word budget stays.

PM 2026-12-12 07:55 closed the gate: R7, R8 and R10 stay removed; R9 kept;
the 575-word budget stays. History: R7 and R8 waited for Daniel under plan
task 3c.8.

## Out of Scope

- The benchmark suites, the benchmark fixture, the scoring and the runs.
- The plain values in the data files and the charts that show them.
- The model guide table content and the model pick rows.
- The domain trust matrix, the domain heatmap and the failure modes.
- The four track results on `docs/tracks.html`.
- A new model page and a removed model page.
- The model guide data files and their pipeline inputs. The track removes no
  data file.

## Amendment record

The Review A round 1 of Phase 3 failed on 2026-12-12. Its findings F1, F2 and
F9 changed this spec. The spec review of the amendments failed on the same day
at `cc954e7`, with F1 and F2 blocking and F3 to F10 nonblocking. Its findings
changed FR-1, FR-2, FR-4, FR-9, the Definitions and AC-1 to AC-3. Round 2
failed on the same day at `fdd4e8b`, with F11 blocking and F6 and F12 to F19
nonblocking. Its findings changed FR-2, FR-9, AC-2, the Definitions, A1 to A3
and this plan. Round 3 failed on the same day at `1d35a08`, with F20 to F22
blocking and F12, F13, F23 and F24 major and F25 a nit. Its findings changed
the Governed files, FR-1, FR-2, FR-4, FR-5, FR-8, FR-9, AC-1, AC-2, AC-11, the
Definitions, A4 and the plan. Round 4 failed on the same day at `a5976d0`, with
F21 and F22 blocking and F26 and F27 nits. Its findings changed the Governed
files, FR-2, FR-5, FR-8, FR-9, the Definitions, A4, the plan and the test
strategy. Round 5 failed on the same day at `025ba4e`, with F21 and F28
blocking. Its findings changed the Governed files, FR-2, FR-5, FR-8, the
Deletion gate, A5 and the plan. The orchestrator closed F21 and F28 in the
amendment commit of task 3b.1 and ran no sixth round. Plan task 3b.1 records
every round.

### A1 — FR-2 names the elements a page shows

- Change: FR-2 and AC-2 name one element that the same page shows. The list
  of kinds holds a legend, a table, a graph, a card, a section, a tile or a
  table row. A note names an element only when its text holds that element's
  visible label. The Definitions hold the same wording, the note markup and
  the visible label.
- Reason: F1 found notes that name a table or a legend their page does not
  show. The old list held only a legend, a table and a graph. The prose
  values `history.note` and `domains.*.why` render on pages that show no
  legend, no table and no graph. `docs/models/index.html` shows cards only.
  The old list gave those pages no target. The old list forced the fix round
  to delete published prose or to change script logic. FR-4 forbids the
  second one.
- Round 2 of the review settled the kind branch. A kind word alone no longer
  passes, and a qualifier that no element of the page holds no longer passes.
  The note "Grading table shows weights" at `docs/methodology.html:55` fails,
  because the page's only table is the probe map.
- The rule keeps its force. A note names an element label of its own page. A
  note that names no element label still fails.
- The Overview states the request of 2026-12-06: cut the prose and remove the
  extraneous elements. It holds no quote of the owner. FR-2 holds the working
  rule.

### A2 — FR-2 reads no keep-list note and no out-of-scope block

- Change: FR-2 names two exclusions. The board frozen note of K1 keeps its
  base text. The trust failure modes of `docs/results.html` keep their base
  text and their base markup. The note rule reads neither one. FR-4 gains one
  exception: the failure-mode block in the inline module of
  `docs/results.html` returns to its base markup (`ul` and `li`).
- The exclusion mechanism: the note rule reads only `p.section-lede`, `p.muted`
  and `li`. It skips the class `board-frozen`. It skips every child of
  `id="trust-failures"`, whether `li` or `p`.
- Reason: F2 found the failure-mode lines outside the note rule. The Phase 2
  trim moved them from list items to paragraphs. The Out of Scope list holds
  the failure modes. K2 keeps them. The lines hold data of the trust matrix
  and run from 20 to 143 words. They cannot become notes. The rule now says
  so in the spec, and the base markup returns.
- The base text of the failure modes and the base markup return. The
  restoration changes markup and no script logic, and FR-4 holds.

### A3 — The deleted lines of `docs/index.html` wait for Daniel

- Change: the deletion set holds R7 and R8 as pending items. The kicker and
  the site footer caveat of `docs/index.html` wait for Daniel.
- Reason: F9 found the Phase 2 trim deleted both lines. Neither line sat in R1
  to R6. The kicker names no element of the page. The footer caveat is prose
  and no element of the page carries it.
- A line that returns comes back as a note under FR-2, or it needs a spec
  change before it returns. The kicker of `docs/index.html` is R7 and the site
  footer caveat of `docs/index.html` is R8.
- The lines stay deleted until Daniel decides. Plan task 3c.8 holds both
  decisions.

### A4 — Rounds 3 and 4: generated data, the count rule, the gate scopes and the model pages

- Change: the Governed files hold `docs/assets/data/benchmark.json` and
  `docs/assets/data/tracks.json` as generated outputs of
  `harness/export-site-data.py`. FR-4, FR-5 and FR-8 hold the same rule: Green
  changes the notes in the generator, regenerates both files and the pages, and
  commits the data files with the generator change.
- Reason: F21 found the pages load the old notes from the committed data files.
  A generator edit alone cannot change the index lede, the history notes or the
  domain notes that the tests read.
- Change: the counted-text set, FR-1 and FR-9 count the prose values of both
  data files. The live rule is baseline 5756 at the base commit, pre-Green
  measurement 541 and budget 575. The old figures 5734, 536 and 573 count
  `benchmark.json` only and are history.
- Reason: F23 found `docs/tracks.html` renders `tracks.json` `history.note`,
  which `docs/assets/js/site.js` reads. The old path list omitted that note.
- Change: the visible label, FR-2, FR-9 and AC-2 read a label in the element
  that owns it. The fixture records every page and condition that renders a
  shared note.
- Reason: F13 found that a false note can supply visible text for its own
  invented label, and that the history and domain notes render on several
  pages.
- Change: both board frozen notes return to their base class
  `p.section-lede.board-frozen` from `p.board-frozen.muted` at HEAD. They stay
  outside the note rule.
- Reason: F12 found the plan restored only the failure-mode block. FR-2 and A2
  require the board note markup too.
- Change: Phase 3b holds 3b.1 to 3b.3 only. A new Phase 3c holds the review and
  acceptance tasks 3c.1 to 3c.11. The Green gate counts Phase 3b. Round 4 gives
  the four role gates of Phase 3c the closed Phase 3b heading.
- Reason: F22 found the Green gate counted the seven later review tasks as
  incomplete work after 3b.3 closed.
- Change: plan task 3b.2 is ordinary failing Red. Its cases fail at the Red HEAD
  on the known false notes. The cases that already pass stay green.
- Reason: F20 found the task declared a gap-closing round. The mid-red gate
  expects a failing exit and no `red_kind` field.
- Change: the phase acceptance and the final acceptance run the gate values of
  the test strategy: the three owned test files, `PROJECT_LINT` and
  `PROJECT_CHECKS`, one file at a time. They run no broad site suite and no
  aggregate logic suite.
- Reason: F24 found the broad suites hold failures that no task of this track
  owns. Two acceptance lists gave two results.
- Change: FR-1, FR-9 and the plan mark 541 as the pre-Green measurement. The
  live value lives only in the fixture `currentCount`.
- Reason: F25 found four places stated a current value that the fixture owns.
- Round 4 change: the Governed files list the 18 model pages that
  `harness/generate-model-pages.py` writes. FR-2, FR-5 and FR-8 name the
  template and its output pages. The template holds the hero lede and the
  history note of a history-only model page. Green changes that prose in the
  template and regenerates the pages. FR-4 holds: the change touches the prose
  strings and no script logic.
- Reason: F21 found the plan excluded the template and its pages. The hy3 page
  is history-only, and its lede and note come from the template, not from the
  JSON.
- Round 4 change: the Review A, Review B, Review C and phase acceptance role
  gates run with `--phase "Phase 3b: Close the Review A findings"`, the closed
  phase. The adversarial, UX browser and final acceptance gates follow their
  own task text. The Phase 3c tasks record the audits as evidence.
- Reason: F22 found the checker rejects any incomplete task in the selected
  phase, including the audit's own task. Phase 3c holds open tasks at each
  audit point, and Phase 3b is closed.
- Round 4 change: the counted-text set and FR-9 name the existing raw HTML
  tokenizer of the counter. The figures stay baseline 5756, pre-Green 541 and
  budget 575. An HTML parser gives a lower base and the same 541 at HEAD.
- Reason: F27 found the rule did not name the tokenizer. Entity tokens count as
  the base measurement does.

### A5 — Round 5: the note source, the hand-edited pages and the acceptance schedule

- Change: the Governed files hold the eight hand-edited model pages, and FR-2,
  FR-5 and FR-8 name them. No generator writes them. Green edits their two
  prose strings by hand under the rules of the template.
- Reason: F21 found that Green could reach only the 18 generated pages. Eight
  published pages hold the same two strings and stay published.
- Change: FR-2, FR-5 and FR-8 name
  `harness/model-guide/pages/guide-section.html` as the source of the index
  guide note. Green changes the note there and rebuilds the index section
  through the model-guide pipeline.
- Reason: F21 found that the published guide note has no visible owning label
  and that a page-only edit does not persist.
- Change: Phase 3c holds one phase-acceptance task for each delivery phase
  (Phase 1, Phase 2, Phase 3, Phase 3b and Phase 3d) and one closeout task.
  The final acceptance requires those results, and it runs before the closeout.
- Reason: F28 found that Final Acceptance was an open plan task when the role
  requires no open task, and that the plan scheduled one phase result where the
  role requires one per phase.
- Change: the Deletion gate holds R9, the owner decision to delete or keep the
  eight hand-edited model pages. No task waits on R9.
- Reason: F21 and the orchestrator decision of 2026-12-12 keep the eight pages
  outside the deletion set of this track.

### A6 — Final acceptance remediation, 2026-12-12

- Change: the Skills delta line of `docs/results.html` prints the improved
  count, the worse count, and the sign `+` before a positive mean or median
  again. The line returns to the behavior of the base commit. No other page
  behavior changes.
- Reason: final acceptance F1 found that the trim removed two published plain
  values and the positive-sign branch. FR-3 and FR-4 allow no behavior removal.
- Change: the adversarial test task is plan task 3d.3, in Phase 3d. The commit
  `21ee7f0` falls inside the Phase 3d range. The result pair
  `adversarial-f99d56d.{json,log}` comes from `21ee7f0`, the same commit that
  adds the test file. The commit `ee5172d` does not change the pair. Phase 3c
  ends at task 3c.11 (amendment A7 adds task 3c.12).
- Reason: F2 found the plan named the wrong commit for the result pair. F4
  found a delivery task in Phase 3c with no Phase 3c acceptance result.
- Change (replaced by amendment A7): Phase 3e held task 3e.1, the Phase 3c
  acceptance, task 3e.2, the final acceptance, and task 3e.3, the closeout. The final acceptance needs six
  passing phase results: Phase 1, Phase 2, Phase 3, Phase 3b, Phase 3c and
  Phase 3d. No Phase 3e result exists: the final acceptance and the closeout
  gate Phase 3e, as the `go_catalog` Phase 6 was gated.
- Reason: F4 found that Phase 3c held open tasks at every earlier acceptance
  point, and that the plan gave the review phase no result of its own.
- Change: the registry row of `measure/tracks.md` names the current state: the
  Phase 3c remediation after the final acceptance of 2026-12-12.
- Reason: F3 found the row still named the Phase 3b fix round.

### A7 — Amendment before the final audit round, 2026-12-12

- Change: the Phase 3c acceptance is plan task 3c.12 (was 3e.1), in Phase 3c.
  The role gate runs with `--phase "Phase 3c: Review and acceptance after the
  fix round"`. The orchestrator marks 3c.12 `[x]` after the role result and
  before the role gate, as `picker_counts` 3.6 did.
- Reason: the Phase 3e section held a delivery acceptance, and Phase 3e is not
  a phase of delivery.
- Change: `## Phase 3e` becomes `## Closeout: Final acceptance and archive`. The
  section is not a phase. The final acceptance is a workflow step (was 3e.2),
  not a plan task. The final-acceptance role writes
  `measure/runs/site_prose_20261206/final-acceptance-<short head>.json`, and the
  orchestrator runs the final-acceptance role gate with the project gate values
  of test-strategy.md. The closeout is task 3e.3, `[b]` deferred:closeout, as
  in `go_catalog` 6.2 and `picker_counts` 4.2.
- Reason: the final acceptance role requires no open plan task, and the
  closeout must wait for the final acceptance.
- Change: the result pair of the adversarial task comes from `21ee7f0`, not
  from `ee5172d` (the A6 text is corrected).
- Reason: the adversarial retry at `3cdcf6b` found that `ee5172d` does not
  change the pair.
- Change: the phase acceptances of tasks 3c.6, 3c.6a, 3c.6b, 3c.6c, 3c.6d and
  3c.12 are rerun at one head after the last strategy, spec, plan and
  tech-debt change. The new result of a phase supersedes the earlier one for
  that phase. The earlier artifacts stay as history. No task is added for the
  rerun.
- Reason: orchestrator ruling of 2026-12-12 (rerun of the acceptances).
