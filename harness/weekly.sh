#!/usr/bin/env bash
# Weekly OpenCode Go matrix: catalog fetch, public catalog and served list,
# rescore if the harness hashes changed, then No Skills + Skills runs
# per High Usage model on all four tracks (plan-work.ts work list per track),
# recost, then refresh the public site. Repeats per track come from batch.sh
# (build 3, others 1); set REPS to override every track.
# This script forwards its arguments to each batch.sh call.
# weekly.sh --model <id> runs that one priced model.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
H="$ROOT/harness"
# shellcheck source=env.sh
source "$H/env.sh"
# shellcheck source=opencode-host.sh
source "$H/opencode-host.sh"
cd "$H"

# OpenCode host isolation (spec D1, D6): this job owns one OpenCode job folder
# unless a daily or cron-weekly job already gave one.
opencode_host_begin weekly
trap 'opencode_host_cleanup' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
WEEK="${WEEK:-$(date -u +%Gw%V)}"
export WEEK
export ARMS="${ARMS:-a b}"
export BENCH_WAIT_FOR_IDLE="${BENCH_WAIT_FOR_IDLE:-1800}"
mkdir -p "$ROOT/reports"
echo "WEEKLY START $(date -Is) week=$WEEK"
# Fail closed if the system Chrome is missing — otherwise every B/C/D/E/F
# criterion fails and scores cluster ~20% (w36, w38; caused by cache_cleanup).
# The check tests that the binary exists and runs. It tests no version.
PW_CHROME="${BENCH_SYSTEM_CHROME:-/opt/google/chrome/chrome}"
if [ ! -x "$PW_CHROME" ] || ! "$PW_CHROME" --version >/dev/null 2>&1; then
  echo "FATAL: the system Chrome is missing or does not run at $PW_CHROME — refuse to batch (would publish ~20% fake scores)." >&2
  echo "Fix: install the system Chrome (Google Chrome stable)." >&2
  echo "Also ensure cache_cleanup.sh does NOT wipe ms-playwright." >&2
  exit 2
fi

if "$H/node_modules/.bin/tsx" "$H/go-cost.ts" --catalog > "$ROOT/reports/go-catalog-$WEEK.json"; then
  echo "catalog wrote reports/go-catalog-$WEEK.json"
else
  echo "catalog fetch failed; continue with the pinned table" >&2
fi

# The public catalog and the served list decide which Go models the batch
# runs (run eligibility). One unauthenticated request writes the public file.
# A failure keeps a prior week file; without a file the batch skips every Go
# model and logs each skip.
if "$H/node_modules/.bin/tsx" "$H/go-catalog.ts" public-list --output "$ROOT/reports/go-public-catalog-$WEEK.json"; then
  echo "public catalog wrote reports/go-public-catalog-$WEEK.json"
else
  echo "public catalog fetch failed; the batch skips Go models without a public file" >&2
fi
SERVED_TMP="$ROOT/reports/.go-served-$WEEK.tmp"
if "$H/opencode-credential.sh" seed; then
  served_ok=""
  for attempt in 1 2 3; do
    if opencode_host_run models --standalone > "$SERVED_TMP" && [ -s "$SERVED_TMP" ]; then
      served_ok=1
      break
    fi
    [ "$attempt" -lt 3 ] && sleep 5
  done
  if [ -n "$served_ok" ]; then
    mv "$SERVED_TMP" "$ROOT/reports/go-served-$WEEK.txt"
    echo "served list wrote reports/go-served-$WEEK.txt"
  else
    rm -f "$SERVED_TMP"
    echo "served list failed; the batch skips Go models without a served file" >&2
  fi
else
  echo "Console credential seed failed; the batch skips Go models without a served file" >&2
fi

# A price change needs no recost trigger: each run prices itself from its own
# run snapshot, and recost.sh skips a legacy score with its stored go block.

# Rescore next if the harness hashes changed (bench_incremental FR-3): a
# scoring-only harness change cures provenance staleness for every run with
# persisted results, across all weeks, without an agent re-run. A
# suite-content change stays an operator decision (regrade-run.sh /
# regrade-all.sh, or FORCE=1); the rescore never decides that.
HASHES="$("$H/node_modules/.bin/tsx" "$H/provenance.ts" --shell)"
HASH_MARKER="$ROOT/reports/harness-hashes.sha"
if [ ! -f "$HASH_MARKER" ] || [ "$(cat "$HASH_MARKER")" != "$HASHES" ]; then
  echo "HARNESS HASHES CHANGED — rescore-doctor WEEK=all (cure provenance staleness)"
  WEEK=all ./rescore-doctor.sh
fi
printf "%s\n" "$HASHES" > "$HASH_MARKER"

# Build track first, then the bugfix, tests, and change tracks. rescore/recost/site
# cover all four. A failed self-check or canary stops that track only.
FAILED_TRACKS=""
mkdir -p "$ROOT/.tmp"
export BENCH_SELFCHECK_MARKER="$ROOT/.tmp/selfcheck-pass-$WEEK-$$"
rm -f "$BENCH_SELFCHECK_MARKER"
for track in build bugfix tests change; do
  if ! BENCH_TRACK="$track" ./batch.sh "$@"; then
    echo "WEEKLY: $track batch failed; its previous published rows stay unchanged" >&2
    FAILED_TRACKS="$FAILED_TRACKS $track"
  fi
done
# Rebuild score.json from persisted results with current harness hashes; drops
# the under_load flag batch runs carry under BENCH_IGNORE_LOAD=1.
WEEK="$WEEK" ./rescore-doctor.sh
./recost.sh
python3 "$H/export-site-data.py"
python3 "$H/generate-model-pages.py"
# Published: drain past weeks' regenerable runtime trees (node_modules etc.).
# artifacts/ and the candidate task files stay for rescore/regrade/audit.
./cleanup.sh
echo "WEEKLY END $(date -Is) week=$WEEK${FAILED_TRACKS:+ failed tracks:$FAILED_TRACKS}"
