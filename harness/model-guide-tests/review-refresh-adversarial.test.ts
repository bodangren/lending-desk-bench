import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, readlinkSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, expect, it } from "vitest";

const harness = resolve(import.meta.dirname, "..");
const fixtures = join(import.meta.dirname, "fixtures");
const review = "docs/assets/data/review.json";
const complete = readFileSync(join(fixtures, "guide/review-scores-mini.json"), "utf8");
const incomplete = JSON.stringify({ routes: [{ route: "fixture", state: "incomplete", passes: [] }] });
const scratch: string[] = [];
afterEach(() => {
  for (const path of scratch.splice(0)) rmSync(path, { force: true, recursive: true });
});

// Include untracked files and link identities. Never follow a link in docs.
function snapshot(dir: string, prefix = ""): Record<string, string> {
  const entries: Record<string, string> = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const key = prefix + entry.name;
    if (entry.isDirectory()) {
      entries[key + "/"] = "";
      Object.assign(entries, snapshot(path, key + "/"));
    } else {
      entries[key] = entry.isSymbolicLink()
        ? "link:" + readlinkSync(path) : readFileSync(path).toString("base64");
    }
  }
  return entries;
}

function updateRepo() {
  const base = mkdtempSync(join(tmpdir(), "review-refresh-"));
  scratch.push(base);
  const root = join(base, "repo");
  const docs = join(root, "docs");
  const guide = join(root, "harness/model-guide");
  const scores = join(guide, "data/review-scores");
  const published = join(root, review);
  const privateDir = join(base, "private");
  const env = {
    PATH: process.env.PATH, TMPDIR: tmpdir(), HOME: base, LC_ALL: "C",
    GIT_CONFIG_NOSYSTEM: "1", npm_config_offline: "true",
    npm_config_loglevel: "silent", MODEL_GUIDE_PRIVATE_DIR: privateDir,
  };
  mkdirSync(join(docs, "assets/data"), { recursive: true });
  mkdirSync(join(guide, "pages"), { recursive: true });
  mkdirSync(join(guide, "data"));
  // Copy named program files only. Scores and private inputs are synthetic.
  for (const file of ["update.sh", "preview.sh", "guide.ts", "leak-check.ts", "real-work.ts",
    "routes.json", "pages/guide-section.html"]) {
    copyFileSync(join(harness, "model-guide", file), join(guide, file));
  }
  expect(existsSync(scores)).toBe(false);
  mkdirSync(scores);
  writeFileSync(join(guide, "publish-approval.md"), "Fixture approval.\n");
  writeFileSync(join(guide, "data/print-audit-2026-11.json"), '{"routes":{"fixture":"1 of 2"}}');
  for (const name of ["benchmark", "tracks"]) {
    copyFileSync(join(fixtures, `guide/${name}-mini.json`), join(docs, `assets/data/${name}.json`));
  }
  writeFileSync(join(docs, "index.html"), "<html><body>\n<main>Overview</main></body></html>\n");
  const set = join(privateDir, "sets/fixture");
  mkdirSync(join(set, "diffs"), { recursive: true });
  mkdirSync(join(set, "src"));
  writeFileSync(join(set, "diffs/test.diff"), "L1 +synthetic fixture text for the private input\n");
  writeFileSync(join(set, "src/test.diff"), "L1 -synthetic source text\n");
  cpSync(join(fixtures, "page-b"), join(root, "export"), { recursive: true });
  symlinkSync(join(harness, "node_modules"), join(root, "harness/node_modules"));
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: root, env, encoding: "utf8",
  }).trimEnd();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("add", "--", "docs");
  git("commit", "-qm", "Fixture docs");
  const head = () => git("rev-parse", "HEAD");
  const state = () => ({ docs: snapshot(docs), head: head(), staged: git("diff", "--cached", "--name-only") });
  const score = (bytes: string, name = "score.json") => {
    const file = join(scores, name);
    writeFileSync(file, bytes);
    return file;
  };
  const run = (flags = ["--docs"], status = 0) => {
    const start = head();
    const result = spawnSync("bash", [join(guide, "update.sh"), ...flags,
      join(root, "export/MANIFEST-2026-10-20.txt")], { cwd: root, env, encoding: "utf8", timeout: 120_000 });
    expect(result.status, String(result.error ?? "") + result.stdout + result.stderr).toBe(status);
    expect(Object.keys(snapshot(docs)).filter(name => /\.html$/i.test(name))).toEqual(["index.html"]);
    expect(git("log", "--format=", "--name-only", "--diff-filter=A", `${start}..HEAD`, "--", ":(icase,glob)docs/**/*.html")).toBe("");
    return result;
  };
  return { root, state, run, scores, score, published, privateDir, git, head };
}

