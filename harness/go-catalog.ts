import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GO_CATALOG_URL, pricingSha256 } from "./go-cost";
import type { GoRates, GoRunPricing } from "./go-cost";

export type GoRunModel = {
  rates: GoRates;
  tiers: GoRates[];
  monthly_usage_usd: number | null;
};

export type NormalizedGoCatalog = {
  models: Record<string, GoRunModel>;
  rejected: Array<{ id: string; reason: string }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireRate(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`invalid ${label} price`);
  }
  return value;
}

function logId(id: string): string {
  if (id === "<unknown>" || /^[A-Za-z0-9._-]+$/.test(id)) return id;
  return JSON.stringify(id);
}

function ttlMinutes(ttl: string): number {
  const match = /^(\d+)(m|h)$/.exec(ttl);
  if (!match) throw new Error(`invalid cache-write TTL ${JSON.stringify(ttl)}`);
  const amount = Number(match[1]);
  const minutes = amount * (match[2] === "h" ? 60 : 1);
  if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(minutes)) {
    throw new Error(`invalid cache-write TTL ${JSON.stringify(ttl)}`);
  }
  return minutes;
}

function cacheWriteTiers(value: unknown): Array<{ minutes: number; price: number }> {
  if (!isRecord(value)) throw new Error("invalid cache-write price");
  const tiers = Object.entries(value).map(([ttl, rawPrice]) => ({
    minutes: ttlMinutes(ttl),
    price: requireRate(rawPrice, "cache write"),
  }));
  if (tiers.length === 0) throw new Error("empty cache-write tiers");
  const seen = new Set<number>();
  for (const tier of tiers) {
    if (seen.has(tier.minutes)) throw new Error("duplicate cache-write TTL duration");
    seen.add(tier.minutes);
  }
  return tiers.sort((a, b) => a.minutes - b.minutes);
}

function cacheWritePrice(value: unknown): number {
  if (typeof value === "number") return requireRate(value, "cache write");
  return cacheWriteTiers(value)[0].price;
}

function ratesFor(
  input: unknown,
  output: unknown,
  label: string,
): { rates: GoRates; input: Record<string, unknown>; output: Record<string, unknown> } {
  if (!isRecord(input) || !isRecord(output)) throw new Error(`missing ${label} price`);
  const inputPrice = requireRate(input.price, `${label} input`);
  const outputPrice = requireRate(output.price, `${label} output`);
  if (input.cache !== undefined && !isRecord(input.cache)) throw new Error(`invalid ${label} cache`);
  const inputCache = isRecord(input.cache) ? input.cache : {};
  const cacheRead = inputCache.read === undefined ? 0 : requireRate(inputCache.read, `${label} cache read`);
  const cacheWrite = inputCache.write === undefined ? 0 : cacheWritePrice(inputCache.write);
  return {
    rates: { input: inputPrice, output: outputPrice, cacheRead, cacheWrite },
    input,
    output,
  };
}

function overrideRows(value: unknown, side: string): Array<Record<string, unknown>> {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((entry) => !isRecord(entry))) {
    throw new Error(`invalid ${side} overrides`);
  }
  return value as Array<Record<string, unknown>>;
}

function overrideThreshold(row: Record<string, unknown>): number {
  const when = row.when;
  if (
    !isRecord(when) ||
    Object.keys(when).length !== 1 ||
    !isRecord(when.context) ||
    Object.keys(when.context).length !== 1 ||
    typeof when.context.gt !== "number" ||
    !Number.isFinite(when.context.gt) ||
    when.context.gt < 0
  ) {
    throw new Error("unsupported override condition");
  }
  return when.context.gt;
}

