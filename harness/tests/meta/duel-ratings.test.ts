/**
 * Red tests for the duel ratings fit, the publish command, the exporter carry-over,
 * and the timer backstop (track duel_ratings_20261207, C2a; PM scope change 2026-12-16 21:00).
 *
 * The fit module is harness/duel_ratings.py (production code, not yet written at Red).
 * Every case runs python3 as a child process on fixture data only.
 * No case reads the live duel-results file, the live evidence file, or the network.
 *
 * Contract pinned here:
 *   fit_ratings(results, export_date, batch_scores, seed=None, tokens=None) -> list of entries
 *   load_tokens(path) -> dict
 *   python3 harness/duel_ratings.py publish [--duel-results PATH] [--evidence PATH]
 *                                           [--tokens PATH] [--export-date YYYY-MM-DD]
 *   export-evidence.py keeps `ratings` and `ratings_window` of the previous evidence file.
 *   harness/systemd/lending-desk-ratings.{service,timer}
 *
 * Choices this file makes where the task text leaves a gap (Green must follow them):
 *   - fit_ratings takes the token map as the keyword argument `tokens` (the load_tokens result).
 *   - The batch score of a model key is the largest `median` of its counted rows with
 *     area "batch" and suite id "build" in the evidence file. `publish` reads it from --evidence.
 *   - A duel-results file is valid when `schema` is "duel-results/1" and `results` is a list.
 *   - A tokens file is valid when it is a JSON object and each value holds integer
 *     `input` and `output`.
 *   - `accepted` counts the side's pass verdicts, so a tie counts for both sides.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const HARNESS = resolve(ROOT, "harness");
const FIX = resolve(HARNESS, "tests/meta/fixtures/duel-ratings");
const EVIDENCE_FIX = resolve(HARNESS, "tests/meta/fixtures/evidence");
const EXPORTER = resolve(HARNESS, "export-evidence.py");
const MODULE = resolve(HARNESS, "duel_ratings.py");
const REAL_WORK_TS = resolve(HARNESS, "model-guide/real-work.ts");
const SYSTEMD = resolve(HARNESS, "systemd");

type Json = Record<string, any>;

let FAILED = 0;
let PASS_COUNT = 0;
let FAIL_COUNT = 0;
const RESULTS: string[] = [];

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

async function check(label: string, assertion: () => Promise<void> | void): Promise<void> {
  console.log(`=== ${label} ===`);
  try {
    await assertion();
    pass(label);
  } catch (error) {
    fail(label, error);
    throw error;
  }
}

const SCRATCH_DIRS: string[] = [];

afterAll(() => {
  for (const result of RESULTS) console.log(result);
  console.log(`=== Total: ${PASS_COUNT + FAIL_COUNT} checks (PASS=${PASS_COUNT}, FAIL=${FAIL_COUNT}) ===`);
  for (const dir of SCRATCH_DIRS) rmSync(dir, { recursive: true, force: true });
  if (FAILED !== (FAIL_COUNT > 0 ? 1 : 0)) {
    throw new Error("duel ratings test counters are inconsistent");
  }
});

function scratchDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  SCRATCH_DIRS.push(dir);
  return dir;
}

function readJson(path: string): Json {
  return JSON.parse(readFileSync(path, "utf8")) as Json;
}

/** The exporter format: indent 2, ensure_ascii, one trailing newline. */
function pyJson(value: unknown): string {
  const text = JSON.stringify(value, null, 2);
  return `${text.replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`;
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, pyJson(value));
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/* ------------------------------------------------------------------ */
/* Fixture builders                                                    */
/* ------------------------------------------------------------------ */

const EXPORT_DATE = "2026-12-19";

function buildResults(): Json[] {
  return clone(readJson(join(FIX, "duel-results-build.json")).results as Json[]);
}

function reviewResults(): Json[] {
  return clone(readJson(join(FIX, "duel-results-review.json")).results as Json[]);
}

function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

type Who = [string, string];
type Outcome = "a" | "b" | "tie";

let RUN_SERIAL = 900_000;

function mkSide(who: Who, verdict: string, isB: boolean): Json {
  RUN_SERIAL += 1;
  const side: Json = {
    run_id: RUN_SERIAL,
    binding: "bound",
    effort: who[1],
    model_key: who[0],
    pure: true,
    route: `fixture/${who[0]}#${who[1]}`,
    verdict,
  };
  if (isB) {
    side.class = "next";
    side.free = false;
  }
  return side;
}

function mkDuel(id: string, roleType: string, a: Who, b: Who, outcome: Outcome, date: string): Json {
  const verdicts: Record<Outcome, [string, string]> = { a: ["pass", "fail"], b: ["fail", "pass"], tie: ["pass", "pass"] };
  const [va, vb] = verdicts[outcome];
  return {
    id,
    date,
    kind: roleType,
    role: roleType === "review" ? "review-a" : "coder-a",
    role_type: roleType,
    outcome,
    counted: true,
    not_counted_reason: null,
    a: mkSide(a, va, false),
    b: mkSide(b, vb, true),
  };
}

let SERIAL = 0;

/** A run of duels of one entry (a) against one opponent (b), dated inside the window. */
function series(roleType: string, a: Who, b: Who, outcomes: Outcome[], prefix = "t"): Json[] {
  return outcomes.map((outcome, index) => {
    SERIAL += 1;
    return mkDuel(`${prefix}-${SERIAL}`, roleType, a, b, outcome, addDays("2026-11-20", (SERIAL + index) % 20));
  });
}

function repeat<T>(items: T[], times: number): T[] {
  const out: T[] = [];
  for (let i = 0; i < times; i += 1) out.push(...items);
  return out;
}

function markFree(duel: Json, side: "a" | "b"): Json {
  const copy = clone(duel);
  copy[side].free = true;
  if (side === "b") copy.b.class = "free";
  return copy;
}

/** A token map with a fixed value per run id, for every side of every result. */
function tokenMap(results: Json[], skip: Array<number | string> = []): Record<string, { input: number; output: number }> {
  const map: Record<string, { input: number; output: number }> = {};
  const skipped = new Set(skip.map(String));
  for (const duel of results) {
    for (const side of ["a", "b"]) {
      const id = Number(duel[side].run_id);
      if (skipped.has(String(id))) continue;
      map[String(id)] = { input: 1000 + (id % 97), output: 50 + (id % 13) };
    }
  }
  return map;
}

/** Independent derivation of the cost block of one entry from the raw results. */
function expectedCost(
  results: Json[],
  roleType: string,
  model: string,
  effort: string,
  exportDate: string,
  tokens?: Record<string, { input: number; output: number }>,
): Json {
  const from = addDays(exportDate, -90);
  let accepted = 0;
  let tokensIn = 0;
  let tokensOut = 0;
  let missing = false;
  for (const duel of results) {
    if (duel.counted !== true || duel.role_type !== roleType) continue;
    if (duel.a.free === true || duel.b.free === true) continue;
    if (duel.date < from || duel.date > exportDate) continue;
    for (const name of ["a", "b"]) {
      const side = duel[name];
      if (side.model_key !== model || side.effort !== effort) continue;
      if (side.verdict === "pass") accepted += 1;
      const record = tokens?.[String(side.run_id)];
      if (!record) missing = true;
      else {
        tokensIn += record.input;
        tokensOut += record.output;
      }
    }
  }
  const absent = tokens === undefined || missing;
  return { accepted, tokens_in: absent ? null : tokensIn, tokens_out: absent ? null : tokensOut };
}

/* ------------------------------------------------------------------ */
/* Python drivers                                                      */
/* ------------------------------------------------------------------ */

const FIT_DRIVER = `
import json, sys
sys.path.insert(0, sys.argv[1])
import duel_ratings
req = json.load(sys.stdin)
kwargs = {}
for name in ("seed", "tokens"):
    if name in req:
        kwargs[name] = req[name]
out = duel_ratings.fit_ratings(req["results"], req["export_date"], req["batch_scores"], **kwargs)
sys.stdout.write(json.dumps(out, allow_nan=False))
`;

const TOKENS_DRIVER = `
import json, sys
sys.path.insert(0, sys.argv[1])
import duel_ratings
sys.stdout.write(json.dumps(duel_ratings.load_tokens(sys.argv[2]), allow_nan=False))
`;

