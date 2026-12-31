// The retest branch of the daily pick refill (PM 2026-11-30 10:45).
//
// When no untested high-use model is left, the pick returns the oldest board
// entry with reason=retest, and cron-daily.sh accepts reason=retest at its
// high-use guard. The existing go-guard and cost limits stay untouched.
//
// R1 and R2 invoke the TypeScript picker with synthetic files in a temporary
// root. The board entries use the real benchmark.json shape: the route in
// `provider_model` and the entry date in `repeats.runs` and `sources` run
// ids (the Sunday of the run id ISO week). All three models sit on the board,
// so no new high-use model is left (the P6 shape that ends in model=none).
// R3 runs a copy of cron-daily.sh in a temporary repository with a stub
// selector, following the C13 shape. No case starts a model, a job, a network
// request, or a write outside the temporary root.
import { spawnSync } from "node:child_process";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { mirrorFrozenPrices, publicCatalogJson } from "./public-catalog-fixture";

const ROOT = resolve(import.meta.dirname, "../..");
const HARNESS = join(ROOT, "harness");
const TMP_ROOT = "/tmp/opencode";
const DATE = "2026-11-16";
const RETEST = "retest refill";

// Board entries with different published dates: 2026w40, 2026w44, 2026w46
// give Sundays 2026-10-04, 2026-11-01, 2026-11-15. The oldest entry is first.
const OLD_MODEL = "retest-old-model";
const MID_MODEL = "retest-mid-model";
const NEW_MODEL = "retest-new-model";
const OLD_WEEK = "2026w40";
const MID_WEEK = "2026w44";
const NEW_WEEK = "2026w46";
const OLD_DATE = "2026-10-04";
const LOW_MODEL = "low-model";

let FAILED = 0;
let PASS_COUNT = 0;
let FAIL_COUNT = 0;
const RESULTS: string[] = [];
function pass(label: string) { PASS_COUNT++; RESULTS.push(`PASS: ${label}`); }
function fail(label: string, error: unknown) {
  FAILED = 1; FAIL_COUNT++;
  RESULTS.push(`FAIL: ${label}: ${error instanceof Error ? error.message : String(error)}`);
}

afterAll(() => {
  for (const result of RESULTS) console.log(result);
  console.log(`=== Total: ${PASS_COUNT + FAIL_COUNT} checks (PASS=${PASS_COUNT}, FAIL=${FAIL_COUNT}) ===`);
  expect(FAILED, "daily pick retest check counters").toBe(FAIL_COUNT > 0 ? 1 : 0);
});

// ---- Picker fixtures (the daily-pick-board shape) -----------------------------

type PickFixture = {
  root: string; home: string; pricing: string; catalog: string; served: string;
  runs: string; days: string; board: string;
};
type PickResult = { status: number | null; stdout: string; stderr: string; error: string };

function pickFixture(): PickFixture {
  mkdirSync(TMP_ROOT, { recursive: true });
  const root = mkdtempSync(join(TMP_ROOT, "daily-pick-retest-"));
  const home = join(root, "home");
  const pricing = join(root, "pricing.json");
  const catalog = join(root, "catalog.json");
  const served = join(root, "served.txt");
  const runs = join(root, "runs");
  const days = join(root, "reports/daily");
  const board = join(root, "benchmark.json");
  for (const dir of [home, runs, days]) mkdirSync(dir, { recursive: true });
  const f = { root, home, pricing, catalog, served, runs, days, board };
  writeListPricing(f, [
    { id: OLD_MODEL, rpm: 30000, order: 1 },
    { id: MID_MODEL, rpm: 20000, order: 2 },
    { id: NEW_MODEL, rpm: 10000 + 5000, order: 3 },
  ]);
  writeLive(f, [OLD_MODEL, MID_MODEL, NEW_MODEL]);
  writeRetestBoard(f, [
    { id: OLD_MODEL, week: OLD_WEEK },
    { id: MID_MODEL, week: MID_WEEK },
    { id: NEW_MODEL, week: NEW_WEEK },
  ]);
  return f;
}

type ListSpec = { id: string; rpm?: number; unlimited?: boolean; order?: number; supersededBy?: string; paid?: boolean; rates?: unknown; tiers?: unknown };

