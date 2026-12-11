/**
 * Red tests for FR-2 (and the row identity of FR-1): the real-work tool
 * writes two new tables, `producer_routes` and `checker_routes`.
 *
 * The tool runs on fixture copies only. No case reads a live file, the
 * network, or a model. Every case names one check and prints one
 * `=== name ===` line.
 *
 * The fixture is `fixtures/real-work-routes/` with the sentinel date
 * 2026-12-10. The source rows carry the three real source shapes of
 * 2026-12-10: sonnet with the routes `#high` and `#xhigh`, gpt-6-luna with
 * `#high` and `#medium`, and deepseek-flash with `#low`.
 *
 * The expected values are exact (A3): every count is a whole number read
 * from the fixture rows, and every rate is a value that both the plain mean
 * and the task-weighted mean of its source rows give.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const HARNESS = resolve(import.meta.dirname, "..");
const SOURCE = join(HARNESS, "model-guide");
const REAL_WORK = join(SOURCE, "real-work.ts");
const TSX = join(HARNESS, "node_modules/.bin/tsx");
const FIXTURE = join(import.meta.dirname, "fixtures", "real-work-routes");

const DATE = "2026-12-10";
const OUTCOMES_NAME = `ra-outcomes-${DATE}.json`;
const AA_NAME = `aa-reliability-${DATE}.json`;
const ALLOWED_NAME = `allowed-routes-${DATE}.json`;
const MANIFEST_NAME = `MANIFEST-${DATE}.txt`;

type Json = Record<string, any>;

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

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

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** The child env holds no BENCH_TRACK and no NODE_OPTIONS (A11). */
function childEnv(): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: process.env.HOME ?? "/tmp",
    NO_COLOR: "1",
  };
}

/** Copy the three dated fixture files next to a manifest and run the tool. */
function runTool(): Json {
  const root = mkdtempSync(join(tmpdir(), "model-guide-real-work-routes-"));
  roots.push(root);
  const names = [OUTCOMES_NAME, AA_NAME, ALLOWED_NAME];
  const lines: string[] = [];
  for (const name of names) {
    const body = readFileSync(join(FIXTURE, name));
    writeFileSync(join(root, name), body);
    lines.push(`${sha256(body)}  ${body.length}  ${name}`);
  }
  writeFileSync(join(root, MANIFEST_NAME), `${lines.join("\n")}\n`);
  const out = join(root, "out");
  const res = spawnSync(
    TSX,
    [REAL_WORK, "--manifest", join(root, MANIFEST_NAME), "--out", out],
    { cwd: HARNESS, env: childEnv(), encoding: "utf8", timeout: 120_000 },
  );
  expect(res.status, `real-work.ts: ${res.stdout}\n${res.stderr}`).toBe(0);
  const file = join(out, "real-work.json");
  expect(existsSync(file), "the tool writes real-work.json").toBe(true);
  return JSON.parse(readFileSync(file, "utf8")) as Json;
}

/** The one row of a new table for a route and a role type. */
function routeRow(table: Json[] | undefined, route: string, roleType: string): Json {
  expect(Array.isArray(table), "the new route table is a list").toBe(true);
  const found = (table as Json[]).filter(
    (row) => row?.route === route && row?.role_type === roleType,
  );
  expect(found.length, `one ${roleType} row for ${route}, got ${found.length}`)
    .toBe(1);
  return found[0];
}

function producerRow(doc: Json, route: string, roleType: string): Json {
  return routeRow(doc.producer_routes as Json[], route, roleType);
}

function checkerRow(doc: Json, route: string, roleType: string): Json {
  return routeRow(doc.checker_routes as Json[], route, roleType);
}

/** The legacy producer row of one model. */
function legacyProducer(doc: Json, model: string): Json {
  const rows = (doc.producer as Json[]).filter((row) => row?.model === model);
  expect(rows.length, `one legacy producer row for ${model}, got ${rows.length}`)
    .toBe(1);
  return rows[0];
}

/** The legacy checker row of one model. */
function legacyChecker(doc: Json, model: string): Json {
  const rows = (doc.checker as Json[]).filter((row) => row?.model === model);
  expect(rows.length, `one legacy checker row for ${model}, got ${rows.length}`)
    .toBe(1);
  return rows[0];
}

