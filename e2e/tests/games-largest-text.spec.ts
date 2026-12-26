/**
 * The allotment and the Steading on a laptop with the text at its largest: the plot or map and the
 * column beside it share the width, so the column stays wide enough to read (not a word to a line)
 * and nothing scrolls sideways. Before 26 December 2026 the board kept its whole width and the
 * column was squeezed to a sliver, its buttons sticking out past the edge of the page.
 */
import type { Page } from "@playwright/test";
import { api, expect, test, watchForErrors } from "./fixtures";

test.use({ viewport: { width: 1280, height: 800 } });

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("games with the largest text on a laptop", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("outpost.textSize", "largest"));
  });

  test("the allotment's stall is beside the plot at a readable width", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/games/allotment");
    const stall = page.getByRole("heading", { name: "The stall" });
    await expect(stall).toBeVisible();
    // The column the stall is in: at least 14 em of the largest text.
    const width = await stall.evaluate((el) => el.parentElement!.parentElement!.getBoundingClientRect().width);
    const em = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).fontSize));
    expect(width).toBeGreaterThanOrEqual(14 * em);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });

  test("the Steading's land, before and after founding, leaves its column a readable width", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/games/steading");
    await api(page, "DELETE", "/api/games/steading");
    await page.reload();
    const em = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).fontSize));
    const seed = page.getByRole("textbox", { name: "Seed" });
    await expect(seed).toBeVisible();
    expect(await seed.evaluate((el) => el.closest("form")!.getBoundingClientRect().width)).toBeGreaterThanOrEqual(14 * em);
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    await seed.fill("outpost-tests-1");
    await page.getByRole("button", { name: "Found the settlement" }).click();
    await expect(page.getByText("outpost-tests-1", { exact: true })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await api(page, "DELETE", "/api/games/steading");
    expect(errors).toEqual([]);
  });
});

test.describe("Sudoku on a 320 px phone with the largest text", () => {
  test.use({ viewport: { width: 320, height: 568 } });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("outpost.textSize", "largest"));
  });

  test("Notes, Undo, Check, the digits and Erase each keep their words inside the button", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/games/sudoku");
    await expect(page.getByRole("group", { name: "Number pad" })).toBeVisible();
    // What a button holds (its icon and words) measured as drawn, against the button's own box. They ran 3 to 6 px past it.
    const spill = await page.locator("main button").evaluateAll((buttons) =>
      buttons
        .filter(
          (button) => button.closest('[role="group"][aria-label="Number pad"]') || /^(Notes|Undo|Check)/.test(button.textContent ?? ""),
        )
        .map((button) => {
          const box = button.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(button);
          const inside = [...range.getClientRects(), ...[...button.querySelectorAll("svg")].map((svg) => svg.getBoundingClientRect())];
          const over = Math.max(0, ...inside.map((rect) => Math.max(box.left - rect.left, rect.right - box.right)));
          return { name: (button.textContent ?? "").trim(), over: Math.round(over * 10) / 10 };
        })
        .filter(({ over }) => over > 0.5),
    );
    expect(spill).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
});
