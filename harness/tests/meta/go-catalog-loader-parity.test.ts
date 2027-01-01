import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { GO_CATALOG_URL } from "../../go-cost";
import { RUN_CATALOG_BODY } from "./go-catalog-fixtures";

/**
 * Phase 4 fix round 5 Red (ADV-1): the loader of harness/go-catalog.ts and
 * the exporter of harness/export-site-data.py must give the same verdict
 * for every snapshot body or envelope form. The loader verdict comes from
 * the real recost-score CLI. A rejected snapshot gives GO_SNAPSHOT_ERROR,
 * exit 4, and the prior score bytes unchanged. An accepted snapshot prices
 * the seeded usage at usd 0.015. The exporter verdict comes from the
 * snapshot validity function of a staged exporter copy. A rejected
 * snapshot gives the frozen fallback. An accepted snapshot publishes its
 * url and fetched_at. No case touches the network or a live file.
 */

const H = resolve(import.meta.dirname, "../..");
const DATE = "2026-12-04T10:00:00.000Z";
const NAME = "go-catalog-2026-12-04.json";
const MODEL = "deepseek-v4.1-flash";
const LONE = String.fromCharCode(0xd800);
const FROZEN = JSON.parse(readFileSync(join(H, "go-pricing.json"), "utf8")) as {
  source: string;
  retrieved: string;
};

