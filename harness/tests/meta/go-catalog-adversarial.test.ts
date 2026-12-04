import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePublicCatalog } from "../../go-catalog";
import { GO_CATALOG_URL, fetchCatalogIds, fetchPublicCatalog, recostUsage, type GoPricing } from "../../go-cost";

/**
 * Adversarial pass of the public Go catalog track (go_catalog_20261203), Phase 1.
 *
 * The cases attack `parsePublicCatalog` and `fetchPublicCatalog` with malformed
 * bodies, repeated and look-alike ids, hostile prices, TTLs, override
 * thresholds, and failing or odd fetch sequences. No test touches the network:
 * every `fetch` is a stub, or a local `Response` object. Expected values are
 * literal numbers from the fixture, never computed by the code under test.
 * A test with the title prefix `ADV-DEFECT:` exposes an implementation defect.
 */

const FIXTURE_PATH = resolve(import.meta.dirname, "fixtures/go-catalog/endpoint-2026-12-04.json");
const RAW_FIXTURE = readFileSync(FIXTURE_PATH, "utf8");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rec = Record<string, any>;
type Doc = { object: string; data: Rec[] };
type Parsed = ReturnType<typeof parsePublicCatalog>;

const FIXTURE_DOC = JSON.parse(RAW_FIXTURE) as Doc;

function derivedBody(edit: (doc: Doc) => void): string {
  const doc = structuredClone(FIXTURE_DOC);
  edit(doc);
  return JSON.stringify(doc);
}

function row(doc: Doc, id: string): Rec {
  const found = doc.data.find((entry) => entry["id"] === id);
  if (!found) throw new Error(`fixture row ${id} is missing`);
  return found;
}

/** Replace the quoted marker with a raw JSON token that JSON.stringify cannot emit. */
function withRaw(body: string, marker: string, replacement: string): string {
  const quoted = JSON.stringify(marker);
  if (!body.includes(quoted)) throw new Error(`the derived body lost the marker ${marker}`);
  return body.replace(quoted, replacement);
}

function parseQuiet(body: string): { result: Parsed; lines: string[] } {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const result = parsePublicCatalog(body);
    return { result, lines: spy.mock.calls.map((args) => args.map(String).join(" ")) };
  } finally {
    spy.mockRestore();
  }
}

function throwQuiet(body: string): Error {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    parsePublicCatalog(body);
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    return error as Error;
  } finally {
    spy.mockRestore();
  }
  throw new Error("parsePublicCatalog did not throw");
}

/** Whole-line compare of the rejection log lines (anti-pattern A7). */
function rejectionLines(lines: string[]): string[] {
  return lines.filter((line) => line.startsWith("go-catalog: rejecting model="));
}

const BASELINE = parseQuiet(RAW_FIXTURE).result;
const BASELINE_IDS = Object.keys(BASELINE.models).sort();

/** One edited model is rejected, logged once, and every other model equals the baseline. */
function expectOnlyRejected(body: string, id: string, label: string): void {
  const { result, lines } = parseQuiet(body);
  expect(Object.hasOwn(result.models, id), `${label}: ${id} must not be priced`).toBe(false);
  expect(result.rejected, label).toStrictEqual([{ id, reason: expect.any(String) }]);
  expect(result.rejected[0].reason.length, `${label}: the reason must not be empty`).toBeGreaterThan(0);
  expect(rejectionLines(lines), label).toEqual([`go-catalog: rejecting model=${id} reason=${result.rejected[0].reason}`]);
  const expectedIds = BASELINE_IDS.filter((key) => key !== id);
  expect(Object.keys(result.models).sort(), `${label}: the other models must stay priced`).toEqual(expectedIds);
  for (const key of expectedIds) {
    expect(result.models[key], `${label}: model ${key} drifted from the baseline`).toStrictEqual(BASELINE.models[key]);
  }
}

