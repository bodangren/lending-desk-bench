#!/usr/bin/env bash
# Daily model schedule (track daily_model_schedule): refresh the model list,
# pick one model, guard each batch, and publish the site data.
# The selector lives in harness/daily-pick.ts. The job owns writes and publishes.
#
# The schedule uses harness/systemd/lending-desk-daily.timer with Persistent=false.
# The matching service is harness/systemd/lending-desk-daily.service.
# Do not install these units in this track.
# The timer runs every night at 01:00 local time. Each day is a UTC date.
# The job commits only docs/ and pushes main as a fast-forward (D16). A guard
# stop with zero runs still publishes the site data (D15).
# Exit codes of a live run (D19): 0 for a full day with a passed push, 3 for a
# skip, and 1, 2, 130, or 143 for a failure. A live run sends one line to the
# PM at the end of the EXIT path (D17). A dry run sends nothing.
#
# Test seams: BENCH_RUNS_ROOT, BENCH_PRICING_PATH, BENCH_DAILY_DIR,
# BENCH_DAILY_DATE, BENCH_DAILY_CATALOG, BENCH_DAILY_SERVED,
# BENCH_DAILY_PUBLISH, BENCH_DAILY_LOCK, BENCH_DAILY_QUOTA_CMD,
# BENCH_DAILY_BATCH, BENCH_DAILY_POST, BENCH_DAILY_SELECT,
# BENCH_DAILY_NOTIFY_CMD, BENCH_DAILY_PM_CONFIG, BENCH_DAILY_CGROUP_FILE, and
# BENCH_DAILY_NOTIFY_LIVE, BENCH_DAILY_ROUTES_CONFIG,
# BENCH_DAILY_RA_QUOTA_BIN (the local read-only quota tool),
# BENCH_DAILY_RA_MARKS, and BENCH_DAILY_CHECK_NOW.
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
MODEL=""
NEW_FLAG="no"
PICK_REASON=""
BOARD=""
BOARD_NEW=0
DUE=0
LOCAL_DATE=""
EXCLUDED=""
MODELS_RAN=0
NOTICE_SENT=0
# The ingest runs at most once per live job, before the first publish commit.
INGEST_DONE=0
INGEST_PUBLISH=0
PUBLISH_SCAN=""
PUB_WT=""
# Only these generated paths may enter a publish commit.
PUBLISH_ALLOW=(
  "docs/assets/data/benchmark.json"
  "docs/assets/data/tracks.json"
  "docs/assets/data/real-work.json"
  "docs/assets/data/model-guide.json"
  "docs/assets/data/review.json"
  "docs/index.html"
  "docs/real-work.html"
  "docs/review.html"
)
# The ingest-generated subset is dropped when the ingest is skipped.
INGEST_ALLOW=(
  "docs/assets/data/real-work.json"
  "docs/assets/data/model-guide.json"
  "docs/assets/data/review.json"
  "docs/index.html"
  "docs/real-work.html"
  "docs/review.html"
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
REFILL_QUOTA="$TMP_DIR/daily-refill-quota-$$"
REFILL_MARKS="$TMP_DIR/daily-refill-marks-$$"
ROUTE_FILE="$TMP_DIR/daily-route-$$"
BATCH_FILE="$TMP_DIR/daily-batch-model-$$"
ELIG_OUT="$TMP_DIR/daily-eligibility-$$"
SELERR_FILE="$TMP_DIR/daily-select-error-$$"
RUNLIST_OUT="$TMP_DIR/daily-runlist-$$"
CATALOG_TMP="$TMP_DIR/daily-catalog-$$"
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
  if [ -n "${BENCH_DAILY_NOTIFY_CMD:-}" ]; then
    echo "DAILY NOTIFY $line"
    "$BENCH_DAILY_NOTIFY_CMD" "$line" >/dev/null 2>&1 || send_rc=$?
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
  timeout 30 openchamber session send --session "$pm" --dir /home/daniebo/Desktop/advantage-pr --prompt "$line" >/dev/null 2>&1 || send_rc=$?
  if [ "$send_rc" -eq 124 ]; then
    echo "DAILY NOTIFY failed: the send timed out"
  elif [ "$send_rc" -ne 0 ]; then
    echo "DAILY NOTIFY failed: openchamber exited $send_rc"
  fi
  return 0
}

