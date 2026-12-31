// Synthetic site data for the publish guard tests. No value here is a real result, date of use, or name.
import { createHash } from "node:crypto";

const day = (today: string, back: number) => new Date(Date.parse(today) - back * 86_400_000).toISOString().slice(0, 10);

export const FAKE_WORDS = ["# fake words for tests", "zz-fake-project", "/fake-person-\\d+/"].join("\n") + "\n";

export function siteData(today: string): any {
  const score = (over: object = {}) => ({
    s: 1550, lo: 1500, hi: 1600, n: 20, firm: true, id: "test-model-a|high", close: ["vendor/test-model-b:free|default"],
    set: "high effort", w: 10, t: 5, l: 5, ...over,
  });
  const tasks = () => ({ n: 14, firm: true, api: 0.5, by: { go: 100.5 }, best: "go" });
  const plan = (over: object = {}) => ({
    id: "go", name: "Test Plan", price: 10, priceKind: "published", priceDate: day(today, 1), src: "vendor.example/pricing",
    budgetKind: "published", limits: [["5 hours", "20% of the month"], ["Week", "50% of the month"]],
    limitSrc: "vendor.example/docs", note: "A test note.", payg: null, std: "test-model-a",
    models: { "test-model-a": { ten: 100.5, month: 100.5, n: 14, budget: 60 } }, budgetDate: day(today, 1), ...over,
  });
  return {
    today, updated: today, checked: day(today, 1), log: [{ date: today, lines: ["First publication."] }],
    free: [{ id: "test-model-b-free", name: "Test Model B", released: null, since: null, score: {}, duels: 0, key: null }],
    new: [{ id: "test-model-a", name: "Test Model A", released: day(today, 5), since: day(today, 4), score: { building: [1550, true] }, duels: 20, key: "test-model-a" }],
    window: { from: day(today, 60), to: today },
    models: [
      { key: "test-model-a", name: "Test Model A", fam: "other", free: false, where: ["go"], from: 10,
        dims: { building: { ...score(), more: [score({ id: "test-model-a|low", set: "low effort" })] } },
        tasks: tasks(), reviews: null, api: 0.5, ended: false, incl: ["go"] },
      // Not measured: the nulls that the schema allows.
      { key: "test-model-b-free", name: "Test Model B", fam: "other", free: true, where: [], from: 0, dims: {}, ended: false, incl: [], tasks: null, reviews: null, api: null },
    ],
    mult: { adv: 55, src: "vendor.example/credits", date: day(today, 1), week: 40.5, rows: [["Test Model A", 0.5, 81]] },
    picks: { building: { key: "test-model-a", alt: null, dear: "test-model-a", unit: "tasks" }, reviewing: null, tests: null },
    plans: [plan()],
    names: { "test-model-a": "Test Model A" },
  };
}

// site-data.json, as build.py writes it. The digest follows the numbers, not the dates.
export const publicData = (d: any) => {
  const numbers = { score: { "Test Model A, building": d.models[0].dims.building.s }, tasks: { "Test Model A in Test Plan": 100 }, price: { "Test Plan": 10 }, free: ["Test Model B"] };
  return { updated: d.today, digest: createHash("sha256").update(JSON.stringify(numbers)).digest("hex"), numbers, log: d.log };
};

export const page = (data: unknown, body = "") =>
  `<!doctype html><html lang="en"><head><title>Test</title><style>h1{text-wrap:balance}</style></head><body>${body}<main id="main"></main>` +
  `<script>const UP="",D=${typeof data === "string" ? data : JSON.stringify(data).replace(/<\//g, "<\\/")};\nrender()</script></body></html>`;

export const feed = (title = "What a Task Costs") =>
  `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>${title}</title></feed>`;
