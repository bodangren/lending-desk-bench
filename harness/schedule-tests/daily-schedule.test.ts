import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { publicCatalogObject } from "./public-catalog-fixture";

const ROOT = resolve(import.meta.dirname, "../..");
const HARNESS = join(ROOT, "harness");
const TSX = join(HARNESS, "node_modules/.bin/tsx");
const DATE = "2026-10-26";
const WEEK = "2026w44";
const SELECTOR = "harness/daily-pick.ts (5.1)";
const PIN = "harness/batch.sh --model (5.2)";
const JOB = "harness/cron-daily.sh (5.3), day record run_ids/runner_exit (5.4)";
type Json = Record<string, any>;
type Work = { root: string; runs: string; days: string; pricing: string; catalog: string; served: string; home: string; bin: string; meminfo: string };
type Result = { status: number | null; stdout: string; stderr: string };
type Row = { model: string; last_test: string | null; requests_per_month: number };

let FAILED = 0;
let PASS_COUNT = 0;
let FAIL_COUNT = 0;
const RESULTS: string[] = [];
function pass(label: string) { PASS_COUNT++; RESULTS.push(`PASS: ${label}`); }
function fail(label: string, error: unknown) {
  FAILED = 1; FAIL_COUNT++;
  RESULTS.push(`FAIL: ${label}: ${error instanceof Error ? error.message : String(error)}`);
}

// Vitest provides the exit code. This wrapper preserves the project's check summary.
function caseOf(label: string, body: (w: Work) => void | Promise<void>, timeout?: number) {
  it(label, async () => {
    console.log(`=== ${label} ===`);
    const w = workspace();
    try { await body(w); pass(label); }
    catch (error) { fail(label, error); throw error; }
    finally { rmSync(w.root, { recursive: true, force: true }); }
  }, timeout);
}
function each<T>(values: readonly T[], body: (value: T) => void) {
  const failures: string[] = [];
  for (const value of values) {
    try { body(value); }
    catch (error) { failures.push(error instanceof Error ? error.message : String(error)); }
  }
  if (failures.length) throw new Error(failures.join("\n"));
}
afterAll(() => {
  for (const result of RESULTS) console.log(result);
  console.log(`=== Total: ${PASS_COUNT + FAIL_COUNT} checks (PASS=${PASS_COUNT}, FAIL=${FAIL_COUNT}) ===`);
  expect(FAILED, "schedule check counters").toBe(FAIL_COUNT > 0 ? 1 : 0);
});

function json(path: string, value: unknown) { writeFileSync(path, JSON.stringify(value) + "\n"); }
function copyRoutineScripts(repo: string) {
  for (const name of ["check-kept.py", "keep_published.py"])
    copyFileSync(join(HARNESS, name), join(repo, "harness", name));
  copyFileSync(join(HARNESS, "watch-catalog.py"), join(repo, "harness/watch-catalog.py"));
  writeFileSync(join(repo, "harness/export-evidence.py"), "import sys\nsys.exit(0)\n");
}
function workspace(): Work {
  const root = mkdtempSync(join(tmpdir(), "daily-schedule-"));
  const w = { root, runs: join(root, "runs"), days: join(root, "reports/daily"),
    pricing: join(root, "pricing.json"), catalog: join(root, "catalog.json"), served: join(root, "served.txt"),
    home: join(root, "home"), bin: join(root, "bin"), meminfo: join(root, "meminfo") };
  for (const path of [w.runs, w.days, w.home, w.bin]) mkdirSync(path, { recursive: true });
  // The D28 memory seam: a fixture file, never the real /proc/meminfo.
  writeFileSync(w.meminfo, "MemTotal: 16384000 kB\nMemAvailable: 16000000 kB\n");
  // The notice sink of D17. It exists before any case lists the root.
  notifySink(root);
  // The cron sources toolchain.sh. Give it a synthetic nvm installation.
  const nvm = join(w.home, ".nvm");
  mkdirSync(join(nvm, "alias"), { recursive: true });
  mkdirSync(join(nvm, "versions/node/v24.0.0/bin"), { recursive: true });
  writeFileSync(join(nvm, "alias/default"), "v24.0.0\n");
  symlinkSync(process.execPath, join(nvm, "versions/node/v24.0.0/bin/node"));
  // A seam regression must stop locally, not invoke Git, a model, or a fetch.
  for (const name of ["git", "opencode", "curl", "wget", "podman", "docker", "ssh"])
    writeFileSync(join(w.bin, name), "#!/usr/bin/env bash\necho 'FORBIDDEN external command' >&2\nexit 97\n", { mode: 0o755 });
  inputs(w, { a: 100, b: 50, c: 80 });
  return w;
}
function inputs(w: Work, models: Record<string, number>, live = Object.keys(models), served = Object.keys(models), batch: string[] = [], aliases = {}) {
  json(w.pricing, { schema: 1, source: "synthetic", retrieved: DATE, provider: "opencode-go",
    high_usage_min_requests_per_month: 1, deepseek_rate: "off-peak", aliases,
    apis: { "openai-completions": { baseUrl: "https://example.invalid" } },
    models: Object.fromEntries(Object.entries(models).map(([id, requests]) => [id, {
      name: id, api: "openai-completions", high_usage: true, batch: batch.includes(id),
      requests_per_month: requests, monthly_usage_usd: 15,
      rates: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 },
    }])) });
  json(w.catalog, publicCatalogObject(live, { unpriced: live.filter(id => !Object.hasOwn(models, id)) }));
  writeFileSync(w.served, served.map(id => `opencode-go/${id}\n`).join(""));
}
function env(w: Work, values: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { PATH: `${w.bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: w.home,
    TMPDIR: w.root, TSX_DISABLE_CACHE: "1", _BENCH_ENV_LOADED: "1",
    BENCH_MEMINFO: w.meminfo, ...values };
}
function exec(w: Work, command: string, args: string[], values: Record<string, string> = {}): Result {
  const r = spawnSync(command, args, { cwd: ROOT, env: env(w, values), encoding: "utf8", timeout: 20_000, maxBuffer: 4 * 1024 * 1024 });
  if (r.error) throw new Error(`${command}: ${r.error.message}`);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
function run(w: Work, id: string, model: string, patch: Json = {}) {
  const artifacts = join(w.runs, id, "artifacts");
  mkdirSync(artifacts, { recursive: true });
  json(join(artifacts, "provenance.json"), { executor: { kind: "opencode" }, model: `opencode-go/${model}`, arm: "a", track: "build", ...patch });
  return join(w.runs, id);
}
function day(w: Work, date: string, model: string, ids: string[]) {
  json(join(w.days, `${date}.json`), { schema: 1, date, model, run_ids: ids, runner_exit: 0 });
}
function row(model: string, requests: number, last_test: string | null = null): Row {
  return { model, last_test, requests_per_month: requests };
}
function expected(model: string | null, reason: string, order: Row[], counts: number[], excluded: Json = {}, date = DATE, week = WEEK) {
  return { schema: 1, date, week, model, reason, last_test: order[0]?.last_test ?? null,
    counts: { live: counts[0], candidates: counts[1], eligible: counts[2], untested: counts[3] },
    excluded: { unpriced: [], gone: [], unservable: [], this_week: [], ...excluded }, order };
}
function pick(w: Work, values: Record<string, string> = {}, date = DATE): Result {
  return exec(w, TSX, [join(HARNESS, "daily-pick.ts"), "--public-catalog", w.catalog, "--served", w.served,
    "--date", date, "--runs-root", w.runs, "--pricing", w.pricing, "--day-dir", w.days], values);
}
function pickLine(e: Json): string {
  if (e.reason === "resume") return `DAILY_PICK date=${e.date} model=${e.model} reason=resume`;
  return `DAILY_PICK date=${e.date} model=${e.model ?? "none"} reason=${e.reason} last_test=${e.last_test ?? "none"} candidates=${e.counts.candidates} eligible=${e.counts.eligible} untested=${e.counts.untested}`;
}
function assertPick(r: Result, e: Json) {
  expect(r.status, `${SELECTOR}: missing selection CLI; ${r.stderr}`).toBe(e.reason === "none" ? 3 : 0);
  expect(JSON.parse(r.stdout), `${SELECTOR}: exact selection JSON fields`).toEqual(e);
  expect(r.stderr, `${SELECTOR}: exact DAILY_PICK line`).toBe(pickLine(e) + "\n");
}
function first(w: Work) {
  run(w, "a-a-2026w40-r1", "a");
  return expected("c", "untested", [row("c", 80), row("b", 50), row("a", 100, "2026-10-04")], [3, 3, 3, 2]);
}
function stale(w: Work) {
  inputs(w, { a: 100, b: 50 });
  run(w, "a-a-2026w40-r1", "a"); run(w, "a-b-2026w42-r1", "b");
  return expected("a", "stalest", [row("a", 100, "2026-10-04"), row("b", 50, "2026-10-18")], [2, 2, 2, 0]);
}

describe("selector", () => {
  caseOf("6.1.1 untested first: daily-pick.ts", w => { const e = first(w); assertPick(pick(w), e); });
  caseOf("6.1.2 untested tie: daily-pick.ts byte order", w => {
    inputs(w, { "x-a": 50, "x.a": 50 }, ["x.a", "x-a"]);
    assertPick(pick(w), expected("x-a", "untested", [row("x-a", 50), row("x.a", 50)], [2, 2, 2, 2]));
  });
  caseOf("6.1.3 stalest: daily-pick.ts last_test", w => { const e = stale(w); assertPick(pick(w), e); });
  caseOf("6.1.4 stalest tie: daily-pick.ts requests then byte order", w => {
    inputs(w, { a: 50, b: 80 });
    run(w, "a-a-2026w40-r1", "a"); run(w, "a-b-2026w40-r1", "b");
    const requests = pick(w);
    inputs(w, { a: 80, b: 80 }, ["b", "a"]);
    const bytes = pick(w);
    each([
      { result: requests, output: expected("b", "stalest", [row("b", 80, "2026-10-04"), row("a", 50, "2026-10-04")], [2, 2, 2, 0]) },
      { result: bytes, output: expected("a", "stalest", [row("a", 80, "2026-10-04"), row("b", 80, "2026-10-04")], [2, 2, 2, 0]) },
    ], item => assertPick(item.result, item.output));
  });
  caseOf("6.1.5 directory time: daily-pick.ts ignores mtime", w => {
    const e = stale(w);
    utimesSync(join(w.runs, "a-a-2026w40-r1"), new Date(), new Date());
    utimesSync(join(w.runs, "a-b-2026w42-r1"), new Date("2020-01-01Z"), new Date("2020-01-01Z"));
    assertPick(pick(w), e);
  });
  caseOf("6.1.6 day record date: daily-pick.ts last_test", w => {
    inputs(w, { a: 100, b: 50 });
    run(w, "a-a-2026w41-r1", "a"); run(w, "a-b-2026w41-r1", "b");
    const fallback = pick(w);
    day(w, "2026-10-06", "b", ["a-b-2026w41-r1"]);
    const recorded = pick(w);
    each([
      { result: fallback, output: expected("a", "stalest", [row("a", 100, "2026-10-11"), row("b", 50, "2026-10-11")], [2, 2, 2, 0]) },
      { result: recorded, output: expected("b", "stalest", [row("b", 50, "2026-10-06"), row("a", 100, "2026-10-11")], [2, 2, 2, 0]) },
    ], item => assertPick(item.result, item.output));
  });
  caseOf("6.1.7 latest run: daily-pick.ts last_test", w => {
    inputs(w, { a: 100, b: 50 });
    run(w, "a-a-2026w38-r1", "a"); run(w, "a-a-2026w41-r1", "a"); run(w, "a-b-2026w40-r1", "b");
    assertPick(pick(w), expected("b", "stalest", [row("b", 50, "2026-10-04"), row("a", 100, "2026-10-11")], [2, 2, 2, 0]));
  });
  caseOf("6.1.8 no week: daily-pick.ts zero date", w => {
    inputs(w, { x: 10, b: 50 });
    run(w, "a-x-legacy", "x"); run(w, "a-b-2026w40-r1", "b");
    assertPick(pick(w), expected("x", "stalest", [row("x", 10, "0000-00-00"), row("b", 50, "2026-10-04")], [2, 2, 2, 0]));
  });
  caseOf("6.1.9 unpriced Go model with served run path stays eligible", w => {
    inputs(w, { a: 100 }, ["z-unpriced", "a"], ["z-unpriced", "a"]);
    json(w.catalog, publicCatalogObject(["z-unpriced", "a"], { unpriced: ["z-unpriced"] }));
    assertPick(pick(w), expected("a", "untested", [row("a", 100), row("z-unpriced", 0)], [2, 2, 2, 2], { unpriced: ["z-unpriced"] }));
  });
  caseOf("6.1.10 gone: daily-pick.ts excluded.gone", w => {
    inputs(w, { a: 100, gone: 99999 }, ["a"]);
    assertPick(pick(w), expected("a", "untested", [row("a", 100)], [1, 1, 1, 1], { gone: ["gone"] }));
  });
  caseOf("6.1.11 unservable: daily-pick.ts exact served line", w => {
    inputs(w, { a: 100, "x-1.1": 99999 }, ["x-1.1", "a"], ["x-1.10", "a"]);
    assertPick(pick(w), expected("a", "untested", [row("a", 100)], [2, 1, 1, 1], { unservable: ["x-1.1"] }));
  });
  caseOf("6.1.12 this week: daily-pick.ts excluded.this_week", w => {
    inputs(w, { a: 100, b: 50 });
    run(w, "a-a-2026w38-r1", "a"); run(w, "a-a-2026w44-r1", "a"); run(w, "a-b-2026w40-r1", "b");
    assertPick(pick(w), expected("b", "stalest", [row("b", 50, "2026-10-04")], [2, 2, 1, 0], { this_week: ["a"] }));
  });
  caseOf("6.1.13 none: daily-pick.ts exit 3", w => {
    inputs(w, { a: 100, b: 50 });
    run(w, "a-a-2026w44-r1", "a"); run(w, "a-b-2026w44-r1", "b");
    assertPick(pick(w), expected(null, "none", [], [2, 2, 0, 0], { this_week: ["a", "b"] }));
  });
  caseOf("6.1.14 identity: daily-pick.ts OpenCode identity and aliases", w => {
    // Four rejected identity classes: Pi, local, bad arm/track, and malformed JSON.
    inputs(w, { pi: 100, local: 90, arm: 80, track: 70, malformed: 60, x: 999 }, undefined, undefined, [], { "x-old": "x" });
    run(w, "a-pi-2026w40-r1", "pi", { executor: { pi: {} } });
    run(w, "a-local-2026w40-r1", "local", { model: "local/reference" });
    run(w, "a-arm-2026w40-r1", "arm", { arm: "c" });
    run(w, "a-track-2026w40-r1", "track", { track: "foo" });
    const bad = run(w, "a-malformed-2026w40-r1", "malformed");
    writeFileSync(join(bad, "artifacts/provenance.json"), "not JSON");
    run(w, "a-x-2026w40-r1", "x-old");
    assertPick(pick(w), expected("pi", "untested", [row("pi", 100), row("local", 90), row("arm", 80), row("track", 70), row("malformed", 60), row("x", 999, "2026-10-04")], [6, 6, 6, 5]));
  });
  caseOf("6.1.15 invalid run: daily-pick.ts tested identity", w => {
    inputs(w, { a: 100, b: 50 });
    const a = run(w, "a-a-2026w40-r1", "a"); json(join(a, "artifacts/score.json"), { valid: false });
    assertPick(pick(w), expected("b", "untested", [row("b", 50), row("a", 100, "2026-10-04")], [2, 2, 2, 1]));
  });
  caseOf("6.1.16 resume: daily-pick.ts short JSON and line", w => {
    day(w, DATE, "z", []);
    assertPick(pick(w), { schema: 1, date: DATE, week: WEEK, model: "z", reason: "resume" });
  });
  caseOf("6.1.17 bad day record: daily-pick.ts exit 2", w => {
    writeFileSync(join(w.days, "2026-01-01.json"), "not JSON");
    assertFault(pick(w), "bad day record");
  });
  caseOf("6.1.18 input faults: daily-pick.ts exit 2 with no stdout", w => {
    each(["empty catalog", "non-JSON catalog", "no live", "empty live", "empty served", "bad date", "missing pricing", "missing runs"], fault => {
      inputs(w, { a: 100 }); mkdirSync(w.runs, { recursive: true });
      if (fault === "empty catalog") writeFileSync(w.catalog, "");
      if (fault === "non-JSON catalog") writeFileSync(w.catalog, "not JSON");
      if (fault === "no live") json(w.catalog, {});
      if (fault === "empty live") json(w.catalog, publicCatalogObject([]));
      if (fault === "empty served") writeFileSync(w.served, "");
      if (fault === "missing pricing") rmSync(w.pricing);
      if (fault === "missing runs") rmSync(w.runs, { recursive: true });
      assertFault(pick(w, {}, fault === "bad date" ? "2026-13-01" : DATE), fault);
    });
  });
  caseOf("6.1.19 hermetic: daily-pick.ts ignores poisoned environment", w => {
    const e = stale(w); const clean = pick(w);
    const poisoned = pick(w, { BENCH_TRACK: "change", REPS: "9", BENCH_RUNS_ROOT: "/nonexistent", BENCH_PRICING_PATH: "/nonexistent" });
    assertPick(clean, e); assertPick(poisoned, e);
    expect(poisoned.stdout, SELECTOR).toBe(clean.stdout); expect(poisoned.stderr, SELECTOR).toBe(clean.stderr);
  });
  caseOf("6.1.20 determinism: daily-pick.ts ignores input order", w => {
    inputs(w, { a: 100, b: 50 });
    run(w, "a-a-2026w41-r1", "a"); run(w, "a-b-2026w41-r1", "b");
    day(w, "2026-10-06", "b", ["a-b-2026w41-r1"]);
    const before = pick(w);
    rmSync(w.runs, { recursive: true }); mkdirSync(w.runs);
    run(w, "a-b-2026w41-r1", "b"); run(w, "a-a-2026w41-r1", "a");
    json(w.catalog, publicCatalogObject(["b", "a"])); const after = pick(w);
    const e = expected("b", "stalest", [row("b", 50, "2026-10-06"), row("a", 100, "2026-10-11")], [2, 2, 2, 0]);
    assertPick(before, e); assertPick(after, e); expect(after.stdout, SELECTOR).toBe(before.stdout);
  });
  caseOf("6.1.21 run-list: daily-pick.ts --day-runs exact IDs", w => {
    inputs(w, { x: 100, y: 50 });
    run(w, "b-x-2026w44-r2", "x", { arm: "b" }); run(w, "a-x-2026w44-r1", "x");
    run(w, "bf-b-x-2026w44-r1", "x", { arm: "b", track: "bugfix" });
    run(w, "a-x-2026w43-r1", "x"); run(w, "a-y-2026w44-r1", "y");
    run(w, "pi-x-2026w44-r1", "x", { executor: { pi: {} } });
    run(w, "canary-build-2026w44-r1", "x", { model: "local/reference" });
    const r = exec(w, TSX, [join(HARNESS, "daily-pick.ts"), "--day-runs", "x", "--week", WEEK, "--runs-root", w.runs, "--pricing", w.pricing]);
    expect(r.status, `${SELECTOR}: missing --day-runs; ${r.stderr}`).toBe(0);
    expect(JSON.parse(r.stdout), SELECTOR).toEqual(["a-x-2026w44-r1", "b-x-2026w44-r2", "bf-b-x-2026w44-r1"]);
    expect(r.stderr, SELECTOR).toBe("");
  });
  caseOf("6.1.22 labeled line: daily-pick.ts exact stderr", w => {
    const e = first(w); const r = pick(w); assertPick(r, e);
    expect(r.stderr, SELECTOR).toBe("DAILY_PICK date=2026-10-26 model=c reason=untested last_test=none candidates=3 eligible=3 untested=2\n");
  });
  caseOf("6.1.23 untested before a no-week run: daily-pick.ts rule 4", w => {
    // A tested model with no week token has the zero date. It must not win
    // over an untested candidate with fewer requests.
    inputs(w, { "x-legacy": 999, "y-fresh": 100 });
    run(w, "a-x-legacy", "x-legacy");
    assertPick(pick(w), expected("y-fresh", "untested", [row("y-fresh", 100), row("x-legacy", 999, "0000-00-00")], [2, 2, 2, 1]));
  });
});

function assertFault(r: Result, fault: string) {
  expect(r.status, `${SELECTOR}: missing input validation: ${fault}`).toBe(2);
  expect(r.stdout, `${SELECTOR}: fault stdout: ${fault}`).toBe("");
  expect(r.stderr, `${SELECTOR}: fault label: ${fault}`).toMatch(/^daily-pick: [^\n]+\n$/);
  expect(r.stderr.split("\n").filter(line => line.startsWith("DAILY_PICK ")), SELECTOR).toEqual([]);
}

function batchSetup(w: Work) { inputs(w, { "glm-5.2": 100, "batch-z": 50, "batch-a": 80 }, undefined, undefined, ["batch-z", "batch-a"]); }
function batch(w: Work, args: string[] = ["--model", "glm-5.2"], values: Record<string, string> = {}): Result {
  return exec(w, "bash", [join(HARNESS, "batch.sh"), "--dry-run", ...args], {
    BENCH_DRY_RUN: "1", BENCH_RUNS_ROOT: w.runs, BENCH_PRICING_PATH: w.pricing,
    BENCH_GO_PUBLIC_CATALOG: w.catalog, BENCH_GO_SERVED_FILE: w.served,
    WEEK: "2026w50", ARMS: "a b", BENCH_TRACK: "build", ...values,
  });
}
function planned(r: Result): string[] {
  // Keep duplicates. A second execution of an ID must fail the exact-list check.
  return (r.stdout + r.stderr).split(/\r?\n/).filter(line => line.includes("DRY-RUN START")).map(line => {
    const m = / -> (\S+)$/.exec(line);
    expect(m, `${PIN}: malformed DRY-RUN START line: ${line}`).not.toBeNull();
    return m![1];
  }).sort();
}
const BUILD_IDS = ["a-glm-5-2-2026w50-r1", "a-glm-5-2-2026w50-r2", "a-glm-5-2-2026w50-r3", "b-glm-5-2-2026w50-r1", "b-glm-5-2-2026w50-r2", "b-glm-5-2-2026w50-r3"];
const UNPINNED_IDS = ["a-batch-a-2026w50-r1", "a-batch-a-2026w50-r2", "a-batch-a-2026w50-r3", "a-batch-z-2026w50-r1", "a-batch-z-2026w50-r2", "a-batch-z-2026w50-r3", "b-batch-a-2026w50-r1", "b-batch-a-2026w50-r2", "b-batch-a-2026w50-r3", "b-batch-z-2026w50-r1", "b-batch-z-2026w50-r2", "b-batch-z-2026w50-r3"];
function assertBatch(r: Result, ids: string[], pinned = true) {
  expect(r.status, `${PIN}: missing flag planning; ${r.stderr}`).toBe(0);
  expect(planned(r), `${PIN}: exact planned IDs`).toEqual(ids);
  const lines = (r.stdout + r.stderr).split(/\r?\n/);
  expect(lines.filter(line => line.startsWith("PINNED MODEL ")), PIN).toEqual(pinned ? ["PINNED MODEL glm-5.2"] : []);
  expect(lines.filter(line => line.startsWith("WORK LIST ")), PIN).toEqual(pinned ? [] : ["WORK LIST build — 2 of 2 batch models to schedule"]);
}

describe("batch pin", () => {
  caseOf("6.2.1 build: batch.sh --model exact six IDs", w => {
    batchSetup(w); assertBatch(batch(w), BUILD_IDS); expect(readdirSync(w.runs), PIN).toEqual([]);
  });
  caseOf("6.2.2 other tracks: batch.sh --model exact prefixes", w => {
    batchSetup(w);
    each([
      ["bugfix", ["bf-a-glm-5-2-2026w50-r1", "bf-b-glm-5-2-2026w50-r1"]],
      ["tests", ["tt-a-glm-5-2-2026w50-r1", "tt-b-glm-5-2-2026w50-r1"]],
      ["change", ["ch-a-glm-5-2-2026w50-r1", "ch-b-glm-5-2-2026w50-r1"]],
    ] as const, ([track, ids]) => assertBatch(batch(w, undefined, { BENCH_TRACK: track }), [...ids]));
    expect(readdirSync(w.runs), PIN).toEqual([]);
  });
  caseOf("6.2.3 unknown ID: batch.sh --model exits 2", w => {
    batchSetup(w); const r = batch(w, ["--model", "no-such-model"]);
    expect(r.status, `${PIN}: missing price-key validation`).toBe(2);
    expect(planned(r), PIN).toEqual([]); expect(readdirSync(w.runs), PIN).toEqual([]);
  });
  caseOf("6.2.4 no value: batch.sh --model exits 2", w => {
    batchSetup(w); const r = batch(w, ["--model"]);
    expect(r.status, `${PIN}: missing required flag value`).toBe(2);
    expect(planned(r), PIN).toEqual([]); expect(readdirSync(w.runs), PIN).toEqual([]);
  });
  caseOf("6.2.9 empty value: batch.sh --model exits 2", w => {
    batchSetup(w); const r = batch(w, ["--model", ""]);
    expect(r.status, `${PIN}: an empty --model value must exit 2`).toBe(2);
    expect(lines(r, "WORK LIST "), PIN).toEqual([]);
    expect(lines(r, "PINNED MODEL "), PIN).toEqual([]);
    expect(planned(r), PIN).toEqual([]); expect(readdirSync(w.runs), PIN).toEqual([]);
  });
  caseOf("6.2.5 unsafe IDs: batch.sh --model exits 2", w => {
    batchSetup(w);
    each(["../x", "A", "x$(id)"], id => {
      const r = batch(w, ["--model", id]);
      expect(r.status, `${PIN}: missing safe-ID validation: ${id}`).toBe(2);
      expect(planned(r), `${PIN}: unsafe-ID plan: ${id}`).toEqual([]);
    });
    expect(readdirSync(w.runs), PIN).toEqual([]);
  });
  caseOf("6.2.6 pin wins: batch.sh --model ignores FORCE and failing batch model", w => {
    batchSetup(w); const dir = run(w, "a-batch-a-2026w49-r1", "batch-a");
    json(join(dir, "artifacts/score.json"), { valid: false });
    assertBatch(batch(w, undefined, { FORCE: "1" }), BUILD_IDS);
    expect(readdirSync(w.runs), PIN).toEqual(["a-batch-a-2026w49-r1"]);
  });
  caseOf("6.2.7 no pin: batch.sh preserves exact batch list", w => {
    batchSetup(w); assertBatch(batch(w, []), UNPINNED_IDS, false); expect(readdirSync(w.runs), PIN).toEqual([]);
  });
  caseOf("6.2.8 no variable pin: batch.sh ignores BENCH_MODEL", w => {
    batchSetup(w); assertBatch(batch(w, [], { BENCH_MODEL: "glm-5.2" }), UNPINNED_IDS, false);
    expect(readdirSync(w.runs), PIN).toEqual([]);
  });
});

const BATCH_SOURCE = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const recPath = path.join(process.env.BENCH_DAILY_DIR, process.env.BENCH_DAILY_DATE + '.json');
const record = fs.existsSync(recPath) ? JSON.parse(fs.readFileSync(recPath, 'utf8')) : null;
const track = process.env.BENCH_TRACK || '';
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({args, week: process.env.WEEK, track, record_present: record !== null, record}) + '\\n');
const model = args[1];
if (args.length !== 2 || args[0] !== '--model' || !/^[a-z0-9][a-z0-9.-]*$/.test(model)) process.exit(98);
if (!process.env.STUB_NO_RUNS) {
  for (const arm of ['a', 'b']) {
    const id = arm + '-' + model.replaceAll('.', '-') + '-' + process.env.WEEK + '-r1';
    const artifacts = path.join(process.env.BENCH_RUNS_ROOT, id, 'artifacts');
    fs.mkdirSync(artifacts, {recursive:true});
    fs.writeFileSync(path.join(artifacts, 'provenance.json'), JSON.stringify({executor:{kind:'opencode'}, model:'opencode-go/' + model, arm, track: track || 'build'}));
    if (process.env.STUB_INVALID) fs.writeFileSync(path.join(artifacts, 'score.json'), JSON.stringify({valid:false}));
  }
}
process.exit(Number(process.env.STUB_EXIT || '0'));
`;
const QUOTA_TEN_SOURCE = `#!/usr/bin/env node
process.stdout.write('{"usage":{"windows":{"weekly":{"usedPercent":10},"monthly":{"usedPercent":10}}}}');
`;
// Stops the retired default weekly.sh from touching the real reports tree.
// A D12 job must not start this process.
const RETIRED_RUNNER_SOURCE = `#!/usr/bin/env node
const fs = require('node:fs');
if (process.env.STUB_LOG) fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({retired_runner:true, args:process.argv.slice(2)}) + '\\n');
process.exit(97);
`;
// The runner of the publish case. It writes the site data of the day, so the
// job has something to commit under docs/.
const PUBLISH_RUNNER_SOURCE = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({args}) + '\\n');
const model = args[1];
for (const arm of ['a', 'b']) {
  const id = arm + '-' + model.replaceAll('.', '-') + '-' + process.env.WEEK + '-r1';
  const artifacts = path.join(process.env.BENCH_RUNS_ROOT, id, 'artifacts');
  fs.mkdirSync(artifacts, {recursive:true});
  fs.writeFileSync(path.join(artifacts, 'provenance.json'), JSON.stringify({executor:{kind:'opencode'}, model:'opencode-go/' + model, arm, track:'build'}));
}
const docs = process.env.STUB_DOCS_DIR;
fs.mkdirSync(path.join(docs, 'assets', 'data'), {recursive:true});
fs.writeFileSync(path.join(docs, 'assets', 'data', 'benchmark.json'), JSON.stringify({generated_at: '2026-10-27'}) + '\\n');
process.exit(0);
`;
function jobSetup(w: Work) {
  inputs(w, { "glm-5.2": 100, "batch-a": 80 }, undefined, undefined, ["batch-a"]);
  // A .cjs file also works when a parent package declares type=module.
  writeFileSync(join(w.root, "batch.cjs"), BATCH_SOURCE, { mode: 0o755 });
  writeFileSync(join(w.root, "quota.cjs"), QUOTA_TEN_SOURCE, { mode: 0o755 });
  writeFileSync(join(w.root, "retired-runner.cjs"), RETIRED_RUNNER_SOURCE, { mode: 0o755 });
}
// The notice sink of D17. The job appends each line it sends to this file.
// The seam keeps every test away from the PM session.
function notifySink(root: string): string {
  const path = join(root, "notify.sh");
  writeFileSync(path, `#!/usr/bin/env bash\nprintf '%s\\n' "$1" >> ${JSON.stringify(join(root, "notify-sink.txt"))}\n`, { mode: 0o755 });
  return path;
}
function job(w: Work, args: string[] = [], values: Record<string, string> = {}, date = DATE) {
  // A dry run keeps the real batch.sh, so case 6.3.1 can still see 12 planned ids.
  // A live run points at the batch stub. The retired runner must not start.
  const dry = args.includes("--dry-run");
  const seams: Record<string, string> = {
    BENCH_DAILY_POST: "0",
    BENCH_DAILY_QUOTA_CMD: join(w.root, "quota.cjs"),
  };
  if (!dry) {
    seams.BENCH_DAILY_BATCH = join(w.root, "batch.cjs");
    seams.BENCH_DAILY_RUNNER = join(w.root, "retired-runner.cjs");
  }
  return exec(w, "bash", [join(HARNESS, "cron-daily.sh"), ...args], {
    BENCH_RUNS_ROOT: w.runs, BENCH_PRICING_PATH: w.pricing,
    BENCH_DAILY_DIR: w.days, BENCH_DAILY_DATE: date, BENCH_DAILY_GO_FREEZE_END: "1970-01-01",
    BENCH_DAILY_CATALOG: w.catalog,
    BENCH_DAILY_SERVED: w.served,
    BENCH_DAILY_PUBLISH: "0", BENCH_DAILY_LOCK: join(w.root, "weekly-cron.lock"),
    BENCH_DAILY_NOTIFY_CMD: join(w.root, "notify.sh"),
    STUB_LOG: join(w.root, "stub.jsonl"), ARMS: "a b", ...seams, ...values,
  });
}
function lines(r: Result, prefix: string) {
  return (r.stdout + "\n" + r.stderr).split(/\r?\n/).filter(line => line.startsWith(prefix));
}
function calls(w: Work): Json[] {
  const log = join(w.root, "stub.jsonl");
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
}
function batchCalls(w: Work): Json[] {
  return calls(w).filter(call => Array.isArray(call.args) && !call.retired_runner);
}
function record(w: Work, date = DATE): Json { return JSON.parse(readFileSync(join(w.days, `${date}.json`), "utf8")); }
function jobSelection(date = DATE, week = WEEK) {
  return expected("glm-5.2", "untested", [row("glm-5.2", 100), row("batch-a", 80)], [2, 2, 2, 2], {}, date, week);
}
const STUB_IDS = ["a-glm-5-2-2026w44-r1", "b-glm-5-2-2026w44-r1"];
function assertJobPick(r: Result, e: Json) { expect(lines(r, "DAILY_PICK "), `${JOB}: missing exact DAILY_PICK line`).toEqual([pickLine(e)]); }
function assertStartRecord(w: Work, e: Json, jobIndex = 0) {
  const c = batchCalls(w);
  const start = jobIndex * 4;
  const tracks = ["build", "bugfix", "tests", "change"];
  expect(c.length, `${JOB}: missing D12 BENCH_DAILY_BATCH calls`).toBe(start + 4);
  tracks.forEach((track, i) => {
    expect(c[start + i]?.args, `${JOB}: D12 batch ${track} must receive --model`).toEqual(["--model", e.model]);
    expect(c[start + i]?.track, `${JOB}: missing D12 BENCH_TRACK=${track}`).toBe(track);
  });
  expect(c[start], `${JOB}: day record must precede the first D12 batch`).toMatchObject({
    args: ["--model", e.model], week: e.week, record_present: true,
    record: { ...e, run_ids: [], runner_exit: null, go_guard_stop: null },
  });
}
function assertStopped(w: Work, r: Result, step: string) {
  expect(r.status, `${JOB}: missing ${step} failure exit`).not.toBe(0);
  expect(lines(r, `DAILY FAIL ${step}:`), `${JOB}: missing DAILY FAIL ${step} label`).toHaveLength(1);
  expect(lines(r, "DAILY_PICK "), JOB).toEqual([]);
  expect(readdirSync(w.days), `${JOB}: fault writes no day record`).toEqual([]);
  expect(calls(w), JOB).toEqual([]);
  expect(readdirSync(w.runs), JOB).toEqual([]);
}

