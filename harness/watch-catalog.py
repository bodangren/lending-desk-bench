#!/usr/bin/env python3
"""Compare two public catalog snapshots and report availability changes."""

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path


def fail(message):
    print(f"watch-catalog: {message}", file=sys.stderr)
    raise SystemExit(2)


def read_json(path, label, optional=False):
    try:
        with open(path, "r", encoding="utf-8") as stream:
            return json.load(stream)
    except FileNotFoundError:
        if optional:
            return None
        fail(f"{label} file is missing")
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        fail(f"{label} read failed: {error}")


def entries_by_id(document, label):
    if not isinstance(document, dict) or document.get("object") != "list":
        fail(f"{label} catalog envelope must have object=list and data")
    entries = document.get("data")
    if not isinstance(entries, list):
        fail(f"{label} catalog envelope must have object=list and data")
    models = {}
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("id"), str):
            fail(f"{label} catalog entry has no string id")
        models[entry["id"]] = entry
    return models


def previous_models(document):
    if not isinstance(document, dict):
        fail("previous state must be a JSON object")
    for key in ("record", "snapshot"):
        nested = document.get(key)
        if isinstance(nested, dict) and isinstance(nested.get("models"), dict):
            return nested["models"]
    models = document.get("models")
    if isinstance(models, dict):
        return models
    return {}


def model_key(model_id):
    name = model_id.split("/", 1)[-1].split("#", 1)[0]
    return name.lower()


def allowance(entry):
    go = entry.get("go")
    if not isinstance(go, dict):
        go = {}
    usage = go.get("monthly_usage")
    if not isinstance(usage, dict):
        usage = {}
    return entry.get("allowance"), usage.get("go"), go.get("requests_per_month")


def is_free(entry):
    if entry.get("free") is True:
        return True
    try:
        costs = entry["cost"]["text"]
        return all(float(costs[key]["price"]) == 0 for key in ("input", "output"))
    except (KeyError, TypeError, ValueError):
        return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog")
    parser.add_argument("--previous")
    parser.add_argument("--clock")
    args = parser.parse_args()

    catalog_path = args.catalog or os.environ.get("BENCH_WATCH_CATALOG", "")
    previous_path = args.previous or os.environ.get("BENCH_WATCH_PREV", "")
    clock = args.clock or os.environ.get("BENCH_WATCH_CLOCK")
    if not clock:
        clock = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    try:
        datetime.fromisoformat(clock.replace("Z", "+00:00"))
    except ValueError:
        fail("clock must be ISO-8601")

    if not catalog_path:
        fail("catalog path is required")
    catalog_doc = read_json(catalog_path, "catalog", optional=True)
    if catalog_doc is None:
        print(json.dumps({"generated_at": clock, "record": None, "models": {}, "events": []}))
        return
    current = entries_by_id(catalog_doc, "current")

    old = {}
    if previous_path:
        previous_doc = read_json(previous_path, "previous", optional=True)
        if previous_doc is not None:
            old = previous_models(previous_doc)

    events = []

    def add(event_type, model_id, detail):
        events.append({
            "type": event_type,
            "model_key": model_key(model_id),
            "detail": detail,
        })

    if old:
        old_families = {
            entry.get("family")
            for entry in old.values()
            if isinstance(entry, dict) and isinstance(entry.get("family"), str)
        }
        for model_id in sorted(current):
            entry = current[model_id]
            prior = old.get(model_id)
            if prior is None:
                add("new_model", model_id, "New model appears in the public catalog.")
                family = entry.get("family")
                if family in old_families:
                    add("newer_model_in_family", model_id, f"Newer model appears in routed family {family}.")
                continue
            if not isinstance(prior, dict):
                prior = {}
            was_free = is_free(prior)
            now_free = is_free(entry)
            if not was_free and now_free:
                add("free_offer_new", model_id, "A new free offer is available.")
            elif was_free and not now_free:
                add("free_offer_ended", model_id, "The free offer ended.")
            if allowance(prior) != allowance(entry):
                add("allowance_changed", model_id, "The model allowance changed.")

        for model_id in sorted(set(old) - set(current)):
            add("left_model", model_id, "The model left the public catalog.")

    record = {"generated_at": clock, "models": current}
    print(json.dumps({
        "generated_at": clock,
        "record": record,
        "models": current,
        "events": events,
    }, ensure_ascii=False, sort_keys=True))


if __name__ == "__main__":
    main()
