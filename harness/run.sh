#!/usr/bin/env bash
# Lending Desk benchmark runner.
#   ./run.sh <provider> <model> <arm: a|b> <run-id>
set -euo pipefail
RUN_ID_PATTERN='^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$'
# Set when the credential scan finds a hit. The run stays invalid and the
# provenance still lands (NFR-1).
CREDENTIAL_LEAK_REASON=""


validate_run_id() {
  local run_id="$1"
  [[ "$run_id" =~ $RUN_ID_PATTERN && "$run_id" != "." && "$run_id" != ".." ]] || {
    echo "unsafe run id: $run_id" >&2; exit 2;
  }
}


PROVIDER="${1:?usage: run.sh <provider> <model> <a|b> <run-id>}"
MODEL="${2:?}"
ARM="${3:?}"
RUN_ID="${4:?}"
validate_run_id "$RUN_ID"
case "$ARM" in a|b) ;; *) echo "arm must be a or b" >&2; exit 2 ;; esac
# shellcheck source=ark-provider.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/ark-provider.sh"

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

if model_is_minimax_m3 "$MODEL"; then
  echo "MiniMax M3 is not allowed" >&2
  exit 2
fi
if { [ "$PROVIDER" = "claude-agent" ] || [ "$PROVIDER" = "claude" ] || [[ "$MODEL" =~ [Cc][Ll][Aa][Uu][Dd][Ee] ]]; } && ! claude_reset_open; then
  echo "Claude is not allowed before 2027-01-05T15:00:00+07:00" >&2
  exit 2
fi
# The Ark Agent Plan runs the same OpenCode container path as opencode-go, but
# only the glm-5.3-flash route is allowed. The `opencode` provider carries the
# free routes of the same Console credential. The planned providers use the
# isolated provider credential helper. `local` keeps the overlay and
# calibration path; runtime probes are harness checks, not agent runs.
if [ "$PROVIDER" != "opencode-go" ] && [ "$PROVIDER" != "opencode" ] && [ "$PROVIDER" != "local" ] && \
   ! provider_is_generic "$PROVIDER" && \
   ! ark_is_route "$PROVIDER" "$MODEL" && \
   [ "${AGENT_SKIP:-0}" != "1" ] && [ -z "${BENCH_RUNTIME_PROBE:-}" ]; then
  echo "unsupported agent provider: $PROVIDER (only opencode-go, opencode, the planned provider routes, and the Ark route run agents)" >&2
  exit 2
fi

# Track: build (default), bugfix, tests, change, or docs-and-ops. Every track
# except build seeds the candidate from a deterministic variant of the clean tree:
#   bugfix      seeded defects to repair (BENCH_BUG_SET, default v1)
#   tests       the correct app; the candidate writes tests (BENCH_MUTANT_SET, default m1)
#   change      the correct app plus change requests (BENCH_CHANGE_SET, default c1)
#   docs-and-ops the correct app plus documentation and verifier stubs (BENCH_DOCS_OPS_SET, default d1)
BENCH_TRACK="${BENCH_TRACK:-build}"
case "$BENCH_TRACK" in build|bugfix|tests|change|docs-and-ops) ;; *) echo "BENCH_TRACK must be build, bugfix, tests, change, or docs-and-ops" >&2; exit 2 ;; esac
BUG_SET="${BENCH_BUG_SET:-v1}"
MUTANT_SET="${BENCH_MUTANT_SET:-m1}"
CHANGE_SET="${BENCH_CHANGE_SET:-c1}"
DOCS_OPS_SET="${BENCH_DOCS_OPS_SET:-d1}"

RUNTIME_PROBE="${BENCH_RUNTIME_PROBE:-}"
case "$RUNTIME_PROBE" in
  ""|ports|container|dependency-copy) ;;
  *) echo "BENCH_RUNTIME_PROBE must be ports, container, or dependency-copy" >&2; exit 2 ;;
esac

RUNTIME_PROBE_HOLD_SECONDS="${BENCH_RUNTIME_PROBE_HOLD_SECONDS:-0}"
if ! [[ "$RUNTIME_PROBE_HOLD_SECONDS" =~ ^[0-9]{1,2}$ ]]; then
  echo "BENCH_RUNTIME_PROBE_HOLD_SECONDS must be an integer from 0 to 60" >&2
  exit 2
fi
if (( 10#$RUNTIME_PROBE_HOLD_SECONDS > 60 )); then
  echo "BENCH_RUNTIME_PROBE_HOLD_SECONDS must be an integer from 0 to 60" >&2
  exit 2
fi

if [ "$RUNTIME_PROBE" = "container" ]; then
  if ! [[ "${BENCH_RUNTIME_PROBE_LABEL:-}" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$ ]]; then
    echo "BENCH_RUNTIME_PROBE_LABEL must be a safe Podman label value" >&2
    exit 2
  fi
fi

port_for_run() {
  local salt="$1" hash
  hash=$(printf '%s' "${RUN_ID}:${salt}" | cksum | awk '{print $1}')
  printf '%s\n' "$((20000 + hash % 20000))"
}

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
H="$ROOT/harness"
# FR-9: under the crontab PATH, node resolves to the snap dispatcher, which
# breaks tsx. Fall back to the operator nvm toolchain when node is missing or
# is the snap dispatcher.
if ! command -v node >/dev/null 2>&1 || [ "$(command -v node)" = "/snap/bin/node" ]; then
  # shellcheck source=toolchain.sh
  source "$H/toolchain.sh"
fi
mapfile -t ARM_B_SKILLS < <(node -e 'for (const skill of require(process.argv[1])) console.log(skill)' "$H/arm-b-skills.json")
# shellcheck source=env.sh
source "$H/env.sh"
# shellcheck source=opencode-host.sh
source "$H/opencode-host.sh"
WORK="$ROOT/runs/$RUN_ID"
OUT="$WORK/artifacts"
CAND="$WORK/candidate"
if [ "$PROVIDER" = "opencode-go" ] || [ "$PROVIDER" = "opencode" ] || provider_is_generic "$PROVIDER" || ark_is_route "$PROVIDER" "$MODEL"; then
  # O1: the run uses the model's default variant; THINKING never reaches the agent.
  THINKING="default"
else
  THINKING="${THINKING:-max}"
fi
PORT_LOCK_ROOT="$ROOT/runs/.port-locks"
PORT_LOCKS=()

PORT_LOCK_TOKEN=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(16).toString("hex"))')
[[ "$PORT_LOCK_TOKEN" =~ ^[a-f0-9]{16,}$ ]] || { echo "could not create port lock token" >&2; exit 2; }

lock_owner_fields() {
  local lock="$1"
  [ -s "$lock/owner.json" ] || return 1
  node -e 'const fs=require("node:fs"); const owner=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if (owner.schema!==1||!Number.isInteger(owner.pid)||owner.pid<1||typeof owner.token!=="string"||!/^[a-f0-9]{16,}$/.test(owner.token)||!Number.isInteger(owner.port)) process.exit(1); console.log(`${owner.pid}\t${owner.token}\t${owner.port}`);' "$lock/owner.json"
}

write_lock_owner() {
  local lock="$1" port="$2" temporary="$lock/owner.json.$PORT_LOCK_TOKEN.tmp"
  LOCK_PID="$$" LOCK_TOKEN="$PORT_LOCK_TOKEN" LOCK_PORT="$port" node -e 'const owner={schema:1,pid:Number(process.env.LOCK_PID),token:process.env.LOCK_TOKEN,port:Number(process.env.LOCK_PORT)}; if (!Number.isInteger(owner.pid)||!Number.isInteger(owner.port)||!/^[a-f0-9]{16,}$/.test(owner.token)) process.exit(1); process.stdout.write(JSON.stringify(owner));' > "$temporary" || return 1
  mv "$temporary" "$lock/owner.json"
}

release_owned_port_lock() {
  local lock="$1" pid token port
  IFS=$'\t' read -r pid token port < <(lock_owner_fields "$lock" 2>/dev/null) || return 0
  [ "$pid" = "$$" ] && [ "$token" = "$PORT_LOCK_TOKEN" ] || return 0
  rm -f "$lock/owner.json"
  rmdir "$lock" 2>/dev/null || true
}

stale_port_lock() {
  local lock="$1" port="$2" pid token owner_port
  IFS=$'\t' read -r pid token owner_port < <(lock_owner_fields "$lock" 2>/dev/null) || return 1
  [ "$owner_port" = "$port" ] || return 1
  kill -0 "$pid" 2>/dev/null && return 1
  return 0
}

reclaim_stale_port_lock() {
  local lock="$1" port="$2" retired
  stale_port_lock "$lock" "$port" || return 1
  retired="$lock.stale.$PORT_LOCK_TOKEN"
  mv "$lock" "$retired" 2>/dev/null || return 1
  rm -rf "$retired"
  return 0
}
release_port_locks() {
  local lock
  for lock in "${PORT_LOCKS[@]}"; do
    release_owned_port_lock "$lock"
  done
}

# Console credential staging (FR-3): one 0600 payload file in a 0700 directory
# under $XDG_RUNTIME_DIR, never under the repository, runs/, or the candidate.
# The EXIT and signal traps remove it on success, failure, timeout, SIGINT,
# and SIGTERM.
AGENT_PID=""
CRED_STAGING=""
cleanup_credential_staging() {
  local dir="${CRED_STAGING:-}"
  [ -n "$dir" ] || return 0
  rm -rf "$dir"
  rmdir "$(dirname "$dir")" 2>/dev/null || true
  CRED_STAGING=""
}
signal_agent_cleanup() {
  local sig="$1"
  if [ -n "$AGENT_PID" ]; then
    kill "-$sig" "$AGENT_PID" 2>/dev/null || true
  fi
  cleanup_credential_staging
  release_port_locks
  exit $((128 + sig))
}
trap 'release_port_locks; cleanup_credential_staging; opencode_host_cleanup' EXIT
trap 'release_port_locks' INT
trap 'release_port_locks' TERM

valid_port_number() {
  local port="$1"
  [[ "$port" =~ ^[0-9]{1,5}$ ]] && [ "$port" -ge 1024 ] && [ "$port" -le 65535 ]
}

reclaim_stale_port_locks() {
  local lock port
  for lock in "$PORT_LOCK_ROOT"/*; do
    [ -d "$lock" ] || continue
    port="${lock##*/}"
    valid_port_number "$port" || continue
    reclaim_stale_port_lock "$lock" "$port" || true
  done
}

port_is_available() {
  local port="$1"
  ! ss -ltnH "sport = :$port" 2>/dev/null | grep -q .
}

