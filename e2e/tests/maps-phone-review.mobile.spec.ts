/**
 * Maps on a phone, put right after the review of 24 December 2026: a long press lifted over the menu it opened chooses
 * nothing, and the menu fits a phone held sideways (outpost-jjn1); Back straight after taking up Record a track, Print
 * or Estimated radio range puts the tool down, and Back during a recording leaves the recording running (outpost-zt8d);
 * the lowered sheet's grip bar is on its handle, and a quick flick raises it (outpost-du3e).
 *
 * Long presses and flicks are sent as raw touches (CDP), as a finger makes them; the holds and the flick's
 * steps are the input itself, a finger held down or moved for that long.
 */
import type { CDPSession, Page } from "@playwright/test";
import { expect, test, watchForErrors } from "./fixtures";
import { CENTRE, type InstalledTestMaps, installTestMaps, removeTestMaps } from "./map-fixture";
import { MAPS_SHEET, openTools } from "./maps-phone";
import { mapAtRest, steady } from "./settled";

test.use({ timezoneId: "Europe/London" });

const VIEW = `/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=13`;
const taskBar = (page: Page) => page.locator("header[data-task-bar]");
const menu = (page: Page) => page.getByRole("menu", { name: "At this point" });

async function touches(page: Page): Promise<CDPSession> {
  return page.context().newCDPSession(page);
}

/** A finger held still on the screen for `ms`, then lifted. */
async function hold(page: Page, at: { x: number; y: number }, ms: number): Promise<void> {
  const session = await touches(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  // Kept: the sleep is the input itself, a finger held down this long.
  await page.waitForTimeout(ms);
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

/** A finger drawn from `from` by `dy` pixels in `steps` moves `stepMs` apart, then lifted at once. */
async function flick(page: Page, from: { x: number; y: number }, dy: number, steps: number, stepMs: number): Promise<void> {
  const session = await touches(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let step = 1; step <= steps; step += 1) {
    // Kept: the pause is the input itself, the speed of the finger.
    await page.waitForTimeout(stepMs);
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: from.x, y: Math.round(from.y + (dy * step) / steps) }],
    });
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

async function openMaps(page: Page, url = VIEW): Promise<void> {
  await page.goto(url);
  await mapAtRest(page);
  const dismiss = page.getByRole("button", { name: "Dismiss" });
  if (await dismiss.isVisible()) await dismiss.tap();
}

/** The map's own area, clear of the bars over it. */
async function mapBox(page: Page) {
  return (await page.locator(".outpost-map").boundingBox())!;
}

