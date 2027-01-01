// DAILY_PICK: one model per day, untested first, then the stalest (track
// daily_model_schedule). The selection rule lives here so it stays pure: it
// reads only its flags and its files — no environment value, no network, and
// no write. cron-daily.sh owns every write; pick-oracle.py is the independent
// second implementation of the same contract, and the DAILY_PICK line must
// equal the PICK_ORACLE line for the same inputs.
//
//   Selection mode:
//     tsx daily-pick.ts --public-catalog <file> --served <file> --date <YYYY-MM-DD>
//        [--runs-root <dir>] [--pricing <file>] [--day-dir <dir>]
//        [--board <benchmark.json>] [--exclude <id1,id2,...>]
//        [--routes <routes.json>] [--quota <ra-quota-status.json>]
//        [--skip-plan <plan1,plan2,...>] [--exclude-route <route1,route2,...>]
//        [--now <ISO timestamp>]
//     Defaults: <repo>/runs, harness/go-pricing.json, <repo>/reports/daily.
//   Run-list mode:
//     tsx daily-pick.ts --day-runs <id> --week <YYYYwWW>
//        [--runs-root <dir>] [--pricing <file>]
//
// The price table decides the rule. A table that declares
// `pick_min_requests_per_month` uses the pick list of spec D26 (the Go plan
// page): a model is on the list when `requests_unlimited` is true or
// `requests_per_month` is more than the minimum, and it holds no
// `superseded_by`. A `high_usage` or `batch` flag set to false keeps a model
// off the pick (D26 board filter, PM 2026-11-16). A table without the field
// keeps rule 4 and rule 5, so the synthetic tables of the older tests stay
// byte-for-byte.
//
// Exit 0 for a pick or a resume, 3 when no model is eligible, 2 for an input
// fault (one `daily-pick: <reason>` line on stderr, nothing on stdout).
// Ids compare in byte order (a < b).
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPricing, resolveGoModelId, type GoPricing } from "./go-cost.js";
import { readPublicCatalogFile } from "./go-catalog.js";
import { BENCH_TRACKS } from "./candidate-contract.js";
import {
  ARK_PROVIDER, ARK_ROUTE, CLAUDE_RESET_MS, MODEL_RE, isBannedMiniMaxM3, isClaudeModel,
  isGenericProvider, isSupportedRouteProvider,
} from "./provider-capabilities.js";

const REPO = resolve(fileURLToPath(import.meta.url), "../..");
const DEFAULT_RUNS = join(REPO, "runs");
const DEFAULT_PRICING = join(REPO, "harness", "go-pricing.json");
const DEFAULT_DAY_DIR = join(REPO, "reports", "daily");
const WEEK_TOKEN = /-(\d{4})w(\d{2})(?:-r\d+)?$/;

type Args = Record<string, string | undefined>;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// A free price record states all four base rates as explicit finite zeros.
// An absent, malformed, or non-zero field is never free. go-cost.ts:124-138
// also selects tier rates, so every alternative rate block must be zero too.
function zeroRates(value: unknown): boolean {
  if (!isRecord(value)) return false;
  for (const field of ["input", "output", "cacheRead", "cacheWrite"]) {
    const rate = value[field];
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate !== 0) return false;
  }
  return true;
}

function freePrice(spec: GoPricing["models"][string] | undefined): boolean {
  if (spec === undefined || !zeroRates(spec.rates)) return false;
  if (spec.peak_rates !== undefined && !zeroRates(spec.peak_rates)) return false;
  if (spec.tiers !== undefined) {
    if (!Array.isArray(spec.tiers)) return false;
    for (const tier of spec.tiers) if (!zeroRates(tier)) return false;
  }
  return true;
}

function fault(reason: string): never {
  console.error(`daily-pick: ${reason}`);
  process.exit(2);
}

function parseArgs(argv: string[]): Args {
  const args: Args = {};
  let pending: string | null = null;
  for (const arg of argv) {
    if (pending !== null) {
      args[pending] = arg;
      pending = null;
      continue;
    }
    if (arg === "--public-catalog" || arg === "--served" || arg === "--date" || arg === "--runs-root"
      || arg === "--pricing" || arg === "--day-dir" || arg === "--day-runs" || arg === "--week"
      || arg === "--board" || arg === "--exclude" || arg === "--routes" || arg === "--quota"
      || arg === "--skip-plan" || arg === "--exclude-route" || arg === "--now"
      || arg === "--providers") {
      pending = arg.slice(2).replaceAll("-", "_");
      continue;
    }
    fault(`unknown argument ${arg}`);
  }
  if (pending !== null) fault(`--${pending} requires a value`);
  return args;
}

