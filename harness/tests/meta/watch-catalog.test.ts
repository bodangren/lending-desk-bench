/**
 * Part B gate tests for the catalog watch module (spec FR-9a).
 *
 * The module runs as a child process on fixture copies only.
 * No case reads a live file, HOME, or the network (NFR-2).
 * Each case builds its child environment from nothing, with a
 * scratch HOME. Negative cases first run the same inputs with
 * good files (RN-1), so a missing module fails every case.
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const HARNESS = resolve(ROOT, "harness");
const FIX = resolve(HARNESS, "tests/meta/fixtures/watch");
const MODULE = resolve(HARNESS, "watch-catalog.py");

type Json = Record<string, any>;

let FAILED = 0;
let PASS_COUNT = 0;
let FAIL_COUNT = 0;
const RESULTS: string[] = [];
const SCRATCHES: string[] = [];

function pass(label: string): void {
  PASS_COUNT += 1;
  RESULTS.push(`PASS: ${label}`);
}

function fail(label: string, error: unknown): void {
  FAILED = 1;
  FAIL_COUNT += 1;
  const message = error instanceof Error ? error.message : String(error);
  RESULTS.push(`FAIL: ${label}: ${message}`);
}

async function check(label: string, assertion: () => void | Promise<void>): Promise<void> {
  console.log(`=== ${label} ===`);
  try {
    await assertion();
    pass(label);
  } catch (error) {
    fail(label, error);
    throw error;
  }
}

function readJson(path: string): Json {
  return JSON.parse(readFileSync(path, "utf8")) as Json;
}

const EXPECTED: Json = readJson(join(FIX, "expected.json"));
const CLOCK = String(EXPECTED.clock);
const CLOCK_ALT = String(EXPECTED.clock_alt);

type RunResult = { status: number | null; stdout: string; stderr: string };

function scratchDir(tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `watch-catalog-${tag}-`));
  SCRATCHES.push(dir);
  mkdirSync(join(dir, "home"), { recursive: true });
  return dir;
}

function copyFixture(dir: string, name: string, destName?: string): string {
  const dest = join(dir, destName ?? name);
  copyFileSync(join(FIX, name), dest);
  return dest;
}

function runWatch(dir: string, args: string[], envExtra: Record<string, string> = {}): RunResult {
  const env: Record<string, string> = {
    PATH: "/usr/local/bin:/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: join(dir, "home"),
    TMPDIR: dir,
    ...envExtra,
  };
  const r = spawnSync("python3", [MODULE, ...args], {
    cwd: dir, env, encoding: "utf8", timeout: 30_000,
  });
  if (r.error) throw new Error(`watch module spawn: ${r.error.message}`);
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function parseDoc(result: RunResult, row: string): Json {
  let doc: Json;
  try {
    doc = JSON.parse(result.stdout) as Json;
  } catch {
    throw new Error(`${row}: stdout must be one JSON object; got: ${result.stdout} stderr=${result.stderr}`);
  }
  expect(doc !== null && typeof doc === "object" && !Array.isArray(doc),
    `${row}: stdout must be one JSON object`).toBe(true);
  return doc;
}

function eventsOf(doc: Json, row: string): Json[] {
  expect(Array.isArray(doc.events), `${row}: output must hold a list "events"`).toBe(true);
  return doc.events as Json[];
}

function expectGood(result: RunResult, row: string): Json {
  expect(result.status, `${row}: exit must be 0; stdout=${result.stdout} stderr=${result.stderr}`).toBe(0);
  return parseDoc(result, row);
}

function expectNoLeft(docText: string, row: string): void {
  let doc: Json | null = null;
  try { doc = JSON.parse(docText) as Json; } catch { doc = null; }
  if (doc !== null && Array.isArray(doc.events)) {
    const left = (doc.events as Json[]).filter((event) => event?.type === "left_model");
    expect(left.length, `${row}: no left_model event may fire on this read; got ${JSON.stringify(left)}`).toBe(0);
  }
}

function hasClock(doc: Json, clock: string): boolean {
  return JSON.stringify(doc).includes(clock);
}

/** RN-1 control: a good baseline run, saved as the generated previous state. */
function baselinePrev(dir: string, row: string): string {
  const catalog = copyFixture(dir, "catalog-now.json");
  const prev = join(dir, "prev-missing.json");
  const result = runWatch(dir, ["--catalog", catalog, "--previous", prev, "--clock", CLOCK]);
  const doc = expectGood(result, `${row} control`);
  expect(eventsOf(doc, `${row} control`), `${row} control: a missing previous state gives no events`).toEqual([]);
  const saved = join(dir, "prev-generated.json");
  writeFileSync(saved, result.stdout.endsWith("\n") ? result.stdout : `${result.stdout}\n`);
  return saved;
}

