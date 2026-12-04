import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoSnapshotError, loadRunSnapshot, writeRunSnapshot } from "../../go-catalog";
import { GO_CATALOG_URL, loadPricing, recostUsage, type RecostInput } from "../../go-cost";

const DATE = "2026-12-04T23:59:59.123Z";
const NAME = "go-catalog-2026-12-04.json";
const USAGE = { input: 100_000, output: 50_000, cacheRead: 20_000, cacheWrite: 10_000 };

function model(id: string, price = 2, monthly: number | null = 10) {
  return {
    id, type: "chat",
    cost: { text: { input: { price, cache: { read: 0.5, write: 1 } }, output: { price: 4 } } },
    go: { monthly_usage: { go: monthly } },
  };
}

const BODY = JSON.stringify({ object: "list", data: [model("sample")] });
const hash = (raw: string) => createHash("sha256").update(raw, "utf8").digest("hex");
const envelope = (raw = BODY, date = DATE) => ({
  url: GO_CATALOG_URL, fetched_at: date, sha256: hash(raw), raw_body: raw,
});

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "go-snapshot-adv-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

function put(value: unknown, name = NAME) {
  writeFileSync(join(dir, name), JSON.stringify(value));
}

async function loaded(path = dir): Promise<NonNullable<Awaited<ReturnType<typeof loadRunSnapshot>>>> {
  const result = await loadRunSnapshot(path);
  if (result === null) throw new Error("Expected a snapshot");
  return result;
}

function unmapped(sha256: string | null) {
  return {
    model_id: null, pricing_sha256: sha256, usd: null, monthly_usage_usd: null,
    monthly_pct: null, unmapped: true, rate: null,
  };
}

describe("snapshot envelope boundaries", () => {
  it("accepts a different key order and reads the exact price", async () => {
    const { raw_body, sha256, fetched_at, url } = envelope();
    put({ raw_body, url, sha256, fetched_at });
    const result: RecostInput = await loaded();
    expect(recostUsage(USAGE, "sample", result)).toStrictEqual({
      model_id: "sample", pricing_sha256: hash(BODY), usd: 0.42,
      monthly_usage_usd: 10, monthly_pct: 4.2, unmapped: false, rate: "off-peak",
    });
  });

  it.each(Object.keys(envelope()))("rejects a missing %s key", async (key) => {
    const value: Record<string, unknown> = envelope();
    delete value[key];
    put(value);
    await expect(loadRunSnapshot(dir)).rejects.toBeInstanceOf(GoSnapshotError);
  });

  it.each([
    ["extra key", { ...envelope(), retrieved: DATE }],
    ["wrong raw body type", { ...envelope(), raw_body: JSON.parse(BODY) }],
    ["wrong URL type", { ...envelope(), url: null }],
    ["wrong timestamp type", { ...envelope(), fetched_at: 0 }],
    ["wrong hash type", { ...envelope(), sha256: [hash(BODY)] }],
    ["uppercase hash", { ...envelope(), sha256: hash(BODY).toUpperCase() }],
    ["trailing hash space", { ...envelope(), sha256: `${hash(BODY)} ` }],
    ["one changed body byte", { ...envelope(), raw_body: BODY.replace('"price":2', '"price":3') }],
    ["trailing body whitespace", { ...envelope(), raw_body: `${BODY} ` }],
    ["array envelope", [envelope()]],
    ["null envelope", null],
    ["duplicate model rows", envelope(JSON.stringify({ object: "list", data: [model("sample"), model("sample", 3)] }))],
  ])("rejects %s", async (_label, value) => {
    put(value);
    const before = readFileSync(join(dir, NAME));
    await expect(loadRunSnapshot(dir)).rejects.toBeInstanceOf(GoSnapshotError);
    expect(readFileSync(join(dir, NAME))).toEqual(before);
    expect(readdirSync(dir)).toEqual([NAME]);
  });

  it("accepts the changed price when its body hash is updated", async () => {
    const body = BODY.replace('"price":2', '"price":3');
    expect(body).not.toBe(BODY);
    put(envelope(body));
    expect(recostUsage(USAGE, "sample", await loaded())).toMatchObject({
      usd: 0.52, pricing_sha256: hash(body), unmapped: false,
    });
  });

  it("keeps a large Unicode body as written", async () => {
    const raw = JSON.stringify({ object: "list", data: [model("sample")], note: "é🙂".repeat(180_000) });
    expect(Buffer.byteLength(raw)).toBeGreaterThan(1_000_000);
    const path = join(dir, "run café 🙂", "artifacts");
    writeRunSnapshot(path, raw, DATE);
    expect(readdirSync(path)).toEqual([NAME]);
    expect(JSON.parse(readFileSync(join(path, NAME), "utf8"))).toStrictEqual(envelope(raw));
    expect(recostUsage(USAGE, "sample", await loaded(path))).toMatchObject({
      usd: 0.42, pricing_sha256: hash(raw), unmapped: false,
    });
  });
});

