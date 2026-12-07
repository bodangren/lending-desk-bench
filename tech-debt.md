# Tech debt

## 2026-09-22 — Arm-B skill `next-best-practices` is a frozen external dependency

Vercel removed the skill upstream. The repo `vercel-labs/next-skills` now holds only a pointer README. Vercel moved the knowledge into the Next.js 16.3+ bundled docs and the `AGENTS.md` / `CLAUDE.md` files that `next dev` generates.

The fixture runs Next.js 16.2.11. It cannot use the replacement. Arm B still needs the skill.

### What we did

We restored the last published copy from git history:

- Source: `vercel-labs/next-skills` commit `dc1de9caf761` (2026-05-07, last commit with the skills present).
- Restored folder: `~/.agents/skills/next-best-practices`.
- Verified per-skill sha256 `66f7408192818a0742ea30dd1a5b2da7ca272fefcf30f2d5b841fca1f7e85ea8` and tree hash `8db7cda6f7035f5c49740262f54dc949c979a94d1dc894d732ed1b946544bc07`. Both match the w36–w38 provenance pins.

### Why this is debt

- The restored copy sits outside the skills CLI lock file. A cleanup can delete it again. A missing skill aborts every arm-B run at preflight. Run `b-mimo-v2-6-pro-2026w39` failed this way on 2026-09-22.
- `run.sh` checks only that each `SKILL.md` exists. Nothing compares the five folders against the pinned hashes before a run. A silent content drift changes arm B. The drift shows only in provenance after the run.

### Pay-down options

1. Vendor the five arm-B skill folders into the repo, for example `harness/skills-arm-b/`. Pin them by hash. Point `BENCH_SKILL_ROOT` there. This makes arm B reproducible from the repo alone.
2. Or add a preflight check. Compare each skill folder hash to a pinned table. Fail fast on mismatch.
3. When the fixture moves to Next.js 16.3+, drop the skill deliberately. Document the cohort change in provenance. The bundled docs replace the knowledge then.

### Closed 2026-12-03

`run.sh` now compares the five arm-B skill folders with the pins in `harness/skill-pins.json` before the agent starts. A missing or drifted folder stops the run with a message that names the folder. Commits 6c047f2 and 45b20bf (track preflight_skill_pins_20261202). The restored folder still sits outside the skills CLI lock file. A deletion now stops the run at the pin check with a clear message.

## 2026-12-03 — Arm-B skill pin check follow-ups

- F5 (Review A, review-a-611e193.json): the five arm-B ids exist in four lists: `harness/hash-tree.cjs:24`, `harness/run.sh:373`, `harness/run.sh:977`, and `ARM_B_SKILLS` in `harness/execution-identity.ts`. Export one list from one module.
- F6 (Review A): the pin check hashes the host folders. The agent mounts the snapshot copy that `run.sh:980` makes. Hash the snapshot too.
- The live `measure` and `build-graph` folders in `~/.agents/skills` change often and differ from the pins. Arm-B runs stop at the pin check until `BENCH_SKILL_ROOT` points to a frozen bench-only skill folder that holds the pinned versions, or the pins change.

### Closed 2026-12-03

- F5: `harness/arm-b-skills.json` is the one id list. `hash-tree.cjs`, `run.sh`, and `execution-identity.ts` read it. Commits 2c5e4ac and f789713.
- F6: `run.sh` checks the mounted snapshot copy against the pins before the agent starts. Commit 2c5e4ac.
- Live folders: the five pinned folders sit in `harness/skills-arm-b/`, the default `BENCH_SKILL_ROOT`. The local `.env.local` override to the live folder is removed. A dry preflight through `env.sh` passes the pin check. Commits 2c5e4ac and f789713 (track arm_b_frozen_skills_20261203).
- Open: `next-best-practices` has no licence, so it stays out of git (`.gitignore`). A fresh clone must restore it from a run snapshot; `harness/skills-arm-b/README.md` says how. The unused type `ArmBSkill` in `harness/execution-identity.ts:28` goes at the next edit of that file (review-a-2cfda04.json).

## 2026-09-22 — Live freshness scan cost grows with `runs/` and breaks the meta-suite wall clock

`summarize.sh` passes every `runs/*/artifacts/score.json` to one `score-freshness.ts --many` call. The checker re-walks and re-hashes each candidate source tree per record (`assessCandidateContract`, line 157). It ignores `node_modules`, `.next`, and `.git`.

`runs/` now holds 174 records and 29GB. The scan cost grows every week. A plain `find` over `runs/` took over 120s on this host on 2026-09-22, with 7GB of swap in use.

The test `summary rejects a forged trusted record when its live provenance is stale` allows 180s. It passed in 21s on 2026-09-06. It timed out twice on 2026-09-22, once in the full suite and once in isolation. The failure is a timeout, not an assertion. The rest of the suite passed: 146 of 147 tests, including every policy and attestation test.

### Why this is debt

- The weekly `test:meta` gate will flake more often as `runs/` grows. This is a load-sensitive wall clock, the same failure mode the always-publish policy removed from grading.
- Every reporting pass pays the full scan again. `summarize.sh` and `export-site-data.py` will slow down each week.

### Pay-down options

1. Raise the test timeout to 900s. This is a one-line change.
2. Cache freshness results by `score.json` mtime. Skip unchanged records in repeated scans.
3. Archive old weekly candidates to cold storage. Keep `artifacts/` online. This shrinks the live tree.

## 2026-09-22 — Stale Pi builds break every OpenCode Go run

