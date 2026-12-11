#!/usr/bin/env python3
"""RC-8 probe, exporter side: the same body as probe-rc8-loader.mts (a chat
row holds an unknown field with an escaped lone surrogate). The loader
accepts and prices the row; print the exporter verdict."""

import hashlib
import importlib.util
import json
import shutil
import sys
from pathlib import Path

REPO = Path("/home/daniebo/Desktop/lending-desk-bench")
ROOT = REPO / "measure/runs/go_catalog_20261203/probe-rc8/exporter"
GO_CATALOG_URL = "https://opencode.ai/inference/go/v1/models"
BODY = '{"object":"list","data":[{"id":"m1","type":"chat","cost":{"text":{"input":{"price":1},"output":{"price":2}}},"note":"\\ud800"}]}'

envelope = json.dumps(
    {
        "url": GO_CATALOG_URL,
        "fetched_at": "2026-12-04T10:00:00.000Z",
        "sha256": hashlib.sha256(BODY.encode("utf8")).hexdigest(),
        "raw_body": BODY,
    },
    indent=2,
) + "\n"

if ROOT.exists():
    shutil.rmtree(ROOT)
artifacts = ROOT / "runs" / "run-x" / "artifacts"
artifacts.mkdir(parents=True)
(artifacts / "go-catalog-2026-12-04.json").write_text(envelope, encoding="utf8")

harness = ROOT / "harness"
(harness / "tests").mkdir(parents=True, exist_ok=True)
(harness / "tests" / "criteria.ts").write_text((REPO / "harness/tests/criteria.ts").read_text(encoding="utf8"), encoding="utf8")
(harness / "export-site-data.py").write_text((REPO / "harness/export-site-data.py").read_text(encoding="utf8"), encoding="utf8")

spec = importlib.util.spec_from_file_location("esd", harness / "export-site-data.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
value = mod.newest_snapshot_source()
print(f"exporter: {'REJECT None (frozen fallback)' if value is None else f'ACCEPT {value}'}")
sys.exit(0)