function nodeSha(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

function envelopeText(
  raw: string,
  opts: { url?: string; fetchedAt?: string; sha256?: string; extra?: Record<string, unknown> } = {},
): string {
  return JSON.stringify({
    url: opts.url ?? GO_CATALOG_URL,
    fetched_at: opts.fetchedAt ?? DATE,
    sha256: opts.sha256 ?? nodeSha(raw),
    raw_body: raw,
    ...opts.extra,
  });
}

function withNote(noteField: string): string {
  return RUN_CATALOG_BODY.trimEnd().slice(0, -1) + "," + noteField + "}";
}

function repeatedIdBody(): string {
  const parsed = JSON.parse(RUN_CATALOG_BODY) as { data: Array<Record<string, unknown>> };
  const row = parsed.data.find((item) => item.id === MODEL);
  if (!row) throw new Error("fixture lost the model row");
  parsed.data.push(structuredClone(row));
  return JSON.stringify(parsed);
}

type FixtureSpec = {
  label: string;
  expected: "accept" | "reject";
  fileName: string;
  fetchedAt: string;
  rawBody: string;
  envelope: string;
  envelopeBytes?: Buffer;
};

function spec(
  label: string,
  expected: "accept" | "reject",
  rawBody: string,
  envelope: string,
  opts: { fileName?: string; fetchedAt?: string; envelopeBytes?: Buffer } = {},
): FixtureSpec {
  return {
    label,
    expected,
    rawBody,
    envelope,
    envelopeBytes: opts.envelopeBytes,
    fileName: opts.fileName ?? NAME,
    fetchedAt: opts.fetchedAt ?? DATE,
  };
}

const RAW_ADV = withNote(`"note":"${LONE}"`);
const RAW_ESCAPED = withNote('"note":"\\ud800"');

function invalidUtf8SourceSpec(): FixtureSpec {
  const marker = "BAD_UTF8_SOURCE_BYTES_7f3a";
  const rawWithMarker = withNote(`"note":"${marker}"`);
  const decodedBody = withNote('"note":"\ufffd"');
  const text = envelopeText(rawWithMarker, { sha256: nodeSha(decodedBody) });
  const markerAt = text.indexOf(marker);
  if (markerAt < 0) throw new Error("the invalid-byte fixture lost its marker");
  const bytes = Buffer.concat([
    Buffer.from(text.slice(0, markerAt), "utf8"),
    Buffer.from([0xff]),
    Buffer.from(text.slice(markerAt + marker.length), "utf8"),
  ]);
  return spec(
    "extra invalid UTF-8 source bytes: a snapshot file with an invalid UTF-8 byte is rejected by both readers",
    "reject",
    decodedBody,
    text,
    { envelopeBytes: bytes },
  );
}

const FIXTURES: FixtureSpec[] = [
  // Parity table row 1. The raw body holds an actual lone surrogate code
  // unit. The envelope text escapes it, so both readers decode the same
  // raw_body string. Node hashes it with the replacement character. The
  // exporter refuses to encode it as UTF-8. The loader must refuse it too.
  spec(
    "table UTF-8 encodability: an actual lone surrogate in an unread raw_body field is rejected by both readers (ADV-1)",
    "reject",
    RAW_ADV,
    envelopeText(RAW_ADV),
  ),
  // Extra form: the snapshot file itself carries an invalid UTF-8 byte.
  // Node must decode the source bytes strictly, like the Python exporter.
  invalidUtf8SourceSpec(),
  // Parity table row 2, in the body.
  spec(
    "table NaN constant in raw_body is rejected by both readers",
    "reject",
    withNote('"note":NaN'),
    envelopeText(withNote('"note":NaN')),
  ),
  // Parity table row 2, in the envelope.
  spec(
    "table Infinity constant in the envelope is rejected by both readers",
    "reject",
    RUN_CATALOG_BODY,
    `{"url":${JSON.stringify(GO_CATALOG_URL)},"fetched_at":${JSON.stringify(DATE)},"sha256":Infinity,"raw_body":${JSON.stringify(RUN_CATALOG_BODY)}}`,
  ),
  // Parity table row 3.
  spec(
    "table envelope shape: an extra envelope key is rejected by both readers",
    "reject",
    RUN_CATALOG_BODY,
    envelopeText(RUN_CATALOG_BODY, { extra: { note: "extra" } }),
  ),
  // Parity table row 4.
  spec(
    "table repeated model ids: a repeated model id in raw_body is rejected by both readers",
    "reject",
    repeatedIdBody(),
    envelopeText(repeatedIdBody()),
  ),
  // Parity table row 5.
  spec(
    "table date shape: an impossible calendar fetched_at is rejected by both readers",
    "reject",
    RUN_CATALOG_BODY,
    envelopeText(RUN_CATALOG_BODY, { fetchedAt: "2026-02-30T10:00:00Z" }),
    { fileName: "go-catalog-2026-02-30.json", fetchedAt: "2026-02-30T10:00:00Z" },
  ),
  // Parity table row 6.
  spec(
    "table sha256: a sha256 that does not match the exact raw_body bytes is rejected by both readers",
    "reject",
    RUN_CATALOG_BODY,
    envelopeText(RUN_CATALOG_BODY, { sha256: "0".repeat(64) }),
  ),
  // Parity table row 7. The raw body text is valid UTF-8 JSON text. The
  // six characters of the escape sit in a field the loader never reads.
  spec(
    "table escaped lone surrogate: escaped lone surrogate text in an unread raw_body field is accepted by both readers",
    "accept",
    RAW_ESCAPED,
    envelopeText(RAW_ESCAPED),
  ),
  // Extra form: an actual lone surrogate as an object key of the body.
  spec(
    "extra actual lone surrogate: an actual lone surrogate in a raw_body object key is rejected by both readers",
    "reject",
    withNote(`"${LONE}":true`),
    envelopeText(withNote(`"${LONE}":true`)),
  ),
  // Extra form: an escaped lone surrogate as an object key of the body.
  // The raw body text stays valid UTF-8 JSON text, so both readers accept.
  spec(
    "extra escaped lone surrogate: an escaped lone surrogate in a raw_body object key is accepted by both readers",
    "accept",
    withNote('"\\ud800":true'),
    envelopeText(withNote('"\\ud800":true')),
  ),
  // Extra form: a lone surrogate in the envelope url field.
  spec(
    "extra lone surrogate in url: a lone surrogate in the envelope url field is rejected by both readers",
    "reject",
    RUN_CATALOG_BODY,
    envelopeText(RUN_CATALOG_BODY, { url: GO_CATALOG_URL + LONE }),
  ),
  // Extra form: a byte order mark at the start of the body.
  spec(
    "extra BOM: a UTF-8 BOM at the start of raw_body is rejected by both readers",
    "reject",
    "\ufeff" + RUN_CATALOG_BODY,
    envelopeText("\ufeff" + RUN_CATALOG_BODY),
  ),
  // Extra form: CRLF line ends in the body.
  spec(
    "extra CRLF: CRLF line ends in raw_body are accepted by both readers",
    "accept",
    RUN_CATALOG_BODY.replace(/\n/g, "\r\n"),
    envelopeText(RUN_CATALOG_BODY.replace(/\n/g, "\r\n")),
  ),
  // Extra form: duplicate JSON keys. The last value wins in both parsers.
  spec(
    "extra duplicate keys: duplicate JSON keys in raw_body are accepted by both readers",
    "accept",
    RUN_CATALOG_BODY.replace('"object": "list"', '"object":"not-list","object":"list"'),
    envelopeText(RUN_CATALOG_BODY.replace('"object": "list"', '"object":"not-list","object":"list"')),
  ),
];

type LoaderVerdict = {
  verdict: "accept" | "reject" | "other";
  exitCode: number | null;
  stderr: string;
  unchanged: boolean;
  usd: number | null;
  sha256: string | null;
};

type ExporterVerdict = {
  verdict: "accept" | "reject";
  valid: [string, string] | null;
  newest: [string, string] | null;
};

function runLoader(spec: FixtureSpec, root: string): LoaderVerdict {
  const artifacts = join(root, "runs", "one", "artifacts");
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(join(artifacts, spec.fileName), spec.envelopeBytes ?? spec.envelope);
  const prior = {
    model: `opencode-go/${MODEL}`,
    usage: { input: 100000 },
    go: { usd: 9, pricing_sha256: "old" },
  };
  const priorBytes = JSON.stringify(prior, null, 2) + "\n";
  const scorePath = join(artifacts, "score.json");
  writeFileSync(scorePath, priorBytes);
  const result = spawnSync(
    join(H, "node_modules", ".bin", "tsx"),
    [join(H, "go-catalog.ts"), "recost-score", scorePath],
    {
      cwd: H,
      encoding: "utf8",
      timeout: 60_000,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: root, TMPDIR: tmpdir() },
    },
  );
  const afterBytes = readFileSync(scorePath, "utf8");
  const unchanged = afterBytes === priorBytes;
  if (result.status === 0) {
    const score = JSON.parse(afterBytes) as { go?: { usd?: number; pricing_sha256?: string } };
    return {
      verdict: "accept",
      exitCode: 0,
      stderr: result.stderr ?? "",
      unchanged: false,
      usd: score.go?.usd ?? null,
      sha256: score.go?.pricing_sha256 ?? null,
    };
  }
  const rejected =
    result.status === 4 && (result.stderr ?? "").includes("GO_SNAPSHOT_ERROR") && unchanged;
  return {
    verdict: rejected ? "reject" : "other",
    exitCode: result.status,
    stderr: result.stderr ?? "",
    unchanged,
    usd: null,
    sha256: null,
  };
}

