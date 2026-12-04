import { createHash } from "node:crypto";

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
