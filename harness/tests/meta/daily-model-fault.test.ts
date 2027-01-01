import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";

const HARNESS = resolve(import.meta.dirname, "../..");
const DATE = "2027-01-01";
const GOOD_BENCHMARK = JSON.stringify({
  schema: 1,
  generated_at: "2027-01-01T01:00:00Z",
  benchmark: { name: "What a Task Costs", skills_delta: 4 },
  models: [
    {
      id: "kept-model",
      name: "Kept Model",
      repeats: { runs: ["a-kept-model-2026w52-r1"] },
      sources: { agent: "runs/a-kept-model-2026w52-r1" },
    },
  ],
  history: {
    models: [
      {
        id: "kept-history",
        name: "Kept History",
        no_skills: { repeats: { runs: ["a-kept-history-2026w52-r1"] } },
      },
    ],
  },
  pricing: { source: "published" },
}, null, 2) + "\n";

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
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
const track = process.env.BENCH_TRACK || "build";
const log = process.env.PLAN_BATCH_LOG;
if (log) fs.appendFileSync(log, JSON.stringify({ track, model, plan, args }) + "\\n");
const dry = args.includes("--dry-run");
if (dry) { console.log("DRY-RUN START " + model); process.exit(0); }
const modelRoute = model.includes("/") ? model : "opencode-go/" + model;
const bare = modelRoute.slice(modelRoute.indexOf("/") + 1);
const harnessFailRoute = process.env.PLAN_HARNESS_FAIL_ROUTE || "";
const harnessFail = process.env.PLAN_HARNESS_FAIL === "1"
  && (harnessFailRoute === "" || harnessFailRoute === modelRoute);
if (harnessFail) {
  console.error("harness self-check failed: heavy-run exited 124");
  process.exit(3);
}
const slug = model.includes("/") ? bare.replaceAll(".", "-") + (plan && plan !== "opencode-go" ? "-" + plan.replaceAll(".", "-") : "") : model.replaceAll(".", "-");
const faultRoute = process.env.PLAN_FAULT_ROUTE || "";
const faultModel = process.env.PLAN_FAULT_MODEL || "";
const faulty = (faultRoute !== "" && faultRoute === modelRoute)
  || (faultRoute === "" && faultModel !== "" && (faultModel === model || faultModel === bare));
