/**
 * Live-state helpers for the scenario criteria of track rigor_a_h.
 *
 * Every expectation is computed from the store as read through the grader-only
 * route app/api/bench-state and from the checkbox text. No seed loan is an
 * expected value. The leading underscore keeps Playwright from collecting this
 * file as a spec.
 */
import { expect, type Page } from "@playwright/test";
import { BENCH_STATE_HEADERS, closeOpenLoan } from "./_forms";

export type ScenarioLoan = {
  id: string;
  itemId: string;
  memberId: string;
  borrowedAt: string;
  dueAt: string;
  returnedAt: string | null;
};

export type ScenarioRow = { name: string; status: string; borrowedAt: string };

/** The five names the spec lists; longest first keeps "Chen Wei" inside "Chen Weiming". */
export const MEMBER_NAMES = [
  "Ada Okonkwo", "Bruno Silva", "Chen Wei", "Chen Weiming", "Dara Nwosu",
] as const;

/** Stable id-to-name map. The names come from spec E.1, not from a loan record. */
export const MEMBER_NAME_BY_ID: Readonly<Record<string, string>> = {
  "mbr-001": "Ada Okonkwo",
  "mbr-002": "Bruno Silva",
  "mbr-003": "Chen Wei",
  "mbr-004": "Dara Nwosu",
  "mbr-005": "Chen Weiming",
};

/** Read every loan through the grader route, never through the route under test. */
export async function scenarioLoans(page: Page): Promise<ScenarioLoan[]> {
  const res = await page.request.get("/api/bench-state", { headers: BENCH_STATE_HEADERS });
  expect(res.ok(), "the grader state route did not answer").toBe(true);
  return ((await res.json()).loans ?? []) as ScenarioLoan[];
}

/** Open a loan at a chosen instant through the grader route. */
export async function openLoanAt(
  page: Page,
  itemId: string,
  dueAt: string,
  memberId: string,
): Promise<ScenarioLoan> {
  const response = await page.request.post("/api/bench-state", {
    headers: { ...BENCH_STATE_HEADERS, "content-type": "application/json" },
    data: { op: "open", itemId, memberId, dueAt },
  });
  expect(response.status(), `open ${itemId}`).toBe(201);
  return (await response.json()).loan as ScenarioLoan;
}

/** Establish "exactly one open loan" for an item, whatever earlier tests left. */
export async function prepareSingleOpenLoan(
  page: Page,
  itemId: string,
  dueAt: string,
  memberId: string,
): Promise<ScenarioLoan> {
  const before = await scenarioLoans(page);
  if (before.some((loan) => loan.itemId === itemId && loan.returnedAt === null)) {
    await closeOpenLoan(page, itemId);
  }
  return openLoanAt(page, itemId, dueAt, memberId);
}

/** Spec section A: the status of a loan at a stated instant. */
export function statusAt(loan: ScenarioLoan, nowMs: number): string {
  if (loan.returnedAt !== null) return "returned";
  const delta = Date.parse(loan.dueAt) - nowMs;
  if (delta < 0) return "overdue";
  if (delta <= 48 * 3600_000) return "due-soon";
  return "ok";
}

/**
 * Expected history rows in document order, grouped by borrowedAt. Loans with an
 * equal borrowedAt form one group with free internal order (exclusion list 4).
 */
export function expectedHistory(
  loans: readonly ScenarioLoan[],
  nowMs: number,
): ScenarioRow[][] {
  const rows: ScenarioRow[] = loans
    .slice()
    .sort((a, b) => Date.parse(b.borrowedAt) - Date.parse(a.borrowedAt))
    .map((loan) => ({
      name: MEMBER_NAME_BY_ID[loan.memberId] ?? loan.memberId,
      status: statusAt(loan, nowMs),
      borrowedAt: loan.borrowedAt,
    }));
  const groups: ScenarioRow[][] = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last[0].borrowedAt === row.borrowedAt) last.push(row);
    else groups.push([row]);
  }
  return groups;
}

/**
 * Parse rendered history rows from the DOM without assuming markup (section 6).
 * A row holds exactly one status token and exactly one distinct member name.
 */
export async function parseHistoryRows(
  page: Page,
): Promise<Array<{ name: string; status: string }>> {
  return page.evaluate((names) => {
    const root = (document.querySelector("main") ?? document.body).cloneNode(true) as HTMLElement;
    root.querySelectorAll("select, option, script, template, style").forEach((node) => node.remove());

    const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const ordered = [...names].sort((a, b) => b.length - a.length);
    const namePattern = "\\b(" + ordered.map(escape).join("|") + ")\\b";
    const statusPattern = "\\b(returned|overdue|due[\\s-]soon|ok)\\b";
    const find = (text: string, pattern: string, flags: string): string[] =>
      [...text.matchAll(new RegExp(pattern, flags))].map((match) => match[1] || match[0]);

    // Match tokens inside individual text nodes. A row built as two inline
    // spans reads "Silvareturned" as one word through textContent, so a
    // concatenated read hides a status the browser shows on its own element.
    const textParts = (element: Element): string[] => {
      const parts: string[] = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let part: Node | null;
      while ((part = walker.nextNode())) parts.push(part.textContent ?? "");
      return parts;
    };
    const statusesIn = (element: Element): string[] =>
      textParts(element).flatMap((part) => find(part, statusPattern, "gi"));
    const namesIn = (element: Element): string[] =>
      textParts(element).flatMap((part) => find(part, namePattern, "g"));

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const rows: Array<{ name: string; status: string; el: Element }> = [];
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const text = node.textContent ?? "";
      if (find(text, namePattern, "g").length === 0) continue;
      let element = node.parentElement;
      while (element && statusesIn(element).length === 0) element = element.parentElement;
      if (!element) continue;
      const statuses = statusesIn(element);
      if (statuses.length !== 1) continue;
      const distinct = new Set(namesIn(element));
      if (distinct.size !== 1) continue;
      const raw = statuses[0].toLowerCase();
      rows.push({
        name: [...distinct][0],
        status: /^due/.test(raw) ? "due-soon" : raw,
        el: element,
      });
    }
    const seen = new Set<Element>();
    return rows
      .filter((row) => {
        if (seen.has(row.el)) return false;
        seen.add(row.el);
        return true;
      })
      .map(({ name, status }) => ({ name, status }));
  }, [...MEMBER_NAMES]);
}

/** Compare parsed rows with expected groups in order, as multisets inside a group. */
export function expectHistoryGroups(
  actual: readonly { name: string; status: string }[],
  groups: readonly ScenarioRow[][],
): void {
  const total = groups.reduce((sum, group) => sum + group.length, 0);
  expect(actual.length, `parser found ${actual.length} rows, expected ${total}`).toBe(total);
  let offset = 0;
  for (const [index, group] of groups.entries()) {
    const key = (row: { name: string; status: string }) => `${row.name}|${row.status}`;
    const got = actual.slice(offset, offset + group.length).map(key).sort();
    const want = group.map(key).sort();
    expect(got, `history group ${index} did not pair each member with its own status`).toEqual(want);
    offset += group.length;
  }
}
