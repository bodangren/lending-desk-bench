import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { parsePublicCatalog, type NormalizedGoCatalog } from "../../go-catalog";
import { GO_CATALOG_URL } from "../../go-cost";
import { cliEnv, DAILY_CATALOG_BODY, readFetchLog, RUN_CATALOG_BODY, SERVED_FILE, writeTempFile } from "./go-catalog-fixtures";

/**
 * Phase 4 Red of the public Go catalog track (go_catalog_20261203).
 *
 * The file holds the `checkRunEligibility` unit cases, the price-lexeme
 * bounds, and the spawned CLI tests for `go-catalog.ts preflight`,
 * `go-catalog.ts public-list`, and `daily-pick.ts --public-catalog`
 * (test-strategy section 10.2). The stubbed fetch runs through the
 * `fetch-stub.mjs` preload; no test touches the network. The new-export and
 * new-CLI cases use dynamic `import()` and spawn paths, so the guard cases
 * still run at the phase base.
 */

const HARNESS = resolve(import.meta.dirname, "../..");
const SERVED_TEXT = readFileSync(SERVED_FILE, "utf8");
const UNIT_SERVED = new Set(["beam-free", "deepseek-v4.1-flash"]);

function makeTempTree(): string {
  return mkdtempSync(join(tmpdir(), "go-eligibility-"));
}

type CatalogModule = {
  checkRunEligibility?: (modelId: string, catalog: NormalizedGoCatalog, servedIds: Set<string>) => {
    runnable: boolean;
    reason: string | null;
  };
};

async function loadEligibility(): Promise<NonNullable<CatalogModule["checkRunEligibility"]>> {
  const mod = (await import("../../go-catalog")) as unknown as CatalogModule;
  expect(typeof mod.checkRunEligibility, "harness/go-catalog.ts does not export checkRunEligibility").toBe("function");
  return mod.checkRunEligibility!;
}

function fixtureBody(edit: (doc: { object: string; data: Array<Record<string, unknown>> }) => void): string {
  const doc = JSON.parse(RUN_CATALOG_BODY) as { object: string; data: Array<Record<string, unknown>> };
  edit(doc);
  return JSON.stringify(doc);
}

function row(doc: { data: Array<Record<string, unknown>> }, id: string): Record<string, unknown> {
  const found = doc.data.find((entry) => entry["id"] === id);
  if (!found) throw new Error(`fixture row ${id} is missing`);
  return found;
}

function captureErrors<T>(run: () => T): { result: T; lines: string[] } {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const result = run();
    lines.push(...spy.mock.calls.map((args) => args.map(String).join(" ")));
    return { result, lines };
  } finally {
    spy.mockRestore();
  }
}