const kind = faulty ? (process.env.PLAN_FAULT_KIND || "free-limit") : "";
function artifactsFor(arm) {
  const id = arm + "-" + slug + "-" + process.env.WEEK + "-r1";
  const artifacts = path.join(process.env.BENCH_RUNS_ROOT, id, "artifacts");
  fs.mkdirSync(artifacts, { recursive: true });
  fs.writeFileSync(path.join(artifacts, "provenance.json"), JSON.stringify({
    schema: 7, track, run_id: id, arm, model: modelRoute, mode: "agent", agent_isolated: true,
    fixture_revision: 2, executor: { kind: "opencode", opencode: { version: "opencode v2.0.32" } },
  }));
  return { id, arm, artifacts };
}
function writeInvalid(artifacts, id, arm, reasons, agentExit) {
  fs.writeFileSync(path.join(artifacts, "score.json"), JSON.stringify({
    schema: 3, track, fixture_revision: 2, valid: false, trusted: false, publishable: false,
    rankable: false, provenance_valid: false, suite_current: false, blocked_by_gate: false,
    invalid_reasons: reasons, invalid: reasons[0] || "", total: null,
    run_id: id, model: modelRoute, arm, thinking_requested: "max",
    ...(agentExit !== undefined ? { agent_exit: agentExit } : {}),
  }));
}
if (kind === "bare") {
  artifactsFor("a");
  process.exit(1);
}
for (const arm of ["a", "b"]) {
  const { id, artifacts } = artifactsFor(arm);
  if (kind === "corrupt") {
    fs.writeFileSync(path.join(artifacts, "score.json"), "{not json\\n");
    continue;
  }
  if (kind === "unknown") {
    writeInvalid(artifacts, id, arm, ["unexpected future failure ARTIFACT-SECRET-UNKNOWN"]);
    continue;
  }
  if (kind === "free-limit") {
    writeInvalid(artifacts, id, arm, ["agent emitted no output tokens"]);
    fs.writeFileSync(path.join(artifacts, "session.json"), JSON.stringify({
      type: "error", timestamp: 1792294417504, sessionID: "session-" + id,
      error: { name: "APIError", data: { message: "Free usage limit reached ARTIFACT-SECRET-LIMIT", statusCode: 429 } },
    }) + "\\n");
    fs.writeFileSync(path.join(artifacts, "session.err"), "Error: free usage limit reached ARTIFACT-SECRET-LIMIT\\n");
    fs.mkdirSync(path.join(artifacts, "executor"), { recursive: true });
    fs.writeFileSync(path.join(artifacts, "executor", "session-export.json"), JSON.stringify({
      info: {
        id, model: { id: bare, providerID: modelRoute.slice(0, modelRoute.indexOf("/")) }, cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        outcome: "error", error: { message: "Free usage limit reached ARTIFACT-SECRET-LIMIT" },
      },
      messages: [],
    }));
    continue;
  }
  if (kind === "timeout") {
    writeInvalid(artifacts, id, arm, ["agent emitted no output tokens"], 124);
    fs.writeFileSync(path.join(artifacts, "session.json"), JSON.stringify({
      type: "error", timestamp: 1792294417504, sessionID: "session-" + id,
      error: { name: "TimeoutError", data: { message: "Request timed out ARTIFACT-SECRET-TIMEOUT" } },
    }) + "\\n");
    fs.writeFileSync(path.join(artifacts, "session.err"), "Error: request timed out ARTIFACT-SECRET-TIMEOUT\\n");
    fs.mkdirSync(path.join(artifacts, "executor"), { recursive: true });
    fs.writeFileSync(path.join(artifacts, "executor", "session-export.json"), JSON.stringify({
      info: {
        id, model: { id: bare, providerID: modelRoute.slice(0, modelRoute.indexOf("/")) }, cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        outcome: "timeout", error: { name: "TimeoutError", message: "Request timed out ARTIFACT-SECRET-TIMEOUT" },
      },
      messages: [],
    }));
    continue;
  }
  fs.writeFileSync(path.join(artifacts, "score.json"), JSON.stringify({
    schema: 3, track, fixture_revision: 2, valid: true, trusted: true, publishable: true,
    rankable: true, provenance_valid: true, suite_current: true, blocked_by_gate: false,
    invalid_reasons: [], total: 90, run_id: id, model: modelRoute, arm, thinking_requested: "max",
    axes: { completion: 1, adversarial: 1, adherence: 1, quality: 1 },
  }));
  fs.writeFileSync(path.join(artifacts, "results.json"), JSON.stringify({ "G.get200": true }) + "\\n");
  fs.mkdirSync(path.join(artifacts, "executor"), { recursive: true });
  fs.writeFileSync(path.join(artifacts, "executor", "session-export.json"), JSON.stringify({
    info: {
      id, model: { id: bare, providerID: modelRoute.slice(0, modelRoute.indexOf("/")) }, cost: 0,
      tokens: { input: 10, output: 20, reasoning: 0, cache: { read: 0, write: 0 } },
      outcome: "completed",
    },
    messages: [],
  }));
}
`;

const WATCH_STUB = `#!/usr/bin/env python3
import json, os
log = os.environ.get("PLAN_STUB_LOG")
if log:
    with open(log, "a", encoding="utf-8") as handle:
        handle.write("watch\\n")
print(json.dumps({"record": {"generated_at": "2027-01-01T01:00:00Z", "models": {}}, "events": []}))
`;

const EXPORT_EVIDENCE_STUB = `#!/usr/bin/env python3
import json, os, sys
log = os.environ.get("PLAN_STUB_LOG")
if log:
    with open(log, "a", encoding="utf-8") as handle:
        handle.write("export\\n")
args = sys.argv[1:]
out = None
for i, a in enumerate(args):
    if a == "--out" and i + 1 < len(args):
        out = args[i + 1]
if out:
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as handle:
        handle.write(json.dumps({"schema": "bench-evidence/1", "revision": 2, "rows": []}) + "\\n")
sys.exit(0)
`;

const EXPORT_SITE_STUB = `#!/usr/bin/env python3
import json, os, runpy, sys
log = os.environ.get("POST_LOG")
if log:
    with open(log, "a", encoding="utf-8") as handle:
        handle.write("export-site\\n")
if os.environ.get("PLAN_REAL_EXPORT") == "1":
    runpy.run_path(os.path.join(os.environ["PLAN_HARNESS_DIR"], "export-site-data-real.py"), run_name="__main__")
    sys.exit(0)
