/**
 * Tests for the duel ratings token helper, the default token database read, the
 * evidence schema check and the self-duel rule (track duel_ratings_20261207).
 *
 * Each case uses a scratch folder only. No case writes the default cost database.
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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const HARNESS = resolve(ROOT, "harness");
const MODULE = resolve(HARNESS, "duel_ratings.py");

type Json = Record<string, any>;

const DIRS: string[] = [];

afterAll(() => {
  for (const dir of DIRS) rmSync(dir, { recursive: true, force: true });
});

function scratchDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "bench-duel-tokens-"));
  DIRS.push(dir);
  return dir;
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function readJson(path: string): Json {
  return JSON.parse(readFileSync(path, "utf8")) as Json;
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function baseEnv(extra: Record<string, string> = {}): Record<string, string> {
  return { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8", ...extra };
}

function makeDb(path: string, rows: Array<[number, string, number, number]>): void {
  const py = `
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute("CREATE TABLE run_cost (run_id INTEGER NOT NULL, route TEXT NOT NULL, calls INTEGER NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL, PRIMARY KEY (run_id, route))")
for arg in sys.argv[2:]:
    run_id, route, tin, tout = arg.split("|")
    db.execute("INSERT INTO run_cost (run_id, route, calls, input, output) VALUES (?, ?, 1, ?, ?)", (int(run_id), route, int(tin), int(tout)))
db.commit()
`;
  const args = rows.map((row) => `${row[0]}|${row[1]}|${row[2]}|${row[3]}`);
  const res = spawnSync("python3", ["-c", py, path, ...args], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`sqlite setup failed: ${res.stderr}`);
}

function runTokens(
  args: string[],
  env: Record<string, string> = baseEnv(),
): { status: number | null; stderr: string; stdout: string } {
  const res = spawnSync("python3", ["-I", "-B", MODULE, "tokens", ...args], {
    encoding: "utf8",
    timeout: 30_000,
    env,
  });
  return { status: res.status, stderr: String(res.stderr ?? ""), stdout: String(res.stdout ?? "") };
}

function runPublish(
  script: string,
  args: string[],
  env: Record<string, string>,
): { status: number | null; stderr: string; stdout: string } {
  const res = spawnSync("python3", ["-I", "-B", script, "publish", ...args], {
    encoding: "utf8",
    timeout: 60_000,
    env,
  });
  return {
    status: res.status,
    stderr: String(res.stderr ?? ""),
    stdout: String(res.stdout ?? ""),
  };
}

let RUN_SERIAL = 700_000;

function mkSide(modelKey: string, effort: string, verdict: string): Json {
  RUN_SERIAL += 1;
  return {
    run_id: RUN_SERIAL,
    binding: "bound",
    effort,
    model_key: modelKey,
    pure: true,
    route: `fixture/${modelKey}#${effort}`,
    verdict,
    free: false,
  };
}

function mkDuel(
  id: string,
  roleType: string,
  a: [string, string],
  b: [string, string],
  outcome: "a" | "b" | "tie",
  date: string,
): Json {
  const verdicts: Record<"a" | "b" | "tie", [string, string]> = {
    a: ["pass", "fail"],
    b: ["fail", "pass"],
    tie: ["pass", "pass"],
  };
  const [verdictA, verdictB] = verdicts[outcome];
  return {
    id,
    date,
    kind: roleType,
    role: roleType === "review" ? "review-a" : "coder-a",
    role_type: roleType,
    outcome,
    counted: true,
    not_counted_reason: null,
    a: mkSide(a[0], a[1], verdictA),
    b: mkSide(b[0], b[1], verdictB),
  };
}

function buildDuels(): Json[] {
  const outcomes: Array<"a" | "b" | "tie"> = ["a", "b", "tie", "a"];
  const duels: Json[] = [];
  let serial = 0;
  for (const opp of ["m-beta", "m-gamma", "m-delta"]) {
    for (let index = 0; index < outcomes.length; index += 1) {
      serial += 1;
      const day = String(20 + (serial % 10)).padStart(2, "0");
      duels.push(mkDuel(`t-${serial}`, "build", ["m-alpha", "high"], [opp, "high"], outcomes[index], `2026-11-${day}`));
    }
  }
  return duels;
}

function tokenFor(runId: number): { input: number; output: number } {
  return { input: 10 + (runId % 7), output: 2 + (runId % 5) };
}

function expectedCost(results: Json[], modelKey: string, effort: string): Json {
  let accepted = 0;
  let tokensIn = 0;
  let tokensOut = 0;
  for (const duel of results) {
    for (const name of ["a", "b"]) {
      const side = duel[name];
      if (side.model_key !== modelKey || side.effort !== effort) continue;
      if (side.verdict === "pass") accepted += 1;
      const record = tokenFor(Number(side.run_id));
      tokensIn += record.input;
      tokensOut += record.output;
    }
  }
  return { accepted, tokens_in: tokensIn, tokens_out: tokensOut };
}

function setupPublish(): { dir: string; evidence: string; duels: string; results: Json[] } {
  const dir = scratchDir();
  const evidence = join(dir, "evidence.json");
  const duels = join(dir, "duels.json");
  const results = buildDuels();
  writeJson(evidence, {
    schema: "bench-evidence/1",
    rows: [],
    requests: [],
    ratings: [],
    real_work_filter: "cost-order/run_check/1",
  });
  writeJson(duels, { schema: "duel-results/1", results });
  return { dir, evidence, duels, results };
}

describe("duel ratings token helper", () => {
  it("TR-1 sums the stored run token counts per run id", () => {
    const dir = scratchDir();
    const db = join(dir, "cost-order.sqlite");
    makeDb(db, [
      [10001, "route/a", 120, 30],
      [10002, "route/b", 40, 5],
      [10002, "route/c", 15, 7],
    ]);
    const out = join(dir, "tokens.json");
    expect(runTokens(["--out", out, "--db", db]).status).toBe(0);
    expect(existsSync(out)).toBe(true);
    const table = JSON.parse(readFileSync(out, "utf8"));
    expect(table).toEqual({
      "10001": { input: 120, output: 30 },
      "10002": { input: 55, output: 12 },
    });
  });

  it("TR-2 bad database input exits 2 with one line and writes nothing", () => {
    const dir = scratchDir();
    const out = join(dir, "tokens.json");
    const run = runTokens(["--out", out, "--db", join(dir, "absent.sqlite")]);
    expect(run.status).toBe(2);
    expect(run.stderr.trim().split("\n").length).toBe(1);
    expect(run.stderr).not.toContain("Traceback");
    expect(existsSync(out)).toBe(false);
  });

  it("TR-3 publish reads the default cost database through DUEL_RATINGS_COST_DB", () => {
    const { dir, evidence, duels, results } = setupPublish();
    const db = join(dir, "cost-order.sqlite");
    const rows: Array<[number, string, number, number]> = [];
    for (const duel of results) {
      for (const name of ["a", "b"]) {
        const side = duel[name];
        const record = tokenFor(Number(side.run_id));
        rows.push([Number(side.run_id), String(side.route), record.input, record.output]);
      }
    }
    makeDb(db, rows);
    chmodSync(db, 0o444);
    const hashBefore = sha256(db);
    const statBefore = statSync(db);
    const listBefore = readdirSync(dir).sort();
    const env = baseEnv({ HOME: join(dir, "home"), DUEL_RATINGS_COST_DB: db });
    const run = runPublish(
      MODULE,
      ["--duel-results", duels, "--evidence", evidence, "--export-date", "2026-12-19"],
      env,
    );
    expect(run.status, `publish exit; stderr=${run.stderr}`).toBe(0);
    const doc = readJson(evidence);
    expect(doc.ratings.length).toBe(1);
    const entry = doc.ratings[0];
    expect(entry.model.key).toBe("m-alpha");
    expect(entry.effort).toBe("high");
    expect(entry.cost).toEqual(expectedCost(results, "m-alpha", "high"));
    expect(typeof entry.cost.tokens_in).toBe("number");
    const keys = Object.keys(doc);
    const tail = keys.slice(keys.indexOf("rows"));
    expect(tail).toEqual(["rows", "requests", "ratings", "ratings_window", "real_work_filter"]);
    expect(sha256(db), "the default cost database stays unchanged").toBe(hashBefore);
    expect(statSync(db).mtimeMs).toBe(statBefore.mtimeMs);
    expect(readdirSync(dir).sort(), "no sqlite sidecar file appears").toEqual(listBefore);
  });

  it("TR-4 publish keeps tokens null when the default cost database is absent", () => {
    const { dir, evidence, duels, results } = setupPublish();
    const env = baseEnv({
      HOME: join(dir, "home"),
      DUEL_RATINGS_COST_DB: join(dir, "absent.sqlite"),
    });
    const run = runPublish(
      MODULE,
      ["--duel-results", duels, "--evidence", evidence, "--export-date", "2026-12-19"],
      env,
    );
    expect(run.status, `publish exit; stderr=${run.stderr}`).toBe(0);
    expect(run.stderr).not.toContain("Traceback");
    const note = run.stderr.trim();
    if (note !== "") expect(note.split("\n").length).toBe(1);
    const doc = readJson(evidence);
    expect(doc.ratings.length).toBe(1);
    expect(doc.ratings[0].cost).toEqual({
      accepted: expectedCost(results, "m-alpha", "high").accepted,
      tokens_in: null,
      tokens_out: null,
    });
  });

  it("TR-5 --tokens overrides the default cost database", () => {
    const { dir, evidence, duels, results } = setupPublish();
    const db = join(dir, "cost-order.sqlite");
    makeDb(db, [[1, "other/route", 999999, 999999]]);
    const tokens = join(dir, "tokens.json");
    const table: Record<string, { input: number; output: number }> = {};
    for (const duel of results) {
      for (const name of ["a", "b"]) table[String(duel[name].run_id)] = { input: 7, output: 3 };
    }
    writeJson(tokens, table);
    const env = baseEnv({ HOME: join(dir, "home"), DUEL_RATINGS_COST_DB: db });
    const run = runPublish(
      MODULE,
      ["--duel-results", duels, "--evidence", evidence, "--tokens", tokens, "--export-date", "2026-12-19"],
      env,
    );
    expect(run.status, `publish exit; stderr=${run.stderr}`).toBe(0);
    const entry = readJson(evidence).ratings[0];
    expect(entry.cost.accepted).toBe(expectedCost(results, "m-alpha", "high").accepted);
    expect(entry.cost.tokens_in).toBe(12 * 7);
    expect(entry.cost.tokens_out).toBe(12 * 3);
  });

  it("TR-9 tokens usage errors exit 2 as one line and --help still works", () => {
    const dir = scratchDir();
    const out = join(dir, "tokens.json");
    const bad = runTokens(["--out", out, "--no-such-flag"]);
    expect(bad.status, `bad flag: ${bad.stderr}`).toBe(2);
    expect(bad.stdout, "a usage error writes nothing to stdout").toBe("");
    const lines = bad.stderr.trim().split("\n");
    expect(lines.length, `bad flag: one stderr line, got: ${bad.stderr}`).toBe(1);
    expect(lines[0]).toContain("--no-such-flag");
    expect(bad.stderr).not.toContain("Traceback");
    expect(existsSync(out)).toBe(false);

    const missing = runTokens([]);
    expect(missing.status, `missing --out: ${missing.stderr}`).toBe(2);
    const missingLines = missing.stderr.trim().split("\n");
    expect(missingLines.length, `missing --out: one stderr line, got: ${missing.stderr}`).toBe(1);
    expect(missingLines[0]).toContain("--out");

    const help = runTokens(["--help"]);
    expect(help.status, `tokens --help: ${help.stderr}`).toBe(0);
    expect(help.stdout).toContain("usage:");
    expect(help.stderr, "help writes nothing to stderr").toBe("");
  });
});

describe("publish input checks", () => {
  it("TR-6 publish rejects an evidence file without the bench-evidence/1 schema", () => {
    const cases: Json[] = [{ schema: "other/9", rows: [] }, { hello: 1 }];
    for (const doc of cases) {
      const dir = scratchDir();
      const duels = join(dir, "duels.json");
      const evidence = join(dir, "evidence.json");
      writeJson(duels, { schema: "duel-results/1", results: [] });
      writeJson(evidence, doc);
      const before = readFileSync(evidence);
      const run = runPublish(
        MODULE,
        ["--duel-results", duels, "--evidence", evidence, "--export-date", "2026-12-19"],
        baseEnv({ HOME: join(dir, "home"), DUEL_RATINGS_COST_DB: join(dir, "absent.sqlite") }),
      );
      expect(run.status, `schema case ${JSON.stringify(doc)}: ${run.stderr}`).toBe(2);
      const lines = run.stderr.trim().split("\n");
      expect(lines.length).toBe(1);
      expect(lines[0].length).toBeGreaterThan(0);
      expect(run.stderr).not.toContain("Traceback");
      expect(Buffer.compare(before, readFileSync(evidence))).toBe(0);
    }
  });

  it("TR-7 publish rejects empty --evidence, --duel-results and --export-date values", () => {
    const dir = scratchDir();
    mkdirSync(join(dir, "harness"), { recursive: true });
    const script = join(dir, "harness", "duel_ratings.py");
    cpSync(MODULE, script);
    const home = join(dir, "home");
    const defaultEvidence = join(dir, "docs", "assets", "data", "evidence.json");
    const defaultDuels = join(home, "Desktop", "advantage-pr", "measure", "reports", "duel-results.json");
    writeJson(defaultEvidence, {
      schema: "bench-evidence/1",
      rows: [],
      requests: [],
      ratings: [],
      real_work_filter: "cost-order/run_check/1",
    });
    writeJson(defaultDuels, { schema: "duel-results/1", results: [] });
    const evidenceBefore = readFileSync(defaultEvidence);
    const duelsBefore = readFileSync(defaultDuels);
    const env = baseEnv({ HOME: home, DUEL_RATINGS_COST_DB: join(dir, "absent.sqlite") });
    const cases: Array<[string, string[]]> = [
      ["empty --evidence", ["--duel-results", defaultDuels, "--evidence", "", "--export-date", "2026-12-19"]],
      ["empty --duel-results", ["--duel-results", "", "--evidence", defaultEvidence, "--export-date", "2026-12-19"]],
      ["empty --export-date", ["--duel-results", defaultDuels, "--evidence", defaultEvidence, "--export-date", ""]],
    ];
    for (const [label, args] of cases) {
      const run = runPublish(script, args, env);
      expect(run.status, `${label}: ${run.stderr}`).toBe(2);
      const lines = run.stderr.trim().split("\n");
      expect(lines.length, `${label}: one stderr line`).toBe(1);
      expect(lines[0].length, `${label}: message not empty`).toBeGreaterThan(0);
      expect(run.stderr, `${label}: no traceback`).not.toContain("Traceback");
      expect(Buffer.compare(evidenceBefore, readFileSync(defaultEvidence)), `${label}: evidence unchanged`).toBe(0);
      expect(Buffer.compare(duelsBefore, readFileSync(defaultDuels)), `${label}: duel file unchanged`).toBe(0);
    }
  });

  it("TR-8 a self duel is dropped and does not count for the minimum", () => {
    const dir = scratchDir();
    const results: Json[] = [];
    for (let index = 0; index < 12; index += 1) {
      results.push(mkDuel(`self-${index}`, "build", ["m-solo", "high"], ["m-solo", "high"], "a", "2026-11-20"));
    }
    for (const opp of ["o-1", "o-2", "o-3"]) {
      results.push(mkDuel(`real-${opp}`, "build", ["m-solo", "high"], [opp, "high"], "a", "2026-11-21"));
    }
    const duels = join(dir, "duels.json");
    const evidence = join(dir, "evidence.json");
    writeJson(duels, { schema: "duel-results/1", results });
    writeJson(evidence, { schema: "bench-evidence/1", rows: [] });
    const run = runPublish(
      MODULE,
      ["--duel-results", duels, "--evidence", evidence, "--export-date", "2026-12-19"],
      baseEnv({ HOME: join(dir, "home"), DUEL_RATINGS_COST_DB: join(dir, "absent.sqlite") }),
    );
    expect(run.status, `publish exit; stderr=${run.stderr}`).toBe(0);
    expect(readJson(evidence).ratings).toEqual([]);
  });
});
