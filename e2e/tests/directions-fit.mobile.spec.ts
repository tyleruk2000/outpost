/**
 * Directions on a phone fits the planned route into the part of the map the bar and the sheet
 * leave: every point of the line is on screen, below the bar, above the sheet and inside the
 * edges, at 320 and 390 px wide. Two trips: one chosen by a press (Leatherhead to Chamonix, tall),
 * and one typed with the keyboard up, as on an iPhone (home to Reims, wide).
 *
 * Pictures are attached to the report, and kept in OUTPOST_E2E_SHOTS when it names a folder.
 */

import type { Page, TestInfo } from "@playwright/test";
import type { RoadRouteResult } from "../../packages/shared/src/roads.ts";
import { api, expect, test } from "./fixtures";
import { keyboard, standInKeyboard } from "./keyboard-stand-in";
import { installChannelTrip, removeChannelTrip, useAsHome } from "./road-routes";

async function picture(page: Page, info: TestInfo, name: string): Promise<void> {
  await info.attach(name, { body: await page.screenshot(), contentType: "image/png" });
  const folder = process.env.OUTPOST_E2E_SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${info.project.name}-${name}.png` });
}

/**
 * Where each point of the line is on screen, from the bounds of the whole canvas once the map has stopped (north up).
 * The map has to have stopped soon: the fit is a 200 ms ease, and a fit still flying seconds later, when the person
 * looks, has failed them (the first 390 px picture of `outpost-uia9` was taken during one).
 */
async function onScreen(page: Page, line: Array<[number, number]>) {
  const map = page.locator(".outpost-map");
  await expect(map, "the map has stopped moving").toHaveAttribute("data-map-bounds", /,/, { timeout: 1_500 });
  const box = (await map.boundingBox())!;
  const [west, south, east, north] = (await map.getAttribute("data-map-bounds"))!.split(",").map(Number) as [
    number,
    number,
    number,
    number,
  ];
  const y = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return line.map(([lon, lat]) => ({
    x: box.x + ((lon - west) / (east - west)) * box.width,
    y: box.y + ((y(north) - y(lat)) / (y(north) - y(south))) * box.height,
  }));
}

for (const size of [
  { width: 320, height: 568, keyboard: 260 },
  { width: 390, height: 664, keyboard: 300 },
]) {
  test.describe(`Directions' route fitted at ${size.width} by ${size.height}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    for (const trip of ["Chamonix", "Reims"] as const) {
      test(`to ${trip}: every point of the planned route is in the clear part of the map`, async ({ page }, info) => {
        test.setTimeout(150_000);
        const typed = trip === "Reims";
        if (typed) await standInKeyboard(page);
        await page.goto("/");
        const places = await installChannelTrip(page);
        // Typed, from a home of its own (as the iPhone's test has it); pressed, from Leatherhead.
        const home = typed
          ? (
              await api<{ marker: { id: string } }>(page, "POST", "/api/maps/markers", {
                name: "Home",
                lat: 51.3,
                lon: -0.34,
                icon: "home",
              })
            ).marker.id
          : null;
        const restoreHome = await useAsHome(page, home ?? places[0]!);
        try {
          await page.goto("/maps?lat=49&lon=3&z=5");
          await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
          // Where the map is before: the fit must move it, so that a map left where it was does not pass for one fitted.
          const map = page.locator(".outpost-map");
          await expect(map).toHaveAttribute("data-map-bounds", /,/, { timeout: 15_000 });
          const before = await map.getAttribute("data-map-bounds");
          const planned = page.waitForResponse((response) => response.url().endsWith("/api/roads/route") && response.ok(), {
            timeout: 60_000,
          });
          await page.getByRole("button", { name: "Directions", exact: true }).tap();
          const picker = page.getByRole("dialog", { name: "Where to?" });
          if (typed) {
            await keyboard(page, size.keyboard);
            await page.keyboard.type("Reim", { delay: 40 });
            await picker.getByRole("option", { name: /^Reims/ }).tap();
            await keyboard(page, 0);
          } else await picker.getByRole("option", { name: /^Chamonix/ }).tap();
          const route = (await (await planned).json()) as RoadRouteResult;
          const sheet = page.getByRole("region", { name: "Directions" });
          await expect(sheet.getByRole("heading", { name: /\d+ km/ })).toBeVisible({ timeout: 60_000 });
          const inView = async (moment: string) => {
            // The sheet settles, then the map: the fit is a short ease.
            await page.waitForTimeout(500);
            await picture(page, info, `directions-fit-${size.width}-${trip}-${moment}`);
            const points = await onScreen(page, route.geometry.coordinates.flat());
            expect(points.length, "the route has a line to check").toBeGreaterThan(1);
            expect(await map.getAttribute("data-map-bounds"), "the map moved to the route").not.toBe(before);
            const bar = (await page.getByRole("button", { name: "End directions" }).locator("xpath=ancestor::header[1]").boundingBox())!;
            const foot = (await sheet.boundingBox())!;
            // Clear of the column of map buttons on the right too (Where I am), which a fit keeps room for.
            const clear = { left: 0, right: size.width - 56, top: bar.y + bar.height, bottom: foot.y };
            const outside = points.filter(
              (point) => point.x < clear.left || point.x > clear.right || point.y < clear.top || point.y > clear.bottom,
            );
            expect(outside.slice(0, 3), `${moment}: of ${points.length} points, in ${JSON.stringify(clear)}`).toEqual([]);
          };
          await inView("planned");
          if (!typed) return;
          // Back from a step on its own and the list of steps, the whole route again; and once it is saved.
          await sheet.getByRole("button", { name: "Steps" }).tap();
          await sheet.getByRole("list", { name: "Directions" }).getByRole("button").first().tap();
          await sheet.getByRole("button", { name: /^Next/ }).tap();
          await expect(sheet.getByText(/^Step 2 of \d+$/)).toBeVisible();
          await sheet.getByRole("button", { name: "All steps" }).tap();
          await sheet.getByRole("button", { name: "Map" }).tap();
          await inView("back");
          await sheet.getByRole("button", { name: "Save" }).tap();
          await expect(sheet.getByText(/^Saved as “Home to Reims”/)).toBeVisible();
          await inView("saved");
        } finally {
          await restoreHome();
          if (home) await api(page, "DELETE", `/api/maps/markers/${home}`);
          await removeChannelTrip(page, places);
        }
      });
    }
  });
}
