#!/usr/bin/env bash
# Daily model schedule: follow harness/standing-routine.md. Read role evidence,
# watch catalogs, read real work, export evidence, and publish once.
# The selector lives in harness/daily-pick.ts. The job owns writes and publishes.
#
# The schedule uses harness/systemd/lending-desk-daily.timer with Persistent=false.
# The matching service is harness/systemd/lending-desk-daily.service.
# Do not install these units in this track.
# The timer runs every night at 01:00 local time. Each day is a UTC date.
# The job commits only docs/ and pushes main as a fast-forward (D16). A guard
# stop with zero runs still publishes the site data (D15). A pinned skip day
# still writes the day record and runs the watch, the export, and the
# publication; it exits 3, or 0 after a push (FR-25).
# Exit codes of a live run (D19): 0 for a full day with a passed push, 3 for a
# skip, and 1, 2, 130, or 143 for a failure. A live run sends one line to the
# PM at the end of the EXIT path (D17). A dry run sends nothing.
#
# Test seams: BENCH_RUNS_ROOT, BENCH_PRICING_PATH, BENCH_DAILY_DIR,
# BENCH_DAILY_DATE, BENCH_DAILY_GO_FREEZE_END (test seam; unset in a live run),
# BENCH_DAILY_CATALOG, BENCH_DAILY_SERVED,
# BENCH_DAILY_PUBLISH, BENCH_DAILY_LOCK, BENCH_DAILY_QUOTA_CMD,
# BENCH_DAILY_BATCH, BENCH_DAILY_POST, BENCH_DAILY_SELECT,
# BENCH_DAILY_NOTIFY_CMD, BENCH_DAILY_PM_CONFIG, BENCH_DAILY_CGROUP_FILE, and
# BENCH_DAILY_NOTIFY_LIVE, BENCH_DAILY_ROUTES_CONFIG,
# BENCH_DAILY_PLAN_STATUS_CMD, BENCH_DAILY_RA_QUOTA_BIN,
# BENCH_DAILY_CHECK_NOW, BENCH_DAILY_PLAN_MODE, BENCH_DAILY_OPENCODE_CONFIG,
# BENCH_DAILY_ROUTE_PREFLIGHT_TIMEOUT_S, and BENCH_DAILY_PROVIDER_PROBE_CMD.
# BENCH_DAILY_NOTIFY_CMD names an executable. The job
# runs it with the notice line as its only argument. Without it, the real send
# runs only in the timer unit (the cgroup file holds lending-desk-daily.service)
# or with BENCH_DAILY_NOTIFY_LIVE=1, which marks the line HAND (D20).
# BENCH_DAILY_RUNNER is retired and is never started. Dry runs write no day
# record and make no model call.
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
H="$ROOT/harness"
# shellcheck source=opencode-host.sh
source "$H/opencode-host.sh"

# ---- Toolchain -----------------------------------------------------------------
if ! command -v node >/dev/null 2>&1 || [ "$(command -v node)" = "/snap/bin/node" ]; then
  # shellcheck source=toolchain.sh
  source "$H/toolchain.sh"
fi

echo "DAILY START $(date -Is)"

DAY="${BENCH_DAILY_DATE:-$(date -u +%F)}"
# FR-10: do not start a Go batch before the freeze end date.
GO_FREEZE_END="${BENCH_DAILY_GO_FREEZE_END:-2026-12-18}"
DAYS_DIR="${BENCH_DAILY_DIR:-$ROOT/reports/daily}"
RUNS_ROOT="${BENCH_RUNS_ROOT:-$ROOT/runs}"
PRICING="${BENCH_PRICING_PATH:-$H/go-pricing.json}"
LOCK="${BENCH_DAILY_LOCK:-$ROOT/.tmp/weekly-cron.lock}"
BATCH="${BENCH_DAILY_BATCH:-$H/batch.sh}"
PUBLISH="${BENCH_DAILY_PUBLISH:-1}"
POST="${BENCH_DAILY_POST:-1}"
# The daily self-check is the logic meta suite by default (spec D9), the same
# as cron-weekly.sh. An explicit caller value stays.
export BENCH_SELFCHECK="${BENCH_SELFCHECK:-logic}"
export BENCH_WAIT_FOR_IDLE="${BENCH_WAIT_FOR_IDLE:-0}"
DRY_RUN=0
case " $* " in
  *" --dry-run "*) DRY_RUN=1 ;;
esac

# ---- Notice state (D17, D19) -----------------------------------------------------
# The EXIT path reads these values and sends one line for a live run. A dry run
# keeps exit 0 on a skip. A live skip exits 3.
LAST_FAIL=""
SKIP_REASON=""
PUSH_DONE=0
PUSH_OLD=""
PUSH_NEW=""
PUSH_COMMITS=0
N_RUNS=0
SKIP_RC=3
if [ "$DRY_RUN" = "1" ]; then SKIP_RC=0; fi

# ---- Catch-up state (D22, D25, D26, D27) -----------------------------------------
# The D26 pick list is active only when the price table declares its minimum.
# Otherwise the job keeps the single-model flow and the notice fields of
# Phase 6, so the older tests stay byte-for-byte.
LIST_MODE=0
PLAN_MODE=0
PLAN_NOW=""
MODEL=""
ROUTE=""
PLAN=""
PICK_REASON=""
NEW_FLAG="no"
BOARD=""
BOARD_NEW=0
DUE=0
LOCAL_DATE=""
EXCLUDED=""
EXCLUDED_ROUTES=""
SKIP_PLANS=""
MODELS_RAN=0
MODEL_FAULT=0
HARNESS_FAIL=0
FAULT_REASON=""
CYCLE="ok"
CYCLE_SCORED=0
CYCLE_ARTIFACTS=0
# FR-25: 1 on a pinned skip day; the job then refreshes the evidence file.
SKIP_DAY=0
NOTICE_SENT=0
PREFLIGHT_FAULT=0
# The ingest runs at most once per live job, before the first publish commit.
INGEST_DONE=0
WATCH_EXPORT_DONE=0
INGEST_PUBLISH=0
PUBLISH_SCAN=""
PUB_WT=""
DATA_BACKUP=""
# Only these generated paths may enter a publish commit.
PUBLISH_ALLOW=(
  "docs/assets/data/benchmark.json"
  "docs/assets/data/tracks.json"
  "docs/assets/data/bugfix.json"
  "docs/assets/data/real-work.json"
  "docs/assets/data/model-guide.json"
  "docs/assets/data/review.json"
  "docs/assets/data/evidence.json"
)
# The ingest-generated subset is dropped when the ingest is skipped.
INGEST_ALLOW=(
  "docs/assets/data/real-work.json"
  "docs/assets/data/model-guide.json"
  "docs/assets/data/review.json"
)
PRIVATE_DIR="${MODEL_GUIDE_PRIVATE_DIR:-$HOME/.local/share/lending-desk-bench/model-guide}"
LAST_START="${BENCH_DAILY_LAST_START:-20:00}"
MAX_MODELS="${BENCH_DAILY_MAX_MODELS:-12}"

# The publication worktree holds one commit on top of origin/main. Remove it on
# every exit path so a failed job leaves no branch or worktree behind.
publication_worktree_remove() {
  if [ -n "$PUB_WT" ]; then
    git -C "$ROOT" worktree remove --force "$PUB_WT" 2>/dev/null || rm -rf -- "$PUB_WT"
    PUB_WT=""
  fi
}

publication_worktree_reconcile() {
  local line worktrees
  if ! git -C "$ROOT" worktree prune; then
    echo "publish: worktree prune failed" >&2
    return 1
  fi
  if ! worktrees="$(git -C "$ROOT" worktree list --porcelain)"; then
    echo "publish: worktree list failed" >&2
    return 1
  fi
  while IFS= read -r line; do
    if [ "$line" = "worktree $PUBLISH_DIR" ]; then
      if ! git -C "$ROOT" worktree remove --force "$PUBLISH_DIR"; then
        echo "publish: stale worktree removal failed" >&2
        return 1
      fi
      break
    fi
  done <<< "$worktrees"
  if { [ -e "$PUBLISH_DIR" ] || [ -L "$PUBLISH_DIR" ]; } && ! rm -rf -- "$PUBLISH_DIR"; then
    echo "publish: stale publication directory removal failed" >&2
    return 1
  fi
  return 0
}

# A failure line. The notice of a failed run quotes the last one.
daily_fail() {
  LAST_FAIL="$1"
  echo "DAILY FAIL $1" >&2
}

# The ISO week token of the day. Run ids and the selection carry this token.
WEEK="$(node -e '
const d = new Date(process.argv[1] + "T00:00:00Z");
if (Number.isNaN(d.getTime())) process.exit(1);
const day = d.getUTCDay() || 7;
d.setUTCDate(d.getUTCDate() + 4 - day);
const start = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
const week = Math.ceil(((d.getTime() - start.getTime()) / 86400000 + 1) / 7);
process.stdout.write(d.getUTCFullYear() + "w" + String(week).padStart(2, "0"));
' "$DAY")" || {
  daily_fail "toolchain: invalid date $DAY"
  exit 2
}
export WEEK

TMP_DIR="$ROOT/.tmp"
mkdir -p "$TMP_DIR"
PUBLISH_DIR="$TMP_DIR/daily-publication"
PUBLISH_DIFF="$TMP_DIR/daily-publish-diff-$$"
PICK_OUT="$TMP_DIR/daily-pick-$$"
PLAN_STATUS_FILE="$TMP_DIR/daily-plan-status-$$"
PROVIDER_READINESS_FILE="$TMP_DIR/daily-provider-readiness-$$"
RUNLIST_OUT="$TMP_DIR/daily-runlist-$$"
CATALOG_TMP="$TMP_DIR/daily-catalog-$$"
WATCH_TMP="$TMP_DIR/daily-watch-$$"
WATCH_CATALOG_TMP="$TMP_DIR/daily-watch-catalog-$$"
SERVED_TMP="$TMP_DIR/daily-served-$$"
MSG_FILE="$TMP_DIR/daily-commit-msg-$$"
RECORD_TMP="$DAYS_DIR/.daily-record-$$"
SELFCHECK_MARKER="$TMP_DIR/selfcheck-pass-$WEEK-$$"

# The notice of D17. A live run sends one line: PUBLISH for exit 0 after a
# push, SKIP for exit 3, and FAIL for every other non-zero exit. The line holds
# only the labels of this job, never a credential or command output. A failed
# send prints a short reason and never changes the exit status. The gate of D20
# comes before the real send: the seam first, then the VITEST rule, then the
# timer unit or the live flag.
daily_notify() {
  local rc="$1" line="" reason="" rows="$N_RUNS" pm="" pm_config="" cgroup_file="" send_rc=0 fields=""
  if [ "$DRY_RUN" = "1" ]; then return 0; fi
  if [ "$NOTICE_SENT" = "1" ]; then return 0; fi
  # D25: the PUBLISH and SKIP lines end with the model, the new flag, the board
  # length read again after the export, and the due count. The FAIL line ends
  # with the model. The list mode appends them; Phase 6 lines stay as they were.
  if [ "$LIST_MODE" = "1" ]; then
    BOARD_NEW="$(board_count "$BOARD")"
    fields=""
    if [ -n "${ROUTE:-}" ]; then fields=" route=$ROUTE"; fi
    if [ -n "${PLAN:-}" ]; then fields+=" plan=$PLAN"; fi
    fields+=" model=${MODEL:-none} new=$NEW_FLAG board=$BOARD_NEW due=$DUE"
    case "$PICK_REASON" in
      widen|retest) fields+=" reason=$PICK_REASON" ;;
    esac
  fi
  if [ "$rc" -eq 0 ] && [ "$PUSH_DONE" = "1" ]; then
    line="lending-desk-daily PUBLISH $DAY $PUSH_NEW range=$PUSH_OLD..$PUSH_NEW commits=$PUSH_COMMITS rows=$rows$fields"
  elif [ "$rc" -eq 3 ] && [ -n "$SKIP_REASON" ]; then
    if [ "$PUSH_DONE" = "1" ]; then
      line="lending-desk-daily SKIP $DAY exit=3: $SKIP_REASON; publish=$PUSH_NEW range=$PUSH_OLD..$PUSH_NEW commits=$PUSH_COMMITS rows=$rows$fields"
    else
      line="lending-desk-daily SKIP $DAY exit=3: $SKIP_REASON; publish=none rows=$rows$fields"
    fi
  elif [ "$rc" -ne 0 ]; then
    reason="${LAST_FAIL:-no DAILY FAIL line}"
    if [ "$LIST_MODE" = "1" ]; then
      line="lending-desk-daily FAIL $DAY exit=$rc: ${reason:0:150} log=reports/cron-daily.log model=${MODEL:-none}"
    else
      line="lending-desk-daily FAIL $DAY exit=$rc: ${reason:0:150} log=reports/cron-daily.log"
    fi
  else
    return 0
  fi
  line="${line:0:300}"
  local last_skip="$DAYS_DIR/last-skip" skip=""
  if [ "$rc" -eq 3 ] && [ -n "$SKIP_REASON" ]; then
    # A reason with live numbers is the same reason on the next night.
    skip="$(printf '%s' "$SKIP_REASON" | tr -d '0-9.')"
    if [ -f "$last_skip" ] && [ "$(cat "$last_skip")" = "$skip" ]; then
      echo "DAILY NOTIFY skipped: same reason"
      return 0
    fi
  else
    rm -f "$last_skip"
  fi
  if [ -n "${BENCH_DAILY_NOTIFY_CMD:-}" ]; then
    echo "DAILY NOTIFY $line"
    "$BENCH_DAILY_NOTIFY_CMD" "$line" >/dev/null 2>&1 || send_rc=$?
    if [ "$send_rc" -eq 0 ] && [ -n "$skip" ]; then mkdir -p "$DAYS_DIR" && printf '%s\n' "$skip" > "$last_skip"; fi
    if [ "$send_rc" -ne 0 ]; then echo "DAILY NOTIFY failed: the notice command exited $send_rc"; fi
    return 0
  fi
  if [ -n "${VITEST:-}" ]; then
    echo "DAILY NOTIFY skipped: test"
    return 0
  fi
  # The real send needs the timer unit or the live flag (D20). An agent shell
  # inherits INVOCATION_ID, so only the cgroup shows the timer unit. A line
  # that the live flag sends from outside the unit says HAND.
  cgroup_file="${BENCH_DAILY_CGROUP_FILE:-/proc/self/cgroup}"
  if [ -f "$cgroup_file" ] && grep -qF "/lending-desk-daily.service" "$cgroup_file" 2>/dev/null; then
    :
  elif [ "${BENCH_DAILY_NOTIFY_LIVE:-}" = "1" ]; then
    line="lending-desk-daily HAND ${line#lending-desk-daily }"
    line="${line:0:300}"
  else
    echo "DAILY NOTIFY skipped: not the timer unit"
    return 0
  fi
  echo "DAILY NOTIFY $line"
  pm_config="${BENCH_DAILY_PM_CONFIG:-$HOME/.config/ra-slots/config.json}"
  if [ ! -f "$pm_config" ]; then
    echo "DAILY NOTIFY failed: no PM config file"
    return 0
  fi
  pm="$(node -e '