function runPython(driver: string, request: Json | null, extra: string[] = []): string {
  const res = spawnSync("python3", ["-I", "-B", "-c", driver, HARNESS, ...extra], {
    input: request === null ? "" : JSON.stringify(request),
    encoding: "utf8",
    timeout: 120_000,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8" },
  });
  if (res.status !== 0) {
    throw new Error(`python driver failed (status ${res.status}): ${String(res.stderr).trim().split("\n").slice(-3).join(" | ")}`);
  }
  return String(res.stdout);
}

type TokenMap = Record<string, { input: number; output: number }>;

function fit(
  results: Json[],
  exportDate: string = EXPORT_DATE,
  batchScores: Record<string, number> = {},
  seed?: number | null,
  tokens?: TokenMap,
): Json[] {
  const request: Json = { results, export_date: exportDate, batch_scores: batchScores };
  if (seed !== undefined) request.seed = seed;
  if (tokens !== undefined) request.tokens = tokens;
  return JSON.parse(runPython(FIT_DRIVER, request)) as Json[];
}

function entryKey(entry: Json): string {
  return `${entry.role_type}/${entry.model.key}/${entry.effort}`;
}

function find(entries: Json[], roleType: string, key: string, effort = "high"): Json {
  const found = entries.filter((e) => e.role_type === roleType && e.model.key === key && e.effort === effort);
  expect(found.length, `entry ${roleType}/${key}/${effort}: expected exactly one, got ${found.length} in [${entries.map(entryKey).join(", ")}]`).toBe(1);
  return found[0];
}

function keys(entries: Json[]): string[] {
  return entries.map(entryKey);
}

function ratingMap(entries: Json[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of entries) out[entryKey(e)] = e.rating;
  return out;
}

/* ------------------------------------------------------------------ */
/* The fit                                                             */
/* ------------------------------------------------------------------ */

