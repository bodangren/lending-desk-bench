# Test strategy — go_catalog_20261203

This strategy covers the whole track and details Phase 1. Spec: `spec.md`.
Plan: `plan.md`. The track moves run prices to the public Go endpoint. Each new
run stores one raw snapshot. Run eligibility needs the priced public catalog and
the served list. Stored run economics stay byte-identical. No model runs. No Go
spend.

## 1. Test levels

| Level | What it proves | Tools |
|---|---|---|
| L1 unit | Pure functions: parse, fetch, eligibility, recost, snapshot read and write | vitest, fake `fetch` |
| L2 process | `go-catalog.ts preflight`, `go-catalog.ts public-list`, `daily-pick.ts` | spawned `tsx`, fetch preload stub |
| L3 shell seam | `run.sh`, `grade.sh`, `regrade-run.sh`, `rescore-doctor.sh`, `recost.sh`, `batch.sh --dry-run`, `cron-daily.sh` | temp repos, stub tools, fake Podman |
| L4 stored data | Before and after manifests, TRUSTED list, ranked totals | shell and Python, evidence files |

Artifact tests read source text. Live behavior tests run the code. An artifact
test carries the title prefix `ARTIFACT:`. An artifact test never replaces a
behavior test for the same rule. The `runner_sha256` list entry (Phase 1) is an
artifact test. Phase 4 allows an artifact test only when no behavior seam
exists. Red records the reason in its evidence.

Static guard commands (section 3) are shell checks that the orchestrator runs.
They are not test files.

## 2. Risk register

| Id | Risk | Effect | Defense |
|---|---|---|---|
| R1 | Wrong price mapping | Every new run gets a wrong cost | Literal oracle values; frozen-table cross-check; mutants in section 7 |
| R2 | TTL picked by string order | Long cache tier replaces the short tier | Scrambled TTL keys; `2h` against `90m` |
| R3 | One bad model rejects the catalog, or a bad envelope passes | Valid models blocked, or garbage accepted | Isolation case; envelope cases |
| R4 | Public GET sends the Console token, or the credentialed fetch changes decoding | Credential leak; broken daily job | Header assertion; `text()` and `json()` sentinels |
| R5 | Body re-serialized before hashing | Hash differs from raw bytes | Odd-whitespace body; one hash across snapshot, score, recost |
| R6 | Snapshot lost on run-directory reset, or model starts without preflight | No price proof; spend on an ineligible model | Real `run.sh` with fake Podman recorder |
| R7 | Preflight breaks every `run.sh`-driving meta test | Gates fail, or tests read the network | Hermetic seam; `NET_GUARD` run |
| R8 | Regrade loses `score.json` or snapshots, or restores on the wrong exit | Stored run loses its record | `regrade-run.sh` fixture |
| R9 | `grade.sh` truncates the prior score before `score.ts` reads it | Legacy `go` block lost | Prior bytes intact after a `score.ts` failure |
| R10 | Legacy `go` block recomputed from the frozen table | Published economics drift | Byte-identical `go` object; Phase 5 manifest |
| R11 | Unmapped inputs fail | Canary, reference, oracle, Ark, and meta fixtures break | No-snapshot, no-score cases exit zero |
| R12 | Rule boundary wrong | Exit 5 where exit 4 applies, or the reverse | The `model_ref` prefix cases of section 10.4 |
| R13 | `--catalog` removal breaks the daily job and the schedule tests | Daily job fails each day; tests sit outside both gates | `SCHEDULE_SET` at Phase 4 |
| R14 | Runner hash changes | Stored runs read stale | Phase 5 regrade and TRUSTED check |
| R15 | Ranked totals drift | Published board changes | Baseline commit; empty ranked diff |
| R16 | Inherited environment changes a verdict (A11) | False pass or false fail | Scrubbed spawn env; `BENCH_TRACK=change` gate |
| R17 | Daily timer fires during the regrade | Concurrent writes to `runs/` | Stop timer; service inactive check |
| R18 | A legacy Pi record changes outside Git (A13) | History loses byte identity | `PI_SHA` before and after |

## 3. Commands

Run every command through `heavy-run.sh`. Set `TMPDIR=/tmp/pg-green` and
`set -o pipefail`. Prefix `HEAVY=/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`.

- `ONE <file...>` (inner loop, one or more files):

  ```bash
  $HEAVY -c 'set -o pipefail; export TMPDIR=/tmp/pg-green; mkdir -p "$TMPDIR"; cd /home/daniebo/Desktop/lending-desk-bench/harness && BENCH_META=1 npx vitest run <files> --maxWorkers=1'
  ```

- `CHANGED` (inner loop): `BENCH_META=1 npx vitest run --changed <phase_base_sha> --maxWorkers=1`.
  Blind spot: `--changed` follows imports only. A change to a shell script or
  Python file selects no test. Phase 4 uses explicit file lists (section 10.5).
- `GATE_LOGIC`: `npm run test:meta:logic`.
- `GATE_CHANGE`: `BENCH_TRACK=change npm run test:meta:logic`.
- `SCHEDULE_SET`: `BENCH_META=1 npx vitest run schedule-tests --maxWorkers=1`.
  The orchestrator runs it at the phase base, before Red 4.1, and saves
  `measure/runs/go_catalog_20261203/schedule-base.log`. A later run passes when
  its set of failing test titles is a subset of the base set. Compare titles.
  Never compare counts.
- `NET_GUARD <files>`: `ONE` with `NODE_OPTIONS="--import <abs>/harness/tests/meta/fixtures/go-catalog/deny-fetch.mjs"`.
  The preload makes every `fetch` to a non-loopback host throw
  `network access in test`. Loopback and `file:` URLs pass.
- `FROZEN_PRICING`: `git diff --quiet <phase_base_sha> -- harness/go-pricing.json`.
  It exits 0 in every phase.
- `PKG_SAME`: `git diff --quiet <phase_base_sha> -- harness/package.json`. The
  frozen exclude list of `test:meta:logic` does not grow (A7).
