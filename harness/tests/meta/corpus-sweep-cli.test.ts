import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CRITERIA } from "../criteria";

/**
 * CLI integration cases of Review A rounds 1 and 2 (RA-4, RA-5, RA-12) for
 * `harness/corpus-sweep.ts`. Each case drives the real CLI as a child
 * process with a fake manifest, a fake runs root with candidate overlays, and
 * a fake runner (a temp shell script; no real grade). The fake runner is
 * injected through the `SWEEP_RUNNER` environment variable and honors its
 * real argv: it writes only under runs/<the 4th argument>, records that
 * argument, and derives its grade identity from it. Reports go to an isolated
 * root through `SWEEP_REPORT_DIR`, never to the real reports directory. Each
 * case names its finding.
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

function allPassResults(fail: readonly string[] = [], omit: readonly string[] = [], scenarioFail: readonly string[] = []): string {
  const results: Record<string, boolean> = {};
  for (const id of Object.keys(CRITERIA)) {
    if (omit.includes(id)) continue;
    results[id] = !fail.includes(id);
  }
  for (const id of SCENARIO_IDS) {
    if (omit.includes(id)) continue;
    results[id] = !scenarioFail.includes(id);
  }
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

type FakeCase = {
  id: string;
  results: string;
  exitCode: number;
  /** Literal score.json; default is valid with the run identity of the 4th argument. */
  score?: string;
};

/**
 * A fake runner that honors its real argv. The CLI invokes it as
 * `runner local corpus-sweep a <run id>`. It writes results.json and
 * score.json only under runs/<the 4th argument> and records that argument in
 * the marker. Branches match the raw corpus id and the sweep-prefixed
 * diagnostic id, so the same double works before and after the RA-4 fix.
 */
