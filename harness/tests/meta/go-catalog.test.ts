import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GO_CATALOG_URL, fetchCatalogIds } from "../../go-cost";

/**
 * Phase 1 Red of the public Go catalog track (go_catalog_20261203).
 *
 * The fixture is a trimmed copy of the public endpoint body of 2026-12-04.
 * Tests read the fixture bytes and never re-serialize them for the valid
 * case. Derived invalid or variant bodies come from `structuredClone` of the
 * parsed fixture, one edit, and `JSON.stringify`. No test touches the
 * network: every `fetch` is a stub. The new-module cases use dynamic
 * `import()`, so the guard cases still run before `harness/go-catalog.ts`
 * exists.
 */

const FIXTURE_PATH = resolve(import.meta.dirname, "../meta/fixtures/go-catalog/endpoint-2026-12-04.json");
const PROVENANCE_PATH = resolve(import.meta.dirname, "../../provenance.ts");
const RAW_FIXTURE = readFileSync(FIXTURE_PATH, "utf8");
const FIXTURE_DOC = JSON.parse(RAW_FIXTURE) as { object: string; data: Array<Record<string, unknown>> };

const CHAT_IDS = [
  "claude-haiku-5-5",
  "deepseek-v4.1-flash",
  "gemini-4-argon",
  "gpt-5.6-luna",
  "gpt-6-luna",
  "grok-4.7",
  "iceman-contributor-free",
  "qwen4-max",
] as const;

function derivedBody(edit: (doc: typeof FIXTURE_DOC) => void): string {
  const doc = structuredClone(FIXTURE_DOC);
  edit(doc);
  return JSON.stringify(doc);
}

function row(doc: typeof FIXTURE_DOC, id: string): Record<string, unknown> {
  const found = doc.data.find((entry) => entry["id"] === id);
  if (!found) throw new Error(`fixture row ${id} is missing`);
  return found;
}

function captureErrors<T>(run: () => T): { result: T; lines: string[] } {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  const lines: string[] = [];
  try {
    const result = run();
    lines.push(...spy.mock.calls.map((args) => args.map(String).join(" ")));
    return { result, lines };
  } finally {
    spy.mockRestore();
  }
}

async function captureErrorsAsync<T>(run: () => Promise<T>): Promise<{ result: T; lines: string[] }> {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  const lines: string[] = [];
  try {
    const result = await run();
    lines.push(...spy.mock.calls.map((args) => args.map(String).join(" ")));
    return { result, lines };
  } finally {
    spy.mockRestore();
  }
}

/** Whole-line compare of the rejection log lines (anti-pattern A7). */
function rejectionLines(lines: string[]): string[] {
  return lines.filter((line) => line.startsWith("go-catalog: rejecting model="));
}

/**
 * HTTP header names are case-insensitive, so the check covers plain objects
 * of any key case, Headers instances, and entry arrays (review RA-3/RB-3).
 */
function assertNoCredentialHeaders(init: RequestInit | undefined, label: string): void {
  const headers = init?.headers;
  if (headers === undefined) return;
  const names: string[] = [];
  if (headers instanceof Headers) {
    headers.forEach((_value, name) => names.push(name));
  } else if (Array.isArray(headers)) {
    names.push(...headers.map((entry) => String(entry[0])));
  } else {
    names.push(...Object.keys(headers as Record<string, unknown>));
  }
  const lowered = names.map((name) => name.toLowerCase());
  expect(lowered, `${label} must not send an authorization header`).not.toContain("authorization");
  expect(lowered, `${label} must not send a cookie header`).not.toContain("cookie");
}

/** The init of every recorded call must carry no credential header. */
function assertCallsWithoutCredentials(calls: Array<{ init?: RequestInit }>): void {
  for (const [index, call] of calls.entries()) {
    assertNoCredentialHeaders(call.init, `public catalog call ${index + 1}`);
  }
}

function rejectionOf(lines: string[], id: string): string[] {
  return lines.filter((line) => line.startsWith(`go-catalog: rejecting model=${id} reason=`));
}

/**
 * A body with a literal `1e999` number, which JSON.stringify cannot emit.
 * The marker is a quoted JSON string, so the replacement changes only the
 * number and keeps the key.
 */
function withRawNumber(body: string, marker: string, replacement: string): string {
  if (!body.includes(marker)) throw new Error(`the derived body lost the marker ${marker}`);
  return body.replaceAll(marker, replacement);
}

type CatalogModule = {
  parsePublicCatalog: (rawBody: string) => {
    models: Record<string, {
      rates: { input: number; output: number; cacheRead: number; cacheWrite: number };
      tiers: Array<{ inputTokensAbove: number; input: number; output: number; cacheRead: number; cacheWrite: number }>;
      monthly_usage_usd: number | null;
    }>;
    rejected: Array<{ id: string; reason: string }>;
  };
};

