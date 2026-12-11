import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cliEnv, goPreflightEnv, readFetchLog, RUN_CATALOG_BODY } from "./go-catalog-fixtures";
import { prepareOpencodeRun } from "./opencode-run-fixtures";
import { loadRunSnapshot } from "../../go-catalog";

const H = resolve(import.meta.dirname, "../..");
const TSX = join(H, "node_modules/.bin/tsx");
const URL = "https://opencode.ai/inference/go/v1/models";
const DATE = "2026-12-04";
const TS = `${DATE}T10:00:00.000Z`;
const SCORE_MODEL = "deepseek-v4.1-flash";
const ZERO = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const roots: string[] = [];

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "go-phase4b-"));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function sha(body: string): string {
  return createHash("sha256").update(body, "utf8").digest("hex");
}

function envelope(body: string, timestamp = TS) {
  return { url: URL, fetched_at: timestamp, sha256: sha(body), raw_body: body };
}

function json(path: string, value: unknown): string {
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
  return path;
}

function row(id: string, input: unknown, output: unknown = { price: 1 }, type = "chat") {
  return { id, type, cost: { text: { input, output } } };
}

function body(rows: unknown[]): string {
  return JSON.stringify({ object: "list", data: rows });
}

function policy(rpm: number, order = 1) {
  return { name: "fixture", api: "openai-completions", high_usage: true, batch: true,
    page_order: order, requests_per_month: rpm, rates: ZERO, monthly_usage_usd: null };
}

function snapNames(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((name) => /^go-catalog-.*\.json$/.test(name)) : [];
}

function fixture(raw: string, servedText: string, models: Record<string, unknown>, aliases: Record<string, string> = {}) {
  const root = temp();
  const runs = join(root, "runs");
  const days = join(root, "days");
  mkdirSync(runs);
  mkdirSync(days);
  const pricing = json(join(root, "pricing.json"), {
    schema: 1, provider: "opencode-go", source: "fixture", retrieved: DATE,
    pick_min_requests_per_month: 10000, deepseek_rate: "off-peak", aliases, models,
  });
  const catalog = json(join(root, "public.json"), envelope(raw));
  const served = join(root, "served.txt");
  writeFileSync(served, servedText);
  const fetchLog = join(root, "fetch.log");
  return { root, raw, runs, days, pricing, catalog, served, fetchLog };
}

type Fixture = ReturnType<typeof fixture>;

function cli(f: Fixture, script: string, args: string[]) {
  const r = spawnSync(TSX, [join(H, script), ...args], {
    cwd: H, encoding: "utf8", timeout: 60_000, maxBuffer: 4 * 1024 * 1024,
    env: cliEnv({ home: f.root, fetchBody: f.raw, fetchLog: f.fetchLog }),
  });
  expect(r.error).toBeUndefined();
  return r;
}

function pick(f: Fixture, args: string[] = [], expectedExit = 0) {
  const result = cli(f, "daily-pick.ts", [
    "--date", DATE, "--public-catalog", f.catalog, "--served", f.served,
    "--pricing", f.pricing, "--runs-root", f.runs, "--day-dir", f.days, ...args,
  ]);
  expect(result.status, result.stderr).toBe(expectedExit);
  expect(readFetchLog(f.fetchLog)).toEqual([]);
  return { result, output: JSON.parse(result.stdout) };
}

const MATRIX_BODY = body([
  row("paid-unserved", { price: 1 }),
  row("alias-target", { price: 1 }),
  row("unpriced-z", { price: null }),
  row("paid-ok", { price: 1 }),
  row("free-ok", { price: 0 }, { price: 0 }),
  row("unpriced-a", { price: 1, cache: null }),
  row("unpriced-b", { price: 1, overrides: null }),
  row("substring", { price: 1 }),
  row("tableless-free", { price: 0 }, { price: 0 }),
  row("tableless-unpriced", { price: null }),
  row("non-chat", { price: 1 }, { price: 1 }, "decision"),
  row("unknown-type", { price: 1 }, { price: 1 }, "other"),
]);
const MATRIX_SERVED = [
  "opencode-go/unpriced-z", "opencode-go/free-ok", "opencode-go/paid-ok",
  " opencode-go/paid-ok ", "opencode-go/unpriced-a", "opencode-go/unpriced-b",
  "opencode-go/substring-extra", "other/paid-unserved", "opencode-go/alias-name",
  "opencode-go/tableless-unpriced", "opencode-go/tableless-free",
  "opencode-go/non-chat", "opencode-go/unknown-type", "",
].join("\r\n");

