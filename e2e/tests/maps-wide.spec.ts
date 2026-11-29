/**
 * Maps on an iPad and a wide screen (docs/development/maps-redesign.md, part 4). An iPad held
 * upright (820 by 1180, a finger) has the phone's bar, map and sheet, the sheet a 24rem panel at
 * the leading edge, and every task of part 3 in that panel's form. A wide screen (1024 by 768,
 * 1440 by 900) keeps the panel beside the map: Directions at its head, planned as soon as both
 * ends are known and edited in place, the Maps list under it, and the map's buttons named, Layers
 * and Tools opening popovers with the phone's lists. Each in both themes, the iPad with the
 * largest text too; each state held to the layout audit where a finger or the text size could
 * crowd it. Pictures of each go to OUTPOST_E2E_SHOTS where it is set.
 */
import type { Page } from "@playwright/test";
import { agreeClocks, api, expect, test, watchForErrors } from "./fixtures";
import { auditLayout, type Finding } from "./layout-audit";
import { CENTRE, type InstalledTestMaps, installTestMaps, removeTestMaps } from "./map-fixture";
import { chooseEnd, MAPS_PANEL, MAPS_SHEET, openLayers, openTools, takeUpTool } from "./maps-phone";
import { installChannelTrip, removeChannelTrip } from "./road-routes";

const VIEW = `/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=13`;
const shots = process.env.OUTPOST_E2E_SHOTS;

const atRest = async (page: Page) => {
  await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(450);
};

const picture = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};

/** What the layout audit finds wrong, in words; the app's own rail and bars are other tests' business. */
async function wrong(page: Page, scope?: string): Promise<string[]> {
  const lowered = await page.getByRole("button", { name: /^Panel height: lowered/ }).count();
  const findings: Finding[] = await page.evaluate(auditLayout, {
    shell: ['nav[aria-label="Main"]', 'aside[aria-label="Main"]'],
    folded: lowered ? [`${MAPS_SHEET} > div:last-child`] : [],
    ...(scope ? { scope } : {}),
  });
  return findings
    .filter((finding) => !finding.shell)
    .filter((finding) => !(finding.kind === "small-target" && finding.what.startsWith("link in a line of text")))
    .map((finding) => `${finding.kind}: ${finding.what} (${finding.detail})`);
}

const IPADS = [
  { name: "iPad upright, light", scheme: "light" as const, root: 16 },
  { name: "iPad upright, dark", scheme: "dark" as const, root: 16 },
  { name: "iPad upright, the largest text, light", scheme: "light" as const, root: 24 },
];

