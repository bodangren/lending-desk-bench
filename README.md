# Lending Desk Bench

A hermetic Next.js implementation benchmark for OpenCode Go High Usage models. OpenCode 2 receives
an intentionally incomplete `fixture/` and must complete the Measure track. The hidden harness
grades the result through typecheck, build, API, browser, stream, and mutation-safety checks.
Three more tracks use the same app: bug fixing, test writing, and change requests.

The fixture is deliberately incomplete. `reference/` is the golden answer used only for
calibration; it is never mounted into a model container.

## Public results site (GitHub Pages)

Presentation pages live in [`docs/`](./docs/) (Overview, Methodology, Results, per-model pages).

```bash
# After new regrades / agent runs, refresh the published data + model pages:
python3 harness/export-site-data.py
python3 harness/generate-model-pages.py
```

GitHub Pages is served from the `docs/` folder on `main`.

The results page also publishes a Domain trust matrix. It gives each model one verdict for each
domain A–H, with the failed checks behind each risk verdict. The matrix reads stored records only
and does not send a model call. `safe` means no failure in the checks that ran, not proof that a
defect is absent.

## Layout

| Path | Purpose |
|---|---|
| `fixture/` | The complete model-visible repository and task contract. |
| `reference/` | Golden writable-file overlay for calibration only. |
| `reference-variant/` | A second correct implementation (different markup and structure). It must score 100; the tests track grades suites against it. |
| `reference-change/` | The reference with the change requests implemented; the change track's canary. |
| `harness/` | Hidden runner, tests, collector, scorer, and control manifest. |
| `harness/bugfix/` | Bug registry, task sets, variant generator for the bug-fix track. |
| `harness/tests-track/` | Mutant sets, variant generator, grader, and oracle suite for the test-writing track. |
| `harness/change/` | Change requests, sets, and variant generator for the change-request track. |
| `harness/go-pricing.json` | Pinned OpenCode Go prices and monthly Usage column. |
| `runs/<id>/` | One isolated candidate and its immutable grading artifacts. |
| `SCORING.md` | Scoring, validity, and calibration rules. |
| `PLAN.md` | OpenCode Go rewrite plan. |
| `measure/archive/bugfix_bench/` | Spec and plan for the bug-fix track. |
| `measure/archive/bench_v2/` | Validity fixes, fixture r2, weights, adherence, new checks. |
| `measure/tracks/tests_bench/`, `change_bench/` | Specs and plans for the two newest tracks. |

## Tracks

| `BENCH_TRACK` | Prefix | Task |
|---|---|---|
| `build` (default) | none | Complete the `/items` slice from stubs. |
| `bugfix` | `bf-` | Repair seeded, undisclosed defects in a working variant, without regressions. |
| `tests` | `tt-` | Write a test suite; graded by mutants killed and by tests that stay valid on a second correct implementation. |
| `change` | `ch-` | Add four requested behaviors (set `c1`) and keep every existing behavior. |

```bash
BENCH_TRACK=bugfix ./harness/run.sh opencode-go mimo-v2.5 a bf-a-mimo-v2-5-2026w40-r1
BENCH_TRACK=tests  ARMS="a b" ./harness/batch.sh
./harness/verify-bugs.ts --list      # registry; --id / --set calibrate admission
```

Scoring, trust, arms, and provenance machinery are shared; see `SCORING.md` and the
track specs under `measure/tracks/`.

## Scenario criteria (2026-12-03)

On 2026-12-03 the build track began to grade harder A-H scenario criteria. The admitted ids
are F.return-race, G.body-shape, and E.return-retry. They come from interleavings, state
sequences, and robustness variants. Their purpose is to separate models that the earlier
criteria scored alike. Every build-track score on the board uses the scenario criteria.

## Harness self-tests (read this before "fixing" scoring)

There are **two different test layers**. Mixing them up is the usual thrash loop.

| Layer | Command | What it is |
|---|---|---|
| Product suites | `cd harness && npm run test:unit` / Playwright e2e via `grade.sh` | Grade a **candidate** against the Lending Desk spec |
| Meta suites | `cd harness && npm run test:meta:logic` then `test:meta` | Prove the **harness itself** (provenance, attestation, contracts, isolation) |

**Do not treat a meta timeout as a broken scorer.** Meta tests used to spawn `tsx score.ts` per case (~10s cold start + full suite hash). Under parallel Vitest workers that exceeded default 5s timeouts and produced cascading "failed evaluations." Prefer in-process `buildScoreRecord` / `assessScoreFreshness` in meta tests. Run meta with `BENCH_META=1` (serialized, 180s budgets):

