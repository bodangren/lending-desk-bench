#!/usr/bin/env bash
# One capped inference call on a route inside the benchmark's isolated home.
#
#   route-preflight.sh <provider/model[#effort]>
#
# Exit codes: 0 answer, 41 HTTP 401, 49 HTTP 429, 50 no answer or timeout,
# and another non-zero code for a harness or configuration failure.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
H="$ROOT/harness"

fail() {
  echo "route-preflight: $1" >&2
  exit "${2:-2}"
}

if [ "$#" -ne 1 ] || [ -z "${1:-}" ]; then
  fail "usage: route-preflight.sh <provider/model>"
fi
ROUTE="$1"

TIMEOUT_S="${BENCH_ROUTE_PREFLIGHT_TIMEOUT_S:-10}"
if ! [[ "$TIMEOUT_S" =~ ^[1-9][0-9]*$ ]] || [ "$TIMEOUT_S" -gt 600 ]; then
  fail "BENCH_ROUTE_PREFLIGHT_TIMEOUT_S must be an integer from 1 to 600"
fi

CONFIG_FILE="${BENCH_OPENCODE_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/opencode/opencode.json}"
ARK_CONFIG_FILE="${BENCH_ARK_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/opencode/opencode.json}"
HELPER="$H/route-probe.cjs"
[ -f "$HELPER" ] || fail "the route probe helper is missing"
[ -x "$HELPER" ] || fail "the route probe helper is not executable"

RESOLVE_JS='
const fs = require("node:fs");
const path = require("node:path");
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (message) => {
  console.error("route-preflight: " + message);
  process.exit(2);
};
const route = process.env.RESOLVE_ROUTE || "";
if (typeof route !== "string" || route.length === 0 || route.length > 400) fail("the route is invalid");
if (/[\s\u0000-\u001f\u007f]/.test(route) || route.includes("..")) fail("the route is invalid");
const hashAt = route.indexOf("#");
const baseRoute = hashAt === -1 ? route : route.slice(0, hashAt);
const variant = hashAt === -1 ? "" : route.slice(hashAt + 1);
if (hashAt !== -1 && !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(variant)) fail("the route variant is invalid");
const slash = baseRoute.indexOf("/");
if (slash <= 0 || slash === baseRoute.length - 1) fail("the route must be provider/model");
if (baseRoute.indexOf("/", slash + 1) !== -1) fail("the route must be provider/model");
const provider = baseRoute.slice(0, slash);
let model = baseRoute.slice(slash + 1);
if (!/^[A-Za-z0-9][A-Za-z0-9._:+/-]*$/.test(provider)) fail("the route provider is invalid");
if (model.endsWith("[1m]")) model = model.slice(0, -4);
if (!/^[A-Za-z0-9][A-Za-z0-9._:+/-]*$/.test(model)) fail("the route model is invalid");
const normalizedModel = model.toLowerCase().replaceAll("_", "-");
if (normalizedModel === "minimax-m3" || normalizedModel === "minimaxm3") {
  fail("the route is banned: MiniMax M3");
}
const claudeRoute = provider === "claude-agent" || provider === "claude" || /claude/i.test(model);
const nowRaw = process.env.RESOLVE_CLAUDE_NOW || "";
const now = nowRaw ? Date.parse(nowRaw) : Date.now();
const claudeReset = Date.parse("2027-01-05T15:00:00+07:00");
if (claudeRoute && !(Number.isFinite(now) && now >= claudeReset)) {
  fail("the route is banned: Claude before reset");
}
const SUPPORTED = new Set([
  "opencode-go",
  "opencode",
  "minimax-cn-coding-plan",
  "openkodo",
  "kimi-code-plan-cn",
  "openai",
  "volcengine-agent-plan",
]);
if (!SUPPORTED.has(provider)) fail("the provider is unsupported");
if (provider === "volcengine-agent-plan" && model !== "glm-5.3-flash") {
  fail("the route is not allowed on the Ark plan");
}

const TRUSTED_HOSTS = {
  "opencode-go": ["opencode.ai"],
  "opencode": ["opencode.ai"],
  "openkodo": ["api.openkodo.ai", "api.openkodo.dev"],
  "minimax-cn-coding-plan": ["api.minimaxi.com", "api.minimax.chat", "api.minimax.io"],
  "kimi-code-plan-cn": ["api.kimi.com", "api.moonshot.cn", "api.moonshot.ai"],
  "openai": ["api.openai.com"],
  "volcengine-agent-plan": [
    "ark.cn-beijing.volces.com",
    "ark.cn-shanghai.volces.com",
    "ark.cn-guangzhou.volces.com",
  ],
};

