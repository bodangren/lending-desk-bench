/**
 * Corpus sweep summarizer and diagnostic overlay driver (spec FR-4, FR-5).
 *
 * The exported functions are pure: they read synthetic records only, call
 * deriveScoreMetrics for new completion, and never copy its formula. The CLI
 * grades each corpus run through the existing run.sh overlay path and prints
 * the labeled lines of test strategy section 8.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CRITERIA } from "./tests/criteria.js";
import { deriveScoreMetrics } from "./score-calculation.js";
import type { DoctorReport } from "./doctor.js";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const HARNESS = resolve(ROOT, "harness");
const CLEAN_DOCTOR: DoctorReport = {
  ok: true, errors: 0, warnings: 0, byCategory: {}, byRule: {}, diagnostics: [],
};

export type SweepRun = {
  run_id: string;
  model: string;
  revision: 1 | 2;
  stored: Record<string, boolean>;
  graded: Record<string, boolean>;
  doctor?: DoctorReport;
  penalty?: number;
  contract?: number;
  sourceFiles?: readonly string[];
};

export type SweepOptions = {
  scenarioIds: readonly string[];
  frontierRunIds?: readonly string[];
};

export type SweepSummary = {
  perRun: Array<{
    run_id: string;
    model: string;
    revision: 1 | 2;
    current: { pass: number; total: number };
    scenario: { pass: number; total: number };
    newCompletion: number;
    saturated: boolean;
    saturatedAfter: boolean;
    repro: "match" | "mismatch";
    reproMismatches: string[];
    currentIds: string[];
    graded: Record<string, boolean>;
  }>;
  repro: { match: number; total: number; mismatches: string[] };
  gate: {
    saturated: number;
    saturatedAfter: number;
    levels: number;
    modelsLowered: number;
    reproRate: number;
    verdict: "pass" | "fail";
  };
  lines: string[];
  sourceHashBefore: string;
  sourceHashAfter: string;
};

/** The gate of spec FR-5: all three thresholds must hold. */
export function gateVerdict(
  levels: number,
  modelsLowered: number,
  reproRate: number,
): "pass" | "fail" {
  return levels >= 3 && modelsLowered >= 2 && reproRate >= 0.9 ? "pass" : "fail";
}

const specLetter = (id: string): string => CRITERIA[id]?.spec ?? id.split(".")[0];

/** A current criterion counts only when its `since` revision is at most the run's. */
function countedCurrent(revision: 1 | 2, scenarioIds: readonly string[]): string[] {
  const scenarios = new Set(scenarioIds);
  return Object.entries(CRITERIA)
    .filter(([id, criterion]) =>
      !scenarios.has(id)
      && criterion.axis !== "adherence"
      && (criterion.since ?? 1) <= revision)
    .map(([id]) => id);
}

const fixed4 = (value: number) => value.toFixed(4);

