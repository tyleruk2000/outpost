/**
 * Directions on a desktop with the keyboard alone: quick search to Directions, whose picker
 * over the panel has the keyboard; typing and Enter for the end, then for the start it asks
 * for; the route, planned with no button, takes the keyboard; Tab to Save and Enter. Nothing
 * is pressed with the mouse and nothing is focused by the test itself.
 */
import type { Page } from "@playwright/test";
import { api, expect, test, watchForErrors } from "./fixtures";
import { installChannelTrip, removeChannelTrip } from "./road-routes";

/** Presses Tab until what has focus is what `wanted` says, as a person would; fails if it is not reached. */
async function tabTo(page: Page, wanted: (element: { tag: string; label: string; text: string }) => boolean, what: string) {
  for (let step = 0; step < 60; step += 1) {
    await page.keyboard.press("Tab");
    const now = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      const label =
        element?.getAttribute("aria-label") ??
        (element?.id ? document.querySelector(`label[for="${element.id}"]`)?.textContent : null) ??
        "";
      return { tag: element?.tagName.toLowerCase() ?? "", label: label.trim(), text: (element?.textContent ?? "").trim() };
    });
    if (wanted(now)) return;
  }
  throw new Error(`${what} was not reached with Tab`);
}

test("Directions with the keyboard alone: quick search, both ends, the route, save", async ({ page }) => {
  test.setTimeout(150_000);
  const errors = watchForErrors(page);
  await page.goto("/");
  const places = await installChannelTrip(page);
  try {
    await page.goto("/maps?lat=49&lon=3&z=5");
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Search and go to" });
    await expect(palette.getByRole("combobox")).toBeFocused({ timeout: 15_000 });
    await page.keyboard.type("directions", { delay: 20 });
    await expect(palette.getByRole("option").first()).toContainText("Directions");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Directions", exact: true })).toBeVisible();

    // The picker over the panel asks where to, its field with the keyboard; once the end is chosen it asks where from.
    for (const [label, dialog, typed, place] of [
      ["To", "Where to?", "Reim", "Reims"],
      ["From", "Where from?", "Leath", "Leatherhead"],
    ] as const) {
      const picker = page.getByRole("dialog", { name: dialog });
      await expect(picker.getByRole("combobox", { name: new RegExp(`^${label}: `) })).toBeFocused();
      await page.keyboard.type(typed, { delay: 30 });
      await expect(picker.getByRole("option").first()).toContainText(place);
      await page.keyboard.press("Enter");
      await expect(page.getByRole("button", { name: `${label}: ${place}. Change` })).toBeVisible();
    }
    // The route's totals take the keyboard, so the next Tab is in the route.
    await expect(page.getByRole("heading", { name: /\d km/ })).toBeFocused({ timeout: 60_000 });
    await tabTo(page, (element) => element.tag === "button" && element.text === "Save", "Save");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await api<{ routes: unknown[] }>(page, "GET", "/api/roads/routes")).routes.length).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await removeChannelTrip(page, places);
  }
});