describe("daily job", () => {
  caseOf("6.3.1 dry run: cron-daily.sh exact pick and 12 planned IDs", w => {
    jobSetup(w); const r = job(w, ["--dry-run"]);
    const guard = lines(r, "DAILY GO-GUARD ");
    expect(guard, `${JOB}: missing D12 DAILY GO-GUARD weekly=10 monthly=10`).toEqual(["DAILY GO-GUARD weekly=10 monthly=10"]);
    expect(r.status, `${JOB}: missing --dry-run; ${r.stderr}`).toBe(0);
    assertJobPick(r, jobSelection());
    expect(planned(r), JOB).toEqual([
      "a-glm-5-2-2026w44-r1", "a-glm-5-2-2026w44-r2", "a-glm-5-2-2026w44-r3",
      "b-glm-5-2-2026w44-r1", "b-glm-5-2-2026w44-r2", "b-glm-5-2-2026w44-r3",
      "bf-a-glm-5-2-2026w44-r1", "bf-b-glm-5-2-2026w44-r1",
      "ch-a-glm-5-2-2026w44-r1", "ch-b-glm-5-2-2026w44-r1",
      "tt-a-glm-5-2-2026w44-r1", "tt-b-glm-5-2-2026w44-r1",
    ]);
    expect(lines(r, "DAILY DRY-RUN "), JOB).toEqual(["DAILY DRY-RUN planned=12"]);
    expect(readdirSync(w.days), JOB).toEqual([]); expect(readdirSync(join(w.root, "reports")), JOB).toEqual(["daily"]);
    expect(readdirSync(w.runs), JOB).toEqual([]); expect(calls(w), JOB).toEqual([]);
  });
  caseOf("6.3.2 empty catalog: cron-daily.sh fails before pick", w => {
    jobSetup(w); writeFileSync(w.catalog, ""); assertStopped(w, job(w), "catalog");
  });
  caseOf("6.3.3 bad inputs: cron-daily.sh catalog and served failure labels", w => {
    jobSetup(w);
    each(["not JSON", "empty live", "empty served"], bad => {
      inputs(w, { "glm-5.2": 100, "batch-a": 80 });
      if (bad === "not JSON") writeFileSync(w.catalog, "not JSON");
      if (bad === "empty live") json(w.catalog, publicCatalogObject([]));
      if (bad === "empty served") writeFileSync(w.served, "");
      assertStopped(w, job(w), bad === "empty served" ? "served" : "catalog");
    });
  });
  caseOf("6.3.4 live mode: cron-daily.sh writes day record before runner", w => {
    jobSetup(w); const r = job(w); const e = jobSelection();
    expect(r.status, `${JOB}: missing D12 BENCH_DAILY_BATCH; ${r.stderr}`).toBe(0);
    assertJobPick(r, e); assertStartRecord(w, e);
    expect(record(w), `${JOB}: missing run_ids and runner_exit update`).toEqual({ ...e, run_ids: STUB_IDS, runner_exit: 0, go_guard_stop: null });
    expect(readdirSync(w.runs).sort(), JOB).toEqual(STUB_IDS);
    expect(lines(r, "DAILY RUNNER "), JOB).toEqual(["DAILY RUNNER exit=0"]);
    expect(lines(r, "DAILY RUNS "), JOB).toEqual(["DAILY RUNS 2"]);
    expect(lines(r, "DAILY PUBLISH "), JOB).toEqual(["DAILY PUBLISH skipped"]);
  });
  caseOf("6.3.5 same day: cron-daily.sh resumes the recorded model", w => {
    jobSetup(w); const a = job(w);
    expect(a.status, `${JOB}: missing D12 BENCH_DAILY_BATCH; ${a.stderr}`).toBe(0);
    assertJobPick(a, jobSelection()); assertStartRecord(w, jobSelection());
    writeFileSync(w.served, "opencode-go/batch-a\n"); const b = job(w);
    expect(b.status, JOB).toBe(0);
    assertJobPick(b, { schema: 1, date: DATE, week: WEEK, model: "glm-5.2", reason: "resume" });
    const four = ["build", "bugfix", "tests", "change"].map(track => ({ args: ["--model", "glm-5.2"], week: WEEK, track, record_present: true }));
    expect(batchCalls(w).map(c => ({ args: c.args, week: c.week, track: c.track, record_present: c.record_present })), `${JOB}: missing D12 BENCH_DAILY_BATCH order`).toEqual([...four, ...four]);
    expect(record(w).model, JOB).toBe("glm-5.2"); expect(record(w).run_ids, JOB).toEqual(STUB_IDS);
    expect(record(w).runner_exit, JOB).toBe(0); expect(readdirSync(w.runs).sort(), JOB).toEqual(STUB_IDS);
  });
  caseOf("6.3.6 next week: cron-daily.sh selects a new model with the recorded date", w => {
    jobSetup(w); const a = job(w);
    expect(a.status, `${JOB}: missing D12 BENCH_DAILY_BATCH; ${a.stderr}`).toBe(0);
    const e = expected("batch-a", "untested", [row("batch-a", 80), row("glm-5.2", 100, DATE)], [2, 2, 2, 1], {}, "2026-11-02", "2026w45");
    const b = job(w, [], {}, "2026-11-02"); expect(b.status, JOB).toBe(0); assertJobPick(b, e); assertStartRecord(w, e, 1);
    const ids = ["a-batch-a-2026w45-r1", "b-batch-a-2026w45-r1"];
    expect(record(w, "2026-11-02"), JOB).toEqual({ ...e, run_ids: ids, runner_exit: 0, go_guard_stop: null });
    expect(record(w), JOB).toEqual({ ...jobSelection(), run_ids: STUB_IDS, runner_exit: 0, go_guard_stop: null });
    expect(readdirSync(w.runs).sort(), JOB).toEqual([...ids, ...STUB_IDS].sort());
  });
  caseOf("6.3.7 lock held: cron-daily.sh selects nothing", async w => {
    jobSetup(w);
    // The child holds flock until stdin closes. READY proves that it owns the lock.
    const holder = spawn("flock", ["-x", join(w.root, "weekly-cron.lock"), "bash", "-c", "printf 'READY\\n'; read -r release"], {
      cwd: w.root, env: env(w), stdio: ["pipe", "pipe", "pipe"],
    });
    try {
      await new Promise<void>((ok, reject) => {
        holder.once("error", reject);
        holder.once("exit", code => reject(new Error(`lock holder exited ${code}`)));
        holder.stdout.once("data", data => String(data) === "READY\n" ? ok() : reject(new Error("lock readiness mismatch")));
      });
      const r = job(w);
      expect(r.status, `${JOB}: missing shared lock; ${r.stderr}`).toBe(3);
      expect(lines(r, "DAILY SKIP "), JOB).toEqual(["DAILY SKIP lock held"]);
      expect(lines(r, "DAILY_PICK "), JOB).toEqual([]); expect(calls(w), JOB).toEqual([]); expect(readdirSync(w.days), JOB).toEqual(["last-skip"]);
      expect(readFileSync(join(w.days, "last-skip"), "utf8").trim()).toBe("lock held");
    } finally {
      const exited = new Promise<void>(ok => holder.once("exit", () => ok()));
      holder.stdin.end("release\n"); await exited;
    }
  });
  caseOf("6.3.8 bad day record: cron-daily.sh stops before runner", w => {
    jobSetup(w); const path = join(w.days, `${DATE}.json`); writeFileSync(path, "not JSON");
    const r = job(w);
    expect(r.status, `${JOB}: invalid day record must exit 2`).toBe(2);
    expect(lines(r, "DAILY_PICK "), JOB).toEqual([]); expect(calls(w), JOB).toEqual([]);
    expect(readFileSync(path, "utf8"), JOB).toBe("not JSON"); expect(readdirSync(w.runs), JOB).toEqual([]);
  });
  caseOf("6.3.9 none: cron-daily.sh publishes nothing", w => {
    jobSetup(w); run(w, "a-glm-5-2-2026w44-r1", "glm-5.2"); run(w, "a-batch-a-2026w44-r1", "batch-a");
    const { repo } = pushRepo(w);
    const callLog = join(w.root, "skip-call-log.txt");
    writeFileSync(join(w.bin, "python3"), `#!/usr/bin/env bash
case "$1" in
  */watch-catalog.py) printf 'watch\\n' >> ${JSON.stringify(callLog)} ;;
  */export-evidence.py) printf 'export\\n' >> ${JSON.stringify(callLog)} ;;
esac
exec /usr/bin/python3 "$@"
`, { mode: 0o755 });
    const r = runCopied(w, repo, false, {
      PATH: `${join(w.root, "git-bin")}:${w.bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    }).result;
    expect(r.status, `${JOB}: none is a skip; ${r.stderr}`).toBe(3);
    assertJobPick(r, expected(null, "none", [], [2, 2, 0, 0], { this_week: ["batch-a", "glm-5.2"] }));
    expect(readdirSync(w.days).sort(), JOB).toEqual([`${DATE}.json`, "last-skip"]);
    expect(record(w), `${JOB}: skip record must keep the date, reason, and empty run list`)
      .toMatchObject({ date: DATE, reason: "no eligible model", run_ids: [] });
    expect(readFileSync(callLog, "utf8").trim().split(/\r?\n/), `${JOB}: watch then export once`)
      .toEqual(["watch", "export"]);
    expect(calls(w), JOB).toEqual([]);
    expect(lines(r, "DAILY PUBLISH "), JOB).toEqual(["DAILY PUBLISH none"]);
    expect(readdirSync(w.runs).sort(), JOB).toEqual(["a-batch-a-2026w44-r1", "a-glm-5-2-2026w44-r1"]);
    const cronPath = join(repo, "harness/cron-daily.sh");
    const cron = readFileSync(cronPath, "utf8");
    const neutralized = cron.replace(/no_model_end\(\) \{[\s\S]*?\n\}/, `no_model_end() {
  echo "DAILY SKIP no eligible model"
  echo "DAILY PUBLISH none"
  echo "DAILY END $(date -Is)"
  exit "$SKIP_RC"
}`);
    expect(neutralized, `${JOB}: neutralized skip path must match the job copy`).not.toBe(cron);
    writeFileSync(cronPath, neutralized);
    rmSync(join(w.days, `${DATE}.json`), { force: true });
    writeFileSync(callLog, "");
    const broken = runCopied(w, repo, false, {
      PATH: `${join(w.root, "git-bin")}:${w.bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    }).result;
    expect(broken.status, `${JOB}: neutralized skip path must exit 3`).toBe(3);
    expect(readdirSync(w.days), `${JOB}: neutralized skip path must lose the day record`).toEqual([]);
    expect(readFileSync(callLog, "utf8"), `${JOB}: neutralized skip path must skip watch and export`).toBe("");
  });
  caseOf("6.3.10 runner failure: day record runner_exit is 4", w => {
    jobSetup(w); const r = job(w, [], { STUB_EXIT: "4" });
    expect(r.status, `${JOB}: runner failure must stop publishing`).not.toBe(0);
    assertJobPick(r, jobSelection()); assertStartRecord(w, jobSelection());
    expect(record(w), JOB).toEqual({ ...jobSelection(), run_ids: STUB_IDS, runner_exit: 4, go_guard_stop: null });
    expect(lines(r, "DAILY RUNNER "), JOB).toEqual(["DAILY RUNNER exit=4"]);
    expect(lines(r, "DAILY PUBLISH "), JOB).toEqual(["DAILY PUBLISH none"]);
  });
  caseOf("6.3.11 shared lock: cron-daily.sh selects nothing", async w => {
    jobSetup(w);
    // The holder keeps a shared lock. The job takes the lock exclusively, so
    // a second daily job must skip.
    const holder = spawn("flock", ["-s", join(w.root, "weekly-cron.lock"), "bash", "-c", "printf 'READY\\n'; read -r release"], {
      cwd: w.root, env: env(w), stdio: ["pipe", "pipe", "pipe"],
    });
    try {
      await new Promise<void>((ok, reject) => {
        holder.once("error", reject);
        holder.once("exit", code => reject(new Error(`lock holder exited ${code}`)));
        holder.stdout.once("data", data => String(data) === "READY\n" ? ok() : reject(new Error("lock readiness mismatch")));
      });
      const r = job(w);
      expect(r.status, `${JOB}: a shared lock must skip the job; ${r.stderr}`).toBe(3);
      expect(lines(r, "DAILY SKIP "), JOB).toEqual(["DAILY SKIP lock held"]);
      expect(lines(r, "DAILY_PICK "), JOB).toEqual([]); expect(calls(w), JOB).toEqual([]); expect(readdirSync(w.days), JOB).toEqual(["last-skip"]);
      expect(readFileSync(join(w.days, "last-skip"), "utf8").trim()).toBe("lock held");
    } finally {
      const exited = new Promise<void>(ok => holder.once("exit", () => ok()));
      holder.stdin.end("release\n"); await exited;
    }
  });
  caseOf("6.3.12 zero runs: cron-daily.sh fails the day", w => {
    jobSetup(w); const r = job(w, [], { STUB_NO_RUNS: "1" });
    expect(r.status, `${JOB}: a runner with no run must fail the day`).not.toBe(0);
    assertJobPick(r, jobSelection()); assertStartRecord(w, jobSelection());
    expect(lines(r, "DAILY RUNNER "), JOB).toEqual(["DAILY RUNNER exit=0"]);
    expect(lines(r, "DAILY RUNS "), JOB).toEqual(["DAILY RUNS 0"]);
    expect(lines(r, "DAILY FAIL runs:"), JOB).toEqual(["DAILY FAIL runs: the runner produced no runs"]);
    expect(lines(r, "DAILY PUBLISH "), JOB).toEqual(["DAILY PUBLISH none"]);
    expect(record(w), JOB).toEqual({ ...jobSelection(), run_ids: [], runner_exit: 0, go_guard_stop: null });
    expect(readdirSync(w.runs), JOB).toEqual([]);
  });
});

describe("artifacts", () => {
  caseOf("6.4.1 weekly.sh forwards batch.sh --model arguments", () => {
    const weekly = readFileSync(join(HARNESS, "weekly.sh"), "utf8");
    const invocations = weekly.split(/\r?\n/).filter(line => /^\s*if ! BENCH_TRACK="\$track" \.\/batch\.sh/.test(line));
    expect(invocations, `${PIN}: weekly.sh lacks ./batch.sh "$@"`).toEqual(['  if ! BENCH_TRACK="$track" ./batch.sh "$@"; then']);
  });
  caseOf("6.4.2 batch.sh retains the exact self-check scrub list", () => {
    const batch = readFileSync(join(HARNESS, "batch.sh"), "utf8");
    const invocations = batch.split(/\r?\n/).filter(line => line.includes('npm run --silent "$meta_script"'));
    expect(invocations, `${PIN}: self-check must retain BENCH_TRACK and repeat scrubbing`).toEqual([
      '    if ! env -u BENCH_TRACK -u REPS -u REPS_BUILD -u REPS_BUGFIX -u REPS_TESTS -u REPS_CHANGE -u REPS_DOCS_AND_OPS npm run --silent "$meta_script" "${meta_args[@]}" >> "meta-selfcheck.log" 2>&1; then',
    ]);
  });
  caseOf("6.4.3 publish scope: cron-daily.sh commits only docs/", () => {
    const cron = readFileSync(join(HARNESS, "cron-daily.sh"), "utf8");
    const adds = cron.split(/\r?\n/).filter(line => line.includes(" add --"));
    expect(cron.includes("git add docs/"), `${JOB}: the job must not stage all of docs/`).toBe(false);
    expect(adds.length, `${JOB}: the job must stage explicit paths`).toBeGreaterThan(0);
    for (const line of adds) {
      expect(line, `${JOB}: every add is allowlisted`).toContain('"${PUBLISH_PATHS[@]}"');
    }
    const checks = cron.split(/\r?\n/).filter(line => line.includes("diff --cached --quiet"));
    expect(checks, `${JOB}: the empty check must be limited to the allowlist`).toEqual(['  git -C "$PUB_WT" diff --cached --quiet -- "${PUBLISH_PATHS[@]}"']);
    const commits = cron.split(/\r?\n/).filter(line => line.includes('git -C "$PUB_WT" commit'));
    expect(commits, `${JOB}: the publish commit must be limited to the allowlist`).toEqual(['  if ! git -C "$PUB_WT" commit -q -F "$MSG_FILE" -- "${PUBLISH_PATHS[@]}"; then']);
    expect(cron, `${JOB}: the worktree must start at origin/main`).toContain('git worktree add -q --detach "$PUB_WT" "$base"');
    expect(cron, `${JOB}: the whole outgoing diff must be scanned`).toContain('git -C "$PUB_WT" diff --no-renames "$base".."$commit" --name-only -z');
    const pushes = cron.split(/\r?\n/).filter(line => line.includes("git push"));
    expect(pushes.some(line => /git push origin ["']?\$\{?[A-Za-z_][A-Za-z0-9_]*\}?:main/.test(line)), `${JOB}: missing D16 git push origin <sha>:main`).toBe(true);
    expect(cron.includes("git push origin main"), `${JOB}: D16 forbids git push origin main`).toBe(false);
  });
  caseOf("6.4.4 publish scope: the publish commit holds only docs/", w => {
    // A temporary git repository. The script runs from a copy inside it, so
    // its git commands act on the temporary root only.
    jobSetup(w);
    const repo = join(w.root, "pub");
    const origin = join(w.root, "origin.git");
    const gitEnv = { PATH: "/usr/bin:/bin", HOME: w.home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
    const git = (args: string[], cwd = repo) => {
      const r = spawnSync("git", args, { cwd, env: gitEnv, encoding: "utf8" });
      if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      return r.stdout.trim();
    };
    git(["init", "-q", "-b", "main", repo], w.root);
    git(["init", "-q", "--bare", "-b", "main", origin], w.root);
    git(["config", "user.email", "schedule@example.invalid"]);
    git(["config", "user.name", "Schedule Test"]);
    git(["remote", "add", "origin", origin]);
    mkdirSync(join(repo, "harness"), { recursive: true });
    mkdirSync(join(repo, "harness/model-guide"), { recursive: true });
    mkdirSync(join(repo, "docs/assets/data"), { recursive: true });
    copyFileSync(join(HARNESS, "cron-daily.sh"), join(repo, "harness/cron-daily.sh"));
    copyRoutineScripts(repo);
    // cron-daily.sh sources opencode-host.sh (track opencode_host_isolation).
    copyFileSync(join(HARNESS, "opencode-host.sh"), join(repo, "harness/opencode-host.sh"));
    copyFileSync(join(HARNESS, "model-guide/leak-check.ts"), join(repo, "harness/model-guide/leak-check.ts"));
    for (const name of ["daily-pick.ts", "go-cost.ts", "candidate-contract.ts", "package.json", "toolchain.sh"])
      symlinkSync(join(HARNESS, name), join(repo, "harness", name));
    symlinkSync(join(HARNESS, "node_modules"), join(repo, "harness/node_modules"));
    writeFileSync(join(repo, "docs/index.html"), "<html></html>\n");
    git(["add", "docs/"]);
    git(["commit", "-q", "-m", "initial"]);
    // origin/main must be an ancestor of the later docs commit (D16).
    git(["push", "-q", "origin", "main"]);
    // A path outside docs/, staged before the job runs.
    writeFileSync(join(repo, "secret.txt"), "not for the publish\n");
    git(["add", "secret.txt"]);
    // The runner writes the site data and the two run directories.
    writeFileSync(join(w.root, "publish-runner.cjs"), PUBLISH_RUNNER_SOURCE, { mode: 0o755 });
    const r = spawnSync("bash", [join(repo, "harness/cron-daily.sh")], {
      cwd: repo, encoding: "utf8", timeout: 30_000,
      env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: w.home, TMPDIR: w.root,
        TSX_DISABLE_CACHE: "1", _BENCH_ENV_LOADED: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
        BENCH_RUNS_ROOT: w.runs, BENCH_PRICING_PATH: w.pricing, BENCH_DAILY_DIR: w.days,
        BENCH_DAILY_DATE: DATE, BENCH_DAILY_GO_FREEZE_END: "1970-01-01",
        BENCH_DAILY_CATALOG: w.catalog, BENCH_DAILY_SERVED: w.served,
        BENCH_DAILY_BATCH: join(w.root, "publish-runner.cjs"), BENCH_DAILY_POST: "0",
        BENCH_DAILY_QUOTA_CMD: join(w.root, "quota.cjs"), BENCH_DAILY_PUBLISH: "1",
        BENCH_DAILY_NOTIFY_CMD: notifySink(w.root),
        BENCH_DAILY_LOCK: join(w.root, "publish.lock"), STUB_LOG: join(w.root, "publish-stub.jsonl"),
        BENCH_MEMINFO: w.meminfo,
        STUB_DOCS_DIR: join(repo, "docs") },
    });
    const result: Result = { status: r.status, stdout: r.stdout, stderr: r.stderr };
    expect(result.status, `${JOB}: missing D12 BENCH_DAILY_BATCH; D16 git push origin <sha>:main; ${result.stderr}`).toBe(0);
    const published = lines(result, "DAILY PUBLISH ");
    expect(published.length, JOB).toBe(1);
    expect(published[0], JOB).toMatch(/^DAILY PUBLISH [0-9a-f]{7,}$/);
    expect(lines(result, "DAILY FAIL "), JOB).toEqual([]);
    const committed = git(["show", "--name-only", "--format=", "origin/main"]).split("\n").filter(Boolean).sort();
    expect(committed, `${JOB}: the publish commit must hold only docs/`).toEqual(["docs/assets/data/benchmark.json"]);
    const pushed = git(["ls-tree", "-r", "--name-only", "main"], origin).split("\n").filter(Boolean).sort();
    expect(pushed, `${JOB}: the push must hold only docs/`).toEqual(["docs/assets/data/benchmark.json", "docs/index.html"]);
    expect(git(["ls-files", "--cached"]).split("\n"), JOB).toContain("secret.txt");
    expect(git(["log", "-1", "--format=%s"], origin), JOB).toBe("Publish daily 2026-10-26 OpenCode Go results: glm-5.2 (untested).");
  });
  caseOf("6.4.6 a leaking ingest output is dropped; the benchmark still publishes", w => {
    jobSetup(w);
    const repo = join(w.root, "pub");
    const origin = join(w.root, "origin.git");
    const gitEnv = { PATH: "/usr/bin:/bin", HOME: w.home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
    const git = (args: string[], cwd = repo) => {
      const r = spawnSync("git", args, { cwd, env: gitEnv, encoding: "utf8" });
      if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      return r.stdout.trim();
    };
    git(["init", "-q", "-b", "main", repo], w.root);
    git(["init", "-q", "--bare", "-b", "main", origin], w.root);
    git(["config", "user.email", "schedule@example.invalid"]);
    git(["config", "user.name", "Schedule Test"]);
    git(["remote", "add", "origin", origin]);
    mkdirSync(join(repo, "harness/model-guide"), { recursive: true });
    mkdirSync(join(repo, "docs/assets/data"), { recursive: true });
    copyFileSync(join(HARNESS, "cron-daily.sh"), join(repo, "harness/cron-daily.sh"));
    copyRoutineScripts(repo);
    copyFileSync(join(HARNESS, "opencode-host.sh"), join(repo, "harness/opencode-host.sh"));
    copyFileSync(join(HARNESS, "model-guide/leak-check.ts"), join(repo, "harness/model-guide/leak-check.ts"));
    for (const name of ["daily-pick.ts", "go-cost.ts", "candidate-contract.ts", "package.json", "toolchain.sh"])
      symlinkSync(join(HARNESS, name), join(repo, "harness", name));
    symlinkSync(join(HARNESS, "node_modules"), join(repo, "harness/node_modules"));
    writeFileSync(join(repo, "docs/index.html"), "<html></html>\n");
    git(["add", "docs/"]);
    git(["commit", "-q", "-m", "initial"]);
    git(["push", "-q", "origin", "main"]);
    const privateDir = join(w.root, "private");
    mkdirSync(join(privateDir, "sets/mg/diffs"), { recursive: true });
    mkdirSync(join(privateDir, "sets/mg/src"), { recursive: true });
    writeFileSync(join(privateDir, "sets/mg/diffs/seed.diff"),
      "L1 +0123456789abcdefghijklmnopqrstuvwxyz\n");
    writeFileSync(join(privateDir, "sets/mg/src/seed.diff"),
      "L1 -base content only;\n");
    writeFileSync(join(repo, "harness/model-guide/ingest.sh"), `#!/usr/bin/env bash
ROOT="$(cd "$(dirname "\${BASH_SOURCE[0]}")/../.." && pwd)"
mkdir -p "$ROOT/docs/assets/data"
printf '%s\\n' '{"note":"0123456789abcdefghijklmnopqrstuvwxyz"}' > "$ROOT/docs/assets/data/real-work.json"
printf '%s\\n' '<html>0123456789abcdefghijklmnopqrstuvwxyz</html>' > "$ROOT/docs/index.html"
printf '%s\\n' '<html>0123456789abcdefghijklmnopqrstuvwxyz</html>' > "$ROOT/docs/real-work.html"
echo "update: written docs/index.html"
exit 0
`, { mode: 0o755 });
    writeFileSync(join(w.root, "publish-runner.cjs"), PUBLISH_RUNNER_SOURCE, { mode: 0o755 });
    const r = spawnSync("bash", [join(repo, "harness/cron-daily.sh")], {
      cwd: repo, encoding: "utf8", timeout: 30_000,
      env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: w.home, TMPDIR: w.root,
        TSX_DISABLE_CACHE: "1", _BENCH_ENV_LOADED: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
        BENCH_RUNS_ROOT: w.runs, BENCH_PRICING_PATH: w.pricing, BENCH_DAILY_DIR: w.days,
        BENCH_DAILY_DATE: DATE, BENCH_DAILY_GO_FREEZE_END: "1970-01-01",
        BENCH_DAILY_CATALOG: w.catalog, BENCH_DAILY_SERVED: w.served,
        BENCH_DAILY_BATCH: join(w.root, "publish-runner.cjs"), BENCH_DAILY_POST: "0",
        BENCH_DAILY_QUOTA_CMD: join(w.root, "quota.cjs"), BENCH_DAILY_PUBLISH: "1",
        BENCH_DAILY_NOTIFY_CMD: notifySink(w.root),
        BENCH_DAILY_LOCK: join(w.root, "publish.lock"), STUB_LOG: join(w.root, "publish-stub.jsonl"),
        BENCH_MEMINFO: w.meminfo, MODEL_GUIDE_PRIVATE_DIR: privateDir,
        STUB_DOCS_DIR: join(repo, "docs") },
    });
    const result: Result = { status: r.status, stdout: r.stdout, stderr: r.stderr };
    expect(result.status, `${JOB}: the benchmark must still publish\n${result.stdout}\n${result.stderr}`).toBe(0);
    expect(lines(result, "DAILY INGEST OK "), result.stdout).toHaveLength(1);
    expect(lines(result, "DAILY INGEST SKIPPED"), result.stdout).toHaveLength(1);
    expect(lines(result, "DAILY PUBLISH "), result.stdout).toHaveLength(1);
    const committed = git(["show", "--name-only", "--format=", "origin/main"]).split("\n").filter(Boolean).sort();
    expect(committed, `${JOB}: the leaking ingest output must not be committed`)
      .toEqual(["docs/assets/data/benchmark.json"]);
    const pushed = git(["ls-tree", "-r", "--name-only", "main"], origin).split("\n").filter(Boolean).sort();
    expect(pushed, `${JOB}: the push holds only the benchmark output`)
      .toEqual(["docs/assets/data/benchmark.json", "docs/index.html"]);
    expect(git(["show", "origin/main:docs/index.html"]),
      `${JOB}: the leaking ingest page must stay local`).toBe("<html></html>");
  });
  caseOf("6.4.7 a failing scan refuses the whole push", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    const remoteBefore = git(["rev-parse", "main"], origin);
    writeFileSync(join(repo, "harness/model-guide/leak-check.ts"),
      "process.stdout.write('leak-check: seeded-line: docs/assets/data/benchmark.json\\n');\nprocess.exit(2);\n");
    const { result } = runCopied(w, repo, true);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1);
    expect(lines(result, "DAILY FAIL publish:").map(line => line.split(": ").slice(0, 2).join(": ")),
      `${JOB}: a failed scan must refuse the push`).toEqual(["DAILY FAIL publish: leak in the publication candidate"]);
    expect(lines(result, "DAILY PUBLISH "), `${JOB}: a refused push prints no publish`).toEqual([]);
    expect(lines(result, "DAILY PUSH "), `${JOB}: a refused push prints no push`).toEqual([]);
    expect(git(["rev-parse", "main"], origin), `${JOB}: the remote must stay unchanged`).toBe(remoteBefore);
    expect(git(["log", "--format=%s", "main"], origin), `${JOB}: no publication may reach the remote`).not.toContain("Publish daily");
  });
  caseOf("6.4.8 a failed ingest still publishes the benchmark alone", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    const privateDir = join(w.root, "private");
    mkdirSync(join(privateDir, "sets/mg/diffs"), { recursive: true });
    mkdirSync(join(privateDir, "sets/mg/src"), { recursive: true });
    writeFileSync(join(privateDir, "sets/mg/diffs/seed.diff"),
      "L1 +0123456789abcdefghijklmnopqrstuvwxyz\n");
    writeFileSync(join(privateDir, "sets/mg/src/seed.diff"),
      "L1 -base content only;\n");
    mkdirSync(join(repo, "docs/assets/data"), { recursive: true });
    writeFileSync(join(repo, "docs/assets/data/real-work.json"), "stale ingest output\n");
    writeFileSync(join(repo, "docs/index.html"),
      "<html>0123456789abcdefghijklmnopqrstuvwxyz</html>\n");
    writeFileSync(join(repo, "docs/real-work.html"),
      "<html>0123456789abcdefghijklmnopqrstuvwxyz</html>\n");
    writeFileSync(join(repo, "harness/model-guide/ingest.sh"),
      "#!/usr/bin/env bash\necho 'ingest: refused synthetic' >&2\nexit 7\n", { mode: 0o755 });
    const { result } = runCopied(w, repo, true, { MODEL_GUIDE_PRIVATE_DIR: privateDir });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(lines(result, "DAILY INGEST FAIL "), `${JOB}: the failed ingest must be logged`).toHaveLength(1);
    expect(lines(result, "DAILY INGEST OK "), `${JOB}: no ingest success`).toEqual([]);
    expect(lines(result, "DAILY PUBLISH "), `${JOB}: the benchmark must publish`).toHaveLength(1);
    const pushed = git(["ls-tree", "-r", "--name-only", "main"], origin).split("\n").filter(Boolean).sort();
    expect(pushed, `${JOB}: no ingest path may leave`).toEqual(["docs/assets/data/benchmark.json", "docs/index.html"]);
    expect(git(["show", "origin/main:docs/index.html"]),
      `${JOB}: the failed ingest page must stay local`).toBe("<html></html>");
    expect(git(["log", "-1", "--format=%s"], origin), `${JOB}: the remote tip is the publication`).toMatch(/^Publish daily /);
  });
  caseOf("6.4.9 a failed publication diff refuses the push", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    successfulIngest(repo);
    const remoteBefore = git(["rev-parse", "main"], origin);
    const wrap = publicationFaultGit(w, "diff");
    const { result } = runCopied(w, repo, true, { PATH: wrap.path });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1);
    expect(lines(result, "DAILY PUBLISH "), `${JOB}: no publish after a failed diff`).toEqual([]);
    expect(lines(result, "DAILY PUSH "), `${JOB}: no push after a failed diff`).toEqual([]);
    expect(lines(result, "DAILY INGEST SKIPPED"), `${JOB}: a failed diff is not an ingest leak`).toEqual([]);
    expect(readFileSync(wrap.log, "utf8").split("\n").filter(line => line.startsWith("push ")),
      `${JOB}: no push command after a failed diff`).toEqual([]);
    expect(git(["rev-parse", "main"], origin), `${JOB}: the remote stays unchanged`).toBe(remoteBefore);
  });
  caseOf("6.4.13 a failed path-list read refuses the push", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    successfulIngest(repo);
    const remoteBefore = git(["rev-parse", "main"], origin);
    const wrap = publicationFaultGit(w, "path-read");
    expect(existsSync(join(w.root, "path-read-failed")), `${JOB}: the path-list read fault starts clean`).toBe(false);
    const { result } = runCopied(w, repo, true, { PATH: wrap.path });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1);
    expect(lines(result, "DAILY FAIL publish:").map(line => line.split(": ").slice(0, 2).join(": ")),
      `${JOB}: a failed path-list read must refuse the push`).toEqual(["DAILY FAIL publish: candidate construction failed"]);
    const loader = exec(w, "bash", ["-c", `eval "$(sed -n '/^publication_load_paths() {/,/^}/p; /^publication_paths_allowed() {/,/^}/p; /^publication_candidate() {/,/^}/p' ${JSON.stringify(join(HARNESS, "cron-daily.sh"))})"
publication_diff_paths() { return 0; }
publication_load_paths() { return 1; }
PUBLISH_DIFF=${JSON.stringify(join(w.root, "path-read-failed"))}
PUBLISH_PATHS_LIST=(docs/assets/data/benchmark.json)
if publication_paths_allowed base commit 2> ${JSON.stringify(join(w.root, "allowlist-error"))}; then rc=0; else rc=$?; fi
if publication_candidate base commit 2>> ${JSON.stringify(join(w.root, "allowlist-error"))}; then candidate_rc=0; else candidate_rc=$?; fi
printf '%s %s\\n' "$rc" "$candidate_rc"
exit 0`]);
    expect(loader.status, `${loader.stderr}`).toBe(0);
    expect(loader.stdout.trim(), `${JOB}: both publication functions must reject a path-list read failure`).toBe("1 1");
    expect(readFileSync(join(w.root, "allowlist-error"), "utf8"),
      `${JOB}: each function must print one path-list read failure`).toBe("publish: path list read failed\npublish: path list read failed\n");
    expect(lines(result, "DAILY PUBLISH "), `${JOB}: no publish after a failed path-list read`).toEqual([]);
    expect(lines(result, "DAILY PUSH "), `${JOB}: no push after a failed path-list read`).toEqual([]);
    expect(lines(result, "DAILY INGEST SKIPPED"), `${JOB}: a failed path-list read is not an ingest leak`).toEqual([]);
    expect(readFileSync(wrap.log, "utf8").split("\n").filter(line => line.startsWith("push ")),
      `${JOB}: no push command after a failed path-list read`).toEqual([]);
    expect(readFileSync(wrap.log, "utf8").split("\n").filter(line => line.includes(" show ")),
      `${JOB}: no candidate blob extraction after a failed path-list read`).toEqual([]);
    expect(existsSync(join(w.root, "path-read-failed")), `${JOB}: the path-list read must fail`).toBe(true);
    expect(git(["rev-parse", "main"], origin), `${JOB}: the remote stays unchanged`).toBe(remoteBefore);
  });
  caseOf("6.4.14 a copy from the remote base still publishes", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    mkdirSync(join(repo, "notes"), { recursive: true });
    writeFileSync(join(repo, "notes/source.txt"), "public source\n");
    git(["add", "notes/source.txt"]);
    git(["commit", "-q", "-m", "public source"]);
    git(["push", "-q", "origin", "main"]);
    successfulIngest(repo);
    const wrap = publicationFaultGit(w, "copy");
    const { result } = runCopied(w, repo, true, { PATH: wrap.path });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(lines(result, "DAILY FAIL "), `${result.stderr}`).toEqual([]);
    expect(lines(result, "DAILY PUBLISH "), JOB).toHaveLength(1);
    expect(lines(result, "DAILY PUSH "), JOB).toHaveLength(1);
    const pushed = git(["ls-tree", "-r", "--name-only", "main"], origin).split("\n").filter(Boolean).sort();
    expect(pushed, `${JOB}: the copy destination must publish`).toEqual([
      "docs/assets/data/benchmark.json", "docs/assets/data/real-work.json", "docs/index.html", "docs/real-work.html", "notes/source.txt",
    ]);
    expect(git(["show", "origin/main:docs/real-work.html"]), `${JOB}: the copied content must publish`).toBe("public source");
    expect(git(["diff-tree", "--no-commit-id", "--name-status", "-r", "--find-copies-harder", "origin/main"]).split("\n"),
      `${JOB}: the destination is listed as a copy`).toContain("C100\tnotes/source.txt\tdocs/real-work.html");
  });
  caseOf("6.4.10 a failed blob extraction refuses the push", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    successfulIngest(repo);
    const remoteBefore = git(["rev-parse", "main"], origin);
    const wrap = publicationFaultGit(w, "show");
    const { result } = runCopied(w, repo, true, { PATH: wrap.path });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1);
    expect(lines(result, "DAILY PUBLISH "), `${JOB}: no publish after a failed extraction`).toEqual([]);
    expect(lines(result, "DAILY PUSH "), `${JOB}: no push after a failed extraction`).toEqual([]);
    expect(lines(result, "DAILY INGEST SKIPPED"), `${JOB}: a failed extraction is not an ingest leak`).toEqual([]);
    expect(readFileSync(wrap.log, "utf8").split("\n").filter(line => line.startsWith("push ")),
      `${JOB}: no push command after a failed extraction`).toEqual([]);
    expect(git(["rev-parse", "main"], origin), `${JOB}: the remote stays unchanged`).toBe(remoteBefore);
  });
  caseOf("6.4.11 a rename from outside the allowlist refuses the push", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    mkdirSync(join(repo, "notes"), { recursive: true });
    writeFileSync(join(repo, "notes/old.txt"), "private source\n");
    git(["add", "notes/old.txt"]);
    git(["commit", "-q", "-m", "private source"]);
    git(["push", "-q", "origin", "main"]);
    successfulIngest(repo);
    const remoteBefore = git(["rev-parse", "main"], origin);
    const wrap = publicationFaultGit(w, "rename");
    const { result } = runCopied(w, repo, true, { PATH: wrap.path });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1);
    expect(result.stderr, `${JOB}: both rename paths must be checked`)
      .toContain("publish: path outside the allowlist: notes/old.txt");
    expect(lines(result, "DAILY PUBLISH "), `${JOB}: no publish after a refused rename`).toEqual([]);
    expect(lines(result, "DAILY PUSH "), `${JOB}: no push after a refused rename`).toEqual([]);
    expect(lines(result, "DAILY INGEST SKIPPED"), `${JOB}: a refused rename is not an ingest leak`).toEqual([]);
    expect(readFileSync(wrap.log, "utf8").split("\n").filter(line => line.startsWith("push ")),
      `${JOB}: no push command after a refused rename`).toEqual([]);
    expect(git(["rev-parse", "main"], origin), `${JOB}: the remote stays unchanged`).toBe(remoteBefore);
  });
  caseOf("6.4.12 stale publication worktree records do not break the next run", w => {
    jobSetup(w);
    const { repo, git } = pushRepo(w);
    const publicationDir = join(repo, ".tmp/daily-publication");
    git(["worktree", "add", "--detach", publicationDir, "HEAD"]);
    rmSync(publicationDir, { recursive: true });
    const first = runCopied(w, repo, true);
    expect(first.result.status, `${first.result.stdout}\n${first.result.stderr}`).toBe(0);
    expect(existsSync(publicationDir), `${JOB}: the first publication directory is removed`).toBe(false);

    git(["worktree", "add", "--detach", publicationDir, "HEAD"]);
    writeFileSync(join(publicationDir, "leftover.txt"), "leftover worktree\n");
    const second = runCopied(w, repo, true);
    expect(second.result.status, `${second.result.stdout}\n${second.result.stderr}`).toBe(0);
    expect(existsSync(publicationDir), `${JOB}: the leftover publication directory is removed`).toBe(false);
    expect(git(["worktree", "list", "--porcelain"]).split("worktree ").length - 1,
      `${JOB}: no publication worktree record remains`).toBe(1);
  });
  caseOf("6.4.5 header: cron-daily.sh names the timer and Persistent=false", () => {
    const cron = readFileSync(join(HARNESS, "cron-daily.sh"), "utf8");
    const header = cron.split(/^set -u$/m)[0];
    expect(header, `${JOB}: missing D11 harness/systemd/lending-desk-daily.timer`).toContain("harness/systemd/lending-desk-daily.timer");
    expect(header, `${JOB}: missing D11 Persistent=false`).toContain("Persistent=false");
    expect(header.includes("0 1 * * 0,3"), `${JOB}: D11 forbids the crontab install line`).toBe(false);
  });
  caseOf("6.4.6 live quota source: cron-daily.sh names the local port read", () => {
    const cron = readFileSync(join(HARNESS, "cron-daily.sh"), "utf8");
    for (const token of ["openchamber status --json", "127.0.0.1", "/api/quota/opencode-go", "usedPercent"]) {
      expect(cron, `${JOB}: missing D12 live quota token ${token}`).toContain(token);
    }
    expect(cron.includes("http://127.0.0.1:"), `${JOB}: D12 GET host must be 127.0.0.1`).toBe(true);
  });
  caseOf("6.4.7 post steps: cron-daily.sh names the steps after the four batches", () => {
    const cron = readFileSync(join(HARNESS, "cron-daily.sh"), "utf8");
    for (const name of ["rescore-doctor.sh", "recost.sh", "export-site-data.py", "cleanup.sh"]) {
      expect(cron, `${JOB}: missing D12 post step ${name}`).toContain(name);
    }
    expect(cron, `${JOB}: the job must not rebuild the archived model pages`).not.toContain("generate-model-pages.py");
  });
});

