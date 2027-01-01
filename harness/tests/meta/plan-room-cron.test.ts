import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";

const HARNESS = resolve(import.meta.dirname, "../..");
const DATE = "2027-01-01";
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
const log = process.env.PLAN_BATCH_LOG;
if (log) fs.appendFileSync(log, JSON.stringify({ track: process.env.BENCH_TRACK, model, plan, args }) + "\\n");
const dry = args.includes("--dry-run");
if (dry) { console.log("DRY-RUN START " + model); process.exit(0); }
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

const WATCH_STUB = `#!/usr/bin/env python3
import json, os
log = os.environ.get("PLAN_STUB_LOG")
if log:
    with open(log, "a", encoding="utf-8") as handle:
        handle.write("watch\\n")
print(json.dumps({"record": {"generated_at": "2027-01-01T01:00:00Z", "models": {}}, "events": []}))
`;

const EXPORT_STUB = `#!/usr/bin/env python3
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

function cost(kind: "paid" | "free") {
  return kind === "free"
    ? { text: { input: { price: 0, cache: { read: 0, write: 0 } }, output: { price: 0 } } }
    : { text: { input: { price: 1, cache: { read: 0, write: 0 } }, output: { price: 2 } } };
}

type CronFixture = {
  root: string;
  repo: string;
  origin: string;
  home: string;
  runs: string;
  days: string;
  pricing: string;
  catalog: string;
  served: string;
  routes: string;
  quota: string;
  opencodeConfig: string;
  probe: string;
  batch: string;
  batchLog: string;
  notifySink: string;
  meminfo: string;
  initial: string;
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
  const root = mkdtempSync(join(tmpdir(), "plan-cron-"));
  roots.push(root);
  const repo = join(root, "repo");
  const origin = join(root, "origin.git");
  const home = join(root, "home");
  const runs = join(root, "runs");
  const days = join(root, "reports/daily");
  const batchLog = join(root, "batch-calls.jsonl");
  const sink = join(root, "notify-sink.txt");
  const meminfo = join(root, "meminfo");
  for (const dir of [join(repo, "harness/model-guide"), join(repo, "docs/assets/data"), home, runs, days])
    mkdirSync(dir, { recursive: true });
  writeFileSync(meminfo, "MemTotal: 16384000 kB\nMemAvailable: 16000000 kB\n");
  writeFileSync(batchLog, "");
  writeFileSync(sink, "");
  writeFileSync(join(repo, "docs/index.html"), "<html></html>\n");
  writeFileSync(join(repo, "docs/assets/data/benchmark.json"), JSON.stringify({ schema: 1, models: [], history: { models: [] } }) + "\n");
  writeFileSync(join(repo, "docs/assets/data/evidence.json"), JSON.stringify({ schema: "bench-evidence/1", revision: 1, rows: [] }) + "\n");

  for (const name of ["cron-daily.sh", "opencode-host.sh", "ark-provider.sh", "model-guide/leak-check.ts", "check-kept.py", "keep_published.py"])
    copyFileSync(join(HARNESS, name), join(repo, "harness", name));
  for (const name of ["daily-pick.ts", "provider-readiness.ts", "provider-capabilities.ts", "go-cost.ts", "candidate-contract.ts", "package.json", "toolchain.sh", "go-catalog.ts"])
    symlinkSync(join(HARNESS, name), join(repo, "harness", name));
  symlinkSync(join(HARNESS, "node_modules"), join(repo, "harness/node_modules"));
  script(join(repo, "harness/route-preflight.sh"), "#!/usr/bin/env bash\nexit 0\n");
  script(join(repo, "harness/watch-catalog.py"), WATCH_STUB);
  script(join(repo, "harness/export-evidence.py"), EXPORT_STUB);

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
    allowedRoutes: ["opencode-go/go-model-a", "opencode/mimo-v2.6-flash-free"],
    routeToPlan: {
      "opencode-go/": "opencode-go",
      "opencode/mimo-v2.6-flash-free": "opencode-free-mimo",
    },
    planSources: {
      "opencode-go": "quota",
      "opencode-free-mimo": "free",
    },
    rules: { "opencode-go": { thresholds: { "5h": 95, weekly: 100 } }, default: { thresholds: { "5h": 70 } } },
  }));

  const quota = join(root, "quota.json");
  writeFileSync(quota, JSON.stringify({
    "opencode-go": { state: "GO", windows: { "5h": { percent: 1 }, weekly: { percent: 10 } } },
    "opencode-free-mimo": { state: "GO", windows: {}, reason: "free, rate-limited" },
  }));

  const batch = join(root, "batch.cjs");
  script(batch, BATCH_STUB);
  const notify = join(root, "notify.sh");
  script(notify, `#!/usr/bin/env bash\nprintf '%s\\n' "$1" >> ${JSON.stringify(sink)}\n`);
  script(join(root, "bin/opencode"), "#!/usr/bin/env bash\nexit 0\n");

  git(["init", "-q", "-b", "main", repo], root, home);
  git(["init", "-q", "--bare", "-b", "main", origin], root, home);
  git(["config", "user.email", "plan@example.invalid"], repo, home);
  git(["config", "user.name", "Plan Test"], repo, home);
  git(["remote", "add", "origin", origin], repo, home);
  git(["add", "docs", "harness"], repo, home);
  git(["commit", "-q", "-m", "initial"], repo, home);
  git(["push", "-q", "origin", "main"], repo, home);

  const opencodeConfig = join(root, "opencode.json");
  writeFileSync(opencodeConfig, JSON.stringify({
    providers: {
      openkodo: {
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: "NOT-A-REAL-KEY" },
        discovery: { format: "openrouter" },
      },
      "kimi-code-plan-cn": { settings: { apiKey: "NOT-A-REAL-KEY" } },
    },
  }));
  const probe = join(root, "provider-probe.cjs");
  script(probe, `#!/usr/bin/env node
const provider = process.argv[2];
const ready = new Set(["minimax-cn-coding-plan", "openai"]);
process.stdout.write(JSON.stringify(ready.has(provider)
  ? { provider, present: true, type: provider === "openai" ? "oauth" : "key", expires: 4102444800000 }
  : { provider, present: false, reason: "missing-entry" }) + "\\n");
`);

  return {
    root, repo, origin, home, runs, days, pricing, catalog, served, routes, quota,
    opencodeConfig, probe, batch, batchLog, notifySink: sink, meminfo,
    initial: git(["rev-parse", "HEAD"], repo, home),
  };
}

