import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";

const HARNESS = resolve(import.meta.dirname, "../..");
const DATE = "2027-01-01";
const ROOTS: string[] = [];
afterAll(() => {
  for (const root of ROOTS) rmSync(root, { recursive: true, force: true });
});

function script(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, { mode: 0o755 });
}

const BATCH_STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const at = args.indexOf("--model");
const model = at >= 0 ? args[at + 1] : "glm-5.2";
const planAt = args.indexOf("--plan");
const plan = planAt >= 0 ? args[planAt + 1] : "";
const log = process.env.PLAN_BATCH_LOG;
if (log) fs.appendFileSync(log, JSON.stringify({ track: process.env.BENCH_TRACK, model, plan, args }) + "\\n");
if (args.includes("--dry-run")) { console.log("DRY-RUN START " + model); process.exit(0); }
const slug = model.includes("/") ? model.slice(model.indexOf("/") + 1).replaceAll(".", "-") + (plan && plan !== "opencode-go" ? "-" + plan.replaceAll(".", "-") : "") : model.replaceAll(".", "-");
for (const arm of ["a", "b"]) {
  const id = arm + "-" + slug + "-" + process.env.WEEK + "-r1";
  const artifacts = path.join(process.env.BENCH_RUNS_ROOT, id, "artifacts");
  fs.mkdirSync(artifacts, { recursive: true });
  fs.writeFileSync(path.join(artifacts, "provenance.json"), JSON.stringify({
    executor: { kind: "opencode" }, model: model.includes("/") ? model : "opencode-go/" + model, arm, track: process.env.BENCH_TRACK,
  }));
  fs.writeFileSync(path.join(artifacts, "score.json"), JSON.stringify({ valid: true, total: 90, track: process.env.BENCH_TRACK }));
}
`;

const FREE_ROUTE = "opencode/mimo-v2.6-flash-free";
const FREE_MODEL = "mimo-v2.6-flash-free";
const FREE_PLAN = "opencode-free-mimo";
const MINIMAX_ROUTE = "minimax-cn-coding-plan/MiniMax-M3.1-Flash";
const MINIMAX_PLAN = "minimax-cn-coding-plan";

type Fixture = {
  root: string;
  repo: string;
  runs: string;
  days: string;
  pricing: string;
  catalog: string;
  served: string;
  routes: string;
  quota: string;
  batchLog: string;
  notifySink: string;
  preflightLog: string;
  preflightMap: string;
  meminfo: string;
};

function cost(kind: "paid" | "free") {
  return kind === "free"
    ? { text: { input: { price: 0, cache: { read: 0, write: 0 } }, output: { price: 0 } } }
    : { text: { input: { price: 1, cache: { read: 0, write: 0 } }, output: { price: 2 } } };
}

function makeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "route-preflight-"));
  ROOTS.push(root);
  const repo = join(root, "repo");
  const home = join(root, "home");
  const runs = join(root, "runs");
  const days = join(root, "reports/daily");
  const batchLog = join(root, "batch-calls.jsonl");
  const notifySink = join(root, "notify-sink.txt");
  const preflightLog = join(root, "preflight-calls.txt");
  const preflightMap = join(root, "preflight-map.txt");
  const meminfo = join(root, "meminfo");
  for (const dir of [join(repo, "harness/model-guide"), join(repo, "docs/assets/data"), home, runs, days])
    mkdirSync(dir, { recursive: true });
  writeFileSync(meminfo, "MemTotal: 16384000 kB\nMemAvailable: 16000000 kB\n");
  writeFileSync(batchLog, "");
  writeFileSync(notifySink, "");
  writeFileSync(preflightLog, "");
  writeFileSync(preflightMap, "");
  writeFileSync(join(repo, "docs/index.html"), "<html></html>\n");
  writeFileSync(join(repo, "docs/assets/data/benchmark.json"), JSON.stringify({ schema: 1, models: [], history: { models: [] } }) + "\n");

  for (const name of ["cron-daily.sh", "opencode-host.sh", "ark-provider.sh"])
    copyFileSync(join(HARNESS, name), join(repo, "harness", name));
  for (const name of ["daily-pick.ts", "provider-readiness.ts", "provider-capabilities.ts", "go-cost.ts", "candidate-contract.ts", "package.json", "toolchain.sh", "go-catalog.ts"])
    symlinkSync(join(HARNESS, name), join(repo, "harness", name));
  symlinkSync(join(HARNESS, "node_modules"), join(repo, "harness/node_modules"));

  script(join(repo, "harness/route-preflight.sh"), `#!/usr/bin/env bash