function matrix() {
  return fixture(MATRIX_BODY, MATRIX_SERVED, {
    "paid-ok": policy(80000),
    "paid-unserved": policy(90000),
    "alias-target": policy(90000),
    "substring": policy(90000),
    "free-ok": policy(50000),
    "unpriced-a": policy(50000),
    "unpriced-b": policy(50000),
    "unpriced-z": policy(50000),
    "legacy-only": policy(90000),
  }, { "alias-name": "alias-target" });
}

const EXPECTED_ORDER = [
  ["paid-ok", 80000], ["free-ok", 50000], ["unpriced-a", 50000],
  ["unpriced-b", 50000], ["unpriced-z", 50000], ["tableless-free", 0], ["tableless-unpriced", 0],
].map(([model, requests_per_month]) => ({ model, requests_per_month, last_test: null }));

describe("Phase 4b amended FR-5 selector and preflight", () => {
  it("uses exact served membership and keeps unpriced rows in the ordered candidate set", () => {
    const f = matrix();
    const { result, output } = pick(f);
    expect(output).toEqual({
      schema: 1, date: DATE, week: "2026w49", model: "paid-ok", reason: "untested", last_test: null,
      counts: { live: 10, candidates: 7, eligible: 7, untested: 7 },
      excluded: {
        gone: ["legacy-only"], unpriced: ["tableless-unpriced", "unpriced-a", "unpriced-b", "unpriced-z"],
        unservable: ["alias-target", "paid-unserved", "substring"], this_week: [],
      },
      order: EXPECTED_ORDER,
    });
    expect(result.stderr).toBe(`DAILY_PICK date=${DATE} model=paid-ok reason=untested last_test=none candidates=7 eligible=7 untested=7\n`);
    expect(readdirSync(f.runs)).toEqual([]);
    expect(readdirSync(f.days)).toEqual([]);
  }, 120_000);

  it("uses byte order for tied tableless candidates, including unpriced rows", () => {
    const f = matrix();
    const { output } = pick(f, ["--exclude", "paid-ok,free-ok,unpriced-b,unpriced-z,unpriced-a"]);
    expect(output.order).toEqual(EXPECTED_ORDER.slice(5));
    expect(output.model).toBe("tableless-free");
    const final = pick(f, ["--exclude", "paid-ok,free-ok,unpriced-a,unpriced-b,unpriced-z,tableless-free"]);
    expect(final.output.order).toEqual(EXPECTED_ORDER.slice(6));
    expect(final.output.model).toBe("tableless-unpriced");
    expect(final.output.counts).toEqual({ live: 10, candidates: 7, eligible: 1, untested: 1 });
  }, 120_000);

  it.each([
    ["paid-ok", true], ["opencode-go/tableless-free", true],
    ["unpriced-a", false], ["unpriced-b", false], ["unpriced-z", false],
    ["tableless-unpriced", false], ["paid-unserved", false], ["substring", false],
    ["alias-target", false], ["alias-name", false], ["non-chat", false],
  ] as const)("preflight checks the request %s against the same two lists", async (model, runnable) => {
    const f = matrix();
    const out = join(f.root, "artifacts");
    const result = cli(f, "go-catalog.ts", ["preflight", "--model", model, "--run-dir", out, "--served-file", f.served]);
    expect(readFetchLog(f.fetchLog)).toEqual([{ url: URL, auth: false }]);
    expect(result.status, result.stderr).toBe(runnable ? 0 : 2);
    if (runnable) {
      expect(snapNames(out)).toHaveLength(1);
      const stored = JSON.parse(readFileSync(join(out, snapNames(out)[0]), "utf8"));
      expect(stored.raw_body).toBe(MATRIX_BODY);
      expect(stored.sha256).toBe(sha(MATRIX_BODY));
      expect(await loadRunSnapshot(out)).toMatchObject({ source: "snapshot", sha256: sha(MATRIX_BODY) });
    } else {
      expect(result.stderr.split("\n").filter((line) => line.startsWith("GO_RUN_PREFLIGHT_ERROR: "))).toHaveLength(1);
      expect(existsSync(out)).toBe(false);
    }
  }, 120_000);

  it("rejects the unpriced served pick in the real runner before a Podman call or snapshot write", () => {
    const f = prepareOpencodeRun("b", { model: "beam-free" });
    try {
      const raw = body([row("beam-free", { price: null })]);
      const served = join(f.temp, "served.txt");
      writeFileSync(served, "opencode-go/beam-free\n");
      const fetchLog = join(f.temp, "unpriced-fetch.log");
      const home = join(f.temp, "private-host");
      mkdirSync(home);
      Object.assign(f.env, goPreflightEnv({ fetchLog, fetchBody: raw, servedFile: served }), {
        BENCH_OPENCODE_HOME: home,
      });
      // A regression can call only the recorder, never a real container.
      json(f.podmanControl, { mode: "success" });
      const result = f.execute();
      expect(result.status, result.stderr).toBe(2);
      expect(readFetchLog(fetchLog)).toEqual([{ url: URL, auth: false }]);
      expect(result.stderr.split("\n").some((line) => line.startsWith("GO_RUN_PREFLIGHT_ERROR: "))).toBe(true);
      expect(snapNames(f.out)).toEqual([]);
      expect(existsSync(join(f.temp, "podman-calls.jsonl"))).toBe(false);
      expect(existsSync(join(f.temp, "podman-started"))).toBe(false);
    } finally {
      f.cleanup();
    }
  }, 180_000);
});

