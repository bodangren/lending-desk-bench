# Standing routine

This file defines the daily bench routine. `harness/cron-daily.sh` and the
README link to this file.

1. **Collect evidence by role type.** Read the routed model list and the
   request file. Schedule only models with a run path. Run build, bug fix,
   tests, change, and review sets when their rules allow them. There is no
   non-Go batch path in v1 or Part B. A routed non-Go model has no batch
   evidence, and its request is skipped with `no batch path for this provider`.
   Until 2026-12-18, start no new Go batch run. A new or changed model enters
   the next pick.
2. **Watch catalog availability and allowances.** Run
   `harness/watch-catalog.py` on the public catalog fetch output. Record new
   models, models that left, new or ended free offers, changed allowances, and
   newer models in routed families. Changed allowances do not change stored
   scores. Scores keep their recorded tokens.
3. **Read real-work evidence.** Read this machine's outcome export as
   read-only input. Export its aggregates into the real-work evidence rows.
4. **Publish once.** Run the evidence exporter once after the watch and
   real-work steps. Publish one new revision only when evidence file content
   changes. A new routed model adds a `counted: false` row with reason
   `no evidence`. A left model keeps its identity and gets a not-counted
   departure reason. An allowance-only event records its reason in the day
   record and does not publish. A scoreless run still publishes when real-work
   rows or a watch event changes the file. The publication step commits and
   pushes `main` when publication succeeds.
5. **Apply the daily budget.** Record usage as a percent of each subscription
   used. Stop batches above 80 percent on either the Go weekly or monthly
   window. Keep the same stop rule for every batch path.

## Retired steps

- **Go-only pick:** `select_model()` in `harness/cron-daily.sh` selected one
  served Go id through `harness/daily-pick.ts --served`, then pinned a priced
  model from `harness/go-pricing.json` for `batch.sh --model`.
- **Scoreless-run skip:** `publish_none_exit` exited 3 on “no docs change,” so
  a run with no docs change published nothing.

The hand-kept Go price copy in `harness/go-pricing.json` is not retired here.
The `go_catalog_20261203` track owns that legacy data.