claim_port() {
  local salt="$1" requested="$2" attempt port lock
  command -v ss >/dev/null || { echo "ss is required for safe port allocation" >&2; return 1; }
  mkdir -p "$PORT_LOCK_ROOT"
  reclaim_stale_port_locks
  if [ -n "$requested" ]; then
    valid_port_number "$requested" || { echo "invalid requested port: $requested" >&2; return 1; }
  fi
  for ((attempt = 0; attempt < 20000; attempt++)); do
    if [ -n "$requested" ]; then
      port="$requested"
    else
      port=$((20000 + ($(port_for_run "$salt:$attempt") - 20000 + attempt) % 20000))
    fi
    lock="$PORT_LOCK_ROOT/$port"
    if mkdir "$lock" 2>/dev/null; then
      if ! write_lock_owner "$lock" "$port"; then
        rmdir "$lock" 2>/dev/null || true
        continue
      fi
      if port_is_available "$port"; then
        PORT_LOCKS+=("$lock")
        CLAIMED_PORT="$port"
        return 0
      fi
      release_owned_port_lock "$lock"
    else
      for settle in 1 2 3; do
        [ -s "$lock/owner.json" ] && break
        sleep 0.01
      done
      if reclaim_stale_port_lock "$lock" "$port"; then
        continue
      fi
    fi
    [ -z "$requested" ] || break
  done
  echo "unable to reserve a free $salt port" >&2
  return 1
}

REQUESTED_API_PORT="${API_PORT:-}"
REQUESTED_E2E_PORT="${E2E_PORT:-}"
if [ "$RUNTIME_PROBE" != "container" ] && [ "$RUNTIME_PROBE" != "dependency-copy" ]; then
  claim_port api "$REQUESTED_API_PORT"
  API_PORT="$CLAIMED_PORT"
  claim_port e2e "$REQUESTED_E2E_PORT"
  E2E_PORT="$CLAIMED_PORT"
fi

runtime_port_probe() {
  mkdir -p "$OUT"
  printf '{"schema":1,"api_port":%s,"e2e_port":%s}\n' "$API_PORT" "$E2E_PORT" \
    > "$OUT/runtime-port-probe.json"
  if (( 10#$RUNTIME_PROBE_HOLD_SECONDS > 0 )); then
    sleep "$RUNTIME_PROBE_HOLD_SECONDS"
  fi
  exit 0
}

contract_root() {
  if [ "$BENCH_TRACK" = "build" ]; then echo "$ROOT/fixture"; else echo "$WORK/variant"; fi
}

# 0 clean; 3 soft violations inside writable files (graded as is); 5 soft
# violations a graft removes; 4 hard violations. See candidate-contract.ts.
assess_contract() {
  local rc=0
  "$H/node_modules/.bin/tsx" "$H/candidate-contract.ts" "$(contract_root)" "$CAND" --track "$BENCH_TRACK" \
    > "$OUT/candidate-contract.json" || rc=$?
  return "$rc"
}

contract_reasons() {
  node -e 'try { const c = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")); console.error((c.reasons || []).join("; ") || "no contract reason was emitted"); } catch { console.error("the candidate contract did not emit valid JSON"); }' \
    "$OUT/candidate-contract.json" >&2 || true
}

# Under fixture r1 any contract violation discarded the run (19 build runs). A
# soft violation now costs the adherence axis instead: the original tree's
# verdict is kept as contract-violation.json (bound into provenance), and when
# the violation is outside the writable files the writable files are grafted
# onto a fresh comparison tree, so added files and protected edits never reach
# the grader. A hard violation (symlink, special entry, .git) stays invalid.
settle_candidate_contract() {
  local rc=0
  [ -d "$(contract_root)" ] || { echo "$BENCH_TRACK variant tree is missing: $(contract_root)" >&2; return 1; }
  assess_contract || rc=$?
  case "$rc" in
    0) return 0 ;;
    3)
      echo "[$RUN_ID] contract: soft violation inside writable files; graded with an adherence cost:" >&2
      contract_reasons
      cp "$OUT/candidate-contract.json" "$OUT/contract-violation.json"
      return 0
      ;;
    5)
      echo "[$RUN_ID] contract: soft violation; grafting the writable files onto a fresh tree:" >&2
      contract_reasons
      cp "$OUT/candidate-contract.json" "$OUT/contract-violation.json"
      rm -rf "$WORK/candidate-original"
      mv "$CAND" "$WORK/candidate-original"
      "$H/node_modules/.bin/tsx" "$H/candidate-contract.ts" --graft "$(contract_root)" "$WORK/candidate-original" "$CAND" \
        --track "$BENCH_TRACK" > "$OUT/graft.json" || return 1
      node -e 'const fs=require("node:fs"); const v=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if (!/^[a-f0-9]{64}$/.test(v.candidate_sha256)) process.exit(1); fs.writeFileSync(process.argv[2], JSON.stringify({ reason: "contract-violation", from_candidate_sha256: v.candidate_sha256, from_fixture_revision: Number(process.argv[3]) })+"\n");' \
        "$OUT/contract-violation.json" "$OUT/graft-provenance.json" "$FIXTURE_REVISION" || return 1
      rc=0
      assess_contract || rc=$?
      if [ "$rc" -ne 0 ] && [ "$rc" -ne 3 ]; then
        echo "[$RUN_ID] the grafted candidate still violates the contract:" >&2
        contract_reasons
        return 1
      fi
      return 0
      ;;
    *)
      echo "candidate filesystem contract rejected the run:" >&2
      contract_reasons
      return 1
      ;;
  esac
}

write_provenance() {
  local -a graft_env=()
  [ -s "$OUT/candidate-contract.json" ] || return 1
  [ -s "$OUT/execution-identity.json" ] || return 1
  [ -s "$OUT/executor-cohort.json" ] || return 1
  if [ -s "$OUT/graft-provenance.json" ]; then graft_env=("GRAFT_JSON=$OUT/graft-provenance.json"); fi
  env "${graft_env[@]}" RUN_ID="$RUN_ID" ARM="$ARM" MODEL="$PROVIDER/$MODEL" MODE="${RUN_MODE:-unknown}" \
    BENCH_TRACK="$BENCH_TRACK" FIXTURE_REVISION="$FIXTURE_REVISION" \
    "$H/node_modules/.bin/tsx" "$H/provenance-record.ts" "$OUT"
}

json_array() {
  node -e 'process.stdout.write(JSON.stringify(process.argv.slice(1)))' "$@"
}


write_executor_cohort() {
  [ -s "$OUT/execution-identity.json" ] || return 1
  EXECUTION_IDENTITY_PATH="$OUT/execution-identity.json" EXECUTOR_COHORT_ID="${BENCH_EXECUTOR_COHORT_ID:-}" node -e 'const fs=require("node:fs"),crypto=require("node:crypto"),e=process.env,identity=JSON.parse(fs.readFileSync(e.EXECUTION_IDENTITY_PATH,"utf8")); const strings=v=>Array.isArray(v)&&v.length>0&&v.every(x=>typeof x==="string"&&x.length>0); const stable=v=>v===null||["boolean","number","string"].includes(typeof v)?JSON.stringify(v):Array.isArray(v)?"["+v.map(stable).join(",")+"]":typeof v==="object"?"{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}":JSON.stringify(null); if (![1,2].includes(identity.schema)||!/^(a|b)$/.test(identity.arm)||typeof identity.run_id!=="string") throw new Error("execution identity is malformed"); let cohort; if (identity.kind==="not-invoked") cohort={schema:1,kind:"not-invoked",arms:{}}; else { if (!strings(identity.runtime_flags)||!strings(identity.cli_flags)||!identity.skills||typeof identity.skill_tree_sha256!=="string") throw new Error("execution identity flags or skills are malformed"); cohort={schema:1,image_reference:identity.image_reference,image_identity:identity.image_identity,pi:identity.pi,runtime_flags:identity.runtime_flags,cli_flags:identity.cli_flags,arms:{[identity.arm]:{skills:identity.skills,skill_tree_sha256:identity.skill_tree_sha256}}}; } const derived="executor-cohort-"+crypto.createHash("sha256").update(stable(cohort)).digest("hex").slice(0,24); const id=e.EXECUTOR_COHORT_ID||derived; if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)) throw new Error("executor cohort ID is invalid"); cohort.id=id; console.log(JSON.stringify(cohort));' > "$OUT/executor-cohort.json"
}
write_overlay_identity() {
  EXECUTION_RUN_ID="$RUN_ID" EXECUTION_ARM="$ARM" EXECUTION_MODE=overlay \
    "$H/node_modules/.bin/tsx" "$H/execution-identity.ts" --from-env > "$OUT/execution-identity.json"
  write_executor_cohort
}

