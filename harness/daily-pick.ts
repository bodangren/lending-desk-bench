// DAILY_PICK: one model per day, untested first, then the stalest (track
// daily_model_schedule). The selection rule lives here so it stays pure: it
// reads only its flags and its files — no environment value, no network, and
// no write. cron-daily.sh owns every write; pick-oracle.py is the independent
// second implementation of the same contract, and the DAILY_PICK line must
// equal the PICK_ORACLE line for the same inputs.
//
//   Selection mode:
//     tsx daily-pick.ts --catalog <file> --served <file> --date <YYYY-MM-DD>
//        [--runs-root <dir>] [--pricing <file>] [--day-dir <dir>]
//        [--board <benchmark.json>] [--exclude <id1,id2,...>]
//        [--routes <routes.json>] [--quota <ra-quota-status.json>]
//        [--marks <ra-quota-marks.json>] [--now <ISO timestamp>]
//   Check mode (the admission and execution refreshes of cron-daily.sh):
//     tsx daily-pick.ts --check-route <provider/model> --phase admission|execution
//        [--catalog ... etc.]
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
import { BENCH_TRACKS } from "./candidate-contract.js";

const REPO = resolve(fileURLToPath(import.meta.url), "../..");
const DEFAULT_RUNS = join(REPO, "runs");
const DEFAULT_PRICING = join(REPO, "harness", "go-pricing.json");
const DEFAULT_DAY_DIR = join(REPO, "reports", "daily");
const WEEK_TOKEN = /-(\d{4})w(\d{2})(?:-r\d+)?$/;

type Args = Record<string, string | undefined>;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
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
    if (arg === "--catalog" || arg === "--served" || arg === "--date" || arg === "--runs-root"
      || arg === "--pricing" || arg === "--day-dir" || arg === "--day-runs" || arg === "--week"
      || arg === "--board" || arg === "--exclude" || arg === "--routes" || arg === "--quota"
      || arg === "--marks" || arg === "--now" || arg === "--check-route" || arg === "--phase") {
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
type BoardEntry = { route?: string; date: string };
type Board = { ranked: Set<string>; history: Set<string>; entries: Map<string, BoardEntry> };

// The board match used by the D26 candidate filter. The widened and retest
// branches call this helper too, so all three branches use one id rule.
function onBoard(board: Board | null, id: string): boolean {
  return board !== null && board.ranked.has(id);
}

// The date of a published run id: the Sunday of its ISO week, else the zero
// date. The board holds run ids in `repeats.runs` and in `sources`.
function publishedRunDate(runId: string): string {
  const token = WEEK_TOKEN.exec(runId);
  return token ? sundayOfIsoWeek(`${token[1]}w${token[2]}`) : "0000-00-00";
}

function loadBoard(value: string | undefined): Board | null {
  if (value === undefined || value === "") return null;
  const board: Board = {
    ranked: new Set<string>(), history: new Set<string>(), entries: new Map<string, BoardEntry>(),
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
    if (!isRecord(entry) || typeof entry.id !== "string" || !batchIdentifier(entry.id)) continue;
    const id = entry.id;
    if (typeof entry.provider_model === "string") {
      const rowModel = entry.provider_model.slice(entry.provider_model.indexOf("/") + 1);
      if (rowModel !== id || !batchIdentifier(rowModel)) continue;
    }
    board.ranked.add(id);
    let date = "0000-00-00";
    const repeats = isRecord(entry.repeats) ? entry.repeats.runs : undefined;
    for (const run of Array.isArray(repeats) ? repeats : []) {
      if (typeof run === "string" && publishedRunDate(run) > date) date = publishedRunDate(run);
    }
    if (isRecord(entry.sources)) {
      for (const source of Object.values(entry.sources)) {
        if (typeof source === "string" && publishedRunDate(source) > date) date = publishedRunDate(source);
      }
    }
    board.entries.set(id, {
      route: typeof entry.provider_model === "string" ? entry.provider_model : undefined,
      date,
    });
  }
  const history = isRecord(parsed.history) ? parsed.history.models : undefined;
  const historyModels = Array.isArray(history) ? history : [];
  for (const entry of historyModels) {
    if (isRecord(entry) && typeof entry.id === "string") board.history.add(entry.id);
  }
  return board;
}

type DayRecord = { date: string; model?: string; route?: string; run_ids: string[] };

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
    records.push({ date: rec.date, model: rec.model as string | undefined,
      route: typeof rec.route === "string" ? rec.route : undefined,
      run_ids: rec.run_ids as string[] });
  }
  return records;
}