function modelOverrides(input: Record<string, unknown>, output: Record<string, unknown>): GoRates[] {
  const inputRows = overrideRows(input.overrides, "input");
  const outputRows = overrideRows(output.overrides, "output");
  if (inputRows.length !== outputRows.length) throw new Error("unpaired input and output overrides");
  const inputByThreshold = new Map<number, Record<string, unknown>>();
  const outputByThreshold = new Map<number, Record<string, unknown>>();
  for (const row of inputRows) {
    const threshold = overrideThreshold(row);
    if (inputByThreshold.has(threshold)) throw new Error("duplicate input override threshold");
    inputByThreshold.set(threshold, row);
  }
  for (const row of outputRows) {
    const threshold = overrideThreshold(row);
    if (outputByThreshold.has(threshold)) throw new Error("duplicate output override threshold");
    outputByThreshold.set(threshold, row);
  }
  if ([...inputByThreshold.keys()].some((threshold) => !outputByThreshold.has(threshold))) {
    throw new Error("input and output override thresholds differ");
  }
  return [...inputByThreshold.keys()].sort((a, b) => a - b).map((threshold) => {
    const inputRow = inputByThreshold.get(threshold)!;
    const outputRow = outputByThreshold.get(threshold)!;
    const inputPrice = requireRate(inputRow.price, "override input");
    const outputPrice = requireRate(outputRow.price, "override output");
    if (inputRow.cache !== undefined && !isRecord(inputRow.cache)) throw new Error("invalid override cache");
    const cache = isRecord(inputRow.cache) ? inputRow.cache : {};
    const cacheRead = cache.read === undefined ? 0 : requireRate(cache.read, "override cache read");
    const cacheWrite = cache.write === undefined ? 0 : cacheWritePrice(cache.write);
    return { inputTokensAbove: threshold, input: inputPrice, output: outputPrice, cacheRead, cacheWrite };
  });
}

function monthlyUsage(row: Record<string, unknown>): number | null {
  if (!isRecord(row.go) || row.go.monthly_usage === null || row.go.monthly_usage === undefined) return null;
  if (!isRecord(row.go.monthly_usage)) throw new Error("invalid monthly Usage");
  if (row.go.monthly_usage.go === undefined || row.go.monthly_usage.go === null) return null;
  const value = row.go.monthly_usage.go;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error("invalid monthly Usage");
  }
  return value;
}

export function parsePublicCatalog(rawBody: string): NormalizedGoCatalog {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new Error("Go catalog is not valid JSON");
  }
  if (!isRecord(parsed) || parsed.object !== "list" || !Array.isArray(parsed.data)) {
    throw new Error("Go catalog envelope is malformed");
  }

  const ids = new Set<string>();
  for (const item of parsed.data) {
    if (isRecord(item) && typeof item.id === "string") {
      if (ids.has(item.id)) throw new Error(`Go catalog has repeated id ${item.id}`);
      ids.add(item.id);
    }
  }

  const models: Record<string, GoRunModel> = {};
  const rejected: NormalizedGoCatalog["rejected"] = [];
  for (const item of parsed.data) {
    const id = isRecord(item) && typeof item.id === "string" ? item.id : "<unknown>";
    if (isRecord(item) && (item.type === "decision" || item.type === "embedding")) continue;
    try {
      if (!isRecord(item) || item.type !== "chat" || typeof item.id !== "string" || !isRecord(item.cost) || !isRecord(item.cost.text)) {
        throw new Error("malformed model item");
      }
      if (id === "__proto__" || id === "constructor" || id === "prototype") {
        throw new Error("unsafe model id");
      }
      const text = item.cost.text;
      const input = text.input;
      const output = text.output;
      const base = ratesFor(input, output, "base");
      if (Object.hasOwn(item.cost, "multipliers")) {
        console.error(`go-catalog: ignoring cost.multipliers for model=${logId(id)}`);
      }
      const tiers = modelOverrides(base.input, base.output);
      models[id] = { rates: base.rates, tiers, monthly_usage_usd: monthlyUsage(item) };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      rejected.push({ id, reason });
      console.error(`go-catalog: rejecting model=${logId(id)} reason=${reason}`);
    }
  }
  return { models, rejected };
}

export class GoSnapshotError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "GoSnapshotError";
  }
}

const SNAPSHOT_FILE = /^go-catalog-(\d{4}-\d{2}-\d{2})\.json$/;
const SNAPSHOT_KEYS = ["fetched_at", "raw_body", "sha256", "url"];
const UTC_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z$/;

/** A UTC timestamp whose date and time fields all name a real calendar instant. */
function isUtcTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = UTC_TIMESTAMP.exec(value);
  if (!match) return false;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  );
}

function utcDate(timestamp: string): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

/** Every file that claims to be a run snapshot, with a well-formed name or not. */
function snapshotCandidates(runDir: string): string[] {
  return readdirSync(runDir)
    .filter((name) => name.startsWith("go-catalog-") && name.endsWith(".json"))
    .sort();
}

