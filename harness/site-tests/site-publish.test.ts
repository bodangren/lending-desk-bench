// site-design/publish.py against a scratch bare repository. The data step, the page build, and the page check are fakes.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FAKE_WORDS, feed, page, publicData, siteData } from "./fixtures/site-publish-data";

const SRC = resolve(import.meta.dirname, "../../site-design");
const BOX = mkdtempSync(join(tmpdir(), "site-publish-"));
const ORIGIN = join(BOX, "origin.git"), REPO = join(BOX, "repo");
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();
const tip = () => git(ORIGIN, "rev-parse", "main");
const at = (path: string) => git(ORIGIN, "show", `main:${path}`);
const today = new Date().toLocaleDateString("sv");

const BUILD = `
import json, os
d = json.load(open(os.environ['FAKE_DATA']))
out = os.environ['SITE_OUT']
for name, key in (('index.html', 'page'), ('subscriptions.html', 'page'), ('feed.xml', 'feed'), ('site-data.json', 'json')):
    open(os.path.join(out, name), 'w').write(d[key])
open(os.path.join(out, 'notes.html'), 'w').write(d['page'])   # not a site file: it must not reach docs/
if os.environ.get('FAKE_LEFT_OUT'):
    print('left out models: ' + os.environ['FAKE_LEFT_OUT'])
`;

function publish(data: any, args: string[] = ["--push"], env: Record<string, string> = {}) {
  const fake = join(BOX, "data.json");
  writeFileSync(fake, JSON.stringify({ page: page(data), feed: feed(), json: JSON.stringify(publicData(data)) }));
  const r = spawnSync("python3", [join(REPO, "site-design/publish.py"), ...args], {
    encoding: "utf8",
    env: {
      ...process.env, FAKE_DATA: fake, SITE_PRIVATE_WORDS: join(BOX, "words.txt"), SITE_ENV_FILE: join(BOX, "no-env"),
      SITE_LOG: join(BOX, "log"), SITE_LOCK: join(BOX, "lock"), ...env,
    },
  });
  expect(r.stdout.trim().split("\n")).toHaveLength(1);
  return { code: r.status, out: r.stdout };
}

beforeAll(() => {
  git(BOX, "init", "-q", "--bare", "-b", "main", ORIGIN);
  git(BOX, "clone", "-q", ORIGIN, REPO);
  git(REPO, "config", "user.email", "test@example.invalid");
  git(REPO, "config", "user.name", "Test");
  git(REPO, "checkout", "-q", "-b", "main");
  mkdirSync(join(REPO, "site-design/tools"), { recursive: true });
  mkdirSync(join(REPO, "docs/assets/data"), { recursive: true });
  for (const f of ["publish.py", "guard.py", "guard_schema.py", "plans.json"]) copyFileSync(join(SRC, f), join(REPO, "site-design", f));
  writeFileSync(join(REPO, "site-design/data.py"), "import os, sys\nsys.exit(os.environ.get('FAKE_DATA_FAULT'))\n");
  writeFileSync(join(REPO, "site-design/build.py"), BUILD);
  writeFileSync(join(REPO, "site-design/tools/check.cjs"), "console.log('faults', process.env.FAKE_CHECK_FAULTS || 0)\n");
  writeFileSync(join(REPO, "docs/index.html"), "<p>old page</p>\n");
  writeFileSync(join(REPO, "docs/assets/data/evidence.json"), '{"keep":1}\n');
  git(REPO, "add", "-A");
  git(REPO, "commit", "-q", "-m", "start");
  git(REPO, "push", "-q", "origin", "main");
  git(REPO, "checkout", "-q", "-b", "work");
  writeFileSync(join(BOX, "words.txt"), FAKE_WORDS);
});
afterAll(() => rmSync(BOX, { recursive: true, force: true }));

