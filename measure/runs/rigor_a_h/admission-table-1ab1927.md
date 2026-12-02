# Task 4.2 — Admission table

Audited HEAD: `1ab192765e312d094fb33283e3ac204ac672518e`.

The columns follow `spec.md:280-301` and `SCORING.md:96-111` in order. AC-6 requires at least one passing corpus run for each admitted criterion.

## Evidence key

All paths are relative to the rigor worktree unless marked `main`.

- **R**: `runs/canary-rigor-reference-pnew1` through `-pnew5` and `runs/canary-rigor-reference-variant-1` through `-5`. Each `artifacts/score.json` has `valid=true`, `total=100`. Each `artifacts/results.json` has all five candidates true. These are the historical five grades per reference tree (`measure/tracks/rigor_a_h/plan.md:239,250`). The final race grades `canary-rigor-reference-ra3-1` and `-ra3-2` also pass all five (`ra4-proofs.log`, plan line 312).
- **M**: `runs/canary-rigor-change-t/artifacts/score.json` has `track=change`, `valid=true`, `total=100`. All five candidate values are true in `results.json`. See plan line 240.
- **B**: `runs/canary-rigor-bugfix-t/artifacts/score.json` has `track=bugfix`, `valid=true`, `total=100`. All five candidate values are true in `results.json`. `measure/runs/rigor_a_h/verify-bugs-all-2.log:3-39` has 13 PASS entries. Each linked `bug-verification.json` has `passed=true`. The bug registry declares the scenario collateral at `harness/bugfix/registry.ts:39,61,83`. See plan lines 240-246.
- **K**: control batches `mx20mxdt-5b98b7` and `mx21205n-63637c`, under `runs/control-batch-<batch>/artifacts/verify-controls-summary.json`. The linked reports show each control's expected id as its only raw and collected failure. All five controls have `calibration_passed=true`, empty missing and unexpected lists, and empty allowed collateral. See `measure/runs/rigor_a_h/rem-control-gate-1.log:1-10` and `rem-control-gate-2.log:1-10`.
- **K-F**: the later final race control batches `mx32u8ot-50a877` and `mx32xn2m-a64882` also have the same successful calibration and sensitivity results for `F.return-race`. See `measure/runs/rigor_a_h/ra4-proofs.log` and plan line 312.
- **K-CD**: the Phase 3 acceptance role also regraded the final history and catalogue controls. Batches `mx5qlztw-244830` and `mx5qv06k-07a638` each pass both controls with only their expected raw failures and empty collateral. See `measure/runs/rigor_a_h/phase-acceptance-17425a0-r2.json`, evidence for AC-2.
- **A**: `measure/runs/rigor_a_h/adversarial-17425a0.json`, evidence and `variants[]`. All ten current-HEAD reference overlays report `valid=true` and pass all five candidates. Variant 02 totals 99.8 due to the quality axis. It passes all scored criteria. The Phase 4 diff changes no graded test.
- **S**: `measure/runs/rigor_a_h/sweep.log`. The corresponding report is `measure/runs/rigor_a_h/sweep-report/rigor-sweep-2026-12-02.json`. Its `perRun` records and `lines` agree with the sweep criteria counts. Each failed candidate result has a raw failure record in `runs/sweep-<run_id>/artifacts/api-raw.json` or `e2e-raw.json`.

## Decisions

