import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { GoRunModel } from "./go-catalog";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PRICING_PATH = resolve(HERE, "go-pricing.json");
/** The Console credential helper (FR-3). It holds the live catalog access. */
const CREDENTIAL_HELPER_PATH = resolve(HERE, "opencode-credential.sh");
/** The live Go catalog of the Console inference endpoint. */
export const GO_CATALOG_URL = "https://opencode.ai/inference/go/v1/models";

const execFileAsync = promisify(execFile);

export type TokenUsage = {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
};

export type GoRates = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  inputTokensAbove?: number;
};

export type GoApi = "openai-completions" | "openai-responses" | "anthropic-messages";

export type GoModel = {
  name: string;
  api: GoApi;
  high_usage: boolean;
  batch: boolean;
  // The "Estimated requests" value of the Go plan page (spec D26). A model
  // that the page does not list holds no value.
  requests_per_month?: number;
  // The D26 pick list of the Go plan page.
  requests_unlimited?: boolean;
  page_order?: number;
  superseded_by?: string;
  monthly_usage_usd: number;
  rates: GoRates;
  tiers?: GoRates[];
  peak_rates?: GoRates;
  max_tokens?: number;
  context_window?: number;
};

export type GoRunPricing = {
  models: Record<string, GoRunModel>;
  deepseek_rate: string;
};

export type GoPricing = {
  schema: 1;
  source: string;
  retrieved: string;
  high_usage_min_requests_per_month: number;
  // The D26 pick list: the minimum of the "Estimated requests" column, the
  // page, and the read date.
  pick_min_requests_per_month?: number;
  requests_source?: string;
  requests_read?: string;
  deepseek_rate: string;
  provider: string;
  apis: Record<GoApi, { baseUrl: string }>;
  aliases: Record<string, string>;
  models: Record<string, GoModel>;
};

export type GoCost = {
  model_id: string | null;
  pricing_sha256: string | null;
  usd: number | null;
  monthly_usage_usd: number | null;
  monthly_pct: number | null;
  unmapped: boolean;
  rate: string | null;
};

export type RecostInput =
  | { source?: "snapshot" | "legacy"; pricing: GoPricing | GoRunPricing; sha256: string }
  | { source: "unmapped"; pricing: null; sha256: null };

