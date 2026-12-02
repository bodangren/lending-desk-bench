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
    const root = document.querySelector("main") ?? document.body;

    const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const ordered = [...names].sort((a, b) => b.length - a.length);
    const namePattern = "\\b(" + ordered.map(escape).join("|") + ")\\b";
    const statusPattern = "\\b(returned|overdue|due[\\s-]soon|ok)\\b";
    const find = (text: string, pattern: string, flags: string): string[] =>
      [...text.matchAll(new RegExp(pattern, flags))].map((match) => match[1] || match[0]);
    const ignored = new Set(["SELECT", "OPTION", "SCRIPT", "TEMPLATE", "STYLE"]);

    // Visual hiding only. aria-hidden removes text from the accessibility
    // tree but leaves it on screen, so it must stay in the rendered text.
    const hidden = (element: Element): boolean => {
      for (let node: Element | null = element; node; node = node.parentElement) {
        if (node.hasAttribute("hidden")) return true;
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") {
          return true;
        }
        const width = parseFloat(style.width);
        const height = parseFloat(style.height);
        if (style.overflow === "hidden" && width <= 1 && height <= 1 && style.position !== "static") {
          return true;
        }
      }
      return false;
    };

    // Read text as the browser renders it. Adjacent text nodes keep their
    // whitespace, so "Chen Wei" plus "ming" stays "Chen Weiming". A break is
    // a rendered line boundary, so no token may cross it. A space is added
    // only between sibling elements, which would otherwise fuse a name and a
    // status into one word.
    const textOf = (element: Element): string => {
      const parts: string[] = [];
      const walk = (node: Node): void => {
        let previousWasElement = false;
        for (const child of Array.from(node.childNodes)) {
          if (child.nodeType === Node.TEXT_NODE) {
            parts.push(child.nodeValue ?? "");
            previousWasElement = false;
          } else if (child.nodeType === Node.ELEMENT_NODE) {
            const childElement = child as Element;
            if (ignored.has(childElement.tagName) || hidden(childElement)) continue;
            if (childElement.tagName === "BR") {
              parts.push("\n");
              previousWasElement = false;
              continue;
            }
            if (previousWasElement) parts.push(" ");
            walk(childElement);
            previousWasElement = true;
          }
        }
      };
      walk(element);
      return parts.join("").replace(/[ \t]+/g, " ").trim();
    };

    const qualifies = (element: Element): { name: string; status: string } | null => {
      if (hidden(element) || ignored.has(element.tagName)) return null;
      const text = textOf(element);
      const statuses = find(text, statusPattern, "gi");
      const names = new Set(find(text, namePattern, "g"));
      if (statuses.length !== 1 || names.size !== 1) return null;
      const raw = statuses[0].toLowerCase();
      return { name: [...names][0], status: /^due/.test(raw) ? "due-soon" : raw };
    };

    const rows: Array<{ name: string; status: string; el: Element }> = [];
    for (const element of [root, ...root.querySelectorAll("*")]) {
      const row = qualifies(element);
      if (!row) continue;
      // Keep row boundaries: the lowest qualifying element owns the row.
      const nested = Array.from(element.querySelectorAll("*")).some((child) => qualifies(child) !== null);
      if (nested) continue;
      rows.push({ ...row, el: element });
    }
    return rows.map(({ name, status }) => ({ name, status }));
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
