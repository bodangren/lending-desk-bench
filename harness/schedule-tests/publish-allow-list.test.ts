// The Red tests for the daily publish allow-list (track publish_allow_list_20261203).
//
// The job script is never run. The tests extract its config and its functions
// with awk and run them on a throwaway git repo under .tmp/publish-red.
//
// The contract:
//   A. The allow check accepts docs/assets/data/bugfix.json and the model page
//      docs/models/<id>.html. It keeps every other path out.
//   B. The publish path set is a shell function `publication_path_set`. It
//      prints one path per line, reads PUBLISH_ALLOW, INGEST_ALLOW and
//      INGEST_PUBLISH, and runs in the repo root.
//   C. A commit built from the path set of a new board model passes the allow
//      check.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const HARNESS = join(ROOT, "harness");
const CRON = join(HARNESS, "cron-daily.sh");
const TMP_ROOT = join(ROOT, ".tmp/publish-red");

let FAILED = 0;
let PASS_COUNT = 0;
let FAIL_COUNT = 0;
const RESULTS: string[] = [];
function pass(label: string) { PASS_COUNT++; RESULTS.push(`PASS: ${label}`); }
function fail(label: string, error: unknown) {
  FAILED = 1; FAIL_COUNT++;
  RESULTS.push(`FAIL: ${label}: ${error instanceof Error ? error.message : String(error)}`);
}

// Vitest gives the exit code. The wrapper keeps the project check summary.
function caseOf(label: string, body: () => void, timeout?: number) {
  it(label, async () => {
    console.log(`=== ${label} ===`);
    try { body(); pass(label); }
    catch (error) { fail(label, error); throw error; }
  }, timeout);
}
afterAll(() => {
  for (const result of RESULTS) console.log(result);
  console.log(`=== Total: ${PASS_COUNT + FAIL_COUNT} checks (PASS=${PASS_COUNT}, FAIL=${FAIL_COUNT}) ===`);
  expect(FAILED, "publish allow-list check counters").toBe(FAIL_COUNT > 0 ? 1 : 0);
});

type Work = { root: string; home: string };

function workspace(): Work {
  mkdirSync(TMP_ROOT, { recursive: true });
  const root = mkdtempSync(join(TMP_ROOT, "publish-red-"));
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  return { root, home };
}

// The job script. It extracts the config block and every function of
// harness/cron-daily.sh, sources the result, and runs one action.
const JOB_SCRIPT = `#!/usr/bin/env bash
set -u
CRON="$1"; WORK="$2"; REPO="$3"; ACTION="$4"; BASE="$5"; COMMIT="$6"; CRAFTED="$7"; INGEST="$8"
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
INGEST_PUBLISH="\${INGEST:-0}"
case "$ACTION" in
  has-path-set)
    if declare -F publication_path_set > /dev/null; then printf 'HAVE\\n'; else printf 'MISSING\\n'; fi
    ;;
  ingest-allow)
    printf '%s\\n' "\${INGEST_ALLOW[@]}"
    ;;
  allow)
    if [ -n "$CRAFTED" ]; then
      publication_diff_paths() { printf '%s\\0' "$CRAFTED" > "$PUBLISH_DIFF"; return 0; }
    fi
    if publication_paths_allowed "$BASE" "$COMMIT" 2> "$WORK/allow.err"; then
      printf 'ALLOWED\\n'
    else
      printf 'REFUSED\\n'
    fi
    printf -- '--stderr--\\n'
    cat "$WORK/allow.err"
    ;;
  path-set)
    cd "$REPO"
    publication_path_set
    ;;
esac
`;

type Result = { status: number | null; stdout: string; stderr: string };