- `ONE_FETCHER` (static guard, from the repository root):

  ```bash
  rg -n -g '*.ts' '\bfetch\(|fetchImpl\(' harness --glob '!node_modules' --glob '!**/tests/**' --glob '!**/schedule-tests/**' --glob '!**/tests-track/**'
  ```

  Every hit sits in `harness/go-cost.ts`. No hit sits in `harness/go-catalog.ts`.
  The track adds one fetch implementation (FR-1).
- `NO_BATCH_FETCH` (Phase 4): `rg -n 'public-list|go-cost.ts.*--catalog|go-catalog.ts.*preflight' harness/batch.sh`
  prints nothing. `batch.sh` adds no fetch of its own (FR-5).
- `NO_OLD_CATALOG_FLAG` (Phase 4): `rg -n -- '--catalog' harness/daily-pick.ts`
  prints nothing, and `rg -n 'go-cost.ts.*--catalog' harness/cron-daily.sh`
  prints nothing. The credentialed inventory path of `weekly.sh` stays.
- `MARKER_RETIRED` (Phase 4): `rg -n 'go-pricing\.sha' harness/weekly.sh harness/cron-daily.sh harness/cron-weekly.sh README.md`
  prints nothing, and `test ! -e reports/go-pricing.sha` exits 0 (FR-3).
- `GATE_PARSE <log>`: reads the labeled vitest summary lines. It passes when
  `Test Files` and `Tests` each match `^\s*(Test Files|Tests)\s+([0-9]+) passed \(([0-9]+)\)\s*$`
  with equal integers, and the log holds no line that matches `^\s*FAIL`. A
  digit grep is not a pass (A3).

## 4. Phase base

Phase 1 base:

1. The strategy role commits `test-strategy.md` on `main` and pushes.
2. The orchestrator makes no other commit before step 3. A log-only commit of
   the strategy role is allowed.
3. The orchestrator runs `git rev-parse HEAD`. This value is `phase_base_sha`.
4. The orchestrator records it in the role contract. It never changes it.

`phase_base_sha` must hold the committed strategy. The command below prints
`PHASE_BASE=ok`:

```bash
git merge-base --is-ancestor "$(git log -1 --format=%H -- measure/tracks/go_catalog_20261203/test-strategy.md)" "$PHASE_BASE" && git diff --quiet "$PHASE_BASE" -- measure/tracks/go_catalog_20261203/test-strategy.md && echo PHASE_BASE=ok
```

The SHA of the spec and plan commits predates this strategy. It is not a phase
base. For Phases 2 to 6, the orchestrator captures `phase_base_sha` after the
closeout commit of the previous phase and before the next Red role starts.
This file embeds no SHA.

## 5. Fixtures and hermeticity

- Main fixture: `harness/tests/meta/fixtures/go-catalog/endpoint-2026-12-04.json`.
  Red authors it as a trimmed copy of the public body of 2026-12-04. One
  unauthenticated read at authoring time is allowed. Tests never read the
  network.
- Tests read the fixture with `readFileSync(path, "utf8")`. They never
  re-serialize it. Invalid bodies come from `structuredClone` of the parsed
  fixture, one edit, and `JSON.stringify`.
- The fixture keeps full rows. It holds these shapes: scalar cache write;
  object cache write with TTL keys; a paired `context.gt` override with cache
  read; `cost.multipliers`; `cost.audio`; a free chat model with null monthly
  Usage; a chat model with numeric monthly Usage; decision rows with an
  input-only override; embedding rows. Suggested rows: `gpt-5.6-luna`,
  `gpt-6-luna`, `qwen4-max`, `deepseek-v4.1-flash`, `grok-4.7`,
  `gemini-4-argon`, `iceman-contributor-free`, `gpt-6-luna-decision`.
- A fixture precondition case asserts each shape exists by id. A shape that
  disappears from the fixture fails the case (A4).
- Run-driving fixtures add `run-catalog.json` (a minimal valid body) and a
  served-file fixture. They list every `opencode-go` model id that a
  `run.sh`-driving test passes, including `beam-free`.
- Fetch stub for spawned processes: `fetch-stub.mjs`, loaded through
  `NODE_OPTIONS=--import`. It reads `GO_TEST_FETCH_MODE` (`ok`, `status:<n>`,
  `network`) and `GO_TEST_FETCH_BODY`. It appends one line per call to
  `GO_TEST_FETCH_LOG`: the URL and whether an `authorization` header exists. A
  URL other than the catalog URL throws. The test helper scrubs `GO_TEST_*`,
  `NODE_OPTIONS`, `BENCH_TRACK`, and `BENCH_PRICING_PATH` from inherited
  environments (A11).
- CLI failure cases use HTTP 404, not a network error. A network error waits
  the default delays and slows the suite. Retry timing runs in L1 with
  delays `[0, 0]`.
- Every temp tree sits under `TMPDIR`. No test writes under the real `runs/`
  or `reports/`. Each test removes its tree in `finally`. The `Date`-only fake
  timer (`toFake: ["Date"]`) fixes timestamps.
- Shared run-driving helpers get one function, `goPreflightEnv()`, in
  `tests/meta/go-catalog-fixtures.ts`. Every `run.sh` driver spreads it into
  its environment. The same Red commit set adds it. The old `run.sh` ignores
  the new variables, so the drivers stay green before Green.

## 6. Pinned readings

Each reading fills a gap in the spec text. Red follows these readings.

1. Parse and CLI logs go to `console.error` (stderr). Stdout carries machine
   output. Shell log lines (`go-catalog: skipping non-runnable ...`) are found
   in the combined stdout and stderr.
2. `parsePublicCatalog` does not pin the result for an empty `data` array.
   Phase 4 pins the outcome: preflight and `public-list` fail on an empty list.
3. `loadRunSnapshot(runDir)` returns `null` for no snapshot. It throws
   `GoSnapshotError` for invalid or multiple snapshots. A valid result is a
   `RecostInput` with `source: "snapshot"`.
4. `deepseek_rate` of a snapshot `GoRunPricing` comes from the frozen table.
   It is the only frozen value that a snapshot recost reads.
5. `score.ts` fails with a non-zero exit and prints the error code token to
   stderr. `grade.sh` maps the tokens to exits 4 and 5. A `valid: false` record
   still replaces `score.json` and gives exit 1 (`grade-exit.test.ts` pins it).
   "Validation" means a parseable JSON object.