describe("checkRunEligibility", () => {
  const catalog = parsePublicCatalog(RUN_CATALOG_BODY);

  it("accepts a priced chat model that both catalogs hold", async () => {
    const check = await loadEligibility();
    expect(check("deepseek-v4.1-flash", catalog, UNIT_SERVED)).toStrictEqual({ runnable: true, reason: null });
  });

  it("accepts the opencode-go/ prefixed id", async () => {
    const check = await loadEligibility();
    expect(check("opencode-go/deepseek-v4.1-flash", catalog, UNIT_SERVED)).toStrictEqual({ runnable: true, reason: null });
  });

  it("accepts a zero-price free model", async () => {
    const check = await loadEligibility();
    expect(check("beam-free", catalog, UNIT_SERVED)).toStrictEqual({ runnable: true, reason: null });
  });

  it("rejects an id that only the served list holds", async () => {
    const check = await loadEligibility();
    const result = check("mimo-v2.5", catalog, UNIT_SERVED);
    expect(result.runnable).toBe(false);
    expect(result.reason).not.toBeNull();
    expect(result.reason!.length).toBeGreaterThan(0);
  });

  it("rejects a model the public catalog rejected for a bad price", async () => {
    const check = await loadEligibility();
    const body = fixtureBody((doc) => {
      ((row(doc, "deepseek-v4.1-flash").cost as { text: { input: { price: number } } }).text.input).price = -1;
    });
    const rejected = captureErrors(() => parsePublicCatalog(body)).result;
    const result = check("deepseek-v4.1-flash", rejected, UNIT_SERVED);
    expect(result.runnable).toBe(false);
    expect(result.reason).not.toBeNull();
    expect(result.reason!.length).toBeGreaterThan(0);
  });

  it("rejects a priced model that the served list does not hold", async () => {
    const check = await loadEligibility();
    const result = check("grok-4.7", catalog, UNIT_SERVED);
    expect(result.runnable).toBe(false);
    expect(result.reason).not.toBeNull();
  });

  it("gives the absent, rejected, and unserved reasons different text", async () => {
    const check = await loadEligibility();
    const body = fixtureBody((doc) => {
      ((row(doc, "deepseek-v4.1-flash").cost as { text: { input: { price: number } } }).text.input).price = -1;
    });
    const rejected = captureErrors(() => parsePublicCatalog(body)).result;
    const absent = check("mimo-v2.5", catalog, UNIT_SERVED).reason;
    const badPrice = check("deepseek-v4.1-flash", rejected, UNIT_SERVED).reason;
    const unserved = check("grok-4.7", catalog, UNIT_SERVED).reason;
    for (const reason of [absent, badPrice, unserved]) {
      expect(reason).not.toBeNull();
      expect(reason!.length).toBeGreaterThan(0);
    }
    expect(new Set([absent, badPrice, unserved]).size).toBe(3);
  });

  it("never prices a decision or embedding id", async () => {
    const check = await loadEligibility();
    expect(check("gpt-6-luna-decision", catalog, UNIT_SERVED).runnable).toBe(false);
    expect(check("text-embedding-3-small", catalog, UNIT_SERVED).runnable).toBe(false);
  });

  it("rejects every model against an empty served set", async () => {
    const check = await loadEligibility();
    for (const id of ["beam-free", "deepseek-v4.1-flash", "grok-4.7"]) {
      const result = check(id, catalog, new Set());
      expect(result.runnable).toBe(false);
      expect(result.reason).not.toBeNull();
    }
  });

  it("matches ids exactly and never by substring", async () => {
    const check = await loadEligibility();
    expect(check("deepseek-v4.1", catalog, UNIT_SERVED).runnable).toBe(false);
    expect(check("deepseek", catalog, UNIT_SERVED).runnable).toBe(false);
    expect(check("glm-5.3", catalog, UNIT_SERVED).runnable).toBe(false);
  });

  it("treats the absent ids toString and constructor as absent models, with the catalog reason", async () => {
    const check = await loadEligibility();
    for (const id of ["toString", "constructor"]) {
      // The served set holds the id itself, so a mutant that treats an
      // inherited function as a model would flip the verdict to runnable.
      const result = check(id, catalog, new Set([id, ...UNIT_SERVED]));
      expect(result.runnable, `the inherited key ${id} must not become a model`).toBe(false);
      expect(result.reason).toBe(`model ${id} is absent from the public priced chat catalog`);
    }
  });

  it("keeps a valid model eligible when an unrelated model has a bad price", async () => {
    const check = await loadEligibility();
    const body = fixtureBody((doc) => {
      ((row(doc, "grok-4.7").cost as { text: { input: { price: number } } }).text.input).price = -1;
    });
    const { result, lines } = captureErrors(() => parsePublicCatalog(body));
    const rejectionLines = lines.filter((line) => line.startsWith("go-catalog: rejecting model="));
    expect(rejectionLines).toEqual([expect.stringMatching(/^go-catalog: rejecting model=grok-4\.7 reason=.+$/)]);
    expect(check("deepseek-v4.1-flash", result, UNIT_SERVED)).toStrictEqual({ runnable: true, reason: null });
  });
});

