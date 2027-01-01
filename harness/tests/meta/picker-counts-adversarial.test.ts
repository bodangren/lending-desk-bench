/**
 * Adversarial cases for track picker_counts_20261212 (plan task 3.2).
 *
 * They cover section 6 of the test strategy and more boundary forms of the
 * two rules of the track:
 *
 * - FR-2 and FR-3: the inferred filter of `read_outcomes_db` in
 *   `harness/export-evidence.py`. A run is an inferred row when its `notes`
 *   value starts at character 1 with the exact text `inferred:`. The match
 *   is case sensitive.
 * - FR-1: the known rule of `task_counts` in `harness/model-guide/ingest.py`.
 *   A task is known when the field `known` is the value `True`.
 *
 * Every database is a fixture under the system temp folder. Each exporter
 * run works on a scratch Git repository with fixture copies. No case reads
 * the live outcomes database, the live evidence file, HOME, or the network.
 * No case calls a model.
 *
 * The FR-1 cases load `ingest.py` with `importlib`, as the Red case does.
 * One case runs the real ingest on a fixture outcomes database and a fixture
 * OpenCode database, through the same env seams as `ingest-known.test.ts`.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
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
const REAL_WORK_TS = resolve(HARNESS, "model-guide/real-work.ts");
const INGEST_PY = resolve(HARNESS, "model-guide/ingest.py");
const REFERENCE = resolve(HARNESS, "model-guide/data/ra-outcomes-2026-11-17.json");
const JOBS = process.env.INGEST_OUTCOMES_JOBS || spawnSync("python3", [
  "-I", "-c", "import runpy, sys; print(runpy.run_path(sys.argv[1])['JOBS_DEFAULT'])", INGEST_PY,
], { encoding: "utf8" }).stdout.trim();
const CLOCK: string = (JSON.parse(readFileSync(join(FIX, "expected.json"), "utf8")) as Json).clock;
const FIVE_COLUMNS = ["id", "result", "role", "route", "started_at"];

type Json = Record<string, any>;
type Row = Json;

const ROOTS: string[] = [];
afterAll(() => {
  for (const root of ROOTS) rmSync(root, { recursive: true, force: true });
});

function childEnv(home: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  // The child env holds no BENCH_TRACK and no NODE_OPTIONS (A11).
  return { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8", HOME: home, ...extra };
}

interface Scratch {
  repo: string;
  home: string;
  outDir: string;
  inputs: string;
  head: string;
}

function git(repo: string, args: string[]): string {
  const home = join(dirname(repo), "home");
  const res = spawnSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      LANG: "C.UTF-8",
      HOME: home,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
      GIT_CONFIG_SYSTEM: join(home, ".gitconfig-system"),
    },
  });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr} ${res.stdout}`);
  return String(res.stdout).trim();
}

/** A clean scratch repo with the fixture copies that the exporter reads. `overrides` replaces fixture files. */
function makeScratch(overrides: Record<string, unknown> = {}): Scratch {
  const root = mkdtempSync(join(tmpdir(), "picker-counts-adv-"));
  ROOTS.push(root);
  const repo = join(root, "repo");
  const home = join(root, "home");
  const outDir = join(root, "out");
  const inputs = join(root, "inputs");
  mkdirSync(join(repo, "docs/assets/data"), { recursive: true });
  mkdirSync(join(repo, "harness/model-guide"), { recursive: true });
  mkdirSync(join(home, ".config/ra-quota"), { recursive: true });
  mkdirSync(outDir, { recursive: true });
  mkdirSync(inputs, { recursive: true });
  cpSync(EXPORTER, join(repo, "harness/export-evidence.py"));
  cpSync(REAL_WORK_TS, join(repo, "harness/model-guide/real-work.ts"));
  cpSync(resolve(HARNESS, "revisions.ts"), join(repo, "harness/revisions.ts"));
  cpSync(join(FIX, "runs"), join(repo, "runs"), { recursive: true });
  try {
    symlinkSync(resolve(HARNESS, "node_modules"), join(repo, "harness/node_modules"), "dir");
  } catch {
    // A link failure affects the run_check differential cases of other files only.
  }
  const copies: Record<string, string> = {
    "docs/assets/data/benchmark.json": "benchmark.json",
    "docs/assets/data/tracks.json": "tracks.json",
    "docs/assets/data/review.json": "review.json",
    "docs/assets/data/real-work.json": "real-work.json",
    "harness/model-guide/routes.json": "model-guide-routes.json",
  };
  for (const [rel, name] of Object.entries(copies)) cpSync(join(FIX, name), join(repo, rel));
  cpSync(join(FIX, "routes.json"), join(home, ".config/ra-quota/routes.json"));
  for (const [rel, value] of Object.entries(overrides)) {
    writeFileSync(join(repo, rel), `${JSON.stringify(value, null, 2)}\n`);
  }
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "adversarial@example.invalid"]);
  git(repo, ["config", "user.name", "Adversarial Fixture"]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "fixture inputs"]);
  return { repo, home, outDir, inputs, head: git(repo, ["rev-parse", "HEAD"]) };
}

interface RunInput {
  id: number;
  role: string;
  route: string;
  result: string | null;
  date: string;
  /** Undefined writes NULL. A number stays a number. */
  notes?: string | number | null;
}

function run(id: number, role: string, route: string, result: string, date: string, notes?: string | number | null): RunInput {
  return { id, role, route, result, date, notes };
}