6. A free model has explicit numeric zero input and output prices, with zero
   or absent cache prices and zero tiers.
7. The manifest script prints one line per input path: the path, one space, and
   the SHA256. A missing `go` key prints `MISSING_GO`. Invalid JSON prints
   `INVALID_JSON`. The exit is 0. The line count equals the input count.

## 7. Phase 1: Normalize the public catalog

Risk: **medium**. The parser feeds every later price. Task 1.2 adds a module to
`runner_sha256`, so stored runs read stale until the Phase 5 regrade.

| Review | Applies | Reason |
|---|---|---|
| Security | yes, narrow | The public GET sends no credential. No log line holds a token. |
| UX/API | yes | Exported names, signatures, and result shapes are the contract. |
| Adversarial | yes | Malformed bodies, repeated ids, hostile prices and TTLs. |
| Browser | no | No page changes. |

Red command: `ONE tests/meta/go-catalog.test.ts`. Red evidence lists the
titles that pass (`GUARD`) and the titles that fail (`RED`). Each `RED` title
fails because of a missing module or a missing function. Cases that need the
new module use dynamic `import()`, so `GUARD` cases still run.

Oracle: literal expected values that the test author computes from the fixture
numbers. The test never derives an expected value by calling the code under
test. One independent cross-check exists: `rates.cacheWrite` of `gpt-5.6-luna`,
`gpt-6-luna`, and `qwen4-max` equals the same field in the frozen
`harness/go-pricing.json`.

| Case | Expected | Fails when |
|---|---|---|
| Valid fixture | `models` holds chat ids only. `rejected` is `[]`. | Decision or embedding rows are priced, or listed as rejected |
| Key sets | `toStrictEqual` on `GoRunModel` and tier objects. `tiers` is `[]` when no override exists. | An extra key, a missing key, or a wrong default |
| Rate mapping | `rates.input`, `output`, `cacheRead` equal the JSON numbers exactly (for example `0.003`). | A unit scale step adds float error |
| Absent cache prices | Missing cache read or write maps to `0`. | A missing value gives `NaN`, `undefined`, or a rejection |
| Zero prices | A free model is a valid priced chat model with all-zero rates. | Price `0` is read as missing |
| Monthly Usage | A number maps to `monthly_usage_usd`. `null` stays `null`. | `null` becomes `0` |
| TTL order | Keys `{"12h","1h","30m","5m"}` in scrambled order give the `5m` price. `{"2h","90m"}` give the `90m` price. | String sort, first key, or number-only compare |
| Bad TTL | `5d`, `5s`, `5M`, `0m`, `-5m`, `1.5h`, `5`, `""`, and `60m` with `1h` each reject only that model. | Whole-catalog rejection, or acceptance |
| Overrides paired | Input and output overrides pair by threshold, not by index. Output order reversed still pairs. Thresholds sort numerically (`200000`, `272000`, `1000000`). | Index pairing; string sort |
| Override tier fields | A tier holds `inputTokensAbove` and its own input, cache, and output rates. A missing override cache price is `0`. | Base rates leak into a tier |
| Bad overrides | A string threshold, `1e999`, an unpaired side, differing thresholds, and `context.lt` each reject only that model. | Acceptance, or whole-catalog rejection |
| Price faults | Missing input, missing output, `-1`, `1e999`, `"abc"`, and `null` reject only that model. | Acceptance |
| Isolation | After one bad edit, every other model deep-equals the baseline parse. | The first fault stops the parse |
| Log lines | `console.error` receives exactly one `go-catalog: rejecting model=<id> reason=<reason>` per rejected model. JSON-quote ids outside `[A-Za-z0-9._-]`. The reason is non-empty. `id=<unknown>` appears for a row with no string id or a non-object row. | A substring filter hides a wrong line (A7); lines repeat; lines are missing |
| `rejected` list | Entries are `{ id, reason }` and match the log ids. | The list and the log disagree |
| Whole-catalog errors | `parsePublicCatalog` throws for non-JSON, a non-object, `object` other than `"list"`, a non-array `data`, and a repeated id (also across types). | A repeated id resolves to first or last |
| Unknown fields | A row with an unknown field still normalizes. | A strict schema rejects it |
| Multipliers | `deepseek-v4.1-flash` rates equal the base numbers. One `go-catalog: ignoring cost.multipliers for model=<id>` line appears. Other models log no such line. | The factor is applied; the line repeats or is missing |
| `cost.audio` | `gemini-4-argon` rates equal the text rates. No rejection. | Audio prices enter `rates` |
| Decision overrides | An input-only override on a decision row causes no rejection and no pricing. | Rejection of a decision row |
| `fetchPublicCatalog` | One GET to `GO_CATALOG_URL`. The init holds no `authorization` header under any case and no `cookie`. The fake response has `text()` only; `json()` throws. | The header exists; `json()` is called |
| Raw bytes | `rawBody` equals the fake `text()` result byte for byte. The test body has extra spaces, a trailing newline, and non-ASCII text. | The body is parsed and serialized again |
| `fetchedAt` | With a `Date`-only fake timer at `2026-12-04T10:00:00.000Z`, the value matches `/Z$/` and `Date.parse` equals the fixed time. | Local time, or a missing `Z` |
| Retry parity | Network error retries. HTTP 429 and 503 retry. HTTP 401 and 404 throw at once with one call. Persistent 503 makes `delays.length + 1` calls and throws `/Go catalog HTTP 503/`. Attempt lines equal the credentialed path text. | Retry rule differs between the two functions |
| `fetchCatalogIds` guard | The header is `Bearer <token>`. `response.json()` is read. `text()` throws if called. No log line holds the token. | The shared helper changes auth or decoding |
| `ARTIFACT:` runner list | The `runner_sha256` block of `provenance.ts` holds `harness/go-catalog.ts`. | The entry is missing |

Green gate (inner loop):
`ONE tests/meta/go-catalog.test.ts tests/meta/go-cost.test.ts tests/meta/provenance-validation.test.ts schedule-tests/catalog-fetch-retry.test.ts`.
The scope guard: files changed since `phase_base_sha` outside `measure/` are
`harness/go-catalog.ts`, `harness/go-cost.ts`, `harness/provenance.ts`, the new
test, and the fixture. `FROZEN_PRICING` and `PKG_SAME` exit 0.

