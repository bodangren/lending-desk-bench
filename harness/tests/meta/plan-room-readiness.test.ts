import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";

const HARNESS = resolve(import.meta.dirname, "../..");
const TSX = join(HARNESS, "node_modules/.bin/tsx");
const NOW = "2027-01-01T09:00:00+07:00";
const SECRET = "NOT-A-REAL-SECRET-VALUE-0001";

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

type Readiness = {
  providers: Record<string, { state: string; reason: string; blockers?: string[] }>;
};

function fixture(opts: {
  probe: Record<string, { present: boolean; type?: string; expires?: number; reason?: string }>;
  config?: Record<string, unknown>;
  rawConfig?: string;
  routes?: string[];
}) {
  const root = mkdtempSync(join(tmpdir(), "plan-ready-"));
  roots.push(root);
  const routes = join(root, "routes.json");
  writeFileSync(routes, JSON.stringify({
    allowedRoutes: opts.routes ?? [
      "opencode-go/go-model-a",
      "opencode/mimo-v2.6-flash-free",
      "minimax-cn-coding-plan/MiniMax-M3.1-Flash",
      "openkodo/muse-ember-1.1",
      "kimi-code-plan-cn/k3.2-flash",
      "openai/gpt-6.2-sol",
      "opendesign/glm-5.4",
      "volcengine-agent-plan/glm-5.3-flash",
    ],
  }));
  const config = join(root, "opencode.json");
  writeFileSync(config, opts.rawConfig ?? JSON.stringify(opts.config ?? {
    providers: {
      openkodo: {
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: SECRET },
        discovery: { format: "openrouter" },
      },
      "kimi-code-plan-cn": { settings: { apiKey: SECRET } },
    },
  }));
  const probeData = join(root, "probe.json");
  writeFileSync(probeData, JSON.stringify(opts.probe));
  const probe = join(root, "probe.cjs");
  writeFileSync(probe, `#!/usr/bin/env node
const fs = require("node:fs");
const data = JSON.parse(fs.readFileSync(${JSON.stringify(probeData)}, "utf8"));
const provider = process.argv[2];
const entry = data[provider] || { present: false, reason: "missing-entry" };
process.stdout.write(JSON.stringify({ provider, ...entry }) + "\\n");
`, { mode: 0o755 });
  chmodSync(probe, 0o755);
  return { root, routes, config, probe };
}