route="$1"
printf '%s\\n' "$route" >> ${JSON.stringify(preflightLog)}
printf 'PREFLIGHT-STDOUT-SECRET\\n'
printf 'PREFLIGHT-STDERR-SECRET\\n' >&2
while IFS=$'\\t' read -r match action; do
  [ -n "$match" ] || continue
  if [ "$match" = "$route" ]; then
    if [ "$action" = "sleep" ]; then exec sleep 30; fi
    exit "$action"
  fi
done < ${JSON.stringify(preflightMap)}
exit 0
`);

  const pricing = join(root, "pricing.json");
  writeFileSync(pricing, JSON.stringify({
    schema: 1, source: "test", retrieved: DATE, provider: "opencode-go",
    pick_min_requests_per_month: 10000, requests_source: "test", requests_read: DATE,
    deepseek_rate: "off-peak", aliases: {}, apis: { "openai-completions": { baseUrl: "https://example.invalid" } },
    models: {
      "go-model-a": {
        name: "Go A", api: "openai-completions", high_usage: true, batch: true,
        requests_per_month: 50000, page_order: 1, monthly_usage_usd: 1,
        rates: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
      },
    },
  }));

  const rawBody = JSON.stringify({
    object: "list",
    data: [
      { id: "go-model-a", type: "chat", cost: cost("paid") },
      { id: "mimo-v2.6-flash-free", type: "chat", cost: cost("free") },
    ],
  });
  const catalog = join(root, "catalog.json");
  writeFileSync(catalog, JSON.stringify({
    url: "https://opencode.ai/inference/go/v1/models", fetched_at: "2027-01-01T00:00:00.000Z",
    sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"), raw_body: rawBody,
  }));
  const served = join(root, "served.txt");
  writeFileSync(served, "opencode-go/go-model-a\nopencode/mimo-v2.6-flash-free\n");

  const routes = join(root, "routes.json");
  writeFileSync(routes, JSON.stringify({
    allowedRoutes: ["opencode-go/go-model-a", FREE_ROUTE, MINIMAX_ROUTE],
    routeToPlan: {
      "opencode-go/": "opencode-go",
      [FREE_ROUTE]: FREE_PLAN,
      "minimax-cn-coding-plan/": MINIMAX_PLAN,
    },
    planSources: {
      "opencode-go": "quota",
      [FREE_PLAN]: "free",
      [MINIMAX_PLAN]: "quota",
    },
    rules: { "opencode-go": { thresholds: { "5h": 95, weekly: 100 } }, default: { thresholds: { "5h": 70 } } },
  }));
  const quota = join(root, "quota.json");
  writeFileSync(quota, JSON.stringify({
    "opencode-go": { state: "GO", windows: { "5h": { percent: 1 }, weekly: { percent: 10 } } },
    [FREE_PLAN]: { state: "GO", windows: {}, reason: "free, rate-limited" },
    [MINIMAX_PLAN]: { state: "GO", windows: { "5h": { percent: 1 }, weekly: { percent: 10 } } },
  }));

  const batch = join(root, "batch.cjs");
  script(batch, BATCH_STUB);
  script(join(root, "notify.sh"), `#!/usr/bin/env bash\nprintf '%s\\n' "$1" >> ${JSON.stringify(notifySink)}\n`);
  script(join(root, "plan-status.sh"), `#!/usr/bin/env bash\ncat ${JSON.stringify(quota)}\n`);
  script(join(root, "quota.cjs"), `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({usage:{windows:{weekly:{usedPercent:95},monthly:{usedPercent:10}}}}));\n`);
  script(join(root, "bin/opencode"), "#!/usr/bin/env bash\nexit 0\n");

  const opencodeConfig = join(root, "opencode.json");
  writeFileSync(opencodeConfig, JSON.stringify({
    providers: {
      "minimax-cn-coding-plan": { settings: { apiKey: "NOT-A-REAL-KEY" } },
    },
  }));
  const probe = join(root, "provider-probe.cjs");
  script(probe, `#!/usr/bin/env node
const provider = process.argv[2];
process.stdout.write(JSON.stringify(provider === "minimax-cn-coding-plan"
  ? { provider, present: true, type: "key", expires: 4102444800000 }
  : { provider, present: false, reason: "missing-entry" }) + "\\n");
`);

  return {
    root, repo, runs, days, pricing, catalog, served, routes, quota, batchLog, notifySink,
    preflightLog, preflightMap, meminfo,
  };
}

