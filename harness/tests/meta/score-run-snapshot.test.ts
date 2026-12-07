import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { buildScoreRecord } from "../../score";
import { GO_CATALOG_URL, pricingSha256, recostUsage, type GoPricing, type RecostInput, type TokenUsage } from "../../go-cost";
import { envWithoutTrack } from "./score-helpers";

/**
 * Phase 4 Red, score-side cases of the public Go catalog track
 * (go_catalog_20261203, test-strategy section 10.4).
 *
 * The in-process seam is `buildScoreRecord` (score.ts says meta tests should
 * import it). The `grade.sh` case follows the grade-exit fixture technique.
 * The regrade fixture runs the real `regrade-run.sh` in a temp repo with a
 * stub `grade.sh` and a stub `tsx`. No case touches the network. Every temp
 * tree sits under the repo `runs/` scratch or the OS temp and is removed in
 * `finally`.
 */

const ROOT = resolve(import.meta.dirname, "../../..");
const HARNESS = resolve(ROOT, "harness");
const FIXTURE = resolve(ROOT, "fixture");
const RUN_CATALOG_BODY = readFileSync(resolve(import.meta.dirname, "fixtures/go-catalog/run-catalog.json"), "utf8");
const FETCHED_AT = "2026-12-04T10:00:00.000Z";

// The snapshot prices deepseek-v4.1-flash at 0.15 USD per million input
// tokens. usage {input: 100000} gives (100000 / 1000000) * 0.15 = 0.015 USD;
// monthly 100 gives round(100 * 0.015 / 100 * 1000) / 1000 = 0.015 percent.
const USAGE_INPUT = 100_000;
const EXPECTED_SNAPSHOT_USD = 0.015;
const EXPECTED_SNAPSHOT_PCT = 0.015;

function makeWork(prefix: string): string {
  return mkdtempSync(resolve(ROOT, "runs", prefix));
}

function fixtureCandidate(work: string): string {
  const candidate = resolve(work, "candidate");
  cpSync(FIXTURE, candidate, {
    recursive: true,
    filter: (source) => ![".git", "node_modules", ".next"].includes(basename(source)) && !source.endsWith(".tsbuildinfo"),
  });
  symlinkSync(resolve(FIXTURE, "node_modules"), resolve(candidate, "node_modules"), "dir");
  return candidate;
}

function snapshotEnvelope(rawBody: string): string {
  return `${JSON.stringify({
    url: GO_CATALOG_URL,
    fetched_at: FETCHED_AT,
    sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
    raw_body: rawBody,
  }, null, 2)}\n`;
}

type ScoreRun = {
  work: string;
  candidate: string;
  artifacts: string;
  runId: string;
  cleanup: () => void;
};

function setupScoreRun(prefix: string, opts: {
  modelRef: string;
  /** `null` writes no prior score.json at all (the unmapped rule needs no prior file). */
  priorScore?: Record<string, unknown> | null;
  withSnapshot?: boolean;
  withPriorGo?: boolean;
} = { modelRef: "reference/control-1" }): ScoreRun {
  const work = makeWork(prefix);
  const candidate = fixtureCandidate(work);
  const artifacts = resolve(work, "artifacts");
  const runId = basename(work);
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(resolve(artifacts, "gate.json"), JSON.stringify({ typecheck: false, build: false }));
  writeFileSync(resolve(artifacts, "collection.json"), JSON.stringify({ valid: true, status: "blocked_by_gate" }));
  writeFileSync(resolve(artifacts, "execution-identity.json"), JSON.stringify({ model_ref: opts.modelRef }));
  // The pi-style session transcript carries the usage the score recosts.
  writeFileSync(resolve(artifacts, "session.json"), `${JSON.stringify({
    type: "message_end",
    message: { role: "assistant", usage: { input: USAGE_INPUT, output: 0, cacheRead: 0, cacheWrite: 0 } },
  })}\n`);
  if (opts.priorScore !== null) {
    const prior: Record<string, unknown> = opts.priorScore ?? { run_id: runId, model: opts.modelRef };
    if (opts.withPriorGo && prior.go === undefined) {
      prior.go = { model_id: "mimo-v2.5", pricing_sha256: "prior-hash", usd: 0.42, monthly_usage_usd: 60, monthly_pct: 0.7, unmapped: false, rate: "off-peak" };
    }
    writeFileSync(resolve(artifacts, "score.json"), `${JSON.stringify(prior, null, 2)}\n`);
  }
  if (opts.withSnapshot) {
    writeFileSync(resolve(artifacts, "go-catalog-2026-12-04.json"), snapshotEnvelope(RUN_CATALOG_BODY));
  }
  return {
    work, candidate, artifacts, runId,
    cleanup: () => rmSync(work, { recursive: true, force: true }),
  };
}

