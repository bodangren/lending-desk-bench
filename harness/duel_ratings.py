#!/usr/bin/env python3
"""Duel ratings for the bench evidence file (track duel_ratings_20261207).

Python 3 standard library only. No network call.
The DUEL_RATINGS_COST_DB environment variable selects the cost database
path for tests.

The fit uses counted duels of the last 90 days. It fits one Bradley-Terry
rating per entry. An entry is a canonical model key, an effort and a role
type. A tie adds half a win to each side. The batch score gives the start
value. The start value is a prior worth 4 pseudo-duels. The interval is a 95
percent bootstrap of 200 resamples with a seed from the export date and the
role type.

Free and paid duels pool in one entry. The fit counts both free and paid
duels. The `free` flag is true when any counted in-window duel of the entry
has a side whose `free` field is the Boolean true. An alias model key does
not set the flag. An entry needs 12 duels and 3 opponents for publication.
The cost block counts pass verdicts and sums tokens from all counted
in-window duels, free and paid. Token sums are null when a run id lacks
tokens.

--history adds duel results from other files or folders, so a machine with a
short duel database keeps the older duels. A publish refuses to replace
published ratings when its input does not hold their duels.
"""

import argparse
import datetime
import hashlib
import json
import math
import os
import random
import re
import sqlite3
import sys
import tempfile

DUEL_SCHEMA = "duel-results/1"
EVIDENCE_SCHEMA = "bench-evidence/1"
WINDOW_DAYS = 90
MIN_DUELS = 12
MIN_OPPONENTS = 3
BOOTSTRAP_SAMPLES = 200
PRIOR_WINS = 2.0
PRIOR_LOSSES = 2.0
LOCAL_PROVISIONAL_MIN = 4
LOCAL_STATE = os.path.join("~", ".local", "state", "ra-quota", "duels")
LOCAL_ROLE_TYPES = os.path.join("~", ".config", "ra-quota", "cost-order.json")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class RatingsError(Exception):
    """A controlled failure: exit 2 with a clean one-line message."""


def one_line(text):
    return " ".join(str(text).split())


class RatingsArgumentParser(argparse.ArgumentParser):
    """Report usage errors as a one-line RatingsError."""

    def error(self, message):
        raise RatingsError("%s: error: %s" % (self.prog, message))


def parse_cli(parser, argv):
    try:
        return parser.parse_args(argv)
    except RatingsError as exc:
        print(one_line(str(exc)), file=sys.stderr)
        return None


def round3(value):
    result = round(float(value), 3)
    return 0.0 if result == 0.0 else result


def parse_export_date(value):
    if not isinstance(value, str) or DATE_RE.match(value) is None:
        raise RatingsError("export date: need YYYY-MM-DD")
    try:
        return datetime.date.fromisoformat(value)
    except ValueError:
        raise RatingsError("export date: bad YYYY-MM-DD value")


def window_of(export_date):
    day = parse_export_date(export_date)
    start = day - datetime.timedelta(days=WINDOW_DAYS)
    return start.isoformat(), day.isoformat()


def sigmoid(value):
    if value >= 0.0:
        return 1.0 / (1.0 + math.exp(-value))
    scaled = math.exp(value)
    return scaled / (1.0 + scaled)


def log_sigmoid(value):
    if value >= 0.0:
        return -math.log1p(math.exp(-value))
    return value - math.log1p(math.exp(value))


def solve_linear(matrix, vector):
    size = len(vector)
    rows = [matrix[i][:] + [vector[i]] for i in range(size)]
    for col in range(size):
        pivot = max(range(col, size), key=lambda row: abs(rows[row][col]))
        if abs(rows[pivot][col]) < 1e-15:
            continue
        if pivot != col:
            rows[col], rows[pivot] = rows[pivot], rows[col]
        divisor = rows[col][col]
        for index in range(col, size + 1):
            rows[col][index] /= divisor
        for row in range(size):
            if row == col:
                continue
            factor = rows[row][col]
            if factor == 0.0:
                continue
            for index in range(col, size + 1):
                rows[row][index] -= factor * rows[col][index]
    return [rows[i][size] for i in range(size)]