const loadConfig = (configPath) => {
  if (!fs.existsSync(configPath)) return { state: "missing", doc: null };
  let raw;
  try {
    raw = fs.readFileSync(configPath, "utf8");
  } catch {
    return { state: "malformed", doc: null };
  }
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    return { state: "malformed", doc: null };
  }
  if (!plain(doc)) return { state: "malformed", doc: null };
  return { state: "ok", doc };
};

const extractEntry = (doc, providerId) => {
  if (!plain(doc)) return { state: "malformed" };
  for (const field of ["providers", "provider"]) {
    if (Object.hasOwn(doc, field) && !plain(doc[field])) return { state: "malformed" };
  }
  const tables = [doc.providers, doc.provider].filter(plain);
  for (const table of tables) {
    if (!Object.hasOwn(table, providerId)) continue;
    const entry = table[providerId];
    if (!plain(entry)) return { state: "malformed" };
    return { state: "ok", entry };
  }
  return { state: "missing" };
};

const protocolOf = (entry) => {
  const names = [];
  for (const field of ["package", "npm"]) {
    if (!Object.hasOwn(entry, field)) continue;
    if (typeof entry[field] !== "string" || entry[field].trim() === "") {
      fail("the provider config is malformed");
    }
    names.push(entry[field].trim());
  }
  for (const name of names) {
    if (
      name === "@opencode/ai/providers/openai-compatible" ||
      name === "@opencode/ai/providers/openai/completions" ||
      name === "openai-compatible"
    ) return "openai-completions";
    if (name === "@opencode/ai/providers/openai/responses" || name === "openai-responses") {
      return "openai-responses";
    }
    if (name === "@opencode/ai/providers/anthropic" || name === "anthropic-messages") {
      return "anthropic-messages";
    }
    if (name === "@opencode/ai/providers/google" || name === "google-generate-content") {
      return "google-generate-content";
    }
  }
  return null;
};

const hasUnresolvedReference = (text) => /\{(?:env|file):/.test(text);

const settingsOf = (entry) => {
  if (Object.hasOwn(entry, "settings")) {
    if (!plain(entry.settings)) fail("the provider config is malformed");
    return entry.settings;
  }
  if (Object.hasOwn(entry, "options")) {
    if (!plain(entry.options)) fail("the provider config is malformed");
    return entry.options;
  }
  return {};
};

const endpointOf = (entry) => {
  const settings = settingsOf(entry);
  let raw = "";
  for (const field of ["baseURL", "baseUrl", "api"]) {
    if (!Object.hasOwn(settings, field)) continue;
    if (typeof settings[field] !== "string" || settings[field].trim() === "") {
      fail("the provider destination is invalid");
    }
    if (raw === "") raw = settings[field].trim();
  }
  if (Object.hasOwn(entry, "api")) {
    if (typeof entry.api !== "string" || entry.api.trim() === "") {
      fail("the provider destination is invalid");
    }
    if (raw === "") raw = entry.api.trim();
  }
  if (raw === "") fail("the provider destination is unproven");
  return raw;
};

const validateDestination = (raw, hosts) => {
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail("the provider destination is invalid");
  }
  if (url.protocol !== "https:") fail("the provider destination must use HTTPS");
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    fail("the provider destination is invalid");
  }
  if (url.port !== "" && url.port !== "443") fail("the provider destination is invalid");
  if (!hosts.includes(url.hostname)) fail("the provider destination is not trusted");
  if (!url.pathname.startsWith("/") || url.pathname.startsWith("//")) {
    fail("the provider destination is invalid");
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
};

let protocol = "";
let baseUrl = "";
let credentialKind = "";
let trustedHosts = TRUSTED_HOSTS[provider] || [];