async function loadParser(): Promise<CatalogModule["parsePublicCatalog"]> {
  const mod = (await import("../../go-catalog")) as unknown as CatalogModule;
  expect(typeof mod.parsePublicCatalog, "harness/go-catalog.ts does not export parsePublicCatalog").toBe("function");
  return mod.parsePublicCatalog;
}

async function loadPublicFetcher(): Promise<(fetchImpl: typeof fetch, delaysSeconds?: number[]) => Promise<{ rawBody: string; fetchedAt: string }>> {
  const mod = (await import("../../go-cost")) as unknown as {
    fetchPublicCatalog?: (fetchImpl: typeof fetch, delaysSeconds?: number[]) => Promise<{ rawBody: string; fetchedAt: string }>;
  };
  expect(typeof mod.fetchPublicCatalog, "harness/go-cost.ts does not export fetchPublicCatalog").toBe("function");
  return mod.fetchPublicCatalog!;
}

type FakeResponse = { ok: boolean; status: number; text?: () => Promise<string>; json: () => Promise<unknown> };

/** A fake fetch that plays the listed steps in order and records URLs and inits. */
function fakeFetch(steps: Array<FakeResponse | Error>, calls: Array<{ url: string; init?: RequestInit }>) {
  let n = 0;
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    n += 1;
    calls.push({ url: String(url), init });
    const step = steps[n - 1] ?? steps.at(-1);
    if (step instanceof Error) throw step;
    return step;
  }) as unknown as typeof fetch;
}

function textResponse(body: string): FakeResponse {
  return {
    ok: true,
    status: 200,
    text: async () => body,
    json: async () => {
      throw new Error("json() must not be called on the public catalog response");
    },
  };
}

function statusResponse(status: number): FakeResponse {
  return { ok: false, status, json: async () => ({}) };
}

const DELAYS = [0, 0];

afterEach(() => {
  vi.useRealTimers();
});

describe("go-catalog fixture precondition", () => {
  it("holds every required shape by id", () => {
    expect(FIXTURE_DOC.object).toBe("list");
    expect(Array.isArray(FIXTURE_DOC.data)).toBe(true);
    const types = new Map(FIXTURE_DOC.data.map((entry) => [entry["id"] as string, entry["type"]]));
    expect(types.get("gpt-5.6-luna")).toBe("chat");
    expect(types.get("gpt-6-luna-decision")).toBe("decision");
    expect(types.get("text-embedding-3-small")).toBe("embedding");
    // Scalar cache write.
    expect(row(FIXTURE_DOC, "claude-haiku-5-5").cost).toMatchObject({ text: { input: { cache: { write: 0.125 } } } });
    // Object cache write with TTL keys.
    expect(row(FIXTURE_DOC, "gpt-5.6-luna").cost).toMatchObject({ text: { input: { cache: { write: { "30m": 0.25, "12h": 0.5 } } } } });
    expect(row(FIXTURE_DOC, "qwen4-max").cost).toMatchObject({ text: { input: { cache: { write: { "5m": 1.875, "1h": 3 } } } } });
    // Paired context.gt override with cache read.
    expect(row(FIXTURE_DOC, "grok-4.7").cost).toMatchObject({ text: { input: { overrides: [{ when: { context: { gt: 200000 } }, price: 4, cache: { read: 1 } }] } } });
    // cost.multipliers and cost.audio.
    expect(row(FIXTURE_DOC, "deepseek-v4.1-flash").cost).toHaveProperty("multipliers");
    expect(row(FIXTURE_DOC, "gemini-4-argon").cost).toHaveProperty("audio");
    // Null monthly usage and a zero-price chat model.
    expect(row(FIXTURE_DOC, "iceman-contributor-free").go).toMatchObject({ monthly_usage: null });
    expect(row(FIXTURE_DOC, "iceman-contributor-free").cost).toMatchObject({ text: { input: { price: 0 }, output: { price: 0 } } });
    // A chat model with numeric monthly usage.
    expect(row(FIXTURE_DOC, "claude-haiku-5-5").go).toMatchObject({ monthly_usage: { go: 15 } });
    // A decision row with an input-only override.
    expect(row(FIXTURE_DOC, "gpt-6-luna-decision").cost).toMatchObject({ text: { input: { overrides: [{ when: { context: { gt: 272000 } } }] }, output: { price: 0 } } });
    for (const id of CHAT_IDS) expect(types.get(id), `chat row ${id} is missing`).toBe("chat");
  });
});