function inspectionError(path: string, error: unknown): GoSnapshotError {
  const reason = error instanceof Error ? error.message : String(error);
  return new GoSnapshotError(`cannot inspect ${path}: ${reason}`, { cause: error });
}

/** Throws unless the candidate is a regular file. A symlink or directory is never followed. */
function requireRegularFile(runDir: string, name: string): void {
  const path = join(runDir, name);
  let isFile: boolean;
  try {
    isFile = lstatSync(path).isFile();
  } catch (error) {
    throw inspectionError(path, error);
  }
  if (!isFile) throw new GoSnapshotError(`${name} is not a regular snapshot file`);
}

/**
 * Stores the raw public endpoint body in the run artifacts directory. A run
 * holds one snapshot file; an earlier snapshot file is replaced.
 */
export function writeRunSnapshot(runDir: string, rawBody: string, fetchedAt: string): void {
  if (!isUtcTimestamp(fetchedAt)) throw new GoSnapshotError("fetched_at is not a UTC timestamp");
  const envelope = { url: GO_CATALOG_URL, fetched_at: fetchedAt, sha256: pricingSha256(rawBody), raw_body: rawBody };
  mkdirSync(runDir, { recursive: true });
  let candidates: string[];
  try {
    candidates = snapshotCandidates(runDir);
  } catch (error) {
    throw inspectionError(runDir, error);
  }
  for (const name of candidates) requireRegularFile(runDir, name);
  const target = join(runDir, `go-catalog-${utcDate(fetchedAt)}.json`);
  const temporary = join(runDir, `.go-catalog.tmp-${process.pid}`);
  try {
    writeFileSync(temporary, `${JSON.stringify(envelope, null, 2)}\n`);
    for (const name of candidates) rmSync(join(runDir, name));
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/**
 * Loads the single valid snapshot of a run. Returns null when the run has no
 * snapshot file. Throws GoSnapshotError for an invalid or repeated snapshot.
 */
export async function loadRunSnapshot(
  runDir: string,
): Promise<{ source: "snapshot"; pricing: GoRunPricing; sha256: string } | null> {
  let names: string[];
  try {
    names = snapshotCandidates(runDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw inspectionError(runDir, error);
  }
  if (names.length === 0) return null;
  if (names.length > 1) throw new GoSnapshotError(`the run holds ${names.length} snapshot files`);
  const name = names[0];
  const nameDate = SNAPSHOT_FILE.exec(name)?.[1];
  if (nameDate === undefined) throw new GoSnapshotError(`${name} is not a snapshot file name`);
  requireRegularFile(runDir, name);
  let envelope: unknown;
  try {
    envelope = JSON.parse(readFileSync(join(runDir, name), "utf8"));
  } catch (error) {
    throw new GoSnapshotError(`${name} is not readable JSON: ${(error as Error).message}`);
  }
  if (!isRecord(envelope) || Object.keys(envelope).sort().join(",") !== SNAPSHOT_KEYS.join(",")) {
    throw new GoSnapshotError(`${name} does not hold the keys url, fetched_at, sha256, and raw_body`);
  }
  if (envelope.url !== GO_CATALOG_URL) throw new GoSnapshotError(`${name} does not come from the public catalog url`);
  if (!isUtcTimestamp(envelope.fetched_at)) throw new GoSnapshotError(`${name} has a fetched_at that is not a UTC timestamp`);
  if (utcDate(envelope.fetched_at) !== nameDate) {
    throw new GoSnapshotError(`${name} does not hold the UTC date of its fetched_at`);
  }
  if (typeof envelope.raw_body !== "string") throw new GoSnapshotError(`${name} has an invalid raw_body`);
  const sha256 = pricingSha256(envelope.raw_body);
  if (envelope.sha256 !== sha256) throw new GoSnapshotError(`${name} has a sha256 that does not match raw_body`);
  let catalog: NormalizedGoCatalog;
  try {
    catalog = parsePublicCatalog(envelope.raw_body);
  } catch (error) {
    throw new GoSnapshotError(`${name} holds an invalid catalog: ${(error as Error).message}`);
  }
  return { source: "snapshot", pricing: { models: catalog.models, deepseek_rate: "off-peak" }, sha256 };
}
