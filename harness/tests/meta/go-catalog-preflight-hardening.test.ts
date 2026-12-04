import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { GO_CATALOG_URL } from "../../go-cost";
import { cliEnv, RUN_CATALOG_BODY, SERVED_FILE } from "./go-catalog-fixtures";

/**
 * Phase 4 fix round 1 Red: the preflight path-hardening mutants (RB-1), the
 * export-site-data snapshot-validity mutants (RB-2), and the review-c test
 * gap RC-1. The spawned preflight cases use the fetch-stub preload; the
 * export cases drive `newest_snapshot_source()` of a staged copy of
 * `export-site-data.py` through importlib. No case touches the network.
 */

const HARNESS = resolve(import.meta.dirname, "../..");

function makeTempTree(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function snapshotEnvelope(rawBody: string, fetchedAt: string): string {
  return `${JSON.stringify({
    url: GO_CATALOG_URL,
    fetched_at: fetchedAt,
    sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
    raw_body: rawBody,
  }, null, 2)}\n`;
}

/** Spawns one preflight call inside a sandbox with the stubbed fetch. */
function spawnPreflight(dir: string, args: string[], opts: { fetchLog?: string } = {}) {
  return spawnSync("npx", ["tsx", "go-catalog.ts", "preflight", ...args], {
    cwd: HARNESS,
    env: cliEnv({ home: dir, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog: opts.fetchLog ?? join(dir, "fetch.log") }),
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

function snapshotFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.startsWith("go-catalog-") && name.endsWith(".json")).sort();
}

function treeState(dir: string): string {
  if (!existsSync(dir)) return "absent";
  return readdirSync(dir).sort().map((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? `${name}/` : `${name}:${readFileSync(p, "utf8")}`;
  }).join("|");
}

describe("preflight caller path hardening (RB-1)", () => {
  const MODEL = "deepseek-v4.1-flash";

  it("rejects a run-dir with a .. path component and writes nothing outside", () => {
    const dir = makeTempTree("go-pf-hard-");
    try {
      const outside = join(dir, "outside");
      const result = spawnPreflight(dir, ["--model", MODEL, "--run-dir", `${join(dir, "sandbox")}/../../outside`, "--served-file", SERVED_FILE]);
      expect(result.status, `stderr: ${result.stderr.slice(-300)}`).toBe(2);
      expect(result.stderr).toContain("GO_RUN_PREFLIGHT_ERROR");
      expect(existsSync(outside), "the escaped path must not be created").toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("rejects a run-dir outside the given sandbox path", () => {
    const dir = makeTempTree("go-pf-hard-");
    try {
      const outside = join(dir, "outside", "run");
      const result = spawnPreflight(dir, ["--model", MODEL, "--run-dir", outside, "--served-file", SERVED_FILE]);
      expect(result.status, `stderr: ${result.stderr.slice(-300)}`).toBe(2);
      expect(result.stderr).toContain("GO_RUN_PREFLIGHT_ERROR");
      expect(existsSync(outside), "the outside run dir must not be created").toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("rejects a served-file path with a .. component", () => {
    const dir = makeTempTree("go-pf-hard-");
    try {
      const runDir = join(dir, "artifacts");
      const result = spawnPreflight(dir, ["--model", MODEL, "--run-dir", runDir, "--served-file", `${SERVED_FILE}/../${basename(SERVED_FILE)}`]);
      expect(result.status, `stderr: ${result.stderr.slice(-300)}`).toBe(2);
      expect(result.stderr).toContain("GO_RUN_PREFLIGHT_ERROR");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("rejects a run dir that is a symlink and leaves the target unchanged", () => {
    const dir = makeTempTree("go-pf-hard-");
    try {
      const target = join(dir, "target");
      mkdirSync(target);
      writeFileSync(join(target, "keep.txt"), "kept\n");
      const link = join(dir, "link");
      symlinkSync(target, link);
      const before = treeState(target);
      const result = spawnPreflight(dir, ["--model", MODEL, "--run-dir", link, "--served-file", SERVED_FILE]);
      expect(result.status, `stderr: ${result.stderr.slice(-300)}`).toBe(2);
      expect(result.stderr).toContain("GO_RUN_PREFLIGHT_ERROR");
      expect(treeState(target), "the symlink target must not gain a snapshot").toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("rejects a snapshot-named symlink inside the run dir and leaves the outside target untouched", () => {
    const dir = makeTempTree("go-pf-hard-");
    try {
      const runDir = join(dir, "artifacts");
      mkdirSync(runDir);
      const outside = join(dir, "outside-envelope.json");
      writeFileSync(outside, "outside bytes\n");
      symlinkSync(outside, join(runDir, "go-catalog-2026-12-04.json"));
      const result = spawnPreflight(dir, ["--model", MODEL, "--run-dir", runDir, "--served-file", SERVED_FILE]);
      expect(result.status, `stderr: ${result.stderr.slice(-300)}`).toBe(2);
      expect(result.stderr).toContain("GO_RUN_PREFLIGHT_ERROR");
      expect(readFileSync(outside, "utf8"), "the outside target must keep its bytes").toBe("outside bytes\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("keeps every write inside the run dir on success", () => {
    const dir = makeTempTree("go-pf-hard-");
    try {
      const runDir = join(dir, "artifacts");
      const sentinel = join(dir, "sentinel.txt");
      writeFileSync(sentinel, "sentinel\n");
      const result = spawnPreflight(dir, ["--model", MODEL, "--run-dir", runDir, "--served-file", SERVED_FILE], { fetchLog: join(dir, "fetch.log") });
      expect(result.status, `stderr: ${result.stderr.slice(-300)}`).toBe(0);
      expect(snapshotFiles(runDir)).toHaveLength(1);
      expect(readFileSync(sentinel, "utf8")).toBe("sentinel\n");
      const siblings = readdirSync(dir).filter((name) => name !== "artifacts" && name !== "fetch.log" && name !== ".npm");
      expect(siblings, "the preflight must write nothing outside the run dir").toEqual(["sentinel.txt"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

/** The RB-2 seam: `newest_snapshot_source()` of a staged exporter copy. */
function stageExporter(dir: string): string {
  const harness = join(dir, "harness");
  mkdirSync(join(harness, "tests"), { recursive: true });
  // The exporter reads harness/tests/criteria.ts at import time.
  writeFileSync(join(harness, "tests", "criteria.ts"), readFileSync(resolve(HARNESS, "tests", "criteria.ts"), "utf8"));
  writeFileSync(join(harness, "export-site-data.py"), readFileSync(resolve(HARNESS, "export-site-data.py"), "utf8"));
  return harness;
}

function callNewestSnapshotSource(dir: string): { value: [string, string] | null; error: string | null } {
  const harness = stageExporter(dir);
  const script = join(dir, "call-newest.py");
  writeFileSync(script, `import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("esd", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
value = mod.newest_snapshot_source()
print(json.dumps(list(value) if value else None))
`);
  const result = spawnSync("python3", ["-I", script, join(harness, "export-site-data.py")], {
    cwd: dir, encoding: "utf8", timeout: 60_000, maxBuffer: 4 * 1024 * 1024,
  });
  if (result.status !== 0) return { value: null, error: result.stderr };
  return { value: JSON.parse(result.stdout) as [string, string] | null, error: null };
}

function writeRunSnapshot(dir: string, runId: string, name: string, content: string | { dir: boolean }): void {
  const artifacts = join(dir, "runs", runId, "artifacts");
  mkdirSync(artifacts, { recursive: true });
  const target = join(artifacts, name);
  if (typeof content === "object" && content !== null && "dir" in content) mkdirSync(target);
  else writeFileSync(target, content as string);
}

describe("export-site-data snapshot validity (RB-2)", () => {
  const VALID = snapshotEnvelope(RUN_CATALOG_BODY, "2026-12-04T10:00:00.000Z");

  it("selects the url and fetched_at of the one valid snapshot", () => {
    const dir = makeTempTree("go-esd-valid-");
    try {
      writeRunSnapshot(dir, "run-a", "go-catalog-2026-12-04.json", VALID);
      const { value, error } = callNewestSnapshotSource(dir);
      expect(error, `the exporter helper failed: ${error}`).toBeNull();
      expect(value).toEqual([GO_CATALOG_URL, "2026-12-04T10:00:00.000Z"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("gives None when no run holds a snapshot, so the frozen fallback holds", () => {
    const dir = makeTempTree("go-esd-none-");
    try {
      const { value, error } = callNewestSnapshotSource(dir);
      expect(error).toBeNull();
      expect(value).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  const INVALID: Array<[string, (dir: string) => void]> = [
    ["a noncanonical url", (dir) => writeRunSnapshot(dir, "run-a", "go-catalog-2026-12-04.json",
      `${JSON.stringify({ ...JSON.parse(VALID), url: "https://example.invalid/v1/models" }, null, 2)}\n`)],
    ["an impossible timestamp", (dir) => writeRunSnapshot(dir, "run-a", "go-catalog-2026-12-04.json",
      `${JSON.stringify({ ...JSON.parse(VALID), fetched_at: "2026-02-30T10:00:00Z" }, null, 2)}\n`)],
    ["an invalid catalog body", (dir) => writeRunSnapshot(dir, "run-a", "go-catalog-2026-12-04.json",
      `${JSON.stringify({ url: GO_CATALOG_URL, fetched_at: "2026-12-04T10:00:00.000Z", sha256: createHash("sha256").update("not json", "utf8").digest("hex"), raw_body: "not json" }, null, 2)}\n`)],
    ["two snapshot files in one run", (dir) => {
      writeRunSnapshot(dir, "run-a", "go-catalog-2026-12-04.json", VALID);
      writeRunSnapshot(dir, "run-a", "go-catalog-2026-12-05.json", snapshotEnvelope(RUN_CATALOG_BODY, "2026-12-05T10:00:00.000Z"));
    }],
    ["a snapshot that is a directory", (dir) => writeRunSnapshot(dir, "run-a", "go-catalog-2026-12-04.json", { dir: true })],
  ];

  for (const [label, stage] of INVALID) {
    it(`ignores ${label} so the frozen fallback holds`, () => {
      const dir = makeTempTree("go-esd-invalid-");
      try {
        stage(dir);
        const { value, error } = callNewestSnapshotSource(dir);
        expect(error, `the exporter helper failed: ${error}`).toBeNull();
        expect(value, `${label} must not feed pricing.source`).toBeNull();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 120_000);
  }

  it("picks the valid snapshot with the greatest fetched_at across runs", () => {
    const dir = makeTempTree("go-esd-newest-");
    try {
      writeRunSnapshot(dir, "run-a", "go-catalog-2026-12-03.json", snapshotEnvelope(RUN_CATALOG_BODY, "2026-12-03T10:00:00.000Z"));
      writeRunSnapshot(dir, "run-b", "go-catalog-2026-12-04.json", VALID);
      const { value, error } = callNewestSnapshotSource(dir);
      expect(error).toBeNull();
      expect(value).toEqual([GO_CATALOG_URL, "2026-12-04T10:00:00.000Z"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("batch list selection skip line (RC-1)", () => {
  it("prints the skipping line for a non-runnable Go row and passes the rest", () => {
    const dir = makeTempTree("go-filter-");
    try {
      const publicCatalog = join(dir, "public-catalog.json");
      writeFileSync(publicCatalog, JSON.stringify({
        url: GO_CATALOG_URL,
        fetched_at: "2026-12-04T10:00:00.000Z",
        sha256: createHash("sha256").update(RUN_CATALOG_BODY, "utf8").digest("hex"),
        raw_body: RUN_CATALOG_BODY,
      }));
      const result = spawnSync("npx", ["tsx", "go-catalog.ts", "filter-runnable", "--public-catalog", publicCatalog, "--served-file", SERVED_FILE], {
        cwd: HARNESS,
        env: cliEnv({ home: dir }),
        input: [
          "opencode-go|deepseek-v4.1-flash|deepseek-v4-1-flash",
          "opencode-go|grok-4.7|grok-4-7",
          "console-anthropic|claude-x|claude-x",
        ].join("\n") + "\n",
        encoding: "utf8",
        timeout: 120_000,
        maxBuffer: 4 * 1024 * 1024,
      });
      expect(result.status, `stderr: ${result.stderr.slice(-400)}`).toBe(0);
      const outLines = result.stdout.split("\n").filter(Boolean);
      expect(outLines).toEqual([
        "opencode-go|deepseek-v4.1-flash|deepseek-v4-1-flash",
        "console-anthropic|claude-x|claude-x",
      ]);
      const skipLines = result.stderr.split("\n").filter((line) => line.startsWith("go-catalog: skipping non-runnable model="));
      expect(skipLines).toEqual([expect.stringMatching(/^go-catalog: skipping non-runnable model=grok-4\.7 reason=.+$/)]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
