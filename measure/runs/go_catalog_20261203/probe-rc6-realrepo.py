#!/usr/bin/env python3
"""Read-only check: newest_snapshot_source() of the real exporter on the real
repo, plus the frozen fallback values. Writes nothing."""

import importlib.util
import json
import sys
from pathlib import Path

REPO = Path("/home/daniebo/Desktop/lending-desk-bench")
spec = importlib.util.spec_from_file_location("esd", REPO / "harness/export-site-data.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

value = mod.newest_snapshot_source()
frozen = json.loads((REPO / "harness/go-pricing.json").read_text(encoding="utf8"))
print("newest_snapshot_source:", value)
print("frozen source:", frozen.get("source"))
print("frozen retrieved:", frozen.get("retrieved"))
sys.exit(0)
