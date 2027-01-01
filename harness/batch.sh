#!/usr/bin/env bash
# Serial OpenCode Go batch. Daily runs pin one model with --model.
# The daily job checks the Go weekly window before each track batch.
#
#   ARMS="a b" ./batch.sh
#   WEEK=2026w35 ARMS="a b" REPS=1 ./batch.sh
#
# Arm a = No Skills. Arm b = Skills. Default is both arms.
# Run ids are "<track-prefix><arm>-<slug>-<iso-week>-r<N>", e.g.
# a-mimo-v2-5-2026w40-r1. Dots in model ids become hyphens. Every run carries the
# -r<N> suffix, also when the track runs one repeat, so the export parses one form.
# Historical ids without a suffix count as r1.
#
# One run per model and arm cannot rank the top group: the same model moved 10
# points between weeks and up to 87 points between arms on single failures.
# The build track therefore repeats 3 times by default. The other tracks repeat
# once, so the weekly batch still ends in about two days on this host.
#   REPS           overrides every track
#   REPS_BUILD     default 3
#   REPS_BUGFIX    default 1
#   REPS_TESTS     default 1
#   REPS_CHANGE    default 1
#   REPS_DOCS_AND_OPS default 1
#
# The model list comes from harness/go-pricing.json (high_usage && batch).
# Incremental scheduling (bench_incremental): by default the batch runs the
# plan-work.ts work list — only new models (no agent run for this track and
# arm) and failing models (fewer trusted runs than the track's repeat count).
#   FORCE=1        restores the full pricing matrix (exact-ID skip still applies)
#   --dry-run /    print the planned run ids and exit; no self-check, canary,
#   BENCH_DRY_RUN=1  or agent runs
# A scheduled model runs its full track reps; failing models get the same reps
# as new models. The work list never writes run artifacts.
# --model <id> pins one priced model and ignores the work list.
set -u
cd "$(dirname "${BASH_SOURCE[0]}")"
# FR-9: under the crontab PATH, node resolves to the snap dispatcher, which
# breaks tsx. Fall back to the operator nvm toolchain when node is missing or
# is the snap dispatcher.
if ! command -v node >/dev/null 2>&1 || [ "$(command -v node)" = "/snap/bin/node" ]; then
  # shellcheck source=toolchain.sh
  source "./toolchain.sh"
fi
# shellcheck source=env.sh
source "./env.sh"
# shellcheck source=opencode-host.sh
source "./opencode-host.sh"
# shellcheck source=ark-provider.sh
source "./ark-provider.sh"

provider_is_generic() {
  case "$1" in
    minimax-cn-coding-plan|openkodo|kimi-code-plan-cn|openai) return 0 ;;
  esac
  return 1
}

model_is_minimax_m3() {
  local normalized="${1,,}"
  normalized="${normalized//_/-}"
  [ "$normalized" = "minimax-m3" ] || [ "$normalized" = "minimaxm3" ]
}

claude_reset_open() {
  BENCH_CLAUDE_CHECK_NOW="${BENCH_CLAUDE_CHECK_NOW:-}" node -e '
const raw = process.env.BENCH_CLAUDE_CHECK_NOW;
const now = raw ? Date.parse(raw) : Date.now();
process.exit(Number.isFinite(now) && now >= Date.parse("2027-01-05T15:00:00+07:00") ? 0 : 1);
'
}

# ---- OpenCode host isolation (spec D1, D6) -------------------------------------
# This batch owns one OpenCode job folder. A batch of a daily or weekly job
# uses the folder of that job and does not clean it up.
if ! opencode_host_begin batch; then
  echo "batch: the OpenCode job folder could not be made" >&2
  exit 2
fi
trap 'opencode_host_cleanup' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

DRY_RUN=0
case " $* " in
  *" --dry-run "*) DRY_RUN=1 ;;
esac
[ "${BENCH_DRY_RUN:-0}" = "1" ] && DRY_RUN=1

# --preflight-only / BENCH_PREFLIGHT_ONLY run the executor preflight and stop
# before the canary and any agent run. No model call and no credits.
PREFLIGHT_ONLY=0
case " $* " in
  *" --preflight-only "*) PREFLIGHT_ONLY=1 ;;
esac
[ "${BENCH_PREFLIGHT_ONLY:-0}" = "1" ] && PREFLIGHT_ONLY=1

# --model <id> pins one priced model (daily_model_schedule FR-7, D7): the batch
# plans only that model and ignores FORCE and the work list. The flag keeps the
# unpinned path byte-identical, and no environment variable selects a model
# (the meta tests inherit the environment; anti-pattern A11).
PIN_MODEL=""
PIN_MODEL_SET=0
PIN_PLAN=""
PIN_PLAN_SET=0
_pin_prev=""
_plan_prev=""
for _arg in "$@"; do
  if [ "$_pin_prev" = "1" ]; then
    PIN_MODEL="$_arg"
    PIN_MODEL_SET=1
    _pin_prev=""
  elif [ "$_plan_prev" = "1" ]; then
    PIN_PLAN="$_arg"
    PIN_PLAN_SET=1
    _plan_prev=""
  elif [ "$_arg" = "--model" ]; then
    _pin_prev="1"
  elif [ "$_arg" = "--plan" ]; then
    _plan_prev="1"
  fi