// The ISO week token `<YYYY>w<WW>` of a UTC date, and the Sunday of one.
function isoWeek(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}w${String(week).padStart(2, "0")}`;
}

function sundayOfIsoWeek(week: string): string {
  const match = /^(\d{4})w(\d{2})$/.exec(week);
  if (!match) fault(`invalid week token ${week}`);
  const jan4 = new Date(Date.UTC(Number(match[1]), 0, 4));
  const day = jan4.getUTCDay() || 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() + 1 - day);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + (Number(match[2]) - 1) * 7 + 6);
  return sunday.toISOString().slice(0, 10);
}

function parseDay(value: string | undefined, flag: string): string {
  if (value === undefined) fault(`--${flag} is required`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) fault(`invalid date ${value}`);
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) fault(`invalid date ${value}`);
  return value;
}

function requireDir(value: string | undefined, label: string, fallback: string): string {
  const dir = value ?? fallback;
  if (!existsSync(dir) || !statSync(dir).isDirectory()) fault(`${label} ${dir} is missing`);
  return dir;
}

// The board file of spec D23: the ranked ids (`models[].id`) and the history
// ids (`history.models[].id`). A board that does not exist yet counts as
// empty, so the job can pass the file before the first publish (D23).
type BoardEntry = { route?: string; runs: Map<string, string> };
type Board = {
  ranked: Set<string>; history: Set<string>; entries: Map<string, BoardEntry>;
  routes: Map<string, BoardEntry>;
};

// The date of a published run id: the Sunday of its ISO week, else the zero
// date. The board holds run ids in `repeats.runs` and in `sources`.
function publishedRunDate(runId: string): string {
  const token = WEEK_TOKEN.exec(runId);
  return token ? sundayOfIsoWeek(`${token[1]}w${token[2]}`) : "0000-00-00";
}

// A board source may write the same run id as `runs/<id>`. Day records and the
// local run scan use the bare id. Normalize so one run keeps one date.
function boardRunId(value: string): string {
  return value.startsWith("runs/") ? value.slice(5) : value;
}

function routeKey(route: string): string {
  return route.split("#")[0];
}

function loadBoard(value: string | undefined, provider = "opencode-go"): Board | null {
  if (value === undefined || value === "") return null;
  const board: Board = {
    ranked: new Set<string>(), history: new Set<string>(), entries: new Map<string, BoardEntry>(),
    routes: new Map<string, BoardEntry>(),
  };
  if (!existsSync(value)) return board;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(value, "utf8"));
  } catch {
    fault(`the board file ${value} is not JSON`);
  }
  if (!isRecord(parsed)) return board;
  const ranked = Array.isArray(parsed.models) ? parsed.models : [];
  for (const entry of ranked) {
    if (!isRecord(entry) || typeof entry.id !== "string") continue;
    const id = entry.id;
    board.ranked.add(id);
    const runs = new Map<string, string>();
    const repeats = isRecord(entry.repeats) ? entry.repeats.runs : undefined;
    for (const run of Array.isArray(repeats) ? repeats : []) {
      if (typeof run === "string") {
        const id = boardRunId(run);
        runs.set(id, publishedRunDate(id));
      }
    }
    if (isRecord(entry.sources)) {
      for (const source of Object.values(entry.sources)) {
        if (typeof source === "string") {
          const id = boardRunId(source);
          runs.set(id, publishedRunDate(id));
        }
      }
    }
    const route = typeof entry.provider_model === "string"
      ? routeKey(entry.provider_model)
      : `${provider}/${id}`;
    const row: BoardEntry = {
      route,
      runs,
    };
    board.entries.set(id, row);
    if (route !== "") board.routes.set(route, row);
  }
  const history = isRecord(parsed.history) ? parsed.history.models : undefined;
  const historyModels = Array.isArray(history) ? history : [];
  for (const entry of historyModels) {
    if (isRecord(entry) && typeof entry.id === "string") board.history.add(entry.id);
  }
  return board;
}

// The refill path of task 2.3: when the high-use pick is empty, re-test the
// oldest board entry that survives the selector's own exclusions and has a
// free price record. Dates merge per run id from the board and the local runs.
// A day record is authoritative for its run id; the latest date per model
// wins. No widen, policy, or quota rule applies here.
function oldestBoardEntry(
  board: Board | null, provider: string, isFree: (id: string) => boolean, blocked: Set<string>,
  rundate: Map<string, string>, localRuns: Map<string, Map<string, string>>,
): { model: string; route: string; date: string } | null {
  if (board === null) return null;
  const rows: Array<{ model: string; route: string; date: string }> = [];
  for (const [model, entry] of board.entries) {
    if (blocked.has(model)) continue;
    let date = "0000-00-00";
    for (const [runId, published] of entry.runs) {
      const runDate = rundate.get(runId) ?? published;
      if (runDate > date) date = runDate;
    }
    for (const [runId, runDate] of localRuns.get(model) ?? []) {
      const effective = rundate.get(runId) ?? runDate;
      if (effective > date) date = effective;
    }
    // An entry with no dated run has no last test date, so it cannot be
    // re-tested. The old empty-pick skip still applies to such a board.
    if (date === "0000-00-00") continue;
    if (!isFree(model)) continue;
    rows.push({ model, route: entry.route ?? `${provider}/${model}`, date });
  }
  rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return byteOrder(a.model, b.model);
  });
  return rows[0] ?? null;
}

type DayFault = { model?: string; route?: string; plan?: string; reason?: string };
type DayRecord = {
  date: string; model?: string; route?: string; plan?: string; run_ids: string[];
  faults?: DayFault[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Every *.json in the day directory must be a valid record (spec 5.4): an
// invalid record of any date is an input fault, so a broken write stops the
// job instead of silently changing the run dates.
function loadDayRecords(dayDir: string): DayRecord[] {
  if (!existsSync(dayDir)) return [];
  const records: DayRecord[] = [];
  for (const name of readdirSync(dayDir).sort(byteOrder)) {
    if (!name.endsWith(".json")) continue;
    const path = join(dayDir, name);
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      fault(`day record ${name} is not JSON`);
    }
    const rec = parsed as Record<string, unknown>;
    if (!isRecord(rec) || typeof rec.date !== "string" || !Array.isArray(rec.run_ids)
      || !rec.run_ids.every((id) => typeof id === "string")) {
      fault(`day record ${name} has no date string or run_ids array`);
    }
    const faults = Array.isArray(rec.faults)
      ? rec.faults.filter(isRecord).map((entry) => ({
        model: typeof entry.model === "string" ? entry.model : undefined,
        route: typeof entry.route === "string" ? entry.route : undefined,
        plan: typeof entry.plan === "string" ? entry.plan : undefined,
        reason: typeof entry.reason === "string" ? entry.reason : undefined,
      }))
      : [];
    records.push({
      date: rec.date,
      model: rec.model as string | undefined,
      route: typeof rec.route === "string" ? rec.route : undefined,
      plan: typeof rec.plan === "string" ? rec.plan : undefined,
      run_ids: rec.run_ids as string[],
      ...(faults.length > 0 ? { faults } : {}),
    });
  }
  return records;
}

// The date of one OpenCode run: the latest day record that lists the run id,
// else the Sunday of the ISO week in the run id, else the zero date. A
// directory time is never a test date (spec EV6).
type RunScan = {
  last: Map<string, string>;
  weeks: Map<string, Set<string>>;
  byModel: Map<string, Map<string, string>>;
  lastRoute: Map<string, string>;
  weeksRoute: Map<string, Set<string>>;
  runsByRoute: Map<string, Map<string, string>>;
};

function scanRuns(runsRoot: string, pricing: GoPricing, rundate: Map<string, string>): RunScan {
  const last = new Map<string, string>();
  const weeks = new Map<string, Set<string>>();
  const byModel = new Map<string, Map<string, string>>();
  const lastRoute = new Map<string, string>();
  const weeksRoute = new Map<string, Set<string>>();
  const runsByRoute = new Map<string, Map<string, string>>();
  const goProvider = String(pricing.provider ?? "opencode-go");
  for (const name of readdirSync(runsRoot).sort(byteOrder)) {
    const provenancePath = join(runsRoot, name, "artifacts", "provenance.json");
    if (!existsSync(provenancePath) || !statSync(provenancePath).isFile()) continue;
    let provenance: unknown;
    try {
      provenance = JSON.parse(readFileSync(provenancePath, "utf8"));
    } catch {
      continue; // a run whose provenance.json is not JSON leaves its model untested
    }
    if (!isRecord(provenance)) continue;
    const executor = provenance.executor;
    if (!isRecord(executor) || executor.kind !== "opencode") continue;
    if (typeof provenance.model !== "string" || provenance.model === "") continue;
    const rawModel = routeKey(provenance.model);
    let route: string;
    let model: string | null;
    if (rawModel.includes("/")) {
      route = rawModel;
      const separator = route.indexOf("/");
      const routeProvider = route.slice(0, separator);
      const bare = route.slice(separator + 1);
      if (routeProvider === goProvider) {
        model = resolveGoModelId(bare, pricing) ?? resolveGoModelId(rawModel, pricing);
        if (model === null) continue;
      } else {
        model = bare;
      }
    } else {
      model = resolveGoModelId(rawModel, pricing);
      if (model === null) continue;
      route = `${goProvider}/${model}`;
    }
    if (model === "" || route === "") continue;
    if (provenance.arm !== "a" && provenance.arm !== "b") continue;
    if (typeof provenance.track !== "string" || !BENCH_TRACKS.includes(provenance.track as never)) continue;
    const token = WEEK_TOKEN.exec(name);
    let date: string;
    if (rundate.has(name)) {
      date = rundate.get(name)!;
    } else if (token) {
      date = sundayOfIsoWeek(`${token[1]}w${token[2]}`);
    } else {
      date = "0000-00-00";
    }
    const routeProvider = route.slice(0, route.indexOf("/"));
    if (routeProvider === goProvider) {
      const previous = last.get(model) ?? "";
      if (date > previous) last.set(model, date);
      const runs = byModel.get(model) ?? new Map<string, string>();
      runs.set(name, date);
      byModel.set(model, runs);
      if (token) {
        const set = weeks.get(model) ?? new Set<string>();
        set.add(`${token[1]}w${token[2]}`);
        weeks.set(model, set);
      }
    }
    const previousRoute = lastRoute.get(route) ?? "";
    if (date > previousRoute) lastRoute.set(route, date);
    const routeRuns = runsByRoute.get(route) ?? new Map<string, string>();
    routeRuns.set(name, date);
    runsByRoute.set(route, routeRuns);
    if (token) {
      const set = weeksRoute.get(route) ?? new Set<string>();
      set.add(`${token[1]}w${token[2]}`);
      weeksRoute.set(route, set);
    }
  }
  return { last, weeks, byModel, lastRoute, weeksRoute, runsByRoute };
}

// Run-list mode: the sorted run ids of the OpenCode runs of one model in one
// ISO week. Pi runs, local runs, and other weeks or models never appear.
function runList(args: Args): never {
  const week = args.week;
  if (week === undefined) fault("--week is required");
  if (!/^\d{4}w\d{2}$/.test(week)) fault(`invalid week token ${week}`);
  const runsRoot = requireDir(args.runs_root, "runs root", DEFAULT_RUNS);
  let pricing: GoPricing;
  try {
    pricing = loadPricing(args.pricing ?? DEFAULT_PRICING).pricing;
  } catch (error) {
    fault(`cannot read the price table: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
  }
  const ids: string[] = [];
  for (const name of readdirSync(runsRoot).sort(byteOrder)) {
    const provenancePath = join(runsRoot, name, "artifacts", "provenance.json");
    if (!existsSync(provenancePath) || !statSync(provenancePath).isFile()) continue;
    let provenance: unknown;
    try {
      provenance = JSON.parse(readFileSync(provenancePath, "utf8"));
    } catch {
      continue;
    }
    if (!isRecord(provenance)) continue;
    const executor = provenance.executor;
    if (!isRecord(executor) || executor.kind !== "opencode") continue;
    const ref = args.day_runs ?? "";
    if (typeof provenance.model !== "string") continue;
    if (ref.includes("/")) {
      if (routeKey(provenance.model) !== routeKey(ref)) continue;
    } else {
      const model = resolveGoModelId(provenance.model, pricing);
      if (model !== ref) continue;
    }
    if (provenance.arm !== "a" && provenance.arm !== "b") continue;
    if (typeof provenance.track !== "string" || !BENCH_TRACKS.includes(provenance.track as never)) continue;
    const token = WEEK_TOKEN.exec(name);
    if (token && `${token[1]}w${token[2]}` === week) ids.push(name);
  }
  ids.sort(byteOrder);
  console.log(JSON.stringify(ids));
  process.exit(0);
}

