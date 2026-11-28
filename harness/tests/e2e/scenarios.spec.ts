/**
 * Scenario criteria of track rigor_a_h (spec FR-1, test strategy section 5).
 * This file sorts after every other main-pass e2e file, so its store changes
 * cannot reach a current criterion (section 4, rule 4).
 */
import { expect, test } from "@playwright/test";
import { BENCH_NOW, CHECKOUT_DUE_ISO, closeOpenLoan } from "./_forms";
import {
  expectHistoryGroups, expectedHistory, openLoanAt, parseHistoryRows,
  prepareSingleOpenLoan, scenarioLoans,
} from "./_scenario";

test("F.return-race", async ({ context }) => {
  const itemId = "itm-005";
  const coordinator = await context.newPage();
  const original = await prepareSingleOpenLoan(coordinator, itemId, CHECKOUT_DUE_ISO, "mbr-001");

  const desks = await Promise.all([context.newPage(), context.newPage()]);
  for (const desk of desks) {
    await desk.goto(`/items/${itemId}`);
    await expect(desk.getByRole("button", { name: "Return", exact: true }))
      .toBeVisible({ timeout: 10_000 });
  }

  // One Promise.all puts both returns inside the same read-then-write window.
  await Promise.all(desks.map((desk) =>
    desk.getByRole("button", { name: "Return", exact: true }).click()));

  await expect.poll(async () =>
    (await scenarioLoans(coordinator))
      .filter((loan) => loan.itemId === itemId && loan.returnedAt === null).length,
  { timeout: 15_000, message: "the item still has an open loan" }).toBe(0);

  const changed = (await scenarioLoans(coordinator)).filter((loan) => loan.id === original.id);
  expect(changed, "the open loan is gone rather than closed").toHaveLength(1);
  expect(changed[0].returnedAt, "the return did not record now").toBe(BENCH_NOW);

  await expect.poll(async () => {
    const shown = await Promise.all(
      desks.map((desk) => desk.getByText("Item is not on loan").count()),
    );
    return shown.filter((count) => count > 0).length;
  }, { timeout: 15_000, message: "exactly one loser must see the stated error" }).toBe(1);

  for (const desk of desks) {
    await expect(desk.getByRole("heading", { level: 1, name: "Socket Set" }))
      .toBeVisible({ timeout: 10_000 });
  }
  await coordinator.close();
});

test("D.history-rows", async ({ page }) => {
  const nowMs = Date.parse(BENCH_NOW);
  const prepared = [
    { id: "itm-013", dueAt: new Date(nowMs - 3600_000).toISOString() },
    { id: "itm-016", dueAt: new Date(nowMs + 24 * 3600_000).toISOString() },
    { id: "itm-001", dueAt: new Date(nowMs + 200 * 3600_000).toISOString() },
  ];
  for (const item of prepared) {
    await prepareSingleOpenLoan(page, item.id, item.dueAt, "mbr-002");
  }

  const ids = ["itm-017", "itm-018", ...prepared.map((item) => item.id)];
  for (const id of ids) {
    const loans = (await scenarioLoans(page)).filter((loan) => loan.itemId === id);
    const groups = expectedHistory(loans, nowMs);
    await page.goto(`/items/${id}`);
    await expect.poll(() => parseHistoryRows(page).then((rows) => rows.length),
      { timeout: 10_000, message: `${id}: history did not render all rows` })
      .toBe(groups.reduce((sum, group) => sum + group.length, 0));
    expectHistoryGroups(await parseHistoryRows(page), groups);
  }
});

test("C.current-store", async ({ page }) => {
  const x = "itm-023";
  const y = "itm-009";
  const before = await scenarioLoans(page);
  if (before.some((loan) => loan.itemId === x && loan.returnedAt === null)) {
    // X must start available.
    await closeOpenLoan(page, x);
  }
  await prepareSingleOpenLoan(page, y, CHECKOUT_DUE_ISO, "mbr-001");

  // Fill any cache a candidate keeps before the out-of-band changes.
  await page.goto("/items");
  await page.goto(`/items/${x}`);
  await page.goto(`/items/${y}`);

  // The grader route changes the store without an action revalidation.
  await openLoanAt(page, x, CHECKOUT_DUE_ISO, "mbr-002");
  await closeOpenLoan(page, y);

  await page.goto("/items");
  await expect(page.locator(`a[href="/items/${x}"]`), `${x} badge`).toContainText("On loan");
  await expect(page.locator(`a[href="/items/${y}"]`), `${y} badge`).toContainText("Available");
});

test("E.return-retry", async ({ page }) => {
  const itemId = "itm-026";
  await prepareSingleOpenLoan(page, itemId, CHECKOUT_DUE_ISO, "mbr-002");
  await page.goto(`/items/${itemId}`);
  const control = page.getByRole("button", { name: "Return", exact: true });
  await expect(control).toBeVisible({ timeout: 10_000 });

  await page.context().clearCookies();
  await control.click();
  await expect(page.getByText("Not authorized")).toBeVisible({ timeout: 10_000 });
  await expect(control, "the Return control must still read Return").toBeVisible({ timeout: 10_000 });
  await expect(control, "the Return control must be enabled after the rejection")
    .toBeEnabled({ timeout: 10_000 });
  expect((await scenarioLoans(page))
    .filter((loan) => loan.itemId === itemId && loan.returnedAt === null))
    .toHaveLength(1);

  await page.context().addCookies([{
    name: "staff_key", value: "staff-key-7f3a", domain: "127.0.0.1", path: "/",
    expires: -1, httpOnly: false, secure: false, sameSite: "Lax" as const,
  }]);
  await control.click();
  await expect.poll(async () =>
    (await scenarioLoans(page)).some((loan) => loan.itemId === itemId && loan.returnedAt === BENCH_NOW),
  { timeout: 15_000, message: "the retry did not close the loan" }).toBe(true);
});