done
if [ -n "$_pin_prev" ]; then
  echo "--model requires a value" >&2
  exit 2
fi
if [ -n "$_plan_prev" ]; then
  echo "--plan requires a value" >&2
  exit 2
fi
# The flag decides, not the value: an empty value is a fault, not "no pin".
# Otherwise --model "" plans the whole work list (spec FR-7, fail closed).
GENERIC_ROUTE=""
if [ "$PIN_MODEL_SET" = "1" ]; then
  if ark_is_ref "$PIN_MODEL" \
    || [[ "$PIN_MODEL" =~ ^(opencode-go|opencode)/[a-z0-9][a-z0-9.-]*$ ]] \
    || [[ "$PIN_MODEL" =~ ^(minimax-cn-coding-plan|openkodo|kimi-code-plan-cn|openai)/[A-Za-z0-9][A-Za-z0-9._:-]*$ ]] \
    || [[ "$PIN_MODEL" =~ ^claude-agent/[A-Za-z0-9][A-Za-z0-9._:-]*$ ]] \
    || [[ "$PIN_MODEL" =~ ^[a-z0-9][a-z0-9.-]*$ ]]; then
    :
  else
    echo "--model must match ^[a-z0-9][a-z0-9.-]*\$, got: $PIN_MODEL" >&2
    exit 2
  fi
fi
if [ -n "$PIN_MODEL" ]; then
  case "$PIN_MODEL" in
    */*)
      PIN_PROVIDER="${PIN_MODEL%%/*}"
      PIN_BARE_MODEL="${PIN_MODEL#*/}"
      ;;
    *)
      PIN_PROVIDER=""
      PIN_BARE_MODEL="$PIN_MODEL"
      ;;
  esac
  if model_is_minimax_m3 "$PIN_BARE_MODEL"; then
    echo "--model MiniMax M3 is not allowed" >&2
    exit 2
  fi
  if { [ "$PIN_PROVIDER" = "claude-agent" ] || [ "$PIN_PROVIDER" = "claude" ] \
    || [[ "$PIN_BARE_MODEL" =~ [Cc][Ll][Aa][Uu][Dd][Ee] ]]; } && ! claude_reset_open; then
    echo "--model Claude is not allowed before 2027-01-05T15:00:00+07:00" >&2
    exit 2
  fi
  if provider_is_generic "$PIN_PROVIDER"; then GENERIC_ROUTE="$PIN_PROVIDER"; fi
fi
if [ "$PIN_PLAN_SET" = "1" ] && ! [[ "$PIN_PLAN" =~ ^[a-z0-9][a-z0-9.-]*$ ]]; then
  echo "--plan must match ^[a-z0-9][a-z0-9.-]*\$, got: $PIN_PLAN" >&2
  exit 2
fi

# Work-list rows (plan-work.ts JSON) -> model ids, new or failing, in order.
work_list_models() {
  node -e '
let raw = "";
process.stdin.on("data", (chunk) => { raw += chunk; });
process.stdin.on("end", () => {
  let payload;
  try { payload = JSON.parse(raw); } catch { process.exit(2); }
  const rows = Array.isArray(payload)
    ? payload
    : payload.classifications ?? payload.work_list ?? payload.entries ?? [];
  const seen = new Set();
  for (const row of rows) {
    if (row && (row.class === "new" || row.class === "failing") && typeof row.model === "string" && !seen.has(row.model)) {
      seen.add(row.model);
      process.stdout.write(row.model + "\n");
    }
  }
});
'
}

ARMS="${ARMS:-a b}"
WEEK="${WEEK:-$(date -u +%Gw%V)}"
# Track: build (default), bugfix, tests, change, or docs-and-ops. One batch grades
# one track; the weekly script keeps its current track list. Each non-build track
# has a run-id prefix so the tracks can coexist in runs/.
TRACK="${BENCH_TRACK:-build}"
case "$TRACK" in
  build)  TRACK_PREFIX="";    TRACK_REPS="${REPS_BUILD:-3}" ;;
  bugfix) TRACK_PREFIX="bf-"; TRACK_REPS="${REPS_BUGFIX:-1}" ;;
  tests)  TRACK_PREFIX="tt-"; TRACK_REPS="${REPS_TESTS:-1}" ;;
  change) TRACK_PREFIX="ch-"; TRACK_REPS="${REPS_CHANGE:-1}" ;;
  docs-and-ops) TRACK_PREFIX="do-"; TRACK_REPS="${REPS_DOCS_AND_OPS:-1}" ;;
  *) echo "BENCH_TRACK must be build, bugfix, tests, change, or docs-and-ops" >&2; exit 2 ;;