function modelKeyOf(id: string): string {
  const rest = id.includes("/") ? id.slice(id.indexOf("/") + 1) : id;
  return rest.split("#")[0].toLowerCase();
}

function catalogEntries(): Json[] {
  const doc = readJson(join(FIX, "catalog-now.json"));
  return JSON.parse(JSON.stringify(doc.data)) as Json[];
}

function writeCatalog(dir: string, entries: Json[], name = "catalog-case.json"): string {
  const path = join(dir, name);
  writeFileSync(path, `${JSON.stringify({ object: "list", data: entries }, null, 2)}\n`);
  return path;
}

function findEntry(entries: Json[], idFragment: string, row: string): Json {
  const hit = entries.find((entry) => String(entry.id).includes(idFragment));
  expect(hit, `${row}: fixture catalog must hold an entry matching ${idFragment}`).toBeDefined();
  return hit as Json;
}

// ---------- WC-G1 guard ----------

describe("WC-G1 fixture guard", () => {
  it("WC-G1 fixture catalog parses with the labeled model count", async () => {
    await check("WC-G1 fixture catalog parses with the labeled model count", () => {
      const doc = readJson(join(FIX, "catalog-now.json"));
      expect(Array.isArray(doc.data), "WC-G1: catalog fixture must hold a data list").toBe(true);
      expect(doc.data.length, `WC-G1: catalog model count must equal the labeled ${EXPECTED.catalog_model_count}`)
        .toBe(Number(EXPECTED.catalog_model_count));
      for (const entry of doc.data) {
        expect(typeof entry.id, "WC-G1: each entry must hold an id").toBe("string");
        expect(typeof entry.family, "WC-G1: each entry must hold a family").toBe("string");
      }
      const types = EXPECTED.event_types as string[];
      expect([...types].sort(), "WC-G1: event_types literal must be sorted").toEqual(types);
      expect(types.length, "WC-G1: event_types must hold the six FR-9a event types").toBe(6);
    });
  });
});

// ---------- WC-1 seams (table-driven) ----------

const SEAM_ROWS: Array<{ id: string; name: string; run: (dir: string, row: string) => void }> = [
  {
    id: "WC-1-flags", name: "flags alone work",
    run: (dir, row) => {
      const catalog = copyFixture(dir, "catalog-now.json");
      const doc = expectGood(runWatch(dir, ["--catalog", catalog, "--previous", join(dir, "missing.json"), "--clock", CLOCK]), row);
      expect(eventsOf(doc, row), `${row}: missing previous state gives no events`).toEqual([]);
      expect(hasClock(doc, CLOCK), `${row}: the --clock value must appear in the record`).toBe(true);
    },
  },
  {
    id: "WC-1-seam-catalog", name: "BENCH_WATCH_CATALOG alone works",
    run: (dir, row) => {
      const catalog = copyFixture(dir, "catalog-now.json");
      const doc = expectGood(
        runWatch(dir, ["--previous", join(dir, "missing.json"), "--clock", CLOCK], { BENCH_WATCH_CATALOG: catalog }), row);
      expect(eventsOf(doc, row), `${row}: events must be a list`).toEqual([]);
    },
  },
  {
    id: "WC-1-seam-prev", name: "BENCH_WATCH_PREV alone works",
    run: (dir, row) => {
      const generated = baselinePrev(dir, row);
      const catalog = copyFixture(dir, "catalog-now.json", "catalog-again.json");
      const doc = expectGood(
        runWatch(dir, ["--catalog", catalog, "--clock", CLOCK], { BENCH_WATCH_PREV: generated }), row);
      expect(eventsOf(doc, row), `${row}: the round-tripped previous state gives no events`).toEqual([]);
    },
  },
  {
    id: "WC-1-seam-clock", name: "BENCH_WATCH_CLOCK alone works",
    run: (dir, row) => {
      const catalog = copyFixture(dir, "catalog-now.json");
      const doc = expectGood(
        runWatch(dir, ["--catalog", catalog, "--previous", join(dir, "missing.json")], { BENCH_WATCH_CLOCK: CLOCK_ALT }), row);
      expect(hasClock(doc, CLOCK_ALT), `${row}: the BENCH_WATCH_CLOCK value must appear in the record`).toBe(true);
    },
  },
  {
    id: "WC-1-flag-beats-catalog-seam", name: "flag catalog beats the catalog seam",
    run: (dir, row) => {
      const good = copyFixture(dir, "catalog-now.json", "catalog-good.json");
      const badSeam = copyFixture(dir, "catalog-now-renamed.json");
      const doc = expectGood(
        runWatch(dir, ["--catalog", good, "--previous", join(dir, "missing.json"), "--clock", CLOCK],
          { BENCH_WATCH_CATALOG: badSeam }), row);
      expect(eventsOf(doc, row), `${row}: the flag catalog must win over the seam`).toEqual([]);
    },
  },
  {
    id: "WC-1-flag-beats-prev-seam", name: "flag previous beats the previous seam",
    run: (dir, row) => {
      const generated = baselinePrev(dir, row);
      const catalog = copyFixture(dir, "catalog-now.json", "catalog-again.json");
      const badPrev = copyFixture(dir, "catalog-bad.bad", "prev-bad.json");
      const doc = expectGood(
        runWatch(dir, ["--catalog", catalog, "--previous", generated, "--clock", CLOCK],
          { BENCH_WATCH_PREV: badPrev }), row);
      expect(eventsOf(doc, row), `${row}: the flag previous must win over the seam`).toEqual([]);
    },
  },
  {
    id: "WC-1-flag-beats-clock-seam", name: "flag clock beats the clock seam",
    run: (dir, row) => {
      const catalog = copyFixture(dir, "catalog-now.json");
      const doc = expectGood(
        runWatch(dir, ["--catalog", catalog, "--previous", join(dir, "missing.json"), "--clock", CLOCK],
          { BENCH_WATCH_CLOCK: CLOCK_ALT }), row);
      expect(hasClock(doc, CLOCK), `${row}: the flag clock must appear in the record`).toBe(true);
      expect(hasClock(doc, CLOCK_ALT), `${row}: the seam clock must not appear when the flag wins`).toBe(false);
    },
  },
];

