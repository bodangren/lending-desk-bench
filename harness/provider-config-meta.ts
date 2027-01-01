import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type ProviderConfigMeta = {
  name?: string;
  package?: string;
  npm?: string;
  api?: string;
  settings?: { baseURL: string };
};

function safeText(value: unknown): string {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : "";
}

export function safeEndpoint(value: unknown): string {
  const text = safeText(value);
  if (text === "") return "";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return "";
  return url.toString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function extractProviderConfigMeta(doc: unknown, providerID: string): ProviderConfigMeta {
  if (!isRecord(doc)) return {};
  const providers = isRecord(doc.providers) ? doc.providers : {};
  const legacy = isRecord(doc.provider) ? doc.provider : {};
  const raw = isRecord(providers[providerID]) ? providers[providerID]
    : isRecord(legacy[providerID]) ? legacy[providerID] : null;
  if (raw === null) return {};
  const entry: ProviderConfigMeta = {};
  const name = safeText(raw.name);
  const pkg = safeText(raw.package);
  const npm = safeText(raw.npm);
  const api = safeEndpoint(raw.api);
  if (name !== "") entry.name = name;
  if (pkg !== "") entry.package = pkg;
  if (npm !== "") entry.npm = npm;
  if (api !== "") entry.api = api;
  const settings = isRecord(raw.settings) ? raw.settings
    : isRecord(raw.options) ? raw.options : null;
  if (settings !== null) {
    const baseURL = safeEndpoint(settings.baseURL) || safeEndpoint(settings.baseUrl) || safeEndpoint(settings.api);
    if (baseURL !== "") entry.settings = { baseURL };
  }
  return entry;
}

function main(): void {
  const providerID = process.env.PROVIDER_ID ?? "";
  const configPath = process.env.BENCH_OPENCODE_CONFIG ?? "";
  let doc: unknown = null;
  try {
    doc = JSON.parse(readFileSync(configPath, "utf8"));
  } catch {}
  process.stdout.write(JSON.stringify(extractProviderConfigMeta(doc, providerID)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
