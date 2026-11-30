# Dry run for 2026-12-01 (task 2.4)

No model call, no live cron, no batch, no timer change, no run. The selector
ran once in no-call selection mode against the real repository inputs.

## Selector call

The call mirrors `select_model()` in `harness/cron-daily.sh` (lines 697-707),
with an empty `EXCLUDED` list, so `--exclude` is absent:

```
cd harness
./node_modules/.bin/tsx daily-pick.ts \
  --catalog ../reports/go-catalog-2026w48.json \
  --served  ../reports/go-served-2026w48.txt \
  --date    2026-12-01 \
  --runs-root ../runs \
  --pricing go-pricing.json \
  --day-dir ../reports/daily \
  --board   ../docs/assets/data/benchmark.json
```

The latest catalog and served snapshots in `reports/` are for `2026w48`.
The price table is `harness/go-pricing.json`. The board is
`docs/assets/data/benchmark.json`. The ISO week of the pick date is `2026w49`.

## Result

Selector exit: 0.

- model: `claude-haiku-5-5`
- route: `opencode-go/claude-haiku-5-5`
- reason: `retest`
- last_test: `2026-10-25`
- counts: live 20, candidates 8, eligible 0, untested 0
- group 3, new false

DAILY_PICK line:

```
DAILY_PICK date=2026-12-01 model=claude-haiku-5-5 reason=retest last_test=2026-10-25 candidates=8 eligible=0 untested=0 group=3 new=no
```

Evidence: `dry-run-2.4.stdout.txt` and `dry-run-2.4.stderr.txt` in this folder.

## Paid Go status and served status

`claude-haiku-5-5` is a paid Go route. The board row names
`provider_model: opencode-go/claude-haiku-5-5`; the recorded plan state for
`opencode-go` is `WAIT` (`quota-status-r2.json` in this folder), and `plan.md`
task 1.4 records that an earlier dry run of this model sat on a WAIT plan and
was unsafe.

The route is **not served**. `reports/go-served-2026w48.txt` contains
`opencode/claude-haiku-5-5` on line 22, not the exact line
`opencode-go/claude-haiku-5-5`. The selector builds the retest route from the
price-table provider, so the pick and the served prefix differ.

If the job used this pick, the batch would fail. No batch was started here.

## Go guard

The guard was not run. Its live path in `guard_read()`
(`harness/cron-daily.sh:713-850`) calls `openchamber status --json` to find the
first instance port, then GET `/api/quota/opencode-go` on that port. That CLI is
out of scope for this dry run. The `BENCH_DAILY_QUOTA_CMD` seam can supply the
same JSON with no model call, but no fresh recorded reading of that endpoint
shape exists in the repository.

How the guard would read and check usage:

1. Read `usage.windows.weekly.usedPercent` and
   `usage.windows.monthly.usedPercent`. A missing, non-numeric, or unreadable
   value stops the job.
2. Weekly: a value below 0 stops the job; a value above 80 stops the job.
3. Monthly: a value below 0 stops the job; a value at or above 100 stops the
   job.
4. Otherwise the guard prints `DAILY GO-GUARD weekly=<n> monthly=<n>` and
   returns 0.

The repo-local recorded reading (`quota-status-r2.json`) has `opencode-go`
weekly 61.47 percent and monthly 76.21 percent. Mapped to the guard fields,
both sit inside the limits, so the guard would pass on that reading. This is a
reading from the earlier phase, not a fresh live check.