def objective(value, duels, starts):
    total = 0.0
    for left, right, win in duels:
        diff = value[left] - value[right]
        total += win * log_sigmoid(diff) + (1.0 - win) * log_sigmoid(-diff)
    for index in range(len(value)):
        diff = value[index] - starts[index]
        total += PRIOR_WINS * log_sigmoid(diff) + PRIOR_LOSSES * log_sigmoid(-diff)
    return total


def fit_role(size, duels, starts, init=None, iterations=30):
    """Maximize the penalized Bradley-Terry log likelihood with Newton steps."""
    value = list(init) if init is not None else list(starts)
    current = objective(value, duels, starts)
    for _ in range(iterations):
        gradient = [0.0] * size
        hessian = [[0.0] * size for _ in range(size)]
        for index in range(size):
            diff = value[index] - starts[index]
            prob = sigmoid(diff)
            gradient[index] += PRIOR_WINS - (PRIOR_WINS + PRIOR_LOSSES) * prob
            hessian[index][index] += (
                (PRIOR_WINS + PRIOR_LOSSES) * prob * (1.0 - prob) + 1e-9)
        for left, right, win in duels:
            diff = value[left] - value[right]
            prob = sigmoid(diff)
            delta = win - prob
            gradient[left] += delta
            gradient[right] -= delta
            weight = prob * (1.0 - prob)
            hessian[left][left] += weight
            hessian[right][right] += weight
            hessian[left][right] -= weight
            hessian[right][left] -= weight
        step = solve_linear(hessian, gradient)
        scale = 1.0
        accepted = False
        for _ in range(25):
            candidate = [value[i] + scale * step[i] for i in range(size)]
            candidate_value = objective(candidate, duels, starts)
            if candidate_value >= current - 1e-12:
                value = candidate
                current = candidate_value
                accepted = True
                break
            scale *= 0.5
        if not accepted:
            break
        if max(abs(item) for item in step) < 1e-9:
            break
    return value


def load_json(path, label):
    if not isinstance(path, str) or path == "":
        raise RatingsError("%s: missing path" % label)
    if not os.path.exists(path):
        raise RatingsError("%s: missing file %s" % (label, path))
    if not os.path.isfile(path):
        raise RatingsError("%s: not a regular file %s" % (label, path))
    try:
        with open(path, encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, UnicodeDecodeError):
        raise RatingsError("%s: cannot read file %s" % (label, path))
    except ValueError:
        raise RatingsError("%s: bad JSON in %s" % (label, path))


def load_duel_results(path):
    doc = load_json(path, "duel results")
    if not isinstance(doc, dict):
        raise RatingsError("duel results: wrong shape: need a JSON object")
    if doc.get("schema") != DUEL_SCHEMA:
        raise RatingsError("duel results: wrong schema")
    if not isinstance(doc.get("results"), list):
        raise RatingsError("duel results: wrong shape: need a results list")
    return doc


def load_evidence(path):
    doc = load_json(path, "evidence")
    if not isinstance(doc, dict):
        raise RatingsError("evidence: wrong shape: need a JSON object")
    if doc.get("schema") != EVIDENCE_SCHEMA:
        raise RatingsError("evidence: wrong schema: need %s" % EVIDENCE_SCHEMA)
    return doc


def load_tokens(path):
    doc = load_json(path, "tokens")
    if not isinstance(doc, dict):
        raise RatingsError("tokens: wrong shape: need a JSON object")
    table = {}
    for run_id, record in doc.items():
        if not isinstance(run_id, str) or not isinstance(record, dict):
            raise RatingsError("tokens: bad entry")
        tokens_in = record.get("input")
        tokens_out = record.get("output")
        if type(tokens_in) is not int or tokens_in < 0:
            raise RatingsError("tokens: entry needs integer input")
        if type(tokens_out) is not int or tokens_out < 0:
            raise RatingsError("tokens: entry needs integer output")
        table[run_id] = {"input": tokens_in, "output": tokens_out}
    return table


