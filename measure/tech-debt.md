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
