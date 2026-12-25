/**
 * Printing the map with what is drawn over it: a radio range, repeaters, magnetic north and a grid, whose notes once ran
 * off the bottom of the paper and took the credits with them; and a route from Directions, which once could not be put
 * on paper at all. The map data are the suite's own (the two-ridges terrain, the made-up channel trip); nothing is
 * downloaded and nothing reaches the internet.
 */
import fs from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { api, expect, test, watchForErrors } from "./fixtures";
import { keep } from "./map-fixture";
import { chooseEnd, MAPS_PANEL, setLayer, takeUpTool } from "./maps-phone";
import { idle, ridgesAndRepeater } from "./repeater-range";
import { installChannelTrip, removeChannelTrip } from "./road-routes";

test.use({ viewport: { width: 1440, height: 900 } });

/** 10 mm, the page's margin, in points. */
const MARGIN = (10 / 25.4) * 72;

/** Takes up "Print or save as PDF" on A4 portrait and goes on to the page, its preview drawn. */
async function printDialog(page: Page, scale?: string): Promise<Locator> {
  await takeUpTool(page, "Print or save as PDF");
  await page.getByRole("combobox", { name: "Paper" }).click();
  await page.getByRole("option", { name: /^A4/ }).click();
  await page.getByRole("radio", { name: "Portrait" }).click();
  if (scale) {
    await page.getByRole("combobox", { name: "Scale" }).click();
    await page.getByRole("option", { name: new RegExp(scale) }).click();
  }
  await page.getByRole("button", { name: "Preview the page" }).click();
  const dialog = page.getByRole("dialog", { name: "Print or save as PDF" });
  await expect(dialog.locator("svg image").first()).toBeAttached({ timeout: 30_000 });
  await expect(dialog.getByText("Drawing the preview")).toBeHidden({ timeout: 30_000 });
  return dialog;
}

async function makeAndSave(page: Page, dialog: Locator): Promise<Buffer> {
  await dialog.getByRole("button", { name: "Make the PDF" }).click();
  const save = dialog.getByRole("link", { name: "Save as PDF" });
  await expect(save).toBeVisible({ timeout: 120_000 });
  const downloading = page.waitForEvent("download");
  await save.click();
  return fs.readFileSync(await (await downloading).path());
}

/** Each page of the file as pdf.js reads it: its size, its words in order, and where each run of text is, in points from the top-left. */
async function pdfLayout(bytes: Buffer) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const reading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true });
  const document = await reading.promise;
  const pages: Array<{
    width: number;
    height: number;
    words: string;
    runs: Array<{ text: string; x: number; top: number; bottom: number; right: number }>;
  }> = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const [, , width, height] = page.view as [number, number, number, number];
    const items = (await page.getTextContent()).items.filter((item) => "str" in item && item.str.trim() !== "") as Array<{
      str: string;
      transform: number[];
      width: number;
      height: number;
    }>;
    pages.push({
      width,
      height,
      words: items.map((item) => item.str).join(" "),
      runs: items.map((item) => {
        const size = Math.hypot(item.transform[2]!, item.transform[3]!) || item.height;
        const baseline = height - item.transform[5]!;
        return {
          text: item.str,
          x: item.transform[4]!,
          right: item.transform[4]! + item.width,
          top: baseline - size * 0.75,
          bottom: baseline + size * 0.25,
        };
      }),
    });
  }
  await reading.destroy();
  return pages;
}

/**
 * How light the top edge of the picture of the map is on average, from 0 (black) to 255 (white), drawn by the browser
 * from the file's JPEG. There the page runs past the terrain, so it is bare land: near white on light paper, near
 * black in the dark theme.
 */
async function lightness(page: Page, bytes: Buffer): Promise<number> {
  const text = bytes.toString("latin1");
  const match = /\/Subtype \/Image \/Width \d+ \/Height \d+[^>]*?\/Filter \/DCTDecode \/Length (\d+) >>\nstream\n/.exec(text)!;
  const from = match.index + match[0].length;
  const jpeg = bytes.subarray(from, from + Number(match[1])).toString("base64");
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, Math.max(1, Math.round(canvas.height * 0.004))).data;
    let sum = 0;
    for (let index = 0; index < pixels.length; index += 4) sum += (pixels[index]! + pixels[index + 1]! + pixels[index + 2]!) / 3;
    return sum / (pixels.length / 4);
  }, jpeg);
}