describe("price lexeme bounds", () => {
  function bodyWithLexeme(from: string, to: string): string {
    const body = fixtureBody(() => {});
    if (!body.includes(from)) throw new Error(`the fixture body lost the marker ${from}`);
    return body.replace(from, to);
  }

  function rejectReason(body: string, id: string): string | undefined {
    const { result } = captureErrors(() => parsePublicCatalog(body));
    const entry = result.rejected.find((row) => row.id === id);
    return entry?.reason;
  }

  it("rejects the overflow lexeme 1e308", () => {
    const body = bodyWithLexeme('"price":0.15', '"price":1e308');
    const { result } = captureErrors(() => parsePublicCatalog(body));
    expect(Object.hasOwn(result.models, "deepseek-v4.1-flash")).toBe(false);
    expect(result.rejected.map((row) => row.id)).toContain("deepseek-v4.1-flash");
    expect(rejectReason(body, "deepseek-v4.1-flash")!.length).toBeGreaterThan(0);
  });

  it("rejects the underflow lexeme 1e-400", () => {
    const body = bodyWithLexeme('"price":0.15', '"price":1e-400');
    const { result } = captureErrors(() => parsePublicCatalog(body));
    expect(Object.hasOwn(result.models, "deepseek-v4.1-flash")).toBe(false);
    expect(result.rejected.map((row) => row.id)).toContain("deepseek-v4.1-flash");
    expect(rejectReason(body, "deepseek-v4.1-flash")!.length).toBeGreaterThan(0);
  });

  it("accepts the boundary lexemes 1e-300 and 1e6 and zero", () => {
    for (const lexeme of ["1e-300", "1e6"]) {
      const body = bodyWithLexeme('"price":0.15', `"price":${lexeme}`);
      const { result } = captureErrors(() => parsePublicCatalog(body));
      expect(Object.hasOwn(result.models, "deepseek-v4.1-flash"), `the lexeme ${lexeme} must price`).toBe(true);
      expect(result.models["deepseek-v4.1-flash"].rates.input).toBe(Number(lexeme));
    }
    expect(Object.hasOwn(parsePublicCatalog(RUN_CATALOG_BODY).models, "beam-free")).toBe(true);
  });
});