type ProviderState = { ok: boolean; reason: string };
type Readiness = Map<string, ProviderState>;

type PlanRouteConfig = {
  allowedRoutes: string[];
  routeToPlan: Record<string, string>;
  planSources: Record<string, string>;
};

type PlanInput = {
  config: PlanRouteConfig;
  status: Record<string, unknown>;
  skipPlans: Set<string>;
  excludeRoutes: Set<string>;
  readiness: Readiness;
};

type PlanCtx = {
  input: PlanInput;
  live: Set<string>;
  served: Set<string>;
  publicPriced: (id: string) => boolean;
  board: Board | null;
  excluded: Set<string>;
  faultRoutes: Set<string>;
  week: string;
  weeksRoute: Map<string, Set<string>>;
  runsByRoute: Map<string, Map<string, string>>;
  lastRoute: Map<string, string>;
  nowMs: number;
};

type PlanVerdict = {
  ok: boolean;
  reason: string;
  plan: string;
  canonical: string;
  source: string;
};

function splitRoute(route: string): { provider: string; model: string } | null {
  const base = routeKey(route);
  const separator = base.indexOf("/");
  if (separator < 1 || separator === base.length - 1) return null;
  return { provider: base.slice(0, separator), model: base.slice(separator + 1) };
}

function routePlan(route: string, config: PlanRouteConfig): string | null {
  const table = config.routeToPlan;
  if (typeof table[route] === "string") return table[route];
  let best = "";
  for (const key of Object.keys(table)) {
    if (key.endsWith("/") && route.startsWith(key) && key.length > best.length) best = key;
  }
  return best === "" ? null : table[best];
}