function expectAccepted(body: string, id: string, label: string): Parsed["models"][string] {
  const { result } = parseQuiet(body);
  expect(result.rejected, `${label}: nothing may be rejected`).toEqual([]);
  expect(Object.hasOwn(result.models, id), `${label}: ${id} must be priced`).toBe(true);
  return result.models[id];
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("adversarial: baseline guard", () => {
  it("parses the fixture with eight chat models and no rejection", () => {
    expect(BASELINE_IDS).toEqual([
      "claude-haiku-5-5",
      "deepseek-v4.1-flash",
      "gemini-4-argon",
      "gpt-5.6-luna",
      "gpt-6-luna",
      "grok-4.7",
      "iceman-contributor-free",
      "qwen4-max",
    ]);
    expect(BASELINE.rejected).toEqual([]);
  });
});

describe("adversarial: whole-body faults", () => {
  const CUT = RAW_FIXTURE.slice(0, Math.floor(RAW_FIXTURE.length / 2));
  const CASES: Array<[string, string]> = [
    ["a BOM before the body", `﻿${RAW_FIXTURE}`],
    ["a bare NaN token", RAW_FIXTURE.replace('"price": 0.15', '"price": NaN')],
    ["a bare Infinity token", RAW_FIXTURE.replace('"price": 0.15', '"price": Infinity')],
    ["a bare -Infinity token", RAW_FIXTURE.replace('"price": 0.15', '"price": -Infinity')],
    ["a body cut in the middle of a row", CUT],
    ["an empty body", ""],
    ["a whitespace-only body", " \n\t "],
    ["two documents in a row", `${RAW_FIXTURE}${RAW_FIXTURE}`],
    ["a trailing comma", '{"object":"list","data":[],}'],
    ["single-quoted JSON", "{'object':'list','data':[]}"],
    ["a JSON comment", '{"object":"list",/* x */"data":[]}'],
    ["a NUL byte", "\u0000"],
    ["the literal null", "null"],
    ["the literal true", "true"],
    ["a string body", '"list"'],
    ["an empty object", "{}"],
    ["an envelope with no data", '{"object":"list"}'],
    ["an envelope with no object", '{"data":[]}'],
    ["a null data value", '{"object":"list","data":null}'],
    ["a string data value", '{"object":"list","data":"[]"}'],
    ["an array-like object as data", '{"object":"list","data":{"0":{},"length":1}}'],
    ["an array as the object value", '{"object":["list"],"data":[]}'],
    ["an upper-case list value", '{"object":"List","data":[]}'],
    ["a list value with a trailing space", '{"object":"list ","data":[]}'],
  ];

  for (const [label, body] of CASES) {
    it(`throws one catalog error for ${label}`, () => {
      const error = throwQuiet(body);
      expect(error.message).toMatch(/^Go catalog /);
    });
  }

  it("never copies body text into the thrown message", () => {
    const secret = "SECRET-SNIPPET-7f3a";
    const broken = throwQuiet(`{"object":"list","data":[${secret}]}`);
    expect(broken.message).not.toContain(secret);
    const wrongShape = throwQuiet(JSON.stringify({ object: secret, data: [] }));
    expect(wrongShape.message).not.toContain(secret);
  });

  it("tolerates whitespace around a valid body and any pretty-print of it", () => {
    const wrapped = parseQuiet(`\r\n\t  ${RAW_FIXTURE}  \n\n`).result;
    expect(wrapped).toStrictEqual(BASELINE);
    const minified = parseQuiet(JSON.stringify(FIXTURE_DOC)).result;
    expect(minified).toStrictEqual(BASELINE);
    const indented = parseQuiet(JSON.stringify(FIXTURE_DOC, null, 4).replaceAll("\n", "\r\n")).result;
    expect(indented).toStrictEqual(BASELINE);
  });

  it("gives the same models for any row order", () => {
    const reversed = derivedBody((doc) => {
      doc.data.reverse();
    });
    const sorted = derivedBody((doc) => {
      doc.data.sort((a, b) => (String(a["id"]) < String(b["id"]) ? 1 : -1));
    });
    for (const body of [reversed, sorted]) {
      const { result } = parseQuiet(body);
      expect(result.models).toStrictEqual(BASELINE.models);
      expect(result.rejected).toEqual([]);
    }
  });

  it("returns fresh objects for each call and shares none between models", () => {
    const first = parseQuiet(RAW_FIXTURE).result;
    const second = parseQuiet(RAW_FIXTURE).result;
    first.models["qwen4-max"].rates.input = 999;
    first.models["grok-4.7"].tiers[0].input = 999;
    expect(second.models["qwen4-max"].rates.input).toBe(1.5);
    expect(second.models["grok-4.7"].tiers[0].input).toBe(4);
    expect(parseQuiet(RAW_FIXTURE).result.models["qwen4-max"].rates.input).toBe(1.5);
    const seen = new Set<object>();
    for (const model of Object.values(second.models)) {
      for (const object of [model, model.rates, ...model.tiers]) {
        expect(seen.has(object), "two models share one object").toBe(false);
        seen.add(object);
      }
    }
  });
});

describe("adversarial: size and nesting", () => {
  it("normalizes a row whose unknown field is nested 100000 levels deep", () => {
    const depth = 100_000;
    const body = withRaw(
      derivedBody((doc) => {
        row(doc, "qwen4-max")["vendor_extension"] = "__DEEP__";
      }),
      "__DEEP__",
      `${"[".repeat(depth)}${"]".repeat(depth)}`,
    );
    const { result } = parseQuiet(body);
    expect(result.models).toStrictEqual(BASELINE.models);
    expect(result.rejected).toEqual([]);
  });

  it("rejects only the row whose price is a deeply nested array", () => {
    const body = withRaw(
      derivedBody((doc) => {
        row(doc, "qwen4-max").cost.text.input.price = "__DEEP__";
      }),
      "__DEEP__",
      `${"[".repeat(5000)}${"]".repeat(5000)}`,
    );
    expectOnlyRejected(body, "qwen4-max", "deep array price");
  });

  it("prices 20000 valid rows and rejects 2000 bad rows with one log line each", () => {
    const template = row(FIXTURE_DOC, "gpt-6-luna");
    const slim = (id: string, price: number): Rec => ({
      id,
      object: "model",
      type: "chat",
      cost: { ...structuredClone(template.cost), text: { ...structuredClone(template.cost.text), input: { ...structuredClone(template.cost.text.input), price } } },
      go: structuredClone(template.go),
    });
    const data: Rec[] = [];
    for (let index = 0; index < 20_000; index++) data.push(slim(`bulk-${index}`, 0.1));
    for (let index = 0; index < 2_000; index++) data.push(slim(`bad-${index}`, -1));
    const { result, lines } = parseQuiet(JSON.stringify({ object: "list", data }));
    expect(Object.keys(result.models)).toHaveLength(20_000);
    expect(result.models["bulk-19999"]).toStrictEqual(BASELINE.models["gpt-6-luna"]);
    expect(result.rejected).toHaveLength(2_000);
    expect(rejectionLines(lines)).toHaveLength(2_000);
    expect(rejectionLines(lines)[1999]).toBe(`go-catalog: rejecting model=bad-1999 reason=${result.rejected[1999].reason}`);
  });
});

describe("adversarial: duplicate JSON keys", () => {
  it("reads the last occurrence of a repeated key, the same as JSON.parse", () => {
    const lastWins = derivedBody(() => {}).replace('"price":0.15', '"price":-1,"price":0.15');
    expect(parseQuiet(lastWins).result.models["deepseek-v4.1-flash"]).toStrictEqual(BASELINE.models["deepseek-v4.1-flash"]);
    const firstOnly = derivedBody(() => {}).replace('"price":0.15', '"price":0.15,"price":-1');
    expectOnlyRejected(firstOnly, "deepseek-v4.1-flash", "last occurrence is the bad one");
  });

  it("checks repeated ids on the effective id after key repeats", () => {
    const body = derivedBody(() => {}).replace('"id":"gemini-4-argon"', '"id":"unique-decoy","id":"qwen4-max"');
    expect(() => parseQuiet(body)).toThrow(/Go catalog has repeated id qwen4-max/);
  });
});

describe("adversarial: ids", () => {
  it("treats ids that differ only by case, spacing, or Unicode form as distinct models", () => {
    const variants = ["QWEN4-MAX", "Qwen4-Max", "qwen4-max ", " qwen4-max", "qwen4‑max", "qwen4-max​", "café-x", "café-x"];
    const body = derivedBody((doc) => {
      for (const id of variants) doc.data.push({ ...structuredClone(row(doc, "qwen4-max")), id });
    });
    const { result } = parseQuiet(body);
    expect(result.rejected).toEqual([]);
    expect(Object.keys(result.models)).toHaveLength(BASELINE_IDS.length + variants.length);
    for (const id of variants) {
      expect(Object.hasOwn(result.models, id), `variant ${JSON.stringify(id)} must be its own model`).toBe(true);
      expect(result.models[id]).toStrictEqual(BASELINE.models["qwen4-max"]);
    }
  });

  it("still rejects a repeated id when the repeat is byte-equal Unicode", () => {
    const body = derivedBody((doc) => {
      doc.data.push({ ...structuredClone(row(doc, "qwen4-max")), id: "café-x" });
      doc.data.push({ ...structuredClone(row(doc, "qwen4-max")), id: "café-x" });
    });
    expect(() => parseQuiet(body)).toThrow(/Go catalog has repeated id/);
  });

  it("rejects a repeated id on rows that the parser would skip anyway", () => {
    const pairs: Array<[string, Rec, Rec]> = [
      ["two decision rows", { id: "dup-x", type: "decision" }, { id: "dup-x", type: "decision" }],
      ["a decision row and an embedding row", { id: "dup-x", type: "decision" }, { id: "dup-x", type: "embedding" }],
      ["an embedding row and a junk row with a type", { id: "dup-x", type: "embedding" }, { id: "dup-x", type: "image" }],
      ["a decision row and a row with no type", { id: "dup-x", type: "decision" }, { id: "dup-x" }],
    ];
    for (const [label, first, second] of pairs) {
      const body = derivedBody((doc) => {
        doc.data.push(structuredClone(first), structuredClone(second));
      });
      expect(() => parseQuiet(body), label).toThrow(/Go catalog has repeated id dup-x/);
    }
  });

  const OBJECT_PROTOTYPE_IDS = ["toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "__defineGetter__", "__lookupGetter__", "propertyIsEnumerable"];

  it("keeps ids named like Object.prototype members as own properties without changing the prototype", () => {
    const before = Object.getOwnPropertyNames(Object.prototype).sort();
    const body = derivedBody((doc) => {
      for (const id of OBJECT_PROTOTYPE_IDS) doc.data.push({ ...structuredClone(row(doc, "qwen4-max")), id });
    });
    const { result } = parseQuiet(body);
    expect(result.rejected).toEqual([]);
    for (const id of OBJECT_PROTOTYPE_IDS) {
      expect(Object.hasOwn(result.models, id), `${id} must be an own property`).toBe(true);
      expect(result.models[id]).toStrictEqual(BASELINE.models["qwen4-max"]);
    }
    expect(Object.getPrototypeOf(result.models)).toBe(Object.prototype);
    expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(before);
  });

  it("does not hold an id that the catalog lacks as an own model", () => {
    const { result } = parseQuiet(RAW_FIXTURE);
    for (const id of ["toString", "constructor", "hasOwnProperty", "__proto__", "prototype", "valueOf"]) {
      expect(Object.hasOwn(result.models, id), `${id} is absent from the fixture`).toBe(false);
    }
  });

  it("creates no global prototype pollution from __proto__ keys in any row position", () => {
    const polluter = '"__proto__":{"polluted":"yes","isAdmin":true}';
    const positions: Array<[string, (doc: Doc) => void]> = [
      ["envelope", (doc) => { (doc as Rec)["zz_marker"] = 1; }],
      ["row", (doc) => { row(doc, "qwen4-max")["zz_marker"] = 1; }],
      ["cost", (doc) => { row(doc, "qwen4-max").cost["zz_marker"] = 1; }],
      ["cost.text", (doc) => { row(doc, "qwen4-max").cost.text["zz_marker"] = 1; }],
      ["cost.text.input", (doc) => { row(doc, "qwen4-max").cost.text.input["zz_marker"] = 1; }],
      ["cost.text.input.cache", (doc) => { row(doc, "qwen4-max").cost.text.input.cache["zz_marker"] = 1; }],
      ["go", (doc) => { row(doc, "qwen4-max").go["zz_marker"] = 1; }],
      ["go.monthly_usage", (doc) => { row(doc, "qwen4-max").go.monthly_usage["zz_marker"] = 1; }],
    ];
    for (const [label, edit] of positions) {
      const body = derivedBody(edit).replace('"zz_marker":1', polluter);
      expect(body, `${label}: the polluter must reach the body`).toContain(polluter);
      const { result } = parseQuiet(body);
      expect(result.models, `${label}: other fields must not change the result`).toStrictEqual(BASELINE.models);
      expect(result.rejected, label).toEqual([]);
      expect(({} as Rec)["polluted"], `${label}: Object.prototype was polluted`).toBeUndefined();
      expect(({} as Rec)["isAdmin"], `${label}: Object.prototype was polluted`).toBeUndefined();
      expect(Object.getPrototypeOf(result.models)).toBe(Object.prototype);
    }
  });
});

describe("adversarial: log lines", () => {
  const FORGED_IDS: Array<[string, string]> = [
    ["a trailing newline", "grok\n"],
    ["a trailing carriage return", "grok\r"],
    ["a CRLF pair in the middle", "grok\r\nrejecting model=victim reason=x"],
    ["a tab", "grok\tx"],
    ["an ESC byte", "grok\u001b[31mred"],
    ["a quote and a forged reason", 'grok" reason="forged'],
    ["a space and a forged reason", "grok reason=forged"],
    ["a lone high surrogate", "grok\ud800x"],
    ["a NUL character", "grok\u0000x"],
  ];

  for (const [label, forged] of FORGED_IDS) {
    it(`prints one rejection line for an id with ${label}`, () => {
      const body = derivedBody((doc) => {
        const grok = row(doc, "grok-4.7");
        grok["id"] = forged;
        grok.cost.text.input.price = -1;
      });
      const { result, lines } = parseQuiet(body);
      expect(result.rejected).toStrictEqual([{ id: forged, reason: expect.any(String) }]);
      const printed = rejectionLines(lines);
      expect(printed).toHaveLength(1);
      expect(printed[0]).toBe(`go-catalog: rejecting model=${JSON.stringify(forged)} reason=${result.rejected[0].reason}`);
      expect(printed[0]).not.toMatch(/[\r\n]/);
      expect(lines.filter((line) => line.startsWith("rejecting model=") || line.startsWith("victim"))).toEqual([]);
    });
  }

  it("prints one multipliers line for a priced model whose id holds a newline", () => {
    const forged = "deepseek\nforged: line";
    const body = derivedBody((doc) => {
      row(doc, "deepseek-v4.1-flash")["id"] = forged;
    });
    const { result, lines } = parseQuiet(body);
    expect(Object.hasOwn(result.models, forged)).toBe(true);
    expect(lines).toEqual([`go-catalog: ignoring cost.multipliers for model=${JSON.stringify(forged)}`]);
  });

  it("never logs a rejection for a decision or embedding row, whatever its body", () => {
    const body = derivedBody((doc) => {
      doc.data.push({ id: "junk-decision", type: "decision", cost: 5 });
      doc.data.push({ id: "junk-embedding", type: "embedding", cost: null });
      doc.data.push({ type: "decision" });
      doc.data.push({ id: 7, type: "embedding", cost: { text: [] } });
    });
    const { result, lines } = parseQuiet(body);
    expect(result.models).toStrictEqual(BASELINE.models);
    expect(result.rejected).toEqual([]);
    expect(rejectionLines(lines)).toEqual([]);
  });

  it("logs the rejection of a model with multipliers as its own single line and never repeats the multipliers line", () => {
    const faults: Array<[string, (deepseek: Rec) => void]> = [
      ["a base price fault", (deepseek) => { deepseek.cost.text.input.price = -1; }],
      ["an unpaired override", (deepseek) => { deepseek.cost.text.input.overrides = [{ when: { context: { gt: 5 } }, price: 1 }]; }],
      ["a monthly Usage fault", (deepseek) => { deepseek.go.monthly_usage.go = "100"; }],
    ];
    for (const [label, edit] of faults) {
      const body = derivedBody((doc) => edit(row(doc, "deepseek-v4.1-flash")));
      const { result, lines } = parseQuiet(body);
      expect(result.rejected.map((entry) => entry.id), label).toEqual(["deepseek-v4.1-flash"]);
      expect(rejectionLines(lines), label).toHaveLength(1);
      expect(lines.filter((line) => line.startsWith("go-catalog: ignoring cost.multipliers")).length, label).toBeLessThanOrEqual(1);
      expect(lines.every((line) => !/[\r\n]/.test(line)), label).toBe(true);
    }
  });
});

describe("adversarial: mixed-type rows", () => {
  const JUNK_ROWS: unknown[] = [
    1,
    "chat",
    null,
    true,
    [],
    [{ id: "inside-array", type: "chat" }],
    {},
    { id: 5, type: "chat" },
    { id: null, type: "chat" },
    { id: ["x"], type: "chat" },
    { id: "no-type" },
    { id: "no-cost", type: "chat" },
    { id: "cost-null", type: "chat", cost: null },
    { id: "cost-array", type: "chat", cost: [] },
    { id: "text-null", type: "chat", cost: { text: null } },
    { id: "text-string", type: "chat", cost: { text: "free" } },
    { id: "input-only", type: "chat", cost: { text: { input: { price: 1 } } } },
    { id: "output-only", type: "chat", cost: { text: { output: { price: 1 } } } },
    { id: "price-arrays", type: "chat", cost: { text: { input: [], output: [] } } },
  ];

  it("rejects each junk row alone, in row order, and keeps every valid model", () => {
    const body = derivedBody((doc) => {
      doc.data.splice(3, 0, ...(structuredClone(JUNK_ROWS) as Rec[]));
    });
    const { result, lines } = parseQuiet(body);
    expect(result.models).toStrictEqual(BASELINE.models);
    const expectedIds = (JUNK_ROWS as Array<Rec | null>).map((entry) => {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return "<unknown>";
      return typeof entry["id"] === "string" ? (entry["id"] as string) : "<unknown>";
    });
    expect(result.rejected.map((entry) => entry.id)).toEqual(expectedIds);
    expect(result.rejected.every((entry) => entry.reason.length > 0)).toBe(true);
    expect(rejectionLines(lines)).toEqual(result.rejected.map((entry) => `go-catalog: rejecting model=${entry.id} reason=${entry.reason}`));
  });

  const TYPE_SPELLINGS: unknown[] = ["Chat", "CHAT", " chat", "chat ", "chat\n", "image", "audio", "", null, 5, ["chat"], { kind: "chat" }, true];

  it("never prices a row whose type is not exactly chat", () => {
    const body = derivedBody((doc) => {
      TYPE_SPELLINGS.forEach((type, index) => {
        doc.data.push({ ...structuredClone(row(doc, "qwen4-max")), id: `typed-${index}`, type });
      });
    });
    const { result } = parseQuiet(body);
    expect(result.models).toStrictEqual(BASELINE.models);
    for (let index = 0; index < TYPE_SPELLINGS.length; index++) {
      expect(Object.hasOwn(result.models, `typed-${index}`), `type ${JSON.stringify(TYPE_SPELLINGS[index])} was priced`).toBe(false);
    }
  });
});

type PricePath = {
  label: string;
  id: string;
  path: Array<string | number>;
  rate: (model: Parsed["models"][string]) => number;
  nullIsMissing: boolean;
};

const PRICE_PATHS: PricePath[] = [
  { label: "base input price", id: "deepseek-v4.1-flash", path: ["cost", "text", "input", "price"], rate: (m) => m.rates.input, nullIsMissing: true },
  { label: "base output price", id: "deepseek-v4.1-flash", path: ["cost", "text", "output", "price"], rate: (m) => m.rates.output, nullIsMissing: true },
  { label: "base cache read", id: "deepseek-v4.1-flash", path: ["cost", "text", "input", "cache", "read"], rate: (m) => m.rates.cacheRead, nullIsMissing: false },
  { label: "scalar cache write", id: "claude-haiku-5-5", path: ["cost", "text", "input", "cache", "write"], rate: (m) => m.rates.cacheWrite, nullIsMissing: false },
  { label: "cache write 5m tier", id: "qwen4-max", path: ["cost", "text", "input", "cache", "write", "5m"], rate: (m) => m.rates.cacheWrite, nullIsMissing: true },
  { label: "override input price", id: "gpt-5.6-luna", path: ["cost", "text", "input", "overrides", 0, "price"], rate: (m) => m.tiers[0].input, nullIsMissing: true },
  { label: "override output price", id: "gpt-5.6-luna", path: ["cost", "text", "output", "overrides", 0, "price"], rate: (m) => m.tiers[0].output, nullIsMissing: true },
  { label: "override cache read", id: "gpt-5.6-luna", path: ["cost", "text", "input", "overrides", 0, "cache", "read"], rate: (m) => m.tiers[0].cacheRead, nullIsMissing: false },
  { label: "override cache write 30m tier", id: "gpt-5.6-luna", path: ["cost", "text", "input", "overrides", 0, "cache", "write", "30m"], rate: (m) => m.tiers[0].cacheWrite, nullIsMissing: true },
];

function setPath(target: Rec, path: Array<string | number>, value: unknown): void {
  let cursor: Rec = target;
  for (const key of path.slice(0, -1)) cursor = cursor[key as string];
  cursor[path.at(-1) as string] = value;
}

type Hostile = { label: string; value?: unknown; raw?: string };

const HOSTILE_PRICES: Hostile[] = [
  { label: 'the string "0.15"', value: "0.15" },
  { label: 'the string "NaN"', value: "NaN" },
  { label: 'the string "Infinity"', value: "Infinity" },
  { label: 'the string "0x10"', value: "0x10" },
  { label: 'the string "1e2"', value: "1e2" },
  { label: "a string with spaces", value: " 5 " },
  { label: "an empty string", value: "" },
  { label: "true", value: true },
  { label: "false", value: false },
  { label: "a one-number array", value: [7.25] },
  { label: "an empty array", value: [] },
  { label: "a price object", value: { price: 7.25 } },
  { label: "-1", value: -1 },
  { label: "-0.000001", value: -0.000001 },
  { label: "1e999", value: "__RAW__", raw: "1e999" },
  { label: "-1e999", value: "__RAW__", raw: "-1e999" },
  { label: "a 1000-deep array", value: "__RAW__", raw: `${"[".repeat(1000)}${"]".repeat(1000)}` },
];

describe("adversarial: hostile price values on every price field", () => {
  for (const spec of PRICE_PATHS) {
    it(`reads the ${spec.label} as a live field (control)`, () => {
      const body = derivedBody((doc) => setPath(row(doc, spec.id), spec.path, 7.25));
      const model = expectAccepted(body, spec.id, spec.label);
      expect(spec.rate(model), `${spec.label} must reach the normalized model`).toBe(7.25);
      expect(model).not.toStrictEqual(BASELINE.models[spec.id]);
    });

    it(`rejects only ${spec.id} for each hostile ${spec.label}`, () => {
      const hostile: Hostile[] = [...HOSTILE_PRICES, ...(spec.nullIsMissing ? [{ label: "null", value: null }] : [])];
      for (const attack of hostile) {
        let body = derivedBody((doc) => setPath(row(doc, spec.id), spec.path, attack.value));
        if (attack.raw !== undefined) body = withRaw(body, "__RAW__", attack.raw);
        expectOnlyRejected(body, spec.id, `${spec.label} = ${attack.label}`);
      }
    });
  }

  it("accepts zero and an exponent form, pins the 1e-300 floor, and rejects a denormal below it", () => {
    const zero = expectAccepted(derivedBody((doc) => { row(doc, "qwen4-max").cost.text.input.price = 0; }), "qwen4-max", "zero");
    expect(zero.rates.input).toBe(0);
    const floor = expectAccepted(
      withRaw(derivedBody((doc) => { row(doc, "qwen4-max").cost.text.input.price = "__RAW__"; }), "__RAW__", "1e-300"),
      "qwen4-max",
      "floor",
    );
    expect(floor.rates.input).toBe(1e-300);
    expectOnlyRejected(
      withRaw(derivedBody((doc) => { row(doc, "qwen4-max").cost.text.input.price = "__RAW__"; }), "__RAW__", "5e-324"),
      "qwen4-max",
      "denormal below the 1e-300 floor",
    );
    const exponent = expectAccepted(
      withRaw(derivedBody((doc) => { row(doc, "qwen4-max").cost.text.input.price = "__RAW__"; }), "__RAW__", "1.5E0"),
      "qwen4-max",
      "exponent",
    );
    expect(exponent.rates.input).toBe(1.5);
  });

  it("treats a negative-zero price as zero and not as negative", () => {
    const model = expectAccepted(
      withRaw(derivedBody((doc) => { row(doc, "qwen4-max").cost.text.input.price = "__RAW__"; }), "__RAW__", "-0"),
      "qwen4-max",
      "negative zero",
    );
    expect(model.rates.input === 0).toBe(true);
  });

  it("edits no other model when one hostile price sits on each of two models", () => {
    const body = derivedBody((doc) => {
      row(doc, "qwen4-max").cost.text.input.price = "0.15";
      row(doc, "grok-4.7").cost.text.output.price = true;
    });
    const { result, lines } = parseQuiet(body);
    expect(result.rejected.map((entry) => entry.id).sort()).toEqual(["grok-4.7", "qwen4-max"]);
    expect(rejectionLines(lines)).toHaveLength(2);
    for (const id of BASELINE_IDS.filter((key) => key !== "qwen4-max" && key !== "grok-4.7")) {
      expect(result.models[id]).toStrictEqual(BASELINE.models[id]);
    }
  });
});

describe("adversarial: cache-write TTL forms", () => {
  function ttlBody(write: Record<string, number>): string {
    return derivedBody((doc) => {
      row(doc, "qwen4-max").cost.text.input.cache.write = write;
    });
  }

  const BAD_TTLS = [
    "0m", "00m", "0h", "00h", "1d", "60s", "30S", "1w", "5M", "5H", "1M", "5 m", " 5m", "5m ", "5m\n", "\n5m", "5\tm",
    "5mm", "5hm", "m", "h", "", "5", "-5m", "+5m", "−5m", "1.5h", "0.5m", ".5m", "1e1m", "1_0m", "0x5m", "٥m",
    "５m", "5ｍ", "5m\u0000", "5m​", "__proto__", "constructor", "toString", "5m,1h", "5,m", "NaN", "Infinitym",
    "9007199254740992m", "9007199254740993m", "99999999999999999999m", "150119987579017h", "99999999999999999999h",
  ];

  for (const ttl of BAD_TTLS) {
    it(`rejects only qwen4-max for the TTL key ${JSON.stringify(ttl)}`, () => {
      expectOnlyRejected(ttlBody({ [ttl]: 1.875 }), "qwen4-max", `TTL ${JSON.stringify(ttl)}`);
    });
  }

  it("rejects a model when one bad key sits beside valid keys", () => {
    expectOnlyRejected(ttlBody({ "5m": 1.875, "1h": 3, "1d": 9 }), "qwen4-max", "one bad key in three");
    expectOnlyRejected(ttlBody({ "1d": 9, "5m": 1.875 }), "qwen4-max", "bad key first");
  });

  it("rejects durations that repeat under another spelling", () => {
    expectOnlyRejected(ttlBody({ "60m": 1, "1h": 2 }), "qwen4-max", "60m and 1h");
    expectOnlyRejected(ttlBody({ "05m": 1, "5m": 2 }), "qwen4-max", "05m and 5m");
    expectOnlyRejected(ttlBody({ "120m": 1, "2h": 2, "30m": 3 }), "qwen4-max", "120m and 2h");
  });

  it("rejects a bad TTL price beside a valid shortest tier", () => {
    const body = withRaw(
      derivedBody((doc) => {
        row(doc, "qwen4-max").cost.text.input.cache.write = { "5m": 1.875, "1h": "__RAW__" };
      }),
      "__RAW__",
      "1e999",
    );
    expectOnlyRejected(body, "qwen4-max", "non-finite price on the long tier");
    expectOnlyRejected(ttlBody({ "5m": 1.875, "1h": -1 }), "qwen4-max", "negative price on the long tier");
  });

  const GOOD_TTLS: Array<[string, Record<string, number>, number]> = [
    ["a one-minute tier", { "1m": 0.5 }, 0.5],
    ["a 59 minute tier", { "59m": 0.6 }, 0.6],
    ["a 61 minute tier", { "61m": 0.7 }, 0.7],
    ["a 24 hour tier", { "24h": 0.8 }, 0.8],
    ["the largest safe minute count", { "9007199254740991m": 0.9 }, 0.9],
    ["a tier at the safe hour count", { "150119987579016h": 0.95 }, 0.95],
    ["six tiers in descending order", { "100h": 1, "90m": 2, "2h": 3, "61m": 4, "1h": 5, "59m": 6 }, 6],
    ["six tiers in ascending order", { "59m": 6, "1h": 5, "61m": 4, "90m": 2, "2h": 3, "100h": 1 }, 6],
    ["one hour against 61 minutes", { "61m": 2, "1h": 1 }, 1],
    ["the largest safe minute count against one hour", { "9007199254740991m": 5, "1h": 7 }, 7],
    ["a long tier cheaper than the short tier", { "5m": 9, "12h": 0.01 }, 9],
  ];

  for (const [label, write, expected] of GOOD_TTLS) {
    it(`takes the shortest duration for ${label}`, () => {
      const model = expectAccepted(ttlBody(write), "qwen4-max", label);
      expect(model.rates.cacheWrite).toBe(expected);
    });
  }
});

describe("adversarial: override thresholds and pairing", () => {
  type OverrideRow = { gt: unknown; price: number };

  function overridesBody(inputRows: OverrideRow[], outputRows: OverrideRow[], rawMarkers: Record<string, string> = {}): string {
    let body = derivedBody((doc) => {
      const text = row(doc, "qwen4-max").cost.text;
      text.input.overrides = inputRows.map(({ gt, price }) => ({ when: { context: { gt } }, price }));
      text.output.overrides = outputRows.map(({ gt, price }) => ({ when: { context: { gt } }, price }));
    });
    for (const [marker, raw] of Object.entries(rawMarkers)) {
      body = body.replaceAll(JSON.stringify(marker), raw);
    }
    return body;
  }

  const REJECTED: Array<[string, () => string]> = [
    ["a repeated threshold on both sides", () => overridesBody(
      [{ gt: 300000, price: 3 }, { gt: 300000, price: 4 }],
      [{ gt: 300000, price: 9 }, { gt: 300000, price: 10 }],
    )],
    ["a repeated threshold on the input side only", () => overridesBody(
      [{ gt: 300000, price: 3 }, { gt: 300000, price: 4 }],
      [{ gt: 300000, price: 9 }, { gt: 400000, price: 10 }],
    )],
    ["a repeated threshold on the output side only", () => overridesBody(
      [{ gt: 300000, price: 3 }, { gt: 400000, price: 4 }],
      [{ gt: 300000, price: 9 }, { gt: 300000, price: 10 }],
    )],
    ["a zero and a negative zero as one threshold", () => overridesBody(
      [{ gt: 0, price: 3 }, { gt: "__NEGZERO__", price: 4 }],
      [{ gt: 0, price: 9 }, { gt: 1, price: 10 }],
      { __NEGZERO__: "-0" },
    )],
    ["a negative threshold", () => overridesBody([{ gt: -1, price: 3 }], [{ gt: -1, price: 9 }])],
    ["a tiny negative threshold", () => overridesBody([{ gt: -1e-9, price: 3 }], [{ gt: -1e-9, price: 9 }])],
    ["a negative infinite threshold", () => overridesBody(
      [{ gt: "__NEGINF__", price: 3 }], [{ gt: "__NEGINF__", price: 9 }], { __NEGINF__: "-1e999" },
    )],
    ["a positive infinite threshold", () => overridesBody(
      [{ gt: "__POSINF__", price: 3 }], [{ gt: "__POSINF__", price: 9 }], { __POSINF__: "1e999" },
    )],
    ["the string 200000", () => overridesBody([{ gt: "200000", price: 3 }], [{ gt: "200000", price: 9 }])],
    ["a hex string threshold", () => overridesBody([{ gt: "0x30D40", price: 3 }], [{ gt: "0x30D40", price: 9 }])],
    ["an exponent string threshold", () => overridesBody([{ gt: "2e5", price: 3 }], [{ gt: "2e5", price: 9 }])],
    ["a padded string threshold", () => overridesBody([{ gt: " 200000", price: 3 }], [{ gt: " 200000", price: 9 }])],
    ["an empty string threshold", () => overridesBody([{ gt: "", price: 3 }], [{ gt: "", price: 9 }])],
    ["a null threshold", () => overridesBody([{ gt: null, price: 3 }], [{ gt: null, price: 9 }])],
    ["a boolean threshold", () => overridesBody([{ gt: true, price: 3 }], [{ gt: true, price: 9 }])],
    ["an array threshold", () => overridesBody([{ gt: [200000], price: 3 }], [{ gt: [200000], price: 9 }])],
    ["an object threshold", () => overridesBody([{ gt: { v: 200000 }, price: 3 }], [{ gt: { v: 200000 }, price: 9 }])],
    ["a string threshold on one side only", () => overridesBody([{ gt: 200000, price: 3 }], [{ gt: "200000", price: 9 }])],
    ["an input row with no output row", () => overridesBody([{ gt: 300000, price: 3 }], [])],
    ["an output row with no input row", () => overridesBody([], [{ gt: 300000, price: 9 }])],
    ["equal row counts with one shared threshold", () => overridesBody(
      [{ gt: 100000, price: 3 }, { gt: 200000, price: 4 }],
      [{ gt: 100000, price: 9 }, { gt: 300000, price: 10 }],
    )],
    ["thresholds that differ in the last digit", () => overridesBody([{ gt: 272000, price: 3 }], [{ gt: 272001, price: 9 }])],
  ];

  for (const [label, makeBody] of REJECTED) {
    it(`rejects only qwen4-max for ${label}`, () => {
      expectOnlyRejected(makeBody(), "qwen4-max", label);
    });
  }

  const BAD_WHEN: Array<[string, unknown]> = [
    ["a null when", null],
    ["an array when", []],
    ["an empty when", {}],
    ["a string when", "context"],
    ["an empty context", { context: {} }],
    ["a null context", { context: null }],
    ["an array context", { context: [] }],
    ["a gt and an lt together", { context: { gt: 5, lt: 9 } }],
    ["a gte condition", { context: { gte: 5 } }],
    ["a misspelled context", { contex: { gt: 5 } }],
    ["an extra when key", { context: { gt: 5 }, region: "eu" }],
    ["a time condition", { utc_hours: { gte: "01:00" } }],
  ];

  for (const [label, when] of BAD_WHEN) {
    it(`rejects only qwen4-max for ${label} on the input side`, () => {
      const body = derivedBody((doc) => {
        const text = row(doc, "qwen4-max").cost.text;
        text.input.overrides = [{ when, price: 3 }];
        text.output.overrides = [{ when: { context: { gt: 5 } }, price: 9 }];
      });
      expectOnlyRejected(body, "qwen4-max", label);
    });

    it(`rejects only qwen4-max for ${label} on the output side`, () => {
      const body = derivedBody((doc) => {
        const text = row(doc, "qwen4-max").cost.text;
        text.input.overrides = [{ when: { context: { gt: 5 } }, price: 3 }];
        text.output.overrides = [{ when, price: 9 }];
      });
      expectOnlyRejected(body, "qwen4-max", label);
    });
  }

  const BAD_OVERRIDE_CONTAINERS: Array<[string, unknown]> = [
    ["an object instead of an array", { when: { context: { gt: 5 } }, price: 3 }],
    ["a string", "none"],
    ["a number", 0],
    ["an array holding a number", [1]],
    ["an array holding null", [null]],
    ["an array holding an array", [[]]],
    ["an array with one valid row and one string", [{ when: { context: { gt: 5 } }, price: 3 }, "x"]],
  ];

  for (const [label, container] of BAD_OVERRIDE_CONTAINERS) {
    it(`rejects only qwen4-max for an overrides value that is ${label}`, () => {
      const body = derivedBody((doc) => {
        const text = row(doc, "qwen4-max").cost.text;
        text.input.overrides = container;
        text.output.overrides = structuredClone(container);
      });
      expectOnlyRejected(body, "qwen4-max", label);
    });
  }

  it("rejects an override row that has no when key", () => {
    const body = derivedBody((doc) => {
      const text = row(doc, "qwen4-max").cost.text;
      text.input.overrides = [{ price: 3 }];
      text.output.overrides = [{ when: { context: { gt: 5 } }, price: 9 }];
    });
    expectOnlyRejected(body, "qwen4-max", "no when key");
  });

  it("sorts five scrambled thresholds numerically and pairs each by value", () => {
    const body = overridesBody(
      [{ gt: 1000000, price: 5 }, { gt: 0.5, price: 2 }, { gt: 272000, price: 4 }, { gt: 0, price: 1 }, { gt: 200000, price: 3 }],
      [{ gt: 272000, price: 40 }, { gt: 0, price: 10 }, { gt: 1000000, price: 50 }, { gt: 0.5, price: 20 }, { gt: 200000, price: 30 }],
    );
    const model = expectAccepted(body, "qwen4-max", "scrambled thresholds");
    expect(model.tiers).toStrictEqual([
      { inputTokensAbove: 0, input: 1, output: 10, cacheRead: 0, cacheWrite: 0 },
      { inputTokensAbove: 0.5, input: 2, output: 20, cacheRead: 0, cacheWrite: 0 },
      { inputTokensAbove: 200000, input: 3, output: 30, cacheRead: 0, cacheWrite: 0 },
      { inputTokensAbove: 272000, input: 4, output: 40, cacheRead: 0, cacheWrite: 0 },
      { inputTokensAbove: 1000000, input: 5, output: 50, cacheRead: 0, cacheWrite: 0 },
    ]);
    expect(model.rates).toStrictEqual(BASELINE.models["qwen4-max"].rates);
  });

  it("pairs a threshold written as 2e5 on one side with 200000 on the other", () => {
    const body = overridesBody(
      [{ gt: 200000, price: 3 }],
      [{ gt: "__EXP__", price: 9 }],
      { __EXP__: "2e5" },
    );
    const model = expectAccepted(body, "qwen4-max", "exponent threshold");
    expect(model.tiers).toStrictEqual([{ inputTokensAbove: 200000, input: 3, output: 9, cacheRead: 0, cacheWrite: 0 }]);
  });

  it("keeps a zero threshold as the first tier and a negative zero as zero", () => {
    const body = overridesBody(
      [{ gt: "__NEGZERO__", price: 3 }, { gt: 7, price: 4 }],
      [{ gt: 7, price: 10 }, { gt: 0, price: 9 }],
      { __NEGZERO__: "-0" },
    );
    const model = expectAccepted(body, "qwen4-max", "zero threshold");
    expect(model.tiers.map((tier) => [tier.inputTokensAbove, tier.input, tier.output])).toStrictEqual([
      [0, 3, 9],
      [7, 4, 10],
    ]);
    expect(model.tiers[0].inputTokensAbove === 0).toBe(true);
  });

  it("accepts empty overrides arrays on both sides and an empty array against an absent key", () => {
    const both = derivedBody((doc) => {
      const text = row(doc, "qwen4-max").cost.text;
      text.input.overrides = [];
      text.output.overrides = [];
    });
    expect(expectAccepted(both, "qwen4-max", "both empty").tiers).toEqual([]);
    const oneSide = derivedBody((doc) => {
      row(doc, "qwen4-max").cost.text.input.overrides = [];
    });
    expect(expectAccepted(oneSide, "qwen4-max", "one empty").tiers).toEqual([]);
  });
});

describe("adversarial: monthly Usage", () => {
  function usageBody(monthly: unknown): string {
    return derivedBody((doc) => {
      row(doc, "qwen4-max").go = { monthly_usage: monthly };
    });
  }

  const BAD_USAGE: Array<[string, unknown]> = [
    ["a numeric string", { go: "15" }],
    ["a padded numeric string", { go: " 15 " }],
    ["the string NaN", { go: "NaN" }],
    ["a negative number", { go: -1 }],
    ["a tiny negative number", { go: -1e-9 }],
    ["true", { go: true }],
    ["false", { go: false }],
    ["an array", { go: [15] }],
    ["an object", { go: { value: 15 } }],
    ["an empty string", { go: "" }],
  ];

  for (const [label, monthly] of BAD_USAGE) {
    it(`rejects only qwen4-max for a monthly Usage that is ${label}`, () => {
      expectOnlyRejected(usageBody(monthly), "qwen4-max", label);
    });
  }

  it("rejects an infinite monthly Usage", () => {
    const positive = withRaw(usageBody({ go: "__RAW__" }), "__RAW__", "1e999");
    expectOnlyRejected(positive, "qwen4-max", "1e999");
    const negative = withRaw(usageBody({ go: "__RAW__" }), "__RAW__", "-1e999");
    expectOnlyRejected(negative, "qwen4-max", "-1e999");
  });

  const BAD_CONTAINERS: Array<[string, unknown]> = [
    ["a number", 15],
    ["a string", "15"],
    ["true", true],
    ["an array", [15]],
  ];

  for (const [label, container] of BAD_CONTAINERS) {
    it(`rejects only qwen4-max when monthly_usage is ${label}`, () => {
      expectOnlyRejected(usageBody(container), "qwen4-max", label);
    });
  }

  it("keeps a zero monthly Usage as zero, not null, and ignores the other plans", () => {
    const zero = expectAccepted(usageBody({ go: 0, "go-plus": "junk", "go-teams": -5 }), "qwen4-max", "zero usage");
    expect(zero.monthly_usage_usd).toBe(0);
    expect(zero.monthly_usage_usd).not.toBeNull();
    const huge = expectAccepted(usageBody({ go: 1e300 }), "qwen4-max", "huge usage");
    expect(huge.monthly_usage_usd).toBe(1e300);
  });
});

describe("adversarial: parsed models feed the real recost", () => {
  function pricingOf(models: Parsed["models"]): { pricing: GoPricing; sha256: string } {
    return { pricing: { models, aliases: {}, deepseek_rate: "off-peak" } as unknown as GoPricing, sha256: "0".repeat(64) };
  }

  const loaded = pricingOf(BASELINE.models);

  it("costs usage on both sides of a context threshold with the right tier", () => {
    const cases: Array<[string, Record<string, number>, number]> = [
      ["below the threshold", { input: 100000, output: 10000 }, 0.26],
      ["at the threshold", { input: 200000, output: 10000 }, 0.46],
      ["one token above the threshold", { input: 200001, output: 10000 }, 0.920004],
      ["cache read tokens push usage over the threshold", { input: 150000, cacheRead: 60000 }, 0.66],
    ];
    for (const [label, usage, usd] of cases) {
      const cost = recostUsage(usage, "grok-4.7", loaded);
      expect(cost.unmapped, label).toBe(false);
      expect(cost.model_id, label).toBe("grok-4.7");
      expect(cost.usd, label).toBe(usd);
    }
  });

  it("counts cache write tokens toward the threshold and uses the tier cache write rate", () => {
    expect(recostUsage({ input: 50000, cacheWrite: 50000 }, "claude-haiku-5-5", loaded).usd).toBe(0.01125);
    expect(recostUsage({ input: 50000, cacheWrite: 50001 }, "claude-haiku-5-5", loaded).usd).toBe(0.056251);
  });

  it("costs all four usage fields of a model with cache write tiers and no override", () => {
    const cost = recostUsage({ input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6 }, "qwen4-max", loaded);
    expect(cost.usd).toBe(7.95);
    expect(cost.monthly_usage_usd).toBe(15);
    expect(cost.monthly_pct).toBe(53);
  });

  it("gives a free model zero cost and a null monthly percent", () => {
    const cost = recostUsage({ input: 5e6, output: 5e6, cacheRead: 5e6 }, "iceman-contributor-free", loaded);
    expect(cost.usd).toBe(0);
    expect(cost.monthly_usage_usd).toBeNull();
    expect(cost.monthly_pct).toBeNull();
    expect(cost.unmapped).toBe(false);
  });

  it("returns a null monthly percent for a zero monthly Usage and a rounded percent for a positive one", () => {
    const zeroed = parseQuiet(derivedBody((doc) => { row(doc, "qwen4-max").go.monthly_usage.go = 0; })).result;
    const zeroCost = recostUsage({ input: 1e6 }, "qwen4-max", pricingOf(zeroed.models));
    expect(zeroCost.usd).toBe(1.5);
    expect(zeroCost.monthly_usage_usd).toBe(0);
    expect(zeroCost.monthly_pct).toBeNull();
    const paid = recostUsage({ input: 1e6 }, "deepseek-v4.1-flash", loaded);
    expect(paid.usd).toBe(0.15);
    expect(paid.monthly_pct).toBe(0.15);
  });

  it("treats a zero threshold as a tier that applies to any usage above zero tokens", () => {
    const body = derivedBody((doc) => {
      const text = row(doc, "qwen4-max").cost.text;
      text.input.overrides = [{ when: { context: { gt: 0 } }, price: 3 }];
      text.output.overrides = [{ when: { context: { gt: 0 } }, price: 9 }];
    });
    const zeroTier = pricingOf(parseQuiet(body).result.models);
    expect(recostUsage({ input: 0, output: 1e6 }, "qwen4-max", zeroTier).usd).toBe(4.5);
    expect(recostUsage({ input: 1, output: 1e6 }, "qwen4-max", zeroTier).usd).toBe(9.000003);
  });

  it("prices no model for an id that the parser rejected as unsafe", () => {
    const body = derivedBody((doc) => {
      row(doc, "grok-4.7")["id"] = "constructor";
    });
    const { result } = parseQuiet(body);
    expect(Object.hasOwn(result.models, "constructor")).toBe(false);
    const cost = recostUsage({ input: 1e6 }, "grok-4.7", pricingOf(result.models));
    expect(cost.unmapped).toBe(true);
    expect(cost.usd).toBeNull();
  });
});

type CallRecord = { url: string; init?: RequestInit };
type Step = Response | Error | { ok: boolean; status: number; text?: () => Promise<string> } | (() => never);

/** A fake fetch that plays the steps in order, repeats the last step, and records calls. */
function scriptedFetch(steps: Step[], calls: CallRecord[]): typeof fetch {
  let index = 0;
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const step = steps[index] ?? steps.at(-1);
    index += 1;
    if (step instanceof Error) throw step;
    if (typeof step === "function") return step();
    return step as Response;
  }) as unknown as typeof fetch;
}

