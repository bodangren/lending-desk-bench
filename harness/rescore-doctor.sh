#!/usr/bin/env bash
# Rescore runs for one week with current harness code: rewrite provenance with
# the current runner/suite hashes, then rebuild score.json from the persisted
# results.json — no agent re-runs, no test re-runs. Covers each benchmark track.
#
#   WEEK=2026w36 ./rescore-doctor.sh
#
# Each run keeps its own identity from its provenance.json: model, arm, mode,
# fixture revision, and graft record. The executor kind comes from that same
# provenance record, never from the run ID. A legacy Pi run keeps its
# score.json bytes: the rescore prints one SKIP line and leaves the run
# untouched (spec FR-8). A score.json is replaced only by a valid record.
# The go block follows the cost rules of score.ts: a run snapshot in the run's
# artifacts prices the run, a legacy score keeps its stored go block, and a
# GO_SNAPSHOT_* or GO_LEGACY_COST_MISSING failure prints FAIL and keeps the
# prior score.json. A rescore never reads the frozen price table.
# A suite edit that changes what the tests assert needs regrade-run.sh instead:
# a rescore reuses the old results.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"; H="$ROOT/harness"
cd "$H" || exit 1
TSX="$H/node_modules/.bin/tsx"
WEEK="${WEEK:-$(date -u +%Gw%V)}"

# The executor kind of one run, from its provenance record (spec FR-8).
executor_kind() {
  node -e '
const fs=require("node:fs");
let p; try { p=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); } catch { process.stdout.write("unknown"); process.exit(0); }
const ex=p.executor||{};
if (typeof ex.kind==="string" && ex.kind) { process.stdout.write(ex.kind); process.exit(0); }
if (ex.pi) { process.stdout.write("pi"); process.exit(0); }
process.stdout.write("unknown");' "$1"
}

# The browser that graded one run (spec D3). The check reads the track of the
# run first. A tests-track or docs-and-ops run launches no browser, so it holds
# no record and needs none. A build, bugfix, or change run passes only with a
# record whose channel is chrome. Any other run keeps its score.json bytes and
# waits for a regrade.
run_browser_state() {
  node -e '
const fs=require("node:fs");
const dir=process.argv[1]; const id=process.argv[2];
const read=(path)=>{ try { return JSON.parse(fs.readFileSync(path,"utf8")); } catch { return null; } };
const record=read(dir+"/artifacts/grader-browser.json");
if (record && record.channel==="chrome") { process.stdout.write("chrome"); process.exit(0); }
const provenance=read(dir+"/artifacts/provenance.json");
const track=provenance ? provenance.track : null;
if (track==="tests" || track==="docs-and-ops" || id.startsWith("tt-") || id.startsWith("do-")) { process.stdout.write("none"); process.exit(0); }
process.stdout.write("legacy");' "$1" "$2"
}

# WEEK=all (bench_incremental FR-3): cure provenance staleness for every run
# with persisted results, across all weeks. Only the week glob and the run-id
# pattern change; the per-run fail-closed contract is unchanged — score.json is
# replaced only by a valid record, provenance.json.prev is restored on
# failure, and a skipped run (missing candidate, missing artifact) prints SKIP
# with its reason and never fails the batch.
if [ "$WEEK" = "all" ]; then
  RUN_GLOBS=("$ROOT"/runs/*/artifacts)
  WEEK_PATTERN='[0-9]{4}w[0-9]{2}'
  echo "rescore week=all $("$TSX" provenance.ts)"
else
  RUN_GLOBS=("$ROOT"/runs/*-"$WEEK"/artifacts "$ROOT"/runs/*-"$WEEK"-r[0-9]*/artifacts)
  WEEK_PATTERN="$WEEK"
  echo "rescore week=$WEEK $("$TSX" provenance.ts)"
fi

