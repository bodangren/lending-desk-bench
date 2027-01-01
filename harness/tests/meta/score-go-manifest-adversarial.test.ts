import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Each expected hash comes from a literal value, not from a second scanner.
// No case reads or writes the repository's stored runs.
const SCRIPT = resolve(import.meta.dirname, "../../score-go-manifest.py");

function hash(span: string | Buffer): string {
  return createHash("sha256").update(span).digest("hex");
}

function manifest(paths: string[]): string {
  const result = spawnSync("python3", [SCRIPT, ...paths], {
    encoding: "utf8",
    timeout: 15_000,
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toBe("");
  return result.stdout;
}

function line(path: string, verdict: string): string {
  return `${path} ${verdict}\n`;
}

describe("score-go-manifest adversarial", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "score-go-adversarial-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function file(name: string, content: string | Buffer): string {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  }

  it("detects changes within go but ignores changes outside go on the same path", () => {
    const span = '{"usd": 0.0195, "rate": "off-peak"}';
    const path = file("score.json", `{"total":95,"go":${span}}`);
    const before = manifest([path]);
    expect(before).toBe(line(path, hash(span)));

    writeFileSync(path, `{\n"other": [1, 2], "go" \t:\r\n ${span}, "total":1\n}`);
    expect(manifest([path])).toBe(before);

    const altered = span.replace("0.0195", "0.0196");
    writeFileSync(path, `{"total":95,"go":${altered}}`);
    const after = manifest([path]);
    expect(after).toBe(line(path, hash(altered)));
    expect(after).not.toBe(before);
  });

  it("hashes CRLF, LF, and tab bytes inside the object without normalization", () => {
    const lf = '{\n\t"usd": 1,\n\t"rate": "off-peak"\n}';
    const crlf = lf.replaceAll("\n", "\r\n");
    const spaces = lf.replaceAll("\t", "  ");
    expect(JSON.parse(lf)).toEqual(JSON.parse(crlf));
    expect(JSON.parse(lf)).toEqual(JSON.parse(spaces));
    const path = file("score.json", `{"go":${lf}}`);
    const first = manifest([path]);
    expect(first).toBe(line(path, hash(lf)));
    writeFileSync(path, `{"go":${crlf}}`);
    expect(manifest([path])).toBe(line(path, hash(crlf)));
    writeFileSync(path, `{"go":${spaces}}`);
    expect(manifest([path])).toBe(line(path, hash(spaces)));
    expect(new Set([hash(lf), hash(crlf), hash(spaces)]).size).toBe(3);
  });

  it("hashes literal UTF-8 and Unicode escape spellings as different source bytes", () => {
    const literal = '{"label":"é😀","slash":"/"}';
    const escaped = String.raw`{"label":"\u00e9\ud83d\ude00","slash":"\/"}`;
    expect(JSON.parse(literal)).toEqual(JSON.parse(escaped));
    const path = file("score.json", `{"go":${literal}}`);
    expect(manifest([path])).toBe(line(path, hash(literal)));
    writeFileSync(path, `{"go":${escaped}}`);
    expect(manifest([path])).toBe(line(path, hash(escaped)));
    expect(hash(literal)).not.toBe(hash(escaped));
  });

  it.each([String.raw`"\u0067o"`, String.raw`"g\u006f"`, String.raw`"\u0067\u006F"`])(
    "matches the decoded top-level key %s, not its spelling",
    (key) => {
      const value = String.raw`{"usd":2,"text":"escaped \" quote and \\ slash"}`;
      const decoys = String.raw`"ago":{"go":{"usd":91}},"go ":{"usd":92},"note":"\\\"go\": {}","a\\b\"c":{"go":{"usd":93}}`;
      const text = `{${decoys},${key}\t\r\n : \n${value}, "tail":{"go":{"usd":94}}}`;
      expect(JSON.parse(text).go).toEqual(JSON.parse(value));
      const path = file("score.json", text);
      expect(manifest([path])).toBe(line(path, hash(value)));
    },
  );

  it("does not treat a near-match key or nested go inside an array as the root go", () => {
    const text = String.raw`{"ago":{"usd":1},"go ":{"usd":2},"GO":{"usd":3},"a":[{"go":{"usd":4}},{"note":"\"go\":{}"}]}`;
    expect(Object.hasOwn(JSON.parse(text), "go")).toBe(false);
    const path = file("score.json", text);
    expect(manifest([path])).toBe(line(path, "MISSING_GO"));
  });

  it.each(['"text"', "[]", "[{}]", "null", "42", "-1.2e+3", "true", "false"])(
    "reports MISSING_GO when the root go value is %s",
    (value) => {
      const path = file("score.json", `{"go":${value},"other":{"go":{"usd":99}}}`);
      expect(manifest([path])).toBe(line(path, "MISSING_GO"));
    },
  );

  it.each(["null", "true", "123", '"go"', '[{"go":{}}]'])(
    "reports MISSING_GO for a non-object root %s",
    (root) => {
      const path = file("score.json", root);
      expect(manifest([path])).toBe(line(path, "MISSING_GO"));
    },
  );

  it("hashes an empty go object rather than reporting a missing value", () => {
    const path = file("score.json", '{ "go": {} }');
    expect(manifest([path])).toBe(line(path, hash("{}")));
  });

  it.each([
    ["bare NaN in go", '{"go":{"usd":NaN}}'],
    ["bare Infinity in go", '{"go":{"usd":Infinity}}'],
    ["bare -Infinity in go", '{"go":{"usd":-Infinity}}'],
    ["bare NaN outside go", '{"total":NaN,"go":{"usd":1}}'],
    ["bare Infinity outside go", '{"total":Infinity,"go":{"usd":1}}'],
    ["bare -Infinity outside go", '{"total":-Infinity,"go":{"usd":1}}'],
  ] as const)("rejects nonstandard constant: %s", (_name, content) => {
    expect(() => JSON.parse(content)).toThrow();
    const path = file("score.json", content);
    expect(manifest([path])).toBe(line(path, "INVALID_JSON"));
  });

  it("matches JSON.parse by hashing the last duplicate top-level go key", () => {
    const first = '{"usd":1}';
    const last = '{"usd":2,"rate":"off-peak"}';
    const text = `{"go":${first},"go":${last}}`;
    expect((JSON.parse(text) as { go: unknown }).go).toEqual(JSON.parse(last));
    expect(hash(last)).not.toBe(hash(first));
    const path = file("score.json", text);
    expect(manifest([path])).toBe(line(path, hash(last)));
  });

  it.each([
    ['{"go":null,"go":{"usd":3}}', '{"usd":3}'],
    ['{"go":{"usd":3},"go":null}', "MISSING_GO"],
    ['{"go":{"usd":3},"go":7,"go":{"usd":4}}', '{"usd":4}'],
    ['{"go":{"usd":5},"g\\u006f":{"usd":6}}', '{"usd":6}'],
  ] as const)("uses the last duplicate go value when the type changes: %s", (text, expected) => {
    const path = file("score.json", text);
    expect(manifest([path])).toBe(
      line(path, expected === "MISSING_GO" ? expected : hash(expected)),
    );
  });

  it("accepts valid huge integers inside and outside go as JSON.parse does", () => {
    const digits = "9".repeat(10_000);
    const span = `{"usd":${digits},"negative":-${digits}}`;
    const text = `{"total":${digits},"go":${span}}`;
    expect(() => JSON.parse(text)).not.toThrow();
    const path = file("score.json", text);
    expect(manifest([path])).toBe(line(path, hash(span)));
  });

  it("escapes newlines in paths so each path prints one line", () => {
    const nested = file("line\nbreak.json", '{"go":{"usd":1}}');
    const plain = file("plain.json", '{"go":{"usd":2}}');
    const output = manifest([plain, nested]);
    expect(output.split("\n")).toHaveLength(3);
    expect(output).toBe(
      line(`${dir}/line\\nbreak.json`, hash('{"usd":1}')) +
        line(plain, hash('{"usd":2}')),
    );
  });

  it.each([
    ['extra bytes after a valid root', '{"go":{}} junk'],
    ['trailing comma in a later field', '{"go":{},"later":[1,]}'],
    ['invalid escape in a later string', String.raw`{"go":{},"later":"\q"}`],
    ['unescaped control byte', '{"go":{},"later":"\u0001"}'],
    ['leading UTF-8 BOM', '\uFEFF{"go":{}}'],
    ['invalid UTF-8', Buffer.concat([Buffer.from('{"go":{},"later":"'), Buffer.from([0xff]), Buffer.from('"}')])],
  ] as const)("rejects %s even when go looks valid", (_name, content) => {
    const path = file("score.json", content);
    expect(manifest([path])).toBe(line(path, "INVALID_JSON"));
  });

  it("handles deep containers without losing the final member", () => {
    const span = `{"deep":${"[".repeat(250)}{"note":"[}]"}${"]".repeat(250)},"usd":1}`;
    const path = file("score.json", `{"go":${span},"tail":0}`);
    expect(manifest([path])).toBe(line(path, hash(span)));
  });

  it("handles 10000 levels or returns INVALID_JSON when the Python parser rejects the depth", () => {
    const span = `{"deep":${"[".repeat(10_000)}0${"]".repeat(10_000)}}`;
    const path = file("score.json", `{"go":${span}}`);
    // Python versions have different JSON parser recursion limits.
    const parser = spawnSync(
      "python3",
      [
        "-c",
        "import json,sys\ntry:\n json.load(open(sys.argv[1]))\nexcept RecursionError:\n sys.exit(10)",
        path,
      ],
      { encoding: "utf8", timeout: 5_000 },
    );
    expect(parser.error).toBeUndefined();
    expect(parser.stderr).toBe("");
    expect([0, 10]).toContain(parser.status);
    expect(manifest([path])).toBe(line(path, parser.status === 0 ? hash(span) : "INVALID_JSON"));
  });

  it("hashes the full value in a 20 MiB score with long strings on both sides of the key", () => {
    const padding = "x".repeat(10 * 1024 * 1024);
    const span = `{"label":"${padding}","usd":0.3}`;
    const path = file("score.json", `{"padding":"${padding}","go":${span},"tail":0}`);
    expect(readFileSync(path).byteLength).toBeGreaterThan(20 * 1024 * 1024);
    expect(manifest([path])).toBe(line(path, hash(span)));
  }, 20_000);

  it("sorts paths by UTF-8 bytes, keeps duplicates, and returns stable complete lines", () => {
    mkdirSync(join(dir, "a"));
    file("a/inside.json", '{"go":{"n":1}}');
    const relative = `${dir}/a/../a/inside.json`;
    const nested = `${dir}/a/inside.json`;
    const entries = [
      [file("a.lower.json", '{"go":{"n":2}}'), hash('{"n":2}')],
      [nested, hash('{"n":1}')],
      [relative, hash('{"n":1}')],
      [file("B.json", '{"go":{"n":3}}'), hash('{"n":3}')],
      [file("_under.json", '{"go":{"n":4}}'), hash('{"n":4}')],
      [file("é.json", '{"go":{"n":5}}'), hash('{"n":5}')],
      [file("\uE000.json", '{"go":{"n":6}}'), hash('{"n":6}')],
      [file("\u{10000}.json", '{"go":{"n":7}}'), hash('{"n":7}')],
      [file("with space.json", '{"go":{}}'), hash("{}")],
      [nested, hash('{"n":1}')],
    ];
    const expected = [...entries]
      .sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
      .map(([path, verdict]) => line(path, verdict))
      .join("");
    const paths = entries.map(([path]) => path);
    const first = manifest(paths);
    expect(first).toBe(expected);
    expect(first.trimEnd().split("\n")).toHaveLength(paths.length);
    expect(manifest([...paths].reverse())).toBe(first);
  });

  it("continues after a nonexistent path and a directory path", () => {
    const good = file("z-good.json", '{"go":{}}');
    const missing = join(dir, "a-missing.json");
    const directory = join(dir, "b-directory");
    mkdirSync(directory);
    expect(manifest([good, directory, missing])).toBe(
      line(missing, "INVALID_JSON") + line(directory, "INVALID_JSON") + line(good, hash("{}")),
    );
  });

  it.skipIf(process.platform !== "linux" || process.getuid?.() === 0)(
    "returns INVALID_JSON for an unreadable file and still prints every other result",
    () => {
      const denied = file("a-denied.json", '{"go":{}}');
      const good = file("z-good.json", '{"go":{"usd":1}}');
      chmodSync(denied, 0o000);
      try {
        expect(() => readFileSync(denied)).toThrow(/EACCES/);
        expect(manifest([good, denied])).toBe(
          line(denied, "INVALID_JSON") + line(good, hash('{"usd":1}')),
        );
      } finally {
        chmodSync(denied, 0o600);
      }
    },
  );

  it("returns zero lines for zero arguments, not a forged hash or sentinel", () => {
    expect(manifest([])).toBe("");
  });
});
