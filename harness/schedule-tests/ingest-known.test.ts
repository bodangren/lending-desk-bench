/**
 * Red tests for FR-3: the ingest adds the field `known` to each producer row
 * of `ra-outcomes`.
 *
 * Every database is a fixture under the system temp folder. The outcomes
 * database is built through `outcomes_db` itself. The OpenCode database is
 * a fixture SQLite file with the two tables the task reader needs. The live
 * outcomes database and the live OpenCode database are never read.
 *
 * The child env holds no `BENCH_TRACK` and no `NODE_OPTIONS` (A11). No case
 * reads the network or calls a model.
 *
 * The task list of the fixture holds three tasks of one route and one role.
 * The work rounds of tasks 1.1 and 1.2 end with `RESULT: PASS`, so the task
 * list field `known` is true for two tasks; task 1.3 ends with no verdict.
 * One task has a PASS acceptance and one task has a FAIL gate. The expected
 * counts are tasks 3, known 2, accepted 1. The case holds under both the old
 * gate-list rule and the new task-list field rule; the FR-1 case below is the
 * one that separates them.
 */
import { spawnSync } from "node:child_process";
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

const ROOT = resolve(import.meta.dirname, "../..");
const HARNESS = join(ROOT, "harness");
const SOURCE = join(HARNESS, "model-guide");
const INGEST_PY = join(SOURCE, "ingest.py");
const REFERENCE = join(SOURCE, "data/ra-outcomes-2026-11-17.json");
// The one external checkout path. The test passes it through the env seam.
const JOBS = "/home/daniebo/Desktop/advantage-pr/scripts/jobs";
const DATE = "2026-12-10";
const ROUTE = "opencode-go/test-model#high";
const ROLE = "green";
const TRACK = "demo-track";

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

function folder(tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `ingest-known-${tag}-`));
  roots.push(dir);
  return dir;
}

/** The child env holds no BENCH_TRACK and no NODE_OPTIONS (A11). */
function childEnv(values: Record<string, string>): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: process.env.HOME ?? "/tmp",
    TMPDIR: process.env.TMPDIR ?? "/tmp",
    NO_COLOR: "1",
    ...values,
  };
}

/** Build the outcomes database through outcomes_db itself. */
function newOutcomesDb(path: string): void {
  const code = `
import json, sys
sys.path.insert(0, sys.argv[2])
import outcomes_db
con = outcomes_db.connect(sys.argv[1])
con.execute(
    "INSERT INTO runs (started_at, role, route, result) VALUES (?,?,?,?)",
    ("2026-12-10T00:00:00Z", ${JSON.stringify(ROLE)}, ${JSON.stringify(ROUTE)}, "pass"))
con.commit()
con.close()
`;
  const r = spawnSync("python3", ["-c", code, path, JOBS], {
    env: childEnv({}), encoding: "utf8", timeout: 60_000,
  });
  expect(r.status, `the outcomes fixture database: ${r.stderr}`).toBe(0);
}

interface Session {
  id: string;
  agent: string;
  title: string;
  created: number;
  data: Json;
}

/** The work message of one task: the model gives the first route.
 *
 * With a verdict, the last assistant message ends with `RESULT: <verdict>`.
 * `outcomes_tasks.py` reads that form and writes the task list field `known`
 * true for the task. Without a verdict, the round ends with no verdict. */
function workMessage(verdict?: string): Json {
  return {
    model: { providerID: "opencode-go", id: "test-model", variant: "high" },
    tokens: { input: 1000, output: 500 },
    content: [{
      type: "text",
      text: verdict ? `the work is done\nRESULT: ${verdict}` : "the work is done",
    }],
  };
}

/** The verdict message of one gate session. */
function verdictMessage(verdict: string): Json {
  return {
    tokens: { input: 10, output: 5 },
    content: [{ type: "text", text: `RESULT: ${verdict}` }],
  };
}