if (provider === "opencode-go") {
  const pricingPath = path.join(process.env.RESOLVE_HARNESS_DIR || "", "go-pricing.json");
  let pricing;
  try {
    pricing = JSON.parse(fs.readFileSync(pricingPath, "utf8"));
  } catch {
    fail("the Go pricing table is unavailable");
  }
  if (!plain(pricing) || !plain(pricing.models) || !plain(pricing.apis)) {
    fail("the Go pricing table is malformed");
  }
  let modelId = null;
  if (Object.hasOwn(pricing.models, model)) {
    modelId = model;
  } else if (
    plain(pricing.aliases) &&
    Object.hasOwn(pricing.aliases, model) &&
    typeof pricing.aliases[model] === "string" &&
    Object.hasOwn(pricing.models, pricing.aliases[model])
  ) {
    modelId = pricing.aliases[model];
  }
  if (modelId === null) fail("the Go model protocol is unproven");
  const spec = pricing.models[modelId];
  if (!plain(spec) || typeof spec.api !== "string") fail("the Go model protocol is unproven");
  protocol = spec.api;
  if (![
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
    "google-generate-content",
  ].includes(protocol)) {
    fail("the Go model protocol or token cap is unsupported");
  }
  const apiSpec = pricing.apis[protocol];
  if (!plain(apiSpec) || typeof apiSpec.baseUrl !== "string") {
    fail("the Go endpoint is unproven");
  }
  baseUrl = validateDestination(apiSpec.baseUrl, trustedHosts);
  credentialKind = "console";
  model = modelId;
} else if (provider === "opencode") {
  const config = loadConfig(process.env.RESOLVE_OPENCODE_CONFIG || "");
  if (config.state === "malformed") fail("the provider config is malformed");
  protocol = "openai-completions";
  baseUrl = validateDestination("https://opencode.ai/inference/openai/v1", trustedHosts);
  credentialKind = "console";
} else {
  const configPath = provider === "volcengine-agent-plan"
    ? process.env.RESOLVE_ARK_CONFIG || ""
    : process.env.RESOLVE_OPENCODE_CONFIG || "";
  const config = loadConfig(configPath);
  const builtInKimi = provider === "kimi-code-plan-cn";
  if (config.state === "malformed") fail("the provider config is malformed");
  if (config.state === "missing" && !builtInKimi) fail("the provider config is missing");
  const configDoc = config.state === "ok" ? config.doc : {};
  const selected = extractEntry(configDoc, provider);
  if (selected.state === "malformed") fail("the provider config is malformed");
  if (selected.state === "missing") {
    if (!builtInKimi) fail("the provider protocol is unproven");
    protocol = "openai-completions";
    baseUrl = validateDestination("https://api.kimi.com/coding/v1", trustedHosts);
    credentialKind = "provider";
  } else {
    const entry = selected.entry;
    const settings = settingsOf(entry);
    if (typeof settings.apiKey === "string" && hasUnresolvedReference(settings.apiKey)) {
      fail("the provider credential is unresolved");
    }
    const hasProtocolOverride = Object.hasOwn(entry, "package") || Object.hasOwn(entry, "npm");
    let hasEndpointOverride = Object.hasOwn(entry, "api");
    for (const field of ["baseURL", "baseUrl", "api"]) {
      if (Object.hasOwn(settings, field)) hasEndpointOverride = true;
    }
    if (builtInKimi && !hasProtocolOverride && !hasEndpointOverride) {
      protocol = "openai-completions";
      baseUrl = validateDestination("https://api.kimi.com/coding/v1", trustedHosts);
    } else {
      protocol = protocolOf(entry);
      if (!protocol) fail("the provider protocol is unproven");
      const rawEndpoint = endpointOf(entry);
      baseUrl = validateDestination(rawEndpoint, trustedHosts);
    }
    credentialKind = "provider";
  }
}

if (!protocol || !baseUrl || !credentialKind) fail("the route plan is incomplete");
process.stdout.write([
  provider,
  model,
  protocol,
  baseUrl,
  trustedHosts.join(","),
  credentialKind,
].join("\n") + "\n");
'

PLAN_RAW=""
if ! PLAN_RAW="$(
  RESOLVE_ROUTE="$ROUTE" \
  RESOLVE_HARNESS_DIR="$H" \
  RESOLVE_OPENCODE_CONFIG="$CONFIG_FILE" \
  RESOLVE_ARK_CONFIG="$ARK_CONFIG_FILE" \
  RESOLVE_CLAUDE_NOW="${BENCH_CLAUDE_CHECK_NOW:-}" \
  node -e "$RESOLVE_JS"
)"; then
  exit 2
fi
mapfile -t PLAN <<< "$PLAN_RAW"
if [ "${#PLAN[@]}" -ne 6 ]; then
  fail "the route resolver returned an invalid plan"
fi
PROVIDER="${PLAN[0]}"
MODEL="${PLAN[1]}"
PROTOCOL="${PLAN[2]}"
BASE_URL="${PLAN[3]}"
TRUSTED_HOSTS="${PLAN[4]}"
CREDENTIAL_KIND="${PLAN[5]}"
case "$PROTOCOL" in
  openai-completions|openai-responses|anthropic-messages|google-generate-content) ;;
  *) fail "the protocol or token cap is unsupported" ;;
esac
case "$CREDENTIAL_KIND" in
  console|provider) ;;
  *) fail "the credential kind is invalid" ;;
esac

# shellcheck source=opencode-host.sh
source "$H/opencode-host.sh"

