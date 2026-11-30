# Dry run for 2026-12-01 (task 2.4, round 2)

No model call, no live cron, no batch, no timer change, no run. The selector
ran once in no-call selection mode against the real repository inputs, with the
same call as round 1.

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

The w48 snapshot is the latest catalog and served pair in `reports/`. The ISO
week of the pick date is `2026w49`.

## Result

Selector exit: 0. It did not exit 3; a retest entry remains eligible.

- model: `hy4-flash-free`
- route: `opencode-go/hy4-flash-free`
- reason: `retest`
- last_test: `2026-11-29`
- counts: live 20, candidates 8, eligible 0, untested 0
- group 3, new false

DAILY_PICK line:

```
DAILY_PICK date=2026-12-01 model=hy4-flash-free reason=retest last_test=2026-11-29 candidates=8 eligible=0 untested=0 group=3 new=no
```

Evidence: `dry-run-2.4-r2.stdout.txt` and `dry-run-2.4-r2.stderr.txt`.

## Full excluded sets

`unpriced` (6): `gemini-decision-1`, `gemini-embedding-2`,
`gpt-6-luna-decision`, `jev-1.14`, `qwen3-embedding-8b`,
`text-embedding-3-small`.

`gone` (32): `beam-free`, `claude-haiku-5-5`,
`deepseek-v4-flash-vision-exp`, `deepseek-v4-pro`, `gemini-4-argon`,
`glm-5.1`, `glm-5.2`, `grok-4.6`, `grok-4.7`, `hy3`, `hy4`, `hy4-preview`,
`iceman-contributor-free`, `kimi-k2.6`, `kimi-k2.7-code`, `kimi-k3`,
`kimi-k3.1-pro`, `longcat-2.0`, `longcat-2.5-free`, `mimo-v2.5`,
`mimo-v2.5-pro`, `minimax-m2.5`, `minimax-m2.7`, `minimax-m3`,
`muse-spark-1.2-contributor`, `omen-alpha`, `qwen3.6-plus`, `qwen3.7-max`,
`qwen3.7-plus`, `qwen3.8-flash`, `qwen3.8-max`.

`unservable` (2): `hungerg-free`, `longcat-2.5`.

`this_week`: empty.

## Served, free, and go-guard

The pick is served. `reports/go-served-2026w48.txt` line 7 is the exact entry
`opencode-go/hy4-flash-free`.

The pick is free. Its price record has `rates.input`, `rates.output`,
`rates.cacheRead`, and `rates.cacheWrite` all at zero, plus
`requests_unlimited: true` and `monthly_usage_usd: 0`. The retest uses this
zero-rate read, so the entry survives where the round-1 paid pick was held.

The go-guard does not classify a route as free. `guard_read()`
(`harness/cron-daily.sh:713-850`) reads only `usedPercent` under
`usage.windows.weekly` and `usage.windows.monthly` from the quota response.
It takes no model or rate input and applies the same limits to every night:
weekly below zero or above 80 stops the job, and monthly below zero or at or
above 100 stops the job. The zero-rate record makes `goUsd()` in
`harness/go-cost.ts` charge zero for the model; that is the only cost effect.

The guard was not run. Its live path calls `openchamber status --json`. The
`BENCH_DAILY_QUOTA_CMD` seam can supply the same JSON without a model call,
but no fresh reading of that endpoint shape exists in the repository.

Paid Go models stay held until the Go reset on 2026-12-18. That is an
orchestrator decision for this round, and the PM can reverse it. No date
constant, quota read, or policy rule was added to the picker.