describe("parsePublicCatalog valid fixture", () => {
  it("prices chat ids only and rejects nothing", async () => {
    const parse = await loadParser();
    const { result, lines } = captureErrors(() => parse(RAW_FIXTURE));
    expect(Object.keys(result.models).sort()).toEqual([...CHAT_IDS].sort());
    expect(result.rejected).toEqual([]);
    expect(lines).toEqual(["go-catalog: ignoring cost.multipliers for model=deepseek-v4.1-flash"]);
  });

  it("maps the rates and tiers of gpt-5.6-luna exactly", async () => {
    const parse = await loadParser();
    const { result } = captureErrors(() => parse(RAW_FIXTURE));
    const luna = result.models["gpt-5.6-luna"];
    expect(luna).toStrictEqual({
      rates: { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.25 },
      tiers: [{ inputTokensAbove: 272000, input: 0.4, output: 1.8, cacheRead: 0.04, cacheWrite: 0.5 }],
      monthly_usage_usd: 15,
    });
  });

  it("maps gpt-6-luna, grok-4.7, qwen4-max, and deepseek-v4.1-flash exactly", async () => {
    const parse = await loadParser();
    const { result } = captureErrors(() => parse(RAW_FIXTURE));
    expect(result.models["gpt-6-luna"]).toStrictEqual({
      rates: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
      tiers: [{ inputTokensAbove: 272000, input: 0.2, output: 0.75, cacheRead: 0.02, cacheWrite: 0.25 }],
      monthly_usage_usd: 15,
    });
    expect(result.models["grok-4.7"]).toStrictEqual({
      rates: { input: 2, output: 6, cacheRead: 0.5, cacheWrite: 0 },
      tiers: [{ inputTokensAbove: 200000, input: 4, output: 12, cacheRead: 1, cacheWrite: 0 }],
      monthly_usage_usd: 15,
    });
    // Object cache write without an override holds no tiers.
    expect(result.models["qwen4-max"]).toStrictEqual({
      rates: { input: 1.5, output: 4.5, cacheRead: 0.075, cacheWrite: 1.875 },
      tiers: [],
      monthly_usage_usd: 15,
    });
    // Absent cache write maps to zero; the shortest tier applies when the
    // override repeats the write object (here: no override at all).
    expect(result.models["deepseek-v4.1-flash"]).toStrictEqual({
      rates: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
      tiers: [],
      monthly_usage_usd: 100,
    });
  });

  it("keeps rates.cacheWrite equal to the frozen table", async () => {
    const parse = await loadParser();
    const { result } = captureErrors(() => parse(RAW_FIXTURE));
    const frozen = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../go-pricing.json"), "utf8")) as {
      models: Record<string, { rates: { cacheWrite: number } }>;
    };
    for (const id of ["gpt-5.6-luna", "gpt-6-luna", "qwen4-max"]) {
      expect(result.models[id].rates.cacheWrite).toBe(frozen.models[id].rates.cacheWrite);
    }
  });

  it("keeps null monthly usage and zero prices of the free model", async () => {
    const parse = await loadParser();
    const { result } = captureErrors(() => parse(RAW_FIXTURE));
    expect(result.models["iceman-contributor-free"]).toStrictEqual({
      rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      tiers: [],
      monthly_usage_usd: null,
    });
    expect(result.models["claude-haiku-5-5"]).toStrictEqual({
      rates: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
      tiers: [{ inputTokensAbove: 100000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }],
      monthly_usage_usd: 15,
    });
  });

  it("maps absent cache prices to zero and ignores unknown fields", async () => {
    const parse = await loadParser();
    const body = derivedBody((doc) => {
      const iceman = row(doc, "iceman-contributor-free");
      delete (iceman.cost as Record<string, unknown>)["text"];
      (iceman.cost as Record<string, unknown>)["text"] = { input: { price: 0 }, output: { price: 0 } };
      iceman["vendor_extension"] = { nested: true };
    });
    const { result } = captureErrors(() => parse(body));
    expect(result.models["iceman-contributor-free"]).toStrictEqual({
      rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      tiers: [],
      monthly_usage_usd: null,
    });
    expect(result.rejected).toEqual([]);
  });

  it("picks the shortest TTL tier and orders tiers numerically", async () => {
    const parse = await loadParser();
    // {"12h","1h","30m","5m"} in scrambled order gives the 5m price.
    const scrambled = derivedBody((doc) => {
      const cost = row(doc, "qwen4-max").cost as { text: { input: { cache: { write: Record<string, number> } } } };
      cost.text.input.cache.write = { "12h": 0.9, "1h": 0.6, "30m": 0.3, "5m": 0.15 };
    });
    expect(captureErrors(() => parse(scrambled)).result.models["qwen4-max"].rates.cacheWrite).toBe(0.15);
    // {"2h","90m"} gives the 90m price: 120 minutes beat 90 minutes.
    const hours = derivedBody((doc) => {
      const cost = row(doc, "qwen4-max").cost as { text: { input: { cache: { write: Record<string, number> } } } };
      cost.text.input.cache.write = { "2h": 3, "90m": 2 };
    });
    expect(captureErrors(() => parse(hours)).result.models["qwen4-max"].rates.cacheWrite).toBe(2);
  });

  it("pairs overrides by threshold, not by index, and sorts tiers numerically", async () => {
    const parse = await loadParser();
    const body = derivedBody((doc) => {
      const cost = row(doc, "gpt-5.6-luna").cost as { text: { input: Record<string, unknown>; output: Record<string, unknown> } };
      cost.text.input.overrides = [
        { when: { context: { gt: 1000000 } }, price: 0.6, cache: { read: 0.06 } },
        { when: { context: { gt: 200000 } }, price: 0.3, cache: { read: 0.03 } },
        { when: { context: { gt: 272000 } }, price: 0.4, cache: { read: 0.04, write: { "30m": 0.5, "12h": 1 } } },
      ];
      cost.text.output.overrides = [
        { when: { context: { gt: 272000 } }, price: 1.8 },
        { when: { context: { gt: 1000000 } }, price: 2.7 },
        { when: { context: { gt: 200000 } }, price: 1.35 },
      ];
    });
    const { result } = captureErrors(() => parse(body));
    expect(result.models["gpt-5.6-luna"].tiers).toStrictEqual([
      { inputTokensAbove: 200000, input: 0.3, output: 1.35, cacheRead: 0.03, cacheWrite: 0 },
      { inputTokensAbove: 272000, input: 0.4, output: 1.8, cacheRead: 0.04, cacheWrite: 0.5 },
      { inputTokensAbove: 1000000, input: 0.6, output: 2.7, cacheRead: 0.06, cacheWrite: 0 },
    ]);
    expect(result.rejected).toEqual([]);
  });

  it("ignores cost.multipliers and cost.audio and logs the multipliers line once", async () => {
    const parse = await loadParser();
    const { result, lines } = captureErrors(() => parse(RAW_FIXTURE));
    expect(result.models["deepseek-v4.1-flash"].rates).toStrictEqual({ input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 });
    expect(result.models["gemini-4-argon"].rates).toStrictEqual({ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 });
    const multiLines = lines.filter((line) => line.startsWith("go-catalog: ignoring cost.multipliers for model="));
    expect(multiLines).toEqual(["go-catalog: ignoring cost.multipliers for model=deepseek-v4.1-flash"]);
    expect(result.rejected).toEqual([]);
  });

  it("keeps a decision row with an input-only override unpriced and unrejected", async () => {
    const parse = await loadParser();
    const { result, lines } = captureErrors(() => parse(RAW_FIXTURE));
    expect(result.models["gpt-6-luna-decision"]).toBeUndefined();
    expect(result.models["text-embedding-3-small"]).toBeUndefined();
    expect(rejectionLines(lines)).toEqual([]);
    expect(result.rejected).toEqual([]);
  });
});