OpenCode Go began to require the `x-opencode-session` header around 2026-09-21. Pi sends that header since v0.86.0 (upstream issue #9326). The bench ran Pi 0.84.1, which predates the fix.

Symptom: the agent reads the fixture, then stops. Long generations terminate. Short requests still pass. The run aborts with "agent produced no changes". Four runs failed this way on 2026-09-22. A raw API probe proved the models work: `mimo-v2.6-flash` emitted a correct `write_file` tool call once the header was present.

The failure hits every Go model, not one model. The weekly batch would fail the same way.

### What we did

We installed Pi 0.87.0 into an isolated prefix, `~/.bench-pi-root`. Benchmark runs set `BENCH_PI_ROOT` to it. The global Pi install stays at 0.84.1 and remains untouched.

### Pay-down options

1. Track Pi releases that change provider adapters. Update the isolated prefix before each weekly batch.
2. Or update the global Pi install and drop the isolated prefix.
3. Add a cheap pre-run probe: send one short completion through the container and reject runs when the endpoint reports `MissingSessionID`.

## 2026-09-23 — `mimo-v2.6-pro` returns empty completions at bench-scale context

The model serves fine at small scale. A raw probe with the session header returned a correct `write_file` tool call. The agent writes files on a trivial task.

On the bench task, the model stops after the read phase. The last assistant turns are empty: no text, no reasoning, no tool calls. The stall reproduces at `--thinking max` and `--thinking high`, host-side and in the container, on both arms. Four runs aborted with "agent produced no changes" between 2026-09-22 and 2026-09-23. The two arm records stay as invalid no-change runs.

`mimo-v2.6-flash` completes the same task on the same transport.

On 2026-09-23 the model also completed a small task through an OpenCode subagent: it read a plan and five files, wrote code, and passed its tests. Three client stacks agree: raw curl, Pi 0.87.0, and OpenCode. The model is healthy at small context on every stack. The defect triggers at bench-scale context only.

### Pay-down options

1. Retry `mimo-v2.6-pro` at the next weekly batch. The provider deployed it around 2026-09-21; the defect is likely teething.
2. Before the retry, run the host-side replica: a 900s Pi run on a scratch fixture copy. It costs cents and shows the stall in minutes.

### Resolution (2026-09-24)

The defect is confined to the OpenCode Go bucket. The model serves at bench scale on the Xiaomi PAYG channel. Benchmark runs use that channel for this model, and the records keep `model: xiaomi/mimo-v2.6-pro` for traceability. The PAYG key swaps into `~/.pi/agent/auth.json` for each run window and restores from `auth.json.bench-bak` on exit.

- 2026-09-24, arm A, two runs: the model worked 52 turns and implemented all seven spec-target files. Transport held for the full window. Both runs were rejected at contract grading, not by transport; see the next entry.
- 2026-09-24, arm B, two runs: 65 turns and 19 file writes at peak. Attempt 1 failed both checks: added exports plus protected-file edits. Attempt 2 kept the export surface clean and closed out `plan.md` and `metadata.json` as instructed. It failed only because it rewrote the acceptance checkboxes inside `spec.md`, the one protected file no instruction invites.
- Final: four runs, four contract rejections, zero valid records. The model transports cleanly and works hard on the PAYG channel. It does not conform to the fixture contract this cohort. Pro publishes nothing for w39; retry at the next batch.
- Evening windows (20:00–22:00) on the channel still stall streams. Morning windows are stable. Schedule pro runs in the morning.
- `run.sh` now stages a tuned `settings.json` into each run's provenance `pi-agent` dir: `retry.maxRetries: 10`, `httpIdleTimeoutMs: 120000`. A stall now costs 120s instead of 300s, and the agent gets ten retries.
- Runs launch detached (`setsid` plus `flock` plus a pidfile). The OpenCode client TERM-kills its background children when a session closes; a detached run survives. Never guard a launch with `pgrep -f <script name>` from a command that contains the name; it self-matches.
- The Go bucket defect is upstream and open. Retry pro there at a weekly batch after the provider fixes the serving path.

## 2026-09-24 — `fixture/AGENTS.md` under-states the export-surface contract

The checker (`harness/candidate-contract.ts`, `assessCandidateContract`) compares the canonical public surface of every writable file. The surfaces must match exactly. An added export fails the run with "candidate changed a writable public export or type signature".

`fixture/AGENTS.md` states: "Do not rename or change any exported symbol or type signature." It does not prohibit additions.

### Impact

`mimo-v2.6-pro` lost two arm-A runs this way on 2026-09-24. Both runs did full work: 52 turns, seven files implemented, transport stable. The candidate added three exported hooks in `src/components/item-card.tsx` and `export const dynamic` in two page files. The spec did not ask for them: spec F wants the new state "on the next visit without a manual reload", and server revalidation satisfies that. `mimo-v2.6-flash` did the same task inside the pinned surface and passed.

A literal reading of `AGENTS.md` permits additions. A capable model that follows the letter loses the whole run. The instruction and the checker disagree.

The arm-B runs add a second face of the same gap. The definition of done says "Every checkbox in `spec.md` is satisfied". A literal model can read "satisfied" as "checked" and edit the spec. `spec.md` is protected, and the run aborts. The final pro run lost everything to that one file.

### Pay-down options

1. At the next fixture revision, reword the rule: "Do not add, rename, change, or remove any exported symbol or type signature." Also reword the definition of done: "Every acceptance criterion in `spec.md` is met. Do not edit `spec.md`." The current fixture is hash-pinned for the w36–w39 cohort; a reword breaks comparability, so the fix waits for a revision.
2. Make the checker report the offending file and export in the reason. Today the reason names no file, and diagnosis needs a manual surface diff.

### Resolution (2026-09-24, bench_v2)

- Fixture r2 states "Do not add, rename, change, or remove any exported symbol or type signature" and forbids edits to `spec.md`, in `AGENTS.md`, the spec goal, and the bugfix and change prompts.
- The checker adds a reason that names the file: `public surface changed in <path>`.
- A contract violation no longer discards the run. Soft violations are graded on a graft and cost the adherence axis; only hard violations (symlinks, special entries) stay invalid.

## 2026-09-24 — `rescore-doctor.sh` without `BENCH_PI_ROOT` reports every valid run as invalid

Run without `BENCH_PI_ROOT`, the executor attestation cannot resolve. The doctor prints `FAIL ... INVALID:["executor attestation: could not resolve environment executor: BENCH_PI_ROOT is not set"]` for every run of the week. The `score.json` files stay untouched, but the operator sees a full week marked invalid from one misconfigured shell.

### Pay-down options

1. Refuse to start when `BENCH_PI_ROOT` is unset. Print one clear error instead of per-run FAIL lines.
2. Or resolve the executor from each run's provenance instead of the ambient environment.

### Resolution (2026-09-24, bench_v2)

Option 2. `executor-attestation.ts` resolves the Pi install from the path the run recorded, when that binary still exists; its hash must still match. The ambient `BENCH_PI_ROOT` names the executor for new runs only. `rescore-doctor.sh` now covers all four tracks and keeps each run's identity and graft record.

## 2026-09-24 — Candidate code runs on the host during grading

The agent works in a container, but grading runs outside it. `next start` executes the candidate's app code on the host, and the tests track runs the candidate's test files on the host with Vitest. `grade-tests.ts` gives those processes a minimal environment (no provider keys) and hard-linked `node_modules` from the run's own copy. The processes can still read and write any path the user can.

### Pay-down options

1. Run the grading servers and the candidate test suites in the same rootless Podman sandbox as the agent, with the network disabled.
2. At least run them under a separate Unix user with no access to the home directory.

## 2026-09-24 — `runs/.tests-track-cache` has no pruning

Every distinct app tree (clean, variant, each mutant) is built once and kept under its content hash. `node_modules` is hard-linked, so an entry costs about 10 MB. A fixture, reference, or mutant change adds a new set of entries; old ones stay.

### Pay-down options

1. Delete cache entries older than 30 days in `cleanup.sh`.

## 2026-09-24 — The change track has one hand-written spec

`harness/change/model-visible/track/spec.md` states the requests of set `c1`. `make-variant.ts` refuses any other set id. A new set needs its own spec, reference, criteria, and controls.

### Pay-down options

1. Generate the change-request section of the spec from `CHANGE_REQUESTS` when a second set is written.

## 2026-09-24 — Weekly batch length

bench_v2 runs four tracks: build with 3 repeats, the others with 1. At 17 models and 2 arms that is 102 + 3 × 34 = 204 agent runs. At 10–15 minutes each on this host, a weekly batch takes about 34–51 hours, and about $12 of the $30 weekly Go limit.

### Pay-down options

1. Lower `REPS_BUILD` to 2 for low-variance models (spread under 3 points for 4 weeks).
2. Run the variant tracks every second week.

## 2026-09-24 — w37–w39 records ran on fixture r1

The regrade grafted their writable files onto fixture r2, so they share one ruler with later weeks. Their agents saw the r1 instructions (the weaker export rule), and some of them lost work to the contract under r1 that r2 would have prevented. The site labels each row with its fixture revision.

## 2026-09-24 — Public repository and answer material

Owner decision (2026-09-24): the repository stays public. `reference/`, `reference-variant/`, `reference-change/`, the tests-track oracle, the bug registry, and every frozen set are readable, and the agent container has open network access.

## 2026-11-16 — `preview.sh` follows a symlinked `.tmp` parent and writes outside the repo

`harness/model-guide/preview.sh:80` resolves the preview folder with `realpath -m`. That call follows a symlinked parent. A probe in `/tmp/opencode/p2b4-probe` made `<root>/.tmp` a symlink to `/tmp/opencode/p2b4-outside`. Then `preview.sh --export fixture/real-work-mini.json` exited 0 and wrote the whole preview into that outside folder: `index.html`, `real-work.html`, `real-work.json`, `model-guide.json`, `preview-base.json`, and a copy of `docs/`.

The refusals cover the root path, the nesting under `docs/`, links inside an existing preview folder, and links under `docs/`. They do not cover the parent of the default preview folder. Found by `review-b` round 4 as P2B4-1 (`measure/runs/model_guide/review-b-b4fba01.json`).

### Why this is debt

The item is nonblocking. `preview.sh` supports an outside `--preview` folder by design, so in-repo containment is not part of its stated contract. The final folder name is fixed (`model-guide-preview`), and the written data is the public `docs/` copy plus sanitized aggregates. Planting the link needs write access at the repo root, the same access that allows direct tampering. The gap matters because a future reader may assume that the default path always stays inside `.tmp/`.

### Pay-down options

1. When the default preview path is used, refuse when the resolved `PREVIEW_ABS` differs from the literal `$ROOT/.tmp/model-guide-preview`.
2. Or apply the `update.sh` parent-chain `-L` walk to the default preview path, as `update.sh` already does for its own preview folder.
3. Or print the resolved preview path at exit 0, so the operator sees where the files went.

## 2026-11-21 — regrade-run.sh: tsx steps give no result in the scripted context (found by deps_refresh task 3.1, 2026-11-21)

Inside `harness/regrade-run.sh` through `heavy-run.sh`, the hash step at lines 127-129 returns an empty `candidate_sha256`.
Both stdout and stderr are empty at that point.
The script then exits 4 with "original tree could not be hashed".
With that line worked around, the graft step at line 125 exits 0 but creates no candidate tree.
`grade.sh` then exits 2 ("no candidate").
The same tsx commands return correct output by hand and directly under `heavy-run.sh`.
The fault also occurs on the base lock (`b4c2e45`), so it predates the refresh.
The script ignores the exit code of the hash command and hides its stderr (`2>/dev/null`).
Evidence lives in `measure/runs/deps_refresh/rescore-ab/diag-r4/` and `rescore-ab/r5/`.

Root cause: `harness/candidate-contract.ts:309` runs its CLI only when `fileURLToPath(import.meta.url)` equals `resolve(process.argv[1])`.
Under the `/tmp/opencode` to `/home/daniebo/.cache/opencode` symlink, tsx reports the real path while `resolve()` keeps the `/tmp` path.
The CLI block therefore never runs, with exit 0, no output, and no effect.
Every harness tsx CLI with the same guard is exposed when started from a symlinked path.
Fix: compare realpaths in the guard.
Evidence for the cause lives in `measure/runs/deps_refresh/rescore-ab/r6/`.

### Why this is debt

- A silent empty hash aborts every scripted re-score at exit 4.
- A silent empty graft wastes the run and fails grading at exit 2.
- The hidden stderr removes the only signal that names the cause.

### Pay-down options

1. Check each tsx exit code and keep stderr.
2. Assert non-empty output before use.
3. Find the cause of the empty result in the scripted context.

## 2026-11-21 — Meta fixture hard-codes /tmp/opencode (found by deps_refresh task 3.1, 2026-11-21)

`harness/tests/meta/opencode-run-fixtures.ts:17-18` creates the fake executor under `/tmp/opencode`.
On this host `/tmp/opencode` is a symlink to `/home/daniebo/.cache/opencode` since 2026-11-20 08:13.
Six exact-path assertions in `test:meta:logic` therefore fail.
Each one expects `/tmp/opencode/executor-red-*` and receives the resolved cache path.

Related: the same `/tmp/opencode` symlink triggers the tsx CLI guard fault above.

### Pay-down options

1. Resolve the real path (`realpath`) in the fixture or the assertion.

## 2026-11-21 — regrade-run.sh:92 keep list drops artifacts/executor/ (found by deps_refresh task 3.1, 2026-11-21)

For an opencode-executor run, the regrade keeps only `session.json.gz`, `session.json`, `session.err`, `execution-identity.json`, `executor-cohort.json`, `candidate.diff`, and `pi-agent`.
It drops `executor/opencode.json`, `opencode-binary.json`, and `session-export.json`.
The new score is then invalid: "executor config snapshot is missing" and "session export is missing".
Evidence lives in `measure/runs/deps_refresh/rescore-ab/r7/` and `r8/`.

### Pay-down options

1. Add `executor` to the keep list.

### Resolution (2026-11-27, guide_docs_ops regrade)

Commit `c3c6eb8` adds `executor` to the keep list of `harness/regrade-run.sh`. A regrade of an opencode-executor run now keeps the config snapshot, the binary record, and the session export. The regrades of the four stored docs-and-ops runs returned valid scores.

## 2026-11-21 — Orphan collected criteria at HEAD make every regrade invalid (found by deps_refresh task 3.1, 2026-11-21)

At HEAD `8437779` a regrade of `runs/a-deepseek-v4-1-flash-2026w43-r1` gives `valid=false` and `total=null`.
The invalid reason is "orphan collected criteria: ranks a fresh, repeated row, ... is imported by both pages".
The harness collects its own `tests/unit/board-standing.test.ts` cases as criteria.
The axes are still computed.
Evidence lives in `measure/runs/deps_refresh/rescore-ab/r8/`.

### Pay-down options

1. Keep harness-internal tests out of candidate criteria collection, or map them.

## 2026-11-21 — E2E criterion E.return-submits is flaky in regrade (found by deps_refresh task 3.1, 2026-11-21)

In six regrades of `runs/a-deepseek-v4-1-flash-2026w43-r1` at HEAD `8437779`, `E.return-submits` passed 3/3 on the base lock and 2/3 on the refreshed lock.
The runs shared the scoring code, the runner hash `8985c00f…a2a0`, and system Chrome.
One failure moved `axes.completion` from 1 to 0.9788359788359788 and `tiers["1"].rate` from 1 to 0.972972972972973.
Every other compared field stayed identical.
The PM flake rule classed it as a flake.
Risk: one flaky e2e criterion can move a completion score by about 0.02 between runs.
Evidence lives in `measure/runs/deps_refresh/rescore-ab/r8/`.

### Pay-down options

1. Find the timing cause in the e2e probe for return submit, or rerun-and-majority for e2e criteria.

## 2026-11-22 — model_guide Phase 4b nonblocking findings (carried 2026-11-22, PM round cap 2026-11-19)

Phase 4b reviews left these items nonblocking under the PM round cap. None is a key leak into a committed file or a public page.

- Review A F3: both selectors treat any non-empty finish except exact tool-calls as terminal and accept any finite completed time (`review-a-4.16-23f16f1.json`).
- Review A F5: the judge N10 and N27 copies lack direct cases, and two guard messages misstate the link position (`review-a-4.15-7773823.json`).
- Review A F8: the truncated-token case stays open; both readers keep tokens_complete true after a cut final step_finish (`review-a-4.15-7773823.json`).
- Review A F9: the judge seed refusal lacks a direct case at judge-run.sh:569-584 (`review-a-4.15-7773823.json`).
- Review A F10: pilot instructions still name the removed free route opencode/hy4-flash-free (`review-a-4.15-7773823.json`).
- Review A F11: R12 and R14 still use the 5000 ms test budget against 15000 and 10000 ms assertions (`review-a-4.15-7773823.json`).
- Review C F1: ADV-R-12 still calls the unscoped fake, so the orphan check can include foreign fakes (`review-c-4.15-7773823.json`).
- Review C F3: stopped quota reasons repeat the quota prefix in records (`review-c-4.15-7773823.json`).
- Review C F4: runner tests lack direct N32 cases and judge tests lack seed-refusal cases (the same as Review A F3 and F9) (`review-c-4.15-7773823.json`).
- Review B 4b N1: KEY_SHAPE_RE omits PEM blocks and other token shapes, also for --incomplete-reason (`review-b-4b-dc31a0a.json`).
- Review B 4b N2: the private folder path sits in eight ignored run records (`review-b-4b-dc31a0a.json`).
- Review C 4b C2 legend part: no C1-C9 legend, no "provisional" definition, "PM" not expanded (`review-c-4b-dc31a0a.json`).
- ADV-P4D-1: seed reason patterns accept trailing credential text; both probes printed the synthetic value (`adversarial-4.15-7773823.json`).
- ADV-P4D-2: the 499-byte cut can split a UTF-8 code point and emit invalid UTF-8 (`adversarial-4.15-7773823.json`).
- ADV-P4D-3: a cut final step_finish event leaves tokens_complete true after a valid event (`adversarial-4.15-7773823.json`).
- A-F1 (skipped): a same-second answer that predates call entry is accepted (`adversarial-p4f.test.ts:343`, it.skip).
- P4F-2 (skipped): a matching top sessionID hides a foreign info.sessionID (`adversarial-p4f.test.ts:374`, it.skip).
- P4F-3 (skipped): negative or reversed completed times and unknown, whitespace, or padded finish strings are accepted (`adversarial-p4f.test.ts:404`, it.skip.each).
- Review B F-B1: the L5 send-timeout test is timing sensitive and failed once under load, then passed (`review-b-4.16-2bdf5cb.json`).
- Review B F-B3: the live LIVE_KEY_SHAPE scan omits PEM private key blocks (`review-b-4.16-2bdf5cb.json`).
- Review B F-B4: the owner check passes a foreign message with no sessionID; freshness and server scoping still apply (`review-b-4.16-3337418.json`).
- Review B F-B5: the F20 token expectation is a fixture timing artifact under r9 sum semantics (`review-b-4.16-23f16f1.json`).
- Review C F-C4: the F20 token assertion failed twice from read-time stamps, then passed unchanged (`review-c-4.16-23f16f1.json`).
- Night driver nit: `reachable()` greps the whole probe file, not the last block (`~/.local/share/lending-desk-bench/model-guide/jobs/night-4.11.sh`).
- Judge-run nit: the live quota endpoint answered slower than the 5 s quota read timeout twice during the 4.13 judge runs; the runner stops with groups open and needs a rerun (`measure/runs/model_guide/adjudicate-judge-a.log`).

## model_guide Phase 4b/5 late findings (carried 2026-11-22, PM late-findings rule)

These findings were raised after the round cap. Each source JSON records score-impact: no.

- Review B 4b NB1: `--pilot-routes` refusal branches lack tests. Direct probes show each refusal prints only `score: pilot-routes` with exit 2 (`review-b-4b-99ec28c.json`).
- Review B 4b NB2: pilot-array validation drops non-object items, empty routes, and duplicates silently. A malformed pilot file then under-reports routes (`review-b-4b-99ec28c.json`).
- Review B 4b NB3: a pilot route string with a key shape lands unscanned in the pilot file and the score file. `KEY_SHAPE_RE` covers `--incomplete-reason` only (`review-b-4b-99ec28c.json`).
- UX 4b F1: at 390 px the route cell is about 58 px wide. Route names and the reason wrap, and rows grow to 470-506 px. The table stays horizontally scrollable (`ux-browser-4b-8fd8882.json`).
- UX 4b F2: at 390 px the named table region takes focus, but ArrowRight and ArrowLeft do not move its scroll position. Pointer and touch scrolling work (`ux-browser-4b-8fd8882.json`).
- Review A 5 F2: the weekly update leaves the public static HTML unchanged. An HTML refresh task is needed before the next export (`review-a-5-a8835be.json`).
- Review A 5 F3: the README describes one preview-copy branch. Preview copies run only before approval; the post-approval step writes docs data only (`review-a-5-a8835be.json`).
- Review B 5 F1: `update.sh` commits public data with no leak-check step. A future export with private text would reach docs unscanned (`review-b-5-a8835be.json`).
- Review C 5 F1: the README names `harness/model-guide/update.sh` without `bash`. The file has no execute bit, so the documented command cannot run (`review-c-5-a8835be.json`).
- UX 5 F2: at 390 px the named table region takes focus, but ArrowRight and ArrowLeft do not scroll it. Pointer and touch scrolling work (`ux-browser-5-3ba285f.json`).

None of these findings is a key leak into a committed file or a public page. None has score impact: none can hide a wrong result in the current scores or the published page.

## 2026-11-23 — weekly_update_fix Phase 1 late findings (routed 2026-11-23, PM 2026-11-23)

Phase 1 closed with these nonblocking findings. Fixed items name the Green commit that closed them. Open items wait for a future round. Each source JSON records its own score impact.

- F1 (Review B pass 3, fixed): a relative `MODEL_GUIDE_PRIVATE_DIR` split the guard and the scan, so a seeded plant could ship. Green r10 (3911952) refuses a non-absolute value before any write. Score-impact was yes, now none (`review-b-p1-5905296.json`, `review-b-p1-ddd82b5.json`).
- F2 (adversarial pass 1, fixed): an empty private dir passed the guard and shipped a planted seed into `docs/index.html`. Green r9 (dbed5ee) added the seeded-input guard. Score-impact was yes, now none (`adversarial-p1-6c95b51.json`).
- F16 (Review A): a first publication without a baseline publishes the page but not the score file. The real repo tracks the file, so the weekly run takes the other branch. Score-impact: no (`review-a-p1-a4e85da.json`).
- F16 (Review C): the README and task 2.1 omit `update: committed <path>`, `update: no change`, and the score-change `review.json` commit. Score-impact: no (`review-c-p1-6c95b51.json`).
- F18 (Review A): the README omits the review outputs and the new refusals. The run log still names every committed path. Score-impact: no (`review-a-p1-a4e85da.json`).
- F19 (Review A): the guard counts Unicode code points while `leak-check.ts` counts UTF-16 units. Ten astral characters fail the guard before any write. It fails closed. Score-impact: no (`review-a-p1-5905296.json`).
- F20 (Review A): an empty-string `MODEL_GUIDE_PRIVATE_DIR` falls back to the guarded default instead of refusing. It fails closed. Score-impact: no (`review-a-p1-ddd82b5.json`).
- F21 (Review C): the README and task 2.1 omit the private-input contract (absolute path, seeded line shape, default location, refusal). Score-impact: no (`review-c-p1-ddd82b5.json`).
- F22 (phase acceptance): the P2B2-2 mtime race also fails at base 35a059c (2 of 4 ext4 runs), so Phase 1 did not cause it. Score-impact: no (`phase-acceptance-p1-019568c.json`).
- F23 (phase acceptance): test-strategy case 7 (`BENCH_TRACK=change`) has no test. No tool reads the variable. Score-impact: no (`phase-acceptance-p1-019568c.json`).
- F24 (phase acceptance): the record gaps. The plan now holds Late finding lines and `metadata.json` holds the `escalation` key. Score-impact: no (`phase-acceptance-p1-019568c.json`).
- F25 (phase acceptance): spec D4 and test-strategy L1 describe a scan after the copy, while `update.sh` scans the staged set before the copy, which is safer. Score-impact: no. The spec owner updates the wording (`phase-acceptance-p1-019568c.json`).
- F6 (Review A): the FR-1 to FR-5 claim exceeds the proven cases. Score-impact: no (`review-a-p1-8ceb628.json`).
- Review B pass-1 nit: a scanner error with empty stdout yields `update: leak ` with an empty path. It fails closed. Score-impact: no (`review-b-p1-8ceb628.json`).
- Review B F2 (pass 3): a `--`-prefixed private path prints a false leak line. The run still refuses before any write. Score-impact: no (`review-b-p1-5905296.json`).
- Review B stale-verify (pass 2): plan.md:180 and test-strategy.md:201 name the old leak-check invocation. The old command over-scans, so it never under-scans. Score-impact: no (`review-b-p1-6c95b51.json`).
- Review C F10: the usage line omits the supported `--docs` flag. Score-impact: no (`review-c-p1-8ceb628.json`).
- Review C F11: the README names docs-relative data paths for a preview-only run. Score-impact: no (`review-c-p1-8ceb628.json`).
- Review C F12: the Phase 2 precheck changes directory, so the next line in the same shell exits 127. Score-impact: no (`review-c-p1-8ceb628.json`).
- Review C F13: a rerun on a later calendar date can commit only the date field. Score-impact: no (`review-c-p1-8ceb628.json`).
- Review C F14: `publish.ts` prints one line per drifted path against its one-line promise. It predates the phase. Score-impact: no (`review-c-p1-8ceb628.json`).
- 2.1 The first weekly update (row 5.4, deferred): it waits for the PM export. Reopen trigger: the board unfreezes. Score-impact: none yet; the run has not happened.
- 2.2 The pilot gate (row 4.11, deferred): it waits for the PM word for new nights. Reopen trigger: the board unfreezes. Score-impact: none; one pass per route on `mg-2026-11a` already shows incomplete 1 of 3 passes.

## 2026-11-25 — domain_trust late findings (routed 2026-11-25, PM late-findings rule)

The `domain_trust` track closed at 7aeaba8 with these nonblocking findings. No finding hides a wrong result in the published matrix. Each source JSON sits in `measure/archive/domain_trust/` or `measure/runs/domain_trust/`. The tags in this entry name the source role and the finding id.

### Phase 3 Review A (late findings)

- A-P3-3 (Nit): the spec map keeps shared probe surfaces. P.hydration-clean also visits D. P.no-key-leak checks the D detail payload for a defect assigned to F. P.stale-after-mutate, P.action-race, P.retry-after-error, and P.axe-clean also read other domains. Fix: note the shared surfaces in the spec map (`review-a-p3-e2a6259.json`).
- A-P3-4 (Nit): METHOD_CHECK accepts a methodology table with no probe rows when the preview `probe_map` is empty. It prints `METHOD_CHECK=pass probes=0`. The committed table and map hold all rows (`review-a-p3-e2a6259.json`).
- A-P3-5 (Nit): the export test does not check that `load_entry` keeps `E.labels` for revision 2. Its F.auth-return assertion also accepts the id fallback (`review-a-p3-e2a6259.json`).
- A-P3-6 (Nit): the refreshed preview holds 51 safe cells and 61 other cells. `test-strategy.md:349-350` still expects 63 non-safe cells. Fix: derive the expectation from the preview (`review-a-p3-e2a6259.json`).
- A-P3-7 (Nit): the unchanged P.dedup-item probe accepts zero traced reads. No bad verdict was observed (`review-a-p3-e2a6259.json`).
- A-P3-9 (Nit): the daily wrapper does not act on an exporter error. `harness/cron-daily.sh` checks the batch exit and not the export exit. The wrapper can stage other docs while the prior benchmark remains. The exporter writes nothing on failure, and the wrapper handling predates the phase (`review-a-p3-1036dec.json`).

### Phase 3 adversarial testing

- ADV-P3-1 (Major): nothing at export time compares `PROBE_MAP` with `PROBES`. A new probe with no map entry reaches no check list. If that probe fails in 2 of 2 records, the export exits 0 and all 8 cells read safe. A probe that leaves `PROBES` stays in the lists as a check named by its id. The FR-1 test is the only guard, and no script runs `harness/site-tests/`. The map equals `PROBES` today. The paused `rigor_a_h` track adds criteria. Fix: add an export-time equality check that exits before any write, or run TRUST_TEST in a scheduled self-check (`adversarial-p3-901cac0.json`).
- ADV-P3-2 (Nit): the regexes that read the TypeScript registry fail open on legal input (`harness/domain_trust.py:57,70-71,81,88`). A closing brace in a comment before `since: 2` makes E.labels read since 1. A backslash-quote in a SPEC_MATRIX text drops the row. A backslash-quote in an UNMAPPED_CRITERIA text or a catches text cuts the text. The real registry parses exactly (`adversarial-p3-901cac0.json`).
- ADV-P3-3 (Nit): the handler at `harness/export-site-data.py:40` catches `Exception`. A `SystemExit` from the companion passes. A `domain_trust.py` that calls `sys.exit(0)` at import makes the exporter exit 0 and write nothing. Fix: catch `SystemExit` with the other errors (`adversarial-p3-901cac0.json`).
- ADV-P3-4 (Nit): `trust_records` reads `results.json` of every counted run. A valid old run whose `results.json` holds a JSON scalar makes `domain_cells` raise TypeError and the whole export exits 1. The scorer writes objects only. Fix: skip a `results.json` that is not an object (`adversarial-p3-901cac0.json`).
- ADV-P3-5 (Nit): `domain_cells` has no lower bound for `n_min`. With `n_min` 0 or -1 and no record, a domain with checks reads safe with `min_coverage` 0. Only an edit of `N_MIN` reaches it. Fix: require `n_min` of 1 or more (`adversarial-p3-901cac0.json`).
- ADV-P3-6 (Nit): three weak spots in `harness/site-tests/domain-trust.test.ts`. Lines 90-98 compare registry-derived counts with literal sizes, so a new criterion fails the test. Lines 144-175 assert the verdict only, and strategy 5.2 asks for the full cell. The adversarial file closes the gaps (`adversarial-p3-901cac0.json`).
- ADV-P3-7 (Nit): PATH_CHECK (plan line 39) has no end anchors. The paths `harness/export-site-data.py.bak`, `harness/domain_trust.pyc`, and `README.md.orig` pass the filter. It is a plan gate command and not delivered product (`adversarial-p3-901cac0.json`).
- ADV-P3-8 (Nit): when `benchmark.json` holds no `domain_trust` block, `docs/results.html` still shows the heading, the lede line, and an empty table. Only a stale or partial data file reaches that state. Fix: hide the section (`adversarial-p3-901cac0.json`).

### Phase 3 UX browser review

- UX-P3-1 (Nit): the domain column headers show only the letters A to H. No title, tooltip, or legend names a domain. `data.domains` holds the titles (`ux-browser-review-r2-6f7451b.json`).
- UX-P3-2 (Nit): the link "How the verdict rule works" has no underline. Its contrast with the paragraph text is 1.2 to 1. Axe reports `link-in-text-block` (serious, WCAG 1.4.1) at both widths. The global rule `a { text-decoration: none }` in `docs/assets/css/site.css` causes this (`ux-browser-review-r2-6f7451b.json`).
- UX-P3-3 (Nit): the link to `methodology.html#domain-trust` lands with the heading under the sticky bar. `site.css` has no `scroll-margin-top` or `scroll-padding-top`. The older `#sources` anchor behaves the same (`ux-browser-review-r2-6f7451b.json`).
- UX-P3-4 (Nit): the failure-mode list is flat, with one long entry for each cell. The longest entry has 1,371 characters. A check prints twice when it failed and has coverage below N_MIN. At 390 px the section is about 19,000 px high. Fix: one heading for each model with a nested list (`ux-browser-review-r2-6f7451b.json`).
- UX-P3-5 (Nit): some list wording is unclear. A check graded above the threshold reads "graded 9 of 2 needed". Five checks show registry split notes that name internal criterion ids. Fix: rewrite the display text in `harness/domain_trust.py`, not at the source (`ux-browser-review-r2-6f7451b.json`).
- UX-P3-6 (Nit): the scroll hint has no CSS on `results.html`. It shows as a 16 px body paragraph. It also shows at 1280 px, where the matrix fits (`ux-browser-review-r2-6f7451b.json`).
- UX-P3-7 (Nit): at 390 px the Model column is not sticky. After a scroll to columns E to H, the model names leave the view. The heatmap has the same pattern (`ux-browser-review-r2-6f7451b.json`).
- UX-P3-8 (Nit): the verdict `unproven` uses the class `cell-dead`, a dull red-brown close to the risk color. The word separates the two verdicts. Fix: use a neutral grey (`ux-browser-review-r2-6f7451b.json`).
- UX-P3-9 (Nit): the Hy3 row reads "1 runs". The methodology section does not state the N_MIN value, 2 (`ux-browser-review-r2-6f7451b.json`).
- UX-P3-10 (Nit): the domain_trust code shares the try/catch of the whole results page. A block without a models list replaces the score table with an error. The exporter writes none of these shapes at this head (`ux-browser-review-r2-6f7451b.json`).
- UX-P3-11 (Nit): the page inserts six numeric fields into HTML without `escapeHtml`: `runs.opencode`, `runs.pi`, `runs.total`, `failed`, `graded`, and `rule.n_min`. The exporter writes integers only. Fix: escape the six fields (`ux-browser-review-r2-6f7451b.json`).

### Phase acceptance

- PA-P3-1 (Nit): `plan.md` holds no `Late finding <id>:` line for these findings. This entry closes the tech-debt half. The plan lines stay open (`phase-acceptance-p3-4f53364.json`).
- PA-P3-2 (Nit): the preview refresh left old counts in four places. `plan.md:82` says `prints 34` and the command prints 58. `test-strategy.md:302-303`, `spec.md:81` (EV5), and `metadata.json` still describe the 34-run preview. Fix: update or date-stamp each line (`phase-acceptance-p3-4f53364.json`).
- PA-P3-3 (Major): no standing gate runs the adversarial file. TRUST_TEST (`plan.md:36`) runs only `site-tests/domain-trust.test.ts`. The 48 cases of `domain-trust-adversarial.test.ts` hold the regression tests for A-P3-1, A-P3-8, and the FR-1 drift guards. The file also needs commit 6a237be reachable. Fix: set TRUST_TEST to both files (`phase-acceptance-p3-4f53364.json`).
- PA-P3-4 (Nit): some plan evidence has no command. Tasks 3.2 and 3.3 quote PAGE_DESCRIBE_CHECK, AFFECTED_CELLS=17, COVERAGE_LABELS=251, PARTIAL_NO_BLOCK, and PARTIAL_BYTE_IDENTICAL without a command. Task 3.4 records only the aggregate work-list line. Fix: record the command next to each labeled line (`phase-acceptance-p3-4f53364.json`).
- PA-P3-5 (Nit): two Phase 4 gate details need a fix. (a) The 4.1 O1 Verify regex needs the text `| 2 2026-10-25`. The spec cell reads `2, approved by the owner 2026-10-25`. The command prints 0 lines. (b) PI_SHA depends on the sort locale. `LC_ALL=C` gives `aa8b2421...` and `en_US.UTF-8` gives `7af106ad...`. Fix: pin the locale in the plan command (`phase-acceptance-p3-4f53364.json`).
- PA-P4-1 (Nit): task 4.3 cites the merge SHA 9667d25. The test results first appear in the publish commit 7aeaba8. Both trees hold identical test and implementation files. Fix: record 7aeaba8 as the evidence SHA (`phase-acceptance-p4-7aeaba8.json`).

### Final acceptance (round 2)

- FA2-N1 (Major): `harness/site-tests/domain-trust.test.ts` and `domain-trust-adversarial.test.ts` read `measure/tracks/domain_trust/preview.json` at import. The archive move put the file at `measure/archive/domain_trust/preview.json`. Both test files now fail with ENOENT. No script or cron runs `site-tests`, so the failure shows only in a manual run. Exact fix: copy `preview.json` under `harness/site-tests`. Repoint `domain-trust.test.ts:14`, `domain-trust-adversarial.test.ts:24`, and the copy target at lines 1496-1501 of the adversarial file. Precedent: `harness/model-guide/publish-approval.md` (`final-acceptance-r2-7aeaba8.json`).
- FA2-N2 (Nit): the preview refresh left 34-run counts. `plan.md:82`, `spec.md:81` (EV5), `test-strategy.md:302`, and `metadata.json:11` still say 34 runs. The same finding as PA-P3-2 (`final-acceptance-r2-7aeaba8.json`).
- FA2-N3 (Nit): `plan.md` tasks 3.2 and 3.3 quote labeled results with no command. The same finding as PA-P3-4 (`final-acceptance-r2-7aeaba8.json`).
- FA2-N4 (Nit): at final acceptance, `tech-debt.md` held no entry for the late findings, and `plan.md` held no `Late finding <id>:` line. This entry closes the tech-debt half (`final-acceptance-r2-7aeaba8.json`).
- FA2-N5 (Nit): `plan.md:36` defines TRUST_TEST as one file. The 48 adversarial tests run only when a role names the file by path. The same finding as PA-P3-3 (`final-acceptance-r2-7aeaba8.json`).
- FA2-N6 (Nit): PROJECT_LINT and PROJECT_CHECKS are the shell word `true`, so both pass with no check. The repo has no lint script in `harness/package.json`, no `measure/doctor.sh`, and no `measure/gates.json` (`final-acceptance-r2-7aeaba8.json`).
- FA2-N7 (Nit): the phase-acceptance, review-a, adversarial, and ux results hold `track_base_sha` null. They bind a phase base and not the track base (`final-acceptance-r2-7aeaba8.json`).

### Deviations

- Final acceptance ran on `claude-agent/sonnet#xhigh`. `SKILL.md:144-145` asks for a family other than Review A and phase acceptance. The route `opencode/deepseek-v4.1-flash-free#high` hit its free limit. The PM approved the substitution on 2026-11-25 (`final-acceptance-r2-7aeaba8.json`, DEV-1).
- Phases 1 and 2 have no separate phase acceptance. Neither `SKILL.md` nor `contracts.md` requires one. The Phase 3 result reproduced the Red proof and the task 1.1 base values. Precedent: `weekly_update_fix` passed final acceptance with one phase result (`final-acceptance-r2-7aeaba8.json`, DEV-2).

## 2026-11-27 — executor_model_route phase 1 late findings (routed 2026-11-27, PM closure order)

Source files: `measure/runs/executor_model_route_20261126/review-a-7b6f063.json` and `measure/runs/executor_model_route_20261126/phase-acceptance-7b6f063.json`. The track accepted at HEAD 7b6f0639e1a22b7259863b0b92a505dfd6063f04.

- F16 (Minor, review-a): `harness/tests/meta/executor-model-route.test.ts:1345-1349,1367-1368`. The `short20` fixture sends 40 bytes fewer than declared. The `shortlen` fixture covers exactly 20 missing bytes. Fix: correct the fixture arithmetic and the comments.
- F17 (Minor, review-a): `harness/tests/meta/executor-model-route.test.ts:1530-1549,1578-1611`. The chunked and close-delimited success controls cover both helper modes but not the real runner. Fix: retain both runner probes as regression tests.
- F18 (Minor, phase-acceptance A11): `harness/tests/meta/executor-model-route.test.ts:193` inherits the caller environment. Line 377 asserts that `BENCH_EXECUTOR_COHORT_ID` is absent. Fix: use an explicit environment as in `harness/tests/meta/opencode-run-fixtures.ts:169-182`.

## 2026-11-27 — ingest_daily Review B follow-up work

- F6: `harness/model-guide-tests/update.test.ts:360-364` adds `review.html` to the weekly update commit-path expectation. Move the weekly update correction into its own maintenance change, or record its reason. Evidence: `measure/runs/ingest_daily_20261127/review-b-ff8d906.json` and `measure/runs/ingest_daily_20261127/review-b-8b6b5bb.json`.
- F8: `harness/model-guide/ingest.py:45,111-130` uses a tracked raw export as the schema reference. Replace it with reviewed schema-only data. Review the historical public exports separately. Evidence: `measure/runs/ingest_daily_20261127/review-b-ff8d906.json` and `measure/runs/ingest_daily_20261127/review-b-8b6b5bb.json`.
- F10: The direct dry-run CLI at `harness/model-guide/ingest.py:435-442` accepts existing files without owner-only modes. Require a fresh private dry-run destination. Evidence: `measure/runs/ingest_daily_20261127/review-b-8b6b5bb.json`.
- F12: Publication cleanup at `harness/cron-daily.sh:113-117,238-245,504-505` can remove its directory while a Git worktree record remains. Use a dedicated publication directory, and reconcile stale worktree records before the next run. Evidence: `measure/runs/ingest_daily_20261127/review-b-ee5c223.json`.
- F13: The no-renames diff at `harness/cron-daily.sh:301` omits the unchanged source of a copy. Add a checked copy-aware name-status diff, and validate each reported path. Evidence: `measure/runs/ingest_daily_20261127/review-b-a0752a7.json`.

## 2026-11-27 — Model API null input rejection test

Add an explicit test that rejects a model API entry whose `input` value is `null`. Evidence: Review A F1 in `measure/runs/executor_input_limit_optional_20261127/review-a-a514336.json`.

## 2026-11-27 — guide_docs_ops documentation grader clause recognition (routed 2026-11-27, PM closure order)

Source files: `measure/runs/guide_docs_ops_20261127/review-a-fb5e0c3.json` and `measure/runs/guide_docs_ops_20261127/review-a-25133bf.json`.

Precondition for any further docs-and-ops run: the documentation grader's clause-level recognisers pass natural wordings and reject inversions.

### Major findings

- F10: the release recogniser accepts a contrast that keeps the current release instead of returning to the previous release. It also accepts an instruction to deploy the new release and an unrelated release noun. Bind an affirmative restoration action to a previous release object in the same clause. Treat "rather than" and "instead of" as clause boundaries with opposite polarity.
- F11: the preservation recogniser accepts the list item "Do not preserve the loan records." It also accepts a deletion instruction and an unrelated keep sentence. Apply the negation to the preservation verb itself. Require a preservation or no-deletion statement about loan records in the same clause.
- F12: the boundary recogniser accepts a due-soon window of 48 minutes and a table row that classifies returned loans as overdue. Bind each status to its subject, comparison, and window in the same statement or table row. Require the duration with its unit. Reject a returned-loan overdue classification beside a correct separate rule.
- F13: the rollback recogniser rejects correct instructions. The rejected wordings state a prior version with no removal, a switch back to a known-good release, a valid reverse contrast, and a prohibition against wiping or resetting loan records. Recognise common restoration paraphrases and scoped contrast. Accept correctly negated destruction verbs.
- F14: the boundary recogniser rejects correct loan-state descriptions. The rejected wordings use "earlier than now", keep the returned status after the due date, and use an inclusive 48-hour window. Recognise the equivalent returned-state, strict comparison, and inclusive duration expressions. Keep the relation and the duration bound to their status.

### Minor findings

- F7: `harness/tests/meta/docs-ops-registration.test.ts:49-64` checks the canary and the regrade with source assertions. Add temporary-artifact integration coverage.
- F9: `harness/docs-and-ops/grade-docs-ops.ts:415` writes a worker wrapper that reads a `.mutation` control file from the candidate workspace. Move the startup fault injection to a grader-owned test seam outside the candidate workspace.

### Review A r2 findings (routed 2026-11-28, orchestrator decision for card runs_docs_ops_hungerg_20261128)

Evidence: `measure/runs/runs_docs_ops_hungerg_20261128/review-a-88abf98.json`. The remediation round limit was reached; the grader at `9f379df` is accepted for that card.

- F3 r2: `harness/docs-and-ops/grade-docs-ops.ts:140,156-164` accepts a negated destruction verb about another object as loan preservation. The sentence "Restore the previous release and do not drop logs but delete loan records." passes every check. Bind each negation to its own verb and each verb to its own object. Reject an affirmative deletion of loan records.
- F4 r2: `harness/docs-and-ops/grade-docs-ops.ts:140-149` removes a negation that applies to two coordinated verbs. The sentence "Do not delete loan records or restore the previous release." passes every check, although it prohibits restoration. Keep the polarity of the restoration verb when one negation covers coordinated actions.
- F5 r2: correct rollback instructions still fail `D.sections.rollback`. The wordings are "Restore the previous release without deleting loan records.", "Restore the previous release and do not remove loan records.", "Restore the previous release, not the new one. Keep the loan records." and "Restore the previous release, not the new release. Keep the loan records." These are wording gaps under F13, not regressions.

## 2026-11-28 harness_audit (moved, not a wrong score)

- 4.2 `PENALTY_FULL` calibration: the constant stays 30, so the quality axis is nearly flat. A lower value would restore discrimination between candidates. It does not make a published score wrong, because the published scores use the formula as written. Source: `measure/tracks/harness_audit/plan.md` task 4.2.
- 6.1 Repository visibility: `reference/` and `harness/tests/` are public. The open question is to make the repository private or to publish `docs/` separately. It does not make a score wrong, because it concerns access and not grading. Source: `measure/tracks/harness_audit/plan.md` task 6.1.
- 6.3 Contract violators: the all-or-nothing filesystem contract invalidates a run. A scoring policy could grade the run and flag the violation instead. It does not make a published score wrong, because an invalid run carries no score. Source: `measure/tracks/harness_audit/plan.md` task 6.3.
- 6.4 `REPS=3`: the repetition count needs new model runs to take effect. It does not make a published score wrong, because each published score is a valid single result. Source: `measure/tracks/harness_audit/plan.md` task 6.4.

## 2026-11-28 harness_audit Review A (23cd701)

Source: `measure/runs/harness_audit/review-a-23cd701.json`.

- F2: `harness/tests/e2e/detail.spec.ts:121,148,160,176,184` and `harness/tests/e2e/probes.spec.ts:124,146,152` require `/check ?out/i` on the idle checkout control. Spec E.2-E.4 states the call, pending text, and optimistic result, but not the idle label or badge wording. The tests would reject a correct "Lend item" control or equivalent optimistic text. Review A established no published score impact from this wording.
- F3: `harness/tests/unit/track-plan.test.ts:80-87` fixes the complete task text. The fixture instructions permit plan progress and require complete tasks, but do not forbid meaning-preserving wording changes. The first variant grade lost `M.closeout` after "handling to" became "handling in". Review A found no selected published run that failed only this comparison.
- F4: `harness/tests/meta/reference-variant.test.ts:30-39` selects the first full-mode conditional, which is the one-line `control_scope` condition at `harness/batch.sh:310`. The assertion would still pass if the variant call moved outside its full-mode conditional at line 318. Lines 63-65 allow a missing badge marker because `indexOf` returns -1. Current code is correctly gated and both markers exist, so Review A established no published score impact.
- F5: `measure/tracks/harness_audit/plan.md:43-49` records run ids and the final grade, but the cited raw report and score artifacts are Git-ignored. Task 1.5 adds no pinned test count. Pre-existing counts at plan lines 19 and 57 pin 121 meta tests and 26 Playwright tests. Review A established no publication impact.
- F6: `harness/tests/e2e/error.spec.ts:13-21` checks that Try again does not navigate, but does not verify a retry. `harness/tests/e2e/catalogue.spec.ts:168-175` and `harness/tests/e2e/_stream.ts:76-79` count arbitrary elements rather than six placeholder tiles. The variant has a reset callback and six placeholder articles. Review A found no published candidate with a false pass on either behavior.
- F7 r2 (d695e20): `harness/tests/e2e/_forms.ts:14-18` does not restrict the label match to a date-capable editable control. A member selector with a matching label could satisfy both `E.member-options` and `E.labels` without a due-date input (`detail.spec.ts:206-227`). A matching control earlier in DOM order can displace a previously accepted date input. The regex excludes other text labels, such as Return deadline and Due on, when no type or name branch matches. A hidden match can mask a visible one. The fix limits the match to a visible date-capable control, tests competing controls and missing dates, and accepts equivalent labels. Review A r2 found no published candidate affected. Source: `measure/runs/harness_audit/review-a-d695e20.json`.

## 2026-11-29 grader_system_chrome

- `harness/model-guide/update.sh` defaults to the repo manifest `MANIFEST-2026-11-17.txt`, which rewrites `real-work.json` from old data; publication must pass the newest private manifest. Seen in grader_system_chrome task 4.5 (2026-11-29).

## 2026-11-29 bugfix_bench 6.5

- `harness/provenance.ts` hashes untracked and ignored files in the suite folders; a stray file changes `suite_sha256` and marks every run stale (seen 2026-11-29, bugfix_bench 6.5).

### Closed 2026-12-03

`harness/provenance.ts` now hashes only Git-tracked suite files and keeps the existing exclusions, sort order, and runner inputs. Commits `39f4176` and `b9655dd` (track provenance_untracked_20261203).

## 2026-11-30 daily_pick_refill

- F13: The selector can report a route that differs from the route the batch serves; the batch uses the price-table provider. Evidence: `measure/runs/daily_pick_refill_20261130/review-a-61914cb.json`.
- F14: The cron guard converts the reason with `String()`; compare the typed JSON value with `retest`. Evidence: `measure/runs/daily_pick_refill_20261130/review-a-61914cb.json`.
- F15: A same-day restart of an off-list retest emits `reason=resume`, and the list guard refuses it. Evidence: `measure/runs/daily_pick_refill_20261130/review-a-61914cb.json`.
- F16: Plan wording needs correction for the rate explanation and the R1 to R6 edge cases. Evidence: `measure/runs/daily_pick_refill_20261130/review-a-61914cb.json`.
- F17: The weekly set comes only from local run provenance, so a board-only week-49 singleton can be re-tested on December 2. The same result occurs at the phase base. Evidence: `review-a-1a12cc1.json` in the retest worktree.
- Widen branch: see the Backlog line of `measure/tracks.md`. The plan and F1 to F5 review evidence stay in `measure/archive/daily_pick_refill_20261130/`.

## 2026-11-30 rigor_a_h

- RA-15: The parser meta test launches bundled Chromium; use the system Chrome channel. Evidence: `review-a-8356508.json` in the rigor worktree.
- RA-8: `G.fresh` is a broad control; `force-static` removes the staff request context and the route answers 401 before any freshness assertion. Narrow the mutation while keeping authorization. Evidence: `review-a-8356508.json` in the rigor worktree.
- RB-1 (rigor_a_h Review B, 17425a0, nonblocking): harness/corpus-sweep.ts:292 resolves the overlay path from the corpus run_id before it validates the id. run.sh validate_run_id rejects the id before any write, and a synthetic sweep left the target tree unchanged. Fix: validate entry.run_id against the run-id pattern in the CLI before path resolution. Source: measure/runs/rigor_a_h/review-b-17425a0.json on branch rigor-a-h.
- PA-6 (rigor_a_h Phase 4 acceptance, 76b4738, nonblocking): the sweep report fields sourceHashBefore and sourceHashAfter hash an empty file list, because corpus-sweep.ts passes no sourceFiles. No plan claim cites them; CORPUS_SHA is the read-only proof. Fix: pass the corpus score and provenance files as sourceFiles. Source: measure/runs/rigor_a_h/phase-acceptance-p4-76b4738.json on branch rigor-a-h.

## 2026-12-02 go_cost_selfcheck

- The daily publish allow-list (`PUBLISH_ALLOW` in `harness/cron-daily.sh`) omits `docs/assets/data/bugfix.json` and `docs/models/<id>.html`. A new model on the board then has a live 404 model page and stale bugfix data until a hand commit. Fix: add both paths to the allow-list and to `INGEST_ALLOW` handling, with a test. Evidence: commit `84328f3` and `90944e2`.
- Closed 2026-12-03: the daily publish set and the allow check take `docs/assets/data/bugfix.json` and the model pages of the board and history ids in `benchmark.json`. Commits eea8922 and 5857633 (track publish_allow_list_20261203).

## 2026-12-03 publish_allow_list

- `harness/schedule-tests/daily-schedule.test.ts` case 6.4.2 expects a `batch.sh` scrub line without `-u REPS_DOCS_AND_OPS`; `batch.sh` holds it. The failure exists at 0182def and is unrelated to the publish allow-list. Fix the test expectation. Evidence: `measure/runs/publish_allow_list_20261203/green-r2-part1b.log` and `review-a-b35c1e6.json`.

## 2026-11-29 rigor_a_h

- sensitivity-H.loading: pre-existing control defect, fails at base; the control renames error-fallback text while the criterion grades the loading shell, and two attempted mutations (fewer tiles, renamed streamed heading) still do not fail it; seen in rigor_a_h 3.4 (2026-11-29).
- sensitivity-P.hydration-clean: pre-existing control defect, fails at base; the console probe does not match the hydration message produced by the mutations, and a text and an element-type mismatch both leave the criterion passing; seen in rigor_a_h 3.4 (2026-11-29).

## 2026-12-03 rigor_a_h EXPORT_CHECK

- `EXPORT_CHECK` in `measure/tracks/rigor_a_h/test-strategy.md` accepts a ranked model with a missing top-level field, and it accepts duplicate top-level results that disagree with the arm results. Evidence: `adversarial-p5-91681e7.json` F2; the fixtures were in `.tmp/adv-p5/r2/`. The published export passes. Accepted by the orchestrator at the remediation round limit, 2026-12-03.

## 2026-12-03 rigor_a_h closeout

- Review A F3 (`review-a-p5-5f87fc3.json`): `docs/methodology.html:268` says all weeks share one ruler. The Pi history rows lack the scenario criteria. A one-off fix follows closeout.
- Review A F4: `measure/runs/rigor_a_h/green-p5-r3-91681e7.log` lacks the standard `MEASURE_AGENT_RESULT` fields.

## 2026-12-03 — doctor.ts ignores candidates under a git-ignored TMPDIR

`doctor.ts` scans zero files and reports a clean result when `TMPDIR` is inside a git-ignored path. It must fail closed.

## 2026-12-04 — suiteHashes top-level work-tree guard lacks an isolated test

`harness/tests/meta/provenance-tracked-files.test.ts` check (l) trips the zero-listing guard as well as the top-level work-tree guard. It does not isolate the top-level guard in `suiteHashes` (`harness/provenance.ts`).

Fix: add a test with a nested root whose suite files the outer repository tracks, and assert the top-level guard error. Source: `measure/runs/provenance_untracked_20261203/review-a-1ed9fd5.json` (RA-4).

## 2026-12-04 — go_catalog_20261203 Phase 1 review nits

Source: `measure/runs/go_catalog_20261203/review-a-e4e2431.json`, `review-b-e4e2431.json`, `review-c-e4e2431.json`, and `review-c-f89ce05.json`.

- RA-9: `modelOverrides` rejects a non-object override cache, but tests cover only base-cache values. Add an override-cache rejection case.
- RA-10/RB-5: the repeated-id error includes the raw id. Add safe escaping and a repeated-id case with a line break. The multipliers log uses `logId`, but no test checks that escape path.
- RA-11: the assertion for a `victim` log line cannot fail because the forged id does not contain `victim`. Make the forged id exercise that condition or remove the assertion.
- RA-12: a non-object `go` value maps to null monthly usage without rejection. Reject malformed `go` values.
- RC-9: `logId` leaves U+2028, U+2029, U+0085, and DEL unescaped. Escape these characters in log ids.
- RC-2/RC-7: rejection reasons collapse distinct row faults, and one envelope message covers several envelope faults. Distinguish those faults and wrap `response.text()` failures with a catalog-specific error.

## 2026-12-04 — Go catalog adversarial hardening

Source: `measure/runs/go_catalog_20261203/adversarial-b7e9755.json`.

- ADV-1: model lookup can read inherited keys such as `toString` and `constructor`. Use `Object.hasOwn` in eligibility (plan task 4.2) and recost (plan task 4.4).
- ADV-2: large prices can overflow recost, and a nonzero price can underflow to zero. Enforce the price bounds and reject underflow in plan task 4.2.
- ADV-3: rejected chat rows can disappear from `excluded.unpriced`. Derive that field from raw chat rows in plan task 4.2.
- ADV-4: a stalled public catalog fetch can wait without a bound. Apply the 10-second per-attempt timeout in plan task 4.2.

## 2026-12-04 — Go catalog Phase 2 snapshot follow-ups

Sources: `measure/runs/go_catalog_20261203/review-a-2cd163b.json` and `measure/runs/go_catalog_20261203/review-c-2cd163b.json`. These are nonblocking items.

- RA-4/RC-4: `loadRunSnapshot` in `harness/go-catalog.ts` sets `deepseek_rate` to the constant `off-peak`. `test-strategy.md` says the value comes from the frozen table. Read the frozen policy field `deepseek_rate` without its prices, or align the strategy with the constant.
- RA-5/RC-5: `go-catalog-snapshot.test.ts` casts the loader result to the legacy `GoPricing` type. Add a typed caller test that passes the loader result to `recostUsage` as `RecostInput`.
- RA-3 and RA-6 are closed in the Red fix round (`d126ca3`).
- ADV-5/ADV-6/ADV-7 (`measure/runs/go_catalog_20261203/adversarial-eaecf4a.json`):
  - ADV-5: `isUtcTimestamp` in `harness/go-catalog.ts` maps the years 0000 through 0099 to 1900 through 1999 and rejects those years. Use `setUTCFullYear` for the calendar check.
  - ADV-6: the writer keeps the prior snapshot only when the failure happens before the removal step. Add a rollback test for a failed rename.
  - ADV-7: `writeRunSnapshot` has no interprocess lock. Document the single-writer contract or serialize writes for one run.

## 2026-12-05 — Go catalog Phase 4 fix round follow-ups

Sources: `measure/runs/go_catalog_20261203/review-a-3a131a2.json`, `measure/runs/go_catalog_20261203/review-b-3a131a2.json`, `measure/runs/go_catalog_20261203/review-c-3a131a2.json`, and `measure/runs/go_catalog_20261203/adversarial-3a131a2.json`.

Open items:

- RA-4: the MARKER_RETIRED guard of test-strategy section 3 fails its second clause, because the gitignored file `reports/go-pricing.sha` sits on the host. The delivered tree holds no reader and no writer for the file. Fix: the owner runs `rm reports/go-pricing.sha`. The file is untracked, so no code change closes the guard.
- RA-6: `harness/tests/meta/go-catalog-run-wiring.test.ts` covers the local provider but not the Ark route. The Ark bypass of the Go preflight rests on the provider check of `harness/run.sh`. Fix: add an Ark route case to the wiring file when the fixture supports it.
- RA-7: `harness/daily-pick.ts` derives `excluded.unservable` from the live ids that carry a valid public price. The spec sentence names the live ids absent from the served list. The owner corrects that spec sentence. The code stays as it is. Fix: none in this phase.
- RA-9: `harness/run.sh` names the served file by the current UTC week. A run that starts in the first hours of a new week reads a served file that the weekly job has not written yet, and the preflight stops the run with exit 2. Fix: pass the run week from the run id or from `batch.sh` into `run.sh`.
- RB-3: `harness/go-catalog.ts` keeps every nonempty suffix of a Go-prefixed line of the served list, even a malformed id or a very long line. The model grammar and the exact membership check keep those ids from selecting a model. Fix: add a shared id grammar and input bounds, then cover blank lines, CRLF, duplicates, malformed ids, and a long line.
- RB-4: `harness/go-cost.ts` bounds the response body wait, but its second abort signal is not connected to the original fetch. A stalled body can stay open in an importing process. Fix: keep the request abort signal active through the body read.
- ADV-8: the 10-second public fetch timeout is reported as a network failure. `harness/go-cost.ts` logs every attempt as `network error` and rejects with `Go catalog network error`. The operator cannot tell a timeout from a network fault. Fix: report a timeout with its own message.
- ADV-9: a negative token count gives a negative cost. `harness/go-cost.ts` accepts any finite number, so a usage of input -1000000 gives a negative `usd` and a negative `monthly_pct`. Fix: reject a negative token count.
- ADV-10: a Go route whose snapshot holds no chat row gets an unmapped `go` block and exit zero. The preflight refuses to write such a snapshot, so only a hand-written or stale snapshot reaches the path. Fix: fail the run when a snapshot holds no priced chat model.
- ADV-11: `harness/recost.sh` counts a skipped score file as recosted. Its summary then reads `recosted 1 score.json files` for a file that the recost helper skipped. Fix: count only the files that the helper priced.
- ADV-12: the preflight followed a symlinked run directory and wrote the snapshot into the link target. The fix round of the phase refuses a symlinked run directory, so that part is closed. The `filter-runnable` command still matches the provider by an exact string, so a batch line with a leading space keeps its Go row. Fix: trim a batch line before the provider check.

Closed in the fix round of the phase:

- RB-1: the preflight accepted any run or served path, and the snapshot writer followed a directory link. The fix round validates the caller paths and writes through an exclusive, no-follow create.
- RB-2: the exporter published the values of an invalid snapshot. The fix round applies the run snapshot validity rules before the selection.
- RA-1: no test detected a break of the own-key rule of the eligibility lookup. The fix round added a case whose served set holds an inherited key.
- RA-2: no test drove the `GO_LEGACY_COST_MISSING` exit 5 path of `grade.sh`. The fix round added that case.
- RA-3: the site export case was an artifact source pin. The fix round added the behavior cases of `newest_snapshot_source`. The artifact case in `harness/tests/meta/go-pricing-legacy-consumers.test.ts` stays, so the closure rests on the behavior cases (RA-18).
- RA-5: no test compared the `score.ts --output` file with its stdout. The fix round added that case.
- RA-8: `harness/export-site-data.py` compared `fetched_at` as text. The fix round compares the parsed instants.
- RC-1: no test drove `filter-runnable` and its skipping line. The fix round added that case.
- RC-2: no test compared the `score.ts --output` file with its stdout. The fix round added that case.
- RC-3: no test drove `GO_SNAPSHOT_ERROR` with exit 4 for a run with two snapshot files. The fix round added that case.
- RC-4: no test drove the real `grade.sh` path of `GO_LEGACY_COST_MISSING`. The fix round added that case.
- RC-5: the site export case was an artifact source pin. The fix round added the behavior cases of `newest_snapshot_source`. The artifact case in `harness/tests/meta/go-pricing-legacy-consumers.test.ts` stays, so the closure rests on the behavior cases (RA-18).

## 2026-12-05 — Go catalog Phase 4 fix round 2 follow-ups

Sources: `measure/runs/go_catalog_20261203/review-a-ef95add.json`, `measure/runs/go_catalog_20261203/review-b-ef95add.json`, and `measure/runs/go_catalog_20261203/review-c-ef95add.json`. These are nonblocking items.

Open items: RB-3, RB-4, RA-6, RA-7, and RA-9 stay open in the section above. `measure/runs/go_catalog_20261203/review-b-ef95add.json` confirms RB-3 and RB-4 as open.

- RC-7: a missing served file gets the text `the served file <path> cannot be read: it is not a regular file`. The text does not say that the file does not exist. A symbolic link gets a symbolic link text from the component walk. Fix: report `does not exist` for a missing file.

### Closed 2026-12-05

- RA-10: the publish step of `harness/export-site-data.py` had no behavior test. `harness/tests/meta/go-catalog-preflight-hardening.test.ts` now runs the exporter and reads the pricing block.
- RA-11: the five validity rules had no isolating fixture. The same file now holds one fixture for the sha256 rule, the key set, the file-name date, the symlink refusal, and the calendar rule.
- RA-12: the instant compare had no case. The same file now holds two snapshots of one second, one with a fraction.
- RA-13: the served-file `..` case now names a path that resolves to a regular file.
- RA-14: the run-dir `..` case now asserts the resolved target.
- RA-15: a raw body with a lone surrogate gives no snapshot and no exception.
- RA-16: the exporter and the loader now use the same year range and the same digit rule. The year has a case. The digit rule has no case.
- RA-17: the snapshot keeps the mode 0600, and no temporary file stays in the run dir.
- RC-6: the exporter accepted a raw body with a bare `NaN` token, published a timestamp with Arabic-Indic digits, and ignored the years 0100 to 0999. The exporter now rejects the nonstandard constants, compiles both patterns with `re.ASCII`, and accepts the years 0100 to 0999. The constant and the year have cases. The digit rule has no case.
- RA-18: the task 4.4 text of `measure/tracks/go_catalog_20261203/plan.md` held the fix round lines inside its own sentence. The plan text now reads in one sentence, and the fix round lines follow it. The Red log `measure/runs/go_catalog_20261203/red-1341485.log` and the closure text for RA-3 and RC-5 said the artifact pin was replaced. The artifact case stays, so the fix round 2 cases for the publish step and the five validity rules now carry that coverage.

## 2026-12-06 — go_catalog Phase 4 review round 3 findings (routed 2026-12-06)

Source files: `measure/runs/go_catalog_20261203/review-a-954492f.json`, `measure/runs/go_catalog_20261203/review-b-954492f.json`, and `measure/runs/go_catalog_20261203/review-c-954492f.json`. The three reviews ran on HEAD 954492f. Each review returned a fail verdict. The round 3 findings arrive after round 2 of the phase, so the late-finding rule sends them here.

### Open findings

- RA-11 (Major, kept in part): five validity rules of `harness/export-site-data.py` have no fixture that isolates one rule. The calendar fixture also breaks the file-name date rule, so it does not isolate the calendar rule. The code is correct. Fix: one fixture per rule. Source: `review-a-954492f.json`.
- RA-21 (Nit): `harness/score.ts:379` and `harness/go-catalog.ts:556-599` parse and reserialize the prior `go` block. The test compares two reserialized objects, not the source bytes. All 536 stored `go` blocks use the canonical format, so no manifest row changes today. Fix: compare the raw bytes. Source: `review-a-954492f.json`.
- RA-23 (Nit): `harness/tests/meta/executor-model-route.test.ts:968-970` compares shared real-root directory listings across the whole file. Two gate runs failed that hook while other processes wrote to the shared directories. Every test case passed. Fix: isolate the guard from other gate processes. Source: `review-a-954492f.json`.
- RB-6 (Low): a check-to-pin window remains in the snapshot writer at `harness/go-catalog.ts:428-437`. A swap of an ancestor for a symbolic link between the check and the open moves the snapshot into the link target. The writer throws after the write. An attacker needs write access to the parents of the run directory. Fix: open each component through `/proc/self/fd`. Source: `review-b-954492f.json`.
- RB-7 (Nit): two body-level parity gaps remain on unlikely input. The loader accepts the invalid JSON lexeme `01e-400`, and it accepts an integer lexeme of 5000 digits while Python stops at 4300 digits. Both cases make the exporter use the frozen values. Fix: reject a leading-zero number and pass a parse_int hook to `json.loads`. Source: `review-b-954492f.json`.
- RB-8 (Nit): the preflight refuses a symbolic link in any ancestor of the run directory, including the ancestors above the repository. A checkout under a linked home directory makes every Go preflight exit 2. The current host path has no link. Fix: walk only the components below the repository root. Source: `review-b-954492f.json`.
- RB-9 (Low): `harness/tests/meta/score-run-snapshot.test.ts:37` and `:95` write fixture runs under the real `runs/` directory. A concurrent export can read a fixture as a run snapshot. Overlapping test processes also fail the guards at `harness/tests/meta/docs-ops-registration.test.ts:223` and `harness/tests/meta/executor-model-route.test.ts:970`. Fix: create the fixture runs in a temporary directory. Source: `review-b-954492f.json`.

### Round 3 owns

- RA-19, RB-5, RC-8 (Blocker, one root cause): the exporter rejects a run snapshot whose raw body is valid UTF-8 JSON text that holds an escaped lone surrogate in a field the loader never reads. The loader accepts the same snapshot and prices its chat rows, so the site publishes the frozen `pricing.source` and `pricing.retrieved` over a valid snapshot. The fix round 3 changes the exporter. Sources: `review-a-954492f.json`, `review-b-954492f.json`, `review-c-954492f.json`.
- RA-20 (Major): `harness/regrade-run.sh:103-106` copies only the snapshot paths that pass `-f`. A snapshot-named directory or a dangling symbolic link is dropped, the loader then treats the run as legacy, and the score can keep stale economics instead of `GO_SNAPSHOT_ERROR` and exit 4. The fix round 3 changes the regrade copy. Source: `review-a-954492f.json`.

### Closed 2026-12-06

- RA-7: the specification now states the `unservable` rule with the valid public price condition. Commit 954492f.
- RA-22: the plan and the strategy text now match the corrected rule. Commit 996ba78.

## 2026-12-07 — go_catalog run-wiring test reads a live week file

- RA-24 (Major): `harness/tests/meta/go-catalog-run-wiring.test.ts` "keeps the preflight running when the served-file seam is absent" deletes `BENCH_GO_SERVED_FILE`, so `harness/run.sh:1271` reads the live file `reports/go-served-<ISO week>.txt`. The ISO week rolled over to 2026w50 at UTC midnight; `reports/` holds served files up to 2026w49 only, so the preflight makes no fetch and the case fails. It passed at e909959 during week 49. It is not a delivered product file of Phase 4 and not a review finding. Fix: give the test its own served-file path (a temp file via the fixture) instead of deleting the seam.

## 2026-12-07 — go_catalog fix round 5 loader/exporter parity gap

- ADV-P4-1 (Major, CLOSED by 3f893072a36690688d065a7d500b148533747031): `harness/go-catalog.ts` near lines 536-545 and 813-836 accepts a run snapshot whose `raw_body` cannot be encoded as UTF-8, while `harness/export-site-data.py` (`_valid_snapshot`, encode guard) rejects it; the recost CLI then replaces the stored economics and exits 0 instead of `GO_SNAPSHOT_ERROR` with exit 4 and the prior score kept. Reproducer in `measure/runs/go_catalog_20261203/adversarial-ec58ddb.json` (F1). Fix: make the loader reject an unencodable `raw_body` the way the exporter does, covering the whole parity table in plan task 4.4; no behavior change for accepted snapshots.
