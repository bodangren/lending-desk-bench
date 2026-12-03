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
// Task 1.3 addition (track provenance_untracked_20261203): grading runs only
// tests/unit, tests/api and the e2e tests (harness/grade.sh); it never runs
// tests/meta. So the suite hash must leave `harness/tests/meta` out entirely:
// a new or changed tracked file under harness/tests/meta never moves the hash
// (checks (g), (h)), while a change under harness/tests/unit, harness/tests/api
// or harness/tests/e2e moves it (checks (i), (j), (k)). Checks (a), (b), (c)
// and (d) act on `fixture/` files, which stay in the suite hash across 1.4, so
// they keep testing the untracked / tracked-changes contract.
//
// Review A fix round (task 2.1; findings RA-1 [Blocker] and RA-2 [Nit] of
// measure/runs/provenance_untracked_20261203/review-a-8cbca37.json):
// - Fails closed too when `root` sits inside a Git work tree but is not its top
//   level (`git rev-parse --show-toplevel` differs from the resolved root): an
//   ignored or untracked nested folder must throw, never return the empty-input
//   hash sha256("") = e3b0c442… (check (l); nested outer repo built with
//   `git init` under os.tmpdir(), root inside an ignored subfolder).
// - Throws when Git lists zero tracked suite files, instead of returning the
//   empty-input hash (check (m)).
// - currentHashes() takes its suite part from suiteHashes: its suite_sha256
//   equals suiteHashes(<repo root>) (check (n), RA-2 wiring pin).
//
// Red state (role_base_sha 8f32d12, after Green 39f4176): the seam exists, so
// (a)-(f) and (i)-(k) pass; (g) and (h) fail because harness/tests/meta is
// still hashed — that is the stated red reason, closed by the 1.4 fix.
//
// Red state (Review A fix round at role_base_sha 8cbca37, after Green b9655dd):
// (a)-(k) pass; (l) and (m) fail because suiteHashes returns sha256("")
// = e3b0c442… without error for a nested ignored root and for a root whose
// Git listing is empty — that is finding RA-1, closed by the Green fix. (n)
// passes at HEAD as a wiring pin (RA-2).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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

const SUITE_FOLDERS = [
  "harness/tests/meta",
  "harness/tests/unit",
  "harness/tests/api",
  "harness/tests/e2e",
  "fixture",
  "reference",
  "reference-variant",
  "reference-change",
];

