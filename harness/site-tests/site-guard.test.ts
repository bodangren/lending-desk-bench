// site-design/guard.py: each check gets a planted fault that must stop the publish.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { FAKE_WORDS, feed, page, publicData, siteData } from "./fixtures/site-publish-data";

const GUARD = resolve(import.meta.dirname, "../../site-design/guard.py");
const TODAY = "2030-01-20";
const BOX = mkdtempSync(join(tmpdir(), "site-guard-"));
afterAll(() => rmSync(BOX, { recursive: true, force: true }));

type Files = Record<string, string>;
const site = (data: any = siteData(TODAY), extra: Files = {}): Files => ({
  "index.html": page(data), "subscriptions.html": page(data), "feed.xml": feed(), "site-data.json": JSON.stringify(publicData(siteData(TODAY))), ...extra,
});
let n = 0;
function guard(files: Files, words: string | null = FAKE_WORDS) {
  const root = join(BOX, String(++n)), stage = join(root, "stage"), list = join(root, "words.txt");
  mkdirSync(stage, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(stage, name)), { recursive: true });
    writeFileSync(join(stage, name), text);
  }
  if (words !== null) writeFileSync(list, words);
  const r = spawnSync("python3", [GUARD, stage], { encoding: "utf8", env: { ...process.env, SITE_TODAY: TODAY, SITE_PRIVATE_WORDS: list } });
  return { code: r.status, out: r.stdout };
}
const mutate = (change: (d: any) => void) => {
  const d = siteData(TODAY);
  change(d);
  return site(d);
};
function stops(files: Files, fault: RegExp, words?: string | null) {
  const r = guard(files, words);
  expect(r.out).toMatch(fault);
  expect(r.code).not.toBe(0);
}