describe("parsePublicCatalog model isolation", () => {
  const BAD_TTLS = ["5d", "5s", "5M", "0m", "-5m", "1.5h", "5", ""] as const;

  for (const ttl of BAD_TTLS) {
    it(`rejects only qwen4-max for the unknown TTL ${JSON.stringify(ttl)}`, async () => {
      const parse = await loadParser();
      const body = derivedBody((doc) => {
        const cost = row(doc, "qwen4-max").cost as { text: { input: { cache: { write: Record<string, number> } } } };
        cost.text.input.cache.write = { [ttl]: 1.875 };
      });
      const { result, lines } = captureErrors(() => parse(body));
      expect(result.models["qwen4-max"]).toBeUndefined();
      expect(result.models["deepseek-v4.1-flash"]).toBeDefined();
      expect(result.rejected).toStrictEqual([{ id: "qwen4-max", reason: expect.any(String) }]);
      expect(result.rejected[0].reason.length).toBeGreaterThan(0);
      expect(rejectionLines(lines)).toEqual([expect.stringMatching(/^go-catalog: rejecting model=qwen4-max reason=.+$/)]);
    });
  }

  it("rejects only qwen4-max for duplicate TTL durations", async () => {
    const parse = await loadParser();
    const body = derivedBody((doc) => {
      const cost = row(doc, "qwen4-max").cost as { text: { input: { cache: { write: Record<string, number> } } } };
      cost.text.input.cache.write = { "60m": 1.875, "1h": 3 };
    });
    const { result } = captureErrors(() => parse(body));
    expect(result.models["qwen4-max"]).toBeUndefined();
    expect(result.models["deepseek-v4.1-flash"]).toBeDefined();
    expect(result.rejected.map((entry) => entry.id)).toEqual(["qwen4-max"]);
  });

  const BAD_OVERRIDES: Array<[string, string, (doc: typeof FIXTURE_DOC) => void]> = [
    ["a string threshold", "qwen4-max", (doc) => {
      const cost = row(doc, "qwen4-max").cost as { text: { input: Record<string, unknown>; output: Record<string, unknown> } };
      cost.text.input.overrides = [{ when: { context: { gt: "200000" } }, price: 3 }];
      cost.text.output.overrides = [{ when: { context: { gt: "200000" } }, price: 9 }];
    }],
    ["a non-finite threshold", "gpt-5.6-luna", (doc) => {
      const cost = row(doc, "gpt-5.6-luna").cost as { text: { input: Record<string, unknown>; output: Record<string, unknown> } };
      cost.text.input.overrides = [{ when: { context: { gt: "__NONFINITE__" } }, price: 0.4 }];
      cost.text.output.overrides = [{ when: { context: { gt: "__NONFINITE__" } }, price: 1.8 }];
    }],
    ["an unpaired input side", "qwen4-max", (doc) => {
      const cost = row(doc, "qwen4-max").cost as { text: { input: Record<string, unknown> } };
      cost.text.input.overrides = [{ when: { context: { gt: 300000 } }, price: 3 }];
    }],
    ["an unpaired output side", "qwen4-max", (doc) => {
      const cost = row(doc, "qwen4-max").cost as { text: { output: Record<string, unknown> } };
      cost.text.output.overrides = [{ when: { context: { gt: 300000 } }, price: 9 }];
    }],
    ["differing thresholds", "qwen4-max", (doc) => {
      const cost = row(doc, "qwen4-max").cost as { text: { input: Record<string, unknown>; output: Record<string, unknown> } };
      cost.text.input.overrides = [{ when: { context: { gt: 272000 } }, price: 3 }];
      cost.text.output.overrides = [{ when: { context: { gt: 300000 } }, price: 9 }];
    }],
    ["another override condition", "qwen4-max", (doc) => {
      const cost = row(doc, "qwen4-max").cost as { text: { input: Record<string, unknown>; output: Record<string, unknown> } };
      cost.text.input.overrides = [{ when: { context: { lt: 200000 } }, price: 3 }];
      cost.text.output.overrides = [{ when: { context: { lt: 200000 } }, price: 9 }];
    }],
  ];

  for (const [label, editedId, edit] of BAD_OVERRIDES) {
    it(`rejects only ${editedId} for ${label}`, async () => {
      const parse = await loadParser();
      let body = derivedBody(edit);
      if (label === "a non-finite threshold") body = withRawNumber(body, '"gt":"__NONFINITE__"', '"gt":1e999');
      const { result, lines } = captureErrors(() => parse(body));
      expect(result.models[editedId]).toBeUndefined();
      expect(result.models["deepseek-v4.1-flash"]).toBeDefined();
      expect(result.rejected.map((entry) => entry.id)).toEqual([editedId]);
      expect(result.rejected[0].reason.length).toBeGreaterThan(0);
      expect(rejectionLines(lines)).toEqual([expect.stringMatching(new RegExp(`^go-catalog: rejecting model=${editedId} reason=.+$`))]);
    });
  }

  const PRICE_FAULTS: Array<[string, (deepseek: Record<string, unknown>) => void]> = [
    ["a missing input price", (deepseek) => {
      delete (deepseek.cost as Record<string, unknown>)["text"];
      (deepseek.cost as Record<string, unknown>)["text"] = { output: { price: 0.6 } };
    }],
    ["a missing output price", (deepseek) => {
      delete (deepseek.cost as Record<string, unknown>)["text"];
      (deepseek.cost as Record<string, unknown>)["text"] = { input: { price: 0.15 } };
    }],
    ["a negative input price", (deepseek) => {
      ((deepseek.cost as { text: { input: { price: number } } }).text.input).price = -1;
    }],
    ["a non-finite input price", (deepseek) => {
      ((deepseek.cost as { text: { input: { price: string } } }).text.input).price = "__NONFINITE__";
    }],
    ["a string input price", (deepseek) => {
      ((deepseek.cost as { text: { input: { price: string } } }).text.input).price = "abc";
    }],
    ["a null input price", (deepseek) => {
      ((deepseek.cost as { text: { input: { price: null } } }).text.input).price = null;
    }],
  ];

  for (const [label, edit] of PRICE_FAULTS) {
    it(`rejects only deepseek-v4.1-flash for ${label}`, async () => {
      const parse = await loadParser();
      let body = derivedBody((doc) => edit(row(doc, "deepseek-v4.1-flash")));
      if (label === "a non-finite input price") body = withRawNumber(body, '"price":"__NONFINITE__"', '"price":1e999');
      const { result, lines } = captureErrors(() => parse(body));
      expect(result.models["deepseek-v4.1-flash"]).toBeUndefined();
      expect(result.models["qwen4-max"]).toBeDefined();
      expect(result.models["iceman-contributor-free"]).toBeDefined();
      expect(result.rejected.map((entry) => entry.id)).toEqual(["deepseek-v4.1-flash"]);
      expect(result.rejected[0].reason.length).toBeGreaterThan(0);
      expect(rejectionLines(lines)).toEqual([expect.stringMatching(/^go-catalog: rejecting model=deepseek-v4\.1-flash reason=.+$/)]);
    });
  }

  it("rejects an unknown-id row with id=<unknown> and keeps valid models", async () => {
    const parse = await loadParser();
    const body = derivedBody((doc) => {
      doc.data.push({ object: "model", type: "chat", cost: { text: { input: { price: -1 } } } });
      doc.data.push("not an object");
    });
    const { result, lines } = captureErrors(() => parse(body));
    expect(result.models["qwen4-max"]).toBeDefined();
    expect(result.rejected.map((entry) => entry.id)).toEqual(["<unknown>", "<unknown>"]);
    expect(result.rejected.every((entry) => entry.reason.length > 0)).toBe(true);
    expect(rejectionLines(lines)).toEqual([
      expect.stringMatching(/^go-catalog: rejecting model=<unknown> reason=.+$/),
      expect.stringMatching(/^go-catalog: rejecting model=<unknown> reason=.+$/),
    ]);
  });

  it("matches the rejected list against the log ids", async () => {
    const parse = await loadParser();
    const body = derivedBody((doc) => {
      ((row(doc, "qwen4-max").cost as { text: { input: { price: number } } }).text.input).price = -1;
      ((row(doc, "grok-4.7").cost as { text: { output: { price: number } } }).text.output).price = -1;
    });
    const { result, lines } = captureErrors(() => parse(body));
    expect(result.rejected.map((entry) => entry.id).sort()).toEqual(["grok-4.7", "qwen4-max"]);
    const logIds = rejectionLines(lines).map((line) => line.slice("go-catalog: rejecting model=".length).split(" ")[0]).sort();
    expect(logIds).toEqual(result.rejected.map((entry) => entry.id).sort());
    expect(rejectionLines(lines)).toHaveLength(2);
  });

  it("deep-equals the baseline parse for every other model after one bad edit", async () => {
    const parse = await loadParser();
    const baseline = captureErrors(() => parse(RAW_FIXTURE)).result;
    const body = derivedBody((doc) => {
      ((row(doc, "qwen4-max").cost as { text: { input: { price: number } } }).text.input).price = -1;
    });
    const { result } = captureErrors(() => parse(body));
    expect(Object.keys(result.models).sort()).toEqual([...CHAT_IDS].filter((id) => id !== "qwen4-max").sort());
    for (const [id, model] of Object.entries(result.models)) {
      expect(model, `model ${id} drifted from the baseline parse`).toStrictEqual(baseline.models[id]);
    }
  });
});