describe("FR-2: the real-work tool writes the two route tables", () => {
  it("FR-2: the producer table holds one row per route and role type", async () => {
    await check("FR-2 the producer route rows", () => {
      const doc = runTool();
      const rows = doc.producer_routes as Json[];
      expect(Array.isArray(rows), "the producer_routes table is a list").toBe(true);
      expect(rows.length, `the producer route rows: ${rows.length}`).toBe(7);
      const pairs = rows
        .map((row) => `${row.route}|${row.role_type}`)
        .sort();
      expect(pairs).toEqual([
        "claude-agent/sonnet#high|build",
        "claude-agent/sonnet#xhigh|build",
        "deepseek/deepseek-flash#low|build",
        "openai/gpt-6-luna#high|build",
        "openai/gpt-6-luna#medium|record",
        "openai/gpt-6-luna#medium|tests",
        "opencode-go/alpha-1#xhigh|build",
      ]);
    });
  });

  it("FR-2: the checker table holds one row per route and role type", async () => {
    await check("FR-2 the checker route rows", () => {
      const doc = runTool();
      const rows = doc.checker_routes as Json[];
      expect(Array.isArray(rows), "the checker_routes table is a list").toBe(true);
      expect(rows.length, `the checker route rows: ${rows.length}`).toBe(1);
      expect(rows[0].route, "the route of the checker row")
        .toBe("claude-agent/sonnet#high");
      expect(rows[0].role_type, "the role type of the checker row")
        .toBe("acceptance");
    });
  });

  it("FR-2: the row holds the route, the model, the variant, and the roles", async () => {
    await check("FR-2 the row identity", () => {
      const doc = runTool();
      const row = producerRow(doc, "claude-agent/sonnet#high", "build");
      expect(row.route, "the route of the row").toBe("claude-agent/sonnet#high");
      expect(row.model, "the model of the row").toBe("claude-agent/sonnet");
      expect(row.variant, "the variant of the row").toBe("high");
      expect(row.role_type, "the role type of the row").toBe("build");
      expect([...row.roles].sort(), "the source roles of the row")
        .toEqual(["coder", "green"]);
    });
  });

  it("FR-2: the row holds the sums over its source rows", async () => {
    await check("FR-2 the sums over the source rows", () => {
      const doc = runTool();
      const row = producerRow(doc, "claude-agent/sonnet#high", "build");
      expect(row.tasks, "the tasks of the row").toBe(48);
      expect(row.accepted, "the accepted of the row").toBe(13);
      expect(row.known, "the known of the row").toBe(25);
      expect(row.runs, "the runs of the row").toBe(130);
      expect(row.pass, "the pass of the row").toBe(86);
      expect(row.fail, "the fail of the row").toBe(1);
      expect(row.error, "the error of the row").toBe(2);
      expect(row.no_result, "the no-result count of the row").toBe(4);
      expect(row.escapes, "the escapes of the row").toBe(1);
      expect(row.first_round, "the first round of the row")
        .toEqual({ value: 0.5, n: 13 });
      expect(row.mean_rework, "the mean rework of the row").toBe(0.4);
    });
  });

  it("FR-2: the two source roles of one route make one row", async () => {
    await check("FR-2 the merged source roles", () => {
      const doc = runTool();
      const row = producerRow(doc, "openai/gpt-6-luna#medium", "record");
      expect([...row.roles].sort(), "the source roles of the record row")
        .toEqual(["record", "small"]);
      expect(row.tasks, "the tasks of the record row").toBe(5);
      expect(row.accepted, "the accepted of the record row").toBe(2);
      expect(row.known, "the known of the record row").toBe(3);
      expect(row.runs, "the runs of the record row").toBe(6);
      expect(row.pass, "the pass of the record row").toBe(3);
      expect(row.no_result, "the no-result count of the record row").toBe(1);
      expect(row.first_round, "the first round of the record row")
        .toEqual({ value: 1, n: 2 });
      expect(row.mean_rework, "the mean rework of the record row").toBe(0);
    });
  });

  it("FR-2: the role type follows the source role", async () => {
    await check("FR-2 the role type mapping", () => {
      const doc = runTool();
      expect(producerRow(doc, "openai/gpt-6-luna#medium", "tests").roles,
        "the red role feeds the tests row").toEqual(["red"]);
      expect(producerRow(doc, "openai/gpt-6-luna#high", "build").roles,
        "the green role feeds the build row").toEqual(["green"]);
      expect(producerRow(doc, "claude-agent/sonnet#high", "build").roles,
        "the coder role feeds the build row").toContain("coder");
      expect(producerRow(doc, "openai/gpt-6-luna#medium", "record").roles,
        "the small role feeds the record row").toContain("small");
      expect(
        [...checkerRow(doc, "claude-agent/sonnet#high", "acceptance").roles].sort(),
        "the acceptance roles feed the acceptance row",
      ).toEqual(["acceptance", "phase-acceptance"]);
    });
  });

  it("FR-2: the route keeps its variant and loses its note and its context suffix", async () => {
    await check("FR-2 the route of the row", () => {
      const doc = runTool();
      const row = producerRow(doc, "deepseek/deepseek-flash#low", "build");
      expect(row.route, "the route without the note and the context suffix")
        .toBe("deepseek/deepseek-flash#low");
      expect(row.model, "the model of the row").toBe("deepseek/deepseek-flash");
      expect(row.variant, "the variant of the row").toBe("low");
      expect(row.tasks, "the tasks of the row").toBe(5);
      expect(row.known, "the known of the row").toBe(2);
    });
  });

  it("FR-2: a source row without a known count gives a null known", async () => {
    await check("FR-2 the null known", () => {
      const doc = runTool();
      const row = producerRow(doc, "opencode-go/alpha-1#xhigh", "build");
      expect(row.tasks, "the tasks of the row").toBe(6);
      expect(row.known ?? null, "the known of a source row without the field")
        .toBeNull();
    });
  });

  it("FR-2: the checker row holds the gate counts", async () => {
    await check("FR-2 the gate counts", () => {
      const doc = runTool();
      const row = checkerRow(doc, "claude-agent/sonnet#high", "acceptance");
      expect(row.model, "the model of the checker row").toBe("claude-agent/sonnet");
      expect(row.variant, "the variant of the checker row").toBe("high");
      expect(row.runs, "the runs of the checker row").toBe(8);
      expect(row.pass, "the pass of the checker row").toBe(7);
      expect(row.fail, "the fail of the checker row").toBe(1);
      expect(row.error, "the error of the checker row").toBe(0);
      expect(row.escapes, "the escapes of the checker row").toBe(2);
      expect(row.pass_rate, "the pass rate of the checker row")
        .toEqual({ value: 0.875, n: 8 });
    });
  });

  it("FR-2: the legacy tables keep their rows and their merges", async () => {
    await check("FR-2 the unchanged legacy tables", () => {
      const doc = runTool();
      const sonnet = legacyProducer(doc, "claude-agent/sonnet");
      expect(sonnet.routes, "the legacy producer row keeps both routes")
        .toEqual(["claude-agent/sonnet#high", "claude-agent/sonnet#xhigh"]);
      expect(sonnet.roles, "the roles of the legacy producer row")
        .toEqual(["coder", "green"]);
      expect(sonnet.tasks, "the tasks of the legacy producer row").toBe(60);
      expect(sonnet.accepted, "the accepted of the legacy producer row").toBe(17);
      expect(sonnet.runs, "the runs of the legacy producer row").toBe(160);
      expect(sonnet.pass, "the pass of the legacy producer row").toBe(106);
      expect(sonnet.fail, "the fail of the legacy producer row").toBe(3);
      expect(sonnet.error, "the error of the legacy producer row").toBe(2);
      expect(sonnet.no_result, "the no-result count of the legacy row").toBe(5);
      expect(sonnet.escapes, "the escapes of the legacy producer row").toBe(1);
      const luna = legacyProducer(doc, "openai/gpt-6-luna");
      expect(luna.routes, "the legacy producer row of gpt-6-luna")
        .toEqual(["openai/gpt-6-luna#high", "openai/gpt-6-luna#medium"]);
      expect(luna.tasks, "the tasks of the legacy producer row of gpt-6-luna")
        .toBe(21);
      expect(luna.accepted, "the accepted of the legacy gpt-6-luna row").toBe(6);
      const checker = legacyChecker(doc, "claude-agent/sonnet");
      expect(checker.routes, "the legacy checker row keeps its route")
        .toEqual(["claude-agent/sonnet#high"]);
      expect(checker.runs, "the runs of the legacy checker row").toBe(8);
      expect(checker.pass, "the pass of the legacy checker row").toBe(7);
      expect(checker.fail, "the fail of the legacy checker row").toBe(1);
      expect(checker.escapes, "the escapes of the legacy checker row").toBe(2);
    });
  });

  it("FR-2: the by-role table and the top block keep their rows", async () => {
    await check("FR-2 the unchanged by-role and top blocks", () => {
      const doc = runTool();
      const green = (doc.by_role as Json).green as Json[];
      const sonnet = green.filter((row) => row?.model === "claude-agent/sonnet");
      expect(sonnet.length, "one green row for sonnet").toBe(1);
      expect(sonnet[0].routes, "the green row keeps both routes")
        .toEqual(["claude-agent/sonnet#high", "claude-agent/sonnet#xhigh"]);
      expect(sonnet[0].tasks, "the tasks of the green row").toBe(52);
      expect(sonnet[0].accepted, "the accepted of the green row").toBe(14);
      expect(sonnet[0].runs, "the runs of the green row").toBe(150);
      const top = doc.top as Json[];
      expect(top.length, "the top block holds ten role lines").toBe(10);
      const coverage = doc.coverage as Json;
      expect(coverage.rows, "the footer row count").toBe(11);
      expect(coverage.routes, "the footer route count").toBe(6);
      expect(coverage.unknown_rows, "the unknown row count").toBe(0);
      expect(coverage.escapes_total, "the escape total").toBe(2);
    });
  });
});
