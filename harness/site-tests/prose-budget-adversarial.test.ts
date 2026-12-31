import * as fs from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { runInThisContext } from "node:vm";
import { ModuleKind, ScriptTarget, transpileModule } from "typescript";
import { describe, expect, it } from "vitest";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "../..");
const RESULTS = "docs/archive/results.html";
const BENCHMARK = "docs/assets/data/benchmark.json";
const TRACKS = "docs/assets/data/tracks.json";
const FIXTURE = "harness/site-tests/fixtures/prose-budget.json";
const read = (path: string) => fs.readFileSync(join(ROOT, path), "utf8");
const results = read(RESULTS);
const fixture = JSON.parse(read(FIXTURE));
const cap = Math.floor(fixture.baselineCount / 10);

// Run the existing assertions. Substitute bytes only at the filesystem read boundary.
// The existing file keeps its private helpers and still runs normally under Vitest.
const source = join(HERE, "prose-budget.test.ts");
const nativeRequire = createRequire(source);
const { outputText } = transpileModule(fs.readFileSync(source, "utf8").replace(
  "resolve(import.meta.dirname,",
  "resolve(__dirname,",
), { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } });
const load = runInThisContext(
  `(function(require, exports, __dirname) {
    ${outputText}
    return { currentCount, staticWords, collectNotes, ownershipFailure };
  })`,
  { filename: source },
) as (loader: (id: string) => unknown, exports: object, dirname: string) => {
  currentCount(): number;
  staticWords(html: string): number;
  collectNotes(html: string): { text: string }[];
  ownershipFailure(page: string, element: object, html: string): string | null;
};

function exercise(edits: Record<string, string> = {}) {
  const inputs = new Map(Object.entries(edits).map(([path, text]) => [join(ROOT, path), text]));
  const cases = new Map<string, () => void>();
  const probe = load((id) => {
    if (id === "vitest") return {
      describe: (_name: string, register: () => void) => register(),
      it: (name: string, run: () => void) => {
        if (cases.has(name)) throw new Error(`Duplicate probe case: ${name}`);
        cases.set(name, run);
      },
      expect,
    };
    if (id === "node:fs") return {
      ...fs,
      readFileSync: (path: string, encoding: "utf8") =>
        inputs.get(path) ?? fs.readFileSync(path, encoding),
    };
    return nativeRequire(id);
  }, {}, HERE);
  return {
    ...probe,
    check(name: string) {
      const run = cases.get(name);
      if (!run) throw new Error(`Probe case absent: ${name}`);
      return run;
    },
  };
}

function replaceOnce(text: string, from: string, to: string): string {
  expect(text.split(from), `one mutation target: ${from}`).toHaveLength(2);
  return text.replace(from, () => to);
}

const budget = "counts the published pages within the budget of one tenth of the baseline";
const size = "keeps every bullet note at 4 to 10 words";
const names = "names an element that its own page shows in every bullet note";
const ownership = "occurs in the element that owns it on its own page";
const fallback = "keeps the base empty state inside the results failure-mode block";
const exportKeys = "keeps the five export keys with string values";
const trustNote = '<p class="section-lede">Domain trust shows one verdict per model, domains A-H</p>';
const failureContainer = '<div id="trust-failures" class="mt-2"></div>';
const failureItem = "<li>No failure modes.</li>";

function expectOverBudget(edits: Record<string, string>, delta: number) {
  const changed = exercise(edits);
  const count = fixture.currentCount + delta;
  expect(changed.currentCount()).toBe(count);
  expect(changed.check(budget)).toThrow(`currentCount ${fixture.currentCount} equals the live count ${count}`);
  // Recounting the fixture must not mask an over-budget result.
  const recounted = exercise({ ...edits, [FIXTURE]: JSON.stringify({ ...fixture, currentCount: count }) });
  expect(recounted.check(budget)).toThrow(`Baseline relationship count: ${count}; baseline ${fixture.baselineCount}; budget ${cap}`);
}

