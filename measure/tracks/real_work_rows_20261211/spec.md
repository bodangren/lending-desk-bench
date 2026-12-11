# Specification — real_work_rows_20261211

Real-work evidence rows: one route at one effort, true counts. Plan:
`plan.md`. Test strategy: `test-strategy.md`.

PM decision 2026-12-11 14:52: light lane. The fix ships first. No review round
runs before the ship. Review A runs after the ship. The track has no final
acceptance.

## Definitions

- **Route.** A route as written, with its note removed and with `[1m]`
  removed. The variant stays.
- **Effort.** The variant of the route. `#high` gives `high`. No variant gives
  `default`. A variant outside the effort value set gives `unrecorded`, with
  the reason `route variant outside effort value set`.
- **Role type.** `build` for the roles `green` and `coder`. `tests` for `red`.
  `record` for `record` and `small`. `acceptance` for `acceptance`,
  `phase-acceptance`, and `final-acceptance`.
- **Task.** One unit of work that a route did. The count comes from
  `outcomes_tasks.summarize`.
- **Run.** One execution of a route. The count comes from
  `outcomes_db.summarize`.
- **Known.** The number of tasks that have a gate verdict (PASS or FAIL) or
  that are accepted.
- **Counted.** A row that passes every count rule of the exporter.

## Problem (facts, verified)

`docs/assets/data/evidence.json` holds three broken rows. They are rows 58
(sonnet), 59 (gpt-6-luna), and 62 (deepseek-flash). Each row has the
`role_type` `build` and the `area` `real_work`. Each row carries
`counted: false` with the reason `routes of mixed effort`. Each row has the
effort `unrecorded`. Each row lists two routes of different efforts.

The counters of these rows break the rule `accepted <= known <= tasks`:

| Row | Model | Routes | tasks | known | accepted |
|---|---|---|---|---|---|
| 58 | sonnet | `claude-agent/sonnet#high`, `claude-agent/sonnet#xhigh` | 74 | 146 | 17 |
| 59 | gpt-6-luna | `openai/gpt-6-luna#high`, `openai/gpt-6-luna#medium` | 32 | 87 | 13 |
| 62 | deepseek-flash | `deepseek/deepseek-flash#high`, `deepseek/deepseek-flash#low` | 31 | 95 | 9 |

Two causes sit behind these rows.

1. `harness/model-guide/real-work.ts` merges the producer rows of a model
   across all routes (all efforts) and across all producer roles (`coder`,
   `green`, `red`, `record`, `small`, `strategy`) into one entry. The key of
   that entry is the model without `#<variant>`.
   `harness/export-evidence.py` (`real_work_rows`, `real_work_effort`) then maps
   that merged entry to one row and marks it mixed.
2. The exporter takes `known = pass + fail`. The `pass` and `fail` of the
   source rows (`harness/model-guide/ingest.py` output `ra-outcomes-<date>.json`,
   from `outcomes_db.summarize`) count gate runs. The `tasks` and `accepted`
   count tasks (`outcomes_tasks.summarize`). The units differ, so `known` can
   exceed `tasks`.

Example. The `green` role on `deepseek/deepseek-flash#high` has 129 runs, 51
pass, 3 fail, 15 tasks, and 1 accepted.

The spec of `bench_evidence` (`measure/archive/bench_evidence_20261207/spec.md`,
near line 553) says that `known` counts tasks with a gate verdict.

## Requirements

### FR-1 — Row identity

A real-work row is one route at one effort and one role type.

The effort is the variant of the route. `#high` gives `high`. No variant gives
`default`. A variant outside the effort value set gives `unrecorded`, with the
reason `route variant outside effort value set`, as today.

A row never merges two efforts. No row of the new path carries the reason
`routes of mixed effort`.

### FR-2 — Source table

`harness/model-guide/real-work.ts` keeps its existing output unchanged. The
tables `producer`, `checker`, `top`, and `by_role` stay as they are. Page B
and `guide.ts` read them.

The module adds two new top-level tables: `producer_routes` and
`checker_routes`.

Each row of the new tables is one (route, role type) pair. The route is the
route as written, with its note removed and with `[1m]` removed. The variant
stays in the route.

The fields of a row are:

| Field | Value |
|---|---|
| `route` | the route as written, without its note and without `[1m]` |
| `model` | the model key without the variant |
| `variant` | the variant, or null |
| `role_type` | `build`, `tests`, `record`, or `acceptance` |
| `roles` | the source roles that fed the row |
| `tasks` | the sum over the source rows |
| `accepted` | the sum over the source rows |
| `known` | the sum over the source rows |
| `runs` | the sum over the source rows |
| `pass` | the sum over the source rows |
| `fail` | the sum over the source rows |
| `error` | the sum over the source rows |
| `no_result` | the sum over the source rows |
| `first_round` | `{value, n}` |
| `mean_rework` | the mean over the source rows |
| `escapes` | the sum over the source rows |

