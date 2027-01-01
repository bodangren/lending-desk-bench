import { randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { Stats } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { TextDecoder } from "node:util";
import { fileURLToPath } from "node:url";
import { fetchPublicCatalog, GO_CATALOG_URL, loadPricing, pricingSha256, recostUsage } from "./go-cost";
import type { GoCost, GoRates, GoRunPricing, TokenUsage } from "./go-cost";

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

/** Positive prices sit between these bounds in USD per million tokens. Zero is a free price. */
const MIN_POSITIVE_PRICE = 1e-300;
const MAX_PRICE = 1e6;

function requireRate(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`invalid ${label} price`);
  }
  if (value !== 0 && (value < MIN_POSITIVE_PRICE || value > MAX_PRICE)) {
    throw new Error(`${label} price is outside the supported range`);
  }
  return value;
}

const JSON_TOKEN = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/**
 * A nonzero JSON number lexeme that underflows to zero would read as a free
 * price. The copy that the parser reads carries the string "underflow" in its
 * place, so the price check rejects the row. The raw body stays unchanged. The
 * scan is a flat loop, so deep nesting cannot overflow the stack.
 */
function neutralizeUnderflow(rawBody: string): string {
  return rawBody.replace(JSON_TOKEN, (token) => {
    if (token.startsWith('"')) return token;
    if (Number(token) === 0 && /[1-9]/.test(token.split(/[eE]/)[0])) return '"underflow"';
    return token;
  });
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

export function parsePublicCatalog(
  rawBody: string,
  log: (line: string) => void = (line) => console.error(line),
): NormalizedGoCatalog {
  let parsed: unknown;
  try {
    parsed = JSON.parse(neutralizeUnderflow(rawBody));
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
        log(`go-catalog: ignoring cost.multipliers for model=${logId(id)}`);
      }
      const tiers = modelOverrides(base.input, base.output);
      models[id] = { rates: base.rates, tiers, monthly_usage_usd: monthlyUsage(item) };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      rejected.push({ id, reason });
      log(`go-catalog: rejecting model=${logId(id)} reason=${reason}`);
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

/** True when the string holds an unpaired UTF-16 surrogate, which UTF-8 cannot encode. */
function hasLoneSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (Number.isNaN(next) || next < 0xdc00 || next > 0xdfff) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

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

type CatalogEnvelope = {
  fetched_at: string;
  raw_body: string;
  sha256: string;
};

/** Validates the envelope that the snapshot loader and cached report reader share. */
function validateCatalogEnvelope(
  envelope: unknown,
  label: string,
  fail: (message: string) => Error,
): CatalogEnvelope {
  if (!isRecord(envelope) || Object.keys(envelope).sort().join(",") !== SNAPSHOT_KEYS.join(",")) {
    throw fail(`${label} does not hold the keys url, fetched_at, sha256, and raw_body`);
  }
  if (envelope.url !== GO_CATALOG_URL) throw fail(`${label} does not come from the public catalog url`);
  const fetchedAt = envelope.fetched_at;
  if (!isUtcTimestamp(fetchedAt)) throw fail(`${label} has a fetched_at that is not a UTC timestamp`);
  const rawBody = envelope.raw_body;
  if (typeof rawBody !== "string") throw fail(`${label} has an invalid raw_body`);
  if (hasLoneSurrogate(rawBody)) throw fail(`${label} has a raw_body that cannot be encoded as UTF-8`);
  const sha256 = pricingSha256(rawBody);
  if (envelope.sha256 !== sha256) throw fail(`${label} has a sha256 that does not match raw_body`);
  return { fetched_at: fetchedAt, raw_body: rawBody, sha256 };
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

/** The flag that keeps an open from following a symlink. Not every platform has it. */
const NO_FOLLOW = typeof constants.O_NOFOLLOW === "number" ? constants.O_NOFOLLOW : 0;

/** The flag that keeps a directory open from following a symlink. */
const DIRECTORY = typeof constants.O_DIRECTORY === "number" ? constants.O_DIRECTORY : 0;

/** A caller path may not hold a `..` component. */
function hasParentComponent(path: string): boolean {
  return path.split(/[\\/]+/).some((part) => part === "..");
}

/**
 * Refuses a path with a symbolic link in an existing component. The walk
 * stops at the first missing component. The check never follows a link.
 */
function requireNoSymbolicLinkComponent(path: string): void {
  const parts = resolve(path).split(sep).filter((part) => part !== "");
  let current: string = sep;
  for (const part of parts) {
    const next = join(current, part);
    try {
      readlinkSync(next);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EINVAL") {
        current = next;
        continue;
      }
      if (code === "ENOENT") return;
      throw new GoSnapshotError(`cannot inspect ${next}: ${(error as Error).message}`, { cause: error });
    }
    throw new GoSnapshotError(`the path ${next} is a symbolic link`);
  }
}

/** The kind of one path component. */
type PathKind = "directory" | "file" | "other" | "missing";

/** The facts of one caller path. */
type CallerPathFacts = {
  /** True when the parent directory exists and is a directory. */
  parentIsDirectory: boolean;
  /** The kind of the last component. */
  leaf: PathKind;
};

/**
 * Resolves a caller path component by component with lstat. A symbolic link
 * in any component is refused, so the resolved path is the path the caller
 * named. The parent directory of the path is its trusted root, and the
 * resolved path always sits inside that root.
 */
function inspectCallerPath(path: string): { ok: true; facts: CallerPathFacts } | { ok: false; reason: string } {
  const absolute = resolve(path);
  const parts = absolute.split(sep).filter((part) => part !== "");
  const kinds: PathKind[] = [];
  let current: string = sep;
  for (let index = 0; index < parts.length; index += 1) {
    const next = join(current, parts[index]!);
    let stat: Stats;
    try {
      stat = lstatSync(next);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") break;
      return { ok: false, reason: `the path ${next} cannot be inspected: ${(error as Error).message}` };
    }
    if (stat.isSymbolicLink()) return { ok: false, reason: `the path ${next} is a symbolic link` };
    const kind: PathKind = stat.isDirectory() ? "directory" : stat.isFile() ? "file" : "other";
    if (kind !== "directory" && index < parts.length - 1) {
      return { ok: false, reason: `the path ${next} is not a directory` };
    }
    kinds.push(kind);
    current = next;
  }
  const leaf: PathKind = kinds.length === parts.length ? kinds[kinds.length - 1]! : "missing";
  const parentIndex = parts.length - 2;
  const parentKind: PathKind = parentIndex < 0 ? "directory" : kinds[parentIndex] ?? "missing";
  return {
    ok: true,
    facts: {
      parentIsDirectory: kinds.length >= parts.length - 1 && parentKind === "directory",
      leaf,
    },
  };
}

/**
 * The run directory of a caller. The path holds no `..` component, no
 * component is a symbolic link, the parent directory exists, and the last
 * component is a directory or is absent. The writer creates the directory
 * when it is absent, so a missing parent is a caller error. Returns the
 * reason of a refusal, or null when the path is safe.
 */
function callerRunDirRefusal(runDir: string): string | null {
  if (hasParentComponent(runDir)) return `the run dir ${runDir} must not hold a .. path component`;
  const inspected = inspectCallerPath(runDir);
  if (!inspected.ok) return inspected.reason;
  const facts = inspected.facts;
  if (!facts.parentIsDirectory) return `the run dir ${runDir} must sit in an existing directory`;
  if (facts.leaf === "file" || facts.leaf === "other") return `the run dir ${runDir} must be a directory`;
  return null;
}

/**
 * The served file of a caller. The path holds no `..` component, no component
 * is a symbolic link, and the file is a regular file. A link or a directory
 * is refused, so the read never leaves the given path.
 */
function servedFileRefusal(servedFile: string): string | null {
  if (hasParentComponent(servedFile)) return `the served file ${servedFile} must not hold a .. path component`;
  const inspected = inspectCallerPath(servedFile);
  if (!inspected.ok) return inspected.reason;
  if (inspected.facts.leaf !== "file") return `the served file ${servedFile} cannot be read: it is not a regular file`;
  return null;
}

/**
 * Creates a new file with mode 0600. An existing path or a symlink at the
 * path fails the create, so the write never reaches a file outside the run
 * directory.
 */
function writeExclusiveFile(path: string, content: string): void {
  const handle = openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | NO_FOLLOW, 0o600);
  try {
    writeFileSync(handle, content, "utf8");
  } finally {
    closeSync(handle);
  }
}

function writeAtomically(target: string, temporary: string, content: string): void {
  let created = false;
  const handle = openSync(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | NO_FOLLOW, 0o600);
  created = true;
  try {
    try {
      writeFileSync(handle, content, "utf8");
    } finally {
      closeSync(handle);
    }
    renameSync(temporary, target);
    created = false;
  } finally {
    if (created) rmSync(temporary, { force: true });
  }
}

/** The run directory of a write. */
type PinnedDirectory = {
  /** The descriptor of the open directory. */
  descriptor: number;
  /** The path that names the open directory. */
  base: string;
};

/**
 * Opens the run directory once and keeps the descriptor. The file operations
 * use the descriptor path, so the write stays inside the directory that the
 * caller named. A host without `/proc` keeps the lexical path, and the
 * containment check after the write holds the boundary.
 */
function pinDirectory(path: string): PinnedDirectory {
  const descriptor = openSync(path, constants.O_RDONLY | DIRECTORY | NO_FOLLOW);
  const base = `/proc/self/fd/${descriptor}`;
  try {
    readdirSync(base);
  } catch {
    return { descriptor, base: path };
  }
  return { descriptor, base };
}

/**
 * Checks the snapshot after the write. The file is a regular file, and the run
 * directory still holds it.
 */
function requireSnapshotInsideRunDir(runDir: string, name: string): void {
  requireNoSymbolicLinkComponent(runDir);
  const target = join(runDir, name);
  let isFile = false;
  try {
    isFile = lstatSync(target).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) throw new GoSnapshotError(`the snapshot ${target} is not a regular file after the write`);
}

/**
 * Stores the raw public endpoint body in the run artifacts directory. A run
 * holds one snapshot file; an earlier snapshot file is replaced.
 *
 * The run dir holds no `..` component, and no component is a symbolic
 * link. The directory is opened once, and the write uses the descriptor path, so the
 * files stay inside the directory that the caller named. The temporary file
 * uses an exclusive, no-follow open, so the write never reaches a file
 * outside the run dir.
 */
export function writeRunSnapshot(runDir: string, rawBody: string, fetchedAt: string): void {
  if (!isUtcTimestamp(fetchedAt)) throw new GoSnapshotError("fetched_at is not a UTC timestamp");
  const envelope = { url: GO_CATALOG_URL, fetched_at: fetchedAt, sha256: pricingSha256(rawBody), raw_body: rawBody };
  if (hasParentComponent(runDir)) throw new GoSnapshotError(`the run dir ${runDir} must not hold a .. path component`);
  requireNoSymbolicLinkComponent(runDir);
  mkdirSync(runDir, { recursive: true });
  requireNoSymbolicLinkComponent(runDir);
  let candidates: string[];
  try {
    candidates = snapshotCandidates(runDir);
  } catch (error) {
    throw inspectionError(runDir, error);
  }
  for (const name of candidates) requireRegularFile(runDir, name);
  let directory: PinnedDirectory;
  try {
    directory = pinDirectory(runDir);
  } catch (error) {
    throw inspectionError(runDir, error);
  }
  const target = `go-catalog-${utcDate(fetchedAt)}.json`;
  const temporary = `.go-catalog.tmp-${process.pid}-${randomBytes(8).toString("hex")}`;
  try {
    writeExclusiveFile(join(directory.base, temporary), `${JSON.stringify(envelope, null, 2)}\n`);
    for (const name of candidates) rmSync(join(directory.base, name));
    renameSync(join(directory.base, temporary), join(directory.base, target));
  } finally {
    try {
      rmSync(join(directory.base, temporary), { force: true });
    } catch {
      // The directory no longer allows the removal. The write already failed.
    }
    closeSync(directory.descriptor);
  }
  requireSnapshotInsideRunDir(runDir, target);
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
    const source = readFileSync(join(runDir, name));
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(source);
    envelope = JSON.parse(text);
  } catch (error) {
    throw new GoSnapshotError(`${name} is not readable JSON: ${(error as Error).message}`);
  }
  const valid = validateCatalogEnvelope(envelope, name, (message) => new GoSnapshotError(message));
  if (utcDate(valid.fetched_at) !== nameDate) {
    throw new GoSnapshotError(`${name} does not hold the UTC date of its fetched_at`);
  }
  const sha256 = valid.sha256;
  let catalog: NormalizedGoCatalog;
  try {
    catalog = parsePublicCatalog(valid.raw_body);
  } catch (error) {
    throw new GoSnapshotError(`${name} holds an invalid catalog: ${(error as Error).message}`);
  }
  return { source: "snapshot", pricing: { models: catalog.models, deepseek_rate: loadPricing().pricing.deepseek_rate }, sha256 };
}
/** A cost rule failure of a run. The CLI maps `exitCode` to the process exit. */
export class GoCostError extends Error {
  readonly code: "GO_SNAPSHOT_ERROR" | "GO_SNAPSHOT_REQUIRED" | "GO_LEGACY_COST_MISSING";
  readonly exitCode: 4 | 5;
  constructor(code: GoCostError["code"], message: string, options?: { cause?: unknown }) {
    super(`${code}: ${message}`, options);
    this.name = "GoCostError";
    this.code = code;
    this.exitCode = code === "GO_LEGACY_COST_MISSING" ? 5 : 4;
  }
}

