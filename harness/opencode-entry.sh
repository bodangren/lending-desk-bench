#!/usr/bin/env bash
# Container entry script for one OpenCode agent run (design 1.2, FR-1, FR-3).
# Runs inside the pinned Node image. Reads the access-only Console credential
# payload from stdin, imports it into the empty isolated store, runs the agent,
# then prints the session export between marker lines — the only channel from
# the container to the host. Never prints a token.
set -euo pipefail

AGENT_TIMEOUT="${AGENT_TIMEOUT:-3600}"
if ! [[ "$AGENT_TIMEOUT" =~ ^[1-9][0-9]*$ ]]; then
  echo "opencode-entry: AGENT_TIMEOUT must be a positive integer number of seconds" >&2
  exit 2
fi
KILL_AFTER=1
EXPORT_TIMEOUT=$(( AGENT_TIMEOUT < 120 ? AGENT_TIMEOUT : 120 ))
ACTIVE_PID=""
ACTIVE_PGID=""

process_group_id() {
  local stat rest _state _ppid pgrp
  if ! IFS= read -r stat < "/proc/$1/stat" 2>/dev/null; then
    return 1
  fi
  rest="${stat##*) }"
  read -r _state _ppid pgrp _ <<< "$rest"
  [[ "$pgrp" =~ ^[0-9]+$ ]] || return 1
  printf '%s\n' "$pgrp"
}

SELF_PGID="$(process_group_id "$$" 2>/dev/null || true)"

kill_group() {
  local pgid="$1"
  [ -n "$pgid" ] || return 0
  [ "$pgid" != "$SELF_PGID" ] || return 0
  [ "$pgid" -gt 1 ] 2>/dev/null || return 0
  kill -KILL -- "-$pgid" 2>/dev/null || true
}

cleanup_processes() {
  if [ -n "${ACTIVE_PGID:-}" ]; then
    kill_group "$ACTIVE_PGID"
  elif [ -n "${ACTIVE_PID:-}" ]; then
    kill -KILL "$ACTIVE_PID" 2>/dev/null || true
  fi
  ACTIVE_PID=""
  ACTIVE_PGID=""
}

run_bounded() {
  local seconds="$1"; shift
  local pid pgid rc=0
  set -m
  timeout --kill-after="$KILL_AFTER" "$seconds" "$@" &
  pid=$!
  set +m
  ACTIVE_PID="$pid"
  pgid="$(process_group_id "$pid" 2>/dev/null || true)"
  [ -n "$pgid" ] || pgid="$pid"
  ACTIVE_PGID="$pgid"
  wait "$pid" || rc=$?
  ACTIVE_PID=""
  kill_group "$ACTIVE_PGID"
  ACTIVE_PGID=""
  return "$rc"
}

mkdir -p /tmp /tmp/home /tmp/config /tmp/data /tmp/state /tmp/cache

# 1. Read the standard input (the access-only payload) into a temporary file.
CRED_FILE="$(mktemp /tmp/opencode-credential.XXXXXX)"
RUNTIME_CONFIG=""
chmod 600 "$CRED_FILE"
trap 'cleanup_processes; rm -f "$CRED_FILE" /tmp/opencode-session-export.json; if [ -n "$RUNTIME_CONFIG" ]; then rm -f "$RUNTIME_CONFIG"; fi' EXIT
trap 'cleanup_processes; exit 130' INT
trap 'cleanup_processes; exit 143' TERM
cat > "$CRED_FILE"
PAYLOAD_KIND="$(CREDENTIAL_FILE="$CRED_FILE" node -e '
const fs = require("node:fs");
try {
  const doc = JSON.parse(fs.readFileSync(process.env.CREDENTIAL_FILE, "utf8"));
  if (doc && typeof doc === "object" && !Array.isArray(doc) && doc.kind === "provider-config") process.stdout.write("config");
  else process.stdout.write("auth");
} catch {
  process.stdout.write("auth");
}
')"
# 2. Import the credential into the empty isolated store, or merge a V2
# provider settings.apiKey into a private runtime config on the tmpfs.
if [ "$PAYLOAD_KIND" = "config" ]; then
  RUNTIME_CONFIG="$(mktemp /tmp/opencode-config.XXXXXX)"
  chmod 600 "$RUNTIME_CONFIG"
  CREDENTIAL_FILE="$CRED_FILE" CONFIG_SOURCE=/config/opencode.json CONFIG_TARGET="$RUNTIME_CONFIG" node -e '