// ---- Section 12: the adversarial cases ------------------------------------------

// The runner of case 12.4. Its runs are not valid, so the model counts as
// tested (spec D3) and the next day selects another model.
const INVALID_RUNNER_SOURCE = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({args, week: process.env.WEEK}) + '\\n');
const model = args[1];
for (const arm of ['a', 'b']) {
  const id = arm + '-' + model.replaceAll('.', '-') + '-' + process.env.WEEK + '-r1';
  const artifacts = path.join(process.env.BENCH_RUNS_ROOT, id, 'artifacts');
  fs.mkdirSync(artifacts, {recursive:true});
  fs.writeFileSync(path.join(artifacts, 'provenance.json'), JSON.stringify({executor:{kind:'opencode'}, model:'opencode-go/' + model, arm, track:'build'}));
  fs.writeFileSync(path.join(artifacts, 'score.json'), JSON.stringify({valid:false}));
}
process.exit(0);
`;

// A listing of a directory tree. The scratch directory holds the caches of the
// runtime, so it is one entry and the tree under it is not read.
function listing(root: string, skip: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      if (full === skip) { out.push(`${rel}/`); continue; }
      const st = statSync(full);
      if (st.isDirectory()) { out.push(`${rel}/`); walk(full, rel); }
      else out.push(`${rel}:${st.size}`);
    }
  };
  walk(root, "");
  return out;
}

describe("adversarial", () => {
  caseOf("12.1 two models on one day: cron-daily.sh keeps the recorded model until the operator deletes the record", w => {
    jobSetup(w);
    const first = job(w);
    expect(first.status, `${JOB}: missing D12 BENCH_DAILY_BATCH; ${first.stderr}`).toBe(0);
    assertJobPick(first, jobSelection());
    // A new live list. A new selection would now give another model, but the
    // record of the day holds the model of the day (spec rule 1).
    json(w.catalog, publicCatalogObject(["batch-a"]));
    const second = job(w);
    expect(second.status, `${JOB}: the second job run must succeed; ${second.stderr}`).toBe(0);
    assertJobPick(second, { schema: 1, date: DATE, week: WEEK, model: "glm-5.2", reason: "resume" });
    // The operator deleted the day record. The job has no record to resume, so
    // it makes a new pick. The plan names this deletion as an operator action.
    rmSync(join(w.days, `${DATE}.json`));
    const third = job(w);
    expect(third.status, `${JOB}: the third job run must succeed; ${third.stderr}`).toBe(0);
    const e = expected("batch-a", "untested", [row("batch-a", 80)], [1, 1, 1, 1], { gone: ["glm-5.2"] });
    assertJobPick(third, e);
    expect(record(w), `${JOB}: the new pick must reach the day record`).toEqual({
      ...e, run_ids: ["a-batch-a-2026w44-r1", "b-batch-a-2026w44-r1"], runner_exit: 0, go_guard_stop: null,
    });
    expect(batchCalls(w).map(c => c.args), `${JOB}: missing D12 BENCH_DAILY_BATCH calls`).toEqual([
      ...Array(8).fill(["--model", "glm-5.2"]), ["--model", "batch-a"], ["--model", "batch-a"], ["--model", "batch-a"], ["--model", "batch-a"],
    ]);
  });
  caseOf("12.2 unpriced served id: alias metadata does not gate its run path", w => {
    jobSetup(w);
    // The live list holds an id that the price table names in aliases only.
    // The alias points at a model with more requests, so a selector that
    // resolves the live list through aliases would pick that model.
    inputs(w, { a: 50, b: 100 }, ["x-alias", "a"], ["x-alias", "a", "b"], [], { "x-alias": "b" });
    const r = job(w);
    expect(r.status, `${JOB}: missing D12 BENCH_DAILY_BATCH; ${r.stderr}`).toBe(0);
    const e = expected("a", "untested", [row("a", 50), row("x-alias", 0)], [2, 2, 2, 2], { unpriced: ["x-alias"], gone: ["b"] });
    assertJobPick(r, e);
    expect(record(w), `${JOB}: the excluded lists must reach the day record`).toEqual({
      ...e, run_ids: ["a-a-2026w44-r1", "b-a-2026w44-r1"], runner_exit: 0, go_guard_stop: null,
    });
    expect(batchCalls(w).map(c => c.args), `${JOB}: missing D12 BENCH_DAILY_BATCH calls`).toEqual(Array(4).fill(["--model", "a"]));
  });
  caseOf("12.3 stale model: daily-pick.ts ignores a directory time and an unrelated day record", w => {
    // The expected result: the pick stays a, with the last test date
    // 2026-10-04. A directory time and a record of another run must not move
    // that date (spec EV6 and D4).
    inputs(w, { a: 50, b: 100 });
    run(w, "a-a-2026w40-r1", "a"); run(w, "a-b-2026w42-r1", "b");
    assertPick(pick(w), expected("a", "stalest", [row("a", 50, "2026-10-04"), row("b", 100, "2026-10-18")], [2, 2, 2, 0]));
    utimesSync(join(w.runs, "a-a-2026w40-r1"), new Date(), new Date());
    // The record names the run of b only. Its date belongs to that run alone.
    day(w, "2026-12-31", "b", ["a-b-2026w42-r1"]);
    assertPick(pick(w), expected("a", "stalest", [row("a", 50, "2026-10-04"), row("b", 100, "2026-12-31")], [2, 2, 2, 0]));
  });
  caseOf("12.4 invalid runs: cron-daily.sh selects another model on the next day", w => {
    jobSetup(w);
    const invalid = { STUB_INVALID: "1" };
    const first = job(w, [], invalid);
    expect(first.status, `${JOB}: missing D12 BENCH_DAILY_BATCH; ${first.stderr}`).toBe(0);
    assertJobPick(first, jobSelection());
    // The runs of the first day are not valid. They still count as a test, so
    // the model moves to the end of the order and the next day gives another
    // model (spec D3).
    const second = job(w, [], invalid, "2026-11-02");
    expect(second.status, `${JOB}: missing D12 BENCH_DAILY_BATCH; ${second.stderr}`).toBe(0);
    const e = expected("batch-a", "untested", [row("batch-a", 80), row("glm-5.2", 100, DATE)], [2, 2, 2, 1], {}, "2026-11-02", "2026w45");
    assertJobPick(second, e);
    expect(record(w, "2026-11-02"), `${JOB}: the new model must reach the day record`).toEqual({
      ...e, run_ids: ["a-batch-a-2026w45-r1", "b-batch-a-2026w45-r1"], runner_exit: 0, go_guard_stop: null,
    });
    expect(batchCalls(w).map(c => c.args), `${JOB}: missing D12 BENCH_DAILY_BATCH calls`).toEqual([
      ...Array(4).fill(["--model", "glm-5.2"]), ...Array(4).fill(["--model", "batch-a"]),
    ]);
  });
  caseOf("12.5 hostile id: cron-daily.sh never runs an id that came from the endpoint", w => {
    jobSetup(w);
    const pwned = join(w.root, "pwned");
    const hostile = [`x; touch ${pwned}`, "$(id)", "../../etc"];
    // The served list holds the hostile ids too, so the price table is the
    // only thing that keeps them out of the candidate list.
    inputs(w, { "safe-model": 100 }, ["safe-model", ...hostile], ["safe-model", ...hostile], []);
    // A stub for the id command. A shell that evaluates $(id) writes a marker.
    writeFileSync(join(w.bin, "id"), `#!/usr/bin/env bash\ntouch "${join(w.root, "id-ran")}"\nexit 0\n`, { mode: 0o755 });
    const r = job(w);
    expect(r.status, `${JOB}: missing D12 BENCH_DAILY_BATCH; ${r.stderr}`).toBe(0);
    const e = expected("safe-model", "untested", [row("safe-model", 100)], [4, 1, 1, 1],
      { unpriced: ["$(id)", "../../etc", `x; touch ${pwned}`] });
    assertJobPick(r, e);
    expect(record(w), `${JOB}: the excluded lists must reach the day record`).toEqual({
      ...e, run_ids: ["a-safe-model-2026w44-r1", "b-safe-model-2026w44-r1"], runner_exit: 0, go_guard_stop: null,
    });
    expect(batchCalls(w).map(c => c.args), `${JOB}: missing D12 BENCH_DAILY_BATCH calls`).toEqual(Array(4).fill(["--model", "safe-model"]));
    expect(existsSync(pwned), `${JOB}: the job must not run a hostile id`).toBe(false);
    expect(existsSync("/tmp/pwned"), `${JOB}: no file named pwned may exist`).toBe(false);
    expect(existsSync(join(w.root, "id-ran")), `${JOB}: no shell may evaluate the hostile id`).toBe(false);
  });
  caseOf("12.6 dry run writes nothing: cron-daily.sh leaves the temporary root unchanged", w => {
    jobSetup(w);
    // The job opens the lock file. It exists before the run, so the listing
    // shows every file of the root.
    writeFileSync(join(w.root, "weekly-cron.lock"), "");
    // The scratch directory holds the caches of the runtime. It is inside the
    // temporary root, so the job still writes nothing outside it.
    const scratch = join(w.root, "scratch");
    mkdirSync(scratch, { recursive: true });
    const before = listing(w.root, scratch);
    const r = job(w, ["--dry-run"], { TMPDIR: scratch });
    expect(r.status, `${JOB}: the dry run must succeed; ${r.stderr}`).toBe(0);
    expect(listing(w.root, scratch), `${JOB}: the dry run must write no file under the temporary root`).toEqual(before);
    expect(readdirSync(w.days), `${JOB}: the dry run must write no day record`).toEqual([]);
    expect(readdirSync(w.runs), `${JOB}: the dry run must write no run directory`).toEqual([]);
    expect(calls(w), `${JOB}: the dry run must call no runner`).toEqual([]);
  });
  caseOf("12.7 forged date: daily-pick.ts dates only the run that the day record lists", w => {
    // The expected result: the pick is a, with the last test date
    // 2026-10-11. The record of 2026-10-20 names the run of b, so that date
    // belongs to b alone (spec D4). A record that moves every run would give
    // b, and a record that moves no run would also give b.
    inputs(w, { a: 50, b: 100 });
    run(w, "a-a-2026w41-r1", "a"); run(w, "a-b-2026w40-r1", "b");
    day(w, "2026-10-20", "b", ["a-b-2026w40-r1"]);
    assertPick(pick(w), expected("a", "stalest", [row("a", 50, "2026-10-11"), row("b", 100, "2026-10-20")], [2, 2, 2, 0]));
  });
});