shopt -s nullglob
for ART in "${RUN_GLOBS[@]}"; do
  RUN_ID="$(basename "$(dirname "$ART")")"
  if [[ "$RUN_ID" =~ ^(bf-|tt-|ch-|do-)?([ab])-(.+)-$WEEK_PATTERN(-r[0-9]+)?$ ]]; then
    case "${BASH_REMATCH[1]}" in
      bf-) TRACK=bugfix ;; tt-) TRACK=tests ;; ch-) TRACK=change ;; do-) TRACK=docs-and-ops ;; *) TRACK=build ;;
    esac
  else
    echo "SKIP $RUN_ID (run id not [prefix]<arm>-<slug>-$WEEK_PATTERN[-rN])"; continue
  fi
  # A legacy Pi run stays on disk with its own score.json bytes (spec FR-8).
  EXECUTOR="$(executor_kind "$ART/provenance.json")"
  if [ "$EXECUTOR" = "pi" ]; then
    echo "SKIP $RUN_ID (legacy Pi executor; score.json left unchanged)"; continue
  fi
  # The rescore guard of D3. The check runs before any write of the run, so a
  # skipped run keeps every byte of its score.json.
  BROWSER_STATE="$(run_browser_state "$ROOT/runs/$RUN_ID" "$RUN_ID")"
  if [ "$BROWSER_STATE" != "chrome" ] && [ "$BROWSER_STATE" != "none" ]; then
    echo "SKIP $RUN_ID (graded before the system Chrome move; regrade needed)"
    continue
  fi
  CAND="$ROOT/runs/$RUN_ID/candidate"
  [ -d "$CAND" ] || { echo "SKIP $RUN_ID (no candidate)"; continue; }
  for needed in results.json provenance.json execution-identity.json executor-cohort.json; do
    [ -f "$ART/$needed" ] || { echo "SKIP $RUN_ID (no $needed)"; continue 2; }
  done
  ROOT_TREE="$ROOT/fixture"
  [ "$TRACK" != build ] && ROOT_TREE="$ROOT/runs/$RUN_ID/variant"
  [ -d "$ROOT_TREE" ] || { echo "SKIP $RUN_ID (no comparison tree)"; continue; }

  # The run's own identity, fixture revision, and graft record.
  IFS=$'\t' read -r MODEL ARM MODE REVISION < <(node -e 'const p=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); process.stdout.write([p.model, p.arm, p.mode, Number.isInteger(p.fixture_revision) ? p.fixture_revision : 1].join("\t")+"\n");' "$ART/provenance.json")
  GRAFT="$ART/.rescore-graft.json"
  node -e 'const fs=require("node:fs"); const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if (p.graft) fs.writeFileSync(process.argv[2], JSON.stringify(p.graft)); else fs.rmSync(process.argv[2], { force: true });' "$ART/provenance.json" "$GRAFT"

  CONTRACT_RC=0
  "$TSX" candidate-contract.ts "$ROOT_TREE" "$CAND" --track "$TRACK" > "$ART/candidate-contract.json" || CONTRACT_RC=$?
  if [ "$CONTRACT_RC" -ne 0 ] && [ "$CONTRACT_RC" -ne 3 ]; then echo "FAIL $RUN_ID (candidate contract exit $CONTRACT_RC)"; continue; fi

  cp "$ART/provenance.json" "$ART/provenance.json.prev"
  GRAFT_ENV=()
  [ -s "$GRAFT" ] && GRAFT_ENV=("GRAFT_JSON=$GRAFT")
  if ! env "${GRAFT_ENV[@]}" RUN_ID="$RUN_ID" ARM="$ARM" MODEL="$MODEL" MODE="$MODE" BENCH_TRACK="$TRACK" \
      FIXTURE_REVISION="$REVISION" "$TSX" provenance-record.ts "$ART" 2> "$ART/score-rescore.err"; then
    echo "FAIL $RUN_ID (provenance write)"; tail -2 "$ART/score-rescore.err"
    mv "$ART/provenance.json.prev" "$ART/provenance.json"; continue
  fi
  rm -f "$GRAFT"

  OLD_TOTAL="$(node -e 'try{console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).total)}catch{console.log("none")}' "$ART/score.json")"
  OLD_WALL="$(node -e 'try{const t=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).time_on_task_seconds;console.log(Number.isFinite(t)?t:0)}catch{console.log(0)}' "$ART/score.json")"
  CANDIDATE="$CAND" ARTIFACTS="$ART" VARIANT="$ROOT/runs/$RUN_ID/variant" BENCH_TRACK="$TRACK" AGENT_EXIT=0 \
    WALL_SECONDS="$OLD_WALL" GRADING_SECONDS=0 MODEL="$MODEL" ARM="$ARM" RUN_ID="$RUN_ID" THINKING=default \
    GATE_BLOCKED=0 "$TSX" score.ts > "$ART/score.json.new" 2>>"$ART/score-rescore.err" || {
      echo "FAIL $RUN_ID (score.ts)"; tail -2 "$ART/score-rescore.err"; rm -f "$ART/score.json.new"
      mv "$ART/provenance.json.prev" "$ART/provenance.json"; continue; }

  VALID="$(node -e 'const s=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"));console.log(s.valid===true?"valid":"INVALID:"+JSON.stringify(s.invalid_reasons))' "$ART/score.json.new")"
  if [[ "$VALID" == valid ]]; then
    mv "$ART/score.json.new" "$ART/score.json"
    rm -f "$ART/provenance.json.prev"
    NEW_TOTAL="$(node -e 'const s=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"));console.log(`${s.total} adherence=${s.adherence?.contract} q=${s.axes.quality}`)' "$ART/score.json")"
    echo "OK   $RUN_ID  $OLD_TOTAL -> $NEW_TOTAL"
  else
    echo "FAIL $RUN_ID ($VALID)"; rm -f "$ART/score.json.new"
    mv "$ART/provenance.json.prev" "$ART/provenance.json"
  fi
done
echo "RESCORE DONE"
