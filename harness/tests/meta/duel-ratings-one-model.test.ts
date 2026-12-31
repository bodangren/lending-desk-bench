/**
 * DeepSeek serves deepseek-flash and V4.1-Flash-1214 with one model. The fit
 * pools their duels, and the picker still finds the rating under each name.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const MODULE = resolve(import.meta.dirname, "../../duel_ratings.py");
const DIRS: string[] = [];
afterAll(() => DIRS.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

type Json = Record<string, any>;

function duels(a: string, b: string, count: number): Json[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${a}-${b}-${index}`, date: "2026-12-29", role_type: "build", counted: true,
    outcome: index % 2 ? "a" : "b",
    a: { model_key: a, effort: "high", run_id: index, verdict: "pass" },
    b: { model_key: b, effort: "high", run_id: 1000 + index, verdict: "pass" },
  }));
}

function publish(rows: Json[], published: Json[] = [], tests: Json[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "bench-duel-one-model-"));
  DIRS.push(dir);
  const write = (name: string, doc: Json) => {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify(doc));
    return path;
  };
  const evidence = write("evidence.json", { schema: "bench-evidence/1", revision: 1, rows: tests, ratings: published });
  const run = spawnSync("python3", [
    MODULE, "publish", "--duel-results", write("results.json", { schema: "duel-results/1", results: rows }),
    "--evidence", evidence, "--export-date", "2026-12-30", "--provisional-min", "4",
  ], { env: { PATH: process.env.PATH ?? "", HOME: dir }, encoding: "utf8" });
  return { run, ratings: () => JSON.parse(readFileSync(evidence, "utf8")).ratings as Json[] };
}

const ROWS = [
  ...duels("deepseek-flash", "other", 6),
  ...duels("deepseek-v4.1-flash-1214", "other", 8),
  ...duels("deepseek-flash", "deepseek-v4.1-flash-1214", 2),
  ...duels("deepseek-v4.1-flash-eco-1214", "other", 5),
];

describe("one DeepSeek model", () => {
  it("pools the two names, writes the result under each, and keeps eco apart", () => {
    const s = publish(ROWS);
    expect(s.run.status, s.run.stderr).toBe(0);
    const by = Object.fromEntries(s.ratings().map((entry) => [entry.model.key, entry]));
    expect(by["deepseek-flash"].duels).toBe(14);
    expect(by["deepseek-flash"].alias_of).toBeUndefined();
    expect(by["deepseek-v4.1-flash-1214"]).toEqual({
      ...by["deepseek-flash"], model: { key: "deepseek-v4.1-flash-1214" }, alias_of: "deepseek-flash",
    });
    expect(by["deepseek-v4.1-flash-eco-1214"].duels).toBe(5);
    expect(by["other"].duels).toBe(19);
  });

  it("accepts published entries of the separate names, with their duels against each other", () => {
    const old = (key: string, count: number) => ({
      model: { key }, effort: "high", role_type: "build", rating: 0, low: -1, high: 1, duels: count,
      window: { from: "2026-10-01", to: "2026-12-29" },
    });
    // the input starts inside the window, so the history check counts each name
    const s = publish(ROWS, [old("deepseek-flash", 8), old("deepseek-v4.1-flash-1214", 10)]);
    expect(s.run.status, s.run.stderr).toBe(0);
    const again = publish(ROWS, s.ratings());
    expect(again.run.status, again.run.stderr).toBe(0);
  });

  it("starts the pooled model from a test score filed under any of its names", () => {
    const score = (key: string, median: number) => ({
      area: "batch", counted: true, suite: { id: "build" }, model: { key }, median,
    });
    const rating = (name: string) => {
      const s = publish(ROWS, [], [score(name, 95), score("other", 50)]);
      expect(s.run.status, s.run.stderr).toBe(0);
      return s.ratings().find((entry) => entry.model.key === "deepseek-flash")!.rating as number;
    };
    expect(rating("deepseek-v4.1-flash")).toBe(rating("deepseek-flash"));
    expect(rating("deepseek-v4.1-flash")).toBeGreaterThan(rating("unused"));
  });

  it("still refuses an input that drops pooled duels", () => {
    const s = publish(ROWS, [{
      model: { key: "deepseek-v4.1-flash-1214" }, effort: "high", role_type: "build",
      rating: 0, low: -1, high: 1, duels: 40, window: { from: "2026-10-01", to: "2026-12-29" },
    }]);
    expect(s.run.status).toBe(2);
    expect(s.run.stderr).toContain("publish refused");
  });
});