// ---- Section 6.5: O1 conditions -------------------------------------------------
// Each spawn below uses an explicit environment. No case writes under the real
// runs/, reports/, or systemd folders. No case calls a model or openchamber.

const D11 = "D11 harness/systemd/lending-desk-daily.service and lending-desk-daily.timer";
const D12Q = "D12 BENCH_DAILY_QUOTA_CMD";
const D12B = "D12 BENCH_DAILY_BATCH";
const D16 = "D16 git push origin <sha>:main, fast-forward only";
const D14 = "D14 BENCH_DAILY_SELECT";
type QuotaStep = { value?: number | string | null; monthly?: number | string | null; omitMonthly?: boolean; raw?: string; exit?: number; omit?: boolean };

function writeQuota(w: Work, name: string, steps: QuotaStep[]): string {
  const script = join(w.root, name);
  const counter = join(w.root, `${name}.n`);
  const log = join(w.root, "order.jsonl");
  writeFileSync(script, `#!/usr/bin/env node
const fs = require('node:fs');
const steps = ${JSON.stringify(steps)};
const counter = ${JSON.stringify(counter)};
const log = ${JSON.stringify(log)};
const n = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0;
fs.writeFileSync(counter, String(n + 1));
fs.appendFileSync(log, JSON.stringify({kind:'quota', n}) + '\\n');
const step = steps[Math.min(n, steps.length - 1)];
if (step.exit) {
  if (step.raw != null) process.stdout.write(step.raw);
  process.exit(step.exit);
}
if (Object.prototype.hasOwnProperty.call(step, 'raw')) {
  process.stdout.write(step.raw);
  process.exit(0);
}
const body = {usage:{windows:{weekly:{}, monthly:{}}}};
if (!step.omit) body.usage.windows.weekly.usedPercent = step.value;
if (step.omitMonthly) delete body.usage.windows.monthly;
else body.usage.windows.monthly.usedPercent = Object.prototype.hasOwnProperty.call(step, 'monthly') ? step.monthly : 10;
process.stdout.write(JSON.stringify(body));
`, { mode: 0o755 });
  return script;
}
function writeTrackBatch(w: Work): string {
  const script = join(w.root, "track-batch.cjs");
  const log = join(w.root, "order.jsonl");
  const counter = join(w.root, "docs-n");
  writeFileSync(script, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const track = process.env.BENCH_TRACK || 'build';
const log = ${JSON.stringify(log)};
fs.appendFileSync(log, JSON.stringify({kind:'batch', track, args}) + '\\n');
if (process.env.STUB_LOG) fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({args, track, week: process.env.WEEK}) + '\\n');
const model = args[1] || 'glm-5.2';
for (const arm of ['a', 'b']) {
  const id = arm + '-' + model.replaceAll('.', '-') + '-' + track + '-' + process.env.WEEK + '-r1';
  const artifacts = path.join(process.env.BENCH_RUNS_ROOT, id, 'artifacts');
  fs.mkdirSync(artifacts, {recursive:true});
  fs.writeFileSync(path.join(artifacts, 'provenance.json'), JSON.stringify({executor:{kind:'opencode'}, model:'opencode-go/' + model, arm, track}));
}
if (process.env.STUB_DOCS_DIR) {
  const nPath = ${JSON.stringify(counter)};
  const n = fs.existsSync(nPath) ? Number(fs.readFileSync(nPath, 'utf8')) + 1 : 1;
  fs.writeFileSync(nPath, String(n));
  fs.mkdirSync(path.join(process.env.STUB_DOCS_DIR, 'assets', 'data'), {recursive:true});
  fs.writeFileSync(path.join(process.env.STUB_DOCS_DIR, 'assets', 'data', 'benchmark.json'), JSON.stringify({n}) + '\\n');
}
process.exit(0);
`, { mode: 0o755 });
  return script;
}
function writeSelect(w: Work, code: number): string {
  const script = join(w.root, `select-${code}.cjs`);
  writeFileSync(script, `#!/usr/bin/env node\nprocess.exit(${code});\n`, { mode: 0o755 });
  return script;
}
function orderLog(w: Work): Json[] {
  const log = join(w.root, "order.jsonl");
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
}
function trackIds(track: string, week = WEEK, slug = "glm-5-2"): string[] {
  return ["a", "b"].map(arm => `${arm}-${slug}-${track}-${week}-r1`);
}
function guardJob(w: Work, steps: QuotaStep[], name: string, extra: Record<string, string> = {}, args: string[] = []) {
  writeTrackBatch(w);
  return job(w, args, {
    BENCH_DAILY_QUOTA_CMD: writeQuota(w, name, steps),
    BENCH_DAILY_BATCH: join(w.root, "track-batch.cjs"),
    ...extra,
  });
}
function assertSkip(w: Work, r: Result, reason: string, label: string) {
  expect(lines(r, "DAILY SKIP go-guard:"), `${label}: missing ${D12Q}`).toEqual([`DAILY SKIP go-guard: ${reason}`]);
  expect(lines(r, "DAILY GO-GUARD "), `${label}: a stop must not also print DAILY GO-GUARD`).toEqual([]);
  expect(r.status, `${label}: missing ${D12Q} exit 3`).toBe(3);
  expect(lines(r, "DAILY FAIL runs:"), `${label}: a guard stop is not DAILY FAIL runs`).toEqual([]);
  expect(orderLog(w).filter(row => row.kind === "batch"), `${label}: a stop must not call ${D12B}`).toEqual([]);
}
function assertMidStop(w: Work, r: Result, done: number, label: string) {
  const tracks = ["build", "bugfix", "tests"].slice(0, done);
  expect(lines(r, "DAILY GO-GUARD "), `${label}: missing ${D12Q} clean reads`).toEqual(Array(done).fill("DAILY GO-GUARD weekly=10 monthly=10"));
  expect(lines(r, "DAILY SKIP go-guard:"), `${label}: missing ${D12Q}`).toEqual(["DAILY SKIP go-guard: weekly used 81 percent"]);
  expect(orderLog(w).filter(row => row.kind === "batch").map(row => row.track), `${label}: missing ${D12B}`).toEqual(tracks);
  expect(r.status, `${label}: missing ${D12Q} exit 3`).toBe(3);
  expect(lines(r, "DAILY FAIL runs:"), `${label}: a guard stop is not DAILY FAIL runs`).toEqual([]);
}