// The date of one OpenCode run: the latest day record that lists the run id,
// else the Sunday of the ISO week in the run id, else the zero date. A
// directory time is never a test date (spec EV6).
type RunScan = { last: Map<string, string>; weeks: Map<string, Set<string>> };

function scanRuns(runsRoot: string, pricing: GoPricing, rundate: Map<string, string>): RunScan {
  const last = new Map<string, string>();
  const weeks = new Map<string, Set<string>>();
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
    const model = typeof provenance.model === "string" ? resolveGoModelId(provenance.model, pricing) : null;
    if (model === null) continue;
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
    const previous = last.get(model) ?? "";
    if (date > previous) last.set(model, date);
    if (token) {
      const set = weeks.get(model) ?? new Set<string>();
      set.add(`${token[1]}w${token[2]}`);
      weeks.set(model, set);
    }
  }
  return { last, weeks };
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
    if (ref.includes("/")) {
      // A full route keeps its provider. Two providers may use one model id.
      if (provenance.model !== ref) continue;
    } else {
      const model = typeof provenance.model === "string" ? resolveGoModelId(provenance.model, pricing) : null;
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

// ---- Daily pick refill (PM order 2026-11-30, review A remediation) -------------
// One fail-closed rule proves a route is safe to execute. The widened set, the
// retest, the primary list, the resume, and the execution-boundary check all
// use it. A route is eligible only when every condition below can be proved
// from the local read-only inputs. A missing, malformed, or uncertain input
// leaves the route out; no branch substitutes an unavailable paid route.
const PAID_GO_HOLD_UNTIL = "2026-12-18T20:16:59+07:00";
const ARK_ROUTE = "volcengine-agent-plan/glm-5.3-flash";
const VALID_SOURCES = new Set(["free", "quota", "arkcli:agent-plan"]);
const BATCH_ID = /^[a-z0-9][a-z0-9.-]*$/;

type RefillInput = {
  config: Record<string, unknown> | null;
  status: Record<string, unknown> | null;
  marks: Record<string, unknown> | null;
  now: string;
};

type Eligibility = { ok: boolean; reason: string; plan?: string; source?: string };

type EligCtx = {
  board: Board | null;
  live: Set<string>;
  served: Set<string>;
  pricing: GoPricing;
  provider: string;
  excluded: Set<string>;
  week: string;
  date: string;
  now: string;
  weeks: Map<string, Set<string>>;
};

function optionalJson(value: string | undefined): Record<string, unknown> | null {
  if (value === undefined || value === "" || !existsSync(value)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(value, "utf8"));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function refillInput(args: Args): RefillInput {
  const config = optionalJson(args.routes);
  const status = optionalJson(args.quota);
  const marksRaw = optionalJson(args.marks);
  const marks = marksRaw !== null && isRecord(marksRaw.marks) ? marksRaw.marks : null;
  return { config, status, marks, now: args.now ?? "0000-01-01T00:00:00Z" };
}

// run.sh supports opencode-go and one Ark Agent Plan route. Every other
// provider in routes.json is outside the executor; claude-agent is named in
// the PM order and is excluded here as well.
function executorSupports(route: string): boolean {
  const separator = route.indexOf("/");
  if (separator < 1 || separator === route.length - 1) return false;
  const provider = route.slice(0, separator);
  const model = route.slice(separator + 1);
  if (provider === "opencode-go") return model !== "";
  if (provider === "volcengine-agent-plan") return route === ARK_ROUTE;
  return false;
}

function routePlan(route: string, config: Record<string, unknown>): string | null {
  const table = isRecord(config.routeToPlan) ? config.routeToPlan : {};
  if (typeof table[route] === "string") return table[route] as string;
  let best = "";
  for (const key of Object.keys(table)) {
    if (key.endsWith("/") && route.startsWith(key) && key.length > best.length) best = key;
  }
  return best === "" ? null : table[best] as string;
}

// Resolve alias chains to both the verified source type and the canonical
// plan id. A cycle or a missing source is a fault, not a free pass.
function planInfo(plan: string, config: Record<string, unknown>): { source: string; canonical: string } | null {
  const sources = isRecord(config.planSources) ? config.planSources : {};
  let source: unknown = sources[plan];
  let canonical = plan;
  const seen = new Set<string>([plan]);
  while (typeof source === "string" && source.startsWith("alias:")) {
    canonical = source.slice(6);
    if (seen.has(canonical)) return null;
    seen.add(canonical);
    source = sources[canonical];
  }
  if (typeof source !== "string" || source === "") return null;
  return { source, canonical };
}

// batch.sh accepts a bare model only in this grammar. A route model outside
// it cannot be bound to a batch argument, so no branch may select it.
function batchIdentifier(id: string): boolean {
  return BATCH_ID.test(id);
}

// Required windows come from the same rule table the quota tool uses. A
// strict rule needs every threshold; every rule needs its pace windows.
// A free source has no windows at all and is verified separately.
function requiredWindows(plan: string, config: Record<string, unknown>): string[] {
  const rules = isRecord(config.rules) ? config.rules : {};
  const table = isRecord(rules[plan]) ? rules[plan] : isRecord(rules.default) ? rules.default : null;
  if (table === null) return [];
  const names = new Set<string>();
  const thresholds = isRecord(table.thresholds) ? table.thresholds : {};
  for (const name of Object.keys(thresholds)) names.add(name);
  const pace = isRecord(table.pace) ? table.pace : {};
  for (const name of Object.keys(pace)) names.add(name);
  if (names.size === 0) names.add("5h");
  return [...names];
}

function markActive(marks: Record<string, unknown>, key: string, now: string): boolean {
  const mark = marks[key];
  if (mark === undefined) return false;
  if (!isRecord(mark)) return true;
  const until = typeof mark.until === "string" ? Date.parse(mark.until) : NaN;
  const current = Date.parse(now);
  if (!Number.isFinite(until) || !Number.isFinite(current)) return true;
  return until > current;
}

// The single eligibility rule. Each return before `ok` is a safe skip.
function routeEligibility(route: string, input: RefillInput, ctx: EligCtx): Eligibility {
  const separator = route.indexOf("/");
  if (!executorSupports(route) || separator < 1) return { ok: false, reason: "unsupported-provider" };
  const provider = route.slice(0, separator);
  const model = route.slice(separator + 1);
  if (!batchIdentifier(model)) return { ok: false, reason: "bad-model" };
  if (!ctx.served.has(route)) return { ok: false, reason: "not-served" };
  if (!ctx.live.has(model)) return { ok: false, reason: "not-in-catalog" };
  if (provider === "opencode-go") {
    if (provider !== ctx.provider || !ctx.pricing.models[model]
      || resolveGoModelId(model, ctx.pricing) !== model) return { ok: false, reason: "unpriced" };
  }
  if (ctx.excluded.has(model)) return { ok: false, reason: "excluded" };
  if (ctx.weeks.get(model)?.has(ctx.week)) return { ok: false, reason: "this-week" };
  if (input.config === null || input.status === null || input.marks === null) {
    return { ok: false, reason: "no-refill-input" };
  }
  const plan = routePlan(route, input.config);
  if (plan === null) return { ok: false, reason: "no-plan" };
  const info = planInfo(plan, input.config);
  if (info === null) return { ok: false, reason: "no-plan-source" };
  if (!VALID_SOURCES.has(info.source)) return { ok: false, reason: "metered-plan" };
  // The paid Go plan stays held until the reset in the PM orders. A verified
  // free source is exempt; a paid route is never a stand-in for a free one.
  const now = Date.parse(ctx.now);
  if (info.source === "quota" && info.canonical === "opencode-go"
    && (!Number.isFinite(now) || now < Date.parse(PAID_GO_HOLD_UNTIL))) {
    return { ok: false, reason: "paid-go-held", plan };
  }
  if (markActive(input.marks, `plan:${plan}`, input.now)
    || markActive(input.marks, `plan:${info.canonical}`, input.now)) {
    return { ok: false, reason: "plan-marked", plan };
  }
  if (markActive(input.marks, `route:${route}`, input.now)) return { ok: false, reason: "route-marked", plan };
  const entry = isRecord(input.status[plan]) ? input.status[plan] : input.status[info.canonical];
  if (!isRecord(entry) || entry.state !== "GO") return { ok: false, reason: "plan-not-go", plan };
  const windows = entry.windows;
  if (!isRecord(windows)) return { ok: false, reason: "no-windows", plan };
  const names = Object.keys(windows);
  if (info.source === "free") {
    // A verified free plan may report no windows. Any window it does report
    // must still be a valid, below-limit reading.
    for (const name of names) {
      const window = windows[name];
      const percent = isRecord(window) ? window.percent : undefined;
      if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100) {
        return { ok: false, reason: "bad-window", plan };
      }
      if (percent >= 80) return { ok: false, reason: "plan-80", plan };
    }
  } else {
    for (const name of requiredWindows(plan, input.config)) {
      const window = windows[name];
      const percent = isRecord(window) ? window.percent : undefined;
      if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100) {
        return { ok: false, reason: "missing-window", plan };
      }
    }
    for (const name of names) {
      const window = windows[name];
      const percent = isRecord(window) ? window.percent : undefined;
      if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100) {
        return { ok: false, reason: "bad-window", plan };
      }
      if (percent >= 80) return { ok: false, reason: "plan-80", plan };
    }
  }
  return { ok: true, reason: "ok", plan, source: info.source };
}