write_opencode_identity() {
  local opencode_path="$1" opencode_sha256="$2" opencode_version="$3" image_ref="$4" \
    rg_path="$5" rg_sha256="$6" rg_version="$7" runtime_flags_json="$8" cli_flags_json="$9"
  local credential_json='{"integration":"opencode","method":"oauth","refresh_token_delivered":false}'
  local ark_provider=""
  local provider_credential=""
  if ark_is_route "$PROVIDER" "$MODEL"; then
    credential_json='{"integration":"volcengine-agent-plan","method":"standalone","refresh_token_delivered":false}'
    ark_provider="$PROVIDER"
  elif provider_is_generic "$PROVIDER"; then
    credential_json='{"integration":"'"$PROVIDER"'","method":"standalone","refresh_token_delivered":false}'
    provider_credential="$PROVIDER"
  fi
  RUN_ID="$RUN_ID" ARM="$ARM" MODEL_REF="$PROVIDER/$MODEL" IMAGE_REF="$image_ref" \
    OPENCODE_PATH="$opencode_path" OPENCODE_SHA256="$opencode_sha256" OPENCODE_VERSION="$opencode_version" \
    CONFIG_PATH="$OUT/executor/opencode.json" ENTRY_PATH="$H/opencode-entry.sh" \
    RG_PATH="$rg_path" RG_SHA256="$rg_sha256" RG_VERSION="$rg_version" \
    SKILLS_DIR="$OUT/executor/skills" \
    RUNTIME_FLAGS_JSON="$runtime_flags_json" CLI_FLAGS_JSON="$cli_flags_json" \
    CREDENTIAL_JSON="$credential_json" ARK_PROVIDER="$ark_provider" PROVIDER_CREDENTIAL="$provider_credential" \
    COHORT_ID="${BENCH_EXECUTOR_COHORT_ID:-}" \
    IDENTITY_PATH="$OUT/execution-identity.json" COHORT_PATH="$OUT/executor-cohort.json" HARNESS_DIR="$H" \
    BINARY_RECORD_PATH="$OUT/executor/opencode-binary.json" \
    node -e '
const fs = require("node:fs"), crypto = require("node:crypto"), path = require("path");
const E = process.env;
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
const shaFile = (file) => sha(fs.readFileSync(file));
const { hashTree } = require(path.join(E.HARNESS_DIR, "hash-tree.cjs"));
const runtimeFlags = JSON.parse(E.RUNTIME_FLAGS_JSON);
const cliFlags = JSON.parse(E.CLI_FLAGS_JSON);
const skills = {};
if (E.ARM === "b") {
  for (const id of JSON.parse(require("node:fs").readFileSync(require("node:path").join(E.HARNESS_DIR, "arm-b-skills.json"), "utf8"))) {
    skills[id] = hashTree(path.join(E.SKILLS_DIR, id));
  }
}
const imageIdentity = (E.IMAGE_REF.match(/@sha256:([a-f0-9]{64})$/) || [])[1] || "";
const identity = {
  schema: 2, kind: "opencode", run_id: E.RUN_ID, arm: E.ARM,
  opencode: { path: E.OPENCODE_PATH, sha256: E.OPENCODE_SHA256, version: E.OPENCODE_VERSION },
  image_reference: E.IMAGE_REF, image_identity: imageIdentity,
  model_ref: E.MODEL_REF, variant: null,
  config_sha256: shaFile(E.CONFIG_PATH), entry_sha256: shaFile(E.ENTRY_PATH),
  helpers: { rg: { path: E.RG_PATH || null, sha256: E.RG_SHA256 || "", version: E.RG_VERSION || "" } },
  skills, skill_tree_sha256: sha(JSON.stringify(skills)),
  runtime_flags: runtimeFlags, runtime_flags_sha256: sha(JSON.stringify(runtimeFlags)),
  cli_flags: cliFlags, cli_flags_sha256: sha(JSON.stringify(cliFlags)),
  credential: JSON.parse(E.CREDENTIAL_JSON),
  ...(E.ARK_PROVIDER ? { provider: E.ARK_PROVIDER } : E.PROVIDER_CREDENTIAL ? { provider: E.PROVIDER_CREDENTIAL } : {}),
};
fs.writeFileSync(E.IDENTITY_PATH, JSON.stringify(identity, null, 2) + "\n");
const cohort = {
  schema: 1,
  id: E.COHORT_ID || "opencode-" + sha(JSON.stringify([identity.image_reference, identity.opencode, identity.model_ref, identity.config_sha256, identity.entry_sha256])).slice(0, 24),
  image_reference: identity.image_reference, image_identity: identity.image_identity,
  opencode: identity.opencode, model_ref: identity.model_ref, variant: identity.variant,
  config_sha256: identity.config_sha256, entry_sha256: identity.entry_sha256,
  helpers: identity.helpers, credential: identity.credential,
  runtime_flags: identity.runtime_flags, cli_flags: identity.cli_flags,
  arms: { [E.ARM]: { skills: identity.skills, skill_tree_sha256: identity.skill_tree_sha256 } },
};
if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(cohort.id)) throw new Error("executor cohort ID is invalid");
fs.writeFileSync(E.COHORT_PATH, JSON.stringify(cohort, null, 2) + "\n");
fs.writeFileSync(E.BINARY_RECORD_PATH, JSON.stringify({ path: E.OPENCODE_PATH, version: E.OPENCODE_VERSION, sha256: E.OPENCODE_SHA256 }, null, 2) + "\n");
'
}
apply_overlay() {
  local overlay="$1" rel
  [ -d "$overlay" ] || { echo "overlay does not exist: $overlay" >&2; return 1; }
  for rel in "${WRITABLE_CANDIDATE_PATHS[@]}"; do
    [ -f "$overlay/$rel" ] || continue
    mkdir -p "$(dirname "$CAND/$rel")"
    cp "$overlay/$rel" "$CAND/$rel"
  done
  # The tests track's writable surface is a directory of new test files.
  if [ "$BENCH_TRACK" = "tests" ] && [ -d "$overlay/tests" ]; then
    mkdir -p "$CAND/tests"
    cp -R "$overlay/tests/." "$CAND/tests/"
  fi
}

write_invalid() {
  local reason="$1"
  RUN_ID="$RUN_ID" MODELFULL="$PROVIDER/$MODEL" ARM="$ARM" INVALID_REASON="$reason" SCORE_THINKING="$THINKING" \
    node -e 'console.log(JSON.stringify({schema:2,valid:false,trusted:false,publishable:false,rankable:false,provenance_valid:false,suite_current:false,blocked_by_gate:false,invalid_reasons:[process.env.INVALID_REASON],total:null,run_id:process.env.RUN_ID,model:process.env.MODELFULL,arm:process.env.ARM,invalid:process.env.INVALID_REASON,thinking_requested:process.env.SCORE_THINKING}, null, 2))' \
    > "$OUT/score.json"
}

hydrate_candidate_dependencies() {
  # Pi gets fixture dependencies read-only. The host grader receives a private
  # physical copy: the lockfile cache is intentionally not an online requirement,
  # and hard links would let one candidate mutate the fixture or another run.
  rm -rf "$CAND/node_modules"
  cp -a "$ROOT/fixture/node_modules" "$CAND/node_modules"
}


