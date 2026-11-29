// Review A remediation for daily_pick_refill_20261130 (review-a-a957112).
// F1 to F5: the refill must use one fail-closed eligibility filter on every
// selection path, bind the real route, and exclude current-week and ineligible
// board entries. Every case is a synthetic CLI run. No model, cron, batch,
// ra-quota, or paid route is started.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const HARNESS = join(ROOT, "harness");
const TMP_ROOT = "/tmp/opencode";
const DATE = "2026-11-30";
const NOW = "2026-11-30T02:00:00+07:00";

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
  expect(FAILED, "refill guard check counters").toBe(FAIL_COUNT > 0 ? 1 : 0);
});

type Fixture = {
  root: string; catalog: string; served: string; runs: string; days: string; pricing: string;
  board: string; routes: string; quota: string; marks: string;
};
type Result = { status: number | null; stdout: string; stderr: string };

type Cfg = {
  date?: string;
  routeToPlan?: Record<string, string>;
  planSources?: Record<string, string>;
  allowedRoutes?: string[];
  pins?: Record<string, string[]>;
  quota?: Record<string, unknown>;
  marks?: Record<string, unknown>;
  live?: string[];
  served?: string[];
  priced?: string[];
  board?: Array<{ id: string; route?: string; run?: string }>;
  runIds?: Array<{ id: string; model: string; week: string }>;
  dayDates?: Record<string, string>;
  exclude?: string[];
};

const ALL = ["free-a", "quota-a", "go-a", "credit-a", "unpriced", "gone", "excluded", "thisweek",
  "board-old", "board-new", "glm-5.3-flash"];

function config(over: Cfg = {}): Cfg {
  return {
    date: over.date ?? DATE,
    routeToPlan: over.routeToPlan ?? {
      "opencode-go/free-a": "free-plan",
      "opencode-go/quota-a": "quota-plan",
      "opencode-go/go-a": "opencode-go",
      "opencode-go/credit-a": "credit-plan",
      "opencode-go/unserved": "free-plan",
      "opencode-go/notpriced": "free-plan",
      "opencode-go/gone": "free-plan",
      "opencode-go/excluded": "free-plan",
      "opencode-go/thisweek": "free-plan",
      "opencode-go/board-old": "free-plan",
      "opencode-go/board-new": "free-plan",
      "volcengine-agent-plan/": "ark-agent",
      "opencode-go/": "go-plan",
    },
    planSources: over.planSources ?? {
      "free-plan": "free", "quota-plan": "quota", "opencode-go": "quota", "credit-plan": "credit",
      "ark-agent": "arkcli:agent-plan",
    },
    allowedRoutes: over.allowedRoutes ?? ["opencode-go/free-a"],
    pins: over.pins ?? {},
    quota: over.quota ?? {
      "free-plan": { state: "GO", windows: { "5h": { percent: 10 } } },
      "quota-plan": { state: "GO", windows: { "5h": { percent: 10 } } },
      "opencode-go": { state: "GO", windows: { "5h": { percent: 10 } } },
      "credit-plan": { state: "GO", windows: { "5h": { percent: 10 } } },
      "ark-agent": { state: "GO", windows: { "5h": { percent: 10 } } },
    },
    marks: over.marks ?? { marks: {} },
    live: over.live ?? ALL,
    served: over.served ?? [
      ...ALL.map((id) => `opencode-go/${id}`),
      "volcengine-agent-plan/glm-5.3-flash",
    ],
    priced: over.priced ?? ALL,
    board: over.board ?? [
      { id: "board-old", route: "opencode-go/board-old", run: "a-board-old-2026w45-r1" },
      { id: "board-new", route: "opencode-go/board-new", run: "a-board-new-2026w48-r1" },
    ],
    runIds: over.runIds ?? [],
    dayDates: over.dayDates ?? {},
    exclude: over.exclude ?? [],
  };
}

