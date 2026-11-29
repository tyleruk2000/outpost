import fs from "node:fs";
import { accessibilityInBothThemes } from "./a11y";
import { api, expect, test, watchForErrors } from "./fixtures";
import { chooseEnd, MAPS_PANEL, openPanelPage } from "./maps-phone";
import { pdfWords } from "./pdf";
import { installChannelTrip, removeChannelTrip } from "./road-routes";

// Road routes are planned on this Outpost from road networks it holds, here built from made-up
// extracts in storage (road-routes.ts): nothing is downloaded and nothing reaches the internet.
test.describe("road routes", () => {
  test("plans a route with a via point and a ferry, shows the owner's lines, saves it and makes the route card", async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    const errors = watchForErrors(page);
    await page.goto("/");

    const places = await installChannelTrip(page);

    try {
      // Offline maps lists the routes under each country; a row opens to what they are and the day their data is from.
      await page.goto("/maps/data");
      const gb = page.locator('[data-place="country:GB"]');
      await gb.getByRole("button", { name: /^United Kingdom/ }).click();
      const roads = gb.getByRole("region", { name: "United Kingdom in detail" });
      await expect(roads).toContainText("Great Britain (test)");
      await expect(roads).toContainText(/roads from 20 Nov 2026/);
      const fr = page.locator('[data-place="country:FR"]');
      await fr.getByRole("button", { name: /^France/ }).click();
      await expect(fr).toContainText("France north (test)");
      await expect(page.getByText(/© OpenStreetMap contributors/).first()).toBeAttached();

      await page.goto("/maps?lat=49&lon=3&z=5");
      await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });

      // Directions at the head of the panel (Maps redesign, part 4): the end, the start it then asks for, and a stop added
      // where the route is. Planned as soon as the ends are known: there is no Plan route button.
      const panel = page.locator(MAPS_PANEL);
      await expect(panel.getByRole("heading", { name: "Directions", exact: true })).toBeVisible();
      await chooseEnd(page, "To", "Chamonix");
      await chooseEnd(page, "From", "Leatherhead");
      await panel.getByRole("button", { name: "Add a stop" }).click();
      await chooseEnd(page, "Stop 1", "Reims");
      await expect(page.getByRole("button", { name: "Plan route" })).toHaveCount(0);
      // The ferry, not the tunnel.
      // Over the Channel: the sea crossing is asked about, as it is for no route over land; changed, the route is
      // planned again where it is.
      await panel.getByLabel("Sea crossing").click();
      await page.getByRole("option", { name: /Dover \(UK\) - Calais \(F\)/ }).click();

      const directions = panel.getByRole("list", { name: "Directions" });
      await expect(directions.getByText("Ferry, Dover – Calais", { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(panel.getByRole("heading", { name: /\d km/ })).toBeVisible();
      for (const line of [
        "M25",
        "M20 - Folkestone",
        "A20 - Dover",
        "Ferry, Dover – Calais",
        "Via Reims",
        "A26 (E17) - Troyes",
        "N205 - Chamonix",
      ])
        await expect(directions.getByText(line, { exact: true })).toBeVisible();
      await expect(directions.getByText("Leave the N205, then local roads")).toBeVisible();
      await expect(directions.getByText("Tunnel")).toHaveCount(0);
      // A line shows that leg on the map.
      await directions.getByRole("button", { name: /A26 \(E17\) - Troyes/ }).click();
      await expect(directions.getByRole("button", { name: /A26 \(E17\) - Troyes/ })).toHaveAttribute("aria-pressed", "true");
      // And from the keyboard.
      await directions.getByRole("button", { name: /N205 - Chamonix/ }).focus();
      await page.keyboard.press("Enter");
      await expect(directions.getByRole("button", { name: /N205 - Chamonix/ })).toHaveAttribute("aria-pressed", "true");

      expect(await accessibilityInBothThemes(page, "/maps (road route)")).toEqual([]);

      // The condensed plain text: 48 characters wide at most. With the route card, under Print.
      await panel.getByRole("button", { name: "Print", exact: true }).click();
      const text = await page.getByLabel("The route as plain text").inputValue();
      expect(Math.max(...text.split("\n").map((line) => line.length))).toBeLessThanOrEqual(48);
      expect(text).toContain("Ferry, Dover - Calais");

      // Saved with one press under its own name, and listed.
      await panel.getByRole("button", { name: "Save", exact: true }).click();
      await expect(panel.getByText("Saved as “Leatherhead to Chamonix, via Reims”, with its directions.")).toBeVisible();

      // The route card, open under Print.
      const save = page.getByTestId("road-route-card").getByRole("link", { name: "Save as PDF" });
      await expect(save).toBeVisible({ timeout: 60_000 });
      const downloading = page.waitForEvent("download");
      await save.click();
      const bytes = fs.readFileSync(await (await downloading).path());
      await testInfo.attach("road-route.pdf", { body: bytes, contentType: "application/pdf" });
      const words = await pdfWords(bytes);
      for (const line of ["Leatherhead to Chamonix", "M20 - Folkestone", "Ferry, Dover", "A26 (E17) - Troyes", "N205 - Chamonix"])
        expect(words).toContain(line);
      expect(words).toContain("Start: Leatherhead");
      expect(words).toContain("Via 1: Reims");
      expect(words).toContain("Planned in advance, not live");
      expect(words).toContain("Check the signs and closures");
      expect(words).toContain("OpenStreetMap contributors");

      await openPanelPage(page, "Routes");
      await expect(
        page.getByRole("region", { name: "Saved routes" }).getByRole("button", { name: /Leatherhead to Chamonix, via Reims/ }),
      ).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await removeChannelTrip(page, places);
    }
  });

  test("names the country a route has no roads for before anything is planned, and adds exactly that one", async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    await page.goto("/");
    // Only Great Britain's roads are kept.
    const places = await installChannelTrip(page, ["GB"]);
    places.push(
      (await api<{ marker: { id: string } }>(page, "POST", "/api/maps/markers", { name: "London", lat: 51.5074, lon: -0.1278 })).marker.id,
    );
    try {
      await page.goto("/maps?lat=49&lon=3&z=5");
      await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
      const plans: string[] = [];
      page.on("request", (request) => request.url().endsWith("/api/roads/route") && plans.push(request.url()));
      await chooseEnd(page, "To", "Chamonix");
      await chooseEnd(page, "From", "London");

      // Said before anything is planned, worked out on this device, under the ends at the head of the panel.
      const panel = page.locator(MAPS_PANEL);
      await expect(panel.getByText("France has no roads yet")).toBeVisible();
      await expect(panel.getByText("This route runs through France. Great Britain is ready.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Plan route" })).toHaveCount(0);
      expect(plans).toEqual([]);
      await expect(panel.getByLabel("Sea crossing")).toBeVisible();
      await expect(page.getByText("Crossing the Channel")).toHaveCount(0);
      expect(await accessibilityInBothThemes(page, "/maps (route needs a country)")).toEqual([]);
      const shots = process.env.OUTPOST_SHOTS_DIR;
      if (shots) await page.screenshot({ path: `${shots}/p1-route-needs-france-1280.png` });

      // One press opens Map data's add flow for France and nothing else.
      const opened = page.waitForURL(/\/maps\/data\?add=1&kinds=roads&countries=FR$/, { waitUntil: "commit" });
      await page.getByRole("button", { name: "Add roads for France" }).click();
      await opened;
      await testInfo.attach("url", { body: page.url() });
      expect(errors).toEqual([]);
    } finally {
      await removeChannelTrip(page, places);
    }
  });
});