describe("adversarial prose budget (FR-1, FR-3, FR-9)", () => {
  it("rejects two extra words in a counted data value", () => {
    exercise().check(budget)();
    const data = JSON.parse(read(BENCHMARK));
    expect(typeof data.benchmark.purpose).toBe("string");
    data.benchmark.purpose += " and review";
    expectOverBudget({ [BENCHMARK]: JSON.stringify(data) }, 2);
  });

  it("counts prose in a table body cell even when the headers are excluded", () => {
    const original = '<td>Code review</td>';
    const index = replaceOnce(read("docs/archive/index.html"), original, "<td>Code review needs context</td>");
    expectOverBudget({ "docs/archive/index.html": index }, 2);
  });

  it("rejects a two-word title extension even after a recount", () => {
    const path = "docs/archive/models/hy3.html";
    const html = read(path);
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    expect(title).toBeTruthy();
    const extend = (words: string) => ({ [path]: replaceOnce(html, `<title>${title}</title>`, `<title>${title} ${words}</title>`) });
    const atCap = exercise({ ...extend("Preview"), [FIXTURE]: JSON.stringify({ ...fixture, currentCount: cap }) });
    expect(atCap.currentCount()).toBe(cap);
    atCap.check(budget)();
    expectOverBudget(extend("Public Preview"), 2);
  });

  it("counts an HTML entity as one raw token without counting the hidden blocks", () => {
    const probe = exercise();
    expect(probe.staticWords("<title>Open &amp; close</title><p>Read now</p>")).toBe(5);
    expect(probe.staticWords("<title>Open close</title><p>Read now</p>")).toBe(4);
    expect(probe.staticWords("<script>const invisible = 'Do not count this';</script><style>p {color: red}</style><p>Read now</p>")).toBe(2);
  });

  it("rejects prose in the chart title even when the raw budget cannot see it", () => {
    function chartLabel(html: string): string {
      const start = html.indexOf('new Chart(document.getElementById("chart-domains"),');
      const end = html.indexOf("\n      });", start);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeGreaterThan(start);
      const constructor = html.slice(start, end + "\n      });".length);
      const canvas = {};
      const calls: string[] = [];
      class Chart {
        constructor(target: object, options: { options: { plugins: { title: { text: string } } } }) {
          expect(target).toBe(canvas);
          calls.push(options.options.plugins.title.text);
        }
      }
      new Function("Chart", "document", "domainKeys", "models", "grid", constructor)(
        Chart, { getElementById: (id: string) => id === "chart-domains" ? canvas : null }, [], [], "",
      );
      expect(calls).toHaveLength(1);
      return calls[0];
    }
    const kept = "Domain pass rates (%)";
    const prose = "Domain pass rates show how often each model passed";
    const checkLabel = (html: string) => expect(chartLabel(html), "the chart title stays unchanged").toBe(kept);
    checkLabel(results);
    const changed = replaceOnce(results, `text: "${kept}"`, `text: "${prose}"`);
    exercise({ [RESULTS]: changed }).check(budget)();
    expect(() => checkLabel(changed)).toThrow("the chart title stays unchanged");
  });
});

