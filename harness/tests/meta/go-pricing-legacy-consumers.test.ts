import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { GO_CATALOG_URL, loadPricing, patchScoreGo } from "../../go-cost";

/**
 * Phase 4 Red, frozen-table consumer cases of the public Go catalog track
 * (go_catalog_20261203, test-strategy section 10.4).
 *
 * `go-cost.test.ts` keeps its own frozen-table assertions; the guards here
 * pin the call forms that task 4.4 must not break. The daily-pick freePrice
 * cases drive the real `daily-pick.ts` refill path through a synthetic price
 * table and a board fixture. The export-site-data rule has no behavior seam
 * without staging the whole site pipeline, so its case is an ARTIFACT: source
 * pin, which test-strategy section 1 permits when no behavior seam exists.
 * No case touches the network.
 */

const HARNESS = resolve(import.meta.dirname, "../..");
const DATE = "2026-12-04";

function makeTempTree(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe("go-cost frozen call forms", () => {
  it("keeps loadPricing, the explicit loaded object, and patchScoreGo working", () => {
    const loaded = loadPricing();
    expect(loaded.pricing.schema).toBe(1);
    const dir = makeTempTree("go-legacy-consumer-");
    try {
      const scorePath = join(dir, "score.json");
      writeFileSync(scorePath, JSON.stringify({
        total: 71.2,
        model: "opencode-go/mimo-v2.5",
        usage: { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 },
      }));
      const go = patchScoreGo(scorePath, loaded);
      expect(go.usd).toBe(0.14);
      const written = JSON.parse(readFileSync(scorePath, "utf8")) as { total: number; go: { usd: number | null } };
      expect(written.total).toBe(71.2);
      expect(written.go.usd).toBe(0.14);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

type PickResult = { status: number; output: { model: string | null; reason: string; counts: Record<string, unknown>; excluded: Record<string, string[]> } | null; stdout: string; stderr: string };

/**
 * Runs `daily-pick.ts` with a synthetic price table whose only D26-relevant
 * model is `grok-4.7` at ten requests a month, so the high-use pick is empty
 * and the refill path reads the board. The board entry carries a dated run id,
 * so the refill reaches the freePrice check.
 */
function runPick(dir: string, opts: { specRates: { input: number; output: number; cacheRead: number; cacheWrite: number }; publicRows: Array<Record<string, unknown>> }): PickResult {
  const pricing = join(dir, "go-pricing.json");
  writeFileSync(pricing, JSON.stringify({
    schema: 1,
    source: "synthetic",
    retrieved: "2026-10-17",
    provider: "opencode-go",
    pick_min_requests_per_month: 7000,
    deepseek_rate: "off-peak",
    apis: { "openai-completions": { baseUrl: "https://example.invalid" } },
    aliases: {},
    models: {
      "grok-4.7": {
        name: "grok-4.7", api: "openai-completions", high_usage: true, batch: true,
        requests_per_month: 10, monthly_usage_usd: 15,
        rates: opts.specRates, tiers: [],
      },
      // The sponge model keeps `gone` from naming grok-4.7 when the public
      // file omits it, and it never becomes a pick candidate at ten requests.
      "sponge-1": {
        name: "sponge-1", api: "openai-completions", high_usage: true, batch: true,
        requests_per_month: 10, monthly_usage_usd: 15,
        rates: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 }, tiers: [],
      },
    },
  }));
  const rawBody = JSON.stringify({ object: "list", data: opts.publicRows });
  const publicCatalog = join(dir, "public-catalog.json");
  writeFileSync(publicCatalog, JSON.stringify({
    url: GO_CATALOG_URL,
    fetched_at: "2026-12-04T10:00:00.000Z",
    sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
    raw_body: rawBody,
  }));
  const served = join(dir, "served.txt");
  const servedIds = opts.publicRows.map((row) => row["id"]).filter((id): id is string => typeof id === "string");
  writeFileSync(served, `${servedIds.map((id) => `opencode-go/${id}`).join("\n")}\n`);
  const board = join(dir, "board.json");
  writeFileSync(board, JSON.stringify({
    models: [{ id: "grok-4.7", provider_model: "opencode-go/grok-4.7", repeats: { runs: ["a-grok-4-7-2026w40-r1"] } }],
    history: { models: [{ id: "grok-4.7" }] },
  }));
  const runsRoot = join(dir, "runs");
  const dayDir = join(dir, "daily");
  mkdirSync(runsRoot);
  mkdirSync(dayDir);
  const result = spawnSync("npx", ["tsx", "daily-pick.ts", "--public-catalog", publicCatalog, "--served", served, "--date", DATE, "--runs-root", runsRoot, "--day-dir", dayDir, "--pricing", pricing, "--board", board], {
    cwd: HARNESS,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: dir, LANG: "C.UTF-8" },
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  let output: PickResult["output"] = null;
  try {
    output = JSON.parse(result.stdout) as PickResult["output"];
  } catch {
    output = null;
  }
  return { status: result.status ?? 99, output, stdout: result.stdout, stderr: result.stderr };
}

function pricedRow(id: string, input: number, output: number): Record<string, unknown> {
  return {
    id, object: "model", type: "chat",
    cost: { text: { input: { price: input, cache: { read: 0 } }, output: { price: output } } },
    go: { monthly_usage: { go: 15 } },
  };
}

describe("daily-pick freePrice", () => {
  it("makes a frozen-paid model free when the public catalog prices it at zero", () => {
    const dir = makeTempTree("go-freepick-zero-");
    try {
      const result = runPick(dir, {
        specRates: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 },
        publicRows: [pricedRow("grok-4.7", 0, 0), pricedRow("sponge-1", 0.1, 0.2)],
      });
      expect(result.status, `stderr: ${result.stderr.slice(-400)}`).toBe(0);
      expect(result.output?.model).toBe("grok-4.7");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("keeps a frozen-free model paid when the public catalog prices it above zero", () => {
    const dir = makeTempTree("go-freepick-paid-");
    try {
      const result = runPick(dir, {
        specRates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        publicRows: [pricedRow("grok-4.7", 0.1, 0.2), pricedRow("sponge-1", 0.1, 0.2)],
      });
      expect(result.status, `stdout: ${result.stdout.slice(-400)}`).toBe(3);
      expect(result.output?.model).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("never refills a model the public catalog no longer lists", () => {
    // A model absent from the public file is gone and blocked, so the refill
    // must yield none even when the frozen table prices it free. This case
    // fails when the gone rule stops blocking the refill.
    const dir = makeTempTree("go-freepick-gone-");
    try {
      const result = runPick(dir, {
        specRates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        publicRows: [pricedRow("sponge-1", 0.1, 0.2)],
      });
      expect(result.output?.model).not.toBe("grok-4.7");
      expect(result.output?.excluded.gone).toContain("grok-4.7");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("ARTIFACT: export-site-data pricing source", () => {
  it("publishes pricing.source and pricing.retrieved from run snapshots with a frozen fallback", () => {
    const source = readFileSync(resolve(HARNESS, "export-site-data.py"), "utf8");
    expect(source, "the pricing payload must read go-catalog-*.json snapshots").toMatch(/go-catalog-/);
    expect(source, "the snapshot selection must compare fetched_at").toMatch(/fetched_at/);
    expect(source, "the snapshot selection must name the snapshot url").toMatch(/url/);
    expect(source, "the payload must keep the frozen source and retrieved as the fallback").toMatch(/retrieved/);
  });
});
