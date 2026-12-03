#!/usr/bin/env bash
# One TIMED_CANARY run. The caller runs this inside heavy-run.sh so the timer
# measures grade time under the shared lock.
set -u
n="$1"
suite="$2"
cd /home/daniebo/Desktop/lending-desk-bench-rigor || exit 1
mkdir -p measure/runs/rigor_a_h
s=$(date +%s.%N)
(cd harness && AGENT_SKIP=1 OVERLAY="$PWD/../reference" ./run.sh local reference a "canary-rigor-reference-$n")
rc=$?
e=$(date +%s.%N)
seconds=$(awk -v s="$s" -v e="$e" 'BEGIN { printf "%.1f", e - s }')
echo "GRADE_TIME suite=$suite tree=reference run=canary-rigor-reference-$n seconds=$seconds exit=$rc" | tee -a measure/runs/rigor_a_h/grade-time.log
exit "$rc"
