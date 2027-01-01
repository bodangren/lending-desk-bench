import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { catalogComment, IMAGE, ROOT, SKILLS, activeApiRow, podmanRecorderScript } from "./opencode-run-fixtures";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const HARNESS = resolve(ROOT, "harness");
const SECRET = "NOT-A-REAL-V2-KEY-0001";
const FOREIGN = "NOT-A-REAL-FOREIGN-V2-KEY-0002";
const roots: string[] = [];
const runIds: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  for (const id of runIds) rmSync(resolve(ROOT, "runs", id), { recursive: true, force: true });
});

function script(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, { mode: 0o755 });
  chmodSync(path, 0o755);
}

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

function hashTree(root: string): string {
  const hash = createRequire(import.meta.url)(resolve(HARNESS, "hash-tree.cjs")).hashTree as (root: string) => string;
  return hash(root);
}

function fixture(provider: string, model: string) {
  const root = mkdtempSync(join(tmpdir(), "provider-v2-home-"));
  roots.push(root);
  const home = join(root, "home");
  const temp = join(root, "temp");
  const bin = join(temp, "bin");
  const runtime = join(temp, "runtime");
  const skillRoot = join(temp, "skills");
  for (const dir of [home, temp, bin, runtime]) mkdirSync(dir, { recursive: true });
  for (const skill of SKILLS) {
    mkdirSync(join(skillRoot, skill), { recursive: true });
    writeFileSync(join(skillRoot, skill, "SKILL.md"), `# ${skill}\n`);
  }
  const skills = Object.fromEntries(SKILLS.map((skill) => [skill, hashTree(join(skillRoot, skill))]));
  const pinsPath = join(temp, "skill-pins.json");
  writeFileSync(pinsPath, JSON.stringify({
    schema: 1,
    skills,
    skill_tree_sha256: createHash("sha256").update(JSON.stringify(skills)).digest("hex"),
  }, null, 2) + "\n");
  const runtimeCheck = join(temp, "runtime-check.json");
  const fakeOpencode = join(bin, "opencode");
  const opencodeSource = `#!${process.execPath}
const fs = require("node:fs");
const argv = process.argv.slice(2);
const provider = ${JSON.stringify(provider)};
const expected = ${JSON.stringify(SECRET)};
const foreign = ${JSON.stringify(FOREIGN)};
if (argv[0] === "--version") { console.log("opencode v2.0.32"); process.exit(0); }
if (argv[0] === "run") {
  const configPath = process.env.OPENCODE_CONFIG || "";
  let doc = null;
  try { doc = JSON.parse(fs.readFileSync(configPath, "utf8")); } catch {}
  const entry = doc && doc.providers && doc.providers[provider];
  const ok = !!(entry && entry.settings && entry.settings.apiKey === expected);
  const other = JSON.stringify(doc || {}).includes(foreign);
  fs.writeFileSync(${JSON.stringify(runtimeCheck)}, JSON.stringify({ ok, other_key_present: other, config_path: configPath }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "text", part: { text: "synthetic" } }) + "\\n");
  process.exit(0);
}
if (argv[0] === "session" && argv[1] === "list") {
  process.stdout.write(JSON.stringify([{ id: "session-provider-v2" }]) + "\\n");
  process.exit(0);
}
if (argv[0] === "session" && argv[1] === "export") {
  process.stdout.write(JSON.stringify({ info: { id: "session-provider-v2", tokens: { input: 1, output: 1 } }, messages: [] }) + "\\n");
  process.exit(0);
}
if (argv[0] === "auth" && argv[1] === "export") {
  process.stdout.write("[]\\n");
  process.exit(0);
}
if (argv[0] === "auth" && argv[1] === "import") process.exit(0);
process.exit(96);
`;
  script(fakeOpencode, opencodeSource + catalogComment("present", provider, model));
  const apiFile = join(temp, "model-api.json");
  writeFileSync(apiFile, JSON.stringify({
    location: { directory: "fake" },
    data: [activeApiRow(provider, model)],
  }));
  const podmanCapture = join(temp, "podman.json");
  const podmanControl = join(temp, "podman-control.json");
  writeFileSync(podmanControl, JSON.stringify({ mode: "entry" }));
  const podman = join(bin, "podman");
  const out = join(temp, "unused-out");
  script(podman, podmanRecorderScript({
    temp, out, runtime, podmanCapture, podmanControl, binDir: bin, nodePath: process.execPath,
  }));
  const configPath = join(home, ".config", "opencode", "opencode.json");
  mkdirSync(dirname(configPath), { recursive: true });
  const env = {
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: home, LANG: "C.UTF-8", _BENCH_ENV_LOADED: "1",
    BENCH_TRACK: "build", BENCH_IGNORE_LOAD: "1", BENCH_WAIT_FOR_IDLE: "0",
    BENCH_OPENCODE_BIN: fakeOpencode, BENCH_SKILL_ROOT: skillRoot, BENCH_SKILL_PINS: pinsPath,
    BENCH_AGENT_IMAGE: IMAGE, XDG_RUNTIME_DIR: runtime, AGENT_TIMEOUT: "2",
    BENCH_MODEL_API_BASE: apiFile,
    BENCH_OPENCODE_CONFIG: configPath,
    MAX_LOAD_PER_CPU: "1000000", MIN_AVAIL_MB: "0", MAX_SWAP_USED_MB: "100000000",
    THINKING: "xhigh",
  };
  return {
    root, temp, home, bin, runtime, skillRoot, pinsPath, podmanCapture, configPath, env,
    runtimeCheck, fakeOpencode,
    run(id: string) {
      runIds.push(id);
      return spawnSync(resolve(HARNESS, "run.sh"), [provider, model, "b", id], {
        cwd: HARNESS, env, encoding: "utf8", timeout: 120_000, maxBuffer: 8 * 1024 * 1024,
      });
    },
  };
}