function writeFakeRunner(cases: FakeCase[]): { script: string; marker: string } {
  const dir = mkdtempSync(join(tmpdir(), `${TAG}-runner-`));
  const marker = join(dir, "marker.txt");
  const script = join(dir, "fake-run.sh");
  const artRoot = join(ROOT, "runs");
  const branches = cases
    .map(({ id, results, exitCode, score }) => {
      // The default identity is the exact diagnostic id the runner received:
      // $ID expands at runtime inside double quotes. A caller-supplied score
      // stays single-quoted, so a literal "$4" placeholder reaches the file
      // unchanged and must be rejected. A results payload never holds $.
      const scoreLine = score === undefined
        ? `      ID="$4"\n      printf '%s' "{\\"valid\\":true,\\"run_id\\":\\"$ID\\"}" > "$D/score.json"\n`
        : `      printf '%s' '${score}' > "$D/score.json"\n`;
      return (
        `    "${id}"|"sweep-${id}")\n      D="${artRoot}/$4/artifacts"\n      mkdir -p "$D"\n`
        + `      printf '%s' '${results}' > "$D/results.json"\n`
        + scoreLine
        + `      exit ${exitCode} ;;`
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

function runCli(
  corpus: string,
  runsRoot: string,
  runner: string,
  reportDir: string,
): { status: number | null; out: string } {
  const child = spawnSync("npx", ["tsx", CLI, "--corpus", corpus, "--runs-root", runsRoot], {
    cwd: HARNESS,
    env: { ...process.env, SWEEP_RUNNER: runner, SWEEP_REPORT_DIR: reportDir },
    encoding: "utf8",
    timeout: 180_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return { status: child.status, out: `${child.stdout ?? ""}\n${child.stderr ?? ""}` };
}

function isolatedReportDir(): string {
  return mkdtempSync(join(tmpdir(), `${TAG}-reports-`));
}

/** Byte hash of every file under a directory, in sorted path order. */
function hashTree(dir: string): string {
  const files: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current).sort()) {
      const path = join(current, entry);
      if (statSync(path).isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(dir);
  const hash = createHash("sha256");
  for (const path of files) {
    hash.update(path.slice(dir.length));
    hash.update(readFileSync(path));
  }
  return hash.digest("hex");
}

function seedArtifact(runDir: string, results: string): void {
  const dir = join(ROOT, "runs", runDir, "artifacts");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "results.json"), results);
}

function listReports(): Set<string> {
  try {
    return new Set(readdirSync(join(ROOT, "reports")));
  } catch {
    return new Set();
  }
}

let reportsBeforeFile: Set<string>;

beforeAll(() => {
  reportsBeforeFile = listReports();
});

afterAll(() => {
  for (const entry of readdirSync(join(ROOT, "runs"))) {
    if (entry.includes(TAG)) {
      rmSync(join(ROOT, "runs", entry), { recursive: true, force: true });
    }
  }
  for (const entry of listReports()) {
    if (!reportsBeforeFile.has(entry) && /^rigor-sweep-.*\.json$/.test(entry)) {
      rmSync(join(ROOT, "reports", entry));
    }
  }
});

describe("corpus sweep CLI (RA-4, RA-5, RA-12)", () => {
  it("runs the runner from the harness directory (RA-4)", () => {
    const runId = `${TAG}-run`;
    const corpus = writeManifest([{ run_id: runId, model: "x-model", fixture_revision: 2, stored_ah_failed: [] }]);
    const runsRoot = writeRunsRoot([runId]);
    const fake = writeFakeRunner([{ id: runId, results: allPassResults(), exitCode: 0 }]);
    const { out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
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
    const fake = writeFakeRunner([{ id: runId, results: allPassResults(), exitCode: 1 }]);
    const { status, out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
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
    const fake = writeFakeRunner(ids.map((id) => ({ id, results: allPassResults(), exitCode: 0 })));
    const { out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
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
      { id: idA, results: allPassResults(["C.renders"]), exitCode: 0 },
      { id: idB, results: allPassResults(), exitCode: 0 },
    ]);
    const { out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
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
    const fake = writeFakeRunner([{ id: runId, results: allPassResults([], ["C.renders"]), exitCode: 0 }]);
    const { status, out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
    expect(out, "RA-5: the CLI output must name the run with the missing result").toContain(runId);
    expect(status, "RA-5: a missing result for a counted id must fail the CLI instead of passing").not.toBe(0);
  }, 180_000);

  it("rejects an incomplete corpus (RA-5)", () => {
    const ids = [`${TAG}-full-a`, `${TAG}-full-b`, `${TAG}-absent`];
    const corpus = writeManifest(ids.map((run_id) => ({ run_id, model: "x-model", fixture_revision: 2, stored_ah_failed: [] as string[] })));
    const runsRoot = writeRunsRoot([ids[0], ids[1]]);
    const fake = writeFakeRunner([
      { id: ids[0], results: allPassResults(), exitCode: 0 },
      { id: ids[1], results: allPassResults(), exitCode: 0 },
    ]);
    const { status, out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
    expect(out, "RA-5: the CLI output must name the incomplete sweep").toContain("SWEEP.GATE");
    expect(status, "RA-5: two graded runs of a three-run manifest must fail the CLI instead of exiting 0").not.toBe(0);
  }, 180_000);

  it("passes a unique diagnostic run id, never the raw corpus id (RA-4)", () => {
    const runId = `${TAG}-diag`;
    const corpus = writeManifest([{ run_id: runId, model: "x-model", fixture_revision: 2, stored_ah_failed: [] }]);
    const runsRoot = writeRunsRoot([runId]);
    const fake = writeFakeRunner([{ id: runId, results: allPassResults(), exitCode: 0 }]);
    const { out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
    expect(out, "RA-4: the CLI must grade the run").toContain(`SWEEP.RUN run=${runId}`);
    const marker = readFileSync(fake.marker, "utf8");
    const fourth = marker.split("\n").map((line) => line.replace(/^PWD=\S+ RUN=/, "").trim()).find(Boolean) ?? "";
    expect(fourth, "RA-4: the fourth runner argument must be a unique diagnostic id, never the raw corpus id").not.toBe(runId);
    expect(fourth, "RA-4: the fourth runner argument must carry the sweep diagnostic prefix").toMatch(/^sweep-/);
  }, 180_000);

  it("reads only the fresh artifact of the diagnostic id (RA-4)", () => {
    const runId = `${TAG}-stale`;
    const corpus = writeManifest([{ run_id: runId, model: "x-model", fixture_revision: 2, stored_ah_failed: [] }]);
    const runsRoot = writeRunsRoot([runId]);
    seedArtifact(`sweep-${runId}`, allPassResults());
    seedArtifact(runId, allPassResults());
    const fake = writeFakeRunner([{ id: runId, results: allPassResults(["C.renders"]), exitCode: 0 }]);
    const { out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
    expect(
      out,
      "RA-4: the fresh C.renders failure must show in SWEEP.REPRO even with stale passing artifacts present",
    ).toContain(`${runId}:C.renders`);
  }, 180_000);

  it("leaves the corpus run folders unchanged (RA-4)", () => {
    const runId = `${TAG}-readonly`;
    const corpus = writeManifest([{ run_id: runId, model: "x-model", fixture_revision: 2, stored_ah_failed: [] }]);
    const runsRoot = writeRunsRoot([runId]);
    const before = hashTree(runsRoot);
    const fake = writeFakeRunner([{ id: runId, results: allPassResults(), exitCode: 0 }]);
    runCli(corpus, runsRoot, fake.script, isolatedReportDir());
    expect(hashTree(runsRoot), "RA-4: the CLI must not write to the corpus run folders").toBe(before);
  }, 180_000);

  it("treats a missing scenario result as an error (RA-5)", () => {
    const rid = `${TAG}-missingscen`;
    const corpus = writeManifest([{ run_id: rid, model: "x-model", fixture_revision: 2, stored_ah_failed: [] }]);
    const runsRoot = writeRunsRoot([rid]);
    const fake = writeFakeRunner([{ id: rid, results: allPassResults([], ["F.return-race"]), exitCode: 0 }]);
    const { status, out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
    expect(out, "RA-5: the CLI output must name the run with the missing scenario result").toContain(rid);
    expect(out, "RA-5: a missing scenario result must not grade as a passing run").not.toContain(`SWEEP.RUN run=${rid}`);
    expect(status, "RA-5: a missing scenario result must fail the CLI instead of exiting 0").not.toBe(0);
  }, 180_000);

  it("rejects a grade with the literal placeholder identity (RA-5)", () => {
    const runId = `${TAG}-placeholder`;
    const corpus = writeManifest([{ run_id: runId, model: "x-model", fixture_revision: 2, stored_ah_failed: [] }]);
    const runsRoot = writeRunsRoot([runId]);
    const fake = writeFakeRunner([{ id: runId, results: allPassResults(), exitCode: 0, score: '{"valid":true,"run_id":"$4"}' }]);
    const { status, out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
    expect(out, "RA-5: the CLI output must name the run with the placeholder identity").toContain(runId);
    expect(out, "RA-5: the literal placeholder $4 must not count as a sweep run").not.toContain(`SWEEP.RUN run=${runId}`);
    expect(status, "RA-5: a placeholder identity must fail the CLI instead of exiting 0").not.toBe(0);
  }, 180_000);

  it("saves one consistent verdict for a qualifying partial corpus (RA-5)", () => {
    const ids = [`${TAG}-rep-a`, `${TAG}-rep-b`, `${TAG}-rep-c`, `${TAG}-rep-absent`];
    const corpus = writeManifest(ids.map((run_id, index) => ({
      run_id,
      model: index === 1 ? "y-model" : "x-model",
      fixture_revision: 2,
      stored_ah_failed: [] as string[],
    })));
    const runsRoot = writeRunsRoot([ids[0], ids[1], ids[2]]);
    const fake = writeFakeRunner([
      { id: ids[0], results: allPassResults(), exitCode: 0 },
      { id: ids[1], results: allPassResults([], [], ["F.return-race"]), exitCode: 0 },
      { id: ids[2], results: allPassResults([], [], ["F.return-race", "G.body-shape"]), exitCode: 0 },
    ]);
    const reportDir = isolatedReportDir();
    const { status, out } = runCli(corpus, runsRoot, fake.script, reportDir);
    expect(status, "RA-5: a partial corpus must fail the CLI instead of exiting 0").not.toBe(0);
    const gateOut = out.split("\n").filter((line) => line.startsWith("SWEEP.GATE "));
    expect(gateOut, "RA-5: stdout must print one gate line").toHaveLength(1);
    expect(gateOut[0], "RA-5: the stdout gate must report fail for a partial corpus").toMatch(/verdict=fail/);
    const saved = readdirSync(reportDir).filter((name) => /^rigor-sweep-.*\.json$/.test(name));
    expect(saved, "RA-5: the isolated root must hold the saved report").toHaveLength(1);
    const report = JSON.parse(readFileSync(join(reportDir, saved[0]), "utf8")) as {
      gate: { verdict: string };
      lines: string[];
    };
    expect(report.gate.verdict, "RA-5: the saved gate verdict must be fail").toBe("fail");
    const gateSaved = report.lines.filter((line) => line.startsWith("SWEEP.GATE "));
    expect(gateSaved.length, "RA-5: the saved lines must hold a gate line").toBeGreaterThan(0);
    for (const line of gateSaved) {
      expect(line, "RA-5: every saved gate line must report fail").toMatch(/verdict=fail/);
    }
    expect(gateOut, "RA-5: stdout and the saved report must agree on the gate line").toEqual(gateSaved);
  }, 180_000);

  it("reports a failed gate for a qualifying partial corpus (RA-5)", () => {
    // Three graded runs that pass the gate on their own (3 levels, 2 lowered
    // models, full repro), with one manifest run absent.
    // Three graded runs that pass the gate on their own (3 levels, 2 lowered
    // models, full repro), with one manifest run absent.
    const ids = [`${TAG}-part-a`, `${TAG}-part-b`, `${TAG}-part-c`, `${TAG}-part-absent`];
    const corpus = writeManifest(ids.map((run_id, index) => ({
      run_id,
      model: index === 1 ? "y-model" : "x-model",
      fixture_revision: 2,
      stored_ah_failed: [] as string[],
    })));
    const runsRoot = writeRunsRoot([ids[0], ids[1], ids[2]]);
    const fake = writeFakeRunner([
      { id: ids[0], results: allPassResults(), exitCode: 0 },
      { id: ids[1], results: allPassResults([], [], ["F.return-race"]), exitCode: 0 },
      { id: ids[2], results: allPassResults([], [], ["F.return-race", "G.body-shape"]), exitCode: 0 },
    ]);
    const { status, out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
    expect(status, "RA-5: a partial corpus must fail the CLI instead of exiting 0").not.toBe(0);
    expect(out, "RA-5: a partial corpus must not print a passing gate").not.toMatch(/SWEEP\.GATE.*verdict=pass/);
  }, 180_000);

  it("rejects a fresh grade with valid=false (RA-5)", () => {
    const runId = `${TAG}-invalid`;
    const corpus = writeManifest([{ run_id: runId, model: "x-model", fixture_revision: 2, stored_ah_failed: [] }]);
    const runsRoot = writeRunsRoot([runId]);
    const fake = writeFakeRunner([{ id: runId, results: allPassResults(), exitCode: 0, score: '{"valid":false}' }]);
    const { status, out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
    expect(out, "RA-5: the CLI output must name the run with the invalid grade").toContain(runId);
    expect(out, "RA-5: an invalid grade must not count as a sweep run").not.toContain(`SWEEP.RUN run=${runId}`);
    expect(status, "RA-5: an invalid grade must fail the CLI instead of exiting 0").not.toBe(0);
  }, 180_000);

  it("rejects a fresh grade with the wrong run identity (RA-5)", () => {
    const runId = `${TAG}-identity`;
    const corpus = writeManifest([{ run_id: runId, model: "x-model", fixture_revision: 2, stored_ah_failed: [] }]);
    const runsRoot = writeRunsRoot([runId]);
    const fake = writeFakeRunner([{ id: runId, results: allPassResults(), exitCode: 0, score: '{"valid":true,"run_id":"sweep-someone-else"}' }]);
    const { status, out } = runCli(corpus, runsRoot, fake.script, isolatedReportDir());
    expect(out, "RA-5: the CLI output must name the run with the wrong grade identity").toContain(runId);
    expect(out, "RA-5: a grade with the wrong identity must not count as a sweep run").not.toContain(`SWEEP.RUN run=${runId}`);
    expect(status, "RA-5: a grade with the wrong identity must fail the CLI instead of exiting 0").not.toBe(0);
  }, 180_000);

  it("writes reports to the isolated root and keeps the real report (RA-12)", () => {
    const runId = `${TAG}-isolated`;
    const corpus = writeManifest([{ run_id: runId, model: "x-model", fixture_revision: 2, stored_ah_failed: [] }]);
    const runsRoot = writeRunsRoot([runId]);
    const fake = writeFakeRunner([{ id: runId, results: allPassResults(), exitCode: 0 }]);
    const realReport = join(ROOT, "reports", "rigor-sweep-2026-11-29.json");
    if (!readdirSync(join(ROOT, "reports")).includes("rigor-sweep-2026-11-29.json")) {
      writeFileSync(realReport, JSON.stringify({ preserved: true }) + "\n");
    }
    const before = readFileSync(realReport, "utf8");
    const reportDir = isolatedReportDir();
    const beforeNames = new Set(readdirSync(join(ROOT, "reports")));
    const { status, out } = runCli(corpus, runsRoot, fake.script, reportDir);
    expect(status, "RA-12: a complete isolated grade must exit 0").toBe(0);
    expect(out, "RA-12: the CLI must grade the run").toContain(`SWEEP.RUN run=${runId}`);
    expect(
      readdirSync(reportDir).filter((name) => /^rigor-sweep-.*\.json$/.test(name)),
      "RA-12: the sweep report must land in the isolated root",
    ).not.toHaveLength(0);
    expect(readFileSync(realReport, "utf8"), "RA-12: the pre-existing real report must keep its bytes").toBe(before);
    expect(
      readdirSync(join(ROOT, "reports")).filter((name) => !beforeNames.has(name)),
      "RA-12: the CLI must not add files to the real reports directory",
    ).toHaveLength(0);
  }, 180_000);
});