function git(root: string, args: string[]): void {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${root}: ${result.stderr}`);
  }
}

let fixtureCounter = 0;

/** Builds a throwaway repository with the suite folder layout currentHashes reads. */
function makeFixture(name: string, options: { git?: boolean; commit?: boolean } = {}): string {
  const root = resolve(RED_TMP, `${name}-${Date.now()}-${process.pid}-${fixtureCounter++}`);
  for (const folder of SUITE_FOLDERS) mkdirSync(resolve(root, folder), { recursive: true });
  writeFileSync(resolve(root, "harness/tests/meta/one.test.ts"), "export const one = 1;\n");
  writeFileSync(resolve(root, "harness/tests/unit/one.unit.test.ts"), "export const unitOne = 1;\n");
  writeFileSync(resolve(root, "harness/tests/api/one.api.test.ts"), "export const apiOne = 1;\n");
  writeFileSync(resolve(root, "harness/tests/e2e/one.e2e.spec.ts"), "export const e2eOne = 1;\n");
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
  if (options.commit === false) {
    // A real Git work tree whose suite files exist on disk but are tracked
    // nowhere: `git ls-files` exits 0 with an empty listing.
    return root;
  }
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
      writeFileSync(resolve(root, "fixture/stray-scratch.ts"), "// scratch, never git added\n");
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
      writeFileSync(resolve(root, "fixture/stray.scratch"), "ignored scratch\n");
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
      writeFileSync(resolve(root, "fixture/data.json"), '{"kept":false}\n');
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
      writeFileSync(resolve(root, "fixture/new-data.json"), '{"new":true}\n');
      git(root, ["add", "fixture/new-data.json"]);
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

  it("(g) a new tracked file under harness/tests/meta leaves suite_sha256 unchanged", () => {
    const root = makeFixture("g");
    try {
      const suiteHashes = requireSeam();
      const before = suiteHashes(root);
      writeFileSync(resolve(root, "harness/tests/meta/new-meta.test.ts"), "export const metaTwo = 2;\n");
      git(root, ["add", "harness/tests/meta/new-meta.test.ts"]);
      expect(suiteHashes(root), "a new tracked meta file must not move suite_sha256 (grading never runs tests/meta)").toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("(h) a change to a tracked file under harness/tests/meta leaves suite_sha256 unchanged", () => {
    const root = makeFixture("h");
    try {
      const suiteHashes = requireSeam();
      const before = suiteHashes(root);
      writeFileSync(resolve(root, "harness/tests/meta/one.test.ts"), "export const one = 2;\n");
      expect(suiteHashes(root), "a change to a tracked meta file must not move suite_sha256 (grading never runs tests/meta)").toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("(i) a change to a tracked file under harness/tests/unit moves suite_sha256", () => {
    const root = makeFixture("i");
    try {
      const suiteHashes = requireSeam();
      const before = suiteHashes(root);
      writeFileSync(resolve(root, "harness/tests/unit/one.unit.test.ts"), "export const unitOne = 2;\n");
      expect(suiteHashes(root), "a change to a tracked unit file must move suite_sha256").not.toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("(j) a change to a tracked file under harness/tests/api moves suite_sha256", () => {
    const root = makeFixture("j");
    try {
      const suiteHashes = requireSeam();
      const before = suiteHashes(root);
      writeFileSync(resolve(root, "harness/tests/api/one.api.test.ts"), "export const apiOne = 2;\n");
      expect(suiteHashes(root), "a change to a tracked api file must move suite_sha256").not.toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("(k) a change to a tracked file under harness/tests/e2e moves suite_sha256", () => {
    const root = makeFixture("k");
    try {
      const suiteHashes = requireSeam();
      const before = suiteHashes(root);
      writeFileSync(resolve(root, "harness/tests/e2e/one.e2e.spec.ts"), "export const e2eOne = 2;\n");
      expect(suiteHashes(root), "a change to a tracked e2e file must move suite_sha256").not.toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("(l) fail closed: a suite root nested in an ignored folder of an outer repo throws (RA-1)", () => {
    // Built under os.tmpdir() (the heavy-run wrapper sets TMPDIR outside every
    // Git repo), so the case never depends on this repository's layout: an
    // outer `git init` repo, with the suite root inside an ignored subfolder.
    // `git ls-files` there exits 0 with an empty listing, and
    // `git rev-parse --show-toplevel` resolves to the outer repo, so a
    // fail-open implementation returns sha256("") = e3b0c442… silently.
    const outer = mkdtempSync(join(tmpdir(), "provenance-red-outer-"));
    const root = resolve(outer, "ignored-nested");
    try {
      git(outer, ["init", "-q", "-b", "main"]);
      git(outer, ["config", "user.email", "red@fixture.local"]);
      git(outer, ["config", "user.name", "Red Fixture"]);
      writeFileSync(join(outer, ".gitignore"), "ignored-nested/\n");
      for (const folder of SUITE_FOLDERS) mkdirSync(resolve(root, folder), { recursive: true });
      writeFileSync(resolve(root, "fixture/data.json"), '{"nested":true}\n');
      writeFileSync(resolve(root, "harness/package.json"), '{"name":"red-nested-fixture"}\n');
      const suiteHashes = requireSeam();
      let thrown: unknown = null;
      try {
        suiteHashes(root);
      } catch (error) {
        thrown = error;
      }
      expect(thrown, "a nested non-top-level root must throw, never return the empty-input hash").toBeInstanceOf(Error);
      const message = thrown instanceof Error ? thrown.message : "";
      expect(message, "the nested-root fail-closed error must mention Git so it is clear").toMatch(/git/i);
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });

  it("(m) fail closed: a Git work tree root whose tracked suite listing is empty throws (RA-1)", () => {
    // The root is the top level of its own work tree (git init, nothing added
    // or committed), so the nested-root guard alone cannot catch it: Git lists
    // zero suite files, and a fail-open implementation returns sha256("")
    // = e3b0c442… silently.
    const root = makeFixture("m", { commit: false });
    try {
      const suiteHashes = requireSeam();
      let thrown: unknown = null;
      try {
        suiteHashes(root);
      } catch (error) {
        thrown = error;
      }
      expect(thrown, "a zero-tracked-suite-file root must throw, never return the empty-input hash").toBeInstanceOf(Error);
      const message = thrown instanceof Error ? thrown.message : "";
      expect(message, "the zero-listing fail-closed error must mention Git so it is clear").toMatch(/git/i);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("(n) currentHashes() takes its suite part from suiteHashes (RA-2 wiring pin)", () => {
    const suiteHashes = requireSeam();
    const repoRoot = resolve(import.meta.dirname, "../../..");
    const hashes = provenance.currentHashes();
    expect(hashes.suite_sha256, "currentHashes().suite_sha256 must equal suiteHashes(<repo root>)").toBe(
      suiteHashes(repoRoot),
    );
  });
});