try {
  const c = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
  if (typeof c.pmSession === "string") process.stdout.write(c.pmSession);
} catch {}
' "$pm_config" 2>/dev/null)"
  if [ -z "$pm" ]; then
    echo "DAILY NOTIFY failed: no pmSession in the PM config"
    return 0
  fi
  timeout 30 openchamber session send --session "$pm" --dir "$HOME/Desktop/advantage-pr" --prompt "$line" >/dev/null 2>&1 || send_rc=$?
  if [ "$send_rc" -eq 124 ]; then
    echo "DAILY NOTIFY failed: the send timed out"
  elif [ "$send_rc" -ne 0 ]; then
    echo "DAILY NOTIFY failed: openchamber exited $send_rc"
  elif [ -n "$skip" ]; then
    mkdir -p "$DAYS_DIR" && printf '%s\n' "$skip" > "$last_skip"
  fi
  return 0
}

# The EXIT path. The notice goes last, after the OpenCode job folder cleanup,
# so a signal stop sends its line too.
daily_exit() {
  local rc=$?
  rm -f "$PICK_OUT" "$PLAN_STATUS_FILE" "$PROVIDER_READINESS_FILE" "$RUNLIST_OUT" "$CATALOG_TMP" "$SERVED_TMP" "$MSG_FILE" "$RECORD_TMP" "$SELFCHECK_MARKER" "$PUBLISH_DIFF" 2>/dev/null
rm -rf "$PUBLISH_SCAN"
if [ -n "$DATA_BACKUP" ]; then rm -rf "$DATA_BACKUP" 2>/dev/null; fi
  publication_worktree_remove
  opencode_host_cleanup
  daily_notify "$rc"
}
trap daily_exit EXIT

# The publication starts on a detached worktree of origin/main. Local history,
# local commits and other staged files never enter the outgoing range.
publication_worktree_add() {
  local base="$1"
  PUB_WT="$PUBLISH_DIR"
  git worktree add -q --detach "$PUB_WT" "$base"
}

# Copy only the allowlisted generated files into the worktree, then stage them.
publication_build() {
  local base="$1" rel dest
  if ! git -C "$PUB_WT" reset -q --hard "$base"; then return 1; fi
  for rel in "${PUBLISH_PATHS[@]}"; do
    # A path that does not exist in the work tree is not a publish candidate.
    if [ ! -f "$ROOT/$rel" ]; then continue; fi
    dest="$PUB_WT/$rel"
    if ! mkdir -p "${dest%/*}"; then return 1; fi
    if ! cp -- "$ROOT/$rel" "$dest"; then return 1; fi
  done
  git -C "$PUB_WT" add -- "${PUBLISH_PATHS[@]}"
}

publication_diff_paths() {
  local base="$1" commit="$2"
  if ! git -C "$PUB_WT" diff --no-renames "$base".."$commit" --name-only -z > "$PUBLISH_DIFF"; then
    echo "publish: outgoing diff failed" >&2
    return 1
  fi
  return 0
}

publication_load_paths() {
  local size nul
  PUBLISH_PATHS_LIST=()
  if ! size=$(wc -c < "$PUBLISH_DIFF"); then return 1; fi
  if ! mapfile -d '' -t PUBLISH_PATHS_LIST < "$PUBLISH_DIFF"; then return 1; fi
  if ! nul=$(tr -cd '\0' < "$PUBLISH_DIFF" | wc -c); then return 1; fi
  if [ "$nul" -ne "${#PUBLISH_PATHS_LIST[@]}" ]; then return 1; fi
  return 0
}

# Print the paths of one publish, one path for each line. The benchmark paths
# stay in the set when the ingest is skipped: the daily job rebuilds the bugfix
# data. The ingest paths join only when INGEST_PUBLISH is 1. The job publishes
# data files only: no HTML page is on the allowlist.
# An argument of 0 or 1 replaces INGEST_PUBLISH. Run it in the repository root.
publication_path_set() {
  local with_ingest="${1:-$INGEST_PUBLISH}" rel ing drop
  for rel in "${PUBLISH_ALLOW[@]}"; do
    drop=0
    for ing in "${INGEST_ALLOW[@]}"; do
      if [ "$rel" = "$ing" ]; then drop=1; break; fi
    done
    if [ "$drop" -eq 0 ] && [ -e "$rel" ]; then printf '%s\n' "$rel"; fi
  done
  if [ "$with_ingest" -eq 1 ]; then
    for rel in "${INGEST_ALLOW[@]}"; do
      if [ -e "$rel" ]; then printf '%s\n' "$rel"; fi
    done
  fi
}

# True when every changed path of the one outgoing commit is allowlisted.
publication_paths_allowed() {
  local base="$1" commit="$2" path allow
  if ! publication_diff_paths "$base" "$commit"; then return 1; fi
  if ! publication_load_paths; then
    echo "publish: path list read failed" >&2
    return 1
  fi
  for path in "${PUBLISH_PATHS_LIST[@]}"; do
    [ -z "$path" ] && continue
    for allow in "${PUBLISH_ALLOW[@]}"; do
      if [ "$path" = "$allow" ]; then continue 2; fi
    done
    echo "publish: path outside the allowlist: $path" >&2
    return 1
  done
  return 0
}

# Build one candidate folder from the complete outgoing diff. The throwaway
# branch holds one commit, so this set is the staged diff and the full outgoing
# range from origin/main. Every changed path and its full content are scanned.
publication_candidate() {
  local base="$1" commit="$2" path
  if ! publication_diff_paths "$base" "$commit"; then return 1; fi
  if ! publication_load_paths; then
    echo "publish: path list read failed" >&2
    return 1
  fi
  if ! rm -rf "$PUBLISH_SCAN"; then return 1; fi
  if ! PUBLISH_SCAN="$(mktemp -d "$TMP_DIR/daily-publish-scan-XXXXXX")"; then return 1; fi
  for path in "${PUBLISH_PATHS_LIST[@]}"; do
    [ -z "$path" ] && continue
    if ! mkdir -p "$PUBLISH_SCAN/${path%/*}"; then return 1; fi
    if ! git -C "$PUB_WT" show "$commit:$path" > "$PUBLISH_SCAN/$path"; then
      echo "publish: candidate blob failed: $path" >&2
      return 1
    fi
  done
  return 0
}

# Scan the complete candidate before the push. A missing tool refuses the push.
publication_scan() {
  local base="$1" commit="$2" out rc first
  if ! publication_candidate "$base" "$commit"; then return 1; fi
  if [ ! -f "$H/model-guide/leak-check.ts" ]; then
    echo "publish: leak check unavailable" >&2
    return 1
  fi
  out="$(cd "$H" && npx tsx model-guide/leak-check.ts \
    --private "$PRIVATE_DIR" --repo "$PUBLISH_SCAN" 2>/dev/null)"
  rc=$?
  if [ "$rc" -ne 0 ]; then
    first="${out%%$'\n'*}"
    echo "publish: leak ${first##*: }" >&2
    return 3
  fi
  return 0
}

publication_keep() {
  local published="$PUBLISH_SCAN/published" name path files
  mkdir -p "$published" || return 1
  files="$(git ls-tree --name-only "$PUBLISH_BASE" -- docs/assets/data/)" || return 1
  for name in benchmark tracks bugfix evidence real-work review model-guide; do
    path="docs/assets/data/$name.json"
    if grep -Fxq "$path" <<< "$files"; then
      git show "$PUBLISH_BASE:$path" > "$published/$name.json" || return 1
    fi
  done
  python3 "$H/check-kept.py" "$published" "$PUB_WT/docs/assets/data" --runs "$RUNS_ROOT"
}

publication_prepare() {
  local rc
  if ! publication_build "$PUBLISH_BASE"; then return 1; fi
  git -C "$PUB_WT" diff --cached --quiet -- "${PUBLISH_PATHS[@]}"
  rc=$?
  if [ "$rc" -eq 0 ]; then return 2; fi
  if [ "$rc" -ne 1 ]; then return 1; fi
  if ! git -C "$PUB_WT" commit -q -F "$MSG_FILE" -- "${PUBLISH_PATHS[@]}"; then
    return 1
  fi
  if ! DOCS_SHA="$(git -C "$PUB_WT" rev-parse HEAD)"; then return 1; fi
  publication_paths_allowed "$PUBLISH_BASE" "$DOCS_SHA"
  rc=$?
  if [ "$rc" -ne 0 ]; then return "$rc"; fi
  publication_scan "$PUBLISH_BASE" "$DOCS_SHA"
  rc=$?
  if [ "$rc" -ne 0 ]; then return "$rc"; fi
  publication_keep || return 4
  return 0
}

publish_none_exit() {
  echo "DAILY PUBLISH none"
  if [ -z "$SKIP_REASON" ]; then SKIP_REASON="no docs change"; fi
  if [ "$LIST_MODE" = "1" ]; then send_notice 3; fi
  echo "DAILY END $(date -Is)"
  exit 3
}

restore_data_backup() {
  [ -n "$DATA_BACKUP" ] || return 0
  local name
  for name in benchmark tracks bugfix evidence real-work review model-guide; do
    if [ -f "$DATA_BACKUP/$name.json" ]; then
      mkdir -p "$ROOT/docs/assets/data" || return 1
      cp -p -- "$DATA_BACKUP/$name.json" "$ROOT/docs/assets/data/$name.json" || return 1
    fi
  done
  return 0
}

data_export_safe() {
  node -e '
const fs = require("node:fs");
const path = require("node:path");
const backup = process.argv[1];
const root = process.argv[2];
const previousPath = path.join(backup, "benchmark.json");
if (!fs.existsSync(previousPath)) process.exit(0);
let previous;
try { previous = JSON.parse(fs.readFileSync(previousPath, "utf8")); } catch { process.exit(0); }
const hasSite = (doc) => Boolean(doc && (
  (Array.isArray(doc.models) && doc.models.length > 0)
  || (doc.history && Array.isArray(doc.history.models) && doc.history.models.length > 0)
  || (doc.tracks && Object.values(doc.tracks).some((track) => track && Array.isArray(track.models) && track.models.length > 0))
));
if (!hasSite(previous)) process.exit(0);
const currentPath = path.join(root, "docs/assets/data/benchmark.json");
let current = null;
try { current = JSON.parse(fs.readFileSync(currentPath, "utf8")); } catch { process.exit(1); }
if (!current) process.exit(1);
const previousModels = Array.isArray(previous.models) ? previous.models.length : 0;
const currentModels = Array.isArray(current.models) ? current.models.length : 0;
const previousHistory = previous.history && Array.isArray(previous.history.models) ? previous.history.models.length : 0;
const currentHistory = current.history && Array.isArray(current.history.models) ? current.history.models.length : 0;
if (previousModels > 0 && currentModels === 0) process.exit(1);
if (previousHistory > 0 && currentHistory === 0) process.exit(1);
if (!hasSite(current)) process.exit(1);
process.exit(0);
' "$1" "$ROOT"
}

