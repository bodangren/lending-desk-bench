import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";

const HARNESS = resolve(import.meta.dirname, "../..");
const roots: string[] = [];
const strayPids: number[] = [];

afterAll(() => {
  for (const root of roots) {
    for (const name of ["run-pid", "server-pid", "child-pid", "export-pid"]) {
      const pid = readPid(join(root, name));
      if (pid) strayPids.push(pid);
    }
  }
  for (const pid of strayPids) {
    try { process.kill(pid, "SIGKILL"); } catch {}
  }
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForExit(pid: number, ms = 1500): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (!alive(pid)) return true;
    await new Promise((done) => setTimeout(done, 25));
  }
  return !alive(pid);
}

function readPid(path: string): number | null {
  try {
    const value = Number(readFileSync(path, "utf8").trim());
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

type Mode = "server" | "export-hang" | "server-export-hang";

function fixture(mode: Mode, agentTimeout: string) {
  const root = mkdtempSync(join(tmpdir(), "opencode-entry-timeout-"));
  roots.push(root);
  const configPath = join(root, "config", "opencode.json");
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify({
    $schema: "https://opencode.ai/config.json",
    model: "opencode-go/expiry-test",
    permissions: [],
  }) + "\n");
  const workspace = join(root, "workspace");
  const tmpRoot = join(root, "tmp");
  const bin = join(root, "bin");
  for (const dir of [workspace, tmpRoot, bin]) mkdirSync(dir, { recursive: true });
  const runPidFile = join(root, "run-pid");
  const portFile = join(root, "server-port");
  const serverPidFile = join(root, "server-pid");
  const childPidFile = join(root, "child-pid");
  const readyFile = join(root, "server-ready");
  const exportPidFile = join(root, "export-pid");
  const serverCode = [
    "const fs = require('node:fs');",
    "const http = require('node:http');",
    "process.on('SIGTERM', () => {});",
    "const server = http.createServer((req, res) => { res.end('ok'); });",
    "server.listen(0, '127.0.0.1', () => {",
    `  fs.writeFileSync(${JSON.stringify(portFile)}, String(server.address().port));`,
    `  fs.writeFileSync(${JSON.stringify(serverPidFile)}, String(process.pid));`,
    "});",
    "setInterval(() => {}, 1000);",
  ].join("\n");
  const childCode = [
    "const fs = require('node:fs');",
    "process.on('SIGTERM', () => {});",
    `fs.writeFileSync(${JSON.stringify(childPidFile)}, String(process.pid));`,
    "setInterval(() => {}, 1000);",
  ].join("\n");
  const fakeOpencode = join(bin, "opencode");
  const fakeScript = `#!${process.execPath}
const fs = require("node:fs");
const cp = require("node:child_process");
const argv = process.argv.slice(2);
if (argv[0] === "run") {
  fs.writeFileSync(${JSON.stringify(runPidFile)}, String(process.pid));
  const mode = ${JSON.stringify(mode)};
  fs.writeFileSync(${JSON.stringify(join(workspace, "candidate-partial.txt"))}, "partial candidate work\\n");
  if (mode !== "export-hang") {
    cp.spawn(process.execPath, ["-e", ${JSON.stringify(serverCode)}], { stdio: "ignore" });
    cp.spawn(process.execPath, ["-e", ${JSON.stringify(childCode)}], { stdio: "ignore" });
    process.on("SIGTERM", () => {});
    const markReady = () => {
      if (fs.existsSync(${JSON.stringify(portFile)}) && fs.existsSync(${JSON.stringify(childPidFile)})) {
        fs.writeFileSync(${JSON.stringify(readyFile)}, "ready");
        return;
      }
      setTimeout(markReady, 20);
    };
    markReady();
    setInterval(() => {}, 1000);
  } else {
    process.stdout.write(JSON.stringify({ type: "text", part: { text: "synthetic" } }) + "\\n");
    process.exit(0);
  }
} else if (argv[0] === "session" && argv[1] === "list") {
  process.stdout.write(JSON.stringify([{ id: "session-expiry" }]) + "\\n");
  process.exit(0);
} else if (argv[0] === "session" && argv[1] === "export") {
  fs.writeFileSync(${JSON.stringify(exportPidFile)}, String(process.pid));
  if (${JSON.stringify(mode)} !== "server") {
    process.on("SIGTERM", () => {});
    setInterval(() => {}, 1000);
  } else {
    process.stdout.write(JSON.stringify({ info: { id: "session-expiry", tokens: { input: 3, output: 9 } }, messages: [] }) + "\\n");
    process.exit(0);
  }
} else if (argv[0] === "auth" && argv[1] === "import") {
  process.exit(0);
} else {
  process.exit(96);
}
`;
  writeFileSync(fakeOpencode, fakeScript, { mode: 0o755 });
  chmodSync(fakeOpencode, 0o755);
  const entrySource = readFileSync(resolve(HARNESS, "opencode-entry.sh"), "utf8");
  const script = join(root, "entry.sh");
  const translated = entrySource.replace(/\/config\/opencode\.json|\/workspace|\/tmp/g, (match) => {
    if (match === "/config/opencode.json") return configPath;
    if (match === "/workspace") return workspace;
    return tmpRoot;
  });
  writeFileSync(script, translated, { mode: 0o755 });
  const env = {
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    AGENT_TIMEOUT: agentTimeout,
  };
  return {
    root, workspace, portFile, serverPidFile, childPidFile, readyFile, exportPidFile,
    run() {
      const started = Date.now();
      const result = spawnSync("/bin/bash", [script], {
        cwd: workspace, env, input: "{}", encoding: "utf8", timeout: 12_000, maxBuffer: 8 * 1024 * 1024,
      });
      return { ...result, elapsedMs: Date.now() - started };
    },
  };
}

describe("opencode entry timeout bounds", () => {
  it("bounds a waiting agent and its server and TERM-resistant child, keeps candidate files, and exports the session", async () => {
    const f = fixture("server", "2");
    const result = f.run();
    expect(result.error, "the entry script must not hang past AGENT_TIMEOUT").toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(124);
    expect(result.elapsedMs).toBeLessThan(9000);
    expect(readFileSync(join(f.workspace, "candidate-partial.txt"), "utf8")).toBe("partial candidate work\n");
    const exportPath = join(f.workspace, ".opencode-session-export.json");
    expect(existsSync(exportPath), "the timed-out run must keep its session export").toBe(true);
    expect(JSON.parse(readFileSync(exportPath, "utf8"))).toMatchObject({
      info: { id: "session-expiry", tokens: { input: 3, output: 9 } },
    });
    expect(result.stdout).toContain("--- opencode-session-export-begin ---");
    expect(result.stdout).toContain("--- opencode-session-export-end ---");
    const port = Number(readFileSync(f.portFile, "utf8").trim());
    expect(Number.isInteger(port) && port > 0, "the synthetic server must have started").toBe(true);
    const serverPid = readPid(f.serverPidFile);
    const childPid = readPid(f.childPidFile);
    expect(serverPid, "the synthetic server pid must exist").not.toBeNull();
    expect(childPid, "the TERM-resistant child pid must exist").not.toBeNull();
    if (serverPid) strayPids.push(serverPid);
    if (childPid) strayPids.push(childPid);
    expect(await waitForExit(serverPid!), "the local server must not survive the timeout").toBe(true);
    expect(await waitForExit(childPid!), "the TERM-resistant child must not survive the timeout").toBe(true);
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();
  });

  it("bounds a hanging session export without leaving export processes behind", async () => {
    const f = fixture("export-hang", "2");
    const result = f.run();
    expect(result.error, "the session export must be bounded").toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).not.toBe(0);
    expect(result.elapsedMs).toBeLessThan(9000);
    expect(existsSync(join(f.workspace, "candidate-partial.txt")), "the candidate work stays available").toBe(true);
    const exportPid = readPid(f.exportPidFile);
    expect(exportPid, "the synthetic export pid must exist").not.toBeNull();
    if (exportPid) strayPids.push(exportPid);
    expect(await waitForExit(exportPid!), "the hung export command must not survive").toBe(true);
  });

  it("keeps the timeout result code when the session export also fails", async () => {
    const f = fixture("server-export-hang", "2");
    const result = f.run();
    expect(result.error, "the entry script must finish when both agent and export are bounded").toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(124);
    expect(result.elapsedMs).toBeLessThan(11000);
    expect(readFileSync(join(f.workspace, "candidate-partial.txt"), "utf8")).toBe("partial candidate work\n");
    expect(existsSync(join(f.workspace, ".opencode-session-export.json"))).toBe(false);
    for (const file of [f.serverPidFile, f.childPidFile, f.exportPidFile]) {
      const pid = readPid(file);
      expect(pid, `${file} must record a pid`).not.toBeNull();
      if (pid) strayPids.push(pid);
      expect(await waitForExit(pid!), "no synthetic process may survive").toBe(true);
    }
  });
});