export type TrendPoint = { week: string; total: number };
export type Trend = { ema: number; min: number; max: number; n: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function slugifyModelId(id: string): string {
  return id.replaceAll(".", "-");
}

export function pricingSha256(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function loadPricing(path: string = DEFAULT_PRICING_PATH): { pricing: GoPricing; sha256: string; raw: string } {
  const raw = readFileSync(path, "utf8");
  const parsed = JSON.parse(raw) as GoPricing;
  if (parsed.schema !== 1 || !isRecord(parsed.models)) {
    throw new Error("go-pricing.json is malformed");
  }
  return { pricing: parsed, sha256: pricingSha256(raw), raw };
}

export function resolveGoModelId(model: string | undefined, pricing: GoPricing): string | null {
  if (!model) return null;
  // Own keys only: an id such as toString or constructor is not a priced model.
  if (Object.hasOwn(pricing.models, model)) return model;
  if (Object.hasOwn(pricing.aliases, model)) return pricing.aliases[model];
  const slash = model.lastIndexOf("/");
  if (slash >= 0) {
    const tail = model.slice(slash + 1);
    if (Object.hasOwn(pricing.models, tail)) return tail;
    if (Object.hasOwn(pricing.aliases, tail)) return pricing.aliases[tail];
  }
  return null;
}

function selectRates(model: { rates: GoRates; tiers?: GoRates[] }, usage: TokenUsage): GoRates {
  const inputTokens = num(usage.input) + num(usage.cacheRead) + num(usage.cacheWrite);
  let rates = model.rates;
  if (model.tiers) {
    for (const tier of model.tiers) {
      if (tier.inputTokensAbove != null && inputTokens > tier.inputTokensAbove) rates = tier;
    }
  }
  return rates;
}

export function goUsd(usage: TokenUsage, rates: GoRates): number {
  const usd =
    (num(usage.input) / 1e6) * rates.input +
    (num(usage.output) / 1e6) * rates.output +
    (num(usage.cacheRead) / 1e6) * rates.cacheRead +
    (num(usage.cacheWrite) / 1e6) * rates.cacheWrite;
  return Math.round(usd * 1e6) / 1e6;
}

function resolveGoRunModelId(model: string | undefined, pricing: GoRunPricing): string | null {
  if (!model) return null;
  if (Object.hasOwn(pricing.models, model)) return model;
  const prefix = "opencode-go/";
  if (!model.startsWith(prefix)) return null;
  const id = model.slice(prefix.length);
  return Object.hasOwn(pricing.models, id) ? id : null;
}

export function recostUsage(
  usage: TokenUsage,
  model: string | undefined,
  loaded: RecostInput = loadPricing(),
): GoCost {
  if (loaded.source === "unmapped" || loaded.pricing === null) {
    return {
      model_id: null,
      pricing_sha256: null,
      usd: null,
      monthly_usage_usd: null,
      monthly_pct: null,
      unmapped: true,
      rate: null,
    };
  }
  const modelId = "aliases" in loaded.pricing
    ? resolveGoModelId(model, loaded.pricing)
    : resolveGoRunModelId(model, loaded.pricing);
  const empty: GoCost = {
    model_id: modelId,
    pricing_sha256: loaded.sha256,
    usd: null,
    monthly_usage_usd: null,
    monthly_pct: null,
    unmapped: true,
    rate: null,
  };
  if (!modelId) return empty;
  if (!Object.hasOwn(loaded.pricing.models, modelId)) return empty;
  const spec = loaded.pricing.models[modelId];
  const usd = goUsd(usage, selectRates(spec, usage));
  const monthly = spec.monthly_usage_usd;
  const monthlyPct = monthly !== null && monthly > 0 ? Math.round((100 * usd) / monthly * 1000) / 1000 : null;
  return {
    model_id: modelId,
    pricing_sha256: loaded.sha256,
    usd,
    monthly_usage_usd: monthly,
    monthly_pct: monthlyPct,
    unmapped: false,
    rate: loaded.pricing.deepseek_rate,
  };
}

export function batchModels(pricing: GoPricing = loadPricing().pricing): string[] {
  return Object.entries(pricing.models)
    .filter(([, spec]) => spec.high_usage && spec.batch)
    .sort((a, b) => (b[1].requests_per_month ?? 0) - (a[1].requests_per_month ?? 0))
    .map(([id]) => id);
}

export function batchLines(pricing: GoPricing = loadPricing().pricing): string[] {
  const provider = pricing.provider;
  return batchModels(pricing).map((id) => `${provider}|${id}|${slugifyModelId(id)}`);
}

export function ema(values: number[], halfLifeWeeks = 2): number | null {
  if (values.length === 0) return null;
  const alpha = 1 - 0.5 ** (1 / halfLifeWeeks);
  let acc = values[0];
  for (let i = 1; i < values.length; i++) acc = alpha * values[i] + (1 - alpha) * acc;
  return Math.round(acc * 10) / 10;
}

export function trend(points: TrendPoint[], halfLifeWeeks = 2): Trend | null {
  if (points.length === 0) return null;
  const ordered = points.slice().sort((a, b) => a.week.localeCompare(b.week));
  const values = ordered.map((p) => p.total);
  const last4 = values.slice(-4);
  return {
    ema: ema(values, halfLifeWeeks) ?? values[values.length - 1],
    min: Math.min(...last4),
    max: Math.max(...last4),
    n: values.length,
  };
}

export function patchScoreGo(scorePath: string, loaded = loadPricing()): GoCost {
  const score = JSON.parse(readFileSync(scorePath, "utf8")) as Record<string, unknown>;
  const usage = isRecord(score.usage) ? (score.usage as TokenUsage) : {};
  const model = typeof score.model === "string" ? score.model : undefined;
  const go = recostUsage(usage, model, loaded);
  score.go = go;
  writeFileSync(scorePath, JSON.stringify(score, null, 2) + "\n");
  return go;
}

/**
 * The Console access token of the host store. The helper prints the access-only
 * payload on stdout; the token value never reaches an argument list or a log.
 */
export async function consoleAccessToken(): Promise<string> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(CREDENTIAL_HELPER_PATH, ["export"], { maxBuffer: 1024 * 1024 }));
  } catch (error) {
    throw new Error(`the Console credential is unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(stdout);
  } catch {
    throw new Error("the Console credential export is not valid JSON");
  }
  if (!Array.isArray(payload)) throw new Error("the Console credential export is not a JSON array");
  const connection = payload.find((entry) => isRecord(entry) && entry.integrationID === "opencode" && entry.active === true);
  if (!connection) throw new Error("the Console credential export holds no active opencode connection");
  const value = isRecord(connection) ? connection.value : undefined;
  const access = isRecord(value) ? value.access : undefined;
  if (typeof access !== "string" || access.length === 0) {
    throw new Error("the Console credential export holds no access token");
  }
  return access;
}

/**
 * The live catalog model ids. The call retries a network throw or a status of
 * 429 or 500-599 with the waits of `delaysSeconds`; any other non-ok status
 * throws at once. Each failed call writes one `console.error` line, and the
 * token never reaches a log (spec D17).
 */
export async function fetchCatalogIds(
  token: string,
  fetchImpl: typeof fetch = fetch,
  delaysSeconds: number[] = [5, 15],
): Promise<string[]> {
  const response = await fetchWithCatalogRetry(
    (url) => fetchImpl(url, { headers: { authorization: `Bearer ${token}` } }),
    delaysSeconds,
  );
  const payload = (await response.json()) as { data?: Array<{ id?: string }> };
  return (payload.data ?? []).map((row) => row.id).filter((id): id is string => typeof id === "string");
}

function isRedirectError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (/redirect/i.test(error.message)) return true;
  const cause = (error as { cause?: unknown }).cause;
  return cause instanceof Error && /redirect/i.test(cause.message);
}

async function fetchWithCatalogRetry(
  request: (url: string) => Promise<Response>,
  delaysSeconds: number[],
): Promise<Response> {
  const wait = (seconds: number) => new Promise<void>((waitDone) => setTimeout(waitDone, seconds * 1000));
  const calls = delaysSeconds.length + 1;
  for (let attempt = 1; attempt <= calls; attempt++) {
    let response: Response;
    try {
      response = await request(GO_CATALOG_URL);
    } catch (error) {
      if (isRedirectError(error)) throw new Error("Go catalog redirect refused");
      console.error(`go-cost: catalog attempt ${attempt}/${calls} failed: network error`);
      if (attempt === calls) throw new Error("Go catalog network error");
      await wait(delaysSeconds[attempt - 1] ?? 0);
      continue;
    }
    if (response.ok) return response;
    console.error(`go-cost: catalog attempt ${attempt}/${calls} failed: HTTP ${response.status}`);
    if (response.status !== 429 && !(response.status >= 500 && response.status <= 599)) {
      throw new Error(`Go catalog HTTP ${response.status}`);
    }
    if (attempt === calls) throw new Error(`Go catalog HTTP ${response.status}`);
    await wait(delaysSeconds[attempt - 1] ?? 0);
  }
  throw new Error("Go catalog network error");
}

/** Each public catalog attempt aborts after this many milliseconds (spec FR-5). */
export const PUBLIC_CATALOG_TIMEOUT_MS = 10_000;

/** The largest public catalog body that fetchPublicCatalog accepts, in bytes. */
export const PUBLIC_CATALOG_MAX_BODY_BYTES = 1024 * 1024;

function bodyTooLargeError(): Error {
  return new Error(`Go catalog body exceeds ${PUBLIC_CATALOG_MAX_BODY_BYTES} bytes`);
}

function assertIntendedHttpsUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Go catalog destination is not the intended HTTPS URL");
  }
  if (parsed.protocol !== "https:" || parsed.href !== GO_CATALOG_URL) {
    throw new Error("Go catalog destination is not the intended HTTPS URL");
  }
}

/**
 * The public fetch refuses every redirect and accepts only a response from the
 * intended HTTPS catalog URL. Trusted local test stubs leave `url` empty and
 * `redirected` unset.
 */
function assertPublicCatalogResponse(response: Response): void {
  if (response.redirected === true || response.type === "opaqueredirect") {
    throw new Error("Go catalog redirect refused");
  }
  if (response.status >= 300 && response.status <= 399) {
    throw new Error(`Go catalog HTTP ${response.status}`);
  }
  const responseUrl = typeof response.url === "string" ? response.url : "";
  if (responseUrl !== "") assertIntendedHttpsUrl(responseUrl);
}

function declaredContentLength(response: Response): number | null {
  const headers = response.headers;
  if (!headers || typeof headers.get !== "function") return null;
  const raw = headers.get("content-length");
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const length = Number(trimmed);
  return Number.isFinite(length) ? length : null;
}

async function readBoundedCatalogBody(response: Response): Promise<string> {
  const declared = declaredContentLength(response);
  if (declared !== null && declared > PUBLIC_CATALOG_MAX_BODY_BYTES) throw bodyTooLargeError();
  const body = response.body as ReadableStream<Uint8Array> | null | undefined;
  if (body === undefined || (body !== null && typeof (body as ReadableStream<Uint8Array>).getReader !== "function")) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > PUBLIC_CATALOG_MAX_BODY_BYTES) throw bodyTooLargeError();
    return text;
  }
  if (body === null) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) continue;
      total += value.byteLength;
      if (total > PUBLIC_CATALOG_MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw bodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function fetchPublicCatalog(
  fetchImpl: typeof fetch = fetch,
  delaysSeconds: number[] = [5, 15],
  timeoutMs: number = PUBLIC_CATALOG_TIMEOUT_MS,
): Promise<{ rawBody: string; fetchedAt: string }> {
  // The stub of a test can ignore the abort signal, so the timer also rejects the wait.
  const withTimeout = <T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`Go catalog attempt exceeded ${timeoutMs} ms`));
      }, timeoutMs);
    });
    return Promise.race([work(controller.signal), expired]).finally(() => clearTimeout(timer));
  };
  assertIntendedHttpsUrl(GO_CATALOG_URL);
  // One attempt covers the request. The body read gets the same limit.
  const response = await fetchWithCatalogRetry(
    (url) => withTimeout((signal) => fetchImpl(url, { signal, redirect: "error" })),
    delaysSeconds,
  );
  assertPublicCatalogResponse(response);
  const rawBody = await withTimeout(() => readBoundedCatalogBody(response));
  return { rawBody, fetchedAt: new Date().toISOString() };
}

export async function catalogDiff(pricing: GoPricing): Promise<{ live: string[]; missing: string[]; extra: string[] }> {
  const token = await consoleAccessToken();
  const live = await fetchCatalogIds(token);
  const known = Object.keys(pricing.models);
  const liveSet = new Set(live);
  const knownSet = new Set(known);
  return {
    live,
    missing: known.filter((id) => !liveSet.has(id)),
    extra: live.filter((id) => !knownSet.has(id)),
  };
}

async function main(argv: string[]): Promise<void> {
  const loaded = loadPricing();
  if (argv.includes("--hash")) {
    console.log(loaded.sha256);
    return;
  }
  if (argv.includes("--batch-lines")) {
    for (const line of batchLines(loaded.pricing)) console.log(line);
    return;
  }
  if (argv.includes("--ids")) {
    for (const id of batchModels(loaded.pricing)) console.log(id);
    return;
  }
  const recostIdx = argv.indexOf("--recost");
  if (recostIdx >= 0) {
    const model = argv[recostIdx + 1];
    const usage = JSON.parse(readFileSync(0, "utf8")) as TokenUsage;
    console.log(JSON.stringify(recostUsage(usage, model, loaded), null, 2));
    return;
  }
  const patchIdx = argv.indexOf("--patch-score");
  if (patchIdx >= 0) {
    const path = argv[patchIdx + 1];
    if (!path || !existsSync(path)) throw new Error("score.json path is required");
    console.log(JSON.stringify(patchScoreGo(path, loaded), null, 2));
    return;
  }
  if (argv.includes("--catalog")) {
    console.log(JSON.stringify(await catalogDiff(loaded.pricing), null, 2));
    return;
  }
  console.log(JSON.stringify({ sha256: loaded.sha256, batch: batchModels(loaded.pricing) }, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main(process.argv.slice(2));
}