if os.environ.get("PLAN_EXPORT_EMPTY") == "1":
    path = os.path.join(os.environ["PLAN_REPO"], "docs", "assets", "data", "benchmark.json")
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(json.dumps({"schema": 1, "models": [], "history": {"models": []}}) + "\\n")
sys.exit(0)
`;

const POST_STUB = (name: string) => `#!/usr/bin/env bash
printf '%s\\n' ${name} >> "$POST_LOG"
`;

function cost(kind: "paid" | "free") {
  return kind === "free"
    ? { text: { input: { price: 0, cache: { read: 0, write: 0 } }, output: { price: 0 } } }
    : { text: { input: { price: 1, cache: { read: 0, write: 0 } }, output: { price: 2 } } };
}

type CronFixture = {
  root: string; repo: string; origin: string; home: string; runs: string; days: string;
  pricing: string; catalog: string; served: string; routes: string; quota: string;
  opencodeConfig: string; probe: string; batch: string; batchLog: string; notifySink: string;
  meminfo: string; postLog: string; initial: string; initialBenchmark: string;
};

function git(args: string[], cwd: string, home: string): string {
  const r = spawnSync("git", args, {
    cwd,
    env: { PATH: "/usr/bin:/bin", HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function makeCronFixture(): CronFixture {
  const root = mkdtempSync(join(tmpdir(), "model-fault-"));
  roots.push(root);
  const repo = join(root, "repo");
  const origin = join(root, "origin.git");
  const home = join(root, "home");
  const runs = join(root, "runs");
  const days = join(root, "reports/daily");
  const batchLog = join(root, "batch-calls.jsonl");
  const sink = join(root, "notify-sink.txt");
  const meminfo = join(root, "meminfo");
  const postLog = join(root, "post.log");
  for (const dir of [join(repo, "harness/model-guide"), join(repo, "docs/assets/data"), home, runs, days])
    mkdirSync(dir, { recursive: true });
  writeFileSync(meminfo, "MemTotal: 16384000 kB\nMemAvailable: 16000000 kB\n");
  writeFileSync(batchLog, "");
  writeFileSync(sink, "");
  writeFileSync(postLog, "");
  writeFileSync(join(repo, "docs/index.html"), "<html></html>\n");
  writeFileSync(join(repo, "docs/assets/data/benchmark.json"), GOOD_BENCHMARK);
  writeFileSync(join(repo, "docs/assets/data/evidence.json"), JSON.stringify({ schema: "bench-evidence/1", revision: 1, rows: [] }) + "\n");

  for (const name of ["cron-daily.sh", "opencode-host.sh", "ark-provider.sh", "model-guide/leak-check.ts", "check-kept.py", "keep_published.py", "export-site-data.py"])
    copyFileSync(join(HARNESS, name), join(repo, "harness", name));
  copyFileSync(join(HARNESS, "export-site-data.py"), join(repo, "harness/export-site-data-real.py"));
  mkdirSync(join(repo, "harness/tests"), { recursive: true });
  copyFileSync(join(HARNESS, "tests/criteria.ts"), join(repo, "harness/tests/criteria.ts"));
  for (const name of ["daily-pick.ts", "provider-readiness.ts", "provider-capabilities.ts", "go-cost.ts", "candidate-contract.ts", "package.json", "toolchain.sh", "go-catalog.ts", "provenance.ts"])
    symlinkSync(join(HARNESS, name), join(repo, "harness", name));
  symlinkSync(join(HARNESS, "node_modules"), join(repo, "harness/node_modules"));
  script(join(repo, "harness/route-preflight.sh"), "#!/usr/bin/env bash\nexit 0\n");
  script(join(repo, "harness/watch-catalog.py"), WATCH_STUB);
  script(join(repo, "harness/export-evidence.py"), EXPORT_EVIDENCE_STUB);
  writeFileSync(join(repo, "harness/export-site-data.py"), EXPORT_SITE_STUB, { mode: 0o755 });
  script(join(repo, "harness/rescore-doctor.sh"), POST_STUB("rescore"));
  script(join(repo, "harness/recost.sh"), POST_STUB("recost"));
  script(join(repo, "harness/cleanup.sh"), POST_STUB("cleanup"));

  const pricingObject = {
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
  };
  const pricing = join(root, "pricing.json");
  writeFileSync(pricing, JSON.stringify(pricingObject));
  writeFileSync(join(repo, "harness/go-pricing.json"), JSON.stringify(pricingObject));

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
    allowedRoutes: [
      "opencode-go/go-model-a",
      "opencode/mimo-v2.6-flash-free",
      "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
    ],
    routeToPlan: {
      "opencode-go/": "opencode-go",
      "opencode/mimo-v2.6-flash-free": "opencode-free-mimo",
      "minimax-cn-coding-plan/": "minimax-cn-coding-plan",
    },
    planSources: {
      "opencode-go": "quota",
      "opencode-free-mimo": "free",
      "minimax-cn-coding-plan": "quota",
    },
    rules: { "opencode-go": { thresholds: { "5h": 95, weekly: 100 } }, default: { thresholds: { "5h": 70 } } },
  }));

  const quota = join(root, "quota.json");
  writeFileSync(quota, JSON.stringify({
    "opencode-go": { state: "GO", windows: { "5h": { percent: 1 }, weekly: { percent: 10 } } },
    "opencode-free-mimo": { state: "GO", windows: {}, reason: "free, rate-limited" },
    "minimax-cn-coding-plan": { state: "GO", windows: { "5h": { percent: 1 }, weekly: { percent: 10 } } },
  }));

  const batch = join(root, "batch.cjs");
  script(batch, BATCH_STUB);
  const notify = join(root, "notify.sh");
  script(notify, `#!/usr/bin/env bash\nprintf '%s\\n' "$1" >> ${JSON.stringify(sink)}\n`);
  script(join(root, "bin/opencode"), "#!/usr/bin/env bash\nexit 0\n");

  git(["init", "-q", "-b", "main", repo], root, home);
  git(["init", "-q", "--bare", "-b", "main", origin], root, home);
  git(["config", "user.email", "fault@example.invalid"], repo, home);
  git(["config", "user.name", "Fault Test"], repo, home);
  git(["remote", "add", "origin", origin], repo, home);
  git(["add", "docs", "harness"], repo, home);
  git(["commit", "-q", "-m", "initial"], repo, home);
  git(["push", "-q", "origin", "main"], repo, home);

  const opencodeConfig = join(root, "opencode.json");
  writeFileSync(opencodeConfig, JSON.stringify({
    providers: {
      "minimax-cn-coding-plan": { settings: { apiKey: "NOT-A-REAL-KEY" } },
      openkodo: {
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: "https://api.openkodo.invalid/v1", apiKey: "NOT-A-REAL-KEY" },
      },
    },
  }));
  const probe = join(root, "provider-probe.cjs");
  script(probe, `#!/usr/bin/env node
const provider = process.argv[2];
const ready = new Set(["minimax-cn-coding-plan", "openkodo"]);
process.stdout.write(JSON.stringify(ready.has(provider)
  ? { provider, present: true, type: "key", expires: 4102444800000 }
  : { provider, present: false, reason: "missing-entry" }) + "\\n");
`);

  return {
    root, repo, origin, home, runs, days, pricing, catalog, served, routes, quota,
    opencodeConfig, probe, batch, batchLog, notifySink: sink, meminfo, postLog,
    initial: git(["rev-parse", "HEAD"], repo, home),
    initialBenchmark: readFileSync(join(repo, "docs/assets/data/benchmark.json"), "utf8"),
  };
}

