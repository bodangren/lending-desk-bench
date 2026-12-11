/**
 * RC-8 probe: a public body whose chat row holds an unknown field with an
 * escaped lone surrogate. The raw body text is valid UTF-8 (the escape is six
 * ASCII chars). The loader accepts and prices the row; the exporter rejects
 * the snapshot. Stages one tree per side and prints both verdicts.
 */
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadRunSnapshot, GoSnapshotError } from "/home/daniebo/Desktop/lending-desk-bench/harness/go-catalog.ts";
import { GO_CATALOG_URL } from "/home/daniebo/Desktop/lending-desk-bench/harness/go-cost.ts";

const ROOT = "/home/daniebo/Desktop/lending-desk-bench/measure/runs/go_catalog_20261203/probe-rc8";
// The escape sequence \\ud800 below is six ASCII chars in the body text.
const BODY = '{"object":"list","data":[{"id":"m1","type":"chat","cost":{"text":{"input":{"price":1},"output":{"price":2}}},"note":"\\ud800"}]}';
const envelope = `${JSON.stringify({
  url: GO_CATALOG_URL,
  fetched_at: "2026-12-04T10:00:00.000Z",
  sha256: createHash("sha256").update(BODY, "utf8").digest("hex"),
  raw_body: BODY,
}, null, 2)}\n`;

const artifacts = join(ROOT, "loader", "runs", "run-x", "artifacts");
rmSync(ROOT, { recursive: true, force: true });
mkdirSync(artifacts, { recursive: true });
writeFileSync(join(artifacts, "go-catalog-2026-12-04.json"), envelope);
try {
  const result = await loadRunSnapshot(artifacts);
  const priced = result !== null && Object.hasOwn(result.pricing.models, "m1");
  console.log(`loader: ${result === null ? "NULL" : "ACCEPT"} priced-chat-row-m1=${priced}`);
} catch (error) {
  console.log(`loader: REJECT ${error instanceof GoSnapshotError ? error.message : String(error)}`);
}
