import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

function probe(f: ReturnType<typeof fixture>, provider: string) {
  return spawnSync("bash", [
    join(f.repo, "harness", "model-guide", "provider-credential.sh"), "probe", provider,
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
    },
    encoding: "utf8",
    timeout: 30_000,
  });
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