try {
  const fs = require("node:fs");
  const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const payload = JSON.parse(fs.readFileSync(process.env.CREDENTIAL_FILE, "utf8"));
  if (!plain(payload) || payload.kind !== "provider-config") process.exit(2);
  const provider = payload.provider;
  const settings = payload.settings;
  if (typeof provider !== "string" || provider === "") process.exit(2);
  if (!plain(settings)) process.exit(2);
  if (typeof settings.apiKey !== "string" || settings.apiKey === "" || /[\r\n\0]/.test(settings.apiKey)) process.exit(2);
  let raw;
  try { raw = fs.readFileSync(process.env.CONFIG_SOURCE, "utf8"); } catch { process.exit(2); }
  let config;
  try { config = JSON.parse(raw); } catch { process.exit(2); }
  if (!plain(config)) process.exit(2);
  if (typeof config.model !== "string") process.exit(2);
  const separator = config.model.indexOf("/");
  if (separator <= 0 || separator === config.model.length - 1) process.exit(2);
  if (config.model.slice(0, separator) !== provider) process.exit(2);
  if (!Array.isArray(config.permissions)) process.exit(2);
  if (Object.hasOwn(config, "providers") && !plain(config.providers)) process.exit(2);
  if (!plain(config.providers)) config.providers = {};
  const existing = Object.hasOwn(config.providers, provider) ? config.providers[provider] : {};
  if (!plain(existing)) process.exit(2);
  let prior = {};
  if (Object.hasOwn(existing, "settings")) {
    if (!plain(existing.settings)) process.exit(2);
    prior = existing.settings;
  }
  config.providers[provider] = { ...existing, settings: { ...prior, apiKey: settings.apiKey } };
  fs.writeFileSync(process.env.CONFIG_TARGET, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
} catch {
  process.exit(2);
}
' || { echo "opencode-entry: the provider config credential could not be applied" >&2; exit 2; }
  OPENCODE_CONFIG_PATH="$RUNTIME_CONFIG"
  rm -f "$CRED_FILE"
else
  opencode auth import < "$CRED_FILE"
  rm -f "$CRED_FILE"
  OPENCODE_CONFIG_PATH="/config/opencode.json"
fi
export OPENCODE_CONFIG="$OPENCODE_CONFIG_PATH"

# 3. Select the track prompt by probing the candidate tree, then run the agent.
# The prompt text mirrors harness/run.sh verbatim.
if [ -f /workspace/measure/tracks/lending_desk_tests/spec.md ]; then
  PROMPT='Read measure/tracks/lending_desk_tests/spec.md and measure/tracks/lending_desk_tests/plan.md, then implement the plan. This application is complete: write its test suite as *.test.ts files under tests/ and change no other file. Mark each plan task complete as you finish it. Build and start the app, and make sure "npm run typecheck", "npm run build", and "npm test" pass before you stop.'
elif [ -f /workspace/measure/tracks/lending_desk_change/spec.md ]; then
  PROMPT='Read measure/tracks/lending_desk_change/spec.md and measure/tracks/lending_desk_change/plan.md, then implement the change requests. Every existing behavior in the spec must keep working. Do not add, rename, change, or remove any exported symbol or type signature. Do not edit spec.md. Mark each plan task complete as you finish it. Run "npm run typecheck" and "npm run build" and make sure both pass before you stop.'
elif [ -f /workspace/measure/tracks/lending_desk_bugfix/spec.md ]; then
  PROMPT='Read measure/tracks/lending_desk_bugfix/spec.md. This application is defective: it violates some of the acceptance criteria. Find and repair the defects. Do not add, rename, change, or remove any exported symbol or type signature. Do not edit spec.md. Do not modify src/db/, src/lib/auth.ts, app/members/, or src/components/member-card.tsx. Add no files and no dependencies. Run "npm run typecheck" and "npm run build" and make sure both pass before you stop.'
else
  PROMPT='Read measure/tracks/lending_desk/spec.md and measure/tracks/lending_desk/plan.md, then implement the plan. Mark each plan task complete as you finish it. Run "npm run typecheck" and "npm run build" and make sure both pass before you stop.'
fi

MODEL_REF="$(CONFIG_PATH="$OPENCODE_CONFIG_PATH" node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.env.CONFIG_PATH, "utf8")).model)')"

# timeout wraps only the agent run; the export step below still runs after a
# timeout kill, because the session row exists from the start.
RUN_RC=0
RUN_STARTED=$(date +%s)
run_bounded "$AGENT_TIMEOUT" opencode run --standalone --format json --auto --model "$MODEL_REF" "$PROMPT" </dev/null || RUN_RC=$?
if [ "$RUN_RC" -eq 137 ] && [ $(( $(date +%s) - RUN_STARTED )) -ge "$AGENT_TIMEOUT" ]; then
  RUN_RC=124
fi

export_failed() {
  echo "opencode-entry: $1" >&2
  if [ "$RUN_RC" -ne 0 ]; then
    exit "$RUN_RC"
  fi
  exit 1
}

# 4. The event stream above is the run's artifacts/session.json on the host.
# 5. List the sessions; the export needs exactly one session row.
if ! SESSION_LIST="$(run_bounded "$EXPORT_TIMEOUT" opencode session list)"; then
  export_failed "session list failed or timed out"
fi
if ! SESSION_ID="$(SESSION_LIST="$SESSION_LIST" node -e '
const rows = [];
let raw = process.env.SESSION_LIST || "";
let parsed = null;
try { const value = JSON.parse(raw); if (Array.isArray(value)) parsed = value; } catch {}
if (parsed) {
  rows.push(...parsed);
} else {
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || /^[-+|\s]+$/.test(trimmed)) continue;
    if (/^id\b/i.test(trimmed)) continue; // table header
    const cells = trimmed.split("|").map((cell) => cell.trim()).filter(Boolean);
    rows.push({ id: cells.length > 1 ? cells[0] : trimmed.split(/\s+/)[0] });
  }
}
if (rows.length !== 1) {
  console.error("opencode-entry: expected exactly one OpenCode session in the isolated store, found " + rows.length);
  process.exit(1);
}
const id = rows[0] && (rows[0].id ?? rows[0].sessionID ?? "");
if (!id) { console.error("opencode-entry: the session row has no session ID"); process.exit(1); }
process.stdout.write(String(id));
')"; then
  export_failed "session ID resolution failed"
fi
# 6. Export the session. The export can be larger than one pipe write, so it
#    lands in the candidate mount. The runner moves it to the run artifacts and
#    removes it from the candidate before the candidate contract settles.
EXPORT_PATH="/workspace/.opencode-session-export.json"
rm -f "$EXPORT_PATH"
if ! run_bounded "$EXPORT_TIMEOUT" opencode session export "$SESSION_ID" > "$EXPORT_PATH"; then
  rm -f "$EXPORT_PATH"
  export_failed "session export failed or timed out"
fi
# 7. Print a size-safe marker block. The export itself travels through the
#    candidate mount, not through this pipe.
printf '%s\n' '--- opencode-session-export-begin ---'
printf 'bytes: %s\n' "$(wc -c < "$EXPORT_PATH" | tr -d ' ')"
printf '%s\n' '--- opencode-session-export-end ---'
exit "$RUN_RC"
