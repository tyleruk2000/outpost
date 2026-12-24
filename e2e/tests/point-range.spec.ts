/**
 * "Estimated radio range from here": chosen from the menu a right-click opens, worked out over installed terrain by the
 * repeaters' estimate, said in words in a card and drawn as an outline on the map. The terrain is the two ridges made by
 * tools/terrain-fixture.mjs; the point is between them.
 *
 * A radio is chosen unless told otherwise (a 2 m handheld): its reach, graded by strength, is what is drawn and said.
 * "Line of sight only" is the range as it always was. What the model works out is asserted loosely: its numbers are
 * still being tuned.
 */
import fs from "node:fs";
import path from "node:path";
import type { Page, Request } from "@playwright/test";
import { api, expect, test, watchForErrors } from "./fixtures";
import { openLayers } from "./maps-phone";
import { idle, outlineBox, ridgesAndRepeater } from "./repeater-range";
import { mapAtRest } from "./settled";

test.use({ viewport: { width: 1280, height: 800 } });

const rangeAsked = (request: Request) => new URL(request.url()).pathname === "/api/maps/sight-range";

/** Chooses one of the map's styles in the Layers sheet and puts the sheet away. */
async function chooseStyle(page: Page, name: string) {
  const sheet = await openLayers(page);
  await sheet.getByRole("radio", { name }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();
}

/** The range with a radio, as a person sees it, in a theme: kept beside the run's results for a person to look at. */
async function picture(page: Page, theme: "light" | "dark", name: string) {
  await page.emulateMedia({ colorScheme: theme });
  await page.locator(`html[data-theme="${theme}"]`).waitFor({ state: "attached" });
  // The map takes the theme's style: drawn again, then at rest.
  await mapAtRest(page);
  await page.screenshot({ path: path.join(test.info().project.outputDir, `${name}-${theme}.png`) });
}

test("a radio range from any point: from the right-click menu, said in a card and drawn on the map", async ({ page }) => {
  const errors = watchForErrors(page);
  const asked: URL[] = [];
  page.on("request", (request) => {
    if (rangeAsked(request)) asked.push(new URL(request.url()));
  });
  const { repeaterId, collectionId } = await ridgesAndRepeater(page, "e2e-point-range");
  try {
    await page.goto("/maps?lat=57&lon=-3.4&z=10");
    await idle(page);
    const map = (await page.locator(".outpost-map").boundingBox())!;
    await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2, { button: "right" });
    await page.getByRole("menuitem", { name: "Estimated radio range from here" }).click();

    const card = page.locator(".outpost-map-card").filter({ has: page.getByRole("heading", { name: "Estimated radio range" }) });
    // Folded to two lines once drawn, as a repeater's range is, naming the radio whose reach is drawn; the answer in
    // full is a press away.
    const folded = page.getByRole("region", { name: "Estimated radio range" });
    await expect(folded).toContainText(/2 m handheld: .* in reach within 10 km/, { timeout: 20_000 });
    expect(asked.at(-1)!.searchParams.get("radio")).toBe("vhf");
    await idle(page);
    await picture(page, "light", "radio-reach-wide-folded");
    await picture(page, "dark", "radio-reach-wide-folded");
    await page.emulateMedia({ colorScheme: "light" });
    await card.getByRole("button", { name: "Show the details" }).click();
    await expect(card.getByText(/^Within reach of a 2 m handheld: .* of the ground within 10 km/)).toBeVisible({ timeout: 20_000 });
    const key = card.getByRole("list", { name: "What the map shows" });
    // A bar of the ramp the reach is coloured by, weakest at the left, the three strengths named along it.
    await expect(key.getByTestId("reach-bar")).toBeVisible();
    await expect(key.getByRole("list", { name: "Strength, weakest first" })).toHaveText(/^Weak.*Good.*Strong/);
    await expect(key).not.toContainText("In sight");
    await idle(page);
    await picture(page, "light", "radio-reach-wide");
    await picture(page, "dark", "radio-reach-wide");
    await page.emulateMedia({ colorScheme: "light" });
    // In the night style the reach keeps one red, graded by depth: kept for a person to look at, then back to the usual map.
    await chooseStyle(page, "Night (red)");
    await mapAtRest(page);
    await page.screenshot({ path: path.join(test.info().project.outputDir, "radio-reach-wide-night.png") });
    await chooseStyle(page, "Standard");
    await idle(page);
    await card.getByRole("button", { name: /^Heights and details: 2 m handheld/ }).click();
    const radio = card.getByRole("combobox", { name: "Radio" });
    await expect(radio).toHaveText("2 m handheld");
    await expect(card.getByText(/^145 MHz, .*; the same kind of set at both ends$/)).toBeVisible();
    const about = card.getByText("What this is, and is not");
    await about.click();
    await expect(
      card.getByText(/It is an estimate, not a measurement: from the radio's usual figures, the terrain, and the houses, works and woods/),
    ).toBeVisible();
    await about.click();

    // The range's files hold the reach, and say which radio.
    const reachDownload = page.waitForEvent("download");
    await card.getByRole("button", { name: "Download the range as KML" }).click();
    const reachKml = fs.readFileSync((await (await reachDownload).path())!, "utf8");
    expect(reachKml).toContain("<name>Within reach of a 2 m handheld</name>");

    // Another radio is asked for at once, with the radio in the question.
    const answered = page.waitForResponse((response) => rangeAsked(response.request()) && response.url().includes("radio=pmr446"));
    await radio.click();
    await page.getByRole("option", { name: "PMR446" }).click();
    await answered;
    await expect(card.getByText(/^Within reach of a PMR446: /)).toBeVisible({ timeout: 20_000 });

    // Line of sight only: asked with no radio, and the card is as it always was.
    const sight = page.waitForResponse((response) => rangeAsked(response.request()) && !response.url().includes("radio="));
    await radio.click();
    await page.getByRole("option", { name: "Line of sight only" }).click();
    await sight;
    await expect(card.getByText(/^In sight: .* of the ground within 10 km, .* within 25 km\./)).toBeVisible({ timeout: 20_000 });
    await expect(key).toContainText("In sight");
    await expect(key).not.toContainText("Strong");
    await expect(card.getByText(/Line of sight only\. Your aerial 1\.5 m above the ground here/)).toBeVisible();
    await card.getByRole("button", { name: /^Heights and details/ }).click();
    await expect(card.getByText(/ground \d+ m above sea level/)).toBeVisible();

    // The range for other map apps, made in the page: KML polygons (the ground in sight first), closed, longitude first, round the point.
    const downloading = page.waitForEvent("download");
    await card.getByRole("button", { name: "Download the range as KML" }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe("Estimated range.kml");
    const kml = fs.readFileSync((await download.path())!, "utf8");
    expect(kml).toContain('<kml xmlns="http://www.opengis.net/kml/2.2">');
    expect(kml).toContain("<name>Ground in sight</name>");
    const ring = /<LinearRing><coordinates>([^<]+)<\/coordinates>/
      .exec(kml)![1]!
      .trim()
      .split(" ")
      .map((pair) => pair.split(",").map(Number));
    expect(ring.at(-1)).toEqual(ring[0]);
    for (const [lon, lat] of ring) {
      expect(Math.abs(lon! + 3.4)).toBeLessThan(1);
      expect(Math.abs(lat! - 57)).toBeLessThan(1);
    }
    const gpxDownloading = page.waitForEvent("download");
    await card.getByRole("button", { name: "Download the range as GPX" }).click();
    expect((await gpxDownloading).suggestedFilename()).toBe("Estimated range.gpx");
    await idle(page);

    // The outline is on the map, large enough to read: found as what changes when the card is closed.
    const outline = await outlineBox(page, () => card.getByRole("button", { name: "Stop showing this range" }).click());
    expect(outline, "the outline changes the map").not.toBeNull();
    expect(Math.min(outline!.width, outline!.height)).toBeGreaterThanOrEqual(120);
    await expect(card).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await api(page, "DELETE", `/api/repeaters/${repeaterId}`);
    await api(page, "DELETE", `/api/collections/${collectionId}?deleteFiles=true`);
  }
});
