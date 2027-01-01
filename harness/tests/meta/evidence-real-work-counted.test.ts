/**
 * Red tests for FR-4 (amended 2026-12-11) and AC-5: the exporter counts a
 * producer route row on its task counts alone.
 *
 * A producer route row (build, tests, record) is counted when
 * `tasks >= MIN_COUNT (5)`, no count is missing, and
 * `accepted <= known <= tasks`. A null first-round rate does not block the
 * count: `first_round_accepted` is null and the reason `null rate` never
 * appears for a producer route row. A checker route row keeps its rate rule.
 * A document with no `producer_routes` table keeps the legacy path, which
 * keeps the reason `null rate`.
 *
 * The exporter runs as a child process on fixture copies only. No case reads
 * a live file, the network, or a model. Every case names one check and prints
 * one `=== name ===` line.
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
function makeScratch(realWork: Json | null, rawReplace: Array<[string, string]> = []): Scratch {
  const root = mkdtempSync(join(tmpdir(), "bench-evidence-counted-"));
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
  if (realWork !== null) {
    const realWorkPath = join(repo, "docs/assets/data/real-work.json");
    let text = `${JSON.stringify(realWork, null, 2)}\n`;
    for (const [from, to] of rawReplace) text = text.replaceAll(from, to);
    mkdirSync(dirname(realWorkPath), { recursive: true });
    writeFileSync(realWorkPath, text);
  }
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
    throw new Error("evidence counted test counters are inconsistent");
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

function catalogForScratch(scratch: Scratch): string {
  const entries = [...(readJson(join(FIX, "catalog.json")).data as Json[])];
  const bases = new Set<string>();
  for (const rel of ["benchmark.json", "tracks.json", "review.json", "real-work.json"]) {
    const path = join(scratch.repo, "docs/assets/data", rel);
    if (!existsSync(path)) continue;
    const matches = readFileSync(path, "utf8").matchAll(/opencode-go\/[A-Za-z0-9._/-]+/g);
    for (const match of matches) {
      const base = match[0].replace(/\/+$/, "");
      if (base.length > "opencode-go/".length) bases.add(base);
    }
  }
  for (const base of [...bases].sort()) {
    if (!entries.some((entry) => entry.id === base)) entries.push({ id: base });
  }
  const path = join(scratch.root, "catalog-scratch.json");
  writeFileSync(path, `${JSON.stringify({ object: "list", data: entries }, null, 2)}\n`);
  return path;
}

/** Run the exporter on the scratch repo and return the published document. */
function runExporter(scratch: Scratch, outName = "evidence.json"): Json {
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
      catalogForScratch(scratch),
    ],
    { cwd: scratch.repo, env: childEnv(scratch), encoding: "utf8", timeout: 120_000 },
  );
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

/** A producer route row with a null first-round rate and true task counts. */
function nullRateRow(fields: {
  route: string;
  model: string;
  variant: string | null;
  roleType?: string;
  roles?: string[];
  tasks: number;
  known?: number;
  accepted: number;
}): Json {
  return producerRoute({
    route: fields.route,
    model: fields.model,
    variant: fields.variant,
    roleType: fields.roleType ?? "build",
    roles: fields.roles ?? ["green"],
    tasks: fields.tasks,
    accepted: fields.accepted,
    known: fields.known,
    runs: 40,
    pass: 20,
    fail: 4,
    error: 1,
    noResult: 2,
    rate: null,
    rateN: 0,
    rework: 0.5,
    escapes: 0,
  });
}

