import { describe, expect, it } from "vitest";
import { extractProviderConfigMeta, safeEndpoint } from "../../provider-config-meta.ts";

const SENTINEL = "SENTINEL_SECRET_DO_NOT_LEAK_9f3a";

describe("provider config metadata allowlist", () => {
  it("keeps only required non-secret provider metadata", () => {
    const doc = {
      providers: {
        "openkodo": {
          name: "OpenKodo",
          package: "@opencode/ai/providers/openai-compatible",
          api: "https://api.openkodo.ai/v1",
          settings: {
            baseURL: "https://api.openkodo.ai/v1",
            apiKey: SENTINEL,
            accessToken: SENTINEL,
            clientSecret: SENTINEL,
            headers: { Authorization: `Bearer ${SENTINEL}` },
          },
          discovery: { format: "openrouter", token: SENTINEL },
          models: {
            "muse-ember-1.1": { name: "Muse", options: { apiKey: SENTINEL } },
          },
        },
      },
    };
    const meta = extractProviderConfigMeta(doc, "openkodo");
    expect(meta).toEqual({
      name: "OpenKodo",
      package: "@opencode/ai/providers/openai-compatible",
      api: "https://api.openkodo.ai/v1",
      settings: { baseURL: "https://api.openkodo.ai/v1" },
    });
    expect(JSON.stringify(meta)).not.toContain(SENTINEL);
    expect(JSON.stringify(meta)).not.toContain("accessToken");
    expect(JSON.stringify(meta)).not.toContain("clientSecret");
    expect(JSON.stringify(meta)).not.toContain("headers");
    expect(JSON.stringify(meta)).not.toContain("discovery");
    expect(JSON.stringify(meta)).not.toContain("models");
  });

  it("maps legacy options endpoint and rejects unsafe endpoint forms", () => {
    const doc = {
      provider: {
        "kimi-code-plan-cn": {
          npm: "@opencode/ai/providers/openai-compatible",
          options: {
            baseURL: "https://kimi.example/v1",
            apiKey: SENTINEL,
          },
        },
      },
    };
    const meta = extractProviderConfigMeta(doc, "kimi-code-plan-cn");
    expect(meta).toEqual({
      npm: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: "https://kimi.example/v1" },
    });
    expect(JSON.stringify(meta)).not.toContain(SENTINEL);
  });

  it("rejects endpoint URLs with userinfo, query, or fragment", () => {
    expect(safeEndpoint("https://user:pass@example.com/v1")).toBe("");
    expect(safeEndpoint("https://example.com/v1?key=SENTINEL")).toBe("");
    expect(safeEndpoint("https://example.com/v1#frag")).toBe("");
    expect(safeEndpoint("ftp://example.com/v1")).toBe("");
    expect(safeEndpoint("javascript:alert(1)")).toBe("");
    const doc = {
      providers: {
        bad: {
          package: "@opencode/ai/providers/openai-compatible",
          settings: { baseURL: "https://user:pass@example.com/v1?token=SENTINEL#x" },
          api: "https://ok.example/v1?secret=SENTINEL",
        },
      },
    };
    const meta = extractProviderConfigMeta(doc, "bad");
    expect(meta).toEqual({ package: "@opencode/ai/providers/openai-compatible" });
    expect(JSON.stringify(meta)).not.toContain(SENTINEL);
  });
});