Closeout gate: `GATE_LOGIC` and `GATE_CHANGE`, both `GATE_PARSE` pass, the
scope guard, `FROZEN_PRICING`, `PKG_SAME`, `ONE_FETCHER`.

Regression set that stays green: `tests/meta/go-cost.test.ts` (reads frozen
rates, tiers, monthly Usage, and `patchScoreGo`),
`schedule-tests/catalog-fetch-retry.test.ts` (the credentialed path),
`tests/meta/provenance-validation.test.ts`.

Anti-patterns: A3 (no digit grep; labeled summary parse); A4 (fixture shape
guard; every reject row asserts the model is absent from `models` and present
in `rejected`; the invalid-case table is non-empty); A5 (each `[x]` cites a
commit and the labeled summary lines); A7 (log lines compare whole lines;
`PKG_SAME` freezes the exclude list); A11 (scrubbed env; `GATE_CHANGE`).

Intentionally red: after Red 1.1, `test:meta:logic` fails on the new test file
only. Nobody runs the gates at Red. The aggregate suites run after Green.

## 8. Phase 2: Store and resolve run snapshots

Risk: **medium**. The snapshot hash is the per-run price marker.

| Review | Applies | Reason |
|---|---|---|
| Security | no | Local files only. The path comes from a run directory and a UTC date. |
| UX/API | yes | Envelope keys, `GoSnapshotError`, and the loader result shape. |
| Adversarial | yes | Tampered, duplicate, and malformed snapshot files. |
| Browser | no | No page changes. |

Red command: `ONE tests/meta/go-catalog-snapshot.test.ts`.

| Case | Expected | Fails when |
|---|---|---|
| Envelope keys | `Object.keys(...).sort()` equals `["fetched_at","raw_body","sha256","url"]`. `url` equals `GO_CATALOG_URL`. | An extra or missing key |
| Raw body and hash | `raw_body` equals the input bytes. `sha256` equals an independent `createHash("sha256")` over the UTF-8 bytes. A body with `é` and an emoji is in the set. | Hash of the envelope, of re-serialized JSON, or of `latin1` bytes |
| One hash | The envelope `sha256`, `pricingSha256(rawBody)`, and the loader `sha256` are equal. | Two hash routes differ |
| File name | `go-catalog-<YYYY-MM-DD>.json` uses the UTC date. With `TZ=Pacific/Kiritimati` and `fetchedAt` `2026-12-04T23:30:00Z`, the name holds `2026-12-04`. | Local date |
| One file | After two writes with different dates, the directory holds at most one `go-catalog-*.json`. | A second file appears |
| Write failure | `runDir` below a regular file throws. No snapshot file exists. | A partial file remains |
| Valid load | `recostUsage(usage, id, loadRunSnapshot(dir))` gives the oracle cost for both `id` and `opencode-go/id`. | The loader result is not a `RecostInput`; the provider prefix throws |
| No snapshot | `loadRunSnapshot` returns `null`. A sibling run directory with a snapshot does not match. | A throw; a cross-run read |
| Invalid | Invalid JSON, a `sha256` mismatch, a missing key, an extra key, a non-UTC `fetched_at` (offset `+07:00`), and a `raw_body` with a malformed envelope each throw `GoSnapshotError`. | A silent fallback |
| One bad model | A `raw_body` with one bad model loads. That model is rejected. Others price. | The load fails closed for one bad model |
| Multiple files | Two valid files throw `GoSnapshotError`. A `go-catalog-notes.txt` file is ignored. | The newest file wins |
| Read only | `loadRunSnapshot` leaves the directory bytes unchanged. | The loader repairs files |

Green gate: `ONE tests/meta/go-catalog-snapshot.test.ts tests/meta/go-catalog.test.ts tests/meta/go-cost.test.ts`.
Closeout gate: `GATE_LOGIC` and `GATE_CHANGE`; `FROZEN_PRICING`; `PKG_SAME`.
Regression: Phase 1 files stay green.

Task 2.2 defines `GoRunPricing` and `RecostInput` in `go-cost.ts` and updates
`recostUsage` to accept `RecostInput`. For `GoRunPricing`, resolve the exact
model id or strip `opencode-go/` and check the key with `Object.hasOwn`.
Do not read `pricing.aliases` for this pricing shape. Keep alias resolution for
legacy `GoPricing`. The valid-load case passes the loader result directly to
`recostUsage`.

Anti-patterns: A3 and A4 as in Phase 1. A13: the snapshot tests never write
under the real `runs/`. A11: `TZ` is set and restored inside the test. A5:
evidence cites commit and labeled summary.

Intentionally red: the same rule as Phase 1.

## 9. Phase 3: Edit shelved card scope

Risk: **low**. Text edits to shelved card files and their registry lines.

| Review | Applies |
|---|---|
| Security | no |
| UX/API | no |
| Adversarial | no |
| Browser | no |

Red proof: before task 3.2, run the check of task 3.1. It must exit non-zero.
Save its stderr at `measure/runs/go_catalog_20261203/card-scope-check-red.log`.
After task 3.2, the check output at `card-scope-check.log` must end with the
exact line `PASS: shelved-card scope and preserved routes and board rows`.

```bash
grep -qx 'PASS: shelved-card scope and preserved routes and board rows' measure/runs/go_catalog_20261203/card-scope-check.log && echo CARD_CHECK=ok
```

An empty log is not a pass (A4). The check uses the sentences of task 3.2.

Scope diff, with `<p3>` as the Phase 3 base:

```bash
git diff --name-only <p3> HEAD | LC_ALL=C sort
```

The list equals these paths: `measure/tracks.md`,
`measure/tracks/go_catalog_20261203/plan.md`,
`measure/tracks/runs_go_new_models_20261127/plan.md`,
`measure/tracks/runs_tests_track_20261127/metadata.json`,
`measure/tracks/runs_tests_track_20261127/plan.md`. The file
`measure/tracks/runs_current_4models_20261127/plan.md` stays unchanged.