def load_history(paths):
    """The rows of the history files. A folder gives its JSON files."""
    rows = []
    for path in paths:
        if os.path.isdir(path):
            names = sorted(name for name in os.listdir(path)
                           if name.endswith(".json"))
            files = [os.path.join(path, name) for name in names]
        else:
            files = [path]
        for name in files:
            rows.extend(load_duel_results(name)["results"])
    return rows


def duel_identity(duel):
    sides = [duel.get(name) if isinstance(duel.get(name), dict) else {}
             for name in ("a", "b")]
    return json.dumps(
        [duel.get("id"), str(duel.get("date"))[:10]]
        + [side.get("run_id") for side in sides], sort_keys=True)


def merge_results(primary, history):
    """Each duel once. The primary row wins. A history row is marked, because
    its run ids do not belong to the local token database."""
    merged = []
    seen = set()
    for rows, old in ((primary, False), (history, True)):
        for duel in rows:
            if not isinstance(duel, dict):
                continue
            identity = duel_identity(duel)
            if identity in seen:
                continue
            seen.add(identity)
            merged.append(dict(duel, history=True) if old else duel)
    return merged


def load_role_types(path):
    """{role: role type} from the roleTypes key of the picker data file."""
    doc = load_json(path, "role types")
    groups = doc.get("roleTypes") if isinstance(doc, dict) else None
    if not isinstance(groups, dict):
        raise RatingsError("role types: need a roleTypes object in %s" % path)
    table = {}
    for role_type, roles in groups.items():
        if isinstance(roles, list):
            for role in roles:
                if isinstance(role, str):
                    table[role] = role_type
    return table


def apply_role_types(rows, table):
    result = []
    for duel in rows:
        if isinstance(duel, dict) and duel.get("role") in table:
            duel = dict(duel, role_type=table[duel["role"]])
        result.append(duel)
    return result


# One model under several names, with one list price (checked 2026-12-31).
# DeepSeek serves deepseek-flash with V4.1-Flash-1214. The eco and economy
# offers have other prices and stay apart. resultrank.MODEL_ALIASES of the
# picker holds the same model.
MODEL_ALIASES = dict.fromkeys((
    "deepseek-v4.1-flash", "deepseek-v4.1-flash-1214",
    "deepseek-v4.1-flash-free", "deepseek-ai/deepseek-v4.1-flash"),
    "deepseek-flash")


def canonical(key):
    return MODEL_ALIASES.get(key, key) if isinstance(key, str) else key


def entry_identity(entry):
    model = entry.get("model") if isinstance(entry, dict) else None
    if not isinstance(model, dict):
        return None
    identity = (entry.get("role_type"), canonical(model.get("key")),
                entry.get("effort"))
    return identity if all(isinstance(part, str) for part in identity) else None