function runCron(f: CronFixture, opts: { args?: string[]; env?: Record<string, string> } = {}) {
  const env: Record<string, string> = {
    PATH: `${join(f.root, "bin")}:${dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: f.home, TMPDIR: f.root, TSX_DISABLE_CACHE: "1", _BENCH_ENV_LOADED: "1", VITEST: "1",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
    BENCH_RUNS_ROOT: f.runs, BENCH_PRICING_PATH: f.pricing, BENCH_DAILY_DIR: f.days,
    BENCH_DAILY_DATE: DATE, BENCH_DAILY_CATALOG: f.catalog, BENCH_DAILY_SERVED: f.served,
    BENCH_DAILY_BATCH: f.batch, BENCH_DAILY_POST: "1",
    BENCH_DAILY_PUBLISH: "1", BENCH_DAILY_LOCK: join(f.root, "plan.lock"),
    BENCH_DAILY_NOTIFY_CMD: join(f.root, "notify.sh"),
    BENCH_DAILY_ROUTES_CONFIG: f.routes,
    BENCH_DAILY_OPENCODE_CONFIG: f.opencodeConfig,
    BENCH_DAILY_PROVIDER_PROBE_CMD: f.probe,
    BENCH_DAILY_PLAN_STATUS_CMD: join(f.root, "plan-status.sh"),
    BENCH_DAILY_QUOTA_CMD: join(f.root, "quota.cjs"),
    BENCH_DAILY_CHECK_NOW: "2027-01-01T09:00:00+07:00",
    BENCH_DAILY_PLAN_MODE: "1",
    BENCH_DAILY_NOW: "02:00",
    BENCH_MEMINFO: f.meminfo,
    PLAN_BATCH_LOG: f.batchLog,
    PLAN_STUB_LOG: join(f.root, "stub-calls.txt"),
    POST_LOG: f.postLog,
    PLAN_REPO: f.repo,
    PLAN_HARNESS_DIR: join(f.repo, "harness"),
    STUB_DOCS_DIR: join(f.repo, "docs"),
    ...opts.env,
  };
  script(join(f.root, "plan-status.sh"), `#!/usr/bin/env bash\ncat ${JSON.stringify(f.quota)}\n`);
  script(join(f.root, "quota.cjs"), `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({usage:{windows:{weekly:{usedPercent:95},monthly:{usedPercent:10}}}}));\n`);
  const r = spawnSync("bash", [join(f.repo, "harness/cron-daily.sh"), ...(opts.args ?? [])], {
    cwd: f.repo, env, encoding: "utf8", timeout: 90_000, maxBuffer: 8 * 1024 * 1024,
  });
  return r;
}

function batchCalls(f: CronFixture) {
  return readFileSync(f.batchLog, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { track: string; model: string; plan: string });
}

function lines(r: { stdout: string; stderr: string }, prefix: string) {
  return `${r.stdout}\n${r.stderr}`.split(/\r?\n/).filter((line) => line.startsWith(prefix));
}

function notices(f: CronFixture): string[] {
  return readFileSync(f.notifySink, "utf8").split("\n").filter(Boolean);
}

function dayRuns(f: CronFixture, route: string): string[] {
  const r = spawnSync(join(HARNESS, "node_modules/.bin/tsx"), [
    join(HARNESS, "daily-pick.ts"), "--day-runs", route, "--week", "2026w53",
    "--runs-root", f.runs, "--pricing", f.pricing,
  ], {
    cwd: HARNESS,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: f.home, TSX_DISABLE_CACHE: "1" },
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`day-runs: ${r.stderr}`);
  return JSON.parse(r.stdout) as string[];
}

function writeRoutes(f: CronFixture, extra: { allowed: string[]; routeToPlan: Record<string, string>; planSources: Record<string, string> }, quotaExtra: Record<string, unknown>) {
  writeFileSync(f.routes, JSON.stringify({
    allowedRoutes: extra.allowed,
    routeToPlan: extra.routeToPlan,
    planSources: extra.planSources,
    rules: { "opencode-go": { thresholds: { "5h": 95, weekly: 100 } }, default: { thresholds: { "5h": 70 } } },
  }));
  writeFileSync(f.quota, JSON.stringify({
    "opencode-go": { state: "GO", windows: { "5h": { percent: 1 }, weekly: { percent: 10 } } },
    "opencode-free-mimo": { state: "GO", windows: {}, reason: "free, rate-limited" },
    "minimax-cn-coding-plan": { state: "GO", windows: { "5h": { percent: 1 }, weekly: { percent: 10 } } },
    ...quotaExtra,
  }));
}

describe("daily model faults", () => {
  it("records a free model limit on its route and plan, then runs the next eligible route with MAX_MODELS=1", () => {
    const f = makeCronFixture();
    const r = runCron(f, { env: {
      BENCH_DAILY_MAX_MODELS: "1",
      PLAN_FAULT_ROUTE: "opencode/mimo-v2.6-flash-free",
      PLAN_FAULT_KIND: "free-limit",
    } });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    const calls = batchCalls(f);
    expect(calls.map((call) => `${call.track}:${call.model}:${call.plan}`)).toEqual([
      "build:opencode/mimo-v2.6-flash-free:opencode-free-mimo",
      "bugfix:opencode/mimo-v2.6-flash-free:opencode-free-mimo",
      "tests:opencode/mimo-v2.6-flash-free:opencode-free-mimo",
      "change:opencode/mimo-v2.6-flash-free:opencode-free-mimo",
      "build:minimax-cn-coding-plan/MiniMax-M3.1-Flash:minimax-cn-coding-plan",
      "bugfix:minimax-cn-coding-plan/MiniMax-M3.1-Flash:minimax-cn-coding-plan",
      "tests:minimax-cn-coding-plan/MiniMax-M3.1-Flash:minimax-cn-coding-plan",
      "change:minimax-cn-coding-plan/MiniMax-M3.1-Flash:minimax-cn-coding-plan",
    ]);
    expect(lines(r, "DAILY FAIL model: ").filter((line) => line.includes("mimo-v2.6-flash-free")).length).toBe(1);
    expect(lines(r, "DAILY FAULT ")).toEqual([
      "DAILY FAULT route=opencode/mimo-v2.6-flash-free plan=opencode-free-mimo model=mimo-v2.6-flash-free reason=free limit",
    ]);
    expect(lines(r, "DAILY PUBLISH ").filter((line) => line !== "DAILY PUBLISH none").length, r.stdout).toBe(1);
    expect(`${r.stdout}\n${r.stderr}`).not.toContain("ARTIFACT-SECRET");
    const record = JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8")) as {
      faults?: Array<Record<string, unknown>>;
      models?: Array<Record<string, unknown>>;
      run_ids?: string[];
      route?: string;
      plan?: string;
    };
    expect(record.faults).toEqual([
      expect.objectContaining({
        model: "mimo-v2.6-flash-free",
        route: "opencode/mimo-v2.6-flash-free",
        plan: "opencode-free-mimo",
        reason: "free limit",
      }),
    ]);
    expect(JSON.stringify(record)).not.toContain("ARTIFACT-SECRET");
    expect((record.models ?? []).map((entry) => entry.model)).toEqual(["MiniMax-M3.1-Flash"]);
    expect((record.models ?? [])[0]).toMatchObject({
      route: "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
      plan: "minimax-cn-coding-plan",
    });
    const faultIds = dayRuns(f, "opencode/mimo-v2.6-flash-free");
    expect(faultIds).toEqual([
      "a-mimo-v2-6-flash-free-opencode-free-mimo-2026w53-r1",
      "b-mimo-v2-6-flash-free-opencode-free-mimo-2026w53-r1",
    ]);
    expect(record.faults?.[0]?.run_ids).toEqual(faultIds);
    expect((record.run_ids ?? []).slice().sort()).toEqual([
      "a-MiniMax-M3-1-Flash-minimax-cn-coding-plan-2026w53-r1",
      "a-mimo-v2-6-flash-free-opencode-free-mimo-2026w53-r1",
      "b-MiniMax-M3-1-Flash-minimax-cn-coding-plan-2026w53-r1",
      "b-mimo-v2-6-flash-free-opencode-free-mimo-2026w53-r1",
    ].sort());
    const sent = notices(f);
    expect(sent.filter((line) => line.includes("FAIL") && line.includes("mimo-v2.6-flash-free"))).toHaveLength(1);
    expect(sent.filter((line) => line.includes("PUBLISH") && line.includes("MiniMax-M3.1-Flash"))).toHaveLength(1);
    expect(sent.find((line) => line.includes("PUBLISH"))).toContain("rows=2");
    expect(readFileSync(f.postLog, "utf8").trim().split("\n")).toEqual(["rescore", "rescore", "recost", "export-site", "cleanup"]);
    const subject = git(["log", "-1", "--format=%s", "origin/main"], f.repo, f.home);
    expect(subject).toMatch(/^Publish daily 2027-01-01 plan results: MiniMax-M3\.1-Flash on minimax-cn-coding-plan \(widen\)\.$/);
  }, 120_000);

  it("records a timeout response as a model fault without logging artifact text", () => {
    const f = makeCronFixture();
    const r = runCron(f, { env: {
      BENCH_DAILY_MAX_MODELS: "1",
      PLAN_FAULT_ROUTE: "opencode/mimo-v2.6-flash-free",
      PLAN_FAULT_KIND: "timeout",
    } });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(batchCalls(f)).toHaveLength(8);
    const record = JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8")) as {
      faults?: Array<Record<string, unknown>>;
      models?: Array<Record<string, unknown>>;
    };
    expect(record.faults).toEqual([
      expect.objectContaining({
        route: "opencode/mimo-v2.6-flash-free",
        plan: "opencode-free-mimo",
        reason: "timeout",
      }),
    ]);
    expect(JSON.stringify(record)).not.toContain("ARTIFACT-SECRET");
    expect(`${r.stdout}\n${r.stderr}`).not.toContain("ARTIFACT-SECRET");
    expect((record.models ?? []).map((entry) => entry.model)).toEqual(["MiniMax-M3.1-Flash"]);
  }, 120_000);

  it("resets the fault and harness flags between model iterations", () => {
    const f = makeCronFixture();
    const r = runCron(f, { env: {
      BENCH_DAILY_MAX_MODELS: "1",
      PLAN_FAULT_ROUTE: "opencode/mimo-v2.6-flash-free",
      PLAN_FAULT_KIND: "free-limit",
      PLAN_HARNESS_FAIL: "1",
      PLAN_HARNESS_FAIL_ROUTE: "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
    } });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(1);
    expect(batchCalls(f).map((call) => `${call.track}:${call.model}`)).toEqual([
      "build:opencode/mimo-v2.6-flash-free",
      "bugfix:opencode/mimo-v2.6-flash-free",
      "tests:opencode/mimo-v2.6-flash-free",
      "change:opencode/mimo-v2.6-flash-free",
      "build:minimax-cn-coding-plan/MiniMax-M3.1-Flash",
    ]);
    const record = JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8")) as {
      faults?: Array<Record<string, unknown>>;
      models?: Array<Record<string, unknown>>;
    };
    expect(record.faults).toEqual([
      expect.objectContaining({ route: "opencode/mimo-v2.6-flash-free", reason: "free limit" }),
    ]);
    expect(record.models ?? []).toEqual([]);
    expect(notices(f).filter((line) => line.includes("FAIL"))).toHaveLength(2);
    expect(notices(f).filter((line) => line.includes("PUBLISH"))).toEqual([]);
  }, 120_000);

  it("does not repeat a route faulted earlier the same day", () => {
    const f = makeCronFixture();
    const env = {
      BENCH_DAILY_MAX_MODELS: "1",
      PLAN_FAULT_ROUTE: "opencode/mimo-v2.6-flash-free",
      PLAN_FAULT_KIND: "free-limit",
    };
    const first = runCron(f, { env });
    expect(first.status, `${first.stdout}\n${first.stderr}`).toBe(0);
    expect(batchCalls(f)).toHaveLength(8);
    const second = runCron(f, { env: { ...env, BENCH_DAILY_PUBLISH: "0" } });
    expect(second.status, `${second.stdout}\n${second.stderr}`).toBe(3);
    expect(batchCalls(f)).toHaveLength(8);
    expect(lines(second, "DAILY PLAN wait plan=opencode-go reason=go-guard")).toHaveLength(1);
  }, 120_000);

  it("honors an initial record faulted route exclusion on resume", () => {
    const f = makeCronFixture();
    writeFileSync(join(f.days, `${DATE}.json`), JSON.stringify({
      schema: 1,
      date: DATE,
      week: "2026w53",
      model: "mimo-v2.6-flash-free",
      reason: "widen",
      route: "opencode/mimo-v2.6-flash-free",
      plan: "opencode-free-mimo",
      run_ids: [],
      runner_exit: null,
      go_guard_stop: null,
      models: [],
      faults: [{
        model: "mimo-v2.6-flash-free",
        route: "opencode/mimo-v2.6-flash-free",
        plan: "opencode-free-mimo",
        reason: "free limit",
        run_ids: [],
        runner_exit: 1,
      }],
    }, null, 2) + "\n");
    const r = runCron(f, { env: { BENCH_DAILY_MAX_MODELS: "1" } });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    const calls = batchCalls(f);
    expect(calls.map((call) => `${call.track}:${call.model}:${call.plan}`)).toEqual([
      "build:minimax-cn-coding-plan/MiniMax-M3.1-Flash:minimax-cn-coding-plan",
      "bugfix:minimax-cn-coding-plan/MiniMax-M3.1-Flash:minimax-cn-coding-plan",
      "tests:minimax-cn-coding-plan/MiniMax-M3.1-Flash:minimax-cn-coding-plan",
      "change:minimax-cn-coding-plan/MiniMax-M3.1-Flash:minimax-cn-coding-plan",
    ]);
    const record = JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8")) as {
      faults?: Array<Record<string, unknown>>;
      models?: Array<Record<string, unknown>>;
    };
    expect(record.faults).toHaveLength(1);
    expect(record.faults?.[0]).toMatchObject({ route: "opencode/mimo-v2.6-flash-free", reason: "free limit" });
    expect((record.models ?? []).map((entry) => entry.model)).toEqual(["MiniMax-M3.1-Flash"]);
  }, 120_000);

  it("keeps the same model on another plan separate after a route fault", () => {
    const f = makeCronFixture();
    writeRoutes(f, {
      allowed: [
        "opencode-go/go-model-a",
        "opencode/mimo-v2.6-flash-free",
        "openkodo/mimo-v2.6-flash-free",
        "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
      ],
      routeToPlan: {
        "opencode-go/": "opencode-go",
        "opencode/mimo-v2.6-flash-free": "opencode-free-mimo",
        "openkodo/": "openkodo",
        "minimax-cn-coding-plan/": "minimax-cn-coding-plan",
      },
      planSources: {
        "opencode-go": "quota",
        "opencode-free-mimo": "free",
        "openkodo": "openkodo-usage",
        "minimax-cn-coding-plan": "quota",
      },
    }, { openkodo: { state: "GO" } });
    const r = runCron(f, { env: {
      BENCH_DAILY_MAX_MODELS: "1",
      PLAN_FAULT_ROUTE: "opencode/mimo-v2.6-flash-free",
      PLAN_FAULT_KIND: "free-limit",
    } });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    const calls = batchCalls(f);
    expect(calls.map((call) => `${call.track}:${call.model}:${call.plan}`)).toEqual([
      "build:opencode/mimo-v2.6-flash-free:opencode-free-mimo",
      "bugfix:opencode/mimo-v2.6-flash-free:opencode-free-mimo",
      "tests:opencode/mimo-v2.6-flash-free:opencode-free-mimo",
      "change:opencode/mimo-v2.6-flash-free:opencode-free-mimo",
      "build:openkodo/mimo-v2.6-flash-free:openkodo",
      "bugfix:openkodo/mimo-v2.6-flash-free:openkodo",
      "tests:openkodo/mimo-v2.6-flash-free:openkodo",
      "change:openkodo/mimo-v2.6-flash-free:openkodo",
    ]);
    const record = JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8")) as {
      faults?: Array<Record<string, unknown>>;
      models?: Array<Record<string, unknown>>;
    };
    expect(record.faults).toEqual([
      expect.objectContaining({
        model: "mimo-v2.6-flash-free",
        route: "opencode/mimo-v2.6-flash-free",
        plan: "opencode-free-mimo",
        reason: "free limit",
      }),
    ]);
    expect(record.models).toEqual([
      expect.objectContaining({
        model: "mimo-v2.6-flash-free",
        route: "openkodo/mimo-v2.6-flash-free",
        plan: "openkodo",
      }),
    ]);
    const subject = git(["log", "-1", "--format=%s", "origin/main"], f.repo, f.home);
    expect(subject).toMatch(/^Publish daily 2027-01-01 plan results: mimo-v2\.6-flash-free on openkodo \(widen\)\.$/);
  }, 120_000);

  it("does not label a harness self-check failure as a model fault and protects the published benchmark", () => {
    const f = makeCronFixture();
    const r = runCron(f, { env: { PLAN_HARNESS_FAIL: "1", PLAN_EXPORT_EMPTY: "1" } });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(1);
    expect(lines(r, "DAILY FAIL model: ")).toEqual([]);
    expect(batchCalls(f).length).toBe(1);
    const record = JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8")) as {
      faults?: unknown[]; runner_exit?: number;
    };
    expect(record.faults ?? []).toEqual([]);
    expect(record.runner_exit).toBe(3);
    expect(notices(f).filter((line) => line.includes("FAIL"))).toHaveLength(1);
    expect(notices(f).filter((line) => line.includes("PUBLISH"))).toEqual([]);
    expect(readFileSync(join(f.repo, "docs/assets/data/benchmark.json"), "utf8")).toBe(f.initialBenchmark);
    expect(readFileSync(f.postLog, "utf8").trim().split("\n").filter(Boolean)).toEqual(["rescore"]);
    expect(git(["rev-parse", "origin/main"], f.repo, f.home)).toBe(f.initial);
  }, 120_000);

  it("fails closed as harness for corrupt score JSON, unknown reasons, and bare provenance", () => {
    for (const kind of ["corrupt", "unknown", "bare"]) {
      const f = makeCronFixture();
      const r = runCron(f, { env: {
        BENCH_DAILY_MAX_MODELS: "1",
        PLAN_FAULT_ROUTE: "opencode/mimo-v2.6-flash-free",
        PLAN_FAULT_KIND: kind,
      } });
      expect(r.status, `${kind}: ${r.stdout}\n${r.stderr}`).toBe(1);
      expect(lines(r, "DAILY FAIL model: "), kind).toEqual([]);
      expect(batchCalls(f).map((call) => call.model), kind)
        .toEqual(Array(kind === "bare" ? 1 : 4).fill("opencode/mimo-v2.6-flash-free"));
      const record = JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8")) as { faults?: unknown[] };
      expect(record.faults ?? [], kind).toEqual([]);
      expect(`${r.stdout}\n${r.stderr}`, kind).not.toContain("ARTIFACT-SECRET");
      expect(readFileSync(join(f.repo, "docs/assets/data/benchmark.json"), "utf8"), kind).toBe(f.initialBenchmark);
      expect(notices(f).filter((line) => line.includes("PUBLISH")), kind).toEqual([]);
    }
  }, 180_000);

  it("restores the good benchmark and history when an export writes an empty document", () => {
    const f = makeCronFixture();
    const r = runCron(f, { env: { BENCH_DAILY_MAX_MODELS: "1", PLAN_EXPORT_EMPTY: "1" } });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(1);
    expect(`${r.stdout}\n${r.stderr}`).toContain("DAILY FAIL site:");
    expect(readFileSync(join(f.repo, "docs/assets/data/benchmark.json"), "utf8")).toBe(f.initialBenchmark);
    const doc = JSON.parse(readFileSync(join(f.repo, "docs/assets/data/benchmark.json"), "utf8")) as {
      models: Array<{ id: string }>; history: { models: Array<{ id: string }> };
    };
    expect(doc.models.map((row) => row.id)).toContain("kept-model");
    expect(doc.history.models.map((row) => row.id)).toContain("kept-history");
    expect(git(["rev-parse", "origin/main"], f.repo, f.home)).toBe(f.initial);
  }, 120_000);

  it("lets keep-published restore history during a real export result", () => {
    const f = makeCronFixture();
    symlinkSync(f.runs, join(f.repo, "runs"));
    const r = runCron(f, { env: {
      BENCH_DAILY_MAX_MODELS: "1",
      PLAN_REAL_EXPORT: "1",
    } });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(`${r.stdout}\n${r.stderr}`).not.toContain("DAILY FAIL site:");
    const doc = JSON.parse(readFileSync(join(f.repo, "docs/assets/data/benchmark.json"), "utf8")) as {
      models: Array<{ id: string }>; history: { models: Array<{ id: string }> };
    };
    expect(doc.history.models.map((row) => row.id)).toContain("kept-history");
    expect(doc.models.map((row) => row.id)).toContain("kept-model");
    expect(doc.models.map((row) => row.id)).toContain("opencode-free-mimo/mimo-v2.6-flash-free");
    expect(readFileSync(f.postLog, "utf8").trim().split("\n")).toContain("export-site");
  }, 120_000);
});
