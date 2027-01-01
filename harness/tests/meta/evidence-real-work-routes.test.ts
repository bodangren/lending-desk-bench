/**
 * Red tests for FR-4 and FR-5: the exporter reads the new real-work route
 * tables (`producer_routes` and `checker_routes`).
 *
 * The exporter runs as a child process on fixture copies only. No case reads
 * a live file, the network, or a model. Every case names one check and prints
 * one `=== name ===` line.
 *
 * The fixtures hold the three real source shapes of 2026-12-10: sonnet with
 * the routes `#high` and `#xhigh`, gpt-6-luna with `#high` and `#medium`, and
 * deepseek-flash with `#high` and `#low`. The source rows hold the real
 * totals: sonnet 74 tasks, 17 accepted, 213 runs, 144 pass, 2 fail;
 * gpt-6-luna 32 tasks, 13 accepted, 146 runs, 72 pass, 15 fail;
 * deepseek-flash 31 tasks, 9 accepted, 260 runs, 90 pass, 5 fail. The values
 * split across the two efforts so every row holds `accepted <= known <= tasks`.
 *
 * The legacy case holds a real-work document with no `producer_routes` table.
 * It must keep today's rows, including the reason `routes of mixed effort`.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const HARNESS = resolve(ROOT, "harness");
const FIX = resolve(HARNESS, "tests/meta/fixtures/evidence");
const EXPORTER = resolve(HARNESS, "export-evidence.py");

type Json = Record<string, any>;

const EXPECTED: Json = JSON.parse(readFileSync(join(FIX, "expected.json"), "utf8"));

let FAILED = 0;
let PASS_COUNT = 0;
let FAIL_COUNT = 0;
const RESULTS: string[] = [];

function pass(label: string): void {
  PASS_COUNT += 1;
  RESULTS.push(`PASS: ${label}`);
}

function fail(label: string, error: unknown): void {
  FAILED = 1;
  FAIL_COUNT += 1;
  const message = error instanceof Error ? error.message : String(error);
  RESULTS.push(`FAIL: ${label}: ${message}`);
}

async function check(label: string, assertion: () => void): Promise<void> {
  console.log(`=== ${label} ===`);
  try {
    assertion();
    pass(label);
  } catch (error) {
    fail(label, error);
    throw error;
  }
}

function readJson(path: string): Json {
  return JSON.parse(readFileSync(path, "utf8")) as Json;
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** The real-work rows of one published evidence document. */
function realRows(doc: Json): Json[] {
  const rows = Array.isArray(doc?.rows) ? (doc.rows as Json[]) : [];
  return rows.filter((row) => row?.area === "real_work");
}

function rowKey(row: Json): string {
  return String(row?.model?.key ?? "");
}

function rowRoutes(row: Json): string[] {
  return Array.isArray(row?.routes) ? [...(row.routes as string[])].sort() : [];
}

function rowReason(row: Json): string {
  if (typeof row?.not_counted_reason === "string") return row.not_counted_reason;
  if (typeof row?.reason === "string") return row.reason;
  return "";
}

function buildRows(doc: Json): Json[] {
  return realRows(doc).filter((row) => row?.role_type === "build");
}

function oneBuildRow(doc: Json, route: string): Json {
  const found = buildRows(doc).filter((row) => rowRoutes(row).includes(route));
  expect(found.length, `one build row for ${route}, got ${found.length}`).toBe(1);
  return found[0];
}

interface Scratch {
  root: string;
  repo: string;
  home: string;
  outDir: string;
  head: string;
}

const SCRATCHES: Scratch[] = [];