classify_model_cycle() {
  node -e '
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const idsPath = process.argv[1];
const runsRoot = process.argv[2];
const runnerExit = Number(process.argv[3]);
let ids = [];
try { ids = JSON.parse(fs.readFileSync(idsPath, "utf8")); } catch { ids = []; }

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const modelReasons = new Map([
  ["agent emitted no output tokens", "agent emitted no output tokens"],
  ["agent produced no changes", "agent produced no changes"],
  ["candidate violates the filesystem contract", "candidate filesystem contract failed"],
  ["candidate filesystem contract failed", "candidate filesystem contract failed"],
]);

function modelBaseReason(reason) {
  if (modelReasons.has(reason)) return modelReasons.get(reason);
  if (reason.startsWith("candidate filesystem contract: ")) return "candidate filesystem contract failed";
  return null;
}

function readArtifactText(file) {
  try {
    const bytes = fs.readFileSync(file);
    const gzipped = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    if (file.endsWith(".gz") || gzipped) {
      try { return { text: zlib.gunzipSync(bytes).toString("utf8"), corrupt: false }; }
      catch { return { text: null, corrupt: true }; }
    }
    return { text: bytes.toString("utf8"), corrupt: false };
  } catch {
    return { text: null, corrupt: true };
  }
}

const errorKeys = new Set([
  "error", "errormessage", "error_message", "errorname", "error_name",
  "errordata", "error_data", "errorreason", "error_reason", "cause",
  "exception", "failure", "failurereason", "failure_reason",
]);

function collectErrorStrings(value, context, out, depth) {
  if (depth > 16) return;
  if (Array.isArray(value)) {
    for (const item of value) collectErrorStrings(item, context, out, depth + 1);
    return;
  }
  if (!isRecord(value)) return;
  const typeValue = typeof value.type === "string" ? value.type.toLowerCase() : "";
  const reasonValue = typeof value.reason === "string" ? value.reason.toLowerCase() : "";
  const nameValue = typeof value.name === "string" ? value.name.toLowerCase() : "";
  const outcomeValue = typeof value.outcome === "string" ? value.outcome.toLowerCase() : "";
  const isError = context
    || typeValue.includes("error") || typeValue.includes("fail")
    || reasonValue === "error" || reasonValue === "timeout" || reasonValue === "aborted"
    || nameValue.includes("error") || nameValue.includes("timeout") || nameValue.includes("limit")
    || outcomeValue === "error" || outcomeValue === "failed" || outcomeValue === "timeout"
    || outcomeValue === "aborted" || outcomeValue === "cancelled" || outcomeValue === "canceled"
    || outcomeValue === "interrupted";
  for (const [key, entryValue] of Object.entries(value)) {
    const lower = key.toLowerCase();
    const errorKey = errorKeys.has(lower);
    if (typeof entryValue === "string") {
      if (errorKey || isError) out.push(entryValue);
    } else if (typeof entryValue === "number") {
      if ((errorKey || isError) && /status|code/i.test(lower)) out.push(String(entryValue));
    } else if (entryValue && typeof entryValue === "object") {
      collectErrorStrings(entryValue, isError || errorKey, out, depth + 1);
    }
  }
}

function classifyKnown(texts) {
  const joined = texts.join("\n");
  if (!joined.trim()) return null;
  if (/free[\s_-]*(?:model|tier|usage|plan)?[\s_-]*(?:limit|quota|cap|exhaust|remain)|(?:limit|quota|cap)[^\n]{0,40}\bfree\b|\bfree\b[^\n]{0,60}\b(?:limit|quota|exceeded|cap|remaining)\b/i.test(joined)) {
    return "free limit";
  }
  if (/\brate[\s_-]*limit\b|\b429\b|too many requests|secondary rate limit|throttl|requests? per (?:minute|second|hour)|(?:usage|request|daily|weekly|monthly)[\s_-]*limit\b|limit (?:reached|exceeded)|quota (?:reached|exceeded)|exceeded (?:your|the) (?:limit|quota)/i.test(joined)) {
    return "rate limit";
  }
  if (/\btime(?:d)?[\s_-]*out\b|\btimeout\b|etimedout|deadline exceeded|time limit|messageabortederror|\babort(?:ed|ing)?\b|\bcancel(?:led|ed)?\b|\binterrupted\b/i.test(joined)) {
    return "timeout";
  }
  if (/\bmodel\b[^\n]{0,60}(?:not found|unavailable|does not exist|unknown|disabled|unsupported|deprecated)|unknown model|provider error|service unavailable|internal server error|bad gateway|\b50[0-9]\b|overloaded|\bapi error\b/i.test(joined)) {
    return "provider error";
  }
  return null;
}

function addTextCategories(found, texts, allowGeneric) {
  const category = classifyKnown(texts);
  if (category !== null) found.add(category);
  else if (allowGeneric && texts.some((text) => text.trim() !== "")) found.add("provider error");
}

function scanSessionStream(file, found) {
  const read = readArtifactText(file);
  if (read.corrupt) return true;
  const text = read.text;
  const finalNewline = text.endsWith("\n") || text.endsWith("\r");
  const lines = text.split(/\r?\n/);
  let corrupt = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) continue;
    let event;
    try { event = JSON.parse(line); } catch {
      const trailing = lines.slice(index + 1).every((rest) => !rest.trim());
      if (trailing && !finalNewline) continue;
      corrupt = true;
      continue;
    }
    if (!isRecord(event)) {
      corrupt = true;
      continue;
    }
    const texts = [];
    collectErrorStrings(event, false, texts, 0);
    addTextCategories(found, texts, true);
  }
  return corrupt;
}

function scanSessionExport(file, found) {
  const read = readArtifactText(file);
  if (read.corrupt) return true;
  let doc;
  try { doc = JSON.parse(read.text); } catch { return true; }
  if (!isRecord(doc)) return true;
  const texts = [];
  if (isRecord(doc.info)) {
    if (typeof doc.info.outcome === "string" && doc.info.outcome.trim() !== "") {
      const outcome = doc.info.outcome.trim().toLowerCase();
      if (!["completed", "complete", "ok", "success"].includes(outcome)) texts.push(doc.info.outcome);
    }
    collectErrorStrings(doc.info, false, texts, 0);
  }
  collectErrorStrings(doc.messages, false, texts, 0);
  addTextCategories(found, texts, true);
  return false;
}

function scanRunSession(artifactsDir) {
  const found = new Set();
  let corrupt = false;
  const errPath = path.join(artifactsDir, "session.err");
  if (fs.existsSync(errPath)) {
    const read = readArtifactText(errPath);
    if (read.corrupt) corrupt = true;
    else {
      const category = classifyKnown([read.text]);
      if (category !== null) found.add(category);
    }
  }
  for (const name of ["session.json", "session.json.gz"]) {
    const file = path.join(artifactsDir, name);
    if (!fs.existsSync(file)) continue;
    if (scanSessionStream(file, found)) corrupt = true;
    break;
  }
  const exportDir = path.join(artifactsDir, "executor");
  for (const name of ["session-export.json", "session-export.json.gz"]) {
    const file = path.join(exportDir, name);
    if (!fs.existsSync(file)) continue;
    if (scanSessionExport(file, found)) corrupt = true;
    break;
  }
  return { found, corrupt };
}

let scored = 0;
let artifacts = 0;
let scoreFiles = 0;
let positiveRuns = 0;
let corrupt = false;
let indeterminate = false;
const categories = new Set();
const baseReasons = [];
for (const id of Array.isArray(ids) ? ids : []) {
  if (typeof id !== "string" || id.includes("/") || id.includes("\\") || id.includes("..")) continue;
  const artifactsDir = path.join(runsRoot, id, "artifacts");
  if (!fs.existsSync(path.join(artifactsDir, "provenance.json"))) continue;
  artifacts += 1;
  const scorePath = path.join(artifactsDir, "score.json");
  if (!fs.existsSync(scorePath)) {
    corrupt = true;
    continue;
  }
  scoreFiles += 1;
  let score = null;
  let readText = null;
  try { readText = fs.readFileSync(scorePath, "utf8"); } catch { corrupt = true; continue; }
  try { score = JSON.parse(readText); } catch { corrupt = true; continue; }
  if (!isRecord(score) || typeof score.valid !== "boolean") {
    corrupt = true;
    continue;
  }
  if (score.valid === true) {
    if (typeof score.total === "number" && Number.isFinite(score.total)) scored += 1;
    else corrupt = true;
    continue;
  }
  let reasons = [];
  if (Object.hasOwn(score, "invalid_reasons")) {
    if (!Array.isArray(score.invalid_reasons) || !score.invalid_reasons.every((item) => typeof item === "string")) {
      corrupt = true;
      continue;
    }
    reasons = score.invalid_reasons.filter((item) => item !== "");
  } else if (typeof score.invalid === "string" && score.invalid !== "") {
    reasons = [score.invalid];
  } else {
    corrupt = true;
    continue;
  }
  if (reasons.length === 0) {
    corrupt = true;
    continue;
  }
  const runBaseReasons = [];
  let unknown = false;
  for (const reason of reasons) {
    const mapped = modelBaseReason(reason);
    if (mapped === null) unknown = true;
    else runBaseReasons.push(mapped);
  }
  const session = scanRunSession(artifactsDir);
  if (session.corrupt) corrupt = true;
  const runCategories = new Set(session.found);
  if (score.agent_exit === 124) runCategories.add("timeout");
  if (runCategories.size > 0) {
    for (const category of runCategories) categories.add(category);
    positiveRuns += 1;
  } else if (unknown) {
    indeterminate = true;
  } else {
    for (const reason of runBaseReasons) baseReasons.push(reason);
    positiveRuns += 1;
  }
}
let cycle = "no-artifacts";
if (scored > 0) cycle = "scored";
else if (artifacts === 0) cycle = "no-artifacts";
else if (scoreFiles === 0) cycle = runnerExit !== 0 ? "harness" : "no-score";
else if (corrupt || indeterminate || positiveRuns !== artifacts) cycle = "harness";
else if (positiveRuns > 0) cycle = "fault";
else cycle = "harness";
let reason = "";
if (cycle === "fault") {
  for (const category of ["free limit", "rate limit", "timeout", "provider error"]) {
    if (categories.has(category)) { reason = category; break; }
  }
  if (reason === "" && baseReasons.length > 0) reason = baseReasons[0];
  if (reason === "") reason = "model failure";
}
process.stdout.write([cycle, String(scored), String(artifacts), reason].join("\t") + "\n");
' "$1" "$2" "$3"
}
# ---- Night rule helpers (D22, D26) ----------------------------------------------
# The board length: the length of `models` in the board file. A missing board
# counts as zero, as does a board without a models array.
board_count() {
  node -e '
const fs = require("node:fs");
try {
  const b = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const models = Array.isArray(b && b.models) ? b.models : [];
  process.stdout.write(String(models.length));
} catch { process.stdout.write("0"); }
' "$1"
}

# The local date at job start, and whether it is a Wednesday or a Sunday.
run_day_of() {
  node -e '
const d = new Date(process.argv[1] + "T00:00:00Z");
if (Number.isNaN(d.getTime())) process.exit(1);
const day = d.getUTCDay();
process.stdout.write(day === 0 || day === 3 ? "yes" : "no");
' "$1"
}

# DUE = 4 plus the number of Wednesdays and Sundays after 2026-10-25, up to and
# including the local date.
due_count() {
  node -e '
const fs = require("node:fs");
const end = new Date(process.argv[1] + "T00:00:00Z");
if (Number.isNaN(end.getTime())) process.exit(1);
const day = new Date(Date.UTC(2026, 9, 25));
let count = 0;
for (;;) {
  day.setUTCDate(day.getUTCDate() + 1);
  if (day > end) break;
  const weekday = day.getUTCDay();
  if (weekday === 0 || weekday === 3) count += 1;
}
process.stdout.write(String(4 + count));
' "$1"
}

# D26: a model is on the pick list when `requests_unlimited` is true or
# `requests_per_month` is more than the table minimum, and it holds no
# `superseded_by`.
model_on_list() {
  node -e '
const fs = require("node:fs");
const p = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const spec = (p.models || {})[process.argv[2]];
if (!spec || typeof spec !== "object") process.exit(0);
if (spec.superseded_by) process.exit(1);
if (spec.requests_unlimited === true) process.exit(0);
const min = p.pick_min_requests_per_month;
const rpm = spec.requests_per_month;
process.exit(typeof min === "number" && Number.isFinite(min) && typeof rpm === "number" && rpm > min ? 0 : 1);
' "$PRICING" "$1"
}

# One notice per model cycle (D27). The send consumes the notice state, so the
# EXIT path does not repeat the line of a finished model.
send_notice() {
  local rc="$1"
  NOTICE_SENT=0
  daily_notify "$rc"
  NOTICE_SENT=1
  PUSH_DONE=0
  PUSH_OLD=""
  PUSH_NEW=""
  PUSH_COMMITS=0
  N_RUNS=0
  SKIP_REASON=""
  LAST_FAIL=""
}

# The model cycle ended. A MAX_MODELS stop ends the job with the D27 line.
after_model() {
  MODELS_RAN=$((MODELS_RAN + 1))
  if [ -n "$MODEL" ]; then EXCLUDED="${EXCLUDED:+$EXCLUDED,}$MODEL"; fi
  if [ -n "$ROUTE" ]; then EXCLUDED_ROUTES="${EXCLUDED_ROUTES:+$EXCLUDED_ROUTES,}$ROUTE"; fi
  if [ "$LIST_MODE" = "1" ] && [ "$MODELS_RAN" -ge "$MAX_MODELS" ]; then
    echo "DAILY STOP max-models $MODELS_RAN"
    echo "DAILY END $(date -Is)"
    exit 0
  fi
}