type WidenRow = { route: string; model: string; decision: "pick" | "skip"; reason?: string };
type PickRow = { route: string; model: string; plan: string; free: boolean };

function widenCandidates(input: RefillInput, ctx: EligCtx): { rows: WidenRow[]; pick: PickRow | null } {
  if (input.config === null) return { rows: [], pick: null };
  const routes: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value !== "string") return;
    const route = value.split("#")[0];
    if (route !== "" && !routes.includes(route)) routes.push(route);
  };
  if (Array.isArray(input.config.allowedRoutes)) input.config.allowedRoutes.forEach(add);
  if (isRecord(input.config.pins)) {
    for (const value of Object.values(input.config.pins)) {
      if (Array.isArray(value)) value.forEach(add);
    }
  }
  const rows: WidenRow[] = [];
  const picks: PickRow[] = [];
  for (const route of routes) {
    const model = route.slice(route.indexOf("/") + 1);
    let reason: string | undefined;
    if (!executorSupports(route)) reason = "unsupported-provider";
    else if (onBoard(ctx.board, model)) reason = "on-board";
    else {
      const verdict = routeEligibility(route, input, ctx);
      if (!verdict.ok) reason = verdict.reason === "plan-not-go" ? "plan-wait" : verdict.reason;
      else picks.push({ route, model, plan: verdict.plan ?? "", free: verdict.source === "free" });
    }
    rows.push({ route, model, decision: reason === undefined ? "pick" : "skip", reason });
  }
  // A verified free route always outranks a paid subscription, even when a
  // paid route appears first in routes.json.
  picks.sort((a, b) => Number(b.free) - Number(a.free));
  return { rows, pick: picks[0] ?? null };
}

