# Review-fix dry runs (task 2.5a)

Both runs used the worktree's `harness/daily-pick.ts` in no-call selection mode.
All inputs were read-only paths in the main repository. No model call, live
cron, batch, or timer change occurred.

## Call

```
cd /home/daniebo/Desktop/lending-desk-bench-retest/harness
./node_modules/.bin/tsx daily-pick.ts \
  --catalog /home/daniebo/Desktop/lending-desk-bench/reports/go-catalog-2026w48.json \
  --served  /home/daniebo/Desktop/lending-desk-bench/reports/go-served-2026w48.txt \
  --date    <day> \
  --runs-root /home/daniebo/Desktop/lending-desk-bench/runs \
  --pricing /home/daniebo/Desktop/lending-desk-bench/harness/go-pricing.json \
  --day-dir /home/daniebo/Desktop/lending-desk-bench/reports/daily \
  --board   /home/daniebo/Desktop/lending-desk-bench/docs/assets/data/benchmark.json
```

The `node_modules` symlink points at main and was read only. The 2026-12-02
run adds `--exclude hy4-flash-free` to model a prior night's run.

## 2026-12-01

Selector exit 0.

- model: `hy4-flash-free`
- route: `opencode-go/hy4-flash-free`
- reason: `retest`
- last_test: `2026-11-29`
- counts: live 20, candidates 8, eligible 0, untested 0
- group 3, new false

This matches the expected pick in `dry-run-2.4-r2.md` on the reviewed head.
Evidence: `dry-run-fix-2026-12-01.stdout.txt`, `dry-run-fix-2026-12-01.stderr.txt`.

## 2026-12-02, with `--exclude hy4-flash-free`

Selector exit 3.

- model: `null`
- reason: `none`
- last_test: `null`
- counts: live 20, candidates 8, eligible 0, untested 0
- group 0, new false

The output is a skip. No next free entry remains after Hy4 is excluded. The
weekly exclusion, free-rate check, and merged date rule did not change the
2026-12-01 pick. Evidence: `dry-run-fix-2026-12-02.stdout.txt`,
`dry-run-fix-2026-12-02.stderr.txt`.
