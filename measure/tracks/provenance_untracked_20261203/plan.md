# Suite hash reads tracked files only

Goal: `harness/provenance.ts` hashes untracked and ignored files in the suite folders because `walkFiles` reads the disk. A stray file changes `suite_sha256` and marks every run stale. Fix: hash only the files Git tracks in those folders. Source: `tech-debt.md` entry "## 2026-11-29 bugfix_bench 6.5".

## Phase 1

- [x] 1.1 Red: tests that fail before the fix. (a) A stray untracked file in a suite folder leaves `suite_sha256` unchanged. (b) A stray file that `.gitignore` matches leaves it unchanged. (c) A change to a tracked suite file moves it. (d) A new file that Git tracks moves it. Use a temporary Git repo fixture; never write into the real suite folders. Owner role: mid-red. `5d4b423`
  - Result: 6/6 checks fail at HEAD 2075cdd — the red command reports `Tests 6 failed (6)` in `harness/tests/meta/provenance-tracked-files.test.ts`. (a), (b), (e) fail for the tracked-files-only / fail-closed contract (unobservable without the seam); (c), (d) may pass pre-fix but fail here only because the seam is absent; (f) pins the `reference/doctor-raw.json` exclusion. Log: `measure/runs/provenance_untracked_20261203/red-2075cdd.log`. Seam for Green: `export function suiteHashes(root: string): string` in `harness/provenance.ts` (contract in the test file header and in the log).
- [x] 1.2 Green: `provenance.ts` lists the suite files with Git (for example `git ls-files -z` per folder, from the repo root) and keeps the existing exclusions (`reference/doctor-raw.json`, `IGNORED_DIRECTORIES`) and sort order. If Git is unavailable or the folder is not in a Git work tree, it fails closed with a clear error; it never falls back to the disk walk. `runner_sha256` keeps its explicit file list. Owner role: jr-green. `39f4176`
  - Verify: `npx tsx provenance.ts --shell` prints the same suite hash before and after the change on the current clean tree; the runner hash moves by design, because `harness/provenance.ts` is a runner input (orchestrator decision 2026-12-03, Option A).
  - Verify: the trusted lists before and after are equal (both are empty because Red's test file `5d4b423` already moved the suite hash; task 1.4 regrades the stored runs).
  - Verify: the `tech-debt.md` entry "## 2026-11-29 bugfix_bench 6.5" is marked closed with the Green SHA, in the style of the other closed entries.
  - Result: `--shell` before: `02cd643eb095056cc5b033467ed687649bde2db3a6d35333182cdc9f17e20b87	6ab45e53f4bc7d7648362e97b9a94fa58081703bef315bf1d27ce2b5350964a1`; after: `f961341dfe7bd94fedfc18bedfd6ec8cf09725b28302f6230438b4c321a5217a	6ab45e53f4bc7d7648362e97b9a94fa58081703bef315bf1d27ce2b5350964a1`. Option A keeps the runner file list. Evidence: `measure/runs/provenance_untracked_20261203/green-01cc854-evidence.log`.
  - Result: `comm -3` output is empty; each trusted list is empty. Red commit `5d4b423` already moved the suite hash. Evidence: `measure/runs/provenance_untracked_20261203/trusted-before.txt`, `trusted-after.txt`, and `green-01cc854-evidence.log`.
  - Result: the Red contract test and both full gates passed. One other existing provenance meta test has stale schema expectations and fails. See `measure/runs/provenance_untracked_20261203/provenance-meta-tests-locked.log` and `green-01cc854-evidence.log`.
- [x] 1.3 Red: a test that a new or changed file under `harness/tests/meta` leaves `suite_sha256` unchanged, and a change under `harness/tests/unit`, `harness/tests/api` or `harness/tests/e2e` moves it. Owner role: mid-red. `ee6a7a5`
  - Result: at role_base_sha `8f32d12` (after Green `39f4176`), the inner loop reports `Tests 2 failed | 9 passed (11)` in `harness/tests/meta/provenance-tracked-files.test.ts`. (g) a git-added new file under `harness/tests/meta` moved the hash (`c4386b94…` → `421a7f3b…`) and (h) a change to a tracked meta file moved it (`c4386b94…` → `0dc9ffac…`) — both fail because `harness/tests/meta` is still hashed; that is the stated red reason, closed by the 1.4 fix. (i), (j), (k) (unit/api/e2e changes move the hash) and the adjusted (a)-(f) pass. Checks (a), (b), (c), (d) now act on `fixture/` files, which stay in the suite hash across 1.4, so they keep testing the untracked / tracked-changes contract instead of turning vacuous once meta is excluded. Log: `measure/runs/provenance_untracked_20261203/red-8f32d12.log`.
- [x] 1.4 Green: `provenance.ts` leaves `harness/tests/meta` out of the suite hash (grading never runs it; see `harness/grade.sh`). Then regrade the stored OpenCode runs once through `heavy-run.sh` (`harness/regrade-all.sh` with every week that has an OpenCode run, plus the ark1128p trials with `regrade-run.sh`), export the site data, and confirm the published totals are unchanged. No model runs, no spend. Owner role: jr-green. `b9655dd`
  - Verify: the TRUSTED list after the regrade holds every record of `measure/runs/rigor_a_h/trusted-after.txt`; the board totals in `docs/assets/data/benchmark.json` are unchanged (cite a diff).
  - Result: Correct-TMPDIR freshness check found 138 TRUSTED records; `comm -23` against the 130-record reference list was empty. The ranked model-arm totals diff against `e9ffb0c:docs/assets/data/benchmark.json` was empty. The four corrective regrades reported doctor warning counts 3, 2, 2, and 2. Evidence: `measure/runs/provenance_untracked_20261203/regrade.log` and `trusted-after-regrade.txt`. Implementation and export commit: `0d83191`.

## Phase 2

- [ ] 2.1 Review A (correctness), one pass; one fix round if needed. Owner role: review-a.
- [ ] 2.2 Close and archive. Owner role: closeout.

Gate commands:

- Red/Green inner loop: `cd harness && BENCH_META=1 npx vitest run <the new test file> --maxWorkers=1`.
- Gate: `cd harness && npm run test:meta:logic` and `BENCH_TRACK=change npm run test:meta:logic`, through `/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`, with `TMPDIR` set to a repo-local folder (`/tmp` is over its user quota).
