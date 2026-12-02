/**
 * Red tests for the vendored arm-B skill folders (track arm_b_frozen_skills_20261203, task 1.1).
 *
 * Contract (Green implements it):
 *   A. harness/skills-arm-b/<id> holds the five pinned folders. checkSkillPins on that
 *      folder and harness/skill-pins.json returns true (the dry preflight).
 *   B. When BENCH_SKILL_ROOT is unset, run.sh uses harness/skills-arm-b, not $HOME/.agents/skills.
 *   C. F5, one id list: harness/arm-b-skills.json holds the JSON array of the five ids in
 *      ARM_B_SKILLS order. hash-tree.cjs exports the same list as `ARM_B_SKILLS`.
 *      execution-identity.ts ARM_B_SKILLS equals it. run.sh holds no literal id list.
 *   D. F6, snapshot check: after run.sh copies the skills into $OUT/executor/skills and
 *      before the agent container starts, run.sh checks the copy against the pins. A mismatch
 *      stops the run with a non-zero exit and stderr `arm-B skill snapshot drifted from pin: <id>`.
 *      The container does not start. No score.json and no provenance.json exist.
 *
 * The drift in D comes from a `cp` wrapper ahead of /bin in the fixture PATH. The wrapper
 * calls the real cp, then adds one file when the destination is executor/skills/<id>.
 * The credential export calls the fake opencode before the snapshot copy, so D asserts on
 * the container start and the artifacts, not on all opencode calls.
 *
 * Cases marked GUARD pass before Green by design. They protect the pass path.
 * The fixture helper prepareOpencodeRun keeps its own scratch under /tmp/opencode.
 * This file puts only its own scratch (the cp wrapper) under the repo-local TMPDIR.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ARM_B_SKILLS } from "../../execution-identity";
import { HARNESS, prepareOpencodeRun, ROOT } from "./opencode-run-fixtures";

const hashTreeModule = createRequire(import.meta.url)(resolve(HARNESS, "hash-tree.cjs")) as {
  checkSkillPins: (skillRoot: string, pinsPath: string) => boolean;
  ARM_B_SKILLS?: string[];
};
const ID_LIST_PATH = resolve(HARNESS, "arm-b-skills.json");
const VENDORED_ROOT = resolve(HARNESS, "skills-arm-b");
const PINS_PATH = resolve(HARNESS, "skill-pins.json");
const IDS = [...ARM_B_SKILLS];

const TMP_BASE = process.env.TMPDIR ?? resolve(HARNESS, "..", ".tmp", "frozen-red");
let scratch = "";

beforeAll(() => {
  mkdirSync(TMP_BASE, { recursive: true });
  scratch = mkdtempSync(resolve(TMP_BASE, "case-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("A. vendored folders match the pins", () => {
  it("harness/skills-arm-b holds a SKILL.md for each of the five ids", () => {
    for (const id of IDS) {
      expect(existsSync(resolve(VENDORED_ROOT, id, "SKILL.md")), `harness/skills-arm-b/${id}/SKILL.md is missing`).toBe(true);
    }
  });

  it("checkSkillPins(harness/skills-arm-b, harness/skill-pins.json) returns true", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const ok = hashTreeModule.checkSkillPins(VENDORED_ROOT, PINS_PATH);
      const messages = spy.mock.calls.map((call) => String(call[0])).join("\n");
      expect(ok, messages).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("B. the default skill root is harness/skills-arm-b", () => {
  it("an arm-B run with BENCH_SKILL_ROOT and BENCH_SKILL_PINS unset raises no pin message and reaches the agent container", () => {
    const fixture = prepareOpencodeRun("b");
    const env = fixture.env as Record<string, string | undefined>;
    delete env.BENCH_SKILL_ROOT;
    delete env.BENCH_SKILL_PINS;
    const result = fixture.execute();
    const stderr = result.stderr ?? "";
    const podmanStarted = existsSync(resolve(fixture.temp, "podman-started"));
    fixture.cleanup();
    expect(stderr, "the default root must hold the pinned skills").not.toMatch(/arm-B skill/);
    expect(podmanStarted, `a matching default root must reach the agent container: ${stderr.slice(-400)}`).toBe(true);
  });
});

describe("C. one id list (F5)", () => {
  const readIds = (): unknown => {
    expect(existsSync(ID_LIST_PATH), "harness/arm-b-skills.json is missing").toBe(true);
    return JSON.parse(readFileSync(ID_LIST_PATH, "utf8"));
  };

  it("harness/arm-b-skills.json is a JSON array of the five ids in ARM_B_SKILLS order", () => {
    expect(readIds()).toEqual(IDS);
  });

  it("hash-tree.cjs exports ARM_B_SKILLS and it deep-equals the JSON list", () => {
    const json = readIds();
    expect(hashTreeModule.ARM_B_SKILLS, "hash-tree.cjs does not export ARM_B_SKILLS").toBeDefined();
    expect(hashTreeModule.ARM_B_SKILLS).toEqual(json);
  });

  it("ARM_B_SKILLS in execution-identity.ts deep-equals the JSON list", () => {
    expect([...ARM_B_SKILLS]).toEqual(readIds());
  });

  it("run.sh holds no literal arm-B id list", () => {
    const runSh = readFileSync(resolve(HARNESS, "run.sh"), "utf8");
    for (const id of ["vercel-composition-patterns", "vercel-react-best-practices", "next-best-practices"]) {
      expect(runSh.includes(id), `run.sh still holds the literal id ${id}`).toBe(false);
    }
  });
});

describe("E: the host env resolves a pinned skill root", () => {
  // Review A F1/F2. Case B runs with _BENCH_ENV_LOADED=1, so it never sources env.sh.
  // This case sources the real harness/env.sh with the real repo .env and .env.local on
  // purpose: it guards this host's config. It reads and prints only BENCH_SKILL_ROOT.
  it("harness/env.sh, sourced with BENCH_SKILL_ROOT and _BENCH_ENV_LOADED unset, resolves a root that checkSkillPins accepts", () => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.BENCH_SKILL_ROOT;
    delete env._BENCH_ENV_LOADED;
    const result = spawnSync("bash", ["-c", 'source harness/env.sh; printf %s "$BENCH_SKILL_ROOT"'], {
      cwd: ROOT, env, encoding: "utf8", timeout: 30_000,
    });
    expect(result.status, "sourcing harness/env.sh failed").toBe(0);
    const root = resolve(ROOT, result.stdout.trim());
    expect(result.stdout.trim(), "env.sh resolved no BENCH_SKILL_ROOT").not.toBe("");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const ok = hashTreeModule.checkSkillPins(root, PINS_PATH);
      const messages = spy.mock.calls.map((call) => String(call[0])).join("\n");
      expect(ok, `the env.sh skill root ${root} must match the pins: ${messages}`).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

/**
 * An arm-B fixture run with a cp wrapper in front of /bin. The wrapper adds one file to the
 * copy when the destination is executor/skills/<driftId>. No driftId means a pass-through.
 */
