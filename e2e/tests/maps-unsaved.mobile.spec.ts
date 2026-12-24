/**
 * Maps on a phone: nothing done in a task is lost unasked from outside it (docs/development/maps-redesign.md, the
 * rulings after review). A place being changed meets a link to another place (quick search); the card that comes back
 * after a place is put away is the right one; a place removed elsewhere while its form is open can still be saved.
 */
import type { Page } from "@playwright/test";
import { api, expect, test, watchForErrors } from "./fixtures";
import { CENTRE, type InstalledTestMaps, installTestMaps, removeTestMaps } from "./map-fixture";
import { mapAtRest } from "./settled";

test.use({ viewport: { width: 390, height: 844 } });

const taskBar = (page: Page) => page.locator("header[data-task-bar]");

const atRest = (page: Page) => mapAtRest(page);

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

    // A link to another saved place on Maps' own address (/maps?marker=…, as quick search and a contact's place give):
    // asked first, kept as it was on Keep editing. Followed as the router follows any move in the history.
    const toSpring = () =>
      page.evaluate((id) => {
        // An entry as the router makes one: a key of its own and the next index.
        const idx = ((window.history.state as { idx?: number } | null)?.idx ?? 0) + 1;
        window.history.pushState({ usr: null, key: `spec${Date.now()}`, idx }, "", `/maps?marker=${id}`);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, made[1]!);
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

  test("a saved place moved with the cross and not saved is asked about before a link takes its place", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=14`);
    await atRest(page);
    const dismiss = page.getByRole("button", { name: "Dismiss" });
    if (await dismiss.isVisible()) await dismiss.tap();

    const card = await openCard(page, "Unsaved spec hut");
    await card.getByRole("button", { name: "Move", exact: true }).tap();
    await expect(taskBar(page).getByRole("heading", { name: "Move “Unsaved spec hut”" })).toBeVisible();
    await atRest(page);
    // A press on the map brings the cross, and the place with it, to the point pressed.
    const box = (await page.locator(".outpost-map canvas").first().boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2 + 60, box.y + box.height / 3);
    await expect(taskBar(page).getByText(/^Moved /)).toBeVisible();

    const toSpring = () =>
      page.evaluate((id) => {
        const idx = ((window.history.state as { idx?: number } | null)?.idx ?? 0) + 1;
        window.history.pushState({ usr: null, key: `spec${Date.now()}`, idx }, "", `/maps?marker=${id}`);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, made[1]!);
    await toSpring();
    const ask = page.getByRole("alertdialog", { name: "Discard the changes to “Unsaved spec hut”?" });
    await ask.getByRole("button", { name: "Keep editing" }).tap();
    await expect(taskBar(page).getByText(/^Moved /)).toBeVisible();

    await toSpring();
    await ask.getByRole("button", { name: "Discard changes" }).tap();
    await expect(page.getByRole("region", { name: /Unsaved spec spring/ })).toBeVisible();
    await expect(taskBar(page)).toHaveCount(0);
    const { markers } = await api<{ markers: Array<{ id: string; lat: number }> }>(page, "GET", "/api/maps/markers");
    expect(markers.find((marker) => marker.id === made[0])?.lat).toBeCloseTo(CENTRE.lat + 0.002, 6);
    expect(errors).toEqual([]);
  });

  test("a place deleted from its card's Edit leaves the sheet as it was under the card, not raised on Places", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=14`);
    await atRest(page);
    const dismiss = page.getByRole("button", { name: "Dismiss" });
    if (await dismiss.isVisible()) await dismiss.tap();

    const card = await openCard(page, "Unsaved spec spring");
    await card.getByRole("button", { name: "Edit", exact: true }).tap();
    await page.getByRole("button", { name: "Delete", exact: true }).tap();
    await page.getByRole("alertdialog", { name: "Delete “Unsaved spec spring”?" }).getByRole("button", { name: "Delete place" }).tap();
    await expect(taskBar(page)).toHaveCount(0);
    const sheet = page.getByRole("region", { name: "Maps list" });
    await expect(sheet.getByRole("button", { name: /^Panel height/ })).toHaveAttribute("aria-label", /lowered/);
    await expect(sheet.getByRole("button", { name: /^Places/ })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("a new place put away brings back no card of a place edited and saved before it", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=14`);
    await atRest(page);
    const dismiss = page.getByRole("button", { name: "Dismiss" });
    if (await dismiss.isVisible()) await dismiss.tap();

    const card = await openCard(page, "Unsaved spec hut");
    await card.getByRole("button", { name: "Edit", exact: true }).tap();
    await page.getByRole("textbox", { name: "Note" }).fill("Saved note");
    await taskBar(page).getByRole("button", { name: "Save", exact: true }).tap();
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Close" }).tap();
    await expect(card).toHaveCount(0);

    await page.getByRole("button", { name: "Tools", exact: true }).tap();
    await page
      .getByRole("dialog", { name: "Tools" })
      .getByRole("button", { name: /^Save a place/ })
      .tap();
    await page.getByRole("button", { name: "Use this point" }).tap();
    await taskBar(page).getByRole("button", { name: "Stop saving a place" }).tap();
    await page.getByRole("alertdialog", { name: "Discard this place?" }).getByRole("button", { name: "Discard place" }).tap();
    await expect(taskBar(page)).toHaveCount(0);
    // Kept: what is asserted is that no card comes up after the discard, and nothing happening has no state to wait for.
    await page.waitForTimeout(500);
    await expect(page.getByRole("region", { name: /Unsaved spec hut/ })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a place removed on another device while its form is open is saved as a new place", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=14`);
    await atRest(page);
    const dismiss = page.getByRole("button", { name: "Dismiss" });
    if (await dismiss.isVisible()) await dismiss.tap();

    const card = await openCard(page, "Unsaved spec hut");
    await card.getByRole("button", { name: "Edit", exact: true }).tap();
    await page.getByRole("textbox", { name: "Note" }).fill("Kept though removed");
    await api(page, "DELETE", `/api/maps/markers/${made[0]}`);
    await expect(page.getByText("“Unsaved spec hut” was removed on another device. Save keeps it as a new place.")).toBeVisible({
      timeout: 15_000,
    });
    await expect(taskBar(page).getByText("A new place")).toBeVisible();
    await taskBar(page).getByRole("button", { name: "Save", exact: true }).tap();
    await expect(page.getByText("“Unsaved spec hut” is saved to your places.")).toBeVisible();
    const { markers } = await api<{ markers: Array<{ id: string; name: string; note: string }> }>(page, "GET", "/api/maps/markers");
    const kept = markers.find((marker) => marker.name === "Unsaved spec hut");
    expect(kept?.note).toBe("Kept though removed");
    if (kept) made.push(kept.id);
    expect(errors).toEqual([]);
  });

  test("a tool taken up from Tools is put down by Back straight after, staying on Maps", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto("/");
    await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=14`);
    await atRest(page);
    await page.getByRole("button", { name: "Tools", exact: true }).tap();
    await page
      .getByRole("dialog", { name: "Tools" })
      .getByRole("button", { name: /^Measure a distance/ })
      .tap();
    await expect(taskBar(page).getByRole("heading", { name: /^Measure/ })).toBeVisible();
    await page.goBack({ waitUntil: "commit" });
    await expect(taskBar(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/maps/);
  });

  test("the map and the task in hand survive a household switched on another device", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    const listed = await api<{ households: Array<{ id: string }>; currentId: string }>(page, "GET", "/api/households");
    const other = await api<{ household: { id: string } }>(page, "POST", "/api/households", { name: "E2E Unsaved spec van" });
    try {
      await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=14`);
      await atRest(page);
      const dismiss = page.getByRole("button", { name: "Dismiss" });
      if (await dismiss.isVisible()) await dismiss.tap();
      // A mark on the map's canvas: a map made again has a canvas of its own.
      await page
        .locator(".outpost-map canvas")
        .first()
        .evaluate((canvas) => canvas.setAttribute("data-spec", "first"));
      await page.getByRole("button", { name: "Tools", exact: true }).tap();
      await page
        .getByRole("dialog", { name: "Tools" })
        .getByRole("button", { name: /^Measure a distance/ })
        .tap();
      await expect(taskBar(page).getByRole("heading", { name: /^Measure/ })).toBeVisible();
      await page.getByRole("button", { name: "Add centre" }).tap();
      const middle = async () => {
        const [west, south, east, north] = ((await page.locator(".outpost-map").getAttribute("data-map-bounds")) ?? "")
          .split(",")
          .map(Number);
        return { lat: (south! + north!) / 2, lon: (west! + east!) / 2 };
      };
      await atRest(page);
      const before = await middle();

      // Switched elsewhere: every query is asked again.
      // Every cached query is reset when the current household changes: the saved places are one, asked for again.
      const askedAgain = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/maps/markers", { timeout: 20_000 });
      await api(page, "PUT", "/api/households/current", { id: other.household.id });
      await askedAgain;
      await atRest(page);
      await expect(page.locator('.outpost-map canvas[data-spec="first"]')).toHaveCount(1);
      await expect(taskBar(page).getByRole("heading", { name: /^Measure/ })).toBeVisible();
      await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();
      // The view is where it was, not where Maps opened (the camera's padding may settle a few pixels).
      const after = await middle();
      expect(Math.abs(after.lat - before.lat)).toBeLessThan(0.005);
      expect(Math.abs(after.lon - before.lon)).toBeLessThan(0.005);
      expect(errors).toEqual([]);
    } finally {
      await api(page, "PUT", "/api/households/current", { id: listed.currentId });
      await api(page, "DELETE", `/api/households/${other.household.id}?confirm=true`);
    }
  });
});
