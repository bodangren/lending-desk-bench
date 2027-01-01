import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { cliEnv, RUN_CATALOG_BODY, SERVED_FILE } from "./go-catalog-fixtures";

/**
 * Phase 4b Red of the public Go catalog track (go_catalog_20261203).
 *
 * The file holds the NET_GUARD cases of the Phase 4 acceptance finding F4.
 * The guard is the `node --import` preload
 * `tests/meta/fixtures/go-catalog/deny-fetch.mjs` (test-strategy.md section 3,
 * lines 71-73). It makes every fetch to a non-loopback host throw
 * `network access in test`. It also checks every redirect destination and
 * refuses a direct non-loopback request on `node:http` and `node:https`. A
 * loopback host and a `file:` URL pass to the original implementation.
 *
 * The guard covers only those entry points. Raw `node:net` or `node:tls`
 * sockets, other HTTP clients, child processes without the preload, DNS
 * lookups, and native addons are outside its limits. The offline fetch stub
 * preload imports the guard first, then replaces `globalThis.fetch`; the stub
 * is the no-network boundary of the preflight child. The guard marker proves
 * that the preload reached the child process.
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

/**
 * The redirect child script. The capability check keeps the Red run offline
 * before the guard implements redirect destination checks.
 */
const REDIRECT_CHILD_SCRIPT = `const target = process.argv[2];
if (!globalThis.__denyFetchGuard) {
  console.log("NO-GUARD");
  process.exit(0);
}
if (!globalThis.__denyFetchGuard.redirects) {
  console.log("NO-REDIRECT-GUARD");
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

/**
 * The direct HTTPS child script. The capability check keeps the Red run
 * offline before the guard wraps the node:https entry points.
 */
const DIRECT_HTTPS_CHILD_SCRIPT = `import https from "node:https";
const target = process.argv[2];
if (!globalThis.__denyFetchGuard) {
  console.log("NO-GUARD");
  process.exit(0);
}
if (!globalThis.__denyFetchGuard.directHttps) {
  console.log("NO-DIRECT-HTTPS-GUARD");
  process.exit(0);
}
function report(message) {
  console.log(message);
  process.exit(0);
}
try {
  const request = https.get(target, () => report("ALLOWED"));
  request.on("error", (error) => {
    if (error && error.message === "network access in test") report("BLOCKED");
    else report("PASSED-THROUGH " + (error && error.name ? error.name : "Error"));
  });
  setTimeout(() => report("TIMEOUT"), 5000).unref();
} catch (error) {
  if (error && error.message === "network access in test") report("BLOCKED");
  else report("PASSED-THROUGH " + (error && error.name ? error.name : "Error"));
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
async function runGuarded(
  target: string,
  dir: string,
  scriptSource: string = CHILD_SCRIPT,
): Promise<{ stdout: string; stderr: string; status: number | null }> {
  const script = join(dir, "probe.mjs");
  writeFileSync(script, scriptSource);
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

  it("blocks a loopback redirect to a non-loopback HTTPS host", async () => {
    const dir = makeTempTree();
    const server = createServer((request, response) => {
      if (request.url === "/to-external") {
        response.writeHead(302, { location: "https://example.com/elsewhere" });
        response.end();
        return;
      }
      response.writeHead(404);
      response.end();
    });
    try {
      await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
      const address = server.address() as AddressInfo;
      const result = await runGuarded(
        `http://127.0.0.1:${address.port}/to-external`,
        dir,
        REDIRECT_CHILD_SCRIPT,
      );
      expect(result.status, `the probe must exit 0\nstderr: ${result.stderr}`).toBe(0);
      expect(result.stdout, "the guard must block the redirect destination").toBe("BLOCKED\n");
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("follows a loopback redirect to a loopback destination", async () => {
    const dir = makeTempTree();
    const server = createServer((request, response) => {
      if (request.url === "/start") {
        response.writeHead(302, { location: "/final" });
        response.end();
        return;
      }
      if (request.url === "/final") {
        response.writeHead(200, { "content-type": "text/plain" });
        response.end("redirect-pong");
        return;
      }
      response.writeHead(404);
      response.end();
    });
    try {
      await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
      const address = server.address() as AddressInfo;
      const result = await runGuarded(
        `http://127.0.0.1:${address.port}/start`,
        dir,
        REDIRECT_CHILD_SCRIPT,
      );
      expect(result.status, `the probe must exit 0\nstderr: ${result.stderr}`).toBe(0);
      expect(result.stdout, "the guard must follow an allowed loopback redirect").toBe("ALLOWED redirect-pong\n");
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("blocks a direct HTTPS request through node:https", async () => {
    const dir = makeTempTree();
    try {
      const result = await runGuarded("https://example.com/", dir, DIRECT_HTTPS_CHILD_SCRIPT);
      expect(result.status, `the probe must exit 0\nstderr: ${result.stderr}`).toBe(0);
      expect(result.stdout, "the guard must block a direct node:https request").toBe("BLOCKED\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("loads the guard preload inside the spawned preflight child", () => {
    const dir = makeTempTree();
    try {
      const marker = join(dir, "guard-loads.log");
      const processLog = join(dir, "guard-processes.jsonl");
      const runDir = join(dir, "run");
      const result = spawnSync(
        join(HARNESS, "node_modules/.bin/tsx"),
        [
          join(HARNESS, "go-catalog.ts"),
          "preflight",
          "--model",
          "deepseek-v4.1-flash",
          "--run-dir",
          runDir,
          "--served-file",
          SERVED_FILE,
        ],
        {
          cwd: HARNESS,
          env: cliEnv({
            home: dir,
            fetchMode: "ok",
            fetchBody: RUN_CATALOG_BODY,
            fetchLog: join(dir, "fetch.log"),
            extra: {
              DENY_FETCH_MARKER_FILE: marker,
              DENY_FETCH_PROCESS_LOG: processLog,
            },
          }),
          encoding: "utf8",
          timeout: 120_000,
          maxBuffer: 8 * 1024 * 1024,
        },
      );
      expect(result.status, `the preflight child must pass under the stub\n${(result.stderr ?? "").slice(-1000)}`).toBe(0);
      expect(result.stderr ?? "", "the preflight child must report success").toContain("go-catalog: preflight ok");
      const loads = existsSync(marker)
        ? readFileSync(marker, "utf8").split("\n").filter((line) => line === "deny-fetch: loaded")
        : [];
      expect(loads.length, "the guard preload must load in the preflight process tree").toBeGreaterThan(0);
      const processes = existsSync(processLog)
        ? readFileSync(processLog, "utf8")
            .split("\n")
            .filter((line) => line.trim() !== "")
            .map((line) => JSON.parse(line) as { pid: number; argv: string[] })
        : [];
      const child = processes.find((entry) =>
        entry.argv[1] === join(HARNESS, "go-catalog.ts") && entry.argv[2] === "preflight");
      expect(
        child,
        `the spawned preflight child must load the guard preload; processes=${JSON.stringify(processes)}`,
      ).toBeDefined();
      expect(loads.length, "each loaded process writes one marker line").toBe(processes.length);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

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
