import json
import os
import sys
from pathlib import Path


def run_ids(row):
    if row.get("area") == "batch":
        return {run["run_id"] for run in row.get("runs", []) if run.get("run_id")}
    if isinstance(row.get("runs"), dict):
        return set(row["runs"].get("run_ids", []))
    if "no_skills" in row or "skills" in row:
        return set().union(*(run_ids(row.get(arm) or {}) for arm in ("no_skills", "skills")))
    return set((row.get("repeats") or {}).get("runs", [])) or (
        {row["run_id"]} if row.get("run_id") else set())


def kept(row, runs):
    return any(not (runs / name).is_dir() for name in run_ids(row))


def site_groups(doc):
    for part in (doc, doc.get("history", {})):
        if "models" in part:
            yield part["models"]
        for track in part.get("tracks", {}).values():
            yield track["models"]
    if "domain_trust" in doc:
        yield doc["domain_trust"]["models"]


def site_key(row):
    return (row["slug"], row["arm"]) if "slug" in row else (row["id"],)


def merge_models(previous, fresh, runs):
    pending = {site_key(row): row for row in fresh}
    result = []
    for row in previous:
        key = site_key(row)
        replacement = None if kept(row, runs) else pending.pop(key, None)
        if replacement is not None:
            if "machine" in row:
                replacement["machine"] = row["machine"]
            result.append(replacement)
        else:
            result.append(row)
    for row in pending.values():
        result.append(dict(row, machine=os.environ.get("BENCH_MACHINE") or "server 2"))
    if len(result) == len(fresh):
        by_key = {site_key(row): row for row in result}
        return [by_key[site_key(row)] for row in fresh]
    return result


def complete(previous, fresh, runs):
    available = {site_key(row): run_ids(row) for row in fresh}
    return all(not kept(row, runs) and site_key(row) in available
               and run_ids(row) <= available[site_key(row)] for row in previous)


def write_site(path, doc, previous, runs):
    if previous and not doc.get("reference") and not any(site_groups(doc)):
        return
    partial = False
    for section in (None, "history"):
        old = previous.get(section, {}) if section else previous
        new = doc[section] if section else doc
        if "models" in new:
            rebuilt = {site_key(row) for row in new["models"]}
            if any(kept(row, runs) or site_key(row) not in rebuilt for row in old.get("models", [])):
                partial = True
            new["models"] = merge_models(old.get("models", []), new["models"], runs)
        for name, track in old.get("tracks", {}).items():
            new["tracks"].setdefault(name, dict(track, models=[]))
        for name, track in new.get("tracks", {}).items():
            rows = old.get("tracks", {}).get(name, {}).get("models", [])
            track["models"] = merge_models(rows, track["models"], runs)
    if "benchmark" in doc:
        if previous.get("reference") and (not doc["reference"] or kept(previous["reference"], runs)):
            doc["reference"] = previous["reference"]
            partial = True
        elif doc["reference"] and (not previous.get("reference") or "machine" in previous["reference"]):
            doc["reference"]["machine"] = os.environ.get("BENCH_MACHINE") or "server 2"
        if "domain_trust" in previous:
            old = previous["domain_trust"]
            current = doc.get("domain_trust", {}).get("models", [])
            if not complete(old["models"], current, runs):
                doc["domain_trust"] = old
                partial = True
        if partial:
            if "pricing" in previous:
                doc["pricing"] = previous["pricing"]
            if "skills_delta" in previous.get("benchmark", {}):
                doc["benchmark"]["skills_delta"] = previous["benchmark"]["skills_delta"]
            doc["history"]["versions"] = sorted(set(doc["history"]["versions"]) |
                                                set(previous.get("history", {}).get("versions", [])))
    if dict(doc, generated_at=None) != dict(previous, generated_at=None):
        path.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf8")


def evidence_key(row):
    return ((row.get("model") or {}).get("key"), row.get("effort"), row.get("role_type"),
            row.get("area"), (row.get("suite") or {}).get("id"))


def covers(row, old):
    start = (row.get("window") or {}).get("from")
    before = (old.get("window") or {}).get("from")
    return (start and before and start <= before and "decided" in row
            and "decided" in old and row["decided"] >= old["decided"])


def merge_evidence(previous, fresh, runs):
    runs = Path(runs)
    groups = {}
    for row in fresh:
        groups.setdefault(evidence_key(row), []).append(row)
    keys = set()
    for old in previous:
        key = evidence_key(old)
        matches = groups.get(key, [])
        if not matches or kept(old, runs) or (
                old.get("area") == "real_work" and not any(covers(row, old) for row in matches)):
            keys.add(key)
    carried = [row for row in previous if evidence_key(row) in keys]
    ids = set().union(*(run_ids(row) for row in carried))
    added = [row for row in fresh if evidence_key(row) not in keys and not ids.intersection(run_ids(row))]
    if len(added) < len(fresh):
        print(f"evidence: {len(fresh) - len(added)} local rows held out", file=sys.stderr)
    if not carried:
        return fresh
    result = carried + added
    if len(result) == len(previous) and all(row in result for row in previous):
        return previous
    return result