function mapPreflight(f: Fixture, entries: Record<string, number | string>): void {
  const lines = Object.entries(entries).map(([route, action]) => `${route}\t${action}\n`).join("");
  writeFileSync(f.preflightMap, lines);
}

function runCron(f: Fixture, opts: { args?: string[]; env?: Record<string, string> } = {}) {
  const env: Record<string, string> = {
    PATH: `${join(f.root, "bin")}:${dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: join(f.root, "home"), TMPDIR: f.root, TSX_DISABLE_CACHE: "1", _BENCH_ENV_LOADED: "1", VITEST: "1",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
    BENCH_RUNS_ROOT: f.runs, BENCH_PRICING_PATH: f.pricing, BENCH_DAILY_DIR: f.days,
    BENCH_DAILY_DATE: DATE, BENCH_DAILY_LOCAL_DATE: DATE, BENCH_DAILY_NOW: "09:00",
    BENCH_DAILY_CATALOG: f.catalog, BENCH_DAILY_SERVED: f.served,
    BENCH_DAILY_BATCH: join(f.root, "batch.cjs"), BENCH_DAILY_POST: "0",
    BENCH_DAILY_PUBLISH: "0", BENCH_DAILY_LOCK: join(f.root, "plan.lock"),
    BENCH_DAILY_NOTIFY_CMD: join(f.root, "notify.sh"),
    BENCH_DAILY_ROUTES_CONFIG: f.routes,
    BENCH_DAILY_OPENCODE_CONFIG: join(f.root, "opencode.json"),
    BENCH_DAILY_PROVIDER_PROBE_CMD: join(f.root, "provider-probe.cjs"),
    BENCH_DAILY_PLAN_STATUS_CMD: join(f.root, "plan-status.sh"),
    BENCH_DAILY_QUOTA_CMD: join(f.root, "quota.cjs"),
    BENCH_DAILY_CHECK_NOW: "2027-01-01T09:00:00+07:00",
    BENCH_DAILY_PLAN_MODE: "1",
    BENCH_DAILY_MAX_MODELS: "1",
    BENCH_DAILY_ROUTE_PREFLIGHT_TIMEOUT_S: "2",
    BENCH_MEMINFO: f.meminfo,
    PLAN_BATCH_LOG: f.batchLog,
    ...opts.env,
  };
  const r = spawnSync("bash", [join(f.repo, "harness/cron-daily.sh"), ...(opts.args ?? [])], {
    cwd: f.repo, env, encoding: "utf8", timeout: 60_000, maxBuffer: 8 * 1024 * 1024,
  });
  return r;
}

function batchCalls(f: Fixture) {
  return readFileSync(f.batchLog, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { track: string; model: string; plan: string; args: string[] });
}

function preflightCalls(f: Fixture): string[] {
  return readFileSync(f.preflightLog, "utf8").split("\n").filter(Boolean);
}

function notices(f: Fixture): string[] {
  return readFileSync(f.notifySink, "utf8").split("\n").filter(Boolean);
}

function lines(r: { stdout: string; stderr: string }, prefix: string): string[] {
  return `${r.stdout}\n${r.stderr}`.split(/\r?\n/).filter((line) => line.startsWith(prefix));
}

function record(f: Fixture): {
  faults?: Array<Record<string, unknown>>;
  models?: Array<Record<string, unknown>>;
  run_ids?: string[];
} {
  return JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8"));
}

describe("cron daily route preflight", () => {
  it("excludes a route on HTTP 401 and immediately runs the next eligible route with MAX_MODELS=1", () => {
    const f = makeFixture();
    mapPreflight(f, { [FREE_ROUTE]: 41 });
    const r = runCron(f);
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(preflightCalls(f)).toEqual([FREE_ROUTE, MINIMAX_ROUTE]);
    const calls = batchCalls(f);
    expect(calls.map((call) => `${call.track}:${call.model}:${call.plan}`)).toEqual([
      `build:${MINIMAX_ROUTE}:${MINIMAX_PLAN}`,
      `bugfix:${MINIMAX_ROUTE}:${MINIMAX_PLAN}`,
      `tests:${MINIMAX_ROUTE}:${MINIMAX_PLAN}`,
      `change:${MINIMAX_ROUTE}:${MINIMAX_PLAN}`,
    ]);
    expect(calls.some((call) => call.model === FREE_ROUTE)).toBe(false);
    expect(lines(r, "DAILY FAULT ")).toEqual([
      `DAILY FAULT route=${FREE_ROUTE} plan=${FREE_PLAN} model=${FREE_MODEL} reason=HTTP 401`,
    ]);
    const sent = notices(f);
    expect(sent.some((line) => line.includes("FAIL") && line.includes(FREE_ROUTE) && line.includes("HTTP 401")), sent.join("\n")).toBe(true);
    expect(`${r.stdout}\n${r.stderr}`).not.toContain("PREFLIGHT-STDOUT-SECRET");
    expect(`${r.stdout}\n${r.stderr}`).not.toContain("PREFLIGHT-STDERR-SECRET");
    expect(sent.join("\n")).not.toContain("PREFLIGHT-STDOUT-SECRET");
    const doc = record(f);
    expect(doc.faults).toEqual([
      expect.objectContaining({
        model: FREE_MODEL, route: FREE_ROUTE, plan: FREE_PLAN, reason: "HTTP 401", run_ids: [],
      }),
    ]);
    expect((doc.models ?? []).map((entry) => entry.model)).toEqual(["MiniMax-M3.1-Flash"]);
    expect((doc.run_ids ?? []).every((id) => id.includes("MiniMax-M3-1-Flash"))).toBe(true);
  }, 120_000);

  it("creates the day directory before recording an HTTP 401 fault and runs the next route", () => {
    const f = makeFixture();
    rmSync(f.days, { recursive: true, force: true });
    mapPreflight(f, { [FREE_ROUTE]: 41 });
    const r = runCron(f);
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(preflightCalls(f)).toEqual([FREE_ROUTE, MINIMAX_ROUTE]);
    const calls = batchCalls(f);
    expect(calls.map((call) => `${call.track}:${call.model}:${call.plan}`)).toEqual([
      `build:${MINIMAX_ROUTE}:${MINIMAX_PLAN}`,
      `bugfix:${MINIMAX_ROUTE}:${MINIMAX_PLAN}`,
      `tests:${MINIMAX_ROUTE}:${MINIMAX_PLAN}`,
      `change:${MINIMAX_ROUTE}:${MINIMAX_PLAN}`,
    ]);
    expect(lines(r, "DAILY FAULT ")).toEqual([
      `DAILY FAULT route=${FREE_ROUTE} plan=${FREE_PLAN} model=${FREE_MODEL} reason=HTTP 401`,
    ]);
    expect(notices(f).some((line) => line.includes("FAIL") && line.includes(FREE_ROUTE) && line.includes("HTTP 401"))).toBe(true);
    const doc = record(f);
    expect(doc.faults).toEqual([
      expect.objectContaining({
        model: FREE_MODEL, route: FREE_ROUTE, plan: FREE_PLAN, reason: "HTTP 401",
        run_ids: [], runner_exit: null,
      }),
    ]);
    expect((doc.models ?? []).map((entry) => entry.model)).toEqual(["MiniMax-M3.1-Flash"]);
    expect(doc.run_ids).toHaveLength(2);
    expect((doc.run_ids ?? []).every((id) => id.includes("MiniMax-M3-1-Flash"))).toBe(true);
  }, 120_000);

  it("fails closed before batches when the day record destination is unwritable", () => {
    const blocked = makeFixture();
    chmodSync(blocked.days, 0o555);
    try {
      const blockedRun = runCron(blocked);
      expect(blockedRun.status, `${blockedRun.stdout}\n${blockedRun.stderr}`).toBe(2);
      expect(batchCalls(blocked)).toEqual([]);
      expect(lines(blockedRun, "DAILY FAIL record:")).toHaveLength(1);
      expect(notices(blocked).some((line) => line.includes("FAIL") && line.includes("record:"))).toBe(true);
    } finally {
      chmodSync(blocked.days, 0o755);
    }

    const faulted = makeFixture();
    mapPreflight(faulted, { [FREE_ROUTE]: 41 });
    chmodSync(faulted.days, 0o555);
    try {
      const faultRun = runCron(faulted);
      expect(faultRun.status, `${faultRun.stdout}\n${faultRun.stderr}`).toBe(2);
      expect(preflightCalls(faulted)).toEqual([FREE_ROUTE]);
      expect(batchCalls(faulted)).toEqual([]);
      expect(notices(faulted).some((line) => line.includes("FAIL") && line.includes(FREE_ROUTE)
        && line.includes("cannot write the fault record"))).toBe(true);
    } finally {
      chmodSync(faulted.days, 0o755);
    }
  }, 120_000);

  it.each([
    [49, "HTTP 429"],
    [50, "no answer or timeout"],
  ])("excludes the route on exit %i and names the cause in the alert", (exitCode, cause) => {
    const f = makeFixture();
    mapPreflight(f, { [FREE_ROUTE]: exitCode });
    const r = runCron(f);
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(preflightCalls(f)).toEqual([FREE_ROUTE, MINIMAX_ROUTE]);
    expect(batchCalls(f).map((call) => call.model)).toEqual([MINIMAX_ROUTE, MINIMAX_ROUTE, MINIMAX_ROUTE, MINIMAX_ROUTE]);
    expect(lines(r, "DAILY FAULT ")).toEqual([
      `DAILY FAULT route=${FREE_ROUTE} plan=${FREE_PLAN} model=${FREE_MODEL} reason=${cause}`,
    ]);
    expect(notices(f).some((line) => line.includes("FAIL") && line.includes(FREE_ROUTE) && line.includes(cause))).toBe(true);
  }, 120_000);

  it("bounds a hanging preflight and treats the timeout as a route fault", () => {
    const f = makeFixture();
    mapPreflight(f, { [FREE_ROUTE]: "sleep" });
    const started = Date.now();
    const r = runCron(f, { env: { BENCH_DAILY_ROUTE_PREFLIGHT_TIMEOUT_S: "1" } });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(preflightCalls(f)).toEqual([FREE_ROUTE, MINIMAX_ROUTE]);
    expect(batchCalls(f).map((call) => call.model)).toEqual([MINIMAX_ROUTE, MINIMAX_ROUTE, MINIMAX_ROUTE, MINIMAX_ROUTE]);
    expect(lines(r, "DAILY FAULT ")).toEqual([
      `DAILY FAULT route=${FREE_ROUTE} plan=${FREE_PLAN} model=${FREE_MODEL} reason=timeout`,
    ]);
    expect(notices(f).some((line) => line.includes("FAIL") && line.includes(FREE_ROUTE) && line.includes("timeout"))).toBe(true);
  }, 120_000);

  it("handles exhaustion without a batch and keeps an excluded route out of the next run", () => {
    const f = makeFixture();
    mapPreflight(f, { [FREE_ROUTE]: 41, [MINIMAX_ROUTE]: 49 });
    const first = runCron(f);
    expect(first.status, `${first.stdout}\n${first.stderr}`).toBe(3);
    expect(batchCalls(f)).toEqual([]);
    expect(preflightCalls(f)).toEqual([FREE_ROUTE, MINIMAX_ROUTE]);
    const firstRecord = record(f);
    expect((firstRecord.faults ?? []).map((fault) => `${fault.route}:${fault.reason}`)).toEqual([
      `${FREE_ROUTE}:HTTP 401`,
      `${MINIMAX_ROUTE}:HTTP 429`,
    ]);
    expect(firstRecord.run_ids).toEqual([]);
    expect(firstRecord.models ?? []).toEqual([]);
    writeFileSync(f.preflightLog, "");
    const second = runCron(f);
    expect(second.status, `${second.stdout}\n${second.stderr}`).toBe(3);
    expect(batchCalls(f)).toEqual([]);
    expect(preflightCalls(f)).toEqual([]);
  }, 120_000);

  it("keeps prior scored record facts across HTTP 401 then exhaustion", () => {
    const f = makeFixture();
    const priorRuns = ["a-go-model-a-2026w53-r1", "b-go-model-a-2026w53-r1"];
    const priorModels = [{
      model: "go-model-a", reason: "untested",
      route: "opencode-go/go-model-a", plan: "opencode-go",
      run_ids: priorRuns, runner_exit: 0, go_guard_stop: null,
    }];
    writeFileSync(join(f.days, `${DATE}.json`), JSON.stringify({
      schema: 1, date: DATE, week: "2026w53",
      model: "go-model-a", reason: "untested",
      route: "opencode-go/go-model-a", plan: "opencode-go",
      run_ids: priorRuns, runner_exit: 0, go_guard_stop: null,
      models: priorModels,
    }, null, 2) + "\n");
    const quota = JSON.parse(readFileSync(f.quota, "utf8")) as Record<string, Record<string, unknown>>;
    quota["opencode-go"] = { ...quota["opencode-go"], state: "WAIT" };
    writeFileSync(f.quota, JSON.stringify(quota));
    mapPreflight(f, { [FREE_ROUTE]: 41, [MINIMAX_ROUTE]: 49 });
    const r = runCron(f);
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(3);
    expect(preflightCalls(f)).toEqual([FREE_ROUTE, MINIMAX_ROUTE]);
    expect(batchCalls(f)).toEqual([]);
    const doc = JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8")) as {
      model?: string; reason?: string; route?: string; plan?: string;
      run_ids?: string[]; runner_exit?: number | null; go_guard_stop?: unknown;
      models?: Array<Record<string, unknown>>; faults?: Array<Record<string, unknown>>;
    };
    expect(doc.model).toBe("go-model-a");
    expect(doc.reason).toBe("untested");
    expect(doc.route).toBe("opencode-go/go-model-a");
    expect(doc.plan).toBe("opencode-go");
    expect(doc.run_ids).toEqual(priorRuns);
    expect(doc.runner_exit).toBe(0);
    expect(doc.go_guard_stop).toBeNull();
    expect(doc.models).toEqual(priorModels);
    expect((doc.faults ?? []).map((fault) => `${fault.route}:${fault.reason}`)).toEqual([
      `${FREE_ROUTE}:HTTP 401`,
      `${MINIMAX_ROUTE}:HTTP 429`,
    ]);
  }, 120_000);

  it("does not resume a route excluded by a preflight fault on a same-day resume", () => {
    const f = makeFixture();
    mapPreflight(f, { [FREE_ROUTE]: 41 });
    const first = runCron(f);
    expect(first.status, `${first.stdout}\n${first.stderr}`).toBe(0);
    expect(batchCalls(f)).toHaveLength(4);
    writeFileSync(f.preflightLog, "");
    const second = runCron(f);
    expect(second.status, `${second.stdout}\n${second.stderr}`).toBe(3);
    expect(preflightCalls(f)).toEqual([]);
    expect(batchCalls(f)).toHaveLength(4);
  }, 120_000);

  it("fails closed on a harness preflight error and on a missing preflight script", () => {
    const f = makeFixture();
    mapPreflight(f, { [FREE_ROUTE]: 7 });
    const r = runCron(f);
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(1);
    expect(batchCalls(f)).toEqual([]);
    expect(preflightCalls(f)).toEqual([FREE_ROUTE]);
    expect(notices(f).some((line) => line.includes("FAIL") && line.includes(FREE_ROUTE) && line.includes("7"))).toBe(true);

    const g = makeFixture();
    rmSync(join(g.repo, "harness/route-preflight.sh"));
    const missing = runCron(g);
    expect(missing.status, `${missing.stdout}\n${missing.stderr}`).toBe(1);
    expect(batchCalls(g)).toEqual([]);
  }, 120_000);

  it("does not invoke preflight during a dry run", () => {
    const f = makeFixture();
    mapPreflight(f, { [FREE_ROUTE]: 41 });
    const r = runCron(f, { args: ["--dry-run"] });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(preflightCalls(f)).toEqual([]);
    expect(batchCalls(f).map((call) => `${call.track}:${call.model}`)).toEqual([
      `build:${FREE_ROUTE}`, `bugfix:${FREE_ROUTE}`, `tests:${FREE_ROUTE}`, `change:${FREE_ROUTE}`,
    ]);
  }, 120_000);
});