Exact-line diff: the added lines of `runs_go_new_models_20261127/plan.md` equal
the two replacement sentences of task 3.2 (after the task id prefix). Compare
whole strings. A bare-word filter is not allowed (A7). The review reads each
added line of the other files.

No permanent test reads shelved-card text. Cards move to `measure/archive/`,
so such a test would break later (A9).

Closeout gate: `CARD_CHECK=ok`, the scope diff, and the exact-line diff. No
executable file changes, so the full gates do not apply.

Anti-patterns: A4, A5, A7, A9, A14 (the registry note matches the first open
plan task).

## 10. Phase 4: Gate runs and price each score from its run

Risk: **critical**. This phase gates spend, changes the scoring path of every
grade, changes `regrade-run.sh` copy-back, and changes the daily job.

| Review | Applies | Reason |
|---|---|---|
| Security | yes | `--run-dir`, `--served-file`, and `--model` are caller input. Quoting and path checks. No model call. |
| UX/API | yes | CLI flags, exit codes 2, 4, and 5, log lines, and `daily-pick.ts` output fields. |
| Adversarial | yes | Fault at every preflight step; every grade exit; hostile served-file lines. |
| Browser | no | `pricing.source` changes only a data field. No page layout changes. |

### 10.1 Red 4.1 and Red 4.3 files

| File | Holds |
|---|---|
| `go-catalog-eligibility.test.ts` | `checkRunEligibility`, `preflight`, `public-list`, `daily-pick.ts` |
| `go-catalog-run-wiring.test.ts` | Real `run.sh` with fake Podman |
| `score-run-snapshot.test.ts` | `buildScoreRecord`, `score.ts`, `grade.sh`, `regrade-run.sh`, `rescore-doctor.sh`, `recost.sh` |
| `go-pricing-legacy-consumers.test.ts` | Frozen-table consumers, `freePrice`, `export-site-data.py` |

Task 4.1 holds no `grade.sh` case. Task 4.3 holds every `grade.sh` case.

### 10.2 Red 4.1 oracle

`checkRunEligibility`:

| Case | Expected | Fails when |
|---|---|---|
| Eligible | Priced chat model in the catalog and the served set gives `toStrictEqual({ runnable: true, reason: null })`. | A reason string on success |
| Free model | A zero-price model is eligible. | Zero price reads as missing |
| Absent, rejected, unserved | Each gives `runnable: false` and a non-empty reason. The three reasons differ. | One constant reason |
| Decision and embedding ids | Not runnable. | A non-chat id passes |
| Empty served set | Every model is not runnable. | An empty set means "no filter" |
| Substring trap | `glm-5.3` does not match `opencode-go/glm-5.3-flash`. | Substring match |
| Unrelated bad model | A bad price on another model logs one rejection line. The valid model stays eligible. | Whole-catalog rejection |
| Inherited object keys | Absent ids `toString` and `constructor` return `runnable: false`. | An inherited function is treated as a model |

`preflight` (spawned, fetch preload stub):

| Case | Expected | Fails when |
|---|---|---|
| Success | Exit 0. The fetch log holds one call with no `authorization` header. The run directory holds one `go-catalog-<date>.json`. `raw_body` equals the stub body. `sha256` equals an independent hash. `loadRunSnapshot` accepts it. | Two fetches; auth sent; a re-serialized body |
| Raw fields | A body with unknown row and top-level fields is stored byte for byte. | Fields are dropped |
| Failure matrix | Exit exactly 2. Output holds `GO_RUN_PREFLIGHT_ERROR`. No `go-catalog-*.json` exists. Causes: HTTP 404; malformed envelope; empty list; requested model absent; requested model with a bad price; requested model unserved; served file missing or empty; served file with only other-provider lines; snapshot write failure. | Another exit code; a snapshot after failure |
| Price bounds | Zero, `1e-300`, and `1e6` USD per million tokens are accepted. Raw JSON lexemes `1e308` and `1e-400` are rejected. | Overflow reaches a score; underflow looks free |
| Fetch timeout | A fetch that never resolves aborts after 10 seconds. Preflight exits 2 and does not write a snapshot or start the model. | The request waits without a bound |
| Model argument | Missing `--model`, empty `--model ""`, and `--model ../x` exit 2. | A fault reaches the fetch |
| Served-file parse | Only `opencode-go/<id>` lines count. Blank lines and CRLF are tolerated. Lines of other providers are ignored. | A substring or loose match |
| Model-call gate | A wrapper `preflight && stub_model` leaves no stub marker on exit 2 and a marker on exit 0. | The exit code does not gate |

`public-list --output <path>`:

| Case | Expected | Fails when |
|---|---|---|
| Success | Exit 0. The file holds exactly `url`, `fetched_at`, `sha256`, `raw_body`. `raw_body` equals the stub body. | An extra key; a changed body |
| Failure | A 404, a malformed envelope, and an empty list exit non-zero. A prior output file keeps its bytes. A first run leaves no file. | A truncated file after failure |
| Credential | The fetch log shows no `authorization` header. | The credential helper runs |

`daily-pick.ts --public-catalog`:

| Case | Expected | Fails when |
|---|---|---|
| Derivation | `counts.live` equals chat entries. Derive `excluded.unpriced` from raw chat rows with invalid prices, not from `rejected`. Include chat rows rejected for `cache: null` or `overrides: null`; exclude rows with unknown types. `excluded.gone` holds table ids absent from `live`. `excluded.unservable` holds `live` ids with a valid public price and absent from the served file. The arrays sort in byte order. | Decision or unknown-type rows count as live; rejected chat rows disappear from `unpriced` |
| Output fields | `counts.live`, `counts.candidates`, `counts.eligible`, `counts.untested`, `excluded.unpriced`, `excluded.gone`, `excluded.unservable`, and `excluded.this_week` exist. | A field disappears |
| Old flag | `--catalog` alone exits non-zero with a fault line. A missing `--public-catalog` exits non-zero. | The old flag still works |
| Table-less id | A live priced chat id with no table row is never selected. | A selection without a policy row |

`batch.sh --dry-run` in a temp repo (copied scripts, fixture
`reports/go-public-catalog-<week>.json`, fixture `reports/go-served-<week>.txt`):

