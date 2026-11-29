import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CRITERIA, PROBES, SATURATED_WEIGHT } from "../criteria";
import { SPEC_MATRIX } from "../spec-matrix";
import { AXIS_WEIGHTS } from "../../score-calculation";
import { UNMAPPED_CRITERIA } from "./spec-matrix-contract";
import { SENSITIVITY_CONTROLS } from "../sensitivity-controls";

const HARNESS = resolve(import.meta.dirname, "../..");

/**
 * Scenario-criterion inventory of track rigor_a_h (spec FR-1, test strategy
 * section 3.1). Task 4.2 removes an id from this constant when admission
 * rejects it. Each entry names the source class, the test file that holds
 * the test titled with the criterion id, and the SPEC_MATRIX rows that fix
 * the oracle.
 */
const SCENARIO_INVENTORY = [
  { id: "F.return-race", source: "interleaving", testFile: "e2e/scenarios.spec.ts" },
  { id: "G.body-shape", source: "robustness", testFile: "api/loans.test.ts" },
  { id: "D.history-rows", source: "sequence", testFile: "e2e/scenarios.spec.ts" },
  { id: "C.current-store", source: "sequence", testFile: "e2e/scenarios.spec.ts" },
  { id: "E.return-retry", source: "sequence", testFile: "e2e/scenarios.spec.ts" },
] as const;

const SCENARIO_IDS = SCENARIO_INVENTORY.map((entry) => entry.id);

