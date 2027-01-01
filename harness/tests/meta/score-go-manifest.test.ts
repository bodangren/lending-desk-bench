import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

/**
 * Phase 5 Red of the public Go catalog track (go_catalog_20261203,
 * test-strategy section 11).
 *
 * `harness/score-go-manifest.py` prints one line per input score file:
 * `<path> <sha256 | MISSING_GO | INVALID_JSON>`. The sha256 covers the exact
 * source bytes of the top-level `go` object, so a parse-and-dump script
 * fails. The lines sort by path in byte order for any argument order.
 *
 * The reference extractor below scans the JSON text the same way a reader
 * does: it tracks strings and escapes, so a nested `go` key or a quoted
 * `"go": {` inside a string never wins. No case touches the network. Every
 * case writes its inputs under the os tmpdir and asserts an exact line.
 */

const HARNESS = resolve(import.meta.dirname, "../..");
const SCRIPT = join(HARNESS, "score-go-manifest.py");
const FIXTURE_PATH = resolve(import.meta.dirname, "fixtures/go-catalog/score-sample.json");
const FIXTURE_TEXT = readFileSync(FIXTURE_PATH, "utf8");

/** The SHA256 of the literal `go` object of the committed fixture. */
const FIXTURE_GO_SHA256 = "818da70fd3c45afd0a9441e38ff06178f7b846242a74d501b9bc3ef48da59762";

type Input = { path: string; text: string };

type Run = { status: number | null; stdout: string; lines: string[]; stderr: string };

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function scanStringEnd(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    if (text.charAt(i) === "\\") {
      i += 2;
      continue;
    }
    if (text.charAt(i) === "\"") return i + 1;
    i += 1;
  }
  throw new Error("unterminated string");
}

function skipWhitespace(text: string, start: number): number {
  let i = start;
  while (i < text.length && /[ \t\r\n]/.test(text.charAt(i))) i += 1;
  return i;
}

function scanValueEnd(text: string, start: number): number {
  const first = text.charAt(start);
  if (first === "\"") return scanStringEnd(text, start);
  if (first === "{" || first === "[") {
    let depth = 0;
    let i = start;
    while (i < text.length) {
      const ch = text.charAt(i);
      if (ch === "\"") {
        i = scanStringEnd(text, i);
        continue;
      }
      if (ch === "{" || ch === "[") depth += 1;
      else if (ch === "}" || ch === "]") {
        depth -= 1;
        if (depth === 0) return i + 1;
      }
      i += 1;
    }
    throw new Error("unterminated container");
  }
  let i = start;
  while (i < text.length && !/[,\]}\s]/.test(text.charAt(i))) i += 1;
  return i;
}

/**
 * The exact source bytes of the last top-level `go` object, or null when the
 * root object has no `go` key or its last `go` value is not an object. The
 * scan walks only the root members, so a nested `usage.go` or `gate.go` key
 * is skipped with its parent value.
 */
function extractTopLevelGoSpan(text: string): string | null {
  let i = skipWhitespace(text, 0);
  if (text.charAt(i) !== "{") return null;
  i = skipWhitespace(text, i + 1);
  let span: string | null = null;
  while (i < text.length) {
    if (text.charAt(i) === "}") return span;
    if (text.charAt(i) !== "\"") throw new Error(`expected a root key at offset ${i}`);
    const keyEnd = scanStringEnd(text, i);
    const key = JSON.parse(text.slice(i, keyEnd)) as string;
    i = skipWhitespace(text, keyEnd);
    if (text.charAt(i) !== ":") throw new Error(`expected a colon at offset ${i}`);
    const valueStart = skipWhitespace(text, i + 1);
    const valueEnd = scanValueEnd(text, valueStart);
    if (key === "go") {
      span = text.charAt(valueStart) === "{" ? text.slice(valueStart, valueEnd) : null;
    }
    i = skipWhitespace(text, valueEnd);
    if (text.charAt(i) === ",") {
      i = skipWhitespace(text, i + 1);
      continue;
    }
    if (text.charAt(i) === "}") return span;
    throw new Error(`expected a comma or close at offset ${i}`);
  }
  throw new Error("unterminated root object");
}

function expectedLine(input: Input): string {
  let valid = true;
  try {
    JSON.parse(input.text);
  } catch {
    valid = false;
  }
  if (!valid) return `${input.path} INVALID_JSON`;
  const span = extractTopLevelGoSpan(input.text);
  if (span === null) return `${input.path} MISSING_GO`;
  return `${input.path} ${sha256(span)}`;
}