/** Summarize synthetic or graded runs. No network, no model call, no env read. */
export function summarizeSweep(runs: readonly SweepRun[], options: SweepOptions): SweepSummary {
  const scenarioIds = options.scenarioIds;
  const sourcePaths = [...new Set(runs.flatMap((run) => [...(run.sourceFiles ?? [])]))].sort();
  const hashSources = () => createHash("sha256")
    .update(sourcePaths.map((path) => readFileSync(path, "utf8")).join(""))
    .digest("hex");
  const sourceHashBefore = hashSources();

  const perRun = runs.map((run) => {
    const currentIds = countedCurrent(run.revision, scenarioIds);
    const pass = currentIds.filter((id) => run.graded[id] === true).length;
    const newCompletion = deriveScoreMetrics(
      run.graded,
      run.doctor ?? CLEAN_DOCTOR,
      run.penalty ?? 0,
      run.contract ?? 1,
      run.revision,
    ).axes.completion;
    const reproMismatches = currentIds
      .filter((id) => (run.graded[id] === true) !== (run.stored[id] === true))
      .map((id) => `${run.run_id}:${id}`);
    const saturated = currentIds.every((id) => run.graded[id] === true);
    const scenarioPass = scenarioIds.filter((id) => run.graded[id] === true).length;
    return {
      run_id: run.run_id,
      model: run.model,
      revision: run.revision,
      current: { pass, total: currentIds.length },
      scenario: { pass: scenarioPass, total: scenarioIds.length },
      newCompletion,
      saturated,
      saturatedAfter: saturated && scenarioPass === scenarioIds.length,
      repro: (reproMismatches.length ? "mismatch" : "match") as "match" | "mismatch",
      reproMismatches,
      currentIds,
      graded: run.graded,
    };
  });

  const mismatches = perRun.flatMap((row) => row.reproMismatches);
  const repro = {
    match: perRun.filter((row) => row.repro === "match").length,
    total: perRun.length,
    mismatches,
  };
  const reproRate = repro.total ? repro.match / repro.total : 0;

  const saturatedRuns = perRun.filter((row) => row.saturated);
  const levels = new Set(saturatedRuns.map((row) => fixed4(row.newCompletion))).size;
  const modelsLowered = new Set(
    saturatedRuns.filter((row) => row.newCompletion < 1).map((row) => row.model),
  ).size;
  const gate = {
    saturated: saturatedRuns.length,
    saturatedAfter: perRun.filter((row) => row.saturatedAfter).length,
    levels,
    modelsLowered,
    reproRate,
    verdict: gateVerdict(levels, modelsLowered, reproRate),
  };

  const lines: string[] = [];
  for (const row of perRun) {
    lines.push(
      `SWEEP.RUN run=${row.run_id} model=${row.model} rev=${row.revision} `
      + `current=${row.current.pass}/${row.current.total} scenario=${row.scenario.pass}/${row.scenario.total} `
      + `new_completion=${fixed4(row.newCompletion)} saturated=${row.saturated} repro=${row.repro}`,
    );
  }
  lines.push(
    `SWEEP.REPRO match=${repro.match} total=${repro.total} mismatches=${mismatches.join(",") || "none"}`,
  );
  for (const id of scenarioIds) {
    const fail = perRun.filter((row) => row.graded[id] === false).length;
    const failSaturated = saturatedRuns.filter((row) => row.graded[id] === false).length;
    lines.push(
      `SWEEP.CRITERION id=${id} fail=${fail} total=${perRun.length} `
      + `fail_saturated=${failSaturated}/${saturatedRuns.length}`,
    );
  }
  lines.push(
    `SWEEP.GATE saturated=${gate.saturated} saturated_after=${gate.saturatedAfter} `
    + `levels=${gate.levels} models_lowered=${gate.modelsLowered} `
    + `repro_rate=${fixed4(gate.reproRate)} verdict=${gate.verdict}`,
  );
  const frontierIds = options.frontierRunIds ?? [];
  const frontier = frontierIds
    .map((id) => perRun.find((row) => row.run_id === id))
    .filter((row): row is (typeof perRun)[number] => Boolean(row));
  lines.push(
    `SWEEP.FRONTIER runs=${frontier.length} `
    + `saturated_after=${frontier.filter((row) => row.saturatedAfter).length}`,
  );

  const models = [...new Set(perRun.map((row) => row.model))];
  for (const model of models) {
    const modelRuns = perRun.filter((row) => row.model === model);
    for (const domain of ["A", "B", "C", "D", "E", "F", "G", "H"]) {
      const currentOf = (row: (typeof perRun)[number]) =>
        row.currentIds.filter((id) => specLetter(id) === domain);
      const scenarioOf = (id: string) => specLetter(id) === domain;
      const cleanCurrent = modelRuns.filter((row) =>
        currentOf(row).every((id) => row.graded[id] === true));
      const cleanAfter = cleanCurrent.filter((row) =>
        scenarioIds.filter(scenarioOf).every((id) => row.graded[id] === true));
      const newFail = scenarioIds
        .filter(scenarioOf)
        .map((id) => ({ id, count: modelRuns.filter((row) => row.graded[id] === false).length }))
        .filter((entry) => entry.count > 0)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((entry) => `${entry.id}:${entry.count}`)
        .join(",") || "none";
      lines.push(
        `SWEEP.DOMAIN model=${model} domain=${domain} runs=${modelRuns.length} `
        + `clean_current=${cleanCurrent.length} clean_after=${cleanAfter.length} new_fail=${newFail}`,
      );
    }
  }

  return { perRun, repro, gate, lines, sourceHashBefore, sourceHashAfter: hashSources() };
}