function readJsonRecord(path: string): Record<string, unknown> | null | undefined {
  // undefined: no file. null: a file that is not a JSON object.
  if (!existsSync(path)) return undefined;
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * The `go` block of one run (spec FR-4). A run with a valid snapshot recosts
 * only from it. A run without a snapshot keeps the `go` block of its prior
 * score. Otherwise the run fails when it needs a snapshot, fails when its
 * prior score holds no cost, or gets the unmapped block.
 */
export async function resolveRunGoCost(opts: {
  artifacts: string;
  usage: TokenUsage;
  model: string | undefined;
}): Promise<GoCost> {
  let snapshot: Awaited<ReturnType<typeof loadRunSnapshot>>;
  try {
    snapshot = await loadRunSnapshot(opts.artifacts);
  } catch (error) {
    if (error instanceof GoSnapshotError) throw new GoCostError("GO_SNAPSHOT_ERROR", error.message, { cause: error });
    throw error;
  }
  if (snapshot !== null) return recostUsage(opts.usage, opts.model, snapshot);
  const prior = readJsonRecord(join(opts.artifacts, "score.json"));
  const priorGo = isRecord(prior) && isRecord(prior.go) ? (prior.go as unknown as GoCost) : null;
  const identity = readJsonRecord(join(opts.artifacts, "execution-identity.json"));
  const modelRef = isRecord(identity) && typeof identity.model_ref === "string" ? identity.model_ref : "";
  const goRoute = modelRef.startsWith(GO_PREFIX);
  if (priorGo === null && goRoute) {
    throw new GoCostError("GO_SNAPSHOT_REQUIRED", `the run holds no go-catalog snapshot and no prior go block for ${modelRef}`);
  }
  if (priorGo !== null) return priorGo;
  if (prior !== undefined) {
    throw new GoCostError("GO_LEGACY_COST_MISSING", `the prior score of ${modelRef || "the run"} holds no go block`);
  }
  return recostUsage(opts.usage, opts.model, { source: "unmapped", pricing: null, sha256: null });
}

export type EligibilityResult = { runnable: boolean; reason: string | null };

const GO_PREFIX = "opencode-go/";

function bareModelId(modelId: string): string {
  return modelId.startsWith(GO_PREFIX) ? modelId.slice(GO_PREFIX.length) : modelId;
}

/**
 * Run eligibility: the model is a priced chat model of the public catalog and
 * the served list holds it. Each refusal has its own reason text.
 */
export function checkRunEligibility(
  modelId: string,
  catalog: NormalizedGoCatalog,
  servedIds: Set<string>,
): EligibilityResult {
  const id = bareModelId(modelId);
  if (!Object.hasOwn(catalog.models, id)) {
    const rejection = catalog.rejected.find((entry) => entry.id === id);
    if (rejection) return { runnable: false, reason: `model ${id} has an invalid public price entry: ${rejection.reason}` };
    return { runnable: false, reason: `model ${id} is absent from the public priced chat catalog` };
  }
  if (!servedIds.has(id)) return { runnable: false, reason: `model ${id} is absent from the served list` };
  return { runnable: true, reason: null };
}

/** The ids of the `opencode-go/<id>` lines of a served-list file. Other lines are ignored. */
export function parseServedIds(text: string): Set<string> {
  const ids = new Set<string>();
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith(GO_PREFIX) && trimmed.length > GO_PREFIX.length) ids.add(trimmed.slice(GO_PREFIX.length));
  }
  return ids;
}