The sums run over the source rows of the same route and the same role type.

The checker table uses gate rows. It takes `runs`, `pass`, `fail`, `error`,
`escapes`, and `pass_rate` the same way.

A route with the same model and a different variant is a different row.

### FR-3 — Known tasks

`harness/model-guide/ingest.py` adds the field `known` to each producer row
of `ra-outcomes`.

The value of `known` is the number of tasks that have a gate verdict (PASS or
FAIL) or that are accepted. The grouping is the same as
`outcomes_tasks.downstream`: first route and role. The count comes from the
`tasks` list that `assemble()` already builds.

By construction `accepted <= known <= tasks`.

The schema check `allowed_fields()` accepts the new key `known`.

A producer row of an older `ra-outcomes` file without `known` gives `known`
null in the new table.

### FR-4 — Exporter

`harness/export-evidence.py` uses the new tables `producer_routes` and
`checker_routes` when the real-work document holds them.

Each table row gives one evidence row. The model identity comes from the
route. The effort comes from the variant. The route list is `[route]`. The
counts are `tasks`, `known`, `accepted`, `runs`, `error`, `escapes`, and
`first_round_accepted`, as today. The value of `known` comes from the source
field. It does not come from `pass + fail`.

The counted rules stay. A build row is counted only when
`tasks >= MIN_COUNT` (5), no count is missing, and
`accepted <= known <= tasks`. A checker route row keeps its rate rule. A row
that fails a rule keeps its reason. The reasons are for example
`tasks 3 below MIN_COUNT 5`, `accepted, known and tasks out of order`, and
`missing known`.

Amendment 2026-12-11 (Review A F1): a null first-round rate does not make a
producer route row not counted; `first_round_accepted` is null then. The
picker judges the floor.

A row whose numbers sit below a floor stays a published row with true counts.
The picker judges the floor.

When the real-work document holds no `producer_routes` table, the exporter
keeps today's behavior. That covers an old file and an old fixture. The old
fixtures still pass.

### FR-5 — Test on the three cases

The first case uses a fixture with the three real source shapes. The shapes
are sonnet with the routes `#high` and `#xhigh`, gpt-6-luna with `#high` and
`#medium`, and deepseek-flash with `#high` and `#low`. Each shape holds the
`tasks`, `accepted`, `known`, `pass`, and `fail` values of the real-work
source above. The values split across the two efforts so that each row holds
`accepted <= known <= tasks`.

The result holds one build row per route. The effort is in
`{high, xhigh, medium, low}`. No row has the effort `unrecorded`. No row has
the reason `routes of mixed effort`. Every row holds
`accepted <= known <= tasks`.

The second case uses a fixture whose source holds `known > tasks` for one
row. That source is bad. The result gives `counted` false with the reason
`accepted, known and tasks out of order`.

The third case checks the ingest. The ingest computes `known` from a task list
with one accepted task, one task with a FAIL verdict, and one task with no
verdict. The result holds `tasks` 3, `known` 2, and `accepted` 1.

### FR-6 — Publication

After the fix, the daily job publishes `docs/assets/data/evidence.json` with
the fixed rows. The orchestrator launches one run of the job.

The job passes the `--job-output` list as before. No behavior of FR-26
changes.

## Non-functional requirements

- The code stays Python 3 and TypeScript. No new dependency.
- No test reads the network.
- The tests use fixtures only.
- The output of page B does not change. The existing model-guide tests stay
  green.
- An existing test that asserts the reason `routes of mixed effort` stays
  valid for an input without `producer_routes`. That is the legacy path. No
  such test needs an edit. If one must change, the plan names it.

## Acceptance criteria

- **AC-1:** For the three cases, the published rows split by effort and hold
  true counts.
- **AC-2:** No published `real_work` row holds the reason
  `routes of mixed effort` after the daily job runs on the live source.
- **AC-3:** `cost-order show green` in `/home/daniebo/Desktop/advantage-pr`
  names a qualified route or a true numeric cause for each build route. The
  orchestrator sends that output to the PM.
- **AC-4:** The logic gates stay green. G-META-1 and G-META-2 pass with
  `new_red` 0.
- **AC-5:** A producer route row with `tasks >= 5` and a null first-round rate
  is counted with `first_round_accepted` null (`deepseek-flash#high`: tasks 23,
  known 4, accepted 1; `minimax-m3.1-flash`: 28, 8, 4;
  `tinsel-alpha-free`: 45, 2, 2).

## Out of scope

- The `producer`, `checker`, `top`, and `by_role` tables of
  `harness/model-guide/real-work.ts`.
- The page B output and the pages under `docs/`.
- The price and the cost tables of `harness/go-pricing.json`.
- The board rows and the pick logic of `harness/daily-pick.ts`.
- The `runs/` tree and the stored scores.
