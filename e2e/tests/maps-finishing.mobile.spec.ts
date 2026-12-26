/**
 * Maps on a phone, finished (docs/development/maps-redesign.md, part 5): Directions' recent ends,
 * Rename after Save, what is found for the end ranked from the start, a press on the map bringing
 * the cross to it, and Back closing the last thing opened rather than leaving Maps. At 320 and 390
 * pixels wide, in both themes and with the largest text, each state held to the layout audit.
 *
 * With MAPS_SHOTS set to a folder, a picture of each state is written there.
 */
import path from "node:path";
import type { Page } from "@playwright/test";
import { agreeClocks, api, expect, test, watchForErrors } from "./fixtures";
import { auditLayout, type Finding } from "./layout-audit";
import { CENTRE, type InstalledTestMaps, installTestMaps, removeTestMaps } from "./map-fixture";
import { MAPS_SHEET, openSheetPage } from "./maps-phone";
import { installChannelTrip, removeChannelTrip, useAsHome } from "./road-routes";
import { mapAtRest, motionOver, steady } from "./settled";

test.use({ timezoneId: "Europe/London", deviceScaleFactor: 2 });

const SHOTS = process.env.MAPS_SHOTS;

const SET_UPS = [
  { name: "320 by 568, light", width: 320, height: 568, root: 16, scheme: "light" as const },
  { name: "390 by 844, dark", width: 390, height: 844, root: 16, scheme: "dark" as const },
  { name: "320 by 568, the largest text, dark", width: 320, height: 568, root: 24, scheme: "dark" as const },
  { name: "390 by 844, the largest text, light", width: 390, height: 844, root: 24, scheme: "light" as const },
];

/**
 * What is wrong with the screen, or with `scope`, in words. Measured at rest: a sheet part-way through a slide
 * (`data-settled="false"`), or a line part-way through a transition, overlaps what it is passing.
 */
async function wrong(page: Page, scope?: string): Promise<string[]> {
  await expect(page.locator('[data-settled="false"]')).toHaveCount(0);
  await motionOver(page);
  const findings: Finding[] = await page.evaluate(auditLayout, scope ? { scope } : { shell: ['nav[aria-label="Main"]'] });
  return findings
    .filter((finding) => !finding.shell)
    .filter((finding) => !(finding.kind === "small-target" && finding.what.startsWith("link in a line of text")))
    .map((finding) => `${finding.kind}: ${finding.what} (${finding.detail})`);
}

const atRest = (page: Page) => mapAtRest(page);

