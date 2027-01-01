/**
 * Part B gate tests for the standing routine (spec FR-9, FR-9a, FR-10).
 *
 * Artifact cases read committed text: the routine, the daily job header,
 * and the README sections. Behavior cases run a copy of the daily job in
 * a scratch Git repository with stub watch and exporter scripts.
 * No case reads a live file, HOME, or the network (NFR-2).
 * The job copy uses a scratch HOME and isolated git config.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const HARNESS = resolve(ROOT, "harness");
const FIX = resolve(HARNESS, "tests/meta/fixtures/standing");
const ROUTINE = resolve(HARNESS, "standing-routine.md");
const CRON = resolve(HARNESS, "cron-daily.sh");
const README = resolve(ROOT, "DEVELOPING.md");
const DATE = "2026-10-26";
const MODEL = "glm-5.2";

type Json = Record<string, any>;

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

async function check(label: string, assertion: () => void | Promise<void>): Promise<void> {
  console.log(`=== ${label} ===`);
  try {
    await assertion();
    pass(label);
  } catch (error) {
    fail(label, error);
    throw error;
  }
}

function readJson(path: string): Json {
  return JSON.parse(readFileSync(path, "utf8")) as Json;
}

const EXPECTED: Json = readJson(join(FIX, "expected.json"));

function textIfExists(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function routineText(row: string): string {
  const text = textIfExists(ROUTINE);
  expect(text, `${row}: ${EXPECTED.routine_path} must exist`).not.toBeNull();
  return text as string;
}

function sentences(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    for (const part of line.split(/(?<=\.)\s+/)) {
      const trimmed = part.trim();
      if (trimmed !== "") out.push(trimmed);
    }
  }
  return out;
}

function markdownSection(text: string, heading: string, row: string): string {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^##\\s+.*${heading}`, "i").test(line));
  expect(start, `${row}: README section "${heading}" must exist`).toBeGreaterThanOrEqual(0);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join("\n");
}

function stepIndex(text: string, step: number): number {
  const numbered = new RegExp(`^[^\\S\\n]*${step}[\\.\\)]\\s`, "m").exec(text);
  const named = new RegExp(`step\\s*${step}\\b`, "i").exec(text);
  const found = [numbered?.index ?? -1, named?.index ?? -1].filter((n) => n >= 0);
  return found.length > 0 ? Math.min(...found) : -1;
}

function stepSlice(text: string, step: number): string {
  const start = stepIndex(text, step);
  if (start < 0) return "";
  let end = text.length;
  for (let next = step + 1; next <= 5; next += 1) {
    const at = stepIndex(text, next);
    if (at > start) { end = at; break; }
  }
  return text.slice(start, end);
}

function hasAny(text: string, needles: string[]): boolean {
  const lower = text.toLowerCase();
  return needles.some((needle) => lower.includes(needle.toLowerCase()));
}

// ---------- SR-1 to SR-9: routine text rows (table-driven) ----------

const STEP_ROWS: Array<{ id: string; name: string; step: number; groups: string[][] }> = [
  {
    id: "SR-1-step1", name: "step 1 evidence by role type", step: 1,
    groups: [["review-run.sh"], ["review-set.ts"], ["allowedRoutes", "routed list"], ["bench-requests", "request file"]],
  },
  {
    id: "SR-1-step2", name: "step 2 catalog watch", step: 2,
    groups: [["watch-catalog.py"], ["new model"], ["left"], ["free"], ["allowance"], ["newer model"]],
  },
  {
    id: "SR-1-step3", name: "step 3 real-work read", step: 3,
    groups: [["outcome"]],
  },
  {
    id: "SR-1-step4", name: "step 4 one publication", step: 4,
    groups: [["one publication"], ["content"]],
  },
  {
    id: "SR-1-step5", name: "step 5 daily budget", step: 5,
    groups: [["budget"], ["percent"]],
  },
];

describe("SR-1 to SR-9 routine text", () => {
  it("SR-1 five numbered steps in order", async () => {
    await check("SR-1 five numbered steps in order", () => {
      const text = routineText("SR-1");
      const positions = [1, 2, 3, 4, 5].map((step) => stepIndex(text, step));
      for (let i = 0; i < 5; i += 1) {
        expect(positions[i], `SR-1 step ${i + 1}: numbered marker must exist`).toBeGreaterThanOrEqual(0);
      }
      for (let i = 1; i < 5; i += 1) {
        expect(positions[i], `SR-1 order: step ${i + 1} must follow step ${i}`).toBeGreaterThan(positions[i - 1]);
      }
    });
  });

  for (const row of STEP_ROWS) {
    it(`${row.id} ${row.name}`, async () => {
      await check(`${row.id} ${row.name}`, () => {
        const text = routineText(row.id);
        const slice = stepSlice(text, row.step);
        expect(slice, `${row.id} ${row.name}: step ${row.step} section must exist`).not.toBe("");
        for (const group of row.groups) {
          expect(hasAny(slice, group), `${row.id} ${row.name}: step ${row.step} must name one of [${group.join(", ")}]`).toBe(true);
        }
      });
    });
  }

  it("SR-2 card sentence exact", async () => {
    await check("SR-2 card sentence exact", () => {
      const text = routineText("SR-2");
      const sentence = String(EXPECTED.card_sentence);
      expect(text.includes(sentence), `SR-2 card sentence: routine must hold the exact sentence "${sentence}"`).toBe(true);
    });
  });

  it("SR-3 dated Go freeze", async () => {
    await check("SR-3 dated Go freeze", () => {
      const text = routineText("SR-3");
      const date = String(EXPECTED.go_freeze_date);
      const all = sentences(text);
      const dated = all.filter((line) => line.includes(date));
      expect(dated.length, `SR-3 dated Go freeze: one sentence must hold ${date}`).toBeGreaterThanOrEqual(1);
      const hit = dated.some((line) =>
        /go/i.test(line) && /freeze|no new|wait|until|stop/i.test(line));
      expect(hit, `SR-3 dated Go freeze: the ${date} sentence must name Go and the new-batch freeze`).toBe(true);
      const undated = all.filter((line) =>
        /never/i.test(line) && /go|batch|freeze/i.test(line) && !line.includes(date));
      expect(undated, `SR-3 dated Go freeze: no undated permanent freeze sentence may remain; got ${undated.join(" | ")}`).toEqual([]);
    });
  });

  it("SR-4 budget 80 percent stop", async () => {
    await check("SR-4 budget 80 percent stop", () => {
      const text = routineText("SR-4");
      const label = String(EXPECTED.budget_percent_label);
      const slice = stepSlice(text, 5);
      expect(slice.includes(label), `SR-4 budget: step 5 must hold the labeled token "${label}"`).toBe(true);
      expect(/weekly/i.test(slice), "SR-4 budget: step 5 must name the weekly window").toBe(true);
      expect(/monthly/i.test(slice), "SR-4 budget: step 5 must name the monthly window").toBe(true);
      expect(/stop/i.test(slice), "SR-4 budget: step 5 must name the stop rule").toBe(true);
      const hit = sentences(text).some((line) => line.includes(label));
      expect(hit, `SR-4 budget: a sentence must hold "${label}"`).toBe(true);
    });
  });

  it("SR-5 retired steps exactly two", async () => {
    await check("SR-5 retired steps exactly two", () => {
      const text = routineText("SR-5");
      const lines = text.split(/\r?\n/);
      const start = lines.findIndex((line) => /retired/i.test(line) && /^#/.test(line.trim()));
      expect(start, "SR-5 retired steps: a Retired steps heading must exist").toBeGreaterThanOrEqual(0);
      let end = lines.length;
      for (let i = start + 1; i < lines.length; i += 1) {
        if (/^#{1,3}\s+/.test(lines[i].trim())) { end = i; break; }
      }
      const section = lines.slice(start + 1, end);
      const items = section.filter((line) => /^\s*(?:[-*]|\d+\.)\s+/.test(line));
      expect(items.length, `SR-5 retired steps: exactly ${EXPECTED.retired_count} items; got ${items.length}: ${items.join(" | ")}`)
        .toBe(Number(EXPECTED.retired_count));
      const joined = items.map((line) => line.toLowerCase());
      expect(joined[0], "SR-5 retired steps: item 1 must name the Go-only pick with select_model and daily-pick.ts").toSatisfy(
        (value: string) => /go-only/.test(value) && value.includes("select_model") && value.includes("daily-pick.ts"));
      expect(joined[1], "SR-5 retired steps: item 2 must name the scoreless-run skip with publish_none_exit").toSatisfy(
        (value: string) => /scoreless/.test(value) && value.includes("publish_none_exit"));
    });
  });

  it("SR-9 no non-Go batch path", async () => {
    await check("SR-9 no non-Go batch path", () => {
      const text = routineText("SR-9");
      const hit = hasAny(text, [
        "no non-Go batch path",
        "no non-go batch runs",
        "non-Go batch path is outside",
      ]);
      expect(hit, "SR-9 no non-Go batch path: routine must state that Part B adds no non-Go batch path").toBe(true);
    });
  });
});

// ---------- Follower rows: daily job, invokers, README (tasks 2.1, 2.2) ----------

const FOLLOWER_ROWS: Array<{ id: string; name: string; run: (ctx: { cron: string; readme: string; routine: string | null }) => void }> = [
  {
    id: "SR-6", name: "cron-daily header invoker",
    run: ({ cron }) => {
      const header = cron.split(/\r?\n/).slice(0, 40).join("\n");
      expect(header.includes("harness/standing-routine.md"),
        "SR-6 cron-daily header invoker: first 40 lines must name harness/standing-routine.md").toBe(true);
    },
  },
  {
    id: "SR-F-watch", name: "daily job runs the watch step",
    run: ({ cron }) => {
      const body = cron.split(/\r?\n/).slice(40).join("\n");
      expect(body.includes("watch-catalog.py"),
        "SR-F-watch daily job runs the watch step: harness/cron-daily.sh body must invoke watch-catalog.py").toBe(true);
    },
  },
  {
    id: "SR-F-export", name: "daily job runs the evidence export",
    run: ({ cron }) => {
      const body = cron.split(/\r?\n/).slice(40).join("\n");
      expect(body.includes("export-evidence.py"),
        "SR-F-export daily job runs the evidence export: harness/cron-daily.sh body must invoke export-evidence.py").toBe(true);
    },
  },
  {
    id: "SR-F-order", name: "watch before export in the daily job",
    run: ({ cron }) => {
      const body = cron.split(/\r?\n/).slice(40).join("\n");
      const watch = body.indexOf("watch-catalog.py");
      const exportAt = body.indexOf("export-evidence.py");
      expect(watch, "SR-F-order watch before export: watch-catalog.py invocation must exist").toBeGreaterThanOrEqual(0);
      expect(exportAt, "SR-F-order watch before export: export-evidence.py invocation must follow the watch").toBeGreaterThan(watch);
    },
  },
  {
    id: "SR-F-allow", name: "publish allow list holds evidence.json exactly",
    run: ({ cron }) => {
      const match = /PUBLISH_ALLOW=\(([^)]*)\)/.exec(cron);
      expect(match, "SR-F-allow publish allow list: PUBLISH_ALLOW block must exist").not.toBeNull();
      const entries = [...(match as RegExpExecArray)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
      const hits = entries.filter((entry) => entry === "docs/assets/data/evidence.json");
      expect(hits.length, `SR-F-allow publish allow list: evidence.json must appear exactly once; got ${hits.length}`).toBe(1);
    },
  },
  {
    id: "SR-7", name: "README Daily model schedule invoker",
    run: ({ readme, routine }) => {
      const section = markdownSection(readme, "Daily model schedule", "SR-7");
      expect(section.includes("harness/standing-routine.md"),
        "SR-7 README Daily model schedule invoker: section must link harness/standing-routine.md").toBe(true);
      expect(routine, "SR-7 README Daily model schedule invoker: the linked routine file must exist").not.toBeNull();
    },
  },
  {
    id: "SR-8", name: "README Public results site method section",
    run: ({ readme, routine }) => {
      const section = markdownSection(readme, "Public results site", "SR-8");
      expect(section.includes("docs/assets/data/evidence.json"),
        "SR-8 README method section: Public results site must name docs/assets/data/evidence.json").toBe(true);
      expect(section.includes("harness/standing-routine.md"),
        "SR-8 README method section: Public results site must name harness/standing-routine.md").toBe(true);
      expect(routine, "SR-8 README method section: the routine file must exist").not.toBeNull();
      for (const fragment of EXPECTED.readme_retired_fragments as string[]) {
        expect(readme.includes(fragment),
          `SR-8 README method section: retired fragment must be gone: "${fragment}"`).toBe(false);
      }
    },
  },
];

describe("follower cases SR-6 to SR-8 and SR-F", () => {
  for (const row of FOLLOWER_ROWS) {
    it(`${row.id} ${row.name}`, async () => {
      await check(`${row.id} ${row.name}`, () => {
        const cron = textIfExists(CRON);
        expect(cron, `${row.id} ${row.name}: harness/cron-daily.sh must exist`).not.toBeNull();
        const readme = textIfExists(README);
        expect(readme, `${row.id} ${row.name}: README.md must exist`).not.toBeNull();
        row.run({ cron: cron as string, readme: readme as string, routine: textIfExists(ROUTINE) });
      });
    });
  }
});

// ---------- SR-W: job-copy behavior cases ----------

type Fixture = {
  root: string; repo: string; origin: string; home: string; bin: string;
  runs: string; days: string; pricing: string; catalog: string; served: string;
  quota: string; batch: string; sink: string; notify: string; calllog: string;
  initial: string; meminfo: string;
};
type JobResult = { status: number | null; stdout: string; stderr: string };

function script(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, { mode: 0o755 });
}

function git(args: string[], cwd: string, home: string): string {
  const r = spawnSync("git", args, {
    cwd,
    env: { PATH: "/usr/bin:/bin", HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const BATCH_SOURCE = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const track = process.env.BENCH_TRACK || 'build';
const model = args[1] || 'glm-5.2';
for (const arm of ['a', 'b']) {
  const id = arm + '-' + model.replaceAll('.', '-') + '-' + track + '-' + process.env.WEEK + '-r1';
  const artifacts = path.join(process.env.BENCH_RUNS_ROOT, id, 'artifacts');
  fs.mkdirSync(artifacts, {recursive:true});
  fs.writeFileSync(path.join(artifacts, 'provenance.json'), JSON.stringify({executor:{kind:'opencode'}, model:'opencode-go/' + model, arm, track}));
}
const docs = process.env.STUB_DOCS_DIR;
if (docs) {
  fs.mkdirSync(path.join(docs, 'assets', 'data'), {recursive:true});
  fs.writeFileSync(path.join(docs, 'assets', 'data', 'benchmark.json'), JSON.stringify({generated_at: '2026-10-26'}) + '\\n');
}
`;

// Stub watch module: logs the call, prints one record JSON, exits 0.
const WATCH_STUB = `#!/usr/bin/env python3
import json, os, sys
log = os.environ.get("SR_STUB_LOG")
if log:
    with open(log, "a", encoding="utf-8") as handle:
        handle.write("watch\\n")
print(json.dumps({"record": {"generated_at": "2026-12-11T01:00:00Z", "models": {}}, "events": []}))
sys.exit(0)
`;

// Stub exporter: logs the call, then acts by SR_STUB_MODE.
const EXPORT_STUB = `#!/usr/bin/env python3
import json, os, sys
log = os.environ.get("SR_STUB_LOG")
if log:
    with open(log, "a", encoding="utf-8") as handle:
        handle.write("export\\n")
mode = os.environ.get("SR_STUB_MODE", "write")
def out_path():
    args = sys.argv[1:]
    for i, arg in enumerate(args):
        if arg == "--out" and i + 1 < len(args):
            return args[i + 1]
        if arg.startswith("--out="):
            return arg.split("=", 1)[1]
    env_out = os.environ.get("BENCH_EVIDENCE_OUT")
    if env_out:
        return env_out
    repo = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(repo, "docs", "assets", "data", "evidence.json")
def target():
    path = out_path()
    repo = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    if not os.path.isabs(path):
        path = os.path.join(repo, path)
    return path
def write_doc(doc):
    path = target()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(json.dumps(doc) + "\\n")
if mode == "exit3":
    print("no content change: SR_STUB_NO_CHANGE")
    sys.exit(3)
if mode == "exit2":
    print("SR_STUB_EXPORT_FAIL catalog", file=sys.stderr)
    sys.exit(2)
if mode == "write":
    write_doc({"schema": "bench-evidence/1", "revision": 99, "rows": [], "stub": "SR_STUB_WRITE"})
elif mode == "same":
    # A clean exporter that reports no content change and writes no byte.
    sys.exit(0)
elif mode == "leak":
    write_doc({"schema": "bench-evidence/1", "revision": 99, "operator": "SR_STUB_LEAK"})
sys.exit(0)
`;

const REVIEW_STUB = `#!/usr/bin/env bash
log="\${SR_STUB_LOG:-}"
if [ -n "$log" ]; then printf 'review\\n' >> "$log"; fi
exit 0
`;

function publicCatalogJson(live: string[]): string {
  const data = live.map((id) => ({
    id,
    type: "chat",
    cost: { text: { input: { price: 1 }, output: { price: 2 } } },
  }));
  const rawBody = JSON.stringify({ object: "list", data });
  return JSON.stringify({
    url: "https://opencode.ai/inference/go/v1/models",
    fetched_at: "2026-12-04T10:00:00.000Z",
    sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
    raw_body: rawBody,
  });
}

function fixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "standing-routine-"));
  const repo = join(root, "repo");
  const origin = join(root, "origin.git");
  const home = join(root, "home");
  const bin = join(root, "bin");
  const runs = join(root, "runs");
  const days = join(root, "reports/daily");
  const pricing = join(root, "pricing.json");
  const catalog = join(root, "catalog.json");
  const served = join(root, "served.txt");
  const sink = join(root, "notify-sink.txt");
  const meminfo = join(root, "meminfo");
  const calllog = join(root, "stub-calls.txt");
  for (const dir of [join(repo, "harness/model-guide"), home, bin, runs, days]) mkdirSync(dir, { recursive: true });

  writeFileSync(pricing, JSON.stringify({
    schema: 1, source: "test", retrieved: DATE, provider: "opencode-go",
    high_usage_min_requests_per_month: 1, deepseek_rate: "off-peak", aliases: {},
    apis: { "openai-completions": { baseUrl: "https://example.invalid" } },
    models: { [MODEL]: {
      name: MODEL, api: "openai-completions", high_usage: true, batch: true,
      requests_per_month: 100, monthly_usage_usd: 15,
      rates: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 },
    } },
  }));
  writeFileSync(catalog, publicCatalogJson([MODEL]));
  writeFileSync(served, `opencode-go/${MODEL}\n`);
  writeFileSync(meminfo, "MemTotal: 16384000 kB\nMemAvailable: 16000000 kB\n");
  writeFileSync(calllog, "");

  copyFileSync(join(HARNESS, "cron-daily.sh"), join(repo, "harness/cron-daily.sh"));
  copyFileSync(join(HARNESS, "opencode-host.sh"), join(repo, "harness/opencode-host.sh"));
  copyFileSync(join(HARNESS, "ark-provider.sh"), join(repo, "harness/ark-provider.sh"));
  copyFileSync(join(HARNESS, "model-guide/leak-check.ts"), join(repo, "harness/model-guide/leak-check.ts"));
  for (const name of ["check-kept.py", "keep_published.py"])
    copyFileSync(join(HARNESS, name), join(repo, "harness", name));
  for (const name of ["daily-pick.ts", "go-cost.ts", "candidate-contract.ts", "package.json", "toolchain.sh"])
    symlinkSync(join(HARNESS, name), join(repo, "harness", name));
  symlinkSync(join(HARNESS, "node_modules"), join(repo, "harness/node_modules"));
  // Stub watch, exporter, and review steps. The job must call the stubs.
  script(join(repo, "harness/watch-catalog.py"), WATCH_STUB);
  script(join(repo, "harness/export-evidence.py"), EXPORT_STUB);
  script(join(repo, "harness/model-guide/review-run.sh"), REVIEW_STUB);
  script(join(repo, "harness/model-guide/review-set.ts"), REVIEW_STUB);
  mkdirSync(join(repo, "docs/assets/data"), { recursive: true });
  writeFileSync(join(repo, "docs/index.html"), "<html></html>\n");
  writeFileSync(join(repo, "docs/assets/data/evidence.json"), JSON.stringify({ schema: "bench-evidence/1", revision: 1, rows: [] }) + "\n");

  git(["init", "-q", "-b", "main", repo], root, home);
  git(["init", "-q", "--bare", "-b", "main", origin], root, home);
  git(["config", "user.email", "routine@example.invalid"], repo, home);
  git(["config", "user.name", "Routine Test"], repo, home);
  git(["remote", "add", "origin", origin], repo, home);
  git(["add", "docs", "harness"], repo, home);
  git(["commit", "-q", "-m", "initial"], repo, home);
  git(["push", "-q", "origin", "main"], repo, home);

  const quota = join(root, "quota.cjs");
  const batch = join(root, "batch.cjs");
  const notify = join(root, "notify.sh");
  script(batch, BATCH_SOURCE);
  script(notify, `#!/usr/bin/env bash\nprintf '%s\\n' "$1" >> ${JSON.stringify(sink)}\n`);
  script(join(bin, "openchamber"), "#!/usr/bin/env bash\nexit 0\n");

  return {
    root, repo, origin, home, bin, runs, days, pricing, catalog, served,
    quota, batch, sink, notify, calllog,
    initial: git(["rev-parse", "HEAD"], repo, home), meminfo,
  };
}

/** A guard-stop day: the weekly window reads 81 percent, so zero batches run. */
function writeQuotaStop(f: Fixture): void {
  script(f.quota, `#!/usr/bin/env node
process.stdout.write(JSON.stringify({usage:{windows:{weekly:{usedPercent:81},monthly:{usedPercent:10}}}}));
`);
}

