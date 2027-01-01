import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

type Json = Record<string, any>;

const ROOT = resolve(import.meta.dirname, "../../..");
const HARNESS = resolve(ROOT, "harness");
const FIX = resolve(HARNESS, "tests/meta/fixtures/evidence");
const EXPORTER = resolve(HARNESS, "export-evidence.py");
const LIVE_EVIDENCE = resolve(ROOT, "docs/assets/data/evidence.json");
const REAL_WORK_TS = resolve(HARNESS, "model-guide/real-work.ts");
const PREVIOUS = join(FIX, "previous.json");
const CATALOG = join(FIX, "catalog.json");
const SEVENTH = "docs/assets/data/evidence.json";

const EXPECTED = readJson(join(FIX, "expected.json"));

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

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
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
let LIVE_HASH_BEFORE = "";

function scratchGitEnv(scratch: Scratch): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: scratch.home,
    XDG_CONFIG_HOME: join(scratch.home, ".config"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(scratch.home, ".gitconfig"),
    GIT_CONFIG_SYSTEM: join(scratch.home, ".gitconfig-system"),
  };
}

function childEnv(scratch: Scratch): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: scratch.home,
  };
}

function git(repo: string, env: Record<string, string>, args: string[]): string {
  const res = spawnSync("git", args, { cwd: repo, env, encoding: "utf8" });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr} ${res.stdout}`);
  return String(res.stdout).trim();
}

function makeScratch(evidence?: unknown | string): Scratch {
  const root = mkdtempSync(join(tmpdir(), "bench-previous-"));
  const repo = join(root, "repo");
  const home = join(root, "home");
  const outDir = join(root, "out");
  const inputs = join(root, "inputs");
  mkdirSync(join(repo, "docs/assets/data"), { recursive: true });
  mkdirSync(join(repo, "harness/model-guide"), { recursive: true });
  mkdirSync(join(home, ".config/ra-quota"), { recursive: true });
  mkdirSync(outDir, { recursive: true });
  mkdirSync(inputs, { recursive: true });
  cpSync(EXPORTER, join(repo, "harness/export-evidence.py"));
  cpSync(REAL_WORK_TS, join(repo, "harness/model-guide/real-work.ts"));
  const revisionsTs = resolve(HARNESS, "revisions.ts");
  if (existsSync(revisionsTs)) cpSync(revisionsTs, join(repo, "harness/revisions.ts"));
  const fixtureRuns = join(FIX, "runs");
  if (existsSync(fixtureRuns)) cpSync(fixtureRuns, join(repo, "runs"), { recursive: true });
  const defaults: Record<string, string> = {
    "docs/assets/data/benchmark.json": join(FIX, "benchmark.json"),
    "docs/assets/data/tracks.json": join(FIX, "tracks.json"),
    "docs/assets/data/review.json": join(FIX, "review.json"),
    "docs/assets/data/real-work.json": join(FIX, "real-work.json"),
    "harness/model-guide/routes.json": join(FIX, "model-guide-routes.json"),
  };
  for (const [rel, src] of Object.entries(defaults)) cpSync(src, join(repo, rel));
  cpSync(join(FIX, "routes.json"), join(home, ".config/ra-quota/routes.json"));
  if (evidence !== undefined) {
    if (typeof evidence === "string") writeText(join(repo, SEVENTH), evidence);
    else writeJson(join(repo, SEVENTH), evidence);
  }
  const env = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
    GIT_CONFIG_SYSTEM: join(home, ".gitconfig-system"),
  };
  git(repo, env, ["init", "-q"]);
  git(repo, env, ["config", "user.email", "red@example.invalid"]);
  git(repo, env, ["config", "user.name", "Red Fixture"]);
  git(repo, env, ["add", "-A"]);
  git(repo, env, ["commit", "-qm", "fixture inputs"]);
  const head = git(repo, env, ["rev-parse", "HEAD"]);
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

function runOut(scratch: Scratch, out: string, args: string[]): RunResult {
  const res = spawnSync("python3", ["harness/export-evidence.py", "--out", out, ...args], {
    cwd: scratch.repo,
    env: childEnv(scratch),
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

function flagRun(scratch: Scratch, previousPath: string, outName: string): RunResult {
  const out = join(scratch.outDir, outName);
  return runOut(scratch, out, [
    "--clock", String(EXPECTED.clock),
    "--bench-commit", scratch.head,
    "--catalog", CATALOG,
    "--previous", previousPath,
  ]);
}

function treeRun(scratch: Scratch): RunResult {
  const out = join(scratch.repo, SEVENTH);
  return runOut(scratch, out, [
    "--clock", String(EXPECTED.clock),
    "--bench-commit", scratch.head,
    "--catalog", CATALOG,
    "--job-output", SEVENTH,
  ]);
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

beforeAll(() => {
  LIVE_HASH_BEFORE = sha256(LIVE_EVIDENCE);
});

afterAll(() => {
  for (const scratch of SCRATCHES) rmSync(scratch.root, { recursive: true, force: true });
});

describe("previous evidence validation", () => {
  it("PV-1 one rule accepts a valid previous document in both reads", () => {
    const flagScratch = makeScratch();
    const viaFlag = flagRun(flagScratch, PREVIOUS, "pv1-flag.json");
    expect(viaFlag.status, `stdout=${viaFlag.stdout} stderr=${viaFlag.stderr}`).toBe(0);
    expect(readJson(viaFlag.out).revision).toBe(5);

    const treeScratch = makeScratch(readJson(PREVIOUS));
    const viaTree = treeRun(treeScratch);
    expect(viaTree.status, `stdout=${viaTree.stdout} stderr=${viaTree.stderr}`).toBe(0);
    expect(readJson(viaTree.out).revision).toBe(5);
  });

  it("PV-2 a bad schema exits 2 in both reads and a placeholder stays ignored", () => {
    const base = readJson(PREVIOUS);
    const treeScratch = makeScratch(base);
    const treePath = join(treeScratch.repo, SEVENTH);
    const badSchemas: unknown[] = ["bench-evidence/2", "", 1, null];
    badSchemas.forEach((schema, index) => {
      const doc = { ...cloneJson(base), schema };
      const prevPath = join(treeScratch.inputs, `pv2-flag-${index}.json`);
      writeJson(prevPath, doc);
      const viaFlag = flagRun(treeScratch, prevPath, `pv2-flag-${index}.json`);
      expect(viaFlag.status, `schema ${String(schema)} flag stdout=${viaFlag.stdout} stderr=${viaFlag.stderr}`).toBe(2);
      expect(existsSync(viaFlag.out)).toBe(false);

      writeJson(treePath, doc);
      const before = readFileSync(treePath, "utf8");
      const viaTree = treeRun(treeScratch);
      expect(viaTree.status, `schema ${String(schema)} tree stdout=${viaTree.stdout} stderr=${viaTree.stderr}`).toBe(2);
      expect(readFileSync(treePath, "utf8")).toBe(before);
    });

    const missing = { ...cloneJson(base) } as Json;
    delete missing.schema;
    const missingPath = join(treeScratch.inputs, "pv2-missing.json");
    writeJson(missingPath, missing);
    const missingFlag = flagRun(treeScratch, missingPath, "pv2-missing.json");
    expect(missingFlag.status, `missing schema flag stdout=${missingFlag.stdout} stderr=${missingFlag.stderr}`).toBe(2);
    expect(existsSync(missingFlag.out)).toBe(false);

    const placeholder = makeScratch({});
    const placeholderRun = treeRun(placeholder);
    expect(placeholderRun.status, `placeholder stdout=${placeholderRun.stdout} stderr=${placeholderRun.stderr}`).toBe(0);
    expect(readJson(placeholderRun.out).revision).toBe(1);
  });

  it("PV-3 a bad revision exits 2 in both reads", () => {
    const base = readJson(PREVIOUS);
    const scratch = makeScratch(base);
    const treePath = join(scratch.repo, SEVENTH);
    const badRevisions: unknown[] = ["9", 0, -1, true, 4.5, null];
    badRevisions.forEach((revision, index) => {
      const doc = { ...cloneJson(base), revision };
      const prevPath = join(scratch.inputs, `pv3-flag-${index}.json`);
      writeJson(prevPath, doc);
      const viaFlag = flagRun(scratch, prevPath, `pv3-flag-${index}.json`);
      expect(viaFlag.status, `revision ${String(revision)} flag stdout=${viaFlag.stdout} stderr=${viaFlag.stderr}`).toBe(2);
      expect(existsSync(viaFlag.out)).toBe(false);

      writeJson(treePath, doc);
      const before = readFileSync(treePath, "utf8");
      const viaTree = treeRun(scratch);
      expect(viaTree.status, `revision ${String(revision)} tree stdout=${viaTree.stdout} stderr=${viaTree.stderr}`).toBe(2);
      expect(readFileSync(treePath, "utf8")).toBe(before);
    });
  });

  it("PV-4 tampered numeric fields exit 2 in both reads", () => {
    const base = readJson(PREVIOUS) as Json;
    const rating = {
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
    const realRow = {
      model: { key: "alpha-1", canonical_id: null, family: null },
      effort: "high",
      role_type: "build",
      area: "real_work",
      suite: null,
      evidence_date: "2026-12-03",
      routes: ["prov-alpha/alpha-1#high"],
      counted: true,
      not_counted_reason: null,
      window: { from: "2026-12-01", to: "2026-12-03" },
      tasks: 6,
      known: 6,
      accepted: 6,
      first_round_accepted: 6,
      rework_rounds: 0,
      gate_runs: 3,
      escapes: 0,
      provider_errors: 0,
      tokens: null,
    };
    const mutations: Array<{ name: string; mutate: (doc: Json) => void; raw?: (text: string) => string }> = [
      { name: "row n string", mutate: (doc) => { doc.rows[0].n = "2"; } },
      { name: "row n negative", mutate: (doc) => { doc.rows[0].n = -1; } },
      { name: "row n float", mutate: (doc) => { doc.rows[0].n = 1.5; } },
      { name: "row n null", mutate: (doc) => { doc.rows[0].n = null; } },
      { name: "row worst string", mutate: (doc) => { doc.rows[0].worst = "88"; } },
      { name: "row median boolean", mutate: (doc) => { doc.rows[0].median = true; } },
      { name: "run score string", mutate: (doc) => { doc.rows[0].runs[0].score = "88"; } },
      { name: "run score boolean", mutate: (doc) => { doc.rows[0].runs[0].score = true; } },
      { name: "quote tokens negative", mutate: (doc) => { doc.rows[0].tokens.input = -1; } },
      { name: "quote tokens string", mutate: (doc) => { doc.rows[0].tokens.output = "2"; } },
      { name: "quote tokens object", mutate: (doc) => { doc.rows[0].tokens = "bad"; } },
      { name: "run tokens boolean", mutate: (doc) => { doc.rows[0].runs[0].tokens.cache_read = true; } },
      { name: "real-work tasks string", mutate: (doc) => { doc.rows.push(cloneJson(realRow)); doc.rows[doc.rows.length - 1].tasks = "6"; } },
      { name: "real-work known boolean", mutate: (doc) => { doc.rows.push(cloneJson(realRow)); doc.rows[doc.rows.length - 1].known = true; } },
      { name: "real-work accepted negative", mutate: (doc) => { doc.rows.push(cloneJson(realRow)); doc.rows[doc.rows.length - 1].accepted = -1; } },
      { name: "real-work first round string", mutate: (doc) => { doc.rows.push(cloneJson(realRow)); doc.rows[doc.rows.length - 1].first_round_accepted = "6"; } },
      { name: "real-work rework float", mutate: (doc) => { doc.rows.push(cloneJson(realRow)); doc.rows[doc.rows.length - 1].rework_rounds = 1.5; } },
      { name: "real-work pass_rate string", mutate: (doc) => { doc.rows.push(cloneJson(realRow)); doc.rows[doc.rows.length - 1].pass_rate = "0.5"; } },
      { name: "row suite revision string", mutate: (doc) => { doc.rows[0].suite.revision = "2"; } },
      { name: "suite revision boolean", mutate: (doc) => { doc.suites[0].revision = true; } },
      { name: "rating string", mutate: (doc) => { doc.ratings = [cloneJson(rating)]; doc.ratings[0].rating = "0.5"; } },
      { name: "rating low boolean", mutate: (doc) => { doc.ratings = [cloneJson(rating)]; doc.ratings[0].low = true; } },
      { name: "rating high null", mutate: (doc) => { doc.ratings = [cloneJson(rating)]; doc.ratings[0].high = null; } },
      { name: "rating duels string", mutate: (doc) => { doc.ratings = [cloneJson(rating)]; doc.ratings[0].duels = "12"; } },
      { name: "rating duels negative", mutate: (doc) => { doc.ratings = [cloneJson(rating)]; doc.ratings[0].duels = -1; } },
      { name: "rating cost null", mutate: (doc) => { doc.ratings = [cloneJson(rating)]; doc.ratings[0].cost = null; } },
      { name: "rating cost accepted string", mutate: (doc) => { doc.ratings = [cloneJson(rating)]; doc.ratings[0].cost.accepted = "7"; } },
      { name: "rating cost accepted negative", mutate: (doc) => { doc.ratings = [cloneJson(rating)]; doc.ratings[0].cost.accepted = -1; } },
      { name: "rating cost tokens negative", mutate: (doc) => { doc.ratings = [cloneJson(rating)]; doc.ratings[0].cost.tokens_in = -1; } },
      { name: "rating cost coverage boolean", mutate: (doc) => { doc.ratings = [cloneJson(rating)]; doc.ratings[0].cost.coverage = true; } },
      { name: "rating cost coverage above one", mutate: (doc) => { doc.ratings = [cloneJson(rating)]; doc.ratings[0].cost.coverage = 2; } },
      { name: "rating cost points string", mutate: (doc) => { doc.ratings = [cloneJson(rating)]; doc.ratings[0].cost.points_total = "1"; } },
      { name: "median NaN", mutate: () => {}, raw: (text) => text.replace('"median": 90', '"median": NaN') },
      { name: "worst Infinity", mutate: () => {}, raw: (text) => text.replace('"worst": 88', '"worst": Infinity') },
      { name: "revision huge integer", mutate: () => {}, raw: (text) => text.replace('"revision": 4', `"revision": 1${"0".repeat(400)}`) },
    ];
    const scratch = makeScratch(base);
    const treePath = join(scratch.repo, SEVENTH);
    mutations.forEach((mutation, index) => {
      const doc = cloneJson(base);
      mutation.mutate(doc);
      const text = mutation.raw ? mutation.raw(JSON.stringify(doc, null, 2)) : `${JSON.stringify(doc, null, 2)}\n`;
      const prevPath = join(scratch.inputs, `pv4-flag-${index}.json`);
      writeText(prevPath, text);
      const viaFlag = flagRun(scratch, prevPath, `pv4-flag-${index}.json`);
      expect(viaFlag.status, `${mutation.name} flag stdout=${viaFlag.stdout} stderr=${viaFlag.stderr}`).toBe(2);
      expect(existsSync(viaFlag.out), `${mutation.name}: flag must write no file`).toBe(false);

      writeText(treePath, text);
      const before = readFileSync(treePath, "utf8");
      const viaTree = treeRun(scratch);
      expect(viaTree.status, `${mutation.name} tree stdout=${viaTree.stdout} stderr=${viaTree.stderr}`).toBe(2);
      expect(readFileSync(treePath, "utf8"), `${mutation.name}: tree must write nothing`).toBe(before);
    });
  });

  it("PV-5 real tracked evidence is accepted in both reads and stays read-only", () => {
    const live = readJson(LIVE_EVIDENCE);
    const scratch = makeScratch();
    const viaFlag = flagRun(scratch, LIVE_EVIDENCE, "pv5-flag.json");
    expect(viaFlag.status, `stdout=${viaFlag.stdout} stderr=${viaFlag.stderr}`).toBe(0);
    expect(readJson(viaFlag.out).revision).toBe(Number(live.revision) + 1);
    expect(sha256(LIVE_EVIDENCE)).toBe(LIVE_HASH_BEFORE);

    const treeScratch = makeScratch(live);
    const viaTree = treeRun(treeScratch);
    expect(viaTree.status, `stdout=${viaTree.stdout} stderr=${viaTree.stderr}`).toBe(0);
    expect(readJson(viaTree.out).revision).toBe(Number(live.revision) + 1);
    expect(sha256(LIVE_EVIDENCE)).toBe(LIVE_HASH_BEFORE);
  });

  it("PV-6 a broken previous document exits 2 in both reads and keeps the tree file", () => {
    const base = readJson(PREVIOUS);
    const missingSchema = { ...cloneJson(base) } as Json;
    delete missingSchema.schema;
    const cases: Array<{ name: string; text: string }> = [
      { name: "missing schema", text: `${JSON.stringify(missingSchema, null, 2)}\n` },
      { name: "malformed JSON", text: "{not json\n" },
      { name: "array", text: "[]\n" },
      { name: "number", text: "7\n" },
      { name: "null", text: "null\n" },
      { name: "string", text: "\"previous\"\n" },
    ];
    const scratch = makeScratch(base);
    const treePath = join(scratch.repo, SEVENTH);
    cases.forEach((entry, index) => {
      const prevPath = join(scratch.inputs, `pv6-flag-${index}.json`);
      writeText(prevPath, entry.text);
      const viaFlag = flagRun(scratch, prevPath, `pv6-flag-${index}.json`);
      expect(viaFlag.status, `${entry.name} flag stdout=${viaFlag.stdout} stderr=${viaFlag.stderr}`).toBe(2);
      expect(existsSync(viaFlag.out), `${entry.name}: flag must write no file`).toBe(false);

      writeText(treePath, entry.text);
      const before = readFileSync(treePath, "utf8");
      const viaTree = treeRun(scratch);
      expect(viaTree.status, `${entry.name} tree stdout=${viaTree.stdout} stderr=${viaTree.stderr}`).toBe(2);
      expect(readFileSync(treePath, "utf8"), `${entry.name}: tree must preserve the file`).toBe(before);
    });
  });
});
