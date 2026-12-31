#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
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
VITEST_MAX_WORKERS=1 BENCH_META=1 node_modules/.bin/vitest run tests/meta --maxWorkers=1 \
  --exclude 'tests/meta/runtime-isolation*.ts' --exclude 'tests/meta/run-executor-provenance.test.ts' "$@"
