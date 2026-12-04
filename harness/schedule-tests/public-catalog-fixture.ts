import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

/**
 * Catalog fixture of the schedule tests (go_catalog_20261203, test-strategy
 * section 10.5). The daily job reads a public catalog envelope
 * `{url, fetched_at, sha256, raw_body}`; this helper builds one from a list
 * of live chat ids. An id in `unpriced` gets a missing input price, so the
 * public parser rejects its price and the selector lists it as unpriced. The
 * old `{ live: [...] }` file held no prices; the unpriced list keeps the same
 * meaning for an id that the price table does not hold.
 */
export function publicCatalogObject(live: string[], opts: { unpriced?: string[] } = {}): Record<string, unknown> {
  const unpriced = new Set(opts.unpriced ?? []);
  const data = live.map((id) => ({
    id,
    type: "chat",
    cost: {
      text: unpriced.has(id)
        ? { input: { price: null }, output: { price: 2 } }
        : { input: { price: 1 }, output: { price: 2 } },
    },
  }));
  const rawBody = JSON.stringify({ object: "list", data });
  return {
    url: "https://opencode.ai/inference/go/v1/models",
    fetched_at: "2026-12-04T10:00:00.000Z",
    sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
    raw_body: rawBody,
  };
}

export function publicCatalogJson(live: string[], opts: { unpriced?: string[] } = {}): string {
  return JSON.stringify(publicCatalogObject(live, opts));
}

/**
 * Rewrites the prices of a catalog envelope file from a frozen price table, so
 * a public price matches the frozen price of the same model (rates, cache
 * rates, and token tiers). A row that the table does not name keeps its
 * price, and a row without a valid price stays that way. The retest cases
 * need this: a public price now decides free or paid, so a fixture that
 * lists a frozen-free model must list it free.
 */
export function mirrorFrozenPrices(catalogPath: string, pricingPath: string): void {
  const envelope = JSON.parse(readFileSync(catalogPath, "utf8")) as { raw_body: string } & Record<string, unknown>;
  const body = JSON.parse(envelope.raw_body) as { data: Array<Record<string, any>> };
  const table = (JSON.parse(readFileSync(pricingPath, "utf8")) as { models?: Record<string, any> }).models ?? {};
  for (const row of body.data) {
    const spec = Object.hasOwn(table, row.id) ? table[row.id] : undefined;
    const text = row.cost?.text;
    if (!spec || typeof spec.rates !== "object" || spec.rates === null || !text || typeof text.input?.price !== "number") continue;
    const rates = spec.rates;
    text.input = { price: rates.input, cache: { read: rates.cacheRead, write: rates.cacheWrite } };
    text.output = { price: rates.output };
    const tiers = Array.isArray(spec.tiers) ? spec.tiers : [];
    if (tiers.length > 0) {
      text.input.overrides = tiers.map((tier: any) => ({
        when: { context: { gt: tier.inputTokensAbove ?? 0 } },
        price: tier.input,
        cache: { read: tier.cacheRead, write: tier.cacheWrite },
      }));
      text.output.overrides = tiers.map((tier: any) => ({
        when: { context: { gt: tier.inputTokensAbove ?? 0 } },
        price: tier.output,
      }));
    }
  }
  const rawBody = JSON.stringify(body);
  writeFileSync(catalogPath, JSON.stringify({
    ...envelope,
    sha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
    raw_body: rawBody,
  }));
}