describe("snapshot timestamp boundaries", () => {
  it.each([
    "2028-02-29T00:00:00Z",
    "2026-12-04T00:00:00.1Z",
    "2026-12-04T23:59:59.123456Z",
    "2000-02-29T23:59:59Z",
  ])("accepts %s and uses its UTC date", async (date) => {
    writeRunSnapshot(dir, BODY, date);
    const name = `go-catalog-${date.slice(0, 10)}.json`;
    expect(readdirSync(dir)).toEqual([name]);
    expect(JSON.parse(readFileSync(join(dir, name), "utf8"))).toStrictEqual(envelope(BODY, date));
    expect((await loaded()).sha256).toBe(hash(BODY));
  });

  it.each([
    "2026-02-29T00:00:00Z",
    "2100-02-29T00:00:00Z",
    "2026-12-04T24:00:00Z",
    "2026-12-04T23:60:00Z",
    "2026-12-04T23:59:60Z",
    "2026-12-04T23:59:59",
    "2026-12-04T23:59:59+00:00",
    "2026-12-04t23:59:59z",
    "2026-12-04T23:59:59.Z",
    "2026-12-04T23:59:59Z ",
  ])("rejects %s on write and load", async (date) => {
    writeRunSnapshot(dir, BODY, DATE);
    const before = readFileSync(join(dir, NAME));
    expect(() => writeRunSnapshot(dir, BODY, date)).toThrow(GoSnapshotError);
    expect(readdirSync(dir)).toEqual([NAME]);
    expect(readFileSync(join(dir, NAME))).toEqual(before);
    rmSync(join(dir, NAME));
    put(envelope(BODY, date), `go-catalog-${date.slice(0, 10)}.json`);
    await expect(loadRunSnapshot(dir)).rejects.toBeInstanceOf(GoSnapshotError);
  });
});

describe("snapshot file lifecycle", () => {
  it("rejects a directory in place of the dated snapshot file", async () => {
    mkdirSync(join(dir, NAME));
    await expect(loadRunSnapshot(dir)).rejects.toBeInstanceOf(GoSnapshotError);
    expect(readdirSync(dir)).toEqual([NAME]);
  });

  it("rejects a regular file in place of the run directory", async () => {
    const path = join(dir, "artifacts");
    writeFileSync(path, "not a directory");
    await expect(loadRunSnapshot(path)).rejects.toBeInstanceOf(GoSnapshotError);
  });

  it("rejects two snapshots with distinct prices without modifying either file", async () => {
    const second = "go-catalog-2026-12-05.json";
    put(envelope());
    put(envelope(JSON.stringify({ object: "list", data: [model("sample", 7)] }), "2026-12-05T00:00:00Z"), second);
    const before = [NAME, second].map((name) => readFileSync(join(dir, name)));
    await expect(loadRunSnapshot(dir)).rejects.toBeInstanceOf(GoSnapshotError);
    expect(readdirSync(dir).sort()).toEqual([NAME, second]);
    expect([NAME, second].map((name) => readFileSync(join(dir, name)))).toEqual(before);
  });

  it("replaces the same-date snapshot and keeps the other run and other artifacts intact", async () => {
    const other = join(dir, "other");
    writeRunSnapshot(other, BODY, DATE);
    const before = readFileSync(join(other, NAME));
    writeFileSync(join(dir, "score.json"), "prior score\n");
    writeRunSnapshot(dir, BODY, DATE);
    const updated = BODY.replace('"price":2', '"price":3');
    writeRunSnapshot(dir, updated, "2026-12-04T23:59:59.999Z");
    expect(readdirSync(dir).sort()).toEqual([NAME, "other", "score.json"]);
    expect(JSON.parse(readFileSync(join(dir, NAME), "utf8"))).toStrictEqual(envelope(updated, "2026-12-04T23:59:59.999Z"));
    expect(readFileSync(join(dir, "score.json"), "utf8")).toBe("prior score\n");
    expect(readFileSync(join(other, NAME))).toEqual(before);
    expect(recostUsage(USAGE, "sample", await loaded())).toMatchObject({ usd: 0.52 });
    expect(recostUsage(USAGE, "sample", await loaded(other))).toMatchObject({ usd: 0.42 });
  });

  it.skipIf(process.getuid?.() === 0 || process.platform === "win32")("loads a read-only directory and preserves the prior snapshot after a failed write", async () => {
    writeRunSnapshot(dir, BODY, DATE);
    const before = readFileSync(join(dir, NAME));
    chmodSync(dir, 0o500);
    try {
      expect(recostUsage(USAGE, "sample", await loaded()).usd).toBe(0.42);
      expect(() => writeRunSnapshot(dir, BODY, "2026-12-05T00:00:00Z")).toThrow();
      expect(readdirSync(dir)).toEqual([NAME]);
      expect(readFileSync(join(dir, NAME))).toEqual(before);
    } finally {
      chmodSync(dir, 0o700);
    }
  });
});

