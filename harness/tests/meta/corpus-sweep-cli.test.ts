import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CRITERIA } from "../criteria";

/**
 * CLI integration cases of Review A (RA-4, RA-5) for
 * `harness/corpus-sweep.ts`. Each case drives the real CLI as a child
 * process with a fake manifest, a fake runs root with candidate overlays, and
 * a fake runner (a temp shell script; no real grade). The fake runner is
 * injected through the `SWEEP_RUNNER` environment variable: an absolute path
 * to an executable the CLI runs from the harness directory with the same
 * arguments the overlay path uses. Each case names its finding and fails
 * until Green fixes the CLI.
 */

const HARNESS = resolve(import.meta.dirname, "../..");
const ROOT = resolve(HARNESS, "..");
const CLI = resolve(HARNESS, "corpus-sweep.ts");
const TAG = `cli-${process.pid.toString(36)}-${Date.now().toString(36)}`;

/** The five scenario ids, kept in sync with corpus-sweep.ts and the meta tests. */
const SCENARIO_IDS = ["F.return-race", "G.body-shape", "D.history-rows", "C.current-store", "E.return-retry"];

type ManifestEntry = {
  run_id: string;
  model: string;
  fixture_revision: 2;
  stored_ah_failed: string[];
  week?: string;
};

function allPassResults(fail: readonly string[] = [], omit: readonly string[] = []): string {
  const results: Record<string, boolean> = {};
  for (const id of Object.keys(CRITERIA)) {
    if (omit.includes(id)) continue;
    results[id] = !fail.includes(id);
  }
  for (const id of SCENARIO_IDS) results[id] = true;
  return JSON.stringify(results);
}

function writeManifest(entries: ManifestEntry[]): string {
  const dir = mkdtempSync(join(tmpdir(), `${TAG}-manifest-`));
  const path = join(dir, "corpus.json");
  writeFileSync(path, JSON.stringify({ runs: entries }));
  return path;
}

function writeRunsRoot(runIds: readonly string[]): string {
  const dir = mkdtempSync(join(tmpdir(), `${TAG}-runs-`));
  for (const id of runIds) mkdirSync(join(dir, id, "candidate"), { recursive: true });
  return dir;
}

function writeFakeRunner(cases: Array<{ id: string; canned: string; exitCode: number }>): { script: string; marker: string } {
  const dir = mkdtempSync(join(tmpdir(), `${TAG}-runner-`));
  const marker = join(dir, "marker.txt");
  const script = join(dir, "fake-run.sh");
  const branches = cases
    .map(({ id, canned, exitCode }) => {
      const artifacts = join(ROOT, "runs", `sweep-${id}`, "artifacts");
      return (
        `    "${id}")\n      mkdir -p "${artifacts}"\n`
        + `      printf '%s' '${canned}' > "${artifacts}/results.json"\n      exit ${exitCode} ;;`
      );
    })
    .join("\n");
  writeFileSync(
    script,
    `#!/bin/sh\necho "PWD=$PWD RUN=$4" >> "${marker}"\ncase "$4" in\n${branches}\n*) exit 1 ;;\nesac\n`,
  );
  chmodSync(script, 0o755);
  return { script, marker };
}