# The EXIT path. The notice goes last, after the OpenCode job folder cleanup,
# so a signal stop sends its line too.
daily_exit() {
  local rc=$?
  rm -f "$PICK_OUT" "$RUNLIST_OUT" "$CATALOG_TMP" "$SERVED_TMP" "$REFILL_QUOTA" "$REFILL_MARKS" "$ROUTE_FILE" "$BATCH_FILE" "$ELIG_OUT" "$SELERR_FILE" "$MSG_FILE" "$RECORD_TMP" "$SELFCHECK_MARKER" "$PUBLISH_DIFF" 2>/dev/null
  rm -rf "$PUBLISH_SCAN"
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

# Stage the allowlisted files, commit them, and check the complete outgoing
# range. Exit 2 means no generated file changed; exit 3 means a leak; exit 1
# means a failed check.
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
  return 0
}

publish_none_exit() {
  echo "DAILY PUBLISH none"
  if [ -z "$SKIP_REASON" ]; then SKIP_REASON="no docs change"; fi
  if [ "$LIST_MODE" = "1" ]; then send_notice 3; fi
  echo "DAILY END $(date -Is)"
  exit 3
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
if (!spec || typeof spec !== "object") process.exit(1);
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
  if [ "$LIST_MODE" = "1" ] && [ "$MODELS_RAN" -ge "$MAX_MODELS" ]; then
    echo "DAILY STOP max-models $MODELS_RAN"
    echo "DAILY END $(date -Is)"
    exit 0
  fi
}

