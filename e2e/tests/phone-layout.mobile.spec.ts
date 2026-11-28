/**
 * Where things sit over the map on a phone.
 *
 * The Maps screen's tools were each built and checked alone, on a large screen. Together
 * on a small one they lay over each other: a card over the column of controls, the
 * readout under a card, the first-use card over the search box. Now one rule decides
 * where each kind of thing sits (docs/development/web-screens.md, "Things over a map"),
 * and this holds the screen to it: in each state below nothing may lie over anything
 * else, be cut off, scroll sideways, be too small to touch or too small to read.
 *
 * The measuring is `auditLayout` (layout-audit.ts). Three sizes are walked here; the
 * whole matrix (four sizes, three text sizes, with and without a home indicator, light
 * and dark) takes over an hour and is run by hand when the layout is changed. Larger
 * text is stood in for by a larger root font size. Chromium with a phone's screen and
 * touch is not a real phone, which this was not tried on.
 *
 * When you add a tool to the map, add its state here.
 */
import type { Page } from "@playwright/test";
import { agreeClocks, api, expect, test, watchForErrors } from "./fixtures";
import { auditLayout, type Finding } from "./layout-audit";
import { CENTRE, type InstalledTestMaps, installTestMaps, removeTestMaps } from "./map-fixture";
import { MAPS_SHEET, openLayers, openSheetPage, openTools, takeUpTool } from "./maps-phone";

test.use({ timezoneId: "Europe/London" });

const VIEW = `/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=12`;
const SHEET = MAPS_SHEET;
/** In the Tools sheet, by name. */
const TOOLS = [
  "Measure a distance",
  "Draw a route",
  "Save a place",
  "Print or save as PDF",
  "Line of sight",
  "Find where you are from bearings",
  "Reachable from here",
  "Sun times here",
];
/** In the Layers sheet, as switches. */
const LAYERS = ["Hill shading", "Contour lines", "Maidenhead locator grid", "UTM grid", "Satellite imagery"];

const SET_UPS = [
  { name: "a small phone, 320 by 568", width: 320, height: 568, root: 16 },
  { name: "a phone of today, 390 by 844", width: 390, height: 844, root: 16 },
  // What Safari on an iPhone 13 to 15 leaves with its bars showing: where the column of tools was found cut short.
  { name: "an iPhone in Safari, 390 by 664", width: 390, height: 664, root: 16 },
  { name: "larger text, 375 by 667 with the text at 125%", width: 375, height: 667, root: 20 },
];

/** What is wrong with the screen as it stands, in words. The app's own bars are other tests' business. */
async function wrong(page: Page): Promise<string[]> {
  const lowered = await page.getByRole("button", { name: /^Panel height: lowered/ }).count();
  const findings: Finding[] = await page.evaluate(auditLayout, {
    shell: ["header.bg-spine", 'nav[aria-label="Main"]'],
    // The body of the lowered sheet is below the edge of the screen on purpose.
    folded: lowered ? [`${SHEET} > div:last-child`, `${SHEET} section[aria-label="Line of sight"] > :not(:first-child)`] : [],
  });
  return (
    findings
      .filter((finding) => !finding.shell)
      // A link in the line of credits is as tall as the line, as WCAG allows.
      .filter((finding) => !(finding.kind === "small-target" && finding.what.startsWith("link in a line of text")))
      .map((finding) => `${finding.kind}: ${finding.what} (${finding.detail})`)
  );
}

const atRest = async (page: Page) => {
  await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible({ timeout: 20_000 });
  // The sheet and the camera take 200 ms to settle.
  await page.waitForTimeout(450);
};

/** Takes up a tool from the Tools sheet. */
const takeUp = takeUpTool;

/**
 * A card of what is in hand on a phone has the sheet's place: it reaches both edges of the screen and the foot of the
 * map, stops short of the cross at the centre, and the sheet's tabs and the readout are out of sight while it is up.
 */