function gitWrap(w: Work) {
  const bin = join(w.root, "git-bin");
  const log = join(w.root, "git-argv.log");
  mkdirSync(bin, { recursive: true });
  writeFileSync(log, "");
  writeFileSync(join(bin, "git"), `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\nexec /usr/bin/git "$@"\n`, { mode: 0o755 });
  writeFileSync(join(bin, "sleep"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });
  return { bin, log };
}
function publicationFaultGit(w: Work, fault: "diff" | "show" | "rename" | "path-read" | "copy") {
  const bin = join(w.root, `publication-${fault}-bin`);
  const log = join(w.root, `publication-${fault}.log`);
  mkdirSync(bin, { recursive: true });
  writeFileSync(log, "");
  const diffFault = fault === "diff"
    ? `name_only=0; for arg in "$@"; do [ "$arg" = --name-only ] && name_only=1; done
if [ "$3" = diff ] && [ "$name_only" -eq 1 ]; then printf 'docs/assets/data/benchmark.json\\0'; exit 88; fi`
    : ":";
  const showFault = fault === "show"
    ? `if [ "$3" = show ]; then case "$4" in :*) ;; *) printf 'partial blob'; exit 88;; esac; fi`
    : ":";
  const renameFault = fault === "rename"
    ? `if [ "$rc" -eq 0 ] && [ "$3" = commit ]; then
/usr/bin/git -C "$2" mv notes/old.txt docs/real-work.html || exit 89
/usr/bin/git -C "$2" commit -q -m "injected rename" || exit 90
fi`
    : ":";
  const pathReadFault = fault === "path-read"
    ? `name_only=0; for arg in "$@"; do [ "$arg" = --name-only ] && name_only=1; done
if [ "$3" = diff ] && [ "$name_only" -eq 1 ]; then
  captured=\$(mktemp)
  count=0
  if /usr/bin/git "$@" > "$captured"; then
    count=\$(tr -cd '\\0' < "$captured" | wc -c)
  fi
  if [ "$count" -gt 1 ]; then
    dd if="$captured" bs=1 count=\$(stat -c %s "$captured") status=none
    rm -f "$captured"
    printf 'PATH_READ_FAULT\\n' >> ${JSON.stringify(join(w.root, "path-read-failed"))}
    exit 88
  fi
  cat "$captured"
  rm -f "$captured"
  exit 88
fi`
    : ":";
  const copyFault = fault === "copy"
    ? `if [ "$3" = commit ]; then
/usr/bin/git -C "$2" config diff.renames copies
/usr/bin/git -C "$2" config diff.renameLimit 1000
blob=$(/usr/bin/git -C "$2" rev-parse HEAD:notes/source.txt) || exit 89
/usr/bin/git -C "$2" update-index --add --cacheinfo 100644,"$blob",docs/real-work.html || exit 89
/usr/bin/git -C "$2" commit -q -m "injected copy" || exit 90
fi`
    : ":";
  writeFileSync(join(bin, "git"), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> ${JSON.stringify(log)}
if [ "$1" = "-C" ]; then
${diffFault}
${showFault}
${pathReadFault}
fi
/usr/bin/git "$@"
rc=$?
${renameFault}
${copyFault}
exit $rc
`, { mode: 0o755 });
  writeFileSync(join(bin, "sleep"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });
  return { path: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, log };
}
function successfulIngest(repo: string) {
  writeFileSync(join(repo, "harness/model-guide/ingest.sh"), `#!/usr/bin/env bash
ROOT="$(cd "$(dirname "\${BASH_SOURCE[0]}")/../.." && pwd)"
mkdir -p "$ROOT/docs/assets/data"
printf '%s\\n' '{"ok":true}' > "$ROOT/docs/assets/data/real-work.json"
exit 0
`, { mode: 0o755 });
}
function pushRepo(w: Work) {
  const repo = join(w.root, "pub");
  const origin = join(w.root, "origin.git");
  const gitEnv = { PATH: "/usr/bin:/bin", HOME: w.home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  const git = (args: string[], cwd = repo) => {
    const r = spawnSync("git", args, { cwd, env: gitEnv, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git(["init", "-q", "-b", "main", repo], w.root);
  git(["init", "-q", "--bare", "-b", "main", origin], w.root);
  git(["config", "user.email", "schedule@example.invalid"]);
  git(["config", "user.name", "Schedule Test"]);
  git(["remote", "add", "origin", origin]);
  mkdirSync(join(repo, "harness"), { recursive: true });
  mkdirSync(join(repo, "harness/model-guide"), { recursive: true });
  mkdirSync(join(repo, "docs"), { recursive: true });
  copyFileSync(join(HARNESS, "cron-daily.sh"), join(repo, "harness/cron-daily.sh"));
  copyRoutineScripts(repo);
  // cron-daily.sh sources opencode-host.sh (track opencode_host_isolation).
  copyFileSync(join(HARNESS, "opencode-host.sh"), join(repo, "harness/opencode-host.sh"));
  copyFileSync(join(HARNESS, "model-guide/leak-check.ts"), join(repo, "harness/model-guide/leak-check.ts"));
  for (const name of ["daily-pick.ts", "go-cost.ts", "candidate-contract.ts", "package.json", "toolchain.sh"])
    symlinkSync(join(HARNESS, name), join(repo, "harness", name));
  symlinkSync(join(HARNESS, "node_modules"), join(repo, "harness/node_modules"));
  writeFileSync(join(repo, "docs/index.html"), "<html></html>\n");
  git(["add", "docs/"]);
  git(["commit", "-q", "-m", "initial"]);
  git(["push", "-q", "origin", "main"]);
  return { repo, origin, git };
}
function runCopied(w: Work, repo: string, reachPush: boolean, extra: Record<string, string> = {}) {
  const { bin, log } = gitWrap(w);
  const stub = writeTrackBatch(w);
  const env: Record<string, string> = {
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: w.home, TMPDIR: w.root, TSX_DISABLE_CACHE: "1", _BENCH_ENV_LOADED: "1",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
    BENCH_RUNS_ROOT: w.runs, BENCH_PRICING_PATH: w.pricing, BENCH_DAILY_DIR: w.days,
    BENCH_DAILY_DATE: DATE, BENCH_DAILY_GO_FREEZE_END: "1970-01-01",
    BENCH_DAILY_CATALOG: w.catalog, BENCH_DAILY_SERVED: w.served,
    BENCH_DAILY_BATCH: stub, BENCH_DAILY_POST: "0", BENCH_DAILY_QUOTA_CMD: join(w.root, "quota.cjs"),
    BENCH_DAILY_PUBLISH: "1", BENCH_DAILY_LOCK: join(w.root, "publish.lock"),
    BENCH_DAILY_NOTIFY_CMD: notifySink(w.root),
    STUB_LOG: join(w.root, "stub.jsonl"), STUB_DOCS_DIR: join(repo, "docs"),
    // The job takes no heavy wrapper under a test; the sandbox HOME has none.
    BENCH_MEMINFO: w.meminfo, VITEST: "1", ...extra,
  };
  // HEAD still runs BENCH_DAILY_RUNNER. Set it only when the case must reach the push.
  if (reachPush) env.BENCH_DAILY_RUNNER = stub;
  const r = spawnSync("bash", [join(repo, "harness/cron-daily.sh")], {
    cwd: repo, encoding: "utf8", timeout: 45_000, env,
  });
  if (r.error) throw new Error(`cron-daily.sh: ${r.error.message}`);
  return { result: { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }, log };
}

describe("O1 conditions", () => {
  caseOf("6.5.1 stop before batch 1: quota 81 writes an empty record", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: 81 }], "quota-81.cjs");
    assertSkip(w, r, "weekly used 81 percent", "6.5.1");
    expect(record(w).run_ids, `6.5.1: missing ${D12Q} empty run_ids`).toEqual([]);
    expect(record(w).go_guard_stop, `6.5.1: missing ${D12Q} go_guard_stop`).toBe("weekly used 81 percent");
  });
  caseOf("6.5.2 exactly 80 continues: four batches and go_guard_stop null", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: 80 }, { value: 80 }, { value: 80 }, { value: 80 }], "quota-80.cjs");
    expect(lines(r, "DAILY SKIP go-guard:"), `6.5.2: ${D12Q} must not stop at 80`).toEqual([]);
    expect(orderLog(w).filter(row => row.kind === "batch").map(row => row.track), `6.5.2: missing ${D12B}`).toEqual(["build", "bugfix", "tests", "change"]);
    expect(record(w).go_guard_stop, `6.5.2: missing ${D12Q} go_guard_stop null`).toBe(null);
  });
  caseOf("6.5.3 80.0 continues: a string compare must not stop the day", w => {
    jobSetup(w);
    const raw = '{"usage":{"windows":{"weekly":{"usedPercent":80.0},"monthly":{"usedPercent":10}}}}';
    const r = guardJob(w, [{ raw }, { raw }, { raw }, { raw }], "quota-80-0.cjs");
    expect(lines(r, "DAILY SKIP go-guard:"), `6.5.3: missing ${D12Q}; 80.0 must continue`).toEqual([]);
    expect(orderLog(w).filter(row => row.kind === "batch").map(row => row.track), `6.5.3: missing ${D12B}`).toEqual(["build", "bugfix", "tests", "change"]);
    expect(record(w).go_guard_stop, `6.5.3: missing ${D12Q} go_guard_stop null`).toBe(null);
  });
  caseOf("6.5.4 failed read: a non-zero quota command stops even with JSON", w => {
    jobSetup(w);
    const r = guardJob(w, [{ exit: 1, raw: '{"usage":{"windows":{"weekly":{"usedPercent":10},"monthly":{"usedPercent":10}}}}' }], "quota-fail.cjs");
    assertSkip(w, r, "read failed", "6.5.4");
  });
  caseOf("6.5.5 missing field: absent or null usedPercent stops the day", w => {
    jobSetup(w);
    each(["ok", "null"], kind => {
      rmSync(join(w.days, `${DATE}.json`), { force: true });
      rmSync(join(w.root, "order.jsonl"), { force: true });
      const step = kind === "ok" ? { raw: '{"ok":true}' } : { value: null };
      const r = guardJob(w, [step], `quota-miss-${kind}.cjs`);
      assertSkip(w, r, "missing field", `6.5.5 ${kind}`);
    });
  });
  caseOf("6.5.6 not a number: a JSON string must not be coerced", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: "high" }], "quota-nan.cjs");
    assertSkip(w, r, "not a number", "6.5.6");
  });
  caseOf("6.5.7 empty output: empty or whitespace is a failed read", w => {
    jobSetup(w);
    let emptyN = 0;
    each(["", " \n\t"], raw => {
      const name = `quota-empty-${emptyN}.cjs`;
      emptyN += 1;
      rmSync(join(w.days, `${DATE}.json`), { force: true });
      rmSync(join(w.root, "order.jsonl"), { force: true });
      const r = guardJob(w, [{ raw }], name);
      assertSkip(w, r, "read failed", `6.5.7 ${name}`);
      expect(lines(r, "DAILY SKIP go-guard:"), `6.5.7: ${D12Q} must not say not a number`).not.toContain("DAILY SKIP go-guard: not a number");
    });
  });
  caseOf("6.5.8 stop before batch 2: the record keeps the build run ids", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: 10 }, { value: 81 }], "quota-b2.cjs");
    assertMidStop(w, r, 1, "6.5.8");
    const ids = trackIds("build");
    expect(record(w).run_ids.slice().sort(), `6.5.8: missing ${D12B} build run ids`).toEqual(ids.slice().sort());
    expect(record(w).go_guard_stop, `6.5.8: missing ${D12Q} go_guard_stop`).toBe("weekly used 81 percent");
    expect(readdirSync(w.runs).some(name => name.includes("-bugfix-") || name.includes("-tests-") || name.includes("-change-")), `6.5.8: a later ${D12B} call must not run`).toBe(false);
  });
  caseOf("6.5.9 stop before batch 3: the record keeps build and bugfix run ids", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: 10 }, { value: 10 }, { value: 81 }], "quota-b3.cjs");
    assertMidStop(w, r, 2, "6.5.9");
    const ids = [...trackIds("build"), ...trackIds("bugfix")].sort();
    expect(record(w).run_ids.slice().sort(), `6.5.9: missing ${D12B} earlier run ids`).toEqual(ids);
    expect(readdirSync(w.runs).some(name => name.includes("-tests-") || name.includes("-change-")), `6.5.9: tests and change must not run`).toBe(false);
  });
  caseOf("6.5.10 stop before batch 4: the record keeps build, bugfix, and tests run ids", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: 10 }, { value: 10 }, { value: 10 }, { value: 81 }], "quota-b4.cjs");
    assertMidStop(w, r, 3, "6.5.10");
    const ids = [...trackIds("build"), ...trackIds("bugfix"), ...trackIds("tests")].sort();
    expect(record(w).run_ids.slice().sort(), `6.5.10: missing ${D12B} earlier run ids`).toEqual(ids);
    expect(readdirSync(w.runs).some(name => name.includes("-change-")), `6.5.10: change must not run`).toBe(false);
  });
  caseOf("6.5.11 dry-run clean read: one guard line and no model call", w => {
    jobSetup(w);
    const quota = writeQuota(w, "quota-dry.cjs", [{ value: 10 }]);
    const r = job(w, ["--dry-run"], { BENCH_DAILY_QUOTA_CMD: quota });
    expect(lines(r, "DAILY GO-GUARD "), `6.5.11: missing ${D12Q} DAILY GO-GUARD weekly=10 monthly=10`).toEqual(["DAILY GO-GUARD weekly=10 monthly=10"]);
    expect(lines(r, "DAILY DRY-RUN "), `6.5.11: missing ${D12Q} planned count`).toEqual(["DAILY DRY-RUN planned=12"]);
    expect(readdirSync(w.days), `6.5.11: a dry run writes no day record`).toEqual([]);
    expect(readdirSync(w.runs), `6.5.11: a dry run makes no model call`).toEqual([]);
    expect(r.status, `6.5.11: missing ${D12Q} exit 0`).toBe(0);
  });
  caseOf("6.5.12 dry-run stop: planned=0 and no batch dry run", w => {
    jobSetup(w);
    const quota = writeQuota(w, "quota-dry-stop.cjs", [{ value: 81 }]);
    const r = job(w, ["--dry-run"], { BENCH_DAILY_QUOTA_CMD: quota });
    expect(lines(r, "DAILY SKIP go-guard:"), `6.5.12: missing ${D12Q}`).toEqual(["DAILY SKIP go-guard: weekly used 81 percent"]);
    expect(lines(r, "DAILY DRY-RUN "), `6.5.12: missing ${D12Q} planned=0`).toEqual(["DAILY DRY-RUN planned=0"]);
    expect(r.status, `6.5.12: missing ${D12Q} exit 0`).toBe(0);
    expect(readdirSync(w.days), `6.5.12: a dry run writes no day record`).toEqual([]);
    expect(readdirSync(w.runs), `6.5.12: a stop makes no model call`).toEqual([]);
    expect(planned(r), `6.5.12: a batch dry run must not start`).toEqual([]);
  });
  caseOf("6.5.13 per-batch order: quota, build, quota, bugfix, quota, tests, quota, change", w => {
    jobSetup(w);
    const sentinel = join(w.root, "retired-sentinel");
    writeFileSync(join(w.root, "sentinel-runner.cjs"), `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(sentinel)}, 'ran\\n');\nprocess.exit(0);\n`, { mode: 0o755 });
    const r = guardJob(w, [{ value: 10 }, { value: 10 }, { value: 10 }, { value: 10 }], "quota-order.cjs", {
      BENCH_DAILY_RUNNER: join(w.root, "sentinel-runner.cjs"),
    });
    expect(orderLog(w).map(row => row.kind === "quota" ? "quota" : row.track), `6.5.13: missing ${D12Q} and ${D12B} order`).toEqual([
      "quota", "build", "quota", "bugfix", "quota", "tests", "quota", "change",
    ]);
    expect(existsSync(sentinel), `6.5.13: retired BENCH_DAILY_RUNNER must not start (${D12B})`).toBe(false);
    expect(lines(r, "DAILY GO-GUARD "), `6.5.13: missing ${D12Q} four clean lines`).toEqual([
      "DAILY GO-GUARD weekly=10 monthly=10", "DAILY GO-GUARD weekly=10 monthly=10", "DAILY GO-GUARD weekly=10 monthly=10", "DAILY GO-GUARD weekly=10 monthly=10",
    ]);
  });
  caseOf("6.5.14 push at the parent: git push origin <sha>:main", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    const parent = git(["rev-parse", "HEAD"]);
    const { result, log } = runCopied(w, repo, true);
    const tip = git(["rev-parse", "main"], origin);
    const pushes = readFileSync(log, "utf8").split("\n").filter(line => line.startsWith("push "));
    expect(pushes, `6.5.14: missing ${D16}`).toContain(`push origin ${tip}:main`);
    expect(pushes, `6.5.14: ${D16} forbids git push origin main`).not.toContain("push origin main");
    expect(git(["rev-parse", "main^"], origin), `6.5.14: the docs commit parent must be origin/main before the push`).toBe(parent);
    expect(result.status, `6.5.14: missing ${D16} exit 0`).toBe(0);
    expect(lines(result, "DAILY PUBLISH ")[0], `6.5.14: missing ${D16} DAILY PUBLISH`).toMatch(/^DAILY PUBLISH [0-9a-f]{7,}$/);
  });
  caseOf("6.5.15 other local commits: the push carries only the publication", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    writeFileSync(join(repo, "note.txt"), "other local commit\n");
    git(["add", "note.txt"]);
    git(["commit", "-q", "-m", "other local"]);
    const parent = git(["rev-parse", "HEAD"]);
    const remoteBefore = git(["rev-parse", "main"], origin);
    const { result } = runCopied(w, repo, true);
    const tip = git(["rev-parse", "main"], origin);
    expect(result.status, `6.5.15: missing ${D16} exit 0`).toBe(0);
    expect(lines(result, "DAILY PUSH "), `6.5.15: missing ${D16}`).toEqual([
      `DAILY PUSH ${git(["rev-parse", "--short", remoteBefore])}..${git(["rev-parse", "--short", tip])} commits=1`,
    ]);
    expect(lines(result, "DAILY PUSH skipped:"), `6.5.15: ${D16} retires the skip lines`).toEqual([]);
    expect(git(["log", "-1", "--format=%s"], origin), `6.5.15: the remote tip must be the publication`).toMatch(/^Publish daily /);
    expect(git(["log", "--format=%s", "main"], origin), `6.5.15: no local commit may leave`).not.toContain("other local");
    expect(git(["ls-tree", "-r", "--name-only", "main"], origin), `6.5.15: no local path may leave`).not.toContain("note.txt");
    expect(git(["rev-parse", "HEAD^1"]), `6.5.15: local main keeps its own commit`).toBe(parent);
    expect(git(["rev-parse", "HEAD^2"]), `6.5.15: local main takes the published data`).toBe(tip);
    expect(git(["status", "--porcelain", "docs"]), `6.5.15: no generated file stays modified`).toBe("");
    expect(lines(result, "DAILY PUBLISH ")[0], `6.5.15: missing ${D16} DAILY PUBLISH`).toBe(`DAILY PUBLISH ${git(["rev-parse", "--short", tip])}`);
  });
  caseOf("6.5.16 origin/main moved: the publication starts at the fresh remote", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    git(["checkout", "-q", "-b", "side"]);
    git(["commit", "-q", "--allow-empty", "-m", "origin moved"]);
    git(["push", "-q", "origin", "side:main"]);
    git(["checkout", "-q", "main"]);
    const fresh = git(["rev-parse", "main"], origin);
    const { result } = runCopied(w, repo, true);
    expect(result.status, `6.5.16: missing ${D16} exit 0`).toBe(0);
    expect(lines(result, "DAILY FAIL push:"), `6.5.16: no push failure`).toEqual([]);
    expect(git(["rev-parse", "main^"], origin), `6.5.16: the publication must sit on the fresh remote`).toBe(fresh);
    expect(git(["log", "--format=%s", "main"], origin), `6.5.16: the fresh remote commit stays`).toContain("origin moved");
    expect(git(["rev-parse", "HEAD"]), `6.5.16: local main is not fast-forwarded onto a diverged remote`).not.toBe(fresh);
  });
  caseOf("6.5.17 failed fetch: the push fails and the commit stays local", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    const remoteBefore = git(["rev-parse", "main"], origin);
    git(["remote", "set-url", "origin", join(w.root, "missing.git")]);
    const { result } = runCopied(w, repo, true);
    expect(lines(result, "DAILY FAIL push:"), `6.5.17: missing ${D16}`).toEqual([
      "DAILY FAIL push: fetch failed; the commit is local",
    ]);
    expect(result.status, `6.5.17: missing ${D16} exit 1`).toBe(1);
    expect(lines(result, "DAILY PUSH skipped:"), `6.5.17: ${D16} retires the skip lines`).toEqual([]);
    expect(git(["rev-parse", "main"], origin), `6.5.17: ${D16} must not change the remote`).toBe(remoteBefore);
    expect(git(["log", "-1", "--format=%s"]), `6.5.17: no publication commit is made`).toBe("initial");
    expect(git(["worktree", "list", "--porcelain"]).split("worktree ").length - 1,
      `6.5.17: no publication worktree is left`).toBe(1);
  });
  caseOf("6.5.18 selector exit 1: the job must not take the no-pick path", w => {
    jobSetup(w);
    const r = job(w, [], { BENCH_DAILY_SELECT: writeSelect(w, 1) });
    expect(lines(r, "DAILY FAIL pick:"), `6.5.18: missing ${D14}`).toEqual(["DAILY FAIL pick: the selector exited 1"]);
    expect(r.status, `6.5.18: missing ${D14} exit 1`).toBe(1);
    expect(batchCalls(w), `6.5.18: ${D14} must call no batch`).toEqual([]);
    expect(readdirSync(w.days), `6.5.18: ${D14} must write no day record`).toEqual([]);
  });
  caseOf("6.5.19 selector exit 4: the job exits 4 and writes no day record", w => {
    jobSetup(w);
    const r = job(w, [], { BENCH_DAILY_SELECT: writeSelect(w, 4) });
    expect(lines(r, "DAILY FAIL pick:"), `6.5.19: missing ${D14}`).toEqual(["DAILY FAIL pick: the selector exited 4"]);
    expect(r.status, `6.5.19: missing ${D14} exit 4`).toBe(4);
    expect(batchCalls(w), `6.5.19: ${D14} must call no batch`).toEqual([]);
    expect(readdirSync(w.days), `6.5.19: ${D14} must write no day record`).toEqual([]);
  });
  caseOf("6.5.20 selector exit 2: the fail path stays and the job selects no model", w => {
    jobSetup(w);
    const r = job(w, [], { BENCH_DAILY_SELECT: writeSelect(w, 2) });
    expect(lines(r, "DAILY FAIL pick:"), `6.5.20: missing ${D14}`).toEqual(["DAILY FAIL pick: the selector exited 2"]);
    expect(r.status, `6.5.20: missing ${D14} exit 2`).toBe(2);
    expect(batchCalls(w), `6.5.20: ${D14} must call no batch`).toEqual([]);
    expect(readdirSync(w.days), `6.5.20: ${D14} must write no day record`).toEqual([]);
  });
  caseOf("6.5.21 selector exit 3: the no-pick path stays", w => {
    jobSetup(w);
    const { repo } = pushRepo(w);
    const callLog = join(w.root, "selector-skip-call-log.txt");
    writeFileSync(join(w.bin, "python3"), `#!/usr/bin/env bash
