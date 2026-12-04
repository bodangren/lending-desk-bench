import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { GO_CATALOG_URL, pricingSha256, recostUsage, type GoPricing, type TokenUsage } from "../../go-cost";

/**
 * Phase 2 Red of the public Go catalog track (go_catalog_20261203).
 *
 * The tests cover the run-snapshot envelope `writeRunSnapshot` writes and
 * the loader `loadRunSnapshot` returns. Every temp tree sits under
 * `os.tmpdir()` (the heavy-run TMPDIR), no test writes under the real
 * `runs/` or `reports/`, no test touches the network, and every tree is
 * removed in `finally`. The new-export cases use dynamic `import()`, so the
 * guard cases still run before `harness/go-catalog.ts` exports them.
 */

const FIXTURE_PATH = resolve(import.meta.dirname, "../meta/fixtures/go-catalog/endpoint-2026-12-04.json");
const RAW_FIXTURE = readFileSync(FIXTURE_PATH, "utf8");
const FIXTURE_DOC = JSON.parse(RAW_FIXTURE) as { object: string; data: Array<Record<string, unknown>> };

type RecostInputLike = {
  source: string;
  pricing: { models: Record<string, unknown>; deepseek_rate: string };
  sha256: string;
};

type SnapshotModule = {
  writeRunSnapshot: (runDir: string, rawBody: string, fetchedAt: string) => Promise<void> | void;
  loadRunSnapshot: (runDir: string) => Promise<RecostInputLike | null>;
  GoSnapshotError: new (message: string) => Error;
};

async function loadSnapshotModule(): Promise<SnapshotModule> {
  const mod = (await import("../../go-catalog")) as unknown as Partial<SnapshotModule>;
  expect(typeof mod.writeRunSnapshot, "harness/go-catalog.ts does not export writeRunSnapshot").toBe("function");
  expect(typeof mod.loadRunSnapshot, "harness/go-catalog.ts does not export loadRunSnapshot").toBe("function");
  expect(typeof mod.GoSnapshotError, "harness/go-catalog.ts does not export GoSnapshotError").toBe("function");
  return { writeRunSnapshot: mod.writeRunSnapshot!, loadRunSnapshot: mod.loadRunSnapshot!, GoSnapshotError: mod.GoSnapshotError! };
}

function makeTempTree(): string {
  return mkdtempSync(join(tmpdir(), "go-snapshot-"));
}

function fixtureBody(edit: (doc: typeof FIXTURE_DOC) => void): string {
  const doc = structuredClone(FIXTURE_DOC);
  edit(doc);
  return JSON.stringify(doc);
}

function row(doc: typeof FIXTURE_DOC, id: string): Record<string, unknown> {
  const found = doc.data.find((entry) => entry["id"] === id);
  if (!found) throw new Error(`fixture row ${id} is missing`);
  return found;
}

function snapshotFiles(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.startsWith("go-catalog-") && name.endsWith(".json")).sort();
}

/** The candidate names that are regular files, not directories or symlinks. */
function snapshotRegularFiles(dir: string): string[] {
  return snapshotFiles(dir).filter((name) => statSync(join(dir, name)).isFile());
}

function readEnvelope(dir: string): Record<string, unknown> {
  const files = snapshotFiles(dir);
  expect(files, `the directory must hold one snapshot file, holds ${JSON.stringify(files)}`).toHaveLength(1);
  return JSON.parse(readFileSync(join(dir, files[0]), "utf8")) as Record<string, unknown>;
}

/** A UTC date of `fetchedAt` in the file name `go-catalog-<YYYY-MM-DD>.json`. */
function expectedFileName(fetchedAt: string): string {
  return `go-catalog-${fetchedAt.slice(0, 10)}.json`;
}