def history_loss(published, rows, ratings, window):
    """One line for each published rating that the input cannot account for.

    An input that reaches back to the start of the new window is complete.
    A shorter input must hold, inside the window of each published entry, as
    many duels as the entry counts, and may not leave out an entry that still
    has them."""
    dates = [str(row.get("date"))[:10] for row in rows
             if isinstance(row, dict) and isinstance(row.get("date"), str)]
    if dates and min(dates) <= window["from"]:
        return []
    fitted = {entry_identity(entry) for entry in ratings}
    held = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        sides = [row.get("a"), row.get("b")]
        if not all(isinstance(side, dict) for side in sides):
            continue
        keys = [side_key(side) for side in sides]
        same = keys[0] == keys[1]
        if same:
            if sides[0].get("model_key") == sides[1].get("model_key"):
                continue
            # Two names of one model: the fit leaves this duel out, but a
            # published entry of one name counted it. Hold it once.
            keys = keys[:1]
        for key in keys:
            identity = (row.get("role_type"),) + key
            if all(isinstance(part, str) for part in identity):
                held.setdefault(identity, []).append(
                    (str(row.get("date"))[:10],
                     row.get("counted") is True and not same))
    lost = []
    for entry in published:
        identity = entry_identity(entry)
        count = entry.get("duels") if identity else None
        if not isinstance(count, int):
            continue
        span = entry.get("window")
        span = span if isinstance(span, dict) else {}
        if isinstance(span.get("to"), str) and span["to"] < window["from"]:
            continue
        seen = [item for item in held.get(identity, [])
                if (span.get("from") or "") <= item[0]
                <= (span.get("to") or window["to"])]
        counted = sum(1 for day, used in seen
                      if used and day >= window["from"])
        if len(seen) < count or (identity not in fitted and counted >= count):
            lost.append("%s %s#%s (%d published, %d here)"
                        % (identity + (count, len(seen))))
    return lost


def same_content(left, right):
    return ({key: value for key, value in left.items() if key != "revision"}
            == {key: value for key, value in right.items() if key != "revision"})


def next_revision(doc, previous):
    """A reader refuses the same revision with other content (cost-order,
    2026-12-17) and a lower revision, so a changed file goes above both."""
    revisions = [item.get("revision") for item in (doc, previous)
                 if isinstance(item.get("revision"), int)]
    if not revisions:
        return None
    if same_content(doc, previous):
        return previous.get("revision")
    return max(revisions) + 1