esac
export BENCH_TRACK="$TRACK"
REPS="${REPS:-$TRACK_REPS}"
[[ "$REPS" =~ ^[1-9]$ ]] || { echo "REPS must be an integer from 1 to 9" >&2; exit 2; }
# The preflight load report is advisory: a busy host sets under_load and proceeds.
# An explicit caller value can request a bounded settle wait. run.sh/preflight.sh read this.
export BENCH_WAIT_FOR_IDLE="${BENCH_WAIT_FOR_IDLE:-0}"

is_current_trusted_score() {
  local score="$1"
  ./node_modules/.bin/tsx score-freshness.ts "$score" --rankable >/dev/null 2>&1
}

# The pricing menu honors BENCH_PRICING_PATH (a dry run may exercise a
# synthetic table); plan-work.ts --batch-lines delegates the line format to
# go-cost.ts batchLines, so it is identical to `go-cost.ts --batch-lines`.
PRICING_PATH="${BENCH_PRICING_PATH:-$PWD/go-pricing.json}"
mapfile -t ALL_LINES < <(./node_modules/.bin/tsx plan-work.ts --batch-lines --pricing "$PRICING_PATH")
if [ "${#ALL_LINES[@]}" -eq 0 ]; then
  echo "go-pricing.json has no batch models" >&2
  exit 2
fi

declare -A LINE_BY_MODEL=()
for entry in "${ALL_LINES[@]}"; do
  IFS='|' read -r _provider _model _slug <<< "$entry"
  LINE_BY_MODEL["$_model"]="$entry"
done

if [ -n "$PIN_MODEL" ]; then
  if ark_is_ref "$PIN_MODEL"; then
    # Pinned Ark route: the route comes from opencode.json, not the price table.
    provider="${PIN_MODEL%%/*}"
    pinned_model="${PIN_MODEL#*/}"
    slug="${pinned_model//./-}"
    if [ "$PIN_PLAN_SET" = "1" ] && [ -n "$PIN_PLAN" ]; then
      slug="${slug}-${PIN_PLAN//./-}"
    fi
    MODELS=("$provider|$pinned_model|$slug")
    echo "PINNED ROUTE $PIN_MODEL"
  elif [[ "$PIN_MODEL" == */* ]]; then
    provider="${PIN_MODEL%%/*}"
    pinned_model="${PIN_MODEL#*/}"
    slug="${pinned_model//./-}"
    if [ "$PIN_PLAN_SET" = "1" ] && [ -n "$PIN_PLAN" ] \
      && [ "$PIN_PLAN" != "opencode-go" ] && [ "$PIN_PLAN" != "opencode-go-bulk" ]; then
      slug="${slug}-${PIN_PLAN//./-}"
    fi
    MODELS=("$provider|$pinned_model|$slug")
    echo "PINNED ROUTE $PIN_MODEL"
  else
  # Pinned model: it must be a key of the price table (batch status is not
  # required, so the daily job can run any priced model).
  provider="$(node -e '
const p = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
if (!p.models || !p.models[process.argv[2]]) process.exit(1);
process.stdout.write(String(p.provider || "opencode-go"));
' "$PRICING_PATH" "$PIN_MODEL")" || {
    echo "--model $PIN_MODEL is not a priced model in $PRICING_PATH" >&2
    exit 2
  }
  slug="${PIN_MODEL//./-}"
  MODELS=("$provider|$PIN_MODEL|$slug")
  echo "PINNED MODEL $PIN_MODEL"
  fi
elif [ "${FORCE:-0}" = "1" ]; then
  # Escape hatch: the pre-bench_incremental behavior, every batch model.
  MODELS=("${ALL_LINES[@]}")
  echo "FORCE=1 — full pricing matrix: ${#MODELS[@]} models"
else
  # Work list (bench_incremental FR-2): schedule only new and failing models
  # for this track. The selector is hermetic; the scrub keeps the batch's own
  # BENCH_TRACK export from reaching it at all.
  WORK_JSON="$(env -u BENCH_TRACK ./node_modules/.bin/tsx plan-work.ts --work-list "$TRACK")" || {
    echo "plan-work.ts failed to produce the work list for $TRACK" >&2
    exit 2
  }
  MODELS=()
  while IFS= read -r model; do
    [ -n "$model" ] || continue
    entry="${LINE_BY_MODEL[$model]:-}"
    if [ -z "$entry" ]; then
      echo "work-list model has no pricing line: $model" >&2
      exit 2
    fi
    MODELS+=("$entry")
  done < <(work_list_models <<< "$WORK_JSON")
  echo "WORK LIST $TRACK — ${#MODELS[@]} of ${#ALL_LINES[@]} batch models to schedule"
fi

# ---- Run eligibility of the list selection (spec FR-5) -------------------------
# A model of the work list or of FORCE=1 runs only when the priced public
# catalog and the served list both hold it. The batch reads the week files and
# adds no fetch. A missing public file skips every Go candidate. A pinned model
# passes through; run.sh checks it at run start.
if [ -z "$PIN_MODEL" ]; then
  RUNNABLE_PUBLIC="${BENCH_GO_PUBLIC_CATALOG:-$PWD/../reports/go-public-catalog-$WEEK.json}"
  RUNNABLE_SERVED="${BENCH_GO_SERVED_FILE:-$PWD/../reports/go-served-$WEEK.txt}"
  mapfile -t MODELS < <(printf '%s\n' "${MODELS[@]}" | ./node_modules/.bin/tsx go-catalog.ts filter-runnable \
    --public-catalog "$RUNNABLE_PUBLIC" --served-file "$RUNNABLE_SERVED")