/** Runs of one route: the first `passCount` pass, the other runs fail. */
function batch(
  firstId: number,
  route: string,
  passCount: number,
  failCount: number,
  date: string,
  notes?: string | number | null,
  role = "red",
): RunInput[] {
  return Array.from({ length: passCount + failCount }, (_, i) =>
    run(firstId + i, role, route, i < passCount ? "pass" : "fail", date, notes));
}

/** Build the fixture outcomes database. `notesColumn` false builds the table without that column. */
function buildDb(dbPath: string, runs: RunInput[], options: { notesColumn?: boolean } = {}): void {
  const withNotes = options.notesColumn !== false;
  const script = [
    "import json, sqlite3, sys",
    "db = sys.argv[1]",
    "with_notes = sys.argv[2] == '1'",
    "runs = json.load(sys.stdin)",
    "con = sqlite3.connect(db)",
    "columns = ['id INTEGER PRIMARY KEY', 'started_at TEXT', 'role TEXT', 'route TEXT',",
    "           'result TEXT', 'ended_at TEXT', 'plan TEXT', 'directory TEXT',",
    "           'session_id TEXT', 'task_tag TEXT'] + (['notes TEXT'] if with_notes else [])",
    "con.execute('CREATE TABLE runs (' + ', '.join(columns) + ')')",
    "for r in runs:",
    "    values = [r['id'], r['date'] + 'T10:00:00Z', r['role'], r['route'], r['result'],",
    "              '2029-01-01T00:00:00Z', 'PLAN-POISON-%s' % r['id'],",
    "              '/private/DIR-POISON-%s' % r['id'], 'SESSION-POISON-%s' % r['id'],",
    "              'TAG-POISON-%s' % r['id']]",
    "    if with_notes:",
    "        values.append(r['notes'])",
    "    con.execute('INSERT INTO runs VALUES (' + ','.join('?' * len(values)) + ')', values)",
    "con.commit(); con.close()",
  ].join("\n");
  const res = spawnSync("python3", ["-I", "-c", script, dbPath, withNotes ? "1" : "0"], {
    encoding: "utf8",
    timeout: 60_000,
    input: JSON.stringify(runs),
  });
  if (res.status !== 0) throw new Error(`outcomes db builder failed: ${res.stderr}`);
}

function buildRunCheckDb(dbPath: string, rows: Array<[number, string, number]>): void {
  const script = [
    "import json, sqlite3, sys",
    "con = sqlite3.connect(sys.argv[1])",
    "con.execute('CREATE TABLE run_check (run_id INTEGER, state TEXT, left_pick INTEGER, ran_on TEXT)')",
    "for r in json.load(sys.stdin):",
    "    con.execute('INSERT INTO run_check VALUES (?,?,?,?)', (r[0], r[1], r[2], None))",
    "con.commit(); con.close()",
  ].join("\n");
  const res = spawnSync("python3", ["-I", "-c", script, dbPath], { encoding: "utf8", timeout: 60_000, input: JSON.stringify(rows) });
  if (res.status !== 0) throw new Error(`run_check db builder failed: ${res.stderr}`);
}

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  out: string;
}

let OUT_COUNTER = 0;

/** Run the real exporter as a child process on the scratch repo. */
function exportDb(scratch: Scratch, dbPath: string | null | undefined, extraArgs: string[] = []): RunResult {
  OUT_COUNTER += 1;
  const out = join(scratch.outDir, `evidence-adv-${OUT_COUNTER}.json`);
  const flagArgs = dbPath === null ? [] : ["--outcomes-db", dbPath];
  const res = spawnSync(
    "python3",
    [
      "harness/export-evidence.py", "--out", out, "--clock", String(CLOCK),
      "--bench-commit", scratch.head, "--catalog", join(FIX, "catalog.json"), ...flagArgs, ...extraArgs,
    ],
    { cwd: scratch.repo, env: childEnv(scratch.home), encoding: "utf8", timeout: 120_000 },
  );
  return { status: res.status, stdout: String(res.stdout ?? ""), stderr: String(res.stderr ?? ""), out };
}

function goodDoc(result: RunResult, label: string): Json {
  expect(result.status, `${label}: the exporter must exit 0; stdout=${result.stdout} stderr=${result.stderr}`).toBe(0);
  expect(existsSync(result.out), `${label}: the exporter must write the file`).toBe(true);
  return JSON.parse(readFileSync(result.out, "utf8")) as Json;
}

function rowsOf(doc: Json): Row[] {
  return Array.isArray(doc?.rows) ? (doc.rows as Row[]) : [];
}

function keyIs(row: Row, key: string): boolean {
  return String(row?.model?.key ?? "") === key;
}

/** The decided outcome row of one key and role type. Returns null when the row is absent. */
function decidedRow(doc: Json, key: string, roleType: string): Row | null {
  const found = rowsOf(doc).filter((r) => r.area === "real_work" && keyIs(r, key) && r.role_type === roleType && "decided" in r);
  expect(found.length, `the decided rows of ${key} and ${roleType}: ${found.length}`).toBeLessThanOrEqual(1);
  return found[0] ?? null;
}