for (const setUp of IPADS) {
  test.describe(`Maps on an ${setUp.name}`, () => {
    test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true, colorScheme: setUp.scheme });
    let maps: InstalledTestMaps | undefined;
    const made: string[] = [];
    const tag = `${setUp.scheme}-${setUp.root}`;

    test.beforeEach(async ({ page }) => {
      await agreeClocks(page, new Date("2026-06-21T09:00:00Z"));
      await page.addInitScript((size) => {
        const apply = () => document.documentElement.style.setProperty("font-size", `${size}px`, "important");
        if (document.documentElement) apply();
        document.addEventListener("DOMContentLoaded", apply);
      }, setUp.root);
      maps = await installTestMaps(page);
      made.length = 0;
      made.push(
        (
          await api(page, "POST", "/api/maps/markers", {
            name: "Tablet hut",
            isFavorite: true,
            lat: CENTRE.lat + 0.006,
            lon: CENTRE.lon - 0.01,
          })
        ).marker.id,
      );
    });

    test.afterEach(async ({ page }) => {
      for (const id of made) await api(page, "DELETE", `/api/maps/markers/${id}`);
      await removeTestMaps(page, maps);
    });

    test("the phone's bar, map and sheet, the sheet a panel at the leading edge", async ({ page }) => {
      const errors = watchForErrors(page);
      await page.goto(VIEW);
      await atRest(page);
      const dismiss = page.getByRole("button", { name: "Dismiss" });
      if (await dismiss.isVisible()) await dismiss.tap();

      // No side panel, no tab row: the search bar with Layers at its end, Where I am and Tools over the map.
      await expect(page.locator(MAPS_PANEL)).toHaveCount(0);
      await expect(page.getByRole("tab")).toHaveCount(0);
      await expect(page.getByLabel("Search the map")).toBeInViewport();
      await expect(page.getByRole("button", { name: "Layers", exact: true })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("button", { name: "Tools", exact: true })).toBeInViewport({ ratio: 1 });

      // The sheet is the Maps list, at the leading edge of the map and 24rem wide, standing on the foot of the screen.
      const area = (await page.locator(".outpost-touch").boundingBox())!;
      const sheet = page.locator(MAPS_SHEET);
      const handle = sheet.getByRole("button", { name: /^Panel height/ });
      if (/lowered/.test((await handle.getAttribute("aria-label")) ?? "")) await handle.tap();
      await expect(sheet.getByRole("button", { name: /^Places/ })).toBeVisible();
      // Once it has risen (its height moves for 200 ms): on the foot of the map.
      await expect
        .poll(async () => Math.round((await sheet.boundingBox())!.y + (await sheet.boundingBox())!.height))
        .toBe(Math.round(area.y + area.height));
      const box = (await sheet.boundingBox())!;
      expect(Math.abs(box.x - area.x), "at the leading edge").toBeLessThanOrEqual(1);
      // A panel, not across the foot: 24rem, and never more than 55% of the map, so that the map keeps the rest.
      expect(box.width, "a panel, not across the foot").toBeLessThanOrEqual(Math.min(24 * setUp.root, area.width * 0.55) + 1);
      // The cross at the centre of the map is beside the panel, not under it.
      const cross = (await page.locator("[data-centre-mark]").boundingBox())!;
      expect(cross.x, "the cross clear of the panel").toBeGreaterThan(box.x + box.width);
      expect(await wrong(page), "browsing").toEqual([]);
      await picture(page, `ipad-browse-${tag}`);

      // Layers and Tools are the phone's sheets, rising at the leading edge.
      const layers = await openLayers(page);
      await expect(layers.getByRole("heading", { name: "Shown on the map" })).toBeVisible();
      expect(await wrong(page, '[role="dialog"]'), "the Layers sheet").toEqual([]);
      await picture(page, `ipad-layers-${tag}`);
      await layers.getByRole("button", { name: "Done" }).tap();
      const tools = await openTools(page);
      expect(await wrong(page, '[role="dialog"]'), "the Tools sheet").toEqual([]);
      await picture(page, `ipad-tools-${tag}`);
      await tools.getByRole("button", { name: "Done" }).tap();
      expect(errors).toEqual([]);
    });

    test("every task of the phone works in the panel's form", async ({ page }) => {
      test.setTimeout(120_000);
      const errors = watchForErrors(page);
      await page.goto(VIEW);
      await atRest(page);
      const dismiss = page.getByRole("button", { name: "Dismiss" });
      if (await dismiss.isVisible()) await dismiss.tap();
      const area = () => page.locator(".outpost-touch").boundingBox();

      for (const task of [
        { tool: "Measure a distance", close: "Stop measuring" },
        { tool: "Draw a route", close: "Stop drawing" },
        { tool: "Save a place", close: "Stop saving a place" },
        { tool: "Line of sight", close: "Stop checking line of sight" },
        { tool: "Print or save as PDF", close: "Stop: put the page away" },
      ]) {
        await takeUpTool(page, task.tool);
        // The task's bar across the top in the spine's colour, the search bar and Tools put away.
        const bar = page.locator("header[data-task-bar]");
        await expect(bar).toBeVisible();
        await expect(page.getByLabel("Search the map")).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Tools", exact: true })).toHaveCount(0);
        // Its sheet is the panel at the leading edge.
        const sheet = page.locator("[data-task-sheet]");
        await expect(sheet).toBeVisible();
        const [mapBox, sheetBox] = [(await area())!, (await sheet.boundingBox())!];
        expect(Math.abs(sheetBox.x - mapBox.x), `${task.tool}: at the leading edge`).toBeLessThanOrEqual(1);
        expect(sheetBox.width, `${task.tool}: a panel`).toBeLessThanOrEqual(Math.min(24 * setUp.root, mapBox.width * 0.55) + 1);
        expect(await wrong(page), task.tool).toEqual([]);
        if (task.tool === "Measure a distance") await picture(page, `ipad-task-measure-${tag}`);
        await bar.getByRole("button", { name: task.close }).tap();
        await expect(bar).toHaveCount(0);
      }

      // Directions: the picker over the screen, then the route's sheet in the panel's place.
      await page.locator(MAPS_SHEET).getByRole("button", { name: "Directions", exact: true }).first().tap();
      await expect(page.getByRole("dialog", { name: "Where to?" })).toBeVisible();
      await page
        .getByRole("dialog", { name: "Where to?" })
        .getByRole("option", { name: /^Tablet hut/ })
        .tap();
      const from = page.getByRole("dialog", { name: "Where from?" });
      if (await from.isVisible()) await from.getByRole("option", { name: /^Choose on the map/ }).tap();
      const directions = page.locator("[data-task-sheet]");
      await expect(directions).toBeVisible();
      expect(Math.abs((await directions.boundingBox())!.x - (await area())!.x)).toBeLessThanOrEqual(1);
      await picture(page, `ipad-task-directions-${tag}`);
      expect(errors).toEqual([]);
    });
  });
}

