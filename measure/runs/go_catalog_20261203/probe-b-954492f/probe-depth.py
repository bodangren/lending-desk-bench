"""Review B probe: the nesting depth at which the exporter body check rejects.

Loads harness/export-site-data.py through importlib (no site export runs) and
calls _valid_catalog_body on a catalog whose extra field nests arrays to a depth.
"""
import importlib.util
import json
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("esd", root / "harness" / "export-site-data.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

base = json.loads((root / "harness" / "tests" / "meta" / "fixtures" / "go-catalog" / "run-catalog.json").read_text())
for depth in (50, 100, 200, 300, 400, 450, 480, 500, 600, 900):
    body = '{"deep":' + "[" * depth + "]" * depth + "," + json.dumps(base)[1:]
    plain = True
    try:
        json.loads(body)
    except Exception as exc:  # noqa: BLE001
        plain = type(exc).__name__
    print(depth, "json.loads ok" if plain is True else plain, "exporter accepts" if mod._valid_catalog_body(body) else "exporter rejects")
