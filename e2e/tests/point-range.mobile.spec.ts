/**
 * "Estimated radio range from here" on a phone: from the menu a long press opens, with the card and the outline sharing
 * a small screen. The terrain is the two ridges of tools/terrain-fixture.mjs.
 */
import path from "node:path";
import type { Page, Request } from "@playwright/test";
import { api, expect, test, watchForErrors } from "./fixtures";
import { idle, ridgesAndRepeater } from "./repeater-range";
import { mapAtRest } from "./settled";

test.use({ viewport: { width: 390, height: 664 } });

const rangeAsked = (request: Request) => new URL(request.url()).pathname === "/api/maps/sight-range";

/** The range with a radio, as a person sees it on a phone, in a theme: kept beside the run's results for a person to look at. */
async function picture(page: Page, theme: "light" | "dark", name: string) {
  await page.emulateMedia({ colorScheme: theme });
  await page.locator(`html[data-theme="${theme}"]`).waitFor({ state: "attached" });
  // The map takes the theme's style: drawn again, then at rest.
  await mapAtRest(page);
  await page.screenshot({ path: path.join(test.info().project.outputDir, `${name}-${theme}.png`) });
}

/** A finger held on the map, as a long press is. */
async function hold(page: Page, at: { x: number; y: number }, ms: number): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  // Kept: the sleep is the input itself, a finger held down this long.
  await page.waitForTimeout(ms);
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

test("a radio range from a long press on a phone: the menu, the card in words, and the card put away", async ({ page }) => {
  const errors = watchForErrors(page);
  const { repeaterId, collectionId } = await ridgesAndRepeater(page, "e2e-point-range-phone");
  try {
    await page.goto("/maps?lat=57&lon=-3.4&z=10");
    await idle(page);
    // On the map itself, clear of the cards and the tools, held still as a long press is.
    const map = (await page.locator("canvas").first().boundingBox())!;
    await hold(page, { x: Math.round(map.x + 90), y: Math.round(map.y + 150) }, 900);
    const menu = page.getByRole("menu", { name: "At this point" });
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitem", { name: "Estimated radio range from here" }).tap();

    const card = page.locator(".outpost-map-card").filter({ has: page.getByRole("heading", { name: "Estimated radio range" }) });
    // Folded to two lines once drawn, in the sheet's place, so the shading has the map; opened with one press. A 2 m
    // handheld's reach unless told otherwise, and the folded line names it. The fixture's terrain runs out within 10 km
    // of the point on some bearings, so the share is of the ground held there (outpost-cpo8).
    const folded = page.getByRole("region", { name: "Estimated radio range" });
    await expect(folded).toContainText(/2 m handheld: .* of the ground held within 10 km in reach/, { timeout: 20_000 });
    expect((await folded.boundingBox())!.height, "the folded card").toBeLessThan(map.height * 0.25);
    await expect(page.getByRole("button", { name: "Copy these coordinates" })).toBeHidden();
    await idle(page);
    await picture(page, "light", "radio-reach-phone-folded");
    await picture(page, "dark", "radio-reach-phone-folded");
    await page.emulateMedia({ colorScheme: "light" });
    await folded.getByRole("button", { name: "Show the details" }).tap();
    await expect(card.getByText(/^Within reach of a 2 m handheld: .* of the ground held within 10 km/)).toBeVisible();
    const key = card.getByRole("list", { name: "What the map shows" });
    await expect(key.getByTestId("reach-bar")).toBeVisible();
    await expect(key.getByRole("list", { name: "Strength, weakest first" })).toHaveText(/^Weak.*Good.*Strong/);
    await picture(page, "light", "radio-reach-phone");
    await picture(page, "dark", "radio-reach-phone");
    await page.emulateMedia({ colorScheme: "light" });
    // The drawing of why the shape is so is brought into view when it is opened.
    await card.getByRole("button", { name: "Why this shape: look along one direction" }).tap();
    await expect(card.getByRole("slider", { name: /^Direction to look along/ })).toBeInViewport({ timeout: 5_000 });
    await card.getByRole("button", { name: "Why this shape: look along one direction" }).tap();
    // Short until asked; what to change is then in reach, a finger's size.
    await card.getByRole("button", { name: /^Heights and details/ }).tap();
    const radio = card.getByRole("combobox", { name: "Radio" });
    for (const control of [radio, card.getByLabel("Your aerial"), card.getByRole("radio", { name: "Car" })]) {
      await control.scrollIntoViewIfNeeded();
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    // Another radio, by a finger: asked with that radio, and named.
    const answered = page.waitForResponse((response) => rangeAsked(response.request()) && response.url().includes("radio=meshtastic"));
    await radio.tap();
    await page.getByRole("option", { name: "Meshtastic (868 MHz)" }).tap();
    await answered;
    await expect(card.getByText(/^Within reach of a Meshtastic \(868 MHz\): /)).toBeVisible({ timeout: 20_000 });
    // Line of sight only: as it always was.
    const sight = page.waitForResponse((response) => rangeAsked(response.request()) && !response.url().includes("radio="));
    await radio.tap();
    await page.getByRole("option", { name: "Line of sight only" }).tap();
    await sight;
    await expect(card.getByText(/^In sight: .* of the ground held within 10 km/)).toBeVisible({ timeout: 20_000 });
    await expect(key).toContainText("In sight");
    await card.getByRole("button", { name: "Stop showing this range" }).tap();
    await expect(card).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await api(page, "DELETE", `/api/repeaters/${repeaterId}`);
    await api(page, "DELETE", `/api/collections/${collectionId}?deleteFiles=true`);
  }
});

test.describe("on a 320 by 568 phone", () => {
  test.use({ viewport: { width: 320, height: 568 } });

  test("the range from a long press is fitted into the map above the card, not into a strip under the search bar (outpost-co2e)", async ({
    page,
  }) => {
    const errors = watchForErrors(page);
    const { repeaterId, collectionId } = await ridgesAndRepeater(page, "e2e-point-range-small-phone");
    try {
      await page.goto("/maps?lat=57&lon=-3.4&z=10");
      await idle(page);
      const map = (await page.locator("canvas").first().boundingBox())!;
      await hold(page, { x: Math.round(map.x + 90), y: Math.round(map.y + map.height * 0.25) }, 900);
      await page.getByRole("menu", { name: "At this point" }).getByRole("menuitem", { name: "Estimated radio range from here" }).tap();
      const folded = page.getByRole("region", { name: "Estimated radio range" });
      await expect(folded).toContainText(/2 m handheld: .* in reach/, { timeout: 20_000 });
      await mapAtRest(page);
      // The range reaches about 10 km: across the 200 px the map has beside its buttons that is about zoom 8.5, as on a
      // 390 px phone. Fitted above the lowered sheet and the readout as well as the card, which has put both away, it
      // was zoom 6.2, a disc the size of a fingertip under the search bar.
      const zoom = Number(new URL(page.url()).searchParams.get("z"));
      expect(zoom).toBeGreaterThan(8);
      await folded.getByRole("button", { name: "Stop showing this range" }).tap();
      expect(errors).toEqual([]);
    } finally {
      await api(page, "DELETE", `/api/repeaters/${repeaterId}`);
      await api(page, "DELETE", `/api/collections/${collectionId}?deleteFiles=true`);
    }
  });
});
