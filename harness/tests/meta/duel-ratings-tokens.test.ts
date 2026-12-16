/**
 * Minimal tests for the duel ratings token helper (track duel_ratings_20261207, C2c).
 *
 * The helper reads the cost-order run_cost table read-only and writes a
 * run id token map. Each case uses a scratch folder only.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const MODULE = resolve(ROOT, "harness/duel_ratings.py");

const DIRS: string[] = [];

afterAll(() => {
  for (const dir of DIRS) rmSync(dir, { recursive: true, force: true });
});

function scratchDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "bench-duel-tokens-"));
  DIRS.push(dir);
  return dir;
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

function runTokens(args: string[]): { status: number | null; stderr: string } {
  const res = spawnSync("python3", ["-I", "-B", MODULE, "tokens", ...args], {
    encoding: "utf8",
    timeout: 30_000,
  });
  return { status: res.status, stderr: String(res.stderr) };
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
});