# No new list model is left. The first cycle is the FR-25 pinned skip: it
# writes the day record and falls through to the watch, the export, and the
# publication. A later cycle is the D27 caught-up stop. The Phase 6 text keeps
# the older reason.
no_model_end() {
  if [ "$MODELS_RAN" -gt 0 ]; then
    echo "DAILY STOP caught up"
    echo "DAILY END $(date -Is)"
    exit 0
  fi
  if [ "$LIST_MODE" = "1" ]; then
    local plan_reason=""
    plan_reason="$(node -e '
try {
  const pick = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
  if (pick && typeof pick.plan_reason === "string") process.stdout.write(pick.plan_reason);
} catch {}
' "$PICK_OUT" 2>/dev/null || true)"
    if [ "$PLAN_MODE" = "1" ] && [ "$plan_reason" = "nothing-due" ]; then
      echo "DAILY SKIP nothing due"
      SKIP_REASON="nothing due"
    elif [ "$PLAN_MODE" = "1" ] && [ "$plan_reason" = "no-plan-room" ]; then
      echo "DAILY SKIP no plan has room"
      SKIP_REASON="no plan has room"
    else
      echo "DAILY SKIP no high-use model"
      SKIP_REASON="no high-use model"
    fi
  else
    echo "DAILY SKIP no eligible model"
    SKIP_REASON="no eligible model"
  fi
  # FR-25: a dry run keeps the old skip: no record, no watch, no publish, exit 0.
  if [ "$DRY_RUN" = "1" ]; then
    echo "DAILY PUBLISH none"
    echo "DAILY END $(date -Is)"
    exit "$SKIP_RC"
  fi
  skip_day_record
  # FR-25: the ingest does not run on a skip day; the one-shot guard is
  # consumed here so the pinned ingest condition below stays byte-for-byte.
  INGEST_DONE=1
  # FR-25: the publish-off run writes the record and stops before the watch.
  if [ "$PUBLISH" = "0" ]; then
    echo "DAILY PUBLISH skipped"
    echo "DAILY END $(date -Is)"
    exit "$SKIP_RC"
  fi
  SKIP_DAY=1
}

# The FR-25 skip-day record: the pick facts of the day, an empty run list, and
# the skip reason. An existing record keeps its other fields. A missing or
# unreadable pick output leaves a minimal record.
skip_day_record() {
  local src="$PICK_OUT"
  if [ -f "$RECORD" ]; then src="$RECORD"; fi
  mkdir -p "$DAYS_DIR"
  node -e '
const fs = require("node:fs");
let rec = null;
try { rec = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch {}
if (rec === null || typeof rec !== "object" || Array.isArray(rec)) rec = {};
if (typeof rec.date !== "string") rec.date = process.argv[5];
const priorScored = process.argv[6] === "1"
  && ((Array.isArray(rec.models) && rec.models.length > 0)
    || (Array.isArray(rec.run_ids) && rec.run_ids.length > 0));
if (!priorScored) {
  rec.reason = process.argv[3];
  rec.run_ids = [];
  rec.runner_exit = null;
  rec.go_guard_stop = null;
  if (process.argv[4] === "1") rec.models = [];
}
fs.writeFileSync(process.argv[2], JSON.stringify(rec, null, 2) + "\n");
' "$src" "$RECORD_TMP" "$SKIP_REASON" "$LIST_MODE" "$DAY" "$PREFLIGHT_FAULT" && mv "$RECORD_TMP" "$RECORD"
}

# ---- Lock ----------------------------------------------------------------------
# The exclusive lock prevents overlap with weekly and daily jobs.
mkdir -p "$(dirname "$LOCK")"
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "DAILY SKIP lock held"
  echo "DAILY END $(date -Is)"
  SKIP_REASON="lock held"
  exit "$SKIP_RC"
fi

if [ "$DRY_RUN" != "1" ] && [ "$PUBLISH" != "0" ]; then
  if ! publication_worktree_reconcile; then
    daily_fail "publish: stale worktree reconciliation failed"
    echo "DAILY END $(date -Is)"
    exit 1
  fi
fi

# ---- Unit start gate (D28) ------------------------------------------------------
# A Lending batch unit starts only when MemAvailable is over the start limit.
# The D9 lock above already gives one cron-daily.sh at a time for every unit
# name of the class, so D28 adds only the memory gate. A low value waits, then
# skips the day. A failed read fails the job (NFR-4).
mem_available_mb() {
  local kb
  kb="$(awk '/^MemAvailable:/ {print $2; exit}' "$1" 2>/dev/null)"
  [[ "$kb" =~ ^[0-9]+$ ]] || return 1
  echo $(( kb / 1024 ))
}
MEMINFO="${BENCH_MEMINFO:-/proc/meminfo}"
MEM_START_MB="${BENCH_DAILY_MEM_START_MB:-8000}"
MEM_POLL_S="${BENCH_MEM_POLL_S:-60}"
MEM_WAIT_S="${BENCH_MEM_WAIT_S:-1200}"
if ! MEM_MB="$(mem_available_mb "$MEMINFO")"; then
  daily_fail "memory: $MEMINFO has no readable MemAvailable"
  echo "DAILY END $(date -Is)"
  exit 1
fi
if [ "$MEM_MB" -le "$MEM_START_MB" ]; then
  MEM_WAITED=0
  while [ "$MEM_WAITED" -lt "$MEM_WAIT_S" ]; do
    sleep "$MEM_POLL_S"
    MEM_WAITED=$((MEM_WAITED + MEM_POLL_S))
    if ! MEM_MB="$(mem_available_mb "$MEMINFO")"; then break; fi
    if [ "$MEM_MB" -gt "$MEM_START_MB" ]; then break; fi
  done
  if [ "$MEM_MB" -le "$MEM_START_MB" ]; then
    echo "DAILY SKIP memory: MemAvailable $MEM_MB MB at or under $MEM_START_MB MB"
    echo "DAILY END $(date -Is)"
    SKIP_REASON="memory: MemAvailable $MEM_MB MB at or under $MEM_START_MB MB"
    exit "$SKIP_RC"
  fi
fi

# ---- OpenCode host isolation (spec D1, D6, D8) ---------------------------------
# This job owns one OpenCode job folder. The line below is the spec D8 line; a
# dry run prints it too. The traps of spec D6 make the EXIT trap run on signals.
if ! opencode_host_begin daily; then
  daily_fail "opencode-home: the OpenCode job folder could not be made"
  exit 1
fi
echo "DAILY OPENCODE_HOME $BENCH_OPENCODE_HOME"
trap 'exit 130' INT
trap 'exit 143' TERM

# ---- Day record check ----------------------------------------------------------
RECORD="$DAYS_DIR/$DAY.json"
if [ -f "$RECORD" ]; then
  if ! node -e '
const r = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
if (typeof r.date !== "string" || !Array.isArray(r.run_ids)) process.exit(1);
' "$RECORD"; then
    daily_fail "record: $RECORD is not a valid day record"
    exit 2
  fi
fi

# ---- Night rule, heavy path, and pick list mode (D21, D22, D24, D26) ------------
# The catch-up line comes before any catalog fetch (D22). The REST lines of the
# older text are retired by D27: the job runs the loop on every night.
LOCAL_DATE="${BENCH_DAILY_LOCAL_DATE:-$(date +%F)}"
if ! RUN_DAY="$(run_day_of "$LOCAL_DATE")"; then
  daily_fail "date: invalid local date $LOCAL_DATE"
  exit 2
fi
BOARD="${BENCH_DAILY_BOARD:-$ROOT/docs/assets/data/benchmark.json}"
BOARD_N="$(board_count "$BOARD")"
if ! DUE="$(due_count "$LOCAL_DATE")"; then
  daily_fail "date: invalid local date $LOCAL_DATE"
  exit 2
fi
echo "DAILY CATCHUP local=$LOCAL_DATE run_day=$RUN_DAY board=$BOARD_N due=$DUE"

# D24: BENCH_DAILY_HEAVY names the selected path; VITEST selects an empty path;
# otherwise the production path. The job prints the selection once and passes
# both variables to every batch.
if [ -n "${BENCH_DAILY_HEAVY:-}" ]; then
  HEAVY="$BENCH_DAILY_HEAVY"
elif [ -n "${VITEST:-}" ]; then
  HEAVY=""
else
  HEAVY="$HOME/Desktop/advantage-pr/scripts/jobs/heavy-run.sh"
fi
export BENCH_HEAVY="$HEAVY"
export BENCH_MEM_FLOOR_MB=1500
if [ -n "$HEAVY" ]; then
  echo "DAILY HEAVY $HEAVY"
else
  echo "DAILY HEAVY skipped: test"
fi

# D26: the pick list is active only when the price table declares its minimum.
if node -e '
const p = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
const min = p.pick_min_requests_per_month;
process.exit(typeof min === "number" && Number.isFinite(min) ? 0 : 1);
' "$PRICING" 2>/dev/null; then
  LIST_MODE=1
fi

# ---- Public catalog fetch (FR-1, D8) -------------------------------------------
# One unauthenticated request writes the snapshot envelope {url, fetched_at,
# sha256, raw_body} to the week file. A failed fetch keeps the prior file.
CATALOG="${BENCH_DAILY_CATALOG:-}"
if [ -z "$CATALOG" ]; then
  CATALOG_PATH="$ROOT/reports/go-public-catalog-$WEEK.json"
  if ! "$H/node_modules/.bin/tsx" "$H/go-catalog.ts" public-list --output "$CATALOG_PATH" || [ ! -s "$CATALOG_PATH" ]; then
    daily_fail "catalog: the public catalog fetch failed"
    exit 1
  fi
  CATALOG="$CATALOG_PATH"
elif [ ! -s "$CATALOG" ] || ! node -e '
const c = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
if (typeof c !== "object" || c === null || typeof c.raw_body !== "string") process.exit(1);
const body = JSON.parse(c.raw_body);
if (!Array.isArray(body.data) || !body.data.some(row => row && row.type === "chat" && typeof row.id === "string")) process.exit(1);
' "$CATALOG"; then
  daily_fail "catalog: $CATALOG is empty, not JSON, or holds no chat models"
  exit 1
fi

# ---- Served list ---------------------------------------------------------------
SERVED="${BENCH_DAILY_SERVED:-}"
if [ -z "$SERVED" ]; then
  SERVED_PATH="$ROOT/reports/go-served-$WEEK.txt"
  if ! "$H/opencode-credential.sh" seed; then
    daily_fail "served: the Console credential seed failed"
    exit 1
  fi
  # D15/FR-11: retry the served list, the same rule as batch.sh — up to 3
  # calls in total, 5 s apart, while a call exits non-zero or writes an empty
  # list. A non-empty list stops the retry at once.
  served_ok=""
  for attempt in 1 2 3; do
    if opencode_host_run models --standalone > "$SERVED_TMP" && [ -s "$SERVED_TMP" ]; then
      served_ok=1
      break
    fi
    [ "$attempt" -lt 3 ] && sleep 5
  done
  if [ "$served_ok" != "1" ]; then
    daily_fail "served: opencode models failed"
    exit 1
  fi
  mv "$SERVED_TMP" "$SERVED_PATH"
  SERVED="$SERVED_PATH"
elif [ ! -s "$SERVED" ]; then
  daily_fail "served: $SERVED is empty"
  exit 1
fi

# ---- Plan room (ra-quota status) -----------------------------------------------
# The picker takes the next due route whose plan is GO. The tests that set a
# selector seam without a plan seam keep the older selector contract.
ROUTES_CONFIG="${BENCH_DAILY_ROUTES_CONFIG:-$HOME/.config/ra-quota/routes.json}"
PLAN_FAKE=0
if [ -n "${BENCH_DAILY_SELECT:-}" ] || [ -n "${VITEST:-}" ] || [ -n "${BENCH_DAILY_QUOTA_CMD:-}" ]; then
  if [ -z "${BENCH_DAILY_PLAN_STATUS_CMD:-}" ] && [ -z "${BENCH_DAILY_ROUTES_CONFIG:-}" ] \
    && [ "${BENCH_DAILY_PLAN_MODE:-}" != "1" ]; then
    PLAN_FAKE=1
  fi
fi
if [ "$PLAN_FAKE" -eq 0 ]; then
  if [ ! -r "$ROUTES_CONFIG" ]; then
    daily_fail "plan status: the routes file $ROUTES_CONFIG is missing"
    echo "DAILY END $(date -Is)"
    exit 1
  fi
  if ! node -e '
const fs = require("node:fs");
try {
  const doc = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) process.exit(1);
} catch { process.exit(1); }
' "$ROUTES_CONFIG" 2>/dev/null; then
    daily_fail "plan status: the routes file $ROUTES_CONFIG is not valid JSON"
    echo "DAILY END $(date -Is)"
    exit 1
  fi
  PLAN_RC=0
  if [ -n "${BENCH_DAILY_PLAN_STATUS_CMD:-}" ]; then
    "$BENCH_DAILY_PLAN_STATUS_CMD" > "$PLAN_STATUS_FILE" 2>/dev/null || PLAN_RC=$?
  else
    RA_QUOTA_BIN="${BENCH_DAILY_RA_QUOTA_BIN:-$(command -v ra-quota || true)}"
    if [ -n "$RA_QUOTA_BIN" ] && [ -x "$RA_QUOTA_BIN" ]; then
      timeout 90 "$RA_QUOTA_BIN" --fresh status --json > "$PLAN_STATUS_FILE" 2>/dev/null || PLAN_RC=$?
    else
      PLAN_RC=127
    fi
  fi
  if [ "$PLAN_RC" -ne 0 ] || [ ! -s "$PLAN_STATUS_FILE" ]; then
    daily_fail "plan status: the quota read failed"
    echo "DAILY END $(date -Is)"
    exit 1
  fi
  if ! node -e '