describe("WC-1 watch seams", () => {
  for (const row of SEAM_ROWS) {
    it(`${row.id} ${row.name}`, async () => {
      await check(`${row.id} ${row.name}`, () => {
        const dir = scratchDir(row.id.toLowerCase());
        row.run(dir, row.id);
      });
    });
  }
});

// ---------- WC-2 round-trip and event shape ----------

describe("WC-2 round-trip", () => {
  it("WC-2 saved record as previous gives no events", async () => {
    await check("WC-2 saved record as previous gives no events", () => {
      const dir = scratchDir("wc2");
      const generated = baselinePrev(dir, "WC-2");
      expect(existsSync(generated), "WC-2: the baseline record file must exist").toBe(true);
      const catalog = copyFixture(dir, "catalog-now.json", "catalog-again.json");
      const doc = expectGood(runWatch(dir, ["--catalog", catalog, "--previous", generated, "--clock", CLOCK_ALT]), "WC-2");
      expect(eventsOf(doc, "WC-2"), "WC-2: the same catalog must give events == []").toEqual([]);
      const recordKeys = Object.keys(doc).filter((key) => key !== "events");
      expect(recordKeys.length, `WC-2: output must hold one watch record beside events; keys=${Object.keys(doc).join(",")}`)
        .toBeGreaterThanOrEqual(1);
    });
  });
});

// ---------- WC-3 event types (table-driven) ----------

