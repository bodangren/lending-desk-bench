import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { readPublicCatalogFile } from "../../go-catalog";

/**
 * Phase 4b Red of the public Go catalog track (go_catalog_20261203).
 *
 * The file holds the price eligibility cases of the daily selector
 * (spec.md FR-5, lines 255-280). A served chat model with no valid public
 * price sits in `publicCatalog.live` and in `publicCatalog.unpriced`. The
 * selector must never offer that model as a candidate and never pick it.
 *
 * Every case builds its own catalog envelope, served list, price table, runs
 * root, and day directory under the temporary root. The picker runs offline:
 * it reads files only, and the spawn carries a fresh environment with no
 * `NODE_OPTIONS`, no `BENCH_TRACK`, and no `GO_TEST_*` value (anti-pattern
 * A11). No case reads an archived track path (anti-pattern A9).
 */

const HARNESS = resolve(import.meta.dirname, "../..");
const TSX = join(HARNESS, "node_modules/.bin/tsx");
const DATE = "2026-12-04";
const WEEK = "2026w49";

/** The four chat rows of the fixture catalog, in the order of the raw body. */
const LIVE_IDS = ["unpriced-served", "free-served", "priced-served", "priced-unserved"];
const UNPRICED_IDS = ["unpriced-served"];
const UNSERVED_IDS = ["priced-unserved"];
const SERVED_IDS = ["opencode-go/unpriced-served", "opencode-go/free-served", "opencode-go/priced-served"];

/** The eligible candidate set of the fixed selector, in the order of the pick list. */
const EXPECTED_ORDER = [
  { model: "free-served", last_test: null, requests_per_month: 0 },
  { model: "priced-served", last_test: null, requests_per_month: 50000 },
];
const EXPECTED_COUNTS = { live: 4, candidates: 2, eligible: 2, untested: 2 };
const EXPECTED_EXCLUDED = {
  unpriced: UNPRICED_IDS,
  gone: [],
  unservable: UNSERVED_IDS,
  this_week: [],
};
const EXPECTED_LINE = "DAILY_PICK date=2026-12-04 model=free-served reason=untested"
  + " last_test=none candidates=2 eligible=2 untested=2\n";

type Fixture = {
  root: string;
  home: string;
  catalog: string;
  served: string;
  pricing: string;
  runs: string;
  days: string;
};

type PickOutput = {
  schema: number;
  date: string;
  week: string;
  model: string | null;
  reason: string;
  last_test: string | null;
  counts: { live: number; candidates: number; eligible: number; untested: number };
  excluded: { unpriced: string[]; gone: string[]; unservable: string[]; this_week: string[] };
  order: Array<{ model: string; last_test: string | null; requests_per_month: number }>;
};

function makeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "go-selector-priced-"));
  const home = join(root, "home");
  const runs = join(root, "runs");
  const days = join(root, "reports", "daily");
  for (const dir of [home, runs, days]) mkdirSync(dir, { recursive: true });

  // The unpriced row names no valid input price, so the public parser rejects
  // the row and the selector must read it as live and unpriced. The free row
  // states four explicit zero prices, so it is a valid price. The two paid
  // rows carry ordinary prices; only one of them sits in the served list.
  const rawBody = JSON.stringify({
    object: "list",
    data: [
      { id: "unpriced-served", type: "chat", cost: { text: { input: { price: null }, output: { price: 2 } } } },
      { id: "free-served", type: "chat", cost: { text: { input: { price: 0, cache: { read: 0, write: 0 } }, output: { price: 0 } } } },
      { id: "priced-served", type: "chat", cost: { text: { input: { price: 1 }, output: { price: 2 } } } },
      { id: "priced-unserved", type: "chat", cost: { text: { input: { price: 1 }, output: { price: 2 } } } },
    ],
  });
  const catalog = join(root, "public-catalog.json");
  writeFileSync(catalog, JSON.stringify({
    url: "https://opencode.ai/inference/go/v1/models",
    fetched_at: "2026-12-04T10:00:00.000Z",
    sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
    raw_body: rawBody,
  }));

  const served = join(root, "served.txt");
  writeFileSync(served, `${SERVED_IDS.join("\n")}\n`);

  // The price table of the fixture. It names the pick minimum, so the picker
  // uses the pick list of spec D26. Every model is on that list. The two
  // unlimited models come first in the page order, so the unpriced model
  // would be the first candidate when the price rule is missing.
  const pricing = join(root, "pricing.json");
  writeFileSync(pricing, JSON.stringify({
    schema: 1,
    source: "test",
    retrieved: "2026-12-04",
    provider: "opencode-go",
    pick_min_requests_per_month: 10000,
    requests_source: "test",
    requests_read: "2026-12-04",
    deepseek_rate: "off-peak",
    aliases: {},
    apis: { "openai-completions": { baseUrl: "https://example.invalid" } },
    models: {
      "unpriced-served": {
        name: "unpriced-served", api: "openai-completions", batch: true, high_usage: true,
        requests_unlimited: true, page_order: 1, monthly_usage_usd: 0,
        rates: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 },
      },
      "free-served": {
        name: "free-served", api: "openai-completions", batch: true, high_usage: true,
        requests_unlimited: true, page_order: 2, monthly_usage_usd: 0,
        rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
      "priced-served": {
        name: "priced-served", api: "openai-completions", batch: true, high_usage: true,
        requests_per_month: 50000, page_order: 3, monthly_usage_usd: 15,
        rates: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 },
      },
      "priced-unserved": {
        name: "priced-unserved", api: "openai-completions", batch: true, high_usage: true,
        requests_per_month: 400000, page_order: 4, monthly_usage_usd: 15,
        rates: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 },
      },
    },
  }));

  return { root, home, catalog, served, pricing, runs, days };
}

