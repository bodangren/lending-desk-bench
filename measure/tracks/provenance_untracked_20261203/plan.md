# Suite hash reads tracked files only

Goal: `harness/provenance.ts` hashes untracked and ignored files in the suite folders because `walkFiles` reads the disk. A stray file changes `suite_sha256` and marks every run stale. Fix: hash only the files Git tracks in those folders. Source: `tech-debt.md` entry "## 2026-11-29 bugfix_bench 6.5".

## Phase 1

- [~] 1.1 Red: tests that fail before the fix. (a) A stray untracked file in a suite folder leaves `suite_sha256` unchanged. (b) A stray file that `.gitignore` matches leaves it unchanged. (c) A change to a tracked suite file moves it. (d) A new file that Git tracks moves it. Use a temporary Git repo fixture; never write into the real suite folders. Owner role: mid-red.
- [ ] 1.2 Green: `provenance.ts` lists the suite files with Git (for example `git ls-files -z` per folder, from the repo root) and keeps the existing exclusions (`reference/doctor-raw.json`, `IGNORED_DIRECTORIES`) and sort order. If Git is unavailable or the folder is not in a Git work tree, it fails closed with a clear error; it never falls back to the disk walk. `runner_sha256` keeps its explicit file list. Owner role: jr-green.
  - Verify: `npx tsx provenance.ts --shell` prints the same runner and suite hashes before and after the change on the current clean tree (record both lines in the Result).
  - Verify: the stored public runs keep their state: score-freshness on the OpenCode records gives the same TRUSTED list before and after (cite a log under `measure/runs/provenance_untracked_20261203/`).
  - Verify: the `tech-debt.md` entry "## 2026-11-29 bugfix_bench 6.5" is marked closed with the Green SHA, in the style of the other closed entries.

## Phase 2

- [ ] 2.1 Review A (correctness), one pass; one fix round if needed. Owner role: review-a.
- [ ] 2.2 Close and archive. Owner role: closeout.

Gate commands:

- Red/Green inner loop: `cd harness && BENCH_META=1 npx vitest run <the new test file> --maxWorkers=1`.
- Gate: `cd harness && npm run test:meta:logic` and `BENCH_TRACK=change npm run test:meta:logic`, through `/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh`, with `TMPDIR` set to a repo-local folder (`/tmp` is over its user quota).