/** The envelope of the public catalog file `reports/go-public-catalog-<week>.json`. */
export function publicCatalogEnvelope(rawBody: string, fetchedAt: string) {
  return { url: GO_CATALOG_URL, fetched_at: fetchedAt, sha256: pricingSha256(rawBody), raw_body: rawBody };
}

/**
 * Reads a public catalog envelope file. Returns the live chat ids, the chat
 * ids without a valid price, and the priced models. Throws on a file that is
 * not an envelope, whose hash differs, or whose body is not a catalog.
 */
export function readPublicCatalogFile(path: string, opts: { quiet?: boolean } = {}): {
  live: string[];
  unpriced: string[];
  catalog: NormalizedGoCatalog;
} {
  let envelope: unknown;
  try {
    envelope = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`the public catalog file ${path} is not JSON`);
  }
  const valid = validateCatalogEnvelope(
    envelope,
    `the public catalog file ${path}`,
    (message) => new Error(message),
  );
  const catalog = parsePublicCatalog(valid.raw_body, opts.quiet ? () => {} : undefined);
  const parsed = JSON.parse(valid.raw_body) as { data: unknown[] };
  const live: string[] = [];
  for (const item of parsed.data) {
    if (isRecord(item) && item.type === "chat" && typeof item.id === "string") live.push(item.id);
  }
  const unpriced = live.filter((id) => !Object.hasOwn(catalog.models, id));
  return { live, unpriced, catalog };
}