function scoreEnv(run: ScoreRun): Parameters<typeof buildScoreRecord>[0] {
  return {
    candidate: run.candidate,
    artifacts: run.artifacts,
    runId: run.runId,
    arm: "b",
  } as Parameters<typeof buildScoreRecord>[0];
}

describe("recostUsage seam", () => {
  const usage: TokenUsage = { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 };

  it("treats an omitted source as legacy", () => {
    const loaded = { pricing: JSON.parse(readFileSync(resolve(HARNESS, "go-pricing.json"), "utf8")) as GoPricing, sha256: "test" };
    const omitted = recostUsage(usage, "mimo-v2.5", loaded);
    const explicit = recostUsage(usage, "mimo-v2.5", { ...loaded, source: "legacy" });
    expect(omitted).toStrictEqual(explicit);
    expect(omitted.unmapped).toBe(false);
  });

  it("prices a snapshot model from the snapshot, not from the frozen table", () => {
    // mimo-v2.5 sits in the frozen table at 0.14 USD per million input tokens;
    // the snapshot prices it at 9, so the table leaking in is observable.
    const snapshot: RecostInput = {
      source: "snapshot",
      pricing: {
        models: {
          "mimo-v2.5": {
            name: "mimo-v2.5", api: "openai-completions", high_usage: true, batch: true,
            monthly_usage_usd: 60,
            rates: { input: 9, output: 9, cacheRead: 0, cacheWrite: 0 },
            tiers: [],
          },
        },
        deepseek_rate: "off-peak",
      },
      sha256: "snap-hash-1",
    };
    const go = recostUsage(usage, "mimo-v2.5", snapshot);
    // (1000000 / 1000000) * 9 = 9; the frozen table would give 0.14.
    expect(go.usd).toBe(9);
    expect(go.pricing_sha256).toBe("snap-hash-1");
    expect(go.rate).toBe("off-peak");
  });

  it("treats the absent ids toString and constructor as absent models", () => {
    const loaded = { pricing: JSON.parse(readFileSync(resolve(HARNESS, "go-pricing.json"), "utf8")) as GoPricing, sha256: "test" };
    for (const id of ["toString", "constructor"]) {
      const go = recostUsage(usage, id, loaded);
      expect(go.unmapped).toBe(true);
      expect(go.usd).toBeNull();
    }
    const runPricing: RecostInput = { source: "snapshot", pricing: { models: {}, deepseek_rate: "off-peak" }, sha256: "h" };
    for (const id of ["toString", "constructor"]) {
      expect(recostUsage(usage, id, runPricing).unmapped).toBe(true);
    }
  });
});

