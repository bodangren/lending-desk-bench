# Evidence fixtures

These files hold small copies of the live data shapes.
A test copies a file into a scratch folder before use.
A test never edits a fixture file.
No file holds real private data.
No file holds a secret.

## Labeled counts

- JSON fixture files: 91
- Routed list entries in `routes.json`: 8
- Routed model keys in `expected.json`: 6
- Coverage cells (keys 6 times role types 6): 36
- Requests in `requests.json`: 7
- Env seams in FR-12: 14
- Key table rows in `expected.json`: 8
- Read-failure matrix rows: 15
- Producer tasks for build and tests: 25

## Shapes

`benchmark.json` holds `models[]` entries.
Each entry holds the fields of FR-2 and FR-3.
Each entry may hold `evidence_date` as the source date.
An entry without that field has no date source.

`tracks.json` holds `tracks.<suite>.models[]` entries.
`review.json` holds `routes[]` and a flat `passes[]` list.
`real-work.json` holds `source`, `producer[]`, and `checker[]`.
`source.read_date` is `2026-12-01`.
`source.export_date` is `2026-12-05`.

`catalog.json` holds `data[]` entries.
Each entry holds `id`, `canonical_id`, and `family`.
The `id` value is the route without its `#variant` part.
An entry may hold a `go` block.

`routes.json` holds the key `allowedRoutes`.
`model-guide-routes.json` holds family entries per route.
`previous.json` holds an evidence file at revision 4.
It holds a withdrawn mark for run `g-run-old`.
It holds a stored score 999 for run `d-prev-1`.

`outcome-input/` holds the three dated files.
The outcomes file holds per-run rows.
Each run row holds the `real-work.ts` input keys.
Each run row also holds one integer `run_id`.
The test writes the manifest file at run time.

`runs/<run_id>/artifacts/` holds fixture run records (FR-13).
Each run holds `execution-identity.json` with a `variant` field.
A run with a session export also holds `executor/session-export.json`.
That file holds `info.time.created` as epoch milliseconds.
It also holds `info.model.variant`.
Run `fr13-nodate-r1` holds no session export.
The suite copies `runs/` into each scratch repo at the default path.
FR-13 cases also pass this folder through `--runs-dir` or `BENCH_EVIDENCE_RUNS`.

`previous-rev1.json` holds an evidence file at revision 1.
`previous-rev2.json` holds an evidence file at revision 2.
`previous-rev3.json` holds an evidence file at revision 3.
It holds a stale `beta-2` twin row at effort `unrecorded`.
It holds a stale `alpha-1` acceptance row and a `gone-15` row.
It holds a stale `stale-rw` real-work row with 999 tasks.

`previous-rev4.json` holds an evidence file at revision 4.
It holds a withdrawn mark for run `prov/fr16-wd#high#pass2`.

`previous-rev5.json` holds an evidence file at revision 5.
`previous-rev9.json` holds an evidence file at revision 9 with no rows.
`previous-rev6.json` holds an evidence file at revision 6.
It holds a withdrawn mark for run `tt-b-kimi-r1` on the `kimi-fr17` tests row.
`requests-envelope.json` holds the requests in an envelope object.
The envelope holds `version`, `generated_at` and `requests`.
`tracks-two-arms.json` holds one two-arm tests entry and one one-arm bugfix entry.
Runs `tt-a-kimi-r1` and `tt-b-kimi-r1` hold the two arm records.
Runs `bf-a-solo-r1` and `bf-a-solo-r2` hold the one-arm records.
Runs `a-buildarm-r1` and `b-buildarm-r1` hold the build arm records.
Each arm record holds variant `high` in both files.

Run `fr14-noident-r1` holds a session export and no identity file.
Run `fr14-novar-r1` holds an identity file with no `variant` field.
FR-14 effort cases use both runs. A session variant alone gives no effort.
A missing `variant` field gives no effort.

`run-check-rows.json` holds `run_id`, `state`, and `left_pick`.
Run 105 holds no row in that file.
Run 106 holds a null `left_pick` value.
Run 107 holds the state text `CHECKED`.
Run 108 holds a null `state` value.

Files with the `.bad` suffix hold text, not JSON.
