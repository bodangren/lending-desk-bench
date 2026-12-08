# Tech debt

## 2026-12-08 — Arbitrary-size integers overflow `math.isfinite`

- Owner: `bench_evidence`.
- Source: `measure/runs/bench_evidence_20261207/review-c-e0cf57b.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-c-e0cf57b.log`.
- Finding: F-C14 [Nit] review-c at `e0cf57b`.
- The exporter uses `math.isfinite` on arbitrary Python integers.
- A JSON integer with 401 digits raises `OverflowError`.
- The defect cases are benchmark `score.total` and tracks `total`.
- The defect cases also cover real-work `tasks` and review `score`.
- The main handler returns exit 1 for that overflow.
- Exit 1 keeps the last good file unchanged.
- No wrong file publishes from that overflow.
- FR-21 gives no finite-integer range for source integers.
- Harden later with a finite-integer range for source fields.
- A value outside that range takes the non-finite rule later.

## 2026-12-08 — Raw `run_id` joins the runs folder without a check

- Owner: `bench_evidence`.
- Source: `measure/runs/bench_evidence_20261207/review-b-e0cf57b.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-b-e0cf57b.log`.
- Finding: F1 [Nit] review-b at `e0cf57b`.
- `run_record_date` joins `runs_dir` with the raw `run_id`.
- `run_record_effort` joins `runs_dir` with the raw `run_id`.
- The exporter lines are 67 and 125 in `harness/export-evidence.py`.
- A crafted `run_id` can hold `../` or an absolute path.
- Such a value can read a file outside the runs folder.
- The extractor pulls only a date and a variant from that file.
- A read failure returns `None` in the present code.
- The spec gives no `run_id` shape rule in FR-21.
- This item is hardening and not a rule break in FR-21.
- Reject a `run_id` with a path separator later.
- Reject a `run_id` with `..` later.

