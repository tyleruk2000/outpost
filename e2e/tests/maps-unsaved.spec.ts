/**
 * Maps on a wide screen: nothing done is lost unasked (docs/development/maps-redesign.md, the rulings after review).
 * Directions' ends are kept for the tab however it is left, and come back when it is opened again; its own Start again
 * starts afresh. Directions from a found point while a route is being drawn asks first, and starts only once answered.
 */
import { api, expect, test, watchForErrors } from "./fixtures";
import { CENTRE, type InstalledTestMaps, installTestMaps, removeTestMaps } from "./map-fixture";
import { MAPS_PANEL, openLayers, takeUpTool } from "./maps-phone";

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

  test("Directions' ends come back however it was left, until its own Start again", async ({ page }) => {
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
    // Ending takes Directions' own history entry back with it, a moment later; a reload asked for
    // while that is on its way is aborted by it.
    await expect.poll(() => page.evaluate(() => history.state?.outpostMaps?.depth ?? 0)).toBe(0);
    await page.reload();
    await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible({ timeout: 20_000 });
    await panel.getByRole("button", { name: "To: not chosen. Change" }).click();
    await asksFrom();
    await expect(panel.getByRole("button", { name: "To: Kept spec bothy. Change" })).toBeVisible();
    expect(await page.evaluate(() => Object.keys(localStorage).some((key) => key.includes("directions.kept")))).toBe(false);

    // Its own Clear: afresh, asking where to.
    await panel.getByRole("button", { name: "Start again" }).click();
    await expect(page.getByRole("dialog", { name: "Where to?" })).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("outpost.maps.directions.kept"))).toBeNull();
    expect(errors).toEqual([]);
  });

  test("a place typed in the panel's form is asked about before its way back or Cancel throws it away", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=13`);
    await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible({ timeout: 20_000 });
    const panel = page.locator(MAPS_PANEL);
    // A new place, named: "← Places" asks, as the phone's close button and the route's Cancel do.
    const box = (await page.locator(".outpost-map canvas").first().boundingBox())!;
    await page.mouse.click(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { button: "right" });
    await page.getByRole("menuitem", { name: "Save a place here" }).click();
    const name = panel.getByRole("textbox", { name: "Name" });
    await name.fill("Half-typed shed");
    await panel.getByRole("button", { name: "Places", exact: true }).click();
    const ask = page.getByRole("alertdialog", { name: "Discard this place?" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Keep editing" }).click();
    await expect(name).toHaveValue("Half-typed shed");
    await panel.getByRole("button", { name: "Cancel" }).click();
    await ask.getByRole("button", { name: "Discard place" }).click();
    await expect(panel.getByRole("button", { name: /^Kept spec bothy/ })).toBeVisible();
    expect((await api(page, "GET", "/api/maps/markers")).markers.map((marker: { name: string }) => marker.name)).not.toContain(
      "Half-typed shed",
    );
    // A saved place changed: asked by its own name. Unchanged, Close closes at once.
    await panel.getByRole("button", { name: /^Kept spec bothy/ }).click();
    await panel.getByRole("button", { name: "Close", exact: true }).click();
    await expect(panel.getByRole("button", { name: /^Kept spec bothy/ })).toBeVisible();
    await panel.getByRole("button", { name: /^Kept spec bothy/ }).click();
    await panel.getByRole("textbox", { name: "Note" }).fill("A note not saved");
    await panel.getByRole("button", { name: "Places", exact: true }).click();
    await page
      .getByRole("alertdialog", { name: "Discard the changes to “Kept spec bothy”?" })
      .getByRole("button", { name: "Discard changes" })
      .click();
    await expect(panel.getByRole("button", { name: /^Kept spec bothy/ })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("a route being drawn is asked about before Directions or an area to draw takes its presses", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=13`);
    await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible({ timeout: 20_000 });
    const panel = page.locator(MAPS_PANEL);
    const drawTwoPoints = async () => {
      await takeUpTool(page, "Draw a route");
      // Each press is waited for: a press in the same instant as the tool is taken up comes before the map is
      // listening for points, and the route asked about below would have none.
      await expect(panel.getByText(/^No points yet\./)).toBeVisible();
      const box = (await page.locator(".outpost-map canvas").first().boundingBox())!;
      await page.mouse.click(box.x + box.width / 2 - 60, box.y + box.height / 2);
      await expect(panel.getByText("First point placed. Place the next one.")).toBeVisible();
      await page.mouse.click(box.x + box.width / 2 + 60, box.y + box.height / 2 + 30);
      await expect(panel.getByText(/^2 points\./)).toBeVisible();
    };
    await drawTwoPoints();
    const ask = page.getByRole("alertdialog", { name: "Discard this route?" });

    // Directions to a point found by its coordinates: asked first; kept drawing, Directions has not begun.
    const directionsHere = async () => {
      await page.getByLabel("Search the map").fill(`${CENTRE.lat + 0.01}, ${CENTRE.lon + 0.01}`);
      await page.getByRole("option").first().click();
      await page.getByRole("button", { name: "Directions to here" }).click();
    };
    await directionsHere();
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Keep drawing" }).click();
    await expect(panel.getByRole("button", { name: "End directions" })).toHaveCount(0);
    await directionsHere();
    await ask.getByRole("button", { name: "Discard route" }).click();
    await expect(panel.getByRole("button", { name: /^To: Point at / })).toBeVisible();
    const from = page.getByRole("dialog", { name: "Where from?" });
    if (await from.isVisible()) await page.keyboard.press("Escape");
    await panel.getByRole("button", { name: "End directions" }).click();

    // An area to keep offline drawn on the map takes the same presses: the route is asked about first.
    await drawTwoPoints();
    const layers = await openLayers(page);
    await layers.getByRole("button", { name: /^Offline maps/ }).click();
    await page.getByRole("dialog", { name: "Offline maps" }).getByRole("button", { name: "Draw an area" }).click();
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Discard route" }).click();
    await expect(page.getByRole("region", { name: "Draw an area" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop drawing" })).toHaveCount(1);
    expect(errors).toEqual([]);
  });
});
