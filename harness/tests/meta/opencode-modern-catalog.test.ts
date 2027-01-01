import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";

const HARNESS = resolve(import.meta.dirname, "../..");
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function scannerSource(): string {
  const source = readFileSync(join(HARNESS, "run.sh"), "utf8");
  const match = source.match(/catalog_scanner='\n([\s\S]*?)\n'\n/);
  if (!match) throw new Error("catalog scanner not found");
  return match[1];
}

function scan(file: string, ref: string) {
  return spawnSync(process.execPath, ["-e", scannerSource()], {
    env: { ...process.env, OPENCODE_BIN_PATH: file, MODEL_REF: ref },
    encoding: "utf8",
    timeout: 30_000,
  });
}

describe("modern OpenCode catalog scanner", () => {
  it("reads the embedded catalog of OpenCode 2.6", () => {
    const root = mkdtempSync(join(tmpdir(), "modern-catalog-"));
    roots.push(root);
    const bin = join(root, "opencode.exe");
    writeFileSync(bin, "#!/usr/bin/env node\nvar o={\"chat-completions\":{\"mimo-v2.6-flash-free\":{capabilities:{tools:{supported:!0}},limits:{context:200000,output:32000}},\"other\":{limits:{context:1,output:1}}}};\n");
    expect(scan(bin, "opencode/mimo-v2.6-flash-free").status).toBe(0);
    expect(scan(bin, "opencode/missing").status).toBe(1);
    expect(scan(bin, "opencode-go/mimo-v2.6-flash-free").status).toBe(1);
  }, 30_000);

  it("rejects a truncated modern catalog", () => {
    const root = mkdtempSync(join(tmpdir(), "modern-catalog-"));
    roots.push(root);
    const bin = join(root, "opencode.exe");
    writeFileSync(bin, "var o={\"chat-completions\":{\"mimo-v2.6-flash-free\":{limits:{context:1,output:1}}}");
    const result = scan(bin, "opencode/mimo-v2.6-flash-free");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("OpenCode catalog is truncated");
  }, 30_000);
});