it("publishes once, then reports no change for the equal score", () => {
  const f = updateRepo();
  f.score(complete);
  expect(f.run().stdout.split("\n")).toContain(`update: committed ${review}`);
  expect(f.git("show", `HEAD:${review}`)).toBe(complete.trimEnd());
  expect(readFileSync(f.published, "utf8")).toBe(complete);
  const before = f.state();
  expect(f.run().stdout).toBe("update: no change\n");
  expect(f.state()).toEqual(before);
});

it("selects the newest modification time among files with the same prefix", () => {
  const f = updateRepo();
  for (const [suffix, age] of [["01", 1], ["02", 3], ["03", 2]] as const) {
    const file = f.score(complete + " ".repeat(age), `score-${suffix}.json`);
    utimesSync(file, age, age);
  }
  f.run();
  expect(readFileSync(f.published, "utf8")).toBe(complete + "   ");
});

it("replaces differing published bytes even when the only score predates the publication", () => {
  const f = updateRepo();
  writeFileSync(f.published, complete);
  const file = f.score(incomplete, "score-2000-01-01.json");
  utimesSync(file, 1, 1);
  expect(f.run().stdout.split("\n")).toContain(`update: committed ${review}`);
  expect(readFileSync(f.published, "utf8")).toBe(incomplete);
});

it.each([
  ["malformed", true, "{"], ["malformed", false, "{"],
  ["empty", true, ""], ["empty", false, ""],
] as const)("refuses %s score bytes with baseline=%s", (_kind, baseline, bytes) => {
  const f = updateRepo();
  if (baseline) writeFileSync(f.published, complete);
  f.score(bytes);
  const before = f.state();
  expect(f.run(["--docs"], 2).stdout).toBe("input-check: scores\n");
  expect(f.state()).toEqual(before);
});

it("ignores a directory named like a score and does not publish an incomplete first score", () => {
  const f = updateRepo();
  f.run(); // Bring the other outputs up to date without a score.
  const before = f.state();
  mkdirSync(join(f.scores, "score-dir.json"));
  expect(f.run().stdout).toBe("update: no change\n");
  expect(f.state()).toEqual(before);
  f.score(incomplete);
  expect(f.run().stdout).toBe("update: no change\n");
  expect(existsSync(f.published)).toBe(false);
  expect(f.state()).toEqual(before);
});

it("refuses the review output link and preserves its target", () => {
  const f = updateRepo();
  f.score(complete);
  const target = join(f.root, "fixture-target");
  writeFileSync(target, "fixture target\n");
  symlinkSync(target, f.published);
  const before = f.state();
  expect(f.run(["--docs"], 2).stdout).toBe(`update: refused path ${f.published}\n`);
  expect(f.state()).toEqual(before);
  expect(readFileSync(target, "utf8")).toBe("fixture target\n");
  expect(existsSync(join(f.root, ".tmp"))).toBe(false);
});

it.each(["field", "path"])("refuses a private %s in the score before writing docs", (kind) => {
  const f = updateRepo();
  const extra = kind === "field" ? { new_lines: "never publish fixture text" } : { note: f.privateDir };
  if (kind === "path") writeFileSync(f.published, incomplete);
  f.score(JSON.stringify({ ...JSON.parse(complete), extra }));
  const before = f.state();
  const result = f.run(["--docs"], 2);
  expect(result.stdout).toBe(`update: leak ${review}\n`);
  expect(result.stderr).toBe("");
  expect(f.state()).toEqual(before);
});

it("keeps docs unchanged without --docs and writes only preview data", () => {
  const f = updateRepo();
  f.score(complete);
  const before = f.state();
  f.run([]);
  expect(readdirSync(join(f.root, ".tmp/model-guide-preview")).sort()).toEqual(["model-guide.json", "real-work.json"]);
  expect(f.state()).toEqual(before);
});

it("writes the checked score without a commit in --no-commit mode", () => {
  const f = updateRepo();
  const before = f.head();
  f.score(complete);
  const lines = f.run(["--docs", "--no-commit"]).stdout.trimEnd().split("\n");
  expect(lines.filter(line => line === `update: written ${review}`)).toHaveLength(1);
  expect(readFileSync(f.published, "utf8")).toBe(complete);
  expect(f.head()).toBe(before);
  expect(f.git("diff", "--cached", "--name-only")).toBe("");
});
