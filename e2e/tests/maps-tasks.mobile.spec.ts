/**
 * Tasks on a phone (docs/development/maps-redesign.md, part 3): each tool taken up is a task with
 * a bar of its own across the top (the spine's colour, ✕ leading) and a sheet of its own at the
 * foot, the search bar, Layers, Tools and the bar of screens put away while it is in hand. Each
 * task is taken up here, used, and left, at 320 and 390 pixels wide, in both themes and with the
 * largest text, and each state is held to the layout audit (layout-audit.ts), bar included.
 *
 * With MAPS_SHOTS set to a folder, a picture of each task's bar and sheet is written there.
 */
import path from "node:path";
import type { Locator, Page, Request } from "@playwright/test";
import { agreeClocks, api, expect, test, watchForErrors } from "./fixtures";
import { auditLayout, type Finding } from "./layout-audit";
import { CENTRE, type InstalledTestMaps, installTestMaps, removeTestMaps } from "./map-fixture";
import { findInLayers, MAPS_SHEET, openLayers, openSheetPage, takeUpTool } from "./maps-phone";
import { removeReferencePacks } from "./reference-layers";
import { mapAtRest, motionOver, steady } from "./settled";

test.use({ timezoneId: "Europe/London", deviceScaleFactor: 2 });

const VIEW = `/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=13`;
const SHOTS = process.env.MAPS_SHOTS;

const SET_UPS = [
  { name: "320 by 568, light", width: 320, height: 568, root: 16, scheme: "light" as const },
  { name: "390 by 844, dark", width: 390, height: 844, root: 16, scheme: "dark" as const },
  { name: "320 by 568, the largest text, dark", width: 320, height: 568, root: 24, scheme: "dark" as const },
  { name: "390 by 844, the largest text, light", width: 390, height: 844, root: 24, scheme: "light" as const },
  // For the pictures only: each size in the other theme.
  ...(SHOTS
    ? [
        { name: "320 by 568, dark", width: 320, height: 568, root: 16, scheme: "dark" as const },
        { name: "390 by 844, light", width: 390, height: 844, root: 16, scheme: "light" as const },
      ]
    : []),
];

/** What is wrong with the screen as it stands, in words; the task's bar is audited with the rest. */
async function wrong(page: Page): Promise<string[]> {
  const findings: Finding[] = await page.evaluate(auditLayout, { shell: ['nav[aria-label="Main"]'] });
  return findings
    .filter((finding) => !finding.shell)
    .filter((finding) => !(finding.kind === "small-target" && finding.what.startsWith("link in a line of text")))
    .filter((finding) => !finding.what.includes("a handle of the box on the map"))
    .map((finding) => `${finding.kind}: ${finding.what} (${finding.detail})`);
}

const atRest = (page: Page) => mapAtRest(page);

async function cross(page: Page): Promise<{ x: number; y: number }> {
  const mark = page.locator("[data-centre-mark]");
  await steady(mark);
  const box = (await mark.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const taskBar = (page: Page) => page.locator("header[data-task-bar]");
const taskSheet = (page: Page, name: string) => page.locator(`section[data-task-sheet][aria-label="${name}"]`);

/** A task in hand: its bar at the top, its sheet at the foot, and what is not the task put away. */
async function expectTask(page: Page, title: string | RegExp, sheet: string): Promise<{ bar: Locator; sheet: Locator }> {
  const bar = taskBar(page);
  await expect(bar.getByRole("heading", { name: title })).toBeVisible({ timeout: 15_000 });
  const foot = taskSheet(page, sheet);
  await expect(foot).toBeVisible();
  await expect(page.getByLabel("Search the map")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Tools", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Layers", exact: true })).toHaveCount(0);
  await expect(page.locator('nav[aria-label="Main"]')).toBeHidden();
  await expect(page.locator(MAPS_SHEET)).toHaveCount(0);
  // The bar is at the very top, edge to edge; the sheet's foot is the screen's.
  const box = (await bar.boundingBox())!;
  expect(box.y, "the bar at the top").toBeLessThanOrEqual(1);
  expect(box.width, "the bar edge to edge").toBeGreaterThanOrEqual(page.viewportSize()!.width - 0.5);
  const sheetBox = (await foot.boundingBox())!;
  expect(Math.abs(sheetBox.y + sheetBox.height - page.viewportSize()!.height), "the sheet on the foot of the screen").toBeLessThanOrEqual(
    1,
  );
  // ✕ leads.
  await expect(bar.getByRole("button").first()).toBeVisible();
  return { bar, sheet: foot };
}

