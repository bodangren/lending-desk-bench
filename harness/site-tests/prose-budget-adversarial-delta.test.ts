import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = new URL("../../docs/archive/results.html", import.meta.url);
const html = readFileSync(page, "utf8");
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
if (!script) throw new Error("Results page has no inline module");
const siteImport = /import\s*\{([^}]+)\}\s*from\s*"\.\/assets\/js\/site\.js";/;
if (!siteImport.test(script)) throw new Error("Results module has no site helper import");
const body = script.replace(siteImport, "const {$1} = site;");
const site = await import(new URL("./assets/js/site.js", page).href);
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const run = new AsyncFunction("document", "site", "Chart", body);

// Execute the published module. Only data loading, sorting, and navigation use stubs.
async function skillsParagraphs(benchmark: object) {
  const main = { innerHTML: "" };
  const nodes = new Map<string, { innerHTML: string }>();
  function byId(id: string) {
    if (id === "main") return main;
    if (!main.innerHTML.includes(`id="${id}"`)) return null;
    if (!nodes.has(id)) nodes.set(id, { innerHTML: "" });
    return nodes.get(id)!;
  }
  const document = {
    getElementById: byId,
    querySelector: (selector: string) =>
      selector === "#full-table tbody" && byId("full-table") ? { innerHTML: "" } : null,
  };
  await run(document, {
    ...site,
    setActiveNav() {},
    initSortable() {},
    loadData: async () => ({ models: [], benchmark }),
  }, undefined);
  const section = byId("arm-b-note");
  expect(section, "Results renders the Skills section").not.toBeNull();
  return [...section!.innerHTML.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(([, text]) => text.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim())
    .filter((text) => /^Skills runs (?:delta:|show no paired scores)/.test(text));
}

describe("Skills delta boundaries (spec A6)", () => {
  it("formats a negative mean independently of a positive median", async () => {
    const delta = { n: 3, mean: -1, median: 0.5, improved: 2, worse: 1 };
    expect(await skillsParagraphs({ skills_delta: delta })).toEqual([
      "Skills runs delta: -1.0 mean, +0.5 median, 3 models, 2 improved, 1 worse",
    ]);
  });

  it("prints one tied pair and zero worse instead of the empty state", async () => {
    const delta = { n: 1, mean: 0, median: 0, improved: 0, worse: 0 };
    expect(await skillsParagraphs({ skills_delta: delta })).toEqual([
      expect.stringMatching(/^Skills runs delta: 0\.0 mean, 0\.0 median, 1 models?, 0 improved, 0 worse$/),
    ]);
  });

  it.each([["missing", {}], ["null", { skills_delta: null }]] as const)(
    "prints only the no-pairs message for a %s delta",
    async (_name, benchmark) => {
      expect(await skillsParagraphs(benchmark)).toEqual(["Skills runs show no paired scores"]);
    },
  );
});
