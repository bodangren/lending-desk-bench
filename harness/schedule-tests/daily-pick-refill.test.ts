// Daily pick refill (PM order 2026-11-30): when the high-use list has no new
// model, widen to the routes our agents use every day, then re-test the oldest
// board entry. Every case uses synthetic files in a temporary root. No case
// calls a model, runs cron-daily.sh live, or touches the real HOME, board,
// routes.json, or ra-quota state.
import { spawnSync } from "node:child_process";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const HARNESS = join(ROOT, "harness");
const TMP_ROOT = "/tmp/opencode";
const DATE = "2026-11-30";
const LOW = "low-model";
const WIDEN = "widen-first";

let FAILED = 0;
let PASS_COUNT = 0;
let FAIL_COUNT = 0;
const RESULTS: string[] = [];
function pass(label: string) { PASS_COUNT++; RESULTS.push(`PASS: ${label}`); }
function fail(label: string, error: unknown) {
  FAILED = 1; FAIL_COUNT++;
  RESULTS.push(`FAIL: ${label}: ${error instanceof Error ? error.message : String(error)}`);
}
function caseOf(label: string, body: (f: Fixture) => void, timeout = 40_000) {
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
  expect(FAILED, "daily pick refill check counters").toBe(FAIL_COUNT > 0 ? 1 : 0);
});

type Fixture = {
  root: string; home: string; catalog: string; served: string; runs: string; days: string;
  pricing: string; board: string; routes: string; quota: string; repo: string; origin: string; bin: string;
  selector: string; batch: string; notify: string; sink: string; lock: string; meminfo: string;
  cron: string; selectorLog: string; batchLog: string; marks: string;
};
type Result = { status: number | null; stdout: string; stderr: string };

