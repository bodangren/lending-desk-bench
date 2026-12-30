// The data gate and the pace gate of the nightly job.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const JOB = resolve(import.meta.dirname, "../cron-daily.sh");
const ROOT = mkdtempSync(join(tmpdir(), "daily-gates-"));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const RUN = "a-model-one-2026w52-r1";

function job(name: string, env: Record<string, string>) {
  const dir = join(ROOT, name);
  mkdirSync(join(dir, "runs"), { recursive: true });
  return spawnSync("bash", [JOB, "--dry-run"], {
    env: {
      PATH: process.env.PATH ?? "", HOME: dir, VITEST: "1",
      BENCH_DAILY_LOCK: join(dir, "lock"), BENCH_DAILY_DIR: join(dir, "days"),
      BENCH_RUNS_ROOT: join(dir, "runs"), ...env,
    },
    encoding: "utf8",
  });
}

describe("data gate", () => {
  it("skips before any call when a published run is missing here", () => {
    const board = join(ROOT, "board.json");
    writeFileSync(board, JSON.stringify({ models: [{ id: "model-one", repeats: { runs: [RUN] } }] }));
    const run = job("missing", { BENCH_DAILY_BOARD: board });
    expect(run.stdout).toContain("DAILY SKIP data: 1 of 1 published runs are not on this machine");
    expect(run.stdout).not.toContain("DAILY OPENCODE_HOME");
    expect(run.stdout).not.toContain("DAILY CATCHUP");
  });
});

// The pace program is read from the job, so the test runs the shipped text.
const source = readFileSync(JOB, "utf8");
const program = source.split('DAILY_PACE_RESERVE="${BENCH_DAILY_PACE_RESERVE:-2}" node -e \'')[1].split("\n')\"")[0];

function pace(usedPercent: number, reserve = "2") {
  // A window that started 15 days ago and ends 16 days from now is near 48 percent.
  const resetAt = Date.now() + 16 * 86_400_000;
  return spawnSync("node", ["-e", program], {
    input: JSON.stringify({ usage: { windows: { monthly: { usedPercent, resetAt } } } }),
    env: { PATH: process.env.PATH ?? "", DAILY_PACE_RESERVE: reserve },
    encoding: "utf8",
  }).stdout;
}

describe("pace gate", () => {
  it("passes under the even pace and stops inside the reserve", () => {
    expect(pace(30)).toBe("");
    expect(pace(47)).toContain("is over the even pace");
    expect(pace(47, "0")).toBe("");
    expect(pace(60)).toContain("is over the even pace");
  });
});