/** Build the OpenCode fixture database: three tasks, one route, one role. */
function newOpenCodeDb(path: string, sessions: Session[]): void {
  const code = `
import json, sqlite3, sys
con = sqlite3.connect(sys.argv[1])
con.execute("CREATE TABLE session_v2 (id TEXT PRIMARY KEY, agent TEXT, "
            "title TEXT, time_created INTEGER, directory TEXT, parent_id TEXT)")
con.execute("CREATE TABLE session_message (id INTEGER PRIMARY KEY AUTOINCREMENT, "
            "session_id TEXT, seq INTEGER, time_created INTEGER, type TEXT, data TEXT)")
for item in json.loads(sys.argv[2]):
    con.execute("INSERT INTO session_v2 (id, agent, title, time_created, directory, "
                "parent_id) VALUES (?,?,?,?,?,?)",
                (item["id"], item["agent"], item["title"], item["created"],
                 "/tmp/ingest-known-fixture", None))
    con.execute("INSERT INTO session_message (session_id, seq, time_created, type, "
                "data) VALUES (?,?,?,?,?)",
                (item["id"], 1, item["created"], "assistant",
                 json.dumps(item["data"])))
con.commit()
con.close()
`;
  const r = spawnSync("python3", ["-c", code, path, JSON.stringify(sessions)], {
    env: childEnv({}), encoding: "utf8", timeout: 60_000,
  });
  expect(r.status, `the opencode fixture database: ${r.stderr}`).toBe(0);
}

interface Fixture {
  root: string;
  db: string;
  opencode: string;
  aa: string;
  routes: string;
}

function fixture(tag: string): Fixture {
  const root = folder(tag);
  const db = join(root, "outcomes.sqlite");
  const opencode = join(root, "opencode.sqlite");
  const aa = join(root, "aa.json");
  const routes = join(root, "routes.json");
  newOutcomesDb(db);
  const now = Date.now();
  const sessions: Session[] = [
    {
      id: "work-1", agent: "measure-jr-green",
      title: `Green · P1 1.1 · ${TRACK}`,
      created: now - 300_000, data: workMessage("PASS"),
    },
    {
      id: "accept-1", agent: "measure-phase-acceptance",
      title: `Acceptance · P1 1.1 · ${TRACK}`,
      created: now - 200_000, data: verdictMessage("PASS"),
    },
    {
      id: "work-2", agent: "measure-jr-green",
      title: `Green · P1 1.2 · ${TRACK}`,
      created: now - 290_000, data: workMessage("PASS"),
    },
    {
      id: "gate-2", agent: "measure-adversarial-testing",
      title: `Adversarial · P1 1.2 · ${TRACK}`,
      created: now - 190_000, data: verdictMessage("FAIL"),
    },
    {
      id: "work-3", agent: "measure-jr-green",
      title: `Green · P1 1.3 · ${TRACK}`,
      created: now - 280_000, data: workMessage(),
    },
  ];
  newOpenCodeDb(opencode, sessions);
  writeFileSync(aa, `${JSON.stringify({
    schema: 1,
    models: { "test-model": { netScore: 1, aliases: [], source: "local" } },
  })}\n`);
  writeFileSync(routes, `${JSON.stringify({
    allowedRoutes: [ROUTE], orchestratorRoutes: [ROUTE],
  })}\n`);
  return { root, db, opencode, aa, routes };
}

function envFor(f: Fixture): NodeJS.ProcessEnv {
  return childEnv({
    RA_QUOTA_OUTCOMES: f.db,
    OUTCOMES_OPENCODE_DB: f.opencode,
    INGEST_OUTCOMES_JOBS: JOBS,
    INGEST_AA_SOURCE: f.aa,
    INGEST_ROUTES_CONFIG: f.routes,
    INGEST_SCHEMA_REFERENCE: REFERENCE,
    INGEST_DATE: DATE,
  });
}

