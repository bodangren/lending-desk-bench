import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";

const HARNESS = resolve(import.meta.dirname, "../..");
const TSX = join(HARNESS, "node_modules/.bin/tsx");
const DATE = "2027-01-01";
const WEEK = "2027w01";
const NOW = "2027-01-01T09:00:00+07:00";

type PlanFixture = {
  root: string;
  home: string;
  runs: string;
  days: string;
  catalog: string;
  served: string;
  pricing: string;
  board: string;
  routes: string;
  quota: string;
  providers: string;
};

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function cost(kind: "paid" | "free") {
  return kind === "free"
    ? { text: { input: { price: 0, cache: { read: 0, write: 0 } }, output: { price: 0 } } }
    : { text: { input: { price: 1, cache: { read: 0, write: 0 } }, output: { price: 2 } } };
}

function makeFixture(opts: {
  live?: Array<{ id: string; kind?: "paid" | "free" }>;
  served?: string[];
  models?: Record<string, Record<string, unknown>>;
  board?: { models: Array<Record<string, unknown>>; history?: { models: Array<Record<string, unknown>> } };
  routes?: string[];
  planSources?: Record<string, string>;
  routeToPlan?: Record<string, string>;
  status?: Record<string, { state: string; windows?: Record<string, unknown>; reason?: string }>;
} = {}): PlanFixture {
  const root = mkdtempSync(join(tmpdir(), "plan-room-"));
  roots.push(root);
  const home = join(root, "home");
  const runs = join(root, "runs");
  const days = join(root, "reports/daily");
  for (const dir of [home, runs, days]) mkdirSync(dir, { recursive: true });

  const live = opts.live ?? [
    { id: "go-model-a" }, { id: "go-model-b" },
    { id: "hy4-flash-free", kind: "free" },
  ];
  const rawBody = JSON.stringify({
    object: "list",
    data: live.map((row) => ({ id: row.id, type: "chat", cost: cost(row.kind ?? "paid") })),
  });
  const catalog = join(root, "public-catalog.json");
  writeFileSync(catalog, JSON.stringify({
    url: "https://opencode.ai/inference/go/v1/models",
    fetched_at: "2027-01-01T00:00:00.000Z",
    sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
    raw_body: rawBody,
  }));

  const served = join(root, "served.txt");
  writeFileSync(served, `${(opts.served ?? [
    "opencode-go/go-model-a", "opencode-go/go-model-b", "opencode-go/hy4-flash-free",
    "opencode/hy4-flash-free", "opencode/mimo-v2.6-flash-free",
  ]).join("\n")}\n`);

  const pricing = join(root, "pricing.json");
  writeFileSync(pricing, JSON.stringify({
    schema: 1,
    source: "test",
    retrieved: DATE,
    provider: "opencode-go",
    pick_min_requests_per_month: 10000,
    requests_source: "test",
    requests_read: DATE,
    deepseek_rate: "off-peak",
    aliases: {},
    apis: { "openai-completions": { baseUrl: "https://example.invalid" } },
    models: opts.models ?? {
      "go-model-a": {
        name: "Go A", api: "openai-completions", high_usage: true, batch: true,
        requests_per_month: 50000, page_order: 1, monthly_usage_usd: 1,
        rates: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
      },
      "go-model-b": {
        name: "Go B", api: "openai-completions", high_usage: true, batch: true,
        requests_per_month: 40000, page_order: 2, monthly_usage_usd: 1,
        rates: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
      },
      "hy4-flash-free": {
        name: "Hy Free", api: "openai-completions", high_usage: true, batch: true,
        requests_unlimited: true, page_order: 3, monthly_usage_usd: 0,
        rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    },
  }));

  const board = join(root, "benchmark.json");
  writeFileSync(board, JSON.stringify({
    schema: 1,
    models: opts.board?.models ?? [
      { id: "go-model-b", provider_model: "opencode-go/go-model-b" },
      { id: "hy4-flash-free", provider_model: "opencode-go/hy4-flash-free" },
    ],
    history: opts.board?.history ?? { models: [] },
  }));

  const routes = join(root, "routes.json");
  writeFileSync(routes, JSON.stringify({
    allowedRoutes: opts.routes ?? [
      "opencode-go/go-model-a",
      "opencode/mimo-v2.6-flash-free",
      "opencode/hy4-flash-free",
    ],
    routeToPlan: opts.routeToPlan ?? {
      "opencode-go/": "opencode-go",
      "opencode/mimo-v2.6-flash-free": "opencode-free-mimo",
      "opencode/hy4-flash-free": "opencode-free-hy",
      "opencode/": "opencode-free-mimo",
      "minimax-cn-coding-plan/": "minimax-cn-coding-plan",
      "openkodo/": "openkodo",
      "kimi-code-plan-cn/": "kimi-for-coding",
      "openai/": "codex",
      "claude-agent/": "claude",
    },
    planSources: opts.planSources ?? {
      "opencode-go": "quota",
      "opencode-free-mimo": "free",
      "opencode-free-hy": "free",
      "opencode-console-credit": "quota",
      "minimax-cn-coding-plan": "quota",
      "openkodo": "openkodo-usage",
      "kimi-for-coding": "quota",
      "codex": "quota",
      "claude": "quota",
    },
    rules: {
      "opencode-go": { thresholds: { "5h": 95, weekly: 100 } },
      default: { thresholds: { "5h": 70 } },
    },
  }));

  const quota = join(root, "quota.json");
  writeFileSync(quota, JSON.stringify(opts.status ?? {
    "opencode-go": { state: "GO", windows: { "5h": { percent: 1 }, weekly: { percent: 10 } } },
    "opencode-free-mimo": { state: "GO", windows: {}, reason: "free, rate-limited" },
    "opencode-free-hy": { state: "GO", windows: {}, reason: "free, rate-limited" },
    "minimax-cn-coding-plan": { state: "GO", windows: { "5h": { percent: 1 }, weekly: { percent: 10 } } },
    "openkodo": { state: "GO", windows: { monthly: { percent: 30 } } },
    "kimi-for-coding": { state: "GO", windows: { monthly: { percent: 69 } } },
    "codex": { state: "GO", windows: { weekly: { percent: 1 } } },
    "claude": { state: "WAIT", windows: { "7d": { percent: 74 } }, reason: "7d 74% >= pace" },
  }));

  const providers = join(root, "providers.json");
  writeFileSync(providers, JSON.stringify({ schema: 1, providers: {} }));

  return { root, home, runs, days, catalog, served, pricing, board, routes, quota, providers };
}

function runPick(f: PlanFixture, extra: string[] = []) {
  return spawnSync(TSX, [
    join(HARNESS, "daily-pick.ts"),
    "--public-catalog", f.catalog,
    "--served", f.served,
    "--date", DATE,
    "--runs-root", f.runs,
    "--pricing", f.pricing,
    "--day-dir", f.days,
    "--board", f.board,
    "--routes", f.routes,
    "--quota", f.quota,
    "--now", NOW,
    ...extra,
  ], {
    cwd: HARNESS,
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: f.home,
      LANG: "C.UTF-8",
      TMPDIR: process.env.TMPDIR ?? "/tmp",
      TSX_DISABLE_CACHE: "1",
    },
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

type PlanOutput = {
  model: string | null;
  reason: string;
  route?: string;
  plan?: string;
  plan_reason?: string;
  widen?: Array<{ route: string; model: string; plan?: string; decision: string; reason?: string }>;
  unavailable?: Array<{ route: string; model?: string; plan?: string; reason: string }>;
};

function setProviders(f: PlanFixture, providers: Record<string, { state: string; reason?: string }>) {
  writeFileSync(f.providers, JSON.stringify({ schema: 1, providers }));
}

function withProviders(extra: string[], f: PlanFixture): string[] {
  return ["--providers", f.providers, ...extra];
}

function pick(f: PlanFixture, extra: string[] = []) {
  const result = runPick(f, extra);
  expect(result.status, `picker exit; stdout=${result.stdout}\nstderr=${result.stderr}`).toBe(0);
  return JSON.parse(result.stdout) as PlanOutput;
}

describe("plan-aware daily pick", () => {
  it("takes the next due test on a plan with room when the Go plan waits", () => {
    const f = makeFixture();
    const out = pick(f, ["--skip-plan", "opencode-go"]);
    expect(out.model).toBe("mimo-v2.6-flash-free");
    expect(out.route).toBe("opencode/mimo-v2.6-flash-free");
    expect(out.plan).toBe("opencode-free-mimo");
    expect(out.reason).toBe("widen");
    const goRow = out.widen?.find((row) => row.route === "opencode-go/go-model-a");
    expect(goRow?.decision).toBe("skip");
    expect(goRow?.reason).toBe("go-guard");
  }, 120_000);

  it("keeps the OpenCode Go primary pick when the Go plan is not skipped", () => {
    const f = makeFixture();
    const out = pick(f);
    expect(out.model).toBe("go-model-a");
    expect(out.route).toBe("opencode-go/go-model-a");
    expect(out.plan).toBe("opencode-go");
    expect(out.reason).toBe("untested");
  }, 120_000);

  it("does not resume today's OpenCode Go pick while the Go plan has no room", () => {
    const f = makeFixture();
    writeFileSync(join(f.days, `${DATE}.json`), JSON.stringify({ date: DATE, model: "go-model-a", run_ids: [] }));
    expect(pick(f).reason).toBe("resume");
    const out = pick(f, ["--skip-plan", "opencode-go"]);
    expect(out.reason).toBe("widen");
    expect(out.route).toBe("opencode/mimo-v2.6-flash-free");
  }, 120_000);

  it("counts the same model on another plan as its own untested row", () => {
    const f = makeFixture({
      board: {
        models: [{
          id: "hy4-flash-free", provider_model: "opencode-go/hy4-flash-free",
          repeats: { runs: ["a-hy4-flash-free-2026w52-r1"] },
        }],
      },
      routes: ["opencode-go/hy4-flash-free", "opencode/hy4-flash-free"],
    });
    const out = pick(f, ["--skip-plan", "opencode-go"]);
    expect(out.model).toBe("hy4-flash-free");
    expect(out.route).toBe("opencode/hy4-flash-free");
    expect(out.plan).toBe("opencode-free-hy");
    expect(out.reason).toBe("widen");
    const goRow = out.widen?.find((row) => row.route === "opencode-go/hy4-flash-free");
    expect(goRow).toMatchObject({ decision: "skip", reason: "go-guard" });
  }, 120_000);

  it("names the plan and the exact missing capability of skipped plans", () => {
    const f = makeFixture({
      routes: [
        "opencode/mimo-v2.6-flash-free",
        "minimax-cn-coding-plan/MiniMax-M4",
        "minimax-cn-coding-plan/MiniMax-M3",
        "openkodo/muse-ember-1.1",
        "kimi-code-plan-cn/k3.2-flash",
        "openai/gpt-6-luna",
      ],
      status: {
        "opencode-go": { state: "GO" },
        "opencode-free-mimo": { state: "WAIT", reason: "weekly pace" },
        "minimax-cn-coding-plan": { state: "GO" },
        "openkodo": { state: "GO" },
        "kimi-for-coding": { state: "GO" },
        "codex": { state: "GO" },
      },
    });
    setProviders(f, {
      "minimax-cn-coding-plan": { state: "unavailable", reason: "missing-provider-config" },
      "openkodo": { state: "unavailable", reason: "missing-credential" },
      "kimi-code-plan-cn": { state: "unavailable", reason: "missing-provider-config" },
      "openai": { state: "unavailable", reason: "credential-expired" },
    });
    const result = runPick(f, withProviders(["--skip-plan", "opencode-go"], f));
    expect(result.status).toBe(3);
    const out = JSON.parse(result.stdout) as PlanOutput;
    expect(out.model).toBeNull();
    expect(out.plan_reason).toBe("no-plan-room");
    const reason = (route: string) => out.widen?.find((row) => row.route === route)?.reason;
    expect(reason("opencode/mimo-v2.6-flash-free")).toBe("plan-wait");
    expect(reason("minimax-cn-coding-plan/MiniMax-M4")).toBe("missing-provider-config");
    expect(reason("minimax-cn-coding-plan/MiniMax-M3")).toBe("minimax-m3-banned");
    expect(reason("openkodo/muse-ember-1.1")).toBe("missing-credential");
    expect(reason("kimi-code-plan-cn/k3.2-flash")).toBe("missing-provider-config");
    expect(reason("openai/gpt-6-luna")).toBe("credential-expired");
    const unavailable = (route: string) => out.unavailable?.find((row) => row.route === route)?.reason;
    expect(unavailable("openkodo/muse-ember-1.1")).toBe("missing-credential");
    expect(unavailable("kimi-code-plan-cn/k3.2-flash")).toBe("missing-provider-config");
    expect(unavailable("openai/gpt-6-luna")).toBe("credential-expired");
  }, 120_000);

  it("never takes a Claude route before the Claude reset and never MiniMax M3 anywhere", () => {
    const f = makeFixture({
      routes: [
        "claude-agent/sonnet",
        "minimax-cn-coding-plan/MiniMax-M3",
        "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
      ],
      status: {
        "claude": { state: "GO" },
        "minimax-cn-coding-plan": { state: "WAIT" },
      },
    });
    setProviders(f, {
      "minimax-cn-coding-plan": { state: "unavailable", reason: "missing-credential" },
      "claude-agent": { state: "unavailable", reason: "unsupported-provider" },
    });
    const before = runPick(f, withProviders(["--skip-plan", "opencode-go", "--now", "2027-01-05T14:59:59+07:00"], f));
    expect(before.status).toBe(3);
    const out = JSON.parse(before.stdout) as PlanOutput;
    const reason = (route: string) => out.widen?.find((row) => row.route === route)?.reason;
    expect(reason("claude-agent/sonnet")).toBe("claude-reset");
    expect(reason("minimax-cn-coding-plan/MiniMax-M3")).toBe("minimax-m3-banned");
    expect(reason("minimax-cn-coding-plan/MiniMax-M3.1-Flash")).not.toBe("minimax-m3-banned");
    const after = runPick(f, withProviders(["--skip-plan", "opencode-go", "--now", "2027-01-05T15:00:00+07:00"], f));
    expect(after.status).toBe(3);
    const afterOut = JSON.parse(after.stdout) as PlanOutput;
    expect(afterOut.widen?.find((row) => row.route === "claude-agent/sonnet")?.reason)
      .not.toBe("claude-reset");
  }, 120_000);

  it("selects the next due route on MiniMax, OpenKodo, Kimi, or Codex when its plan has room", () => {
    const f = makeFixture({
      routes: [
        "opencode/mimo-v2.6-flash-free",
        "minimax-cn-coding-plan/MiniMax-M3",
        "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
        "openkodo/muse-ember-1.1",
        "kimi-code-plan-cn/k3.2-flash",
        "openai/gpt-6.2-sol",
      ],
      status: {
        "opencode-go": { state: "WAIT" },
        "opencode-free-mimo": { state: "WAIT", reason: "weekly pace" },
        "minimax-cn-coding-plan": { state: "GO" },
        "openkodo": { state: "GO" },
        "kimi-for-coding": { state: "GO" },
        "codex": { state: "GO" },
      },
    });
    setProviders(f, {
      "minimax-cn-coding-plan": { state: "ready" },
      "openkodo": { state: "ready" },
      "kimi-code-plan-cn": { state: "ready" },
      "openai": { state: "ready" },
    });
    const out = pick(f, withProviders(["--skip-plan", "opencode-go"], f));
    expect(out.model).toBe("MiniMax-M3.1-Flash");
    expect(out.route).toBe("minimax-cn-coding-plan/MiniMax-M3.1-Flash");
    expect(out.plan).toBe("minimax-cn-coding-plan");
    expect(out.reason).toBe("widen");
  }, 120_000);

  it("moves to the next ready plan and reports the unavailable routes with their reasons", () => {
    const f = makeFixture({
      routes: [
        "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
        "openkodo/muse-ember-1.1",
        "kimi-code-plan-cn/k3.2-flash",
        "openai/gpt-6-luna",
        "opencode/mimo-v2.6-flash-free",
      ],
      status: {
        "opencode-go": { state: "WAIT" },
        "opencode-free-mimo": { state: "GO" },
        "minimax-cn-coding-plan": { state: "GO" },
        "openkodo": { state: "GO" },
        "kimi-for-coding": { state: "GO" },
        "codex": { state: "GO" },
      },
    });
    setProviders(f, {
      "minimax-cn-coding-plan": { state: "unavailable", reason: "missing-credential" },
      "openkodo": { state: "unavailable", reason: "missing-credential" },
      "kimi-code-plan-cn": { state: "unavailable", reason: "missing-provider-config" },
      "openai": { state: "unavailable", reason: "credential-expired" },
    });
    const out = pick(f, withProviders(["--skip-plan", "opencode-go"], f));
    expect(out.model).toBe("mimo-v2.6-flash-free");
    expect(out.route).toBe("opencode/mimo-v2.6-flash-free");
    expect(out.plan).toBe("opencode-free-mimo");
    expect(out.reason).toBe("widen");
    const reason = (route: string) => out.unavailable?.find((row) => row.route === route)?.reason;
    expect(reason("minimax-cn-coding-plan/MiniMax-M3.1-Flash")).toBe("missing-credential");
    expect(reason("openkodo/muse-ember-1.1")).toBe("missing-credential");
    expect(reason("kimi-code-plan-cn/k3.2-flash")).toBe("missing-provider-config");
    expect(reason("openai/gpt-6-luna")).toBe("credential-expired");
  }, 120_000);

  it("does not resume a saved pick that is banned, before the Claude reset, or unavailable", () => {
    const f = makeFixture({
      routes: [
        "claude-agent/sonnet",
        "minimax-cn-coding-plan/MiniMax-M3",
        "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
        "openkodo/muse-ember-1.1",
        "opencode/mimo-v2.6-flash-free",
      ],
      status: {
        "opencode-go": { state: "WAIT" },
        "opencode-free-mimo": { state: "GO" },
        "claude": { state: "GO" },
        "minimax-cn-coding-plan": { state: "GO" },
        "openkodo": { state: "GO" },
      },
    });
    setProviders(f, {
      "claude-agent": { state: "unavailable", reason: "unsupported-provider" },
      "minimax-cn-coding-plan": { state: "ready" },
      "openkodo": { state: "unavailable", reason: "missing-credential" },
    });
    const day = (record: Record<string, unknown>) =>
      writeFileSync(join(f.days, `${DATE}.json`), JSON.stringify({ date: DATE, run_ids: [], ...record }));
    day({ model: "MiniMax-M3", route: "minimax-cn-coding-plan/MiniMax-M3", plan: "minimax-cn-coding-plan" });
    let out = pick(f, withProviders(["--skip-plan", "opencode-go", "--now", "2027-01-01T09:00:00+07:00"], f));
    expect(out.reason).not.toBe("resume");
    expect(out.route).toBe("minimax-cn-coding-plan/MiniMax-M3.1-Flash");
    day({ model: "sonnet", route: "claude-agent/sonnet", plan: "claude" });
    out = pick(f, withProviders(["--skip-plan", "opencode-go", "--now", "2027-01-05T14:59:59+07:00"], f));
    expect(out.reason).not.toBe("resume");
    expect(out.route).toBe("minimax-cn-coding-plan/MiniMax-M3.1-Flash");
    day({ model: "muse-ember-1.1", route: "openkodo/muse-ember-1.1", plan: "openkodo" });
    out = pick(f, withProviders(["--skip-plan", "opencode-go"], f));
    expect(out.reason).not.toBe("resume");
    expect(out.route).toBe("minimax-cn-coding-plan/MiniMax-M3.1-Flash");
    day({ model: "MiniMax-M3.1-Flash", route: "minimax-cn-coding-plan/MiniMax-M3.1-Flash", plan: "minimax-cn-coding-plan" });
    out = pick(f, withProviders(["--skip-plan", "opencode-go"], f));
    expect(out.reason).toBe("resume");
    expect(out.route).toBe("minimax-cn-coding-plan/MiniMax-M3.1-Flash");
    expect(out.plan).toBe("minimax-cn-coding-plan");
  }, 120_000);

  it("does not resume a mapped route that allowedRoutes no longer lists", () => {
    const f = makeFixture({
      routes: ["minimax-cn-coding-plan/MiniMax-M3.1-Flash"],
      status: {
        "opencode-go": { state: "WAIT" },
        "minimax-cn-coding-plan": { state: "GO" },
        "openkodo": { state: "GO" },
      },
    });
    setProviders(f, {
      "minimax-cn-coding-plan": { state: "ready" },
      "openkodo": { state: "ready" },
    });
    writeFileSync(join(f.days, `${DATE}.json`), JSON.stringify({
      date: DATE,
      model: "muse-ember-1.1",
      route: "openkodo/muse-ember-1.1",
      plan: "openkodo",
      run_ids: [],
    }));
    const out = pick(f, withProviders(["--skip-plan", "opencode-go"], f));
    expect(out.reason).not.toBe("resume");
    expect(out.model).toBe("MiniMax-M3.1-Flash");
    expect(out.route).toBe("minimax-cn-coding-plan/MiniMax-M3.1-Flash");
    expect(out.plan).toBe("minimax-cn-coding-plan");
  }, 120_000);

  it("does not resume or select a route faulted earlier the same day", () => {
    const f = makeFixture({
      routes: ["opencode/mimo-v2.6-flash-free", "opencode/hy4-flash-free"],
      board: { models: [], history: { models: [] } },
    });
    expect(pick(f, ["--skip-plan", "opencode-go"]).model).toBe("mimo-v2.6-flash-free");
    writeFileSync(join(f.days, `${DATE}.json`), JSON.stringify({
      date: DATE,
      model: "mimo-v2.6-flash-free",
      route: "opencode/mimo-v2.6-flash-free",
      plan: "opencode-free-mimo",
      run_ids: [],
      faults: [
        {
          model: "mimo-v2.6-flash-free",
          route: "opencode/mimo-v2.6-flash-free",
          plan: "opencode-free-mimo",
          reason: "free model limit",
        },
      ],
    }));
    const out = pick(f, ["--skip-plan", "opencode-go"]);
    expect(out.reason).not.toBe("resume");
    expect(out.model).toBe("hy4-flash-free");
    expect(out.route).toBe("opencode/hy4-flash-free");
    expect(out.plan).toBe("opencode-free-hy");
    expect(out.widen?.find((row) => row.route === "opencode/mimo-v2.6-flash-free"))
      .toMatchObject({ decision: "skip", reason: "faulted" });
  }, 120_000);

  it("keeps the same model on another plan eligible after a route fault", () => {
    const f = makeFixture({
      routes: [
        "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
        "openkodo/MiniMax-M3.1-Flash",
      ],
      board: { models: [], history: { models: [] } },
      routeToPlan: {
        "minimax-cn-coding-plan/": "minimax-cn-coding-plan",
        "openkodo/": "openkodo",
      },
      planSources: {
        "opencode-go": "quota",
        "minimax-cn-coding-plan": "quota",
        "openkodo": "openkodo-usage",
      },
      status: {
        "minimax-cn-coding-plan": { state: "GO" },
        "openkodo": { state: "GO" },
      },
    });
    setProviders(f, {
      "minimax-cn-coding-plan": { state: "ready" },
      "openkodo": { state: "ready" },
    });
    const first = pick(f, withProviders(["--skip-plan", "opencode-go"], f));
    expect(first.route).toBe("minimax-cn-coding-plan/MiniMax-M3.1-Flash");
    writeFileSync(join(f.days, `${DATE}.json`), JSON.stringify({
      date: DATE,
      model: "MiniMax-M3.1-Flash",
      route: "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
      plan: "minimax-cn-coding-plan",
      run_ids: [],
      faults: [{
        model: "MiniMax-M3.1-Flash",
        route: "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
        plan: "minimax-cn-coding-plan",
        reason: "free limit",
      }],
    }));
    const out = pick(f, withProviders(["--skip-plan", "opencode-go"], f));
    expect(out.model).toBe("MiniMax-M3.1-Flash");
    expect(out.route).toBe("openkodo/MiniMax-M3.1-Flash");
    expect(out.plan).toBe("openkodo");
    expect(out.reason).toBe("widen");
    expect(out.widen?.find((row) => row.route === "minimax-cn-coding-plan/MiniMax-M3.1-Flash"))
      .toMatchObject({ decision: "skip", reason: "faulted" });
  }, 120_000);

  it("refuses a malformed provider readiness file as an input fault", () => {
    const f = makeFixture();
    writeFileSync(f.providers, "{not json");
    const result = runPick(f, withProviders(["--skip-plan", "opencode-go"], f));
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("daily-pick:");
  }, 120_000);

  it("skips for nothing due only when no route is untested and no board entry is due", () => {
    const f = makeFixture({
      routes: ["opencode/mimo-v2.6-flash-free"],
      board: {
        models: [
          { id: "go-model-a", provider_model: "opencode-go/go-model-a" },
          { id: "go-model-b", provider_model: "opencode-go/go-model-b" },
          { id: "hy4-flash-free", provider_model: "opencode-go/hy4-flash-free" },
          { id: "opencode-free-mimo/mimo-v2.6-flash-free", provider_model: "opencode/mimo-v2.6-flash-free" },
        ],
      },
    });
    const result = runPick(f, ["--skip-plan", "opencode-go"]);
    expect(result.status).toBe(3);
    const out = JSON.parse(result.stdout) as PlanOutput;
    expect(out.model).toBeNull();
    expect(out.plan_reason).toBe("nothing-due");
  }, 120_000);
});