function writeListPricing(f: PickFixture, specs: ListSpec[]): void {
  const models: Record<string, unknown> = {};
  for (const spec of specs) {
    const entry: Record<string, unknown> = { name: spec.id, api: "openai-completions", batch: true,
      monthly_usage_usd: 15,
      rates: spec.rates !== undefined ? spec.rates : spec.paid
        ? { input: 2.0, output: 6.0, cacheRead: 0.5, cacheWrite: 0 }
        : { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
    if (spec.unlimited) entry.requests_unlimited = true;
    else entry.requests_per_month = spec.rpm ?? 0;
    if (spec.order !== undefined) entry.page_order = spec.order;
    if (spec.supersededBy) entry.superseded_by = spec.supersededBy;
    if (spec.tiers !== undefined) entry.tiers = spec.tiers;
    models[spec.id] = entry;
  }
  writeFileSync(f.pricing, JSON.stringify({
    schema: 1, source: "test", retrieved: "2026-11-15", provider: "opencode-go",
    pick_min_requests_per_month: 10000, requests_source: "https://opencode.ai/docs/console/go/",
    requests_read: "2026-11-15", deepseek_rate: "off-peak", aliases: {},
    apis: { "openai-completions": { baseUrl: "https://example.invalid" } }, models,
  }));
}

// The board shape of docs/assets/data/benchmark.json: the route in
// `provider_model`, the entry date in `repeats.runs` and `sources` run ids.
function writeRetestBoard(f: PickFixture, entries: Array<{ id: string; week: string }>): void {
  writeFileSync(f.board, JSON.stringify({
    schema: 1,
    models: entries.map((entry) => ({
      id: entry.id,
      provider_model: `opencode-go/${entry.id}`,
      repeats: { week: entry.week, runs: [`a-${entry.id}-${entry.week}-r1`] },
      sources: { agent: `runs/a-${entry.id}-${entry.week}-r1` },
    })),
    history: { models: [] },
  }, null, 2) + "\n");
}

function writeLive(f: PickFixture, ids: string[]): void {
  writeFileSync(f.catalog, publicCatalogJson(ids));
  writeServed(f, ids);
}

function writeServed(f: PickFixture, ids: string[]): void {
  writeFileSync(f.served, ids.length ? ids.map((id) => `opencode-go/${id}`).join("\n") + "\n" : "");
}

// A run of the board model in the pick week, so the model lands in
// excluded.this_week. The day record pins its last test date before the
// board dates, so the entry stays the oldest while this_week excludes it.
function plantPickRun(f: PickFixture, runId: string, model: string): void {
  const artifacts = join(f.runs, runId, "artifacts");
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(join(artifacts, "provenance.json"), JSON.stringify({
    executor: { kind: "opencode" }, model: `opencode-go/${model}`, arm: "a", track: "build",
  }));
}

function writeDayRecord(f: PickFixture, date: string, runIds: string[]): void {
  writeFileSync(join(f.days, `${date}.json`), JSON.stringify({ date, run_ids: runIds }));
}

function baseEnv(f: PickFixture): Record<string, string> {
  return { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: f.home, TSX_DISABLE_CACHE: "1" };
}

function runTs(f: PickFixture, exclude: string[] = []): PickResult {
  mirrorFrozenPrices(f.catalog, f.pricing);
  const args = [
    join(HARNESS, "daily-pick.ts"), "--public-catalog", f.catalog, "--served", f.served,
    "--date", DATE, "--runs-root", f.runs, "--pricing", f.pricing, "--day-dir", f.days,
    "--board", f.board,
  ];
  if (exclude.length) args.push("--exclude", exclude.join(","));
  const r = spawnSync(join(HARNESS, "node_modules/.bin/tsx"), args, {
    cwd: HARNESS, env: baseEnv(f), encoding: "utf8", timeout: 20_000, maxBuffer: 4 * 1024 * 1024,
  });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", error: r.error?.message ?? "" };
}

function labeled(result: PickResult, prefix: string): string {
  return result.stderr.split(/\r?\n/).find(line => line.startsWith(prefix)) ?? "";
}

describe("daily pick retest", () => {
  it("R1 an empty pick returns the oldest board entry with reason=retest", async () => {
    console.log("=== R1 an empty pick returns the oldest board entry with reason=retest ===");
    const f = pickFixture();
    try {
      const result = runTs(f);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
      const output = JSON.parse(result.stdout) as { model: string | null; reason: string; last_test: string | null };
      expect(output.model, `${RETEST}: the oldest board entry must be picked`).toBe(OLD_MODEL);
      expect(output.reason, `${RETEST}: the reason must be retest`).toBe("retest");
      expect(result.stdout, `${RETEST}: the output must carry the board route`).toContain(`opencode-go/${OLD_MODEL}`);
      expect(output.last_test, `${RETEST}: the oldest entry date must win`).toBe(OLD_DATE);
      expect(labeled(result, "DAILY_PICK "), `${RETEST}: the DAILY_PICK line must name retest`)
        .toContain("reason=retest");
      pass("R1 an empty pick returns the oldest board entry with reason=retest");
    } catch (error) {
      fail("R1 an empty pick returns the oldest board entry with reason=retest", error);
      throw error;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });

  it("R2 the exclude list moves the retest pick to the next oldest entry", async () => {
    console.log("=== R2 the exclude list moves the retest pick to the next oldest entry ===");
    const f = pickFixture();
    try {
      const result = runTs(f, [OLD_MODEL]);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
      const output = JSON.parse(result.stdout) as { model: string | null; reason: string };
      expect(output.model, `${RETEST}: the excluded entry must stay out of the pick`).toBe(MID_MODEL);
      expect(output.reason, `${RETEST}: the reason must stay retest`).toBe("retest");
      expect(result.stdout, `${RETEST}: the output must carry the next oldest board route`)
        .toContain(`opencode-go/${MID_MODEL}`);
      expect(result.stdout, `${RETEST}: the excluded route must stay out of the pick`)
        .not.toContain(`opencode-go/${OLD_MODEL}`);
      pass("R2 the exclude list moves the retest pick to the next oldest entry");
    } catch (error) {
      fail("R2 the exclude list moves the retest pick to the next oldest entry", error);
      throw error;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });

  it("R3 the job accepts reason=retest at the high-use guard and still refuses any other reason", async () => {
    console.log("=== R3 the job accepts reason=retest at the high-use guard and still refuses any other reason ===");
    const f = jobFixture();
    const g = jobFixture();
    try {
      setBoard(f, 9);
      const retest = runJob(f, { env: { PICK_MODEL: LOW_MODEL, PICK_REASON: "retest" } });
      expect(lines(retest, "DAILY SKIP ").filter(line => line.startsWith("DAILY SKIP not high-use")),
        `${RETEST}: a retest pick must pass the high-use guard\n${retest.stdout}\n${retest.stderr}`).toEqual([]);
      expect(retest.status, `${RETEST}: a retest night must run\n${retest.stdout}\n${retest.stderr}`).toBe(0);
      expect(batchCalls(f).map(call => call.track), `${RETEST}: a retest night must run every track batch`)
        .toEqual(["build", "bugfix", "tests", "change"]);
      setBoard(g, 9);
      const other = runJob(g, { env: { PICK_MODEL: LOW_MODEL, PICK_REASON: "stalest" } });
      expect(other.status, `${RETEST}: a model outside the high-use list must exit 3\n${other.stdout}\n${other.stderr}`).toBe(3);
      expect(lines(other, "DAILY SKIP "), `${RETEST}: the job must print the pinned skip line`)
        .toEqual([`DAILY SKIP not high-use: ${LOW_MODEL}`]);
      expect(batchCalls(g), `${RETEST}: the skip must stop before the first batch`).toEqual([]);
      const sent = sinkLines(g);
      expect(sent, `${RETEST}: the skip must send one notice`).toHaveLength(1);
      expect(sent[0], `${RETEST}: the notice must name the model and the reason`)
        .toContain(`exit=3: not high-use: ${LOW_MODEL}`);
      pass("R3 the job accepts reason=retest at the high-use guard and still refuses any other reason");
    } catch (error) {
      fail("R3 the job accepts reason=retest at the high-use guard and still refuses any other reason", error);
      throw error;
    } finally {
      rmSync(f.root, { recursive: true, force: true });
      rmSync(g.root, { recursive: true, force: true });
    }
  }, 120_000);

  it("R4 a gone oldest entry is skipped for the next oldest entry", async () => {
    console.log("=== R4 a gone oldest entry is skipped for the next oldest entry ===");
    const f = pickFixture();
    try {
      writeLive(f, [MID_MODEL, NEW_MODEL]);
      const result = runTs(f);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      const output = JSON.parse(result.stdout) as {
        model: string | null; reason: string; excluded: { gone: string[] };
      };
      expect(output.excluded.gone, `${RETEST}: the oldest entry must sit in excluded.gone`)
        .toContain(OLD_MODEL);
      expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
      expect(output.model, `${RETEST}: the gone entry must stay out of the pick`).toBe(MID_MODEL);
      expect(output.reason, `${RETEST}: the reason must be retest`).toBe("retest");
      expect(result.stdout, `${RETEST}: the output must carry the next oldest board route`)
        .toContain(`opencode-go/${MID_MODEL}`);
      pass("R4 a gone oldest entry is skipped for the next oldest entry");
    } catch (error) {
      fail("R4 a gone oldest entry is skipped for the next oldest entry", error);
      throw error;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });

  it("R4 an unservable oldest entry is skipped for the next oldest entry", async () => {
    console.log("=== R4 an unservable oldest entry is skipped for the next oldest entry ===");
    const f = pickFixture();
    try {
      writeServed(f, [MID_MODEL, NEW_MODEL]);
      const result = runTs(f);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      const output = JSON.parse(result.stdout) as {
        model: string | null; reason: string; excluded: { unservable: string[] };
      };
      expect(output.excluded.unservable, `${RETEST}: the oldest entry must sit in excluded.unservable`)
        .toContain(OLD_MODEL);
      expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
      expect(output.model, `${RETEST}: the unservable entry must stay out of the pick`).toBe(MID_MODEL);
      expect(output.reason, `${RETEST}: the reason must be retest`).toBe("retest");
      pass("R4 an unservable oldest entry is skipped for the next oldest entry");
    } catch (error) {
      fail("R4 an unservable oldest entry is skipped for the next oldest entry", error);
      throw error;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });

  it("R4 an unpriced oldest entry is skipped for the next oldest entry", async () => {
    console.log("=== R4 an unpriced oldest entry is skipped for the next oldest entry ===");
    const f = pickFixture();
    try {
      writeListPricing(f, [
        { id: MID_MODEL, rpm: 20000, order: 2 },
        { id: NEW_MODEL, rpm: 15000, order: 3 },
      ]);
      // The old oldest entry has no price row; the public catalog lists it without a valid price.
      writeFileSync(f.catalog, publicCatalogJson([OLD_MODEL, MID_MODEL, NEW_MODEL], { unpriced: [OLD_MODEL] }));
      const result = runTs(f);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      const output = JSON.parse(result.stdout) as {
        model: string | null; reason: string; excluded: { unpriced: string[] };
      };
      expect(output.excluded.unpriced, `${RETEST}: the oldest entry must sit in excluded.unpriced`)
        .toContain(OLD_MODEL);
      expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
      expect(output.model, `${RETEST}: the unpriced entry must stay out of the pick`).toBe(MID_MODEL);
      expect(output.reason, `${RETEST}: the reason must be retest`).toBe("retest");
      pass("R4 an unpriced oldest entry is skipped for the next oldest entry");
    } catch (error) {
      fail("R4 an unpriced oldest entry is skipped for the next oldest entry", error);
      throw error;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });

  it("R4 a this-week oldest entry is skipped for the next oldest entry", async () => {
    console.log("=== R4 a this-week oldest entry is skipped for the next oldest entry ===");
    const f = pickFixture();
    try {
      plantPickRun(f, `a-${OLD_MODEL}-2026w47-r1`, OLD_MODEL);
      writeDayRecord(f, "2026-10-01", [`a-${OLD_MODEL}-2026w47-r1`]);
      const result = runTs(f);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      const output = JSON.parse(result.stdout) as {
        model: string | null; reason: string; excluded: { this_week: string[] };
      };
      expect(output.excluded.this_week, `${RETEST}: the oldest entry must sit in excluded.this_week`)
        .toContain(OLD_MODEL);
      expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
      expect(output.model, `${RETEST}: the this-week entry must stay out of the pick`).toBe(MID_MODEL);
      expect(output.reason, `${RETEST}: the reason must be retest`).toBe("retest");
      pass("R4 a this-week oldest entry is skipped for the next oldest entry");
    } catch (error) {
      fail("R4 a this-week oldest entry is skipped for the next oldest entry", error);
      throw error;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });

  it("R5 a paid oldest entry is skipped for the next oldest free entry", async () => {
    console.log("=== R5 a paid oldest entry is skipped for the next oldest free entry ===");
    const f = pickFixture();
    try {
      writeListPricing(f, [
        { id: OLD_MODEL, rpm: 30000, order: 1, paid: true },
        { id: MID_MODEL, rpm: 20000, order: 2 },
        { id: NEW_MODEL, rpm: 15000, order: 3 },
      ]);
      const result = runTs(f);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
      const output = JSON.parse(result.stdout) as { model: string | null; reason: string };
      expect(output.model, `${RETEST}: the paid entry must stay out of the pick`).toBe(MID_MODEL);
      expect(output.reason, `${RETEST}: the reason must be retest`).toBe("retest");
      expect(result.stdout, `${RETEST}: the output must carry the free board route`)
        .toContain(`opencode-go/${MID_MODEL}`);
      pass("R5 a paid oldest entry is skipped for the next oldest free entry");
    } catch (error) {
      fail("R5 a paid oldest entry is skipped for the next oldest free entry", error);
      throw error;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });

  it("R6 an excluded-or-paid board keeps the exit-3 skip", async () => {
    console.log("=== R6 an excluded-or-paid board keeps the exit-3 skip ===");
    const f = pickFixture();
    try {
      writeListPricing(f, [
        { id: OLD_MODEL, rpm: 30000, order: 1, paid: true },
        { id: MID_MODEL, rpm: 20000, order: 2, paid: true },
        { id: NEW_MODEL, rpm: 15000, order: 3, paid: true },
      ]);
      const result = runTs(f);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(result.status, `${RETEST}: a night with no eligible retest entry must exit 3\n${result.stderr}`).toBe(3);
      const output = JSON.parse(result.stdout) as { model: string | null };
      expect(output.model, `${RETEST}: the output must name no model`).toBeNull();
      expect(labeled(result, "DAILY_PICK "), `${RETEST}: the DAILY_PICK line must name no model`)
        .toContain("model=none");
      pass("R6 an excluded-or-paid board keeps the exit-3 skip");
    } catch (error) {
      fail("R6 an excluded-or-paid board keeps the exit-3 skip", error);
      throw error;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });

  // F10: this_week must cover every retest candidate, not only high-use ones.
  // OFF_LIST is a free board model below the request floor, so the untested
  // path never lists it. Its current-week run must still block the retest.
  // The day record pins that run's date before every board date, so the
  // entry stays the date-oldest while its run week excludes it.
  it("R7 an off-list current-week entry is skipped for the next oldest entry", async () => {
    console.log("=== R7 an off-list current-week entry is skipped for the next oldest entry ===");
    const off = "off-list-model";
    const elig = "elig-model";
    const setup = (): PickFixture => {
      mkdirSync(TMP_ROOT, { recursive: true });
      const root = mkdtempSync(join(TMP_ROOT, "daily-pick-retest-"));
      const home = join(root, "home");
      const pricing = join(root, "pricing.json");
      const catalog = join(root, "catalog.json");
      const served = join(root, "served.txt");
      const runs = join(root, "runs");
      const days = join(root, "reports/daily");
      const board = join(root, "benchmark.json");
      for (const dir of [home, runs, days]) mkdirSync(dir, { recursive: true });
      const f = { root, home, pricing, catalog, served, runs, days, board };
      writeListPricing(f, [
        { id: off, rpm: 100, order: 1 },
        { id: elig, rpm: 30000, order: 2 },
      ]);
      writeLive(f, [off, elig]);
      writeRetestBoard(f, [
        { id: off, week: OLD_WEEK },
        { id: elig, week: MID_WEEK },
      ]);
      return f;
    };
    const f = setup();
    const g = setup();
    const h = setup();
    try {
      // A run in the pick week whose day record pins its date before every
      // board date: the entry stays the date-oldest while its run week
      // excludes it.
      plantPickRun(f, `a-${off}-2026w47-r1`, off);
      writeDayRecord(f, "2026-10-01", [`a-${off}-2026w47-r1`]);
      const result = runTs(f);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
      const output = JSON.parse(result.stdout) as { model: string | null; reason: string };
      expect(output.model, `${RETEST}: the current-week entry must stay out of the pick`).toBe(elig);
      expect(output.reason, `${RETEST}: the reason must be retest`).toBe("retest");
      // Without the second entry the night keeps the exit-3 skip.
      rmSync(g.board);
      writeRetestBoard(g, [{ id: off, week: MID_WEEK }]);
      writeListPricing(g, [{ id: off, rpm: 100, order: 1 }]);
      writeLive(g, [off]);
      plantPickRun(g, `a-${off}-2026w47-r1`, off);
      writeDayRecord(g, "2026-10-01", [`a-${off}-2026w47-r1`]);
      const alone = runTs(g);
      expect(alone.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(alone.status, `${RETEST}: a night with no eligible retest entry must exit 3\n${alone.stderr}`).toBe(3);
      expect((JSON.parse(alone.stdout) as { model: string | null }).model,
        `${RETEST}: the output must name no model`).toBeNull();
      // Control: the same model with its last run in an earlier ISO week is
      // still pickable.
      rmSync(h.board);
      writeRetestBoard(h, [{ id: off, week: MID_WEEK }]);
      writeListPricing(h, [{ id: off, rpm: 100, order: 1 }]);
      writeLive(h, [off]);
      plantPickRun(h, `a-${off}-2026w40-r1`, off);
      const control = runTs(h);
      expect(control.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(control.status, `${RETEST}: the control pick must exit 0\n${control.stderr}`).toBe(0);
      expect((JSON.parse(control.stdout) as { model: string | null }).model,
        `${RETEST}: the earlier-week entry stays pickable`).toBe(off);
      pass("R7 an off-list current-week entry is skipped for the next oldest entry");
    } catch (error) {
      fail("R7 an off-list current-week entry is skipped for the next oldest entry", error);
      throw error;
    } finally {
      rmSync(f.root, { recursive: true, force: true });
      rmSync(g.root, { recursive: true, force: true });
      rmSync(h.root, { recursive: true, force: true });
    }
  });

  // F11: free means four explicit numeric zero rates and no paid alternative
  // rates. Each row holds two dated board entries: the row record (oldest) and
  // a known-free next entry. Malformed or paid-tier oldest entries must be
  // skipped; only the positive control picks the oldest entry.
  const R8_ROW = "row-model";
  const R8_NEXT = "next-model";
  function r8Fixture(pricing: (f: PickFixture) => void): PickFixture {
    const f = pickFixture();
    rmSync(f.board);
    writeRetestBoard(f, [
      { id: R8_ROW, week: OLD_WEEK },
      { id: R8_NEXT, week: MID_WEEK },
    ]);
    writeLive(f, [R8_ROW, R8_NEXT]);
    pricing(f);
    return f;
  }
  function r8Case(label: string, pricing: (f: PickFixture) => void, want: string) {
    it(label, async () => {
      console.log(`=== ${label} ===`);
      const f = r8Fixture(pricing);
      try {
        const result = runTs(f);
        expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
        expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
        const output = JSON.parse(result.stdout) as { model: string | null; reason: string };
        expect(output.model, `${RETEST}: the free entry must be picked`).toBe(want);
        expect(output.reason, `${RETEST}: the reason must be retest`).toBe("retest");
        pass(label);
      } catch (error) {
        fail(label, error);
        throw error;
      } finally { rmSync(f.root, { recursive: true, force: true }); }
    });
  }
  function r8Pricing(rates: unknown, tiers?: unknown): (f: PickFixture) => void {
    return (f) => writeListPricing(f, [
      { id: R8_ROW, rpm: 30000, order: 1, rates, ...(tiers !== undefined ? { tiers } : {}) },
      { id: R8_NEXT, rpm: 20000, order: 2 },
    ]);
  }
  const ZERO_RATES = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  r8Case("R8 empty rates are not free", r8Pricing({}), R8_NEXT);
  r8Case("R8 a non-zero input rate is not free",
    r8Pricing({ ...ZERO_RATES, input: 2.0 }), R8_NEXT);
  r8Case("R8 a non-zero output rate is not free",
    r8Pricing({ ...ZERO_RATES, output: 6.0 }), R8_NEXT);
  r8Case("R8 a non-zero cacheRead rate is not free",
    r8Pricing({ ...ZERO_RATES, cacheRead: 0.5 }), R8_NEXT);
  r8Case("R8 a non-zero cacheWrite rate is not free",
    r8Pricing({ ...ZERO_RATES, cacheWrite: 0.3 }), R8_NEXT);
  r8Case("R8 a string rate is not free",
    r8Pricing({ ...ZERO_RATES, input: "2.0" }), R8_NEXT);
  r8Case("R8 a null rate is not free",
    r8Pricing({ ...ZERO_RATES, input: null }), R8_NEXT);
  r8Case("R8 an absent price record is not free", (f) => writeListPricing(f, [
    { id: R8_NEXT, rpm: 20000, order: 2 },
  ]), R8_NEXT);
  r8Case("R8 a paid token tier is not free",
    r8Pricing(ZERO_RATES, [{ inputTokensAbove: 1000, input: 2.0, output: 6.0, cacheRead: 0.5, cacheWrite: 0 }]),
    R8_NEXT);
  r8Case("R8 four explicit zero rates with no tiers are free",
    r8Pricing(ZERO_RATES), R8_ROW);

  // F12: run-specific dates merge from both sources, then the latest date per
  // model wins. Sundays: 2026w40 is 2026-10-04, 2026w42 is 2026-10-18,
  // 2026w43 is 2026-10-25, 2026w44 is 2026-11-01, 2026w46 is 2026-11-15,
  // 2026w48 is 2026-11-29.
  it("R9 a newer published run beats an older local run", async () => {
    console.log("=== R9 a newer published run beats an older local run ===");
    const f = pickFixture();
    try {
      writeListPricing(f, [
        { id: "alpha-model", rpm: 30000, order: 1 },
        { id: "beta-model", rpm: 20000, order: 2 },
      ]);
      writeLive(f, ["alpha-model", "beta-model"]);
      rmSync(f.board);
      writeRetestBoard(f, [
        { id: "alpha-model", week: "2026w48" },
        { id: "beta-model", week: "2026w44" },
      ]);
      plantPickRun(f, "a-alpha-model-2026w40-r1", "alpha-model");
      const result = runTs(f);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
      const output = JSON.parse(result.stdout) as { model: string | null; last_test: string | null };
      expect(output.model, `${RETEST}: the newer published date must win`).toBe("beta-model");
      expect(output.last_test, `${RETEST}: the pick date is the Sunday of week 44`).toBe("2026-11-01");
      pass("R9 a newer published run beats an older local run");
    } catch (error) {
      fail("R9 a newer published run beats an older local run", error);
      throw error;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });

  it("R9 an older local run does not override a newer published run", async () => {
    console.log("=== R9 an older local run does not override a newer published run ===");
    const f = pickFixture();
    try {
      writeListPricing(f, [
        { id: "gamma-model", rpm: 30000, order: 1 },
        { id: "delta-model", rpm: 20000, order: 2 },
      ]);
      writeLive(f, ["gamma-model", "delta-model"]);
      rmSync(f.board);
      writeRetestBoard(f, [
        { id: "gamma-model", week: "2026w46" },
        { id: "delta-model", week: "2026w44" },
      ]);
      plantPickRun(f, "a-gamma-model-2026w42-r1", "gamma-model");
      const result = runTs(f);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
      const output = JSON.parse(result.stdout) as { model: string | null; last_test: string | null };
      expect(output.model, `${RETEST}: the newer published date must win`).toBe("delta-model");
      expect(output.last_test, `${RETEST}: the pick date is the Sunday of week 44`).toBe("2026-11-01");
      pass("R9 an older local run does not override a newer published run");
    } catch (error) {
      fail("R9 an older local run does not override a newer published run", error);
      throw error;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });

  it("R9 a day record dates its run id in the merge", async () => {
    console.log("=== R9 a day record dates its run id in the merge ===");
    const f = pickFixture();
    try {
      writeListPricing(f, [
        { id: "epsilon-model", rpm: 30000, order: 1 },
        { id: "zeta-model", rpm: 20000, order: 2 },
      ]);
      writeLive(f, ["epsilon-model", "zeta-model"]);
      rmSync(f.board);
      writeRetestBoard(f, [
        { id: "epsilon-model", week: "2026w46" },
        { id: "zeta-model", week: "2026w44" },
      ]);
      // Incomplete local history: the only local run is an older week under
      // a different run id. The day record names the board run id, which has
      // no local run directory.
      plantPickRun(f, "a-zeta-model-2026w40-r1", "zeta-model");
      writeDayRecord(f, "2026-11-10", ["a-zeta-model-2026w44-r1"]);
      const result = runTs(f);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
      const output = JSON.parse(result.stdout) as { model: string | null; reason: string; last_test: string | null };
      expect(output.model, `${RETEST}: the merged latest date must win`).toBe("zeta-model");
      expect(output.reason, `${RETEST}: the reason must be retest`).toBe("retest");
      expect(output.last_test, `${RETEST}: the day date rules its run id`).toBe("2026-11-10");
      // Without the day record the same run ids date to the week Sunday.
      rmSync(join(f.days, "2026-11-10.json"));
      const noRecord = runTs(f);
      expect(noRecord.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(noRecord.status, `${RETEST}: the retest pick must exit 0\n${noRecord.stderr}`).toBe(0);
      const noRecordOutput = JSON.parse(noRecord.stdout) as { model: string | null; last_test: string | null };
      expect(noRecordOutput.model, `${RETEST}: the pick must stay zeta-model`).toBe("zeta-model");
      expect(noRecordOutput.last_test, `${RETEST}: the run dates to the Sunday of week 44`).toBe("2026-11-01");
      pass("R9 a day record dates its run id in the merge");
    } catch (error) {
      fail("R9 a day record dates its run id in the merge", error);
      throw error;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });

  it("R9d a day record before the week Sunday rules its run id", async () => {
    console.log("=== R9d a day record before the week Sunday rules its run id ===");
    const f = pickFixture();
    try {
      writeListPricing(f, [
        { id: "epsilon-model", rpm: 30000, order: 1 },
        { id: "zeta-model", rpm: 20000, order: 2 },
      ]);
      writeLive(f, ["epsilon-model", "zeta-model"]);
      rmSync(f.board);
      writeRetestBoard(f, [
        { id: "epsilon-model", week: "2026w46" },
        { id: "zeta-model", week: "2026w44" },
      ]);
      // No local run directory: only the board run id carries the day date.
      writeDayRecord(f, "2026-10-30", ["a-zeta-model-2026w44-r1"]);
      const result = runTs(f);
      expect(result.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(result.status, `${RETEST}: the retest pick must exit 0\n${result.stderr}`).toBe(0);
      const output = JSON.parse(result.stdout) as { model: string | null; reason: string; last_test: string | null };
      expect(output.model, `${RETEST}: the day-dated run must win`).toBe("zeta-model");
      expect(output.reason, `${RETEST}: the reason must be retest`).toBe("retest");
      expect(output.last_test, `${RETEST}: the pre-Sunday day date rules its run id`).toBe("2026-10-30");
      // Without the day record the same run id dates to its week Sunday.
      rmSync(join(f.days, "2026-10-30.json"));
      const noRecord = runTs(f);
      expect(noRecord.error, `${RETEST}: the TypeScript picker must run`).toBe("");
      expect(noRecord.status, `${RETEST}: the retest pick must exit 0\n${noRecord.stderr}`).toBe(0);
      const noRecordOutput = JSON.parse(noRecord.stdout) as { model: string | null; last_test: string | null };
      expect(noRecordOutput.model, `${RETEST}: the pick must stay zeta-model`).toBe("zeta-model");
      expect(noRecordOutput.last_test, `${RETEST}: the run dates to the Sunday of week 44`).toBe("2026-11-01");
      pass("R9d a day record before the week Sunday rules its run id");
    } catch (error) {
      fail("R9d a day record before the week Sunday rules its run id", error);
      throw error;
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });
});

// ---- Job fixtures (the daily-catchup C13 shape) -------------------------------

type JobFixture = {
  root: string; repo: string; origin: string; home: string; bin: string;
  runs: string; days: string; pricing: string; catalog: string; served: string;
  quota: string; batch: string; selector: string; notify: string; sink: string;
  board: string; heavy: string; heavyLog: string; selectorLog: string;
  batchLog: string; opencodeMarker: string; openchamberMarker: string;
  cgroup: string; pmConfig: string; lock: string; queue: string;
  meminfo: string;
};
type JobResult = { status: number | null; stdout: string; stderr: string };

function script(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, { mode: 0o755 });
}

function git(args: string[], f: JobFixture): string {
  const r = spawnSync("git", args, {
    cwd: f.repo,
    env: { PATH: "/usr/bin:/bin", HOME: f.home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const BATCH_SOURCE = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const track = process.env.BENCH_TRACK || 'build';
const modelIndex = args.indexOf('--model');
const model = modelIndex >= 0 ? args[modelIndex + 1] : 'fresh-model';
fs.appendFileSync(process.env.BATCH_LOG, JSON.stringify({
  track, args,
  heavyPath: process.env.BENCH_HEAVY ?? '',
  memoryFloorMb: process.env.BENCH_MEM_FLOOR_MB ?? '',
}) + '\\n');
function plantRun() {
  const artifacts = path.join(process.env.BENCH_RUNS_ROOT, 'a-' + model.replaceAll('.', '-') + '-' + track + '-' + process.env.WEEK + '-r1', 'artifacts');
  fs.mkdirSync(artifacts, {recursive:true});
  fs.writeFileSync(path.join(artifacts, 'provenance.json'), JSON.stringify({
    executor: {kind: 'opencode'}, model: 'opencode-go/' + model, arm: 'a', track,
  }));
}
if (!args.includes('--dry-run')) plantRun();
`;

const SELECTOR_SOURCE = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.SELECTOR_LOG, JSON.stringify(args) + '\\n');
const group = Number(process.env.PICK_GROUP || '1');
const isNew = process.env.PICK_NEW !== 'false';
let model = process.env.PICK_MODEL || 'fresh-model';
if (model === null || process.env.PICK_EXIT === '3') {
  console.log(JSON.stringify({
    schema: 1, date: process.env.BENCH_DAILY_DATE, week: process.env.WEEK || '2026w47', model: null,
    reason: 'none', last_test: null, counts: {live: 0, candidates: 0, eligible: 0, untested: 0},
    excluded: {unpriced: [], gone: [], unservable: [], this_week: []}, order: [], group: 0, new: false,
  }));
  console.error('DAILY_PICK date=' + process.env.BENCH_DAILY_DATE + ' model=none reason=none'
    + ' last_test=none candidates=0 eligible=0 untested=0');
  process.exit(3);
}
const reason = process.env.PICK_REASON || (isNew ? 'untested' : 'stalest');
const output = {
  schema: 1, date: process.env.BENCH_DAILY_DATE, week: process.env.WEEK || '2026w47', model,
  reason, last_test: null, counts: {live: 2, candidates: 2, eligible: 2, untested: 1},
  excluded: {unpriced: [], gone: [], unservable: [], this_week: []}, order: [],
  group, new: isNew,
};
console.log(JSON.stringify(output));
console.error('DAILY_PICK date=' + process.env.BENCH_DAILY_DATE + ' model=' + model
  + ' reason=' + reason + ' last_test=none candidates=2 eligible=2 untested=1'
  + ' group=' + group + ' new=' + (isNew ? 'yes' : 'no'));
`;

function jobFixture(): JobFixture {
  mkdirSync(TMP_ROOT, { recursive: true });
  const root = mkdtempSync(join(TMP_ROOT, "daily-retest-"));
  const repo = join(root, "repo");
  const origin = join(root, "origin.git");
  const home = join(root, "home");
  const bin = join(root, "bin");
  const runs = join(root, "runs");
  const days = join(root, "reports/daily");
  const pricing = join(root, "pricing.json");
  const catalog = join(root, "catalog.json");
  const served = join(root, "served.txt");
  const quota = join(root, "quota.cjs");
  const batch = join(root, "batch.cjs");
  const selector = join(root, "selector.cjs");
  const notify = join(root, "notify.sh");
  const sink = join(root, "notify-sink.txt");
  const board = join(repo, "docs/assets/data/benchmark.json");
  const heavy = join(root, "heavy.sh");
  const heavyLog = join(root, "heavy.log");
  const selectorLog = join(root, "selector.log");
  const batchLog = join(root, "batch.log");
  const opencodeMarker = join(root, "opencode-ran.txt");
  const openchamberMarker = join(root, "openchamber-ran.txt");
  const cgroup = join(root, "cgroup.txt");
  const pmConfig = join(root, "pm-config.json");
  const lock = join(root, "daily.lock");
  const queue = join(root, "selector-queue.txt");
  const meminfo = join(root, "meminfo");
  for (const dir of [join(repo, "harness"), home, bin, runs, days]) mkdirSync(dir, { recursive: true });

  writeFileSync(pricing, JSON.stringify({
    schema: 1, source: "test", retrieved: "2026-11-15", provider: "opencode-go",
    pick_min_requests_per_month: 10000, requests_source: "https://opencode.ai/docs/console/go/",
    requests_read: "2026-11-15", deepseek_rate: "off-peak", aliases: {},
    apis: { "openai-completions": { baseUrl: "https://example.invalid" } },
    models: {
      "fresh-model": { name: "fresh-model", api: "openai-completions", batch: true,
        requests_per_month: 50000, page_order: 1, monthly_usage_usd: 15,
        rates: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 } },
      [LOW_MODEL]: { name: LOW_MODEL, api: "openai-completions", batch: true,
        requests_per_month: 900, page_order: 3, monthly_usage_usd: 15,
        rates: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 } },
    },
  }));
  writeFileSync(catalog, publicCatalogJson(["fresh-model", LOW_MODEL]));
  writeFileSync(served, `opencode-go/fresh-model\nopencode-go/${LOW_MODEL}\n`);
  writeFileSync(meminfo, "MemTotal: 16384000 kB\nMemAvailable: 16000000 kB\n");

  const cronSource = readFileSync(join(HARNESS, "cron-daily.sh"), "utf8")
    .replaceAll("$HOME/Desktop/advantage-pr/scripts/jobs/heavy-run.sh", join(root, "missing-real-heavy.sh"));
  writeFileSync(join(repo, "harness/cron-daily.sh"), cronSource, { mode: 0o755 });
  copyFileSync(join(HARNESS, "opencode-host.sh"), join(repo, "harness/opencode-host.sh"));
  mkdirSync(join(repo, "harness/model-guide"), { recursive: true });
  copyFileSync(join(HARNESS, "model-guide/leak-check.ts"), join(repo, "harness/model-guide/leak-check.ts"));
  for (const name of ["check-kept.py", "keep_published.py"])
    copyFileSync(join(HARNESS, name), join(repo, "harness", name));
  for (const name of ["daily-pick.ts", "go-cost.ts", "candidate-contract.ts", "package.json", "toolchain.sh"])
    symlinkSync(join(HARNESS, name), join(repo, "harness", name));
  symlinkSync(join(HARNESS, "node_modules"), join(repo, "harness/node_modules"));

  script(quota, "#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({usage:{windows:{weekly:{usedPercent:10},monthly:{usedPercent:10}}}}));\n");
  script(batch, BATCH_SOURCE);
  script(selector, SELECTOR_SOURCE);
  script(notify, `#!/usr/bin/env bash\nprintf '%s\\n' "$1" >> ${JSON.stringify(sink)}\n`);
  script(heavy, `#!/usr/bin/env bash
printf '%s\\t%s\\t%s\\t%s\\n' "\${BENCH_TRACK:-}" "\${HEAVY_MIN_AVAIL_MB:-}" "\${HEAVY_PRIORITY:-}" "$*" >> "\${HEAVY_LOG}"
exec "$@"
`);
  script(join(bin, "opencode"), `#!/usr/bin/env bash\nprintf 'ran\\n' > ${JSON.stringify(opencodeMarker)}\nexit 0\n`);
  script(join(bin, "openchamber"), `#!/usr/bin/env bash\nprintf 'ran\\n' > ${JSON.stringify(openchamberMarker)}\nexit 0\n`);
  writeFileSync(cgroup, "0::/user.slice/user-1000.slice/user@1000.service/app.slice/openchamber.service\n");
  writeFileSync(pmConfig, JSON.stringify({ pmSession: "ses_test" }) + "\n");

  mkdirSync(join(repo, "docs/assets/data"), { recursive: true });
  writeFileSync(board, JSON.stringify({ schema: 1, models: [], history: { models: [] } }, null, 2) + "\n");

  const early = { repo, home } as JobFixture;
  git(["init", "-q", "-b", "main", repo], early);
  git(["init", "-q", "--bare", "-b", "main", origin], early);
  git(["config", "user.email", "retest@example.invalid"], early);
  git(["config", "user.name", "Retest Test"], early);
  git(["remote", "add", "origin", origin], early);
  git(["add", "docs/"], early);
  git(["commit", "-q", "-m", "initial"], early);
  git(["push", "-q", "origin", "main"], early);

  return { root, repo, origin, home, bin, runs, days, pricing, catalog, served, quota, batch,
    selector, notify, sink, board, heavy, heavyLog, selectorLog, batchLog, opencodeMarker,
    openchamberMarker, cgroup, pmConfig, lock, queue, meminfo };
}

function setBoard(f: JobFixture, count: number): void {
  const board = {
    schema: 1,
    models: Array.from({ length: count }, (_, index) => ({ id: `ranked-${index}` })),
    history: { models: [] as Array<{ id: string }> },
  };
  writeFileSync(f.board, JSON.stringify(board, null, 2) + "\n");
  git(["add", "docs/assets/data/benchmark.json"], f);
  if (git(["diff", "--cached", "--name-only"], f) !== "") {
    git(["commit", "-q", "-m", "board fixture"], f);
  }
}

function runJob(f: JobFixture, options: { args?: string[]; env?: Record<string, string> } = {}): JobResult {
  mirrorFrozenPrices(f.catalog, f.pricing);
  const env: Record<string, string> = {
    PATH: `${f.bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: f.home, TMPDIR: f.root, TMP: f.root, TSX_DISABLE_CACHE: "1", _BENCH_ENV_LOADED: "1",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
    VITEST: "true", BENCH_RUNS_ROOT: f.runs, BENCH_PRICING_PATH: f.pricing,
    BENCH_DAILY_DIR: f.days, BENCH_DAILY_DATE: "2026-11-16", BENCH_DAILY_GO_FREEZE_END: "1970-01-01",
    BENCH_DAILY_LOCAL_DATE: "2026-11-16", BENCH_DAILY_BOARD: f.board,
    BENCH_DAILY_CATALOG: f.catalog, BENCH_DAILY_SERVED: f.served,
    BENCH_DAILY_SELECT: f.selector, BENCH_DAILY_BATCH: f.batch,
    BENCH_DAILY_QUOTA_CMD: f.quota, BENCH_DAILY_POST: "0", BENCH_DAILY_PUBLISH: "0",
    BENCH_DAILY_LOCK: f.lock, BENCH_DAILY_NOTIFY_CMD: f.notify,
    BENCH_DAILY_CGROUP_FILE: f.cgroup, BENCH_DAILY_PM_CONFIG: f.pmConfig,
    BENCH_DAILY_NOW: "02:00", BENCH_MEMINFO: f.meminfo,
    SELECTOR_LOG: f.selectorLog, BATCH_LOG: f.batchLog, HEAVY_LOG: f.heavyLog,
    STUB_BOARD_PATH: f.board,
  };
  Object.assign(env, options.env ?? {});
  const r = spawnSync("bash", [join(f.repo, "harness/cron-daily.sh"), ...(options.args ?? [])], {
    cwd: f.repo, env, encoding: "utf8", timeout: 45_000, maxBuffer: 8 * 1024 * 1024,
  });
  if (r.error) throw new Error(`cron-daily.sh: ${r.error.message}`);
  if (existsSync(f.opencodeMarker)) throw new Error("safety: the job reached the opencode seam");
  if (existsSync(f.openchamberMarker)) throw new Error("safety: the job reached the openchamber seam");
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function lines(r: JobResult, prefix: string): string[] {
  return (r.stdout + "\n" + r.stderr).split(/\r?\n/).filter(line => line.startsWith(prefix));
}
function sinkLines(f: JobFixture): string[] {
  return existsSync(f.sink) ? readFileSync(f.sink, "utf8").split(/\r?\n/).filter(Boolean) : [];
}
function logLines(path: string): string[] {
  return existsSync(path) ? readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean) : [];
}
function batchCalls(f: JobFixture): Array<{
  track: string; args: string[]; heavyPath: string; memoryFloorMb: string;
}> {
  return logLines(f.batchLog).map(line => JSON.parse(line) as {
    track: string; args: string[]; heavyPath: string; memoryFloorMb: string;
  });
}