describe("snapshot recost boundaries", () => {
  it.each([
    undefined, "", "opencode-go/", "Sample", "OPENCODE-GO/sample", "other/sample",
    "opencode-go/opencode-go/sample", "sample ", "opencode-go/sample ",
    "grok-4.7", "toString", "constructor", "__proto__",
    "opencode-go/toString", "opencode-go/constructor", "opencode-go/__proto__",
  ])("does not fall back or loosely match %s", async (id) => {
    writeRunSnapshot(dir, BODY, DATE);
    expect(recostUsage(USAGE, id, await loaded())).toStrictEqual(unmapped(hash(BODY)));
  });

  it("resolves exact names before stripping the provider prefix", async () => {
    const raw = JSON.stringify({ object: "list", data: [model("sample"), model("opencode-go/sample", 7)] });
    writeRunSnapshot(dir, raw, DATE);
    const result = await loaded();
    expect(recostUsage(USAGE, "sample", result)).toMatchObject({ model_id: "sample", usd: 0.42 });
    expect(recostUsage(USAGE, "opencode-go/sample", result)).toMatchObject({ model_id: "opencode-go/sample", usd: 0.92 });
  });

  it.each([null, 0])("keeps monthly_pct null when monthly usage is %s", async (monthly) => {
    const raw = JSON.stringify({ object: "list", data: [model("sample", 2, monthly)] });
    writeRunSnapshot(dir, raw, DATE);
    expect(recostUsage(USAGE, "opencode-go/sample", await loaded())).toStrictEqual({
      model_id: "sample", pricing_sha256: hash(raw), usd: 0.42,
      monthly_usage_usd: monthly, monthly_pct: null, unmapped: false, rate: "off-peak",
    });
  });

  it("returns a complete unmapped record for an explicit unmapped input", () => {
    const input: RecostInput = { source: "unmapped", pricing: null, sha256: null };
    expect(recostUsage(USAGE, "grok-4.7", input)).toStrictEqual(unmapped(null));
  });

  it("keeps legacy alias resolution when the source is omitted or explicit", () => {
    const legacy = loadPricing();
    const alias = "deepseek-v4-flash";
    const canonical = "deepseek-v4.1-flash";
    const expected = recostUsage(USAGE, canonical, legacy);
    expect(expected).toMatchObject({ model_id: canonical, unmapped: false });
    expect(expected.usd).toBeGreaterThan(0);
    expect(recostUsage(USAGE, alias, legacy)).toStrictEqual(expected);
    expect(recostUsage(USAGE, alias, { ...legacy, source: "legacy" })).toStrictEqual(expected);
  });
});