function oldestBoardEntry(
  input: RefillInput, ctx: EligCtx, last: Map<string, string>,
): { model: string; route: string; date: string } | null {
  if (ctx.board === null) return null;
  const rows: Array<{ model: string; route: string; date: string }> = [];
  for (const [model, entry] of ctx.board.entries) {
    if (ctx.excluded.has(model)) continue;
    const route = entry.route ?? `${ctx.provider}/${model}`;
    if (!routeEligibility(route, input, ctx).ok) continue;
    // An authoritative day record wins over the board run's week Sunday.
    rows.push({ model, route, date: last.get(model) ?? entry.date });
  }
  rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return byteOrder(a.model, b.model);
  });
  return rows[0] ?? null;
}

// The execution-boundary refresh used by cron-daily.sh. It re-reads the same
// local inputs and prints the verdict as JSON, so the job never executes a
// route whose eligibility can no longer be proved.
function checkRoute(args: Args): never {
  const date = parseDay(args.date, "date");
  const base = baseContext(args, date);
  const input = refillInput(args);
  const route = args.check_route ?? "";
  // Admission blocks a model with a run in this ISO week. Execution of a
  // model already admitted must continue through its remaining batches;
  // cost, plan and marks are still rechecked before each batch.
  const ctx = args.phase === "execution"
    ? { ...base.ctx, weeks: new Map<string, Set<string>>() }
    : base.ctx;
  const verdict = routeEligibility(route, input, ctx);
  console.log(JSON.stringify({ schema: 1, route, model: route.slice(route.indexOf("/") + 1),
    ok: verdict.ok, reason: verdict.reason, plan: verdict.plan ?? null }));
  console.error(`CHECK_ROUTE route=${route} ok=${verdict.ok ? "yes" : "no"} reason=${verdict.reason}`);
  process.exit(verdict.ok ? 0 : 3);
}

