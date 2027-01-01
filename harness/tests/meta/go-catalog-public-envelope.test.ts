import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { GoSnapshotError, loadRunSnapshot, readPublicCatalogFile } from "../../go-catalog";
import { GO_CATALOG_URL } from "../../go-cost";
import { RUN_CATALOG_BODY } from "./go-catalog-fixtures";

const H = resolve(import.meta.dirname, "../..");
const DATE = "2026-12-04T10:00:00.000Z";
const SNAPSHOT = "go-catalog-2026-12-04.json";
const TSX = join(H, "node_modules", ".bin", "tsx");

type Envelope = Record<string, unknown>;

function sha(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

function baseEnvelope(): Envelope {
  return {
    url: GO_CATALOG_URL,
    fetched_at: DATE,
    sha256: sha(RUN_CATALOG_BODY),
    raw_body: RUN_CATALOG_BODY,
  };
}

function without(key: string): Envelope {
  const value = baseEnvelope();
  delete value[key];
  return value;
}

const BAD_ENVELOPES: Array<[string, Envelope]> = [
  ["a missing url", without("url")],
  ["a missing fetched_at", without("fetched_at")],
  ["a missing sha256", without("sha256")],
  ["a missing raw_body", without("raw_body")],
  ["an extra key", { ...baseEnvelope(), note: "extra" }],
  ["a non-canonical url", { ...baseEnvelope(), url: "https://example.invalid/v1/models" }],
  ["an http catalog url", { ...baseEnvelope(), url: GO_CATALOG_URL.replace("https:", "http:") }],
  ["a non-string url", { ...baseEnvelope(), url: null }],
  ["a UTC-offset fetched_at", { ...baseEnvelope(), fetched_at: "2026-12-04T23:30:00+07:00" }],
  ["an impossible calendar fetched_at", { ...baseEnvelope(), fetched_at: "2026-02-30T10:00:00.000Z" }],
  ["a fetched_at without a zone", { ...baseEnvelope(), fetched_at: "2026-12-04T10:00:00" }],
  ["a non-string fetched_at", { ...baseEnvelope(), fetched_at: 0 }],
  ["a sha256 mismatch", { ...baseEnvelope(), sha256: "0".repeat(64) }],
  ["an uppercase sha256", { ...baseEnvelope(), sha256: sha(RUN_CATALOG_BODY).toUpperCase() }],
  ["a non-string sha256", { ...baseEnvelope(), sha256: 0 }],
  ["a non-string raw_body", { ...baseEnvelope(), raw_body: JSON.parse(RUN_CATALOG_BODY) }],
];

const PICK_BAD_ENVELOPES: Array<[string, Envelope]> = [
  ["a missing url key", without("url")],
  ["an extra key", { ...baseEnvelope(), note: "extra" }],
  ["a non-canonical url", { ...baseEnvelope(), url: "https://example.invalid/v1/models" }],
  ["an invalid fetched_at timestamp", { ...baseEnvelope(), fetched_at: "2026-12-04T23:30:00+07:00" }],
];

function withTempDir<T>(prefix: string, run: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("public catalog envelope validation", () => {
  it("reads a valid envelope and returns its live and priced models", () => {
    withTempDir("go-env-valid-", (dir) => {
      const path = join(dir, "public-catalog.json");
      writeFileSync(path, JSON.stringify(baseEnvelope()));
      const result = readPublicCatalogFile(path, { quiet: true });
      expect(result.live).toContain("deepseek-v4.1-flash");
      expect(Object.hasOwn(result.catalog.models, "deepseek-v4.1-flash")).toBe(true);
    });
  });

  it("loads a valid snapshot envelope", async () => {
    const dir = mkdtempSync(join(tmpdir(), "go-env-snapshot-"));
    try {
      writeFileSync(join(dir, SNAPSHOT), JSON.stringify(baseEnvelope()));
      const snapshot = await loadRunSnapshot(dir);
      expect(snapshot, "the loader accepts the valid envelope").not.toBeNull();
      expect(snapshot?.sha256).toBe(sha(RUN_CATALOG_BODY));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(BAD_ENVELOPES)("rejects a cached report with %s", (_label, value) => {
    withTempDir("go-env-report-", (dir) => {
      const path = join(dir, "public-catalog.json");
      writeFileSync(path, JSON.stringify(value));
      expect(() => readPublicCatalogFile(path, { quiet: true })).toThrow();
    });
  });

  it.each(BAD_ENVELOPES)("rejects a run snapshot with %s", async (_label, value) => {
    const dir = mkdtempSync(join(tmpdir(), "go-env-loader-"));
    try {
      writeFileSync(join(dir, SNAPSHOT), JSON.stringify(value));
      let caught: unknown = null;
      try {
        await loadRunSnapshot(dir);
      } catch (error) {
        caught = error;
      }
      expect(caught, "the loader rejects the same envelope form").toBeInstanceOf(GoSnapshotError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(PICK_BAD_ENVELOPES)("daily-pick exits 2 for a cached report with %s", (_label, value) => {
    withTempDir("go-env-pick-", (dir) => {
      const catalog = join(dir, "public-catalog.json");
      const served = join(dir, "served.txt");
      const runs = join(dir, "runs");
      const days = join(dir, "daily");
      mkdirSync(runs, { recursive: true });
      mkdirSync(days, { recursive: true });
      writeFileSync(catalog, JSON.stringify(value));
      writeFileSync(served, "opencode-go/deepseek-v4.1-flash\n");
      const result = spawnSync(TSX, [
        join(H, "daily-pick.ts"),
        "--public-catalog", catalog,
        "--served", served,
        "--date", "2026-12-04",
        "--runs-root", runs,
        "--pricing", join(H, "go-pricing.json"),
        "--day-dir", days,
      ], {
        cwd: H,
        encoding: "utf8",
        timeout: 60_000,
        maxBuffer: 4 * 1024 * 1024,
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          HOME: dir,
          LANG: "C.UTF-8",
          TMPDIR: process.env.TMPDIR ?? "/tmp",
        },
      });
      expect(result.status, `exit ${result.status}: ${result.stderr}`).toBe(2);
      expect(result.stdout, "a fault writes no selection").toBe("");
      expect(result.stderr).toMatch(/^daily-pick: [^\n]+\n$/);
    });
  });
});
