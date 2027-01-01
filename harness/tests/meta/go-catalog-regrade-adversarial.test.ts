import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { GoSnapshotError, loadRunSnapshot } from "../../go-catalog";
import { GO_CATALOG_URL, recostUsage } from "../../go-cost";
import { RUN_CATALOG_BODY } from "./go-catalog-fixtures";

const H = resolve(import.meta.dirname, "../..");
const DATE = "2026-12-04T10:00:00.000Z";
const NAME = "go-catalog-2026-12-04.json";
const MODEL = "deepseek-v4.1-flash";

function envelope(raw = RUN_CATALOG_BODY, date = DATE): string {
  return JSON.stringify({
    url: GO_CATALOG_URL, fetched_at: date,
    sha256: createHash("sha256").update(raw, "utf8").digest("hex"), raw_body: raw,
  });
}

function removeTree(path: string): void {
  const info = lstatSync(path);
  if (info.isDirectory()) {
    chmodSync(path, 0o700);
    for (const name of readdirSync(path)) removeTree(join(path, name));
  }
  rmSync(path, { force: true, recursive: true });
}

// Include modes, nested bytes and link targets. Do not follow links.
function state(path: string): unknown {
  const info = lstatSync(path);
  const mode = info.mode & 0o777;
  if (info.isSymbolicLink()) return { mode, link: readlinkSync(path) };
  if (info.isDirectory()) return { mode, entries: readdirSync(path).sort().map(n => [n, state(join(path, n))]) };
  let bytes: Buffer | null = null;
  try { bytes = readFileSync(path); } catch { /* unreadable file */ }
  return { mode, bytes };
}

function stageRegrade(root: string) {
  const harness = join(root, "harness");
  const bin = join(harness, "node_modules", ".bin");
  const run = join(root, "runs", "meta-regrade");
  const artifacts = join(run, "artifacts");
  mkdirSync(bin, { recursive: true });
  mkdirSync(artifacts, { recursive: true });
  mkdirSync(join(run, "candidate"), { recursive: true });
  copyFileSync(join(H, "regrade-run.sh"), join(harness, "regrade-run.sh"));
  writeFileSync(join(harness, "env.sh"), "");
  writeFileSync(join(bin, "tsx"), `#!${process.execPath}
if (process.argv[2].endsWith("candidate-contract.ts") && !process.argv.includes("--graft")) {
  process.stdout.write(JSON.stringify({candidate_sha256:"a".repeat(64)}));
}
`, { mode: 0o755 });
  // Stub grading, not snapshot validation. Invoke the real loader after
  // recording the candidate names and before replacing the prior score.
  writeFileSync(join(harness, "grade.sh"), `#!/bin/bash
exec "${join(H, "node_modules", ".bin", "tsx")}" "${join(root, "grade-loader.mts")}" "$1"
`, { mode: 0o755 });
  writeFileSync(join(root, "grade-loader.mts"), `
import {GoSnapshotError,loadRunSnapshot} from ${JSON.stringify(join(H, "go-catalog.ts"))};
import {recostUsage} from ${JSON.stringify(join(H, "go-cost.ts"))};
import {join} from "node:path";
import {readFileSync, readdirSync, writeFileSync} from "node:fs";
async function main() {
  const root = ${JSON.stringify(root)};
  const out = join(root, "runs", process.argv[2], "artifacts");
  writeFileSync(join(root, "saw.json"), JSON.stringify(readdirSync(out).sort()));
  const forced = Number(readFileSync(join(root, "forced"), "utf8"));
  if (forced) return forced;
  try {
    const snapshot = await loadRunSnapshot(out);
    if (!snapshot) throw Error("fixture lost its snapshot");
    const go = recostUsage({input:100000}, ${JSON.stringify(MODEL)}, snapshot);
    writeFileSync(join(out,"score.json"),JSON.stringify({total:1,valid:true,go}));
    return 0;
  } catch (e) {
    if (!(e instanceof GoSnapshotError)) throw e;
    console.error(String(e));
    return 4;
  }
}
main().then(code => {process.exitCode=code});
`);
  const prior = { model: `opencode-go/${MODEL}`, arm: "b", go: { usd: 9, pricing_sha256: "old" } };
  writeFileSync(join(artifacts, "score.json"), JSON.stringify(prior));
  writeFileSync(join(artifacts, "provenance.json"), JSON.stringify({ model: prior.model, arm: "b", executor: { kind: "opencode" } }));
  writeFileSync(join(artifacts, "candidate-contract.json"), '{"valid":true}');
  for (const name of ["execution-identity.json", "executor-cohort.json"]) writeFileSync(join(artifacts, name), "{}");
  writeFileSync(join(artifacts, "session.json"), "prior session");
  writeFileSync(join(root, "go-catalog-decoy.json"), envelope());
  return { run, artifacts, invoke(code = 0) {
    writeFileSync(join(root, "forced"), String(code));
    return spawnSync("bash", [join(harness, "regrade-run.sh"), "meta-regrade"], {
      cwd: root, encoding: "utf8", timeout: 45_000,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: root, TMPDIR: tmpdir() },
    });
  }};
}

