import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  GoCostError,
  checkRunEligibility,
  parsePublicCatalog,
  parseServedIds,
  resolveRunGoCost,
} from "../../go-catalog";
import { GO_CATALOG_URL, fetchPublicCatalog } from "../../go-cost";
import { cliEnv, DAILY_CATALOG_BODY, readFetchLog, RUN_CATALOG_BODY, writeTempFile } from "./go-catalog-fixtures";

/**
 * Adversarial pass of the public Go catalog track (go_catalog_20261203),
 * Phase 4 "Gate runs and price each score from its run".
 *
 * The file attacks the phase targets: `checkRunEligibility`, the served-list
 * parse, `resolveRunGoCost`, the `go-catalog.ts preflight` and `public-list`
 * CLIs, `regrade-run.sh`, `recost.sh`, and `daily-pick.ts --public-catalog`.
 *
 * Rules of the pass:
 * - No test touches the network. Every spawned fetch runs through the
 *   `fetch-stub.mjs` preload. The in-process fetch cases pass their own
 *   `fetchImpl` to `fetchPublicCatalog`.
 * - Every temp tree sits under the OS temp directory and is removed in
 *   `finally`. No test writes under the real `runs/` or `reports/`.
 * - Every failure case asserts positive evidence: the exit code, the token,
 *   and the absence of a snapshot file. A case never asserts only that
 *   something is missing.
 * - Log lines are compared as whole lines, never as substrings.
 * - A test with the title prefix `ADV-DEFECT:` exposes an implementation
 *   defect.
 */

const HARNESS = resolve(import.meta.dirname, "../..");
const CATALOG = parsePublicCatalog(RUN_CATALOG_BODY);
const FETCHED_AT = "2026-12-04T10:00:00.000Z";
const SNAPSHOT_NAME = "go-catalog-2026-12-04.json";

function tempTree(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function snapshotEnvelope(rawBody: string): string {
  return `${JSON.stringify({
    url: GO_CATALOG_URL,
    fetched_at: FETCHED_AT,
    sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
    raw_body: rawBody,
  }, null, 2)}\n`;
}

function snapshotFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.startsWith("go-catalog-") && name.endsWith(".json"));
}

/** The whole output lines that start with the given prefix. */
function linesWith(output: string, prefix: string): string[] {
  return output.split("\n").filter((line) => line.startsWith(prefix));
}