function preflightFail(reason: string): never {
  console.error(`GO_RUN_PREFLIGHT_ERROR: ${reason}`);
  process.exit(2);
}

function optionValue(argv: string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  return index >= 0 ? argv[index + 1] : undefined;
}

async function runPreflight(argv: string[]): Promise<void> {
  const model = optionValue(argv, "--model");
  const runDir = optionValue(argv, "--run-dir");
  const servedFile = optionValue(argv, "--served-file");
  if (model === undefined || !/^(opencode-go\/)?[a-z0-9][a-z0-9.-]*$/.test(model)) {
    preflightFail("--model must be a model id");
  }
  if (!runDir) preflightFail("--run-dir is required");
  if (!servedFile) preflightFail("--served-file is required");
  const runDirError = callerRunDirRefusal(runDir);
  if (runDirError !== null) preflightFail(runDirError);
  const servedFileError = servedFileRefusal(servedFile);
  if (servedFileError !== null) preflightFail(servedFileError);
  let servedText: string;
  try {
    servedText = readFileSync(servedFile, "utf8");
  } catch (error) {
    preflightFail(`the served file ${servedFile} cannot be read: ${(error as Error).message}`);
  }
  const served = parseServedIds(servedText);
  if (served.size === 0) preflightFail(`the served file ${servedFile} holds no ${GO_PREFIX}<id> line`);
  try {
    const { rawBody, fetchedAt } = await fetchPublicCatalog();
    const catalog = parsePublicCatalog(rawBody);
    if (Object.keys(catalog.models).length + catalog.rejected.length === 0) {
      preflightFail("the public catalog holds no chat model");
    }
    const eligibility = checkRunEligibility(model, catalog, served);
    if (!eligibility.runnable) preflightFail(eligibility.reason ?? "the model is not runnable");
    writeRunSnapshot(runDir, rawBody, fetchedAt);
  } catch (error) {
    preflightFail(error instanceof Error ? error.message : String(error));
  }
  console.error(`go-catalog: preflight ok model=${bareModelId(model)}`);
}

