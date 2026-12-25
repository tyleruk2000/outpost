/**
 * Directions fits the planned route into the part of the map the bar and the sheet leave: every
 * point of the line is on screen, below the bar, above the sheet and inside the edges, on a phone
 * at 320 and 390 px wide; beside the sheet's panel on an iPad held upright; and beside the side
 * panel, short of the named buttons and above the readout, on a wide screen. Two trips: one chosen by a press
 * (Leatherhead to Chamonix, tall), and one typed, on a phone with the keyboard up as on an iPhone
 * (home to Reims, wide). On a phone the pressed trip has a stop added, by Reims, and is checked again, with its
 * ends clear of the bar and nothing of it under the credits.
 *
 * Pictures are attached to the report, and kept in OUTPOST_E2E_SHOTS when it names a folder.
 */

import type { Locator, Page, TestInfo } from "@playwright/test";
import type { RoadRouteResult } from "../../packages/shared/src/roads.ts";
import { api, expect, test } from "./fixtures";
import { keyboard, standInKeyboard } from "./keyboard-stand-in";
import { installChannelTrip, removeChannelTrip, useAsHome } from "./road-routes";
import { mapAtRest } from "./settled";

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

/**
 * The phone at 320 and 390; an iPad held upright, whose sheet is a panel at the leading edge (part 4); and a wide
 * screen, whose Directions is at the head of the side panel beside the map and whose named buttons stand in a column
 * at the map's right.
 */
const FORMS = [
  { form: "phone", width: 320, height: 568, keyboard: 260 },
  { form: "phone", width: 390, height: 664, keyboard: 300 },
  { form: "iPad", width: 820, height: 1180, keyboard: 0 },
  { form: "wide", width: 1360, height: 860, keyboard: 0 },
] as const;