/** Spawns one `npx tsx go-catalog.ts ...` call with a scrubbed environment. */
function spawnGoCli(args: string[], opts: { home: string; fetchMode?: string; fetchBody?: string; fetchLog?: string }) {
  return spawnSync("npx", ["tsx", "go-catalog.ts", ...args], {
    cwd: HARNESS,
    env: cliEnv({ home: opts.home, fetchMode: opts.fetchMode, fetchBody: opts.fetchBody, fetchLog: opts.fetchLog }),
    encoding: "utf8",
    timeout: 180_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

function spawnPick(args: string[], home: string): SpawnSyncReturns<string> {
  return spawnSync("npx", ["tsx", "daily-pick.ts", ...args], {
    cwd: HARNESS,
    env: cliEnv({ home }),
    encoding: "utf8",
    timeout: 180_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

/* --------------------------------------------------------------------------
 * The served list: hostile lines never widen the eligibility of a model.
 * ------------------------------------------------------------------------ */

const HOSTILE_SERVED_LINES = [
  "opencode-go/grok-4.7; rm -rf /",
  "opencode-go/grok 4.7",
  'opencode-go/grok"4.7',
  "opencode-go/grok`4.7`",
  "opencode-go/../etc/passwd",
  "opencode-go/GROK-4.7",
  "console-openai/grok-4.7",
  "prefix opencode-go/grok-4.7",
  "opencode-go/",
  "opencode-go",
  "",
  "   ",
].join("\n");

describe("hostile served-file lines", () => {
  it("keeps only the exact ids of the opencode-go lines", () => {
    const ids = parseServedIds(HOSTILE_SERVED_LINES);
    expect([...ids].sort()).toEqual([
      "../etc/passwd",
      "GROK-4.7",
      "grok 4.7",
      "grok\"4.7",
      "grok`4.7`",
      "grok-4.7; rm -rf /",
    ].sort());
  });

  it("never serves a model through a hostile line", () => {
    const served = parseServedIds(HOSTILE_SERVED_LINES);
    for (const id of ["beam-free", "deepseek-v4.1-flash", "grok-4.7"]) {
      const result = checkRunEligibility(id, CATALOG, served);
      expect(result.runnable, `${id} must not be runnable through a hostile served line`).toBe(false);
      expect(result.reason).not.toBeNull();
      expect(result.reason!.length).toBeGreaterThan(0);
    }
  });

  it("treats an id that differs only in case as another model", () => {
    const served = parseServedIds("opencode-go/GROK-4.7\nopencode-go/Deepseek-V4.1-Flash\n");
    expect(served.has("GROK-4.7")).toBe(true);
    expect(served.has("grok-4.7")).toBe(false);
    expect(checkRunEligibility("grok-4.7", CATALOG, served).runnable).toBe(false);
    expect(checkRunEligibility("deepseek-v4.1-flash", CATALOG, served).runnable).toBe(false);
  });

  it("tolerates a carriage return and surrounding spaces on a served line", () => {
    const served = parseServedIds("  opencode-go/grok-4.7 \r\nopencode-go/deepseek-v4.1-flash\r\n");
    expect(served.has("grok-4.7")).toBe(true);
    expect(served.has("deepseek-v4.1-flash")).toBe(true);
    expect(checkRunEligibility("grok-4.7", CATALOG, served).runnable).toBe(true);
  });

  it("treats the inherited object ids as absent models", () => {
    const served = parseServedIds("opencode-go/toString\nopencode-go/constructor\nopencode-go/__proto__\n");
    for (const id of ["toString", "constructor", "hasOwnProperty", "__proto__", "prototype", "valueOf"]) {
      const result = checkRunEligibility(id, CATALOG, served);
      expect(result.runnable, `${id} must not be runnable`).toBe(false);
      expect(result.reason).not.toBeNull();
    }
  });

  it("keeps a served line that names a model of another provider out of the set", () => {
    const served = parseServedIds("console-openai/grok-4.7\nopencode-go/grok-4.7\n");
    expect(served.has("grok-4.7")).toBe(true);
    expect(served.has("console-openai/grok-4.7")).toBe(false);
  });
});

/* --------------------------------------------------------------------------
 * The preflight CLI: a fault at every step of the run-start gate.
 * ------------------------------------------------------------------------ */

describe("go-catalog.ts preflight fault matrix", () => {
  const FAULT_BODIES: Array<[string, string, string]> = [
    ["a JSON array body", "[]", "Go catalog envelope is malformed"],
    ["a JSON null body", "null", "Go catalog envelope is malformed"],
    ["a JSON string body", '"catalog"', "Go catalog envelope is malformed"],
    ["a JSON number body", "42", "Go catalog envelope is malformed"],
    ["a data field that is not an array", '{"object":"list","data":{}}', "Go catalog envelope is malformed"],
    ["a body without a data field", '{"object":"list"}', "Go catalog envelope is malformed"],
    ["a body whose object is not list", '{"object":"catalog","data":[]}', "Go catalog envelope is malformed"],
    [
      "a body with no chat row",
      '{"object":"list","data":[{"id":"d1","type":"decision","cost":{}}]}',
      "the public catalog holds no chat model",
    ],
    [
      "a body with a repeated id",
      '{"object":"list","data":[{"id":"x","type":"chat","cost":{"text":{"input":{"price":1},"output":{"price":1}}}},'
        + '{"id":"x","type":"chat","cost":{"text":{"input":{"price":1},"output":{"price":1}}}}]}',
      "Go catalog has repeated id x",
    ],
  ];

  for (const [label, body, message] of FAULT_BODIES) {
    it(`exits 2 for ${label} and writes no snapshot`, async () => {
      const dir = tempTree("adv-preflight-body-");
      try {
        const runDir = join(dir, "artifacts");
        const served = writeTempFile(dir, "served.txt", "opencode-go/deepseek-v4.1-flash\n");
        const result = spawnGoCli(
          ["preflight", "--model", "deepseek-v4.1-flash", "--run-dir", runDir, "--served-file", served],
          { home: dir, fetchMode: "ok", fetchBody: body, fetchLog: join(dir, "fetch.log") },
        );
        expect(result.status, `${label}: ${result.stderr.slice(-300)}`).toBe(2);
        expect(linesWith(`${result.stdout}${result.stderr}`, "GO_RUN_PREFLIGHT_ERROR: "))
          .toEqual([`GO_RUN_PREFLIGHT_ERROR: ${message}`]);
        expect(snapshotFiles(runDir), "a failed preflight must not write a snapshot").toEqual([]);
        expect(existsSync(runDir), "a failed preflight must not create the run directory").toBe(false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 180_000);
  }

  it("exits 2 and keeps a snapshot-named directory in the run directory", async () => {
    const dir = tempTree("adv-preflight-dir-");
    try {
      const runDir = join(dir, "artifacts");
      mkdirSync(join(runDir, SNAPSHOT_NAME), { recursive: true });
      const served = writeTempFile(dir, "served.txt", "opencode-go/deepseek-v4.1-flash\n");
      const result = spawnGoCli(
        ["preflight", "--model", "deepseek-v4.1-flash", "--run-dir", runDir, "--served-file", served],
        { home: dir, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog: join(dir, "fetch.log") },
      );
      expect(result.status, result.stderr.slice(-300)).toBe(2);
      expect(linesWith(`${result.stdout}${result.stderr}`, "GO_RUN_PREFLIGHT_ERROR: "))
        .toEqual(["GO_RUN_PREFLIGHT_ERROR: go-catalog-2026-12-04.json is not a regular snapshot file"]);
      expect(lstatSync(join(runDir, SNAPSHOT_NAME)).isDirectory(), "the directory must survive the fault").toBe(true);
      expect(readdirSync(runDir), "the run directory must hold only the directory").toEqual([SNAPSHOT_NAME]);
      expect(lstatSync(join(runDir, SNAPSHOT_NAME)).isFile(), "no regular snapshot file may replace the directory").toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("exits 2 when the run directory is a symlink to a regular file", async () => {
    const dir = tempTree("adv-preflight-link-file-");
    try {
      const target = join(dir, "target-file");
      writeFileSync(target, "a regular file\n");
      const runDir = join(dir, "artifacts");
      symlinkSync(target, runDir);
      const served = writeTempFile(dir, "served.txt", "opencode-go/deepseek-v4.1-flash\n");
      const result = spawnGoCli(
        ["preflight", "--model", "deepseek-v4.1-flash", "--run-dir", runDir, "--served-file", served],
        { home: dir, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog: join(dir, "fetch.log") },
      );
      expect(result.status, result.stderr.slice(-300)).toBe(2);
      expect(`${result.stdout}${result.stderr}`).toContain("GO_RUN_PREFLIGHT_ERROR");
      expect(readFileSync(target, "utf8"), "the link target must keep its bytes").toBe("a regular file\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("writes one regular snapshot through a symlinked run directory", async () => {
    const dir = tempTree("adv-preflight-link-dir-");
    try {
      const target = join(dir, "target-dir");
      mkdirSync(target, { recursive: true });
      const runDir = join(dir, "artifacts");
      symlinkSync(target, runDir);
      const served = writeTempFile(dir, "served.txt", "opencode-go/deepseek-v4.1-flash\n");
      const result = spawnGoCli(
        ["preflight", "--model", "deepseek-v4.1-flash", "--run-dir", runDir, "--served-file", served],
        { home: dir, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog: join(dir, "fetch.log") },
      );
      expect(result.status, result.stderr.slice(-300)).toBe(0);
      expect(lstatSync(runDir).isSymbolicLink(), "the run directory link must stay a link").toBe(true);
      const written = readdirSync(target);
      expect(written.filter((name) => name.startsWith("go-catalog-"))).toHaveLength(1);
      expect(lstatSync(join(target, SNAPSHOT_NAME)).isFile(), "the snapshot must be a regular file").toBe(true);
      const envelope = JSON.parse(readFileSync(join(target, SNAPSHOT_NAME), "utf8")) as Record<string, unknown>;
      expect(envelope.raw_body).toBe(RUN_CATALOG_BODY);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("exits 2 when the served file is a directory", async () => {
    const dir = tempTree("adv-preflight-served-dir-");
    try {
      const servedDir = join(dir, "served-dir");
      mkdirSync(servedDir, { recursive: true });
      const result = spawnGoCli(
        ["preflight", "--model", "deepseek-v4.1-flash", "--run-dir", join(dir, "artifacts"), "--served-file", servedDir],
        { home: dir, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog: join(dir, "fetch.log") },
      );
      expect(result.status, result.stderr.slice(-300)).toBe(2);
      expect(linesWith(`${result.stdout}${result.stderr}`, "GO_RUN_PREFLIGHT_ERROR: ")).toHaveLength(1);
      expect(`${result.stdout}${result.stderr}`).toContain("cannot be read");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("exits 2 for a missing or empty run directory and served file", async () => {
    const dir = tempTree("adv-preflight-args-");
    try {
      const served = writeTempFile(dir, "served.txt", "opencode-go/deepseek-v4.1-flash\n");
      const cases: Array<[string, string[]]> = [
        ["a missing --run-dir", ["preflight", "--model", "deepseek-v4.1-flash", "--served-file", served]],
        ["an empty --run-dir", ["preflight", "--model", "deepseek-v4.1-flash", "--run-dir", "", "--served-file", served]],
        ["a missing --served-file", ["preflight", "--model", "deepseek-v4.1-flash", "--run-dir", join(dir, "a")]],
        ["an empty --served-file", ["preflight", "--model", "deepseek-v4.1-flash", "--run-dir", join(dir, "b"), "--served-file", ""]],
      ];
      for (const [label, args] of cases) {
        const result = spawnGoCli(args, { home: dir, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog: join(dir, "fetch.log") });
        expect(result.status, `${label} must exit 2: ${result.stderr.slice(-200)}`).toBe(2);
        expect(`${result.stdout}${result.stderr}`).toContain("GO_RUN_PREFLIGHT_ERROR");
      }
      expect(existsSync(join(dir, "a")), "a missing --run-dir must not create a directory").toBe(false);
      expect(existsSync(join(dir, "b")), "an empty --run-dir must not create a directory").toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("keeps a prior snapshot and fetches once with no credential when the model is not runnable", async () => {
    const dir = tempTree("adv-preflight-prior-");
    try {
      const runDir = join(dir, "artifacts");
      mkdirSync(runDir, { recursive: true });
      const prior = snapshotEnvelope(RUN_CATALOG_BODY);
      writeFileSync(join(runDir, SNAPSHOT_NAME), prior);
      const served = writeTempFile(dir, "served.txt", "opencode-go/deepseek-v4.1-flash\n");
      const fetchLog = join(dir, "fetch.log");
      const result = spawnGoCli(
        ["preflight", "--model", "grok-4.7", "--run-dir", runDir, "--served-file", served],
        { home: dir, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog },
      );
      expect(result.status, result.stderr.slice(-300)).toBe(2);
      expect(linesWith(`${result.stdout}${result.stderr}`, "GO_RUN_PREFLIGHT_ERROR: ")).toHaveLength(1);
      expect(readFileSync(join(runDir, SNAPSHOT_NAME), "utf8"), "a failed preflight must keep the prior snapshot").toBe(prior);
      const calls = readFetchLog(fetchLog);
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe(GO_CATALOG_URL);
      expect(calls[0].auth).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});

/* --------------------------------------------------------------------------
 * The public-list CLI.
 * ------------------------------------------------------------------------ */

describe("go-catalog.ts public-list boundaries", () => {
  it("exits non-zero and writes no file for a body that is not a catalog", async () => {
    const dir = tempTree("adv-public-list-");
    try {
      const output = join(dir, "out.json");
      const result = spawnGoCli(["public-list", "--output", output], {
        home: dir, fetchMode: "ok", fetchBody: '{"object":"list","data":{}}', fetchLog: join(dir, "fetch.log"),
      });
      expect(result.status, result.stderr.slice(-300)).not.toBe(0);
      expect(`${result.stdout}${result.stderr}`).toContain("public-list failed");
      expect(existsSync(output), "a failed public-list must leave no output file").toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("creates the output directory and writes the envelope with an independent hash", async () => {
    const dir = tempTree("adv-public-list-dir-");
    try {
      const output = join(dir, "reports", "go-public-catalog-2026w49.json");
      const result = spawnGoCli(["public-list", "--output", output], {
        home: dir, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog: join(dir, "fetch.log"),
      });
      expect(result.status, result.stderr.slice(-300)).toBe(0);
      const envelope = JSON.parse(readFileSync(output, "utf8")) as Record<string, unknown>;
      expect(Object.keys(envelope).sort()).toEqual(["fetched_at", "raw_body", "sha256", "url"]);
      expect(envelope.raw_body).toBe(RUN_CATALOG_BODY);
      expect(envelope.sha256).toBe(createHash("sha256").update(RUN_CATALOG_BODY, "utf8").digest("hex"));
      expect(envelope.url).toBe(GO_CATALOG_URL);
      expect(typeof envelope.fetched_at).toBe("string");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("exits non-zero and keeps the directory when the output path is a directory", async () => {
    const dir = tempTree("adv-public-list-outdir-");
    try {
      const output = join(dir, "out-dir");
      mkdirSync(output, { recursive: true });
      const result = spawnGoCli(["public-list", "--output", output], {
        home: dir, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog: join(dir, "fetch.log"),
      });
      expect(result.status, result.stderr.slice(-300)).not.toBe(0);
      expect(lstatSync(output).isDirectory(), "the output directory must survive the fault").toBe(true);
      expect(readdirSync(output), "the output directory must stay empty").toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});

/* --------------------------------------------------------------------------
 * The public fetch timeout.
 * ------------------------------------------------------------------------ */

describe("public catalog fetch timeout", () => {
  it("aborts a fetch that rejects after the timeout and leaves no unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);
    try {
      let calls = 0;
      const late = (async (): Promise<Response> => {
        calls += 1;
        await new Promise((done) => setTimeout(done, 250));
        throw new Error("the fetch failed after the timeout");
      }) as unknown as typeof fetch;
      await expect(fetchPublicCatalog(late, [0, 0], 50)).rejects.toThrow(/Go catalog network error/);
      expect(calls, "each attempt must run under the timeout").toBe(3);
      await new Promise((done) => setTimeout(done, 400));
      expect(unhandled, "a late rejection must not reach the process").toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  }, 60_000);

  it("aborts a fetch that never resolves", async () => {
    let calls = 0;
    const hang = (async (): Promise<Response> => {
      calls += 1;
      return new Promise<Response>(() => {});
    }) as unknown as typeof fetch;
    await expect(fetchPublicCatalog(hang, [0, 0], 50)).rejects.toThrow(/Go catalog network error/);
    expect(calls).toBe(3);
  }, 60_000);
});

/* --------------------------------------------------------------------------
 * resolveRunGoCost: the cost rules of one run.
 * ------------------------------------------------------------------------ */

describe("resolveRunGoCost boundaries", () => {
  function artifactsWith(files: Record<string, string>): string {
    const dir = tempTree("adv-cost-");
    const artifacts = join(dir, "artifacts");
    mkdirSync(artifacts, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(artifacts, name), content);
    }
    return artifacts;
  }

  async function costOf(artifacts: string, model: string): Promise<GoCostError | null> {
    try {
      await resolveRunGoCost({ artifacts, usage: { input: 1000 }, model });
      return null;
    } catch (error) {
      if (error instanceof GoCostError) return error;
      throw error;
    }
  }

  it("fails with GO_SNAPSHOT_REQUIRED for a Go route whose prior score is not JSON", async () => {
    const artifacts = artifactsWith({
      "score.json": "{not json",
      "execution-identity.json": JSON.stringify({ model_ref: "opencode-go/beam-free" }),
    });
    try {
      const error = await costOf(artifacts, "opencode-go/beam-free");
      expect(error?.code).toBe("GO_SNAPSHOT_REQUIRED");
      expect(error?.exitCode).toBe(4);
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 60_000);

  it("fails with GO_LEGACY_COST_MISSING for a corrupt prior score off the Go route", async () => {
    const artifacts = artifactsWith({
      "score.json": "{not json",
      "execution-identity.json": JSON.stringify({ model_ref: "reference/control-1" }),
    });
    try {
      const error = await costOf(artifacts, "reference/control-1");
      expect(error?.code).toBe("GO_LEGACY_COST_MISSING");
      expect(error?.exitCode).toBe(5);
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 60_000);

  it("fails with GO_SNAPSHOT_REQUIRED for a prior score that is a JSON array on the Go route", async () => {
    const artifacts = artifactsWith({
      "score.json": "[]",
      "execution-identity.json": JSON.stringify({ model_ref: "opencode-go/beam-free" }),
    });
    try {
      const error = await costOf(artifacts, "opencode-go/beam-free");
      expect(error?.code).toBe("GO_SNAPSHOT_REQUIRED");
      expect(error?.exitCode).toBe(4);
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 60_000);

  it("fails with GO_LEGACY_COST_MISSING for a huge prior score off the Go route", async () => {
    const artifacts = artifactsWith({
      "score.json": "x".repeat(2_000_000),
      "execution-identity.json": JSON.stringify({ model_ref: "reference/control-1" }),
    });
    try {
      const before = readFileSync(join(artifacts, "score.json"), "utf8");
      const error = await costOf(artifacts, "reference/control-1");
      expect(error?.code).toBe("GO_LEGACY_COST_MISSING");
      expect(error?.exitCode).toBe(5);
      expect(readFileSync(join(artifacts, "score.json"), "utf8"), "the prior file must keep its bytes").toBe(before);
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 60_000);

  it("treats a model reference with a trailing space as a Go route", async () => {
    const artifacts = artifactsWith({
      "score.json": JSON.stringify({ model: "opencode-go/beam-free" }),
      "execution-identity.json": JSON.stringify({ model_ref: "opencode-go/beam-free " }),
    });
    try {
      const error = await costOf(artifacts, "opencode-go/beam-free");
      expect(error?.code).toBe("GO_SNAPSHOT_REQUIRED");
      expect(error?.exitCode).toBe(4);
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 60_000);

  it("treats an uppercase provider prefix as off the Go route", async () => {
    const artifacts = artifactsWith({
      "score.json": JSON.stringify({ model: "Opencode-go/beam-free" }),
      "execution-identity.json": JSON.stringify({ model_ref: "Opencode-go/beam-free" }),
    });
    try {
      const error = await costOf(artifacts, "Opencode-go/beam-free");
      expect(error?.code).toBe("GO_LEGACY_COST_MISSING");
      expect(error?.exitCode).toBe(5);
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 60_000);

  it("gives an unmapped block for an uppercase provider prefix without a prior score", async () => {
    const artifacts = artifactsWith({
      "execution-identity.json": JSON.stringify({ model_ref: "Opencode-go/beam-free" }),
    });
    try {
      const go = await resolveRunGoCost({ artifacts, usage: { input: 1000 }, model: "Opencode-go/beam-free" });
      expect(go).toStrictEqual({
        model_id: null,
        pricing_sha256: null,
        usd: null,
        monthly_usage_usd: null,
        monthly_pct: null,
        unmapped: true,
        rate: null,
      });
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 60_000);

  it("keeps the bytes of a prior go block", async () => {
    const priorGo = {
      model_id: "mimo-v2.5",
      pricing_sha256: "prior-hash",
      usd: 0.42,
      monthly_usage_usd: 60,
      monthly_pct: 0.7,
      unmapped: false,
      rate: "off-peak",
    };
    const artifacts = artifactsWith({
      "score.json": `${JSON.stringify({ model: "reference/control-1", go: priorGo }, null, 2)}\n`,
      "execution-identity.json": JSON.stringify({ model_ref: "reference/control-1" }),
    });
    try {
      const go = await resolveRunGoCost({ artifacts, usage: { input: 1000 }, model: "reference/control-1" });
      expect(go).toStrictEqual(priorGo);
      expect(JSON.stringify(go), "the re-serialized go block must keep its bytes").toBe(JSON.stringify(priorGo));
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 60_000);

  it("gives an unmapped block for a Go route whose snapshot holds no chat row", async () => {
    const body = '{"object":"list","data":[{"id":"d1","type":"decision","cost":{}}]}';
    const artifacts = artifactsWith({
      [SNAPSHOT_NAME]: snapshotEnvelope(body),
      "execution-identity.json": JSON.stringify({ model_ref: "opencode-go/beam-free" }),
    });
    try {
      const go = await resolveRunGoCost({ artifacts, usage: { input: 1_000_000 }, model: "opencode-go/beam-free" });
      expect(go).toStrictEqual({
        model_id: null,
        pricing_sha256: createHash("sha256").update(body, "utf8").digest("hex"),
        usd: null,
        monthly_usage_usd: null,
        monthly_pct: null,
        unmapped: true,
        rate: null,
      });
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 60_000);
});

/* --------------------------------------------------------------------------
 * recost.sh: the exit codes and the bytes of every run.
 * ------------------------------------------------------------------------ */

describe("recost.sh exit codes", () => {
  function runRecost(paths: string[]): SpawnSyncReturns<string> {
    return spawnSync("bash", [resolve(HARNESS, "recost.sh"), ...paths], {
      cwd: HARNESS,
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: tmpdir(), TMPDIR: process.env.TMPDIR ?? "/tmp" },
      timeout: 180_000,
      maxBuffer: 4 * 1024 * 1024,
    });
  }

  function runDir(prefix: string): string {
    const dir = tempTree(prefix);
    const artifacts = join(dir, "artifacts");
    mkdirSync(artifacts, { recursive: true });
    return artifacts;
  }

  it("prices a run from its snapshot and replaces the stale go block", async () => {
    const artifacts = runDir("adv-recost-price-");
    try {
      const scorePath = join(artifacts, "score.json");
      writeFileSync(scorePath, `${JSON.stringify({
        model: "opencode-go/deepseek-v4.1-flash",
        usage: { input: 1_000_000 },
        go: { usd: 99, pricing_sha256: "stale-hash" },
      }, null, 2)}\n`);
      writeFileSync(join(artifacts, SNAPSHOT_NAME), snapshotEnvelope(RUN_CATALOG_BODY));
      const result = runRecost([scorePath]);
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
      const score = JSON.parse(readFileSync(scorePath, "utf8")) as { go: Record<string, unknown> };
      expect(score.go.usd).toBe(0.15);
      expect(score.go.pricing_sha256).toBe(createHash("sha256").update(RUN_CATALOG_BODY, "utf8").digest("hex"));
      expect(score.go.unmapped).toBe(false);
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 180_000);

  it("exits 4 for a Go route without a snapshot and keeps the score bytes", async () => {
    const artifacts = runDir("adv-recost-required-");
    try {
      const scorePath = join(artifacts, "score.json");
      const prior = `${JSON.stringify({ model: "opencode-go/deepseek-v4.1-flash", usage: { input: 10 } }, null, 2)}\n`;
      writeFileSync(scorePath, prior);
      writeFileSync(join(artifacts, "execution-identity.json"), JSON.stringify({ model_ref: "opencode-go/deepseek-v4.1-flash" }));
      const result = runRecost([scorePath]);
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(4);
      expect(linesWith(result.stderr, "GO_SNAPSHOT_REQUIRED: ")).toEqual([`GO_SNAPSHOT_REQUIRED: ${scorePath}`]);
      expect(readFileSync(scorePath, "utf8"), "a failed recost must keep the score bytes").toBe(prior);
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 180_000);

  it("exits 5 for a prior score without a go block off the Go route", async () => {
    const artifacts = runDir("adv-recost-legacy-");
    try {
      const scorePath = join(artifacts, "score.json");
      writeFileSync(scorePath, `${JSON.stringify({ model: "reference/control-1", usage: { input: 10 } }, null, 2)}\n`);
      writeFileSync(join(artifacts, "execution-identity.json"), JSON.stringify({ model_ref: "reference/control-1" }));
      const result = runRecost([scorePath]);
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(5);
      expect(linesWith(result.stderr, "GO_LEGACY_COST_MISSING: ")).toEqual([`GO_LEGACY_COST_MISSING: ${scorePath}`]);
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 180_000);

  it("exits with the largest code when one run fails with 4 and another with 5", async () => {
    const first = runDir("adv-recost-mix-a-");
    const second = runDir("adv-recost-mix-b-");
    try {
      const firstScore = join(first, "score.json");
      writeFileSync(firstScore, `${JSON.stringify({ model: "opencode-go/x", usage: {} }, null, 2)}\n`);
      writeFileSync(join(first, "execution-identity.json"), JSON.stringify({ model_ref: "opencode-go/x" }));
      const secondScore = join(second, "score.json");
      writeFileSync(secondScore, `${JSON.stringify({ model: "reference/control-1", usage: {} }, null, 2)}\n`);
      writeFileSync(join(second, "execution-identity.json"), JSON.stringify({ model_ref: "reference/control-1" }));
      const result = runRecost([firstScore, secondScore]);
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(5);
      expect(linesWith(result.stderr, "GO_SNAPSHOT_REQUIRED: ")).toEqual([`GO_SNAPSHOT_REQUIRED: ${firstScore}`]);
      expect(linesWith(result.stderr, "GO_LEGACY_COST_MISSING: ")).toEqual([`GO_LEGACY_COST_MISSING: ${secondScore}`]);
    } finally {
      rmSync(resolve(first, ".."), { recursive: true, force: true });
      rmSync(resolve(second, ".."), { recursive: true, force: true });
    }
  }, 180_000);

  it("exits 4 and keeps the score bytes when the snapshot is invalid", async () => {
    const artifacts = runDir("adv-recost-badsnap-");
    try {
      const scorePath = join(artifacts, "score.json");
      const prior = `${JSON.stringify({ model: "opencode-go/deepseek-v4.1-flash", usage: { input: 1 } }, null, 2)}\n`;
      writeFileSync(scorePath, prior);
      writeFileSync(join(artifacts, SNAPSHOT_NAME), "{not json");
      const result = runRecost([scorePath]);
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(4);
      expect(linesWith(result.stderr, "GO_SNAPSHOT_ERROR: ")).toHaveLength(1);
      expect(linesWith(result.stderr, "GO_SNAPSHOT_ERROR: ")[0]).toContain(scorePath);
      expect(readFileSync(scorePath, "utf8"), "a failed recost must keep the score bytes").toBe(prior);
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 180_000);

  it("exits 4 when the run holds two snapshot files", async () => {
    const artifacts = runDir("adv-recost-twosnap-");
    try {
      const scorePath = join(artifacts, "score.json");
      writeFileSync(scorePath, `${JSON.stringify({ model: "opencode-go/deepseek-v4.1-flash", usage: { input: 1 } }, null, 2)}\n`);
      writeFileSync(join(artifacts, SNAPSHOT_NAME), snapshotEnvelope(RUN_CATALOG_BODY));
      writeFileSync(join(artifacts, "go-catalog-2026-12-05.json"), snapshotEnvelope(RUN_CATALOG_BODY));
      const result = runRecost([scorePath]);
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(4);
      expect(linesWith(result.stderr, "GO_SNAPSHOT_ERROR: ")).toHaveLength(1);
      expect(linesWith(result.stderr, "GO_SNAPSHOT_ERROR: ")[0]).toContain("the run holds 2 snapshot files");
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 180_000);

  it("skips an empty and an invalid score file and exits zero", async () => {
    const artifacts = runDir("adv-recost-skip-");
    try {
      const empty = join(artifacts, "empty.json");
      writeFileSync(empty, "");
      const invalid = join(artifacts, "invalid.json");
      writeFileSync(invalid, "{oops");
      const result = runRecost([empty, invalid]);
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
      expect(linesWith(result.stderr, "SKIP empty ")).toEqual([`SKIP empty ${empty}`]);
      expect(linesWith(result.stderr, "SKIP invalid JSON ")).toEqual([`SKIP invalid JSON ${invalid}`]);
    } finally {
      rmSync(resolve(artifacts, ".."), { recursive: true, force: true });
    }
  }, 180_000);
});

/* --------------------------------------------------------------------------
 * regrade-run.sh: a grade exit outside 2, 4, and 5.
 * ------------------------------------------------------------------------ */

describe("regrade-run.sh grade exit codes outside the restore rule", () => {
  function stageRepo(): { root: string; runId: string; artifacts: string; gradeExit: string } {
    const root = tempTree("adv-regrade-");
    const harness = resolve(root, "harness");
    mkdirSync(resolve(harness, "node_modules", ".bin"), { recursive: true });
    copyFileSync(resolve(HARNESS, "regrade-run.sh"), resolve(harness, "regrade-run.sh"));
    writeFileSync(resolve(harness, "env.sh"), "# stub env\n");
    const tsx = resolve(harness, "node_modules", ".bin", "tsx");
    writeFileSync(tsx, `#!${process.execPath}
const args = process.argv.slice(2);
if (args.some((a) => a.endsWith("candidate-contract.ts"))) {
  if (args.includes("--graft")) process.exit(0);
  process.stdout.write('{"candidate_sha256":"' + "a".repeat(64) + '"}');
  process.exit(0);
}
process.exit(0);
`);
    chmodSync(tsx, 0o755);
    writeFileSync(resolve(harness, "grade.sh"), `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const out = path.join(root, "runs", process.argv[2], "artifacts");
fs.writeFileSync(path.join(out, "stub-ran"), "ran\\n");
process.exit(Number(fs.readFileSync(process.env.REGRADE_GRADE_EXIT ?? "/nonexistent", "utf8").trim() || "0"));
`);
    chmodSync(resolve(harness, "grade.sh"), 0o755);
    const runId = "meta-regrade-adv";
    const artifacts = resolve(root, "runs", runId, "artifacts");
    mkdirSync(artifacts, { recursive: true });
    mkdirSync(resolve(root, "runs", runId, "candidate"), { recursive: true });
    writeFileSync(resolve(root, "runs", runId, "candidate", "index.ts"), "export {};\n");
    writeFileSync(resolve(artifacts, "score.json"), `${JSON.stringify({ model: "opencode-go/beam-free", go: { usd: 1 } }, null, 2)}\n`);
    writeFileSync(resolve(artifacts, "provenance.json"), `${JSON.stringify({
      executor: { kind: "opencode" }, model: "opencode-go/beam-free", arm: "b", mode: "agent", fixture_revision: 1,
    })}\n`);
    writeFileSync(resolve(artifacts, "execution-identity.json"), "{}\n");
    writeFileSync(resolve(artifacts, "executor-cohort.json"), "{}\n");
    writeFileSync(resolve(artifacts, "candidate-contract.json"), JSON.stringify({ valid: true }));
    writeFileSync(resolve(artifacts, "session.json"), "session bytes\n");
    writeFileSync(resolve(artifacts, SNAPSHOT_NAME), snapshotEnvelope(RUN_CATALOG_BODY));
    const gradeExit = resolve(root, "grade-exit.txt");
    writeFileSync(gradeExit, "0\n");
    return { root, runId, artifacts, gradeExit };
  }

  for (const code of [3, 127]) {
    it(`keeps the new artifacts and returns ${code} for a grade exit of ${code}`, async () => {
      const repo = stageRepo();
      try {
        writeFileSync(repo.gradeExit, `${code}\n`);
        const result = spawnSync("bash", [resolve(repo.root, "harness", "regrade-run.sh"), repo.runId], {
          cwd: repo.root,
          encoding: "utf8",
          env: {
            PATH: process.env.PATH ?? "/usr/bin:/bin",
            HOME: resolve(repo.root, "home"),
            REGRADE_GRADE_EXIT: repo.gradeExit,
          },
          maxBuffer: 8 * 1024 * 1024,
        });
        expect(result.status, `${result.stdout}${result.stderr}`).toBe(code);
        expect(existsSync(resolve(repo.artifacts, "stub-ran")), `a grade exit of ${code} must keep the new artifacts`).toBe(true);
        expect(existsSync(resolve(repo.artifacts, SNAPSHOT_NAME)), "the copied snapshot must stay").toBe(true);
        expect(`${result.stdout}${result.stderr}`).not.toContain("restoring the previous artifacts");
      } finally {
        rmSync(repo.root, { recursive: true, force: true });
      }
    }, 180_000);
  }
});

/* --------------------------------------------------------------------------
 * daily-pick.ts: the served list and the public catalog file.
 * ------------------------------------------------------------------------ */

describe("daily-pick.ts served and catalog boundaries", () => {
  function setup(servedText: string, body = DAILY_CATALOG_BODY): {
    dir: string; envelope: string; served: string; runsRoot: string; dayDir: string;
  } {
    const dir = tempTree("adv-pick-");
    const envelope = join(dir, "public-catalog.json");
    writeFileSync(envelope, JSON.stringify({
      url: GO_CATALOG_URL,
      fetched_at: FETCHED_AT,
      sha256: createHash("sha256").update(body, "utf8").digest("hex"),
      raw_body: body,
    }));
    const served = join(dir, "served.txt");
    writeFileSync(served, servedText);
    const runsRoot = join(dir, "runs");
    mkdirSync(runsRoot);
    const dayDir = join(dir, "daily");
    mkdirSync(dayDir);
    return { dir, envelope, served, runsRoot, dayDir };
  }

  it("never serves a model through a hostile served line", async () => {
    const { dir, envelope, served, runsRoot, dayDir } = setup(HOSTILE_SERVED_LINES);
    try {
      const result = spawnPick(
        ["--public-catalog", envelope, "--served", served, "--date", "2026-12-04", "--runs-root", runsRoot, "--day-dir", dayDir],
        dir,
      );
      expect([0, 3], `exit ${result.status}: ${result.stderr.slice(-300)}`).toContain(result.status);
      const output = JSON.parse(result.stdout) as {
        counts: Record<string, unknown>;
        excluded: Record<string, string[]>;
        model?: string | null;
      };
      expect(output.counts.live).toBe(7);
      expect(output.counts.eligible).toBe(0);
      expect(output.model).toBeNull();
      expect(output.excluded.unservable).toEqual(["beam-free", "deepseek-v4.1-flash", "grok-4.7", "no-table-9"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("fails with a fault for a public catalog file whose hash does not match", async () => {
    const { dir, envelope, served, runsRoot, dayDir } = setup("opencode-go/beam-free\n");
    try {
      writeFileSync(envelope, JSON.stringify({
        url: GO_CATALOG_URL,
        fetched_at: FETCHED_AT,
        sha256: "0".repeat(64),
        raw_body: DAILY_CATALOG_BODY,
      }));
      const result = spawnPick(
        ["--public-catalog", envelope, "--served", served, "--date", "2026-12-04", "--runs-root", runsRoot, "--day-dir", dayDir],
        dir,
      );
      expect(result.status, `exit ${result.status}`).not.toBe(0);
      const faults = linesWith(result.stderr, "daily-pick: ");
      expect(faults).toHaveLength(1);
      expect(faults[0]).toContain("sha256 that does not match raw_body");
      expect(result.stdout, "a fault must write no selection").toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("fails with a fault for an empty served list", async () => {
    const { dir, envelope, served, runsRoot, dayDir } = setup("\n   \n");
    try {
      const result = spawnPick(
        ["--public-catalog", envelope, "--served", served, "--date", "2026-12-04", "--runs-root", runsRoot, "--day-dir", dayDir],
        dir,
      );
      expect(result.status, `exit ${result.status}`).not.toBe(0);
      expect(linesWith(result.stderr, "daily-pick: ")).toEqual(["daily-pick: the served list is empty"]);
      expect(result.stdout).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("fails with a fault for a public catalog with no live chat model", async () => {
    const { dir, envelope, served, runsRoot, dayDir } = setup("opencode-go/beam-free\n", '{"object":"list","data":[]}');
    try {
      const result = spawnPick(
        ["--public-catalog", envelope, "--served", served, "--date", "2026-12-04", "--runs-root", runsRoot, "--day-dir", dayDir],
        dir,
      );
      expect(result.status, `exit ${result.status}`).not.toBe(0);
      expect(linesWith(result.stderr, "daily-pick: ")).toEqual(["daily-pick: the public catalog has no live chat models"]);
      expect(result.stdout).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
