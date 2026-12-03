#!/usr/bin/env bash
# One alternating NFR-6 pair: base canary in the base worktree, then the new
# canary in the rigor worktree. The caller runs this inside heavy-run.sh.
set -u
k="$1"
BASE=/home/daniebo/Desktop/lending-desk-bench-rigor-base
RIGOR=/home/daniebo/Desktop/lending-desk-bench-rigor
DIR="$RIGOR/measure/runs/rigor_a_h"
uptime >> "$DIR/pair-uptime.log"

s=$(date +%s.%N)
(cd "$BASE/harness" && TMPDIR="$BASE/.tmp/tmp" AGENT_SKIP=1 OVERLAY="$BASE/reference" \
  ./run.sh local reference a "canary-rigor-reference-pbase$k")
rc=$?
e=$(date +%s.%N)
seconds=$(awk -v s="$s" -v e="$e" 'BEGIN { printf "%.1f", e - s }')
echo "GRADE_TIME suite=base tree=reference run=canary-rigor-reference-pbase$k seconds=$seconds exit=$rc" | tee -a "$DIR/grade-time-paired-raw.log"
[ "$rc" -eq 0 ] || exit "$rc"

s=$(date +%s.%N)
(cd "$RIGOR/harness" && TMPDIR="$RIGOR/.tmp/tmp" AGENT_SKIP=1 OVERLAY="$RIGOR/reference" \
  ./run.sh local reference a "canary-rigor-reference-pnew$k")
rc=$?
e=$(date +%s.%N)
seconds=$(awk -v s="$s" -v e="$e" 'BEGIN { printf "%.1f", e - s }')
echo "GRADE_TIME suite=new tree=reference run=canary-rigor-reference-pnew$k seconds=$seconds exit=$rc" | tee -a "$DIR/grade-time-paired-raw.log"
exit "$rc"