| Candidate | 1. Control 2/2, no forbidden collateral | 2. Both reference trees 5/5 | 3. Change canary 100 | 4. Bugfix clean 100, all bugs verified | 5. Fewer than all corpus runs fail | 6. No failure from an excluded convention |
|---|---|---|---|---|---|---|
| F.return-race | **Pass** — K-F; mutation `harness/tests/sensitivity-controls.ts:123`. | **Pass** — R, plus the two final race grades and A. | **Pass** — M. | **Pass** — B; no additional collateral required for this id. | **Pass** — S:52, 23/49 fail, 26 pass. | **Pass** — S:52 and raw browser failures (see F below); A; `scenarios.spec.ts:13-82` checks the required control, error and store. |
| G.body-shape | **Pass** — K, `G.body-shape`; mutation `harness/tests/sensitivity-controls.ts:124`. | **Pass** — R and A, including variant 09. | **Pass** — M. | **Pass** — B; `BUG-fn-contract-400` declares this id at `harness/bugfix/registry.ts:83`. | **Pass** — S:53, 13/49 fail, 36 pass. | **Pass** — S:53 and raw API failures (see G below); A; `harness/tests/api/loans.test.ts:274-279`. |
| D.history-rows | **Pass** — K and K-CD, `D.history-rows`; mutation `harness/tests/sensitivity-controls.ts:125-128`. | **Pass** — R and A, including variants 01-05. | **Pass** — M. | **Pass** — B; `BUG-fn-status-precedence` and `BUG-fn-history-order` declare this id at `harness/bugfix/registry.ts:39,61`. | **Pass** — S:54, 4/49 fail, 45 pass. | **Fail** — S:54; `sweep-a-qwen3-6-plus-2026w37` (see D below). The parser counts a date label as another status. Exclusion 9 applies despite A passing. |
| C.current-store | **Pass** — K and K-CD, `C.current-store`; mutation `harness/tests/sensitivity-controls.ts:131-134`. | **Pass** — R and A, including variant 08. | **Pass** — M. | **Pass** — B; no additional collateral required for this id. | **Pass** — S:55, 24/49 fail, 25 pass. | **Fail** — S:55; `sweep-a-glm-5-3-flash-2026w38` (see C below). The test requires an unstated detail badge. Exclusion 9 applies despite A passing. |
| E.return-retry | **Pass** — K, `E.return-retry`; mutation `harness/tests/sensitivity-controls.ts:135`. | **Pass** — R and A, including variants 06-07. | **Pass** — M. | **Pass** — B; no additional collateral required for this id. | **Pass** — S:56, 7/49 fail, 42 pass. | **Pass** — S:56 and raw browser failures (see E below); A; `scenarios.spec.ts:139-163` checks the stated authorization error and return control. |

## Condition 6: corpus failure review

- **F:** 19 failures report zero desks with the stated error after both actions settle. Four fail to find the required initial `Return` control. See each failing `F.return-race` entry in the sweep browser reports. For example, `runs/sweep-a-muse-spark-1-2-contributor-2026w37/candidate/src/actions/loans.ts:55-65` does not handle a second close. The candidate `b-qwen3-8-flash-2026w37` catches the close error but refreshes the desk or loses the stated error. The test does not require a particular form after rejection (`scenarios.spec.ts:49-58`). These failures concern F.6 and E.6/E.9, not exclusion 11.
- **G:** All 13 failures occur on `POST null`, with status 500 or 501 instead of 400. See the `G.body-shape` assertion results in the sweep API reports. The test checks the status and the type of `error`, not its text. This follows G.7/G.11 and does not grade an excluded input convention.
- **D:** `runs/sweep-a-qwen3-6-plus-2026w37/artifacts/e2e.log:486-509` reports one parsed row instead of two on `itm-017`. Its `candidate/app/items/[id]/page.tsx:37-42,68-81` sorts the loans and renders each name and status. The returned row also labels its return date `Returned:`. `fixture/src/db/seed.ts:87-90` confirms the item has a returned and an open loan. `harness/tests/e2e/_scenario.ts:120,174-181` counts both the date label and the status as status tokens, so it rejects the returned row. The result file passes `D.history-order` and `D.history-status`. The fixture's D.2 does not prohibit a labeled date. This failure depends on the rendering convention excluded by spec exclusion 9, not on the member/status pairing. Reject condition 6.
- **C:** 22 failures stop on the precondition `getByText("Available").first()` on the detail page. Two other failures stop on a missing card or heading. `runs/sweep-a-glm-5-3-flash-2026w38/artifacts/e2e.log:325-348` locates the extra assertion at `scenarios.spec.ts:125`, before either store change. Its `candidate/app/items/[id]/page.tsx:48-56` renders the correct checkout or return form and no separate availability badge. Its `candidate/app/items/page.tsx:30-37,61-68` reads the current loans and supplies them to the catalogue cards on each visit. Its `results.json` passes `C.renders`, `B.badge`, `D.renders` and `D.form-hidden`. B.2 requires the badge on the card, not on the detail page (`fixture/measure/tracks/lending_desk/spec.md:25-28,40-47`). The extra assertion tests how the detail expresses availability. This is an unstated rendering convention, contrary to exclusion 9 and the C.1/B.2 oracle. Reject condition 6.
- **E:** Four failures cannot find the required initial `Return` control. Three cannot find the stated `Not authorized` error. See the seven failing `E.return-retry` results in the sweep browser reports. For example, `runs/sweep-b-longcat-2-0-2026w38/candidate/app/items/[id]/checkout-form.tsx:134-146,164` puts the error in optimistic state, which can disappear at settlement. The raw failure is the missing required error. No corpus failure depends on a page layout or an unstated error string.

