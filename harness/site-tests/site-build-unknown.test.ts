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
  go?: Record<string, any>;
  families?: Record<string, string>;
  stages?: Record<string, any>;
  ratings?: any[];
  included?: Record<string, any>;
  speed?: any[];
  plan?: Record<string, any>;
};

function data(unknown: boolean, extra: Extra = {}): any {
  const score = (key: string, job: string, over: object = {}) => ({
    job, key, effort: "default", rating: 0, low: -10, high: 10, duels: 4,
    free: true, firm: false, accepted: true, ...over,
  });
  const goEntry = (over: any = {}) => ({ allow: {}, rates: rate(), tiers: [rate()], free: false, ...over });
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
      ...Object.fromEntries(goNames.map((k) => [k, goEntry()])),
      ...Object.fromEntries(Object.entries(extra.go ?? {}).map(([k, v]) => [k, goEntry(v)])),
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
    ...(extra.stages ? { stages: extra.stages } : {}),
    ratings, runs: [], records, tested: {}, close: {}, task_time: {}, speed: extra.speed ?? [], first_seen: {},
  };
}

function plans(extra: Extra = {}): any {
  return {
    plans: [{
      id: "testplan", name: "Test Plan", price: 10, priceKind: "published", priceDate: today,
      src: "vendor.example/pricing", budgetKind: "none", limits: [], first: "Test plan.",
      data: { train: "No.", keep: "None.", src: "vendor.example/policy", date: today },
      limitSrc: "vendor.example/docs", note: "", payg: null, std: "iceman-free", basis: "none",
      ...(extra.plan ?? {}),
    }],
    included: { "iceman-free": { src: "vendor.example/pricing", date: today, plans: [] }, ...(extra.included ?? {}) }, untested: [],
    opendesign_multipliers: { adv: 1, src: "vendor.example/credits", date: today, rows: [["Test Model", 1]] },
  };
}