function writeV2Config(path: string, provider: string): void {
  const providers: Record<string, unknown> = {
    foreign: { settings: { apiKey: FOREIGN } },
    "kimi-code-plan-cn": { settings: { apiKey: SECRET } },
  };
  if (provider === "openkodo") {
    providers.openkodo = {
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: SECRET },
    };
  }
  writeFileSync(path, JSON.stringify({ providers }));
}

describe("V2 provider executor isolated home", () => {
  for (const [provider, model] of [["openkodo", "muse-ember-1.1"], ["kimi-code-plan-cn", "k3.2-flash"]] as const) {
    it(`runs ${provider} with the key only in the private runtime config and cleans it up`, () => {
      const f = fixture(provider, model);
      writeV2Config(f.configPath, provider);
      const id = `meta-v2-${provider.replaceAll("-", "_")}-${process.pid}-${Date.now()}`;
      const work = resolve(ROOT, "runs", id);
      const hostTmp = resolve(ROOT, ".tmp");
      const beforeTmp = existsSync(hostTmp)
        ? readdirSync(hostTmp).filter((name) => name.startsWith("opencode-host-"))
        : [];
      const result = f.run(id);
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(3);
      expect(existsSync(f.podmanCapture), "the runner must reach Podman").toBe(true);
      const podman = JSON.parse(readFileSync(f.podmanCapture, "utf8")) as { argv: string[]; env: string[] };
      expect(JSON.stringify(podman)).not.toContain(SECRET);
      expect(JSON.stringify(podman)).not.toContain(FOREIGN);
      expect(existsSync(f.runtimeCheck), "the fake OpenCode run must see the runtime config").toBe(true);
      const check = JSON.parse(readFileSync(f.runtimeCheck, "utf8"));
      expect(check).toMatchObject({ ok: true, other_key_present: false });
      expect(check.config_path.startsWith("/tmp/opencode-config.") || String(check.config_path).includes("opencode-config.")).toBe(true);

      expect(existsSync(resolve(work, "artifacts/provenance.json")), "provenance must be written").toBe(true);
      expect(filesHolding(work, SECRET), "the run tree holds the key").toEqual([]);
      expect(filesHolding(work, FOREIGN), "the run tree holds a foreign key").toEqual([]);
      expect(result.stdout + result.stderr).not.toContain(SECRET);
      expect(result.stdout + result.stderr).not.toContain(FOREIGN);
      const artifactConfig = readFileSync(resolve(work, "artifacts/executor/opencode.json"), "utf8");
      expect(artifactConfig).not.toContain(SECRET);
      expect(artifactConfig).not.toContain(FOREIGN);
      expect(JSON.parse(artifactConfig)).toMatchObject({ model: `${provider}/${model}` });
      if (provider === "kimi-code-plan-cn") {
        expect(artifactConfig).not.toContain('"apiKey"');
      }

      expect(existsSync(join(f.runtime, "lending-desk-bench", id)), "credential staging must be removed").toBe(false);
      expect(filesHolding(f.runtime, SECRET), "the runtime tree holds the key").toEqual([]);
      expect(filesHolding(join(f.temp, "container"), SECRET), "the container tmpfs holds the key").toEqual([]);
      const afterTmp = existsSync(hostTmp)
        ? readdirSync(hostTmp).filter((name) => name.startsWith("opencode-host-"))
        : [];
      expect(afterTmp.filter((name) => !beforeTmp.includes(name)), "an OpenCode job folder stayed").toEqual([]);
      const containerTmp = join(f.temp, "container", "tmp");
      const leftovers = existsSync(containerTmp)
        ? filesUnder(containerTmp).filter((file) => /opencode-(credential|config)\./.test(file))
        : [];
      expect(leftovers, "the ephemeral credential or config file stayed").toEqual([]);
    }, 120_000);
  }

  it("fails before Podman on a missing config for OpenKodo", () => {
    const f = fixture("openkodo", "muse-ember-1.1");
    rmSync(f.configPath, { force: true });
    const id = `meta-v2-missing-${process.pid}-${Date.now()}`;
    const result = f.run(id);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(3);
    expect(existsSync(f.podmanCapture)).toBe(false);
    expect(result.stdout + result.stderr).not.toContain(SECRET);
    expect(filesHolding(resolve(ROOT, "runs", id), SECRET)).toEqual([]);
  }, 120_000);

  it("fails before Podman on a malformed config for Kimi without a secret leak", () => {
    const f = fixture("kimi-code-plan-cn", "k3.2-flash");
    writeFileSync(f.configPath, `{"providers":{"kimi-code-plan-cn":{"settings":{"apiKey":"${SECRET}"}`);
    const id = `meta-v2-malformed-${process.pid}-${Date.now()}`;
    const result = f.run(id);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(3);
    expect(existsSync(f.podmanCapture)).toBe(false);
    expect(result.stdout + result.stderr).not.toContain(SECRET);
    expect(filesHolding(resolve(ROOT, "runs", id), SECRET)).toEqual([]);
  }, 120_000);
});
