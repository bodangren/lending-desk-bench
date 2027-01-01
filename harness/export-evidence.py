#!/usr/bin/env python3
"""Publish the bench evidence file (spec FR-1 to FR-8, FR-12).

Reads the batch score files, the committed real-work analysis (or the
filtered outcome export when the run_check database exists), the routed
list, an optional catalog file, an optional request file and an optional
previous evidence file, then writes the evidence file atomically.

Python 3 standard library only. No network call.

Exit codes: 0 means a new revision was written; 3 means no content
change, nothing written, reason on stdout; 2 means a usage error, a bad
input, a failed read, or a dirty tree; 1 means an internal error.

The optional --job-output flag is repeatable and accepts one path per use.
Each value must be a safe repo-relative path.
An absolute path or a path that holds a ".." segment is a usage error.
With the flag, the clean-tree check ignores a tracked change at exactly a
listed path (FR-26).
Any other tracked change still gives exit 2.
Without the flag, the dirty-tree rule is unchanged.
"""

import argparse
import hashlib
import importlib.util
import json
import math
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

_HERE = Path(__file__).resolve().parent
keep = None
if (_HERE / "keep_published.py").is_file():
    _spec = importlib.util.spec_from_file_location("keep_published", _HERE / "keep_published.py")
    keep = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(keep)
elif (_HERE / "generate-model-pages.py").is_file():
    raise SystemExit("harness/keep_published.py is required for a full export")

SCHEMA = "bench-evidence/1"
SUITE_IDS = ("build", "bugfix", "tests", "change", "review", "docs-and-ops")
TRACK_SUITES = {
    "bugfix": "build",
    "tests": "tests",
    "change": "build",
    "docs-and-ops": "build",
}
ROLE_TYPES = ("build", "tests", "review", "acceptance", "record", "strategy")
EFFORTS = ("high", "medium", "low", "xhigh", "default", "unrecorded")
VALUE_EFFORTS = ("high", "medium", "low", "xhigh", "default")
OUTCOME_EFFORTS = ("high", "medium", "low", "xhigh", "default")
OUTCOME_TOKENS_NOTE = "outcome database holds no token counts"
NEW_ROLE_MAP = {
    "red": "tests",
    "review-a": "review",
    "review-b": "review",
    "review-c": "review",
    "spec-review": "review",
    "adversarial": "review",
    "record": "record",
    "small": "record",
    "strategy": "strategy",
}
MIN_COUNT = 5
REVIEW_MIN_COUNT = 3
FILTER_VALUE = "cost-order/run_check/1"
TOKENS_NOTE = "real-work source has no four-class producer-round split"
HEX40 = re.compile(r"^[0-9a-f]{40}$")
DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
NAMED_EFFORTS = ("high", "medium", "low", "xhigh")


def safe_run_id(run_id):
    if not isinstance(run_id, str) or run_id == "":
        return False
    if run_id in (".", "..") or ".." in run_id:
        return False
    if "/" in run_id or "\\" in run_id:
        return False
    if os.path.isabs(run_id):
        return False
    if len(run_id) >= 2 and run_id[0].isalpha() and run_id[1] == ":":
        return False
    return True


def run_record_date(runs_dir, run_id):
    """Return the UTC session date of a run, or None when unreadable."""
    if not safe_run_id(run_id):
        return None
    if not isinstance(runs_dir, str) or runs_dir == "":
        return None
    path = os.path.join(runs_dir, run_id, "artifacts",
                        "executor", "session-export.json")
    try:
        with open(path, encoding="utf-8") as handle:
            doc = json.load(handle)
    except (OSError, UnicodeDecodeError, ValueError):
        return None
    if not isinstance(doc, dict):
        return None
    info = doc.get("info")
    if not isinstance(info, dict):
        return None
    timing = info.get("time")
    if not isinstance(timing, dict):
        return None
    created = timing.get("created")
    if isinstance(created, bool):
        return None
    if not isinstance(created, (int, float)):
        return None
    try:
        moment = datetime.fromtimestamp(created / 1000, tz=timezone.utc)
    except (OverflowError, OSError, ValueError):
        return None
    return moment.strftime("%Y-%m-%d")


def cli_model_value(cli_flags):
    """The launched route from the identity cli_flags, or None when absent."""
    if cli_flags is None:
        return None
    if isinstance(cli_flags, dict):
        value = cli_flags.get("--model")
        return value if isinstance(value, str) else None
    if isinstance(cli_flags, list):
        for index, flag in enumerate(cli_flags):
            if flag == "--model" and index + 1 < len(cli_flags):
                value = cli_flags[index + 1]
                return value if isinstance(value, str) else None
        return None
    return None


def run_record_effort(runs_dir, run_id):
    """Return the record effort of a run: a named effort, "default", or None.

    A named effort needs the FR-13 rule: the identity variant holds it and
    the session export confirms the same variant. The "default" effort needs
    a readable identity with variant null, a plain model_ref with no "#",
    an absent or plain cli_flags --model value, and a session export that
    holds "default" in info.model.variant. A missing identity file, a
    missing variant field, an unconfirmed variant, or a missing session
    export gives no effort.
    """
    if not safe_run_id(run_id):
        return None
    if not isinstance(runs_dir, str) or runs_dir == "":
        return None
    ident_path = os.path.join(runs_dir, run_id, "artifacts",
                              "execution-identity.json")
    try:
        with open(ident_path, encoding="utf-8") as handle:
            ident = json.load(handle)
    except (OSError, UnicodeDecodeError, ValueError):
        return None
    if not isinstance(ident, dict):
        return None
    if "variant" not in ident:
        return None
    variant = ident.get("variant")
    sess_path = os.path.join(runs_dir, run_id, "artifacts",
                             "executor", "session-export.json")
    try:
        with open(sess_path, encoding="utf-8") as handle:
            sess = json.load(handle)
    except (OSError, UnicodeDecodeError, ValueError):
        return None
    if not isinstance(sess, dict):
        return None
    info = sess.get("info")
    if not isinstance(info, dict):
        return None
    model = info.get("model")
    if not isinstance(model, dict):
        return None
    session_variant = model.get("variant")
    if variant in NAMED_EFFORTS:
        if session_variant != variant:
            return None
        return variant
    if variant is None:
        model_ref = ident.get("model_ref")
        if not isinstance(model_ref, str) or model_ref == "":
            return None
        if "#" in model_ref:
            return None
        cli_model = cli_model_value(ident.get("cli_flags"))
        if cli_model is not None and "#" in cli_model:
            return None
        if session_variant != "default":
            return None
        return "default"
    return None


def route_variant(route):
    """The FR-14 effort source of one real-work route (FR-2 derivation).

    A route with "#variant" gives that variant. A route with no "#"
    gives "default".
    """
    text = route
    at = text.find(" (")
    if at >= 0:
        text = text[:at]
    text = text.replace("[1m]", "")
    if "#" in text:
        return text.split("#", 1)[1]
    return "default"


def real_work_effort(routes):
    """Return (effort, reason) for a real-work row from its route variants.

    One mapped source entry stays one row: no split, no copy. One in-set
    variant gives that effort. Different variants give "unrecorded" with
    "routes of mixed effort". One variant outside the value set gives
    "unrecorded" with "route variant outside effort value set". No routes
    gives "unrecorded" with no reason, so the FR-2 count rule applies.
    """
    variants = set()
    for route in routes:
        if isinstance(route, str):
            variants.add(route_variant(route))
    if len(variants) == 0:
        return "unrecorded", None
    if len(variants) == 1:
        single = next(iter(variants))
        if single in VALUE_EFFORTS:
            return single, None
        return "unrecorded", "route variant outside effort value set"
    return "unrecorded", "routes of mixed effort"


def all_run_efforts(runs, runs_dir):
    """The giving efforts of all runs of a row, live and withdrawn (FR-21)."""
    giving = set()
    for run in runs:
        if not isinstance(run, dict):
            continue
        effort = run_record_effort(runs_dir, run.get("run_id"))
        if effort is not None:
            giving.add(effort)
    return giving


def resolve_effort(giving, routes):
    """The one effort function of every batch row (FR-14, FR-21).

    Returns (effort, mixed). One giving effort is the row effort. With no
    giving effort, or with a mixed set, a single named route suffix gives
    the effort and else "unrecorded" stands. The mixed flag is true for two
    or more giving efforts.
    """
    if len(giving) == 1:
        return next(iter(giving)), False
    suffixes = set()
    for route in routes:
        if isinstance(route, str):
            _key, suffix = derive_route(route)
            if suffix in NAMED_EFFORTS:
                suffixes.add(suffix)
    effort = next(iter(suffixes)) if len(suffixes) == 1 else "unrecorded"
    return effort, len(giving) > 1


def apply_run_records(row, runs, runs_dir):
    """Set run dates and the row effort from run records.

    Effort and the mixed-effort test run over all runs, live and withdrawn.
    Returns the mixed-effort flag.
    """
    for run in runs:
        if not isinstance(run, dict):
            continue
        run["date"] = run_record_date(runs_dir, run.get("run_id"))
    giving = all_run_efforts(runs, runs_dir)
    row["_giving_efforts"] = sorted(giving)
    row["effort"], mixed = resolve_effort(giving, row.get("routes", []))
    return mixed


ARM_RE = re.compile(r"^(?:[a-z]+-)?([ab])-")
DEFAULT_REQUESTS = ("Desktop", "advantage-pr", "measure", "reports",
                    "bench-requests.json")


def run_arm(run_id):
    """The arm of a batch run from its id prefix (FR-17): "a", "b" or None.

    Track run ids read `bf-a-...`; build run ids read `a-...`.
    """
    if not isinstance(run_id, str):
        return None
    match = ARM_RE.match(run_id)
    return match.group(1) if match else None


ALL_WITHDRAWN = "all runs withdrawn"
MIXED_EFFORT = "mixed run effort"


MAX_FINITE_INT = int(sys.float_info.max)


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def finite_integer(value):
    return -MAX_FINITE_INT <= value <= MAX_FINITE_INT


def finite_number(value):
    if not is_number(value):
        return False
    if type(value) is int and not finite_integer(value):
        return False
    return math.isfinite(value)


def finite_or_none(value):
    return value if finite_number(value) else None


def run_aggregate(runs):
    """The one aggregate of n, worst and median over live runs (FR-21).

    A live run with a finite score counts and enters worst and median.
    A live run with a missing score counts and enters no aggregate. A live
    run with a non-finite score counts nowhere. Worst and median are None
    with no finite live score.
    """
    live = [run for run in runs
            if isinstance(run, dict) and run.get("state") != "withdrawn"]
    counting = [run for run in live if not run.get("_nonfinite")]
    scores = [run["score"] for run in counting if finite_number(run.get("score"))]
    return (len(counting),
            min(scores) if scores else None,
            median_of(scores) if scores else None)


def recompute_live(row):
    """Recompute n, worst, median and evidence_date over the live runs.

    Live means not withdrawn (FR-17).
    """
    runs = [run for run in row.get("runs", []) if isinstance(run, dict)]
    live = [run for run in runs if run.get("state") != "withdrawn"]
    dates = [run["date"] for run in live if isinstance(run.get("date"), str)]
    row["n"], row["worst"], row["median"] = run_aggregate(runs)
    row["evidence_date"] = max(dates) if dates else None
    if row.get("role_type") == "review" and row.get("area") == "batch":
        route_state = row.pop("_review_route_state", None)
        has_passes = row.pop("_review_has_passes", False)
        missing_field = row.pop("_review_missing_field", None)
        counted = [run for run in live
                   if run.get("state") == "counted"]
        if route_state != "complete":
            row["counted"] = False
            row["not_counted_reason"] = "route state is not complete"
        elif not has_passes:
            row["counted"] = False
            row["not_counted_reason"] = "no evidence"
        elif len(counted) < REVIEW_MIN_COUNT:
            row["counted"] = False
            row["not_counted_reason"] = (
                "fewer than %d counted passes" % REVIEW_MIN_COUNT)
        elif missing_field is not None:
            row["counted"] = False
            row["not_counted_reason"] = missing_field
        else:
            row["counted"] = True
            row["not_counted_reason"] = None


def set_batch_state(row, defect, mixed):
    """Set counted and the reason of a batch row.

    A first-defect reason wins, then "all runs withdrawn", then "mixed run
    effort" (FR-21).
    """
    live = [run for run in row.get("runs", [])
            if isinstance(run, dict) and run.get("state") != "withdrawn"]
    if defect is not None:
        row["counted"] = False
        row["not_counted_reason"] = defect
    elif not live:
        row["counted"] = False
        row["not_counted_reason"] = ALL_WITHDRAWN
    elif mixed:
        row["counted"] = False
        row["not_counted_reason"] = MIXED_EFFORT
    else:
        row["counted"] = True
        row["not_counted_reason"] = None