function runWithSnapshotDrift(label: string, driftId?: string) {
  const wrapperDir = resolve(scratch, label, "bin");
  mkdirSync(wrapperDir, { recursive: true });
  const wrapper = resolve(wrapperDir, "cp");
  writeFileSync(wrapper, `#!/bin/bash
/bin/cp "$@"
rc=$?
if [ "$rc" -eq 0 ] && [ -n "${driftId ?? ""}" ]; then
  dest="\${@: -1}"
  case "$dest" in
    */executor/skills/${driftId}) echo drift > "$dest/drift-added.md" ;;
  esac
fi
exit $rc
`);
  chmodSync(wrapper, 0o755);
  const fixture = prepareOpencodeRun("b");
  fixture.env.PATH = `${wrapperDir}:${fixture.env.PATH}`;
  const result = fixture.execute();
  const seen = {
    podmanStarted: existsSync(resolve(fixture.temp, "podman-started")),
    snapshot: existsSync(resolve(fixture.out, "executor", "skills")),
    score: existsSync(resolve(fixture.out, "score.json")),
    provenance: existsSync(resolve(fixture.out, "provenance.json")),
  };
  fixture.cleanup();
  return { result, seen, stderr: result.stderr ?? "" };
}

describe("D. the snapshot check (F6)", () => {
  for (const id of [IDS[0], IDS[IDS.length - 1]]) {
    it(`a file added to the ${id} snapshot copy stops run.sh before the container and names the id`, () => {
      const { result, seen, stderr } = runWithSnapshotDrift(`drift-${id}`, id);
      expect(seen.snapshot, "the snapshot copy must run before the check").toBe(true);
      expect(result.status, stderr.slice(-400)).not.toBe(0);
      expect(stderr).toMatch(new RegExp(`arm-B skill snapshot drifted from pin: ${id}`));
      expect(seen.podmanStarted, "the agent container started").toBe(false);
      expect(seen.provenance, "provenance was written").toBe(false);
      expect(seen.score, "a grade ran").toBe(false);
    });
  }

  it("GUARD: a cp wrapper that adds no file leaves a matching copy, and the run reaches the agent container", () => {
    const { seen, stderr } = runWithSnapshotDrift("match");
    expect(stderr).not.toMatch(/arm-B skill (snapshot drifted|drifted|missing)/);
    expect(seen.snapshot, "the snapshot copy must exist").toBe(true);
    expect(seen.podmanStarted, "a matching copy must reach the agent container").toBe(true);
  });
});
