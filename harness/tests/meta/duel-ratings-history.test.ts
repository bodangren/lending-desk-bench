/**
 * A publish keeps the duel history: it merges history files, and it refuses to
 * replace published ratings when its input does not hold their duels.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const MODULE = resolve(import.meta.dirname, "../../duel_ratings.py");
const DIRS: string[] = [];
afterAll(() => DIRS.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

type Json = Record<string, any>;

function duels(prefix: string, date: string, count: number, role = "coder", roleType = "build"): Json[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index}`,
    date,
    role,
    role_type: roleType,
    counted: true,
    outcome: index % 2 ? "a" : "b",
    a: { model_key: "old-model", effort: "high", run_id: index, verdict: "pass", tokens: { input: 10, output: 5 } },
    b: { model_key: "new-model", effort: "high", run_id: 1000 + index, verdict: "pass" },
  }));
}

function setup(published: Json[]) {
  const dir = mkdtempSync(join(tmpdir(), "bench-duel-history-"));
  DIRS.push(dir);
  const write = (name: string, doc: Json) => {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify(doc));
    return path;
  };
  const results = (name: string, rows: Json[]) => write(name, { schema: "duel-results/1", results: rows });
  const evidence = write("evidence.json", {
    schema: "bench-evidence/1",
    revision: 48,
    rows: [],
    ratings: published,
    ratings_window: { from: "2026-09-23", to: "2026-12-22" },
  });
  mkdirSync(join(dir, "history"));
  results("history/old.json", duels("old", "2026-12-20", 6));
  const primary = results("duel-results.json", duels("new", "2026-12-29", 6));
  const read = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Json;
  const publish = (...extra: string[]) => spawnSync("python3", [
    MODULE, "publish", "--duel-results", primary, "--evidence", evidence,
    "--export-date", "2026-12-30", ...extra,
  ], { env: { PATH: process.env.PATH ?? "", HOME: dir }, encoding: "utf8" });
  return { dir, evidence, publish, read, write };
}

const PUBLISHED: Json[] = [{
  model: { key: "old-model" }, effort: "high", role_type: "build",
  rating: 0.1, low: 0, high: 0.2, duels: 6,
  window: { from: "2026-09-23", to: "2026-12-22" },
}];

describe("duel history", () => {
  it("refuses a publish that drops published duels and keeps the file", () => {
    const s = setup(PUBLISHED);
    const before = readFileSync(s.evidence, "utf8");
    const run = s.publish("--provisional-min", "4");
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("publish refused");
    expect(readFileSync(s.evidence, "utf8")).toBe(before);
  });

  it("refuses a publish that leaves out a published entry under a stricter threshold", () => {
    const s = setup(PUBLISHED);
    const run = s.publish("--history", join(s.dir, "history"));
    expect(run.status).toBe(2);
  });

  it("merges history and counts each duel once", () => {
    const s = setup(PUBLISHED);
    const history = join(s.dir, "history");
    const run = s.publish("--history", history, "--history", history, "--provisional-min", "4");
    expect(run.status, run.stderr).toBe(0);
    const doc = s.read(s.evidence);
    expect(doc.ratings.map((entry: Json) => [entry.model.key, entry.duels, entry.provisional]))
      .toEqual([["new-model", 12, true], ["old-model", 12, true]]);
    expect(doc.revision).toBe(49);
  });

  it("takes the role type from the role types file", () => {
    const s = setup(PUBLISHED);
    const roles = s.write("roles.json", { roleTypes: { tests: ["coder"] } });
    const run = s.publish("--history", join(s.dir, "history"), "--role-types", roles, "--provisional-min", "4");
    expect(run.status, "the published build entry has no build duel now").toBe(2);
  });

  it("writes a local file, leaves the published file, and only raises the revision", () => {
    const s = setup(PUBLISHED);
    const out = join(s.dir, "local.json");
    const args = ["--history", join(s.dir, "history"), "--provisional-min", "4", "--out", out];
    const before = readFileSync(s.evidence, "utf8");
    expect(s.publish(...args).status).toBe(0);
    expect(readFileSync(s.evidence, "utf8")).toBe(before);
    expect(s.read(out).revision).toBe(49);
    expect(s.publish(...args).status).toBe(0);
    expect(s.read(out).revision, "equal content keeps the revision").toBe(49);
    writeFileSync(s.evidence, JSON.stringify({ ...s.read(s.evidence), revision: 60, rows: [{}] }));
    expect(s.publish(...args).status).toBe(0);
    expect(s.read(out).revision).toBeGreaterThan(60);
  });

  it("stamps a --local fit with its own publish time and keeps it while the content is equal", () => {
    const s = setup(PUBLISHED);
    const out = join(s.dir, "local.json");
    const roles = join(s.dir, "roles.json");
    writeFileSync(roles, JSON.stringify({ roleTypes: { coder: "build" } }));
    const args = ["--local", "--history", join(s.dir, "history"), "--role-types", roles, "--out", out];
    const published = s.read(s.evidence).published_at ?? "";
    expect(s.publish(...args).status).toBe(0);
    const first = s.read(out);
    expect(first.published_at > published).toBe(true);
    expect(s.publish(...args).status).toBe(0);
    expect(s.read(out)).toEqual(first);
  });
});