describe("snapshot candidate inspection", () => {
  const nextDate = "2026-12-05T00:00:00Z";
  const nextName = "go-catalog-2026-12-05.json";

  it.each(["symlink", "dangling symlink", "directory"])(
    "rejects a %s candidate and preserves its contents",
    async (kind) => {
      const path = join(dir, NAME);
      const other = join(dir, "other.json");
      if (kind === "directory") {
        mkdirSync(path);
        writeFileSync(join(path, "keep"), "keep");
      } else {
        if (kind === "symlink") writeFileSync(other, JSON.stringify(envelope()));
        fs.symlinkSync(other, path);
      }
      const entries = readdirSync(dir).sort();
      await expect(loadRunSnapshot(dir)).rejects.toBeInstanceOf(GoSnapshotError);
      expect(() => writeRunSnapshot(dir, BODY, nextDate)).toThrow(GoSnapshotError);
      expect(readdirSync(dir).sort()).toEqual(entries);
      if (kind === "directory") {
        expect(fs.lstatSync(path).isDirectory()).toBe(true);
        expect(readFileSync(join(path, "keep"), "utf8")).toBe("keep");
      } else {
        expect(fs.readlinkSync(path)).toBe(other);
        if (kind === "symlink") expect(readFileSync(other, "utf8")).toBe(JSON.stringify(envelope()));
        else expect(fs.existsSync(other)).toBe(false);
      }
    },
  );

  it("inspects every candidate before replacing any regular snapshot", async () => {
    writeRunSnapshot(dir, BODY, DATE);
    const before = readFileSync(join(dir, NAME));
    mkdirSync(join(dir, nextName));
    expect(() => writeRunSnapshot(dir, BODY, nextDate)).toThrow(GoSnapshotError);
    await expect(loadRunSnapshot(dir)).rejects.toBeInstanceOf(GoSnapshotError);
    expect(readdirSync(dir).sort()).toEqual([NAME, nextName]);
    expect(readFileSync(join(dir, NAME))).toEqual(before);
    expect(fs.lstatSync(join(dir, nextName)).isDirectory()).toBe(true);
  });

  it("accepts a regular hard link and replaces only the snapshot directory entry", async () => {
    const other = join(dir, "other.json");
    writeFileSync(other, JSON.stringify(envelope()));
    fs.linkSync(other, join(dir, NAME));
    expect(fs.statSync(other).ino).toBe(fs.statSync(join(dir, NAME)).ino);
    expect((await loaded()).sha256).toBe(hash(BODY));
    const updated = BODY.replace('"price":2', '"price":3');
    writeRunSnapshot(dir, updated, DATE);
    expect(readdirSync(dir).sort()).toEqual([NAME, "other.json"]);
    expect(readFileSync(other, "utf8")).toBe(JSON.stringify(envelope()));
    expect(fs.statSync(other).ino).not.toBe(fs.statSync(join(dir, NAME)).ino);
    expect(recostUsage(USAGE, "sample", await loaded()).usd).toBe(0.52);
  });

  it.skipIf(process.platform === "win32")("rejects a local Unix socket candidate without modifying it", async () => {
    const path = join(dir, NAME);
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(path, resolve);
    });
    try {
      expect(fs.lstatSync(path).isSocket()).toBe(true);
      await expect(loadRunSnapshot(dir)).rejects.toBeInstanceOf(GoSnapshotError);
      expect(() => writeRunSnapshot(dir, BODY, nextDate)).toThrow(GoSnapshotError);
      expect(readdirSync(dir)).toEqual([NAME]);
      expect(fs.lstatSync(path).isSocket()).toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });

  it("rejects a malformed long snapshot name and replaces the regular file", async () => {
    const name = `go-catalog-${"a".repeat(239)}.json`;
    expect(Buffer.byteLength(name)).toBe(255);
    put(envelope(), name);
    await expect(loadRunSnapshot(dir)).rejects.toBeInstanceOf(GoSnapshotError);
    expect(readdirSync(dir)).toEqual([name]);
    writeRunSnapshot(dir, BODY, DATE);
    expect(readdirSync(dir)).toEqual([NAME]);
    expect((await loaded()).sha256).toBe(hash(BODY));
  });

  it("ignores case variants outside the exact snapshot naming pattern", async () => {
    const names = ["GO-CATALOG-2026-12-04.JSON", "go-catalog-2026-12-05.JSON", "GO-CATALOG-2026-12-05.json"];
    for (const name of names) put(envelope(), name);
    await expect(loadRunSnapshot(dir)).resolves.toBeNull();
    writeRunSnapshot(dir, BODY, DATE);
    expect(readdirSync(dir).sort()).toEqual([...names, NAME].sort());
    for (const name of names) expect(readFileSync(join(dir, name), "utf8")).toBe(JSON.stringify(envelope()));
    expect((await loaded()).sha256).toBe(hash(BODY));
  });

  it.skipIf(process.getuid?.() === 0 || process.platform === "win32").each([
    [0o000, "scandir"],
    [0o400, "lstat"],
    [0o100, "scandir"],
  ] as const)("wraps inspection errors for mode %i and syscall %s", async (mode, syscall) => {
    writeRunSnapshot(dir, BODY, DATE);
    const before = readFileSync(join(dir, NAME));
    chmodSync(dir, mode);
    try {
      for (const call of [
        () => loadRunSnapshot(dir),
        () => writeRunSnapshot(dir, BODY, nextDate),
      ]) {
        const error = await Promise.resolve().then(async () => call()).catch(error => error);
        expect(error).toBeInstanceOf(GoSnapshotError);
        expect(error.cause).toMatchObject({ code: "EACCES", syscall });
      }
    } finally {
      chmodSync(dir, 0o700);
    }
    expect(readdirSync(dir)).toEqual([NAME]);
    expect(readFileSync(join(dir, NAME))).toEqual(before);
    expect((await loaded()).sha256).toBe(hash(BODY));
  });

  it.each(["load", "write"])("wraps a candidate that disappears during inspection on %s", async (operation) => {
    writeRunSnapshot(dir, BODY, DATE);
    writeFileSync(join(dir, "notes.txt"), "keep");
    const realStat = fs.lstatSync;
    let missing: unknown;
    // Remove the fixture after the list operation, before the real stat operation.
    const spy = vi.spyOn(fs, "lstatSync").mockImplementationOnce((path) => {
      expect(path).toBe(join(dir, NAME));
      rmSync(join(dir, NAME));
      try {
        realStat(path);
      } catch (error) {
        missing = error;
        throw error;
      }
      throw new Error("Expected a missing candidate");
    });
    syncBuiltinESMExports();
    try {
      const error = await Promise.resolve().then(async () => operation === "load"
        ? loadRunSnapshot(dir)
        : writeRunSnapshot(dir, BODY, nextDate)).catch(error => error);
      expect(spy).toHaveBeenCalledWith(join(dir, NAME));
      expect(error).toBeInstanceOf(GoSnapshotError);
      expect(error.cause).toBe(missing);
      expect(error.cause).toMatchObject({ code: "ENOENT", syscall: "lstat", path: join(dir, NAME) });
    } finally {
      spy.mockRestore();
      syncBuiltinESMExports();
    }
    expect(readdirSync(dir)).toEqual(["notes.txt"]);
    expect(readFileSync(join(dir, "notes.txt"), "utf8")).toBe("keep");
  });

  it("rejects a truncated snapshot and leaves its bytes intact", async () => {
    const partial = JSON.stringify(envelope()).slice(0, -12);
    writeFileSync(join(dir, NAME), partial);
    await expect(loadRunSnapshot(dir)).rejects.toBeInstanceOf(GoSnapshotError);
    expect(readFileSync(join(dir, NAME), "utf8")).toBe(partial);
    expect(readdirSync(dir)).toEqual([NAME]);
  });

  it("preserves the prior snapshot after a partial temporary write fails", async () => {
    writeRunSnapshot(dir, BODY, DATE);
    const before = readFileSync(join(dir, NAME));
    const realWrite = fs.writeFileSync;
    const failure = Object.assign(new Error("partial write"), { code: "EIO" });
    const spy = vi.spyOn(fs, "writeFileSync").mockImplementationOnce((path, data) => {
      realWrite(path, String(data).slice(0, 20));
      throw failure;
    });
    syncBuiltinESMExports();
    try {
      expect(() => writeRunSnapshot(dir, BODY, nextDate)).toThrow(failure);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      syncBuiltinESMExports();
    }
    expect(readdirSync(dir)).toEqual([NAME]);
    expect(readFileSync(join(dir, NAME))).toEqual(before);
    expect((await loaded()).sha256).toBe(hash(BODY));
  });

  it("concurrent processes leave complete snapshots or a typed duplicate error", async () => {
    const module = new URL("../../go-catalog.ts", import.meta.url);
    const exec = promisify(execFile);
    const updated = BODY.replace('"price":2', '"price":3');
    const script = `import { writeRunSnapshot } from ${JSON.stringify(module.href)};
      writeRunSnapshot(process.argv[1], process.argv[2], process.argv[3]);`;
    await Promise.all([
      exec(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script, dir, BODY, DATE],
        { cwd: fileURLToPath(new URL("../..", import.meta.url)), timeout: 10_000 }),
      exec(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script, dir, updated, nextDate],
        { cwd: fileURLToPath(new URL("../..", import.meta.url)), timeout: 10_000 }),
    ]);
    const names = readdirSync(dir).sort();
    expect(names.length).toBeGreaterThan(0);
    expect(names.length).toBeLessThanOrEqual(2);
    for (const name of names) {
      expect([NAME, nextName]).toContain(name);
      const expected = name === NAME ? envelope() : envelope(updated, nextDate);
      expect(JSON.parse(readFileSync(join(dir, name), "utf8"))).toStrictEqual(expected);
    }
    if (names.length === 2) await expect(loadRunSnapshot(dir)).rejects.toBeInstanceOf(GoSnapshotError);
    else {
      const first = names[0] === NAME;
      expect(recostUsage(USAGE, "sample", await loaded())).toMatchObject({
        usd: first ? 0.42 : 0.52, pricing_sha256: hash(first ? BODY : updated),
      });
    }
    console.info(`Concurrent writer observation: ${names.length} complete snapshot(s).`);
  }, 15_000);
});
