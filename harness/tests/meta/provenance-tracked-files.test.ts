// SEAM for Green (task 1.2 of track provenance_untracked_20261203) — implement
// exactly this export in harness/provenance.ts:
//
//   export function suiteHashes(root: string): string
//
// - `root` is an absolute path to a repository root (it contains harness/,
//   fixture/, reference/, reference-variant/, reference-change/).
// - Returns the suite_sha256 for that root, hashing ONLY the files Git tracks
//   in the suite folders (harness/tests, fixture, reference, reference-variant,
//   reference-change) plus harness/package.json, harness/package-lock.json,
//   harness/playwright.config.ts, harness/vitest.config.ts. Keeps the existing
//   exclusion (reference/doctor-raw.json) and the existing sort order.
//   Untracked and gitignored files never move the hash.
// - Fails closed: throws a clear Error (its message mentions Git) when `root`
//   is not inside a Git work tree or when Git is unavailable. It never falls
//   back to a disk walk.
// - currentHashes() keeps its signature and delegates the suite part to this
//   helper, so the CLI (`provenance.ts --shell`) keeps its shape.
//
// Red state (HEAD 2075cdd): the export does not exist, so every check below
// fails with "SEAM MISSING". (a), (b) and (e) pin the tracked-files-only and
// fail-closed contract that the current disk walk violates; (c) and (d) pin
// the moves-when-tracked-content-changes contract.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import * as provenance from "../../provenance";

type SuiteHashes = (root: string) => string;

const seam = (provenance as unknown as { suiteHashes?: SuiteHashes }).suiteHashes;

function requireSeam(): SuiteHashes {
  if (typeof seam !== "function") {
    throw new Error("SEAM MISSING: provenance.ts must export suiteHashes(root: string): string — see the header of this test file");
  }
  return seam;
}

// Repo-local temp root (/tmp is over its user quota). .tmp/ is gitignored, so
// the fixtures never leak into git status.
const RED_TMP = resolve(import.meta.dirname, "../../../.tmp/red");

const SUITE_FOLDERS = ["harness/tests/meta", "fixture", "reference", "reference-variant", "reference-change"];

function git(root: string, args: string[]): void {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${root}: ${result.stderr}`);
  }
}

let fixtureCounter = 0;

/** Builds a throwaway repository with the suite folder layout currentHashes reads. */
function makeFixture(name: string, options: { git?: boolean } = {}): string {
  const root = resolve(RED_TMP, `${name}-${Date.now()}-${process.pid}-${fixtureCounter++}`);
  for (const folder of SUITE_FOLDERS) mkdirSync(resolve(root, folder), { recursive: true });
  writeFileSync(resolve(root, "harness/tests/meta/one.test.ts"), "export const one = 1;\n");
  writeFileSync(resolve(root, "harness/package.json"), '{"name":"red-fixture"}\n');
  writeFileSync(resolve(root, "harness/package-lock.json"), "{}\n");
  writeFileSync(resolve(root, "harness/playwright.config.ts"), "export default {};\n");
  writeFileSync(resolve(root, "harness/vitest.config.ts"), "export default {};\n");
  writeFileSync(resolve(root, "fixture/data.json"), '{"kept":true}\n');
  writeFileSync(resolve(root, "reference/base.json"), '{"base":true}\n');
  writeFileSync(resolve(root, "reference/doctor-raw.json"), '{"raw":true}\n');
  writeFileSync(resolve(root, "reference-variant/overlay.json"), '{"variant":true}\n');
  writeFileSync(resolve(root, "reference-change/overlay.json"), '{"change":true}\n');
  writeFileSync(resolve(root, ".gitignore"), "*.scratch\n");
  if (options.git === false) {
    // A gitfile that points nowhere: every Git command fails here, and Git
    // stops its upward work-tree discovery instead of finding this repository.
    writeFileSync(resolve(root, ".git"), "gitdir: /nonexistent/provenance-red-fixture.git\n");
    return root;
  }
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.email", "red@fixture.local"]);
  git(root, ["config", "user.name", "Red Fixture"]);
  git(root, ["add", "."]);
  git(root, ["commit", "-q", "-m", "fixture"]);
  return root;
}

describe("provenance: suite hash reads tracked files only", () => {
  it("(a) a stray untracked file in a suite folder leaves suite_sha256 unchanged", () => {
    const root = makeFixture("a");
    try {
      const suiteHashes = requireSeam();
      const before = suiteHashes(root);
      writeFileSync(resolve(root, "harness/tests/meta/stray-scratch.ts"), "// scratch, never git added\n");
      expect(suiteHashes(root), "an untracked stray file must not move suite_sha256").toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("(b) a stray file that .gitignore matches leaves suite_sha256 unchanged", () => {
    const root = makeFixture("b");
    try {
      const suiteHashes = requireSeam();
      const before = suiteHashes(root);
      writeFileSync(resolve(root, "harness/tests/meta/stray.scratch"), "ignored scratch\n");
      expect(suiteHashes(root), "a gitignored stray file must not move suite_sha256").toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("(c) a change to a tracked suite file moves suite_sha256", () => {
    const root = makeFixture("c");
    try {
      const suiteHashes = requireSeam();
      const before = suiteHashes(root);
      writeFileSync(resolve(root, "harness/tests/meta/one.test.ts"), "export const one = 2;\n");
      expect(suiteHashes(root), "editing a tracked suite file must move suite_sha256").not.toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("(d) a new file that Git tracks (git add) moves suite_sha256", () => {
    const root = makeFixture("d");
    try {
      const suiteHashes = requireSeam();
      const before = suiteHashes(root);
      writeFileSync(resolve(root, "harness/tests/meta/two.test.ts"), "export const two = 2;\n");
      git(root, ["add", "harness/tests/meta/two.test.ts"]);
      expect(suiteHashes(root), "a git-added new suite file must move suite_sha256").not.toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("(e) fail closed: a suite root that is not a Git work tree throws a clear error", () => {
    const root = makeFixture("e", { git: false });
    try {
      const suiteHashes = requireSeam();
      let thrown: unknown = null;
      try {
        suiteHashes(root);
      } catch (error) {
        thrown = error;
      }
      expect(thrown, "a non-Git suite root must throw, never fall back to a disk walk").toBeInstanceOf(Error);
      const message = thrown instanceof Error ? thrown.message : "";
      expect(message, "the fail-closed error must mention Git so it is clear").toMatch(/git/i);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("(f) the tracked reference/doctor-raw.json stays excluded from suite_sha256", () => {
    const root = makeFixture("f");
    try {
      const suiteHashes = requireSeam();
      const before = suiteHashes(root);
      writeFileSync(resolve(root, "reference/doctor-raw.json"), '{"raw":false}\n');
      expect(suiteHashes(root), "the reference/doctor-raw.json exclusion must survive the Git-based listing").toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
