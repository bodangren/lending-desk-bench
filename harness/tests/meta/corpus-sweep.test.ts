import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CRITERIA } from "../criteria";
import { deriveScoreMetrics } from "../../score-calculation";
import type { DoctorReport } from "../../doctor";
import {
  checkSweepLine,
  gateVerdict,
  summarizeSweep,
  type SweepRun,
} from "../../corpus-sweep";

/**
 * Sweep meta test of track rigor_a_h (spec FR-4 and FR-5, test strategy
 * section 3.2). It runs the summarizer of `harness/corpus-sweep.ts` on
 * synthetic records only; it never grades a candidate.
 *
 * Contract for Green (`harness/corpus-sweep.ts` must export these):
 *
 * - `SweepRun`: `{ run_id, model, revision: 1 | 2, stored, graded,
 *   doctor?, penalty?, contract?, sourceFiles? }`. `stored` holds the stored
 *   record's current-criterion verdicts; `graded` holds the sweep grade
 *   (current plus scenario criteria). `doctor` defaults to a clean report,
 *   `penalty` to 0, `contract` to 1.
 * - `summarizeSweep(runs, { scenarioIds, frontierRunIds? })`: per-run current
 *   `pass/total` over the criteria that count for the run's revision
 *   (scenario ids have no `since`, so they count for every revision);
 *   `newCompletion` is the completion axis of `deriveScoreMetrics` with the
 *   run's revision; `saturated` is true when the graded run passes every
 *   counted current criterion; `repro` compares graded against stored
 *   current verdicts; gate and domain lines follow test strategy section 8.
 *   Rates print with 4 decimals, booleans lowercase. `sourceHashBefore`
 *   hashes every `sourceFiles` entry at entry, `sourceHashAfter` at exit.
 * - `gateVerdict(levels, modelsLowered, reproRate)`: `pass` only when
 *   `levels >= 3`, `modelsLowered >= 2`, and `reproRate >= 0.9`.
 * - `checkSweepLine(line)`: parses one section-8 line and throws on a
 *   missing, extra, or reordered field.
 */

const FIXTURES = resolve(import.meta.dirname, "fixtures/corpus-sweep");

/** Scenario inventory, kept in sync with scenario-criteria.test.ts. */
const SCENARIO_IDS = ["F.return-race", "G.body-shape", "D.history-rows", "C.current-store", "E.return-retry"];

const CLEAN_DOCTOR: DoctorReport = { ok: true, errors: 0, warnings: 0, byCategory: {}, byRule: {}, diagnostics: [] };

type FixtureRun = {
  run_id: string;
  model: string;
  revision: 1 | 2;
  storedFails: readonly string[];
  gradedFails: readonly string[];
  scenarioFails: readonly string[];
};

function loadFixture(name: string): FixtureRun[] {
  const parsed = JSON.parse(readFileSync(resolve(FIXTURES, name), "utf8")) as { runs: FixtureRun[] };
  expect(parsed.runs.length, name + " must hold at least one synthetic run").toBeGreaterThan(0);
  return parsed.runs;
}

/** Expand compact fixture verdicts against the live registry. */
function expand(run: FixtureRun, sourceFiles?: readonly string[]): SweepRun {
  const stored: Record<string, boolean> = {};
  const graded: Record<string, boolean> = {};
  for (const id of Object.keys(CRITERIA)) {
    stored[id] = !run.storedFails.includes(id);
    graded[id] = !run.gradedFails.includes(id);
  }
  for (const id of SCENARIO_IDS) graded[id] = !run.scenarioFails.includes(id);
  return { run_id: run.run_id, model: run.model, revision: run.revision, stored, graded, sourceFiles };
}