function runCli(corpus: string, runsRoot: string, runner: string): { status: number | null; out: string } {
  const child = spawnSync("npx", ["tsx", CLI, "--corpus", corpus, "--runs-root", runsRoot], {
    cwd: HARNESS,
    env: { ...process.env, SWEEP_RUNNER: runner },
    encoding: "utf8",
    timeout: 180_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return { status: child.status, out: `${child.stdout ?? ""}\n${child.stderr ?? ""}` };
}

let reportsBefore: Set<string>;

function listReports(): Set<string> {
  try {
    return new Set(readdirSync(join(ROOT, "reports")));
  } catch {
    return new Set();
  }
}

beforeAll(() => {
  reportsBefore = listReports();
});

afterAll(() => {
  for (const entry of readdirSync(join(ROOT, "runs"))) {
    if (entry.startsWith(`sweep-${TAG}-`)) {
      rmSync(join(ROOT, "runs", entry), { recursive: true, force: true });
    }
  }
  for (const entry of listReports()) {
    if (!reportsBefore.has(entry) && /^rigor-sweep-.*\.json$/.test(entry)) {
      rmSync(join(ROOT, "reports", entry));
    }
  }
});

describe("corpus sweep CLI (RA-4, RA-5)", () => {
  it("runs the runner from the harness directory (RA-4)", () => {
    const runId = `${TAG}-run`;
    const corpus = writeManifest([{ run_id: runId, model: "x-model", fixture_revision: 2, stored_ah_failed: [] }]);
    const runsRoot = writeRunsRoot([runId]);
    const fake = writeFakeRunner([{ id: runId, canned: allPassResults(), exitCode: 0 }]);
    const { out } = runCli(corpus, runsRoot, fake.script);
    expect(out, `RA-4: the CLI must grade ${runId} through the runner instead of skipping it`).toContain(
      `SWEEP.RUN run=${runId}`,
    );
    const marker = readFileSync(fake.marker, "utf8");
    expect(marker, "RA-4: the fake runner must run from the harness directory").toContain(`PWD=${HARNESS}`);
  }, 180_000);

  it("reports a failing runner (RA-4)", () => {
    const runId = `${TAG}-fails`;
    const corpus = writeManifest([{ run_id: runId, model: "x-model", fixture_revision: 2, stored_ah_failed: [] }]);
    const runsRoot = writeRunsRoot([runId]);
    const fake = writeFakeRunner([{ id: runId, canned: allPassResults(), exitCode: 1 }]);
    const { status, out } = runCli(corpus, runsRoot, fake.script);
    expect(out, "RA-4: the CLI output must name the failed run").toContain(runId);
    expect(status, "RA-4: a failing runner must fail the CLI instead of exiting 0").not.toBe(0);
  }, 180_000);

  it("passes frontier ids from the manifest to the summary (RA-4)", () => {
    const ids = [`${TAG}-front-a`, `${TAG}-front-b`, `${TAG}-other`];
    const corpus = writeManifest([
      { run_id: ids[0], model: "x-model", fixture_revision: 2, stored_ah_failed: [], week: "2026w43" },
      { run_id: ids[1], model: "x-model", fixture_revision: 2, stored_ah_failed: [], week: "2026w43" },
      { run_id: ids[2], model: "x-model", fixture_revision: 2, stored_ah_failed: [] },
    ]);
    const runsRoot = writeRunsRoot(ids);
    const fake = writeFakeRunner(ids.map((id) => ({ id, canned: allPassResults(), exitCode: 0 })));
    const { out } = runCli(corpus, runsRoot, fake.script);
    expect(out, "RA-4: the two week-2026w43 manifest runs must reach SWEEP.FRONTIER").toContain(
      "SWEEP.FRONTIER runs=2 saturated_after=2",
    );
  }, 180_000);

  it("builds stored verdicts from the record, not the grade (RA-5)", () => {
    const idA = `${TAG}-repro-a`;
    const idB = `${TAG}-repro-b`;
    const corpus = writeManifest([
      { run_id: idA, model: "x-model", fixture_revision: 2, stored_ah_failed: [] },
      { run_id: idB, model: "x-model", fixture_revision: 2, stored_ah_failed: ["D.renders"] },
    ]);
    const runsRoot = writeRunsRoot([idA, idB]);
    const fake = writeFakeRunner([
      { id: idA, canned: allPassResults(["C.renders"]), exitCode: 0 },
      { id: idB, canned: allPassResults(), exitCode: 0 },
    ]);
    const { out } = runCli(corpus, runsRoot, fake.script);
    expect(
      out,
      "RA-5: a current criterion that passed in the record but fails in the grade must show in SWEEP.REPRO",
    ).toContain(`${idA}:C.renders`);
    expect(
      out,
      "RA-5: a current criterion that failed in the record but passes in the grade must show in SWEEP.REPRO",
    ).toContain(`${idB}:D.renders`);
  }, 180_000);

  it("treats a missing result for a counted id as an error (RA-5)", () => {
    const runId = `${TAG}-missing`;
    const corpus = writeManifest([{ run_id: runId, model: "x-model", fixture_revision: 2, stored_ah_failed: [] }]);
    const runsRoot = writeRunsRoot([runId]);
    const fake = writeFakeRunner([{ id: runId, canned: allPassResults([], ["C.renders"]), exitCode: 0 }]);
    const { status, out } = runCli(corpus, runsRoot, fake.script);
    expect(out, "RA-5: the CLI output must name the run with the missing result").toContain(runId);
    expect(status, "RA-5: a missing result for a counted id must fail the CLI instead of passing").not.toBe(0);
  }, 180_000);

  it("rejects an incomplete corpus (RA-5)", () => {
    const ids = [`${TAG}-full-a`, `${TAG}-full-b`, `${TAG}-absent`];
    const corpus = writeManifest(ids.map((run_id) => ({ run_id, model: "x-model", fixture_revision: 2, stored_ah_failed: [] as string[] })));
    const runsRoot = writeRunsRoot([ids[0], ids[1]]);
    const fake = writeFakeRunner([
      { id: ids[0], canned: allPassResults(), exitCode: 0 },
      { id: ids[1], canned: allPassResults(), exitCode: 0 },
    ]);
    const { status, out } = runCli(corpus, runsRoot, fake.script);
    expect(out, "RA-5: the CLI output must name the incomplete sweep").toContain("SWEEP.GATE");
    expect(status, "RA-5: two graded runs of a three-run manifest must fail the CLI instead of exiting 0").not.toBe(0);
  }, 180_000);
});
