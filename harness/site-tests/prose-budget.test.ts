/**
 * Prose budget, prose shape and removal tests (site_prose_20261206).
 *
 * Phase 3d Red round 3. The fixture
 * harness/site-tests/fixtures/prose-budget.json holds the one counted-prose
 * rule, the baseline and current counts, the per-page element list with the
 * visible label of each element, the declared note entries, the shared-note
 * records, the worked example and the card label example. No test holds a
 * second rule.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const DOCS = join(ROOT, "docs", "archive");
const DATA = join(ROOT, "docs", "assets", "data");
const HARNESS = join(ROOT, "harness");
const FIXTURE_PATH = join(HARNESS, "site-tests", "fixtures", "prose-budget.json");
const FIXTURE: any = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
const BASELINE_COUNT: number = FIXTURE.baselineCount;
const CURRENT_COUNT: number = FIXTURE.currentCount;
const BUDGET: number = Math.floor(BASELINE_COUNT / 10);
const PROSE_DATA_PATHS: Record<string, string[]> = FIXTURE.proseDataPaths;
const EXPECTED_NAV: string[] = FIXTURE.navLabels;
const FIXTURE_PAGES: { path: string; elements: ElementEntry[] }[] = FIXTURE.pages;
const NOTE_ENTRIES: { page: string; names: string }[] = FIXTURE.notes;
const SHARED_NOTES: SharedNote[] = FIXTURE.sharedNotes;
const NOTE_WORDS = "Baseline relationship count:";
const FROZEN_NOTE =
  "This board is frozen. The current task no longer separates the top models. A harder test on real code from our own repositories will replace it.";

type ElementEntry = {
  kind: string;
  label: string;
  owner: string;
  value?: string;
  cardKey?: string;
};
type SharedNote = {
  id: string;
  file: string;
  path: string;
  names: string;
  pages: { page: string; condition: string }[];
};
type CollectedNote = { tag: string; classes: string[]; text: string };

// ---------------------------------------------------------------- pages ----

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

const PAGE_LIST = pages();
const PAGE_ELEMENTS = new Map<string, ElementEntry[]>(
  FIXTURE_PAGES.map((page) => [page.path, page.elements]),
);

function readPage(rel: string): string {
  return readFileSync(join(DOCS, rel), "utf8");
}

function pageElements(rel: string): ElementEntry[] {
  return PAGE_ELEMENTS.get(rel) ?? [];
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

function benchmark(): any {
  return JSON.parse(readFileSync(join(DATA, "benchmark.json"), "utf8"));
}

function fixtureDataValue(path: string): unknown {
  const data = benchmark();
  if (path.startsWith("domains.")) {
    const [, id, field] = path.split(".");
    return valueAt(data, `domains.${id}.${field}`);
  }
  return valueAt(data, path);
}

// ----------------------------------------------------- counted prose -------

function stripExcluded(html: string): string {
  let text = html;
  text = text.replace(/<div class="archived wrap">[\s\S]*?<\/div>/g, " ");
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

function dataWords(): number {
  let total = 0;
  for (const [file, paths] of Object.entries(PROSE_DATA_PATHS)) {
    const dataPath = join(ROOT, file);
    if (!existsSync(dataPath)) continue;
    const data = JSON.parse(readFileSync(dataPath, "utf8"));
    const chunks: string[] = [];
    for (const path of paths) {
      const value = valueAt(data, path);
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const item of value) if (typeof item === "string") chunks.push(item);
      } else if (typeof value === "string") {
        chunks.push(value);
      }
    }
    total += wordsOf(chunks.join(" ")).length;
  }
  return total;
}

function currentCount(): number {
  let total = 0;
  for (const rel of PAGE_LIST) total += staticWords(readPage(rel));
  return total + dataWords();
}

// ---------------------------------------------------------- text helpers ---

function decodeText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeText(text: string): string {
  return decodeText(text).toLowerCase().replace(/\s+/g, " ").trim();
}

function normalizeMarkup(html: string): string {
  return html.replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

/** True when the label occurs in the text as a whole word sequence. The
 * trailing plural s of the label is ignored, in either direction. */