describe("corpus sweep summarizer", () => {
  it("applies the since rule to saturation", () => {
    const summary = summarizeSweep(loadFixture("since-rule.json").map((run) => expand(run)), {
      scenarioIds: SCENARIO_IDS,
    });
    const byId = new Map(summary.perRun.map((row) => [row.run_id, row]));
    const rev1 = byId.get("syn-since-rev1")!;
    const rev2 = byId.get("syn-since-rev2")!;
    expect(rev1.current.total, "revision 1 skips the two since-2 criteria").toBe(58);
    expect(rev2.current.total, "revision 2 counts all 60 current criteria").toBe(60);
    expect(rev1.saturated, "a revision 1 run that fails only E.labels is saturated").toBe(true);
    expect(rev2.saturated, "a revision 2 run that fails only E.labels is not saturated").toBe(false);
  });

  it("takes new completion from deriveScoreMetrics with the run revision", () => {
    const [run] = loadFixture("completion.json").map((candidate) => expand(candidate));
    const summary = summarizeSweep([run], { scenarioIds: SCENARIO_IDS });
    const expected = deriveScoreMetrics(run.graded, CLEAN_DOCTOR, 0, 1, run.revision).axes.completion;
    // A planted copy of the formula with the wrong revision must disagree.
    const planted = deriveScoreMetrics(run.graded, CLEAN_DOCTOR, 0, 1, run.revision === 2 ? 1 : 2).axes.completion;
    expect(summary.perRun[0].newCompletion).toBe(expected);
    expect(summary.perRun[0].newCompletion).not.toBe(planted);
  });

  it("counts gate levels and lowered models", () => {
    const levels = summarizeSweep(loadFixture("gate-levels.json").map((run) => expand(run)), {
      scenarioIds: SCENARIO_IDS,
    });
    expect(levels.gate.levels, "0, 1, and 2 scenario failures give 3 distinct completions").toBe(3);
    expect(levels.gate.modelsLowered, "two models hold a lowered saturated run").toBe(2);
    const lowered = summarizeSweep(loadFixture("gate-lowered.json").map((run) => expand(run)), {
      scenarioIds: SCENARIO_IDS,
    });
    expect(lowered.gate.modelsLowered, "one model with lowered runs counts once").toBe(1);
  });

  it("judges the gate verdict on all three thresholds", () => {
    expect(gateVerdict(3, 2, 0.9)).toBe("pass");
    expect(gateVerdict(2, 2, 0.9), "one fewer level fails").toBe("fail");
    expect(gateVerdict(3, 1, 0.9), "one fewer lowered model fails").toBe("fail");
    expect(gateVerdict(3, 2, 0.8999), "one step less repro rate fails").toBe("fail");
  });

  it("reports a stored-record mismatch by run and criterion", () => {
    const summary = summarizeSweep(loadFixture("repro.json").map((run) => expand(run)), {
      scenarioIds: SCENARIO_IDS,
    });
    expect(summary.perRun[0].repro).toBe("mismatch");
    expect(summary.repro.match).toBe(0);
    expect(summary.repro.total).toBe(1);
    expect(summary.repro.mismatches).toEqual(["syn-repro-r1:G.400"]);
  });

  it("prints only section-8 grammar and rejects broken lines", () => {
    const summary = summarizeSweep(loadFixture("gate-levels.json").map((run) => expand(run)), {
      scenarioIds: SCENARIO_IDS,
      frontierRunIds: ["syn-levels-a1", "syn-levels-a2", "syn-levels-b1"],
    });
    const kinds = summary.lines.map((line) => checkSweepLine(line).kind);
    expect(kinds[0]).toBe("RUN");
    expect(kinds).toContain("REPRO");
    expect(kinds).toContain("CRITERION");
    expect(kinds).toContain("GATE");
    expect(kinds).toContain("FRONTIER");
    expect(kinds).toContain("DOMAIN");
    const [runLine] = summary.lines;
    const fields = runLine.split(" ").slice(1);
    expect(() => checkSweepLine(["SWEEP.RUN", ...fields.slice(1)].join(" ")), "a missing field is rejected").toThrow();
    expect(() => checkSweepLine(runLine + " extra=1"), "an extra field is rejected").toThrow();
    expect(() => checkSweepLine(["SWEEP.RUN", ...[...fields].reverse()].join(" ")), "reordered fields are rejected").toThrow();
  });

  it("leaves the synthetic corpus files byte-identical", () => {
    const paths = ["since-rule.json", "completion.json", "domain.json"].map((name) => resolve(FIXTURES, name));
    const runs = loadFixture("domain.json").map((run) => expand(run, paths));
    const summary = summarizeSweep(runs, { scenarioIds: SCENARIO_IDS });
    expect(summary.sourceHashBefore).toBe(summary.sourceHashAfter);
    const expected = createHash("sha256")
      .update([...paths].sort().map((path) => readFileSync(path, "utf8")).join(""))
      .digest("hex");
    expect(summary.sourceHashBefore, "the hash covers the synthetic corpus files").toBe(expected);
  });

  it("ignores the caller track environment", () => {
    const runs = loadFixture("completion.json").map((run) => expand(run));
    const saved = process.env.BENCH_TRACK;
    delete process.env.BENCH_TRACK;
    const plain = summarizeSweep(runs, { scenarioIds: SCENARIO_IDS }).lines;
    process.env.BENCH_TRACK = "change";
    let changed: string[];
    try {
      changed = summarizeSweep(runs, { scenarioIds: SCENARIO_IDS }).lines;
    } finally {
      if (saved === undefined) delete process.env.BENCH_TRACK;
      else process.env.BENCH_TRACK = saved;
    }
    expect(changed!).toEqual(plain);
  });

  it("prints one domain line per model and domain with scenario failures", () => {
    const summary = summarizeSweep(loadFixture("domain.json").map((run) => expand(run)), {
      scenarioIds: SCENARIO_IDS,
    });
    const domains = summary.lines.filter((line) => line.startsWith("SWEEP.DOMAIN "));
    expect(domains).toHaveLength(16);
    expect(domains).toContain("SWEEP.DOMAIN model=X domain=F runs=2 clean_current=2 clean_after=1 new_fail=F.return-race:1");
    const lineA = domains.find((line) => line.includes("model=X domain=A "))!;
    expect(lineA).toContain("new_fail=none");
    const cleanAfter = Number(lineA.split(" ").find((field) => field.startsWith("clean_after="))!.split("=")[1]);
    const cleanCurrent = Number(lineA.split(" ").find((field) => field.startsWith("clean_current="))!.split("=")[1]);
    expect(cleanAfter, "a clean domain keeps every clean run").toBe(cleanCurrent);
    const lineYE = domains.find((line) => line.includes("model=Y domain=E "))!;
    expect(lineYE).toContain("runs=2 clean_current=2");
  });
});
