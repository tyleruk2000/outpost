/**
 * Plan a walk with a via point, save it, open it again from Saved routes and download it as
 * GPX: on a desktop with Directions at the head of the panel (clicks), and on an iPhone with
 * Directions' bar, picker and sheet (taps). The walk is answered by the streets stand-in (streets.ts); the
 * file is read back and checked.
 */
import fs from "node:fs";
import type { Page } from "@playwright/test";
import { api, expect } from "./fixtures";
import { chooseEnd, MAPS_PANEL, MAPS_SHEET, openPanelPage, openSheetPage } from "./maps-phone";
import { useAsHome } from "./road-routes";
import { installStreets, removeStreets } from "./streets";

// Each project its own names, so desktop and iPhone can run side by side on the one server.
const placesFor = (tag: string) => [
  { name: `Leatherhead station ${tag}`, lat: 51.2965, lon: -0.3303 },
  { name: `Mickleham church ${tag}`, lat: 51.268, lon: -0.322 },
  { name: `Box Hill top ${tag}`, lat: 51.2556, lon: -0.3106 },
];

export async function planSaveReopenAndDownload(page: Page, touch: boolean): Promise<void> {
  const press = async (locator: ReturnType<Page["locator"]>) => {
    await locator.scrollIntoViewIfNeeded();
    await (touch ? locator.tap() : locator.click());
  };
  await page.goto("/");
  installStreets("ready");
  const ids: string[] = [];
  const tag = touch ? "T" : "D";
  const [from, via, to] = placesFor(tag).map((p) => p.name) as [string, string, string];
  for (const place of placesFor(tag)) ids.push((await api<{ marker: { id: string } }>(page, "POST", "/api/maps/markers", place)).marker.id);
  let savedId: string | null = null;
  // On a phone Directions starts from the household's home: the station here.
  const restoreHome = touch ? await useAsHome(page, ids[0]!) : null;
  try {
    await page.goto("/maps?lat=51.28&lon=-0.32&z=12&tab=routes");
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
    if (touch) {
      savedId = await planAndSaveOnPhone(page, { from, via, to });
    } else {
      // Directions at the head of the panel: To, then the start it asks for, Walk, and a stop added where the route is.
      const panel = page.locator(MAPS_PANEL);
      await chooseEnd(page, "To", to);
      await chooseEnd(page, "From", from);
      await press(panel.getByRole("radiogroup", { name: "Way of travelling" }).getByRole("radio", { name: "Walk" }));
      const asked = page.waitForRequest(
        (request) => request.url().endsWith("/api/streets/route") && (request.postDataJSON() as { points: unknown[] }).points.length === 3,
      );
      await press(panel.getByRole("button", { name: "Add a stop" }));
      await chooseEnd(page, "Stop 1", via);
      // No Plan route button: planned as soon as every point is known.
      expect((await asked).postDataJSON()).toMatchObject({ mode: "walk" });
      await expect(panel.getByRole("heading", { name: /\d (km|m)\b/ })).toBeVisible({ timeout: 30_000 });
      // The turns are listed under the answer, one per line.
      await expect(panel.getByRole("list", { name: "Directions" }).getByText("Turn left onto Church Street (B2450)")).toBeAttached();

      // Saved with one press under its own name; renamed on its page below.
      const saving = page.waitForResponse(
        (response) => response.url().endsWith("/api/roads/routes") && response.request().method() === "POST",
      );
      await press(panel.getByRole("button", { name: "Save", exact: true }));
      savedId = ((await (await saving).json()) as { id: string }).id;
      // A walk with a stop keeps it in its name, as a drive does (outpost-lgr9).
      await expect(panel.getByText(`Saved as “${from} to ${to}, via ${via}”, with its directions.`)).toBeVisible();
      await press(panel.getByRole("button", { name: "End directions" }));
    }
    // Opened again from Saved routes: as planned, nothing asked of the streets.
    const saveName = `${from} to ${to}, via ${via}`;
    // They are on the Routes page, under its list: of the sheet on a phone, of the panel on a wide screen.
    if (touch) await openSheetPage(page, "Routes");
    else await openPanelPage(page, "Routes");
    const list = page.getByRole("region", { name: "Saved routes" });
    const row = list.getByRole("button", { name: new RegExp(saveName) });
    await expect(row).toContainText("Walk");
    let replanned = false;
    page.on("request", (request) => {
      if (request.url().endsWith("/api/streets/route")) replanned = true;
    });
    await press(row);
    // On a phone the saved route has its card first; Details on it is the saved route's page.
    if (touch) await press(page.getByRole("region", { name: new RegExp(saveName) }).getByRole("button", { name: "Details" }));
    await expect(page.getByRole("heading", { name: saveName })).toBeVisible();
    await expect(page.getByText(/Kept as it was planned/)).toBeVisible();
    await expect(page.getByRole("list", { name: "Directions" }).getByText("Take the steps").first()).toBeAttached();

    // Kept for a person to look at, where the run was asked to (OUTPOST_E2E_SHOTS=folder).
    const shots = process.env.OUTPOST_E2E_SHOTS;
    if (shots) await page.screenshot({ path: `${shots}/route-gpx-saved-${tag}.png` });

    // Save GPX: a GPX 1.1 file with the track, the three points and every turn.
    const downloading = page.waitForEvent("download");
    await press(page.getByRole("button", { name: "Save GPX" }));
    const download = await downloading;
    // The file is named after the route, with what a file name cannot hold (the comma before "via") left out (gpx.ts).
    expect(download.suggestedFilename()).toBe(`${from} to ${to} via ${via}.gpx`);
    const gpx = fs.readFileSync((await download.path())!, "utf8");
    expect(gpx).toContain(
      '<gpx version="1.1" creator="Outpost" xmlns="http://www.topografix.com/GPX/1/1" xmlns:outpost="urn:outpost:map:1">',
    );
    // Its turns are marked as the directions, so that reading it back gives the track alone as the route's line.
    expect(gpx).toContain("<extensions><outpost:directions/></extensions>");
    expect(gpx).toContain(`<name>Start: ${from}</name>`);
    expect(gpx).toContain(`<name>Via 1: ${via}</name>`);
    expect(gpx).toContain(`<name>End: ${to}</name>`);
    expect(gpx).toContain("<name>Turn left onto Church Street (B2450)</name>");
    expect(gpx).toMatch(/<metadata>[\s\S]*routed by Valhalla[\s\S]*<\/metadata>/);
    expect((gpx.match(/<trkpt /g) ?? []).length).toBeGreaterThan(10);
    expect(replanned).toBe(false);
    // Read back by Outpost, it is one line, the walk's own: its turns are not drawn as a second line beside it.
    const preview = await page.request.post("/api/maps/files/preview", {
      headers: { "X-Outpost-Request": "1" },
      multipart: { file: { name: download.suggestedFilename(), mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) } },
    });
    expect(await preview.json()).toMatchObject({ format: "gpx", lines: 1, points: 3 });

    // Renamed, then deleted, from the saved route itself. On a phone its name at the head of the page is pressed to
    // rename it, and the field it becomes is saved (maps-redesign.md, part 3); a wide screen has the field lower down.
    if (touch) await press(page.getByRole("button", { name: `Rename “${saveName}”` }));
    const rename = page.getByLabel("Name", { exact: true });
    await rename.fill(`Box Hill walk ${tag}`);
    if (touch) await press(rename.locator("xpath=ancestor::form[1]").getByRole("button", { name: "Save", exact: true }));
    else await press(page.getByRole("button", { name: "Rename" }));
    await expect(page.getByText(`Renamed it “Box Hill walk ${tag}”.`)).toBeVisible();
    await press(page.getByRole("button", { name: "Delete" }));
    await press(page.getByRole("alertdialog").getByRole("button", { name: "Delete route" }));
    // Back where it was opened from: the list of routes.
    await expect(
      page.getByRole("region", { name: "Saved routes" }).getByRole("button", { name: new RegExp(`Box Hill walk ${tag}`) }),
    ).toHaveCount(0);
    savedId = null;
  } finally {
    await restoreHome?.();
    if (savedId) await api(page, "DELETE", `/api/roads/routes/${savedId}`);
    for (const id of ids) await api(page, "DELETE", `/api/maps/markers/${id}`);
    removeStreets();
  }
}