class Fail(Exception):
    """A controlled failure: exit 2 with a clean one-line message."""


def parse_args(argv):
    parser = argparse.ArgumentParser(
        prog="export-evidence",
        description="Publish the bench evidence file.",
    )
    parser.add_argument("--out", default=None)
    parser.add_argument("--previous", default=None)
    parser.add_argument("--clock", default=None)
    parser.add_argument("--bench-commit", default=None)
    parser.add_argument("--benchmark", default=None)
    parser.add_argument("--tracks", default=None)
    parser.add_argument("--review", default=None)
    parser.add_argument("--real-work", default=None)
    parser.add_argument("--routes", default=None)
    parser.add_argument("--catalog", default=None)
    parser.add_argument("--requests", default=None)
    parser.add_argument("--run-check", default=None)
    parser.add_argument("--outcomes-input", default=None)
    parser.add_argument("--outcomes-db", default=None)
    parser.add_argument("--runs-dir", default=None)
    parser.add_argument(
        "--job-output",
        action="append",
        default=None,
        metavar="PATH",
        help=(
            "Repeatable safe repo-relative path. The clean-tree check "
            "ignores a tracked change at exactly this path (FR-26). "
            "Absolute paths and paths that hold a \"..\" segment are usage errors."
        ),
    )
    args = parser.parse_args(argv)
    for path in args.job_output or []:
        if os.path.isabs(path) or ".." in path.split("/"):
            parser.error("--job-output must be a safe repo-relative path")
    return args


def pick(flag_value, env_name, default):
    if flag_value is not None:
        return flag_value
    value = os.environ.get(env_name)
    if value is not None and value != "":
        return value
    return default


def run_git(repo, args):
    try:
        result = subprocess.run(
            ["git"] + args,
            cwd=repo,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=60,
        )
    except OSError as exc:
        raise Fail("git unavailable: %s" % exc)
    return result


def find_repo():
    try:
        result = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=60,
        )
    except OSError as exc:
        raise Fail("git unavailable: %s" % exc)
    if result.returncode != 0:
        raise Fail("not a git repository")
    return result.stdout.strip()


def check_clean_tree(repo, job_outputs=None, input_paths=None):
    def is_measure_path(path):
        return (
            not os.path.isabs(path)
            and ".." not in path.split("/")
            and path.startswith("measure/")
        )

    if job_outputs is None:
        try:
            result = subprocess.run(
                ["git", "status", "--porcelain", "-z"],
                cwd=repo,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=60,
            )
        except OSError as exc:
            raise Fail("git unavailable: %s" % exc)
        if result.returncode != 0:
            raise Fail("dirty tree: git status failed")
        entries = result.stdout.split(b"\0")
        index = 0
        while index < len(entries):
            entry = entries[index]
            index += 1
            if not entry:
                continue
            if len(entry) < 4 or entry[2:3] != b" ":
                raise Fail("dirty tree: git status failed")
            status = entry[:2]
            if status == b"??":
                continue
            paths = [os.fsdecode(entry[3:])]
            if b"R" in status or b"C" in status:
                if index >= len(entries) or not entries[index]:
                    raise Fail("dirty tree: git status failed")
                paths.append(os.fsdecode(entries[index]))
                index += 1
            if not all(is_measure_path(path) for path in paths):
                raise Fail("dirty tree: the repository has uncommitted changes")
        return

    try:
        result = subprocess.run(
            ["git", "status", "--porcelain", "-z"],
            cwd=repo,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=60,
        )
    except OSError as exc:
        raise Fail("git unavailable: %s" % exc)
    if result.returncode != 0:
        raise Fail("dirty tree: git status failed")
    entries = result.stdout.split(b"\0")
    allowed = set(job_outputs)
    protected = set() if input_paths is None else set(input_paths)
    unmerged = (b"DD", b"AU", b"UD", b"UA", b"DU", b"AA", b"UU")
    index = 0
    while index < len(entries):
        entry = entries[index]
        index += 1
        if not entry:
            continue
        if len(entry) < 4 or entry[2:3] != b" ":
            raise Fail("dirty tree: git status failed")
        status = entry[:2]
        if status == b"??":
            continue
        paths = [os.fsdecode(entry[3:])]
        if b"R" in status or b"C" in status:
            if index >= len(entries) or not entries[index]:
                raise Fail("dirty tree: git status failed")
            paths.append(os.fsdecode(entries[index]))
            index += 1
        if b"T" in status or status in unmerged:
            if any(path in allowed and path in protected for path in paths):
                raise Fail("dirty tree: the repository has uncommitted changes")
        if any(path not in allowed and not is_measure_path(path) for path in paths):
            raise Fail("dirty tree: the repository has uncommitted changes")


def head_commit(repo):
    result = run_git(repo, ["rev-parse", "HEAD"])
    if result.returncode != 0:
        raise Fail("cannot read HEAD")
    return result.stdout.strip()


def repo_relative_path(repo, path):
    if not isinstance(path, str) or path == "":
        return None
    try:
        repo_abs = os.path.abspath(repo)
        path_abs = os.path.abspath(path)
        rel = os.path.relpath(path_abs, repo_abs)
    except (OSError, ValueError):
        return None
    if rel in (os.curdir, os.pardir) or rel.startswith(os.pardir + os.sep) or os.path.isabs(rel):
        return None
    return rel.replace(os.sep, "/")


def parse_clock(value):
    if value is None:
        return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    text = value.strip()
    probe = text
    if probe.endswith("Z"):
        probe = probe[:-1] + "+00:00"
    try:
        datetime.fromisoformat(probe)
    except ValueError:
        raise Fail("clock: bad ISO-8601 value")
    return text


def clock_date(clock):
    match = DATE_RE.match(clock[:10])
    if not match:
        raise Fail("clock: bad ISO-8601 value")
    return clock[:10]


def next_day(date_text):
    year, month, day = (int(part) for part in date_text.split("-"))
    try:
        shifted = datetime(year, month, day) + timedelta(days=1)
    except ValueError:
        raise Fail("clock: bad ISO-8601 value")
    return shifted.strftime("%Y-%m-%d")


def valid_commit(value):
    return isinstance(value, str) and HEX40.match(value) is not None


def load_json_file(path, source):
    if not os.path.exists(path):
        raise Fail("%s: missing file %s" % (source, path))
    try:
        with open(path, encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, UnicodeDecodeError) as exc:
        raise Fail("%s: cannot read file: %s" % (source, exc))
    except json.JSONDecodeError as exc:
        raise Fail("%s: bad JSON: %s" % (source, exc))


def require_regular_file(path, source):
    if os.path.islink(path) or not os.path.isfile(path):
        raise Fail("%s: not a regular file: %s" % (source, path))
    try:
        if os.path.getsize(path) == 0:
            raise Fail("%s: empty file: %s" % (source, path))
    except OSError as exc:
        raise Fail("%s: cannot read file: %s" % (source, exc))


def require_dict(doc, source):
    if not isinstance(doc, dict):
        raise Fail("%s: wrong shape: need a JSON object" % source)
    return doc


def derive_route(route):
    """Split a route into (model key, effort) per FR-2."""
    text = route
    at = text.find(" (")
    if at >= 0:
        text = text[:at]
    text = text.replace("[1m]", "")
    if "#" in text:
        base, effort = text.split("#", 1)
    else:
        base, effort = text, "unrecorded"
    if "/" in base:
        rest = base.split("/", 1)[1]
    else:
        rest = base
    return rest.lower(), effort


def catalog_base(route):
    """The catalog id form of a route: no note, no variant."""
    text = route
    at = text.find(" (")
    if at >= 0:
        text = text[:at]
    return text.split("#", 1)[0]


def route_provider(route):
    text = route
    at = text.find(" (")
    if at >= 0:
        text = text[:at]
    if "/" in text:
        return text.split("/", 1)[0]
    return ""


def norm_key(value):
    text = value
    if "/" in text:
        text = text.split("/")[-1]
    text = text.lower()
    if text.endswith("-free"):
        text = text[: -len("-free")]
    return text


def map_usage(usage):
    if not isinstance(usage, dict):
        return None
    result = {}
    for source, target in (("input", "input"), ("output", "output"),
                           ("cacheRead", "cache_read"),
                           ("cacheWrite", "cache_write")):
        value = usage.get(source)
        result[target] = value if type(value) is int and value >= 0 else None
    return result


def tokens_of(usage):
    mapped = map_usage(usage) if usage is not None else None
    if mapped is None and usage is not None:
        return None
    return mapped


def number_or_none(value):
    if type(value) is int and value >= 0:
        return value
    return None


def usage_defect(usage):
    if not isinstance(usage, dict):
        return "missing usage"
    for field in ("input", "output", "cacheRead", "cacheWrite"):
        if field not in usage or not is_number(usage[field]):
            return "missing usage"
        value = usage[field]
        if not finite_number(value):
            return "non-finite usage.%s" % field
        if type(value) is not int or value < 0:
            return "invalid usage"
    return None


def median_of(values):
    ordered = sorted(values)
    count = len(ordered)
    if count == 0:
        return None
    middle = count // 2
    if count % 2 == 1:
        return ordered[middle]
    return (ordered[middle - 1] + ordered[middle]) / 2


