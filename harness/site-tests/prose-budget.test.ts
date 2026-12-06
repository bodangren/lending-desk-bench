/**
 * Prose budget and removal tests (site_prose_20261206, Phase 1 Red).
 *
 * The fixture harness/site-tests/fixtures/prose-budget.json holds the one
 * rule, the baseline count, the budget, and the data path list. No test
 * holds a second rule.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const DOCS = join(ROOT, "docs");
const HARNESS = join(ROOT, "harness");
const FIXTURE_PATH = join(HARNESS, "site-tests", "fixtures", "prose-budget.json");
const FIXTURE = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
const BASELINE_COUNT: number = FIXTURE.baselineCount;
const BUDGET: number = FIXTURE.budget;
const PROSE_PATHS: string[] = FIXTURE.proseDataPaths;
const EXPECTED_NAV: string[] = FIXTURE.navLabels;
const NOTE_WORDS = "Baseline relationship count:";
const FROZEN_NOTE =
  "This board is frozen. The current task no longer separates the top models. A harder test on real code from our own repositories will replace it.";

function pages(folder = DOCS, prefix = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(folder).sort()) {
    const path = join(folder, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(path).isDirectory()) out.push(...pages(path, rel));
    else if (name.endsWith(".html")) out.push(rel);
  }
  return out;
}

function stripExcluded(html: string): string {
  let text = html;
  text = text.replace(/<script[\s\S]*?<\/script>/gi, " ");
  text = text.replace(/<style[\s\S]*?<\/style>/gi, " ");
  text = text.replace(/<nav[\s\S]*?<\/nav>/gi, " ");
  text = text.replace(/<h[1-6][^>]*>[\s\S]*?<\/h[1-6]>/gi, " ");
  text = text.replace(/<thead[\s\S]*?<\/thead>/gi, " ");
  text = text.replace(/<th[^>]*>[\s\S]*?<\/th>/gi, " ");
  text = text.replace(/<button[^>]*>[\s\S]*?<\/button>/gi, " ");
  return text;
}

function wordsOf(text: string): string[] {
  const tokens = text.match(/[A-Za-z0-9'’\-/%.,$]+/g) ?? [];
  const out: string[] = [];
  for (const raw of tokens) {
    const s = raw.replace(/^[.,;:!?()\[\]"'’]+|[.,;:!?()\[\]"'’]+$/g, "");
    if (!s) continue;
    if (/^[0-9.,%$×/\-]+$/.test(s)) continue;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) continue;
    if (/^\d+\.\d+$/.test(s)) continue;
    out.push(s);
  }
  return out;
}

function staticWords(html: string): number {
  const kept = stripExcluded(html);
  const nodes = kept.match(/>([^<]+)</g) ?? [];
  const text = nodes.map((n) => n.slice(1, -1)).join(" ");
  return wordsOf(text).length;
}

function valueAt(root: unknown, path: string): unknown {
  const parts = path.split(".");
  let node: unknown = root;
  for (const part of parts) {
    if (node !== null && typeof node === "object" && part in (node as Record<string, unknown>)) {
      node = (node as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return node;
}

function dataWords(): number {
  const dataPath = join(DOCS, "assets", "data", "benchmark.json");
  if (!existsSync(dataPath)) return 0;
  const data = JSON.parse(readFileSync(dataPath, "utf8"));
  const chunks: string[] = [];
  for (const path of PROSE_PATHS) {
    const value = valueAt(data, path);
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) if (typeof item === "string") chunks.push(item);
    } else if (typeof value === "string") {
      chunks.push(value);
    }
  }
  return wordsOf(chunks.join(" ")).length;
}

function currentCount(): number {
  let total = 0;
  for (const rel of pages()) total += staticWords(readFileSync(join(DOCS, rel), "utf8"));
  return total + dataWords();
}

function bulletNotes(): { page: string; text: string }[] {
  const out: { page: string; text: string }[] = [];
  for (const rel of pages()) {
    const html = readFileSync(join(DOCS, rel), "utf8");
    const noNav = html.replace(/<nav[\s\S]*?<\/nav>/gi, " ");
    const lis = [...noNav.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)];
    for (const m of lis) {
      const text = m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (text) out.push({ page: rel, text });
    }
    const ledes = [...noNav.matchAll(/<p class="section-lede[^"]*"[^>]*>([\s\S]*?)<\/p>/gi)];
    for (const m of ledes) {
      const text = m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (text) out.push({ page: rel, text });
    }
  }
  return out;
}

function navOf(html: string): string {
  const found = html.match(/<nav class="site-nav">[\s\S]*?<\/nav>/);
  expect(found, "one site nav block per page").not.toBeNull();
  return found![0];
}

function linkParts(nav: string): { labels: string[]; hrefs: string[] } {
  const links = nav.match(/<div class="nav-links">([\s\S]*?)<\/div>/)?.[1] ?? "";
  const anchors = [...links.matchAll(/<a([^>]*)>([^<]+)<\/a>/g)];
  return {
    labels: anchors.map((m) => m[2].trim()),
    hrefs: anchors.map((m) => m[1].match(/href="([^"]+)"/)?.[1] ?? ""),
  };
}

const PAGE_LIST = pages();

describe("prose budget (FR-1, FR-9)", () => {
  it("counts the published pages within the budget of one tenth of the baseline", () => {
    const current = currentCount();
    expect(
      current,
      `${NOTE_WORDS} ${current}; baseline ${BASELINE_COUNT}; budget ${BUDGET}`,
    ).toBeLessThanOrEqual(BUDGET);
  });

  it("pins the counter with the worked example", () => {
    const example = FIXTURE.workedExample;
    const html = readFileSync(join(ROOT, example.page), "utf8");
    expect(staticWords(html), `${NOTE_WORDS} ${staticWords(html)}`).toBe(example.expectedCount);
  });
});

describe("prose shape (FR-2)", () => {
  it("keeps every bullet note at 4 to 10 words", () => {
    const notes = bulletNotes();
    expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) {
      const n = wordsOf(note.text).length;
      expect(
        n >= 4 && n <= 10,
        `${note.page}: bullet note of ${n} words: ${note.text.slice(0, 120)}`,
      ).toBe(true);
    }
  });

  it("names one legend, table or graph in every bullet note", () => {
    const elements: string[] = FIXTURE.elementNames;
    const notes = bulletNotes();
    expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) {
      const lower = note.text.toLowerCase();
      expect(
        elements.some((name) => lower.includes(name)),
        `${note.page}: bullet note names no legend, table or graph: ${note.text.slice(0, 120)}`,
      ).toBe(true);
    }
  });

  it("keeps the hero lede to one short line of 4 to 10 words", () => {
    const data = JSON.parse(readFileSync(join(DOCS, "assets", "data", "benchmark.json"), "utf8"));
    const rendered = `${data.benchmark.tagline} ${data.benchmark.purpose}`;
    const n = wordsOf(rendered).length;
    expect(n >= 4 && n <= 10, `hero lede of ${n} words: ${rendered.slice(0, 160)}`).toBe(true);
  });
});

describe("must-keep list (FR-6, K1-K5)", () => {
  it("keeps the five nav labels in order on every published page with one active link", () => {
    expect(PAGE_LIST.length).toBeGreaterThan(0);
    for (const rel of PAGE_LIST) {
      const html = readFileSync(join(DOCS, rel), "utf8");
      expect(linkParts(navOf(html)).labels, `${rel}: nav labels`).toEqual(EXPECTED_NAV);
      expect(navOf(html).match(/class="active"/g)?.length, `${rel}: one active link`).toBe(1);
      const htmlNoNav = html.replace(/<nav[\s\S]*?<\/nav>/gi, " ");
      expect(htmlNoNav.match(/<header class="hero[^"]*">/), `${rel}: hero header`).not.toBeNull();
    }
  });

  it("keeps the hero lede element on the overview page", () => {
    const html = readFileSync(join(DOCS, "index.html"), "utf8");
    expect(html).toContain('<p class="lede" id="hero-lede">');
  });

  it("keeps the domain trust section with its probe map and rule text", () => {
    const html = readFileSync(join(DOCS, "methodology.html"), "utf8");
    expect(html).toContain('id="domain-trust"');
    expect(html).toContain('id="domain-grid"');
    expect(html).toContain("no failure in the checks that ran");
    expect(html).toContain("P.action-race");
  });

  it("keeps the results page wiring", () => {
    const html = readFileSync(join(DOCS, "results.html"), "utf8");
    expect(html).toContain('from "./assets/js/site.js"');
    expect(html).toContain('href="./methodology.html#domain-trust"');
  });

  it("keeps the frozen board note word for word", () => {
    const site = readFileSync(join(DOCS, "assets", "js", "site.js"), "utf8");
    expect(site).toContain("BOARD_FROZEN_NOTE");
    expect(site).toContain("boardStanding");
    expect(site).toContain(FROZEN_NOTE);
    const index = readFileSync(join(DOCS, "index.html"), "utf8");
    expect(index).toContain('id="board-frozen-note"');
    expect(index).toContain(FROZEN_NOTE);
  });

  it("keeps the model page template header", () => {
    const source = readFileSync(join(HARNESS, "generate-model-pages.py"), "utf8");
    const template = source.match(/TEMPLATE = """([\s\S]*?)"""/)?.[1] ?? "";
    expect(template).toContain('<header class="hero hero-model wrap">');
    expect(linkParts(navOf(template)).labels).toEqual(EXPECTED_NAV);
  });

  it("keeps the model guide Evidence column with text and no removed-page link", () => {
    const html = readFileSync(join(DOCS, "index.html"), "utf8");
    expect(html).toContain('id="model-guide"');
    expect(html).toContain('id="model-guide-title"');
    const rows = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
    const bodyRows = rows.filter((r) => r.includes("<td"));
    expect(bodyRows.length).toBeGreaterThan(0);
    for (const row of bodyRows) {
      const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
      expect(cells.length).toBeGreaterThanOrEqual(4);
      const evidence = cells[3].replace(/<[^>]+>/g, " ").trim();
      expect(evidence.length).toBeGreaterThan(0);
      expect(cells[3]).not.toContain("real-work.html");
      expect(cells[3]).not.toContain("review.html");
    }
  });

  it("keeps the results keep-list elements and the four track rows", () => {
    const results = readFileSync(join(DOCS, "results.html"), "utf8");
    for (const id of ["trust-table", "trust-failures", "chart-domains", "heatmap", "full-table"]) {
      expect(results, `results keeps ${id}`).toContain(`id="${id}"`);
    }
    const tracks = readFileSync(join(DOCS, "tracks.html"), "utf8");
    for (const key of ["bugfix", "tests", "change", "docs-and-ops"]) {
      expect(tracks, `tracks keeps ${key}`).toContain(key);
    }
    expect(PAGE_LIST.filter((p) => p.startsWith("models/") && p !== "models/index.html").length).toBeGreaterThan(0);
  });
});

describe("removal set (FR-10 to FR-16)", () => {
  it("removes the Real work and Review pages and their templates", () => {
    for (const rel of [
      "docs/real-work.html",
      "docs/review.html",
      "harness/model-guide/pages/real-work.html",
      "harness/model-guide/pages/review.html",
    ]) {
      expect(existsSync(join(ROOT, rel)), `${rel} is removed`).toBe(false);
    }
  });

  it("removes the audiences card and the audiences block", () => {
    const html = readFileSync(join(DOCS, "index.html"), "utf8");
    expect(html, "no Who this is for card").not.toContain("Who this is for");
    expect(html, "no audiences list").not.toContain('id="audiences"');
    const source = readFileSync(join(HARNESS, "export-site-data.py"), "utf8");
    expect(source, "no audiences key in the export").not.toContain('"audiences": [');
  });

  it("removes the Sources and Limits sections", () => {
    const html = readFileSync(join(DOCS, "methodology.html"), "utf8");
    expect(html, "no Sources section").not.toContain("Sources behind the harness");
    expect(html, "no Limits section").not.toContain(">Limits<");
    expect(html, "no sources id").not.toContain('id="sources"');
    expect(html, "no limits id").not.toContain('id="limits"');
  });

  it("removes the radar and bar canvases while the By domain cards stay", () => {
    const template = readFileSync(join(HARNESS, "generate-model-pages.py"), "utf8");
    expect(template, "template holds no radar canvas").not.toContain('id="radar"');
    expect(template, "template holds no bars canvas").not.toContain('id="bars"');
    expect(template, "template holds the By domain cards").toContain("By domain");
    for (const rel of PAGE_LIST.filter((p) => p.startsWith("models/") && p !== "models/index.html")) {
      const html = readFileSync(join(DOCS, rel), "utf8");
      expect(html, `${rel}: no radar canvas`).not.toContain('id="radar"');
      expect(html, `${rel}: no bars canvas`).not.toContain('id="bars"');
    }
  });

  it("stops the three pipelines from building, previewing or committing a removed page", () => {
    for (const rel of FIXTURE.pipelineFiles) {
      const source = readFileSync(join(ROOT, rel), "utf8");
      expect(source, `${rel}: no real-work.html`).not.toContain("real-work.html");
      expect(source, `${rel}: no review.html`).not.toContain("review.html");
    }
  });

  it("moves every named test file to the pages that stay", () => {
    for (const rel of FIXTURE.movedFiles) {
      const source = readFileSync(join(ROOT, rel), "utf8");
      expect(source, `${rel}: no docs/real-work.html`).not.toContain("docs/real-work.html");
      expect(source, `${rel}: no docs/review.html`).not.toContain("docs/review.html");
      expect(source, `${rel}: no pages/real-work.html`).not.toContain("pages/real-work.html");
      expect(source, `${rel}: no pages/review.html`).not.toContain("pages/review.html");
    }
  });
});