async function cross(page: Page): Promise<{ x: number; y: number }> {
  const mark = page.locator("[data-centre-mark]");
  await steady(mark);
  const box = (await mark.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** West, south, east and north of the map where it last came to rest. */
async function bounds(page: Page): Promise<number[]> {
  const text = await page.locator(".outpost-map").getAttribute("data-map-bounds");
  return (text ?? "").split(",").map(Number);
}

async function shot(page: Page, name: string, setUp: (typeof SET_UPS)[number]): Promise<void> {
  if (!SHOTS) return;
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  // The focus ring fades as it goes.
  await motionOver(page);
  const large = setUp.root === 24 ? "-largest-text" : "";
  await page.screenshot({ path: path.join(SHOTS, `${name}-${setUp.width}x${setUp.height}-${setUp.scheme}${large}.png`) });
}

/** The browser's own Back and Forward (as its button does), not the page's history.back(). */
const back = (page: Page) => page.goBack({ waitUntil: "commit" });
const forward = (page: Page) => page.goForward({ waitUntil: "commit" });
const DIRECTIONS = 'section[aria-label="Directions"]';
const taskBar = (page: Page) => page.locator("header[data-task-bar]");

for (const setUp of SET_UPS) {
  test.describe(`Maps finished on a phone, ${setUp.name}`, () => {
    test.use({ viewport: { width: setUp.width, height: setUp.height }, colorScheme: setUp.scheme });

    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-06-21T09:00:00Z"));
      await agreeClocks(page, new Date("2026-06-21T09:00:00Z"));
      await page.addInitScript((size) => {
        const apply = () => document.documentElement.style.setProperty("font-size", `${size}px`, "important");
        if (document.documentElement) apply();
        document.addEventListener("DOMContentLoaded", apply);
      }, setUp.root);
    });

    test("Directions: ranked from the start, a press moves the cross, Rename after Save, recent ends", async ({ page }) => {
      test.setTimeout(300_000);
      const errors = watchForErrors(page);
      await page.goto("/");
      const places = await installChannelTrip(page);
      const restoreHome = await useAsHome(page, places[0]!);
      const extra: string[] = [];
      for (const place of [
        // The name typed exactly, farthest from the start; then two more, the nearer to the start (Leatherhead) first.
        { name: "Finish spec", lat: 45.95, lon: 6.9 },
        { name: "Finish spec field", lat: 49.3, lon: 4.1 },
        { name: "Finish spec hill", lat: 51.31, lon: -0.31 },
      ])
        extra.push((await api<{ marker: { id: string } }>(page, "POST", "/api/maps/markers", place)).marker.id);
      try {
        await page.goto("/maps?lat=49&lon=3&z=5");
        await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
        await page.getByRole("button", { name: "Directions", exact: true }).tap();
        const picker = page.getByRole("dialog", { name: "Where to?" });
        await expect(picker).toBeVisible();

        // ── Ranked from the start: the name typed exactly first, then nearest the start ──
        await picker.getByRole("combobox").fill("Finish spec");
        const options = picker.getByRole("listbox", { name: "Places for to" }).getByRole("option");
        await expect(options.first()).toContainText("Finish spec");
        await expect(options).toHaveCount(4);
        const firstLines = (await options.allInnerTexts()).map((text) => text.split("\n")[0]!.trim());
        expect(firstLines).toEqual(["Finish spec", "Finish spec hill", "Finish spec field", "Choose on the map"]);
        expect(await wrong(page, '[role="dialog"][aria-label="Where to?"]'), "the picker, ranked").toEqual([]);
        await shot(page, "directions-ranked", setUp);

        // ── A press on the map brings the cross to it, while choosing on the map ──
        await picker.getByRole("button", { name: "Clear" }).tap();
        await options.filter({ hasText: "Choose on the map" }).tap();
        await expect(taskBar(page).getByRole("heading", { name: "Choose the end" })).toBeVisible();
        await atRest(page);
        const [west, south, east, north] = await bounds(page);
        const viewport = page.viewportSize()!;
        const at = await cross(page);
        await page.touchscreen.tap(at.x + 60, at.y + 40);
        await expect
          .poll(async () => (await bounds(page))[0], { timeout: 10_000, message: "the map moved under the press" })
          .not.toBe(west);
        await atRest(page);
        const [west2, , , north2] = await bounds(page);
        const across = ((west2! - west!) / (east! - west!)) * viewport.width;
        const down = ((north! - north2!) / (north! - south!)) * (await page.locator(".outpost-map").boundingBox())!.height;
        expect(across, "the cross moved to the point pressed, across").toBeGreaterThan(45);
        expect(across).toBeLessThan(75);
        expect(down, "and down").toBeGreaterThan(25);
        expect(down).toBeLessThan(55);
        expect(await wrong(page), "choosing the end on the map").toEqual([]);
        await taskBar(page).getByRole("button", { name: "Stop choosing on the map" }).tap();

        // ── Save keeps its one press; the line it leaves has Rename ──
        await page.getByRole("button", { name: /^To: not chosen/ }).tap();
        await picker.getByRole("option", { name: /^Chamonix/ }).tap();
        const sheet = page.locator(DIRECTIONS);
        await expect(sheet.getByRole("heading", { name: /\d+ km/ })).toBeVisible({ timeout: 90_000 });
        await sheet.getByRole("button", { name: "Save" }).tap();
        await expect(sheet.getByText(/^Saved as “/)).toBeVisible();
        await sheet.getByRole("button", { name: /^Rename “/ }).tap();
        const name = sheet.getByRole("textbox", { name: "Name" });
        await expect(name).toBeFocused();
        await name.fill("Finish spec trip");
        await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
        expect(await wrong(page), "renaming a route just saved").toEqual([]);
        await shot(page, "directions-rename", setUp);
        await sheet.getByRole("button", { name: "Save", exact: true }).last().tap();
        await expect(sheet.getByText("Saved as “Finish spec trip”, with its directions.")).toBeVisible();
        await expect(sheet.getByRole("button", { name: "Rename “Finish spec trip”" })).toBeFocused();
        expect(await wrong(page), "the route renamed").toEqual([]);

        // ── Recent ends: under Where I am and Home, each with its way to be removed ──
        await taskBar(page).getByRole("button", { name: "End directions" }).tap();
        await page.getByRole("button", { name: "Directions", exact: true }).tap();
        // The route is kept for the tab and comes back; its own Start again starts afresh, asking where to.
        await expect(page.getByRole("button", { name: /^To: Chamonix/ })).toBeVisible();
        await sheet.getByRole("button", { name: "Start again" }).tap();
        const recent = picker.getByRole("region", { name: "Recent" });
        await expect(recent.getByRole("button", { name: /^Chamonix/ })).toBeVisible();
        // Listed there, not again with the saved places.
        await expect(picker.getByRole("option", { name: /^Chamonix/ })).toHaveCount(0);
        const remove = recent.getByRole("button", { name: "Remove “Chamonix” from recent" });
        const box = (await remove.boundingBox())!;
        expect(Math.min(box.width, box.height), "a 44 px target").toBeGreaterThanOrEqual(44);
        expect(await wrong(page, '[role="dialog"][aria-label="Where to?"]'), "the picker with recent ends").toEqual([]);
        await shot(page, "directions-recent", setUp);
        await remove.tap();
        await expect(recent).toHaveCount(0);
        await expect(picker.getByRole("option", { name: /^Chamonix/ })).toBeVisible();
        await expect(picker.getByRole("combobox")).toBeFocused();
        expect(errors).toEqual([]);
      } finally {
        const { routes } = await api<{ routes: Array<{ id: string; name: string }> }>(page, "GET", "/api/roads/routes");
        for (const route of routes.filter((one) => one.name.startsWith("Finish spec") || one.name.includes("Chamonix")))
          await api(page, "DELETE", `/api/roads/routes/${route.id}`);
        for (const id of extra) await api(page, "DELETE", `/api/maps/markers/${id}`);
        await restoreHome();
        await removeChannelTrip(page, places);
      }
    });

    test.describe("Back", () => {
      let maps: InstalledTestMaps | undefined;
      const made: string[] = [];

      test.beforeEach(async ({ page }) => {
        maps = await installTestMaps(page);
        made.length = 0;
        made.push(
          (
            await api<{ marker: { id: string } }>(page, "POST", "/api/maps/markers", {
              name: "Back spec bothy",
              lat: CENTRE.lat + 0.002,
              lon: CENTRE.lon + 0.002,
            })
          ).marker.id,
        );
      });

      test.afterEach(async ({ page }) => {
        for (const id of made) await api(page, "DELETE", `/api/maps/markers/${id}`);
        await removeTestMaps(page, maps);
      });

      test("closes the last thing opened, asks before losing a change, and leaves no entry behind", async ({ page }) => {
        test.setTimeout(240_000);
        const errors = watchForErrors(page);
        await page.goto("/");
        await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=14`);
        await atRest(page);
        const dismiss = page.getByRole("button", { name: "Dismiss" });
        if (await dismiss.isVisible()) await dismiss.tap();
        const sheet = page.locator(MAPS_SHEET);
        const card = page.getByRole("region", { name: /Back spec bothy/ });

        // A page of the sheet, then a card from it: Back closes the card, then the page, then leaves Maps.
        await openSheetPage(page, "Places");
        await sheet.getByRole("button", { name: /^Back spec bothy/ }).tap();
        await expect(card).toBeVisible();
        await back(page);
        await expect(card).toHaveCount(0);
        await expect(sheet.getByRole("button", { name: "Maps", exact: true })).toBeVisible();
        await expect(page).toHaveURL(/\/maps/);
        // Forward brings nothing back.
        await forward(page);
        // Kept: what is asserted is that nothing comes back, and nothing happening has no state to wait for.
        await page.waitForTimeout(500);
        await expect(card).toHaveCount(0);
        await back(page);
        await expect(sheet.getByRole("button", { name: "Sun", exact: true })).toBeVisible();
        await expect(page).toHaveURL(/\/maps/);

        // A card closed with its own Close takes its entry: the next Back is not spent on nothing.
        await openSheetPage(page, "Places");
        await sheet.getByRole("button", { name: /^Back spec bothy/ }).tap();
        await card.getByRole("button", { name: "Close" }).tap();
        await expect(card).toHaveCount(0);
        await back(page);
        await expect(sheet.getByRole("button", { name: "Sun", exact: true })).toBeVisible();

        // Directions and its picker: Back with nothing chosen puts both away.
        await page.getByRole("button", { name: "Directions", exact: true }).tap();
        await expect(page.getByRole("dialog", { name: "Where to?" })).toBeVisible();
        await back(page);
        await expect(page.getByRole("dialog", { name: "Where to?" })).toBeHidden();
        await expect(taskBar(page)).toHaveCount(0);
        await expect(page.getByLabel("Search the map")).toBeVisible();

        // A place with a change not saved: Back asks first; Keep editing keeps it, and Back asks again.
        await page.getByLabel("Search the map").fill("Back spec bothy");
        await page.getByRole("option", { name: /^Back spec bothy/ }).tap();
        await card.getByRole("button", { name: "Edit", exact: true }).tap();
        await taskBar(page).getByRole("button", { name: "Rename “Back spec bothy”" }).tap();
        await taskBar(page).getByRole("textbox", { name: "Name" }).fill("Back spec bothy, changed");
        await taskBar(page).getByRole("button", { name: "Save" }).tap();
        await expect(taskBar(page).getByText("Not saved yet")).toBeVisible();
        await back(page);
        const ask = page.getByRole("alertdialog", { name: "Discard the changes to “Back spec bothy”?" });
        await expect(ask).toBeVisible();
        // Once the question has risen into place (the sheet slides up).
        await expect
          .poll(async () => (await ask.boundingBox())!.y + (await ask.boundingBox())!.height, { timeout: 5_000 })
          .toBeLessThanOrEqual(setUp.height + 1);
        await motionOver(page);
        expect(await wrong(page), "Back with a change not saved").toEqual([]);
        await shot(page, "back-asks", setUp);
        await ask.getByRole("button", { name: "Keep editing" }).tap();
        await expect(taskBar(page).getByText("Not saved yet")).toBeVisible();
        await expect(page).toHaveURL(/\/maps/);
        await back(page);
        await expect(ask).toBeVisible();
        await ask.getByRole("button", { name: "Discard changes" }).tap();
        await expect(card).toBeVisible();
        await back(page);
        await expect(card).toHaveCount(0);
        await expect(page.getByLabel("Search the map")).toBeVisible();
        await expect(page).toHaveURL(/\/maps/);

        // Reloaded with a card open, Back leaves Maps at once: what the last visit left is passed over.
        await openSheetPage(page, "Places");
        await sheet.getByRole("button", { name: /^Back spec bothy/ }).tap();
        await expect(card).toBeVisible();
        await page.reload();
        await atRest(page);
        await back(page);
        await expect(page).toHaveURL(/\/$/, { timeout: 10_000 });
        expect(errors).toEqual([]);
      });

      test("after a new page on a card's entry, Back that loads the last visit's entry afresh still leaves Maps (outpost-08b0)", async ({
        page,
      }) => {
        const errors = watchForErrors(page);
        await page.goto("/");
        await page.goto(`/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=14`);
        await atRest(page);
        const dismiss = page.getByRole("button", { name: "Dismiss" });
        if (await dismiss.isVisible()) await dismiss.tap();
        await openSheetPage(page, "Places");
        await page
          .locator(MAPS_SHEET)
          .getByRole("button", { name: /^Back spec bothy/ })
          .tap();
        await expect(page.getByRole("region", { name: /Back spec bothy/ })).toBeVisible();
        // A reload is sometimes answered so (outpost-08b0): the card's entry has a page of its own, the entries under it
        // another, and Back to one of those loads it afresh, with no popstate. A page put in the card's entry's place
        // makes that happen every time.
        const documents: string[] = [];
        page.on("request", (request) => {
          if (request.resourceType() === "document") documents.push(new URL(request.url()).pathname);
        });
        await Promise.all([
          page.waitForEvent("load"),
          page.evaluate(() => setTimeout(() => location.replace(`${location.href}&again=1`), 0)),
        ]);
        await atRest(page);
        documents.length = 0;
        await back(page);
        await expect(page).toHaveURL(/\/$/, { timeout: 10_000 });
        // The Back loaded Maps afresh on the Places page's entry, which passed itself over.
        expect(documents[0]).toBe("/maps");
        expect(errors).toEqual([]);
      });
    });
  });
}