| Case | Expected | Fails when |
|---|---|---|
| Runnable | A model in both lists is planned. | A planned model is dropped |
| Non-runnable | A batch model absent from either list is not planned. The line `go-catalog: skipping non-runnable model=<id> reason=<reason>` appears once. | The model is planned; no line |
| `FORCE=1` | The same skip holds. | `FORCE` bypasses the check |
| Public file absent | Every Go candidate is skipped with the named line. The fetch stub log stays empty. | A fetch from `batch.sh` |
| Ark `PIN_MODEL` | An Ark pin is planned with no public file. | The Ark route needs the catalog |
| Dry run writes | `runs/` bytes are unchanged. No snapshot exists. | A snapshot in dry run |
| Board rows | The price table bytes are unchanged (`FROZEN_PRICING`). | The check edits policy fields |

`cron-daily.sh` in the existing temp-repo harness of the schedule tests: the
catalog step calls `go-catalog.ts public-list --output reports/go-public-catalog-<week>.json`
once. The step makes no other catalog request. A failed `public-list` stops the
job with the `daily_fail` line and exit 1. `daily-pick.ts` receives
`--public-catalog` and `--served`.

### 10.3 Run wiring (`go-catalog-run-wiring.test.ts`)

The test runs the real `run.sh` through `prepareOpencodeRun` (fake Podman
recorder, fake `opencode`). It uses `goPreflightEnv()`.

| Case | Expected | Fails when |
|---|---|---|
| Order | A stale `go-catalog-2000-01-01.json` seeded in the run's `artifacts` is gone after the run. One fresh snapshot exists. | The call comes before the directory reset |
| Failure stops the model | A 404 stub, an absent model, and an unserved model give exit 2. The Podman recorder holds no call and no start marker. | The container starts |
| Success starts the model | The recorder holds the start marker after the snapshot exists. | The call comes after `run_agent_container` |
| Non-Go paths | Provider `local` and the Ark route (where the fixture supports it) make zero fetch-log entries. | Preflight runs for a non-Go route |
| Seam is live | With the served-file seam variable absent, preflight still runs. | The seam is a skip switch |

If a case cannot run behind the fake Podman, Red records the reason and adds an
`ARTIFACT:` source-order test for that case only.

### 10.4 Red 4.3 oracle

`recostUsage` and `buildScoreRecord`:

| Case | Expected | Fails when |
|---|---|---|
| Snapshot cost | Hand-computed `usd` for named usage: input and output at the fixture prices; cache read; rounding to six decimals (5 input tokens at `0.15` give `0.000001`). | Wrong scale or rounding |
| Inherited object keys | Absent snapshot model ids `toString` and `constructor` return an unmapped result. | An inherited function causes a `TypeError` |
| Tier boundary | Input + cache read + cache write equal to the threshold uses base rates. Threshold plus one uses tier rates. | `>=` instead of `>` |
| Monthly percent | `monthly_pct` is `null` for a null or zero monthly value. A positive value gives the hand-computed number. | `null` becomes zero |
| No fallback | A model in the frozen table and absent from the snapshot is `unmapped: true`. | A table fallback |
| Table independence | With `readFileSync` mocked to return a poisoned `go-pricing.json` (changed rates), a snapshot recost gives the same `usd`. | The table prices leak in |
| Hash | `pricing_sha256` equals the snapshot `sha256`. | A table hash |
| Legacy source | `recostUsage(u, m, { pricing, sha256 })` equals the same call with `source: "legacy"`. `loadPricing()` calls and `patchScoreGo(path, loadPricing())` work unchanged. | A required `source` key |
| Unmapped source | The five fields `pricing_sha256`, `usd`, `monthly_usage_usd`, `monthly_pct`, `rate` are `null`. `unmapped` is `true`. A path trap on `go-pricing.json` never fires. | The table is read |
| Reference, oracle, canary, Ark, meta fixture inputs | No snapshot and no prior score give an unmapped block and exit 0. | Exit 4 or 5 |
| Snapshot required | No snapshot, no prior `go` block, and `model_ref` starting `opencode-go/` give `GO_SNAPSHOT_REQUIRED` and exit 4 at `grade.sh`. | Exit 0 or an unmapped block |
| Legacy missing cost | A prior score without `go` and a `model_ref` not starting `opencode-go/` give `GO_LEGACY_COST_MISSING` and exit 5. | Exit 4 |
| Rule boundary | A prior score without `go` and a `model_ref` starting `opencode-go/` gives `GO_SNAPSHOT_REQUIRED` and exit 4, not exit 5. | The legacy rule fires first |
| Snapshot error | Two snapshot files give `GO_SNAPSHOT_ERROR` and exit 4. | Exit 1 |
| Legacy carry | A prior score with a `go` block keeps its exact bytes in the new score. | The block is recomputed |

`grade.sh`, in the temp tree of `grade-exit.test.ts` (typecheck-failing
candidate, real `grade.sh`). Faults come from the real `score.ts`: two snapshot
files give exit 4. A no-snapshot run with an `opencode-go/` `model_ref` and no
prior `go` block gives exit 4. A prior score without `go` and another
`model_ref` gives exit 5. Each case compares the prior `score.json` bytes
after the run.

| Case | Expected | Fails when |
|---|---|---|
| Prior bytes | A `score.ts` failure leaves the prior `score.json` bytes unchanged. | The shell truncates the file |
| Exit mapping | Exit 4 for `GO_SNAPSHOT_*`. Exit 5 for `GO_LEGACY_COST_MISSING`. | Exit 1 |
| Invalid record | A `valid: false` record replaces `score.json` and exits 1. | The prior score stays |
| Output path | `score.ts --output <path>` writes the same JSON as stdout. Stdout is unchanged. | Stdout changes |

If a stub `tsx` seam cannot fault `score.ts` after it writes `score.json.new`,
Red adds `ARTIFACT: grade.sh validates score.json.new before the replace`.

`regrade-run.sh` fixture (temp repo, copied script and `env.sh`, stub `grade.sh`
with an exit code from a file, stub `tsx` for `candidate-contract.ts` and
`provenance-record.ts`, a decoy `go-catalog-decoy.json` in the working
directory):

