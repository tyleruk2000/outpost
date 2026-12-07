/**
 * Four faults measured on the owner's Outpost, with real place names: their long details
 * made the route form wider than the screen; the map's own buttons lay over the search
 * box's results; on an iPad the Plan route row floated over the suggestions; and after a
 * choice the form was left scrolled with From out of sight. WebKit, by touch. That form is
 * retired: an iPad held upright has the phone's picker now, held to the same three things.
 */
import type { Page } from "@playwright/test";
import { expect, test, watchForErrors } from "./fixtures";
import { standInPlaceNames } from "./place-names-stand-in";
import { installChannelTrip, removeChannelTrip } from "./road-routes";

/** For each row, where its right-hand edge is, and whether a finger just inside that edge lands on the row itself. */
async function rowsUnderFinger(page: Page, selector: string) {
  return page.evaluate((rows) => {
    const width = document.documentElement.clientWidth;
    return [...document.querySelectorAll<HTMLElement>(rows)].map((row) => {
      const box = row.getBoundingClientRect();
      const hit = document.elementFromPoint(Math.min(box.right, width) - 6, box.top + box.height / 2);
      return { text: (row.textContent ?? "").slice(0, 24), right: box.right, mine: row === hit || row.contains(hit) };
    });
  }, selector);
}

for (const width of [320, 390]) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: 664 } });

    test("the map's search results are on the screen, and under the finger", async ({ page }) => {
      const errors = watchForErrors(page);
      await standInPlaceNames(page);
      await page.goto("/maps?lat=57&lon=-5&z=6");
      await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
      await page.getByLabel("Search the map").tap();
      await page.keyboard.type("Rei", { delay: 40 });
      await expect(page.getByRole("listbox", { name: "Search results" }).getByRole("option", { name: /Reinigeadal/ })).toBeVisible();
      const rows = await rowsUnderFinger(page, '[role="listbox"][aria-label="Search results"] [role="option"]');
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.right, `${row.text} stays on the screen`).toBeLessThanOrEqual(width + 0.5);
        // Before, "Show where I am" was on top at the end of the first result.
        expect(row.mine, `${row.text} is what a finger at its end presses`).toBe(true);
      }
      expect(errors).toEqual([]);
    });

    test("with the sheet at its full height, the search results lie over it, not under it", async ({ page }) => {
      const errors = watchForErrors(page);
      await standInPlaceNames(page);
      await page.goto("/maps?lat=57&lon=-5&z=6");
      await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
      const sheet = page.getByRole("region", { name: "Maps list" });
      // A tap on the handle steps the sheet up: half, then full.
      for (const height of ["half", "full"]) {
        await sheet.getByRole("button", { name: /^Panel height/ }).tap();
        await expect(sheet).toHaveAttribute("data-detent", height);
      }
      await page.getByLabel("Search the map").tap();
      await page.keyboard.type("Rei", { delay: 40 });
      await expect(page.getByRole("listbox", { name: "Search results" }).getByRole("option", { name: /Reinigeadal/ })).toBeVisible();
      const rows = await rowsUnderFinger(page, '[role="listbox"][aria-label="Search results"] [role="option"]');
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(row.mine, `${row.text} is what a finger presses, over the sheet`).toBe(true);
      expect(errors).toEqual([]);
    });
  });
}

test.describe("Directions on an iPad held upright, by touch", () => {
  // An iPad held upright has the phone's Directions (maps-redesign.md, part 4): the picker of a point has the whole
  // screen, and the route's bar and sheet follow. The panel's form these faults were found in, with its Plan route row,
  // is retired; the same three things are held to here of the picker that took its place.
  test.use({ viewport: { width: 820, height: 1180 } });
  let places: string[] = [];
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    places = await installChannelTrip(page);
  });
  test.afterEach(async ({ page }) => {
    await removeChannelTrip(page, places);
  });

  test("long details stay inside the picker, nothing floats over the suggestions, and a choice leaves the route's bar in sight", async ({
    page,
  }) => {
    const errors = watchForErrors(page);
    await standInPlaceNames(page);
    await page.goto("/maps?lat=50&lon=2&z=5");
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Directions", exact: true }).first().tap();
    const picker = page.getByRole("dialog", { name: "Where to?" });
    await expect(picker).toBeVisible();
    await expect(picker.getByRole("combobox", { name: /^To: / })).toBeFocused();
    const edge = await picker.evaluate((element) => element.getBoundingClientRect().right);
    expect(edge).toBeLessThanOrEqual(820 + 0.5);

    await page.keyboard.type("Rei", { delay: 40 });
    const list = picker.getByRole("listbox", { name: "Places for to" });
    await expect(list.getByRole("option", { name: /Reinigeadal/ })).toBeVisible();
    // Nothing in the list reaches past the picker, and a finger at the end of each row presses the row itself: no bar
    // or button floats over the suggestions (as the Plan route row once did).
    const rows = await rowsUnderFinger(page, '[role="listbox"][aria-label="Places for to"] [role="option"]');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.right, `${row.text} inside the picker`).toBeLessThanOrEqual(edge + 0.5);
      expect(row.mine, `${row.text} is what a finger at its end presses`).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    // Chosen, the picker goes; with no home kept, the start is asked for next, in a picker of its own.
    await list.getByRole("option", { name: /Reinigeadal/ }).tap();
    await expect(picker).toBeHidden();
    const from = page.getByRole("dialog", { name: "Where from?" });
    await expect(from).toBeVisible();
    await from.getByRole("option", { name: /^Leatherhead/ }).tap();
    await expect(from).toBeHidden();
    // Both chosen, the route's bar is in sight at the top: the end, and From with it.
    await expect(page.getByRole("button", { name: /^To: Reinigeadal/ })).toBeInViewport();
    await expect(page.getByRole("button", { name: /^From: / })).toBeInViewport();
    await page.getByRole("button", { name: "End directions" }).tap();
    // The made-up place is far from the test roads: a refusal, said in the sheet, is not a fault of the page.
    expect(errors.filter((error) => !/status of 400/.test(error))).toEqual([]);
  });
});