describe("buildScoreRecord snapshot and legacy rules", () => {
  it("prices from the run snapshot with the snapshot hash", async () => {
    const run = setupScoreRun("score-snap-price-", { modelRef: "opencode-go/deepseek-v4.1-flash", withSnapshot: true });
    try {
      const record = await buildScoreRecord({ ...scoreEnv(run), model: "opencode-go/deepseek-v4.1-flash" } as Parameters<typeof buildScoreRecord>[0]);
      const go = record.go as { pricing_sha256: string; usd: number | null; monthly_pct: number | null; unmapped: boolean; rate: string | null };
      expect(go.unmapped).toBe(false);
      expect(go.pricing_sha256).toBe(pricingSha256(RUN_CATALOG_BODY));
      expect(go.usd).toBe(EXPECTED_SNAPSHOT_USD);
      expect(go.monthly_pct).toBe(EXPECTED_SNAPSHOT_PCT);
      expect(go.rate).toBe("off-peak");
    } finally {
      run.cleanup();
    }
  }, 120_000);

  it("carries a prior legacy go block byte for byte", async () => {
    const run = setupScoreRun("score-snap-legacy-", {
      modelRef: "reference/control-1",
      priorScore: { run_id: "prior", model: "reference/control-1" },
      withPriorGo: true,
    });
    try {
      const record = await buildScoreRecord({ ...scoreEnv(run), model: "reference/control-1" } as Parameters<typeof buildScoreRecord>[0]);
      expect(record.go).toStrictEqual({
        model_id: "mimo-v2.5",
        pricing_sha256: "prior-hash",
        usd: 0.42,
        monthly_usage_usd: 60,
        monthly_pct: 0.7,
        unmapped: false,
        rate: "off-peak",
      });
    } finally {
      run.cleanup();
    }
  }, 120_000);

  it("fails with GO_SNAPSHOT_REQUIRED for an opencode-go model_ref without a snapshot", async () => {
    const run = setupScoreRun("score-snap-required-", { modelRef: "opencode-go/beam-free" });
    try {
      await expect(
        buildScoreRecord({ ...scoreEnv(run), model: "opencode-go/beam-free" } as Parameters<typeof buildScoreRecord>[0]),
      ).rejects.toThrow(/GO_SNAPSHOT_REQUIRED/);
    } finally {
      run.cleanup();
    }
  }, 120_000);

  it("gives GO_SNAPSHOT_REQUIRED, not GO_LEGACY_COST_MISSING, when the opencode-go prior score has no go block", async () => {
    const run = setupScoreRun("score-snap-boundary-", { modelRef: "opencode-go/beam-free", priorScore: { run_id: "prior" } });
    try {
      await expect(
        buildScoreRecord({ ...scoreEnv(run), model: "opencode-go/beam-free" } as Parameters<typeof buildScoreRecord>[0]),
      ).rejects.toThrow(/GO_SNAPSHOT_REQUIRED/);
    } finally {
      run.cleanup();
    }
  }, 120_000);

  it("fails with GO_LEGACY_COST_MISSING for a prior score without a go block off the Go route", async () => {
    const run = setupScoreRun("score-legacy-missing-", { modelRef: "reference/control-1", priorScore: { run_id: "prior" } });
    try {
      await expect(
        buildScoreRecord({ ...scoreEnv(run), model: "reference/control-1" } as Parameters<typeof buildScoreRecord>[0]),
      ).rejects.toThrow(/GO_LEGACY_COST_MISSING/);
    } finally {
      run.cleanup();
    }
  }, 120_000);

  const UNMAPPED_REFS = ["reference/control-1", "oracle/fixture-1", "canary/smoke-1", "ark/model-x", "meta-fixture/local-1"] as const;

  for (const modelRef of UNMAPPED_REFS) {
    it(`gives an unmapped go block with exit zero for ${modelRef} without a snapshot or prior score`, async () => {
      // No prior score file at all: the unmapped rule applies only without one.
      const run = setupScoreRun(`score-unmapped-${modelRef.split("/")[0]}-`, { modelRef, priorScore: null });
      try {
        const record = await buildScoreRecord({ ...scoreEnv(run), model: modelRef } as Parameters<typeof buildScoreRecord>[0]);
        expect(record).toHaveProperty("go");
        expect(record.go).toStrictEqual({
          model_id: null,
          pricing_sha256: null,
          usd: null,
          monthly_usage_usd: null,
          monthly_pct: null,
          unmapped: true,
          rate: null,
        });
      } finally {
        run.cleanup();
      }
    }, 120_000);
  }
});