describe("regrade candidate combinations use the loader", () => {
  const invalid: Array<[string, (dir: string) => void]> = [
    ["one valid and one invalid regular file", dir => writeFileSync(join(dir, "go-catalog-2026-12-05.json"), "{}")],
    ["two valid snapshots", dir => writeFileSync(join(dir, "go-catalog-2026-12-05.json"), envelope(RUN_CATALOG_BODY, "2026-12-05T10:00:00Z"))],
    ["one valid and one nested read-only directory", dir => {
      const nested = join(dir, "go-catalog-2026-12-05.json", "inner");
      mkdirSync(nested, { recursive: true });
      writeFileSync(join(nested, "data"), "prior nested bytes");
      chmodSync(nested, 0o555);
      chmodSync(resolve(nested, ".."), 0o555);
    }],
  ];
  it.each(invalid)("restores %s", (label, stage) => {
    const root = mkdtempSync(join(tmpdir(), "go-regrade-multi-"));
    try {
      const fixture = stageRegrade(root);
      writeFileSync(join(fixture.artifacts, NAME), envelope());
      stage(fixture.artifacts);
      const before = state(fixture.artifacts);
      const entries = readdirSync(fixture.run).filter(n => n.startsWith("artifacts.prev-"));
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = fixture.invoke();
        expect(result.status, result.stderr).toBe(4);
        if (label.includes("directory")) {
          expect(existsSync(join(root, "saw.json"))).toBe(false);
        } else {
          expect(JSON.parse(readFileSync(join(root, "saw.json"), "utf8"))).toEqual(expect.arrayContaining([NAME, "go-catalog-2026-12-05.json"]));
        }
        expect(state(fixture.artifacts)).toEqual(before);
        expect(readdirSync(fixture.run).filter(n => n.startsWith("artifacts.prev-"))).toEqual(entries);
      }
    } finally { removeTree(root); }
  }, 120_000);

  it.each(["go-catalog-a b.json", "go-catalog-a\nb.json", "go-catalog--dash.json", "go-catalog-[*?].json"])(
    "copies invalid name %j intact and restores on loader failure", name => {
      const root = mkdtempSync(join(tmpdir(), "go-regrade-name-"));
      try {
        const f = stageRegrade(root);
        writeFileSync(join(f.artifacts, name), envelope());
        const before = state(f.artifacts);
        const r = f.invoke();
        expect(r.status, r.stderr).toBe(4);
        expect(JSON.parse(readFileSync(join(root, "saw.json"), "utf8"))).toContain(name);
        expect(state(f.artifacts)).toEqual(before);
        expect(readdirSync(f.run).some(n => n.startsWith("artifacts.prev-"))).toBe(false);
      } finally { removeTree(root); }
    }, 60_000);

  it.each([2, 5])("restores on grade exit %i with an invalid readable candidate", code => {
    const root = mkdtempSync(join(tmpdir(), "go-regrade-exit-"));
    try {
      const f = stageRegrade(root);
      writeFileSync(join(f.artifacts, NAME), "");
      const before = state(f.artifacts);
      const r = f.invoke(code);
      expect(r.status, r.stderr).toBe(code);
      expect(JSON.parse(readFileSync(join(root, "saw.json"), "utf8"))).toContain(NAME);
      expect(state(f.artifacts)).toEqual(before);
      expect(readdirSync(f.run).some(n => n.startsWith("artifacts.prev-"))).toBe(false);
    } finally { removeTree(root); }
  }, 60_000);

  it("prices a mode 0400 snapshot, ignores a leading-dash noncandidate and preserves its snapshot bytes", () => {
    const root = mkdtempSync(join(tmpdir(), "go-regrade-read-"));
    try {
      const f = stageRegrade(root);
      writeFileSync(join(f.artifacts, NAME), envelope(), { mode: 0o400 });
      writeFileSync(join(f.artifacts, "-go-catalog-decoy.json"), "{}");
      const before = state(join(f.artifacts, NAME));
      const r = f.invoke();
      expect(r.status, r.stderr).toBe(0);
      expect(state(join(f.artifacts, NAME))).toEqual(before);
      expect(existsSync(join(f.artifacts, "-go-catalog-decoy.json"))).toBe(false);
      expect(JSON.parse(readFileSync(join(f.artifacts, "score.json"), "utf8")).go.usd).toBe(0.015);
    } finally { removeTree(root); }
  }, 60_000);

  it.skipIf(process.getuid?.() === 0)("refuses a mode 0200 snapshot without starting grade", () => {
    const root = mkdtempSync(join(tmpdir(), "go-regrade-write-"));
    try {
      const f = stageRegrade(root);
      writeFileSync(join(f.artifacts, NAME), envelope(), { mode: 0o200 });
      const before = state(f.artifacts);
      const r = f.invoke(5);
      expect(r.status, r.stderr).toBe(4);
      expect(r.stderr).toContain("GO_SNAPSHOT_ERROR");
      expect(existsSync(join(root, "saw.json"))).toBe(false);
      expect(state(f.artifacts)).toEqual(before);
      expect(readdirSync(f.run).some(n => n.startsWith("artifacts.prev-"))).toBe(false);
      chmodSync(join(f.artifacts, NAME), 0o400);
      expect(readFileSync(join(f.artifacts, NAME), "utf8")).toBe(envelope());
    } finally { removeTree(root); }
  }, 60_000);

  it.each([["empty", ""], ["large valid", envelope(RUN_CATALOG_BODY + " ".repeat(8 * 1024 * 1024))]])(
    "handles %s regular candidate without losing score", (name, contents) => {
      const root = mkdtempSync(join(tmpdir(), "go-regrade-size-"));
      try {
        const f = stageRegrade(root);
        writeFileSync(join(f.artifacts, NAME), contents);
        const prior = readFileSync(join(f.artifacts, "score.json"), "utf8");
        const r = f.invoke();
        expect(r.status, r.stderr).toBe(name === "empty" ? 4 : 0);
        expect(readFileSync(join(f.artifacts, NAME), "utf8")).toBe(contents);
        const score = readFileSync(join(f.artifacts, "score.json"), "utf8");
        if (name === "empty") expect(score).toBe(prior);
        else expect(JSON.parse(score).go.usd).toBe(0.015);
      } finally { removeTree(root); }
    }, 60_000);

  it("restores a run through a linked path component", () => {
    const root = mkdtempSync(join(tmpdir(), "go-regrade-link-"));
    try {
      const f = stageRegrade(root);
      const target = join(root, "linked-run");
      renameSync(f.run, target);
      symlinkSync(target, f.run);
      writeFileSync(join(f.artifacts, NAME), envelope());
      writeFileSync(join(f.artifacts, "go-catalog-2026-12-05.json"), "");
      const before = state(f.artifacts);
      const r = f.invoke();
      expect(r.status, r.stderr).toBe(4);
      expect(readlinkSync(f.run)).toBe(target);
      expect(state(join(target, "artifacts"))).toEqual(before);
      expect(readdirSync(target).some(n => n.startsWith("artifacts.prev-"))).toBe(false);
    } finally { removeTree(root); }
  }, 60_000);
});

