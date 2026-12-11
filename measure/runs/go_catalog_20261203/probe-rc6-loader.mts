/**
 * RC-6 adjudication probe, loader side. Stages snapshot trees under
 * measure/runs/go_catalog_20261203/probe-rc6/ and calls the real
 * loadRunSnapshot of harness/go-catalog.ts on each. Prints one line per case:
 * ACCEPT or REJECT with the error name. No network access.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadRunSnapshot, GoSnapshotError } from "/home/daniebo/Desktop/lending-desk-bench/harness/go-catalog.ts";
import { GO_CATALOG_URL } from "/home/daniebo/Desktop/lending-desk-bench/harness/go-cost.ts";

const ROOT = resolve("/home/daniebo/Desktop/lending-desk-bench/measure/runs/go_catalog_20261203/probe-rc6/loader");
const VALID_BODY = readFileSync(
  "/home/daniebo/Desktop/lending-desk-bench/harness/tests/meta/fixtures/go-catalog/run-catalog.json",
  "utf8",
);

function envelope(rawBody: string, fetchedAt: string): string {
  return `${JSON.stringify({
    url: GO_CATALOG_URL,
    fetched_at: fetchedAt,
    sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
    raw_body: rawBody,
  }, null, 2)}\n`;
}

type Stage = { name: string; content: string };

async function run(caseId: string, stage: Stage): Promise<string> {
  const artifacts = join(ROOT, caseId, "runs", "run-x", "artifacts");
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(join(artifacts, stage.name), stage.content);
  try {
    const result = await loadRunSnapshot(artifacts);
    return result === null ? "NULL" : "ACCEPT";
  } catch (error) {
    if (error instanceof GoSnapshotError) return `REJECT GoSnapshotError: ${error.message}`;
    return `REJECT ${(error as Error).name}: ${(error as Error).message}`;
  }
}

const cases: Array<[string, Stage]> = [
  ["control-valid", { name: "go-catalog-2026-12-04.json", content: envelope(VALID_BODY, "2026-12-04T10:00:00.000Z") }],
  ["nan-body", { name: "go-catalog-2026-12-04.json", content: envelope('{"object":"list","data":[],"note":NaN}', "2026-12-04T10:00:00.000Z") }],
  ["infinity-body", { name: "go-catalog-2026-12-04.json", content: envelope('{"object":"list","data":[],"note":Infinity}', "2026-12-04T10:00:00.000Z") }],
  ["year-0150", { name: "go-catalog-0150-06-15.json", content: envelope(VALID_BODY, "0150-06-15T10:00:00Z") }],
  ["year-0100", { name: "go-catalog-0100-01-01.json", content: envelope(VALID_BODY, "0100-01-01T00:00:00Z") }],
  ["year-0099", { name: "go-catalog-0099-06-15.json", content: envelope(VALID_BODY, "0099-06-15T10:00:00Z") }],
  // Arabic-Indic digits U+0660.. in the file name.
  ["arabic-name", { name: "go-catalog-٢٠٢٦-١٢-٠٤.json", content: envelope(VALID_BODY, "2026-12-04T10:00:00.000Z") }],
  // Arabic-Indic digits in fetched_at.
  ["arabic-fetched", { name: "go-catalog-2026-12-04.json", content: envelope(VALID_BODY, "٢٠٢٦-١٢-٠٤T10:00:00Z") }],
  // The raw body text holds the escape sequence for a lone surrogate.
  ["lone-surrogate-body", { name: "go-catalog-2026-12-04.json", content: envelope('{"object":"list","data":[],"note":"\\ud800"}', "2026-12-04T10:00:00.000Z") }],
];

rmSync(ROOT, { recursive: true, force: true });
for (const [caseId, stage] of cases) {
  console.log(`${caseId}: ${await run(caseId, stage)}`);
}