# No new list model is left. The first cycle is the pinned skip; a later cycle
# is the D27 caught-up stop. The Phase 6 text keeps the older reason.
no_model_end() {
  if [ "$MODELS_RAN" -eq 0 ]; then
    if [ "$LIST_MODE" = "1" ]; then
      echo "DAILY SKIP no high-use model"
      SKIP_REASON="no high-use model"
    else
      echo "DAILY SKIP no eligible model"
      SKIP_REASON="no eligible model"
    fi
    echo "DAILY PUBLISH none"
    echo "DAILY END $(date -Is)"
    exit "$SKIP_RC"
  fi
  echo "DAILY STOP caught up"
  echo "DAILY END $(date -Is)"
  exit 0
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
  HEAVY="/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh"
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

# ---- Catalog fetch (FR-1, D8) --------------------------------------------------
CATALOG="${BENCH_DAILY_CATALOG:-}"
if [ -z "$CATALOG" ]; then
  CATALOG_PATH="$ROOT/reports/go-catalog-$WEEK.json"
  if ! "$H/node_modules/.bin/tsx" "$H/go-cost.ts" --catalog > "$CATALOG_TMP" || [ ! -s "$CATALOG_TMP" ]; then
    daily_fail "catalog: the catalog fetch failed"
    exit 1
  fi
  if ! node -e '
const c = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
if (!Array.isArray(c.live) || c.live.length === 0 || !c.live.every(x => typeof x === "string")) process.exit(1);
' "$CATALOG_TMP"; then
    daily_fail "catalog: the fetched catalog is empty, not JSON, or has no live models"
    exit 1
  fi
  mv "$CATALOG_TMP" "$CATALOG_PATH"
  CATALOG="$CATALOG_PATH"
elif [ ! -s "$CATALOG" ] || ! node -e '
const c = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
if (!Array.isArray(c.live) || c.live.length === 0 || !c.live.every(x => typeof x === "string")) process.exit(1);
' "$CATALOG"; then
  daily_fail "catalog: $CATALOG is empty, not JSON, or has no live models"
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

# ---- Refill policy (PM order 2026-11-30, review A r2) ---------------------------
# Production must prove policy before any batch. Only an explicit fake seam
# (BENCH_DAILY_SELECT or VITEST) may skip that proof in a test. A failed
# initial read, a failed refresh, a missing config, tool or marks file all
# stop the job; no paid route can run on an unproven snapshot.
FAKE_MODE=0
if [ -n "${BENCH_DAILY_SELECT:-}" ] || [ -n "${VITEST:-}" ] || [ "${BENCH_DAILY_POLICY_FAKE:-}" = "1" ]; then
  FAKE_MODE=1
fi
ROUTES_CONFIG="${BENCH_DAILY_ROUTES_CONFIG:-$HOME/.config/ra-quota/routes.json}"
RA_QUOTA_BIN="${BENCH_DAILY_RA_QUOTA_BIN:-/home/daniebo/Desktop/advantage-pr/scripts/jobs/ra-quota}"
# ra-quota derives the marks path from its cache directory unless
# RA_QUOTA_MARKS overrides it. `status --json` omits marks, so the job reads
# the marks file itself. An absent file is "no active marks"; an unreadable or
# malformed file is a policy fault.
CACHE_FILE="${RA_QUOTA_CACHE:-/tmp/ra-quota-cache.json}"
MARKS_DIR="${CACHE_FILE%/*}"
RA_MARKS="${BENCH_DAILY_RA_MARKS:-${RA_QUOTA_MARKS:-$MARKS_DIR/ra-quota-marks.json}}"

refresh_refill() {
  [ -r "$ROUTES_CONFIG" ] || return 1
  [ -x "$RA_QUOTA_BIN" ] || return 1
  "$RA_QUOTA_BIN" --fresh status --json > "$REFILL_QUOTA" 2>/dev/null || return 1
  node -e '
const doc = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
if (!doc || typeof doc !== "object" || Array.isArray(doc)) process.exit(1);
' "$REFILL_QUOTA" >/dev/null 2>&1 || return 1
  if [ -e "$RA_MARKS" ]; then
    [ -r "$RA_MARKS" ] || return 1
    node -e '
const doc = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
if (!doc || typeof doc !== "object" || Array.isArray(doc) || !doc.marks
  || typeof doc.marks !== "object" || Array.isArray(doc.marks)) process.exit(1);
process.stdout.write(JSON.stringify({ marks: doc.marks }));
' "$RA_MARKS" > "$REFILL_MARKS" 2>/dev/null || return 1
  else
    printf '{"marks":{}}\n' > "$REFILL_MARKS"
  fi
}

POLICY_OK=0
# A fake environment without an explicit quota stub never reaches the real
# quota tool. Production has no seam and always attempts the policy read.
if [ "$FAKE_MODE" -eq 1 ] && [ -z "${BENCH_DAILY_RA_QUOTA_BIN:-}" ]; then
  :
elif refresh_refill; then POLICY_OK=1; fi
if [ "$FAKE_MODE" -eq 0 ] && [ "$POLICY_OK" -eq 0 ]; then
  echo "DAILY SKIP policy unavailable"
  SKIP_REASON="policy unavailable"
  echo "DAILY PUBLISH none"
  echo "DAILY END $(date -Is)"
  exit "$SKIP_RC"
fi

# Admission proves a new model; execution rechecks cost, plan and marks for
# each batch without repeating the current-week exclusion after a run exists.
check_route() {
  local phase="${1:-admission}"
  [ "$FAKE_MODE" -eq 1 ] && return 0
  [ "$POLICY_OK" -eq 1 ] || return 1
  refresh_refill || return 1
  local args=(--check-route "$ROUTE" --phase "$phase" --catalog "$CATALOG" --served "$SERVED"
    --date "$DAY" --runs-root "$RUNS_ROOT" --pricing "$PRICING" --day-dir "$DAYS_DIR"
    --routes "$ROUTES_CONFIG" --quota "$REFILL_QUOTA" --marks "$REFILL_MARKS"
    --now "${BENCH_DAILY_CHECK_NOW:-$(date -Is)}")
  if [ -n "$BOARD" ]; then args+=(--board "$BOARD"); fi
  if [ -n "$EXCLUDED" ]; then args+=(--exclude "$EXCLUDED"); fi
  "$H/node_modules/.bin/tsx" "$H/daily-pick.ts" "${args[@]}" > "$ELIG_OUT" 2>/dev/null || return 1
  node -e '
const doc = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
process.exit(doc.ok === true && doc.route === process.argv[2] ? 0 : 1);
' "$ELIG_OUT" "$ROUTE" >/dev/null 2>&1 || return 1
  return 0
}

# ---- Selection -----------------------------------------------------------------
# A selector seam supports exit-code tests. Production uses daily-pick.ts. The
# job always passes the board file (D23), and the tried models as the exclude
# list of D26.
select_model() {
  SELECT_RC=0
  local pick_args=(--catalog "$CATALOG" --served "$SERVED" --date "$DAY"
    --runs-root "$RUNS_ROOT" --pricing "$PRICING" --day-dir "$DAYS_DIR")
  if [ -n "$BOARD" ]; then pick_args+=(--board "$BOARD"); fi
  if [ -n "$EXCLUDED" ]; then pick_args+=(--exclude "$EXCLUDED"); fi
  if [ "$POLICY_OK" -eq 1 ]; then
    pick_args+=(--routes "$ROUTES_CONFIG" --quota "$REFILL_QUOTA"
      --marks "$REFILL_MARKS" --now "${BENCH_DAILY_CHECK_NOW:-$(date -Is)}")
  fi
  if [ -n "${BENCH_DAILY_SELECT:-}" ]; then
    "$BENCH_DAILY_SELECT" "${pick_args[@]}" > "$PICK_OUT" || SELECT_RC=$?
  else
    "$H/node_modules/.bin/tsx" "$H/daily-pick.ts" "${pick_args[@]}" > "$PICK_OUT" || SELECT_RC=$?
  fi
}

# ---- Go quota guard (D12) -------------------------------------------------------
# Read from the seam or from the OpenChamber local endpoint. A live read uses
# only the first instance port and only GET /api/quota/opencode-go.
guard_read() {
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
    echo "DAILY SKIP go-guard: read failed"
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
      echo "DAILY SKIP go-guard: read failed"
      GUARD_STOP="read failed"
      return 1
      ;;
  esac
  IFS=$'\t' read -r weekly_state weekly_value monthly_state monthly_value <<< "$parse"
  case "$weekly_state" in
    missing)
      echo "DAILY SKIP go-guard: missing field"
      GUARD_STOP="missing field"
      return 1
      ;;
    invalid)
      echo "DAILY SKIP go-guard: not a number"
      GUARD_STOP="not a number"
      return 1
      ;;
    valid) ;;
    *)
      echo "DAILY SKIP go-guard: read failed"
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
    echo "DAILY SKIP go-guard: weekly value $weekly_value is below 0"
    GUARD_STOP="weekly value $weekly_value is below 0"
    return 1
  fi
  if [ "$comparison_rc" -eq 2 ] && [ "$comparison" = "above-80" ]; then
    echo "DAILY SKIP go-guard: weekly used $weekly_value percent"
    GUARD_STOP="weekly used $weekly_value percent"
    return 1
  fi
  if [ "$comparison_rc" -ne 0 ] || [ "$comparison" != "within" ]; then
    echo "DAILY SKIP go-guard: read failed"
    GUARD_STOP="read failed"
    return 1
  fi
  case "$monthly_state" in
    missing)
      echo "DAILY SKIP go-guard: monthly missing field"
      GUARD_STOP="monthly missing field"
      return 1
      ;;
    invalid)
      echo "DAILY SKIP go-guard: monthly not a number"
      GUARD_STOP="monthly not a number"
      return 1
      ;;
    valid) ;;
    *)
      echo "DAILY SKIP go-guard: read failed"
      GUARD_STOP="read failed"
      return 1
      ;;
  esac
  # D18, amended on 2026-11-15: the monthly stop is "at or above 100".
  comparison_rc=0
  comparison="$(DAILY_GUARD_VALUE="$monthly_value" node -e '