describe("Phase 4b real batch dry-run", () => {
  it.each([true, false])("FORCE=1 filters the whole matrix offline (public file exists: %s)", (present) => {
    const f = matrix();
    if (!present) rmSync(f.catalog);
    const home = join(f.root, "private-host");
    mkdirSync(home);
    const marker = join(f.runs, "prior-score.json");
    writeFileSync(marker, "prior score bytes\n");
    const before = readFileSync(f.pricing);
    const r = spawnSync("bash", [join(H, "batch.sh"), "--dry-run"], {
      cwd: H, encoding: "utf8", timeout: 60_000,
      env: cliEnv({ home: f.root, fetchBody: f.raw, fetchLog: f.fetchLog, extra: {
        _BENCH_ENV_LOADED: "1", BENCH_OPENCODE_HOME: home, BENCH_TRACK: "build",
        BENCH_RUNS_ROOT: f.runs, BENCH_PRICING_PATH: f.pricing,
        BENCH_GO_PUBLIC_CATALOG: f.catalog, BENCH_GO_SERVED_FILE: f.served,
        FORCE: "1", WEEK: "2026w49", ARMS: "a b", REPS: "2",
      } }),
    });
    expect(r.error).toBeUndefined();
    expect(r.status, r.stderr).toBe(0);
    const planned = r.stdout.split("\n").filter((line) => /^\[\d+\/\d+\] DRY-RUN START /.test(line))
      .map((line) => line.split(" -> ")[1]);
    expect(planned).toEqual(present ? [
      "a-paid-ok-2026w49-r1", "a-free-ok-2026w49-r1",
      "b-paid-ok-2026w49-r1", "b-free-ok-2026w49-r1",
      "a-paid-ok-2026w49-r2", "a-free-ok-2026w49-r2",
      "b-paid-ok-2026w49-r2", "b-free-ok-2026w49-r2",
    ] : []);
    const skipped = r.stderr.split("\n").filter((line) => line.startsWith("go-catalog: skipping non-runnable model="))
      .map((line) => /^go-catalog: skipping non-runnable model=(\S+) reason=.+$/.exec(line)?.[1]).sort();
    expect(skipped).toEqual(present
      ? ["alias-target", "legacy-only", "paid-unserved", "substring", "unpriced-a", "unpriced-b", "unpriced-z"]
      : ["alias-target", "free-ok", "legacy-only", "paid-ok", "paid-unserved", "substring", "unpriced-a", "unpriced-b", "unpriced-z"]);
    expect(readFetchLog(f.fetchLog)).toEqual([]);
    expect(readdirSync(f.runs)).toEqual(["prior-score.json"]);
    expect(readFileSync(marker, "utf8")).toBe("prior score bytes\n");
    expect(readFileSync(f.pricing)).toEqual(before);
  }, 120_000);
});