function recordFaultRoute(
  fault: DayFault, record: DayRecord, config: PlanRouteConfig | null,
): string | null {
  if (typeof fault.route === "string" && fault.route !== "") return routeKey(fault.route);
  if (config === null || typeof fault.model !== "string" || fault.model === "") return null;
  for (const raw of config.allowedRoutes) {
    const route = routeKey(raw);
    const parts = splitRoute(route);
    if (parts === null || parts.model !== fault.model) continue;
    if (typeof fault.plan === "string" && fault.plan !== "" && routePlan(route, config) !== fault.plan) continue;
    return route;
  }
  if (typeof record.route === "string" && record.route !== "") return routeKey(record.route);
  return null;
}

function todayFaults(
  record: DayRecord | undefined, config: PlanRouteConfig | null,
): { routes: Set<string>; models: Set<string> } {
  const routes = new Set<string>();
  const models = new Set<string>();
  if (record === undefined || !Array.isArray(record.faults)) return { routes, models };
  for (const fault of record.faults) {
    if (typeof fault.model === "string" && fault.model !== "") models.add(fault.model);
    if (typeof fault.route === "string" && fault.route !== "") {
      routes.add(routeKey(fault.route));
      const bare = splitRoute(fault.route)?.model;
      if (bare !== undefined && bare !== "") models.add(bare);
      continue;
    }
    const route = recordFaultRoute(fault, record, config);
    if (route !== null) {
      routes.add(route);
      const bare = splitRoute(route)?.model;
      if (bare !== undefined && bare !== "") models.add(bare);
    }
  }
  return { routes, models };
}

function planAllowsRoute(route: string, config: PlanRouteConfig): boolean {
  const base = routeKey(route);
  return config.allowedRoutes.some((raw) => routeKey(raw) === base);
}

function planInfo(plan: string, config: PlanRouteConfig): { source: string; canonical: string } | null {
  let source: unknown = config.planSources[plan];
  let canonical = plan;
  const seen = new Set<string>([plan]);
  while (typeof source === "string" && source.startsWith("alias:")) {
    canonical = source.slice(6);
    if (seen.has(canonical)) return null;
    seen.add(canonical);
    source = config.planSources[canonical];
  }
  if (typeof source !== "string" || source === "") return null;
  return { source, canonical };
}

function loadReadiness(value: string | undefined): Readiness {
  const map: Readiness = new Map();
  if (value === undefined || value === "") return map;
  if (!existsSync(value)) fault(`the providers file ${value} is missing`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(value, "utf8"));
  } catch {
    fault(`the providers file ${value} is not JSON`);
  }
  if (!isRecord(parsed)) fault("the providers file must be a JSON object");
  const root = isRecord(parsed.providers) ? parsed.providers : parsed;
  if (!isRecord(root)) fault("the providers file must hold a providers object");
  for (const [key, entry] of Object.entries(root)) {
    if (!isRecord(entry)) continue;
    const state = typeof entry.state === "string" ? entry.state : typeof entry.status === "string" ? entry.status : "";
    const ok = entry.ok === true || entry.ready === true || state === "ready" || state === "available" || state === "ok";
    const reason = ok ? "" : typeof entry.reason === "string" && entry.reason !== ""
      ? entry.reason : state !== "" ? state : "unavailable-provider";
    map.set(key, { ok, reason });
  }
  return map;
}

function readinessFor(route: string, provider: string, input: PlanInput): ProviderState | null {
  return input.readiness.get(routeKey(route)) ?? input.readiness.get(provider) ?? null;
}

function executorSkipReason(route: string, provider: string, input: PlanInput): string | null {
  const status = readinessFor(route, provider, input);
  if (status !== null && !status.ok) return status.reason;
  if (provider === "opencode-go" || provider === "opencode") return null;
  if (provider === ARK_PROVIDER) return route === ARK_ROUTE ? null : "unsupported-provider";
  if (isGenericProvider(provider)) return null;
  return "unsupported-provider";
}

function loadPlanInput(args: Args): { input: PlanInput; nowMs: number } | null {
  if (args.routes === undefined && args.quota === undefined) return null;
  const routesPath = requireFile(args.routes, "routes");
  const quotaPath = requireFile(args.quota, "quota");
  let rawConfig: unknown;
  let rawStatus: unknown;
  try {
    rawConfig = JSON.parse(readFileSync(routesPath, "utf8"));
  } catch {
    fault(`the routes file ${routesPath} is not JSON`);
  }
  try {
    rawStatus = JSON.parse(readFileSync(quotaPath, "utf8"));
  } catch {
    fault(`the quota file ${quotaPath} is not JSON`);
  }
  if (!isRecord(rawConfig)) fault("the routes file must be a JSON object");
  if (!isRecord(rawStatus)) fault("the quota file must be a JSON object");
  const allowedRaw = rawConfig.allowedRoutes;
  const allowedRoutes = Array.isArray(allowedRaw)
    ? allowedRaw.filter((value): value is string => typeof value === "string")
    : [];
  const routeToPlan = isRecord(rawConfig.routeToPlan)
    ? Object.fromEntries(Object.entries(rawConfig.routeToPlan)
      .filter(([, value]) => typeof value === "string")) as Record<string, string>
    : {};
  const planSources = isRecord(rawConfig.planSources)
    ? Object.fromEntries(Object.entries(rawConfig.planSources)
      .filter(([, value]) => typeof value === "string")) as Record<string, string>
    : {};
  const splitList = (value: string | undefined): Set<string> => new Set(
    (value ?? "").split(",").map((entry) => entry.trim()).filter((entry) => entry !== ""),
  );
  const now = args.now ?? "0000-01-01T00:00:00Z";
  return {
    input: {
      config: { allowedRoutes, routeToPlan, planSources },
      status: rawStatus,
      skipPlans: splitList(args.skip_plan),
      excludeRoutes: new Set([...splitList(args.exclude_route)].map((route) => routeKey(route))),
      readiness: loadReadiness(args.providers),
    },
    nowMs: Date.parse(now),
  };
}