const n = Number(process.env.DAILY_GUARD_VALUE);
if (!Number.isFinite(n)) process.exit(88);
if (n < 0) { process.stdout.write("below-zero"); process.exit(1); }
if (n >= 100) { process.stdout.write("at-or-above-100"); process.exit(2); }
process.stdout.write("within");
' )" || comparison_rc=$?
  if [ "$comparison_rc" -eq 1 ] && [ "$comparison" = "below-zero" ]; then
    echo "DAILY SKIP go-guard: monthly value $monthly_value is below 0"
    GUARD_STOP="monthly value $monthly_value is below 0"
    return 1
  fi
  if [ "$comparison_rc" -eq 2 ] && [ "$comparison" = "at-or-above-100" ]; then
    echo "DAILY SKIP go-guard: monthly used $monthly_value percent"
    GUARD_STOP="monthly used $monthly_value percent"
    return 1
  fi
  if [ "$comparison_rc" -ne 0 ] || [ "$comparison" != "within" ]; then
    echo "DAILY SKIP go-guard: read failed"
    GUARD_STOP="read failed"
    return 1
  fi
  echo "DAILY GO-GUARD weekly=$weekly_value monthly=$monthly_value"
  return 0
}

# ---- The catch-up loop (D22, D26, D27) -------------------------------------------
# One job run repeats the model cycle while a new list model exists, the guard
# passes before the model, the local time is before the last start, and fewer
# than the maximum number of models ran.
while :; do
  ROUTE=""
  BATCH_MODEL=""
  RESUMED=0
  if [ -f "$RECORD" ]; then RESUMED=1; fi
  select_model
  if [ "$SELECT_RC" -eq 3 ]; then
    no_model_end
  fi
  if [ "$SELECT_RC" -ne 0 ]; then
    daily_fail "pick: the selector exited $SELECT_RC"
    exit "$SELECT_RC"
  fi
  MODEL="$(node -e '
