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
  browser = await chromium.launch();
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
});