/** Same title reader as M.matrix-wired in spec-matrix.test.ts. */
function testTitles(path: string): Set<string> {
  const source = readFileSync(path, "utf8");
  const titles = new Set<string>();
  const declaration = /(?:^|\s)(?:test|it)\(\s*["']([^"']+)["']/gm;
  for (const match of source.matchAll(declaration)) titles.add(match[1]);
  return titles;
}

type AllowEntry = {
  control: string;
  id: string;
  reason: string;
};

function collateralAllowlist(): AllowEntry[] {
  const raw = readFileSync(resolve(import.meta.dirname, "fixtures/scenario-criteria/collateral-allowlist.json"), "utf8");
  const parsed: AllowEntry[] = JSON.parse(raw);
  expect(parsed.length, "allow-list must not be empty").toBeGreaterThan(0);
  return parsed;
}

/** Controls that Green must repair (fixtures/scenario-criteria/control-repairs.json). */
const REPAIR_CONTROL_IDS = new Set([
  "sensitivity-D.form-hidden",
  "sensitivity-E.return-submits",
  "sensitivity-F.return-not-on-loan",
  "sensitivity-H.loading",
  "sensitivity-P.hydration-clean",
  "sensitivity-P.searchparams-async",
]);

type RepairEntry = {
  control: string;
  defect: string;
  required: string;
  status: string;
  collateral: readonly string[];
};

function controlRepairs(): RepairEntry[] {
  const raw = readFileSync(resolve(import.meta.dirname, "fixtures/scenario-criteria/control-repairs.json"), "utf8");
  const parsed: RepairEntry[] = JSON.parse(raw);
  expect(parsed.length, "repair list must not be empty").toBeGreaterThan(0);
  return parsed;
}

/** Pairs that fail for the wrong reason: a leak, never collateral. */
const LEAK_PAIRS = new Set([
  "sensitivity-D.form-hidden/D.form-hidden",
  "sensitivity-E.return-submits/E.return-submits",
  "sensitivity-F.return-not-on-loan/F.return-not-on-loan",
  "sensitivity-H.loading/H.loading",
  "sensitivity-P.hydration-clean/P.hydration-clean",
  "sensitivity-P.searchparams-async/C.parallel-reads",
  "sensitivity-P.searchparams-async/H.error",
  "sensitivity-P.searchparams-async/H.loading",
  "sensitivity-P.searchparams-async/P.n-plus-one",
]);

type FrozenControl = {
  id: string;
  target: string;
  expectedFailures: readonly string[];
  allowedCollateral: readonly string[];
};

function frozenBaseControls(): FrozenControl[] {
  const raw = readFileSync(resolve(import.meta.dirname, "fixtures/scenario-criteria/base-controls.json"), "utf8");
  const parsed: FrozenControl[] = JSON.parse(raw);
  expect(parsed.length, "frozen base list must not be empty").toBeGreaterThan(0);
  return parsed;
}

/** The 60 current A–H criteria: every CRITERIA entry except adherence and inventory. */
function currentCriterionIds(): string[] {
  return Object.keys(CRITERIA).filter((id) => !SCENARIO_IDS.includes(id) && CRITERIA[id].axis !== "adherence");
}

describe("scenario criteria registry", () => {
  it("registers every inventory id as tier 1 with no weight and no since", () => {
    for (const entry of SCENARIO_INVENTORY) {
      expect(Object.prototype.hasOwnProperty.call(CRITERIA, entry.id), entry.id + " is missing from CRITERIA").toBe(true);
      const criterion = CRITERIA[entry.id];
      expect(criterion.tier, entry.id + " must be tier 1").toBe(1);
      expect(criterion, entry.id + " must carry no weight field").not.toHaveProperty("weight");
      expect(criterion, entry.id + " must carry no since field").not.toHaveProperty("since");
    }
  });

  it("declares a scenario derivation with source and checkbox for every inventory id", () => {
    const matrixIds = new Set(SPEC_MATRIX.map((row) => row.id));
    for (const entry of SCENARIO_INVENTORY) {
      expect(
        Object.prototype.hasOwnProperty.call(UNMAPPED_CRITERIA, entry.id),
        entry.id + " is missing from UNMAPPED_CRITERIA",
      ).toBe(true);
      const derivation = UNMAPPED_CRITERIA[entry.id];
      expect(derivation, entry.id + " derivation must start with 'scenario: <source>; '").toMatch(
        /^scenario: (interleaving|sequence|robustness); /,
      );
      expect(derivation, entry.id + " derivation must name its source class").toContain(entry.source);
      const named = derivation.split(/[;,\s]+/).filter((token) => matrixIds.has(token));
      expect(named, entry.id + " derivation must name at least one SPEC_MATRIX row id").not.toHaveLength(0);
    }
  });

  it("holds a test titled with the criterion id in the named file", () => {
    for (const entry of SCENARIO_INVENTORY) {
      const path = resolve(HARNESS, "tests", entry.testFile);
      expect(existsSync(path), entry.id + " test file is missing: tests/" + entry.testFile).toBe(true);
      expect(testTitles(path), entry.id + " test title is absent from tests/" + entry.testFile).toContain(entry.id);
    }
  });

  it("gives every inventory id exactly one control with no current or probe collateral", () => {
    const current = new Set(currentCriterionIds());
    expect(current.size, "the track starts from 60 current A–H criteria").toBe(60);
    const probes = new Set(Object.keys(PROBES));
    for (const entry of SCENARIO_INVENTORY) {
      const controls = SENSITIVITY_CONTROLS.filter(
        (control) => control.expectedFailures.length === 1 && control.expectedFailures[0] === entry.id,
      );
      expect(controls, entry.id + " needs exactly one sensitivity control").toHaveLength(1);
      for (const collateral of controls[0].allowedCollateral) {
        expect(current.has(collateral), entry.id + " control must not name current criterion " + collateral).toBe(false);
        expect(probes.has(collateral), entry.id + " control must not name probe " + collateral).toBe(false);
      }
    }
  });

  it("keeps every existing control and collateral entry", () => {
    const frozen = frozenBaseControls();
    const live = new Map(SENSITIVITY_CONTROLS.map((control) => [control.id, control]));
    const allow = collateralAllowlist();
    expect(allow.length, "allow-list holds the reviewed collateral pairs").toBe(34);
    const knownIds = new Set([...Object.keys(CRITERIA), ...Object.keys(PROBES)]);
    const liveIds = new Set(SENSITIVITY_CONTROLS.map((control) => control.id));
    const allowedByControl = new Map<string, Set<string>>();
    const seenPairs = new Set<string>();
    for (const entry of allow) {
      expect(entry.reason.trim().length, "allow-list entry " + entry.control + "/" + entry.id + " needs a one-line reason").toBeGreaterThan(0);
      expect(liveIds.has(entry.control), "allow-list names unknown control " + entry.control).toBe(true);
      expect(knownIds.has(entry.id), "allow-list names unknown criterion " + entry.id).toBe(true);
      expect(
        LEAK_PAIRS.has(entry.control + "/" + entry.id),
        "allow-list must not name leak pair " + entry.control + "/" + entry.id,
      ).toBe(false);
      expect(seenPairs.has(entry.control + "/" + entry.id), "allow-list repeats pair " + entry.control + "/" + entry.id).toBe(false);
      seenPairs.add(entry.control + "/" + entry.id);
      if (!allowedByControl.has(entry.control)) allowedByControl.set(entry.control, new Set());
      allowedByControl.get(entry.control)!.add(entry.id);
    }
    const repairs = controlRepairs();
    expect(repairs.length, "repair list holds the six reviewed controls (RA-6)").toBe(6);
    const repairById = new Map(repairs.map((entry) => [entry.control, entry]));
    expect([...repairById.keys()].sort(), "repair list must name exactly the six repair ids (RA-6)").toEqual(
      [...REPAIR_CONTROL_IDS].sort(),
    );
    const exceptionIds = new Set(["sensitivity-H.loading", "sensitivity-P.hydration-clean"]);
    for (const entry of repairs) {
      expect(entry.defect.trim().length, "repair entry " + entry.control + " needs a defect (RA-6)").toBeGreaterThan(0);
      expect(entry.required.trim().length, "repair entry " + entry.control + " needs a required result (RA-6)").toBeGreaterThan(0);
      expect(["repaired", "exception"], "repair entry " + entry.control + " needs a repaired/exception status (RA-6)").toContain(
        entry.status,
      );
      expect(
        entry.status === "exception",
        "repair entry " + entry.control + " claims exception status, which RA-13 allows only for sensitivity-H.loading and sensitivity-P.hydration-clean",
      ).toBe(exceptionIds.has(entry.control));
      for (const id of entry.collateral) {
        expect(knownIds.has(id), "repair entry " + entry.control + " names unknown criterion " + id + " (RA-6)").toBe(true);
        expect(
          LEAK_PAIRS.has(entry.control + "/" + id),
          "repair entry " + entry.control + " must not name leak pair " + id + " (RA-6)",
        ).toBe(false);
      }
    }
    for (const base of frozen) {
      const control = live.get(base.id);
      expect(control, "existing control is missing: " + base.id).toBeDefined();
      expect(control!.target, base.id + " changed its target (RA-6)").toBe(base.target);
      expect(control!.expectedFailures, base.id + " lost an expected failure").toEqual([...base.expectedFailures]);
      const repair = repairById.get(base.id);
      if (repair) {
        for (const collateral of base.allowedCollateral) {
          expect(repair.collateral, base.id + " lost collateral entry " + collateral).toContain(collateral);
        }
        expect(
          [...control!.allowedCollateral].sort(),
          base.id + " collateral must equal the reviewed repair contract (RA-6)",
        ).toEqual([...repair.collateral].sort());
        continue;
      }
      for (const collateral of base.allowedCollateral) {
        expect(
          control!.allowedCollateral,
          base.id + " lost collateral entry " + collateral,
        ).toContain(collateral);
      }
      for (const collateral of control!.allowedCollateral) {
        if (base.allowedCollateral.includes(collateral)) continue;
        if (SCENARIO_IDS.includes(collateral as (typeof SCENARIO_IDS)[number])) continue;
        expect(
          allowedByControl.get(base.id)?.has(collateral) ?? false,
          base.id + " gained unreviewed collateral " + collateral,
        ).toBe(true);
      }
    }
    for (const control of SENSITIVITY_CONTROLS) {
      if (live.has(control.id) && frozen.some((base) => base.id === control.id)) continue;
      expect(
        control.expectedFailures,
        control.id + " is a new control outside the scenario inventory",
      ).toEqual([control.expectedFailures[0]]);
      expect(SCENARIO_IDS, control.id + " is a new control outside the scenario inventory").toContain(
        control.expectedFailures[0],
      );
    }
  });

type ListedSpec = { file: string; title: string };

const EXCLUDED_MAIN = /^(X\.|H\.error)/;

function isScenarioSpec(spec: ListedSpec): boolean {
  return spec.file.endsWith("e2e/scenarios.spec.ts");
}

function partitionListed(listed: readonly ListedSpec[]): { mainPass: ListedSpec[]; scenario: ListedSpec[] } {
  return {
    mainPass: listed.filter((spec) => !EXCLUDED_MAIN.test(spec.title) && !isScenarioSpec(spec)),
    scenario: listed.filter(isScenarioSpec),
  };
}

function mainPassManifest(): ListedSpec[] {
  const raw = readFileSync(resolve(import.meta.dirname, "fixtures/scenario-criteria/main-pass-manifest.json"), "utf8");
  const parsed: ListedSpec[] = JSON.parse(raw);
  expect(parsed.length, "main-pass manifest holds the 60 base specs").toBe(60);
  return parsed;
}

/** RA-7: the order rule fails on an empty main pass and on any drift from the base manifest. */
function assertMainPassOrder(listed: readonly ListedSpec[]): void {
  const { mainPass, scenario } = partitionListed(listed);
  expect(mainPass.length, "RA-7: the main pass must not be empty; a scenario-only list proves nothing").toBeGreaterThan(0);
  const nonScenario = listed.filter((spec) => !isScenarioSpec(spec));
  expect(
    nonScenario.map((spec) => spec.file + "#" + spec.title),
    "RA-7: the non-scenario list must equal the 60 base specs in base order",
  ).toEqual(mainPassManifest().map((spec) => spec.file + "#" + spec.title));
  for (const entry of SCENARIO_INVENTORY.filter((candidate) => candidate.testFile === "e2e/scenarios.spec.ts")) {
    expect(
      scenario.map((spec) => spec.title),
      entry.id + " scenario test is missing from the playwright list",
    ).toContain(entry.id);
  }
  const lastMain = Math.max(...mainPass.map((spec) => listed.indexOf(spec)));
  for (const spec of scenario) {
    expect(listed.indexOf(spec), spec.title + " must run after every other main-pass test").toBeGreaterThan(lastMain);
  }
}

  it("keeps the axis weights and the saturated weight", () => {
    expect(AXIS_WEIGHTS).toEqual({ completion: 0.55, adversarial: 0.2, adherence: 0.15, quality: 0.1 });
    expect(SATURATED_WEIGHT).toBe(0.25);
  });

  it("lists every scenario test after the main pass", () => {
    const stdout = execFileSync(
      "npx",
      ["playwright", "test", "--list", "--reporter=json"],
      { cwd: HARNESS, env: { ...process.env, PW_PORT: "32123" }, encoding: "utf8", timeout: 120_000 },
    );
    const listed: Array<{ file: string; title: string }> = [];
    const walk = (suite: { specs?: Array<{ file?: string; title?: string }>; suites?: unknown[] }): void => {
      for (const spec of suite.specs ?? []) listed.push({ file: String(spec.file ?? ""), title: String(spec.title ?? "") });
      for (const child of (suite.suites ?? []) as Array<{ specs?: Array<{ file?: string; title?: string }>; suites?: unknown[] }>) walk(child);
    };
    const report = JSON.parse(stdout) as { suites?: Array<{ specs?: Array<{ file?: string; title?: string }>; suites?: unknown[] }> };
    for (const suite of report.suites ?? []) walk(suite);
    assertMainPassOrder(listed);
  });

  it("rejects a missing main pass (RA-7)", () => {
    const scenarioOnly: ListedSpec[] = SCENARIO_INVENTORY.filter(
      (candidate) => candidate.testFile === "e2e/scenarios.spec.ts",
    ).map((entry) => ({ file: "e2e/scenarios.spec.ts", title: entry.id }));
    expect(
      () => assertMainPassOrder(scenarioOnly),
      "RA-7: a scenario-only list must fail the order check",
    ).toThrow(/main pass must not be empty/);
    expect(
      () => assertMainPassOrder([...mainPassManifest(), ...scenarioOnly]),
      "RA-7: the base manifest with scenario specs appended must pass",
    ).not.toThrow();
  });
});