const fs = require("node:fs");
try {
  const doc = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) process.exit(1);
} catch { process.exit(1); }
' "$PLAN_STATUS_FILE" 2>/dev/null; then
    daily_fail "plan status: the quota answer is not valid JSON"
    echo "DAILY END $(date -Is)"
    exit 1
  fi
  PLAN_MODE=1
  PLAN_NOW="${BENCH_DAILY_CHECK_NOW:-$(date -Is)}"
  READINESS_ARGS=(--routes "$ROUTES_CONFIG" --now "$PLAN_NOW")
  if [ -n "${BENCH_DAILY_OPENCODE_CONFIG:-}" ]; then
    READINESS_ARGS+=(--opencode-config "$BENCH_DAILY_OPENCODE_CONFIG")
  fi
  if [ -n "${BENCH_DAILY_PROVIDER_PROBE_CMD:-}" ]; then
    READINESS_ARGS+=(--probe-cmd "$BENCH_DAILY_PROVIDER_PROBE_CMD")
  fi
  if ! "$H/node_modules/.bin/tsx" "$H/provider-readiness.ts" "${READINESS_ARGS[@]}" > "$PROVIDER_READINESS_FILE"; then
    daily_fail "plan status: the provider readiness probe failed"
    echo "DAILY END $(date -Is)"
    exit 1
  fi
fi

# ---- Selection -----------------------------------------------------------------
# A selector seam supports exit-code tests. Production uses daily-pick.ts. The
# job always passes the board file (D23), and the tried models as the exclude
# list of D26.
select_model() {
  SELECT_RC=0
  local pick_args=(--public-catalog "$CATALOG" --served "$SERVED" --date "$DAY"
    --runs-root "$RUNS_ROOT" --pricing "$PRICING" --day-dir "$DAYS_DIR")
  if [ -n "$BOARD" ]; then pick_args+=(--board "$BOARD"); fi
  if [ -n "$EXCLUDED" ]; then pick_args+=(--exclude "$EXCLUDED"); fi
  if [ "$PLAN_MODE" -eq 1 ]; then
    pick_args+=(--routes "$ROUTES_CONFIG" --quota "$PLAN_STATUS_FILE"
      --providers "$PROVIDER_READINESS_FILE" --now "${PLAN_NOW:-${BENCH_DAILY_CHECK_NOW:-$(date -Is)}}")
    if [ -n "$SKIP_PLANS" ]; then pick_args+=(--skip-plan "$SKIP_PLANS"); fi
    if [ -n "$EXCLUDED_ROUTES" ]; then pick_args+=(--exclude-route "$EXCLUDED_ROUTES"); fi
  fi
  if [ -n "${BENCH_DAILY_SELECT:-}" ]; then
    "$BENCH_DAILY_SELECT" "${pick_args[@]}" > "$PICK_OUT" || SELECT_RC=$?
  else
    "$H/node_modules/.bin/tsx" "$H/daily-pick.ts" "${pick_args[@]}" > "$PICK_OUT" || SELECT_RC=$?
  fi
}

# Report the routes whose provider is unavailable, with the concrete reason.
print_unavailable() {
  [ "$PLAN_MODE" -eq 1 ] || return 0
  [ -s "$PICK_OUT" ] || return 0
  node -e '
const fs = require("node:fs");
try {
  const pick = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  for (const row of Array.isArray(pick.unavailable) ? pick.unavailable : []) {
    if (!row || typeof row.route !== "string" || typeof row.reason !== "string") continue;
    process.stdout.write("DAILY UNAVAILABLE route=" + row.route + " reason=" + row.reason + "\n");
  }
} catch {}
' "$PICK_OUT" 2>/dev/null || true
}

# ---- Go quota guard (D12) -------------------------------------------------------
# Read from the seam or from the OpenChamber local endpoint. A live read uses
# only the first instance port and only GET /api/quota/opencode-go.
guard_read() {
  local quiet="${1:-0}"
  guard_note() { [ "$quiet" = "1" ] || echo "$1"; }
  local raw="" rc=0 port="" parse="" weekly_state="" weekly_value="" monthly_state="" monthly_value="" comparison="" comparison_rc=0
  if [ -n "${BENCH_DAILY_QUOTA_CMD:-}" ]; then
    raw="$("$BENCH_DAILY_QUOTA_CMD")" || rc=$?
  else
    local status=""
    status="$(timeout 10s openchamber status --json)" || rc=$?
    if [ "$rc" -eq 0 ]; then
      port="$(printf '%s' "$status" | node -e '
let s = ""; process.stdin.on("data", c => s += c); process.stdin.on("end", () => {
  try {
    const x = JSON.parse(s);
    const p = x.instances?.[0]?.port;
    if ((typeof p === "number" && Number.isInteger(p) && p > 0 && p < 65536)
      || (typeof p === "string" && /^[0-9]+$/.test(p) && Number(p) > 0 && Number(p) < 65536)) process.stdout.write(String(p));
  } catch {}
});
')"
      if [ -z "$port" ]; then rc=1; else
        raw="$(curl --max-time 10 --noproxy '*' -fsS "http://127.0.0.1:$port/api/quota/opencode-go")" || rc=$?
      fi
    fi
  fi
  if [ "$rc" -ne 0 ] || [ -z "${raw//[[:space:]]/}" ]; then
    guard_note "DAILY SKIP go-guard: read failed"
    GUARD_STOP="read failed"
    return 1
  fi
  parse="$(printf '%s' "$raw" | node -e '
let s = ""; process.stdin.on("data", c => s += c); process.stdin.on("end", () => {
  try {
    const x = JSON.parse(s);
    const w = x?.usage?.windows?.weekly;
    const m = x?.usage?.windows?.monthly;
    const state = value => {
      if (!value || !Object.prototype.hasOwnProperty.call(value, "usedPercent") || value.usedPercent === null) return ["missing", ""];
      if (typeof value.usedPercent !== "number" || !Number.isFinite(value.usedPercent)) return ["invalid", ""];
      return ["valid", JSON.stringify(value.usedPercent)];
    };
    const [ws, wv] = state(w);
    const [ms, mv] = state(m);
    process.stdout.write([ws, wv, ms, mv].join("\t"));
  } catch { process.stdout.write("read-failed"); }
});
')" || parse="read-failed"
  case "$parse" in
    read-failed)
      guard_note "DAILY SKIP go-guard: read failed"
      GUARD_STOP="read failed"
      return 1
      ;;
  esac
  IFS=$'\t' read -r weekly_state weekly_value monthly_state monthly_value <<< "$parse"
  case "$weekly_state" in
    missing)
      guard_note "DAILY SKIP go-guard: missing field"
      GUARD_STOP="missing field"
      return 1
      ;;
    invalid)
      guard_note "DAILY SKIP go-guard: not a number"
      GUARD_STOP="not a number"
      return 1
      ;;
    valid) ;;
    *)
      guard_note "DAILY SKIP go-guard: read failed"
      GUARD_STOP="read failed"
      return 1
      ;;
  esac
  comparison_rc=0
  comparison="$(DAILY_GUARD_VALUE="$weekly_value" node -e '
const n = Number(process.env.DAILY_GUARD_VALUE);
if (!Number.isFinite(n)) process.exit(88);
if (n < 0) { process.stdout.write("below-zero"); process.exit(1); }
if (n > 80) { process.stdout.write("above-80"); process.exit(2); }
process.stdout.write("within");
' )" || comparison_rc=$?
  if [ "$comparison_rc" -eq 1 ] && [ "$comparison" = "below-zero" ]; then
    guard_note "DAILY SKIP go-guard: weekly value $weekly_value is below 0"
    GUARD_STOP="weekly value $weekly_value is below 0"
    return 1
  fi
  if [ "$comparison_rc" -eq 2 ] && [ "$comparison" = "above-80" ]; then
    guard_note "DAILY SKIP go-guard: weekly used $weekly_value percent"
    GUARD_STOP="weekly used $weekly_value percent"
    return 1
  fi
  if [ "$comparison_rc" -ne 0 ] || [ "$comparison" != "within" ]; then
    guard_note "DAILY SKIP go-guard: read failed"
    GUARD_STOP="read failed"
    return 1
  fi
  case "$monthly_state" in
    missing)
      guard_note "DAILY SKIP go-guard: monthly missing field"
      GUARD_STOP="monthly missing field"
      return 1
      ;;
    invalid)
      guard_note "DAILY SKIP go-guard: monthly not a number"
      GUARD_STOP="monthly not a number"
      return 1
      ;;
    valid) ;;
    *)
      guard_note "DAILY SKIP go-guard: read failed"
      GUARD_STOP="read failed"
      return 1
      ;;
  esac
  comparison_rc=0
  comparison="$(DAILY_GUARD_VALUE="$monthly_value" node -e '
const n = Number(process.env.DAILY_GUARD_VALUE);
if (!Number.isFinite(n)) process.exit(88);
if (n < 0) { process.stdout.write("below-zero"); process.exit(1); }
if (n > 80) { process.stdout.write("above-80"); process.exit(2); }
process.stdout.write("within");
' )" || comparison_rc=$?
  if [ "$comparison_rc" -eq 1 ] && [ "$comparison" = "below-zero" ]; then
    guard_note "DAILY SKIP go-guard: monthly value $monthly_value is below 0"
    GUARD_STOP="monthly value $monthly_value is below 0"
    return 1
  fi
  if [ "$comparison_rc" -eq 2 ] && [ "$comparison" = "above-80" ]; then
    guard_note "DAILY SKIP go-guard: monthly used $monthly_value percent"
    GUARD_STOP="monthly used $monthly_value percent"
    return 1
  fi
  if [ "$comparison_rc" -ne 0 ] || [ "$comparison" != "within" ]; then
    guard_note "DAILY SKIP go-guard: read failed"
    GUARD_STOP="read failed"
    return 1
  fi
  # The month stays under its even pace. The reserve is the cost of one model
  # day, in percent points of the month.
  local pace=""
  pace="$(printf '%s' "$raw" | DAILY_PACE_RESERVE="${BENCH_DAILY_PACE_RESERVE:-2}" node -e '
let s = ""; process.stdin.on("data", c => s += c); process.stdin.on("end", () => {
  const m = JSON.parse(s).usage.windows.monthly;
  if (typeof m.resetAt !== "number") { process.stderr.write("DAILY PACE not checked: no reset time\n"); return; }
  const end = new Date(m.resetAt);
  const start = new Date(end);
  start.setUTCMonth(end.getUTCMonth() - 1);
  if (start.getUTCDate() !== end.getUTCDate()) start.setUTCDate(0);
  const even = (Date.now() - start) / (end - start) * 100;
  const reserve = Number(process.env.DAILY_PACE_RESERVE);
  if (!(m.usedPercent + (Number.isFinite(reserve) ? reserve : 2) <= even)) {
    process.stdout.write("monthly used " + m.usedPercent.toFixed(1) + " percent plus reserve " + reserve +
      " is over the even pace " + even.toFixed(1) + " percent");
  }
});
')" || pace="pace read failed"
  if [ -n "$pace" ]; then
    guard_note "DAILY SKIP go-guard: $pace"
    GUARD_STOP="$pace"
    return 1
  fi
  guard_note "DAILY GO-GUARD weekly=$weekly_value monthly=$monthly_value"
  return 0
}

plan_is_paid_go() {
  local plan="$1"
  [ -n "$plan" ] || return 1
  [ "$PLAN_MODE" -eq 1 ] || return 1
  node -e '
const fs = require("node:fs");
try {
  const cfg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const sources = cfg && typeof cfg.planSources === "object" && !Array.isArray(cfg.planSources) ? cfg.planSources : {};
  let canonical = process.argv[2];
  let source = sources[canonical];
  const seen = new Set([canonical]);
  while (typeof source === "string" && source.startsWith("alias:")) {
    canonical = source.slice(6);
    if (seen.has(canonical)) process.exit(1);
    seen.add(canonical);
    source = sources[canonical];
  }
  process.exit(source === "quota" && canonical === "opencode-go" ? 0 : 1);
} catch { process.exit(1); }
' "$ROUTES_CONFIG" "$plan" 2>/dev/null
}

plan_of_route() {
  local route="$1"
  node -e '
const fs = require("node:fs");
try {
  const cfg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const table = cfg && typeof cfg.routeToPlan === "object" && !Array.isArray(cfg.routeToPlan) ? cfg.routeToPlan : {};
  const route = process.argv[2].split("#")[0];
  if (typeof table[route] === "string") { process.stdout.write(table[route]); process.exit(0); }
  let best = "";
  for (const key of Object.keys(table)) {
    if (key.endsWith("/") && route.startsWith(key) && key.length > best.length) best = key;
  }
  if (best !== "" && typeof table[best] === "string") process.stdout.write(table[best]);
} catch {}
' "$ROUTES_CONFIG" "$route" 2>/dev/null
}