def canonical_json(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def suite_hash(payload):
    return hashlib.sha256(canonical_json(payload).encode("utf-8")).hexdigest()


def current_fixture_revision(script_harness, benchmark_doc, tracks_doc):
    path = os.path.join(script_harness, "revisions.ts")
    try:
        with open(path, encoding="utf-8") as handle:
            text = handle.read()
    except OSError:
        text = ""
    match = re.search(r"FIXTURE_REVISION\s*=\s*(\d+)", text)
    if match:
        return int(match.group(1))
    seen = []
    try:
        for entry in benchmark_doc.get("models", []):
            if isinstance(entry, dict) and isinstance(entry.get("fixture_revision"), int):
                seen.append(entry["fixture_revision"])
        for suite_doc in tracks_doc.get("tracks", {}).values():
            if not isinstance(suite_doc, dict):
                continue
            for entry in suite_doc.get("models", []):
                if isinstance(entry, dict) and isinstance(entry.get("fixture_revision"), int):
                    seen.append(entry["fixture_revision"])
    except AttributeError:
        pass
    return max(seen) if seen else 2


def load_catalog(path):
    if path is None:
        return None
    require_regular_file(path, "catalog")
    doc = load_json_file(path, "catalog")
    require_dict(doc, "catalog")
    data = doc.get("data")
    if not isinstance(data, list):
        raise Fail("catalog: renamed envelope: need the data list")
    table = {}
    for entry in data:
        if not isinstance(entry, dict):
            continue
        base = entry.get("id")
        if not isinstance(base, str) or base == "":
            continue
        if base not in table:
            table[base] = entry
    return table


def load_family_routes(repo):
    """The model-guide family list. Lenient: a missing file means no hints."""
    path = os.path.join(repo, "harness", "model-guide", "routes.json")
    try:
        with open(path, encoding="utf-8") as handle:
            doc = json.load(handle)
    except (OSError, UnicodeDecodeError, ValueError):
        return {}
    table = {}
    if isinstance(doc, list):
        for entry in doc:
            if not isinstance(entry, dict):
                continue
            route = entry.get("route")
            family = entry.get("family")
            if isinstance(route, str) and isinstance(family, str):
                table.setdefault(route, family)
    return table


def catalog_identity(table, route):
    if table is None:
        return None, None
    entry = table.get(catalog_base(route))
    if not isinstance(entry, dict):
        return None, None
    canonical = entry.get("canonical_id")
    family = entry.get("family")
    if not isinstance(canonical, str):
        canonical = None
    if not isinstance(family, str):
        family = None
    return canonical, family


def same_routes(row, routes):
    """True when the previous row lists exactly the same routes (FR-17)."""
    prev_routes = row.get("routes") if isinstance(row, dict) else None
    if not isinstance(prev_routes, list):
        return False
    return sorted(str(item) for item in prev_routes) == sorted(
        str(item) for item in routes)


def stored_identity(prev_rows, match, routes):
    canonicals = set()
    families = set()
    for row in prev_rows:
        if row_identity_tuple(row) != match:
            continue
        if not same_routes(row, routes):
            continue
        model = row.get("model") if isinstance(row, dict) else None
        if not isinstance(model, dict):
            continue
        if isinstance(model.get("canonical_id"), str):
            canonicals.add(model["canonical_id"])
        if isinstance(model.get("family"), str):
            families.add(model["family"])
    canonical = next(iter(canonicals)) if len(canonicals) == 1 else None
    family = next(iter(families)) if len(families) == 1 else None
    return canonical, family


def row_match_tuple(row):
    model = row.get("model") if isinstance(row, dict) else None
    key = model.get("key") if isinstance(model, dict) else None
    canonical = model.get("canonical_id") if isinstance(model, dict) else None
    suite = row.get("suite") if isinstance(row, dict) else None
    suite_id = suite.get("id") if isinstance(suite, dict) else None
    return (
        key,
        canonical,
        row.get("effort") if isinstance(row, dict) else None,
        row.get("role_type") if isinstance(row, dict) else None,
        row.get("area") if isinstance(row, dict) else None,
        suite_id,
    )


def row_identity_tuple(row):
    model = row.get("model") if isinstance(row, dict) else None
    key = model.get("key") if isinstance(model, dict) else None
    suite = row.get("suite") if isinstance(row, dict) else None
    suite_id = suite.get("id") if isinstance(suite, dict) else None
    return (
        key,
        row.get("effort"),
        row.get("role_type"),
        row.get("area"),
        suite_id,
    )


def withdrawn_match(row):
    """Identity for a withdrawn mark: key, role, area and suite (FR-15).

    The effort takes no part, so a mark from an older revision still binds
    a rebuilt row with a new effort.
    """
    model = row.get("model") if isinstance(row, dict) else None
    key = model.get("key") if isinstance(model, dict) else None
    suite = row.get("suite") if isinstance(row, dict) else None
    suite_id = suite.get("id") if isinstance(suite, dict) else None
    return (
        key,
        row.get("role_type") if isinstance(row, dict) else None,
        row.get("area") if isinstance(row, dict) else None,
        suite_id,
    )


def withdrawn_run_ids(prev_rows, match):
    """Run ids that a previous row with the same key, role, area and suite
    marks withdrawn."""
    found = set()
    for row in prev_rows:
        if withdrawn_match(row) != match:
            continue
        runs = row.get("runs")
        if not isinstance(runs, list):
            continue
        for run in runs:
            if isinstance(run, dict) and run.get("state") == "withdrawn":
                run_id = run.get("run_id")
                if run_id is not None:
                    found.add(run_id)
    return found


def make_batch_row(key, canonical, family, effort, role, suite_id,
                    suite_revision, evidence_date, routes):
    return {
        "model": {"key": key, "canonical_id": canonical, "family": family},
        "effort": effort,
        "role_type": role,
        "area": "batch",
        "suite": {"id": suite_id, "revision": suite_revision},
        "evidence_date": evidence_date,
        "routes": sorted(routes),
        "counted": True,
        "not_counted_reason": None,
        "runs": [],
        "n": 0,
        "worst": None,
        "median": None,
        "tokens": None,
    }


def finish_batch_runs(row, runs, defect, mixed):
    row["runs"] = runs
    set_batch_state(row, defect, mixed)
    return row


def batch_runs(run_ids, totals, state_of, arm_tokens):
    """The run list of one batch entry; a non-finite score publishes null."""
    runs = []
    for index, run_id in enumerate(run_ids):
        score = totals[index] if index < len(totals) else None
        run = {
            "run_id": run_id,
            "arm": run_arm(run_id),
            "date": None,
            "score": finite_or_none(score),
            "state": state_of,
            "tokens": arm_tokens,
        }
        if is_number(score) and not finite_number(score):
            run["_nonfinite"] = True
        runs.append(run)
    return runs


def run_wins(candidate, current):
    """Choose an occurrence before applying its withdrawal state."""
    candidate_regraded = candidate.get("_regraded") is True
    current_regraded = current.get("_regraded") is True
    if candidate_regraded != current_regraded:
        return candidate_regraded
    return candidate_regraded


def dedupe_entry_runs(runs):
    """Keep one occurrence per id using the FR-23 score winner rule."""
    chosen = {}
    order = []
    for run in runs:
        run_id = run.get("run_id")
        if run_id not in chosen:
            chosen[run_id] = run
            order.append(run_id)
        elif run_wins(run, chosen[run_id]):
            chosen[run_id] = run
    return [chosen[run_id] for run_id in order]


def number_defect(source, field, label, required=True):
    """The defect of one numeric field: non-finite, else missing."""
    value = source.get(field) if isinstance(source, dict) else None
    if is_number(value) and not finite_number(value):
        return "non-finite %s" % label
    if required and not is_number(value):
        return "missing %s" % label
    return None


def benchmark_defect(entry):
    """The first defect of a benchmark model in the FR-17 field order (FR-21).

    Each field checks its missing or invalid state first and its
    non-finite state next, so the earliest field names the reason.
    """
    score = entry.get("score")
    usage = entry.get("usage")
    repeats = entry.get("repeats")
    sources = entry.get("sources")
    if not isinstance(entry.get("id"), str) or entry.get("id") == "":
        return "missing id"
    if not isinstance(score, dict):
        return "missing score.total"
    defect = number_defect(score, "total", "score.total")
    if defect is not None:
        return defect
    defect = usage_defect(usage)
    if defect is not None:
        return defect
    if entry.get("ranked") is not True:
        return "ranked is not true"
    if not isinstance(entry.get("trust"), dict) or entry["trust"].get("rankable") is not True:
        return "trust.rankable is not true"
    if not isinstance(repeats, dict):
        return "repeats.n below 1"
    count = repeats.get("n")
    if is_number(count) and not finite_number(count):
        return "non-finite repeats.n"
    if not isinstance(count, int) or isinstance(count, bool) or count < 1:
        return "repeats.n below 1"
    if not isinstance(repeats.get("runs"), list):
        return "missing repeats.runs"
    if isinstance(repeats.get("totals"), list) and any(
            is_number(value) and not finite_number(value) for value in repeats["totals"]):
        return "non-finite score"
    for field in ("median", "worst"):
        value = repeats.get(field)
        if is_number(value) and not finite_number(value):
            return "non-finite repeats.%s" % field
        if not is_number(value):
            return "missing repeats.%s" % field
    if type(entry.get("fixture_revision")) is not int:
        return "missing fixture_revision"
    if isinstance(sources, dict) and not isinstance(sources.get("regrade"), str):
        return "missing sources.regrade"
    return None


def benchmark_rows(models, catalog, prev_rows_list, current_rev, runs_dir, protected=None):
    rows = []
    for entry in models:
        if not isinstance(entry, dict):
            continue
        if protected and protected.intersection(keep.run_ids(entry)):
            continue
        route = entry.get("provider_model")
        key = str(entry.get("id", "unknown")).lower()
        effort = "unrecorded"
        routes = []
        if isinstance(route, str) and route != "":
            key, effort = derive_route(route)
            routes = [route]
            plan = entry.get("plan")
            if isinstance(plan, str) and plan != "" and not route.startswith("opencode-go/"):
                key = (plan + "/" + key).lower()
        canonical, family = catalog_identity(catalog, route) if routes else (None, None)
        usage = entry.get("usage")
        row_tokens = tokens_of(usage) if "usage" in entry else None
        if isinstance(usage, dict):
            for field in ("input", "output", "cacheRead", "cacheWrite"):
                if field in usage and is_number(usage.get(field)) and not finite_number(usage.get(field)):
                    if row_tokens is not None:
                        token_field = {"cacheRead": "cache_read", "cacheWrite": "cache_write"}.get(field, field)
                        row_tokens[token_field] = None
        if "usage" in entry and not isinstance(usage, dict):
            row_tokens = None
        row = make_batch_row(key, canonical, family, effort, "build",
                             "build", current_rev, None, routes)
        row["tokens"] = row_tokens
        defect = benchmark_defect(entry)
        repeats = entry.get("repeats") if isinstance(entry.get("repeats"), dict) else {}
        sources = entry.get("sources") if isinstance(entry.get("sources"), dict) else {}
        regraded = bool(sources) and sources.get("regrade") != sources.get("agent")
        run_ids = repeats.get("runs") if isinstance(repeats.get("runs"), list) else []
        totals = repeats.get("totals") if isinstance(repeats.get("totals"), list) else []
        old_revision = (type(entry.get("fixture_revision")) is int
                        and entry["fixture_revision"] < current_rev)
        if regraded:
            state = "regraded"
        else:
            state = "counted"
        runs = batch_runs(run_ids, totals, state, row_tokens)
        for run in runs:
            run["_regraded"] = regraded
            run["_old_revision"] = old_revision
        runs = dedupe_entry_runs(runs)
        match = withdrawn_match(row)
        sticky = withdrawn_run_ids(prev_rows_list, match)
        for run in runs:
            if run.get("run_id") in sticky:
                run["_sticky"] = True
        mixed = apply_run_records(row, runs, runs_dir)
        finish_batch_runs(row, runs, defect, mixed)
        rows.append(row)
    return rows


def tracks_defect(entry):
    """The first defect of a tracks model in the FR-17 field order (FR-21)."""
    repeats = entry.get("repeats")
    if not isinstance(entry.get("slug"), str) or entry.get("slug") == "":
        return "missing slug"
    defect = number_defect(entry, "total", "total")
    if defect is not None:
        return defect
    if not isinstance(repeats, dict):
        return "repeats.n below 1"
    count = repeats.get("n")
    if is_number(count) and not finite_number(count):
        return "non-finite repeats.n"
    if not isinstance(count, int) or isinstance(count, bool) or count < 1:
        return "repeats.n below 1"
    if not isinstance(repeats.get("runs"), list):
        return "missing repeats.runs"
    if isinstance(repeats.get("totals"), list) and any(
            is_number(value) and not finite_number(value) for value in repeats["totals"]):
        return "non-finite score"
    for field in ("median", "worst"):
        value = repeats.get(field)
        if is_number(value) and not finite_number(value):
            return "non-finite repeats.%s" % field
        if not is_number(value):
            return "missing repeats.%s" % field
    if type(entry.get("fixture_revision")) is not int:
        return "missing fixture_revision"
    return None


def tracks_rows(tracks_doc, catalog, prev_rows_list, current_rev, runs_dir, protected=None):
    rows = []
    tracks = tracks_doc.get("tracks")
    if not isinstance(tracks, dict):
        raise Fail("tracks: renamed envelope: need the tracks object")
    for suite_id in ("bugfix", "tests", "change", "docs-and-ops"):
        role = TRACK_SUITES[suite_id]
        if suite_id not in tracks:
            continue
        suite_doc = tracks.get(suite_id)
        if not isinstance(suite_doc, dict):
            raise Fail("tracks: wrong shape in suite %s" % suite_id)
        if "models" not in suite_doc:
            raise Fail("tracks: renamed envelope: suite %s needs the models list"
                       % suite_id)
        models = suite_doc.get("models")
        if not isinstance(models, list):
            raise Fail("tracks: wrong shape in suite %s" % suite_id)
        for entry in models:
            if not isinstance(entry, dict):
                continue
            if protected and protected.intersection(keep.run_ids(entry)):
                continue
            route = entry.get("model")
            if not isinstance(route, str) or route == "":
                slug = entry.get("slug")
                key = str(slug).lower() if isinstance(slug, str) and slug else "unknown"
                effort = "unrecorded"
                routes = []
            else:
                key, effort = derive_route(route)
                routes = [route]
                plan = entry.get("plan")
                if isinstance(plan, str) and plan != "" and not route.startswith("opencode-go/"):
                    key = (plan + "/" + key).lower()
            canonical, family = catalog_identity(catalog, route) if routes else (None, None)
            row = make_batch_row(key, canonical, family, effort, role,
                                 suite_id, current_rev, None, routes)
            row["tokens"] = None
            repeats = entry.get("repeats") if isinstance(entry.get("repeats"), dict) else {}
            defect = tracks_defect(entry)
            run_ids = repeats.get("runs") if isinstance(repeats.get("runs"), list) else []
            totals = repeats.get("totals") if isinstance(repeats.get("totals"), list) else []
            old_revision = (type(entry.get("fixture_revision")) is int
                            and entry["fixture_revision"] < current_rev)
            state = "counted"
            runs = batch_runs(run_ids, totals, state, None)
            for run in runs:
                run["_regraded"] = False
                run["_old_revision"] = old_revision
            runs = dedupe_entry_runs(runs)
            match = withdrawn_match(row)
            sticky = withdrawn_run_ids(prev_rows_list, match)
            for run in runs:
                if run.get("run_id") in sticky:
                    run["_sticky"] = True
            mixed = apply_run_records(row, runs, runs_dir)
            finish_batch_runs(row, runs, defect, mixed)
            rows.append(row)
    return rows


def review_rows(review_doc, catalog, prev_rows_list):
    rows = []
    routes = review_doc.get("routes")
    if not isinstance(routes, list):
        raise Fail("review: renamed envelope: need the routes list")
    for entry in routes:
        if not isinstance(entry, dict):
            continue
        route = entry.get("route")
        if not isinstance(route, str) or route == "":
            continue
        key, effort = derive_route(route)
        canonical, family = catalog_identity(catalog, route)
        passes = entry.get("passes")
        if not isinstance(passes, list):
            passes = []
        complete = [item for item in passes
                    if isinstance(item, dict)
                    and item.get("state") in ("complete", "provisional")]
        row = make_batch_row(key, canonical, family, effort, "review",
                             "review", None, None, [route])
        row["tokens"] = None
        runs = []
        for item in complete:
            run = {
                "run_id": "%s#pass%s" % (route, item.get("pass")),
                "date": item.get("date") if isinstance(item.get("date"), str) else None,
                "score": finite_or_none(item.get("score")),
                "state": "counted",
                "tokens": None,
                "blocker_recall": finite_or_none(item.get("blocker_recall")),
                "false_claims": finite_or_none(item.get("false_claims")),
                "pass_state": item.get("state"),
                "_regraded": False,
            }
            if is_number(item.get("score")) and not finite_number(item.get("score")):
                run["_nonfinite"] = True
            runs.append(run)
        runs = dedupe_entry_runs(runs)
        match = withdrawn_match(row)
        sticky = withdrawn_run_ids(prev_rows_list, match)
        for run in runs:
            if run.get("run_id") in sticky:
                run["_sticky"] = True
        missing_field = None
        for run in runs:
            if run.get("_sticky"):
                continue
            item = next((candidate for candidate in complete
                         if "%s#pass%s" % (route, candidate.get("pass"))
                         == run.get("run_id")), {})
            for field in ("blocker_recall", "false_claims", "score"):
                value = item.get(field)
                if is_number(value) and not finite_number(value):
                    missing_field = "pass %s non-finite %s" % (item.get("pass"), field)
                elif not is_number(value):
                    missing_field = "pass %s missing %s" % (item.get("pass"), field)
                if missing_field is not None:
                    break
            if missing_field is not None:
                break
        row["runs"] = runs
        row["_review_route_state"] = entry.get("state")
        row["_review_has_passes"] = bool(passes)
        row["_review_missing_field"] = missing_field
        rows.append(row)
    return rows


def round_int(value):
    try:
        return int(round(value))
    except (TypeError, ValueError, OverflowError):
        return None


def real_value(entry, field):
    """A real-work source value; a dotted field reads one object level."""
    if "." in field:
        head, tail = field.split(".", 1)
        inner = entry.get(head)
        return inner.get(tail) if isinstance(inner, dict) else None
    return entry.get(field)


def route_role_type(roles):
    """The FR-1 role type of a source role list, or None."""
    if roles & {"green", "coder"}:
        return "build"
    if "red" in roles:
        return "tests"
    if roles & {"record", "small"}:
        return "record"
    if roles & {"acceptance", "phase-acceptance", "final-acceptance"}:
        return "acceptance"
    return None


def route_row_identity(entry, catalog, prev_rows_list, family_routes):
    """The model block, effort, routes and role of one route-table row.

    A row is one route at one effort and one role type (FR-1). Returns None
    for a row without a route or without a role type."""
    route = entry.get("route")
    if not isinstance(route, str) or route == "":
        return None
    if route.strip() == "x/y":
        return None
    key, _route_effort = derive_route(route)
    canonical, family = catalog_identity(catalog, route)
    roles = entry.get("roles")
    if not isinstance(roles, list):
        roles = []
    role = entry.get("role_type")
    if role not in ("build", "tests", "record", "acceptance"):
        role = route_role_type(set(item for item in roles if isinstance(item, str)))
        if role is None:
            return None
    routes = [route]
    effort, effort_reason = real_work_effort(routes)
    if canonical is None:
        stored_canonical, stored_family = stored_identity(
            prev_rows_list, (key, effort, role, "real_work", None), routes)
        canonical = stored_canonical
        family = stored_family
    if family is None:
        for item in routes:
            if item in family_routes:
                family = family_routes[item]
                break
    return {
        "key": key,
        "canonical": canonical,
        "family": family,
        "effort": effort,
        "effort_reason": effort_reason,
        "role": role,
        "routes": routes,
    }


def route_producer_row(entry, identity, window, evidence_date):
    """One evidence row of the producer_routes table (FR-4).

    The value of known comes from the source field. It never comes from
    pass + fail. The counted rules of a build row stay."""
    normalized = dict(entry)
    if normalized.get("escapes") is None:
        normalized["escapes"] = entry.get("escaped_findings")
    tasks, task_defect = integer_value(normalized, "tasks")
    known, known_defect = integer_value(normalized, "known")
    accepted, accepted_defect = integer_value(normalized, "accepted")
    pass_count, pass_defect = integer_value(normalized, "pass")
    fail_count, fail_defect = integer_value(normalized, "fail")
    error_count, error_defect = integer_value(normalized, "error")
    escapes_count, escapes_defect = integer_value(normalized, "escapes")
    gate_runs, runs_defect = integer_value(normalized, "runs")
    rate, rate_defect = rate_value(entry, "first_round.value")
    mean_rework_value = entry.get("mean_rework")
    if finite_number(mean_rework_value):
        mean_rework, rework_defect = mean_rework_value, None
    elif is_number(mean_rework_value):
        mean_rework, rework_defect = None, "non-finite mean_rework"
    else:
        mean_rework, rework_defect = None, "missing mean_rework"
    defects = (known_defect, task_defect, accepted_defect, pass_defect,
               fail_defect, error_defect, escapes_defect, runs_defect,
               rate_defect if rate_defect != "null rate" else None,
               rework_defect)
    defect = next((item for item in defects if item is not None), None)
    first_round_accepted = (round_int(rate * accepted)
                            if rate is not None and accepted is not None
                            else None)
    rework_rounds = (round_int(mean_rework * tasks)
                     if mean_rework is not None and tasks is not None
                     else None)
    role = identity["role"]
    counted = tasks is not None and tasks >= MIN_COUNT
    if task_defect != "non-finite tasks" and (tasks is None or tasks < MIN_COUNT):
        counted = False
        reason = "tasks %d below MIN_COUNT %d" % (
            0 if tasks is None else tasks, MIN_COUNT)
    elif defect is not None:
        counted = False
        reason = defect
    else:
        reason = None
    if counted and not (accepted <= known <= tasks):
        counted = False
        reason = "accepted, known and tasks out of order"
    if identity["effort_reason"] is not None:
        counted = False
        reason = identity["effort_reason"]
    return {
        "model": {"key": identity["key"], "canonical_id": identity["canonical"],
                  "family": identity["family"]},
        "effort": identity["effort"],
        "role_type": role,
        "area": "real_work",
        "suite": None,
        "evidence_date": evidence_date,
        "routes": list(identity["routes"]),
        "counted": counted,
        "not_counted_reason": reason,
        "window": dict(window),
        "tasks": tasks,
        "known": known,
        "accepted": accepted,
        "first_round_accepted": first_round_accepted,
        "rework_rounds": rework_rounds,
        "gate_runs": gate_runs,
        "escapes": escapes_count,
        "provider_errors": error_count,
        "tokens": None,
        "tokens_note": TOKENS_NOTE,
    }


def route_checker_row(entry, identity, window, evidence_date):
    """One evidence row of the checker_routes table (FR-4).

    The gate counts and the gate rate give the counted flag. A gate row
    publishes no task count and no known count."""
    normalized = dict(entry)
    if normalized.get("escapes") is None:
        normalized["escapes"] = entry.get("escaped_findings")
    gate_runs, runs_defect = integer_value(normalized, "runs")
    pass_count, pass_defect = integer_value(entry, "pass")
    fail_count, fail_defect = integer_value(entry, "fail")
    error_count, error_defect = integer_value(entry, "error")
    escapes_count, escapes_defect = integer_value(normalized, "escapes")
    rate, rate_defect = rate_value(entry, "pass_rate.value")
    if rate_defect is not None and real_value(entry, "pass_rate.value") is None:
        rate, rate_defect = rate_value(entry, "first_round.value")
    defects = (runs_defect, pass_defect, fail_defect, error_defect,
               escapes_defect, rate_defect)
    defect = next((item for item in defects if item is not None), None)
    counted = gate_runs is not None and gate_runs >= MIN_COUNT and rate is not None
    if gate_runs is None or gate_runs < MIN_COUNT:
        counted = False
        reason = "runs %d below MIN_COUNT %d" % (
            0 if gate_runs is None else gate_runs, MIN_COUNT)
    elif defect is not None:
        counted = False
        reason = defect
    elif counted:
        reason = None
    else:
        counted = False
        reason = "null rate"
    if identity["effort_reason"] is not None:
        counted = False
        reason = identity["effort_reason"]
    return {
        "model": {"key": identity["key"], "canonical_id": identity["canonical"],
                  "family": identity["family"]},
        "effort": identity["effort"],
        "role_type": identity["role"],
        "area": "real_work",
        "suite": None,
        "evidence_date": evidence_date,
        "routes": list(identity["routes"]),
        "counted": counted,
        "not_counted_reason": reason,
        "window": dict(window),
        "tasks": None,
        "known": None,
        "accepted": None,
        "first_round_accepted": None,
        "rework_rounds": None,
        "gate_runs": gate_runs,
        "escapes": escapes_count,
        "provider_errors": error_count,
        "tokens": None,
        "tokens_note": TOKENS_NOTE,
    }


def integer_value(entry, field):
    value = real_value(entry, field)
    if type(value) is int and value >= 0 and finite_integer(value):
        return value, None
    if is_number(value) and not finite_number(value):
        return None, "non-finite %s" % field
    return None, "missing %s" % field


def rate_value(entry, field):
    value = real_value(entry, field)
    if finite_number(value):
        return value, None
    if is_number(value) and not finite_number(value):
        return None, "non-finite %s" % field
    return None, "null rate"


def real_work_rows(real_doc, catalog, prev_rows_list, family_routes):
    if "producer" not in real_doc:
        raise Fail("real-work: renamed envelope: need the producer list")
    if "checker" not in real_doc:
        raise Fail("real-work: renamed envelope: need the checker list")
    producer = real_doc.get("producer", [])
    checker = real_doc.get("checker", [])
    if not isinstance(producer, list):
        raise Fail("real-work: renamed envelope: need the producer list")
    if not isinstance(checker, list):
        raise Fail("real-work: renamed envelope: need the checker list")
    source = real_doc.get("source", {})
    if not isinstance(source, dict):
        source = {}
    window = {
        "from": source.get("read_date") if isinstance(source.get("read_date"), str) else None,
        "to": source.get("export_date") if isinstance(source.get("export_date"), str) else None,
    }
    evidence_date = window["to"]
    rows = []

    producer_routes = real_doc.get("producer_routes")
    if isinstance(producer_routes, list):
        checker_routes = real_doc.get("checker_routes")
        if not isinstance(checker_routes, list):
            raise Fail("real-work: renamed envelope: need the checker_routes list")
        for entry in producer_routes:
            if not isinstance(entry, dict):
                continue
            identity = route_row_identity(entry, catalog, prev_rows_list, family_routes)
            if identity is None:
                continue
            rows.append(route_producer_row(entry, identity, window, evidence_date))
        for entry in checker_routes:
            if not isinstance(entry, dict):
                continue
            identity = route_row_identity(entry, catalog, prev_rows_list, family_routes)
            if identity is None:
                continue
            rows.append(route_checker_row(entry, identity, window, evidence_date))
        return rows, window

    def identity_for(model_value):
        if not isinstance(model_value, str) or model_value == "":
            return None, "unrecorded", []
        key, _effort = derive_route(model_value)
        canonical, family = catalog_identity(catalog, model_value)
        return (key, canonical, family)

    for entry in producer:
        if not isinstance(entry, dict):
            continue
        model_value = entry.get("model")
        if not isinstance(model_value, str) or model_value == "":
            continue
        key, canonical, family = identity_for(model_value)
        roles = entry.get("roles")
        if not isinstance(roles, list):
            roles = []
        role_set = set(item for item in roles if isinstance(item, str))
        if role_set & {"green", "coder"}:
            role = "build"
        elif "red" in role_set:
            role = "tests"
        elif role_set & {"record", "small"}:
            role = "record"
        elif role_set & {"acceptance", "phase-acceptance", "final-acceptance"}:
            role = "acceptance"
        else:
            continue
        routes = entry.get("routes")
        if not isinstance(routes, list):
            routes = []
        routes = sorted(item for item in routes if isinstance(item, str))
        effort, effort_reason = real_work_effort(routes)
        escapes = entry.get("escapes")
        if escapes is None:
            escapes = entry.get("escaped_findings")
        normalized = dict(entry)
        normalized["escapes"] = escapes
        tasks, task_defect = integer_value(normalized, "tasks")
        accepted, accepted_defect = integer_value(normalized, "accepted")
        pass_count, pass_defect = integer_value(normalized, "pass")
        fail_count, fail_defect = integer_value(normalized, "fail")
        error_count, error_defect = integer_value(normalized, "error")
        escapes_count, escapes_defect = integer_value(normalized, "escapes")
        gate_runs, runs_defect = integer_value(normalized, "runs")
        rate, rate_defect = rate_value(entry, "first_round.value")
        mean_rework_value = entry.get("mean_rework")
        if finite_number(mean_rework_value):
            mean_rework, rework_defect = mean_rework_value, None
        elif is_number(mean_rework_value):
            mean_rework, rework_defect = None, "non-finite mean_rework"
        else:
            mean_rework, rework_defect = None, "missing mean_rework"
        defects = (task_defect, accepted_defect, pass_defect, fail_defect,
                   error_defect, escapes_defect, runs_defect, rate_defect,
                   rework_defect)
        defect = next((item for item in defects if item is not None), None)
        tasks_int = tasks if tasks is not None else 0
        accepted_int = accepted if accepted is not None else 0
        first_round_accepted = (round_int(rate * accepted)
                                if rate is not None and accepted is not None
                                else None)
        rework_rounds = (round_int(mean_rework * tasks)
                         if mean_rework is not None and tasks is not None
                         else None)
        if canonical is None:
            stored_canonical, stored_family = stored_identity(
                prev_rows_list, (key, "unrecorded", role, "real_work", None),
                routes)
            canonical = stored_canonical
            family = stored_family
        if family is None:
            for route in routes:
                if route in family_routes:
                    family = family_routes[route]
                    break
        known_count = (pass_count + fail_count
                       if pass_count is not None and fail_count is not None
                       else None)
        counted = tasks is not None and tasks >= MIN_COUNT and rate is not None
        if task_defect != "non-finite tasks" and (tasks is None or tasks < MIN_COUNT):
            counted = False
            reason = "tasks %d below MIN_COUNT %d" % (
                0 if tasks is None else tasks, MIN_COUNT)
        elif defect is not None:
            counted = False
            reason = defect
        elif counted:
            reason = None
        else:
            counted = False
            reason = "null rate"
        if (counted and role == "build"
                and not (accepted <= known_count <= tasks)):
            counted = False
            reason = "accepted, known and tasks out of order"
        if effort_reason is not None:
            counted = False
            reason = effort_reason
        rows.append({
            "model": {"key": key, "canonical_id": canonical, "family": family},
            "effort": effort,
            "role_type": role,
            "area": "real_work",
            "suite": None,
            "evidence_date": evidence_date,
            "routes": routes,
            "counted": counted,
            "not_counted_reason": reason,
            "window": dict(window),
            "tasks": tasks,
            "known": known_count,
            "accepted": accepted,
            "first_round_accepted": first_round_accepted,
            "rework_rounds": rework_rounds,
            "gate_runs": gate_runs,
            "escapes": escapes_count,
            "provider_errors": error_count,
            "tokens": None,
            "tokens_note": TOKENS_NOTE,
        })

    for entry in checker:
        if not isinstance(entry, dict):
            continue
        model_value = entry.get("model")
        if not isinstance(model_value, str) or model_value == "":
            continue
        key, canonical, family = identity_for(model_value)
        roles = entry.get("roles")
        if not isinstance(roles, list):
            roles = []
        role_set = set(item for item in roles if isinstance(item, str))
        if role_set & {"acceptance", "phase-acceptance", "final-acceptance"}:
            role = "acceptance"
        elif role_set & {"record", "small"}:
            role = "record"
        else:
            continue
        routes = entry.get("routes")
        if not isinstance(routes, list):
            routes = []
        routes = sorted(item for item in routes if isinstance(item, str))
        effort, effort_reason = real_work_effort(routes)
        escapes = entry.get("escapes")
        if escapes is None:
            escapes = entry.get("escaped_findings")
        normalized = dict(entry)
        normalized["escapes"] = escapes
        gate_runs, runs_defect = integer_value(normalized, "runs")
        pass_count, pass_defect = integer_value(entry, "pass")
        fail_count, fail_defect = integer_value(entry, "fail")
        error_count, error_defect = integer_value(entry, "error")
        escapes_count, escapes_defect = integer_value(normalized, "escapes")
        rate, rate_defect = rate_value(entry, "pass_rate.value")
        defects = (runs_defect, pass_defect, fail_defect, error_defect,
                   escapes_defect, rate_defect)
        defect = next((item for item in defects if item is not None), None)
        if canonical is None:
            stored_canonical, stored_family = stored_identity(
                prev_rows_list, (key, "unrecorded", role, "real_work", None),
                routes)
            canonical = stored_canonical
            family = stored_family
        if family is None:
            for route in routes:
                if route in family_routes:
                    family = family_routes[route]
                    break
        known_count = (pass_count + fail_count
                       if pass_count is not None and fail_count is not None
                       else None)
        counted = gate_runs is not None and gate_runs >= MIN_COUNT and rate is not None
        if runs_defect != "non-finite runs" and (gate_runs is None or gate_runs < MIN_COUNT):
            counted = False
            reason = "runs %d below MIN_COUNT %d" % (
                0 if gate_runs is None else gate_runs, MIN_COUNT)
        elif defect is not None:
            counted = False
            reason = defect
        elif counted:
            reason = None
        else:
            counted = False
            reason = "null rate"
        if effort_reason is not None:
            counted = False
            reason = effort_reason
        rows.append({
            "model": {"key": key, "canonical_id": canonical, "family": family},
            "effort": effort,
            "role_type": role,
            "area": "real_work",
            "suite": None,
            "evidence_date": evidence_date,
            "routes": routes,
            "counted": counted,
            "not_counted_reason": reason,
            "window": dict(window),
            "tasks": None,
            "known": known_count,
            "accepted": None,
            "first_round_accepted": None,
            "rework_rounds": None,
            "gate_runs": gate_runs,
            "escapes": escapes_count,
            "provider_errors": error_count,
            "tokens": None,
            "tokens_note": TOKENS_NOTE,
        })
    return rows, window


def apply_stored_identity(rows, catalog, prev_rows_list, family_routes):
    for row in rows:
        if row.get("area") != "batch":
            continue
        model = row.get("model")
        if not isinstance(model, dict):
            continue
        if model.get("canonical_id") is None:
            match = row_identity_tuple(row)
            canonical, family = stored_identity(
                prev_rows_list, match, row.get("routes", []))
            model["canonical_id"] = canonical
            if family is not None:
                model["family"] = family
        if model.get("family") is None:
            for route in row.get("routes", []):
                if route in family_routes:
                    model["family"] = family_routes[route]
                    break


def apply_left_catalog_effect(rows, catalog):
    """Mark counted rows for Go models absent from a usable catalog."""
    if not catalog:
        return
    for row in rows:
        if row.get("counted") is not True:
            continue
        if any(
            isinstance(route, str)
            and route_provider(route) == "opencode-go"
            and catalog_base(route) not in catalog
            and catalog_base(route).split("/", 1)[1] not in catalog
            for route in row.get("routes", [])
        ):
            row["counted"] = False
            row["not_counted_reason"] = "model left the public catalog"


def source_defect(row):
    """The source validation defect of a batch row, as a 1-tuple, or None.

    A row that is not counted for "all runs withdrawn" or "mixed run effort"
    holds no defect (FR-19, FR-21): both states come from the merged runs.
    """
    if row.get("counted") is True:
        return None
    reason = row.get("not_counted_reason")
    if reason in (ALL_WITHDRAWN, MIXED_EFFORT):
        return None
    return (reason,)


def merge_row_groups(rows):
    grouped = {}
    order = []
    merged_keys = set()
    defects = {}
    for row in rows:
        model = row.get("model", {})
        suite = row.get("suite") if isinstance(row.get("suite"), dict) else None
        suite_id = suite.get("id") if isinstance(suite, dict) else None
        merge_effort = row.get("effort")
        if row.get("area") == "batch" and suite_id in SUITE_IDS:
            merge_effort = None
        group_key = (
            model.get("key"),
            model.get("canonical_id"),
            merge_effort,
            row.get("role_type"),
            row.get("area"),
            suite_id,
            tuple(row.get("routes", [])),
            "outcome" if "decided" in row else "legacy",
        )
        if group_key not in grouped:
            grouped[group_key] = row
            order.append(group_key)
            defects[group_key] = source_defect(row)
            if row.get("area") == "batch" and suite_id in SUITE_IDS:
                merged_keys.add(group_key)
        else:
            target = grouped[group_key]
            if group_key[4] == "batch" and group_key[5] in SUITE_IDS:
                merged_keys.add(group_key)
                if group_key[5] == "review":
                    target["_review_has_passes"] = (
                        target.get("_review_has_passes", False)
                        or row.get("_review_has_passes", False))
                    if (target.get("_review_missing_field") is None
                            and row.get("_review_missing_field") is not None):
                        target["_review_missing_field"] = row["_review_missing_field"]
            target.setdefault("_giving_efforts", []).extend(
                row.get("_giving_efforts", []))
            if defects[group_key] is None:
                defects[group_key] = source_defect(row)
            existing_ids = {run.get("run_id"): index
                            for index, run in enumerate(target.get("runs", []))
                            if isinstance(run, dict)}
            for run in row.get("runs", []):
                if not isinstance(run, dict):
                    continue
                run_id = run.get("run_id")
                if run_id not in existing_ids:
                    existing_ids[run_id] = len(target.setdefault("runs", []))
                    target["runs"].append(run)
                    continue
                index = existing_ids[run_id]
                old = target["runs"][index]
                if run_wins(run, old):
                    target["runs"][index] = run
    for group_key in merged_keys:
        target = grouped[group_key]
        if not (group_key[4] == "batch" and group_key[5] in SUITE_IDS):
            continue
        giving = set(target.pop("_giving_efforts", []))
        if group_key[5] != "review":
            target["effort"], mixed = resolve_effort(
                giving, target.get("routes", []))
        else:
            mixed = False
        for run in target.get("runs", []):
            if not isinstance(run, dict):
                continue
            if (run.pop("_old_revision", False)
                    or run.pop("_sticky", False)):
                run["state"] = "withdrawn"
            run.pop("_regraded", None)
        recompute_live(target)
        if group_key[5] != "review":
            set_batch_state(
                target, defects[group_key][0] if defects[group_key] else None,
                mixed)
    for row in grouped.values():
        row.pop("_giving_efforts", None)
        for run in row.get("runs", []):
            if isinstance(run, dict):
                run.pop("_nonfinite", None)
                run.pop("_regraded", None)
                run.pop("_old_revision", None)
                run.pop("_sticky", None)
    result = [grouped[key] for key in order]
    outcomes = {
        (row.get("model", {}).get("key"),
         row.get("model", {}).get("canonical_id"),
         row.get("effort"), row.get("role_type"), row.get("area"))
        for row in result if "decided" in row
    }
    for row in result:
        if "decided" in row or row.get("area") != "real_work":
            continue
        model = row.get("model", {})
        identity = (model.get("key"), model.get("canonical_id"),
                    row.get("effort"), row.get("role_type"), row.get("area"))
        if identity in outcomes:
            row["counted"] = False
            row["not_counted_reason"] = "duplicate identity: outcome row published"
    return result


def guard_counted_aggregates(rows):
    """A counted row never carries a null n, worst or median (FR-19)."""
    for row in rows:
        if row.get("counted") is not True:
            continue
        if any(field in row and row[field] is None
               for field in ("n", "worst", "median")):
            row["counted"] = False
            row["not_counted_reason"] = "missing score"


def coverage_rows(rows, routed, catalog):
    seen = set()
    for row in rows:
        model = row.get("model", {})
        seen.add((model.get("key"), model.get("canonical_id"),
                  row.get("role_type")))
    identities = []
    for route in routed:
        key, _effort = derive_route(route)
        canonical, family = catalog_identity(catalog, route)
        identity = (key, canonical)
        if not any(item[0] == identity for item in identities):
            identities.append((identity, route, family))
    added = []
    for (key, canonical), route, family in identities:
        for role in ROLE_TYPES:
            if (key, canonical, role) in seen:
                continue
            added.append({
                "model": {"key": key, "canonical_id": canonical, "family": family},
                "effort": "unrecorded",
                "role_type": role,
                "area": "batch",
                "suite": None,
                "evidence_date": None,
                "routes": [],
                "counted": False,
                "not_counted_reason": "no evidence",
                "runs": [],
                "n": 0,
                "worst": None,
                "median": None,
                "tokens": None,
            })
            seen.add((key, canonical, role))
    return added


def force_no_evidence(rows):
    for row in rows:
        row["counted"] = False
        row["not_counted_reason"] = "no evidence"


PREVIOUS_COUNT_FIELDS = (
    "tasks", "known", "accepted", "first_round_accepted", "rework_rounds",
    "gate_runs", "escapes", "provider_errors",
)
PREVIOUS_INT_FIELDS = (
    "decided", "runs_checked", "runs_unchecked", "pass", "fail",
)
PREVIOUS_NUMBER_FIELDS = ("worst", "median")
PREVIOUS_RUN_NUMBER_FIELDS = ("score", "blocker_recall", "false_claims")
PREVIOUS_RATING_NUMBER_FIELDS = ("rating", "low", "high")
PREVIOUS_COST_INT_FIELDS = (
    "runs", "runs_with_cost", "points_runs", "money_runs",
)
PREVIOUS_COST_NULLABLE_INT_FIELDS = (
    "tokens_in", "tokens_out", "tokens_cache_read",
)
PREVIOUS_COST_NULLABLE_NUMBER_FIELDS = (
    "points_total", "points_per_accepted", "money_total", "usd_per_accepted",
)


def numeric_value_defect(value, path):
    if isinstance(value, bool):
        return None
    if isinstance(value, float):
        if not math.isfinite(value):
            return "bad numeric %s" % path
        return None
    if isinstance(value, int):
        if not finite_integer(value):
            return "bad numeric %s" % path
        return None
    if isinstance(value, dict):
        for key, item in value.items():
            child = "%s.%s" % (path, key) if path else str(key)
            defect = numeric_value_defect(item, child)
            if defect is not None:
                return defect
        return None
    if isinstance(value, list):
        for index, item in enumerate(value):
            defect = numeric_value_defect(item, "%s[%d]" % (path, index))
            if defect is not None:
                return defect
    return None


def previous_int_defect(value, label, nullable=True):
    if value is None:
        return None if nullable else "bad numeric %s" % label
    if type(value) is not int or value < 0 or not finite_integer(value):
        return "bad numeric %s" % label
    return None


def previous_number_defect(value, label, nullable=True):
    if value is None:
        return None if nullable else "bad numeric %s" % label
    if not finite_number(value):
        return "bad numeric %s" % label
    return None


def previous_tokens_defect(tokens, label):
    if tokens is None:
        return None
    if not isinstance(tokens, dict):
        return "bad numeric %s" % label
    for key, value in tokens.items():
        defect = previous_int_defect(value, "%s.%s" % (label, key), nullable=True)
        if defect is not None:
            return defect
    return None


def previous_row_defect(row):
    if not isinstance(row, dict):
        return "wrong row shape"
    if "n" in row:
        defect = previous_int_defect(row.get("n"), "row.n", nullable=False)
        if defect is not None:
            return defect
    for field in PREVIOUS_NUMBER_FIELDS:
        if field in row:
            defect = previous_number_defect(row.get(field), "row.%s" % field)
            if defect is not None:
                return defect
    for field in PREVIOUS_COUNT_FIELDS:
        if field in row:
            defect = previous_int_defect(row.get(field), "row.%s" % field)
            if defect is not None:
                return defect
    for field in PREVIOUS_INT_FIELDS:
        if field in row:
            defect = previous_int_defect(row.get(field), "row.%s" % field,
                                         nullable=False)
            if defect is not None:
                return defect
    if "pass_rate" in row:
        defect = previous_number_defect(row.get("pass_rate"), "row.pass_rate",
                                        nullable=False)
        if defect is not None:
            return defect
    defect = previous_tokens_defect(row.get("tokens"), "row.tokens")
    if defect is not None:
        return defect
    runs = row.get("runs")
    if isinstance(runs, list):
        for run in runs:
            if not isinstance(run, dict):
                continue
            for field in PREVIOUS_RUN_NUMBER_FIELDS:
                if field in run:
                    defect = previous_number_defect(
                        run.get(field), "run.%s" % field)
                    if defect is not None:
                        return defect
            defect = previous_tokens_defect(run.get("tokens"), "run.tokens")
            if defect is not None:
                return defect
    suite = row.get("suite")
    if isinstance(suite, dict) and "revision" in suite:
        defect = previous_int_defect(suite.get("revision"),
                                     "row.suite.revision")
        if defect is not None:
            return defect
    return None


def previous_rating_defect(rating):
    if not isinstance(rating, dict):
        return "wrong rating shape"
    for field in PREVIOUS_RATING_NUMBER_FIELDS:
        if field not in rating:
            return "missing numeric rating.%s" % field
        defect = previous_number_defect(rating.get(field),
                                        "rating.%s" % field, nullable=False)
        if defect is not None:
            return defect
    if "duels" not in rating:
        return "missing numeric rating.duels"
    defect = previous_int_defect(rating.get("duels"), "rating.duels",
                                 nullable=False)
    if defect is not None:
        return defect
    cost = rating.get("cost")
    if not isinstance(cost, dict):
        return "wrong rating.cost shape"
    for field in ("accepted", "tokens_in", "tokens_out"):
        if field not in cost:
            return "missing numeric rating.cost.%s" % field
    defect = previous_int_defect(cost.get("accepted"), "rating.cost.accepted",
                                 nullable=False)
    if defect is not None:
        return defect
    for field in PREVIOUS_COST_NULLABLE_INT_FIELDS:
        if field in cost:
            defect = previous_int_defect(cost.get(field),
                                         "rating.cost.%s" % field)
            if defect is not None:
                return defect
    for field in PREVIOUS_COST_INT_FIELDS:
        if field in cost:
            defect = previous_int_defect(cost.get(field),
                                         "rating.cost.%s" % field,
                                         nullable=False)
            if defect is not None:
                return defect
    if "coverage" in cost:
        value = cost.get("coverage")
        if (not finite_number(value) or value < 0 or value > 1):
            return "bad numeric rating.cost.coverage"
    for field in PREVIOUS_COST_NULLABLE_NUMBER_FIELDS:
        if field in cost:
            value = cost.get(field)
            if value is not None and (not finite_number(value) or value < 0):
                return "bad numeric rating.cost.%s" % field
    return None


def previous_defect(doc):
    if not isinstance(doc, dict):
        return "wrong shape: need a JSON object"
    if doc.get("schema") != SCHEMA:
        return "bad schema"
    revision = doc.get("revision")
    if type(revision) is not int or revision < 1 or not finite_integer(revision):
        return "bad revision"
    defect = numeric_value_defect(doc, "")
    if defect is not None:
        return defect
    rows = doc.get("rows")
    if rows is not None:
        if not isinstance(rows, list):
            return "wrong rows shape"
        for row in rows:
            defect = previous_row_defect(row)
            if defect is not None:
                return defect
    ratings = doc.get("ratings")
    if ratings is not None:
        if not isinstance(ratings, list):
            return "wrong ratings shape"
        for rating in ratings:
            defect = previous_rating_defect(rating)
            if defect is not None:
                return defect
    suites = doc.get("suites")
    if isinstance(suites, list):
        for suite in suites:
            if isinstance(suite, dict) and "revision" in suite:
                defect = previous_int_defect(suite.get("revision"),
                                             "suite.revision")
                if defect is not None:
                    return defect
    return None


def read_previous_document(path, source, allow_placeholder=False):
    doc = load_json_file(path, source)
    if allow_placeholder and doc == {}:
        return None
    require_dict(doc, source)
    defect = previous_defect(doc)
    if defect is not None:
        raise Fail("%s: %s" % (source, defect))
    return doc


def load_previous(path):
    if path is None or not os.path.lexists(path):
        return None
    if os.path.islink(path):
        raise Fail("previous: not a regular file: %s" % path)
    return read_previous_document(path, "previous")


def load_working_previous(path):
    if not os.path.exists(path) or os.path.islink(path) or not os.path.isfile(path):
        return None
    return read_previous_document(path, "previous", allow_placeholder=True)


def request_date(value):
    if not isinstance(value, str):
        return None
    match = DATE_RE.match(value[:10])
    if not match:
        return None
    try:
        datetime(int(match.group(1)), int(match.group(2)), int(match.group(3)))
    except ValueError:
        return None
    return value[:10]


def load_requests(path, default_path=None):
    """Read the request file: a bare list or the envelope (FR-17).

    The explicit path (flag or env seam) wins. The default path is read
    only when it exists. The envelope holds `generated_at` and a
    `requests` list; `version` is optional. Any other shape fails.
    """
    if path is None:
        if default_path is None or not os.path.lexists(default_path):
            return []
        path = default_path
    if os.path.exists(path) and not os.path.isfile(path):
        raise Fail("requests: not a regular file: %s" % path)
    require_regular_file(path, "requests")
    doc = load_json_file(path, "requests")
    if isinstance(doc, dict):
        if not isinstance(doc.get("generated_at"), str):
            raise Fail("requests: wrong shape: envelope needs generated_at")
        doc = doc.get("requests")
        if not isinstance(doc, list):
            raise Fail("requests: wrong shape: envelope needs the requests list")
    if not isinstance(doc, list):
        raise Fail("requests: wrong shape: need a JSON list or an envelope")
    seen = set()
    for item in doc:
        if not isinstance(item, dict):
            raise Fail("requests: wrong shape: need request objects")
        for field in ("id", "model_key", "effort", "role_type", "requested_at"):
            if not isinstance(item.get(field), str) or item.get(field) == "":
                raise Fail("requests: wrong shape: field %s" % field)
        if item["id"] in seen:
            raise Fail("requests: duplicate id %s" % item["id"])
        seen.add(item["id"])
        if request_date(item["requested_at"]) is None:
            raise Fail("requests: bad requested_at for %s" % item["id"])
    return doc


def has_batch_path(model_key, routed, row_routes, catalog):
    if catalog is not None:
        for base, entry in catalog.items():
            if not isinstance(entry, dict):
                continue
            candidates = set()
            if isinstance(base, str):
                candidates.add(base)
            for field in ("canonical_id", "id"):
                value = entry.get(field)
                if isinstance(value, str):
                    candidates.add(value)
            if model_key in candidates and entry.get("go") is True:
                return True
    for route in list(routed) + list(row_routes):
        if not isinstance(route, str):
            continue
        key, _effort = derive_route(route)
        if key == model_key and route_provider(route) == "opencode-go":
            return True
    return False


def known_model(model_key, routed, row_keys, catalog):
    for route in routed:
        if not isinstance(route, str):
            continue
        key, _effort = derive_route(route)
        if key == model_key:
            return True
    return False


def answer_requests(requests, rows, routed, catalog, clock):
    answers = []
    row_keys = set()
    row_routes = []
    for row in rows:
        model = row.get("model", {})
        if isinstance(model.get("key"), str):
            row_keys.add(model["key"])
        for route in row.get("routes", []):
            row_routes.append(route)
    for item in requests:
        model_key = item["model_key"]
        effort = item["effort"]
        role = item["role_type"]
        requested_at = request_date(item["requested_at"])
        if role not in ROLE_TYPES:
            answers.append({"id": item["id"], "state": "skipped",
                            "date": None, "reason": "unknown role type"})
            continue
        if effort not in EFFORTS:
            answers.append({"id": item["id"], "state": "skipped",
                            "date": None, "reason": "unknown effort"})
            continue
        if not known_model(model_key, routed, row_keys, catalog):
            answers.append({"id": item["id"], "state": "skipped",
                            "date": None, "reason": "unknown model key"})
            continue
        best = None
        for row in rows:
            if row.get("counted") is not True:
                continue
            model = row.get("model", {})
            if model.get("key") != model_key:
                continue
            if row.get("effort") != effort or row.get("role_type") != role:
                continue
            date = row.get("evidence_date")
            if not isinstance(date, str) or request_date(date) is None:
                continue
            if date <= requested_at:
                continue
            if best is None or date > best:
                best = date
        if best is not None:
            answers.append({"id": item["id"], "state": "scored",
                            "date": best, "reason": "counted row with newer evidence_date"})
            continue
        if has_batch_path(model_key, routed, row_routes, catalog):
            answers.append({"id": item["id"], "state": "scheduled",
                            "date": next_day(clock_date(clock)),
                            "reason": "next routine run"})
        else:
            answers.append({"id": item["id"], "state": "skipped",
                            "date": None, "reason": "no batch path for this provider"})
    return answers


def read_run_check_map(db_path, required=False):
    """Map run_check run_id to (state, left_pick, ran_on).

    Returns None when the database file is missing (no filter, no key).
    A database that exists but cannot be read, or that lacks the table or
    a column, is a failed read. The `ran_on` column is optional: older
    databases without it read with `ran_on` None for every row.
    """
    if not os.path.exists(db_path):
        if required:
            raise Fail("run_check: missing database %s" % db_path)
        return None
    require_regular_file(db_path, "run_check")
    quoted = db_path.replace("%", "%25").replace("?", "%3F").replace("#", "%23")
    try:
        connection = sqlite3.connect("file:%s?mode=ro" % quoted, uri=True)
    except sqlite3.Error as exc:
        raise Fail("run_check: cannot open database: %s" % exc)
    try:
        try:
            cursor = connection.execute(
                "SELECT run_id, state, left_pick, ran_on FROM run_check")
            fetched = cursor.fetchall()
        except sqlite3.Error:
            try:
                cursor = connection.execute(
                    "SELECT run_id, state, left_pick FROM run_check")
                fetched = [(run_id, state, left_pick, None)
                           for run_id, state, left_pick in cursor.fetchall()]
            except sqlite3.Error as exc:
                raise Fail("run_check: cannot read table run_check: %s" % exc)
    finally:
        connection.close()
    table = {}
    for run_id, state, left_pick, ran_on in fetched:
        if type(run_id) is not int:
            continue
        table[run_id] = (state, left_pick, ran_on)
    return table


def strict_allowed_ids(run_check_map):
    """Run ids summed by the FR-4 filter: state checked and left_pick 0."""
    if run_check_map is None:
        return None
    return set(run_id for run_id, (state, left_pick, _ran_on)
               in run_check_map.items()
               if state == "checked" and left_pick == 0)


def clean_outcome_route(route):
    """First token of an outcome route, or None when the shape is excluded.

    Excluded: no "/", an empty provider part, an empty model part, and the
    literal route "x/y". The effort keeps trailing punctuation.
    """
    if not isinstance(route, str):
        return None
    stripped = route.strip()
    if stripped == "":
        return None
    token = stripped.split()[0]
    token = token.replace("[1m]", "")
    if token == "" or token == "x/y":
        return None
    if "/" not in token:
        return None
    provider, rest = token.split("/", 1)
    if provider == "":
        return None
    if rest.split("#", 1)[0] == "":
        return None
    return token


def outcome_identity(token):
    """(model key, effort) of a cleaned outcome route (FR-15).

    The provider prefix is stripped and the model part is lower-cased per
    FR-2. A route with no "#" gives effort "default". A key may hold a
    slash: nested provider routes keep the slash in the key.
    """
    if "#" in token:
        base, effort = token.split("#", 1)
        if effort == "":
            effort = "default"
    else:
        base, effort = token, "default"
    if "/" in base:
        rest = base.split("/", 1)[1]
    else:
        rest = base
    return rest.lower(), effort


def read_outcomes_db(db_path, required=False):
    """Outcome rows for the new-row builder (FR-15).

    Returns None when the database file is missing: no new rows. Only the
    columns id, started_at, role, route and result are read; no other
    column reaches the evidence file or stderr. The database opens
    read-only.
    """
    if db_path is None or not os.path.exists(db_path):
        if required:
            raise Fail("outcomes-db: missing database %s" % db_path)
        return None
    require_regular_file(db_path, "outcomes-db")
    quoted = db_path.replace("%", "%25").replace("?", "%3F").replace("#", "%23")
    try:
        connection = sqlite3.connect("file:%s?mode=ro" % quoted, uri=True)
    except sqlite3.Error as exc:
        raise Fail("outcomes-db: cannot open database: %s" % exc)
    try:
        try:
            cursor = connection.execute(
                "SELECT id, started_at, role, route, result FROM runs "
                "WHERE substr(coalesce(notes, ''), 1, 9) <> 'inferred:'")
            fetched = cursor.fetchall()
        except sqlite3.Error as exc:
            raise Fail("outcomes-db: cannot read table runs: %s" % exc)
    finally:
        connection.close()
    rows = []
    for run_id, started_at, role, route, result in fetched:
        rows.append({
            "id": run_id,
            "started_at": started_at,
            "role": role,
            "route": route,
            "result": result,
        })
    return rows


def utc_started_at(value):
    if not isinstance(value, str) or value == "":
        return None
    try:
        text = value[:-1] + "+00:00" if value.endswith("Z") else value
        instant = datetime.fromisoformat(text)
    except ValueError:
        return None
    if instant.tzinfo is None:
        instant = instant.replace(tzinfo=timezone.utc)
    instant = instant.astimezone(timezone.utc)
    return instant


def stored_identity_loose(prev_rows_list, key, role_type, routes):
    """Stored identity for a new row across efforts (FR-15).

    Matches previous real-work rows with the same key, role type and exact
    route list (FR-17) whose suite is null, whatever their effort. Returns
    (None, None) unless exactly one stored value is found.
    """
    canonicals = set()
    families = set()
    for row in prev_rows_list:
        if not isinstance(row, dict):
            continue
        if row.get("role_type") != role_type or row.get("area") != "real_work":
            continue
        if row.get("suite") is not None:
            continue
        if not same_routes(row, routes):
            continue
        model = row.get("model")
        if not isinstance(model, dict) or model.get("key") != key:
            continue
        if isinstance(model.get("canonical_id"), str):
            canonicals.add(model["canonical_id"])
        if isinstance(model.get("family"), str):
            families.add(model["family"])
    canonical = next(iter(canonicals)) if len(canonicals) == 1 else None
    family = next(iter(families)) if len(families) == 1 else None
    return canonical, family


def build_outcomes_rows(outcome_rows, run_check_map, catalog, prev_rows_list,
                         family_routes):
    """New real-work rows from decided outcome runs (FR-15).

    Returns (rows, tally). The tally counts decided runs by first exclusion
    reason: route_shape, left_pick, ran_on_differs, role_no_row. A run with
    no run_check row stays in the sums; a run is excluded only when the
    run_check row proves a left pick (left_pick 1, or a differing ran_on).
    Groups with fewer than 10 decided runs get no row.
    """
    tally = {"route_shape": 0, "left_pick": 0, "ran_on_differs": 0,
             "role_no_row": 0, "bad_started_at": 0}
    groups = {}
    order = []
    for item in outcome_rows:
        if not isinstance(item, dict):
            continue
        result = item.get("result")
        if result != "pass" and result != "fail":
            continue
        token = clean_outcome_route(item.get("route"))
        if token is None:
            tally["route_shape"] += 1
            continue
        run_id = item.get("id")
        mark = run_check_map.get(run_id) if isinstance(run_check_map, dict) else None
        if mark is not None:
            _state, left_pick, ran_on = mark
            if left_pick == 1:
                tally["left_pick"] += 1
                continue
            if (isinstance(ran_on, str) and ran_on != ""
                    and clean_outcome_route(ran_on) != token):
                tally["ran_on_differs"] += 1
                continue
        role_type = NEW_ROLE_MAP.get(item.get("role"))
        if role_type is None:
            tally["role_no_row"] += 1
            continue
        instant = utc_started_at(item.get("started_at"))
        if instant is None:
            tally["bad_started_at"] += 1
            continue
        key, effort = outcome_identity(token)
        date = instant.strftime("%Y-%m-%d")
        group_key = (key, effort, role_type)
        group = groups.get(group_key)
        if group is None:
            group = {"key": key, "effort": effort, "role_type": role_type,
                      "routes": set(), "roles": set(), "pass": 0, "fail": 0,
                      "dates": [], "checked": 0, "unchecked": 0}
            groups[group_key] = group
            order.append(group_key)
        group["routes"].add(token)
        if isinstance(item.get("role"), str):
            group["roles"].add(item["role"])
        if result == "pass":
            group["pass"] += 1
        else:
            group["fail"] += 1
        group["dates"].append((instant, date))
        if mark is not None and mark[0] == "checked" and mark[1] == 0:
            group["checked"] += 1
        else:
            group["unchecked"] += 1
    rows = []
    for group_key in order:
        group = groups[group_key]
        decided = group["pass"] + group["fail"]
        if decided < 10:
            continue
        routes = sorted(group["routes"])
        canonical = None
        family = None
        canonical_hits = []
        if catalog is not None:
            for route in routes:
                hit_canonical, hit_family = catalog_identity(catalog, route)
                canonical_hits.append(hit_canonical)
                if family is None and hit_family is not None:
                    family = hit_family
            # FR-2: a canonical id stands only when every route resolves
            # to that same id.
            if (canonical_hits and None not in canonical_hits
                    and len(set(canonical_hits)) == 1):
                canonical = canonical_hits[0]
        # FR-19: a stored id applies only when the current catalog
        # resolves none of the routes.
        if (canonical is None and family is None
                and all(hit is None for hit in canonical_hits)):
            stored_canonical, stored_family = stored_identity(
                prev_rows_list, (group["key"], group["effort"],
                                 group["role_type"], "real_work", None),
                routes)
            if stored_canonical is None and stored_family is None:
                stored_canonical, stored_family = stored_identity_loose(
                    prev_rows_list, group["key"], group["role_type"], routes)
            canonical = stored_canonical
            family = stored_family
        if family is None:
            for route in routes:
                if route in family_routes:
                    family = family_routes[route]
                    break
        evidence = max(group["dates"], key=lambda item: item[0])[1] if group["dates"] else None
        if group["dates"]:
            window = {
                "from": min(group["dates"], key=lambda item: item[0])[1],
                "to": max(group["dates"], key=lambda item: item[0])[1],
            }
        else:
            window = {"from": None, "to": None}
        if group["effort"] in OUTCOME_EFFORTS:
            counted = True
            reason = None
        else:
            counted = False
            reason = "variant outside effort set"
        rows.append({
            "model": {"key": group["key"], "canonical_id": canonical,
                      "family": family},
            "effort": group["effort"],
            "role_type": group["role_type"],
            "area": "real_work",
            "suite": None,
            "evidence_date": evidence,
            "routes": routes,
            "providers": sorted(set(route_provider(route) for route in routes)),
            "counted": counted,
            "not_counted_reason": reason,
            "window": window,
            "decided": decided,
            "runs_checked": group["checked"],
            "runs_unchecked": group["unchecked"],
            "pass": group["pass"],
            "fail": group["fail"],
            "pass_rate": round(group["pass"] / decided, 4),
            "roles": sorted(group["roles"]),
            "tokens": None,
            "tokens_note": OUTCOME_TOKENS_NOTE,
        })
    return rows, tally


def find_outcome_date(outcomes_dir):
    try:
        names = os.listdir(outcomes_dir)
    except OSError:
        raise Fail("outcomes: missing directory")
    dates = []
    for name in names:
        match = re.fullmatch(r"ra-outcomes-(\d{4}-\d{2}-\d{2})\.json", name)
        if match:
            dates.append(match.group(1))
    dates.sort()
    for date in reversed(dates):
        wanted = ["ra-outcomes-%s.json" % date,
                  "aa-reliability-%s.json" % date,
                  "allowed-routes-%s.json" % date]
        if all(os.path.isfile(os.path.join(outcomes_dir, name)) for name in wanted):
            return date
    raise Fail("outcomes: no complete dated input set")


def filtered_real_work(allowed_ids, outcomes_dir, script_harness):
    date = find_outcome_date(outcomes_dir)
    names = ["ra-outcomes-%s.json" % date,
             "aa-reliability-%s.json" % date,
             "allowed-routes-%s.json" % date]
    outcomes_path = os.path.join(outcomes_dir, names[0])
    outcome_rows = load_json_file(outcomes_path, "outcomes")
    if not isinstance(outcome_rows, list):
        raise Fail("outcomes: wrong shape: need a JSON list")
    kept = []
    no_id = 0
    for item in outcome_rows:
        run_id = item.get("run_id") if isinstance(item, dict) else None
        if type(run_id) is not int:
            no_id += 1
            continue
        if run_id in allowed_ids:
            kept.append(item)
    if no_id > 0:
        print("outcomes: excluded %d rows without an integer run_id" % no_id)
    work_dir = tempfile.mkdtemp(prefix="bench-evidence-outcomes-")
    try:
        for name in names[1:]:
            with open(os.path.join(outcomes_dir, name), "rb") as handle:
                blob = handle.read()
            with open(os.path.join(work_dir, name), "wb") as handle:
                handle.write(blob)
        with open(os.path.join(work_dir, names[0]), "w", encoding="utf-8") as handle:
            json.dump(kept, handle)
        lines = []
        for name in names:
            with open(os.path.join(work_dir, name), "rb") as handle:
                blob = handle.read()
            digest = hashlib.sha256(blob).hexdigest()
            lines.append("%s  %d  %s" % (digest, len(blob), name))
        manifest = os.path.join(work_dir, "MANIFEST-%s.txt" % date)
        with open(manifest, "w", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")
        tsx = os.path.join(script_harness, "node_modules", ".bin", "tsx")
        real_work_ts = os.path.join(script_harness, "model-guide", "real-work.ts")
        if not (os.path.isfile(tsx) and os.access(tsx, os.X_OK)):
            raise Fail("outcomes: tsx tool is missing")
        if not os.path.isfile(real_work_ts):
            raise Fail("outcomes: real-work.ts is missing")
        out_dir = tempfile.mkdtemp(prefix="bench-evidence-realwork-")
        try:
            result = subprocess.run(
                [tsx, real_work_ts, "--manifest", manifest, "--out", out_dir],
                cwd=script_harness,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                timeout=180,
            )
        except OSError as exc:
            raise Fail("outcomes: cannot run real-work.ts: %s" % exc)
        if result.returncode != 0:
            raise Fail("outcomes: real-work.ts refused the filtered input")
        doc = load_json_file(os.path.join(out_dir, "real-work.json"), "outcomes")
        final_doc = require_dict(doc, "outcomes")
        # This document is a derived aggregate of one row per run, not the
        # daily ingest document. Its rows hold no task-based known, so the
        # export keeps the legacy tables of this derived document (FR-4
        # legacy path). The daily ingest document keeps the route tables.
        final_doc.pop("producer_routes", None)
        final_doc.pop("checker_routes", None)
        try:
            os.remove(os.path.join(out_dir, "real-work.json"))
            os.rmdir(out_dir)
        except OSError:
            pass
        return final_doc
    finally:
        for path in (work_dir,):
            try:
                for name in os.listdir(path):
                    try:
                        os.remove(os.path.join(path, name))
                    except OSError:
                        pass
                os.rmdir(path)
            except OSError:
                pass


def build_document(args, script_harness, repo, home):
    out_path = pick(args.out, "BENCH_EVIDENCE_OUT", None)
    if out_path is None:
        raise Fail("out: need --out or BENCH_EVIDENCE_OUT")
    previous_path = pick(args.previous, "BENCH_EVIDENCE_PREV", None)
    clock = parse_clock(pick(args.clock, "BENCH_EVIDENCE_CLOCK", None))
    commit = pick(getattr(args, "bench_commit", None),
                  "BENCH_EVIDENCE_COMMIT", None)
    if commit is None:
        commit = head_commit(repo)
    if not valid_commit(commit):
        raise Fail("bench-commit: need 40 lowercase hex")

    benchmark_path = pick(args.benchmark, "BENCH_EVIDENCE_BENCHMARK",
                          os.path.join(repo, "docs", "assets", "data", "benchmark.json"))
    tracks_path = pick(args.tracks, "BENCH_EVIDENCE_TRACKS",
                       os.path.join(repo, "docs", "assets", "data", "tracks.json"))
    review_path = pick(args.review, "BENCH_EVIDENCE_REVIEW",
                       os.path.join(repo, "docs", "assets", "data", "review.json"))
    real_work_path = pick(args.real_work, "BENCH_EVIDENCE_REAL_WORK",
                          os.path.join(repo, "docs", "assets", "data", "real-work.json"))
    routes_path = pick(args.routes, "BENCH_EVIDENCE_ROUTES",
                       os.path.join(home, ".config", "ra-quota", "routes.json"))
    catalog_path = pick(args.catalog, "BENCH_EVIDENCE_CATALOG", None)
    requests_path = pick(args.requests, "BENCH_EVIDENCE_REQUESTS", None)
    run_check_path = pick(args.run_check, "BENCH_EVIDENCE_RUN_CHECK",
                          os.path.join(home, ".local", "state", "ra-quota",
                                       "cost", "cost-order.sqlite"))
    outcomes_dir = pick(args.outcomes_input, "BENCH_EVIDENCE_OUTCOMES",
                        os.path.join(home, ".local", "share", "lending-desk-bench",
                                     "model-guide", "input"))
    outcomes_db_path = pick(getattr(args, "outcomes_db", None),
                            "BENCH_EVIDENCE_OUTCOMES_DB",
                            os.path.join(home, ".local", "state", "ra-quota",
                                         "outcomes.sqlite"))
    runs_dir = pick(getattr(args, "runs_dir", None), "BENCH_EVIDENCE_RUNS",
                    os.path.join(repo, "runs"))
    input_paths = {
        rel for rel in (
            repo_relative_path(repo, path)
            for path in (benchmark_path, tracks_path, review_path,
                         real_work_path, routes_path, catalog_path,
                         requests_path, run_check_path, outcomes_db_path,
                         previous_path)
        ) if rel is not None
    }
    check_clean_tree(repo, args.job_output, input_paths)

    for source, path in (("benchmark", benchmark_path), ("tracks", tracks_path),
                         ("review", review_path), ("real-work", real_work_path),
                         ("routes", routes_path)):
        require_regular_file(path, source)
    runs_named = (getattr(args, "runs_dir", None) is not None
                  or os.environ.get("BENCH_EVIDENCE_RUNS") not in (None, ""))
    if os.path.exists(runs_dir) and not os.path.isdir(runs_dir):
        raise Fail("runs: not a directory: %s" % runs_dir)
    if not os.path.exists(runs_dir) and runs_named:
        raise Fail("runs: missing directory %s" % runs_dir)

    benchmark_doc = require_dict(load_json_file(benchmark_path, "benchmark"), "benchmark")
    if not isinstance(benchmark_doc.get("models"), list):
        raise Fail("benchmark: renamed envelope: need the models list")
    tracks_doc = require_dict(load_json_file(tracks_path, "tracks"), "tracks")
    review_doc = require_dict(load_json_file(review_path, "review"), "review")
    catalog = load_catalog(catalog_path)
    routes_doc = require_dict(load_json_file(routes_path, "routes"), "routes")
    if not isinstance(routes_doc.get("allowedRoutes"), list):
        raise Fail("routes: renamed envelope: need the allowedRoutes list")
    routed = routes_doc["allowedRoutes"]
    for route in routed:
        if not isinstance(route, str):
            raise Fail("routes: wrong shape: need route strings")
    requests = load_requests(requests_path,
                             os.path.join(home, *DEFAULT_REQUESTS))

    prev_doc = load_previous(previous_path)
    previous_failure = None
    if prev_doc is None:
        try:
            prev_doc = load_working_previous(out_path)
        except Fail as exc:
            previous_failure = exc
            prev_doc = None
    prev_rows_list = prev_doc.get("rows", []) if prev_doc else []
    if not isinstance(prev_rows_list, list):
        prev_rows_list = []

    current_rev = current_fixture_revision(script_harness, benchmark_doc, tracks_doc)

    family_routes = load_family_routes(repo)
    run_check_named = (args.run_check is not None
                       or os.environ.get("BENCH_EVIDENCE_RUN_CHECK") not in (None, ""))
    outcomes_db_named = (getattr(args, "outcomes_db", None) is not None
                         or os.environ.get("BENCH_EVIDENCE_OUTCOMES_DB") not in (None, ""))
    run_check_map = read_run_check_map(run_check_path, run_check_named)
    outcome_rows = read_outcomes_db(outcomes_db_path, outcomes_db_named)
    fresh_rows = []
    if outcome_rows is not None:
        real_doc = require_dict(load_json_file(real_work_path, "real-work"), "real-work")
        fresh_rows, tally = build_outcomes_rows(
            outcome_rows, run_check_map, catalog, prev_rows_list, family_routes)
        print("outcomes: excluded decided runs: route_shape=%d left_pick=%d "
              "ran_on_differs=%d role_no_row=%d bad_started_at=%d"
              % (tally["route_shape"], tally["left_pick"],
                 tally["ran_on_differs"], tally["role_no_row"],
                 tally["bad_started_at"]),
              file=sys.stderr)
        filter_active = run_check_map is not None
    else:
        allowed_ids = strict_allowed_ids(run_check_map)
        filter_active = allowed_ids is not None
        if filter_active:
            real_doc = filtered_real_work(allowed_ids, outcomes_dir, script_harness)
        else:
            real_doc = require_dict(load_json_file(real_work_path, "real-work"), "real-work")

    protected = set()
    if keep:
        for row in prev_rows_list:
            if row.get("area") == "batch" and keep.kept(row, Path(runs_dir)):
                protected.update(keep.run_ids(row))

    batch = []
    batch.extend(benchmark_rows(benchmark_doc.get("models", []), catalog,
                                prev_rows_list, current_rev, runs_dir, protected))
    batch.extend(tracks_rows(tracks_doc, catalog, prev_rows_list, current_rev,
                             runs_dir, protected))
    batch.extend(review_rows(review_doc, catalog, prev_rows_list))
    real_rows, _window = real_work_rows(real_doc, catalog, prev_rows_list, family_routes)

    if previous_failure is not None:
        raise previous_failure

    rows = merge_row_groups(batch + real_rows + fresh_rows)
    guard_counted_aggregates(rows)
    apply_stored_identity(rows, catalog, prev_rows_list, family_routes)
    apply_left_catalog_effect(rows, catalog)

    if len(routed) == 0:
        force_no_evidence(rows)
    if keep and prev_rows_list:
        rows = keep.merge_evidence(prev_rows_list, rows, runs_dir)
    if routed:
        rows.extend(coverage_rows(rows, routed, catalog))

    weights = {}
    benchmark_block = benchmark_doc.get("benchmark")
    if isinstance(benchmark_block, dict):
        scoring = benchmark_block.get("scoring")
        if isinstance(scoring, dict) and isinstance(scoring.get("weights"), dict):
            weights = scoring["weights"]
    build_payload = {
        "weights": weights,
        "models": sorted(
            (canonical_json(entry) for entry in benchmark_doc["models"]
             if isinstance(entry, dict)),
        ),
    }
    track_payloads = {}
    tracks_block = tracks_doc.get("tracks", {})
    for suite_id in ("bugfix", "tests", "change", "docs-and-ops"):
        suite_doc = tracks_block.get(suite_id) if isinstance(tracks_block, dict) else None
        suite_weights = {}
        suite_models = []
        if isinstance(suite_doc, dict):
            if isinstance(suite_doc.get("weights"), dict):
                suite_weights = suite_doc["weights"]
            for entry in suite_doc.get("models", []):
                if isinstance(entry, dict):
                    suite_models.append(canonical_json(entry))
        track_payloads[suite_id] = {"weights": suite_weights,
                                    "models": sorted(suite_models)}
    suites = [
        {"id": "build", "revision": current_rev, "hash": suite_hash(build_payload)},
        {"id": "bugfix", "revision": current_rev,
         "hash": suite_hash(track_payloads["bugfix"])},
        {"id": "tests", "revision": current_rev,
         "hash": suite_hash(track_payloads["tests"])},
        {"id": "change", "revision": current_rev,
         "hash": suite_hash(track_payloads["change"])},
        {"id": "review", "revision": None, "hash": suite_hash(review_doc)},
        {"id": "docs-and-ops", "revision": current_rev,
         "hash": suite_hash(track_payloads["docs-and-ops"])},
    ]

    answers = answer_requests(requests, rows, routed, catalog, clock)

    if prev_doc is not None:
        revision = prev_doc.get("revision", 0) + 1
    else:
        revision = 1
    ratings = []
    ratings_window = None
    has_ratings_window = False
    if prev_doc is not None:
        if isinstance(prev_doc.get("ratings"), list):
            ratings = prev_doc["ratings"]
        if "ratings_window" in prev_doc:
            ratings_window = prev_doc["ratings_window"]
            has_ratings_window = True
    doc = {
        "schema": SCHEMA,
        "revision": revision,
        "published_at": clock,
        "bench_commit": commit,
        "suites": suites,
        "rows": rows,
        "requests": answers,
        "ratings": ratings,
    }
    if has_ratings_window:
        doc["ratings_window"] = ratings_window
    if filter_active:
        doc["real_work_filter"] = FILTER_VALUE
    return doc, out_path, commit, prev_doc


def documents_equal_except_meta(new_doc, old_doc):
    def canonical(doc):
        reduced = {key: value for key, value in doc.items()
                   if key not in ("published_at", "bench_commit", "revision")}
        return canonical_json(reduced)
    try:
        return canonical(new_doc) == canonical(old_doc)
    except (TypeError, ValueError):
        return False


def main(argv=None):
    args = parse_args(sys.argv[1:] if argv is None else argv)
    script_harness = os.path.dirname(os.path.abspath(__file__))
    repo = find_repo()
    home = os.environ.get("HOME", "")
    try:
        doc, out_path, _commit, prev_doc = build_document(args, script_harness, repo, home)
    except Fail as exc:
        print(str(exc), file=sys.stderr)
        return 2
    except Exception as exc:  # noqa: BLE001 - fail closed, never a traceback
        print("internal error: %s" % exc, file=sys.stderr)
        return 1
    if prev_doc is not None and documents_equal_except_meta(doc, prev_doc):
        print("no content change: the evidence file is current")
        return 3
    parent = os.path.dirname(os.path.abspath(out_path))
    try:
        os.makedirs(parent, exist_ok=True)
    except OSError as exc:
        print("out: cannot make parent directory: %s" % exc, file=sys.stderr)
        return 2
    try:
        text = json.dumps(doc, indent=2, sort_keys=False, ensure_ascii=True,
                          allow_nan=False) + "\n"
    except (TypeError, ValueError) as exc:
        print("evidence: cannot serialize strict JSON: %s" % exc, file=sys.stderr)
        return 2
    tmp_path = None
    try:
        handle, tmp_path = tempfile.mkstemp(
            dir=parent, prefix=".evidence-", suffix=".tmp")
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            stream.write(text)
        os.replace(tmp_path, out_path)
        tmp_path = None
    except OSError as exc:
        print("out: cannot write file: %s" % exc, file=sys.stderr)
        return 2
    finally:
        if tmp_path is not None:
            try:
                os.remove(tmp_path)
            except OSError:
                pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