function exportPricing(root: string): { source: string; retrieved: string } {
  const harness = join(root, "harness");
  mkdirSync(join(harness, "tests"), { recursive: true });
  mkdirSync(join(root, "docs", "assets", "data"), { recursive: true });
  for (const path of ["export-site-data.py", "go-pricing.json", "tests/criteria.ts"]) {
    copyFileSync(join(H, path), join(harness, path));
  }
  const result = spawnSync("python3", ["-I", join(harness, "export-site-data.py")], {
    cwd: root, encoding: "utf8", timeout: 30_000,
  });
  expect(result.status, result.stderr).toBe(0);
  const { pricing } = JSON.parse(readFileSync(join(root, "docs", "assets", "data", "benchmark.json"), "utf8"));
  return { source: pricing.source, retrieved: pricing.retrieved };
}

const frozen = JSON.parse(readFileSync(join(H, "go-pricing.json"), "utf8"));
const withNote = (note: string) => RUN_CATALOG_BODY.trimEnd().slice(0, -1) + "," + note + "}";
const expectedSource = { source: GO_CATALOG_URL, retrieved: DATE };
const frozenSource = { source: frozen.source, retrieved: frozen.retrieved };

describe("exported snapshot metadata and loader parity", () => {
  const cases: Array<[string, string, boolean]> = [
    ["escaped surrogate key", withNote('"\\ud800":true'), true],
    ["escaped surrogate nested array", withNote('"note":[["\\udfff"]]'), true],
    ["escaped surrogate in read id", withNote('"extra":0').replace('"beam-free"', '"beam-\\ud800"'), true],
    ["duplicate object key, last wins", RUN_CATALOG_BODY.replace('"object": "list"', '"object":"not-list","object":"list"'), true],
    ["duplicate model id", '{"object":"list","data":[{"id":"same"},{"id":"same"}]}', false],
    ["CRLF", RUN_CATALOG_BODY.replace(/\n/g, "\r\n"), true],
    ["UTF-8 BOM", "\ufeff" + RUN_CATALOG_BODY, false],
    ["300 nested arrays", withNote('"note":' + "[".repeat(300) + "0" + "]".repeat(300)), true],
    ["1500 nested arrays", withNote('"note":' + "[".repeat(1500) + "0" + "]".repeat(1500)), true],
  ];
  it.each(cases)("%s", async (_label, raw, valid) => {
    const root = mkdtempSync(join(tmpdir(), "go-export-parity-"));
    try {
      const artifacts = join(root, "runs", "one", "artifacts");
      mkdirSync(artifacts, { recursive: true });
      writeFileSync(join(artifacts, NAME), envelope(raw));
      const published = exportPricing(root);
      if (valid) {
        const snapshot = await loadRunSnapshot(artifacts);
        expect(snapshot).not.toBeNull();
        expect(recostUsage({ input: 100000 }, MODEL, snapshot!).usd).toBe(0.015);
        expect(published).toEqual(expectedSource);
      } else {
        expect(published).toEqual(frozenSource);
        await expect(loadRunSnapshot(artifacts)).rejects.toThrow(GoSnapshotError);
      }
    } finally { removeTree(root); }
  }, 60_000);

  it("reads the snapshot through a linked run path in the loader and skips a linked run directory in the exporter", async () => {
    const root = mkdtempSync(join(tmpdir(), "go-export-link-"));
    try {
      const target = join(root, "target", "artifacts");
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, NAME), envelope());
      mkdirSync(join(root, "runs"));
      symlinkSync(resolve(target, ".."), join(root, "runs", "one"));
      expect((await loadRunSnapshot(join(root, "runs", "one", "artifacts")))?.sha256).toBe(createHash("sha256").update(RUN_CATALOG_BODY).digest("hex"));
      expect(exportPricing(root)).toEqual(frozenSource);
    } finally { removeTree(root); }
  }, 60_000);
});