test.describe("printing the map with what is drawn over it", () => {
  test("a radio range, repeaters, magnetic north and a grid from a dark screen: light paper, every note and the credits inside the margin", async ({
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    const errors = watchForErrors(page);
    await page.emulateMedia({ colorScheme: "dark" });
    const { repeaterId, collectionId } = await ridgesAndRepeater(page, "e2e-print-range");
    try {
      await page.goto(`/maps?repeater=${repeaterId}&range=1`);
      await expect(page.getByRole("region", { name: "QZ3RNG: estimated range" })).toContainText(/in reach within 10 km/, {
        timeout: 30_000,
      });
      await setLayer(page, "Repeaters", true);
      await idle(page);

      const dialog = await printDialog(page, "1:100,000");
      // Repeaters are offered beside the range, both ticked as the map shows them.
      await expect(dialog.getByRole("checkbox", { name: /^Repeaters/ })).toBeChecked();
      await expect(dialog.getByRole("checkbox", { name: /^Estimated radio range/ })).toBeChecked();
      await dialog.getByRole("checkbox", { name: /^Magnetic north/ }).check();
      await dialog.getByRole("checkbox", { name: /^UTM grid lines/ }).check();
      await expect(dialog.getByText("Drawing the preview")).toBeHidden({ timeout: 30_000 });
      // The map is shortened to make room for the notes, and the dialog says so before anything is made.
      await expect(
        dialog.getByText(/To make room for the notes under it, the map is \d+ mm shorter than the box on the map/),
      ).toBeVisible();
      const preview = dialog.getByRole("img", { name: /Preview of the page/ });
      // The page itself, drawn at a size to be read: the shape of A4, not a sliver.
      const drawn = (await preview.boundingBox())!;
      expect(drawn.height).toBeGreaterThan(300);
      expect(drawn.width / drawn.height).toBeCloseTo(595.28 / 841.89, 1);
      await expect(preview).toContainText("Repeaters: the mark's shape is the band");
      await expect(preview).toContainText("© Mapterhorn, mapterhorn.com/attribution");

      const bytes = await makeAndSave(page, dialog);
      await keep(testInfo, "range-repeaters-a4-portrait-dark.pdf", bytes, "application/pdf");
      const pages = await pdfLayout(bytes);
      for (const [index, sheet] of pages.entries()) {
        expect(Math.round(sheet.width * 100) / 100).toBe(595.28);
        for (const run of sheet.runs) {
          // The figures round the map stand in the margin beside it, as on any printed map; nothing reaches its outer 6 mm.
          expect(run.top, `page ${index + 1}: ${run.text}`).toBeGreaterThanOrEqual((6 / 25.4) * 72);
          expect(run.x, `page ${index + 1}: ${run.text}`).toBeGreaterThanOrEqual((6 / 25.4) * 72 - 0.5);
          expect(run.right, `page ${index + 1}: ${run.text}`).toBeLessThanOrEqual(sheet.width - (6 / 25.4) * 72 + 0.5);
          // Nothing below the 10 mm margin at the foot of the page.
          expect(run.bottom, `page ${index + 1}: ${run.text}`).toBeLessThanOrEqual(sheet.height - MARGIN + 0.5);
        }
      }
      const first = pages[0]!.words;
      // The credits, whole, on the map's page.
      expect(first).toMatch(/© Mapterhorn, mapterhorn\.com\/attribution/);
      expect(first).toContain("Natural Earth");
      // Every note, on the map's page or the one after it.
      const all = pages.map((sheet) => sheet.words).join(" ");
      for (const words of [
        /Magnetic north \(MN\) is/,
        /Repeaters: the mark's shape is the band/,
        /The grid is UTM zone/,
        /the grey rings give the distance\./,
      ])
        expect(all).toMatch(words);
      // Paper is light, whatever the screen is set to.
      expect(await lightness(page, bytes)).toBeGreaterThan(200);
      expect(errors).toEqual([]);
    } finally {
      await page.emulateMedia({ colorScheme: null });
      await api(page, "DELETE", `/api/repeaters/${repeaterId}`);
      await api(page, "DELETE", `/api/collections/${collectionId}?deleteFiles=true`);
    }
  });

  test("a route planned in Directions and saved goes on the printed map, ticked from the start", async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const errors = watchForErrors(page);
    await page.goto("/");
    const places = await installChannelTrip(page);
    const saved: string[] = [];
    try {
      await page.goto("/maps?lat=50.6&lon=2&z=7");
      await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
      const panel = page.locator(MAPS_PANEL);
      await expect(panel.getByRole("heading", { name: "Directions", exact: true })).toBeVisible();
      await chooseEnd(page, "To", "Reims");
      await chooseEnd(page, "From", "Leatherhead");
      await expect(panel.getByRole("list", { name: "Directions" })).toBeVisible({ timeout: 60_000 });
      const saving = page.waitForResponse(
        (response) => response.request().method() === "POST" && response.url().endsWith("/api/roads/routes"),
      );
      await panel.getByRole("button", { name: "Save", exact: true }).click();
      saved.push(((await (await saving).json()) as { id: string }).id);
      await expect(panel.getByRole("button", { name: "Saved", exact: true })).toBeVisible();

      const dialog = await printDialog(page);
      const route = dialog.getByRole("checkbox", { name: /^Route from Directions/ });
      await expect(route).toBeEnabled();
      await expect(route).toBeChecked();
      // Drawn and recorded routes are another thing: nothing denies that the route from Directions exists.
      await expect(dialog.getByText("You have no routes yet.")).toHaveCount(0);
      const bytes = await makeAndSave(page, dialog);
      await keep(testInfo, "route-from-directions-a4-portrait.pdf", bytes, "application/pdf");
      expect((await pdfLayout(bytes))[0]!.words).toContain("1:");
      expect(errors).toEqual([]);
    } finally {
      for (const id of saved) await api(page, "DELETE", `/api/roads/routes/${id}`);
      await removeChannelTrip(page, places);
    }
  });
});