case "$1" in
  */watch-catalog.py) printf 'watch\\n' >> ${JSON.stringify(callLog)} ;;
  */export-evidence.py) printf 'export\\n' >> ${JSON.stringify(callLog)} ;;
esac
exec /usr/bin/python3 "$@"
`, { mode: 0o755 });
    const r = runCopied(w, repo, false, {
      PATH: `${join(w.root, "git-bin")}:${w.bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
      BENCH_DAILY_SELECT: writeSelect(w, 3),
    }).result;
    expect(readdirSync(w.days).sort(), `6.5.21: ${D14} exit 3 must write the skip-day record`).toEqual([`${DATE}.json`, "last-skip"]);
    expect(record(w), `6.5.21: ${D14} skip record must hold the reason and empty run list`)
      .toMatchObject({ date: DATE, reason: "no eligible model", run_ids: [] });
    expect(readFileSync(callLog, "utf8").trim().split(/\r?\n/), `6.5.21: ${D14} watch then export once`)
      .toEqual(["watch", "export"]);
    expect(lines(r, "DAILY FAIL pick:"), `6.5.21: ${D14} must not print DAILY FAIL pick`).toEqual([]);
    expect(r.status, `6.5.21: missing ${D14} exit 3`).toBe(3);
    expect(lines(r, "DAILY PUBLISH "), `6.5.21: missing ${D14} DAILY PUBLISH none`).toEqual(["DAILY PUBLISH none"]);
    expect(batchCalls(w), `6.5.21: ${D14} must call no batch`).toEqual([]);
    const cronPath = join(repo, "harness/cron-daily.sh");
    const cron = readFileSync(cronPath, "utf8");
    const neutralized = cron.replace(/no_model_end\(\) \{[\s\S]*?\n\}/, `no_model_end() {
  echo "DAILY SKIP no eligible model"
  echo "DAILY PUBLISH none"
  echo "DAILY END $(date -Is)"
  exit "$SKIP_RC"
}`);
    expect(neutralized, `6.5.21: ${D14} neutralized skip path must match the job copy`).not.toBe(cron);
    writeFileSync(cronPath, neutralized);
    rmSync(join(w.days, `${DATE}.json`), { force: true });
    writeFileSync(callLog, "");
    const broken = runCopied(w, repo, false, {
      PATH: `${join(w.root, "git-bin")}:${w.bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
      BENCH_DAILY_SELECT: writeSelect(w, 3),
    }).result;
    expect(broken.status, `6.5.21: ${D14} neutralized skip path must exit 3`).toBe(3);
    expect(readdirSync(w.days), `6.5.21: ${D14} neutralized skip path must lose the day record`).toEqual([]);
    expect(readFileSync(callLog, "utf8"), `6.5.21: ${D14} neutralized skip path must skip watch and export`).toBe("");
  });
  caseOf("6.5.22 unit files: the service and the timer hold the D11 lines", () => {
    const svc = join(HARNESS, "systemd/lending-desk-daily.service");
    const tmr = join(HARNESS, "systemd/lending-desk-daily.timer");
    expect(existsSync(svc), `6.5.22: missing ${D11}`).toBe(true);
    expect(existsSync(tmr), `6.5.22: missing ${D11}`).toBe(true);
    const service = readFileSync(svc, "utf8").split(/\r?\n/);
    const timer = readFileSync(tmr, "utf8").split(/\r?\n/);
    for (const line of ["Type=oneshot", "WorkingDirectory=%h/Desktop/lending-desk-bench", "ExecStart=%h/Desktop/lending-desk-bench/harness/cron-daily.sh", "StandardOutput=append:%h/Desktop/lending-desk-bench/reports/cron-daily.log", "StandardError=append:%h/Desktop/lending-desk-bench/reports/cron-daily.log"]) {
      expect(service, `6.5.22: missing ${D11} service line ${line}`).toContain(line);
    }
    for (const line of ["OnCalendar=*-*-* 01:00:00", "Persistent=false", "Unit=lending-desk-daily.service", "WantedBy=timers.target"]) {
      expect(timer, `6.5.22: missing ${D11} timer line ${line}`).toContain(line);
    }
    expect(timer.join("\n").includes("Persistent=true"), `6.5.22: ${D11} forbids Persistent=true`).toBe(false);
  });
  caseOf("6.5.23 resume record: counts, excluded, order, and last_test stay", w => {
    jobSetup(w);
    inputs(w, { "glm-5.2": 100 }, ["z-unpriced", "glm-5.2"], ["z-unpriced", "glm-5.2"]);
    json(w.catalog, publicCatalogObject(["z-unpriced", "glm-5.2"], { unpriced: ["z-unpriced"] }));
    const { repo, origin, git } = pushRepo(w);
    runCopied(w, repo, true);
    expect(existsSync(join(w.days, `${DATE}.json`)), "6.5.23 fixture: the first run must write a day record").toBe(true);
    const first = record(w);
    expect(first.excluded?.unpriced, "6.5.23 fixture: the first record must list the unpriced model").toEqual(["z-unpriced"]);
    const kept = { counts: first.counts, excluded: first.excluded, order: first.order, last_test: first.last_test };
    const second = runCopied(w, repo, true);
    const again = record(w);
    expect(
      { counts: again.counts, excluded: again.excluded, order: again.order, last_test: again.last_test },
      "6.5.23: missing section 5.4 resume record keep of counts, excluded, order, and last_test",
    ).toEqual(kept);
    expect(lines(second.result, "DAILY_PICK "), "6.5.23: the selector line stays the short resume object").toEqual([
      `DAILY_PICK date=${DATE} model=glm-5.2 reason=resume`,
    ]);
    expect(git(["log", "-1", "--format=%B"], origin), "6.5.23: the publish body must name the unpriced model").toContain("z-unpriced");
  });
  caseOf("6.5.24 value 80.0001: the skip line keeps the full number", w => {
    jobSetup(w);
    const r = guardJob(w, [{ raw: '{"usage":{"windows":{"weekly":{"usedPercent":80.0001},"monthly":{"usedPercent":10}}}}' }], "quota-800001.cjs");
    expect(lines(r, "DAILY SKIP go-guard:"), `6.5.24: missing ${D12Q} exact 80.0001`).toEqual(["DAILY SKIP go-guard: weekly used 80.0001 percent"]);
    expect(r.status, `6.5.24: missing ${D12Q} exit 3`).toBe(3);
    expect(orderLog(w).filter(row => row.kind === "batch"), `6.5.24: a stop must not call ${D12B}`).toEqual([]);
  });
  caseOf("6.5.25 weekly below 0: the skip line keeps the sign", w => {
    jobSetup(w);
    each<{ value: number; reason: string }>([
      { value: -1, reason: "weekly value -1 is below 0" },
      { value: -0.5, reason: "weekly value -0.5 is below 0" },
    ], item => {
      rmSync(join(w.days, `${DATE}.json`), { force: true });
      rmSync(join(w.root, "order.jsonl"), { force: true });
      const r = guardJob(w, [{ value: item.value }], `quota-below-${item.value}.cjs`);
      assertSkip(w, r, item.reason, `6.5.25 ${item.value}`);
      expect(record(w).run_ids, `6.5.25: missing ${D12Q} empty run_ids`).toEqual([]);
      expect(record(w).go_guard_stop, `6.5.25: missing ${D12Q} go_guard_stop`).toBe(item.reason);
    });
  });
  caseOf("6.5.26 monthly missing field: absent, empty, or null stops the day", w => {
    jobSetup(w);
    each<{ raw: string; label: string }>([
      { raw: '{"usage":{"windows":{"weekly":{"usedPercent":10}}}}', label: "absent" },
      { raw: '{"usage":{"windows":{"weekly":{"usedPercent":10},"monthly":{}}}}', label: "empty" },
      { raw: '{"usage":{"windows":{"weekly":{"usedPercent":10},"monthly":{"usedPercent":null}}}}', label: "null" },
    ], item => {
      rmSync(join(w.days, `${DATE}.json`), { force: true });
      rmSync(join(w.root, "order.jsonl"), { force: true });
      const r = guardJob(w, [{ raw: item.raw }], `quota-monthly-missing-${item.label}.cjs`);
      assertSkip(w, r, "monthly missing field", `6.5.26 ${item.label}`);
      expect(record(w).go_guard_stop, `6.5.26: missing ${D12Q} go_guard_stop`).toBe("monthly missing field");
    });
  });
  caseOf("6.5.27 monthly not a number: a string, a boolean, or an array stops the day", w => {
    jobSetup(w);
    each<{ raw: string; label: string }>([
      { raw: '{"usage":{"windows":{"weekly":{"usedPercent":10},"monthly":{"usedPercent":"high"}}}}', label: "string" },
      { raw: '{"usage":{"windows":{"weekly":{"usedPercent":10},"monthly":{"usedPercent":true}}}}', label: "boolean" },
      { raw: '{"usage":{"windows":{"weekly":{"usedPercent":10},"monthly":{"usedPercent":[]}}}}', label: "array" },
    ], item => {
      rmSync(join(w.days, `${DATE}.json`), { force: true });
      rmSync(join(w.root, "order.jsonl"), { force: true });
      const r = guardJob(w, [{ raw: item.raw }], `quota-monthly-nan-${item.label}.cjs`);
      assertSkip(w, r, "monthly not a number", `6.5.27 ${item.label}`);
    });
  });
  caseOf("6.5.28 monthly below 0: the record keeps the monthly reason", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: 10, monthly: -1 }], "quota-monthly-below.cjs");
    assertSkip(w, r, "monthly value -1 is below 0", "6.5.28");
    expect(record(w).go_guard_stop, `6.5.28: missing ${D12Q} go_guard_stop`).toBe("monthly value -1 is below 0");
  });
  caseOf("6.5.29 monthly above 100: the skip line names the monthly window", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: 10, monthly: 100.0001 }], "quota-monthly-1000001.cjs");
    assertSkip(w, r, "monthly used 100.0001 percent", "6.5.29");
    expect(record(w).run_ids, `6.5.29: missing ${D12Q} empty run_ids`).toEqual([]);
    expect(record(w).go_guard_stop, `6.5.29: missing ${D12Q} go_guard_stop`).toBe("monthly used 100.0001 percent");
  });
  caseOf("6.5.30 clean-read line: the weekly value comes first and the monthly value second", w => {
    jobSetup(w);
    const r = guardJob(w, [
      { value: 10, monthly: 20 }, { value: 10, monthly: 20 }, { value: 10, monthly: 20 }, { value: 10, monthly: 20 },
    ], "quota-clean.cjs");
    expect(lines(r, "DAILY GO-GUARD "), `6.5.30: missing ${D12Q} exact weekly=<n> monthly=<m> line`).toEqual([
      "DAILY GO-GUARD weekly=10 monthly=20", "DAILY GO-GUARD weekly=10 monthly=20",
      "DAILY GO-GUARD weekly=10 monthly=20", "DAILY GO-GUARD weekly=10 monthly=20",
    ]);
    expect(orderLog(w).filter(row => row.kind === "batch").map(row => row.track), `6.5.30: missing ${D12B}`).toEqual(["build", "bugfix", "tests", "change"]);
    expect(record(w).go_guard_stop, `6.5.30: missing ${D12Q} go_guard_stop null`).toBe(null);
    rmSync(join(w.days, `${DATE}.json`), { force: true });
    rmSync(join(w.root, "order.jsonl"), { force: true });
    const runsBefore = readdirSync(w.runs).length;
    const quota = writeQuota(w, "quota-clean-dry.cjs", [{ value: 30, monthly: 40 }]);
    const dry = job(w, ["--dry-run"], { BENCH_DAILY_QUOTA_CMD: quota });
    expect(lines(dry, "DAILY GO-GUARD "), `6.5.30: missing ${D12Q} exact dry-run clean line`).toEqual(["DAILY GO-GUARD weekly=30 monthly=40"]);
    expect(lines(dry, "DAILY DRY-RUN "), `6.5.30: missing ${D12Q} planned count`).toEqual(["DAILY DRY-RUN planned=12"]);
    expect(planned(dry).length, `6.5.30: missing ${D12Q} planned ids`).toBe(12);
    expect(readdirSync(w.days), `6.5.30: a dry run writes no day record`).toEqual([]);
    expect(readdirSync(w.runs).length, `6.5.30: a dry run makes no model call`).toBe(runsBefore);
  });
  caseOf("6.5.31 monthly exactly 80 and 80.0 continue: four batches and no skip line", w => {
    jobSetup(w);
    const raw = '{"usage":{"windows":{"weekly":{"usedPercent":10},"monthly":{"usedPercent":80.0}}}}';
    each<{ label: string; steps: QuotaStep[] }>([
      { label: "80", steps: [{ value: 10, monthly: 80 }, { value: 10, monthly: 80 }, { value: 10, monthly: 80 }, { value: 10, monthly: 80 }] },
      { label: "80.0", steps: [{ raw }, { raw }, { raw }, { raw }] },
    ], item => {
      rmSync(join(w.days, `${DATE}.json`), { force: true });
      rmSync(join(w.root, "order.jsonl"), { force: true });
      const r = guardJob(w, item.steps, `quota-monthly-${item.label}.cjs`);
      expect(lines(r, "DAILY SKIP go-guard:"), `6.5.31 ${item.label}: ${D12Q} must not stop at monthly ${item.label}`).toEqual([]);
      expect(orderLog(w).filter(row => row.kind === "batch").map(row => row.track), `6.5.31 ${item.label}: missing ${D12B}`).toEqual(["build", "bugfix", "tests", "change"]);
      expect(record(w).go_guard_stop, `6.5.31 ${item.label}: missing ${D12Q} go_guard_stop null`).toBe(null);
      expect(lines(r, "DAILY GO-GUARD "), `6.5.31 ${item.label}: missing ${D12Q} monthly=80`).toEqual(Array(4).fill("DAILY GO-GUARD weekly=10 monthly=80"));
    });
  });
  caseOf("6.5.32 monthly 80.0001: the day stops above 80", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: 10, monthly: 80.0001 }], "quota-monthly-800001.cjs");
    expect(lines(r, "DAILY SKIP go-guard:"), `6.5.32: ${D12Q} must stop above 80`)
      .toEqual(["DAILY SKIP go-guard: monthly used 80.0001 percent"]);
    expect(orderLog(w).filter(row => row.kind === "batch").map(row => row.track), `6.5.32: no ${D12B} batch may start`).toEqual([]);
    expect(record(w).go_guard_stop, `6.5.32: ${D12Q} go_guard_stop`).toBe("monthly used 80.0001 percent");
  });
  caseOf("6.5.33 zero for both windows continues: four batches and four guard lines", w => {
    jobSetup(w);
    const r = guardJob(w, [
      { value: 0, monthly: 0 }, { value: 0, monthly: 0 }, { value: 0, monthly: 0 }, { value: 0, monthly: 0 },
    ], "quota-zero.cjs");
    expect(lines(r, "DAILY SKIP go-guard:"), `6.5.33: ${D12Q} must not treat 0 as missing`).toEqual([]);
    expect(orderLog(w).filter(row => row.kind === "batch").map(row => row.track), `6.5.33: missing ${D12B}`).toEqual(["build", "bugfix", "tests", "change"]);
    expect(record(w).go_guard_stop, `6.5.33: missing ${D12Q} go_guard_stop null`).toBe(null);
    expect(lines(r, "DAILY GO-GUARD "), `6.5.33: missing ${D12Q} weekly=0 monthly=0`).toEqual(Array(4).fill("DAILY GO-GUARD weekly=0 monthly=0"));
  });
  caseOf("6.5.34 monthly stop before batch 2: the record keeps the build run ids", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: 10, monthly: 10 }, { value: 10, monthly: 100.0001 }], "quota-monthly-b2.cjs");
    expect(lines(r, "DAILY GO-GUARD "), `6.5.34: missing ${D12Q} clean read`).toEqual(["DAILY GO-GUARD weekly=10 monthly=10"]);
    expect(lines(r, "DAILY SKIP go-guard:"), `6.5.34: missing ${D12Q} monthly stop`).toEqual(["DAILY SKIP go-guard: monthly used 100.0001 percent"]);
    expect(orderLog(w).filter(row => row.kind === "batch").map(row => row.track), `6.5.34: missing ${D12B} build batch only`).toEqual(["build"]);
    expect(r.status, `6.5.34: missing ${D12Q} exit 3`).toBe(3);
    expect(record(w).go_guard_stop, `6.5.34: missing ${D12Q} go_guard_stop`).toBe("monthly used 100.0001 percent");
    expect(record(w).run_ids.slice().sort(), `6.5.34: missing ${D12B} build run ids`).toEqual(trackIds("build").slice().sort());
    expect(readdirSync(w.runs).some(name => name.includes("-bugfix-") || name.includes("-tests-") || name.includes("-change-")), `6.5.34: a later ${D12B} call must not run`).toBe(false);
  });
  caseOf("6.5.35 dry-run monthly stop: planned=0 and no batch dry run", w => {
    jobSetup(w);
    const quota = writeQuota(w, "quota-monthly-dry-stop.cjs", [{ value: 10, monthly: 100.0001 }]);
    const r = job(w, ["--dry-run"], { BENCH_DAILY_QUOTA_CMD: quota });
    expect(lines(r, "DAILY SKIP go-guard:"), `6.5.35: missing ${D12Q} monthly stop`).toEqual(["DAILY SKIP go-guard: monthly used 100.0001 percent"]);
    expect(lines(r, "DAILY GO-GUARD "), `6.5.35: a stop must not print DAILY GO-GUARD`).toEqual([]);
    expect(lines(r, "DAILY DRY-RUN "), `6.5.35: missing ${D12Q} planned=0`).toEqual(["DAILY DRY-RUN planned=0"]);
    expect(r.status, `6.5.35: missing ${D12Q} exit 0`).toBe(0);
    expect(readdirSync(w.days), `6.5.35: a dry run writes no day record`).toEqual([]);
    expect(readdirSync(w.runs), `6.5.35: a stop makes no model call`).toEqual([]);
    expect(planned(r), `6.5.35: a batch dry run must not start`).toEqual([]);
  });
  caseOf("6.5.36 weekly first: the weekly check decides the reason", w => {
    jobSetup(w);
    each<{ label: string; step: QuotaStep; reason: string }>([
      { label: "below 0", step: { raw: '{"usage":{"windows":{"weekly":{"usedPercent":-1},"monthly":{"usedPercent":"high"}}}}' }, reason: "weekly value -1 is below 0" },
      { label: "81 and 81", step: { value: 81, monthly: 81 }, reason: "weekly used 81 percent" },
      { label: "weekly text", step: { raw: '{"usage":{"windows":{"weekly":{"usedPercent":"high"}}}}' }, reason: "not a number" },
    ], item => {
      rmSync(join(w.days, `${DATE}.json`), { force: true });
      rmSync(join(w.root, "order.jsonl"), { force: true });
      const r = guardJob(w, [item.step], `quota-weekly-first-${item.label.replace(/\W+/g, "-")}.cjs`);
      assertSkip(w, r, item.reason, `6.5.36 ${item.label}`);
      expect(record(w).go_guard_stop, `6.5.36 ${item.label}: missing ${D12Q} weekly reason`).toBe(item.reason);
    });
  });
  caseOf("6.5.37 monthly 99.9: the day stops above 80", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: 10, monthly: 99.9 }], "quota-monthly-999.cjs");
    expect(lines(r, "DAILY SKIP go-guard:"), `6.5.37: ${D12Q} must stop above 80`)
      .toEqual(["DAILY SKIP go-guard: monthly used 99.9 percent"]);
    expect(orderLog(w).filter(row => row.kind === "batch").map(row => row.track), `6.5.37: no ${D12B} batch may start`).toEqual([]);
    expect(record(w).go_guard_stop, `6.5.37: ${D12Q} go_guard_stop`).toBe("monthly used 99.9 percent");
  });
  caseOf("6.5.38 monthly 100.0001: the skip line keeps the full number", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: 10, monthly: 100.0001 }], "quota-monthly-1000001b.cjs");
    assertSkip(w, r, "monthly used 100.0001 percent", "6.5.38");
  });
});

// ---- Section 12: Phase 4b adversarial cases 8 to 17, plus monthly extensions -----
// Every spawn uses an explicit environment. No case calls a model, openchamber, or
// a network address. Hostile text names a file under the temporary root only.

function resetJob(w: Work) {
  rmSync(join(w.days, `${DATE}.json`), { force: true });
  rmSync(join(w.root, "order.jsonl"), { force: true });
  rmSync(join(w.root, "stub.jsonl"), { force: true });
  rmSync(w.runs, { recursive: true, force: true });
  mkdirSync(w.runs, { recursive: true });
}
// The text is the raw JSON of a quota payload. A null window is left out.
function usage(weekly: string | null, monthly: string | null): string {
  const windows: string[] = [];
  if (weekly !== null) windows.push(`"weekly":{"usedPercent":${weekly}}`);
  if (monthly !== null) windows.push(`"monthly":{"usedPercent":${monthly}}`);
  return `{"usage":{"windows":{${windows.join(",")}}}}`;
}
function batchTracks(w: Work): string[] { return orderLog(w).filter(row => row.kind === "batch").map(row => row.track); }
function quotaReads(w: Work): number { return orderLog(w).filter(row => row.kind === "quota").length; }
// A stop after `done` clean reads. The reason is the only skip line. The record
// keeps the run ids of the batches that ran.
function assertHiddenStop(w: Work, r: Result, reason: string, tracks: string[], label: string) {
  expect(lines(r, "DAILY GO-GUARD "), `${label}: missing ${D12Q} clean reads`).toEqual(Array(tracks.length).fill("DAILY GO-GUARD weekly=10 monthly=10"));
  expect(lines(r, "DAILY SKIP go-guard:"), `${label}: exactly one skip line with the weekly reason`).toEqual([`DAILY SKIP go-guard: ${reason}`]);
  expect(batchTracks(w), `${label}: missing ${D12B}`).toEqual(tracks);
  expect(r.status, `${label}: missing ${D12Q} exit 3`).toBe(3);
  expect(lines(r, "DAILY FAIL runs:"), `${label}: a guard stop is not DAILY FAIL runs`).toEqual([]);
  expect(record(w).go_guard_stop, `${label}: go_guard_stop must hold the weekly reason`).toBe(reason);
  expect(record(w).run_ids.slice().sort(), `${label}: the record must keep the earlier run ids`).toEqual(tracks.flatMap(track => trackIds(track)).sort());
}
// A git wrapper that logs each call. Mode reject fails every push. Mode race adds
// one local commit after each fetch. The sleep stub keeps the case fast.
function advGit(w: Work, mode: "reject" | "race") {
  const bin = join(w.root, "adv-bin");
  const log = join(w.root, "adv-git.log");
  mkdirSync(bin, { recursive: true });
  writeFileSync(log, "");
  const pushStep = mode === "reject" ? "exit 1" : ":";
  const fetchStep = mode === "race"
    ? `if [ "\${1:-}" = fetch ] && [ "$rc" -eq 0 ]; then /usr/bin/git commit -q --allow-empty -m "race extra" >/dev/null 2>&1; fi`
    : ":";
  writeFileSync(join(bin, "git"), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> ${JSON.stringify(log)}
if [ "\${1:-}" = push ]; then ${pushStep}; fi
/usr/bin/git "$@"
rc=$?
${fetchStep}
exit $rc
`, { mode: 0o755 });
  writeFileSync(join(bin, "sleep"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });
  return { path: `${bin}:${join(w.root, "git-bin")}:${dirname(process.execPath)}:/usr/bin:/bin`, log };
}
// Runs a copy of cron-daily.sh from a temporary tree with a fake node. The fake
// node fails (exit 88) only for the compare call whose DAILY_GUARD_VALUE equals
// failOn. It logs each compare call. BENCH_ADV_CRON_DAILY names a mutated copy
// of the script for a mutation probe. The worktree script stays unchanged.
function copiedCompareJob(w: Work, failOn: string, steps: QuotaStep[], name: string) {
  const repo = join(w.root, "copy");
  const harness = join(repo, "harness");
  const compareLog = join(w.root, "compare.log");
  const fake = join(w.root, "fake-node");
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(harness, { recursive: true });
  mkdirSync(fake, { recursive: true });
  writeFileSync(compareLog, "");
  writeFileSync(join(harness, "cron-daily.sh"), readFileSync(process.env.BENCH_ADV_CRON_DAILY ?? join(HARNESS, "cron-daily.sh")), { mode: 0o755 });
  // cron-daily.sh sources opencode-host.sh (track opencode_host_isolation).
  writeFileSync(join(harness, "opencode-host.sh"), readFileSync(join(HARNESS, "opencode-host.sh")), { mode: 0o755 });
  for (const file of ["daily-pick.ts", "go-cost.ts", "candidate-contract.ts", "package.json", "toolchain.sh"])
    symlinkSync(join(HARNESS, file), join(harness, file));
  symlinkSync(join(HARNESS, "node_modules"), join(harness, "node_modules"));
  writeFileSync(join(fake, "node"), `#!/usr/bin/env bash
if [ "\${1:-}" = -e ] && [[ "\${2:-}" == *DAILY_GUARD_VALUE* ]]; then
  if [ "\${DAILY_GUARD_VALUE:-}" = ${JSON.stringify(failOn)} ]; then printf '%s fail\\n' "$DAILY_GUARD_VALUE" >> ${JSON.stringify(compareLog)}; exit 88; fi
  printf '%s ok\\n' "$DAILY_GUARD_VALUE" >> ${JSON.stringify(compareLog)}
fi
exec ${JSON.stringify(process.execPath)} "$@"
`, { mode: 0o755 });
  writeTrackBatch(w);
  const r = exec(w, "bash", [join(harness, "cron-daily.sh")], {
    PATH: `${fake}:${w.bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    BENCH_RUNS_ROOT: w.runs, BENCH_PRICING_PATH: w.pricing, BENCH_DAILY_DIR: w.days,
    BENCH_DAILY_DATE: DATE, BENCH_DAILY_GO_FREEZE_END: "1970-01-01",
    BENCH_DAILY_CATALOG: w.catalog, BENCH_DAILY_SERVED: w.served,
    BENCH_DAILY_PUBLISH: "0", BENCH_DAILY_POST: "0", BENCH_DAILY_LOCK: join(w.root, "weekly-cron.lock"),
    BENCH_DAILY_NOTIFY_CMD: notifySink(w.root),
    BENCH_DAILY_QUOTA_CMD: writeQuota(w, name, steps), BENCH_DAILY_BATCH: join(w.root, "track-batch.cjs"),
    STUB_LOG: join(w.root, "stub.jsonl"), ARMS: "a b",
  });
  const compares = readFileSync(compareLog, "utf8").split("\n").filter(Boolean);
  return { r, compares };
}

describe("adversarial 4b", () => {
  caseOf("12.8 hostile quota output: quota text never reaches shell evaluation", w => {
    jobSetup(w);
    const pwned = join(w.root, "pwned");
    let n = 0;
    each<{ label: string; raw: string; reason: string }>([
      { label: "weekly JSON string", raw: usage(JSON.stringify(`81; touch ${pwned}`), "10"), reason: "not a number" },
      { label: "monthly JSON string", raw: usage("10", JSON.stringify(`81; touch ${pwned}`)), reason: "monthly not a number" },
      { label: "raw command substitution", raw: `$(touch ${pwned})`, reason: "read failed" },
      { label: "raw backticks", raw: `\`touch ${pwned}\``, reason: "read failed" },
      { label: "number then command", raw: `10; touch ${pwned}`, reason: "read failed" },
    ], item => {
      resetJob(w);
      const r = guardJob(w, [{ raw: item.raw }], `quota-hostile-${n++}.cjs`);
      assertSkip(w, r, item.reason, `12.8 ${item.label}`);
      expect(existsSync(pwned), `12.8 ${item.label}: the shell evaluated quota text`).toBe(false);
    });
  }, 120_000);
  caseOf("12.9 string number: a quoted number is not coerced", w => {
    jobSetup(w);
    let n = 0;
    each(['"81"', '"80"', '"10"', '"0"'], text => {
      resetJob(w);
      const r = guardJob(w, [{ raw: usage(text, "10") }], `quota-string-${n++}.cjs`);
      assertSkip(w, r, "not a number", `12.9 ${text}`);
      expect(record(w).go_guard_stop, `12.9 ${text}: ${D12Q} go_guard_stop`).toBe("not a number");
    });
  }, 120_000);
  caseOf("12.10 wrong JSON: another window never satisfies the weekly field", w => {
    jobSetup(w);
    let n = 0;
    each<{ label: string; raw: string }>([
      { label: "daily only", raw: '{"usage":{"windows":{"daily":{"usedPercent":10}}}}' },
      { label: "daily with a valid monthly", raw: '{"usage":{"windows":{"daily":{"usedPercent":10},"monthly":{"usedPercent":10}}}}' },
      { label: "Weekly capitalised", raw: '{"usage":{"windows":{"Weekly":{"usedPercent":10},"monthly":{"usedPercent":10}}}}' },
      { label: "week", raw: '{"usage":{"windows":{"week":{"usedPercent":10},"monthly":{"usedPercent":10}}}}' },
    ], item => {
      resetJob(w);
      const r = guardJob(w, [{ raw: item.raw }], `quota-wrong-${n++}.cjs`);
      assertSkip(w, r, "missing field", `12.10 ${item.label}`);
    });
  }, 120_000);
  caseOf("12.11 value 80.0001 after two clean reads: the third read stops before batch 3", w => {
    jobSetup(w);
    const r = guardJob(w, [{ value: 80 }, { value: 80 }, { raw: usage("80.0001", "10") }], "quota-third-800001.cjs");
    expect(lines(r, "DAILY GO-GUARD "), `12.11: missing ${D12Q} two clean reads`).toEqual(Array(2).fill("DAILY GO-GUARD weekly=80 monthly=10"));
    expect(lines(r, "DAILY SKIP go-guard:"), `12.11: missing ${D12Q} exact 80.0001`).toEqual(["DAILY SKIP go-guard: weekly used 80.0001 percent"]);
    expect(batchTracks(w), `12.11: tests and change must not run (${D12B})`).toEqual(["build", "bugfix"]);
    expect(quotaReads(w), `12.11: three reads`).toBe(3);
    expect(r.status, `12.11: missing ${D12Q} exit 3`).toBe(3);
    expect(record(w).go_guard_stop, `12.11: missing ${D12Q} go_guard_stop`).toBe("weekly used 80.0001 percent");
    expect(record(w).run_ids.slice().sort(), `12.11: the record keeps build and bugfix run ids`).toEqual([...trackIds("build"), ...trackIds("bugfix")].sort());
    expect(readdirSync(w.runs).some(name => name.includes("-tests-") || name.includes("-change-")), `12.11: tests and change must not run`).toBe(false);
  });
  caseOf("12.12 remote rejects the push: three attempts, exit 1, the commit stays local", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    const remoteBefore = git(["rev-parse", "main"], origin);
    const wrap = advGit(w, "reject");
    const { result } = runCopied(w, repo, true, { PATH: wrap.path });
    const pushes = readFileSync(wrap.log, "utf8").split("\n").filter(line => line.startsWith("push "));
    const docs = pushes[0]?.split(" ")[2]?.replace(/:main$/, "") ?? "";
    expect(docs, `12.12: missing ${D16} publication sha`).toMatch(/^[0-9a-f]{40}$/);
    expect(pushes, `12.12: ${D16} must try the push three times`).toEqual(Array(3).fill(`push origin ${docs}:main`));
    expect(result.status, `12.12: ${D16} exit 1`).toBe(1);
    expect(lines(result, "DAILY FAIL publish:"), `12.12: missing ${D16} fail line`).toEqual(["DAILY FAIL publish: git push failed after 3 attempts; the commit is local"]);
    expect(lines(result, "DAILY PUBLISH "), `12.12: a failed push must not print DAILY PUBLISH`).toEqual([]);
    expect(git(["rev-parse", "main"], origin), `12.12: the remote must stay unchanged`).toBe(remoteBefore);
    expect(git(["log", "-1", "--format=%s"]), `12.12: local main must not take the publication commit`).toBe("initial");
  });
  caseOf("12.13 push race: the remote tip is the docs commit, not a later local commit", w => {
    jobSetup(w);
    const { repo, origin, git } = pushRepo(w);
    const wrap = advGit(w, "race");
    const { result } = runCopied(w, repo, true, { PATH: wrap.path });
    const pushes = readFileSync(wrap.log, "utf8").split("\n").filter(line => line.startsWith("push "));
    const docs = pushes[0]?.split(" ")[2]?.replace(/:main$/, "") ?? "";
    expect(git(["log", "-1", "--format=%s"]), `12.13 fixture: the wrapper must add the extra commit after the fetch`).toBe("race extra");
    const tip = git(["rev-parse", "main"], origin);
    expect(tip, `12.13: ${D16} must push the docs commit, not the extra commit`).toBe(docs);
    expect(git(["log", "--format=%s", "main"], origin), `12.13: the extra commit must not reach the remote`).not.toContain("race extra");
    expect(pushes, `12.13: missing ${D16}`).toEqual([`push origin ${docs}:main`]);
    expect(result.status, `12.13: missing ${D16} exit 0`).toBe(0);
    expect(lines(result, "DAILY PUBLISH ")[0], `12.13: missing ${D16} DAILY PUBLISH`).toBe(`DAILY PUBLISH ${git(["rev-parse", "--short", docs])}`);
  });
  caseOf("12.14 monthly as a JSON string: the job never coerces it", w => {
    jobSetup(w);
    let n = 0;
    each(['"81"', '"high"', '"10"', '"0"'], text => {
      resetJob(w);
      const r = guardJob(w, [{ raw: usage("10", text) }], `quota-monthly-string-${n++}.cjs`);
      assertSkip(w, r, "monthly not a number", `12.14 ${text}`);
      expect(record(w).go_guard_stop, `12.14 ${text}: ${D12Q} go_guard_stop`).toBe("monthly not a number");
    });
  }, 120_000);
  caseOf("12.15 1e400: a non-finite value stops the day for each window and sign", w => {
    jobSetup(w);
    let n = 0;
    each<{ label: string; raw: string; reason: string }>([
      { label: "monthly 1e400", raw: usage("10", "1e400"), reason: "monthly not a number" },
      { label: "monthly -1e400", raw: usage("10", "-1e400"), reason: "monthly not a number" },
      { label: "weekly 1e400", raw: usage("1e400", "10"), reason: "not a number" },
      { label: "weekly -1e400", raw: usage("-1e400", "10"), reason: "not a number" },
    ], item => {
      expect(item.raw, `12.15 fixture: ${item.label} must hold the literal`).toContain("e400");
      resetJob(w);
      const r = guardJob(w, [{ raw: item.raw }], `quota-e400-${n++}.cjs`);
      assertSkip(w, r, item.reason, `12.15 ${item.label}`);
      expect(r.stdout + r.stderr, `12.15 ${item.label}: the job must not print Infinity`).not.toContain("Infinity");
    });
  }, 120_000);
  caseOf("12.16 monthly absent with a valid weekly value: a neighbor key never satisfies monthly", w => {
    jobSetup(w);
    let n = 0;
    each<{ label: string; raw: string }>([
      { label: "absent", raw: '{"usage":{"windows":{"weekly":{"usedPercent":10}}}}' },
      { label: "month window", raw: '{"usage":{"windows":{"weekly":{"usedPercent":10},"month":{"usedPercent":10}}}}' },
      { label: "top-level monthly", raw: '{"monthly":{"usedPercent":10},"usage":{"windows":{"weekly":{"usedPercent":10}}}}' },
      { label: "usage.monthly", raw: '{"usage":{"monthly":{"usedPercent":10},"windows":{"weekly":{"usedPercent":10}}}}' },
      { label: "Monthly capitalised", raw: '{"usage":{"windows":{"weekly":{"usedPercent":10},"Monthly":{"usedPercent":10}}}}' },
    ], item => {
      resetJob(w);
      const r = guardJob(w, [{ raw: item.raw }], `quota-monthly-neighbor-${n++}.cjs`);
      assertSkip(w, r, "monthly missing field", `12.16 ${item.label}`);
      expect(record(w).go_guard_stop, `12.16 ${item.label}: ${D12Q} go_guard_stop`).toBe("monthly missing field");
    });
  }, 120_000);
  caseOf("12.17 a weekly stop hides a bad monthly value: the weekly reason stays alone", w => {
    jobSetup(w);
    let n = 0;
    each<{ label: string; raw: string; reason: string }>([
      { label: "weekly 81 and monthly absent", raw: usage("81", null), reason: "weekly used 81 percent" },
      { label: "weekly missing and monthly 81", raw: usage(null, "81"), reason: "missing field" },
      { label: "weekly string and monthly -1", raw: usage('"high"', "-1"), reason: "not a number" },
    ], item => {
      resetJob(w);
      const r = guardJob(w, [{ value: 10 }, { raw: item.raw }], `quota-hidden-${n++}.cjs`);
      assertHiddenStop(w, r, item.reason, ["build"], `12.17 ${item.label}`);
    });
  }, 120_000);
  caseOf("12.18 monthly compare fault: only the monthly compare process fails (Review A F1)", w => {
    jobSetup(w);
    // A: the weekly compare passes and the monthly compare fails. The monthly
    // branch of guard_read alone must stop the day with read failed.
    const a = copiedCompareJob(w, "20", [{ value: 10, monthly: 20 }], "quota-cmp-monthly.cjs");
    assertSkip(w, a.r, "read failed", "12.18 monthly only");
    expect(a.compares, "12.18 monthly only: the weekly compare passes first, then the monthly compare fails").toEqual(["10 ok", "20 fail"]);
    expect(record(w).go_guard_stop, `12.18 monthly only: ${D12Q} go_guard_stop`).toBe("read failed");
    // B: the weekly compare fails. The job must stop before any monthly compare.
    resetJob(w);
    const b = copiedCompareJob(w, "10", [{ value: 10, monthly: 20 }], "quota-cmp-weekly.cjs");
    assertSkip(w, b.r, "read failed", "12.18 weekly only");
    expect(b.compares, "12.18 weekly only: no monthly compare after a weekly compare fault").toEqual(["10 fail"]);
    // C: a clean first read, then a monthly compare fault on the second read.
    resetJob(w);
    const c = copiedCompareJob(w, "20", [{ value: 10, monthly: 10 }, { value: 10, monthly: 20 }], "quota-cmp-monthly-b2.cjs");
    expect(lines(c.r, "DAILY GO-GUARD "), "12.18 second read: one clean line").toEqual(["DAILY GO-GUARD weekly=10 monthly=10"]);
    expect(lines(c.r, "DAILY SKIP go-guard:"), "12.18 second read: the monthly compare fault stops the day").toEqual(["DAILY SKIP go-guard: read failed"]);
    expect(batchTracks(w), "12.18 second read: one build batch").toEqual(["build"]);
    expect(c.r.status, "12.18 second read: exit 3").toBe(3);
    expect(c.compares, "12.18 second read: compare order").toEqual(["10 ok", "10 ok", "10 ok", "20 fail"]);
    expect(record(w).go_guard_stop, "12.18 second read: go_guard_stop").toBe("read failed");
    expect(record(w).run_ids.slice().sort(), "12.18 second read: the record keeps the build run ids").toEqual(trackIds("build").slice().sort());
  }, 120_000);
  caseOf("12.19 boundary numbers: exponent forms, zero, and the next double above 80", w => {
    jobSetup(w);
    let n = 0;
    type Edge = { label: string; weekly: string; monthly: string; stop: string | null; line?: RegExp };
    each<Edge>([
      { label: "monthly 0", weekly: "10", monthly: "0", stop: null, line: /^DAILY GO-GUARD weekly=10 monthly=0$/ },
      { label: "monthly -0", weekly: "10", monthly: "-0", stop: null, line: /^DAILY GO-GUARD weekly=10 monthly=-?0$/ },
      { label: "monthly 8e1", weekly: "10", monthly: "8e1", stop: null, line: /^DAILY GO-GUARD weekly=10 monthly=80$/ },
      { label: "monthly 100.00000000000001", weekly: "10", monthly: "100.00000000000001", stop: "monthly used 100.00000000000001 percent" },
      { label: "monthly 100.00001", weekly: "10", monthly: "100.00001", stop: "monthly used 100.00001 percent" },
      { label: "monthly 100.0001", weekly: "10", monthly: "100.0001", stop: "monthly used 100.0001 percent" },
      { label: "monthly -0.00001", weekly: "10", monthly: "-0.00001", stop: "monthly value -0.00001 is below 0" },
      { label: "monthly -1e-7", weekly: "10", monthly: "-1e-7", stop: "monthly value -1e-7 is below 0" },
      { label: "monthly 1e21", weekly: "10", monthly: "1e21", stop: "monthly used 1e+21 percent" },
      { label: "weekly 80.00001", weekly: "80.00001", monthly: "10", stop: "weekly used 80.00001 percent" },
    ], item => {
      resetJob(w);
      const r = guardJob(w, [{ raw: usage(item.weekly, item.monthly) }], `quota-edge-${n++}.cjs`);
      if (item.stop !== null) {
        assertSkip(w, r, item.stop, `12.19 ${item.label}`);
        expect(record(w).go_guard_stop, `12.19 ${item.label}: ${D12Q} go_guard_stop`).toBe(item.stop);
        return;
      }
      expect(lines(r, "DAILY SKIP go-guard:"), `12.19 ${item.label}: ${D12Q} must continue`).toEqual([]);
      expect(batchTracks(w), `12.19 ${item.label}: missing ${D12B}`).toEqual(["build", "bugfix", "tests", "change"]);
      expect(record(w).go_guard_stop, `12.19 ${item.label}: go_guard_stop null`).toBe(null);
      const guard = lines(r, "DAILY GO-GUARD ");
      expect(guard, `12.19 ${item.label}: four clean lines`).toHaveLength(4);
      for (const line of guard) expect(line, `12.19 ${item.label}: clean line`).toMatch(item.line!);
    });
  }, 180_000);
  caseOf("12.20 payload shapes: arrays, inherited keys, and bad syntax stop the day", w => {
    jobSetup(w);
    let n = 0;
    const ok = '{"usedPercent":10}';
    each<{ label: string; raw: string; reason: string }>([
      { label: "top-level array", raw: `[${usage("10", "10")}]`, reason: "missing field" },
      { label: "top-level null", raw: "null", reason: "missing field" },
      { label: "windows as array", raw: `{"usage":{"windows":[{"weekly":${ok},"monthly":${ok}}]}}`, reason: "missing field" },
      { label: "weekly as array", raw: `{"usage":{"windows":{"weekly":[${ok}],"monthly":${ok}}}}`, reason: "missing field" },
      { label: "monthly as array", raw: `{"usage":{"windows":{"weekly":${ok},"monthly":[${ok}]}}}`, reason: "monthly missing field" },
      { label: "monthly inherited key", raw: `{"usage":{"windows":{"weekly":${ok},"monthly":{"__proto__":${ok}}}}}`, reason: "monthly missing field" },
      { label: "weekly inherited key", raw: `{"usage":{"windows":{"weekly":{"__proto__":${ok}},"monthly":${ok}}}}`, reason: "missing field" },
      { label: "trailing text", raw: `${usage("10", "10")}x`, reason: "read failed" },
      { label: "NaN token", raw: usage("NaN", "10"), reason: "read failed" },
      { label: "byte order mark", raw: `﻿${usage("10", "10")}`, reason: "read failed" },
    ], item => {
      resetJob(w);
      const r = guardJob(w, [{ raw: item.raw }], `quota-shape-${n++}.cjs`);
      assertSkip(w, r, item.reason, `12.20 ${item.label}`);
    });
    // Control: padding and line breaks around a valid payload do not stop the day.
    resetJob(w);
    const padded = `\r\n  {\n "usage" : { "windows" : {\n\t"weekly" : { "usedPercent" : 10 },\n\t"monthly" : { "usedPercent" : 20 } } } }\n\n`;
    const r = guardJob(w, [{ raw: padded }], "quota-shape-padded.cjs");
    expect(lines(r, "DAILY SKIP go-guard:"), "12.20 control: padded JSON must continue").toEqual([]);
    expect(batchTracks(w), "12.20 control: four batches").toEqual(["build", "bugfix", "tests", "change"]);
    expect(lines(r, "DAILY GO-GUARD "), "12.20 control: four clean lines").toEqual(Array(4).fill("DAILY GO-GUARD weekly=10 monthly=20"));
  }, 180_000);
});