function stageExporter(root: string): string {
  const harness = join(root, "harness");
  mkdirSync(join(harness, "tests"), { recursive: true });
  copyFileSync(join(H, "export-site-data.py"), join(harness, "export-site-data.py"));
  copyFileSync(join(H, "tests", "criteria.ts"), join(harness, "tests", "criteria.ts"));
  return join(harness, "export-site-data.py");
}

function runExporter(spec: FixtureSpec, root: string): ExporterVerdict {
  const exporterPath = stageExporter(root);
  const snapshotPath = join(root, "runs", "one", "artifacts", spec.fileName);
  const script = join(root, "call-exporter.py");
  writeFileSync(
    script,
    [
      "import importlib.util, json, sys",
      "from pathlib import Path",
      'spec = importlib.util.spec_from_file_location("esd", sys.argv[1])',
      "mod = importlib.util.module_from_spec(spec)",
      "spec.loader.exec_module(mod)",
      "valid = mod._valid_snapshot(Path(sys.argv[2]))",
      "newest = mod.newest_snapshot_source()",
      'print(json.dumps({"valid": list(valid[:2]) if valid else None, "newest": list(newest) if newest else None}))',
      "",
    ].join("\n"),
  );
  const result = spawnSync("python3", ["-I", script, exporterPath, snapshotPath], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: root },
  });
  expect(result.status, `the exporter validity call failed: ${result.stderr}`).toBe(0);
  const line = (result.stdout ?? "").trim().split("\n").pop() ?? "{}";
  const parsed = JSON.parse(line) as {
    valid: [string, string] | null;
    newest: [string, string] | null;
  };
  return {
    verdict: parsed.valid ? "accept" : "reject",
    valid: parsed.valid,
    newest: parsed.newest,
  };
}

