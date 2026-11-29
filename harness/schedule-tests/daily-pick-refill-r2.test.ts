// Review A r2 remediation for daily_pick_refill_20261130 (review-a-4f92db8).
// F1 to F5 and F7: production must refuse execution when policy cannot be
// proved; admission and per-batch checks are separate; route identity and
// reason type are enforced; a verified free route wins over a paid route.
// Every case is synthetic. No model, live cron, paid route, or ra-quota call.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const HARNESS = join(ROOT, "harness");
const TMP_ROOT = "/tmp/opencode";
const DATE = "2026-11-30";
const AFTER_HOLD = "2026-12-19";
const NOW = "2026-12-19T02:00:00+07:00";

let FAILED = 0;
let PASS_COUNT = 0;
let FAIL_COUNT = 0;
const RESULTS: string[] = [];
function pass(label: string) { PASS_COUNT++; RESULTS.push(`PASS: ${label}`); }
function fail(label: string, error: unknown) {
  FAILED = 1; FAIL_COUNT++;
  RESULTS.push(`FAIL: ${label}: ${error instanceof Error ? error.message : String(error)}`);
}
function caseOf(label: string, body: (f: Fixture) => void, timeout = 60_000) {
  it(label, () => {
    console.log(`=== ${label} ===`);
    const f = fixture();
    try { body(f); pass(label); }
    catch (error) { fail(label, error); throw error; }
    finally { rmSync(f.root, { recursive: true, force: true }); }
  }, timeout);
}
afterAll(() => {
  for (const result of RESULTS) console.log(result);
  console.log(`=== Total: ${PASS_COUNT + FAIL_COUNT} checks (PASS=${PASS_COUNT}, FAIL=${FAIL_COUNT}) ===`);
  expect(FAILED, "r2 check counters").toBe(FAIL_COUNT > 0 ? 1 : 0);
});

type Fixture = {
  root: string; catalog: string; served: string; runs: string; days: string; pricing: string;
  board: string; routes: string; quota: string; marks: string; repo: string; origin: string;
  home: string; bin: string; cron: string; selector: string; batch: string; notify: string;
  sink: string; lock: string; meminfo: string; batchLog: string; quotaLog: string;
};
type Result = { status: number | null; stdout: string; stderr: string };
type Cfg = {
  date?: string;
  live?: string[];
  served?: string[];
  priced?: string[];
  routeToPlan?: Record<string, string>;
  planSources?: Record<string, string>;
  rules?: Record<string, unknown>;
  allowedRoutes?: string[];
  pins?: Record<string, string[]>;
  quota?: Record<string, unknown>;
  marks?: Record<string, unknown>;
  board?: Array<{ id: string; route: string; run?: string }>;
  runIds?: Array<{ id: string; model: string; provider?: string; week: string }>;
  dayDates?: Array<{ date: string; ids: string[]; model?: string; route?: string }>;
  marksRaw?: string;
};

