/**
 * The household book, made in the page and added to the library: the print kit's PDF
 * (laid out by pdfmake in Outpost's own typeface, loaded only when the book is made, from
 * Outpost itself), read by the server for its text, with an emergency plan in it in full
 * and a fridge sheet for it. The old address of the household binder opens the book.
 */
import fs from "node:fs";
import type { Page } from "@playwright/test";
import { api, expect, test, watchForErrors } from "./fixtures";
import { CENTRE, type InstalledTestMaps, installTestMaps, keep, PLACES, removeTestMaps, SUMMIT } from "./map-fixture";

/** Waits until the server has read a document's text, and returns it run together. */
async function readByLibrary(page: Page, documentId: string) {
  await expect
    .poll(async () => (await api(page, "GET", `/api/documents/${documentId}`)).document.extraction, { timeout: 30_000 })
    .toBe("done");
  const sections = (await api(page, "GET", `/api/documents/${documentId}/text`)).sections as Array<{ page: number; text: string }>;
  return sections
    .map((section) => section.text)
    .join("\n")
    .replace(/\s+/g, " ");
}

test.describe("the household book", () => {
  const made: { documents: string[]; plans: string[]; markers: string[]; repeaters: string[] } = {
    documents: [],
    plans: [],
    markers: [],
    repeaters: [],
  };
  let maps: InstalledTestMaps | undefined;
  test.afterAll(async ({ browser }) => {
    const page = await browser.newPage();
    await removeTestMaps(page, maps);
    for (const id of made.markers) await page.request.delete(`/api/maps/markers/${id}`, { headers: { "X-Outpost-Request": "1" } });
    for (const id of made.documents) await page.request.delete(`/api/documents/${id}`, { headers: { "X-Outpost-Request": "1" } });
    for (const id of made.plans) await page.request.delete(`/api/emergency-plans/${id}`, { headers: { "X-Outpost-Request": "1" } });
    for (const id of made.repeaters) await page.request.delete(`/api/repeaters/${id}`, { headers: { "X-Outpost-Request": "1" } });
    await page.close();
  });

  test("is made as one PDF with every plan in it, whose words the library can read", async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const errors = watchForErrors(page);
    const plan = await api(page, "POST", "/api/emergency-plans", {
      name: "Street party gone wrong",
      kind: "other",
      kindText: "Street event",
      templateId: null,
      emergencyNumber: "999",
      reviewEveryDays: 180,
      body: {
        steps: [{ id: "x1", phase: "during", text: "Walk Gran home by the back lane.", origin: null }],
        people: [],
        contacts: [],
        places: [],
        comms: { text: "", commPlanId: null, frequency: "", schedule: "" },
        days: null,
        supplies: [],
        powerPlanId: null,
        where: [],
        notes: "",
        links: [],
      },
    });
    made.plans.push(plan.plan.id);
    // Home and a meeting point on the test map, for the page of home and the meeting points.
    maps = await installTestMaps(page);
    const home = await api(page, "POST", "/api/maps/markers", { name: "Book home", lat: CENTRE.lat, lon: CENTRE.lon, icon: "home" });
    const hill = await api(page, "POST", "/api/maps/markers", { name: SUMMIT.name, lat: SUMMIT.lat, lon: SUMMIT.lon });
    made.markers.push(home.marker.id, hill.marker.id);
    // Two places to go to: one on the test map, a walk away, and one far off it, for a journey's map each.
    const bridge = await api(page, "POST", "/api/maps/markers", { name: PLACES[2]!.name, lat: PLACES[2]!.lat, lon: PLACES[2]!.lon });
    const far = await api(page, "POST", "/api/maps/markers", { name: "Hafod Bell", lat: CENTRE.lat + 0.4, lon: CENTRE.lon + 0.1 });
    made.markers.push(bridge.marker.id, far.marker.id);
    // A repeater on the hill, entered by hand: listed round home with a map of its range.
    const { repeater } = await api(page, "POST", "/api/repeaters", {
      callsign: "QZ3BKR",
      outputHz: 145_650_000,
      inputHz: 145_050_000,
      lat: SUMMIT.lat + 0.01,
      lon: SUMMIT.lon,
      place: "Book hill",
    });
    made.repeaters.push(repeater.id);
    // Its range is asked as a 2 m handheld's reach into it.
    const rangesAsked: URL[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/maps/sight-range")) rangesAsked.push(new URL(request.url()));
    });

    // The binder's old address opens the book.
    await page.goto("/prepare/binder");
    await expect(page).toHaveURL(/\/prepare\/book$/);
    await expect(page.getByRole("heading", { name: "Household book", level: 1 })).toBeVisible();

    const book = await api(page, "GET", "/api/household-book");
    await api(page, "PUT", "/api/household-book", {
      ...book.answers,
      householdName: "The Rowans",
      paper: "a4",
      notesPages: 0,
      meetingPoints: [{ id: "m1", markerId: hill.marker.id, role: "near", note: "By the cairn" }],
      destinations: [
        { id: "d1", name: "The bridge", markerId: bridge.marker.id, contactId: null, note: "" },
        { id: "d2", name: "Hafod Bell", markerId: far.marker.id, contactId: null, note: "" },
      ],
      baseAnswersAt: book.answersAt,
    });
    await page.reload();

    await page.getByRole("button", { name: "Make the book" }).click();
    const save = page.getByRole("link", { name: "Save as PDF" });
    await expect(save).toBeVisible({ timeout: 60_000 });
    // The first pages are shown as they print, drawn from the file itself.
    await expect(page.getByTestId("paper-preview").getByRole("img").first()).toBeVisible({ timeout: 30_000 });

    const downloading = page.waitForEvent("download");
    await save.click();
    const bytes = fs.readFileSync(await (await downloading).path());
    await keep(testInfo, "household-book.pdf", bytes, "application/pdf");
    const file = bytes.toString("latin1");
    expect(file.startsWith("%PDF-")).toBe(true);
    expect(file).toContain("595.28 841.89");
    // The typeface is in the file, not one a reader is asked to supply.
    expect(file).toMatch(/\/FontName \/[A-Z]{6}\+AtkinsonHyperlegibleNext/);
    // The map of home and the meeting points, drawn from the offline map on this device, is a picture in it.
    expect(file).toContain("/Subtype /Image");

    await page.getByRole("button", { name: "Add to library" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Add to library" }).click();
    const status = page.getByTestId("pdf-status");
    await expect(status).toContainText("Added to the library under “Made in Outpost” as");
    const documentId = (await status.getByRole("link").first().getAttribute("href"))!.split("/").pop()!;
    made.documents.push(documentId);
    const prose = await readByLibrary(page, documentId);
    expect(prose).toContain("The Rowans: household book");
    expect(prose).toContain("Fridge sheet");
    expect(prose).toContain("Street party gone wrong");
    expect(prose).toContain("Walk Gran home by the back lane.");
    expect(prose).toContain("Got it");
    expect(prose).toContain("Top arm: hand on bicep of bottom arm");
    // The repeater round home, in the table and on its map, with the map's caveat.
    expect(prose).toContain("QZ3BKR");
    expect(prose).toContain("Repeaters: ");
    expect(prose).toContain("A rough guide:");
    expect(prose).toContain("Output: the frequency you listen on");
    expect(prose).toContain("Likely range: how far out, typically, a handheld at head height should get into the repeater");
    // Each journey has its map, drawn from the offline map: the near one wholly on it, the far one mostly off it, and said so.
    expect(prose).toContain("Map: Book home to The bridge");
    expect(prose).toContain("The straight line from Book home to The bridge on the offline map installed on this Outpost.");
    expect(prose).toContain("Map: Book home to Hafod Bell");
    expect(prose).toMatch(/About \d+% of this map's area has no offline map installed and shows only coastlines and borders\./);
    expect(prose).not.toContain("No map under this journey");
    expect(rangesAsked.length).toBeGreaterThan(0);
    for (const url of rangesAsked) expect([url.searchParams.get("radio"), url.searchParams.get("far")]).toEqual(["vhf", "repeater"]);
    // From the map, unless chosen otherwise: nothing is sent for the surroundings, and the caption says what the reach
    // promises and where its surroundings came from.
    for (const url of rangesAsked) expect(url.searchParams.has("surroundings")).toBe(false);
    expect(prose).toContain("The reach is where a handheld should get in at about 9 places in 10.");
    expect(prose).toMatch(
      /Buildings and woods are counted where the installed map shows them|No map is held for here, so buildings and trees are not counted/,
    );

    // Surroundings, on the last step beside the repeater maps' choice: a town everywhere, in place of the map's own.
    await page.getByRole("button", { name: "Change the answers" }).click();
    await page.getByRole("button", { name: /^6\. / }).click();
    const surroundings = page.getByRole("radiogroup", { name: "Surroundings" });
    await expect(surroundings.getByRole("radio", { name: "From the map" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByText(/From the map counts houses, works and woods where the installed map shows them/)).toBeVisible();
    await surroundings.getByRole("radio", { name: "Town" }).click();
    await page.getByRole("button", { name: "Save the answers" }).click();
    await expect(page.getByRole("button", { name: "Make the book" })).toBeVisible();
    expect((await api(page, "GET", "/api/household-book")).answers.repeaterAmong).toBe("urban");
    rangesAsked.length = 0;
    await page.getByRole("button", { name: "Make the book" }).click();
    await expect(save).toBeVisible({ timeout: 60_000 });
    expect(rangesAsked.length).toBeGreaterThan(0);
    for (const url of rangesAsked) expect(url.searchParams.get("surroundings")).toBe("urban");
    await page.getByRole("button", { name: "Add to library" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Add to library" }).click();
    await expect(status).toContainText("Added to the library under “Made in Outpost” as");
    const townId = (await status.getByRole("link").first().getAttribute("href"))!.split("/").pop()!;
    made.documents.push(townId);
    const town = await readByLibrary(page, townId);
    expect(town).toContain("Worked out with a town's buildings everywhere, as chosen");
    expect(town).toContain("with the same surroundings taken everywhere, not measured");
    expect(town).not.toContain("buildings and trees take more away");
    expect(errors).toEqual([]);
  });
});