// The same at a phone's width, where Directions has its bar, picker and sheet: said before any planning.
test.describe("road routes on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("names the country a route has no roads for in the sheet, before anything is planned", async ({ page }) => {
    test.setTimeout(120_000);
    const shots = process.env.OUTPOST_SHOTS_DIR;
    await page.goto("/");
    const places = await installChannelTrip(page, ["GB"]);
    places.push(
      (await api<{ marker: { id: string } }>(page, "POST", "/api/maps/markers", { name: "London", lat: 51.5074, lon: -0.1278 })).marker.id,
    );
    const plans: string[] = [];
    page.on("request", (request) => request.url().endsWith("/api/roads/route") && plans.push(request.url()));
    try {
      await page.goto("/maps?lat=49&lon=3&z=5");
      await page.getByRole("button", { name: "Directions", exact: true }).click();
      if (shots) await page.screenshot({ path: `${shots}/p1-route-empty-390.png` });
      await page
        .getByRole("dialog", { name: "Where to?" })
        .getByRole("option", { name: /^Chamonix/ })
        .click();
      await page
        .getByRole("dialog", { name: "Where from?" })
        .getByRole("option", { name: /^London/ })
        .click();
      const sheet = page.getByRole("region", { name: "Directions" });
      await expect(sheet.getByText("France has no roads yet")).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Add roads for France" })).toBeVisible();
      if (shots) await page.screenshot({ path: `${shots}/p1-route-needs-france-390.png` });
      expect(plans).toEqual([]);
      const opened = page.waitForURL(/\/maps\/data\?add=1&kinds=roads&countries=FR$/, { waitUntil: "commit" });
      await sheet.getByRole("button", { name: "Add roads for France" }).click();
      await opened;
    } finally {
      await removeChannelTrip(page, places);
    }
  });
});