type VerdictOptions = { allowTested?: boolean; allowThisWeek?: boolean };

function claudePlanName(plan: string | null): boolean {
  return plan !== null && /^claude(?:-|$)/.test(plan);
}

function planVerdict(route: string, ctx: PlanCtx, options: VerdictOptions = {}): PlanVerdict {
  const base = routeKey(route);
  const parts = splitRoute(base);
  const fallbackPlan = parts === null ? "" : routePlan(base, ctx.input.config) ?? "";
  if (parts === null) return { ok: false, reason: "bad-route", plan: fallbackPlan, canonical: "", source: "" };
  const { provider, model } = parts;
  const plan = routePlan(base, ctx.input.config);
  if (isBannedMiniMaxM3(model)) {
    return { ok: false, reason: "minimax-m3-banned", plan: plan ?? "", canonical: "", source: "" };
  }
  const info = plan === null ? null : planInfo(plan, ctx.input.config);
  const canonical = info?.canonical ?? plan ?? "";
  const source = info?.source ?? "";
  const claudePlan = claudePlanName(plan);
  const claudeProvider = provider === "claude-agent" || /^claude(?:-|$)/.test(provider);
  if ((isClaudeModel(model) || claudePlan || claudeProvider) && !(Number.isFinite(ctx.nowMs) && ctx.nowMs >= CLAUDE_RESET_MS)) {
    return { ok: false, reason: "claude-reset", plan: plan ?? "", canonical, source };
  }
  if (plan === null) return { ok: false, reason: "no-plan", plan: "", canonical: "", source: "" };
  if (info === null) return { ok: false, reason: "no-plan-source", plan, canonical, source: "" };
  if (!MODEL_RE.test(model)) return { ok: false, reason: "bad-model", plan, canonical, source };
  if (ctx.faultRoutes.has(base)) return { ok: false, reason: "faulted", plan, canonical, source };
  const executorReason = executorSkipReason(base, provider, ctx.input);
  if (executorReason !== null) return { ok: false, reason: executorReason, plan, canonical, source };
  if (provider === "opencode" && source !== "free") {
    return { ok: false, reason: "unsupported-plan", plan, canonical, source };
  }
  const statusEntry = isRecord(ctx.input.status[plan])
    ? ctx.input.status[plan]
    : isRecord(ctx.input.status[canonical]) ? ctx.input.status[canonical] : null;
  if (!isRecord(statusEntry)) return { ok: false, reason: "plan-unknown", plan, canonical, source };
  if (statusEntry.state !== "GO") {
    return { ok: false, reason: statusEntry.state === "WAIT" ? "plan-wait" : "plan-unknown", plan, canonical, source };
  }
  if (source !== "free" && (ctx.input.skipPlans.has(plan) || ctx.input.skipPlans.has(canonical))) {
    return { ok: false, reason: canonical === "opencode-go" ? "go-guard" : "plan-skipped", plan, canonical, source };
  }
  if (provider === "opencode-go") {
    if (!ctx.live.has(model)) return { ok: false, reason: "not-in-catalog", plan, canonical, source };
    if (!ctx.served.has(base)) return { ok: false, reason: "not-served", plan, canonical, source };
    if (!ctx.publicPriced(model)) return { ok: false, reason: "unpriced", plan, canonical, source };
  } else if (provider === "opencode") {
    if (!ctx.served.has(base)) return { ok: false, reason: "not-served", plan, canonical, source };
  }
  if (ctx.input.excludeRoutes.has(base) || ctx.excluded.has(model)) {
    return { ok: false, reason: "excluded", plan, canonical, source };
  }
  if (!options.allowThisWeek && ctx.weeksRoute.get(base)?.has(ctx.week)) {
    return { ok: false, reason: "this-week", plan, canonical, source };
  }
  if (!options.allowTested && (ctx.board?.routes.has(base) || ctx.runsByRoute.has(base))) {
    return { ok: false, reason: "tested", plan, canonical, source };
  }
  return { ok: true, reason: "ok", plan, canonical, source };
}

type WidenRow = { route: string; model: string; plan: string; decision: "pick" | "skip"; reason?: string };
type PlanPick = { route: string; model: string; plan: string; source: string };

type UnavailableRow = { route: string; model: string; plan: string; reason: string };

function routeEligible(route: string, ctx: PlanCtx, checkReadiness: boolean, checkFaults = true): boolean {
  const base = routeKey(route);
  const parts = splitRoute(base);
  if (parts === null) return false;
  const { provider, model } = parts;
  if (!MODEL_RE.test(model)) return false;
  if (isBannedMiniMaxM3(model)) return false;
  const plan = routePlan(base, ctx.input.config);
  const claudeProvider = provider === "claude-agent" || /^claude(?:-|$)/.test(provider);
  if ((isClaudeModel(model) || claudePlanName(plan) || claudeProvider)
    && !(Number.isFinite(ctx.nowMs) && ctx.nowMs >= CLAUDE_RESET_MS)) return false;
  if (!isSupportedRouteProvider(base)) return false;
  if (checkReadiness && executorSkipReason(base, provider, ctx.input) !== null) return false;
  if (checkFaults && ctx.faultRoutes.has(base)) return false;
  if (ctx.board?.routes.has(base) || ctx.runsByRoute.has(base)) return false;
  if (ctx.input.excludeRoutes.has(base) || ctx.excluded.has(model)) return false;
  if (ctx.weeksRoute.get(base)?.has(ctx.week)) return false;
  if (plan === null) return false;
  const info = planInfo(plan, ctx.input.config);
  if (info === null) return false;
  if (provider === "opencode" && info.source !== "free") return false;
  if (provider === "opencode-go") {
    if (!ctx.live.has(model) || !ctx.served.has(base) || !ctx.publicPriced(model)) return false;
  } else if (provider === "opencode") {
    if (!ctx.served.has(base)) return false;
  }
  return true;
}

