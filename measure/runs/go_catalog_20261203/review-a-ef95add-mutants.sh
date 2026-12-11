#!/usr/bin/env bash
# Mutation probes of review-a on ef95add. The review wrote this script but did
# not run it: measure-guard blocked every write command (ln -s, sed -i) while
# no plan task was [~]. Run it only after the guard allows writes under /tmp.
#
# Usage: review-a-ef95add-mutants.sh <clone-dir>
# <clone-dir> is a git clone of the repo at ef95add with these paths in place:
#   harness/node_modules, fixture/node_modules, runs/, reports/
# The script refuses the real repo, applies one mutant at a time with sed,
# runs one test file through heavy-run.sh, prints one result line, and
# restores the clone with git checkout.
set -u
CLONE="${1:?usage: $0 <clone-dir>}"
REAL="/home/daniebo/Desktop/lending-desk-bench"
if [ "$(cd "$CLONE" && pwd -P)" = "$(cd "$REAL" && pwd -P)" ]; then
  echo "refusing to mutate the real repo" >&2
  exit 2
fi
HEAVY="/home/daniebo/Desktop/advantage-pr/scripts/jobs/heavy-run.sh"
cd "$CLONE" || exit 2
test "$(git rev-parse --short HEAD)" = "ef95add" || { echo "clone HEAD is not ef95add" >&2; exit 2; }

# run_mutant <id> <expectation> <test file> <file> <sed expression> [<file> <sed expression>]...
run_mutant() {
  local id="$1" expect="$2" test_file="$3"
  shift 3
  git checkout -q -- harness
  while [ "$#" -ge 2 ]; do
    sed -i "$2" "$CLONE/harness/$1"
    shift 2
  done
  if git diff --quiet -- harness; then
    echo "MUTANT $id: sed changed nothing, result void"
    return
  fi
  TMPDIR=/tmp/pg-green "$HEAVY" -c "cd $CLONE/harness && set -o pipefail && mkdir -p /tmp/pg-green && BENCH_META=1 npx vitest run tests/meta/$test_file --maxWorkers=1" > /dev/null 2>&1
  local rc=$?
  if [ "$rc" -eq 0 ]; then
    echo "MUTANT $id: SURVIVED (test exit 0) expected=$expect"
  else
    echo "MUTANT $id: KILLED (test exit $rc) expected=$expect"
  fi
  git checkout -q -- harness
}

# RA-1: the own-key rule replaced by the in operator.
run_mutant M1 killed go-catalog-eligibility.test.ts \
  go-catalog.ts 's/if (!Object.hasOwn(catalog.models, id)) {/if (!(id in catalog.models)) {/'

# RA-2 / RC-4: grade.sh drops exit 5 and the cost error always exits 4.
run_mutant M2 killed score-run-snapshot.test.ts \
  go-catalog.ts 's/this.exitCode = code === "GO_LEGACY_COST_MISSING" ? 5 : 4;/this.exitCode = 4;/' \
  grade.sh 's/if \[ "\$rc" -eq 4 \] || \[ "\$rc" -eq 5 \]; then return "\$rc"; fi/if [ "$rc" -eq 4 ]; then return "$rc"; fi/' \
  grade.sh 's/^  4|5) exit "\$SCORE_RC" ;;/  4) exit "$SCORE_RC" ;;/'
run_mutant M2a killed score-run-snapshot.test.ts \
  go-catalog.ts 's/this.exitCode = code === "GO_LEGACY_COST_MISSING" ? 5 : 4;/this.exitCode = 4;/'
run_mutant M2b killed score-run-snapshot.test.ts \
  grade.sh 's/if \[ "\$rc" -eq 4 \] || \[ "\$rc" -eq 5 \]; then return "\$rc"; fi/if [ "$rc" -eq 4 ]; then return "$rc"; fi/'

# RA-3 / RC-5: the exporter ignores every snapshot.
run_mutant M3a killed go-catalog-preflight-hardening.test.ts \
  export-site-data.py 's/^    best: tuple\[str, str\] | None = None$/    return None/'
# The same effect at the caller: main() drops the selected snapshot.
run_mutant M3b survives go-catalog-preflight-hardening.test.ts \
  export-site-data.py 's/^    snapshot_source = newest_snapshot_source()$/    snapshot_source = None/'
run_mutant M3b-consumers survives go-pricing-legacy-consumers.test.ts \
  export-site-data.py 's/^    snapshot_source = newest_snapshot_source()$/    snapshot_source = None/'

# Exporter validity rules that no fixture isolates.
run_mutant M4 survives go-catalog-preflight-hardening.test.ts \
  export-site-data.py 's/if hashlib.sha256(raw_body.encode("utf8")).hexdigest() != digest:/if False:/'
run_mutant M5 survives go-catalog-preflight-hardening.test.ts \
  export-site-data.py 's/if name_date is None or name_date.group(1) != fetched_at\[:10\]:/if name_date is None:/'
run_mutant M6 survives go-catalog-preflight-hardening.test.ts \
  export-site-data.py 's/if path.is_symlink() or not path.is_file():/if not path.is_file():/'

# The served-file .. rule of the preflight CLI.
run_mutant M7 survives go-catalog-preflight-hardening.test.ts \
  go-catalog.ts 's/if (hasParentComponent(servedFile)) return /if (false) return /'
