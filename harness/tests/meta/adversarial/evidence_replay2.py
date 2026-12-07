"""Run with python3 -I -B harness/tests/meta/adversarial/evidence_replay2.py."""

import copy
import json
from pathlib import Path
import runpy
import unittest


old = runpy.run_path(str(Path(__file__).with_name("evidence_replay.py")))
fixture, review, request = (old[name] for name in ("fixture", "review", "request"))


class EvidenceReplay2(old["EvidenceReplay"]):
    def export(self, **kwargs):
        # Each permutation is an independent publication in the scratch folder.
        (self.root / "evidence.json").unlink(missing_ok=True)
        return super().export(**kwargs)

    def test_regrade_permutations(self):
        entry = fixture("benchmark.json")["models"][0]
        route = entry["provider_model"]
        run_id = entry["repeats"]["runs"][0]
        old_row = {
            "model": {"key": "alpha-1", "canonical_id": None, "family": None},
            "effort": "high", "role_type": "build", "area": "batch",
            "suite": {"id": "build", "revision": 2}, "routes": [route],
            "runs": [{"run_id": run_id, "state": "withdrawn"}],
        }
        for sticky in (False, True):
            for entries in (((20, False), (90, True)),
                            ((90, True), (20, False)),
                            ((90, True), (70, True)),
                            ((70, True), (90, True)),
                            ((20, False), (90, False)),
                            ((90, False), (20, False))):
                with self.subTest(sticky=sticky, entries=entries):
                    models = []
                    for score, regrade in entries:
                        model = copy.deepcopy(entry)
                        model["repeats"].update(runs=[run_id], totals=[score], n=1,
                                                worst=score, median=score)
                        if regrade:
                            model["sources"]["regrade"] = "runs/regrade-fixture"
                        models.append(model)
                    winning = [score for score, regrade in entries if regrade]
                    expected_score = winning[-1] if winning else entries[0][0]
                    expected_state = ("withdrawn" if sticky else
                                      "regraded" if winning else "counted")
                    doc = self.export(benchmark={"models": models}, routes=[route],
                                      previous={"revision": 9, "rows": [old_row]}
                                      if sticky else None)
                    row = next(r for r in doc["rows"]
                               if r.get("suite") and r["suite"]["id"] == "build")
                    self.assertEqual([(r["run_id"], r["score"], r["state"])
                                      for r in row["runs"]],
                                     [(run_id, expected_score, expected_state)])
                    self.assertEqual((row["n"], row["worst"], row["median"]),
                                     (0, None, None) if sticky else
                                     (1, expected_score, expected_score))

    def test_review_merge_recomputes_aggregates(self):
        route = "opencode-go/review-merge#high"
        first = review(route, "2026-12-03")
        second = review(route, "2026-12-07")
        for item in second["passes"]:
            item["score"] = 10
            item["pass"] += 3
        for entries in ([first, second], [second, first]):
            with self.subTest(first_date=entries[0]["passes"][0]["date"]):
                doc = self.export(reviews=entries, routes=[route],
                                  requests=[request("review-merge", date="2026-12-05")])
                row = next(r for r in doc["rows"] if r.get("suite")
                           and r["suite"]["id"] == "review")
                self.assertEqual(len({r["run_id"] for r in row["runs"]}), 6)
                self.assertEqual((row["n"], row["worst"], row["median"],
                                  row["evidence_date"], doc["requests"][0]["state"]),
                                 (6, 10, 50, "2026-12-07", "scored"))

    def test_duplicate_review_pass_floor(self):
        route = "opencode-go/review-floor#high"
        entry = review(route)
        entry["passes"][2]["pass"] = 1
        doc = self.export(reviews=[entry], routes=[route])
        row = next(r for r in doc["rows"] if r.get("suite")
                   and r["suite"]["id"] == "review")
        self.assertEqual((len(row["runs"]), row["n"], row["counted"]), (2, 2, False))

    def test_unrouted_key_with_source_evidence(self):
        route = "opencode-go/unrouted#high"
        doc = self.export(reviews=[review(route)], routes=["opencode-go/control#high"],
                          requests=[request("unrouted")])
        answer = doc["requests"][0]
        self.assertEqual((answer["state"], answer["reason"]),
                         ("skipped", "unknown model key"))

    def test_stale_request_same_day_and_empty_sibling(self):
        route = "opencode-go/family-a/sibling#high"
        sibling = "opencode-go/family-b/sibling#high"
        doc = self.export(reviews=[review(route)], routes=[route, sibling],
                          requests=[request("family-a/sibling", date="2026-12-05"),
                                    request("family-b/sibling")])
        self.assertEqual([a["state"] for a in doc["requests"]], ["scheduled", "scheduled"])
        gaps = [r for r in doc["rows"] if r["model"]["key"] == "family-b/sibling"]
        self.assertEqual(len(gaps), 6)
        self.assertTrue(all(not r["counted"] and r["not_counted_reason"] == "no evidence"
                            and r["n"] == 0 and r["median"] is None for r in gaps))

    def test_separate_suite_scores(self):
        entry = fixture("benchmark.json")["models"][0]
        route = entry["provider_model"]
        doc = self.export(benchmark={"models": [entry]}, tracks=fixture("tracks.json"),
                          routes=[route])
        rows = {r["suite"]["id"]: (r["role_type"], r["n"], r["worst"], r["median"])
                for r in doc["rows"] if r.get("suite") and r["model"]["key"] == "alpha-1"}
        self.assertEqual(rows, {"build": ("build", 2, 88, 89),
                                "bugfix": ("build", 2, 80, 84),
                                "tests": ("tests", 1, 92, 92)})

    def test_no_previous_score_carry_for_missing_score(self):
        entry = fixture("benchmark.json")["models"][0]
        route = entry["provider_model"]
        previous = self.export(benchmark={"models": [entry]}, routes=[route])
        entry["score"].pop("total")
        entry["repeats"]["totals"] = [None, None]
        doc = self.export(benchmark={"models": [entry]}, routes=[route], previous=previous)
        row = next(r for r in doc["rows"] if r.get("suite") and r["suite"]["id"] == "build")
        self.assertEqual((row["counted"], row["n"], row["worst"], row["median"]),
                         (False, 2, None, None))

    def test_outcome_floor_after_exclusion(self):
        route = "opencode-go/floor#high"
        for total in (10, 11):
            with self.subTest(total=total):
                # The two database files are scratch copies.
                for name in ("outcomes.sqlite", "check.sqlite"):
                    (self.root / name).unlink(missing_ok=True)
                outcomes = [(i, "2026-12-05", "review-a", route, "pass",
                             "unpublished fixture note") for i in range(1, total + 1)]
                doc = self.export(outcomes=outcomes, marks=[(1, "checked", 1, route)],
                                  routes=[route])
                rows = [r for r in doc["rows"] if "decided" in r]
                self.assertEqual([r["decided"] for r in rows], [10] if total == 11 else [])
                self.assertNotIn("unpublished fixture note", json.dumps(doc))


if __name__ == "__main__":
    unittest.main(verbosity=2)