/** Parse one section-8 line; throw on a missing, extra, or reordered field. */
export function checkSweepLine(line: string): { kind: string; fields: Record<string, string> } {
  const schema: Record<string, readonly string[]> = {
    RUN: ["run", "model", "rev", "current", "scenario", "new_completion", "saturated", "repro"],
    REPRO: ["match", "total", "mismatches"],
    CRITERION: ["id", "fail", "total", "fail_saturated"],
    GATE: ["saturated", "saturated_after", "levels", "models_lowered", "repro_rate", "verdict"],
    FRONTIER: ["runs", "saturated_after"],
    DOMAIN: ["model", "domain", "runs", "clean_current", "clean_after", "new_fail"],
  };
  const parts = line.split(" ");
  const prefix = parts[0] ?? "";
  if (!prefix.startsWith("SWEEP.")) throw new Error(`checkSweepLine: not a sweep line: ${line}`);
  const kind = prefix.slice("SWEEP.".length);
  const keys = schema[kind];
  if (!keys) throw new Error(`checkSweepLine: unknown kind ${kind}`);
  if (parts.length !== keys.length + 1) {
    throw new Error(`checkSweepLine: ${kind} has ${parts.length - 1} fields, expected ${keys.length}`);
  }
  const fields: Record<string, string> = {};
  for (let index = 0; index < keys.length; index += 1) {
    const part = parts[index + 1];
    const at = part.indexOf("=");
    if (at <= 0 || part.slice(0, at) !== keys[index]) {
      throw new Error(`checkSweepLine: ${kind} field ${index} is ${part}, expected ${keys[index]}=`);
    }
    fields[keys[index]] = part.slice(at + 1);
  }
  return { kind, fields };
}

/* ------------------------------------------------------------------ CLI */

type CorpusEntry = {
  run_id: string;
  model: string;
  fixture_revision?: number;
  stored_ah_failed?: string[];
  week?: string;
};

