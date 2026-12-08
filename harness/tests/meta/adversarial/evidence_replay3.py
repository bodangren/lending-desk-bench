"""Read-only live closure scan. Run with python3 -I -B."""

from collections import defaultdict
from datetime import date, timedelta
import json
from pathlib import Path
from statistics import median


DATA = Path(__file__).resolve().parents[4] / "docs/assets/data"
HOME = Path.home()
ROLES = {"build", "tests", "review", "acceptance", "record", "strategy"}
EFFORTS = {"high", "medium", "low", "xhigh", "default", "unrecorded"}
SUITE_ROLE = {"build": "build", "bugfix": "build", "change": "build",
              "docs-and-ops": "build", "tests": "tests", "review": "review"}


def read(path):
    return json.loads(path.read_text())


def key(route):
    return route.split(" (", 1)[0].replace("[1m]", "").split("#", 1)[0].split("/", 1)[1].lower()


def main():
    doc = read(DATA / "evidence.json")
    rows = doc["rows"]
    expected = defaultdict(dict)
    for suite, entries, field in [
        ("build", read(DATA / "benchmark.json")["models"], "provider_model"),
        *((suite, block["models"], "model")
          for suite, block in read(DATA / "tracks.json")["tracks"].items()),
    ]:
        for entry in entries:
            group = expected[suite, entry[field]]
            sources = entry.get("sources", {})
            regraded = suite == "build" and sources.get("regrade") != sources.get("agent")
            repeats = entry["repeats"]
            for run_id, score in zip(repeats["runs"], repeats["totals"], strict=True):
                if run_id not in group or regraded:
                    group[run_id] = score
    for entry in read(DATA / "review.json")["routes"]:
        route = entry["route"]
        group = expected["review", route]
        for run in entry["passes"]:
            if run["state"] in {"complete", "provisional"}:
                group.setdefault(f"{route}#pass{run['pass']}", run.get("score"))

    suite_rows = [r for r in rows if r["suite"] is not None]
    actual = set()
    for i, row in enumerate(rows):
        if row["suite"] is None:
            continue
        path = f"rows[{i}]"
        suite = row["suite"]["id"]
        assert row["role_type"] == SUITE_ROLE[suite], path
        assert len(row["routes"]) == 1, path
        identity = (suite, row["routes"][0])
        assert identity not in actual, path
        assert identity in expected, path
        actual.add(identity)
        assert row["model"]["key"] == key(identity[1]), path
        runs = row["runs"]
        assert len({r["run_id"] for r in runs}) == len(runs), path
        assert {r["run_id"]: r["score"] for r in runs} == expected[identity], path
        live = [r for r in runs if r["state"] != "withdrawn"]
        scores = [r["score"] for r in live if r["score"] is not None]
        dates = [r["date"] for r in live if r["date"] is not None]
        assert (row["n"], row["worst"], row["median"], row["evidence_date"]) == (
            len(live), min(scores) if scores else None,
            median(scores) if scores else None, max(dates) if dates else None,
        ), path
    assert actual == set(expected)
    print(f"Source score, identity, suite and aggregate checks: {len(suite_rows)} rows")

    routed = read(HOME / ".config/ra-quota/routes.json")["allowedRoutes"]
    routed_keys = {key(route) for route in routed}
    coverage = {(r["model"]["key"], r["role_type"]) for r in rows}
    assert {(k, role) for k in routed_keys for role in ROLES} <= coverage
    for i, row in enumerate(rows):
        if row["area"] == "batch" and row["suite"] is None:
            assert (row["counted"], row["not_counted_reason"], row["runs"],
                    row["n"], row["median"], row["routes"]) == (
                        False, "no evidence", [], 0, None, []), f"rows[{i}]"
    print(f"Coverage checks: {len(routed_keys) * len(ROLES)} routed key-role cells")

    request_file = HOME / "Desktop/advantage-pr/measure/reports/bench-requests.json"
    source = read(request_file)
    requests = source["requests"] if isinstance(source, dict) else source
    answers = {r["id"]: r for r in doc["requests"]}
    assert len(answers) == len(requests) == len(doc["requests"])
    assert set(answers) == {r["id"] for r in requests}
    batch_keys = {key(route) for route in routed if route.startswith("opencode-go/")}
    batch_keys.update(key(route) for r in rows for route in r["routes"]
                      if route.startswith("opencode-go/"))
    next_run = (date.fromisoformat(doc["published_at"][:10]) + timedelta(days=1)).isoformat()
    for req in requests:
        k, role, effort = (req[f] for f in ("model_key", "role_type", "effort"))
        if role not in ROLES:
            want = ("skipped", None, "unknown role type")
        elif effort not in EFFORTS:
            want = ("skipped", None, "unknown effort")
        elif k not in routed_keys:
            want = ("skipped", None, "unknown model key")
        else:
            newer = [r["evidence_date"] for r in rows if r["counted"]
                     and r["model"]["key"] == k and r["role_type"] == role
                     and r["effort"] == effort and r["evidence_date"]
                     and r["evidence_date"] > req["requested_at"][:10]]
            if newer:
                want = ("scored", max(newer), "counted row with newer evidence_date")
            elif k in batch_keys:
                want = ("scheduled", next_run, "next routine run")
            else:
                want = ("skipped", None, "no batch path for this provider")
        assert tuple(answers[req["id"]][f] for f in ("state", "date", "reason")) == want, req["id"]
    assert doc["ratings"] == []
    print(f"Full-key request checks: {len(answers)} answers; ratings empty")


if __name__ == "__main__":
    main()