run_container_probe() {
  local probe_image="${BENCH_AGENT_IMAGE:-docker.io/library/node@sha256:6c74791e557ce11fc957704f6d4fe134a7bc8d6f5ca4403205b2966bd488f6b3}"
  local skill_root="${BENCH_SKILL_ROOT:-$H/skills-arm-b}"
  local probe_loopback_port="${BENCH_RUNTIME_PROBE_LOOPBACK_PORT:-9}"
  local probe_host_home_path="${BENCH_RUNTIME_PROBE_HOST_HOME_PATH:-${HOME}}"
  local probe_sibling_run_path="${BENCH_RUNTIME_PROBE_SIBLING_RUN_PATH:-$ROOT/runs}"
  local skill arm_a_agents_backup="" probe_contract=phase9 probe_rc
  local -a podman_args probe_env=(
    -u ANTHROPIC_API_KEY -u OPENAI_API_KEY -u OPENROUTER_API_KEY -u GOOGLE_API_KEY
    -u GEMINI_API_KEY -u DEEPSEEK_API_KEY -u GROQ_API_KEY -u MISTRAL_API_KEY
    -u XAI_API_KEY -u TOGETHER_API_KEY -u CEREBRAS_API_KEY -u FIREWORKS_API_KEY
    -u XIAOMI_API_KEY -u OPENCODE_API_KEY -u BENCH_PROVIDER_ENV
  )

  command -v podman >/dev/null || { echo "podman is required for isolated runtime probes" >&2; return 2; }
  [ -d "$ROOT/fixture/node_modules" ] || { echo "fixture node_modules is unavailable" >&2; return 2; }
  [ -f "$H/runtime-container-probe.cjs" ] || { echo "runtime probe helper is unavailable" >&2; return 2; }
  if ! [[ "$probe_loopback_port" =~ ^[0-9]{1,5}$ ]] || (( 10#$probe_loopback_port < 1 || 10#$probe_loopback_port > 65535 )); then
    echo "BENCH_RUNTIME_PROBE_LOOPBACK_PORT must be a valid TCP port" >&2
    return 2
  fi
  for probe_path in "$probe_host_home_path" "$probe_sibling_run_path"; do
    if [[ "$probe_path" != /* ]] || [ ! -d "$probe_path" ]; then
      echo "runtime probe host paths must be existing absolute directories" >&2
      return 2
    fi
  done
  [ "$MODEL" = "phase6-runtime-probe" ] && probe_contract=phase6
  mkdir -p "$CAND/node_modules"
  podman_args=(run --rm --pull=never --read-only
    --tmpfs /tmp:rw,nosuid,nodev,noexec,size=512m
    --cap-drop=ALL
    --security-opt=no-new-privileges
    --userns=keep-id
    --user "$(id -u):$(id -g)"
    --network slirp4netns:allow_host_loopback=false
    --workdir /workspace
    --env HOME=/tmp
    --env XDG_CONFIG_HOME=/tmp/config
    --env XDG_CACHE_HOME=/tmp/cache
    --env "BENCH_RUNTIME_PROBE_CONTRACT=$probe_contract"
    --env "BENCH_RUNTIME_PROBE_LOOPBACK_PORT=$probe_loopback_port"
    --env "BENCH_RUNTIME_PROBE_HOST_HOME_PATH=$probe_host_home_path"
    --env "BENCH_RUNTIME_PROBE_SIBLING_RUN_PATH=$probe_sibling_run_path"
    --mount "type=bind,src=$CAND,dst=/workspace,rw"
    --mount "type=bind,src=$ROOT/fixture/node_modules,dst=/workspace/node_modules,ro"
    --mount "type=bind,src=$H/runtime-container-probe.cjs,dst=/opt/runtime-container-probe.cjs,ro")

  if [ "$RUNTIME_PROBE" = "container" ]; then
    podman_args+=(--label "lending-desk.runtime-probe=$BENCH_RUNTIME_PROBE_LABEL")
  fi

  case "$ARM" in
    a)
      arm_a_agents_backup="$OUT/arm-a-AGENTS.md"
      ;;
    b)
      for skill in "${ARM_B_SKILLS[@]}"; do
        [ -f "$skill_root/$skill/SKILL.md" ] || { echo "required Arm B skill unavailable: $skill" >&2; return 2; }
        podman_args+=(--mount "type=bind,src=$skill_root/$skill,dst=/opt/skills/$skill,ro")
      done
      ;;
    *) echo "arm must be a or b" >&2; return 2 ;;
  esac

  if [ -n "$arm_a_agents_backup" ]; then
    [ -f "$CAND/AGENTS.md" ] || { echo "Arm A candidate AGENTS.md is missing" >&2; return 2; }
    mv "$CAND/AGENTS.md" "$arm_a_agents_backup"
  fi

  if env "${probe_env[@]}" podman "${podman_args[@]}" "$probe_image" node /opt/runtime-container-probe.cjs; then
    probe_rc=0
  else
    probe_rc=$?
  fi
  if [ -n "$arm_a_agents_backup" ]; then
    mv "$arm_a_agents_backup" "$CAND/AGENTS.md" || return 2
  fi
  return "$probe_rc"
}

# Extract the session export into artifacts/executor/session-export.json.
# The entry script writes the export into the candidate mount because one pipe
# write cannot carry a large export. The runner moves it out of the candidate
# before the candidate contract settles. The marker block in the event stream
# is the fallback for an export that stayed small.
extract_session_export() {
  if [ -f "$CAND/.opencode-session-export.json" ]; then
    mkdir -p "$OUT/executor"
    mv "$CAND/.opencode-session-export.json" "$OUT/executor/session-export.json" || return 1
    return 0
  fi
  [ -s "$OUT/session.json" ] || return 0
  node -e '
const fs = require("node:fs");
const [src, dst] = process.argv.slice(1);
const begin = "--- opencode-session-export-begin ---";
const end = "--- opencode-session-export-end ---";
const text = fs.readFileSync(src, "utf8");
const bi = text.indexOf(begin + "\n");
const ei = bi === -1 ? -1 : text.indexOf("\n" + end, bi);
if (bi === -1 || ei === -1) process.exit(0);
const block = text.slice(bi + begin.length + 1, ei + 1);
try { JSON.parse(block); } catch { process.exit(0); }
fs.writeFileSync(dst, block);
const after = text.slice(ei + 1);
const afterEnd = after.indexOf("\n");
fs.writeFileSync(src, text.slice(0, bi) + (afterEnd === -1 ? "" : after.slice(afterEnd + 1)));
' "$OUT/session.json" "$OUT/executor/session-export.json"
}

# NFR-1: scan the candidate tree, artifacts/, the session stream, and the
# session export for the credential values. A hit redacts every occurrence and
# makes the run invalid. Paths are printed; values never are.
scan_credential_leak() {
  local hits
  if ! hits="$(SCAN_VALUES_JSON="$1" SCAN_ORG_VALUES_JSON="${2:-[]}" node -e '
const fs = require("node:fs"), path = require("node:path");
const root = process.argv[1];
const all = JSON.parse(process.env.SCAN_VALUES_JSON)
  .filter((value) => typeof value === "string" && value.length > 0);
if (all.length === 0) process.exit(2);
const values = [...new Set(all)];
const orgValues = new Set(
  JSON.parse(process.env.SCAN_ORG_VALUES_JSON || "[]")
    .filter((value) => typeof value === "string" && value.length > 0 && values.includes(value))
);
const label = "[REDACTED-CONSOLE-CREDENTIAL]";
const hits = [];

function countIn(text, needle) {
  let count = 0, at = 0;
  while (true) {
    const found = text.indexOf(needle, at);
    if (found === -1) return count;
    count += 1;
    at = found + needle.length;
  }
}

function statusOf(obj) {
  for (const candidate of [
    obj.statusCode, obj.status,
    obj.response && obj.response.statusCode, obj.response && obj.response.status,
  ]) {
    if (typeof candidate === "number" && Number.isInteger(candidate)) return candidate;
    if (typeof candidate === "string" && /^\d{3}$/.test(candidate)) return Number(candidate);
  }
  return null;
}

function bodyText(value) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") { try { return JSON.stringify(value); } catch { return ""; } }
  return "";
}

function statusFromBody(text) {
  try {
    const stack = [JSON.parse(text)];
    while (stack.length > 0) {
      const item = stack.pop();
      if (!item || typeof item !== "object") continue;
      for (const key of ["statusCode", "status"]) {
        if (item[key] === 429 || item[key] === "429") return 429;
      }
      for (const child of Object.values(item)) {
        if (child && typeof child === "object") stack.push(child);
      }
    }
  } catch {}
  return /(?:^|[^0-9])429(?:[^0-9]|$)/.test(text) ? 429 : null;
}

function collectKnownBodies(node, out, seen, inheritedStatus = null) {
  if (!node || typeof node !== "object" || seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) collectKnownBodies(item, out, seen, inheritedStatus);
    return;
  }
  const hasOwnBody = Object.hasOwn(node, "responseBody");
  const ownBody = hasOwnBody ? node.responseBody : null;
  const response = node.response && typeof node.response === "object" && !Array.isArray(node.response)
    ? node.response : null;
  const hasResponseBody = Boolean(response && Object.hasOwn(response, "body"));
  const responseBody = hasResponseBody ? response.body : null;
  const hasBareBody = !hasOwnBody && !hasResponseBody && Object.hasOwn(node, "body");
  const bareBody = hasBareBody ? node.body : null;
  const status = statusOf(node) ?? inheritedStatus;
  for (const candidate of [ownBody, responseBody, bareBody]) {
    if (candidate === null || candidate === undefined) continue;
    const text = bodyText(candidate);
    if (!text) continue;
    if ((status === 429 || (status === null && statusFromBody(text) === 429))
      && text.includes("Free usage limit reached")) out.push(text);
  }
  for (const [key, child] of Object.entries(node)) {
    if (key === "responseBody") continue;
    if (response && child === response) {
      for (const [rkey, rchild] of Object.entries(response)) {
        if (rkey === "body") continue;
        if (rchild && typeof rchild === "object") collectKnownBodies(rchild, out, seen, status);
      }
      continue;
    }
    if ((hasOwnBody || hasResponseBody) && key === "body") continue;
    if (child && typeof child === "object") collectKnownBodies(child, out, seen, status);
  }
}

function sessionBodies(text) {
  const out = [], seen = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (!event || typeof event !== "object" || Array.isArray(event)) continue;
    if (!event.error || typeof event.error !== "object") continue;
    collectKnownBodies(event.error, out, seen);
  }
  return out;
}

function exportErrorBodies(doc) {
  const out = [], seenVisited = new Set(), seenBodies = new Set();
  const visit = (node) => {
    if (!node || typeof node !== "object" || seenVisited.has(node)) return;
    seenVisited.add(node);
    if (Array.isArray(node)) { for (const item of node) visit(item); return; }
    for (const [key, child] of Object.entries(node)) {
      if (child && typeof child === "object") {
        if (key.toLowerCase() === "error") collectKnownBodies(child, out, seenBodies);
        visit(child);
      }
    }
  };
  visit(doc);
  return out;
}

function allowedBodiesFor(relative, data) {
  try {
    if (relative === "artifacts/session.json") return sessionBodies(data.toString("utf8"));
    if (relative === "artifacts/executor/session-export.json") return exportErrorBodies(JSON.parse(data.toString("utf8")));
  } catch {}
  return [];
}

const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(full); continue; }
    if (!entry.isFile()) continue;
    let data = fs.readFileSync(full);
    const relative = path.relative(root, full).split(path.sep).join("/");
    const allowedBodies = allowedBodiesFor(relative, data);
    const original = data.toString("binary");
    let changed = false, leak = false;
    for (const value of values) {
      const occurrences = countIn(original, value);
      if (!occurrences) continue;
      changed = true;
      if (!orgValues.has(value)) { leak = true; continue; }
      let allowed = 0;
      for (const body of allowedBodies) allowed += countIn(body, value);
      if (occurrences > allowed) leak = true;
    }
    if (changed) {
      let updated = original;
      for (const value of values) updated = updated.split(value).join(label);
      if (updated !== original) fs.writeFileSync(full, Buffer.from(updated, "binary"));
    }
    if (leak) hits.push(full);
  }
};
walk(root);
process.stdout.write(hits.join("\n"));
' "$WORK")"; then
    echo "[$RUN_ID] credential leak scan failed to complete" >&2
    return 2
  fi
  [ -z "$hits" ] && return 0
  echo "[$RUN_ID] Console credential reached run output; redacted:" >&2
  while IFS= read -r hit; do
    echo "  ${hit#"$WORK"/}" >&2
  done <<< "$hits"
  return 1
}

run_agent_container() {
  local opencode_image="${BENCH_AGENT_IMAGE:-docker.io/library/node@sha256:6c74791e557ce11fc957704f6d4fe134a7bc8d6f5ca4403205b2966bd488f6b3}"
  local skill_root="${BENCH_SKILL_ROOT:-$H/skills-arm-b}"
  local arm_a_agents_backup="" agent_rc=0 skill
  local opencode_bin opencode_real opencode_version opencode_sha256
  local rg_src rg_sha256="" rg_version="" rg_out="$OUT/rg"
  local runtime_base staging payload runtime_flags_json cli_flags_json scan_values_json scan_org_values_json="[]"
  local -a podman_args scan_values scan_org_values

  command -v podman >/dev/null || { echo "podman is required for isolated agent runs" >&2; return 2; }
  [ -d "$ROOT/fixture/node_modules" ] || { echo "fixture node_modules is unavailable" >&2; return 2; }

  # FR-2: resolve the OpenCode binary from BENCH_OPENCODE_BIN first, else the
  # toolchain PATH, and record the real path, the version, and the SHA-256.
  if [ -n "${BENCH_OPENCODE_BIN:-}" ]; then
    opencode_bin="$BENCH_OPENCODE_BIN"
  else
    opencode_bin="$(command -v opencode || true)"
  fi
  if [ -z "$opencode_bin" ] || [ ! -x "$opencode_bin" ]; then
    echo "OpenCode binary is unavailable (set BENCH_OPENCODE_BIN or put opencode on the toolchain PATH)" >&2
    return 2
  fi
  opencode_real="$(realpath "$opencode_bin")"
  opencode_version="$(opencode_host_run --version 2>/dev/null | head -n 1)"
  [ -n "$opencode_version" ] || { echo "OpenCode did not report a version" >&2; return 2; }
  opencode_sha256="$(sha256sum "$opencode_real" | awk '{print $1}')"

  # FR-4: resolve the catalog route and write the config before FR-3 staging.
  # Catalog models keep their exact bytes. A route failure exits the script.
  local model_missing=0 model_entry_file="" config_tmp config_path catalog_rc=0 config_generator catalog_scanner provider_entry=0 provider_meta_file=""
  config_path="$OUT/executor/opencode.json"
  config_tmp="$OUT/executor/opencode.json.tmp"
  mkdir -p "$OUT/executor" || { echo "could not create OpenCode config directory" >&2; exit 2; }
  catalog_scanner='
const fs = require("node:fs");
const ref = process.env.MODEL_REF;
const separator = ref.indexOf("/");
const provider = ref.slice(0, separator);
const modelID = ref.slice(separator + 1);
const modelsNeedle = Buffer.from("\"models\"");
const idNeedle = Buffer.from("\"id\"");
const lookahead = 4096;
const maxObject = 8 * 1024 * 1024;
let pending = Buffer.alloc(0);
let active = null;
let root = null;
let sawProvider = false;
let catalogSeen = false;
let requestedResult = null;
function fail(message) { console.error(message); process.exit(2); }
function space(byte) { return byte === 32 || byte === 9 || byte === 10 || byte === 13; }
function plain(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function validProvider(value) {
  if (!plain(value) || !plain(value.models)) return false;
  for (const model of Object.values(value.models)) {
    if (!plain(model) || !Object.hasOwn(model, "id")) return false;
  }
  return true;
}
function rootStart(buffer, index) {
  let at = index + 1;
  while (at < buffer.length && space(buffer[at])) at++;
  if (at >= buffer.length) return -2;
  if (buffer[at] !== 34) return -1;
  let escaped = false;
  for (at++; at < buffer.length; at++) {
    const byte = buffer[at];
    if (escaped) { escaped = false; continue; }
    if (byte === 92) { escaped = true; continue; }
    if (byte === 34) break;
  }
  if (at >= buffer.length) return -2;
  at++;
  while (at < buffer.length && space(buffer[at])) at++;
  if (at >= buffer.length) return -2;
  return buffer[at] === 58 ? index : -1;
}
function stringEnd(buffer, start) {
  let escaped = false;
  for (let at = start + 1; at < buffer.length; at++) {
    const byte = buffer[at];
    if (escaped) { escaped = false; continue; }
    if (byte === 92) { escaped = true; continue; }
    if (byte === 34) return at;
  }
  return -1;
}
function processValue(key, value) {
  if (key === provider) {
    if (!validProvider(value)) fail("OpenCode provider catalog is malformed");
    requestedResult = Object.hasOwn(value.models, modelID) ? 0 : 1;
    return null;
  }
  if (validProvider(value)) sawProvider = true;
  return null;
}
function finishRoot() {
  if (requestedResult !== null) {
    const result = requestedResult;
    requestedResult = null;
    sawProvider = false;
    root = null;
    return result;
  }
  if (!sawProvider) { root = null; return null; }
  catalogSeen = true;
  sawProvider = false;
  root = null;
  return null;
}
function startValue(key) {
  const first = pending[0];
  if (first === 123 || first === 91) {
    active = { key, kind: "composite", bytes: pending, pos: 0, stack: [], inString: false, escaped: false };
  } else if (first === 34) {
    active = { key, kind: "string", bytes: pending, pos: 1 };
  } else {
    active = { key, kind: "primitive", bytes: pending, pos: 0 };
  }
  pending = Buffer.alloc(0);
}
function scanActive(final) {
  if (active.bytes.length > maxObject) fail("OpenCode catalog object exceeds the size limit");
  let end = -1;
  if (active.kind === "composite") {
    for (; active.pos < active.bytes.length; active.pos++) {
      const byte = active.bytes[active.pos];
      if (active.inString) {
        if (active.escaped) active.escaped = false;
        else if (byte === 92) active.escaped = true;
        else if (byte === 34) active.inString = false;
        continue;
      }
      if (byte === 34) { active.inString = true; continue; }
      if (byte === 123 || byte === 91) { active.stack.push(byte); continue; }
      if (byte === 125 || byte === 93) {
        const open = active.stack.pop();
        if ((byte === 125 && open !== 123) || (byte === 93 && open !== 91)) {
          fail("OpenCode catalog is not valid JSON");
        }
        if (active.stack.length === 0) { end = active.pos; break; }
      }
    }
  } else if (active.kind === "string") {
    end = stringEnd(active.bytes, 0);
  } else {
    for (; active.pos < active.bytes.length; active.pos++) {
      const byte = active.bytes[active.pos];
      if (space(byte) || byte === 44 || byte === 125) { end = active.pos - 1; break; }
    }
    if (end < 0 && final) end = active.bytes.length - 1;
  }
  return end;
}
function feed(chunk, final) {
  if (active) active.bytes = Buffer.concat([active.bytes, chunk]);
  else pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
  while (true) {
    if (active) {
      const end = scanActive(final);
      if (end < 0) return null;
      const key = active.key;
      const text = active.bytes.subarray(0, end + 1).toString("utf8");
      pending = active.bytes.subarray(end + 1);
      active = null;
      let value;
      try { value = JSON.parse(text); }
      catch { fail("OpenCode catalog is not valid JSON"); }
      const result = processValue(key, value);
      if (result !== null) return result;
      root.expect = "comma";
      continue;
    }
    if (root) {
      let skipped = 0;
      while (skipped < pending.length && space(pending[skipped])) skipped++;
      if (skipped) pending = pending.subarray(skipped);
      if (!pending.length) return null;
      if (root.expect === "key" || root.expect === "member") {
        if (pending[0] === 125) {
          if (root.expect === "member") fail("OpenCode catalog has a trailing comma");
          pending = pending.subarray(1);
          const result = finishRoot();
          if (result !== null) return result;
          continue;
        }
        if (pending[0] !== 34) fail("OpenCode catalog is malformed");
        const end = stringEnd(pending, 0);
        if (end < 0) {
          if (pending.length > maxObject) fail("OpenCode catalog key exceeds the size limit");
          return null;
        }
        let key;
        try { key = JSON.parse(pending.subarray(0, end + 1).toString("utf8")); }
        catch { fail("OpenCode catalog is not valid JSON"); }
        pending = pending.subarray(end + 1);
        root.key = key;
        root.expect = "colon";
        continue;
      }
      if (root.expect === "colon") {
        if (pending[0] !== 58) fail("OpenCode catalog is malformed");
        pending = pending.subarray(1);
        root.expect = "value";
        continue;
      }
      if (root.expect === "value") {
        startValue(root.key);
        continue;
      }
      if (pending[0] === 44) {
        pending = pending.subarray(1);
        root.expect = "member";
        continue;
      }
      if (pending[0] === 125) {
        pending = pending.subarray(1);
        const result = finishRoot();
        if (result !== null) return result;
        continue;
      }
      fail("OpenCode catalog is malformed");
    }
    const index = pending.indexOf(123);
    if (index < 0) {
      if (pending.length > 512) pending = pending.subarray(pending.length - 512);
      return null;
    }
    const start = rootStart(pending, index);
    if (start === -2) { pending = pending.subarray(index); return null; }
    if (start === -1) { pending = pending.subarray(index + 1); continue; }
    if (!final && pending.length < index + lookahead) {
      pending = pending.subarray(index);
      return null;
    }
    const head = pending.subarray(index, Math.min(pending.length, index + lookahead));
    if (head.indexOf(modelsNeedle) < 0 || head.indexOf(idNeedle) < 0) {
      pending = pending.subarray(index + 1);
      continue;
    }
    root = { expect: "key", key: "" };
    sawProvider = false;
    requestedResult = null;
    pending = pending.subarray(index + 1);
  }
}
const vm = require("node:vm");
function modernCatalog(path) {
  const marker = Buffer.from("{\"chat-completions\":{");
  const scan = Buffer.alloc(65536);
  let offset = -1;
  let fd;
  try {
    fd = fs.openSync(path, "r");
    let pos = 0;
    let carry = Buffer.alloc(0);
    while (offset < 0) {
      const n = fs.readSync(fd, scan, 0, scan.length, pos);
      if (n <= 0) break;
      const chunk = carry.length ? Buffer.concat([carry, scan.subarray(0, n)]) : scan.subarray(0, n);
      const index = chunk.indexOf(marker);
      if (index >= 0) { offset = pos - carry.length + index; break; }
      carry = Buffer.from(chunk.subarray(Math.max(0, chunk.length - (marker.length - 1))));
      pos += n;
    }
  } catch {
    fail("cannot read OpenCode binary");
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  if (offset < 0) return null;
  const object = Buffer.alloc(65536);
  const parts = [];
  let total = 0;
  let depth = 0;
  let opened = false;
  let inString = false;
  let escaped = false;
  let done = false;
  fd = fs.openSync(path, "r");
  try {
    let pos = offset;
    while (!done) {
      const n = fs.readSync(fd, object, 0, object.length, pos);
      if (n <= 0) break;
      let start = 0;
      for (let i = 0; i < n; i++) {
        const byte = object[i];
        if (!opened) {
          if (byte !== 123) continue;
          opened = true;
          start = i;
        }
        if (inString) {
          if (escaped) escaped = false;
          else if (byte === 92) escaped = true;
          else if (byte === 34) inString = false;
          continue;
        }
        if (byte === 34) { inString = true; continue; }
        if (byte === 123) { depth++; continue; }
        if (byte === 125) {
          depth--;
          if (depth === 0) {
            parts.push(Buffer.from(object.subarray(start, i + 1)));
            total += i + 1 - start;
            done = true;
            break;
          }
        }
      }
      if (!done) {
        if (start < n) {
          parts.push(Buffer.from(object.subarray(start, n)));
          total += n - start;
        }
        if (total > maxObject) fail("OpenCode catalog object exceeds the size limit");
        pos += n;
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  if (!done) fail("OpenCode catalog is truncated");
  if (total > maxObject) fail("OpenCode catalog object exceeds the size limit");
  let doc;
  try {
    doc = vm.runInNewContext("(" + Buffer.concat(parts).toString("utf8") + ")", Object.create(null), { timeout: 1000 });
  } catch {
    fail("OpenCode catalog is malformed");
  }
  if (!plain(doc)) fail("OpenCode catalog is malformed");
  const categories = Object.values(doc);
  if (categories.length === 0) fail("OpenCode catalog is malformed");
  const models = new Set();
  for (const category of categories) {
    if (!plain(category)) fail("OpenCode catalog is malformed");
    for (const [id, entry] of Object.entries(category)) {
      if (!plain(entry)) fail("OpenCode catalog is malformed");
      models.add(id);
    }
  }
  return models;
}
const modern = modernCatalog(process.env.OPENCODE_BIN_PATH);
if (modern !== null) process.exit(provider === "opencode" && modern.has(modelID) ? 0 : 1);
const stream = fs.createReadStream(process.env.OPENCODE_BIN_PATH, { highWaterMark: 65536 });
stream.on("error", () => fail("cannot read OpenCode binary"));
stream.on("data", (chunk) => {
  const result = feed(chunk, false);
  if (result !== null) { stream.destroy(); process.exit(result); }
});
stream.on("end", () => {
  if (active || root) fail("OpenCode catalog is truncated");
  const result = feed(Buffer.alloc(0), true);
  if (active || root) fail("OpenCode catalog is truncated");
  if (result !== null) process.exit(result);
  if (catalogSeen) process.exit(1);
  fail("OpenCode catalog is unavailable");
});
'
  OPENCODE_BIN_PATH="$opencode_real" MODEL_REF="$PROVIDER/$MODEL" node -e "$catalog_scanner" || catalog_rc=$?
  case "$catalog_rc" in
    0) model_missing=0 ;;
    1) model_missing=1 ;;
    *) exit 2 ;;
  esac
  if [ "$model_missing" = "1" ]; then
    model_entry_file="$OUT/executor/model-entry.json"
    if ark_is_route "$PROVIDER" "$MODEL"; then
      provider_entry=1
      if ! ark_cfg="$(ark_config_file)" ark_ref="$PROVIDER/$MODEL" node -e '
const fs = require("node:fs");
let doc;
try { doc = JSON.parse(fs.readFileSync(process.env.ark_cfg, "utf8")); } catch { process.exit(2); }
const ref = process.env.ark_ref;
const separator = ref.indexOf("/");
const providerID = ref.slice(0, separator);
const modelID = ref.slice(separator + 1);
const entry = doc && doc.providers && doc.providers[providerID];
if (!entry || !entry.models || !Object.hasOwn(entry.models, modelID)) process.exit(3);
process.stdout.write(JSON.stringify(entry) + "\n");
' > "$model_entry_file"; then
        rm -f "$model_entry_file"
        echo "[$RUN_ID] the opencode config does not list $PROVIDER/$MODEL" >&2
        exit 2
      fi
    else
    if ! BENCH_MODEL_API_BASE="${BENCH_MODEL_API_BASE:-http://127.0.0.1:38307}" \
      python3 -I "$H/model-api-refs.py" "$PROVIDER/$MODEL" > "$model_entry_file"; then
      rm -f "$model_entry_file"
      exit 2
    fi
    fi
  fi
  if provider_is_generic "$PROVIDER"; then
    provider_meta_file="$OUT/executor/provider-config.json"
    PROVIDER_ID="$PROVIDER" OUT_META="$provider_meta_file" \
      BENCH_OPENCODE_CONFIG="${BENCH_OPENCODE_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/opencode/opencode.json}" \
      "$H/node_modules/.bin/tsx" "$H/provider-config-meta.ts" > "$provider_meta_file" \
      || { rm -f "$provider_meta_file"; provider_meta_file=""; }
  fi

  config_generator='
const fs = require("node:fs");
const armB = process.env.ARM_B === "1";
const config = {
  $schema: "https://opencode.ai/config.json",
  model: process.env.MODEL_REF,
  ...(armB ? { skills: { paths: ["/opt/skills"] }, instructions: ["/workspace/AGENTS.md"] } : {}),
  permissions: [
    { action: "question", resource: "*", effect: "deny" },
    { action: "websearch", resource: "*", effect: "deny" },
    { action: "subagent", resource: "*", effect: "deny" },
    { action: "read", resource: "/tmp/data/**", effect: "deny" },
    { action: "edit", resource: "/tmp/data/**", effect: "deny" },
    { action: "skill", resource: "*", effect: "deny" },
    ...(armB ? JSON.parse(fs.readFileSync(require("node:path").join(process.env.HARNESS_DIR, "arm-b-skills.json"), "utf8"))
      .map((resource) => ({ action: "skill", resource, effect: "allow" })) : []),
  ],
};
if (process.env.PROVIDER_META_PATH) {
  const separator = process.env.MODEL_REF.indexOf("/");
  const providerID = process.env.MODEL_REF.slice(0, separator);
  const modelID = process.env.MODEL_REF.slice(separator + 1);
  let meta = {};
  try {
    const raw = JSON.parse(fs.readFileSync(process.env.PROVIDER_META_PATH, "utf8"));
    if (raw && typeof raw === "object" && !Array.isArray(raw)) meta = raw;
  } catch {}
  const models = meta.models && typeof meta.models === "object" && !Array.isArray(meta.models) ? { ...meta.models } : {};
  if (process.env.MODEL_MISSING === "1") {
    models[modelID] = JSON.parse(fs.readFileSync(process.env.MODEL_ENTRY_PATH, "utf8"));
  }
  if (Object.keys(models).length > 0 || Object.keys(meta).length > 0) {
    config.providers = { [providerID]: { ...meta, models } };
  }
} else if (process.env.MODEL_MISSING === "1") {
  const separator = process.env.MODEL_REF.indexOf("/");
  const providerID = process.env.MODEL_REF.slice(0, separator);
  const modelID = process.env.MODEL_REF.slice(separator + 1);
  if (process.env.PROVIDER_ENTRY === "1") {
    const provider = JSON.parse(fs.readFileSync(process.env.MODEL_ENTRY_PATH, "utf8"));
    config.providers = { [providerID]: provider };
  } else {
    const entry = JSON.parse(fs.readFileSync(process.env.MODEL_ENTRY_PATH, "utf8"));
    config.providers = { [providerID]: { models: { [modelID]: entry } } };
  }
}
fs.writeFileSync(process.env.CONFIG_TMP, JSON.stringify(config, null, 2) + "\n");
'
  if ! ARM_B="$([ "$ARM" = "b" ] && echo 1 || echo 0)" MODEL_REF="$PROVIDER/$MODEL" \
    MODEL_MISSING="$model_missing" MODEL_ENTRY_PATH="$model_entry_file" PROVIDER_ENTRY="$provider_entry" \
    PROVIDER_META_PATH="${provider_meta_file:-}" \
    CONFIG_TMP="$config_tmp" HARNESS_DIR="$H" node -e "$config_generator" 2>/dev/null; then
    rm -f "$model_entry_file" "$config_tmp" "$config_path"
    echo "could not generate OpenCode config" >&2
    exit 2
  fi
  rm -f "$model_entry_file"
  if ! mv "$config_tmp" "$config_path"; then
    rm -f "$config_tmp" "$config_path"
    echo "could not install OpenCode config" >&2
    exit 2
  fi

  # FR-3: stage the access-only provider credential under $XDG_RUNTIME_DIR.
  runtime_base="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  mkdir -p "$runtime_base/lending-desk-bench"
  chmod 700 "$runtime_base/lending-desk-bench"
  staging="$runtime_base/lending-desk-bench/$RUN_ID"
  mkdir -p "$staging"
  chmod 700 "$staging"
  CRED_STAGING="$staging"
  payload="$staging/payload"
  if ark_is_route "$PROVIDER" "$MODEL"; then
    if ! "$H/model-guide/provider-credential.sh" seed "$ARK_PROVIDER"; then
      echo "[$RUN_ID] Ark credential export failed" >&2
      return 2
    fi
    if ! "$H/model-guide/provider-credential.sh" export "$ARK_PROVIDER" > "$payload"; then
      echo "[$RUN_ID] Ark credential export failed" >&2
      return 2
    fi
  elif provider_is_generic "$PROVIDER"; then
    if ! "$H/model-guide/provider-credential.sh" seed "$PROVIDER"; then
      echo "[$RUN_ID] provider credential export failed" >&2
      return 2
    fi
    if ! "$H/model-guide/provider-credential.sh" export "$PROVIDER" > "$payload"; then
      echo "[$RUN_ID] provider credential export failed" >&2
      return 2
    fi
  else
  if ! "$H/opencode-credential.sh" export > "$payload"; then
    echo "[$RUN_ID] Console credential export failed" >&2
    return 2
  fi
  fi
  chmod 600 "$payload"
  if ark_is_route "$PROVIDER" "$MODEL"; then
    mapfile -t scan_values < <("$H/model-guide/provider-credential.sh" scan-values "$ARK_PROVIDER")
  elif provider_is_generic "$PROVIDER"; then
    mapfile -t scan_values < <("$H/model-guide/provider-credential.sh" scan-values "$PROVIDER")
  else
    mapfile -t scan_values < <("$H/opencode-credential.sh" scan-values)
  fi
  if [ "${#scan_values[@]}" -eq 0 ]; then
    if ark_is_route "$PROVIDER" "$MODEL"; then
      echo "[$RUN_ID] Ark credential scan values are unavailable" >&2
    elif provider_is_generic "$PROVIDER"; then
      echo "[$RUN_ID] provider credential scan values are unavailable" >&2
    else
      echo "[$RUN_ID] Console credential scan values are unavailable" >&2
    fi
    return 2
  fi
  scan_values_json=$(json_array "${scan_values[@]}")
  if ! ark_is_route "$PROVIDER" "$MODEL" && ! provider_is_generic "$PROVIDER"; then
    mapfile -t scan_org_values < <(CREDENTIAL_PAYLOAD="$payload" node -e '
const fs = require("node:fs");
let data;
try { data = JSON.parse(fs.readFileSync(process.env.CREDENTIAL_PAYLOAD, "utf8")); } catch { process.exit(0); }
if (!Array.isArray(data)) process.exit(0);
const seen = new Set();
for (const entry of data) {
  const value = entry && entry.value;
  if (!value || typeof value !== "object") continue;
  const metadata = value.metadata;
  const org = metadata && metadata.orgID;
  if (typeof org !== "string" || org.length === 0) continue;
  const secrets = [value.access, value.refresh, value.key]
    .filter((item) => typeof item === "string" && item.length > 0);
  if (secrets.includes(org)) continue;
  if (!seen.has(org)) { seen.add(org); process.stdout.write(org + "\n"); }
}
')
    if [ "${#scan_org_values[@]}" -gt 0 ]; then
      scan_org_values_json=$(json_array "${scan_org_values[@]}")
    fi
  fi


  # Arm B mounts a per-run skill snapshot; the host folders are never mounted.
  if [ "$ARM" = "b" ]; then
    mkdir -p "$OUT/executor/skills"
    for skill in "${ARM_B_SKILLS[@]}"; do
      [ -f "$skill_root/$skill/SKILL.md" ] || { echo "required Arm B skill unavailable: $skill" >&2; return 2; }
      rm -rf "$OUT/executor/skills/$skill"
      cp -R "$skill_root/$skill" "$OUT/executor/skills/$skill"
    done
    if ! HARNESS_DIR="$H" OUT="$OUT" BENCH_SKILL_PINS="${BENCH_SKILL_PINS:-$H/skill-pins.json}" node -e '
      const path = require("node:path");
      const { checkSkillPins } = require(path.join(process.env.HARNESS_DIR, "hash-tree.cjs"));
      process.exit(checkSkillPins(
        path.join(process.env.OUT, "executor/skills"),
        process.env.BENCH_SKILL_PINS,
        "arm-B skill snapshot",
      ) ? 0 : 1);
    '; then
      exit 2
    fi
  fi

  # FR-4 helper supply: resolve the static ripgrep (BENCH_RG_BIN, then the
  # default install path, then PATH) and copy it into the per-run tree.
  rg_src="${BENCH_RG_BIN:-}"
  if [ -z "$rg_src" ] || [ ! -x "$rg_src" ]; then
    rg_src="$HOME/.local/share/lending-desk-bench/rg"
  fi
  if [ ! -x "$rg_src" ]; then
    rg_src="$(command -v rg || true)"
  fi
  if [ -n "$rg_src" ] && [ -x "$rg_src" ]; then
    cp "$rg_src" "$rg_out"
    chmod 755 "$rg_out"
    rg_sha256="$(sha256sum "$rg_src" | awk '{print $1}')"
    rg_version="$("$rg_src" --version 2>/dev/null | awk 'NR == 1 {print $2}')"
  else
    echo "[$RUN_ID] WARNING: ripgrep helper unavailable; the agent grep tool may fail" >&2
  fi

  # design.md 1.2: the exact Podman argument list, in order.
  podman_args=(run --rm -i --pull=never --read-only
    --tmpfs /tmp:rw,nosuid,nodev,noexec,size=512m
    --tmpfs /run/opencode:rw,nosuid,nodev,size=64m
    --cap-drop=ALL
    --security-opt=no-new-privileges
    --userns=keep-id
    --user "$(id -u):$(id -g)"
    --network slirp4netns:allow_host_loopback=false
    --mount "type=bind,src=$CAND,dst=/workspace,rw"
    --mount "type=bind,src=$ROOT/fixture/node_modules,dst=/workspace/node_modules,ro"
    --mount "type=bind,src=$opencode_real,dst=/usr/local/bin/opencode,ro"
    --mount "type=bind,src=$rg_out,dst=/usr/local/bin/rg,ro"
    --mount "type=bind,src=$H/opencode-entry.sh,dst=/entry/opencode-entry.sh,ro"
    --mount "type=bind,src=$OUT/executor/opencode.json,dst=/config/opencode.json,ro")

  if [ "$RUNTIME_PROBE" = "container" ]; then
    podman_args+=(--label "lending-desk.runtime-probe=$BENCH_RUNTIME_PROBE_LABEL")
  fi

  case "$ARM" in
    a)
      arm_a_agents_backup="$OUT/arm-a-AGENTS.md"
      ;;
    b)
      podman_args+=(--mount "type=bind,src=$OUT/executor/skills,dst=/opt/skills,ro")
      ;;
    *) echo "arm must be a or b" >&2; return 2 ;;
  esac

  podman_args+=(
    --env HOME=/tmp/home
    --env XDG_CONFIG_HOME=/tmp/config
    --env XDG_DATA_HOME=/tmp/data
    --env XDG_STATE_HOME=/tmp/state
    --env XDG_CACHE_HOME=/tmp/cache
    --env OPENCODE_CONFIG=/config/opencode.json
    --env OPENCODE_DISABLE_PROJECT_CONFIG=1
    --env OPENCODE_DISABLE_CLAUDE_CODE=1
    --env OPENCODE_DISABLE_CLAUDE_CODE_SKILLS=1
    --env OPENCODE_DISABLE_AUTOUPDATE=1
    --env OPENCODE_DISABLE_MODELS_FETCH=1
    --env "AGENT_TIMEOUT=${AGENT_TIMEOUT:-3600}"
    --workdir /workspace
    "$opencode_image"
    /entry/opencode-entry.sh)

  runtime_flags_json=$(json_array "${podman_args[@]}") || return 1
  cli_flags_json=$(json_array run --standalone --format json --auto --model "$PROVIDER/$MODEL" "$PROMPT") || return 1
  write_opencode_identity "$opencode_real" "$opencode_sha256" "$opencode_version" "$opencode_image" \
    "$rg_src" "$rg_sha256" "$rg_version" "$runtime_flags_json" "$cli_flags_json" \
    || { echo "could not resolve agent execution identity" >&2; return 2; }

  if [ -n "$arm_a_agents_backup" ]; then
    [ -f "$CAND/AGENTS.md" ] || { echo "Arm A candidate AGENTS.md is missing" >&2; return 2; }
    mv "$CAND/AGENTS.md" "$arm_a_agents_backup"
  fi

  # The credential payload reaches the container on the Podman stdin; -i
  # connects it. Podman runs in the background so a SIGINT or SIGTERM can stop
  # the run and still remove the credential staging.
  trap 'signal_agent_cleanup 15' TERM
  trap 'signal_agent_cleanup 2' INT
  trap 'release_port_locks; cleanup_credential_staging; opencode_host_cleanup' EXIT
  podman "${podman_args[@]}" < "$payload" > "$OUT/session.json" 2> "$OUT/session.err" &
  AGENT_PID=$!
  if wait "$AGENT_PID"; then
    agent_rc=0
  else
    agent_rc=$?
  fi
  AGENT_PID=""
  cleanup_credential_staging
  if [ -n "$arm_a_agents_backup" ]; then
    mv "$arm_a_agents_backup" "$CAND/AGENTS.md" || return 2
  fi

  extract_session_export
  leak_rc=0
  scan_credential_leak "$scan_values_json" "$scan_org_values_json" || leak_rc=$?
  if [ "$leak_rc" -eq 1 ]; then
    # The scan redacted every hit. The run still records its provenance, then
    # the score gate marks it invalid (NFR-1).
    if ark_is_route "$PROVIDER" "$MODEL"; then
      CREDENTIAL_LEAK_REASON="Ark credential reached run output"
    elif provider_is_generic "$PROVIDER"; then
      CREDENTIAL_LEAK_REASON="provider credential reached run output"
    else
      CREDENTIAL_LEAK_REASON="Console credential reached run output"
    fi
  elif [ "$leak_rc" -ne 0 ]; then
    CREDENTIAL_LEAK_REASON="credential leak scan failed"
  fi
  return "$agent_rc"
}


# 0. Host readiness. Advisory under the always-publish policy: load never blocks
# a run. 0 means quiet; 6 means busy — grade.sh records it as advisory metadata.
if "$H/preflight.sh" "$RUN_ID"; then
  PF=0
else
  PF=$?
fi
if [ "$PF" -ne 0 ] && [ "$PF" -ne 6 ]; then
  echo "[$RUN_ID] preflight exited $PF — proceeding under always-publish policy" >&2
fi

# FR-8: never replace a run directory whose provenance records a legacy Pi
# executor. The Pi history stays on disk for the audit.
if [ -f "$WORK/artifacts/provenance.json" ]; then
  LEGACY_EXECUTOR="$(node -e '
const fs = require("node:fs");
try {
  const provenance = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const executor = provenance && typeof provenance === "object" ? provenance.executor : null;
  if (!executor || typeof executor !== "object") { process.stdout.write(""); }
  else if (executor.kind === "pi" || executor.pi) { process.stdout.write("legacy Pi"); }
  else { process.stdout.write(""); }
} catch { process.stdout.write(""); }
' "$WORK/artifacts/provenance.json")"
  if [ -n "$LEGACY_EXECUTOR" ]; then
    echo "[$RUN_ID] refusing to replace a run directory with a $LEGACY_EXECUTOR executor record" >&2
    exit 2
  fi
fi

rm -rf "$WORK"; mkdir -p "$OUT"
if [ "$RUNTIME_PROBE" = "ports" ]; then
  runtime_port_probe
fi

# The bounded port probe must publish its allocation promptly. Normal runs
# still resolve the candidate contract before any fixture or agent work.
WRITABLE_PATHS=$("$H/node_modules/.bin/tsx" "$H/candidate-contract.ts" --writable-paths --track "$BENCH_TRACK") || { echo "candidate contract allowlist is unavailable" >&2; exit 2; }
mapfile -t WRITABLE_CANDIDATE_PATHS <<< "$WRITABLE_PATHS"
[ "${#WRITABLE_CANDIDATE_PATHS[@]}" -gt 0 ] || { echo "candidate contract allowlist is empty" >&2; exit 2; }
unset WRITABLE_PATHS

echo "[$RUN_ID] $PROVIDER/$MODEL arm=$ARM"

# 1. Candidate seed, byte-identical between arms.
#    build:  fresh fixture tree. The reference overlay is applied only for
#            diagnostic AGENT_SKIP runs.
#    bugfix: a deterministic variant of the clean tree with the active bug set
#            seeded. The manifest goes to artifacts — never into the candidate,
#            because it names the defects.
mkdir -p "$CAND"
FIXTURE_REVISION=$("$H/node_modules/.bin/tsx" "$H/revisions.ts") || { echo "fixture revision is unavailable" >&2; exit 2; }
if [ "$BENCH_TRACK" != "build" ]; then
  case "$BENCH_TRACK" in
    bugfix) generator="$H/bugfix/make-variant.ts";      set_arg="$BUG_SET";    sets_dir="$H/bugfix/sets";      set_copy="bug-set.json" ;;
    tests)  generator="$H/tests-track/make-variant.ts"; set_arg="$MUTANT_SET"; sets_dir="$H/tests-track/sets"; set_copy="mutant-set.json" ;;
    change) generator="$H/change/make-variant.ts";      set_arg="$CHANGE_SET"; sets_dir="$H/change/sets";      set_copy="change-set.json" ;;
    docs-and-ops) generator="$H/docs-and-ops/make-variant.ts"; set_arg="$DOCS_OPS_SET"; sets_dir="$H/docs-and-ops/sets"; set_copy="docs-ops-set.json" ;;
  esac
  "$H/node_modules/.bin/tsx" "$generator" --out "$WORK/variant" --set "$set_arg" \
    > "$OUT/variant-manifest.json" || { echo "[$RUN_ID] variant generation failed" >&2; exit 2; }
  if [[ "$set_arg" == *.json ]]; then SET_FILE="$set_arg"; else SET_FILE="$sets_dir/$set_arg.json"; fi
  [ -f "$SET_FILE" ] || { echo "[$RUN_ID] $BENCH_TRACK set not found: $SET_FILE" >&2; exit 2; }
  [ "$SET_FILE" -ef "$OUT/$set_copy" ] || cp "$SET_FILE" "$OUT/$set_copy"
  rm -rf "$CAND"; mkdir -p "$CAND"
  tar -C "$WORK/variant" -cf - . | tar -C "$CAND" -xf -
else
  tar -C "$ROOT/fixture" --exclude=node_modules --exclude=.next --exclude=.git \
      --exclude='*.tsbuildinfo' -cf - . | tar -C "$CAND" -xf -
fi
# Dependencies are mounted read-only for the agent and symlinked only after verification.


if [ "$BENCH_TRACK" = "tests" ]; then
  PROMPT='Read measure/tracks/lending_desk_tests/spec.md and measure/tracks/lending_desk_tests/plan.md, then implement the plan. This application is complete: write its test suite as *.test.ts files under tests/ and change no other file. Mark each plan task complete as you finish it. Build and start the app, and make sure "npm run typecheck", "npm run build", and "npm test" pass before you stop.'
elif [ "$BENCH_TRACK" = "change" ]; then
  PROMPT='Read measure/tracks/lending_desk_change/spec.md and measure/tracks/lending_desk_change/plan.md, then implement the change requests. Every existing behavior in the spec must keep working. Do not add, rename, change, or remove any exported symbol or type signature. Do not edit spec.md. Mark each plan task complete as you finish it. Run "npm run typecheck" and "npm run build" and make sure both pass before you stop.'
elif [ "$BENCH_TRACK" = "bugfix" ]; then
  PROMPT='Read measure/tracks/lending_desk_bugfix/spec.md. This application is defective: it violates some of the acceptance criteria. Find and repair the defects. Do not add, rename, change, or remove any exported symbol or type signature. Do not edit spec.md. Do not modify src/db/, src/lib/auth.ts, app/members/, or src/components/member-card.tsx. Add no files and no dependencies. Run "npm run typecheck" and "npm run build" and make sure both pass before you stop.'
elif [ "$BENCH_TRACK" = "docs-and-ops" ]; then
  PROMPT='Read measure/tracks/lending_desk_docs_ops/spec.md and measure/tracks/lending_desk_docs_ops/plan.md, then complete both tasks. Edit only docs/runbook.md and ops/verify.ts, plus the plan and metadata. Keep every application file unchanged. Run "npm run typecheck", "npm run build", and the verifier against both fixed manifests before you stop.'
else
  PROMPT='Read measure/tracks/lending_desk/spec.md and measure/tracks/lending_desk/plan.md, then implement the plan. Mark each plan task complete as you finish it. Run "npm run typecheck" and "npm run build" and make sure both pass before you stop.'
fi

if [ "$RUNTIME_PROBE" = "container" ]; then
  echo "[$RUN_ID] running isolated container runtime probe"
  if run_container_probe > "$OUT/session.json" 2> "$OUT/session.err"; then
    exit 0
  else
    PROBE_RC=$?
    exit "$PROBE_RC"
  fi
fi

if [ "$RUNTIME_PROBE" = "dependency-copy" ]; then
  echo "[$RUN_ID] running bounded dependency-copy probe"
  if hydrate_candidate_dependencies; then
    exit 0
  else
    echo "[$RUN_ID] dependency-copy probe could not create a private copy" >&2
    exit 2
  fi
fi
# 2. Agent.
echo "[$RUN_ID] invoking agent..."
START=$(date +%s)
if [ "${AGENT_SKIP:-0}" = "1" ]; then
  RUN_MODE="overlay"; AGENT_ISOLATED=false
  if [ "$BENCH_TRACK" != "build" ]; then
    # The candidate already IS the variant. An OVERLAY is applied only when an
    # operator supplies one (a calibration or a regrade).
    if [ -n "${OVERLAY:-}" ] && ! apply_overlay "$OVERLAY"; then
      write_invalid "overlay could not be applied"
      exit 3
    fi
  elif ! apply_overlay "${OVERLAY:-$ROOT/reference}"; then
    write_invalid "overlay could not be applied"
    exit 3
  fi
  if ! write_overlay_identity; then
    write_invalid "overlay execution identity could not be resolved"
    exit 3
  fi
  AGENT_EXIT=0
  echo "[$RUN_ID] AGENT_SKIP=1 - seed prepared (track=$BENCH_TRACK${OVERLAY:+, overlay applied})"
else
  RUN_MODE="agent"; AGENT_ISOLATED=true
  if [ "$ARM" = "b" ] && ! HARNESS_DIR="$H" node -e '
    const { checkSkillPins } = require(require("node:path").join(process.env.HARNESS_DIR, "hash-tree.cjs"));
    process.exit(checkSkillPins(
      process.env.BENCH_SKILL_ROOT || require("node:path").join(process.env.HARNESS_DIR, "skills-arm-b"),
      process.env.BENCH_SKILL_PINS || require("node:path").join(process.env.HARNESS_DIR, "skill-pins.json"),
    ) ? 0 : 1);
  '; then
    exit 2
  fi
  # OpenCode host isolation (spec D1): the agent branch owns one OpenCode job
  # folder, before the first Console credential read at the check-window below.
  opencode_host_begin run
  # FR-3 run-window check, fail closed, before the agent starts. The batch
  # checks once before its first run; a serial batch can outlive a token that
  # covered the first window. The Ark plan uses arkcli, not the Go usage API.
  if ark_is_route "$PROVIDER" "$MODEL"; then
    if ! ark_quota_check; then
      write_invalid "Ark plan quota does not cover the run window"
      exit 3
    fi
  elif provider_is_generic "$PROVIDER"; then
    provider_probe="$("$H/model-guide/provider-credential.sh" probe "$PROVIDER" 2>/dev/null || true)"
    if ! printf '%s' "$provider_probe" | AGENT_TIMEOUT="${AGENT_TIMEOUT:-3600}" node -e '
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { raw += chunk; });
process.stdin.on("end", () => {
  let doc;
  try { doc = JSON.parse(raw); } catch { process.exit(3); }
  if (!doc || doc.present !== true) process.exit(3);
  if (typeof doc.expires === "number") {
    const timeout = Number(process.env.AGENT_TIMEOUT);
    const windowMs = ((Number.isFinite(timeout) ? timeout : 3600) + 900) * 1000;
    if (doc.expires - Date.now() < windowMs) process.exit(3);
  }
  process.exit(0);
});
'; then
      write_invalid "provider credential does not cover the run window"
      exit 3
    fi
  else
  if ! cred_window_reason="$("$H/opencode-credential.sh" check-window 2>&1)"; then
    printf '%s\n' "$cred_window_reason" >&2
    write_invalid "Console credential does not cover the run window"
    exit 3
  fi
  fi
  # The API-key provider path is gone (FR-3): the container never receives
  # OPENCODE_API_KEY and the runner ignores BENCH_PROVIDER_ENV.
  unset OPENCODE_API_KEY BENCH_PROVIDER_ENV || true
  # Go run preflight (spec FR-5): the model must sit in the priced public
  # catalog and the served list before it starts. The CLI stores the run
  # snapshot in $OUT. The Ark and non-Go routes skip this step. The served-file
  # variable only moves the served-list path; it never skips the check.
  if [ "$PROVIDER" = "opencode-go" ]; then
    GO_SERVED_FILE="${BENCH_GO_SERVED_FILE:-$ROOT/reports/go-served-${WEEK:-$(date -u +%Gw%V)}.txt}"
    if ! "$H/node_modules/.bin/tsx" "$H/go-catalog.ts" preflight --model "$MODEL" --run-dir "$OUT" --served-file "$GO_SERVED_FILE"; then
      echo "[$RUN_ID] GO_RUN_PREFLIGHT_ERROR: the Go run preflight failed; the model did not start" >&2
      exit 2
    fi
  fi
  if run_agent_container; then
    AGENT_EXIT=0
  else
    AGENT_EXIT=$?
  fi
fi
END=$(date +%s)
echo "[$RUN_ID] agent exit=$AGENT_EXIT in $((END-START))s"

if ! settle_candidate_contract; then
  echo "[$RUN_ID] ABORT: candidate violates the filesystem contract" >&2
  write_invalid "candidate violates the filesystem contract"
  exit 3
fi
if ! write_provenance; then
  echo "[$RUN_ID] ABORT: candidate provenance could not be written" >&2
  write_invalid "candidate provenance could not be written"
  exit 3
fi
if [ -n "$CREDENTIAL_LEAK_REASON" ]; then
  # NFR-1: a credential hit makes the run invalid. The provenance above stays,
  # so the record of what happened is complete.
  echo "[$RUN_ID] ABORT: $CREDENTIAL_LEAK_REASON" >&2
  write_invalid "$CREDENTIAL_LEAK_REASON"
  exit 3
fi

# Diff the agent's own tree: after a graft the original sits in candidate-original.
DIFF_TREE="$CAND"
[ -d "$WORK/candidate-original" ] && DIFF_TREE="$WORK/candidate-original"
diff -ru "$(contract_root)" "$DIFF_TREE" -x node_modules -x .next -x '*.tsbuildinfo' \
  > "$OUT/candidate.diff" 2>/dev/null || true

# 2b. Did the agent actually run? `pi` exits 0 on a provider error (no API key,
# lapsed token, refused request, unknown model id), which used to produce a graded
# score for an untouched fixture.
#
# Two signals, both about work actually produced:
#   - empty diff        (a-gpt-5.6-luna, 2026-07-31: lapsed OAuth token)
#   - no output tokens  (a-ling-3.0-flash-r1, 2026-08-01: an unresolvable model id
#                        returns one empty turn. Its diff was 1 line, so `! -s` did
#                        not fire, the gate went green, and it scored 3.1 for $0.)
#
# Do NOT add a check on pi's "not found for provider ... using custom model id"
# warning. It is emitted for any id outside pi's local registry and says nothing
# about whether the call succeeds: on 2026-08-01 both inclusionai/ling-3.0-flash
# (0 tokens, dead) and inclusionai/ling-3.0-flash:free (219MB transcript, 23KB diff,
# a real submission) printed it verbatim. Grepping for it aborted the working run.
if [ "${AGENT_SKIP:-0}" != "1" ]; then
  INVALID=""
  [ -s "$OUT/candidate.diff" ] || INVALID="agent produced no changes"
  OUT_TOKENS=$("$H/node_modules/.bin/tsx" "$H/usage.ts" "$OUT" 2>/dev/null \
    | python3 -c "import json,sys; print(json.load(sys.stdin).get('output',0))" 2>/dev/null || echo 0)
  [ "${OUT_TOKENS:-0}" -gt 0 ] 2>/dev/null || INVALID="agent emitted no output tokens"

  if [ -n "$INVALID" ]; then
    echo "[$RUN_ID] ABORT: $INVALID" >&2
    { grep -o '"errorMessage":"[^"]*"' "$OUT/session.json" 2>/dev/null | sort -u | head -3 >&2; } || true
    tail -3 "$OUT/session.err" >&2 2>/dev/null || true
    write_invalid "$INVALID"
    exit 3
  fi
fi

if ! hydrate_candidate_dependencies; then
  echo "[$RUN_ID] ABORT: unable to create private candidate dependencies" >&2
  write_invalid "unable to create private candidate dependencies"
  exit 3
fi

# here is what let it drift out of sync with collect.ts.
# D24: the grading step runs through heavy-run p2 with the floor and the limit.
# The agent step above stays outside. A non-zero heavy-run exit is the grade
# exit, so the existing grade failure path applies.
if [ -n "${BENCH_HEAVY:-}" ]; then
  if HEAVY_MIN_AVAIL_MB=1500 HEAVY_PRIORITY=p2 HEAVY_RUN_TIMEOUT_S=1800 \
    AGENT_EXIT="$AGENT_EXIT" THINKING="$THINKING" API_PORT="$API_PORT" E2E_PORT="$E2E_PORT" \
    "$BENCH_HEAVY" "$H/grade.sh" "$RUN_ID" "$PROVIDER/$MODEL" "$ARM" "$((END-START))"; then
    GRADE_RC=0
  else
    GRADE_RC=$?
  fi
elif AGENT_EXIT="$AGENT_EXIT" THINKING="$THINKING" API_PORT="$API_PORT" E2E_PORT="$E2E_PORT" \
  "$H/grade.sh" "$RUN_ID" "$PROVIDER/$MODEL" "$ARM" "$((END-START))"; then
  GRADE_RC=0
else
  GRADE_RC=$?
fi

# 5b. Drain the private dependency copy (442MB) and the build output. A week of
# four tracks with repeats is about 200 runs, which would fill this disk; grade.sh
# restores the copy when a regrade needs it, and the doctor falls back to the
# fixture's node_modules. Artifacts and the candidate's own files stay.
rm -rf "$CAND/node_modules" "$CAND/.next"

# 6. Compress the transcript. pi repeats the whole message on every message_update,
# so these reach ~1GB each (a-deepseek-v4-flash: 939MB) and the matrix runs every
# model ten times. Done after scoring, since extractUsage reads it; usage.ts accepts
# the .gz form so a later standalone regrade still reports usage.
if [ -s "$OUT/session.json" ]; then
  gzip -f "$OUT/session.json" && echo "[$RUN_ID] transcript compressed -> session.json.gz"
fi
exit $GRADE_RC