const WIDE = [
  { name: "1024 by 768, light", width: 1024, height: 768, scheme: "light" as const },
  { name: "1024 by 768, dark", width: 1024, height: 768, scheme: "dark" as const },
  { name: "1440 by 900, light", width: 1440, height: 900, scheme: "light" as const },
  { name: "1440 by 900, dark", width: 1440, height: 900, scheme: "dark" as const },
];

for (const setUp of WIDE) {
  test.describe(`Maps on a wide screen, ${setUp.name}`, () => {
    test.use({ viewport: { width: setUp.width, height: setUp.height }, colorScheme: setUp.scheme });
    const tag = `${setUp.width}-${setUp.scheme}`;

    test("the panel is Directions and the Maps list; every button over the map is named; Layers and Tools are popovers", async ({
      page,
    }) => {
      const errors = watchForErrors(page);
      const maps = await installTestMaps(page);
      try {
        await page.goto(VIEW);
        await atRest(page);
        const panel = page.locator(MAPS_PANEL);
        await expect(panel.getByRole("heading", { name: "Directions", exact: true })).toBeVisible();
        await expect(panel.getByRole("button", { name: "From: not chosen. Change" })).toBeVisible();
        await expect(panel.getByRole("button", { name: "To: not chosen. Change" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Plan route" })).toHaveCount(0);
        for (const row of [/^Places/, /^Routes/, /^Sun/]) await expect(panel.getByRole("button", { name: row })).toBeVisible();
        await expect(page.getByRole("tab")).toHaveCount(0);
        // Named buttons, not a column of icons and More.
        for (const [name, word] of [
          ["Layers", "Layers"],
          ["Tools", "Tools"],
          ["Show where I am", "Where I am"],
          ["Zoom in", "Zoom in"],
          ["Zoom out", "Zoom out"],
        ] as const) {
          const button = page.getByRole("button", { name, exact: true });
          await expect(button).toBeInViewport({ ratio: 1 });
          await expect(button).toContainText(word);
        }
        await expect(page.getByRole("button", { name: "More map tools" })).toHaveCount(0);
        await picture(page, `wide-browse-${tag}`);

        // Layers: the phone's list in a popover; Offline maps a page in it; Escape gives the keyboard back to Layers.
        const layers = await openLayers(page);
        for (const heading of ["Map style", "Shown on the map", "Things on the map"])
          await expect(layers.getByRole("heading", { name: heading })).toBeAttached();
        await picture(page, `wide-layers-${tag}`);
        await layers.getByRole("button", { name: /^Offline maps/ }).click();
        await expect(
          page.getByRole("dialog", { name: "Offline maps" }).getByRole("heading", { name: "What covers this view" }),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Layers", exact: true })).toBeFocused();

        // Tools: the phone's list; a tool taken up from it.
        const tools = await openTools(page);
        await expect(tools.getByRole("button", { name: /^Reachable from here/ })).toBeVisible();
        await picture(page, `wide-tools-${tag}`);
        await tools.getByRole("button", { name: /^Measure a distance/ }).click();
        await expect(page.getByRole("heading", { name: "Measure", exact: true })).toBeVisible();
        await page.keyboard.press("Escape");
        expect(errors).toEqual([]);
      } finally {
        await removeTestMaps(page, maps);
      }
    });

    test("Directions at the head of the panel: planned at once, edited in place", async ({ page }) => {
      test.setTimeout(120_000);
      const errors = watchForErrors(page);
      await page.goto("/");
      await removeChannelTrip(page, []);
      const places = await installChannelTrip(page);
      try {
        await page.goto("/maps?lat=49&lon=3&z=5");
        await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
        const panel = page.locator(MAPS_PANEL);
        await chooseEnd(page, "To", "Chamonix");
        await chooseEnd(page, "From", "Leatherhead");
        // The answer under the rows, its steps under it: no second page, no Plan route.
        await expect(panel.getByRole("heading", { name: /\d km/ })).toBeVisible({ timeout: 60_000 });
        const steps = panel.getByRole("region", { name: "Steps" });
        await expect(steps.getByRole("list", { name: "Directions" })).toBeVisible();
        await expect(panel.getByRole("button", { name: "From: Leatherhead. Change" })).toBeVisible();
        await picture(page, `wide-directions-${tag}`);

        // A stop added where the route is: planned again, the rows say so.
        const planned = page.waitForRequest(
          (request) => request.url().endsWith("/api/roads/route") && (request.postDataJSON() as { points: unknown[] }).points.length === 3,
        );
        await panel.getByRole("button", { name: "Add a stop" }).click();
        await chooseEnd(page, "Stop 1", "Reims");
        await planned;
        await expect(panel.getByRole("button", { name: "Stop 1: Reims. Change" })).toBeVisible();
        await panel.getByRole("button", { name: "Remove stop 1" }).click();
        await expect(panel.getByRole("button", { name: /^Stop 1/ })).toHaveCount(0);
        // The units change it where it is.
        await panel.getByRole("radiogroup", { name: "Distances in" }).getByRole("radio", { name: "Miles" }).click();
        await expect(panel.getByRole("heading", { name: /\d mi/ })).toBeVisible({ timeout: 60_000 });
        await panel.getByRole("radiogroup", { name: "Distances in" }).getByRole("radio", { name: "Kilometres" }).click();
        await expect(panel.getByRole("heading", { name: /\d km/ })).toBeVisible({ timeout: 60_000 });

        // Saved, then opened on its page in Routes: its line is drawn in place of Directions'; back to Routes, the map
        // draws Directions' route again, as the panel still shows it (the routes' credit is there only while a route is).
        const routeCredit = page.getByRole("link", { name: "© OpenStreetMap contributors", exact: true });
        await expect(routeCredit).toBeVisible();
        await panel.getByRole("button", { name: "Save", exact: true }).click();
        await expect(panel.getByText(/^Saved as “/)).toBeVisible();
        await panel.getByRole("button", { name: /^Routes/ }).click();
        await panel
          .getByRole("region", { name: "Saved routes" })
          .getByRole("button", { name: /Leatherhead to Chamonix/ })
          .click();
        await expect(panel.getByText(/Kept as it was planned/)).toBeVisible();
        await panel.getByRole("button", { name: "Routes", exact: true }).click();
        await expect(panel.getByRole("heading", { name: /\d km/ })).toBeVisible();
        await expect(routeCredit).toBeVisible();
        await panel.getByRole("button", { name: "Maps", exact: true }).click();
        // Ended, the rows are there to begin again.
        await panel.getByRole("button", { name: "End directions" }).click();
        await expect(panel.getByRole("button", { name: "To: not chosen. Change" })).toBeVisible();
        expect(errors).toEqual([]);
      } finally {
        await removeChannelTrip(page, places);
      }
    });
  });
}

test.describe("turning an iPad", () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });

  test("a place being changed and a task in hand survive the turn to the wide layout and back", async ({ page }) => {
    test.setTimeout(120_000);
    const maps = await installTestMaps(page);
    const { marker } = await api(page, "POST", "/api/maps/markers", {
      name: "Turning hut",
      isFavorite: true,
      lat: CENTRE.lat,
      lon: CENTRE.lon,
    });
    try {
      await page.goto(VIEW);
      await atRest(page);
      const dismiss = page.getByRole("button", { name: "Dismiss" });
      if (await dismiss.isVisible()) await dismiss.tap();
      // Changed from its card, not saved.
      const handle = page.locator(MAPS_SHEET).getByRole("button", { name: /^Panel height/ });
      if (/lowered/.test((await handle.getAttribute("aria-label")) ?? "")) await handle.tap();
      await page
        .locator(MAPS_SHEET)
        .getByRole("button", { name: /^Turning hut/ })
        .tap();
      await page
        .getByRole("region", { name: /Turning hut/ })
        .getByRole("button", { name: "Edit" })
        .tap();
      const name = page.getByRole("textbox", { name: "Name" });
      await name.fill("Turning hut, renamed");
      // On its side, 1180 wide: the wide layout, the place's form in the panel with what was typed.
      await page.setViewportSize({ width: 1180, height: 820 });
      await expect(page.locator(MAPS_PANEL)).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue("Turning hut, renamed");
      // Upright again: the place's task with it still.
      await page.setViewportSize({ width: 820, height: 1180 });
      await expect(page.locator(MAPS_PANEL)).toHaveCount(0);
      await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue("Turning hut, renamed");
      await page
        .locator("header[data-task-bar]")
        .getByRole("button", { name: /^Stop changing/ })
        .tap();
      await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes" }).tap();

      // Measuring, with a point: the same measure on its side and upright again.
      await takeUpTool(page, "Measure a distance");
      await page.getByRole("button", { name: "Add centre" }).tap();
      await page.setViewportSize({ width: 1180, height: 820 });
      const card = page.locator(".outpost-map-card").filter({ has: page.getByRole("heading", { name: "Measure" }) });
      await expect(card).toContainText("First point set");
      await page.setViewportSize({ width: 820, height: 1180 });
      await expect(page.locator("header[data-task-bar]")).toContainText("Measure");
    } finally {
      await api(page, "DELETE", `/api/maps/markers/${marker.id}`);
      await removeTestMaps(page, maps);
    }
  });
});

test.describe("popovers with the largest text", () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test("Layers and Tools open wholly on the screen at 1024 by 768", async ({ page }) => {
    await page.addInitScript(() => {
      const apply = () => document.documentElement.style.setProperty("font-size", "24px", "important");
      if (document.documentElement) apply();
      document.addEventListener("DOMContentLoaded", apply);
    });
    const maps = await installTestMaps(page);
    try {
      await page.goto(VIEW);
      await atRest(page);
      for (const open of [openLayers, openTools]) {
        const popover = await open(page);
        const box = (await popover.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(1024);
        expect(box.y + box.height).toBeLessThanOrEqual(768);
        await expect(popover.getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
        expect(await wrong(page, '[role="dialog"]'), "the popover").toEqual([]);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
      }
    } finally {
      await removeTestMaps(page, maps);
    }
  });
});

test.describe("links and the kept page on a wide screen", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("?tab= opens that page, or the Layers popover; a kept page opens again, a kept Layers opens the Maps list", async ({ page }) => {
    await page.goto("/maps?tab=sun");
    const panel = page.locator(MAPS_PANEL);
    await expect(panel.getByRole("heading", { name: "Sun", level: 2 })).toBeAttached();
    await expect(panel.getByRole("button", { name: "Maps", exact: true })).toBeVisible();
    await page.goto("/maps?tab=layers");
    await expect(page.getByRole("dialog", { name: "Layers" })).toBeVisible();
    await page.goto("/maps?tab=offline");
    await expect(page.getByRole("dialog", { name: "Offline maps" })).toBeVisible();
    await page.goto("/maps?tab=routes");
    await expect(panel.getByRole("heading", { name: "Routes", level: 2 })).toBeAttached();
    // Kept on this device: Routes again after a reload.
    await page.goto("/maps");
    await expect(panel.getByRole("button", { name: "Maps", exact: true })).toBeVisible();
    await expect(panel.getByRole("heading", { name: "Routes", level: 2 })).toBeAttached();
    // A kept Layers or Offline from before (a tab of the old panel) opens the Maps list: a popover never opens by itself.
    await page.evaluate(() => localStorage.setItem("outpost.maps.panel", JSON.stringify({ open: true, tab: "layers" })));
    await page.goto("/maps");
    await expect(panel.getByRole("button", { name: /^Places/ })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
