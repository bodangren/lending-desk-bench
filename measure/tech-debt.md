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
- Status: open: hardening revision after Part A.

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
- Status: open: hardening revision after Part A.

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
- Status: open: hardening revision after Part A.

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
