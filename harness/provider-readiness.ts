import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  ARK_PROVIDER, BUILTIN_PROVIDER_SET, isGenericProvider,
} from "./provider-capabilities.js";

const HARNESS = resolve(fileURLToPath(import.meta.url), "..");
const DEFAULT_CONFIG = process.env.XDG_CONFIG_HOME
  ? join(process.env.XDG_CONFIG_HOME, "opencode", "opencode.json")
  : join(homedir(), ".config", "opencode", "opencode.json");
const DEFAULT_PROBE = join(HARNESS, "model-guide", "provider-credential.sh");
const PROBE_TIMEOUT_MS = 120_000;

type Args = Record<string, string | undefined>;

function fault(reason: string): never {
  console.error(`provider-readiness: ${reason}`);
  process.exit(2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseArgs(argv: string[]): Args {
  const args: Args = {};
  let pending: string | null = null;
  for (const arg of argv) {
    if (pending !== null) {
      args[pending] = arg;
      pending = null;
      continue;
    }
    if (arg === "--routes" || arg === "--opencode-config" || arg === "--probe-cmd" || arg === "--now") {
      pending = arg.slice(2).replaceAll("-", "_");
      continue;
    }
    fault(`unknown argument ${arg}`);
  }
  if (pending !== null) fault(`--${pending} requires a value`);
  return args;
}

function loadRoutes(value: string | undefined): string[] {
  if (value === undefined) fault("--routes is required");
  if (!existsSync(value)) fault("the routes file is missing");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(value, "utf8"));
  } catch {
    fault("the routes file is not JSON");
  }
  if (!isRecord(parsed)) fault("the routes file must be a JSON object");
  const raw = parsed.allowedRoutes;
  if (!Array.isArray(raw)) fault("the routes file has no allowedRoutes array");
  return raw.filter((entry): entry is string => typeof entry === "string" && entry.includes("/"));
}

type LoadedConfig = { state: "ok" | "missing" | "malformed"; doc: unknown };

function loadConfig(path: string): LoadedConfig {
  if (!existsSync(path)) return { state: "missing", doc: null };
  try {
    const doc: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isRecord(doc)) return { state: "malformed", doc: null };
    return { state: "ok", doc };
  } catch {
    return { state: "malformed", doc: null };
  }
}

function usableText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "" && !/[\r\n\0]/.test(value);
}