fi

# ---- Dry run ------------------------------------------------------------------
# Print the planned run ids (work list or full matrix) and exit. No self-check,
# no canary, no agent runs, no writes under runs/.
if [ "$DRY_RUN" = "1" ]; then
  NARMS=$(echo "$ARMS" | wc -w)
  TOTAL=$(( ${#MODELS[@]} * REPS * NARMS ))
  echo "BATCH START (dry run) $(date -Is) — ${#MODELS[@]} models x arms[$ARMS] x ${REPS} reps = ${TOTAL} runs"
  N=0
  for rep in $(seq 1 "$REPS"); do
    for arm in $ARMS; do
      for entry in "${MODELS[@]}"; do
        IFS='|' read -r provider model slug <<< "$entry"
        run_id="${TRACK_PREFIX}${arm}-${slug}-${WEEK}-r${rep}"
        N=$((N+1))
        echo "[$N/$TOTAL] DRY-RUN START $(date -Is)  $provider/$model  arm=$arm rep=$rep -> $run_id"
      done
    done
  done
  echo "=================================================================="
  echo "BATCH COMPLETE (dry run) $(date -Is) — ${TOTAL} planned runs; nothing executed"
  exit 0
fi

# ---- Heavy-run split (D24) ------------------------------------------------------
# The meta self-check, the reference canary, and every grading step of run.sh
# go through heavy-run with priority p2, the 1500 MB floor, and the 1800 s
# limit. The agent step stays outside. Without BENCH_HEAVY the batch keeps the
# light path (the weekly job and the hand runs).
HEAVY_MEM_FLOOR_MB="1500"
HEAVY_PRIORITY_TOKEN="p2"
HEAVY_TIMEOUT_S="1800"
SELFCHECK_LOGIC_PARTS="4"
SELFCHECK_HEAVY=""
SELFCHECK_HEAVY_RC=0
# The policed self-check line of case 6.4.2 calls `env`, so the wrap lives in a
# narrow `env` function that is active only while the self-check command runs.
# Every other `env` call of the batch passes through unchanged.
env() {
  if [ "${SELFCHECK_HEAVY:-}" = "1" ] && [ -n "${BENCH_HEAVY:-}" ]; then
    HEAVY_MIN_AVAIL_MB="$HEAVY_MEM_FLOOR_MB" HEAVY_PRIORITY="$HEAVY_PRIORITY_TOKEN" \
      HEAVY_RUN_TIMEOUT_S="$HEAVY_TIMEOUT_S" command "$BENCH_HEAVY" env "$@"
    SELFCHECK_HEAVY_RC=$?
    return "$SELFCHECK_HEAVY_RC"
  fi
  command env "$@"
}

# ---- Harness self-check ------------------------------------------------------
# Neither of these ran in the grading path before. The meta suite polices the
# criteria, the spec matrix and the control manifest. The sensitivity controls
# prove that each test fails when its target behaviour breaks. Without them a
# criterion written from reference/ rather than from spec.md could not be
# detected, and several were not: see measure/tracks/harness_audit/spec.md.
#
# BENCH_SELFCHECK: meta (default) | logic | full | skip
#   meta  -> the meta suite plus the representative control set (--fast)
#   logic -> the meta suite without the Podman isolation tests, and no controls;
#            for hosts where the Podman probes cannot complete. The canary below
#            still proves the grading path end to end.
#   full  -> the meta suite, every declared control (--all), and the spec variant;
#            use monthly, after a task rotation, because each check costs a graded run
#   skip  -> neither; the batch prints a warning and grades anyway
SELFCHECK="${BENCH_SELFCHECK:-meta}"
case "$SELFCHECK" in
  meta|logic|full|skip) ;;
  *) echo "BENCH_SELFCHECK must be meta, logic, full or skip" >&2; exit 2 ;;
esac

# weekly.sh runs four track batches in one session. The meta suite does not
# depend on the track, so a pass marker from the first batch covers the rest.
if [ -n "${BENCH_SELFCHECK_MARKER:-}" ] && [ -f "$BENCH_SELFCHECK_MARKER" ] && [ "$SELFCHECK" != skip ]; then
  echo "SELF-CHECK already passed in this weekly session ($BENCH_SELFCHECK_MARKER)"
elif [ "$SELFCHECK" = skip ]; then
  echo "WARNING: harness self-check skipped; these results are not calibrated"
else
  meta_script="test:meta"
  if [ "$SELFCHECK" = logic ]; then meta_script="test:meta:logic"; fi
  echo "SELF-CHECK $(date -Is) — $meta_script"
  # The self-check is track-neutral: the meta suite grades build-track fixtures,
  # so a non-build BENCH_TRACK exported for the batch must not leak into it.
  # The repeat-count variables are scrubbed for the same reason: the suite
  # asserts the default repeat counts.
  if [ -n "${BENCH_HEAVY:-}" ]; then SELFCHECK_HEAVY=1; fi
  meta_parts=1
  if [ "$SELFCHECK" = logic ]; then meta_parts="$SELFCHECK_LOGIC_PARTS"; fi
  : > "meta-selfcheck.log"
  meta_rc=0
  for part in $(seq 1 "$meta_parts"); do
    meta_args=()
    if [ "$meta_parts" -gt 1 ]; then
      meta_args=(-- --part "$part/$meta_parts")
      echo "SELF-CHECK $(date -Is) — $meta_script part $part/$meta_parts"
      echo "SELF-CHECK $(date -Is) — $meta_script part $part/$meta_parts" >> "meta-selfcheck.log"
    fi
    if ! env -u BENCH_TRACK -u REPS -u REPS_BUILD -u REPS_BUGFIX -u REPS_TESTS -u REPS_CHANGE -u REPS_DOCS_AND_OPS npm run --silent "$meta_script" "${meta_args[@]}" >> "meta-selfcheck.log" 2>&1; then
      meta_rc=1
      break
    fi
  done
  if [ "$meta_rc" -ne 0 ]; then
    if [ -n "${BENCH_HEAVY:-}" ]; then
      echo "harness self-check failed: heavy-run exited $SELFCHECK_HEAVY_RC" >&2
    else
      echo "harness self-check failed: the meta suite did not pass" >&2
    fi
    echo "see harness/meta-selfcheck.log" >&2
    exit 3
  fi
  SELFCHECK_HEAVY=""

  if [ "$SELFCHECK" != logic ]; then
    control_scope="--fast"
    if [ "$SELFCHECK" = full ]; then control_scope="--all"; fi
    echo "SELF-CHECK $(date -Is) — sensitivity controls $control_scope"
    if ! ./node_modules/.bin/tsx verify-controls.ts "$control_scope"; then
      echo "harness self-check failed: a sensitivity control did not break its targets" >&2
      exit 3
    fi
  fi

  if [ "$SELFCHECK" = full ]; then
    variant_id="variant-build-${WEEK}-$(date +%s)"
    variant_log="variant-selfcheck.log"
    echo "SELF-CHECK $(date -Is) — spec variant $variant_id"
    VARIANT_RC=0
    if [ -n "${BENCH_HEAVY:-}" ]; then
      HEAVY_MIN_AVAIL_MB="$HEAVY_MEM_FLOOR_MB" HEAVY_PRIORITY="$HEAVY_PRIORITY_TOKEN" HEAVY_RUN_TIMEOUT_S="$HEAVY_TIMEOUT_S" \
        "$BENCH_HEAVY" env -u BENCH_TRACK AGENT_SKIP=1 OVERLAY="$PWD/../reference-variant" \
        ./run.sh local reference-variant a "$variant_id" > "$variant_log" 2>&1 || VARIANT_RC=$?
    else
      env -u BENCH_TRACK AGENT_SKIP=1 OVERLAY="$PWD/../reference-variant" \
        ./run.sh local reference-variant a "$variant_id" > "$variant_log" 2>&1 || VARIANT_RC=$?
    fi
    variant_score="../runs/$variant_id/artifacts/score.json"
    if ! node -e 'const s=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); process.exit(s.valid===true && s.total===100 ? 0 : 1);' "$variant_score" 2>/dev/null; then
      echo "harness self-check failed: $variant_id did not score a valid 100 (runner exit $VARIANT_RC)" >&2
      echo "see harness/$variant_log and $variant_score" >&2
      exit 3
    fi
    rm -rf "../runs/$variant_id/candidate/node_modules" "../runs/$variant_id/candidate/.next"
    echo "VARIANT PASS $(date -Is) — $variant_id"
  fi
  echo "SELF-CHECK PASS $(date -Is)"
  if [ -n "${BENCH_SELFCHECK_MARKER:-}" ]; then touch "$BENCH_SELFCHECK_MARKER"; fi
fi

# ---- Executor preflight -------------------------------------------------------
# FR-2/FR-3, fail closed (NFR-6): check the executor before any agent run, with
# no prompt and no run directory. One Console export drives both the weekly
# expiry warning and the run-window check.
echo "EXECUTOR PREFLIGHT $(date -Is)"
if [ -n "${BENCH_OPENCODE_BIN:-}" ]; then
  PREFLIGHT_OPENCODE_BIN="$BENCH_OPENCODE_BIN"
else
  PREFLIGHT_OPENCODE_BIN="$(command -v opencode || true)"
fi
if [ -z "$PREFLIGHT_OPENCODE_BIN" ] || [ ! -x "$PREFLIGHT_OPENCODE_BIN" ]; then
  echo "executor preflight failed: no opencode binary on the toolchain PATH" >&2
  exit 3
fi
PREFLIGHT_OPENCODE_VERSION="$(opencode_host_run --version 2>/dev/null | head -n 1 || true)"
case "$PREFLIGHT_OPENCODE_VERSION" in
  "opencode v2."*) ;;
  *) echo "executor preflight failed: opencode 2.x is required, got: ${PREFLIGHT_OPENCODE_VERSION:-none}" >&2; exit 3 ;;