function writeCfg(f: Fixture, over: Cfg = {}): void {
  const c = config(over);
  writeFileSync(f.catalog, JSON.stringify({ live: c.live }, null, 2) + "\n");
  writeFileSync(f.served, c.served!.join("\n") + "\n");
  const models: Record<string, unknown> = {};
  for (const id of c.priced!) {
    models[id] = { name: id, api: "openai-completions", high_usage: false, batch: false,
      requests_per_month: 50000, page_order: 1, monthly_usage_usd: 0,
      rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  }
  writeFileSync(f.pricing, JSON.stringify({
    schema: 1, source: "test", retrieved: c.date, provider: "opencode-go",
    pick_min_requests_per_month: 10000, requests_source: "https://example.invalid",
    requests_read: c.date, deepseek_rate: "off-peak", aliases: {},
    apis: { "openai-completions": { baseUrl: "https://example.invalid" } }, models,
  }, null, 2) + "\n");
  writeFileSync(f.routes, JSON.stringify({
    routeToPlan: c.routeToPlan, planSources: c.planSources,
    allowedRoutes: c.allowedRoutes, pins: c.pins,
  }, null, 2) + "\n");
  writeFileSync(f.quota, JSON.stringify(c.quota, null, 2) + "\n");
  writeFileSync(f.marks, JSON.stringify(c.marks, null, 2) + "\n");
  writeFileSync(f.board, JSON.stringify({
    schema: 1,
    models: c.board!.map((row) => ({ id: row.id, provider_model: row.route,
      repeats: row.run ? { runs: [row.run] } : {} })),
    history: { models: [] },
  }, null, 2) + "\n");
  for (const id of readdirSafe(f.runs)) rmSync(join(f.runs, id), { recursive: true, force: true });
  for (const record of readdirSafe(f.days)) rmSync(join(f.days, record), { force: true });
  for (const run of c.runIds!) {
    const artifacts = join(f.runs, run.id, "artifacts");
    mkdirSync(artifacts, { recursive: true });
    writeFileSync(join(artifacts, "provenance.json"), JSON.stringify({
      executor: { kind: "opencode" }, model: `opencode-go/${run.model}`, arm: "a", track: "build",
    }));
  }
  for (const [date, ids] of Object.entries(c.dayDates!)) {
    const name = `${date}.json`;
    const records: Array<{ date: string; model?: string; run_ids: string[] }> = [];
    const path = join(f.days, name);
    if (existsSafe(path)) {
      const old = JSON.parse(readFileSync(path, "utf8"));
      if (Array.isArray(old)) records.push(...old);
    }
    records.push({ date, run_ids: ids });
    writeFileSync(path, JSON.stringify(records[0], null, 2) + "\n");
  }
}
function readdirSafe(path: string): string[] {
  try { return require("node:fs").readdirSync(path) as string[]; } catch { return []; }
}
function existsSafe(path: string): boolean {
  try { require("node:fs").accessSync(path); return true; } catch { return false; }
}

function fixture(): Fixture {
  mkdirSync(TMP_ROOT, { recursive: true });
  const root = mkdtempSync(join(TMP_ROOT, "refill-guard-"));
  const f: Fixture = {
    root,
    catalog: join(root, "catalog.json"), served: join(root, "served.txt"), runs: join(root, "runs"),
    days: join(root, "reports/daily"), pricing: join(root, "pricing.json"), board: join(root, "benchmark.json"),
    routes: join(root, "routes.json"), quota: join(root, "quota.json"), marks: join(root, "marks.json"),
  };
  mkdirSync(f.runs, { recursive: true });
  mkdirSync(f.days, { recursive: true });
  writeCfg(f);
  return f;
}

function spawnPick(args: string[]): Result {
  const r = spawnSync(join(HARNESS, "node_modules/.bin/tsx"), [join(HARNESS, "daily-pick.ts"), ...args], {
    cwd: HARNESS, env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, TSX_DISABLE_CACHE: "1" },
    encoding: "utf8", timeout: 25_000, maxBuffer: 4 * 1024 * 1024,
  });
  if (r.error) throw new Error(`daily-pick.ts: ${r.error.message}`);
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}
function check(f: Fixture, route: string, over: Cfg = {}, now: string = NOW): Result {
  writeCfg(f, over);
  const args = ["--check-route", route, "--catalog", f.catalog, "--served", f.served,
    "--date", over.date ?? DATE, "--runs-root", f.runs, "--pricing", f.pricing, "--day-dir", f.days,
    "--board", f.board, "--routes", f.routes, "--quota", f.quota, "--marks", f.marks, "--now", now];
  if (over.exclude?.length) args.push("--exclude", over.exclude.join(","));
  return spawnPick(args);
}
function checkReason(r: Result): string {
  expect(r.stdout, `check-route must write JSON\n${r.stderr}`).not.toBe("");
  return (JSON.parse(r.stdout) as { reason: string }).reason;
}
function pick(f: Fixture, over: Cfg = {}, omit: string[] = []): Result {
  writeCfg(f, over);
  const args = ["--catalog", f.catalog, "--served", f.served, "--date", over.date ?? DATE,
    "--runs-root", f.runs, "--pricing", f.pricing, "--day-dir", f.days, "--board", f.board];
  if (!omit.includes("routes")) args.push("--routes", f.routes);
  if (!omit.includes("quota")) args.push("--quota", f.quota);
  if (!omit.includes("marks")) args.push("--marks", f.marks);
  if (over.exclude?.length) args.push("--exclude", over.exclude.join(","));
  return spawnPick(args);
}
function picked(r: Result): Record<string, any> {
  expect(r.stdout, `the picker must write JSON\n${r.stderr}`).not.toBe("");
  return JSON.parse(r.stdout) as Record<string, any>;
}