describe("duel ratings fit", () => {
  it("DR-1 fixtures are small and the module file exists", async () => {
    await check("DR-1 fixtures below 40 results, module present", () => {
      for (const name of ["duel-results-build.json", "duel-results-review.json", "duel-results-export.json"]) {
        const doc = readJson(join(FIX, name));
        expect(doc.schema).toBe("duel-results/1");
        expect((doc.results as Json[]).length, name).toBeLessThan(40);
      }
      expect(existsSync(MODULE), "harness/duel_ratings.py must exist").toBe(true);
    });
  });

  it("DR-2 entry shape, sort order, rounding and window strings", async () => {
    await check("DR-2 shape and sort", () => {
      const merged = [...reviewResults(), ...buildResults()];
      const entries = fit(merged);
      expect(keys(entries)).toEqual([
        "build/m-alpha/high",
        "build/m-beta/high",
        "build/m-delta/high",
        "build/m-gamma/high",
        "review/m-alpha/high",
        "review/m-alpha/low",
        "review/m-beta/high",
        "review/m-gamma/high",
      ]);
      for (const entry of entries) {
        expect(Object.keys(entry).sort(), entryKey(entry)).toEqual(["cost", "duels", "effort", "free", "high", "low", "model", "rating", "role_type", "window"]);
        expect(Object.keys(entry.model), entryKey(entry)).toEqual(["key"]);
        expect(Object.keys(entry.window).sort(), entryKey(entry)).toEqual(["from", "to"]);
        expect(entry.window).toEqual({ from: "2026-09-20", to: EXPORT_DATE });
        expect(Object.keys(entry.cost).sort(), entryKey(entry)).toEqual(["accepted", "tokens_in", "tokens_out"]);
        expect(entry.duels, entryKey(entry)).toBe(12);
        expect(Number.isInteger(entry.duels)).toBe(true);
        for (const field of ["rating", "low", "high"]) {
          expect(typeof entry[field], `${entryKey(entry)}.${field}`).toBe("number");
          expect(Number.isFinite(entry[field]), `${entryKey(entry)}.${field}`).toBe(true);
          expect(Math.round(entry[field] * 1000) / 1000, `${entryKey(entry)}.${field} rounded to 3 decimals`).toBe(entry[field]);
        }
      }
    });
  });

  it("DR-3 window from and to follow the export date", async () => {
    await check("DR-3 window arithmetic", () => {
      const entries = fit(buildResults(), "2027-01-15");
      expect(entries.length).toBe(4);
      for (const entry of entries) expect(entry.window).toEqual({ from: "2026-10-17", to: "2027-01-15" });
      const leap = fit(buildResults(), "2027-03-01");
      for (const entry of leap) expect(entry.window).toEqual({ from: "2026-12-01", to: "2027-03-01" });
    });
  });

  it("DR-4 the rating follows the duel record on the Bradley-Terry scale", async () => {
    await check("DR-4 order of ratings", () => {
      const entries = fit(buildResults());
      const alpha = find(entries, "build", "m-alpha").rating;
      const beta = find(entries, "build", "m-beta").rating;
      const gamma = find(entries, "build", "m-gamma").rating;
      const delta = find(entries, "build", "m-delta").rating;
      expect(alpha).toBeGreaterThan(beta);
      expect(beta).toBeGreaterThan(gamma);
      expect(gamma).toBeGreaterThan(delta);
      expect(alpha).toBeGreaterThan(0);
      expect(delta).toBeLessThan(0);
    });
  });

  it("DR-5 role types are fitted apart", async () => {
    await check("DR-5 role type independence", () => {
      const build = fit(buildResults());
      const review = fit(reviewResults());
      const merged = fit([...reviewResults(), ...buildResults()]);
      const expected = [...build, ...review].map((e) => ({ k: entryKey(e), r: e.rating, d: e.duels }));
      const actual = merged.map((e) => ({ k: entryKey(e), r: e.rating, d: e.duels }));
      expect(actual).toEqual(expected);
    });
  });

  it("DR-6 same input gives identical output; the interval contains the rating", async () => {
    await check("DR-6 determinism and interval", () => {
      const first = fit(buildResults());
      const second = fit(buildResults());
      expect(JSON.stringify(second)).toBe(JSON.stringify(first));
      const shuffled = fit(buildResults().reverse());
      expect(shuffled.map((e) => e.rating)).toEqual(first.map((e) => e.rating));
      for (const entry of first) {
        expect(entry.low, entryKey(entry)).toBeLessThan(entry.high);
        expect(entry.low, `${entryKey(entry)} low <= rating`).toBeLessThanOrEqual(entry.rating);
        expect(entry.rating, `${entryKey(entry)} rating <= high`).toBeLessThanOrEqual(entry.high);
      }
      const seeded = fit(buildResults(), EXPORT_DATE, {}, 7);
      const seededAgain = fit(buildResults(), EXPORT_DATE, {}, 7);
      expect(JSON.stringify(seededAgain)).toBe(JSON.stringify(seeded));
      expect(seeded.map((e) => e.rating)).toEqual(first.map((e) => e.rating));
      const nullSeed = fit(buildResults(), EXPORT_DATE, {}, null);
      expect(JSON.stringify(nullSeed)).toBe(JSON.stringify(first));
    });
  });

  it("DR-7 two ties equal a win and a loss; a tie moves each side by half a win", async () => {
    await check("DR-7 tie rule", () => {
      const alpha: Who = ["m-alpha", "high"];
      const delta: Who = ["m-delta", "high"];
      const withTies = fit([...buildResults(), ...series("build", alpha, delta, ["tie", "tie"])]);
      const withSplit = fit([...buildResults(), ...series("build", alpha, delta, ["a", "b"])]);
      expect(withTies.map((e) => e.duels)).toEqual(withSplit.map((e) => e.duels));
      const tieRatings = ratingMap(withTies);
      const splitRatings = ratingMap(withSplit);
      for (const key of Object.keys(splitRatings)) {
        expect(Math.abs(tieRatings[key] - splitRatings[key]), `${key} tie pair equals win plus loss`).toBeLessThanOrEqual(0.002);
      }
      const base = fit(buildResults());
      const softened = buildResults();
      const firstWin = softened.find((d) => d.a.model_key === "m-alpha" && d.b.model_key === "m-gamma" && d.outcome === "a");
      expect(firstWin, "fixture holds an alpha win over gamma").toBeDefined();
      firstWin!.outcome = "tie";
      firstWin!.b.verdict = "pass";
      const soft = fit(softened);
      expect(find(soft, "build", "m-alpha").rating).toBeLessThan(find(base, "build", "m-alpha").rating);
      expect(find(soft, "build", "m-gamma").rating).toBeGreaterThan(find(base, "build", "m-gamma").rating);
      expect(find(soft, "build", "m-alpha").duels).toBe(12);
    });
  });

  it("DR-8 results with counted false never enter the fit", async () => {
    await check("DR-8 counted false ignored", () => {
      const base = fit(buildResults());
      const extra: Json[] = [];
      for (const opp of ["m-beta", "m-gamma", "m-delta"]) {
        for (const duel of series("build", ["m-alpha", "high"], [opp, "high"], ["b", "b", "b", "b"], "u")) {
          duel.counted = false;
          duel.not_counted_reason = "not pure";
          extra.push(duel);
        }
      }
      const voided = series("build", ["m-alpha", "high"], ["m-delta", "high"], ["a"], "v")[0];
      voided.counted = false;
      voided.outcome = "void";
      voided.not_counted_reason = "outcome void";
      extra.push(voided);
      const withExtra = fit([...buildResults(), ...extra]);
      expect(JSON.stringify(withExtra)).toBe(JSON.stringify(base));
      const shortfall = buildResults();
      const dropped = shortfall.findIndex((d) => d.a.model_key === "m-alpha" || d.b.model_key === "m-alpha");
      shortfall.splice(dropped, 1);
      const padded = fit([...shortfall, ...extra]);
      expect(keys(padded)).not.toContain("build/m-alpha/high");
    });
  });

  it("DR-9 window edge: 90 days back is in, 91 days back is out", async () => {
    await check("DR-9 window edge", () => {
      const moved = (date: string): Json[] => {
        const results = buildResults();
        const target = results.find((d) => d.a.model_key === "m-alpha" && d.b.model_key === "m-beta");
        expect(target, "fixture holds an alpha and beta duel").toBeDefined();
        target!.date = date;
        return results;
      };
      const inside = fit(moved(addDays(EXPORT_DATE, -90)));
      expect(find(inside, "build", "m-alpha").duels).toBe(12);
      expect(find(inside, "build", "m-beta").duels).toBe(12);
      const outside = fit(moved(addDays(EXPORT_DATE, -91)));
      expect(keys(outside)).not.toContain("build/m-alpha/high");
      expect(keys(outside)).not.toContain("build/m-beta/high");
      expect(keys(outside)).toContain("build/m-gamma/high");
      const today = fit(moved(EXPORT_DATE));
      expect(find(today, "build", "m-alpha").duels).toBe(12);
    });
  });

  it("DR-10 smallest count: 12 duels and 3 opponents", async () => {
    await check("DR-10 minimum count", () => {
      const solo: Who = ["solo", "high"];
      const o1: Who = ["opp-1", "high"];
      const o2: Who = ["opp-2", "high"];
      const o3: Who = ["opp-3", "high"];
      const mix: Outcome[] = ["a", "tie", "b", "a"];
      const eleven = [
        ...series("build", solo, o1, mix),
        ...series("build", solo, o2, mix),
        ...series("build", solo, o3, mix.slice(0, 3)),
      ];
      expect(eleven.length).toBe(11);
      expect(fit(eleven)).toEqual([]);
      const twoOpponents = [
        ...series("build", solo, o1, [...mix, "a", "b"]),
        ...series("build", solo, o2, [...mix, "tie", "b"]),
      ];
      expect(twoOpponents.length).toBe(12);
      expect(fit(twoOpponents)).toEqual([]);
      const enough = [
        ...series("build", solo, o1, mix),
        ...series("build", solo, o2, mix),
        ...series("build", solo, o3, mix),
      ];
      expect(enough.length).toBe(12);
      const entries = fit(enough);
      expect(keys(entries)).toEqual(["build/solo/high"]);
      expect(entries[0].duels).toBe(12);
    });
  });

  it("DR-11 the batch-score start value counts as 4 pseudo-duels", async () => {
    await check("DR-11 start value", () => {
      const x: Who = ["m-x", "high"];
      const opponents: Who[] = [["o-1", "high"], ["o-2", "high"], ["o-3", "high"]];
      const evenCycle: Outcome[] = ["a", "tie", "b", "tie"];
      const make = (times: number): Json[] => opponents.flatMap((o) => series("build", x, o, repeat(evenCycle, times)));
      const high = { "m-x": 90, "o-1": 50, "o-2": 50, "o-3": 50 };
      const low = { "m-x": 10, "o-1": 50, "o-2": 50, "o-3": 50 };
      const missing = { "o-1": 50, "o-2": 50, "o-3": 50 };
      const few = make(1);
      const many = make(4);
      expect(few.length).toBe(12);
      expect(many.length).toBe(48);
      const rx = (results: Json[], scores: Record<string, number>): number => {
        const entries = fit(results, EXPORT_DATE, scores);
        return find(entries, "build", "m-x").rating;
      };
      const fewHigh = rx(few, high);
      const fewLow = rx(few, low);
      const fewMissing = rx(few, missing);
      const manyHigh = rx(many, high);
      const manyLow = rx(many, low);
      const gapFew = fewHigh - fewLow;
      const gapMany = manyHigh - manyLow;
      expect(gapFew, "with few duels the start value shows in the rating").toBeGreaterThan(0.1);
      expect(gapMany, "with many duels the gap is smaller").toBeLessThan(gapFew * 0.5);
      expect(gapMany).toBeGreaterThanOrEqual(0);
      expect(fewMissing, "a model missing from batch_scores starts at 0, between the high and low starts").toBeGreaterThan(fewLow);
      expect(fewMissing).toBeLessThan(fewHigh);
      const winning: Outcome[] = ["a", "a", "a", "b"];
      const winFew = opponents.flatMap((o) => series("build", x, o, winning));
      const winMany = opponents.flatMap((o) => series("build", x, o, repeat(winning, 4)));
      const noScores = (results: Json[]): number => find(fit(results, EXPORT_DATE, {}), "build", "m-x").rating;
      expect(noScores(winMany), "with many duels the rating moves away from the start value 0").toBeGreaterThan(noScores(winFew) + 0.05);
    });
  });

  it("DR-12 free duels count in the fit (rule of 2026-12-17: rank the cheap and free models)", async () => {
    await check("DR-12 free class counts", () => {
      const base = fit(buildResults());
      const free: Json[] = [];
      for (const opp of ["m-alpha", "m-beta", "m-gamma"]) {
        const duels = series("build", [opp, "high"], ["free-model", "high"], ["b", "b", "b", "b", "tie"], "fm");
        free.push(...duels.map((d) => markFree(d, "b")));
      }
      const withFree = fit([...buildResults(), ...free]);
      expect(JSON.stringify(withFree)).not.toBe(JSON.stringify(base));
      const entry = withFree.find((e) => e.model.key === "free-model");
      expect(entry, "free-model is published").toBeDefined();
      expect(entry!.free).toBe(true);
      expect(withFree.filter((e) => e.model.key !== "free-model").every((e) => e.free === false)).toBe(true);
    });
  });

  it("DR-13 the fit stays finite when a model wins or loses every duel", async () => {
    await check("DR-13 finite for sweeps", () => {
      const champ: Who = ["champ", "high"];
      const loser: Who = ["loser", "high"];
      const opponents: Who[] = [["p-1", "high"], ["p-2", "high"], ["p-3", "high"]];
      const results = [
        ...opponents.flatMap((o) => series("build", champ, o, ["a", "a", "a", "a"])),
        ...opponents.flatMap((o) => series("build", loser, o, ["b", "b", "b", "b"])),
      ];
      const entries = fit(results);
      const winner = find(entries, "build", "champ");
      const last = find(entries, "build", "loser");
      for (const entry of [winner, last]) {
        for (const field of ["rating", "low", "high"]) {
          expect(Number.isFinite(entry[field]), `${entryKey(entry)}.${field} is finite`).toBe(true);
        }
        expect(entry.duels).toBe(12);
      }
      expect(winner.rating).toBeGreaterThan(0);
      expect(last.rating).toBeLessThan(0);
      expect(winner.rating).toBeGreaterThan(last.rating);
      expect(winner.cost.accepted).toBe(12);
      expect(last.cost.accepted).toBe(0);
    });
  });

  it("DR-14 a replay result counts as a duel like any other", async () => {
    await check("DR-14 source replay", () => {
      const base = fit(buildResults());
      const replay = mkDuel("r-001", "build", ["m-alpha", "high"], ["m-delta", "high"], "a", "2026-12-18");
      replay.source = "replay";
      const plain = clone(replay);
      delete plain.source;
      const withReplay = fit([...buildResults(), replay]);
      const withPlain = fit([...buildResults(), plain]);
      expect(JSON.stringify(withReplay)).toBe(JSON.stringify(withPlain));
      expect(find(withReplay, "build", "m-alpha").duels).toBe(13);
      expect(find(withReplay, "build", "m-delta").duels).toBe(13);
      expect(find(withReplay, "build", "m-beta").duels).toBe(12);
      expect(find(withReplay, "build", "m-gamma").duels).toBe(12);
      expect(find(withReplay, "build", "m-alpha").rating).toBeGreaterThan(find(base, "build", "m-alpha").rating);
      expect(find(withReplay, "build", "m-delta").rating).toBeLessThan(find(base, "build", "m-delta").rating);
      expect(find(withReplay, "build", "m-alpha").cost.accepted).toBe(find(base, "build", "m-alpha").cost.accepted + 1);
      expect(find(withReplay, "build", "m-delta").cost.accepted).toBe(find(base, "build", "m-delta").cost.accepted);
      const notCounted = clone(replay);
      notCounted.counted = false;
      notCounted.not_counted_reason = "not pure";
      expect(JSON.stringify(fit([...buildResults(), notCounted]))).toBe(JSON.stringify(base));
    });
  });

  it("DR-15 the cost block counts accepted results and sums tokens only when complete", async () => {
    await check("DR-15 cost block", () => {
      const results = [...buildResults(), ...reviewResults()];
      const noTokens = fit(results);
      for (const entry of noTokens) {
        const want = expectedCost(results, entry.role_type, entry.model.key, entry.effort, EXPORT_DATE);
        expect(entry.cost, `${entryKey(entry)} without a token map`).toEqual(want);
        expect(entry.cost.tokens_in).toBeNull();
        expect(entry.cost.tokens_out).toBeNull();
        expect(Number.isInteger(entry.cost.accepted)).toBe(true);
      }
      expect(find(noTokens, "build", "m-alpha").cost.accepted, "alpha has accepted results").toBeGreaterThan(0);
      expect(find(noTokens, "build", "m-delta").cost.accepted).toBeLessThan(find(noTokens, "build", "m-alpha").cost.accepted);

      const full = tokenMap(results);
      const summed = fit(results, EXPORT_DATE, {}, undefined, full);
      for (const entry of summed) {
        const want = expectedCost(results, entry.role_type, entry.model.key, entry.effort, EXPORT_DATE, full);
        expect(entry.cost, `${entryKey(entry)} with a full token map`).toEqual(want);
        expect(typeof entry.cost.tokens_in).toBe("number");
        expect(typeof entry.cost.tokens_out).toBe("number");
      }

      const alphaRun = results.find((d) => d.a.model_key === "m-alpha" && d.role_type === "build")!.a.run_id as number;
      const gap = tokenMap(results, [alphaRun]);
      const gapped = fit(results, EXPORT_DATE, {}, undefined, gap);
      const alpha = find(gapped, "build", "m-alpha");
      expect(alpha.cost.tokens_in, "one missing run id gives null, never a partial sum").toBeNull();
      expect(alpha.cost.tokens_out).toBeNull();
      expect(alpha.cost.accepted).toBe(find(noTokens, "build", "m-alpha").cost.accepted);
      expect(find(gapped, "build", "m-beta").cost).toEqual(find(summed, "build", "m-beta").cost);
      expect(find(gapped, "review", "m-alpha").cost.tokens_in, "other role type keeps its sum").not.toBeNull();

      const empty = fit(results, EXPORT_DATE, {}, undefined, {});
      for (const entry of empty) {
        expect(entry.cost.tokens_in, entryKey(entry)).toBeNull();
        expect(entry.cost.tokens_out, entryKey(entry)).toBeNull();
      }
      expect(JSON.stringify(empty.map((e) => e.cost.accepted))).toBe(JSON.stringify(noTokens.map((e) => e.cost.accepted)));
    });
  });

  it("DR-16 load_tokens reads a run id map", async () => {
    await check("DR-16 load_tokens", () => {
      const dir = scratchDir("bench-duel-tokens-");
      const map = tokenMap(buildResults());
      const path = join(dir, "tokens.json");
      writeJson(path, map);
      const loaded = JSON.parse(runPython(TOKENS_DRIVER, null, [path])) as Json;
      expect(loaded).toEqual(map);
    });
  });

  it("DR-17 free and paid duels fit together; a free entry is published with free true", async () => {
    await check("DR-17 free class published", () => {
      const mix: Outcome[] = ["a", "tie", "b", "a"];
      const free = (duels: Json[]): Json[] => duels.map((d) => markFree(d, "a"));
      const fm: Who = ["free-m", "high"];
      const p1: Who = ["pay-1", "high"];
      const p2: Who = ["pay-2", "high"];
      const p3: Who = ["pay-3", "high"];
      const results: Json[] = [
        // free-m: 12 duels, 3 distinct opponent entries, all paid.
        ...free(series("build", fm, p1, mix, "x")),
        ...free(series("build", fm, p2, mix, "x")),
        ...free(series("build", fm, p3, mix, "x")),
        // The paid entries meet each other, so each paid entry reaches 12 duels and 3 opponents.
        ...series("build", p1, p2, mix, "x"),
        ...series("build", p1, p3, mix, "x"),
        ...series("build", p2, p3, mix, "x"),
        // Floors: 11 duels against 3 opponents, free and paid.
        ...free(series("build", ["free-11", "high"], p1, mix, "x")),
        ...free(series("build", ["free-11", "high"], p2, mix, "x")),
        ...free(series("build", ["free-11", "high"], p3, mix.slice(0, 3), "x")),
        ...series("build", ["paid-11", "high"], p1, mix, "x"),
        ...series("build", ["paid-11", "high"], p2, mix, "x"),
        ...series("build", ["paid-11", "high"], p3, mix.slice(0, 3), "x"),
        // Floors: 12 duels against 2 opponents, free and paid.
        ...free(series("build", ["free-2o", "high"], p1, [...mix, "a", "b"], "x")),
        ...free(series("build", ["free-2o", "high"], p2, [...mix, "tie", "b"], "x")),
        ...series("build", ["paid-2o", "high"], p1, [...mix, "a", "b"], "x"),
        ...series("build", ["paid-2o", "high"], p2, [...mix, "tie", "b"], "x"),
      ];
      const tokens = tokenMap(results);
      const entries = fit(results, EXPORT_DATE, {}, undefined, tokens);
      const modelsOf = (flag: boolean): string[] => entries.filter((e) => e.free === flag).map((e) => e.model.key);
      const published = entries.map((e) => `${e.model.key}:${String(e.free)}`).sort();
      const freeEntry = entries.find((e) => e.model.key === "free-m" && e.effort === "high" && e.role_type === "build");
      expect(freeEntry, `a published free entry for free-m; published: [${published.join(", ")}]`).toBeDefined();
      expect(freeEntry!.free).toBe(true);
      const paidEntry = entries.find((e) => e.model.key === "pay-1" && e.effort === "high" && e.role_type === "build");
      expect(paidEntry, `a published paid entry for pay-1; published: [${published.join(", ")}]`).toBeDefined();
      expect(paidEntry!.free).toBe(false);

      expect(Object.keys(freeEntry!)).toEqual(["model", "effort", "role_type", "free", "rating", "low", "high", "duels", "cost", "window"]);
      expect(Object.keys(paidEntry!)).toEqual(["model", "effort", "role_type", "free", "rating", "low", "high", "duels", "cost", "window"]);

      // The free entry holds exactly 12 duels and 3 opponent entries, so both floors are met.
      expect(freeEntry!.duels).toBe(12);
      expect(modelsOf(true)).toEqual(["free-m"]);
      expect([...modelsOf(false)].sort()).toEqual(["pay-1", "pay-2", "pay-3"]);

      // The floors hold for the free class and for the paid class.
      for (const short of ["free-11", "paid-11", "free-2o", "paid-2o"]) {
        expect(entries.map((e) => e.model.key), `${short} stays below a floor and is not published`).not.toContain(short);
      }

      // One model per role type: a free-vs-paid duel moves both ratings.
      const swap: Record<string, Outcome> = { a: "b", b: "a", tie: "tie" };
      const flipped = results.map((d) => (d.a.free === true ? { ...d, outcome: swap[d.outcome] } : d));
      const flippedEntries = fit(flipped, EXPORT_DATE, {}, undefined, tokens);
      const paidFlipped = flippedEntries.find((e) => e.model.key === "pay-1");
      expect(paidFlipped, "pay-1 stays published when the free outcomes change").toBeDefined();
      expect(paidFlipped!.rating, "pay-1 rates higher when the free entry loses more of its duels").toBeGreaterThan(paidEntry!.rating);

      // Cost counts accepted passes and tokens of the free entry.
      let accepted = 0;
      let tokensIn = 0;
      let tokensOut = 0;
      for (const duel of results) {
        if (duel.a.model_key !== "free-m") continue;
        if (duel.a.verdict === "pass") accepted += 1;
        tokensIn += tokens[String(duel.a.run_id)].input;
        tokensOut += tokens[String(duel.a.run_id)].output;
      }
      expect(accepted).toBe(9);
      expect(freeEntry!.cost).toEqual({ accepted, tokens_in: tokensIn, tokens_out: tokensOut });
    });
  });

  it("DR-18 each role type has its own reproducible bootstrap stream", async () => {
    await check("DR-18 role stream independence", () => {
      const reviewOnly = fit(reviewResults()).filter((e) => e.role_type === "review");
      const merged = fit([...reviewResults(), ...buildResults()]).filter((e) => e.role_type === "review");
      expect(merged.length).toBe(reviewOnly.length);
      expect(merged.length).toBeGreaterThan(0);
      expect(merged).toEqual(reviewOnly);
      expect(JSON.stringify(fit([...reviewResults(), ...buildResults()]).filter((e) => e.role_type === "review")))
        .toBe(JSON.stringify(merged));

      const extra = series("build", ["m-alpha", "high"], ["m-delta", "high"], ["a", "a"], "indep");
      const changed = fit([...reviewResults(), ...buildResults(), ...extra]).filter((e) => e.role_type === "review");
      expect(changed).toEqual(reviewOnly);
      for (const entry of reviewOnly) {
        expect(entry.low, entryKey(entry)).toBeLessThanOrEqual(entry.rating);
        expect(entry.rating, entryKey(entry)).toBeLessThanOrEqual(entry.high);
      }
    });
  });

  it("DR-19 equal bootstrap bounds publish equal", async () => {
    await check("DR-19 equal bounds", () => {
      const models: Who[] = [["tie-a", "high"], ["tie-b", "high"], ["tie-c", "high"], ["tie-d", "high"]];
      const results: Json[] = [];
      for (let i = 0; i < models.length; i += 1) {
        for (let j = i + 1; j < models.length; j += 1) {
          results.push(...series("build", models[i], models[j], ["tie", "tie", "tie", "tie"], "equal"));
        }
      }
      const entries = fit(results);
      expect(entries.length).toBe(4);
      for (const entry of entries) {
        expect(entry.rating, entryKey(entry)).toBe(0);
        expect(entry.low, `${entryKey(entry)} low equals rating`).toBe(entry.rating);
        expect(entry.high, `${entryKey(entry)} high equals rating`).toBe(entry.rating);
        expect(entry.low, `${entryKey(entry)} equal bounds`).toBe(entry.high);
      }
    });
  });

  it("DR-23 duel dates need a full valid calendar date inside the window", async () => {
    await check("DR-23 duel date validation", () => {
      const moved = (date: string): Json[] => {
        const results = buildResults();
        const target = results.find((d) => d.a.model_key === "m-alpha" && d.b.model_key === "m-beta");
        expect(target, "fixture holds an alpha and beta duel").toBeDefined();
        target!.date = date;
        return results;
      };
      const start = addDays(EXPORT_DATE, -90);
      const end = EXPORT_DATE;
      expect(find(fit(moved(start)), "build", "m-alpha").duels).toBe(12);
      expect(find(fit(moved(end)), "build", "m-alpha").duels).toBe(12);
      for (const date of [addDays(start, -1), addDays(end, 1)]) {
        const entries = fit(moved(date));
        expect(keys(entries), date).not.toContain("build/m-alpha/high");
        expect(keys(entries), date).not.toContain("build/m-beta/high");
        expect(keys(entries), date).toContain("build/m-gamma/high");
      }
      const invalid = [
        "2026-1",
        "2026-11-2",
        "2026-1-20",
        "2026-11",
        "2026-11-31",
        "2026-09-31",
        "2026-02-30",
        "2026-02-29",
        "2026-13-01",
        "2026/11/20",
        "not-a-date",
        "2026-11-20T00:00:00Z",
        "2026-11-20extra",
      ];
      for (const date of invalid) {
        const entries = fit(moved(date));
        expect(keys(entries), date).not.toContain("build/m-alpha/high");
        expect(keys(entries), date).not.toContain("build/m-beta/high");
        expect(keys(entries), date).toContain("build/m-gamma/high");
      }
    });
  });

  it("DR-24 the free flag accepts only Boolean true", async () => {
    await check("DR-24 strict Boolean free flag", () => {
      const o1: Who = ["paid-1", "high"];
      const o2: Who = ["paid-2", "high"];
      const o3: Who = ["paid-3", "high"];
      const mix: Outcome[] = ["a", "tie", "b", "a"];
      const make = (model: string, free: unknown): Json[] => {
        const a: Who = [model, "high"];
        return [
          ...series("build", a, o1, mix, model),
          ...series("build", a, o2, mix, model),
          ...series("build", a, o3, mix, model),
        ].map((duel) => ({ ...duel, a: { ...duel.a, free } }));
      };
      const loose = fit([...make("number-free", 1), ...make("string-free", "true")]);
      expect(find(loose, "build", "number-free").free).toBe(false);
      expect(find(loose, "build", "string-free").free).toBe(false);
      const strict = fit(make("boolean-free", true));
      expect(find(strict, "build", "boolean-free").free).toBe(true);
    });
  });
});

