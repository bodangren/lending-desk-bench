/**
 * site-design/build.py and site-design/site.js: one exact route of a paid plan
 * gets its own row on the scores page and on the Subscriptions page, with
 * "Not tested yet." until its own runs exist, and with the real work of that
 * exact route only. A score of DeepSeek from another plan never fills the row.
 *
 * The fixtures are synthetic. No route registry, meter or model run is read.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { afterAll, describe, expect, it } from "vitest";

const SRC = resolve(import.meta.dirname, "../../site-design");
const BOX = mkdtempSync(join(tmpdir(), "minimax-route-"));
const today = new Date().toLocaleDateString("sv");
afterAll(() => rmSync(BOX, { recursive: true, force: true }));

const ROUTE = "minimax-cn-coding-plan/DeepSeek-Flash";
const KEY = "deepseek-flash-minimax";
const SHARED = "deepseek-v4.1-flash-1214";
const PLAN_NAME = "MiniMax Coding Plan";
const ROW_NAME = "DeepSeek Flash (MiniMax Coding Plan)";

const rate = () => ({ input: 1, output: 2, cache_read: 0.2, cache_write: 1 });
const goNames = [
  "claude-haiku-5-5", "deepseek-v4-pro", "glm-5.3", "glm-5.4", "glm-5.3-flash", "gpt-6-luna",
  "minimax-m4", "minimax-m3.1-flash", "longcat-2.5", "mimo-v2.6-flash", "muse-ember-1.1",
  "hy4-flash", "subq-savant-1.4",
];

type Extra = {
  route_work?: Record<string, { pass: number; n: number; from: string; to: string }>;
  routes?: string[];
  runs?: any[];
  budget?: Record<string, any>;
  minimax?: Record<string, any>;
};

const run = (key: string, route: string, result: string, i = 0) => ({
  role: "coder", job: "building", key, effort: "default", result,
  date: `2027-01-0${(i % 2) + 1}`, calls: 1, tok: [1000, 500, 0, 0], route,
});

const sharedRuns = () => [
  ...["pass", "pass", "pass", "pass", "fail"].map((r, i) => run(SHARED, "opencode-go/deepseek-v4.1-flash", r, i)),
  ...["pass", "pass", "pass", "pass"].map((r, i) => run("sonnet", "claude-agent/sonnet", r, i)),
];

function data(extra: Extra = {}): any {
  const score = (key: string, job: string, over: object = {}) => ({
    job, key, effort: "default", rating: 0, low: -10, high: 10, duels: 12,
    free: false, firm: false, accepted: true, ...over,
  });
  const ratings = [
    score(SHARED, "building", { rating: 0.1, firm: true }),
    score(SHARED, "reviewing", { rating: 0.1 }),
    score("sonnet", "building", { rating: -0.2, firm: true }),
    score("sonnet", "reviewing", { rating: -0.2 }),
  ];
  const records: Record<string, Record<string, number[]>> = {};
  for (const r of ratings) records[`${r.job}|${r.key}|${r.effort}`] = { Test: [6, 0, 6] };
  return {
    today, window: { from: "2026-11-01", to: today }, typical: [100, 100, 0, 0], typical_runs: 1,
    go: {
      ...Object.fromEntries(goNames.map((k) => [k, { allow: {}, rates: rate(), tiers: [rate()], free: false }])),
      "deepseek-v4.1-flash": { allow: { tier: 10000 }, rates: rate(), tiers: [rate()], free: false },
    },
    plan_rates: {
      claude: { sonnet: rate(), opus: rate() }, deepseek: { "deepseek-flash": rate() },
      codex: { "gpt-6.3-astra": rate(), "gpt-6.2-sol": rate() },
      "kimi-for-coding": { "k3.2-flash": rate(), "kimi-for-coding": rate() },
      "minimax-cn-coding-plan": { "deepseek-flash": rate() },
    },
    budget: {
      opendesign: { window: "weekly", usd: 10 }, claude: { window: "7d", usd: 1689 },
      "minimax-cn-coding-plan": { window: "weekly", usd: 14 }, "kimi-for-coding": { window: "monthly", usd: 255 },
      ...extra.budget,
    },
    budget_at: "2027-01-02T03:07:07Z",
    public: [
      { id: "iceman-free", name: "Iceman", released: today, free: true },
      { id: "hy4-flash-free", name: "Hy4.1 Flash (free offer)", released: today, free: true },
    ],
    ratings, first_seen: {}, tested: {}, close: {}, task_time: {}, speed: [],
    routes: extra.routes ?? [ROUTE],
    route_work: extra.route_work,
    runs: extra.runs ?? sharedRuns(),
    records,
  };
}

function plans(extra: Extra = {}): any {
  const base = (id: string, name: string, over: object) => ({
    id, name, price: 0, priceKind: "unconfirmed", priceDate: today, src: "vendor.example/pricing",
    budgetKind: "measured", limits: [["5 hours", "20% of the month"]], first: `${name} sells a budget.`,
    data: { train: "No.", keep: "None.", src: "vendor.example/policy", date: today },
    limitSrc: "vendor.example/docs", note: "", payg: null, std: null, basis: "none", ...over,
  });
  const published = (id: string, name: string, price: number, over: object) => ({
    ...base(id, name, { price, priceKind: "published", budgetKind: "published" }), ...over,
  });
  return {
    plans: [
      published("go", "OpenCode Go", 10, { basis: "go", tier: "tier", std: SHARED, src: "vendor.example/go" }),
      published("claude", "Claude Ultra", 200, { basis: "meter", meter: "claude", std: "sonnet", budgetKind: "measured", src: "vendor.example/claude" }),
      { ...base("minimax", PLAN_NAME, { basis: "meter", meter: "minimax-cn-coding-plan", std: "deepseek-flash" }), ...(extra.minimax ?? {}) },
      base("kimi", "Kimi Code", { basis: "meter", meter: "kimi-for-coding", std: "kimi-for-coding" }),
      base("ark", "Volcengine Agent Plan", { meter: "ark-agent" }),
    ],
    included: { "iceman-free": { src: "vendor.example/pricing", date: today, plans: [] } },
    untested: [],
    opendesign_multipliers: { adv: 55, src: "vendor.example/credits", date: today, rows: [["Test Model", 1]] },
  };
}

function build(extra: Extra = {}) {
  const root = mkdtempSync(join(BOX, "site-"));
  const src = join(root, "site-design"), out = join(root, "out");
  mkdirSync(join(src, "tools"), { recursive: true });
  for (const f of ["build.py", "site.css", "site.js", "routes.py"]) copyFileSync(join(SRC, f), join(src, f));
  copyFileSync(join(SRC, "tools", "font.woff2"), join(src, "tools", "font.woff2"));
  writeFileSync(join(src, "plans.json"), JSON.stringify(plans(extra)));
  writeFileSync(join(src, "data.json"), JSON.stringify(data(extra)));
  const r = spawnSync("python3", [join(src, "build.py")], {
    encoding: "utf8", env: { ...process.env, SITE_OUT: out, SITE_PREVIOUS: "" },
  });
  return { r, out };
}

function pageOf(out: string): any {
  const html = readFileSync(join(out, "index.html"), "utf8");
  const match = html.match(/const UP="",D=(.*?);\n/s);
  expect(match).not.toBeNull();
  return JSON.parse(match![1]);
}

type View = { text: () => string; find: (tag: string) => any[]; byId: (id: string) => any; textOf: (node: any) => string };

/** Renders one page of site.js in a small element tree. No browser. */
function render(page: string, data: any): View {
  const all: any[] = [];
  const below = (n: any): any[] => n.children.flatMap((c: any) => (typeof c === "string" ? [] : [c, ...below(c)]));
  const make = (tag: string): any => {
    const el: any = {
      tag, children: [], className: "", style: {}, attrs: {}, dataset: {},
      append(...xs: any[]) {
        for (const x of xs.flat(9)) {
          if (x == null || x === false || x === "") continue;
          this.children.push(typeof x === "object" && x.tag ? x : String(x));
        }
      },
      replaceChildren(...xs: any[]) { this.children = []; this.append(...xs); },
      setAttribute(k: string, v: any) { this.attrs[k] = String(v); },
      querySelector(t: string) { return below(this).find((n: any) => n.tag === t) ?? null; },
      scrollIntoView() {},
    };
    all.push(el);
    return el;
  };
  const textOf = (n: any): string => n.children.map((c: any) => (typeof c === "string" ? c : textOf(c))).join(" ");
  const main = make("div"); main.id = "main";
  const body = make("body"); body.dataset = { page };
  const document = { createElement: make, getElementById: (id: string) => all.find((e) => e.id === id) ?? null, body };
  const location = { hash: "", pathname: "/index.html" };
  const history = { replaceState() {} };
  const code = `const UP="";const D=${JSON.stringify(data)};\n${readFileSync(join(SRC, "site.js"), "utf8")}`;
  runInNewContext(code, { document, location, history, URLSearchParams, console }, { filename: "site.js" });
  return { text: () => textOf(main), find: (tag: string) => below(main).filter((n) => n.tag === tag), byId: (id) => document.getElementById(id), textOf };
}

