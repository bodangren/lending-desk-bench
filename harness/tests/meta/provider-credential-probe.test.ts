import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";

const HARNESS = resolve(import.meta.dirname, "../..");
const SECRET = "NOT-A-REAL-CREDENTIAL-VALUE-0001";
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "cred-probe-"));
  roots.push(root);
  const repo = join(root, "repo");
  const home = join(root, "home");
  const job = join(repo, ".tmp", "opencode-host-probe-test");
  const bin = join(root, "bin");
  for (const dir of [join(repo, "harness", "model-guide"), home, job, bin]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(repo, "harness", "opencode-host.sh"), readFileSync(join(HARNESS, "opencode-host.sh"), "utf8"));
  writeFileSync(join(repo, "harness", "model-guide", "provider-credential.sh"),
    readFileSync(join(HARNESS, "model-guide", "provider-credential.sh"), "utf8"), { mode: 0o755 });
  const log = join(root, "calls.jsonl");
  const shared = join(root, "shared.json");
  writeFileSync(shared, JSON.stringify([
    {
      integrationID: "minimax-cn-coding-plan",
      active: true,
      value: { type: "key", key: SECRET, access: SECRET, expires: 4102444800000, metadata: { orgID: SECRET } },
    },
    {
      integrationID: "openai",
      active: true,
      value: { type: "oauth", access: SECRET, refresh: "inert", expires: 1000 },
    },
  ]));
  const fake = join(bin, "opencode");
  writeFileSync(fake, `#!${process.execPath}
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + "\\n");
const args = process.argv.slice(2);
if (args[0] === "auth" && args[1] === "export") {
  process.stdout.write(fs.readFileSync(${JSON.stringify(shared)}, "utf8"));
  process.exit(0);
}
process.exit(2);
`, { mode: 0o755 });
  return { root, repo, home, job, bin, log, shared };
}

