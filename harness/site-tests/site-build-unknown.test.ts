// site-design/build.py leaves a model without site entries out of the model tables.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const SRC = resolve(import.meta.dirname, "../../site-design");
const BOX = mkdtempSync(join(tmpdir(), "site-build-unknown-"));
const today = new Date().toLocaleDateString("sv");
afterAll(() => rmSync(BOX, { recursive: true, force: true }));

const rate = () => ({ input: 1, output: 2, cache_read: 0.2, cache_write: 1 });
const goNames = [
  "claude-haiku-5-5", "deepseek-v4-pro", "glm-5.3", "glm-5.4", "glm-5.3-flash", "gpt-6-luna",
  "minimax-m4", "minimax-m3.1-flash", "longcat-2.5", "mimo-v2.6-flash", "muse-ember-1.1",
  "hy4-flash", "subq-savant-1.4",
];

type Extra = {
  public?: any[];
  go?: Record<string, { free: boolean }>;
  families?: Record<string, string>;
  ratings?: any[];
};

function data(unknown: boolean, extra: Extra = {}): any {
  const score = (key: string, job: string, over: object = {}) => ({
    job, key, effort: "default", rating: 0, low: -10, high: 10, duels: 4,
    free: true, firm: false, accepted: true, ...over,
  });
  const ratings = [
    score("iceman-free", "building"), score("iceman-free", "reviewing"),
    score("hy4-flash-free", "building"), score("hy4-flash-free", "reviewing"),
    ...(extra.ratings ?? []),
  ];
  if (unknown) ratings.push({ ...score("invented-contributor-free", "building"), rating: 1000 });
  const records: Record<string, Record<string, number[]>> = {};
  for (const r of ratings) records[`${r.job}|${r.key}|${r.effort}`] = { Test: [2, 0, 2] };
  return {
    today, window: { from: "2026-11-01", to: today }, typical: [100, 100, 0, 0], typical_runs: 1,
    go: {
      ...Object.fromEntries(goNames.map((k) => [k, { allow: {}, rates: rate(), tiers: [rate()], free: false }])),
      ...Object.fromEntries(Object.entries(extra.go ?? {}).map(([k, v]) => [k, { allow: {}, rates: rate(), tiers: [rate()], free: v.free }])),
    },
    plan_rates: {
      claude: { sonnet: rate(), opus: rate() }, deepseek: { "deepseek-flash": rate() },
      codex: { "gpt-6.3-astra": rate(), "gpt-6.2-sol": rate() },
      "kimi-for-coding": { "k3.2-flash": rate(), "kimi-for-coding": rate() },
    },
    budget: { opendesign: { window: "weekly", usd: 10 } },
    public: [
      { id: "iceman-free", name: "Iceman", released: today, free: true },
      { id: "hy4-flash-free", name: "Hy4.1 Flash (free offer)", released: today, free: true },
      ...(extra.public ?? []),
    ],
    ...(extra.families ? { families: extra.families } : {}),
    ratings, runs: [], records, tested: {}, close: {}, task_time: {}, speed: [], first_seen: {},
  };
}

function plans(): any {
  return {
    plans: [{
      id: "testplan", name: "Test Plan", price: 10, priceKind: "published", priceDate: today,
      src: "vendor.example/pricing", budgetKind: "none", limits: [], first: "Test plan.",
      data: { train: "No.", keep: "None.", src: "vendor.example/policy", date: today },
      limitSrc: "vendor.example/docs", note: "", payg: null, std: "iceman-free", basis: "none",
    }],
    included: {"iceman-free": { src: "vendor.example/pricing", date: today, plans: [] }}, untested: [],
    opendesign_multipliers: { adv: 1, src: "vendor.example/credits", date: today, rows: [["Test Model", 1]] },
  };
}

function build(unknown: boolean, extra: Extra = {}) {
  const root = mkdtempSync(join(BOX, unknown ? "with-" : "without-"));
  const src = join(root, "site-design"), out = join(root, "out");
  mkdirSync(join(src, "tools"), { recursive: true });
  for (const f of ["build.py", "site.css", "site.js"]) copyFileSync(join(SRC, f), join(src, f));
  copyFileSync(join(SRC, "tools", "font.woff2"), join(src, "tools", "font.woff2"));
  writeFileSync(join(src, "plans.json"), JSON.stringify(plans()));
  writeFileSync(join(src, "data.json"), JSON.stringify(data(unknown, extra)));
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

describe("site build with an unknown model", () => {
  const score = (key: string, job: string) => ({
    job, key, effort: "default", rating: 0, low: -10, high: 10, duels: 4,
    free: true, firm: false, accepted: true,
  });

  it("leaves an invented model out, names it in the log, and keeps known output equal", () => {
    const withUnknown = build(true);
    expect(withUnknown.r.status, withUnknown.r.stderr).toBe(0);
    const without = build(false);
    expect(without.r.status, without.r.stderr).toBe(0);
    expect(withUnknown.r.stdout).toContain("left out models: invented-contributor-free");
    for (const name of ["index.html", "subscriptions.html", "feed.xml", "site-data.json"]) {
      expect(readFileSync(join(withUnknown.out, name), "utf8")).toBe(readFileSync(join(without.out, name), "utf8"));
    }
    const page = pageOf(withUnknown.out);
    expect(page.models.map((m: any) => m.key)).not.toContain("invented-contributor-free");
    expect(page.models.map((m: any) => m.key).sort()).toEqual(["hy4-flash-free", "iceman-free"]);
  });

  it("derives the name from the model list and the family from the stage record", () => {
    const { r, out } = build(false, {
      public: [{ id: "invented-model-free", name: "Invented Model Free", released: today, free: true }],
      families: { "invented-model-free": "claude" },
      ratings: [score("invented-model-free", "building")],
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toContain("left out models:");
    const page = pageOf(out);
    const row = page.models.find((m: any) => m.key === "invented-model-free");
    expect(row).toMatchObject({ key: "invented-model-free", name: "Invented Model", fam: "claude", free: true });
  });

  it("derives the name from a staged model id and keeps its own row", () => {
    const { r, out } = build(false, {
      go: { "invented-contributor-free": { free: true } },
      families: { "invented-contributor-free": "iceman" },
      ratings: [score("invented-contributor-free", "building")],
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toContain("left out models:");
    const page = pageOf(out);
    const row = page.models.find((m: any) => m.key === "invented-contributor-free");
    expect(row).toMatchObject({ key: "invented-contributor-free", name: "Invented Contributor", fam: "other", free: true });
    expect(page.models.map((m: any) => m.key)).not.toContain("invented-contributor");
  });

  it("keeps two similar invented models as separate rows", () => {
    const { r, out } = build(false, {
      public: [
        { id: "invented-free", name: "Invented Free", released: today, free: true },
        { id: "invented-contributor-free", name: "Invented Contributor Free", released: today, free: true },
      ],
      ratings: [score("invented-free", "building"), score("invented-contributor-free", "building")],
    });
    expect(r.status, r.stderr).toBe(0);
    const page = pageOf(out);
    const rows = Object.fromEntries(page.models.map((m: any) => [m.key, m]));
    expect(rows["invented-free"]).toMatchObject({ name: "Invented", free: true });
    expect(rows["invented-contributor-free"]).toMatchObject({ name: "Invented Contributor", free: true });
  });
});
