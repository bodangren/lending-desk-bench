import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

/**
 * Phase 4b Red of the public Go catalog track (go_catalog_20261203).
 *
 * The file holds the NET_GUARD cases of the Phase 4 acceptance finding F4.
 * The guard is the `node --import` preload
 * `tests/meta/fixtures/go-catalog/deny-fetch.mjs` (test-strategy.md section 3,
 * lines 71-73). It makes every fetch to a non-loopback host throw
 * `network access in test`. A loopback host and a `file:` URL pass to the
 * original fetch.
 *
 * Every child runs offline. A case never reaches the network: the guard
 * throws before it opens a socket, and the child script checks that the guard
 * loaded before it calls fetch. The spawn carries a fresh environment with no
 * `BENCH_TRACK`, no `GO_TEST_*`, and no inherited `NODE_OPTIONS`
 * (anti-pattern A11). No case reads an archived track path (anti-pattern A9).
 */

const HARNESS = resolve(import.meta.dirname, "../..");
const GUARD = join(HARNESS, "tests/meta/fixtures/go-catalog/deny-fetch.mjs");
const RUN_WIRING_TEST = "tests/meta/go-catalog-run-wiring.test.ts";

/**
 * The child script. It prints one line:
 * - `NO-GUARD` when the preload did not load, so a broken guard never reaches
 *   the network;
 * - `BLOCKED` when the guard threw `network access in test`;
 * - `ALLOWED <body>` when the original fetch answered;
 * - `PASSED-THROUGH <error name>` when the original fetch threw its own error.
 */
const CHILD_SCRIPT = `const target = process.argv[2];
if (!globalThis.__denyFetchGuard) {
  console.log("NO-GUARD");
  process.exit(0);
}
try {
  const response = await fetch(target);
  const body = await response.text();
  console.log("ALLOWED " + body.trim());
} catch (error) {
  if (error && error.message === "network access in test") {
    console.log("BLOCKED");
    process.exit(0);
  }
  console.log("PASSED-THROUGH " + (error && error.name ? error.name : "Error"));
}
`;

function makeTempTree(): string {
  return mkdtempSync(join(tmpdir(), "go-net-guard-"));
}

/** A fresh spawn environment. The only NODE_OPTIONS is the guard preload. */
function childEnv(home: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: home,
    LANG: "C.UTF-8",
    TMPDIR: process.env.TMPDIR ?? "/tmp",
    NODE_OPTIONS: `--import ${GUARD}`,
    ...extra,
  };
}

/**
 * Runs the child script under the guard preload and returns its stdout.
 * The spawn is asynchronous, so the loopback server of the test process keeps
 * answering while the child runs.
 */
async function runGuarded(target: string, dir: string): Promise<{ stdout: string; stderr: string; status: number | null }> {
  const script = join(dir, "probe.mjs");
  writeFileSync(script, CHILD_SCRIPT);
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [script, target], {
      cwd: dir,
      env: childEnv(dir),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += String(chunk); });
    child.stderr.on("data", (chunk) => { stderr += String(chunk); });
    const timer = setTimeout(() => { child.kill("SIGKILL"); }, 60_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolveRun({ stdout, stderr, status: code });
    });
  });
}

/** The colored output of vitest, without the color escapes. */
const ANSI = /\u001b\[[0-9;]*m/g;

describe("NET_GUARD deny-fetch preload", () => {
  it("blocks a fetch to a non-loopback host", async () => {
    const dir = makeTempTree();
    try {
      const result = await runGuarded("https://example.com/", dir);
      expect(result.status, `the probe must exit 0\nstderr: ${result.stderr}`).toBe(0);
      expect(result.stdout, "the guard must throw network access in test").toBe("BLOCKED\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("passes a loopback fetch to the original fetch", async () => {
    const dir = makeTempTree();
    const server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("pong");
    });
    try {
      await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
      const address = server.address() as AddressInfo;
      const result = await runGuarded(`http://127.0.0.1:${address.port}/ping`, dir);
      expect(result.status, `the probe must exit 0\nstderr: ${result.stderr}`).toBe(0);
      expect(result.stdout, "the guard must pass a loopback fetch").toBe("ALLOWED pong\n");
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("passes a file URL to the original fetch", async () => {
    const dir = makeTempTree();
    try {
      const file = join(dir, "fixture.txt");
      writeFileSync(file, "file-body\n");
      const result = await runGuarded(`file://${file}`, dir);
      expect(result.status, `the probe must exit 0\nstderr: ${result.stderr}`).toBe(0);
      expect(result.stdout, "the guard must pass a file URL to the original fetch")
        .toBe("PASSED-THROUGH TypeError\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("keeps a run.sh-driving meta test green under the guard", () => {
    const dir = makeTempTree();
    try {
      const marker = join(dir, "guard-loads.log");
      const resultFile = join(dir, "results.json");
      const result = spawnSync(join(HARNESS, "node_modules/.bin/vitest"), ["run", RUN_WIRING_TEST, "--maxWorkers=1", "--no-color"], {
        cwd: HARNESS,
        env: childEnv(dir, {
          BENCH_META: "1",
          RESULT_FILE: resultFile,
          DENY_FETCH_MARKER_FILE: marker,
        }),
        encoding: "utf8",
        timeout: 600_000,
        maxBuffer: 16 * 1024 * 1024,
      });
      const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.replace(ANSI, "");
      expect(result.status, `the run.sh-driving test must pass under the guard\n${output.slice(-2000)}`).toBe(0);
      const files = /^\s*Test Files\s+([0-9]+) passed \(([0-9]+)\)\s*$/m.exec(output);
      expect(files, `the summary must name the test files\n${output.slice(-2000)}`).not.toBeNull();
      expect(files![1], "the run.sh-driving test file passes").toBe("1");
      expect(files![2], "the run.sh-driving test file is the only file").toBe("1");
      const tests = /^\s*Tests\s+([0-9]+) passed \(([0-9]+)\)\s*$/m.exec(output);
      expect(tests, `the summary must name the tests\n${output.slice(-2000)}`).not.toBeNull();
      expect(tests![1], "every test of the file passes").toBe(tests![2]);
      expect(Number(tests![1]), "the file holds at least one test").toBeGreaterThan(0);
      expect(output, "no child of the guarded run reached the network").not.toContain("network access in test");
      const loads = readFileSync(marker, "utf8").split("\n").filter((line) => line === "deny-fetch: loaded");
      expect(loads.length, "the guard loaded inside the guarded run").toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