# ---- Route preflight (live plan mode) -------------------------------------------
# One route preflight runs before the first batch of a chosen route. Exit 0 is a
# verified response. The route exits 41, 49, 50 and the timeout exit stay in the
# selection loop with the route excluded. Any other exit is a harness failure.
record_preflight_fault() {
  local cause="$1"
  if ! mkdir -p "$DAYS_DIR"; then
    return 1
  fi
  if ! node -e '
const fs = require("node:fs");
let rec;
try {
  if (fs.existsSync(process.argv[1])) {
    rec = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  } else {
    rec = JSON.parse(fs.readFileSync(process.argv[7], "utf8"));
    rec.run_ids = [];
    rec.runner_exit = null;
    rec.go_guard_stop = null;
    if (process.argv[8] === "1") rec.models = [];
  }
} catch { process.exit(1); }
if (rec === null || typeof rec !== "object" || Array.isArray(rec)) process.exit(1);
const faults = Array.isArray(rec.faults) ? rec.faults.slice() : [];
const entry = {
  model: process.argv[4] || rec.model || null,
  route: process.argv[5] || rec.route || null,
  plan: process.argv[6] || rec.plan || null,
  reason: process.argv[3],
  run_ids: [],
  runner_exit: null,
};
const last = faults.length - 1;
const same = last >= 0 && faults[last].model === entry.model
  && faults[last].route === entry.route && faults[last].plan === entry.plan;
if (same) faults[last] = entry; else faults.push(entry);
rec.faults = faults;
fs.writeFileSync(process.argv[2], JSON.stringify(rec, null, 2) + "\n");
' "$RECORD" "$RECORD_TMP" "$cause" "$MODEL" "$ROUTE" "$PLAN" "$PICK_OUT" "$LIST_MODE"; then
    return 1
  fi
  mv "$RECORD_TMP" "$RECORD" || return 1
}

# ---- Same-day faults -------------------------------------------------------------
# A faulted route and plan stay out for the rest of the day. The picker also
# reads the day record faults; this keeps a selector seam from repeating one.
if [ -f "$RECORD" ] && { [ "$LIST_MODE" = "1" ] || [ "$PLAN_MODE" = "1" ]; }; then
  while IFS=$'\t' read -r _fault_model _fault_route _fault_plan; do
    [ -n "$_fault_model" ] || [ -n "$_fault_route" ] || continue
    if [ "$PLAN_MODE" = "1" ] && [ -n "$_fault_route" ]; then
      case ",$EXCLUDED_ROUTES," in
        *",$_fault_route,"*) ;;
        *) EXCLUDED_ROUTES="${EXCLUDED_ROUTES:+$EXCLUDED_ROUTES,}$_fault_route" ;;
      esac
    elif [ -n "$_fault_model" ]; then
      case ",$EXCLUDED," in
        *",$_fault_model,"*) ;;
        *) EXCLUDED="${EXCLUDED:+$EXCLUDED,}$_fault_model" ;;
      esac
    fi
  done < <(node -e '
const fs = require("node:fs");
let rec;
try { rec = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch { process.exit(0); }
for (const fault of Array.isArray(rec && rec.faults) ? rec.faults : []) {
  if (!fault || typeof fault !== "object") continue;
  const model = typeof fault.model === "string" ? fault.model : "";
  const route = typeof fault.route === "string" ? fault.route : "";
  const plan = typeof fault.plan === "string" ? fault.plan : "";
  if (model !== "" || route !== "") process.stdout.write([model, route, plan].join("\t") + "\n");
}
' "$RECORD" 2>/dev/null || true)
fi

# ---- The catch-up loop (D22, D26, D27) -------------------------------------------
# One job run repeats the model cycle while a new list model exists, the guard
# passes before the model, the local time is before the last start, and fewer
# than the maximum number of models ran.
while :; do
  ROUTE=""
  PLAN=""
  PICK_REASON=""
  MODEL_FAULT=0
  HARNESS_FAIL=0
  FAULT_REASON=""
  CYCLE="ok"
  CYCLE_SCORED=0
  CYCLE_ARTIFACTS=0
  select_model
  print_unavailable
  SKIP_DAY=0
  if [ "$SELECT_RC" -eq 3 ]; then
    no_model_end
  fi
  if [ "$SELECT_RC" -ne 0 ] && [ "$SKIP_DAY" -eq 0 ]; then
    daily_fail "pick: the selector exited $SELECT_RC"
    exit "$SELECT_RC"
  fi
  if [ "$SKIP_DAY" -eq 0 ]; then
  MODEL="$(node -e '
process.stdout.write(String(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).model ?? ""));
' "$PICK_OUT")"
  NEW_FLAG="$(node -e '
process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).new === true ? "yes" : "no");
' "$PICK_OUT")"
  PICK_REASON="$(node -e '
process.stdout.write(String(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).reason ?? ""));
' "$PICK_OUT")"
  if [ "$PLAN_MODE" -eq 1 ]; then
    ROUTE="$(node -e '
process.stdout.write(String(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).route ?? ""));
' "$PICK_OUT")"
    PLAN="$(node -e '
process.stdout.write(String(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).plan ?? ""));
' "$PICK_OUT")"
    if [ -z "$ROUTE" ] && [ -n "$MODEL" ]; then
      PICK_PROVIDER="$(node -e '
const p = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
process.stdout.write(String(p.provider || "opencode-go"));
' "$PRICING" 2>/dev/null || true)"
      ROUTE="${PICK_PROVIDER:-opencode-go}/$MODEL"
    fi
    if [ -z "$PLAN" ] && [ -n "$ROUTE" ]; then
      PLAN="$(plan_of_route "$ROUTE")"
    fi
    if [ -n "$ROUTE" ]; then
      case "$ROUTE" in
        */"$MODEL") ;;
        *)
          echo "DAILY SKIP invalid selection: route model mismatch"
          SKIP_REASON="invalid selection: route model mismatch"
          echo "DAILY END $(date -Is)"
          exit "$SKIP_RC"
          ;;
      esac
      if [ -n "$PLAN" ] && plan_is_paid_go "$PLAN"; then
        case ",$SKIP_PLANS," in
          *",$PLAN,"*) ;;
          *)
            if ! guard_read 1; then
              GUARD_STOP=""
              if [ -z "$SKIP_PLANS" ]; then SKIP_PLANS="$PLAN"; else SKIP_PLANS="$SKIP_PLANS,$PLAN"; fi
              case ",$SKIP_PLANS," in
                *",opencode-go,"*) ;;
                *) SKIP_PLANS="$SKIP_PLANS,opencode-go" ;;
              esac
              echo "DAILY PLAN wait plan=$PLAN reason=go-guard"
              continue
            fi
            ;;
        esac
      fi
    fi
  fi
  if [ -z "$MODEL" ]; then
    daily_fail "pick: the selector returned no model with exit 0"
    exit 2
  fi
  GO_FROZEN=0
  if [[ "$DAY" < "$GO_FREEZE_END" ]]; then
    GO_FROZEN=1
    echo "DAILY GO FROZEN until $GO_FREEZE_END"
  fi
  NOTICE_SENT=0
  BATCH_MODEL="$MODEL"
  BATCH_PLAN_ARGS=()
  if [ "$PLAN_MODE" -eq 1 ] && [ -n "$ROUTE" ]; then
    BATCH_MODEL="$ROUTE"
    if [ -n "$PLAN" ]; then BATCH_PLAN_ARGS=(--plan "$PLAN"); fi
  fi
  # The safety net of D26: a pick that ignores the exclude list never runs a
  # model twice in one job run.
  case ",$EXCLUDED," in
    *",$MODEL,"*) no_model_end ;;
  esac
  if [ "$PLAN_MODE" -eq 1 ] && [ -n "$ROUTE" ]; then
    case ",$EXCLUDED_ROUTES," in
      *",$ROUTE,"*) no_model_end ;;
    esac
  fi
  fi
  if [ "$SKIP_DAY" -eq 0 ]; then
  if [ "$LIST_MODE" = "1" ]; then
    if [ "$MODELS_RAN" -ge "$MAX_MODELS" ]; then
      echo "DAILY STOP max-models $MODELS_RAN"
      echo "DAILY END $(date -Is)"
      exit 0
    fi
    NOW="${BENCH_DAILY_NOW:-$(date +%H:%M)}"
    if [[ ! "$NOW" < "$LAST_START" ]]; then
      echo "DAILY STOP last-start $LAST_START"
      echo "DAILY END $(date -Is)"
      exit 0
    fi
    # D26: the chosen model must be on the pick list. The job never falls back
    # to a model outside the list, except a validated route pick on another plan.
    if [ "$PICK_REASON" != "retest" ] && [ "$PICK_REASON" != "widen" ] && ! model_on_list "$MODEL"; then
      echo "DAILY SKIP not high-use: $MODEL"
      SKIP_REASON="not high-use: $MODEL"
      echo "DAILY END $(date -Is)"
      exit "$SKIP_RC"
    fi
  fi
  if [ -n "$HEAVY" ] && [ ! -x "$HEAVY" ]; then
    daily_fail "heavy: heavy-run.sh is missing"
    echo "DAILY END $(date -Is)"
    exit 2
  fi

  # ---- Dry run -----------------------------------------------------------------
  # One guard read precedes the four planned batch dry runs. It never calls a model.
  if [ "$DRY_RUN" = "1" ]; then
    GUARD_STOP=""
    NEED_GO_GUARD=1
    if [ "$PLAN_MODE" -eq 1 ] && ! plan_is_paid_go "$PLAN"; then NEED_GO_GUARD=0; fi
    if [ "$NEED_GO_GUARD" -eq 1 ] && ! guard_read; then
      echo "DAILY DRY-RUN planned=0"
      echo "DAILY END $(date -Is)"
      exit 0
    fi
    if [ "$GO_FROZEN" = "1" ]; then
      echo "DAILY DRY-RUN planned=0"
      echo "DAILY END $(date -Is)"
      exit 0
    fi
    PLANNED=0
    for track in build bugfix tests change; do
      track_out="$(BENCH_TRACK="$track" "$BATCH" --dry-run --model "$BATCH_MODEL" "${BATCH_PLAN_ARGS[@]}" 2>&1)" || {
        daily_fail "dry-run: the $track batch dry run failed"
        exit 1
      }
      printf '%s\n' "$track_out"
      track_n="$(printf '%s\n' "$track_out" | grep -c 'DRY-RUN START')"
      PLANNED=$((PLANNED + track_n))
    done
    echo "DAILY DRY-RUN planned=$PLANNED"
    echo "DAILY END $(date -Is)"
    exit 0
  fi

  # ---- Route preflight (live plan mode) ------------------------------------------
  if [ "$PLAN_MODE" -eq 1 ] && [ -n "$ROUTE" ] && [ "$DRY_RUN" != "1" ] && [ "$GO_FROZEN" != "1" ]; then
    PREFLIGHT_RC=0
    timeout -k 5 "${BENCH_DAILY_ROUTE_PREFLIGHT_TIMEOUT_S:-15}" "$H/route-preflight.sh" "$ROUTE" >/dev/null 2>&1 || PREFLIGHT_RC=$?
    if [ "$PREFLIGHT_RC" -ne 0 ]; then
      PREFLIGHT_CAUSE=""
      case "$PREFLIGHT_RC" in
        41) PREFLIGHT_CAUSE="HTTP 401" ;;
        49) PREFLIGHT_CAUSE="HTTP 429" ;;
        50) PREFLIGHT_CAUSE="no answer or timeout" ;;
        124|137) PREFLIGHT_CAUSE="timeout" ;;
      esac
      if [ -n "$PREFLIGHT_CAUSE" ]; then
        if ! record_preflight_fault "$PREFLIGHT_CAUSE"; then
          daily_fail "preflight: route=$ROUTE cannot write the fault record"
          echo "DAILY PUBLISH none"
          if [ "$LIST_MODE" = "1" ]; then send_notice 1; fi
          echo "DAILY END $(date -Is)"
          exit 2
        fi
        PREFLIGHT_FAULT=1
        case ",$EXCLUDED_ROUTES," in
          *",$ROUTE,"*) ;;
          *) EXCLUDED_ROUTES="${EXCLUDED_ROUTES:+$EXCLUDED_ROUTES,}$ROUTE" ;;
        esac
        daily_fail "preflight: route=$ROUTE cause=$PREFLIGHT_CAUSE"
        echo "DAILY FAULT route=$ROUTE plan=$PLAN model=$MODEL reason=$PREFLIGHT_CAUSE"
        echo "DAILY PUBLISH none"
        send_notice 1
        NOTICE_SENT=0
        continue
      fi
      daily_fail "preflight: harness error route=$ROUTE exit=$PREFLIGHT_RC"
      echo "DAILY PUBLISH none"
      if [ "$LIST_MODE" = "1" ]; then send_notice 1; fi
      echo "DAILY END $(date -Is)"
      exit 1
    fi
  fi

  # ---- Day record before the first batch (FR-6, D12) ----------------------------
  # A resume keeps the original selection facts. Only run_ids and runner_exit
  # change during the run; go_guard_stop records the current day's stop reason.
  # The D27 models array keeps one entry per model of the day.
  if ! mkdir -p "$DAYS_DIR" || [ -d "$RECORD" ]; then
    daily_fail "record: cannot write $RECORD before the batch"
    echo "DAILY PUBLISH none"
    if [ "$LIST_MODE" = "1" ]; then send_notice 1; fi
    echo "DAILY END $(date -Is)"
    exit 2
  fi
  if [ -f "$RECORD" ]; then
    if ! node -e '