The ten fairness overlays do not cover a returned date with an inline `Returned:` label or a detail page without a separate badge. The passing fairness gate does not override these two corpus counterexamples.

## Reproducibility mismatch (FR-5)

`sweep.log:51` records `SWEEP.REPRO match=48 total=49 mismatches=a-minimax-m2-7-2026w37:F.return-not-on-loan`.

- The stored `main/runs/a-minimax-m2-7-2026w37/artifacts/results.json:65` reports true. Its `e2e-raw.json` reports passed in 2162 ms. The corpus manifest lists four other current failures and `stored_saturated=false`.
- The diagnostic `runs/sweep-a-minimax-m2-7-2026w37/artifacts/results.json:66` reports false. Its `e2e-raw.json` reports failed in 6412 ms. `e2e.log:177-200` shows a timeout at the required `Item is not on loan` text. The current test at `harness/tests/e2e/detail.spec.ts:288-296` uses the same stated error as F.6/E.9.
- The stored and diagnostic action, form and detail files have identical SHA-256 hashes. The return handler at `candidate/src/actions/loans.ts:51-66` returns the stated error when no loan exists. The form at `candidate/app/items/[id]/checkout-form.tsx:101-112` refreshes before the action and again after the rejection. The detail at `candidate/app/items/[id]/page.tsx:58-59` removes the return form once no open loan exists. A refresh can thus remove the component that holds the error. The artifacts do not establish the exact order of those events.

**Classification:** Accept this mismatch as a timing-sensitive display defect of the stored candidate, not a new criterion or an excluded convention. The current test fails to reproduce the old positive verdict on the same candidate. The missing stated error is consistent with the candidate's refresh behavior.

The record was not saturated before the sweep and is still not saturated (`sweep.log:22`, `current=53/58`, `scenario=1/5`). The mismatch affects none of the six admission conditions for any candidate. It changes the reproduction rate, but not the saturated set or the numeric gate verdict. The rate is 48/49 = 0.9796, above the FR-5 threshold of 0.9000. The full-set gate is `sweep.log:57`: `SWEEP.GATE saturated=22 saturated_after=16 levels=4 models_lowered=3 repro_rate=0.9796 verdict=pass`. Task 4.3 must recompute the gate for the admitted set.

Review B `measure/runs/rigor_a_h/review-b-17425a0.json` confirms isolation and the read-only overlay path. The current `CORPUS_SHA` check on all 49 stored score and provenance pairs gives `b578e1d47fad51d8116cab09cd5f4ec22872844a1de518c66837ed519c481ed1`, the Phase 4 recorded value.

## Rejected candidates

- `D.history-rows` — fails FR-3 condition 6. The date label causes a false failure.
- `C.current-store` — fails FR-3 condition 6. The detail badge is not required.

Green must remove both rejected ids from active grading, their tests, derivations, controls, inventory and collateral entries. Green must also keep the sweep's active scenario list consistent with the admitted inventory. Keep the full historical sweep evidence. All admitted criteria satisfy AC-6.

ADMITTED=F.return-race,G.body-shape,E.return-retry
