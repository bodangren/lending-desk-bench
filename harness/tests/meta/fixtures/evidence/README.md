# Evidence fixtures

These files hold small copies of the live data shapes.
A test copies a file into a scratch folder before use.
A test never edits a fixture file.
No file holds real private data.
No file holds a secret.

## Labeled counts

- JSON fixture files: 18
- Routed list entries in `routes.json`: 8
- Routed model keys in `expected.json`: 6
- Coverage cells (keys 6 times role types 6): 36
- Requests in `requests.json`: 7
- Env seams in FR-12: 12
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

`run-check-rows.json` holds `run_id`, `state`, and `left_pick`.
Run 105 holds no row in that file.
Run 106 holds a null `left_pick` value.
Run 107 holds the state text `CHECKED`.
Run 108 holds a null `state` value.

Files with the `.bad` suffix hold text, not JSON.
