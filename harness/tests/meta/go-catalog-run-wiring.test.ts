import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { prepareOpencodeRun, HARNESS } from "./opencode-run-fixtures";
import { goPreflightEnv, readFetchLog, RUN_CATALOG_BODY, SERVED_FILE } from "./go-catalog-fixtures";

/**
 * Phase 4 Red run wiring of the public Go catalog track
 * (go_catalog_20261203, test-strategy section 10.3).
 *
 * The tests run the real `run.sh` through `prepareOpencodeRun` (fake Podman
 * recorder, fake `opencode`) with `goPreflightEnv()`. The old `run.sh`
 * ignores the preflight seam variables, so at the phase base every case that
 * needs the preflight fails for the missing behavior, and the non-Go cases
 * pass as guards. No case touches the network: the fetch stub preload serves
 * `run-catalog.json`.
 */

const STALE = "go-catalog-2000-01-01.json";

function makeTempTree(): string {
  return mkdtempSync(join(tmpdir(), "go-wiring-"));
}

function snapshotNames(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.startsWith("go-catalog-") && name.endsWith(".json")).sort();
}

describe("run.sh Go preflight wiring", () => {
  it("resets the stale snapshot, runs the preflight, and starts the model after the snapshot exists", async () => {
    const logDir = makeTempTree();
    const fetchLog = join(logDir, "fetch.log");
    const fixture = prepareOpencodeRun("b");
    try {
      mkdirSync(fixture.out, { recursive: true });
      writeFileSync(join(fixture.out, STALE), '{"stale": true}\n');
      Object.assign(fixture.env, goPreflightEnv({ fetchLog }));
      const result = fixture.execute();
      const stderr = result.stderr ?? "";
      const calls = readFetchLog(fetchLog);
      expect(calls.length, `the preflight made ${calls.length} fetch calls`).toBe(1);
      expect(calls[0].auth).toBe(false);
      const names = snapshotNames(fixture.out);
      expect(names, `the artifacts hold ${JSON.stringify(names)}`).toHaveLength(1);
      expect(names[0]).not.toBe(STALE);
      const envelope = JSON.parse(readFileSync(join(fixture.out, names[0]), "utf8")) as Record<string, unknown>;
      expect(envelope.raw_body).toBe(RUN_CATALOG_BODY);
      expect(existsSync(join(fixture.temp, "podman-started")), `the model did not start: ${stderr.slice(-400)}`).toBe(true);
    } finally {
      fixture.cleanup();
      rmSync(logDir, { recursive: true, force: true });
    }
  }, 180_000);

  it("stops the run with exit 2 on an HTTP 404 and never starts the container", async () => {
    const logDir = makeTempTree();
    const fixture = prepareOpencodeRun("b");
    try {
      Object.assign(fixture.env, goPreflightEnv({ fetchLog: join(logDir, "fetch.log"), fetchMode: "status:404" }));
      const result = fixture.execute();
      expect(result.status, `stderr: ${(result.stderr ?? "").slice(-400)}`).toBe(2);
      expect((result.stderr ?? "") + (result.stdout ?? "")).toContain("GO_RUN_PREFLIGHT_ERROR");
      expect(snapshotNames(fixture.out)).toEqual([]);
      expect(existsSync(join(fixture.temp, "podman-started")), "the agent container started").toBe(false);
    } finally {
      fixture.cleanup();
      rmSync(logDir, { recursive: true, force: true });
    }
  }, 180_000);

  it("stops the run with exit 2 for a model the catalog does not hold", async () => {
    const logDir = makeTempTree();
    const fixture = prepareOpencodeRun("b");
    try {
      Object.assign(fixture.env, goPreflightEnv({ fetchLog: join(logDir, "fetch.log") }));
      const result = fixture.execute("mimo-v2.5");
      expect(result.status, `stderr: ${(result.stderr ?? "").slice(-400)}`).toBe(2);
      expect((result.stderr ?? "") + (result.stdout ?? "")).toContain("GO_RUN_PREFLIGHT_ERROR");
      expect(snapshotNames(fixture.out)).toEqual([]);
      expect(existsSync(join(fixture.temp, "podman-started")), "the agent container started").toBe(false);
    } finally {
      fixture.cleanup();
      rmSync(logDir, { recursive: true, force: true });
    }
  }, 180_000);

  it("stops the run with exit 2 for a priced model the served list does not hold", async () => {
    const logDir = makeTempTree();
    const fixture = prepareOpencodeRun("b");
    try {
      // grok-4.7 sits in run-catalog.json but not in go-served-week.txt.
      Object.assign(fixture.env, goPreflightEnv({ fetchLog: join(logDir, "fetch.log") }));
      const result = fixture.execute("grok-4.7");
      expect(result.status, `stderr: ${(result.stderr ?? "").slice(-400)}`).toBe(2);
      expect((result.stderr ?? "") + (result.stdout ?? "")).toContain("GO_RUN_PREFLIGHT_ERROR");
      expect(snapshotNames(fixture.out)).toEqual([]);
      expect(existsSync(join(fixture.temp, "podman-started")), "the agent container started").toBe(false);
    } finally {
      fixture.cleanup();
      rmSync(logDir, { recursive: true, force: true });
    }
  }, 180_000);

  it("runs no fetch for the local provider", async () => {
    const logDir = makeTempTree();
    const fetchLog = join(logDir, "fetch.log");
    const fixture = prepareOpencodeRun("b");
    try {
      Object.assign(fixture.env, goPreflightEnv({ fetchLog }));
      // The fixture's execute() pins the opencode-go provider, so the local
      // route calls run.sh directly with the same environment.
      const result = spawnSync("bash", [join(HARNESS, "run.sh"), "local", fixture.model, "b", fixture.id], {
        cwd: HARNESS,
        env: fixture.env,
        encoding: "utf8",
        timeout: 120_000,
        maxBuffer: 8 * 1024 * 1024,
      });
      expect(readFetchLog(fetchLog), `the local provider must not fetch the catalog (exit ${result.status})`).toEqual([]);
    } finally {
      fixture.cleanup();
      rmSync(logDir, { recursive: true, force: true });
    }
  }, 180_000);

  it("keeps the preflight running when the served-file seam is absent", async () => {
    const logDir = makeTempTree();
    const fetchLog = join(logDir, "fetch.log");
    const fixture = prepareOpencodeRun("b");
    const week = `test-${fixture.id}`;
    const served = join(HARNESS, "..", "reports", `go-served-${week}.txt`);
    try {
      Object.assign(fixture.env, goPreflightEnv({ fetchLog }));
      delete fixture.env.BENCH_GO_SERVED_FILE;
      fixture.env.WEEK = week;
      writeFileSync(served, readFileSync(SERVED_FILE), { flag: "wx" });
      const result = fixture.execute();
      expect(result.status).toBeDefined();
      expect(readFetchLog(fetchLog).length, "the seam must not skip the preflight").toBeGreaterThanOrEqual(1);
    } finally {
      rmSync(served, { force: true });
      fixture.cleanup();
      rmSync(logDir, { recursive: true, force: true });
    }
  }, 180_000);
});