describe("parsePublicCatalog whole-catalog errors", () => {
  const CASES: Array<[string, () => string]> = [
    ["non-JSON text", () => "not json at all"],
    ["a non-object body", () => "[]"],
    ["an object value other than list", () => JSON.stringify({ object: "models", data: [] })],
    ["a non-array data value", () => JSON.stringify({ object: "list", data: {} })],
    ["a repeated chat id", () => derivedBody((doc) => {
      doc.data.push(structuredClone(row(doc, "gpt-5.6-luna")));
    })],
    ["a repeated id across types", () => derivedBody((doc) => {
      doc.data.push({ ...structuredClone(row(doc, "gpt-5.6-luna")), type: "embedding" });
    })],
  ];

  for (const [label, makeBody] of CASES) {
    it(`throws for ${label}`, async () => {
      const parse = await loadParser();
      expect(() => parse(makeBody())).toThrow();
    });
  }
});

describe("parsePublicCatalog hardening (fix round 1)", () => {
  const DANGEROUS_IDS = ["__proto__", "constructor", "prototype"] as const;

  for (const dangerous of DANGEROUS_IDS) {
    it(`rejects a chat row with id ${dangerous} and keeps the models record its own prototype`, async () => {
      const parse = await loadParser();
      const body = derivedBody((doc) => {
        row(doc, "grok-4.7")["id"] = dangerous;
      });
      const { result, lines } = captureErrors(() => parse(body));
      expect(Object.hasOwn(result.models, dangerous), `the id ${dangerous} must not become a model`).toBe(false);
      expect(Object.getPrototypeOf(result.models)).toBe(Object.prototype);
      expect(result.rejected).toStrictEqual([{ id: dangerous, reason: expect.any(String) }]);
      expect(result.rejected[0].reason.length).toBeGreaterThan(0);
      expect(rejectionLines(lines)).toEqual([expect.stringMatching(new RegExp(`^go-catalog: rejecting model=${dangerous} reason=.+$`))]);
      expect(Object.hasOwn(result.models, "qwen4-max")).toBe(true);
    });
  }

  it("escapes a newline in a rejected id so one rejection prints one line", async () => {
    const parse = await loadParser();
    const forged = "evil\nforged reason=x";
    const body = derivedBody((doc) => {
      const grok = row(doc, "grok-4.7");
      grok["id"] = forged;
      ((grok.cost as { text: { input: { price: number } } }).text.input).price = -1;
    });
    const { result, lines } = captureErrors(() => parse(body));
    expect(result.rejected.map((entry) => entry.id)).toEqual([forged]);
    expect(rejectionLines(lines)).toHaveLength(1);
    const line = rejectionLines(lines)[0];
    expect(line, "one rejection must print one line without a raw newline").not.toContain("\n");
    expect(line, "the id must carry JSON.stringify-style escaping").toContain(JSON.stringify(forged));
    expect(lines.some((entry) => entry.startsWith("go-catalog: rejecting model=victim"))).toBe(false);
  });

  it("keeps a priced chat model whose monthly usage fields are null", async () => {
    const parse = await loadParser();
    const body = derivedBody((doc) => {
      row(doc, "grok-4.7")["go"] = { monthly_usage: { go: null, "go-plus": null, "go-teams": null } };
    });
    const { result, lines } = captureErrors(() => parse(body));
    expect(result.models["grok-4.7"]).toStrictEqual({
      rates: { input: 2, output: 6, cacheRead: 0.5, cacheWrite: 0 },
      tiers: [{ inputTokensAbove: 200000, input: 4, output: 12, cacheRead: 1, cacheWrite: 0 }],
      monthly_usage_usd: null,
    });
    expect(rejectionLines(lines)).toEqual([]);
    expect(result.rejected).toEqual([]);
  });

  const BAD_CACHE_VALUES = ["x", 5] as const;

  for (const cacheValue of BAD_CACHE_VALUES) {
    it(`rejects only deepseek-v4.1-flash for a non-object cache value (${JSON.stringify(cacheValue)})`, async () => {
      const parse = await loadParser();
      const body = derivedBody((doc) => {
        const deepseek = row(doc, "deepseek-v4.1-flash");
        ((deepseek.cost as { text: { input: { cache: unknown } } }).text.input).cache = cacheValue;
      });
      const { result, lines } = captureErrors(() => parse(body));
      expect(result.models["deepseek-v4.1-flash"]).toBeUndefined();
      expect(result.models["qwen4-max"]).toBeDefined();
      expect(result.rejected).toStrictEqual([{ id: "deepseek-v4.1-flash", reason: expect.any(String) }]);
      expect(result.rejected[0].reason.length).toBeGreaterThan(0);
      expect(rejectionLines(lines)).toEqual([expect.stringMatching(/^go-catalog: rejecting model=deepseek-v4\.1-flash reason=.+$/)]);
    });
  }

  const BAD_MONTHLY_VALUES = ["60", 60] as const;

  for (const monthlyValue of BAD_MONTHLY_VALUES) {
    it(`rejects only grok-4.7 for a non-object monthly usage (${JSON.stringify(monthlyValue)})`, async () => {
      const parse = await loadParser();
      const body = derivedBody((doc) => {
        row(doc, "grok-4.7")["go"] = { monthly_usage: monthlyValue };
      });
      const { result, lines } = captureErrors(() => parse(body));
      expect(result.models["grok-4.7"]).toBeUndefined();
      expect(result.models["qwen4-max"]).toBeDefined();
      expect(result.rejected).toStrictEqual([{ id: "grok-4.7", reason: expect.any(String) }]);
      expect(result.rejected[0].reason.length).toBeGreaterThan(0);
      expect(rejectionLines(lines)).toEqual([expect.stringMatching(/^go-catalog: rejecting model=grok-4\.7 reason=.+$/)]);
    });
  }
});

