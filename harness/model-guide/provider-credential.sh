#!/usr/bin/env bash
# The credential helper of the review routes (spec D14; plan task 4.6).
#
#   provider-credential.sh seed <provider>
#   provider-credential.sh export <provider>
#   provider-credential.sh scan-values <provider>
#   provider-credential.sh probe <provider>
#
# When the shared V2 config holds `providers.<provider>.settings.apiKey` (or a
# legacy `provider`/`options` entry), that key is the selected credential. The
# store path stays the fallback. `export` prints a `provider-config` payload for
# the executor isolated home. The config source reads no other provider key.
#
# `seed` reads the shared store with one `opencode auth export` call, retried
# on a transient failure with the waits of `BENCH_CREDENTIAL_SEED_DELAYS`
# (default `5 15 30 60`), and imports the one active entry whose
# `integrationID` field is `<provider>` into the job store with
# `opencode auth import`. Two active entries of one `integrationID` refuse as
# ambiguous. The payload goes over the pipe of the import call; it never
# touches a disk. stdout is empty.
#
# `export` reads the job store and prints the access-only payload of
# `<provider>` on stdout, one JSON array, one line. The refresh value is
# `inert`. The runner feeds that payload to the isolated agent container.
#
# `scan-values` reads the job store, selects the entry of `<provider>` by
# `integrationID` and `active`, and prints its values, one per line: the
# access value, then the metadata orgID. It prints no `inert` line and no
# value of another provider. Two active entries refuse as ambiguous. The
# runner scans each raw output with these values before it stores the output.
#
# Every error is one line on stderr `provider-credential: <reason>` and exit
# 2. stdout holds no error text and no credential value, except the values of
# `scan-values`. The helper reads the job folder that the runner started with
# `opencode_host_begin`; it never starts one. The helper writes no credential
# value into any file (spec D14).
set -euo pipefail

MODE="${1:-}"
PROVIDER="${2:-}"
if [ "$MODE" != "seed" ] && [ "$MODE" != "export" ] && [ "$MODE" != "scan-values" ] && [ "$MODE" != "probe" ]; then
  echo "provider-credential: the mode must be seed, export, scan-values, or probe" >&2
  exit 2
fi
if [ -z "$PROVIDER" ]; then
  echo "provider-credential: no provider" >&2
  exit 2
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../opencode-host.sh
source "$ROOT/harness/opencode-host.sh"

refuse() {
  echo "provider-credential: $1" >&2
  exit 2
}

if [ -z "${BENCH_OPENCODE_HOME:-}" ] || [ ! -d "$BENCH_OPENCODE_HOME" ]; then
  refuse "no job folder: start one with opencode_host_begin"