| Case | Expected | Fails when |
|---|---|---|
| Copy-back | The stub `grade.sh` finds `score.json` and each `go-catalog-*.json` of the previous directory in the new artifacts. The decoy is absent. | The glob expands in the working directory |
| No snapshot | No file named `go-catalog-*.json` appears. | A literal glob file |
| Restore | Grade exits 2, 4, and 5 restore the prior directory bytes and return the same code. | A wrong code; no restore |
| Exit 1 | Grade exit 1 keeps the new artifacts and returns 1. | Exit 1 restores |
| Exit 0 | The new artifacts stay and the script returns 0. | A restore |
| Legacy missing cost | A prior score without `go` gives exit 5 and a restore. | A new invalid record |
| Pi skip | A Pi run stays byte-identical. | A change to a Pi record |

`rescore-doctor.sh` (the `rescore-guard.test.ts` technique) and `recost.sh`:

| Case | Expected | Fails when |
|---|---|---|
| Legacy run | `recost.sh` logs an explicit legacy skip and exits 0. The `go` bytes stay. | A rewrite |
| Snapshot run | A rescore reads the snapshot. A changed frozen table changes nothing. | The table is read |
| Invalid score | A `score.ts` failure prints `FAIL` and keeps `score.json`. | A replace |
| F7 r2 gate | `F7 r2: rescore-doctor.sh keeps a valid do- run on its total` passes. | The valid-only rule breaks |

Frozen-table consumers (`go-pricing-legacy-consumers.test.ts`): `go-cost.test.ts`
passes unchanged. `freePrice` treats a model as free when the public file holds
explicit zero input and output prices. A public paid price beats a frozen free
entry. A model absent from the public file falls back to the frozen table.
`export-site-data.py` publishes `pricing.source` and `pricing.retrieved` from
the newest valid snapshot (`url`, `fetched_at`, greatest `fetched_at` wins) and
from the frozen values when no snapshot exists.

### 10.5 Green gates

Explicit inner-loop file list (`ONE`, with `NET_GUARD` on the second run):

```text
tests/meta/go-catalog.test.ts tests/meta/go-catalog-snapshot.test.ts
tests/meta/go-catalog-eligibility.test.ts tests/meta/go-catalog-run-wiring.test.ts
tests/meta/score-run-snapshot.test.ts tests/meta/go-pricing-legacy-consumers.test.ts
tests/meta/go-cost.test.ts tests/meta/grade-exit.test.ts
tests/meta/docs-ops-registration.test.ts tests/meta/skill-pins.test.ts
tests/meta/arm-b-frozen-skills.test.ts tests/meta/executor-model-route.test.ts
tests/meta/opencode-executor.test.ts tests/meta/opencode-fixture.test.ts
tests/meta/runner-safety.test.ts tests/meta/preflight-model-api.test.ts
tests/meta/docs-ops-isolation.test.ts tests/meta/docs-ops-startup.test.ts
schedule-tests/catalog-fetch-retry.test.ts schedule-tests/rescore-guard.test.ts
```

Task 4.2 gate: the Red 4.1 files, the regression files, `NET_GUARD`, and
`SCHEDULE_SET`. Task 4.4 gate: the Red 4.3 files, the regression files,
`NET_GUARD`, and `SCHEDULE_SET`.

Task 4.2 may change only the input shape of catalog fixtures in
`schedule-tests` (a `{ live: [...] }` file becomes a snapshot envelope file). It
makes no expectation edit. The Green evidence names each edited file. Review
reads the `schedule-tests` diff for assertion changes. Task 4.4 removes
`recost-1` from `STEPS` in `daily-schedule-green.test.ts` and keeps `recost-2`.

Closeout gate: `GATE_LOGIC`, `GATE_CHANGE`, both `GATE_PARSE` pass,
`SCHEDULE_SET` (titles subset of the base), `NET_GUARD` on the regression list,
`FROZEN_PRICING`, `PKG_SAME`, `ONE_FETCHER`, `NO_BATCH_FETCH`,
`NO_OLD_CATALOG_FLAG`, `MARKER_RETIRED`. On a host that runs Podman, the
orchestrator also runs `npm run test:meta` and records the exit code.

Scope guard: product files changed outside `measure/` are in this set:
`harness/go-catalog.ts`, `harness/go-cost.ts`, `harness/score.ts`,
`harness/grade.sh`, `harness/regrade-run.sh`, `harness/rescore-doctor.sh`,
`harness/recost.sh`, `harness/run.sh`, `harness/batch.sh`,
`harness/daily-pick.ts`, `harness/cron-daily.sh`, `harness/cron-weekly.sh`,
`harness/weekly.sh`, `harness/export-site-data.py`, `README.md`, test files,
and fixtures. A file outside the set fails the guard.

Anti-patterns: A3 (labeled summary; exit codes as integers); A4 (each failure
case asserts the positive evidence of the fault: exit code, token, absent
snapshot); A5; A7 (whole-line log compare; the exclude list stays frozen); A9
(no test reads archived track paths); A11 (scrubbed `BENCH_TRACK`, `GO_TEST_*`,
`NODE_OPTIONS`; `GATE_CHANGE`; the seam is a path, not a skip switch); A13
(`recost.sh`, `rescore-doctor.sh`, and regrade tests assert byte identity for
legacy and Pi runs).

Intentionally red: after Red 4.1, the new eligibility and wiring files fail.
After Red 4.3, the new score and consumer files fail. The aggregate gates run
after Green 4.2 and Green 4.4 only. Updated run-driving fixtures pass before
and after Green.

## 11. Phase 5: Verify raw score economics and regrade

Risk: **high**. The regrade rewrites stored scores and needs the timer stopped.

| Review | Applies | Reason |
|---|---|---|
| Security | no | No credential or caller input. |
| UX/API | no | The manifest script output format is pinned in Red 5.1. |
| Adversarial | yes | Hash and diff probes against vacuous results (A4) and Pi byte identity (A13). |
| Browser | no | The regrade uses the grader browser inside `grade.sh`. No page review. |

Red 5.1 command: `ONE tests/meta/score-go-manifest.test.ts`. Fixture:
`score-sample.json`.

