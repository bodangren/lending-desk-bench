import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const HARNESS = resolve(import.meta.dirname, "../..");
const REPO = resolve(HARNESS, "..");
const IMAGE = "docker.io/library/node@sha256:6c74791e557ce11fc957704f6d4fe134a7bc8d6f5ca4403205b2966bd488f6b3";
const SECRET = "NOT-A-REAL-ROUTE-PREFLIGHT-SECRET-0001";
const SECRET2 = "NOT-A-REAL-ROUTE-PREFLIGHT-SECRET-0002";
const BODY_CANARY = "BODY-CANARY-ROUTE-PREFLIGHT-0003";
const PROVIDER_CONFIG = "@opencode/ai/providers/openai-compatible";

mkdirSync("/tmp/opencode", { recursive: true });
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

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
      let info;
      try {
        info = statSync(full);
      } catch {
        continue;
      }
      if (info.isDirectory()) walk(full);
      else out.push(full);
    }
  };
  walk(dir);
  return out;
}

function filesHolding(dir: string, needle: string): string[] {
  return filesUnder(dir).filter((file) => {
    try {
      return readFileSync(file, "utf8").includes(needle);
    } catch {
      return false;
    }
  });
}

function makeRepo() {
  const root = mkdtempSync("/tmp/opencode/route-preflight-");
  roots.push(root);
  const repo = join(root, "repo");
  const harness = join(repo, "harness");
  const home = join(root, "home");
  const configDir = join(root, "config");
  const runtime = join(root, "runtime");
  const temp = join(root, "temp");
  const captureDir = join(root, "capture");
  const bin = join(root, "bin");
  for (const dir of [
    join(harness, "model-guide"),
    join(harness, "tests"),
    home,
    configDir,
    runtime,
    temp,
    captureDir,
    bin,
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  for (const name of [
    "route-preflight.sh",
    "route-probe.cjs",
    "opencode-host.sh",
    "opencode-credential.sh",
    "ark-provider.sh",
    "go-pricing.json",
  ]) {
    cpSync(join(HARNESS, name), join(harness, name));
  }
  cpSync(
    join(HARNESS, "model-guide", "provider-credential.sh"),
    join(harness, "model-guide", "provider-credential.sh"),
  );

  const configPath = join(configDir, "opencode.json");
  const sharedPath = join(captureDir, "shared-export.json");
  const opencodeLog = join(captureDir, "opencode-calls.jsonl");
  const podmanCapture = join(captureDir, "podman-calls.jsonl");
  const podmanStdin = join(captureDir, "podman-stdin.json");
  const podmanControl = join(captureDir, "podman-control.json");

  writeFileSync(
    sharedPath,
    JSON.stringify([
      {
        integrationID: "opencode",
        active: true,
        value: {
          type: "oauth",
          access: SECRET,
          refresh: "inert",
          expires: 4102444800000,
          metadata: { orgID: "ORG-CANARY" },
        },
      },
    ]),
  );
  script(
    join(bin, "opencode"),
    `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(opencodeLog)}, JSON.stringify(args) + "\\n");
if (args[0] === "auth" && args[1] === "export") {
  process.stdout.write(fs.readFileSync(${JSON.stringify(sharedPath)}, "utf8"));
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "import") {
  fs.readFileSync(0);
  process.exit(0);
}
if (args[0] === "--version") {
  process.stdout.write("fake opencode 0.0.0\\n");
  process.exit(0);
}
process.exit(96);
`,
  );

  script(
    join(bin, "podman"),
    `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");
const argv = process.argv.slice(2);
let stdin = Buffer.alloc(0);
try { stdin = fs.readFileSync(0); } catch {}
const control = JSON.parse(fs.readFileSync(process.env.FAKE_PODMAN_CONTROL, "utf8"));
const scans = [];
function scan(dir) {
  const out = [];
  const walk = (current) => {
    let names = [];
    try { names = fs.readdirSync(current).sort(); } catch { return; }
    for (const name of names) {
      const full = path.join(current, name);
      let info;
      try { info = fs.statSync(full); } catch { continue; }
      if (info.isDirectory()) walk(full);
      else out.push({ path: path.relative(dir, full), mode: info.mode & 0o777 });
    }
  };
  walk(dir);
  return out;
}
const runtimeDir = process.env.XDG_RUNTIME_DIR || "";
const record = {
  argv,
  env: Object.entries(process.env).map(([name, value]) => name + "=" + value).sort(),
  stdin_sha256: require("node:crypto").createHash("sha256").update(stdin).digest("hex"),
  temp_entries: process.env.TMPDIR ? fs.readdirSync(process.env.TMPDIR).sort() : [],
  runtime_files: runtimeDir ? scan(runtimeDir) : [],
  host_jobs: fs.existsSync(path.join(process.cwd(), ".tmp"))
    ? fs.readdirSync(path.join(process.cwd(), ".tmp")).filter((n) => n.startsWith("opencode-host-"))
    : [],
};
fs.appendFileSync(process.env.FAKE_PODMAN_CAPTURE, JSON.stringify(record) + "\\n");
if (control.saveStdin !== false) fs.writeFileSync(process.env.FAKE_PODMAN_STDIN, stdin);
if (control.stdoutCanary) process.stdout.write(control.stdoutCanary);
if (control.stderrCanary) process.stderr.write(control.stderrCanary);
const mode = control.mode || "record";
if (mode === "hang") {
  setTimeout(() => process.exit(0), 60000);
} else if (mode === "exit") {
  process.exit(control.exitCode ?? 0);
} else if (mode === "bridge") {
  const env = { PATH: process.env.PATH || "/usr/bin:/bin" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--env") continue;
    const value = argv[i + 1] || "";
    const eq = value.indexOf("=");
    if (eq > 0) env[value.slice(0, eq)] = value.slice(eq + 1);
  }
  let helper = "";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--mount") continue;
    const parts = Object.fromEntries((argv[i + 1] || "").split(",").map((p) => p.split("=")));
    if (parts.dst === "/entry/route-probe.cjs") helper = parts.src || "";
  }
  if (!helper) process.exit(97);
  env.BENCH_ROUTE_PROBE_TRANSPORT = control.transport || "";
  env.STUB_CONFIG = control.stubConfig || "";
  const child = cp.spawnSync(process.execPath, [helper], { env, input: stdin, stdio: ["pipe", "inherit", "inherit"] });
  process.exit(child.status === null ? 98 : child.status);
} else {
  process.exit(control.exitCode ?? 0);
}
`,
  );

  const env = {
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_RUNTIME_DIR: runtime,
    TMPDIR: temp,
    LANG: "C.UTF-8",
    BENCH_OPENCODE_BIN: join(bin, "opencode"),
    BENCH_OPENCODE_CONFIG: configPath,
    BENCH_ARK_CONFIG: configPath,
    BENCH_CREDENTIAL_SEED_DELAYS: "0",
    FAKE_PODMAN_CONTROL: podmanControl,
    FAKE_PODMAN_CAPTURE: podmanCapture,
    FAKE_PODMAN_STDIN: podmanStdin,
    FAKE_OPENCODE_LOG: opencodeLog,
    FAKE_OPENCODE_SHARED: sharedPath,
  };

  return {
    root,
    repo,
    harness,
    home,
    runtime,
    temp,
    captureDir,
    bin,
    configPath,
    sharedPath,
    opencodeLog,
    podmanCapture,
    podmanStdin,
    podmanControl,
    env,
    writeConfig(value: unknown) {
      writeFileSync(configPath, typeof value === "string" ? value : JSON.stringify(value));
    },
    control(value: Record<string, unknown>) {
      writeFileSync(podmanControl, JSON.stringify(value));
    },
    run(route?: string, extraEnv: Record<string, string> = {}, args?: string[]) {
      const argv = args ?? [join(harness, "route-preflight.sh"), route ?? ""];
      return spawnSync("/bin/bash", argv, {
        cwd: harness,
        env: { ...env, ...extraEnv },
        encoding: "utf8",
        timeout: 30_000,
        maxBuffer: 8 * 1024 * 1024,
      });
    },
    podmanCalls(): any[] {
      if (!existsSync(podmanCapture)) return [];
      return readFileSync(podmanCapture, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    },
    opencodeCalls(): string[][] {
      if (!existsSync(opencodeLog)) return [];
      return readFileSync(opencodeLog, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as string[]);
    },
  };
}

function stubTransport(root: string) {
  const capture = join(root, "transport-capture.jsonl");
  const config = join(root, "transport-config.json");
  const mod = join(root, "stub-transport.cjs");
  script(
    mod,
    `const fs = require("node:fs");
const crypto = require("node:crypto");
const hash = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
module.exports = async function request(ctx) {
  const cfg = JSON.parse(fs.readFileSync(process.env.STUB_CONFIG, "utf8"));
  const headers = {};
  for (const [name, value] of Object.entries(ctx.headers || {})) headers[name.toLowerCase()] = hash(value);
  fs.appendFileSync(${JSON.stringify(capture)}, JSON.stringify({
    url: ctx.url,
    method: ctx.method,
    headers,
    body: ctx.body,
  }) + "\\n");
  if (cfg.hang) return await new Promise(() => {});
  if (cfg.throws) throw new Error("STUB-TRANSPORT-ERROR");
  return { status: cfg.status ?? 200, headers: cfg.headers || {}, body: cfg.body ?? "" };
};
`,
  );
  return {
    mod,
    config,
    capture,
    set(value: Record<string, unknown>) {
      writeFileSync(config, JSON.stringify(value));
    },
    calls(): any[] {
      if (!existsSync(capture)) return [];
      return readFileSync(capture, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    },
  };
}

function probe(root: string, opts: {
  provider?: string;
  model?: string;
  protocol?: string;
  baseUrl?: string;
  trustedHosts?: string;
  timeoutMs?: string;
  stdin?: string;
  transport: string;
  stubConfig: string;
}) {
  return spawnSync(process.execPath, [join(HARNESS, "route-probe.cjs")], {
    cwd: root,
    env: {
      PATH: "/usr/bin:/bin",
      HOME: join(root, "probe-home"),
      ROUTE_PREFLIGHT_PROVIDER: opts.provider ?? "openkodo",
      ROUTE_PREFLIGHT_MODEL: opts.model ?? "muse-ember-1.1",
      ROUTE_PREFLIGHT_PROTOCOL: opts.protocol ?? "openai-completions",
      ROUTE_PREFLIGHT_BASE_URL: opts.baseUrl ?? "https://api.openkodo.ai/v1",
      ROUTE_PREFLIGHT_TRUSTED_HOSTS: opts.trustedHosts ?? "api.openkodo.ai",
      ROUTE_PREFLIGHT_TIMEOUT_MS: opts.timeoutMs ?? "2000",
      BENCH_ROUTE_PROBE_TRANSPORT: opts.transport,
      STUB_CONFIG: opts.stubConfig,
    },
    input: opts.stdin ?? JSON.stringify({
      schema: 1,
      kind: "provider-config",
      provider: "openkodo",
      settings: { apiKey: SECRET },
    }),
    encoding: "utf8",
    timeout: 15_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

function authPayload(provider: string, type: "oauth" | "key", access: string) {
  return JSON.stringify([
    {
      integrationID: provider,
      active: true,
      value: type === "key"
        ? { type: "key", key: access, access, refresh: "inert", expires: 4102444800000 }
        : { type: "oauth", access, refresh: "inert", expires: 4102444800000 },
    },
  ]);
}

describe("route probe helper protocol and response contract", () => {
  it("sends exactly one capped chat completions request and accepts text or reasoning", () => {
    const root = mkdtempSync("/tmp/opencode/route-probe-");
    roots.push(root);
    const stub = stubTransport(root);
    stub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
    const ok = probe(root, { transport: stub.mod, stubConfig: stub.config });
    expect(ok.status, `${ok.stdout}\n${ok.stderr}`).toBe(0);
    expect(ok.stdout + ok.stderr).not.toContain(SECRET);
    expect(ok.stdout + ok.stderr).not.toContain("A");

    const calls = stub.calls();
    expect(calls, "exactly one request").toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://api.openkodo.ai/v1/chat/completions");
    expect(calls[0].headers.authorization).toBe(sha256(`Bearer ${SECRET}`));
    expect(calls[0].headers["content-type"]).toBe(sha256("application/json"));
    const body = JSON.parse(calls[0].body);
    expect(body).toMatchObject({ model: "muse-ember-1.1", max_tokens: 1, stream: false });
    expect(Array.isArray(body.messages)).toBe(true);

    const reasoningRoot = mkdtempSync("/tmp/opencode/route-probe-");
    roots.push(reasoningRoot);
    const reasoningStub = stubTransport(reasoningRoot);
    reasoningStub.set({
      status: 200,
      body: JSON.stringify({ choices: [{ message: { content: "", reasoning_content: "thinking" } }] }),
    });
    const reasoning = probe(reasoningRoot, {
      transport: reasoningStub.mod,
      stubConfig: reasoningStub.config,
    });
    expect(reasoning.status, `${reasoning.stdout}\n${reasoning.stderr}`).toBe(0);
    expect(reasoningStub.calls()).toHaveLength(1);
  });

  it("covers openai-responses, anthropic-messages, and google-generate-content with exact caps", () => {
    const cases = [
      {
        provider: "opencode-go",
        model: "gpt-6-luna",
        protocol: "openai-responses",
        baseUrl: "https://opencode.ai/zen/go/v1",
        trustedHosts: "opencode.ai",
        expectedUrl: "https://opencode.ai/zen/go/v1/responses",
        bodyCheck: (body: any) => {
          expect(body.max_output_tokens).toBe(1);
          expect(body.model).toBe("gpt-6-luna");
        },
        response: JSON.stringify({
          output: [
            { type: "message", content: [{ type: "output_text", text: "A" }] },
          ],
        }),
        authHeader: "authorization",
      },
      {
        provider: "opencode-go",
        model: "minimax-m2.7",
        protocol: "anthropic-messages",
        baseUrl: "https://opencode.ai/zen/go",
        trustedHosts: "opencode.ai",
        expectedUrl: "https://opencode.ai/zen/go/v1/messages",
        bodyCheck: (body: any) => {
          expect(body.max_tokens).toBe(1);
          expect(body.model).toBe("minimax-m2.7");
        },
        response: JSON.stringify({
          content: [{ type: "thinking", thinking: "reasoning" }],
        }),
        authHeader: "authorization",
      },
      {
        provider: "opencode-go",
        model: "gemini-4-argon",
        protocol: "google-generate-content",
        baseUrl: "https://opencode.ai/inference/go/google/v1beta",
        trustedHosts: "opencode.ai",
        expectedUrl:
          "https://opencode.ai/inference/go/google/v1beta/models/gemini-4-argon:generateContent",
        bodyCheck: (body: any) => {
          expect(body.generationConfig.maxOutputTokens).toBe(1);
          expect(Array.isArray(body.contents)).toBe(true);
        },
        response: JSON.stringify({
          candidates: [{ content: { parts: [{ text: "A", thought: true }] } }],
        }),
        authHeader: "authorization",
      },
    ] as const;
    for (const item of cases) {
      const root = mkdtempSync("/tmp/opencode/route-probe-");
      roots.push(root);
      const stub = stubTransport(root);
      stub.set({ status: 200, body: item.response });
      const result = probe(root, {
        provider: item.provider,
        model: item.model,
        protocol: item.protocol,
        baseUrl: item.baseUrl,
        trustedHosts: item.trustedHosts,
        stdin: authPayload("opencode", "oauth", SECRET),
        transport: stub.mod,
        stubConfig: stub.config,
      });
      expect(result.status, `${item.protocol}: ${result.stdout}\n${result.stderr}`).toBe(0);
      expect(result.stdout + result.stderr).not.toContain(SECRET);
      const calls = stub.calls();
      expect(calls, `${item.protocol}: one request`).toHaveLength(1);
      expect(calls[0].url).toBe(item.expectedUrl);
      expect(calls[0].method).toBe("POST");
      expect(calls[0].headers[item.authHeader]).toBe(sha256(`Bearer ${SECRET}`));
      item.bodyCheck(JSON.parse(calls[0].body));
    }
  });

  it("accepts reasoning-only responses for responses and reject empty or malformed answers", () => {
    const root = mkdtempSync("/tmp/opencode/route-probe-");
    roots.push(root);
    const stub = stubTransport(root);
    const reasoning = stubTransport(root);
    reasoning.set({
      status: 200,
      body: JSON.stringify({
        output: [
          { type: "reasoning", summary: [{ type: "summary_text", text: "reasoned" }] },
        ],
      }),
    });
    const ok = probe(root, {
      provider: "opencode-go",
      protocol: "openai-responses",
      model: "gpt-6-luna",
      baseUrl: "https://opencode.ai/zen/go/v1",
      trustedHosts: "opencode.ai",
      stdin: authPayload("opencode", "oauth", SECRET),
      transport: reasoning.mod,
      stubConfig: reasoning.config,
    });
    expect(ok.status, `${ok.stdout}\n${ok.stderr}`).toBe(0);

    const emptyCases = [
      { protocol: "openai-completions", body: JSON.stringify({ choices: [{ message: { content: "" } }] }) },
      { protocol: "openai-completions", body: JSON.stringify({ choices: [] }) },
      { protocol: "openai-responses", body: JSON.stringify({ output: [{ type: "reasoning", summary: [] }] }) },
      { protocol: "anthropic-messages", body: JSON.stringify({ content: [{ type: "text", text: "" }] }) },
      { protocol: "google-generate-content", body: JSON.stringify({ candidates: [{ content: { parts: [] } }] }) },
      { protocol: "openai-completions", body: "not json" },
      { protocol: "openai-completions", body: JSON.stringify({ error: { message: BODY_CANARY } }) },
    ];
    for (const item of emptyCases) {
      const caseRoot = mkdtempSync("/tmp/opencode/route-probe-");
      roots.push(caseRoot);
      const caseStub = stubTransport(caseRoot);
      caseStub.set({ status: 200, body: item.body });
      const result = probe(caseRoot, {
        provider: item.protocol === "openai-completions" ? "openkodo" : "opencode-go",
        protocol: item.protocol,
        model: item.protocol === "openai-completions" ? "muse-ember-1.1" : "gpt-6-luna",
        baseUrl:
          item.protocol === "openai-completions"
            ? "https://api.openkodo.ai/v1"
            : item.protocol === "anthropic-messages"
              ? "https://opencode.ai/zen/go"
              : "https://opencode.ai/zen/go/v1",
        trustedHosts: item.protocol === "openai-completions" ? "api.openkodo.ai" : "opencode.ai",
        stdin:
          item.protocol === "openai-completions"
            ? JSON.stringify({ kind: "provider-config", provider: "openkodo", settings: { apiKey: SECRET } })
            : authPayload("opencode", "oauth", SECRET),
        transport: caseStub.mod,
        stubConfig: caseStub.config,
      });
      expect(result.status, `${item.protocol} ${item.body}: ${result.stdout}\n${result.stderr}`).toBe(50);
      expect(result.stdout + result.stderr).not.toContain(SECRET);
      expect(result.stdout + result.stderr).not.toContain(BODY_CANARY);
    }
  });

  it("rejects banned MiniMax M3 models before transport on every provider", () => {
    const cases = [
      { provider: "minimax-cn-coding-plan", model: "MiniMax-M3" },
      { provider: "opencode-go", model: "minimax_m3" },
      { provider: "openkodo", model: "MINIMAXM3" },
    ];
    for (const item of cases) {
      const root = mkdtempSync("/tmp/opencode/route-probe-");
      roots.push(root);
      const stub = stubTransport(root);
      stub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
      const result = probe(root, {
        provider: item.provider,
        model: item.model,
        transport: stub.mod,
        stubConfig: stub.config,
      });
      expect(result.status, `${item.provider}/${item.model}: ${result.stdout}\n${result.stderr}`).toBe(2);
      expect(stub.calls(), `${item.provider}/${item.model}: no request`).toHaveLength(0);
    }
  });

  it("sends OAuth only to the endpoint of its subscription", () => {
    const allowed = [
      {
        provider: "kimi-code-plan-cn",
        model: "k3.2-flash",
        baseUrl: "https://api.kimi.com/coding/v1",
        trustedHosts: "api.kimi.com",
        expectedUrl: "https://api.kimi.com/coding/v1/chat/completions",
      },
      {
        provider: "opencode",
        model: "mimo-v2.6-flash-free",
        baseUrl: "https://opencode.ai/inference/openai/v1",
        trustedHosts: "opencode.ai",
        expectedUrl: "https://opencode.ai/inference/openai/v1/chat/completions",
      },
      {
        provider: "openai",
        model: "gpt-6.2-sol",
        baseUrl: "https://api.openai.com/v1",
        trustedHosts: "api.openai.com",
        expectedUrl: "https://api.openai.com/v1/chat/completions",
      },
    ];
    for (const item of allowed) {
      const root = mkdtempSync("/tmp/opencode/route-probe-");
      roots.push(root);
      const stub = stubTransport(root);
      stub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
      const result = probe(root, {
        provider: item.provider,
        model: item.model,
        baseUrl: item.baseUrl,
        trustedHosts: item.trustedHosts,
        stdin: authPayload(item.provider, "oauth", SECRET),
        transport: stub.mod,
        stubConfig: stub.config,
      });
      expect(result.status, `${item.provider}: ${result.stdout}\n${result.stderr}`).toBe(0);
      expect(stub.calls()).toHaveLength(1);
      expect(stub.calls()[0].url).toBe(item.expectedUrl);
    }

    const rejected = [
      {
        provider: "kimi-code-plan-cn",
        model: "k3.2-flash",
        baseUrl: "https://api.moonshot.cn/v1",
        trustedHosts: "api.moonshot.cn",
      },
      {
        provider: "opencode",
        model: "mimo-v2.6-flash-free",
        baseUrl: "https://opencode.ai/zen/v1",
        trustedHosts: "opencode.ai",
      },
      {
        provider: "openai",
        model: "gpt-6.2-sol",
        baseUrl: "https://api.openai.com/other",
        trustedHosts: "api.openai.com",
      },
      {
        provider: "openkodo",
        model: "muse-ember-1.1",
        baseUrl: "https://api.openkodo.ai/v1",
        trustedHosts: "api.openkodo.ai",
      },
    ];
    for (const item of rejected) {
      const root = mkdtempSync("/tmp/opencode/route-probe-");
      roots.push(root);
      const stub = stubTransport(root);
      stub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
      const result = probe(root, {
        provider: item.provider,
        model: item.model,
        baseUrl: item.baseUrl,
        trustedHosts: item.trustedHosts,
        stdin: authPayload(item.provider, "oauth", SECRET),
        transport: stub.mod,
        stubConfig: stub.config,
      });
      expect(result.status, `${item.provider} ${item.baseUrl}: ${result.stdout}\n${result.stderr}`).toBe(2);
      expect(stub.calls(), `${item.provider} ${item.baseUrl}: no request`).toHaveLength(0);
      expect(result.stdout + result.stderr).not.toContain(SECRET);
    }
  });

  it("maps HTTP 401 and 429, refuses redirects, and maps timeouts and server faults", () => {
    const mapping: Array<[number, number]> = [
      [401, 41],
      [429, 49],
      [302, 2],
      [400, 2],
      [500, 50],
    ];
    for (const [status, expected] of mapping) {
      const root = mkdtempSync("/tmp/opencode/route-probe-");
      roots.push(root);
      const stub = stubTransport(root);
      stub.set({
        status,
        headers: status === 302 ? { location: "https://evil.example/v1" } : {},
        body: JSON.stringify({ error: { message: BODY_CANARY } }),
      });
      const result = probe(root, { transport: stub.mod, stubConfig: stub.config });
      expect(result.status, `HTTP ${status}: ${result.stdout}\n${result.stderr}`).toBe(expected);
      expect(result.stdout + result.stderr).not.toContain(SECRET);
      expect(result.stdout + result.stderr).not.toContain(BODY_CANARY);
      expect(stub.calls(), `HTTP ${status}: no retry or redirect follow`).toHaveLength(1);
    }

    const timeoutRoot = mkdtempSync("/tmp/opencode/route-probe-");
    roots.push(timeoutRoot);
    const timeoutStub = stubTransport(timeoutRoot);
    timeoutStub.set({ hang: true });
    const started = Date.now();
    const timeout = probe(timeoutRoot, {
      timeoutMs: "80",
      transport: timeoutStub.mod,
      stubConfig: timeoutStub.config,
    });
    expect(timeout.status, `${timeout.stdout}\n${timeout.stderr}`).toBe(50);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(timeoutStub.calls()).toHaveLength(1);

    const throwRoot = mkdtempSync("/tmp/opencode/route-probe-");
    roots.push(throwRoot);
    const throwStub = stubTransport(throwRoot);
    throwStub.set({ throws: true });
    const thrown = probe(throwRoot, { transport: throwStub.mod, stubConfig: throwStub.config });
    expect(thrown.status).toBe(50);
  });

  it("rejects untrusted destinations, unsupported protocols, and malformed credentials before transport", () => {
    const cases = [
      { baseUrl: "http://api.openkodo.ai/v1", trustedHosts: "api.openkodo.ai" },
      { baseUrl: "https://evil.example/v1", trustedHosts: "api.openkodo.ai" },
      { baseUrl: "https://api.openkodo.ai.evil.example/v1", trustedHosts: "api.openkodo.ai" },
      { baseUrl: "https://user:pass@api.openkodo.ai/v1", trustedHosts: "api.openkodo.ai" },
      { baseUrl: "https://api.openkodo.ai/v1?token=1", trustedHosts: "api.openkodo.ai" },
      { baseUrl: "https://api.openkodo.ai/v1#frag", trustedHosts: "api.openkodo.ai" },
      { baseUrl: "https://api.openkodo.ai:444/v1", trustedHosts: "api.openkodo.ai" },
    ];
    for (const item of cases) {
      const root = mkdtempSync("/tmp/opencode/route-probe-");
      roots.push(root);
      const stub = stubTransport(root);
      stub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
      const result = probe(root, {
        baseUrl: item.baseUrl,
        trustedHosts: item.trustedHosts,
        transport: stub.mod,
        stubConfig: stub.config,
      });
      expect(result.status, `${item.baseUrl}: ${result.stdout}\n${result.stderr}`).toBe(2);
      expect(stub.calls(), `${item.baseUrl}: no request`).toHaveLength(0);
      expect(result.stdout + result.stderr).not.toContain(SECRET);
    }

    const unsupportedRoot = mkdtempSync("/tmp/opencode/route-probe-");
    roots.push(unsupportedRoot);
    const unsupportedStub = stubTransport(unsupportedRoot);
    unsupportedStub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
    const unsupported = probe(unsupportedRoot, {
      protocol: "unsupported-protocol",
      transport: unsupportedStub.mod,
      stubConfig: unsupportedStub.config,
    });
    expect(unsupported.status).toBe(2);
    expect(unsupportedStub.calls()).toHaveLength(0);

    const badPayloads = [
      "not json",
      "[]",
      JSON.stringify([{ integrationID: "other", active: true, value: { type: "key", key: SECRET } }]),
      JSON.stringify([
        { integrationID: "openkodo", active: true, value: { type: "key", key: SECRET } },
        { integrationID: "openkodo", active: true, value: { type: "key", key: SECRET2 } },
      ]),
      JSON.stringify({ kind: "provider-config", provider: "other", settings: { apiKey: SECRET } }),
      JSON.stringify({ kind: "provider-config", provider: "openkodo", settings: { apiKey: "" } }),
      JSON.stringify({ kind: "provider-config", provider: "openkodo", settings: { apiKey: "{env:OPENKODO_KEY}" } }),
      JSON.stringify({ kind: "provider-config", provider: "openkodo", settings: { apiKey: "{file:/run/secrets/openkodo}" } }),
      JSON.stringify([
        {
          integrationID: "openkodo",
          active: true,
          value: { type: "key", key: "{env:OPENKODO_KEY}", access: "{env:OPENKODO_KEY}" },
        },
      ]),
      JSON.stringify([
        {
          integrationID: "openkodo",
          active: true,
          value: { type: "oauth", access: "{file:/run/secrets/openkodo}" },
        },
      ]),
    ];
    for (const stdin of badPayloads) {
      const root = mkdtempSync("/tmp/opencode/route-probe-");
      roots.push(root);
      const stub = stubTransport(root);
      stub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
      const result = probe(root, { stdin, transport: stub.mod, stubConfig: stub.config });
      expect(result.status, `${stdin}: ${result.stdout}\n${result.stderr}`).toBe(2);
      expect(stub.calls()).toHaveLength(0);
      expect(result.stdout + result.stderr).not.toContain(SECRET);
      expect(result.stdout + result.stderr).not.toContain(SECRET2);
    }
  });

  it("uses provider-config keys and store key entries without writing them to disk", () => {
    const root = mkdtempSync("/tmp/opencode/route-probe-");
    roots.push(root);
    const stub = stubTransport(root);
    stub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
    const result = probe(root, {
      stdin: authPayload("openkodo", "key", SECRET),
      transport: stub.mod,
      stubConfig: stub.config,
    });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout + result.stderr).not.toContain(SECRET);
    expect(filesHolding(root, SECRET), "proof that no credential value is written").toEqual([]);
  });
});

describe("route preflight host contract", () => {
  it("is executable and rejects bad invocations, banned routes, and unsupported providers before Podman", () => {
    const f = makeRepo();
    const scriptPath = join(f.harness, "route-preflight.sh");
    expect(statSync(scriptPath).mode & 0o111).not.toBe(0);
    f.control({ mode: "exit", exitCode: 0 });
    const cases: Array<[string, string[]?]> = [
      ["missing argument", [scriptPath]],
      ["extra argument", [scriptPath, "openkodo/muse-ember-1.1", "extra"]],
      ["empty route", [scriptPath, ""]],
      ["malformed route", [scriptPath, "openkodo"]],
      ["path traversal route", [scriptPath, "../openkodo/muse"]],
      ["MiniMax M3", [scriptPath, "minimax-cn-coding-plan/MiniMax-M3"]],
      ["MiniMax M3 underscore", [scriptPath, "opencode-go/minimax_m3"]],
      ["MiniMax M3 effort", [scriptPath, "minimax-cn-coding-plan/MiniMax-M3#high"]],
      ["MiniMax M3 long context", [scriptPath, "minimax-cn-coding-plan/MiniMax-M3[1m]"]],
      ["MiniMax M3 openkodo", [scriptPath, "openkodo/minimax_m3"]],
      ["MiniMax M3 openai", [scriptPath, "openai/MiniMax-M3"]],
      ["Claude before reset", [scriptPath, "opencode-go/claude-haiku-5-5"]],
      ["Claude agent route", [scriptPath, "claude-agent/sonnet#high"]],
      ["unsupported provider", [scriptPath, "opendesign/glm-5.4"]],
      ["Ark other model", [scriptPath, "volcengine-agent-plan/glm-5.4"]],
      ["unpriced Go model", [scriptPath, "opencode-go/not-a-model"]],
    ];
    for (const [label, argv] of cases) {
      const result = f.run(undefined, {}, argv);
      expect(result.status, `${label}: ${result.stdout}\n${result.stderr}`).toBe(2);
      expect(result.status, label).not.toBe(0);
      expect(f.podmanCalls(), `${label}: no Podman call`).toHaveLength(0);
      expect(f.opencodeCalls(), `${label}: no OpenCode call`).toHaveLength(0);
    }
  });

  it("fails closed on untrusted destinations, unproven protocols, malformed config, and missing credentials", () => {
    const badConfigs: Array<[string, unknown, string]> = [
      ["openkodo missing config", null, "openkodo"],
      ["openkodo malformed config", `{"providers":{"openkodo":{"settings":{"apiKey":"${SECRET}"}}`, "openkodo"],
      ["openkodo untrusted host", {
        providers: {
          openkodo: {
            package: PROVIDER_CONFIG,
            settings: { baseURL: "https://evil.example/v1", apiKey: SECRET },
          },
        },
      }, "openkodo"],
      ["openkodo http endpoint", {
        providers: {
          openkodo: {
            package: PROVIDER_CONFIG,
            settings: { baseURL: "http://api.openkodo.ai/v1", apiKey: SECRET },
          },
        },
      }, "openkodo"],
      ["openkodo userinfo endpoint", {
        providers: {
          openkodo: {
            package: PROVIDER_CONFIG,
            settings: { baseURL: "https://user:pass@api.openkodo.ai/v1", apiKey: SECRET },
          },
        },
      }, "openkodo"],
      ["openkodo unknown package", {
        providers: {
          openkodo: {
            package: "@evil/provider",
            settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: SECRET },
          },
        },
      }, "openkodo"],
      ["kimi unknown package override", {
        providers: {
          "kimi-code-plan-cn": {
            package: "@evil/provider",
            settings: { apiKey: SECRET },
          },
        },
      }, "kimi-code-plan-cn/k3.2-flash"],
      ["kimi untrusted endpoint override", {
        providers: {
          "kimi-code-plan-cn": {
            package: PROVIDER_CONFIG,
            settings: { baseURL: "https://evil.example/v1", apiKey: SECRET },
          },
        },
      }, "kimi-code-plan-cn/k3.2-flash"],
      ["kimi partial package override", {
        providers: {
          "kimi-code-plan-cn": {
            package: PROVIDER_CONFIG,
            settings: { apiKey: SECRET },
          },
        },
      }, "kimi-code-plan-cn/k3.2-flash"],
      ["kimi partial endpoint override", {
        providers: {
          "kimi-code-plan-cn": {
            settings: { baseURL: "https://api.kimi.com/coding/v1", apiKey: SECRET },
          },
        },
      }, "kimi-code-plan-cn/k3.2-flash"],
      ["kimi malformed settings", {
        providers: { "kimi-code-plan-cn": { settings: [] } },
      }, "kimi-code-plan-cn/k3.2-flash"],
      ["kimi unresolved env reference", {
        providers: { "kimi-code-plan-cn": { settings: { apiKey: "{env:KIMI_KEY}" } } },
      }, "kimi-code-plan-cn/k3.2-flash"],
      ["minimax protocol unproven", {
        providers: { "minimax-cn-coding-plan": { settings: { apiKey: SECRET } } },
      }, "minimax-cn-coding-plan/DeepSeek-Flash#high"],
      ["minimax unverified chat package", {
        providers: {
          "minimax-cn-coding-plan": {
            package: "@opencode/ai/providers/minimax/chat",
            settings: { baseURL: "https://api.minimaxi.com/v1", apiKey: SECRET },
          },
        },
      }, "minimax-cn-coding-plan/MiniMax-M3.1-Flash"],
      ["openai protocol unproven", {
        providers: { openai: { settings: { apiKey: SECRET } } },
      }, "openai/gpt-6.2-sol#high"],
      ["openkodo unresolved file reference", {
        providers: {
          openkodo: {
            package: PROVIDER_CONFIG,
            settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: "{file:/run/secrets/openkodo}" },
          },
        },
      }, "openkodo/muse-ember-1.1"],
    ];
    for (const [label, config, route] of badConfigs) {
      const f = makeRepo();
      if (config === null) rmSync(f.configPath, { force: true });
      else f.writeConfig(config);
      f.control({ mode: "exit", exitCode: 0 });
      const result = f.run(String(route));
      expect(result.status, `${label}: ${result.stdout}\n${result.stderr}`).toBe(2);
      expect(f.podmanCalls(), `${label}: no Podman call`).toHaveLength(0);
      expect(result.stdout + result.stderr).not.toContain(SECRET);
      expect(filesHolding(f.runtime, SECRET), `${label}: no secret staging`).toEqual([]);
      expect(filesHolding(f.harness, SECRET), `${label}: no secret in repo`).toEqual([]);
    }
  });

  it("fails closed when the Go pricing table names an unproven API or unsupported cap", () => {
    const f = makeRepo();
    const pricingPath = join(f.harness, "go-pricing.json");
    const pricing = JSON.parse(readFileSync(pricingPath, "utf8"));
    pricing.models["glm-5.3-flash"].api = "responses-without-cap";
    writeFileSync(pricingPath, JSON.stringify(pricing));
    f.control({ mode: "exit", exitCode: 0 });
    const result = f.run("opencode-go/glm-5.3-flash");
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(2);
    expect(f.podmanCalls()).toHaveLength(0);
  });

  it("runs one isolated Podman inference for OpenKodo with the same image and credential path", () => {
    const f = makeRepo();
    const stub = stubTransport(f.root);
    stub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
    f.writeConfig({
      providers: {
        openkodo: {
          package: PROVIDER_CONFIG,
          settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: SECRET },
        },
      },
    });
    f.control({
      mode: "bridge",
      transport: stub.mod,
      stubConfig: stub.config,
      stdoutCanary: BODY_CANARY,
      stderrCanary: BODY_CANARY,
    });
    const result = f.run("openkodo/muse-ember-1.1");
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout + result.stderr).not.toContain(SECRET);
    expect(result.stdout + result.stderr).not.toContain(BODY_CANARY);

    const calls = f.podmanCalls();
    expect(calls, "exactly one container call").toHaveLength(1);
    const argv = calls[0].argv;
    expect(argv).toContain(IMAGE);
    for (const flag of [
      "run",
      "--rm",
      "-i",
      "--pull=never",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--userns=keep-id",
      "--network",
      "slirp4netns:allow_host_loopback=false",
    ]) {
      expect(argv, `argv contains ${flag}`).toContain(flag);
    }
    expect(argv).toContain("--user");
    expect(argv).toContain(`${process.getuid()}:${process.getgid()}`);
    expect(argv.join("\n")).not.toContain(SECRET);
    expect(JSON.stringify(calls[0].env)).not.toContain(SECRET);
    const envArgs = argv.flatMap((arg, index) => (arg === "--env" ? [argv[index + 1]] : []));
    expect(envArgs).toContain("HOME=/tmp/home");
    expect(envArgs).toContain("XDG_CONFIG_HOME=/tmp/config");
    expect(envArgs).toContain("OPENCODE_DISABLE_AUTOUPDATE=1");
    expect(envArgs.join("\n")).not.toContain(SECRET);
    expect(envArgs.some((entry) => entry.startsWith("ROUTE_PREFLIGHT_PROTOCOL=openai-completions"))).toBe(true);
    expect(envArgs.some((entry) => entry.startsWith("ROUTE_PREFLIGHT_BASE_URL=https://api.openkodo.ai/v1"))).toBe(true);

    const stdin = readFileSync(f.podmanStdin, "utf8");
    expect(JSON.parse(stdin)).toMatchObject({
      schema: 1,
      kind: "provider-config",
      provider: "openkodo",
      settings: { apiKey: SECRET },
    });

    expect(calls[0].temp_entries.filter((name: string) => name.startsWith("route-preflight"))).toEqual([]);
    expect(calls[0].runtime_files, "credential was staged under the benchmark runtime path").toContainEqual(
      expect.objectContaining({
        path: expect.stringMatching(/^lending-desk-bench\/route-preflight[^/]*\/payload$/),
        mode: 0o600,
      }),
    );
    const runtimePayload = calls[0].runtime_files.find((entry: any) => entry.path.endsWith("/payload"));
    expect(runtimePayload).toBeDefined();
    expect(filesUnder(f.runtime), "staging is removed after the call").toEqual([]);
    expect(filesHolding(f.runtime, SECRET)).toEqual([]);
    expect(filesHolding(f.home, SECRET)).toEqual([]);
    expect(filesHolding(f.harness, SECRET)).toEqual([]);
    const hostTmp = join(f.harness, ".tmp");
    const hostJobs = existsSync(hostTmp)
      ? readdirSync(hostTmp).filter((name) => name.startsWith("opencode-host-"))
      : [];
    expect(hostJobs, "job folder is removed").toEqual([]);
    expect(stub.calls()).toHaveLength(1);
    const request = stub.calls()[0];
    expect(request.url).toBe("https://api.openkodo.ai/v1/chat/completions");
    expect(request.headers.authorization).toBe(sha256(`Bearer ${SECRET}`));
  });

  it("uses the Console credential helper path and same isolated home for OpenCode Go", () => {
    const f = makeRepo();
    const stub = stubTransport(f.root);
    stub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
    f.writeConfig({ providers: {} });
    f.control({ mode: "bridge", transport: stub.mod, stubConfig: stub.config });
    const result = f.run("opencode-go/glm-5.3-flash");
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout + result.stderr).not.toContain(SECRET);
    const calls = f.podmanCalls();
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0].argv)).not.toContain(SECRET);
    expect(JSON.stringify(calls[0].env)).not.toContain(SECRET);
    const stdin = JSON.parse(readFileSync(f.podmanStdin, "utf8"));
    expect(Array.isArray(stdin)).toBe(true);
    expect(stdin[0]).toMatchObject({ integrationID: "opencode", active: true });
    expect(stdin[0].value.access).toBe(SECRET);
    expect(stdin[0].value.refresh).toBe("inert");
    expect(filesHolding(f.runtime, SECRET)).toEqual([]);
    expect(filesHolding(f.home, SECRET)).toEqual([]);
    expect(calls[0].runtime_files).toContainEqual(
      expect.objectContaining({
        path: expect.stringMatching(/^lending-desk-bench\/route-preflight[^/]*\/payload$/),
        mode: 0o600,
      }),
    );
    const request = stub.calls()[0];
    expect(request.url).toBe("https://opencode.ai/zen/go/v1/chat/completions");
    expect(request.headers.authorization).toBe(sha256(`Bearer ${SECRET}`));
  });

  it("uses Kimi defaults without overrides and rejects malformed or untrusted overrides", () => {
    const kimi = makeRepo();
    const kimiStub = stubTransport(kimi.root);
    kimiStub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
    kimi.writeConfig({ providers: { "kimi-code-plan-cn": { settings: { apiKey: SECRET } } } });
    kimi.control({ mode: "bridge", transport: kimiStub.mod, stubConfig: kimiStub.config });
    const kimiResult = kimi.run("kimi-code-plan-cn/k3.2-flash");
    expect(kimiResult.status, `${kimiResult.stdout}\n${kimiResult.stderr}`).toBe(0);
    expect(kimiStub.calls()).toHaveLength(1);
    expect(kimiStub.calls()[0].url).toBe("https://api.kimi.com/coding/v1/chat/completions");
    expect(kimiStub.calls()[0].headers.authorization).toBe(sha256(`Bearer ${SECRET}`));
    expect(kimiResult.stdout + kimiResult.stderr).not.toContain(SECRET);
    expect(filesHolding(kimi.runtime, SECRET)).toEqual([]);

    const trusted = makeRepo();
    const trustedStub = stubTransport(trusted.root);
    trustedStub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
    trusted.writeConfig({
      providers: {
        "kimi-code-plan-cn": {
          package: PROVIDER_CONFIG,
          settings: { baseURL: "https://api.moonshot.cn/v1", apiKey: SECRET },
        },
      },
    });
    trusted.control({ mode: "bridge", transport: trustedStub.mod, stubConfig: trustedStub.config });
    const trustedResult = trusted.run("kimi-code-plan-cn/k3.2-flash");
    expect(trustedResult.status, `${trustedResult.stdout}\n${trustedResult.stderr}`).toBe(0);
    expect(trustedStub.calls()).toHaveLength(1);
    expect(trustedStub.calls()[0].url).toBe("https://api.moonshot.cn/v1/chat/completions");

    const oauth = makeRepo();
    const oauthStub = stubTransport(oauth.root);
    oauthStub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
    oauth.writeConfig({
      providers: {
        "kimi-code-plan-cn": {
          package: PROVIDER_CONFIG,
          settings: { baseURL: "https://api.moonshot.cn/v1" },
        },
      },
    });
    writeFileSync(oauth.sharedPath, authPayload("kimi-code-plan-cn", "oauth", SECRET));
    oauth.control({ mode: "bridge", transport: oauthStub.mod, stubConfig: oauthStub.config });
    const oauthResult = oauth.run("kimi-code-plan-cn/k3.2-flash");
    expect(oauthResult.status, `${oauthResult.stdout}\n${oauthResult.stderr}`).toBe(2);
    expect(oauthStub.calls(), "OAuth must not reach an override endpoint").toHaveLength(0);
    expect(oauthResult.stdout + oauthResult.stderr).not.toContain(SECRET);
    expect(filesHolding(oauth.runtime, SECRET)).toEqual([]);
  });

  it("refuses unresolved credential references from the store before network", () => {
    const f = makeRepo();
    const stub = stubTransport(f.root);
    stub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
    f.writeConfig({ providers: { "kimi-code-plan-cn": { settings: {} } } });
    writeFileSync(f.sharedPath, authPayload("kimi-code-plan-cn", "key", "{env:KIMI_KEY}"));
    f.control({ mode: "bridge", transport: stub.mod, stubConfig: stub.config });
    const result = f.run("kimi-code-plan-cn/k3.2-flash");
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(2);
    expect(stub.calls(), "the reference must not reach the network").toHaveLength(0);
    expect(result.stdout + result.stderr).not.toContain("KIMI_KEY");
    expect(filesHolding(f.runtime, "KIMI_KEY")).toEqual([]);
    expect(filesHolding(f.home, "KIMI_KEY")).toEqual([]);
    expect(filesHolding(f.harness, "KIMI_KEY")).toEqual([]);
  });

  it("covers OpenCode free Console routes and the proven Ark route", () => {
    const free = makeRepo();
    const freeStub = stubTransport(free.root);
    freeStub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
    free.writeConfig({ providers: {} });
    free.control({ mode: "bridge", transport: freeStub.mod, stubConfig: freeStub.config });
    const freeResult = free.run("opencode/mimo-v2.6-flash-free");
    expect(freeResult.status, `${freeResult.stdout}\n${freeResult.stderr}`).toBe(0);
    expect(freeResult.stdout + freeResult.stderr).not.toContain(SECRET);
    expect(freeStub.calls()).toHaveLength(1);
    expect(freeStub.calls()[0].url).toBe("https://opencode.ai/inference/openai/v1/chat/completions");
    expect(freeStub.calls()[0].headers.authorization).toBe(sha256(`Bearer ${SECRET}`));

    const ark = makeRepo();
    const arkStub = stubTransport(ark.root);
    arkStub.set({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "A" } }] }) });
    ark.writeConfig({
      providers: {
        "volcengine-agent-plan": {
          package: PROVIDER_CONFIG,
          settings: {
            baseURL: "https://ark.cn-beijing.volces.com/api/v3",
            apiKey: SECRET,
          },
        },
      },
    });
    ark.control({ mode: "bridge", transport: arkStub.mod, stubConfig: arkStub.config });
    const arkResult = ark.run("volcengine-agent-plan/glm-5.3-flash");
    expect(arkResult.status, `${arkResult.stdout}\n${arkResult.stderr}`).toBe(0);
    expect(arkResult.stdout + arkResult.stderr).not.toContain(SECRET);
    expect(arkStub.calls()).toHaveLength(1);
    expect(arkStub.calls()[0].url).toBe("https://ark.cn-beijing.volces.com/api/v3/chat/completions");
    expect(arkStub.calls()[0].headers.authorization).toBe(sha256(`Bearer ${SECRET}`));
  });

  it("propagates the contract exit codes and never exposes Podman output", () => {
    const cases: Array<[number, number]> = [
      [0, 0],
      [41, 41],
      [49, 49],
      [50, 50],
      [17, 2],
      [125, 2],
    ];
    for (const [exitCode, expected] of cases) {
      const f = makeRepo();
      f.writeConfig({
        providers: {
          openkodo: {
            package: PROVIDER_CONFIG,
            settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: SECRET },
          },
        },
      });
      f.control({
        mode: "exit",
        exitCode,
        stdoutCanary: `${BODY_CANARY} ${SECRET}`,
        stderrCanary: `${BODY_CANARY} ${SECRET}`,
      });
      const result = f.run("openkodo/muse-ember-1.1");
      expect(result.status, `podman exit ${exitCode}: ${result.stdout}\n${result.stderr}`).toBe(expected);
      expect(result.stdout + result.stderr).not.toContain(SECRET);
      expect(result.stdout + result.stderr).not.toContain(BODY_CANARY);
      expect(filesUnder(f.runtime)).toEqual([]);
    }
  });

  it("bounds the Podman wait and returns 50 on timeout", () => {
    const f = makeRepo();
    f.writeConfig({
      providers: {
        openkodo: {
          package: PROVIDER_CONFIG,
          settings: { baseURL: "https://api.openkodo.ai/v1", apiKey: SECRET },
        },
      },
    });
    f.control({
      mode: "hang",
      stdoutCanary: BODY_CANARY,
      stderrCanary: BODY_CANARY,
    });
    const started = Date.now();
    const result = f.run("openkodo/muse-ember-1.1", { BENCH_ROUTE_PREFLIGHT_TIMEOUT_S: "1" });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(50);
    expect(Date.now() - started).toBeLessThan(7000);
    expect(result.stdout + result.stderr).not.toContain(SECRET);
    expect(result.stdout + result.stderr).not.toContain(BODY_CANARY);
    expect(filesUnder(f.runtime)).toEqual([]);
  });
});