describe("Phase 4b free-model refill", () => {
  it.each([0, 0.01])("a public tier with input price %s controls the free retest", (tierPrice) => {
    const when = { context: { gt: 100000 } };
    const f = fixture(body([
      row("oldest", { price: 0, overrides: [{ when, price: tierPrice }] },
        { price: 0, overrides: [{ when, price: 0 }] }),
      row("next", { price: 0 }, { price: 0 }),
    ]), "opencode-go/oldest\nopencode-go/next\n", { oldest: policy(10), next: policy(10) });
    const board = json(join(f.root, "board.json"), { models: [
      { id: "oldest", provider_model: "opencode-go/oldest", repeats: { runs: ["a-oldest-2026w40-r1"] } },
      { id: "next", provider_model: "opencode-go/next", repeats: { runs: ["a-next-2026w41-r1"] } },
    ] });
    const { output } = pick(f, ["--board", board]);
    expect(output.order).toEqual([]);
    expect(output.counts).toEqual({ live: 2, candidates: 0, eligible: 0, untested: 0 });
    expect(output.reason).toBe("retest");
    expect(output.model).toBe(tierPrice === 0 ? "oldest" : "next");
    expect(output.route).toBe(tierPrice === 0 ? "opencode-go/oldest" : "opencode-go/next");
    expect(output.last_test).toBe(tierPrice === 0 ? "2026-10-04" : "2026-10-11");
  }, 120_000);
});

// Check the real recost CLI and the full exporter in a fresh tree. The
// expected verdict comes from the fixture, not from either implementation.
function withNote(field: string): string {
  return RUN_CATALOG_BODY.trimEnd().slice(0, -1) + "," + field + "}";
}

const UNICODE_BODY = withNote('"note":["🎵","中文","é","\\\\udfff"]');
const OTHER_BAD_PRICE = body([
  row(SCORE_MODEL, { price: 0.15 }, { price: 0.6 }),
  row("other-bad-price", { price: null }),
]);
const REPEATED_TYPE_BODY = body([
  row(SCORE_MODEL, { price: 0.15 }, { price: 0.6 }),
  row(SCORE_MODEL, { price: 0.15 }, { price: 0.6 }, "embedding"),
]);

function exportPricing(root: string): { source: string; retrieved: string } {
  const harness = join(root, "harness");
  mkdirSync(join(harness, "tests"), { recursive: true });
  mkdirSync(join(root, "docs", "assets", "data"), { recursive: true });
  copyFileSync(join(H, "export-site-data.py"), join(harness, "export-site-data.py"));
  copyFileSync(join(H, "go-pricing.json"), join(harness, "go-pricing.json"));
  copyFileSync(join(H, "tests", "criteria.ts"), join(harness, "tests", "criteria.ts"));
  const result = spawnSync("python3", ["-I", join(harness, "export-site-data.py")], {
    cwd: root, env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: root },
    encoding: "utf8", timeout: 60_000, maxBuffer: 4 * 1024 * 1024,
  });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(readFileSync(join(root, "docs", "assets", "data", "benchmark.json"), "utf8")).pricing;
}