const model = (page: any, key: string) => page.models.find((m: any) => m.key === key);

describe("the exact route on the site", () => {
  it("gives the route its own row with no score of DeepSeek from another plan", () => {
    const { r, out } = build();
    expect(r.status, r.stderr).toBe(0);
    const page = pageOf(out);
    const row = model(page, KEY);
    expect(row).toMatchObject({
      key: KEY, name: ROW_NAME, fam: "deepseek", free: false, route: ROUTE,
      where: ["minimax"], from: null, dims: {}, tasks: null, reviews: null, incl: [],
    });
    expect(row.work).toBeUndefined();
    const shared = model(page, SHARED);
    expect(shared.where).not.toContain("minimax");
    expect(shared.dims.building.s).toBe(1517);
    expect(shared.dims.building.n).toBe(12);
  });

  it("shows Not tested yet on the scores page and names the route in the detail", () => {
    const { r, out } = build();
    expect(r.status, r.stderr).toBe(0);
    const view = render("scores", pageOf(out));
    expect(view.text()).toContain(ROW_NAME);
    expect(view.text()).toContain("Not tested yet.");
    expect(view.text()).toContain(PLAN_NAME);
    const open = view.find("button").filter((b) => b.className === "nmb" && view.textOf(b).includes(ROW_NAME));
    expect(open).toHaveLength(1);
    open[0].onclick();
    expect(view.text()).toContain(ROUTE);
    expect(view.text()).toContain("Not tested yet.");
  });

  it("shows only the real work of that exact route", () => {
    const exact = ["pass", "pass", "pass", "fail"].map((result, i) => run("deepseek-flash", ROUTE, result, i));
    const { r, out } = build({ runs: [...sharedRuns(), ...exact] });
    expect(r.status, r.stderr).toBe(0);
    const page = pageOf(out);
    expect(model(page, KEY).work).toEqual({ pass: 3, n: 4, from: "2027-01-01", to: "2027-01-02" });
    expect(model(page, SHARED).where).not.toContain("minimax");
    const subs = render("subs", page);
    const card = subs.byId("p-minimax");
    expect(card).not.toBeNull();
    expect(subs.textOf(card)).toContain(ROUTE);
    expect(subs.textOf(card)).toContain("3 passes, 2 Jan");
    expect(subs.textOf(card)).toContain("Not tested yet.");
    expect(subs.textOf(card)).toContain("$14 a week");
    expect(render("scores", page).text()).toContain("Not tested yet.");
    expect(subs.textOf(card)).toContain("Price not confirmed");
    expect(subs.textOf(card)).not.toContain("tasks for $10");
  });

  it("counts recorded outcomes separately from runs with a measured cost", () => {
    const work = { pass: 139, n: 150, from: "2026-12-17", to: "2027-01-02" };
    const { r, out } = build({ route_work: { [ROUTE]: work } });
    expect(r.status, r.stderr).toBe(0);
    expect(model(pageOf(out), KEY).work).toEqual(work);
  });

  it("leaves the row out when the registry does not hold the route", () => {
    const { r, out } = build({ routes: [] });
    expect(r.status, r.stderr).toBe(0);
    const page = pageOf(out);
    expect(page.models.map((m: any) => m.key)).not.toContain(KEY);
    expect(model(page, SHARED).where).not.toContain("minimax");
  });

  it("keeps a plan without a measured budget, a zero price and no borrowed cost", () => {
    const { r, out } = build({ budget: { "minimax-cn-coding-plan": { window: "weekly", usd: 0 } } });
    expect(r.status, r.stderr).toBe(0);
    const page = pageOf(out);
    const plan = page.plans.find((p: any) => p.id === "minimax");
    expect(plan).toMatchObject({ price: 0, priceKind: "unconfirmed" });
    expect(plan.window).toBeUndefined();
    expect(plan.windowUsd).toBeUndefined();
    expect(Object.keys(plan.models)).toEqual([KEY]);
    expect(plan.models[KEY]).toMatchObject({ ten: null, month: null, budget: null });
    for (const m of page.models) {
      if (!m.free) expect(m.from, `${m.key} from`).not.toBe(0);
      for (const unit of ["tasks", "reviews"]) {
        if (m[unit]) expect(Object.keys(m[unit].by), `${m.key} ${unit}`).not.toContain("minimax");
      }
    }
    expect(model(page, KEY)).toMatchObject({ where: ["minimax"], from: null, dims: {} });
    const subs = render("subs", page);
    expect(subs.textOf(subs.byId("p-minimax"))).toContain("Not tested yet.");
  });

  it("still holds the plan card and the row when the plan prices the shared model name", () => {
    const { r, out } = build({ minimax: { alias: { [SHARED]: "deepseek-flash" } } });
    expect(r.status, r.stderr).toBe(0);
    const page = pageOf(out);
    expect(model(page, SHARED).where).not.toContain("minimax");
    for (const m of page.models) {
      for (const unit of ["tasks", "reviews"]) {
        if (m[unit]) expect(Object.keys(m[unit].by), `${m.key} ${unit}`).not.toContain("minimax");
      }
    }
    expect(model(page, KEY)).toMatchObject({ where: ["minimax"], from: null });
  });

  it("passes the publish guard with the new row", () => {
    const { r, out } = build();
    expect(r.status, r.stderr).toBe(0);
    const stage = mkdtempSync(join(BOX, "guard-"));
    for (const f of ["guard.py", "guard_schema.py", "plans.json"]) copyFileSync(join(SRC, f), join(stage, f));
    const words = join(stage, "words.txt");
    writeFileSync(words, "# a private word for tests\nzz-fake-project\n");
    const g = spawnSync("python3", [join(stage, "guard.py"), out], {
      encoding: "utf8", env: { ...process.env, SITE_PRIVATE_WORDS: words },
    });
    expect(g.stdout, g.stderr).toContain("guard: passed");
    expect(g.status).toBe(0);
  });
});