type Base = { ctx: EligCtx; last: Map<string, string>; today: DayRecord | undefined; todayDate: string };

// One loader for the selection and check modes. Both see the same catalog,
// served list, price table, day records and run scan.
function baseContext(args: Args, date: string): Base {
  const runsRoot = requireDir(args.runs_root, "runs root", DEFAULT_RUNS);
  const dayDir = args.day_dir ?? DEFAULT_DAY_DIR;
  const excluded = new Set(
    (args.exclude ?? "").split(",").map((id) => id.trim()).filter((id) => id !== ""),
  );
  let pricing: GoPricing;
  try {
    pricing = loadPricing(args.pricing ?? DEFAULT_PRICING).pricing;
  } catch (error) {
    fault(`cannot read the price table: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
  }
  let catalog: unknown;
  try {
    catalog = JSON.parse(readFileSync(requireFile(args.catalog, "catalog"), "utf8"));
  } catch {
    fault("the catalog is empty, not JSON, or has no live models");
  }
  const liveRaw = (catalog as Record<string, unknown>)?.live;
  if (!Array.isArray(liveRaw) || liveRaw.length === 0 || !liveRaw.every((id) => typeof id === "string")) {
    fault("the catalog is empty, not JSON, or has no live models");
  }
  const live = new Set([...new Set(liveRaw as string[])]);
  const served = new Set(
    readFileSync(requireFile(args.served, "served"), "utf8")
      .split("\n").map((line) => line.trim()).filter((line) => line !== ""),
  );
  if (served.size === 0) fault("the served list is empty");
  const records = loadDayRecords(dayDir);
  const today = records.find((record) => record.date === date);
  const rundate = new Map<string, string>();
  for (const record of records) {
    for (const runId of record.run_ids) {
      const previous = rundate.get(runId) ?? "";
      if (record.date > previous) rundate.set(runId, record.date);
    }
  }
  const { last, weeks } = scanRuns(runsRoot, pricing, rundate);
  return {
    ctx: {
      board: loadBoard(args.board), live, served, pricing,
      provider: String(pricing.provider ?? "opencode-go"), excluded, week: isoWeek(date), date,
      now: args.now ?? "0000-01-01T00:00:00Z", weeks,
    },
    last, today, todayDate: date,
  };
}

function selection(args: Args): never {
  const date = parseDay(args.date, "date");
  const { ctx, last, today } = baseContext(args, date);
  const { board, live, served, pricing, provider, excluded, week, weeks } = ctx;
  const input = refillInput(args);
  const policyProof = input.config !== null && input.status !== null && input.marks !== null;
  const models = pricing.models;
  // The D26 pick list is active only when the table declares its minimum. A
  // synthetic or older table without the field keeps rule 4 and rule 5.
  const pickMinRaw = pricing.pick_min_requests_per_month;
  const pickMin = typeof pickMinRaw === "number" && Number.isFinite(pickMinRaw) ? pickMinRaw : null;
  const liveIds = [...live];

  // D26: the selector resumes from the day record only when the exclude list
  // is empty. The resume keeps the selected route from the record so the job
  // executes the same provider/model it picked (review A F4).
  if (today && excluded.size === 0) {
    const route = today.route ?? `${provider}/${today.model ?? ""}`;
    if (policyProof && !routeEligibility(route, input, ctx).ok) {
      console.log(JSON.stringify({ schema: 1, date, week, model: null, reason: "none",
        last_test: null, counts: { live: live.size, candidates: 0, eligible: 0, untested: 0 },
        excluded: { unpriced: [], gone: [], unservable: [], this_week: [] }, order: [] }));
      console.error(`DAILY_PICK date=${date} model=none reason=none`);
      process.exit(3);
    }
    const resume: Record<string, unknown> = { schema: 1, date, week, model: today.model, reason: "resume" };
    if (today.route !== undefined) resume.route = today.route;
    console.log(JSON.stringify(resume));
    console.error(`DAILY_PICK date=${date} model=${today.model} reason=resume`);
    process.exit(0);
  }

  // A served model matches an exact line <provider>/<id>; a substring is a
  // defect (case 6.1.11). The excluded lists sort in byte order.
  const unpriced = liveIds.filter((id) => !models[id]).sort(byteOrder);
  const gone = Object.keys(models).filter((id) => !live.has(id)).sort(byteOrder);
  const priced = liveIds.filter((id) => models[id] && served.has(`${provider}/${id}`)).sort(byteOrder);
  const unservable = liveIds.filter((id) => models[id] && !served.has(`${provider}/${id}`)).sort(byteOrder);
  // When full policy inputs are present, the existing primary path uses the
  // same eligible-route proof as the refill paths. Production always passes
  // them; older synthetic tables without inputs keep their original contract.
  const proofCtx = { ...ctx, excluded: new Set<string>() };
  const admissible = policyProof
    ? priced.filter((id) => routeEligibility(`${provider}/${id}`, input, proofCtx).ok)
    : priced;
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
    const candidates = admissible;
    const thisWeek = candidates.filter((id) => weeks.get(id)?.has(week)).sort(byteOrder);
    const eligible = candidates.filter((id) => !weeks.get(id)?.has(week) && !excluded.has(id));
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
      counts: { live: live.size, candidates: candidates.length, eligible: eligible.length, untested: untested.length },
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
    if (!spec) return false;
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

  const candidates = admissible.filter((id) => onList(id) && onHighUse(id));
  const thisWeek = candidates.filter((id) => weeks.get(id)?.has(week)).sort(byteOrder);
  // Newness of D26: not in `models[].id` of the board. A history model counts
  // as new. Without the board flag every list candidate counts as new.
  const newCandidates = candidates.filter((id) => !onBoard(board, id) && !excluded.has(id));
  const eligible = newCandidates.filter((id) => !weeks.get(id)?.has(week));
  eligible.sort(byListKey);
  const untested = eligible.filter((id) => !last.has(id));

  const order = eligible.map((id) => ({
    model: id,
    last_test: last.get(id) ?? null,
    requests_per_month: requests(id),
  }));

  // The refill branches run only when the high-use list has no new model.
  // Both use the same fail-closed eligibility rule as the execution check.
  const listPick = eligible[0] ?? null;
  const refill = listPick === null ? widenCandidates(input, ctx) : { rows: [], pick: null };
  const widen = refill.rows;
  const widenPick = refill.pick;
  const retest = listPick === null && widenPick === null
    ? oldestBoardEntry(input, ctx, last)
    : null;
  const pick = listPick ?? widenPick?.model ?? retest?.model ?? null;
  const reason = listPick !== null
    ? last.has(listPick) ? "stalest" : "untested"
    : widenPick !== null ? "widen" : retest !== null ? "retest" : "none";
  const route = widenPick?.route ?? retest?.route ?? null;
  const lastTest = retest !== null ? retest.date : listPick !== null ? last.get(listPick) ?? null : null;
  const group = pick === null || board === null
    ? 0
    : onBoard(board, pick) ? 3 : board.history.has(pick) ? 2 : 1;
  const isNew = group === 1 || group === 2;
  const output: Record<string, unknown> = {
    schema: 1,
    date,
    week,
    model: pick,
    reason,
    last_test: lastTest,
    counts: { live: live.size, candidates: candidates.length, eligible: eligible.length, untested: untested.length },
    excluded: { unpriced, gone, unservable, this_week: thisWeek },
    order,
  };
  if (board !== null) {
    output.group = group;
    output.new = isNew;
  }
  if (reason === "widen" || reason === "retest") {
    output.route = route;
    output.widen = widen;
  }
  console.log(JSON.stringify(output));
  let line = `DAILY_PICK date=${date} model=${pick ?? "none"} reason=${reason}`
    + ` last_test=${output.last_test ?? "none"} candidates=${candidates.length}`
    + ` eligible=${eligible.length} untested=${untested.length}`;
  if (board !== null && pick !== null) {
    line += ` group=${group} new=${isNew ? "yes" : "no"}`;
  }
  if (route !== null) line += ` route=${route}`;
  console.error(line);
  process.exit(pick === null ? 3 : 0);
}

function requireFile(value: string | undefined, label: string): string {
  if (value === undefined) fault(`--${label} is required`);
  if (!existsSync(value)) fault(`the ${label} file ${value} is missing`);
  return value;
}

const args = parseArgs(process.argv.slice(2));
try {
  if (args.check_route !== undefined) checkRoute(args);
  else if (args.day_runs !== undefined) runList(args);
  else selection(args);
} catch (error) {
  fault(error instanceof Error ? error.message.split("\n")[0] : String(error));
}
