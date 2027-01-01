#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

part=""
list_only=0
passthrough=()
while [ $# -gt 0 ]; do
  case "$1" in
    --part)
      [ $# -ge 2 ] || { echo "test-meta-logic.sh: --part requires i/n" >&2; exit 2; }
      part="$2"
      shift 2
      ;;
    --part=*)
      part="${1#--part=}"
      shift
      ;;
    --list-files)
      list_only=1
      shift
      ;;
    *)
      passthrough+=("$1")
      shift
      ;;
  esac
done

part_index=""
part_total=""
if [ -n "$part" ]; then
  if ! [[ "$part" =~ ^([1-9][0-9]*)/([1-9][0-9]*)$ ]]; then
    echo "test-meta-logic.sh: --part must be i/n" >&2
    exit 2
  fi
  part_index="${BASH_REMATCH[1]}"
  part_total="${BASH_REMATCH[2]}"
  if [ "$part_index" -gt "$part_total" ]; then
    echo "test-meta-logic.sh: --part $part_index/$part_total is out of range" >&2
    exit 2
  fi
fi

list_tests() (
  cd "$1"
  find tests/meta -type f -regextype posix-extended -regex '.*\.(test|spec)\.[cm]?[jt]sx?$' -printf '%s %p\n' |
    sort -k1,1nr -k2,2 |
    sed 's/^[0-9][0-9]* //' |
    while IFS= read -r path; do
      case "$path" in
        tests/meta/runtime-isolation*.ts) continue ;;
        tests/meta/run-executor-provenance.test.ts) continue ;;
      esac
      printf '%s\n' "$path"
    done
)

select_part() {
  local rank=0
  local file
  for file in "$@"; do
    if [ $((rank % part_total + 1)) -eq "$part_index" ]; then
      printf '%s\n' "$file"
    fi
    rank=$((rank + 1))
  done
}

if [ "$list_only" = "1" ]; then
  mapfile -t all_tests < <(list_tests "$PWD/harness")
  if [ "${#all_tests[@]}" -eq 0 ]; then
    echo "test-meta-logic.sh: no meta test files found" >&2
    exit 2
  fi
  if [ -n "$part_total" ]; then
    mapfile -t selected < <(select_part "${all_tests[@]}")
    if [ "${#selected[@]}" -eq 0 ]; then
      echo "test-meta-logic.sh: part $part_index/$part_total selects no test files" >&2
      exit 2
    fi
    printf '%s\n' "${selected[@]}"
  else
    printf '%s\n' "${all_tests[@]}"
  fi
  exit 0
fi

scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
export INGEST_OUTCOMES_JOBS="${INGEST_OUTCOMES_JOBS:-$(python3 -I -c 'import runpy; print(runpy.run_path("harness/model-guide/ingest.py")["JOBS_DEFAULT"])')}"
export HOME="$scratch/home"
export XDG_CONFIG_HOME="$HOME/.config" XDG_CACHE_HOME="$HOME/.cache" XDG_DATA_HOME="$HOME/.local/share" XDG_STATE_HOME="$HOME/.local/state"
mkdir -p "$HOME"
git clone --quiet --local --no-hardlinks --no-checkout . "$scratch/repo"
mkdir -p "$scratch/repo"/{runs,reports,.tmp}
git -C "$scratch/repo" read-tree HEAD
git ls-files --cached --others --exclude-standard -z |
  rsync -a --from0 --files-from=- ./ "$scratch/repo/"
for dir in harness/node_modules fixture/node_modules harness/skills-arm-b/next-best-practices; do
  cp -a "$dir/." "$scratch/repo/$dir"
done
cd "$scratch/repo/harness"
scrub_outer_job_env() {
  local name
  while IFS= read -r name; do
    case "$name" in
      BENCH_HEAVY|BENCH_MEM_FLOOR_MB|BENCH_SELFCHECK|BENCH_SELFCHECK_MARKER|BENCH_WAIT_FOR_IDLE|\
      BENCH_OPENCODE_HOME|BENCH_OPENCODE_JOB|BENCH_MODEL_API_BASE|BENCH_SKILL_ROOT|BENCH_SKILL_PINS|\
      BENCH_TRACK|REPS|REPS_BUILD|REPS_BUGFIX|REPS_TESTS|REPS_CHANGE|REPS_DOCS_AND_OPS|\
      BENCH_DAILY_*|HEAVY_*|TOWER_HEAVY_*)
        unset "$name"
        ;;
    esac
  done < <(compgen -e)
}
scrub_outer_job_env
mapfile -t all_tests < <(list_tests "$PWD")
if [ "${#all_tests[@]}" -eq 0 ]; then
  echo "test-meta-logic.sh: no meta test files found" >&2
  exit 2
fi
if [ -n "$part_total" ]; then
  mapfile -t selected < <(select_part "${all_tests[@]}")
  if [ "${#selected[@]}" -eq 0 ]; then
    echo "test-meta-logic.sh: part $part_index/$part_total selects no test files" >&2
    exit 2
  fi
  expected_files=("${selected[@]}")
  vitest_targets=("${selected[@]}")
  echo "test-meta-logic.sh: part $part_index/$part_total (${#selected[@]} files)"
else
  expected_files=("${all_tests[@]}")
  vitest_targets=(tests/meta)
fi
report_file="$scratch/vitest-report.json"
rm -f -- "$report_file"
RESULT_FILE="$report_file" VITEST_MAX_WORKERS=1 BENCH_META=1 node_modules/.bin/vitest run "${vitest_targets[@]}" --maxWorkers=1 \
  --reporter=default --reporter=json --outputFile.json="$report_file" \
  --exclude 'tests/meta/runtime-isolation*.ts' --exclude 'tests/meta/run-executor-provenance.test.ts' "${passthrough[@]}"
expected_report="$scratch/expected-files.txt"
printf '%s\n' "${expected_files[@]}" | LC_ALL=C sort > "$expected_report"
node -e '
const fs = require("node:fs");
const path = require("node:path");
const expected = fs.readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).sort();
let report;
try {
  report = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
} catch (error) {
  console.error("test-meta-logic.sh: cannot read the vitest result report: " + error.message);
  process.exit(1);
}
const cwd = process.cwd().replace(/\\/g, "/");
const actual = [...new Set((report.testResults || []).map((entry) => {
  const name = path.isAbsolute(entry.name) ? entry.name : path.resolve(cwd, entry.name);
  return path.relative(cwd, name).replace(/\\/g, "/");
}))].sort();
if (JSON.stringify(actual) !== JSON.stringify(expected)) {
  console.error("test-meta-logic.sh: suite coverage mismatch");
  console.error("expected: " + JSON.stringify(expected));
  console.error("actual:   " + JSON.stringify(actual));
  process.exit(1);
}
' "$expected_report" "$report_file" || { echo "test-meta-logic.sh: the meta suite did not run the expected files" >&2; exit 1; }