/** Left: the search bar, the Maps list and the bar of screens are back. */
async function expectBrowsing(page: Page): Promise<void> {
  await expect(page.getByLabel("Search the map")).toBeVisible();
  await expect(page.locator(MAPS_SHEET)).toBeVisible();
  await expect(page.locator('nav[aria-label="Main"]')).toBeVisible();
  await expect(taskBar(page)).toHaveCount(0);
}

/** The messages of what was just saved or moved, put away: with the largest text they lie over search's results. */
async function hideMessages(page: Page): Promise<void> {
  // One at a time, as each may go by itself while it is being reached for.
  const close = page.locator("[data-sonner-toast] button[data-close-button]");
  for (let tries = 0; tries < 10 && (await close.count()) > 0; tries += 1)
    await close
      .first()
      .tap({ timeout: 2_000 })
      .catch(() => {});
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 10_000 });
}

/**
 * What is wrong while a bar's rows are open. They lie over the map, its buttons and its credits, as a list dropped from a
 * field does: that is what they are for. What is in them, and the bar itself, are held to the audit.
 */
async function underTheRows(page: Page): Promise<string[]> {
  const findings: Finding[] = await page.evaluate(auditLayout, { scope: "header[data-task-bar]" });
  return findings.map((finding) => `${finding.kind}: ${finding.what} (${finding.detail})`);
}

async function shot(page: Page, name: string, setUp: (typeof SET_UPS)[number]): Promise<void> {
  if (!SHOTS) return;
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  // The focus ring fades as it goes.
  await motionOver(page);
  const large = setUp.root === 24 ? "-largest-text" : "";
  await page.screenshot({ path: path.join(SHOTS, `${name}-${setUp.width}x${setUp.height}-${setUp.scheme}${large}.png`) });
}