fi
FOLDER="$BENCH_OPENCODE_HOME"
# The HOME guard of plan task 4.13r F5: the job root must be an absolute path,
# and the guard compares resolved paths. A symlink out of the job root and a
# relative job folder are refused before any call.
case "$FOLDER" in
  /*) ;;
  *) refuse "the job root must be an absolute path" ;;
esac
FOLDER_REAL="$(realpath "$FOLDER" 2>/dev/null || true)"
if [ -z "$FOLDER_REAL" ]; then
  refuse "the job root could not be resolved"
fi

# A call HOME resolves inside the resolved job root. The comparison is on a
# path boundary, so a sibling of the job root never matches.
check_job_home() {
  local path="$1" real=""
  case "$path" in
    /*) ;;
    *) refuse "the call HOME must be an absolute path" ;;
  esac
  real="$(realpath -m "$path" 2>/dev/null || true)"
  case "$real" in
    "$FOLDER_REAL"|"$FOLDER_REAL"/*) return 0 ;;
  esac
  refuse "the call HOME is outside the job root"
}
check_job_home "$FOLDER/home"
if [ -n "${BENCH_OPENCODE_BIN:-}" ]; then
  OPENCODE_BIN="$BENCH_OPENCODE_BIN"
else
  OPENCODE_BIN="$(command -v opencode || true)"
fi
if [ -z "$OPENCODE_BIN" ] || [ ! -x "$OPENCODE_BIN" ]; then
  refuse "the opencode binary is unavailable"
fi

# The two environment values are checked before any `opencode` call, so a bad
# value cannot reach `sleep` or `timeout` (test-strategy R8 and C5).
AGENT_TIMEOUT="${AGENT_TIMEOUT:-3600}"
if ! [[ "$AGENT_TIMEOUT" =~ ^[0-9]+$ ]]; then
  refuse "AGENT_TIMEOUT must be a non-negative integer number of seconds"
fi
SEED_DELAYS="${BENCH_CREDENTIAL_SEED_DELAYS:-5 15 30 60}"
if ! [[ "$SEED_DELAYS" =~ ^[0-9]+( [0-9]+)*$ ]]; then
  refuse "BENCH_CREDENTIAL_SEED_DELAYS must be a list of whole seconds"
fi
read -r -a SEED_WAITS <<< "$SEED_DELAYS"
SEED_ATTEMPTS=$(( ${#SEED_WAITS[@]} + 1 ))

CONFIG_FILE="${BENCH_OPENCODE_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/opencode/opencode.json}"

# Reads the one selected provider's V2 settings.apiKey from the shared config.
# Exit 0 on a match, 3 when the config has no key for the provider, 4 when the
# config is malformed. The mode decides what stdout carries: check nothing,
# probe presence metadata, export the container payload, scan the key line.
config_credential() {
  local mode="$1"
  CONFIG_FILE="$CONFIG_FILE" MG_PROVIDER="$PROVIDER" MG_CONFIG_MODE="$mode" node -e '
const fs = require("node:fs");
const fail = (code) => process.exit(code);
try {
  const path = process.env.CONFIG_FILE || "";
  const provider = process.env.MG_PROVIDER || "";
  const mode = process.env.MG_CONFIG_MODE || "";
  const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (!fs.existsSync(path)) fail(3);
  let raw;
  try { raw = fs.readFileSync(path, "utf8"); } catch { fail(4); }
  let doc;
  try { doc = JSON.parse(raw); } catch { fail(4); }
  if (!plain(doc)) fail(4);
  for (const field of ["providers", "provider"]) {
    if (Object.hasOwn(doc, field) && !plain(doc[field])) fail(4);
  }
  const tables = [doc.providers, doc.provider].filter(plain);
  let found = false;
  let entry = null;
  for (const table of tables) {
    if (!Object.hasOwn(table, provider)) continue;
    found = true;
    entry = table[provider];
    break;
  }
  if (!found) fail(3);
  if (!plain(entry)) fail(4);
  let settings = {};
  if (Object.hasOwn(entry, "settings")) {
    if (!plain(entry.settings)) fail(4);
    settings = entry.settings;
  } else if (Object.hasOwn(entry, "options")) {
    if (!plain(entry.options)) fail(4);
    settings = entry.options;
  }
  if (!Object.hasOwn(settings, "apiKey")) fail(3);
  const apiKey = settings.apiKey;
  if (typeof apiKey !== "string" || apiKey.trim() === "" || /[\r\n\0]/.test(apiKey)) fail(4);
  if (mode === "check") process.exit(0);
  if (mode === "probe") {
    process.stdout.write(JSON.stringify({ provider, present: true, type: "key" }) + "\n");
    process.exit(0);
  }
  if (mode === "export") {
    process.stdout.write(JSON.stringify({ schema: 1, kind: "provider-config", provider, settings: { apiKey } }) + "\n");
    process.exit(0);
  }
  if (mode === "scan") {
    process.stdout.write(apiKey + "\n");
    process.exit(0);
  }
  process.exit(4);
} catch {
  fail(4);
}
'
}

mkdir -p "$FOLDER/tmp"
ERR_FILE="$FOLDER/tmp/provider-credential-export.$$.err"
SEL_FILE="$FOLDER/tmp/provider-credential-select.$$.err"
IMPORT_ERR_FILE="$FOLDER/tmp/provider-credential-import.$$.err"
cleanup() {
  rm -f "$ERR_FILE" "$SEL_FILE" "$IMPORT_ERR_FILE"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
( umask 077; : > "$ERR_FILE"; : > "$SEL_FILE"; : > "$IMPORT_ERR_FILE" )

# The HOME guard of plan task 4.13o: every call but the one exempt seed
# export runs with the job HOME. A HOME outside the job root is refused
# before the call. The guard itself is defined above, before any call.

# One `opencode` call of the job store. The environment of the call points
# every path at the job folder, the same as `opencode_host_run`.
run_opencode() {
  check_job_home "$FOLDER/home"
  timeout "$AGENT_TIMEOUT" env -u OPENCODE_DB \
    HOME="$FOLDER/home" \
    XDG_CONFIG_HOME="$FOLDER/config" \
    XDG_DATA_HOME="$FOLDER/data" \
    XDG_STATE_HOME="$FOLDER/state" \
    XDG_CACHE_HOME="$FOLDER/cache" \
    XDG_RUNTIME_DIR="$FOLDER/runtime" \
    TMPDIR="$FOLDER/tmp" \
    OPENCODE_DISABLE_AUTOUPDATE=1 \
    BENCH_OPENCODE_JOB="$FOLDER" \
    "$OPENCODE_BIN" "$@"
}

# One selection pass over the export on stdin. The mode names the answer:
# `seed` writes the one-entry payload of the import, `scan` writes the values
# of the entry, one per line. A selection failure writes its reason to SEL_FILE
# and exits 3; the reason text is never printed.
SELECT_JS='
const fail = (message) => { process.stderr.write(message + "\n"); process.exit(3); };
const provider = process.env.MG_PROVIDER || "";
const mode = process.env.MG_MODE || "";
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { raw += chunk; });
process.stdin.on("end", () => {
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start === -1 || end <= start) fail("auth export did not print a JSON array");
  let data;
  try { data = JSON.parse(raw.slice(start, end + 1)); } catch { fail("auth export did not print valid JSON"); }
  if (!Array.isArray(data)) fail("auth export did not print a JSON array");
  const active = data.filter((entry) =>
    entry && typeof entry === "object" && entry.integrationID === provider && entry.active === true);
  if (active.length === 0) fail("the store holds no active entry of provider " + provider);
  if (active.length > 1) fail("the store holds two active entries of provider " + provider + ": ambiguous");
  const entry = active[0];
  const value = entry.value;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    fail("the entry of provider " + provider + " holds no value");
  }
  if (mode === "seed" || mode === "export") {
    // The payload holds the access value only; the refresh value is inert
    // (spec D14, the same rule as the Console credential helper).
    process.stdout.write(JSON.stringify([{ ...entry, value: { ...value, refresh: "inert" } }]) + "\n");
    return;
  }
  const usable = (text) => typeof text === "string" && text !== "" && text !== "inert";
  const lines = [];
  if (usable(value.access)) lines.push(value.access);
  // An API-key entry (the Ark Agent Plan) holds its secret in `key`. An OAuth
  // entry holds a placeholder there, so only the key type prints it.
  if (value.type === "key" && usable(value.key)) lines.push(value.key);
  const metadata = value.metadata;
  if (metadata && typeof metadata === "object" && usable(metadata.orgID)) lines.push(metadata.orgID);
  for (const line of lines) process.stdout.write(line + "\n");
});
'

# The seed export of plan task 4.13o: the one call of the helper with the real
# HOME of the operator. It is exempt from the HOME guard because its form is
# fixed: `auth export <provider> --standalone`, with timeout 60, and its cwd
# in an empty folder outside every git repository. The folder is removed
# after the call, so the export writes no file of the run.
run_seed_export() {
  local dir="" base="${TMPDIR:-/tmp}" rc=0
  # The seed cwd sits outside every git work tree (plan task 4.13r F4). When
  # the ambient TMPDIR sits inside a work tree, the export falls back to
  # /tmp. A /tmp that also sits inside a work tree refuses the seed.
  if git -C "$base" rev-parse --show-toplevel >/dev/null 2>&1; then
    base="/tmp"
  fi
  if git -C "$base" rev-parse --show-toplevel >/dev/null 2>&1; then
    return 2
  fi
  dir="$(mktemp -d "$base/mg-seed-export.XXXXXX" 2>/dev/null)" || return 2
  ( cd "$dir" && timeout 60 env -u OPENCODE_DB OPENCODE_DISABLE_AUTOUPDATE=1 \
      BENCH_OPENCODE_JOB="$FOLDER" "$OPENCODE_BIN" auth export "$PROVIDER" --standalone ) || rc=$?
  rm -rf "$dir" 2>/dev/null || true
  return "$rc"
}

# The seed: up to N = waits + 1 calls of `auth export`, with the waits of
# SEED_DELAYS between calls. It prints the one-entry payload on stdout.
read_seed_payload() {
  local attempt=1 rc sel_rc out payload
  while :; do
    rc=0
    out="$(run_seed_export 2>"$ERR_FILE")" || rc=$?
    sel_rc=0
    payload=""
    if [ "$rc" -eq 0 ]; then
      payload="$(printf '%s\n' "$out" | MG_PROVIDER="$PROVIDER" MG_MODE=seed node -e "$SELECT_JS" 2>"$SEL_FILE")" || sel_rc=$?
    fi
    if [ "$rc" -eq 0 ] && [ "$sel_rc" -eq 0 ] && [ -n "$payload" ]; then
      printf '%s\n' "$payload"
      return 0
    fi
    # A non-zero exit, an empty answer, and a selection pass that names no
    # JSON array are the transient classes. A selection failure that names a
    # fixed state of the store fails closed after this call.
    local retry=0
    if [ "$rc" -ne 0 ]; then
      retry=1
    elif [ "$sel_rc" -ne 0 ] && grep -q "did not print" "$SEL_FILE" 2>/dev/null; then
      retry=1
    elif [ "$sel_rc" -eq 0 ] && [ -z "$payload" ]; then
      retry=1
    fi
    if [ "$retry" -eq 1 ] && [ "$attempt" -lt "$SEED_ATTEMPTS" ]; then
      sleep "${SEED_WAITS[$((attempt - 1))]}"
      attempt=$(( attempt + 1 ))
      continue
    fi
    return 2
  done
}

if [ "$MODE" = "probe" ]; then
  # Metadata only: presence, type, and expiry of the one active entry. No
  # secret value reaches stdout, stderr, or a file. The shared export path and
  # its isolation are the seed path's own.
  config_rc=0
  config_out="$(config_credential probe)" || config_rc=$?
  if [ "$config_rc" -eq 0 ]; then
    printf '%s\n' "$config_out"
    exit 0
  fi
  if [ "$config_rc" -eq 4 ]; then
    MG_PROVIDER="$PROVIDER" node -e '
process.stdout.write(JSON.stringify({
  provider: process.env.MG_PROVIDER,
  present: false,
  reason: "probe-failed",
}) + "\n");
'
    exit 0
  fi
  probe_rc=0
  payload="$(read_seed_payload)" || probe_rc=$?
  if [ "$probe_rc" -ne 0 ]; then
    reason="probe-failed"
    if grep -qi "ambiguous" "$SEL_FILE" 2>/dev/null; then
      reason="ambiguous"
    elif grep -qi "holds no active entry of provider\|holds no value" "$SEL_FILE" 2>/dev/null; then
      reason="missing-entry"
    fi
    if [ "$config_rc" -eq 4 ] && [ "$reason" = "missing-entry" ]; then
      reason="probe-failed"
    fi
    MG_PROVIDER="$PROVIDER" MG_REASON="$reason" node -e '
process.stdout.write(JSON.stringify({
  provider: process.env.MG_PROVIDER,
  present: false,
  reason: process.env.MG_REASON,
}) + "\n");
'
    exit 0
  fi
  printf '%s\n' "$payload" | MG_PROVIDER="$PROVIDER" node -e '
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { raw += chunk; });
process.stdin.on("end", () => {
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start === -1 || end <= start) process.exit(2);
  let data;
  try { data = JSON.parse(raw.slice(start, end + 1)); } catch { process.exit(2); }
  if (!Array.isArray(data) || data.length !== 1) process.exit(2);
  const entry = data[0];
  const value = entry && typeof entry === "object" && !Array.isArray(entry) ? entry.value : null;
  if (!value || typeof value !== "object" || Array.isArray(value)) process.exit(2);
  const out = {
    provider: process.env.MG_PROVIDER,
    present: true,
    type: typeof value.type === "string" ? value.type : "unknown",
  };
  if (typeof value.expires === "number" && Number.isFinite(value.expires)) out.expires = value.expires;
  process.stdout.write(JSON.stringify(out) + "\n");
});
' || refuse "the credential probe failed"
  exit 0
fi

if [ "$MODE" = "seed" ]; then
  config_rc=0
  config_credential check >/dev/null || config_rc=$?
  if [ "$config_rc" -eq 0 ]; then
    exit 0
  fi
  if [ "$config_rc" -eq 4 ]; then
    refuse "the provider config is malformed"
  fi
  seed_rc=0
  payload="$(read_seed_payload)" || seed_rc=$?
  if [ "$seed_rc" -ne 0 ]; then
    if grep -qi "ambiguous" "$SEL_FILE" 2>/dev/null; then
      refuse "the store holds two active entries of provider $PROVIDER: ambiguous"
    fi
    if [ "$config_rc" -eq 4 ]; then
      refuse "the provider config is malformed"
    fi
    # A fixed store state names its reason: no active entry, or an entry
    # with no value (task 4.15, Review B SR1/SR2). The export made one call
    # and is not retried. Never print export text: the reason is fixed text
    # plus the provider name.
    if grep -qi "holds no active entry of provider\|holds no value" "$SEL_FILE" 2>/dev/null; then
      refuse "the store holds no active entry of provider $PROVIDER"
    fi
    refuse "the credential seed failed"
  fi
  if ! printf '%s\n' "$payload" | run_opencode auth import --standalone > /dev/null 2>"$IMPORT_ERR_FILE"; then
    refuse "the credential import failed"
  fi
  exit 0
fi

# The job-store read below serves both export and scan-values.
config_rc=0
if [ "$MODE" = "export" ]; then
  config_payload="$(config_credential export)" || config_rc=$?
  if [ "$config_rc" -eq 0 ]; then
    printf '%s\n' "$config_payload"
    exit 0
  fi
else
  config_values="$(config_credential scan)" || config_rc=$?
  if [ "$config_rc" -eq 0 ]; then
    printf '%s\n' "$config_values"
    exit 0
  fi
fi
if [ "$config_rc" -eq 4 ]; then
  refuse "the provider config is malformed"
fi
rc=0
out="$(run_opencode auth export --standalone 2>"$ERR_FILE")" || rc=$?
if [ "$rc" -ne 0 ]; then
  refuse "the job store read failed"
fi
if [ "$MODE" = "export" ]; then
  sel_rc=0
  payload="$(printf '%s\n' "$out" | MG_PROVIDER="$PROVIDER" MG_MODE=export node -e "$SELECT_JS" 2>"$SEL_FILE")" || sel_rc=$?
  if [ "$sel_rc" -ne 0 ]; then
    if grep -qi "ambiguous" "$SEL_FILE" 2>/dev/null; then
      refuse "the store holds two active entries of provider $PROVIDER: ambiguous"
    fi
    if [ "$config_rc" -eq 4 ]; then
      refuse "the provider config is malformed"
    fi
    refuse "the store holds no active entry of provider $PROVIDER"
  fi
  printf '%s\n' "$payload"
  exit 0
fi
# scan-values reads the job store and prints the values of one entry.
sel_rc=0
values="$(printf '%s\n' "$out" | MG_PROVIDER="$PROVIDER" MG_MODE=scan node -e "$SELECT_JS" 2>"$SEL_FILE")" || sel_rc=$?
if [ "$sel_rc" -ne 0 ]; then
  if grep -qi "ambiguous" "$SEL_FILE" 2>/dev/null; then
    refuse "the store holds two active entries of provider $PROVIDER: ambiguous"
  fi
  if [ "$config_rc" -eq 4 ]; then
    refuse "the provider config is malformed"
  fi
  refuse "the store holds no entry of provider $PROVIDER"
fi
if [ -n "$values" ]; then
  printf '%s\n' "$values"
fi
exit 0