/* ------------------------------------------------------------------ */
/* The exporter                                                        */
/* ------------------------------------------------------------------ */

interface Scratch {
  root: string;
  repo: string;
  home: string;
  outDir: string;
  inputs: string;
  head: string;
}

function scratchGitEnv(repo: string): Record<string, string> {
  const home = join(dirname(repo), "home");
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
    GIT_CONFIG_SYSTEM: join(home, ".gitconfig-system"),
  };
}

function git(repo: string, args: string[]): string {
  const res = spawnSync("git", args, { cwd: repo, env: scratchGitEnv(repo), encoding: "utf8" });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr} ${res.stdout}`);
  return String(res.stdout).trim();
}

/** A clean scratch repo with fixture copies at the default paths, as in evidence-file.test.ts. */
function makeScratch(): Scratch {
  const root = scratchDir("bench-duel-ratings-");
  const repo = join(root, "repo");
  const home = join(root, "home");
  const outDir = join(root, "out");
  const inputs = join(root, "inputs");
  mkdirSync(join(repo, "docs/assets/data"), { recursive: true });
  mkdirSync(join(repo, "harness/model-guide"), { recursive: true });
  mkdirSync(join(home, ".config/ra-quota"), { recursive: true });
  mkdirSync(outDir, { recursive: true });
  mkdirSync(inputs, { recursive: true });
  cpSync(EXPORTER, join(repo, "harness/export-evidence.py"));
  if (existsSync(MODULE)) cpSync(MODULE, join(repo, "harness/duel_ratings.py"));
  cpSync(REAL_WORK_TS, join(repo, "harness/model-guide/real-work.ts"));
  cpSync(resolve(HARNESS, "revisions.ts"), join(repo, "harness/revisions.ts"));
  cpSync(join(EVIDENCE_FIX, "runs"), join(repo, "runs"), { recursive: true });
  try {
    symlinkSync(resolve(HARNESS, "node_modules"), join(repo, "harness/node_modules"), "dir");
  } catch {
    // A link failure only affects the run_check differential cases.
  }
  const defaults: Record<string, string> = {
    "docs/assets/data/benchmark.json": join(EVIDENCE_FIX, "benchmark.json"),
    "docs/assets/data/tracks.json": join(EVIDENCE_FIX, "tracks.json"),
    "docs/assets/data/review.json": join(EVIDENCE_FIX, "review.json"),
    "docs/assets/data/real-work.json": join(EVIDENCE_FIX, "real-work.json"),
    "harness/model-guide/routes.json": join(EVIDENCE_FIX, "model-guide-routes.json"),
  };
  for (const [rel, src] of Object.entries(defaults)) cpSync(src, join(repo, rel));
  cpSync(join(EVIDENCE_FIX, "routes.json"), join(home, ".config/ra-quota/routes.json"));
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "red@example.invalid"]);
  git(repo, ["config", "user.name", "Red Fixture"]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "fixture inputs"]);
  return { root, repo, home, outDir, inputs, head: git(repo, ["rev-parse", "HEAD"]) };
}

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  out: string;
}

const CLOCK = `${EXPORT_DATE}T09:00:00Z`;

function runExporter(scratch: Scratch, args: string[], outName = "evidence.json", clock = CLOCK): RunResult {
  const out = join(scratch.outDir, outName);
  const res = spawnSync(
    "python3",
    [
      "harness/export-evidence.py",
      "--out", out,
      "--clock", clock,
      "--bench-commit", scratch.head,
      "--catalog", join(EVIDENCE_FIX, "catalog.json"),
      ...args,
    ],
    {
      cwd: scratch.repo,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8", HOME: scratch.home },
      encoding: "utf8",
      timeout: 120_000,
    },
  );
  return { status: res.status, stdout: String(res.stdout ?? ""), stderr: String(res.stderr ?? ""), out };
}

function expectGood(result: RunResult, label: string): Json {
  expect(result.status, `${label}: exporter must exit 0; stdout=${result.stdout} stderr=${result.stderr}`).toBe(0);
  expect(existsSync(result.out), `${label}: output file must exist`).toBe(true);
  return readJson(result.out);
}

const DUEL_EXPORT = join(FIX, "duel-results-export.json");

/** Batch score: the largest `median` of a key's counted batch rows of suite "build". */
function batchScoresOf(doc: Json): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const row of doc.rows as Json[]) {
    if (row.area !== "batch" || row.counted !== true || row.suite?.id !== "build") continue;
    if (typeof row.median !== "number") continue;
    const key = String(row.model.key);
    scores[key] = key in scores ? Math.max(scores[key], row.median) : row.median;
  }
  return scores;
}

const STANDARD_KEYS = ["schema", "revision", "published_at", "bench_commit", "suites", "rows", "requests", "ratings"];

const CARRIED = [
  {
    model: { key: "zeta-6" },
    effort: "high",
    role_type: "build",
    rating: 0.5,
    low: 0.1,
    high: 0.9,
    duels: 12,
    cost: { accepted: 7, tokens_in: 1200, tokens_out: 340 },
    window: { from: "2026-09-01", to: "2026-11-30" },
  },
];
const CARRIED_WINDOW = { from: "2026-09-01", to: "2026-11-30" };
const AGED_WINDOW = { from: "2026-05-01", to: "2026-07-31" };

/** A first export of the fixture inputs, memoized: the evidence file that `publish` works on. */
let BASE_EVIDENCE: Json | null = null;

function baseEvidence(): Json {
  if (BASE_EVIDENCE === null) {
    const scratch = makeScratch();
    BASE_EVIDENCE = expectGood(runExporter(scratch, [], "base.json"), "base export");
  }
  return clone(BASE_EVIDENCE);
}

describe("exporter carry-over of ratings", () => {
  it("DR-20 without a previous file the ratings key is empty and ratings_window is absent", async () => {
    await check("DR-20 no previous", () => {
      const scratch = makeScratch();
      const doc = expectGood(runExporter(scratch, []), "no previous");
      expect(Object.keys(doc)).toEqual(STANDARD_KEYS);
      expect(doc.ratings).toEqual([]);
      expect("ratings_window" in doc).toBe(false);
      expect(
        runExporter(scratch, ["--duel-results", DUEL_EXPORT], "removed-option.json").status,
        "the option --duel-results is dropped from the exporter",
      ).toBe(2);
    });
  });

  it("DR-21 a previous file with ratings and ratings_window is carried over", async () => {
    await check("DR-21 carry-over", () => {
      const scratch = makeScratch();
      const previous = readJson(join(EVIDENCE_FIX, "previous.json"));
      previous.ratings = CARRIED;
      previous.ratings_window = CARRIED_WINDOW;
      const previousPath = join(scratch.inputs, "previous-with-ratings.json");
      writeJson(previousPath, previous);
      const carried = expectGood(runExporter(scratch, ["--previous", previousPath], "carried.json"), "previous with ratings");
      expect(carried.ratings).toEqual(CARRIED);
      expect(carried.ratings_window).toEqual(CARRIED_WINDOW);
      expect(Object.keys(carried).sort()).toEqual([...STANDARD_KEYS, "ratings_window"].sort());

      const lacking = readJson(join(EVIDENCE_FIX, "previous.json"));
      lacking.ratings = CARRIED;
      const lackingPath = join(scratch.inputs, "previous-no-window.json");
      writeJson(lackingPath, lacking);
      const noWindow = expectGood(runExporter(scratch, ["--previous", lackingPath], "no-window.json"), "previous without window");
      expect(noWindow.ratings).toEqual(CARRIED);
      expect("ratings_window" in noWindow, "no window is invented").toBe(false);
    });
  });

  it("DR-22 after publish, the exporter keeps the ratings; an unchanged input gives exit 3", async () => {
    await check("DR-22 publish then export", () => {
      const scratch = makeScratch();
      const first = runExporter(scratch, []);
      expectGood(first, "first export");
      const published = publish(["--duel-results", DUEL_EXPORT, "--evidence", first.out, "--export-date", EXPORT_DATE]);
      expect(published.status, `publish: ${published.stderr}`).toBe(0);
      const before = readFileSync(first.out, "utf8");
      const again = runExporter(scratch, []);
      expect(again.status, `unchanged input: ${again.stdout} ${again.stderr}`).toBe(3);
      expect(readFileSync(first.out, "utf8")).toBe(before);

      const changed = runExporter(scratch, ["--requests", join(EVIDENCE_FIX, "requests.json")], "changed.json", CLOCK);
      expect(changed.status, `changed input without a previous: ${changed.stderr}`).toBe(0);
      const viaPrevious = runExporter(scratch, ["--previous", first.out, "--requests", join(EVIDENCE_FIX, "requests.json")], "via-previous.json");
      const doc = expectGood(viaPrevious, "changed input with the published file as previous");
      const stored = readJson(first.out);
      expect(doc.ratings).toEqual(stored.ratings);
      expect(doc.ratings.length).toBe(4);
      expect(doc.ratings_window).toEqual(stored.ratings_window);
      expect(doc.revision).toBe(stored.revision + 1);
    });
  });
});

/* ------------------------------------------------------------------ */
/* The publish command                                                 */
/* ------------------------------------------------------------------ */

function publish(args: string[], options: { cwd?: string; home?: string; script?: string; timeout?: number } = {}): RunResult {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: options.home ?? tmpdir(),
  };
  if (process.env.TZ) env.TZ = process.env.TZ;
  const res = spawnSync("python3", [options.script ?? MODULE, "publish", ...args], {
    cwd: options.cwd ?? tmpdir(),
    env,
    encoding: "utf8",
    timeout: options.timeout ?? 120_000,
  });
  return { status: res.status, stdout: String(res.stdout ?? ""), stderr: String(res.stderr ?? ""), out: "" };
}

interface PublishDir {
  dir: string;
  evidence: string;
  duels: string;
  tokens: string;
  doc: Json;
}

/** A scratch folder with an evidence file (exporter output plus stale ratings and a non-ASCII value). */
function publishDir(duelFile: string | Json = DUEL_EXPORT, options: { stale?: boolean } = {}): PublishDir {
  const dir = scratchDir("bench-duel-publish-");
  const doc = baseEvidence();
  doc.rows[0].model.family = "Alpha é";
  if (options.stale !== false) {
    // Aged out of every window below: publish may replace it (the history guard keeps younger ones).
    doc.ratings = CARRIED.map((entry) => ({ ...entry, window: AGED_WINDOW }));
    doc.ratings_window = AGED_WINDOW;
  }
  const evidence = join(dir, "evidence.json");
  writeJson(evidence, doc);
  const duels = join(dir, "duel-results.json");
  if (typeof duelFile === "string") cpSync(duelFile, duels);
  else writeJson(duels, duelFile);
  return { dir, evidence, duels, tokens: join(dir, "tokens.json"), doc };
}

function duelDoc(results: Json[], overrides: Json = {}): Json {
  return { generated_at: "2026-12-16T19:05:47+07:00", revision: 1, schema: "duel-results/1", source_commit: "fixture", ...overrides, results };
}

function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(dir).sort()) out[name] = readFileSync(join(dir, name), "utf8");
  return out;
}

describe("publish command", () => {
  it("DR-30 publish writes ratings and ratings_window and nothing else", async () => {
    await check("DR-30 two keys only", () => {
      const p = publishDir();
      const run = publish(["--duel-results", p.duels, "--evidence", p.evidence, "--export-date", EXPORT_DATE]);
      expect(run.status, `publish exit; stderr=${run.stderr}`).toBe(0);
      const text = readFileSync(p.evidence, "utf8");
      const doc = JSON.parse(text) as Json;
      expect(text, "indent 2, ensure_ascii, one trailing newline").toBe(pyJson(doc));
      expect(text).toContain("\\u00e9");
      const originalKeys = Object.keys(p.doc).filter((k) => k !== "ratings_window");
      expect(Object.keys(doc).filter((k) => k !== "ratings_window")).toEqual(originalKeys);
      expect(Object.keys(doc)).toContain("ratings_window");
      for (const key of originalKeys.filter((k) => k !== "ratings" && k !== "revision")) {
        expect(JSON.stringify(doc[key]), `key ${key} stays equal`).toBe(JSON.stringify(p.doc[key]));
      }
      // A changed fit raises the revision by 1 (a reader refuses the same revision with other content).
      expect(doc.revision).toBe((p.doc.revision as number) + 1);
      const results = readJson(p.duels).results as Json[];
      const scores = batchScoresOf(p.doc);
      for (const key of ["beta-2", "gamma-3", "eta-7", "theta-8"]) {
        expect(typeof scores[key], `batch score of ${key} comes from a batch row`).toBe("number");
      }
      const expected = fit(results, EXPORT_DATE, scores);
      expect(expected.length).toBe(4);
      expect(doc.ratings).toEqual(expected);
      expect(doc.ratings, "the batch scores of the evidence file reach the fit").not.toEqual(fit(results, EXPORT_DATE, {}));
      expect(doc.ratings_window).toEqual({ from: "2026-09-20", to: EXPORT_DATE });
      for (const entry of doc.ratings as Json[]) {
        expect(entry.cost.tokens_in, "no tokens file").toBeNull();
        expect(entry.cost.tokens_out).toBeNull();
        expect(entry.cost.accepted).toBeGreaterThan(0);
      }
    });
  });

  it("DR-31 zero counted duels still exits 0 and dates the window", async () => {
    await check("DR-31 empty fit", () => {
      const results = readJson(DUEL_EXPORT).results as Json[];
      const uncounted = results.map((d) => ({ ...d, counted: false, not_counted_reason: "not pure" }));
      for (const [label, rows] of [["no results", []], ["only uncounted", uncounted]] as Array<[string, Json[]]>) {
        const p = publishDir(duelDoc(rows));
        const run = publish(["--duel-results", p.duels, "--evidence", p.evidence, "--export-date", "2027-01-05"]);
        expect(run.status, `${label}: ${run.stderr}`).toBe(0);
        const doc = readJson(p.evidence);
        expect(doc.ratings, label).toEqual([]);
        expect(doc.ratings_window, label).toEqual({ from: "2026-10-07", to: "2027-01-05" });
        expect(doc.revision).toBe((p.doc.revision as number) + 1);
        expect(doc.published_at).toBe(p.doc.published_at);
      }
    });
  });

  it("DR-32 the same input gives the same bytes; an equal result rewrites nothing", async () => {
    await check("DR-32 determinism", () => {
      const one = publishDir();
      const two = publishDir();
      for (const p of [one, two]) {
        const run = publish(["--duel-results", p.duels, "--evidence", p.evidence, "--export-date", EXPORT_DATE]);
        expect(run.status, run.stderr).toBe(0);
      }
      const first = readFileSync(one.evidence);
      expect(Buffer.compare(first, readFileSync(two.evidence)), "same input and export date, same bytes").toBe(0);
      const again = publish(["--duel-results", one.duels, "--evidence", one.evidence, "--export-date", EXPORT_DATE]);
      expect(again.status, again.stderr).toBe(0);
      expect(Buffer.compare(first, readFileSync(one.evidence)), "an equal result keeps the bytes").toBe(0);
      expect(readdirSync(one.dir).sort(), "no temp file left in the evidence folder").toEqual(["duel-results.json", "evidence.json"]);
    });
  });

  it("DR-33 a missing or invalid input exits 2 with one line and leaves the evidence file alone", async () => {
    await check("DR-33 bad inputs", () => {
      const control = publishDir();
      const good = publish(["--duel-results", control.duels, "--evidence", control.evidence, "--export-date", EXPORT_DATE]);
      expect(good.status, `control run: ${good.stderr}`).toBe(0);

      const good_duels = readJson(DUEL_EXPORT);
      const p = publishDir();
      const tokensGood = tokenMap(good_duels.results as Json[]);
      const bad = (name: string, text: string): string => {
        const path = join(p.dir, name);
        writeFileSync(path, text);
        return path;
      };
      const cases: Array<[string, string[]]> = [
        ["duel file missing", ["--duel-results", join(p.dir, "absent.json"), "--evidence", p.evidence]],
        ["duel file bad JSON", ["--duel-results", bad("duels-bad.json", "{not json"), "--evidence", p.evidence]],
        ["duel file wrong schema", ["--duel-results", bad("duels-schema.json", pyJson({ ...good_duels, schema: "duel-results/2" })), "--evidence", p.evidence]],
        ["duel file results not a list", ["--duel-results", bad("duels-shape.json", pyJson({ ...good_duels, results: { a: 1 } })), "--evidence", p.evidence]],
        ["evidence file missing", ["--duel-results", p.duels, "--evidence", join(p.dir, "no-evidence.json")]],
        ["evidence file bad JSON", ["--duel-results", p.duels, "--evidence", bad("evidence-bad.json", "{not json")]],
        ["evidence file not an object", ["--duel-results", p.duels, "--evidence", bad("evidence-list.json", "[1, 2]\n")]],
        ["tokens file missing", ["--duel-results", p.duels, "--evidence", p.evidence, "--tokens", join(p.dir, "no-tokens.json")]],
        ["tokens file bad JSON", ["--duel-results", p.duels, "--evidence", p.evidence, "--tokens", bad("tokens-bad.json", "{not json")]],
        ["tokens file not an object", ["--duel-results", p.duels, "--evidence", p.evidence, "--tokens", bad("tokens-list.json", "[1]\n")]],
        ["tokens entry without output", ["--duel-results", p.duels, "--evidence", p.evidence, "--tokens", bad("tokens-entry.json", pyJson({ ...tokensGood, [String((good_duels.results as Json[])[0].a.run_id)]: { input: 5 } }))]],
      ];
      for (const [label, args] of cases) {
        const before = snapshot(p.dir);
        const run = publish([...args, "--export-date", EXPORT_DATE]);
        expect(run.status, `${label}: exit code; stderr=${run.stderr}`).toBe(2);
        const lines = run.stderr.trim().split("\n");
        expect(lines.length, `${label}: stderr must be one line, got: ${run.stderr}`).toBe(1);
        expect(lines[0].length, `${label}: message not empty`).toBeGreaterThan(0);
        expect(run.stderr, `${label}: no traceback`).not.toContain("Traceback");
        expect(snapshot(p.dir), `${label}: no file changed, none left behind`).toEqual(before);
      }
    });
  });

  it("DR-34 the cost block reaches the evidence file, with and without a tokens file", async () => {
    await check("DR-34 cost through publish", () => {
      const results = readJson(DUEL_EXPORT).results as Json[];
      const run = (p: PublishDir, tokens: TokenMap | null): Json[] => {
        const args = ["--duel-results", p.duels, "--evidence", p.evidence, "--export-date", EXPORT_DATE];
        if (tokens !== null) {
          writeJson(p.tokens, tokens);
          args.push("--tokens", p.tokens);
        }
        const res = publish(args);
        expect(res.status, res.stderr).toBe(0);
        return readJson(p.evidence).ratings as Json[];
      };
      const absent = run(publishDir(), null);
      for (const entry of absent) {
        expect(entry.cost, entryKey(entry)).toEqual(expectedCost(results, entry.role_type, entry.model.key, entry.effort, EXPORT_DATE));
        expect(entry.cost.tokens_in).toBeNull();
      }
      const all = tokenMap(results);
      const summed = run(publishDir(), all);
      for (const entry of summed) {
        expect(entry.cost, entryKey(entry)).toEqual(expectedCost(results, entry.role_type, entry.model.key, entry.effort, EXPORT_DATE, all));
        expect(typeof entry.cost.tokens_in).toBe("number");
      }
      const thetaRun = results.find((d) => d.b.model_key === "theta-8")!.b.run_id as number;
      const gap = tokenMap(results, [thetaRun]);
      const gapped = run(publishDir(), gap);
      expect(find(gapped, "build", "theta-8").cost.tokens_in).toBeNull();
      expect(find(gapped, "build", "theta-8").cost.tokens_out).toBeNull();
      expect(find(gapped, "build", "theta-8").cost.accepted).toBe(find(summed, "build", "theta-8").cost.accepted);
      expect(find(gapped, "build", "beta-2").cost).toEqual(find(summed, "build", "beta-2").cost);
    });
  });

  it("DR-35 the defaults: HOME duel file, repo evidence file, today as the export date", async () => {
    await check("DR-35 default paths", () => {
      const scratch = makeScratch();
      expect(existsSync(join(scratch.repo, "harness/duel_ratings.py")), "module copied into the scratch repo").toBe(true);
      const reports = join(scratch.home, "Desktop/advantage-pr/measure/reports");
      mkdirSync(reports, { recursive: true });
      cpSync(DUEL_EXPORT, join(reports, "duel-results.json"));
      const evidence = join(scratch.repo, "docs/assets/data/evidence.json");
      writeJson(evidence, baseEvidence());
      const localDate = (): string => {
        const now = new Date();
        const pad = (n: number): string => String(n).padStart(2, "0");
        return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      };
      const before = localDate();
      const run = publish([], { cwd: scratch.repo, home: scratch.home, script: join(scratch.repo, "harness/duel_ratings.py") });
      const after = localDate();
      expect(run.status, `publish with defaults: ${run.stderr}`).toBe(0);
      const doc = readJson(evidence);
      expect([before, after], "window.to is today").toContain(doc.ratings_window.to);
      expect(doc.ratings_window.from).toBe(addDays(doc.ratings_window.to, -90));
      expect(Array.isArray(doc.ratings)).toBe(true);
    });
  });

  it("DR-36 400 duels over 12 entries publish in under 60 seconds, with no network code", async () => {
    await check("DR-36 runtime bound", () => {
      let state = 20261216;
      const random = (): number => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const entries: Who[] = Array.from({ length: 12 }, (_, i) => [`m${String(i + 1).padStart(2, "0")}`, "high"] as Who);
      const results: Json[] = [];
      for (let n = 0; n < 400; n += 1) {
        const i = Math.floor(random() * 12);
        let j = Math.floor(random() * 11);
        if (j >= i) j += 1;
        const p = 1 / (1 + Math.exp(-(i - j) * 0.25));
        const u = random();
        const outcome: Outcome = u < 0.1 ? "tie" : random() < p ? "a" : "b";
        results.push(mkDuel(`g-${n}`, "build", entries[i], entries[j], outcome, addDays("2026-09-25", n % 80)));
      }
      expect(results.length).toBe(400);
      const p = publishDir(duelDoc(results));
      const started = Date.now();
      const run = publish(["--duel-results", p.duels, "--evidence", p.evidence, "--export-date", EXPORT_DATE], { timeout: 90_000 });
      const elapsed = Date.now() - started;
      expect(run.status, `publish exit; stderr=${run.stderr}`).toBe(0);
      expect(elapsed, `wall time ${elapsed} ms`).toBeLessThan(60_000);
      const doc = readJson(p.evidence);
      expect(doc.ratings.length).toBe(12);
      expect(doc.ratings.reduce((sum: number, e: Json) => sum + e.duels, 0)).toBe(800);

      expect(existsSync(MODULE), "harness/duel_ratings.py must exist").toBe(true);
      const source = readFileSync(MODULE, "utf8");
      expect(source, "the module opens no network").not.toMatch(/\b(urllib|requests|socket|http\.client|httpx|aiohttp|ftplib|smtplib)\b/);
    });
  });

  it("DR-37 argparse usage errors exit 2 as one line and --help still works", async () => {
    await check("DR-37 argparse errors", () => {
      const bad = publish(["--no-such-flag"]);
      expect(bad.status, `bad flag: ${bad.stderr}`).toBe(2);
      expect(bad.stdout, "a usage error writes nothing to stdout").toBe("");
      const lines = bad.stderr.trim().split("\n");
      expect(lines.length, `bad flag: one stderr line, got: ${bad.stderr}`).toBe(1);
      expect(lines[0]).toContain("--no-such-flag");
      expect(bad.stderr).not.toContain("Traceback");

      const badValue = publish(["--provisional-min", "abc"]);
      expect(badValue.status, `bad int: ${badValue.stderr}`).toBe(2);
      const valueLines = badValue.stderr.trim().split("\n");
      expect(valueLines.length, `bad int: one stderr line, got: ${badValue.stderr}`).toBe(1);
      expect(badValue.stderr).not.toContain("Traceback");

      const help = publish(["--help"]);
      expect(help.status, `publish --help: ${help.stderr}`).toBe(0);
      expect(help.stdout).toContain("usage:");
      expect(help.stderr, "help writes nothing to stderr").toBe("");
    });
  });
});

/* ------------------------------------------------------------------ */
/* The timer backstop                                                  */
/* ------------------------------------------------------------------ */

describe("ratings timer units", () => {
  it("DR-40 the service runs publish and the timer is daily and persistent", async () => {
    await check("DR-40 systemd units", () => {
      const servicePath = join(SYSTEMD, "lending-desk-ratings.service");
      const timerPath = join(SYSTEMD, "lending-desk-ratings.timer");
      expect(existsSync(servicePath), "service file exists").toBe(true);
      expect(existsSync(timerPath), "timer file exists").toBe(true);
      const service = readFileSync(servicePath, "utf8");
      expect(service).toMatch(/^\[Unit\]$/m);
      expect(service).toMatch(/^\[Service\]$/m);
      expect(service).toMatch(/^Type=oneshot$/m);
      expect(service).toMatch(/^ExecStart=.*python3 .*\/harness\/duel_ratings\.py publish\b/m);
      expect(service, "the unit uses this repo path as the daily unit does").toContain("%h/Desktop/lending-desk-bench");
      const timer = readFileSync(timerPath, "utf8");
      expect(timer).toMatch(/^\[Timer\]$/m);
      expect(timer).toMatch(/^OnCalendar=daily$/m);
      expect(timer).toMatch(/^Persistent=true$/m);
      expect(timer).toMatch(/^Unit=lending-desk-ratings\.service$/m);
      expect(timer).toMatch(/^WantedBy=timers\.target$/m);
    });
  });
});