function labelOccurs(text: string, label: string): boolean {
  const t = normalizeText(text);
  const l = normalizeText(label);
  if (!l) return false;
  const escaped = l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const forms: string[] = [];
  if (l.endsWith("s")) {
    forms.push(`${escaped.slice(0, -1)}(?:s)?`);
  } else {
    forms.push(`${escaped}(?:s)?`);
  }
  return forms.some((form) => new RegExp(`(^|[^a-z0-9])${form}([^a-z0-9]|$)`).test(t));
}

const KIND_ALIASES: Record<string, string> = {
  table: "table",
  tables: "table",
  graph: "graph",
  graphs: "graph",
  chart: "graph",
  charts: "graph",
  canvas: "graph",
  canvases: "graph",
  legend: "legend",
  legends: "legend",
  card: "card",
  cards: "card",
  section: "section",
  sections: "section",
  tile: "tile",
  tiles: "tile",
  row: "row",
  rows: "row",
};

function kindsIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const token of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    const kind = KIND_ALIASES[token];
    if (kind) out.add(kind);
  }
  return out;
}

// -------------------------------------------------------- note collector ---

const NOTE_CLASSES = ["section-lede", "muted"];

/**
 * Remove the whole failure-mode block: the literal element with
 * id="trust-failures" and the inline module statement that fills it. The
 * statement holds the base empty-state template string
 * `<li>No failure modes.</li>`, which is no note.
 */
function excludeFailureModeBlocks(html: string): string {
  let body = html.replace(
    /<([a-z0-9]+)\b[^>]*\bid="trust-failures"[^>]*>[\s\S]*?<\/\1>/gi,
    " ",
  );
  body = body.replace(
    /document\.getElementById\(\s*["']trust-failures["']\s*\)\s*\.innerHTML\s*=\s*`[\s\S]*?`\s*;/g,
    " ",
  );
  return body;
}

/** The literal failure-mode block plus the statement that fills it. */
function failureModeBlockHtml(html: string): string {
  const element =
    html.match(/<([a-z0-9]+)\b[^>]*\bid="trust-failures"[^>]*>[\s\S]*?<\/\1>/i)?.[0] ?? "";
  const assignment =
    html.match(
      /document\.getElementById\(\s*["']trust-failures["']\s*\)\s*\.innerHTML\s*=\s*`[\s\S]*?`\s*;/,
    )?.[0] ?? "";
  return `${element}\n${assignment}`;
}

/**
 * Collect the literal notes of one page. The note markup is p.section-lede,
 * p.muted and li. It skips the board-frozen note, the whole failure-mode block,
 * link-only notes and template expressions.
 */
function collectNotes(html: string): CollectedNote[] {
  const body = excludeFailureModeBlocks(html);
  const out: CollectedNote[] = [];
  const re = /<(p|li)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(body)) !== null) {
    const tag = match[1].toLowerCase();
    const attrs = match[2];
    const classAttr = attrs.match(/\bclass="([^"]*)"/i)?.[1] ?? "";
    const classes = classAttr.split(/\s+/).filter(Boolean);
    if (classes.includes("board-frozen")) continue;
    if (tag === "p" && !NOTE_CLASSES.some((name) => classes.includes(name))) continue;
    const inner = match[3];
    if (/<a\b/i.test(inner)) continue;
    const text = decodeText(inner);
    if (!text) continue;
    if (text.includes("${")) continue;
    out.push({ tag, classes, text });
  }
  return out;
}

function whyNoteFails(rel: string, text: string, names: string): string | null {
  const elements = pageElements(rel);
  const matched = elements.filter((element) => labelOccurs(text, element.label));
  if (matched.length === 0) return "holds no element label of its page";
  if (!labelOccurs(text, names)) return `holds no declared note label (${names})`;
  for (const kind of kindsIn(text)) {
    if (!matched.some((element) => element.kind === kind)) {
      return `names no ${kind} element of its page`;
    }
  }
  return null;
}

function noteFailures(): string[] {
  const failures: string[] = [];
  for (const rel of PAGE_LIST) {
    for (const note of collectNotes(readPage(rel))) {
      const declared = NOTE_ENTRIES.filter((entry) => entry.page === rel);
      const names = declared.find((entry) => labelOccurs(note.text, entry.names));
      const reason = whyNoteFails(
        rel,
        note.text,
        names?.names ?? "\u0000",
      );
      if (reason) failures.push(`${rel}: ${reason}: ${note.text.slice(0, 110)}`);
    }
  }
  return failures;
}

// ------------------------------------------------------------ ownership ----

/** The heading text of each `section.card` block, in page order. */
function cardHeadings(html: string): string[] {
  const out: string[] = [];
  const re = /<section\b[^>]*\bclass="[^"]*\bcard\b[^"]*"[^>]*>([\s\S]*?)<\/section>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const heading = match[1].match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
    if (heading) out.push(decodeText(heading[1]));
  }
  return out;
}