function byteSort(paths: string[]): string[] {
  return [...paths].sort((a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")));
}

function expectedLines(inputs: Input[]): string[] {
  const byPath = new Map(inputs.map((input) => [input.path, expectedLine(input)]));
  return byteSort(inputs.map((input) => input.path)).map((path) => byPath.get(path)!);
}

function runManifest(paths: string[]): Run {
  const result = spawnSync("python3", [SCRIPT, ...paths], {
    cwd: HARNESS,
    encoding: "utf8",
    timeout: 60_000,
  });
  const stdout = result.stdout ?? "";
  return {
    status: result.status,
    stdout,
    lines: stdout === "" ? [] : stdout.replace(/\n$/, "").split("\n"),
    stderr: result.stderr ?? "",
  };
}

function writeFixture(dir: string, name: string, text: string): Input {
  const path = join(dir, name);
  writeFileSync(path, text, "utf8");
  return { path, text };
}

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe("score-go-manifest", () => {
  it("fixture precondition: score-sample.json holds a top-level go object for the literal hash", () => {
    expect(() => JSON.parse(FIXTURE_TEXT)).not.toThrow();
    const span = extractTopLevelGoSpan(FIXTURE_TEXT);
    expect(span, "the fixture must hold a top-level go object").not.toBeNull();
    expect(span!.startsWith("{")).toBe(true);
    expect(span!.endsWith("}")).toBe(true);
    expect(span!).toContain("\n    \"usd\": 0.0195,");
    expect(sha256(span!)).toBe(FIXTURE_GO_SHA256);
  });

  it("exact bytes: hashes the literal top-level go object substring", () => {
    const input: Input = { path: FIXTURE_PATH, text: FIXTURE_TEXT };
    const expectedSpan = extractTopLevelGoSpan(FIXTURE_TEXT)!;
    expect(sha256(expectedSpan)).toBe(FIXTURE_GO_SHA256);

    const result = runManifest([input.path]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.lines).toEqual([`${FIXTURE_PATH} ${FIXTURE_GO_SHA256}`]);
  });

  it("exact bytes: pretty and compact variants of the same data hash differently", () => {
    const fixtureDoc = JSON.parse(FIXTURE_TEXT) as { go: unknown };
    const compactText = `{"total":82.5,"go":${JSON.stringify(fixtureDoc.go)}}`;
    const prettySpan = extractTopLevelGoSpan(FIXTURE_TEXT)!;
    const compactSpan = extractTopLevelGoSpan(compactText)!;
    expect(prettySpan).not.toBe(compactSpan);
    expect(sha256(prettySpan)).not.toBe(sha256(compactSpan));

    const dir = tempDir("score-go-compact-");
    try {
      const pretty = writeFixture(dir, "score-pretty.json", FIXTURE_TEXT);
      const compact = writeFixture(dir, "score-compact.json", compactText);
      const inputs = [pretty, compact];
      const result = runManifest([compact.path, pretty.path]);
      expect(result.status, result.stderr).toBe(0);
      expect(result.lines).toEqual(expectedLines(inputs));
      expect(result.lines).toContain(`${pretty.path} ${sha256(prettySpan)}`);
      expect(result.lines).toContain(`${compact.path} ${sha256(compactSpan)}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("top level only: a nested usage.go or gate.go key and a quoted \"go\": { never win", () => {
    const text = String.raw`{
  "total": 3,
  "note": "the text \"go\": { is only a string",
  "usage": { "go": { "usd": 999 } },
  "gate": { "go": { "usd": 888 } },
  "go": {
    "usd": 0.5,
    "rate": "off-peak"
  }
}`;
    const span = extractTopLevelGoSpan(text)!;
    expect(span).toContain("\"usd\": 0.5");
    expect(span).not.toContain("999");
    expect(span).not.toContain("888");
    expect(sha256(span)).not.toBe(sha256("{ \"usd\": 999 }"));
    expect(sha256(span)).not.toBe(sha256("{ \"usd\": 888 }"));

    const dir = tempDir("score-go-top-level-");
    try {
      const input = writeFixture(dir, "score-nested.json", text);
      const result = runManifest([input.path]);
      expect(result.status, result.stderr).toBe(0);
      expect(result.lines).toEqual([`${input.path} ${sha256(span)}`]);
      expect(result.lines).not.toContain(`${input.path} ${sha256("{ \"usd\": 999 }")}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("top level only: braces inside strings inside go stay inside the object", () => {
    const text = String.raw`{
  "total": 5,
  "usage": {"go": {"usd": 999}},
  "go": {
    "label": "a { b } c } and a \"quoted\" brace }",
    "usd": 2
  }
}`;
    const span = extractTopLevelGoSpan(text)!;
    expect(span).toContain("\"label\": \"a { b } c } and a \\\"quoted\\\" brace }\"");
    expect(span).toContain("\"usd\": 2");
    expect(span.endsWith("}")).toBe(true);
    expect(sha256(span)).not.toBe(sha256("{\"usd\": 999}"));

    const dir = tempDir("score-go-braces-");
    try {
      const input = writeFixture(dir, "score-braces.json", text);
      const result = runManifest([input.path]);
      expect(result.status, result.stderr).toBe(0);
      expect(result.lines).toEqual([`${input.path} ${sha256(span)}`]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("order: lines sort by path in byte order for any argument order", () => {
    const dir = tempDir("score-go-order-");
    try {
      const inputs = [
        writeFixture(dir, "B-upper.json", `{"go": {"usd": 1}}`),
        writeFixture(dir, "_under.json", `{"go": {"usd": 2}}`),
        writeFixture(dir, "a-lower.json", `{"go": {"usd": 3}}`),
      ];
      const expectedOrder = byteSort(inputs.map((input) => input.path));
      expect(expectedOrder.map((path) => basename(path))).toEqual([
        "B-upper.json",
        "_under.json",
        "a-lower.json",
      ]);
      const expected = expectedLines(inputs);

      const sorted = runManifest(expectedOrder);
      expect(sorted.status, sorted.stderr).toBe(0);
      expect(sorted.lines).toEqual(expected);

      const reversed = runManifest([...expectedOrder].reverse());
      expect(reversed.status, reversed.stderr).toBe(0);
      expect(reversed.lines).toEqual(expected);
      expect(reversed.lines).toEqual(sorted.lines);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("one line per input: MISSING_GO and INVALID_JSON for a missing key, invalid JSON, and an empty file", () => {
    const dir = tempDir("score-go-verdicts-");
    try {
      const inputs = [
        writeFixture(dir, "valid.json", `{"total": 1, "go": {"usd": 0.25}}`),
        writeFixture(dir, "missing.json", `{"total": 2, "usage": {"go": {"usd": 4}}}`),
        writeFixture(dir, "invalid.json", `{"total": 3, "go": {"usd": 5},`),
        writeFixture(dir, "empty.json", ""),
      ];
      const result = runManifest([inputs[3].path, inputs[1].path, inputs[0].path, inputs[2].path]);
      expect(result.status, result.stderr).toBe(0);
      expect(result.lines).toHaveLength(inputs.length);
      expect(result.lines).toEqual(expectedLines(inputs));
      expect(result.lines).toContain(`${inputs[1].path} MISSING_GO`);
      expect(result.lines).toContain(`${inputs[2].path} INVALID_JSON`);
      expect(result.lines).toContain(`${inputs[3].path} INVALID_JSON`);
      expect(result.lines).toContain(`${inputs[0].path} ${sha256("{\"usd\": 0.25}")}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("line format: every line is a path and a hash or a sentinel", () => {
    const dir = tempDir("score-go-format-");
    try {
      const inputs = [
        writeFixture(dir, "score-ok.json", FIXTURE_TEXT),
        writeFixture(dir, "score-nogo.json", `{"total": 1}`),
        writeFixture(dir, "score-bad.json", `{`),
      ];
      const result = runManifest(inputs.map((input) => input.path));
      expect(result.status, result.stderr).toBe(0);
      expect(result.lines).toHaveLength(inputs.length);
      for (const line of result.lines) {
        expect(line).toMatch(/^(\S+) ([0-9a-f]{64}|MISSING_GO|INVALID_JSON)$/);
      }
      expect(result.lines).toEqual(expectedLines(inputs));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("multiple score files: one sorted line per input across two directories in one call", () => {
    const dir = tempDir("score-go-multi-");
    try {
      const inputs = [
        { path: FIXTURE_PATH, text: FIXTURE_TEXT },
        writeFixture(dir, "score-extra-a.json", `{"go": {"usd": 7}}`),
        writeFixture(dir, "score-extra-z.json", `{"total": 8}`),
      ];
      const shuffled = [inputs[1].path, inputs[2].path, inputs[0].path];
      const result = runManifest(shuffled);
      expect(result.status, result.stderr).toBe(0);
      expect(result.lines).toHaveLength(inputs.length);
      expect(result.lines).toEqual(expectedLines(inputs));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