const EVENT_ROWS: Array<{
  id: string; name: string; type: string; modelId: string;
  mutate: (entries: Json[], row: string) => void;
}> = [
  {
    id: "WC-3-new_model", name: "new model fires", type: "new_model", modelId: "opencode-go/delta-4",
    mutate: (entries) => {
      entries.push({
        id: "opencode-go/delta-4", canonical_id: "acme/delta-4", family: "Delta", type: "chat",
        free: false, allowance: 60,
        cost: { text: { input: { price: 0.1 }, output: { price: 0.2 } } },
        go: { provider: "opencode-go", monthly_usage: { go: 60 }, requests_per_month: 600 },
      });
    },
  },
  {
    id: "WC-3-left_model", name: "left model fires", type: "left_model", modelId: "opencode-go/beta-2",
    mutate: (entries, row) => {
      const at = entries.findIndex((entry) => String(entry.id).includes("beta-2"));
      expect(at, `${row}: fixture must hold beta-2 before removal`).toBeGreaterThanOrEqual(0);
      entries.splice(at, 1);
    },
  },
  {
    id: "WC-3-free_offer_new", name: "new free offer fires", type: "free_offer_new", modelId: "opencode-go/alpha-1",
    mutate: (entries, row) => {
      const entry = findEntry(entries, "alpha-1", row);
      entry.cost.text.input.price = 0;
      entry.cost.text.output.price = 0;
      entry.free = true;
    },
  },
  {
    id: "WC-3-free_offer_ended", name: "ended free offer fires", type: "free_offer_ended", modelId: "opencode/subq-1",
    mutate: (entries, row) => {
      const entry = findEntry(entries, "subq-1", row);
      entry.cost.text.input.price = 0.1;
      entry.cost.text.output.price = 0.2;
      entry.free = false;
    },
  },
  {
    id: "WC-3-allowance_changed", name: "changed allowance fires", type: "allowance_changed", modelId: "opencode-go/alpha-1",
    mutate: (entries, row) => {
      const entry = findEntry(entries, "alpha-1", row);
      entry.allowance = 120;
      entry.go.monthly_usage.go = 120;
    },
  },
  {
    id: "WC-3-newer_model_in_family", name: "newer model in family fires", type: "newer_model_in_family", modelId: "opencode-go/alpha-2",
    mutate: (entries) => {
      entries.push({
        id: "opencode-go/alpha-2", canonical_id: "acme/alpha-2", family: "Alpha", type: "chat",
        free: false, allowance: 110,
        cost: { text: { input: { price: 0.1 }, output: { price: 0.2 } } },
        go: { provider: "opencode-go", monthly_usage: { go: 110 }, requests_per_month: 1100 },
      });
    },
  },
];

describe("WC-3 watch event types", () => {
  for (const row of EVENT_ROWS) {
    it(`${row.id} ${row.name}`, async () => {
      await check(`${row.id} ${row.name}`, () => {
        const dir = scratchDir(row.id.toLowerCase());
        const generated = baselinePrev(dir, row.id);
        const entries = catalogEntries();
        row.mutate(entries, row.id);
        const catalog = writeCatalog(dir, entries);
        const doc = expectGood(runWatch(dir, ["--catalog", catalog, "--previous", generated, "--clock", CLOCK]), row.id);
        const events = eventsOf(doc, row.id);
        for (const event of events) {
          expect(typeof event.type, `${row.id}: each event must hold a string type`).toBe("string");
          expect(typeof event.model_key, `${row.id}: each event must hold a string model_key`).toBe("string");
          expect(typeof event.detail, `${row.id}: each event must hold a string detail`).toBe("string");
          expect(String(event.detail).length, `${row.id}: each event detail must be non-empty`).toBeGreaterThan(0);
        }
        const wantKey = modelKeyOf(row.modelId);
        const hit = events.find((event) => event.type === row.type && event.model_key === wantKey);
        expect(hit, `${row.id}: events must hold type=${row.type} model_key=${wantKey}; got ${JSON.stringify(events)}`).toBeDefined();
        if (row.type === "left_model") {
          expect(String((hit as Json).detail), `${row.id}: left_model detail must name the departure`).toMatch(/left|depart|gone|removed/i);
        }
      });
    });
  }
});

// ---------- WC-4 exit codes (table-driven) ----------

const EXIT_ROWS: Array<{ id: string; name: string; want: number; run: (dir: string, row: string) => RunResult }> = [
  {
    id: "WC-4-catalog-not-json", name: "catalog not JSON exits 2", want: 2,
    run: (dir) => runWatch(dir, ["--catalog", copyFixture(dir, "catalog-bad.bad", "catalog.json"), "--previous", join(dir, "missing.json"), "--clock", CLOCK]),
  },
  {
    id: "WC-4-catalog-renamed", name: "renamed catalog envelope exits 2", want: 2,
    run: (dir, row) => {
      const generated = baselinePrev(dir, row);
      return runWatch(dir, ["--catalog", copyFixture(dir, "catalog-now-renamed.json"), "--previous", generated, "--clock", CLOCK]);
    },
  },
  {
    id: "WC-4-prev-not-json", name: "previous state not JSON exits 2", want: 2,
    run: (dir) => runWatch(dir, ["--catalog", copyFixture(dir, "catalog-now.json"), "--previous", copyFixture(dir, "catalog-bad.bad", "prev.json"), "--clock", CLOCK]),
  },
  {
    id: "WC-4-prev-missing", name: "missing previous state exits 0 with no events", want: 0,
    run: (dir) => runWatch(dir, ["--catalog", copyFixture(dir, "catalog-now.json"), "--previous", join(dir, "missing.json"), "--clock", CLOCK]),
  },
];