CRED_STAGING=""
cleanup() {
  if [ -n "${CRED_STAGING:-}" ]; then
    rm -rf -- "$CRED_STAGING" 2>/dev/null || true
    rmdir "$(dirname "$CRED_STAGING")" 2>/dev/null || true
    CRED_STAGING=""
  fi
  if declare -F opencode_host_cleanup >/dev/null 2>&1; then
    opencode_host_cleanup >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

opencode_host_begin route-preflight >/dev/null || fail "the OpenCode job folder could not be made"

runtime_base="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
mkdir -p "$runtime_base/lending-desk-bench" || fail "the credential staging root could not be made"
chmod 700 "$runtime_base/lending-desk-bench" || fail "the credential staging root is unavailable"
CRED_STAGING="$(mktemp -d "$runtime_base/lending-desk-bench/route-preflight.XXXXXX")" || fail "the credential staging folder could not be made"
chmod 700 "$CRED_STAGING" || fail "the credential staging folder is unavailable"
PAYLOAD="$CRED_STAGING/payload"
( umask 077; : > "$PAYLOAD" ) || fail "the credential staging file could not be made"
chmod 600 "$PAYLOAD" || fail "the credential staging file is unavailable"

if [ "$CREDENTIAL_KIND" = "console" ]; then
  if ! "$H/opencode-credential.sh" export > "$PAYLOAD"; then
    fail "the Console credential export failed"
  fi
else
  if ! "$H/model-guide/provider-credential.sh" seed "$PROVIDER"; then
    fail "the provider credential seed failed"
  fi
  if ! "$H/model-guide/provider-credential.sh" export "$PROVIDER" > "$PAYLOAD"; then
    fail "the provider credential export failed"
  fi
fi
chmod 600 "$PAYLOAD" || fail "the credential staging file is unavailable"
if [ ! -s "$PAYLOAD" ]; then
  fail "the credential payload is empty"
fi

command -v podman >/dev/null 2>&1 || fail "podman is unavailable"
IMAGE="${BENCH_AGENT_IMAGE:-docker.io/library/node@sha256:6c74791e557ce11fc957704f6d4fe134a7bc8d6f5ca4403205b2966bd488f6b3}"
TIMEOUT_MS=$(( TIMEOUT_S * 1000 ))

podman_args=(run --rm -i --pull=never --read-only
  --tmpfs /tmp:rw,nosuid,nodev,noexec,size=512m
  --cap-drop=ALL
  --security-opt=no-new-privileges
  --userns=keep-id
  --user "$(id -u):$(id -g)"
  --network slirp4netns:allow_host_loopback=false
  --mount "type=bind,src=$HELPER,dst=/entry/route-probe.cjs,ro"
  --env HOME=/tmp/home
  --env XDG_CONFIG_HOME=/tmp/config
  --env XDG_DATA_HOME=/tmp/data
  --env XDG_STATE_HOME=/tmp/state
  --env XDG_CACHE_HOME=/tmp/cache
  --env TMPDIR=/tmp
  --env OPENCODE_DISABLE_PROJECT_CONFIG=1
  --env OPENCODE_DISABLE_CLAUDE_CODE=1
  --env OPENCODE_DISABLE_CLAUDE_CODE_SKILLS=1
  --env OPENCODE_DISABLE_AUTOUPDATE=1
  --env OPENCODE_DISABLE_MODELS_FETCH=1
  --env "ROUTE_PREFLIGHT_PROVIDER=$PROVIDER"
  --env "ROUTE_PREFLIGHT_MODEL=$MODEL"
  --env "ROUTE_PREFLIGHT_PROTOCOL=$PROTOCOL"
  --env "ROUTE_PREFLIGHT_BASE_URL=$BASE_URL"
  --env "ROUTE_PREFLIGHT_TRUSTED_HOSTS=$TRUSTED_HOSTS"
  --env "ROUTE_PREFLIGHT_TIMEOUT_MS=$TIMEOUT_MS"
  --workdir /tmp
  "$IMAGE"
  /entry/route-probe.cjs)

RC=0
set +e
timeout --kill-after=5 "$TIMEOUT_S" podman "${podman_args[@]}" < "$PAYLOAD" > /dev/null 2>&1
RC=$?
set -e
case "$RC" in
  0) exit 0 ;;
  41) echo "route-preflight: HTTP 401" >&2; exit 41 ;;
  49) echo "route-preflight: HTTP 429" >&2; exit 49 ;;
  50) echo "route-preflight: no answer" >&2; exit 50 ;;
  124|137) echo "route-preflight: no answer or timeout" >&2; exit 50 ;;
  *) fail "the probe failed" 2 ;;
esac