function validEndpoint(value: unknown): boolean {
  if (!usableText(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  return url.username === "" && url.password === "" && url.search === "" && url.hash === "";
}

function validateProviderEntry(provider: string, entry: unknown): boolean {
  if (!isRecord(entry)) return false;
  for (const field of ["package", "npm"] as const) {
    if (Object.hasOwn(entry, field) && !usableText(entry[field])) return false;
  }
  if (Object.hasOwn(entry, "api") && !validEndpoint(entry.api)) return false;
  let settings: Record<string, unknown> = {};
  if (Object.hasOwn(entry, "settings")) {
    if (!isRecord(entry.settings)) return false;
    settings = entry.settings;
  } else if (Object.hasOwn(entry, "options")) {
    if (!isRecord(entry.options)) return false;
    settings = entry.options;
  }
  for (const field of ["baseURL", "baseUrl", "api"] as const) {
    if (Object.hasOwn(settings, field) && !validEndpoint(settings[field])) return false;
  }
  if (Object.hasOwn(settings, "apiKey") && !usableText(settings.apiKey)) return false;
  if (BUILTIN_PROVIDER_SET.has(provider)) return true;
  const pkg = usableText(entry.package) || usableText(entry.npm);
  const endpoint = validEndpoint(settings.baseURL) || validEndpoint(settings.baseUrl)
    || validEndpoint(settings.api) || validEndpoint(entry.api);
  return Boolean(pkg && endpoint);
}

function hasProviderConfig(provider: string, config: LoadedConfig): boolean {
  if (config.state === "malformed") return false;
  if (config.state === "missing") return BUILTIN_PROVIDER_SET.has(provider);
  if (!isRecord(config.doc)) return false;
  const doc = config.doc;
  if (Object.hasOwn(doc, "providers") && !isRecord(doc.providers)) return false;
  if (Object.hasOwn(doc, "provider") && !isRecord(doc.provider)) return false;
  const tables = [doc.providers, doc.provider].filter(isRecord);
  let found = false;
  let entry: unknown = null;
  for (const table of tables) {
    if (!Object.hasOwn(table, provider)) continue;
    found = true;
    entry = table[provider];
    break;
  }
  if (!found) return BUILTIN_PROVIDER_SET.has(provider);
  return validateProviderEntry(provider, entry);
}

function runProbe(
  provider: string, probeCmd: string | undefined, configPath: string,
): { present: boolean; reason: string; type?: string; expires?: number } {
  const args = probeCmd === undefined ? ["probe", provider] : [provider];
  const command = probeCmd ?? DEFAULT_PROBE;
  let result;
  try {
    result = spawnSync(command, args, {
      encoding: "utf8",
      env: { ...process.env, BENCH_OPENCODE_CONFIG: configPath },
      timeout: PROBE_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
    });
  } catch {
    return { present: false, reason: "credential-probe-failed" };
  }
  if (result.status !== 0) return { present: false, reason: "credential-probe-failed" };
  const text = (result.stdout ?? "").trim();
  if (text === "") return { present: false, reason: "credential-probe-failed" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.split(/\r?\n/).find((line) => line.trim().startsWith("{")) ?? "");
  } catch {
    return { present: false, reason: "credential-probe-failed" };
  }
  if (!isRecord(parsed) || typeof parsed.present !== "boolean") {
    return { present: false, reason: "credential-probe-failed" };
  }
  if (!parsed.present) {
    const rawReason = typeof parsed.reason === "string" ? parsed.reason : "";
    if (rawReason === "ambiguous") return { present: false, reason: "ambiguous-credential" };
    if (rawReason === "missing-entry") return { present: false, reason: "missing-credential" };
    if (rawReason === "probe-failed") return { present: false, reason: "credential-probe-failed" };
    return { present: false, reason: rawReason === "" ? "missing-credential" : rawReason };
  }
  const type = typeof parsed.type === "string" ? parsed.type : undefined;
  const expires = typeof parsed.expires === "number" && Number.isFinite(parsed.expires)
    ? parsed.expires : undefined;
  return { present: true, reason: "", type, expires };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const routes = loadRoutes(args.routes);
  const configPath = args.opencode_config ?? process.env.BENCH_OPENCODE_CONFIG ?? DEFAULT_CONFIG;
  const config = loadConfig(configPath);
  const nowMs = args.now === undefined ? Date.now() : Date.parse(args.now);
  if (!Number.isFinite(nowMs)) fault("--now is not a valid timestamp");
  const providers: string[] = [];
  for (const route of routes) {
    const base = route.split("#")[0];
    const provider = base.slice(0, base.indexOf("/"));
    if (provider !== "" && !providers.includes(provider)) providers.push(provider);
  }
  const out: Record<string, { state: string; reason: string; blockers: string[] }> = {};
  const probed = new Map<string, ReturnType<typeof runProbe>>();
  for (const provider of providers) {
    if (provider === "opencode-go" || provider === "opencode" || provider === ARK_PROVIDER) {
      out[provider] = { state: "ready", reason: "", blockers: [] };
      continue;
    }
    if (!isGenericProvider(provider)) {
      out[provider] = {
        state: "unavailable", reason: "unsupported-provider", blockers: ["unsupported-provider"],
      };
      continue;
    }
    const blockers: string[] = [];
    if (!hasProviderConfig(provider, config)) blockers.push("missing-provider-config");
    let probe = probed.get(provider);
    if (probe === undefined) {
      probe = runProbe(provider, args.probe_cmd, configPath);
      probed.set(provider, probe);
    }
    if (!probe.present) {
      blockers.push(probe.reason);
    } else if (probe.expires !== undefined && probe.expires <= nowMs) {
      blockers.push("credential-expired");
    }
    const unique = [...new Set(blockers)];
    out[provider] = unique.length === 0
      ? { state: "ready", reason: "", blockers: [] }
      : { state: "unavailable", reason: unique[0], blockers: unique };
  }
  console.log(JSON.stringify({
    schema: 1,
    checked_at: new Date(nowMs).toISOString(),
    providers: out,
  }));
}

try {
  main();
} catch (error) {
  fault(error instanceof Error ? error.message.split("\n")[0] : String(error));
}