function routeDue(route: string, ctx: PlanCtx): boolean {
  return routeEligible(route, ctx, true, false);
}

function widenCandidates(ctx: PlanCtx): {
  rows: WidenRow[]; pick: PlanPick | null; due: boolean; unavailable: UnavailableRow[];
} {
  const routes: string[] = [];
  for (const raw of ctx.input.config.allowedRoutes) {
    const route = routeKey(raw);
    if (route !== "" && !routes.includes(route)) routes.push(route);
  }
  const rows: WidenRow[] = [];
  const unavailable: UnavailableRow[] = [];
  let pick: PlanPick | null = null;
  let due = false;
  for (const route of routes) {
    const parts = splitRoute(route);
    const model = parts?.model ?? "";
    const provider = parts?.provider ?? "";
    const plan = planForRouteOrEmpty(route, ctx.input.config);
    if (routeDue(route, ctx)) due = true;
    if (routeEligible(route, ctx, false)) {
      const status = readinessFor(route, provider, ctx.input);
      const readyReason = status !== null && !status.ok ? status.reason
        : executorSkipReason(route, provider, ctx.input);
      if (readyReason !== null) unavailable.push({ route, model, plan, reason: readyReason });
    }
    const verdict = planVerdict(route, ctx);
    if (verdict.ok) {
      if (pick === null) pick = { route, model, plan: verdict.plan, source: verdict.source };
      rows.push({ route, model, plan: verdict.plan, decision: "pick" });
    } else {
      rows.push({ route, model, plan, decision: "skip", reason: verdict.reason });
    }
  }
  return { rows, pick, due, unavailable };
}

function planForRouteOrEmpty(route: string, config: PlanRouteConfig): string {
  return routePlan(route, config) ?? "";
}

function oldestPlanEntry(ctx: PlanCtx, provider: string): { model: string; route: string; date: string } | null {
  if (ctx.board === null) return null;
  const rows: Array<{ model: string; route: string; date: string }> = [];
  for (const [id, entry] of ctx.board.entries) {
    const route = routeKey(entry.route ?? `${provider}/${id}`);
    const verdict = planVerdict(route, ctx, { allowTested: true });
    if (!verdict.ok) continue;
    let date = ctx.lastRoute.get(route) ?? "0000-00-00";
    for (const [runId, published] of entry.runs) {
      const runDate = ctx.runsByRoute.get(route)?.get(runId) ?? published;
      if (runDate > date) date = runDate;
    }
    for (const [runId, runDate] of ctx.runsByRoute.get(route) ?? []) {
      if (runDate > date) date = runDate;
    }
    if (date === "0000-00-00") continue;
    const parts = splitRoute(route);
    rows.push({ model: parts?.model ?? id, route, date });
  }
  rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const modelOrder = byteOrder(a.model, b.model);
    return modelOrder !== 0 ? modelOrder : byteOrder(a.route, b.route);
  });
  return rows[0] ?? null;
}