async function expectInSheetsPlace(page: Page, centre: { x: number; y: number }): Promise<void> {
  const card = page.locator(".outpost-furniture-dock > .outpost-map-card").last();
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  const width = page.viewportSize()!.width;
  const bar = (await page.locator('nav[aria-label="Main"]').boundingBox())!;
  expect(box.x, "the card's left edge").toBeLessThanOrEqual(0.5);
  expect(box.x + box.width, "the card's right edge").toBeGreaterThanOrEqual(width - 0.5);
  expect(Math.abs(box.y + box.height - bar.y), "the card's foot on the bar of screens").toBeLessThanOrEqual(1);
  expect(box.y, "the card's top below the cross at the centre").toBeGreaterThan(centre.y + 10);
  await expect(page.locator(SHEET)).toBeHidden();
  await expect(page.getByRole("button", { name: "Copy these coordinates" })).toBeHidden();
}

/** The middle of the cross that marks the centre of the map: by the rule, a place nothing lies over. */
async function cross(page: Page): Promise<{ x: number; y: number }> {
  const box = (await page.locator("[data-centre-mark]").boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

for (const setUp of SET_UPS) {
  test.describe(`the Maps screen on ${setUp.name}`, () => {
    test.use({ viewport: { width: setUp.width, height: setUp.height } });
    let maps: InstalledTestMaps | undefined;
    let places: string[] = [];

    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-06-21T09:00:00Z"));
      await agreeClocks(page, new Date("2026-06-21T09:00:00Z"));
      await page.addInitScript((size) => {
        const apply = () => document.documentElement.style.setProperty("font-size", `${size}px`, "important");
        if (document.documentElement) apply();
        document.addEventListener("DOMContentLoaded", apply);
      }, setUp.root);
      maps = await installTestMaps(page);
      places = [];
      for (const [index, name] of ["Layout check hut", "Layout check ford with a long name that takes two lines"].entries()) {
        const { marker } = await api(page, "POST", "/api/maps/markers", { name, lat: CENTRE.lat + 0.004 * index, lon: CENTRE.lon - 0.006 });
        places.push(marker.id);
      }
    });
    test.afterEach(async ({ page }) => {
      for (const id of places) await api(page, "DELETE", `/api/maps/markers/${id}`);
      await removeTestMaps(page, maps);
    });

    test("has a place for everything over the map, and nothing lies over anything else", async ({ page }) => {
      test.setTimeout(120_000);
      const errors = watchForErrors(page);
      await page.goto(VIEW);
      await atRest(page);

      // Browsing, the sheet lowered.
      expect(await wrong(page), "browsing").toEqual([]);

      // Every tool is in the Tools sheet by name, and every layer in the Layers sheet; the buttons that open them say
      // what they are in words, under the search bar and at its end.
      const toolsButton = page.getByRole("button", { name: "Tools", exact: true });
      await expect(toolsButton).toBeInViewport({ ratio: 1 });
      await expect(toolsButton).toHaveText("Tools");
      const toolsSheet = await openTools(page);
      for (const name of TOOLS) await expect(toolsSheet.getByRole("button", { name: new RegExp(`^${name}`) })).toBeAttached();
      await toolsSheet.getByRole("button", { name: "Done" }).tap();
      await expect(toolsSheet).toBeHidden();
      await expect(page.getByRole("button", { name: "Layers", exact: true })).toBeInViewport({ ratio: 1 });
      const layersSheet = await openLayers(page);
      for (const name of LAYERS) await expect(layersSheet.getByRole("switch", { name, exact: true })).toBeAttached();
      // Offered before any imagery is installed, saying what it needs.
      await expect(layersSheet.getByText("None downloaded yet")).toBeAttached();
      await page.keyboard.press("Escape");
      await expect(layersSheet).toBeHidden();

      // The cross at the centre is on clear map, above the middle of it, so a card has room to come up under it.
      const centre = await cross(page);
      const search = (await page.getByLabel("Search the map").boundingBox())!;
      const readout = (await page.getByRole("button", { name: "Copy these coordinates" }).boundingBox())!;
      expect(centre.y).toBeGreaterThan(search.y + search.height);
      expect(centre.y).toBeLessThan((search.y + search.height + readout.y) / 2);

      // Measuring is a task: its bar at the top in place of the search bar, its sheet at the foot in place of the Maps
      // list and the bar of screens, and the map between them can still be touched.
      await takeUp(page, "Measure a distance");
      await expect(page.locator("header[data-task-bar]").getByRole("heading", { name: "Measure" })).toBeVisible();
      await expect(page.getByLabel("Search the map")).toHaveCount(0);
      await expect(page.locator('nav[aria-label="Main"]')).toBeHidden();
      await atRest(page);
      const measuring = await cross(page);
      for (const [dx, dy] of [
        [-50, -6],
        [0, -40],
        [-70, -44],
      ]) {
        await page.touchscreen.tap(measuring.x + dx!, measuring.y + dy!);
      }
      await expect(page.getByText(/2 legs, last leg heading/)).toBeVisible();
      await atRest(page);
      expect(await wrong(page), "measuring").toEqual([]);
      const measureSheet = (await page.locator('section[data-task-sheet][aria-label="Measure"]').boundingBox())!;
      expect(measureSheet.y, "the sheet below the cross at the centre").toBeGreaterThan((await cross(page)).y + 10);
      await page.getByRole("button", { name: "Stop measuring" }).tap();

      // A found position, with its sun times open: more than the card may show, so it scrolls inside itself.
      await page.getByLabel("Search the map").fill(`${CENTRE.lat + 0.01}, ${CENTRE.lon + 0.01}`);
      await page.getByRole("option").first().tap();
      const pinCard = page.locator(".outpost-map-card");
      await expect(pinCard.getByRole("button", { name: "Save this place" })).toBeAttached();
      const sun = pinCard.getByRole("button", { name: /^Sun/ });
      if ((await sun.getAttribute("aria-expanded")) === "false") await sun.tap();
      await expect(pinCard.getByText("Sunrise", { exact: true })).toBeAttached();
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await atRest(page);
      expect(await wrong(page), "a found position with its sun times open").toEqual([]);
      const cardBox = (await pinCard.boundingBox())!;
      const pin = (await page.locator(".outpost-pin").boundingBox())!;
      expect(pin.y + pin.height, "the pin is above the card that is about it").toBeLessThanOrEqual(cardBox.y + 1);
      await expectInSheetsPlace(page, centre);
      // What it has to do is in reach: below the fold of the card it is scrolled to, not lost.
      await pinCard.getByRole("button", { name: "Save this place" }).scrollIntoViewIfNeeded();
      await expect(pinCard.getByRole("button", { name: "Save this place" })).toBeInViewport({ ratio: 1 });
      await expect(pinCard.getByRole("button", { name: "Remove this pin" })).toBeInViewport();
      await pinCard.getByRole("button", { name: "Remove this pin" }).tap();

      // The page to print: its card, and the box on the map above it.
      await takeUp(page, "Print or save as PDF");
      await expect(page.getByRole("button", { name: "Preview the page" })).toBeAttached({ timeout: 15_000 });
      await atRest(page);
      await page.waitForTimeout(600);
      expect(await wrong(page), "the page to print").toEqual([]);
      await page.getByRole("button", { name: "Stop: put the page away" }).tap();

      // Line of sight takes over the sheet, and is named once: by the sheet, not by the card as well.
      await takeUp(page, "Line of sight");
      await expect(page.getByRole("button", { name: "Use the centre of the map" })).toBeVisible();
      await atRest(page);
      const titles = await page.evaluate(
        () =>
          [...document.querySelectorAll("h2, h3")].filter(
            (heading) => heading.textContent === "Line of sight" && heading.getBoundingClientRect().height > 2,
          ).length,
      );
      expect(titles, "titles that say Line of sight").toBe(1);
      expect(await wrong(page), "line of sight, choosing a point").toEqual([]);
      await expectInSheetsPlace(page, centre);
      await page.getByRole("button", { name: "Stop checking line of sight" }).tap();

      // Finding where you are from bearings: its card has the sheet's place, with a landmark chosen and its bearing given.
      await takeUp(page, "Find where you are from bearings");
      const resection = page
        .locator(".outpost-map-card")
        .filter({ has: page.getByRole("heading", { name: "Find where you are from bearings" }) });
      await expect(resection).toBeVisible();
      await atRest(page);
      expect(await wrong(page), "finding where you are, choosing the first landmark").toEqual([]);
      await expectInSheetsPlace(page, centre);
      const useCentre = resection.getByRole("button", { name: "Use the centre of the map" });
      if ((await useCentre.count()) === 0) await resection.getByRole("button", { name: "Choose on the map" }).first().tap();
      await resection.getByRole("button", { name: "Use the centre of the map" }).tap();
      await resection.getByLabel("Bearing to A").fill("45");
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await atRest(page);
      expect(await wrong(page), "finding where you are, one landmark with its bearing").toEqual([]);
      await expectInSheetsPlace(page, centre);
      await page.getByRole("button", { name: "Stop finding where you are" }).tap();
      await expect(resection).toBeHidden();

      // The sheet half raised: the Maps list, then the list of places in it.
      await page.getByRole("button", { name: /^Panel height: lowered/ }).tap();
      await expect(page.getByRole("button", { name: /^Panel height: half/ })).toBeVisible();
      await atRest(page);
      expect(await wrong(page), "the Maps list, half raised").toEqual([]);
      // Places, chosen from it, has all the height there is, and only the search box is left over the map.
      await openSheetPage(page, "Places");
      await expect(page.getByRole("button", { name: /^Panel height: full/ })).toBeVisible();
      await expect(page.getByRole("button", { name: "Copy these coordinates" })).toHaveCount(0);
      await expect(page.getByLabel("Search the map")).toBeVisible();
      await page.waitForTimeout(450);
      expect(await wrong(page), "the Places page, at full height").toEqual([]);
      expect(errors).toEqual([]);
    });
  });
}