function runReadiness(f: ReturnType<typeof fixture>, extra: string[] = []) {
  return spawnSync(TSX, [
    join(HARNESS, "provider-readiness.ts"),
    "--routes", f.routes,
    "--opencode-config", f.config,
    "--probe-cmd", f.probe,
    "--now", NOW,
    ...extra,
  ], {
    cwd: HARNESS,
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: f.root,
      LANG: "C.UTF-8",
      TMPDIR: process.env.TMPDIR ?? "/tmp",
      TSX_DISABLE_CACHE: "1",
    },
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

function readiness(f: ReturnType<typeof fixture>, extra: string[] = []): Readiness {
  const result = runReadiness(f, extra);
  expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  expect(result.stdout + result.stderr).not.toContain(SECRET);
  expect(result.stdout + result.stderr).not.toContain(f.root);
  return JSON.parse(result.stdout) as Readiness;
}

describe("provider readiness metadata", () => {
  it("reports each route provider without secret values and with the concrete blocker", () => {
    const f = fixture({
      probe: {
        "minimax-cn-coding-plan": { present: true, type: "key" },
        "openai": { present: true, type: "oauth", expires: Date.parse("2027-01-04T07:01:14.582Z") },
      },
    });
    const out = readiness(f);
    expect(out.providers["minimax-cn-coding-plan"]).toMatchObject({ state: "ready", reason: "" });
    expect(out.providers["openkodo"]).toMatchObject({ state: "unavailable", reason: "missing-credential" });
    expect(out.providers["kimi-code-plan-cn"]).toMatchObject({ state: "unavailable", reason: "missing-credential" });
    expect(out.providers["openai"]).toMatchObject({ state: "ready", reason: "" });
    expect(out.providers["opencode-go"]).toMatchObject({ state: "ready" });
    expect(out.providers["opencode"]).toMatchObject({ state: "ready" });
    expect(out.providers["volcengine-agent-plan"]).toMatchObject({ state: "ready" });
    expect(out.providers["opendesign"]).toMatchObject({ state: "unavailable", reason: "unsupported-provider" });
  }, 120_000);

  it("marks an expired OAuth credential unavailable and a missing provider config before its credential", () => {
    const f = fixture({
      probe: {
        "minimax-cn-coding-plan": { present: true, type: "key" },
        "openai": { present: true, type: "oauth", expires: Date.parse("2027-01-01T08:00:00+07:00") },
        "kimi-code-plan-cn": { present: true, type: "key" },
        "openkodo": { present: true, type: "key" },
      },
    });
    const out = readiness(f);
    expect(out.providers["openai"]).toMatchObject({ state: "unavailable", reason: "credential-expired" });
    expect(out.providers["kimi-code-plan-cn"]).toMatchObject({ state: "ready" });
    expect(out.providers["openkodo"]).toMatchObject({ state: "ready" });
  }, 120_000);

  it("accepts V2 OpenKodo settings and the built-in Kimi settings.apiKey without package or endpoint", () => {
    const f = fixture({
      config: {
        providers: {
          openkodo: {
            package: "@opencode/ai/providers/openai-compatible",
            settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: SECRET },
          },
          "kimi-code-plan-cn": { settings: { apiKey: SECRET } },
        },
      },
      probe: {
        openkodo: { present: true, type: "key" },
        "kimi-code-plan-cn": { present: true, type: "key" },
      },
    });
    const out = readiness(f);
    expect(out.providers.openkodo).toMatchObject({ state: "ready", reason: "" });
    expect(out.providers["kimi-code-plan-cn"]).toMatchObject({ state: "ready", reason: "" });
  }, 120_000);

  it("fails closed on missing fields, unsafe endpoints, and malformed provider config", () => {
    const cases: Array<[string, Record<string, unknown>, string]> = [
      ["openkodo without package", {
        providers: { openkodo: { settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: SECRET } } },
      }, "openkodo"],
      ["openkodo with an unsafe endpoint", {
        providers: {
          openkodo: {
            package: "@opencode/ai/providers/openai-compatible",
            settings: { baseURL: "https://user:pass@api.openkodo.ai/v1", apiKey: SECRET },
          },
        },
      }, "openkodo"],
      ["kimi with a non-string key", {
        providers: { "kimi-code-plan-cn": { settings: { apiKey: 42 } } },
      }, "kimi-code-plan-cn"],
    ];
    for (const [label, config, provider] of cases) {
      const f = fixture({
        config,
        probe: {
          openkodo: { present: true, type: "key" },
          "kimi-code-plan-cn": { present: true, type: "key" },
        },
      });
      const out = readiness(f);
      expect(out.providers[provider], label).toMatchObject({ state: "unavailable", reason: "missing-provider-config" });
    }
    const malformed = fixture({
      rawConfig: `{not json "${SECRET}"`,
      probe: {
        openkodo: { present: true, type: "key" },
        "kimi-code-plan-cn": { present: true, type: "key" },
      },
    });
    const out = readiness(malformed);
    expect(out.providers.openkodo).toMatchObject({ state: "unavailable", reason: "missing-provider-config" });
    expect(out.providers["kimi-code-plan-cn"]).toMatchObject({ state: "unavailable", reason: "missing-provider-config" });
  }, 120_000);

  it("reports a failed probe as unavailable instead of treating the provider as ready", () => {
    const f = fixture({
      probe: {
        "minimax-cn-coding-plan": { present: false, reason: "missing-entry" },
      },
    });
    const out = readiness(f);
    expect(out.providers["minimax-cn-coding-plan"]).toMatchObject({ state: "unavailable", reason: "missing-credential" });
    expect(out.providers["openai"]).toMatchObject({ state: "unavailable", reason: "missing-credential" });
  }, 120_000);

  it("reports an ambiguous or malformed probe as unavailable", () => {
    const f = fixture({
      probe: {
        "minimax-cn-coding-plan": { present: false, reason: "ambiguous" },
        "openai": { present: true, type: "oauth" },
      },
    });
    writeFileSync(f.probe, "#!/usr/bin/env bash\nprintf 'not json\\n'\n", { mode: 0o755 });
    const out = readiness(f);
    expect(out.providers["minimax-cn-coding-plan"]).toMatchObject({ state: "unavailable", reason: "credential-probe-failed" });
  }, 120_000);

  it("fails closed on a malformed routes file", () => {
    const f = fixture({ probe: {} });
    writeFileSync(f.routes, "{not json");
    const result = runReadiness(f);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("provider-readiness:");
  }, 120_000);
});