process.stdout.write(String(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).model ?? ""));
' "$PICK_OUT")"
  NEW_FLAG="$(node -e '
process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).new === true ? "yes" : "no");
' "$PICK_OUT")"
  PICK_REASON="$(node -e '
process.stdout.write(String(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).reason ?? ""));
' "$PICK_OUT")"
  # Bind the typed selection to one exact route before any write or batch.
  # A bare reason string never authorises a different model or provider, and
  # reason=widen/retest must carry a route that matches the model (F4).
  if ! node -e '
const fs = require("node:fs");
const pick = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const price = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const ok = (reason) => { fs.writeFileSync(process.argv[3], reason); process.exit(1); };
if (!pick || typeof pick !== "object" || typeof pick.model !== "string" || pick.model === "") ok("bad schema");
if (pick.schema !== undefined && pick.schema !== 1) ok("bad schema");
if (pick.date !== undefined && typeof pick.date !== "string") ok("bad schema");
// Older selector seams emit a route as the model and no schema or date. The
// two refill reasons always need an explicit, typed route.
const reasons = new Set(["untested", "stalest", "resume", "widen", "retest", "new", "none"]);
if (typeof pick.reason !== "string" || !reasons.has(pick.reason)) ok("bad reason");
const refill = pick.reason === "widen" || pick.reason === "retest";
if (refill && typeof pick.route !== "string") ok("no route");
const provider = String(price.provider || "opencode-go");
let model = pick.model;
let route = pick.route;
if (route === undefined && model.includes("/")) { route = model; model = model.slice(model.lastIndexOf("/") + 1); }
else if (route === undefined) route = `${provider}/${model}`;
if (typeof route !== "string") ok("bad route");
const sep = route.indexOf("/");
if (sep < 1 || sep === route.length - 1) ok("bad route");
if (route.slice(sep + 1) !== model) ok("route model mismatch");
const routeProvider = route.slice(0, sep);
if (routeProvider !== "volcengine-agent-plan" && routeProvider !== provider) ok("route provider mismatch");
if (routeProvider === "volcengine-agent-plan" && route !== "volcengine-agent-plan/glm-5.3-flash") ok("unsupported route");
fs.writeFileSync(process.argv[4], route + "\n");
fs.writeFileSync(process.argv[5], routeProvider === "volcengine-agent-plan" ? route + "\n" : model + "\n");
process.exit(0);
' "$PICK_OUT" "$PRICING" "$SELERR_FILE" "$ROUTE_FILE" "$BATCH_FILE" 2>/dev/null; then
    SELERR="$(cat "$SELERR_FILE" 2>/dev/null || true)"
    echo "DAILY SKIP invalid selection: $SELERR"
    SKIP_REASON="invalid selection: $SELERR"
    echo "DAILY END $(date -Is)"
    exit "$SKIP_RC"
  fi
  ROUTE="$(cat "$ROUTE_FILE")"
  BATCH_MODEL="$(cat "$BATCH_FILE")"
  if [ -z "$MODEL" ]; then
    daily_fail "pick: the selector returned no model with exit 0"
    exit 2
  fi
  NOTICE_SENT=0
  # The safety net of D26: a pick that ignores the exclude list never runs a
  # model twice in one job run.
  case ",$EXCLUDED," in
    *",$MODEL,"*) no_model_end ;;
  esac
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
    # D26: the chosen model must be on the pick list, except for the two
    # refill branches and a same-day resume that keeps a validated route.
    # Any other pick outside the list is still refused.
    case "$PICK_REASON" in
      widen|retest) ;;
      resume)
        if [ -z "$ROUTE" ] && ! model_on_list "$MODEL"; then
          echo "DAILY SKIP not high-use: $MODEL"
          SKIP_REASON="not high-use: $MODEL"
          echo "DAILY END $(date -Is)"
          exit "$SKIP_RC"
        fi
        ;;
      *)
        if ! model_on_list "$MODEL"; then
          echo "DAILY SKIP not high-use: $MODEL"
          SKIP_REASON="not high-use: $MODEL"
          echo "DAILY END $(date -Is)"
          exit "$SKIP_RC"
        fi
        ;;
    esac
  fi
  if [ -n "$HEAVY" ] && [ ! -x "$HEAVY" ]; then
    daily_fail "heavy: heavy-run.sh is missing"
    echo "DAILY END $(date -Is)"
    exit 2
  fi

  # Admission: a new model must be eligible now, including the current-week
  # exclusion. A same-day resume was admitted earlier and only needs the
  # per-batch checks below.
  if [ "$RESUMED" -eq 0 ] && ! check_route admission; then
    echo "DAILY SKIP route ineligible: $ROUTE"
    SKIP_REASON="route ineligible: $ROUTE"
    echo "DAILY END $(date -Is)"
    exit "$SKIP_RC"
  fi

  # ---- Dry run -----------------------------------------------------------------
  # One guard read precedes the four planned batch dry runs. It never calls a model.
  if [ "$DRY_RUN" = "1" ]; then
    GUARD_STOP=""
    if ! guard_read; then
      echo "DAILY DRY-RUN planned=0"
      echo "DAILY END $(date -Is)"
      exit 0
    fi
    PLANNED=0
    for track in build bugfix tests change; do
      track_out="$(BENCH_TRACK="$track" "$BATCH" --dry-run --model "$BATCH_MODEL" 2>&1)" || {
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

  # ---- Day record before the first batch (FR-6, D12) ----------------------------
  # A resume keeps the original selection facts. Only run_ids and runner_exit
  # change during the run; go_guard_stop records the current day's stop reason.
  # The D27 models array keeps one entry per model of the day.
  mkdir -p "$DAYS_DIR"
  if [ -f "$RECORD" ]; then
    node -e '
const fs = require("node:fs");
const rec = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
rec.run_ids = [];
rec.runner_exit = null;
rec.go_guard_stop = null;
if (process.argv[3] === "1" && !Array.isArray(rec.models)) rec.models = [];
fs.writeFileSync(process.argv[2], JSON.stringify(rec, null, 2) + "\n");
' "$RECORD" "$RECORD_TMP" "$LIST_MODE" && mv "$RECORD_TMP" "$RECORD"
  else
    node -e '
const fs = require("node:fs");
const pick = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
pick.run_ids = [];
pick.runner_exit = null;
pick.go_guard_stop = null;
if (process.argv[3] === "1") pick.models = [];
fs.writeFileSync(process.argv[2], JSON.stringify(pick, null, 2) + "\n");
' "$PICK_OUT" "$RECORD_TMP" "$LIST_MODE" && mv "$RECORD_TMP" "$RECORD"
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
    PRICE_SHA="$(sha256sum "$H/go-pricing.json" | cut -d' ' -f1)"
    PRICE_MARKER="$ROOT/reports/go-pricing.sha"
    if [ ! -f "$PRICE_MARKER" ] || [ "$(cat "$PRICE_MARKER")" != "$PRICE_SHA" ]; then
      ./recost.sh
    fi
    mkdir -p "$ROOT/reports"
    printf '%s\n' "$PRICE_SHA" > "$PRICE_MARKER"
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
    if ! guard_read; then
      break
    fi
    if ! check_route execution; then
      echo "DAILY SKIP route ineligible: $ROUTE"
      SKIP_REASON="route ineligible: $ROUTE"
      GUARD_STOP="route ineligible: $ROUTE"
      break
    fi
    BENCH_TRACK="$track" "$BATCH" --model "$BATCH_MODEL"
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

  # ---- Post-batch steps (D12 steps 5 to 9) --------------------------------------
  if [ "$POST" != "0" ]; then
    cd "$H"
    WEEK="$WEEK" ./rescore-doctor.sh
    ./recost.sh
    python3 "$H/export-site-data.py"
    python3 "$H/generate-model-pages.py"
    ./cleanup.sh
  fi

  # ---- Run list ------------------------------------------------------------------
  RL_RC=0
  "$H/node_modules/.bin/tsx" "$H/daily-pick.ts" \
    --day-runs "${ROUTE:-$MODEL}" --week "$WEEK" --runs-root "$RUNS_ROOT" --pricing "$PRICING" \
    > "$RUNLIST_OUT" || RL_RC=$?
  if [ "$RL_RC" -ne 0 ]; then
    daily_fail "run-list: the run list exited $RL_RC"
    exit 1
  fi
  N_RUNS="$(node -e 'process.stdout.write(String(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).length));' "$RUNLIST_OUT")"
  echo "DAILY RUNS $N_RUNS"

  # ---- Day record after the batches ----------------------------------------------
  node -e '
const fs = require("node:fs");
const rec = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const ids = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const exitText = process.argv[3];
const guardText = process.argv[4] || null;
rec.runner_exit = Number(exitText);
rec.go_guard_stop = guardText;
if (process.argv[6] === "1") {
  const pick = JSON.parse(fs.readFileSync(process.argv[7], "utf8"));
  const reason = pick.reason === "resume" ? (rec.reason ?? null) : (pick.reason ?? null);
  const entry = { model: pick.model ?? rec.model ?? null, reason,
    route: pick.route ?? rec.route ?? null, run_ids: ids,
    runner_exit: Number(exitText), go_guard_stop: guardText };
  const models = Array.isArray(rec.models) ? rec.models.slice() : [];
  const last = models.length - 1;
  if (last >= 0 && models[last].model === entry.model) { models[last] = entry; } else { models.push(entry); }
  rec.models = models;
  const all = [];
  for (const row of models) {
    for (const id of (Array.isArray(row.run_ids) ? row.run_ids : [])) {
      if (!all.includes(id)) all.push(id);
    }
  }
  rec.run_ids = all;
} else {
  rec.run_ids = ids;
}
fs.writeFileSync(process.argv[5], JSON.stringify(rec, null, 2) + "\n");
' "$RECORD" "$RUNLIST_OUT" "$RUNNER_EXIT" "$GUARD_STOP" "$RECORD_TMP" "$LIST_MODE" "$PICK_OUT" && mv "$RECORD_TMP" "$RECORD"

  # ---- Failure and skip decisions (D19, D27) -------------------------------------
  if [ "$RUNNER_EXIT" -ne 0 ]; then
    if [ "$LIST_MODE" = "1" ] && [ "$N_RUNS" -gt 0 ]; then
      # A model-level failure: one FAIL notice, and the loop goes on.
      daily_fail "model: $MODEL produced no valid run"
      echo "DAILY PUBLISH none"
      send_notice "$RUNNER_EXIT"
      after_model
      continue
    fi
    echo "DAILY PUBLISH none"
    if [ "$LIST_MODE" = "1" ]; then
      # A harness-level failure: one FAIL notice and the job stops.
      send_notice "$RUNNER_EXIT"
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

# ---- Publish (FR-8, D10, D15, D16) --------------------------------------------
# This section sits at column 0 inside the loop. The benchmark paths come from
# the benchmark allowlist; the ingest paths are added only after a successful
# ingest. The publication is built in a worktree on origin/main, so no local
# commit, staged file, or other path can leave the machine.
cd "$ROOT"
BENCH_PATHS=()
for rel in "${PUBLISH_ALLOW[@]}"; do
  DROP=0
  for ing in "${INGEST_ALLOW[@]}"; do
    if [ "$rel" = "$ing" ]; then DROP=1; break; fi
  done
  if [ "$DROP" -eq 0 ] && [ -e "$rel" ]; then BENCH_PATHS+=("$rel"); fi
done
PUBLISH_PATHS=("${BENCH_PATHS[@]}")
if [ "$INGEST_PUBLISH" -eq 1 ]; then
  for rel in "${INGEST_ALLOW[@]}"; do
    if [ -e "$rel" ]; then PUBLISH_PATHS+=("$rel"); fi
  done
fi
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
# with zero runs gets the one-line message of D15.
node -e '
const fs = require("node:fs");
const path = require("node:path");
const record = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const pick = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
if (Number(process.argv[4]) === 0 && process.argv[5]) {
fs.writeFileSync(process.argv[3], "Publish daily " + record.date + " site data: no new runs (go-guard: " + process.argv[5] + ").\n");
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
const lines = ["Publish daily " + record.date + " OpenCode Go results: " + label + " (" + reason + ").", ""];
const ex = record.excluded ?? {};
for (const key of ["unpriced", "gone", "unservable"]) {
if ((ex[key] ?? []).length) lines.push(key.charAt(0).toUpperCase() + key.slice(1) + ": " + ex[key].join(", "));
}
fs.writeFileSync(process.argv[3], lines.join("\n") + "\n");
' "$RECORD" "$PICK_OUT" "$MSG_FILE" "$N_RUNS" "$GUARD_STOP" "$RUNLIST_OUT" "$RUNS_ROOT"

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
if [ "$PREP_RC" -eq 3 ] && [ "$INGEST_PUBLISH" -eq 1 ] && [ "${#BENCH_PATHS[@]}" -gt 0 ]; then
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
# A normal fetch and fast-forward brings local main up to date when it has no
# local commits of its own. Otherwise local main stays as it was.
git fetch origin >/dev/null 2>&1 || true
CURRENT_REMOTE="$(git rev-parse --verify origin/main 2>/dev/null || true)"
if [ -n "$CURRENT_REMOTE" ] && git merge-base --is-ancestor HEAD "$CURRENT_REMOTE"; then
  git merge --ff-only "$CURRENT_REMOTE" >/dev/null 2>&1 || true
fi
PUSH_OLD="$(git rev-parse --short "$PUBLISH_BASE")"
PUSH_NEW="$(git rev-parse --short "$DOCS_SHA")"
PUSH_COMMITS="$(git rev-list --count "$PUBLISH_BASE..$DOCS_SHA")"
PUSH_DONE=1
echo "DAILY PUSH $PUSH_OLD..$PUSH_NEW commits=$PUSH_COMMITS"
echo "DAILY PUBLISH $PUSH_NEW"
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