```bash
cd harness
npm run test:meta:score   # scoring / provenance only
npm run test:meta:logic   # skip Podman isolation
npm run test:meta         # full meta, including runtime isolation
```

Any edit under `harness/` that is hashed by `provenance.ts` changes `runner_sha256` / `suite_sha256` and **invalidates old `runs/*/artifacts/score.json`**. That is intended. Re-grade candidates; do not invent workarounds that weaken provenance.

## Regrade and rescore existing runs (no API keys)

Historical `runs/*/artifacts/score.json` become **STALE-PROVENANCE** whenever the
harness or suite hash changes.

```bash
# Scoring-only change (weights, axes): rebuild score.json from the stored results.
WEEK=2026w39 ./harness/rescore-doctor.sh

# Test change: grade the agent's writable files again on the current tree (a graft).
./harness/regrade-run.sh a-mimo-v2-5-2026w38
WEEKS="2026w37 2026w38 2026w39" ./harness/regrade-all.sh
python3 harness/export-site-data.py && python3 harness/generate-model-pages.py
```

Use `WEEK=all` to rescore every run that has stored results, across all weeks:

```bash
WEEK=all ./harness/rescore-doctor.sh
```

## Incremental weekly batch

The weekly batch runs only the models that need a run. `plan-work.ts` reads the
`runs/` tree and the pricing table. It uses `score-freshness.ts` to decide which
runs are trusted. It puts each model, track, and arm in one of three classes:

- `new`: the model has no agent run for the track and arm.
- `failing`: the model has agent runs, but fewer trusted runs than the repeat count.
- `current`: the trusted runs reach the repeat count.

```bash
cd harness
npx tsx plan-work.ts --all                 # the full classification
npx tsx plan-work.ts --work-list build     # the new and failing rows of one track
```

`batch.sh` schedules only the work-list rows. Set `FORCE=1` to run the full matrix
again. `plan-work.ts` only reads `runs/`. It never changes a score or a provenance record.

A regrade keeps the run's identity, transcript, and executor evidence, records a `graft`
block in provenance, and takes contract violations from the run's original verdict. The
previous artifacts stay in `artifacts.prev-<stamp>/`. A regraded agent run stays rankable;
`regrade.sh` (overlay into a new run id) remains a diagnostic tool.

## Install once

Use the lockfiles exactly. Benchmark runs never install packages or fetch quality tooling.

```bash
cd fixture && npm ci
cd ../harness && npm ci
./node_modules/.bin/playwright install chromium --only-shell
cd ..
./harness/fetch-rg.sh
```

A benchmark run needs rootless Podman, OpenCode 2, an active host Console login, and ripgrep.
The runner passes a reduced Console credential into the isolated container. It does not mount
the host store, host home, harness, or reference.

## Run a model

```bash
./harness/run.sh opencode-go mimo-v2.5 a a-mimo-v2-5-2026w40-r1
./harness/run.sh opencode-go mimo-v2.5 b b-mimo-v2-5-2026w40-r1
```

Each run uses OpenCode 2 with the Console login stored by the host OpenCode.
Arm `a` is **No Skills**. Arm `b` is **Skills**. The build track repeats three times a
week per arm (`REPS_BUILD`, default 3); the other tracks run once (`REPS_BUGFIX`,
`REPS_TESTS`, `REPS_CHANGE`). `REPS` overrides every track.

```bash
ARMS="a b" ./harness/batch.sh
./harness/weekly.sh
```

Run IDs must match `[A-Za-z0-9][A-Za-z0-9_-]{0,79}`. A run ID is replaced only after that
validation succeeds. Host preflight records load and never blocks the replacement.

| Arm | Public name | Model-visible material |
|---|---|---|
| `a` | No Skills | The fixture and task prompt only; no skills, extensions, or context files. |
| `b` | Skills | The fixture `AGENTS.md` plus the five explicitly mounted skills named there. |

Both arms start from the same fixture and receive the same prompt. The only intentional
difference is the allowed instructional material.

Cost is percent of that model’s monthly Go Usage column. Each new run stores the public Go
catalog body at `runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json` and prices itself from
that snapshot. A price change needs no recost trigger. `./harness/recost.sh` refreshes the cost of
a run from its own snapshot and skips a legacy score with its stored cost. The frozen rates in
`harness/go-pricing.json` stay as legacy data and board policy. Do not re-run the agent.

### Provider credentials

