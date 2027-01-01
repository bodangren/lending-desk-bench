import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { GO_CATALOG_URL } from "../../go-cost";
import { cliEnv, RUN_CATALOG_BODY } from "./go-catalog-fixtures";

const HARNESS = resolve(import.meta.dirname, "../..");
const DATE = "2026-12-04T10:00:00.000Z";
const SNAPSHOT = "go-catalog-2026-12-04.json";
const MODEL = "deepseek-v4.1-flash";

function tempTree(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function snapshotEnvelope(): string {
  return JSON.stringify({
    url: GO_CATALOG_URL,
    fetched_at: DATE,
    sha256: createHash("sha256").update(RUN_CATALOG_BODY, "utf8").digest("hex"),
    raw_body: RUN_CATALOG_BODY,
  });
}

function spawnInProcess(script: string, args: string[], home: string) {
  return spawnSync("npx", ["tsx", script, ...args], {
    cwd: HARNESS,
    env: cliEnv({ home, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog: join(home, "fetch.log") }),
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

function runRecost(scorePath: string, home: string): ReturnType<typeof spawnSync> {
  return spawnSync("npx", ["tsx", "go-catalog.ts", "recost-score", scorePath], {
    cwd: HARNESS,
    env: cliEnv({ home }),
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

function setupRecost(dir: string): { artifacts: string; score: string; prior: string } {
  const artifacts = join(dir, "artifacts");
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(join(artifacts, SNAPSHOT), snapshotEnvelope());
  const score = join(artifacts, "score.json");
  const prior = `${JSON.stringify({
    model: `opencode-go/${MODEL}`,
    usage: { input: 1_000_000 },
    go: { usd: 99, pricing_sha256: "stale" },
  }, null, 2)}\n`;
  writeFileSync(score, prior);
  return { artifacts, score, prior };
}

describe("go-catalog atomic temp writes", () => {
  it("refuses a planted symlink at the public-list temp path without changing its target or output", () => {
    const dir = tempTree("go-atomic-public-");
    try {
      const catalogPath = resolve(HARNESS, "go-catalog.ts");
      const output = join(dir, "out.json");
      const target = join(dir, "outside.json");
      writeFileSync(target, "outside bytes\n");
      const script = join(dir, "public-list-symlink.mts");
      writeFileSync(script, `
import { symlinkSync } from "node:fs";
import { pathToFileURL } from "node:url";
const [catalogPath, output, target] = process.argv.slice(2);
symlinkSync(target, \`\${output}.tmp-\${process.pid}\`);
process.argv = [process.argv[0], catalogPath, "public-list", "--output", output];
await import(pathToFileURL(catalogPath).href);
`);
      const result = spawnInProcess(script, [catalogPath, output, target], dir);
      expect(result.status, `stderr: ${result.stderr.slice(-400)}`).not.toBe(0);
      expect(readFileSync(target, "utf8"), "the link target must keep its bytes").toBe("outside bytes\n");
      const temps = readdirSync(dir).filter((name) => name.startsWith("out.json.tmp-"));
      expect(temps, "the planted link must survive").toHaveLength(1);
      expect(lstatSync(join(dir, temps[0]!)).isSymbolicLink()).toBe(true);
      expect(existsSync(output), "no output may be written through the link").toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("refuses a planted symlink at the recost temp path and keeps the prior score", () => {
    const dir = tempTree("go-atomic-recost-link-");
    try {
      const catalogPath = resolve(HARNESS, "go-catalog.ts");
      const { score, prior } = setupRecost(dir);
      const target = join(dir, "outside.json");
      writeFileSync(target, "outside bytes\n");
      const script = join(dir, "recost-symlink.mts");
      writeFileSync(script, `
import { symlinkSync } from "node:fs";
import { pathToFileURL } from "node:url";
const [catalogPath, score, target] = process.argv.slice(2);
symlinkSync(target, \`\${score}.tmp-\${process.pid}\`);
process.argv = [process.argv[0], catalogPath, "recost-score", score];
await import(pathToFileURL(catalogPath).href);
`);
      const result = spawnInProcess(script, [catalogPath, score, target], dir);
      expect(result.status, `stderr: ${result.stderr.slice(-400)}`).not.toBe(0);
      expect(readFileSync(score, "utf8"), "the prior score must keep its bytes").toBe(prior);
      expect(readFileSync(target, "utf8"), "the link target must keep its bytes").toBe("outside bytes\n");
      const temps = readdirSync(join(dir, "artifacts")).filter((name) => name.startsWith("score.json.tmp-"));
      expect(temps, "the planted link must survive").toHaveLength(1);
      expect(lstatSync(join(dir, "artifacts", temps[0]!)).isSymbolicLink()).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("keeps the prior score and removes its temp file when a recost write is interrupted", () => {
    const dir = tempTree("go-atomic-recost-kill-");
    try {
      const catalogPath = resolve(HARNESS, "go-catalog.ts");
      const { artifacts, score, prior } = setupRecost(dir);
      const script = join(dir, "recost-interrupt.mts");
      writeFileSync(script, `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { pathToFileURL } from "node:url";
const [catalogPath, score] = process.argv.slice(2);
const realWrite = fs.writeFileSync;
fs.writeFileSync = (path, data, ...rest) => {
  realWrite(path, String(data).slice(0, 12));
  throw Object.assign(new Error("simulated interruption"), { code: "EIO" });
};
syncBuiltinESMExports();
process.argv = [process.argv[0], catalogPath, "recost-score", score];
await import(pathToFileURL(catalogPath).href);
`);
      const result = spawnInProcess(script, [catalogPath, score], dir);
      expect(result.status, `stderr: ${result.stderr.slice(-400)}`).not.toBe(0);
      expect(readFileSync(score, "utf8"), "the prior score must keep its bytes").toBe(prior);
      expect(readdirSync(artifacts).sort()).toEqual([SNAPSHOT, "score.json"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("still writes a complete recost score from a valid snapshot", () => {
    const dir = tempTree("go-atomic-recost-ok-");
    try {
      const { artifacts, score } = setupRecost(dir);
      const result = runRecost(score, dir);
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
      const scoreDoc = JSON.parse(readFileSync(score, "utf8")) as { go: { usd: number } };
      expect(scoreDoc.go.usd).toBe(0.15);
      expect(readdirSync(artifacts).sort()).toEqual([SNAPSHOT, "score.json"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