describe("adversarial note shape and label ownership (FR-2, FR-9, A1, A2)", () => {
  it("rejects a note split over two paragraphs at the same word count", () => {
    const mutated = replaceOnce(results, trustNote, [
      '<p class="section-lede">Domain trust shows</p>',
      '<p class="section-lede">one verdict per model, domains A-H</p>',
    ].join("\n"));
    const probe = exercise({ [RESULTS]: mutated });
    probe.check(budget)();
    expect(probe.check(size)).toThrow("results.html: note of 3 words: Domain trust shows");
    expect(probe.check(names)).toThrow("results.html: holds no element label of its page: one verdict per model, domains A-H");
  });

  it("rejects a correctly sized note that names no label of its own page", () => {
    const text = "Isolation precedes display of every value in these rows";
    // Isolation is a label on Methodology, not on Results.
    const probe = exercise({ [RESULTS]: replaceOnce(results, trustNote, `<p class="section-lede">${text}</p>`) });
    probe.check(size)();
    probe.check(budget)();
    expect(probe.check(names)).toThrow(`results.html: holds no element label of its page: ${text}`);
  });

  it("does not accept heading text copied into a muted line", () => {
    exercise().check(ownership)();
    const html = replaceOnce(results, "<h2>Domain trust</h2>", '<h2>Verdicts</h2><p class="muted">Domain trust shows verdicts</p>');
    expect(exercise({ [RESULTS]: html }).check(ownership)).toThrow("results.html: owner snippet not found: <h2>Domain trust</h2>");
  });

  it("rejects a renamed Bug fix card even though its old note still names it", () => {
    const page = read("docs/archive/tracks.html");
    const changed = replaceOnce(page, 'title: "Bug fix"', 'title: "Repairs"');
    expect(changed).toContain('lede: "Bug fix axes:');
    expect(exercise({ "docs/archive/tracks.html": changed }).check(ownership)).toThrow('tracks.html: card bugfix heading holds no label "Bug fix"');
  });

  it("rejects a fixture label found only in the document title", () => {
    const element = fixture.pages.find((page: { path: string }) => page.path === "results.html")
      .elements.find((candidate: { label: string }) => candidate.label === "Domain trust");
    const probe = exercise();
    expect(probe.ownershipFailure("results.html", element, results)).toBeNull();
    expect(probe.ownershipFailure("results.html", element, "<title>Domain trust</title><h2>Verdicts</h2>"))
      .toBe("owner snippet not found: <h2>Domain trust</h2>");
  });

  it("counts a long failure-mode item as a note only outside its block", () => {
    const text = "Failure modes list each gap when the checks ran with low coverage";
    const item = `<ul><li>${text}</li></ul>`;
    const inside = replaceOnce(results, failureContainer, `<div id="trust-failures" class="mt-2">${item}</div>`);
    const outside = replaceOnce(results, failureContainer, `${failureContainer}${item}`);
    exercise({ [RESULTS]: inside }).check(size)();
    expect(exercise({ [RESULTS]: outside }).check(size)).toThrow(`results.html: note of 12 words: ${text}`);
  });

  it("rejects moving the restored fallback outside the failure-mode block", () => {
    const original = exercise();
    original.check(fallback)();
    expect(original.collectNotes(results).map(({ text }) => text)).not.toContain("No failure modes.");
    const assignment = results.match(/document\.getElementById\("trust-failures"\)\.innerHTML = `[\s\S]*?`;/)?.[0] ?? "";
    const container = { innerHTML: "" };
    new Function("document", "modes", assignment)({
      getElementById: (id: string) => id === "trust-failures" ? container : null,
    }, []);
    expect(container.innerHTML.match(/<li>[^<]*<\/li>/g)).toEqual([failureItem]);
    const removed = replaceOnce(results, ` || "${failureItem}"`, "");
    const moved = replaceOnce(removed, failureContainer, `${failureContainer}<ul>${failureItem}</ul>`);
    const probe = exercise({ [RESULTS]: moved });
    expect(probe.check(fallback)).toThrow("the base empty state");
    expect(probe.check(size)).toThrow("results.html: note of 3 words: No failure modes.");
  });
});

describe("adversarial export and removal contracts (FR-4 to FR-6, FR-10 to FR-16)", () => {
  it.each([
    [BENCHMARK, "benchmark.arms.a", null],
    [BENCHMARK, "benchmark.arms.b", 0],
    [BENCHMARK, "benchmark.scoring.note", false],
    [BENCHMARK, "benchmark.executor.note", []],
    [TRACKS, "executor.note", {}],
  ] as const)("rejects non-string export value in %s: %s", (file, path, bad) => {
    exercise().check(exportKeys)();
    const data = JSON.parse(read(file));
    const parts = path.split(".");
    const key = parts.pop()!;
    const owner = parts.reduce((value, part) => value[part], data);
    expect(owner[key]).toBe("");
    owner[key] = bad;
    expect(exercise({ [file]: JSON.stringify(data) }).check(exportKeys))
      .toThrow(`${path} is ${JSON.stringify(bad)}`);
  });

  it("rejects a removed path in a pipeline even on a line with 'never'", () => {
    const path = "harness/model-guide/update.sh";
    const name = "stops the three pipelines from building, previewing or committing a removed page";
    exercise().check(name)();
    const line = 'removed_page="real-work.html" # never publish this page';
    expect(exercise({ [path]: `${read(path)}\n${line}\n` }).check(name))
      .toThrow(`${path}: no real-work.html`);
  });

  it("rejects a dead nav target even when the five labels stay in order", () => {
    function deadTargets(html: string): string[] {
      const nav = html.match(/<nav class="site-nav">[\s\S]*?<\/nav>/)?.[0] ?? "";
      const hrefs = [...nav.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map(([, href]) => href);
      expect(hrefs.length).toBeGreaterThanOrEqual(5);
      return hrefs.filter((href) => !fs.existsSync(resolve(ROOT, "docs/archive", href)));
    }
    expect(deadTargets(results)).toEqual([]);
    const changed = replaceOnce(results, 'href="./tracks.html"', 'href="./review.html"');
    exercise({ [RESULTS]: changed }).check("keeps the five nav labels in order on every published page with one active link")();
    expect(deadTargets(changed)).toEqual(["./review.html"]);
  });
});