Sign in with `opencode auth login` on the host before running a model. The harness exports the
active Console connection from the host OpenCode credential store. It does not use `.env.local`,
an API-key environment variable, or a provider credential allowlist. The old `.env.local` API-key
path and provider credential allowlist no longer exist. Renew an expired login on the host. The
default agent image is pinned and runs read-only with a writable candidate bind mount and
temporary `/tmp`.

## Isolation and candidate contract

The model container has a private filesystem view:

- candidate source is the only writable project mount;
- fixture dependencies are mounted read-only during the agent phase;
- the candidate gets a private physical dependency copy only after its protected files are
  verified;
- `reference/`, `harness/`, host home, extensions, and host loopback are absent;
- the candidate may modify only the track's writable files (the nine task files and the
  Measure closeout on the build, bugfix, and change tracks; new `tests/*.test.ts` files on
  the tests track). A symlink or special file invalidates the run. Any other violation (an
  added file, a protected edit, a changed export) is recorded, the writable files are
  grafted onto a fresh tree, and the violation costs the adherence axis.

The runner records protected-file checksums and hashes of the candidate, runner, and complete
suite. Schema-7 provenance also binds the run ID to the resolved immutable image, OpenCode binary
and version, exact Arm-B skill tree, inspectable runtime and CLI flags, the fixture revision, the
contract-violation record, and any graft. OpenCode 2 receives a reduced Console credential from
the host store. The model can read that credential during a run and send it over the network.
The host store remains outside the container. Scoring rechecks these values, so a stale record
cannot become a current score.

## Calibration and controls

A reference calibration uses the overlay path; it is not a model result:

```bash
AGENT_SKIP=1 OVERLAY=reference ./harness/run.sh local reference a reference-calibration
```

`AGENT_SKIP` copies only allowed candidate paths. It is intended for reference, mutation, and
regrade controls, never for model rankings; its provenance explicitly records that no agent was
invoked, so it remains diagnostic and nonrankable. The control manifest under `harness/tests/`
maps every reported criterion/probe to a deterministic reference mutation. Its executor retains
raw artifacts and verifies expected failures before a test is considered sensitive.

Run the harness-owned control verifier from the repository root:

```bash
# Inspect the declarative controls without modifying any source.
harness/node_modules/.bin/tsx harness/verify-controls.ts --list

# Run a small unit/API/browser/advisory representative set, or one named control.
harness/node_modules/.bin/tsx harness/verify-controls.ts --fast
harness/node_modules/.bin/tsx harness/verify-controls.ts --id sensitivity-G.get200

# Run every declared control only as an explicit calibration operation.
harness/node_modules/.bin/tsx harness/verify-controls.ts --all
```

Controls run regardless of host load. Preflight logs load, and `under_load` stays advisory
metadata on the record.

Every selection receives a fresh, valid run ID and an adjacent `runs/<id>-overlay` copy of the
reference. The executor mutates only that copy, invokes the normal `run.sh`/`grade.sh` path, and
retains the raw reports, runner log, and `control-verification.json` under `runs/<id>/artifacts/`.
It rejects missing declared raw failures, undeclared collateral, a disagreement between raw
reports and `results.json`, and any gate, collection, or provenance invalidation; `fixture/` and
`reference/` are never writable inputs.

## Trust and host readiness

Before agent execution, `harness/preflight.sh` measures host load: load units per
CPU, available memory, and used swap. It never refuses a run; it waits only while
`BENCH_WAIT_FOR_IDLE` allows. A busy host is recorded as advisory `under_load: true`
metadata. Every valid agent record is trusted and publishable; load never blocks a
run or demotes a score.

Every score record has explicit validity fields. A total is rankable only when all are true:

```text
valid, trusted, publishable, provenance_valid, suite_current
```

Missing reports, malformed JSON, missing/orphan/duplicate result IDs, stale hashes, and
candidate-contract violations produce an invalid record with `total: null`. A compile/build
gate failure is a valid, explicit `blocked_by_gate` zero rather than a misleading partial
score. See `SCORING.md` for the exact policy.

## Batch and reporting

```bash
ARMS="a b" ./harness/weekly.sh
./harness/summarize.sh
```

Each batch first runs the self-check (`BENCH_SELFCHECK`: `meta`, `logic`, `full`, or `skip`;
the cron uses `logic`) and then the track's canary: the calibration candidate must score a
valid 100, or the batch grades nothing (`BENCH_CANARY=0` skips it with a warning).