function realText(body: string, status = 200): Response {
  return new Response(body, { status });
}

function realStatus(status: number): Response {
  return new Response(null, { status });
}

const DELAYS = [0, 0];

async function captureAsync<T>(run: () => Promise<T>): Promise<{ lines: string[]; result: T }> {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const result = await run();
    return { lines: spy.mock.calls.map((args) => args.map(String).join(" ")), result };
  } finally {
    spy.mockRestore();
  }
}

async function captureRejection(run: () => Promise<unknown>): Promise<{ lines: string[]; error: Error }> {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await run();
  } catch (error) {
    return { lines: spy.mock.calls.map((args) => args.map(String).join(" ")), error: error as Error };
  } finally {
    spy.mockRestore();
  }
  throw new Error("the call did not reject");
}

describe("adversarial: fetchPublicCatalog with real Response objects", () => {
  it("fetches and parses the fixture end to end with no network", async () => {
    const calls: CallRecord[] = [];
    const { result } = await captureAsync(() => fetchPublicCatalog(scriptedFetch([realText(RAW_FIXTURE)], calls), DELAYS));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(GO_CATALOG_URL);
    expect(result.rawBody).toBe(RAW_FIXTURE);
    expect(parseQuiet(result.rawBody).result).toStrictEqual(BASELINE);
  });

  it("strips a wire BOM, so the fetched text still parses", async () => {
    const wire = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(RAW_FIXTURE)]);
    const calls: CallRecord[] = [];
    const { result } = await captureAsync(() => fetchPublicCatalog(scriptedFetch([new Response(wire, { status: 200 })], calls), DELAYS));
    expect(result.rawBody).toBe(RAW_FIXTURE);
    expect(parseQuiet(result.rawBody).result).toStrictEqual(BASELINE);
  });

  it("hands an empty 204 body to the parser, which rejects it as a whole", async () => {
    const calls: CallRecord[] = [];
    const { result } = await captureAsync(() => fetchPublicCatalog(scriptedFetch([new Response(null, { status: 204 })], calls), DELAYS));
    expect(calls).toHaveLength(1);
    expect(result.rawBody).toBe("");
    expect(() => parseQuiet(result.rawBody)).toThrow(/^Go catalog /);
  });

  it("does not retry a 200 whose body is not JSON", async () => {
    const calls: CallRecord[] = [];
    const { result } = await captureAsync(() => fetchPublicCatalog(scriptedFetch([realText("<html>maintenance</html>")], calls), DELAYS));
    expect(calls).toHaveLength(1);
    expect(result.rawBody).toBe("<html>maintenance</html>");
    expect(() => parseQuiet(result.rawBody)).toThrow(/^Go catalog is not valid JSON$/);
  });

  it("stamps fetchedAt in UTC under any process time zone", async () => {
    const savedTz = process.env.TZ;
    try {
      for (const zone of ["Pacific/Kiritimati", "America/Adak", "Asia/Kolkata", "UTC"]) {
        process.env.TZ = zone;
        vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-04T23:30:15.250Z") });
        const calls: CallRecord[] = [];
        const { result } = await captureAsync(() => fetchPublicCatalog(scriptedFetch([realText("{}")], calls), DELAYS));
        vi.useRealTimers();
        expect(result.fetchedAt, `TZ=${zone}`).toBe("2026-12-04T23:30:15.250Z");
      }
    } finally {
      if (savedTz === undefined) delete process.env.TZ;
      else process.env.TZ = savedTz;
    }
  });

  it("stamps fetchedAt as a millisecond UTC time inside the call window", async () => {
    const before = Date.now();
    const calls: CallRecord[] = [];
    const { result } = await captureAsync(() => fetchPublicCatalog(scriptedFetch([realText("{}")], calls), DELAYS));
    const after = Date.now();
    expect(result.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    const stamped = Date.parse(result.fetchedAt);
    expect(stamped).toBeGreaterThanOrEqual(before);
    expect(stamped).toBeLessThanOrEqual(after);
  });
});