| Case | Expected | Fails when |
|---|---|---|
| Exact bytes | The hash equals a SHA256 that the test computes over the literal `go` object substring. Pretty and compact variants of the same data hash differently. | The script parses and dumps JSON |
| Top level only | A nested `usage.go` or `gate.go` key never wins. A string that holds `"go": {` never wins. Braces inside strings inside `go` stay inside. | A regex match on any `go` |
| Order | Output lines sort by path in byte order for any argument order. | Sort by locale |
| One line per input | The line count equals the input count. A missing `go` key prints `MISSING_GO`. Invalid JSON and an empty file print `INVALID_JSON`. Exit 0. | A silent skip; a crash |
| Line format | Each line matches `^(\S+) ([0-9a-f]{64}|MISSING_GO|INVALID_JSON)$`. | A loose format |

Green 5.2 gate: `ONE tests/meta/score-go-manifest.test.ts`. Task 5.3 gate:
both gate commands. Save the logs at the plan paths. `GATE_PARSE` passes on
each log.

Evidence steps for tasks 5.4 to 5.7. Each step stores its output under
`measure/runs/go_catalog_20261203/`.

| Step | Proof | Fails when |
|---|---|---|
| 5.4 timer | `systemctl --user is-active lending-desk-daily.timer` prints `inactive`. The service check prints `inactive`. Save `timer-stop.log`. | The service is `active` or `activating` |
| 5.4 baseline | `baseline-commit.txt` matches `^[0-9a-f]{40}$`. The tracked `docs/assets/data/benchmark.json` equals that commit (`git diff --quiet <sha> -- docs/assets/data/benchmark.json`). | A dirty site file at baseline |
| 5.4 manifest | `score-go-before.sha256` has one line per `runs/*/artifacts/score.json`. The line count equals `ls runs/*/artifacts/score.json \| wc -l`. | A short manifest |
| 5.4 Pi hash | `PI_SHA before`: the `PI_SHA` command in `measure/archive/daily_model_schedule/test-strategy.md` (A13). It stops on an empty Pi list. `PI_RUNS` matches `^[1-9][0-9]*$`. Save `pi-before.txt`. | An empty Pi list |
| 5.5 regrade | `regrade.log` holds REGRADED lines (`\] REGRADED total=`). The count is a labeled positive integer. Each `restoring the previous artifacts` line has a cause in the log. | A regrade that skips every run |
| 5.6 manifest | `score-go-after.sha256` equals `score-go-before.sha256` (`cmp`). | Any changed `go` object |
| 5.6 Pi hash | `PI_SHA after` equals `pi-before.txt` (`cmp`). | A changed Pi record |
| 5.6 TRUSTED | `trusted-after.txt` is non-empty. Each reference list passes `test -s`. `trusted-list-diff.log` is empty. | A missing reference record; an unreadable reference list |
| 5.7 ranked | `ranked-totals-before.json` and `ranked-totals-after.json` each hold at least one row. `ranked-totals.diff` is empty. | An empty row set passes as equal |
| 5.7 timer | After the checks pass, start the timer. Save `timer-start.log` with `is-active` output `active`. | A start before the checks pass |

The TRUSTED reference check proves the regrade ran, because the runner hash
changed in Phase 1. Save the stale-before list (`trusted-before.txt`) from
`score-freshness.ts --many` before task 5.5. A failed check keeps the timer
stopped. The orchestrator reports the failure. Nobody starts the timer to
unblock a check.

Regeneration of `docs/` by task 5.7 serves the comparison. The track adds no
publish step. Any commit of regenerated files follows the existing publish rules
and sits outside the phase gate.

Closeout gate: tasks 5.1 to 5.7 hold evidence paths or commit SHAs;
`GATE_PARSE` on both gate logs; `FROZEN_PRICING`; `PKG_SAME`.

Anti-patterns: A3 (labeled counts); A4 (non-empty input guards for manifests,
reference lists, ranked rows, and the Pi list); A5; A11 (gates under a scrubbed
shell and under `BENCH_TRACK=change`); A13 (`PI_SHA`, the `go` manifest).

Intentionally red: the Red 5.1 file fails before Green 5.2 only.

## 12. Phase 6: Review and closeout

Risk: **medium**. The review reads code; closeout writes the registry.

| Review | Applies |
|---|---|
| Security | yes, in Review A: credential separation and caller input |
| UX/API | yes, in Review A: CLI flags, exit codes, log lines |
| Adversarial | no new run; Review A may run mutants on a copy |
| Browser | no |

Review A checks each row of the risk register against a named test or evidence
path. A finding becomes a test and a fix, then a re-run of both gates.

Closeout checks:

- `grep -c '^- \[b\]' measure/tracks/go_catalog_20261203/plan.md` prints `0`
  (A12). The orchestrator counts by hand. The status command does not show `[b]`.
- Each `[x]` task carries a commit SHA or an evidence path (A5, A6).
- The registry note matches the first open plan task after each phase (A14).
- The closeout artifact names the commit and the evidence paths of Phase 5.

Anti-patterns: A5, A6, A12, A14.

## 13. Anti-pattern coverage

| Class | P1 | P2 | P3 | P4 | P5 | P6 |
|---|---|---|---|---|---|---|
| A2 consent gate | n/a: no publish gate | n/a | n/a | n/a | n/a: no publish step | n/a |
| A3 labeled counts | yes | yes | no | yes | yes | no |
| A4 vacuous pass | yes | yes | yes | yes | yes | no |
| A5 false claim | yes | yes | yes | yes | yes | yes |
| A6 registry overstatement | no | no | no | no | no | yes |
| A7 broad filter | yes | no | yes | yes | no | no |
| A9 archived path | no | no | yes | yes | no | no |
| A10 generated facts | n/a | n/a | n/a | n/a | n/a | n/a |
| A11 inherited env | yes | yes | no | yes | yes | no |
| A12 `[b]` marker | no | no | no | no | no | yes |
| A13 ignored artifacts | no | yes | no | yes | yes | no |
| A14 stale registry note | yes | yes | yes | yes | yes | yes |

A1 and A8 are retired. Every test and check in this strategy names the
condition that makes it fail (the "Fails when" columns, or the falsify step in
the evidence table). A gate that cannot fail is not a gate.