describe("WC-4 watch exit codes", () => {
  for (const row of EXIT_ROWS) {
    it(`${row.id} ${row.name}`, async () => {
      await check(`${row.id} ${row.name}`, () => {
        const dir = scratchDir(row.id.toLowerCase());
        // RN-1 control: the same module exits 0 on good inputs first.
        baselinePrev(dir, row.id);
        const result = row.run(dir, row.id);
        expect(result.status, `${row.id}: exit must be ${row.want}; stdout=${result.stdout} stderr=${result.stderr}`).toBe(row.want);
        if (row.want === 2) expectNoLeft(result.stdout, row.id);
        if (row.want === 0) {
          const doc = parseDoc(result, row.id);
          expect(eventsOf(doc, row.id), `${row.id}: exit 0 with no previous state gives no events`).toEqual([]);
        }
      });
    });
  }
});

// ---------- WC-5 missing catalog ----------

describe("WC-5 missing catalog file", () => {
  it("WC-5-flag missing catalog flag path gives no events", async () => {
    await check("WC-5-flag missing catalog flag path gives no events", () => {
      const dir = scratchDir("wc5flag");
      const prev = copyFixture(dir, "state-prev.json");
      const result = runWatch(dir, ["--catalog", join(dir, "no-such-catalog.json"), "--previous", prev, "--clock", CLOCK]);
      const doc = expectGood(result, "WC-5-flag");
      expect(eventsOf(doc, "WC-5-flag"), "WC-5-flag: a missing catalog file gives no events").toEqual([]);
    });
  });

  it("WC-5-seam missing catalog seam path gives no events", async () => {
    await check("WC-5-seam missing catalog seam path gives no events", () => {
      const dir = scratchDir("wc5seam");
      const prev = copyFixture(dir, "state-prev.json");
      const result = runWatch(dir, ["--previous", prev, "--clock", CLOCK],
        { BENCH_WATCH_CATALOG: join(dir, "no-such-catalog.json") });
      const doc = expectGood(result, "WC-5-seam");
      expect(eventsOf(doc, "WC-5-seam"), "WC-5-seam: a missing catalog file gives no events").toEqual([]);
    });
  });
});

// ---------- WC-6 failed or renamed read marks no model left ----------

const FAILED_READ_ROWS: Array<{ id: string; name: string; fixture: string }> = [
  { id: "WC-6-not-json", name: "not-JSON catalog marks no model left", fixture: "catalog-bad.bad" },
  { id: "WC-6-renamed", name: "renamed catalog envelope marks no model left", fixture: "catalog-now-renamed.json" },
];

describe("WC-6 failed reads mark no left model", () => {
  for (const row of FAILED_READ_ROWS) {
    it(`${row.id} ${row.name}`, async () => {
      await check(`${row.id} ${row.name}`, () => {
        const dir = scratchDir(row.id.toLowerCase());
        const prev = copyFixture(dir, "state-prev.json");
        const goodCatalog = copyFixture(dir, "catalog-now.json", "catalog-good.json");
        // RN-1 control: the fixture previous state reads clean first.
        const control = runWatch(dir, ["--catalog", goodCatalog, "--previous", prev, "--clock", CLOCK]);
        expectGood(control, `${row.id} control`);
        const bad = copyFixture(dir, row.fixture, "catalog-bad.json");
        const result = runWatch(dir, ["--catalog", bad, "--previous", prev, "--clock", CLOCK]);
        expect(result.status, `${row.id}: a failed read must exit 2; stdout=${result.stdout} stderr=${result.stderr}`).toBe(2);
        expectNoLeft(result.stdout, row.id);
      });
    });
  }
});

afterAll(() => {
  for (const result of RESULTS) console.log(result);
  console.log(`=== Total: ${PASS_COUNT + FAIL_COUNT} checks (PASS=${PASS_COUNT}, FAIL=${FAIL_COUNT}) ===`);
  for (const dir of SCRATCHES) {
    rmSync(dir, { recursive: true, force: true });
  }
  if (FAILED !== (FAIL_COUNT > 0 ? 1 : 0)) {
    throw new Error("watch-catalog test counters are inconsistent");
  }
});
