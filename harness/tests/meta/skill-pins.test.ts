/**
 * Red tests for the arm-B skill pin preflight (track preflight_skill_pins_20261202, task 1.1).
 *
 * Pin table contract (Green implements it):
 *   - Default path: harness/skill-pins.json. BENCH_SKILL_PINS overrides the path.
 *   - Shape: { "schema": 1, "skills": { "<id>": "<sha256>", ... }, "skill_tree_sha256": "<sha256>" }.
 *     The `skills` keys follow ARM_B_SKILLS order. The per-skill value is the hashTree value
 *     that run.sh records in the provenance. The tree hash is sha256(JSON.stringify(skills)).
 *   - For arm B, run.sh compares each folder under BENCH_SKILL_ROOT to the table before any
 *     step that starts the agent or grades. A missing or drifted folder stops run.sh with a
 *     non-zero exit and a stderr message that names the folder:
 *       "arm-B skill missing: <id>"  /  "arm-B skill drifted from pin: <id>"
 *   - Arm A does not check skills.
 *
 * Cases marked GUARD pass before Green by design. They protect the pass path and arm A.
 * The fixture helper prepareOpencodeRun keeps its own scratch under /tmp/opencode. This file
 * puts only its skill trees and pin tables under the repo-local TMPDIR.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ARM_B_SKILLS } from "../../execution-identity";
import { HARNESS, prepareOpencodeRun } from "./opencode-run-fixtures";

const { checkSkillPins } = createRequire(import.meta.url)(resolve(HARNESS, "hash-tree.cjs")) as { checkSkillPins: (skillRoot: string, pinsPath: string) => boolean };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

/** The same algorithm as hashTree in run.sh write_opencode_identity. */
function hashTree(root: string): string {
  const files: string[] = [];
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      const stat = lstatSync(full);
      if (stat.isDirectory()) visit(full);
      else if (stat.isFile()) files.push(full);
    }
  };
  visit(root);
  return sha(files.sort().map((file) => `${sha(readFileSync(file))}  ${relative(root, file)}\n`).join(""));
}

function pinTable(skillRoot: string) {
  const skills: Record<string, string> = {};
  for (const id of ARM_B_SKILLS) skills[id] = hashTree(resolve(skillRoot, id));
  return { schema: 1, skills, skill_tree_sha256: sha(JSON.stringify(skills)) };
}

const TMP_BASE = process.env.TMPDIR ?? resolve(HARNESS, "..", ".tmp", "skill-pins-red");
let scratch = "";