describe("adversarial: fetch retry boundaries", () => {
  const RETRIED = [429, 500, 501, 502, 503, 504, 520, 599];
  const NOT_RETRIED = [301, 302, 304, 400, 401, 402, 403, 404, 405, 408, 409, 410, 418, 422, 451, 499];

  for (const status of RETRIED) {
    it(`retries HTTP ${status} to the last attempt and then throws the status`, async () => {
      const calls: CallRecord[] = [];
      const { error, lines } = await captureRejection(() => fetchPublicCatalog(scriptedFetch([realStatus(status)], calls), DELAYS));
      expect(error.message).toBe(`Go catalog HTTP ${status}`);
      expect(calls).toHaveLength(3);
      expect(lines).toEqual([1, 2, 3].map((attempt) => `go-cost: catalog attempt ${attempt}/3 failed: HTTP ${status}`));
    });
  }

  for (const status of NOT_RETRIED) {
    it(`throws HTTP ${status} on the first call without a retry`, async () => {
      const calls: CallRecord[] = [];
      const { error, lines } = await captureRejection(() => fetchPublicCatalog(scriptedFetch([realStatus(status)], calls), DELAYS));
      expect(error.message).toBe(`Go catalog HTTP ${status}`);
      expect(calls).toHaveLength(1);
      expect(lines).toEqual([`go-cost: catalog attempt 1/3 failed: HTTP ${status}`]);
    });
  }

  it("throws at once for a status outside the 100 to 599 range of a stub", async () => {
    for (const status of [0, 600, 700, -1]) {
      const calls: CallRecord[] = [];
      const { error } = await captureRejection(() => fetchPublicCatalog(scriptedFetch([{ ok: false, status }], calls), DELAYS));
      expect(error.message, `status ${status}`).toBe(`Go catalog HTTP ${status}`);
      expect(calls, `status ${status}`).toHaveLength(1);
    }
  });

  it("stops at a 404 that follows a 503 and reports the 404", async () => {
    const calls: CallRecord[] = [];
    const { error, lines } = await captureRejection(() => fetchPublicCatalog(scriptedFetch([realStatus(503), realStatus(404)], calls), DELAYS));
    expect(error.message).toBe("Go catalog HTTP 404");
    expect(calls).toHaveLength(2);
    expect(lines).toEqual(["go-cost: catalog attempt 1/3 failed: HTTP 503", "go-cost: catalog attempt 2/3 failed: HTTP 404"]);
  });

  it("recovers on the last attempt after a mix of faults", async () => {
    const calls: CallRecord[] = [];
    const steps: Step[] = [new TypeError("fetch failed"), realStatus(429), realText(RAW_FIXTURE)];
    const { result, lines } = await captureAsync(() => fetchPublicCatalog(scriptedFetch(steps, calls), DELAYS));
    expect(result.rawBody).toBe(RAW_FIXTURE);
    expect(calls).toHaveLength(3);
    expect(lines).toEqual(["go-cost: catalog attempt 1/3 failed: network error", "go-cost: catalog attempt 2/3 failed: HTTP 429"]);
  });

  it("gives up with a network error after the last attempt fails to connect", async () => {
    const calls: CallRecord[] = [];
    const { error, lines } = await captureRejection(() => fetchPublicCatalog(scriptedFetch([new TypeError("fetch failed")], calls), DELAYS));
    expect(error.message).toBe("Go catalog network error");
    expect(calls).toHaveLength(3);
    expect(lines).toHaveLength(3);
  });

  it("treats a synchronous throw, a string throw, and an undefined throw as network errors", async () => {
    const syncThrow = (() => {
      throw new Error("sync boom");
    }) as () => never;
    const syncCalls: CallRecord[] = [];
    const first = await captureRejection(() => fetchPublicCatalog(scriptedFetch([syncThrow], syncCalls), DELAYS));
    expect(first.error.message).toBe("Go catalog network error");
    expect(syncCalls).toHaveLength(3);
    const undefinedThrow = (async () => {
      throw undefined;
    }) as unknown as typeof fetch;
    const second = await captureRejection(() => fetchPublicCatalog(undefinedThrow, DELAYS));
    expect(second.error.message).toBe("Go catalog network error");
    const stringThrow = (async () => {
      throw "plain string";
    }) as unknown as typeof fetch;
    const third = await captureRejection(() => fetchPublicCatalog(stringThrow, DELAYS));
    expect(third.error.message).toBe("Go catalog network error");
  });

  it("makes exactly one attempt when the delay list is empty", async () => {
    const calls: CallRecord[] = [];
    const { error, lines } = await captureRejection(() => fetchPublicCatalog(scriptedFetch([realStatus(503)], calls), []));
    expect(error.message).toBe("Go catalog HTTP 503");
    expect(calls).toHaveLength(1);
    expect(lines).toEqual(["go-cost: catalog attempt 1/1 failed: HTTP 503"]);
  });

  it("makes delays.length + 1 attempts for any delay list length", async () => {
    for (const delays of [[0], [0, 0, 0], [0, 0, 0, 0, 0]]) {
      const calls: CallRecord[] = [];
      await captureRejection(() => fetchPublicCatalog(scriptedFetch([realStatus(500)], calls), delays));
      expect(calls, `delays ${JSON.stringify(delays)}`).toHaveLength(delays.length + 1);
    }
  });

  it("does not resolve a partial body and does not retry when text() throws after a 200", async () => {
    const calls: CallRecord[] = [];
    const broken: Step = {
      ok: true,
      status: 200,
      text: async () => {
        throw new TypeError("terminated");
      },
    };
    const { error } = await captureRejection(() => fetchPublicCatalog(scriptedFetch([broken], calls), DELAYS));
    expect(error).toBeInstanceOf(Error);
    expect(calls).toHaveLength(1);
  });

  it("keeps the attempts of concurrent calls apart", async () => {
    const callsA: CallRecord[] = [];
    const callsB: CallRecord[] = [];
    const callsC: CallRecord[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const results = await Promise.allSettled([
        fetchPublicCatalog(scriptedFetch([realStatus(503), realText("A")], callsA), DELAYS),
        fetchPublicCatalog(scriptedFetch([realText("B")], callsB), DELAYS),
        fetchPublicCatalog(scriptedFetch([realStatus(404)], callsC), DELAYS),
      ]);
      expect(results[0].status).toBe("fulfilled");
      expect(results[0].status === "fulfilled" && results[0].value.rawBody).toBe("A");
      expect(results[1].status === "fulfilled" && results[1].value.rawBody).toBe("B");
      expect(results[2].status).toBe("rejected");
      expect(results[2].status === "rejected" && (results[2].reason as Error).message).toBe("Go catalog HTTP 404");
    } finally {
      spy.mockRestore();
    }
    expect([callsA.length, callsB.length, callsC.length]).toEqual([2, 1, 1]);
  });
});

