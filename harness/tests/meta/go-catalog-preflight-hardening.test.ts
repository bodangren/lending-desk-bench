import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { GO_CATALOG_URL } from "../../go-cost";
import { parsePublicCatalog } from "../../go-catalog";
import { cliEnv, RUN_CATALOG_BODY, SERVED_FILE } from "./go-catalog-fixtures";

/** Valid UTF-8 JSON text: the field note holds an escaped lone surrogate. */
const ESCAPED_SURROGATE_BODY = '{"object":"list","data":[],"note":"\\ud800"}';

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
      // <dir>/sandbox/../../outside resolves to the parent of dir (RA-14),
      // so the assertion checks the resolved target, not a path inside dir.
      const resolvedTarget = resolve(dir, "..", "outside");
      const result = spawnPreflight(dir, ["--model", MODEL, "--run-dir", `${join(dir, "sandbox")}/../../outside`, "--served-file", SERVED_FILE]);
      expect(result.status, `stderr: ${result.stderr.slice(-300)}`).toBe(2);
      expect(result.stderr).toContain("GO_RUN_PREFLIGHT_ERROR");
      expect(existsSync(resolvedTarget), "the escaped path must not be created").toBe(false);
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

  it("rejects a served-file path with a .. component that resolves to a real file", () => {
    const dir = makeTempTree("go-pf-hard-");
    try {
      const runDir = join(dir, "artifacts");
      // The .. component resolves to a real served file, so only the rule
      // itself can stop the preflight (RA-13: the old <file>/../<file> shape
      // failed with ENOTDIR before the rule ran).
      mkdirSync(join(dir, "served-dir"));
      const realServed = join(dir, "served-real.txt");
      writeFileSync(realServed, readFileSync(SERVED_FILE, "utf8"));
      const result = spawnPreflight(dir, ["--model", MODEL, "--run-dir", runDir, "--served-file", `${join(dir, "served-dir")}/../served-real.txt`]);
      expect(result.status, `stderr: ${result.stderr.slice(-300)}`).toBe(2);
      expect(result.stderr).toContain("GO_RUN_PREFLIGHT_ERROR");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("rejects a run dir whose parent is a symlink and writes nothing through the link", () => {
    const dir = makeTempTree("go-pf-hard-");
    try {
      const real = join(dir, "real-parent");
      mkdirSync(real);
      symlinkSync(real, join(dir, "link-parent"));
      const before = treeState(real);
      const result = spawnPreflight(dir, ["--model", MODEL, "--run-dir", `${join(dir, "link-parent")}/artifacts`, "--served-file", SERVED_FILE]);
      expect(result.status, `stderr: ${result.stderr.slice(-300)}`).toBe(2);
      expect(result.stderr).toContain("GO_RUN_PREFLIGHT_ERROR");
      expect(treeState(real), "the symlinked parent must not gain a snapshot").toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("rejects a served file whose parent is a symlink", () => {
    const dir = makeTempTree("go-pf-hard-");
    try {
      const real = join(dir, "real-served-parent");
      mkdirSync(real);
      writeFileSync(join(real, "served.txt"), readFileSync(SERVED_FILE, "utf8"));
      symlinkSync(real, join(dir, "link-served-parent"));
      const result = spawnPreflight(dir, ["--model", MODEL, "--run-dir", join(dir, "artifacts"), "--served-file", `${join(dir, "link-served-parent")}/served.txt`]);
      expect(result.status, `stderr: ${result.stderr.slice(-300)}`).toBe(2);
      expect(result.stderr).toContain("GO_RUN_PREFLIGHT_ERROR");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("rejects a run dir that leaves the trusted root through a symlinked parent", () => {
    const dir = makeTempTree("go-pf-hard-");
    try {
      const trusted = join(dir, "trusted");
      mkdirSync(trusted);
      const outside = join(dir, "outside");
      mkdirSync(outside);
      // dir/trusted/escape is a link to the directory above the trusted root,
      // so the canonical run dir sits outside the trusted tree.
      symlinkSync(dir, join(trusted, "escape"));
      const before = treeState(outside);
      const result = spawnPreflight(dir, ["--model", MODEL, "--run-dir", `${join(trusted, "escape")}/outside-run`, "--served-file", SERVED_FILE]);
      expect(result.status, `stderr: ${result.stderr.slice(-300)}`).toBe(2);
      expect(result.stderr).toContain("GO_RUN_PREFLIGHT_ERROR");
      expect(existsSync(join(outside, "outside-run")), "the escaped run dir must not be created").toBe(false);
      expect(treeState(outside)).toBe(before);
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
      const files = snapshotFiles(runDir);
      expect(files).toHaveLength(1);
      // RA-17: the exclusive no-follow create stores the snapshot at mode 0600.
      expect(statSync(join(runDir, files[0])).mode & 0o777).toBe(0o600);
      expect(readdirSync(runDir).some((name) => name.includes(".tmp-")), "no temporary file may remain").toBe(false);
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

  it("ignores a symlinked run directory so the frozen fallback holds", () => {
    const dir = makeTempTree("go-esd-symlink-run-");
    try {
      const outside = join(dir, "outside-run");
      const artifacts = join(outside, "artifacts");
      mkdirSync(artifacts, { recursive: true });
      writeFileSync(join(artifacts, "go-catalog-2026-12-04.json"), VALID);
      mkdirSync(join(dir, "runs"), { recursive: true });
      symlinkSync(outside, join(dir, "runs", "run-link"));
      const { value, error } = callNewestSnapshotSource(dir);
      expect(error, `the exporter helper failed: ${error}`).toBeNull();
      expect(value, "a symlinked run directory must not feed pricing.source").toBeNull();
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

  it("picks the later instant when one timestamp holds a fractional second (RA-12)", () => {
    const dir = makeTempTree("go-esd-frac-");
    try {
      // Text order puts 10:00:00.500Z before 10:00:00Z, so only the parsed
      // instant compare selects the later snapshot.
      writeRunSnapshot(dir, "run-a", "go-catalog-2026-12-04.json", snapshotEnvelope(RUN_CATALOG_BODY, "2026-12-04T10:00:00.500Z"));
      writeRunSnapshot(dir, "run-b", "go-catalog-2026-12-04.json", snapshotEnvelope(RUN_CATALOG_BODY, "2026-12-04T10:00:00Z"));
      const { value, error } = callNewestSnapshotSource(dir);
      expect(error).toBeNull();
      expect(value).toEqual([GO_CATALOG_URL, "2026-12-04T10:00:00.500Z"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("accepts a valid UTC timestamp in the years 0100 to 0999 like the loader (RB-2)", () => {
    const dir = makeTempTree("go-esd-year-");
    try {
      const body = snapshotEnvelope(RUN_CATALOG_BODY, "0150-06-15T10:00:00Z");
      writeRunSnapshot(dir, "run-a", "go-catalog-0150-06-15.json", body);
      const { value, error } = callNewestSnapshotSource(dir);
      expect(error, `the exporter helper failed: ${error}`).toBeNull();
      expect(value).toEqual([GO_CATALOG_URL, "0150-06-15T10:00:00Z"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("ignores a raw_body that holds the nonstandard constant NaN like the loader (RB-2)", () => {
    const dir = makeTempTree("go-esd-nan-");
    try {
      // The raw body text carries a bare NaN token: JSON.parse rejects it,
      // while the Python decoder accepts it.
      const rawBody = '{"object":"list","data":[],"note":NaN}';
      writeRunSnapshot(dir, "run-a", "go-catalog-2026-12-04.json", `${JSON.stringify({
        url: GO_CATALOG_URL,
        fetched_at: "2026-12-04T10:00:00.000Z",
        sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
        raw_body: rawBody,
      }, null, 2)}\n`);
      const { value, error } = callNewestSnapshotSource(dir);
      expect(error, `the exporter helper failed: ${error}`).toBeNull();
      expect(value, "the NaN body must not feed pricing.source").toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("accepts a raw_body that holds an escaped lone surrogate in an unread field like the loader (RA-19/RB-5/RC-8)", () => {
    const dir = makeTempTree("go-esd-surrogate-");
    try {
      // The raw body is valid UTF-8 JSON text. The six characters \ud800 sit
      // inside the field note, which the loader never reads.
      const rawBody = ESCAPED_SURROGATE_BODY;
      expect(() => parsePublicCatalog(rawBody, () => undefined), "the loader accepts this body").not.toThrow();
      writeRunSnapshot(dir, "run-a", "go-catalog-2026-12-04.json", snapshotEnvelope(rawBody, "2026-12-04T10:00:00.000Z"));
      const { value, error } = callNewestSnapshotSource(dir);
      expect(error, `the exporter helper failed: ${error}`).toBeNull();
      expect(value, "the loader prices this run, so the exporter must publish its snapshot").toEqual([GO_CATALOG_URL, "2026-12-04T10:00:00.000Z"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("ignores a raw_body that cannot be encoded as UTF-8 and does not crash (RA-15)", () => {
    const dir = makeTempTree("go-esd-unencodable-");
    try {
      // The envelope file text holds the six characters \ud800 in the raw_body
      // value, so the decoded raw_body holds a lone surrogate character.
      const rawBody = `{"object":"list","data":[],"note":"${String.fromCharCode(0xd800)}"}`;
      const envelope = snapshotEnvelope(rawBody, "2026-12-04T10:00:00.000Z");
      expect(envelope, "the envelope text must hold the escape, not the character").toContain("\\ud800");
      writeRunSnapshot(dir, "run-a", "go-catalog-2026-12-04.json", envelope);
      const { value, error } = callNewestSnapshotSource(dir);
      expect(error, `the exporter must not crash on a lone surrogate: ${error}`).toBeNull();
      expect(value, "an unencodable body must not feed pricing.source").toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  const PARITY: Array<[string, number, (dir: string, runId: string) => void]> = [
    ["a sha256 mismatch", 0, (dir, runId) => {
      const envelope = JSON.parse(snapshotEnvelope(RUN_CATALOG_BODY, "2026-12-04T10:00:00.000Z")) as Record<string, unknown>;
      envelope.sha256 = "0".repeat(64);
      writeRunSnapshot(dir, runId, "go-catalog-2026-12-04.json", `${JSON.stringify(envelope, null, 2)}\n`);
    }],
    ["an extra envelope key", 0, (dir, runId) => {
      const envelope = JSON.parse(snapshotEnvelope(RUN_CATALOG_BODY, "2026-12-04T10:00:00.000Z")) as Record<string, unknown>;
      envelope.note = "extra";
      writeRunSnapshot(dir, runId, "go-catalog-2026-12-04.json", `${JSON.stringify(envelope, null, 2)}\n`);
    }],
    ["a file-name date that differs from fetched_at", 0, (dir, runId) => {
      writeRunSnapshot(dir, runId, "go-catalog-2026-12-05.json", snapshotEnvelope(RUN_CATALOG_BODY, "2026-12-04T10:00:00.000Z"));
    }],
    ["a symlinked snapshot entry", 0, (dir, runId) => {
      const artifacts = join(dir, "runs", runId, "artifacts");
      mkdirSync(artifacts, { recursive: true });
      const target = join(dir, "valid-envelope.json");
      writeFileSync(target, snapshotEnvelope(RUN_CATALOG_BODY, "2026-12-04T10:00:00.000Z"));
      symlinkSync(target, join(artifacts, "go-catalog-2026-12-04.json"));
    }],
    ["an impossible calendar timestamp", 0, (dir, runId) => {
      writeRunSnapshot(dir, runId, "go-catalog-2026-03-02.json", snapshotEnvelope(RUN_CATALOG_BODY, "2026-02-30T10:00:00Z"));
    }],
  ];

  for (const [label, , stage] of PARITY) {
    it(`matches the loader for ${label} in an isolated run dir`, () => {
      const dir = makeTempTree("go-esd-parity-");
      try {
        stage(dir, "run-parity");
        const { value, error } = callNewestSnapshotSource(dir);
        expect(error, `the exporter helper failed: ${error}`).toBeNull();
        expect(value, `${label} must be ignored like the loader ignores it`).toBeNull();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 120_000);
  }
});

describe("export-site-data publish step (RA-10)", () => {
  function runExporterMain(dir: string, withSnapshot: boolean, rawBody: string = RUN_CATALOG_BODY): { source: string | null; retrieved: string | null; frozenSource: string; frozenRetrieved: string } {
    const harness = join(dir, "harness");
    mkdirSync(join(harness, "tests"), { recursive: true });
    writeFileSync(join(harness, "export-site-data.py"), readFileSync(resolve(HARNESS, "export-site-data.py"), "utf8"));
    const frozen = readFileSync(resolve(HARNESS, "go-pricing.json"), "utf8");
    writeFileSync(join(harness, "go-pricing.json"), frozen);
    writeFileSync(join(harness, "tests", "criteria.ts"), readFileSync(resolve(HARNESS, "tests", "criteria.ts"), "utf8"));
    mkdirSync(join(dir, "docs", "assets", "data"), { recursive: true });
    mkdirSync(join(dir, "runs"), { recursive: true });
    if (withSnapshot) {
      const artifacts = join(dir, "runs", "run-a", "artifacts");
      mkdirSync(artifacts, { recursive: true });
      writeFileSync(join(artifacts, "go-catalog-2026-12-04.json"), snapshotEnvelope(rawBody, "2026-12-04T10:00:00.000Z"));
    }
    const runner = join(dir, "runmain.py");
    writeFileSync(runner, `import importlib.util, sys
spec = importlib.util.spec_from_file_location("esd", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
mod.main()
`);
    const result = spawnSync("python3", ["-I", runner, join(harness, "export-site-data.py")], {
      cwd: dir, encoding: "utf8", timeout: 120_000, maxBuffer: 8 * 1024 * 1024,
    });
    expect(result.status, `the exporter failed: ${result.stderr.slice(-500)}`).toBe(0);
    const payload = JSON.parse(readFileSync(join(dir, "docs", "assets", "data", "benchmark.json"), "utf8")) as {
      pricing: { source: string | null; retrieved: string | null };
    };
    const frozenPricing = JSON.parse(frozen) as { source: string; retrieved: string };
    return {
      source: payload.pricing.source,
      retrieved: payload.pricing.retrieved,
      frozenSource: frozenPricing.source,
      frozenRetrieved: frozenPricing.retrieved,
    };
  }

  it("publishes the valid snapshot url and fetched_at as pricing.source and pricing.retrieved", () => {
    const dir = makeTempTree("go-esd-main-");
    try {
      const out = runExporterMain(dir, true);
      expect(out.source).toBe(GO_CATALOG_URL);
      expect(out.retrieved).toBe("2026-12-04T10:00:00.000Z");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("publishes the snapshot url and fetched_at when the raw body holds an escaped lone surrogate (RA-19/RB-5/RC-8)", () => {
    const dir = makeTempTree("go-esd-main-surrogate-");
    try {
      const out = runExporterMain(dir, true, ESCAPED_SURROGATE_BODY);
      expect(out.source, "the run snapshot must feed pricing.source").toBe(GO_CATALOG_URL);
      expect(out.retrieved, "the run snapshot must feed pricing.retrieved").toBe("2026-12-04T10:00:00.000Z");
      expect(out.source, "the frozen source must not be published").not.toBe(out.frozenSource);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("keeps the frozen source and retrieved when no snapshot exists", () => {
    const dir = makeTempTree("go-esd-main-frozen-");
    try {
      const out = runExporterMain(dir, false);
      expect(out.source).toBe(out.frozenSource);
      expect(out.retrieved).toBe(out.frozenRetrieved);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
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