describe("fetchPublicCatalog", () => {
  it("makes one GET without credentials and reads text() only", async () => {
    const fetchPublicCatalog = await loadPublicFetcher();
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = fakeFetch([textResponse(RAW_FIXTURE)], calls);
    const { result } = await captureErrorsAsync(() => fetchPublicCatalog(fetchImpl, DELAYS));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(GO_CATALOG_URL);
    assertCallsWithoutCredentials(calls);
    expect(result.rawBody).toBe(RAW_FIXTURE);
  });

  it("keeps raw bytes including spaces, a trailing newline, and non-ASCII text", async () => {
    const fetchPublicCatalog = await loadPublicFetcher();
    const body = `${JSON.stringify({ object: "list", data: [] }, null, 1).replace("}", "  }")} \ncafé \n`;
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = fakeFetch([textResponse(body)], calls);
    const { result } = await captureErrorsAsync(() => fetchPublicCatalog(fetchImpl, DELAYS));
    assertCallsWithoutCredentials(calls);
    expect(result.rawBody).toBe(body);
  });

  it("stamps fetchedAt with the fixed UTC time", async () => {
    const fetchPublicCatalog = await loadPublicFetcher();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-04T10:00:00.000Z") });
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = fakeFetch([textResponse(RAW_FIXTURE)], calls);
    const { result } = await captureErrorsAsync(() => fetchPublicCatalog(fetchImpl, DELAYS));
    assertCallsWithoutCredentials(calls);
    expect(result.fetchedAt).toMatch(/Z$/);
    expect(Date.parse(result.fetchedAt)).toBe(Date.parse("2026-12-04T10:00:00.000Z"));
  });

  it("retries a network error and an HTTP 429 like the credentialed path", async () => {
    const fetchPublicCatalog = await loadPublicFetcher();
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = fakeFetch([new TypeError("fetch failed"), statusResponse(429), textResponse(RAW_FIXTURE)], calls);
    const { result, lines } = await captureErrorsAsync(() => fetchPublicCatalog(fetchImpl, DELAYS));
    expect(result.rawBody).toBe(RAW_FIXTURE);
    expect(calls).toHaveLength(3);
    assertCallsWithoutCredentials(calls);
    expect(lines).toEqual([
      expect.stringMatching(/^go-cost: catalog attempt 1\/3 failed: network error$/),
      expect.stringMatching(/^go-cost: catalog attempt 2\/3 failed: HTTP 429$/),
    ]);
  });

  it("retries HTTP 503 and throws after the last attempt", async () => {
    const fetchPublicCatalog = await loadPublicFetcher();
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = fakeFetch([statusResponse(503)], calls);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(fetchPublicCatalog(fetchImpl, DELAYS)).rejects.toThrow(/Go catalog HTTP 503/);
      const lines = spy.mock.calls.map((args) => args.map(String).join(" "));
      expect(lines).toEqual([
        expect.stringMatching(/^go-cost: catalog attempt 1\/3 failed: HTTP 503$/),
        expect.stringMatching(/^go-cost: catalog attempt 2\/3 failed: HTTP 503$/),
        expect.stringMatching(/^go-cost: catalog attempt 3\/3 failed: HTTP 503$/),
      ]);
    } finally {
      spy.mockRestore();
    }
    expect(calls).toHaveLength(DELAYS.length + 1);
    assertCallsWithoutCredentials(calls);
  });

  it("throws at once for HTTP 401 and HTTP 404 with one call", async () => {
    const fetchPublicCatalog = await loadPublicFetcher();
    for (const status of [401, 404]) {
      const calls: Array<{ url: string; init?: RequestInit }> = [];
      const fetchImpl = fakeFetch([statusResponse(status)], calls);
      await expect(
        captureErrorsAsync(() => fetchPublicCatalog(fetchImpl, DELAYS)).then(({ result }) => result),
      ).rejects.toThrow(new RegExp(`Go catalog HTTP ${status}`));
      expect(calls, `HTTP ${status} must not retry`).toHaveLength(1);
      assertCallsWithoutCredentials(calls);
    }
  });
});