function selection(args: Args): never {
  const date = parseDay(args.date, "date");
  const week = isoWeek(date);
  const runsRoot = requireDir(args.runs_root, "runs root", DEFAULT_RUNS);
  const dayDir = args.day_dir ?? DEFAULT_DAY_DIR;
  // D26: `--exclude` keeps the tried models out of the pick and the order.
  const excluded = new Set(
    (args.exclude ?? "").split(",").map((id) => id.trim()).filter((id) => id !== ""),
  );
  const planLoaded = loadPlanInput(args);

  let pricing: GoPricing;
  try {
    pricing = loadPricing(args.pricing ?? DEFAULT_PRICING).pricing;
  } catch (error) {
    fault(`cannot read the price table: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
  }
  const models = pricing.models;
  const provider = String(pricing.provider ?? "opencode-go");
  // The D26 pick list is active only when the table declares its minimum. A
  // synthetic or older table without the field keeps rule 4 and rule 5.
  const pickMinRaw = pricing.pick_min_requests_per_month;
  const pickMin = typeof pickMinRaw === "number" && Number.isFinite(pickMinRaw) ? pickMinRaw : null;

  let publicCatalog: ReturnType<typeof readPublicCatalogFile>;
  const publicCatalogPath = requireFile(args.public_catalog, "public-catalog");
  try {
    publicCatalog = readPublicCatalogFile(publicCatalogPath, { quiet: true });
  } catch (error) {
    fault(error instanceof Error ? error.message.split("\n")[0] : String(error));
  }
  // `live` holds every chat id of the public catalog. A row without a valid
  // price stays live and counts as unpriced.
  const live = [...new Set(publicCatalog.live)];
  if (live.length === 0) fault("the public catalog has no live chat models");
  const publicPriced = (id: string): boolean => Object.hasOwn(publicCatalog.catalog.models, id);
  // A free model has explicit zero public prices. A public paid price beats a
  // frozen free entry. A model that the public file does not hold falls back
  // to the frozen table.
  const freeModel = (id: string): boolean => {
    if (publicPriced(id)) {
      const row = publicCatalog.catalog.models[id];
      return zeroRates(row.rates) && row.tiers.every((tier) => zeroRates(tier));
    }
    return freePrice(Object.hasOwn(models, id) ? models[id] : undefined);
  };

  const served = new Set(
    readFileSync(requireFile(args.served, "served"), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== ""),
  );
  if (served.size === 0) fault("the served list is empty");
  const safeRunId = (id: string): boolean =>
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && !id.includes("..");

  const records = loadDayRecords(dayDir);
  const today = records.find((record) => record.date === date);
  const faultInfo = todayFaults(today, planLoaded === null ? null : planLoaded.input.config);
  const todayModelFaulted = (today?.faults ?? []).some((fault) => {
    const faultModel = typeof fault.model === "string" ? fault.model : undefined;
    const faultRoute = typeof fault.route === "string" ? routeKey(fault.route) : undefined;
    if (today?.model && faultModel === today.model) return true;
    if (today?.route && faultRoute && routeKey(today.route) === faultRoute) return true;
    if (today?.model && faultRoute && splitRoute(faultRoute)?.model === today.model) return true;
    return false;
  });
  const excludedAll = planLoaded === null
    ? new Set([...excluded, ...faultInfo.models])
    : excluded;
  // D26: the selector resumes from the day record only when the exclude list
  // is empty. It resumes only while every pick restriction still passes: the
  // plan has room, the model is not banned, the Claude gate is open, and the
  // executor and credential are available. Else the day takes another plan.
  if (today && excluded.size === 0 && planLoaded === null && !todayModelFaulted) {
    const resume: Record<string, unknown> = { schema: 1, date, week, model: today.model, reason: "resume" };
    if (today.route !== undefined) resume.route = today.route;
    if (today.plan !== undefined) resume.plan = today.plan;
    console.log(JSON.stringify(resume));
    console.error(`DAILY_PICK date=${date} model=${today.model} reason=resume`);
    process.exit(0);
  }

  const rundate = new Map<string, string>();
  for (const record of records) {
    for (const runId of record.run_ids) {
      const previous = rundate.get(runId) ?? "";
      if (record.date > previous) rundate.set(runId, record.date);
    }
  }

  const { last, weeks, byModel, lastRoute, weeksRoute, runsByRoute } = scanRuns(runsRoot, pricing, rundate);
  const board = loadBoard(args.board, provider);
  const planCtx: PlanCtx | null = planLoaded === null ? null : {
    input: planLoaded.input,
    live: new Set(live),
    served,
    publicPriced,
    board,
    excluded,
    faultRoutes: faultInfo.routes,
    week,
    weeksRoute,
    runsByRoute,
    lastRoute,
    nowMs: planLoaded.nowMs,
  };

  if (today && excluded.size === 0 && planCtx !== null && today.model) {
    const route = today.route ?? `${provider}/${today.model}`;
    const verdict = route.includes("/") && planAllowsRoute(route, planCtx.input.config)
      ? planVerdict(route, planCtx, { allowTested: true, allowThisWeek: true })
      : { ok: false, reason: "bad-route", plan: "", canonical: "", source: "" };
    if (verdict.ok) {
      const resume: Record<string, unknown> = { schema: 1, date, week, model: today.model, reason: "resume" };
      resume.route = today.route ?? routeKey(route);
      resume.plan = today.plan ?? verdict.plan;
      console.log(JSON.stringify(resume));
      console.error(`DAILY_PICK date=${date} model=${today.model} reason=resume`
        + ` route=${String(resume.route)} plan=${String(resume.plan)}`);
      process.exit(0);
    }
  }

  // A served model matches an exact line <provider>/<id>; a substring is a
  // defect (case 6.1.11). The excluded lists sort in byte order.
  const unpriced = [...new Set(publicCatalog.unpriced)].sort(byteOrder);
  const gone = Object.keys(models).filter((id) => !live.includes(id)).sort(byteOrder);
  // The served list proves a Go run path. A separate price-policy row does
  // not prove a run path and does not gate a served Go model.
  const hasRunPath = (id: string): boolean =>
    provider === "opencode-go" && safeRunId(id) && served.has(`${provider}/${id}`);
  const priced = live.filter(hasRunPath).sort(byteOrder);
  const unservable = live.filter((id) => publicPriced(id) && !served.has(`${provider}/${id}`)).sort(byteOrder);
  const requests = (id: string): number => {
    const value = models[id]?.requests_per_month;
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  };
  // Rule 4 order: requests highest first, then the id in byte order.
  const byRequests = (a: string, b: string): number => {
    const ra = requests(a);
    const rb = requests(b);
    if (ra !== rb) return rb - ra;
    return byteOrder(a, b);
  };
  // Rule 5 order: last test date oldest first, then requests highest first,
  // then the id in byte order.
  const byStalest = (a: string, b: string): number => {
    const la = last.get(a) ?? "0000-00-00";
    const lb = last.get(b) ?? "0000-00-00";
    if (la !== lb) return la < lb ? -1 : 1;
    return byRequests(a, b);
  };

  if (pickMin === null) {
    // Rule 4 and rule 5 stay apart. An untested candidate has no run at all,
    // so it has no last test date. A tested candidate whose run id has no week
    // token has the zero date. That candidate competes in the stalest set only.
    const candidates = priced;
    const thisWeek = candidates.filter((id) => weeks.get(id)?.has(week)).sort(byteOrder);
    const eligible = candidates.filter((id) => !weeks.get(id)?.has(week) && !excludedAll.has(id));
    const untested = eligible.filter((id) => !last.has(id));
    const tested = eligible.filter((id) => last.has(id));
    untested.sort(byRequests);
    tested.sort(byStalest);
    // The order holds every eligible candidate. The pick is the first one.
    const ranked = untested.length > 0 ? [...untested, ...tested] : tested;

    const order = ranked.map((id) => ({
      model: id,
      last_test: last.get(id) ?? null,
      requests_per_month: requests(id),
    }));

    const pick = ranked[0] ?? null;
    const reason = pick === null ? "none" : last.has(pick) ? "stalest" : "untested";
    const output = {
      schema: 1,
      date,
      week,
      model: pick,
      reason,
      last_test: pick === null ? null : last.get(pick) ?? null,
      counts: { live: live.length, candidates: candidates.length, eligible: eligible.length, untested: untested.length },
      excluded: { unpriced, gone, unservable, this_week: thisWeek },
      order,
    };
    console.log(JSON.stringify(output));
    console.error(`DAILY_PICK date=${date} model=${pick ?? "none"} reason=${reason}`
      + ` last_test=${output.last_test ?? "none"} candidates=${candidates.length}`
      + ` eligible=${eligible.length} untested=${untested.length}`);
    process.exit(pick === null ? 3 : 0);
  }

  // The pick list of D26. A model at or under the minimum is never on the
  // list, and a superseded model is never on the list.
  const onList = (id: string): boolean => {
    const spec = models[id];
    if (!spec) return true;
    if (spec.superseded_by) return false;
    if (spec.requests_unlimited === true) return true;
    const rpm = spec.requests_per_month;
    return typeof rpm === "number" && Number.isFinite(rpm) && rpm > pickMin;
  };
  // The board filter of D26 (PM 2026-11-16): a candidate is on the OpenCode
  // Go high-use list when `high_usage` and `batch` are set, the same filter as
  // `batch_models` in export-site-data.py. A missing flag counts as set, so
  // the synthetic tables of the older cases keep their candidates.
  const onHighUse = (id: string): boolean => {
    const spec = models[id];
    return spec?.high_usage !== false && spec?.batch !== false;
  };
  // The list order: unlimited models first in page order, then the counts
  // highest first, equal counts in page order, then the id in byte order.
  const listKey = (id: string): [number, number, number, number, string] => {
    const spec = models[id];
    const unlimited = spec?.requests_unlimited === true;
    const order = typeof spec?.page_order === "number" && Number.isFinite(spec.page_order)
      ? spec.page_order
      : null;
    return [
      unlimited ? 0 : 1,
      unlimited ? 0 : -requests(id),
      order === null ? 1 : 0,
      order ?? 0,
      id,
    ];
  };
  const byListKey = (a: string, b: string): number => {
    const ka = listKey(a);
    const kb = listKey(b);
    for (let index = 0; index < 4; index += 1) {
      const left = ka[index] as number;
      const right = kb[index] as number;
      if (left !== right) return left - right;
    }
    return byteOrder(a, b);
  };

  const candidates = priced.filter((id) => onList(id) && onHighUse(id));
  const thisWeek = candidates.filter((id) => weeks.get(id)?.has(week)).sort(byteOrder);
  // Newness of D26: not in `models[].id` of the board. A history model counts
  // as new. Without the board flag every list candidate counts as new.
  const newCandidates = (board === null ? candidates : candidates.filter((id) => !board.ranked.has(id)))
    .filter((id) => !excludedAll.has(id));
  const eligibleBeforePlan = newCandidates.filter((id) => !weeks.get(id)?.has(week));
  let eligible = eligibleBeforePlan;
  if (planCtx !== null) {
    eligible = eligible.filter((id) => planVerdict(`${provider}/${id}`, planCtx).ok);
  }
  eligible.sort(byListKey);
  const untested = eligible.filter((id) => !last.has(id));

  const order = eligible.map((id) => ({
    model: id,
    last_test: last.get(id) ?? null,
    requests_per_month: requests(id),
  }));

  const pick = eligible[0] ?? null;
  // The retest may not use a model the selector already set aside, nor any
  // model with a run in this ISO week, even when that model is off the list.
  const retestThisWeek = new Set<string>();
  for (const [model, modelWeeks] of weeks) {
    if (modelWeeks.has(week)) retestThisWeek.add(model);
  }
  const blocked = new Set([
    ...excludedAll, ...unpriced, ...gone, ...unservable, ...thisWeek, ...retestThisWeek,
  ]);
  const widen = planCtx !== null && pick === null
    ? widenCandidates(planCtx)
    : { rows: [] as WidenRow[], pick: null as PlanPick | null, due: false, unavailable: [] as UnavailableRow[] };
  const widenPick = widen.pick;
  const retest = planCtx !== null
    ? pick === null && widenPick === null ? oldestPlanEntry(planCtx, provider) : null
    : pick === null ? oldestBoardEntry(board, provider, freeModel, blocked, rundate, byModel) : null;
  const selected = pick ?? widenPick?.model ?? retest?.model ?? null;
  const route = pick !== null
    ? `${provider}/${pick}`
    : widenPick?.route ?? retest?.route ?? null;
  let plan: string | null = widenPick?.plan ?? null;
  if (plan === null && planCtx !== null && route !== null) {
    const verdict = planVerdict(route, planCtx, { allowTested: true });
    plan = verdict.plan === "" ? null : verdict.plan;
  }
  const reason = pick !== null
    ? (last.has(pick) ? "stalest" : "untested")
    : widenPick !== null ? "widen" : retest !== null ? "retest" : "none";
  const lastTest = retest !== null ? retest.date : pick !== null ? last.get(pick) ?? null : null;
  const rowOnBoard = selected !== null && board !== null && reason !== "widen" && board.ranked.has(selected);
  const group = selected === null || board === null
    ? 0
    : rowOnBoard ? 3 : board.history.has(selected) ? 2 : 1;
  const isNew = group === 1 || group === 2;
  const output: Record<string, unknown> = {
    schema: 1,
    date,
    week,
    model: selected,
    reason,
    last_test: lastTest,
    counts: { live: live.length, candidates: candidates.length, eligible: eligible.length, untested: untested.length },
    excluded: { unpriced, gone, unservable, this_week: thisWeek },
    order,
  };
  if (board !== null) {
    output.group = group;
    output.new = isNew;
  }
  if (planCtx !== null) {
    if (route !== null) output.route = route;
    if (plan !== null) output.plan = plan;
    output.widen = widen.rows;
    output.unavailable = widen.unavailable;
    if (selected === null) {
      const due = widen.due || eligibleBeforePlan.length > 0;
      output.plan_reason = due ? "no-plan-room" : "nothing-due";
    }
  } else if (retest !== null) {
    output.route = retest.route;
  }
  console.log(JSON.stringify(output));
  let line = `DAILY_PICK date=${date} model=${selected ?? "none"} reason=${reason}`
    + ` last_test=${lastTest ?? "none"} candidates=${candidates.length}`
    + ` eligible=${eligible.length} untested=${untested.length}`;
  if (board !== null && selected !== null) {
    line += ` group=${group} new=${isNew ? "yes" : "no"}`;
  }
  if (planCtx !== null) {
    if (route !== null) line += ` route=${route}`;
    if (plan !== null) line += ` plan=${plan}`;
  }
  console.error(line);
  process.exit(selected === null ? 3 : 0);
}

function requireFile(value: string | undefined, label: string): string {
  if (value === undefined) fault(`--${label} is required`);
  if (!existsSync(value)) fault(`the ${label} file ${value} is missing`);
  return value;
}

const args = parseArgs(process.argv.slice(2));
try {
  if (args.day_runs !== undefined) runList(args);
  else selection(args);
} catch (error) {
  fault(error instanceof Error ? error.message.split("\n")[0] : String(error));
}