function build(unknown: boolean, extra: Extra = {}) {
  const root = mkdtempSync(join(BOX, unknown ? "with-" : "without-"));
  const src = join(root, "site-design"), out = join(root, "out");
  mkdirSync(join(src, "tools"), { recursive: true });
  for (const f of ["build.py", "site.css", "site.js", "routes.py"]) copyFileSync(join(SRC, f), join(src, f));
  copyFileSync(join(SRC, "tools", "font.woff2"), join(src, "tools", "font.woff2"));
  writeFileSync(join(src, "plans.json"), JSON.stringify(plans(extra)));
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
      stages: { "invented-model-free": { family: "claude", free: true } },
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
      stages: { "invented-contributor-free": { family: "iceman", free: true } },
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

  it("leaves foo-free out when the public list holds only foo", () => {
    const { r, out } = build(false, {
      public: [{ id: "invented-partner", name: "Invented Partner", released: today, free: false }],
      ratings: [score("invented-partner-free", "building")],
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("left out models: invented-partner-free");
    const page = pageOf(out);
    expect(page.models.map((m: any) => m.key)).not.toContain("invented-partner-free");
    expect(page.models.map((m: any) => m.key)).not.toContain("invented-partner");
  });

  it("keeps known free offer names in plans and speed and keeps known prices", () => {
    const { r, out } = build(false, {
      plan: { id: "go", name: "Go Plan", basis: "go", tier: "tier", std: "glm-5.3" },
      go: {
        "hy4-flash-free": { free: true },
        "glm-5.3": { free: false, allow: { tier: 10000 } },
      },
      included: { "hy4-flash-free": { src: "vendor.example/pricing", date: today, plans: ["go"] } },
      speed: [{ via: "opencode-go", key: "hy4-flash-free", first: 1, lo: 0.9, hi: 1.1, tps: 50, from: today, to: today }],
      ratings: [score("glm-5.3", "building")],
    });
    expect(r.status, r.stderr).toBe(0);
    const page = pageOf(out);
    const rows = Object.fromEntries(page.models.map((m: any) => [m.key, m]));
    expect(rows["hy4-flash-free"]).toMatchObject({ name: "Hy4.1 Flash", free: true, from: 0 });
    expect(rows["glm-5.3"]).toMatchObject({ name: "GLM-5.3", free: false, from: 10 });
    expect(page.names["hy4-flash-free"]).toBe("Hy4.1 Flash (free offer)");
    const plan = page.plans.find((p: any) => p.id === "go");
    expect(plan.speed.find((s: any) => s.name.includes("Hy4"))).toMatchObject({ name: "Hy4.1 Flash (free offer)" });
  });

  it("takes the family from the exact public record and keeps the site family enum", () => {
    const { r, out } = build(false, {
      public: [
        { id: "invented-model-free", name: "Invented Model", released: today, free: true, family: "gpt-astra" },
        { id: "invented-other-free", name: "Invented Other", released: today, free: true, family: "beam" },
        { id: "sonnet-invented-free", name: "Sonnet Invented", released: today, free: true, family: "beam" },
      ],
      stages: {
        "invented-model-free": { family: "claude", free: true },
        "invented-other-free": { family: "iceman", free: true },
      },
      ratings: [
        score("invented-model-free", "building"),
        score("invented-other-free", "building"),
        score("sonnet-invented-free", "building"),
      ],
    });
    expect(r.status, r.stderr).toBe(0);
    const page = pageOf(out);
    const rows = Object.fromEntries(page.models.map((m: any) => [m.key, m]));
    expect(rows["invented-model-free"].fam).toBe("gpt");
    expect(rows["invented-other-free"].fam).toBe("other");
    expect(rows["sonnet-invented-free"].fam).toBe("other");
  });

  it("does not invent a free offer from malformed free flags", () => {
    const ids = [
      "flagged-free", "flagged-number", "flagged-go", "flagged-go-number", "flagged-stage", "flagged-stage-number",
    ];
    const { r, out } = build(false, {
      public: [
        { id: "flagged-free", name: "Flagged Free", released: today, free: "false" },
        { id: "flagged-number", name: "Flagged Number", released: today, free: 1 },
      ],
      go: {
        "flagged-go": { free: "yes" },
        "flagged-go-number": { free: 1 },
      },
      stages: {
        "flagged-stage": { family: "claude", free: "true" },
        "flagged-stage-number": { family: "claude", free: 1 },
      },
      included: Object.fromEntries(ids.map((id) => [id, { src: "vendor.example/pricing", date: today, plans: ["testplan"] }])),
      ratings: ids.map((id) => score(id, "building")),
    });
    expect(r.status, r.stderr).toBe(0);
    const page = pageOf(out);
    const rows = Object.fromEntries(page.models.map((m: any) => [m.key, m]));
    for (const id of ids) {
      expect(rows[id], id).toMatchObject({ free: false, from: 10 });
      expect(rows[id].offer, id).toBe(false);
    }
    expect(rows["flagged-free"]).toMatchObject({ name: "Flagged", ended: false });
  });

  it("escapes a hostile generated public name in the page data", () => {
    const hostile = `Hostile </script><img src=x onerror="alert(1)"> & <b>`;
    const { r, out } = build(false, {
      public: [{ id: "hostile-free", name: `${hostile} Free`, released: today, free: false }],
      ratings: [score("hostile-free", "building")],
    });
    expect(r.status, r.stderr).toBe(0);
    const html = readFileSync(join(out, "index.html"), "utf8");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("</script><img");
    const page = pageOf(out);
    expect(page.models.find((m: any) => m.key === "hostile-free").name).toBe(hostile);
  });

  it("keeps the provider pairs as separate rows", () => {
    const { r, out } = build(false, {
      go: {
        "beam-contributor": { free: true },
        "iceman-contributor-free": { free: true },
      },
      stages: {
        "beam-contributor": { family: "beam", free: true },
        "beam-1.0-contributor": { family: "beam", free: true },
        "iceman-contributor-free": { family: "iceman", free: true },
      },
      ratings: [
        score("beam-contributor", "reviewing"),
        score("beam-1.0-contributor", "building"),
        score("iceman-contributor-free", "reviewing"),
      ],
    });
    expect(r.status, r.stderr).toBe(0);
    const page = pageOf(out);
    const rows = Object.fromEntries(page.models.map((m: any) => [m.key, m]));
    expect(rows["beam-contributor"]).toMatchObject({ name: "Beam Contributor", fam: "other", free: true });
    expect(rows["beam-1.0-contributor"]).toMatchObject({ name: "Beam 1.0" });
    expect(rows["iceman-contributor-free"]).toMatchObject({ name: "Iceman Contributor", fam: "other", free: true });
    expect(rows["iceman-free"]).toMatchObject({ name: "Iceman" });
  });
});