async function runPublicList(argv: string[]): Promise<void> {
  const output = optionValue(argv, "--output");
  if (!output) {
    console.error("go-catalog: public-list requires --output <path>");
    process.exit(2);
  }
  try {
    const { rawBody, fetchedAt } = await fetchPublicCatalog();
    const catalog = parsePublicCatalog(rawBody);
    if (Object.keys(catalog.models).length + catalog.rejected.length === 0) {
      throw new Error("the public catalog holds no chat model");
    }
    const target = resolve(output);
    mkdirSync(dirname(target), { recursive: true });
    writeAtomically(target, `${target}.tmp-${process.pid}`, `${JSON.stringify(publicCatalogEnvelope(rawBody, fetchedAt), null, 2)}\n`);
  } catch (error) {
    console.error(`go-catalog: public-list failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

/**
 * Filters batch lines `<provider>|<model>|<slug>` from stdin. A Go line stays
 * only when the model is runnable. Each skipped line writes one log line.
 */
async function runFilterRunnable(argv: string[]): Promise<void> {
  const publicFile = optionValue(argv, "--public-catalog");
  const servedFile = optionValue(argv, "--served-file");
  if (!publicFile || !servedFile) {
    console.error("go-catalog: filter-runnable requires --public-catalog and --served-file");
    process.exit(2);
  }
  const lines = readFileSync(0, "utf8").split("\n").filter((line) => line.trim() !== "");
  let catalog: NormalizedGoCatalog | null = null;
  let served = new Set<string>();
  let absent = "";
  if (!existsSync(publicFile)) {
    absent = `the public catalog file ${publicFile} is absent`;
  } else if (!existsSync(servedFile)) {
    absent = `the served file ${servedFile} is absent`;
  } else {
    try {
      catalog = readPublicCatalogFile(publicFile, { quiet: true }).catalog;
      served = parseServedIds(readFileSync(servedFile, "utf8"));
    } catch (error) {
      absent = error instanceof Error ? error.message.split("\n")[0] : String(error);
    }
  }
  for (const line of lines) {
    const [provider, model] = line.split("|");
    if (provider !== "opencode-go") {
      console.log(line);
      continue;
    }
    const result = catalog === null
      ? { runnable: false, reason: absent }
      : checkRunEligibility(model, catalog, served);
    if (result.runnable) console.log(line);
    else console.error(`go-catalog: skipping non-runnable model=${logId(model)} reason=${result.reason}`);
  }
}

/**
 * recost.sh helper: refreshes the `go` block of one score.json from the run
 * snapshot in its directory. A score without a snapshot keeps its block (a
 * legacy skip). Returns the process exit code.
 */
async function runRecostScore(argv: string[]): Promise<number> {
  const scorePath = argv[0];
  if (!scorePath || !existsSync(scorePath)) {
    console.error("go-catalog: recost-score requires a score.json path");
    return 2;
  }
  const artifacts = dirname(resolve(scorePath));
  const score = readJsonRecord(scorePath);
  if (!isRecord(score)) {
    console.error(`SKIP invalid JSON ${scorePath}`);
    return 0;
  }
  const usage = isRecord(score.usage) ? (score.usage as TokenUsage) : {};
  const model = typeof score.model === "string" ? score.model : undefined;
  let snapshot: Awaited<ReturnType<typeof loadRunSnapshot>>;
  try {
    snapshot = await loadRunSnapshot(artifacts);
  } catch (error) {
    console.error(`GO_SNAPSHOT_ERROR: ${scorePath}: ${(error as Error).message}`);
    return 4;
  }
  if (snapshot === null) {
    if (isRecord(score.go)) {
      console.error(`recost: legacy skip ${scorePath} (no snapshot; the stored go block stays)`);
      return 0;
    }
    try {
      score.go = await resolveRunGoCost({ artifacts, usage, model });
    } catch (error) {
      if (error instanceof GoCostError) {
        console.error(`${error.code}: ${scorePath}`);
        return error.exitCode;
      }
      throw error;
    }
  } else {
    score.go = recostUsage(usage, model, snapshot);
  }
  const target = resolve(scorePath);
  try {
    writeAtomically(target, `${target}.tmp-${process.pid}`, JSON.stringify(score, null, 2) + "\n");
  } catch (error) {
    console.error(`go-catalog: recost-score failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  return 0;
}

async function main(argv: string[]): Promise<void> {
  const command = argv[0];
  if (command === "preflight") return runPreflight(argv.slice(1));
  if (command === "public-list") return runPublicList(argv.slice(1));
  if (command === "filter-runnable") return runFilterRunnable(argv.slice(1));
  if (command === "recost-score") process.exit(await runRecostScore(argv.slice(1)));
  console.error("go-catalog: usage: go-catalog.ts preflight|public-list ...");
  process.exit(2);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main(process.argv.slice(2));
}