function script(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, { mode: 0o755 });
}
function gitRun(args: string[], f: Fixture): string {
  const r = spawnSync("git", args, { cwd: f.repo,
    env: { PATH: "/usr/bin:/bin", HOME: f.home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
    encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
function cfg(over: Cfg = {}): Cfg {
  return {
    date: over.date ?? AFTER_HOLD,
    live: over.live ?? ["free-a", "paid-a", "board-a", "board-b", "same-id"],
    served: over.served ?? ["opencode-go/free-a", "opencode-go/paid-a", "opencode-go/board-a",
      "opencode-go/board-b", "opencode-go/same-id", "volcengine-agent-plan/same-id"],
    priced: over.priced ?? ["free-a", "paid-a", "board-a", "board-b", "same-id"],
    routeToPlan: over.routeToPlan ?? {
      "opencode-go/free-a": "free-plan", "opencode-go/paid-a": "paid-plan",
      "opencode-go/board-a": "free-plan", "opencode-go/board-b": "free-plan",
      "opencode-go/same-id": "free-plan", "volcengine-agent-plan/": "ark-agent",
      "opencode-go/": "paid-plan",
    },
    planSources: over.planSources ?? {
      "free-plan": "free", "paid-plan": "quota", "ark-agent": "arkcli:agent-plan",
    },
    rules: over.rules ?? {
      "paid-plan": { thresholds: { "5h": 95, weekly: 100 }, pace: { monthly: { perDay: 3 } }, strict: true },
      "ark-agent": { thresholds: { "5h": 38, weekly: 72, monthly: 85 }, strict: true },
    },
    allowedRoutes: over.allowedRoutes ?? [],
    pins: over.pins ?? {},
    quota: over.quota ?? {
      "free-plan": { state: "GO", windows: {} },
      "paid-plan": { state: "GO", windows: { "5h": { percent: 10 }, weekly: { percent: 10 }, monthly: { percent: 10 } } },
      "ark-agent": { state: "GO", windows: { "5h": { percent: 10 }, weekly: { percent: 10 }, monthly: { percent: 10 } } },
    },
    marks: over.marks ?? { marks: {} },
    marksRaw: over.marksRaw,
    board: over.board ?? [
      { id: "board-a", route: "opencode-go/board-a", run: "a-board-a-2026w45-r1" },
      { id: "board-b", route: "opencode-go/board-b", run: "a-board-b-2026w48-r1" },
    ],
    runIds: over.runIds ?? [],
    dayDates: over.dayDates ?? [],
  };
}
function writeCfg(f: Fixture, over: Cfg = {}): void {
  const c = cfg(over);
  writeFileSync(f.catalog, JSON.stringify({ live: c.live }, null, 2) + "\n");
  writeFileSync(f.served, c.served!.join("\n") + "\n");
  const models: Record<string, unknown> = {};
  for (const id of c.priced!) models[id] = { name: id, api: "openai-completions",
    high_usage: true, batch: false, requests_per_month: 50000, page_order: 1, monthly_usage_usd: 0,
    rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  writeFileSync(f.pricing, JSON.stringify({ schema: 1, source: "test", provider: "opencode-go",
    pick_min_requests_per_month: 10000, requests_source: "x", requests_read: c.date, aliases: {},
    apis: { "openai-completions": { baseUrl: "https://example.invalid" } }, models }, null, 2) + "\n");
  writeFileSync(f.routes, JSON.stringify({ routeToPlan: c.routeToPlan, planSources: c.planSources,
    rules: c.rules, allowedRoutes: c.allowedRoutes, pins: c.pins }, null, 2) + "\n");
  writeFileSync(f.quota, JSON.stringify(c.quota, null, 2) + "\n");
  writeFileSync(f.marks, c.marksRaw ?? JSON.stringify(c.marks, null, 2) + "\n");
  writeFileSync(f.board, JSON.stringify({ schema: 1,
    models: c.board!.map((row) => ({ id: row.id, provider_model: row.route,
      repeats: row.run ? { runs: [row.run] } : {} })), history: { models: [] } }, null, 2) + "\n");
  for (const name of safeReaddir(f.runs)) rmSync(join(f.runs, name), { recursive: true, force: true });
  for (const name of safeReaddir(f.days)) rmSync(join(f.days, name), { force: true });
  for (const run of c.runIds!) {
    const artifacts = join(f.runs, run.id, "artifacts");
    mkdirSync(artifacts, { recursive: true });
    writeFileSync(join(artifacts, "provenance.json"), JSON.stringify({
      executor: { kind: "opencode" }, model: `${run.provider ?? "opencode-go"}/${run.model}`,
      arm: "a", track: "build" }));
  }
  for (const rec of c.dayDates!) {
    writeFileSync(join(f.days, `${rec.date}.json`), JSON.stringify({ schema: 1, date: rec.date,
      model: rec.model, route: rec.route, run_ids: rec.ids }, null, 2) + "\n");
  }
}
function safeReaddir(path: string): string[] {
  try { return require("node:fs").readdirSync(path) as string[]; } catch { return []; }
}

function fixture(): Fixture {
  mkdirSync(TMP_ROOT, { recursive: true });
  const root = mkdtempSync(join(TMP_ROOT, "refill-r2-"));
  const f: Fixture = {
    root, catalog: join(root, "catalog.json"), served: join(root, "served.txt"), runs: join(root, "runs"),
    days: join(root, "reports/daily"), pricing: join(root, "pricing.json"), board: join(root, "benchmark.json"),
    routes: join(root, "routes.json"), quota: join(root, "quota.json"), marks: join(root, "marks.json"),
    repo: join(root, "repo"), origin: join(root, "origin.git"), home: join(root, "home"),
    bin: join(root, "bin"), cron: join(root, "repo/harness/cron-daily.sh"),
    selector: join(root, "selector.cjs"), batch: join(root, "batch.cjs"),
    notify: join(root, "notify.sh"), sink: join(root, "notify.txt"), lock: join(root, "daily.lock"),
    meminfo: join(root, "meminfo"), batchLog: join(root, "batch.log"), quotaLog: join(root, "quota.log"),
  };
  for (const dir of [f.runs, f.days, join(f.repo, "harness"), f.bin, f.home,
    join(f.repo, "docs/assets/data")]) mkdirSync(dir, { recursive: true });
  writeCfg(f);
  writeFileSync(f.meminfo, "MemTotal: 16384000 kB\nMemAvailable: 16000000 kB\n");
  writeFileSync(join(f.repo, "docs/assets/data/benchmark.json"), JSON.stringify(cfg().board) + "\n");
  for (const name of ["daily-pick.ts", "go-cost.ts", "candidate-contract.ts", "package.json", "toolchain.sh"])
    require("node:fs").symlinkSync(join(HARNESS, name), join(f.repo, "harness", name));
  require("node:fs").symlinkSync(join(HARNESS, "node_modules"), join(f.repo, "harness/node_modules"));
  require("node:fs").copyFileSync(join(HARNESS, "cron-daily.sh"), f.cron);
  require("node:fs").copyFileSync(join(HARNESS, "opencode-host.sh"), join(f.repo, "harness/opencode-host.sh"));
  mkdirSync(join(f.repo, "harness/model-guide"), { recursive: true });
  require("node:fs").copyFileSync(join(HARNESS, "model-guide/leak-check.ts"),
    join(f.repo, "harness/model-guide/leak-check.ts"));
  script(f.notify, `#!/usr/bin/env bash\nprintf '%s\\n' "$1" >> ${JSON.stringify(f.sink)}\n`);
  script(join(f.bin, "opencode"), "#!/usr/bin/env bash\nexit 0\n");
  script(join(f.bin, "openchamber"), "#!/usr/bin/env bash\nexit 0\n");
  const early = { repo: f.repo, home: f.home } as Fixture;
  gitRun(["init", "-q", "-b", "main", f.repo], early);
  gitRun(["init", "-q", "--bare", "-b", "main", f.origin], early);
  gitRun(["config", "user.email", "r2@example.invalid"], early);
  gitRun(["config", "user.name", "R2 Test"], early);
  gitRun(["remote", "add", "origin", f.origin], early);
  gitRun(["add", "docs/"], early);
  gitRun(["commit", "-q", "-m", "initial"], early);
  gitRun(["push", "-q", "origin", "main"], early);
  return f;
}
function spawnPick(args: string[]): Result {
  const r = spawnSync(join(HARNESS, "node_modules/.bin/tsx"), [join(HARNESS, "daily-pick.ts"), ...args], {
    cwd: HARNESS, env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, TSX_DISABLE_CACHE: "1" },
    encoding: "utf8", timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
  if (r.error) throw new Error(`daily-pick.ts: ${r.error.message}`);
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}
function pickArgs(f: Fixture, over: Cfg, extra: string[] = []): string[] {
  return ["--catalog", f.catalog, "--served", f.served, "--date", over.date ?? AFTER_HOLD,
    "--runs-root", f.runs, "--pricing", f.pricing, "--day-dir", f.days, "--board", f.board,
    "--routes", f.routes, "--quota", f.quota, "--marks", f.marks, "--now", NOW, ...extra];
}
function check(f: Fixture, route: string, over: Cfg = {}, extra: string[] = []): Result {
  writeCfg(f, over);
  return spawnPick(["--check-route", route, ...pickArgs(f, over, extra)]);
}
function checkReason(r: Result): string {
  expect(r.stdout, `check-route JSON\n${r.stderr}`).not.toBe("");
  return (JSON.parse(r.stdout) as { reason: string }).reason;
}
function picked(r: Result): Record<string, any> {
  expect(r.stdout, `picker JSON\n${r.stderr}`).not.toBe("");
  return JSON.parse(r.stdout) as Record<string, any>;
}

function quotaStub(f: Fixture, mode: string): string {
  const bin = join(f.root, "stub-ra-quota.cjs");
  script(bin, `#!/usr/bin/env node
const fs = require('node:fs');
fs.appendFileSync(process.env.QUOTA_LOG, process.argv.slice(2).join(' ') + '\\n');
if (process.env.QUOTA_MODE === 'fail') process.exit(1);
process.stdout.write(fs.readFileSync(process.env.QUOTA_SRC, 'utf8'));
`);
  return bin;
}
function batchStub(f: Fixture): string {
  script(f.batch, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const model = process.argv[process.argv.indexOf('--model') + 1];
fs.appendFileSync(process.env.BATCH_LOG, model + '\\n');
const dirModel = model.split('/').pop();
const artifacts = path.join(process.env.BENCH_RUNS_ROOT, 'a-' + dirModel + '-' + process.env.BENCH_TRACK + '-' + process.env.WEEK + '-r1', 'artifacts');
fs.mkdirSync(artifacts, {recursive:true});
fs.writeFileSync(path.join(artifacts, 'provenance.json'), JSON.stringify({
  executor:{kind:'opencode'}, model: model.includes('/') ? model : 'opencode-go/' + model,
  arm:'a', track: process.env.BENCH_TRACK }));
`);
  return f.batch;
}
function cronJob(f: Fixture, over: Cfg = {}, env: Record<string, string> = {}): Result {
  writeCfg(f, over);
  batchStub(f);
  const quotaBin = quotaStub(f, "ok");
  const base: Record<string, string> = {
    PATH: `${f.bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: f.home,
    TMPDIR: f.root, TMP: f.root, TSX_DISABLE_CACHE: "1", _BENCH_ENV_LOADED: "1",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
    BENCH_RUNS_ROOT: f.runs, BENCH_PRICING_PATH: f.pricing, BENCH_DAILY_DIR: f.days,
    BENCH_DAILY_DATE: over.date ?? AFTER_HOLD, BENCH_DAILY_LOCAL_DATE: over.date ?? AFTER_HOLD,
    BENCH_DAILY_BOARD: f.board, BENCH_DAILY_CATALOG: f.catalog, BENCH_DAILY_SERVED: f.served,
    BENCH_DAILY_BATCH: f.batch, BENCH_DAILY_HEAVY: join(f.bin, "fake-heavy.sh"),
    BENCH_DAILY_QUOTA_CMD: join(f.bin, "numeric-quota.cjs"), BENCH_DAILY_POST: "0",
    BENCH_DAILY_PUBLISH: "0", BENCH_DAILY_LOCK: f.lock, BENCH_DAILY_NOTIFY_CMD: f.notify,
    BENCH_DAILY_NOW: "02:00", BENCH_MEMINFO: f.meminfo,
    BENCH_DAILY_RA_QUOTA_BIN: quotaBin, BENCH_DAILY_ROUTES_CONFIG: f.routes,
    BENCH_DAILY_RA_MARKS: f.marks, BENCH_DAILY_CHECK_NOW: NOW,
    QUOTA_SRC: f.quota, QUOTA_LOG: f.quotaLog, BATCH_LOG: f.batchLog,
  };
  script(join(f.bin, "fake-heavy.sh"), "#!/usr/bin/env bash\nexit 0\n");
  script(base.BENCH_DAILY_QUOTA_CMD, "#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({usage:{windows:{weekly:{usedPercent:10},monthly:{usedPercent:10}}}}));\n");
  const clean = { ...env };
  for (const key of Object.keys(clean)) if (clean[key] === "") delete base[key];
  const r = spawnSync("bash", [f.cron], { cwd: f.repo, env: { ...base, ...clean },
    encoding: "utf8", timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
  if (r.error) throw new Error(`cron: ${r.error.message}`);
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}
function batchLines(f: Fixture): string[] {
  try { return readFileSync(f.batchLog, "utf8").split(/\r?\n/).filter(Boolean); } catch { return []; }
}

describe("daily pick refill r2 (review A F1-F5, F7)", () => {
  // F1: production never executes when policy cannot be initialized.
  caseOf("R1a missing config refuses all batches", f => {
    const r = cronJob(f, {}, { BENCH_DAILY_ROUTES_CONFIG: join(f.root, "missing.json") });
    expect(r.status, `missing config must skip\n${r.stdout}\n${r.stderr}`).toBe(3);
    expect((r.stdout + r.stderr)).toContain("policy");
    expect(batchLines(f), "no batch may run").toEqual([]);
  });

  caseOf("R1b missing quota tool refuses all batches", f => {
    const r = cronJob(f, {}, { BENCH_DAILY_RA_QUOTA_BIN: join(f.root, "missing-bin") });
    expect(r.status, `missing tool must skip\n${r.stdout}\n${r.stderr}`).toBe(3);
    expect(batchLines(f)).toEqual([]);
  });

  caseOf("R1c failed quota command refuses all batches", f => {
    const r = cronJob(f, {}, { QUOTA_MODE: "fail" });
    expect(r.status, `failed quota must skip\n${r.stdout}\n${r.stderr}`).toBe(3);
    expect(batchLines(f)).toEqual([]);
  });

  caseOf("R1d malformed marks refuse all batches", f => {
    const r = cronJob(f, { marksRaw: "NOT JSON\n" }, {});
    expect(r.status, `bad marks must skip\n${r.stdout}\n${r.stderr}`).toBe(3);
    expect(batchLines(f)).toEqual([]);
  });

  caseOf("R1e held primary and resume are refused in production", f => {
    const held: Cfg = { date: "2026-12-17", routeToPlan: { "opencode-go/": "opencode-go" },
      planSources: { "free-plan": "free", "opencode-go": "quota" },
      quota: { "free-plan": { state: "GO", windows: {} },
        "opencode-go": { state: "GO", windows: { "5h": { percent: 10 }, weekly: { percent: 10 }, monthly: { percent: 10 } } } } };
    const heldEnv = { BENCH_DAILY_CHECK_NOW: "2026-12-17T02:00:00+07:00" };
    const primary = cronJob(f, held, heldEnv);
    expect(primary.status, `held primary must skip\n${primary.stdout}\n${primary.stderr}`).toBe(3);
    expect(batchLines(f), "held primary must not run").toEqual([]);

    writeFileSync(f.batchLog, "");
    const over: Cfg = { ...held,
      dayDates: [{ date: AFTER_HOLD, ids: [], model: "free-a", route: "opencode-go/free-a" }] };
    const resume = cronJob(f, over, heldEnv);
    expect(resume.status, `held resume must skip\n${resume.stdout}\n${resume.stderr}`).toBe(3);
    expect(batchLines(f), "held resume must not run").toEqual([]);
  });

  // F2: required windows and fresh readings.
  caseOf("R2 incomplete required windows fail closed", f => {
    const over: Cfg = { date: AFTER_HOLD, quota: {
      "free-plan": { state: "GO", windows: {} },
      "paid-plan": { state: "GO", windows: { weekly: { percent: 10 } } },
    } };
    const r = check(f, "opencode-go/paid-a", over);
    expect(r.status).toBe(3);
    expect(checkReason(r)).toBe("missing-window");
  });

  caseOf("R2b status uses the fresh supported read", f => {
    cronJob(f, {}, {});
    const calls = readFileSync(f.quotaLog, "utf8");
    expect(calls).toContain("--fresh status --json");
  });

  // F3: board identity and batch identifier grammar.
  caseOf("R3 mismatched and malformed board rows are skipped", f => {
    const over: Cfg = { allowedRoutes: [], board: [
      { id: "board-a", route: "opencode-go/board-b", run: "a-board-a-2026w45-r1" },
      { id: "BAD_ID", route: "opencode-go/board-b", run: "a-bad-2026w45-r1" },
      { id: "board-b", route: "opencode-go/board-b", run: "a-board-b-2026w48-r1" },
    ] };
    writeCfg(f, over);
    const r = spawnPick(pickArgs(f, over));
    expect(r.status, `a valid row must be picked\n${r.stderr}`).toBe(0);
    expect(picked(r).model).toBe("board-b");
    expect(picked(r).reason).toBe("retest");
  });

  // F7: free route wins in either input order.
  caseOf("R7 a verified free route outranks an eligible paid route", f => {
    for (const order of [
      ["opencode-go/paid-a", "opencode-go/free-a"],
      ["opencode-go/free-a", "opencode-go/paid-a"],
    ]) {
      const over: Cfg = { date: AFTER_HOLD, allowedRoutes: order };
      writeCfg(f, over);
      const r = spawnPick(pickArgs(f, over));
      expect(r.status, `order ${order.join(",")}\n${r.stderr}`).toBe(0);
      expect(picked(r).model).toBe("free-a");
      expect(picked(r).reason).toBe("widen");
    }
  });

  // F4: reason type, legitimate resume, provider identity in run list.
  caseOf("R4 same-day non-high-use resume keeps its route", f => {
    writeCfg(f, { allowedRoutes: [] });
    writeFileSync(join(f.days, `${AFTER_HOLD}.json`), JSON.stringify({ schema: 1, date: AFTER_HOLD,
      model: "free-a", reason: "widen", route: "opencode-go/free-a", run_ids: [] }, null, 2) + "\n");
    const r = spawnPick(pickArgs(f, { allowedRoutes: [] }));
    expect(r.status).toBe(0);
    const out = picked(r);
    expect(out.reason).toBe("resume");
    expect(out.route).toBe("opencode-go/free-a");
  });

  caseOf("R4b run listing separates providers with the same model id", f => {
    const over: Cfg = { runIds: [
      { id: "a-same-id-2026w52-r1", model: "same-id", provider: "opencode-go", week: "2026w52" },
      { id: "b-same-id-2026w52-r1", model: "same-id", provider: "volcengine-agent-plan", week: "2026w52" },
    ] };
    writeCfg(f, over);
    const go = spawnPick(["--day-runs", "opencode-go/same-id", "--week", "2026w52",
      "--runs-root", f.runs, "--pricing", f.pricing]);
    expect(JSON.parse(go.stdout)).toEqual(["a-same-id-2026w52-r1"]);
    const ark = spawnPick(["--day-runs", "volcengine-agent-plan/same-id", "--week", "2026w52",
      "--runs-root", f.runs, "--pricing", f.pricing]);
    expect(JSON.parse(ark.stdout)).toEqual(["b-same-id-2026w52-r1"]);
  });

  caseOf("R4c a malformed reason is refused before any batch", f => {
    writeCfg(f);
    const selector = join(f.root, "bad-selector.cjs");
    script(selector, `#!/usr/bin/env node
console.log(JSON.stringify({schema:1,date:process.env.BENCH_DAILY_DATE,model:'free-a',reason:'widen'}));
`);
    const r = cronJob(f, {}, { BENCH_DAILY_SELECT: selector });
    expect(r.status, `a reason with no route must be refused\n${r.stdout}\n${r.stderr}`).toBe(3);
    expect((r.stdout + r.stderr)).toContain("invalid selection");
    expect(batchLines(f)).toEqual([]);
  });

  // F5: admission versus execution.
  caseOf("R5 four batches run when the executor writes a same-week run", f => {
    const over: Cfg = { allowedRoutes: ["opencode-go/free-a"] };
    const r = cronJob(f, over, {});
    expect(r.status, `four batches must run\n${r.stdout}\n${r.stderr}`).toBe(0);
    expect(batchLines(f)).toEqual(["free-a", "free-a", "free-a", "free-a"]);
  });

  caseOf("R5b a partial resume continues its remaining batches", f => {
    const over: Cfg = { allowedRoutes: [], dayDates: [{ date: AFTER_HOLD, ids: ["a-free-a-2026w52-r1"],
      model: "free-a", route: "opencode-go/free-a" }] };
    const r = cronJob(f, over, {});
    expect(r.status, `partial resume must continue\n${r.stdout}\n${r.stderr}`).toBe(0);
    expect(batchLines(f)).toHaveLength(4);
  });

  caseOf("R5c an earlier-day same-week duplicate is not admitted", f => {
    const over: Cfg = { allowedRoutes: ["opencode-go/free-a"], runIds: [
      { id: "a-free-a-2026w52-r1", model: "free-a", provider: "opencode-go", week: "2026w52" },
    ], date: "2026-12-22", board: [] };
    writeCfg(f, over);
    const r = spawnPick(pickArgs(f, over));
    expect(r.status, `a same-week run must block admission\n${r.stderr}`).toBe(3);
    expect(picked(r).reason).toBe("none");
  });
});