describe("publish", () => {
  it("--dry-run and a run without --push leave origin as it is", () => {
    const before = tip();
    expect(publish(siteData(today), ["--dry-run"]).out).toContain("dry run: a number changed");
    expect(publish(siteData(today), []).out).toContain("not pushed");
    expect(tip()).toBe(before);
  });

  it("publishes the site files only, and does not touch the checkout", () => {
    const head = git(REPO, "rev-parse", "HEAD");
    const r = publish(siteData(today));
    expect(r.out).toContain("publish: published");
    expect(r.code).toBe(0);
    expect(git(ORIGIN, "diff", "--name-only", "main~1", "main").split("\n").sort()).toEqual(
      ["docs/feed.xml", "docs/index.html", "docs/site-data.json", "docs/subscriptions.html"]);
    expect(at("docs/assets/data/evidence.json")).toBe('{"keep":1}');
    expect(git(REPO, "rev-parse", "HEAD")).toBe(head);
    expect(git(REPO, "branch", "--show-current")).toBe("work");
    expect(git(REPO, "status", "--porcelain")).toBe("");
    expect(git(REPO, "worktree", "list").split("\n")).toHaveLength(1);
  });

  it("does not publish when only date stamps changed", () => {
    const before = tip(), d = siteData(today);
    d.plans[0].priceDate = d.plans[0].budgetDate = d.mult.date = today;
    d.window.from = "2020-01-01";
    const r = publish(d);
    expect(r.out).toContain("no change");
    expect(r.code).toBe(0);
    expect(tip()).toBe(before);
  });

  it("publishes a changed number", () => {
    const before = tip(), d = siteData(today);
    d.models[0].dims.building.s = 1560;
    expect(publish(d).out).toContain("publish: published");
    expect(git(ORIGIN, "rev-parse", "main~1")).toBe(before);
    expect(at("docs/site-data.json")).toContain('"Test Model A, building":1560');
  });

  it.each([
    ["the guard", { note: "zz-fake-project" }, {}, /FAILED: guard: \d+ fault lines/],
    ["the page check", {}, { FAKE_CHECK_FAULTS: "2" }, /FAILED: page check/],
    ["the data step", {}, { FAKE_DATA_FAULT: "the stored ratings do not match" }, /FAILED: data: exit 1/],
    ["a missing word list", {}, { SITE_PRIVATE_WORDS: "/nonexistent" }, /FAILED: guard/],
  ])("keeps the last good pages when %s fails", (_, plan, env, fault) => {
    const before = tip(), d = siteData(today);
    d.models[0].dims.building.s = 1599;
    Object.assign(d.plans[0], plan);
    const r = publish(d, ["--push"], env as Record<string, string>);
    expect(r.out).toMatch(fault);
    expect(r.code).toBe(1);
    expect(tip()).toBe(before);
    expect(git(REPO, "worktree", "list").split("\n")).toHaveLength(1);
    expect(existsSync(join(BOX, "log"))).toBe(true);
    expect(readFileSync(join(BOX, "log"), "utf8")).toContain("FAILED");
  });

  it("does not run while another job holds the lock", async () => {
    const before = tip();
    const holder = spawn("flock", ["-x", join(BOX, "lock"), "sh", "-c", "echo held; sleep 60"], { detached: true });
    try {
      await new Promise((done) => holder.stdout.once("data", done));
      const d = siteData(today);
      d.models[0].dims.building.s = 1598;
      const r = publish(d);
      expect(r.out).toContain("FAILED: lock");
      expect(tip()).toBe(before);
    } finally {
      process.kill(-holder.pid!);
    }
  });

  function notifyScript(name: string, sink: string, exitCode = 0) {
    const path = join(BOX, name);
    const write = exitCode ? "" : `printf '%s\\n' "$1" >> ${JSON.stringify(sink)}\n`;
    writeFileSync(path, `#!/usr/bin/env bash\n${write}exit ${exitCode}\n`, { mode: 0o755 });
    return path;
  }
  const sinkLines = (sink: string) => existsSync(sink) ? readFileSync(sink, "utf8").split(/\r?\n/).filter(Boolean) : [];

  it("names left-out models in the build log and sends nothing on a dry run", () => {
    const d = siteData(today);
    d.models[0].dims.building.s = 1601;
    const sink = join(BOX, "notify-dry.txt"), log = join(BOX, "log-dry");
    const r = publish(d, ["--dry-run"], {
      FAKE_LEFT_OUT: "invented-contributor-free", SITE_LOG: log,
      BENCH_DAILY_NOTIFY_CMD: notifyScript("notify-dry.sh", sink),
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain("dry run: a number changed");
    expect(readFileSync(log, "utf8")).toContain("left out models: invented-contributor-free");
    expect(existsSync(sink)).toBe(false);
    expect(existsSync(log + ".left-out")).toBe(false);
  });

  it("sends one notice naming left-out models and does not repeat the same set", () => {
    const d = siteData(today);
    d.models[0].dims.building.s = 1602;
    const sink = join(BOX, "notify-sink.txt"), log = join(BOX, "log-notify");
    const env = {
      FAKE_LEFT_OUT: "invented-z-free,invented-a-free", SITE_LOG: log,
      BENCH_DAILY_NOTIFY_CMD: notifyScript("notify-ok.sh", sink),
    };
    expect(publish(d, ["--push"], env).code).toBe(0);
    expect(sinkLines(sink)).toEqual([
      `what-a-task-costs LEFT_OUT ${today} models=invented-a-free,invented-z-free`,
    ]);
    expect(publish(d, ["--push"], env).code).toBe(0);
    expect(sinkLines(sink)).toHaveLength(1);
  });

  it("keeps publishing when the notice fails and retries the same set", () => {
    const d = siteData(today);
    d.models[0].dims.building.s = 1603;
    const sink = join(BOX, "notify-fail-sink.txt"), log = join(BOX, "log-notify-fail");
    const fail = notifyScript("notify-bad.sh", sink, 3), good = notifyScript("notify-good.sh", sink);
    const base = { FAKE_LEFT_OUT: "invented-contributor-free", SITE_LOG: log };
    const bad = publish(d, ["--push"], { ...base, BENCH_DAILY_NOTIFY_CMD: fail });
    expect(bad.code).toBe(0);
    expect(bad.out).toContain("publish: published");
    expect(readFileSync(log, "utf8")).toContain("notice failed: the notice command exited 3");
    expect(existsSync(log + ".left-out")).toBe(false);
    const retry = publish(d, ["--push"], { ...base, BENCH_DAILY_NOTIFY_CMD: good });
    expect(retry.code).toBe(0);
    expect(sinkLines(sink)).toEqual([
      `what-a-task-costs LEFT_OUT ${today} models=invented-contributor-free`,
    ]);
  });

  it("skips the notice under a test without the seam", () => {
    const d = siteData(today);
    d.models[0].dims.building.s = 1604;
    const log = join(BOX, "log-notify-test");
    const r = publish(d, ["--push"], {
      FAKE_LEFT_OUT: "invented-contributor-free", SITE_LOG: log, VITEST: "1",
      BENCH_DAILY_NOTIFY_CMD: "", BENCH_DAILY_NOTIFY_LIVE: "",
    });
    expect(r.code).toBe(0);
    expect(readFileSync(log, "utf8")).toContain("notice skipped: test");
    expect(existsSync(log + ".left-out")).toBe(false);
  });

  it("skips the notice from an agent shell without the seam", () => {
    const d = siteData(today);
    d.models[0].dims.building.s = 1605;
    const cgroup = join(BOX, "cgroup-agent"), log = join(BOX, "log-notify-agent");
    writeFileSync(cgroup, "0::/user.slice/user-1000.slice/user@1000.service/app.slice/agent.service\n");
    const r = publish(d, ["--push"], {
      FAKE_LEFT_OUT: "invented-contributor-free", SITE_LOG: log, VITEST: "",
      BENCH_DAILY_NOTIFY_CMD: "", BENCH_DAILY_NOTIFY_LIVE: "", BENCH_DAILY_CGROUP_FILE: cgroup,
    });
    expect(r.code).toBe(0);
    expect(readFileSync(log, "utf8")).toContain("notice skipped: not the timer unit");
    expect(existsSync(log + ".left-out")).toBe(false);
  });

  it("attempts the notice from what-a-task-costs.service and ignores a send failure", () => {
    const d = siteData(today);
    d.models[0].dims.building.s = 1606;
    const cgroup = join(BOX, "cgroup-service"), log = join(BOX, "log-notify-service");
    writeFileSync(cgroup, "0::/system.slice/what-a-task-costs.service\n");
    const r = publish(d, ["--push"], {
      FAKE_LEFT_OUT: "invented-contributor-free", SITE_LOG: log, VITEST: "",
      BENCH_DAILY_NOTIFY_CMD: "", BENCH_DAILY_NOTIFY_LIVE: "", BENCH_DAILY_CGROUP_FILE: cgroup,
      BENCH_DAILY_PM_CONFIG: join(BOX, "no-pm.json"),
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain("publish: published");
    expect(readFileSync(log, "utf8")).toContain("notice failed: no PM config file");
    expect(existsSync(log + ".left-out")).toBe(false);
  });
});