function hashOf(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

/** The loader result feeds recostUsage directly at Green; cast through the legacy shape. */
function asLoaded(loaded: RecostInputLike): { pricing: GoPricing; sha256: string } {
  return loaded as unknown as { pricing: GoPricing; sha256: string };
}

/** Writes one hand-built envelope file for the loader validation cases. */
function writeEnvelopeFile(dir: string, name: string, envelope: Record<string, unknown>): void {
  writeFileSync(join(dir, name), `${JSON.stringify(envelope, null, 2)}\n`);
}

function validEnvelope(rawBody: string, fetchedAt: string): Record<string, unknown> {
  return { url: GO_CATALOG_URL, fetched_at: fetchedAt, sha256: hashOf(rawBody), raw_body: rawBody };
}

/** Restores the caller timezone exactly: set back, or deleted when unset (RA-6). */
function restoreTz(previousTz: string | undefined): void {
  if (previousTz === undefined) delete process.env.TZ;
  else process.env.TZ = previousTz;
}

const USAGE: TokenUsage = { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 };
// 100000 total tokens sit at or below the 200000 grok-4.7 tier threshold, so
// the base rates (2 USD per million input tokens) apply.
const BASE_USAGE: TokenUsage = { input: 100_000, output: 0, cacheRead: 0, cacheWrite: 0 };
const FETCHED_AT = "2026-12-04T10:00:00.000Z";

describe("go-snapshot guard", () => {
  it("hashes the exact UTF-8 bytes of a raw body with pricingSha256", () => {
    const body = `${RAW_FIXTURE}\ncafé ☕\n`;
    expect(pricingSha256(body)).toBe(hashOf(body));
  });
});

describe("writeRunSnapshot envelope", () => {
  it("writes exactly the contract keys url, fetched_at, sha256, and raw_body", async () => {
    const { writeRunSnapshot } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      await writeRunSnapshot(dir, RAW_FIXTURE, FETCHED_AT);
      const envelope = readEnvelope(dir);
      expect(Object.keys(envelope).sort()).toEqual(["fetched_at", "raw_body", "sha256", "url"]);
      expect(envelope.url).toBe(GO_CATALOG_URL);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("stores the raw bytes and an independent UTF-8 hash", async () => {
    const { writeRunSnapshot } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      const bodies = [RAW_FIXTURE, `${JSON.stringify({ object: "list", data: [] }, null, 1)}\ncafé ☕ \n`];
      for (const [index, body] of bodies.entries()) {
        const tree = join(dir, `case-${index}`);
        await writeRunSnapshot(tree, body, FETCHED_AT);
        const envelope = readEnvelope(tree);
        expect(envelope.raw_body).toBe(body);
        expect(envelope.sha256).toBe(hashOf(body));
        expect(envelope.fetched_at).toBe(FETCHED_AT);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses the UTC date in the file name even in a +14 timezone", async () => {
    const { writeRunSnapshot } = await loadSnapshotModule();
    const dir = makeTempTree();
    const previousTz = process.env.TZ;
    process.env.TZ = "Pacific/Kiritimati";
    try {
      const fetchedAt = "2026-12-04T23:30:00Z";
      await writeRunSnapshot(dir, RAW_FIXTURE, fetchedAt);
      const files = snapshotFiles(dir);
      expect(files, "the file name must hold the UTC date").toEqual([expectedFileName(fetchedAt)]);
    } finally {
      restoreTz(previousTz);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps one snapshot file per run across different dates", async () => {
    const { writeRunSnapshot } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      await writeRunSnapshot(dir, RAW_FIXTURE, "2026-12-04T10:00:00.000Z");
      await writeRunSnapshot(dir, RAW_FIXTURE, "2026-12-05T10:00:00.000Z");
      expect(snapshotFiles(dir)).toEqual(["go-catalog-2026-12-05.json"]);
      const envelope = readEnvelope(dir);
      expect(envelope.fetched_at).toBe("2026-12-05T10:00:00.000Z");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("throws and writes nothing when the run directory sits below a regular file", async () => {
    const { writeRunSnapshot } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      const blocked = join(dir, "blocked");
      writeFileSync(blocked, "a regular file\n");
      const runDir = join(blocked, "artifacts");
      await expect(Promise.resolve().then(() => writeRunSnapshot(runDir, RAW_FIXTURE, FETCHED_AT))).rejects.toThrow();
      expect(existsSync(runDir)).toBe(false);
      expect(snapshotFiles(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("loadRunSnapshot valid loads", () => {
  it("prices both the exact id and the opencode-go/ prefixed id from the snapshot", async () => {
    const { writeRunSnapshot, loadRunSnapshot } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      await writeRunSnapshot(dir, RAW_FIXTURE, FETCHED_AT);
      const loaded = await loadRunSnapshot(dir);
      expect(loaded, "the loader must return a RecostInput for a valid snapshot").not.toBeNull();
      expect(loaded!.source).toBe("snapshot");
      expect(loaded!.sha256).toBe(hashOf(RAW_FIXTURE));
      for (const model of ["grok-4.7", "opencode-go/grok-4.7"]) {
        const go = recostUsage(BASE_USAGE, model, asLoaded(loaded!));
        expect(go.unmapped).toBe(false);
        expect(go.model_id).toBe("grok-4.7");
        // Base tier: (100000 / 1000000) * 2 = 0.2; pct = round(100 * 0.2 / 15 * 1000) / 1000 = 1.333.
        expect(go.usd).toBe(0.2);
        expect(go.monthly_usage_usd).toBe(15);
        expect(go.monthly_pct).toBe(1.333);
        expect(go.pricing_sha256).toBe(loaded!.sha256);
        expect(go.rate).toBe("off-peak");
      }
      // The selector compares the threshold with input + cache-read + cache-write
      // tokens, so 1000000 tokens pick the 200000 tier: (1000000 / 1000000) * 4 = 4;
      // pct = round(100 * 4 / 15 * 1000) / 1000 = 26.667.
      const tiered = recostUsage(USAGE, "grok-4.7", asLoaded(loaded!));
      expect(tiered.usd).toBe(4);
      expect(tiered.monthly_pct).toBe(26.667);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loads a snapshot whose raw body holds one bad model and prices the others", async () => {
    const { writeRunSnapshot, loadRunSnapshot } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      const body = fixtureBody((doc) => {
        ((row(doc, "qwen4-max").cost as { text: { input: { price: number } } }).text.input).price = -1;
      });
      await writeRunSnapshot(dir, body, FETCHED_AT);
      const loaded = await loadRunSnapshot(dir);
      expect(loaded).not.toBeNull();
      expect(Object.hasOwn(loaded!.pricing.models, "qwen4-max")).toBe(false);
      expect(Object.hasOwn(loaded!.pricing.models, "grok-4.7")).toBe(true);
      expect(Object.hasOwn(loaded!.pricing.models, "constructor")).toBe(false);
      const go = recostUsage(BASE_USAGE, "grok-4.7", asLoaded(loaded!));
      // Base tier: (100000 / 1000000) * 2 = 0.2.
      expect(go.usd).toBe(0.2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns null for a run directory without a snapshot and never reads a sibling run", async () => {
    const { writeRunSnapshot, loadRunSnapshot } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      const runA = join(dir, "run-a");
      const runB = join(dir, "run-b");
      await writeRunSnapshot(runA, RAW_FIXTURE, FETCHED_AT);
      expect(snapshotFiles(runA)).toHaveLength(1);
      await expect(loadRunSnapshot(runB)).resolves.toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leaves the snapshot directory bytes unchanged", async () => {
    const { writeRunSnapshot, loadRunSnapshot } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      await writeRunSnapshot(dir, RAW_FIXTURE, FETCHED_AT);
      const before = snapshotFiles(dir).map((name) => readFileSync(join(dir, name), "utf8"));
      await loadRunSnapshot(dir);
      const after = snapshotFiles(dir).map((name) => readFileSync(join(dir, name), "utf8"));
      expect(after).toEqual(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("loadRunSnapshot validation", () => {
  const FETCHED_AT_LOCAL = "2026-12-04T23:30:00+07:00";

  const INVALID: Array<[string, (raw: string) => string]> = [
    ["invalid JSON", () => "not json at all"],
    ["a sha256 mismatch", (raw) => JSON.stringify({ ...validEnvelope(raw, FETCHED_AT), sha256: "0".repeat(64) })],
    ["a missing key", (raw) => {
      const envelope = validEnvelope(raw, FETCHED_AT);
      delete envelope.url;
      return JSON.stringify(envelope);
    }],
    ["an extra key", (raw) => JSON.stringify({ ...validEnvelope(raw, FETCHED_AT), note: "extra" })],
    ["a non-UTC fetched_at", (raw) => JSON.stringify(validEnvelope(raw, FETCHED_AT_LOCAL))],
    ["a raw_body with a malformed envelope", (raw) => JSON.stringify(validEnvelope("not json", FETCHED_AT))],
    ["a raw_body that is not a list", (raw) => JSON.stringify(validEnvelope(JSON.stringify({ object: "models", data: [] }), FETCHED_AT))],
  ];

  for (const [label, makeContent] of INVALID) {
    it(`throws GoSnapshotError for ${label}`, async () => {
      const { loadRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
      const dir = makeTempTree();
      try {
        writeFileSync(join(dir, "go-catalog-2026-12-04.json"), makeContent(RAW_FIXTURE));
        let caught: unknown = null;
        try {
          await loadRunSnapshot(dir);
        } catch (error) {
          caught = error;
        }
        expect(caught, `${label} must fail closed`).toBeInstanceOf(GoSnapshotError);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  it("throws GoSnapshotError when two valid snapshot files exist and ignores a notes file", async () => {
    const { writeRunSnapshot, loadRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      await writeRunSnapshot(dir, RAW_FIXTURE, "2026-12-04T10:00:00.000Z");
      const second = join(dir, "go-catalog-2026-12-06.json");
      writeFileSync(second, `${JSON.stringify(validEnvelope(RAW_FIXTURE, "2026-12-06T10:00:00.000Z"), null, 2)}\n`);
      let caught: unknown = null;
      try {
        await loadRunSnapshot(dir);
      } catch (error) {
        caught = error;
      }
      expect(caught, "two snapshot files must fail closed").toBeInstanceOf(GoSnapshotError);
      // A notes file is not a snapshot file.
      const single = makeTempTree();
      try {
        await writeRunSnapshot(single, RAW_FIXTURE, FETCHED_AT);
        writeFileSync(join(single, "go-catalog-notes.txt"), "not a snapshot\n");
        await expect(loadRunSnapshot(single)).resolves.not.toBeNull();
      } finally {
        rmSync(single, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("snapshot file globs (fix round 1)", () => {
  it("throws GoSnapshotError for a run directory with only go-catalog-bad.json", async () => {
    const { loadRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      writeFileSync(join(dir, "go-catalog-bad.json"), "not a snapshot\n");
      let caught: unknown = null;
      let loaded: unknown = "unset";
      try {
        loaded = await loadRunSnapshot(dir);
      } catch (error) {
        caught = error;
      }
      expect(loaded, "a malformed snapshot name must not read as an absent snapshot").not.toBeNull();
      expect(caught, "go-catalog-bad.json must fail closed").toBeInstanceOf(GoSnapshotError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("throws GoSnapshotError for a dated snapshot with a malformed-name sibling", async () => {
    const { writeRunSnapshot, loadRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      await writeRunSnapshot(dir, RAW_FIXTURE, FETCHED_AT);
      writeFileSync(join(dir, "go-catalog-bad.json"), "not a snapshot\n");
      let caught: unknown = null;
      let loaded: unknown = "unset";
      try {
        loaded = await loadRunSnapshot(dir);
      } catch (error) {
        caught = error;
      }
      expect(loaded, "a second candidate snapshot must not load").not.toBeNull();
      expect(caught, "the run holds two candidate snapshot files").toBeInstanceOf(GoSnapshotError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("replaces every go-catalog-*.json file so exactly one remains after a write", async () => {
    const { writeRunSnapshot, loadRunSnapshot } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      writeFileSync(join(dir, "go-catalog-bad.json"), "not a snapshot\n");
      await writeRunSnapshot(dir, RAW_FIXTURE, FETCHED_AT);
      expect(snapshotFiles(dir)).toEqual([expectedFileName(FETCHED_AT)]);
      await expect(loadRunSnapshot(dir)).resolves.not.toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("snapshot date and url validation (fix round 1)", () => {
  const IMPOSSIBLE = "2026-02-30T10:00:00Z";

  it("rejects an impossible calendar timestamp and writes nothing", async () => {
    const { writeRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      let caught: unknown = null;
      try {
        await writeRunSnapshot(dir, RAW_FIXTURE, IMPOSSIBLE);
      } catch (error) {
        caught = error;
      }
      expect(caught, "2026-02-30 is not a calendar date").toBeInstanceOf(GoSnapshotError);
      const files = existsSync(dir) ? snapshotFiles(dir) : [];
      expect(files, "the failed write must leave no snapshot file").toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("throws GoSnapshotError when fetched_at is an impossible calendar date", async () => {
    const { loadRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      const envelope = validEnvelope(RAW_FIXTURE, IMPOSSIBLE);
      writeEnvelopeFile(dir, "go-catalog-2026-03-02.json", envelope);
      let caught: unknown = null;
      try {
        await loadRunSnapshot(dir);
      } catch (error) {
        caught = error;
      }
      expect(caught, "the stored fetched_at must be a calendar date").toBeInstanceOf(GoSnapshotError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("throws GoSnapshotError when the file date does not match the UTC date of fetched_at", async () => {
    const { loadRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      writeEnvelopeFile(dir, "go-catalog-2026-12-05.json", validEnvelope(RAW_FIXTURE, FETCHED_AT));
      let caught: unknown = null;
      try {
        await loadRunSnapshot(dir);
      } catch (error) {
        caught = error;
      }
      expect(caught, "the snapshot file name must hold the UTC date of fetched_at").toBeInstanceOf(GoSnapshotError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const BAD_URLS = ["not-a-url", "https://example.invalid/v1/models"] as const;

  for (const badUrl of BAD_URLS) {
    it(`throws GoSnapshotError when the snapshot url is ${JSON.stringify(badUrl)}`, async () => {
      const { loadRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
      const dir = makeTempTree();
      try {
        const envelope = { ...validEnvelope(RAW_FIXTURE, FETCHED_AT), url: badUrl };
        writeEnvelopeFile(dir, expectedFileName(FETCHED_AT), envelope);
        let caught: unknown = null;
        try {
          await loadRunSnapshot(dir);
        } catch (error) {
          caught = error;
        }
        expect(caught, "the snapshot must come from the public catalog URL").toBeInstanceOf(GoSnapshotError);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});

describe("snapshot entry types (fix round 2)", () => {
  it("writeRunSnapshot throws for a directory with a snapshot name and deletes nothing", async () => {
    const { writeRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      const victim = join(dir, expectedFileName(FETCHED_AT));
      mkdirSync(victim);
      writeFileSync(join(victim, "marker.txt"), "kept\n");
      let caught: unknown = null;
      try {
        await writeRunSnapshot(dir, RAW_FIXTURE, FETCHED_AT);
      } catch (error) {
        caught = error;
      }
      expect(caught, "the writer must not remove a directory that holds a snapshot name").toBeInstanceOf(GoSnapshotError);
      expect(existsSync(join(victim, "marker.txt")), "the directory contents must survive the failed write").toBe(true);
      expect(snapshotRegularFiles(dir), "the failed write must leave no new snapshot file").toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loadRunSnapshot throws GoSnapshotError for a directory with a snapshot name", async () => {
    const { loadRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      const victim = join(dir, expectedFileName(FETCHED_AT));
      mkdirSync(victim);
      writeFileSync(join(victim, "marker.txt"), "kept\n");
      let caught: unknown = null;
      let loaded: unknown = "unset";
      try {
        loaded = await loadRunSnapshot(dir);
      } catch (error) {
        caught = error;
      }
      expect(loaded, "a directory must not read as an absent snapshot").not.toBeNull();
      expect(caught, "a directory with a snapshot name must fail closed").toBeInstanceOf(GoSnapshotError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loadRunSnapshot throws GoSnapshotError for a symlink with a snapshot name", async () => {
    const { loadRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      const target = join(dir, "outside-envelope.json");
      writeFileSync(target, `${JSON.stringify(validEnvelope(RAW_FIXTURE, FETCHED_AT), null, 2)}\n`);
      symlinkSync(target, join(dir, expectedFileName(FETCHED_AT)));
      let caught: unknown = null;
      let loaded: unknown = "unset";
      try {
        loaded = await loadRunSnapshot(dir);
      } catch (error) {
        caught = error;
      }
      expect(loaded, "a symlink must not load as a snapshot file").not.toBeNull();
      expect(caught, "the loader must not follow a symlink with a snapshot name").toBeInstanceOf(GoSnapshotError);
      expect(readFileSync(target, "utf8"), "the symlink target must survive the failed load").toContain("raw_body");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writeRunSnapshot throws for a symlink with a snapshot name and leaves the target untouched", async () => {
    const { writeRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      const target = join(dir, "outside-envelope.json");
      writeFileSync(target, `${JSON.stringify(validEnvelope(RAW_FIXTURE, FETCHED_AT), null, 2)}\n`);
      const link = join(dir, expectedFileName(FETCHED_AT));
      symlinkSync(target, link);
      let caught: unknown = null;
      try {
        await writeRunSnapshot(dir, RAW_FIXTURE, FETCHED_AT);
      } catch (error) {
        caught = error;
      }
      expect(caught, "the writer must not replace a symlink that holds a snapshot name").toBeInstanceOf(GoSnapshotError);
      expect(lstatSync(link).isSymbolicLink(), "the symlink must survive the failed write").toBe(true);
      expect(readFileSync(target, "utf8"), "the symlink target must keep its bytes").toContain("raw_body");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("still replaces an existing regular snapshot file and leaves exactly one file", async () => {
    const { writeRunSnapshot, loadRunSnapshot } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      writeEnvelopeFile(dir, expectedFileName(FETCHED_AT), validEnvelope(RAW_FIXTURE, "2026-12-01T10:00:00.000Z"));
      await writeRunSnapshot(dir, RAW_FIXTURE, FETCHED_AT);
      expect(snapshotFiles(dir)).toEqual([expectedFileName(FETCHED_AT)]);
      const envelope = readEnvelope(dir);
      expect(envelope.fetched_at).toBe(FETCHED_AT);
      await expect(loadRunSnapshot(dir)).resolves.not.toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("snapshot permission failures (fix round 3)", () => {
  // A mode of 0o400 keeps directory read permission, so readdirSync lists the
  // entries, but drops search permission, so lstatSync of an entry fails with
  // EACCES. The process must not run as root, or chmod has no effect.
  const READ_ONLY_DIR = 0o400;
  const RESTORED_DIR = 0o700;

  function canChmod(): boolean {
    return typeof process.getuid === "function" && process.getuid() !== 0;
  }

  function snapshotBytes(dir: string): string {
    return readFileSync(join(dir, expectedFileName(FETCHED_AT)), "utf8");
  }

  it("loadRunSnapshot converts an lstat failure into GoSnapshotError", async () => {
    if (!canChmod()) return;
    const { loadRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      writeEnvelopeFile(dir, expectedFileName(FETCHED_AT), validEnvelope(RAW_FIXTURE, FETCHED_AT));
      chmodSync(dir, READ_ONLY_DIR);
      let caught: unknown = null;
      let loaded: unknown = "unset";
      try {
        loaded = await loadRunSnapshot(dir);
      } catch (error) {
        caught = error;
      }
      expect(loaded, "an unreadable snapshot directory must not read as absent").not.toBeNull();
      expect(caught, "a native EACCES must not escape the loader").toBeInstanceOf(GoSnapshotError);
    } finally {
      chmodSync(dir, RESTORED_DIR);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writeRunSnapshot converts an lstat failure into GoSnapshotError and writes nothing", async () => {
    if (!canChmod()) return;
    const { writeRunSnapshot, GoSnapshotError } = await loadSnapshotModule();
    const dir = makeTempTree();
    try {
      writeEnvelopeFile(dir, expectedFileName(FETCHED_AT), validEnvelope(RAW_FIXTURE, FETCHED_AT));
      const before = snapshotBytes(dir);
      chmodSync(dir, READ_ONLY_DIR);
      let caught: unknown = null;
      try {
        await writeRunSnapshot(dir, RAW_FIXTURE, FETCHED_AT);
      } catch (error) {
        caught = error;
      }
      expect(caught, "a native EACCES must not escape the writer").toBeInstanceOf(GoSnapshotError);
      chmodSync(dir, RESTORED_DIR);
      expect(readdirSync(dir).filter((name) => !name.startsWith(".")), "the failed write must delete nothing").toEqual([
        expectedFileName(FETCHED_AT),
      ]);
      expect(snapshotBytes(dir), "the stored snapshot must keep its bytes").toBe(before);
    } finally {
      chmodSync(dir, RESTORED_DIR);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
