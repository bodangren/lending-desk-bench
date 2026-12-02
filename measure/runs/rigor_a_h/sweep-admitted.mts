/**
 * Task 4.3: recompute the sweep summary for the admitted set from the stored
 * full-set sweep report, without regrading. corpus-sweep.ts exports the pure
 * summarizer summarizeSweep, so the admitted subset needs no new grade.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const RIGOR = "/home/daniebo/Desktop/lending-desk-bench-rigor";

type CorpusEntry = {
  run_id: string;
  model: string;
  fixture_revision?: number;
  stored_ah_failed?: string[];
  predicted_new_failures?: string[];
  week?: string;
};

const corpus = JSON.parse(
  readFileSync(resolve(RIGOR, "measure/tracks/rigor_a_h/corpus.json"), "utf8"),
) as { runs: CorpusEntry[] };
const report = JSON.parse(
  readFileSync(resolve(RIGOR, "measure/runs/rigor_a_h/sweep-report/rigor-sweep-2026-12-02.json"), "utf8"),
) as {
  perRun: Array<{
    run_id: string;
    model: string;
    revision: 1 | 2;
    graded: Record<string, boolean>;
  }>;
};

const ADMITTED = ["F.return-race", "G.body-shape", "E.return-retry"] as const;

const { summarizeSweep } = await import(
  "/home/daniebo/Desktop/lending-desk-bench-rigor/harness/corpus-sweep.ts"
) as typeof import("/home/daniebo/Desktop/lending-desk-bench-rigor/harness/corpus-sweep.ts");
const { CRITERIA } = await import(
  "/home/daniebo/Desktop/lending-desk-bench-rigor/harness/tests/criteria.ts"
) as typeof import("/home/daniebo/Desktop/lending-desk-bench-rigor/harness/tests/criteria.ts");

const byId = new Map(corpus.runs.map((entry) => [entry.run_id, entry]));
const runs = report.perRun.map((row) => {
  const entry = byId.get(row.run_id);
  if (!entry) throw new Error(`corpus entry missing for ${row.run_id}`);
  const failed = new Set(entry.stored_ah_failed ?? []);
  const stored = Object.fromEntries(Object.keys(CRITERIA).map((id) => [id, !failed.has(id)]));
  return {
    run_id: row.run_id,
    model: row.model,
    revision: (entry.fixture_revision === 2 ? 2 : 1) as 1 | 2,
    stored,
    graded: row.graded,
  };
});
const frontierRunIds = corpus.runs.filter((entry) => entry.week === "2026w43").map((entry) => entry.run_id);

const summary = summarizeSweep(runs, { scenarioIds: [...ADMITTED], frontierRunIds });

for (const line of summary.lines) console.log(line);
console.log(`ADMITTED_SCENARIO ids=${ADMITTED.join(",")}`);

// Each predicted_new_failures entry of corpus.json, confirmed or refuted.
for (const entry of corpus.runs) {
  const predicted = entry.predicted_new_failures ?? [];
  if (!predicted.length) continue;
  const graded = report.perRun.find((row) => row.run_id === entry.run_id)?.graded ?? {};
  for (const id of predicted) {
    const failed = graded[id] === false;
    console.log(`PREDICT run=${entry.run_id} id=${id} ${failed ? "confirmed" : "refuted"}`);
  }
}

const outDir = resolve(RIGOR, "measure/runs/rigor_a_h/sweep-report");
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, "rigor-sweep-admitted-2026-12-02.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(`REPORT_WRITTEN rows=${summary.perRun.length}`);
