import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Shared fixtures and helpers for the Phase 4 preflight tests
 * (go_catalog_20261203, test-strategy section 5 and 10).
 *
 * The fetch stub preload (`fetch-stub.mjs`) is loaded through
 * `NODE_OPTIONS=--import` in every spawned process. It reads
 * `GO_TEST_FETCH_MODE` (`ok`, `status:<n>`, `network`, `hang`) and
 * `GO_TEST_FETCH_BODY`, and appends one line per call to
 * `GO_TEST_FETCH_LOG`: the URL and whether an `authorization` header was
 * sent. A URL other than the catalog URL throws. The helper scrubs
 * `GO_TEST_*`, `NODE_OPTIONS`, `BENCH_TRACK`, and `BENCH_PRICING_PATH` from
 * inherited environments (anti-pattern A11): every spawn starts from a fresh
 * env object, never from `process.env`.
 */

export const FIXTURE_DIR = resolve(import.meta.dirname, "../meta/fixtures/go-catalog");
export const FETCH_STUB = join(FIXTURE_DIR, "fetch-stub.mjs");
export const RUN_CATALOG = join(FIXTURE_DIR, "run-catalog.json");
export const SERVED_FILE = join(FIXTURE_DIR, "go-served-week.txt");
export const DAILY_CATALOG = join(FIXTURE_DIR, "daily-catalog.json");
export const ENDPOINT_FIXTURE = join(FIXTURE_DIR, "endpoint-2026-12-04.json");

export const RUN_CATALOG_BODY = readFileSync(RUN_CATALOG, "utf8");
export const DAILY_CATALOG_BODY = readFileSync(DAILY_CATALOG, "utf8");

/**
 * The seam environment for run.sh-driving tests. The old run.sh ignores
 * these variables, so the drivers stay green before Green. The seam is a
 * path, never a skip switch: removing `BENCH_GO_SERVED_FILE` makes the
 * preflight fall back to its default served-file path.
 */
export function goPreflightEnv(opts: {
  fetchLog: string;
  fetchMode?: string;
  fetchBody?: string;
  servedFile?: string;
}): Record<string, string> {
  return {
    NODE_OPTIONS: `--import ${FETCH_STUB}`,
    GO_TEST_FETCH_MODE: opts.fetchMode ?? "ok",
    GO_TEST_FETCH_BODY: opts.fetchBody ?? RUN_CATALOG_BODY,
    GO_TEST_FETCH_LOG: opts.fetchLog,
    BENCH_GO_SERVED_FILE: opts.servedFile ?? SERVED_FILE,
  };
}

/** A fresh spawn environment that carries no inherited seam or track value. */
export function cliEnv(opts: {
  home: string;
  fetchMode?: string;
  fetchBody?: string;
  fetchLog?: string;
  servedFile?: string;
  extra?: Record<string, string>;
}): Record<string, string> {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: opts.home,
    LANG: "C.UTF-8",
    TMPDIR: process.env.TMPDIR ?? "/tmp",
  };
  if (opts.fetchMode !== undefined || opts.fetchBody !== undefined || opts.fetchLog !== undefined) {
    env.NODE_OPTIONS = `--import ${FETCH_STUB}`;
    env.GO_TEST_FETCH_MODE = opts.fetchMode ?? "ok";
    env.GO_TEST_FETCH_BODY = opts.fetchBody ?? RUN_CATALOG_BODY;
    if (opts.fetchLog !== undefined) env.GO_TEST_FETCH_LOG = opts.fetchLog;
  }
  if (opts.servedFile !== undefined) env.BENCH_GO_SERVED_FILE = opts.servedFile;
  Object.assign(env, opts.extra ?? {});
  return env;
}

/** One line per stubbed fetch call: `<url>\tauth=<true|false>`. */
export function readFetchLog(path: string): Array<{ url: string; auth: boolean }> {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const [url, authField] = line.split("\t");
      return { url, auth: authField === "auth=true" };
    });
}

/** Writes a file under a temp tree, creating the parent directories. */
export function writeTempFile(base: string, relative: string, content: string): string {
  const path = join(base, relative);
  mkdirSync(resolve(path, ".."), { recursive: true });
  writeFileSync(path, content);
  return path;
}