esac

if [ -n "$PIN_MODEL" ] && ark_is_ref "$PIN_MODEL"; then
  :
elif [ -n "$GENERIC_ROUTE" ]; then
  if [ -x "$PWD/model-guide/provider-credential.sh" ]; then
    probe_out="$("$PWD/model-guide/provider-credential.sh" probe "$GENERIC_ROUTE" 2>/dev/null)" || probe_out=""
    if ! printf '%s' "$probe_out" | node -e '
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { raw += chunk; });
process.stdin.on("end", () => {
  let doc;
  try { doc = JSON.parse(raw); } catch { process.exit(3); }
  if (!doc || doc.present !== true) process.exit(3);
  if (typeof doc.expires === "number" && doc.expires <= Date.now()) process.exit(3);
  process.exit(0);
});
'; then
      echo "executor preflight failed: the $GENERIC_ROUTE credential is unavailable" >&2
      exit 3
    fi
  fi
else
if ! "$PWD/opencode-credential.sh" preflight; then
  exit 3
fi
fi

# FR-4 helper supply: verify the resolved ripgrep helper before the batch.
RG_PINNED_SHA256="ebeaf56f8a25e102e9419933423738b3a2a613a444fd749d695e15eba53f71f2"
RG_RESOLVED="${BENCH_RG_BIN:-}"
RG_RESOLVED_SOURCE="bench"
if [ -z "$RG_RESOLVED" ] || [ ! -x "$RG_RESOLVED" ]; then
  RG_RESOLVED="$HOME/.local/share/lending-desk-bench/rg"
  RG_RESOLVED_SOURCE="install"
