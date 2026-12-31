#!/usr/bin/env python3
import argparse
import json
from collections import Counter
from pathlib import Path

from keep_published import evidence_key, kept, site_key


def identities(name, doc):
    if name == "evidence":
        for row in doc["rows"]:
            yield evidence_key(row), row
    elif name == "real-work":
        for group in ("producer", "checker"):
            for row in doc.get(group, []):
                yield (group, row["model"], row["kind"]), row
            for row in doc.get(group + "_routes", []):
                yield (group, row["route"], row["role_type"]), row
        for row in doc.get("top", []):
            yield ("top", row["role"]), row
        for role, rows in doc.get("by_role", {}).items():
            for row in rows:
                yield ("by_role", role, row["model"], row["kind"]), row
    elif name == "review":
        for row in doc.get("passes", []):
            yield ("pass", row["route"], row["pass"]), row
        for row in doc.get("routes", []):
            yield ("route", row["route"]), row
    elif name == "model-guide":
        for row in doc["rows"]:
            yield (row["kind"],), row
    else:
        for section in ("current", "history", "domain_trust"):
            part = doc if section == "current" else doc.get(section, {})
            for row in part.get("models", []):
                yield (section, *site_key(row)), row
            for track, block in part.get("tracks", {}).items():
                for row in block["models"]:
                    yield (section, track, *site_key(row)), row
        if doc.get("reference"):
            yield ("reference",), doc["reference"]


def check(name, old, new, runs):
    rows = list(identities(name, new))
    counts = Counter(key for key, row in rows)
    for key, row in identities(name, old):
        counts[key] -= 1
        if counts[key] < 0:
            raise ValueError(f"missing row {key}")
        if name in ("benchmark", "tracks", "bugfix", "evidence") and kept(row, runs):
            if (key, row) not in rows:
                raise ValueError(f"changed kept row {key}")
            rows.remove((key, row))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("published", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("--runs", type=Path, default=Path(__file__).resolve().parents[1] / "runs")
    args = parser.parse_args()
    for name in ("benchmark", "tracks", "bugfix", "evidence", "real-work", "review", "model-guide"):
        path = args.published / f"{name}.json"
        if not path.exists():
            continue
        try:
            old = json.loads(path.read_text())
            new = json.loads((args.candidate / path.name).read_text())
            check(name, old, new, args.runs)
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
            raise SystemExit(f"{path.name}: {exc}") from exc


if __name__ == "__main__":
    main()
