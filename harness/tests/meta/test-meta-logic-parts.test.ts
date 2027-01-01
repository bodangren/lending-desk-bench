import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const HARNESS = join(ROOT, "harness");
const SCRIPT = join(HARNESS, "test-meta-logic.sh");

function metaTestFiles(dir = join(HARNESS, "tests/meta"), prefix = "tests/meta"): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) return metaTestFiles(join(dir, entry.name), path);
      return entry.isFile() && /\.(test|spec)\.[cm]?[jt]sx?$/.test(entry.name) ? [path] : [];
    })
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

  it("validates a fresh private JSON report from the same run and keeps the default reporter", () => {
    const script = readFileSync(SCRIPT, "utf8");
    expect(script, "the logic self-check must render the default reporter").toContain("--reporter=default");
    expect(script, "the logic self-check must render the JSON reporter").toContain("--reporter=json");
    expect(script, "the JSON report must use a private path from the same run").toMatch(/--outputFile\.json="\$report_file"/);
    expect(script, "the JSON report path must live inside the private scratch tree").toContain('report_file="$scratch/vitest-report.json"');
    expect(script, "the script must remove any prior report before the run").toContain('rm -f -- "$report_file"');
    expect(script, "the script must not read a shared or stale results.json").not.toContain("${RESULT_FILE:-results.json}");
    expect(script, "the coverage check must read the private report").toContain('"$expected_report" "$report_file"');
  });

  it("scrubs outer batch and heavy-run job variables but keeps BENCH_TRACK for direct tracks", () => {
    const script = readFileSync(SCRIPT, "utf8");
    const start = script.indexOf("scrub_outer_job_env() {");
    const end = script.indexOf("\n}\nscrub_outer_job_env", start);
    expect(start, "test-meta-logic.sh must define scrub_outer_job_env").toBeGreaterThan(-1);
    expect(end, "test-meta-logic.sh must close scrub_outer_job_env").toBeGreaterThan(start);
    const scrub = script.slice(start, end);
    expect(scrub, "test-meta-logic.sh must scrub the inherited outer job variables").toContain("unset");
    expect(scrub, "test-meta-logic.sh must inspect the exported environment").toContain("compgen -e");
    for (const name of [
      "BENCH_HEAVY",
      "BENCH_MEM_FLOOR_MB",
      "BENCH_SELFCHECK",
      "BENCH_SELFCHECK_MARKER",
      "BENCH_WAIT_FOR_IDLE",
      "BENCH_OPENCODE_HOME",
      "BENCH_MODEL_API_BASE",
      "BENCH_DAILY_*",
      "HEAVY_*",
    ]) {
      expect(scrub, `test-meta-logic.sh must scrub ${name} from the isolated suite`).toContain(name);
    }
    expect(scrub, "test-meta-logic.sh must keep BENCH_TRACK so a direct change gate stays meaningful").not.toContain("BENCH_TRACK");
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