Batch resumes only current, trusted, publishable records. Stale or untrusted scores are
re-run (there is no "accept any existing score" override). Summary shows invalid,
gate-blocked, stale, and untrusted rows separately; only trusted rows enter a ranking.
The site shows each model's lower-median repeat, the worst repeat, and one paired Skills
delta per week.

Historical records from older runner or suite hashes remain on disk for audit but are excluded
from current comparisons.

## Daily model schedule

The systemd user timer runs on Wednesday and Sunday at 01:00 local time. The timer uses `OnCalendar=Wed,Sun 01:00:00` and `Persistent=false`. A missed run does not start at boot. The timer and service files are `harness/systemd/lending-desk-daily.timer` and `harness/systemd/lending-desk-daily.service`. The owner has not installed them. The schedule is not active.

The owner named three steps:

1. Refresh the model list.
2. Test one untested model when one exists.
3. Test the model with the stalest last test date when no untested model exists.

`harness/cron-daily.sh` runs the job. `harness/daily-pick.ts` selects the model. The job runs that model with `batch.sh --model` on the build, bugfix, tests, and change tracks. The job writes one day record under `reports/daily/`.

Before each track batch, the job reads the OpenCode Go weekly and monthly windows from the local OpenChamber quota endpoint. It checks `usage.windows.weekly.usedPercent` first, then `usage.windows.monthly.usedPercent` from the same response. A reading above 80 percent, a value below zero, or an unreadable window stops the remaining batches. The job does not use the paid Go credit balance. A stop still updates the day record and refreshes the site data.

After the job commits site data under `docs/`, it fetches `origin`. It pushes its own docs commit only when `origin/main` equals that commit's parent. Otherwise, it keeps the commit local and logs the skip reason. A selector exit other than 0 or 3 fails the job and starts no batch.

Each run day uses up to 12 agent runs. The average cost is 1.07 USD. The observed maximum is 3.24 USD. The weekly usage guard can stop a run before or between track batches. One batch can pass the 80 percent limit before the next reading. `harness/cron-weekly.sh` stays disabled. The systemd units are not installed.

When a day record lists an unpriced model, add its price to `harness/go-pricing.json`. Copy the price from `https://opencode.ai/docs/go/`. The model then becomes an untested candidate.

When an operator deletes a day record under `reports/daily/`, the next job run on that day selects a new model and tests it. The operator restores the deleted record before the next run day.

Other known limits:

- A run day is skipped with `DAILY SKIP lock held` when the daily or weekly lock is held.
- The job skips a push when `origin/main` has moved or the fetch fails.
- A host fault inside a track batch can stop that batch after the quota check.

## Model guide weekly update

The PM sends a new export when fresh model data arrives, and the export manifest is `MANIFEST-<date>.txt`. An operator runs `harness/model-guide/update.sh <path of MANIFEST-<date>.txt>` by hand when the export arrives. The daily job refreshes the guide from the current outcomes. An operator can run `INGEST_ENABLED=1 harness/model-guide/ingest.sh` by hand.

The daily job runs the real-world ingest with each daily publish. The ingest reads the outcomes database read-only. It writes the dated files and manifest into the private model-guide input outside the repository. The private input holds the outcomes, reliability and routes files. It then rebuilds the guide with `update.sh --docs --no-commit`, so the daily publish owns the commit. `INGEST_ENABLED=1 harness/model-guide/ingest.sh --dry-run` writes to a temporary folder and makes no repo change.

A plain run is the preview-only branch. It writes `docs/assets/data/real-work.json` and `docs/assets/data/model-guide.json` into `.tmp/model-guide-preview` only. It writes no file under `docs/` and makes no commit.

The docs branch needs the stable approval record `harness/model-guide/publish-approval.md`. The operator runs `harness/model-guide/update.sh --docs <path of MANIFEST-<date>.txt>`. Without the record, this command refuses with `update: no approval record` and exit 2. With the record, it writes `docs/assets/data/real-work.json` and `docs/assets/data/model-guide.json`, then rebuilds `docs/index.html` and `docs/real-work.html` through `preview.sh` and `guide.ts`. `docs/review.html` joins them only when the score file changed. The commit holds the two data files plus the rebuilt pages by explicit path. The script never pushes.

A weekly refresh runs under Daniel's standing site-push word (2026-11-06), with no new approval each week, when all three hold: (1) the leak check passes, (2) only data and generated pages change, with the same page set and layout as the approved preview, (3) the run log names the files pushed. A new page, a layout change, or new public text needs one PM page look (page-check) before the push.