fi
if [ ! -x "$RG_RESOLVED" ]; then
  RG_RESOLVED="$(command -v rg || true)"
  RG_RESOLVED_SOURCE="path"
fi
if [ -z "$RG_RESOLVED" ]; then
  echo "WARNING: no ripgrep helper resolved; install the pinned build with harness/fetch-rg.sh — the agent grep tool may fail" >&2
else
  RG_RESOLVED_SHA256="$(sha256sum "$RG_RESOLVED" | awk '{print $1}')"
  if [ "$RG_RESOLVED_SHA256" != "$RG_PINNED_SHA256" ]; then
    RG_RESOLVED_VERSION="$("$RG_RESOLVED" --version 2>/dev/null | awk 'NR == 1 {print $2}')"
    if [ "$RG_RESOLVED_SOURCE" = "path" ] && [ "$RG_RESOLVED_VERSION" = "15.1.0" ]; then
      echo "WARNING: rg at $RG_RESOLVED is not the pinned musl build; it may not run in the container image" >&2
    else
      echo "executor preflight failed: ripgrep helper at $RG_RESOLVED does not match the pinned build" >&2
      exit 3
    fi
  fi
fi

# FR-2: the first scheduled model must be listed by the OpenChamber model API.
# A transient helper exit 2 retries up to 2 times with a 5 s delay; a successful
# list without the model stops the batch at once (a missing model is not
# transient). An API that stays unreachable uses the distinct D6 message.
IFS='|' read -r first_provider first_model _first_slug <<< "${MODELS[0]:-}"
FIRST_MODEL_REF="${first_provider:-opencode-go}/${first_model:-}"
MODEL_API_BASE="${BENCH_MODEL_API_BASE:-http://127.0.0.1:38307}"
models_listed=""
model_api_reached=""
helper_failed=""
if ark_is_ref "$FIRST_MODEL_REF"; then
  # The Ark route is checked against the operator opencode.json, with no
  # network call. The plan windows come from `arkcli usage plan`.
  ark_cfg="$(ark_config_file)"
  if ! ark_cfg="$ark_cfg" ark_ref="$FIRST_MODEL_REF" node -e '
const fs = require("node:fs");
let doc;
try { doc = JSON.parse(fs.readFileSync(process.env.ark_cfg, "utf8")); } catch { process.exit(2); }
const ref = process.env.ark_ref;
const separator = ref.indexOf("/");
const providerID = ref.slice(0, separator);
const modelID = ref.slice(separator + 1);
const entry = doc && doc.providers && doc.providers[providerID];
if (!entry || !entry.models || !Object.hasOwn(entry.models, modelID)) process.exit(3);
process.exit(0);
' >/dev/null 2>&1; then
    echo "executor preflight failed: the opencode config does not list $FIRST_MODEL_REF" >&2
    exit 3
  fi
  if ! ark_quota_check; then
    echo "executor preflight failed: the Ark quota windows reached 95 %" >&2
    exit 3
  fi
else
if [ -z "$GENERIC_ROUTE" ]; then
if ! "$PWD/opencode-credential.sh" seed; then
  echo "executor preflight failed: the Console credential seed failed" >&2
  exit 3