/** Runs the picker with a fresh environment. No inherited seam value reaches it. */
function runPick(f: Fixture) {
  return spawnSync(TSX, [
    join(HARNESS, "daily-pick.ts"),
    "--public-catalog", f.catalog,
    "--served", f.served,
    "--date", DATE,
    "--runs-root", f.runs,
    "--pricing", f.pricing,
    "--day-dir", f.days,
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

/** Runs the picker and reads its JSON output. A fault fails the case. */
function pick(f: Fixture): { output: PickOutput; stderr: string } {
  const result = runPick(f);
  expect(result.error, `the picker must run: ${result.error?.message ?? ""}`).toBeUndefined();
  expect(result.status, `the picker must exit 0\nstderr: ${result.stderr}`).toBe(0);
  const output = JSON.parse(result.stdout) as PickOutput;
  return { output, stderr: result.stderr };
}

describe("daily selector price eligibility", () => {
  it("fixture precondition: the served chat model has no valid public price", () => {
    const f = makeFixture();
    try {
      const catalog = readPublicCatalogFile(f.catalog, { quiet: true });
      expect(catalog.live, "every chat row of the fixture is live").toEqual(LIVE_IDS);
      expect(catalog.unpriced, "the row without a valid price is unpriced").toEqual(UNPRICED_IDS);
      expect(Object.hasOwn(catalog.catalog.models, "unpriced-served"), "the unpriced row holds no model").toBe(false);
      expect(Object.hasOwn(catalog.catalog.models, "free-served"), "the free row holds a model").toBe(true);
      expect(catalog.catalog.models["free-served"].rates, "the free row states four zero prices")
        .toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
      expect(Object.hasOwn(catalog.catalog.models, "priced-served"), "the paid row holds a model").toBe(true);
      const served = readFileSync(f.served, "utf8").split("\n").filter((line) => line !== "");
      expect(served, "the served list holds the unpriced model").toEqual(SERVED_IDS);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }, 60_000);

  it("the eligible candidate set holds no served chat model with no valid public price", () => {
    const f = makeFixture();
    try {
      const { output } = pick(f);
      expect(output.week, "the picker reads the ISO week of the date").toBe(WEEK);
      expect(output.order, "a served chat model with no valid public price must not be a candidate")
        .toEqual(EXPECTED_ORDER);
      expect(output.counts, "the candidate counts must not count an unpriced model")
        .toEqual(EXPECTED_COUNTS);
      expect(output.excluded, "the unpriced and unservable lists must name their models")
        .toEqual(EXPECTED_EXCLUDED);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }, 120_000);

  it("the daily pick never names a served chat model with no valid public price", () => {
    const f = makeFixture();
    try {
      const { output, stderr } = pick(f);
      expect(stderr, "the labeled line must name the eligible pick and the candidate counts")
        .toBe(EXPECTED_LINE);
      expect(output.model, "the pick must not be a served chat model with no valid public price")
        .toBe("free-served");
      expect(output.reason, "the pick reason stays untested").toBe("untested");
      expect(output.last_test, "an untested model has no last test date").toBeNull();
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }, 120_000);

  it("a priced and served model stays a candidate", () => {
    const f = makeFixture();
    try {
      const { output } = pick(f);
      expect(output.order.map((row) => row.model), "the priced and served model stays on the list")
        .toContain("priced-served");
      expect(output.excluded.unpriced, "the priced model is not unpriced").not.toContain("priced-served");
      expect(output.excluded.unservable, "the priced model is not unservable").not.toContain("priced-served");
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }, 120_000);

  it("a priced but unserved model stays excluded as unservable", () => {
    const f = makeFixture();
    try {
      const { output } = pick(f);
      expect(output.excluded.unservable, "the unserved model stays in the unservable list")
        .toEqual(UNSERVED_IDS);
      expect(output.order.map((row) => row.model), "the unserved model is no candidate")
        .not.toContain("priced-unserved");
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }, 120_000);

  it("a free model with explicit zero prices stays eligible", () => {
    const f = makeFixture();
    try {
      const { output } = pick(f);
      expect(output.order.map((row) => row.model), "a zero price is a valid price, so the free model stays")
        .toContain("free-served");
      expect(output.excluded.unpriced, "the free model is not unpriced").not.toContain("free-served");
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }, 120_000);
});