function runJob(f: Fixture, mode: string, opts: { args?: string[]; env?: Record<string, string> } = {}): JobResult {
  const env: Record<string, string> = {
    PATH: `${f.bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: f.home, TMPDIR: f.root, TSX_DISABLE_CACHE: "1", _BENCH_ENV_LOADED: "1", VITEST: "1",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
    BENCH_RUNS_ROOT: f.runs, BENCH_PRICING_PATH: f.pricing, BENCH_DAILY_DIR: f.days,
    BENCH_DAILY_DATE: DATE, BENCH_DAILY_CATALOG: f.catalog, BENCH_DAILY_SERVED: f.served,
    BENCH_DAILY_BATCH: f.batch, BENCH_DAILY_POST: "0", BENCH_DAILY_QUOTA_CMD: f.quota,
    BENCH_DAILY_PUBLISH: "1", BENCH_DAILY_LOCK: join(f.root, "routine.lock"),
    BENCH_DAILY_NOTIFY_CMD: f.notify,
    STUB_DOCS_DIR: join(f.repo, "docs"),
    SR_STUB_LOG: f.calllog, SR_STUB_MODE: mode,
    BENCH_MEMINFO: f.meminfo,
  };
  Object.assign(env, opts.env ?? {});
  const r = spawnSync("bash", [join(f.repo, "harness/cron-daily.sh"), ...(opts.args ?? [])], {
    cwd: f.repo, env, encoding: "utf8", timeout: 45_000, maxBuffer: 8 * 1024 * 1024,
  });
  if (r.error) throw new Error(`cron-daily.sh: ${r.error.message}`);
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function lines(r: JobResult, prefix: string): string[] {
  return (r.stdout + "\n" + r.stderr).split(/\r?\n/).filter((line) => line.startsWith(prefix));
}

function callLog(f: Fixture): string[] {
  if (!existsSync(f.calllog)) return [];
  return readFileSync(f.calllog, "utf8").split(/\r?\n/).filter((line) => line === "watch" || line === "export");
}

function originHead(f: Fixture): string {
  return git(["rev-parse", "main"], f.origin, f.home);
}

function commitFiles(f: Fixture, sha: string): string[] {
  return git(["show", "--name-only", "--format=", sha], f.repo, f.home).split("\n").filter(Boolean);
}

function plantDocs(f: Fixture): void {
  mkdirSync(join(f.repo, "docs/assets/data"), { recursive: true });
  writeFileSync(join(f.repo, "docs/assets/data/benchmark.json"), JSON.stringify({ generated_at: DATE }) + "\n");
}

function dayText(f: Fixture): string {
  const parts: string[] = [];
  const collect = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) collect(path);
      else if (name.endsWith(".json") || name.endsWith(".log") || name.endsWith(".txt")) {
        try { parts.push(readFileSync(path, "utf8")); } catch { /* unreadable day text */ }
      }
    }
  };
  collect(f.days);
  collect(join(f.repo, "reports"));
  return parts.join("\n");
}

function dayRecord(f: Fixture, date: string): Json | null {
  const path = join(f.days, `${date}.json`);
  return existsSync(path) ? readJson(path) : null;
}

function jobCase(label: string, body: (f: Fixture) => void): void {
  it(label, async () => {
    console.log(`=== ${label} ===`);
    const f = fixture();
    try {
      body(f);
      pass(label);
    } catch (error) {
      fail(label, error);
      throw error;
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }, 120_000);
}

describe("SR-W job-copy behavior", () => {
  jobCase("SR-G1 guard: a docs change publishes with no evidence write", (f) => {
    writeQuotaStop(f);
    plantDocs(f);
    const r = runJob(f, "none");
    const origin = originHead(f);
    expect(origin, `SR-G1 guard: origin must move\n${r.stdout}\n${r.stderr}`).not.toBe(f.initial);
    expect(commitFiles(f, origin), "SR-G1 guard: the commit must hold the planted docs change").toContain("docs/assets/data/benchmark.json");
  });

  jobCase("SR-W1 watch then export once before the publish commit", (f) => {
    writeQuotaStop(f);
    const r = runJob(f, "write");
    expect(callLog(f), `SR-W1 order: call log must be watch then export, each once; stdout=${r.stdout} stderr=${r.stderr}`)
      .toEqual(["watch", "export"]);
    const origin = originHead(f);
    expect(origin, "SR-W1 order: origin must move").not.toBe(f.initial);
    expect(commitFiles(f, origin), "SR-W1 order: the publish commit must hold evidence.json").toContain("docs/assets/data/evidence.json");
  });

  jobCase("SR-W2 scoreless day still publishes the evidence change", (f) => {
    writeQuotaStop(f);
    const r = runJob(f, "write");
    expect(lines(r, "DAILY PUBLISH none"), `SR-W2 scoreless publish: the line must not be DAILY PUBLISH none\n${r.stdout}\n${r.stderr}`).toEqual([]);
    const origin = originHead(f);
    expect(origin, "SR-W2 scoreless publish: origin must move on the evidence change").not.toBe(f.initial);
    expect(commitFiles(f, origin), "SR-W2 scoreless publish: the commit must hold evidence.json").toContain("docs/assets/data/evidence.json");
  });

  jobCase("SR-W3 exporter exit 3 publishes nothing and records the reason", (f) => {
    writeQuotaStop(f);
    const r = runJob(f, "exit3");
    const text = `${r.stdout}\n${r.stderr}\n${dayText(f)}`;
    expect(callLog(f), "SR-W3 exit 3: the exporter stub must have run").toContain("export");
    expect(r.status, `SR-W3 exit 3: the job must exit 3\n${r.stdout}\n${r.stderr}`).toBe(3);
    expect(originHead(f), "SR-W3 exit 3: origin must stay unchanged").toBe(f.initial);
    expect(text.includes("SR_STUB_NO_CHANGE"), "SR-W3 exit 3: the reason text must appear in the output or the day record").toBe(true);
  });

  jobCase("SR-W4 exporter exit 2 fails the job and commits nothing", (f) => {
    writeQuotaStop(f);
    const r = runJob(f, "exit2");
    expect(callLog(f), "SR-W4 exit 2: the exporter stub must have run").toContain("export");
    expect(r.status, `SR-W4 exit 2: the job must exit non-zero\n${r.stdout}\n${r.stderr}`).not.toBe(0);
    expect(originHead(f), "SR-W4 exit 2: origin must stay unchanged").toBe(f.initial);
    expect(git(["rev-parse", "HEAD"], f.repo, f.home), "SR-W4 exit 2: local HEAD must stay at the initial commit").toBe(f.initial);
  });

  jobCase("SR-W5 leak in the evidence candidate refuses the push", (f) => {
    writeQuotaStop(f);
    const r = runJob(f, "leak");
    expect(callLog(f), "SR-W5 leak scan: the exporter stub must have run").toContain("export");
    expect(r.status, `SR-W5 leak scan: the job must exit non-zero\n${r.stdout}\n${r.stderr}`).not.toBe(0);
    expect(originHead(f), "SR-W5 leak scan: origin must stay unchanged").toBe(f.initial);
  });
});

// ---------- SR-W6: exact allow match by extracted job functions ----------

const ALLOW_SCRIPT = `#!/usr/bin/env bash
set -u
CRON="$1"; WORK="$2"; REPO="$3"; CRAFTED="$4"
mkdir -p "$WORK"
awk '
BEGIN { cfg=1; Q=sprintf("%c",39) }
{
  if (js) {
    if (substr($0,1,1) == Q) { js=0; if (fn || cfg) print; next }
    if (fn || cfg) print
    next
  }
  if ($0 ~ ("node -e " Q "$")) { js=1; if (fn || cfg) print; next }
  if (fn) { print; if (/^\\}$/) fn=0; next }
  if (/^[A-Za-z_][A-Za-z0-9_]* *\\(\\) *\\{/) { fn=1; cfg=0; print; next }
  if (!cfg) next
  if (arr) { print; if (/^\\)$/) arr=0; next }
  if (/^[A-Za-z_][A-Za-z0-9_]*=\\($/) { arr=1; print; next }
  if (/^[A-Za-z_][A-Za-z0-9_]*=/) { print; next }
}
' "$CRON" > "$WORK/job-lib.sh"
. "$WORK/job-lib.sh"
ROOT="$REPO"
H="$REPO/harness"
TMP_DIR="$WORK"
PUB_WT="$REPO"
PUBLISH_DIFF="$WORK/publish-diff"
INGEST_PUBLISH=0
publication_diff_paths() { printf '%s\\0' "$CRAFTED" > "$PUBLISH_DIFF"; return 0; }
if publication_paths_allowed "base" "commit" 2> "$WORK/allow.err"; then
  printf 'ALLOWED\\n'
else
  printf 'REFUSED\\n'
fi
printf -- '--stderr--\\n'
cat "$WORK/allow.err"
`;

const ALLOW_ROWS: Array<{ name: string; path: string; want: string }> = [
  { name: "evidence.json accepted", path: "docs/assets/data/evidence.json", want: "ALLOWED" },
  { name: "evidence.jsonx refused", path: "docs/assets/data/evidence.jsonx", want: "REFUSED" },
  { name: "evidence.json.bak refused", path: "docs/assets/data/evidence.json.bak", want: "REFUSED" },
  { name: "other.json refused", path: "docs/assets/data/other.json", want: "REFUSED" },
];

describe("SR-W6 exact publish allow match", () => {
  for (const row of ALLOW_ROWS) {
    it(`SR-W6 ${row.name}`, async () => {
      await check(`SR-W6 ${row.name}`, () => {
        const root = mkdtempSync(join(tmpdir(), "standing-allow-"));
        try {
          const home = join(root, "home");
          const work = join(root, "work");
          mkdirSync(home, { recursive: true });
          const jobScript = join(root, "job.sh");
          writeFileSync(jobScript, ALLOW_SCRIPT, { mode: 0o755 });
          const r = spawnSync("bash", [jobScript, CRON, work, ROOT, row.path], {
            cwd: root, encoding: "utf8", timeout: 30_000,
            env: { PATH: `${dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`, HOME: home, TMPDIR: root },
          });
          if (r.error) throw new Error(`SR-W6 ${row.name}: ${r.error.message}`);
          const first = (r.stdout ?? "").split(/\r?\n/)[0] ?? "";
          expect(first, `SR-W6 ${row.name}: path ${row.path} must be ${row.want}; stdout=${r.stdout} stderr=${r.stderr}`).toBe(row.want);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });
    });
  }
});

// ---------- FR-24: U1 freeze guard, U3 monthly stop, U4 text claims ----------

const FR24_PICK_STUB = `#!/usr/bin/env node
const args = process.argv.slice(2);
const at = args.indexOf('--date');
const date = at >= 0 ? args[at + 1] : (process.env.BENCH_DAILY_DATE || '');
if (process.env.SR_PICK_EXIT === '3') {
  console.log(JSON.stringify({
    schema: 1, date, week: process.env.WEEK || '', model: null, reason: 'none',
    last_test: null, counts: {live: 0, candidates: 0, eligible: 0, untested: 0},
    excluded: {unpriced: [], gone: [], unservable: [], this_week: []}, order: [], group: 0, new: false,
  }));
  process.exit(3);
}
console.log(JSON.stringify({
  schema: 1, date, week: process.env.WEEK || '', model: 'glm-5.2', reason: 'untested',
  last_test: null, counts: {live: 0, candidates: 1, eligible: 1, untested: 1},
  excluded: {unpriced: [], gone: [], unservable: [], this_week: []}, order: [], group: 1, new: false,
}));
`;

const FR24_BATCH_STUB = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const log = process.env.SR_BATCH_LOG;
if (log) fs.appendFileSync(log, args.join(' ') + '\\n');
if (args.includes('--dry-run')) {
  console.log('DRY-RUN START');
  process.exit(0);
}
const at = args.indexOf('--model');
const model = at >= 0 ? args[at + 1] : 'glm-5.2';
const track = process.env.BENCH_TRACK || 'build';
for (const arm of ['a', 'b']) {
  const id = arm + '-' + model.replaceAll('.', '-') + '-' + track + '-' + process.env.WEEK + '-r1';
  const artifacts = path.join(process.env.BENCH_RUNS_ROOT, id, 'artifacts');
  fs.mkdirSync(artifacts, {recursive:true});
  fs.writeFileSync(path.join(artifacts, 'provenance.json'), JSON.stringify({executor:{kind:'opencode'}, model:'opencode-go/' + model, arm, track}));
}
`;

function fr24Setup(f: Fixture, weekly: number, monthly: number): { pick: string; batchLog: string } {
  const pick = join(f.root, "fr24-pick.cjs");
  const batchLog = join(f.root, "fr24-batch-log.txt");
  script(pick, FR24_PICK_STUB);
  script(f.batch, FR24_BATCH_STUB);
  script(f.quota, `#!/usr/bin/env node
process.stdout.write(JSON.stringify({usage:{windows:{weekly:{usedPercent:${JSON.stringify(weekly)}},monthly:{usedPercent:${JSON.stringify(monthly)}}}}}));
`);
  writeFileSync(batchLog, "");
  return { pick, batchLog };
}

function fr24BatchCalls(batchLog: string): string[] {
  if (!existsSync(batchLog)) return [];
  return readFileSync(batchLog, "utf8").split(/\r?\n/).filter((line) => line !== "");
}

function fr24Env(f: Fixture, pick: string, batchLog: string, date: string, picked: boolean): Record<string, string> {
  return {
    BENCH_DAILY_SELECT: pick,
    SR_BATCH_LOG: batchLog,
    SR_PICK_EXIT: picked ? "0" : "3",
    BENCH_DAILY_DATE: date,
    BENCH_DAILY_LOCAL_DATE: date,
    BENCH_DAILY_NOW: "01:00",
  };
  void f;
}

type U1Mode = "live" | "list" | "dry";
const U1_DATES = ["2026-12-07", "2026-12-17", "2026-12-18", "2026-12-19", "2027-01-01"];
const U1_MODES: U1Mode[] = ["live", "list", "dry"];

interface U1Row {
  id: string; date: string; mode: U1Mode; picked: boolean;
  batch: boolean; exit: number; freezeLines: number;
  watchExport: string[]; publication: boolean; planned: number | null;
}

const U1_ROWS: U1Row[] = [];
{
  let n = 0;
  for (const date of U1_DATES) {
    for (const mode of U1_MODES) {
      for (const picked of [true, false]) {
        n += 1;
        const frozen = date < "2026-12-18";
        const skipRefresh = !picked && mode !== "dry";
        U1_ROWS.push({
          id: `R-U1-${n}`,
          date, mode, picked,
          batch: picked && !frozen,
          exit: skipRefresh ? 0 : (!picked ? 0 : (frozen && mode !== "dry" ? 3 : 0)),
          freezeLines: picked && frozen ? 1 : 0,
          watchExport: (picked || skipRefresh) && mode !== "dry" ? ["watch", "export"] : [],
          publication: (picked || skipRefresh) && mode !== "dry",
          planned: mode === "dry" && picked ? (frozen ? 0 : 4) : null,
        });
      }
    }
  }
}

describe("FR-24 U1 Go freeze guard table", () => {
  for (const row of U1_ROWS) {
    const label = `${row.id} date=${row.date} mode=${row.mode} picked=${row.picked ? "yes" : "no"}`;
    jobCase(label, (f) => {
      if (row.mode === "list") {
        const pricing = readJson(f.pricing);
        pricing.pick_min_requests_per_month = 1;
        writeFileSync(f.pricing, `${JSON.stringify(pricing)}\n`);
      }
      const { pick, batchLog } = fr24Setup(f, 10, 10);
      const r = runJob(f, "write", {
        args: row.mode === "dry" ? ["--dry-run"] : [],
        env: fr24Env(f, pick, batchLog, row.date, row.picked),
      });
      const allLines = `${r.stdout}\n${r.stderr}`.split(/\r?\n/);
      const freeze = allLines.filter((line) => line === "DAILY GO FROZEN until 2026-12-18");
      expect(freeze.length, `${label}: freeze line count; stdout=${r.stdout} stderr=${r.stderr}`).toBe(row.freezeLines);
      expect(r.status, `${label}: job exit code; stdout=${r.stdout} stderr=${r.stderr}`).toBe(row.exit);
      expect(fr24BatchCalls(batchLog).length > 0, `${label}: batch started must be ${row.batch}; calls=${fr24BatchCalls(batchLog).join(" | ")}`).toBe(row.batch);
      expect(callLog(f), `${label}: watch and export calls`).toEqual(row.watchExport);
      expect(originHead(f) !== f.initial, `${label}: publication step must run=${row.publication}`).toBe(row.publication);
      if (row.planned !== null) {
        expect(lines(r, "DAILY DRY-RUN "), `${label}: dry-run planned line`).toEqual([`DAILY DRY-RUN planned=${row.planned}`]);
      } else if (row.mode === "dry") {
        expect(lines(r, "DAILY DRY-RUN "), `${label}: no dry-run planned line with no pick`).toEqual([]);
      }
    });
  }

  it("R-U1-31 freeze date constant named once beside an FR-10 comment", async () => {
    await check("R-U1-31 freeze date constant", () => {
      const cron = textIfExists(CRON);
      expect(cron, "R-U1-31 freeze date constant: harness/cron-daily.sh must exist").not.toBeNull();
      const text = cron as string;
      const hits = text.split("2026-12-18").length - 1;
      expect(hits, `R-U1-31 freeze date constant: the freeze date must be named exactly once; got ${hits}`).toBe(1);
      const cronLines = text.split(/\r?\n/);
      const at = cronLines.findIndex((line) => line.includes("GO_FREEZE_END") && line.includes("2026-12-18"));
      expect(at, "R-U1-31 freeze date constant: one GO_FREEZE_END line must hold the freeze date").toBeGreaterThanOrEqual(0);
      const near = cronLines.slice(Math.max(0, at - 3), at + 4).join("\n");
      expect(near.includes("FR-10"), "R-U1-31 freeze date constant: a comment beside GO_FREEZE_END must cite FR-10").toBe(true);
    });
  });
});

// ---------- FR-25: refresh the evidence file on pinned skip days ----------

const SKIP_DATE = "2026-12-19";
const SKIP_ROWS = [
  { id: "R-SK-1", name: "list-mode pinned skip writes its day record", list: true },
  { id: "R-SK-2", name: "pinned skip runs watch then export once", list: true },
  { id: "R-SK-3", name: "export exit 3 records reason and does not publish", list: true },
  { id: "R-SK-4", name: "writing exporter publishes and exits zero", list: true },
  { id: "R-SK-5", name: "non-list pinned skip refreshes", list: false },
  { id: "R-SK-6", name: "dry pinned skip keeps all refresh steps off", list: true },
  { id: "R-SK-7", name: "publish-off pinned skip keeps refresh steps off", list: true },
  { id: "R-SK-8", name: "lock stop keeps refresh steps off", list: true },
  { id: "R-SK-9", name: "last-start stop keeps refresh steps off", list: true },
];

describe("FR-25 skip-day refresh table", () => {
  for (const row of SKIP_ROWS) {
    jobCase(`${row.id} ${row.name}`, (f) => {
      const { pick, batchLog } = fr24Setup(f, 10, 10);
      if (row.list) {
        const pricing = readJson(f.pricing);
        pricing.pick_min_requests_per_month = 1;
        writeFileSync(f.pricing, `${JSON.stringify(pricing)}\n`);
      }
      const picked = row.id === "R-SK-9";
      const baseEnv = fr24Env(f, pick, batchLog, SKIP_DATE, picked);
      if (row.id === "R-SK-8") {
        script(join(f.bin, "flock"), "#!/usr/bin/env bash\nexit 1\n");
      }
      const opts: { args?: string[]; env?: Record<string, string> } = { env: baseEnv };
      let mode = "write";
      if (row.id === "R-SK-3") mode = "exit3";
      if (row.id === "R-SK-6") opts.args = ["--dry-run"];
      if (row.id === "R-SK-7") opts.env = { ...baseEnv, BENCH_DAILY_PUBLISH: "0" };
      if (row.id === "R-SK-9") {
        opts.env = { ...baseEnv, BENCH_DAILY_LAST_START: "01:00", BENCH_DAILY_NOW: "01:00" };
      }
      const r = runJob(f, mode, opts);
      const record = dayRecord(f, SKIP_DATE);
      const label = `${row.id} ${row.name}`;
      const expectedReason = row.list ? "no high-use model" : "no eligible model";

      if (row.id === "R-SK-1") {
        expect(record, `${label}: day record must exist`).not.toBeNull();
        expect(record?.date, `${label}: record date`).toBe(SKIP_DATE);
        expect(record?.reason, `${label}: skip reason`).toBe(expectedReason);
        expect(record?.run_ids, `${label}: run ids`).toEqual([]);
      } else if (row.id === "R-SK-2") {
        expect(callLog(f), `${label}: watch must precede export, each once`).toEqual(["watch", "export"]);
      } else if (row.id === "R-SK-3") {
        expect(r.status, `${label}: exit code`).toBe(3);
        expect(callLog(f), `${label}: watch and export calls`).toEqual(["watch", "export"]);
        expect(originHead(f), `${label}: origin must stay unchanged`).toBe(f.initial);
        expect(record?.evidence_export_reason, `${label}: export reason in day record`)
          .toBe("evidence: no content change: SR_STUB_NO_CHANGE");
      } else if (row.id === "R-SK-4") {
        const origin = originHead(f);
        expect(r.status, `${label}: exit code`).toBe(0);
        expect(callLog(f), `${label}: watch and export calls`).toEqual(["watch", "export"]);
        expect(origin, `${label}: origin must move`).not.toBe(f.initial);
        expect(commitFiles(f, origin), `${label}: evidence file must publish`)
          .toContain("docs/assets/data/evidence.json");
        expect(record?.reason, `${label}: skip reason stays in record`).toBe(expectedReason);
      } else if (row.id === "R-SK-5") {
        expect(record?.reason, `${label}: non-list reason`).toBe(expectedReason);
        expect(callLog(f), `${label}: watch and export calls`).toEqual(["watch", "export"]);
        expect(originHead(f), `${label}: publication must move origin`).not.toBe(f.initial);
      } else if (row.id === "R-SK-6") {
        expect(r.status, `${label}: exit code`).toBe(0);
        expect(record, `${label}: no day record`).toBeNull();
        expect(callLog(f), `${label}: no watch or export`).toEqual([]);
        expect(originHead(f), `${label}: no publication`).toBe(f.initial);
      } else if (row.id === "R-SK-7") {
        expect(r.status, `${label}: exit code`).toBe(3);
        expect(record?.reason, `${label}: skip reason`).toBe(expectedReason);
        expect(callLog(f), `${label}: no watch or export`).toEqual([]);
        expect(originHead(f), `${label}: no publication`).toBe(f.initial);
      } else if (row.id === "R-SK-8") {
        expect(r.status, `${label}: exit code`).toBe(3);
        expect(lines(r, "DAILY SKIP lock held"), `${label}: lock stop line`).toEqual(["DAILY SKIP lock held"]);
        expect(record, `${label}: no day record`).toBeNull();
        expect(callLog(f), `${label}: no watch or export`).toEqual([]);
        expect(originHead(f), `${label}: no publication`).toBe(f.initial);
      } else if (row.id === "R-SK-9") {
        expect(r.status, `${label}: exit code`).toBe(0);
        expect(lines(r, "DAILY STOP last-start "), `${label}: last-start stop line`)
          .toEqual(["DAILY STOP last-start 01:00"]);
        expect(record, `${label}: no day record`).toBeNull();
        expect(callLog(f), `${label}: no watch or export`).toEqual([]);
        expect(originHead(f), `${label}: no publication`).toBe(f.initial);
      }
      expect(fr24BatchCalls(batchLog), `${label}: no model batch starts`).toEqual([]);
    });
  }

  it("R-SK-10 supersedes exactly the ten unpicked live and list U1 rows", async () => {
    await check("R-SK-10 superseded U1 rows refresh", () => {
      const superseded = [
        "R-U1-2", "R-U1-4", "R-U1-8", "R-U1-10", "R-U1-14",
        "R-U1-16", "R-U1-20", "R-U1-22", "R-U1-26", "R-U1-28",
      ];
      const changed = U1_ROWS.filter((row) => superseded.includes(row.id));
      expect(changed.map((row) => row.id)).toEqual(superseded);
      for (const row of changed) {
        expect(row.exit, `${row.id}: writing exporter exit`).toBe(0);
        expect(row.watchExport, `${row.id}: watch and export`).toEqual(["watch", "export"]);
        expect(row.publication, `${row.id}: publication`).toBe(true);
      }
    });
  });
});

// ---------- Phase 2d adversarial: keep the old skip-day behavior dead ----------
// Each case names a live input that could bring the pre-FR-25 skip back: a
// frozen day, a stop-level Go window, an ingest hook, low memory, an off-list
// pick, the model cap, a full day, and an exporter with no content change.
// A green result here proves the old behavior stays off on real inputs.

function quotaLoggingStub(path: string, log: string, weekly: number, monthly: number): void {
  script(path, `#!/usr/bin/env bash
printf 'quota\\n' >> ${JSON.stringify(log)}
printf '%s' '{"usage":{"windows":{"weekly":{"usedPercent":${weekly}},"monthly":{"usedPercent":${monthly}}}}}'
`);
}

function ingestLoggingStub(path: string, log: string): void {
  script(path, `#!/usr/bin/env bash
printf 'ingest\\n' >> ${JSON.stringify(log)}
exit 0
`);
}

function countedPickStub(path: string, countFile: string): void {
  script(path, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const at = args.indexOf('--date');
const date = at >= 0 ? args[at + 1] : (process.env.BENCH_DAILY_DATE || '');
let n = 0;
try { n = Number(fs.readFileSync(${JSON.stringify(countFile)}, 'utf8')) || 0; } catch {}
fs.writeFileSync(${JSON.stringify(countFile)}, String(n + 1));
if (n > 0) {
  console.log(JSON.stringify({
    schema: 1, date, week: process.env.WEEK || '', model: null, reason: 'none',
    last_test: null, counts: {live: 0, candidates: 0, eligible: 0, untested: 0},
    excluded: {unpriced: [], gone: [], unservable: [], this_week: []}, order: [], group: 0, new: false,
  }));
  process.exit(3);
}
console.log(JSON.stringify({
  schema: 1, date, week: process.env.WEEK || '', model: 'glm-5.2', reason: 'untested',
  last_test: null, counts: {live: 0, candidates: 1, eligible: 1, untested: 1},
  excluded: {unpriced: [], gone: [], unservable: [], this_week: []}, order: [], group: 1, new: false,
}));
`);
}

function enableListMode(f: Fixture, min: number): void {
  const pricing = readJson(f.pricing);
  pricing.pick_min_requests_per_month = min;
  writeFileSync(f.pricing, `${JSON.stringify(pricing)}\n`);
}

function logLines(path: string): string[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split(/\r?\n/).filter((line) => line !== "");
}

function commitMessage(f: Fixture, sha: string): string {
  return git(["log", "-1", "--format=%B", sha], f.repo, f.home);
}

describe("Phase 2d adversarial: the old skip stays dead", () => {
  jobCase("ADV-SK-1 frozen skip day with a stop-level Go window still refreshes", (f) => {
    const { pick, batchLog } = fr24Setup(f, 81, 90);
    const quotaLog = join(f.root, "adv-quota-log.txt");
    writeFileSync(quotaLog, "");
    quotaLoggingStub(f.quota, quotaLog, 81, 90);
    enableListMode(f, 1);
    const r = runJob(f, "write", { env: fr24Env(f, pick, batchLog, "2026-12-17", false) });
    const record = dayRecord(f, "2026-12-17");
    expect(r.status, `ADV-SK-1 exit code; stdout=${r.stdout} stderr=${r.stderr}`).toBe(0);
    expect(lines(r, "DAILY GO FROZEN"), "ADV-SK-1: the Go freeze must not gate a skip day").toEqual([]);
    expect(lines(r, "DAILY SKIP go-guard:"), "ADV-SK-1: the 80 percent stop must not gate a skip day").toEqual([]);
    expect(logLines(quotaLog), "ADV-SK-1: a skip day must not read the Go budget").toEqual([]);
    expect(fr24BatchCalls(batchLog), "ADV-SK-1: a skip day starts no batch").toEqual([]);
    expect(callLog(f), "ADV-SK-1: watch then export once").toEqual(["watch", "export"]);
    expect(originHead(f), "ADV-SK-1: the publication must push").not.toBe(f.initial);
    expect(record?.reason, "ADV-SK-1: skip reason in the day record").toBe("no high-use model");
    expect(commitMessage(f, originHead(f)), "ADV-SK-1: the skip-day message names the reason")
      .toContain("no new runs (no high-use model)");
  });

  jobCase("ADV-SK-2 an ingest hook on disk stays unrun on a skip day", (f) => {
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    const ingestLog = join(f.root, "adv-ingest-log.txt");
    writeFileSync(ingestLog, "");
    ingestLoggingStub(join(f.repo, "harness/model-guide/ingest.sh"), ingestLog);
    enableListMode(f, 1);
    const r = runJob(f, "write", { env: fr24Env(f, pick, batchLog, "2026-12-19", false) });
    const record = dayRecord(f, "2026-12-19");
    expect(r.status, `ADV-SK-2 exit code; stdout=${r.stdout} stderr=${r.stderr}`).toBe(0);
    expect(record?.reason, "ADV-SK-2: the day record is written").toBe("no high-use model");
    expect(logLines(ingestLog), "ADV-SK-2: the ingest must not run on a skip day").toEqual([]);
    expect(lines(r, "DAILY INGEST "), "ADV-SK-2: no ingest line on a skip day").toEqual([]);
    expect(callLog(f), "ADV-SK-2: the watch and the export still run").toEqual(["watch", "export"]);
  });

  jobCase("ADV-SK-2b the same ingest hook runs on a picked day", (f) => {
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    const ingestLog = join(f.root, "adv-ingest-log.txt");
    writeFileSync(ingestLog, "");
    ingestLoggingStub(join(f.repo, "harness/model-guide/ingest.sh"), ingestLog);
    const r = runJob(f, "write", { env: fr24Env(f, pick, batchLog, "2026-12-19", true) });
    expect(r.status, `ADV-SK-2b exit code; stdout=${r.stdout} stderr=${r.stderr}`).toBe(0);
    expect(logLines(ingestLog), "ADV-SK-2b: the hook seam is live on a model day").toEqual(["ingest"]);
  });

  jobCase("ADV-SK-3 the low-memory stop still refreshes nothing", (f) => {
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    writeFileSync(f.meminfo, "MemTotal: 16384000 kB\nMemAvailable: 1000000 kB\n");
    const env = { ...fr24Env(f, pick, batchLog, "2026-12-19", false), BENCH_MEM_WAIT_S: "0" };
    const r = runJob(f, "write", { env });
    expect(r.status, `ADV-SK-3 exit code; stdout=${r.stdout} stderr=${r.stderr}`).toBe(3);
    expect(lines(r, "DAILY SKIP memory:").length, "ADV-SK-3: one memory stop line").toBe(1);
    expect(dayRecord(f, "2026-12-19"), "ADV-SK-3: no day record").toBeNull();
    expect(callLog(f), "ADV-SK-3: no watch or export").toEqual([]);
    expect(originHead(f), "ADV-SK-3: no publication").toBe(f.initial);
  });

  jobCase("ADV-SK-4 an off-list pick still stops before the refresh", (f) => {
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    enableListMode(f, 200);
    const r = runJob(f, "write", { env: fr24Env(f, pick, batchLog, "2026-12-19", true) });
    expect(r.status, `ADV-SK-4 exit code; stdout=${r.stdout} stderr=${r.stderr}`).toBe(3);
    expect(lines(r, "DAILY SKIP not high-use: glm-5.2"), "ADV-SK-4: the not-high-use stop line")
      .toEqual(["DAILY SKIP not high-use: glm-5.2"]);
    expect(dayRecord(f, "2026-12-19"), "ADV-SK-4: no day record").toBeNull();
    expect(callLog(f), "ADV-SK-4: no watch or export").toEqual([]);
    expect(fr24BatchCalls(batchLog), "ADV-SK-4: no batch").toEqual([]);
    expect(originHead(f), "ADV-SK-4: no publication").toBe(f.initial);
  });

  jobCase("ADV-SK-5 the model cap still ends a list day after one model", (f) => {
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    enableListMode(f, 1);
    const env = { ...fr24Env(f, pick, batchLog, "2026-12-19", true), BENCH_DAILY_MAX_MODELS: "1" };
    const r = runJob(f, "write", { env });
    expect(r.status, `ADV-SK-5 exit code; stdout=${r.stdout} stderr=${r.stderr}`).toBe(0);
    expect(lines(r, "DAILY STOP max-models 1"), "ADV-SK-5: the max-models stop line")
      .toEqual(["DAILY STOP max-models 1"]);
    expect(originHead(f), "ADV-SK-5: the model cycle still publishes").not.toBe(f.initial);
    expect(callLog(f), "ADV-SK-5: watch then export once").toEqual(["watch", "export"]);
  });

  jobCase("ADV-SK-6 the caught-up stop keeps the model-cycle day record", (f) => {
    const { batchLog } = fr24Setup(f, 10, 10);
    const pick = join(f.root, "adv-count-pick.cjs");
    countedPickStub(pick, join(f.root, "adv-pick-count.txt"));
    enableListMode(f, 1);
    const r = runJob(f, "write", { env: fr24Env(f, pick, batchLog, "2026-12-19", false) });
    const record = dayRecord(f, "2026-12-19");
    expect(r.status, `ADV-SK-6 exit code; stdout=${r.stdout} stderr=${r.stderr}`).toBe(0);
    expect(lines(r, "DAILY STOP caught up"), "ADV-SK-6: the caught-up stop line")
      .toEqual(["DAILY STOP caught up"]);
    expect(callLog(f), "ADV-SK-6: one watch and one export for the day").toEqual(["watch", "export"]);
    expect(record?.run_ids?.length, "ADV-SK-6: the model-cycle run list must survive")
      .toBeGreaterThan(0);
    expect(lines(r, "DAILY PUSH ").length, "ADV-SK-6: one push only").toBe(1);
  });

  jobCase("ADV-SK-7 a skip day with no content change exits 3, no push", (f) => {
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    enableListMode(f, 1);
    const r = runJob(f, "same", { env: fr24Env(f, pick, batchLog, "2026-12-19", false) });
    const record = dayRecord(f, "2026-12-19");
    expect(r.status, `ADV-SK-7 exit code; stdout=${r.stdout} stderr=${r.stderr}`).toBe(3);
    expect(lines(r, "DAILY PUBLISH none"), "ADV-SK-7: the no-change exit line")
      .toEqual(["DAILY PUBLISH none"]);
    expect(lines(r, "DAILY PUSH "), "ADV-SK-7: no push on a no-change day").toEqual([]);
    expect(callLog(f), "ADV-SK-7: watch then export once").toEqual(["watch", "export"]);
    expect(originHead(f), "ADV-SK-7: origin stays unchanged").toBe(f.initial);
    expect(record?.reason, "ADV-SK-7: the skip reason stays in the record").toBe("no high-use model");
  });

  jobCase("ADV-SK-8 a non-list skip day that pushes exits 0", (f) => {
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    const r = runJob(f, "write", { env: fr24Env(f, pick, batchLog, "2026-12-19", false) });
    const record = dayRecord(f, "2026-12-19");
    expect(r.status, `ADV-SK-8 exit code; stdout=${r.stdout} stderr=${r.stderr}`).toBe(0);
    expect(originHead(f), "ADV-SK-8: the publication must push").not.toBe(f.initial);
    expect(record?.reason, "ADV-SK-8: the non-list reason stays in the record").toBe("no eligible model");
    expect(commitMessage(f, originHead(f)), "ADV-SK-8: the message names the non-list reason")
      .toContain("no new runs (no eligible model)");
  });
});

interface U3Row { id: string; window: "weekly" | "monthly"; pct: number }
const U3_ROWS: U3Row[] = [];
{
  let n = 0;
  for (const window of ["weekly", "monthly"] as Array<"weekly" | "monthly">) {
    for (const pct of [79, 80, 80.5, 99, 100]) {
      n += 1;
      U3_ROWS.push({ id: `R-U3-${n}`, window, pct });
    }
  }
}

describe("FR-24 U3 monthly 80 percent stop table", () => {
  for (const row of U3_ROWS) {
    const label = `${row.id} window=${row.window} used=${row.pct}`;
    jobCase(label, (f) => {
      const weekly = row.window === "weekly" ? row.pct : 10;
      const monthly = row.window === "monthly" ? row.pct : 10;
      const { pick, batchLog } = fr24Setup(f, weekly, monthly);
      const r = runJob(f, "none", {
        args: ["--dry-run"],
        env: fr24Env(f, pick, batchLog, "2026-12-18", true),
      });
      const stop = row.pct > 80;
      if (stop) {
        expect(lines(r, "DAILY SKIP go-guard:"), `${label}: stop line; stdout=${r.stdout} stderr=${r.stderr}`)
          .toEqual([`DAILY SKIP go-guard: ${row.window} used ${row.pct} percent`]);
        expect(lines(r, "DAILY GO-GUARD "), `${label}: a stop row prints no clean guard line`).toEqual([]);
        expect(lines(r, "DAILY DRY-RUN "), `${label}: a stop row plans no batch`).toEqual(["DAILY DRY-RUN planned=0"]);
        expect(fr24BatchCalls(batchLog).length, `${label}: a stop row starts no batch`).toBe(0);
      } else {
        expect(lines(r, "DAILY SKIP go-guard:"), `${label}: a no-stop row prints no stop line; stdout=${r.stdout} stderr=${r.stderr}`).toEqual([]);
        expect(lines(r, "DAILY GO-GUARD "), `${label}: clean guard line`)
          .toEqual([`DAILY GO-GUARD weekly=${weekly} monthly=${monthly}`]);
        expect(lines(r, "DAILY DRY-RUN "), `${label}: a no-stop row plans four batches`).toEqual(["DAILY DRY-RUN planned=4"]);
        expect(fr24BatchCalls(batchLog).length, `${label}: a no-stop row starts four batch dry runs`).toBe(4);
      }
      expect(r.status, `${label}: dry job exit code; stdout=${r.stdout} stderr=${r.stderr}`).toBe(0);
    });
  }
});

const U4_ROWS: Array<{
  id: string;
  claim: string;
  path: string;
  fileName: string;
  fragment: string;
  present: boolean;
  also?: Array<{ fragment: string; present: boolean }>;
}> = [
  { id: "R-U4-1", claim: "nightly timer calendar", path: README, fileName: "DEVELOPING.md", fragment: "OnCalendar=*-*-* 01:00:00", present: true },
  { id: "R-U4-2", claim: "freeze attributed to the job guard", path: README, fileName: "DEVELOPING.md", fragment: "The daily job guard starts no new Go batch run until 2026-12-18.", present: true },
  {
    id: "R-U4-3", claim: "served unpriced model stays a candidate and price fields stay frozen", path: README, fileName: "DEVELOPING.md",
    fragment: "A served model with no valid public price stays a candidate.", present: true,
    also: [
      { fragment: "The price table `harness/go-pricing.json` stays frozen. Do not edit its price fields.", present: true },
      { fragment: "When a day record lists an unpriced model, add its price to `harness/go-pricing.json`. Copy the price from `https://opencode.ai/docs/go/`. The model then becomes an untested candidate.", present: false },
    ],
  },
  { id: "R-U4-4", claim: "eighty percent stop on either window in README", path: README, fileName: "DEVELOPING.md", fragment: "It stops batches above 80 percent on either window.", present: true },
  { id: "R-U4-5", claim: "eighty percent stop on either window in routine", path: ROUTINE, fileName: "harness/standing-routine.md", fragment: "Stop batches above 80 percent on either the Go weekly or monthly window.", present: true },
  { id: "R-U4-6", claim: "no old timer calendar in README", path: README, fileName: "DEVELOPING.md", fragment: "OnCalendar=Wed,Sun", present: false },
];

describe("FR-24 U4 README and routine text claims", () => {
  for (const row of U4_ROWS) {
    it(`${row.id} ${row.claim}`, async () => {
      await check(`${row.id} ${row.claim}`, () => {
        const text = textIfExists(row.path);
        expect(text, `${row.id} ${row.claim}: ${row.fileName} must exist`).not.toBeNull();
        for (const item of [{ fragment: row.fragment, present: row.present }, ...(row.also ?? [])]) {
          expect((text as string).includes(item.fragment),
            `${row.id} ${row.claim}: ${row.fileName} must hold exact fragment present=${item.present}: "${item.fragment}"`).toBe(item.present);
        }
      });
    });
  }
});

// ---------- FR-26 job-output rows (plan task 2.31) ----------

// The five tracked paths the ingest rewrites before the export (FR-26).
const INGEST_DOC_PATHS = [
  "docs/assets/data/benchmark.json",
  "docs/assets/data/bugfix.json",
  "docs/assets/data/model-guide.json",
  "docs/assets/data/real-work.json",
  "docs/assets/data/tracks.json",
];

// The published review score file. The model-guide update refreshes it (spec
// FR-1), so the job passes it to the exporter (spec FR-4, amendment A1).
const REVIEW_JSON_PATH = "docs/assets/data/review.json";

// The seven --job-output paths of FR-26 and amendment A1: the five ingest
// outputs, the refreshed review.json, and the exporter's own output, which the
// job overwrites on every publish day.
const JOB_OUTPUT_PATHS = [...INGEST_DOC_PATHS, REVIEW_JSON_PATH, "docs/assets/data/evidence.json"];

/**
 * Commit the five ingest outputs and the job's own harness stubs, so the ingest
 * later makes the only tracked change. A path in `extra` is committed clean,
 * so a case can dirty it after the commit.
 */
function seedIngestOutputs(f: Fixture, extra: string[] = []): void {
  for (const rel of [...INGEST_DOC_PATHS, ...extra]) {
    mkdirSync(dirname(join(f.repo, rel)), { recursive: true });
    writeFileSync(join(f.repo, rel), "{}\n");
  }
  // The exporter stub is tracked in the job copy. Commit it before the job runs,
  // so the test's own stub write is not an unlisted dirty path at export time.
  git(["add", "--", ...INGEST_DOC_PATHS, ...extra,
    "harness/export-evidence.py", "harness/model-guide/ingest.sh"], f.repo, f.home);
  git(["commit", "-q", "-m", "seed ingest outputs and job stubs"], f.repo, f.home);
  git(["push", "-q", "origin", "main"], f.repo, f.home);
}

/**
 * Ingest hook: logs the call and rewrites the five tracked docs paths, and each
 * path in `extra` (a committed review.json for the RJ-D rows).
 */
function ingestRewriteStub(path: string, log: string, repo: string, extra: string[] = []): void {
  const rows = [...INGEST_DOC_PATHS, ...extra].map((rel) => JSON.stringify(rel)).join(" ");
  script(path, `#!/usr/bin/env bash
printf 'ingest\\n' >> ${JSON.stringify(log)}
for rel in ${rows}; do
  mkdir -p "$(dirname ${JSON.stringify(repo)}/$rel")"
  printf '{"ingested": true}\\n' > ${JSON.stringify(repo)}/"$rel"
done
exit 0
`);
}

/** Exporter stub: logs the --job-output list, then applies the dirty-tree rule. */
function exportArgvStub(log: string, repo: string): string {
  return `#!/usr/bin/env python3
import json, os, subprocess, sys
repo = ${JSON.stringify(repo)}
call_log = os.environ.get("SR_STUB_LOG")
if call_log:
    with open(call_log, "a", encoding="utf-8") as handle:
        handle.write("export\\n")
args = sys.argv[1:]
allowed = []
i = 0
while i < len(args):
    if args[i] == "--job-output" and i + 1 < len(args):
        allowed.append(args[i + 1])
        i += 2
        continue
    if args[i].startswith("--job-output="):
        allowed.append(args[i].split("=", 1)[1])
    i += 1
with open(${JSON.stringify(log)}, "a", encoding="utf-8") as handle:
    handle.write(json.dumps(allowed) + "\\n")
res = subprocess.run(["git", "status", "--porcelain"], cwd=repo,
                     stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
dirty = []
for line in res.stdout.splitlines():
    if line.startswith("??") or line.strip() == "":
        continue
    path = line[3:]
    if " -> " in path:
        path = path.split(" -> ", 1)[1]
    dirty.append(path.strip().strip('"'))
outside = [path for path in dirty if path not in allowed]
if outside:
    print("dirty tree: the repository has uncommitted changes", file=sys.stderr)
    sys.exit(2)
print("no content change: SR_STUB_NO_CHANGE")
sys.exit(3)
`;
}

/**
 * Run one picked day whose ingest rewrites the five tracked docs paths. With
 * `rewriteReview`, a committed review.json is rewritten too, as a refresh of
 * the review score file leaves it (RJ-D4, RJ-D5).
 */
function runIngestJob(f: Fixture, opts: { unrelatedDirtyPath?: string; rewriteReview?: boolean } = {}): { r: JobResult; argv: string[][]; ingestLog: string } {
  const { pick, batchLog } = fr24Setup(f, 10, 10);
  const ingestLog = join(f.root, "rdt-ingest-log.txt");
  writeFileSync(ingestLog, "");
  const argvLog = join(f.root, "rdt-export-argv.txt");
  writeFileSync(argvLog, "");
  const reviewRows = opts.rewriteReview ? [REVIEW_JSON_PATH] : [];
  ingestRewriteStub(join(f.repo, "harness/model-guide/ingest.sh"), ingestLog, f.repo, reviewRows);
  script(join(f.repo, "harness/export-evidence.py"), exportArgvStub(argvLog, f.repo));
  seedIngestOutputs(f, [...reviewRows, ...(opts.unrelatedDirtyPath ? [opts.unrelatedDirtyPath] : [])]);
  if (opts.unrelatedDirtyPath) {
    // A tracked change outside the five outputs must still fail the export.
    writeFileSync(join(f.repo, opts.unrelatedDirtyPath), "unrelated change at export time\n");
  }
  const r = runJob(f, "write", { env: fr24Env(f, pick, batchLog, "2026-12-19", true) });
  const argv = logLines(argvLog).map((line) => JSON.parse(line) as string[]);
  return { r, argv, ingestLog };
}

describe("FR-26 job-output rows", () => {
  jobCase("R-DT-5 a picked day with ingest outputs exports through the job-output list", (f) => {
    const { r, argv, ingestLog } = runIngestJob(f);
    expect(logLines(ingestLog), "R-DT-5: the ingest hook must run once").toEqual(["ingest"]);
    expect(callLog(f), `R-DT-5: watch then export once; stdout=${r.stdout} stderr=${r.stderr}`).toEqual(["watch", "export"]);
    expect(argv.length, `R-DT-5: the exporter stub must run once\n${r.stdout}\n${r.stderr}`).toBe(1);
    // The stub logs exactly the --job-output values it parses, so this list is
    // the seven paths the job passed. ADV-DT-11 proves the --job-output flags
    // in the full argv.
    const passed = argv[0] ?? [];
    expect(passed.length, `R-DT-5: the exporter must receive the seven --job-output paths; stdout=${r.stdout} stderr=${r.stderr}`)
      .toBe(JOB_OUTPUT_PATHS.length);
    expect([...passed].sort(), `R-DT-5: the list must equal the five ingest outputs plus review.json and evidence.json; stdout=${r.stdout} stderr=${r.stderr}`)
      .toEqual([...JOB_OUTPUT_PATHS].sort());
    expect(new Set(passed).size, `R-DT-5: the list must hold no duplicate path; stdout=${r.stdout} stderr=${r.stderr}`)
      .toBe(JOB_OUTPUT_PATHS.length);
    expect([0, 3].includes(r.status as number), `R-DT-5: the job must exit 0 or 3, never 1 or 2; got ${r.status}\n${r.stdout}\n${r.stderr}`)
      .toBe(true);
  });

  jobCase("R-DT-5b an unrelated tracked change fails the job with the list passed", (f) => {
    const { r, argv } = runIngestJob(f, { unrelatedDirtyPath: "docs/assets/data/unrelated.txt" });
    expect(argv.length, `R-DT-5b: the exporter stub must run once\n${r.stdout}\n${r.stderr}`).toBe(1);
    expect(argv[0]?.length ?? 0, `R-DT-5b: the exporter must receive the seven paths; stdout=${r.stdout} stderr=${r.stderr}`)
      .toBe(JOB_OUTPUT_PATHS.length);
    expect(r.status, `R-DT-5b: an unlisted tracked path must fail the job with exit 2; got ${r.status}\n${r.stdout}\n${r.stderr}`)
      .toBe(2);
  });

  // RJ-D3 falsified by: a case list that leaves review.json out of the
  // --job-output paths, or a path that PUBLISH_ALLOW does not hold.
  it("RJ-D3 the job-output case list and PUBLISH_ALLOW name docs/assets/data/review.json", async () => {
    await check("RJ-D3 job-output case list names review.json", () => {
      const cron = textIfExists(CRON);
      expect(cron, "RJ-D3: harness/cron-daily.sh must exist").not.toBeNull();
      const text = cron as string;
      // The case list is the pattern block that precedes the --job-output push.
      const caseList = /case "\$path" in\s*\n([^\n]*)\n\s*EVIDENCE_ARGS\+=\(--job-output "\$path"\)/.exec(text);
      expect(caseList, "RJ-D3: the case list before EVIDENCE_ARGS+=(--job-output \"$path\") must exist").not.toBeNull();
      const entries = [...(caseList as RegExpExecArray)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
      expect(entries, `RJ-D3: the --job-output case list must name ${REVIEW_JSON_PATH}; got ${JSON.stringify(entries)}`)
        .toContain(REVIEW_JSON_PATH);
      expect(entries.filter((entry) => entry === REVIEW_JSON_PATH).length,
        "RJ-D3: the --job-output case list must name review.json once").toBe(1);
      const allowMatch = /PUBLISH_ALLOW=\(([^)]*)\)/.exec(text);
      expect(allowMatch, "RJ-D3: the PUBLISH_ALLOW block must exist").not.toBeNull();
      const allow = [...(allowMatch as RegExpExecArray)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
      expect(allow, `RJ-D3: PUBLISH_ALLOW must hold ${REVIEW_JSON_PATH}`).toContain(REVIEW_JSON_PATH);
      for (const entry of entries) {
        expect(allow, `RJ-D3: ${entry} of the case list must come from PUBLISH_ALLOW`).toContain(entry);
      }
    });
  });

  // RJ-D4 falsified by: a day on which the refreshed review.json is a dirty
  // tracked path that the job does not pass to the exporter (exit 2).
  jobCase("RJ-D4 a picked day whose ingest rewrites a committed review.json exports and never exits 2", (f) => {
    const { r, argv } = runIngestJob(f, { rewriteReview: true });
    expect(argv.length, `RJ-D4: the exporter stub must run once\n${r.stdout}\n${r.stderr}`).toBe(1);
    expect(argv[0] ?? [], `RJ-D4: the job must pass ${REVIEW_JSON_PATH} to the exporter; stdout=${r.stdout} stderr=${r.stderr}`)
      .toContain(REVIEW_JSON_PATH);
    expect(r.status, `RJ-D4: a changed review.json must not fail the job; got ${r.status}\n${r.stdout}\n${r.stderr}`)
      .not.toBe(2);
    expect([0, 3].includes(r.status as number), `RJ-D4: the job must exit 0 or 3; got ${r.status}\n${r.stdout}\n${r.stderr}`)
      .toBe(true);
    expect(`${r.stdout}${r.stderr}`, "RJ-D4: the exporter must give no dirty-tree reason")
      .not.toContain("dirty tree: the repository has uncommitted changes");
  });

  // RJ-D5 guard (passes at HEAD): a tracked change outside the list still
  // fails the job when review.json is changed too. R-DT-5b holds the count of
  // seven; this case adds that the unrelated path never joins the list.
  jobCase("RJ-D5 a changed review.json plus an unrelated tracked change still fails with exit 2", (f) => {
    const unrelated = "docs/assets/data/unrelated.txt";
    const { r, argv } = runIngestJob(f, { rewriteReview: true, unrelatedDirtyPath: unrelated });
    expect(argv.length, `RJ-D5: the exporter stub must run once\n${r.stdout}\n${r.stderr}`).toBe(1);
    expect(argv[0] ?? [], `RJ-D5: the unrelated path must stay out of the list; stdout=${r.stdout} stderr=${r.stderr}`)
      .not.toContain(unrelated);
    expect(r.status, `RJ-D5: an unlisted tracked path must fail the job with exit 2; got ${r.status}\n${r.stdout}\n${r.stderr}`)
      .toBe(2);
    expect(`${r.stdout}${r.stderr}`, "RJ-D5: the exporter must give the dirty-tree reason")
      .toContain("dirty tree: the repository has uncommitted changes");
  });

  it("R-DT-6 the job-output list equals the five ingest outputs plus review.json and evidence.json and no other path", async () => {
    await check("R-DT-6 job-output list contents", () => {
      const f = fixture();
      try {
        const { argv } = runIngestJob(f);
        const cron = textIfExists(CRON);
        expect(cron, "R-DT-6: harness/cron-daily.sh must exist").not.toBeNull();
        const match = /PUBLISH_ALLOW=\(([^)]*)\)/.exec(cron as string);
        expect(match, "R-DT-6: the PUBLISH_ALLOW block must exist").not.toBeNull();
        const allow = [...(match as RegExpExecArray)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
        expect(argv.length, "R-DT-6: the exporter stub must run once").toBe(1);
        const passed = argv[0] ?? [];
        expect(passed.length, `R-DT-6: the list must hold seven paths; got ${JSON.stringify(passed)}`).toBe(JOB_OUTPUT_PATHS.length);
        expect([...passed].sort(), "R-DT-6: the list must equal the five ingest outputs plus review.json and evidence.json").toEqual([...JOB_OUTPUT_PATHS].sort());
        for (const rel of passed) {
          expect(allow, `R-DT-6: ${rel} must come from PUBLISH_ALLOW`).toContain(rel);
          expect(rel.endsWith("/"), `R-DT-6: ${rel} must name a file, not a directory`).toBe(false);
          expect(["docs/", "harness/", "measure/", "reports/"], `R-DT-6: ${rel} must not be a tree path`).not.toContain(rel);
        }
      } finally {
        rmSync(f.root, { recursive: true, force: true });
      }
    });
  });
});


// ---------- Phase 2e adversarial job rows (plan task 2.38) ----------

const EVIDENCE_FIX = resolve(HARNESS, "tests/meta/fixtures/evidence");

/** Exporter stub that logs its whole argv, then exits 3 with no write. */
function argvLoggingExporter(log: string): string {
  return `#!/usr/bin/env python3
import json, sys
with open(${JSON.stringify(log)}, "a", encoding="utf-8") as handle:
    handle.write(json.dumps(sys.argv[1:]) + "\\n")
print("no content change: SR_STUB_NO_CHANGE")
sys.exit(3)
`;
}

/** Run one job day whose exporter logs its whole argv. */
function runArgvDay(f: Fixture, opts: { picked: boolean; listMode?: boolean; publishOff?: boolean } = { picked: true }): { r: JobResult; argv: string[][] } {
  const { pick, batchLog } = fr24Setup(f, 10, 10);
  const argvLog = join(f.root, "advdt-export-argv.txt");
  writeFileSync(argvLog, "");
  if (opts.listMode) {
    const pricing = readJson(f.pricing);
    pricing.pick_min_requests_per_month = 1;
    writeFileSync(f.pricing, `${JSON.stringify(pricing)}\n`);
  }
  ingestRewriteStub(join(f.repo, "harness/model-guide/ingest.sh"), join(f.root, "advdt-ingest-log.txt"), f.repo);
  script(join(f.repo, "harness/export-evidence.py"), argvLoggingExporter(argvLog));
  seedIngestOutputs(f);
  const env: Record<string, string> = { ...fr24Env(f, pick, batchLog, "2026-12-19", opts.picked) };
  if (opts.publishOff) env.BENCH_DAILY_PUBLISH = "0";
  const r = runJob(f, "write", { env });
  const argv = logLines(argvLog).map((line) => JSON.parse(line) as string[]);
  return { r, argv };
}

/** The --job-output values of one exporter argv. */
function jobOutputValues(argv: string[]): string[] {
  const values: string[] = [];
  argv.forEach((arg, at) => {
    if (arg === "--job-output") values.push(argv[at + 1] ?? "");
  });
  return values;
}

/** Replace the exporter stub with the real exporter and its fixture inputs. */
function installRealExporter(f: Fixture): void {
  copyFileSync(join(HARNESS, "export-evidence.py"), join(f.repo, "harness/export-evidence.py"));
  copyFileSync(join(HARNESS, "model-guide/real-work.ts"), join(f.repo, "harness/model-guide/real-work.ts"));
  copyFileSync(join(HARNESS, "revisions.ts"), join(f.repo, "harness/revisions.ts"));
  cpSync(join(EVIDENCE_FIX, "runs"), join(f.repo, "runs"), { recursive: true });
  cpSync(join(EVIDENCE_FIX, "runs"), f.runs, { recursive: true });
  const inputs: Record<string, string> = {
    "docs/assets/data/benchmark.json": "benchmark.json",
    "docs/assets/data/tracks.json": "tracks.json",
    "docs/assets/data/review.json": "review.json",
    "docs/assets/data/real-work.json": "real-work.json",
    "harness/model-guide/routes.json": "model-guide-routes.json",
  };
  for (const [rel, name] of Object.entries(inputs)) copyFileSync(join(EVIDENCE_FIX, name), join(f.repo, rel));
  mkdirSync(join(f.home, ".config/ra-quota"), { recursive: true });
  copyFileSync(join(EVIDENCE_FIX, "routes.json"), join(f.home, ".config/ra-quota/routes.json"));
}

/**
 * Ingest hook for the real-exporter days: it rewrites the five tracked docs
 * paths and changes one benchmark score, so the evidence content changes.
 */
function ingestRealRewriteStub(log: string, repo: string): void {
  script(join(repo, "harness/model-guide/ingest.sh"), `#!/usr/bin/env bash
set -euo pipefail
printf 'ingest\\n' >> ${JSON.stringify(log)}
python3 - ${JSON.stringify(repo)} <<'PY'
import json, os, sys
repo = sys.argv[1]
path = os.path.join(repo, "docs/assets/data/benchmark.json")
with open(path, encoding="utf-8") as handle:
    doc = json.load(handle)
doc["models"][0]["score"]["total"] = 91
with open(path, "w", encoding="utf-8") as handle:
    json.dump(doc, handle, indent=2)
for rel in ["docs/assets/data/bugfix.json", "docs/assets/data/model-guide.json",
            "docs/assets/data/tracks.json", "docs/assets/data/real-work.json"]:
    full = os.path.join(repo, rel)
    text = "{}"
    if os.path.exists(full):
        with open(full, encoding="utf-8") as handle:
            text = handle.read()
    with open(full, "w", encoding="utf-8") as handle:
        handle.write(text.rstrip("\\n") + "\\n\\n")
PY
`);
}

/**
 * Seed a job copy for the real exporter. The tracked evidence.json is the
 * real revision 1 export. With `localCommit`, local main holds one commit
 * that origin/main lacks, as the live checkout holds unpublished commits.
 */
function seedRealEvidenceRepo(f: Fixture, localCommit: boolean): void {
  installRealExporter(f);
  ingestRealRewriteStub(join(f.root, "advdt-ingest-log.txt"), f.repo);
  // The live tree tracks two more ingest outputs than the evidence fixtures hold.
  for (const rel of ["docs/assets/data/bugfix.json", "docs/assets/data/model-guide.json"]) {
    if (!existsSync(join(f.repo, rel))) writeFileSync(join(f.repo, rel), rel.endsWith("model-guide.json") ? '{"rows":[]}\n' : "{}\n");
  }
  git(["add", "-A"], f.repo, f.home);
  git(["commit", "-qm", "seed real evidence inputs"], f.repo, f.home);
  const first = spawnSync("python3", ["harness/export-evidence.py", "--out", "docs/assets/data/evidence.json"], {
    cwd: f.repo, encoding: "utf8",
    env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: f.home, LANG: "C.UTF-8" },
  });
  if (first.status !== 0) throw new Error(`ADV-DT seed: the first real export must exit 0; ${first.stdout}${first.stderr}`);
  git(["add", "-A"], f.repo, f.home);
  git(["commit", "-qm", "seed evidence revision 1"], f.repo, f.home);
  if (localCommit) {
    writeFileSync(join(f.repo, "local-notes.txt"), "unpublished local work\n");
    git(["add", "local-notes.txt"], f.repo, f.home);
    git(["commit", "-qm", "local commit ahead of origin"], f.repo, f.home);
  }
  git(["push", "-q", "origin", "main"], f.repo, f.home);
}

/** Run one picked day with the real exporter at `date`. */
function runRealEvidenceDay(f: Fixture, pick: string, batchLog: string, date: string): JobResult {
  return runJob(f, "write", { env: fr24Env(f, pick, batchLog, date, true) });
}

/** Tracked changes of the job copy; untracked paths are left out. */
function trackedChanges(f: Fixture): string[] {
  return git(["status", "--porcelain"], f.repo, f.home).split("\n").filter((line) => line !== "" && !line.startsWith("??"));
}

describe("Phase 2e adversarial job rows", () => {
  for (const row of [
    { name: "normal picked day", picked: true, listMode: false },
    { name: "FR-25 skip day", picked: false, listMode: false },
    { name: "list mode picked day", picked: true, listMode: true },
    { name: "list mode skip day", picked: false, listMode: true },
  ]) {
    jobCase(`ADV-DT-11 the job passes the seven paths and no other value: ${row.name}`, (f) => {
      const { r, argv } = runArgvDay(f, row);
      expect(argv.length, `ADV-DT-11 ${row.name}: the exporter must run once\n${r.stdout}\n${r.stderr}`).toBe(1);
      const args = argv[0] ?? [];
      const flags: string[] = [];
      for (let at = 0; at < args.length; at += 2) {
        flags.push(args[at] ?? "");
        expect(args[at + 1], `ADV-DT-11 ${row.name}: ${args[at]} must hold a value`).toBeDefined();
      }
      // Every argument is a flag and a value. The flag set holds --out, --catalog, and --job-output only.
      expect([...new Set(flags)].sort(), `ADV-DT-11 ${row.name}: the flag set must add only --job-output`).toEqual(["--catalog", "--job-output", "--out"]);
      const values = jobOutputValues(args);
      expect(values.length, `ADV-DT-11 ${row.name}: seven --job-output values, one for each path`).toBe(JOB_OUTPUT_PATHS.length);
      expect([...values].sort(), `ADV-DT-11 ${row.name}: the list must equal the five ingest outputs plus review.json and evidence.json`).toEqual([...JOB_OUTPUT_PATHS].sort());
      expect(new Set(values).size, `ADV-DT-11 ${row.name}: no duplicate value`).toBe(values.length);
      for (const value of values) {
        expect(value.endsWith("/"), `ADV-DT-11 ${row.name}: ${value} must name a file`).toBe(false);
        expect(value.startsWith("/"), `ADV-DT-11 ${row.name}: ${value} must be repo-relative`).toBe(false);
      }
      expect([0, 3].includes(r.status as number), `ADV-DT-11 ${row.name}: the job must exit 0 or 3; got ${r.status}\n${r.stdout}\n${r.stderr}`).toBe(true);
    });
  }

  jobCase("ADV-DT-12 a publish-off run and a dry run pass no export call, so no extra path", (f) => {
    const off = runArgvDay(f, { picked: true, publishOff: true });
    expect(off.argv, `ADV-DT-12 publish-off: the exporter must not run\n${off.r.stdout}\n${off.r.stderr}`).toEqual([]);
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    const r = runJob(f, "write", { args: ["--dry-run"], env: fr24Env(f, pick, batchLog, "2026-12-19", true) });
    expect(r.status, `ADV-DT-12 dry run: exit code\n${r.stdout}\n${r.stderr}`).toBe(0);
    expect(`${r.stdout}${r.stderr}`, "ADV-DT-12 dry run: no export call").not.toContain("no content change: SR_STUB_NO_CHANGE");
  });

  // The real exporter runs in the job copy on two successive days. Day 1
  // publishes a new evidence revision. Day 2 must export again (FR-26: the
  // routine must export on two successive days).
  jobCase("ADV-DT-13 two successive days export when local main equals origin/main", (f) => {
    seedRealEvidenceRepo(f, false);
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    const day1 = runRealEvidenceDay(f, pick, batchLog, "2026-12-19");
    expect(day1.status, `ADV-DT-13 day 1 must exit 0; got ${day1.status}\n${day1.stdout}\n${day1.stderr}`).toBe(0);
    const afterDay1 = trackedChanges(f);
    const day2 = runRealEvidenceDay(f, pick, batchLog, "2026-12-20");
    expect([0, 3].includes(day2.status as number),
      `ADV-DT-13 day 2 must exit 0 or 3 with the real exporter; got ${day2.status}\ntracked changes after day 1:\n${afterDay1.join("\n")}\nday 2 output:\n${day2.stdout}\n${day2.stderr}`)
      .toBe(true);
  });

  // This row is the live state of 2026-12-10: local main holds unpublished
  // commits, so the post-push fast-forward cannot run.
  jobCase("ADV-DT-14 two successive days export when local main holds an unpublished commit", (f) => {
    seedRealEvidenceRepo(f, true);
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    const day1 = runRealEvidenceDay(f, pick, batchLog, "2026-12-19");
    expect(day1.status, `ADV-DT-14 day 1 must exit 0; got ${day1.status}\n${day1.stdout}\n${day1.stderr}`).toBe(0);
    const afterDay1 = trackedChanges(f);
    const day2 = runRealEvidenceDay(f, pick, batchLog, "2026-12-20");
    expect([0, 3].includes(day2.status as number),
      `ADV-DT-14 day 2 must exit 0 or 3 with the real exporter; got ${day2.status}\ntracked changes after day 1:\n${afterDay1.join("\n")}\nday 2 output:\n${day2.stdout}\n${day2.stderr}`)
      .toBe(true);
  });

  // Control for ADV-DT-13 and ADV-DT-14: when only the exporter's own output
  // file is restored after day 1, the five ingest outputs alone do not block
  // the day-2 export.
  jobCase("ADV-DT-15 with evidence.json restored after day 1, day 2 exports through the five listed paths", (f) => {
    seedRealEvidenceRepo(f, false);
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    const day1 = runRealEvidenceDay(f, pick, batchLog, "2026-12-19");
    expect(day1.status, `ADV-DT-15 day 1 must exit 0; got ${day1.status}\n${day1.stdout}\n${day1.stderr}`).toBe(0);
    for (const rel of INGEST_DOC_PATHS) {
      writeFileSync(join(f.repo, rel), "\n", { flag: "a" });
    }
    git(["checkout", "--", "docs/assets/data/evidence.json"], f.repo, f.home);
    const remaining = trackedChanges(f);
    expect(remaining.length, `ADV-DT-15: the five ingest outputs must stay modified; got ${JSON.stringify(remaining)}`).toBeGreaterThan(0);
    expect(remaining.some((line) => line.includes("docs/assets/data/evidence.json")), "ADV-DT-15: evidence.json must be clean").toBe(false);
    const day2 = runRealEvidenceDay(f, pick, batchLog, "2026-12-20");
    expect([0, 3].includes(day2.status as number), `ADV-DT-15 day 2 must exit 0 or 3; got ${day2.status}\n${day2.stdout}\n${day2.stderr}`).toBe(true);
  });

  // ---------- Phase 2e adversarial job rows, second round (ADV-DT-23 to ADV-DT-26) ----------

  /**
   * Ingest hook for the multi-day rows: it rewrites the five tracked docs paths
   * and sets a benchmark score that changes with the day, so every day changes
   * the evidence content and the export writes a new revision.
   */
  function ingestDailyRewriteStub(log: string, repo: string): void {
    script(join(repo, "harness/model-guide/ingest.sh"), `#!/usr/bin/env bash
set -euo pipefail
printf 'ingest\\n' >> ${JSON.stringify(log)}
python3 - ${JSON.stringify(repo)} <<'PY'
import json, os, sys
repo = sys.argv[1]
day = int(os.environ.get("BENCH_DAILY_DATE", "2026-12-19")[-2:])
score = 90 + (day - 18)
path = os.path.join(repo, "docs/assets/data/benchmark.json")
with open(path, encoding="utf-8") as handle:
    doc = json.load(handle)
doc["models"][0]["score"]["total"] = score
with open(path, "w", encoding="utf-8") as handle:
    json.dump(doc, handle, indent=2)
for rel in ["docs/assets/data/bugfix.json", "docs/assets/data/model-guide.json",
            "docs/assets/data/tracks.json", "docs/assets/data/real-work.json"]:
    full = os.path.join(repo, rel)
    text = "{}"
    if os.path.exists(full):
        with open(full, encoding="utf-8") as handle:
            text = handle.read()
    with open(full, "w", encoding="utf-8") as handle:
        handle.write(text.rstrip("\\n") + "\\n")
PY
`);
  }

  /**
   * Seed a job copy for the multi-day rows. The tracked evidence.json holds the
   * real revision 1 export. A path in `extraTracked` is committed clean, so a
   * case can dirty it after the seed.
   */
  function seedDailyEvidenceRepo(f: Fixture, extraTracked: string[] = []): void {
    installRealExporter(f);
    ingestDailyRewriteStub(join(f.root, "advdt-daily-ingest-log.txt"), f.repo);
    for (const rel of ["docs/assets/data/bugfix.json", "docs/assets/data/model-guide.json"]) {
      if (!existsSync(join(f.repo, rel))) writeFileSync(join(f.repo, rel), rel.endsWith("model-guide.json") ? '{"rows":[]}\n' : "{}\n");
    }
    for (const rel of extraTracked) writeFileSync(join(f.repo, rel), "seed\n");
    git(["add", "-A"], f.repo, f.home);
    git(["commit", "-qm", "seed real evidence inputs"], f.repo, f.home);
    const first = spawnSync("python3", ["harness/export-evidence.py", "--out", "docs/assets/data/evidence.json"], {
      cwd: f.repo, encoding: "utf8",
      env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: f.home, LANG: "C.UTF-8" },
    });
    if (first.status !== 0) throw new Error(`ADV-DT seed: the first real export must exit 0; ${first.stdout}${first.stderr}`);
    git(["add", "-A"], f.repo, f.home);
    git(["commit", "-qm", "seed evidence revision 1"], f.repo, f.home);
    git(["push", "-q", "origin", "main"], f.repo, f.home);
  }

  /** The published evidence document on origin/main. */
  function publishedEvidence(f: Fixture): Json {
    return JSON.parse(git(["show", "main:docs/assets/data/evidence.json"], f.origin, f.home)) as Json;
  }

  // ADV-DT-23 falsified by: a chain that stops after the first day, or a
  // published revision that does not rise on each day.
  jobCase("ADV-DT-23 three successive days each export and each published revision rises by one", (f) => {
    seedDailyEvidenceRepo(f);
    const seedRevision = Number(readJson(join(f.repo, "docs/assets/data/evidence.json")).revision);
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    const revisions: number[] = [];
    for (const date of ["2026-12-19", "2026-12-20", "2026-12-21"]) {
      const r = runRealEvidenceDay(f, pick, batchLog, date);
      expect(r.status, `ADV-DT-23 ${date}: the day must exit 0; got ${r.status}\n${r.stdout}\n${r.stderr}`).toBe(0);
      const tree = readJson(join(f.repo, "docs/assets/data/evidence.json"));
      revisions.push(Number(tree.revision));
      const published = publishedEvidence(f);
      expect(Number(published.revision),
        `ADV-DT-23 ${date}: the published revision must equal the work-tree revision; stdout=${r.stdout}\n${r.stderr}`)
        .toBe(Number(tree.revision));
    }
    expect(revisions[0], `ADV-DT-23: the first day must write one revision past the seed ${seedRevision}`).toBe(seedRevision + 1);
    expect(revisions[1], "ADV-DT-23: the second day must rise by 1").toBe(revisions[0] + 1);
    expect(revisions[2], "ADV-DT-23: the third day must rise by 1").toBe(revisions[1] + 1);
  });

  // ADV-DT-24 falsified by: a check that accepts an unlisted tracked change
  // because the seven listed paths are dirty too.
  jobCase("ADV-DT-24 a day with an unlisted tracked change exits 2 and writes no evidence file", (f) => {
    seedDailyEvidenceRepo(f, ["notes.txt"]);
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    const day1 = runRealEvidenceDay(f, pick, batchLog, "2026-12-19");
    expect(day1.status, `ADV-DT-24 day 1 must exit 0; got ${day1.status}\n${day1.stdout}\n${day1.stderr}`).toBe(0);
    const afterDay1 = readFileSync(join(f.repo, "docs/assets/data/evidence.json"), "utf8");
    writeFileSync(join(f.repo, "notes.txt"), "an unlisted tracked change\n");
    const day2 = runRealEvidenceDay(f, pick, batchLog, "2026-12-20");
    expect(day2.status, `ADV-DT-24 day 2 must exit 2; got ${day2.status}\n${day2.stdout}\n${day2.stderr}`).toBe(2);
    expect(`${day2.stdout}${day2.stderr}`, "ADV-DT-24: the job must name the exporter failure")
      .toContain("DAILY FAIL evidence: exporter exited 2");
    expect(`${day2.stdout}${day2.stderr}`, "ADV-DT-24: the exporter must give the dirty-tree reason")
      .toContain("dirty tree: the repository has uncommitted changes");
    const afterDay2 = readFileSync(join(f.repo, "docs/assets/data/evidence.json"), "utf8");
    expect(afterDay2, "ADV-DT-24: the refused export must not write the evidence file").toBe(afterDay1);
  });

  // ADV-DT-25 falsified by: a skip day that leaves a state the next day
  // cannot export from.
  jobCase("ADV-DT-25 a skip day then a publish day export and publish a new revision", (f) => {
    seedDailyEvidenceRepo(f);
    const seedRevision = Number(readJson(join(f.repo, "docs/assets/data/evidence.json")).revision);
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    const skip = runJob(f, "write", { env: fr24Env(f, pick, batchLog, "2026-12-19", false) });
    expect([0, 3].includes(skip.status as number),
      `ADV-DT-25 skip day: the job must exit 0 or 3; got ${skip.status}\n${skip.stdout}\n${skip.stderr}`).toBe(true);
    expect(`${skip.stdout}${skip.stderr}`, "ADV-DT-25 skip day: the job must not fail").not.toContain("DAILY FAIL");
    const publish = runRealEvidenceDay(f, pick, batchLog, "2026-12-20");
    expect(publish.status, `ADV-DT-25 publish day must exit 0; got ${publish.status}\n${publish.stdout}\n${publish.stderr}`).toBe(0);
    const publishedRevision = Number(publishedEvidence(f).revision);
    expect(publishedRevision, `ADV-DT-25: the published revision must rise past the seed ${seedRevision}`).toBeGreaterThan(seedRevision);
    expect(publishedRevision, "ADV-DT-25: the published revision must not skip a number").toBeLessThanOrEqual(seedRevision + 2);
  });

  // ADV-DT-26 falsified by: a day that passes fewer or more paths, or a
  // repeated value.
  jobCase("ADV-DT-26 every export call of a three-day run passes exactly seven paths", (f) => {
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    const argvLog = join(f.root, "advdt26-export-argv.txt");
    writeFileSync(argvLog, "");
    ingestRewriteStub(join(f.repo, "harness/model-guide/ingest.sh"), join(f.root, "advdt26-ingest-log.txt"), f.repo);
    script(join(f.repo, "harness/export-evidence.py"), argvLoggingExporter(argvLog));
    seedIngestOutputs(f);
    const days: Array<[string, boolean]> = [["2026-12-19", true], ["2026-12-20", false], ["2026-12-21", true]];
    for (const [date, picked] of days) {
      const r = runJob(f, "write", { env: fr24Env(f, pick, batchLog, date, picked) });
      expect([0, 3].includes(r.status as number),
        `ADV-DT-26 ${date}: the job must exit 0 or 3; got ${r.status}\n${r.stdout}\n${r.stderr}`).toBe(true);
    }
    const argv = logLines(argvLog).map((line) => JSON.parse(line) as string[]);
    expect(argv.length, "ADV-DT-26: the exporter must run once on each of the three days").toBe(3);
    for (const args of argv) {
      const values = jobOutputValues(args);
      expect(values.length, "ADV-DT-26: every export call must pass seven paths").toBe(JOB_OUTPUT_PATHS.length);
      expect([...values].sort(), "ADV-DT-26: the list must equal the five ingest outputs plus review.json and evidence.json")
        .toEqual([...JOB_OUTPUT_PATHS].sort());
      expect(new Set(values).size, "ADV-DT-26: the list must hold no duplicate value").toBe(values.length);
    }
  });

  // ADV-DT-28 falsified by: a day that stops at the dirty-tree check because
  // the seventh path is missing from the work tree.
  jobCase("ADV-DT-28 a day whose seventh path was deleted from the work tree still exports a valid document", (f) => {
    seedDailyEvidenceRepo(f);
    const { pick, batchLog } = fr24Setup(f, 10, 10);
    const day1 = runRealEvidenceDay(f, pick, batchLog, "2026-12-19");
    expect(day1.status, `ADV-DT-28 day 1 must exit 0; got ${day1.status}\n${day1.stdout}\n${day1.stderr}`).toBe(0);
    for (const row of publishedEvidence(f).rows) {
      if (row.area !== "batch") continue;
      for (const run of row.runs) {
        if (run.run_id) mkdirSync(join(f.runs, run.run_id), { recursive: true });
      }
    }
    rmSync(join(f.repo, "docs/assets/data/evidence.json"));
    const day2 = runRealEvidenceDay(f, pick, batchLog, "2026-12-20");
    expect([0, 3].includes(day2.status as number),
      `ADV-DT-28 day 2 must export; got ${day2.status}\n${day2.stdout}\n${day2.stderr}`).toBe(true);
    expect(`${day2.stdout}${day2.stderr}`, "ADV-DT-28: the deleted path must not stop the export at the dirty-tree check")
      .not.toContain("dirty tree: the repository has uncommitted changes");
    const published = publishedEvidence(f);
    expect(Object.keys(published).sort(), "ADV-DT-28: the published document must hold the FR-1 keys")
      .toEqual(["bench_commit", "published_at", "ratings", "requests", "revision", "rows", "schema", "suites"]);
    expect(Number.isInteger(Number(published.revision)), "ADV-DT-28: the published revision must be a whole number").toBe(true);
  });
});

// ---------- Guards that pass at Red ----------

describe("guards that pass at Red", () => {
  it("SR-G2 standing fixtures parse and hold labeled values", async () => {
    await check("SR-G2 standing fixtures parse and hold labeled values", () => {
      const fragments = EXPECTED.readme_retired_fragments as string[];
      expect(fragments.length, "SR-G2 fixtures: readme_retired_fragments must hold 2 labeled fragments").toBe(2);
      expect(Number(EXPECTED.retired_count), "SR-G2 fixtures: retired_count must parse as 2").toBe(2);
      const readme = textIfExists(README) ?? "";
      for (const fragment of fragments) {
        // Positive control for SR-8: each fragment is a real base string.
        // This guard only checks the fixture shape, not the live README.
        expect(typeof fragment, "SR-G2 fixtures: each fragment must be a string").toBe("string");
        expect(fragment.length, "SR-G2 fixtures: each fragment must be non-empty").toBeGreaterThan(0);
        void readme;
      }
      const cron = textIfExists(CRON) ?? "";
      expect(cron.includes("docs/assets/data/evidence.json"), "SR-G2 fixtures: cron PUBLISH_ALLOW base string must exist").toBe(true);
    });
  });
});

afterAll(() => {
  for (const result of RESULTS) console.log(result);
  console.log(`=== Total: ${PASS_COUNT + FAIL_COUNT} checks (PASS=${PASS_COUNT}, FAIL=${FAIL_COUNT}) ===`);
  if (FAILED !== (FAIL_COUNT > 0 ? 1 : 0)) {
    throw new Error("standing-routine test counters are inconsistent");
  }
});