/** Spawns one `npx tsx go-catalog.ts ...` call with a scrubbed environment. */
function spawnGoCli(args: string[], opts: { home: string; fetchMode?: string; fetchBody?: string; fetchLog?: string }) {
  return spawnSync("npx", ["tsx", "go-catalog.ts", ...args], {
    cwd: HARNESS,
    env: cliEnv({ home: opts.home, fetchMode: opts.fetchMode, fetchBody: opts.fetchBody, fetchLog: opts.fetchLog }),
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

describe("go-catalog.ts preflight CLI", () => {
  it("fetches once, writes one snapshot, and gates the model call on success", async () => {
    const dir = makeTempTree();
    try {
      const runDir = join(dir, "artifacts");
      const fetchLog = join(dir, "fetch.log");
      const result = spawnGoCli(
        ["preflight", "--model", "deepseek-v4.1-flash", "--run-dir", runDir, "--served-file", SERVED_FILE],
        { home: dir, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog },
      );
      expect(result.status, `stderr: ${result.stderr.slice(-400)}`).toBe(0);
      const calls = readFetchLog(fetchLog);
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe(GO_CATALOG_URL);
      expect(calls[0].auth).toBe(false);
      const files = readdirSync(runDir).filter((name) => name.startsWith("go-catalog-") && name.endsWith(".json"));
      expect(files).toHaveLength(1);
      const envelope = JSON.parse(readFileSync(join(runDir, files[0]), "utf8")) as Record<string, unknown>;
      expect(envelope.raw_body).toBe(RUN_CATALOG_BODY);
      expect(envelope.sha256).toBe(createHash("sha256").update(RUN_CATALOG_BODY, "utf8").digest("hex"));
      expect(envelope.url).toBe(GO_CATALOG_URL);
      // The model-call gate: a wrapper only reaches the stub when preflight succeeds.
      const marker = join(dir, "model-started");
      const wrapped = spawnSync("bash", [
        "-c",
        `npx tsx go-catalog.ts preflight --model deepseek-v4.1-flash --run-dir ${runDir} --served-file ${SERVED_FILE} && echo started > ${marker}`,
      ], { cwd: HARNESS, env: cliEnv({ home: dir, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog: join(dir, "fetch2.log") }), encoding: "utf8", timeout: 120_000 });
      expect(wrapped.status).toBe(0);
      expect(existsSync(marker)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  // The failure matrix is spelled out below without a table-driven indirection.
  const matrix: Array<[string, (dir: string) => { args: string[]; fetchMode?: string; fetchBody?: string }]> = [
    ["HTTP 404", (dir) => ({ args: preflightArgs(dir, "deepseek-v4.1-flash", servedCopy(dir)), fetchMode: "status:404" })],
    ["a malformed envelope", (dir) => ({ args: preflightArgs(dir, "deepseek-v4.1-flash", servedCopy(dir)), fetchBody: "not json" })],
    ["an empty list", (dir) => ({ args: preflightArgs(dir, "deepseek-v4.1-flash", servedCopy(dir)), fetchBody: '{"object":"list","data":[]}' })],
    ["a requested model that is absent", (dir) => ({ args: preflightArgs(dir, "mimo-v2.5", servedCopy(dir)) })],
    ["a requested model with a bad price", (dir) => ({ args: preflightArgs(dir, "grok-4.7", servedCopy(dir)), fetchBody: badGrokBody() })],
    ["a requested model that is unserved", (dir) => ({ args: preflightArgs(dir, "grok-4.7", servedCopy(dir)) })],
    ["a served file that is missing", (dir) => ({ args: preflightArgs(dir, "deepseek-v4.1-flash", join(dir, "missing-served.txt")) })],
    ["a served file that is empty", (dir) => ({ args: preflightArgs(dir, "deepseek-v4.1-flash", emptyFile(dir)) })],
    ["a served file with only other-provider lines", (dir) => ({ args: preflightArgs(dir, "deepseek-v4.1-flash", otherProvidersFile(dir)) })],
    ["a snapshot write failure", (dir) => ({ args: preflightArgs(blockedRunDir(dir), "deepseek-v4.1-flash", servedCopy(dir)) })],
  ];

  function preflightArgs(dir: string, model: string, served: string): string[] {
    return ["preflight", "--model", model, "--run-dir", join(dir, "artifacts"), "--served-file", served];
  }

  function servedCopy(dir: string): string {
    return writeTempFile(dir, "served.txt", SERVED_TEXT);
  }

  function emptyFile(dir: string): string {
    return writeTempFile(dir, "served-empty.txt", "");
  }

  function otherProvidersFile(dir: string): string {
    return writeTempFile(dir, "served-other.txt", "console-anthropic/claude-x\nconsole-openai/gpt-x\n");
  }

  function blockedRunDir(dir: string): string {
    const blocked = join(dir, "blocked");
    writeFileSync(blocked, "a regular file\n");
    return join(blocked, "artifacts");
  }

  function badGrokBody(): string {
    return fixtureBody((doc) => {
      ((row(doc, "grok-4.7").cost as { text: { input: { price: number } } }).text.input).price = -1;
    });
  }

  for (const [label, make] of matrix) {
    it(`exits 2 with GO_RUN_PREFLIGHT_ERROR for ${label} and never writes a snapshot`, async () => {
      const dir = makeTempTree();
      try {
        const { args, fetchMode, fetchBody } = make(dir);
        const fetchLog = join(dir, "fetch.log");
        const result = spawnGoCli(args, { home: dir, fetchMode, fetchBody, fetchLog });
        expect(result.status, `stderr: ${result.stderr.slice(-400)} stdout: ${result.stdout.slice(-400)}`).toBe(2);
        expect(result.stderr + result.stdout).toContain("GO_RUN_PREFLIGHT_ERROR");
        const runDir = args[args.indexOf("--run-dir") + 1];
        const snapshots = existsSync(runDir)
          ? readdirSync(runDir).filter((name) => name.startsWith("go-catalog-") && name.endsWith(".json"))
          : [];
        expect(snapshots, "a failed preflight must not write a snapshot").toEqual([]);
        // The model-call stub never runs behind a failed preflight.
        const marker = join(dir, "model-started");
        spawnSync("bash", ["-c", `npx tsx go-catalog.ts ${args.map((a) => JSON.stringify(a)).join(" ")} && echo started > ${marker}`], {
          cwd: HARNESS,
          env: cliEnv({ home: dir, fetchMode, fetchBody, fetchLog: join(dir, "fetch2.log") }),
          encoding: "utf8",
          timeout: 120_000,
        });
        expect(existsSync(marker), `the model call ran behind ${label}`).toBe(false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 180_000);
  }

  it("rejects a missing, empty, or path-traversal model argument with exit 2", async () => {
    const dir = makeTempTree();
    try {
      const served = writeTempFile(dir, "served.txt", SERVED_TEXT);
      const cases: Array<[string, string[]]> = [
        ["missing --model", ["preflight", "--run-dir", join(dir, "a"), "--served-file", served]],
        ["empty --model", ["preflight", "--model", "", "--run-dir", join(dir, "b"), "--served-file", served]],
        ["path traversal --model", ["preflight", "--model", "../x", "--run-dir", join(dir, "c"), "--served-file", served]],
      ];
      for (const [label, args] of cases) {
        const result = spawnGoCli(args, { home: dir });
        expect(result.status, `${label} must exit 2: ${result.stderr.slice(-200)}`).toBe(2);
        expect(result.stderr + result.stdout).toContain("GO_RUN_PREFLIGHT_ERROR");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("aborts a never-resolving fetch and never starts the model", async () => {
    const dir = makeTempTree();
    try {
      const served = writeTempFile(dir, "served.txt", SERVED_TEXT);
      const fetchLog = join(dir, "fetch.log");
      const marker = join(dir, "model-started");
      const result = spawnSync("bash", [
        "-c",
        `npx tsx go-catalog.ts preflight --model deepseek-v4.1-flash --run-dir ${join(dir, "artifacts")} --served-file ${served} && echo started > ${marker}`,
      ], { cwd: HARNESS, env: cliEnv({ home: dir, fetchMode: "hang", fetchLog }), encoding: "utf8", timeout: 120_000 });
      expect(result.status, "a hanging fetch must not exit 0").toBe(2);
      expect(result.stderr + result.stdout).toContain("GO_RUN_PREFLIGHT_ERROR");
      expect(existsSync(marker), "the model must not start behind a hanging fetch").toBe(false);
      expect(existsSync(join(dir, "artifacts", "go-catalog-2026-12-04.json"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});

describe("go-catalog.ts public-list CLI", () => {
  it("writes the envelope with the stub body and no credential", async () => {
    const dir = makeTempTree();
    try {
      const output = join(dir, "out.json");
      const fetchLog = join(dir, "fetch.log");
      const result = spawnGoCli(["public-list", "--output", output], { home: dir, fetchMode: "ok", fetchBody: RUN_CATALOG_BODY, fetchLog });
      expect(result.status, `stderr: ${result.stderr.slice(-400)}`).toBe(0);
      const envelope = JSON.parse(readFileSync(output, "utf8")) as Record<string, unknown>;
      expect(Object.keys(envelope).sort()).toEqual(["fetched_at", "raw_body", "sha256", "url"]);
      expect(envelope.raw_body).toBe(RUN_CATALOG_BODY);
      expect(envelope.url).toBe(GO_CATALOG_URL);
      const calls = readFetchLog(fetchLog);
      expect(calls).toHaveLength(1);
      expect(calls[0].auth).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  const FAILURE_BODIES: Array<[string, string, string | undefined]> = [
    ["HTTP 404", "status:404", undefined],
    ["a malformed envelope", "ok", "not json"],
    ["an empty list", "ok", '{"object":"list","data":[]}'],
  ];

  for (const [label, mode, fetchBody] of FAILURE_BODIES) {
    it(`exits non-zero for ${label}, keeps a prior output file, and leaves no file on a first run`, async () => {
      const dir = makeTempTree();
      try {
        const prior = join(dir, "prior.json");
        writeFileSync(prior, '{"prior": true}\n');
        const failed = spawnGoCli(["public-list", "--output", prior], { home: dir, fetchMode: mode, fetchBody });
        expect(failed.status, `${label} must fail`).not.toBe(0);
        expect(readFileSync(prior, "utf8"), "a prior output file must keep its bytes").toBe('{"prior": true}\n');
        const fresh = join(dir, "fresh.json");
        const first = spawnGoCli(["public-list", "--output", fresh], { home: dir, fetchMode: mode, fetchBody });
        expect(first.status, `${label} must fail`).not.toBe(0);
        expect(existsSync(fresh), "a first failed run must leave no output file").toBe(false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 120_000);
  }
});

describe("daily-pick.ts --public-catalog", () => {
  const DATE = "2026-12-04";
  const CHAT_IDS = ["beam-free", "deepseek-v4.1-flash", "grok-4.7", "no-table-9", "unpriced-a", "unpriced-b", "unpriced-c"];
  const UNPRICED = ["unpriced-a", "unpriced-b", "unpriced-c"];
  const UNSERVED = ["grok-4.7"];
  const DAILY_SERVED = [
    "opencode-go/beam-free",
    "opencode-go/deepseek-v4.1-flash",
    "opencode-go/no-table-9",
    "console-anthropic/claude-x",
    "",
  ].join("\n");

  function spawnPick(args: string[], dir: string): ReturnType<typeof spawnSync> {
    return spawnSync("npx", ["tsx", "daily-pick.ts", ...args], {
      cwd: HARNESS,
      env: cliEnv({ home: dir }),
      encoding: "utf8",
      timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024,
    });
  }

  function setup(dir: string): { envelope: string; served: string; runsRoot: string; dayDir: string } {
    const body = JSON.parse(DAILY_CATALOG_BODY) as { object: string; data: Array<Record<string, unknown>> };
    const rawBody = JSON.stringify(body);
    const envelope = writeTempFile(dir, "public-catalog.json", JSON.stringify({
      url: GO_CATALOG_URL,
      fetched_at: "2026-12-04T10:00:00.000Z",
      sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
      raw_body: rawBody,
    }));
    const served = writeTempFile(dir, "served.txt", `${DAILY_SERVED}\n`);
    const runsRoot = join(dir, "runs");
    mkdirSync(runsRoot);
    const dayDir = join(dir, "daily");
    mkdirSync(dayDir);
    return { envelope, served, runsRoot, dayDir };
  }

  it("derives live, unpriced, gone, and unservable from the raw rows and keeps the output fields", async () => {
    const dir = makeTempTree();
    try {
      const { envelope, served, runsRoot, dayDir } = setup(dir);
      const result = spawnPick(
        ["--public-catalog", envelope, "--served", served, "--date", DATE, "--runs-root", runsRoot, "--day-dir", dayDir],
        dir,
      );
      expect([0, 3], `exit ${result.status}: ${result.stderr.slice(-400)}`).toContain(result.status);
      const output = JSON.parse(result.stdout) as {
        counts: Record<string, unknown>;
        excluded: Record<string, string[]>;
        model?: string | null;
      };
      expect(output.counts.live).toBe(CHAT_IDS.length);
      expect(output.excluded.unpriced).toEqual(UNPRICED);
      const pricing = JSON.parse(readFileSync(resolve(HARNESS, "go-pricing.json"), "utf8")) as {
        models: Record<string, unknown>;
      };
      const gone = Object.keys(pricing.models).filter((id) => !CHAT_IDS.includes(id)).sort((a, b) => (a < b ? -1 : 1));
      expect(output.excluded.gone).toEqual(gone);
      expect(output.excluded.unservable).toEqual(UNSERVED);
      expect(output.excluded).toHaveProperty("this_week");
      expect(output.counts).toHaveProperty("candidates");
      expect(output.counts).toHaveProperty("eligible");
      expect(output.counts).toHaveProperty("untested");
      expect(output.model).not.toBe("no-table-9");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("rejects the old --catalog flag with a fault", async () => {
    const dir = makeTempTree();
    try {
      const { served, runsRoot, dayDir } = setup(dir);
      const oldCatalog = writeTempFile(dir, "old-catalog.json", JSON.stringify({ live: ["deepseek-v4.1-flash"] }));
      const result = spawnPick(["--catalog", oldCatalog, "--served", served, "--date", DATE, "--runs-root", runsRoot, "--day-dir", dayDir], dir);
      expect(result.status, "the old --catalog flag must not work").not.toBe(0);
      expect(result.stderr).toMatch(/daily-pick: /);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("exits non-zero when --public-catalog is missing", async () => {
    const dir = makeTempTree();
    try {
      const { served, runsRoot, dayDir } = setup(dir);
      const result = spawnPick(["--served", served, "--date", DATE, "--runs-root", runsRoot, "--day-dir", dayDir], dir);
      expect(result.status).not.toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
