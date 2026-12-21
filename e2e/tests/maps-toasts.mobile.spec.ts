/**
 * Messages on Maps on a phone stand above the map's readout and credits, not over them: the
 * coordinates copied from the readout are said in a message that leaves the readout in sight.
 * The same above a card that has the sheet's place (a route just saved): the message stood over
 * the card's title and its close button (outpost-8q97). And a message a finger has touched goes
 * when its six seconds are over: the library that draws it held it for as long as nothing else
 * was touched.
 *
 * Every press here is a touch (`tap`), never a click: a click leaves the browser's mouse resting
 * where it was made, a message that comes up under it is "pointed at" and held, and a phone has no
 * mouse. That is what held the message in the walk where this was first seen.
 *
 * Pictures are attached to the report, and kept in OUTPOST_E2E_SHOTS when it names a folder.
 */
import type { Page } from "@playwright/test";
import { api, expect, test } from "./fixtures";
import { CENTRE, type InstalledTestMaps, installTestMaps, removeTestMaps } from "./map-fixture";
import { motionOver } from "./settled";

for (const size of [
  { width: 320, height: 568 },
  { width: 390, height: 664 },
]) {
  test.describe(`Maps' messages at ${size.width} by ${size.height}`, () => {
    test.use({ viewport: size, permissions: ["clipboard-read", "clipboard-write"] });

    test("a message stands above the readout and the credits", async ({ page }, info) => {
      await page.goto("/maps?lat=54.45&lon=-3.2&z=9");
      await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
      const copy = page.getByRole("button", { name: /^Copy these coordinates/ });
      await copy.tap();
      const message = page.locator("[data-sonner-toast]").filter({ hasText: /^Copied / });
      await expect(message).toBeVisible();
      // Once it has come up (sonner slides it in, from the moment it marks the message as mounted).
      await expect(message).toHaveAttribute("data-mounted", "true");
      await motionOver(page);
      const shot = await page.screenshot();
      await info.attach(`toast-${size.width}`, { body: shot, contentType: "image/png" });
      const folder = process.env.OUTPOST_E2E_SHOTS;
      if (folder) await page.screenshot({ path: `${folder}/${info.project.name}-toast-${size.width}.png` });
      const toast = (await message.boundingBox())!;
      const readout = (await page.locator(".outpost-readout-coords").boundingBox())!;
      expect(toast.y + toast.height, "the message ends above the readout").toBeLessThanOrEqual(readout.y);
      expect(toast.y, "and is on the screen").toBeGreaterThanOrEqual(0);
    });
  });
}

const SAVED = "“Message spec fell” is saved to your routes.";