/** Run the ingest and return the producer rows of the dated export. */
function runIngest(f: Fixture): Json[] {
  const out = join(f.root, "out");
  const r = spawnSync("python3", [INGEST_PY, "--dry-run", "--out", out], {
    env: envFor(f), encoding: "utf8", timeout: 180_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  expect(r.status, `the ingest: ${r.stdout}\n${r.stderr}`).toBe(0);
  const file = join(out, `ra-outcomes-${DATE}.json`);
  expect(existsSync(file), "the ingest writes the dated export").toBe(true);
  const rows = JSON.parse(readFileSync(file, "utf8")) as Json[];
  return rows.filter((row) => row?.kind === "producer");
}

describe("FR-3: the ingest counts the known tasks", () => {
  it("FR-3: the producer row holds the known count of the task list", async () => {
    await check("FR-3 the known count", () => {
      const rows = runIngest(fixture("known"));
      expect(rows.length, `the producer rows: ${rows.length}`).toBe(1);
      const row = rows[0];
      expect(row.route, "the route of the producer row").toBe(ROUTE);
      expect(row.role, "the role of the producer row").toBe(ROLE);
      expect(row.tasks, "the task count of the producer row").toBe(3);
      expect(row.known, "the known count of the producer row").toBe(2);
      expect(row.accepted, "the accepted count of the producer row").toBe(1);
      expect(
        row.accepted <= row.known && row.known <= row.tasks,
        `the order of the counts: ${row.accepted} ${row.known} ${row.tasks}`,
      ).toBe(true);
    });
  });

  it("FR-3: the schema check accepts the new key", async () => {
    await check("FR-3 the allowed fields", () => {
      const code = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("ingest", sys.argv[1])
ingest = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ingest)
print(json.dumps(sorted(ingest.allowed_fields())))
`;
      const r = spawnSync("python3", ["-c", code, INGEST_PY], {
        env: childEnv({ INGEST_SCHEMA_REFERENCE: REFERENCE }),
        encoding: "utf8", timeout: 60_000,
      });
      expect(r.status, `allowed_fields: ${r.stdout}\n${r.stderr}`).toBe(0);
      const fields = JSON.parse(r.stdout) as string[];
      expect(fields, "the allowed field list").toContain("known");
    });
  });

  it("FR-3: an old producer row without the known key passes the schema check", async () => {
    await check("FR-3 the old producer row", () => {
      const code = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("ingest", sys.argv[1])
ingest = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ingest)
with open(sys.argv[2], encoding="utf-8") as handle:
    rows = json.load(handle)
kept, skipped, mapped = ingest.normalize_routes(rows)
ingest.check_rows(kept)
producers = [row for row in kept if row.get("kind") == "producer"]
print(json.dumps({"rows": len(rows), "producers": len(producers),
                  "known": sum(1 for row in producers if "known" in row)}))
`;
      const r = spawnSync("python3", ["-c", code, INGEST_PY, REFERENCE], {
        env: childEnv({ INGEST_SCHEMA_REFERENCE: REFERENCE }),
        encoding: "utf8", timeout: 60_000,
      });
      expect(r.status, `the old rows: ${r.stdout}\n${r.stderr}`).toBe(0);
      const report = JSON.parse(r.stdout) as Json;
      expect(report.producers, "the old producer rows").toBeGreaterThan(0);
      expect(report.known, "the old producer rows hold no known key").toBe(0);
    });
  });
});

describe("FR-1: the known rule of the task list", () => {
  // The fixture separates the old and the new rule. Task A is not known but
  // holds a PASS verdict: the old gate-list rule counts it. Task B is known
  // and holds a FAIL verdict: both rules count it. The old rule reads 2; the
  // task-list field reads 1.
  const TASKS = [
    {
      track: TRACK,
      phase: "Phase 1",
      task: "1.1",
      role: ROLE,
      first_route: ROUTE,
      accepted: false,
      known: false,
      gates: [{ verdict: "PASS" }],
    },
    {
      track: TRACK,
      phase: "Phase 1",
      task: "1.2",
      role: ROLE,
      first_route: ROUTE,
      accepted: false,
      known: true,
      gates: [{ verdict: "FAIL" }],
    },
  ];

  it("FR-1: task_counts counts a task as known from the task list field", async () => {
    await check("FR-1 the known field decides", () => {
      const code = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("ingest", sys.argv[1])
ingest = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ingest)
tasks = json.loads(sys.argv[2])
counts = ingest.task_counts(tasks)
print(json.dumps([[route, role, value] for (route, role), value in counts.items()]))
`;
      const r = spawnSync("python3", ["-c", code, INGEST_PY, JSON.stringify(TASKS)], {
        env: childEnv({}), encoding: "utf8", timeout: 60_000,
      });
      expect(r.status, `task_counts: ${r.stdout}\n${r.stderr}`).toBe(0);
      const counts = JSON.parse(r.stdout) as Array<[string, string, Json]>;
      const found = counts.find(([route, role]) => route === ROUTE && role === ROLE);
      expect(found, `the group of ${ROUTE} and ${ROLE}: ${r.stdout}`).toBeTruthy();
      const item = found![2];
      expect(item.tasks, "the task count").toBe(2);
      expect(item.known, "the known count of the task list field").toBe(1);
    });
  });
});
