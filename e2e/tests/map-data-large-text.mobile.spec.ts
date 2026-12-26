/**
 * Offline maps on the smallest phone with the largest text: an opened place's map lines ("Detail held", "Hills and
 * heights") keep their words readable beside their buttons. At 320 px with the text at 150% the line was squeezed to a
 * word a line and "Change detail…" was drawn over it.
 */
import { api, expect, test, watchForErrors } from "./fixtures";

const filesPort = Number(process.env.OUTPOST_E2E_FILES_PORT ?? 8473);
const LUXEMBOURG: [number, number, number, number] = [5.73, 49.44, 6.53, 50.19];

test.use({ viewport: { width: 320, height: 568 } });

test("an opened place's map lines are not drawn over by their buttons at 320 px with the largest text", async ({ page, sealed }) => {
  test.setTimeout(90_000);
  const errors = watchForErrors(page);
  await page.goto("/maps/data");
  const before = (await api<{ settings: Record<string, unknown> }>(page, "GET", "/api/settings")).settings["maps.tileSource"] ?? "";
  try {
    await api(page, "PATCH", "/api/settings", { "maps.tileSource": `http://127.0.0.1:${filesPort}/maps/20261122.pmtiles` });
    const started = await api<{ downloads: Array<{ id: string }> }>(page, "POST", "/api/maps/regions", {
      name: "Luxembourg",
      regionId: "country-lu",
      bbox: LUXEMBOURG,
      maxZoom: 6,
    });
    await expect
      .poll(async () => (await api(page, "GET", `/api/downloads/${started.downloads[0]!.id}`)).download.state, { timeout: 30_000 })
      .toBe("completed");
    await page.evaluate(() => localStorage.setItem("outpost.textSize", "largest"));
    await page.goto("/maps/data");
    const row = page.locator('[data-place="country:LU"]');
    await expect(row.locator('[data-pattern="state"][data-state="ready"]')).toHaveCount(1, { timeout: 30_000 });
    await row.getByRole("button", { name: /^Luxembourg/ }).click();
    const detail = row.locator('[data-part="map-detail"]');
    await expect(detail.getByRole("button", { name: "Change detail…" })).toBeVisible();
    for (const [words, button] of [
      [/^Detail held/, "Change detail…"],
      [/^Hills and heights/, "Add hills and heights for Luxembourg"],
    ] as const) {
      const line = await detail.locator("p").filter({ hasText: words }).boundingBox();
      const pressed = await detail.getByRole("button", { name: button }).boundingBox();
      expect(line && pressed).toBeTruthy();
      // Side by side or one under the other, never one over the other.
      const apart =
        pressed!.x >= line!.x + line!.width - 1 || pressed!.y >= line!.y + line!.height - 1 || pressed!.y + pressed!.height <= line!.y + 1;
      expect(apart, `${button} is drawn over the line ${words}`).toBe(true);
      // And the line is wide enough to read, not a word a line.
      expect(line!.width).toBeGreaterThan(160);
    }
    expect(errors).toEqual([]);
    expect(sealed.external).toEqual([]);
  } finally {
    await page.evaluate(() => localStorage.setItem("outpost.textSize", "default"));
    await api(page, "PATCH", "/api/settings", { "maps.tileSource": before });
    const { collections } = await api<{ collections: Array<{ id: string; kind: string; title: string }> }>(page, "GET", "/api/collections");
    for (const collection of collections.filter((each) => each.kind === "map" && each.title === "Luxembourg"))
      await api(page, "DELETE", `/api/collections/${collection.id}?deleteFiles=true`);
  }
});
