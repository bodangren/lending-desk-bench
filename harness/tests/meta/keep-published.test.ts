import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "published-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const runs = join(dir, "runs");
const data = join(dir, "docs/assets/data");
const old = join(dir, "old");
const harness = join(dir, "harness");
for (const path of [runs, data, old, join(harness, "tests")]) mkdirSync(path, { recursive: true });
for (const name of ["export-site-data.py", "keep_published.py", "tests/criteria.ts", "go-pricing.json"])
  copyFileSync(name, join(harness, name));

it("isolates partial repeats, preserves bytes and rejects a changed kept row", () => {
  const ids = [1, 2, 3].map(i => `bf-a-demo-2026w52-r${i}`);
  for (const i of [0, 2]) {
    const artifacts = join(runs, ids[i], "artifacts");
    mkdirSync(artifacts, { recursive: true });
    writeFileSync(join(artifacts, "score.json"), JSON.stringify({ valid: true, track: "bugfix", total: 10 + i }));
  }
  const row = { slug: "demo", arm: "a", repeats: { runs: ids.slice(0, 2) } };
  for (const target of [old, data]) writeFileSync(join(target, "bugfix.json"), JSON.stringify({ models: [row] }));
  const run = () => spawnSync("python3", [join(harness, "export-site-data.py")], {
    encoding: "utf8", env: { PATH: process.env.PATH },
  });
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  const file = join(data, "bugfix.json");
  const bytes = readFileSync(file, "utf8");
  expect(JSON.parse(bytes).models).toEqual([row, expect.objectContaining({
    machine: "server 2", total: 12, trend: expect.objectContaining({ medians: [12] }),
  })]);
  expect(run().status).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(bytes);
  const check = () => spawnSync("python3", ["check-kept.py", old, data, "--runs", runs], { encoding: "utf8" });
  expect(check().status).toBe(0);
  writeFileSync(file, JSON.stringify({ models: [{ ...row, total: 0 }] }));
  expect(check().stderr).toContain("bugfix.json");
});

it("uses both arms to protect a benchmark row and keeps the published summaries", () => {
  const published = {
    id: "demo", no_skills: { repeats: { runs: ["a-demo-2026w52-r1"] } },
    skills: { repeats: { runs: ["b-demo-2026w52-r1"] } },
  };
  const file = join(data, "benchmark.json");
  writeFileSync(file, JSON.stringify({
    models: [published], benchmark: { skills_delta: 6 }, pricing: { source: "previous" },
    reference: { run_id: "missing" }, domain_trust: { models: [{ id: "demo", runs: { run_ids: ["missing"] } }] },
  }));
  writeFileSync(join(harness, "go-pricing.json"), JSON.stringify({
    models: { demo: { name: "Demo", high_usage: true, batch: true } },
  }));
  for (const i of [1, 2]) {
    const artifacts = join(runs, `a-demo-2026w52-r${i}`, "artifacts");
    mkdirSync(artifacts, { recursive: true });
    writeFileSync(join(artifacts, "score.json"), JSON.stringify({ valid: true, total: i, axes: { quality: 1 } }));
    writeFileSync(join(artifacts, "results.json"), "{}");
  }
  execFileSync("python3", [join(harness, "export-site-data.py")], { env: { ...process.env, BENCH_MACHINE: "local" } });
  const doc = JSON.parse(readFileSync(file, "utf8"));
  expect(doc.models).toEqual([published, expect.objectContaining({
    machine: "local", trend: expect.objectContaining({ medians: [2] }),
  })]);
  expect(doc.benchmark.skills_delta).toBe(6);
  expect(doc.pricing).toEqual({ source: "previous" });
  expect(doc.reference).toEqual({ run_id: "missing" });
  expect(doc.domain_trust.models).toHaveLength(1);
});

it("keeps batch and wider real work rows and excludes conflicts", () => {
  const result = spawnSync("python3", ["-c", `
from keep_published import merge_evidence
from pathlib import Path
batch = dict(area='batch', effort='high', runs=[dict(run_id='missing')])
work = dict(area='real_work', window={'from':'2026-01-01'}, decided=22)
new = dict(area='batch', effort='low', runs=[dict(run_id='new')])
rows = merge_evidence([batch,work],[dict(batch,effort='default'),dict(batch,runs=[]),dict(work,decided=21),new],Path('runs'))
assert rows == [batch,work,new]
wide = dict(work, decided=23)
assert merge_evidence([work],[wide],Path('runs')) == [wide]
`], { cwd: dir, env: { ...process.env, PYTHONPATH: process.cwd() }, encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toContain("3");
});

it("compares the candidate to the committed base and refuses a missing checker", () => {
  const repo = join(dir, "repo");
  const file = join(repo, "docs/assets/data/model-guide.json");
  mkdirSync(join(repo, "docs/assets/data"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo });
  git("init", "-q");
  writeFileSync(file, JSON.stringify({ rows: [{ kind: "review" }] }));
  git("add", "docs");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
  const source = readFileSync("cron-daily.sh", "utf8");
  const program = source.slice(source.indexOf("publication_keep()"), source.indexOf("publication_prepare()"));
  const check = (h = process.cwd()) => spawnSync("bash", ["-c", program + "\npublication_keep"], {
    cwd: repo, encoding: "utf8",
    env: { PATH: process.env.PATH, VITEST: "1", H: h, PUBLISH_BASE: "HEAD", PUB_WT: repo, RUNS_ROOT: runs, PUBLISH_SCAN: dir },
  });
  expect(check().status).toBe(0);
  expect(check(repo).status).not.toBe(0);
  writeFileSync(file, JSON.stringify({ rows: [{ kind: "other" }] }));
  const result = check();
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("review");
  const retry = source.slice(source.indexOf("\npublication_prepare\nPREP_RC="), source.indexOf("# The push is a fast-forward"));
  const run = (restore: boolean) => spawnSync("bash", ["-c", `${program}
INGEST_PUBLISH=1
BENCH_PATHS=(docs/assets/data/benchmark.json)
daily_fail() { echo "$1"; }
publication_prepare() {
  if [ "$INGEST_PUBLISH" = 0 ] && [ "$RESTORE" = yes ]; then
    git show HEAD:docs/assets/data/model-guide.json > docs/assets/data/model-guide.json
  fi
  publication_keep || return 4
}
${retry}
`], {
    cwd: repo, encoding: "utf8",
    env: { PATH: process.env.PATH, VITEST: "1", H: process.cwd(), PUBLISH_BASE: "HEAD", PUB_WT: repo,
      RUNS_ROOT: runs, PUBLISH_SCAN: dir, RESTORE: restore ? "yes" : "no" },
  });
  expect(run(false).status).toBe(1);
  const restored = run(true);
  expect(restored.status, restored.stderr).toBe(0);
  expect(restored.stdout).toContain("DAILY INGEST SKIPPED");
});
