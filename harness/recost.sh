#!/usr/bin/env bash
# Rewrite go economics on existing score.json files from the run snapshot of
# each run (artifacts/go-catalog-*.json). A score without a snapshot keeps its
# stored go block: the script logs a legacy skip and exits zero. A run with an
# invalid snapshot or no recoverable cost makes the script exit 4 or 5 after
# the loop. Does not re-run agents or change functional totals.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
H="$ROOT/harness"
TSX="$H/node_modules/.bin/tsx"
if [ ! -x "$TSX" ]; then
  echo "harness tsx is missing; run npm ci in harness/" >&2
  exit 2
fi
if [ "$#" -gt 0 ]; then
  paths=("$@")
else
  shopt -s nullglob
  paths=("$ROOT"/runs/*/artifacts/score.json)
  shopt -u nullglob
fi
n=0
failed=0
for path in "${paths[@]}"; do
  [ -f "$path" ] || continue
  # Skip empty or truncated score files left by crashed runs.
  if [ ! -s "$path" ]; then
    echo "SKIP empty $path" >&2
    continue
  fi
  if ! python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$path" 2>/dev/null; then
    echo "SKIP invalid JSON $path" >&2
    continue
  fi
  rc=0
  "$TSX" "$H/go-catalog.ts" recost-score "$path" >/dev/null || rc=$?
  if [ "$rc" -eq 0 ]; then
    n=$((n + 1))
  else
    echo "FAIL $path (recost exit $rc)" >&2
    if [ "$failed" -eq 0 ] || [ "$rc" -gt "$failed" ]; then failed=$rc; fi
  fi
done
echo "recosted $n score.json files from the run snapshots"
exit "$failed"