beforeAll(() => {
  mkdirSync(TMP_BASE, { recursive: true });
  scratch = mkdtempSync(resolve(TMP_BASE, "case-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A skill tree with a nested file, so a nested change and an added file both count as drift. */
function makeSkillTree(label: string) {
  const root = resolve(scratch, label, "skills");
  for (const id of ARM_B_SKILLS) {
    mkdirSync(resolve(root, id, "references"), { recursive: true });
    writeFileSync(resolve(root, id, "SKILL.md"), `# ${id}\n`);
    writeFileSync(resolve(root, id, "references", "notes.md"), `notes for ${id}\n`);
  }
  const pinsPath = resolve(scratch, label, "skill-pins.json");
  writeFileSync(pinsPath, JSON.stringify(pinTable(root), null, 2) + "\n");
  return { root, pinsPath };
}

/** Runs run.sh for one arm with a real skill tree and an explicit pin table. */
function runWith(
  arm: "a" | "b", label: string, mutate?: (root: string) => void, pinsFor: "tree" | "unset" = "tree",
  writePins?: (tree: { root: string; pinsPath: string }) => void,
) {
  const tree = makeSkillTree(label);
  writePins?.(tree);
  const fixture = prepareOpencodeRun(arm);
  fixture.env.BENCH_SKILL_ROOT = tree.root;
  if (pinsFor === "tree") fixture.env.BENCH_SKILL_PINS = tree.pinsPath;
  else delete (fixture.env as Record<string, string | undefined>).BENCH_SKILL_PINS;
  mutate?.(tree.root);
  const result = fixture.execute();
  const seen = {
    podmanStarted: existsSync(resolve(fixture.temp, "podman-started")),
    opencodeCalls: existsSync(fixture.fake.capture),
    opencodeTripwire: existsSync(fixture.opencodeHit),
    snapshot: existsSync(resolve(fixture.out, "executor")),
    score: existsSync(resolve(fixture.out, "score.json")),
    provenance: existsSync(resolve(fixture.out, "provenance.json")),
  };
  fixture.cleanup();
  return { result, seen, stderr: result.stderr ?? "" };
}

/** A stop before the agent and before grading: nothing of the run started. */
function expectNothingStarted(seen: ReturnType<typeof runWith>["seen"]) {
  expect(seen.opencodeCalls, "the fake opencode binary was invoked").toBe(false);
  expect(seen.opencodeTripwire, "a PATH opencode was invoked").toBe(false);
  expect(seen.podmanStarted, "the agent container started").toBe(false);
  expect(seen.provenance, "provenance was written").toBe(false);
  expect(seen.score, "a grade ran").toBe(false);
}

describe("arm-B skill pin preflight", () => {
  describe("default pin table", () => {
    const pinsPath = resolve(HARNESS, "skill-pins.json");

    it("harness/skill-pins.json exists and names exactly the five arm-B ids with 64-hex sha256 values", () => {
      expect(existsSync(pinsPath), "harness/skill-pins.json is missing").toBe(true);
      const pins = JSON.parse(readFileSync(pinsPath, "utf8"));
      expect(Object.keys(pins.skills)).toEqual([...ARM_B_SKILLS]);
      for (const id of ARM_B_SKILLS) expect(pins.skills[id], id).toMatch(/^[a-f0-9]{64}$/);
    });

    it("the tree hash equals sha256(JSON.stringify(skills)) in ARM_B_SKILLS order", () => {
      expect(existsSync(pinsPath), "harness/skill-pins.json is missing").toBe(true);
      const pins = JSON.parse(readFileSync(pinsPath, "utf8"));
      expect(pins.skill_tree_sha256).toMatch(/^[a-f0-9]{64}$/);
      const ordered = Object.fromEntries(ARM_B_SKILLS.map((id) => [id, pins.skills[id]]));
      expect(pins.skill_tree_sha256).toBe(sha(JSON.stringify(ordered)));
    });

    it("run.sh reads the default table when BENCH_SKILL_PINS is unset: a fake skill tree is drift", () => {
      const { result, seen, stderr } = runWith("b", "default-table", undefined, "unset");
      expect(result.status, stderr).not.toBe(0);
      expect(stderr).toMatch(/arm-B skill (drifted from pin|missing): [a-z-]+/);
      expectNothingStarted(seen);
    });
  });

  describe("missing folder", () => {
    it("a missing skill folder stops run.sh before any agent or grade step and names the folder", () => {
      const { result, seen, stderr } = runWith("b", "missing", (root) => rmSync(resolve(root, "build-graph"), { recursive: true, force: true }));
      expect(result.status, stderr).not.toBe(0);
      expect(stderr).toMatch(/arm-B skill missing: build-graph/);
      expectNothingStarted(seen);
    });
  });

  describe("drifted folder", () => {
    const drifts: Array<[string, string, (root: string) => void]> = [
      ["a changed SKILL.md", "next-best-practices", (root) => writeFileSync(resolve(root, "next-best-practices", "SKILL.md"), "# next-best-practices\nedited\n")],
      ["a changed nested file", "measure", (root) => writeFileSync(resolve(root, "measure", "references", "notes.md"), "notes for measure\nedited\n")],
      ["an added file", "vercel-react-best-practices", (root) => writeFileSync(resolve(root, "vercel-react-best-practices", "extra.md"), "added\n")],
      ["a removed nested file", "vercel-composition-patterns", (root) => rmSync(resolve(root, "vercel-composition-patterns", "references", "notes.md"))],
    ];

    for (const [label, id, mutate] of drifts) {
      it(`${label} in ${id} stops run.sh before any agent or grade step and names the folder`, () => {
        const { result, seen, stderr } = runWith("b", `drift-${id}`, mutate);
        expect(result.status, stderr).not.toBe(0);
        expect(stderr).toMatch(new RegExp(`arm-B skill drifted from pin: ${id}`));
        expectNothingStarted(seen);
      });
    }
  });

  describe("review findings F1-F4 (remediation round 1)", () => {
    const sixIds = (tree: { root: string }) => {
      const skills = pinTable(tree.root).skills;
      return { five: skills, six: { ...skills, "extra-skill": "a".repeat(64) } };
    };

    it("F1: a pin table with an extra id (tree hash over the five) stops run.sh with the invalid-table message", () => {
      const { result, seen, stderr } = runWith("b", "f1-extra", undefined, "tree", (tree) => {
        const { five, six } = sixIds(tree);
        writeFileSync(tree.pinsPath, JSON.stringify({ schema: 1, skills: six, skill_tree_sha256: sha(JSON.stringify(five)) }, null, 2) + "\n");
      });
      expect(result.status, stderr).not.toBe(0);
      expect(stderr).toMatch(/arm-B skill pin table is invalid/);
      expectNothingStarted(seen);
    });

    it("F1: a pin table with an extra id and a self-consistent six-id tree hash also stops with the invalid-table message", () => {
      const { result, seen, stderr } = runWith("b", "f1-extra-consistent", undefined, "tree", (tree) => {
        const { six } = sixIds(tree);
        writeFileSync(tree.pinsPath, JSON.stringify({ schema: 1, skills: six, skill_tree_sha256: sha(JSON.stringify(six)) }, null, 2) + "\n");
      });
      expect(result.status, stderr).not.toBe(0);
      expect(stderr).toMatch(/arm-B skill pin table is invalid/);
      expectNothingStarted(seen);
    });

    it("F4: a symlink in a skill folder prints the hash error text (symlink) in addition to the drift line", () => {
      const { result, seen, stderr } = runWith("b", "f4-symlink", (root) => symlinkSync("SKILL.md", resolve(root, "build-graph", "link.md")));
      expect(result.status, stderr).not.toBe(0);
      expect(stderr).toMatch(/arm-B skill drifted from pin: build-graph/);
      expect(stderr).toMatch(/symlink/);
      expectNothingStarted(seen);
    });

    it("F4: checkSkillPins prints the hash error text after the drift line for a symlink", () => {
      const tree = makeSkillTree("f4-unit-symlink");
      symlinkSync("SKILL.md", resolve(tree.root, "measure", "link.md"));
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(checkSkillPins(tree.root, tree.pinsPath)).toBe(false);
        const lines = spy.mock.calls.map((call) => String(call[0]));
        expect(lines.some((line) => line.includes("arm-B skill drifted from pin: measure"))).toBe(true);
        expect(lines.some((line) => line.includes("symlink"))).toBe(true);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe("GUARD cases for F2: the stop comes before the credential export and the skill snapshot (pass before this round)", () => {
    // The credential export and scan-values call the fake opencode binary, so an absent
    // capture file proves neither ran. The snapshot copy creates artifacts/executor, so an
    // absent directory proves the copy did not run. Both hold at Green HEAD: run.sh calls
    // the pin check in the main flow, and run_agent_container (credential export, snapshot)
    // starts after it. No failing F2 case exists for that reason.
    it("GUARD F2: a missing folder leaves no credential call and no skill snapshot", () => {
      const { seen, stderr } = runWith("b", "f2-missing", (root) => rmSync(resolve(root, "measure"), { recursive: true, force: true }));
      expect(stderr).toMatch(/arm-B skill missing: measure/);
      expect(seen.opencodeCalls, "credential export or scan-values ran").toBe(false);
      expect(seen.snapshot, "the skill snapshot was copied").toBe(false);
    });

    it("GUARD F2: a drifted folder leaves no credential call and no skill snapshot", () => {
      const { seen, stderr } = runWith("b", "f2-drift", (root) => writeFileSync(resolve(root, "build-graph", "SKILL.md"), "edited\n"));
      expect(stderr).toMatch(/arm-B skill drifted from pin: build-graph/);
      expect(seen.opencodeCalls, "credential export or scan-values ran").toBe(false);
      expect(seen.snapshot, "the skill snapshot was copied").toBe(false);
    });

    it("GUARD F2: a matching set does reach the credential export and the snapshot (the observables are live)", () => {
      const { seen } = runWith("b", "f2-match");
      expect(seen.opencodeCalls, "the credential export must call the fake opencode binary").toBe(true);
      expect(seen.snapshot, "the snapshot must exist for a matching set").toBe(true);
    });
  });

  describe("GUARD cases for F3: checkSkillPins fails closed (unit, pass before this round)", () => {
    const withMessages = (run: () => void) => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      try { run(); } finally { spy.mockRestore(); }
    };

    it("GUARD F3: a valid table over a valid tree returns true (the control for the false cases)", () => {
      const tree = makeSkillTree("f3-valid");
      withMessages(() => expect(checkSkillPins(tree.root, tree.pinsPath)).toBe(true));
    });

    it("GUARD F3: a malformed JSON table returns false", () => {
      const tree = makeSkillTree("f3-malformed");
      writeFileSync(tree.pinsPath, "{ not json");
      withMessages(() => expect(checkSkillPins(tree.root, tree.pinsPath)).toBe(false));
    });

    it("GUARD F3: a missing table returns false", () => {
      const tree = makeSkillTree("f3-missing-table");
      rmSync(tree.pinsPath);
      withMessages(() => expect(checkSkillPins(tree.root, tree.pinsPath)).toBe(false));
    });

    it("GUARD F3: a table with a missing id returns false", () => {
      const tree = makeSkillTree("f3-missing-id");
      const table = pinTable(tree.root);
      delete (table.skills as Record<string, string>)["build-graph"];
      writeFileSync(tree.pinsPath, JSON.stringify(table));
      withMessages(() => expect(checkSkillPins(tree.root, tree.pinsPath)).toBe(false));
    });

    it("GUARD F3: a wrong skill_tree_sha256 returns false", () => {
      const tree = makeSkillTree("f3-wrong-tree");
      writeFileSync(tree.pinsPath, JSON.stringify({ ...pinTable(tree.root), skill_tree_sha256: "0".repeat(64) }));
      withMessages(() => expect(checkSkillPins(tree.root, tree.pinsPath)).toBe(false));
    });

    it("GUARD F3: a symlink in a folder returns false", () => {
      const tree = makeSkillTree("f3-symlink");
      symlinkSync("SKILL.md", resolve(tree.root, "next-best-practices", "link.md"));
      withMessages(() => expect(checkSkillPins(tree.root, tree.pinsPath)).toBe(false));
    });

    it("GUARD F3: an empty folder returns false", () => {
      const tree = makeSkillTree("f3-empty");
      rmSync(resolve(tree.root, "vercel-react-best-practices"), { recursive: true, force: true });
      mkdirSync(resolve(tree.root, "vercel-react-best-practices"));
      withMessages(() => expect(checkSkillPins(tree.root, tree.pinsPath)).toBe(false));
    });
  });

  describe("GUARD cases (pass before Green by design)", () => {
    it("GUARD: a matching skill set raises no pin message and the run reaches the agent container", () => {
      const { seen, stderr } = runWith("b", "match");
      expect(stderr).not.toMatch(/arm-B skill (missing|drifted)/);
      expect(seen.podmanStarted, "a matching set must reach the agent container").toBe(true);
    });

    it("GUARD: arm A does not check skills, even with an empty skill root and a stale pin table", () => {
      const { seen, stderr } = runWith("a", "arm-a", (root) => {
        for (const id of ARM_B_SKILLS) rmSync(resolve(root, id), { recursive: true, force: true });
      });
      expect(stderr).not.toMatch(/arm-B skill (missing|drifted)/);
      expect(seen.podmanStarted, "arm A must reach the agent container").toBe(true);
    });
  });
});
