/**
 * Layouts the owner decided on 6 December 2026, held at a phone's width: what a row of names, a contents list or a
 * grid of hours becomes on a phone, and that the wider screen keeps what it had.
 */
import type { Page } from "@playwright/test";
import { expect, test, watchForErrors } from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("Weather and hazards on a phone", () => {
  test("is one View picker naming the open tab, which a deep link opens; a wide screen keeps the row of tabs", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/prepare/weather?view=climate");
    const picker = page.getByRole("combobox", { name: "View" });
    await expect(picker).toBeVisible();
    await expect(picker).toHaveText("Climate");
    await expect(page.getByRole("tablist", { name: "Weather and hazards" })).toBeHidden();
    expect((await picker.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    // Its rows are the tabs, and choosing one opens it and gives it an address.
    await picker.tap();
    await page.getByRole("option", { name: "Barometer" }).tap();
    await expect(picker).toHaveText("Barometer");
    await expect(page).toHaveURL(/view=barometer/);
    await expect(page.getByRole("tabpanel")).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByRole("tablist", { name: "Weather and hazards" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Barometer" })).toHaveAttribute("aria-selected", "true");
    await expect(picker).toBeHidden();
    expect(errors).toEqual([]);
  });
});