/**
 * On a phone: Directions, the end from the list, the start it asks for, Walk in the bar, a stop from the options; the
 * walk is planned with no button to press, and saved with one press under its own name. Answers the saved route's id,
 * with Directions ended and the Routes tab open.
 */
async function planAndSaveOnPhone(page: Page, ends: { from: string; via: string; to: string }): Promise<string> {
  await page.locator(MAPS_SHEET).getByRole("button", { name: "Directions", exact: true }).first().tap();
  await page
    .getByRole("dialog", { name: "Where to?" })
    .getByRole("option", { name: new RegExp(`^${ends.to}`) })
    .tap();
  // From is the household's home: the station.
  await expect(page.getByRole("button", { name: `From: ${ends.from}. Change` })).toBeVisible();
  const asked = page.waitForRequest((request) => request.url().endsWith("/api/streets/route"));
  await page.getByRole("radiogroup", { name: "Way of travelling" }).getByRole("radio", { name: "Walk" }).tap();
  expect((await asked).postDataJSON()).toMatchObject({ mode: "walk" });
  const sheet = page.getByRole("region", { name: "Directions" });
  await sheet.getByRole("button", { name: "Options" }).tap();
  await sheet.getByRole("button", { name: "Add a stop" }).tap();
  await page
    .getByRole("dialog", { name: "Stop 1: where?" })
    .getByRole("option", { name: new RegExp(`^${ends.via}`) })
    .tap();
  await page.getByRole("button", { name: "Done" }).tap();
  await expect(page.getByRole("button", { name: `Via ${ends.via}` })).toBeVisible();
  await expect(sheet.getByRole("heading", { name: /\d+(\.\d)? km/ })).toBeVisible({ timeout: 30_000 });
  // The turns are listed, one per line.
  await sheet.getByRole("button", { name: "Steps" }).tap();
  await expect(sheet.getByRole("list", { name: "Directions" }).getByText("Turn left onto Church Street (B2450)")).toBeAttached();
  await sheet.getByRole("button", { name: "Map" }).tap();
  const saving = page.waitForResponse((response) => response.url().endsWith("/api/roads/routes") && response.request().method() === "POST");
  await sheet.getByRole("button", { name: "Save" }).tap();
  const id = ((await (await saving).json()) as { id: string }).id;
  await expect(sheet.getByText(`Saved as “${ends.from} to ${ends.to}, via ${ends.via}”, with its directions.`)).toBeVisible();
  await page.getByRole("button", { name: "End directions" }).tap();
  return id;
}
