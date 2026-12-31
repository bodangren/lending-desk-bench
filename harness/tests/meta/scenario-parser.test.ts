import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { parseHistoryRows } from "../e2e/_scenario";

/**
 * Parser cases of Review A (RA-2) for `parseHistoryRows` in
 * `harness/tests/e2e/_scenario.ts`. Each case renders real markup in a
 * headless browser and calls the real parser. A correct parser joins visible
 * name and status tokens across inline descendants, keeps row boundaries, and
 * skips hidden rows. Each case names its finding and fails until Green fixes
 * the parser.
 */

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

async function parsedRows(html: string): Promise<Array<{ name: string; status: string }>> {
  const page: Page = await browser.newPage();
  try {
    await page.setContent(`<main>${html}</main>`);
    return await parseHistoryRows(page);
  } finally {
    await page.close();
  }
}

describe("history-row parser (RA-2)", () => {
  it("parses a name split across inline elements", async () => {
    const rows = await parsedRows(
      `<div class="row"><span>Bruno <b>Silva</b></span><span>returned</span></div>`,
    );
    expect(rows, "RA-2: a visible name split across inline elements must parse as one row").toEqual([
      { name: "Bruno Silva", status: "returned" },
    ]);
  });

  it("parses a status split across visible nodes", async () => {
    const rows = await parsedRows(
      `<div class="row"><span>Ada Okonkwo</span><span>Due </span><span>soon</span></div>`,
    );
    expect(rows, "RA-2: a visible status split into 'Due ' and 'soon' nodes must parse as due-soon").toEqual([
      { name: "Ada Okonkwo", status: "due-soon" },
    ]);
  });

  it("ignores a hidden row while keeping row boundaries", async () => {
    const rows = await parsedRows(
      `<div class="row"><span>Ada Okonkwo</span><span>returned</span></div>` +
        `<div class="row" style="display: none"><span>Bruno Silva</span><span>ok</span></div>` +
        `<div class="row"><span>Chen Wei</span><span>overdue</span></div>`,
    );
    expect(rows, "RA-2: a hidden row must not count, and visible rows must stay separate").toEqual([
      { name: "Ada Okonkwo", status: "returned" },
      { name: "Chen Wei", status: "overdue" },
    ]);
  });

  it("preserves a contiguous name split with no whitespace", async () => {
    const rows = await parsedRows(
      `<div class="row"><span>Chen Wei<b>ming</b></span><span>returned</span></div>`,
    );
    expect(rows, "RA-2: a contiguous inline split must read as one name token").toEqual([
      { name: "Chen Weiming", status: "returned" },
    ]);
  });

  it("reads a visible status inside aria-hidden", async () => {
    const rows = await parsedRows(
      `<div class="row"><span>Bruno Silva</span><span aria-hidden="true">returned</span></div>`,
    );
    expect(rows, "RA-2: aria-hidden does not hide text visually, so the visible status must read").toEqual([
      { name: "Bruno Silva", status: "returned" },
    ]);
  });

  it("ignores a visibility-hidden token", async () => {
    const rows = await parsedRows(
      `<div class="row"><span>Ada Okonkwo</span><span>returned</span></div>` +
        `<div class="row"><span>Bruno Silva</span><span style="visibility: hidden">ok</span></div>`,
    );
    expect(rows, "RA-2: a row whose status is visibility-hidden must not count").toEqual([
      { name: "Ada Okonkwo", status: "returned" },
    ]);
  });

  it("ignores a row with the hidden attribute", async () => {
    const rows = await parsedRows(
      `<table><tr><td>Ada Okonkwo</td><td>returned</td></tr>` +
        `<tr hidden><td>Bruno Silva</td><td>ok</td></tr></table>`,
    );
    expect(rows, "RA-2: a row with the hidden attribute must not count").toEqual([
      { name: "Ada Okonkwo", status: "returned" },
    ]);
  });

  it("ignores visually-hidden screen-reader text", async () => {
    const rows = await parsedRows(
      `<style>.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);}</style>` +
        `<div class="row"><span>Ada Okonkwo</span><span>returned</span></div>` +
        `<div class="row"><span class="sr-only">Bruno Silva</span><span>ok</span></div>`,
    );
    expect(rows, "RA-2: clipped 1px screen-reader text is not visible and must not count").toEqual([
      { name: "Ada Okonkwo", status: "returned" },
    ]);
  });

  it("splits tokens at a line break element", async () => {
    const rows = await parsedRows(
      `<div class="row"><span>Bruno<br>Silva</span><span>returned</span></div>`,
    );
    expect(rows, "RA-2: a break splits the name as rendered, so no name token may fuse across it").toEqual([]);
  });
});
