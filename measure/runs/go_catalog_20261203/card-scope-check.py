import json
from pathlib import Path
tests = Path("measure/tracks/runs_tests_track_20261127/plan.md").read_text()
metadata = json.loads(Path("measure/tracks/runs_tests_track_20261127/metadata.json").read_text())
new_models = Path("measure/tracks/runs_go_new_models_20261127/plan.md").read_text()
route = Path("measure/tracks/runs_current_4models_20261127/plan.md").read_text()
registry = Path("measure/tracks.md").read_text()
pricing = json.loads(Path("harness/go-pricing.json").read_text())
benchmark = json.loads(Path("docs/assets/data/benchmark.json").read_text())
benchmark_ids = {row["id"] for row in benchmark["models"]}
assert "kimi-k2.7-code" not in tests
assert "- [ ] 1.2" in tests and "- [ ] 1.3" in tests
assert "- [ ] 1.4" not in tests
assert all(model in tests for model in ("glm-5.3-flash", "mimo-v2.6-flash", "qwen3.8-flash"))
assert all(model in new_models for model in ("qwen4-max", "longcat-2.5"))
assert metadata["title"] == "Tests runs for glm-5.3-flash, mimo-v2.6-flash, and qwen3.8-flash"
assert "Run eligibility for qwen4-max uses the run-start runnable check. The run snapshot is stored at runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json." in new_models
assert "Run eligibility for longcat-2.5 uses the run-start runnable check. The run snapshot is stored at runs/<run-id>/artifacts/go-catalog-<YYYY-MM-DD>.json." in new_models
assert "is not a priced model in harness/go-pricing.json" not in new_models
assert "claude-haiku-5-5" in route
assert "| runs_tests_track_20261127 | Tests runs for glm-5.3-flash, mimo-v2.6-flash, and qwen3.8-flash |" in registry
assert "- [ ] **Track: Tests runs for glm-5.3-flash, mimo-v2.6-flash, and qwen3.8-flash**" in registry
assert "hungerg-free" in pricing["models"] and "hy4-flash-free" in pricing["models"]
assert {"hungerg-free", "hy4-flash-free"} <= benchmark_ids
print("PASS: shelved-card scope and preserved routes and board rows")