test.describe("Maps on a phone after the review", () => {
  let maps: InstalledTestMaps | undefined;
  test.beforeEach(async ({ page }) => {
    maps = await installTestMaps(page);
  });
  test.afterEach(async ({ page }) => {
    await removeTestMaps(page, maps);
  });

  for (const path of ["the browser's own long press", "the app's own timed hold, as on an iPhone"] as const) {
    test(`a long press lifted over its menu chooses nothing, by ${path} (outpost-jjn1)`, async ({ page }) => {
      test.setTimeout(90_000);
      const errors = watchForErrors(page);
      await page.setViewportSize({ width: 390, height: 844 });
      if (path !== "the browser's own long press")
        // As on an iPhone, which has no contextmenu for a long press: the map times the hold itself.
        await page.addInitScript(() => window.addEventListener("contextmenu", (event) => event.stopImmediatePropagation(), true));
      await openMaps(page);
      const box = await mapBox(page);
      // Low on the map and towards its right, so the menu is pushed up and left over the finger: the finger is then over
      // one of its items, not its edge.
      await hold(page, { x: Math.round(box.x + box.width - 120), y: Math.round(box.y + box.height - 330) }, 900);
      await expect(menu(page)).toBeVisible();
      // Nothing was chosen by the lift: no tool taken up, the menu still open.
      await expect(taskBar(page)).toHaveCount(0);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(menu(page)).toBeVisible();
      // A tap of its own on an item does choose it.
      await menu(page).getByRole("menuitem", { name: "Measure from here" }).tap();
      await expect(taskBar(page).getByRole("heading", { name: /^Measure/ })).toBeVisible();
      expect(errors).toEqual([]);
    });
  }

  test("held sideways, the long-press menu fits and Copy coordinates can be reached (outpost-jjn1)", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 844, height: 390 });
    await openMaps(page);
    const box = await mapBox(page);
    await hold(page, { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + 40) }, 900);
    const opened = menu(page);
    await expect(opened).toBeVisible();
    await expect(taskBar(page)).toHaveCount(0);
    const frame = (await opened.boundingBox())!;
    expect(frame.y, "the menu's top on the screen").toBeGreaterThanOrEqual(0);
    expect(frame.y + frame.height, "the menu's foot on the screen").toBeLessThanOrEqual(390);
    const copy = opened.getByRole("menuitem", { name: "Copy coordinates" });
    await copy.scrollIntoViewIfNeeded();
    await steady(copy);
    const item = (await copy.boundingBox())!;
    expect(item.y + item.height, "Copy coordinates in sight").toBeLessThanOrEqual(frame.y + frame.height + 0.5);
    expect(item.y).toBeGreaterThanOrEqual(frame.y - 0.5);
  });

  const TOOLS = [
    { name: "Record a track", open: (page: Page) => page.getByRole("region", { name: "Record a track" }) },
    { name: "Print or save as PDF", open: (page: Page) => taskBar(page) },
    { name: "Estimated radio range", open: (page: Page) => page.getByRole("region", { name: "Estimated radio range" }) },
  ];
  for (const tool of TOOLS) {
    test(`Back straight after taking up ${tool.name} puts it down and stays on Maps (outpost-zt8d)`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/");
      await openMaps(page);
      const sheet = await openTools(page);
      await sheet.getByRole("button", { name: new RegExp(`^${tool.name}`) }).tap();
      await expect(tool.open(page)).toBeVisible({ timeout: 15_000 });
      await page.goBack({ waitUntil: "commit" });
      await expect(tool.open(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/maps/);
      await expect(page.locator(MAPS_SHEET)).toBeVisible();
    });
  }

  test("Back during a recording folds its card, then leaves for another screen with the recording still running (outpost-zt8d)", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const at = (steps: number) => ({ latitude: Number((CENTRE.lat + steps * 0.0005).toFixed(6)), longitude: CENTRE.lon, accuracy: 5 });
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation(at(0));
    // Home, then Maps by the bar of screens: one visit of Outpost, as a person goes.
    await page.goto("/");
    await page.locator('nav[aria-label="Main"]').getByRole("link", { name: "Maps" }).tap();
    await mapAtRest(page);
    const sheet = await openTools(page);
    await sheet.getByRole("button", { name: /^Record a track/ }).tap();
    await page.getByRole("button", { name: "Start recording" }).tap();
    const running = page.getByRole("region", { name: "Recording", exact: true });
    await expect(running).toContainText("Position good to 5 m.");
    await context.setGeolocation(at(1));
    await expect(running.locator("p").first()).toContainText("56 m (");

    // Back: the card folds to its line; Maps stays.
    await page.goBack({ waitUntil: "commit" });
    await expect(page.getByRole("button", { name: "Show the figures" })).toBeVisible();
    await expect(page).toHaveURL(/\/maps/);

    // Back again: Home, and the recording goes on there, saying so.
    await page.goBack({ waitUntil: "commit" });
    await expect(page).toHaveURL(/\/$/);
    const said = page.getByRole("status").filter({ hasText: /^Recording a track/ });
    await expect(said).toContainText("56 m so far");
    await context.setGeolocation(at(2));
    await expect(said).toContainText("111 m so far");

    // Leaving Outpost altogether while it runs is asked about first.
    let asked = "";
    page.once("dialog", (dialog) => {
      asked = dialog.type();
      void dialog.dismiss();
    });
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => asked).toBe("beforeunload");
    expect(errors).toEqual([]);
  });

  for (const width of [390, 320]) {
    test(`at ${width} px the lowered sheet's grip bar is on its handle, and a quick flick raises it (outpost-du3e)`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 568 });
      await openMaps(page);
      const handle = page.locator(MAPS_SHEET).getByRole("button", { name: /^Panel height/ });
      await expect(handle).toHaveAttribute("aria-label", /lowered/);
      const bar = handle.locator("span[aria-hidden]");
      const box = (await bar.boundingBox())!;
      const under = await page.evaluate(
        ({ x, y }) => {
          const found = document.elementFromPoint(x, y);
          return found?.closest("button")?.getAttribute("aria-label") ?? found?.tagName ?? null;
        },
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      );
      expect(under, "what is at the middle of the grip bar").toMatch(/^Panel height/);
      // A short quick flick up from the bar: 110 px in about 80 ms.
      await flick(page, { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + 10) }, -110, 4, 20);
      await expect(handle).toHaveAttribute("aria-label", /half/);
      await mapAtRest(page);
    });
  }
});