/** Runs each fixture through both readers and returns the verdict pair. */
function runParity(specs: FixtureSpec[]): Array<{
  spec: FixtureSpec;
  loader: LoaderVerdict;
  exporter: ExporterVerdict;
}> {
  return specs.map((fixture) => {
    const root = mkdtempSync(join(tmpdir(), "go-loader-parity-"));
    try {
      const loader = runLoader(fixture, root);
      const exporter = runExporter(fixture, root);
      return { spec: fixture, loader, exporter };
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

function assertParity(fixture: FixtureSpec): void {
  const [result] = runParity([fixture]);
  const { loader, exporter } = result;
  expect(exporter.verdict, `${fixture.label}: the exporter verdict`).toBe(fixture.expected);
  expect(
    loader.verdict,
    `${fixture.label}: the loader verdict (exit ${loader.exitCode}, stderr: ${loader.stderr.slice(-300)})`,
  ).toBe(fixture.expected);
  expect(loader.verdict, `${fixture.label}: the readers must agree`).toBe(exporter.verdict);
  // The published pair follows the exporter main rule: the newest valid
  // snapshot when one exists, else the frozen table values.
  const published: [string, string] = exporter.newest ?? [FROZEN.source, FROZEN.retrieved];
  if (fixture.expected === "accept") {
    expect(exporter.valid, `${fixture.label}: the valid snapshot`).toEqual([
      GO_CATALOG_URL,
      fixture.fetchedAt,
    ]);
    expect(published, `${fixture.label}: the published snapshot source`).toEqual([
      GO_CATALOG_URL,
      fixture.fetchedAt,
    ]);
    expect(loader.usd, `${fixture.label}: the priced cost`).toBe(0.015);
    expect(loader.sha256, `${fixture.label}: the priced hash`).toBe(nodeSha(fixture.rawBody));
    expect(loader.unchanged, `${fixture.label}: an accepted snapshot replaces the score`).toBe(false);
  } else {
    expect(exporter.valid, `${fixture.label}: the exporter refuses the snapshot`).toBeNull();
    expect(exporter.newest, `${fixture.label}: no snapshot feeds the publication`).toBeNull();
    expect(published, `${fixture.label}: the frozen fallback holds`).toEqual([
      FROZEN.source,
      FROZEN.retrieved,
    ]);
    expect(loader.exitCode, `${fixture.label}: the loader exit code`).toBe(4);
    expect(loader.stderr, `${fixture.label}: the loader error token`).toContain("GO_SNAPSHOT_ERROR");
    expect(loader.unchanged, `${fixture.label}: the prior score stays byte-identical`).toBe(true);
  }
}

describe("loader and exporter snapshot verdict parity (fix round 5)", () => {
  for (const fixture of FIXTURES) {
    it(fixture.label, () => assertParity(fixture), 120_000);
  }

  it("the parity helper compares the verdicts of a fixture list", () => {
    const subset = FIXTURES.filter((fixture) =>
      fixture.label.startsWith("table sha256") || fixture.label.startsWith("table escaped lone surrogate"),
    );
    expect(subset).toHaveLength(2);
    const results = runParity(subset);
    expect(results.map((r) => [r.spec.expected, r.loader.verdict, r.exporter.verdict])).toEqual([
      ["reject", "reject", "reject"],
      ["accept", "accept", "accept"],
    ]);
  }, 180_000);
});

/** Runs the full exporter main in a staged tree and reads its publication. */
function exportMainPricing(spec: FixtureSpec): { source: string; retrieved: string } {
  const root = mkdtempSync(join(tmpdir(), "go-parity-main-"));
  try {
    const harness = join(root, "harness");
    mkdirSync(join(harness, "tests"), { recursive: true });
    mkdirSync(join(root, "docs", "assets", "data"), { recursive: true });
    const artifacts = join(root, "runs", "one", "artifacts");
    mkdirSync(artifacts, { recursive: true });
    copyFileSync(join(H, "export-site-data.py"), join(harness, "export-site-data.py"));
    copyFileSync(join(H, "go-pricing.json"), join(harness, "go-pricing.json"));
    copyFileSync(join(H, "tests", "criteria.ts"), join(harness, "tests", "criteria.ts"));
    writeFileSync(join(artifacts, spec.fileName), spec.envelope);
    const result = spawnSync("python3", ["-I", join(harness, "export-site-data.py")], {
      cwd: root,
      encoding: "utf8",
      timeout: 120_000,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: root },
    });
    expect(result.status, `the exporter main failed: ${result.stderr.slice(-500)}`).toBe(0);
    const payload = JSON.parse(
      readFileSync(join(root, "docs", "assets", "data", "benchmark.json"), "utf8"),
    ) as { pricing: { source: string; retrieved: string } };
    return payload.pricing;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("exporter main publication for parity fixtures", () => {
  const escaped = FIXTURES.find((fixture) => fixture.label.startsWith("table escaped lone surrogate"));
  const mismatch = FIXTURES.find((fixture) => fixture.label.startsWith("table sha256"));
  if (!escaped || !mismatch) throw new Error("parity fixtures are missing");

  it("publishes the snapshot url and fetched_at for an escaped lone surrogate body", () => {
    const pricing = exportMainPricing(escaped);
    expect(pricing.source).toBe(GO_CATALOG_URL);
    expect(pricing.retrieved).toBe(DATE);
    expect(pricing.source).not.toBe(FROZEN.source);
  }, 180_000);

  it("keeps the frozen source and retrieved for a sha256 mismatch", () => {
    const pricing = exportMainPricing(mismatch);
    expect(pricing.source).toBe(FROZEN.source);
    expect(pricing.retrieved).toBe(FROZEN.retrieved);
  }, 180_000);
});