const fs = require("node:fs");
const rec = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
rec.run_ids = [];
rec.runner_exit = null;
rec.go_guard_stop = null;
if (process.argv[3] === "1" && !Array.isArray(rec.models)) rec.models = [];
fs.writeFileSync(process.argv[2], JSON.stringify(rec, null, 2) + "\n");
' "$RECORD" "$RECORD_TMP" "$LIST_MODE" || ! mv "$RECORD_TMP" "$RECORD"; then
      daily_fail "record: cannot write $RECORD before the batch"
      echo "DAILY PUBLISH none"
      if [ "$LIST_MODE" = "1" ]; then send_notice 1; fi
      echo "DAILY END $(date -Is)"
      exit 2
    fi
  else
    if ! node -e '
const fs = require("node:fs");
const pick = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
pick.run_ids = [];
pick.runner_exit = null;
pick.go_guard_stop = null;
if (process.argv[3] === "1") pick.models = [];
fs.writeFileSync(process.argv[2], JSON.stringify(pick, null, 2) + "\n");
' "$PICK_OUT" "$RECORD_TMP" "$LIST_MODE" || ! mv "$RECORD_TMP" "$RECORD"; then
      daily_fail "record: cannot write $RECORD before the batch"
      echo "DAILY PUBLISH none"
      if [ "$LIST_MODE" = "1" ]; then send_notice 1; fi
      echo "DAILY END $(date -Is)"
      exit 2
    fi
  fi

  # ---- Pre-batch post steps (D12 steps 1 to 3) ----------------------------------
  if [ "$POST" != "0" ]; then
    cd "$H"
    # The grader browser is the system Chrome (spec D4). The Playwright chrome
    # channel uses /opt/google/chrome/chrome on Linux. The check tests that the
    # binary exists and runs. It tests no version, so the live day does not wait
    # for the Chrome update.
    PW_CHROME="${BENCH_SYSTEM_CHROME:-/opt/google/chrome/chrome}"
    if [ ! -x "$PW_CHROME" ] || ! "$PW_CHROME" --version >/dev/null 2>&1; then
      daily_fail "playwright: the system Chrome is missing or does not run at $PW_CHROME"
      exit 2
    fi
    # Each run prices itself from its own snapshot, so a table change has no
    # recost trigger and the pricing marker is retired.
    mkdir -p "$ROOT/reports"
    HASHES="$("$H/node_modules/.bin/tsx" "$H/provenance.ts" --shell)"
    HASH_MARKER="$ROOT/reports/harness-hashes.sha"
    if [ ! -f "$HASH_MARKER" ] || [ "$(cat "$HASH_MARKER")" != "$HASHES" ]; then
      WEEK=all ./rescore-doctor.sh
    fi
    printf '%s\n' "$HASHES" > "$HASH_MARKER"
  fi

  # ---- Four guarded track batches (D12 step 4) ----------------------------------
  RUNNER_EXIT=0
  GUARD_STOP=""
  export BENCH_SELFCHECK_MARKER="$SELFCHECK_MARKER"
  rm -f "$BENCH_SELFCHECK_MARKER"
  for track in build bugfix tests change; do
    if [ "$PLAN_MODE" -eq 0 ] || plan_is_paid_go "$PLAN"; then
      if ! guard_read; then
        break
      fi
    fi
    if [ "$GO_FROZEN" = "1" ]; then
      GUARD_STOP="frozen until $GO_FREEZE_END"
      break
    fi
    BENCH_TRACK="$track" "$BATCH" --model "$BATCH_MODEL" "${BATCH_PLAN_ARGS[@]}"
    BATCH_RC=$?
    if [ "$BATCH_RC" -ne 0 ] && [ "$RUNNER_EXIT" -eq 0 ]; then
      RUNNER_EXIT="$BATCH_RC"
      # The first failed batch gives the reason of the FAIL notice (D17).
      daily_fail "runner: the $track batch exited $BATCH_RC"
      # D27: a failed batch stops the tracks of this model; the next model or
      # the harness failure decides the job.
      if [ "$LIST_MODE" = "1" ]; then break; fi
    fi
  done
  echo "DAILY RUNNER exit=$RUNNER_EXIT"

  # ---- Run list ------------------------------------------------------------------
  RL_RC=0
  RUNLIST_REF="$MODEL"
  if [ "$PLAN_MODE" -eq 1 ] && [ -n "$ROUTE" ]; then RUNLIST_REF="$ROUTE"; fi
  "$H/node_modules/.bin/tsx" "$H/daily-pick.ts" \
    --day-runs "$RUNLIST_REF" --week "$WEEK" --runs-root "$RUNS_ROOT" --pricing "$PRICING" \
    > "$RUNLIST_OUT" || RL_RC=$?
  if [ "$RL_RC" -ne 0 ]; then
    daily_fail "run-list: the run list exited $RL_RC"
    exit 1
  fi
  N_RUNS="$(node -e 'process.stdout.write(String(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).length));' "$RUNLIST_OUT")"
  echo "DAILY RUNS $N_RUNS"

  # ---- Model cycle classification (D27) ------------------------------------------
  RECORD_MODE="model"
  if [ "$LIST_MODE" = "1" ]; then
    CYCLE_INFO="$(classify_model_cycle "$RUNLIST_OUT" "$RUNS_ROOT" "$RUNNER_EXIT")" || CYCLE_INFO=$'harness\t0\t0\tmodel cycle check failed'
    IFS=$'\t' read -r CYCLE CYCLE_SCORED CYCLE_ARTIFACTS FAULT_REASON <<< "$CYCLE_INFO"
    case "$CYCLE" in
      fault)
        if [ -z "$GUARD_STOP" ]; then
          MODEL_FAULT=1
          RECORD_MODE="fault"
        fi
        ;;
      harness)
        HARNESS_FAIL=1
        RECORD_MODE="harness"
        ;;
      scored)
        if [ "$RUNNER_EXIT" -ne 0 ]; then HARNESS_FAIL=1; fi
        ;;
      no-artifacts)
        if [ "$RUNNER_EXIT" -ne 0 ]; then
          HARNESS_FAIL=1
          RECORD_MODE="harness"
        fi
        ;;
      *)
        ;;
    esac
  fi

  # ---- Day record after the batches ----------------------------------------------
  node -e '
const fs = require("node:fs");
const rec = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const ids = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const exitText = process.argv[3];
const guardText = process.argv[4] || null;
const listMode = process.argv[6] === "1";
const mode = process.argv[8] || "model";
const faultReason = process.argv[9] || "model fault";
rec.runner_exit = Number(exitText);
rec.go_guard_stop = guardText;
if (listMode) {
  const models = Array.isArray(rec.models) ? rec.models.slice() : [];
  const faults = Array.isArray(rec.faults) ? rec.faults.slice() : [];
  const pick = JSON.parse(fs.readFileSync(process.argv[7], "utf8"));
  if (mode === "fault") {
    const entry = {
      model: pick.model ?? rec.model ?? null,
      route: pick.route ?? rec.route ?? null,
      plan: pick.plan ?? rec.plan ?? null,
      reason: faultReason,
      run_ids: ids,
      runner_exit: Number(exitText),
    };
    const last = faults.length - 1;
    const same = last >= 0 && faults[last].model === entry.model
      && faults[last].route === entry.route && faults[last].plan === entry.plan;
    if (same) faults[last] = entry; else faults.push(entry);
  } else if (mode === "model") {
    const reason = pick.reason === "resume" ? (rec.reason ?? null) : (pick.reason ?? null);
    const entry = { model: pick.model ?? rec.model ?? null, reason,
      route: pick.route ?? rec.route ?? null, plan: pick.plan ?? rec.plan ?? null,
      run_ids: ids,
      runner_exit: Number(exitText), go_guard_stop: guardText };
    const last = models.length - 1;
    if (last >= 0 && models[last].model === entry.model) { models[last] = entry; } else { models.push(entry); }
  }
  if (models.length > 0) rec.models = models;
  if (faults.length > 0) rec.faults = faults; else delete rec.faults;
  const all = [];
  for (const row of [...models, ...faults]) {
    for (const id of (Array.isArray(row.run_ids) ? row.run_ids : [])) {
      if (!all.includes(id)) all.push(id);
    }
  }
  rec.run_ids = all.length > 0 || mode !== "harness" ? all : ids;
} else {
  rec.run_ids = ids;
}
fs.writeFileSync(process.argv[5], JSON.stringify(rec, null, 2) + "\n");
' "$RECORD" "$RUNLIST_OUT" "$RUNNER_EXIT" "$GUARD_STOP" "$RECORD_TMP" "$LIST_MODE" "$PICK_OUT" "$RECORD_MODE" "$FAULT_REASON" && mv "$RECORD_TMP" "$RECORD"

  # ---- Post-batch steps (D12 steps 5 to 9) --------------------------------------
  POST_OK=1
  if [ "$RUNNER_EXIT" -ne 0 ] || [ "$MODEL_FAULT" = "1" ] || [ "$HARNESS_FAIL" = "1" ]; then
    POST_OK=0
  fi
  if [ "$POST" != "0" ] && [ "$POST_OK" = "1" ]; then
    cd "$H"
    DATA_BACKUP="$TMP_DIR/daily-data-backup-$$"
    rm -rf "$DATA_BACKUP"
    mkdir -p "$DATA_BACKUP"
    for name in benchmark tracks bugfix evidence real-work review model-guide; do
      if [ -f "$ROOT/docs/assets/data/$name.json" ]; then
        cp -p -- "$ROOT/docs/assets/data/$name.json" "$DATA_BACKUP/$name.json" || exit 1
      fi
    done
    WEEK="$WEEK" ./rescore-doctor.sh
    ./recost.sh
    if ! python3 "$H/export-site-data.py"; then
      restore_data_backup
      daily_fail "site: export failed"
      echo "DAILY PUBLISH none"
      echo "DAILY END $(date -Is)"
      exit 1
    fi
    if ! data_export_safe "$DATA_BACKUP"; then
      restore_data_backup
      daily_fail "site: export produced an empty benchmark"
      echo "DAILY PUBLISH none"
      echo "DAILY END $(date -Is)"
      exit 1
    fi
    ./cleanup.sh
  fi

  # ---- Failure and skip decisions (D19, D27) -------------------------------------
  if [ "$LIST_MODE" = "1" ] && [ "$MODEL_FAULT" = "1" ]; then
    daily_fail "model: $MODEL produced no valid run"
    echo "DAILY FAULT route=${ROUTE:-} plan=${PLAN:-} model=$MODEL reason=${FAULT_REASON:-model fault}"
    echo "DAILY PUBLISH none"
    if [ -n "$ROUTE" ]; then
      case ",$EXCLUDED_ROUTES," in
        *",$ROUTE,"*) ;;
        *) EXCLUDED_ROUTES="${EXCLUDED_ROUTES:+$EXCLUDED_ROUTES,}$ROUTE" ;;
      esac
    else
      case ",$EXCLUDED," in
        *",$MODEL,"*) ;;
        *) EXCLUDED="${EXCLUDED:+$EXCLUDED,}$MODEL" ;;
      esac
    fi
    FAULT_RC="$RUNNER_EXIT"
    if [ "$FAULT_RC" -eq 0 ]; then FAULT_RC=1; fi
    send_notice "$FAULT_RC"
    continue
  fi
  if [ "$RUNNER_EXIT" -ne 0 ] || [ "$HARNESS_FAIL" = "1" ]; then
    HARNESS_RC="$RUNNER_EXIT"
    if [ "$HARNESS_RC" -eq 0 ]; then HARNESS_RC=1; fi
    if [ "$HARNESS_FAIL" = "1" ] && [ -z "$LAST_FAIL" ]; then
      daily_fail "runner: the runner produced no scored run"
    fi
    echo "DAILY PUBLISH none"
    if [ "$LIST_MODE" = "1" ]; then
      # A harness-level failure: one FAIL notice and the job stops.
      send_notice "$HARNESS_RC"
      echo "DAILY END $(date -Is)"
      exit 1
    fi
    echo "DAILY END $(date -Is)"
    exit "$RUNNER_EXIT"
  fi
  if [ "$N_RUNS" -eq 0 ] && [ -z "$GUARD_STOP" ]; then
    daily_fail "runs: the runner produced no runs"
    echo "DAILY PUBLISH none"
    if [ "$LIST_MODE" = "1" ]; then
      send_notice 1
      echo "DAILY END $(date -Is)"
      exit 1
    fi
    echo "DAILY END $(date -Is)"
    exit 1
  fi
  # A guard stop is a skip (D19). It still runs the publish below (D15), also
  # when it stops before the first batch.
  if [ -n "$GUARD_STOP" ]; then
    SKIP_REASON="go-guard $GUARD_STOP"
  fi
  if [ "$PUBLISH" = "0" ]; then
    echo "DAILY PUBLISH skipped"
    if [ "$LIST_MODE" = "1" ]; then
      if [ -n "$SKIP_REASON" ]; then
        send_notice 3
        echo "DAILY END $(date -Is)"
        exit 3
      fi
      after_model
      echo "DAILY END $(date -Is)"
      exit 0
    fi
    echo "DAILY END $(date -Is)"
    if [ -n "$SKIP_REASON" ]; then exit 3; fi
    exit 0
  fi
  fi

  # ---- Real-world ingest (soft hook) -------------------------------------------
  # The publish block sits inside the model loop. Moving the call outside it
  # would need a loop rewrite, so a one-shot guard gives one call per job.
  # The ingest never fails the daily job, and a dry run skips it.
  # The timer enables it here; a direct run refuses by default.
  if [ "$DRY_RUN" != "1" ] && [ "$INGEST_DONE" -eq 0 ] && [ -f "$H/model-guide/ingest.sh" ]; then
    INGEST_DONE=1
    INGEST_LOG="$(INGEST_ENABLED=1 INGEST_NO_COMMIT=1 bash "$H/model-guide/ingest.sh" 2>&1)" && INGEST_RC=0 || INGEST_RC=$?
    if [ "$INGEST_RC" -eq 0 ]; then
      echo "DAILY INGEST OK $(date -u +%F)"
      INGEST_PUBLISH=1
    else
      INGEST_REASON="${INGEST_LOG##*$'\n'}"
      echo "DAILY INGEST FAIL ${INGEST_REASON:-unknown}"
    fi
  fi

  # ---- Catalog watch and evidence export (FR-9, FR-9a) --------------------------
  if [ "$WATCH_EXPORT_DONE" -eq 0 ]; then
  WATCH_EXPORT_DONE=1
  # The fetched catalog is an envelope. The watcher reads its public body.
  if [ -n "$CATALOG" ] && [ -f "$CATALOG" ]; then
    if ! node -e '