function git(repo: string, args: string[]): string {
  const res = spawnSync("git", args, {
    cwd: repo,
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      LANG: "C.UTF-8",
      HOME: join(dirname(repo), "home"),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: join(dirname(repo), "home", ".gitconfig"),
      GIT_CONFIG_SYSTEM: join(dirname(repo), "home", ".gitconfig-system"),
    },
    encoding: "utf8",
  });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr} ${res.stdout}`);
  return String(res.stdout).trim();
}

/** Build a clean scratch repo with the fixture copies at the default paths. */
function makeScratch(realWork: Json | null): Scratch {
  const root = mkdtempSync(join(tmpdir(), "bench-evidence-routes-"));
  const repo = join(root, "repo");
  const home = join(root, "home");
  const outDir = join(root, "out");
  mkdirSync(join(repo, "docs/assets/data"), { recursive: true });
  mkdirSync(join(repo, "harness/model-guide"), { recursive: true });
  mkdirSync(join(home, ".config/ra-quota"), { recursive: true });
  mkdirSync(outDir, { recursive: true });

  cpSync(EXPORTER, join(repo, "harness/export-evidence.py"));
  const revisionsTs = resolve(HARNESS, "revisions.ts");
  if (existsSync(revisionsTs)) cpSync(revisionsTs, join(repo, "harness/revisions.ts"));
  const fixtureRuns = join(FIX, "runs");
  if (existsSync(fixtureRuns)) cpSync(fixtureRuns, join(repo, "runs"), { recursive: true });
  try {
    symlinkSync(resolve(HARNESS, "node_modules"), join(repo, "harness/node_modules"), "dir");
  } catch {
    // A link failure only affects the run_check differential cases.
  }

  const defaults: Record<string, string> = {
    "docs/assets/data/benchmark.json": join(FIX, "benchmark.json"),
    "docs/assets/data/tracks.json": join(FIX, "tracks.json"),
    "docs/assets/data/review.json": join(FIX, "review.json"),
    "docs/assets/data/real-work.json": join(FIX, "real-work.json"),
    "harness/model-guide/routes.json": join(FIX, "model-guide-routes.json"),
  };
  for (const [rel, src] of Object.entries(defaults)) cpSync(src, join(repo, rel));
  if (realWork !== null) writeJson(join(repo, "docs/assets/data/real-work.json"), realWork);
  cpSync(join(FIX, "routes.json"), join(home, ".config/ra-quota/routes.json"));

  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "red@example.invalid"]);
  git(repo, ["config", "user.name", "Red Fixture"]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "fixture inputs"]);
  const head = git(repo, ["rev-parse", "HEAD"]);
  const scratch: Scratch = { root, repo, home, outDir, head };
  SCRATCHES.push(scratch);
  return scratch;
}

afterAll(() => {
  for (const result of RESULTS) console.log(result);
  console.log(`=== Total: ${PASS_COUNT + FAIL_COUNT} checks (PASS=${PASS_COUNT}, FAIL=${FAIL_COUNT}) ===`);
  for (const scratch of SCRATCHES) rmSync(scratch.root, { recursive: true, force: true });
  if (FAILED !== (FAIL_COUNT > 0 ? 1 : 0)) {
    throw new Error("evidence route test counters are inconsistent");
  }
});

/** Child env built from nothing: PATH, LANG, HOME (A11). */
function childEnv(scratch: Scratch): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: scratch.home,
  };
}

/** Run the exporter on the scratch repo and return the child result. */
function runExporterRaw(scratch: Scratch, outName = "evidence.json") {
  const out = join(scratch.outDir, outName);
  const res = spawnSync(
    "python3",
    [
      "harness/export-evidence.py",
      "--out",
      out,
      "--clock",
      String(EXPECTED.clock),
      "--bench-commit",
      scratch.head,
      "--catalog",
      join(FIX, "catalog.json"),
    ],
    { cwd: scratch.repo, env: childEnv(scratch), encoding: "utf8", timeout: 120_000 },
  );
  return { res, out };
}

/** Run the exporter on the scratch repo and return the published document. */
function runExporter(scratch: Scratch, outName = "evidence.json"): Json {
  const { res, out } = runExporterRaw(scratch, outName);
  expect(res.status, `the exporter must exit 0; stdout=${res.stdout} stderr=${res.stderr}`).toBe(0);
  expect(existsSync(out), `the output file must exist`).toBe(true);
  return readJson(out);
}

interface SourceFields {
  route: string;
  model: string;
  variant: string | null;
  roleType: string;
  roles: string[];
  tasks: number;
  accepted: number;
  known?: number;
  runs: number;
  pass: number;
  fail: number;
  error: number;
  noResult: number;
  rate: number | null;
  rateN: number;
  rework: number | null;
  escapes: number;
}

/** One row of the `producer_routes` table (FR-2). */
function producerRoute(fields: SourceFields): Json {
  const row: Json = {
    route: fields.route,
    model: fields.model,
    variant: fields.variant,
    role_type: fields.roleType,
    roles: fields.roles,
    tasks: fields.tasks,
    accepted: fields.accepted,
    runs: fields.runs,
    pass: fields.pass,
    fail: fields.fail,
    error: fields.error,
    no_result: fields.noResult,
    first_round: { value: fields.rate, n: fields.rateN },
    mean_rework: fields.rework,
    escapes: fields.escapes,
  };
  if (fields.known !== undefined) row.known = fields.known;
  return row;
}

/** One row of the `checker_routes` table (FR-2). The gate rate is under
 * `pass_rate`, and the same value is under `first_round`, so the row reads
 * the same for a reader that takes either name. */
function checkerRoute(fields: {
  route: string;
  model: string;
  variant: string | null;
  roleType: string;
  roles: string[];
  runs: number;
  pass: number;
  fail: number;
  error: number;
  noResult: number;
  escapes: number;
  rate: number;
  rateN: number;
}): Json {
  return {
    route: fields.route,
    model: fields.model,
    variant: fields.variant,
    role_type: fields.roleType,
    roles: fields.roles,
    runs: fields.runs,
    pass: fields.pass,
    fail: fields.fail,
    error: fields.error,
    no_result: fields.noResult,
    escapes: fields.escapes,
    pass_rate: { value: fields.rate, n: fields.rateN },
    first_round: { value: fields.rate, n: fields.rateN },
  };
}

/** One row of the legacy `producer` table: one model, many routes. */
function legacyProducer(fields: {
  model: string;
  routes: string[];
  roles: string[];
  tasks: number;
  accepted: number;
  runs: number;
  pass: number;
  fail: number;
  error: number;
  escapes: number;
}): Json {
  return {
    model: fields.model,
    kind: "producer",
    routes: fields.routes,
    roles: fields.roles,
    tasks: fields.tasks,
    accepted: fields.accepted,
    first_round: { value: 0.5, n: fields.accepted },
    mean_rework: 0.5,
    cleanup_share: 0.1,
    tokens_per_accepted: 1000,
    runs: fields.runs,
    pass: fields.pass,
    fail: fields.fail,
    error: fields.error,
    no_result: 0,
    blocking_findings: 0,
    escapes: fields.escapes,
    pass_rate: { value: 0.9, n: fields.pass + fields.fail },
    net_score: 10,
    allowed: true,
    not_for_verdicts: false,
    rank: null,
    rate_count: fields.tasks,
  };
}

/** One row of the legacy `checker` table. */
function legacyChecker(fields: {
  model: string;
  routes: string[];
  roles: string[];
  runs: number;
  pass: number;
  fail: number;
  error: number;
  escapes: number;
}): Json {
  return {
    model: fields.model,
    kind: "gate",
    routes: fields.routes,
    roles: fields.roles,
    runs: fields.runs,
    pass: fields.pass,
    fail: fields.fail,
    error: fields.error,
    no_result: 0,
    blocking_findings: 0,
    escapes: fields.escapes,
    findings: 0,
    findings_per_run: 0,
    pass_rate: { value: 0.9, n: fields.runs },
    net_score: 8,
    allowed: true,
    not_for_verdicts: false,
    rank: null,
    rate_count: fields.runs,
  };
}

/** A real-work document that holds the legacy tables and the new tables. */
function realDoc(producerRoutes: Json[], checkerRoutes: Json[]): Json {
  return {
    schema: "model-guide-real-work/2",
    source: {
      sha256: "0".repeat(64),
      generated_on: "2026-12-10",
      read_date: "2026-12-01",
      export_date: "2026-12-10",
      files: [],
    },
    coverage: { rows: 13, routes: 6, unknown_rows: 0, unknown_share: 0, escapes_total: 3 },
    producer: [
      legacyProducer({
        model: "claude-agent/sonnet",
        routes: ["claude-agent/sonnet#high", "claude-agent/sonnet#xhigh"],
        roles: ["green"],
        tasks: 74,
        accepted: 17,
        runs: 213,
        pass: 144,
        fail: 2,
        error: 2,
        escapes: 1,
      }),
      legacyProducer({
        model: "openai/gpt-6-luna",
        routes: ["openai/gpt-6-luna#high", "openai/gpt-6-luna#medium"],
        roles: ["green"],
        tasks: 32,
        accepted: 13,
        runs: 146,
        pass: 72,
        fail: 15,
        error: 1,
        escapes: 1,
      }),
      legacyProducer({
        model: "deepseek/deepseek-flash",
        routes: ["deepseek/deepseek-flash#high", "deepseek/deepseek-flash#low"],
        roles: ["green"],
        tasks: 31,
        accepted: 9,
        runs: 260,
        pass: 90,
        fail: 5,
        error: 2,
        escapes: 1,
      }),
    ],
    checker: [
      legacyChecker({
        model: "claude-agent/sonnet",
        routes: ["claude-agent/sonnet#high", "claude-agent/sonnet#xhigh"],
        roles: ["acceptance"],
        runs: 12,
        pass: 8,
        fail: 2,
        error: 0,
        escapes: 2,
      }),
      legacyChecker({
        model: "deepseek/deepseek-flash",
        routes: ["deepseek/deepseek-flash#high", "deepseek/deepseek-flash#low"],
        roles: ["record"],
        runs: 6,
        pass: 5,
        fail: 1,
        error: 0,
        escapes: 0,
      }),
    ],
    top: [],
    by_role: {},
    producer_routes: producerRoutes,
    checker_routes: checkerRoutes,
  };
}

/** The six real build rows, split across the two efforts of each model. */
function realProducerRoutes(): Json[] {
  return [
    producerRoute({
      route: "claude-agent/sonnet#high",
      model: "claude-agent/sonnet",
      variant: "high",
      roleType: "build",
      roles: ["green"],
      tasks: 40,
      accepted: 10,
      known: 20,
      runs: 120,
      pass: 80,
      fail: 1,
      error: 2,
      noResult: 3,
      rate: 0.5,
      rateN: 10,
      rework: 0.4,
      escapes: 1,
    }),
    producerRoute({
      route: "claude-agent/sonnet#xhigh",
      model: "claude-agent/sonnet",
      variant: "xhigh",
      roleType: "build",
      roles: ["green"],
      tasks: 34,
      accepted: 7,
      known: 15,
      runs: 93,
      pass: 64,
      fail: 1,
      error: 0,
      noResult: 2,
      rate: 0.5,
      rateN: 7,
      rework: 0.6,
      escapes: 0,
    }),
    producerRoute({
      route: "openai/gpt-6-luna#high",
      model: "openai/gpt-6-luna",
      variant: "high",
      roleType: "build",
      roles: ["green"],
      tasks: 19,
      accepted: 8,
      known: 12,
      runs: 90,
      pass: 45,
      fail: 8,
      error: 1,
      noResult: 2,
      rate: 0.625,
      rateN: 8,
      rework: 0.3,
      escapes: 0,
    }),
    producerRoute({
      route: "openai/gpt-6-luna#medium",
      model: "openai/gpt-6-luna",
      variant: "medium",
      roleType: "build",
      roles: ["green"],
      tasks: 13,
      accepted: 5,
      known: 8,
      runs: 56,
      pass: 27,
      fail: 7,
      error: 0,
      noResult: 3,
      rate: 0.6,
      rateN: 5,
      rework: 0.5,
      escapes: 1,
    }),
    producerRoute({
      route: "deepseek/deepseek-flash#high",
      model: "deepseek/deepseek-flash",
      variant: "high",
      roleType: "build",
      roles: ["green"],
      tasks: 15,
      accepted: 1,
      known: 5,
      runs: 150,
      pass: 50,
      fail: 3,
      error: 2,
      noResult: 4,
      rate: 1,
      rateN: 1,
      rework: 0.2,
      escapes: 0,
    }),
    producerRoute({
      route: "deepseek/deepseek-flash#low",
      model: "deepseek/deepseek-flash",
      variant: "low",
      roleType: "build",
      roles: ["green"],
      tasks: 16,
      accepted: 8,
      known: 14,
      runs: 110,
      pass: 40,
      fail: 2,
      error: 0,
      noResult: 3,
      rate: 0.75,
      rateN: 8,
      rework: 0.4,
      escapes: 1,
    }),
  ];
}

/** The two checker rows: one acceptance row per route. */
function realCheckerRoutes(): Json[] {
  return [
    checkerRoute({
      route: "claude-agent/sonnet#high",
      model: "claude-agent/sonnet",
      variant: "high",
      roleType: "acceptance",
      roles: ["acceptance"],
      runs: 12,
      pass: 8,
      fail: 2,
      error: 0,
      noResult: 2,
      escapes: 2,
      rate: 0.8,
      rateN: 10,
    }),
    checkerRoute({
      route: "deepseek/deepseek-flash#low",
      model: "deepseek/deepseek-flash",
      variant: "low",
      roleType: "acceptance",
      roles: ["acceptance"],
      runs: 6,
      pass: 5,
      fail: 1,
      error: 0,
      noResult: 0,
      escapes: 0,
      rate: 0.833,
      rateN: 6,
    }),
  ];
}

describe("FR-4 and FR-5: the exporter reads the real-work route tables", () => {
  it("FR-5: the three real cases publish one build row per route with true counts", async () => {
    await check("FR-5 one build row per route", () => {
      const doc = runExporter(makeScratch(realDoc(realProducerRoutes(), realCheckerRoutes())));
      const rows = buildRows(doc);
      expect(rows.length, `the build rows: ${JSON.stringify(rows.map((r) => rowRoutes(r)))}`).toBe(6);
      const expected = [
        { route: "claude-agent/sonnet#high", key: "sonnet", effort: "high", tasks: 40, known: 20, accepted: 10, runs: 120 },
        { route: "claude-agent/sonnet#xhigh", key: "sonnet", effort: "xhigh", tasks: 34, known: 15, accepted: 7, runs: 93 },
        { route: "openai/gpt-6-luna#high", key: "gpt-6-luna", effort: "high", tasks: 19, known: 12, accepted: 8, runs: 90 },
        { route: "openai/gpt-6-luna#medium", key: "gpt-6-luna", effort: "medium", tasks: 13, known: 8, accepted: 5, runs: 56 },
        { route: "deepseek/deepseek-flash#high", key: "deepseek-flash", effort: "high", tasks: 15, known: 5, accepted: 1, runs: 150 },
        { route: "deepseek/deepseek-flash#low", key: "deepseek-flash", effort: "low", tasks: 16, known: 14, accepted: 8, runs: 110 },
      ];
      for (const want of expected) {
        const row = oneBuildRow(doc, want.route);
        expect(rowKey(row), `the model key of ${want.route}`).toBe(want.key);
        expect(rowRoutes(row), `the routes of ${want.route}`).toEqual([want.route]);
        expect(row.effort, `the effort of ${want.route}`).toBe(want.effort);
        expect(["high", "xhigh", "medium", "low"], `the effort of ${want.route}`).toContain(row.effort);
        expect(row.effort, `the effort of ${want.route} is never unrecorded`).not.toBe("unrecorded");
        expect(rowReason(row), `the reason of ${want.route}`).not.toBe("routes of mixed effort");
        expect(row.tasks, `the tasks of ${want.route}`).toBe(want.tasks);
        expect(row.known, `the known of ${want.route}`).toBe(want.known);
        expect(row.accepted, `the accepted of ${want.route}`).toBe(want.accepted);
        expect(row.gate_runs, `the runs of ${want.route}`).toBe(want.runs);
        expect(row.counted, `the counted flag of ${want.route}`).toBe(true);
        expect(
          row.accepted <= row.known && row.known <= row.tasks,
          `the order of ${want.route}: ${row.accepted} ${row.known} ${row.tasks}`,
        ).toBe(true);
      }
    });
  });

  it("FR-4: the known count comes from the source field and never from pass plus fail", async () => {
    await check("FR-4 known comes from the source field", () => {
      const doc = runExporter(makeScratch(realDoc(realProducerRoutes(), realCheckerRoutes())));
      const sonnet = oneBuildRow(doc, "claude-agent/sonnet#high");
      expect(sonnet.known, "the known count of sonnet#high").toBe(20);
      expect(sonnet.known, "the known count is not pass plus fail").not.toBe(81);
      expect(sonnet.tasks, "the tasks of sonnet#high").toBe(40);
      expect(sonnet.known, "the known count stays below the tasks").toBeLessThan(sonnet.tasks);
      expect(sonnet.accepted, "the accepted count of sonnet#high").toBe(10);
      expect(sonnet.gate_runs, "the run count of sonnet#high").toBe(120);
      expect(sonnet.provider_errors, "the error count of sonnet#high").toBe(2);
      expect(sonnet.escapes, "the escape count of sonnet#high").toBe(1);
      expect(sonnet.first_round_accepted, "the first-round accepted count")
        .toBe(5);
    });
  });

  it("FR-4: a row below the count floor stays published with the reason of the floor", async () => {
    await check("FR-4 the count floor reason", () => {
      const routes = realProducerRoutes();
      routes.push(
        producerRoute({
          route: "openai/gpt-6-luna#low",
          model: "openai/gpt-6-luna",
          variant: "low",
          roleType: "build",
          roles: ["green"],
          tasks: 3,
          accepted: 1,
          known: 2,
          runs: 4,
          pass: 2,
          fail: 1,
          error: 0,
          noResult: 1,
          rate: 1,
          rateN: 1,
          rework: 0,
          escapes: 0,
        }),
      );
      const doc = runExporter(makeScratch(realDoc(routes, realCheckerRoutes())));
      const row = oneBuildRow(doc, "openai/gpt-6-luna#low");
      expect(row.counted, "a row below the floor is not counted").toBe(false);
      expect(rowReason(row), "the reason of the row below the floor").toBe(
        "tasks 3 below MIN_COUNT 5",
      );
      expect(row.tasks, "the row below the floor keeps its true counts").toBe(3);
      expect(row.known, "the row below the floor keeps its known count").toBe(2);
      expect(row.accepted, "the row below the floor keeps its accepted count").toBe(1);
    });
  });

  it("FR-4: a source with known above tasks is not counted and keeps the order reason", async () => {
    await check("FR-4 the count order reason", () => {
      const routes = [
        producerRoute({
          route: "openai/gpt-6-luna#high",
          model: "openai/gpt-6-luna",
          variant: "high",
          roleType: "build",
          roles: ["green"],
          tasks: 10,
          accepted: 3,
          known: 12,
          runs: 20,
          pass: 12,
          fail: 4,
          error: 0,
          noResult: 2,
          rate: 0.5,
          rateN: 3,
          rework: 0.5,
          escapes: 0,
        }),
      ];
      const doc = runExporter(makeScratch(realDoc(routes, [])));
      const row = oneBuildRow(doc, "openai/gpt-6-luna#high");
      expect(row.counted, "a source with known above tasks is not counted").toBe(false);
      expect(rowReason(row), "the reason of the source with known above tasks").toBe(
        "accepted, known and tasks out of order",
      );
      expect(row.known, "the row keeps the known count of the source").toBe(12);
      expect(row.tasks, "the row keeps the task count of the source").toBe(10);
    });
  });

  it("FR-4: a source without a known count is not counted and names the missing field", async () => {
    await check("FR-4 the missing known reason", () => {
      const routes = [
        producerRoute({
          route: "openai/gpt-6-luna#high",
          model: "openai/gpt-6-luna",
          variant: "high",
          roleType: "build",
          roles: ["green"],
          tasks: 10,
          accepted: 3,
          runs: 20,
          pass: 12,
          fail: 4,
          error: 0,
          noResult: 2,
          rate: 0.5,
          rateN: 3,
          rework: 0.5,
          escapes: 0,
        }),
      ];
      const doc = runExporter(makeScratch(realDoc(routes, [])));
      const row = oneBuildRow(doc, "openai/gpt-6-luna#high");
      expect(row.counted, "a source without a known count is not counted").toBe(false);
      expect(rowReason(row), "the reason of the source without a known count").toBe(
        "missing known",
      );
      expect(row.known, "the known count of a source without the field").toBeNull();
    });
  });

  it("FR-4 (amended 2026-12-11): a source without a rate is counted on its task counts", async () => {
    await check("FR-4 the null rate is counted", () => {
      const routes = [
        producerRoute({
          route: "openai/gpt-6-luna#high",
          model: "openai/gpt-6-luna",
          variant: "high",
          roleType: "build",
          roles: ["green"],
          tasks: 10,
          accepted: 3,
          known: 6,
          runs: 20,
          pass: 12,
          fail: 4,
          error: 0,
          noResult: 2,
          rate: null,
          rateN: 0,
          rework: 0.5,
          escapes: 0,
        }),
      ];
      const doc = runExporter(makeScratch(realDoc(routes, [])));
      const row = oneBuildRow(doc, "openai/gpt-6-luna#high");
      expect(row.counted, "a source without a rate is counted on its task counts").toBe(true);
      expect(rowReason(row), "the reason of the source without a rate").not.toBe("null rate");
      expect(row.first_round_accepted, "the first-round count of a source without a rate").toBeNull();
    });
  });

  it("FR-1: a route with no variant gives the default effort", async () => {
    await check("FR-1 the default effort", () => {
      const routes = [
        producerRoute({
          route: "anthropic/claude-opus-5",
          model: "anthropic/claude-opus-5",
          variant: null,
          roleType: "build",
          roles: ["green"],
          tasks: 12,
          accepted: 4,
          known: 6,
          runs: 20,
          pass: 10,
          fail: 2,
          error: 0,
          noResult: 1,
          rate: 0.5,
          rateN: 4,
          rework: 0.25,
          escapes: 0,
        }),
      ];
      const doc = runExporter(makeScratch(realDoc(routes, [])));
      const row = oneBuildRow(doc, "anthropic/claude-opus-5");
      expect(row.effort, "the effort of a route with no variant").toBe("default");
      expect(row.counted, "a route with no variant counts").toBe(true);
    });
  });

  it("FR-1: a variant outside the effort value set gives unrecorded and the set reason", async () => {
    await check("FR-1 the unrecorded effort", () => {
      const routes = [
        producerRoute({
          route: "anthropic/claude-opus-5#thinking",
          model: "anthropic/claude-opus-5",
          variant: "thinking",
          roleType: "build",
          roles: ["green"],
          tasks: 12,
          accepted: 4,
          known: 6,
          runs: 20,
          pass: 10,
          fail: 2,
          error: 0,
          noResult: 1,
          rate: 0.5,
          rateN: 4,
          rework: 0.25,
          escapes: 0,
        }),
      ];
      const doc = runExporter(makeScratch(realDoc(routes, [])));
      const row = oneBuildRow(doc, "anthropic/claude-opus-5#thinking");
      expect(row.effort, "the effort of a variant outside the value set").toBe("unrecorded");
      expect(row.counted, "a variant outside the value set is not counted").toBe(false);
      expect(rowReason(row), "the reason of a variant outside the value set").toBe(
        "route variant outside effort value set",
      );
    });
  });

  it("FR-1: the literal route x/y is excluded while similar routes stay eligible", async () => {
    await check("FR-1 the literal x/y route is excluded", () => {
      const routes = realProducerRoutes();
      routes.push(
        producerRoute({
          route: "x/y",
          model: "x/y",
          variant: null,
          roleType: "build",
          roles: ["green"],
          tasks: 0,
          accepted: 0,
          runs: 4,
          pass: 0,
          fail: 0,
          error: 4,
          noResult: 0,
          rate: null,
          rateN: 0,
          rework: null,
          escapes: 0,
        }),
        producerRoute({
          route: "x/y2#high",
          model: "x/y2",
          variant: "high",
          roleType: "build",
          roles: ["green"],
          tasks: 12,
          accepted: 4,
          known: 6,
          runs: 20,
          pass: 10,
          fail: 2,
          error: 0,
          noResult: 1,
          rate: 0.5,
          rateN: 4,
          rework: 0.25,
          escapes: 0,
        }),
      );
      const checkers = realCheckerRoutes();
      checkers.push(
        checkerRoute({
          route: "x/y",
          model: "x/y",
          variant: null,
          roleType: "acceptance",
          roles: ["acceptance"],
          runs: 4,
          pass: 0,
          fail: 0,
          error: 4,
          noResult: 0,
          escapes: 0,
          rate: 0,
          rateN: 4,
        }),
      );
      const doc = runExporter(makeScratch(realDoc(routes, checkers)));
      expect(
        realRows(doc).some((row) => rowRoutes(row).includes("x/y")),
        "no route table row may publish the literal route x/y",
      ).toBe(false);
      expect(
        realRows(doc).some((row) => rowKey(row) === "y"),
        "the placeholder route x/y must not publish a y row",
      ).toBe(false);
      const similar = oneBuildRow(doc, "x/y2#high");
      expect(rowKey(similar), "the model key of the similar route x/y2#high").toBe("y2");
      expect(similar.counted, "the similar route x/y2#high counts").toBe(true);
    });
  });

  it("FR-2: the checker rows publish one row per route with the role type of the source", async () => {
    await check("FR-2 the checker route rows", () => {
      const doc = runExporter(makeScratch(realDoc(realProducerRoutes(), realCheckerRoutes())));
      const rows = realRows(doc).filter((row) => row?.role_type !== "build");
      expect(rows.length, `the non-build rows: ${JSON.stringify(rows.map((item) => item?.role_type))}`).toBe(2);
      const acceptance = rows.filter((row) => row?.role_type === "acceptance");
      expect(acceptance.length, "two acceptance rows").toBe(2);
      const sonnet = acceptance.find((row) => rowRoutes(row)[0] === "claude-agent/sonnet#high");
      expect(sonnet, "the sonnet acceptance row").toBeDefined();
      expect(rowRoutes(sonnet!), "the routes of the acceptance row").toEqual([
        "claude-agent/sonnet#high",
      ]);
      expect(sonnet!.effort, "the effort of the acceptance row").toBe("high");
      expect(sonnet!.gate_runs, "the runs of the acceptance row").toBe(12);
      expect(sonnet!.escapes, "the escape count of the acceptance row").toBe(2);
      expect(sonnet!.provider_errors, "the error count of the acceptance row").toBe(0);
      expect(sonnet!.counted, "the acceptance row counts").toBe(true);
      const deepseek = acceptance.find((row) => rowRoutes(row)[0] === "deepseek/deepseek-flash#low");
      expect(deepseek, "the deepseek acceptance row").toBeDefined();
      expect(rowRoutes(deepseek!), "the routes of the second acceptance row").toEqual([
        "deepseek/deepseek-flash#low",
      ]);
      expect(deepseek!.effort, "the effort of the second acceptance row").toBe("low");
      expect(deepseek!.gate_runs, "the runs of the second acceptance row").toBe(6);
      expect(deepseek!.escapes, "the escape count of the second acceptance row").toBe(0);
      expect(deepseek!.counted, "the second acceptance row counts").toBe(true);
    });
  });

  it("FR-2: the tests role type keeps its own row beside the build row of one route", async () => {
    await check("FR-2 the tests role row", () => {
      const routes = realProducerRoutes();
      routes.push(
        producerRoute({
          route: "openai/gpt-6-luna#medium",
          model: "openai/gpt-6-luna",
          variant: "medium",
          roleType: "tests",
          roles: ["red"],
          tasks: 9,
          accepted: 2,
          known: 5,
          runs: 12,
          pass: 7,
          fail: 1,
          error: 0,
          noResult: 2,
          rate: 0.5,
          rateN: 2,
          rework: 0.5,
          escapes: 0,
        }),
      );
      const doc = runExporter(makeScratch(realDoc(routes, realCheckerRoutes())));
      const tests = realRows(doc).filter((row) => row?.role_type === "tests");
      expect(tests.length, "one tests row").toBe(1);
      expect(rowRoutes(tests[0]), "the routes of the tests row").toEqual([
        "openai/gpt-6-luna#medium",
      ]);
      expect(tests[0].effort, "the effort of the tests row").toBe("medium");
      expect(tests[0].tasks, "the tasks of the tests row").toBe(9);
      expect(tests[0].known, "the known count of the tests row").toBe(5);
      expect(tests[0].accepted, "the accepted count of the tests row").toBe(2);
      expect(tests[0].counted, "the tests row counts").toBe(true);
    });
  });

  it("FR-4: producer_routes requires a checker_routes list", async () => {
    await check("FR-4 checker_routes is required with producer_routes", () => {
      const base = realDoc(realProducerRoutes(), realCheckerRoutes());
      const clone = (): Json => JSON.parse(JSON.stringify(base)) as Json;
      const cases: Array<[string, Json]> = [];
      const missing = clone();
      delete missing.checker_routes;
      cases.push(["missing checker_routes", missing]);
      for (const value of [null, {}, "not a list", 3]) {
        const invalid = clone();
        invalid.checker_routes = value;
        cases.push([`checker_routes ${JSON.stringify(value)}`, invalid]);
      }
      const good = runExporter(makeScratch(base), "evidence-existing.json");
      expect(realRows(good).length, "the good run publishes real-work rows").toBeGreaterThan(0);
      for (const [label, doc] of cases) {
        const scratch = makeScratch(doc);
        const first = runExporterRaw(scratch);
        expect(first.res.status, `${label}: exit 2; stderr=${first.res.stderr}`).toBe(2);
        expect(first.res.stderr, `${label}: clear renamed-envelope reason`).toContain(
          "real-work: renamed envelope: need the checker_routes list",
        );
        expect(existsSync(first.out), `${label}: a failed run writes no file`).toBe(false);
        writeJson(first.out, good);
        const before = readFileSync(first.out, "utf8");
        const second = runExporterRaw(scratch);
        expect(second.res.status, `${label}: exit 2 with an existing output; stderr=${second.res.stderr}`).toBe(2);
        expect(second.res.stderr, `${label}: clear renamed-envelope reason with an existing output`).toContain(
          "real-work: renamed envelope: need the checker_routes list",
        );
        expect(readFileSync(first.out, "utf8"), `${label}: existing output is preserved`).toBe(before);
      }
      const empty = runExporter(makeScratch(realDoc(realProducerRoutes(), [])), "evidence-empty-checkers.json");
      expect(
        realRows(empty).filter((row) => row?.role_type !== "build").length,
        "an empty checker list stays valid and publishes no checker rows",
      ).toBe(0);
    });
  });

  it("FR-4: a document with no producer_routes table keeps the rows of today", async () => {
    await check("FR-4 the legacy path", () => {
      const doc = runExporter(makeScratch(null));
      const alpha = buildRows(doc).filter((row) => rowKey(row) === "alpha-1");
      expect(alpha.length, "one alpha-1 build row").toBe(1);
      expect(alpha[0].effort, "the effort of the merged legacy row").toBe("unrecorded");
      expect(rowReason(alpha[0]), "the reason of the merged legacy row").toBe(
        "routes of mixed effort",
      );
      expect(rowRoutes(alpha[0]), "the routes of the merged legacy row").toEqual([
        "opencode-go/alpha-1#high",
        "opencode-go/alpha-1#xhigh",
      ]);
      expect(alpha[0].tasks, "the tasks of the merged legacy row").toBe(10);
      expect(alpha[0].known, "the known count of the merged legacy row").toBe(10);
    });
  });
});