for (const size of FORMS) {
  test.describe(`Directions' route fitted ${size.form === "phone" ? "" : `on ${size.form === "iPad" ? "an iPad held upright" : "a wide screen"} `}at ${size.width} by ${size.height}`, () => {
    test.use({
      viewport: { width: size.width, height: size.height },
      // The wide screen is a desktop's, with a mouse: the phone's project would otherwise give it a touch screen.
      ...(size.form === "wide" ? { isMobile: false, hasTouch: false } : {}),
      // At the phone's 2.6 pixels a point a large map is drawn too slowly in software to come to rest in time.
      ...(size.form === "phone" ? {} : { deviceScaleFactor: 1 }),
    });

    for (const trip of ["Chamonix", "Reims"] as const) {
      test(`to ${trip}: every point of the planned route is in the clear part of the map`, async ({ page }, info) => {
        test.setTimeout(150_000);
        const typed = trip === "Reims";
        const wide = size.form === "wide";
        const press = (target: Locator) => (wide ? target.click() : target.tap());
        if (typed && size.form === "phone") await standInKeyboard(page);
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
          // A wide screen's Directions is always at the head of its panel: its To row begins it.
          if (wide) await press(page.getByRole("button", { name: "To: not chosen. Change" }));
          else if (size.form === "iPad") await press(page.getByRole("button", { name: "Directions", exact: true }).first());
          else await press(page.getByRole("button", { name: "Directions", exact: true }));
          const picker = page.getByRole("dialog", { name: "Where to?" });
          if (typed) {
            if (size.keyboard) await keyboard(page, size.keyboard);
            await expect(picker.getByRole("combobox")).toBeFocused();
            await page.keyboard.type("Reim", { delay: 40 });
            await press(picker.getByRole("option", { name: /^Reims/ }));
            if (size.keyboard) await keyboard(page, 0);
          } else await press(picker.getByRole("option", { name: /^Chamonix/ }));
          // Planned again once a stop is added (below), and checked again as it is then.
          const route = (await (await planned).json()) as RoadRouteResult;
          const sheet = page.getByRole("region", { name: "Directions" });
          await expect(sheet.getByRole("heading", { name: /\d+ km/ })).toBeVisible({ timeout: 60_000 });
          const inView = async (moment: string) => {
            // The sheet settles, then the map: the fit is a short ease.
            await mapAtRest(page);
            await picture(page, info, `directions-fit-${size.form}-${size.width}-${trip}-${moment}`);
            const points = await onScreen(page, route.geometry.coordinates.flat());
            expect(points.length, "the route has a line to check").toBeGreaterThan(1);
            expect(await map.getAttribute("data-map-bounds"), "the map moved to the route").not.toBe(before);
            const area = (await map.boundingBox())!;
            const foot = (await sheet.boundingBox())!;
            let clear: { left: number; right: number; top: number; bottom: number };
            if (wide) {
              // Beside the panel, and clear of the column of named buttons on the right, which a fit keeps room for.
              const column = (await page
                .getByRole("button", { name: /^Layers/ })
                .first()
                .boundingBox())!;
              const left = Math.max(area.x, foot.x + foot.width <= area.x + 1 ? area.x : foot.x + foot.width);
              // And below the search bar over the map's top, and above the readout and the credits over its foot, where a
              // route's end and its name lay hidden (outpost-x0q9).
              const search = (await page.getByRole("button", { name: "Nearest" }).boundingBox())!;
              const footer = (await page.locator("[data-map-footer]").first().boundingBox())!;
              clear = { left, right: column.x, top: search.y + search.height, bottom: footer.y };
            } else {
              const bar = (await page.getByRole("button", { name: "End directions" }).locator("xpath=ancestor::header[1]").boundingBox())!;
              // Clear of the column of map buttons on the right too (Where I am), which a fit keeps room for.
              const right = area.x + area.width - 56;
              const top = bar.y + bar.height;
              // An iPad's sheet is a panel at the leading edge: what it leaves is beside it while it is tall, else above it.
              const beside = size.form === "iPad" && foot.x + foot.width < area.x + area.width / 2 && foot.height >= area.height / 2;
              clear = beside
                ? { left: foot.x + foot.width, right, top, bottom: area.y + area.height }
                : { left: area.x, right, top, bottom: foot.y };
            }
            const outside = points.filter(
              (point) => point.x < clear.left || point.x > clear.right || point.y < clear.top || point.y > clear.bottom,
            );
            expect(outside.slice(0, 3), `${moment}: of ${points.length} points, in ${JSON.stringify(clear)}`).toEqual([]);
            if (wide) return;
            // On a phone, the marks at the ends as well as the line: neither end's mark half under the bar, and no part of
            // the route or its end's mark under the credits over the foot of the map (outpost-x0q9, re-measured for
            // outpost-dz4h). Half a mark is 8 px.
            const credits = (await page.locator("[data-credits]").first().boundingBox())!;
            const ends = [points[0]!, points.at(-1)!];
            expect(
              ends.filter((end) => end.y < clear.top + 8),
              `${moment}: an end within half a mark of the bar's foot at ${clear.top}`,
            ).toEqual([]);
            const underCredits = points.filter((point, index) => {
              // The line itself, or within half a mark of an end.
              const pad = index === 0 || index === points.length - 1 ? 8 : 0;
              return (
                point.x > credits.x - pad &&
                point.x < credits.x + credits.width + pad &&
                point.y > credits.y - pad &&
                point.y < credits.y + credits.height + pad
              );
            });
            expect(underCredits.slice(0, 3), `${moment}: under the credits at ${JSON.stringify(credits)}`).toEqual([]);
          };
          await inView("planned");
          if (!typed) {
            // A stop added on a phone fits the route again, from Leatherhead by Reims to Chamonix: its end and its start
            // stay clear of the bar and the credits (outpost-x0q9's B11, not re-measured until outpost-dz4h).
            if (size.form !== "phone") return;
            await press(sheet.getByRole("button", { name: "Options" }));
            await press(sheet.getByRole("button", { name: "Add a stop" }));
            await press(page.getByRole("dialog", { name: "Stop 1: where?" }).getByRole("option", { name: /^Reims/ }));
            const replanned = page.waitForResponse((response) => response.url().endsWith("/api/roads/route") && response.ok(), {
              timeout: 60_000,
            });
            await press(page.getByRole("button", { name: "Done" }));
            const viaReims = (await (await replanned).json()) as RoadRouteResult;
            await expect(sheet.getByRole("heading", { name: /\d+ km/ })).toBeVisible({ timeout: 60_000 });
            await expect(page.getByRole("button", { name: "Via Reims" })).toBeVisible();
            route.geometry = viaReims.geometry;
            await inView("stop");
            return;
          }
          // Back from a step on its own and the list of steps, the whole route again (a wide screen has its steps in
          // place, with no Steps page); and once it is saved.
          if (!wide) {
            await press(sheet.getByRole("button", { name: "Steps" }));
            await press(sheet.getByRole("list", { name: "Directions" }).getByRole("button").first());
            await press(sheet.getByRole("button", { name: /^Next/ }));
            await expect(sheet.getByText(/^Step 2 of \d+$/)).toBeVisible();
            await press(sheet.getByRole("button", { name: "All steps" }));
            await press(sheet.getByRole("button", { name: "Map" }));
            await inView("back");
          }
          await press(sheet.getByRole("button", { name: "Save", exact: true }));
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