function script(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, { mode: 0o755 });
}
function gitRun(args: string[], f: Fixture): string {
  const r = spawnSync("git", args, {
    cwd: f.repo,
    env: { PATH: "/usr/bin:/bin", HOME: f.home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function pricing(lowOnly = false): Record<string, unknown> {
  return {
    schema: 1, source: "test", retrieved: DATE, provider: "opencode-go",
    pick_min_requests_per_month: 10000, requests_source: "https://example.invalid",
    requests_read: DATE, deepseek_rate: "off-peak", aliases: {},
    apis: { "openai-completions": { baseUrl: "https://example.invalid" } },
    models: {
      [LOW]: { name: LOW, api: "openai-completions", high_usage: true, batch: false,
        requests_per_month: 900, page_order: 1, monthly_usage_usd: 0,
        rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
      [WIDEN]: { name: WIDEN, api: "openai-completions", high_usage: true, batch: false,
        requests_per_month: 900, page_order: 3, monthly_usage_usd: 0,
        rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
      "pinned-later": { name: "pinned-later", api: "openai-completions", high_usage: true, batch: false,
        requests_per_month: 900, page_order: 4, monthly_usage_usd: 0,
        rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
      ...Object.fromEntries(["credit", "wait", "hot", "glm-5.3-flash"].map((id) => [id,
        { name: id, api: "openai-completions", high_usage: true, batch: false,
          requests_per_month: 900, page_order: 5, monthly_usage_usd: 0,
          rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }])),
      ...(lowOnly ? {} : {
        "on-board": { name: "on-board", api: "openai-completions", high_usage: true, batch: true,
          requests_per_month: 50000, page_order: 2, monthly_usage_usd: 0,
          rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
      }),
    },
  };
}
function routes(withWiden: boolean): Record<string, unknown> {
  return {
    routeToPlan: {
      "claude-agent/": "claude",
      "opencode-go/on-board": "free-plan",
      "opencode-go/credit": "credit-plan",
      "opencode-go/wait": "wait-plan",
      "opencode-go/hot": "hot-plan",
      "volcengine-agent-plan/": "ark-agent",
      "opencode-go/": "free-plan",
    },
    planSources: {
      "free-plan": "free", "credit-plan": "credit", "wait-plan": "quota",
      "hot-plan": "quota", "claude": "quota", "ark-agent": "arkcli:agent-plan",
    },
    allowedRoutes: [
      "opencode-go/on-board", "claude-agent/sonnet", "opencode-go/credit",
      "opencode-go/wait", "opencode-go/hot",
      ...(withWiden ? [`opencode-go/${WIDEN}`] : []),
    ],
    pins: { coder: ["opencode-go/pinned-later#high"] },
  };
}
function quota(): Record<string, unknown> {
  return {
    "free-plan": { state: "GO", windows: { "5h": { percent: 10 } } },
    "credit-plan": { state: "GO", windows: { "5h": { percent: 10 } } },
    "wait-plan": { state: "WAIT", windows: { "5h": { percent: 10 } }, reason: "wait" },
    "hot-plan": { state: "GO", windows: { "5h": { percent: 80.0 } } },
    "claude": { state: "GO", windows: { "5h": { percent: 10 } } },
    "ark-agent": { state: "GO", windows: { "5h": { percent: 10 } } },
  };
}
function board(): Record<string, unknown> {
  return {
    schema: 1,
    models: [
      { id: "on-board", provider_model: "opencode-go/on-board",
        repeats: { runs: ["a-on-board-2026w47-r1"] } },
      { id: "mid", provider_model: "opencode-go/mid",
        repeats: { runs: ["a-mid-2026w48-r1"] } },
      { id: "oldest", provider_model: "opencode-go/oldest",
        repeats: { runs: ["a-oldest-2026w45-r1"] } },
    ],
    history: { models: [] },
  };
}

function fixture(): Fixture {
  mkdirSync(TMP_ROOT, { recursive: true });
  const root = mkdtempSync(join(TMP_ROOT, "daily-pick-refill-"));
  const home = join(root, "home");
  const repo = join(root, "repo");
  const origin = join(root, "origin.git");
  const bin = join(root, "bin");
  const runs = join(root, "runs");
  const days = join(root, "reports/daily");
  const pricingPath = join(root, "pricing.json");
  const catalog = join(root, "catalog.json");
  const served = join(root, "served.txt");
  const boardPath = join(root, "benchmark.json");
  const routesPath = join(root, "routes.json");
  const quotaPath = join(root, "quota.json");
  const marksPath = join(root, "marks.json");
  const lock = join(root, "daily.lock");
  const meminfo = join(root, "meminfo");
  const cron = join(repo, "harness/cron-daily.sh");
  const selector = join(root, "selector.cjs");
  const batch = join(root, "batch.cjs");
  const notify = join(root, "notify.sh");
  const sink = join(root, "notify.txt");
  const selectorLog = join(root, "selector.log");
  const batchLog = join(root, "batch.log");
  for (const dir of [home, runs, days, join(repo, "harness"), bin]) mkdirSync(dir, { recursive: true });
  writeFileSync(pricingPath, JSON.stringify(pricing(), null, 2) + "\n");
  const live = ["on-board", LOW, WIDEN, "pinned-later", "credit", "wait", "hot", "glm-5.3-flash"];
  writeFileSync(catalog, JSON.stringify({ live }) + "\n");
  writeFileSync(served, live.map((id) => `opencode-go/${id}`).join("\n") + "\n");
  writeFileSync(boardPath, JSON.stringify(board(), null, 2) + "\n");
  writeFileSync(routesPath, JSON.stringify(routes(true), null, 2) + "\n");
  writeFileSync(quotaPath, JSON.stringify(quota(), null, 2) + "\n");
  writeFileSync(marksPath, JSON.stringify({ marks: {} }, null, 2) + "\n");
  writeFileSync(meminfo, "MemTotal: 16384000 kB\nMemAvailable: 16000000 kB\n");
  mkdirSync(join(repo, "docs/assets/data"), { recursive: true });
  writeFileSync(join(repo, "docs/assets/data/benchmark.json"), JSON.stringify(board(), null, 2) + "\n");

  copyFileSync(join(HARNESS, "cron-daily.sh"), cron);
  copyFileSync(join(HARNESS, "opencode-host.sh"), join(repo, "harness/opencode-host.sh"));
  mkdirSync(join(repo, "harness/model-guide"), { recursive: true });
  copyFileSync(join(HARNESS, "model-guide/leak-check.ts"), join(repo, "harness/model-guide/leak-check.ts"));
  for (const name of ["daily-pick.ts", "go-cost.ts", "candidate-contract.ts", "package.json", "toolchain.sh"])
    symlinkSync(join(HARNESS, name), join(repo, "harness", name));
  symlinkSync(join(HARNESS, "node_modules"), join(repo, "harness/node_modules"));

  script(selector, `#!/usr/bin/env node
const fs = require('node:fs');
fs.appendFileSync(process.env.SELECTOR_LOG, JSON.stringify(process.argv.slice(2)) + '\\n');
const model = process.env.PICK_MODEL || '${WIDEN}';
const reasonFile = process.env.PICK_REASON_FILE || '';
const reason = reasonFile && fs.existsSync(reasonFile) ? fs.readFileSync(reasonFile, 'utf8').trim() : 'widen';
const route = process.env.PICK_ROUTE || 'opencode-go/' + model;
console.log(JSON.stringify({schema:1, date:process.env.BENCH_DAILY_DATE, week:'2026w49', model, reason, route,
  last_test:null, counts:{live:2,candidates:1,eligible:0,untested:0},
  excluded:{unpriced:[],gone:[],unservable:[],this_week:[]}, order:[], group:1, new:true}));
console.error('DAILY_PICK date=' + process.env.BENCH_DAILY_DATE + ' model=' + model
  + ' reason=' + reason + ' route=' + route + ' last_test=none candidates=1 eligible=0 untested=0');
`);
  script(batch, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const track = process.env.BENCH_TRACK || 'build';
const model = process.argv[process.argv.indexOf('--model') + 1];
fs.appendFileSync(process.env.BATCH_LOG, JSON.stringify({model, track}) + '\\n');
const dirModel = model.split('/').pop().replaceAll('.', '-');
const artifacts = path.join(process.env.BENCH_RUNS_ROOT, 'a-' + dirModel + '-' + track + '-' + process.env.WEEK + '-r1', 'artifacts');
fs.mkdirSync(artifacts, {recursive:true});
fs.writeFileSync(path.join(artifacts, 'provenance.json'), JSON.stringify({
  executor: {kind:'opencode'}, model: model.includes('/') ? model : 'opencode-go/' + model, arm: 'a', track,
}));
if (process.env.STUB_UPDATE_BOARD === '1') {
  const boardPath = process.env.STUB_BOARD_PATH;
  const board = JSON.parse(fs.readFileSync(boardPath, 'utf8'));
  if (!board.models.some((row) => row.id === model)) board.models.push({id: model});
  fs.writeFileSync(boardPath, JSON.stringify(board, null, 2) + '\\n');
}
`);
  script(notify, `#!/usr/bin/env bash\nprintf '%s\\n' "$1" >> ${JSON.stringify(sink)}\n`);
  script(join(bin, "opencode"), "#!/usr/bin/env bash\nexit 0\n");
  script(join(bin, "openchamber"), "#!/usr/bin/env bash\nexit 0\n");
  const early = { repo, home } as Fixture;
  gitRun(["init", "-q", "-b", "main", repo], early);
  gitRun(["init", "-q", "--bare", "-b", "main", origin], early);
  gitRun(["config", "user.email", "refill@example.invalid"], early);
  gitRun(["config", "user.name", "Refill Test"], early);
  gitRun(["remote", "add", "origin", origin], early);
  gitRun(["add", "docs/"], early);
  gitRun(["commit", "-q", "-m", "initial"], early);
  gitRun(["push", "-q", "origin", "main"], early);
  return { root, home, catalog, served, runs, days, pricing: pricingPath, board: boardPath, routes: routesPath,
    quota: quotaPath, repo, origin, bin, selector, batch, notify, sink, lock, meminfo, cron, selectorLog, batchLog,
    marks: marksPath };
}

function pick(f: Fixture, options: { routes?: string; quota?: string; board?: string } = {}): Result {
  const args = [join(HARNESS, "daily-pick.ts"), "--catalog", f.catalog, "--served", f.served,
    "--date", DATE, "--runs-root", f.runs, "--pricing", f.pricing, "--day-dir", f.days,
    "--board", options.board === undefined ? f.board : options.board];
  args.push("--marks", f.marks, "--now", "2026-11-30T02:00:00+07:00");
  if (options.routes !== undefined) args.push("--routes", options.routes);
  if (options.quota !== undefined) args.push("--quota", options.quota);
  const r = spawnSync(join(HARNESS, "node_modules/.bin/tsx"), args, {
    cwd: HARNESS, env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: f.home, TSX_DISABLE_CACHE: "1" },
    encoding: "utf8", timeout: 25_000, maxBuffer: 4 * 1024 * 1024,
  });
  if (r.error) throw new Error(`daily-pick.ts: ${r.error.message}`);
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}
function output(r: Result): Record<string, any> {
  expect(r.stdout, `the picker must write JSON\n${r.stderr}`).not.toBe("");
  return JSON.parse(r.stdout) as Record<string, any>;
}
function job(f: Fixture, env: Record<string, string> = {}): Result {
  const quotaCmd = join(f.root, "quota.cjs");
  const reasonFile = join(f.root, "pick-reason.txt");
  writeFileSync(reasonFile, env.PICK_REASON ?? "widen");
  script(quotaCmd, `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({usage:{windows:{weekly:{usedPercent:${env.QUOTA_WEEKLY ?? "10"}},monthly:{usedPercent:${env.QUOTA_MONTHLY ?? "10"}}}}}));\n`);
  const base: Record<string, string> = {
    PATH: `${f.bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: f.home, TMPDIR: f.root, TMP: f.root,
    TSX_DISABLE_CACHE: "1", _BENCH_ENV_LOADED: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
    VITEST: "true", BENCH_RUNS_ROOT: f.runs, BENCH_PRICING_PATH: f.pricing,
    BENCH_DAILY_DIR: f.days, BENCH_DAILY_DATE: DATE, BENCH_DAILY_LOCAL_DATE: DATE,
    BENCH_DAILY_BOARD: join(f.repo, "docs/assets/data/benchmark.json"),
    BENCH_DAILY_CATALOG: f.catalog, BENCH_DAILY_SERVED: f.served,
    BENCH_DAILY_SELECT: f.selector, BENCH_DAILY_BATCH: f.batch, BENCH_DAILY_QUOTA_CMD: quotaCmd,
    BENCH_DAILY_POST: "0", BENCH_DAILY_PUBLISH: "0", BENCH_DAILY_LOCK: f.lock,
    BENCH_DAILY_NOTIFY_CMD: f.notify, BENCH_DAILY_NOW: "02:00", BENCH_MEMINFO: f.meminfo,
    SELECTOR_LOG: f.selectorLog, BATCH_LOG: f.batchLog, PICK_MODEL: WIDEN, PICK_REASON_FILE: reasonFile,
  };
  const clean = { ...env };
  delete clean.QUOTA_WEEKLY;
  delete clean.QUOTA_MONTHLY;
  const r = spawnSync("bash", [f.cron], {
    cwd: f.repo, env: { ...base, ...clean }, encoding: "utf8", timeout: 40_000, maxBuffer: 8 * 1024 * 1024,
  });
  if (r.error) throw new Error(`cron-daily.sh: ${r.error.message}`);
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}
function logLines(path: string): string[] {
  return existsSync(path) ? readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean) : [];
}
function sinkLines(f: Fixture): string[] {
  return existsSync(f.sink) ? readFileSync(f.sink, "utf8").split(/\r?\n/).filter(Boolean) : [];
}

describe("daily pick refill", () => {
  caseOf("W1 the widened pick is the first eligible route not on the board", f => {
    const r = pick(f, { routes: f.routes, quota: f.quota });
    expect(r.status, `the pick must succeed\n${r.stderr}`).toBe(0);
    const out = output(r);
    expect(out.model).toBe(WIDEN);
    expect(out.reason).toBe("widen");
    expect(out.route).toBe(`opencode-go/${WIDEN}`);
    expect(r.stderr).toContain("reason=widen");
    expect(r.stderr).toContain(`route=opencode-go/${WIDEN}`);
    const decisions = (out.widen ?? []) as Array<{ route: string; decision: string; reason?: string }>;
    expect(decisions.find((row) => row.route === "opencode-go/on-board")?.reason).toBe("on-board");
    expect(decisions.find((row) => row.route === "claude-agent/sonnet")?.reason).toBe("unsupported-provider");
    expect(decisions.find((row) => row.route === "opencode-go/credit")?.reason).toBe("metered-plan");
    expect(decisions.find((row) => row.route === "opencode-go/wait")?.reason).toBe("plan-wait");
    expect(decisions.find((row) => row.route === "opencode-go/hot")?.reason).toBe("plan-80");
  });

  caseOf("W2 a pin is used after every allowed route is skipped", f => {
    writeFileSync(f.routes, JSON.stringify(routes(false), null, 2) + "\n");
    const r = pick(f, { routes: f.routes, quota: f.quota });
    expect(r.status, `the pick must succeed\n${r.stderr}`).toBe(0);
    const out = output(r);
    expect(out.model).toBe("pinned-later");
    expect(out.reason).toBe("widen");
    expect(out.route).toBe("opencode-go/pinned-later");
  });

  caseOf("W3 an unreadable routes.json gives a safe skip, not a retest", f => {
    const r = pick(f, { routes: join(f.root, "missing-routes.json"), quota: f.quota });
    expect(r.status, `no proof of eligibility must skip\n${r.stderr}`).toBe(3);
    const out = output(r);
    expect(out.reason).toBe("none");
    expect(out.model).toBe(null);
    expect(r.stderr).toContain("reason=none");
  });

  caseOf("W4 an ineligible widen and board skip safely instead of retesting", f => {
    writeFileSync(f.routes, JSON.stringify(routes(false), null, 2) + "\n");
    writeFileSync(f.quota, JSON.stringify({
      "free-plan": { state: "WAIT", windows: { "5h": { percent: 10 } } },
      "wait-plan": { state: "MARKED", windows: {} },
      "hot-plan": { state: "GO", windows: { weekly: { percent: 85 } } },
    }, null, 2) + "\n");
    const r = pick(f, { routes: f.routes, quota: f.quota });
    expect(r.status, `a held plan must not be retested\n${r.stderr}`).toBe(3);
    const out = output(r);
    expect(out.reason).toBe("none");
    expect(out.model).toBe(null);
    expect((out.widen ?? []).every((row: { decision: string }) => row.decision === "skip")).toBe(true);
  });

  caseOf("W5 a night with no board and no routes still skips", f => {
    writeFileSync(f.pricing, JSON.stringify(pricing(true), null, 2) + "\n");
    const r = pick(f, { routes: join(f.root, "missing-routes.json"), quota: f.quota,
      board: join(f.root, "no-board.json") });
    expect(r.status, `the empty night must skip\n${r.stderr}`).toBe(3);
    const out = output(r);
    expect(out.model).toBe(null);
    expect(out.reason).toBe("none");
  });

  caseOf("W6 the go-guard still refuses a widened pick over the cost limit", f => {
    const r = job(f, { QUOTA_MONTHLY: "100" });
    expect(r.status, `the guard must stop the day\n${r.stdout}\n${r.stderr}`).toBe(3);
    expect((r.stdout + r.stderr)).toContain("DAILY SKIP go-guard: monthly used 100 percent");
    expect(logLines(f.batchLog), "the guard must stop before the batches").toEqual([]);
  });

  caseOf("W7 cron-daily accepts widen and retest but refuses another non-high-use pick", f => {
    const publishEnv = { BENCH_DAILY_PUBLISH: "1", STUB_UPDATE_BOARD: "1",
      STUB_BOARD_PATH: join(f.repo, "docs/assets/data/benchmark.json") };
    const widen = job(f, publishEnv);
    expect(widen.status, `a widened pick must run\n${widen.stdout}\n${widen.stderr}`).toBe(0);
    expect(logLines(f.batchLog).length, "the widened pick must reach the batches").toBe(4);
    expect(sinkLines(f)[0]).toContain("reason=widen");

    rmSync(f.sink, { force: true });
    writeFileSync(f.batchLog, "");
    const retest = job(f, { ...publishEnv, PICK_REASON: "retest", PICK_MODEL: LOW, PICK_ROUTE: `opencode-go/${LOW}` });
    expect(retest.status, `a retest must run\n${retest.stdout}\n${retest.stderr}`).toBe(0);
    expect(logLines(f.batchLog).length, "the retest must reach the batches").toBe(4);
    expect(sinkLines(f)[0], `${retest.stdout}\n${retest.stderr}`).toContain("reason=retest");

    rmSync(f.sink, { force: true });
    writeFileSync(f.batchLog, "");
    const refused = job(f, { PICK_REASON: "stalest" });
    expect(refused.status, `another non-high-use pick must be refused\n${refused.stdout}\n${refused.stderr}`).toBe(3);
    expect((refused.stdout + refused.stderr)).toContain(`DAILY SKIP not high-use: ${WIDEN}`);
    expect(logLines(f.batchLog), "a refused pick must not reach the batches").toEqual([]);
  });

  caseOf("W8 a mismatched route or reason is refused before any batch", f => {
    const mismatch = job(f, { PICK_ROUTE: "opencode-go/other-model" });
    expect(mismatch.status, `a mismatched route must be refused\n${mismatch.stdout}\n${mismatch.stderr}`).toBe(3);
    expect((mismatch.stdout + mismatch.stderr)).toContain("DAILY SKIP invalid selection");
    expect(logLines(f.batchLog), "an invalid selection must not reach the batches").toEqual([]);

    writeFileSync(f.batchLog, "");
    const badReason = job(f, { PICK_REASON: "stalest", PICK_MODEL: LOW, PICK_ROUTE: `opencode-go/${LOW}` });
    expect(badReason.status).toBe(3);
    expect((badReason.stdout + badReason.stderr)).toContain("not high-use");
    expect(logLines(f.batchLog)).toEqual([]);
  });

  caseOf("W9 the selected route binds to both batch calls", f => {
    const go = job(f);
    expect(go.status, `an opencode-go pick must run\n${go.stdout}\n${go.stderr}`).toBe(0);
    expect(logLines(f.batchLog).map((line) => JSON.parse(line).model)).toEqual([
      WIDEN, WIDEN, WIDEN, WIDEN,
    ]);

    rmSync(f.sink, { force: true });
    writeFileSync(f.batchLog, "");
    const ark = job(f, { BENCH_DAILY_PUBLISH: "1", STUB_UPDATE_BOARD: "1",
      STUB_BOARD_PATH: join(f.repo, "docs/assets/data/benchmark.json"),
      PICK_MODEL: "glm-5.3-flash", PICK_ROUTE: "volcengine-agent-plan/glm-5.3-flash" });
    expect(ark.status, `an Ark route must run\n${ark.stdout}\n${ark.stderr}`).toBe(0);
    expect(logLines(f.batchLog).map((line) => JSON.parse(line).model)).toEqual([
      "volcengine-agent-plan/glm-5.3-flash", "volcengine-agent-plan/glm-5.3-flash",
      "volcengine-agent-plan/glm-5.3-flash", "volcengine-agent-plan/glm-5.3-flash",
    ]);
    expect(sinkLines(f)[0]).toContain("route=volcengine-agent-plan/glm-5.3-flash");
  });

  caseOf("W10 a route that loses eligibility before the batch is skipped", f => {
    const countFile = join(f.root, "quota-calls.txt");
    const quotaBin = join(f.root, "stub-ra-quota.cjs");
    const heavyBin = join(f.root, "stub-heavy.sh");
    script(heavyBin, "#!/usr/bin/env bash\nexit 0\n");
    script(quotaBin, `#!/usr/bin/env node
const fs = require('node:fs');
const n = fs.existsSync(process.env.COUNT_FILE) ? Number(fs.readFileSync(process.env.COUNT_FILE, 'utf8')) + 1 : 1;
fs.writeFileSync(process.env.COUNT_FILE, String(n));
const state = process.env.QUOTA_MODE === 'flip' && n >= 2 ? 'WAIT' : 'GO';
process.stdout.write(JSON.stringify({ 'free-plan': { state, windows: { '5h': { percent: 10 } } } }));
`);
    const r = job(f, {
      BENCH_DAILY_SELECT: "", VITEST: "", BENCH_DAILY_HEAVY: heavyBin,
      BENCH_DAILY_ROUTES_CONFIG: f.routes, BENCH_DAILY_RA_QUOTA_BIN: quotaBin,
      BENCH_DAILY_RA_MARKS: f.marks, BENCH_DAILY_CHECK_NOW: "2026-11-30T02:00:00+07:00",
      COUNT_FILE: countFile, QUOTA_MODE: "flip",
    });
    expect(r.status, `a route that lost eligibility must skip\n${r.stdout}\n${r.stderr}`).toBe(3);
    expect((r.stdout + r.stderr)).toContain("route ineligible");
    expect(logLines(f.batchLog), "no batch may run after the refresh fails").toEqual([]);
  });
});