## 2026-12-08 — Route suffix fallback counts a `#default` suffix as effort

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-a-a308268.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-a-a308268.log`.
- Finding: F6 [Blocker] review-a at `a308268`.
- Reproducer: a benchmark entry with `provider_model` `opencode-go/audit#default` and two nonexistent run IDs publishes effort `default` and counted true.
- The exporter uses `VALUE_EFFORTS` in the route suffix fallback.
- The fallback sits at lines 223 to 240 in `harness/export-evidence.py`.
- FR-14 and FR-21 require a named effort or a confirmed giving record.
- Fix: use `NAMED_EFFORTS` instead of `VALUE_EFFORTS` in the route suffix fallback.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — First-defect order and false zero values on missing numeric inputs

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-a-a308268.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-a-a308268.log`.
- Source: `measure/runs/bench_evidence_20261207/review-c-a308268.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-c-a308268.log`.
- Finding: F10 [Blocker] review-a and F-C12 [Blocker] review-c at `a308268`.
- Reproducer: remove `accepted` alone from a producer fixture; the document publishes `first_round_accepted` 0 with counted true.
- With a non-finite `repeats.n` value, the reason is not `missing usage`.
- With `tasks` removed and `accepted` Infinity, the reason is not `tasks 0 below MIN_COUNT 5`.
- The checker publishes `known` 1 when `pass` is null.
- FR-21 requires a null derived value when an input is missing.
- Fix: apply the FR-21 first-defect order first and publish null for a derived value with a missing input.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — Null or wrong-type usage tokens pass as valid

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-b-a308268.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-b-a308268.log`.
- Source: `measure/runs/bench_evidence_20261207/review-c-a308268.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-c-a308268.log`.
- Finding: F-B1 [Blocker] review-b and F-C15 [Blocker] review-c at `a308268`.
- Reproducer: set `usage.input` to null on a live benchmark entry copy; the row publishes counted true and `tokens.input` null.
- `benchmark_defect` tests presence and non-finite numeric values only.
- `map_usage` copies the token value into the published `tokens` block.
- A string or boolean usage token also publishes counted true.
- FR-17 and FR-21 require the reason `missing usage` for such a token.
- Fix: treat a null or non-numeric usage token as the defect `missing usage`.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — Committed logs hold the operator local home path

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/review-b-a308268.json`.
- Source log: `measure/runs/bench_evidence_20261207/review-b-a308268.log`.
- Finding: F-B2 [Nit] review-b at `a308268`.
- Reproducer: search a committed `measure/runs` log and find the operator local home path.
- The leak-check scope covers staged files and `docs/` only.
- The published evidence file holds no local path.
- Fix: extend the leak check to committed `measure/runs` logs or redact the path before commit.
- Status: open: hardening revision after Part A.

## 2026-12-08 — adversarial-F1: a regrade counts one run twice or keeps the old score

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.log`.
- Finding: F1 [Blocker] adversarial-testing at `3c66bc9`.
- Reproducer: `evidence_replay.py:106` counts one run id twice with `n` 2.
- Reproducer: `evidence_replay.py:116` keeps score 20 and state `counted`.
- The defect sits at lines 789 to 805, 291 to 305 and 1385 to 1392 in `harness/export-evidence.py`.
- Fix: keep one run per run id and let the regraded entry replace the prior score.
- PRIORITY: before go_catalog Phase 5 regrade scores are published.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — adversarial-F2: request matching uses the last model key part only

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.log`.
- Finding: F2 [Blocker] adversarial-testing at `3c66bc9`.
- Reproducer: `evidence_replay.py:128` answers a `family-b/sibling` request as scored from `family-a/sibling` evidence.
- The defect sits at lines 527 to 534 and 1618 to 1630 in `harness/export-evidence.py`.
- Fix: compare the full model key in request matching.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — adversarial-F3: coverage keys on model key and role alone

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.log`.
- Finding: F3 [Blocker] adversarial-testing at `3c66bc9`.
- Reproducer: `evidence_replay.py:142` gives no coverage row for canonical id `lab/b`.
- The defect sits at lines 1429 to 1467 in `harness/export-evidence.py`.
- Fix: key coverage on model key, canonical id and role type.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — adversarial-F4: a legacy row and an outcome row merge into one row

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.log`.
- Finding: F4 [Blocker] adversarial-testing at `3c66bc9`.
- Reproducer: `evidence_replay.py:151` loses ten decided `beta-2` tests runs.
- The defect sits at lines 1359 to 1406 and line 2173 in `harness/export-evidence.py`.
- Fix: add the row kind to the merge group key.
- Live check: no legacy identity overlaps an outcome identity at revision 9.
- The live producer rows map to `build` only.
- The live checker rows that make rows map to `acceptance` only.
- The live outcome rows hold `tests`, `review`, `record` and `strategy` only.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — adversarial-F5: the evidence date takes the literal started_at date prefix

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-3c66bc9.log`.
- Finding: F5 [Blocker] adversarial-testing at `3c66bc9`.
- Reproducer: `evidence_replay.py:161` publishes 2026-12-05 for a `+07:00` timestamp.
- The defect sits at lines 1849 to 1854 in `harness/export-evidence.py`.
- Fix: parse `started_at` and take the UTC calendar date.
- Live check: zero live `started_at` values end with a non-Z offset.
- The count covers 9140 timestamps in the live outcomes database.
- Status: closed by Phase 1k/1l; closure verified at 9ca1945.

## 2026-12-08 — Second tracks entry defect check only on the repeated run id

- Owner: `bench_evidence`.
- Date: 2026-12-08.
- Source: `measure/runs/bench_evidence_20261207/adversarial-9ca1945.json`.
- Source log: `measure/runs/bench_evidence_20261207/adversarial-9ca1945.log`.
- Finding: F8 [Nit] adversarial-testing at `9ca1945`.
- `harness/export-evidence.py:1484-1493` checks the second entry defect only on the repeated run-id path.
- A later malformed tracks entry with distinct run ids could lose its defect.
- All live tracks entries have valid required fields.
- This hypothetical case was not reproduced.
- Status: open.