test.describe("saving a place on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  let maps: InstalledTestMaps | undefined;
  test.beforeEach(async ({ page }) => {
    maps = await installTestMaps(page);
  });
  test.afterEach(async ({ page }) => {
    const { markers } = await api<{ markers: Array<{ id: string; name: string }> }>(page, "GET", "/api/maps/markers");
    for (const marker of markers.filter((each) => each.name === "Layout check spring"))
      await api(page, "DELETE", `/api/maps/markers/${marker.id}`);
    await removeTestMaps(page, maps);
  });

  test("the hint goes once the map is tapped, the name field stays above the keyboard, and the place is left in view", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto(VIEW);
    await atRest(page);
    await takeUp(page, "Save a place");
    // On a touch screen the words say tap, never click.
    const hint = page.getByText("Tap the map where the place is.");
    await expect(hint).toBeVisible();
    const centre = await cross(page);
    // Low on the map, where the sheet rising for the form would cover it.
    await page.touchscreen.tap(centre.x - 60, centre.y + 150);
    const name = page.getByLabel("Name", { exact: true });
    await expect(name).toBeFocused();
    await expect(hint).toBeHidden();
    // The place being saved is moved into the clear map above the sheet.
    await page.waitForTimeout(600);
    const pin = (await page.locator(".outpost-pin").boundingBox())!;
    const sheet = (await page.locator(SHEET).boundingBox())!;
    expect(pin.y + pin.height, "the new place above the sheet").toBeLessThanOrEqual(sheet.y);

    // The on-screen keyboard leaves 420 px: the sheet rises and the field is above the bottom bar.
    await page.setViewportSize({ width: 390, height: 420 });
    // A phone's keyboard is told to the page as a resize of the visual viewport; Chromium emulating a phone does not
    // send one when Playwright changes the size, so it is sent here.
    await page.evaluate(() => window.visualViewport?.dispatchEvent(new Event("resize")));
    // The sheet rises and then the field is scrolled to: waited for, as on a busy machine that takes longer than it does on a phone.
    const bar = (await page.locator('nav[aria-label="Main"]').boundingBox())!;
    await expect
      .poll(
        async () => {
          const box = (await name.boundingBox())!;
          return box.y + box.height;
        },
        { message: "the Name field above the bottom bar" },
      )
      .toBeLessThanOrEqual(bar.y);
    const field = (await name.boundingBox())!;
    expect(field.y).toBeGreaterThanOrEqual(0);

    await name.fill("Layout check spring");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Save place" }).tap();
    await expect(page.getByText("“Layout check spring” is saved to your places.")).toBeVisible();
    expect(errors).toEqual([]);
  });
});