function runHelper(
  f: ReturnType<typeof fixture>,
  args: string[],
  extraEnv: Record<string, string> = {},
) {
  return spawnSync("bash", [
    join(f.repo, "harness", "model-guide", "provider-credential.sh"), ...args,
  ], {
    cwd: f.repo,
    env: {
      PATH: `${f.bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: f.home,
      TMPDIR: f.root,
      BENCH_OPENCODE_BIN: join(f.bin, "opencode"),
      BENCH_OPENCODE_HOME: f.job,
      BENCH_CREDENTIAL_SEED_DELAYS: "0",
      TSX_DISABLE_CACHE: "1",
      ...extraEnv,
    },
    encoding: "utf8",
    timeout: 30_000,
  });
}

function probe(f: ReturnType<typeof fixture>, provider: string, extraEnv: Record<string, string> = {}) {
  return runHelper(f, ["probe", provider], extraEnv);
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
  return filesUnder(dir).filter((file) => readFileSync(file, "utf8").includes(needle));
}

describe("provider credential probe metadata", () => {
  it("prints presence, type, and expiry of one provider and never its value", () => {
    const f = fixture();
    const result = probe(f, "minimax-cn-coding-plan");
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout + result.stderr).not.toContain(SECRET);
    const out = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(out).toMatchObject({ provider: "minimax-cn-coding-plan", present: true, type: "key", expires: 4102444800000 });
    expect(Object.keys(out).sort()).toEqual(["expires", "present", "provider", "type"]);
  }, 30_000);

  it("prints a missing entry without a value and does not import the credential", () => {
    const f = fixture();
    const result = probe(f, "openkodo");
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout + result.stderr).not.toContain(SECRET);
    expect(JSON.parse(result.stdout)).toMatchObject({ provider: "openkodo", present: false, reason: "missing-entry" });
    const calls = readFileSync(f.log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as string[]);
    expect(calls.every((args) => args[0] === "auth" && args[1] === "export")).toBe(true);
  }, 30_000);
});

describe("V2 provider config credentials", () => {
  const FOREIGN = "NOT-A-REAL-FOREIGN-KEY-0002";
  function writeConfig(f: ReturnType<typeof fixture>, doc: unknown): string {
    const path = join(f.root, "opencode.json");
    writeFileSync(path, typeof doc === "string" ? doc : JSON.stringify(doc));
    return path;
  }
  function calls(f: ReturnType<typeof fixture>): string[][] {
    try {
      return readFileSync(f.log, "utf8").trim().split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as string[]);
    } catch {
      return [];
    }
  }
  const v2Config = {
    providers: {
      openkodo: {
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: SECRET },
      },
      "kimi-code-plan-cn": { settings: { apiKey: SECRET } },
      foreign: { settings: { apiKey: FOREIGN } },
    },
  };

  for (const provider of ["openkodo", "kimi-code-plan-cn"]) {
    it(`uses the V2 settings.apiKey of ${provider} without an auth store entry or a job-folder secret`, () => {
      const f = fixture();
      const configPath = writeConfig(f, v2Config);
      const env = { BENCH_OPENCODE_CONFIG: configPath };
      const probeResult = probe(f, provider, env);
      expect(probeResult.status, `${probeResult.stdout}\n${probeResult.stderr}`).toBe(0);
      expect(probeResult.stdout + probeResult.stderr).not.toContain(SECRET);
      expect(probeResult.stdout + probeResult.stderr).not.toContain(FOREIGN);
      expect(JSON.parse(probeResult.stdout)).toMatchObject({ provider, present: true, type: "key" });
      expect(calls(f), "a config credential must not read or write the auth store").toEqual([]);

      const seed = runHelper(f, ["seed", provider], env);
      expect(seed.status, `${seed.stdout}\n${seed.stderr}`).toBe(0);
      expect(seed.stdout + seed.stderr).not.toContain(SECRET);
      expect(seed.stdout + seed.stderr).not.toContain(FOREIGN);
      expect(filesHolding(f.job, SECRET), "the job folder holds the key").toEqual([]);

      const exported = runHelper(f, ["export", provider], env);
      expect(exported.status, `${exported.stdout}\n${exported.stderr}`).toBe(0);
      expect(exported.stderr).not.toContain(SECRET);
      expect(exported.stderr).not.toContain(FOREIGN);
      expect(exported.stdout).not.toContain(FOREIGN);
      const payload = JSON.parse(exported.stdout.trim());
      expect(payload).toMatchObject({
        schema: 1, kind: "provider-config", provider, settings: { apiKey: SECRET },
      });

      const scan = runHelper(f, ["scan-values", provider], env);
      expect(scan.status, `${scan.stdout}\n${scan.stderr}`).toBe(0);
      expect(scan.stdout.split(/\r?\n/).filter((line) => line !== "")).toEqual([SECRET]);
      expect(scan.stderr).not.toContain(SECRET);
      expect(filesHolding(f.job, SECRET), "the job folder holds the key after export").toEqual([]);
      expect(calls(f), "the config path must not call opencode").toEqual([]);
    }, 30_000);
  }

  it("preserves the store fallback when the V2 config has no key for the provider", () => {
    const f = fixture();
    const configPath = writeConfig(f, {
      providers: { "minimax-cn-coding-plan": { settings: {} } },
    });
    const result = probe(f, "minimax-cn-coding-plan", { BENCH_OPENCODE_CONFIG: configPath });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout + result.stderr).not.toContain(SECRET);
    expect(JSON.parse(result.stdout)).toMatchObject({
      provider: "minimax-cn-coding-plan", present: true, type: "key", expires: 4102444800000,
    });
    expect(calls(f).some((args) => args[0] === "auth" && args[1] === "export")).toBe(true);
  }, 30_000);

  it("fails closed on malformed V2 config instead of selecting another store key", () => {
    const f = fixture();
    const malformedPath = writeConfig(f, `{"providers":{"minimax-cn-coding-plan":{"settings":{"apiKey":"${SECRET}"}`);
    const env = { BENCH_OPENCODE_CONFIG: malformedPath };
    const probeResult = probe(f, "minimax-cn-coding-plan", env);
    expect(probeResult.status, `${probeResult.stdout}\n${probeResult.stderr}`).toBe(0);
    expect(probeResult.stdout + probeResult.stderr).not.toContain(SECRET);
    expect(JSON.parse(probeResult.stdout)).toMatchObject({
      provider: "minimax-cn-coding-plan", present: false, reason: "probe-failed",
    });
    for (const mode of ["seed", "export", "scan-values"]) {
      const result = runHelper(f, [mode, "minimax-cn-coding-plan"], env);
      expect(result.status, `${mode}: ${result.stdout}\n${result.stderr}`).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.stderr.trim()).toBe("provider-credential: the provider config is malformed");
      expect(result.stderr).not.toContain(SECRET);
    }
    expect(calls(f), "a malformed V2 config must not read the store fallback").toEqual([]);
  }, 30_000);

  it("fails closed without a leak on missing or malformed config when the store has no entry", () => {
    const missing = fixture();
    const missingPath = join(missing.root, "missing-config.json");
    for (const provider of ["openkodo", "kimi-code-plan-cn"]) {
      const probeResult = probe(missing, provider, { BENCH_OPENCODE_CONFIG: missingPath });
      expect(probeResult.status, `${probeResult.stdout}\n${probeResult.stderr}`).toBe(0);
      expect(probeResult.stdout + probeResult.stderr).not.toContain(SECRET);
      expect(JSON.parse(probeResult.stdout)).toMatchObject({ provider, present: false });
      for (const mode of ["seed", "export", "scan-values"]) {
        const result = runHelper(missing, [mode, provider], { BENCH_OPENCODE_CONFIG: missingPath });
        expect(result.status, `${mode}: ${result.stdout}\n${result.stderr}`).toBe(2);
        expect(result.stdout).toBe("");
        expect(result.stderr.trim().split("\n")).toHaveLength(1);
        expect(result.stderr).toMatch(/^provider-credential:/);
        expect(result.stderr).not.toContain(SECRET);
      }
    }

    const malformed = fixture();
    const malformedPath = writeConfig(malformed, `{"providers":{"openkodo":{"settings":{"apiKey":"${SECRET}"}`);
    for (const provider of ["openkodo", "kimi-code-plan-cn"]) {
      const probeResult = probe(malformed, provider, { BENCH_OPENCODE_CONFIG: malformedPath });
      expect(probeResult.status, `${probeResult.stdout}\n${probeResult.stderr}`).toBe(0);
      expect(probeResult.stdout + probeResult.stderr).not.toContain(SECRET);
      expect(JSON.parse(probeResult.stdout)).toMatchObject({ provider, present: false });
      for (const mode of ["seed", "export", "scan-values"]) {
        const result = runHelper(malformed, [mode, provider], { BENCH_OPENCODE_CONFIG: malformedPath });
        expect(result.status, `${mode}: ${result.stdout}\n${result.stderr}`).toBe(2);
        expect(result.stdout).toBe("");
        expect(result.stderr.trim().split("\n")).toHaveLength(1);
        expect(result.stderr).toMatch(/^provider-credential:/);
        expect(result.stderr).not.toContain(SECRET);
      }
    }
    const badType = fixture();
    const badTypePath = writeConfig(badType, {
      providers: { openkodo: { package: "pkg", settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: 42 } } },
    });
    const badProbe = probe(badType, "openkodo", { BENCH_OPENCODE_CONFIG: badTypePath });
    expect(badProbe.status, `${badProbe.stdout}\n${badProbe.stderr}`).toBe(0);
    expect(JSON.parse(badProbe.stdout)).toMatchObject({ provider: "openkodo", present: false });
  }, 30_000);
});