/** Draws a route of two points and saves it by name, with touches only: its card takes the sheet's place and a message says it is saved. */
async function saveARoute(page: Page): Promise<void> {
  await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=13`);
  await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(450);
  await page.getByRole("button", { name: /^Tools(:|$)/ }).tap();
  const tools = page.getByRole("dialog", { name: "Tools" });
  await tools.getByRole("button", { name: /^Draw a route/ }).tap();
  await expect(tools).toBeHidden();
  const bar = page.locator("header[data-task-bar]");
  await expect(bar.getByRole("heading", { name: "Draw a route" })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(450);
  const cross = (await page.locator("[data-centre-mark]").boundingBox())!;
  const centre = { x: cross.x + cross.width / 2, y: cross.y + cross.height / 2 };
  await page.touchscreen.tap(centre.x - 40, centre.y - 20);
  await page.touchscreen.tap(centre.x + 30, centre.y + 10);
  await expect(bar.getByText(/ · 2 points$/)).toBeVisible();
  await page.locator('section[data-task-sheet][aria-label="Draw a route"]').getByRole("button", { name: "Done" }).tap();
  const name = bar.getByRole("textbox", { name: "Name" });
  await expect(name).toBeFocused();
  await name.fill("Message spec fell");
  await bar.getByRole("button", { name: "Save" }).tap();
  await expect(page.getByText(SAVED)).toBeVisible();
  await expect(page.getByRole("region", { name: /Message spec fell/ })).toBeVisible();
  // Once the message has come up and the card with it.
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: SAVED })).toHaveAttribute("data-mounted", "true");
  await motionOver(page);
}

for (const setUp of [
  { name: "320 by 568, the largest text, dark", width: 320, height: 568, root: 24, scheme: "dark" as const },
  { name: "390 by 664, light", width: 390, height: 664, root: 16, scheme: "light" as const },
]) {
  test.describe(`a message while a card has the sheet's place, ${setUp.name}`, () => {
    test.use({ viewport: { width: setUp.width, height: setUp.height }, colorScheme: setUp.scheme, timezoneId: "Europe/London" });
    let maps: InstalledTestMaps | undefined;

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((size) => {
        const apply = () => document.documentElement.style.setProperty("font-size", `${size}px`, "important");
        if (document.documentElement) apply();
        document.addEventListener("DOMContentLoaded", apply);
      }, setUp.root);
      maps = await installTestMaps(page);
    });
    test.afterEach(async ({ page }) => {
      const { tracks } = await api<{ tracks: Array<{ id: string; name: string }> }>(page, "GET", "/api/maps/tracks");
      for (const track of tracks.filter((one) => one.name.startsWith("Message spec")))
        await api(page, "DELETE", `/api/maps/tracks/${track.id}`);
      await removeTestMaps(page, maps);
    });

    test("stands above the card and its credits, and the card's Close is pressed under it", async ({ page }, info) => {
      await saveARoute(page);
      const message = page.locator("[data-sonner-toast]").filter({ hasText: SAVED });
      const card = page.getByRole("region", { name: /Message spec fell/ });
      const shot = await page.screenshot();
      await info.attach(`toast-over-card-${setUp.width}`, { body: shot, contentType: "image/png" });
      const folder = process.env.OUTPOST_E2E_SHOTS;
      if (folder) await page.screenshot({ path: `${folder}/${info.project.name}-toast-over-card-${setUp.width}.png` });
      const toast = (await message.boundingBox())!;
      const cardBox = (await card.boundingBox())!;
      const credits = (await page.locator(".outpost-credits").boundingBox())!;
      expect(toast.y, "the whole message is on the screen").toBeGreaterThanOrEqual(0);
      expect(toast.y + toast.height, "the message ends above the card").toBeLessThanOrEqual(cardBox.y);
      // Above the credits over the card too, where the map above the card is as tall as the message. With the largest text
      // on the smallest phone it is not: the message keeps its top on the screen, and its foot comes down over the credits.
      if (setUp.root === 16) expect(toast.y + toast.height, "and above the credits over the card").toBeLessThanOrEqual(credits.y);
      const close = (await card.getByRole("button", { name: "Close" }).boundingBox())!;
      expect(toast.y + toast.height, "clear of the card's close button").toBeLessThanOrEqual(close.y);
      // The message is still up, and nothing of it is in the way of the card's close button.
      await card.getByRole("button", { name: "Close" }).tap({ timeout: 3_000 });
      await expect(card).toBeHidden();
      // The Maps list is back, and the message stands on it and the readout as before.
      await expect(page.locator('section[aria-label="Maps list"]')).toBeVisible();
    });

    test("goes when its six seconds are over, though a finger has touched it", async ({ page }) => {
      await saveARoute(page);
      const message = page.locator("[data-sonner-toast]").filter({ hasText: SAVED });
      const box = (await message.boundingBox())!;
      // On its words, not on its close button: as a press meant for something under it lands.
      await page.touchscreen.tap(box.x + box.width / 3, box.y + box.height / 2);
      // Held while touched, then its time runs again: gone within its six seconds and a little. Before, it was still
      // there a quarter of a minute later, and until something else was touched.
      await expect(message, "gone when its time is over, with nothing else touched").toHaveCount(0, { timeout: 9_000 });
    });

    test("goes when its six seconds are over, though a touch on it was cancelled", async ({ page }) => {
      await saveARoute(page);
      const message = page.locator("[data-sonner-toast]").filter({ hasText: SAVED });
      const box = (await message.boundingBox())!;
      const at = { x: Math.round(box.x + box.width / 3), y: Math.round(box.y + box.height / 2) };
      // A finger down on the message, and the touch taken away by the system (a gesture from the edge, a call): no "up".
      const session = await page.context().newCDPSession(page);
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
      await session.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
      await expect(message, "gone when its time is over").toHaveCount(0, { timeout: 9_000 });
    });
  });
}