describe("daily pick refill guard (review A F1-F5)", () => {
  // F2: any state other than exact GO, and any missing or malformed plan data,
  // must fail closed.
  caseOf("G1 unknown, missing, WAIT and MARKED states fail closed", f => {
    for (const [state, label] of [["UNKNOWN", "unknown"], ["WAIT", "wait"], ["MARKED", "marked"]] as const) {
      const r = check(f, "opencode-go/free-a", { quota: { "free-plan": { state, windows: { "5h": { percent: 10 } } } } });
      expect(r.status, `${label}: must not run`).toBe(3);
      expect(checkReason(r)).toBe("plan-not-go");
    }
    const noState = check(f, "opencode-go/free-a", { quota: { "free-plan": { windows: { "5h": { percent: 10 } } } } });
    expect(noState.status).toBe(3);
    expect(checkReason(noState)).toBe("plan-not-go");
    const absent = check(f, "opencode-go/free-a", { quota: {} });
    expect(absent.status).toBe(3);
    expect(checkReason(absent)).toBe("plan-not-go");
  });

  caseOf("G2 malformed and out-of-range windows fail closed", f => {
    const bad: Array<[unknown, string]> = [
      [{ state: "GO" }, "no-windows"],
      [{ state: "GO", windows: { "5h": { percent: "91" } } }, "bad-window"],
      [{ state: "GO", windows: { "5h": { percent: -1 } } }, "bad-window"],
      [{ state: "GO", windows: { "5h": { percent: 101 } } }, "bad-window"],
      [{ state: "GO", windows: { "5h": { percent: 1e400 } } }, "bad-window"],
      [{ state: "GO", windows: { "5h": { percent: null } } }, "bad-window"],
      [{ state: "GO", windows: { "5h": { percent: 85 } } }, "plan-80"],
    ];
    for (const [entry, reason] of bad) {
      const r = check(f, "opencode-go/free-a", { quota: { "free-plan": entry } });
      expect(r.status, `${reason}: must not run`).toBe(3);
      expect(checkReason(r), `${reason}: reason`).toBe(reason);
    }
  });

  caseOf("G3 missing plan, missing source and metered or credit sources fail closed", f => {
    const none = check(f, "opencode-go/free-a", { routeToPlan: {} });
    expect(none.status).toBe(3);
    expect(checkReason(none)).toBe("no-plan");
    const noSource = check(f, "opencode-go/free-a", { planSources: {} });
    expect(noSource.status).toBe(3);
    expect(checkReason(noSource)).toBe("no-plan-source");
    for (const source of ["credit", "balance", "metered", "unknown"]) {
      const r = check(f, "opencode-go/free-a", { planSources: { "free-plan": source } });
      expect(r.status, `${source}: must not run`).toBe(3);
      expect(checkReason(r), `${source}: reason`).toBe("metered-plan");
    }
  });

  caseOf("G4 active plan and route marks fail closed; expired marks are clear", f => {
    const nowMs = Date.parse(NOW);
    const future = new Date(nowMs + 3600_000).toISOString();
    const past = new Date(nowMs - 3600_000).toISOString();
    const marked = check(f, "opencode-go/free-a", { marks: { marks: { "plan:free-plan": { until: future, reason: "x" } } } });
    expect(marked.status).toBe(3);
    expect(checkReason(marked)).toBe("plan-marked");
    const routeMark = check(f, "opencode-go/free-a", { marks: { marks: { "route:opencode-go/free-a": { until: future } } } });
    expect(routeMark.status).toBe(3);
    expect(checkReason(routeMark)).toBe("route-marked");
    const expired = check(f, "opencode-go/free-a", { marks: { marks: { "plan:free-plan": { until: past } } } });
    expect(expired.status).toBe(0);
    expect(checkReason(expired)).toBe("ok");
  });

  caseOf("G5 paid Go is held through 2026-12-18; verified free routes are exempt", f => {
    const held = check(f, "opencode-go/go-a", { date: "2026-12-18" });
    expect(held.status).toBe(3);
    expect(checkReason(held)).toBe("paid-go-held");
    const free = check(f, "opencode-go/free-a", { date: "2026-12-18" });
    expect(free.status).toBe(0);
    expect(checkReason(free)).toBe("ok");
    const released = check(f, "opencode-go/go-a", { date: "2026-12-19" }, "2026-12-19T02:00:00+07:00");
    expect(released.status).toBe(0);
    expect(checkReason(released)).toBe("ok");
  });

  caseOf("G6 unsupported, unserved, unpriced, gone, excluded and current-week fail closed", f => {
    const unsupported = check(f, "claude-agent/sonnet");
    expect(unsupported.status).toBe(3);
    expect(checkReason(unsupported)).toBe("unsupported-provider");
    const unserved = check(f, "opencode-go/unserved", {
      served: ALL.filter((id) => id !== "unserved").map((id) => `opencode-go/${id}`),
      routeToPlan: { "opencode-go/unserved": "free-plan" },
    });
    expect(unserved.status).toBe(3);
    expect(checkReason(unserved)).toBe("not-served");
    const notpriced = check(f, "opencode-go/unpriced", {
      priced: ALL.filter((id) => id !== "unpriced"),
      routeToPlan: { "opencode-go/unpriced": "free-plan" },
    });
    expect(notpriced.status).toBe(3);
    expect(checkReason(notpriced)).toBe("unpriced");
    const gone = check(f, "opencode-go/gone", {
      live: ALL.filter((id) => id !== "gone"),
      routeToPlan: { "opencode-go/": "free-plan" },
    });
    expect(gone.status).toBe(3);
    expect(checkReason(gone)).toBe("not-in-catalog");
    const excluded = check(f, "opencode-go/excluded", { exclude: ["excluded"] });
    expect(excluded.status).toBe(3);
    expect(checkReason(excluded)).toBe("excluded");
    const thisWeek = check(f, "opencode-go/thisweek", {
      runIds: [{ id: "a-thisweek-2026w49-r1", model: "thisweek", week: "2026w49" }],
    });
    expect(thisWeek.status).toBe(3);
    expect(checkReason(thisWeek)).toBe("this-week");
  });

  caseOf("G7 widen picks only the first eligible free route and records every skip", f => {
    const r = pick(f, {
      allowedRoutes: ["opencode-go/go-a", "opencode-go/unpriced", "opencode-go/free-a", "claude-agent/sonnet"],
      priced: ALL.filter((id) => id !== "unpriced"),
    });
    expect(r.status, `a free route must be picked\n${r.stderr}`).toBe(0);
    const out = picked(r);
    expect(out.reason).toBe("widen");
    expect(out.model).toBe("free-a");
    const rows = (out.widen ?? []) as Array<{ route: string; reason?: string; decision: string }>;
    expect(rows.find((row) => row.route === "opencode-go/go-a")?.reason).toBe("paid-go-held");
    expect(rows.find((row) => row.route === "opencode-go/unpriced")?.reason).toBe("unpriced");
    expect(rows.find((row) => row.route === "claude-agent/sonnet")?.reason).toBe("unsupported-provider");
    expect(rows.find((row) => row.route === "opencode-go/free-a")?.decision).toBe("pick");
  });

  caseOf("G8 retest takes the oldest eligible board entry only", f => {
    const r = pick(f, {
      allowedRoutes: [],
      board: [
        { id: "board-old", route: "opencode-go/go-a", run: "a-go-a-2026w45-r1" },
        { id: "board-new", route: "opencode-go/board-new", run: "a-board-new-2026w48-r1" },
      ],
    });
    expect(r.status, `the eligible free board entry must be picked\n${r.stderr}`).toBe(0);
    const out = picked(r);
    expect(out.reason).toBe("retest");
    expect(out.model).toBe("board-new");
    expect(out.route).toBe("opencode-go/board-new");
  });

  caseOf("G9 no eligible board entry and no route gives a safe skip", f => {
    const r = pick(f, {
      allowedRoutes: [],
      board: [{ id: "board-old", route: "opencode-go/go-a", run: "a-go-a-2026w45-r1" }],
    });
    expect(r.status, `a held board entry must not be retested\n${r.stderr}`).toBe(3);
    const out = picked(r);
    expect(out.reason).toBe("none");
    expect(out.model).toBe(null);
  });

  caseOf("G10 a current-week board entry is excluded from the retest", f => {
    const r = pick(f, {
      allowedRoutes: [],
      board: [
        { id: "board-old", route: "opencode-go/board-old", run: "a-board-old-2026w49-r1" },
        { id: "board-new", route: "opencode-go/board-new", run: "a-board-new-2026w48-r1" },
      ],
      runIds: [{ id: "a-board-old-2026w49-r1", model: "board-old", week: "2026w49" }],
    });
    expect(r.status).toBe(0);
    const out = picked(r);
    expect(out.model).toBe("board-new");
    expect(out.reason).toBe("retest");
  });

  caseOf("G11 a day record date overrides the board run week for last_test", f => {
    const r = pick(f, {
      allowedRoutes: [],
      board: [{ id: "board-old", route: "opencode-go/board-old", run: "a-board-old-2026w45-r1" }],
      runIds: [{ id: "a-board-old-2026w45-r1", model: "board-old", week: "2026w45" }],
      dayDates: { "2026-11-20": ["a-board-old-2026w45-r1"] },
    });
    expect(r.status).toBe(0);
    const out = picked(r);
    expect(out.last_test).toBe("2026-11-20");
  });

  caseOf("G12 missing refill inputs never produce a retest", f => {
    const r = pick(f, { allowedRoutes: [] }, ["routes", "quota", "marks"]);
    expect(r.status, `no proof of eligibility must skip\n${r.stderr}`).toBe(3);
    expect(picked(r).reason).toBe("none");
  });

  caseOf("G13 a resume carries the selected route from its day record", f => {
    const over: Cfg = { allowedRoutes: ["opencode-go/free-a"] };
    writeCfg(f, over);
    writeFileSync(join(f.days, `${DATE}.json`), JSON.stringify({
      schema: 1, date: DATE, model: "free-a", reason: "widen", route: "opencode-go/free-a", run_ids: [],
    }, null, 2) + "\n");
    const r = spawnPick(["--catalog", f.catalog, "--served", f.served, "--date", DATE,
      "--runs-root", f.runs, "--pricing", f.pricing, "--day-dir", f.days, "--board", f.board]);
    expect(r.status, `the resume must run\n${r.stderr}`).toBe(0);
    const out = picked(r);
    expect(out.reason).toBe("resume");
    expect(out.model).toBe("free-a");
    expect(out.route).toBe("opencode-go/free-a");
  });
});
