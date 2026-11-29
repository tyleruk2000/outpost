/**
 * Maps on a phone: nothing done in a task is lost unasked from outside it (docs/development/maps-redesign.md, the
 * rulings after review). A place being changed meets a link to another place (quick search); the card that comes back
 * after a place is put away is the right one; a place removed elsewhere while its form is open can still be saved.
 */
import type { Page } from "@playwright/test";
import { api, expect, test, watchForErrors } from "./fixtures";
import { CENTRE, type InstalledTestMaps, installTestMaps, removeTestMaps } from "./map-fixture";

test.use({ viewport: { width: 390, height: 844 } });

const taskBar = (page: Page) => page.locator("header[data-task-bar]");

const atRest = async (page: Page) => {
  await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(300);
};

/** Opens a saved place's card from the search bar. */
async function openCard(page: Page, name: string) {
  await page.getByLabel("Search the map").fill(name);
  await page.getByRole("option", { name: new RegExp(`^${name}`) }).tap();
  const card = page.getByRole("region", { name: new RegExp(name) });
  await expect(card).toBeVisible();
  return card;
}

test.describe("Maps on a phone, unsaved work", () => {
  let maps: InstalledTestMaps | undefined;
  const made: string[] = [];

  test.beforeEach(async ({ page }) => {
    maps = await installTestMaps(page);
    made.length = 0;
    for (const [name, step] of [
      ["Unsaved spec hut", 0.002],
      ["Unsaved spec spring", -0.002],
    ] as const)
      made.push(
        (await api<{ marker: { id: string } }>(page, "POST", "/api/maps/markers", { name, lat: CENTRE.lat + step, lon: CENTRE.lon + step }))
          .marker.id,
      );
  });

  test.afterEach(async ({ page }) => {
    for (const id of made) await api(page, "DELETE", `/api/maps/markers/${id}`).catch(() => undefined);
    await removeTestMaps(page, maps);
  });

  test("a link to another place asks before a place's changes are lost", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=14`);
    await atRest(page);
    const dismiss = page.getByRole("button", { name: "Dismiss" });
    if (await dismiss.isVisible()) await dismiss.tap();

    const card = await openCard(page, "Unsaved spec hut");
    await card.getByRole("button", { name: "Edit", exact: true }).tap();
    const note = page.getByRole("textbox", { name: "Note" });
    await note.fill("Key under the stone");

    // Quick search's link to another saved place (/maps?marker=…): asked first, kept as it was on Keep editing.
    const toSpring = async () => {
      await page.keyboard.press("Control+k");
      const palette = page.getByRole("dialog", { name: "Search and go to" });
      await palette.getByRole("combobox").fill("Unsaved spec spring");
      await expect(palette.getByRole("option").first()).toContainText("Unsaved spec spring");
      await page.keyboard.press("Enter");
    };
    await toSpring();
    const ask = page.getByRole("alertdialog", { name: "Discard the changes to “Unsaved spec hut”?" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Keep editing" }).tap();
    await expect(note).toHaveValue("Key under the stone");
    await expect(taskBar(page).getByText("Not saved yet")).toBeVisible();

    // Discard: the other place's card, as the link asked.
    await toSpring();
    await ask.getByRole("button", { name: "Discard changes" }).tap();
    await expect(page.getByRole("region", { name: /Unsaved spec spring/ })).toBeVisible();
    await expect(taskBar(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