fi
fi
for attempt in 1 2 3; do
  if MODELS_OUT="$(python3 -I "$PWD/model-api-refs.py" 2>/dev/null)"; then
    model_api_reached=1
    if printf '%s\n' "$MODELS_OUT" | grep -qFx "$FIRST_MODEL_REF"; then
      models_listed=1
    fi
    break
  else
    helper_rc=$?
    # D7: only exit 2 is transient. Any other failure stops at once.
    if [ "$helper_rc" -ne 2 ]; then
      helper_failed=$helper_rc
      break
    fi
  fi
  [ "$attempt" -lt 3 ] && sleep 5
done
if [ "$models_listed" != "1" ]; then
  if [ -n "$helper_failed" ]; then
    echo "executor preflight failed: the model API helper exited $helper_failed" >&2
  elif [ "$model_api_reached" = "1" ]; then
    echo "executor preflight failed: the model API does not list $FIRST_MODEL_REF" >&2
  else
    echo "executor preflight failed: the model API is unreachable at $MODEL_API_BASE" >&2
  fi
  exit 3
fi
fi
echo "EXECUTOR PREFLIGHT PASS $(date -Is)"
if [ "$PREFLIGHT_ONLY" = "1" ]; then
  echo "BATCH COMPLETE (preflight only) $(date -Is); nothing executed"
  exit 0
fi

# ---- Canary --------------------------------------------------------------------
# Grade the track's calibration candidate through the normal run.sh/grade.sh path
# before any model run. It must be valid and score 100. A broken browser, a
# drained dependency tree, or a suite edit that fails correct code stops the batch
# here instead of publishing a week of harness failures as model scores.
#   BENCH_CANARY=0 skips it with a warning.
if [ "${BENCH_CANARY:-1}" = "0" ]; then
  echo "WARNING: canary skipped; a harness failure would be scored as model results"
else
  canary_id="canary-${TRACK}-${WEEK}-$(date +%s)"
  echo "CANARY $(date -Is) — $canary_id"
  CANARY_RC=0
  if [ -n "${BENCH_HEAVY:-}" ]; then
    # D24: the canary runs through heavy-run p2 with the floor and the limit.
    case "$TRACK" in
      build)  HEAVY_MIN_AVAIL_MB="$HEAVY_MEM_FLOOR_MB" HEAVY_PRIORITY="$HEAVY_PRIORITY_TOKEN" HEAVY_RUN_TIMEOUT_S="$HEAVY_TIMEOUT_S" \
                "$BENCH_HEAVY" env AGENT_SKIP=1 OVERLAY="$PWD/../reference" ./run.sh local reference a "$canary_id" > "canary.log" 2>&1 || CANARY_RC=$? ;;
      bugfix) HEAVY_MIN_AVAIL_MB="$HEAVY_MEM_FLOOR_MB" HEAVY_PRIORITY="$HEAVY_PRIORITY_TOKEN" HEAVY_RUN_TIMEOUT_S="$HEAVY_TIMEOUT_S" \
                "$BENCH_HEAVY" env AGENT_SKIP=1 BENCH_BUG_SET=clean ./run.sh local reference a "$canary_id" > "canary.log" 2>&1 || CANARY_RC=$? ;;
      tests)  HEAVY_MIN_AVAIL_MB="$HEAVY_MEM_FLOOR_MB" HEAVY_PRIORITY="$HEAVY_PRIORITY_TOKEN" HEAVY_RUN_TIMEOUT_S="$HEAVY_TIMEOUT_S" \
                "$BENCH_HEAVY" env AGENT_SKIP=1 OVERLAY="$PWD/tests-track/oracle-overlay" ./run.sh local oracle a "$canary_id" > "canary.log" 2>&1 || CANARY_RC=$? ;;
      change) HEAVY_MIN_AVAIL_MB="$HEAVY_MEM_FLOOR_MB" HEAVY_PRIORITY="$HEAVY_PRIORITY_TOKEN" HEAVY_RUN_TIMEOUT_S="$HEAVY_TIMEOUT_S" \
                "$BENCH_HEAVY" env AGENT_SKIP=1 OVERLAY="$PWD/../reference-change" ./run.sh local reference-change a "$canary_id" > "canary.log" 2>&1 || CANARY_RC=$? ;;
      docs-and-ops) HEAVY_MIN_AVAIL_MB="$HEAVY_MEM_FLOOR_MB" HEAVY_PRIORITY="$HEAVY_PRIORITY_TOKEN" HEAVY_RUN_TIMEOUT_S="$HEAVY_TIMEOUT_S" \
                "$BENCH_HEAVY" env AGENT_SKIP=1 OVERLAY="$PWD/docs-and-ops/oracle-overlay" ./run.sh local oracle a "$canary_id" > "canary.log" 2>&1 || CANARY_RC=$? ;;
    esac
    if [ "$CANARY_RC" -ne 0 ]; then
      echo "canary failed: heavy-run exited $CANARY_RC for $canary_id" >&2
      exit 3
    fi
  else
    case "$TRACK" in
      build)  AGENT_SKIP=1 OVERLAY="$PWD/../reference" ./run.sh local reference a "$canary_id" > "canary.log" 2>&1 ;;
      bugfix) AGENT_SKIP=1 BENCH_BUG_SET=clean ./run.sh local reference a "$canary_id" > "canary.log" 2>&1 ;;
      tests)  AGENT_SKIP=1 OVERLAY="$PWD/tests-track/oracle-overlay" ./run.sh local oracle a "$canary_id" > "canary.log" 2>&1 ;;
      change) AGENT_SKIP=1 OVERLAY="$PWD/../reference-change" ./run.sh local reference-change a "$canary_id" > "canary.log" 2>&1 ;;
      docs-and-ops) AGENT_SKIP=1 OVERLAY="$PWD/docs-and-ops/oracle-overlay" ./run.sh local oracle a "$canary_id" > "canary.log" 2>&1 ;;
    esac
  fi
  canary_score="../runs/$canary_id/artifacts/score.json"
  if ! node -e 'const s=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); process.exit(s.valid===true && s.total===100 ? 0 : 1);' "$canary_score" 2>/dev/null; then
    echo "canary failed: $canary_id did not score a valid 100; see harness/canary.log and $canary_score" >&2
    exit 3
  fi
  # Keep the evidence, drop the 400MB dependency copy.
  rm -rf "../runs/$canary_id/candidate/node_modules" "../runs/$canary_id/candidate/.next"
  echo "CANARY PASS $(date -Is)"
