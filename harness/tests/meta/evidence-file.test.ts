/**
 * Part A gate tests for the bench evidence file (spec FR-1 to FR-8, FR-12 to FR-16).
 *
 * The exporter runs as a child process on fixture copies only.
 * No case reads a live file, HOME, or the network (NFR-2).
 * Each case builds a scratch Git repository with a clean tree.
 * Negative cases first run the same scratch repo with good inputs (RN-1).
 * A missing exporter then fails every negative case at Red, never passes it.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const HARNESS = resolve(ROOT, "harness");
const FIX = resolve(HARNESS, "tests/meta/fixtures/evidence");
const EXPORTER = resolve(HARNESS, "export-evidence.py");
const LIVE_EVIDENCE = resolve(ROOT, "docs/assets/data/evidence.json");
const LEAK_CHECK = resolve(HARNESS, "model-guide/leak-check.ts");
const REAL_WORK_TS = resolve(HARNESS, "model-guide/real-work.ts");
const TSX_BIN = resolve(HARNESS, "node_modules/.bin/tsx");

type Json = Record<string, any>;
type Row = Json;

let FAILED = 0;
let PASS_COUNT = 0;
let FAIL_COUNT = 0;
const RESULTS: string[] = [];

function pass(label: string): void {
  PASS_COUNT += 1;
  RESULTS.push(`PASS: ${label}`);
}

function fail(label: string, error: unknown): void {
  FAILED = 1;
  FAIL_COUNT += 1;
  const message = error instanceof Error ? error.message : String(error);
  RESULTS.push(`FAIL: ${label}: ${message}`);
}

async function check(label: string, assertion: () => Promise<void> | void): Promise<void> {
  console.log(`=== ${label} ===`);
  try {
    await assertion();
    pass(label);
  } catch (error) {
    fail(label, error);
    throw error;
  }
}

function readJson(path: string): Json {
  return JSON.parse(readFileSync(path, "utf8")) as Json;
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function writeText(path: string, value: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
}

const EXPECTED: Json = readJson(join(FIX, "expected.json"));

function fixtureRows(): Json {
  return {
    benchmark: readJson(join(FIX, "benchmark.json")),
    tracks: readJson(join(FIX, "tracks.json")),
    review: readJson(join(FIX, "review.json")),
    realWork: readJson(join(FIX, "real-work.json")),
    catalog: readJson(join(FIX, "catalog.json")),
    routes: readJson(join(FIX, "routes.json")),
  };
}

/** FR-2 derivation: strip note, remove [1m], split at #, drop provider, lower-case. */
function deriveRoute(route: string): { key: string; effort: string } {
  const at = route.indexOf(" (");
  const clean = (at < 0 ? route : route.slice(0, at)).replace(/\[1m\]/g, "");
  const hash = clean.indexOf("#");
  const effort = hash < 0 ? "unrecorded" : clean.slice(hash + 1);
  const noVariant = hash < 0 ? clean : clean.slice(0, hash);
  const slash = noVariant.indexOf("/");
  const rest = slash < 0 ? noVariant : noVariant.slice(slash + 1);
  return { key: rest.toLowerCase(), effort };
}

function rowKey(row: Row): string {
  return String(row?.model?.key ?? "");
}

function rowRoutes(row: Row): string[] {
  if (Array.isArray(row?.routes)) return [...row.routes].sort();
  if (Array.isArray(row?.model?.routes)) return [...row.model.routes].sort();
  return [];
}

function rowReason(row: Row): string {
  if (typeof row?.not_counted_reason === "string") return row.not_counted_reason;
  if (typeof row?.reason === "string") return row.reason;
  return "";
}

function rowSuiteId(row: Row): string | null {
  if (row?.suite && typeof row.suite === "object") return String(row.suite.id ?? "");
  return null;
}

function tokensNullish(tokens: unknown): boolean {
  if (tokens === null || tokens === undefined) return true;
  if (typeof tokens !== "object") return false;
  const t = tokens as Json;
  return ["input", "output", "cache_read", "cache_write"].every((k) => t[k] === null || t[k] === undefined);
}

function tokensMap(tokens: unknown): Json | null {
  if (tokens === null || typeof tokens !== "object") return null;
  return tokens as Json;
}

/** Coverage cells: one cell per routed key times role type (FR-5). Throws when a cell is missing. */
function coverageOf(rows: Row[], keys: string[], roles: string[]): { covered: number; missing: string[] } {
  const missing: string[] = [];
  for (const key of keys) {
    for (const role of roles) {
      const hit = rows.some((r) => rowKey(r) === key && r.role_type === role);
      if (!hit) missing.push(`${key}/${role}`);
    }
  }
  return { covered: keys.length * roles.length - missing.length, missing };
}

function assertCoverage(rows: Row[], keys: string[], roles: string[]): void {
  const { covered, missing } = coverageOf(rows, keys, roles);
  expect(covered, `coverage cells covered=${covered} missing=${missing.join(",")}`).toBe(keys.length * roles.length);
  if (missing.length > 0) throw new Error(`missing coverage cells: ${missing.join(", ")}`);
}

function findRows(doc: Json, pred: (row: Row) => boolean): Row[] {
  const rows = Array.isArray(doc?.rows) ? (doc.rows as Row[]) : [];
  return rows.filter(pred);
}

function oneRow(doc: Json, pred: (row: Row) => boolean, label: string): Row {
  const found = findRows(doc, pred);
  expect(found.length, `${label}: expected exactly one row, got ${found.length}`).toBe(1);
  return found[0];
}

interface Scratch {
  root: string;
  repo: string;
  home: string;
  outDir: string;
  inputs: string;
  head: string;
}

const SCRATCHES: Scratch[] = [];
let FIXTURE_HASH_BEFORE = "";
let LIVE_HASH_BEFORE = "";

function hashTree(dir: string): string {
  if (!existsSync(dir)) return "absent";
  const hash = createHash("sha256");
  const files: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(dir);
  for (const file of files) {
    hash.update(relative(dir, file));
    hash.update(readFileSync(file));
  }
  return hash.digest("hex");
}

/** Scratch git environment: scratch HOME and isolated git config (FR-17, C-F6). */
function scratchGitEnv(repo: string): Record<string, string> {
  const home = join(dirname(repo), "home");
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
    GIT_CONFIG_SYSTEM: join(home, ".gitconfig-system"),
  };
}

function git(repo: string, args: string[]): string {
  const res = spawnSync("git", args, { cwd: repo, env: scratchGitEnv(repo), encoding: "utf8" });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr} ${res.stdout}`);
  return String(res.stdout).trim();
}

interface ScratchOptions {
  overrides?: Record<string, unknown>;
  overrideText?: Record<string, string>;
  noHomeRoutes?: boolean;
  homeRoutesRoutes?: string[];
}

/** Build a clean scratch repo with fixture copies at the default paths. */
function makeScratch(options: ScratchOptions = {}): Scratch {
  const root = mkdtempSync(join(tmpdir(), "bench-evidence-"));
  const repo = join(root, "repo");
  const home = join(root, "home");
  const outDir = join(root, "out");
  const inputs = join(root, "inputs");
  mkdirSync(join(repo, "docs/assets/data"), { recursive: true });
  mkdirSync(join(repo, "harness/model-guide"), { recursive: true });
  mkdirSync(join(home, ".config/ra-quota"), { recursive: true });
  mkdirSync(outDir, { recursive: true });
  mkdirSync(inputs, { recursive: true });

  if (existsSync(EXPORTER)) {
    cpSync(EXPORTER, join(repo, "harness/export-evidence.py"));
  }
  cpSync(REAL_WORK_TS, join(repo, "harness/model-guide/real-work.ts"));
  const revisionsTs = resolve(HARNESS, "revisions.ts");
  if (existsSync(revisionsTs)) {
    cpSync(revisionsTs, join(repo, "harness/revisions.ts"));
  }
  const fixtureRuns = join(FIX, "runs");
  if (existsSync(fixtureRuns)) {
    cpSync(fixtureRuns, join(repo, "runs"), { recursive: true });
  }
  try {
    symlinkSync(resolve(HARNESS, "node_modules"), join(repo, "harness/node_modules"), "dir");
  } catch {
    // A link failure only affects the run_check differential cases.
  }

  const defaults: Record<string, string> = {
    "docs/assets/data/benchmark.json": join(FIX, "benchmark.json"),
    "docs/assets/data/tracks.json": join(FIX, "tracks.json"),
    "docs/assets/data/review.json": join(FIX, "review.json"),
    "docs/assets/data/real-work.json": join(FIX, "real-work.json"),
    "harness/model-guide/routes.json": join(FIX, "model-guide-routes.json"),
  };
  for (const [rel, src] of Object.entries(defaults)) {
    cpSync(src, join(repo, rel));
  }
  if (!options.noHomeRoutes) {
    if (options.homeRoutesRoutes) {
      writeJson(join(home, ".config/ra-quota/routes.json"), { allowedRoutes: options.homeRoutesRoutes });
    } else {
      cpSync(join(FIX, "routes.json"), join(home, ".config/ra-quota/routes.json"));
    }
  }
  for (const [rel, value] of Object.entries(options.overrides ?? {})) {
    writeJson(join(repo, rel), value);
  }
  for (const [rel, value] of Object.entries(options.overrideText ?? {})) {
    writeText(join(repo, rel), value);
  }

  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "red@example.invalid"]);
  git(repo, ["config", "user.name", "Red Fixture"]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "fixture inputs"]);
  const head = git(repo, ["rev-parse", "HEAD"]);
  const scratch: Scratch = { root, repo, home, outDir, inputs, head };
  SCRATCHES.push(scratch);
  return scratch;
}

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  out: string;
}

/** Child env built from nothing: PATH, LANG, HOME, plus the seams under test (A11). */
function childEnv(scratch: Scratch, extra: Record<string, string> = {}): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: scratch.home,
    ...extra,
  };
}

function runExporter(
  scratch: Scratch,
  args: string[],
  envExtra: Record<string, string> = {},
  outName = "evidence.json",
): RunResult {
  const out = join(scratch.outDir, outName);
  const res = spawnSync("python3", ["harness/export-evidence.py", "--out", out, ...args], {
    cwd: scratch.repo,
    env: childEnv(scratch, envExtra),
    encoding: "utf8",
    timeout: 120_000,
  });
  return {
    status: res.status,
    stdout: String(res.stdout ?? ""),
    stderr: String(res.stderr ?? ""),
    out,
  };
}

function expectGood(result: RunResult, label: string): Json {
  expect(result.status, `${label}: exporter must exit 0; stdout=${result.stdout} stderr=${result.stderr}`).toBe(0);
  expect(existsSync(result.out), `${label}: output file must exist`).toBe(true);
  return readJson(result.out);
}

function catalogArg(): string {
  return join(FIX, "catalog.json");
}

function collectGoBasesFromText(text: string, bases: Set<string>): void {
  const matches = text.matchAll(/opencode-go\/[A-Za-z0-9._/-]+/g);
  for (const match of matches) {
    const base = match[0].replace(/\/+$/, "");
    if (base.length > "opencode-go/".length) bases.add(base);
  }
}

function collectGoBasesFromDir(dir: string, bases: Set<string>): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    let isDir = false;
    try {
      isDir = statSync(full).isDirectory();
    } catch {
      continue;
    }
    if (isDir) {
      collectGoBasesFromDir(full, bases);
      continue;
    }
    if (!name.endsWith(".json")) continue;
    try {
      collectGoBasesFromText(readFileSync(full, "utf8"), bases);
    } catch {
      // An unreadable input in the scratch area contributes no route bases.
    }
  }
}

function catalogForScratch(scratch: Scratch, name = "catalog-scratch.json"): string {
  const entries = [...(readJson(join(FIX, "catalog.json")).data as Json[])];
  const bases = new Set<string>();
  for (const file of ["benchmark.json", "tracks.json", "review.json", "real-work.json"]) {
    const path = join(scratch.repo, "docs/assets/data", file);
    if (!existsSync(path)) continue;
    try {
      collectGoBasesFromText(readFileSync(path, "utf8"), bases);
    } catch {
      // A source that cannot be read contributes no route bases here.
    }
  }
  const routesPath = join(scratch.home, ".config/ra-quota/routes.json");
  if (existsSync(routesPath)) {
    try {
      collectGoBasesFromText(readFileSync(routesPath, "utf8"), bases);
    } catch {
      // A missing or bad routes input keeps the fixture catalog only.
    }
  }
  collectGoBasesFromDir(scratch.inputs, bases);
  for (const baseId of [...bases].sort()) {
    if (!entries.some((entry) => entry.id === baseId)) entries.push({ id: baseId });
  }
  const path = join(scratch.inputs, name);
  writeJson(path, { object: "list", data: entries });
  return path;
}

function previousArg(): string {
  return join(FIX, "previous.json");
}

/** Standard good run: pinned clock, scratch HEAD, fixture catalog. */
function goodRun(scratch: Scratch, extraArgs: string[] = [], envExtra: Record<string, string> = {}): { result: RunResult; doc: Json } {
  const result = runExporter(
    scratch,
    ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogForScratch(scratch), ...extraArgs],
    envExtra,
  );
  const doc = expectGood(result, "control run");
  return { result, doc };
}

function fixtureRevisionNow(): number {
  const text = readFileSync(resolve(HARNESS, "revisions.ts"), "utf8");
  const match = /FIXTURE_REVISION\s*=\s*(\d+)/.exec(text);
  expect(match, "FIXTURE_REVISION must be readable in harness/revisions.ts").not.toBeNull();
  return Number(match![1]);
}

beforeAll(() => {
  FIXTURE_HASH_BEFORE = hashTree(FIX);
  LIVE_HASH_BEFORE = existsSync(LIVE_EVIDENCE)
    ? createHash("sha256").update(readFileSync(LIVE_EVIDENCE)).digest("hex")
    : "absent";
});

afterAll(() => {
  for (const result of RESULTS) console.log(result);
  console.log(`=== Total: ${PASS_COUNT + FAIL_COUNT} checks (PASS=${PASS_COUNT}, FAIL=${FAIL_COUNT}) ===`);
  for (const scratch of SCRATCHES) {
    try {
      const ro = join(scratch.inputs, "rodir");
      if (existsSync(ro)) chmodSync(ro, 0o755);
    } catch {
      // Cleanup below still runs.
    }
    rmSync(scratch.root, { recursive: true, force: true });
  }
  if (FAILED !== (FAIL_COUNT > 0 ? 1 : 0)) {
    throw new Error("evidence test counters are inconsistent");
  }
});


const TOP_KEYS = ["schema", "revision", "published_at", "bench_commit", "suites", "rows", "requests", "ratings"];
const ALLOWED_KEYS = [...TOP_KEYS, "ratings_window", "real_work_filter"];
const RATING_KEYS = ["cost", "duels", "effort", "free", "high", "low", "model", "rating", "role_type", "window"];
const COST_KEYS = ["accepted", "tokens_in", "tokens_out"];
const LOCAL_COST_KEYS = [...COST_KEYS, "tokens_cache_read", "runs", "runs_with_cost", "coverage",
  "points_total", "points_runs", "points_per_accepted", "money_total", "money_runs", "usd_per_accepted"].sort();
const SUITE_IDS = ["build", "bugfix", "tests", "change", "review", "docs-and-ops"];

function validDateText(value: unknown): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validateWindowShape(value: unknown, label: string, bad: string[]): void {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    bad.push(`${label} shape`);
    return;
  }
  const window = value as Json;
  if (JSON.stringify(Object.keys(window).sort()) !== JSON.stringify(["from", "to"])) {
    bad.push(`${label} keys`);
  }
  if (!validDateText(window.from)) bad.push(`${label} from`);
  if (!validDateText(window.to)) bad.push(`${label} to`);
  if (validDateText(window.from) && validDateText(window.to) && String(window.from) > String(window.to)) {
    bad.push(`${label} order`);
  }
}

function validateRatingsShape(value: unknown, bad: string[]): void {
  if (!Array.isArray(value)) {
    bad.push("ratings");
    return;
  }
  for (const raw of value) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      bad.push("rating entry shape");
      continue;
    }
    const entry = raw as Json;
    const local = "provisional" in entry;
    const keys = local ? [...RATING_KEYS, "provisional"].sort() : RATING_KEYS;
    if (JSON.stringify(Object.keys(entry).sort()) !== JSON.stringify(keys)) bad.push("rating keys");
    if (local && typeof entry.provisional !== "boolean") bad.push("rating provisional");
    const model = entry.model;
    if (model === null || typeof model !== "object" || Array.isArray(model)) {
      bad.push("rating model");
    } else {
      if (JSON.stringify(Object.keys(model).sort()) !== JSON.stringify(["key"])) bad.push("rating model keys");
      if (typeof (model as Json).key !== "string" || (model as Json).key === "") bad.push("rating model key");
    }
    if (typeof entry.effort !== "string" || entry.effort === "") bad.push("rating effort");
    if (typeof entry.role_type !== "string" || entry.role_type === "") bad.push("rating role_type");
    const numbers: Record<string, boolean> = {};
    for (const field of ["rating", "low", "high"]) {
      const finite = typeof entry[field] === "number" && Number.isFinite(entry[field]);
      numbers[field] = finite;
      if (!finite) bad.push(`rating ${field}`);
    }
    if (numbers.rating && numbers.low && numbers.high
        && (entry.low > entry.rating || entry.rating > entry.high)) {
      bad.push("rating interval");
    }
    if (!Number.isInteger(entry.duels) || entry.duels < (entry.provisional === true ? 4 : 12)) bad.push("rating duels");
    const cost = entry.cost;
    if (cost === null || typeof cost !== "object" || Array.isArray(cost)) {
      bad.push("rating cost");
    } else {
      const costDoc = cost as Json;
      const extended = local && "runs" in costDoc;
      if (JSON.stringify(Object.keys(costDoc).sort()) !== JSON.stringify(extended ? LOCAL_COST_KEYS : COST_KEYS)) bad.push("rating cost keys");
      if (extended) {
        for (const field of ["runs", "runs_with_cost", "points_runs", "money_runs"]) {
          if (!Number.isInteger(costDoc[field]) || costDoc[field] < 0 || costDoc[field] > costDoc.runs) bad.push(`rating cost ${field}`);
        }
        if (!Number.isFinite(costDoc.coverage) || costDoc.coverage < 0 || costDoc.coverage > 1) bad.push("rating cost coverage");
        for (const field of ["points_total", "points_per_accepted", "money_total", "usd_per_accepted"]) {
          if (costDoc[field] !== null && (!Number.isFinite(costDoc[field]) || costDoc[field] < 0)) bad.push(`rating cost ${field}`);
        }
      }
      if (!Number.isInteger(costDoc.accepted) || costDoc.accepted < 0) bad.push("rating cost accepted");
      for (const field of extended ? ["tokens_in", "tokens_out", "tokens_cache_read"] : ["tokens_in", "tokens_out"]) {
        const tokenValue = costDoc[field];
        if (!(tokenValue === null || (Number.isInteger(tokenValue) && tokenValue >= 0))) {
          bad.push(`rating cost ${field}`);
        }
      }
    }
    validateWindowShape(entry.window, "rating window", bad);
  }
}

/** EV-90 shape validator (strategy 4.5). Returns a list of defect labels. */
function validateEvidence(doc: Json): string[] {
  const bad: string[] = [];
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return ["not an object"];
  const keys = Object.keys(doc).sort();
  const allowed = [...ALLOWED_KEYS].sort();
  for (const key of TOP_KEYS) if (!keys.includes(key)) bad.push(`missing key ${key}`);
  for (const key of keys) if (!allowed.includes(key)) bad.push(`extra key ${key}`);
  if ("ratings_window" in doc) validateWindowShape(doc.ratings_window, "ratings_window", bad);
  if ("real_work_filter" in doc && doc.real_work_filter !== "cost-order/run_check/1") {
    bad.push("real_work_filter value");
  }
  if (doc.schema !== "bench-evidence/1") bad.push("schema");
  if (!Number.isInteger(doc.revision) || doc.revision < 1) bad.push("revision");
  if (typeof doc.published_at !== "string" || Number.isNaN(Date.parse(doc.published_at))) bad.push("published_at");
  if (typeof doc.bench_commit !== "string" || !/^[0-9a-f]{40}$/.test(doc.bench_commit)) bad.push("bench_commit");
  if (!Array.isArray(doc.suites)) {
    bad.push("suites");
  } else {
    const ids = doc.suites.map((s: Json) => s?.id).sort();
    if (JSON.stringify(ids) !== JSON.stringify([...SUITE_IDS].sort())) bad.push("suite ids");
    for (const s of doc.suites) {
      if (!(s.revision === null || Number.isInteger(s.revision))) bad.push("suite revision");
      if (typeof s.hash !== "string" || !/^[0-9a-f]{64}$/.test(s.hash)) bad.push("suite hash");
    }
  }
  if (!Array.isArray(doc.rows) || doc.rows.length === 0) bad.push("rows empty");
  if (Array.isArray(doc.rows)) {
    for (const row of doc.rows) {
      const prefix = `row ${row?.model?.key ?? "?"}/${row?.role_type ?? "?"}/${row?.area ?? "?"}`;
      if (row.counted === true && row.not_counted_reason !== null) bad.push(`${prefix} counted reason`);
      if (row.counted === false && (typeof row.not_counted_reason !== "string" || row.not_counted_reason === "")) {
        bad.push(`${prefix} missing reason`);
      }
      const checkTokens = (t: unknown, where: string): void => {
        if (t === null) return;
        if (typeof t !== "object") {
          bad.push(`${prefix} tokens ${where}`);
          return;
        }
        for (const v of Object.values(t as Json)) {
          if (!(v === null || Number.isInteger(v))) bad.push(`${prefix} token value ${where}`);
        }
      };
      checkTokens(row.tokens, "row");
      if (Array.isArray(row.runs)) for (const run of row.runs) checkTokens(run?.tokens, "run");
      if (typeof row.effort !== "string" || row.effort === "") {
        bad.push(`${prefix} effort value`);
      }
      if (row.area === "real_work") {
        if (!["build", "tests", "review", "acceptance", "record", "strategy"].includes(row.role_type)) bad.push(`${prefix} real_work role`);
      }
    }
  }
  validateRatingsShape(doc.ratings, bad);
  if (!Array.isArray(doc.requests)) {
    bad.push("requests");
  } else {
    for (const answer of doc.requests) {
      const keys2 = Object.keys(answer).sort();
      if (JSON.stringify(keys2) !== JSON.stringify(["date", "id", "reason", "state"])) bad.push("request answer keys");
    }
  }
  const text = JSON.stringify(doc);
  for (const needle of ["/home/", "/Users/", "new_lines", "witness", "operator"]) {
    if (text.includes(needle)) bad.push(`leak text ${needle}`);
  }
  return bad;
}

function goodEvidenceDoc(): Json {
  const tokens = { input: 1, output: 2, cache_read: 3, cache_write: 4 };
  return {
    schema: "bench-evidence/1",
    revision: 1,
    published_at: "2026-12-09T00:00:00Z",
    bench_commit: "a".repeat(40),
    suites: SUITE_IDS.map((id) => ({ id, revision: 2, hash: "b".repeat(64) })),
    rows: [
      {
        model: { key: "alpha-1", canonical_id: "acme/alpha-1", family: "Alpha" },
        effort: "high", role_type: "build", area: "batch",
        suite: { id: "build", revision: 2 }, evidence_date: "2026-12-03",
        routes: ["opencode-go/alpha-1#high"], counted: true, not_counted_reason: null,
        runs: [{ run_id: "r1", date: "2026-12-03", score: 90, state: "counted", tokens }],
        n: 1, worst: 90, median: 90, tokens,
      },
      {
        model: { key: "beta-2", canonical_id: "acme/beta-2", family: "Beta" },
        effort: "default", role_type: "tests", area: "real_work",
        suite: null, evidence_date: "2026-12-05",
        routes: ["opencode-go/beta-2"], counted: true, not_counted_reason: null,
        window: { from: "2026-12-01", to: "2026-12-05" },
        tasks: 6, known: 6, accepted: 6, first_round_accepted: 6,
        rework_rounds: 0, gate_runs: 3, escapes: 0, provider_errors: 0,
        tokens: null,
      },
    ],
    requests: [],
    ratings: [],
  };
}

function publishedRatingEntry(): Json {
  return {
    model: { key: "alpha-1" },
    effort: "high",
    role_type: "build",
    free: false,
    rating: 0.5,
    low: 0.1,
    high: 0.9,
    duels: 12,
    cost: { accepted: 7, tokens_in: 1200, tokens_out: 340 },
    window: { from: "2026-09-20", to: "2026-12-19" },
  };
}

function publishedEvidenceDoc(): Json {
  const doc = goodEvidenceDoc();
  doc.ratings = [publishedRatingEntry()];
  doc.ratings_window = { from: "2026-09-20", to: "2026-12-19" };
  return doc;
}

describe("EV-1 to EV-11 file shape and publication", () => {
  // EV-1 falsified by: an added generated_at, a dropped ratings key, or real_work_filter null.
  it("EV-1 top-level keys are the eight FR-1 keys, with no filter key when unfiltered", async () => {
    await check("EV-1 top-level key set", () => {
      const scratch = makeScratch();
      const { doc } = goodRun(scratch);
      expect(Object.keys(doc).sort()).toEqual([...TOP_KEYS].sort());
      expect("real_work_filter" in doc).toBe(false);
    });
  });

  // EV-2 falsified by: schema bench-evidence/2 or a missing schema.
  it("EV-2 schema equals bench-evidence/1", async () => {
    await check("EV-2 schema string", () => {
      const scratch = makeScratch();
      const { doc } = goodRun(scratch);
      expect(doc.schema).toBe("bench-evidence/1");
    });
  });

  // EV-3 falsified by: a counter that always writes 1, or a string revision accepted.
  it("EV-3 revision starts at 1, rises by 1 from previous, and rejects bad revisions", async () => {
    await check("EV-3 revision rules", () => {
      const scratch = makeScratch();
      const first = goodRun(scratch);
      expect(first.doc.revision).toBe(1);

      const scratch2 = makeScratch();
      const raised = runExporter(scratch2, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch2.head,
        "--catalog", catalogArg(), "--previous", previousArg(),
      ]);
      expect(expectGood(raised, "EV-3 previous").revision).toBe(5);

      for (const badRevision of [4.5, "4", true]) {
        const badPrev = join(scratch2.inputs, `prev-${String(badRevision)}.json`);
        const doc = readJson(previousArg());
        doc.revision = badRevision;
        writeJson(badPrev, doc);
        const control = runExporter(scratch2, [
          "--clock", String(EXPECTED.clock), "--bench-commit", scratch2.head,
          "--catalog", catalogArg(), "--previous", previousArg(),
        ], {}, "evidence-control.json");
        expect(control.status, "EV-3 RN-1 control must exit 0").toBe(0);
        const hostile = runExporter(scratch2, [
          "--clock", String(EXPECTED.clock), "--bench-commit", scratch2.head,
          "--catalog", catalogArg(), "--previous", badPrev,
        ], {}, "evidence-badprev.json");
        expect(hostile.status, `EV-3 bad revision ${String(badRevision)} must exit 2`).toBe(2);
        expect(existsSync(hostile.out)).toBe(false);
      }

      const missingPrev = runExporter(scratch2, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch2.head,
        "--catalog", catalogArg(), "--previous", join(scratch2.inputs, "no-prev.json"),
      ], {}, "evidence-noprev.json");
      expect(expectGood(missingPrev, "EV-3 missing previous").revision).toBe(1);
    });
  });

  // EV-4 falsified by: a clock read that ignores the --clock flag.
  it("EV-4 published_at equals the clock override and parses without one", async () => {
    await check("EV-4 published_at from clock", () => {
      const scratch = makeScratch();
      const { doc } = goodRun(scratch);
      expect(doc.published_at).toBe(EXPECTED.clock);
      const unpinned = runExporter(scratch, ["--bench-commit", scratch.head, "--catalog", catalogArg()], {}, "evidence-unpinned.json");
      const doc2 = expectGood(unpinned, "EV-4 unpinned clock");
      expect(Number.isNaN(Date.parse(String(doc2.published_at)))).toBe(false);
    });
  });

  // EV-5 falsified by: a constant bench_commit or a short SHA.
  it("EV-5 bench_commit equals scratch HEAD and the override wins", async () => {
    await check("EV-5 bench_commit rules", () => {
      const scratch = makeScratch();
      const plain = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--catalog", catalogArg()]);
      const doc = expectGood(plain, "EV-5 default commit");
      expect(doc.bench_commit).toBe(scratch.head);
      expect(String(doc.bench_commit)).toMatch(/^[0-9a-f]{40}$/);
      const overridden = runExporter(
        scratch,
        ["--clock", String(EXPECTED.clock), "--bench-commit", String(EXPECTED.bench_commit_override), "--catalog", catalogArg()],
        {},
        "evidence-override.json",
      );
      expect(expectGood(overridden, "EV-5 override").bench_commit).toBe(EXPECTED.bench_commit_override);
    });
  });

  // EV-6 falsified by: a missing dirty check, or a check that reads another repo.
  it("EV-6 dirty and staged trees exit 2 with no file; clean tree exits 0", async () => {
    await check("EV-6 dirty tree rule", () => {
      const scratch = makeScratch();
      const control = goodRun(scratch);
      expect(control.doc.revision).toBe(1);
      const tracked = join(scratch.repo, "docs/assets/data/benchmark.json");
      const original = readFileSync(tracked, "utf8");
      writeText(tracked, `${original}\n`);
      const dirty = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--catalog", catalogArg()], {}, "evidence-dirty.json");
      expect(dirty.status, "EV-6 dirty tree must exit 2").toBe(2);
      expect(existsSync(dirty.out)).toBe(false);
      git(scratch.repo, ["add", "docs/assets/data/benchmark.json"]);
      const staged = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--catalog", catalogArg()], {}, "evidence-staged.json");
      expect(staged.status, "EV-6 staged edit must exit 2").toBe(2);
      expect(existsSync(staged.out)).toBe(false);
      expect(`${dirty.stdout}${dirty.stderr} ${staged.stdout}${staged.stderr}`).not.toContain("export-evidence.py");
      git(scratch.repo, ["checkout", "--", "docs/assets/data/benchmark.json"]);
      git(scratch.repo, ["reset", "-q", "--hard", "HEAD"]);
    });
  });

  // ---------- FR-26 job-output rows (plan task 2.31) ----------

  // The six tracked paths the ingest rewrites before the export (FR-26).
  const INGEST_OUTPUTS = [
    "docs/assets/data/benchmark.json",
    "docs/assets/data/bugfix.json",
    "docs/assets/data/model-guide.json",
    "docs/assets/data/real-work.json",
    "docs/assets/data/tracks.json",
    "docs/index.html",
  ];

  // The seven --job-output paths of FR-26: the six ingest outputs plus the
  // exporter's own output, which the job overwrites on every publish day.
  const JOB_OUTPUT_PATHS = [...INGEST_OUTPUTS, "docs/assets/data/evidence.json"];

  function jobOutputArgs(paths: string[] = INGEST_OUTPUTS): string[] {
    return paths.flatMap((rel) => ["--job-output", rel]);
  }

  /** Create and commit the six listed paths, so a later edit is a tracked change. */
  function commitIngestOutputs(scratch: Scratch): string {
    for (const rel of INGEST_OUTPUTS) {
      const full = join(scratch.repo, rel);
      if (!existsSync(full)) writeText(full, "{}\n");
      git(scratch.repo, ["add", "--", rel]);
    }
    git(scratch.repo, ["commit", "-qm", "tracked ingest outputs"]);
    return git(scratch.repo, ["rev-parse", "HEAD"]);
  }

  /** Create and commit the seven listed paths, so a later edit is a tracked change. */
  function commitJobOutputs(scratch: Scratch): string {
    for (const rel of JOB_OUTPUT_PATHS) {
      const full = join(scratch.repo, rel);
      if (!existsSync(full)) writeText(full, "{}\n");
      git(scratch.repo, ["add", "--", rel]);
    }
    git(scratch.repo, ["commit", "-qm", "tracked job outputs"]);
    return git(scratch.repo, ["rev-parse", "HEAD"]);
  }

  function touchTracked(scratch: Scratch, rel: string): void {
    writeText(join(scratch.repo, rel), `${readFileSync(join(scratch.repo, rel), "utf8")}\n`);
  }

  function flagRun(scratch: Scratch, head: string, outName: string, paths: string[] = INGEST_OUTPUTS): RunResult {
    return runExporter(
      scratch,
      ["--clock", String(EXPECTED.clock), "--bench-commit", head, "--catalog", catalogArg(), ...jobOutputArgs(paths)],
      {},
      outName,
    );
  }

  // R-DT-1 falsified by: a flag that is read but ignored, or a false exit 2 on the log state.
  it("R-DT-1 a listed dirty tree passes with --job-output and writes the file", async () => {
    await check("R-DT-1 listed dirty tree is allowed", () => {
      const scratch = makeScratch();
      const head = commitJobOutputs(scratch);
      const control = flagRun(scratch, head, "evidence-rdt1-control.json", JOB_OUTPUT_PATHS);
      expect(control.status, `R-DT-1 clean tree with the flag must exit 0; stdout=${control.stdout} stderr=${control.stderr}`).toBe(0);
      expect(existsSync(control.out), "R-DT-1 control run must write the file").toBe(true);
      for (const rel of JOB_OUTPUT_PATHS) touchTracked(scratch, rel);
      const dirty = flagRun(scratch, head, "evidence-rdt1.json", JOB_OUTPUT_PATHS);
      expect(dirty.status, `R-DT-1 seven listed paths dirty must exit 0; stdout=${dirty.stdout} stderr=${dirty.stderr}`).toBe(0);
      expect(existsSync(dirty.out), "R-DT-1 listed dirty tree must write the evidence file").toBe(true);
      const doc = readJson(dirty.out);
      expect(Number.isInteger(doc.revision), "R-DT-1 written file must hold a revision").toBe(true);
    });
  });

  // R-DT-2 falsified by: a prefix match or an allow-all that ignores an unlisted path.
  it("R-DT-2 a listed dirty path plus an unlisted dirty path exits 2 with no file", async () => {
    await check("R-DT-2 unlisted dirty path is refused", () => {
      const scratch = makeScratch();
      const head = commitIngestOutputs(scratch);
      touchTracked(scratch, "docs/assets/data/benchmark.json");
      touchTracked(scratch, "docs/assets/data/review.json");
      const result = flagRun(scratch, head, "evidence-rdt2.json");
      expect(result.status, `R-DT-2 unlisted dirty path must exit 2; stdout=${result.stdout} stderr=${result.stderr}`).toBe(2);
      expect(`${result.stdout}${result.stderr}`, "R-DT-2 must report the dirty-tree reason, not an argument error")
        .toContain("dirty tree: the repository has uncommitted changes");
      expect(existsSync(result.out), "R-DT-2 must write no file").toBe(false);
    });
  });

  // R-DT-3 falsified by: a default allow that breaks the old rule without the flag.
  it("R-DT-3 no flag and one listed path dirty exits 2 and keeps EV-6", async () => {
    await check("R-DT-3 no flag keeps the old rule", () => {
      const scratch = makeScratch();
      commitIngestOutputs(scratch);
      touchTracked(scratch, "docs/assets/data/benchmark.json");
      const result = runExporter(
        scratch,
        ["--clock", String(EXPECTED.clock), "--catalog", catalogArg()],
        {},
        "evidence-rdt3.json",
      );
      expect(result.status, `R-DT-3 no flag must exit 2; stdout=${result.stdout} stderr=${result.stderr}`).toBe(2);
      expect(`${result.stdout}${result.stderr}`, "R-DT-3 must keep the dirty-tree message")
        .toContain("dirty tree: the repository has uncommitted changes");
      expect(existsSync(result.out), "R-DT-3 must write no file").toBe(false);
    });
  });

  // R-DT-4 falsified by: a check that reads only unstaged changes.
  it("R-DT-4 a staged listed change is allowed; a staged unlisted change exits 2", async () => {
    await check("R-DT-4 staged listed path is allowed", () => {
      const scratch = makeScratch();
      const head = commitIngestOutputs(scratch);
      touchTracked(scratch, "docs/assets/data/benchmark.json");
      git(scratch.repo, ["add", "--", "docs/assets/data/benchmark.json"]);
      const allowed = flagRun(scratch, head, "evidence-rdt4-allowed.json");
      expect(allowed.status, `R-DT-4 staged listed path must exit 0; stdout=${allowed.stdout} stderr=${allowed.stderr}`).toBe(0);
      expect(existsSync(allowed.out), "R-DT-4 staged listed path must write the file").toBe(true);
    });
    await check("R-DT-4 staged unlisted path is refused", () => {
      const scratch = makeScratch();
      const head = commitIngestOutputs(scratch);
      touchTracked(scratch, "docs/assets/data/review.json");
      git(scratch.repo, ["add", "--", "docs/assets/data/review.json"]);
      const refused = flagRun(scratch, head, "evidence-rdt4-refused.json");
      expect(refused.status, `R-DT-4 staged unlisted path must exit 2; stdout=${refused.stdout} stderr=${refused.stderr}`).toBe(2);
      expect(`${refused.stdout}${refused.stderr}`, "R-DT-4 staged unlisted path must report the dirty-tree reason")
        .toContain("dirty tree: the repository has uncommitted changes");
      expect(existsSync(refused.out), "R-DT-4 staged unlisted path must write no file").toBe(false);
    });
  });

  // ---------- review.json job-output rows (amendment A1, plan task 1.3) ----------
  // The exporter is unchanged by the track. These two cases pass at the base
  // commit and guard the rule that the job list of eight paths relies on.

  const REVIEW_JSON = "docs/assets/data/review.json";
  // The eight --job-output paths of the daily job: the seven of FR-26 and review.json.
  const EIGHT_JOB_OUTPUT_PATHS = [...JOB_OUTPUT_PATHS, REVIEW_JSON];

  // RJ-D1 falsified by: an exporter that refuses a changed tracked review.json
  // although the job lists it.
  it("RJ-D1 a changed review.json passes with the eight listed paths and writes the file", async () => {
    await check("RJ-D1 changed review.json is allowed when listed", () => {
      const scratch = makeScratch();
      const head = commitJobOutputs(scratch);
      touchTracked(scratch, REVIEW_JSON);
      expect(git(scratch.repo, ["status", "--porcelain"]), "RJ-D1: review.json must be the one tracked change")
        .toContain(REVIEW_JSON);
      const result = flagRun(scratch, head, "evidence-rjd1.json", EIGHT_JOB_OUTPUT_PATHS);
      expect(result.status, `RJ-D1 must exit 0; stdout=${result.stdout} stderr=${result.stderr}`).toBe(0);
      expect(existsSync(result.out), "RJ-D1 must write the evidence file").toBe(true);
      expect(`${result.stdout}${result.stderr}`, "RJ-D1 must give no dirty-tree text")
        .not.toContain("dirty tree");
    });
  });

  // RJ-D2 falsified by: an allow-all that ignores a tracked path outside the
  // list of eight, or a rule that treats review.json as a stand-in for it.
  it("RJ-D2 a changed review.json plus an unlisted tracked change exits 2 with no file", async () => {
    await check("RJ-D2 unlisted tracked path is refused beside review.json", () => {
      const scratch = makeScratch();
      commitJobOutputs(scratch);
      const unlisted = "docs/assets/data/rjd2-unlisted.json";
      writeText(join(scratch.repo, unlisted), "{}\n");
      git(scratch.repo, ["add", "--", unlisted]);
      git(scratch.repo, ["commit", "-qm", "track an unlisted path"]);
      const head = git(scratch.repo, ["rev-parse", "HEAD"]);
      touchTracked(scratch, REVIEW_JSON);
      touchTracked(scratch, unlisted);
      const result = flagRun(scratch, head, "evidence-rjd2.json", EIGHT_JOB_OUTPUT_PATHS);
      expect(result.status, `RJ-D2 must exit 2; stdout=${result.stdout} stderr=${result.stderr}`).toBe(2);
      expect(`${result.stdout}${result.stderr}`, "RJ-D2 must give the dirty-tree reason")
        .toContain("dirty tree: the repository has uncommitted changes");
      expect(existsSync(result.out), "RJ-D2 must write no file").toBe(false);
      // Control: with the unlisted path restored, the eight listed paths pass.
      git(scratch.repo, ["checkout", "--", unlisted]);
      const control = flagRun(scratch, head, "evidence-rjd2-control.json", EIGHT_JOB_OUTPUT_PATHS);
      expect(control.status, `RJ-D2 control must exit 0; stdout=${control.stdout} stderr=${control.stderr}`).toBe(0);
    });
  });


  // ---------- Phase 2e adversarial rows (plan task 2.38) ----------
  // Each row runs the real exporter in a scratch repository. A refused run
  // must exit 2 with the dirty-tree message and leave the output folder empty.

  const DIRTY_MSG = "dirty tree: the repository has uncommitted changes";

  function flagArgs(paths: string[]): string[] {
    return paths.flatMap((rel) => ["--job-output", rel]);
  }

  function advRun(scratch: Scratch, outName: string, paths: string[] = INGEST_OUTPUTS): RunResult {
    return runExporter(
      scratch,
      ["--clock", String(EXPECTED.clock), "--catalog", catalogArg(), ...flagArgs(paths)],
      {},
      outName,
    );
  }

  /** The dirty-tree refusal: exit 2, the message, and no file of any name. */
  function dirtyRefusal(result: RunResult, scratch: Scratch, label: string): void {
    expect(result.status, `${label}: must exit 2; stdout=${result.stdout} stderr=${result.stderr}`).toBe(2);
    expect(`${result.stdout}${result.stderr}`, `${label}: must keep the dirty-tree message`).toContain(DIRTY_MSG);
    expect(readdirSync(scratch.outDir), `${label}: must write nothing, also no temp file`).toEqual([]);
  }

  /** Commit the six listed paths and `rels`, so a later edit is a tracked change. */
  function commitPaths(scratch: Scratch, rels: string[]): void {
    for (const rel of [...INGEST_OUTPUTS, ...rels]) {
      const full = join(scratch.repo, rel);
      if (!existsSync(full)) writeText(full, "{}\n");
      git(scratch.repo, ["add", "--", rel]);
    }
    git(scratch.repo, ["commit", "-qm", "seed adversarial paths"]);
  }

  // ADV-DT-1 falsified by: a prefix match, a suffix match, a case fold, a
  // normalized comparison, or a tree value in the flag list.
  it("ADV-DT-1 a partial or normalized flag value allows nothing", async () => {
    await check("ADV-DT-1 partial path values are refused", () => {
      const scratch = makeScratch();
      commitIngestOutputs(scratch);
      touchTracked(scratch, "docs/index.html");
      const control = advRun(scratch, "evidence-advdt1-control.json");
      expect(control.status, `ADV-DT-1 control: the exact value must pass; stdout=${control.stdout} stderr=${control.stderr}`).toBe(0);
      const variants = [
        "docs/index", "docs/index.htm", "docs/index.htmlx", "index.html",
        "Docs/index.html", "docs/INDEX.HTML", "docs/index.html/", "./docs/index.html", "docs/./index.html",
        "docs//index.html", "docs/index.html ", " docs/index.html", "docs", "docs/", "", "*", "docs/*",
      ];
      const failures: string[] = [];
      // The control run left its file; a refused run must add no file to the folder.
      const before = readdirSync(scratch.outDir).sort().join("\n");
      variants.forEach((variant, at) => {
        const paths = INGEST_OUTPUTS.map((rel) => (rel === "docs/index.html" ? variant : rel));
        const result = advRun(scratch, `evidence-advdt1-${at}.json`, paths);
        const message = `${result.stdout}${result.stderr}`;
        if (result.status !== 2 || !message.includes(DIRTY_MSG) || readdirSync(scratch.outDir).sort().join("\n") !== before) {
          failures.push(`${JSON.stringify(variant)}: exit ${result.status}, message ${JSON.stringify(message)}`);
        }
      });
      expect(failures, "ADV-DT-1: each partial value must give exit 2 with the dirty-tree message and no file").toEqual([]);
      // Positive control after the loop: the tree is still dirty and the exact value still passes.
      const again = advRun(scratch, "evidence-advdt1-again.json");
      expect(again.status, "ADV-DT-1: the exact value must pass after the refused runs").toBe(0);
    });
  });

  // ADV-DT-2 falsified by: a rename check that reads one path only, or a
  // parser that drops the rename record.
  it("ADV-DT-2 a deleted listed path is allowed; a rename across the list is refused", async () => {
    await check("ADV-DT-2 deleted and staged-deleted listed paths are allowed", () => {
      const scratch = makeScratch();
      const head = commitIngestOutputs(scratch);
      rmSync(join(scratch.repo, "docs/index.html"));
      git(scratch.repo, ["rm", "-q", "--cached", "docs/assets/data/tracks.json"]);
      const result = runExporter(
        scratch,
        ["--clock", String(EXPECTED.clock), "--bench-commit", head, "--catalog", catalogArg(), ...flagArgs(INGEST_OUTPUTS)],
        {},
        "evidence-advdt2-deleted.json",
      );
      // The exact-path rule (FR-26) ignores each tracked change at a listed path.
      expect(result.status, `ADV-DT-2 deleted listed paths must pass; stdout=${result.stdout} stderr=${result.stderr}`).toBe(0);
      expect(existsSync(result.out), "ADV-DT-2 must write the file").toBe(true);
    });
    await check("ADV-DT-2 a staged rename from a listed path to an unlisted path is refused", () => {
      const scratch = makeScratch();
      commitIngestOutputs(scratch);
      git(scratch.repo, ["mv", "docs/index.html", "docs/elsewhere.html"]);
      dirtyRefusal(advRun(scratch, "evidence-advdt2-rename-out.json"), scratch, "ADV-DT-2 rename out");
    });
    await check("ADV-DT-2 a staged rename from an unlisted path onto a listed path is refused", () => {
      const scratch = makeScratch();
      commitPaths(scratch, ["docs/other.html"]);
      // HEAD loses the listed name, so git reports one rename record with an
      // unlisted source path and a listed target path.
      git(scratch.repo, ["rm", "-q", "docs/index.html"]);
      git(scratch.repo, ["commit", "-qm", "drop the listed name"]);
      git(scratch.repo, ["mv", "docs/other.html", "docs/index.html"]);
      const status = git(scratch.repo, ["status", "--porcelain"]);
      expect(status, "ADV-DT-2: the fixture must hold one rename record").toMatch(/^R  docs\/other\.html -> docs\/index\.html$/);
      dirtyRefusal(advRun(scratch, "evidence-advdt2-rename-in.json"), scratch, "ADV-DT-2 rename in");
    });
  });

  // ADV-DT-3 falsified by: a check that reads only one of the two status
  // columns, or only one change kind.
  it("ADV-DT-3 staged and unstaged mixes are decided by path", async () => {
    await check("ADV-DT-3 status mixes", () => {
      const listed = "docs/index.html";
      const unlisted = "docs/assets/data/review.json";
      const rows: { name: string; setup: (scratch: Scratch) => void; exit: 0 | 2 }[] = [
        { name: "control: one listed path modified", setup: (s) => touchTracked(s, listed), exit: 0 },
        { name: "listed path staged then modified again", setup: (s) => { touchTracked(s, listed); git(s.repo, ["add", "--", listed]); touchTracked(s, listed); }, exit: 0 },
        { name: "unlisted path staged then modified again", setup: (s) => { touchTracked(s, unlisted); git(s.repo, ["add", "--", unlisted]); touchTracked(s, unlisted); }, exit: 2 },
        { name: "listed staged plus unlisted unstaged", setup: (s) => { touchTracked(s, listed); git(s.repo, ["add", "--", listed]); touchTracked(s, unlisted); }, exit: 2 },
        { name: "unlisted staged plus listed unstaged", setup: (s) => { touchTracked(s, unlisted); git(s.repo, ["add", "--", unlisted]); touchTracked(s, listed); }, exit: 2 },
        { name: "staged new file in an unlisted path", setup: (s) => { writeText(join(s.repo, "docs/new.json"), "{}\n"); git(s.repo, ["add", "--", "docs/new.json"]); }, exit: 2 },
        { name: "staged deletion of an unlisted path", setup: (s) => git(s.repo, ["rm", "-q", "--", unlisted]), exit: 2 },
        { name: "unstaged deletion of an unlisted path", setup: (s) => rmSync(join(s.repo, unlisted)), exit: 2 },
        { name: "intent-to-add file in an unlisted path", setup: (s) => { writeText(join(s.repo, "docs/new.json"), "{}\n"); git(s.repo, ["add", "-N", "--", "docs/new.json"]); }, exit: 2 },
        { name: "all six paths modified and staged", setup: (s) => { for (const rel of INGEST_OUTPUTS) touchTracked(s, rel); git(s.repo, ["add", "--", ...INGEST_OUTPUTS]); }, exit: 0 },
        { name: "listed path replaced by a symlink", setup: (s) => { rmSync(join(s.repo, listed)); symlinkSync("assets/data/benchmark.json", join(s.repo, listed)); }, exit: 0 },
        { name: "unlisted path replaced by a symlink", setup: (s) => { rmSync(join(s.repo, unlisted)); symlinkSync("benchmark.json", join(s.repo, unlisted)); }, exit: 2 },
      ];
      const failures: string[] = [];
      rows.forEach((row, at) => {
        const scratch = makeScratch();
        try {
          commitIngestOutputs(scratch);
          row.setup(scratch);
          const result = advRun(scratch, `evidence-advdt3-${at}.json`);
          const message = `${result.stdout}${result.stderr}`;
          const files = result.status === 0
            ? existsSync(result.out)
            : readdirSync(scratch.outDir).length === 0 && message.includes(DIRTY_MSG);
          if (result.status !== row.exit || !files) {
            failures.push(`${row.name}: exit ${result.status}, expected ${row.exit}; ${JSON.stringify(message)}`);
          }
        } finally {
          rmSync(scratch.root, { recursive: true, force: true });
        }
      });
      expect(failures, "ADV-DT-3: each mix must follow its path").toEqual([]);
    });
  });

  // ADV-DT-4 falsified by: a list that lets a sibling tree pass, or a check
  // that forgets the exporter's own output file.
  // clean_tree_measure_20261213 FR-1 removes measure/notes.json from this list;
  // CT-1 covers a dirty tracked file under measure/.
  it("ADV-DT-4 one unlisted tracked path beside six listed paths gives exit 2", async () => {
    await check("ADV-DT-4 unlisted trees are refused", () => {
      const unlistedPaths = [
        "harness/notes.json", "reports/notes.json", "docs/models/x.html",
        "docs/assets/data/evidence.json", "docs/assets/data/review.json", "README.md", ".gitignore",
      ];
      const failures: string[] = [];
      unlistedPaths.forEach((rel, at) => {
        const scratch = makeScratch();
        try {
          commitPaths(scratch, [rel]);
          for (const output of INGEST_OUTPUTS) touchTracked(scratch, output);
          touchTracked(scratch, rel);
          const result = advRun(scratch, `evidence-advdt4-${at}.json`);
          const message = `${result.stdout}${result.stderr}`;
          if (result.status !== 2 || !message.includes(DIRTY_MSG) || readdirSync(scratch.outDir).length !== 0) {
            failures.push(`${rel}: exit ${result.status}; ${JSON.stringify(message)}`);
          }
          // Positive control: restore the one unlisted path, keep the six listed paths dirty.
          git(scratch.repo, ["checkout", "--", rel]);
          const control = advRun(scratch, `evidence-advdt4-control-${at}.json`);
          if (control.status !== 0) failures.push(`${rel}: control after restore exited ${control.status}`);
        } finally {
          rmSync(scratch.root, { recursive: true, force: true });
        }
      });
      expect(failures, "ADV-DT-4: each unlisted tracked path must give exit 2, and its restore must give exit 0").toEqual([]);
    });
  });

  // ADV-DT-5 falsified by: an empty value that allows every path, a repeated
  // flag that drops the earlier values, or a missing value that passes.
  it("ADV-DT-5 an empty value allows nothing and a repeated flag keeps every value", async () => {
    await check("ADV-DT-5 empty and repeated values", () => {
      const scratch = makeScratch();
      commitIngestOutputs(scratch);
      touchTracked(scratch, "docs/index.html");
      dirtyRefusal(advRun(scratch, "evidence-advdt5-empty.json", [""]), scratch, "ADV-DT-5 empty value");
      dirtyRefusal(advRun(scratch, "evidence-advdt5-tree.json", ["docs"]), scratch, "ADV-DT-5 tree value");
      dirtyRefusal(advRun(scratch, "evidence-advdt5-space.json", [" "]), scratch, "ADV-DT-5 blank value");
      const repeated = advRun(scratch, "evidence-advdt5-repeated.json", [...INGEST_OUTPUTS, ...INGEST_OUTPUTS]);
      expect(repeated.status, `ADV-DT-5 repeated flag must pass; stdout=${repeated.stdout} stderr=${repeated.stderr}`).toBe(0);
      const withEmpty = advRun(scratch, "evidence-advdt5-with-empty.json", [...INGEST_OUTPUTS, ""]);
      expect(withEmpty.status, `ADV-DT-5 an empty value beside the six must pass; stdout=${withEmpty.stdout} stderr=${withEmpty.stderr}`).toBe(0);
      for (const name of readdirSync(scratch.outDir)) rmSync(join(scratch.outDir, name));
      const missing = runExporter(
        scratch,
        ["--clock", String(EXPECTED.clock), "--catalog", catalogArg(), ...flagArgs(INGEST_OUTPUTS), "--job-output"],
        {},
        "evidence-advdt5-missing.json",
      );
      expect(missing.status, `ADV-DT-5 a flag without a value must exit 2; stdout=${missing.stdout} stderr=${missing.stderr}`).toBe(2);
      expect(readdirSync(scratch.outDir), "ADV-DT-5 a flag without a value must write nothing").toEqual([]);
    });
  });

  // ADV-DT-6 falsified by: an absolute value or a parent-directory value that
  // reaches the allowed set.
  it("ADV-DT-6 an absolute value and a parent-directory value exit 2 with no file", async () => {
    await check("ADV-DT-6 unsafe values are refused before the export", () => {
      const scratch = makeScratch();
      commitIngestOutputs(scratch);
      touchTracked(scratch, "docs/index.html");
      const values = [join(scratch.repo, "docs/index.html"), "/docs/index.html", "docs/../docs/index.html", "../docs/index.html", "docs/..", ".."];
      // The value check is independent of the tree: each unsafe value is the only value.
      for (const value of values) {
        const cleanTree = advRun(scratch, "evidence-advdt6-clean.json", [value]);
        expect(cleanTree.status, `ADV-DT-6 ${value} on a clean tree: must exit 2; stdout=${cleanTree.stdout} stderr=${cleanTree.stderr}`).toBe(2);
        expect(cleanTree.stderr, `ADV-DT-6 ${value} on a clean tree: the message must name the flag`).toContain("--job-output");
        expect(readdirSync(scratch.outDir), `ADV-DT-6 ${value} on a clean tree: must write nothing`).toEqual([]);
      }
      touchTracked(scratch, "docs/index.html");
      for (const value of values) {
        const result = advRun(scratch, "evidence-advdt6-dirty.json", [value]);
        expect(result.status, `ADV-DT-6 ${value} on a dirty tree: must exit 2; stdout=${result.stdout} stderr=${result.stderr}`).toBe(2);
        expect(readdirSync(scratch.outDir), `ADV-DT-6 ${value} on a dirty tree: must write nothing`).toEqual([]);
      }
      const control = advRun(scratch, "evidence-advdt6-control.json");
      expect(control.status, "ADV-DT-6 control: the safe values must pass on the same tree").toBe(0);
    });
  });

  // ADV-DT-6b falsified by: a substring ".." check that rejects a name like
  // "a..b.json", or a segment check that accepts "docs/../x".
  it("ADV-DT-6b a double-dot inside a name is allowed and a double-dot segment exits 2", async () => {
    await check("ADV-DT-6b double-dot segment rule", () => {
      const scratch = makeScratch();
      const inner = "docs/a..b.json";
      commitPaths(scratch, [inner]);
      touchTracked(scratch, inner);
      touchTracked(scratch, "docs/index.html");
      const allowed = advRun(scratch, "evidence-advdt6b-allowed.json", [...INGEST_OUTPUTS, inner]);
      expect(allowed.status, `ADV-DT-6b ${inner}: must exit 0; stdout=${allowed.stdout} stderr=${allowed.stderr}`).toBe(0);
      expect(existsSync(allowed.out), `ADV-DT-6b ${inner}: must write the evidence file`).toBe(true);
      for (const value of ["docs/../x", "docs/..", "..", "../x"]) {
        const refused = advRun(scratch, "evidence-advdt6b-refused.json", [value]);
        expect(refused.status, `ADV-DT-6b ${value}: must exit 2; stdout=${refused.stdout} stderr=${refused.stderr}`).toBe(2);
        expect(refused.stderr, `ADV-DT-6b ${value}: the message must name the flag`).toContain("--job-output");
        expect(existsSync(refused.out), `ADV-DT-6b ${value}: must write no evidence file`).toBe(false);
      }
    });
  });

  // ADV-DT-7 falsified by: a quoted-path parser, a split on " -> ", or a
  // byte decoder that changes a name.
  it("ADV-DT-7 a dirty path with a space, a quote, or a non-ASCII byte is decided by its exact name", async () => {
    await check("ADV-DT-7 odd path names", () => {
      const names = [
        "docs/a b.json", "docs/a\"b.json", "docs/é.json", "docs/a\tb.json", "docs/a\nb.json",
        "docs/a -> b.json", "docs/a\\b.json", " docs/lead.json", "docs/\\u00e9.json", "docs/?.json",
      ];
      const failures: string[] = [];
      names.forEach((rel, at) => {
        const scratch = makeScratch();
        try {
          commitPaths(scratch, [rel]);
          touchTracked(scratch, rel);
          touchTracked(scratch, "docs/index.html");
          const refused = advRun(scratch, `evidence-advdt7-refused-${at}.json`);
          const refusedMessage = `${refused.stdout}${refused.stderr}`;
          if (refused.status !== 2 || !refusedMessage.includes(DIRTY_MSG) || readdirSync(scratch.outDir).length !== 0) {
            failures.push(`${JSON.stringify(rel)} unlisted: exit ${refused.status}; ${JSON.stringify(refusedMessage)}`);
          }
          const listed = advRun(scratch, `evidence-advdt7-listed-${at}.json`, [...INGEST_OUTPUTS, rel]);
          if (listed.status !== 0 || !existsSync(listed.out)) {
            failures.push(`${JSON.stringify(rel)} listed: exit ${listed.status}; ${JSON.stringify(`${listed.stdout}${listed.stderr}`)}`);
          }
        } finally {
          rmSync(scratch.root, { recursive: true, force: true });
        }
      });
      expect(failures, "ADV-DT-7: each odd name must be refused when unlisted and accepted when listed").toEqual([]);
    });
  });

  // ADV-DT-8 falsified by: a default allow that makes the flag optional.
  it("ADV-DT-8 no flag keeps exit 2 on the six-file log state", async () => {
    await check("ADV-DT-8 no flag on the log state", () => {
      const scratch = makeScratch();
      commitIngestOutputs(scratch);
      for (const output of INGEST_OUTPUTS) touchTracked(scratch, output);
      const result = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--catalog", catalogArg()], {}, "evidence-advdt8.json");
      dirtyRefusal(result, scratch, "ADV-DT-8 no flag");
      const withFlag = advRun(scratch, "evidence-advdt8-flag.json");
      expect(withFlag.status, "ADV-DT-8 control: the same tree with the flag must pass").toBe(0);
    });
  });

  // ADV-DT-9 falsified by: a parser that stops or crashes on an unmerged
  // record, or that hides an unmerged unlisted path.
  it("ADV-DT-9 an unmerged unlisted path gives exit 2; an unmerged listed path follows the exact-path rule", async () => {
    const conflict = (scratch: Scratch, rel: string): void => {
      writeText(join(scratch.repo, rel), "base\n");
      git(scratch.repo, ["add", "--", rel]);
      git(scratch.repo, ["commit", "-qm", "conflict base"]);
      const base = git(scratch.repo, ["rev-parse", "HEAD"]);
      git(scratch.repo, ["checkout", "-q", "-b", "side", base]);
      writeText(join(scratch.repo, rel), "side\n");
      git(scratch.repo, ["commit", "-qam", "side edit"]);
      git(scratch.repo, ["checkout", "-q", "-"]);
      writeText(join(scratch.repo, rel), "main\n");
      git(scratch.repo, ["commit", "-qam", "main edit"]);
      const merge = spawnSync("git", ["merge", "side"], { cwd: scratch.repo, env: scratchGitEnv(scratch.repo), encoding: "utf8" });
      if (merge.status === 0) throw new Error(`ADV-DT-9: the merge of ${rel} must conflict`);
      const status = git(scratch.repo, ["status", "--porcelain", "--", rel]);
      if (!status.startsWith("UU")) throw new Error(`ADV-DT-9: ${rel} must be unmerged; status ${JSON.stringify(status)}`);
    };
    await check("ADV-DT-9 unmerged unlisted path is refused", () => {
      const scratch = makeScratch();
      commitIngestOutputs(scratch);
      conflict(scratch, "docs/other.html");
      dirtyRefusal(advRun(scratch, "evidence-advdt9-unlisted.json"), scratch, "ADV-DT-9 unmerged unlisted");
    });
    await check("ADV-DT-9 unmerged listed path does not break the status read", () => {
      const scratch = makeScratch();
      commitIngestOutputs(scratch);
      conflict(scratch, "docs/index.html");
      const result = advRun(scratch, "evidence-advdt9-listed.json");
      expect(`${result.stdout}${result.stderr}`, "ADV-DT-9: the status read must not fail").not.toContain("git status failed");
      // FR-26 ignores a tracked change when its path is exactly one of the given paths.
      expect(result.status, `ADV-DT-9 unmerged listed path must pass; stdout=${result.stdout} stderr=${result.stderr}`).toBe(0);
    });
  });

  // ADV-DT-10 pins the exporter half of the two-day state: the exporter's own
  // output file is not a listed path, so a modified evidence.json gives exit 2.
  it("ADV-DT-10 a modified evidence.json beside six listed paths gives exit 2", async () => {
    await check("ADV-DT-10 modified evidence.json is refused", () => {
      const scratch = makeScratch();
      commitPaths(scratch, ["docs/assets/data/evidence.json"]);
      for (const output of INGEST_OUTPUTS) touchTracked(scratch, output);
      writeText(join(scratch.repo, "docs/assets/data/evidence.json"), "{\"revision\": 2}\n");
      dirtyRefusal(advRun(scratch, "evidence-advdt10.json"), scratch, "ADV-DT-10 modified evidence.json");
      git(scratch.repo, ["checkout", "--", "docs/assets/data/evidence.json"]);
      const control = advRun(scratch, "evidence-advdt10-control.json");
      expect(control.status, "ADV-DT-10 control: the tree with evidence.json clean must pass").toBe(0);
    });
  });

  // ---------- Phase 2e adversarial rows, second round (ADV-DT-16 to ADV-DT-22) ----------
  // The seventh path is the exporter's own output. FR-26 lets the job leave it
  // dirty, so the exporter reads it as the previous revision. These rows attack
  // that seventh path in the states a working tree can hold.

  /** Run the exporter with its output inside the repository, as the job does. */
  function advRunInRepo(scratch: Scratch, outRel: string, paths: string[] = JOB_OUTPUT_PATHS): RunResult {
    const out = join(scratch.repo, outRel);
    const res = spawnSync("python3", ["harness/export-evidence.py", "--out", out,
      "--clock", String(EXPECTED.clock), "--catalog", catalogArg(), ...flagArgs(paths)], {
      cwd: scratch.repo, env: childEnv(scratch), encoding: "utf8", timeout: 120_000,
    });
    return { status: res.status, stdout: String(res.stdout ?? ""), stderr: String(res.stderr ?? ""), out };
  }

  const SEVENTH = "docs/assets/data/evidence.json";

  // ADV-DT-16 falsified by: a list that allows a path because another listed
  // path is present, or a list that treats one listed path as the whole list.
  it("ADV-DT-16 one listed path does not stand for the others", async () => {
    await check("ADV-DT-16 the seven-path list is exact", () => {
      const onlySeventh = makeScratch();
      commitJobOutputs(onlySeventh);
      touchTracked(onlySeventh, "docs/assets/data/benchmark.json");
      dirtyRefusal(advRun(onlySeventh, "evidence-advdt16a.json", [SEVENTH]), onlySeventh, "ADV-DT-16 seventh only");

      const onlySix = makeScratch();
      commitJobOutputs(onlySix);
      touchTracked(onlySix, SEVENTH);
      dirtyRefusal(advRun(onlySix, "evidence-advdt16b.json", INGEST_OUTPUTS), onlySix, "ADV-DT-16 six only");

      const all = makeScratch();
      commitJobOutputs(all);
      for (const rel of JOB_OUTPUT_PATHS) touchTracked(all, rel);
      const ok = advRun(all, "evidence-advdt16c.json", JOB_OUTPUT_PATHS);
      expect(ok.status, `ADV-DT-16 control: the seven listed paths must pass; stdout=${ok.stdout} stderr=${ok.stderr}`).toBe(0);
      expect(existsSync(ok.out), "ADV-DT-16 control: the file must be written").toBe(true);
    });
  });

  // ADV-DT-17 falsified by: a status read that sees only one column, or one
  // that loses the listed path in a staged deletion.
  it("ADV-DT-17 the seventh path passes in every tracked state", async () => {
    await check("ADV-DT-17 the seventh path in every tracked state", () => {
      const states: Array<{ name: string; prepare: (s: Scratch) => void }> = [
        { name: "unstaged", prepare: (s) => { touchTracked(s, SEVENTH); } },
        { name: "staged", prepare: (s) => { touchTracked(s, SEVENTH); git(s.repo, ["add", "--", SEVENTH]); } },
        { name: "staged and modified again", prepare: (s) => {
          touchTracked(s, SEVENTH); git(s.repo, ["add", "--", SEVENTH]); touchTracked(s, SEVENTH);
        } },
        { name: "staged deletion", prepare: (s) => { git(s.repo, ["rm", "-q", "--", SEVENTH]); } },
        { name: "deleted from the work tree", prepare: (s) => { rmSync(join(s.repo, SEVENTH)); } },
      ];
      for (const state of states) {
        const scratch = makeScratch();
        commitJobOutputs(scratch);
        state.prepare(scratch);
        const result = advRun(scratch, `evidence-advdt17-${state.name.replace(/\s+/g, "-")}.json`, JOB_OUTPUT_PATHS);
        expect(result.status, `ADV-DT-17 ${state.name}: must exit 0; stdout=${result.stdout} stderr=${result.stderr}`).toBe(0);
        expect(existsSync(result.out), `ADV-DT-17 ${state.name}: must write the file`).toBe(true);
        const doc = readJson(result.out);
        expect(Number.isInteger(doc.revision) && doc.revision >= 1,
          `ADV-DT-17 ${state.name}: the written revision must be a whole number of at least 1`).toBe(true);
      }
    });
  });

  // ADV-DT-18 falsified by: a write that follows the link, so the file outside
  // the repository ends up holding the evidence document.
  it("ADV-DT-18 a symlinked seventh path is not written through", async () => {
    await check("ADV-DT-18 a symlink at the seventh path", () => {
      const scratch = makeScratch();
      commitJobOutputs(scratch);
      const target = join(scratch.root, "outside-target.json");
      const bytes = "{\"schema\":\"bench-evidence/1\",\"revision\":5}\n";
      writeText(target, bytes);
      rmSync(join(scratch.repo, SEVENTH));
      symlinkSync(target, join(scratch.repo, SEVENTH));
      const result = advRunInRepo(scratch, SEVENTH);
      expect(result.status, `ADV-DT-18: must exit 0; stdout=${result.stdout} stderr=${result.stderr}`).toBe(0);
      expect(readFileSync(target, "utf8"), "ADV-DT-18: the link target must keep its bytes").toBe(bytes);
      const doc = readJson(join(scratch.repo, SEVENTH));
      expect(Object.keys(doc).sort(), "ADV-DT-18: the seventh path must hold the new document, not the link target")
        .toEqual([...TOP_KEYS].sort());
    });
  });

  // ADV-DT-19 falsified by: a traceback, or a temp file left in the tree.
  it("ADV-DT-19 a directory at the seventh path is refused and leaves no temp file", async () => {
    await check("ADV-DT-19 a directory at the seventh path", () => {
      const scratch = makeScratch();
      commitJobOutputs(scratch);
      rmSync(join(scratch.repo, SEVENTH));
      mkdirSync(join(scratch.repo, SEVENTH), { recursive: true });
      const result = advRunInRepo(scratch, SEVENTH);
      expect(result.status, `ADV-DT-19: must exit 2; stdout=${result.stdout} stderr=${result.stderr}`).toBe(2);
      expect(`${result.stdout}${result.stderr}`, "ADV-DT-19: the message must name the write failure")
        .toContain("out: cannot write file");
      expect(`${result.stdout}${result.stderr}`, "ADV-DT-19: no traceback may reach the caller")
        .not.toContain("Traceback");
      const left = readdirSync(join(scratch.repo, "docs/assets/data")).filter((name) => name.startsWith(".evidence-"));
      expect(left, "ADV-DT-19: no temp file may stay in the tree").toEqual([]);
    });
  });

  // ADV-DT-20 falsified by: an export that stages a path, or that leaves the
  // index in another state than it found it.
  it("ADV-DT-20 an untracked copy at the seventh path writes a valid file and changes no index state", async () => {
    await check("ADV-DT-20 an untracked copy at the seventh path", () => {
      const scratch = makeScratch();
      commitJobOutputs(scratch);
      git(scratch.repo, ["rm", "-q", "--cached", "--", SEVENTH]);
      writeText(join(scratch.repo, SEVENTH), "{\"schema\":\"bench-evidence/1\",\"revision\":7}\n");
      const before = git(scratch.repo, ["status", "--porcelain"]);
      const result = advRunInRepo(scratch, SEVENTH);
      expect(result.status, `ADV-DT-20: must exit 0; stdout=${result.stdout} stderr=${result.stderr}`).toBe(0);
      const doc = readJson(join(scratch.repo, SEVENTH));
      expect(Object.keys(doc).sort(), "ADV-DT-20: the written file must hold the FR-1 keys").toEqual([...TOP_KEYS].sort());
      expect(Number.isInteger(doc.revision) && doc.revision >= 1, "ADV-DT-20: the revision must be a whole number").toBe(true);
      const after = git(scratch.repo, ["status", "--porcelain"]);
      expect(after, "ADV-DT-20: the export must not change the index or the tracked state").toBe(before);
    });
  });

  // ADV-DT-22 pins the revision rule of the working-tree read: a stored whole
  // number decides the next revision, and a stored document with no revision
  // starts the chain at 1.
  it("ADV-DT-22 the working-tree previous file decides the revision", async () => {
    await check("ADV-DT-22 the revision of the working-tree previous file", () => {
      const base = readJson(previousArg());
      const scratch = makeScratch();
      commitJobOutputs(scratch);
      writeJson(join(scratch.repo, SEVENTH), { ...base, revision: 7 });
      const first = advRunInRepo(scratch, SEVENTH);
      expect(first.status, `ADV-DT-22: must exit 0; stdout=${first.stdout} stderr=${first.stderr}`).toBe(0);
      expect(readJson(first.out).revision, "ADV-DT-22: the revision must rise by 1 from the stored one").toBe(8);

      const fresh = makeScratch();
      commitJobOutputs(fresh);
      rmSync(join(fresh.repo, SEVENTH));
      const second = advRunInRepo(fresh, SEVENTH);
      expect(second.status, `ADV-DT-22: with no previous file the export must exit 0; stdout=${second.stdout} stderr=${second.stderr}`).toBe(0);
      expect(readJson(second.out).revision, "ADV-DT-22: with no previous file the revision must be 1").toBe(1);
    });
  });

  // ADV-DT-29 pins the exit 3 meaning of FR-26: a listed path must not turn a
  // no-content-change day into a new revision.
  it("ADV-DT-29 a dirty listed seventh path keeps the exit 3 meaning", async () => {
    await check("ADV-DT-29 the exit 3 meaning with a dirty listed path", () => {
      const scratch = makeScratch();
      commitJobOutputs(scratch);
      const first = advRunInRepo(scratch, SEVENTH);
      expect(first.status, `ADV-DT-29: the first export must exit 0; stdout=${first.stdout} stderr=${first.stderr}`).toBe(0);
      const bytes = readFileSync(join(scratch.repo, SEVENTH), "utf8");
      const status = git(scratch.repo, ["status", "--porcelain", "--", SEVENTH]);
      expect(status.includes(SEVENTH), `ADV-DT-29: the seventh path must be dirty after the first export; status ${JSON.stringify(status)}`).toBe(true);
      const second = advRunInRepo(scratch, SEVENTH);
      expect(second.status, `ADV-DT-29: the second export must exit 3; stdout=${second.stdout} stderr=${second.stderr}`).toBe(3);
      expect(`${second.stdout}${second.stderr}`, "ADV-DT-29: the reason must name the no-change").toContain("no content change");
      expect(readFileSync(join(scratch.repo, SEVENTH), "utf8"), "ADV-DT-29: the exit 3 run must write nothing").toBe(bytes);
    });
  });

  // ---------- clean_tree_measure_20261213 Phase 1: CT-1 to CT-9 ----------
  // Each case runs the real exporter in a scratch repo in both branches of
  // check_clean_tree: without --job-output, and with one clean --job-output
  // path (docs/index.html) that is not the dirty path.

  function bothBranchRuns(scratch: Scratch, slug: string): Array<{ branch: string; result: RunResult }> {
    return [
      {
        branch: "no --job-output",
        result: runExporter(
          scratch,
          ["--clock", String(EXPECTED.clock), "--catalog", catalogArg()],
          {},
          `evidence-${slug}-none.json`,
        ),
      },
      {
        branch: "one --job-output",
        result: advRun(scratch, `evidence-${slug}-flag.json`, ["docs/index.html"]),
      },
    ];
  }

  function acceptProblem(result: RunResult): string | null {
    if (result.status !== 0 || !existsSync(result.out)) {
      return `exit ${result.status}, file written ${existsSync(result.out)}; ${JSON.stringify(`${result.stdout}${result.stderr}`)}`;
    }
    return null;
  }

  function refusalProblem(result: RunResult, scratch: Scratch): string | null {
    const message = `${result.stdout}${result.stderr}`;
    const left = readdirSync(scratch.outDir);
    if (result.status !== 2 || !message.includes(DIRTY_MSG) || left.length !== 0) {
      return `exit ${result.status}, files ${JSON.stringify(left)}; ${JSON.stringify(message)}`;
    }
    return null;
  }

  // CT-1 falsified by: an exact-path list only, or a prefix check that misses
  // measure/ files.
  it("CT-1 a dirty tracked measure/tech-debt.md is ignored in both branches", async () => {
    await check("CT-1 dirty tracked measure/tech-debt.md passes in both branches", () => {
      const scratch = makeScratch();
      commitPaths(scratch, ["measure/tech-debt.md"]);
      touchTracked(scratch, "measure/tech-debt.md");
      expect(git(scratch.repo, ["status", "--porcelain"]), "CT-1: only measure/tech-debt.md is dirty")
        .toContain("measure/tech-debt.md");
      const failures: string[] = [];
      for (const { branch, result } of bothBranchRuns(scratch, "ct1")) {
        const problem = acceptProblem(result);
        if (problem) failures.push(`${branch}: ${problem}`);
      }
      expect(failures, "CT-1: a dirty tracked measure/ file must exit 0 and write the file in both branches").toEqual([]);
    });
  });

  // CT-2 falsified by: an ignore rule that covers edits only, or a branch
  // that refuses a new file under measure/. The ?? state already exits 0 at
  // HEAD (export-evidence.py skips ?? in both branches), so CT-2 also covers
  // the staged new-file state (A), which is absent from HEAD and exits 2 at
  // HEAD in both branches.
  it("CT-2 an untracked or newly staged file under measure/ is ignored in both branches", async () => {
    await check("CT-2 untracked and newly staged measure/ files pass in both branches", () => {
      const failures: string[] = [];
      const untracked = makeScratch();
      writeText(join(untracked.repo, "measure/tracks/x/plan.md"), "# Plan\n");
      expect(git(untracked.repo, ["status", "--porcelain"]), "CT-2: the new file must be untracked")
        .toBe("?? measure/");
      for (const { branch, result } of bothBranchRuns(untracked, "ct2-untracked")) {
        const problem = acceptProblem(result);
        if (problem) failures.push(`untracked ${branch}: ${problem}`);
      }

      const staged = makeScratch();
      writeText(join(staged.repo, "measure/tracks/x/plan.md"), "# Plan\n");
      git(staged.repo, ["add", "--", "measure/tracks/x/plan.md"]);
      expect(git(staged.repo, ["status", "--porcelain"]), "CT-2: the new file must be staged")
        .toContain("measure/tracks/x/plan.md");
      for (const { branch, result } of bothBranchRuns(staged, "ct2-staged")) {
        const problem = acceptProblem(result);
        if (problem) failures.push(`staged-new ${branch}: ${problem}`);
      }
      expect(failures, "CT-2: untracked and newly staged measure/ files must exit 0 in both branches").toEqual([]);
    });
  });

  // CT-3 falsified by: an allow-all that ignores dirty paths outside measure/.
  it("CT-3 a dirty tracked harness/ file exits 2 in both branches", async () => {
    await check("CT-3 dirty tracked harness/ file is refused in both branches", () => {
      const scratch = makeScratch();
      commitPaths(scratch, ["harness/notes.txt"]);
      touchTracked(scratch, "harness/notes.txt");
      const failures: string[] = [];
      for (const { branch, result } of bothBranchRuns(scratch, "ct3")) {
        const problem = refusalProblem(result, scratch);
        if (problem) failures.push(`${branch}: ${problem}`);
      }
      expect(failures, "CT-3: a dirty harness/ file must exit 2 with the dirty-tree reason and no file").toEqual([]);
    });
  });

  // CT-4 falsified by: a rule that stops at the first measure/ entry and
  // skips the remaining dirty paths.
  it("CT-4 a dirty docs/ file beside a dirty measure/ file exits 2 in both branches", async () => {
    await check("CT-4 dirty docs/ file beside dirty measure/ file is refused", () => {
      const scratch = makeScratch();
      commitPaths(scratch, ["docs/guide.md", "measure/tech-debt.md"]);
      touchTracked(scratch, "measure/tech-debt.md");
      touchTracked(scratch, "docs/guide.md");
      const status = git(scratch.repo, ["status", "--porcelain"]);
      expect(status, "CT-4: both paths must be dirty").toContain("docs/guide.md");
      expect(status, "CT-4: both paths must be dirty").toContain("measure/tech-debt.md");
      const failures: string[] = [];
      for (const { branch, result } of bothBranchRuns(scratch, "ct4")) {
        const problem = refusalProblem(result, scratch);
        if (problem) failures.push(`${branch}: ${problem}`);
      }
      expect(failures, "CT-4: a dirty docs/ file beside a dirty measure/ file must exit 2").toEqual([]);
    });
  });

  // CT-5 falsified by: a bare "measure" prefix match, or a substring match
  // for "measure/" at any depth.
  it("CT-5 look-alike paths measure-x/a, measures/a, and docs/measure/a exit 2 in both branches", async () => {
    await check("CT-5 look-alike paths are refused in both branches", () => {
      const lookAlikes = ["measure-x/a", "measures/a", "docs/measure/a"];
      const failures: string[] = [];
      for (const rel of lookAlikes) {
        const scratch = makeScratch();
        commitPaths(scratch, [rel]);
        touchTracked(scratch, rel);
        for (const { branch, result } of bothBranchRuns(scratch, `ct5-${rel.replace(/\//g, "-")}`)) {
          const problem = refusalProblem(result, scratch);
          if (problem) failures.push(`${rel} ${branch}: ${problem}`);
        }
      }
      expect(failures, "CT-5: each look-alike path must exit 2 with the dirty-tree reason and no file").toEqual([]);
    });
  });

  // CT-6 falsified by: an ignore rule that reads one path of a rename, or a
  // status parser that drops the rename record.
  it("CT-6 a staged rename inside measure/ is ignored in both branches", async () => {
    await check("CT-6 staged rename inside measure/ passes in both branches", () => {
      const scratch = makeScratch();
      commitPaths(scratch, ["measure/old-plan.md"]);
      git(scratch.repo, ["mv", "measure/old-plan.md", "measure/new-plan.md"]);
      expect(git(scratch.repo, ["status", "--porcelain"]), "CT-6: the fixture must hold one rename record")
        .toBe("R  measure/old-plan.md -> measure/new-plan.md");
      const failures: string[] = [];
      for (const { branch, result } of bothBranchRuns(scratch, "ct6")) {
        const problem = acceptProblem(result);
        if (problem) failures.push(`${branch}: ${problem}`);
      }
      expect(failures, "CT-6: a rename inside measure/ must exit 0 and write the file in both branches").toEqual([]);
    });
  });

  // CT-7 falsified by: a rename rule that checks the destination path only.
  it("CT-7 a staged rename from harness/x into measure/x exits 2 in both branches", async () => {
    await check("CT-7 staged rename from harness/ into measure/ is refused", () => {
      const scratch = makeScratch();
      commitPaths(scratch, ["harness/x"]);
      mkdirSync(join(scratch.repo, "measure"), { recursive: true });
      git(scratch.repo, ["mv", "harness/x", "measure/x"]);
      expect(git(scratch.repo, ["status", "--porcelain"]), "CT-7: the fixture must hold one rename record")
        .toBe("R  harness/x -> measure/x");
      const failures: string[] = [];
      for (const { branch, result } of bothBranchRuns(scratch, "ct7")) {
        const problem = refusalProblem(result, scratch);
        if (problem) failures.push(`${branch}: ${problem}`);
      }
      expect(failures, "CT-7: a rename from outside into measure/ must exit 2 in both branches").toEqual([]);
    });
  });

  // CT-8 falsified by: a rename rule that checks the source path only.
  it("CT-8 a staged rename from measure/x out to harness/x exits 2 in both branches", async () => {
    await check("CT-8 staged rename from measure/ into harness/ is refused", () => {
      const scratch = makeScratch();
      commitPaths(scratch, ["measure/x"]);
      git(scratch.repo, ["mv", "measure/x", "harness/x"]);
      expect(git(scratch.repo, ["status", "--porcelain"]), "CT-8: the fixture must hold one rename record")
        .toBe("R  measure/x -> harness/x");
      const failures: string[] = [];
      for (const { branch, result } of bothBranchRuns(scratch, "ct8")) {
        const problem = refusalProblem(result, scratch);
        if (problem) failures.push(`${branch}: ${problem}`);
      }
      expect(failures, "CT-8: a rename from measure/ out to harness/ must exit 2 in both branches").toEqual([]);
    });
  });

  // CT-9 falsified by: a prefix check that accepts measure/../harness/a, or a
  // normalized check that resolves ../measure/a into measure/.
  // Git never prints ../ or absolute paths in porcelain output, so this unit
  // case feeds those paths straight to check_clean_tree (test-strategy.md 1).
  it("CT-9 paths with a .. part or an absolute form are never ignored", async () => {
    await check("CT-9 parent-directory and absolute paths exit 2", () => {
      const scratch = makeScratch();
      const unitExporter = join(scratch.repo, "harness/export-evidence.py");
      expect(existsSync(unitExporter), "CT-9: the scratch exporter must exist").toBe(true);
      const script = [
        "import importlib.util, subprocess, sys",
        "spec = importlib.util.spec_from_file_location('export_evidence', sys.argv[1])",
        "mod = importlib.util.module_from_spec(spec)",
        "spec.loader.exec_module(mod)",
        "repo, raw = sys.argv[2], sys.argv[3]",
        "class FakeResult:",
        "    returncode = 0",
        "    stdout = (' M ' + raw + '\\n').encode('utf-8')",
        "    def __init__(self, nul):",
        "        if nul: self.stdout = (' M ' + raw + '\\0').encode('utf-8')",
        "def fake_run_git(_repo, _args):",
        "    return subprocess.CompletedProcess(_args, 0, stdout=' M ' + raw + '\\n', stderr='')",
        "real_run = subprocess.run",
        "mod.run_git = fake_run_git",
        "for job_outputs in (None, ['docs/index.html']):",
        "    mod.subprocess.run = lambda *a, **kw: FakeResult('-z' in a[0])",
        "    try:",
        "        mod.check_clean_tree(repo, job_outputs)",
        "    except mod.Fail as exc:",
        "        if str(exc) != 'dirty tree: the repository has uncommitted changes':",
        "            print(f'{job_outputs!r}: wrong reason: {exc}', file=sys.stderr)",
        "            sys.exit(1)",
        "        print(f'{job_outputs!r}: {exc}', file=sys.stderr)",
        "    else:",
        "        print(f'{job_outputs!r}: {raw} was ignored', file=sys.stdout)",
        "        sys.exit(0)",
        "    finally:",
        "        mod.subprocess.run = real_run",
        "sys.exit(2)",
      ].join("\n");
      const unsafe = ["../measure/a", "/abs/measure/a", "measure/../harness/a", "measure/.."];
      for (const raw of unsafe) {
        const res = spawnSync("python3", ["-c", script, unitExporter, scratch.repo, raw], {
          cwd: scratch.repo,
          env: childEnv(scratch),
          encoding: "utf8",
          timeout: 60_000,
        });
        expect(res.status, `CT-9 ${raw}: must exit 2 (never ignored); stdout=${res.stdout} stderr=${res.stderr}`).toBe(2);
        expect(`${res.stdout}${res.stderr}`, `CT-9 ${raw}: must keep the dirty-tree reason`).toContain(DIRTY_MSG);
      }
    });
  });

  // EV-7 falsified by: a constant hash, one hash over the whole file, or an unstable hash.
  it("EV-7 suites hold six ids with 64-hex hashes; one score edit changes one hash", async () => {
    await check("EV-7 suite hashes", () => {
      const base = makeScratch();
      const { doc } = goodRun(base);
      const ids = (doc.suites as Json[]).map((s) => s.id).sort();
      expect(ids).toEqual([...SUITE_IDS].sort());
      for (const s of doc.suites as Json[]) {
        expect(String(s.hash), `suite ${s.id} hash`).toMatch(/^[0-9a-f]{64}$/);
        expect(s.revision === null || Number.isInteger(s.revision)).toBe(true);
      }
      const baseHash = Object.fromEntries((doc.suites as Json[]).map((s) => [s.id, s.hash]));

      const edited = readJson(join(FIX, "benchmark.json"));
      edited.models[0].score.total = 91;
      const scratchEdited = makeScratch({ overrides: { "docs/assets/data/benchmark.json": edited } });
      const { doc: docEdited } = goodRun(scratchEdited);
      const editedHash = Object.fromEntries((docEdited.suites as Json[]).map((s) => [s.id, s.hash]));
      expect(editedHash.build).not.toBe(baseHash.build);
      for (const id of ["bugfix", "tests", "change", "review", "docs-and-ops"]) {
        expect(editedHash[id], `suite ${id} hash must not change`).toBe(baseHash[id]);
      }

      const reordered = JSON.parse(JSON.stringify(readJson(join(FIX, "benchmark.json")))) as Json;
      const reorderedModels = (reordered.models as Json[]).map((m) => Object.fromEntries(Object.entries(m).reverse()));
      reordered.models = reorderedModels;
      const scratchReordered = makeScratch({ overrides: { "docs/assets/data/benchmark.json": reordered } });
      const { doc: docReordered } = goodRun(scratchReordered);
      const reorderedHash = Object.fromEntries((docReordered.suites as Json[]).map((s) => [s.id, s.hash]));
      expect(reorderedHash.build).toBe(baseHash.build);
    });
  });

  // EV-8 falsified by: a direct write, or a leftover temp file after success or failure.
  it("EV-8 atomic publication leaves no temp file and keeps previous bytes on failure", async () => {
    await check("EV-8 atomic publication", () => {
      const scratch = makeScratch();
      const outDir = join(scratch.root, "atomic-out");
      mkdirSync(outDir, { recursive: true });
      const ok = spawnSync("python3", ["harness/export-evidence.py", "--out", join(outDir, "evidence.json"),
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()], {
        cwd: scratch.repo, env: childEnv(scratch), encoding: "utf8", timeout: 120_000,
      });
      expect(ok.status, `EV-8 exporter must exit 0: ${ok.stderr}`).toBe(0);
      expect(readdirSync(outDir).sort()).toEqual(["evidence.json"]);
      if (existsSync(EXPORTER)) {
        const source = readFileSync(EXPORTER, "utf8");
        expect(/os\.(replace|rename)\(/.test(source), "EV-8 exporter source must rename a temp file").toBe(true);
      } else {
        throw new Error("EV-8 exporter source is missing");
      }
      const before = readFileSync(join(outDir, "evidence.json"));
      const badOut = join(outDir, "evidence.json");
      const hostile = spawnSync("python3", ["harness/export-evidence.py", "--out", badOut,
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--benchmark", join(FIX, "benchmark.bad")], {
        cwd: scratch.repo, env: childEnv(scratch), encoding: "utf8", timeout: 120_000,
      });
      expect(hostile.status, "EV-8 hostile run must exit 2").toBe(2);
      expect(readFileSync(badOut).equals(before)).toBe(true);
      expect(readdirSync(outDir).sort()).toEqual(["evidence.json"]);
    });
  });

  // EV-9 falsified by: a revision that rises on a clock-only or commit-only change.
  it("EV-9 exit 0 for a new revision, exit 3 on metadata-only change, exit 2 on usage errors", async () => {
    await check("EV-9 exit codes 0, 3 and 2", () => {
      const scratch = makeScratch();
      const first = goodRun(scratch);
      const bytes1 = readFileSync(first.result.out);
      const clockOnly = runExporter(scratch, ["--clock", String(EXPECTED.clock_alt), "--bench-commit", scratch.head, "--catalog", catalogForScratch(scratch)]);
      expect(clockOnly.status, `EV-9 clock-only run must exit 3: ${clockOnly.stdout} ${clockOnly.stderr}`).toBe(3);
      expect(clockOnly.stdout.trim().length).toBeGreaterThan(0);
      expect(readFileSync(clockOnly.out).equals(bytes1)).toBe(true);
      const commitOnly = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", String(EXPECTED.bench_commit_override), "--catalog", catalogForScratch(scratch)]);
      expect(commitOnly.status, "EV-9 commit-only run must exit 3").toBe(3);
      expect(readFileSync(commitOnly.out).equals(bytes1)).toBe(true);

      const unknown = spawnSync("python3", ["harness/export-evidence.py", "--out", join(scratch.outDir, "x.json"), "--no-such-flag"], {
        cwd: scratch.repo, env: childEnv(scratch), encoding: "utf8", timeout: 120_000,
      });
      expect(unknown.status, "EV-9 unknown flag must exit 2").toBe(2);
      const noOut = spawnSync("python3", ["harness/export-evidence.py", "--clock", String(EXPECTED.clock)], {
        cwd: scratch.repo, env: childEnv(scratch), encoding: "utf8", timeout: 120_000,
      });
      expect(noOut.status, "EV-9 missing --out must exit 2").toBe(2);
    });
  });

  // EV-10 falsified by: a seam that is ignored, or a seam that beats a flag.
  it("EV-10 each BENCH_EVIDENCE seam works alone and a flag beats its seam", async () => {
    await check("EV-10 env seams table", () => {
      expect(EXPECTED.seam_count).toBe(14);
      const scratch = makeScratch();
      const seamClock = "2027-02-02T00:00:00Z";
      const clockRun = runExporter(scratch, ["--bench-commit", scratch.head, "--catalog", catalogArg()], {
        BENCH_EVIDENCE_CLOCK: seamClock,
      }, "evidence-seam-clock.json");
      expect(expectGood(clockRun, "EV-10 CLOCK seam").published_at).toBe(seamClock);

      const commitRun = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--catalog", catalogArg()], {
        BENCH_EVIDENCE_COMMIT: String(EXPECTED.bench_commit_override),
      }, "evidence-seam-commit.json");
      expect(expectGood(commitRun, "EV-10 COMMIT seam").bench_commit).toBe(EXPECTED.bench_commit_override);

      const seamOut = join(scratch.outDir, "evidence-seam-out.json");
      const outRes = spawnSync("python3", ["harness/export-evidence.py",
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()], {
        cwd: scratch.repo, env: childEnv(scratch, { BENCH_EVIDENCE_OUT: seamOut }), encoding: "utf8", timeout: 120_000,
      });
      expect(outRes.status, "EV-10 OUT seam must exit 0").toBe(0);
      expect(existsSync(seamOut)).toBe(true);

      const prevRun = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()], {
        BENCH_EVIDENCE_PREV: previousArg(),
      }, "evidence-seam-prev.json");
      expect(expectGood(prevRun, "EV-10 PREV seam").revision).toBe(5);

      const flagBeats = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()], {
        BENCH_EVIDENCE_CLOCK: seamClock,
      }, "evidence-flag-beats.json");
      expect(expectGood(flagBeats, "EV-10 flag beats seam").published_at).toBe(EXPECTED.clock);

      const baseDoc = goodRun(makeScratch()).doc;
      const baseHash = Object.fromEntries((baseDoc.suites as Json[]).map((s) => [s.id, s.hash]));

      const variantBenchmark = join(scratch.inputs, "benchmark-variant.json");
      const benchVar = readJson(join(FIX, "benchmark.json"));
      benchVar.models[0].score.total = 93;
      writeJson(variantBenchmark, benchVar);
      const benchRun = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()], {
        BENCH_EVIDENCE_BENCHMARK: variantBenchmark,
      }, "evidence-seam-benchmark.json");
      const benchDoc = expectGood(benchRun, "EV-10 BENCHMARK seam");
      const benchHash = Object.fromEntries((benchDoc.suites as Json[]).map((s) => [s.id, s.hash]));
      expect(benchHash.build).not.toBe(baseHash.build);

      const variantTracks = join(scratch.inputs, "tracks-variant.json");
      const tracksVar = readJson(join(FIX, "tracks.json"));
      tracksVar.tracks.bugfix.models[0].total = 89;
      writeJson(variantTracks, tracksVar);
      const tracksRun = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()], {
        BENCH_EVIDENCE_TRACKS: variantTracks,
      }, "evidence-seam-tracks.json");
      const tracksDoc = expectGood(tracksRun, "EV-10 TRACKS seam");
      const tracksHash = Object.fromEntries((tracksDoc.suites as Json[]).map((s) => [s.id, s.hash]));
      expect(tracksHash.bugfix).not.toBe(baseHash.bugfix);

      const variantReal = join(scratch.inputs, "real-work-variant.json");
      const realVar = readJson(join(FIX, "real-work.json"));
      realVar.producer[0].tasks = 11;
      writeJson(variantReal, realVar);
      const realRun = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()], {
        BENCH_EVIDENCE_REAL_WORK: variantReal,
      }, "evidence-seam-realwork.json");
      const realDoc = expectGood(realRun, "EV-10 REAL_WORK seam");
      const alphaTasks = findRows(realDoc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "alpha-1").map((r) => r.tasks);
      expect(alphaTasks).toContain(11);

      const variantRoutes = join(scratch.inputs, "routes-variant.json");
      writeJson(variantRoutes, { allowedRoutes: [...(readJson(join(FIX, "routes.json")).allowedRoutes as string[]), "opencode-go/seamonly-1#high"] });
      const routesRun = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()], {
        BENCH_EVIDENCE_ROUTES: variantRoutes,
      }, "evidence-seam-routes.json");
      const routesDoc = expectGood(routesRun, "EV-10 ROUTES seam");
      expect(findRows(routesDoc, (r) => rowKey(r) === "seamonly-1").length).toBeGreaterThan(0);

      const missingCatalogRun = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--previous", previousArg()], {
        BENCH_EVIDENCE_CATALOG: join(scratch.inputs, "missing-catalog.json"),
      }, "evidence-seam-catalog.json");
      expect(missingCatalogRun.status, "EV-10 CATALOG seam naming a missing file must exit 2 (FR-20)").toBe(2);
      expect(existsSync(missingCatalogRun.out), "EV-10 CATALOG seam missing file must publish nothing").toBe(false);
      expect(`${missingCatalogRun.stdout}${missingCatalogRun.stderr}`).toMatch(/catalog/i);
      const unnamedCatalogRun = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--previous", previousArg()], {}, "evidence-seam-catalog-unnamed.json");
      const catalogDoc = expectGood(unnamedCatalogRun, "EV-10 unnamed catalog path gives no catalog");
      const alphaRow = findRows(catalogDoc, (r) => rowKey(r) === "alpha-1" && r.effort === "high" && r.area === "batch" && rowSuiteId(r) === "build")[0];
      expect(alphaRow?.model?.canonical_id).toBe("old-corp/alpha-1");

      const requestsRun = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()], {
        BENCH_EVIDENCE_REQUESTS: join(FIX, "requests.json"),
      }, "evidence-seam-requests.json");
      expect((expectGood(requestsRun, "EV-10 REQUESTS seam").requests as Json[]).length).toBe(EXPECTED.requests_count);

      const runCheckRun = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()], {
        BENCH_EVIDENCE_RUN_CHECK: join(scratch.inputs, "missing-db.sqlite"),
      }, "evidence-seam-runcheck.json");
      expect(runCheckRun.status, "EV-10 RUN_CHECK seam naming a missing file must exit 2 (FR-20)").toBe(2);
      expect(existsSync(runCheckRun.out), "EV-10 RUN_CHECK seam missing file must publish nothing").toBe(false);
      expect(`${runCheckRun.stdout}${runCheckRun.stderr}`).toMatch(/run[_-]check/i);
      // OUTCOMES seam with no database must be ignored (exit 0, no key); filter use is EV-43.
      const outcomesRun = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()], {
        BENCH_EVIDENCE_OUTCOMES: join(FIX, "outcome-input"),
      }, "evidence-seam-outcomes.json");
      const outcomesDoc = expectGood(outcomesRun, "EV-10 OUTCOMES seam ignored without database");
      expect("real_work_filter" in outcomesDoc).toBe(false);
    });
  });

  // EV-11 falsified by: a hard-coded /home path (a live read outside the scratch HOME).
  it("EV-11 with HOME at the scratch folder and no routes input exits 2", async () => {
    await check("EV-11 no routed list at default paths", () => {
      const scratch = makeScratch({ noHomeRoutes: true });
      const control = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--routes", join(FIX, "routes.json"),
      ]);
      expect(control.status, `EV-11 RN-1 control must exit 0: ${control.stderr}`).toBe(0);
      const hostile = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
      ], {}, "evidence-noroutes.json");
      expect(hostile.status, "EV-11 missing routed list must exit 2").toBe(2);
      expect(existsSync(hostile.out)).toBe(false);
      expect(`${hostile.stdout}${hostile.stderr}`).toMatch(/routes/i);
    });
  });
});


describe("EV-20 to EV-26 identity and count rule", () => {
  // EV-20 falsified by: a default effort, or lowering case before the provider split.
  it("EV-20 key derivation table holds for at least eight route strings", async () => {
    await check("EV-20 route key derivation", () => {
      const table = EXPECTED.key_table as Json[];
      expect(table.length).toBeGreaterThanOrEqual(Number(EXPECTED.key_table_min));
      const models = table.map((entry, i) => ({
        id: `kt-${i}`,
        provider_model: String(entry.route),
        score: { total: 50 + i },
        usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
        ranked: true,
        trust: { rankable: true },
        fixture_revision: 2,
        sources: { agent: `runs/kt-${i}`, regrade: `runs/kt-${i}` },
        repeats: { n: 1, runs: [`kt-run-${i}`], totals: [50 + i], median: 50 + i, worst: 50 + i },
        evidence_date: "2026-12-01",
      }));
      const routesList = table.map((entry) => String(entry.route));
      const scratch = makeScratch({
        overrides: {
          "docs/assets/data/benchmark.json": { schema: 1, models },
          "docs/assets/data/tracks.json": { schema: 1, tracks: { bugfix: { models: [] }, tests: { models: [] }, change: { models: [] }, "docs-and-ops": { models: [] } } },
          "docs/assets/data/review.json": { set_id: "kt", passes: [], routes: [] },
          "docs/assets/data/real-work.json": { schema: "model-guide-real-work/2", source: { read_date: "2026-12-01", export_date: "2026-12-02" }, producer: [], checker: [] },
        },
        homeRoutesRoutes: routesList,
      });
      const { doc } = goodRun(scratch);
      for (const entry of table) {
        const row = findRows(doc, (r) => r.area === "batch" && r.role_type === "build" && rowKey(r) === entry.key && r.effort === entry.effort)[0];
        expect(row, `EV-20 route ${entry.route} must give key ${entry.key} effort ${entry.effort}`).toBeDefined();
      }
    });
  });

  // EV-21 falsified by: a merge on the key alone for two providers with null ids.
  it("EV-21 two providers with one key and null ids give two rows", async () => {
    await check("EV-21 null canonical collision stays two rows", () => {
      const scratch = makeScratch();
      const { doc } = goodRun(scratch);
      const rows = findRows(doc, (r) => rowKey(r) === "shared-1" && r.effort === "high" && r.role_type === "build" && r.area === "batch");
      expect(rows.length).toBeGreaterThanOrEqual(2);
      const routeSets = rows.map((r) => rowRoutes(r).join("|"));
      expect(routeSets.some((s) => s.includes("provider-a/shared-1#high"))).toBe(true);
      expect(routeSets.some((s) => s.includes("provider-b/shared-1#high"))).toBe(true);
      for (const row of rows) {
        if (rowRoutes(row).length > 0) expect(row.model?.canonical_id ?? null).toBeNull();
      }
    });
  });

  // EV-22 falsified by: a merge across two canonical ids for one key.
  it("EV-22 one key with two canonical ids gives two rows", async () => {
    await check("EV-22 canonical id separation", () => {
      const scratch = makeScratch();
      const { doc } = goodRun(scratch);
      const rows = findRows(doc, (r) => rowKey(r) === "alpha-1" && r.role_type === "build" && r.area === "batch");
      const canonicals = new Set(rows.map((r) => String(r.model?.canonical_id ?? "")));
      expect(canonicals.has("acme/alpha-1")).toBe(true);
      expect(canonicals.has("anthropic/alpha-1")).toBe(true);
    });
  });

  // EV-23 falsified by: a silent default record ignored, or a suffix kept over a record.
  it("EV-23 evidence at one effort never counts for another effort", async () => {
    await check("EV-23 effort isolation", () => {
      const scratch = makeScratch();
      const { doc } = goodRun(scratch);
      const betaCounted = findRows(doc, (r) => rowKey(r) === "beta-2" && r.area === "batch" && r.role_type === "build" && r.counted === true);
      expect(betaCounted.length).toBeGreaterThan(0);
      for (const row of betaCounted) expect(row.effort).toBe("default");
      const gammaReviewCounted = findRows(doc, (r) => rowKey(r) === "gamma-3" && r.area === "batch" && rowSuiteId(r) === "review" && r.counted === true);
      expect(gammaReviewCounted.length).toBeGreaterThan(0);
      for (const row of gammaReviewCounted) expect(row.effort).toBe("high");
      const gammaRecordRow = findRows(doc, (r) => rowKey(r) === "gamma-3" && rowSuiteId(r) === "build" && ((r.runs as Json[]) ?? []).some((run) => run.run_id === "g-run-new"))[0];
      expect(gammaRecordRow?.effort).toBe("default");
      const suffixless = findRows(doc, (r) => rowKey(r) === "beta-2" && r.area === "batch" && r.role_type === "build");
      expect(suffixless.some((r) => r.effort === "default")).toBe(true);
    });
  });

  // EV-24 falsified by: the F4 mapping errors (tests as build, or an averaged cross-suite row).
  it("EV-24 suite to role-type table holds and no row averages two suites", async () => {
    await check("EV-24 suite role mapping", () => {
      const scratch = makeScratch();
      const { doc } = goodRun(scratch);
      const testsRows = findRows(doc, (r) => rowSuiteId(r) === "tests");
      expect(testsRows.length).toBeGreaterThan(0);
      for (const row of testsRows) {
        expect(row.role_type).toBe("tests");
        expect(row.role_type).not.toBe("build");
      }
      for (const suite of ["bugfix", "change", "docs-and-ops"]) {
        const rows = findRows(doc, (r) => rowSuiteId(r) === suite);
        expect(rows.length, `suite ${suite} must have rows`).toBeGreaterThan(0);
        for (const row of rows) expect(row.role_type).toBe("build");
      }
      const buildRows = findRows(doc, (r) => rowSuiteId(r) === "build");
      for (const row of buildRows) expect(row.role_type).toBe("build");
      const alphaBuild = findRows(doc, (r) => rowKey(r) === "alpha-1" && r.role_type === "build" && r.area === "batch");
      const suiteIds = new Set(alphaBuild.map((r) => rowSuiteId(r)));
      expect(suiteIds.has("build")).toBe(true);
      expect(suiteIds.has("bugfix")).toBe(true);
      expect(suiteIds.has("docs-and-ops")).toBe(false);
      const docsRows = findRows(doc, (r) => rowSuiteId(r) === "docs-and-ops");
      expect(docsRows.length).toBeGreaterThan(0);
      for (const row of docsRows) {
        expect(rowKey(row)).toBe("gamma-3");
        expect(row.role_type).toBe("build");
      }
      const scores = alphaBuild.map((r) => (Array.isArray(r.runs) ? r.runs.map((run: Json) => run.score) : []));
      expect(scores.flat()).toContain(88);
      expect(scores.flat()).not.toContain(999);
    });
  });

  // EV-25 falsified by: a >5 or >=4 boundary, a generic reason, or a counted row with a reason.
  it("EV-25 count rule table per source file with malformed field reasons", async () => {
    await check("EV-25 count rule per source", () => {
      const goodModel = (id: string, pmodel: string): Json => ({
        id, provider_model: pmodel, score: { total: 50 },
        usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
        ranked: true, trust: { rankable: true }, fixture_revision: 2,
        sources: { agent: `runs/${id}`, regrade: `runs/${id}` },
        repeats: { n: 1, runs: [`${id}-run`], totals: [50], median: 50, worst: 50 },
        evidence_date: "2026-12-01",
      });
      const malUsage = goodModel("mal-usage", "opencode-go/mal-usage#high");
      delete malUsage.usage;
      const malRanked = { ...goodModel("mal-ranked", "opencode-go/mal-ranked#high"), ranked: false };
      const malTrust = goodModel("mal-trust", "opencode-go/mal-trust#high");
      malTrust.trust = { rankable: false };
      const malRepeats = goodModel("mal-repeats", "opencode-go/mal-repeats#high");
      malRepeats.repeats = { n: 0, runs: [], totals: [], median: null, worst: null };
      const malScore = goodModel("mal-score", "opencode-go/mal-score#high");
      malScore.score = {};
      const malFixture = goodModel("mal-fixture", "opencode-go/mal-fixture#high");
      delete malFixture.fixture_revision;
      const malId = goodModel("mal-id", "opencode-go/mal-id#high");
      delete malId.id;
      const scratch = makeScratch({
        overrides: {
          "docs/assets/data/benchmark.json": {
            schema: 1,
            models: [goodModel("mal-good", "opencode-go/mal-good#high"), malUsage, malRanked, malTrust, malRepeats, malScore, malFixture, malId],
          },
        },
      });
      const { doc } = goodRun(scratch);
      const expectFalse = (key: string, token: RegExp): void => {
        const row = findRows(doc, (r) => rowKey(r) === key && r.area === "batch" && r.role_type === "build")[0];
        expect(row, `EV-25 row for ${key} must exist`).toBeDefined();
        expect(row.counted, `EV-25 ${key} must not count`).toBe(false);
        expect(rowReason(row), `EV-25 ${key} reason must name the defect`).toMatch(token);
      };
      expectFalse("mal-usage", /usage/i);
      expectFalse("mal-ranked", /ranked/i);
      expectFalse("mal-trust", /rankable|trust/i);
      expectFalse("mal-repeats", /repeats/i);
      expectFalse("mal-score", /score/i);
      expectFalse("mal-fixture", /fixture_revision/i);
      expectFalse("mal-id", /\bid\b/i);
      const good = findRows(doc, (r) => rowKey(r) === "mal-good" && r.area === "batch")[0];
      expect(good?.counted).toBe(true);
      expect(good?.not_counted_reason ?? null).toBeNull();

      const trackGood = { slug: "trk-good", model: "opencode-go/trk-good#high", total: 60, fixture_revision: 2, run_id: "trk-1", repeats: { n: 1, runs: ["trk-1"], totals: [60], median: 60, worst: 60 } };
      const trackNoSlug = { model: "opencode-go/trk-noslug#high", total: 60, fixture_revision: 2, run_id: "trk-2", repeats: { n: 1, runs: ["trk-2"], totals: [60], median: 60, worst: 60 } };
      const trackNoN = { slug: "trk-non", model: "opencode-go/trk-non#high", total: 60, fixture_revision: 2, run_id: "trk-3", repeats: { n: 0, runs: [], totals: [], median: null, worst: null } };
      const trackNoFix = { slug: "trk-nofix", model: "opencode-go/trk-nofix#high", total: 60, run_id: "trk-4", repeats: { n: 1, runs: ["trk-4"], totals: [60], median: 60, worst: 60 } };
      const { tracks: _t } = fixtureRows();
      const tracksDoc = readJson(join(FIX, "tracks.json"));
      tracksDoc.tracks.bugfix.models = [trackGood, trackNoSlug, trackNoN, trackNoFix];
      const scratch2 = makeScratch({ overrides: { "docs/assets/data/tracks.json": tracksDoc } });
      const { doc: doc2 } = goodRun(scratch2);
      const expectTrackFalse = (key: string, token: RegExp): void => {
        const row = findRows(doc2, (r) => rowKey(r) === key && rowSuiteId(r) === "bugfix")[0];
        expect(row, `EV-25 tracks row ${key} must exist`).toBeDefined();
        expect(row.counted).toBe(false);
        expect(rowReason(row)).toMatch(token);
      };
      expectTrackFalse("trk-noslug", /slug/i);
      expectTrackFalse("trk-non", /repeats/i);
      expectTrackFalse("trk-nofix", /fixture_revision/i);
      const trackOk = findRows(doc2, (r) => rowKey(r) === "trk-good" && rowSuiteId(r) === "bugfix")[0];
      expect(trackOk?.counted).toBe(true);

      const main = goodRun(makeScratch()).doc;
      const reviewCounted = findRows(main, (r) => rowSuiteId(r) === "review" && rowKey(r) === "gamma-3")[0];
      expect(reviewCounted?.counted, "EV-25 review row with five complete passes must count").toBe(true);
      const reviewFour = findRows(main, (r) => rowSuiteId(r) === "review" && rowKey(r) === "beta-2")[0];
      expect(reviewFour?.counted, "EV-25 review row with four complete passes meets the FR-16 floor of 3").toBe(true);
      const reviewDefect = findRows(main, (r) => rowSuiteId(r) === "review" && rowKey(r) === "theta-8")[0];
      expect(reviewDefect?.counted).toBe(false);
      expect(rowReason(reviewDefect)).toMatch(/false_claims|calls/i);
      const reviewProv = findRows(main, (r) => rowSuiteId(r) === "review" && rowKey(r) === "zeta-6")[0];
      expect(reviewProv?.counted).toBe(false);
    });
  });

  // EV-26 falsified by: the export time used as the evidence date.
  it("EV-26 evidence_date is a source date, never the clock date", async () => {
    await check("EV-26 evidence dates", () => {
      const scratch = makeScratch();
      const { doc } = goodRun(scratch);
      const alphaRunRow = findRows(doc, (r) => ((r.runs as Json[]) ?? []).some((run) => run.run_id === "a-alpha1-r1"))[0];
      expect(alphaRunRow?.evidence_date).toBe(EXPECTED.evidence_dates.alpha_high);
      const theta = findRows(doc, (r) => rowKey(r) === "theta-8" && r.area === "batch" && rowSuiteId(r) === "build")[0];
      expect(theta?.evidence_date ?? null).toBeNull();
      const review = findRows(doc, (r) => rowSuiteId(r) === "review" && rowKey(r) === "gamma-3")[0];
      expect(review?.evidence_date).toBe(EXPECTED.evidence_dates.gamma_review);
      const clockDate = String(EXPECTED.clock).slice(0, 10);
      for (const row of doc.rows as Row[]) {
        if (typeof row.evidence_date === "string") expect(row.evidence_date.slice(0, 10)).not.toBe(clockDate);
      }
    });
  });
});

describe("EV-30 to EV-35 batch rows", () => {
  // EV-30 falsified by: a missing token class, or camel-case token keys.
  it("EV-30 each run holds run_id, date, score, state and four-class tokens", async () => {
    await check("EV-30 run shape", () => {
      const { doc } = goodRun(makeScratch());
      const batch = findRows(doc, (r) => r.area === "batch" && Array.isArray(r.runs) && r.runs.length > 0);
      expect(batch.length).toBeGreaterThan(0);
      for (const row of batch) {
        for (const run of row.runs as Json[]) {
          for (const field of ["run_id", "date", "score", "state", "tokens"]) {
            expect(field in run, `EV-30 run field ${field} missing in ${rowKey(row)}`).toBe(true);
          }
          const tokens = tokensMap(run.tokens);
          if (tokens !== null) {
            expect(Object.keys(tokens).sort()).toEqual(["cache_read", "cache_write", "input", "output"]);
          }
        }
      }
    });
  });

  // EV-31 falsified by: a zero written where the source value is absent.
  it("EV-31 tracks rows give null tokens; a benchmark n=1 row maps usage one to one", async () => {
    await check("EV-31 token mapping and nulls", () => {
      const { doc } = goodRun(makeScratch());
      const trackRows = findRows(doc, (r) => ["bugfix", "tests", "change", "docs-and-ops"].includes(rowSuiteId(r) ?? ""));
      expect(trackRows.length).toBeGreaterThan(0);
      for (const row of trackRows) {
        expect(tokensNullish(row.tokens), `EV-31 tracks row tokens for ${rowKey(row)}`).toBe(true);
        for (const run of (row.runs as Json[]) ?? []) {
          expect(tokensNullish(run.tokens)).toBe(true);
        }
      }
      const theta = findRows(doc, (r) => rowKey(r) === "theta-8" && rowSuiteId(r) === "build")[0];
      expect(theta).toBeDefined();
      const run = (theta!.runs as Json[])[0];
      const tokens = tokensMap(run.tokens) ?? tokensMap(theta!.tokens);
      expect(tokens, "EV-31 theta tokens must be an object").not.toBeNull();
      expect(tokens).toMatchObject({ input: 11, output: 22, cache_read: 33, cache_write: 44 });
      const delta = findRows(doc, (r) => rowKey(r) === "delta-4" && rowSuiteId(r) === "build")[0];
      expect(tokensNullish(delta?.tokens)).toBe(true);
    });
  });

  // EV-32 falsified by: every run marked regraded, or an old run deleted instead of withdrawn.
  it("EV-32 regraded keeps run_id, old revision is withdrawn and leaves n, worst and median", async () => {
    await check("EV-32 run states", () => {
      expect(fixtureRevisionNow()).toBe(2);
      const { doc } = goodRun(makeScratch());
      const eta = findRows(doc, (r) => rowKey(r) === "eta-7" && rowSuiteId(r) === "build")[0];
      const etaRun = ((eta?.runs as Json[]) ?? []).find((run) => run.run_id === "a-eta7-r1");
      expect(etaRun?.state, "EV-32 regraded run must keep run_id with state regraded").toBe("regraded");
      const alpha = findRows(doc, (r) => rowSuiteId(r) === "build" && ((r.runs as Json[]) ?? []).some((run) => run.run_id === "a-alpha1-r1"))[0];
      const alphaRun = ((alpha?.runs as Json[]) ?? []).find((run) => run.run_id === "a-alpha1-r1");
      expect(alphaRun?.state, "EV-32 equal sources must give state counted").toBe("counted");
      const zeta = findRows(doc, (r) => rowKey(r) === "zeta-6" && rowSuiteId(r) === "build")[0];
      expect(zeta, "EV-32 withdrawn row must stay").toBeDefined();
      const zetaRuns = (zeta!.runs as Json[]) ?? [];
      expect(zetaRuns.map((run) => run.run_id)).toContain("z-old-1");
      for (const run of zetaRuns) expect(run.state).toBe("withdrawn");
      expect(zeta!.n === 0 || zeta!.n === null).toBe(true);
      expect(zeta!.worst ?? null).toBeNull();
      expect(zeta!.median ?? null).toBeNull();
      expect(zeta!.counted).toBe(false);
      expect(rowReason(zeta!)).not.toBe("");
    });
  });

  // EV-33 falsified by: a counted stale score carried forward over a malformed source row.
  it("EV-33 a malformed source row never carries the previous counted score", async () => {
    await check("EV-33 no stale score carry", () => {
      const scratch = makeScratch();
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--previous", previousArg(),
      ]);
      const doc = expectGood(result, "EV-33 run");
      const delta = findRows(doc, (r) => rowKey(r) === "delta-4" && rowSuiteId(r) === "build")[0];
      expect(delta?.counted).toBe(false);
      expect(rowReason(delta!)).toMatch(/usage/i);
      const scores = ((delta?.runs as Json[]) ?? []).map((run) => run.score);
      expect(scores).not.toContain(999);
    });
  });

  // EV-34 falsified by: a count on pass objects alone without recall and false-claim values.
  it("EV-34 review rows carry per-run recall and false claims or do not count", async () => {
    await check("EV-34 review per-run values", () => {
      const { doc } = goodRun(makeScratch());
      const counted = findRows(doc, (r) => rowSuiteId(r) === "review" && rowKey(r) === "gamma-3")[0];
      expect(counted?.counted).toBe(true);
      for (const run of (counted!.runs as Json[]) ?? []) {
        expect(typeof run.blocker_recall).toBe("number");
        expect(typeof run.false_claims).toBe("number");
      }
      const eta = findRows(doc, (r) => rowSuiteId(r) === "review" && rowKey(r) === "eta-7")[0];
      expect(eta?.counted).toBe(true);
      const etaRuns = (eta!.runs as Json[]) ?? [];
      expect(etaRuns.length, "EV-34 provisional pass counts under FR-16").toBe(6);
      for (const run of etaRuns) {
        expect(typeof run.blocker_recall).toBe("number");
        expect(typeof run.false_claims).toBe("number");
        expect(["complete", "provisional"], "EV-34 run pass_state").toContain(run.pass_state);
      }
      expect(etaRuns.filter((run) => run.pass_state === "provisional").length).toBe(1);
    });
  });

  // EV-35 falsified by: a withdrawn mark in the previous file lost in the output.
  it("EV-35 a withdrawn mark in previous.json stays withdrawn", async () => {
    await check("EV-35 withdrawn mark preserved", () => {
      const scratch = makeScratch();
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--previous", previousArg(),
      ]);
      const doc = expectGood(result, "EV-35 run");
      const gamma = findRows(doc, (r) => rowKey(r) === "gamma-3" && rowSuiteId(r) === "build")[0];
      const old = ((gamma?.runs as Json[]) ?? []).find((run) => run.run_id === "g-run-old");
      expect(old?.state).toBe("withdrawn");
      const fresh = ((gamma?.runs as Json[]) ?? []).find((run) => run.run_id === "g-run-new");
      expect(fresh?.state).not.toBe("withdrawn");
    });
  });
});


function buildRunCheckDb(dbPath: string, rowsPath: string, mode: string): void {
  const script = [
    "import json, sqlite3, sys",
    "db, rows_file, mode = sys.argv[1], sys.argv[2], sys.argv[3]",
    "rows = json.load(open(rows_file, encoding='utf-8'))",
    "con = sqlite3.connect(db)",
    "if mode == 'text':",
    "    con.execute('CREATE TABLE other (x INTEGER)')",
    "    con.commit(); con.close(); raise SystemExit(0)",
    "cols = {'full': '(run_id INTEGER, state TEXT, left_pick INTEGER)', 'nocol_run_id': '(state TEXT, left_pick INTEGER)', 'nocol_state': '(run_id INTEGER, left_pick INTEGER)', 'nocol_left_pick': '(run_id INTEGER, state TEXT)'}",
    "if mode == 'notable':",
    "    con.execute('CREATE TABLE other (x INTEGER)')",
    "else:",
    "    con.execute('CREATE TABLE run_check ' + cols[mode])",
    "    for r in rows:",
    "        if mode == 'full': con.execute('INSERT INTO run_check VALUES (?,?,?)', (r['run_id'], r['state'], r['left_pick']))",
    "        elif mode == 'nocol_run_id': con.execute('INSERT INTO run_check VALUES (?,?)', (r['state'], r['left_pick']))",
    "        elif mode == 'nocol_state': con.execute('INSERT INTO run_check VALUES (?,?)', (r['run_id'], r['left_pick']))",
    "        else: con.execute('INSERT INTO run_check VALUES (?,?)', (r['run_id'], r['state']))",
    "con.commit(); con.close()",
  ].join("\n");
  const res = spawnSync("python3", ["-I", "-c", script, dbPath, rowsPath, mode], { encoding: "utf8", timeout: 60_000 });
  if (res.status !== 0) throw new Error(`run_check db builder failed: ${res.stderr}`);
}

function copyOutcomes(scratch: Scratch): string {
  const dest = join(scratch.inputs, "outcomes");
  mkdirSync(dest, { recursive: true });
  cpSync(join(FIX, "outcome-input"), dest, { recursive: true });
  return dest;
}

function filteredRunArgs(scratch: Scratch, outcomesDir: string, extra: string[] = []): string[] {
  return [
    "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
    "--catalog", catalogForScratch(scratch), "--outcomes-input", outcomesDir, ...extra,
  ];
}

describe("EV-40 to EV-44 real-work rows", () => {
  // EV-40 falsified by: a split by effort, or aggregates copied into two role types.
  it("EV-40 one merged model gives one mixed-effort row with aggregates once", async () => {
    await check("EV-40 merged real-work row and task sum", () => {
      const { doc } = goodRun(makeScratch());
      const alphaBuild = findRows(doc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "alpha-1");
      expect(alphaBuild.length).toBe(1);
      expect(alphaBuild[0].effort).toBe("unrecorded");
      expect(alphaBuild[0].counted).toBe(false);
      expect(rowReason(alphaBuild[0])).toBe("routes of mixed effort");
      expect(rowRoutes(alphaBuild[0])).toEqual(["opencode-go/alpha-1#high", "opencode-go/alpha-1#xhigh"]);
      expect(alphaBuild[0].tasks).toBe(10);
      const sum = findRows(doc, (r) => r.area === "real_work" && (r.role_type === "build" || r.role_type === "tests"))
        .reduce((acc, r) => acc + (typeof r.tasks === "number" ? r.tasks : 0), 0);
      expect(sum).toBe(EXPECTED.producer_tasks_sum_build_tests);
    });
  });

  // EV-41 falsified by: an approximated token sum, swapped window keys, or 0 for null.
  it("EV-41 real-work tokens are null with the stated reason; window and sums follow the source", async () => {
    await check("EV-41 real-work token rule and fields", () => {
      const { doc } = goodRun(makeScratch());
      const alpha = oneRow(doc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "alpha-1", "EV-41 alpha");
      expect(alpha.tokens).toBeNull();
      expect(JSON.stringify(alpha)).toContain("no four-class producer-round split");
      expect(alpha.gate_runs).toBe(7);
      expect(alpha.known).toBe(10);
      expect(alpha.provider_errors).toBe(1);
      expect(alpha.accepted).toBe(10);
      expect(alpha.first_round_accepted).toBe(8);
      expect(alpha.rework_rounds).toBe(5);
      expect(alpha.escapes).toBe(1);
      expect(alpha.window).toMatchObject({ from: String(EXPECTED.window.from), to: String(EXPECTED.window.to) });
      const beta = oneRow(doc, (r) => r.area === "real_work" && r.role_type === "tests" && rowKey(r) === "beta-2", "EV-41 beta");
      expect(beta.tokens).toBeNull();
      expect(beta.known).toBe(6);
    });
  });

  // EV-42 falsified by: a graded reviewer in real_work, or a merged checker row.
  it("EV-42 real_work rows exist only for build, tests, record and acceptance", async () => {
    await check("EV-42 real-work role set", () => {
      const { doc } = goodRun(makeScratch());
      const realWork = findRows(doc, (r) => r.area === "real_work");
      expect(realWork.length).toBeGreaterThan(0);
      for (const row of realWork) {
        expect(["build", "tests", "record", "acceptance"]).toContain(row.role_type);
        expect(row.role_type).not.toBe("review");
        expect(row.role_type).not.toBe("strategy");
        expect(["high", "medium", "low", "xhigh", "default", "unrecorded"]).toContain(row.effort);
      }
      const betaTests = oneRow(doc, (r) => r.area === "real_work" && r.role_type === "tests" && rowKey(r) === "beta-2", "EV-42 beta tests");
      expect(betaTests.effort).toBe("default");
      expect(betaTests.counted).toBe(true);
      const gammaBuild42 = oneRow(doc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "gamma-3", "EV-42 gamma build");
      expect(gammaBuild42.effort).toBe("high");
      const alphaBuild42 = oneRow(doc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "alpha-1", "EV-42 alpha build");
      expect(alphaBuild42.effort).toBe("unrecorded");
      expect(alphaBuild42.counted).toBe(false);
      const alphaRows = findRows(doc, (r) => r.area === "real_work" && rowKey(r) === "alpha-1");
      const roles = new Set(alphaRows.map((r) => r.role_type));
      expect(roles.has("build")).toBe(true);
      expect(roles.has("acceptance")).toBe(true);
      expect(alphaRows.length).toBeGreaterThanOrEqual(2);
      const gammaReal = findRows(doc, (r) => r.area === "real_work" && rowKey(r) === "gamma-3" && r.role_type === "review");
      expect(gammaReal.length).toBe(0);
    });
  });

  // EV-43a falsified by: a null filter key, or a read of the outcome input with no database.
  it("EV-43a absent run_check database gives no filter key and ignores outcome input", async () => {
    await check("EV-43a filter absent path", () => {
      const scratch = makeScratch();
      const control = goodRun(scratch);
      expect("real_work_filter" in control.doc).toBe(false);
      const outcomesDir = copyOutcomes(scratch);
      const outcomesFile = join(outcomesDir, "ra-outcomes-2026-12-06.json");
      const poisoned = readJson(outcomesFile) as unknown as Json[];
      (poisoned[0] as Json).tasks = 999;
      writeJson(outcomesFile, poisoned);
      const withPoison = runExporter(scratch, filteredRunArgs(scratch, outcomesDir), {}, "evidence-poison.json");
      const doc = expectGood(withPoison, "EV-43a poisoned-input run");
      expect("real_work_filter" in doc).toBe(false);
      expect(findRows(doc, (r) => r.area === "real_work")).toEqual(findRows(control.doc, (r) => r.area === "real_work"));
    });
  });

  // EV-43b falsified by: a left_pick, other-state, unmarked or NULL run leaking into any sum.
  it("EV-43b only the checked left_pick=0 run enters the sums", async () => {
    await check("EV-43b run_check filter sums", () => {
      const scratch = makeScratch();
      const outcomesDir = copyOutcomes(scratch);
      const dbPath = join(scratch.inputs, "cost.sqlite");
      buildRunCheckDb(dbPath, join(FIX, "run-check-rows.json"), "full");
      const result = runExporter(scratch, filteredRunArgs(scratch, outcomesDir, ["--run-check", dbPath]));
      const doc = expectGood(result, "EV-43b filtered run");
      expect(doc.real_work_filter).toBe("cost-order/run_check/1");
      const sums = EXPECTED.clean_run_sums as Json;
      const filt1Producer = findRows(doc, (r) => r.area === "real_work" && (r.role_type === "build" || r.role_type === "tests") && rowKey(r) === "filt-1");
      expect(filt1Producer.length).toBe(1);
      const row = filt1Producer[0];
      expect(row.tasks).toBe(sums.tasks);
      expect(row.known).toBe(sums.known);
      expect(row.accepted).toBe(sums.accepted);
      expect(row.first_round_accepted).toBe(sums.first_round_accepted);
      expect(row.rework_rounds).toBe(sums.rework_rounds);
      expect(row.gate_runs).toBe(sums.gate_runs);
      expect(row.escapes).toBe(sums.escapes);
      expect(row.provider_errors).toBe(sums.provider_errors);
      expect(row.tokens).toBeNull();
      expect(row.effort).toBe("high");
      const filt2 = findRows(doc, (r) => r.area === "real_work" && rowKey(r) === "filt-2");
      expect(filt2.length).toBeGreaterThan(0);
      expect(filt2[0].tasks).toBe(5);
      expect(filt2[0].counted).toBe(true);
      const filt3 = findRows(doc, (r) => r.area === "real_work" && rowKey(r) === "filt-3");
      expect(filt3.length).toBe(0);
    });
  });

  // EV-43c falsified by: a fallback to unfiltered numbers under the filter key.
  it("EV-43c a database without the table or a column exits 2 and publishes nothing", async () => {
    await check("EV-43c incomplete database fails closed", () => {
      const scratch = makeScratch();
      const outcomesDir = copyOutcomes(scratch);
      const goodDb = join(scratch.inputs, "good.sqlite");
      buildRunCheckDb(goodDb, join(FIX, "run-check-rows.json"), "full");
      const good = runExporter(scratch, filteredRunArgs(scratch, outcomesDir, ["--run-check", goodDb]), {}, "evidence-e43c-good.json");
      expect(good.status, "EV-43c RN-1 control must exit 0").toBe(0);
      const sentinel = join(scratch.outDir, "evidence-e43c-hostile.json");
      writeText(sentinel, "sentinel-bytes\n");
      for (const mode of ["notable", "nocol_run_id", "nocol_state", "nocol_left_pick", "text"]) {
        const dbPath = join(scratch.inputs, `db-${mode}.sqlite`);
        buildRunCheckDb(dbPath, join(FIX, "run-check-rows.json"), mode);
        const bytesBefore = readFileSync(dbPath);
        const hostile = spawnSync("python3", ["harness/export-evidence.py", "--out", sentinel,
          "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
          "--outcomes-input", outcomesDir, "--run-check", dbPath], {
          cwd: scratch.repo, env: childEnv(scratch), encoding: "utf8", timeout: 120_000,
        });
        expect(hostile.status, `EV-43c mode ${mode} must exit 2`).toBe(2);
        expect(readFileSync(sentinel, "utf8")).toBe("sentinel-bytes\n");
        expect(readFileSync(dbPath).equals(bytesBefore)).toBe(true);
        expect(`${hostile.stdout}${hostile.stderr}`).toMatch(/run_check|run-check|column|table/i);
      }
    });
  });

  // EV-43d falsified by: an open for writing, or a journal file left beside the database.
  it("EV-43d the database opens read-only on a read-only file", async () => {
    await check("EV-43d read-only database open", () => {
      if (typeof process.getuid === "function") expect(process.getuid()).not.toBe(0);
      const scratch = makeScratch();
      const outcomesDir = copyOutcomes(scratch);
      const roDir = join(scratch.inputs, "rodir");
      mkdirSync(roDir, { recursive: true });
      const dbPath = join(roDir, "cost.sqlite");
      buildRunCheckDb(dbPath, join(FIX, "run-check-rows.json"), "full");
      chmodSync(dbPath, 0o444);
      chmodSync(roDir, 0o555);
      try {
        const beforeHash = createHash("sha256").update(readFileSync(dbPath)).digest("hex");
        const beforeList = readdirSync(roDir).sort();
        const result = runExporter(scratch, filteredRunArgs(scratch, outcomesDir, ["--run-check", dbPath]));
        const doc = expectGood(result, "EV-43d read-only run");
        expect(doc.real_work_filter).toBe("cost-order/run_check/1");
        expect(createHash("sha256").update(readFileSync(dbPath)).digest("hex")).toBe(beforeHash);
        expect(readdirSync(roDir).sort()).toEqual(beforeList);
      } finally {
        chmodSync(roDir, 0o755);
        chmodSync(dbPath, 0o644);
      }
      if (existsSync(EXPORTER)) {
        expect(readFileSync(EXPORTER, "utf8")).toContain("mode=ro");
      } else {
        throw new Error("EV-43d exporter source is missing");
      }
    });
  });

  // EV-43e falsified by: a second aggregation, or a filter applied to the aggregated file.
  it("EV-43e with the database present the outcome input is the source", async () => {
    await check("EV-43e outcome input differential", () => {
      const scratch = makeScratch({
        overrides: {
          "docs/assets/data/real-work.json": (() => {
            const doc = readJson(join(FIX, "real-work.json"));
            doc.producer[0].tasks = 99;
            return doc;
          })(),
        },
      });
      const outcomesDir = copyOutcomes(scratch);
      const dbPath = join(scratch.inputs, "cost.sqlite");
      buildRunCheckDb(dbPath, join(FIX, "run-check-rows.json"), "full");
      const result = runExporter(scratch, filteredRunArgs(scratch, outcomesDir, ["--run-check", dbPath]));
      const doc = expectGood(result, "EV-43e filtered run");
      const filt1 = findRows(doc, (r) => r.area === "real_work" && rowKey(r) === "filt-1")[0];
      expect(filt1?.tasks).toBe(2);
      for (const row of findRows(doc, (r) => r.area === "real_work")) {
        expect(row.tasks).not.toBe(99);
      }
      // Differential: run real-work.ts directly on the clean rows only.
      const cleanDir = join(scratch.inputs, "clean-outcomes");
      mkdirSync(cleanDir, { recursive: true });
      const allRows = readJson(join(FIX, "outcome-input/ra-outcomes-2026-12-06.json")) as unknown as Json[];
      const cleanIds = new Set([101, 201, 202, 203, 204, 205]);
      const cleanRows = allRows.filter((r) => cleanIds.has(r.run_id as number));
      writeJson(join(cleanDir, "ra-outcomes-2026-12-06.json"), cleanRows);
      cpSync(join(FIX, "outcome-input/aa-reliability-2026-12-06.json"), join(cleanDir, "aa-reliability-2026-12-06.json"));
      cpSync(join(FIX, "outcome-input/allowed-routes-2026-12-06.json"), join(cleanDir, "allowed-routes-2026-12-06.json"));
      const lines: string[] = [];
      for (const name of ["ra-outcomes-2026-12-06.json", "aa-reliability-2026-12-06.json", "allowed-routes-2026-12-06.json"]) {
        const bytes = readFileSync(join(cleanDir, name));
        lines.push(`${createHash("sha256").update(bytes).digest("hex")}  ${bytes.length}  ${name}`);
      }
      const manifest = join(cleanDir, "MANIFEST-2026-12-06.txt");
      writeText(manifest, `${lines.join("\n")}\n`);
      const directOut = join(scratch.inputs, "direct-out");
      const direct = spawnSync(TSX_BIN, [REAL_WORK_TS, "--manifest", manifest, "--out", directOut], {
        cwd: HARNESS, encoding: "utf8", timeout: 120_000,
      });
      expect(direct.status, `EV-43e direct real-work.ts run must exit 0: ${direct.stderr}`).toBe(0);
      const directDoc = readJson(join(directOut, "real-work.json"));
      const directRow = (directDoc.producer as Json[]).find((r) => r.model === "opencode-go/filt-1");
      expect(directRow, "EV-43e direct producer row for filt-1").toBeDefined();
      expect(filt1!.tasks).toBe(directRow!.tasks);
      expect(filt1!.accepted).toBe(directRow!.accepted);
      expect(filt1!.gate_runs).toBe(directRow!.runs);
      expect(filt1!.known).toBe(Number(directRow!.pass) + Number(directRow!.fail));
      expect(filt1!.escapes).toBe(directRow!.escapes);
      expect(filt1!.provider_errors).toBe(directRow!.error);
      expect(filt1!.first_round_accepted).toBe((directRow!.first_round as Json).n);
    });
  });

  // EV-43f falsified by: a fallback to real-work.json under the filter key.
  it("EV-43f database present with missing outcome input exits 2 and publishes nothing", async () => {
    await check("EV-43f missing outcome input fails closed", () => {
      const scratch = makeScratch();
      const dbPath = join(scratch.inputs, "cost.sqlite");
      buildRunCheckDb(dbPath, join(FIX, "run-check-rows.json"), "full");
      const outcomesDir = copyOutcomes(scratch);
      const good = runExporter(scratch, filteredRunArgs(scratch, outcomesDir, ["--run-check", dbPath]), {}, "evidence-e43f-good.json");
      expect(good.status, "EV-43f RN-1 control must exit 0").toBe(0);
      const hostile = runExporter(scratch, filteredRunArgs(scratch, join(scratch.inputs, "no-outcomes"), ["--run-check", dbPath]), {}, "evidence-e43f-bad.json");
      expect(hostile.status, "EV-43f missing outcome input must exit 2").toBe(2);
      expect(existsSync(hostile.out)).toBe(false);
    });
  });

  // EV-43g falsified by: a hard-coded database path, or a named missing file that reads as no filter.
  it("EV-43g run-check flag beats seam; a named missing file exits 2; default path applies", async () => {
    await check("EV-43g run_check seams and default path", () => {
      const scratch = makeScratch();
      const outcomesDir = copyOutcomes(scratch);
      const dbPath = join(scratch.inputs, "cost.sqlite");
      buildRunCheckDb(dbPath, join(FIX, "run-check-rows.json"), "full");
      const seamOnly = runExporter(scratch, filteredRunArgs(scratch, outcomesDir), {
        BENCH_EVIDENCE_RUN_CHECK: dbPath,
      }, "evidence-e43g-seam.json");
      expect(expectGood(seamOnly, "EV-43g seam").real_work_filter).toBe("cost-order/run_check/1");
      const flagBeats = runExporter(scratch, filteredRunArgs(scratch, outcomesDir, ["--run-check", join(scratch.inputs, "missing.sqlite")]), {
        BENCH_EVIDENCE_RUN_CHECK: dbPath,
      }, "evidence-e43g-flag.json");
      expect(flagBeats.status, "EV-43g flag beats seam: the named missing flag path must exit 2 (FR-20)").toBe(2);
      expect(existsSync(flagBeats.out), "EV-43g flag missing path must publish nothing").toBe(false);
      expect(`${flagBeats.stdout}${flagBeats.stderr}`).toMatch(/run[_-]check/i);
      const seamMissing = runExporter(scratch, filteredRunArgs(scratch, outcomesDir), {
        BENCH_EVIDENCE_RUN_CHECK: join(scratch.inputs, "missing-seam.sqlite"),
      }, "evidence-e43g-seam-missing.json");
      expect(seamMissing.status, "EV-43g seam naming a missing file must exit 2 (FR-20)").toBe(2);
      expect(existsSync(seamMissing.out), "EV-43g seam missing path must publish nothing").toBe(false);
      const defaultDb = join(scratch.home, ".local/state/ra-quota/cost/cost-order.sqlite");
      mkdirSync(dirname(defaultDb), { recursive: true });
      buildRunCheckDb(defaultDb, join(FIX, "run-check-rows.json"), "full");
      const defaultRun = runExporter(scratch, filteredRunArgs(scratch, outcomesDir), {}, "evidence-e43g-default.json");
      expect(expectGood(defaultRun, "EV-43g default path").real_work_filter).toBe("cost-order/run_check/1");
    });
  });

  // EV-44 falsified by: the qualifies() rule drifting from MIN_COUNT 5.
  it("EV-44 real-work counts at five and not at four; a null rate never counts", async () => {
    await check("EV-44 real-work MIN_COUNT boundary", () => {
      const { doc } = goodRun(makeScratch());
      const gamma = findRows(doc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "gamma-3")[0];
      expect(gamma?.counted, "EV-44 gamma at four tasks must not count").toBe(false);
      expect(rowReason(gamma!)).not.toBe("");
      const delta = findRows(doc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "delta-4")[0];
      expect(delta?.counted, "EV-44 delta with a null rate must not count").toBe(false);
      const alpha = findRows(doc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "alpha-1")[0];
      expect(alpha?.counted, "EV-44 alpha routes mix high and xhigh").toBe(false);
      expect(rowReason(alpha!)).toBe("routes of mixed effort");
      const record = findRows(doc, (r) => r.area === "real_work" && r.role_type === "record" && rowKey(r) === "delta-4")[0];
      expect(record?.counted, "EV-44 record at four runs must not count").toBe(false);
      const acceptance = findRows(doc, (r) => r.area === "real_work" && r.role_type === "acceptance" && rowKey(r) === "beta-2")[0];
      expect(acceptance?.counted, "EV-44 acceptance at five runs must count").toBe(true);
    });
  });
});


describe("EV-50 to EV-53 coverage and read failures", () => {
  // EV-50 falsified by: a missing coverage cell, or a loose no-evidence shape.
  it("EV-50 coverage grid holds for every routed key and role type", async () => {
    await check("EV-50 coverage grid", () => {
      const keys = EXPECTED.routed_keys as string[];
      const roles = EXPECTED.role_types as string[];
      expect(keys.length * roles.length).toBe(EXPECTED.grid_cells);
      const { doc } = goodRun(makeScratch());
      const rows = doc.rows as Row[];
      const { covered } = coverageOf(rows, keys, roles);
      expect(covered).toBe(EXPECTED.grid_cells);
      assertCoverage(rows, keys, roles);
      const subq = findRows(doc, (r) => rowKey(r) === "subq-savant-1.4-free" && r.role_type === "build" && r.counted === false)[0];
      expect(subq?.effort).toBe("unrecorded");
      expect(subq?.area).toBe("batch");
      expect(subq?.suite ?? null).toBeNull();
      expect(subq?.evidence_date ?? null).toBeNull();
      expect(rowRoutes(subq!)).toEqual([]);
      expect(subq?.not_counted_reason).toBe("no evidence");
      expect(tokensNullish(subq?.tokens)).toBe(true);
      // FR-22 S6: the coverage identity holds the canonical id. The subq cell
      // resolves through the catalog to subquadratic/subq-savant-1.4.
      expect(subq?.model?.canonical_id, "EV-50 coverage identity holds the resolved canonical id").toBe("subquadratic/subq-savant-1.4");
      const alphaNoEvidence = findRows(doc, (r) => rowKey(r) === "alpha-1" && r.not_counted_reason === "no evidence" && r.area === "batch" && r.suite === null);
      for (const cell of alphaNoEvidence) {
        expect(cell.model?.canonical_id, "EV-50 alpha-1 coverage cells resolve to the routed canonical id").toBe("acme/alpha-1");
      }
    });
  });

  // EV-51 falsified by: a gap filled with a sibling model or family score.
  it("EV-51 a routed model with no evidence never takes a sibling score", async () => {
    await check("EV-51 no sibling fill", () => {
      const { doc } = goodRun(makeScratch());
      const subqRows = findRows(doc, (r) => rowKey(r) === "subq-savant-1.4-free");
      expect(subqRows.length).toBeGreaterThan(0);
      for (const row of subqRows) {
        expect(row.counted).toBe(false);
        expect(rowRoutes(row)).toEqual([]);
      }
      const countedSubq = subqRows.filter((r) => r.counted === true);
      expect(countedSubq.length).toBe(0);
    });
  });

  // EV-52 falsified by: an empty rows list, a copied previous row, or an empty list read as a renamed envelope.
  it("EV-52 empty routed list keeps rebuilt rows marked no evidence; a vanished previous row is not copied; renamed envelope exits 2", async () => {
    await check("EV-52 empty and renamed routed lists", () => {
      const scratch = makeScratch();
      const control = goodRun(scratch);
      expect((control.doc.rows as Row[]).length).toBeGreaterThan(0);
      const empty = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--routes", join(FIX, "routes-empty.json"),
        "--previous", previousArg(),
      ], {}, "evidence-empty.json");
      const emptyDoc = expectGood(empty, "EV-52 empty routes");
      const rows = emptyDoc.rows as Row[];
      expect(rows.length).toBeGreaterThan(0);
      const gone = findRows(emptyDoc, (r) => rowKey(r) === "gone-1");
      expect(gone.length, "EV-52 a previous row with no current source must not be copied").toBe(0);
      expect(rows.some((r) => r.counted === false && r.not_counted_reason === "no evidence")).toBe(true);
      const renamed = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--routes", join(FIX, "routes-renamed.json"),
      ], {}, "evidence-renamed.json");
      expect(renamed.status, "EV-52 renamed envelope must exit 2").toBe(2);
      expect(existsSync(renamed.out)).toBe(false);
      const missing = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--routes", join(scratch.inputs, "no-routes.json"),
      ], {}, "evidence-missing-routes.json");
      expect(missing.status, "EV-52 missing routes file must exit 2").toBe(2);
      expect(existsSync(missing.out)).toBe(false);
    });
  });

  // EV-53 falsified by: a failed catalog read that retires a route, or a named missing catalog that reads as no catalog.
  it("EV-53 failed catalog reads publish nothing; a named missing catalog exits 2; an unnamed path gives no catalog", async () => {
    await check("EV-53 catalog read failures", () => {
      const scratch = makeScratch();
      const control = goodRun(scratch);
      expect(control.doc.revision).toBe(1);
      const badCatalog = join(scratch.inputs, "catalog.bad.json");
      writeText(badCatalog, "not json {\n");
      const bad = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", badCatalog,
      ], {}, "evidence-badcat.json");
      expect(bad.status, "EV-53 unparseable catalog must exit 2").toBe(2);
      expect(existsSync(bad.out)).toBe(false);
      expect(`${bad.stdout}${bad.stderr}`).toMatch(/catalog/i);
      const renamed = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", join(FIX, "catalog-renamed.json"),
      ], {}, "evidence-rencat.json");
      expect(renamed.status, "EV-53 renamed catalog envelope must exit 2").toBe(2);
      expect(existsSync(renamed.out)).toBe(false);
      const missing = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", join(scratch.inputs, "no-catalog.json"), "--previous", previousArg(),
      ], {}, "evidence-nocat.json");
      expect(missing.status, "EV-53 a named missing catalog path must exit 2 (FR-20)").toBe(2);
      expect(existsSync(missing.out), "EV-53 named missing catalog must publish nothing").toBe(false);
      expect(`${missing.stdout}${missing.stderr}`).toMatch(/catalog/i);
      const unnamed = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--previous", previousArg(),
      ], {}, "evidence-nocat-unnamed.json");
      const missingDoc = expectGood(unnamed, "EV-53 unnamed catalog path gives no catalog");
      const alpha = findRows(missingDoc, (r) => rowKey(r) === "alpha-1" && r.effort === "high" && r.area === "batch" && rowSuiteId(r) === "build")[0];
      expect(alpha?.model?.canonical_id).toBe("old-corp/alpha-1");
      expect(alpha?.model?.family).toBe("OldAlpha");
      const shared = findRows(missingDoc, (r) => rowKey(r) === "shared-1" && r.area === "batch" && r.counted === true);
      expect(shared.length).toBeGreaterThanOrEqual(2);
      const withCatalog = goodRun(makeScratch()).doc;
      const alphaCat = findRows(withCatalog, (r) => rowKey(r) === "alpha-1" && r.effort === "high" && r.model?.canonical_id === "acme/alpha-1")[0];
      expect(alphaCat?.model?.family).toBe("Alpha");
    });
  });
});

describe("EV-60 to EV-66 requests", () => {
  // EV-60 falsified by: a missing requests key when no request source exists.
  it("EV-60 requests is an empty list with no request source", async () => {
    await check("EV-60 requests empty by default", () => {
      const { doc } = goodRun(makeScratch());
      expect(doc.requests).toEqual([]);
    });
  });

  // EV-61 falsified by: a dropped skipped answer (answers must equal requests by id).
  it("EV-61 answers equal requests by id, seven of seven", async () => {
    await check("EV-61 answer per request", () => {
      const scratch = makeScratch();
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", join(FIX, "requests.json"),
      ]);
      const doc = expectGood(result, "EV-61 run");
      const answers = doc.requests as Json[];
      expect(answers.length).toBe(EXPECTED.requests_count);
      const requestIds = (readJson(join(FIX, "requests.json")) as Json[]).map((r) => r.id).sort();
      const answerIds = answers.map((a) => a.id).sort();
      expect(answerIds).toEqual(requestIds);
      for (const answer of answers) {
        expect(Object.keys(answer).sort()).toEqual(["date", "id", "reason", "state"]);
        expect(["scored", "scheduled", "skipped"]).toContain(answer.state);
      }
    });
  });

  // EV-62 falsified by: a wrong or generic reason for the PM subq request.
  // FR-22 S5: the request key subq-savant-1.4 matches no routed derived key
  // (the routed key is subq-savant-1.4-free), so variants A and B take
  // unknown model key under the full-key comparison.
  it("EV-62 the PM subq request is skipped with the exact provider reason", async () => {
    await check("EV-62 PM request variants A, B and C", () => {
      const scratch = makeScratch();
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", join(FIX, "requests.json"),
      ]);
      const doc = expectGood(result, "EV-62 variant A run");
      const answers = doc.requests as Json[];
      const pm = answers.filter((a) => String(a.id).startsWith("pm-20261207-subq-"));
      expect(pm.length).toBe(6);
      for (const answer of pm) {
        expect(answer.state).toBe("skipped");
        expect(answer.reason).toBe("unknown model key");
      }
      const routesNoSubq = join(scratch.inputs, "routes-nosubq.json");
      const baseRoutes = (readJson(join(FIX, "routes.json")).allowedRoutes as string[]).filter((r) => !r.includes("subq-savant"));
      writeJson(routesNoSubq, { allowedRoutes: baseRoutes });
      const variantB = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", join(FIX, "requests.json"), "--routes", routesNoSubq,
      ], {}, "evidence-varb.json");
      const docB = expectGood(variantB, "EV-62 variant B run");
      const pmB = (docB.requests as Json[]).filter((a) => String(a.id).startsWith("pm-20261207-subq-"));
      expect(pmB.length).toBe(6);
      for (const answer of pmB) {
        expect(answer.state).toBe("skipped");
        expect(answer.reason).toBe("unknown model key");
      }
      const emptyCatalog = join(scratch.inputs, "catalog-empty.json");
      writeJson(emptyCatalog, { object: "list", data: [] });
      const variantC = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", emptyCatalog, "--requests", join(FIX, "requests.json"), "--routes", routesNoSubq,
      ], {}, "evidence-varc.json");
      const docC = expectGood(variantC, "EV-62 variant C run");
      const pmC = (docC.requests as Json[]).filter((a) => String(a.id).startsWith("pm-20261207-subq-"));
      expect(pmC.length).toBe(6);
      for (const answer of pmC) {
        expect(answer.state).toBe("skipped");
        expect(answer.reason).toBe("unknown model key");
      }
    });
  });

  // EV-63 falsified by: a hang, or a scheduled answer for a scorable request.
  it("EV-63 the scorable synthetic request is scored on the evidence date", async () => {
    await check("EV-63 scored request date", () => {
      const scratch = makeScratch();
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", join(FIX, "requests.json"),
      ]);
      const doc = expectGood(result, "EV-63 run");
      const answer = (doc.requests as Json[]).find((a) => a.id === "syn-20261201-alpha-build");
      expect(answer?.state).toBe("scored");
      expect(answer?.date).toBe(EXPECTED.syn_request_date);
    });
  });

  // EV-64 falsified by: an old score that acknowledges a newer request.
  it("EV-64 stale evidence and wrong effort never score a request", async () => {
    await check("EV-64 request date and effort match", () => {
      const scratch = makeScratch();
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", join(FIX, "requests-edge.json"),
      ]);
      const doc = expectGood(result, "EV-64 run");
      const byId = Object.fromEntries((doc.requests as Json[]).map((a) => [a.id, a]));
      expect(byId["edge-stale-alpha"]?.state).not.toBe("scored");
      expect(byId["edge-wrong-effort"]?.state).not.toBe("scored");
      expect(byId["edge-ok-beta"]?.state).toBe("scored");
      expect(byId["edge-ok-beta"]?.date).toBe("2026-12-04");
      const sameDay = byId["edge-sameday"] as Json;
      expect(sameDay).toBeDefined();
      expect(["scored", "scheduled", "skipped"]).toContain(sameDay.state);
    });
  });

  // EV-65 falsified by: a crash or a dropped request on an unknown key, effort or role.
  it("EV-65 unknown key, effort and role type give skipped answers with the rule name", async () => {
    await check("EV-65 unknown request fields", () => {
      const scratch = makeScratch();
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", join(FIX, "requests-edge.json"),
      ]);
      const doc = expectGood(result, "EV-65 run");
      const byId = Object.fromEntries((doc.requests as Json[]).map((a) => [a.id, a]));
      expect(byId["edge-unknown-key"]?.state).toBe("skipped");
      expect(String(byId["edge-unknown-key"]?.reason)).toMatch(/unknown model key/i);
      expect(byId["edge-unknown-effort"]?.state).toBe("skipped");
      expect(String(byId["edge-unknown-effort"]?.reason)).toMatch(/unknown effort/i);
      expect(byId["edge-unknown-role"]?.state).toBe("skipped");
      expect(String(byId["edge-unknown-role"]?.reason)).toMatch(/unknown role/i);
    });
  });

  // EV-66 falsified by: a silent merge or drop of a malformed request file.
  it("EV-66 malformed request files fail closed or answer every request", async () => {
    await check("EV-66 malformed requests", () => {
      const scratch = makeScratch();
      const control = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", join(FIX, "requests.json"),
      ], {}, "evidence-e66-control.json");
      expect(control.status, "EV-66 RN-1 control must exit 0").toBe(0);
      const badJson = join(scratch.inputs, "requests.bad.json");
      writeText(badJson, "not json {\n");
      const bad1 = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", badJson,
      ], {}, "evidence-e66-bad.json");
      expect(bad1.status, "EV-66 bad JSON must exit 2").toBe(2);
      expect(existsSync(bad1.out)).toBe(false);
      const nonList = join(scratch.inputs, "requests-obj.json");
      writeJson(nonList, { requests: [] });
      const bad2 = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", nonList,
      ], {}, "evidence-e66-obj.json");
      expect(bad2.status, "EV-66 non-list must exit 2").toBe(2);
      expect(existsSync(bad2.out)).toBe(false);
      const dup = join(scratch.inputs, "requests-dup.json");
      writeJson(dup, [
        { id: "dup-1", model_key: "alpha-1", effort: "unrecorded", role_type: "build", requested_at: "2026-12-01" },
        { id: "dup-1", model_key: "alpha-1", effort: "unrecorded", role_type: "build", requested_at: "2026-12-01" },
      ]);
      const dupRun = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", dup,
      ], {}, "evidence-e66-dup.json");
      const dupOk = dupRun.status === 2 && !existsSync(dupRun.out);
      const dupAnswers = dupRun.status === 0
        ? (readJson(dupRun.out).requests as Json[]).filter((a) => a.id === "dup-1").length
        : 0;
      expect(dupOk || dupAnswers === 2, "EV-66 duplicate id must exit 2 or answer each request").toBe(true);
      const listRole = join(scratch.inputs, "requests-listrole.json");
      writeJson(listRole, [
        { id: "lr-1", model_key: "alpha-1", effort: "unrecorded", role_type: ["build", "tests"], requested_at: "2026-12-01" },
      ]);
      const listRun = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", listRole,
      ], {}, "evidence-e66-list.json");
      const listOk = listRun.status === 2 && !existsSync(listRun.out);
      const listSkipped = listRun.status === 0
        ? (readJson(listRun.out).requests as Json[]).some((a) => a.id === "lr-1" && a.state === "skipped")
        : false;
      expect(listOk || listSkipped, "EV-66 role_type list must exit 2 or skip that id").toBe(true);
    });
  });
});

describe("EV-70 to EV-90 read failures and committed file", () => {
  // EV-70 falsified by: a vacuous loop over the matrix, or a partial write on failure.
  it("EV-70 read-failure matrix per source and failure kind", async () => {
    await check("EV-70 read failure matrix", () => {
      type MatrixRow = { source: string; flag: string; kind: string; path: (s: Scratch) => string; token: RegExp };
      const renamedBenchmark = (s: Scratch): string => {
        const doc = readJson(join(FIX, "benchmark.json"));
        doc.entries = doc.models;
        delete doc.models;
        const p = join(s.inputs, "benchmark-renamed.json");
        writeJson(p, doc);
        return p;
      };
      const renamedTracks = (s: Scratch): string => {
        const doc = readJson(join(FIX, "tracks.json"));
        doc.suites = doc.tracks;
        delete doc.tracks;
        const p = join(s.inputs, "tracks-renamed.json");
        writeJson(p, doc);
        return p;
      };
      const renamedReview = (s: Scratch): string => {
        const doc = readJson(join(FIX, "review.json"));
        doc.route_list = doc.routes;
        delete doc.routes;
        const p = join(s.inputs, "review-renamed.json");
        writeJson(p, doc);
        return p;
      };
      const renamedReal = (s: Scratch): string => {
        const doc = readJson(join(FIX, "real-work.json"));
        doc.producers = doc.producer;
        delete doc.producer;
        const p = join(s.inputs, "real-work-renamed.json");
        writeJson(p, doc);
        return p;
      };
      const sources: Array<Omit<MatrixRow, "kind" | "path"> & { paths: Record<string, (s: Scratch) => string> }> = [
        { source: "benchmark", flag: "--benchmark", token: /benchmark/i, paths: {
          missing: (s) => join(s.inputs, "no-benchmark.json"),
          badjson: () => join(FIX, "benchmark.bad"),
          renamed: renamedBenchmark,
        } },
        { source: "tracks", flag: "--tracks", token: /tracks/i, paths: {
          missing: (s) => join(s.inputs, "no-tracks.json"),
          badjson: (s) => { const p = join(s.inputs, "tracks.bad.json"); writeText(p, "not json {\n"); return p; },
          renamed: renamedTracks,
        } },
        { source: "review", flag: "--review", token: /review/i, paths: {
          missing: (s) => join(s.inputs, "no-review.json"),
          badjson: (s) => { const p = join(s.inputs, "review.bad.json"); writeText(p, "not json {\n"); return p; },
          renamed: renamedReview,
        } },
        { source: "real-work", flag: "--real-work", token: /real[-_]work/i, paths: {
          missing: (s) => join(s.inputs, "no-real-work.json"),
          badjson: (s) => { const p = join(s.inputs, "real-work.bad.json"); writeText(p, "not json {\n"); return p; },
          renamed: renamedReal,
        } },
        { source: "routes", flag: "--routes", token: /routes/i, paths: {
          missing: (s) => join(s.inputs, "no-routes.json"),
          badjson: () => join(FIX, "routes.bad"),
          renamed: () => join(FIX, "routes-renamed.json"),
        } },
      ];
      const rows: MatrixRow[] = [];
      for (const src of sources) {
        for (const kind of ["missing", "badjson", "renamed"]) {
          rows.push({ source: src.source, flag: src.flag, kind, path: src.paths[kind], token: src.token });
        }
      }
      expect(rows.length).toBe(EXPECTED.matrix_rows);
      const scratch = makeScratch();
      const control = goodRun(scratch);
      expect(control.doc.revision).toBe(1);
      for (const row of rows) {
        const path = row.path(scratch);
        const out = join(scratch.outDir, `evidence-matrix-${row.source}-${row.kind}.json`);
        writeText(out, "sentinel-bytes\n");
        const res = spawnSync("python3", ["harness/export-evidence.py", "--out", out,
          "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
          "--catalog", catalogArg(), "--previous", previousArg(), row.flag, path], {
          cwd: scratch.repo, env: childEnv(scratch), encoding: "utf8", timeout: 120_000,
        });
        expect(res.status, `EV-70 ${row.source}/${row.kind} must exit 2`).toBe(2);
        expect(readFileSync(out, "utf8"), `EV-70 ${row.source}/${row.kind} must publish nothing`).toBe("sentinel-bytes\n");
        expect(`${res.stdout}${res.stderr}`, `EV-70 ${row.source}/${row.kind} must name the source`).toMatch(row.token);
        expect(`${res.stdout}${res.stderr}`).not.toContain("export-evidence.py");
      }
    });
  });

  // EV-80 falsified by: a hostile source row copied whole into the output.
  it("EV-80 hostile source fields never reach the output", async () => {
    await check("EV-80 hostile row fields filtered", () => {
      const bench = readJson(join(FIX, "benchmark.json"));
      const hostile = JSON.parse(JSON.stringify(bench.models[0])) as Json;
      hostile.id = "hostile-1";
      hostile.provider_model = "opencode-go/hostile-1#high";
      hostile.new_lines = 7;
      hostile.witness = "witness-text";
      hostile.operator = "operator-text";
      hostile.note = "/home/daniebo/private/hostile-note";
      bench.models = [hostile];
      const scratch = makeScratch({ overrides: { "docs/assets/data/benchmark.json": bench } });
      const { result } = goodRun(scratch);
      const text = readFileSync(result.out, "utf8");
      expect(text).not.toContain("new_lines");
      expect(text).not.toContain("witness-text");
      expect(text).not.toContain("operator-text");
      expect(text).not.toContain("/home/daniebo/private");
      expect(text).not.toContain("hostile-note");
    });
  });

  // EV-81 falsified by: a leaking field in the exporter output.
  it("EV-81 leak check passes over the exporter output", async () => {
    await check("EV-81 leak check on output", () => {
      const scratch = makeScratch();
      const { result } = goodRun(scratch);
      const privateDir = join(scratch.root, "private");
      mkdirSync(privateDir, { recursive: true });
      cpSync(result.out, join(scratch.repo, "docs/assets/data/evidence.json"));
      git(scratch.repo, ["add", "docs/assets/data/evidence.json"]);
      const res = spawnSync(TSX_BIN, [LEAK_CHECK, "--private", privateDir, "--repo", scratch.repo], {
        cwd: HARNESS, encoding: "utf8", timeout: 120_000,
      });
      expect(res.status, `EV-81 leak check must exit 0: ${res.stdout} ${res.stderr}`).toBe(0);
    });
  });

  // EV-82 falsified by: a leak check that never bites on a planted private path.
  it("EV-82 leak check bites on a planted private path (control first)", async () => {
    await check("EV-82 leak check control", () => {
      const scratch = makeScratch();
      const { result } = goodRun(scratch);
      const privateDir = join(scratch.root, "private");
      mkdirSync(privateDir, { recursive: true });
      cpSync(result.out, join(scratch.repo, "docs/assets/data/evidence.json"));
      git(scratch.repo, ["add", "docs/assets/data/evidence.json"]);
      const clean = spawnSync(TSX_BIN, [LEAK_CHECK, "--private", privateDir, "--repo", scratch.repo], {
        cwd: HARNESS, encoding: "utf8", timeout: 120_000,
      });
      expect(clean.status, "EV-82 clean control must exit 0").toBe(0);
      const doc = readJson(result.out);
      doc.rows[0].model.key = `${privateDir}/planted`;
      writeJson(join(scratch.repo, "docs/assets/data/evidence.json"), doc);
      git(scratch.repo, ["add", "docs/assets/data/evidence.json"]);
      const planted = spawnSync(TSX_BIN, [LEAK_CHECK, "--private", privateDir, "--repo", scratch.repo], {
        cwd: HARNESS, encoding: "utf8", timeout: 120_000,
      });
      expect(planted.status, "EV-82 planted path must exit non-zero").not.toBe(0);
    });
  });

  // EV-90 falsified by: a committed file that drifts from the shape table.
  it("EV-90 the committed evidence file matches the shape table", async () => {
    await check("EV-90 committed file shape", () => {
      expect(existsSync(LIVE_EVIDENCE), "EV-90 docs/assets/data/evidence.json must exist (Green task 1.7)").toBe(true);
      const doc = readJson(LIVE_EVIDENCE);
      const defects = validateEvidence(doc);
      expect(defects, `EV-90 defects: ${defects.join(", ")}`).toEqual([]);
      const keys = Object.keys(doc).sort();
      const allowed = [...ALLOWED_KEYS].sort();
      for (const key of keys) expect(allowed).toContain(key);
      expect((doc.rows as Row[]).length).toBeGreaterThan(0);
    });
  });

  // EV-90b falsified by: a publish output that fails the shape table.
  it("EV-90b a published fixture matches the shape table", async () => {
    await check("EV-90b published fixture shape", () => {
      const dir = mkdtempSync(join(tmpdir(), "bench-evidence-published-"));
      try {
        const doc = goodEvidenceDoc();
        const evidencePath = join(dir, "evidence.json");
        writeJson(evidencePath, doc);
        const duelModule = resolve(HARNESS, "duel_ratings.py");
        const duelFixture = resolve(HARNESS, "tests/meta/fixtures/duel-ratings/duel-results-build.json");
        const res = spawnSync(
          "python3",
          [duelModule, "publish", "--duel-results", duelFixture,
           "--evidence", evidencePath, "--export-date", "2026-12-19"],
          {
            cwd: dir,
            env: { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8", HOME: join(dir, "home") },
            encoding: "utf8",
            timeout: 120_000,
          },
        );
        expect(res.status, `publish exit; stderr=${res.stderr}`).toBe(0);
        const published = readJson(evidencePath);
        expect(validateEvidence(published), `EV-90b defects: ${validateEvidence(published).join(", ")}`).toEqual([]);
        expect(Array.isArray(published.ratings)).toBe(true);
        expect(published.ratings.length).toBeGreaterThan(0);
        expect(published.ratings_window).toEqual({ from: "2026-09-20", to: "2026-12-19" });
        const keys = Object.keys(published);
        expect(keys.indexOf("ratings_window")).toBe(keys.indexOf("ratings") + 1);
        for (const entry of published.ratings as Json[]) {
          expect(entry.cost.tokens_in, "a missing cost database keeps tokens null").toBeNull();
          expect(entry.cost.tokens_out).toBeNull();
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});

describe("guards that pass at Red", () => {
  // EV-G1 falsified by: an unparseable fixture, or a count drift from the labeled count.
  it("EV-G1 every fixture parses and the count equals the labeled count", async () => {
    await check("EV-G1 fixture parse and count", () => {
      const found: string[] = [];
      const walk = (d: string): void => {
        for (const name of readdirSync(d)) {
          const full = join(d, name);
          if (statSync(full).isDirectory()) walk(full);
          else if (full.endsWith(".json")) found.push(full);
        }
      };
      walk(FIX);
      for (const file of found) readJson(file);
      expect(found.length).toBe(EXPECTED.fixture_json_count);
      expect(found.length).toBeGreaterThanOrEqual(12);
    });
  });

  // EV-G2 falsified by: a coverage helper that passes on an empty rows list (A4).
  it("EV-G2 the coverage helper fails on empty rows", async () => {
    await check("EV-G2 coverage helper on empty rows", () => {
      const keys = EXPECTED.routed_keys as string[];
      const roles = EXPECTED.role_types as string[];
      const { covered } = coverageOf([], keys, roles);
      expect(covered).toBe(0);
      expect(() => assertCoverage([], keys, roles)).toThrow();
    });
  });

  // EV-G3 falsified by: a key table with fewer rows than the labeled minimum.
  it("EV-G3 the key table holds at least the labeled minimum", async () => {
    await check("EV-G3 key table size", () => {
      const table = EXPECTED.key_table as Json[];
      expect(table.length).toBeGreaterThanOrEqual(Number(EXPECTED.key_table_min));
      for (const entry of table) {
        expect(entry.key).toBe(deriveRoute(String(entry.route)).key);
        expect(entry.effort).toBe(deriveRoute(String(entry.route)).effort);
      }
    });
  });

  // EV-G4 falsified by: a scratch builder that leaves a dirty tree.
  it("EV-G4 the scratch builder gives a clean tree", async () => {
    await check("EV-G4 scratch builder clean tree", () => {
      const scratch = makeScratch();
      const status = git(scratch.repo, ["status", "--porcelain"]);
      expect(status).toBe("");
    });
  });

  // EV-G5 falsified by: a test that edits a fixture or writes the live evidence file.
  it("EV-G5 fixture and live evidence hashes are unchanged", async () => {
    await check("EV-G5 no fixture or live writes", () => {
      expect(hashTree(FIX)).toBe(FIXTURE_HASH_BEFORE);
      const liveNow = existsSync(LIVE_EVIDENCE)
        ? createHash("sha256").update(readFileSync(LIVE_EVIDENCE)).digest("hex")
        : "absent";
      expect(liveNow).toBe(LIVE_HASH_BEFORE);
    });
  });

  // EV-G6 falsified by: a shape validator that passes a bad copy (A4).
  it("EV-G6 the EV-90 validator rejects each bad copy", async () => {
    await check("EV-G6 validator bad copies", () => {
      const good = publishedEvidenceDoc();
      expect(validateEvidence(good), "EV-G6 good doc must pass").toEqual([]);
      const badCopies: Array<[string, (d: Json) => void]> = [
        ["removed key", (d) => { delete d.ratings; }],
        ["extra key", (d) => { d.generated_at = "2026-12-09T00:00:00Z"; }],
        ["rows empty", (d) => { d.rows = []; }],
        ["revision zero", (d) => { d.revision = 0; }],
        ["tokens string", (d) => { d.rows[0].tokens = "many"; }],
        ["filter null", (d) => { d.real_work_filter = null; }],
        ["filter empty", (d) => { d.real_work_filter = ""; }],
        ["filter other string", (d) => { d.real_work_filter = "other/filter/9"; }],
        ["effort empty", (d) => { d.rows[0].effort = ""; }],
        ["ratings not array", (d) => { d.ratings = {}; }],
        ["rating entry not object", (d) => { d.ratings = [null]; }],
        ["rating keys", (d) => { delete d.ratings[0].cost; }],
        ["rating entry extra key", (d) => { d.ratings[0].extra = 1; }],
        ["rating model not object", (d) => { d.ratings[0].model = "x"; }],
        ["rating model keys", (d) => { d.ratings[0].model.extra = "x"; }],
        ["rating model key", (d) => { d.ratings[0].model.key = ""; }],
        ["rating effort", (d) => { d.ratings[0].effort = ""; }],
        ["rating role_type", (d) => { d.ratings[0].role_type = 7; }],
        ["rating value type", (d) => { d.ratings[0].rating = "0.5"; }],
        ["rating low type", (d) => { d.ratings[0].low = "0.1"; }],
        ["rating high type", (d) => { d.ratings[0].high = null; }],
        ["rating low above rating", (d) => { d.ratings[0].low = 0.6; }],
        ["rating above high", (d) => { d.ratings[0].high = 0.4; }],
        ["rating duels type", (d) => { d.ratings[0].duels = 12.5; }],
        ["rating duels floor", (d) => { d.ratings[0].duels = 11; }],
        ["provisional duels floor", (d) => { Object.assign(d.ratings[0], { provisional: true, duels: 3 }); }],
        ["confirmed duels floor", (d) => { Object.assign(d.ratings[0], { provisional: false, duels: 11 }); }],
        ["provisional type", (d) => { d.ratings[0].provisional = "true"; }],
        ["rating cost keys", (d) => { d.ratings[0].cost.extra = 1; }],
        ["rating cost not object", (d) => { d.ratings[0].cost = null; }],
        ["rating cost accepted", (d) => { d.ratings[0].cost.accepted = -1; }],
        ["rating cost tokens_in", (d) => { d.ratings[0].cost.tokens_in = -1; }],
        ["rating cost tokens_out", (d) => { d.ratings[0].cost.tokens_out = 1.5; }],
        ["rating window shape", (d) => { d.ratings[0].window = []; }],
        ["rating window keys", (d) => { d.ratings[0].window.extra = "x"; }],
        ["rating window from", (d) => { d.ratings[0].window.from = "2026/09/20"; }],
        ["rating window to", (d) => { d.ratings[0].window.to = "2026-9-20"; }],
        ["rating window invalid day", (d) => { d.ratings[0].window.to = "2026-09-31"; }],
        ["rating window order", (d) => { d.ratings[0].window.from = "2026-12-20"; }],
        ["ratings_window shape", (d) => { d.ratings_window = []; }],
        ["ratings_window keys", (d) => { d.ratings_window.extra = "x"; }],
        ["ratings_window from", (d) => { d.ratings_window.from = "2026/09/20"; }],
        ["ratings_window to", (d) => { d.ratings_window.to = "2026-9-20"; }],
        ["ratings_window order", (d) => { d.ratings_window.from = "2026-12-20"; }],
      ];
      expect(badCopies.length).toBe(44);
      for (const [label, mutate] of badCopies) {
        const copy = JSON.parse(JSON.stringify(good)) as Json;
        mutate(copy);
        expect(validateEvidence(copy), `EV-G6 bad copy ${label}`).not.toEqual([]);
      }
    });
  });

  // EV-G7 falsified by: the suite running as root, which ignores the EV-43d file modes.
  it("EV-G7 the suite does not run as root", async () => {
    await check("EV-G7 not root", () => {
      if (typeof process.getuid === "function") expect(process.getuid()).not.toBe(0);
    });
  });
});

const RUNS_FIX = join(FIX, "runs");

function fr13Entry(
  id: string,
  route: string,
  runIds: string[],
  opts: { fixtureRevision?: number; regraded?: boolean; decoyDate?: string } = {},
): Json {
  return {
    id,
    name: id,
    provider_model: route,
    score: { total: 80 },
    usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
    ranked: true,
    trust: { rankable: true },
    fixture_revision: opts.fixtureRevision ?? 2,
    sources: {
      agent: `runs/${runIds[0]}`,
      regrade: opts.regraded ? "runs/regrade-fr13" : `runs/${runIds[0]}`,
    },
    repeats: {
      n: runIds.length,
      runs: runIds,
      totals: runIds.map(() => 80),
      median: 80,
      worst: 80,
    },
    ...(opts.decoyDate ? { evidence_date: opts.decoyDate } : {}),
  };
}

function fr13Scratch(models: Json[]): Scratch {
  return makeScratch({
    overrides: { "docs/assets/data/benchmark.json": { schema: 1, models } },
  });
}

/** Run with BENCH_EVIDENCE_RUNS at the fixture runs folder (FR-13 seam). */
function runFr13(
  scratch: Scratch,
  extraArgs: string[] = [],
  outName = "evidence-fr13.json",
): { result: RunResult; doc: Json } {
  const result = runExporter(
    scratch,
    ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogForScratch(scratch), ...extraArgs],
    { BENCH_EVIDENCE_RUNS: RUNS_FIX },
    outName,
  );
  return { result, doc: expectGood(result, "FR-13 run") };
}

function fr13Row(doc: Json, topic: string): Row {
  return oneRow(
    doc,
    (r) => r.area === "batch" && rowSuiteId(r) === "build" && rowKey(r) === topic,
    `FR-13 ${topic}`,
  );
}

function runById(row: Row, runId: string): Json {
  const run = ((row.runs as Json[]) ?? []).find((r) => r.run_id === runId);
  expect(run, `run ${runId} must stay in the row`).toBeDefined();
  return run!;
}

function fr14Producer(model: string, routes: string[], tasks = 6): Json {
  return {
    model,
    kind: "producer",
    routes,
    roles: ["green"],
    tasks,
    accepted: tasks,
    first_round: { value: 1, n: tasks },
    mean_rework: 0,
    cleanup_share: 0,
    tokens_per_accepted: null,
    runs: 3,
    pass: tasks,
    fail: 0,
    error: 0,
    no_result: 0,
    blocking_findings: 0,
    escapes: 0,
    pass_rate: { value: 1, n: tasks },
    net_score: 1,
    allowed: true,
    not_for_verdicts: false,
    rank: null,
    rate_count: tasks,
  };
}

function fr14RealWorkScratch(producers: Json[]): Scratch {
  return makeScratch({
    overrides: {
      "docs/assets/data/real-work.json": {
        schema: "model-guide-real-work/2",
        source: { read_date: "2026-12-01", export_date: "2026-12-05" },
        producer: producers,
        checker: [],
      },
    },
  });
}

describe("EV-100 to EV-118 FR-13 run date and FR-14 run effort", () => {
  // EV-100 falsified by: a source date or a local-time date used in place of the UTC session date.
  it("EV-100 a dated run takes the UTC date of info.time.created; row evidence_date is the newest", async () => {
    await check("EV-100 dated run and row date", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr13-date", "opencode-go/fr13-date#high", ["fr13-date-r1", "fr13-date-r2"], { decoyDate: "2026-12-01" }),
      ]);
      const { doc } = runFr13(scratch);
      const row = fr13Row(doc, "fr13-date");
      // fr13-date-r1 starts 2026-12-05T01:30:00Z, so its UTC date is 2026-12-05.
      expect(runById(row, "fr13-date-r1").date).toBe("2026-12-05");
      expect(runById(row, "fr13-date-r2").date).toBe("2026-12-03");
      expect(row.evidence_date).toBe("2026-12-05");
      expect(row.counted).toBe(true);
      expect(row.effort).toBe("default");
    });
  });

  // EV-101 falsified by: a run with no session export dropped, or given the source date.
  it("EV-101 a run with no session export gets date null and stays in the row", async () => {
    await check("EV-101 no session export gives null date", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr13-nodate", "opencode-go/fr13-nodate#medium", ["fr13-nodate-r1", "fr13-nodate-r2"], { decoyDate: "2026-12-02" }),
      ]);
      const { doc } = runFr13(scratch);
      const row = fr13Row(doc, "fr13-nodate");
      expect(runById(row, "fr13-nodate-r1").date ?? null).toBeNull();
      expect(runById(row, "fr13-nodate-r2").date ?? null).toBeNull();
      expect(row.evidence_date ?? null).toBeNull();
      expect(row.counted).toBe(true);
      expect(row.effort).toBe("medium");
    });
  });

  // EV-102 falsified by: the regrade or export date used in place of the agent run date.
  it("EV-102 a regraded run keeps the agent run date from its session export", async () => {
    await check("EV-102 regraded run keeps agent date", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr13-regrade", "opencode-go/fr13-regrade#medium", ["fr13-regrade-r1"], { regraded: true, decoyDate: "2026-12-05" }),
      ]);
      const { doc } = runFr13(scratch);
      const row = fr13Row(doc, "fr13-regrade");
      const run = runById(row, "fr13-regrade-r1");
      expect(run.state).toBe("regraded");
      expect(run.date).toBe("2026-11-30");
      expect(row.evidence_date).toBe("2026-11-30");
      expect(row.effort).toBe("default");
      expect(row.counted).toBe(true);
    });
  });

  // EV-103 falsified by: a withdrawn run date becoming the row evidence_date, or its record effort ignored for row effort.
  it("EV-103 a withdrawn run is ignored for row evidence_date; its record effort still gives the row effort", async () => {
    await check("EV-103 withdrawn run date and record effort", () => {
      const scratch = makeScratch();
      const { doc } = runFr13(scratch, ["--previous", previousArg()], "evidence-fr13-withdrawn.json");
      const gamma = findRows(
        doc,
        (r) => r.area === "batch" && rowSuiteId(r) === "build" && rowKey(r) === "gamma-3" && ((r.runs as Json[]) ?? []).some((run) => run.run_id === "g-run-new"),
      )[0];
      expect(gamma, "EV-103 gamma row with g-run-new must exist").toBeDefined();
      const oldRun = runById(gamma!, "g-run-old");
      expect(oldRun.state).toBe("withdrawn");
      expect(oldRun.date).toBe("2026-12-06");
      expect(runById(gamma!, "g-run-new").date).toBe("2026-12-02");
      expect(gamma!.evidence_date).toBe("2026-12-02");
      expect(gamma!.effort).toBe("default");

      const scratch2 = fr13Scratch([
        fr13Entry("fr13-wd", "opencode-go/fr13-wd#high", ["fr13-wd-r1"], { fixtureRevision: 1, decoyDate: "2026-12-01" }),
      ]);
      const { doc: doc2 } = runFr13(scratch2, [], "evidence-fr13-allwithdrawn.json");
      const wdRow = fr13Row(doc2, "fr13-wd");
      const wdRun = runById(wdRow, "fr13-wd-r1");
      expect(wdRun.state).toBe("withdrawn");
      expect(wdRun.date).toBe("2026-12-06");
      expect(wdRow.evidence_date ?? null).toBeNull();
      expect(wdRow.effort, "EV-103 the withdrawn run record gives low; the record wins over the #high suffix").toBe("low");
      expect(wdRow.counted).toBe(false);
    });
  });

  // EV-104 falsified by: the route effort kept over a named run effort on every run.
  it("EV-104 a named effort on all runs becomes the row effort", async () => {
    await check("EV-104 named effort on all runs", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr13-effortall", "opencode-go/fr13-effortall", ["fr13-effortall-r1", "fr13-effortall-r2"], { decoyDate: "2026-12-01" }),
      ]);
      const { doc } = runFr13(scratch);
      const row = fr13Row(doc, "fr13-effortall");
      expect(row.effort).toBe("medium");
      expect(row.counted).toBe(true);
      expect(runById(row, "fr13-effortall-r1").date).toBe("2026-12-02");
      expect(runById(row, "fr13-effortall-r2").date).toBe("2026-12-03");
      expect(row.evidence_date).toBe("2026-12-03");
    });
  });

  // EV-105 falsified by: a named effort and a default run merged into one counted row.
  it("EV-105 a named effort plus a default run gives mixed run effort", async () => {
    await check("EV-105 named plus default is mixed", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr13-effortsome", "opencode-go/fr13-effortsome", ["fr13-effortsome-r1", "fr13-effortsome-r2"]),
      ]);
      const { doc } = runFr13(scratch);
      const row = fr13Row(doc, "fr13-effortsome");
      expect(row.counted).toBe(false);
      expect(rowReason(row)).toBe("mixed run effort");
      expect(row.effort).toBe("unrecorded");
      expect(runById(row, "fr13-effortsome-r1").date).toBe("2026-12-03");
      expect(runById(row, "fr13-effortsome-r2").date).toBe("2026-12-04");
    });
  });

  // EV-106 falsified by: two named efforts merged or guessed into one counted row.
  it("EV-106 two different named efforts give counted false with mixed run effort", async () => {
    await check("EV-106 mixed run effort", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr13-mixed", "opencode-go/fr13-mixed", ["fr13-mixed-r1", "fr13-mixed-r2"]),
      ]);
      const { doc } = runFr13(scratch);
      const row = fr13Row(doc, "fr13-mixed");
      expect(row.counted).toBe(false);
      expect(rowReason(row)).toBe("mixed run effort");
      expect(row.effort).toBe("unrecorded");
      expect(runById(row, "fr13-mixed-r1").date).toBe("2026-12-02");
      expect(runById(row, "fr13-mixed-r2").date).toBe("2026-12-03");
    });
  });

  // EV-107 falsified by: a null identity variant with a default session variant ignored.
  it("EV-107 a null record variant with a default session variant gives effort default", async () => {
    await check("EV-107 silent record gives default effort", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr13-silent", "opencode-go/fr13-silent", ["fr13-silent-r1"]),
      ]);
      const { doc } = runFr13(scratch);
      const row = fr13Row(doc, "fr13-silent");
      expect(row.effort).toBe("default");
      expect(row.counted).toBe(true);
      expect(runById(row, "fr13-silent-r1").date).toBe("2026-12-01");
      expect(row.evidence_date).toBe("2026-12-01");
    });
  });

  // EV-108 falsified by: a route-suffix effort kept over a giving default record.
  it("EV-108 a default record wins over the route-suffix effort", async () => {
    await check("EV-108 record wins over suffix", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr13-suffix", "opencode-go/fr13-suffix#high", ["fr13-suffix-r1"]),
      ]);
      const { doc } = runFr13(scratch);
      const row = fr13Row(doc, "fr13-suffix");
      expect(row.effort).toBe("default");
      expect(row.counted).toBe(true);
      expect(row.evidence_date).toBe("2026-12-02");
    });
  });

  // EV-109 falsified by: a revision reset, a jump over 3, or FR-13 dates changed at revision 3.
  it("EV-109 revision rises by 1 over a previous revision 2 file to revision 3", async () => {
    await check("EV-109 revision 3 over previous rev2", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr13-date", "opencode-go/fr13-date#high", ["fr13-date-r1", "fr13-date-r2"], { decoyDate: "2026-12-01" }),
      ]);
      const { doc } = runFr13(scratch, ["--previous", join(FIX, "previous-rev2.json")], "evidence-fr13-rev3.json");
      expect(doc.revision).toBe(3);
      const row = fr13Row(doc, "fr13-date");
      expect(runById(row, "fr13-date-r1").date).toBe("2026-12-05");
      expect(row.evidence_date).toBe("2026-12-05");
      expect(row.effort).toBe("default");
    });
  });

  // EV-110 falsified by: the env seam ignored, or the env seam beating the --runs-dir flag.
  it("EV-110 BENCH_EVIDENCE_RUNS works and the --runs-dir flag beats the seam", async () => {
    await check("EV-110 runs seam flag and env", () => {
      const entry = fr13Entry("fr13-date", "opencode-go/fr13-date#high", ["fr13-date-r1", "fr13-date-r2"], { decoyDate: "2026-12-01" });
      const envScratch = fr13Scratch([entry]);
      const envRun = runFr13(envScratch, [], "evidence-fr13-env.json");
      expect(runById(fr13Row(envRun.doc, "fr13-date"), "fr13-date-r1").date).toBe("2026-12-05");

      const flagScratch = fr13Scratch([entry]);
      const flagDir = join(flagScratch.inputs, "runs-flag");
      cpSync(RUNS_FIX, flagDir, { recursive: true });
      const emptyDir = join(flagScratch.inputs, "runs-empty");
      mkdirSync(emptyDir, { recursive: true });
      const flagResult = runExporter(
        flagScratch,
        ["--clock", String(EXPECTED.clock), "--bench-commit", flagScratch.head, "--catalog", catalogArg(), "--runs-dir", flagDir],
        { BENCH_EVIDENCE_RUNS: emptyDir },
        "evidence-fr13-flag.json",
      );
      const flagDoc = expectGood(flagResult, "EV-110 flag run");
      expect(runById(fr13Row(flagDoc, "fr13-date"), "fr13-date-r1").date).toBe("2026-12-05");
    });
  });

  // EV-111 falsified by: a network import in the exporter, or FR-14 effort read from a live source.
  it("EV-111 the FR-14 run makes no network call (no network import in the exporter)", async () => {
    await check("EV-111 no network import", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr13-date", "opencode-go/fr13-date#high", ["fr13-date-r1", "fr13-date-r2"], { decoyDate: "2026-12-01" }),
      ]);
      const { doc } = runFr13(scratch, [], "evidence-fr13-nonet.json");
      expect(runById(fr13Row(doc, "fr13-date"), "fr13-date-r1").date).toBe("2026-12-05");
      if (!existsSync(EXPORTER)) throw new Error("EV-111 exporter source is missing");
      const source = readFileSync(EXPORTER, "utf8");
      const netMods = ["socket", "ssl", "urllib.request", "http.client", "http.server", "requests", "httpx", "aiohttp", "ftplib", "smtplib", "telnetlib", "xmlrpc.client"];
      for (const mod of netMods) {
        const hit = source.split("\n").some((line) => {
          const s = line.trim();
          return s === `import ${mod}` || s.startsWith(`import ${mod} `) || s === `from ${mod} import` || s.startsWith(`from ${mod} import `);
        });
        expect(hit, `EV-111 exporter must not import ${mod}`).toBe(false);
      }
    });
  });

  // EV-112 falsified by: a session default alone, or a missing variant field, read as a default record.
  it("EV-112 a run with no readable identity file gives no effort", async () => {
    await check("EV-112 no readable identity file", () => {
      const plainScratch = fr13Scratch([
        fr13Entry("fr14-noident", "opencode-go/fr14-noident", ["fr14-noident-r1"]),
      ]);
      const plainDoc = runFr13(plainScratch, [], "evidence-fr14-noident.json").doc;
      const plainRow = fr13Row(plainDoc, "fr14-noident");
      expect(plainRow.effort).toBe("unrecorded");
      expect(plainRow.counted).toBe(true);
      expect(runById(plainRow, "fr14-noident-r1").date).toBe("2026-12-03");

      const suffixScratch = fr13Scratch([
        fr13Entry("fr14-noident", "opencode-go/fr14-noident#medium", ["fr14-noident-r1"]),
      ]);
      const suffixDoc = runFr13(suffixScratch, [], "evidence-fr14-noident-suffix.json").doc;
      const suffixRow = fr13Row(suffixDoc, "fr14-noident");
      expect(suffixRow.effort).toBe("medium");
      expect(suffixRow.counted).toBe(true);

      const novarScratch = fr13Scratch([
        fr13Entry("fr14-novar", "opencode-go/fr14-novar", ["fr14-novar-r1"]),
      ]);
      const novarDoc = runFr13(novarScratch, [], "evidence-fr14-novar.json").doc;
      const novarRow = fr13Row(novarDoc, "fr14-novar");
      expect(novarRow.effort).toBe("unrecorded");
      expect(novarRow.counted).toBe(true);
      expect(runById(novarRow, "fr14-novar-r1").date).toBe("2026-12-02");
    });
  });

  // EV-113 falsified by: a missing-record run blocking a giving default record.
  it("EV-113 default runs plus missing-record runs give effort default", async () => {
    await check("EV-113 default plus missing record", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr14-mixdefault", "opencode-go/fr14-mixdefault", ["fr13-silent-r1", "fr14-noident-r1"]),
      ]);
      const { doc } = runFr13(scratch, [], "evidence-fr14-mixdefault.json");
      const row = fr13Row(doc, "fr14-mixdefault");
      expect(row.effort).toBe("default");
      expect(row.counted).toBe(true);
      expect(row.evidence_date).toBe("2026-12-03");
    });
  });

  // EV-114 falsified by: a mixed row effort guessed as a named effort over a suffix.
  it("EV-114 a named run plus a default run with a named suffix gives mixed run effort and suffix effort", async () => {
    await check("EV-114 mixed named plus default with suffix", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr14-mixedsuffix", "opencode-go/fr14-mixedsuffix#low", ["fr13-effortall-r1", "fr13-silent-r1"]),
      ]);
      const { doc } = runFr13(scratch, [], "evidence-fr14-mixedsuffix.json");
      const row = fr13Row(doc, "fr14-mixedsuffix");
      expect(row.counted).toBe(false);
      expect(rowReason(row)).toBe("mixed run effort");
      expect(row.effort).toBe("low");
    });
  });

  // EV-115 falsified by: a uniform route effort ignored in a real-work row.
  it("EV-115 real-work routes with one in-set effort keep counted true", async () => {
    await check("EV-115 real-work uniform effort", () => {
      const scratch = fr14RealWorkScratch([
        fr14Producer("opencode-go/rw-high", ["opencode-go/rw-high#high"]),
        fr14Producer("opencode-go/rw-default", ["opencode-go/rw-default"]),
      ]);
      const { doc } = goodRun(scratch);
      const high = oneRow(doc, (r) => r.area === "real_work" && rowKey(r) === "rw-high", "EV-115 rw-high");
      expect(high.effort).toBe("high");
      expect(high.counted).toBe(true);
      expect(high.tasks).toBe(6);
      const dflt = oneRow(doc, (r) => r.area === "real_work" && rowKey(r) === "rw-default", "EV-115 rw-default");
      expect(dflt.effort).toBe("default");
      expect(dflt.counted).toBe(true);
      expect(dflt.tasks).toBe(6);
    });
  });

  // EV-116 falsified by: mixed real-work routes counted, or aggregates copied by effort.
  it("EV-116 real-work routes of mixed effort give counted false with aggregates once", async () => {
    await check("EV-116 real-work mixed routes", () => {
      const scratch = fr14RealWorkScratch([
        fr14Producer("opencode-go/rw-mixed", ["opencode-go/rw-mixed#high", "opencode-go/rw-mixed#low"]),
        fr14Producer("opencode-go/rw-mixedlow", ["opencode-go/rw-mixedlow#high", "opencode-go/rw-mixedlow#low"], 4),
      ]);
      const { doc } = goodRun(scratch);
      const mixed = findRows(doc, (r) => r.area === "real_work" && rowKey(r) === "rw-mixed");
      expect(mixed.length).toBe(1);
      expect(mixed[0].effort).toBe("unrecorded");
      expect(mixed[0].counted).toBe(false);
      expect(rowReason(mixed[0])).toBe("routes of mixed effort");
      expect(mixed[0].tasks).toBe(6);
      const mixedLow = oneRow(doc, (r) => r.area === "real_work" && rowKey(r) === "rw-mixedlow", "EV-116 rw-mixedlow");
      expect(mixedLow.counted).toBe(false);
      expect(rowReason(mixedLow)).toBe("routes of mixed effort");
    });
  });

  // EV-117 falsified by: a variant outside the value set counted or kept as an effort.
  it("EV-117 a uniform variant outside the value set gives counted false and effort unrecorded", async () => {
    await check("EV-117 real-work outside-set variant", () => {
      const scratch = fr14RealWorkScratch([
        fr14Producer("opencode-go/rw-thinking", ["opencode-go/rw-thinking#thinking"]),
        fr14Producer("opencode-go/rw-thinklow", ["opencode-go/rw-thinklow#thinking"], 4),
        fr14Producer("opencode-go/rw-noroute", []),
      ]);
      const { doc } = goodRun(scratch);
      const thinking = oneRow(doc, (r) => r.area === "real_work" && rowKey(r) === "rw-thinking", "EV-117 rw-thinking");
      expect(thinking.effort).toBe("unrecorded");
      expect(thinking.counted).toBe(false);
      expect(rowReason(thinking)).toBe("route variant outside effort value set");
      const thinkLow = oneRow(doc, (r) => r.area === "real_work" && rowKey(r) === "rw-thinklow", "EV-117 rw-thinklow");
      expect(thinkLow.effort).toBe("unrecorded");
      expect(thinkLow.counted).toBe(false);
      expect(rowReason(thinkLow)).toBe("route variant outside effort value set");
      const noroute = oneRow(doc, (r) => r.area === "real_work" && rowKey(r) === "rw-noroute", "EV-117 rw-noroute");
      expect(noroute.effort).toBe("unrecorded");
      expect(noroute.counted).toBe(true);
    });
  });

  // EV-118 falsified by: an effort value outside the FR-14 set, or a default request unmatched.
  it("EV-118 the effort set holds and a default request matches a default row", async () => {
    await check("EV-118 effort value set and default request", () => {
      const scratch = makeScratch();
      const { doc } = goodRun(scratch);
      const efforts = new Set((doc.rows as Row[]).map((r) => r.effort));
      for (const effort of efforts) {
        expect(["high", "medium", "low", "xhigh", "default", "unrecorded"], `effort ${String(effort)} in set`).toContain(effort);
      }
      expect(efforts.has("default")).toBe(true);
      expect(efforts.has("high")).toBe(true);
      expect(efforts.has("unrecorded")).toBe(true);
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", join(FIX, "requests.json"),
      ], {}, "evidence-fr14-default-request.json");
      const reqDoc = expectGood(result, "EV-118 default request run");
      const answer = (reqDoc.requests as Json[]).find((a) => a.id === "syn-20261201-alpha-build");
      expect(answer?.state).toBe("scored");
      expect(answer?.date).toBe(EXPECTED.syn_request_date);
    });
  });
});

/* FR-15 outcomes-db helpers. The test builds fixture databases only. */
interface OutcomeRunInput {
  id: number;
  started_at: string;
  role: string;
  route: string;
  result: string | null;
  ended_at?: string;
  plan?: string;
  directory?: string;
  session_id?: string;
  task_tag?: string;
  notes?: string | null;
}

function outcomeRun(id: number, role: string, route: string, result: string | null, date: string): OutcomeRunInput {
  return { id, started_at: `${date}T10:00:00Z`, role, route, result };
}

function decidedRuns(
  firstId: number,
  roles: string | string[],
  route: string,
  passCount: number,
  failCount: number,
  date: string,
): OutcomeRunInput[] {
  const total = passCount + failCount;
  return Array.from({ length: total }, (_, i) =>
    outcomeRun(firstId + i, Array.isArray(roles) ? roles[i] : roles, route, i < passCount ? "pass" : "fail", date));
}

function buildOutcomesDb(
  dbPath: string,
  runs: OutcomeRunInput[],
  options: { preserveNotes?: boolean } = {},
): void {
  mkdirSync(dirname(dbPath), { recursive: true });
  // The default fills every non-read column with a poison marker. A case that
  // needs an empty or NULL notes value asks for the verbatim value instead.
  const notesExpr = options.preserveNotes
    ? "r.get('notes')"
    : "r.get('notes') or ('NOTES-POISON-%s' % r['id'])";
  const script = [
    "import json, sqlite3, sys",
    "db = sys.argv[1]",
    "runs = json.load(sys.stdin)",
    "con = sqlite3.connect(db)",
    "con.execute('CREATE TABLE runs (id INTEGER PRIMARY KEY, started_at TEXT, role TEXT, route TEXT, result TEXT, ended_at TEXT, plan TEXT, directory TEXT, session_id TEXT, task_tag TEXT, notes TEXT)')",
    "for r in runs:",
    `    con.execute('INSERT INTO runs VALUES (?,?,?,?,?,?,?,?,?,?,?)', (r['id'], r['started_at'], r['role'], r['route'], r['result'], r.get('ended_at') or '2029-01-01T00:00:00Z', r.get('plan') or ('PLAN-POISON-%s' % r['id']), r.get('directory') or ('/private/DIR-POISON-%s' % r['id']), r.get('session_id') or ('SESSION-POISON-%s' % r['id']), r.get('task_tag') or ('TAG-POISON-%s' % r['id']), ${notesExpr}))`,
    "con.commit(); con.close()",
  ].join("\n");
  const res = spawnSync("python3", ["-I", "-c", script, dbPath], {
    encoding: "utf8", timeout: 60_000, input: JSON.stringify(runs),
  });
  if (res.status !== 0) throw new Error(`outcomes db builder failed: ${res.stderr}`);
}

function buildOutcomesRunCheckDb(
  dbPath: string,
  rows: Array<{ run_id: number; state: string | null; left_pick: number | null; ran_on?: string | null }>,
): void {
  mkdirSync(dirname(dbPath), { recursive: true });
  const script = [
    "import json, sqlite3, sys",
    "db = sys.argv[1]",
    "rows = json.load(sys.stdin)",
    "con = sqlite3.connect(db)",
    "con.execute('CREATE TABLE run_check (run_id INTEGER, state TEXT, left_pick INTEGER, ran_on TEXT)')",
    "for r in rows:",
    "    con.execute('INSERT INTO run_check VALUES (?,?,?,?)', (r['run_id'], r['state'], r['left_pick'], r.get('ran_on')))",
    "con.commit(); con.close()",
  ].join("\n");
  const res = spawnSync("python3", ["-I", "-c", script, dbPath], {
    encoding: "utf8", timeout: 60_000, input: JSON.stringify(rows),
  });
  if (res.status !== 0) throw new Error(`outcomes run_check db builder failed: ${res.stderr}`);
}

let OUT_COUNTER = 0;

function runOutcomes(
  scratch: Scratch,
  dbPath: string | null,
  extraArgs: string[] = [],
  envExtra: Record<string, string> = {},
  label = "FR-15 outcomes run",
): { result: RunResult; doc: Json } {
  OUT_COUNTER += 1;
  const flagArgs = dbPath === null ? [] : ["--outcomes-db", dbPath];
  const result = runExporter(
    scratch,
    ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogForScratch(scratch), ...flagArgs, ...extraArgs],
    envExtra,
    `evidence-fr15-${OUT_COUNTER}.json`,
  );
  return { result, doc: expectGood(result, label) };
}

function decidedRow(doc: Json, key: string, roleType: string, label: string): Row {
  return oneRow(
    doc,
    (r) => r.area === "real_work" && rowKey(r) === key && r.role_type === roleType && "decided" in r,
    label,
  );
}

function tallyCount(stderr: string, label: string): number {
  const match = new RegExp(`${label}=([0-9]+)`).exec(stderr);
  expect(match, `tally ${label}=<count> must be in stderr: ${stderr}`).not.toBeNull();
  return Number(match![1]);
}

function outcomesScratch(runs: OutcomeRunInput[], name = "outcomes.sqlite"): { scratch: Scratch; dbPath: string } {
  const scratch = makeScratch();
  const dbPath = join(scratch.inputs, name);
  buildOutcomesDb(dbPath, runs);
  writeJson(join(scratch.inputs, "outcomes-routes.json"), runs.map((run) => run.route));
  return { scratch, dbPath };
}

describe("EV-120 to EV-132 FR-15 revision 4 outcomes rows", () => {
  // EV-120 falsified by: a previous row copied when its effort changed or its source vanished.
  it("EV-120 a previous rev3 row takes no copy (no stale twin, no vanished row)", async () => {
    await check("EV-120 no stale twin or vanished previous row", () => {
      const scratch = makeScratch();
      const result = runExporter(
        scratch,
        ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(), "--previous", join(FIX, "previous-rev3.json")],
        {},
        "evidence-fr15-twin.json",
      );
      const doc = expectGood(result, "EV-120 run");
      const betaBuild = findRows(doc, (r) => rowKey(r) === "beta-2" && r.area === "batch" && rowSuiteId(r) === "build");
      expect(betaBuild.length, "EV-120 beta build must have one current row only").toBe(1);
      expect(betaBuild[0].effort).toBe("default");
      const alphaAccept = findRows(doc, (r) => rowKey(r) === "alpha-1" && r.area === "real_work" && r.role_type === "acceptance");
      expect(alphaAccept.length, "EV-120 alpha acceptance must have one current row only").toBe(1);
      expect(alphaAccept[0].effort).toBe("high");
      expect(alphaAccept[0].gate_runs).toBe(6);
      expect(findRows(doc, (r) => rowKey(r) === "gone-15").length).toBe(0);
      const alphaScores = findRows(doc, (r) => rowKey(r) === "alpha-1" && r.area === "batch")
        .flatMap((r) => ((r.runs as Json[]) ?? []).map((run) => run.score));
      expect(alphaScores).not.toContain(999);
    });
  });

  // EV-121 falsified by: a withdrawn mark lost when the row effort changed.
  it("EV-121 withdrawn marks carry by run_id across an effort change", async () => {
    await check("EV-121 withdrawn across effort change", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr15-wd", "opencode-go/fr15-wd#high", ["fr15-wd-r1", "fr15-wd-r2"]),
      ]);
      const prev = {
        schema: "bench-evidence/1", revision: 3, published_at: "2026-12-07T00:00:00Z",
        bench_commit: "2".repeat(40), suites: [], requests: [], ratings: [],
        rows: [{
          model: { key: "fr15-wd", canonical_id: null, family: null },
          effort: "unrecorded", role_type: "build", area: "batch",
          suite: { id: "build", revision: 2 }, evidence_date: null,
          routes: ["opencode-go/fr15-wd"], counted: true, not_counted_reason: null,
          runs: [{ run_id: "fr15-wd-r1", date: null, score: 80, state: "withdrawn", tokens: null }],
          n: 1, worst: 80, median: 80, tokens: null,
        }],
      };
      const prevPath = join(scratch.inputs, "prev-fr15-wd.json");
      writeJson(prevPath, prev);
      const { doc } = runFr13(scratch, ["--previous", prevPath], "evidence-fr15-withdrawn.json");
      const row = fr13Row(doc, "fr15-wd");
      expect(row.effort).toBe("high");
      expect(runById(row, "fr15-wd-r1").state).toBe("withdrawn");
      expect(runById(row, "fr15-wd-r2").state).not.toBe("withdrawn");
      expect(row.n).toBe(1);
      expect(row.worst).toBe(80);
      expect(row.median).toBe(80);
      expect(row.counted).toBe(true);
    });
  });

  // EV-122 falsified by: an all-withdrawn entry dropped, or rebuilt as counted.
  it("EV-122 an all-withdrawn suite entry rebuilds counted false", async () => {
    await check("EV-122 all runs withdrawn rebuilds", () => {
      const scratch = fr13Scratch([
        fr13Entry("fr15-wd", "opencode-go/fr15-wd#high", ["fr15-wd-r1", "fr15-wd-r2"]),
      ]);
      const prev = {
        schema: "bench-evidence/1", revision: 3, published_at: "2026-12-07T00:00:00Z",
        bench_commit: "2".repeat(40), suites: [], requests: [], ratings: [],
        rows: [{
          model: { key: "fr15-wd", canonical_id: null, family: null },
          effort: "unrecorded", role_type: "build", area: "batch",
          suite: { id: "build", revision: 2 }, evidence_date: null,
          routes: ["opencode-go/fr15-wd"], counted: true, not_counted_reason: null,
          runs: [
            { run_id: "fr15-wd-r1", date: null, score: 80, state: "withdrawn", tokens: null },
            { run_id: "fr15-wd-r2", date: null, score: 80, state: "withdrawn", tokens: null },
          ],
          n: 0, worst: null, median: null, tokens: null,
        }],
      };
      const prevPath = join(scratch.inputs, "prev-fr15-wd-all.json");
      writeJson(prevPath, prev);
      const { doc } = runFr13(scratch, ["--previous", prevPath], "evidence-fr15-allwithdrawn.json");
      const row = fr13Row(doc, "fr15-wd");
      expect(runById(row, "fr15-wd-r1").state).toBe("withdrawn");
      expect(runById(row, "fr15-wd-r2").state).toBe("withdrawn");
      expect([0, null]).toContain(row.n ?? null);
      expect(row.worst ?? null).toBeNull();
      expect(row.median ?? null).toBeNull();
      expect(row.counted).toBe(false);
      expect(rowReason(row)).toBe("all runs withdrawn");
    });
  });

  // EV-123 falsified by: a missing field, a wrong rate, or an undecided run counted.
  it("EV-123 a new row holds the FR-15 fields with decided pass and fail counts", async () => {
    await check("EV-123 new row fields and rate", () => {
      const runs: OutcomeRunInput[] = [];
      for (let i = 1; i <= 7; i += 1) {
        const route = i % 2 === 1 ? "opencode-go/fr15-red1#high trailing words" : "other/fr15-red1#high";
        runs.push(outcomeRun(i, "red", route, "pass", i === 1 ? "2026-12-01" : "2026-12-02"));
      }
      runs[6] = outcomeRun(7, "red", "opencode-go/fr15-red1#high", "pass", "2026-12-04");
      for (let i = 8; i <= 12; i += 1) {
        runs.push(outcomeRun(i, "red", "opencode-go/fr15-red1#high", "fail", "2026-12-03"));
      }
      const undecided = ["error", "timeout", "abandoned", "no_verdict", null] as Array<string | null>;
      undecided.forEach((result, index) => {
        runs.push(outcomeRun(13 + index, "red", "opencode-go/fr15-red1#high", result, "2026-12-20"));
      });
      const { scratch, dbPath } = outcomesScratch(runs);
      const { doc } = runOutcomes(scratch, dbPath);
      const row = decidedRow(doc, "fr15-red1", "tests", "EV-123 fr15-red1");
      expect(row.effort).toBe("high");
      expect(row.area).toBe("real_work");
      expect(row.suite ?? null).toBeNull();
      expect(row.decided).toBe(12);
      expect(row.pass).toBe(7);
      expect(row.fail).toBe(5);
      expect(row.pass_rate).toBe(0.5833);
      expect(row.runs_checked).toBe(0);
      expect(row.runs_unchecked).toBe(12);
      expect(Number(row.runs_checked) + Number(row.runs_unchecked)).toBe(row.decided);
      expect(row.roles).toEqual(["red"]);
      expect(row.routes).toEqual(["opencode-go/fr15-red1#high", "other/fr15-red1#high"]);
      expect(row.window).toEqual({ from: "2026-12-01", to: "2026-12-04" });
      expect(row.evidence_date).toBe("2026-12-04");
      expect(row.not_counted_reason ?? null, "EV-123 a tests outcome row counts by decided runs").toBeNull();
      expect(row.counted).toBe(true);
      expect(row.providers).toEqual(["opencode-go", "other"]);
      expect(row.tokens ?? null).toBeNull();
      expect(row.tokens_note).toBe("outcome database holds no token counts");
      expect(Object.keys(row.model).sort()).toEqual(["canonical_id", "family", "key"]);
      expect(row.model.key).toBe("fr15-red1");
      expect(row.model.canonical_id ?? null).toBeNull();
      expect(row.model.family ?? null).toBeNull();
      expect(Object.keys(row).sort()).toEqual([
        "area", "counted", "decided", "effort", "evidence_date", "fail", "model",
        "not_counted_reason", "pass", "pass_rate", "providers", "role_type", "roles", "routes",
        "runs_checked", "runs_unchecked", "suite", "tokens", "tokens_note", "window",
      ]);
    });
  });

  // EV-124 falsified by: a row at nine decided runs, or no row at ten.
  it("EV-124 a group needs ten decided runs; nine gives no row", async () => {
    await check("EV-124 threshold exactly ten decided", () => {
      const runs: OutcomeRunInput[] = [
        ...decidedRuns(1, "red", "prov/fr15-nine", 6, 3, "2026-12-02"),
        outcomeRun(20, "red", "prov/fr15-nine", "error", "2026-12-09"),
        outcomeRun(21, "red", "prov/fr15-nine", "timeout", "2026-12-09"),
        outcomeRun(22, "red", "prov/fr15-nine", null, "2026-12-09"),
        ...decidedRuns(101, "review-a", "prov/fr15-ten#low", 6, 4, "2026-12-02"),
      ];
      const { scratch, dbPath } = outcomesScratch(runs);
      const { doc } = runOutcomes(scratch, dbPath);
      expect(findRows(doc, (r) => rowKey(r) === "fr15-nine").length).toBe(0);
      const ten = decidedRow(doc, "fr15-ten", "review", "EV-124 fr15-ten");
      expect(ten.effort).toBe("low");
      expect(ten.decided).toBe(10);
      expect(ten.pass).toBe(6);
      expect(ten.fail).toBe(4);
      expect(ten.pass_rate).toBe(0.6);
      expect(ten.runs_checked).toBe(0);
      expect(ten.runs_unchecked).toBe(10);
    });
  });

  // EV-125 falsified by: a bad route shape counted, or the tally written to the file.
  it("EV-125 route cleaning excludes bad shapes and tallies them on stderr only", async () => {
    await check("EV-125 route cleaning and excluded tally", () => {
      const runs: OutcomeRunInput[] = [];
      for (let i = 1; i <= 10; i += 1) {
        const route = i <= 4 ? "prov/fr15-clean#high trailing text" : "prov/fr15-clean#high";
        runs.push(outcomeRun(i, "red", route, i <= 7 ? "pass" : "fail", "2026-12-02"));
      }
      const badRoutes = ["unknown", "x/y", "fr15bare", "/fr15-emptyprov#high", "prov/#high", "PM override 2026-12-02 20:50, GLM (note)"];
      badRoutes.forEach((route, index) => {
        runs.push(outcomeRun(20 + index, "red", route, "pass", "2026-12-02"));
      });
      runs.push(outcomeRun(26, "red", "unknown", "error", "2026-12-02"));
      runs.push(outcomeRun(30, "vision-review", "prov/fr15-clean#high", "pass", "2026-12-02"));
      runs.push(outcomeRun(31, "mystery-role", "prov/fr15-clean#high", "pass", "2026-12-02"));
      runs.push(...decidedRuns(40, "red", "prov/fr15-1m[1m]#low", 10, 0, "2026-12-02"));
      const { scratch, dbPath } = outcomesScratch(runs);
      const { result, doc } = runOutcomes(scratch, dbPath);
      const row = decidedRow(doc, "fr15-clean", "tests", "EV-125 fr15-clean");
      expect(row.decided).toBe(10);
      expect(row.routes).toEqual(["prov/fr15-clean#high"]);
      const oneM = decidedRow(doc, "fr15-1m", "tests", "EV-125 fr15-1m");
      expect(oneM.effort).toBe("low");
      expect(oneM.decided).toBe(10);
      for (const key of ["unknown", "y", "fr15bare", "pm", ""]) {
        expect(findRows(doc, (r) => rowKey(r) === key).length, `EV-125 no row for key ${key}`).toBe(0);
      }
      expect(tallyCount(result.stderr, "route_shape")).toBe(6);
      expect(tallyCount(result.stderr, "role_no_row")).toBe(2);
      const text = readFileSync(result.out, "utf8");
      expect(text).not.toContain("route_shape");
      expect(text).not.toContain("PM override");
      expect(text).not.toContain("fr15-emptyprov");
      expect(text).not.toContain("vision-review");
      expect(text).not.toContain("mystery-role");
    });
  });

  // EV-126 falsified by: a no-row run dropped, or a left-pick run kept.
  it("EV-126 left-pick exclusion keeps runs with no run_check row", async () => {
    await check("EV-126 narrow left-pick rule", () => {
      const results = ["pass", "pass", "pass", "fail", "fail", "pass", "pass", "pass", "pass", "pass", "fail", "fail"];
      const runs = results.map((result, index) => outcomeRun(index + 1, "review-a", "prov/fr15-left#medium", result, "2026-12-02"));
      const { scratch, dbPath } = outcomesScratch(runs);
      const checkDb = join(scratch.inputs, "run-check.sqlite");
      buildOutcomesRunCheckDb(checkDb, [
        { run_id: 1, state: "checked", left_pick: 1, ran_on: "prov/fr15-left#medium" },
        { run_id: 2, state: "checked", left_pick: 0, ran_on: "prov/other-model#medium" },
        { run_id: 3, state: "checked", left_pick: 0, ran_on: "prov/fr15-left#medium trailing" },
        { run_id: 5, state: "unknown", left_pick: 0, ran_on: null },
      ]);
      const { result, doc } = runOutcomes(scratch, dbPath, ["--run-check", checkDb]);
      const row = decidedRow(doc, "fr15-left", "review", "EV-126 fr15-left");
      expect(row.decided).toBe(10);
      expect(row.pass).toBe(6);
      expect(row.fail).toBe(4);
      expect(row.effort).toBe("medium");
      expect(row.roles).toEqual(["review-a"]);
      expect(row.runs_checked).toBe(1);
      expect(row.runs_unchecked).toBe(9);
      expect(doc.real_work_filter).toBe("cost-order/run_check/1");
      expect(tallyCount(result.stderr, "left_pick")).toBe(1);
      expect(tallyCount(result.stderr, "ran_on_differs")).toBe(1);
      const noCheck = runOutcomes(scratch, dbPath, [], {}, "EV-126 no run_check run");
      const row2 = decidedRow(noCheck.doc, "fr15-left", "review", "EV-126 fr15-left no check");
      expect(row2.decided).toBe(12);
      expect(row2.pass).toBe(8);
      expect(row2.runs_checked).toBe(0);
      expect(row2.runs_unchecked).toBe(12);
      expect("real_work_filter" in noCheck.doc).toBe(false);
    });
  });

  // EV-127 falsified by: a role mapped wrong, or a green outcome run split by effort.
  it("EV-127 role mapping holds and build and acceptance keep real-work.json rows", async () => {
    await check("EV-127 role-type mapping", () => {
      const reviewRoles = [
        "review-a", "review-a", "review-a", "review-b", "review-b", "review-b",
        "review-c", "spec-review", "spec-review", "adversarial",
      ];
      const runs: OutcomeRunInput[] = [
        ...decidedRuns(1, "red", "prov/fr15-role-red#high", 6, 4, "2026-12-02"),
        ...decidedRuns(101, reviewRoles, "prov/fr15-role-rev#high", 6, 4, "2026-12-02"),
        ...decidedRuns(201, "record", "prov/fr15-role-rec", 5, 5, "2026-12-02"),
        ...decidedRuns(301, "small", "prov/fr15-role-small#low", 10, 0, "2026-12-02"),
        ...decidedRuns(401, "strategy", "prov/fr15-role-strat#medium", 10, 0, "2026-12-02"),
        ...decidedRuns(501, "vision-review", "prov/fr15-role-vis#high", 10, 0, "2026-12-02"),
        ...decidedRuns(601, "green", "prov/fr15-role-green#high", 10, 0, "2026-12-02"),
        ...decidedRuns(701, "coder", "prov/fr15-role-coder#high", 10, 0, "2026-12-02"),
        ...decidedRuns(801, "phase-acceptance", "prov/fr15-role-acc#high", 10, 0, "2026-12-02"),
      ];
      const { scratch, dbPath } = outcomesScratch(runs);
      const { doc } = runOutcomes(scratch, dbPath);
      const redRow = decidedRow(doc, "fr15-role-red", "tests", "EV-127 red");
      expect(redRow.roles).toEqual(["red"]);
      expect(redRow.not_counted_reason ?? null, "EV-127 a tests outcome row counts by decided runs").toBeNull();
      expect(redRow.counted).toBe(true);
      const rev = decidedRow(doc, "fr15-role-rev", "review", "EV-127 review");
      expect(rev.decided).toBe(10);
      expect(rev.roles).toEqual(["adversarial", "review-a", "review-b", "review-c", "spec-review"]);
      const rec = decidedRow(doc, "fr15-role-rec", "record", "EV-127 record");
      expect(rec.effort).toBe("default");
      expect(rec.roles).toEqual(["record"]);
      expect(rec.not_counted_reason ?? null, "EV-127 a record outcome row counts by decided runs").toBeNull();
      expect(rec.counted).toBe(true);
      expect(decidedRow(doc, "fr15-role-small", "record", "EV-127 small").roles).toEqual(["small"]);
      const strat = decidedRow(doc, "fr15-role-strat", "strategy", "EV-127 strategy");
      expect(strat.effort).toBe("medium");
      expect(strat.counted).toBe(true);
      expect(findRows(doc, (r) => rowKey(r) === "fr15-role-vis").length).toBe(0);
      expect(findRows(doc, (r) => rowKey(r) === "fr15-role-green").length).toBe(0);
      expect(findRows(doc, (r) => rowKey(r) === "fr15-role-coder").length).toBe(0);
      expect(findRows(doc, (r) => rowKey(r) === "fr15-role-acc").length).toBe(0);
      const alphaBuild = oneRow(doc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "alpha-1", "EV-127 alpha build");
      expect(alphaBuild.tasks).toBe(10);
      expect(alphaBuild.effort).toBe("unrecorded");
      expect(rowReason(alphaBuild)).toBe("routes of mixed effort");
      const betaAccept = oneRow(doc, (r) => r.area === "real_work" && r.role_type === "acceptance" && rowKey(r) === "beta-2", "EV-127 beta acceptance");
      expect(betaAccept.counted).toBe(true);
      expect(betaAccept.gate_runs).toBe(5);
      const betaTests = findRows(doc, (r) => r.area === "real_work" && r.role_type === "tests" && rowKey(r) === "beta-2");
      expect(betaTests.some((r) => r.tasks === 6 && !("decided" in r))).toBe(true);
    });
  });

  // EV-128 falsified by: an outside-set variant merged, dropped, or counted.
  it("EV-128 an outside-set effort gets a row counted false", async () => {
    await check("EV-128 outside-set effort rows", () => {
      const runs: OutcomeRunInput[] = [
        ...decidedRuns(1, "record", "prov/fr15-max#max", 7, 3, "2026-12-02"),
        ...decidedRuns(101, "review-b", "prov/fr15-think#thinking", 4, 7, "2026-12-03"),
        ...decidedRuns(201, "red", "prov/fr15-inset#xhigh", 10, 0, "2026-12-02"),
      ];
      const { scratch, dbPath } = outcomesScratch(runs);
      const { doc } = runOutcomes(scratch, dbPath);
      const max = decidedRow(doc, "fr15-max", "record", "EV-128 fr15-max");
      expect(max.effort).toBe("max");
      expect(max.counted).toBe(false);
      expect(rowReason(max)).toBe("variant outside effort set");
      expect(max.decided).toBe(10);
      expect(max.pass).toBe(7);
      expect(max.fail).toBe(3);
      expect(max.pass_rate).toBe(0.7);
      expect(max.evidence_date).toBe("2026-12-02");
      expect(max.window).toEqual({ from: "2026-12-02", to: "2026-12-02" });
      const think = decidedRow(doc, "fr15-think", "review", "EV-128 fr15-think");
      expect(think.effort).toBe("thinking");
      expect(think.counted).toBe(false);
      expect(rowReason(think)).toBe("variant outside effort set");
      expect(think.decided).toBe(11);
      const inset = decidedRow(doc, "fr15-inset", "tests", "EV-128 fr15-inset");
      expect(inset.not_counted_reason ?? null, "EV-128 a tests outcome row counts by decided runs").toBeNull();
      expect(inset.counted).toBe(true);
    });
  });

  // EV-129 falsified by: a forbidden column value in the file, or a write to the database.
  it("EV-129 no column beyond the five allowed reaches the file; the database stays unchanged", async () => {
    await check("EV-129 leak columns and read-only outcomes open", () => {
      const scratch = makeScratch();
      const dbDir = join(scratch.inputs, "leakdb");
      mkdirSync(dbDir, { recursive: true });
      const dbPath = join(dbDir, "outcomes.sqlite");
      const runs = decidedRuns(1, "red", "prov/fr15-leak#high tail-NOTES-POISON", 6, 4, "2026-12-02");
      buildOutcomesDb(dbPath, runs);
      chmodSync(dbPath, 0o444);
      chmodSync(dbDir, 0o555);
      try {
        const beforeHash = createHash("sha256").update(readFileSync(dbPath)).digest("hex");
        const beforeList = readdirSync(dbDir).sort();
        const { result, doc } = runOutcomes(scratch, dbPath);
        expect(decidedRow(doc, "fr15-leak", "tests", "EV-129 fr15-leak").decided).toBe(10);
        const text = readFileSync(result.out, "utf8");
        for (const needle of ["PLAN-POISON", "DIR-POISON", "SESSION-POISON", "TAG-POISON", "NOTES-POISON", "tail-NOTES-POISON", "2029-01-01"]) {
          expect(text, `EV-129 file must not hold ${needle}`).not.toContain(needle);
        }
        for (const column of ["plan", "directory", "session_id", "task_tag", "notes", "ended_at"]) {
          expect(text, `EV-129 file must not hold column ${column}`).not.toContain(`"${column}":`);
        }
        expect(createHash("sha256").update(readFileSync(dbPath)).digest("hex")).toBe(beforeHash);
        expect(readdirSync(dbDir).sort()).toEqual(beforeList);
      } finally {
        chmodSync(dbDir, 0o755);
        chmodSync(dbPath, 0o644);
      }
      if (!existsSync(EXPORTER)) throw new Error("EV-129 exporter source is missing");
      const source = readFileSync(EXPORTER, "utf8");
      expect(source).toContain("mode=ro");
      const netMods = ["socket", "ssl", "urllib.request", "http.client", "http.server", "requests", "httpx", "aiohttp", "ftplib", "smtplib", "telnetlib", "xmlrpc.client"];
      for (const mod of netMods) {
        const hit = source.split("\n").some((line) => {
          const s = line.trim();
          return s === `import ${mod}` || s.startsWith(`import ${mod} `) || s === `from ${mod} import` || s.startsWith(`from ${mod} import `);
        });
        expect(hit, `EV-129 exporter must not import ${mod}`).toBe(false);
      }
    });
  });

  // EV-130 falsified by: a revision other than 4, or a carried real-work row.
  it("EV-130 revision 4 over previous rev3 and real-work rows rebuilt", async () => {
    await check("EV-130 revision 4 and rebuilt rows", () => {
      const runs = decidedRuns(1, "red", "prov/fr15-rev4#high", 8, 4, "2026-12-03");
      const { scratch, dbPath } = outcomesScratch(runs);
      const { doc } = runOutcomes(scratch, dbPath, ["--previous", join(FIX, "previous-rev3.json")]);
      expect(doc.revision).toBe(4);
      expect(findRows(doc, (r) => rowKey(r) === "stale-rw").length).toBe(0);
      expect(findRows(doc, (r) => rowKey(r) === "gone-15").length).toBe(0);
      const alphaAccept = oneRow(doc, (r) => r.area === "real_work" && r.role_type === "acceptance" && rowKey(r) === "alpha-1", "EV-130 alpha acceptance");
      expect(alphaAccept.gate_runs).toBe(6);
      const alphaBuild = oneRow(doc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "alpha-1", "EV-130 alpha build");
      expect(alphaBuild.tasks).toBe(10);
      expect(decidedRow(doc, "fr15-rev4", "tests", "EV-130 fr15-rev4").decided).toBe(12);
    });
  });

  // EV-131 falsified by: the env seam ignored, or the env seam beating the flag.
  it("EV-131 BENCH_EVIDENCE_OUTCOMES_DB works and the flag beats the seam", async () => {
    await check("EV-131 outcomes-db seam and flag", () => {
      const scratch = makeScratch();
      const flagDb = join(scratch.inputs, "flag.sqlite");
      const envDb = join(scratch.inputs, "env.sqlite");
      buildOutcomesDb(flagDb, decidedRuns(1, "red", "prov/fr15-seam-flag#high", 10, 0, "2026-12-02"));
      buildOutcomesDb(envDb, decidedRuns(1, "red", "prov/fr15-seam-env#high", 10, 0, "2026-12-02"));
      const flagged = runOutcomes(scratch, flagDb, [], { BENCH_EVIDENCE_OUTCOMES_DB: envDb });
      expect(decidedRow(flagged.doc, "fr15-seam-flag", "tests", "EV-131 flag").decided).toBe(10);
      expect(findRows(flagged.doc, (r) => rowKey(r) === "fr15-seam-env").length).toBe(0);
      const envOnly = runOutcomes(scratch, null, [], { BENCH_EVIDENCE_OUTCOMES_DB: envDb });
      expect(decidedRow(envOnly.doc, "fr15-seam-env", "tests", "EV-131 env").decided).toBe(10);
    });
  });

  // EV-132 falsified by: a wrong checked split, a broken invariant, or fields on merged rows.
  it("EV-132 runs_checked counts checked left_pick 0 runs only", async () => {
    await check("EV-132 checked and unchecked counts", () => {
      const results = ["pass", "pass", "fail", "pass", "fail", "pass", "pass", "fail", "pass", "fail", "pass", "fail"];
      const runs = results.map((result, index) => outcomeRun(index + 1, "red", "prov/fr15-checked#high", result, "2026-12-02"));
      const { scratch, dbPath } = outcomesScratch(runs);
      const checkDb = join(scratch.inputs, "checked.sqlite");
      buildOutcomesRunCheckDb(checkDb, [
        { run_id: 1, state: "checked", left_pick: 0, ran_on: null },
        { run_id: 2, state: "checked", left_pick: 0, ran_on: null },
        { run_id: 3, state: "unknown", left_pick: 0, ran_on: null },
        { run_id: 4, state: "no messages", left_pick: 0, ran_on: null },
        { run_id: 6, state: "checked", left_pick: 1, ran_on: null },
        { run_id: 7, state: "checked", left_pick: 0, ran_on: "prov/other-model#high" },
        { run_id: 8, state: "pending", left_pick: 0, ran_on: null },
      ]);
      const { result, doc } = runOutcomes(scratch, dbPath, ["--run-check", checkDb]);
      const row = decidedRow(doc, "fr15-checked", "tests", "EV-132 fr15-checked");
      expect(row.decided).toBe(10);
      expect(row.pass).toBe(5);
      expect(row.fail).toBe(5);
      expect(row.runs_checked).toBe(2);
      expect(row.runs_unchecked).toBe(8);
      expect(Number(row.runs_checked) + Number(row.runs_unchecked)).toBe(row.decided);
      expect(tallyCount(result.stderr, "left_pick")).toBe(1);
      expect(tallyCount(result.stderr, "ran_on_differs")).toBe(1);
      const alphaBuild = oneRow(doc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "alpha-1", "EV-132 alpha build");
      expect("runs_checked" in alphaBuild).toBe(false);
      expect("runs_unchecked" in alphaBuild).toBe(false);
      const betaAccept = oneRow(doc, (r) => r.area === "real_work" && r.role_type === "acceptance" && rowKey(r) === "beta-2", "EV-132 beta acceptance");
      expect("runs_checked" in betaAccept).toBe(false);
      expect("runs_unchecked" in betaAccept).toBe(false);
    });
  });

  // EV-132a falsified by: an inferred row counted (20 decided instead of 10).
  it("EV-132a the inferred filter drops the inferred rows from the decided count", async () => {
    await check("EV-132a inferred rows excluded", () => {
      const route = "prov/fr15-noisy#high";
      const inferred = "inferred: closed by close-runs: the caller reports pass";
      const runs: OutcomeRunInput[] = [];
      for (let i = 1; i <= 10; i += 1) {
        runs.push({ ...outcomeRun(i, "red", route, "pass", "2026-12-02"), notes: inferred });
      }
      for (let i = 11; i <= 20; i += 1) {
        runs.push({ ...outcomeRun(i, "red", route, "pass", "2026-12-02"), notes: null });
      }
      const scratch = makeScratch();
      const dbPath = join(scratch.inputs, "inferred.sqlite");
      buildOutcomesDb(dbPath, runs, { preserveNotes: true });
      const { result, doc } = runOutcomes(scratch, dbPath);
      const row = decidedRow(doc, "fr15-noisy", "tests", "EV-132a fr15-noisy");
      expect(row.decided, "EV-132a the decided count must read 10, not 20").toBe(10);
      expect(row.pass).toBe(10);
      expect(row.fail).toBe(0);
      const text = readFileSync(result.out, "utf8");
      expect(text, "EV-132a the evidence file must hold no notes column").not.toContain('"notes":');
      expect(text, "EV-132a the evidence file must hold no inferred text").not.toContain("inferred:");
      expect(text, "EV-132a the evidence file must hold no inferred note text").not.toContain("closed by close-runs");
    });
  });

  // EV-132a guard, already green at HEAD: the filter is case sensitive and
  // keeps the empty and the NULL notes. It fails after the fix if the query
  // over-matches (lower-cases the match, trims spaces, or drops NULL).
  it("EV-132a guard: capital-I, leading-space, empty and NULL notes are not filtered", async () => {
    await check("EV-132a guard keeps the boundary notes", () => {
      const route = "prov/fr15-guard#high";
      const runs: OutcomeRunInput[] = [
        { ...outcomeRun(1, "red", route, "pass", "2026-12-02"), notes: "Inferred: closed by close-runs" },
        { ...outcomeRun(2, "red", route, "pass", "2026-12-02"), notes: " inferred: closed by close-runs" },
        { ...outcomeRun(3, "red", route, "pass", "2026-12-02"), notes: "" },
        { ...outcomeRun(4, "red", route, "pass", "2026-12-02"), notes: null },
        ...decidedRuns(5, "red", route, 6, 0, "2026-12-02"),
      ];
      const scratch = makeScratch();
      const dbPath = join(scratch.inputs, "inferred-guard.sqlite");
      buildOutcomesDb(dbPath, runs, { preserveNotes: true });
      const { doc } = runOutcomes(scratch, dbPath);
      const row = decidedRow(doc, "fr15-guard", "tests", "EV-132a guard fr15-guard");
      expect(row.decided).toBe(10);
      expect(row.pass).toBe(10);
    });
  });
});

describe("EV-133 to EV-140 FR-16 provisional review passes", () => {
  function fr16Pass(route: string, pass: number, state: string, date: string, score: number, fields: Json = {}): Json {
    return { route, pass, date, state, score, blocker_recall: 0.9, false_claims: 1, weight: 100, found_weight: 90, ...fields };
  }

  function fr16Route(route: string, state: string, passes: Json[]): Json {
    return { route, state, passes, worst: 0, median: 0 };
  }

  function fr16Run(routes: Json[], extraArgs: string[] = []): Json {
    const reviewDoc = { set_id: "fixture-fr16", passes: routes.flatMap((r) => r.passes as Json[]), routes };
    const scratch = makeScratch({ overrides: { "docs/assets/data/review.json": reviewDoc } });
    return goodRun(scratch, extraArgs).doc;
  }

  function fr16Row(doc: Json, key: string): Row {
    return oneRow(doc, (r) => rowSuiteId(r) === "review" && rowKey(r) === key, `FR-16 row ${key}`);
  }

  function fr16Runs(row: Row): Json[] {
    return (row.runs as Json[]) ?? [];
  }

  // EV-133 falsified by: provisional passes excluded, or the floor kept at 5.
  it("EV-133 three counted passes at floor 3 count; value 0 is carried; each run carries pass_state", async () => {
    await check("EV-133 provisional passes count", () => {
      const route = "prov/fr16-prov#high";
      const doc = fr16Run([fr16Route(route, "complete", [
        fr16Pass(route, 1, "complete", "2026-12-01", 70),
        fr16Pass(route, 2, "provisional", "2026-12-04", 90, { blocker_recall: 0, false_claims: 0 }),
        fr16Pass(route, 3, "provisional", "2026-12-02", 80, { blocker_recall: 0.8, false_claims: 2 }),
        fr16Pass(route, 4, "failed", "2026-12-09", 10),
      ])]);
      const row = fr16Row(doc, "fr16-prov");
      expect(row.counted, "EV-133 three counted passes must count").toBe(true);
      expect(row.not_counted_reason ?? null).toBeNull();
      expect(row.n).toBe(3);
      expect(row.worst).toBe(70);
      expect(row.median).toBe(80);
      expect(row.evidence_date).toBe("2026-12-04");
      const runs = fr16Runs(row);
      expect(runs.map((run) => run.run_id)).toEqual([`${route}#pass1`, `${route}#pass2`, `${route}#pass3`]);
      expect(runs.map((run) => run.pass_state)).toEqual(["complete", "provisional", "provisional"]);
      for (const run of runs) expect(run.state).toBe("counted");
      expect(Object.keys(runs[0]).sort()).toEqual(["blocker_recall", "date", "false_claims", "pass_state", "run_id", "score", "state", "tokens"]);
      expect(runs[1].blocker_recall).toBe(0);
      expect(runs[1].false_claims).toBe(0);
      const source = readFileSync(EXPORTER, "utf8");
      expect(/REVIEW_MIN_COUNT\s*=\s*3\b/.test(source), "EV-133 exporter must name REVIEW_MIN_COUNT 3").toBe(true);
    });
  });

  // EV-134 falsified by: two counted passes counted, or the old floor text kept.
  it("EV-134 two counted passes give fewer than 3 counted passes", async () => {
    await check("EV-134 floor of three counted passes", () => {
      const route = "prov/fr16-two#high";
      const doc = fr16Run([fr16Route(route, "complete", [
        fr16Pass(route, 1, "complete", "2026-12-01", 70),
        fr16Pass(route, 2, "provisional", "2026-12-02", 80),
      ])]);
      const row = fr16Row(doc, "fr16-two");
      expect(row.counted).toBe(false);
      expect(rowReason(row)).toBe("fewer than 3 counted passes");
      expect(row.n).toBe(2);
      expect(fr16Runs(row).map((run) => run.pass_state)).toEqual(["complete", "provisional"]);
    });
  });

  // EV-135 falsified by: a provisional pass counted without recall or false-claim values.
  it("EV-135 a provisional pass missing a field fails the row with the missing-field reason", async () => {
    await check("EV-135 provisional missing fields", () => {
      const routeB = "prov/fr16-missb#high";
      const missB = fr16Pass(routeB, 3, "provisional", "2026-12-03", 90);
      delete missB.blocker_recall;
      const routeF = "prov/fr16-missf#high";
      const missF = fr16Pass(routeF, 3, "provisional", "2026-12-03", 90);
      delete missF.false_claims;
      const doc = fr16Run([
        fr16Route(routeB, "complete", [
          fr16Pass(routeB, 1, "complete", "2026-12-01", 70),
          fr16Pass(routeB, 2, "provisional", "2026-12-02", 80),
          missB,
        ]),
        fr16Route(routeF, "complete", [
          fr16Pass(routeF, 1, "complete", "2026-12-01", 70),
          fr16Pass(routeF, 2, "provisional", "2026-12-02", 80),
          missF,
        ]),
      ]);
      const missBlocker = fr16Row(doc, "fr16-missb");
      expect(missBlocker.counted).toBe(false);
      expect(rowReason(missBlocker)).toBe("pass 3 missing blocker_recall");
      const missFalse = fr16Row(doc, "fr16-missf");
      expect(missFalse.counted).toBe(false);
      expect(rowReason(missFalse)).toBe("pass 3 missing false_claims");
    });
  });

  // EV-136 falsified by: provisional passes counted on a non-complete route.
  it("EV-136 a non-complete route stays uncounted with the route state reason", async () => {
    await check("EV-136 route state not complete", () => {
      const route = "prov/fr16-inc#high";
      const doc = fr16Run([fr16Route(route, "incomplete", [
        fr16Pass(route, 1, "provisional", "2026-12-01", 70),
        fr16Pass(route, 2, "provisional", "2026-12-02", 80),
        fr16Pass(route, 3, "provisional", "2026-12-03", 90),
      ])]);
      const row = fr16Row(doc, "fr16-inc");
      expect(row.counted).toBe(false);
      expect(rowReason(row)).toBe("route state is not complete");
      expect(fr16Runs(row).map((run) => run.pass_state)).toEqual(["provisional", "provisional", "provisional"]);
    });
  });

  // EV-137 falsified by: a failed or pending pass counted toward the floor.
  it("EV-137 a pass with another state does not count", async () => {
    await check("EV-137 other pass states do not count", () => {
      const route = "prov/fr16-other#high";
      const doc = fr16Run([fr16Route(route, "complete", [
        fr16Pass(route, 1, "complete", "2026-12-01", 70),
        fr16Pass(route, 2, "provisional", "2026-12-02", 80),
        fr16Pass(route, 3, "failed", "2026-12-03", 90),
        fr16Pass(route, 4, "pending", "2026-12-04", 95),
      ])]);
      const row = fr16Row(doc, "fr16-other");
      expect(row.counted).toBe(false);
      expect(rowReason(row)).toBe("fewer than 3 counted passes");
      expect(row.n).toBe(2);
      expect(fr16Runs(row).map((run) => run.run_id)).toEqual([`${route}#pass1`, `${route}#pass2`]);
    });
  });

  // EV-138 falsified by: a record batch row or a no-pass route given another reason text.
  it("EV-138 record batch rows and a route with no passes keep no evidence", async () => {
    await check("EV-138 record and no-pass routes keep no evidence", () => {
      const main = goodRun(makeScratch()).doc;
      const recordRows = findRows(main, (r) => r.area === "batch" && r.role_type === "record");
      expect(recordRows.length).toBeGreaterThan(0);
      for (const row of recordRows) {
        expect(row.counted).toBe(false);
        expect(rowReason(row)).toBe("no evidence");
        expect(row.evidence_date ?? null).toBeNull();
      }
      expect(fr16Row(main, "beta-2").counted, "EV-138 beta-2 meets the floor of 3").toBe(true);
      const emptyRoute = "prov/fr16-empty#high";
      const okRoute = "prov/fr16-ok#high";
      const doc = fr16Run([
        fr16Route(emptyRoute, "complete", []),
        fr16Route(okRoute, "complete", [
          fr16Pass(okRoute, 1, "provisional", "2026-12-01", 70),
          fr16Pass(okRoute, 2, "provisional", "2026-12-02", 80),
          fr16Pass(okRoute, 3, "complete", "2026-12-03", 90),
        ]),
      ]);
      const empty = fr16Row(doc, "fr16-empty");
      expect(empty.counted).toBe(false);
      expect(rowReason(empty)).toBe("no evidence");
      expect(empty.evidence_date ?? null).toBeNull();
      expect(fr16Row(doc, "fr16-ok").counted).toBe(true);
    });
  });

  // EV-139 falsified by: the review floor of 3 applied to real-work rows.
  it("EV-139 the real-work floor stays at MIN_COUNT 5", async () => {
    await check("EV-139 real-work floor stays five", () => {
      const { doc } = goodRun(makeScratch());
      const gamma = findRows(doc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "gamma-3")[0];
      expect(gamma?.counted, "EV-139 gamma at four tasks must not count").toBe(false);
      expect(rowReason(gamma!)).toMatch(/MIN_COUNT 5/);
      const acceptance = findRows(doc, (r) => r.area === "real_work" && r.role_type === "acceptance" && rowKey(r) === "beta-2")[0];
      expect(acceptance?.counted, "EV-139 acceptance at five runs must count").toBe(true);
      expect(fr16Row(doc, "beta-2").counted, "EV-139 the floor of 3 holds for review only").toBe(true);
    });
  });

  // EV-140 falsified by: a revision other than 5, or a withdrawn mark lost on a provisional run.
  it("EV-140 revision 5 over previous rev4 and a withdrawn mark sticks", async () => {
    await check("EV-140 revision 5 and withdrawn provisional run", () => {
      const route = "prov/fr16-wd#high";
      const doc = fr16Run([fr16Route(route, "complete", [
        fr16Pass(route, 1, "complete", "2026-12-01", 70),
        fr16Pass(route, 2, "provisional", "2026-12-02", 80),
        fr16Pass(route, 3, "provisional", "2026-12-03", 90),
        fr16Pass(route, 4, "complete", "2026-12-04", 85),
      ])], ["--previous", join(FIX, "previous-rev4.json")]);
      expect(doc.revision).toBe(5);
      const row = fr16Row(doc, "fr16-wd");
      expect(row.counted).toBe(true);
      const runs = fr16Runs(row);
      expect(runs.map((run) => run.pass_state)).toEqual(["complete", "provisional", "provisional", "complete"]);
      for (const run of runs) {
        expect(run.state, `EV-140 state of ${run.run_id}`).toBe(run.run_id === `${route}#pass2` ? "withdrawn" : "counted");
      }
    });
  });
});

/* FR-17 revision 6 helpers. Fixture copies only. */

function fr17Pass(route: string, pass: number, state: string, date: string, score: number, fields: Json = {}): Json {
  return { route, pass, date, state, score, blocker_recall: 0.9, false_claims: 1, weight: 100, found_weight: 90, ...fields };
}

function fr17Route(route: string, state: string, passes: Json[]): Json {
  return { route, state, passes };
}

function fr17ReviewRun(routes: Json[], extraArgs: string[] = []): Json {
  const reviewDoc = { set_id: "fixture-fr17", passes: routes.flatMap((r) => (Array.isArray(r.passes) ? (r.passes as Json[]) : [])), routes };
  const scratch = makeScratch({ overrides: { "docs/assets/data/review.json": reviewDoc } });
  return goodRun(scratch, extraArgs).doc;
}

function fr17ReviewRow(doc: Json, key: string): Row {
  return oneRow(doc, (r) => rowSuiteId(r) === "review" && rowKey(r) === key, `FR-17 review row ${key}`);
}

function fr17Producer(model: string, routes: string[], tasks = 6): Json {
  return {
    model,
    kind: "producer",
    routes,
    roles: ["green"],
    tasks,
    accepted: tasks,
    first_round: { value: 1, n: tasks },
    mean_rework: 0,
    cleanup_share: 0,
    tokens_per_accepted: null,
    runs: 3,
    pass: tasks,
    fail: 0,
    error: 0,
    no_result: 0,
    blocking_findings: 0,
    escapes: 0,
    pass_rate: { value: 1, n: tasks },
    net_score: 1,
    allowed: true,
    not_for_verdicts: false,
    rank: null,
    rate_count: tasks,
  };
}

function fr17Checker(model: string, routes: string[]): Json {
  return {
    model,
    kind: "checker",
    routes,
    roles: ["acceptance"],
    runs: 6,
    pass: 6,
    fail: 0,
    error: 0,
    no_result: 0,
    blocking_findings: 0,
    escapes: 0,
    pass_rate: { value: 1, n: 6 },
    allowed: true,
    not_for_verdicts: false,
    rank: null,
    rate_count: 6,
  };
}

function fr17RealWorkScratch(producer: Json[], checker: Json[] = []): Scratch {
  return makeScratch({
    overrides: {
      "docs/assets/data/real-work.json": {
        schema: "model-guide-real-work/2",
        source: { read_date: "2026-12-01", export_date: "2026-12-05" },
        producer,
        checker,
      },
    },
  });
}

function fr17BenchmarkEntry(key: string, runIds: string[], totals: number[]): Json {
  return {
    id: key,
    provider_model: `opencode-go/${key}#high`,
    score: { total: totals[0] ?? 50 },
    usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
    ranked: true,
    trust: { rankable: true },
    fixture_revision: 2,
    sources: { agent: `runs/${runIds[0]}`, regrade: `runs/${runIds[0]}` },
    repeats: {
      n: runIds.length,
      runs: runIds,
      totals,
      median: 75,
      worst: Math.min(...totals),
    },
    evidence_date: "2026-12-01",
  };
}

describe("EV-141 to EV-151 FR-17 revision 6 fix round", () => {
  // EV-141 falsified by: arm runs merged with first-arm aggregates, or review runs given an arm.
  it("EV-141 track arms recompute over live runs and each run carries arm; build rows carry arms; review runs have no arm", async () => {
    await check("EV-141 arms recompute", () => {
      const mainDoc = goodRun(makeScratch()).doc;
      const reviewRows = findRows(mainDoc, (r) => rowSuiteId(r) === "review" && Array.isArray(r.runs) && (r.runs as Json[]).length > 0);
      expect(reviewRows.length).toBeGreaterThan(0);
      for (const row of reviewRows) {
        for (const run of row.runs as Json[]) {
          expect("arm" in run, `EV-141 review run ${String(run.run_id)} must have no arm`).toBe(false);
        }
      }

      const tracksScratch = makeScratch({
        overrides: { "docs/assets/data/tracks.json": readJson(join(FIX, "tracks-two-arms.json")) },
      });
      const trackDoc = runFr13(tracksScratch, [], "evidence-fr17-arms.json").doc;
      const kimiRows = findRows(trackDoc, (r) => rowKey(r) === "kimi-fr17" && rowSuiteId(r) === "tests");
      expect(kimiRows.length, "EV-141 two track arms give one row per FR-2 identity").toBe(1);
      const kimi = kimiRows[0];
      const kimiRuns = (kimi.runs as Json[]) ?? [];
      expect(kimiRuns.map((run) => run.run_id)).toEqual(["tt-a-kimi-r1", "tt-b-kimi-r1"]);
      expect(kimiRuns.map((run) => run.arm)).toEqual(["a", "b"]);
      expect(kimi.n, "EV-141 n counts live runs of both arms").toBe(2);
      expect(kimi.worst, "EV-141 worst is the arm b score 0.0").toBe(0);
      expect(kimi.median, "EV-141 median covers 98.5 and 0.0").toBe(49.25);
      expect(kimi.evidence_date, "EV-141 evidence_date is the newest live run date").toBe("2026-12-04");
      expect(kimi.counted).toBe(true);
      expect(kimi.effort).toBe("high");

      const solo = oneRow(trackDoc, (r) => rowKey(r) === "solo-fr17" && rowSuiteId(r) === "bugfix", "EV-141 solo");
      expect(((solo.runs as Json[]) ?? []).map((run) => run.arm)).toEqual(["a", "a"]);
      expect(solo.n).toBe(2);
      expect(solo.worst).toBe(70);
      expect(solo.median).toBe(75);
      expect(solo.counted).toBe(true);

      const buildScratch = makeScratch({
        overrides: {
          "docs/assets/data/benchmark.json": {
            schema: 1,
            models: [fr17BenchmarkEntry("buildarm-fr17", ["a-buildarm-r1", "b-buildarm-r1"], [90, 60])],
          },
        },
      });
      const buildDoc = runFr13(buildScratch, [], "evidence-fr17-buildarm.json").doc;
      const buildarm = oneRow(buildDoc, (r) => rowKey(r) === "buildarm-fr17" && rowSuiteId(r) === "build", "EV-141 buildarm");
      expect(((buildarm.runs as Json[]) ?? []).map((run) => run.arm)).toEqual(["a", "b"]);
      expect(buildarm.n).toBe(2);
      expect(buildarm.worst).toBe(60);
      expect(buildarm.median).toBe(75);
      expect(buildarm.evidence_date).toBe("2026-12-03");
      expect(buildarm.counted).toBe(true);
    });
  });

  // EV-142 falsified by: a withdrawn review pass kept in n, worst, median, evidence_date or the floor.
  it("EV-142 a withdrawn review pass leaves the aggregates, the date and the floor", async () => {
    await check("EV-142 withdrawn review passes", () => {
      const prevFor = (route: string, runId: string): Json => ({
        schema: "bench-evidence/1",
        revision: 5,
        published_at: "2026-12-07T00:00:00Z",
        bench_commit: "5".repeat(40),
        suites: [],
        requests: [],
        ratings: [],
        rows: [{
          model: { key: deriveRoute(route).key, canonical_id: null, family: null },
          effort: "high",
          role_type: "review",
          area: "batch",
          suite: { id: "review", revision: null },
          evidence_date: null,
          routes: [route],
          counted: true,
          not_counted_reason: null,
          runs: [{ run_id: runId, date: "2026-12-05", score: 10, state: "withdrawn", tokens: null, blocker_recall: 0.9, false_claims: 1, pass_state: "provisional" }],
          n: 1,
          worst: 10,
          median: 10,
          tokens: null,
        }],
      });
      const runWithPrev = (routes: Json[], route: string, runId: string): Json => {
        const scratch = makeScratch({
          overrides: {
            "docs/assets/data/review.json": {
              set_id: "fixture-fr17-wd",
              passes: routes.flatMap((r) => r.passes as Json[]),
              routes,
            },
          },
        });
        const prevPath = join(scratch.inputs, `prev-${deriveRoute(route).key}.json`);
        writeJson(prevPath, prevFor(route, runId));
        return goodRun(scratch, ["--previous", prevPath]).doc;
      };

      const route3 = "prov/fr17-wd3#high";
      const doc3 = runWithPrev([fr17Route(route3, "complete", [
        fr17Pass(route3, 1, "complete", "2026-12-01", 70),
        fr17Pass(route3, 2, "provisional", "2026-12-02", 80),
        fr17Pass(route3, 3, "provisional", "2026-12-05", 10),
      ])], route3, `${route3}#pass3`);
      const row3 = fr17ReviewRow(doc3, "fr17-wd3");
      const runs3 = (row3.runs as Json[]) ?? [];
      expect(runs3.map((run) => run.run_id)).toEqual([`${route3}#pass1`, `${route3}#pass2`, `${route3}#pass3`]);
      expect(runs3[2].state).toBe("withdrawn");
      expect(runs3[2].pass_state).toBe("provisional");
      expect(runs3[0].state).toBe("counted");
      expect(row3.n, "EV-142 n ignores the withdrawn pass").toBe(2);
      expect(row3.worst, "EV-142 worst ignores the withdrawn pass").toBe(70);
      expect(row3.median, "EV-142 median ignores the withdrawn pass").toBe(75);
      expect(row3.evidence_date, "EV-142 evidence_date ignores the withdrawn pass").toBe("2026-12-02");
      expect(row3.counted).toBe(false);
      expect(rowReason(row3)).toBe("fewer than 3 counted passes");

      const route4 = "prov/fr17-wd4#high";
      const doc4 = runWithPrev([fr17Route(route4, "complete", [
        fr17Pass(route4, 1, "complete", "2026-12-01", 70),
        fr17Pass(route4, 2, "provisional", "2026-12-02", 80),
        fr17Pass(route4, 3, "provisional", "2026-12-03", 90),
        fr17Pass(route4, 4, "complete", "2026-12-06", 5),
      ])], route4, `${route4}#pass4`);
      const row4 = fr17ReviewRow(doc4, "fr17-wd4");
      const runs4 = (row4.runs as Json[]) ?? [];
      expect(runs4.length).toBe(4);
      expect(runs4[3].state).toBe("withdrawn");
      expect(row4.n, "EV-142 four passes with one withdrawn give n 3").toBe(3);
      expect(row4.worst).toBe(70);
      expect(row4.median).toBe(80);
      expect(row4.evidence_date).toBe("2026-12-03");
      expect(row4.counted).toBe(true);
      expect(row4.not_counted_reason ?? null).toBeNull();
    });
  });

  // EV-143 falsified by: a benchmark row counted with a null required aggregate or a missing source mark.
  it("EV-143 every benchmark.json row of the FR-17 required-fields table gives its named reason", async () => {
    await check("EV-143 benchmark required fields", () => {
      const good = (key: string): Json => ({
        id: key,
        provider_model: `opencode-go/${key}#high`,
        score: { total: 50 },
        usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
        ranked: true,
        trust: { rankable: true },
        fixture_revision: 2,
        sources: { agent: `runs/${key}-run`, regrade: `runs/${key}-run` },
        repeats: { n: 1, runs: [`${key}-run`], totals: [50], median: 50, worst: 50 },
        evidence_date: "2026-12-01",
      });
      const byKey: Record<string, Json> = {};
      const add = (key: string, mutate: (e: Json) => void): void => {
        const entry = good(key);
        mutate(entry);
        byKey[key] = entry;
      };
      byKey["fr17b-good"] = good("fr17b-good");
      add("fr17b-noid", (e) => { delete e.id; });
      add("fr17b-noscore", (e) => { e.score = {}; });
      add("fr17b-nousage", (e) => { delete e.usage; });
      add("fr17b-noranked", (e) => { e.ranked = false; });
      add("fr17b-notrust", (e) => { e.trust = { rankable: false }; });
      add("fr17b-non", (e) => { e.repeats = { n: 0, runs: ["fr17b-non-run"], totals: [50], median: 50, worst: 50 }; });
      add("fr17b-noruns", (e) => { e.repeats = { n: 1, totals: [50], median: 50, worst: 50 }; });
      add("fr17b-nomed", (e) => { e.repeats = { n: 1, runs: ["fr17b-nomed-run"], totals: [50], worst: 50 }; });
      add("fr17b-noworst", (e) => { e.repeats = { n: 1, runs: ["fr17b-noworst-run"], totals: [50], median: 50 }; });
      add("fr17b-nofix", (e) => { delete e.fixture_revision; });
      add("fr17b-noregrade", (e) => { e.sources = { agent: "runs/fr17b-noregrade-run" }; });
      const scratch = makeScratch({
        overrides: { "docs/assets/data/benchmark.json": { schema: 1, models: Object.values(byKey) } },
      });
      const { doc } = goodRun(scratch);
      const expectFalse = (key: string, reason: string): void => {
        const row = findRows(doc, (r) => rowKey(r) === key && rowSuiteId(r) === "build")[0];
        expect(row, `EV-143 row ${key} must exist`).toBeDefined();
        expect(row.counted, `EV-143 ${key} must not count`).toBe(false);
        expect(rowReason(row), `EV-143 ${key} reason`).toBe(reason);
      };
      const control = findRows(doc, (r) => rowKey(r) === "fr17b-good" && rowSuiteId(r) === "build")[0];
      expect(control?.counted, "EV-143 control row must count").toBe(true);
      expectFalse("fr17b-noid", "missing id");
      expectFalse("fr17b-noscore", "missing score.total");
      expectFalse("fr17b-nousage", "missing usage");
      expectFalse("fr17b-noranked", "ranked is not true");
      expectFalse("fr17b-notrust", "trust.rankable is not true");
      expectFalse("fr17b-non", "repeats.n below 1");
      expectFalse("fr17b-noruns", "missing repeats.runs");
      expectFalse("fr17b-nomed", "missing repeats.median");
      expectFalse("fr17b-noworst", "missing repeats.worst");
      expectFalse("fr17b-nofix", "missing fixture_revision");
      expectFalse("fr17b-noregrade", "missing sources.regrade");
    });
  });

  // EV-144 falsified by: a tracks row counted with a missing aggregate, or a review/real-work pin changed.
  it("EV-144 every tracks.json row of the FR-17 table gives its named reason; review and real-work pins stay", async () => {
    await check("EV-144 tracks required fields and review real-work pins", () => {
      const routeGood = "prov/fr17-pgood#high";
      const routeEmpty = "prov/fr17-pempty#high";
      const routeInc = "prov/fr17-pinc#high";
      const routeMissB = "prov/fr17-pmissb#high";
      const routeMissF = "prov/fr17-pmissf#high";
      const missB = fr17Pass(routeMissB, 3, "provisional", "2026-12-03", 90);
      delete missB.blocker_recall;
      const missF = fr17Pass(routeMissF, 3, "provisional", "2026-12-03", 90);
      delete missF.false_claims;
      const routeless: Json = {
        state: "complete",
        passes: [fr17Pass("prov/fr17-pgood#high", 9, "complete", "2026-12-01", 10)],
      };
      const reviewDoc = fr17ReviewRun([
        fr17Route(routeGood, "complete", [
          fr17Pass(routeGood, 1, "complete", "2026-12-01", 70),
          fr17Pass(routeGood, 2, "provisional", "2026-12-02", 80),
          fr17Pass(routeGood, 3, "provisional", "2026-12-03", 90),
        ]),
        fr17Route(routeEmpty, "complete", []),
        fr17Route(routeInc, "incomplete", [fr17Pass(routeInc, 1, "provisional", "2026-12-01", 70)]),
        fr17Route(routeMissB, "complete", [
          fr17Pass(routeMissB, 1, "complete", "2026-12-01", 70),
          fr17Pass(routeMissB, 2, "provisional", "2026-12-02", 80),
          missB,
        ]),
        fr17Route(routeMissF, "complete", [
          fr17Pass(routeMissF, 1, "complete", "2026-12-01", 70),
          fr17Pass(routeMissF, 2, "provisional", "2026-12-02", 80),
          missF,
        ]),
        routeless,
      ]);
      const reviewRows = findRows(reviewDoc, (r) => rowSuiteId(r) === "review");
      expect(reviewRows.length, "EV-144 a review entry with no route makes no row").toBe(5);
      expect(fr17ReviewRow(reviewDoc, "fr17-pgood").counted).toBe(true);
      const empty = fr17ReviewRow(reviewDoc, "fr17-pempty");
      expect(empty.counted).toBe(false);
      expect(rowReason(empty)).toBe("no evidence");
      expect(empty.evidence_date ?? null).toBeNull();
      expect(rowReason(fr17ReviewRow(reviewDoc, "fr17-pinc"))).toBe("route state is not complete");
      expect(rowReason(fr17ReviewRow(reviewDoc, "fr17-pmissb"))).toBe("pass 3 missing blocker_recall");
      expect(rowReason(fr17ReviewRow(reviewDoc, "fr17-pmissf"))).toBe("pass 3 missing false_claims");

      const prodGood = fr17Producer("opencode-go/fr17-pgood", ["opencode-go/fr17-pgood#high"]);
      const prodNoModel = fr17Producer("opencode-go/fr17-pnomodel", ["opencode-go/fr17-pnomodel#high"]);
      delete prodNoModel.model;
      const prodNoTasks = fr17Producer("opencode-go/fr17-pnotasks", ["opencode-go/fr17-pnotasks#high"]);
      delete prodNoTasks.tasks;
      prodNoTasks.pass = 0;
      prodNoTasks.accepted = 0;
      const prodNullRate = fr17Producer("opencode-go/fr17-pnullrate", ["opencode-go/fr17-pnullrate#high"]);
      prodNullRate.first_round = { value: null, n: 0 };
      const checkGood = fr17Checker("opencode-go/fr17-cgood", ["opencode-go/fr17-cgood#high"]);
      const checkNoModel = fr17Checker("opencode-go/fr17-cnomodel", ["opencode-go/fr17-cnomodel#high"]);
      delete checkNoModel.model;
      const checkNoRuns = fr17Checker("opencode-go/fr17-cnoruns", ["opencode-go/fr17-cnoruns#high"]);
      delete checkNoRuns.runs;
      const checkNullRate = fr17Checker("opencode-go/fr17-cnullrate", ["opencode-go/fr17-cnullrate#high"]);
      checkNullRate.pass_rate = { value: null, n: 0 };
      const rwScratch = fr17RealWorkScratch(
        [prodGood, prodNoModel, prodNoTasks, prodNullRate],
        [checkGood, checkNoModel, checkNoRuns, checkNullRate],
      );
      const rwDoc = goodRun(rwScratch).doc;
      const rwFind = (key: string): Row => findRows(rwDoc, (r) => r.area === "real_work" && rowKey(r) === key)[0];
      expect(findRows(rwDoc, (r) => r.area === "real_work" && r.role_type === "build").length, "EV-144 a producer with no model makes no row").toBe(3);
      expect(findRows(rwDoc, (r) => r.area === "real_work" && r.role_type === "acceptance").length, "EV-144 a checker with no model makes no row").toBe(3);
      expect(rwFind("fr17-pgood")?.counted).toBe(true);
      const noTasksRow = rwFind("fr17-pnotasks");
      expect(noTasksRow?.counted).toBe(false);
      expect(rowReason(noTasksRow!)).toBe("tasks 0 below MIN_COUNT 5");
      expect(rowReason(rwFind("fr17-pnullrate")!)).toBe("null rate");
      expect(rwFind("fr17-cgood")?.counted, "EV-144 a checker row keeps its gate count rule").toBe(true);
      expect(rowReason(rwFind("fr17-cnoruns")!)).toBe("runs 0 below MIN_COUNT 5");
      expect(rowReason(rwFind("fr17-cnullrate")!)).toBe("null rate");

      const trackGood = (key: string): Json => ({
        slug: key,
        model: `opencode-go/${key}#high`,
        total: 60,
        fixture_revision: 2,
        run_id: `${key}-run`,
        repeats: { n: 1, runs: [`${key}-run`], totals: [60], median: 60, worst: 60 },
      });
      const variants: Record<string, Json> = { "fr17t-good": trackGood("fr17t-good") };
      const addTrack = (key: string, mutate: (e: Json) => void): void => {
        const entry = trackGood(key);
        mutate(entry);
        variants[key] = entry;
      };
      addTrack("fr17t-noslug", (e) => { delete e.slug; });
      addTrack("fr17t-nototal", (e) => { delete e.total; });
      addTrack("fr17t-non", (e) => { e.repeats = { n: 0, runs: ["fr17t-non-run"], totals: [60], median: 60, worst: 60 }; });
      addTrack("fr17t-noruns", (e) => { e.repeats = { n: 1, totals: [60], median: 60, worst: 60 }; });
      addTrack("fr17t-nomed", (e) => { e.repeats = { n: 1, runs: ["fr17t-nomed-run"], totals: [60], worst: 60 }; });
      addTrack("fr17t-noworst", (e) => { e.repeats = { n: 1, runs: ["fr17t-noworst-run"], totals: [60], median: 60 }; });
      addTrack("fr17t-nofix", (e) => { delete e.fixture_revision; });
      const tracksDoc = readJson(join(FIX, "tracks.json"));
      tracksDoc.tracks.bugfix.models = Object.values(variants);
      const trackScratch = makeScratch({ overrides: { "docs/assets/data/tracks.json": tracksDoc } });
      const trackDocRows = goodRun(trackScratch).doc;
      expect(findRows(trackDocRows, (r) => rowKey(r) === "fr17t-good" && rowSuiteId(r) === "bugfix")[0]?.counted).toBe(true);
      const expectTrackFalse = (key: string, reason: string): void => {
        const row = findRows(trackDocRows, (r) => rowKey(r) === key && rowSuiteId(r) === "bugfix")[0];
        expect(row, `EV-144 track row ${key} must exist`).toBeDefined();
        expect(row.counted, `EV-144 ${key} must not count`).toBe(false);
        expect(rowReason(row), `EV-144 ${key} reason`).toBe(reason);
      };
      expectTrackFalse("fr17t-noslug", "missing slug");
      expectTrackFalse("fr17t-nototal", "missing total");
      expectTrackFalse("fr17t-non", "repeats.n below 1");
      expectTrackFalse("fr17t-noruns", "missing repeats.runs");
      expectTrackFalse("fr17t-nomed", "missing repeats.median");
      expectTrackFalse("fr17t-noworst", "missing repeats.worst");
      expectTrackFalse("fr17t-nofix", "missing fixture_revision");
    });
  });

  // EV-145 falsified by: a broken accepted/known/tasks order counted, or a tests or record outcome row uncounted.
  it("EV-145 the bench order rule gives the out-of-order reason; outcome rows of each role type stay counted", async () => {
    await check("EV-145 picker bench rules", () => {
      const goodOrder = fr17Producer("opencode-go/fr17-ordok", ["opencode-go/fr17-ordok#high"]);
      goodOrder.pass = 4;
      goodOrder.fail = 2;
      goodOrder.accepted = 6;
      const badAccepted = fr17Producer("opencode-go/fr17-ordacc", ["opencode-go/fr17-ordacc#high"]);
      badAccepted.pass = 3;
      badAccepted.fail = 1;
      badAccepted.accepted = 5;
      const badKnown = fr17Producer("opencode-go/fr17-ordknown", ["opencode-go/fr17-ordknown#high"]);
      badKnown.pass = 5;
      badKnown.fail = 2;
      badKnown.accepted = 6;
      const scratch = fr17RealWorkScratch([goodOrder, badAccepted, badKnown]);
      const { doc } = goodRun(scratch);
      const findBuild = (key: string): Row => oneRow(doc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === key, `EV-145 ${key}`);
      expect(findBuild("fr17-ordok").counted, "EV-145 an ordered producer row counts").toBe(true);
      const ordAcc = findBuild("fr17-ordacc");
      expect(ordAcc.accepted).toBe(5);
      expect(ordAcc.known).toBe(4);
      expect(ordAcc.tasks).toBe(6);
      expect(ordAcc.counted).toBe(false);
      expect(rowReason(ordAcc)).toBe("accepted, known and tasks out of order");
      const ordKnown = findBuild("fr17-ordknown");
      expect(ordKnown.known).toBe(7);
      expect(ordKnown.tasks).toBe(6);
      expect(ordKnown.counted).toBe(false);
      expect(rowReason(ordKnown)).toBe("accepted, known and tasks out of order");

      const runs: OutcomeRunInput[] = [
        ...decidedRuns(1, "red", "prov/fr17-mt-tests#high", 6, 4, "2026-12-02"),
        ...decidedRuns(101, "record", "prov/fr17-mt-record#high", 6, 4, "2026-12-02"),
        ...decidedRuns(201, "review-a", "prov/fr17-mt-review#high", 6, 4, "2026-12-02"),
        ...decidedRuns(301, "strategy", "prov/fr17-mt-strat#high", 6, 4, "2026-12-02"),
      ];
      const outcome = outcomesScratch(runs);
      const outcomeDoc = runOutcomes(outcome.scratch, outcome.dbPath).doc;
      const reviewRow = decidedRow(outcomeDoc, "fr17-mt-review", "review", "EV-145 review outcome");
      expect(reviewRow.counted, "EV-145 a review outcome row counts by decided runs").toBe(true);
      const stratRow = decidedRow(outcomeDoc, "fr17-mt-strat", "strategy", "EV-145 strategy outcome");
      expect(stratRow.counted, "EV-145 a strategy outcome row counts by decided runs").toBe(true);
      const testsRow = decidedRow(outcomeDoc, "fr17-mt-tests", "tests", "EV-145 tests outcome");
      expect(testsRow.not_counted_reason ?? null, "EV-145 a tests outcome row counts by decided runs").toBeNull();
      expect(testsRow.counted).toBe(true);
      expect("tasks" in testsRow, "EV-145 a tests outcome row holds no tasks field by design").toBe(false);
      const recordRow = decidedRow(outcomeDoc, "fr17-mt-record", "record", "EV-145 record outcome");
      expect(recordRow.not_counted_reason ?? null, "EV-145 a record outcome row counts by decided runs").toBeNull();
      expect(recordRow.counted).toBe(true);
      expect("tasks" in recordRow, "EV-145 a record outcome row holds no tasks field by design").toBe(false);
    });
  });

  // EV-146 falsified by: stored identity restored across a provider or route-list change.
  it("EV-146 stored identity restores only on the same key and the exact route list", async () => {
    await check("EV-146 identity restore route match", () => {
      const entry = fr17BenchmarkEntry("fr17-same", ["fr17-same-r1"], [80]);
      entry.provider_model = "provider-b/fr17-same#high";
      const prevFor = (routes: string[], canonical: string, family: string): Json => ({
        schema: "bench-evidence/1",
        revision: 5,
        published_at: "2026-12-07T00:00:00Z",
        bench_commit: "5".repeat(40),
        suites: [],
        requests: [],
        ratings: [],
        rows: [{
          model: { key: "fr17-same", canonical_id: canonical, family },
          effort: "high",
          role_type: "build",
          area: "batch",
          suite: { id: "build", revision: 2 },
          evidence_date: null,
          routes,
          counted: true,
          not_counted_reason: null,
          runs: [{ run_id: "fr17-same-r1", date: null, score: 80, state: "counted", tokens: null }],
          n: 1,
          worst: 80,
          median: 80,
          tokens: null,
        }],
      });
      const runWithPrev = (prev: Json, label: string): Row => {
        const scratch = makeScratch({
          overrides: { "docs/assets/data/benchmark.json": { schema: 1, models: [entry] } },
        });
        const prevPath = join(scratch.inputs, `prev-${label}.json`);
        writeJson(prevPath, prev);
        const result = runExporter(scratch, [
          "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
          "--catalog", catalogArg(), "--previous", prevPath,
        ], {}, `evidence-fr17-${label}.json`);
        const doc = expectGood(result, `EV-146 ${label} run`);
        return oneRow(doc, (r) => rowKey(r) === "fr17-same" && rowSuiteId(r) === "build", `EV-146 ${label}`);
      };
      const matched = runWithPrev(prevFor(["provider-b/fr17-same#high"], "corp-b/fr17-same", "FamB"), "matched");
      expect(matched.model.canonical_id).toBe("corp-b/fr17-same");
      expect(matched.model.family).toBe("FamB");
      const otherProvider = runWithPrev(prevFor(["provider-a/fr17-same#high"], "corp-a/fr17-same", "FamA"), "other-provider");
      expect(otherProvider.model.canonical_id ?? null, "EV-146 a different provider route takes no stored canonical id").toBeNull();
      expect(otherProvider.model.family ?? null, "EV-146 a different provider route takes no stored family").toBeNull();
      const extraRoute = runWithPrev(
        prevFor(["provider-b/fr17-same#high", "provider-b/fr17-same#low"], "corp-b/fr17-same", "FamB"),
        "extra-route",
      );
      expect(extraRoute.model.canonical_id ?? null, "EV-146 a different route list takes no stored canonical id").toBeNull();
      expect(extraRoute.model.family ?? null, "EV-146 a different route list takes no stored family").toBeNull();
    });
  });

  // EV-147 falsified by: a present suite with no models key, or real-work with no checker key, published.
  it("EV-147 nested envelope keys marked fix fail the read with exit 2 and publish nothing", async () => {
    await check("EV-147 nested envelopes", () => {
      const scratch = makeScratch();
      const control = goodRun(scratch);
      expect(control.doc.revision).toBe(1);

      const hostile = (label: string, args: string[], token: RegExp): void => {
        const outName = `evidence-fr17-${label}.json`;
        writeText(join(scratch.outDir, outName), "sentinel-bytes\n");
        const result = runExporter(scratch, [
          "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(), ...args,
        ], {}, outName);
        expect(result.status, `EV-147 ${label} must exit 2`).toBe(2);
        expect(readFileSync(result.out, "utf8"), `EV-147 ${label} must publish nothing`).toBe("sentinel-bytes\n");
        expect(`${result.stdout}${result.stderr}`, `EV-147 ${label} must name the source`).toMatch(token);
        expect(`${result.stdout}${result.stderr}`).not.toContain("export-evidence.py");
      };

      const benchNoModels = readJson(join(FIX, "benchmark.json"));
      delete benchNoModels.models;
      const benchPath = join(scratch.inputs, "benchmark-nomodels.json");
      writeJson(benchPath, benchNoModels);
      hostile("bench-nomodels", ["--benchmark", benchPath], /benchmark/i);

      const realNoProducer = readJson(join(FIX, "real-work.json"));
      delete realNoProducer.producer;
      const realPath = join(scratch.inputs, "real-work-noproducer.json");
      writeJson(realPath, realNoProducer);
      hostile("real-noproducer", ["--real-work", realPath], /real[-_]work/i);

      const absentSuite = readJson(join(FIX, "tracks.json"));
      delete absentSuite.tracks.change;
      const absentPath = join(scratch.inputs, "tracks-absent-suite.json");
      writeJson(absentPath, absentSuite);
      const absentRun = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--tracks", absentPath,
      ], {}, "evidence-fr17-absent-suite.json");
      const absentDoc = expectGood(absentRun, "EV-147 suite absent from tracks.json is skipped");
      expect(findRows(absentDoc, (r) => rowSuiteId(r) === "change").length).toBe(0);
      expect(findRows(absentDoc, (r) => rowSuiteId(r) === "bugfix").length).toBeGreaterThan(0);

      for (const suite of ["bugfix", "tests", "change", "docs-and-ops"]) {
        const doc = readJson(join(FIX, "tracks.json"));
        doc.tracks[suite] = { weights: {} };
        const path = join(scratch.inputs, `tracks-nomodels-${suite}.json`);
        writeJson(path, doc);
        hostile(`tracks-nomodels-${suite}`, ["--tracks", path], /tracks/i);
      }

      const realNoChecker = readJson(join(FIX, "real-work.json"));
      delete realNoChecker.checker;
      const checkerPath = join(scratch.inputs, "real-work-nochecker.json");
      writeJson(checkerPath, realNoChecker);
      hostile("real-nochecker", ["--real-work", checkerPath], /real[-_]work/i);
    });
  });

  // EV-148 falsified by: the default request file ignored, an envelope rejected, a bad shape published, or a request dropped.
  it("EV-148 the request file answers every request under the default path, both shapes and the duplicate rule", async () => {
    await check("EV-148 request file shapes and default path", () => {
      const scratch = makeScratch();
      const bareRun = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", join(FIX, "requests.json"),
      ], {}, "evidence-fr17-req-bare.json");
      const bareDoc = expectGood(bareRun, "EV-148 bare list run");
      expect((bareDoc.requests as Json[]).length).toBe(EXPECTED.requests_count);

      const missingDefault = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
      ], {}, "evidence-fr17-req-missing-default.json");
      expect(expectGood(missingDefault, "EV-148 missing default run").requests).toEqual([]);

      const envelopePath = join(FIX, "requests-envelope.json");
      const envelopeRun = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", envelopePath,
      ], {}, "evidence-fr17-req-envelope.json");
      const envelopeDoc = expectGood(envelopeRun, "EV-148 envelope run");
      const answers = envelopeDoc.requests as Json[];
      expect(answers.length).toBe(EXPECTED.requests_count);
      const requestIds = ((readJson(envelopePath).requests) as Json[]).map((r) => r.id).sort();
      expect(answers.map((a) => a.id).sort()).toEqual(requestIds);
      const pm = answers.filter((a) => String(a.id).startsWith("pm-20261207-subq-"));
      expect(pm.length).toBe(6);
      for (const answer of pm) {
        expect(answer.state).toBe("skipped");
        // FR-22 S5 full-key comparison: no routed derived key equals
        // subq-savant-1.4, so the reason is unknown model key.
        expect(answer.reason).toBe("unknown model key");
      }
      const scored = answers.find((a) => a.id === "syn-20261201-alpha-build");
      expect(scored?.state).toBe("scored");
      expect(scored?.date).toBe(EXPECTED.syn_request_date);

      const noVersion = join(scratch.inputs, "requests-envelope-noversion.json");
      writeJson(noVersion, {
        generated_at: "2026-12-07T00:00:00Z",
        requests: readJson(envelopePath).requests,
      });
      const noVersionRun = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--requests", noVersion,
      ], {}, "evidence-fr17-req-noversion.json");
      expect((expectGood(noVersionRun, "EV-148 envelope without version run").requests as Json[]).length).toBe(EXPECTED.requests_count);

      const defaultFile = join(scratch.home, "Desktop/advantage-pr/measure/reports/bench-requests.json");
      mkdirSync(dirname(defaultFile), { recursive: true });
      cpSync(envelopePath, defaultFile);
      const defaultRun = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
      ], {}, "evidence-fr17-req-default.json");
      const defaultDoc = expectGood(defaultRun, "EV-148 default path run");
      expect((defaultDoc.requests as Json[]).length).toBe(EXPECTED.requests_count);
      expect((defaultDoc.requests as Json[]).find((a) => a.id === "syn-20261201-alpha-build")?.state).toBe("scored");

      const edgeList = readJson(join(FIX, "requests-edge.json")) as Json[];
      const edgeEnvelope = join(scratch.inputs, "requests-edge-envelope.json");
      writeJson(edgeEnvelope, { version: 1, generated_at: "2026-12-07T00:00:00Z", requests: edgeList });
      const edgeRun = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
      ], { BENCH_EVIDENCE_REQUESTS: edgeEnvelope }, "evidence-fr17-req-edge-env.json");
      const edgeDoc = expectGood(edgeRun, "EV-148 env seam beats default run");
      const byId = Object.fromEntries((edgeDoc.requests as Json[]).map((a) => [a.id, a]));
      expect(Object.keys(byId).sort()).toEqual(edgeList.map((r) => r.id).sort());
      expect(byId["edge-unknown-key"]?.state).toBe("skipped");
      expect(byId["edge-unknown-key"]?.reason).toBe("unknown model key");
      expect(byId["edge-unknown-effort"]?.state).toBe("skipped");
      expect(byId["edge-unknown-effort"]?.reason).toBe("unknown effort");
      expect(byId["edge-unknown-role"]?.state).toBe("skipped");
      expect(byId["edge-unknown-role"]?.reason).toBe("unknown role type");
      expect(byId["edge-ok-beta"]?.state).toBe("scored");
      expect(byId["edge-ok-beta"]?.date).toBe("2026-12-04");
      expect(byId["edge-stale-alpha"]?.state).toBe("scheduled");
      expect(byId["edge-stale-alpha"]?.date).toBe("2027-01-16");

      const badShape = (label: string, value: unknown): void => {
        const path = join(scratch.inputs, `requests-bad-${label}.json`);
        writeJson(path, value);
        const outName = `evidence-fr17-reqbad-${label}.json`;
        writeText(join(scratch.outDir, outName), "sentinel-bytes\n");
        const hostileRun = runExporter(scratch, [
          "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
          "--catalog", catalogArg(), "--requests", path,
        ], {}, outName);
        expect(hostileRun.status, `EV-148 bad shape ${label} must exit 2`).toBe(2);
        expect(readFileSync(hostileRun.out, "utf8")).toBe("sentinel-bytes\n");
        expect(`${hostileRun.stdout}${hostileRun.stderr}`).toMatch(/requests/i);
      };
      badShape("nogenerated", { requests: [] });
      badShape("wrongkey", { generated_at: "2026-12-07T00:00:00Z", wrong: [] });
      badShape("reqdict", { generated_at: "2026-12-07T00:00:00Z", requests: {} });
      badShape("string", "hello");
      badShape("dup", {
        version: 1,
        generated_at: "2026-12-07T00:00:00Z",
        requests: [
          { id: "dup-fr17", model_key: "alpha-1", effort: "default", role_type: "build", requested_at: "2026-12-01" },
          { id: "dup-fr17", model_key: "alpha-1", effort: "default", role_type: "build", requested_at: "2026-12-01" },
        ],
      });
    });
  });

  // EV-149 falsified by: providers merged or split wrong, a first-route canonical id kept, or a batch merge across providers.
  it("EV-149 one outcome row per key effort and role type carries providers and the canonical rule", async () => {
    await check("EV-149 outcome providers and canonical rule", () => {
      const mainDoc = goodRun(makeScratch()).doc;
      const sharedBatch = findRows(mainDoc, (r) => rowKey(r) === "shared-1" && r.area === "batch" && r.role_type === "build");
      expect(sharedBatch.length).toBeGreaterThanOrEqual(2);
      for (const row of sharedBatch) {
        expect("providers" in row, "EV-149 a batch row carries no providers field").toBe(false);
      }

      const rwScratch = fr17RealWorkScratch([
        fr17Producer("prov-a/fr17-rw", ["prov-a/fr17-rw#high"]),
        fr17Producer("prov-b/fr17-rw", ["prov-b/fr17-rw#high"]),
      ]);
      const rwDoc = goodRun(rwScratch).doc;
      const rwRows = findRows(rwDoc, (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "fr17-rw");
      expect(rwRows.length, "EV-149 real-work.json rows never merge across providers").toBe(2);
      const rwRouteSets = rwRows.map((r) => rowRoutes(r).join("|")).sort();
      expect(rwRouteSets).toEqual(["prov-a/fr17-rw#high", "prov-b/fr17-rw#high"]);

      const scratch = makeScratch();
      const catalogPath = join(scratch.inputs, "catalog-fr17.json");
      writeJson(catalogPath, {
        object: "list",
        data: [
          { id: "prov-a/fr17-prov", canonical_id: "corp/fr17-prov", family: "ProvFam" },
          { id: "prov-b/fr17-prov", canonical_id: "corp/fr17-prov", family: "ProvFam" },
          { id: "prov-a/fr17-prov2", canonical_id: "corp-a/fr17-prov2", family: "ProvFam2" },
          { id: "prov-b/fr17-prov2", canonical_id: "corp-b/fr17-prov2", family: "ProvFam2" },
          { id: "prov-a/fr17-prov3", canonical_id: "corp/fr17-prov3", family: "ProvFam3" },
        ],
      });
      const runs: OutcomeRunInput[] = [
        ...decidedRuns(1, "red", "prov-a/fr17-prov#high", 3, 3, "2026-12-02"),
        ...decidedRuns(101, "red", "prov-b/fr17-prov#high", 3, 3, "2026-12-02"),
        ...decidedRuns(201, "review-a", "prov-a/fr17-prov2#high", 6, 0, "2026-12-02"),
        ...decidedRuns(301, "review-a", "prov-b/fr17-prov2#high", 6, 0, "2026-12-02"),
        ...decidedRuns(401, "review-a", "prov-a/fr17-prov3#high", 6, 0, "2026-12-02"),
        ...decidedRuns(501, "review-a", "prov-b/fr17-prov3#high", 6, 0, "2026-12-02"),
      ];
      const dbPath = join(scratch.inputs, "outcomes-fr17.sqlite");
      buildOutcomesDb(dbPath, runs);
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogPath, "--outcomes-db", dbPath,
      ], {}, "evidence-fr17-providers.json");
      const doc = expectGood(result, "EV-149 outcomes run");

      const same = decidedRow(doc, "fr17-prov", "tests", "EV-149 fr17-prov");
      expect(same.providers).toEqual(["prov-a", "prov-b"]);
      expect(same.routes).toEqual(["prov-a/fr17-prov#high", "prov-b/fr17-prov#high"]);
      expect(same.decided).toBe(12);
      expect(same.model.canonical_id, "EV-149 every route resolves to one canonical id").toBe("corp/fr17-prov");

      const differ = decidedRow(doc, "fr17-prov2", "review", "EV-149 fr17-prov2");
      expect(differ.providers).toEqual(["prov-a", "prov-b"]);
      expect(differ.routes).toEqual(["prov-a/fr17-prov2#high", "prov-b/fr17-prov2#high"]);
      expect(differ.decided).toBe(12);
      expect(differ.model.canonical_id ?? null, "EV-149 routes with different canonical ids give null").toBeNull();
      expect(differ.counted).toBe(true);

      const partial = decidedRow(doc, "fr17-prov3", "review", "EV-149 fr17-prov3");
      expect(partial.providers).toEqual(["prov-a", "prov-b"]);
      expect(partial.model.canonical_id ?? null, "EV-149 a route with no canonical id gives null").toBeNull();
    });
  });

  // EV-150 falsified by: a revision other than 6, a network import, or no providers field at revision 6.
  it("EV-150 revision 6 over previous rev5 with no network call", async () => {
    await check("EV-150 revision 6", () => {
      const scratch = makeScratch();
      const plain = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
        "--catalog", catalogArg(), "--previous", join(FIX, "previous-rev5.json"),
      ], {}, "evidence-fr17-rev6.json");
      expect(expectGood(plain, "EV-150 previous rev5 run").revision).toBe(6);
      if (!existsSync(EXPORTER)) throw new Error("EV-150 exporter source is missing");
      const source = readFileSync(EXPORTER, "utf8");
      const netMods = ["socket", "ssl", "urllib.request", "http.client", "http.server", "requests", "httpx", "aiohttp", "ftplib", "smtplib", "telnetlib", "xmlrpc.client"];
      for (const mod of netMods) {
        const hit = source.split("\n").some((line) => {
          const s = line.trim();
          return s === `import ${mod}` || s.startsWith(`import ${mod} `) || s === `from ${mod} import` || s.startsWith(`from ${mod} import `);
        });
        expect(hit, `EV-150 exporter must not import ${mod}`).toBe(false);
      }

      const runs = decidedRuns(1, "review-a", "prov/fr17-rev6#high", 10, 0, "2026-12-02");
      const outcome = outcomesScratch(runs);
      const { doc } = runOutcomes(outcome.scratch, outcome.dbPath, ["--previous", join(FIX, "previous-rev5.json")]);
      expect(doc.revision).toBe(6);
      const row = decidedRow(doc, "fr17-rev6", "review", "EV-150 fr17-rev6");
      expect(row.providers).toEqual(["prov"]);
    });
  });

  // EV-151 falsified by: the scratch git helper inheriting the parent HOME or git config.
  it("EV-151 the scratch git helper uses a scratch HOME and isolated git config", async () => {
    await check("EV-151 git helper isolation", () => {
      const scratch = makeScratch();
      const env = scratchGitEnv(scratch.repo);
      expect(env.HOME).toBe(scratch.home);
      expect(env.GIT_CONFIG_NOSYSTEM).toBe("1");
      expect(env.GIT_CONFIG_GLOBAL).toBe(join(scratch.home, ".gitconfig"));
      git(scratch.repo, ["config", "--global", "user.email", "poison@example.invalid"]);
      expect(readFileSync(join(scratch.home, ".gitconfig"), "utf8")).toContain("poison@example.invalid");
      const localOrigin = git(scratch.repo, ["config", "--show-origin", "--get", "user.email"]);
      expect(localOrigin).toMatch(/^file:\.git\/config\t/);
      const globalOrigin = git(scratch.repo, ["config", "--show-origin", "--global", "--get", "user.email"]);
      expect(globalOrigin).toContain(join(scratch.home, ".gitconfig"));
      const listed = git(scratch.repo, ["config", "--show-origin", "--list"]);
      for (const line of listed.split("\n")) {
        const originPath = line.split("\t")[0].replace(/^file:/, "");
        expect(originPath === ".git/config" || originPath.startsWith(scratch.root), `EV-151 config origin must sit in the scratch folder: ${line}`).toBe(true);
      }
    });
  });
});

/* FR-19 revision 7 helpers. Fixture copies only. */

function fr19PrevDoc(rows: Json[]): Json {
  return {
    schema: "bench-evidence/1",
    revision: 6,
    published_at: "2026-12-07T17:00:00Z",
    bench_commit: "6".repeat(40),
    suites: [],
    requests: [],
    ratings: [],
    rows,
  };
}

function fr19KimiPrev(withdrawnIds: string[]): Json {
  return fr19PrevDoc([{
    model: { key: "kimi-fr17", canonical_id: null, family: null },
    effort: "high",
    role_type: "tests",
    area: "batch",
    suite: { id: "tests", revision: 2 },
    evidence_date: "2026-12-04",
    routes: ["opencode-go/kimi-fr17#high"],
    counted: true,
    not_counted_reason: null,
    runs: withdrawnIds.map((run_id) => ({
      run_id,
      date: run_id.startsWith("tt-b") ? "2026-12-04" : "2026-12-02",
      score: run_id.startsWith("tt-b") ? 0 : 98.5,
      state: "withdrawn",
      arm: run_id.startsWith("tt-b") ? "b" : "a",
      tokens: null,
    })),
    n: withdrawnIds.length,
    worst: 0,
    median: 49.25,
    tokens: null,
  }]);
}

describe("EV-152 to EV-157 FR-19 revision 7 fix round 2", () => {
  // EV-152 falsified by: one withdrawn arm marks the merged row all runs withdrawn.
  it("EV-152 merged withdrawal eligibility comes from the merged live runs", async () => {
    await check("EV-152 merged withdrawal eligibility", () => {
      const scratch = makeScratch({
        overrides: { "docs/assets/data/tracks.json": readJson(join(FIX, "tracks-two-arms.json")) },
      });
      const runWithPrev = (withdrawnIds: string[], outName: string): Row => {
        const prevPath = join(scratch.inputs, `prev-fr19-${outName}.json`);
        writeJson(prevPath, fr19KimiPrev(withdrawnIds));
        const doc = runFr13(scratch, ["--previous", prevPath], outName).doc;
        return oneRow(doc, (r) => rowKey(r) === "kimi-fr17" && rowSuiteId(r) === "tests", `EV-152 ${outName}`);
      };

      const single = runWithPrev(["tt-b-kimi-r1"], "evidence-fr19-wd-b.json");
      const singleRuns = (single.runs as Json[]) ?? [];
      expect(single.counted, "EV-152 one live arm counts the merged row").toBe(true);
      expect(single.not_counted_reason ?? null, "EV-152 one live arm takes no withdrawal reason").toBeNull();
      expect(single.n, "EV-152 n counts the live arm run only").toBe(1);
      expect(single.worst, "EV-152 worst is the live arm score").toBe(98.5);
      expect(single.median, "EV-152 median is the live arm score").toBe(98.5);
      expect(single.evidence_date, "EV-152 evidence_date is the newest live run date").toBe("2026-12-02");
      expect(singleRuns.map((run) => run.run_id)).toEqual(["tt-a-kimi-r1", "tt-b-kimi-r1"]);
      expect(singleRuns.map((run) => run.arm)).toEqual(["a", "b"]);
      expect(singleRuns.map((run) => run.state)).toEqual(["counted", "withdrawn"]);

      const both = runWithPrev(["tt-a-kimi-r1", "tt-b-kimi-r1"], "evidence-fr19-wd-both.json");
      expect(both.counted, "EV-152 no live run remains").toBe(false);
      expect(rowReason(both)).toBe("all runs withdrawn");
      expect(((both.runs as Json[]) ?? []).map((run) => run.state)).toEqual(["withdrawn", "withdrawn"]);
    });
  });

  // EV-153 falsified by: a stored canonical id overrides a current catalog conflict.
  it("EV-153 a stored canonical id never overrides a current catalog conflict on an outcome row", async () => {
    await check("EV-153 stored canonical id and current catalog", () => {
      const scratch = makeScratch();
      const runs: OutcomeRunInput[] = [
        ...decidedRuns(1, "review-a", "provider-a/same#high", 5, 0, "2026-12-02"),
        ...decidedRuns(101, "review-a", "provider-b/same#high", 5, 0, "2026-12-02"),
      ];
      const dbPath = join(scratch.inputs, "outcomes-fr19.sqlite");
      buildOutcomesDb(dbPath, runs);
      const routes = ["provider-a/same#high", "provider-b/same#high"];
      const prev = fr19PrevDoc([{
        model: { key: "same", canonical_id: "old/id", family: null },
        effort: "high",
        role_type: "review",
        area: "real_work",
        suite: null,
        evidence_date: "2026-12-02",
        routes,
        providers: ["provider-a", "provider-b"],
        counted: true,
        not_counted_reason: null,
        window: { from: "2026-12-02", to: "2026-12-02" },
        decided: 10,
        runs_checked: 0,
        runs_unchecked: 10,
        pass: 10,
        fail: 0,
        pass_rate: 1,
        roles: ["review-a"],
        tokens: null,
      }]);
      const runCase = (label: string, catalog: Json): Row => {
        const catalogPath = join(scratch.inputs, `catalog-fr19-${label}.json`);
        writeJson(catalogPath, catalog);
        const prevPath = join(scratch.inputs, `prev-fr19-${label}.json`);
        writeJson(prevPath, prev);
        const result = runExporter(scratch, [
          "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
          "--catalog", catalogPath, "--outcomes-db", dbPath, "--previous", prevPath,
        ], {}, `evidence-fr19-${label}.json`);
        const doc = expectGood(result, `EV-153 ${label} run`);
        return decidedRow(doc, "same", "review", `EV-153 ${label}`);
      };

      const conflict = runCase("conflict", {
        object: "list",
        data: [
          { id: "provider-a/same", canonical_id: "new/a" },
          { id: "provider-b/same", canonical_id: "new/b" },
        ],
      });
      expect(conflict.model.canonical_id ?? null, "EV-153 conflicting current ids give null, not the stored id").toBeNull();
      expect(conflict.providers).toEqual(["provider-a", "provider-b"]);
      expect(conflict.routes).toEqual(routes);
      expect(conflict.decided).toBe(10);
      expect(conflict.counted).toBe(true);

      const unresolved = runCase("unresolved", { object: "list", data: [] });
      expect(unresolved.model.canonical_id, "EV-153 no current resolution restores the stored id on the exact routes").toBe("old/id");

      const sameId = runCase("same-id", {
        object: "list",
        data: [
          { id: "provider-a/same", canonical_id: "new/same" },
          { id: "provider-b/same", canonical_id: "new/same" },
        ],
      });
      expect(sameId.model.canonical_id, "EV-153 one current id on every route wins over the stored id").toBe("new/same");
    });
  });

  // EV-154 falsified by: a non-regular file at a request path reads as an absent file.
  it("EV-154 a directory or socket at a request path fails the read with exit 2 and publishes nothing", async () => {
    await check("EV-154 request path file type", () => {
      const scratch = makeScratch();
      expect(goodRun(scratch).doc.requests, "EV-154 control run publishes").toEqual([]);

      const hostile = (label: string, args: string[]): void => {
        const outName = `evidence-fr19-${label}.json`;
        writeText(join(scratch.outDir, outName), "sentinel-bytes\n");
        const result = runExporter(scratch, [
          "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(), ...args,
        ], {}, outName);
        expect(result.status, `EV-154 ${label} must exit 2`).toBe(2);
        expect(readFileSync(result.out, "utf8"), `EV-154 ${label} must publish nothing`).toBe("sentinel-bytes\n");
        expect(`${result.stdout}${result.stderr}`, `EV-154 ${label} must name the source`).toMatch(/requests/i);
        expect(`${result.stdout}${result.stderr}`).not.toContain("export-evidence.py");
      };

      const defaultFile = join(scratch.home, "Desktop/advantage-pr/measure/reports/bench-requests.json");
      mkdirSync(defaultFile, { recursive: true });
      hostile("req-dir-default", []);

      const seamDir = join(scratch.inputs, "requests-dir");
      mkdirSync(seamDir, { recursive: true });
      hostile("req-dir-seam", ["--requests", seamDir]);

      rmSync(defaultFile, { recursive: true, force: true });
      const socketScript = "import socket, sys\ns = socket.socket(socket.AF_UNIX)\ns.bind(sys.argv[1])\ns.close()\n";
      const made = spawnSync("python3", ["-I", "-c", socketScript, defaultFile], { encoding: "utf8", timeout: 60_000 });
      expect(made.status, `EV-154 socket fixture must build: ${made.stderr}`).toBe(0);
      hostile("req-socket-default", []);

      rmSync(defaultFile, { force: true });
      const absentRun = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
      ], {}, "evidence-fr19-req-absent.json");
      expect(expectGood(absentRun, "EV-154 absent default run").requests, "EV-154 only an absent default path gives no requests").toEqual([]);
    });
  });

  // EV-155 falsified by: a present null or non-object suite in tracks.json reads as absent.
  it("EV-155 a present null or non-object tracks suite fails the read with exit 2 and publishes nothing", async () => {
    await check("EV-155 present null suite", () => {
      const scratch = makeScratch();
      expect(goodRun(scratch).doc.revision).toBe(1);

      const hostile = (label: string, value: unknown): void => {
        const doc = readJson(join(FIX, "tracks.json"));
        doc.tracks.tests = value;
        const path = join(scratch.inputs, `tracks-fr19-${label}.json`);
        writeJson(path, doc);
        const outName = `evidence-fr19-${label}.json`;
        writeText(join(scratch.outDir, outName), "sentinel-bytes\n");
        const result = runExporter(scratch, [
          "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(), "--tracks", path,
        ], {}, outName);
        expect(result.status, `EV-155 ${label} must exit 2`).toBe(2);
        expect(readFileSync(result.out, "utf8"), `EV-155 ${label} must publish nothing`).toBe("sentinel-bytes\n");
        expect(`${result.stdout}${result.stderr}`, `EV-155 ${label} must name the source`).toMatch(/tracks/i);
        expect(`${result.stdout}${result.stderr}`).not.toContain("export-evidence.py");
      };
      hostile("suite-null", null);
      hostile("suite-list", []);
      hostile("suite-string", "tests");

      const absent = readJson(join(FIX, "tracks.json"));
      delete absent.tracks.change;
      const absentPath = join(scratch.inputs, "tracks-fr19-absent.json");
      writeJson(absentPath, absent);
      const absentRun = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(), "--tracks", absentPath,
      ], {}, "evidence-fr19-suite-absent.json");
      const absentDoc = expectGood(absentRun, "EV-155 suite absent from tracks.json is skipped");
      expect(findRows(absentDoc, (r) => rowSuiteId(r) === "change").length).toBe(0);
      expect(findRows(absentDoc, (r) => rowSuiteId(r) === "tests").length).toBeGreaterThan(0);
    });
  });

  // EV-156 falsified by: a counted review row with a missing or non-numeric score and null aggregates.
  it("EV-156 a counted pass without a numeric score gives the missing-score reason; no counted row carries null aggregates", async () => {
    await check("EV-156 review pass score", () => {
      const routeMiss = "prov/fr19-noscore#high";
      const miss = fr17Pass(routeMiss, 2, "provisional", "2026-12-02", 80);
      delete miss.score;
      const routeBad = "prov/fr19-badscore#high";
      const bad = fr17Pass(routeBad, 3, "provisional", "2026-12-03", 90);
      bad.score = "90";
      const routeGood = "prov/fr19-goodscore#high";
      const doc = fr17ReviewRun([
        fr17Route(routeMiss, "complete", [
          fr17Pass(routeMiss, 1, "complete", "2026-12-01", 70),
          miss,
          fr17Pass(routeMiss, 3, "provisional", "2026-12-03", 90),
        ]),
        fr17Route(routeBad, "complete", [
          fr17Pass(routeBad, 1, "complete", "2026-12-01", 70),
          fr17Pass(routeBad, 2, "provisional", "2026-12-02", 80),
          bad,
        ]),
        fr17Route(routeGood, "complete", [
          fr17Pass(routeGood, 1, "complete", "2026-12-01", 70),
          fr17Pass(routeGood, 2, "provisional", "2026-12-02", 80),
          fr17Pass(routeGood, 3, "provisional", "2026-12-03", 90),
        ]),
      ]);

      const missRow = fr17ReviewRow(doc, "fr19-noscore");
      expect(missRow.counted, "EV-156 a pass with no score must not count").toBe(false);
      expect(rowReason(missRow)).toBe("pass 2 missing score");
      const badRow = fr17ReviewRow(doc, "fr19-badscore");
      expect(badRow.counted, "EV-156 a pass with a non-numeric score must not count").toBe(false);
      expect(rowReason(badRow)).toBe("pass 3 missing score");
      const goodRow = fr17ReviewRow(doc, "fr19-goodscore");
      expect(goodRow.counted, "EV-156 a route with numeric scores counts").toBe(true);
      expect(goodRow.n).toBe(3);
      expect(goodRow.worst).toBe(70);
      expect(goodRow.median).toBe(80);

      const mainDoc = goodRun(makeScratch()).doc;
      for (const [label, candidate] of [["EV-156 review document", doc], ["EV-156 fixture document", mainDoc]] as Array<[string, Json]>) {
        for (const row of findRows(candidate, (r) => r.counted === true)) {
          if ("n" in row || "worst" in row || "median" in row) {
            const where = `${label} counted row ${rowKey(row)}`;
            expect(typeof row.n, `${where} carries a numeric n`).toBe("number");
            expect(typeof row.worst, `${where} carries a numeric worst`).toBe("number");
            expect(typeof row.median, `${where} carries a numeric median`).toBe("number");
          }
        }
      }
    });
  });

  // EV-157 falsified by: a revision other than 7 over revision 6, or the one-arm withdrawal propagation.
  it("EV-157 revision 7 over previous rev6 with the merged live arm counted", async () => {
    await check("EV-157 revision 7", () => {
      const scratch = makeScratch({
        overrides: { "docs/assets/data/tracks.json": readJson(join(FIX, "tracks-two-arms.json")) },
      });
      const doc = runFr13(scratch, ["--previous", join(FIX, "previous-rev6.json")], "evidence-fr19-rev7.json").doc;
      expect(doc.revision, "EV-157 revision rises by 1 over revision 6").toBe(7);
      const kimi = oneRow(doc, (r) => rowKey(r) === "kimi-fr17" && rowSuiteId(r) === "tests", "EV-157 kimi-fr17");
      expect(kimi.counted, "EV-157 the live arm counts at revision 7").toBe(true);
      expect(kimi.n).toBe(1);
      expect(kimi.worst).toBe(98.5);
      expect(kimi.median).toBe(98.5);
      expect(kimi.evidence_date).toBe("2026-12-02");
      expect(((kimi.runs as Json[]) ?? []).map((run) => run.state)).toEqual(["counted", "withdrawn"]);
    });
  });
});

/* FR-20 revision 8 helpers. Fixture copies only. */

const FR20_NAN = "__FR20_NAN__";
const FR20_INF = "__FR20_INF__";

/** Serialize with the non-finite source literals the Python reader accepts. */
function fr20Text(value: unknown): string {
  return JSON.stringify(value).replaceAll(`"${FR20_NAN}"`, "NaN").replaceAll(`"${FR20_INF}"`, "1e309");
}

/** Parse a document that may hold non-finite tokens, for the row checks. */
function fr20LooseParse(raw: string): Json {
  return JSON.parse(
    raw.replace(/\bNaN\b/g, "null").replace(/-Infinity/g, "null").replace(/\bInfinity\b/g, "null"),
  ) as Json;
}

/** Strict JSON check: json.load with parse_constant raising (C-F12). */
function fr20AssertStrictJson(path: string, label: string): void {
  const script = [
    "import json, sys",
    "def boom(value):",
    "    raise ValueError('non-JSON constant ' + value)",
    "json.load(open(sys.argv[1], encoding='utf-8'), parse_constant=boom)",
  ].join("\n");
  const res = spawnSync("python3", ["-I", "-c", script, path], { encoding: "utf8", timeout: 60_000 });
  expect(res.status, `${label}: output must parse as strict JSON (no NaN or Infinity): ${res.stderr}`).toBe(0);
}

function fr20LooseDoc(result: RunResult): Json {
  expect(result.status, `FR-20 run must exit 0: ${result.stdout} ${result.stderr}`).toBe(0);
  expect(existsSync(result.out), "FR-20 output file must exist for the row checks").toBe(true);
  return fr20LooseParse(readFileSync(result.out, "utf8"));
}

interface Fr20Arm {
  runId: string;
  arm: string;
  score: number;
  date: string;
  fixtureRevision: number;
}

function fr20TracksDoc(key: string, route: string, arms: Fr20Arm[]): Json {
  const doc = readJson(join(FIX, "tracks-two-arms.json"));
  doc.tracks.tests.models = arms.map((a) => ({
    slug: key,
    model: route,
    total: a.score,
    fixture_revision: a.fixtureRevision,
    run_id: a.runId,
    repeats: { n: 1, runs: [a.runId], totals: [a.score], median: a.score, worst: a.score },
    evidence_date: a.date,
  }));
  return doc;
}

function fr20PrevDoc(
  key: string,
  route: string,
  arms: Array<{ runId: string; arm: string; score: number; date: string; withdrawn: boolean }>,
): Json {
  const hash = route.indexOf("#");
  return {
    schema: "bench-evidence/1",
    revision: 7,
    published_at: "2026-12-07T19:00:00Z",
    bench_commit: "7".repeat(40),
    suites: [],
    requests: [],
    ratings: [],
    rows: [{
      model: { key, canonical_id: null, family: null },
      effort: hash < 0 ? "unrecorded" : route.slice(hash + 1),
      role_type: "tests",
      area: "batch",
      suite: { id: "tests", revision: 2 },
      evidence_date: "2026-12-04",
      routes: [route],
      counted: true,
      not_counted_reason: null,
      runs: arms.map((a) => ({
        run_id: a.runId,
        date: a.date,
        score: a.score,
        state: a.withdrawn ? "withdrawn" : "counted",
        arm: a.arm,
        tokens: null,
      })),
      n: arms.length,
      worst: 0,
      median: 49.25,
      tokens: null,
    }],
  };
}

function fr20TwoArmRun(scratch: Scratch, prevDoc: Json, outName: string): { result: RunResult; doc: Json } {
  const prevPath = join(scratch.inputs, `prev-fr20-${outName}`);
  writeJson(prevPath, prevDoc);
  return runFr13(scratch, ["--previous", prevPath], outName);
}

/** Previous document holding 42 outcome rows (the C-F11 reproducer shape). */
function fr20OutcomePrevDoc(): Json {
  const rows = Array.from({ length: 42 }, (_, i) => ({
    model: { key: `fr20-out-${i}`, canonical_id: null, family: null },
    effort: "high",
    role_type: "tests",
    area: "real_work",
    suite: null,
    evidence_date: "2026-12-02",
    routes: [`prov/fr20-out-${i}#high`],
    providers: ["prov"],
    counted: true,
    not_counted_reason: null,
    window: { from: "2026-12-02", to: "2026-12-02" },
    decided: 10,
    runs_checked: 0,
    runs_unchecked: 10,
    pass: 10,
    fail: 0,
    pass_rate: 1,
    roles: ["red"],
    tokens: null,
  }));
  return {
    schema: "bench-evidence/1",
    revision: 7,
    published_at: "2026-12-07T19:00:00Z",
    bench_commit: "7".repeat(40),
    suites: [],
    requests: [],
    ratings: [],
    rows,
  };
}

/* FR-21 revision 9 helpers. Fixture copies only. */

const FR21_INF = "__FR21_INF__";

/** Serialize with the non-finite source literals the Python reader accepts. */
function fr21Text(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll(`"${FR21_INF}"`, "Infinity")
    .replaceAll(`"${FR20_NAN}"`, "NaN")
    .replaceAll(`"${FR20_INF}"`, "1e309");
}

interface Fr21EffortRow {
  caseName: string;
  family: string;
  state: string;
  entries: string;
  effort: string;
  counted: boolean;
  reason: string | null;
  n: number;
  worst: number | null;
  median: number | null;
  states: string[];
}

const FR21_EFFORT_ROWS: Fr21EffortRow[] = [
  { caseName: "E-DEF-LIVE", family: "DEF", state: "LIVE", entries: "one or several", effort: "default", counted: true, reason: null, n: 2, worst: 80, median: 85, states: ["counted", "counted"] },
  { caseName: "E-DEF-STICKY", family: "DEF", state: "STICKY", entries: "one or several", effort: "default", counted: true, reason: null, n: 1, worst: 90, median: 90, states: ["counted", "withdrawn"] },
  { caseName: "E-DEF-OLDREV-1", family: "DEF", state: "OLDREV-1", entries: "one", effort: "default", counted: false, reason: "all runs withdrawn", n: 0, worst: null, median: null, states: ["withdrawn", "withdrawn"] },
  { caseName: "E-DEF-OLDREV-N", family: "DEF", state: "OLDREV-N", entries: "several", effort: "default", counted: true, reason: null, n: 1, worst: 90, median: 90, states: ["counted", "withdrawn"] },
  { caseName: "E-DEF-ALLWD", family: "DEF", state: "ALLWD", entries: "one or several", effort: "default", counted: false, reason: "all runs withdrawn", n: 0, worst: null, median: null, states: ["withdrawn", "withdrawn"] },
  { caseName: "E-NAMED-LIVE", family: "NAMED", state: "LIVE", entries: "one or several", effort: "high", counted: true, reason: null, n: 2, worst: 80, median: 85, states: ["counted", "counted"] },
  { caseName: "E-NAMED-STICKY", family: "NAMED", state: "STICKY", entries: "one or several", effort: "high", counted: true, reason: null, n: 1, worst: 90, median: 90, states: ["counted", "withdrawn"] },
  { caseName: "E-NAMED-OLDREV-1", family: "NAMED", state: "OLDREV-1", entries: "one", effort: "high", counted: false, reason: "all runs withdrawn", n: 0, worst: null, median: null, states: ["withdrawn", "withdrawn"] },
  { caseName: "E-NAMED-OLDREV-N", family: "NAMED", state: "OLDREV-N", entries: "several", effort: "high", counted: true, reason: null, n: 1, worst: 90, median: 90, states: ["counted", "withdrawn"] },
  { caseName: "E-NAMED-ALLWD", family: "NAMED", state: "ALLWD", entries: "one or several", effort: "high", counted: false, reason: "all runs withdrawn", n: 0, worst: null, median: null, states: ["withdrawn", "withdrawn"] },
  { caseName: "E-MIXHL-LIVE", family: "MIXHL", state: "LIVE", entries: "one or several", effort: "unrecorded", counted: false, reason: "mixed run effort", n: 2, worst: 80, median: 85, states: ["counted", "counted"] },
  { caseName: "E-MIXHL-STICKY", family: "MIXHL", state: "STICKY", entries: "one or several", effort: "unrecorded", counted: false, reason: "mixed run effort", n: 1, worst: 90, median: 90, states: ["counted", "withdrawn"] },
  { caseName: "E-MIXHL-OLDREV-1", family: "MIXHL", state: "OLDREV-1", entries: "one", effort: "unrecorded", counted: false, reason: "all runs withdrawn", n: 0, worst: null, median: null, states: ["withdrawn", "withdrawn"] },
  { caseName: "E-MIXHL-OLDREV-N", family: "MIXHL", state: "OLDREV-N", entries: "several", effort: "unrecorded", counted: false, reason: "mixed run effort", n: 1, worst: 90, median: 90, states: ["counted", "withdrawn"] },
  { caseName: "E-MIXHL-ALLWD", family: "MIXHL", state: "ALLWD", entries: "one or several", effort: "unrecorded", counted: false, reason: "all runs withdrawn", n: 0, worst: null, median: null, states: ["withdrawn", "withdrawn"] },
  { caseName: "E-MIXDEF-LIVE", family: "MIXDEF", state: "LIVE", entries: "one or several", effort: "unrecorded", counted: false, reason: "mixed run effort", n: 2, worst: 80, median: 85, states: ["counted", "counted"] },
  { caseName: "E-MIXDEF-STICKY", family: "MIXDEF", state: "STICKY", entries: "one or several", effort: "unrecorded", counted: false, reason: "mixed run effort", n: 1, worst: 90, median: 90, states: ["counted", "withdrawn"] },
  { caseName: "E-MIXDEF-OLDREV-1", family: "MIXDEF", state: "OLDREV-1", entries: "one", effort: "unrecorded", counted: false, reason: "all runs withdrawn", n: 0, worst: null, median: null, states: ["withdrawn", "withdrawn"] },
  { caseName: "E-MIXDEF-OLDREV-N", family: "MIXDEF", state: "OLDREV-N", entries: "several", effort: "unrecorded", counted: false, reason: "mixed run effort", n: 1, worst: 90, median: 90, states: ["counted", "withdrawn"] },
  { caseName: "E-MIXDEF-ALLWD", family: "MIXDEF", state: "ALLWD", entries: "one or several", effort: "unrecorded", counted: false, reason: "all runs withdrawn", n: 0, worst: null, median: null, states: ["withdrawn", "withdrawn"] },
  { caseName: "E-NOREC-SUFFIX-LIVE", family: "NOREC-SUFFIX", state: "LIVE", entries: "one or several", effort: "high", counted: true, reason: null, n: 2, worst: 80, median: 85, states: ["counted", "counted"] },
  { caseName: "E-NOREC-SUFFIX-STICKY", family: "NOREC-SUFFIX", state: "STICKY", entries: "one or several", effort: "high", counted: true, reason: null, n: 1, worst: 90, median: 90, states: ["counted", "withdrawn"] },
  { caseName: "E-NOREC-SUFFIX-OLDREV-1", family: "NOREC-SUFFIX", state: "OLDREV-1", entries: "one", effort: "high", counted: false, reason: "all runs withdrawn", n: 0, worst: null, median: null, states: ["withdrawn", "withdrawn"] },
  { caseName: "E-NOREC-SUFFIX-OLDREV-N", family: "NOREC-SUFFIX", state: "OLDREV-N", entries: "several", effort: "high", counted: true, reason: null, n: 1, worst: 90, median: 90, states: ["counted", "withdrawn"] },
  { caseName: "E-NOREC-SUFFIX-ALLWD", family: "NOREC-SUFFIX", state: "ALLWD", entries: "one or several", effort: "high", counted: false, reason: "all runs withdrawn", n: 0, worst: null, median: null, states: ["withdrawn", "withdrawn"] },
  { caseName: "E-NOREC-PLAIN-LIVE", family: "NOREC-PLAIN", state: "LIVE", entries: "one or several", effort: "unrecorded", counted: true, reason: null, n: 2, worst: 80, median: 85, states: ["counted", "counted"] },
  { caseName: "E-NOREC-PLAIN-STICKY", family: "NOREC-PLAIN", state: "STICKY", entries: "one or several", effort: "unrecorded", counted: true, reason: null, n: 1, worst: 90, median: 90, states: ["counted", "withdrawn"] },
  { caseName: "E-NOREC-PLAIN-OLDREV-1", family: "NOREC-PLAIN", state: "OLDREV-1", entries: "one", effort: "unrecorded", counted: false, reason: "all runs withdrawn", n: 0, worst: null, median: null, states: ["withdrawn", "withdrawn"] },
  { caseName: "E-NOREC-PLAIN-OLDREV-N", family: "NOREC-PLAIN", state: "OLDREV-N", entries: "several", effort: "unrecorded", counted: true, reason: null, n: 1, worst: 90, median: 90, states: ["counted", "withdrawn"] },
  { caseName: "E-NOREC-PLAIN-ALLWD", family: "NOREC-PLAIN", state: "ALLWD", entries: "one or several", effort: "unrecorded", counted: false, reason: "all runs withdrawn", n: 0, worst: null, median: null, states: ["withdrawn", "withdrawn"] },
];

const FR21_RUNS: Record<string, string[]> = {
  DEF: ["xx-a-fr20-r1", "xx-b-fr20-r1"],
  NAMED: ["tt-a-kimi-r1", "tt-b-kimi-r1"],
  MIXHL: ["xh-a-fr20-r1", "xl-b-fr20-r1"],
  MIXDEF: ["xx-a-fr20-r1", "xh-a-fr20-r1"],
  "NOREC-SUFFIX": ["fr21-norec-a-r1", "fr21-norec-b-r1"],
  "NOREC-PLAIN": ["fr21-norec-a-r1", "fr21-norec-b-r1"],
};

function fr21Route(key: string, family: string): string {
  const suffix = family === "NAMED" || family === "NOREC-SUFFIX" ? "#high" : "";
  return `opencode-go/${key}${suffix}`;
}

function fr21Key(row: Fr21EffortRow, form: string, source: string): string {
  const tag = form === "one" ? "1" : "n";
  return `fr21-${row.caseName.toLowerCase()}-${tag}-${source}`;
}

function fr21Aggregates(totals: number[]): { median: number; worst: number } {
  const sorted = [...totals].sort((a, b) => a - b);
  const worst = sorted[0];
  const median = sorted.length % 2 === 1 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return { median, worst };
}

function fr21BenchEntry(key: string, route: string, runIds: string[], totals: number[], rev: number): Json {
  const { median, worst } = fr21Aggregates(totals);
  return {
    id: key,
    name: key,
    provider_model: route,
    score: { total: totals[0] },
    usage: { input: 1000, output: 2000, cacheRead: 3000, cacheWrite: 400 },
    ranked: true,
    trust: { rankable: true },
    fixture_revision: rev,
    sources: { agent: `runs/${runIds[0]}`, regrade: `runs/${runIds[0]}` },
    repeats: { n: runIds.length, runs: [...runIds], totals: [...totals], median, worst },
  };
}

function fr21TracksEntry(key: string, route: string, runIds: string[], totals: number[], rev: number): Json {
  const { median, worst } = fr21Aggregates(totals);
  return {
    slug: key,
    model: route,
    total: totals[0],
    fixture_revision: rev,
    run_id: runIds[0],
    repeats: { n: runIds.length, runs: [...runIds], totals: [...totals], median, worst },
    evidence_date: "2026-12-02",
  };
}

interface Fr21PrevMark {
  key: string;
  route: string;
  role: string;
  suite: string;
  runs: Array<{ runId: string; withdrawn: boolean }>;
}

function fr21PrevDoc(marks: Fr21PrevMark[]): Json {
  return {
    schema: "bench-evidence/1",
    revision: 8,
    published_at: "2026-12-07T19:00:00Z",
    bench_commit: "8".repeat(40),
    suites: [],
    requests: [],
    ratings: [],
    rows: marks.map((m) => ({
      model: { key: m.key, canonical_id: null, family: null },
      effort: "unrecorded",
      role_type: m.role,
      area: "batch",
      suite: { id: m.suite, revision: 2 },
      evidence_date: "2026-12-04",
      routes: [m.route],
      counted: true,
      not_counted_reason: null,
      runs: m.runs.map((r) => ({
        run_id: r.runId,
        date: "2026-12-02",
        score: 90,
        state: r.withdrawn ? "withdrawn" : "counted",
        tokens: null,
      })),
      n: m.runs.length,
      worst: 80,
      median: 85,
      tokens: null,
    })),
  };
}

describe("EV-158 to EV-169 FR-20 and FR-21 revision 8 and 9 fix rounds", () => {
  const DEF_A: Fr20Arm = { runId: "xx-a-fr20-r1", arm: "a", score: 98.5, date: "2026-12-02", fixtureRevision: 2 };
  const DEF_B: Fr20Arm = { runId: "xx-b-fr20-r1", arm: "b", score: 0, date: "2026-12-04", fixtureRevision: 2 };

  // EV-158 falsified by: a sticky withdrawn arm splitting the merged row (F6 plain route).
  it("EV-158 plain-route sticky withdrawal keeps one default row with the live arm counted", async () => {
    await check("EV-158 plain-route sticky withdrawal", () => {
      const key = "kimi-fr20";
      const route = "opencode-go/kimi-fr20";
      const scratch = makeScratch({
        overrides: { "docs/assets/data/tracks.json": fr20TracksDoc(key, route, [DEF_A, DEF_B]) },
      });
      const control = runFr13(scratch, [], "evidence-fr20-158-control.json").doc;
      const controlRow = oneRow(control, (r) => rowKey(r) === key && rowSuiteId(r) === "tests", "EV-158 control");
      expect(controlRow.effort, "EV-158 RN-1 control: both default records give effort default").toBe("default");
      expect(controlRow.counted, "EV-158 RN-1 control: both live arms count").toBe(true);
      expect(controlRow.n, "EV-158 RN-1 control n counts both live arms").toBe(2);

      const prev = fr20PrevDoc(key, route, [
        { ...DEF_A, withdrawn: false },
        { ...DEF_B, withdrawn: true },
      ]);
      const doc = fr20TwoArmRun(scratch, prev, "evidence-fr20-158.json").doc;
      const row = oneRow(doc, (r) => rowKey(r) === key && rowSuiteId(r) === "tests", "EV-158");
      expect(row.effort, "EV-158 withdrawn arm must not change the row effort: one row with effort default").toBe("default");
      expect(row.counted, "EV-158 the live arm counts the merged row").toBe(true);
      expect(row.not_counted_reason ?? null, "EV-158 one live arm takes no withdrawal reason").toBeNull();
      expect(row.n, "EV-158 n counts the live arm only").toBe(1);
      expect(row.worst, "EV-158 worst is the live arm score").toBe(98.5);
      expect(row.median, "EV-158 median is the live arm score").toBe(98.5);
      expect(row.evidence_date, "EV-158 evidence_date is the newest live run date").toBe("2026-12-02");
      expect(rowRoutes(row), "EV-158 routes list is the plain route").toEqual(["opencode-go/kimi-fr20"]);
      const runs = (row.runs as Json[]) ?? [];
      expect(runs.map((run) => run.run_id), "EV-158 run list keeps both arms").toEqual(["xx-a-fr20-r1", "xx-b-fr20-r1"]);
      expect(runs.map((run) => run.state), "EV-158 arm b stays withdrawn, arm a counted").toEqual(["counted", "withdrawn"]);
    });
  });

  // EV-159 falsified by: a withdrawal kind or effort source that splits the row or loses its effort (FR-21 table).
  it("EV-159 the FR-21 effort table gives one row per case for one and several entries in both sources", async () => {
    await check("EV-159 FR-21 effort table", () => {
      const failures: string[] = [];
      const attempt = (label: string, fn: () => void): void => {
        try {
          fn();
        } catch (error) {
          failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
        }
      };
      const runBatch = (source: "bench" | "tracks", form: string): Json => {
        const rows = FR21_EFFORT_ROWS.filter((r) => {
          if (r.entries === "one") return form === "one";
          if (r.entries === "several") return form === "several";
          return true;
        });
        const marks: Fr21PrevMark[] = [];
        const entries: Json[] = [];
        for (const row of rows) {
          const key = fr21Key(row, form, source);
          const route = fr21Route(key, row.family);
          const runIds = FR21_RUNS[row.family];
          const withdrawnIds = row.state === "STICKY" ? [runIds[1]] : row.state === "ALLWD" ? [...runIds] : [];
          if (withdrawnIds.length > 0) {
            marks.push({
              key,
              route,
              role: source === "bench" ? "build" : "tests",
              suite: source === "bench" ? "build" : "tests",
              runs: runIds.map((runId) => ({ runId, withdrawn: withdrawnIds.includes(runId) })),
            });
          }
          const mk = source === "bench" ? fr21BenchEntry : fr21TracksEntry;
          if (form === "one") {
            const rev = row.state === "OLDREV-1" ? 1 : 2;
            entries.push(mk(key, route, runIds, [90, 80], rev));
          } else if (row.state === "OLDREV-N") {
            entries.push(mk(key, route, [runIds[0]], [90], 2));
            entries.push(mk(key, route, [runIds[1]], [80], 1));
          } else {
            entries.push(mk(key, route, [runIds[0]], [90], 2));
            entries.push(mk(key, route, [runIds[1]], [80], 2));
          }
        }
        const scratch = source === "bench"
          ? makeScratch({ overrides: { "docs/assets/data/benchmark.json": { schema: 1, models: entries } } })
          : (() => {
              const doc = readJson(join(FIX, "tracks-two-arms.json"));
              doc.tracks.tests.models = entries;
              return makeScratch({ overrides: { "docs/assets/data/tracks.json": doc } });
            })();
        const prevPath = join(scratch.inputs, `prev-fr21-159-${source}-${form}.json`);
        writeJson(prevPath, fr21PrevDoc(marks));
        return runFr13(scratch, ["--previous", prevPath], `evidence-fr21-159-${source}-${form}.json`).doc;
      };
      const batches: Array<{ source: "bench" | "tracks"; form: string; suite: string }> = [
        { source: "bench", form: "one", suite: "build" },
        { source: "bench", form: "several", suite: "build" },
        { source: "tracks", form: "one", suite: "tests" },
        { source: "tracks", form: "several", suite: "tests" },
      ];
      for (const batch of batches) {
        const doc = runBatch(batch.source, batch.form);
        const rows = FR21_EFFORT_ROWS.filter((r) => {
          if (r.entries === "one") return batch.form === "one";
          if (r.entries === "several") return batch.form === "several";
          return true;
        });
        for (const row of rows) {
          const label = `${row.caseName}-${batch.form}-${batch.source}`;
          attempt(label, () => {
            const key = fr21Key(row, batch.form, batch.source);
            const found = findRows(doc, (r) => rowKey(r) === key && rowSuiteId(r) === batch.suite);
            expect(found.length, `EV-159 ${label}: exactly one row`).toBe(1);
            const foundRow = found[0];
            expect(foundRow.effort, `EV-159 ${label}: effort`).toBe(row.effort);
            expect(foundRow.counted, `EV-159 ${label}: counted`).toBe(row.counted);
            expect(rowReason(foundRow) || null, `EV-159 ${label}: reason`).toBe(row.reason);
            expect(foundRow.n, `EV-159 ${label}: n`).toBe(row.n);
            expect(foundRow.worst ?? null, `EV-159 ${label}: worst`).toBe(row.worst);
            expect(foundRow.median ?? null, `EV-159 ${label}: median`).toBe(row.median);
            expect(((foundRow.runs as Json[]) ?? []).map((r) => r.state), `EV-159 ${label}: run states`).toEqual(row.states);
          });
        }
      }
      if (failures.length > 0) throw new Error(`EV-159 FR-21 effort table failures (${failures.length}): ${failures.join(" | ")}`);
    });
  });

  // EV-160 falsified by: a counted row with null aggregates after the merge (F9 guard case).
  it("EV-160 both totals arrays [null] give counted false with missing score through the aggregate guard", async () => {
    await check("EV-160 aggregate guard missing score", () => {
      const tracksDoc = readJson(join(FIX, "tracks-two-arms.json"));
      for (const model of tracksDoc.tracks.tests.models as Json[]) model.repeats.totals = [null];
      const scratch = makeScratch({ overrides: { "docs/assets/data/tracks.json": tracksDoc } });
      const doc = runFr13(scratch, [], "evidence-fr20-160.json").doc;
      const row = oneRow(doc, (r) => rowKey(r) === "kimi-fr17" && rowSuiteId(r) === "tests", "EV-160");
      expect(row.counted, "EV-160 a counted row with null aggregates must be set false by the guard").toBe(false);
      expect(rowReason(row), "EV-160 guard reason is missing score").toBe("missing score");
      expect(row.worst ?? null, "EV-160 worst is null").toBeNull();
      expect(row.median ?? null, "EV-160 median is null").toBeNull();
      expect(row.n, "EV-160 n counts both live runs").toBe(2);
    });
  });

  // EV-161 falsified by: a named absent path that publishes as no input (C-F11 changed cells).
  it("EV-161 a named absent path for each changed source exits 2 and keeps the sentinel bytes", async () => {
    await check("EV-161 named absent paths", () => {
      const scratch = makeScratch();
      expect(goodRun(scratch).doc.revision, "EV-161 RN-1 control must publish").toBe(1);
      const failures: string[] = [];
      const hostile = (label: string, args: string[], envExtra: Record<string, string>, token: RegExp): void => {
        try {
          const outName = `evidence-fr20-161-${label}.json`;
          writeText(join(scratch.outDir, outName), "sentinel-bytes\n");
          const result = runExporter(scratch, args, envExtra, outName);
          expect(result.status, `EV-161 ${label}: a named absent path must exit 2, nothing published`).toBe(2);
          expect(readFileSync(result.out, "utf8"), `EV-161 ${label}: sentinel bytes must stay unchanged`).toBe("sentinel-bytes\n");
          expect(`${result.stdout}${result.stderr}`, `EV-161 ${label}: the failure must name the source`).toMatch(token);
          expect(`${result.stdout}${result.stderr}`).not.toContain("export-evidence.py");
        } catch (error) {
          failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
        }
      };
      const base = ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()];
      const noCatalogBase = ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head];
      const prevPath = join(scratch.inputs, "prev-fr20-outcomes.json");
      writeJson(prevPath, fr20OutcomePrevDoc());
      const missingDb = join(scratch.inputs, "no-outcomes.sqlite");
      const missingCatalog = join(scratch.inputs, "no-catalog.json");
      const missingRunCheck = join(scratch.inputs, "no-run-check.sqlite");
      const missingRuns = join(scratch.inputs, "no-runs-dir");
      const runsFile = join(scratch.inputs, "runs-regular-file.txt");
      writeText(runsFile, "not a directory\n");

      hostile("outcomes-flag", [...base, "--outcomes-db", missingDb, "--previous", prevPath], {}, /outcomes/i);
      hostile("outcomes-env", [...base, "--previous", prevPath], { BENCH_EVIDENCE_OUTCOMES_DB: missingDb }, /outcomes/i);
      hostile("catalog-flag", [...noCatalogBase, "--catalog", missingCatalog], {}, /catalog/i);
      hostile("catalog-env", noCatalogBase, { BENCH_EVIDENCE_CATALOG: missingCatalog }, /catalog/i);
      hostile("runcheck-flag", [...base, "--run-check", missingRunCheck], {}, /run[_-]check/i);
      hostile("runcheck-env", base, { BENCH_EVIDENCE_RUN_CHECK: missingRunCheck }, /run[_-]check/i);
      hostile("runs-flag", [...base, "--runs-dir", missingRuns], {}, /runs/i);
      hostile("runs-env", base, { BENCH_EVIDENCE_RUNS: missingRuns }, /runs/i);
      hostile("runs-regular-file", [...base, "--runs-dir", runsFile], {}, /runs/i);
      hostile("requests-flag", [...base, "--requests", join(scratch.inputs, "no-requests.json")], {}, /requests/i);

      if (failures.length > 0) throw new Error(`EV-161 named-absent failures (${failures.length}): ${failures.join(" | ")}`);
    });
  });

  // EV-162 falsified by: a directory, empty, invalid, wrong-top-level or null-nested source that publishes.
  it("EV-162 the FR-20 spot cells (directory, empty, invalid, wrong top level, null nested) exit 2", async () => {
    await check("EV-162 FR-20 spot table", () => {
      const scratch = makeScratch();
      expect(goodRun(scratch).doc.revision, "EV-162 RN-1 control must publish").toBe(1);
      const failures: string[] = [];
      const hostile = (label: string, args: string[], token: RegExp): void => {
        try {
          const outName = `evidence-fr20-162-${label}.json`;
          writeText(join(scratch.outDir, outName), "sentinel-bytes\n");
          const result = runExporter(scratch, args, {}, outName);
          expect(result.status, `EV-162 ${label}: must exit 2, nothing published`).toBe(2);
          expect(readFileSync(result.out, "utf8"), `EV-162 ${label}: sentinel bytes must stay unchanged`).toBe("sentinel-bytes\n");
          expect(`${result.stdout}${result.stderr}`, `EV-162 ${label}: the failure must name the source`).toMatch(token);
          expect(`${result.stdout}${result.stderr}`).not.toContain("export-evidence.py");
        } catch (error) {
          failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
        }
      };
      const base = ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()];
      const dirPath = join(scratch.inputs, "spot-dir");
      mkdirSync(dirPath, { recursive: true });
      const emptyPath = join(scratch.inputs, "spot-empty");
      writeText(emptyPath, "");
      const invalidPath = join(scratch.inputs, "spot-invalid.json");
      writeText(invalidPath, "not json {\n");
      const wrongTopPath = join(scratch.inputs, "spot-wrong-top.json");
      writeText(wrongTopPath, "[]\n");
      const wrongTopNumPath = join(scratch.inputs, "spot-wrong-top-num.json");
      writeText(wrongTopNumPath, "42\n");
      const nullNested = (name: string, value: unknown): string => {
        const path = join(scratch.inputs, name);
        writeJson(path, value);
        return path;
      };
      const cells: Array<[string, string, string, RegExp]> = [
        ["benchmark-dir", "--benchmark", dirPath, /benchmark/i],
        ["benchmark-empty", "--benchmark", emptyPath, /benchmark/i],
        ["benchmark-invalid", "--benchmark", invalidPath, /benchmark/i],
        ["benchmark-wrong-top", "--benchmark", wrongTopPath, /benchmark/i],
        ["tracks-dir", "--tracks", dirPath, /tracks/i],
        ["tracks-empty", "--tracks", emptyPath, /tracks/i],
        ["tracks-invalid", "--tracks", invalidPath, /tracks/i],
        ["tracks-wrong-top", "--tracks", wrongTopPath, /tracks/i],
        ["review-dir", "--review", dirPath, /review/i],
        ["review-empty", "--review", emptyPath, /review/i],
        ["review-invalid", "--review", invalidPath, /review/i],
        ["review-wrong-top", "--review", wrongTopPath, /review/i],
        ["realwork-dir", "--real-work", dirPath, /real-work/i],
        ["realwork-empty", "--real-work", emptyPath, /real-work/i],
        ["realwork-invalid", "--real-work", invalidPath, /real-work/i],
        ["realwork-wrong-top", "--real-work", wrongTopPath, /real-work/i],
        ["routes-dir", "--routes", dirPath, /routes/i],
        ["routes-empty", "--routes", emptyPath, /routes/i],
        ["routes-invalid", "--routes", invalidPath, /routes/i],
        ["routes-wrong-top", "--routes", wrongTopPath, /routes/i],
        ["outcomesdb-dir", "--outcomes-db", dirPath, /outcomes/i],
        ["outcomesdb-empty", "--outcomes-db", emptyPath, /outcomes/i],
        ["outcomesdb-invalid", "--outcomes-db", invalidPath, /outcomes/i],
        ["runcheck-dir", "--run-check", dirPath, /run[_-]check/i],
        ["runcheck-empty", "--run-check", emptyPath, /run[_-]check/i],
        ["runcheck-invalid", "--run-check", invalidPath, /run[_-]check/i],
        ["requests-dir", "--requests", dirPath, /requests/i],
        ["requests-empty", "--requests", emptyPath, /requests/i],
        ["requests-invalid", "--requests", invalidPath, /requests/i],
        ["requests-wrong-top", "--requests", wrongTopNumPath, /requests/i],
      ];
      for (const [label, flag, path, token] of cells) hostile(label, [...base, flag, path], token);
      hostile("benchmark-null-nested", [...base, "--benchmark", nullNested("null-benchmark.json", { models: null })], /benchmark/i);
      hostile("tracks-null-nested", [...base, "--tracks", nullNested("null-tracks.json", { tracks: { bugfix: { models: null } } })], /tracks/i);
      hostile("review-null-nested", [...base, "--review", nullNested("null-review.json", { routes: null })], /review/i);
      hostile("realwork-null-nested", [...base, "--real-work", nullNested("null-realwork.json", { producer: null, checker: [] })], /real-work/i);
      hostile("routes-null-nested", [...base, "--routes", nullNested("null-routes.json", { allowedRoutes: null })], /routes/i);
      hostile("requests-null-nested", [...base, "--requests", nullNested("null-requests.json", { generated_at: null, requests: [] })], /requests/i);
      hostile("catalog-dir", ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", dirPath], /catalog/i);
      hostile("catalog-empty", ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", emptyPath], /catalog/i);
      hostile("catalog-invalid", ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", invalidPath], /catalog/i);
      hostile("catalog-wrong-top", ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", wrongTopPath], /catalog/i);
      hostile("catalog-null-nested", ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", nullNested("null-catalog.json", { data: null })], /catalog/i);

      const emptyRuns = join(scratch.inputs, "empty-runs-dir");
      mkdirSync(emptyRuns, { recursive: true });
      const emptyRunsResult = runExporter(scratch, [...base, "--runs-dir", emptyRuns], {}, "evidence-fr20-162-empty-runs.json");
      expect(emptyRunsResult.status, "EV-162 an empty named runs directory still publishes").toBe(0);
      expect(existsSync(emptyRunsResult.out), "EV-162 empty runs directory output must exist").toBe(true);

      if (failures.length > 0) throw new Error(`EV-162 spot-cell failures (${failures.length}): ${failures.join(" | ")}`);
    });
  });

  // EV-163 falsified by: an unnamed default absent path treated as a failed read.
  it("EV-163 unnamed default absent paths keep their no-input results", async () => {
    await check("EV-163 default absent paths", () => {
      const scratch = makeScratch();
      const base = ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()];
      const doc = expectGood(runExporter(scratch, base, {}, "evidence-fr20-163-defaults.json"), "EV-163 defaults run");
      expect(doc.requests, "EV-163 an absent default request file gives requests []").toEqual([]);
      expect("real_work_filter" in doc, "EV-163 an absent default run_check database gives no filter key").toBe(false);
      expect(findRows(doc, (r) => "decided" in r).length, "EV-163 an absent default outcomes database gives no new rows").toBe(0);

      rmSync(join(scratch.repo, "runs"), { recursive: true, force: true });
      git(scratch.repo, ["add", "-A"]);
      git(scratch.repo, ["commit", "-qm", "remove runs folder"]);
      const noRunsDoc = expectGood(
        runExporter(scratch, base, {}, "evidence-fr20-163-noruns.json"),
        "EV-163 absent default runs folder run",
      );
      const alpha = findRows(noRunsDoc, (r) => ((r.runs as Json[]) ?? []).some((run) => run.run_id === "a-alpha1-r1"))[0];
      expect(alpha, "EV-163 the alpha row stays with no run records").toBeDefined();
      const run = ((alpha?.runs as Json[]) ?? []).find((r) => r.run_id === "a-alpha1-r1");
      expect(run?.date ?? null, "EV-163 a run with no record gets date null").toBeNull();
    });
  });

  // EV-164 falsified by: a non-finite review pass score counted and serialized as invalid JSON (C-F12).
  it("EV-164 a review pass score NaN and 1e309 give counted false with the non-finite reason and strict JSON", async () => {
    await check("EV-164 review non-finite scores", () => {
      expect(goodRun(makeScratch()).doc.revision, "EV-164 RN-1 control must publish").toBe(1);
      const routeNan = "prov/fr20-nan#high";
      const passNan = fr17Pass(routeNan, 2, "provisional", "2026-12-02", 80);
      passNan.score = FR20_NAN;
      const routeInf = "prov/fr20-inf#high";
      const passInf = fr17Pass(routeInf, 3, "provisional", "2026-12-03", 90);
      passInf.score = FR20_INF;
      const routes = [
        fr17Route(routeNan, "complete", [
          fr17Pass(routeNan, 1, "complete", "2026-12-01", 70),
          passNan,
          fr17Pass(routeNan, 3, "provisional", "2026-12-03", 90),
        ]),
        fr17Route(routeInf, "complete", [
          fr17Pass(routeInf, 1, "complete", "2026-12-01", 70),
          fr17Pass(routeInf, 2, "provisional", "2026-12-02", 80),
          passInf,
        ]),
      ];
      const reviewDoc = { set_id: "fixture-fr20", passes: routes.flatMap((r) => r.passes as Json[]), routes };
      const scratch = makeScratch({ overrideText: { "docs/assets/data/review.json": fr20Text(reviewDoc) } });
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
      ], {}, "evidence-fr20-164.json");
      expect(result.status, "EV-164 the exporter must exit 0 and publish a counted-false row").toBe(0);
      const doc = fr20LooseParse(readFileSync(result.out, "utf8"));

      const nanRow = fr17ReviewRow(doc, "fr20-nan");
      expect(nanRow.counted, "EV-164 a NaN pass score must not count").toBe(false);
      expect(rowReason(nanRow), "EV-164 NaN reason names the pass and field").toBe("pass 2 non-finite score");
      const nanRun = ((nanRow.runs as Json[]) ?? []).find((r) => String(r.run_id).endsWith("#pass2"));
      expect(nanRun?.score ?? null, "EV-164 the NaN run score publishes as null").toBeNull();

      const infRow = fr17ReviewRow(doc, "fr20-inf");
      expect(infRow.counted, "EV-164 a 1e309 pass score must not count").toBe(false);
      expect(rowReason(infRow), "EV-164 1e309 reason names the pass and field").toBe("pass 3 non-finite score");
      const infRun = ((infRow.runs as Json[]) ?? []).find((r) => String(r.run_id).endsWith("#pass3"));
      expect(infRun?.score ?? null, "EV-164 the 1e309 run score publishes as null").toBeNull();

      fr20AssertStrictJson(result.out, "EV-164");
    });
  });

  // EV-165 falsified by: a non-finite numeric field counted, or published as NaN or Infinity (FR-20 table).
  it("EV-165 each FR-20 numeric field row gives counted false with the non-finite reason and a null value", async () => {
    await check("EV-165 non-finite numeric fields", () => {
      const failures: string[] = [];
      const attempt = (label: string, fn: () => void): void => {
        try {
          fn();
        } catch (error) {
          failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
        }
      };
      const baseArgs = (scratch: Scratch): string[] => [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
      ];
      const expectRow = (doc: Json, key: string, suite: string, reason: string, label: string): Row => {
        const row = findRows(doc, (r) => rowKey(r) === key && rowSuiteId(r) === suite)[0];
        expect(row, `EV-165 ${label}: row ${key} must exist`).toBeDefined();
        expect(row!.counted, `EV-165 ${label}: a non-finite field must not count`).toBe(false);
        expect(rowReason(row!), `EV-165 ${label}: reason`).toBe(reason);
        return row!;
      };

      attempt("benchmark fields", () => {
        const fixture = readJson(join(FIX, "benchmark.json"));
        const template = JSON.parse(JSON.stringify(fixture.models[0])) as Json;
        const mk = (key: string, mutate: (m: Json) => void): Json => {
          const m = JSON.parse(JSON.stringify(template)) as Json;
          m.id = key;
          m.name = key;
          m.provider_model = `opencode-go/${key}#high`;
          mutate(m);
          return m;
        };
        fixture.models = [
          ...fixture.models,
          mk("fr20-bt-total", (m) => { m.score.total = FR20_NAN; }),
          mk("fr20-bt-usage", (m) => { m.usage.input = FR20_INF; }),
          mk("fr20-bt-runscore", (m) => { m.repeats.runs = ["a-alpha1-r1"]; m.repeats.n = 1; m.repeats.totals = [FR20_NAN]; }),
          mk("fr20-bt-n", (m) => { m.repeats.n = FR20_NAN; }),
          mk("fr20-bt-median", (m) => { m.repeats.median = FR20_INF; }),
          mk("fr20-bt-worst", (m) => { m.repeats.worst = FR20_NAN; }),
        ];
        const scratch = makeScratch({ overrideText: { "docs/assets/data/benchmark.json": fr20Text(fixture) } });
        const result = runExporter(scratch, baseArgs(scratch), {}, "evidence-fr20-165-benchmark.json");
        const doc = fr20LooseDoc(result);
        expectRow(doc, "fr20-bt-total", "build", "non-finite score.total", "benchmark score.total");
        const usageRow = expectRow(doc, "fr20-bt-usage", "build", "non-finite usage.input", "benchmark usage.input");
        const usageRun = ((usageRow.runs as Json[]) ?? [])[0];
        const usageTokens = tokensMap(usageRun?.tokens) ?? tokensMap(usageRow.tokens);
        expect(usageTokens?.input ?? null, "EV-165 non-finite usage.input token publishes as null").toBeNull();
        const runRow = expectRow(doc, "fr20-bt-runscore", "build", "non-finite score", "benchmark repeats.totals");
        expect(((runRow.runs as Json[]) ?? [])[0]?.score ?? null, "EV-165 non-finite run score publishes as null").toBeNull();
        expect(runRow.n, "EV-165 benchmark non-finite run score: n counts finite live scores only").toBe(0);
        expect(runRow.worst ?? null, "EV-165 benchmark non-finite run score: worst is null with no finite live score").toBeNull();
        expect(runRow.median ?? null, "EV-165 benchmark non-finite run score: median is null with no finite live score").toBeNull();
        const btNRow = expectRow(doc, "fr20-bt-n", "build", "non-finite repeats.n", "benchmark repeats.n");
        expect(btNRow.n, "EV-165 benchmark repeats.n non-finite: published n comes from runs").toBe(2);
        expect(btNRow.worst, "EV-165 benchmark repeats.n non-finite: published worst comes from runs").toBe(88);
        expect(btNRow.median, "EV-165 benchmark repeats.n non-finite: published median comes from runs").toBe(89);
        const btMedianRow = expectRow(doc, "fr20-bt-median", "build", "non-finite repeats.median", "benchmark repeats.median");
        expect(btMedianRow.n, "EV-165 benchmark repeats.median non-finite: published n comes from runs").toBe(2);
        expect(btMedianRow.worst, "EV-165 benchmark repeats.median non-finite: published worst comes from runs").toBe(88);
        expect(btMedianRow.median, "EV-165 benchmark repeats.median non-finite: published median comes from runs").toBe(89);
        const btWorstRow = expectRow(doc, "fr20-bt-worst", "build", "non-finite repeats.worst", "benchmark repeats.worst");
        expect(btWorstRow.n, "EV-165 benchmark repeats.worst non-finite: published n comes from runs").toBe(2);
        expect(btWorstRow.worst, "EV-165 benchmark repeats.worst non-finite: published worst comes from runs").toBe(88);
        expect(btWorstRow.median, "EV-165 benchmark repeats.worst non-finite: published median comes from runs").toBe(89);
        fr20AssertStrictJson(result.out, "EV-165 benchmark");
      });

      attempt("tracks fields", () => {
        const fixture = readJson(join(FIX, "tracks.json"));
        const template = JSON.parse(JSON.stringify(fixture.tracks.bugfix.models[0])) as Json;
        const mk = (key: string, mutate: (m: Json) => void): Json => {
          const m = JSON.parse(JSON.stringify(template)) as Json;
          m.slug = key;
          m.model = `opencode-go/${key}#high`;
          mutate(m);
          return m;
        };
        fixture.tracks.bugfix.models = [
          ...fixture.tracks.bugfix.models,
          mk("fr20-tt-total", (m) => { m.total = FR20_NAN; }),
          mk("fr20-tt-runscore", (m) => { m.repeats.runs = ["bf-1"]; m.repeats.n = 1; m.repeats.totals = [FR20_INF]; }),
          mk("fr20-tt-n", (m) => { m.repeats.n = FR20_INF; }),
          mk("fr20-tt-median", (m) => { m.repeats.median = FR20_NAN; }),
          mk("fr20-tt-worst", (m) => { m.repeats.worst = FR20_INF; }),
        ];
        const scratch = makeScratch({ overrideText: { "docs/assets/data/tracks.json": fr20Text(fixture) } });
        const result = runExporter(scratch, baseArgs(scratch), {}, "evidence-fr20-165-tracks.json");
        const doc = fr20LooseDoc(result);
        expectRow(doc, "fr20-tt-total", "bugfix", "non-finite total", "tracks total");
        const runRow = expectRow(doc, "fr20-tt-runscore", "bugfix", "non-finite score", "tracks repeats.totals");
        expect(((runRow.runs as Json[]) ?? [])[0]?.score ?? null, "EV-165 tracks non-finite run score publishes as null").toBeNull();
        expect(runRow.n, "EV-165 tracks non-finite run score: n counts finite live scores only").toBe(0);
        expect(runRow.worst ?? null, "EV-165 tracks non-finite run score: worst is null with no finite live score").toBeNull();
        expect(runRow.median ?? null, "EV-165 tracks non-finite run score: median is null with no finite live score").toBeNull();
        const ttNRow = expectRow(doc, "fr20-tt-n", "bugfix", "non-finite repeats.n", "tracks repeats.n");
        expect(ttNRow.n, "EV-165 tracks repeats.n non-finite: published n comes from runs").toBe(2);
        expect(ttNRow.worst, "EV-165 tracks repeats.n non-finite: published worst comes from runs").toBe(80);
        expect(ttNRow.median, "EV-165 tracks repeats.n non-finite: published median comes from runs").toBe(84);
        const ttMedianRow = expectRow(doc, "fr20-tt-median", "bugfix", "non-finite repeats.median", "tracks repeats.median");
        expect(ttMedianRow.n, "EV-165 tracks repeats.median non-finite: published n comes from runs").toBe(2);
        expect(ttMedianRow.worst, "EV-165 tracks repeats.median non-finite: published worst comes from runs").toBe(80);
        expect(ttMedianRow.median, "EV-165 tracks repeats.median non-finite: published median comes from runs").toBe(84);
        const ttWorstRow = expectRow(doc, "fr20-tt-worst", "bugfix", "non-finite repeats.worst", "tracks repeats.worst");
        expect(ttWorstRow.n, "EV-165 tracks repeats.worst non-finite: published n comes from runs").toBe(2);
        expect(ttWorstRow.worst, "EV-165 tracks repeats.worst non-finite: published worst comes from runs").toBe(80);
        expect(ttWorstRow.median, "EV-165 tracks repeats.worst non-finite: published median comes from runs").toBe(84);
        fr20AssertStrictJson(result.out, "EV-165 tracks");
      });

      attempt("review blocker_recall and false_claims", () => {
        const routeRec = "prov/fr20-rec#high";
        const recPass = fr17Pass(routeRec, 2, "provisional", "2026-12-02", 80);
        recPass.blocker_recall = FR20_NAN;
        const routeFc = "prov/fr20-fc#high";
        const fcPass = fr17Pass(routeFc, 3, "provisional", "2026-12-03", 90);
        fcPass.false_claims = FR20_INF;
        const routes = [
          fr17Route(routeRec, "complete", [
            fr17Pass(routeRec, 1, "complete", "2026-12-01", 70),
            recPass,
            fr17Pass(routeRec, 3, "provisional", "2026-12-03", 90),
          ]),
          fr17Route(routeFc, "complete", [
            fr17Pass(routeFc, 1, "complete", "2026-12-01", 70),
            fr17Pass(routeFc, 2, "provisional", "2026-12-02", 80),
            fcPass,
          ]),
        ];
        const reviewDoc = { set_id: "fixture-fr20", passes: routes.flatMap((r) => r.passes as Json[]), routes };
        const scratch = makeScratch({ overrideText: { "docs/assets/data/review.json": fr20Text(reviewDoc) } });
        const result = runExporter(scratch, baseArgs(scratch), {}, "evidence-fr20-165-review.json");
        const doc = fr20LooseDoc(result);
        const recRow = expectRow(doc, "fr20-rec", "review", "pass 2 non-finite blocker_recall", "review blocker_recall");
        const recRun = ((recRow.runs as Json[]) ?? []).find((r) => String(r.run_id).endsWith("#pass2"));
        expect(recRun?.blocker_recall ?? null, "EV-165 non-finite blocker_recall publishes as null").toBeNull();
        const fcRow = expectRow(doc, "fr20-fc", "review", "pass 3 non-finite false_claims", "review false_claims");
        const fcRun = ((fcRow.runs as Json[]) ?? []).find((r) => String(r.run_id).endsWith("#pass3"));
        expect(fcRun?.false_claims ?? null, "EV-165 non-finite false_claims publishes as null").toBeNull();
        fr20AssertStrictJson(result.out, "EV-165 review");
      });

      attempt("real-work producer and checker fields", () => {
        const producer = (key: string, mutate: (e: Json) => void): Json => {
          const e = fr17Producer(`opencode-go/${key}#high`, [`opencode-go/${key}#high`], 6);
          mutate(e);
          return e;
        };
        const checker = (key: string, mutate: (e: Json) => void): Json => {
          const e = fr17Checker(`opencode-go/${key}#high`, [`opencode-go/${key}#high`]);
          mutate(e);
          return e;
        };
        const realDoc = {
          schema: "model-guide-real-work/2",
          source: { read_date: "2026-12-01", export_date: "2026-12-05" },
          producer: [
            producer("fr20-rw-tasks", (e) => { e.tasks = FR20_NAN; }),
            producer("fr20-rw-accepted", (e) => { e.accepted = FR20_INF; }),
            producer("fr20-rw-pass", (e) => { e.pass = FR20_NAN; }),
            producer("fr20-rw-fail", (e) => { e.fail = FR20_INF; }),
            producer("fr20-rw-error", (e) => { e.error = FR20_NAN; }),
            producer("fr20-rw-escapes", (e) => { e.escapes = FR20_INF; }),
            producer("fr20-rw-runs", (e) => { e.runs = FR20_NAN; }),
            producer("fr20-rw-first", (e) => { e.first_round.value = FR20_INF; }),
            producer("fr20-rw-rework", (e) => { e.mean_rework = FR20_NAN; }),
          ],
          checker: [
            checker("fr20-rw-ckruns", (e) => { e.runs = FR20_NAN; }),
            checker("fr20-rw-ckrate", (e) => { e.pass_rate.value = FR20_INF; }),
          ],
        };
        const scratch = makeScratch({ overrideText: { "docs/assets/data/real-work.json": fr20Text(realDoc) } });
        const result = runExporter(scratch, baseArgs(scratch), {}, "evidence-fr20-165-realwork.json");
        const doc = fr20LooseDoc(result);
        const rwRow = (key: string, role: string): Row => {
          const row = findRows(doc, (r) => r.area === "real_work" && r.role_type === role && rowKey(r) === key)[0];
          expect(row, `EV-165 real-work row ${key} must exist`).toBeDefined();
          return row!;
        };
        const tasksRow = rwRow("fr20-rw-tasks", "build");
        expect(tasksRow.counted, "EV-165 non-finite tasks must not count").toBe(false);
        expect(rowReason(tasksRow), "EV-165 non-finite tasks reason").toBe("non-finite tasks");
        expect(tasksRow.tasks ?? null, "EV-165 non-finite tasks publishes as null").toBeNull();
        const acceptedRow = rwRow("fr20-rw-accepted", "build");
        expect(acceptedRow.counted, "EV-165 non-finite accepted must not count").toBe(false);
        expect(rowReason(acceptedRow), "EV-165 non-finite accepted reason").toBe("non-finite accepted");
        expect(acceptedRow.accepted ?? null, "EV-165 non-finite accepted publishes as null").toBeNull();
        const passRow = rwRow("fr20-rw-pass", "build");
        expect(passRow.counted, "EV-165 non-finite pass must not count").toBe(false);
        expect(rowReason(passRow), "EV-165 non-finite pass reason").toBe("non-finite pass");
        const failRow = rwRow("fr20-rw-fail", "build");
        expect(failRow.counted, "EV-165 non-finite fail must not count").toBe(false);
        expect(rowReason(failRow), "EV-165 non-finite fail reason").toBe("non-finite fail");
        const errorRow = rwRow("fr20-rw-error", "build");
        expect(errorRow.counted, "EV-165 non-finite error must not count").toBe(false);
        expect(rowReason(errorRow), "EV-165 non-finite error reason").toBe("non-finite error");
        expect(errorRow.provider_errors ?? null, "EV-165 non-finite error publishes provider_errors as null").toBeNull();
        const escapesRow = rwRow("fr20-rw-escapes", "build");
        expect(escapesRow.counted, "EV-165 non-finite escapes must not count").toBe(false);
        expect(rowReason(escapesRow), "EV-165 non-finite escapes reason").toBe("non-finite escapes");
        expect(escapesRow.escapes ?? null, "EV-165 non-finite escapes publishes as null").toBeNull();
        const runsRow = rwRow("fr20-rw-runs", "build");
        expect(runsRow.counted, "EV-165 non-finite runs must not count").toBe(false);
        expect(rowReason(runsRow), "EV-165 non-finite runs reason").toBe("non-finite runs");
        expect(runsRow.gate_runs ?? null, "EV-165 non-finite runs publishes gate_runs as null").toBeNull();
        const firstRow = rwRow("fr20-rw-first", "build");
        expect(firstRow.counted, "EV-165 non-finite first_round.value must not count").toBe(false);
        expect(rowReason(firstRow), "EV-165 non-finite first_round.value reason").toBe("non-finite first_round.value");
        expect(firstRow.first_round_accepted ?? null, "EV-165 non-finite first_round.value publishes the derived value as null").toBeNull();
        const reworkRow = rwRow("fr20-rw-rework", "build");
        expect(reworkRow.counted, "EV-165 non-finite mean_rework must not count").toBe(false);
        expect(rowReason(reworkRow), "EV-165 non-finite mean_rework reason").toBe("non-finite mean_rework");
        expect(reworkRow.rework_rounds ?? null, "EV-165 non-finite mean_rework publishes the derived value as null").toBeNull();
        const ckRunsRow = rwRow("fr20-rw-ckruns", "acceptance");
        expect(ckRunsRow.counted, "EV-165 checker non-finite runs must not count").toBe(false);
        expect(rowReason(ckRunsRow), "EV-165 checker non-finite runs reason").toBe("non-finite runs");
        expect(ckRunsRow.gate_runs ?? null, "EV-165 checker non-finite runs publishes gate_runs as null").toBeNull();
        const ckRateRow = rwRow("fr20-rw-ckrate", "acceptance");
        expect(ckRateRow.counted, "EV-165 checker non-finite pass_rate.value must not count").toBe(false);
        expect(rowReason(ckRateRow), "EV-165 checker non-finite pass_rate.value reason").toBe("non-finite pass_rate.value");
        fr20AssertStrictJson(result.out, "EV-165 real-work");
      });

      const rowAttempt = (label: string, fn: () => void): void => {
        try {
          fn();
        } catch (error) {
          failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
        }
      };

      attempt("FR-21 benchmark combination rows N-B1 to N-B9", () => {
        const fixture = readJson(join(FIX, "benchmark.json"));
        const template = JSON.parse(JSON.stringify(fixture.models[0])) as Json;
        const mk = (key: string, mutate: (m: Json) => void): Json => {
          const m = JSON.parse(JSON.stringify(template)) as Json;
          m.id = key;
          m.name = key;
          m.provider_model = `opencode-go/${key}#high`;
          mutate(m);
          return m;
        };
        fixture.models = [
          mk("fr21-nb1", (m) => { m.repeats.totals = [FR20_NAN, FR20_NAN]; }),
          mk("fr21-nb2", (m) => { m.repeats.totals = [FR20_NAN, 90]; }),
          mk("fr21-nb3", (m) => { m.repeats.totals = [FR21_INF, 90]; }),
          mk("fr21-nb4", (m) => { delete m.id; m.score.total = FR20_NAN; m.repeats.totals = [80, 90]; m.repeats.median = 85; m.repeats.worst = 80; }),
          mk("fr21-nb5", (m) => { delete m.score.total; m.repeats.n = FR21_INF; m.repeats.totals = [80, 90]; m.repeats.median = 85; m.repeats.worst = 80; }),
          mk("fr21-nb6", (m) => { m.score.total = FR20_NAN; m.repeats.n = FR21_INF; m.repeats.totals = [80, 90]; m.repeats.median = 85; m.repeats.worst = 80; }),
          mk("fr21-nb7", (m) => { m.repeats.median = FR21_INF; m.repeats.totals = [80, 90]; m.repeats.worst = 80; }),
          mk("fr21-nb8", (m) => { m.repeats.median = FR21_INF; m.repeats.worst = FR21_INF; m.repeats.totals = [80, 90]; }),
          mk("fr21-nb9", (m) => { m.usage.output = FR21_INF; m.repeats.totals = [80, 90]; m.repeats.median = 85; m.repeats.worst = 80; }),
        ];
        const scratch = makeScratch({ overrideText: { "docs/assets/data/benchmark.json": fr21Text(fixture) } });
        const result = runExporter(scratch, baseArgs(scratch), {}, "evidence-fr21-165-benchmark.json");
        const doc = fr20LooseDoc(result);
        const runScores = (row: Row): Array<number | null> => ((row.runs as Json[]) ?? []).map((r) => (r.score ?? null) as number | null);
        const checkB = (label: string, key: string, reason: string, scores: Array<number | null>, n: number, worst: number | null, median: number | null): void => {
          rowAttempt(label, () => {
            const row = expectRow(doc, key, "build", reason, label);
            expect(runScores(row), `EV-165 ${label}: run scores`).toEqual(scores);
            expect(row.n, `EV-165 ${label}: n`).toBe(n);
            expect(row.worst ?? null, `EV-165 ${label}: worst`).toBe(worst);
            expect(row.median ?? null, `EV-165 ${label}: median`).toBe(median);
          });
        };
        checkB("N-B1", "fr21-nb1", "non-finite score", [null, null], 0, null, null);
        checkB("N-B2", "fr21-nb2", "non-finite score", [null, 90], 1, 90, 90);
        checkB("N-B3", "fr21-nb3", "non-finite score", [null, 90], 1, 90, 90);
        checkB("N-B4", "fr21-nb4", "missing id", [80, 90], 2, 80, 85);
        checkB("N-B5", "fr21-nb5", "missing score.total", [80, 90], 2, 80, 85);
        checkB("N-B6", "fr21-nb6", "non-finite score.total", [80, 90], 2, 80, 85);
        checkB("N-B7", "fr21-nb7", "non-finite repeats.median", [80, 90], 2, 80, 85);
        checkB("N-B8", "fr21-nb8", "non-finite repeats.median", [80, 90], 2, 80, 85);
        rowAttempt("N-B9", () => {
          const row = expectRow(doc, "fr21-nb9", "build", "non-finite usage.output", "N-B9");
          expect(runScores(row), "EV-165 N-B9: run scores").toEqual([80, 90]);
          expect(row.n, "EV-165 N-B9: n").toBe(2);
          expect(row.worst, "EV-165 N-B9: worst").toBe(80);
          expect(row.median, "EV-165 N-B9: median").toBe(85);
          const tokens = tokensMap(row.tokens) ?? tokensMap(((row.runs as Json[]) ?? [])[0]?.tokens);
          expect(tokens?.output ?? null, "EV-165 N-B9: output token publishes as null").toBeNull();
          expect(tokens?.input ?? null, "EV-165 N-B9: input token keeps its finite value").toBe(1000);
          expect(tokens?.cache_read ?? null, "EV-165 N-B9: cache_read token keeps its finite value").toBe(3000);
          expect(tokens?.cache_write ?? null, "EV-165 N-B9: cache_write token keeps its finite value").toBe(400);
        });
        fr20AssertStrictJson(result.out, "EV-165 FR-21 benchmark");
      });

      attempt("FR-21 tracks combination rows N-T1 and N-T2", () => {
        const doc = readJson(join(FIX, "tracks-two-arms.json"));
        const entry = (key: string, runIds: string[], totals: unknown[], median: unknown, worst: unknown, total: number): Json => ({
          slug: key,
          model: `opencode-go/${key}#high`,
          total,
          fixture_revision: 2,
          run_id: runIds[0],
          repeats: { n: runIds.length, runs: [...runIds], totals: [...totals], median, worst },
          evidence_date: "2026-12-02",
        });
        doc.tracks.tests.models = [
          entry("fr21-nt1", ["fr21-t1-r1"], [FR21_INF], 92, 92, 92),
          entry("fr21-nt2", ["fr21-t2-r1", "fr21-t2-r2"], [FR20_NAN, 90], 85, 80, 85),
        ];
        const scratch = makeScratch({ overrideText: { "docs/assets/data/tracks.json": fr21Text(doc) } });
        const result = runExporter(scratch, baseArgs(scratch), {}, "evidence-fr21-165-tracks.json");
        const parsed = fr20LooseDoc(result);
        rowAttempt("N-T1", () => {
          const row = expectRow(parsed, "fr21-nt1", "tests", "non-finite score", "N-T1");
          expect(((row.runs as Json[]) ?? []).map((r) => r.score ?? null), "EV-165 N-T1: run scores").toEqual([null]);
          expect(row.n, "EV-165 N-T1: n").toBe(0);
          expect(row.worst ?? null, "EV-165 N-T1: worst").toBeNull();
          expect(row.median ?? null, "EV-165 N-T1: median").toBeNull();
        });
        rowAttempt("N-T2", () => {
          const row = expectRow(parsed, "fr21-nt2", "tests", "non-finite score", "N-T2");
          expect(((row.runs as Json[]) ?? []).map((r) => r.score ?? null), "EV-165 N-T2: run scores").toEqual([null, 90]);
          expect(row.n, "EV-165 N-T2: n").toBe(1);
          expect(row.worst, "EV-165 N-T2: worst").toBe(90);
          expect(row.median, "EV-165 N-T2: median").toBe(90);
        });
        fr20AssertStrictJson(result.out, "EV-165 FR-21 tracks");
      });

      attempt("FR-21 review combination rows N-R1 to N-R3", () => {
        const p1Missing = fr17Pass("prov/fr21-nr1#high", 1, "complete", "2026-12-01", 0);
        delete p1Missing.blocker_recall;
        p1Missing.score = FR20_NAN;
        const nanPass = (route: string, pass: number, date: string): Json => {
          const p = fr17Pass(route, pass, "provisional", date, 80);
          p.score = FR20_NAN;
          return p;
        };
        const infPass = (route: string, pass: number, date: string): Json => {
          const p = fr17Pass(route, pass, "provisional", date, 80);
          p.score = FR20_INF;
          return p;
        };
        const recPass = fr17Pass("prov/fr21-nr3#high", 1, "complete", "2026-12-01", 90);
        recPass.blocker_recall = FR20_NAN;
        const routes = [
          fr17Route("prov/fr21-nr1#high", "complete", [
            p1Missing,
            fr17Pass("prov/fr21-nr1#high", 2, "provisional", "2026-12-02", 90),
            fr17Pass("prov/fr21-nr1#high", 3, "provisional", "2026-12-03", 80),
          ]),
          fr17Route("prov/fr21-nr2n#high", "complete", [
            nanPass("prov/fr21-nr2n#high", 1, "2026-12-01"),
            nanPass("prov/fr21-nr2n#high", 2, "2026-12-02"),
            nanPass("prov/fr21-nr2n#high", 3, "2026-12-03"),
          ]),
          fr17Route("prov/fr21-nr2i#high", "complete", [
            infPass("prov/fr21-nr2i#high", 1, "2026-12-01"),
            infPass("prov/fr21-nr2i#high", 2, "2026-12-02"),
            infPass("prov/fr21-nr2i#high", 3, "2026-12-03"),
          ]),
          fr17Route("prov/fr21-nr3#high", "complete", [
            recPass,
            fr17Pass("prov/fr21-nr3#high", 2, "provisional", "2026-12-02", 80),
            fr17Pass("prov/fr21-nr3#high", 3, "provisional", "2026-12-03", 70),
          ]),
        ];
        const reviewDoc = { set_id: "fixture-fr21", passes: routes.flatMap((r) => r.passes as Json[]), routes };
        const scratch = makeScratch({ overrideText: { "docs/assets/data/review.json": fr21Text(reviewDoc) } });
        const result = runExporter(scratch, baseArgs(scratch), {}, "evidence-fr21-165-review.json");
        const doc = fr20LooseDoc(result);
        const passRun = (row: Row, suffix: string): Json => ((row.runs as Json[]) ?? []).find((r) => String(r.run_id).endsWith(suffix)) ?? {};
        rowAttempt("N-R1", () => {
          const row = expectRow(doc, "fr21-nr1", "review", "pass 1 missing blocker_recall", "N-R1");
          const p1 = passRun(row, "#pass1");
          expect(p1.blocker_recall ?? null, "EV-165 N-R1: pass 1 blocker_recall publishes as null").toBeNull();
          expect(p1.score ?? null, "EV-165 N-R1: pass 1 score publishes as null").toBeNull();
          expect(row.n, "EV-165 N-R1: n").toBe(2);
          expect(row.worst, "EV-165 N-R1: worst").toBe(80);
          expect(row.median, "EV-165 N-R1: median").toBe(85);
        });
        for (const [label, key] of [["N-R2-NaN", "fr21-nr2n"], ["N-R2-1e309", "fr21-nr2i"]] as Array<[string, string]>) {
          rowAttempt(label, () => {
            const row = expectRow(doc, key, "review", "pass 1 non-finite score", label);
            expect(((row.runs as Json[]) ?? []).map((r) => r.score ?? null), `EV-165 ${label}: run scores`).toEqual([null, null, null]);
            expect(row.n, `EV-165 ${label}: n`).toBe(0);
            expect(row.worst ?? null, `EV-165 ${label}: worst`).toBeNull();
            expect(row.median ?? null, `EV-165 ${label}: median`).toBeNull();
          });
        }
        rowAttempt("N-R3", () => {
          const row = expectRow(doc, "fr21-nr3", "review", "pass 1 non-finite blocker_recall", "N-R3");
          const p1 = passRun(row, "#pass1");
          expect(p1.blocker_recall ?? null, "EV-165 N-R3: pass 1 blocker_recall publishes as null").toBeNull();
          expect(p1.score ?? null, "EV-165 N-R3: pass 1 score keeps its finite value").toBe(90);
          expect(row.n, "EV-165 N-R3: n").toBe(3);
          expect(row.worst, "EV-165 N-R3: worst").toBe(70);
          expect(row.median, "EV-165 N-R3: median").toBe(80);
        });
        fr20AssertStrictJson(result.out, "EV-165 FR-21 review");
      });

      attempt("FR-21 real-work combination rows N-P1, N-P2 and N-C1", () => {
        const p1 = fr17Producer("opencode-go/fr21-np1#high", ["opencode-go/fr21-np1#high"], 6);
        p1.tasks = FR20_NAN;
        p1.accepted = FR21_INF;
        const p2 = fr17Producer("opencode-go/fr21-np2#high", ["opencode-go/fr21-np2#high"], 20);
        p2.accepted = FR20_NAN;
        p2.pass = FR21_INF;
        const c1 = fr17Checker("opencode-go/fr21-nc1#high", ["opencode-go/fr21-nc1#high"]);
        c1.pass_rate.value = FR21_INF;
        const realDoc = {
          schema: "model-guide-real-work/2",
          source: { read_date: "2026-12-01", export_date: "2026-12-05" },
          producer: [p1, p2],
          checker: [c1],
        };
        const scratch = makeScratch({ overrideText: { "docs/assets/data/real-work.json": fr21Text(realDoc) } });
        const result = runExporter(scratch, baseArgs(scratch), {}, "evidence-fr21-165-realwork.json");
        const doc = fr20LooseDoc(result);
        const rwRow = (key: string, role: string): Row => {
          const row = findRows(doc, (r) => r.area === "real_work" && r.role_type === role && rowKey(r) === key)[0];
          expect(row, `EV-165 real-work row ${key} must exist`).toBeDefined();
          return row!;
        };
        rowAttempt("N-P1", () => {
          const row = rwRow("fr21-np1", "build");
          expect(row.counted, "EV-165 N-P1: counted").toBe(false);
          expect(rowReason(row), "EV-165 N-P1: reason").toBe("non-finite tasks");
          expect(row.tasks ?? null, "EV-165 N-P1: tasks publishes as null").toBeNull();
          expect(row.accepted ?? null, "EV-165 N-P1: accepted publishes as null and never 0").toBeNull();
          expect(row.known, "EV-165 N-P1: known keeps the finite pass plus fail sum").toBe(6);
          expect(row.first_round_accepted ?? null, "EV-165 N-P1: first_round_accepted publishes as null").toBeNull();
          expect(row.rework_rounds ?? null, "EV-165 N-P1: rework_rounds publishes as null").toBeNull();
        });
        rowAttempt("N-P2", () => {
          const row = rwRow("fr21-np2", "build");
          expect(row.counted, "EV-165 N-P2: counted").toBe(false);
          expect(rowReason(row), "EV-165 N-P2: reason").toBe("non-finite accepted");
          expect(row.tasks, "EV-165 N-P2: tasks keeps its finite value").toBe(20);
          expect(row.accepted ?? null, "EV-165 N-P2: accepted publishes as null").toBeNull();
          expect(row.known ?? null, "EV-165 N-P2: known publishes as null with a non-finite pass").toBeNull();
          expect(row.first_round_accepted ?? null, "EV-165 N-P2: first_round_accepted publishes as null").toBeNull();
        });
        rowAttempt("N-C1", () => {
          const row = rwRow("fr21-nc1", "acceptance");
          expect(row.counted, "EV-165 N-C1: counted").toBe(false);
          expect(rowReason(row), "EV-165 N-C1: reason").toBe("non-finite pass_rate.value");
          expect(row.pass_rate ?? null, "EV-165 N-C1: pass_rate publishes as null").toBeNull();
          expect(row.gate_runs, "EV-165 N-C1: gate_runs keeps its finite value").toBe(6);
          expect(row.known, "EV-165 N-C1: known keeps its finite value").toBe(6);
        });
        fr20AssertStrictJson(result.out, "EV-165 FR-21 real-work");
      });

      if (failures.length > 0) throw new Error(`EV-165 non-finite failures (${failures.length}): ${failures.join(" | ")}`);
    });
  });

  // EV-166 falsified by: a serializer that emits NaN or Infinity instead of failing the read (backstop).
  it("EV-166 the publication serializer uses allow_nan false and the output parses as strict JSON", async () => {
    await check("EV-166 serializer backstop", () => {
      expect(existsSync(EXPORTER), "EV-166 exporter source must exist").toBe(true);
      const source = readFileSync(EXPORTER, "utf8");
      expect(/allow_nan\s*=\s*False/.test(source), "EV-166 the publication serializer must use allow_nan=False so a non-finite value fails the read with exit 2 and publishes nothing; the row-level fields are covered by EV-164 and EV-165").toBe(true);
      const scratch = makeScratch();
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
      ], {}, "evidence-fr20-166.json");
      expect(result.status, "EV-166 control run must exit 0").toBe(0);
      fr20AssertStrictJson(result.out, "EV-166");
    });
  });

  // EV-167 falsified by: a revision other than 8 over a previous revision 7 file.
  it("EV-167 revision 8 over a previous revision 7 file", async () => {
    await check("EV-167 revision 8", () => {
      const scratch = makeScratch();
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
        "--previous", join(FIX, "previous-rev7.json"),
      ], {}, "evidence-fr20-167.json");
      const doc = expectGood(result, "EV-167 previous rev7 run");
      expect(doc.revision, "EV-167 revision rises by 1 over revision 7 to revision 8").toBe(8);
    });
  });

  // EV-168 falsified by: a single-entry row that counts a withdrawn effort or loses its all-runs effort (FR-21 reproducers).
  it("EV-168 the FR-21 reproducer rows R-E-A1, R-E-A2, R-E-C1 and R-E-C2 hold", async () => {
    await check("EV-168 FR-21 reproducers", () => {
      const failures: string[] = [];
      const attempt = (label: string, fn: () => void): void => {
        try {
          fn();
        } catch (error) {
          failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
        }
      };
      const benchPrev = fr21PrevDoc([
        {
          key: "longcat-2.5",
          route: "opencode-go/longcat-2.5",
          role: "build",
          suite: "build",
          runs: [
            { runId: "xx-a-fr20-r1", withdrawn: true },
            { runId: "xx-b-fr20-r1", withdrawn: true },
            { runId: "a-alpha1-r1", withdrawn: true },
          ],
        },
        {
          key: "fr21-rec1",
          route: "opencode-go/fr21-rec1",
          role: "build",
          suite: "build",
          runs: [
            { runId: "xh-a-fr20-r1", withdrawn: false },
            { runId: "xl-b-fr20-r1", withdrawn: true },
          ],
        },
      ]);
      const benchScratch = makeScratch({
        overrides: {
          "docs/assets/data/benchmark.json": {
            schema: 1,
            models: [
              fr21BenchEntry("longcat-2.5", "opencode-go/longcat-2.5", ["xx-a-fr20-r1", "xx-b-fr20-r1", "a-alpha1-r1"], [90, 80, 95], 2),
              fr21BenchEntry("fr21-rec1", "opencode-go/fr21-rec1", ["xh-a-fr20-r1", "xl-b-fr20-r1"], [90, 80], 2),
            ],
          },
        },
      });
      const benchPrevPath = join(benchScratch.inputs, "prev-fr21-168-benchmark.json");
      writeJson(benchPrevPath, benchPrev);
      const benchDoc = runFr13(benchScratch, ["--previous", benchPrevPath], "evidence-fr21-168-benchmark.json").doc;
      attempt("R-E-A1", () => {
        const row = oneRow(benchDoc, (r) => rowKey(r) === "longcat-2.5" && rowSuiteId(r) === "build", "EV-168 R-E-A1");
        expect(row.effort, "EV-168 R-E-A1: effort").toBe("default");
        expect(row.counted, "EV-168 R-E-A1: counted").toBe(false);
        expect(rowReason(row), "EV-168 R-E-A1: reason").toBe("all runs withdrawn");
        expect(row.n, "EV-168 R-E-A1: n").toBe(0);
        expect(row.worst ?? null, "EV-168 R-E-A1: worst").toBeNull();
        expect(row.median ?? null, "EV-168 R-E-A1: median").toBeNull();
        expect(((row.runs as Json[]) ?? []).map((r) => r.state), "EV-168 R-E-A1: run states").toEqual(["withdrawn", "withdrawn", "withdrawn"]);
      });
      attempt("R-E-C1", () => {
        const row = oneRow(benchDoc, (r) => rowKey(r) === "fr21-rec1" && rowSuiteId(r) === "build", "EV-168 R-E-C1");
        expect(row.effort, "EV-168 R-E-C1: effort").toBe("unrecorded");
        expect(row.counted, "EV-168 R-E-C1: counted").toBe(false);
        expect(rowReason(row), "EV-168 R-E-C1: reason").toBe("mixed run effort");
        expect(row.n, "EV-168 R-E-C1: n").toBe(1);
        expect(row.worst, "EV-168 R-E-C1: worst").toBe(90);
        expect(row.median, "EV-168 R-E-C1: median").toBe(90);
      });
      const tracksDoc = readJson(join(FIX, "tracks-two-arms.json"));
      tracksDoc.tracks.tests.models = [
        {
          slug: "kimi-fr17",
          model: "opencode-go/kimi-fr17",
          total: 98.5,
          fixture_revision: 2,
          run_id: "xh-a-fr20-r1",
          repeats: { n: 2, runs: ["xh-a-fr20-r1", "xl-b-fr20-r1"], totals: [98.5, 0], median: 49.25, worst: 0 },
          evidence_date: "2026-12-02",
        },
        fr21TracksEntry("fr21-rec2o", "opencode-go/fr21-rec2o", ["xx-a-fr20-r1", "xx-b-fr20-r1"], [90, 80], 1),
        fr21TracksEntry("fr21-rec2s", "opencode-go/fr21-rec2s", ["xx-a-fr20-r1", "xx-b-fr20-r1"], [90, 80], 2),
      ];
      const tracksScratch = makeScratch({ overrides: { "docs/assets/data/tracks.json": tracksDoc } });
      const tracksPrev = fr21PrevDoc([
        {
          key: "kimi-fr17",
          route: "opencode-go/kimi-fr17",
          role: "tests",
          suite: "tests",
          runs: [
            { runId: "xh-a-fr20-r1", withdrawn: false },
            { runId: "xl-b-fr20-r1", withdrawn: true },
          ],
        },
        {
          key: "fr21-rec2s",
          route: "opencode-go/fr21-rec2s",
          role: "tests",
          suite: "tests",
          runs: [
            { runId: "xx-a-fr20-r1", withdrawn: false },
            { runId: "xx-b-fr20-r1", withdrawn: true },
          ],
        },
      ]);
      const tracksPrevPath = join(tracksScratch.inputs, "prev-fr21-168-tracks.json");
      writeJson(tracksPrevPath, tracksPrev);
      const tracksParsed = runFr13(tracksScratch, ["--previous", tracksPrevPath], "evidence-fr21-168-tracks.json").doc;
      attempt("R-E-A2", () => {
        const row = oneRow(tracksParsed, (r) => rowKey(r) === "kimi-fr17" && rowSuiteId(r) === "tests", "EV-168 R-E-A2");
        expect(row.effort, "EV-168 R-E-A2: effort").toBe("unrecorded");
        expect(row.counted, "EV-168 R-E-A2: counted").toBe(false);
        expect(rowReason(row), "EV-168 R-E-A2: reason").toBe("mixed run effort");
        expect(row.n, "EV-168 R-E-A2: n").toBe(1);
        expect(row.worst, "EV-168 R-E-A2: worst").toBe(98.5);
        expect(row.median, "EV-168 R-E-A2: median").toBe(98.5);
      });
      attempt("R-E-C2-oldrev", () => {
        const row = oneRow(tracksParsed, (r) => rowKey(r) === "fr21-rec2o" && rowSuiteId(r) === "tests", "EV-168 R-E-C2-oldrev");
        expect(row.effort, "EV-168 R-E-C2-oldrev: effort").toBe("default");
        expect(row.counted, "EV-168 R-E-C2-oldrev: counted").toBe(false);
        expect(rowReason(row), "EV-168 R-E-C2-oldrev: reason").toBe("all runs withdrawn");
        expect(row.n, "EV-168 R-E-C2-oldrev: n").toBe(0);
      });
      attempt("R-E-C2-sticky", () => {
        const row = oneRow(tracksParsed, (r) => rowKey(r) === "fr21-rec2s" && rowSuiteId(r) === "tests", "EV-168 R-E-C2-sticky");
        expect(row.effort, "EV-168 R-E-C2-sticky: effort").toBe("default");
        expect(row.counted, "EV-168 R-E-C2-sticky: counted").toBe(true);
        expect(row.not_counted_reason ?? null, "EV-168 R-E-C2-sticky: reason").toBeNull();
        expect(row.n, "EV-168 R-E-C2-sticky: n").toBe(1);
        expect(row.worst, "EV-168 R-E-C2-sticky: worst").toBe(90);
        expect(row.median, "EV-168 R-E-C2-sticky: median").toBe(90);
      });
      if (failures.length > 0) throw new Error(`EV-168 FR-21 reproducer failures (${failures.length}): ${failures.join(" | ")}`);
    });
  });

  // EV-169 falsified by: a revision other than 9 over a previous revision 8 file.
  it("EV-169 revision 9 over a previous revision 8 file", async () => {
    await check("EV-169 revision 9", () => {
      const scratch = makeScratch();
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
        "--previous", join(FIX, "previous-rev8.json"),
      ], {}, "evidence-fr21-169.json");
      const doc = expectGood(result, "EV-169 previous rev8 run");
      expect(doc.revision, "EV-169 revision rises by 1 over revision 8 to revision 9").toBe(9);
    });
  });
});

/* FR-22 revision 10 helpers. Fixture copies only. */

const FR22_FLOAT12 = "__FR22_FLOAT12__";

/** Serialize non-finite and float-12.0 source literals the Python reader accepts. */
function fr22Text(value: unknown): string {
  return fr21Text(value).replaceAll(`"${FR22_FLOAT12}"`, "12.0");
}

function fr22Attempt(failures: string[], label: string, fn: () => void): void {
  try {
    fn();
  } catch (error) {
    failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function fr22Finish(failures: string[], ev: string): void {
  if (failures.length > 0) throw new Error(`${ev} FR-22 failures (${failures.length}): ${failures.join(" | ")}`);
}

function fr22BenchEntry(key: string, mutate?: (e: Json) => void): Json {
  const entry = fr21BenchEntry(key, `opencode-go/${key}#high`, ["a-alpha1-r1", "a-alpha1-r2"], [80, 90], 2);
  if (mutate) mutate(entry);
  return entry;
}

function fr22TracksEntry(key: string, mutate?: (e: Json) => void): Json {
  const entry = fr21TracksEntry(key, `opencode-go/${key}#high`, ["a-alpha1-r1", "a-alpha1-r2"], [80, 90], 2);
  if (mutate) mutate(entry);
  return entry;
}

function fr22Row(doc: Json, pred: (r: Row) => boolean, label: string): Row {
  return oneRow(doc, pred, label);
}

function fr22BenchRow(doc: Json, key: string, suite: string, label: string): Row {
  return oneRow(doc, (r) => rowKey(r) === key && rowSuiteId(r) === suite, label);
}

function fr22Tokens(row: Row): Json {
  const direct = tokensMap(row.tokens);
  if (direct) return direct;
  const run = ((row.runs as Json[]) ?? [])[0];
  return tokensMap(run?.tokens) ?? {};
}

function fr22RunScores(row: Row): Array<number | null> {
  return ((row.runs as Json[]) ?? []).map((r) => (r.score ?? null) as number | null);
}

interface Fr22Expect {
  counted?: boolean;
  reason?: string | null;
  n?: number;
  worst?: number | null;
  median?: number | null;
  runScores?: Array<number | null>;
  runsLen?: number;
}

function fr22CheckRow(row: Row, label: string, want: Fr22Expect): void {
  if (want.counted !== undefined) expect(row.counted, `${label}: counted`).toBe(want.counted);
  if (want.reason !== undefined) expect(rowReason(row) || null, `${label}: reason`).toBe(want.reason);
  if (want.n !== undefined) expect(row.n, `${label}: n`).toBe(want.n);
  if (want.worst !== undefined) expect(row.worst ?? null, `${label}: worst`).toBe(want.worst);
  if (want.median !== undefined) expect(row.median ?? null, `${label}: median`).toBe(want.median);
  if (want.runScores !== undefined) expect(fr22RunScores(row), `${label}: run scores`).toEqual(want.runScores);
  if (want.runsLen !== undefined) expect(((row.runs as Json[]) ?? []).length, `${label}: run list length`).toBe(want.runsLen);
}

describe("EV-170 to EV-179 FR-22 revision 10 hardening round", () => {
  // EV-170 falsified by: a defective usage token counted, kept, or given a later-field reason (S1 tables).
  it("EV-170 S1 usage tokens loop over value kinds by field and over the combination rows", async () => {
    await check("EV-170 S1 usage tokens", () => {
      const failures: string[] = [];
      const fields: Array<{ src: string; pub: string; valid: number }> = [
        { src: "input", pub: "input", valid: 1000 },
        { src: "output", pub: "output", valid: 2000 },
        { src: "cacheRead", pub: "cache_read", valid: 3000 },
        { src: "cacheWrite", pub: "cache_write", valid: 400 },
      ];
      interface UsageKind { name: string; value: unknown; token: number | null; reason: string | null; nonFinite?: boolean; missingKey?: boolean }
      const kinds: UsageKind[] = [
        { name: "finite-int", value: 12, token: 12, reason: null },
        { name: "zero", value: 0, token: 0, reason: null },
        { name: "negative", value: -1, token: null, reason: "invalid usage" },
        { name: "float-1.5", value: 1.5, token: null, reason: "invalid usage" },
        { name: "float-12.0", value: FR22_FLOAT12, token: null, reason: "invalid usage" },
        { name: "null", value: null, token: null, reason: "missing usage" },
        { name: "string", value: "12", token: null, reason: "missing usage" },
        { name: "bool-true", value: true, token: null, reason: "missing usage" },
        { name: "bool-false", value: false, token: null, reason: "missing usage" },
        { name: "nan", value: FR20_NAN, token: null, reason: "", nonFinite: true },
        { name: "infinity", value: FR21_INF, token: null, reason: "", nonFinite: true },
        { name: "1e309", value: FR20_INF, token: null, reason: "", nonFinite: true },
        { name: "missing-key", value: null, token: null, reason: "missing usage", missingKey: true },
      ];
      const entries: Json[] = [];
      const wanted = new Map<string, { pub: string; token: number | null; reason: string; counted: boolean; valids: Json }>();
      for (const field of fields) {
        for (const kind of kinds) {
          const key = `fr22-s1-${field.pub}-${kind.name}`;
          const reason = kind.nonFinite ? `non-finite usage.${field.src}` : (kind.reason as string);
          entries.push(fr22BenchEntry(key, (e) => {
            if (kind.missingKey) delete e.usage[field.src];
            else e.usage[field.src] = kind.value;
          }));
          wanted.set(key, {
            pub: field.pub,
            token: kind.token,
            reason,
            counted: !reason,
            valids: { input: 1000, output: 2000, cache_read: 3000, cache_write: 400 },
          });
        }
      }
      const combos: Array<{ name: string; mutate: (e: Json) => void; reason: string; tokens: Json | null }> = [
        { name: "S1-C1-input-null-output-nan", mutate: (e) => { e.usage.input = null; e.usage.output = FR20_NAN; }, reason: "missing usage", tokens: { input: null, output: null, cache_read: 3000, cache_write: 400 } },
        { name: "S1-C2-input-nan-output-null", mutate: (e) => { e.usage.input = FR20_NAN; e.usage.output = null; }, reason: "non-finite usage.input", tokens: { input: null, output: null, cache_read: 3000, cache_write: 400 } },
        { name: "S1-C3-input-negative-output-null", mutate: (e) => { e.usage.input = -1; e.usage.output = null; }, reason: "invalid usage", tokens: { input: null, output: null, cache_read: 3000, cache_write: 400 } },
        { name: "S1-C4-output-string-cacheRead-inf", mutate: (e) => { e.usage.output = "20"; e.usage.cacheRead = FR21_INF; }, reason: "missing usage", tokens: { input: 1000, output: null, cache_read: null, cache_write: 400 } },
        { name: "S1-C5-cacheRead-negative-cacheWrite-missing", mutate: (e) => { e.usage.cacheRead = -2; delete e.usage.cacheWrite; }, reason: "invalid usage", tokens: { input: 1000, output: 2000, cache_read: null, cache_write: null } },
        { name: "S1-C6a-usage-missing", mutate: (e) => { delete e.usage; }, reason: "missing usage", tokens: null },
        { name: "S1-C6b-usage-null", mutate: (e) => { e.usage = null; }, reason: "missing usage", tokens: null },
        { name: "S1-C6c-usage-not-object", mutate: (e) => { e.usage = "bad"; }, reason: "missing usage", tokens: null },
      ];
      for (const combo of combos) {
        const key = `fr22-${combo.name.toLowerCase()}`;
        entries.push(fr22BenchEntry(key, combo.mutate));
        wanted.set(key, { pub: "", token: null, reason: combo.reason, counted: false, valids: combo.tokens as Json });
      }
      const scratch = makeScratch({ overrideText: { "docs/assets/data/benchmark.json": fr22Text({ schema: 1, models: entries }) } });
      const result = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogForScratch(scratch)], {}, "evidence-fr22-170.json");
      const doc = fr20LooseDoc(result);
      for (const [key, want] of wanted) {
        const isCombo = /^fr22-s1-c[0-9]/.test(key);
        fr22Attempt(failures, key, () => {
          const row = fr22BenchRow(doc, key, "build", `EV-170 ${key}`);
          expect(row.counted, `EV-170 ${key}: counted`).toBe(want.counted);
          expect(rowReason(row) || null, `EV-170 ${key}: reason`).toBe(want.counted ? null : want.reason);
          if (isCombo) {
            const combo = combos.find((c) => `fr22-${c.name.toLowerCase()}` === key)!;
            if (combo.tokens === null) {
              expect(row.tokens ?? null, `EV-170 ${key}: whole tokens block publishes null`).toBeNull();
            } else {
              expect(fr22Tokens(row), `EV-170 ${key}: tokens`).toEqual(combo.tokens);
            }
          } else {
            const tokens = fr22Tokens(row);
            expect(tokens[want.pub] ?? null, `EV-170 ${key}: token ${want.pub}`).toBe(want.token);
            for (const other of fields) {
              if (other.pub !== want.pub) {
                expect(tokens[other.pub] ?? null, `EV-170 ${key}: valid token ${other.pub} keeps its value`).toBe(other.valid);
              }
            }
          }
        });
      }
      fr22Attempt(failures, "EV-170 strict-json", () => fr20AssertStrictJson(result.out, "EV-170"));
      fr22Finish(failures, "EV-170");
    });
  });

  // EV-171 falsified by: a batch field defect counted, or a later defect replacing the first-defect reason (S2 batch tables).
  it("EV-171 S2 benchmark and tracks field tables give the first-defect reason and the published aggregates", async () => {
    await check("EV-171 S2 batch field tables", () => {
      const failures: string[] = [];
      interface BatchRow { name: string; mutate: (e: Json) => void; want: Fr22Expect }
      const benchRows: BatchRow[] = [
        { name: "B-id-missing", mutate: (e) => { delete e.id; }, want: { counted: false, reason: "missing id" } },
        { name: "B-id-null", mutate: (e) => { e.id = null; }, want: { counted: false, reason: "missing id" } },
        { name: "B-id-wrong", mutate: (e) => { e.id = 42; }, want: { counted: false, reason: "missing id" } },
        { name: "B-id-nonfinite", mutate: (e) => { e.id = FR20_NAN; }, want: { counted: false, reason: "missing id" } },
        { name: "B-total-missing", mutate: (e) => { e.score = {}; }, want: { counted: false, reason: "missing score.total" } },
        { name: "B-total-null", mutate: (e) => { e.score.total = null; }, want: { counted: false, reason: "missing score.total" } },
        { name: "B-total-wrong", mutate: (e) => { e.score.total = "80"; }, want: { counted: false, reason: "missing score.total" } },
        { name: "B-total-bool", mutate: (e) => { e.score.total = true; }, want: { counted: false, reason: "missing score.total" } },
        { name: "B-total-float-valid", mutate: (e) => { e.score.total = 80.5; }, want: { counted: true, reason: null } },
        { name: "B-total-nan", mutate: (e) => { e.score.total = FR20_NAN; }, want: { counted: false, reason: "non-finite score.total" } },
        { name: "B-total-1e309", mutate: (e) => { e.score.total = FR20_INF; }, want: { counted: false, reason: "non-finite score.total" } },
        { name: "B-ranked-missing", mutate: (e) => { delete e.ranked; }, want: { counted: false, reason: "ranked is not true" } },
        { name: "B-ranked-null", mutate: (e) => { e.ranked = null; }, want: { counted: false, reason: "ranked is not true" } },
        { name: "B-ranked-false", mutate: (e) => { e.ranked = false; }, want: { counted: false, reason: "ranked is not true" } },
        { name: "B-ranked-wrong", mutate: (e) => { e.ranked = "yes"; }, want: { counted: false, reason: "ranked is not true" } },
        { name: "B-ranked-nan", mutate: (e) => { e.ranked = FR20_NAN; }, want: { counted: false, reason: "ranked is not true" } },
        { name: "B-trust-missing", mutate: (e) => { delete e.trust; }, want: { counted: false, reason: "trust.rankable is not true" } },
        { name: "B-trust-null", mutate: (e) => { e.trust = null; }, want: { counted: false, reason: "trust.rankable is not true" } },
        { name: "B-rankable-missing", mutate: (e) => { e.trust = {}; }, want: { counted: false, reason: "trust.rankable is not true" } },
        { name: "B-rankable-false", mutate: (e) => { e.trust.rankable = false; }, want: { counted: false, reason: "trust.rankable is not true" } },
        { name: "B-rankable-wrong", mutate: (e) => { e.trust.rankable = "yes"; }, want: { counted: false, reason: "trust.rankable is not true" } },
        { name: "B-rankable-nan", mutate: (e) => { e.trust.rankable = FR20_NAN; }, want: { counted: false, reason: "trust.rankable is not true" } },
        { name: "B-n-missing", mutate: (e) => { delete e.repeats.n; }, want: { counted: false, reason: "repeats.n below 1", n: 2, worst: 80, median: 85 } },
        { name: "B-n-null", mutate: (e) => { e.repeats.n = null; }, want: { counted: false, reason: "repeats.n below 1", n: 2 } },
        { name: "B-n-wrong-string", mutate: (e) => { e.repeats.n = "2"; }, want: { counted: false, reason: "repeats.n below 1", n: 2 } },
        { name: "B-n-wrong-bool", mutate: (e) => { e.repeats.n = true; }, want: { counted: false, reason: "repeats.n below 1", n: 2 } },
        { name: "B-n-wrong-float", mutate: (e) => { e.repeats.n = 1.5; }, want: { counted: false, reason: "repeats.n below 1", n: 2 } },
        { name: "B-n-zero", mutate: (e) => { e.repeats.n = 0; }, want: { counted: false, reason: "repeats.n below 1", n: 2 } },
        { name: "B-n-negative", mutate: (e) => { e.repeats.n = -2; }, want: { counted: false, reason: "repeats.n below 1", n: 2 } },
        { name: "B-n-nan", mutate: (e) => { e.repeats.n = FR20_NAN; }, want: { counted: false, reason: "non-finite repeats.n", n: 2 } },
        { name: "B-n-inf", mutate: (e) => { e.repeats.n = FR21_INF; }, want: { counted: false, reason: "non-finite repeats.n", n: 2 } },
        { name: "B-runs-missing", mutate: (e) => { delete e.repeats.runs; }, want: { counted: false, reason: "missing repeats.runs", runsLen: 0 } },
        { name: "B-runs-null", mutate: (e) => { e.repeats.runs = null; }, want: { counted: false, reason: "missing repeats.runs", runsLen: 0 } },
        { name: "B-runs-wrong", mutate: (e) => { e.repeats.runs = "x"; }, want: { counted: false, reason: "missing repeats.runs", runsLen: 0 } },
        { name: "B-runs-nan", mutate: (e) => { e.repeats.runs = FR20_NAN; }, want: { counted: false, reason: "missing repeats.runs", runsLen: 0 } },
        { name: "B-score-missing-one", mutate: (e) => { e.repeats.totals = [null, 90]; }, want: { counted: true, reason: null, n: 2, worst: 90, median: 90, runScores: [null, 90] } },
        { name: "B-score-wrong-one", mutate: (e) => { e.repeats.totals = ["80", 90]; }, want: { counted: true, reason: null, n: 2, worst: 90, median: 90, runScores: [null, 90] } },
        { name: "B-score-nonfinite-one", mutate: (e) => { e.repeats.totals = [FR20_NAN, 90]; }, want: { counted: false, reason: "non-finite score", n: 1, worst: 90, median: 90, runScores: [null, 90] } },
        { name: "B-score-missing-all", mutate: (e) => { e.repeats.totals = [null, null]; }, want: { counted: false, reason: "missing score", n: 2, worst: null, median: null, runScores: [null, null] } },
        { name: "B-score-wrong-all", mutate: (e) => { e.repeats.totals = ["80", "90"]; }, want: { counted: false, reason: "missing score", n: 2, worst: null, median: null, runScores: [null, null] } },
        { name: "B-score-nonfinite-all", mutate: (e) => { e.repeats.totals = [FR20_NAN, FR21_INF]; }, want: { counted: false, reason: "non-finite score", n: 0, worst: null, median: null, runScores: [null, null] } },
        { name: "B-score-missing-plus-nonfinite", mutate: (e) => { e.repeats.totals = [null, FR20_NAN]; }, want: { counted: false, reason: "non-finite score", n: 1, worst: null, median: null, runScores: [null, null] } },
        { name: "B-median-missing", mutate: (e) => { delete e.repeats.median; }, want: { counted: false, reason: "missing repeats.median", n: 2, worst: 80, median: 85 } },
        { name: "B-median-null", mutate: (e) => { e.repeats.median = null; }, want: { counted: false, reason: "missing repeats.median", median: 85 } },
        { name: "B-median-wrong", mutate: (e) => { e.repeats.median = "85"; }, want: { counted: false, reason: "missing repeats.median", median: 85 } },
        { name: "B-median-bool", mutate: (e) => { e.repeats.median = true; }, want: { counted: false, reason: "missing repeats.median", median: 85 } },
        { name: "B-median-nan", mutate: (e) => { e.repeats.median = FR20_NAN; }, want: { counted: false, reason: "non-finite repeats.median", median: 85 } },
        { name: "B-median-inf", mutate: (e) => { e.repeats.median = FR21_INF; }, want: { counted: false, reason: "non-finite repeats.median", median: 85 } },
        { name: "B-worst-missing", mutate: (e) => { delete e.repeats.worst; }, want: { counted: false, reason: "missing repeats.worst", n: 2, worst: 80, median: 85 } },
        { name: "B-worst-null", mutate: (e) => { e.repeats.worst = null; }, want: { counted: false, reason: "missing repeats.worst", worst: 80 } },
        { name: "B-worst-wrong", mutate: (e) => { e.repeats.worst = "80"; }, want: { counted: false, reason: "missing repeats.worst", worst: 80 } },
        { name: "B-worst-bool", mutate: (e) => { e.repeats.worst = false; }, want: { counted: false, reason: "missing repeats.worst", worst: 80 } },
        { name: "B-worst-nan", mutate: (e) => { e.repeats.worst = FR20_NAN; }, want: { counted: false, reason: "non-finite repeats.worst", worst: 80 } },
        { name: "B-worst-inf", mutate: (e) => { e.repeats.worst = FR21_INF; }, want: { counted: false, reason: "non-finite repeats.worst", worst: 80 } },
        { name: "B-fixrev-missing", mutate: (e) => { delete e.fixture_revision; }, want: { counted: false, reason: "missing fixture_revision" } },
        { name: "B-fixrev-null", mutate: (e) => { e.fixture_revision = null; }, want: { counted: false, reason: "missing fixture_revision" } },
        { name: "B-fixrev-wrong-string", mutate: (e) => { e.fixture_revision = "2"; }, want: { counted: false, reason: "missing fixture_revision" } },
        { name: "B-fixrev-wrong-float", mutate: (e) => { e.fixture_revision = 2.5; }, want: { counted: false, reason: "missing fixture_revision" } },
        { name: "B-fixrev-wrong-bool", mutate: (e) => { e.fixture_revision = true; }, want: { counted: false, reason: "missing fixture_revision" } },
        { name: "B-fixrev-nan", mutate: (e) => { e.fixture_revision = FR20_NAN; }, want: { counted: false, reason: "missing fixture_revision" } },
        { name: "B-regrade-missing", mutate: (e) => { e.sources = { agent: "runs/a-alpha1-r1" }; }, want: { counted: false, reason: "missing sources.regrade" } },
        { name: "B-regrade-null", mutate: (e) => { e.sources.regrade = null; }, want: { counted: false, reason: "missing sources.regrade" } },
        { name: "B-regrade-wrong", mutate: (e) => { e.sources.regrade = 42; }, want: { counted: false, reason: "missing sources.regrade" } },
        { name: "B-regrade-nan", mutate: (e) => { e.sources.regrade = FR20_NAN; }, want: { counted: false, reason: "missing sources.regrade" } },
        { name: "B-sources-missing-other", mutate: (e) => { delete e.sources; }, want: { counted: true, reason: null } },
        { name: "B-sources-null-other", mutate: (e) => { e.sources = null; }, want: { counted: true, reason: null } },
        { name: "R-S2-6-usage-input-null-n-inf", mutate: (e) => { e.usage.input = null; e.repeats.n = FR21_INF; }, want: { counted: false, reason: "missing usage", n: 2 } },
      ];
      const benchEntries = benchRows.map((r) => fr22BenchEntry(`fr22-${r.name.toLowerCase()}`, r.mutate));
      benchEntries.push(fr22BenchEntry("fr22-b-control"));
      const benchScratch = makeScratch({ overrideText: { "docs/assets/data/benchmark.json": fr22Text({ schema: 1, models: benchEntries }) } });
      const benchResult = runExporter(benchScratch, ["--clock", String(EXPECTED.clock), "--bench-commit", benchScratch.head, "--catalog", catalogForScratch(benchScratch)], {}, "evidence-fr22-171-benchmark.json");
      const benchDoc = fr20LooseDoc(benchResult);
      for (const row of benchRows) {
        const key = `fr22-${row.name.toLowerCase()}`;
        fr22Attempt(failures, key, () => {
          const found = fr22BenchRow(benchDoc, key, "build", `EV-171 ${key}`);
          fr22CheckRow(found, `EV-171 ${key}`, row.want);
          if (row.name === "R-S2-6-usage-input-null-n-inf") {
            expect(fr22Tokens(found).input ?? null, `EV-171 ${key}: tokens.input publishes null`).toBeNull();
          }
        });
      }
      fr22Attempt(failures, "EV-171 B-control", () => {
        fr22CheckRow(fr22BenchRow(benchDoc, "fr22-b-control", "build", "EV-171 control"), "EV-171 B-control", { counted: true, reason: null, n: 2, worst: 80, median: 85, runScores: [80, 90] });
      });

      const trackRows: BatchRow[] = [
        { name: "T-slug-missing", mutate: (e) => { delete e.slug; }, want: { counted: false, reason: "missing slug" } },
        { name: "T-slug-null", mutate: (e) => { e.slug = null; }, want: { counted: false, reason: "missing slug" } },
        { name: "T-slug-wrong", mutate: (e) => { e.slug = 42; }, want: { counted: false, reason: "missing slug" } },
        { name: "T-slug-nan", mutate: (e) => { e.slug = FR20_NAN; }, want: { counted: false, reason: "missing slug" } },
        { name: "T-total-missing", mutate: (e) => { delete e.total; }, want: { counted: false, reason: "missing total" } },
        { name: "T-total-null", mutate: (e) => { e.total = null; }, want: { counted: false, reason: "missing total" } },
        { name: "T-total-wrong", mutate: (e) => { e.total = "80"; }, want: { counted: false, reason: "missing total" } },
        { name: "T-total-bool", mutate: (e) => { e.total = true; }, want: { counted: false, reason: "missing total" } },
        { name: "T-total-float-valid", mutate: (e) => { e.total = 80.5; }, want: { counted: true, reason: null } },
        { name: "T-total-nan", mutate: (e) => { e.total = FR20_NAN; }, want: { counted: false, reason: "non-finite total" } },
        { name: "T-total-inf", mutate: (e) => { e.total = FR21_INF; }, want: { counted: false, reason: "non-finite total" } },
        { name: "T-n-missing", mutate: (e) => { delete e.repeats.n; }, want: { counted: false, reason: "repeats.n below 1", n: 2 } },
        { name: "T-n-null", mutate: (e) => { e.repeats.n = null; }, want: { counted: false, reason: "repeats.n below 1", n: 2 } },
        { name: "T-n-wrong-string", mutate: (e) => { e.repeats.n = "2"; }, want: { counted: false, reason: "repeats.n below 1", n: 2 } },
        { name: "T-n-wrong-bool", mutate: (e) => { e.repeats.n = true; }, want: { counted: false, reason: "repeats.n below 1", n: 2 } },
        { name: "T-n-wrong-float", mutate: (e) => { e.repeats.n = 1.5; }, want: { counted: false, reason: "repeats.n below 1", n: 2 } },
        { name: "T-n-zero", mutate: (e) => { e.repeats.n = 0; }, want: { counted: false, reason: "repeats.n below 1", n: 2 } },
        { name: "T-n-nan", mutate: (e) => { e.repeats.n = FR20_NAN; }, want: { counted: false, reason: "non-finite repeats.n", n: 2 } },
        { name: "T-n-inf", mutate: (e) => { e.repeats.n = FR21_INF; }, want: { counted: false, reason: "non-finite repeats.n", n: 2 } },
        { name: "T-runs-missing", mutate: (e) => { delete e.repeats.runs; }, want: { counted: false, reason: "missing repeats.runs", runsLen: 0 } },
        { name: "T-runs-null", mutate: (e) => { e.repeats.runs = null; }, want: { counted: false, reason: "missing repeats.runs", runsLen: 0 } },
        { name: "T-runs-wrong", mutate: (e) => { e.repeats.runs = "x"; }, want: { counted: false, reason: "missing repeats.runs", runsLen: 0 } },
        { name: "T-runs-nan", mutate: (e) => { e.repeats.runs = FR20_NAN; }, want: { counted: false, reason: "missing repeats.runs", runsLen: 0 } },
        { name: "T-score-missing-one", mutate: (e) => { e.repeats.totals = [null, 90]; }, want: { counted: true, reason: null, n: 2, worst: 90, median: 90, runScores: [null, 90] } },
        { name: "T-score-wrong-one", mutate: (e) => { e.repeats.totals = ["80", 90]; }, want: { counted: true, reason: null, n: 2, worst: 90, median: 90, runScores: [null, 90] } },
        { name: "T-score-nonfinite-one", mutate: (e) => { e.repeats.totals = [FR21_INF, 90]; }, want: { counted: false, reason: "non-finite score", n: 1, worst: 90, median: 90, runScores: [null, 90] } },
        { name: "T-score-missing-all", mutate: (e) => { e.repeats.totals = [null, null]; }, want: { counted: false, reason: "missing score", n: 2, worst: null, median: null, runScores: [null, null] } },
        { name: "T-score-nonfinite-all", mutate: (e) => { e.repeats.totals = [FR20_NAN, FR20_NAN]; }, want: { counted: false, reason: "non-finite score", n: 0, worst: null, median: null, runScores: [null, null] } },
        { name: "T-median-missing", mutate: (e) => { delete e.repeats.median; }, want: { counted: false, reason: "missing repeats.median", median: 85 } },
        { name: "T-median-null", mutate: (e) => { e.repeats.median = null; }, want: { counted: false, reason: "missing repeats.median", median: 85 } },
        { name: "T-median-wrong", mutate: (e) => { e.repeats.median = "85"; }, want: { counted: false, reason: "missing repeats.median", median: 85 } },
        { name: "T-median-nan", mutate: (e) => { e.repeats.median = FR20_NAN; }, want: { counted: false, reason: "non-finite repeats.median", median: 85 } },
        { name: "T-worst-missing", mutate: (e) => { delete e.repeats.worst; }, want: { counted: false, reason: "missing repeats.worst", worst: 80 } },
        { name: "T-worst-null", mutate: (e) => { e.repeats.worst = null; }, want: { counted: false, reason: "missing repeats.worst", worst: 80 } },
        { name: "T-worst-wrong", mutate: (e) => { e.repeats.worst = "80"; }, want: { counted: false, reason: "missing repeats.worst", worst: 80 } },
        { name: "T-worst-inf", mutate: (e) => { e.repeats.worst = FR21_INF; }, want: { counted: false, reason: "non-finite repeats.worst", worst: 80 } },
        { name: "T-fixrev-missing", mutate: (e) => { delete e.fixture_revision; }, want: { counted: false, reason: "missing fixture_revision" } },
        { name: "T-fixrev-null", mutate: (e) => { e.fixture_revision = null; }, want: { counted: false, reason: "missing fixture_revision" } },
        { name: "T-fixrev-wrong-string", mutate: (e) => { e.fixture_revision = "2"; }, want: { counted: false, reason: "missing fixture_revision" } },
        { name: "T-fixrev-wrong-bool", mutate: (e) => { e.fixture_revision = true; }, want: { counted: false, reason: "missing fixture_revision" } },
        { name: "T-fixrev-nan", mutate: (e) => { e.fixture_revision = FR20_NAN; }, want: { counted: false, reason: "missing fixture_revision" } },
      ];
      const tracksDoc = readJson(join(FIX, "tracks.json"));
      tracksDoc.tracks.bugfix.models = [
        ...trackRows.map((r) => fr22TracksEntry(`fr22-${r.name.toLowerCase()}`, r.mutate)),
        fr22TracksEntry("fr22-t-control"),
      ];
      const trackScratch = makeScratch({ overrideText: { "docs/assets/data/tracks.json": fr22Text(tracksDoc) } });
      const trackResult = runExporter(trackScratch, ["--clock", String(EXPECTED.clock), "--bench-commit", trackScratch.head, "--catalog", catalogForScratch(trackScratch)], {}, "evidence-fr22-171-tracks.json");
      const trackDoc = fr20LooseDoc(trackResult);
      for (const row of trackRows) {
        const key = `fr22-${row.name.toLowerCase()}`;
        fr22Attempt(failures, key, () => {
          const found = fr22BenchRow(trackDoc, key, "bugfix", `EV-171 ${key}`);
          fr22CheckRow(found, `EV-171 ${key}`, row.want);
        });
      }
      fr22Attempt(failures, "EV-171 T-control", () => {
        fr22CheckRow(fr22BenchRow(trackDoc, "fr22-t-control", "bugfix", "EV-171 T control"), "EV-171 T-control", { counted: true, reason: null, n: 2, worst: 80, median: 85 });
      });
      fr22Finish(failures, "EV-171");
    });
  });
  // EV-172 falsified by: a review or real-work defect counted, a derived 0 kept, or a later defect winning (S2 review, producer, checker and derived tables; R-S2-1 to R-S2-5).
  it("EV-172 S2 review, producer and checker tables give first-defect reasons and derived nulls", async () => {
    await check("EV-172 S2 review and real-work tables", () => {
      const failures: string[] = [];
      const baseArgs = (scratch: Scratch): string[] => ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogForScratch(scratch)];

      fr22Attempt(failures, "EV-172 review table", () => {
        const passRows: Array<{ name: string; mutate: (p: Json) => void; field: string; want: number | null }> = [
          { name: "REV-blocker-missing", mutate: (p) => { delete p.blocker_recall; }, field: "blocker_recall", want: null },
          { name: "REV-blocker-null", mutate: (p) => { p.blocker_recall = null; }, field: "blocker_recall", want: null },
          { name: "REV-blocker-wrong", mutate: (p) => { p.blocker_recall = "0.9"; }, field: "blocker_recall", want: null },
          { name: "REV-blocker-nan", mutate: (p) => { p.blocker_recall = FR20_NAN; }, field: "blocker_recall", want: null },
          { name: "REV-false-missing", mutate: (p) => { delete p.false_claims; }, field: "false_claims", want: null },
          { name: "REV-false-null", mutate: (p) => { p.false_claims = null; }, field: "false_claims", want: null },
          { name: "REV-false-wrong", mutate: (p) => { p.false_claims = "1"; }, field: "false_claims", want: null },
          { name: "REV-false-inf", mutate: (p) => { p.false_claims = FR21_INF; }, field: "false_claims", want: null },
          { name: "REV-score-missing", mutate: (p) => { delete p.score; }, field: "score", want: null },
          { name: "REV-score-null", mutate: (p) => { p.score = null; }, field: "score", want: null },
          { name: "REV-score-wrong", mutate: (p) => { p.score = "90"; }, field: "score", want: null },
          { name: "REV-score-nan", mutate: (p) => { p.score = FR20_NAN; }, field: "score", want: null },
        ];
        const reasonFor = (r: (typeof passRows)[number]): string => {
          if (r.name.includes("-nan") || r.name.includes("-inf")) {
            const field = r.name.includes("blocker") ? "blocker_recall" : r.name.includes("false") ? "false_claims" : "score";
            return `pass 2 non-finite ${field}`;
          }
          const field = r.name.includes("blocker") ? "blocker_recall" : r.name.includes("false") ? "false_claims" : "score";
          return `pass 2 missing ${field}`;
        };
        const routes: Json[] = [];
        for (const row of passRows) {
          const route = `prov/fr22-${row.name.toLowerCase()}#high`;
          const bad = fr17Pass(route, 2, "provisional", "2026-12-02", 80);
          row.mutate(bad);
          routes.push(fr17Route(route, "complete", [
            fr17Pass(route, 1, "complete", "2026-12-01", 70),
            bad,
            fr17Pass(route, 3, "provisional", "2026-12-03", 90),
          ]));
        }
        const stateRows: Array<{ name: string; mutate: (e: Json) => void; reason: string }> = [
          { name: "REV-state-missing", mutate: (e) => { delete e.state; }, reason: "route state is not complete" },
          { name: "REV-state-null", mutate: (e) => { e.state = null; }, reason: "route state is not complete" },
          { name: "REV-state-wrong", mutate: (e) => { e.state = "done"; }, reason: "route state is not complete" },
          { name: "REV-state-nan", mutate: (e) => { e.state = FR20_NAN; }, reason: "route state is not complete" },
          { name: "REV-passes-missing", mutate: (e) => { delete e.passes; }, reason: "no evidence" },
          { name: "REV-passes-null", mutate: (e) => { e.passes = null; }, reason: "no evidence" },
          { name: "REV-passes-wrong", mutate: (e) => { e.passes = "x"; }, reason: "no evidence" },
        ];
        for (const row of stateRows) {
          const route = `prov/fr22-${row.name.toLowerCase()}#high`;
          const entry = fr17Route(route, "complete", [
            fr17Pass(route, 1, "complete", "2026-12-01", 70),
            fr17Pass(route, 2, "provisional", "2026-12-02", 80),
            fr17Pass(route, 3, "provisional", "2026-12-03", 90),
          ]);
          row.mutate(entry);
          routes.push(entry);
        }
        const ord1Route = "prov/fr22-rev-ord-pass#high";
        const ordP1 = fr17Pass(ord1Route, 1, "complete", "2026-12-01", 70);
        delete ordP1.score;
        const ordP2 = fr17Pass(ord1Route, 2, "provisional", "2026-12-02", 80);
        delete ordP2.blocker_recall;
        routes.push(fr17Route(ord1Route, "complete", [ordP1, ordP2, fr17Pass(ord1Route, 3, "provisional", "2026-12-03", 90)]));
        const ord2Route = "prov/fr22-rev-ord-field#high";
        const ordF = fr17Pass(ord2Route, 1, "complete", "2026-12-01", 70);
        delete ordF.false_claims;
        delete ordF.score;
        routes.push(fr17Route(ord2Route, "complete", [ordF, fr17Pass(ord2Route, 2, "provisional", "2026-12-02", 80), fr17Pass(ord2Route, 3, "provisional", "2026-12-03", 90)]));
        const ord3Route = "prov/fr22-rev-ord-blocker#high";
        const ordB = fr17Pass(ord3Route, 1, "complete", "2026-12-01", 70);
        delete ordB.blocker_recall;
        delete ordB.false_claims;
        routes.push(fr17Route(ord3Route, "complete", [ordB, fr17Pass(ord3Route, 2, "provisional", "2026-12-02", 80), fr17Pass(ord3Route, 3, "provisional", "2026-12-03", 90)]));
        const zeroRoute = "prov/fr22-rev-zero#high";
        routes.push(fr17Route(zeroRoute, "complete", [1, 2, 3].map((n) => {
          const p = fr17Pass(zeroRoute, n, n === 1 ? "complete" : "provisional", `2026-12-0${n}`, 80);
          p.blocker_recall = 0;
          p.false_claims = 0;
          return p;
        })));
        routes.push({ state: "complete", passes: [fr17Pass("prov/fr22-rev-noroute#high", 1, "complete", "2026-12-01", 90)] });
        const reviewDoc = { set_id: "fixture-fr22", passes: routes.flatMap((r) => (Array.isArray(r.passes) ? (r.passes as Json[]) : [])), routes };
        const scratch = makeScratch({
          overrides: {
            "docs/assets/data/benchmark.json": { schema: 1, models: [] },
            "docs/assets/data/tracks.json": { tracks: {} },
            "docs/assets/data/real-work.json": { schema: "model-guide-real-work/2", source: { read_date: "2026-12-01", export_date: "2026-12-05" }, producer: [], checker: [] },
          },
          overrideText: { "docs/assets/data/review.json": fr22Text(reviewDoc) },
        });
        const result = runExporter(scratch, baseArgs(scratch), {}, "evidence-fr22-172-review.json");
        const doc = fr20LooseDoc(result);
        for (const row of passRows) {
          const key = `fr22-${row.name.toLowerCase()}`;
          fr22Attempt(failures, key, () => {
            const found = fr17ReviewRow(doc, key);
            expect(found.counted, `EV-172 ${key}: counted`).toBe(false);
            expect(rowReason(found), `EV-172 ${key}: reason`).toBe(reasonFor(row));
            const run = ((found.runs as Json[]) ?? []).find((r) => String(r.run_id).endsWith("#pass2")) ?? {};
            expect(run[row.field] ?? null, `EV-172 ${key}: published ${row.field}`).toBe(row.want);
          });
        }
        for (const row of stateRows) {
          const key = `fr22-${row.name.toLowerCase()}`;
          fr22Attempt(failures, key, () => {
            const found = fr17ReviewRow(doc, key);
            expect(found.counted, `EV-172 ${key}: counted`).toBe(false);
            expect(rowReason(found), `EV-172 ${key}: reason`).toBe(row.reason);
          });
        }
        fr22Attempt(failures, "EV-172 REV-ord-pass", () => {
          expect(rowReason(fr17ReviewRow(doc, "fr22-rev-ord-pass")), "EV-172 REV-ord-pass: reason").toBe("pass 1 missing score");
        });
        fr22Attempt(failures, "EV-172 REV-ord-field", () => {
          expect(rowReason(fr17ReviewRow(doc, "fr22-rev-ord-field")), "EV-172 REV-ord-field: reason").toBe("pass 1 missing false_claims");
        });
        fr22Attempt(failures, "EV-172 REV-ord-blocker", () => {
          expect(rowReason(fr17ReviewRow(doc, "fr22-rev-ord-blocker")), "EV-172 REV-ord-blocker: reason").toBe("pass 1 missing blocker_recall");
        });
        fr22Attempt(failures, "EV-172 REV-zero-counts", () => {
          expect(fr17ReviewRow(doc, "fr22-rev-zero").counted, "EV-172 REV-zero-counts: value 0 counts as carried").toBe(true);
        });
        fr22Attempt(failures, "EV-172 REV-route-norow", () => {
          expect(findRows(doc, (r) => rowSuiteId(r) === "review").length, "EV-172 REV-route-norow: an entry with no route makes no row").toBe(routes.length - 1);
        });
      });

      fr22Attempt(failures, "EV-172 producer and checker tables", () => {
        type Kind = "missing" | "null" | "wrong" | "float" | "bool" | "nonfinite";
        interface RwField { field: string; pub: string; missingReason: string; nonFiniteReason: string; nullWhen: string[] }
        const applyKind = (entry: Json, field: string, kind: Kind): void => {
          const set = (v: unknown): void => {
            if (field === "first_round.value") {
              if (entry.first_round && typeof entry.first_round === "object") entry.first_round.value = v;
              else entry.first_round = { value: v, n: 6 };
            } else if (field === "pass_rate.value") {
              if (entry.pass_rate && typeof entry.pass_rate === "object") entry.pass_rate.value = v;
              else entry.pass_rate = { value: v, n: 6 };
            } else {
              entry[field] = v;
            }
          };
          const del = (): void => {
            if (field === "first_round.value") delete entry.first_round;
            else if (field === "pass_rate.value") delete entry.pass_rate;
            else delete entry[field];
          };
          if (kind === "missing") del();
          else if (kind === "null") set(null);
          else if (kind === "wrong") set("6");
          else if (kind === "float") set(6.5);
          else if (kind === "bool") set(true);
          else set(FR20_NAN);
        };
        const producerFields: RwField[] = [
          { field: "tasks", pub: "tasks", missingReason: "tasks 0 below MIN_COUNT 5", nonFiniteReason: "non-finite tasks", nullWhen: ["tasks", "rework_rounds"] },
          { field: "accepted", pub: "accepted", missingReason: "missing accepted", nonFiniteReason: "non-finite accepted", nullWhen: ["accepted", "first_round_accepted"] },
          { field: "pass", pub: "known", missingReason: "missing pass", nonFiniteReason: "non-finite pass", nullWhen: ["known"] },
          { field: "fail", pub: "known", missingReason: "missing fail", nonFiniteReason: "non-finite fail", nullWhen: ["known"] },
          { field: "error", pub: "provider_errors", missingReason: "missing error", nonFiniteReason: "non-finite error", nullWhen: ["provider_errors"] },
          { field: "escapes", pub: "escapes", missingReason: "missing escapes", nonFiniteReason: "non-finite escapes", nullWhen: ["escapes"] },
          { field: "runs", pub: "gate_runs", missingReason: "missing runs", nonFiniteReason: "non-finite runs", nullWhen: ["gate_runs"] },
          { field: "first_round.value", pub: "first_round_accepted", missingReason: "null rate", nonFiniteReason: "non-finite first_round.value", nullWhen: ["first_round_accepted"] },
          { field: "mean_rework", pub: "rework_rounds", missingReason: "missing mean_rework", nonFiniteReason: "non-finite mean_rework", nullWhen: ["rework_rounds"] },
        ];
        const kinds: Kind[] = ["missing", "null", "wrong", "float", "bool", "nonfinite"];
        const kindsFor = (field: string): Kind[] => (field === "first_round.value" || field === "mean_rework" || field === "pass_rate.value" ? kinds.filter((k) => k !== "float") : kinds);
        interface RwWant { key: string; reason: string; nulls: string[]; finite?: Json }
        const producerWants: RwWant[] = [];
        const producers: Json[] = [];
        const slug = (s: string): string => s.replaceAll(".", "-").replaceAll("_", "-");
        for (const spec of producerFields) {
          for (const kind of kindsFor(spec.field)) {
            const key = `fr22-p-${slug(spec.field)}-${kind}`;
            const entry = fr17Producer(`opencode-go/${key}`, [`opencode-go/${key}#high`], 6);
            applyKind(entry, spec.field, kind);
            producers.push(entry);
            producerWants.push({
              key,
              reason: kind === "nonfinite" ? spec.nonFiniteReason : spec.missingReason,
              nulls: spec.nullWhen,
              finite: spec.field === "accepted" ? { known: 6 } : spec.field === "tasks" ? { accepted: 6 } : undefined,
            });
          }
        }
        const lowTasks = fr17Producer("opencode-go/fr22-p-tasks-low", ["opencode-go/fr22-p-tasks-low#high"], 4);
        producers.push(lowTasks);
        producerWants.push({ key: "fr22-p-tasks-low", reason: "tasks 4 below MIN_COUNT 5", nulls: [], finite: { tasks: 4 } });
        const r1 = fr17Producer("opencode-go/fr22-r-s2-1", ["opencode-go/fr22-r-s2-1#high"], 6);
        delete r1.tasks;
        r1.accepted = FR21_INF;
        producers.push(r1);
        producerWants.push({ key: "fr22-r-s2-1", reason: "tasks 0 below MIN_COUNT 5", nulls: ["tasks", "accepted", "first_round_accepted", "rework_rounds"] });
        const r3 = fr17Producer("opencode-go/fr22-r-s2-3", ["opencode-go/fr22-r-s2-3#high"], 6);
        delete r3.accepted;
        producers.push(r3);
        producerWants.push({ key: "fr22-r-s2-3", reason: "missing accepted", nulls: ["accepted", "first_round_accepted"], finite: { known: 6, tasks: 6 } });
        const r5 = fr17Producer("opencode-go/fr22-r-s2-5", ["opencode-go/fr22-r-s2-5#high"], 6);
        delete r5.tasks;
        producers.push(r5);
        producerWants.push({ key: "fr22-r-s2-5", reason: "tasks 0 below MIN_COUNT 5", nulls: ["tasks", "rework_rounds"] });
        producers.push(fr17Producer("opencode-go/fr22-p-control", ["opencode-go/fr22-p-control#high"], 6));

        const checkerFields: RwField[] = [
          { field: "runs", pub: "gate_runs", missingReason: "runs 0 below MIN_COUNT 5", nonFiniteReason: "non-finite runs", nullWhen: ["gate_runs"] },
          { field: "pass", pub: "known", missingReason: "missing pass", nonFiniteReason: "non-finite pass", nullWhen: ["known"] },
          { field: "fail", pub: "known", missingReason: "missing fail", nonFiniteReason: "non-finite fail", nullWhen: ["known"] },
          { field: "error", pub: "provider_errors", missingReason: "missing error", nonFiniteReason: "non-finite error", nullWhen: ["provider_errors"] },
          { field: "escapes", pub: "escapes", missingReason: "missing escapes", nonFiniteReason: "non-finite escapes", nullWhen: ["escapes"] },
          { field: "pass_rate.value", pub: "pass_rate", missingReason: "null rate", nonFiniteReason: "non-finite pass_rate.value", nullWhen: [] },
        ];
        const checkerWants: RwWant[] = [];
        const checkers: Json[] = [];
        for (const spec of checkerFields) {
          for (const kind of kindsFor(spec.field)) {
            const key = `fr22-c-${slug(spec.field)}-${kind}`;
            const entry = fr17Checker(`opencode-go/${key}`, [`opencode-go/${key}#high`]);
            applyKind(entry, spec.field, kind);
            checkers.push(entry);
            checkerWants.push({
              key,
              reason: kind === "nonfinite" ? spec.nonFiniteReason : spec.missingReason,
              nulls: spec.nullWhen,
              finite: spec.field === "pass" ? {} : spec.field === "runs" ? {} : undefined,
            });
          }
        }
        const lowRuns = fr17Checker("opencode-go/fr22-c-runs-low", ["opencode-go/fr22-c-runs-low#high"]);
        lowRuns.runs = 4;
        checkers.push(lowRuns);
        checkerWants.push({ key: "fr22-c-runs-low", reason: "runs 4 below MIN_COUNT 5", nulls: [], finite: { gate_runs: 4 } });
        const r2 = fr17Checker("opencode-go/fr22-r-s2-2", ["opencode-go/fr22-r-s2-2#high"]);
        delete r2.runs;
        r2.pass_rate.value = FR21_INF;
        checkers.push(r2);
        checkerWants.push({ key: "fr22-r-s2-2", reason: "runs 0 below MIN_COUNT 5", nulls: ["gate_runs"] });
        const r4 = fr17Checker("opencode-go/fr22-r-s2-4", ["opencode-go/fr22-r-s2-4#high"]);
        r4.pass = null;
        checkers.push(r4);
        checkerWants.push({ key: "fr22-r-s2-4", reason: "missing pass", nulls: ["known"], finite: { gate_runs: 6 } });
        checkers.push(fr17Checker("opencode-go/fr22-c-control", ["opencode-go/fr22-c-control#high"]));

        const realDoc = {
          schema: "model-guide-real-work/2",
          source: { read_date: "2026-12-01", export_date: "2026-12-05" },
          producer: producers,
          checker: checkers,
        };
        const scratch = makeScratch({ overrideText: { "docs/assets/data/real-work.json": fr22Text(realDoc) } });
        const result = runExporter(scratch, baseArgs(scratch), {}, "evidence-fr22-172-realwork.json");
        const doc = fr20LooseDoc(result);
        const rwFind = (key: string, role: string): Row => oneRow(doc, (r) => r.area === "real_work" && r.role_type === role && rowKey(r) === key, `EV-172 ${key}`);
        for (const want of producerWants) {
          fr22Attempt(failures, want.key, () => {
            const row = rwFind(want.key, "build");
            expect(row.counted, `EV-172 ${want.key}: counted`).toBe(false);
            expect(rowReason(row), `EV-172 ${want.key}: reason`).toBe(want.reason);
            for (const field of want.nulls) expect(row[field] ?? null, `EV-172 ${want.key}: ${field} publishes null`).toBeNull();
            for (const [field, value] of Object.entries(want.finite ?? {})) expect(row[field], `EV-172 ${want.key}: ${field} keeps its finite value`).toBe(value);
          });
        }
        for (const want of checkerWants) {
          fr22Attempt(failures, want.key, () => {
            const row = rwFind(want.key, "acceptance");
            expect(row.counted, `EV-172 ${want.key}: counted`).toBe(false);
            expect(rowReason(row), `EV-172 ${want.key}: reason`).toBe(want.reason);
            for (const field of want.nulls) expect(row[field] ?? null, `EV-172 ${want.key}: ${field} publishes null`).toBeNull();
            expect("pass_rate" in row, `EV-172 ${want.key}: a checker row publishes no pass_rate field`).toBe(false);
            for (const [field, value] of Object.entries(want.finite ?? {})) expect(row[field], `EV-172 ${want.key}: ${field} keeps its finite value`).toBe(value);
          });
        }
        fr22Attempt(failures, "EV-172 P-control", () => {
          const row = rwFind("fr22-p-control", "build");
          expect(row.counted, "EV-172 P-control: counted").toBe(true);
          expect(row.tasks, "EV-172 P-control: tasks").toBe(6);
          expect(row.known, "EV-172 P-control: known").toBe(6);
          expect(row.accepted, "EV-172 P-control: accepted").toBe(6);
          expect(row.first_round_accepted, "EV-172 P-control: first_round_accepted").toBe(6);
          expect(row.rework_rounds, "EV-172 P-control: rework_rounds").toBe(0);
          expect(row.gate_runs, "EV-172 P-control: gate_runs").toBe(3);
          expect(row.escapes, "EV-172 P-control: escapes").toBe(0);
          expect(row.provider_errors, "EV-172 P-control: provider_errors").toBe(0);
        });
        fr22Attempt(failures, "EV-172 C-control", () => {
          const row = rwFind("fr22-c-control", "acceptance");
          expect(row.counted, "EV-172 C-control: counted").toBe(true);
          expect(row.known, "EV-172 C-control: known").toBe(6);
          expect(row.gate_runs, "EV-172 C-control: gate_runs").toBe(6);
          expect("pass_rate" in row, "EV-172 C-control: a checker row publishes no pass_rate field").toBe(false);
          expect(row.tasks ?? null, "EV-172 C-control: tasks publishes null").toBeNull();
          expect(row.accepted ?? null, "EV-172 C-control: accepted publishes null").toBeNull();
        });
        fr20AssertStrictJson(result.out, "EV-172 real-work");
      });
      fr22Finish(failures, "EV-172");
    });
  });
  // EV-173 falsified by: a #default or unknown suffix taken as a named effort, or a suffix beating a giving record (S3 table; F6 reproducer).
  it("EV-173 S3 effort source table over suffix kinds and record kinds", async () => {
    await check("EV-173 S3 effort source", () => {
      const failures: string[] = [];
      const NAMED_RUN = "fr13-effortall-r1";
      const DEFAULT_RUN = "fr13-silent-r1";
      const NOIDENT_RUN = "fr14-noident-r1";
      const NOVAR_RUN = "fr14-novar-r1";
      interface S3Row { name: string; suffix: string; runId: string; effort: string }
      const rows: S3Row[] = [
        { name: "R-S3-namedT-recordNamed", suffix: "#high", runId: NAMED_RUN, effort: "medium" },
        { name: "R-S3-namedT-recordDefault", suffix: "#high", runId: DEFAULT_RUN, effort: "default" },
        { name: "R-S3-namedT-recordMissing", suffix: "#high", runId: NOIDENT_RUN, effort: "high" },
        { name: "R-S3-namedMedium-missing", suffix: "#medium", runId: "fr22-s3-norec-r1", effort: "medium" },
        { name: "R-S3-namedLow-missing", suffix: "#low", runId: "fr22-s3-norec-r1", effort: "low" },
        { name: "R-S3-namedXhigh-missing", suffix: "#xhigh", runId: "fr22-s3-norec-r1", effort: "xhigh" },
        { name: "R-S3-default-recordNamed", suffix: "#default", runId: NAMED_RUN, effort: "medium" },
        { name: "R-S3-default-recordDefault", suffix: "#default", runId: DEFAULT_RUN, effort: "default" },
        { name: "R-S3-default-recordMissing-F6", suffix: "#default", runId: NOIDENT_RUN, effort: "unrecorded" },
        { name: "R-S3-unknown-recordNamed", suffix: "#thinking", runId: NAMED_RUN, effort: "medium" },
        { name: "R-S3-unknown-recordDefault", suffix: "#thinking", runId: DEFAULT_RUN, effort: "default" },
        { name: "R-S3-unknown-recordMissing", suffix: "#thinking", runId: NOIDENT_RUN, effort: "unrecorded" },
        { name: "R-S3-none-recordNamed", suffix: "", runId: NAMED_RUN, effort: "medium" },
        { name: "R-S3-none-recordDefault", suffix: "", runId: DEFAULT_RUN, effort: "default" },
        { name: "R-S3-none-recordMissing", suffix: "", runId: NOIDENT_RUN, effort: "unrecorded" },
        { name: "R-S3-missing-novar", suffix: "#high", runId: NOVAR_RUN, effort: "high" },
        { name: "R-S3-missing-nofolder", suffix: "#high", runId: "fr22-s3-norec-r1", effort: "high" },
      ];
      const entries = rows.map((row) => {
        const key = `fr22-${row.name.toLowerCase()}`;
        return fr21BenchEntry(key, `opencode-go/${key}${row.suffix}`, [row.runId], [80], 2);
      });
      const scratch = makeScratch({ overrides: { "docs/assets/data/benchmark.json": { schema: 1, models: entries } } });
      const doc = runFr13(scratch, [], "evidence-fr22-173.json").doc;
      for (const row of rows) {
        const key = `fr22-${row.name.toLowerCase()}`;
        fr22Attempt(failures, row.name, () => {
          const found = fr22BenchRow(doc, key, "build", `EV-173 ${row.name}`);
          expect(found.effort, `EV-173 ${row.name}: effort`).toBe(row.effort);
          expect(found.counted, `EV-173 ${row.name}: counted`).toBe(true);
          expect(found.not_counted_reason ?? null, `EV-173 ${row.name}: reason`).toBeNull();
        });
      }
      fr22Finish(failures, "EV-173");
    });
  });

  // EV-174 falsified by: one run id published twice, a plain score kept over a regrade, or a regrade winning over withdrawn (S4 table; adversarial F1).
  it("EV-174 S4 regrade shapes publish one run per run id", async () => {
    await check("EV-174 S4 regrade shapes", () => {
      const failures: string[] = [];
      const entry = (key: string, runIds: string[], totals: unknown[], regraded: boolean, rev = 2): Json => {
        const aggregates = fr21Aggregates(totals.map((t) => (typeof t === "number" && Number.isFinite(t) ? t : 0)));
        return {
          id: key,
          name: key,
          provider_model: `opencode-go/${key}#high`,
          score: { total: typeof totals[0] === "number" ? totals[0] : 80 },
          usage: { input: 1000, output: 2000, cacheRead: 3000, cacheWrite: 400 },
          ranked: true,
          trust: { rankable: true },
          fixture_revision: rev,
          sources: { agent: `runs/${runIds[0]}`, regrade: regraded ? "runs/regrade-fr22" : `runs/${runIds[0]}` },
          repeats: { n: runIds.length, runs: [...runIds], totals: [...totals], median: aggregates.median, worst: aggregates.worst },
        };
      };
      interface S4Want { name: string; runs: Array<{ run_id: string; score: number | null; state: string }>; n: number; worst: number | null; median: number | null; counted: boolean; reason?: string | null }
      const runOne = (name: string, models: Json[], wantBatch: S4Want, prevDoc?: Json): void => {
        fr22Attempt(failures, name, () => {
          const key = `fr22-${name.toLowerCase()}`;
          const scratch = makeScratch({ overrideText: { "docs/assets/data/benchmark.json": fr22Text({ schema: 1, models }) } });
          const args = prevDoc ? ["--previous", (() => { const p = join(scratch.inputs, `prev-fr22-${name.toLowerCase()}.json`); writeJson(p, prevDoc); return p; })()] : [];
          const doc = runFr13(scratch, args, `evidence-fr22-174-${name.toLowerCase()}.json`).doc;
          const found = fr22BenchRow(doc, key, "build", `EV-174 ${name}`);
          const got = ((found.runs as Json[]) ?? []).map((r) => ({ run_id: String(r.run_id), score: r.score ?? null, state: String(r.state) }));
          expect(got, `EV-174 ${name}: published runs`).toEqual(wantBatch.runs);
          expect(found.n, `EV-174 ${name}: n`).toBe(wantBatch.n);
          expect(found.worst ?? null, `EV-174 ${name}: worst`).toBe(wantBatch.worst);
          expect(found.median ?? null, `EV-174 ${name}: median`).toBe(wantBatch.median);
          expect(found.counted, `EV-174 ${name}: counted`).toBe(wantBatch.counted);
          if (wantBatch.reason !== undefined) expect(rowReason(found) || null, `EV-174 ${name}: reason`).toBe(wantBatch.reason);
        });
      };
      const k = (name: string): string => `fr22-${name.toLowerCase()}`;
      runOne("R-S4-1", [entry(k("R-S4-1"), ["fr22-s4-r1"], [20], false)], { name: "R-S4-1", runs: [{ run_id: "fr22-s4-r1", score: 20, state: "counted" }], n: 1, worst: 20, median: 20, counted: true, reason: null });
      runOne("R-S4-2", [entry(k("R-S4-2"), ["fr22-s4-r1"], [90], true)], { name: "R-S4-2", runs: [{ run_id: "fr22-s4-r1", score: 90, state: "regraded" }], n: 1, worst: 90, median: 90, counted: true, reason: null });
      runOne("R-S4-3", [entry(k("R-S4-3"), ["fr22-s4-r1", "fr22-s4-r1"], [20, 90], true)], { name: "R-S4-3", runs: [{ run_id: "fr22-s4-r1", score: 90, state: "regraded" }], n: 1, worst: 90, median: 90, counted: true, reason: null });
      runOne("ADV-F1a-one-entry-duplicate", [entry(k("ADV-F1a-one-entry-duplicate"), ["fr22-s4-r1", "fr22-s4-r1"], [20, 90], true)], { name: "ADV-F1a", runs: [{ run_id: "fr22-s4-r1", score: 90, state: "regraded" }], n: 1, worst: 90, median: 90, counted: true, reason: null });
      runOne("R-S4-3last-last-regraded-wins", [entry(k("R-S4-3last-last-regraded-wins"), ["fr22-s4-r1", "fr22-s4-r1", "fr22-s4-r1"], [20, 90, 70], true)], { name: "R-S4-3last", runs: [{ run_id: "fr22-s4-r1", score: 70, state: "regraded" }], n: 1, worst: 70, median: 70, counted: true, reason: null });
      runOne("R-S4-4", [entry(k("R-S4-4"), ["fr22-s4-r1", "fr22-s4-r1"], [20, 90], false)], { name: "R-S4-4", runs: [{ run_id: "fr22-s4-r1", score: 20, state: "counted" }], n: 1, worst: 20, median: 20, counted: true, reason: null });
      runOne("R-S4-5", [entry(k("R-S4-5"), ["fr22-s4-r1"], [20], false), entry(k("R-S4-5"), ["fr22-s4-r1"], [90], true)], { name: "R-S4-5", runs: [{ run_id: "fr22-s4-r1", score: 90, state: "regraded" }], n: 1, worst: 90, median: 90, counted: true, reason: null });
      runOne("ADV-F1b-two-entries", [entry(k("ADV-F1b-two-entries"), ["fr22-s4-r1"], [20], false), entry(k("ADV-F1b-two-entries"), ["fr22-s4-r1"], [90], true)], { name: "ADV-F1b", runs: [{ run_id: "fr22-s4-r1", score: 90, state: "regraded" }], n: 1, worst: 90, median: 90, counted: true, reason: null });
      runOne("R-S4-6", [entry(k("R-S4-6"), ["fr22-s4-r1"], [90], true), entry(k("R-S4-6"), ["fr22-s4-r1"], [20], false)], { name: "R-S4-6", runs: [{ run_id: "fr22-s4-r1", score: 90, state: "regraded" }], n: 1, worst: 90, median: 90, counted: true, reason: null });
      runOne("R-S4-7", [entry(k("R-S4-7"), ["fr22-s4-a"], [20], false), entry(k("R-S4-7"), ["fr22-s4-b"], [90], true)], { name: "R-S4-7", runs: [{ run_id: "fr22-s4-a", score: 20, state: "counted" }, { run_id: "fr22-s4-b", score: 90, state: "regraded" }], n: 2, worst: 20, median: 55, counted: true, reason: null });
      runOne("R-S4-8", [entry(k("R-S4-8"), ["fr22-s4-r1"], [20], false), entry(k("R-S4-8"), ["fr22-s4-r1"], [20], true)], { name: "R-S4-8", runs: [{ run_id: "fr22-s4-r1", score: 20, state: "regraded" }], n: 1, worst: 20, median: 20, counted: true, reason: null });
      const wdKey = k("R-S4-9");
      const wdPrev = {
        schema: "bench-evidence/1", revision: 9, published_at: "2026-12-08T05:30:00Z", bench_commit: "9".repeat(40),
        suites: [], requests: [], ratings: [],
        rows: [{
          model: { key: wdKey, canonical_id: null, family: null }, effort: "high", role_type: "build", area: "batch",
          suite: { id: "build", revision: 2 }, evidence_date: null, routes: [`opencode-go/${wdKey}#high`],
          counted: true, not_counted_reason: null,
          runs: [{ run_id: "fr22-s4-r1", date: null, score: 90, state: "withdrawn", tokens: null }],
          n: 1, worst: 90, median: 90, tokens: null,
        }],
      };
      runOne("R-S4-9", [entry(wdKey, ["fr22-s4-r1"], [90], true)], { name: "R-S4-9", runs: [{ run_id: "fr22-s4-r1", score: 90, state: "withdrawn" }], n: 0, worst: null, median: null, counted: false, reason: "all runs withdrawn" }, wdPrev);
      runOne("R-S4-9b-oldrev-beats-regrade", [entry(k("R-S4-9b-oldrev-beats-regrade"), ["fr22-s4-r1"], [90], true, 1)], { name: "R-S4-9b", runs: [{ run_id: "fr22-s4-r1", score: 90, state: "withdrawn" }], n: 0, worst: null, median: null, counted: false, reason: "all runs withdrawn" });
      runOne("R-S4-10", [entry(k("R-S4-10"), ["fr22-s4-r1", "fr22-s4-r1"], [20, FR20_NAN], true)], { name: "R-S4-10", runs: [{ run_id: "fr22-s4-r1", score: null, state: "regraded" }], n: 0, worst: null, median: null, counted: false, reason: "non-finite score" });
      fr22Finish(failures, "EV-174");
    });
  });
  // EV-175 falsified by: a sibling or provider-qualified key scored on a last-segment match (S5 table; adversarial F2).
  it("EV-175 S5 request matching on the full model key", async () => {
    await check("EV-175 S5 request matching", () => {
      const failures: string[] = [];
      const NEXT_ROUTINE = "2027-01-16";
      const routeA = "opencode-go/family-a/sibling#high";
      const routeB = "opencode-go/family-b/sibling#high";
      const reviewEntry = (route: string, date: string): Json => fr17Route(route, "complete", [
        fr17Pass(route, 1, "complete", date, 90),
        fr17Pass(route, 2, "provisional", date, 80),
        fr17Pass(route, 3, "provisional", date, 70),
      ]);
      // FR-24 U2 fixture input: list both routed Go bases so counted rows stay counted.
      // Bare entries keep canonical_id and family null, as the omitted bases did.
      const fr22S5Catalog = (scratch: Scratch): string => {
        const base = readJson(catalogArg());
        const path = join(scratch.inputs, "catalog-fr22-s5.json");
        writeJson(path, { object: "list", data: [...(base.data as Json[]), { id: "opencode-go/family-a/sibling" }, { id: "opencode-go/family-b/sibling" }] });
        return path;
      };
      interface S5Row { name: string; request: Json; routed: string[]; reviews: Json[]; state: string; date: string | null; reason?: string }
      const rows: S5Row[] = [
        { name: "R-S5-1", request: { id: "fr22-s5-1", model_key: "family-a/sibling", effort: "high", role_type: "review", requested_at: "2026-12-01" }, routed: [routeA, routeB], reviews: [reviewEntry(routeA, "2026-12-05")], state: "scored", date: "2026-12-05" },
        { name: "R-S5-2", request: { id: "fr22-s5-2", model_key: "family-a/sibling", effort: "high", role_type: "review", requested_at: "2026-12-01" }, routed: [routeA, routeB], reviews: [], state: "scheduled", date: NEXT_ROUTINE },
        { name: "R-S5-3", request: { id: "fr22-s5-3", model_key: "family-a/sibling", effort: "high", role_type: "review", requested_at: "2026-12-01" }, routed: [routeA, routeB], reviews: [reviewEntry(routeA, "2026-12-01")], state: "scheduled", date: NEXT_ROUTINE },
        { name: "R-S5-4", request: { id: "fr22-s5-4", model_key: "family-b/sibling", effort: "high", role_type: "review", requested_at: "2026-12-01" }, routed: [routeA, routeB], reviews: [reviewEntry(routeA, "2026-12-05")], state: "scheduled", date: NEXT_ROUTINE },
        { name: "R-S5-5", request: { id: "fr22-s5-5", model_key: "sibling", effort: "high", role_type: "review", requested_at: "2026-12-01" }, routed: [routeA, routeB], reviews: [reviewEntry(routeA, "2026-12-05")], state: "skipped", date: null, reason: "unknown model key" },
        { name: "R-S5-6", request: { id: "fr22-s5-6", model_key: "opencode-go/family-a/sibling", effort: "high", role_type: "review", requested_at: "2026-12-01" }, routed: [routeA, routeB], reviews: [reviewEntry(routeA, "2026-12-05")], state: "skipped", date: null, reason: "unknown model key" },
        { name: "R-S5-7", request: { id: "fr22-s5-7", model_key: "family-a/sibling", effort: "medium", role_type: "review", requested_at: "2026-12-01" }, routed: [routeA, routeB], reviews: [reviewEntry(routeA, "2026-12-05")], state: "scheduled", date: NEXT_ROUTINE },
        { name: "R-S5-8", request: { id: "fr22-s5-8", model_key: "family-a/sibling", effort: "high", role_type: "build", requested_at: "2026-12-01" }, routed: [routeA, routeB], reviews: [reviewEntry(routeA, "2026-12-05")], state: "scheduled", date: NEXT_ROUTINE },
      ];
      for (const row of rows) {
        fr22Attempt(failures, row.name, () => {
          const scratch = makeScratch({
            homeRoutesRoutes: row.routed,
            overrides: { "docs/assets/data/review.json": { set_id: "fixture-fr22", passes: row.reviews.flatMap((r) => (r.passes as Json[]) ?? []), routes: row.reviews } },
          });
          const reqPath = join(scratch.inputs, `requests-${row.name.toLowerCase()}.json`);
          writeJson(reqPath, [row.request]);
          const doc = expectGood(runExporter(scratch, [
            "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
            "--catalog", fr22S5Catalog(scratch), "--requests", reqPath,
          ], {}, `evidence-fr22-175-${row.name.toLowerCase()}.json`), `EV-175 ${row.name} run`);
          const answers = doc.requests as Json[];
          expect(answers.length, `EV-175 ${row.name}: one answer`).toBe(1);
          const answer = answers[0];
          expect(answer.state, `EV-175 ${row.name}: state`).toBe(row.state);
          expect(answer.date ?? null, `EV-175 ${row.name}: date`).toBe(row.date);
          if (row.reason) expect(answer.reason, `EV-175 ${row.name}: reason`).toBe(row.reason);
        });
      }
      fr22Attempt(failures, "ADV-F2-replay", () => {
        const scratch = makeScratch({
          homeRoutesRoutes: [routeA, routeB],
          overrides: { "docs/assets/data/review.json": { set_id: "fixture-fr22", passes: (reviewEntry(routeA, "2026-12-05").passes as Json[]), routes: [reviewEntry(routeA, "2026-12-05")] } },
        });
        const reqPath = join(scratch.inputs, "requests-adv-f2.json");
        writeJson(reqPath, [
          { id: "family-a/sibling", model_key: "family-a/sibling", effort: "high", role_type: "review", requested_at: "2026-12-01" },
          { id: "family-b/sibling", model_key: "family-b/sibling", effort: "high", role_type: "review", requested_at: "2026-12-01" },
        ]);
        const doc = expectGood(runExporter(scratch, [
          "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
          "--catalog", fr22S5Catalog(scratch), "--requests", reqPath,
        ], {}, "evidence-fr22-175-adv-f2.json"), "EV-175 ADV-F2 run");
        const byId = Object.fromEntries((doc.requests as Json[]).map((a) => [String(a.id), a]));
        expect(byId["family-a/sibling"]?.state, "EV-175 ADV-F2: family-a scored").toBe("scored");
        expect(byId["family-b/sibling"]?.state, "EV-175 ADV-F2: family-b must not score on the sibling row").toBe("scheduled");
        const gap = findRows(doc, (r) => rowKey(r) === "family-b/sibling" && r.role_type === "review");
        expect(gap.length, "EV-175 ADV-F2: one family-b review cell").toBe(1);
        expect(rowReason(gap[0]), "EV-175 ADV-F2: family-b cell reason").toBe("no evidence");
      });
      fr22Finish(failures, "EV-175");
    });
  });

  // EV-176 falsified by: a second canonical id under one key getting no coverage cell (S6 table; adversarial F3).
  it("EV-176 S6 coverage identity on model key, canonical id and role type", async () => {
    await check("EV-176 S6 coverage identity", () => {
      const failures: string[] = [];
      const roles = ["build", "tests", "review", "acceptance", "record", "strategy"];
      const emptySources = {
        "docs/assets/data/benchmark.json": { schema: 1, models: [] },
        "docs/assets/data/tracks.json": { tracks: {} },
        "docs/assets/data/real-work.json": { schema: "model-guide-real-work/2", source: { read_date: "2026-12-01", export_date: "2026-12-05" }, producer: [], checker: [] },
      };
      const runS6 = (label: string, routed: string[], catalog: Json, reviews: Json[], prevDoc?: Json): Json => {
        const scratch = makeScratch({
          homeRoutesRoutes: routed,
          overrides: { ...emptySources, "docs/assets/data/review.json": { set_id: "fixture-fr22-s6", passes: reviews.flatMap((r) => (r.passes as Json[]) ?? []), routes: reviews } },
        });
        const catPath = join(scratch.inputs, `catalog-${label}.json`);
        writeJson(catPath, catalog);
        const extra = ["--catalog", catPath];
        if (prevDoc) {
          const prevPath = join(scratch.inputs, `prev-${label}.json`);
          writeJson(prevPath, prevDoc);
          extra.push("--previous", prevPath);
        }
        const result = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, ...extra], {}, `evidence-fr22-176-${label}.json`);
        return expectGood(result, `EV-176 ${label} run`);
      };
      const noEvidenceShape = (row: Row, label: string): void => {
        expect(row.effort, `${label}: effort`).toBe("unrecorded");
        expect(row.area, `${label}: area`).toBe("batch");
        expect(row.suite ?? null, `${label}: suite`).toBeNull();
        expect(rowRoutes(row), `${label}: routes`).toEqual([]);
        expect(row.evidence_date ?? null, `${label}: evidence_date`).toBeNull();
        expect(row.counted, `${label}: counted`).toBe(false);
        expect(rowReason(row), `${label}: reason`).toBe("no evidence");
      };
      const cellsOf = (doc: Json, key: string): Row[] => findRows(doc, (r) => rowKey(r) === key);
      fr22Attempt(failures, "R-S6-1", () => {
        const doc = runS6("r-s6-1", ["provider-a/solo#high"], { object: "list", data: [] }, []);
        const cells = cellsOf(doc, "solo");
        expect(cells.length, "EV-176 R-S6-1: six cells").toBe(6);
        expect([...new Set(cells.map((r) => r.role_type))].sort(), "EV-176 R-S6-1: one cell per role").toEqual([...roles].sort());
        for (const cell of cells) noEvidenceShape(cell, `EV-176 R-S6-1 ${String(cell.role_type)}`);
      });
      const catalogAB = { object: "list", data: [
        { id: "provider-a/same", canonical_id: "lab/a", family: "Same" },
        { id: "provider-b/same", canonical_id: "lab/b", family: "Same" },
      ] };
      fr22Attempt(failures, "R-S6-2", () => {
        const doc = runS6("r-s6-2", ["provider-a/same#high", "provider-b/same#high"], catalogAB, []);
        const cells = cellsOf(doc, "same");
        expect(cells.length, "EV-176 R-S6-2: twelve cells over six roles").toBe(12);
        for (const canonical of ["lab/a", "lab/b"]) {
          for (const role of roles) {
            const hits = cells.filter((r) => r.model?.canonical_id === canonical && r.role_type === role);
            expect(hits.length, `EV-176 R-S6-2: one cell ${canonical}/${role}`).toBe(1);
            noEvidenceShape(hits[0], `EV-176 R-S6-2 ${canonical}/${role}`);
          }
        }
      });
      fr22Attempt(failures, "R-S6-3", () => {
        const catalog = { object: "list", data: [
          { id: "provider-a/same", canonical_id: "lab/a", family: "Same" },
          { id: "provider-b/same", canonical_id: "lab/a", family: "Same" },
        ] };
        const doc = runS6("r-s6-3", ["provider-a/same#high", "provider-b/same#high"], catalog, []);
        const cells = cellsOf(doc, "same");
        expect(cells.length, "EV-176 R-S6-3: six cells").toBe(6);
        expect(new Set(cells.map((r) => r.model?.canonical_id)).size, "EV-176 R-S6-3: one canonical identity").toBe(1);
        expect(cells[0].model.canonical_id, "EV-176 R-S6-3: canonical id").toBe("lab/a");
      });
      fr22Attempt(failures, "R-S6-4", () => {
        const catalog = { object: "list", data: [{ id: "provider-a/same", canonical_id: "lab/b", family: "Same" }] };
        const prevDoc = {
          schema: "bench-evidence/1", revision: 9, published_at: "2026-12-08T05:30:00Z", bench_commit: "9".repeat(40),
          suites: [], requests: [], ratings: [],
          rows: [{
            model: { key: "same", canonical_id: "lab/a", family: "Same" }, effort: "unrecorded", role_type: "build", area: "batch",
            suite: null, evidence_date: null, routes: ["provider-a/same#high"], counted: false, not_counted_reason: "no evidence",
            runs: [], n: 0, worst: null, median: null, tokens: null,
          }],
        };
        const doc = runS6("r-s6-4", ["provider-a/same#high"], catalog, [], prevDoc);
        const cells = cellsOf(doc, "same");
        expect(cells.length, "EV-176 R-S6-4: six cells").toBe(6);
        expect(new Set(cells.map((r) => r.model?.canonical_id)), "EV-176 R-S6-4: current catalog wins over stored id").toEqual(new Set(["lab/b"]));
      });
      fr22Attempt(failures, "R-S6-5-ADV-F3", () => {
        const routeA = "provider-a/same#high";
        const reviews = [fr17Route(routeA, "complete", [
          fr17Pass(routeA, 1, "complete", "2026-12-05", 90),
          fr17Pass(routeA, 2, "provisional", "2026-12-05", 80),
          fr17Pass(routeA, 3, "provisional", "2026-12-05", 70),
        ])];
        const doc = runS6("r-s6-5", ["provider-a/same#high", "provider-b/same#high"], catalogAB, reviews);
        const cells = cellsOf(doc, "same");
        const wanted = new Set<string>();
        for (const canonical of ["lab/a", "lab/b"]) for (const role of roles) wanted.add(`${canonical}|${role}`);
        const actual = new Set(cells.map((r) => `${String(r.model?.canonical_id)}|${String(r.role_type)}`));
        expect(actual, "EV-176 R-S6-5 ADV-F3: twelve canonical coverage cells").toEqual(wanted);
        const labBReview = cells.filter((r) => r.model?.canonical_id === "lab/b" && r.role_type === "review");
        expect(labBReview.length, "EV-176 R-S6-5: one lab/b review cell").toBe(1);
        noEvidenceShape(labBReview[0], "EV-176 R-S6-5 lab/b review");
        const labAReview = cells.filter((r) => r.model?.canonical_id === "lab/a" && r.role_type === "review" && rowSuiteId(r) === "review");
        expect(labAReview.length, "EV-176 R-S6-5: one counted lab/a review row").toBe(1);
        expect(labAReview[0].counted, "EV-176 R-S6-5: lab/a review row counts").toBe(true);
      });
      fr22Finish(failures, "EV-176");
    });
  });
  // EV-177 falsified by: a legacy and an outcome row on one identity merging, or either row disappearing (S7 table; adversarial F4). EV-127 keeps its legacy tests pin.
  it("EV-177 S7 legacy and outcome rows on one identity never merge", async () => {
    await check("EV-177 S7 legacy outcome identity", () => {
      const failures: string[] = [];
      const TOKENS_NOTE_TEXT = "real-work source has no four-class producer-round split";
      const runCase = (label: string, opts: { producer?: Json[]; checker?: Json[]; runs?: OutcomeRunInput[]; catalog?: Json; routed?: string[]; useFixtureRealWork?: boolean }): Json => {
        const scratch = makeScratch({
          ...(opts.routed ? { homeRoutesRoutes: opts.routed } : {}),
          overrides: opts.useFixtureRealWork ? {} : {
            "docs/assets/data/real-work.json": {
              schema: "model-guide-real-work/2",
              source: { read_date: "2026-12-01", export_date: "2026-12-05" },
              producer: opts.producer ?? [],
              checker: opts.checker ?? [],
            },
          },
        });
        const args = ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head];
        if (opts.catalog) {
          const catPath = join(scratch.inputs, `catalog-${label}.json`);
          writeJson(catPath, opts.catalog);
          args.push("--catalog", catPath);
        } else {
          args.push("--catalog", catalogArg());
        }
        if (opts.runs) {
          const dbPath = join(scratch.inputs, `outcomes-${label}.sqlite`);
          buildOutcomesDb(dbPath, opts.runs);
          args.push("--outcomes-db", dbPath);
        }
        const result = runExporter(scratch, args, {}, `evidence-fr22-177-${label}.json`);
        return expectGood(result, `EV-177 ${label} run`);
      };
      const legacyProducer = (model: string, routes: string[], roles: string[], tasks = 6): Json => {
        const p = fr17Producer(model, routes, tasks);
        p.roles = roles;
        return p;
      };
      const rwRows = (doc: Json, key: string, role: string): Row[] => findRows(doc, (r) => r.area === "real_work" && rowKey(r) === key && r.role_type === role);
      const redRuns = (route: string, count: number, date = "2026-12-02"): OutcomeRunInput[] => decidedRuns(1, "red", route, count, 0, date);

      fr22Attempt(failures, "EV-127-pin", () => {
        const doc = runCase("ev127pin", { useFixtureRealWork: true, runs: decidedRuns(1, "red", "prov/fr15-role-red#high", 6, 4, "2026-12-02") });
        const betaTests = rwRows(doc, "beta-2", "tests").filter((r) => !("decided" in r));
        expect(betaTests.some((r) => r.tasks === 6), "EV-177 EV-127-pin: the legacy beta-2 tests row keeps its pin with no colliding outcome row").toBe(true);
      });
      fr22Attempt(failures, "R-S7-1", () => {
        const doc = runCase("r-s7-1", { producer: [legacyProducer("prov/fr22-s7-1", ["prov/fr22-s7-1#high"], ["red"])] });
        const rows = rwRows(doc, "fr22-s7-1", "tests");
        expect(rows.length, "EV-177 R-S7-1: legacy row only").toBe(1);
        expect(rows[0].counted, "EV-177 R-S7-1: own counted value").toBe(true);
        expect("decided" in rows[0], "EV-177 R-S7-1: no decided field").toBe(false);
        expect(rows[0].tokens ?? null, "EV-177 R-S7-1: tokens").toBeNull();
        expect(rows[0].tokens_note, "EV-177 R-S7-1: tokens note").toBe(TOKENS_NOTE_TEXT);
      });
      fr22Attempt(failures, "R-S7-2", () => {
        const doc = runCase("r-s7-2", { runs: redRuns("prov/fr22-s7-2#high", 10) });
        const rows = rwRows(doc, "fr22-s7-2", "tests");
        expect(rows.length, "EV-177 R-S7-2: outcome row only").toBe(1);
        expect(rows[0].decided, "EV-177 R-S7-2: decided").toBe(10);
        expect(rows[0].counted, "EV-177 R-S7-2: own counted value").toBe(true);
        expect("tasks" in rows[0], "EV-177 R-S7-2: no tasks field").toBe(false);
      });
      fr22Attempt(failures, "R-S7-3", () => {
        const catalog = { object: "list", data: [
          { id: "prov-a/fr22-s7-3", canonical_id: "lab/a", family: "S7" },
          { id: "prov-b/fr22-s7-3", canonical_id: "lab/b", family: "S7" },
        ] };
        const doc = runCase("r-s7-3", {
          producer: [legacyProducer("prov-a/fr22-s7-3", ["prov-a/fr22-s7-3#high"], ["red"])],
          runs: redRuns("prov-b/fr22-s7-3#high", 10),
          catalog,
        });
        const rows = rwRows(doc, "fr22-s7-3", "tests");
        expect(rows.length, "EV-177 R-S7-3: canonical differs gives two rows").toBe(2);
        const legacy = rows.find((r) => !("decided" in r));
        const outcome = rows.find((r) => "decided" in r);
        expect(legacy?.model?.canonical_id, "EV-177 R-S7-3: legacy canonical").toBe("lab/a");
        expect(outcome?.model?.canonical_id, "EV-177 R-S7-3: outcome canonical").toBe("lab/b");
        expect(legacy?.counted, "EV-177 R-S7-3: legacy own counted").toBe(true);
        expect(outcome?.counted, "EV-177 R-S7-3: outcome own counted").toBe(true);
      });
      fr22Attempt(failures, "R-S7-4", () => {
        const doc = runCase("r-s7-4", {
          producer: [legacyProducer("prov/fr22-s7-4", ["prov/fr22-s7-4#high"], ["red"])],
          runs: redRuns("prov/fr22-s7-4#low", 10),
          catalog: { object: "list", data: [] },
        });
        const rows = rwRows(doc, "fr22-s7-4", "tests");
        expect(rows.length, "EV-177 R-S7-4: effort differs gives two rows").toBe(2);
        expect(rows.map((r) => r.effort).sort(), "EV-177 R-S7-4: efforts").toEqual(["high", "low"]);
        expect(rows.every((r) => r.counted === true), "EV-177 R-S7-4: each row keeps its own counted value").toBe(true);
      });
      fr22Attempt(failures, "R-S7-5", () => {
        const doc = runCase("r-s7-5", {
          producer: [legacyProducer("prov/fr22-s7-5", ["prov/fr22-s7-5#high"], ["red"])],
          runs: decidedRuns(1, "review-a", "prov/fr22-s7-5#high", 10, 0, "2026-12-02"),
          catalog: { object: "list", data: [] },
        });
        const rows = findRows(doc, (r) => r.area === "real_work" && rowKey(r) === "fr22-s7-5");
        expect(rows.length, "EV-177 R-S7-5: role differs gives two rows").toBe(2);
        expect(rows.map((r) => r.role_type).sort(), "EV-177 R-S7-5: roles").toEqual(["review", "tests"]);
        expect(rows.every((r) => r.counted === true), "EV-177 R-S7-5: each row keeps its own counted value").toBe(true);
      });
      fr22Attempt(failures, "R-S7-6", () => {
        const doc = runCase("r-s7-6", {
          producer: [legacyProducer("prov/fr22-s7-6", ["prov/fr22-s7-6#high"], ["red"])],
          runs: redRuns("prov/fr22-s7-6#high", 10),
          catalog: { object: "list", data: [] },
        });
        const rows = rwRows(doc, "fr22-s7-6", "tests");
        expect(rows.length, "EV-177 R-S7-6: full match gives two rows, neither disappears").toBe(2);
        const outcome = rows.find((r) => "decided" in r);
        const legacy = rows.find((r) => !("decided" in r));
        expect(outcome?.decided, "EV-177 R-S7-6: outcome decided").toBe(10);
        expect(outcome?.counted, "EV-177 R-S7-6: outcome keeps its counted value").toBe(true);
        expect(outcome?.evidence_date, "EV-177 R-S7-6: outcome evidence date").toBe("2026-12-02");
        expect(legacy?.counted, "EV-177 R-S7-6: legacy counted false").toBe(false);
        expect(rowReason(legacy!), "EV-177 R-S7-6: legacy reason").toBe("duplicate identity: outcome row published");
        expect(legacy?.tasks, "EV-177 R-S7-6: legacy tasks kept").toBe(6);
        expect(legacy?.known, "EV-177 R-S7-6: legacy known kept").toBe(6);
        expect(legacy?.accepted, "EV-177 R-S7-6: legacy accepted kept").toBe(6);
        expect(legacy?.gate_runs, "EV-177 R-S7-6: legacy gate_runs kept").toBe(3);
        expect(legacy?.tokens ?? null, "EV-177 R-S7-6: legacy tokens kept").toBeNull();
        expect(legacy?.tokens_note, "EV-177 R-S7-6: legacy tokens note kept").toBe(TOKENS_NOTE_TEXT);
        expect(legacy?.evidence_date, "EV-177 R-S7-6: legacy evidence date kept").toBe("2026-12-05");
        expect(legacy?.window, "EV-177 R-S7-6: legacy window kept").toEqual({ from: "2026-12-01", to: "2026-12-05" });
      });
      fr22Attempt(failures, "ADV-F4-replay", () => {
        const doc = runCase("adv-f4", { useFixtureRealWork: true, runs: redRuns("opencode-go/beta-2", 10) });
        const rows = rwRows(doc, "beta-2", "tests");
        expect(rows.length, "EV-177 ADV-F4: legacy and outcome rows both publish").toBe(2);
        const outcome = rows.find((r) => "decided" in r);
        const legacy = rows.find((r) => !("decided" in r));
        expect(outcome?.decided, "EV-177 ADV-F4: outcome decided 10").toBe(10);
        expect(legacy?.counted, "EV-177 ADV-F4: legacy counted false").toBe(false);
        expect(rowReason(legacy!), "EV-177 ADV-F4: legacy reason").toBe("duplicate identity: outcome row published");
        expect(legacy?.tasks, "EV-177 ADV-F4: legacy tasks kept").toBe(6);
      });
      fr22Attempt(failures, "R-S7-7", () => {
        const legacy = legacyProducer("prov/fr22-s7-7", ["prov/fr22-s7-7#high"], ["red"], 6);
        legacy.accepted = 5;
        legacy.pass = 3;
        legacy.fail = 1;
        const doc = runCase("r-s7-7", {
          producer: [legacy],
          runs: redRuns("prov/fr22-s7-7#high", 10),
          catalog: { object: "list", data: [] },
        });
        const rows = rwRows(doc, "fr22-s7-7", "tests");
        expect(rows.length, "EV-177 R-S7-7: full match gives two rows").toBe(2);
        const legacyRow = rows.find((r) => !("decided" in r));
        expect(legacyRow?.counted, "EV-177 R-S7-7: legacy counted false").toBe(false);
        expect(rowReason(legacyRow!), "EV-177 R-S7-7: duplicate reason wins over the legacy count defect").toBe("duplicate identity: outcome row published");
        expect(legacyRow?.tasks, "EV-177 R-S7-7: legacy tasks kept").toBe(6);
        expect(legacyRow?.accepted, "EV-177 R-S7-7: legacy accepted kept").toBe(5);
        expect(legacyRow?.known, "EV-177 R-S7-7: legacy known kept").toBe(4);
      });
      fr22Attempt(failures, "R-S7-7b-duplicate-wins-over-floor", () => {
        const doc = runCase("r-s7-7b", {
          producer: [legacyProducer("prov/fr22-s7-7b", ["prov/fr22-s7-7b#high"], ["red"], 4)],
          runs: redRuns("prov/fr22-s7-7b#high", 10),
          catalog: { object: "list", data: [] },
        });
        const rows = rwRows(doc, "fr22-s7-7b", "tests");
        expect(rows.length, "EV-177 R-S7-7b: full match gives two rows").toBe(2);
        const legacyRow = rows.find((r) => !("decided" in r));
        expect(rowReason(legacyRow!), "EV-177 R-S7-7b: duplicate reason wins over the floor reason").toBe("duplicate identity: outcome row published");
        expect(legacyRow?.tasks, "EV-177 R-S7-7b: legacy tasks kept").toBe(4);
      });
      fr22Attempt(failures, "R-S7-8", () => {
        const doc = runCase("r-s7-8", {
          producer: [legacyProducer("prov/fr22-s7-8", ["prov/fr22-s7-8#high"], ["red"])],
          runs: decidedRuns(1, "red", "prov/fr22-s7-8#high", 9, 0, "2026-12-02"),
          catalog: { object: "list", data: [] },
        });
        const rows = rwRows(doc, "fr22-s7-8", "tests");
        expect(rows.length, "EV-177 R-S7-8: group under ten gives the legacy row only").toBe(1);
        expect(rows[0].counted, "EV-177 R-S7-8: legacy own counted value").toBe(true);
        expect("decided" in rows[0], "EV-177 R-S7-8: no outcome row").toBe(false);
      });
      fr22Finish(failures, "EV-177");
    });
  });

  // EV-178 falsified by: the literal date prefix used in place of the UTC date, or a bad started_at counted as decided (S8 table; adversarial F5).
  it("EV-178 S8 UTC dates from started_at instants", async () => {
    await check("EV-178 S8 UTC dates", () => {
      const failures: string[] = [];
      const runOf = (id: number, started: string | null, route: string): OutcomeRunInput => ({ id, started_at: started as unknown as string, role: "red", route, result: "pass" });
      const goodCases: Array<{ name: string; started: string; date: string }> = [
        { name: "R-S8-1", started: "2026-12-05T01:00:00Z", date: "2026-12-05" },
        { name: "R-S8-2", started: "2026-12-05T01:00:00+07:00", date: "2026-12-04" },
        { name: "R-S8-3", started: "2026-12-05T01:00:00-05:00", date: "2026-12-05" },
        { name: "R-S8-4", started: "2026-12-05T23:00:00-05:00", date: "2026-12-06" },
        { name: "R-S8-5", started: "2026-12-05T01:00:00+00:00", date: "2026-12-05" },
        { name: "R-S8-6", started: "2026-12-05T01:00:00", date: "2026-12-05" },
        { name: "R-S8-7", started: "2026-12-05", date: "2026-12-05" },
        { name: "R-S8-8", started: "2026-12-05T01:00:00.123+07:00", date: "2026-12-04" },
      ];
      const badCases: Array<{ name: string; started: string | null }> = [
        { name: "R-S8-9", started: null },
        { name: "R-S8-10", started: "" },
        { name: "R-S8-11", started: "not-a-date" },
        { name: "R-S8-12", started: "2026-13-40T01:00:00Z" },
      ];
      const runs: OutcomeRunInput[] = [];
      let nextId = 1;
      const take = (count: number, fn: (id: number) => OutcomeRunInput): void => {
        for (let i = 0; i < count; i += 1) {
          runs.push(fn(nextId));
          nextId += 1;
        }
      };
      for (const c of goodCases) {
        const route = `prov/fr22-${c.name.toLowerCase()}#high`;
        take(10, (id) => runOf(id, c.started, route));
      }
      for (const c of badCases) {
        const route = `prov/fr22-${c.name.toLowerCase()}#high`;
        take(10, (id) => runOf(id, "2026-12-05T12:00:00Z", route));
        take(1, (id) => runOf(id, c.started, route));
      }
      const windowRoute = "prov/fr22-s8-window#high";
      take(5, (id) => runOf(id, "2026-12-05T01:00:00+07:00", windowRoute));
      take(5, (id) => runOf(id, "2026-12-05T23:00:00-05:00", windowRoute));
      const underRoute = "prov/fr22-s8-under#high";
      take(9, (id) => runOf(id, "2026-12-05T12:00:00Z", underRoute));
      take(1, (id) => runOf(id, "not-a-date", underRoute));
      const { scratch, dbPath } = outcomesScratch(runs);
      const { result, doc } = runOutcomes(scratch, dbPath, [], {}, "EV-178 outcomes run");
      for (const c of goodCases) {
        const key = `fr22-${c.name.toLowerCase()}`;
        fr22Attempt(failures, c.name, () => {
          const row = decidedRow(doc, key, "tests", `EV-178 ${c.name}`);
          expect(row.decided, `EV-178 ${c.name}: decided`).toBe(10);
          expect(row.evidence_date, `EV-178 ${c.name}: UTC evidence_date for ${c.started}`).toBe(c.date);
          expect(row.window, `EV-178 ${c.name}: UTC window`).toEqual({ from: c.date, to: c.date });
        });
      }
      for (const c of badCases) {
        const key = `fr22-${c.name.toLowerCase()}`;
        fr22Attempt(failures, c.name, () => {
          const row = decidedRow(doc, key, "tests", `EV-178 ${c.name}`);
          expect(row.decided, `EV-178 ${c.name}: the bad started_at run takes no part in decided`).toBe(10);
          expect(row.pass, `EV-178 ${c.name}: the bad started_at run takes no part in pass`).toBe(10);
          expect(row.evidence_date, `EV-178 ${c.name}: evidence_date from the parsed runs`).toBe("2026-12-05");
          expect(row.window, `EV-178 ${c.name}: window from the parsed runs`).toEqual({ from: "2026-12-05", to: "2026-12-05" });
        });
      }
      fr22Attempt(failures, "R-S8-bad_started_at-tally", () => {
        expect(tallyCount(result.stderr, "bad_started_at"), "EV-178 R-S8-9 to R-S8-12 plus the under-floor run: bad_started_at tally").toBe(5);
      });
      fr22Attempt(failures, "R-S8-window-instant-order", () => {
        const row = decidedRow(doc, "fr22-s8-window", "tests", "EV-178 window");
        expect(row.decided, "EV-178 R-S8-window: decided").toBe(10);
        expect(row.window, "EV-178 R-S8-window: window by instant order").toEqual({ from: "2026-12-04", to: "2026-12-06" });
        expect(row.evidence_date, "EV-178 R-S8-window: evidence_date").toBe("2026-12-06");
      });
      fr22Attempt(failures, "R-S8-under-floor-no-row", () => {
        expect(findRows(doc, (r) => rowKey(r) === "fr22-s8-under" && "decided" in r).length, "EV-178 R-S8-under: nine parsed runs with a bad run give no row").toBe(0);
      });
      fr22Attempt(failures, "ADV-F5-replay", () => {
        const route = "opencode-go/date-control#high";
        const advRuns: OutcomeRunInput[] = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, started_at: "2026-12-05T01:00:00+07:00", role: "review-a", route, result: "pass" }));
        const adv = outcomesScratch(advRuns);
        const reqPath = join(adv.scratch.inputs, "requests-adv-f5.json");
        writeJson(reqPath, [{ id: "date-control", model_key: "date-control", effort: "high", role_type: "review", requested_at: "2026-12-04" }]);
        const advDoc = runOutcomes(adv.scratch, adv.dbPath, ["--requests", reqPath, "--routes", (() => { const p = join(adv.scratch.inputs, "routes-adv-f5.json"); writeJson(p, { allowedRoutes: [route] }); return p; })()], {}, "EV-178 ADV-F5 run").doc;
        const row = decidedRow(advDoc, "date-control", "review", "EV-178 ADV-F5");
        expect(row.evidence_date, "EV-178 ADV-F5: UTC evidence_date").toBe("2026-12-04");
        expect(row.window, "EV-178 ADV-F5: UTC window").toEqual({ from: "2026-12-04", to: "2026-12-04" });
        const answers = advDoc.requests as Json[];
        expect(answers[0]?.state, "EV-178 ADV-F5: a same-day UTC date does not score a same-day request").toBe("scheduled");
      });
      fr22Finish(failures, "EV-178");
    });
  });

  // EV-179 falsified by: a revision other than 10 over a previous revision 9 file.
  it("EV-179 revision 10 over a previous revision 9 file", async () => {
    await check("EV-179 revision 10", () => {
      const scratch = makeScratch();
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
        "--previous", join(FIX, "previous-rev9.json"),
      ], {}, "evidence-fr22-179.json");
      const doc = expectGood(result, "EV-179 previous rev9 run");
      expect(doc.revision, "EV-179 revision rises by 1 over revision 9 to revision 10").toBe(10);
    });
  });
});

/* FR-23 revision 10 helpers. Fixture copies only. */

function fr23Attempt(failures: string[], label: string, fn: () => void): void {
  try {
    fn();
  } catch (error) {
    failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function fr23Finish(failures: string[], ev: string): void {
  if (failures.length > 0) throw new Error(`${ev} FR-23 failures (${failures.length}): ${failures.join(" | ")}`);
}

function fr23PrevRow(key: string, role: string, suite: string, route: string, withdrawnIds: string[]): Json {
  return {
    model: { key, canonical_id: null, family: null },
    effort: "high",
    role_type: role,
    area: "batch",
    suite: { id: suite, revision: 2 },
    evidence_date: null,
    routes: [route],
    counted: true,
    not_counted_reason: null,
    runs: withdrawnIds.map((run_id) => ({ run_id, date: null, score: 1, state: "withdrawn", tokens: null })),
    n: withdrawnIds.length,
    worst: 1,
    median: 1,
    tokens: null,
  };
}

function fr23PrevDoc(rows: Json[]): Json {
  return {
    schema: "bench-evidence/1",
    revision: 9,
    published_at: "2026-12-08T05:30:00Z",
    bench_commit: "9".repeat(40),
    suites: [],
    requests: [],
    ratings: [],
    rows,
  };
}

interface Fr23T1Occ { score: number; regraded: boolean }
interface Fr23T1Row {
  name: string;
  source: "benchmark" | "tracks" | "review";
  form: "one" | "two";
  occ: Fr23T1Occ[];
  revs: number[];
  sticky: boolean;
  wantScore: number;
  wantState: string;
  wantN: number;
  wantWorst: number | null;
  wantMedian: number | null;
}

const FR23_T1_ROWS: Fr23T1Row[] = [
  { name: "R-T1-1", source: "benchmark", form: "two", occ: [{ score: 20, regraded: false }, { score: 90, regraded: true }], revs: [2, 2], sticky: false, wantScore: 90, wantState: "regraded", wantN: 1, wantWorst: 90, wantMedian: 90 },
  { name: "R-T1-2", source: "benchmark", form: "two", occ: [{ score: 20, regraded: false }, { score: 90, regraded: true }], revs: [2, 2], sticky: true, wantScore: 90, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-3", source: "benchmark", form: "two", occ: [{ score: 90, regraded: true }, { score: 20, regraded: false }], revs: [2, 2], sticky: false, wantScore: 90, wantState: "regraded", wantN: 1, wantWorst: 90, wantMedian: 90 },
  { name: "R-T1-4", source: "benchmark", form: "two", occ: [{ score: 90, regraded: true }, { score: 20, regraded: false }], revs: [2, 2], sticky: true, wantScore: 90, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-5", source: "benchmark", form: "two", occ: [{ score: 90, regraded: true }, { score: 70, regraded: true }], revs: [2, 2], sticky: false, wantScore: 70, wantState: "regraded", wantN: 1, wantWorst: 70, wantMedian: 70 },
  { name: "R-T1-6", source: "benchmark", form: "two", occ: [{ score: 90, regraded: true }, { score: 70, regraded: true }], revs: [2, 2], sticky: true, wantScore: 70, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-7", source: "benchmark", form: "two", occ: [{ score: 70, regraded: true }, { score: 90, regraded: true }], revs: [2, 2], sticky: false, wantScore: 90, wantState: "regraded", wantN: 1, wantWorst: 90, wantMedian: 90 },
  { name: "R-T1-8", source: "benchmark", form: "two", occ: [{ score: 70, regraded: true }, { score: 90, regraded: true }], revs: [2, 2], sticky: true, wantScore: 90, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-9", source: "benchmark", form: "two", occ: [{ score: 20, regraded: false }, { score: 90, regraded: false }], revs: [2, 2], sticky: false, wantScore: 20, wantState: "counted", wantN: 1, wantWorst: 20, wantMedian: 20 },
  { name: "R-T1-10", source: "benchmark", form: "two", occ: [{ score: 20, regraded: false }, { score: 90, regraded: false }], revs: [2, 2], sticky: true, wantScore: 20, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-11", source: "benchmark", form: "two", occ: [{ score: 90, regraded: false }, { score: 20, regraded: false }], revs: [2, 2], sticky: false, wantScore: 90, wantState: "counted", wantN: 1, wantWorst: 90, wantMedian: 90 },
  { name: "R-T1-12", source: "benchmark", form: "two", occ: [{ score: 90, regraded: false }, { score: 20, regraded: false }], revs: [2, 2], sticky: true, wantScore: 90, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-13", source: "benchmark", form: "one", occ: [{ score: 20, regraded: false }, { score: 90, regraded: false }], revs: [2], sticky: false, wantScore: 20, wantState: "counted", wantN: 1, wantWorst: 20, wantMedian: 20 },
  { name: "R-T1-14", source: "benchmark", form: "one", occ: [{ score: 20, regraded: false }, { score: 90, regraded: false }], revs: [2], sticky: true, wantScore: 20, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-15", source: "benchmark", form: "one", occ: [{ score: 90, regraded: false }, { score: 20, regraded: false }], revs: [2], sticky: false, wantScore: 90, wantState: "counted", wantN: 1, wantWorst: 90, wantMedian: 90 },
  { name: "R-T1-16", source: "benchmark", form: "one", occ: [{ score: 90, regraded: false }, { score: 20, regraded: false }], revs: [2], sticky: true, wantScore: 90, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-17", source: "benchmark", form: "one", occ: [{ score: 20, regraded: true }, { score: 90, regraded: true }], revs: [2], sticky: false, wantScore: 90, wantState: "regraded", wantN: 1, wantWorst: 90, wantMedian: 90 },
  { name: "R-T1-18", source: "benchmark", form: "one", occ: [{ score: 20, regraded: true }, { score: 90, regraded: true }], revs: [2], sticky: true, wantScore: 90, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-19", source: "benchmark", form: "one", occ: [{ score: 90, regraded: true }, { score: 70, regraded: true }], revs: [2], sticky: false, wantScore: 70, wantState: "regraded", wantN: 1, wantWorst: 70, wantMedian: 70 },
  { name: "R-T1-20", source: "benchmark", form: "one", occ: [{ score: 90, regraded: true }, { score: 70, regraded: true }], revs: [2], sticky: true, wantScore: 70, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-21", source: "tracks", form: "one", occ: [{ score: 20, regraded: false }, { score: 90, regraded: false }], revs: [2], sticky: false, wantScore: 20, wantState: "counted", wantN: 1, wantWorst: 20, wantMedian: 20 },
  { name: "R-T1-22", source: "tracks", form: "one", occ: [{ score: 20, regraded: false }, { score: 90, regraded: false }], revs: [2], sticky: true, wantScore: 20, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-23", source: "tracks", form: "one", occ: [{ score: 90, regraded: false }, { score: 20, regraded: false }], revs: [2], sticky: false, wantScore: 90, wantState: "counted", wantN: 1, wantWorst: 90, wantMedian: 90 },
  { name: "R-T1-24", source: "tracks", form: "one", occ: [{ score: 90, regraded: false }, { score: 20, regraded: false }], revs: [2], sticky: true, wantScore: 90, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-25", source: "tracks", form: "two", occ: [{ score: 20, regraded: false }, { score: 90, regraded: false }], revs: [2, 2], sticky: false, wantScore: 20, wantState: "counted", wantN: 1, wantWorst: 20, wantMedian: 20 },
  { name: "R-T1-26", source: "tracks", form: "two", occ: [{ score: 20, regraded: false }, { score: 90, regraded: false }], revs: [2, 2], sticky: true, wantScore: 20, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-27", source: "tracks", form: "two", occ: [{ score: 90, regraded: false }, { score: 20, regraded: false }], revs: [2, 2], sticky: false, wantScore: 90, wantState: "counted", wantN: 1, wantWorst: 90, wantMedian: 90 },
  { name: "R-T1-28", source: "tracks", form: "two", occ: [{ score: 90, regraded: false }, { score: 20, regraded: false }], revs: [2, 2], sticky: true, wantScore: 90, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-29", source: "review", form: "one", occ: [{ score: 90, regraded: false }, { score: 10, regraded: false }], revs: [2], sticky: false, wantScore: 90, wantState: "counted", wantN: 1, wantWorst: 90, wantMedian: 90 },
  { name: "R-T1-30", source: "review", form: "one", occ: [{ score: 90, regraded: false }, { score: 10, regraded: false }], revs: [2], sticky: true, wantScore: 90, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-31", source: "review", form: "two", occ: [{ score: 90, regraded: false }, { score: 10, regraded: false }], revs: [2, 2], sticky: false, wantScore: 90, wantState: "counted", wantN: 1, wantWorst: 90, wantMedian: 90 },
  { name: "R-T1-32", source: "review", form: "two", occ: [{ score: 10, regraded: false }, { score: 90, regraded: false }], revs: [2, 2], sticky: false, wantScore: 10, wantState: "counted", wantN: 1, wantWorst: 10, wantMedian: 10 },
  { name: "R-T1-33", source: "benchmark", form: "one", occ: [{ score: 20, regraded: true }, { score: 90, regraded: true }], revs: [1], sticky: false, wantScore: 90, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-34", source: "benchmark", form: "two", occ: [{ score: 20, regraded: false }, { score: 90, regraded: true }], revs: [2, 1], sticky: false, wantScore: 90, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
  { name: "R-T1-35", source: "benchmark", form: "two", occ: [{ score: 20, regraded: false }, { score: 90, regraded: true }], revs: [1, 2], sticky: false, wantScore: 90, wantState: "regraded", wantN: 1, wantWorst: 90, wantMedian: 90 },
  { name: "R-T1-36", source: "benchmark", form: "two", occ: [{ score: 90, regraded: true }, { score: 70, regraded: true }], revs: [1, 2], sticky: false, wantScore: 70, wantState: "regraded", wantN: 1, wantWorst: 70, wantMedian: 70 },
  { name: "R-T1-37", source: "benchmark", form: "one", occ: [{ score: 20, regraded: false }, { score: 90, regraded: false }], revs: [1], sticky: false, wantScore: 20, wantState: "withdrawn", wantN: 0, wantWorst: null, wantMedian: null },
];

function fr23BenchT1Entry(key: string, runIds: string[], totals: number[], regraded: boolean, rev: number): Json {
  const agg = fr21Aggregates(totals);
  return {
    id: key,
    name: key,
    provider_model: `opencode-go/${key}#high`,
    score: { total: totals[0] },
    usage: { input: 1000, output: 2000, cacheRead: 3000, cacheWrite: 400 },
    ranked: true,
    trust: { rankable: true },
    fixture_revision: rev,
    sources: { agent: `runs/${runIds[0]}`, regrade: regraded ? "runs/regrade-fr23" : `runs/${runIds[0]}` },
    repeats: { n: runIds.length, runs: [...runIds], totals: [...totals], median: agg.median, worst: agg.worst },
  };
}

describe("EV-180 to EV-184 FR-23 Part A final fix round", () => {
  const emptyRealWork: Json = {
    schema: "model-guide-real-work/2",
    source: { read_date: "2026-12-01", export_date: "2026-12-05" },
    producer: [],
    checker: [],
  };
  const t1Num = (row: Fr23T1Row): number => Number(row.name.split("-").pop());
  const t1Key = (row: Fr23T1Row): string => `fr23-t1-${t1Num(row)}`;
  const t1RunId = (row: Fr23T1Row): string => `fr23t1r${t1Num(row)}`;

  const checkT1Row = (failures: string[], row: Fr23T1Row, found: Row, wantRunId: string): void => {
    fr23Attempt(failures, row.name, () => {
      const runs = (found.runs as Json[]) ?? [];
      expect(runs.length, `EV-180 ${row.name}: one published run`).toBe(1);
      expect(String(runs[0].run_id), `EV-180 ${row.name}: published run id`).toBe(wantRunId);
      expect(runs[0].score ?? null, `EV-180 ${row.name}: published score`).toBe(row.wantScore);
      expect(String(runs[0].state), `EV-180 ${row.name}: published state`).toBe(row.wantState);
      expect(found.n, `EV-180 ${row.name}: n`).toBe(row.wantN);
      expect(found.worst ?? null, `EV-180 ${row.name}: worst`).toBe(row.wantWorst);
      expect(found.median ?? null, `EV-180 ${row.name}: median`).toBe(row.wantMedian);
    });
  };

  // EV-180 falsified by: a state mark or an old revision on a losing occurrence keeping its score (T1 table).
  it("EV-180 T1 run-id dedup looped over the permutation matrix and the source shapes", async () => {
    await check("EV-180 T1 run-id dedup", () => {
      const failures: string[] = [];
      fr23Attempt(failures, "EV-180 benchmark rows", () => {
        const rows = FR23_T1_ROWS.filter((r) => r.source === "benchmark");
        const models: Json[] = [];
        const prevRows: Json[] = [];
        for (const row of rows) {
          const key = t1Key(row);
          const runId = t1RunId(row);
          const route = `opencode-go/${key}#high`;
          if (row.form === "one") {
            models.push(fr23BenchT1Entry(key, [runId, runId], row.occ.map((o) => o.score), row.occ[0].regraded, row.revs[0]));
          } else {
            row.occ.forEach((occ, i) => {
              models.push(fr23BenchT1Entry(key, [runId], [occ.score], occ.regraded, row.revs[i]));
            });
          }
          if (row.sticky) prevRows.push(fr23PrevRow(key, "build", "build", route, [runId]));
        }
        const scratch = makeScratch({
          overrides: {
            "docs/assets/data/benchmark.json": { schema: 1, models },
            "docs/assets/data/tracks.json": { tracks: {} },
            "docs/assets/data/real-work.json": emptyRealWork,
            "docs/assets/data/review.json": { set_id: "fixture-fr23", passes: [], routes: [] },
          },
        });
        const prevPath = join(scratch.inputs, "prev-fr23-180-benchmark.json");
        writeJson(prevPath, fr23PrevDoc(prevRows));
        const doc = runFr13(scratch, ["--previous", prevPath], "evidence-fr23-180-benchmark.json").doc;
        for (const row of rows) {
          const found = fr22BenchRow(doc, t1Key(row), "build", `EV-180 ${row.name}`);
          checkT1Row(failures, row, found, t1RunId(row));
        }
      });
      fr23Attempt(failures, "EV-180 tracks rows", () => {
        const rows = FR23_T1_ROWS.filter((r) => r.source === "tracks");
        const models: Json[] = [];
        const prevRows: Json[] = [];
        for (const row of rows) {
          const key = t1Key(row);
          const runId = t1RunId(row);
          const route = `opencode-go/${key}#high`;
          if (row.form === "one") {
            models.push(fr21TracksEntry(key, route, [runId, runId], row.occ.map((o) => o.score), row.revs[0]));
          } else {
            row.occ.forEach((occ, i) => {
              models.push(fr21TracksEntry(key, route, [runId], [occ.score], row.revs[i]));
            });
          }
          if (row.sticky) prevRows.push(fr23PrevRow(key, "tests", "tests", route, [runId]));
        }
        const scratch = makeScratch({
          overrides: {
            "docs/assets/data/benchmark.json": { schema: 1, models: [] },
            "docs/assets/data/tracks.json": { tracks: { tests: { models } } },
            "docs/assets/data/real-work.json": emptyRealWork,
            "docs/assets/data/review.json": { set_id: "fixture-fr23", passes: [], routes: [] },
          },
        });
        const prevPath = join(scratch.inputs, "prev-fr23-180-tracks.json");
        writeJson(prevPath, fr23PrevDoc(prevRows));
        const doc = runFr13(scratch, ["--previous", prevPath], "evidence-fr23-180-tracks.json").doc;
        for (const row of rows) {
          const found = fr22BenchRow(doc, t1Key(row), "tests", `EV-180 ${row.name}`);
          checkT1Row(failures, row, found, t1RunId(row));
        }
      });
      fr23Attempt(failures, "EV-180 review rows", () => {
        const rows = FR23_T1_ROWS.filter((r) => r.source === "review");
        const routes: Json[] = [];
        const prevRows: Json[] = [];
        for (const row of rows) {
          const key = t1Key(row);
          const route = `opencode-go/${key}#high`;
          const pass = (score: number): Json => fr17Pass(route, 1, "complete", "2026-12-03", score);
          if (row.form === "one") {
            routes.push(fr17Route(route, "complete", row.occ.map((o) => pass(o.score))));
          } else {
            for (const occ of row.occ) routes.push(fr17Route(route, "complete", [pass(occ.score)]));
          }
          if (row.sticky) prevRows.push(fr23PrevRow(key, "review", "review", route, [`${route}#pass1`]));
        }
        const reviewDoc = { set_id: "fixture-fr23", passes: routes.flatMap((r) => (r.passes as Json[]) ?? []), routes };
        const scratch = makeScratch({
          overrides: {
            "docs/assets/data/benchmark.json": { schema: 1, models: [] },
            "docs/assets/data/tracks.json": { tracks: {} },
            "docs/assets/data/real-work.json": emptyRealWork,
            "docs/assets/data/review.json": reviewDoc,
          },
        });
        const prevPath = join(scratch.inputs, "prev-fr23-180-review.json");
        writeJson(prevPath, fr23PrevDoc(prevRows));
        const doc = runFr13(scratch, ["--previous", prevPath], "evidence-fr23-180-review.json").doc;
        for (const row of rows) {
          const key = t1Key(row);
          const route = `opencode-go/${key}#high`;
          const found = fr17ReviewRow(doc, key);
          checkT1Row(failures, row, found, `${route}#pass1`);
        }
      });
      fr23Finish(failures, "EV-180");
    });
  });

  // EV-181 falsified by: duplicate pass runs counted, or merged aggregates kept from one entry (T2 table).
  it("EV-181 T2 one aggregate looped over the pass lists in source order", async () => {
    await check("EV-181 T2 one aggregate", () => {
      const failures: string[] = [];
      interface T2Pass { pass: number; state: string; score: number; date: string }
      interface T2Row {
        name: string;
        entries: T2Pass[][];
        stickyPass?: number;
        n: number;
        worst: number | null;
        median: number | null;
        date: string | null;
        counted: boolean;
        reason: string | null;
        runsLen: number;
      }
      const p = (pass: number, score: number, date: string, state = "complete"): T2Pass => ({ pass, state, score, date });
      const FLOOR = "fewer than 3 counted passes";
      const rows: T2Row[] = [
        { name: "R-T2-1", entries: [[p(1, 80, "2026-12-03"), p(1, 80, "2026-12-03"), p(2, 90, "2026-12-03")]], n: 2, worst: 80, median: 85, date: "2026-12-03", counted: false, reason: FLOOR, runsLen: 2 },
        { name: "R-T2-2", entries: [[p(1, 90, "2026-12-03"), p(1, 10, "2026-12-07"), p(2, 80, "2026-12-03")]], n: 2, worst: 80, median: 85, date: "2026-12-03", counted: false, reason: FLOOR, runsLen: 2 },
        { name: "R-T2-3", entries: [[p(1, 90, "2026-12-03"), p(2, 10, "2026-12-05"), p(3, 50, "2026-12-04")]], n: 3, worst: 10, median: 50, date: "2026-12-05", counted: true, reason: null, runsLen: 3 },
        { name: "R-T2-4", entries: [[p(1, 30, "2026-12-03"), p(1, 99, "2026-12-07"), p(2, 10, "2026-12-04"), p(3, 20, "2026-12-05")]], n: 3, worst: 10, median: 20, date: "2026-12-05", counted: true, reason: null, runsLen: 3 },
        { name: "R-T2-5", entries: [[p(1, 70, "2026-12-03"), p(1, 70, "2026-12-03"), p(1, 70, "2026-12-03")]], n: 1, worst: 70, median: 70, date: "2026-12-03", counted: false, reason: FLOOR, runsLen: 1 },
        { name: "R-T2-6", entries: [[]], n: 0, worst: null, median: null, date: null, counted: false, reason: "no evidence", runsLen: 0 },
        { name: "R-T2-7", entries: [[p(1, 70, "2026-12-03", "other"), p(2, 70, "2026-12-03", "other"), p(3, 70, "2026-12-03", "other")]], n: 0, worst: null, median: null, date: null, counted: false, reason: FLOOR, runsLen: 0 },
        { name: "R-T2-8", entries: [[p(1, 5, "2026-12-01", "other"), p(1, 91, "2026-12-04"), p(2, 60, "2026-12-02"), p(3, 40, "2026-12-03", "provisional")]], n: 3, worst: 40, median: 60, date: "2026-12-04", counted: true, reason: null, runsLen: 3 },
        { name: "R-T2-9", entries: [[p(1, 90, "2026-12-03"), p(1, 10, "2026-12-07", "provisional"), p(2, 80, "2026-12-03"), p(3, 70, "2026-12-03")]], n: 3, worst: 70, median: 80, date: "2026-12-03", counted: true, reason: null, runsLen: 3 },
        { name: "R-T2-10", entries: [[p(1, 10, "2026-12-07", "provisional"), p(1, 90, "2026-12-03"), p(2, 80, "2026-12-03"), p(3, 70, "2026-12-03")]], n: 3, worst: 10, median: 70, date: "2026-12-07", counted: true, reason: null, runsLen: 3 },
        { name: "R-T2-11", entries: [[p(1, 90, "2026-12-03"), p(2, 90, "2026-12-03"), p(3, 90, "2026-12-03")], [p(4, 10, "2026-12-07"), p(5, 10, "2026-12-07"), p(6, 10, "2026-12-07")]], n: 6, worst: 10, median: 50, date: "2026-12-07", counted: true, reason: null, runsLen: 6 },
        { name: "R-T2-12", entries: [[p(4, 10, "2026-12-07"), p(5, 10, "2026-12-07"), p(6, 10, "2026-12-07")], [p(1, 90, "2026-12-03"), p(2, 90, "2026-12-03"), p(3, 90, "2026-12-03")]], n: 6, worst: 10, median: 50, date: "2026-12-07", counted: true, reason: null, runsLen: 6 },
        { name: "R-T2-13", entries: [[p(1, 90, "2026-12-03"), p(2, 80, "2026-12-03"), p(3, 70, "2026-12-03")], [p(1, 10, "2026-12-07"), p(2, 20, "2026-12-07"), p(3, 30, "2026-12-07")]], n: 3, worst: 70, median: 80, date: "2026-12-03", counted: true, reason: null, runsLen: 3 },
        { name: "R-T2-14", entries: [[p(1, 10, "2026-12-07"), p(2, 20, "2026-12-07"), p(3, 30, "2026-12-07")], [p(1, 90, "2026-12-03"), p(2, 80, "2026-12-03"), p(3, 70, "2026-12-03")]], n: 3, worst: 10, median: 20, date: "2026-12-07", counted: true, reason: null, runsLen: 3 },
        { name: "R-T2-15", entries: [[p(1, 90, "2026-12-03"), p(2, 80, "2026-12-03"), p(3, 10, "2026-12-07")]], stickyPass: 3, n: 2, worst: 80, median: 85, date: "2026-12-03", counted: false, reason: FLOOR, runsLen: 3 },
      ];
      const routeOf = (row: T2Row): string => `opencode-go/fr23-${row.name.toLowerCase()}#high`;
      const keyOf = (row: T2Row): string => `fr23-${row.name.toLowerCase()}`;
      const routes: Json[] = [];
      const prevRows: Json[] = [];
      for (const row of rows) {
        const route = routeOf(row);
        for (const entryPasses of row.entries) {
          routes.push(fr17Route(route, "complete", entryPasses.map((x) => fr17Pass(route, x.pass, x.state, x.date, x.score))));
        }
        if (row.stickyPass !== undefined) {
          prevRows.push(fr23PrevRow(keyOf(row), "review", "review", route, [`${route}#pass${row.stickyPass}`]));
        }
      }
      const reviewDoc = { set_id: "fixture-fr23", passes: routes.flatMap((r) => (r.passes as Json[]) ?? []), routes };
      const scratch = makeScratch({
        overrides: {
          "docs/assets/data/benchmark.json": { schema: 1, models: [] },
          "docs/assets/data/tracks.json": { tracks: {} },
          "docs/assets/data/real-work.json": emptyRealWork,
          "docs/assets/data/review.json": reviewDoc,
        },
      });
      const prevPath = join(scratch.inputs, "prev-fr23-181.json");
      writeJson(prevPath, fr23PrevDoc(prevRows));
      const doc = runFr13(scratch, ["--previous", prevPath], "evidence-fr23-181.json").doc;
      for (const row of rows) {
        fr23Attempt(failures, row.name, () => {
          const found = fr17ReviewRow(doc, keyOf(row));
          const runs = (found.runs as Json[]) ?? [];
          expect(found.n, `EV-181 ${row.name}: n`).toBe(row.n);
          expect(found.worst ?? null, `EV-181 ${row.name}: worst`).toBe(row.worst);
          expect(found.median ?? null, `EV-181 ${row.name}: median`).toBe(row.median);
          expect(found.evidence_date ?? null, `EV-181 ${row.name}: evidence_date`).toBe(row.date);
          expect(found.counted, `EV-181 ${row.name}: counted`).toBe(row.counted);
          expect(found.not_counted_reason ?? null, `EV-181 ${row.name}: not_counted_reason`).toBe(row.reason);
          expect(runs.length, `EV-181 ${row.name}: published runs`).toBe(row.runsLen);
          const ids = runs.map((r) => String(r.run_id));
          expect(new Set(ids).size, `EV-181 ${row.name}: one run per pass id`).toBe(ids.length);
        });
      }
      fr23Finish(failures, "EV-181");
    });
  });

  // EV-182 falsified by: a last-segment or row-key match scoring a request, or a sibling batch path (T3 table).
  it("EV-182 T3 request matching looped over the requested keys and routed route sets", async () => {
    await check("EV-182 T3 request matching", () => {
      const failures: string[] = [];
      const NEXT_ROUTINE = "2027-01-16";
      const routeA = "opencode-go/family-a/sibling#high";
      const routeB = "opencode-go/family-b/sibling#high";
      const routeAClaude = "claude-agent/family-a/sibling#high";
      const routeBClaude = "claude-agent/family-b/sibling#high";
      const countedEntry = (route: string, date: string): Json => fr17Route(route, "complete", [
        fr17Pass(route, 1, "complete", date, 90),
        fr17Pass(route, 2, "provisional", date, 80),
        fr17Pass(route, 3, "provisional", date, 70),
      ]);
      const onePassEntry = (route: string): Json => fr17Route(route, "complete", [
        fr17Pass(route, 1, "complete", "2026-12-07", 90),
      ]);
      interface T3Row {
        name: string;
        requestKey: string;
        routed: string[];
        reviews: Json[];
        catalog?: Json[];
        effort?: string;
        role?: string;
        state: string;
        date: string | null;
        reason?: string;
      }
      const rows: T3Row[] = [
        { name: "R-T3-1", requestKey: "unrouted", routed: ["opencode-go/control#high"], reviews: [countedEntry("opencode-go/unrouted#high", "2026-12-07")], state: "skipped", date: null, reason: "unknown model key" },
        { name: "R-T3-2", requestKey: "sibling", routed: [routeA], reviews: [countedEntry(routeA, "2026-12-07")], state: "skipped", date: null, reason: "unknown model key" },
        { name: "R-T3-3", requestKey: "opencode-go/family-a/sibling", routed: [routeA], reviews: [countedEntry(routeA, "2026-12-07")], state: "skipped", date: null, reason: "unknown model key" },
        { name: "R-T3-4", requestKey: "family-b/sibling", routed: [routeA, routeBClaude], reviews: [], state: "skipped", date: null, reason: "no batch path for this provider" },
        { name: "R-T3-5", requestKey: "family-b/sibling", routed: [routeAClaude, routeB], catalog: [{ id: "claude-agent/family-a/sibling", go: false }, { id: "opencode-go/family-b/sibling", go: true }], reviews: [], state: "scheduled", date: NEXT_ROUTINE },
        { name: "R-T3-6", requestKey: "family-b/sibling", routed: [routeBClaude], reviews: [onePassEntry(routeB)], state: "scheduled", date: NEXT_ROUTINE },
        { name: "R-T3-7", requestKey: "family-b/sibling", routed: [routeBClaude], catalog: [{ id: "family-b/sibling", go: true }, { id: "opencode-go/family-b/sibling", go: true }], reviews: [], state: "scheduled", date: NEXT_ROUTINE },
        { name: "R-T3-8", requestKey: "family-b/sibling", routed: [routeBClaude], catalog: [{ id: "other/family-b/sibling", go: true }], reviews: [], state: "skipped", date: null, reason: "no batch path for this provider" },
        { name: "R-T3-9", requestKey: "family-a/sibling", routed: [routeA], reviews: [countedEntry(routeA, "2026-12-07")], state: "scored", date: "2026-12-07" },
        { name: "R-T3-10", requestKey: "family-b/sibling", routed: [routeB], reviews: [], state: "scheduled", date: NEXT_ROUTINE },
        { name: "R-T3-11", requestKey: "family-b/sibling", routed: [routeB, routeA], reviews: [countedEntry(routeA, "2026-12-07")], state: "scheduled", date: NEXT_ROUTINE },
        { name: "R-T3-12-count", requestKey: "family-a/sibling", routed: [routeA], reviews: [onePassEntry(routeA)], state: "scheduled", date: NEXT_ROUTINE },
        { name: "R-T3-12-date", requestKey: "family-a/sibling", routed: [routeA], reviews: [countedEntry(routeA, "2026-12-03")], state: "scheduled", date: NEXT_ROUTINE },
        { name: "R-T3-12-effort", requestKey: "family-a/sibling", routed: [routeA], reviews: [countedEntry(routeA, "2026-12-07")], effort: "medium", state: "scheduled", date: NEXT_ROUTINE },
        { name: "R-T3-12-role", requestKey: "family-a/sibling", routed: [routeA], reviews: [countedEntry(routeA, "2026-12-07")], role: "build", state: "scheduled", date: NEXT_ROUTINE },
      ];
      for (const row of rows) {
        fr23Attempt(failures, row.name, () => {
          const scratch = makeScratch({
            homeRoutesRoutes: row.routed,
            overrides: {
              "docs/assets/data/benchmark.json": { schema: 1, models: [] },
              "docs/assets/data/tracks.json": { tracks: {} },
              "docs/assets/data/real-work.json": emptyRealWork,
              "docs/assets/data/review.json": { set_id: "fixture-fr23", passes: row.reviews.flatMap((r) => (r.passes as Json[]) ?? []), routes: row.reviews },
            },
          });
          const reqPath = join(scratch.inputs, `requests-${row.name.toLowerCase()}.json`);
          writeJson(reqPath, [{
            id: `fr23-${row.name.toLowerCase()}`,
            model_key: row.requestKey,
            effort: row.effort ?? "high",
            role_type: row.role ?? "review",
            requested_at: "2026-12-05",
          }]);
          let catalogPath = catalogArg();
          if (row.catalog) {
            catalogPath = join(scratch.inputs, `catalog-${row.name.toLowerCase()}.json`);
            writeJson(catalogPath, { object: "list", data: row.catalog });
          } else {
            // FR-24 U2 fixture input: list each routed Go base in the catalog.
            // Bare entries keep canonical_id and family null, as omission did.
            const base = readJson(catalogArg());
            const entries = [...(base.data as Json[])];
            for (const route of row.routed) {
              const clean = route.split(" (")[0].split("#")[0];
              if (clean.startsWith("opencode-go/") && !entries.some((entry) => entry.id === clean)) {
                entries.push({ id: clean });
              }
            }
            catalogPath = join(scratch.inputs, `catalog-${row.name.toLowerCase()}-listed.json`);
            writeJson(catalogPath, { object: "list", data: entries });
          }
          const result = runExporter(scratch, [
            "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head,
            "--catalog", catalogPath, "--requests", reqPath,
          ], {}, `evidence-fr23-182-${row.name.toLowerCase()}.json`);
          const doc = expectGood(result, `EV-182 ${row.name} run`);
          const answers = doc.requests as Json[];
          expect(answers.length, `EV-182 ${row.name}: one answer`).toBe(1);
          expect(answers[0].state, `EV-182 ${row.name}: state`).toBe(row.state);
          expect(answers[0].date ?? null, `EV-182 ${row.name}: date`).toBe(row.date);
          if (row.reason) expect(answers[0].reason, `EV-182 ${row.name}: reason`).toBe(row.reason);
        });
      }
      fr23Finish(failures, "EV-182");
    });
  });

  // EV-183 falsified by: an object or list usage token counted or given invalid usage (T4 tables).
  it("EV-183 T4 usage wrong-type tokens looped over each field and each kind", async () => {
    await check("EV-183 T4 usage wrong-type cells", () => {
      const failures: string[] = [];
      const fields: Array<{ src: string; pub: string; valid: number }> = [
        { src: "input", pub: "input", valid: 1000 },
        { src: "output", pub: "output", valid: 2000 },
        { src: "cacheRead", pub: "cache_read", valid: 3000 },
        { src: "cacheWrite", pub: "cache_write", valid: 400 },
      ];
      const kinds: Array<{ name: string; value: unknown }> = [
        { name: "object", value: { x: 1 } },
        { name: "object-empty", value: {} },
        { name: "list", value: [12] },
        { name: "list-empty", value: [] },
      ];
      const entries: Json[] = [];
      interface T4Want { name: string; key: string; pub: string; valids: Json }
      const wanted: T4Want[] = [];
      for (const field of fields) {
        for (const kind of kinds) {
          const name = `R-T4-${field.pub}-${kind.name}`;
          const key = `fr23-t4-${field.pub}-${kind.name}`;
          entries.push(fr22BenchEntry(key, (e) => { e.usage[field.src] = kind.value; }));
          wanted.push({ name, key, pub: field.pub, valids: { input: 1000, output: 2000, cache_read: 3000, cache_write: 400 } });
        }
      }
      const combos: Array<{ name: string; key: string; mutate: (e: Json) => void; tokens: Json }> = [
        {
          name: "R-T4-combo-input-object-output-nan",
          key: "fr23-t4-combo-input-object-output-nan",
          mutate: (e) => { e.usage.input = { x: 1 }; e.usage.output = FR20_NAN; },
          tokens: { input: null, output: null, cache_read: 3000, cache_write: 400 },
        },
        {
          name: "R-T4-combo-cachewrite-list",
          key: "fr23-t4-combo-cachewrite-list",
          mutate: (e) => { e.usage.cacheWrite = [12]; },
          tokens: { input: 1000, output: 2000, cache_read: 3000, cache_write: null },
        },
      ];
      for (const combo of combos) entries.push(fr22BenchEntry(combo.key, combo.mutate));
      const scratch = makeScratch({ overrideText: { "docs/assets/data/benchmark.json": fr22Text({ schema: 1, models: entries }) } });
      const result = runExporter(scratch, ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg()], {}, "evidence-fr23-183.json");
      const doc = fr20LooseDoc(result);
      for (const want of wanted) {
        fr23Attempt(failures, want.name, () => {
          const row = fr22BenchRow(doc, want.key, "build", `EV-183 ${want.name}`);
          expect(row.counted, `EV-183 ${want.name}: counted`).toBe(false);
          expect(rowReason(row) || null, `EV-183 ${want.name}: reason`).toBe("missing usage");
          const tokens = fr22Tokens(row);
          expect(tokens[want.pub] ?? null, `EV-183 ${want.name}: token ${want.pub}`).toBeNull();
          for (const field of fields) {
            if (field.pub !== want.pub) {
              expect(tokens[field.pub] ?? null, `EV-183 ${want.name}: valid token ${field.pub} keeps its value`).toBe(field.valid);
            }
          }
        });
      }
      for (const combo of combos) {
        fr23Attempt(failures, combo.name, () => {
          const row = fr22BenchRow(doc, combo.key, "build", `EV-183 ${combo.name}`);
          expect(row.counted, `EV-183 ${combo.name}: counted`).toBe(false);
          expect(rowReason(row) || null, `EV-183 ${combo.name}: reason`).toBe("missing usage");
          expect(fr22Tokens(row), `EV-183 ${combo.name}: tokens`).toEqual(combo.tokens);
        });
      }
      fr23Attempt(failures, "EV-183 strict-json", () => fr20AssertStrictJson(result.out, "EV-183"));
      fr23Finish(failures, "EV-183");
    });
  });

  // EV-184 falsified by: a revision other than 10 over a previous revision 9 file (FR-23 pin).
  it("EV-184 revision 10 over a previous revision 9 file", async () => {
    await check("EV-184 revision 10", () => {
      const scratch = makeScratch();
      const result = runExporter(scratch, [
        "--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogArg(),
        "--previous", join(FIX, "previous-rev9.json"),
      ], {}, "evidence-fr23-184.json");
      const doc = expectGood(result, "EV-184 previous rev9 run");
      expect(doc.revision, "EV-184 revision rises by 1 over revision 9 to revision 10").toBe(10);
      fr20AssertStrictJson(result.out, "EV-184");
    });
  });
});

/* FR-24 U2 left-model effect. Fixture copies only; scratch HOME and isolated git config via makeScratch. */

describe("EV-185, EV-186 and EV-188 FR-24 U2 left-model effect", () => {
  interface Fr24Kind { id: string; route: string; base: string; key: string; canon: string; family: string; routed: boolean; go: boolean }
  const FR24_KINDS: Fr24Kind[] = [
    { id: "go", route: "opencode-go/fr24-go#high", base: "opencode-go/fr24-go", key: "fr24-go", canon: "acme/fr24-go", family: "FR24Go", routed: true, go: true },
    { id: "claude", route: "claude-agent/fr24-cl#high", base: "claude-agent/fr24-cl", key: "fr24-cl", canon: "acme/fr24-cl", family: "FR24Cl", routed: true, go: false },
    { id: "local", route: "local/fr24-lo#high", base: "local/fr24-lo", key: "fr24-lo", canon: "acme/fr24-lo", family: "FR24Lo", routed: true, go: false },
    { id: "ark", route: "volcengine-agent-plan/fr24-ak#high", base: "volcengine-agent-plan/fr24-ak", key: "fr24-ak", canon: "acme/fr24-ak", family: "FR24Ak", routed: true, go: false },
    { id: "go-nonrouted", route: "opencode-go/fr24-go-nonrouted#high", base: "opencode-go/fr24-go-nonrouted", key: "fr24-go-nonrouted", canon: "acme/fr24-go-nonrouted", family: "FR24GoNonrouted", routed: false, go: true },
    { id: "claude-nonrouted", route: "claude-agent/fr24-cl-nonrouted#high", base: "claude-agent/fr24-cl-nonrouted", key: "fr24-cl-nonrouted", canon: "acme/fr24-cl-nonrouted", family: "FR24ClNonrouted", routed: false, go: false },
    { id: "local-nonrouted", route: "local/fr24-lo-nonrouted#high", base: "local/fr24-lo-nonrouted", key: "fr24-lo-nonrouted", canon: "acme/fr24-lo-nonrouted", family: "FR24LoNonrouted", routed: false, go: false },
    { id: "ark-nonrouted", route: "volcengine-agent-plan/fr24-ak-nonrouted#high", base: "volcengine-agent-plan/fr24-ak-nonrouted", key: "fr24-ak-nonrouted", canon: "acme/fr24-ak-nonrouted", family: "FR24AkNonrouted", routed: false, go: false },
  ];
  const FR24_STATES = ["lists", "omits", "missing", "unparseable", "renamed", "empty"] as const;
  type Fr24State = (typeof FR24_STATES)[number];
  type Fr24RowKind = "counted" | "uncounted" | "noevidence";

  function fr24Scratch(): Scratch {
    const benchmark = {
      schema: 1,
      models: FR24_KINDS.map((k) => fr21BenchEntry(k.key, k.route, ["a-alpha1-r1", "a-alpha1-r2"], [80, 90], 2)),
    };
    const trackEntries = FR24_KINDS.map((k) => {
      const entry = fr21TracksEntry(k.key, k.route, ["a-alpha1-r1", "a-alpha1-r2"], [70, 90], 2);
      delete entry.total;
      return entry;
    });
    const tracks = { schema: 1, tracks: { bugfix: { weights: {}, models: trackEntries } } };
    const review = {
      set_id: "fixture-fr24",
      passes: [] as Json[],
      routes: FR24_KINDS.map((k) => ({ route: k.route, state: "complete", passes: [] as Json[], worst: 0, median: 0 })),
    };
    const realWork = {
      schema: "model-guide-real-work/2",
      source: { read_date: "2026-12-01", export_date: "2026-12-05" },
      producer: [] as Json[],
      checker: [] as Json[],
    };
    return makeScratch({
      homeRoutesRoutes: FR24_KINDS.filter((k) => k.routed).map((k) => k.route),
      overrides: {
        "docs/assets/data/benchmark.json": benchmark,
        "docs/assets/data/tracks.json": tracks,
        "docs/assets/data/review.json": review,
        "docs/assets/data/real-work.json": realWork,
      },
    });
  }

  function fr24CatalogPath(scratch: Scratch, name: string, doc: unknown): string {
    const path = join(scratch.inputs, name);
    writeJson(path, doc);
    return path;
  }

  function fr24Catalogs(scratch: Scratch): Record<Fr24State, string | null> {
    const lists = fr24CatalogPath(scratch, "fr24-catalog-lists.json", {
      object: "list",
      data: FR24_KINDS.map((k) => ({ id: k.base, canonical_id: k.canon, family: k.family })),
    });
    const omits = fr24CatalogPath(scratch, "fr24-catalog-omits.json", {
      object: "list",
      data: [{ id: "opencode-go/fr24-dummy", canonical_id: "acme/fr24-dummy", family: "FR24Dummy" }],
    });
    const empty = fr24CatalogPath(scratch, "fr24-catalog-empty.json", { object: "list", data: [] });
    const renamed = fr24CatalogPath(scratch, "fr24-catalog-renamed.json", { object: "list", entries: [] });
    const bad = join(scratch.inputs, "fr24-catalog-bad.json");
    writeText(bad, "{not json\n");
    return { lists, omits, missing: null, unparseable: bad, renamed, empty };
  }

  function fr24Args(scratch: Scratch, catalogPath: string | null, prevPath?: string): string[] {
    const args = ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head];
    if (catalogPath !== null) args.push("--catalog", catalogPath);
    if (prevPath) args.push("--previous", prevPath);
    return args;
  }

  function fr24Row(doc: Json, kind: Fr24Kind, rowkind: Fr24RowKind): Row {
    const suite = rowkind === "counted" ? "build" : rowkind === "uncounted" ? "bugfix" : "review";
    return oneRow(doc, (r) => rowKey(r) === kind.key && rowSuiteId(r) === suite, `FR24 ${kind.id} ${rowkind} row`);
  }

  function fr24Scores(row: Row): Array<number | null> {
    return ((row.runs as Json[]) ?? []).map((r) => (r.score ?? null) as number | null);
  }

  function fr24Doc(result: RunResult): Json | null {
    if (result.status !== 0 || !existsSync(result.out)) return null;
    return readJson(result.out);
  }

  // EV-185 falsified by: a non-Go or listed model marked, a Go model omitted kept counted,
  // a failed catalog read publishing, or an empty or missing catalog marking a row.
  it("EV-185 U2 applicability table looped over route kind and catalog state", async () => {
    await check("EV-185 U2 applicability table", () => {
      const failures: string[] = [];
      const scratch = fr24Scratch();
      const catalogs = fr24Catalogs(scratch);
      const results = {} as Record<Fr24State, RunResult>;
      const docs = {} as Record<Fr24State, Json | null>;
      for (const state of FR24_STATES) {
        results[state] = runExporter(scratch, fr24Args(scratch, catalogs[state]), {}, `evidence-fr24-185-${state}.json`);
        docs[state] = fr24Doc(results[state]);
      }
      let n = 0;
      for (const kind of FR24_KINDS) {
        for (const state of FR24_STATES) {
          n += 1;
          const id = `R-U2-${n}-${state}-${kind.id}`;
          fr23Attempt(failures, id, () => {
            const result = results[state];
            if (state === "unparseable" || state === "renamed") {
              expect(result.status, `${id}: a failed catalog read must exit 2; stdout=${result.stdout} stderr=${result.stderr}`).toBe(2);
              expect(existsSync(result.out), `${id}: a failed catalog read must publish no revision`).toBe(false);
              return;
            }
            expect(result.status, `${id}: a normal export must exit 0; stdout=${result.stdout} stderr=${result.stderr}`).toBe(0);
            const doc = docs[state];
            expect(doc, `${id}: the export doc must exist`).not.toBeNull();
            const row = fr24Row(doc as Json, kind, "counted");
            if (kind.go && state === "omits") {
              expect(row.counted, `${id}: a marked counted row takes counted false`).toBe(false);
              expect(rowReason(row), `${id}: a marked counted row reason`).toBe("model left the public catalog");
            } else {
              expect(row.counted, `${id}: an unmarked counted row keeps counted true`).toBe(true);
              expect(rowReason(row) || null, `${id}: an unmarked counted row keeps a null reason`).toBeNull();
            }
          });
        }
      }
      fr23Finish(failures, "EV-185");
    });
  });

  // EV-186 falsified by: a marked uncounted or no-evidence row losing its own reason,
  // a marked row losing identity or numbers, an unmarked row changing, or a wrong revision effect.
  it("EV-186 U2 effect table crossed with marked and unmarked applicability rows", async () => {
    await check("EV-186 U2 effect table", () => {
      const failures: string[] = [];
      const scratch = fr24Scratch();
      const catalogs = fr24Catalogs(scratch);
      const listsRun = runExporter(scratch, fr24Args(scratch, catalogs.lists), {}, "evidence-fr24-186-lists.json");
      const docLists = expectGood(listsRun, "EV-186 control lists run");
      const prevPath = join(scratch.inputs, "fr24-prev-rev9.json");
      // Patch the revision on the raw bytes. A JS round-trip drops float forms such as 85.0.
      const rawLists = readFileSync(listsRun.out, "utf8");
      const prevText = rawLists.replace(/"revision":\s*1/, '"revision": 9');
      expect(prevText, "EV-186 control lists run: the top-level revision literal must patch to 9").not.toBe(rawLists);
      writeText(prevPath, prevText);
      const listsPrev = runExporter(scratch, fr24Args(scratch, catalogs.lists, prevPath), {}, "evidence-fr24-186-lists-prev.json");
      const omitsPrev = runExporter(scratch, fr24Args(scratch, catalogs.omits, prevPath), {}, "evidence-fr24-186-omits-prev.json");
      const missingRun = runExporter(scratch, fr24Args(scratch, null), {}, "evidence-fr24-186-missing.json");
      const emptyRun = runExporter(scratch, fr24Args(scratch, catalogs.empty), {}, "evidence-fr24-186-empty.json");
      const prevOmitPath = join(scratch.inputs, "fr24-prev-omit.json");
      writeText(prevOmitPath, existsSync(omitsPrev.out) ? readFileSync(omitsPrev.out, "utf8") : "");
      const returnRun = runExporter(scratch, fr24Args(scratch, catalogs.lists, prevOmitPath), {}, "evidence-fr24-186-return.json");
      const docOmits = fr24Doc(omitsPrev);
      const docMissing = fr24Doc(missingRun);
      const docEmpty = fr24Doc(emptyRun);
      const docReturn = fr24Doc(returnRun);
      let n = 24;
      const nextId = (slug: string): string => {
        n += 1;
        return `R-U2-${n}-${slug}`;
      };
      const expectRow = (id: string, doc: Json | null, kind: Fr24Kind, rowkind: Fr24RowKind, marked: boolean, withIdentity: boolean): void => {
        expect(doc, `${id}: the export doc must exist`).not.toBeNull();
        const row = fr24Row(doc as Json, kind, rowkind);
        const base = fr24Row(docLists, kind, rowkind);
        if (marked && rowkind === "counted") {
          expect(row.counted, `${id}: marked counted row counted`).toBe(false);
          expect(rowReason(row), `${id}: marked counted row reason`).toBe("model left the public catalog");
        } else if (rowkind === "counted") {
          expect(row.counted, `${id}: unmarked counted row counted`).toBe(true);
          expect(rowReason(row) || null, `${id}: unmarked counted row reason`).toBeNull();
        } else if (rowkind === "uncounted") {
          expect(row.counted, `${id}: uncounted row counted`).toBe(false);
          expect(rowReason(row), `${id}: uncounted row keeps its own reason`).toBe("missing total");
        } else {
          expect(row.counted, `${id}: no-evidence row counted`).toBe(false);
          expect(rowReason(row), `${id}: no-evidence row reason`).toBe("no evidence");
        }
        if (withIdentity) {
          expect(row.model?.canonical_id, `${id}: canonical_id kept`).toBe(kind.canon);
          expect(row.model?.family, `${id}: family kept`).toBe(kind.family);
        }
        expect(row.n, `${id}: n kept`).toBe(base.n);
        expect(row.worst ?? null, `${id}: worst kept`).toBe(base.worst ?? null);
        expect(row.median ?? null, `${id}: median kept`).toBe(base.median ?? null);
        expect(row.tokens ?? null, `${id}: tokens kept`).toEqual(base.tokens ?? null);
        expect(fr24Scores(row), `${id}: run scores kept`).toEqual(fr24Scores(base));
      };

      for (const kind of FR24_KINDS.filter((k) => k.go)) {
        for (const rowkind of ["counted", "uncounted", "noevidence"] as Fr24RowKind[]) {
          const id = nextId(`omits-${kind.id}-${rowkind}`);
          fr23Attempt(failures, id, () => {
            expect(omitsPrev.status, `${id}: the marked omits run must exit 0; stdout=${omitsPrev.stdout} stderr=${omitsPrev.stderr}`).toBe(0);
            expectRow(id, docOmits, kind, rowkind, true, true);
          });
        }
      }
      fr23Attempt(failures, nextId("omits-go-revision-marked"), () => {
        const id = `R-U2-${n}-omits-go-revision-marked`;
        expect(omitsPrev.status, `${id}: the marked run must publish; stdout=${omitsPrev.stdout} stderr=${omitsPrev.stderr}`).toBe(0);
        expect(docOmits, `${id}: the marked doc must exist`).not.toBeNull();
        expect((docOmits as Json).revision, `${id}: content changes rise the revision by 1 over revision 9`).toBe(10);
      });
      fr23Attempt(failures, nextId("lists-revision-unmarked"), () => {
        const id = `R-U2-${n}-lists-revision-unmarked`;
        let diff = "";
        if (listsPrev.status === 0 && existsSync(listsPrev.out)) {
          const again = readJson(listsPrev.out);
          const keys = [...new Set([...Object.keys(docLists), ...Object.keys(again)])]
            .filter((key) => !["revision", "published_at", "bench_commit"].includes(key));
          const changed = keys.filter((key) => JSON.stringify(docLists[key]) !== JSON.stringify(again[key]));
          diff = ` changedKeys=${changed.join(",")}`;
          for (const key of changed) {
            if (key === "rows") {
              const a = docLists.rows as Json[];
              const b = again.rows as Json[];
              const at = a.findIndex((row, i) => JSON.stringify(row) !== JSON.stringify(b[i]));
              diff += ` firstRowDiff=${at} prev=${JSON.stringify(a[at])} new=${JSON.stringify(b[at])}`;
            } else {
              diff += ` ${key}: prev=${JSON.stringify(docLists[key]).slice(0, 300)} new=${JSON.stringify(again[key]).slice(0, 300)}`;
            }
          }
        }
        expect(listsPrev.status, `${id}: an unmarked run over the same previous file must exit 3 with no content change;${diff} stdout=${listsPrev.stdout} stderr=${listsPrev.stderr}`).toBe(3);
      });

      const crossed: Array<{ state: string; doc: Json | null; withIdentity: boolean }> = [
        { state: "lists", doc: docLists, withIdentity: true },
        { state: "omits", doc: docOmits, withIdentity: true },
        { state: "missing", doc: docMissing, withIdentity: false },
        { state: "empty", doc: docEmpty, withIdentity: false },
      ];
      for (const cell of crossed) {
        for (const kind of FR24_KINDS) {
          if (cell.state === "omits" && kind.go) continue;
          for (const rowkind of ["counted", "uncounted", "noevidence"] as Fr24RowKind[]) {
            const id = nextId(`${cell.state}-${kind.id}-${rowkind}`);
            fr23Attempt(failures, id, () => expectRow(id, cell.doc, kind, rowkind, false, cell.withIdentity));
          }
        }
      }
      for (const kind of FR24_KINDS) {
        for (const rowkind of ["counted", "uncounted", "noevidence"] as Fr24RowKind[]) {
          const id = nextId(`return-${kind.id}-${rowkind}`);
          fr23Attempt(failures, id, () => {
            expect(returnRun.status, `${id}: a row returns when the catalog lists the base; stdout=${returnRun.stdout} stderr=${returnRun.stderr}`).toBe(0);
            expectRow(id, docReturn, kind, rowkind, false, true);
          });
        }
      }
      for (const [slug, result] of [["lists", listsRun], ["omits-prev", omitsPrev], ["missing", missingRun], ["empty", emptyRun], ["return", returnRun]] as Array<[string, RunResult]>) {
        const id = nextId(`strict-json-${slug}`);
        fr23Attempt(failures, id, () => {
          if (result.status !== 0) throw new Error(`${id}: run must exit 0 first; stdout=${result.stdout} stderr=${result.stderr}`);
          fr20AssertStrictJson(result.out, id);
        });
      }
      fr23Finish(failures, "EV-186");
    });
  });

  // EV-188 falsified by: a non-routed Go base staying counted, a changed request answer,
  // or a marked row staying marked when the catalog lists the base again.
  it("EV-188 U2 non-routed Go base marks, restores on return and changes the request state", async () => {
    await check("EV-188 U2 non-routed Go base and request answer state", () => {
      const goRoute = "opencode-go/fr24-req-go#high";
      const goBase = "opencode-go/fr24-req-go";
      const controlRoute = "opencode-go/fr24-req-control#high";
      const controlBase = "opencode-go/fr24-req-control";
      const claudeRoute = "claude-agent/fr24-req-go#high";
      const claudeBase = "claude-agent/fr24-req-go";
      const passList = (route: string): Json[] => [
        fr17Pass(route, 1, "complete", "2026-12-03", 90),
        fr17Pass(route, 2, "provisional", "2026-12-04", 80),
        fr17Pass(route, 3, "provisional", "2026-12-05", 70),
      ];
      const goPasses = passList(goRoute);
      const controlPasses = passList(controlRoute);
      const review = {
        set_id: "fixture-fr24-req",
        passes: [...goPasses, ...controlPasses],
        routes: [
          fr17Route(goRoute, "complete", goPasses),
          fr17Route(controlRoute, "complete", controlPasses),
          fr17Route(claudeRoute, "complete", []),
        ],
      };
      const scratch = makeScratch({
        homeRoutesRoutes: [claudeRoute, controlRoute],
        overrides: {
          "docs/assets/data/benchmark.json": { schema: 1, models: [] },
          "docs/assets/data/tracks.json": { tracks: {} },
          "docs/assets/data/real-work.json": {
            schema: "model-guide-real-work/2",
            source: { read_date: "2026-12-01", export_date: "2026-12-05" },
            producer: [] as Json[],
            checker: [] as Json[],
          },
          "docs/assets/data/review.json": review,
        },
      });
      const requestPath = join(scratch.inputs, "requests-fr24-req.json");
      writeJson(requestPath, [
        { id: "fr24-req-go", model_key: "fr24-req-go", effort: "high", role_type: "review", requested_at: "2026-12-01" },
        { id: "fr24-req-control", model_key: "fr24-req-control", effort: "high", role_type: "review", requested_at: "2026-12-01" },
      ]);
      const listsPath = join(scratch.inputs, "fr24-req-catalog-lists.json");
      writeJson(listsPath, {
        object: "list",
        data: [
          { id: goBase, canonical_id: "acme/fr24-req-go", family: "FR24ReqGo" },
          { id: controlBase, canonical_id: "acme/fr24-req-control", family: "FR24ReqControl" },
          { id: claudeBase, canonical_id: "anthropic/fr24-req-go", family: "FR24ReqClaude" },
        ],
      });
      const omitsPath = join(scratch.inputs, "fr24-req-catalog-omits.json");
      writeJson(omitsPath, {
        object: "list",
        data: [
          { id: controlBase, canonical_id: "acme/fr24-req-control", family: "FR24ReqControl" },
          { id: "opencode-go/fr24-req-dummy", canonical_id: "acme/fr24-req-dummy", family: "FR24ReqDummy" },
          { id: claudeBase, canonical_id: "anthropic/fr24-req-go", family: "FR24ReqClaude" },
        ],
      });
      const runWith = (catalogPath: string, prevPath: string | undefined, name: string): RunResult =>
        runExporter(scratch, [...fr24Args(scratch, catalogPath, prevPath), "--requests", requestPath], {}, name);
      const rowOf = (doc: Json, route: string, label: string): Row =>
        oneRow(doc, (r) => rowSuiteId(r) === "review" && rowRoutes(r).includes(route), label);
      const answerMap = (doc: Json): Record<string, Json> =>
        Object.fromEntries((doc.requests as Json[]).map((a) => [String(a.id), a]));

      const listsRun = runWith(listsPath, undefined, "evidence-fr24-188-lists.json");
      const docLists = expectGood(listsRun, "EV-188 lists run");
      const listsGo = rowOf(docLists, goRoute, "EV-188 lists go row");
      const listsControl = rowOf(docLists, controlRoute, "EV-188 lists control row");
      expect(listsGo.counted, "EV-188 lists go row counted").toBe(true);
      expect(rowReason(listsGo) || null, "EV-188 lists go row reason").toBeNull();
      expect(listsControl.counted, "EV-188 lists control row counted").toBe(true);
      const listsAnswers = answerMap(docLists);
      expect(listsAnswers["fr24-req-go"]?.state, "EV-188 lists go request state").toBe("scored");
      expect(listsAnswers["fr24-req-go"]?.date, "EV-188 lists go request date").toBe("2026-12-05");
      expect(listsAnswers["fr24-req-control"]?.state, "EV-188 lists control request state").toBe("scored");

      const prevListsPath = join(scratch.inputs, "fr24-req-prev-lists.json");
      writeText(prevListsPath, readFileSync(listsRun.out, "utf8"));
      const omitsRun = runWith(omitsPath, prevListsPath, "evidence-fr24-188-omits.json");
      const docOmits = expectGood(omitsRun, "EV-188 omits run");
      const omitsGo = rowOf(docOmits, goRoute, "EV-188 omits go row");
      const omitsControl = rowOf(docOmits, controlRoute, "EV-188 omits control row");
      expect(omitsGo.counted, "EV-188 omits non-routed go row counted").toBe(false);
      expect(rowReason(omitsGo), "EV-188 omits non-routed go row reason").toBe("model left the public catalog");
      expect(omitsGo.model?.canonical_id, "EV-188 omits non-routed go canonical_id kept").toBe("acme/fr24-req-go");
      expect(omitsGo.model?.family, "EV-188 omits non-routed go family kept").toBe("FR24ReqGo");
      expect(omitsGo.n, "EV-188 omits non-routed go n kept").toBe(listsGo.n);
      expect(fr24Scores(omitsGo), "EV-188 omits non-routed go scores kept").toEqual(fr24Scores(listsGo));
      expect(omitsGo.tokens ?? null, "EV-188 omits non-routed go tokens kept").toEqual(listsGo.tokens ?? null);
      expect(omitsControl.counted, "EV-188 omits control row counted").toBe(true);
      const omitsAnswers = answerMap(docOmits);
      expect(omitsAnswers["fr24-req-go"]?.state, "EV-188 omits go request state changes to scheduled").toBe("scheduled");
      expect(omitsAnswers["fr24-req-go"]?.date, "EV-188 omits go request routine date").toBe("2027-01-16");
      expect(omitsAnswers["fr24-req-control"]?.state, "EV-188 omits control request state stays scored").toBe("scored");
      expect(omitsAnswers["fr24-req-control"]?.date, "EV-188 omits control request date stays scored").toBe("2026-12-05");
      expect(
        (Object.keys(listsAnswers) as string[]).filter((id) => listsAnswers[id].state !== omitsAnswers[id].state),
        "EV-188 exactly one request changes state on the left mark",
      ).toEqual(["fr24-req-go"]);

      const prevOmitsPath = join(scratch.inputs, "fr24-req-prev-omits.json");
      writeText(prevOmitsPath, readFileSync(omitsRun.out, "utf8"));
      const returnRun = runWith(listsPath, prevOmitsPath, "evidence-fr24-188-return.json");
      const docReturn = expectGood(returnRun, "EV-188 return run");
      const returnGo = rowOf(docReturn, goRoute, "EV-188 return go row");
      expect(returnGo.counted, "EV-188 return non-routed go row counted").toBe(true);
      expect(rowReason(returnGo) || null, "EV-188 return non-routed go row reason").toBeNull();
      expect(returnGo.model?.canonical_id, "EV-188 return non-routed go canonical_id").toBe("acme/fr24-req-go");
      expect(returnGo.model?.family, "EV-188 return non-routed go family").toBe("FR24ReqGo");
      expect(fr24Scores(returnGo), "EV-188 return non-routed go scores kept").toEqual(fr24Scores(listsGo));
      const returnAnswers = answerMap(docReturn);
      expect(returnAnswers["fr24-req-go"]?.state, "EV-188 return go request state").toBe("scored");
      expect(returnAnswers["fr24-req-go"]?.date, "EV-188 return go request date").toBe("2026-12-05");
      expect(returnAnswers["fr24-req-control"]?.state, "EV-188 return control request state").toBe("scored");
      for (const [label, run] of [["lists", listsRun], ["omits", omitsRun], ["return", returnRun]] as Array<[string, RunResult]>) {
        fr20AssertStrictJson(run.out, `EV-188 ${label}`);
      }
    });
  });
});

describe("EV-187 export evidence source integer range", () => {
  const HUGE_TOKEN = "__FRTECH_HUGE_INT__";
  const HUGE_INT = "1" + "0".repeat(400);
  const BOUNDARY_TOKEN = "__FRTECH_BOUNDARY_INT__";
  const BOUNDARY_INT = (2n ** 1023n).toString();

  function textWithInt(value: unknown, token: string, literal: string): string {
    return JSON.stringify(value).replaceAll(`"${token}"`, literal);
  }

  function runSourceInt(token: string, literal: string, outName: string): { result: RunResult; doc: Json } {
    const benchmark = readJson(join(FIX, "benchmark.json"));
    const benchEntry = JSON.parse(JSON.stringify(benchmark.models[0])) as Json;
    benchEntry.id = "frtech-bench";
    benchEntry.name = "frtech-bench";
    benchEntry.provider_model = "opencode-go/frtech-bench#high";
    benchEntry.score.total = token;
    benchmark.models = [...benchmark.models, benchEntry];

    const tracks = readJson(join(FIX, "tracks.json"));
    const trackEntry = JSON.parse(JSON.stringify(tracks.tracks.bugfix.models[0])) as Json;
    trackEntry.slug = "frtech-total";
    trackEntry.model = "opencode-go/frtech-total#high";
    trackEntry.total = token;
    tracks.tracks.bugfix.models = [...tracks.tracks.bugfix.models, trackEntry];

    const route = "prov/frtech-score#high";
    const badPass = fr17Pass(route, 2, "provisional", "2026-12-02", 80);
    badPass.score = token;
    const passes = [
      fr17Pass(route, 1, "complete", "2026-12-01", 70),
      badPass,
      fr17Pass(route, 3, "provisional", "2026-12-03", 90),
    ];
    const review = {
      set_id: "frtech-review",
      passes,
      routes: [fr17Route(route, "complete", passes)],
    };

    const producer = fr17Producer("opencode-go/frtech-tasks", ["opencode-go/frtech-tasks#high"], 6);
    producer.tasks = token;
    const realDoc = {
      schema: "model-guide-real-work/2",
      source: { read_date: "2026-12-01", export_date: "2026-12-05" },
      producer: [producer],
      checker: [],
    };

    const scratch = makeScratch({
      overrideText: {
        "docs/assets/data/benchmark.json": textWithInt(benchmark, token, literal),
        "docs/assets/data/tracks.json": textWithInt(tracks, token, literal),
        "docs/assets/data/review.json": textWithInt(review, token, literal),
        "docs/assets/data/real-work.json": textWithInt(realDoc, token, literal),
      },
    });
    const result = runExporter(
      scratch,
      ["--clock", String(EXPECTED.clock), "--bench-commit", scratch.head, "--catalog", catalogForScratch(scratch)],
      {},
      outName,
    );
    const doc = expectGood(result, `EV-187 ${outName}`);
    return { result, doc };
  }

  // EV-187 falsified by: a 401-digit source integer exiting 1 with OverflowError.
  it("EV-187 401-digit source integers take the non-finite rule in all four fields", async () => {
    await check("EV-187 huge source integers", () => {
      const { result, doc } = runSourceInt(HUGE_TOKEN, HUGE_INT, "evidence-frtech-huge.json");
      expect(`${result.stdout}${result.stderr}`, "EV-187 huge integers must not raise OverflowError").not.toContain("OverflowError");
      expect(result.stderr, "EV-187 huge integers must not take the internal-error exit").not.toContain("internal error");

      const benchRow = oneRow(doc, (r) => rowKey(r) === "frtech-bench" && rowSuiteId(r) === "build", "EV-187 benchmark row");
      expect(benchRow.counted, "EV-187 huge score.total must not count").toBe(false);
      expect(rowReason(benchRow), "EV-187 huge score.total reason").toBe("non-finite score.total");

      const trackRow = oneRow(doc, (r) => rowKey(r) === "frtech-total" && rowSuiteId(r) === "bugfix", "EV-187 tracks row");
      expect(trackRow.counted, "EV-187 huge total must not count").toBe(false);
      expect(rowReason(trackRow), "EV-187 huge total reason").toBe("non-finite total");

      const reviewRow = fr17ReviewRow(doc, "frtech-score");
      expect(reviewRow.counted, "EV-187 huge review score must not count").toBe(false);
      expect(rowReason(reviewRow), "EV-187 huge review score reason").toBe("pass 2 non-finite score");

      const rwRow = oneRow(
        doc,
        (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "frtech-tasks",
        "EV-187 real-work row",
      );
      expect(rwRow.counted, "EV-187 huge tasks must not count").toBe(false);
      expect(rowReason(rwRow), "EV-187 huge tasks reason").toBe("non-finite tasks");
      expect(rwRow.tasks ?? null, "EV-187 huge tasks must publish null").toBeNull();

      fr20AssertStrictJson(result.out, "EV-187 huge");
    });
  });

  // EV-187 falsified by: a finite integer boundary value rejected as non-finite.
  it("EV-187 finite integer boundary values stay valid in all four fields", async () => {
    await check("EV-187 finite boundary integers", () => {
      const { result, doc } = runSourceInt(BOUNDARY_TOKEN, BOUNDARY_INT, "evidence-frtech-boundary.json");

      const benchRow = oneRow(doc, (r) => rowKey(r) === "frtech-bench" && rowSuiteId(r) === "build", "EV-187 boundary benchmark row");
      expect(benchRow.counted, "EV-187 boundary score.total must count").toBe(true);
      expect(rowReason(benchRow) || null, "EV-187 boundary score.total has no defect").toBeNull();

      const trackRow = oneRow(doc, (r) => rowKey(r) === "frtech-total" && rowSuiteId(r) === "bugfix", "EV-187 boundary tracks row");
      expect(trackRow.counted, "EV-187 boundary total must count").toBe(true);
      expect(rowReason(trackRow) || null, "EV-187 boundary total has no defect").toBeNull();

      const reviewRow = fr17ReviewRow(doc, "frtech-score");
      expect(reviewRow.counted, "EV-187 boundary review score must count").toBe(true);
      expect(rowReason(reviewRow) || null, "EV-187 boundary review score has no defect").toBeNull();

      const rwRow = oneRow(
        doc,
        (r) => r.area === "real_work" && r.role_type === "build" && rowKey(r) === "frtech-tasks",
        "EV-187 boundary real-work row",
      );
      expect(rwRow.counted, "EV-187 boundary tasks must count").toBe(true);
      expect(rowReason(rwRow) || null, "EV-187 boundary tasks has no defect").toBeNull();
      expect(typeof rwRow.tasks, "EV-187 boundary tasks publishes a number").toBe("number");
      expect(Number.isFinite(rwRow.tasks as number), "EV-187 boundary tasks stays finite").toBe(true);

      fr20AssertStrictJson(result.out, "EV-187 boundary");
    });
  });
});

describe("TD-1.2 run record path input validation", () => {
  const GOOD_DATE = "2026-12-03";
  const GOOD_CREATED = Date.UTC(2026, 11, 3, 12, 0, 0);

  function writeRunArtifacts(dir: string, created: number, variant: string): void {
    writeJson(join(dir, "artifacts/executor/session-export.json"), {
      info: { time: { created }, model: { variant } },
    });
    writeJson(join(dir, "artifacts/execution-identity.json"), {
      variant,
      model_ref: "prov/model",
      cli_flags: { "--model": "prov/model#high" },
    });
  }

  const driver = [
    "import builtins, importlib.util, json, sys",
    "exporter, runs_dir, cases_path = sys.argv[1], sys.argv[2], sys.argv[3]",
    "spec = importlib.util.spec_from_file_location('export_evidence', exporter)",
    "mod = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(mod)",
    "with open(cases_path, encoding='utf-8') as handle:",
    "    cases = json.load(handle)",
    "reads = []",
    "real_open = builtins.open",
    "def spy(path, *args, **kwargs):",
    "    reads.append(str(path))",
    "    return real_open(path, *args, **kwargs)",
    "builtins.open = spy",
    "results = []",
    "for value in cases['unsafe']:",
    "    reads.clear()",
    "    date = mod.run_record_date(runs_dir, value)",
    "    effort = mod.run_record_effort(runs_dir, value)",
    "    results.append({'value': value, 'date': date, 'effort': effort, 'reads': list(reads)})",
    "good = []",
    "for value in cases['good']:",
    "    reads.clear()",
    "    date = mod.run_record_date(runs_dir, value)",
    "    effort = mod.run_record_effort(runs_dir, value)",
    "    good.append({'value': value, 'date': date, 'effort': effort, 'reads': list(reads)})",
    "print(json.dumps({'unsafe': results, 'good': good}))",
  ].join("\n");

  // TD-1.2 falsified by: a traversal id reading a synthetic file outside runs_dir.
  it("TD-1.2 run_record_date and run_record_effort reject unsafe run ids without a read", async () => {
    await check("TD-1.2 unsafe run ids", () => {
      const root = mkdtempSync(join(tmpdir(), "bench-evidence-run-id-"));
      try {
        const runsDir = join(root, "runs");
        const goodIds = ["a-alpha1-r1", "bf-a-solo-r1", "run_ok-2"];
        for (const id of goodIds) writeRunArtifacts(join(runsDir, id), GOOD_CREATED, "high");
        writeRunArtifacts(join(runsDir, "..", "outside"), Date.UTC(2026, 11, 5, 12, 0, 0), "high");
        writeRunArtifacts(runsDir, GOOD_CREATED, "high");
        writeRunArtifacts(root, Date.UTC(2026, 11, 4, 12, 0, 0), "high");

        const unsafeIds: unknown[] = [
          null, 123, 4.5, true, [], {}, { run_id: "a-alpha1-r1" },
          "",
          ".",
          "..",
          "../outside",
          "..\\outside",
          "run/../outside",
          "run\\..\\outside",
          "run/sub",
          "run\\sub",
          "a/",
          "a\\",
          join(root, "outside"),
          "C:\\outside\\run",
          "C:/outside/run",
          "\\\\server\\share\\run",
          "//server/share/run",
          "C:outside",
          "run..outside",
        ];

        const casesPath = join(root, "cases.json");
        writeJson(casesPath, { unsafe: unsafeIds, good: goodIds });
        const res = spawnSync("python3", ["-I", "-c", driver, EXPORTER, runsDir, casesPath], {
          encoding: "utf8",
          timeout: 60_000,
        });
        expect(res.status, `TD-1.2 driver must exit 0; stderr=${res.stderr}`).toBe(0);
        const out = JSON.parse(String(res.stdout)) as {
          unsafe: Array<{ date: string | null; effort: string | null; reads: string[] }>;
          good: Array<{ value: string; date: string | null; effort: string | null; reads: string[] }>;
        };

        expect(out.unsafe.length, "TD-1.2 every unsafe case runs").toBe(unsafeIds.length);
        for (let index = 0; index < unsafeIds.length; index += 1) {
          const entry = out.unsafe[index];
          const label = `TD-1.2 unsafe ${JSON.stringify(unsafeIds[index])}`;
          expect(entry.date, `${label} date must be None`).toBeNull();
          expect(entry.effort, `${label} effort must be None`).toBeNull();
          expect(entry.reads, `${label} must not read any file`).toEqual([]);
        }

        expect(out.good.map((entry) => entry.value), "TD-1.2 good run ids stay ordered").toEqual(goodIds);
        for (const entry of out.good) {
          const label = `TD-1.2 good ${entry.value}`;
          expect(entry.date, `${label} date`).toBe(GOOD_DATE);
          expect(entry.effort, `${label} effort`).toBe("high");
          expect(entry.reads.length, `${label} reads its run record`).toBeGreaterThan(0);
          for (const readPath of entry.reads) {
            const resolved = resolve(readPath);
            expect(resolved.startsWith(resolve(runsDir) + sep), `${label} reads only inside runs_dir: ${readPath}`).toBe(true);
          }
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });
});

describe("TD-1.12 merged tracks entries keep source defects", () => {
  const trackEntry = (runId: string, score: number, mutate?: (entry: Json) => void): Json => {
    const entry: Json = {
      slug: "td112-track",
      model: "opencode-go/td112-track#high",
      total: score,
      fixture_revision: 2,
      run_id: runId,
      repeats: { n: 1, runs: [runId], totals: [score], median: score, worst: score },
      evidence_date: "2026-12-02",
    };
    mutate?.(entry);
    return entry;
  };

  // TD-1.12 falsified by: the second tracks entry defect evaluated only on a repeated run id.
  it("TD-1.12 every merged tracks entry contributes its defect with distinct run ids", async () => {
    await check("TD-1.12 merged tracks entry defects", () => {
      const cases: Array<{
        name: string;
        entries: Json[];
        reason: string;
        runIds: string[];
        scores: number[];
        worst: number;
        median: number;
      }> = [
        {
          name: "second malformed",
          entries: [
            trackEntry("tt-a-td112-r1", 90),
            trackEntry("tt-b-td112-r2", 80, (entry) => { delete entry.total; }),
          ],
          reason: "missing total",
          runIds: ["tt-a-td112-r1", "tt-b-td112-r2"],
          scores: [90, 80],
          worst: 80,
          median: 85,
        },
        {
          name: "third malformed",
          entries: [
            trackEntry("tt-a-td112-t1", 90),
            trackEntry("tt-b-td112-t2", 80),
            trackEntry("tt-b-td112-t3", 70, (entry) => { delete entry.total; }),
          ],
          reason: "missing total",
          runIds: ["tt-a-td112-t1", "tt-b-td112-t2", "tt-b-td112-t3"],
          scores: [90, 80, 70],
          worst: 70,
          median: 80,
        },
        {
          name: "earlier defect kept",
          entries: [
            trackEntry("tt-a-td112-e1", 90, (entry) => { delete entry.total; }),
            trackEntry("tt-b-td112-e2", 80),
          ],
          reason: "missing total",
          runIds: ["tt-a-td112-e1", "tt-b-td112-e2"],
          scores: [90, 80],
          worst: 80,
          median: 85,
        },
      ];
      for (const testCase of cases) {
        const tracksDoc = readJson(join(FIX, "tracks-two-arms.json"));
        tracksDoc.tracks.tests.models = testCase.entries;
        const scratch = makeScratch({ overrides: { "docs/assets/data/tracks.json": tracksDoc } });
        const { doc } = goodRun(scratch);
        const row = oneRow(
          doc,
          (r) => rowKey(r) === "td112-track" && rowSuiteId(r) === "tests",
          `TD-1.12 ${testCase.name}`,
        );
        expect(row.counted, `TD-1.12 ${testCase.name}: row must not count`).toBe(false);
        expect(rowReason(row), `TD-1.12 ${testCase.name}: reason`).toBe(testCase.reason);
        expect(row.n, `TD-1.12 ${testCase.name}: n keeps all runs`).toBe(testCase.runIds.length);
        expect(row.worst, `TD-1.12 ${testCase.name}: worst keeps live scores`).toBe(testCase.worst);
        expect(row.median, `TD-1.12 ${testCase.name}: median keeps live scores`).toBe(testCase.median);
        const runs = (row.runs as Json[]) ?? [];
        expect(runs.map((run) => run.run_id), `TD-1.12 ${testCase.name}: run ids`).toEqual(testCase.runIds);
        expect(runs.map((run) => run.score), `TD-1.12 ${testCase.name}: run scores`).toEqual(testCase.scores);
      }
    });
  });
});