/** The grade.sh exit mapping: real grades through the gate-blocked fixture. */
describe("grade.sh snapshot rules", () => {
  function setupGradeRun(prefix: string, opts: { modelRef: string; snapshots?: number; prior?: boolean }): { work: string; artifacts: string; runId: string; prior: string; cleanup: () => void; candidate: string } {
    const work = makeWork(prefix);
    const candidate = fixtureCandidate(work);
    const artifacts = resolve(work, "artifacts");
    const runId = basename(work);
    mkdirSync(artifacts, { recursive: true });
    writeFileSync(resolve(artifacts, "gate.json"), JSON.stringify({ typecheck: false, build: false }));
    writeFileSync(resolve(artifacts, "collection.json"), JSON.stringify({ valid: true, status: "blocked_by_gate" }));
    writeFileSync(resolve(artifacts, "execution-identity.json"), JSON.stringify({ model_ref: opts.modelRef }));
    const prior = '{"prior": true}\n';
    if (opts.prior !== false) writeFileSync(resolve(artifacts, "score.json"), prior);
    for (let index = 0; index < (opts.snapshots ?? 0); index++) {
      writeFileSync(resolve(artifacts, `go-catalog-2026-12-0${4 + index}.json`), snapshotEnvelope(RUN_CATALOG_BODY, `2026-12-0${4 + index}T10:00:00.000Z`));
    }
    return {
      work, artifacts, runId, prior, candidate,
      cleanup: () => rmSync(work, { recursive: true, force: true }),
    };
  }

  async function grade(run: ReturnType<typeof setupGradeRun>, model: string): Promise<ReturnType<typeof spawnSync>> {
    const mod = await import("./schema4-fixtures");
    const live = mod.createCurrentAgentRuntime({ root: run.work, arm: "b", model });
    writeFileSync(resolve(run.artifacts, "provenance.json"), `${JSON.stringify(mod.currentSchema4Provenance({
      fixture: FIXTURE, candidate: run.candidate, runId: run.runId, model, arm: "b", live, artifacts: run.artifacts,
    }))}\n`);
    return spawnSync(resolve(HARNESS, "grade.sh"), [run.runId, model, "b", "0"], {
      cwd: HARNESS,
      encoding: "utf8",
      env: { ...envWithoutTrack(), ...live.environment, API_PORT: "38101", E2E_PORT: "38102", BENCH_IGNORE_LOAD: "1" },
      maxBuffer: 16 * 1024 * 1024,
    });
  }

  it("propagates GO_SNAPSHOT_REQUIRED as exit 4 and keeps the prior score bytes", async () => {
    const run = setupGradeRun("grade-snap-required-", { modelRef: "opencode-go/beam-free" });
    try {
      const result = await grade(run, "opencode-go/beam-free");
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(4);
      expect(`${result.stdout}\n${result.stderr}`).toContain("GO_SNAPSHOT_REQUIRED");
      expect(readFileSync(resolve(run.artifacts, "score.json"), "utf8"), "a scoring failure must keep the prior bytes").toBe(run.prior);
    } finally {
      run.cleanup();
    }
  }, 300_000);

  it("propagates GO_LEGACY_COST_MISSING as exit 5 for a prior score without a go block off the Go route", async () => {
    const run = setupGradeRun("grade-legacy-missing-", { modelRef: "reference/control-1" });
    try {
      const result = await grade(run, "reference/control-1");
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(5);
      expect(`${result.stdout}\n${result.stderr}`).toContain("GO_LEGACY_COST_MISSING");
      expect(readFileSync(resolve(run.artifacts, "score.json"), "utf8"), "a scoring failure must keep the prior bytes").toBe(run.prior);
    } finally {
      run.cleanup();
    }
  }, 300_000);

  it("propagates GO_SNAPSHOT_ERROR as exit 4 for two snapshot files", async () => {
    const run = setupGradeRun("grade-snap-error-", { modelRef: "opencode-go/beam-free", snapshots: 2 });
    try {
      const result = await grade(run, "opencode-go/beam-free");
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(4);
      expect(`${result.stdout}\n${result.stderr}`).toContain("GO_SNAPSHOT_ERROR");
      expect(readFileSync(resolve(run.artifacts, "score.json"), "utf8"), "a scoring failure must keep the prior bytes").toBe(run.prior);
    } finally {
      run.cleanup();
    }
  }, 300_000);

  it("writes the same document to --output as to stdout, byte for byte", async () => {
    const run = setupGradeRun("score-output-", { modelRef: "reference/control-1", prior: false });
    try {
      const output = resolve(run.work, "score-out.json");
      const result = spawnSync("npx", ["tsx", "score.ts", "--output", output], {
        cwd: HARNESS,
        encoding: "utf8",
        env: {
          ...envWithoutTrack(),
          CANDIDATE: run.candidate,
          ARTIFACTS: run.artifacts,
          RUN_ID: run.runId,
          MODEL: "reference/control-1",
          ARM: "b",
          BENCH_TRACK: "build",
        },
        timeout: 120_000,
        maxBuffer: 16 * 1024 * 1024,
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
      expect(readFileSync(output, "utf8")).toBe(result.stdout);
    } finally {
      run.cleanup();
    }
  }, 180_000);
});

/** The regrade fixture: the real regrade-run.sh with a stub grade.sh and tsx. */
describe("regrade-run.sh snapshot copy-back and restore", () => {
  const GRADE_CODES = [0, 1, 2, 4, 5] as const;

  function stageRegradeRepo(opts: { withSnapshot: boolean; priorGo: boolean }): { root: string; runId: string; artifacts: string; gradeExit: string; gradeSaw: string } {
    const root = mkdtempSync(join(tmpRoot(), "regrade-fixture-"));
    const harness = resolve(root, "harness");
    mkdirSync(resolve(harness, "node_modules", ".bin"), { recursive: true });
    copyFileSync(resolve(HARNESS, "regrade-run.sh"), resolve(harness, "regrade-run.sh"));
    writeFileSync(resolve(harness, "env.sh"), "# stub env\n");
    writeFileSync(resolve(harness, "node_modules", ".bin", "tsx"), `#!${process.execPath}
const args = process.argv.slice(2);
if (args.some((a) => a.endsWith("candidate-contract.ts"))) {
  if (args.includes("--graft")) process.exit(0);
  process.stdout.write('{"candidate_sha256":"' + "a".repeat(64) + '"}');
  process.exit(0);
}
process.exit(0);
`);
    const tsx = resolve(harness, "node_modules", ".bin", "tsx");
    chmodSync(tsx, 0o755);
    writeFileSync(resolve(harness, "grade.sh"), `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const out = path.join(root, "runs", process.argv[2], "artifacts");
const saw = [];
if (fs.existsSync(path.join(out, "score.json"))) saw.push("score.json");
for (const entry of fs.readdirSync(out)) {
  if (entry.startsWith("go-catalog-") && entry.endsWith(".json")) {
    saw.push(entry);
    // The stub plays the loader: a snapshot candidate that is not a regular
    // file fails closed, as the real loader does (GO_SNAPSHOT_ERROR, exit 4).
    if (!fs.lstatSync(path.join(out, entry)).isFile()) {
      process.stderr.write("GO_SNAPSHOT_ERROR: " + entry + " is not a regular file\\n");
      process.exit(4);
    }
  }
}
fs.writeFileSync(process.env.REGRADE_GRADE_SAW ?? "", saw.sort().join("\\n") + "\\n");
fs.writeFileSync(path.join(out, "stub-ran"), "ran\\n");
process.exit(Number(fs.readFileSync(process.env.REGRADE_GRADE_EXIT ?? "/nonexistent", "utf8").trim() || "0"));
`);
    chmodSync(resolve(harness, "grade.sh"), 0o755);
    const runId = "meta-regrade-1";    const artifacts = resolve(root, "runs", runId, "artifacts");
    mkdirSync(artifacts, { recursive: true });
    mkdirSync(resolve(root, "runs", runId, "candidate"), { recursive: true });
    writeFileSync(resolve(root, "runs", runId, "candidate", "index.ts"), "export {};\n");
    const prior: Record<string, unknown> = {
      invalid_reasons: [], agent_exit: 0, time_on_task_seconds: 1, thinking_requested: "max",
      model: "opencode-go/beam-free", arm: "b",
    };
    if (opts.priorGo) {
      prior.go = { model_id: "beam-free", pricing_sha256: "prior-hash", usd: 0, monthly_usage_usd: null, monthly_pct: null, unmapped: false, rate: "off-peak" };
    }
    writeFileSync(resolve(artifacts, "score.json"), `${JSON.stringify(prior, null, 2)}\n`);
    writeFileSync(resolve(artifacts, "provenance.json"), `${JSON.stringify({
      executor: { kind: "opencode" }, model: "opencode-go/beam-free", arm: "b", mode: "agent", fixture_revision: 1,
    })}\n`);
    writeFileSync(resolve(artifacts, "execution-identity.json"), "{}\n");
    writeFileSync(resolve(artifacts, "executor-cohort.json"), "{}\n");
    writeFileSync(resolve(artifacts, "candidate-contract.json"), JSON.stringify({ valid: true }));
    writeFileSync(resolve(artifacts, "session.json"), "session bytes\n");
    if (opts.withSnapshot) {
      writeFileSync(resolve(artifacts, "go-catalog-2026-12-04.json"), snapshotEnvelope(RUN_CATALOG_BODY));
    }
    // The decoy sits in the working directory and must never be copied.
    writeFileSync(resolve(root, "go-catalog-decoy.json"), '{"decoy": true}\n');
    const gradeExit = resolve(root, "grade-exit.txt");
    const gradeSaw = resolve(root, "grade-saw.txt");
    writeFileSync(gradeExit, "0\n");
    return { root, runId, artifacts, gradeExit, gradeSaw };
  }

  function tmpRoot(): string {
    // The regrade tree derives its root from the script location, so any
    // writable temp root works.
    return tmpdir();
  }

  function runRegrade(repo: { root: string; runId: string; gradeExit: string; gradeSaw: string }, code: number) {
    writeFileSync(repo.gradeExit, `${code}\n`);
    return spawnSync("bash", [resolve(repo.root, "harness", "regrade-run.sh"), repo.runId], {
      cwd: repo.root,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: resolve(repo.root, "home"),
        REGRADE_GRADE_EXIT: repo.gradeExit,
        REGRADE_GRADE_SAW: repo.gradeSaw,
      },
      maxBuffer: 8 * 1024 * 1024,
    });
  }

  function treeBytes(dir: string): string {
    return readdirSync(dir).sort().map((name) => `${name}:${readFileSync(resolve(dir, name), "utf8")}`).join("|");
  }

  /** Names, kinds, file bytes, and link targets of one tree, without following links. */
  function entryState(dir: string): string {
    return readdirSync(dir).sort().map((name) => {
      const p = resolve(dir, name);
      const info = lstatSync(p);
      if (info.isSymbolicLink()) return `${name}->${readlinkSync(p)}`;
      if (info.isDirectory()) return `${name}/`;
      if (!info.isFile()) return `${name}<special>`;
      try {
        return `${name}:${readFileSync(p, "utf8")}`;
      } catch {
        return `${name}<unreadable>`;
      }
    }).join("|");
  }

  const stagedRepoRoots: string[] = [];

  // The test removes each staged repo in a finally block. The hook is a backstop.
  // A read-only candidate directory blocks a plain recursive removal.
  // The walk restores write permission on directories and regular files first.
  // The walk does not follow symbolic links.
  function removeRepoTree(rootPath: string): void {
    if (existsSync(rootPath)) {
      const makeRemovable = (p: string): void => {
        const info = lstatSync(p);
        if (info.isDirectory()) {
          chmodSync(p, 0o755);
          for (const name of readdirSync(p)) makeRemovable(resolve(p, name));
        } else if (info.isFile()) {
          chmodSync(p, 0o644);
        }
      };
      try {
        makeRemovable(rootPath);
      } catch {
        // The recursive removal below reports a tree that stays in place.
      }
    }
    rmSync(rootPath, { recursive: true, force: true });
  }

  afterEach(() => {
    for (const rootPath of stagedRepoRoots.splice(0, stagedRepoRoots.length)) {
      removeRepoTree(rootPath);
    }
  });

  const INVALID_CANDIDATES: Array<[string, (artifacts: string) => void]> = [
    ["a directory", (artifacts) => mkdirSync(resolve(artifacts, "go-catalog-2026-12-04.json"))],
    ["a dangling symbolic link", (artifacts) => symlinkSync(resolve(artifacts, "missing-envelope.json"), resolve(artifacts, "go-catalog-2026-12-04.json"))],
  ];

  for (const [label, stage] of INVALID_CANDIDATES) {
    it(`fails closed with GO_SNAPSHOT_ERROR and exit 4 when a snapshot candidate is ${label} (RA-20)`, async () => {
      const repo = stageRegradeRepo({ withSnapshot: false, priorGo: false });
      try {
        stage(repo.artifacts);
        const before = entryState(repo.artifacts);
        const priorScore = readFileSync(resolve(repo.artifacts, "score.json"), "utf8");
        const result = runRegrade(repo, 0);
        expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(4);
        expect(`${result.stdout}\n${result.stderr}`).toContain("GO_SNAPSHOT_ERROR");
        expect(existsSync(resolve(repo.artifacts, "stub-ran")), "the run must not be re-graded from stale economics").toBe(false);
        expect(readFileSync(resolve(repo.artifacts, "score.json"), "utf8"), "the stored record must survive").toBe(priorScore);
        expect(entryState(repo.artifacts), "the prior artifacts must come back unchanged").toBe(before);
      } finally {
        rmSync(repo.root, { recursive: true, force: true });
      }
    }, 120_000);
  }

  // Fix round 4 (RA-20b, RA-20c): one case for each uncovered table row.
  // The cases above cover the empty directory and the dangling link.
  // The control case below covers the regular readable file.
  // Each new case stages a prior go block.
  // A dropped candidate then keeps stale economics on the legacy path.
  const ROUND4_CANDIDATES: Array<{
    label: string;
    stage: (artifacts: string) => void;
    notZero?: boolean;
    needsNonRoot?: boolean;
  }> = [
    {
      label: "a regular unreadable file (mode 000) (RA-20c)",
      notZero: true,
      needsNonRoot: true,
      stage: (artifacts) => {
        const candidate = resolve(artifacts, "go-catalog-2026-12-04.json");
        writeFileSync(candidate, snapshotEnvelope(RUN_CATALOG_BODY));
        chmodSync(candidate, 0o000);
      },
    },
    {
      label: "a non-empty directory (RA-20b)",
      stage: (artifacts) => {
        const candidate = resolve(artifacts, "go-catalog-2026-12-04.json");
        mkdirSync(candidate);
        writeFileSync(resolve(candidate, "entry.txt"), "entry bytes\n");
      },
    },
    {
      label: "a non-empty directory with mode 0555 (RA-20b)",
      stage: (artifacts) => {
        const candidate = resolve(artifacts, "go-catalog-2026-12-04.json");
        mkdirSync(candidate);
        writeFileSync(resolve(candidate, "entry.txt"), "entry bytes\n");
        chmodSync(candidate, 0o555);
      },
    },
    {
      label: "a symlink to a regular file",
      stage: (artifacts) => {
        const target = resolve(artifacts, "snapshot-target.json");
        writeFileSync(target, snapshotEnvelope(RUN_CATALOG_BODY));
        symlinkSync(target, resolve(artifacts, "go-catalog-2026-12-04.json"));
      },
    },
    {
      label: "a symlink to a directory",
      stage: (artifacts) => {
        const target = resolve(artifacts, "snapshot-target-dir");
        mkdirSync(target);
        writeFileSync(resolve(target, "entry.txt"), "entry bytes\n");
        symlinkSync(target, resolve(artifacts, "go-catalog-2026-12-04.json"), "dir");
      },
    },
    {
      label: "a FIFO",
      stage: (artifacts) => {
        const candidate = resolve(artifacts, "go-catalog-2026-12-04.json");
        const made = spawnSync("mkfifo", [candidate], { encoding: "utf8" });
        expect(made.status, `${made.stdout}\n${made.stderr}`).toBe(0);
        expect(lstatSync(candidate).isFIFO(), "the stage must create a FIFO").toBe(true);
      },
    },
  ];

  for (const candidate of ROUND4_CANDIDATES) {
    it.skipIf(candidate.needsNonRoot === true && process.getuid?.() === 0)(
      `fails closed with GO_SNAPSHOT_ERROR and exit 4 when a snapshot candidate is ${candidate.label}`,
      () => {
        const repo = stageRegradeRepo({ withSnapshot: false, priorGo: true });
        stagedRepoRoots.push(repo.root);
        try {
          candidate.stage(repo.artifacts);
          const before = entryState(repo.artifacts);
          const priorScore = readFileSync(resolve(repo.artifacts, "score.json"), "utf8");
          const result = runRegrade(repo, 0);
          const output = `${result.stdout}\n${result.stderr}`;
          expect(result.status, output).toBe(4);
          if (candidate.notZero) expect(result.status, output).not.toBe(0);
          expect(output).toContain("GO_SNAPSHOT_ERROR");
          expect(existsSync(resolve(repo.artifacts, "stub-ran")), "the run must not be re-graded from stale economics").toBe(false);
          expect(existsSync(resolve(repo.artifacts, "score.json")), "the prior score must return at the original path").toBe(true);
          expect(readFileSync(resolve(repo.artifacts, "score.json"), "utf8"), "the stored record must survive").toBe(priorScore);
          expect(
            readdirSync(repo.artifacts).some((name) => name.startsWith("artifacts.prev-")),
            "no previous artifacts directory may stay nested inside artifacts",
          ).toBe(false);
          expect(entryState(repo.artifacts), "the prior artifacts must come back unchanged").toBe(before);
        } finally {
          removeRepoTree(repo.root);
        }
      },
      120_000,
    );
  }

  it("copies score.json and every go-catalog-*.json forward and never the decoy", async () => {
    const repo = stageRegradeRepo({ withSnapshot: true, priorGo: true });
    try {
      const result = runRegrade(repo, 0);
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
      const saw = readFileSync(repo.gradeSaw, "utf8").split("\n").filter(Boolean).sort();
      expect(saw).toEqual(["go-catalog-2026-12-04.json", "score.json"]);
      expect(existsSync(resolve(repo.artifacts, "go-catalog-2026-12-04.json"))).toBe(true);
      expect(existsSync(resolve(repo.artifacts, "score.json"))).toBe(true);
      expect(existsSync(resolve(repo.artifacts, "go-catalog-decoy.json")), "the decoy must not be copied").toBe(false);
    } finally {
      rmSync(repo.root, { recursive: true, force: true });
    }
  }, 120_000);

  it("writes no go-catalog file when the prior artifacts hold no snapshot", async () => {
    const repo = stageRegradeRepo({ withSnapshot: false, priorGo: true });
    try {
      const result = runRegrade(repo, 0);
      expect(result.status).toBe(0);
      expect(readFileSync(repo.gradeSaw, "utf8")).not.toMatch(/go-catalog-/);
      expect(readdirSync(repo.artifacts).some((name) => name.startsWith("go-catalog-"))).toBe(false);
    } finally {
      rmSync(repo.root, { recursive: true, force: true });
    }
  }, 120_000);

  it("restores the prior artifacts for grade exit 2 and preserves the exit code", async () => {
    const repo = stageRegradeRepo({ withSnapshot: true, priorGo: true });
    try {
      const before = treeBytes(repo.artifacts);
      const result = runRegrade(repo, 2);
      expect(result.status, `stderr: ${result.stderr}`).toBe(2);
      expect(treeBytes(repo.artifacts)).toBe(before);
    } finally {
      rmSync(repo.root, { recursive: true, force: true });
    }
  }, 120_000);

  it("restores the prior artifacts for grade exit 5 and preserves the exit code", async () => {
    const repo = stageRegradeRepo({ withSnapshot: false, priorGo: false });
    try {
      const before = treeBytes(repo.artifacts);
      const result = runRegrade(repo, 5);
      expect(result.status, `stderr: ${result.stderr}`).toBe(5);
      expect(treeBytes(repo.artifacts), "the prior artifacts must come back on exit 5").toBe(before);
    } finally {
      rmSync(repo.root, { recursive: true, force: true });
    }
  }, 120_000);

  it("restores the prior artifacts for grade exit 4", async () => {
    const repo = stageRegradeRepo({ withSnapshot: true, priorGo: true });
    try {
      const before = treeBytes(repo.artifacts);
      const result = runRegrade(repo, 4);
      expect(result.status).toBe(4);
      expect(treeBytes(repo.artifacts)).toBe(before);
    } finally {
      rmSync(repo.root, { recursive: true, force: true });
    }
  }, 120_000);

  it("keeps the new artifacts on grade exit 1 and returns 1", async () => {
    const repo = stageRegradeRepo({ withSnapshot: true, priorGo: true });
    try {
      const result = runRegrade(repo, 1);
      expect(result.status).toBe(1);
      expect(existsSync(resolve(repo.artifacts, "stub-ran")), "exit 1 keeps the new artifacts").toBe(true);
    } finally {
      rmSync(repo.root, { recursive: true, force: true });
    }
  }, 120_000);

  it("keeps the new artifacts on grade exit 0", async () => {
    const repo = stageRegradeRepo({ withSnapshot: true, priorGo: true });
    try {
      const result = runRegrade(repo, 0);
      expect(result.status).toBe(0);
      expect(existsSync(resolve(repo.artifacts, "stub-ran"))).toBe(true);
    } finally {
      rmSync(repo.root, { recursive: true, force: true });
    }
  }, 120_000);
});

/** recost.sh: a legacy score keeps its go block and the script exits zero. */
describe("recost.sh legacy skip", () => {
  it("keeps a legacy go block byte for byte and logs the skip", async () => {
    const work = makeWork("recost-legacy-");
    try {
      const artifacts = resolve(work, "artifacts");
      mkdirSync(artifacts, { recursive: true });
      const priorGo = { model_id: "mimo-v2.5", pricing_sha256: "prior-hash", usd: 0.42, monthly_usage_usd: 60, monthly_pct: 0.7, unmapped: false, rate: "off-peak" };
      const prior = `${JSON.stringify({ run_id: "legacy", go: priorGo, usage: { input: 1_000_000 } }, null, 2)}\n`;
      const scorePath = resolve(artifacts, "score.json");
      writeFileSync(scorePath, prior);
      const result = spawnSync("bash", [resolve(HARNESS, "recost.sh"), scorePath], {
        cwd: HARNESS, encoding: "utf8", env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: work },
        timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
      expect(readFileSync(scorePath, "utf8"), "a legacy score must keep its go block").toBe(prior);
      expect(`${result.stdout}\n${result.stderr}`).toMatch(/legacy skip/i);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }, 120_000);
});