function needRow(doc: Json, key: string, roleType: string, label: string): Row {
  const row = decidedRow(doc, key, roleType);
  expect(row, `${label}: the decided row of ${key} and ${roleType} must exist`).not.toBeNull();
  return row!;
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** Run Python code that loads one product file with importlib. */
function loadModule(
  file: string,
  body: string[],
  args: string[] = [],
): { status: number | null; stdout: string; stderr: string } {
  const code = [
    "import importlib.util, json, sys",
    "spec = importlib.util.spec_from_file_location('product', sys.argv[1])",
    "mod = importlib.util.module_from_spec(spec)",
    "sys.argv = sys.argv[1:]",
    "spec.loader.exec_module(mod)",
    ...body,
  ].join("\n");
  const home = mkdtempSync(join(tmpdir(), "picker-counts-adv-home-"));
  ROOTS.push(home);
  const res = spawnSync("python3", ["-c", code, file, ...args], { env: childEnv(home), encoding: "utf8", timeout: 60_000 });
  return { status: res.status, stdout: String(res.stdout ?? ""), stderr: String(res.stderr ?? "") };
}

/** `task_counts` of the real ingest file on a hand-written task list. */
function taskCounts(tasks: unknown[]): Record<string, { tasks: number; known: number }> {
  const r = loadModule(INGEST_PY, [
    "counts = mod.task_counts(json.loads(sys.argv[2]))",
    "print(json.dumps({'|'.join(key): value for key, value in counts.items()}))",
  ], [INGEST_PY, JSON.stringify(tasks)]);
  expect(r.status, `task_counts: ${r.stdout}\n${r.stderr}`).toBe(0);
  return JSON.parse(r.stdout) as Record<string, { tasks: number; known: number }>;
}

describe("ADV-PC-1 the inferred filter on each note form (FR-2, strategy section 6)", () => {
  // Each form builds one group of its own route. The group holds 10 pass runs
  // with the note form and 10 NULL-note fail runs. A dropped form reads
  // decided 10, pass 0, fail 10, rate 0. A kept form reads decided 20,
  // pass 10, fail 10, rate 0.5.
  //
  // The case is falsified by: a case-insensitive match (the capital forms), a
  // trimmed match (the leading-space forms), a missing coalesce (the NULL
  // form), a LIKE match (the percent and the quote forms), a prefix shorter
  // than 9 characters (the form without a colon), or a Unicode fold (the two
  // look-alike forms).
  const FORMS: Array<{ name: string; notes: string | number | null; kept: boolean }> = [
    { name: "inferred: of exactly 9 characters", notes: "inferred:", kept: false },
    { name: "the note text of the spec", notes: "inferred: closed by close-runs: the caller reports pass", kept: false },
    { name: "inferred: and one space", notes: "inferred: ", kept: false },
    { name: "inferred: then a newline", notes: "inferred:\nclosed by close-runs", kept: false },
    { name: "a note of 100,009 characters that starts with inferred:", notes: `inferred: ${"x".repeat(100_000)}`, kept: false },
    { name: "inferred: with a quote, a percent sign and an underscore", notes: `inferred: it's 100% _done_ "quoted"; -- x' OR '1'='1`, kept: false },
    { name: "a leading space", notes: " inferred: closed by close-runs", kept: true },
    { name: "a leading tab", notes: "\tinferred: closed by close-runs", kept: true },
    { name: "a leading newline", notes: "\ninferred: closed by close-runs", kept: true },
    { name: "the empty string", notes: "", kept: true },
    { name: "NULL", notes: null, kept: true },
    { name: "Inferred:", notes: "Inferred: closed by close-runs", kept: true },
    { name: "INFERRED:", notes: "INFERRED: closed by close-runs", kept: true },
    { name: "iNfErReD:", notes: "iNfErReD: closed by close-runs", kept: true },
    { name: "inferred with a full-width colon", notes: "inferred：closed by close-runs", kept: true },
    { name: "inferred with a Cyrillic i and a colon", notes: "іnferred:closed by close-runs", kept: true },
    { name: "inferred with no colon", notes: "inferred closed by close-runs", kept: true },
    { name: "a quote and the text inferred: after other text", notes: "the note 'inferred:' was removed", kept: true },
    { name: "a percent sign before and after inferred:", notes: "%inferred:%", kept: true },
    { name: "an underscore in the place of one letter", notes: "infer_ed: closed by close-runs", kept: true },
    { name: "a quote, a percent sign and an underscore with no prefix", notes: `it's 100% _done_ "quoted"; -- x' OR '1'='1`, kept: true },
    { name: "the number 0 in the notes column", notes: 0, kept: true },
    { name: "the number 5 in the notes column", notes: 5, kept: true },
  ];

  it("ADV-PC-1 each note form is dropped or kept by the exact prefix rule", () => {
    const runs: RunInput[] = [];
    let nextId = 1;
    FORMS.forEach((form, at) => {
      const route = `prov/pc-form-${String(at).padStart(2, "0")}#high`;
      runs.push(...batch(nextId, route, 10, 0, "2026-12-02", form.notes));
      runs.push(...batch(nextId + 10, route, 0, 10, "2026-12-02", null));
      nextId += 20;
    });
    const scratch = makeScratch();
    const dbPath = join(scratch.inputs, "forms.sqlite");
    buildDb(dbPath, runs);
    const doc = goodDoc(exportDb(scratch, dbPath), "ADV-PC-1");
    // The table must hold both kinds of form, or the case proves nothing.
    expect(FORMS.filter((f) => !f.kept).length).toBeGreaterThan(5);
    expect(FORMS.filter((f) => f.kept).length).toBeGreaterThan(10);
    const failures: string[] = [];
    FORMS.forEach((form, at) => {
      const key = `pc-form-${String(at).padStart(2, "0")}`;
      const row = needRow(doc, key, "tests", `ADV-PC-1 form ${at}`);
      const want = form.kept
        ? { decided: 20, pass: 10, fail: 10, pass_rate: 0.5 }
        : { decided: 10, pass: 0, fail: 10, pass_rate: 0 };
      for (const [field, value] of Object.entries(want)) {
        if (row[field] !== value) {
          failures.push(`${form.name}: ${field} reads ${row[field]}, expected ${value} (kept ${form.kept})`);
        }
      }
    });
    expect(failures, "ADV-PC-1: each note form must follow the exact prefix rule").toEqual([]);
  });
});

describe("ADV-PC-2 a database where every run is inferred", () => {
  it("ADV-PC-2 the exporter exits 0, writes the file, and gives no decided row", () => {
    const scratch = makeScratch();
    const dbPath = join(scratch.inputs, "all-inferred.sqlite");
    const runs: RunInput[] = [
      ...batch(1, "prov/pc-all-a#high", 20, 0, "2026-12-02", "inferred: closed by close-runs: the caller reports pass"),
      ...batch(101, "prov/pc-all-b#low", 0, 20, "2026-12-02", "inferred: closed by close-runs: the caller reports fail", "review-a"),
    ];
    buildDb(dbPath, runs);
    // The previous file holds decided rows of other keys, as the daily job does.
    const result = exportDb(scratch, dbPath, ["--previous", join(FIX, "previous-rev3.json")]);
    const doc = goodDoc(result, "ADV-PC-2");
    expect(doc.schema).toBe("bench-evidence/1");
    expect(doc.revision).toBe(4);
    const left = rowsOf(doc).filter((r) => keyIs(r, "pc-all-a") || keyIs(r, "pc-all-b"));
    expect(left, "ADV-PC-2: a group with inferred runs only gets no row").toEqual([]);
    const decidedSum = rowsOf(doc)
      .filter((r) => (keyIs(r, "pc-all-a") || keyIs(r, "pc-all-b")) && typeof r.decided === "number")
      .reduce((sum, r) => sum + r.decided, 0);
    expect(decidedSum, "ADV-PC-2: the decided count of the two groups reads 0").toBe(0);
    const text = readFileSync(result.out, "utf8");
    for (const needle of ["inferred", "close-runs", '"notes"']) {
      expect(text, `ADV-PC-2: the file must hold no ${needle}`).not.toContain(needle);
      expect(`${result.stdout}${result.stderr}`, `ADV-PC-2: the exporter output must hold no ${needle}`).not.toContain(needle);
    }
    expect(result.stderr).toContain("outcomes: excluded decided runs: route_shape=0 left_pick=0");
  });

  it("ADV-PC-2 read_outcomes_db returns no row for a database of inferred runs only", () => {
    const dir = mkdtempSync(join(tmpdir(), "picker-counts-adv-direct-"));
    ROOTS.push(dir);
    const dbPath = join(dir, "direct.sqlite");
    buildDb(dbPath, batch(1, "prov/pc-direct#high", 12, 3, "2026-12-02", "inferred: closed by close-runs"));
    const r = loadModule(EXPORTER, ["print(json.dumps(mod.read_outcomes_db(sys.argv[2])))"], [EXPORTER, dbPath]);
    expect(r.status, `read_outcomes_db: ${r.stdout}\n${r.stderr}`).toBe(0);
    expect(JSON.parse(r.stdout), "ADV-PC-2: no row may leave the query").toEqual([]);
  });
});

describe("ADV-PC-3 the ten-run threshold counts the kept runs only", () => {
  it("ADV-PC-3 an inferred run does not help a group reach ten decided runs", () => {
    const runs: RunInput[] = [
      // 9 kept and 1 inferred: the group stays under the threshold.
      ...batch(1, "prov/pc-nine#high", 9, 0, "2026-12-02", null),
      run(10, "red", "prov/pc-nine#high", "pass", "2026-12-02", "inferred: closed by close-runs"),
      // 10 kept and 1 inferred: the row reads 10, not 11.
      ...batch(21, "prov/pc-ten#high", 10, 0, "2026-12-02", null),
      run(31, "red", "prov/pc-ten#high", "fail", "2026-12-02", "inferred: closed by close-runs"),
      // 19 inferred and 1 kept: the group stays under the threshold.
      ...batch(41, "prov/pc-most#high", 19, 0, "2026-12-02", "inferred: closed by close-runs"),
      run(60, "red", "prov/pc-most#high", "pass", "2026-12-02", null),
    ];
    const scratch = makeScratch();
    const dbPath = join(scratch.inputs, "threshold.sqlite");
    buildDb(dbPath, runs);
    const doc = goodDoc(exportDb(scratch, dbPath), "ADV-PC-3");
    expect(decidedRow(doc, "pc-nine", "tests"), "ADV-PC-3: 9 kept runs give no row").toBeNull();
    expect(decidedRow(doc, "pc-most", "tests"), "ADV-PC-3: 1 kept run gives no row").toBeNull();
    const ten = needRow(doc, "pc-ten", "tests", "ADV-PC-3");
    expect(ten.decided).toBe(10);
    expect(ten.pass).toBe(10);
    expect(ten.fail).toBe(0);
  });
});

describe("ADV-PC-4 groups where half the runs are inferred", () => {
  it("ADV-PC-4 the decided count, the pass rate, the routes and the window use the kept rows only", () => {
    const note = "inferred: closed by close-runs: the caller reports pass";
    const runs: RunInput[] = [
      // Tests group of key pc-half. The kept runs sit on 2026-12-02.
      ...batch(1, "prov/pc-half#high", 6, 4, "2026-12-02", null),
      // The inferred runs pass and sit on the later date 2026-12-09.
      ...batch(11, "prov/pc-half#high", 10, 0, "2026-12-09", note),
      // A second provider of the same key holds inferred runs only.
      ...batch(21, "other/pc-half#high", 10, 0, "2026-12-09", note),
      // Review group of the same key: 2 pass and 8 fail kept, 10 inferred passes.
      ...batch(31, "prov/pc-half#high", 2, 8, "2026-12-02", null, "review-a"),
      ...batch(41, "prov/pc-half#high", 10, 0, "2026-12-09", note, "review-a"),
    ];
    const scratch = makeScratch();
    const dbPath = join(scratch.inputs, "half.sqlite");
    buildDb(dbPath, runs);
    const doc = goodDoc(exportDb(scratch, dbPath), "ADV-PC-4");
    const tests = needRow(doc, "pc-half", "tests", "ADV-PC-4");
    // With the inferred runs the group reads decided 30, pass 26 and rate 0.8667.
    expect(tests.decided, "ADV-PC-4 tests: decided counts the kept runs only").toBe(10);
    expect(tests.pass).toBe(6);
    expect(tests.fail).toBe(4);
    expect(tests.pass_rate).toBe(0.6);
    expect(Number(tests.runs_checked) + Number(tests.runs_unchecked)).toBe(10);
    // A provider with inferred runs only is not a route of the row.
    expect(tests.routes).toEqual(["prov/pc-half#high"]);
    expect(tests.providers).toEqual(["prov"]);
    expect(tests.roles).toEqual(["red"]);
    // The later dates of the inferred runs do not reach the window.
    expect(tests.window).toEqual({ from: "2026-12-02", to: "2026-12-02" });
    expect(tests.evidence_date).toBe("2026-12-02");
    const review = needRow(doc, "pc-half", "review", "ADV-PC-4");
    // With the inferred runs the group reads decided 20, pass 12 and rate 0.6.
    expect(review.decided, "ADV-PC-4 review: decided counts the kept runs only").toBe(10);
    expect(review.pass).toBe(2);
    expect(review.fail).toBe(8);
    expect(review.pass_rate).toBe(0.2);
    expect(review.routes).toEqual(["prov/pc-half#high"]);
    expect(review.window).toEqual({ from: "2026-12-02", to: "2026-12-02" });
  });

  it("ADV-PC-4 a run_check mark on an inferred run does not reach the checked counts or the tally", () => {
    const note = "inferred: closed by close-runs: the caller reports pass";
    const runs: RunInput[] = [
      ...batch(1, "prov/pc-check#high", 10, 0, "2026-12-02", null),
      ...batch(11, "prov/pc-check#high", 10, 0, "2026-12-02", note),
    ];
    const scratch = makeScratch();
    const dbPath = join(scratch.inputs, "check.sqlite");
    const checkDb = join(scratch.inputs, "run-check.sqlite");
    buildDb(dbPath, runs);
    buildRunCheckDb(checkDb, [
      [1, "checked", 0],
      [2, "checked", 0],
      // Marks on inferred runs: one checked run and one left pick.
      [11, "checked", 0],
      [12, "checked", 1],
    ]);
    const result = exportDb(scratch, dbPath, ["--run-check", checkDb]);
    const doc = goodDoc(result, "ADV-PC-4 run_check");
    const row = needRow(doc, "pc-check", "tests", "ADV-PC-4 run_check");
    expect(row.decided).toBe(10);
    expect(row.runs_checked, "ADV-PC-4: a checked mark on an inferred run does not count").toBe(2);
    expect(row.runs_unchecked).toBe(8);
    expect(Number(row.runs_checked) + Number(row.runs_unchecked)).toBe(10);
    // A left pick among the inferred runs is not a kept run, so the tally reads 0.
    expect(result.stderr).toMatch(/left_pick=0 /);
    expect(result.stderr).toMatch(/ran_on_differs=0 /);
  });
});

describe("ADV-PC-5 the notes column does not leave the query (FR-3)", () => {
  const POISONS = ["PC-ADV-POISON-KEPT", "PC-ADV-POISON-DROPPED"];

  it("ADV-PC-5 no notes value reaches the row dict, the file, or the exporter output", () => {
    const dir = mkdtempSync(join(tmpdir(), "picker-counts-adv-leak-"));
    ROOTS.push(dir);
    const dbPath = join(dir, "leak.sqlite");
    buildDb(dbPath, [
      ...batch(1, "prov/pc-leak#high", 10, 0, "2026-12-02", `kept note ${POISONS[0]} it's 100% _done_`),
      ...batch(11, "prov/pc-leak#high", 5, 5, "2026-12-02", `inferred: dropped note ${POISONS[1]}`),
      ...batch(21, "prov/pc-leak#high", 10, 0, "2026-12-02", ""),
      ...batch(31, "prov/pc-leak#high", 10, 0, "2026-12-02", null),
    ]);
    // The direct call proves the shape of each row dict.
    const direct = loadModule(EXPORTER, ["print(json.dumps(mod.read_outcomes_db(sys.argv[2])))"], [EXPORTER, dbPath]);
    expect(direct.status, `read_outcomes_db: ${direct.stdout}\n${direct.stderr}`).toBe(0);
    const dicts = JSON.parse(direct.stdout) as Json[];
    expect(dicts.length, "ADV-PC-5: the 10 dropped runs leave 30 rows").toBe(30);
    for (const item of dicts) {
      expect(Object.keys(item).sort(), "ADV-PC-5: the row dict holds the five columns only").toEqual(FIVE_COLUMNS);
    }
    expect(dicts[0]).toEqual({ id: 1, started_at: "2026-12-02T10:00:00Z", role: "red", route: "prov/pc-leak#high", result: "pass" });
    for (const needle of [...POISONS, "inferred", "notes"]) {
      expect(direct.stdout, `ADV-PC-5: the row dicts must hold no ${needle}`).not.toContain(needle);
      expect(direct.stderr, `ADV-PC-5: stderr must hold no ${needle}`).not.toContain(needle);
    }
    // The exporter run proves the file, the output and the database file.
    const scratch = makeScratch();
    const beforeHash = sha256(dbPath);
    const statOf = (): string => String(spawnSync("stat", ["-c", "%s %Y", dbPath], { encoding: "utf8" }).stdout);
    const beforeStat = statOf();
    const result = exportDb(scratch, dbPath);
    const doc = goodDoc(result, "ADV-PC-5");
    const row = needRow(doc, "pc-leak", "tests", "ADV-PC-5");
    // The 10 dropped runs are 5 passes and 5 fails: each sum stays at 30 and 0.
    expect(row.decided, "ADV-PC-5: the 10 dropped runs do not count").toBe(30);
    expect(row.pass).toBe(30);
    expect(row.fail).toBe(0);
    const text = readFileSync(result.out, "utf8");
    for (const needle of [...POISONS, "inferred", "close-runs", "kept note", '"notes"', "PLAN-POISON", "DIR-POISON", "SESSION-POISON", "TAG-POISON"]) {
      expect(text, `ADV-PC-5: the evidence file must hold no ${needle}`).not.toContain(needle);
      expect(`${result.stdout}${result.stderr}`, `ADV-PC-5: the exporter output must hold no ${needle}`).not.toContain(needle);
    }
    expect(sha256(dbPath), "ADV-PC-5: the database file keeps its hash").toBe(beforeHash);
    expect(statOf(), "ADV-PC-5: the database file keeps its size and mtime").toBe(beforeStat);
    expect(readdirSync(dir).sort(), "ADV-PC-5: the read leaves no journal or WAL file").toEqual(["leak.sqlite"]);
  });
});

describe("ADV-PC-6 a database with no notes column", () => {
  // The query of the spec reads the column `notes`. This case pins what the
  // exporter does on a table without that column: a controlled refusal with
  // exit 2. The same table exported before this track added the filter.
  it("ADV-PC-6 the export refuses with exit 2, names the table, and writes no file", () => {
    const scratch = makeScratch();
    const dbPath = join(scratch.inputs, "old-schema.sqlite");
    buildDb(dbPath, batch(1, "prov/pc-old#high", 10, 0, "2026-12-02", null), { notesColumn: false });
    const refused = exportDb(scratch, dbPath);
    expect(refused.status, `ADV-PC-6: stdout=${refused.stdout} stderr=${refused.stderr}`).toBe(2);
    expect(refused.stderr).toContain("outcomes-db: cannot read table runs");
    expect(refused.stderr).toContain("notes");
    expect(refused.stdout).toBe("");
    expect(existsSync(refused.out), "ADV-PC-6: a refused export writes no file").toBe(false);
    expect(readdirSync(scratch.outDir), "ADV-PC-6: a refused export writes no temp file").toEqual([]);
    // Control: the same database with the column added exports the 10 runs.
    const add = spawnSync("python3", ["-I", "-c", "import sqlite3, sys; con = sqlite3.connect(sys.argv[1]); con.execute('ALTER TABLE runs ADD COLUMN notes TEXT'); con.commit(); con.close()", dbPath], { encoding: "utf8" });
    expect(add.status, `ADV-PC-6 control: ${add.stderr}`).toBe(0);
    const control = goodDoc(exportDb(scratch, dbPath), "ADV-PC-6 control");
    expect(needRow(control, "pc-old", "tests", "ADV-PC-6 control").decided).toBe(10);
  });
});

describe("ADV-PC-7 the known rule of task_counts (FR-1)", () => {
  const ROUTE = "opencode-go/pc-model#high";
  const ROLE = "green";
  const GROUP = `${ROUTE}|${ROLE}`;

  function task(fields: Json): Json {
    return { track: "pc-track", phase: "Phase 1", task: "1.1", role: ROLE, first_route: ROUTE, ...fields };
  }

  it("ADV-PC-7 only the value True counts as known", () => {
    const values: Array<[string, Json | undefined]> = [
      ["False", false],
      ["None", null],
      ["a missing field", undefined],
      ["the string true", "true"],
      ["the string True", "True"],
      ["the number 1", 1],
      ["the number 1.0", 1.0],
      ["an empty list", []],
      ["an empty object", {}],
    ];
    const counts = taskCounts(values.map(([, value]) => task(value === undefined ? { gates: [{ verdict: "PASS" }] } : { known: value, gates: [{ verdict: "PASS" }] })));
    expect(counts[GROUP], `the group of the fixture: ${JSON.stringify(counts)}`).toBeTruthy();
    // The old gate-list rule reads 9 on this list: each task holds a PASS gate.
    expect(counts[GROUP].tasks).toBe(9);
    expect(counts[GROUP].known, "ADV-PC-7: no value beside True is known").toBe(0);
  });

  it("ADV-PC-7 a known task with accepted false and no gate counts as known", () => {
    const counts = taskCounts([
      task({ known: true, accepted: false, gates: [] }),
      task({ known: true, accepted: false, gates: [{ verdict: "FAIL" }] }),
    ]);
    expect(counts[GROUP]).toEqual({ tasks: 2, known: 2 });
    // The same FAIL gate on a task that is not known reads 0: the gate list does not decide.
    const other = taskCounts([task({ known: false, accepted: false, gates: [{ verdict: "FAIL" }] })]);
    expect(other[GROUP]).toEqual({ tasks: 1, known: 0 });
  });

  it("ADV-PC-7 an empty task list, a list of non-dict items and a task without a role string give no group", () => {
    expect(taskCounts([])).toEqual({});
    expect(taskCounts(["task", 7, null, []] as unknown[])).toEqual({});
    expect(taskCounts([task({ role: 5, known: true })])).toEqual({});
  });

  it("ADV-PC-7 apply_known writes known 0 to a group with no known task and no field to a group without tasks", () => {
    const tasks = JSON.stringify([task({ known: false, accepted: true, gates: [] })]);
    const keys = loadModule(INGEST_PY, [
      "rows = [{'kind': 'producer', 'route': sys.argv[3], 'role': sys.argv[4]},",
      "       {'kind': 'producer', 'route': 'opencode-go/pc-other#high', 'role': sys.argv[4]}]",
      "out = mod.apply_known(rows, json.loads(sys.argv[2]))",
      "print(json.dumps([sorted(item.keys()) for item in out]))",
    ], [INGEST_PY, tasks, ROUTE, ROLE]);
    expect(keys.status, `apply_known: ${keys.stdout}\n${keys.stderr}`).toBe(0);
    const keyLists = JSON.parse(keys.stdout) as string[][];
    expect(keyLists[0], "ADV-PC-7: a group with no known task keeps the field").toContain("known");
    expect(keyLists[1], "ADV-PC-7: a producer row without a task group keeps no known field").not.toContain("known");
    const value = loadModule(INGEST_PY, [
      "rows = [{'kind': 'producer', 'route': sys.argv[3], 'role': sys.argv[4]}]",
      "out = mod.apply_known(rows, json.loads(sys.argv[2]))",
      "print(json.dumps(out[0].get('known', 'ABSENT')))",
    ], [INGEST_PY, tasks, ROUTE, ROLE]);
    expect(value.status, `apply_known value: ${value.stdout}\n${value.stderr}`).toBe(0);
    // The task is accepted but not known: known reads 0, not 1 and not null.
    expect(JSON.parse(value.stdout)).toBe(0);
  });
});

describe("ADV-PC-8 the accepted count beside the known count through the real ingest", () => {
  const ROUTE = "opencode-go/pc-ingest#high";
  const ROLE = "green";
  const TRACK = "pc-adv-track";
  const DATE = "2026-12-10";

  interface Session {
    id: string;
    agent: string;
    title: string;
    created: number;
    data: Json;
  }

  function workMessage(verdict?: string): Json {
    return {
      model: { providerID: "opencode-go", id: "pc-ingest", variant: "high" },
      tokens: { input: 1000, output: 500 },
      content: [{ type: "text", text: verdict ? `the work is done\nRESULT: ${verdict}` : "the work is done" }],
    };
  }

  function verdictMessage(verdict: string): Json {
    return { tokens: { input: 10, output: 5 }, content: [{ type: "text", text: `RESULT: ${verdict}` }] };
  }

  /** The fixture shape of `ingest-known.test.ts`: an outcomes database and an OpenCode database. */
  function runIngest(sessions: Session[]): Json[] {
    const root = mkdtempSync(join(tmpdir(), "picker-counts-adv-ingest-"));
    ROOTS.push(root);
    const db = join(root, "outcomes.sqlite");
    const opencode = join(root, "opencode.sqlite");
    const aa = join(root, "aa.json");
    const routes = join(root, "routes.json");
    const out = join(root, "out");
    // The child env holds no BENCH_TRACK and no NODE_OPTIONS (A11).
    const env = childEnv(root, { TMPDIR: process.env.TMPDIR ?? "/tmp", NO_COLOR: "1", PYTHONDONTWRITEBYTECODE: "1" });
    const newOutcomesDb = spawnSync("python3", ["-c", [
      "import sys",
      "sys.path.insert(0, sys.argv[2])",
      "import outcomes_db",
      "con = outcomes_db.connect(sys.argv[1])",
      "con.execute('INSERT INTO runs (started_at, role, route, result) VALUES (?,?,?,?)',",
      "            ('2026-12-10T00:00:00Z', sys.argv[3], sys.argv[4], 'pass'))",
      "con.commit(); con.close()",
    ].join("\n"), db, JOBS, ROLE, ROUTE], { env, encoding: "utf8", timeout: 60_000 });
    expect(newOutcomesDb.status, `the outcomes fixture database: ${newOutcomesDb.stderr}`).toBe(0);
    const newOpenCodeDb = spawnSync("python3", ["-c", [
      "import json, sqlite3, sys",
      "con = sqlite3.connect(sys.argv[1])",
      "con.execute('CREATE TABLE session_v2 (id TEXT PRIMARY KEY, agent TEXT, title TEXT, time_created INTEGER, directory TEXT, parent_id TEXT)')",
      "con.execute('CREATE TABLE session_message (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, seq INTEGER, time_created INTEGER, type TEXT, data TEXT)')",
      "for item in json.loads(sys.argv[2]):",
      "    con.execute('INSERT INTO session_v2 VALUES (?,?,?,?,?,?)', (item['id'], item['agent'], item['title'], item['created'], '/tmp/pc-adv-fixture', None))",
      "    con.execute('INSERT INTO session_message (session_id, seq, time_created, type, data) VALUES (?,?,?,?,?)',",
      "                (item['id'], 1, item['created'], 'assistant', json.dumps(item['data'])))",
      "con.commit(); con.close()",
    ].join("\n"), opencode, JSON.stringify(sessions)], { env, encoding: "utf8", timeout: 60_000 });
    expect(newOpenCodeDb.status, `the opencode fixture database: ${newOpenCodeDb.stderr}`).toBe(0);
    writeFileSync(aa, `${JSON.stringify({ schema: 1, models: { "pc-ingest": { netScore: 1, aliases: [], source: "local" } } })}\n`);
    writeFileSync(routes, `${JSON.stringify({ allowedRoutes: [ROUTE], orchestratorRoutes: [ROUTE] })}\n`);
    const r = spawnSync("python3", [INGEST_PY, "--dry-run", "--out", out], {
      env: {
        ...env,
        RA_QUOTA_OUTCOMES: db,
        OUTCOMES_OPENCODE_DB: opencode,
        INGEST_OUTCOMES_JOBS: JOBS,
        INGEST_AA_SOURCE: aa,
        INGEST_ROUTES_CONFIG: routes,
        INGEST_SCHEMA_REFERENCE: REFERENCE,
        INGEST_DATE: DATE,
      },
      encoding: "utf8",
      timeout: 180_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    expect(r.status, `the ingest: ${r.stdout}\n${r.stderr}`).toBe(0);
    const file = join(out, `ra-outcomes-${DATE}.json`);
    expect(existsSync(file), "the ingest writes the dated export").toBe(true);
    return (JSON.parse(readFileSync(file, "utf8")) as Json[]).filter((row) => row?.kind === "producer");
  }

  it("ADV-PC-8 a task with a PASS acceptance and no verdict on its own round reads accepted and not known", () => {
    // Task 1.1: the work round ends with no verdict, and the acceptance gives
    // PASS. Task 1.2: the work round ends with PASS, and the acceptance gives
    // PASS. The task list field `known` comes from the work rounds only.
    const now = Date.now();
    const rows = runIngest([
      { id: "work-1", agent: "measure-jr-green", title: `Green · P1 1.1 · ${TRACK}`, created: now - 300_000, data: workMessage() },
      { id: "accept-1", agent: "measure-phase-acceptance", title: `Acceptance · P1 1.1 · ${TRACK}`, created: now - 200_000, data: verdictMessage("PASS") },
      { id: "work-2", agent: "measure-jr-green", title: `Green · P1 1.2 · ${TRACK}`, created: now - 290_000, data: workMessage("PASS") },
      { id: "accept-2", agent: "measure-phase-acceptance", title: `Acceptance · P1 1.2 · ${TRACK}`, created: now - 190_000, data: verdictMessage("PASS") },
    ]);
    expect(rows.length, `the producer rows: ${rows.length}`).toBe(1);
    expect(rows[0].route).toBe(ROUTE);
    expect(rows[0].role).toBe(ROLE);
    expect(rows[0].tasks).toBe(2);
    expect(rows[0].accepted).toBe(2);
    expect(rows[0].known).toBe(1);
    // The order accepted <= known does not hold by construction (RA-P2-5).
    expect(rows[0].accepted > rows[0].known, "ADV-PC-8: the fixture must show accepted above known").toBe(true);
  });
});

describe("ADV-PC-9 the exporter on a build row where accepted is above known", () => {
  // FR-1 counts a known task from the task list field. A task with a PASS
  // acceptance and no verdict on its own round reads accepted and not known
  // (ADV-PC-8). The exporter has an order rule for build rows that dates from
  // before this track (export-evidence.py, `route_producer_row`). This case
  // pins what the rule does with the counts of that task shape.
  function realWork(knownOrder: number, knownControl: number): Json {
    const doc = JSON.parse(readFileSync(join(FIX, "real-work.json"), "utf8")) as Json;
    const entry = (name: string, known: number): Json => ({
      route: `prov/${name}#high`,
      model: `prov/${name}`,
      variant: "high",
      role_type: "build",
      roles: ["green"],
      tasks: 6,
      accepted: 6,
      known,
      runs: 6,
      pass: 6,
      fail: 0,
      error: 0,
      no_result: 0,
      first_round: { value: 1, n: 6 },
      mean_rework: 0,
      escapes: 0,
    });
    return { ...doc, producer_routes: [entry("pc-order", knownOrder), entry("pc-order-ok", knownControl)], checker_routes: [] };
  }

  function buildRow(doc: Json, key: string): Row {
    const found = rowsOf(doc).filter((r) => r.area === "real_work" && keyIs(r, key) && r.role_type === "build");
    expect(found.length, `the build rows of ${key}: ${found.length}`).toBe(1);
    return found[0];
  }

  it("ADV-PC-9 a build row with accepted above known reads counted false; the same row with the order kept reads counted true", () => {
    const doc = goodDoc(exportDb(makeScratch({ "docs/assets/data/real-work.json": realWork(5, 6) }), null), "ADV-PC-9");
    const order = buildRow(doc, "pc-order");
    expect(order.tasks).toBe(6);
    expect(order.accepted).toBe(6);
    expect(order.known).toBe(5);
    expect(order.counted, "ADV-PC-9: the order rule removes the build row from the counted set").toBe(false);
    expect(order.not_counted_reason).toBe("accepted, known and tasks out of order");
    const control = buildRow(doc, "pc-order-ok");
    expect(control.known).toBe(6);
    expect(control.counted, "ADV-PC-9 control: the same counts with known 6 count").toBe(true);
    expect(control.not_counted_reason ?? null).toBeNull();
  });
});
