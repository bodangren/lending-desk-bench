import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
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
const EXPECTED = JSON.parse(readFileSync(join(FIX, "expected.json"), "utf8")) as Record<string, unknown>;
const DATA = "docs/assets/data";
const REVIEW = `${DATA}/review.json`;

interface Scratch {
  root: string;
  repo: string;
  home: string;
  outDir: string;
  head: string;
}

const SCRATCHES: Scratch[] = [];

function git(repo: string, home: string, args: string[]): string {
  const res = spawnSync("git", args, {
    cwd: repo,
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      LANG: "C.UTF-8",
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
      GIT_CONFIG_SYSTEM: join(home, ".gitconfig-system"),
    },
    encoding: "utf8",
  });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  return String(res.stdout);
}

function gitTrim(repo: string, home: string, args: string[]): string {
  return git(repo, home, args).trim();
}

function makeScratch(): Scratch {
  const root = mkdtempSync(join(tmpdir(), "bench-input-safety-"));
  const repo = join(root, "repo");
  const home = join(root, "home");
  const outDir = join(root, "out");
  mkdirSync(join(repo, DATA), { recursive: true });
  mkdirSync(join(repo, "harness/model-guide"), { recursive: true });
  mkdirSync(join(home, ".config/ra-quota"), { recursive: true });
  mkdirSync(outDir, { recursive: true });
  cpSync(EXPORTER, join(repo, "harness/export-evidence.py"));
  cpSync(REAL_WORK_TS, join(repo, "harness/model-guide/real-work.ts"));
  const revisionsTs = resolve(HARNESS, "revisions.ts");
  if (existsSync(revisionsTs)) cpSync(revisionsTs, join(repo, "harness/revisions.ts"));
  const runsFixture = join(FIX, "runs");
  if (existsSync(runsFixture)) cpSync(runsFixture, join(repo, "runs"), { recursive: true });
  const defaults: Record<string, string> = {
    [`${DATA}/benchmark.json`]: join(FIX, "benchmark.json"),
    [`${DATA}/tracks.json`]: join(FIX, "tracks.json"),
    [REVIEW]: join(FIX, "review.json"),
    [`${DATA}/real-work.json`]: join(FIX, "real-work.json"),
    "harness/model-guide/routes.json": join(FIX, "model-guide-routes.json"),
  };
  for (const [rel, src] of Object.entries(defaults)) cpSync(src, join(repo, rel));
  cpSync(join(FIX, "routes.json"), join(home, ".config/ra-quota/routes.json"));
  git(repo, home, ["init", "-q"]);
  git(repo, home, ["config", "user.email", "red@example.invalid"]);
  git(repo, home, ["config", "user.name", "Red Fixture"]);
  git(repo, home, ["add", "-A"]);
  git(repo, home, ["commit", "-qm", "fixture inputs"]);
  const head = gitTrim(repo, home, ["rev-parse", "HEAD"]);
  const scratch: Scratch = { root, repo, home, outDir, head };
  SCRATCHES.push(scratch);
  return scratch;
}

function childEnv(scratch: Scratch): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: scratch.home,
  };
}

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  out: string;
}

function runExporter(scratch: Scratch, extraArgs: string[], outName: string): RunResult {
  const out = join(scratch.outDir, outName);
  const res = spawnSync("python3", [
    "harness/export-evidence.py",
    "--out", out,
    "--clock", String(EXPECTED.clock),
    "--bench-commit", scratch.head,
    "--catalog", join(FIX, "catalog.json"),
    ...extraArgs,
  ], {
    cwd: scratch.repo,
    env: childEnv(scratch),
    encoding: "utf8",
    timeout: 120_000,
  });
  return {
    status: res.status,
    stdout: String(res.stdout ?? ""),
    stderr: String(res.stderr ?? ""),
    out,
  };
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

afterAll(() => {
  for (const scratch of SCRATCHES) rmSync(scratch.root, { recursive: true, force: true });
});

describe("listed input path safety", () => {
  it("IN-1 a committed symlinked review.json exits 2 with no file", () => {
    const scratch = makeScratch();
    const target = join(scratch.root, "target-review.json");
    cpSync(join(FIX, "review.json"), target);
    unlinkSync(join(scratch.repo, REVIEW));
    symlinkSync(target, join(scratch.repo, REVIEW));
    git(scratch.repo, scratch.home, ["add", "-A"]);
    git(scratch.repo, scratch.home, ["commit", "-qm", "symlink review"]);
    scratch.head = gitTrim(scratch.repo, scratch.home, ["rev-parse", "HEAD"]);
    expect(gitTrim(scratch.repo, scratch.home, ["status", "--porcelain"])).toBe("");
    const result = runExporter(scratch, [], "in1.json");
    expect(result.status, `stdout=${result.stdout} stderr=${result.stderr}`).toBe(2);
    expect(existsSync(result.out), "IN-1 must write no file").toBe(false);
  });

  it("IN-2 a listed input path with a worktree symlink typechange exits 2 with no file", () => {
    const scratch = makeScratch();
    const target = join(scratch.root, "target-review.json");
    cpSync(join(FIX, "review.json"), target);
    unlinkSync(join(scratch.repo, REVIEW));
    symlinkSync(target, join(scratch.repo, REVIEW));
    expect(git(scratch.repo, scratch.home, ["status", "--porcelain"]))
      .toContain(` T ${REVIEW}`);
    const result = runExporter(scratch, ["--job-output", REVIEW], "in2.json");
    expect(result.status, `stdout=${result.stdout} stderr=${result.stderr}`).toBe(2);
    expect(existsSync(result.out), "IN-2 must write no file").toBe(false);
  });

  it("IN-3 an unmerged listed input path exits 2 with no file", () => {
    const scratch = makeScratch();
    const branch = gitTrim(scratch.repo, scratch.home, ["rev-parse", "--abbrev-ref", "HEAD"]);
    const review = JSON.parse(readFileSync(join(scratch.repo, REVIEW), "utf8")) as Record<string, unknown>;
    git(scratch.repo, scratch.home, ["checkout", "-q", "-b", "side"]);
    writeJson(join(scratch.repo, REVIEW), { ...review, set_id: "side-1" });
    git(scratch.repo, scratch.home, ["commit", "-qam", "side review"]);
    git(scratch.repo, scratch.home, ["checkout", "-q", branch]);
    writeJson(join(scratch.repo, REVIEW), { ...review, set_id: "main-1" });
    git(scratch.repo, scratch.home, ["commit", "-qam", "main review"]);
    const merge = spawnSync("git", ["merge", "side"], {
      cwd: scratch.repo,
      env: childEnv(scratch),
      encoding: "utf8",
    });
    expect(merge.status).not.toBe(0);
    git(scratch.repo, scratch.home, ["checkout", "--ours", "--", REVIEW]);
    expect(git(scratch.repo, scratch.home, ["status", "--porcelain"]))
      .toContain(`UU ${REVIEW}`);
    const result = runExporter(scratch, ["--job-output", REVIEW], "in3.json");
    expect(result.status, `stdout=${result.stdout} stderr=${result.stderr}`).toBe(2);
    expect(existsSync(result.out), "IN-3 must write no file").toBe(false);
  });
});