/** True when the label occurs in a card's own heading element, never in any
 * other visible text of the card. */
function cardHeadingHoldsLabel(html: string, label: string): boolean {
  return cardHeadings(html).some((heading) => labelOccurs(heading, label));
}

/** The `title` of the track whose card `key` is `key`, or null. */
function trackCardTitle(html: string, key: string): string | null {
  const re = /\{\s*key:\s*"([^"]+)",\s*title:\s*"([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    if (match[1] === key) return match[2];
  }
  return null;
}

function ownershipFailure(
  pagePath: string,
  element: ElementEntry,
  html = readPage(pagePath),
): string | null {
  const page = normalizeMarkup(html);
  const owner = normalizeMarkup(element.owner);
  if (!page.includes(owner)) return `owner snippet not found: ${element.owner}`;
  if (element.cardKey) {
    if (
      !/<section\b[^>]*\bclass="[^"]*\bcard\b[^"]*"[^>]*>\s*<h2>\$\{track\.title\}<\/h2>/.test(
        html,
      )
    ) {
      return "card heading element is not scoped to a card section";
    }
    const title = trackCardTitle(html, element.cardKey);
    if (title === null) return `card ${element.cardKey} holds no title`;
    const rendered = `<section class="card">${element.owner.replace(/\$\{track\.title\}/g, title)}</section>`;
    if (!cardHeadingHoldsLabel(rendered, element.label)) {
      return `card ${element.cardKey} heading holds no label ${JSON.stringify(element.label)}`;
    }
    if (normalizeText(title) !== normalizeText(element.label)) {
      return `card ${element.cardKey} title is ${JSON.stringify(title)}, not ${JSON.stringify(element.label)}`;
    }
    return null;
  }
  if (element.value === "literal") {
    if (!page.includes(normalizeMarkup(element.label))) {
      return `literal label not found on the page: ${element.label}`;
    }
  } else if (element.value) {
    const value = fixtureDataValue(element.value);
    if (typeof value !== "string") return `data value absent: ${element.value}`;
    if (normalizeText(value) !== normalizeText(element.label)) {
      return `data value ${element.value} is ${JSON.stringify(value)}, not ${JSON.stringify(element.label)}`;
    }
  } else if (!owner.includes(normalizeMarkup(element.label))) {
    return `label not in its owner element: ${element.label}`;
  }
  return null;
}

// ----------------------------------------------------------- hero ledes ----

function heroLedeOf(rel: string): string {
  if (rel === "index.html") {
    const data = benchmark();
    return `${data.benchmark.tagline} ${data.benchmark.purpose}`;
  }
  const html = readPage(rel);
  if (rel.startsWith("models/")) {
    const match = html.match(
      /getElementById\("summary"\)\.textContent = m\s*\?\s*m\.summary\s*:\s*"([^"]*)"/,
    );
    if (match) return decodeText(match[1]);
  }
  const match = html.match(/<p class="lede"[^>]*>([\s\S]*?)<\/p>/i);
  return match ? decodeText(match[1]) : "";
}

// ------------------------------------------------------- navigation -------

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

// ------------------------------------------------------------- tests ------

describe("prose budget (FR-1, FR-9)", () => {
  it("counts the published pages within the budget of one tenth of the baseline", () => {
    const current = currentCount();
    expect(CURRENT_COUNT, `currentCount ${CURRENT_COUNT} equals the live count ${current}`).toBe(current);
    expect(
      current,
      `${NOTE_WORDS} ${current}; baseline ${BASELINE_COUNT}; budget ${BUDGET}`,
    ).toBeLessThanOrEqual(BUDGET);
  });

  it("pins the counter and both note exclusions with the worked example", () => {
    const example = FIXTURE.workedExample;
    expect(
      staticWords(example.html),
      `${NOTE_WORDS} ${staticWords(example.html)} on the fixed snippet`,
    ).toBe(example.expectedCount);
    expect(collectNotes(example.html).map((note) => note.text)).toEqual(example.expectedNotes);
  });
});