function runCron(f: CronFixture, opts: { args?: string[]; env?: Record<string, string> } = {}) {
  const env: Record<string, string> = {
    PATH: `${join(f.root, "bin")}:${dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: f.home, TMPDIR: f.root, TSX_DISABLE_CACHE: "1", _BENCH_ENV_LOADED: "1", VITEST: "1",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
    BENCH_RUNS_ROOT: f.runs, BENCH_PRICING_PATH: f.pricing, BENCH_DAILY_DIR: f.days,
    BENCH_DAILY_DATE: DATE, BENCH_DAILY_LOCAL_DATE: DATE, BENCH_DAILY_NOW: "09:00",
    BENCH_DAILY_CATALOG: f.catalog, BENCH_DAILY_SERVED: f.served,
    BENCH_DAILY_BATCH: f.batch, BENCH_DAILY_POST: "0",
    BENCH_DAILY_PUBLISH: "1", BENCH_DAILY_LOCK: join(f.root, "plan.lock"),
    BENCH_DAILY_NOTIFY_CMD: join(f.root, "notify.sh"),
    BENCH_DAILY_ROUTES_CONFIG: f.routes,
    BENCH_DAILY_OPENCODE_CONFIG: f.opencodeConfig,
    BENCH_DAILY_PROVIDER_PROBE_CMD: f.probe,
    BENCH_DAILY_PLAN_STATUS_CMD: join(f.root, "plan-status.sh"),
    BENCH_DAILY_QUOTA_CMD: join(f.root, "quota.cjs"),
    BENCH_DAILY_CHECK_NOW: "2027-01-01T09:00:00+07:00",
    BENCH_DAILY_PLAN_MODE: "1",
    BENCH_MEMINFO: f.meminfo,
    PLAN_BATCH_LOG: f.batchLog,
    PLAN_STUB_LOG: join(f.root, "stub-calls.txt"),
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

function lines(r: { stdout: string }, prefix: string) {
  return r.stdout.split(/\r?\n/).filter((line) => line.startsWith(prefix));
}

describe("cron daily plan room", () => {
  it("waits on OpenCode Go and runs the next route on another plan in the same night", () => {
    const f = makeCronFixture();
    const r = runCron(f, { env: { BENCH_DAILY_MAX_MODELS: "1" } });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(lines(r, "DAILY PLAN wait")).toEqual(["DAILY PLAN wait plan=opencode-go reason=go-guard"]);
    const calls = batchCalls(f);
    expect(calls.map((call) => `${call.track}:${call.model}:${call.plan}`)).toEqual([
      "build:opencode/mimo-v2.6-flash-free:opencode-free-mimo",
      "bugfix:opencode/mimo-v2.6-flash-free:opencode-free-mimo",
      "tests:opencode/mimo-v2.6-flash-free:opencode-free-mimo",
      "change:opencode/mimo-v2.6-flash-free:opencode-free-mimo",
    ]);
    expect(lines(r, "DAILY PUBLISH ").length, r.stdout).toBe(1);
    const record = JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8")) as Record<string, unknown>;
    expect(record.model).toBe("mimo-v2.6-flash-free");
    expect(record.route).toBe("opencode/mimo-v2.6-flash-free");
    expect(record.plan).toBe("opencode-free-mimo");
    expect(lines(r, "DAILY PUSH ").length).toBe(1);
    const subject = git(["log", "-1", "--format=%s", "origin"], f.repo, f.home);
    expect(subject).toMatch(/^Publish daily 2027-01-01 plan results: mimo-v2\.6-flash-free on opencode-free-mimo \(widen\)\.$/);
  }, 120_000);

  it("skips with no plan has room only when every due route has no room", () => {
    const f = makeCronFixture();
    writeFileSync(f.quota, JSON.stringify({
      "opencode-go": { state: "GO", windows: { "5h": { percent: 1 }, weekly: { percent: 10 } } },
      "opencode-free-mimo": { state: "WAIT", windows: {}, reason: "weekly pace" },
    }));
    const r = runCron(f);
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(lines(r, "DAILY SKIP no plan has room")).toEqual(["DAILY SKIP no plan has room"]);
    expect(batchCalls(f)).toEqual([]);
    const record = JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8")) as Record<string, unknown>;
    expect(record.reason).toBe("no plan has room");
  }, 120_000);

  it("runs the next route on another plan when the Go plan waits and that plan credential is ready", () => {
    const f = makeCronFixture();
    writeFileSync(f.routes, JSON.stringify({
      allowedRoutes: [
        "opencode-go/go-model-a",
        "opencode/mimo-v2.6-flash-free",
        "minimax-cn-coding-plan/MiniMax-M3",
        "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
        "openkodo/muse-ember-1.1",
        "kimi-code-plan-cn/k3.2-flash",
        "openai/gpt-6.2-sol",
      ],
      routeToPlan: {
        "opencode-go/": "opencode-go",
        "opencode/mimo-v2.6-flash-free": "opencode-free-mimo",
        "minimax-cn-coding-plan/": "minimax-cn-coding-plan",
        "openkodo/": "openkodo",
        "kimi-code-plan-cn/": "kimi-for-coding",
        "openai/": "codex",
      },
      planSources: {
        "opencode-go": "quota",
        "opencode-free-mimo": "free",
        "minimax-cn-coding-plan": "quota",
        "openkodo": "openkodo-usage",
        "kimi-for-coding": "quota",
        "codex": "quota",
      },
      rules: { "opencode-go": { thresholds: { "5h": 95, weekly: 100 } }, default: { thresholds: { "5h": 70 } } },
    }));
    writeFileSync(f.quota, JSON.stringify({
      "opencode-go": { state: "GO", windows: { "5h": { percent: 1 }, weekly: { percent: 10 } } },
      "opencode-free-mimo": { state: "WAIT", reason: "weekly pace" },
      "minimax-cn-coding-plan": { state: "GO", windows: { "5h": { percent: 1 }, weekly: { percent: 10 } } },
      "openkodo": { state: "GO" },
      "kimi-for-coding": { state: "GO" },
      "codex": { state: "GO" },
    }));
    const r = runCron(f, { env: { BENCH_DAILY_MAX_MODELS: "1" } });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(lines(r, "DAILY PLAN wait")).toEqual(["DAILY PLAN wait plan=opencode-go reason=go-guard"]);
    const calls = batchCalls(f);
    expect(calls.map((call) => `${call.track}:${call.model}:${call.plan}`)).toEqual([
      "build:minimax-cn-coding-plan/MiniMax-M3.1-Flash:minimax-cn-coding-plan",
      "bugfix:minimax-cn-coding-plan/MiniMax-M3.1-Flash:minimax-cn-coding-plan",
      "tests:minimax-cn-coding-plan/MiniMax-M3.1-Flash:minimax-cn-coding-plan",
      "change:minimax-cn-coding-plan/MiniMax-M3.1-Flash:minimax-cn-coding-plan",
    ]);
    expect(lines(r, "DAILY PUSH ").length).toBe(1);
    const record = JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8")) as Record<string, unknown>;
    expect(record.model).toBe("MiniMax-M3.1-Flash");
    expect(record.route).toBe("minimax-cn-coding-plan/MiniMax-M3.1-Flash");
    expect(record.plan).toBe("minimax-cn-coding-plan");
    const subject = git(["log", "-1", "--format=%s", "origin"], f.repo, f.home);
    expect(subject).toMatch(/^Publish daily 2027-01-01 plan results: MiniMax-M3.1-Flash on minimax-cn-coding-plan \(widen\)\.$/);
  }, 120_000);

  it("skips with nothing due only when nothing is due", () => {
    const f = makeCronFixture();
    const rawBody = JSON.stringify({
      object: "list",
      data: [
        { id: "go-model-a", type: "chat", cost: cost("paid") },
        { id: "mimo-v2.6-flash-free", type: "chat", cost: cost("free") },
      ],
    });
    writeFileSync(f.catalog, JSON.stringify({
      url: "https://opencode.ai/inference/go/v1/models", fetched_at: "2027-01-01T00:00:00.000Z",
      sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"), raw_body: rawBody,
    }));
    writeFileSync(join(f.repo, "docs/assets/data/benchmark.json"), JSON.stringify({
      schema: 1,
      models: [
        { id: "go-model-a", provider_model: "opencode-go/go-model-a" },
        { id: "mimo-v2.6-flash-free", provider_model: "opencode/mimo-v2.6-flash-free" },
      ],
      history: { models: [] },
    }) + "\n");
    git(["add", "docs"], f.repo, f.home);
    git(["commit", "-q", "-m", "board rows"], f.repo, f.home);
    git(["push", "-q", "origin", "main"], f.repo, f.home);
    const r = runCron(f);
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(lines(r, "DAILY SKIP nothing due")).toEqual(["DAILY SKIP nothing due"]);
    expect(batchCalls(f)).toEqual([]);
    const record = JSON.parse(readFileSync(join(f.days, `${DATE}.json`), "utf8")) as Record<string, unknown>;
    expect(record.reason).toBe("nothing due");
  }, 120_000);
});