const FROZEN = JSON.parse(readFileSync(join(H, "go-pricing.json"), "utf8"));
const LEAP_TS = "2024-02-29T23:59:59.12345678901234Z";
const PARITY_CASES = [
  { label: "real supplementary Unicode and a literal backslash escape", valid: true, value: envelope(UNICODE_BODY) },
  { label: "leap day and long fractional seconds", valid: true, value: envelope(RUN_CATALOG_BODY, LEAP_TS), day: "2024-02-29" },
  { label: "unrelated invalid price", valid: true, value: envelope(OTHER_BAD_PRICE) },
  { label: "duplicate id across chat and embedding", valid: false, value: envelope(REPEATED_TYPE_BODY) },
  { label: "nested negative Infinity constant", valid: false, value: envelope(withNote('"note":{"value":-Infinity}')) },
  { label: "nested NaN constant", valid: false, value: envelope(withNote('"note":[0,NaN]')) },
  { label: "lone low surrogate in raw text", valid: false, value: envelope(withNote(`"note":"${String.fromCharCode(0xdfff)}"`)) },
  { label: "timestamp with a UTC offset", valid: false, value: envelope(RUN_CATALOG_BODY, `${DATE}T10:00:00+00:00`) },
  { label: "timestamp at hour 24", valid: false, value: envelope(RUN_CATALOG_BODY, `${DATE}T24:00:00Z`) },
  { label: "empty fractional seconds", valid: false, value: envelope(RUN_CATALOG_BODY, `${DATE}T10:00:00.Z`) },
  { label: "uppercase digest", valid: false, value: { ...envelope(RUN_CATALOG_BODY), sha256: sha(RUN_CATALOG_BODY).toUpperCase() } },
  { label: "missing URL", valid: false, value: { ...envelope(RUN_CATALOG_BODY), url: undefined } },
  { label: "raw_body as a JSON object", valid: false, value: { ...envelope(RUN_CATALOG_BODY), raw_body: JSON.parse(RUN_CATALOG_BODY) } },
];

describe("Phase 4b snapshot and publication parity", () => {
  it.each(PARITY_CASES)("recost and export agree for $label", ({ valid, value, day }) => {
    const root = temp();
    const artifacts = join(root, "runs", "probe", "artifacts");
    mkdirSync(artifacts, { recursive: true });
    json(join(artifacts, `go-catalog-${day ?? DATE}.json`), value);
    const score = json(join(artifacts, "score.json"), {
      model: `opencode-go/${SCORE_MODEL}`, usage: { input: 100000 },
      go: { usd: 9, pricing_sha256: "prior" },
    });
    const prior = readFileSync(score);
    const result = spawnSync(TSX, [join(H, "go-catalog.ts"), "recost-score", score], {
      cwd: H, encoding: "utf8", timeout: 60_000,
      env: cliEnv({ home: root, fetchMode: "status:404", fetchLog: join(root, "fetch.log") }),
    });
    expect(result.error).toBeUndefined();
    expect(readFetchLog(join(root, "fetch.log"))).toEqual([]);
    expect(result.status, result.stderr).toBe(valid ? 0 : 4);
    const published = exportPricing(root);
    if (valid) {
      expect(JSON.parse(readFileSync(score, "utf8")).go).toMatchObject({
        model_id: SCORE_MODEL, usd: 0.015, pricing_sha256: value.sha256, unmapped: false,
      });
      expect(published.source).toBe(URL);
      expect(published.retrieved).toBe(value.fetched_at);
    } else {
      expect(result.stderr).toMatch(/^GO_SNAPSHOT_ERROR: /m);
      expect(readFileSync(score)).toEqual(prior);
      expect(published.source).toBe(FROZEN.source);
      expect(published.retrieved).toBe(FROZEN.retrieved);
    }
  }, 120_000);
});