for (const setUp of SET_UPS) {
  test.describe(`tasks on a phone, ${setUp.name}`, () => {
    test.use({ viewport: { width: setUp.width, height: setUp.height }, colorScheme: setUp.scheme });
    let maps: InstalledTestMaps | undefined;
    const made: { markers: string[] } = { markers: [] };

    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-06-21T09:00:00Z"));
      await agreeClocks(page, new Date("2026-06-21T09:00:00Z"));
      await page.addInitScript((size) => {
        const apply = () => document.documentElement.style.setProperty("font-size", `${size}px`, "important");
        if (document.documentElement) apply();
        document.addEventListener("DOMContentLoaded", apply);
      }, setUp.root);
      maps = await installTestMaps(page);
      made.markers = [];
    });

    test.afterEach(async ({ page }) => {
      for (const id of made.markers) await api(page, "DELETE", `/api/maps/markers/${id}`);
      // Whatever this test saved is named "Task spec …".
      const { tracks } = await api<{ tracks: Array<{ id: string; name: string }> }>(page, "GET", "/api/maps/tracks");
      for (const track of tracks.filter((one) => one.name.startsWith("Task spec")))
        await api(page, "DELETE", `/api/maps/tracks/${track.id}`);
      const { markers } = await api<{ markers: Array<{ id: string; name: string }> }>(page, "GET", "/api/maps/markers");
      for (const marker of markers.filter((one) => one.name.startsWith("Task spec"))) {
        await api(page, "DELETE", `/api/maps/markers/${marker.id}`);
      }
      await removeReferencePacks(page);
      await removeTestMaps(page, maps);
    });

    test("each task taken up, used and left", async ({ page }) => {
      test.setTimeout(420_000);
      const errors = watchForErrors(page);
      await page.goto(VIEW);
      await atRest(page);
      const dismiss = page.getByRole("button", { name: "Dismiss" });
      if (await dismiss.isVisible()) await dismiss.tap();

      // ── Measure: the running total in the bar; the points' tools in the sheet ──
      await takeUpTool(page, "Measure a distance");
      const measure = await expectTask(page, "Measure", "Measure");
      await atRest(page);
      const centre = await cross(page);
      await page.touchscreen.tap(centre.x - 40, centre.y - 10);
      await measure.sheet.getByRole("button", { name: "Add centre" }).tap();
      await expect(measure.bar.getByText(/\d k?m \(/)).toBeVisible();
      await expect(measure.sheet.getByText(/^One leg, last leg heading/)).toBeVisible();
      await expect(measure.sheet.getByRole("button", { name: "Save as a route" })).toBeVisible();
      await atRest(page);
      expect(await wrong(page), "measuring").toEqual([]);
      await shot(page, "measure", setUp);
      await measure.sheet.getByRole("button", { name: "Undo" }).tap();
      await expect(measure.sheet.getByRole("button", { name: "Save as a route" })).toHaveCount(0);
      await measure.bar.getByRole("button", { name: "Stop measuring" }).tap();
      await expectBrowsing(page);

      // ── Line of sight: the two ends as rows in the bar; what a press does, then the answer, in the sheet ──
      await takeUpTool(page, "Line of sight");
      const sight = await expectTask(page, "Line of sight", "Line of sight");
      await expect(sight.bar.getByRole("button", { name: "Point A: Choosing. Choose" })).toBeVisible();
      await atRest(page);
      expect(await wrong(page), "line of sight, choosing A").toEqual([]);
      await shot(page, "sight-choosing", setUp);
      await sight.sheet.getByRole("button", { name: "Use this point as A" }).tap();
      await expect(sight.sheet.getByRole("button", { name: "Use this point as B" })).toBeVisible();
      const middle = await cross(page);
      await page.touchscreen.tap(middle.x + 50, middle.y - 30);
      // The answer, whatever the ground: words first, then what it was worked out for.
      await expect(sight.sheet.getByText("Antenna at A")).toBeAttached();
      await expect(sight.sheet.getByText("Reading the ground between the two points")).toHaveCount(0, { timeout: 15_000 });
      await expect(sight.bar.getByRole("button", { name: /^Point B: IO\w+\. Move$/ })).toBeVisible();
      await atRest(page);
      expect(await wrong(page), "line of sight, the answer").toEqual([]);
      await shot(page, "sight-answer", setUp);
      // Moving an end and thinking better of it.
      await sight.bar.getByRole("button", { name: /^Point A: / }).tap();
      await sight.sheet.getByRole("button", { name: "Keep A where it was" }).tap();
      await expect(sight.sheet.getByText("Antenna at A")).toBeAttached();
      await sight.bar.getByRole("button", { name: "Stop checking line of sight" }).tap();
      await expectBrowsing(page);

      // ── Print: "Print" and the paper in the bar; the choices in the sheet; the box on the map between them ──
      await takeUpTool(page, "Print or save as PDF");
      const print = await expectTask(page, "Print", "Print or save as PDF");
      await expect(print.bar.getByText(/portrait · 1:[\d,]+$/)).toBeVisible();
      await print.sheet.getByRole("radio", { name: "Landscape" }).tap();
      await expect(print.bar.getByText(/landscape · 1:[\d,]+$/)).toBeVisible();
      await atRest(page);
      // The box is on the map between the bar and the sheet.
      const top = (await print.bar.boundingBox())!;
      const foot = (await print.sheet.boundingBox())!;
      await expect
        .poll(async () => {
          const nw = await page.locator('.outpost-box-handle[data-handle="nw"]').boundingBox();
          const se = await page.locator('.outpost-box-handle[data-handle="se"]').boundingBox();
          return Boolean(nw && se && nw.y >= top.y + top.height && se.y + se.height <= foot.y);
        })
        .toBe(true);
      expect(await wrong(page), "printing, the box on the map").toEqual([]);
      await shot(page, "print", setUp);
      await print.sheet.getByRole("button", { name: "Preview the page" }).tap();
      const preview = page.getByRole("dialog", { name: "Print or save as PDF" });
      await expect(preview).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(preview).toBeHidden();
      await print.sheet.getByRole("radio", { name: "Portrait" }).tap();
      await print.bar.getByRole("button", { name: "Stop: put the page away" }).tap();
      await expectBrowsing(page);
      await expect(page.locator(".outpost-box-handle")).toHaveCount(0);

      // ── Draw a route: the name (a press renames it) and the length in the bar; Undo, Add centre, Done in the sheet ──
      await takeUpTool(page, "Draw a route");
      const draw = await expectTask(page, "Draw a route", "Draw a route");
      await atRest(page);
      const start = await cross(page);
      await page.touchscreen.tap(start.x - 40, start.y - 20);
      await page.touchscreen.tap(start.x + 30, start.y + 10);
      await expect(draw.bar.getByText(/ · 2 points$/)).toBeVisible();
      await draw.sheet.getByRole("button", { name: "Add centre" }).tap();
      await expect(draw.bar.getByText(/ · 3 points$/)).toBeVisible();
      await draw.sheet.getByRole("button", { name: "Undo" }).tap();
      await expect(draw.bar.getByText(/ · 2 points$/)).toBeVisible();
      await atRest(page);
      expect(await wrong(page), "drawing a route").toEqual([]);
      await shot(page, "draw", setUp);
      // The details behind a raise: the points one by one, the colour.
      await draw.sheet.getByRole("button", { name: "Details" }).tap();
      const details = taskSheet(page, "Route details");
      await expect(details.getByRole("list", { name: "Points of the route, in order" })).toBeVisible();
      expect(await wrong(page), "drawing a route, its details").toEqual([]);
      await shot(page, "draw-details", setUp);
      await details.getByRole("button", { name: "Back to the map" }).tap();
      // The close button with points placed asks first: kept drawing, nothing is lost.
      await taskBar(page).getByRole("button", { name: "Stop drawing" }).tap();
      const discardRoute = page.getByRole("alertdialog", { name: "Discard this route?" });
      await expect(discardRoute).toBeVisible();
      await discardRoute.getByRole("button", { name: "Keep drawing" }).tap();
      await expect(taskBar(page).getByText(/ · 2 points$/)).toBeVisible();
      // Done with no name: the bar asks for one, then the route is saved and its card shown.
      await taskSheet(page, "Draw a route").getByRole("button", { name: "Done" }).tap();
      const name = taskBar(page).getByRole("textbox", { name: "Name" });
      await expect(name).toBeFocused();
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      expect(await wrong(page), "naming a route in the bar").toEqual([]);
      await shot(page, "draw-naming", setUp);
      await name.fill("Task spec ridge");
      await taskBar(page).getByRole("button", { name: "Save" }).tap();
      await expect(page.getByText("“Task spec ridge” is saved to your routes.")).toBeVisible();
      await hideMessages(page);
      await expect(taskBar(page)).toHaveCount(0);
      await expect(page.getByLabel("Search the map")).toBeVisible();
      await page
        .getByRole("region", { name: /Task spec ridge/ })
        .getByRole("button", { name: "Close" })
        .tap();

      // ── Save a place: where it is at the cross, then its name, note, colour and icon, the rest behind More ──
      await takeUpTool(page, "Save a place");
      const adding = await expectTask(page, "Save a place", "Save a place");
      await atRest(page);
      expect(await wrong(page), "saving a place, choosing where").toEqual([]);
      await shot(page, "place-choosing", setUp);
      await adding.sheet.getByRole("button", { name: "Use this point" }).tap();
      const placeName = taskSheet(page, "Save a place").getByLabel("Name", { exact: true });
      await expect(placeName).toBeFocused();
      await placeName.fill("Task spec spring");
      await taskSheet(page, "Save a place").getByRole("button", { name: "More" }).tap();
      await expect(taskSheet(page, "Save a place").getByRole("button", { name: "Move with the cross" })).toBeAttached();
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await atRest(page);
      expect(await wrong(page), "saving a place, its form").toEqual([]);
      // Where the form leaves only a strip of map the credits fold to one word, clear of the place and Where I am.
      if (setUp.width === 320 && setUp.root === 24) await expect(page.locator('[data-credits="tight"]')).toBeVisible();
      await shot(page, "place-form", setUp);
      await taskBar(page).getByRole("button", { name: "Save" }).tap();
      await expect(page.getByText("“Task spec spring” is saved to your places.")).toBeVisible();
      await expectBrowsing(page);

      // ── Changing it: Edit on its card; its name renamed in the bar; moved with the cross ──
      await hideMessages(page);
      await page.getByLabel("Search the map").fill("Task spec spring");
      await page.getByRole("option", { name: /^Task spec spring/ }).tap();
      await page
        .getByRole("region", { name: /Task spec spring/ })
        .getByRole("button", { name: "Edit", exact: true })
        .tap();
      await taskBar(page).getByRole("button", { name: "Rename “Task spec spring”" }).tap();
      await taskBar(page).getByRole("textbox", { name: "Name" }).fill("Task spec spring, renamed");
      // The sheet has risen from the card's height to the form's, and the camera eases the place clear of it (about
      // 200 ms): measured once both have come to rest, as every other state here is.
      await atRest(page);
      expect(await wrong(page), "renaming a place in the bar").toEqual([]);
      await shot(page, "place-rename", setUp);
      await taskBar(page).getByRole("button", { name: "Save" }).tap();
      await expect(taskBar(page).getByText("Not saved yet")).toBeVisible();
      // Back from renaming, the keyboard is on the name.
      await expect(taskBar(page).getByRole("button", { name: "Rename “Task spec spring, renamed”" })).toBeFocused();
      // The close button with a change unsaved asks first: kept editing, the change is still there.
      await taskBar(page).getByRole("button", { name: "Stop changing “Task spec spring”" }).tap();
      const discardPlace = page.getByRole("alertdialog", { name: "Discard the changes to “Task spec spring”?" });
      await expect(discardPlace).toBeVisible();
      await discardPlace.getByRole("button", { name: "Keep editing" }).tap();
      await expect(taskBar(page).getByText("Not saved yet")).toBeVisible();
      const editing = taskSheet(page, "Task spec spring");
      await editing.getByRole("button", { name: "More" }).tap();
      await editing.getByRole("button", { name: "Move with the cross" }).scrollIntoViewIfNeeded();
      await editing.getByRole("button", { name: "Move with the cross" }).tap();
      await expect(taskBar(page).getByRole("heading", { name: "Move “Task spec spring”" })).toBeVisible();
      await atRest(page);
      expect(await wrong(page), "moving a place with the cross").toEqual([]);
      await shot(page, "place-move", setUp);
      await taskSheet(page, "Where the place is").getByRole("button", { name: "Use this point" }).tap();
      await taskBar(page).getByRole("button", { name: "Save" }).tap();
      await expect(page.getByText("Saved “Task spec spring, renamed”.")).toBeVisible();
      // Saved, the place's card is back.
      const renamed = page.getByRole("region", { name: /Task spec spring, renamed/ });
      await expect(renamed.getByRole("button", { name: "Move", exact: true })).toBeVisible();

      // ── Moving it from its card: the place is where the cross is when the map comes to rest ──
      await renamed.getByRole("button", { name: "Move", exact: true }).tap();
      const move = await expectTask(page, "Move “Task spec spring, renamed”", "Move “Task spec spring, renamed”");
      await atRest(page);
      await hideMessages(page);
      const from = await cross(page);
      // Taken from beside the cross, not on it: the place itself is drawn there, and a press on a place is not a pan.
      await page.mouse.move(from.x + 30, from.y - 25);
      await page.mouse.down();
      await page.mouse.move(from.x - 10, from.y - 55, { steps: 6 });
      await page.mouse.up();
      await expect(move.sheet.getByRole("button", { name: "Save new position" })).toBeEnabled({ timeout: 10_000 });
      await move.sheet.getByRole("button", { name: "Save new position" }).tap();
      await expect(page.getByText(/^Moved “Task spec spring, renamed” \d+ m\.$/)).toBeVisible();
      await expect(taskBar(page)).toHaveCount(0);
      // Moved again and the move cancelled: nothing is lost unasked. The form opens with the move in it, not saved, where
      // Undo move puts it back; with that, nothing is changed and the close button puts the place away at once.
      await hideMessages(page);
      await page.getByLabel("Search the map").fill("Task spec spring");
      await page.getByRole("option", { name: /^Task spec spring/ }).tap();
      await page
        .getByRole("region", { name: /Task spec spring, renamed/ })
        .getByRole("button", { name: "Move", exact: true })
        .tap();
      await atRest(page);
      const again = await cross(page);
      await page.mouse.move(again.x + 30, again.y - 25);
      await page.mouse.down();
      await page.mouse.move(again.x - 10, again.y - 55, { steps: 6 });
      await page.mouse.up();
      await expect(taskSheet(page, "Move “Task spec spring, renamed”").getByRole("button", { name: "Save new position" })).toBeEnabled({
        timeout: 10_000,
      });
      await taskBar(page).getByRole("button", { name: "Cancel the move" }).tap();
      const kept = taskSheet(page, "Task spec spring, renamed");
      await expect(kept.getByText(/^Moved \d+ m from where it was saved\./)).toBeVisible();
      await kept.getByRole("button", { name: "Undo move" }).tap();
      // The message the cancelled move left ("… is in its form, not saved") is put away first, as before each step here:
      // the mouse that dragged the map stays where it let go, and a message under it is held open as a hover holds it.
      await hideMessages(page);
      await taskBar(page).getByRole("button", { name: "Stop changing “Task spec spring, renamed”" }).tap();
      await expect(taskBar(page)).toHaveCount(0);

      // ── Rename: a route's name pressed on its card's Details page, one plain field and Save ──
      await hideMessages(page);
      await page.getByLabel("Search the map").fill("Task spec ridge");
      await page
        .getByRole("option", { name: /^Task spec ridge/ })
        .first()
        .tap();
      await page
        .getByRole("region", { name: /Task spec ridge/ })
        .getByRole("button", { name: "Details" })
        .tap();
      await page.getByRole("button", { name: "Rename “Task spec ridge”" }).tap();
      const routeName = page.locator(MAPS_SHEET).getByRole("textbox", { name: "Name" });
      await expect(routeName).toBeFocused();
      await routeName.fill("Task spec ridge, renamed");
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      expect(await wrong(page), "renaming a route on its Details page").toEqual([]);
      await shot(page, "rename-details", setUp);
      await page.locator(MAPS_SHEET).getByRole("button", { name: "Save" }).tap();
      await expect(page.getByRole("button", { name: "Rename “Task spec ridge, renamed”" })).toBeVisible();

      // ── Find in layers: its field in the bar with its rows under it, nearest first; the record's card in the sheet ──
      const shelters = [
        "name,latitude,longitude,layer,kind,country,provenance,publisher,license,source_url,published,accuracy",
        `Task spec rest centre,${CENTRE.lat + 0.004},${CENTRE.lon},shelters,Rest centre,GB,public-record,A made-up council,Open Government Licence v3.0,,,To the building`,
        `Task spec rest hall,${CENTRE.lat + 0.04},${CENTRE.lon},shelters,Rest centre,GB,public-record,A made-up council,Open Government Licence v3.0,,,To the building`,
      ].join("\n");
      const imported = await page.request.post("/api/reference/imports", {
        headers: { "X-Outpost-Request": "1" },
        multipart: {
          format: "features-csv",
          title: "Task spec shelters",
          options: "{}",
          file: { name: "shelters.csv", mimeType: "text/csv", buffer: Buffer.from(shelters) },
        },
      });
      expect(imported.ok(), await imported.text()).toBe(true);
      await page.goto(VIEW);
      await atRest(page);
      // From the search bar's last row, with what was typed there.
      await page.getByLabel("Search the map").fill("Task spec rest");
      await page.getByRole("option", { name: "Find in layers: “Task spec rest”" }).tap();
      const find = await expectTask(page, "Find in layers", "Find in layers");
      await expect(find.bar.getByRole("searchbox", { name: "Find in layers" })).toHaveValue("Task spec rest");
      const rows = page.getByRole("list", { name: /^Found in the layers, nearest/ });
      await expect(rows.getByRole("button")).toHaveCount(2);
      await expect(rows.getByRole("button").first()).toContainText("Task spec rest centre");
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      expect(await underTheRows(page), "finding in layers, the rows").toEqual([]);
      await shot(page, "find-layers-rows", setUp);
      await rows.getByRole("button").first().tap();
      await expect(rows).toHaveCount(0);
      const record = taskSheet(page, "Found in layers");
      await expect(record.getByRole("heading", { name: "Task spec rest centre" })).toBeVisible();
      await atRest(page);
      expect(await wrong(page), "finding in layers, the record").toEqual([]);
      await shot(page, "find-layers-card", setUp);
      await find.bar.getByRole("button", { name: "Stop finding in layers" }).tap();
      await expectBrowsing(page);
      // From the Layers sheet too.
      await findInLayers(page, "hall");
      await expect(page.getByRole("list", { name: /^Found in the layers/ }).getByRole("button")).toHaveCount(1);
      await taskBar(page).getByRole("button", { name: "Stop finding in layers" }).tap();
      await expectBrowsing(page);

      // ── Keep a map of…: Keep a map's "Where?" with its field in the bar; the other choices, then the steps, in the sheet ──
      const layersSheet = await openLayers(page);
      const offlineRow = layersSheet.getByRole("button", { name: /^Offline maps/ });
      await offlineRow.scrollIntoViewIfNeeded();
      await offlineRow.tap();
      await page.getByRole("dialog", { name: "Offline maps" }).getByRole("button", { name: "Keep a map of…" }).tap();
      const keep = await expectTask(page, /^Keep a map of/, "Keep a map of…");
      const where = keep.bar.getByRole("searchbox", { name: "Keep a map of… a country, region or town" });
      await expect(where).toBeFocused();
      for (const name of [/^Draw an area on the map/, /^The whole world/, /^Import a file/])
        await expect(keep.sheet.getByRole("button", { name })).toBeAttached();
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      expect(await wrong(page), "keeping a map, where").toEqual([]);
      await shot(page, "keep-where", setUp);
      await where.fill("France");
      const places = page.getByRole("list", { name: "Places found" });
      await expect(places.getByRole("button", { name: /^France/ })).toBeVisible();
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      expect(await underTheRows(page), "keeping a map, the places found").toEqual([]);
      await shot(page, "keep-rows", setUp);
      await places.getByRole("button", { name: /^France/ }).tap();
      await expect(keep.bar.getByRole("heading", { name: "Keep a map of France" })).toBeVisible();
      const steps = taskSheet(page, "Keep a map");
      await expect(steps.getByRole("heading", { name: "What for France?" })).toBeVisible();
      await atRest(page);
      expect(await wrong(page), "keeping a map, what for").toEqual([]);
      await shot(page, "keep-what", setUp);
      // "Another place" is the field in the bar again, not a field in the sheet.
      await steps.getByRole("button", { name: "Another place" }).tap();
      await expect(keep.bar.getByRole("searchbox", { name: "Keep a map of… a country, region or town" })).toBeVisible();
      await keep.bar.getByRole("button", { name: "Stop keeping a map" }).tap();
      await expectBrowsing(page);

      // ── Find a route (online): the name in the bar with where to look under it; who is asked, and the answers, in the sheet ──
      const routesPage = await openSheetPage(page, "Routes");
      await routesPage
        .getByRole("button", { name: /^Find a route/ })
        .first()
        .tap();
      const findRoute = await expectTask(page, "Find a route", "Find a route");
      const routeField = findRoute.bar.getByRole("searchbox", { name: "Name of the route" });
      await expect(routeField).toBeFocused();
      // It says plainly, first, that it asks the internet, and whom; nothing has been asked yet.
      await expect(findRoute.sheet.getByText(/^Search asks the internet: 127\.0\.0\.1:\d+$/)).toBeVisible();
      // Nothing leaves this device while the name is typed: no request to any host but this Outpost, and no search asked.
      const asked: string[] = [];
      const noteRequest = (request: Request) => asked.push(request.url());
      page.on("request", noteRequest);
      await routeField.pressSequentially("kestrel", { delay: 30 });
      page.off("request", noteRequest);
      expect(
        asked.filter((url) => !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)),
        "requests to other hosts",
      ).toEqual([]);
      expect(
        asked.filter((url) => url.includes("/api/maps/route-search")),
        "searches asked while typing",
      ).toEqual([]);
      await findRoute.bar.getByRole("radio", { name: "Anywhere" }).tap();
      await expect(findRoute.bar.getByRole("radio", { name: "Anywhere" })).toHaveAttribute("aria-checked", "true");
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      expect(await wrong(page), "finding a route, before Search").toEqual([]);
      await shot(page, "find-route", setUp);
      await findRoute.sheet.getByRole("button", { name: "Search", exact: true }).tap();
      const kestrel = findRoute.sheet.getByRole("button", { name: /Kestrel Ridge Path.*Walking route · local/ });
      await expect(kestrel).toBeVisible({ timeout: 15_000 });
      expect(await wrong(page), "finding a route, the answers").toEqual([]);
      await shot(page, "find-route-results", setUp);
      await kestrel.tap();
      await expect(taskBar(page).getByRole("heading", { name: "Kestrel Ridge Path" })).toBeVisible();
      await expect(taskSheet(page, "Find a route").getByRole("button", { name: /Add to my routes/ })).toBeVisible({ timeout: 15_000 });
      await atRest(page);
      expect(await wrong(page), "finding a route, one route").toEqual([]);
      await shot(page, "find-route-route", setUp);
      await taskBar(page).getByRole("button", { name: "Back to the results" }).tap();
      await taskBar(page).getByRole("button", { name: "Stop finding a route" }).tap();
      await expect(taskBar(page)).toHaveCount(0);
      await expect(
        page
          .locator(MAPS_SHEET)
          .getByRole("button", { name: /^Find a route/ })
          .first(),
      ).toBeVisible();

      expect(errors).toEqual([]);
    });
  });
}
