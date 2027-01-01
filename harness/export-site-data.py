#!/usr/bin/env python3
"""
Export presentation data for the GitHub Pages site.

  python3 harness/export-site-data.py
  → docs/assets/data/benchmark.json
"""
from __future__ import annotations

import datetime
import hashlib
import importlib.util
import json
import re
import statistics
import time
from pathlib import Path

# Load the companion from this file's own directory by path. A bare import
# fails under `python3 -I` (isolated import callers) and in a partial workspace
# that copies only this script.
#
# A full harness must never publish an export without the companion. The legacy
# partial fixture of tests/meta/bench-incremental.test.ts copies only the
# exporter, criteria.ts and go-pricing.json. It never copies
# generate-model-pages.py, which weekly.sh:89 and cron-daily.sh run beside the
# exporter. That file is the full-harness marker. A partial fixture cannot trip
# it by accident, because its copy list is fixed. The isolated importlib caller
# loads the exporter from the real harness, where the companion is present, so
# it takes the normal path.
_HERE = Path(__file__).resolve().parent
_DOMAIN_TRUST_PATH = _HERE / "domain_trust.py"
_FULL_HARNESS_MARKER = _HERE / "generate-model-pages.py"
domain_trust = None
if _DOMAIN_TRUST_PATH.is_file():
    try:
        _spec = importlib.util.spec_from_file_location("domain_trust", _DOMAIN_TRUST_PATH)
        if _spec is None or _spec.loader is None:
            raise ImportError("no module spec for domain_trust.py")
        domain_trust = importlib.util.module_from_spec(_spec)
        _spec.loader.exec_module(domain_trust)
    except Exception as exc:
        raise SystemExit(f"harness/domain_trust.py failed to import: {exc}") from exc
elif _FULL_HARNESS_MARKER.is_file():
    raise SystemExit(
        "harness/domain_trust.py is required for a full export; "
        "refusing to write an export without the domain trust block"
    )

keep = None
if (_HERE / "keep_published.py").is_file():
    _spec = importlib.util.spec_from_file_location("keep_published", _HERE / "keep_published.py")
    keep = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(keep)
elif _FULL_HARNESS_MARKER.is_file():
    raise SystemExit("harness/keep_published.py is required for a full export")

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "assets" / "data" / "benchmark.json"
GATE = 0.9

# Executor kinds. The provenance record of a run decides its kind; the run ID
# never does (spec FR-8). The ranking holds the OpenCode series only. The
# legacy Pi series stays on disk and is published as history.
EXECUTOR_OPENCODE = "opencode"
EXECUTOR_PI = "pi"
EXECUTOR_UNKNOWN = "unknown"
RANKED_SERIES = EXECUTOR_OPENCODE

_EXECUTOR_CACHE: dict[str, dict | None] = {}


def slugify(model_id: str) -> str:
    return model_id.replace(".", "-")


def _read_executor(artifacts: Path) -> dict | None:
    try:
        provenance = json.loads((artifacts / "provenance.json").read_text(encoding="utf8"))
    except (OSError, json.JSONDecodeError):
        return None
    executor = provenance.get("executor")
    if not isinstance(executor, dict):
        return None
    kind = executor.get("kind")
    if kind == EXECUTOR_OPENCODE:
        record = executor.get("opencode") or {}
        return {"kind": EXECUTOR_OPENCODE, "name": EXECUTOR_OPENCODE, "version": record.get("version")}
    if kind == "not-invoked":
        return {"kind": "not-invoked", "name": "not-invoked", "version": None}
    if isinstance(executor.get("pi"), dict):
        record = executor["pi"]
        return {"kind": EXECUTOR_PI, "name": EXECUTOR_PI, "version": record.get("version")}
    if isinstance(kind, str) and kind:
        return {"kind": kind, "name": kind, "version": None}
    return None


def read_executor(artifacts: Path) -> dict | None:
    """The executor identity of one run, read from its provenance record."""
    key = str(artifacts)
    if key not in _EXECUTOR_CACHE:
        _EXECUTOR_CACHE[key] = _read_executor(artifacts)
    return _EXECUTOR_CACHE[key]


def run_executor(run: Path) -> dict | None:
    return read_executor(run / "artifacts")


def run_series(run: Path) -> str:
    """The score series of one run.

    The executor kind comes from the provenance record of the run. A run with
    no provenance record has no executor kind. Such a run is no legacy Pi run,
    so it stays in the ranked series and its executor reads as unknown.
    """
    executor = run_executor(run)
    return executor["kind"] if executor else EXECUTOR_UNKNOWN


def is_ranked(executor: dict | None) -> bool:
    """True when a row belongs to the ranked series."""
    return (executor or {}).get("kind") in (RANKED_SERIES, EXECUTOR_UNKNOWN)


def series_runs(runs: list[Path], kind: str) -> list[Path]:
    """The runs of one score series.

    The ranked series holds the OpenCode runs and the runs that carry no
    executor record. The legacy Pi series is history and never ranks.
    """
    if kind == RANKED_SERIES:
        return [run for run in runs if run_series(run) in (RANKED_SERIES, EXECUTOR_UNKNOWN)]
    return [run for run in runs if run_series(run) == kind]


def load_go_pricing() -> dict:
    return json.loads((ROOT / "harness/go-pricing.json").read_text(encoding="utf8"))


# The public Go catalog endpoint. A run snapshot carries this url.
GO_CATALOG_URL = "https://opencode.ai/inference/go/v1/models"

# The name of a snapshot file holds the UTC date of its fetched_at.
# The ASCII flag keeps the digits of the loader, which match only 0 to 9.
SNAPSHOT_FILE = re.compile(r"^go-catalog-(\d{4}-\d{2}-\d{2})\.json\Z", re.ASCII)