function runJob(w: Work, args: string[]): Result {
  const script = join(w.root, "job.sh");
  if (!existsSync(script)) writeFileSync(script, JOB_SCRIPT, { mode: 0o755 });
  const r = spawnSync("bash", [script, ...args], {
    cwd: w.root, encoding: "utf8", timeout: 30_000,
    env: { PATH: `${dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`, HOME: w.home, TMPDIR: w.root },
  });
  if (r.error) throw new Error(`bash: ${r.error.message}`);
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function gitIn(dir: string, w: Work, args: string[]): string {
  const r = spawnSync("git", args, {
    cwd: dir, encoding: "utf8",
    env: {
      PATH: "/usr/bin:/bin", HOME: w.home,
      GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
      GIT_AUTHOR_NAME: "Red Test", GIT_AUTHOR_EMAIL: "red@example.invalid",
      GIT_COMMITTER_NAME: "Red Test", GIT_COMMITTER_EMAIL: "red@example.invalid",
    },
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return (r.stdout ?? "").trim();
}

function writeFiles(repo: string, files: Record<string, string>) {
  for (const [rel, body] of Object.entries(files)) {
    const dest = join(repo, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, body);
  }
}

type Repo = { repo: string; base: string };

function newRepo(w: Work, files: Record<string, string>): Repo {
  const repo = join(w.root, "repo");
  mkdirSync(repo, { recursive: true });
  gitIn(repo, w, ["init", "-q", "-b", "main"]);
  writeFiles(repo, files);
  gitIn(repo, w, ["add", "-A"]);
  gitIn(repo, w, ["commit", "-q", "-m", "base"]);
  return { repo, base: gitIn(repo, w, ["rev-parse", "HEAD"]) };
}

function commitAll(w: Work, repo: string, message: string): string {
  gitIn(repo, w, ["add", "-A"]);
  gitIn(repo, w, ["commit", "-q", "-m", message]);
  return gitIn(repo, w, ["rev-parse", "HEAD"]);
}

// The fixture of docs/assets/data/benchmark.json in the shape
// harness/generate-model-pages.py reads: the board models in "models" and the
// history models in "history.models". The generator writes one page per id.
function benchmarkFixture(board: string[], history: string[] = []) {
  return JSON.stringify({
    schema: 1,
    generated_at: "2026-12-03T00:00:00Z",
    models: board.map((id) => ({ id, name: id })),
    history: { models: history.map((id) => ({ id, name: id })) },
  }) + "\n";
}

// The site state of a repo before the daily job runs. The model pages of the
// board models are the files of the site that the job rebuilds.
const BASE_FILES: Record<string, string> = {
  "docs/assets/data/benchmark.json": benchmarkFixture(["existing-model", "new-model-2-1"], ["history-model"]),
  "docs/assets/data/tracks.json": "{}\n",
  "docs/assets/data/bugfix.json": "{}\n",
  "docs/assets/data/real-work.json": "{}\n",
  "docs/assets/data/model-guide.json": "{}\n",
  "docs/assets/data/review.json": "{}\n",
  "docs/index.html": "<html></html>\n",
  "docs/real-work.html": "<html></html>\n",
  "docs/review.html": "<html></html>\n",
  "docs/models/existing-model.html": "<html></html>\n",
  "docs/models/history-model.html": "<html></html>\n",
};

// The same site with the static model index and with a stale model page. The
// generator writes neither of them.
const FIXTURE_FILES: Record<string, string> = {
  ...BASE_FILES,
  "docs/models/index.html": "<html>the model index</html>\n",
  "docs/models/stale-model.html": "<html>a stale model page</html>\n",
};

const NEW_MODEL_PAGE = "docs/models/new-model-2-1.html";
const STATIC_INDEX = "docs/models/index.html";
const STALE_MODEL_PAGE = "docs/models/stale-model.html";
const HIDDEN_MODEL_PAGE = "docs/models/.hidden.html";
const REMOTE_ONLY_MODEL_PAGE = "docs/models/remote-only-model.html";

function ingestAllow(w: Work): string[] {
  const r = runJob(w, [CRON, w.root, join(w.root, "repo"), "ingest-allow", "", "", "", ""]);
  if (r.status !== 0) throw new Error(`ingest-allow: ${r.stderr}`);
  return r.stdout.split("\n").filter(Boolean);
}

function pathSet(w: Work, repo: string, ingest: string): string[] {
  const has = runJob(w, [CRON, w.root, repo, "has-path-set", "", "", "", ""]);
  if (!has.stdout.includes("HAVE")) {
    throw new Error("harness/cron-daily.sh must define the shell function publication_path_set");
  }
  const r = runJob(w, [CRON, w.root, repo, "path-set", "", "", "", ingest]);
  if (r.status !== 0) throw new Error(`publication_path_set: ${r.stderr}`);
  return r.stdout.split("\n").filter((line) => line.length > 0);
}

type Allow = { allowed: boolean; stderr: string };

function allowCheck(w: Work, repo: string, base: string, commit: string, crafted: string): Allow {
  const r = runJob(w, [CRON, w.root, repo, "allow", base, commit, crafted, ""]);
  if (r.status !== 0) throw new Error(`allow check: ${r.stdout}${r.stderr}`);
  const marker = r.stdout.indexOf("--stderr--");
  const head = marker < 0 ? r.stdout : r.stdout.slice(0, marker);
  const err = marker < 0 ? "" : r.stdout.slice(marker + "--stderr--".length);
  return { allowed: head.includes("ALLOWED"), stderr: err };
}

describe("publish allow-list", () => {
  caseOf("A1 the allow check accepts the bugfix data and a new model page", () => {
    const w = workspace();
    try {
      const { repo, base } = newRepo(w, BASE_FILES);
      writeFiles(repo, {
        "docs/assets/data/bugfix.json": "{\"generated\":true}\n",
        [NEW_MODEL_PAGE]: "<html></html>\n",
      });
      const commit = commitAll(w, repo, "the daily site data");
      const result = allowCheck(w, repo, base, commit, "");
      expect(result.allowed, `A1: the bugfix data and the model page must publish; ${result.stderr}`).toBe(true);
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("A2 the allow check rejects a path outside the site (guard)", () => {
    const w = workspace();
    try {
      const { repo, base } = newRepo(w, BASE_FILES);
      writeFiles(repo, { "notes/old.txt": "private source\n" });
      const commit = commitAll(w, repo, "a private file");
      const result = allowCheck(w, repo, base, commit, "");
      expect(result.allowed, "A2: notes/old.txt must stay out of the publish").toBe(false);
      expect(result.stderr, "A2: the refusal must name the path").toContain("notes/old.txt");
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("A3 the allow check rejects a model page in a sub folder", () => {
    const w = workspace();
    try {
      const { repo, base } = newRepo(w, BASE_FILES);
      writeFiles(repo, { "docs/models/sub/x.html": "<html></html>\n" });
      const commit = commitAll(w, repo, "a nested page");
      const result = allowCheck(w, repo, base, commit, "");
      expect(result.allowed, "A3: docs/models/sub/x.html must stay out of the publish").toBe(false);
      expect(result.stderr, "A3: the refusal must name the path").toContain("docs/models/sub/x.html");
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("A4 the allow check rejects a model file that is not a page", () => {
    const w = workspace();
    try {
      const { repo, base } = newRepo(w, BASE_FILES);
      writeFiles(repo, { "docs/models/x.js": "console.log(1);\n" });
      const commit = commitAll(w, repo, "a script in the model folder");
      const result = allowCheck(w, repo, base, commit, "");
      expect(result.allowed, "A4: docs/models/x.js must stay out of the publish").toBe(false);
      expect(result.stderr, "A4: the refusal must name the path").toContain("docs/models/x.js");
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("A5 the allow check rejects a model page with an empty model id", () => {
    const w = workspace();
    try {
      const { repo, base } = newRepo(w, BASE_FILES);
      writeFiles(repo, { "docs/models/.html": "<html></html>\n" });
      const commit = commitAll(w, repo, "an empty model page");
      const result = allowCheck(w, repo, base, commit, "");
      expect(result.allowed, "A5: docs/models/.html must stay out of the publish").toBe(false);
      expect(result.stderr, "A5: the refusal must name the path").toContain("docs/models/.html");
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("A6 the allow check rejects a path with a parent step", () => {
    const w = workspace();
    try {
      const { repo, base } = newRepo(w, BASE_FILES);
      const result = allowCheck(w, repo, base, "HEAD", "docs/models/../secret.html");
      expect(result.allowed, "A6: a path with a parent step must stay out of the publish").toBe(false);
      expect(result.stderr, "A6: the refusal must name the path").toContain("docs/models/../secret.html");
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("A7 the allow check rejects a site page outside the allow-list (guard)", () => {
    const w = workspace();
    try {
      const { repo, base } = newRepo(w, BASE_FILES);
      writeFiles(repo, { "docs/other.html": "<html></html>\n" });
      const commit = commitAll(w, repo, "an unlisted page");
      const result = allowCheck(w, repo, base, commit, "");
      expect(result.allowed, "A7: docs/other.html must stay out of the publish").toBe(false);
      expect(result.stderr, "A7: the refusal must name the path").toContain("docs/other.html");
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("B1 the publish path set holds the bugfix data and the model pages, and drops the ingest paths", () => {
    const w = workspace();
    try {
      const { repo } = newRepo(w, { ...BASE_FILES, [NEW_MODEL_PAGE]: "<html></html>\n" });
      const set = pathSet(w, repo, "0");
      expect(new Set(set).size, "B1: the path set must print one path per line, with no repeat").toBe(set.length);
      expect(set, "B1: the bugfix data must be in the publish path set").toContain("docs/assets/data/bugfix.json");
      expect(set, "B1: the new model page must be in the publish path set").toContain(NEW_MODEL_PAGE);
      expect(set, "B1: the model page of a board model must be in the publish path set").toContain("docs/models/existing-model.html");
      for (const path of ingestAllow(w)) {
        expect(set, `B1: ${path} is an ingest path and must stay out of the benchmark path set`).not.toContain(path);
      }
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("B2 the publish path set holds the ingest paths when the ingest publishes", () => {
    const w = workspace();
    try {
      const { repo } = newRepo(w, { ...BASE_FILES, [NEW_MODEL_PAGE]: "<html></html>\n" });
      const set = pathSet(w, repo, "1");
      for (const path of ingestAllow(w)) {
        expect(set, `B2: ${path} must be in the publish path set when the ingest publishes`).toContain(path);
      }
      expect(set, "B2: the bugfix data must be in the publish path set").toContain("docs/assets/data/bugfix.json");
      expect(set, "B2: the new model page must be in the publish path set").toContain(NEW_MODEL_PAGE);
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("C1 a commit built from the publish path set of a new board model passes the allow check", () => {
    const w = workspace();
    try {
      const { repo, base } = newRepo(w, BASE_FILES);
      // The daily job rebuilds the bugfix data and writes the page of the new model.
      writeFiles(repo, {
        "docs/assets/data/bugfix.json": "{\"generated\":true}\n",
        [NEW_MODEL_PAGE]: "<html></html>\n",
      });
      const set = pathSet(w, repo, "0");
      gitIn(repo, w, ["add", "--", ...set]);
      const commit = gitIn(repo, w, ["commit", "-q", "-m", "the daily site data"]);
      const result = allowCheck(w, repo, base, commit, "");
      expect(result.allowed, `C1: the publish commit of the path set must pass the allow check; ${result.stderr}`).toBe(true);
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("D1 the static model index is absent from the publish path set", () => {
    const w = workspace();
    try {
      const { repo } = newRepo(w, FIXTURE_FILES);
      const set = pathSet(w, repo, "0");
      expect(set, "D1: the static model index must stay out of the publish path set").not.toContain(STATIC_INDEX);
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("D2 the allow check rejects the static model index", () => {
    const w = workspace();
    try {
      const { repo, base } = newRepo(w, FIXTURE_FILES);
      writeFiles(repo, { [STATIC_INDEX]: "<html>the model index of the day</html>\n" });
      const commit = commitAll(w, repo, "the model index");
      const result = allowCheck(w, repo, base, commit, "");
      expect(result.allowed, "D2: the static model index must stay out of the publish").toBe(false);
      expect(result.stderr, "D2: the refusal must name the path").toContain(STATIC_INDEX);
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("D3 a stale model page is absent from the publish path set", () => {
    const w = workspace();
    try {
      const { repo } = newRepo(w, FIXTURE_FILES);
      const set = pathSet(w, repo, "0");
      expect(set, "D3: a model page of a model that is not on the board must stay out of the publish path set")
        .not.toContain(STALE_MODEL_PAGE);
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("D4 a model page that only the remote has leaves the path set build and the allow check working", () => {
    const w = workspace();
    try {
      const { repo, base } = newRepo(w, {
        ...FIXTURE_FILES,
        "docs/assets/data/benchmark.json": benchmarkFixture(
          ["existing-model", "new-model-2-1", "remote-only-model"], ["history-model"]),
        [REMOTE_ONLY_MODEL_PAGE]: "<html>the remote page</html>\n",
      });
      // The local checkout is behind the remote base. The page of the board
      // model is on the remote and not in the local tree.
      rmSync(join(repo, REMOTE_ONLY_MODEL_PAGE));
      const set = pathSet(w, repo, "0");
      expect(set, "D4: a model page that only the remote has must stay out of the publish path set")
        .not.toContain(REMOTE_ONLY_MODEL_PAGE);
      // The daily job rebuilds the bugfix data.
      writeFiles(repo, { "docs/assets/data/bugfix.json": "{\"generated\":true}\n" });
      gitIn(repo, w, ["add", "--", "docs/assets/data/bugfix.json"]);
      gitIn(repo, w, ["commit", "-q", "-m", "the daily site data"]);
      const commit = gitIn(repo, w, ["rev-parse", "HEAD"]);
      const result = allowCheck(w, repo, base, commit, "");
      expect(result.allowed, `D4: the allow check must work when a page is missing locally; ${result.stderr}`).toBe(true);
      expect(gitIn(repo, w, ["show", `${commit}:${REMOTE_ONLY_MODEL_PAGE}`]),
        "D4: a model page that only the remote has must not be deleted").toBe("<html>the remote page</html>");
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("D5 the allow check rejects a model page with a hidden name", () => {
    const w = workspace();
    try {
      const { repo, base } = newRepo(w, FIXTURE_FILES);
      writeFiles(repo, { [HIDDEN_MODEL_PAGE]: "<html></html>\n" });
      const commit = commitAll(w, repo, "a hidden model page");
      const result = allowCheck(w, repo, base, commit, "");
      expect(result.allowed, "D5: a model page with a hidden name must stay out of the publish").toBe(false);
      expect(result.stderr, "D5: the refusal must name the path").toContain(HIDDEN_MODEL_PAGE);
      const set = pathSet(w, repo, "0");
      expect(set, "D5: a model page with a hidden name must stay out of the publish path set").not.toContain(HIDDEN_MODEL_PAGE);
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });

  caseOf("D6 the publish path set holds the page of a new board model and the page of a history model", () => {
    const w = workspace();
    try {
      const { repo } = newRepo(w, { ...FIXTURE_FILES, [NEW_MODEL_PAGE]: "<html></html>\n" });
      const set = pathSet(w, repo, "0");
      expect(set, "D6: the page of a new board model must be in the publish path set").toContain(NEW_MODEL_PAGE);
      expect(set, "D6: the page of a history model must be in the publish path set").toContain("docs/models/history-model.html");
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  });
});
