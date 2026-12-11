// Review B probe (audit only): differential parity of the run snapshot loader
// (harness/go-catalog.ts loadRunSnapshot) and the exporter
// (harness/export-site-data.py newest_snapshot_source).
// Every case writes one snapshot file into its own tree under the probe root,
// asks the TypeScript loader and the Python exporter, and prints both answers.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { loadRunSnapshot } from "../../../../harness/go-catalog.ts";
import { GO_CATALOG_URL } from "../../../../harness/go-cost.ts";

const HARNESS = resolve(import.meta.dirname, "../../../../harness");
const PROBE_ROOT = join(import.meta.dirname, "tree-parity");
rmSync(PROBE_ROOT, { recursive: true, force: true });
mkdirSync(PROBE_ROOT, { recursive: true });

const FIXTURE = readFileSync(join(HARNESS, "tests/meta/fixtures/go-catalog/run-catalog.json"), "utf8");

function sha(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function stageExporter(tree: string): string {
  const harness = join(tree, "harness");
  mkdirSync(join(harness, "tests"), { recursive: true });
  writeFileSync(join(harness, "tests", "criteria.ts"), readFileSync(join(HARNESS, "tests", "criteria.ts"), "utf8"));
  writeFileSync(join(harness, "export-site-data.py"), readFileSync(join(HARNESS, "export-site-data.py"), "utf8"));
  writeFileSync(join(tree, "call.py"), `import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("esd", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
try:
    value = mod.newest_snapshot_source()
    print(json.dumps(list(value) if value else None))
except BaseException as exc:
    print("RAISED " + type(exc).__name__)
`);
  return join(harness, "export-site-data.py");
}

type Case = { label: string; file: string; envelope: string };

const cases: Case[] = [];

function envelopeText(fields: { url?: string; fetched_at: string; sha256?: string; raw_body: string }): string {
  return JSON.stringify({
    url: fields.url ?? GO_CATALOG_URL,
    fetched_at: fields.fetched_at,
    sha256: fields.sha256 ?? sha(fields.raw_body),
    raw_body: fields.raw_body,
  }, null, 2) + "\n";
}

function addBody(label: string, rawBody: string, fetchedAt = "2026-12-04T10:00:00.000Z"): void {
  cases.push({ label, file: `go-catalog-${fetchedAt.slice(0, 10)}.json`, envelope: envelopeText({ fetched_at: fetchedAt, raw_body: rawBody }) });
}

function addStamp(fetchedAt: string): void {
  cases.push({
    label: `fetched_at=${JSON.stringify(fetchedAt)}`,
    file: `go-catalog-${fetchedAt.slice(0, 10)}.json`,
    envelope: envelopeText({ fetched_at: fetchedAt, raw_body: FIXTURE }),
  });
}

// --- body variants ---------------------------------------------------------
addBody("control: the fixture body", FIXTURE);
{
  const parsed = JSON.parse(FIXTURE) as { data: Array<Record<string, unknown>> };
  parsed.data[0].description = `x${"\ud83d"}`; // JSON.stringify writes the lone surrogate as \ud83d
  addBody("inner lone surrogate escape in an unused field of a valid model row", JSON.stringify(parsed));
}
{
  const text = FIXTURE.replace(/^\{/, '{"note":01e-400,');
  addBody("invalid JSON lexeme 01e-400 (loader neutralizeUnderflow turns it into a string)", text);
}
addBody("nested depth 2000 inside an extra field", FIXTURE.replace(/^\{/, `{"deep":${"[".repeat(2000)}${"]".repeat(2000)},`));
addBody("nested depth 20000 inside an extra field", FIXTURE.replace(/^\{/, `{"deep":${"[".repeat(20000)}${"]".repeat(20000)},`));
addBody("nested depth 900 inside an extra field", FIXTURE.replace(/^\{/, `{"deep":${"[".repeat(900)}${"]".repeat(900)},`));
addBody("nested depth 990 inside an extra field", FIXTURE.replace(/^\{/, `{"deep":${"[".repeat(990)}${"]".repeat(990)},`));
addBody("integer lexeme of 5000 digits in an extra field", FIXTURE.replace(/^\{/, `{"big":${"1".repeat(5000)},`));
addBody("bare NaN constant", FIXTURE.replace(/^\{/, '{"note":NaN,'));
addBody("bare Infinity constant", FIXTURE.replace(/^\{/, '{"note":Infinity,'));
addBody("bare -Infinity constant", FIXTURE.replace(/^\{/, '{"note":-Infinity,'));
addBody("duplicate key object (last wins in both)", FIXTURE.replace(/^\{/, '{"object":"nope","object":"list",'));
addBody("leading BOM inside raw_body", `﻿${FIXTURE}`);
addBody("trailing garbage in raw_body", `${FIXTURE}x`);
addBody("raw_body with a literal control character in a string", FIXTURE.replace(/^\{/, '{"note":"a\tb",'));
addBody("duplicate ids", JSON.stringify({ object: "list", data: [{ id: "a", type: "chat" }, { id: "a", type: "embedding" }] }));
addBody("empty data array", '{"object":"list","data":[]}');
addBody("number lexeme 1e999 (overflow) in an extra field", FIXTURE.replace(/^\{/, '{"note":1e999,'));
addBody("number lexeme -0 in an extra field", FIXTURE.replace(/^\{/, '{"note":-0,'));
addBody("a valid surrogate pair escape in an extra field", FIXTURE.replace(/^\{/, '{"note":"\\ud83d\\ude00",'));
addBody("a reversed surrogate pair escape in an extra field", FIXTURE.replace(/^\{/, '{"note":"\\ude00\\ud83d",'));

// envelope level lone surrogate: raw_body text itself holds a lone surrogate char inside a JSON string
{
  const rawBody = `{"object":"list","data":[],"n":"${"\ud83d"}"}`;
  cases.push({
    label: "envelope level: raw_body text holds a lone surrogate character (sha256 as Node hashes it)",
    file: "go-catalog-2026-12-04.json",
    envelope: envelopeText({ fetched_at: "2026-12-04T10:00:00.000Z", raw_body: rawBody }),
  });
}

// --- timestamp variants ----------------------------------------------------
for (const stamp of [
  "0000-01-01T00:00:00Z", "0099-12-31T23:59:59Z", "0100-01-01T00:00:00Z", "0100-02-29T00:00:00Z",
  "0400-02-29T00:00:00Z", "0999-12-31T23:59:59.999Z", "9999-12-31T23:59:59.999Z",
  "2026-12-04T24:00:00Z", "2026-12-04T23:59:60Z", "2026-12-04T10:00:00z", "2026-12-04t10:00:00Z",
  "2026-12-04T10:00:00+00:00", "2026-12-04T10:00:00.Z", "2026-12-04T10:00Z", "2026-12-04T10:00:00.1Z",
  "2026-12-04T10:00:00.1234567890123456789Z", "2026-12-04T10:00:00." + "1".repeat(400) + "Z",
  "2026-12-04T10:00:00٠Z", "٢026-12-04T10:00:00Z", "2026-12-04T10:00:00Z\n",
  "2026-02-29T10:00:00Z", "2024-02-29T10:00:00Z", "2026-13-01T10:00:00Z", "2026-00-10T10:00:00Z",
]) addStamp(stamp);

async function main(): Promise<void> {
let index = 0;
const rows: string[] = [];
for (const entry of cases) {
  index += 1;
  const tree = join(PROBE_ROOT, `c${String(index).padStart(2, "0")}`);
  const artifacts = join(tree, "runs", "run-x", "artifacts");
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(join(artifacts, entry.file), entry.envelope);
  const exporter = stageExporter(tree);

  let ts: string;
  try {
    const loaded = await loadRunSnapshot(artifacts);
    ts = loaded === null ? "null(no snapshot)" : "ACCEPT";
  } catch (error) {
    ts = `${(error as Error).name === "GoSnapshotError" ? "reject" : `THROWS-${(error as Error).name}`}`;
  }
  const result = spawnSync("python3", ["-I", join(tree, "call.py"), exporter], { cwd: tree, encoding: "utf8", timeout: 60_000 });
  const raw = (result.stdout || result.stderr).trim();
  const py = raw === "null" ? "reject" : raw.startsWith("[") ? "ACCEPT" : raw.slice(0, 60);
  const match = (ts === "ACCEPT") === (py === "ACCEPT") ? "same" : "DIFFER";
  rows.push(`${match}\tts=${ts}\tpy=${py}\t${entry.label.slice(0, 110)}`);
}
console.log(rows.join("\n"));
rmSync(PROBE_ROOT, { recursive: true, force: true });
}
main().catch((error) => { console.error(error); process.exit(1); });