describe("adversarial: fetch retry timing", () => {
  it("waits the default 5 and 15 seconds between attempts and not after the last", async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const calls: CallRecord[] = [];
    const fetchImpl = scriptedFetch([realStatus(503)], calls);
    let settled = false;
    const outcome = fetchPublicCatalog(fetchImpl).then(
      () => {
        settled = true;
        return "resolved";
      },
      (error: Error) => {
        settled = true;
        return error.message;
      },
    );
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(4999);
      expect(calls, "the first wait is 5 seconds").toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(14999);
      expect(calls, "the second wait is 15 seconds").toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(0);
      expect(settled, "the call must not wait after the last attempt").toBe(true);
      await expect(outcome).resolves.toBe("Go catalog HTTP 503");
    } finally {
      spy.mockRestore();
    }
  });

  it("waits the listed delay after a network error as well", async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const calls: CallRecord[] = [];
    const fetchImpl = scriptedFetch([new TypeError("fetch failed"), realText("ok")], calls);
    const outcome = fetchPublicCatalog(fetchImpl, [2.5]);
    try {
      await vi.advanceTimersByTimeAsync(2499);
      expect(calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toHaveLength(2);
      await expect(outcome).resolves.toMatchObject({ rawBody: "ok" });
    } finally {
      spy.mockRestore();
    }
  });
});

