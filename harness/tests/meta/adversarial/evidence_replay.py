"""Standalone fixture replay: python3 -I harness/tests/meta/adversarial/evidence_replay.py."""

import copy
from contextlib import closing
import json
import os
from pathlib import Path
import shutil
import sqlite3
import tempfile
import unittest
from unittest.mock import patch


HARNESS = Path(__file__).resolve().parents[3]
FIX = HARNESS / "tests/meta/fixtures/evidence"
ROLES = {"build", "tests", "review", "acceptance", "record", "strategy"}


def fixture(name):
    return json.loads((FIX / name).read_text())


def put(path, value):
    path.write_text(json.dumps(value))


def review(route, date="2026-12-05"):
    return {
        "route": route, "state": "complete",
        "passes": [
            {"pass": i, "state": "complete", "date": date, "score": 90,
             "blocker_recall": 1, "false_claims": 0}
            for i in range(1, 4)
        ],
    }


def request(key, role="review", effort="high", date="2026-12-01"):
    return {"id": key, "model_key": key, "role_type": role,
            "effort": effort, "requested_at": date}


class EvidenceReplay(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(dir="/tmp/opencode")
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.home = self.root / "home"
        self.home.mkdir()
        harness = self.root / "harness"
        harness.mkdir()
        shutil.copy(HARNESS / "export-evidence.py", harness)
        shutil.copy(HARNESS / "revisions.ts", harness)
        shutil.copytree(FIX / "runs", self.root / "runs")
        self.exporter = {"__file__": str(harness / "export-evidence.py"),
                         "__name__": "evidence_replay_exporter"}
        exec(compile((harness / "export-evidence.py").read_bytes(),
                     self.exporter["__file__"], "exec"), self.exporter)

    def export(self, *, benchmark=None, tracks=None, reviews=None, real=None,
               routes=None, catalog=None, requests=None, outcomes=None,
               marks=None, previous=None):
        sources = {
            "benchmark": benchmark if benchmark is not None else {"models": []},
            "tracks": tracks if tracks is not None else {"tracks": {}},
            "review": {"routes": reviews or []},
            "real-work": real if real is not None else {"producer": [], "checker": []},
            "routes": {"allowedRoutes": routes or ["opencode-go/control#high"]},
            "catalog": {"data": catalog or []},
            "requests": requests or [],
        }
        out = self.root / "evidence.json"
        args = ["--out", str(out), "--clock", "2026-12-08T00:00:00Z",
                "--bench-commit", "a" * 40, "--runs-dir", str(self.root / "runs")]
        for name, value in sources.items():
            path = self.root / (name + ".json")
            put(path, value)
            args.extend(["--" + name, str(path)])
        if previous is not None:
            path = self.root / "previous.json"
            put(path, previous)
            args.extend(["--previous", str(path)])
        if outcomes is not None:
            path = self.root / "outcomes.sqlite"
            with closing(sqlite3.connect(path)) as db, db:
                db.execute("CREATE TABLE runs(id INTEGER PRIMARY KEY, started_at TEXT,"
                           "role TEXT, route TEXT, result TEXT, notes TEXT)")
                db.executemany("INSERT INTO runs VALUES(?,?,?,?,?,?)", outcomes)
            args.extend(["--outcomes-db", str(path)])
        if marks is not None:
            path = self.root / "check.sqlite"
            with closing(sqlite3.connect(path)) as db, db:
                db.execute("CREATE TABLE run_check(run_id INTEGER PRIMARY KEY,"
                           "state TEXT, left_pick INTEGER, ran_on TEXT)")
                db.executemany("INSERT INTO run_check VALUES(?,?,?,?)", marks)
            args.extend(["--run-check", str(path)])
        # The gate tests real Git discovery and the clean-tree rule.
        # This replay isolates those two functions from the data path.
        with patch.dict(os.environ, {"HOME": str(self.home)}, clear=True):
            with patch.dict(self.exporter, {"find_repo": lambda: str(self.root),
                                            "check_clean_tree": lambda _: None}):
                self.assertEqual(self.exporter["main"](args), 0)
        return json.loads(out.read_text())

    def test_regraded_run_is_not_counted_twice(self):
        entry = fixture("benchmark.json")["models"][0]
        run_id = entry["repeats"]["runs"][0]
        entry["sources"]["regrade"] = "runs/regrade-fixture"
        entry["repeats"].update(runs=[run_id, run_id], totals=[20, 90],
                                n=2, worst=20, median=55)
        doc = self.export(benchmark={"models": [entry]})
        row = next(r for r in doc["rows"] if r.get("suite") and r["suite"]["id"] == "build")
        self.assertFalse(row["counted"] and row["n"] > 1, row)

    def test_regrade_replaces_prior_score(self):
        entry = fixture("benchmark.json")["models"][0]
        run_id = entry["repeats"]["runs"][0]
        entry["repeats"].update(runs=[run_id], totals=[20], n=1, worst=20, median=20)
        replacement = copy.deepcopy(entry)
        replacement["sources"]["regrade"] = "runs/regrade-fixture"
        replacement["repeats"].update(totals=[90], worst=90, median=90)
        doc = self.export(benchmark={"models": [entry, replacement]})
        row = next(r for r in doc["rows"] if r.get("suite") and r["suite"]["id"] == "build")
        self.assertEqual([(r["run_id"], r["score"], r["state"]) for r in row["runs"]],
                         [(run_id, 90, "regraded")])

    def test_request_requires_exact_model_key(self):
        scored = "opencode-go/family-a/sibling#high"
        missing = "opencode-go/family-b/sibling#high"
        doc = self.export(reviews=[review(scored)], routes=[scored, missing],
                          requests=[request("family-a/sibling"),
                                    request("family-b/sibling")])
        answers = {a["id"]: a for a in doc["requests"]}
        self.assertEqual(answers["family-a/sibling"]["state"], "scored")
        gap = [r for r in doc["rows"] if r["model"]["key"] == "family-b/sibling"
               and r["role_type"] == "review"]
        self.assertEqual(len(gap), 1)
        self.assertEqual(gap[0]["not_counted_reason"], "no evidence")
        self.assertNotEqual(answers["family-b/sibling"]["state"], "scored", answers)

    def test_distinct_canonical_models_have_distinct_coverage(self):
        a, b = "provider-a/same#high", "provider-b/same#high"
        catalog = [{"id": a.split("#")[0], "canonical_id": "lab/a"},
                   {"id": b.split("#")[0], "canonical_id": "lab/b"}]
        doc = self.export(reviews=[review(a)], routes=[a, b], catalog=catalog)
        wanted = {(canonical, role) for canonical in ("lab/a", "lab/b") for role in ROLES}
        actual = {(r["model"]["canonical_id"], r["role_type"]) for r in doc["rows"]}
        self.assertEqual(actual, wanted)

    def test_outcomes_row_survives_legacy_row_collision(self):
        real = fixture("real-work.json")
        route = "opencode-go/beta-2"
        outcomes = [(i, "2026-12-05T12:00:00Z", "red", route, "pass", "unused")
                    for i in range(1, 11)]
        doc = self.export(real=real, outcomes=outcomes, routes=[route])
        rows = [r for r in doc["rows"] if r["model"]["key"] == "beta-2"
                and r["area"] == "real_work" and r["role_type"] == "tests"]
        self.assertEqual([r["decided"] for r in rows if "decided" in r], [10], rows)

    def test_outcome_date_is_utc(self):
        route = "opencode-go/date-control#high"
        outcomes = [(i, "2026-12-05T01:00:00+07:00", "review-a", route, "pass", "unused")
                    for i in range(1, 11)]
        doc = self.export(outcomes=outcomes, routes=[route],
                          requests=[request("date-control", date="2026-12-04")])
        row = next(r for r in doc["rows"] if "decided" in r)
        self.assertEqual((row["evidence_date"], row["window"]["from"],
                          row["window"]["to"], doc["requests"][0]["state"]),
                         ("2026-12-04", "2026-12-04", "2026-12-04", "scheduled"))

    def test_outcome_threshold_and_provider_control(self):
        first, second = "provider-a/shared#high", "provider-b/shared#high"
        outcomes = [(i, "2026-12-05T12:00:00Z", "review-a",
                     first if i <= 6 else second, "pass", "unpublished note")
                    for i in range(1, 13)]
        outcomes.extend((i, "2026-12-05T12:00:00Z", "review-a",
                         "provider-a/nine#high", "pass", "unpublished note")
                        for i in range(13, 22))
        outcomes.append((22, "2026-12-05T12:00:00Z", "review-a",
                         "provider-a/nine#high", "timeout", "unpublished note"))
        marks = [(1, "checked", 1, first), (2, "checked", 0, second)]
        doc = self.export(outcomes=outcomes, marks=marks,
                          routes=[first, second, "provider-a/nine#high"])
        rows = [r for r in doc["rows"] if "decided" in r]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["decided"], 10)
        self.assertEqual(rows[0]["providers"], ["provider-a", "provider-b"])
        self.assertEqual(rows[0]["runs_unchecked"], 10)
        self.assertNotIn("unpublished note", json.dumps(doc))
        self.assertEqual(doc["ratings"], [])
        self.assertEqual(len([r for r in doc["rows"] if r["model"]["key"] == "nine"
                              and r["role_type"] == "review"
                              and r["not_counted_reason"] == "no evidence"]), 1)

    def test_withdrawn_and_vanished_rows_are_not_counted(self):
        entry = fixture("benchmark.json")["models"][0]
        route = entry["provider_model"]
        old_row = {
            "model": {"key": "alpha-1", "canonical_id": None, "family": None},
            "effort": "high", "role_type": "build", "area": "batch",
            "suite": {"id": "build", "revision": 2}, "routes": [route], "counted": True,
            "runs": [{"run_id": run_id, "state": "withdrawn"}
                     for run_id in entry["repeats"]["runs"]],
        }
        vanished = copy.deepcopy(old_row)
        vanished["model"]["key"] = "vanished"
        doc = self.export(benchmark={"models": [entry]}, routes=[route],
                          previous={"revision": 9, "rows": [old_row, vanished]})
        row = next(r for r in doc["rows"] if r.get("suite") and r["suite"]["id"] == "build")
        self.assertEqual((row["counted"], row["not_counted_reason"], row["n"],
                          row["worst"], row["median"], row["evidence_date"]),
                         (False, "all runs withdrawn", 0, None, None, None))
        self.assertFalse(any(r["model"]["key"] == "vanished" for r in doc["rows"]))

    def test_batch_identity_suite_and_cost_control(self):
        entry = fixture("benchmark.json")["models"][0]
        first, second = "provider-a/alpha-1#high", "provider-b/alpha-1#high"
        entry.update(provider_model=first, cost=987654321, rating=987654322)
        other = copy.deepcopy(entry)
        other["provider_model"] = second
        tracks = fixture("tracks.json")
        doc = self.export(benchmark={"models": [entry, other]}, tracks=tracks,
                          routes=[first, second])
        build = [r for r in doc["rows"] if r.get("suite") and r["suite"]["id"] == "build"]
        self.assertEqual([r["routes"] for r in build], [[first], [second]])
        self.assertTrue(all(r["role_type"] == ("tests" if r["suite"]["id"] == "tests"
                                               else "build")
                            for r in doc["rows"]
                            if r.get("suite") and r["suite"]["id"] != "review"))
        self.assertEqual(doc["ratings"], [])
        text = json.dumps(doc)
        self.assertNotIn("987654321", text)
        self.assertNotIn("987654322", text)


if __name__ == "__main__":
    unittest.main(verbosity=2)