function argument(argv: string[], flag: string): string | undefined {
  const at = argv.indexOf(flag);
  return at >= 0 ? argv[at + 1] : undefined;
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

/** Current criteria that count for a revision. Scenario ids count everywhere. */
function countedCurrentIds(revision: 1 | 2, scenarioIds: readonly string[]): string[] {
  const scenarios = new Set(scenarioIds);
  return Object.entries(CRITERIA)
    .filter(([id, criterion]) =>
      !scenarios.has(id)
      && criterion.axis !== "adherence"
      && (criterion.since ?? 1) <= revision)
    .map(([id]) => id);
}

function main(): void {
  const argv = process.argv.slice(2);
  const corpusPath = resolve(argument(argv, "--corpus")
    ?? "measure/tracks/rigor_a_h/corpus.json");
  const runsRoot = resolve(argument(argv, "--runs-root") ?? "runs");
  const runner = process.env.SWEEP_RUNNER ?? "./run.sh";
  const reportRoot = resolve(ROOT, process.env.SWEEP_REPORT_DIR ?? "reports");
  const corpus = readJson(corpusPath);
  const entries = (corpus.runs ?? []) as CorpusEntry[];
  const scenarioIds = SCENARIO_IDS;
  let complete = true;

  const runs: SweepRun[] = [];
  for (const entry of entries) {
    const overlay = resolve(runsRoot, entry.run_id, "candidate");
    // A unique diagnostic id, never the corpus id. run.sh clears runs/$RUN_ID,
    // so passing the corpus id would erase the stored record under grading.
    const diagnosticId = `sweep-${entry.run_id}`;
    const revision = (entry.fixture_revision === 2 ? 2 : 1) as 1 | 2;
    if (!existsSync(overlay)) {
      console.error(`SWEEP.SKIP run=${entry.run_id} reason=missing candidate`);
      complete = false;
      continue;
    }
    // The runner lives in harness/. SWEEP_RUNNER may point to an absolute
    // test double with the same argv shape.
    const child = spawnSync(runner, ["local", "corpus-sweep", "a", diagnosticId], {
      cwd: HARNESS,
      env: { ...process.env, AGENT_SKIP: "1", OVERLAY: overlay, BENCH_TRACK: "build" },
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    if (child.status !== 0) {
      console.error(`SWEEP.SKIP run=${entry.run_id} reason=grade exit ${child.status}`);
      complete = false;
      continue;
    }
    // Read only the fresh artifact of the diagnostic id. Stale prefixed or
    // raw-id artifacts from earlier runs must never supply verdicts.
    const artifacts = resolve(ROOT, "runs", diagnosticId, "artifacts");
    const resultsPath = resolve(artifacts, "results.json");
    const scorePath = resolve(artifacts, "score.json");
    if (!existsSync(resultsPath) || !existsSync(scorePath)) {
      console.error(`SWEEP.SKIP run=${entry.run_id} reason=missing fresh artifact`);
      complete = false;
      continue;
    }
    const results = readJson(resultsPath);
    const score = readJson(scorePath);
    // The grade must identify this exact diagnostic run. No placeholder and
    // no other run id may pass, even when the grade itself is marked valid.
    const identity = score.run_id;
    if (score.valid !== true || identity !== diagnosticId) {
      console.error(`SWEEP.SKIP run=${entry.run_id} reason=invalid or wrong-identity grade`);
      complete = false;
      continue;
    }
    const counted = [...countedCurrentIds(revision, scenarioIds), ...scenarioIds];
    const missing = counted.filter((id) => typeof results[id] !== "boolean");
    if (missing.length) {
      console.error(`SWEEP.SKIP run=${entry.run_id} reason=missing result ${missing.join(",")}`);
      complete = false;
      continue;
    }
    // Stored verdicts come from the manifest alone, never from the new grade.
    const failed = new Set(entry.stored_ah_failed ?? []);
    const stored = Object.fromEntries(Object.keys(CRITERIA).map((id) => [id, !failed.has(id)]));
    const graded: Record<string, boolean> = {};
    for (const id of Object.keys(CRITERIA)) graded[id] = results[id] === true;
    for (const id of scenarioIds) graded[id] = results[id] === true;
    runs.push({
      run_id: entry.run_id,
      model: entry.model,
      revision,
      stored,
      graded,
    });
  }

  const frontierRunIds = entries
    .filter((entry) => entry.week === "2026w43")
    .map((entry) => entry.run_id);
  const summary = summarizeSweep(runs, { scenarioIds, frontierRunIds });
  const partial = !complete || runs.length !== entries.length;
  // One verdict for stdout, gate.verdict and the saved report. A partial
  // corpus can never publish a passing gate in any of those places.
  const finalVerdict = partial ? "fail" : summary.gate.verdict;
  summary.gate.verdict = finalVerdict;
  summary.lines = summary.lines.map((line) =>
    line.startsWith("SWEEP.GATE ")
      ? line.replace(/verdict=\w+/, `verdict=${finalVerdict}`)
      : line);
  for (const line of summary.lines) console.log(line);
  if (partial) {
    console.error(`SWEEP.INCOMPLETE graded=${runs.length} total=${entries.length}`);
    process.exitCode = 1;
  }
  const date = new Date().toISOString().slice(0, 10);
  mkdirSync(reportRoot, { recursive: true });
  writeFileSync(
    resolve(reportRoot, `rigor-sweep-${date}.json`),
    JSON.stringify(summary, null, 2) + "\n",
  );
}

const SCENARIO_IDS = [
  "F.return-race", "G.body-shape", "D.history-rows", "C.current-store", "E.return-retry",
] as const;

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