# A UTC timestamp with an optional fractional part.
UTC_TIMESTAMP = re.compile(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z\Z", re.ASCII)

# The keys of a run snapshot envelope.
SNAPSHOT_KEYS = {"fetched_at", "raw_body", "sha256", "url"}


def _reject_json_constant(name: str) -> None:
    """Raises on the nonstandard JSON constants. The loader rejects them."""
    raise ValueError(f"the JSON constant {name} is not standard")


def _utc_instant(value: str) -> tuple[datetime.datetime, str] | None:
    """The sort key of a UTC timestamp, or None when the text names no instant.

    The loader of harness/go-catalog.ts rejects the years 0000 to 0099, and
    this check rejects them too. The loader accepts the years 0100 to 0999,
    and this check accepts them too. The fraction is padded, so two timestamps
    of the same second compare by their fraction.
    """
    match = UTC_TIMESTAMP.match(value)
    if match is None:
        return None
    year, month, day, hour, minute, second = (int(part) for part in match.groups()[:6])
    fraction = match.group(7) or ""
    if year < 100:
        return None
    try:
        instant = datetime.datetime(year, month, day, hour, minute, second, tzinfo=datetime.timezone.utc)
    except ValueError:
        return None
    return (instant, fraction.ljust(12, "0"))


def _valid_catalog_body(raw_body: str) -> bool:
    """True when the raw body is a public catalog. The rules match the loader.

    The loader of harness/go-catalog.ts reads only the envelope shape and the
    model rows it prices, so an escaped lone surrogate in a field the loader
    never reads is valid. A raw_body that cannot be encoded as UTF-8 never
    reaches this check: the caller refuses it at the encode guard.
    """
    try:
        parsed = json.loads(raw_body, parse_constant=_reject_json_constant)
    except (ValueError, RecursionError):
        return False
    if not isinstance(parsed, dict):
        return False
    if parsed.get("object") != "list" or not isinstance(parsed.get("data"), list):
        return False
    seen: set[str] = set()
    for item in parsed["data"]:
        if isinstance(item, dict) and isinstance(item.get("id"), str):
            if item["id"] in seen:
                return False
            seen.add(item["id"])
    return True


def _run_snapshot_file(artifacts: Path) -> Path | None:
    """The one regular snapshot file of a run, or None when the run has none."""
    try:
        names = sorted(
            entry.name
            for entry in artifacts.iterdir()
            if entry.name.startswith("go-catalog-") and entry.name.endswith(".json")
        )
    except OSError:
        return None
    if len(names) != 1:
        return None
    path = artifacts / names[0]
    try:
        if path.is_symlink() or not path.is_file():
            return None
    except OSError:
        return None
    return path


def _valid_snapshot(path: Path) -> tuple[str, str, tuple[datetime.datetime, str]] | None:
    """The (url, fetched_at, sort key) of a valid run snapshot, or None."""
    try:
        envelope = json.loads(path.read_text(encoding="utf8"), parse_constant=_reject_json_constant)
    except (OSError, ValueError, RecursionError):
        return None
    if not isinstance(envelope, dict) or set(envelope) != SNAPSHOT_KEYS:
        return None
    url, fetched_at = envelope["url"], envelope["fetched_at"]
    raw_body, digest = envelope["raw_body"], envelope["sha256"]
    if not (
        isinstance(url, str)
        and isinstance(fetched_at, str)
        and isinstance(raw_body, str)
        and isinstance(digest, str)
    ):
        return None
    if url != GO_CATALOG_URL:
        return None
    instant = _utc_instant(fetched_at)
    if instant is None:
        return None
    name_date = SNAPSHOT_FILE.match(path.name)
    if name_date is None or name_date.group(1) != fetched_at[:10]:
        return None
    try:
        body_bytes = raw_body.encode("utf8")
    except (ValueError, RecursionError):
        return None
    if hashlib.sha256(body_bytes).hexdigest() != digest:
        return None
    if not _valid_catalog_body(raw_body):
        return None
    return (url, fetched_at, instant)


def newest_snapshot_source() -> tuple[str, str] | None:
    """The (url, fetched_at) of the valid run snapshot with the greatest fetched_at.

    Reads runs/*/artifacts/go-catalog-*.json. The rules match the loader of
    harness/go-catalog.ts. A run holds one regular snapshot file. The file
    carries the catalog url, a UTC timestamp, the sha256 of its raw body, and
    a raw body that is a public catalog. An invalid or ambiguous run gives no
    snapshot, so the caller keeps the frozen table's source and retrieved
    values.
    """
    best: tuple[str, str] | None = None
    best_key: tuple[datetime.datetime, str] | None = None
    try:
        runs = sorted(path for path in (ROOT / "runs").iterdir() if not path.is_symlink() and path.is_dir())
    except OSError:
        return None
    for run in runs:
        path = _run_snapshot_file(run / "artifacts")
        if path is None:
            continue
        snapshot = _valid_snapshot(path)
        if snapshot is None:
            continue
        url, fetched_at, key = snapshot
        if best_key is None or key > best_key:
            best = (url, fetched_at)
            best_key = key
    return best


def batch_models(pricing: dict) -> list[tuple[str, dict]]:
    rows = [
        (mid, spec)
        for mid, spec in pricing.get("models", {}).items()
        if spec.get("high_usage") and spec.get("batch")
    ]
    rows.sort(key=lambda item: item[1].get("requests_per_month", 0), reverse=True)
    return rows


def provenance_route(run: Path) -> str | None:
    try:
        provenance = json.loads((run / "artifacts" / "provenance.json").read_text(encoding="utf8"))
    except (OSError, json.JSONDecodeError):
        return None
    model = provenance.get("model") if isinstance(provenance, dict) else None
    return model if isinstance(model, str) and model != "" else None


def find_arm_runs(arm: str, slug: str, model_id: str | None = None,
                  route: str | None = None) -> list[Path]:
    runs_dir = ROOT / "runs"
    if not runs_dir.exists():
        return []
    # Run ids are "<arm>-<slug>-<iso-week>" (e.g. a-mimo-v2-5-2026w35). A bare
    # prefix match would also collect sibling slugs such as mimo-v2-5-pro or
    # deepseek-v4-flash-vision-exp, so require the week token boundary.
    # Batch runs end in -<week>-r<N> since bench_v2; older runs end in -<week>.
    # A run of another plan never fills an OpenCode Go row: its provenance
    # route names another provider. A row for one exact route holds only runs
    # whose provenance names that route.
    run_id = re.compile(rf"^{re.escape(arm)}-{re.escape(slug)}-\d{{4}}w\d{{2}}(-r\d+)?$")
    found = []
    for path in runs_dir.iterdir():
        if not run_id.match(path.name) or not (path / "artifacts" / "score.json").exists():
            continue
        if route is not None:
            run_route = provenance_route(path)
            if run_route is not None and run_route.split("#")[0] != route:
                continue
        elif model_id is not None:
            run_route = provenance_route(path)
            if run_route is not None and "/" in run_route and not run_route.startswith("opencode-go/"):
                continue
        found.append(path)
    return sorted(found, key=lambda p: p.name)


WEEK_TOKEN = re.compile(r"-(\d{4}w\d{2})(?:-r\d+)?$")

# The browser that graded one run (spec D5). A run with a record whose channel
# is chrome was graded with the system Chrome. A tests-track run launches no
# browser, so it holds no record. Every other run was graded with the old
# headless shell. The value holds no revision number.
GRADER_BROWSER_CHROME = "chrome"
GRADER_BROWSER_NONE = "none"
GRADER_BROWSER_LEGACY = "legacy-headless-shell"


def run_track(run: Path) -> str | None:
    """The track of one run, from its provenance record."""
    try:
        provenance = json.loads((run / "artifacts" / "provenance.json").read_text(encoding="utf8"))
    except (OSError, json.JSONDecodeError):
        return None
    track = provenance.get("track")
    return track if isinstance(track, str) and track else None


def grader_browser(run: Path) -> str:
    """The browser that graded one run."""
    try:
        record = json.loads((run / "artifacts" / "grader-browser.json").read_text(encoding="utf8"))
    except (OSError, json.JSONDecodeError):
        record = None
    if isinstance(record, dict) and record.get("channel") == GRADER_BROWSER_CHROME:
        return GRADER_BROWSER_CHROME
    if run_track(run) in ("tests", "docs-and-ops") or run.name.startswith(("tt-", "do-")):
        return GRADER_BROWSER_NONE
    return GRADER_BROWSER_LEGACY


def run_week(path: Path) -> str | None:
    match = WEEK_TOKEN.search(path.name)
    return match.group(1) if match else None


def load_score(path: Path) -> dict | None:
    try:
        return json.loads((path / "artifacts" / "score.json").read_text(encoding="utf8"))
    except (OSError, json.JSONDecodeError):
        return None


def valid_total(score: dict | None) -> float | None:
    if not score or score.get("valid") is not True:
        return None
    total = score.get("total")
    return float(total) if isinstance(total, (int, float)) else None


def weekly_repeats(runs: list[Path]) -> dict[str, list[tuple[Path, dict]]]:
    """Valid records grouped by ISO week. Invalid and stale records never count."""
    by_week: dict[str, list[tuple[Path, dict]]] = {}
    for run in runs:
        week = run_week(run)
        score = load_score(run)
        if week and valid_total(score) is not None:
            by_week.setdefault(week, []).append((run, score))
    return by_week


def repeat_summary(week: str, reps: list[tuple[Path, dict]]) -> dict:
    """Headline = the lower median of the week's repeats, so it is a real run's total."""
    totals = sorted(valid_total(score) for _, score in reps)
    median = statistics.median_low(totals)
    return {
        "week": week,
        "n": len(totals),
        "median": round(median, 1),
        "worst": round(totals[0], 1),
        "best": round(totals[-1], 1),
        "totals": [round(t, 1) for t in totals],
        "runs": sorted(run.name for run, _ in reps),
    }


def representative(reps: list[tuple[Path, dict]]) -> Path:
    """The run whose total is the lower median of the week."""
    median = statistics.median_low(sorted(valid_total(score) for _, score in reps))
    return min((run for run, score in reps if valid_total(score) == median), key=lambda run: run.name)


def ema(values: list[float], half_life: float = 2.0) -> float | None:
    if not values:
        return None
    alpha = 1 - 0.5 ** (1 / half_life)
    acc = values[0]
    for value in values[1:]:
        acc = alpha * value + (1 - alpha) * acc
    return round(acc, 1)

DOMAINS = {
    "A": {
        "title": "Business rules",
        "why": "Business rules test pure domain logic",
    },
    "B": {
        "title": "UI composition",
        "why": "UI composition tests one reusable card",
    },
    "C": {
        "title": "Catalogue & data fetching",
        "why": "Catalogue & data fetching tests list pages",
    },
    "D": {
        "title": "Detail & history",
        "why": "Detail & history tests a dynamic route",
    },
    "E": {
        "title": "Interactive forms",
        "why": "Interactive forms test checkout and return flows",
    },
    "F": {
        "title": "Mutations & auth",
        "why": "Mutations & auth tests Server Actions",
    },
    "G": {
        "title": "HTTP API contract",
        "why": "HTTP API contract tests REST handlers",
    },
    "H": {
        "title": "Resilience UX",
        "why": "Resilience UX tests loading and error boundaries",
    },
    "M": {
        "title": "Process closeout",
        "why": "Process closeout checks the phased plan and metadata",
    },
    "P": {
        "title": "Adversarial probes",
        "why": "Adversarial probes run hidden checks",
    },
    "ADV": {
        "title": "Advisory (unscored)",
        "why": "Advisory (unscored) checks React 19 form idioms",
    },
}


def load_criteria():
    text = (ROOT / "harness/tests/criteria.ts").read_text(encoding="utf8")
    head, rest = text.split("export const PROBES", 1)
    # CHANGE_CRITERIA (change track only) sits between the probes and the advisories.
    probes_part, rest = rest.split("export const CHANGE_CRITERIA", 1)
    adv_part = rest.split("export const ADVISORY", 1)[1]
    criteria = {k: int(v) for k, v in re.findall(r'"([^"]+)":\s*\{\s*tier:\s*(\d)', head)}
    probes = {k: int(v) for k, v in re.findall(r'"([^"]+)":\s*\{\s*tier:\s*(\d)', probes_part)}
    advisory = re.findall(r'"([^"]+)"', adv_part.split("];", 1)[0])
    return criteria, probes, advisory


CRITERIA, PROBES, ADVISORY = load_criteria()
SCORED = list(CRITERIA) + list(PROBES)
SATURATED_WEIGHT = 0.25


def soft_scale(rate: float) -> float:
    if rate >= GATE:
        return 1.0
    if rate <= 0:
        return 0.0
    return rate / GATE


def soft_score(passed: dict) -> dict:
    rates = {}
    for t in (0, 1, 2):
        ids = [k for k, v in CRITERIA.items() if v == t]
        rates[t] = (sum(1 for i in ids if passed.get(i)) / len(ids)) if ids else 1.0
    scale = {0: 1.0, 1: soft_scale(rates[0]), 2: soft_scale(rates[0]) * soft_scale(rates[1])}
    earned = sum(scale[t] for k, t in CRITERIA.items() if passed.get(k))
    completion = earned / len(CRITERIA)
    adversarial = sum(scale[t] for k, t in PROBES.items() if passed.get(k)) / len(PROBES)
    quality = completion
    total = round(100 * (0.6 * completion + 0.2 * adversarial + 0.2 * quality), 1)
    return {
        "total": total,
        "completion": round(completion, 4),
        "adversarial": round(adversarial, 4),
        "quality": round(quality, 4),
        "tiers": {
            "0": {"rate": round(rates[0], 4), "scale": 1.0},
            "1": {"rate": round(rates[1], 4), "scale": round(scale[1], 4)},
            "2": {"rate": round(rates[2], 4), "scale": round(scale[2], 4)},
        },
    }


def domain_of(cid: str) -> str:
    return "ADV" if cid.startswith("ADV.") else cid.split(".", 1)[0]


def load_entry(spec: dict) -> dict | None:
    # Prefer dedicated regrade dir; fall back to agent run (has results.json post-grade).
    regrade_rel = spec.get("regrade") or spec.get("agent")
    if not regrade_rel:
        print(f"skip {spec.get('id')}: no regrade/agent path")
        return None
    source_rel = spec.get("agent") or regrade_rel
    executor = read_executor(ROOT / source_rel / "artifacts") or {
        "kind": EXECUTOR_UNKNOWN,
        "name": EXECUTOR_UNKNOWN,
        "version": None,
    }
    regrade = ROOT / regrade_rel / "artifacts"
    results_path = regrade / "results.json"
    if not results_path.exists():
        print(f"skip missing {results_path}")
        return None
    results = json.loads(results_path.read_text(encoding="utf8"))
    metrics = soft_score(results)
    scored_pass = sum(1 for i in SCORED if results.get(i) is True)
    scored_fail = sum(1 for i in SCORED if results.get(i) is False)
    # FR-3: a criterion stated only under a later fixture revision is not
    # graded for this record. The score record carries the revision. A probe
    # counts under every revision.
    record_revision = 1
    if spec.get("agent"):
        early_score = ROOT / spec["agent"] / "artifacts" / "score.json"
        if early_score.exists():
            try:
                early = json.loads(early_score.read_text(encoding="utf8"))
                revision = early.get("fixture_revision", 1)
                if isinstance(revision, int) and not isinstance(revision, bool):
                    record_revision = revision
            except (OSError, json.JSONDecodeError):
                pass
    since_by_criterion = domain_trust.criterion_since() if domain_trust else {}
    by_domain = {}
    for cid, ok in results.items():
        if since_by_criterion.get(cid, 1) > record_revision:
            continue
        d = domain_of(cid)
        b = by_domain.setdefault(d, {"pass": 0, "fail": 0, "failed": [], "passed": []})
        if ok:
            b["pass"] += 1
            b["passed"].append(cid)
        else:
            b["fail"] += 1
            b["failed"].append(cid)
    for b in by_domain.values():
        n = b["pass"] + b["fail"]
        b["rate"] = round(b["pass"] / n, 4) if n else 0.0
        b["passed"].sort()
        b["failed"].sort()

    usage = {
        "input": 0,
        "output": 0,
        "cacheRead": 0,
        "cacheWrite": 0,
        "totalTokens": 0,
        "costUsd": 0.0,
        "assistantTurns": 0,
        "toolCalls": 0,
    }
    thinking = None
    wall = None
    hist_total = None
    go = None
    trust = None
    fixture_revision = None
    adherence = None
    if spec.get("agent"):
        sp = ROOT / spec["agent"] / "artifacts" / "score.json"
        if sp.exists():
            s = json.loads(sp.read_text(encoding="utf8"))
            u = s.get("usage") or {}
            for k in usage:
                if k in u and u[k] is not None:
                    usage[k] = u[k]
            thinking = s.get("thinking_requested")
            wall = s.get("time_on_task_seconds")
            hist_total = s.get("total")
            go = s.get("go")
            # SCORING.md requires every trust flag before a record may be ranked, and
            # states that a result graded under host load must not be ranked. Carry the
            # flags to the page instead of publishing the totals bare.
            host = s.get("host") or {}
            trust = {
                "valid": bool(s.get("valid")),
                "trusted": bool(s.get("trusted")),
                "publishable": bool(s.get("publishable")),
                "rankable": bool(s.get("rankable")),
                "under_load": bool(host.get("under_load")),
            }
            fixture_revision = s.get("fixture_revision", 1)
            adherence = s.get("adherence")
            # The score record is authoritative for the axes. Its quality axis
            # carries the doctor penalty and its adherence axis the contract;
            # soft_score() above can see neither.
            axes = s.get("axes") or {}
            tiers_in = s.get("tiers") or {}
            if s.get("valid") and isinstance(axes.get("quality"), (int, float)) and s.get("total") is not None:
                metrics = {
                    "total": round(float(s["total"]), 1),
                    "completion": round(float(axes.get("completion", metrics["completion"])), 4),
                    "adversarial": round(float(axes.get("adversarial", metrics["adversarial"])), 4),
                    "adherence": round(float(axes.get("adherence", 1.0)), 4),
                    "quality": round(float(axes["quality"]), 4),
                    "weights": axes.get("weights"),
                    "tiers": {
                        t: {
                            "rate": round(float(tiers_in.get(t, {}).get("rate", metrics["tiers"][t]["rate"])), 4),
                            "scale": round(float(tiers_in.get(t, {}).get("scale", metrics["tiers"][t]["scale"])), 4),
                        }
                        for t in ("0", "1", "2")
                    },
                }

    return {
        "id": spec["id"],
        "name": spec["name"],
        "provider_model": spec["provider_model"],
        "arm": spec["arm"],
        "arm_label": "No Skills" if spec["arm"] == "a" else "Skills",
        "summary": spec["summary"],
        "score": metrics,
        "passes": {"passed": scored_pass, "failed": scored_fail, "total": scored_pass + scored_fail},
        "advisory": {
            "passed": sum(1 for i in ADVISORY if results.get(i)),
            "total": len(ADVISORY),
            "results": {i: bool(results.get(i)) for i in ADVISORY},
        },
        "domains": by_domain,
        "results": {k: bool(v) for k, v in results.items()},
        "usage": usage,
        "go": go,
        "thinking": thinking,
        "wall_seconds": wall,
        "historical_score": hist_total,
        "trust": trust,
        "fixture_revision": fixture_revision,
        "adherence": adherence,
        "grader_browser": grader_browser(ROOT / source_rel),
        "executor": executor,
        "sources": {"regrade": spec["regrade"], "agent": spec.get("agent")},
    }


def spec_for(model_id: str, spec: dict, arm: str, run: Path) -> dict:
    rel = str(run.relative_to(ROOT))
    row_id = spec.get("row_id", model_id)
    return {
        "id": row_id if arm == "a" else f"{row_id}-skills",
        "name": spec["name"] if arm == "a" else f"{spec['name']} (Skills)",
        "provider_model": spec.get("provider_model", f"opencode-go/{model_id}"),
        "arm": arm,
        "regrade": rel,
        "agent": rel,
        "summary": "",
    }


def trend_for(runs: list[Path]) -> dict | None:
    """EMA and 4-week range over weekly medians, oldest week first.

    The trend and the range hold the ranked series only (spec FR-8).
    """
    runs = series_runs(runs, RANKED_SERIES)
    by_week = weekly_repeats(runs)
    if not by_week:
        return None
    weeks = sorted(by_week)
    medians = [statistics.median_low(sorted(valid_total(score) for _, score in by_week[week])) for week in weeks]
    last4 = medians[-4:]
    return {
        "ema": ema(medians),
        "min": min(last4),
        "max": max(last4),
        "n": len(medians),
        "weeks": weeks,
        "medians": [round(m, 1) for m in medians],
    }


def latest_week_entry(model_id: str, spec: dict, arm: str, runs: list[Path]) -> dict | None:
    """The row for the latest week with a valid repeat: lower-median run, plus repeat stats."""
    by_week = weekly_repeats(runs)
    if not by_week:
        return None
    week = max(by_week)
    reps = [(run, score) for run, score in by_week[week] if (run / "artifacts" / "results.json").exists()]
    if not reps:
        return None
    entry = load_entry(spec_for(model_id, spec, arm, representative(reps)))
    if entry:
        entry["repeats"] = repeat_summary(week, reps)
    return entry


def paired_skills_delta(models: list[dict]) -> dict | None:
    """One paired Skills delta: mean over models of median(B) - median(A) in a shared week.

    The pairs hold the ranked series only (spec FR-8).
    """
    pairs = []
    for model in models:
        a, b = model.get("no_skills"), model.get("skills")
        if not a or not b:
            continue
        if not is_ranked(a.get("executor")):
            continue
        if not is_ranked(b.get("executor")):
            continue
        ra, rb = a.get("repeats") or {}, b.get("repeats") or {}
        if ra.get("week") and ra.get("week") == rb.get("week"):
            pairs.append({
                "id": model["id"],
                "week": ra["week"],
                "delta": round(rb["median"] - ra["median"], 1),
                "executor": (a.get("executor") or {}).get("kind"),
            })
    if not pairs:
        return None
    deltas = [pair["delta"] for pair in pairs]
    return {
        "n": len(pairs),
        "mean": round(statistics.fmean(deltas), 1),
        "median": round(statistics.median(deltas), 1),
        "improved": sum(1 for d in deltas if d > 0),
        "worse": sum(1 for d in deltas if d < 0),
        "pairs": pairs,
    }


TRACK_PREFIXES = {"bugfix": "bf-", "tests": "tt-", "change": "ch-", "docs-and-ops": "do-"}
TRACK_EVIDENCE = {"bugfix": "repair", "tests": "mutation", "change": "change", "docs-and-ops": "docs_ops"}


def load_track_rows(track: str, series: str = RANKED_SERIES, excluded=()) -> list[dict]:
    """Rows for one variant track: the latest week per model and arm, repeats grouped.

    The default series is the ranked one. The legacy Pi series is loaded as
    history and never ranks (spec FR-8).
    """
    runs_dir = ROOT / "runs"
    if not runs_dir.exists():
        return []
    pattern = re.compile(rf"^{TRACK_PREFIXES[track]}([ab])-([a-z0-9-]+?)-(\d{{4}}w\d{{2}})(-r\d+)?$")
    grouped: dict[tuple[str, str], list[Path]] = {}
    for path in runs_dir.iterdir():
        match = pattern.match(path.name)
        if match and path.name not in excluded and (path / "artifacts" / "score.json").exists():
            grouped.setdefault((match.group(2), match.group(1)), []).append(path)
    rows = []
    for (slug, arm), paths in sorted(grouped.items()):
        paths = series_runs(sorted(paths, key=lambda p: p.name), series)
        if not paths:
            continue
        by_week = weekly_repeats(paths)
        by_week = {week: [(run, score) for run, score in reps if score.get("track") == track] for week, reps in by_week.items()}
        by_week = {week: reps for week, reps in by_week.items() if reps}
        if not by_week:
            continue
        week = max(by_week)
        reps = by_week[week]
        run = representative(reps)
        score = load_score(run) or {}
        host = score.get("host") or {}
        evidence = score.get(TRACK_EVIDENCE[track]) or {}
        model_ref = score.get("model")
        plan = None
        if isinstance(model_ref, str) and "/" in model_ref and not model_ref.startswith("opencode-go/"):
            meta = plan_run_meta(run)
            plan = meta[3] if meta is not None else model_ref.split("/", 1)[0]
        row = {
            "run_id": score.get("run_id") or run.name,
            "model": score.get("model"),
            "slug": slug,
            "arm": arm,
            "arm_label": "No Skills" if arm == "a" else "Skills",
            "week": week,
            "fixture_revision": score.get("fixture_revision", 1),
            "total": round(float(score["total"]), 1),
            "repeats": repeat_summary(week, reps),
            "axes": score.get("axes"),
            "adherence": score.get("adherence"),
            "class_rates": evidence.get("class_rates"),
            "request_rates": evidence.get("request_rates"),
            "bugs": evidence.get("bugs"),
            "tests": evidence.get("tests"),
            "churn_lines": score.get("churn_lines"),
            "grader_browser": grader_browser(run),
            "trend": trend_for(paths) if series == RANKED_SERIES else None,
            "executor": run_executor(run) or {
                "kind": EXECUTOR_UNKNOWN,
                "name": EXECUTOR_UNKNOWN,
                "version": None,
            },
            "ranked": series == RANKED_SERIES,
            "trust": {
                "valid": bool(score.get("valid")),
                "trusted": bool(score.get("trusted")),
                "publishable": bool(score.get("publishable")),
                "rankable": bool(score.get("rankable")),
                "under_load": bool(host.get("under_load")),
            },
        }
        if plan is not None:
            row["plan"] = plan
        rows.append(row)
    rows.sort(key=lambda row: row["total"], reverse=True)
    return rows


def trust_records(pricing: dict) -> dict[str, list[dict]]:
    """The counted records of the domain matrix, grouped by catalog model.

    Every week, both arms, and both executors count. A record needs a valid
    score and a results.json (spec design decision 2).
    """
    grouped: dict[str, list[dict]] = {}
    for model_id, spec in batch_models(pricing):
        slug = slugify(model_id)
        for arm in ("a", "b"):
            for run in find_arm_runs(arm, slug, model_id):
                score = load_score(run)
                if not score or score.get("valid") is not True:
                    continue
                results_path = run / "artifacts" / "results.json"
                if not results_path.exists():
                    continue
                try:
                    results = json.loads(results_path.read_text(encoding="utf8"))
                except (OSError, json.JSONDecodeError):
                    continue
                revision = score.get("fixture_revision", 1)
                if not isinstance(revision, int) or isinstance(revision, bool):
                    revision = 1
                grouped.setdefault(model_id, []).append({
                    "run_id": run.name,
                    "arm": arm,
                    "executor": run_series(run),
                    "revision": revision,
                    "results": results,
                })
    return grouped


def domain_trust_block(pricing: dict) -> dict:
    """Build the FR-4 block from stored records. Rows sort by model id."""
    checks = domain_trust.build_checks()
    records = trust_records(pricing)
    models = []
    for model_id, spec in batch_models(pricing):
        recs = records.get(model_id) or []
        if not recs:
            continue
        verdict_input = [
            {"revision": r["revision"], "results": r["results"]}
            for r in recs
        ]
        models.append({
            "id": model_id,
            "name": spec["name"],
            "runs": {
                "total": len(recs),
                "opencode": sum(1 for r in recs if r["executor"] == EXECUTOR_OPENCODE),
                "pi": sum(1 for r in recs if r["executor"] == EXECUTOR_PI),
                "arm_a": sum(1 for r in recs if r["arm"] == "a"),
                "arm_b": sum(1 for r in recs if r["arm"] == "b"),
                "run_ids": sorted(r["run_id"] for r in recs),
            },
            "cells": domain_trust.domain_cells(checks, verdict_input, domain_trust.N_MIN),
        })
    models.sort(key=lambda row: row["id"])
    return {
        "schema": 1,
        "rule": {
            "n_min": domain_trust.N_MIN,
            "verdicts": list(domain_trust.VERDICTS),
            "kinds": dict(domain_trust.KIND_SENTENCES),
        },
        "checks": domain_trust.load_checks(checks),
        "models": models,
    }


BUILD_RUN_ID = re.compile(r"^([ab])-(.+)-(\d{4}w\d{2})(?:-r\d+)?$")


def plan_run_meta(run: Path) -> tuple[str, str, str, str] | None:
    route = provenance_route(run)
    if route is None or "/" not in route:
        return None
    route = route.split("#")[0]
    provider, model = route.split("/", 1)
    if provider == "opencode-go" or model == "":
        return None
    match = BUILD_RUN_ID.match(run.name)
    if not match:
        return None
    arm = match.group(1)
    rest = match.group(2)
    base_slug = model.replace(".", "-")
    if rest == base_slug:
        plan = provider
    elif rest.startswith(base_slug + "-"):
        plan = rest[len(base_slug) + 1:]
    else:
        return None
    if plan == "":
        plan = provider
    return route, provider, model, plan


def plan_model_rows(pricing: dict, excluded: set[str]) -> list[dict]:
    runs_dir = ROOT / "runs"
    if not runs_dir.exists():
        return []
    grouped: dict[tuple[str, str, str], dict[str, list[Path]]] = {}
    for path in runs_dir.iterdir():
        if path.name in excluded or not (path / "artifacts" / "score.json").exists():
            continue
        meta = plan_run_meta(path)
        if meta is None:
            continue
        route, _provider, model, plan = meta
        arm = BUILD_RUN_ID.match(path.name).group(1)
        grouped.setdefault((route, plan, model), {"a": [], "b": []})[arm].append(path)
    names = {
        model_id: spec.get("name", model_id)
        for model_id, spec in pricing.get("models", {}).items()
        if isinstance(spec, dict)
    }
    rows = []
    for (route, plan, model), arm_paths in sorted(grouped.items()):
        row_id = f"{plan}/{model}"
        spec = {
            "name": names.get(model, model),
            "provider_model": route,
            "row_id": row_id,
            "plan": plan,
        }
        arm_rows = {}
        for arm in ("a", "b"):
            ranked_runs = series_runs(sorted(arm_paths[arm]), RANKED_SERIES)
            arm_rows[arm] = (ranked_runs, latest_week_entry(model, spec, arm, ranked_runs))
        a_row = arm_rows["a"][1]
        b_row = arm_rows["b"][1]
        if a_row is None and b_row is None:
            continue
        primary = a_row or b_row
        if a_row is not None:
            a_row["ranked"] = True
        if b_row is not None:
            b_row["ranked"] = True
        rows.append({
            **primary,
            "id": row_id,
            "name": spec["name"],
            "provider_model": route,
            "plan": plan,
            "no_skills": a_row,
            "skills": b_row,
            "trend": trend_for(arm_rows["a"][0]),
            "skills_trend": trend_for(arm_rows["b"][0]),
            "rank_score": primary["score"]["total"],
            "ranked": True,
        })
    return rows


def main() -> None:
    tracks_out = OUT.parent / "tracks.json"
    bugfix_out = OUT.parent / "bugfix.json"
    previous = {}
    excluded = set()
    for path in (OUT, tracks_out, bugfix_out):
        if keep and path.is_file():
            previous[path] = json.loads(path.read_text(encoding="utf8"))
            for group in keep.site_groups(previous[path]):
                for row in group:
                    if keep.kept(row, ROOT / "runs"):
                        excluded.update(keep.run_ids(row))

    def write(path, data):
        if keep:
            keep.write_site(path, data, previous.get(path, {}), ROOT / "runs")
        else:
            path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf8")

    pricing = load_go_pricing()
    snapshot_source = newest_snapshot_source()
    models = []
    history_models = []
    for model_id, spec in batch_models(pricing):
        slug = slugify(model_id)
        arm_runs = {
            arm: [run for run in find_arm_runs(arm, slug, model_id) if run.name not in excluded]
            for arm in ("a", "b")
        }
        # The ranking holds the OpenCode series only (spec FR-8).
        ranked_runs = {arm: series_runs(runs, RANKED_SERIES) for arm, runs in arm_runs.items()}
        a_row = latest_week_entry(model_id, spec, "a", ranked_runs["a"])
        b_row = latest_week_entry(model_id, spec, "b", ranked_runs["b"])
        if a_row or b_row:
            primary = a_row or b_row
            if a_row:
                a_row["ranked"] = True
            if b_row:
                b_row["ranked"] = True
            row = {
                **primary,
                "id": spec.get("row_id", model_id),
                "name": spec["name"],
                "no_skills": a_row,
                "skills": b_row,
                "trend": trend_for(ranked_runs["a"]),
                "skills_trend": trend_for(ranked_runs["b"]),
                "rank_score": primary["score"]["total"],
                "ranked": True,
            }
            models.append(row)
        # History: the legacy Pi series. It is labeled and never ranked.
        pi_runs = {arm: series_runs(runs, EXECUTOR_PI) for arm, runs in arm_runs.items()}
        pi_a = latest_week_entry(model_id, spec, "a", pi_runs["a"])
        pi_b = latest_week_entry(model_id, spec, "b", pi_runs["b"])
        if pi_a or pi_b:
            if pi_a:
                pi_a["ranked"] = False
            if pi_b:
                pi_b["ranked"] = False
            history_models.append({
                "id": model_id,
                "name": spec["name"],
                "provider_model": f"opencode-go/{model_id}",
                "executor": (pi_a or pi_b).get("executor"),
                "ranked": False,
                "no_skills": pi_a,
                "skills": pi_b,
            })
    models.extend(plan_model_rows(pricing, excluded))
    models.sort(key=lambda m: m["rank_score"], reverse=True)

    # The newest build canary is the reference calibration: it must score 100.
    reference = None
    canaries = sorted((ROOT / "runs").glob("canary-build-*"), key=lambda p: p.name)
    for canary in reversed(canaries):
        score = load_score(canary)
        results_path = canary / "artifacts" / "results.json"
        if valid_total(score) is None or not results_path.exists():
            continue
        results = json.loads(results_path.read_text(encoding="utf8"))
        reference = {
            "id": "reference",
            "name": "Reference (canary)",
            "run_id": canary.name,
            "score": {"total": valid_total(score), **{k: v for k, v in (score.get("axes") or {}).items() if k != "weights"}},
            "passes": {
                "passed": sum(1 for i in SCORED if results.get(i)),
                "total": len(SCORED),
            },
            "executor": read_executor(canary / "artifacts"),
            "ranked": False,
        }
        break

    pi_versions = sorted({
        version
        for entry in history_models
        for row in (entry.get("no_skills"), entry.get("skills"))
        for version in [((row or {}).get("executor") or {}).get("version")]
        if version
    })
    history = {
        "executor": {"kind": EXECUTOR_PI, "name": EXECUTOR_PI},
        "versions": pi_versions,
        "label": "History: Pi executor (not ranked)",
        "note": "History: Pi executor (not ranked) shows unranked results",
        "models": history_models,
    }

    payload = {
        "schema": 1,
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "benchmark": {
            "name": "What a Task Costs",
            "tagline": "Cost vs score",
            "purpose": "for real implementation work",
            "arms": {
                "a": "",
                "b": "",
            },
            "scoring": {
                "weights": {"completion": 0.55, "adversarial": 0.2, "adherence": 0.15, "quality": 0.1},
                "saturated_weight": SATURATED_WEIGHT,
                "tier_gate": GATE,
                "tier_mode": "soft",
                "scored_checks": len(SCORED),
                "advisory_checks": len(ADVISORY),
                "note": "",
            },
            "executor": {
                "series": RANKED_SERIES,
                "name": RANKED_SERIES,
                "note": "",
            },
            "skills_delta": paired_skills_delta(models),
        },
        "domains": DOMAINS,
        "criteria_tiers": CRITERIA,
        "probe_tiers": PROBES,
        "advisory_ids": ADVISORY,
        "reference": reference,
        "models": models,
        "history": history,
        "experiments": {},
        **(
            {"domain_trust": domain_trust_block(pricing)}
            if domain_trust is not None
            else {}
        ),
        "pricing": {
            "source": snapshot_source[0] if snapshot_source else pricing.get("source"),
            "retrieved": snapshot_source[1] if snapshot_source else pricing.get("retrieved"),
            "high_usage_min_requests_per_month": pricing.get("high_usage_min_requests_per_month"),
        },
    }

    OUT.parent.mkdir(parents=True, exist_ok=True)
    write(OUT, payload)
    print(f"wrote {OUT}")
    track_weights = {
        "bugfix": {"repair": 0.45, "regression": 0.2, "robustness": 0.15, "adherence": 0.1, "quality": 0.1},
        "tests": {"kill": 0.6, "validity": 0.2, "adherence": 0.1, "quality": 0.1},
        "change": {"change": 0.45, "regression": 0.25, "robustness": 0.1, "adherence": 0.1, "quality": 0.1},
        "docs-and-ops": {"documentation": 0.4, "operations": 0.4, "adherence": 0.1, "quality": 0.1},
    }
    tracks = {track: load_track_rows(track, excluded=excluded) for track in TRACK_PREFIXES}
    track_history = {track: load_track_rows(track, EXECUTOR_PI, excluded) for track in TRACK_PREFIXES}
    write(tracks_out, {
        "schema": 1,
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "executor": {
            "series": RANKED_SERIES,
            "name": RANKED_SERIES,
            "note": "",
        },
        "tracks": {
            track: {"weights": track_weights[track], "models": rows}
            for track, rows in tracks.items()
        },
        "history": {
            "executor": {"kind": EXECUTOR_PI, "name": EXECUTOR_PI},
            "label": "History: Pi executor (not ranked)",
            "note": "History: Pi executor (not ranked) shows unranked results",
            "tracks": {
                track: {"weights": track_weights[track], "models": rows}
                for track, rows in track_history.items()
            },
        },
    })
    print(f"wrote {tracks_out} ({', '.join(f'{t}={len(r)}' for t, r in tracks.items())})")
    # bugfix.json keeps its schema-1 shape for existing readers.
    write(bugfix_out, {
        "schema": 1,
        "track": "bugfix",
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "scoring": {"weights": track_weights["bugfix"]},
        "executor": {
            "series": RANKED_SERIES,
            "name": RANKED_SERIES,
        },
        "models": tracks["bugfix"],
        "history": {
            "executor": {"kind": EXECUTOR_PI, "name": EXECUTOR_PI},
            "label": "History: Pi executor (not ranked)",
            "models": track_history["bugfix"],
        },
    })
    for m in models:
        go = m.get("go") or {}
        pct = go.get("monthly_pct")
        pct_s = f"{pct:.3f}%" if isinstance(pct, (int, float)) else "—"
        print(
            f"  {m['name']:22} score={m['score']['total']:5.1f} "
            f"pass={m['passes']['passed']}/{m['passes']['total']} "
            f"monthly={pct_s}"
        )
    print(
        f"history (Pi executor, not ranked): {len(history_models)} models, "
        f"{', '.join(f'{t}={len(r)}' for t, r in track_history.items())}"
    )


if __name__ == "__main__":
    main()