describe("fetchCatalogIds credential guard", () => {
  const TOKEN = "fake-token-GC-01";

  function jsonResponse(ids: string[]): FakeResponse {
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: ids.map((id) => ({ id })) }),
      text: async () => {
        throw new Error("text() must not be called on the credentialed catalog response");
      },
    };
  }

  it("carries the bearer header to the catalog URL, reads response.json(), and never prints the token", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = fakeFetch([statusResponse(503), jsonResponse(["a", "b"])], calls);
    const { result, lines } = await captureErrorsAsync(() => fetchCatalogIds(TOKEN, fetchImpl, DELAYS));
    expect(result).toEqual(["a", "b"]);
    expect(calls).toHaveLength(2);
    for (const [index, call] of calls.entries()) {
      expect(call.url, `credentialed call ${index + 1} must target the catalog URL`).toBe(GO_CATALOG_URL);
      const headers = (call.init?.headers ?? {}) as Record<string, string>;
      expect(headers.authorization, `credentialed call ${index + 1} must carry the bearer header`).toBe(`Bearer ${TOKEN}`);
    }
    expect(lines).toEqual([expect.stringMatching(/^go-cost: catalog attempt 1\/3 failed: HTTP 503$/)]);
    for (const line of lines) {
      expect(line, "a console.error line holds the token").not.toContain(TOKEN);
    }
  });
});

describe("ARTIFACT: runner list", () => {
  it("holds harness/go-catalog.ts in the runner_sha256 list of provenance.ts", () => {
    const source = readFileSync(PROVENANCE_PATH, "utf8");
    const start = source.indexOf("runner_sha256: hashPaths([");
    expect(start, "provenance.ts must hold the runner_sha256 list").toBeGreaterThan(-1);
    const end = source.indexOf("])", start);
    expect(end, "the runner_sha256 list must close").toBeGreaterThan(start);
    const block = source.slice(start, end);
    expect(block, "the runner_sha256 list must hold harness/go-catalog.ts").toContain('"harness/go-catalog.ts"');
  });
});