describe("failure-mode block (FR-2, A2)", () => {
  it("excludes the whole block including its empty-state fallback from the notes", () => {
    const example = FIXTURE.workedExample;
    const collected = collectNotes(example.html).map((note) => note.text);
    expect(collected, "the inline fallback is no note").not.toContain("No failure modes.");
    expect(collected, "the fixed snippet keeps its three notes").toEqual(example.expectedNotes);
  });

  it("keeps the base empty state inside the results failure-mode block", () => {
    const block = failureModeBlockHtml(readPage("results.html"));
    expect(block, "the results page holds the failure-mode block").not.toBe("");
    expect(block, "the base empty state").toContain("No failure modes.");
  });
});

describe("prose shape (FR-2)", () => {
  it("keeps every bullet note at 4 to 10 words", () => {
    const failures: string[] = [];
    for (const rel of PAGE_LIST) {
      for (const note of collectNotes(readPage(rel))) {
        const n = wordsOf(note.text).length;
        if (n < 4 || n > 10) failures.push(`${rel}: note of ${n} words: ${note.text}`);
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  it("names an element that its own page shows in every bullet note", () => {
    const failures = noteFailures();
    expect(failures, failures.join("\n")).toEqual([]);
  });

  it("shape-checks every muted line against the labels of its own page", () => {
    const failures: string[] = [];
    for (const rel of PAGE_LIST) {
      for (const note of collectNotes(readPage(rel))) {
        if (!(note.tag === "p" && note.classes.includes("muted"))) continue;
        const declared = NOTE_ENTRIES.filter((entry) => entry.page === rel);
        const names = declared.find((entry) => labelOccurs(note.text, entry.names));
        const reason = whyNoteFails(rel, note.text, names?.names ?? "\u0000");
        if (reason) failures.push(`${rel}: muted line ${reason}: ${note.text.slice(0, 110)}`);
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  it("keeps every hero lede at 4 to 10 words and names an element of its page", () => {
    const failures: string[] = [];
    for (const rel of PAGE_LIST) {
      const text = heroLedeOf(rel);
      if (!text) continue;
      const n = wordsOf(text).length;
      if (n < 4 || n > 10) failures.push(`${rel}: hero lede of ${n} words: ${text}`);
      const matched = pageElements(rel).filter((element) => labelOccurs(text, element.label));
      if (matched.length === 0) {
        failures.push(`${rel}: hero lede holds no element label: ${text}`);
        continue;
      }
      for (const kind of kindsIn(text)) {
        if (!matched.some((element) => element.kind === kind)) {
          failures.push(`${rel}: hero lede names no ${kind} element: ${text}`);
        }
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  it("checks every shared note on every recorded page and condition", () => {
    const failures: string[] = [];
    for (const shared of SHARED_NOTES) {
      const value = fixtureDataValue(shared.path);
      if (typeof value !== "string") {
        failures.push(`${shared.id}: value absent at ${shared.path}`);
        continue;
      }
      const n = wordsOf(value).length;
      if (n < 4 || n > 10) failures.push(`${shared.id}: note of ${n} words: ${value}`);
      for (const record of shared.pages) {
        if (!pageElements(record.page).some((element) => element.label === shared.names)) {
          failures.push(`${shared.id}: ${shared.names} is no element label of ${record.page}`);
          continue;
        }
        const reason = whyNoteFails(record.page, value, shared.names);
        if (reason) failures.push(`${shared.id} on ${record.page}: ${reason}: ${value}`);
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  it("declares a real element label for every fixture note entry", () => {
    const failures: string[] = [];
    for (const entry of NOTE_ENTRIES) {
      if (!pageElements(entry.page).some((element) => element.label === entry.names)) {
        failures.push(`${entry.page}: ${entry.names} is no element label`);
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

describe("fixture labels (FR-2, FR-9)", () => {
  it("occurs in the element that owns it on its own page", () => {
    const failures: string[] = [];
    for (const page of FIXTURE_PAGES) {
      for (const element of page.elements) {
        const reason = ownershipFailure(page.path, element);
        if (reason) failures.push(`${page.path}: ${reason}`);
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  it("covers the 18 generated and the eight hand-edited model pages", () => {
    const modelPages = PAGE_LIST.filter(
      (rel) => rel.startsWith("models/") && rel !== "models/index.html",
    );
    expect(modelPages.length).toBe(26);
    for (const rel of modelPages) {
      expect(pageElements(rel).length, `${rel}: element list`).toBeGreaterThan(0);
    }
  });

  it("reads the track card label in the card's own heading element", () => {
    const example = FIXTURE.cardLabelExample;
    expect(cardHeadings(example.html), "the snippet holds one card heading").toEqual([
      example.renamedLabel,
    ]);
    expect(
      cardHeadingHoldsLabel(example.html, example.label),
      "the label in other text of the card does not count",
    ).toBe(false);
    expect(cardHeadingHoldsLabel(example.html, example.renamedLabel), "the renamed heading").toBe(
      true,
    );

    const bugfix = FIXTURE_PAGES.find((page) => page.path === "tracks.html")!.elements.find(
      (element) => element.cardKey === "bugfix",
    )!;
    const real = readPage("tracks.html");
    expect(ownershipFailure("tracks.html", bugfix, real), "the real Bug fix card passes").toBeNull();
    const renamed = real.replace(/title: "Bug fix"/, 'title: "Repairs"');
    expect(renamed, "the in-memory rename applied").not.toBe(real);
    expect(
      ownershipFailure("tracks.html", bugfix, renamed),
      "a renamed Bug fix card fails",
    ).not.toBeNull();
  });
});

describe("export contract (FR-4, FR-5, FR-9, test strategy 7.1)", () => {
  it("keeps the five export keys with string values", () => {
    const bench = benchmark();
    const tracks = JSON.parse(
      readFileSync(join(DATA, "tracks.json"), "utf8"),
    );
    const keys: [string, unknown][] = [
      ["benchmark.arms.a", valueAt(bench, "benchmark.arms.a")],
      ["benchmark.arms.b", valueAt(bench, "benchmark.arms.b")],
      ["benchmark.scoring.note", valueAt(bench, "benchmark.scoring.note")],
      ["benchmark.executor.note", valueAt(bench, "benchmark.executor.note")],
      ["executor.note", valueAt(tracks, "executor.note")],
    ];
    const failures = keys
      .filter(([, value]) => typeof value !== "string")
      .map(([path, value]) => `${path} is ${JSON.stringify(value)}`);
    expect(failures, failures.join("\n")).toEqual([]);
    const source = readFileSync(join(HARNESS, "export-site-data.py"), "utf8");
    expect(source, "the export writes the benchmark.arms key").toMatch(/"arms"\s*:/);
  });
});

describe("must-keep list (FR-6, K1-K5)", () => {
  it("keeps the five nav labels in order on every published page with one active link", () => {
    expect(PAGE_LIST.length).toBeGreaterThan(0);
    for (const rel of PAGE_LIST) {
      const html = readPage(rel);
      expect(linkParts(navOf(html)).labels, `${rel}: nav labels`).toEqual(EXPECTED_NAV);
      expect(navOf(html).match(/class="active"/g)?.length, `${rel}: one active link`).toBe(1);
      const htmlNoNav = html.replace(/<nav[\s\S]*?<\/nav>/gi, " ");
      expect(htmlNoNav.match(/<header class="hero[^"]*">/), `${rel}: hero header`).not.toBeNull();
    }
  });

  it("keeps the hero lede element on the overview page", () => {
    const html = readPage("index.html");
    expect(html).toContain('<p class="lede" id="hero-lede">');
  });

  it("keeps the domain trust section with its probe map and rule text", () => {
    const html = readPage("methodology.html");
    expect(html).toContain('id="domain-trust"');
    expect(html).toContain('id="domain-grid"');
    expect(html).toContain("no failure in the checks that ran");
    expect(html).toContain("P.action-race");
  });

  it("keeps the results page wiring", () => {
    const html = readPage("results.html");
    expect(html).toContain('from "./assets/js/site.js"');
    expect(html).toContain('href="./methodology.html#domain-trust"');
  });

  it("keeps the printed Skills delta values and their signs (final acceptance F1)", async () => {
    const html = readPage("results.html");
    const script = /<script type="module">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
    const importStatement = /import\s*\{([\s\S]*?)\}\s*from\s*"\.\/assets\/js\/site\.js";/.exec(script);
    expect(importStatement, "results.html imports its helpers from assets/js/site.js").not.toBeNull();
    const body = script.replace(importStatement![0], `const {${importStatement![1]}} = __site;`);
    const site = (await import(pathToFileURL(join(DOCS, "assets", "js", "site.js")).href)) as Record<string, unknown>;
    const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (
      ...args: string[]
    ) => (...values: unknown[]) => Promise<unknown>;
    const elements = new Map<string, { innerHTML: string }>();
    const element = (key: string) => {
      if (!elements.has(key)) elements.set(key, { innerHTML: "" });
      return elements.get(key)!;
    };
    const document = {
      getElementById: (id: string) => element(`#${id}`),
      querySelector: (selector: string) => element(selector),
      querySelectorAll: () => [],
    };
    const render = async (delta: unknown): Promise<string> => {
      elements.clear();
      const payload = {
        schema: 1,
        generated_at: "2026-11-24T00:00:00",
        models: [],
        history: { models: [] },
        domains: {},
        benchmark: { skills_delta: delta },
        domain_trust: { models: [], checks: {}, rule: { n_min: 2 } },
      };
      const helpers = {
        ...site,
        loadData: async () => payload,
        setActiveNav: () => undefined,
        initSortable: () => undefined,
        chartDefaults: () => ({ grid: "" }),
      };
      await new AsyncFunction("document", "__site", "Chart", body)(document, helpers, undefined);
      return element("#arm-b-note").innerHTML.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    };
    const positive = await render({ n: 12, mean: 3.6, median: 3.6, improved: 11, worse: 1, pairs: [] });
    expect(positive, "the delta line shows the mean with a + sign").toContain("+3.6 mean");
    expect(positive, "the delta line shows the median with a + sign").toContain("+3.6 median");
    expect(positive, "the delta line shows the pair count").toContain("12 models");
    expect(positive, "the delta line shows the improved count").toContain("11 improved");
    expect(positive, "the delta line shows the worse count").toContain("1 worse");
    const negative = await render({ n: 3, mean: -1.2, median: -0.4, improved: 0, worse: 3, pairs: [] });
    expect(negative, "the delta line shows a negative mean").toContain("-1.2 mean");
    expect(negative, "the delta line shows a negative median").toContain("-0.4 median");
    expect(negative, "a negative value gains no + sign").not.toContain("+-");
  });

  it("keeps the frozen board note word for word", () => {
    const site = readFileSync(join(DOCS, "assets", "js", "site.js"), "utf8");
    expect(site).toContain("BOARD_FROZEN_NOTE");
    expect(site).toContain("boardStanding");
    expect(site).toContain(FROZEN_NOTE);
    const index = readPage("index.html");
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
    const html = readPage("index.html");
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
    const results = readPage("results.html");
    for (const id of ["trust-table", "trust-failures", "chart-domains", "heatmap", "full-table"]) {
      expect(results, `results keeps ${id}`).toContain(`id="${id}"`);
    }
    const tracks = readPage("tracks.html");
    for (const key of ["bugfix", "tests", "change", "docs-and-ops"]) {
      expect(tracks, `tracks keeps ${key}`).toContain(key);
    }
    expect(
      PAGE_LIST.filter((p) => p.startsWith("models/") && p !== "models/index.html").length,
    ).toBe(26);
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
    const html = readPage("index.html");
    expect(html, "no Who this is for card").not.toContain("Who this is for");
    expect(html, "no audiences list").not.toContain('id="audiences"');
    const source = readFileSync(join(HARNESS, "export-site-data.py"), "utf8");
    expect(source, "no audiences key in the export").not.toContain('"audiences": [');
  });

  it("removes the Sources and Limits sections", () => {
    const html = readPage("methodology.html");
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
    for (const rel of PAGE_LIST.filter(
      (p) => p.startsWith("models/") && p !== "models/index.html",
    )) {
      const html = readPage(rel);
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
