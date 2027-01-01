import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";

const HARNESS = resolve(import.meta.dirname, "../..");
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe("plan routes in batch and exporters", () => {
  it("batch dry-run accepts an opencode route with its plan and still rejects another provider route", () => {
    const env = {
      ...process.env,
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: tmpdir(),
      TSX_DISABLE_CACHE: "1",
    };
    const ok = spawnSync("bash", [
      join(HARNESS, "batch.sh"), "--dry-run",
      "--model", "opencode/mimo-v2.6-flash-free",
      "--plan", "opencode-free-mimo",
    ], { cwd: HARNESS, env, encoding: "utf8", timeout: 120_000 });
    expect(ok.status, `${ok.stdout}\n${ok.stderr}`).toBe(0);
    expect(ok.stdout).toContain("DRY-RUN START");
    expect(ok.stdout).toContain("opencode/mimo-v2.6-flash-free");
    expect(ok.stdout).toContain("-mimo-v2-6-flash-free-opencode-free-mimo-");

    const bad = spawnSync("bash", [
      join(HARNESS, "batch.sh"), "--dry-run",
      "--model", "volcengine-agent-plan/glm-5.4",
    ], { cwd: HARNESS, env, encoding: "utf8", timeout: 120_000 });
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain("--model must match");
  }, 150_000);

  it("batch dry-run accepts the planned provider routes and rejects MiniMax M3 and Claude before the reset", () => {
    const env = {
      ...process.env,
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: tmpdir(),
      TSX_DISABLE_CACHE: "1",
    };
    for (const [route, plan] of [
      ["minimax-cn-coding-plan/MiniMax-M3.1-Flash", "minimax-cn-coding-plan"],
      ["openkodo/muse-ember-1.1", "openkodo"],
      ["kimi-code-plan-cn/k3.2-flash", "kimi-for-coding"],
      ["openai/gpt-6.2-sol", "codex"],
    ]) {
      const ok = spawnSync("bash", [
        join(HARNESS, "batch.sh"), "--dry-run",
        "--model", route,
        "--plan", plan,
      ], { cwd: HARNESS, env, encoding: "utf8", timeout: 120_000 });
      expect(ok.status, `${route}\n${ok.stdout}\n${ok.stderr}`).toBe(0);
      expect(ok.stdout).toContain("DRY-RUN START");
      expect(ok.stdout).toContain(route);
      expect(ok.stdout).toContain(plan);
    }
    for (const route of [
      "minimax-cn-coding-plan/MiniMax-M3",
      "minimax-cn-coding-plan/minimax_m3",
      "claude-agent/sonnet",
    ]) {
      const bad = spawnSync("bash", [
        join(HARNESS, "batch.sh"), "--dry-run",
        "--model", route,
      ], { cwd: HARNESS, env, encoding: "utf8", timeout: 120_000 });
      expect(bad.status, `${route}\n${bad.stdout}\n${bad.stderr}`).toBe(2);
    }
    const future = spawnSync("bash", [
      join(HARNESS, "batch.sh"), "--dry-run",
      "--model", "claude-agent/sonnet",
    ], {
      cwd: HARNESS,
      env: { ...env, BENCH_CLAUDE_CHECK_NOW: "2027-01-05T15:00:00+07:00" },
      encoding: "utf8",
      timeout: 120_000,
    });
    expect(future.status, `${future.stdout}\n${future.stderr}`).toBe(0);
  }, 150_000);

  it("the evidence exporter names the plan on a plan row and leaves Go row keys unchanged", () => {
    const root = mkdtempSync(join(tmpdir(), "plan-evidence-"));
    roots.push(root);
    const repo = join(root, "repo");
    const harness = join(repo, "harness");
    const runs = join(repo, "runs");
    for (const dir of [harness, runs, join(repo, "docs/assets/data"), join(repo, "reports")]) mkdirSync(dir, { recursive: true });
    for (const name of ["export-evidence.py", "keep_published.py", "go-pricing.json"]) copyFileSync(join(HARNESS, name), join(harness, name));
    writeFileSync(join(harness, "go-pricing.json"), JSON.stringify({
      models: { "hy4-flash-free": { name: "Hy Free", high_usage: true, batch: true } },
    }));
    for (const name of ["tracks.json", "review.json", "real-work.json"])
      writeFileSync(join(repo, "docs/assets/data", name), JSON.stringify({ models: [], tracks: {}, rows: [], routes: [], passes: [], producer: [], checker: [] }) + "\n");
    writeFileSync(join(repo, "routes.json"), JSON.stringify({ allowedRoutes: [] }) + "\n");
    writeFileSync(join(repo, "docs/assets/data/benchmark.json"), JSON.stringify({
      schema: 1,
      generated_at: "2027-01-01T01:00:00Z",
      benchmark: { name: "What a Task Costs" },
      models: [
        {
          id: "opencode-free-mimo/mimo-v2.6-flash-free",
          name: "Mimo Free", provider_model: "opencode/mimo-v2.6-flash-free",
          plan: "opencode-free-mimo",
          score: { total: 90, completion: 1, adversarial: 1, quality: 1 },
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
          repeats: { median: 90, worst: 90, runs: ["a-mimo-v2-6-flash-free-opencode-free-mimo-2027w01-r1"] },
          sources: { regrade: "runs/a-mimo-v2-6-flash-free-opencode-free-mimo-2027w01-r1", agent: "runs/a-mimo-v2-6-flash-free-opencode-free-mimo-2027w01-r1" },
          fixture_revision: 2,
        },
        {
          id: "hy4-flash-free", name: "Hy Free", provider_model: "opencode-go/hy4-flash-free",
          score: { total: 88, completion: 1, adversarial: 1, quality: 1 },
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
          repeats: { median: 88, worst: 88, runs: ["a-hy4-flash-free-2027w01-r1"] },
          sources: { regrade: "runs/a-hy4-flash-free-2027w01-r1", agent: "runs/a-hy4-flash-free-2027w01-r1" },
          fixture_revision: 2,
        },
      ],
    }) + "\n");
    spawnSync("git", ["init", "-q", "-b", "main", repo], { encoding: "utf8" });
    spawnSync("git", ["config", "user.email", "plan@example.invalid"], { cwd: repo });
    spawnSync("git", ["config", "user.name", "Plan Test"], { cwd: repo });
    spawnSync("git", ["add", "docs", "harness"], { cwd: repo });
    spawnSync("git", ["commit", "-q", "-m", "initial"], { cwd: repo });
    const result = spawnSync("python3", [
      join(harness, "export-evidence.py"),
      "--out", join(repo, "docs/assets/data/evidence.json"),
      "--benchmark", "docs/assets/data/benchmark.json",
      "--tracks", "docs/assets/data/tracks.json",
      "--review", "docs/assets/data/review.json",
      "--real-work", "docs/assets/data/real-work.json",
      "--routes", "routes.json",
      "--runs-dir", "runs",
      "--job-output", "docs/assets/data/benchmark.json",
    ], { cwd: repo, encoding: "utf8", env: { PATH: process.env.PATH, TZ: "UTC", HOME: root }, timeout: 120_000 });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    const doc = JSON.parse(readFileSync(join(repo, "docs/assets/data/evidence.json"), "utf8")) as {
      rows: Array<{ area: string; model: { key: string; canonical_id: string | null }; routes: string[] }>;
    };
    const batch = doc.rows.filter((row) => row.area === "batch");
    const planRow = batch.find((row) => row.routes.includes("opencode/mimo-v2.6-flash-free"));
    const goRow = batch.find((row) => row.routes.includes("opencode-go/hy4-flash-free"));
    expect(planRow, JSON.stringify(batch.map((row) => [row.model.key, row.routes]))).toBeTruthy();
    expect(planRow?.model.key).toBe("opencode-free-mimo/mimo-v2.6-flash-free");
    expect(goRow?.model.key).toBe("hy4-flash-free");
  }, 150_000);

  it("site export keeps a published Go row and adds a plan-named row for the same model on another plan", () => {
    const root = mkdtempSync(join(tmpdir(), "plan-rows-"));
    roots.push(root);
    const runs = join(root, "runs");
    const data = join(root, "docs/assets/data");
    const old = join(root, "old");
    const harness = join(root, "harness");
    for (const path of [runs, data, old, join(harness, "tests")]) mkdirSync(path, { recursive: true });
    for (const name of ["export-site-data.py", "keep_published.py", "check-kept.py", "tests/criteria.ts", "go-pricing.json"])
      copyFileSync(join(HARNESS, name), join(harness, name));
    writeFileSync(join(harness, "go-pricing.json"), JSON.stringify({
      models: {
        "hy4-flash-free": { name: "Hy Free", high_usage: true, batch: true, requests_unlimited: true },
      },
    }));

    const oldRow = {
      id: "hy4-flash-free", name: "Hy Free", provider_model: "opencode-go/hy4-flash-free",
      no_skills: { id: "hy4-flash-free", repeats: { runs: ["a-hy4-flash-free-2026w52-r1"] } },
      skills: { id: "hy4-flash-free-skills", repeats: { runs: ["b-hy4-flash-free-2026w52-r1"] } },
    };
    const previous = { models: [oldRow], benchmark: {}, pricing: { source: "previous" } };
    for (const target of [old, data]) writeFileSync(join(target, "benchmark.json"), JSON.stringify(previous));

    function writeRun(id: string, route: string, total: number, arm: string) {
      const artifacts = join(runs, id, "artifacts");
      mkdirSync(artifacts, { recursive: true });
      writeFileSync(join(artifacts, "provenance.json"), JSON.stringify({
        executor: { kind: "opencode" }, model: route, arm, track: "build",
      }));
      writeFileSync(join(artifacts, "results.json"), "{}\n");
      writeFileSync(join(artifacts, "score.json"), JSON.stringify({
        schema: 2, valid: true, trusted: true, publishable: true, rankable: true,
        total, track: "build", model: route, arm, fixture_revision: 2,
        axes: { completion: 1, adversarial: 1, adherence: 1, quality: 1 },
      }));
    }
    // Another plan's run with the Go model slug must not fill the Go row.
    writeRun("a-hy4-flash-free-2027w01-r1", "opencode/hy4-flash-free", 40, "a");
    writeRun("b-hy4-flash-free-2027w01-r1", "opencode/hy4-flash-free", 42, "b");
    // The same model on a free plan is its own row with the plan named.
    writeRun("a-mimo-v2-6-flash-free-opencode-free-mimo-2027w01-r1", "opencode/mimo-v2.6-flash-free", 80, "a");
    writeRun("b-mimo-v2-6-flash-free-opencode-free-mimo-2027w01-r1", "opencode/mimo-v2.6-flash-free", 82, "b");

    const result = spawnSync("python3", [join(harness, "export-site-data.py")], {
      encoding: "utf8", env: { PATH: process.env.PATH, BENCH_MACHINE: "local" },
    });
    expect(result.status, result.stderr).toBe(0);
    const doc = JSON.parse(readFileSync(join(data, "benchmark.json"), "utf8")) as { models: Array<Record<string, unknown>> };
    expect(doc.models[0]).toEqual(oldRow);
    const planRow = doc.models.find((row) => row.id === "opencode-free-mimo/mimo-v2.6-flash-free");
    expect(planRow, JSON.stringify(doc.models.map((row) => row.id))).toBeTruthy();
    expect(planRow).toMatchObject({
      id: "opencode-free-mimo/mimo-v2.6-flash-free",
      provider_model: "opencode/mimo-v2.6-flash-free",
      plan: "opencode-free-mimo",
    });
    expect((planRow?.no_skills as Record<string, unknown>)?.provider_model).toBe("opencode/mimo-v2.6-flash-free");
    expect(doc.models.some((row) => row.id === "hy4-flash-free" && row.rank_score === 40)).toBe(false);
    const check = spawnSync("python3", [join(harness, "check-kept.py"), old, data, "--runs", runs], {
      encoding: "utf8", env: { PATH: process.env.PATH, PYTHONPATH: harness },
    });
    expect(check.status, check.stderr).toBe(0);
  }, 150_000);
});