fi

NARMS=$(echo "$ARMS" | wc -w)
TOTAL=$(( ${#MODELS[@]} * REPS * NARMS ))
echo "BATCH START $(date -Is) — ${#MODELS[@]} models x arms[$ARMS] x ${REPS} reps = ${TOTAL} runs"
N=0; OK=0; FAIL=0; SKIP=0

for rep in $(seq 1 "$REPS"); do
  for arm in $ARMS; do
    for entry in "${MODELS[@]}"; do
      IFS='|' read -r provider model slug <<< "$entry"
      run_id="${TRACK_PREFIX}${arm}-${slug}-${WEEK}-r${rep}"
      N=$((N+1))

      score="../runs/$run_id/artifacts/score.json"
      if [ "${FORCE:-0}" != "1" ] || [ -n "$PIN_MODEL" ]; then
        if is_current_trusted_score "$score"; then
          echo "[$N/$TOTAL] SKIP $run_id (current trusted, publishable score)"
          SKIP=$((SKIP+1)); continue
        elif [ -e "$score" ]; then
          echo "[$N/$TOTAL] RE-RUN $run_id (score is invalid, stale, blocked, or untrusted)"
        fi
      fi

      # D24 memory gate: a candidate starts only when MemAvailable holds the
      # floor. Otherwise the batch waits up to BENCH_MEM_WAIT_S and skips the
      # candidate with the pinned lines.
      if [ -n "${BENCH_MEM_FLOOR_MB:-}" ]; then
        mem_file="${BENCH_MEMINFO:-/proc/meminfo}"
        mem_poll="${BENCH_MEM_POLL_S:-60}"
        mem_wait="${BENCH_MEM_WAIT_S:-1200}"
        mem_mb="$(awk '/^MemAvailable:/ {print int($2 / 1024); exit}' "$mem_file" 2>/dev/null)"
        if [ -n "$mem_mb" ] && [ "$mem_mb" -lt "$BENCH_MEM_FLOOR_MB" ]; then
          echo "[$N/$TOTAL] WAIT $run_id (memory: MemAvailable $mem_mb MB under $BENCH_MEM_FLOOR_MB MB)"
          waited=0
          while [ "$waited" -lt "$mem_wait" ]; do
            sleep "$mem_poll"
            waited=$((waited + mem_poll))
            mem_mb="$(awk '/^MemAvailable:/ {print int($2 / 1024); exit}' "$mem_file" 2>/dev/null)"
            [ -n "$mem_mb" ] || break
            [ "$mem_mb" -ge "$BENCH_MEM_FLOOR_MB" ] && break
          done
          if [ -z "$mem_mb" ] || [ "$mem_mb" -lt "$BENCH_MEM_FLOOR_MB" ]; then
            echo "[$N/$TOTAL] SKIP $run_id (memory: MemAvailable ${mem_mb:-0} MB under $BENCH_MEM_FLOOR_MB MB after $mem_wait s)"
            SKIP=$((SKIP+1)); continue
          fi
        fi
      fi

      echo "=================================================================="
      echo "[$N/$TOTAL] START $(date -Is)  $provider/$model  arm=$arm rep=$rep -> $run_id"
      THINKING=max AGENT_TIMEOUT="${AGENT_TIMEOUT:-3600}" \
        ./run.sh "$provider" "$model" "$arm" "$run_id" 2>&1
      rc=$?
      if [ $rc -eq 0 ]; then OK=$((OK+1)); else FAIL=$((FAIL+1)); fi
      echo "[$N/$TOTAL] END   $(date -Is)  $run_id exit=$rc"
    done
  done
done

echo "=================================================================="
echo "BATCH COMPLETE $(date -Is) — ${OK} ok, ${FAIL} failed, ${SKIP} skipped of ${TOTAL}"
./summarize.sh
