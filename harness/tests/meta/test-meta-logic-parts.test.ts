import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const HARNESS = join(ROOT, "harness");
const SCRIPT = join(HARNESS, "test-meta-logic.sh");

function metaTestFiles(): string[] {
  return readdirSync(join(HARNESS, "tests/meta"), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".test.ts"))
    .map((entry) => `tests/meta/${entry.name}`)
    .filter((path) => !/^tests\/meta\/runtime-isolation.*\.ts$/.test(path))
    .filter((path) => path !== "tests/meta/run-executor-provenance.test.ts")
    .sort();
}

function partTotal(): number {
  const batch = readFileSync(join(HARNESS, "batch.sh"), "utf8");
  const match = batch.match(/\bSELFCHECK_LOGIC_PARTS="?(\d+)"?/);
  expect(match, "batch.sh must declare the number of logic self-check parts").not.toBeNull();
  return Number(match?.[1] ?? "0");
}

function listPart(selector: string): string[] {
  const result = spawnSync("bash", [SCRIPT, "--list-files", "--part", selector], {
    cwd: HARNESS,
    encoding: "utf8",
  });
  expect(result.status, `${selector}: ${result.stdout}\n${result.stderr}`).toBe(0);
  return result.stdout.split("\n").filter(Boolean).sort();
}

describe("test-meta-logic bounded parts", () => {
  it("covers every non-excluded meta test exactly once across the batch parts", () => {
    const script = readFileSync(SCRIPT, "utf8");
    expect(script, "test-meta-logic.sh must support --list-files for coverage checks").toContain("--list-files");
    const total = partTotal();
    expect(total, "the logic self-check must have at least two parts").toBeGreaterThanOrEqual(2);
    const parts = Array.from({ length: total }, (_, index) => listPart(`${index + 1}/${total}`));
    const expected = metaTestFiles();
    expect(parts.every((part) => part.length > 0), "no part may be empty").toBe(true);
    expect(parts.flat().sort(), "the parts must cover every non-excluded meta test file").toEqual(expected);
    expect(new Set(parts.flat()).size, "each meta test file must appear in one part only").toBe(expected.length);
  });

  it("rejects a malformed or out-of-range part instead of running the full suite", () => {
    const script = readFileSync(SCRIPT, "utf8");
    expect(script, "test-meta-logic.sh must support --list-files for coverage checks").toContain("--list-files");
    const total = partTotal();
    for (const selector of ["0/4", `${total + 1}/${total}`, "x/4", "1/0"]) {
      const result = spawnSync("bash", [SCRIPT, "--list-files", "--part", selector], {
        cwd: HARNESS,
        encoding: "utf8",
      });
      expect(result.status, `${selector}: ${result.stdout}\n${result.stderr}`).not.toBe(0);
      expect(result.stdout, `${selector} must not list test files`).toBe("");
    }
  });
});
