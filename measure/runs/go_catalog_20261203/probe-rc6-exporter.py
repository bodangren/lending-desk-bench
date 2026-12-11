#!/usr/bin/env python3
"""RC-6 adjudication probe, exporter side.

Stages the same snapshot trees as probe-rc6-loader.mts under
measure/runs/go_catalog_20261203/probe-rc6/exporter/, stages a copy of
harness/export-site-data.py there (the test seam of
go-catalog-preflight-hardening.test.ts), and calls newest_snapshot_source()
on each tree. Prints one line per case: ACCEPT with the value, or REJECT
(None). No network access.
"""

import hashlib
import importlib.util
import json
import shutil
import sys
from pathlib import Path

REPO = Path("/home/daniebo/Desktop/lending-desk-bench")
ROOT = REPO / "measure/runs/go_catalog_20261203/probe-rc6/exporter"
GO_CATALOG_URL = "https://opencode.ai/inference/go/v1/models"
VALID_BODY = (REPO / "harness/tests/meta/fixtures/go-catalog/run-catalog.json").read_text(encoding="utf8")


def envelope(raw_body: str, fetched_at: str) -> str:
    return json.dumps(
        {
            "url": GO_CATALOG_URL,
            "fetched_at": fetched_at,
            "sha256": hashlib.sha256(raw_body.encode("utf8")).hexdigest(),
            "raw_body": raw_body,
        },
        indent=2,
    ) + "\n"


def stage_exporter(tree: Path) -> Path:
    harness = tree / "harness"
    (harness / "tests").mkdir(parents=True, exist_ok=True)
    # The exporter reads harness/tests/criteria.ts at import time.
    (harness / "tests" / "criteria.ts").write_text(
        (REPO / "harness/tests/criteria.ts").read_text(encoding="utf8"), encoding="utf8"
    )
    target = harness / "export-site-data.py"
    target.write_text((REPO / "harness/export-site-data.py").read_text(encoding="utf8"), encoding="utf8")
    return target


def newest_source(exporter: Path, tree: Path):
    spec = importlib.util.spec_from_file_location("esd", exporter)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    # newest_snapshot_source reads ROOT / "runs"; ROOT is the exporter's repo.
    return mod.newest_snapshot_source()


CASES = [
    ("control-valid", "go-catalog-2026-12-04.json", envelope(VALID_BODY, "2026-12-04T10:00:00.000Z")),
    ("nan-body", "go-catalog-2026-12-04.json", envelope('{"object":"list","data":[],"note":NaN}', "2026-12-04T10:00:00.000Z")),
    ("infinity-body", "go-catalog-2026-12-04.json", envelope('{"object":"list","data":[],"note":Infinity}', "2026-12-04T10:00:00.000Z")),
    ("year-0150", "go-catalog-0150-06-15.json", envelope(VALID_BODY, "0150-06-15T10:00:00Z")),
    ("year-0100", "go-catalog-0100-01-01.json", envelope(VALID_BODY, "0100-01-01T00:00:00Z")),
    ("year-0099", "go-catalog-0099-06-15.json", envelope(VALID_BODY, "0099-06-15T10:00:00Z")),
    # Arabic-Indic digits U+0660.. in the file name.
    ("arabic-name", "go-catalog-٢٠٢٦-١٢-٠٤.json", envelope(VALID_BODY, "2026-12-04T10:00:00.000Z")),
    # Arabic-Indic digits in fetched_at.
    ("arabic-fetched", "go-catalog-2026-12-04.json", envelope(VALID_BODY, "٢٠٢٦-١٢-٠٤T10:00:00Z")),
    # The raw body text holds the escape sequence for a lone surrogate.
    ("lone-surrogate-body", "go-catalog-2026-12-04.json", envelope('{"object":"list","data":[],"note":"\\ud800"}', "2026-12-04T10:00:00.000Z")),
]


def main() -> int:
    if ROOT.exists():
        shutil.rmtree(ROOT)
    for case_id, name, content in CASES:
        tree = ROOT / case_id
        artifacts = tree / "runs" / "run-x" / "artifacts"
        artifacts.mkdir(parents=True, exist_ok=True)
        (artifacts / name).write_text(content, encoding="utf8")
        exporter = stage_exporter(tree)
        try:
            value = newest_source(exporter, tree)
        except Exception as error:  # noqa: BLE001 - the probe reports any crash
            print(f"{case_id}: CRASH {type(error).__name__}: {error}")
            continue
        if value is None:
            print(f"{case_id}: REJECT None")
        else:
            print(f"{case_id}: ACCEPT {value[0]} {value[1]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