describe("FR-4 amended: a producer route row counts on its task counts alone", () => {
  it("AC-5: the three live rows with a null rate are counted with first_round_accepted null", async () => {
    await check("AC-5 the three live rows", () => {
      const routes = [
        nullRateRow({
          route: "opencode-go/deepseek-flash#high",
          model: "opencode-go/deepseek-flash",
          variant: "high",
          tasks: 23,
          known: 4,
          accepted: 1,
        }),
        nullRateRow({
          route: "opencode-go/minimax-m3.1-flash",
          model: "opencode-go/minimax-m3.1-flash",
          variant: null,
          tasks: 28,
          known: 8,
          accepted: 4,
        }),
        nullRateRow({
          route: "opencode/tinsel-alpha-free",
          model: "opencode/tinsel-alpha-free",
          variant: null,
          tasks: 45,
          known: 2,
          accepted: 2,
        }),
      ];
      const doc = runExporter(makeScratch(realDoc(routes, [])));
      const want = [
        { route: "opencode-go/deepseek-flash#high", effort: "high", tasks: 23, known: 4, accepted: 1 },
        { route: "opencode-go/minimax-m3.1-flash", effort: "default", tasks: 28, known: 8, accepted: 4 },
        { route: "opencode/tinsel-alpha-free", effort: "default", tasks: 45, known: 2, accepted: 2 },
      ];
      for (const item of want) {
        const row = oneBuildRow(doc, item.route);
        expect(row.counted, `the counted flag of ${item.route} (reason ${rowReason(row)})`).toBe(true);
        expect(row.not_counted_reason, `the reason of ${item.route}`).toBeNull();
        expect(rowReason(row), `the reason text of ${item.route}`).not.toBe("null rate");
        expect(row.first_round_accepted, `the first-round accepted count of ${item.route}`).toBeNull();
        expect(row.effort, `the effort of ${item.route}`).toBe(item.effort);
        expect(row.tasks, `the tasks of ${item.route}`).toBe(item.tasks);
        expect(row.known, `the known count of ${item.route}`).toBe(item.known);
        expect(row.accepted, `the accepted count of ${item.route}`).toBe(item.accepted);
      }
    });
  });

  it("TD-1.10: a build row with accepted 6 and known 6 counts with a null rate; accepted 6 above known 5 is rejected", async () => {
    await check("task 1.10 build row with null rate, accepted 6, known 6", () => {
      const row = (variant: string, known: number): Json =>
        producerRoute({
          route: `openai/gpt-6-luna#${variant}`,
          model: "openai/gpt-6-luna",
          variant,
          roleType: "build",
          roles: ["green"],
          tasks: 6,
          accepted: 6,
          known,
          runs: 6,
          pass: 1,
          fail: 0,
          error: 0,
          noResult: 5,
          rate: null,
          rateN: 0,
          rework: 0,
          escapes: 0,
        });
      const routes = [row("high", 6), row("medium", 5)];
      const doc = runExporter(makeScratch(realDoc(routes, [])));
      const eligible = oneBuildRow(doc, "openai/gpt-6-luna#high");
      expect(eligible.counted, `the eligible build row (reason ${rowReason(eligible)})`).toBe(true);
      expect(eligible.not_counted_reason, "the reason of the eligible build row").toBeNull();
      expect(eligible.first_round_accepted, "the first-round count with a null rate").toBeNull();
      expect(eligible.tasks, "the source task count").toBe(6);
      expect(eligible.accepted, "the source accepted count").toBe(6);
      expect(eligible.known, "the source known count, not pass + fail").toBe(6);
      const rejected = oneBuildRow(doc, "openai/gpt-6-luna#medium");
      expect(rejected.counted, "a row with accepted above known is not counted").toBe(false);
      expect(rowReason(rejected), "the order reason").toBe(
        "accepted, known and tasks out of order",
      );
      expect(rejected.tasks, "the source task count").toBe(6);
      expect(rejected.accepted, "the source accepted count").toBe(6);
      expect(rejected.known, "the source known count").toBe(5);
      expect(rejected.first_round_accepted, "the first-round count with a null rate").toBeNull();
    });
  });

  it("FR-4 amended: a tests row and a record row with a null rate count on their task counts", async () => {
    await check("FR-4 tests and record rows without a rate", () => {
      const routes = [
        nullRateRow({
          route: "openai/gpt-6-luna#medium",
          model: "openai/gpt-6-luna",
          variant: "medium",
          roleType: "tests",
          roles: ["red"],
          tasks: 9,
          known: 5,
          accepted: 2,
        }),
        nullRateRow({
          route: "openai/gpt-6-luna#low",
          model: "openai/gpt-6-luna",
          variant: "low",
          roleType: "record",
          roles: ["small"],
          tasks: 7,
          known: 6,
          accepted: 3,
        }),
      ];
      const doc = runExporter(makeScratch(realDoc(routes, [])));
      for (const [route, role] of [
        ["openai/gpt-6-luna#medium", "tests"],
        ["openai/gpt-6-luna#low", "record"],
      ]) {
        const rows = realRows(doc).filter(
          (row) => row?.role_type === role && rowRoutes(row).includes(route),
        );
        expect(rows.length, `one ${role} row for ${route}`).toBe(1);
        expect(rows[0].counted, `the counted flag of the ${role} row (reason ${rowReason(rows[0])})`).toBe(true);
        expect(rowReason(rows[0]), `the reason of the ${role} row`).not.toBe("null rate");
        expect(rows[0].first_round_accepted, `the first-round count of the ${role} row`).toBeNull();
      }
    });
  });

  it("FR-4 amended (guard): tasks 3 with a null rate stays below the floor", async () => {
    await check("FR-4 guard the floor with a null rate", () => {
      const routes = [
        nullRateRow({
          route: "openai/gpt-6-luna#high",
          model: "openai/gpt-6-luna",
          variant: "high",
          tasks: 3,
          known: 2,
          accepted: 1,
        }),
      ];
      const doc = runExporter(makeScratch(realDoc(routes, [])));
      const row = oneBuildRow(doc, "openai/gpt-6-luna#high");
      expect(row.counted, "a row below the floor is not counted").toBe(false);
      expect(rowReason(row), "the reason of the row below the floor").toBe("tasks 3 below MIN_COUNT 5");
      expect(row.tasks, "the true task count").toBe(3);
    });
  });

  it("FR-4 amended (guard): known above tasks with a null rate keeps the order reason", async () => {
    await check("FR-4 guard the order with a null rate", () => {
      const routes = [
        nullRateRow({
          route: "openai/gpt-6-luna#high",
          model: "openai/gpt-6-luna",
          variant: "high",
          tasks: 10,
          known: 12,
          accepted: 3,
        }),
      ];
      const doc = runExporter(makeScratch(realDoc(routes, [])));
      const row = oneBuildRow(doc, "openai/gpt-6-luna#high");
      expect(row.counted, "known above tasks is not counted").toBe(false);
      expect(rowReason(row), "the order reason").toBe("accepted, known and tasks out of order");
      expect(row.known, "the true known count").toBe(12);
    });
  });

  it("FR-4 amended (guard): a missing known with a null rate keeps the missing known reason", async () => {
    await check("FR-4 guard the missing known with a null rate", () => {
      const routes = [
        nullRateRow({
          route: "openai/gpt-6-luna#high",
          model: "openai/gpt-6-luna",
          variant: "high",
          tasks: 10,
          accepted: 3,
        }),
      ];
      const doc = runExporter(makeScratch(realDoc(routes, [])));
      const row = oneBuildRow(doc, "openai/gpt-6-luna#high");
      expect(row.counted, "a missing known is not counted").toBe(false);
      expect(rowReason(row), "the missing known reason").toBe("missing known");
      expect(row.known, "the known count of a source without the field").toBeNull();
    });
  });

  it("TD-1.9: non-finite rate defects reject every producer route role", async () => {
    await check("task 1.9 non-finite producer route rate", () => {
      const roles: Array<[string, string[]]> = [
        ["build", ["green"]],
        ["tests", ["red"]],
        ["record", ["small"]],
        ["acceptance", ["acceptance"]],
      ];
      const routes = roles.map(([roleType, roleNames]) => {
        const row = nullRateRow({
          route: "openai/gpt-6-luna#medium",
          model: "openai/gpt-6-luna",
          variant: "medium",
          roleType,
          roles: roleNames,
          tasks: 10,
          known: 6,
          accepted: 3,
        });
        row.first_round.value = "__NONFINITE_RATE__";
        return row;
      });
      const doc = runExporter(
        makeScratch(realDoc(routes, []), [['"__NONFINITE_RATE__"', "1e309"]]),
      );
      for (const [roleType] of roles) {
        const rows = realRows(doc).filter(
          (row) =>
            row?.role_type === roleType &&
            rowRoutes(row).includes("openai/gpt-6-luna#medium"),
        );
        expect(rows.length, `one ${roleType} row`).toBe(1);
        expect(rows[0].counted, `the counted flag of the ${roleType} row`).toBe(false);
        expect(rowReason(rows[0]), `the reason of the ${roleType} row`).toBe(
          "non-finite first_round.value",
        );
        expect(rows[0].first_round_accepted, `the first-round count of the ${roleType} row`).toBeNull();
      }
    });
  });

  it("TD-1.9: task order rejects every producer route role", async () => {
    await check("task 1.9 producer route order", () => {
      const roles: Array<[string, string[]]> = [
        ["build", ["green"]],
        ["tests", ["red"]],
        ["record", ["small"]],
        ["acceptance", ["acceptance"]],
      ];
      const routes = roles.map(([roleType, roleNames]) =>
        producerRoute({
          route: "openai/gpt-6-luna#medium",
          model: "openai/gpt-6-luna",
          variant: "medium",
          roleType,
          roles: roleNames,
          tasks: 10,
          accepted: 3,
          known: 12,
          runs: 20,
          pass: 8,
          fail: 4,
          error: 0,
          noResult: 0,
          rate: 0.5,
          rateN: 3,
          rework: 0.5,
          escapes: 0,
        }),
      );
      const doc = runExporter(makeScratch(realDoc(routes, [])));
      for (const [roleType] of roles) {
        const rows = realRows(doc).filter(
          (row) =>
            row?.role_type === roleType &&
            rowRoutes(row).includes("openai/gpt-6-luna#medium"),
        );
        expect(rows.length, `one ${roleType} row`).toBe(1);
        expect(rows[0].counted, `the counted flag of the ${roleType} row`).toBe(false);
        expect(rowReason(rows[0]), `the reason of the ${roleType} row`).toBe(
          "accepted, known and tasks out of order",
        );
        expect(rows[0].known, `the known count of the ${roleType} row`).toBe(12);
      }
    });
  });

  it("FR-4 amended (guard): a checker route row with a null pass rate keeps the null rate reason", async () => {
    await check("FR-4 guard the checker rate rule", () => {
      const checker = checkerRoute({
        route: "claude-agent/sonnet#high",
        model: "claude-agent/sonnet",
        variant: "high",
        roleType: "acceptance",
        roles: ["acceptance"],
        runs: 8,
        pass: 0,
        fail: 0,
        error: 0,
        noResult: 8,
        escapes: 0,
        rate: 0.5,
        rateN: 0,
      });
      checker.pass_rate = { value: null, n: 0 };
      checker.first_round = { value: null, n: 0 };
      const doc = runExporter(makeScratch(realDoc([], [checker])));
      const rows = realRows(doc).filter(
        (row) => row?.role_type === "acceptance" && rowRoutes(row).includes("claude-agent/sonnet#high"),
      );
      expect(rows.length, "one acceptance row").toBe(1);
      expect(rows[0].gate_runs, "the true run count").toBe(8);
      expect(rows[0].counted, "a checker row without a rate is not counted").toBe(false);
      expect(rowReason(rows[0]), "the checker reason").toBe("null rate");
    });
  });

  it("FR-4 amended (guard): the legacy path with a null rate keeps the null rate reason", async () => {
    await check("FR-4 guard the legacy null rate", () => {
      const source = realDoc([], []);
      delete source.producer_routes;
      delete source.checker_routes;
      const legacy = source.producer[0];
      legacy.routes = ["claude-agent/sonnet#high"];
      legacy.first_round = { value: null, n: 0 };
      const doc = runExporter(makeScratch(source));
      const rows = buildRows(doc).filter((row) => rowKey(row) === "sonnet");
      expect(rows.length, `one sonnet build row: ${JSON.stringify(rows.map((r) => rowRoutes(r)))}`).toBe(1);
      expect(rows[0].counted, "a legacy row without a rate is not counted").toBe(false);
      expect(rowReason(rows[0]), "the legacy reason").toBe("null rate");
    });
  });
});
