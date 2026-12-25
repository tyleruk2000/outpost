/**
 * Directions' ways of travelling and Reachable from here, with and without the optional
 * streets service. The service is a stand-in answering with replies recorded from a real
 * Valhalla serving Great Britain (streets.ts); the road networks are the made-up channel
 * trip (road-routes.ts). Nothing is downloaded and nothing reaches the internet.
 */
import type { Page } from "@playwright/test";
import { accessibilityInBothThemes } from "./a11y";
import { api, expect, test, watchForErrors } from "./fixtures";
import { chooseEnd, MAPS_PANEL } from "./maps-phone";
import { installChannelTrip, removeChannelTrip } from "./road-routes";
import { installStreets, removeStreets } from "./streets";

/** Directions at the head of the panel, with its two ends chosen: the end, then the start it asks for. */
const openPlanner = async (page: Page, ends: { from: string; to: string }, at = "lat=51.2&lon=0.5&z=8") => {
  await page.goto(`/maps?${at}`);
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
  const panel = page.locator(MAPS_PANEL);
  await expect(panel.getByRole("heading", { name: "Directions", exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "To: not chosen. Change" }).click();
  // A route planned earlier in this tab comes back as it was left (directions/kept.ts): its own Start again starts afresh.
  if (!(await page.getByRole("dialog", { name: "Where to?" }).isVisible()))
    await panel.getByRole("button", { name: "Start again" }).click();
  await chooseEnd(page, "To", ends.to);
  await chooseEnd(page, "From", ends.from);
};

test.describe("street routes", () => {
  test("without the streets service: one way, one line saying how to add the others, and a drive's reach on main roads", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    removeStreets();
    await page.goto("/");
    const places = await installChannelTrip(page);
    try {
      await openPlanner(page, { from: "Leatherhead", to: "Reims" });
      await expect(page.getByText(/come with an optional add-on for the streets/)).toBeVisible();
      await expect(page.getByRole("link", { name: "How to turn it on" })).toBeVisible();
      await expect(page.getByRole("radiogroup", { name: "Way of travelling" })).toHaveCount(0);
      // A drive, planned with no button to press.
      await expect(page.locator(MAPS_PANEL).getByRole("heading", { name: /\d km/ })).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole("button", { name: "Plan route" })).toHaveCount(0);

      // Offline maps offers no walking and cycling, and says once, in one line, that it is not set up and how to add it.
      await page.goto("/maps/data");
      await expect(page.locator('[data-place="country:GB"]')).toBeVisible();
      await expect(page.getByRole("button", { name: /^Add walking and cycling/ })).toHaveCount(0);
      await expect(page.getByText(/Walking and cycling: not set up/)).toBeVisible();
      await expect(page.getByRole("link", { name: "How to add it" })).toHaveAttribute("href", "/help/deployment#h-street-routes");

      // Reachable from here still works for a drive, over the main roads, and says so.
      await page.goto("/maps?lat=51.296&lon=-0.33&z=10&reach=1");
      const card = page.getByTestId("reach-card");
      await expect(card.getByRole("list", { name: "Legend" })).toContainText("Within 15 min", { timeout: 20_000 });
      await expect(card.getByRole("list", { name: "Legend" })).toContainText("Within 30 min");
      await expect(card.getByText("Main roads only")).toBeVisible();
      await expect(card.getByText(/Free-flowing traffic, no stops/)).toBeVisible();
      // Walking is offered too: it works over the terrain, not the streets. Cycling says what it needs.
      await expect(card.getByRole("radiogroup", { name: "Way of travelling" }).getByRole("radio", { name: "Drive" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
    } finally {
      await removeChannelTrip(page, places);
    }
    expect(errors).toEqual([]);
  });

  test("with streets: door to door with the owner's lines and the turns at each end, a walk, 30 minutes' reach, and Map data's row", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors = watchForErrors(page);
    await page.goto("/");
    const places = await installChannelTrip(page);
    const doors: string[] = [];
    for (const place of [
      { name: "Fetcham", lat: 51.2905, lon: -0.3555 },
      { name: "Dover door", lat: 51.1265, lon: 1.3135 },
      { name: "Box Hill", lat: 51.2556, lon: -0.3106 },
    ])
      doors.push((await api<{ marker: { id: string } }>(page, "POST", "/api/maps/markers", place)).marker.id);
    try {
      // Installed with no streets yet: the row's Add opens Keep a map with Walking and cycling ticked, its cost said.
      installStreets("none");
      await page.goto("/maps/data");
      const gb = page.locator('[data-place="country:GB"]');
      await gb.getByRole("button", { name: "Add walking and cycling for United Kingdom" }).click();
      const dialog = page.getByRole("dialog", { name: "Keep a map" });
      await expect(dialog.getByRole("heading", { name: "What for United Kingdom?" })).toBeVisible();
      await expect(dialog.getByRole("checkbox", { name: /Walking and cycling/ })).toBeChecked();
      // Ticked, the build's own time is said once the size is checked, not a rough hour beside it.
      await expect(dialog.getByText(/source file: downloaded and kept first, then built on this device/).first()).toBeVisible();
      await expect(dialog.getByText("What building it takes is said once Check size has found the source file's size.")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();

      // A way that cannot be used yet says why, with the step that puts it right.
      await openPlanner(page, { from: "Fetcham", to: "Box Hill" });
      await page.getByRole("radiogroup", { name: "Way of travelling" }).getByRole("radio", { name: "Walk" }).click();
      // With the ends chosen, it names their country.
      await expect(page.getByText("Walking routes in United Kingdom need street detail, built once on this device.")).toBeVisible();
      await expect(page.getByRole("button", { name: /^Add walking and cycling/ })).toBeVisible();

      // Streets for Great Britain ready.
      installStreets("ready");
      await page.goto("/maps/data");
      await gb.getByRole("button", { name: /^United Kingdom/ }).click();
      await expect(gb.getByText(/Streets for routes: Great Britain/).first()).toBeVisible();

      await openPlanner(page, { from: "Fetcham", to: "Dover door" });
      const panel = page.locator(MAPS_PANEL);
      const ways = panel.getByRole("radiogroup", { name: "Way of travelling" });
      await ways.getByRole("radio", { name: "Door to door" }).click();
      const directions = panel.getByRole("list", { name: "Directions" });
      await expect(directions.getByTestId("door-start")).toBeVisible({ timeout: 60_000 });
      for (const line of ["M25", "M20 - Folkestone", "A20 - Dover"])
        await expect(directions.getByText(line, { exact: true })).toBeVisible();
      const start = directions.getByTestId("door-start");
      await expect(start).toContainText(/From your door to .*\d+ turns?, [\d.]+ (km|m)/);
      await expect(start.getByText("Drive north-east on Bell Lane")).toBeHidden();
      await start.getByText(/From your door to/).click();
      await expect(start.getByText("Drive north-east on Bell Lane")).toBeVisible();
      await expect(directions.getByTestId("door-end")).toContainText(/to your door/);
      expect(await accessibilityInBothThemes(page, "/maps (door to door)")).toEqual([]);
      await panel.getByRole("button", { name: "Print", exact: true }).click();
      const text = await page.getByLabel("The route as plain text").inputValue();
      expect(text).toContain("Drive north-east on Bell Lane");
      expect(text).toContain("M20 - Folkestone");
      expect(Math.max(...text.split("\n").map((line) => line.length))).toBeLessThanOrEqual(48);

      // A walk between the same points (the stand-in answers every walk with Leatherhead to Box Hill): a short list of plain
      // turns, planned again where the route is as the way is changed.
      await ways.getByRole("radio", { name: "Walk" }).click();
      await expect(panel.getByRole("button", { name: "To: Dover door. Change" })).toBeVisible();
      const walk = panel.getByRole("list", { name: "Directions" });
      await expect(walk.getByText("Take the steps").first()).toBeVisible({ timeout: 30_000 });
      await expect(walk.getByText("Turn left onto Church Street (B2450)")).toBeVisible();
      // The answer says how in its line under the totals.
      await expect(panel.getByText(/^Walking/).first()).toBeVisible();

      // Reachable from here, from the menu at a point: 30 minutes' drive, from the streets.
      await page.goto("/maps?lat=51.2965&lon=-0.3303&z=10");
      await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
      const map = (await page.locator(".outpost-map").boundingBox())!;
      await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2, { button: "right" });
      const asked = page.waitForRequest((request) => request.url().endsWith("/api/streets/reach"));
      await page.getByRole("menuitem", { name: "Reachable from here" }).click();
      const card = page.getByTestId("reach-card");
      await card.getByRole("radiogroup", { name: "Way of travelling" }).getByRole("radio", { name: "Drive" }).click();
      await card.getByRole("radiogroup", { name: "Time" }).getByRole("radio", { name: "30 min" }).click();
      expect((await asked).postDataJSON()).toMatchObject({ mode: "drive" });
      const legend = card.getByRole("list", { name: "Legend" });
      await expect(legend).toContainText("Within 15 min", { timeout: 20_000 });
      await expect(legend).toContainText("Within 30 min");
      await expect(card.getByText("Streets", { exact: true })).toBeVisible();
      await expect(card.getByText(/Free-flowing traffic, no stops/)).toBeVisible();
      expect(await accessibilityInBothThemes(page, "/maps (reachable from here)")).toEqual([]);
    } finally {
      removeStreets();
      for (const id of doors) await api(page, "DELETE", `/api/maps/markers/${id}`);
      await removeChannelTrip(page, places);
    }
    expect(errors).toEqual([]);
  });
});