describe("publish guard", () => {
  it("passes a good site, with vendor limit text and allowed nulls", () => {
    const r = guard(site());
    expect(r.out).toBe("guard: passed, 4 files\n");
    expect(r.code).toBe(0);
  });
  it("passes a plan without a confirmed price that shows none", () => {
    const d = siteData(TODAY);
    d.plans.push({ ...d.plans[0], id: "kodopro", price: 0, priceKind: "unconfirmed", priceDate: "2029-12-01", models: {} });
    expect(guard(site(d)).out).toContain("passed");
  });

  describe("1. allowed fields only", () => {
    it("unknown top key", () => stops(mutate((d) => (d.extra = 1)), /unknown field extra/));
    it("unknown nested key", () => stops(mutate((d) => (d.models[0].dims.building.runs = 1)), /unknown field runs/));
    it("unknown key in site-data.json only", () => stops({ ...site(), "site-data.json": JSON.stringify({ ...publicData(siteData(TODAY)), extra: 1 }) }, /site-data\.json: unknown field/));
    it("unknown key in a listed model", () => stops(mutate((d) => (d.free[0].stage = "x")), /unknown field stage/));
    it("no site-data.json", () => {
      const { "site-data.json": _, ...rest } = site();
      stops(rest, /site-data\.json: missing/);
    });
    it("wrong type", () => stops(mutate((d) => (d.models[0].free = "yes")), /expected true or false/));
    it("bad model key", () => stops(mutate((d) => (d.names["Some Name"] = "x")), /unknown dictionary key/));
    it("unknown plan id", () => stops(mutate((d) => (d.models[0].where = ["secretplan"])), /unknown form/));
    it("second data block", () => stops({ ...site(), "index.html": page(siteData(TODAY)) + page(siteData(TODAY)) }, /expected one data block/));
    it("page without data", () => stops({ ...site(), "index.html": "<html></html>" }, /expected one data block, found 0/));
    it("repeated key", () => stops({ ...site(), "index.html": page('{"today":"2030-01-20","today":"2030-01-20"}') }, /data block is not valid/));
    it("unexpected file", () => stops(site(undefined, { "data.csv": "a" }), /not an expected site file/));
    it("unknown JSON file", () => stops(site(undefined, { "other.json": "{}" }), /unknown published JSON/));
    it("missing page", () => {
      const { "feed.xml": _, ...rest } = site();
      stops(rest, /feed\.xml: missing/);
    });
    it("pages with different data", () => {
      const d = siteData(TODAY);
      d.names["test-model-a"] = "Other";
      stops({ ...site(), "subscriptions.html": page(d) }, /differs/);
    });
  });

  describe("2. private names", () => {
    const hidden = "hidden/which-model.html";
    it.each([
      ["listed word", "about ZZ-Fake-Project today", /private word, line 2/],
      ["listed pattern", "by fake-person-7", /private word, line 3/],
      ["email", "mail someone@example.org", /email address/],
      ["email as entity", "mail someone&#64;example.org", /email address/],
      ["home path", "/home/nobody/x", /home path/],
      ["tilde path", "~/notes/x", /home path/],
      ["session id", "ses_0123456789abcdef", /session id/],
      ["uuid", "123e4567-e89b-12d3-a456-426614174000", /uuid/],
      ["ULID", "01ARZ3NDEKTSV4RRFFQ69G5FAV", /ULID/],
      ["duel id", "see d-417", /duel id/],
      ["API key", "sk-abcdefghijklmnopqrstuvwx", /API key/],
    ])("%s", (_, text, fault) => {
      const r = guard(site(undefined, { [hidden]: page(siteData(TODAY), `<p>${text}</p>`) }));
      expect(r.out).toMatch(fault);
      expect(r.code).toBe(1);
      expect(r.out.toLowerCase()).not.toContain(text.toLowerCase()); // the fault line never repeats the text
    });
    it("word in the feed", () => stops({ ...site(), "feed.xml": feed("zz-fake-project") }, /feed\.xml: private word/));
    it("word in a key of site-data.json", () => {
      const p: any = publicData(siteData(TODAY));
      p.numbers.price["zz-fake-project"] = 1;
      stops({ ...site(), "site-data.json": JSON.stringify(p) }, /site-data\.json: private word/);
    });
    it("word written with JSON escapes", () => {
      const d = siteData(TODAY);
      d.plans[0].note = "zz-fake-project";
      const blob = JSON.stringify(d).replace("zz-fake", "z\\u007a-fake");
      stops({ ...site(d), "index.html": page(blob) }, /index\.html: private word/);
    });
    it("no list", () => stops(site(), /no readable list/, null));
    it("empty list", () => stops(site(), /list of private words is empty/, "# only a comment\n\n"));
    it("bad pattern in the list", () => stops(site(), /not a valid pattern/, "/(/\n"));
  });

  describe("3. account data", () => {
    it.each(["12 remaining", "plan balance 4", "used 40%", "40% used", "it resets at 10:00", "account name: x"])("%s", (text) =>
      stops(mutate((d) => (d.plans[0].note = text)), /account data/));
    it("in the page markup", () => stops(site(undefined, { "hidden/x.html": page(siteData(TODAY), "<p>Balance</p>") }), /account data/));
    it("a budget field of the meter", () => stops(mutate((d) => (d.plans[0].spent_usd = 3)), /field name for account data/));
  });

  describe("4. prices", () => {
    it("old check date", () => stops(mutate((d) => (d.plans[0].priceDate = "2030-01-05")), /checked 15 days ago/));
    it("14 days is still good", () => expect(guard(mutate((d) => (d.plans[0].priceDate = "2030-01-06"))).code).toBe(0));
    it("old published price of 0 (pay as you go)", () => stops(mutate((d) => Object.assign(d.plans[0], { price: 0, payg: true, priceDate: "2030-01-05" })), /checked 15 days ago/));
    it("date in the future", () => stops(mutate((d) => (d.plans[0].priceDate = "2030-01-21")), /in the future/));
    it("no date", () => stops(mutate((d) => delete d.plans[0].priceDate), /no price check date/));
    it("null date", () => stops(mutate((d) => (d.plans[0].priceDate = null)), /no price check date/));
    it("no source link", () => stops(mutate((d) => (d.plans[0].src = "")), /no source link/));
    it("unconfirmed price shown", () => stops(mutate((d) => (d.plans[0].priceKind = "estimate")), /shows a price that is not confirmed/));
    it("unconfirmed plan ranked", () => stops(mutate((d) => Object.assign(d.plans[0], { priceKind: "unconfirmed", price: null })), /ranks a plan without a confirmed price/));
    it("published price of 0", () => stops(mutate((d) => (d.plans[0].price = 0)), /published price is missing/));
    it("lowest price of a model not in a plan", () => stops(mutate((d) => (d.models[0].from = 3)), /lowest price is not a confirmed/));
  });

  describe("5. numbers", () => {
    it("NaN", () => stops({ ...site(), "index.html": page(JSON.stringify(siteData(TODAY)).replace('"week":40.5', '"week":NaN')) }, /data block is not valid/));
    it("null where a number is shown", () => stops(mutate((d) => (d.mult.week = null)), /D\.mult\.week: null/));
    it("empty text", () => stops(mutate((d) => (d.models[0].name = "")), /empty value/));
    it("the word undefined", () => stops(mutate((d) => (d.models[0].name = "undefined")), /empty value/));
    it("broken value in the feed", () => stops({ ...site(), "feed.xml": feed("NaN tasks") }, /broken value/));
    it("broken feed", () => stops({ ...site(), "feed.xml": "<feed>" }, /not a well-formed feed/));
    it("score from 3 duels", () => stops(mutate((d) => (d.models[0].dims.building.n = 3)), /fewer than 4 duels/));
    it("other setting from 3 duels", () => stops(mutate((d) => (d.models[0].dims.building.more[0].n = 3)), /fewer than 4 duels/));
    it("old data", () => stops(site(siteData("2030-01-16")), /data date is 4 days old/));
    it("no data date", () => stops(mutate((d) => delete d.today), /no date/));
    it("no plans", () => stops(mutate((d) => (d.plans = [])), /no plans/));
  });
});