const fs = require("node:fs");
const doc = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
if (typeof doc.raw_body !== "string") process.exit(2);
const body = JSON.parse(doc.raw_body);
fs.writeFileSync(process.argv[2], JSON.stringify(body) + "\n");
' "$CATALOG" "$WATCH_CATALOG_TMP"; then
      daily_fail "watch: catalog body is unreadable"
      exit 2
    fi
  fi
  WATCH_STATE="${BENCH_WATCH_STATE:-$ROOT/reports/catalog-watch.json}"
  WATCH_ARGS=(--catalog "$WATCH_CATALOG_TMP" --clock "${BENCH_WATCH_CLOCK:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}")
  if [ -f "$WATCH_STATE" ]; then WATCH_ARGS+=(--previous "$WATCH_STATE"); fi
  if ! python3 "$H/watch-catalog.py" "${WATCH_ARGS[@]}" > "$WATCH_TMP"; then
    daily_fail "watch: catalog comparison failed"
    exit 2
  fi
  if ! node -e '
const fs = require("node:fs");
const doc = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
if (!doc || typeof doc !== "object" || !Array.isArray(doc.events)) process.exit(2);
if (doc.record && typeof doc.record === "object") {
  fs.mkdirSync(require("node:path").dirname(process.argv[2]), {recursive:true});
  fs.writeFileSync(process.argv[2], JSON.stringify(doc.record, null, 2) + "\n");
}
const recordPath = process.argv[3];
if (fs.existsSync(recordPath)) {
  const record = JSON.parse(fs.readFileSync(recordPath, "utf8"));
  record.watch_events = doc.events;
  fs.writeFileSync(recordPath, JSON.stringify(record, null, 2) + "\n");
}
' "$WATCH_TMP" "$WATCH_STATE" "$RECORD"; then
    daily_fail "watch: output record is invalid"
    exit 2
  fi
  echo "DAILY WATCH events=$(node -e 'const d=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(d.events.length))' "$WATCH_TMP")"

  # One evidence export follows the watch and real-work read. Exit 3 records a
  # no-change reason; the publication builder still handles other site data.
  EVIDENCE_RC=0
  EVIDENCE_ARGS=(--out "$ROOT/docs/assets/data/evidence.json")
  for path in "${PUBLISH_ALLOW[@]}"; do
    case "$path" in
      "docs/assets/data/benchmark.json"|"docs/assets/data/bugfix.json"|"docs/assets/data/model-guide.json"|"docs/assets/data/real-work.json"|"docs/assets/data/review.json"|"docs/assets/data/tracks.json"|"docs/assets/data/evidence.json")
        EVIDENCE_ARGS+=(--job-output "$path")
        ;;
    esac
  done
  if [ -f "$WATCH_CATALOG_TMP" ]; then EVIDENCE_ARGS+=(--catalog "$WATCH_CATALOG_TMP"); fi
  EVIDENCE_OUTPUT="$(python3 "$H/export-evidence.py" "${EVIDENCE_ARGS[@]}" 2>&1)" || EVIDENCE_RC=$?
  if [ -n "$EVIDENCE_OUTPUT" ]; then printf '%s\n' "$EVIDENCE_OUTPUT"; fi
  if [ "$EVIDENCE_RC" -eq 2 ] || [ "$EVIDENCE_RC" -eq 1 ]; then
    daily_fail "evidence: exporter exited $EVIDENCE_RC"
    exit "$EVIDENCE_RC"
  fi
  if [ "$EVIDENCE_RC" -eq 3 ]; then
    SKIP_REASON="evidence: ${EVIDENCE_OUTPUT##*$'\n'}"
    node -e '
const fs = require("node:fs");
const rec = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
rec.evidence_export_reason = process.argv[2];
fs.writeFileSync(process.argv[3], JSON.stringify(rec, null, 2) + "\n");
' "$RECORD" "$SKIP_REASON" "$RECORD_TMP" && mv "$RECORD_TMP" "$RECORD"
    echo "DAILY EVIDENCE unchanged reason=${SKIP_REASON#evidence: }"
    echo "DAILY PUBLISH none"
    echo "DAILY END $(date -Is)"
    exit 3
  elif [ "$EVIDENCE_RC" -ne 0 ]; then
    daily_fail "evidence: exporter exited $EVIDENCE_RC"
    exit "$EVIDENCE_RC"
  fi
  fi

  # ---- Publish (FR-8, D10, D15, D16) --------------------------------------------
# This section sits at column 0 inside the loop. The benchmark paths come from
# the benchmark allowlist; the ingest paths are added only after a successful
# ingest. The publication is built in a worktree on origin/main, so no local
# commit, staged file, or other path can leave the machine.
cd "$ROOT"
BENCH_PATHS=()
mapfile -t BENCH_PATHS < <(publication_path_set 0)
PUBLISH_PATHS=()
mapfile -t PUBLISH_PATHS < <(publication_path_set "$INGEST_PUBLISH")
if [ "${#PUBLISH_PATHS[@]}" -eq 0 ]; then publish_none_exit; fi

# The publish runs on main only. A detached HEAD counts as the branch `detached`.
BRANCH="$(git symbolic-ref --short HEAD 2>/dev/null || true)"
if [ -z "$BRANCH" ]; then BRANCH="detached"; fi
if [ "$BRANCH" != "main" ]; then
  daily_fail "publish: the branch is $BRANCH, not main"
  echo "DAILY END $(date -Is)"
  exit 1
fi

# The label names the models of the runs of this publish, in run order, each
# once (D10). The run ids are the ones of the current cycle. The body reports
# excluded models from the full day record, including on resume. A guard stop
# with zero runs gets the one-line message of D15. A FR-25 skip day has no run
# list; its message names the skip reason.
if [ "$SKIP_DAY" -eq 1 ]; then
  printf 'Publish daily %s site data: no new runs (%s).\n' "$DAY" "$(printf '%s' "$SKIP_REASON" | sed 's/^go-guard.*/go-guard: budget limit/')" > "$MSG_FILE"
else
node -e '
const fs = require("node:fs");
const path = require("node:path");
const record = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const pick = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
if (Number(process.argv[4]) === 0 && process.argv[5]) {
fs.writeFileSync(process.argv[3], "Publish daily " + record.date + " site data: no new runs (go-guard: budget limit).\n");
process.exit(0);
}
const reason = pick.reason === "resume" ? "resume" : record.reason;
const runIds = JSON.parse(fs.readFileSync(process.argv[6], "utf8"));
const labels = [];
for (const id of runIds) {
let model = null;
try {
model = JSON.parse(fs.readFileSync(path.join(process.argv[7], id, "artifacts", "provenance.json"), "utf8")).model;
} catch {}
if (typeof model !== "string" || model === "") continue;
const bare = model.slice(model.lastIndexOf("/") + 1);
if (!labels.includes(bare)) labels.push(bare);
}
const label = labels.length ? labels.join(", ") : pick.model;
const series = process.argv[8] === "1" ? "plan results" : "OpenCode Go results";
const planNote = process.argv[8] === "1" && typeof pick.plan === "string" && pick.plan !== "" ? " on " + pick.plan : "";
const lines = ["Publish daily " + record.date + " " + series + ": " + label + planNote + " (" + reason + ").", ""];
const ex = record.excluded ?? {};
for (const key of ["unpriced", "gone", "unservable"]) {
if ((ex[key] ?? []).length) lines.push(key.charAt(0).toUpperCase() + key.slice(1) + ": " + ex[key].join(", "));
}
fs.writeFileSync(process.argv[3], lines.join("\n") + "\n");
' "$RECORD" "$PICK_OUT" "$MSG_FILE" "$N_RUNS" "$GUARD_STOP" "$RUNLIST_OUT" "$RUNS_ROOT" "$PLAN_MODE"
fi

# Fetch before the worktree, so the publication starts at origin/main and no
# local commit enters the outgoing range.
if ! git fetch origin; then
  daily_fail "push: fetch failed; the commit is local"
  echo "DAILY END $(date -Is)"
  exit 1
fi
PUBLISH_BASE="$(git rev-parse --verify origin/main 2>/dev/null || true)"
if [ -z "$PUBLISH_BASE" ]; then
  daily_fail "push: no origin/main"
  echo "DAILY END $(date -Is)"
  exit 1
fi
if ! publication_worktree_add "$PUBLISH_BASE"; then
  daily_fail "publish: the publication worktree failed"
  echo "DAILY END $(date -Is)"
  exit 1
fi

# Stage, commit, and scan the whole outgoing range before the push. A failed
# ingest or a leaking ingest output drops only the ingest paths; the benchmark
# publication still goes out.
publication_prepare
PREP_RC=$?
if [ "$PREP_RC" -eq 2 ]; then publish_none_exit; fi
if { [ "$PREP_RC" -eq 3 ] || [ "$PREP_RC" -eq 4 ]; } && [ "$INGEST_PUBLISH" -eq 1 ] && [ "${#BENCH_PATHS[@]}" -gt 0 ]; then
  echo "DAILY INGEST SKIPPED"
  INGEST_PUBLISH=0
  PUBLISH_PATHS=("${BENCH_PATHS[@]}")
  publication_prepare
  PREP_RC=$?
fi
if [ "$PREP_RC" -eq 2 ]; then publish_none_exit; fi
if [ "$PREP_RC" -ne 0 ]; then
  if [ "$PREP_RC" -eq 3 ]; then
    daily_fail "publish: leak in the publication candidate"
  elif [ "$PREP_RC" -eq 4 ]; then
    daily_fail "publish: published row check failed"
  else
    daily_fail "publish: candidate construction failed"
  fi
  echo "DAILY END $(date -Is)"
  exit 1
fi

# The push is a fast-forward of the publication commit (D16). It never forces,
# and it carries no other local commit.
PUSHED=""
for _ in 1 2 3; do
  if git push origin "${DOCS_SHA}:main"; then PUSHED=1; break; fi
  sleep 60
done
if [ -z "$PUSHED" ]; then
  daily_fail "publish: git push failed after 3 attempts; the commit is local"
  echo "DAILY END $(date -Is)"
  exit 1
fi
publication_worktree_remove
# Bring local main up to the published data, so the next export starts from the
# live rows. The generated files in the work tree are published or refused by
# now, and they would block the merge. Local commits stay local.
git fetch origin >/dev/null 2>&1 || true
for rel in "${PUBLISH_ALLOW[@]}"; do
  # A file that is new in this publication is still untracked here.
  git checkout -q HEAD -- "$rel" 2>/dev/null ||
    { git cat-file -e "origin/main:$rel" 2>/dev/null && rm -f -- "$rel"; }
done
if ! git merge -q --no-edit origin/main >/dev/null 2>&1; then
  git merge --abort >/dev/null 2>&1 || true
  echo "DAILY SYNC failed: local main does not hold the published data"
fi
PUSH_OLD="$(git rev-parse --short "$PUBLISH_BASE")"
PUSH_NEW="$(git rev-parse --short "$DOCS_SHA")"
PUSH_COMMITS="$(git rev-list --count "$PUBLISH_BASE..$DOCS_SHA")"
PUSH_DONE=1
echo "DAILY PUSH $PUSH_OLD..$PUSH_NEW commits=$PUSH_COMMITS"
echo "DAILY PUBLISH $PUSH_NEW"
  # FR-25: a push on a skip day exits 0.
  if [ "$SKIP_DAY" -eq 1 ]; then
    echo "DAILY END $(date -Is)"
    exit 0
  fi
  if [ -n "$SKIP_REASON" ]; then
    if [ "$LIST_MODE" = "1" ]; then
      send_notice 3
      echo "DAILY END $(date -Is)"
      exit 3
    fi
    echo "DAILY END $(date -Is)"
    exit 3
  fi
  if [ "$LIST_MODE" = "1" ]; then
    # One PUBLISH notice per model, then the next model of the day.
    send_notice 0
    after_model
    continue
  fi
  echo "DAILY END $(date -Is)"
  exit 0
done