def stamp_local(doc, previous):
    """A local fit is a publication of its own: its published_at is the time
    its content last changed, so a reader does not judge it by the age of the
    published file it was built from. The rows keep their own dates."""
    def content(item):
        return {key: value for key, value in item.items()
                if key not in ("revision", "published_at")}
    old = previous.get("published_at")
    if (content(doc) == content(previous) and isinstance(old, str)
            and old > str(doc.get("published_at") or "")):
        doc["published_at"] = old
        return
    doc["published_at"] = datetime.datetime.now(
        datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def batch_scores(doc):
    """The largest counted build batch median per model key."""
    scores = {}
    rows = doc.get("rows")
    if not isinstance(rows, list):
        return scores
    for row in rows:
        if not isinstance(row, dict):
            continue
        if row.get("area") != "batch" or row.get("counted") is not True:
            continue
        suite = row.get("suite")
        if not isinstance(suite, dict) or suite.get("id") != "build":
            continue
        median = row.get("median")
        if isinstance(median, bool) or not isinstance(median, (int, float)):
            continue
        if not math.isfinite(median):
            continue
        model = row.get("model")
        if not isinstance(model, dict):
            continue
        key = canonical(model.get("key"))
        if not isinstance(key, str):
            continue
        if key not in scores or median > scores[key]:
            scores[key] = float(median)
    return scores


def side_key(side):
    return canonical(side.get("model_key")), side.get("effort")


def select_duels(results, start_text, end_text):
    """Counted, in-window duels (free and paid) in a canonical order."""
    selected = []
    for duel in results:
        if not isinstance(duel, dict):
            continue
        if duel.get("counted") is not True:
            continue
        role_type = duel.get("role_type")
        if not isinstance(role_type, str):
            continue
        side_a = duel.get("a")
        side_b = duel.get("b")
        if not isinstance(side_a, dict) or not isinstance(side_b, dict):
            continue
        date_text = duel.get("date")
        if not isinstance(date_text, str) or DATE_RE.fullmatch(date_text) is None:
            continue
        try:
            day = datetime.date.fromisoformat(date_text).isoformat()
        except ValueError:
            continue
        if day < start_text or day > end_text:
            continue
        outcome = duel.get("outcome")
        if outcome == "a":
            win = 1.0
        elif outcome == "b":
            win = 0.0
        elif outcome == "tie":
            win = 0.5
        else:
            continue
        key_a = side_key(side_a)
        key_b = side_key(side_b)
        if not all(isinstance(part, str) for part in key_a + key_b):
            continue
        if key_a == key_b:
            continue
        selected.append({
            "role_type": role_type,
            "a": key_a,
            "b": key_b,
            "win": win,
            "duel": duel,
        })
    selected.sort(key=lambda item: (
        item["role_type"],
        item["a"][0], item["a"][1],
        item["b"][0], item["b"][1],
        item["win"],
        json.dumps(item["duel"], sort_keys=True, ensure_ascii=True),
    ))
    return selected


def role_starts(model_keys, scores):
    present = [scores[key] for key in model_keys
               if key in scores and isinstance(scores[key], (int, float))
               and not isinstance(scores[key], bool)]
    if not present:
        return {key: 0.0 for key in model_keys}
    mean = sum(present) / len(present)
    variance = sum((item - mean) ** 2 for item in present) / len(present)
    spread = math.sqrt(variance)
    starts = {}
    for key in model_keys:
        if spread > 0.0 and key in scores:
            starts[key] = (scores[key] - mean) / spread
        else:
            starts[key] = 0.0
    return starts


def quantile(values, fraction):
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    position = fraction * (len(ordered) - 1)
    lower = int(math.floor(position))
    upper = int(math.ceil(position))
    if lower == upper:
        return ordered[lower]
    weight = position - lower
    return ordered[lower] * (1.0 - weight) + ordered[upper] * weight


def seed_from_date(export_text):
    digest = hashlib.sha256(export_text.encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big")


def seed_for_role(base_seed, role_type):
    digest = hashlib.sha256(
        ("%d:%s" % (base_seed, role_type)).encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big")


def collect_cost(selected, role_entries, tokens):
    """Count pass verdicts and sum tokens per entry from all selected
    duels, free and paid."""
    totals = {}
    for role_type, entry_map in role_entries.items():
        for entry_key in entry_map:
            totals[(role_type,) + entry_key] = {
                "accepted": 0,
                "input": 0,
                "output": 0,
                "missing": False,
            }
    for item in selected:
        role_type = item["role_type"]
        for name in ("a", "b"):
            side = item["duel"][name]
            key = (role_type,) + item[name]
            record = totals.get(key)
            if record is None:
                continue
            if side.get("verdict") == "pass":
                record["accepted"] += 1
            entry = side.get("tokens")
            if not (isinstance(entry, dict)
                    and type(entry.get("input")) is int
                    and type(entry.get("output")) is int):
                entry = None
                if tokens is not None and not item["duel"].get("history"):
                    entry = tokens.get(str(side.get("run_id")))
            if entry is None:
                record["missing"] = True
                continue
            record["input"] += entry["input"]
            record["output"] += entry["output"]
    result = {}
    for key, record in totals.items():
        if record["missing"]:
            tokens_in = None
            tokens_out = None
        else:
            tokens_in = record["input"]
            tokens_out = record["output"]
        result[key] = {
            "accepted": record["accepted"],
            "tokens_in": tokens_in,
            "tokens_out": tokens_out,
        }
    return result


def fit_ratings(results, export_date, batch_scores=None, seed=None, tokens=None,
                provisional_min=None):
    """Return the published rating entries for the counted duels in the window."""
    start_text, end_text = window_of(export_date)
    if batch_scores is None:
        batch_scores = {}
    selected = select_duels(results, start_text, end_text)

    by_role = {}
    for item in selected:
        by_role.setdefault(item["role_type"], []).append(item)

    role_entries = {}
    for role_type, items in by_role.items():
        keys = set()
        for item in items:
            keys.add(item["a"])
            keys.add(item["b"])
        ordered = sorted(keys)
        role_entries[role_type] = {key: index for index, key in enumerate(ordered)}

    cost_blocks = collect_cost(selected, role_entries, tokens)

    base_seed = seed_from_date(end_text) if seed is None else int(seed)

    output = []
    for role_type in sorted(role_entries):
        entry_map = role_entries[role_type]
        ordered = sorted(entry_map, key=lambda key: entry_map[key])
        size = len(ordered)
        model_keys = sorted({key[0] for key in ordered})
        starts_by_key = role_starts(model_keys, batch_scores)
        starts = [starts_by_key[key[0]] for key in ordered]

        duels = []
        counts = [0] * size
        opponents = [set() for _ in range(size)]
        for item in by_role[role_type]:
            left = entry_map[item["a"]]
            right = entry_map[item["b"]]
            duels.append((left, right, item["win"]))
            counts[left] += 1
            counts[right] += 1
            if left != right:
                opponents[left].add(right)
                opponents[right].add(left)

        point = fit_role(size, duels, starts)
        free_keys = set()
        for item in by_role[role_type]:
            for side in ("a", "b"):
                got = item["duel"].get(side, {})
                if got.get("free") is True and got.get("model_key") \
                        not in MODEL_ALIASES:
                    free_keys.add(item[side])

        full = {index for index in range(size)
                if counts[index] >= MIN_DUELS
                and len(opponents[index]) >= MIN_OPPONENTS}
        published = [index for index in range(size)
                     if index in full or (provisional_min is not None
                                          and counts[index] >= provisional_min)]
        rng = random.Random(seed_for_role(base_seed, role_type))
        samples = {index: [] for index in published}
        if published and duels:
            for _ in range(BOOTSTRAP_SAMPLES):
                resampled = [duels[rng.randrange(len(duels))]
                             for _ in range(len(duels))]
                estimate = fit_role(size, resampled, starts, init=point)
                for index in published:
                    samples[index].append(estimate[index])

        for index in published:
            key = ordered[index]
            rating = round3(point[index])
            values = samples[index]
            if values:
                low_value = round3(quantile(values, 0.025))
                high_value = round3(quantile(values, 0.975))
            else:
                low_value = rating
                high_value = rating
            low = min(low_value, rating)
            high = max(high_value, rating)
            cost_key = (role_type,) + key
            output.append({
                "model": {"key": key[0]},
                "effort": key[1],
                "role_type": role_type,
                "free": key in free_keys,
                "rating": rating,
                "low": low,
                "high": high,
                "duels": counts[index],
                "cost": cost_blocks[cost_key],
                "window": {"from": start_text, "to": end_text},
            })
            if provisional_min is not None:
                output[-1]["provisional"] = index not in full

    # The picker finds a rating by the model name of a route, so a pooled
    # entry goes out once more under each other name that the duels hold.
    names = {item["duel"][side]["model_key"]
             for item in selected for side in ("a", "b")}
    output += [dict(entry, model={"key": name}, alias_of=entry["model"]["key"])
               for entry in list(output)
               for name in sorted(names & set(MODEL_ALIASES))
               if MODEL_ALIASES[name] == entry["model"]["key"]]

    output.sort(key=lambda entry: (
        entry["role_type"], entry["model"]["key"], entry["effort"]))
    return output


def write_text_atomic(path, text):
    existing = None
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as handle:
                existing = handle.read()
        except OSError:
            existing = None
    if existing == text:
        return False
    parent = os.path.dirname(os.path.abspath(path))
    try:
        os.makedirs(parent, exist_ok=True)
    except OSError as exc:
        raise RatingsError("out: cannot make parent directory: %s" % exc)
    temp_path = None
    try:
        handle, temp_path = tempfile.mkstemp(
            dir=parent, prefix=".evidence-", suffix=".tmp")
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            stream.write(text)
        os.replace(temp_path, path)
        temp_path = None
    except OSError as exc:
        raise RatingsError("out: cannot write file: %s" % exc)
    finally:
        if temp_path is not None:
            try:
                os.remove(temp_path)
            except OSError:
                pass
    return True


def evidence_text(doc):
    try:
        return json.dumps(doc, indent=2, ensure_ascii=True, allow_nan=False) + "\n"
    except (TypeError, ValueError) as exc:
        raise RatingsError("evidence: cannot serialize strict JSON: %s" % exc)


def default_repo_root():
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def default_cost_db():
    override = os.environ.get("DUEL_RATINGS_COST_DB")
    if override is not None:
        return override
    home = os.environ.get("HOME") or os.path.expanduser("~")
    return os.path.join(
        home, ".local", "state", "ra-quota", "cost", "cost-order.sqlite")


def with_ratings(doc, ratings, window):
    """Place ratings and ratings_window as the exporter writes them."""
    ordered = {}
    placed = False
    for key, value in doc.items():
        if key == "ratings_window":
            continue
        if key == "ratings":
            ordered[key] = ratings
            ordered["ratings_window"] = window
            placed = True
        else:
            ordered[key] = value
    if not placed:
        ordered["ratings"] = ratings
        ordered["ratings_window"] = window
    return ordered


def cmd_publish(argv):
    parser = RatingsArgumentParser(prog="duel_ratings.py publish")
    parser.add_argument("--duel-results", default=None)
    parser.add_argument("--evidence", default=None)
    parser.add_argument("--tokens", default=None)
    parser.add_argument("--export-date", default=None)
    parser.add_argument("--history", action="append", default=None,
                        help="more duel results: a file or a folder")
    parser.add_argument("--out", default=None,
                        help="write here and leave the evidence file as it is")
    parser.add_argument("--role-types", default=None,
                        help="take each role type from this picker data file")
    parser.add_argument("--provisional-min", type=int, default=None)
    parser.add_argument("--local", action="store_true",
                        help="keep a local fit beside the published file")
    args = parse_cli(parser, argv)
    if args is None:
        return 2
    if args.local:
        args.out = args.out or os.path.join(LOCAL_STATE, "evidence-local.json")
        args.history = args.history or [os.path.join(LOCAL_STATE, "history")]
        args.role_types = args.role_types or LOCAL_ROLE_TYPES
        if args.provisional_min is None:
            args.provisional_min = LOCAL_PROVISIONAL_MIN
    home = os.environ.get("HOME") or os.path.expanduser("~")
    duel_path = args.duel_results if args.duel_results is not None else os.path.join(
        home, "Desktop", "advantage-pr", "measure", "reports", "duel-results.json")
    evidence_path = args.evidence if args.evidence is not None else os.path.join(
        default_repo_root(), "docs", "assets", "data", "evidence.json")
    out_path = os.path.expanduser(args.out) if args.out else evidence_path
    export_text = args.export_date if args.export_date is not None \
        else datetime.date.today().isoformat()
    try:
        day = parse_export_date(export_text)
        export_text = day.isoformat()
        duel_doc = load_duel_results(duel_path)
        evidence_doc = load_evidence(evidence_path)
        note = None
        if args.tokens is not None:
            tokens = load_tokens(args.tokens)
        else:
            tokens = None
            try:
                tokens = read_run_tokens(default_cost_db())
            except (RatingsError, OSError, sqlite3.Error) as exc:
                note = one_line(str(exc))
                tokens = None
        history = load_history(
            [os.path.expanduser(path) for path in args.history or []])
        rows = merge_results(duel_doc["results"], history)
        if args.role_types:
            rows = apply_role_types(rows, load_role_types(
                os.path.expanduser(args.role_types)))
        scores = batch_scores(evidence_doc)
        ratings = fit_ratings(
            rows, export_text, scores, tokens=tokens,
            provisional_min=args.provisional_min)
        start_text, end_text = window_of(export_text)
        window = {"from": start_text, "to": end_text}
        previous = evidence_doc
        published = list(evidence_doc.get("ratings") or [])
        if os.path.abspath(out_path) != os.path.abspath(evidence_path) \
                and os.path.exists(out_path):
            previous = load_evidence(out_path)
            published += previous.get("ratings") or []
        lost = history_loss(published, rows, ratings, window)
        if lost:
            raise RatingsError(
                "publish refused: this input drops duel history; add --history. "
                "%d entries, first: %s" % (len(lost), "; ".join(lost[:3])))
        doc = with_ratings(evidence_doc, ratings, window)
        if args.local:
            stamp_local(doc, previous)
        revision = next_revision(doc, previous)
        if revision is not None:
            doc["revision"] = revision
        write_text_atomic(out_path, evidence_text(doc))
        if note is not None:
            print(note, file=sys.stderr)
    except RatingsError as exc:
        print(one_line(str(exc)), file=sys.stderr)
        return 2
    except (OSError, ValueError, sqlite3.Error) as exc:
        print(one_line(str(exc)), file=sys.stderr)
        return 2
    except Exception as exc:  # noqa: BLE001 - fail closed, never a traceback
        print("duel_ratings: internal error: %s" % one_line(str(exc)),
              file=sys.stderr)
        return 1
    return 0


def read_run_tokens(db_path):
    """Run token sums from the cost-order database, read only."""
    if not os.path.exists(db_path):
        raise RatingsError("tokens: missing database %s" % db_path)
    if not os.path.isfile(db_path):
        raise RatingsError("tokens: not a regular file %s" % db_path)
    quoted = db_path.replace("%", "%25").replace("?", "%3F").replace("#", "%23")
    try:
        connection = sqlite3.connect("file:%s?mode=ro" % quoted, uri=True)
    except sqlite3.Error:
        raise RatingsError("tokens: cannot open database %s" % db_path)
    try:
        try:
            rows = connection.execute(
                "SELECT run_id, input, output FROM run_cost").fetchall()
        except sqlite3.Error:
            raise RatingsError("tokens: cannot read table run_cost")
    finally:
        connection.close()
    sums = {}
    for run_id, tokens_in, tokens_out in rows:
        if type(run_id) is not int:
            continue
        if tokens_in is None:
            tokens_in = 0
        if tokens_out is None:
            tokens_out = 0
        if type(tokens_in) is not int or type(tokens_out) is not int:
            continue
        key = str(run_id)
        record = sums.setdefault(key, {"input": 0, "output": 0})
        record["input"] += tokens_in
        record["output"] += tokens_out
    ordered = {}
    for key in sorted(sums, key=int):
        ordered[key] = sums[key]
    return ordered


def cmd_tokens(argv):
    parser = RatingsArgumentParser(prog="duel_ratings.py tokens")
    parser.add_argument("--out", required=True)
    parser.add_argument("--db", default=None)
    args = parse_cli(parser, argv)
    if args is None:
        return 2
    db_path = args.db if args.db is not None else default_cost_db()
    try:
        table = read_run_tokens(db_path)
        text = json.dumps(table, indent=2, ensure_ascii=True, allow_nan=False) + "\n"
        write_text_atomic(args.out, text)
    except RatingsError as exc:
        print(one_line(str(exc)), file=sys.stderr)
        return 2
    except (OSError, ValueError, sqlite3.Error) as exc:
        print(one_line(str(exc)), file=sys.stderr)
        return 2
    except Exception as exc:  # noqa: BLE001 - fail closed, never a traceback
        print("duel_ratings: internal error: %s" % one_line(str(exc)),
              file=sys.stderr)
        return 1
    return 0


def main(argv=None):
    args = sys.argv[1:] if argv is None else list(argv)
    if not args:
        print("duel_ratings: need a command: publish or tokens", file=sys.stderr)
        return 2
    if args[0] == "publish":
        return cmd_publish(args[1:])
    if args[0] == "tokens":
        return cmd_tokens(args[1:])
    print("duel_ratings: unknown command %s" % one_line(args[0]), file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
