import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";

const HARNESS = resolve(import.meta.dirname, "../..");
const SECRET = "NOT-A-REAL-V2-ENTRY-KEY-0001";
const FOREIGN = "NOT-A-REAL-FOREIGN-ENTRY-KEY-0002";
const ROOT = resolve(HARNESS, "..");
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string): void => {
    let names: string[];
    try {
      names = readdirSync(current).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const full = join(current, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(full);
    }
  };
  walk(dir);
  return out;
}

function filesHolding(dir: string, needle: string): string[] {
  return filesUnder(dir).filter((file) => {
    try { return readFileSync(file, "utf8").includes(needle); } catch { return false; }
  });
}

function fixture(configText: string | null) {
  const root = mkdtempSync(join(tmpdir(), "provider-v2-entry-"));
  roots.push(root);
  const configPath = join(root, "config", "opencode.json");
  mkdirSync(dirname(configPath), { recursive: true });
  if (configText !== null) writeFileSync(configPath, configText);
  const workspace = join(root, "workspace");
  const tmpRoot = join(root, "tmp");
  const bin = join(root, "bin");
  for (const dir of [workspace, tmpRoot, bin]) mkdirSync(dir, { recursive: true });
  const capture = join(root, "capture.json");
  const log = join(root, "calls.jsonl");
  const fakeOpencode = join(bin, "opencode");
  writeFileSync(fakeOpencode, `#!${process.execPath}
const fs = require("node:fs");
const argv = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv, config: process.env.OPENCODE_CONFIG || "" }) + "\\n");
if (argv[0] === "run") {
  const path = process.env.OPENCODE_CONFIG || "";
  let doc = null, mode = null;
  try { doc = JSON.parse(fs.readFileSync(path, "utf8")); mode = fs.statSync(path).mode & 0o777; } catch {}
  fs.writeFileSync(${JSON.stringify(capture)}, JSON.stringify({ doc, mode, argv, config_path: path }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "text", part: { text: "synthetic" } }) + "\\n");
  process.exit(0);
}
if (argv[0] === "session" && argv[1] === "list") {
  process.stdout.write(JSON.stringify([{ id: "session-v2-entry" }]) + "\\n");
  process.exit(0);
}
if (argv[0] === "session" && argv[1] === "export") {
  process.stdout.write(JSON.stringify({ info: { id: "session-v2-entry", tokens: { input: 1, output: 1 } }, messages: [] }) + "\\n");
  process.exit(0);
}
if (argv[0] === "auth" && argv[1] === "import") process.exit(0);
process.exit(96);
`, { mode: 0o755 });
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
    AGENT_TIMEOUT: "5",
  };
  return {
    root, configPath, workspace, tmpRoot, capture, log,
    run(payload: unknown) {
      return spawnSync("/bin/bash", [script], {
        cwd: workspace, env, input: JSON.stringify(payload), encoding: "utf8", timeout: 15_000, maxBuffer: 8 * 1024 * 1024,
      });
    },
    calls(): Array<{ argv: string[]; config: string }> {
      if (!existsSync(log)) return [];
      return readFileSync(log, "utf8").trim().split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as { argv: string[]; config: string });
    },
  };
}

const PERMISSIONS = [
  { action: "question", resource: "*", effect: "deny" },
  { action: "websearch", resource: "*", effect: "deny" },
  { action: "subagent", resource: "*", effect: "deny" },
  { action: "read", resource: "/tmp/data/**", effect: "deny" },
  { action: "edit", resource: "/tmp/data/**", effect: "deny" },
  { action: "skill", resource: "*", effect: "deny" },
];

function validConfig(model = "openkodo/muse-ember-1.1") {
  return {
    $schema: "https://opencode.ai/config.json",
    model,
    permissions: PERMISSIONS,
    providers: {
      openkodo: {
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: "https://api.openkodo.ai/v1" },
      },
      foreign: {
        settings: { baseURL: "https://foreign.example/v1", apiKey: FOREIGN },
      },
    },
  };
}

const PAYLOAD = {
  schema: 1,
  kind: "provider-config",
  provider: "openkodo",
  settings: { apiKey: SECRET },
};

describe("V2 provider config entry", () => {
  it("checks the payload provider, keeps endpoints and permissions, and applies the key in a private config", () => {
    const f = fixture(JSON.stringify(validConfig()));
    const result = f.run(PAYLOAD);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(existsSync(f.capture), "the fake OpenCode run must see the private config").toBe(true);
    const capture = JSON.parse(readFileSync(f.capture, "utf8")) as {
      doc: Record<string, unknown>;
      mode: number;
      argv: string[];
      config_path: string;
    };
    expect(capture.doc).toMatchObject({
      $schema: "https://opencode.ai/config.json",
      model: "openkodo/muse-ember-1.1",
      permissions: PERMISSIONS,
      providers: {
        openkodo: {
          package: "@opencode/ai/providers/openai-compatible",
          settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: SECRET },
        },
        foreign: {
          settings: { baseURL: "https://foreign.example/v1", apiKey: FOREIGN },
        },
      },
    });
    expect((capture.doc as { permissions?: unknown }).permissions).toEqual(PERMISSIONS);
    expect(capture.mode).toBe(0o600);
    expect(capture.config_path.startsWith(f.tmpRoot)).toBe(true);
    expect(capture.argv.slice(capture.argv.indexOf("--model"), capture.argv.indexOf("--model") + 2)).toEqual([
      "--model", "openkodo/muse-ember-1.1",
    ]);
    expect(result.stdout + result.stderr).not.toContain(SECRET);
    expect(result.stdout + result.stderr).not.toContain(FOREIGN);
    expect(filesHolding(f.tmpRoot, SECRET), "the runtime config or credential file stayed").toEqual([]);
    expect(filesHolding(f.workspace, SECRET)).toEqual([]);
  });

  it("fails closed before applying secrets when the source config is missing or malformed", () => {
    for (const configText of [
      null,
      `{"model":"openkodo/muse-ember-1.1"`,
      "[]",
      JSON.stringify({ model: "openkodo/muse-ember-1.1", providers: [] }),
      JSON.stringify({ model: "openkodo/muse-ember-1.1" }),
    ]) {
      const f = fixture(configText);
      const result = f.run(PAYLOAD);
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(2);
      expect(existsSync(f.capture)).toBe(false);
      expect(f.calls()).toEqual([]);
      expect(result.stdout + result.stderr).not.toContain(SECRET);
      expect(filesHolding(f.tmpRoot, SECRET)).toEqual([]);
      expect(filesHolding(f.workspace, SECRET)).toEqual([]);
    }
  });

  it("rejects a payload whose provider does not match the selected model provider", () => {
    const f = fixture(JSON.stringify(validConfig("kimi-code-plan-cn/k3.2-flash")));
    const result = f.run(PAYLOAD);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(2);
    expect(existsSync(f.capture)).toBe(false);
    expect(f.calls()).toEqual([]);
    expect(result.stdout + result.stderr).not.toContain(SECRET);
    expect(filesHolding(f.tmpRoot, SECRET)).toEqual([]);
  });
});