describe("adversarial: credential hygiene", () => {
  const TOKEN = "fake-token-ADV-7c1e";

  it("never prints or throws the token when the connection fails", async () => {
    const leaky = new TypeError(`fetch failed: connect ECONNREFUSED; sent header authorization: Bearer ${TOKEN}`);
    const calls: CallRecord[] = [];
    const { error, lines } = await captureRejection(() => fetchCatalogIds(TOKEN, scriptedFetch([leaky], calls), DELAYS));
    expect(error.message).toBe("Go catalog network error");
    expect(inspect(error, { depth: 6 })).not.toContain(TOKEN);
    expect(lines).toEqual([1, 2, 3].map((attempt) => `go-cost: catalog attempt ${attempt}/3 failed: network error`));
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect((call.init?.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    }
  });

  it("never prints or throws the token when the status text echoes it", async () => {
    const echo = new Response(null, { status: 503, statusText: `Bearer ${TOKEN}` });
    const calls: CallRecord[] = [];
    const { error, lines } = await captureRejection(() => fetchCatalogIds(TOKEN, scriptedFetch([echo], calls), DELAYS));
    expect(error.message).toBe("Go catalog HTTP 503");
    expect(inspect(error, { depth: 6 })).not.toContain(TOKEN);
    for (const line of lines) expect(line).not.toContain(TOKEN);
  });

  it("sends no credential header from the public path even after the credentialed path ran", async () => {
    const idsCalls: CallRecord[] = [];
    const jsonOk = new Response(JSON.stringify({ data: [{ id: "a" }, { id: 5 }, {}] }), { status: 200 });
    const ids = await fetchCatalogIds(TOKEN, scriptedFetch([jsonOk], idsCalls), DELAYS);
    expect(ids).toEqual(["a"]);
    const publicCalls: CallRecord[] = [];
    await captureAsync(() => fetchPublicCatalog(scriptedFetch([realText("{}")], publicCalls), DELAYS));
    expect(publicCalls).toHaveLength(1);
    const headers = publicCalls[0].init?.headers;
    const names = headers === undefined ? [] : headers instanceof Headers ? [...headers.keys()] : Object.keys(headers as Record<string, string>);
    expect(names.map((name) => name.toLowerCase())).not.toContain("authorization");
    expect(JSON.stringify(publicCalls)).not.toContain(TOKEN);
  });

  it("reads response.json() and not text() on the credentialed path with a real Response", async () => {
    const calls: CallRecord[] = [];
    const response = new Response(JSON.stringify({ data: [{ id: "x" }, { id: "y" }] }), { status: 200 });
    const textSpy = vi.spyOn(response, "text");
    const ids = await fetchCatalogIds(TOKEN, scriptedFetch([response], calls), DELAYS);
    expect(ids).toEqual(["x", "y"]);
    expect(textSpy).not.toHaveBeenCalled();
  });
});
