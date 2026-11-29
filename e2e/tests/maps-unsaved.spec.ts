/**
 * Maps on a wide screen: nothing done is lost unasked (docs/development/maps-redesign.md, the rulings after review).
 * Directions' ends are kept for the tab however it is left, and come back when it is opened again; its own Clear starts
 * afresh. Directions from a found point while a route is being drawn asks first, and starts only once answered.
 */
import { api, expect, test, watchForErrors } from "./fixtures";
import { CENTRE, type InstalledTestMaps, installTestMaps, removeTestMaps } from "./map-fixture";
import { MAPS_PANEL } from "./maps-phone";

test.describe("Maps on a wide screen, kept work", () => {
  let maps: InstalledTestMaps | undefined;
  const made: string[] = [];

  test.beforeEach(async ({ page }) => {
    maps = await installTestMaps(page);
    made.length = 0;
    made.push(
      (
        await api<{ marker: { id: string } }>(page, "POST", "/api/maps/markers", {
          name: "Kept spec bothy",
          lat: CENTRE.lat + 0.003,
          lon: CENTRE.lon + 0.003,
        })
      ).marker.id,
    );
  });

  test.afterEach(async ({ page }) => {
    for (const id of made) await api(page, "DELETE", `/api/maps/markers/${id}`).catch(() => undefined);
    await removeTestMaps(page, maps);
  });

  test("Directions' ends come back however it was left, until its own Clear", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=13`);
    await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible({ timeout: 20_000 });
    const panel = page.locator(MAPS_PANEL);
    await panel.getByRole("button", { name: "To: not chosen. Change" }).click();
    const picker = page.getByRole("dialog", { name: "Where to?" });
    await picker.getByRole("combobox").fill("Kept spec");
    await picker.getByRole("option", { name: /^Kept spec bothy/ }).click();
    // With no home to start from, the start is asked next: put away, the end stays.
    const asksFrom = async () => {
      if (await page.getByRole("dialog", { name: "Where from?" }).isVisible()) await page.keyboard.press("Escape");
    };
    await asksFrom();
    await expect(panel.getByRole("button", { name: "To: Kept spec bothy. Change" })).toBeVisible();

    // Ended, then a reload: opened again, it is as it was, the picker asking nothing.
    await panel.getByRole("button", { name: "End directions" }).click();
    await page.reload();
    await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible({ timeout: 20_000 });
    await panel.getByRole("button", { name: "To: not chosen. Change" }).click();
    await asksFrom();
    await expect(panel.getByRole("button", { name: "To: Kept spec bothy. Change" })).toBeVisible();
    expect(await page.evaluate(() => Object.keys(localStorage).some((key) => key.includes("directions.kept")))).toBe(false);

    // Its own Clear: afresh, asking where to.
    await panel.getByRole("button", { name: "Clear the route" }).click();
    await expect(page.getByRole("dialog", { name: "Where to?" })).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("outpost.maps.directions.kept"))).toBeNull();
    expect(errors).toEqual([]);
  });
});
