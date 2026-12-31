/**
 * Adversarial cases for the review.json daily path (track
 * review_json_refresh_20261212, spec FR-4, amendment A1, AC-6).
 *
 * Section E runs the real exporter in a scratch Git repository. It attacks
 * `check_clean_tree` with the Git statuses the exporter has to read: a delete,
 * a rename (R), a copy (C), a symlink, a repeated flag, and flag strings that
 * differ from the listed path by case, a slash, or a dot segment.
 *
 * Section J runs a copy of harness/cron-daily.sh in a scratch repository with
 * stubs. The exporter stub logs its argv. It attacks the --job-output case
 * list: the order, the exact string match, and a PUBLISH_ALLOW list without
 * review.json.
 *
 * Section JR runs the same job copy with the real exporter behind an argv
 * logging wrapper. It proves that the job and the exporter fail together
 * when an unrelated tracked path is dirty beside review.json.
 *
 * No case reads a live file, the network, a model, or the live job script.
 * Each case uses a scratch HOME and an isolated Git configuration.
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
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const HARNESS = resolve(ROOT, "harness");
const FIX = resolve(HARNESS, "tests/meta/fixtures/evidence");
const CRON = resolve(HARNESS, "cron-daily.sh");
const EXPORTER = resolve(HARNESS, "export-evidence.py");
const EXPECTED = JSON.parse(readFileSync(join(FIX, "expected.json"), "utf8")) as Record<string, unknown>;

const DATA = "docs/assets/data";
const REVIEW = `${DATA}/review.json`;
const UNRELATED = `${DATA}/unrelated.json`;
const DIRTY = "dirty tree: the repository has uncommitted changes";
const DATE = "2026-12-19";

// The seven --job-output paths of the daily job at the track base 8eec15a, in
// the order of PUBLISH_ALLOW there (review.json sat in the list but not in the
// case list). The eight paths of amendment A1 add review.json between
// model-guide.json and evidence.json, where PUBLISH_ALLOW holds it.
const BASE_SEVEN = [
  `${DATA}/benchmark.json`,
  `${DATA}/tracks.json`,
  `${DATA}/bugfix.json`,
  `${DATA}/real-work.json`,
  `${DATA}/model-guide.json`,
  `${DATA}/evidence.json`,
  "docs/index.html",
];
const EIGHT = [...BASE_SEVEN.slice(0, 5), REVIEW, ...BASE_SEVEN.slice(5)];
// The job publishes data files only, so its own lists hold no page.
const JOB_BASE = BASE_SEVEN.filter((path) => path !== "docs/index.html");
const JOB_PATHS = EIGHT.filter((path) => path !== "docs/index.html");

// The exporter reads run records (dates and efforts) from this directory and
// never writes into it. Every scratch repository and job copy points at the
// fixture directory through BENCH_EVIDENCE_RUNS, so no case copies the tree.
const RUNS_FIXTURE = join(FIX, "runs");

// A job run starts Git, Python, and tsx. A loaded machine needs more time than
// the 180 s default, so a case never fails for load alone.
vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });
const JOB_TIMEOUT_MS = 240_000;

// Every scratch repository and job copy is removed after its case, also after
// a failed case, so a run leaves nothing in the temp folder.
const ROOTS: string[] = [];
function removeRoots(): void {
  for (const root of ROOTS.splice(0)) rmSync(root, { recursive: true, force: true });
}
afterEach(removeRoots);
afterAll(removeRoots);

function script(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, { mode: 0o755 });
}

function write(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

/** Git with an isolated configuration. The output is raw, so a status keeps its columns. */
function git(repo: string, home: string, args: string[]): string {
  const r = spawnSync("git", args, {
    cwd: repo,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8", HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

/** A tracked-file body of many lines, so Git finds a rename or a copy by content. */
function filler(tag: string): string {
  return `${JSON.stringify({ tag, rows: Array.from({ length: 40 }, (_, i) => `${tag}-${i}-${"abcdefghij".repeat(4)}`) }, null, 2)}\n`;
}

// ===================== Section E: the real exporter =====================

interface Scratch { root: string; repo: string; home: string; outDir: string }

function sg(s: Scratch, args: string[]): string {
  return git(s.repo, s.home, args);
}

function sgTrim(s: Scratch, args: string[]): string {
  return sg(s, args).trim();
}

let OUT_COUNT = 0;

/**
 * A clean scratch repository with the exporter and its fixture inputs. It
 * tracks the listed paths model-guide.json, evidence.json, and index.html, and
 * the unlisted path unrelated.json. It leaves bugfix.json out of HEAD, so a
 * rename or a copy can create it.
 */
function makeScratch(): Scratch {
  const root = mkdtempSync(join(tmpdir(), "review-daily-adv-"));
  ROOTS.push(root);
  const repo = join(root, "repo");
  const home = join(root, "home");
  const outDir = join(root, "out");
  for (const dir of [join(repo, DATA), join(repo, "harness/model-guide"), join(home, ".config/ra-quota"), outDir]) {
    mkdirSync(dir, { recursive: true });
  }
  cpSync(EXPORTER, join(repo, "harness/export-evidence.py"));
  cpSync(join(HARNESS, "model-guide/real-work.ts"), join(repo, "harness/model-guide/real-work.ts"));
  cpSync(join(HARNESS, "revisions.ts"), join(repo, "harness/revisions.ts"));
  symlinkSync(resolve(HARNESS, "node_modules"), join(repo, "harness/node_modules"), "dir");
  const inputs: Record<string, string> = {
    [`${DATA}/benchmark.json`]: "benchmark.json",
    [`${DATA}/tracks.json`]: "tracks.json",
    [REVIEW]: "review.json",
    [`${DATA}/real-work.json`]: "real-work.json",
    "harness/model-guide/routes.json": "model-guide-routes.json",
  };
  for (const [rel, name] of Object.entries(inputs)) cpSync(join(FIX, name), join(repo, rel));
  cpSync(join(FIX, "routes.json"), join(home, ".config/ra-quota/routes.json"));
  write(join(repo, `${DATA}/model-guide.json`), filler("model-guide"));
  write(join(repo, `${DATA}/evidence.json`), filler("evidence"));
  write(join(repo, UNRELATED), filler("unrelated"));
  write(join(repo, "docs/index.html"), `${Array.from({ length: 40 }, (_, i) => `<p>row ${i} ${"abcdefghij".repeat(4)}</p>`).join("\n")}\n`);
  const s: Scratch = { root, repo, home, outDir };
  sg(s, ["init", "-q"]);
  sg(s, ["config", "user.email", "adv@example.invalid"]);
  sg(s, ["config", "user.name", "Adversarial Fixture"]);
  sg(s, ["add", "-A"]);
  sg(s, ["commit", "-qm", "fixture inputs"]);
  return s;
}

interface Run { status: number | null; text: string; out: string }

/** Build the --job-output arguments. A path in `equalsFor` uses the --job-output=path form. */
function jobFlags(paths: string[], equalsFor: string[] = []): string[] {
  return paths.flatMap((rel) => (equalsFor.includes(rel) ? [`--job-output=${rel}`] : ["--job-output", rel]));
}

function runExporter(s: Scratch, flags: string[], name?: string): Run {
  OUT_COUNT += 1;
  const out = join(s.outDir, name ?? `evidence-${OUT_COUNT}.json`);
  const r = spawnSync("python3", [
    "harness/export-evidence.py", "--out", out, "--clock", String(EXPECTED.clock),
    "--bench-commit", sgTrim(s, ["rev-parse", "HEAD"]), "--catalog", join(FIX, "catalog.json"), ...flags,
  ], {
    cwd: s.repo,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8", HOME: s.home, BENCH_EVIDENCE_RUNS: RUNS_FIXTURE },
    encoding: "utf8",
    timeout: JOB_TIMEOUT_MS,
  });
  return { status: r.status, text: `${r.stdout ?? ""}${r.stderr ?? ""}`, out };
}

function touch(s: Scratch, rel: string): void {
  writeFileSync(join(s.repo, rel), `${readFileSync(join(s.repo, rel), "utf8")}\n`);
}

function expectWritten(r: Run, label: string): void {
  expect(r.status, `${label}: must exit 0; output=${r.text}`).toBe(0);
  expect(existsSync(r.out), `${label}: must write the evidence file`).toBe(true);
  expect(r.text, `${label}: must give no dirty-tree text`).not.toContain("dirty tree");
}

function expectDirty(r: Run, label: string): void {
  expect(r.status, `${label}: must exit 2; output=${r.text}`).toBe(2);
  expect(r.text, `${label}: must give the dirty-tree reason`).toContain(DIRTY);
  expect(existsSync(r.out), `${label}: must write no evidence file`).toBe(false);
}

function expectStatus(s: Scratch, pattern: RegExp, label: string): void {
  const status = sg(s, ["status", "--porcelain"]);
  expect(status, `${label}: the Git status must hold ${pattern}; got ${JSON.stringify(status)}`).toMatch(pattern);
}

describe("E: the real exporter and the review.json job-output rule", () => {
  // E1 falsified by: a scratch repo that cannot pass at all. Every refusal below
  // needs this control, or an exit 2 could come from the fixture.
  it("E1 control: a changed tracked review.json passes with the eight paths", () => {
    const s = makeScratch();
    touch(s, REVIEW);
    expectStatus(s, /^ M docs\/assets\/data\/review\.json$/m, "E1");
    expectWritten(runExporter(s, jobFlags(EIGHT)), "E1");
  });

  // E2 falsified by: an allow-all once review.json is listed.
  it("E2 a changed review.json beside a changed unrelated tracked file exits 2", () => {
    const s = makeScratch();
    touch(s, REVIEW);
    touch(s, UNRELATED);
    expectStatus(s, /^ M docs\/assets\/data\/unrelated\.json$/m, "E2");
    expectDirty(runExporter(s, jobFlags(EIGHT)), "E2");
    // Control: with the unrelated path restored, the same list passes.
    sg(s, ["checkout", "--", UNRELATED]);
    expectWritten(runExporter(s, jobFlags(EIGHT)), "E2 control");
  });

  // E2b falsified by: a staged-only change that the rule ignores.
  it("E2b a staged unrelated change beside a staged review.json change exits 2", () => {
    const s = makeScratch();
    touch(s, REVIEW);
    touch(s, UNRELATED);
    sg(s, ["add", "--", REVIEW, UNRELATED]);
    expectStatus(s, /^M {2}docs\/assets\/data\/unrelated\.json$/m, "E2b");
    expectDirty(runExporter(s, jobFlags(EIGHT)), "E2b");
  });

  // E3 falsified by: an exporter that treats a deleted listed file as a clean
  // change and then writes evidence from a stale or empty review input.
  for (const staged of [false, true]) {
    it(`E3 a deleted tracked review.json (${staged ? "staged" : "unstaged"}) passes the tree rule and the input check refuses it`, () => {
      const s = makeScratch();
      if (staged) sg(s, ["rm", "-q", "--", REVIEW]);
      else unlinkSync(join(s.repo, REVIEW));
      expectStatus(s, staged ? /^D {2}docs\/assets\/data\/review\.json$/m : /^ D docs\/assets\/data\/review\.json$/m, "E3");
      const listed = runExporter(s, jobFlags(EIGHT));
      expect(listed.status, `E3 listed: must exit 2; output=${listed.text}`).toBe(2);
      expect(listed.text, "E3 listed: the input check must name the review file").toMatch(/review: not a regular file/);
      expect(listed.text, "E3 listed: the tree rule is not the reason").not.toContain("dirty tree");
      expect(existsSync(listed.out), "E3 listed: must write no evidence file").toBe(false);
      // The seven-path list refuses at the tree rule, the A1 failure.
      expectDirty(runExporter(s, jobFlags(BASE_SEVEN)), "E3 seven paths");
    });
  }

  // E4 falsified by: a rename check that reads only the new name or only the old one.
  it("E4a review.json renamed to an unlisted path (R status) exits 2 with the dirty-tree reason", () => {
    const s = makeScratch();
    const moved = `${DATA}/review-moved.json`;
    sg(s, ["mv", REVIEW, moved]);
    expectStatus(s, /^R {2}docs\/assets\/data\/review\.json -> docs\/assets\/data\/review-moved\.json$/m, "E4a");
    expectDirty(runExporter(s, jobFlags(EIGHT)), "E4a");
  });

  it("E4b review.json moved without Git (delete plus untracked new name) writes no evidence", () => {
    const s = makeScratch();
    renameSync(join(s.repo, REVIEW), join(s.repo, `${DATA}/review-moved.json`));
    expectStatus(s, /^ D docs\/assets\/data\/review\.json$/m, "E4b");
    const r = runExporter(s, jobFlags(EIGHT));
    expect(r.status, `E4b: must exit 2; output=${r.text}`).toBe(2);
    expect(r.text, "E4b: the input check must name the review file").toMatch(/review: not a regular file/);
    expect(existsSync(r.out), "E4b: must write no evidence file").toBe(false);
  });

  // E5 falsified by: a rename rule that tests only the destination. The source
  // is an unrelated path that Git reports once, as the second field of the R entry.
  it("E5a an unrelated tracked file renamed to a listed name exits 2; the same rename between two listed names passes", () => {
    const s = makeScratch();
    sg(s, ["mv", UNRELATED, `${DATA}/bugfix.json`]);
    expectStatus(s, /^R {2}docs\/assets\/data\/unrelated\.json -> docs\/assets\/data\/bugfix\.json$/m, "E5a");
    expectDirty(runExporter(s, jobFlags(EIGHT)), "E5a");
    // Control: a rename from a listed name to a listed name passes, so the R entry parses.
    sg(s, ["reset", "-q", "--hard"]);
    sg(s, ["mv", `${DATA}/model-guide.json`, `${DATA}/bugfix.json`]);
    expectStatus(s, /^R {2}docs\/assets\/data\/model-guide\.json -> docs\/assets\/data\/bugfix\.json$/m, "E5a control");
    expectWritten(runExporter(s, jobFlags(EIGHT)), "E5a control");
  });

  it("E5b an unrelated tracked file renamed INTO review.json exits 2; the control lists the source and passes", () => {
    const s = makeScratch();
    const old = `${DATA}/old-review.json`;
    sg(s, ["mv", REVIEW, old]);
    sg(s, ["commit", "-qm", "move the review file away"]);
    sg(s, ["mv", old, REVIEW]);
    expectStatus(s, /^R {2}docs\/assets\/data\/old-review\.json -> docs\/assets\/data\/review\.json$/m, "E5b");
    expectDirty(runExporter(s, jobFlags(EIGHT)), "E5b");
    expectWritten(runExporter(s, jobFlags([...EIGHT, old])), "E5b control");
  });

  // E6 falsified by: a copy check that reads one path of the C entry, or a
  // parser that drops the second field and then fails on the next entry.
  // Git reports a modified source as its own M entry, so only the destination
  // and the format of the C entry are isolated here.
  describe("E6 copy status (status.renames=copies)", () => {
    function copyCase(s: Scratch, source: string, dest: string): void {
      sg(s, ["config", "status.renames", "copies"]);
      copyFileSync(join(s.repo, source), join(s.repo, dest));
      touch(s, source);
      sg(s, ["add", "--", source, dest]);
      // Porcelain v1 prints "C  source -> destination".
      expectStatus(s, new RegExp(`^C {2}${source.replace(/[.]/g, "\\.")} -> ${dest.replace(/[.]/g, "\\.")}$`, "m"), "E6 precondition");
    }

    it("E6a review.json copied to a listed name: both paths listed, exit 0", () => {
      const s = makeScratch();
      copyCase(s, REVIEW, `${DATA}/bugfix.json`);
      expectWritten(runExporter(s, jobFlags(EIGHT)), "E6a");
    });

    it("E6b review.json copied to an unlisted name exits 2", () => {
      const s = makeScratch();
      copyCase(s, REVIEW, `${DATA}/review-copy.json`);
      expectDirty(runExporter(s, jobFlags(EIGHT)), "E6b");
    });

    it("E6c an unrelated modified file copied to a listed name exits 2", () => {
      const s = makeScratch();
      copyCase(s, UNRELATED, `${DATA}/bugfix.json`);
      expectDirty(runExporter(s, jobFlags(EIGHT)), "E6c");
    });
  });

  // E7 falsified by: a symlink swap that carries an unrelated dirty path or a
  // private value into the evidence file.
  it("E7a review.json replaced by a symlink to a dirty unrelated tracked file exits 2", () => {
    const s = makeScratch();
    unlinkSync(join(s.repo, REVIEW));
    symlinkSync("unrelated.json", join(s.repo, REVIEW));
    touch(s, UNRELATED);
    expectStatus(s, /^ T docs\/assets\/data\/review\.json$/m, "E7a");
    expectStatus(s, /^ M docs\/assets\/data\/unrelated\.json$/m, "E7a");
    expectDirty(runExporter(s, jobFlags(EIGHT)), "E7a");
  });

  it("E7b review.json replaced by a symlink to a file outside the repository never carries a private value into the evidence file", () => {
    const s = makeScratch();
    const marker = "PRIVATE-SYMLINK-MARKER-7b";
    const target = join(s.root, "outside-review.json");
    const doc = JSON.parse(readFileSync(join(FIX, "review.json"), "utf8")) as Record<string, unknown>;
    doc.operator = marker;
    doc.private_path = `/home/${marker}/private`;
    writeFileSync(target, `${JSON.stringify(doc, null, 2)}\n`);
    unlinkSync(join(s.repo, REVIEW));
    symlinkSync(target, join(s.repo, REVIEW));
    expectStatus(s, /^ T docs\/assets\/data\/review\.json$/m, "E7b");
    const r = runExporter(s, jobFlags(EIGHT));
    expect(r.text, "E7b: the output text must not echo the private value").not.toContain(marker);
    if (existsSync(r.out)) {
      expect(readFileSync(r.out, "utf8"), "E7b: the evidence file must not hold the private value").not.toContain(marker);
    }
    // The exporter ends in one of two clean states: exit 0 with a file, or exit 2 with none.
    expect([0, 2], `E7b: exit code ${r.status}; output=${r.text}`).toContain(r.status);
    expect(existsSync(r.out), `E7b: the file must exist exactly when the exit is 0; output=${r.text}`).toBe(r.status === 0);
  });

  // E8 falsified by: a match that folds case, strips a slash or a dot segment,
  // or trims a space. The tracked review.json is changed, so only the exact
  // string in the list can let it pass.
  const VARIANTS: Array<{ id: string; value: string }> = [
    { id: "E8a different case", value: `${DATA}/Review.json` },
    { id: "E8b upper case", value: `${DATA}/REVIEW.JSON` },
    { id: "E8c trailing slash", value: `${REVIEW}/` },
    { id: "E8d leading dot segment", value: `./${REVIEW}` },
    { id: "E8e suffix", value: `${REVIEW}x` },
    { id: "E8f trailing space", value: `${REVIEW} ` },
    { id: "E8g doubled slash", value: `docs//assets/data/review.json` },
  ];
  for (const variant of VARIANTS) {
    it(`${variant.id}: --job-output ${JSON.stringify(variant.value)} does not allow a changed tracked review.json`, () => {
      const s = makeScratch();
      touch(s, REVIEW);
      expectDirty(runExporter(s, jobFlags([...BASE_SEVEN, variant.value])), variant.id);
      // Control: the exact string passes on the same state.
      expectWritten(runExporter(s, jobFlags([...BASE_SEVEN, REVIEW])), `${variant.id} control`);
    });
  }

  it("E8h a dot-dot path or an absolute path is an argument error, never an allowance", () => {
    const s = makeScratch();
    touch(s, REVIEW);
    for (const value of ["docs/assets/../assets/data/review.json", join(s.repo, REVIEW)]) {
      const r = runExporter(s, jobFlags([...BASE_SEVEN, value]));
      expect(r.status, `E8h ${value}: must exit 2; output=${r.text}`).toBe(2);
      expect(r.text, `E8h ${value}: the argument rule must name the path rule`).toContain("--job-output must be a safe repo-relative path");
      expect(existsSync(r.out), `E8h ${value}: must write no evidence file`).toBe(false);
    }
  });

  // E9 falsified by: a repeated flag that changes the set rule or the output.
  it("E9 the review.json flag twice (split and equals form) passes and writes the same file as once", () => {
    const s = makeScratch();
    touch(s, REVIEW);
    const once = runExporter(s, jobFlags(EIGHT), "e9-once.json");
    expectWritten(once, "E9 once");
    const twice = runExporter(s, [...jobFlags(EIGHT), ...jobFlags([REVIEW], [REVIEW])], "e9-twice.json");
    expectWritten(twice, "E9 twice");
    expect(readFileSync(twice.out, "utf8"), "E9: a repeated flag must not change the evidence file")
      .toBe(readFileSync(once.out, "utf8"));
  });

  it("E9b the review.json flag twice does not allow an unrelated dirty path", () => {
    const s = makeScratch();
    touch(s, REVIEW);
    touch(s, UNRELATED);
    expectDirty(runExporter(s, [...jobFlags(EIGHT), ...jobFlags([REVIEW, REVIEW], [REVIEW])]), "E9b");
  });

  // E10 falsified by: a first publication that the rule blocks or lets through
  // in the wrong state. An untracked file never counts; a staged add needs the flag.
  it("E10 first publication: an untracked review.json passes; a staged add needs the review.json flag", () => {
    const s = makeScratch();
    sg(s, ["rm", "-q", "--", REVIEW]);
    sg(s, ["commit", "-qm", "drop the review file"]);
    cpSync(join(FIX, "review.json"), join(s.repo, REVIEW));
    expectStatus(s, /^\?\? docs\/assets\/data\/review\.json$/m, "E10 untracked");
    expectWritten(runExporter(s, jobFlags(EIGHT)), "E10 untracked, eight paths");
    expectWritten(runExporter(s, jobFlags(BASE_SEVEN)), "E10 untracked, seven paths");
    sg(s, ["add", "--", REVIEW]);
    expectStatus(s, /^A {2}docs\/assets\/data\/review\.json$/m, "E10 staged");
    expectWritten(runExporter(s, jobFlags(EIGHT)), "E10 staged, eight paths");
    expectDirty(runExporter(s, jobFlags(BASE_SEVEN)), "E10 staged, seven paths");
  });
});

// ===================== Section J and JR: the job copy =====================

interface Job {
  root: string; repo: string; origin: string; home: string; bin: string;
  runs: string; days: string; pricing: string; catalog: string; served: string;
  quota: string; batch: string; notify: string; calllog: string; meminfo: string;
  pick: string; batchLog: string;
}
type JobResult = { status: number | null; stdout: string; stderr: string; text: string };

const WATCH_STUB = `#!/usr/bin/env python3
import json, os, sys
log = os.environ.get("SR_STUB_LOG")
if log:
    with open(log, "a", encoding="utf-8") as handle:
        handle.write("watch\\n")
print(json.dumps({"record": {"generated_at": "2026-12-11T01:00:00Z", "models": {}}, "events": []}))
sys.exit(0)
`;

const REVIEW_STUB = `#!/usr/bin/env bash
exit 0
`;

const PICK_STUB = `#!/usr/bin/env node
const args = process.argv.slice(2);
const at = args.indexOf('--date');
const date = at >= 0 ? args[at + 1] : (process.env.BENCH_DAILY_DATE || '');
console.log(JSON.stringify({
  schema: 1, date, week: process.env.WEEK || '', model: 'glm-5.2', reason: 'untested',
  last_test: null, counts: {live: 0, candidates: 1, eligible: 1, untested: 1},
  excluded: {unpriced: [], gone: [], unservable: [], this_week: []}, order: [], group: 1, new: false,
}));
`;

const BATCH_STUB = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const log = process.env.SR_BATCH_LOG;
if (log) fs.appendFileSync(log, args.join(' ') + '\\n');
if (args.includes('--dry-run')) { console.log('DRY-RUN START'); process.exit(0); }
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

function jg(j: Job, args: string[]): string {
  return git(j.repo, j.home, args);
}

/** A job copy in a scratch repository: the real script text, stubs for every outside call. */
function jobFixture(): Job {
  const root = mkdtempSync(join(tmpdir(), "review-daily-job-"));
  ROOTS.push(root);
  const repo = join(root, "repo");
  const origin = join(root, "origin.git");
  const home = join(root, "home");
  const bin = join(root, "bin");
  const runs = join(root, "runs");
  const days = join(root, "reports/daily");
  const pricing = join(root, "pricing.json");
  const catalog = join(root, "catalog.json");
  const served = join(root, "served.txt");
  const meminfo = join(root, "meminfo");
  const calllog = join(root, "stub-calls.txt");
  for (const dir of [join(repo, "harness/model-guide"), home, bin, runs, days]) mkdirSync(dir, { recursive: true });
  writeFileSync(pricing, JSON.stringify({
    schema: 1, source: "test", retrieved: "2026-10-26", provider: "opencode-go",
    high_usage_min_requests_per_month: 1, deepseek_rate: "off-peak", aliases: {},
    apis: { "openai-completions": { baseUrl: "https://example.invalid" } },
    models: { "glm-5.2": {
      name: "glm-5.2", api: "openai-completions", high_usage: true, batch: true,
      requests_per_month: 100, monthly_usage_usd: 15,
      rates: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 },
    } },
  }));
  const rawBody = JSON.stringify({ object: "list", data: [{ id: "glm-5.2", type: "chat", cost: { text: { input: { price: 1 }, output: { price: 2 } } } }] });
  writeFileSync(catalog, JSON.stringify({
    url: "https://opencode.ai/inference/go/v1/models",
    fetched_at: "2026-12-04T10:00:00.000Z",
    sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
    raw_body: rawBody,
  }));
  writeFileSync(served, "opencode-go/glm-5.2\n");
  writeFileSync(meminfo, "MemTotal: 16384000 kB\nMemAvailable: 16000000 kB\n");
  writeFileSync(calllog, "");
  copyFileSync(CRON, join(repo, "harness/cron-daily.sh"));
  copyFileSync(join(HARNESS, "opencode-host.sh"), join(repo, "harness/opencode-host.sh"));
  copyFileSync(join(HARNESS, "ark-provider.sh"), join(repo, "harness/ark-provider.sh"));
  copyFileSync(join(HARNESS, "model-guide/leak-check.ts"), join(repo, "harness/model-guide/leak-check.ts"));
  for (const name of ["check-kept.py", "keep_published.py"])
    copyFileSync(join(HARNESS, name), join(repo, "harness", name));
  for (const name of ["daily-pick.ts", "go-cost.ts", "candidate-contract.ts", "package.json", "toolchain.sh"]) {
    symlinkSync(join(HARNESS, name), join(repo, "harness", name));
  }
  symlinkSync(join(HARNESS, "node_modules"), join(repo, "harness/node_modules"));
  script(join(repo, "harness/watch-catalog.py"), WATCH_STUB);
  script(join(repo, "harness/model-guide/review-run.sh"), REVIEW_STUB);
  script(join(repo, "harness/model-guide/review-set.ts"), REVIEW_STUB);
  mkdirSync(join(repo, DATA), { recursive: true });
  writeFileSync(join(repo, "docs/index.html"), "<html></html>\n");
  writeFileSync(join(repo, `${DATA}/evidence.json`), `${JSON.stringify({ schema: "bench-evidence/1", revision: 1, rows: [] })}\n`);
  const j = {
    root, repo, origin, home, bin, runs, days, pricing, catalog, served,
    quota: join(root, "quota.cjs"), batch: join(root, "batch.cjs"), notify: join(root, "notify.sh"),
    calllog, meminfo, pick: join(root, "pick.cjs"), batchLog: join(root, "batch-log.txt"),
  };
  git(root, home, ["init", "-q", "-b", "main", repo]);
  git(root, home, ["init", "-q", "--bare", "-b", "main", origin]);
  jg(j, ["config", "user.email", "adv@example.invalid"]);
  jg(j, ["config", "user.name", "Adversarial Fixture"]);
  jg(j, ["remote", "add", "origin", origin]);
  jg(j, ["add", "docs", "harness"]);
  jg(j, ["commit", "-q", "-m", "initial"]);
  jg(j, ["push", "-q", "origin", "main"]);
  script(j.pick, PICK_STUB);
  script(j.batch, BATCH_STUB);
  script(j.quota, `#!/usr/bin/env node
process.stdout.write(JSON.stringify({usage:{windows:{weekly:{usedPercent:10},monthly:{usedPercent:10}}}}));
`);
  writeFileSync(j.batchLog, "");
  script(j.notify, "#!/usr/bin/env bash\nexit 0\n");
  script(join(bin, "openchamber"), "#!/usr/bin/env bash\nexit 0\n");
  return j;
}

function originHead(j: Job): string {
  return git(j.origin, j.home, ["rev-parse", "main"]).trim();
}

function runJob(j: Job): JobResult {
  const env: Record<string, string> = {
    PATH: `${j.bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: j.home, TMPDIR: j.root, TSX_DISABLE_CACHE: "1", _BENCH_ENV_LOADED: "1", VITEST: "1",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
    BENCH_RUNS_ROOT: j.runs, BENCH_PRICING_PATH: j.pricing, BENCH_DAILY_DIR: j.days,
    BENCH_DAILY_DATE: DATE, BENCH_DAILY_LOCAL_DATE: DATE, BENCH_DAILY_NOW: "01:00",
    BENCH_DAILY_CATALOG: j.catalog, BENCH_DAILY_SERVED: j.served,
    BENCH_DAILY_BATCH: j.batch, BENCH_DAILY_POST: "0", BENCH_DAILY_QUOTA_CMD: j.quota,
    BENCH_DAILY_PUBLISH: "1", BENCH_DAILY_LOCK: join(j.root, "routine.lock"),
    BENCH_DAILY_NOTIFY_CMD: j.notify, BENCH_DAILY_SELECT: j.pick,
    STUB_DOCS_DIR: join(j.repo, "docs"), SR_STUB_LOG: j.calllog, SR_STUB_MODE: "write",
    SR_BATCH_LOG: j.batchLog, SR_PICK_EXIT: "0", BENCH_MEMINFO: j.meminfo,
  };
  const r = spawnSync("bash", [join(j.repo, "harness/cron-daily.sh")], {
    cwd: j.repo, env, encoding: "utf8", timeout: JOB_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024,
  });
  if (r.error) throw new Error(`cron-daily.sh: ${r.error.message}`);
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", text: `${r.stdout ?? ""}\n${r.stderr ?? ""}` };
}

function commitAll(j: Job, message: string): void {
  jg(j, ["add", "-A"]);
  jg(j, ["commit", "-q", "-m", message]);
  jg(j, ["push", "-q", "origin", "main"]);
}

function argvLines(log: string): string[][] {
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8").split(/\r?\n/).filter((line) => line !== "").map((line) => JSON.parse(line) as string[]);
}

/** The --job-output values of one argv, in order. A flag with no value gives an empty string. */
function jobOutputValues(argv: string[]): string[] {
  const values: string[] = [];
  argv.forEach((arg, at) => {
    if (arg === "--job-output") values.push(argv[at + 1] ?? "");
  });
  return values;
}

/** Replace the review.json entry inside the PUBLISH_ALLOW block only. A null value removes the entry. */
function mutateAllow(text: string, value: string | null): string {
  const start = text.indexOf("PUBLISH_ALLOW=(");
  const end = text.indexOf("\n)", start);
  expect(start, "the job script must hold a PUBLISH_ALLOW block").toBeGreaterThanOrEqual(0);
  const block = text.slice(start, end);
  const entry = `  "${REVIEW}"\n`;
  expect(block, "the PUBLISH_ALLOW block must hold review.json before the mutation").toContain(entry);
  const next = value === null ? block.replace(entry, "") : block.replace(entry, `  "${value}"\n`);
  expect(next, "the mutation must change the PUBLISH_ALLOW block").not.toBe(block);
  return `${text.slice(0, start)}${next}${text.slice(end)}`;
}

/** The case list that feeds --job-output, as the literal strings it holds. */
function caseListEntries(text: string): { line: string; entries: string[] } {
  const found = /case "\$path" in\s*\n([^\n]*)\n\s*EVIDENCE_ARGS\+=\(--job-output "\$path"\)/.exec(text);
  expect(found, "the case list before EVIDENCE_ARGS+=(--job-output \"$path\") must exist").not.toBeNull();
  const line = (found as RegExpExecArray)[1];
  return { line, entries: [...line.matchAll(/"([^"]+)"/g)].map((m) => m[1]) };
}

const FIVE_INGEST = [
  `${DATA}/benchmark.json`, `${DATA}/bugfix.json`, `${DATA}/model-guide.json`,
  `${DATA}/real-work.json`, `${DATA}/tracks.json`,
];

/** One picked day with an argv logging exporter stub. The ingest rewrites the five ingest outputs. */
function runStubDay(j: Job, cronText?: string): { r: JobResult; argv: string[][]; before: string } {
  if (cronText !== undefined) writeFileSync(join(j.repo, "harness/cron-daily.sh"), cronText);
  const argvLog = join(j.root, "export-argv.txt");
  writeFileSync(argvLog, "");
  script(join(j.repo, "harness/model-guide/ingest.sh"), `#!/usr/bin/env bash
for rel in ${FIVE_INGEST.map((rel) => JSON.stringify(rel)).join(" ")}; do
  mkdir -p "$(dirname ${JSON.stringify(j.repo)}/$rel)"
  printf '{"ingested": true}\\n' > ${JSON.stringify(j.repo)}/"$rel"
done
exit 0
`);
  script(join(j.repo, "harness/export-evidence.py"), `#!/usr/bin/env python3
import json, sys
with open(${JSON.stringify(argvLog)}, "a", encoding="utf-8") as handle:
    handle.write(json.dumps(sys.argv[1:]) + "\\n")
print("no content change: SR_STUB_NO_CHANGE")
sys.exit(3)
`);
  for (const rel of FIVE_INGEST) writeFileSync(join(j.repo, rel), "{}\n");
  commitAll(j, "seed ingest outputs and job stubs");
  const before = originHead(j);
  const r = runJob(j);
  return { r, argv: argvLines(argvLog), before };
}

/** The flag and value pairs of one argv: every argument is a flag followed by one value. */
function flagSet(argv: string[], label: string): string[] {
  const flags: string[] = [];
  for (let at = 0; at < argv.length; at += 2) {
    flags.push(argv[at] ?? "");
    expect(argv[at + 1], `${label}: ${argv[at]} must hold a value`).toBeDefined();
    expect(argv[at + 1]?.startsWith("--"), `${label}: the value of ${argv[at]} must not be a flag`).toBe(false);
  }
  return flags;
}

describe("J: the --job-output case list of the job copy", () => {
  // J0 is a source reading and only a complement of J1 to J3, which run the job.
  it("J0 the case list holds the seven literal paths and no glob, and PUBLISH_ALLOW holds each of them", () => {
    const text = readFileSync(CRON, "utf8");
    const { line, entries } = caseListEntries(text);
    expect([...entries].sort(), `J0: the case list must hold exactly the seven paths; got ${JSON.stringify(entries)}`)
      .toEqual([...JOB_PATHS].sort());
    expect(entries.filter((entry) => entry === REVIEW).length, "J0: review.json once in the case list").toBe(1);
    expect(line.replace(/"[^"]*"/g, "").replace(/[\s|)]/g, ""), `J0: the case list must hold only quoted literals; got ${line}`).toBe("");
    const allow = /PUBLISH_ALLOW=\(([^)]*)\)/.exec(text);
    expect(allow, "J0: the PUBLISH_ALLOW block must exist").not.toBeNull();
    const allowed = [...(allow as RegExpExecArray)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    for (const entry of entries) expect(allowed, `J0: ${entry} must come from PUBLISH_ALLOW`).toContain(entry);
  });

  it("J1 one picked day passes the six base paths unchanged and in order, plus review.json once", () => {
    const j = jobFixture();
    const { r, argv } = runStubDay(j);
    expect(argv.length, `J1: the exporter must run once\n${r.text}`).toBe(1);
    const args = argv[0] ?? [];
    expect([...new Set(flagSet(args, "J1"))].sort(), "J1: the flag set must be --catalog, --job-output, --out").toEqual(["--catalog", "--job-output", "--out"]);
    expect(args[args.indexOf("--out") + 1]?.endsWith(`/${DATA}/evidence.json`), "J1: --out must name evidence.json").toBe(true);
    const values = jobOutputValues(args);
    expect(values, `J1: the seven paths in PUBLISH_ALLOW order; got ${JSON.stringify(values)}`).toEqual(JOB_PATHS);
    expect(values.filter((value) => value === REVIEW).length, "J1: review.json exactly once").toBe(1);
    expect(values.filter((value) => value !== REVIEW), "J1: the six other paths unchanged and in order").toEqual(JOB_BASE);
    expect([0, 3].includes(r.status as number), `J1: the job must exit 0 or 3; got ${r.status}\n${r.text}`).toBe(true);
  });

  // J2 falsified by: a case list that passes review.json whether or not
  // PUBLISH_ALLOW names it (a hard-coded flag).
  it("J2 PUBLISH_ALLOW without review.json: the job passes six paths and no review.json", () => {
    const j = jobFixture();
    const { r, argv } = runStubDay(j, mutateAllow(readFileSync(CRON, "utf8"), null));
    expect(caseListEntries(readFileSync(join(j.repo, "harness/cron-daily.sh"), "utf8")).entries, "J2: the case list still names review.json")
      .toContain(REVIEW);
    expect(argv.length, `J2: the exporter must run once\n${r.text}`).toBe(1);
    const values = jobOutputValues(argv[0] ?? []);
    expect(values, `J2: the six base paths only; got ${JSON.stringify(values)}`).toEqual(JOB_BASE);
    expect(values, "J2: no review.json").not.toContain(REVIEW);
    expect([0, 3].includes(r.status as number), `J2: the job must exit 0 or 3; got ${r.status}\n${r.text}`).toBe(true);
  });

  // J3 falsified by: a case list that matches by prefix, by case folding, or by
  // trimming. PUBLISH_ALLOW holds the variant instead of the exact path.
  for (const variant of [`${DATA}/Review.json`, `${REVIEW}/`, `./${REVIEW}`, `${REVIEW}x`]) {
    it(`J3 a PUBLISH_ALLOW entry ${JSON.stringify(variant)} is not passed as a job output`, () => {
      const j = jobFixture();
      const { r, argv } = runStubDay(j, mutateAllow(readFileSync(CRON, "utf8"), variant));
      expect(argv.length, `J3 ${variant}: the exporter must run once\n${r.text}`).toBe(1);
      const values = jobOutputValues(argv[0] ?? []);
      expect(values, `J3 ${variant}: the six base paths only; got ${JSON.stringify(values)}`).toEqual(JOB_BASE);
      expect(values, `J3 ${variant}: the variant must not reach the exporter`).not.toContain(variant);
      expect(values, `J3 ${variant}: the exact path must not reach the exporter either`).not.toContain(REVIEW);
      expect([0, 3].includes(r.status as number), `J3 ${variant}: the job must exit 0 or 3; got ${r.status}\n${r.text}`).toBe(true);
    });
  }
});

// ---------- JR: the job copy with the real exporter behind an argv wrapper ----------

const UNRELATED_TXT = `${DATA}/unrelated.txt`;

/**
 * The real exporter, logged: the job runs this file, which logs argv and runs
 * the real file. The wrapper sets the run records directory to the fixture, so
 * the job copy holds no runs tree.
 */
function wrapperExporter(log: string): string {
  return `#!/usr/bin/env python3
import json, os, subprocess, sys
with open(${JSON.stringify(log)}, "a", encoding="utf-8") as handle:
    handle.write(json.dumps(sys.argv[1:]) + "\\n")
real = os.path.join(os.path.dirname(os.path.abspath(__file__)), "export-evidence-real.py")
env = dict(os.environ)
env["BENCH_EVIDENCE_RUNS"] = ${JSON.stringify(RUNS_FIXTURE)}
sys.exit(subprocess.run([sys.executable, real] + sys.argv[1:], env=env).returncode)
`;
}

/** Ingest hook: change one benchmark score, pad the other outputs, and rewrite review.json on request. */
function realIngest(j: Job, log: string, rewriteReview: boolean): void {
  script(join(j.repo, "harness/model-guide/ingest.sh"), `#!/usr/bin/env bash
set -euo pipefail
printf 'ingest\\n' >> ${JSON.stringify(log)}
python3 - ${JSON.stringify(j.repo)} ${rewriteReview ? "1" : "0"} <<'PY'
import json, os, sys
repo = sys.argv[1]
rewrite_review = sys.argv[2] == "1"
path = os.path.join(repo, "docs/assets/data/benchmark.json")
with open(path, encoding="utf-8") as handle:
    doc = json.load(handle)
doc["models"][0]["score"]["total"] = 91
with open(path, "w", encoding="utf-8") as handle:
    json.dump(doc, handle, indent=2)
rels = ["docs/assets/data/bugfix.json", "docs/assets/data/model-guide.json",
        "docs/assets/data/tracks.json", "docs/assets/data/real-work.json"]
if rewrite_review:
    rels.append("docs/assets/data/review.json")
for rel in rels:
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

/** One picked day with the real exporter. The first real export commits evidence revision 1. */
function runRealDay(
  j: Job,
  opts: { rewriteReview: boolean; unrelatedDirty: boolean; cronText?: string },
): { r: JobResult; argv: string[][]; before: string } {
  if (opts.cronText !== undefined) writeFileSync(join(j.repo, "harness/cron-daily.sh"), opts.cronText);
  copyFileSync(EXPORTER, join(j.repo, "harness/export-evidence-real.py"));
  cpSync(RUNS_FIXTURE, j.runs, { recursive: true });
  copyFileSync(join(HARNESS, "model-guide/real-work.ts"), join(j.repo, "harness/model-guide/real-work.ts"));
  copyFileSync(join(HARNESS, "revisions.ts"), join(j.repo, "harness/revisions.ts"));
  const inputs: Record<string, string> = {
    [`${DATA}/benchmark.json`]: "benchmark.json",
    [`${DATA}/tracks.json`]: "tracks.json",
    [REVIEW]: "review.json",
    [`${DATA}/real-work.json`]: "real-work.json",
    "harness/model-guide/routes.json": "model-guide-routes.json",
  };
  for (const [rel, name] of Object.entries(inputs)) {
    mkdirSync(dirname(join(j.repo, rel)), { recursive: true });
    copyFileSync(join(FIX, name), join(j.repo, rel));
  }
  mkdirSync(join(j.home, ".config/ra-quota"), { recursive: true });
  copyFileSync(join(FIX, "routes.json"), join(j.home, ".config/ra-quota/routes.json"));
  for (const rel of [`${DATA}/bugfix.json`, `${DATA}/model-guide.json`]) {
    if (!existsSync(join(j.repo, rel))) writeFileSync(join(j.repo, rel), rel.endsWith("model-guide.json") ? '{"rows":[]}\n' : "{}\n");
  }
  writeFileSync(join(j.repo, UNRELATED_TXT), "unrelated tracked text\n");
  realIngest(j, join(j.root, "ingest-log.txt"), opts.rewriteReview);
  const argvLog = join(j.root, "export-argv.txt");
  script(join(j.repo, "harness/export-evidence.py"), wrapperExporter(argvLog));
  jg(j, ["add", "-A"]);
  jg(j, ["commit", "-qm", "seed real evidence inputs"]);
  const first = spawnSync("python3", ["harness/export-evidence-real.py", "--out", `${DATA}/evidence.json`], {
    cwd: j.repo, encoding: "utf8", timeout: JOB_TIMEOUT_MS,
    env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: j.home, LANG: "C.UTF-8", BENCH_EVIDENCE_RUNS: RUNS_FIXTURE },
  });
  if (first.status !== 0) throw new Error(`JR seed: the first real export must exit 0; ${first.stdout}${first.stderr}`);
  commitAll(j, "seed evidence revision 1");
  writeFileSync(argvLog, "");
  if (opts.unrelatedDirty) writeFileSync(join(j.repo, UNRELATED_TXT), "unrelated tracked text, changed at export time\n");
  const before = originHead(j);
  const r = runJob(j);
  return { r, argv: argvLines(argvLog), before };
}

function commitFiles(j: Job, sha: string): string[] {
  return jg(j, ["show", "--name-only", "--format=", sha]).split("\n").filter(Boolean);
}

describe("JR: the job copy with the real exporter", () => {
  // JR1 falsified by: a job that lets an unrelated dirty tracked path through
  // once review.json is on the list (AC-6, last sentence).
  it("JR1 a rewritten review.json beside a dirty unrelated tracked file fails the job with exit 2 and no publication", () => {
    const j = jobFixture();
    const { r, argv, before } = runRealDay(j, { rewriteReview: true, unrelatedDirty: true });
    expect(argv.length, `JR1: the exporter must run once\n${r.text}`).toBe(1);
    const values = jobOutputValues(argv[0] ?? []);
    expect(values, "JR1: the job passes the seven paths").toEqual(JOB_PATHS);
    expect(values, "JR1: the unrelated path stays out of the list").not.toContain(UNRELATED_TXT);
    expect(readFileSync(join(j.root, "ingest-log.txt"), "utf8"), `JR1: precondition, the ingest that rewrites review.json must have run\n${r.text}`)
      .toContain("ingest");
    expect(r.status, `JR1: the job must exit 2; got ${r.status}\n${r.text}`).toBe(2);
    expect(r.text, "JR1: the exporter must give the dirty-tree reason").toContain(DIRTY);
    expect(originHead(j), "JR1: origin must stay unchanged").toBe(before);
  });

  // JR2 falsified by: the A1 failure itself (exit 2 on a refreshed review.json)
  // or a publication that adds a path outside the allow list.
  it("JR2 a rewritten review.json alone exits 0 and the publish commit lists review.json and only allowed paths", () => {
    const j = jobFixture();
    const { r, argv, before } = runRealDay(j, { rewriteReview: true, unrelatedDirty: false });
    expect(argv.length, `JR2: the exporter must run once\n${r.text}`).toBe(1);
    expect(jobOutputValues(argv[0] ?? []), "JR2: the job passes the seven paths").toEqual(JOB_PATHS);
    expect(r.status, `JR2: the job must exit 0; got ${r.status}\n${r.text}`).toBe(0);
    expect(r.text, "JR2: no dirty-tree text").not.toContain("dirty tree");
    const head = originHead(j);
    expect(head, "JR2: origin must move").not.toBe(before);
    const files = commitFiles(j, head);
    expect(files, `JR2: the publish commit must list review.json; got ${JSON.stringify(files)}`).toContain(REVIEW);
    for (const file of files) {
      expect(JOB_PATHS.includes(file), `JR2: ${file} must be an allowed publish path`).toBe(true);
    }
    expect(files, "JR2: the unrelated path must not enter the commit").not.toContain(UNRELATED_TXT);
  });

  // JR3 falsified by: a job that hides the refused path when the case list and
  // PUBLISH_ALLOW disagree. The job must fail closed, as it did before A1.
  it("JR3 PUBLISH_ALLOW without review.json and a rewritten review.json fail the job with exit 2", () => {
    const j = jobFixture();
    const { r, argv, before } = runRealDay(j, { rewriteReview: true, unrelatedDirty: false, cronText: mutateAllow(readFileSync(CRON, "utf8"), null) });
    expect(argv.length, `JR3: the exporter must run once\n${r.text}`).toBe(1);
    const values = jobOutputValues(argv[0] ?? []);
    expect(values, "JR3: the job passes the six base paths").toEqual(JOB_BASE);
    expect(r.status, `JR3: the job must exit 2; got ${r.status}\n${r.text}`).toBe(2);
    expect(r.text, "JR3: the exporter must give the dirty-tree reason").toContain(DIRTY);
    expect(originHead(j), "JR3: origin must stay unchanged").toBe(before);
  });
});
