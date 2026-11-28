/**
 * Messages on Maps on a phone stand above the map's readout and credits, not over them: the
 * coordinates copied from the readout are said in a message that leaves the readout in sight.
 *
 * Pictures are attached to the report, and kept in OUTPOST_E2E_SHOTS when it names a folder.
 */
import { expect, test } from "./fixtures";

for (const size of [
  { width: 320, height: 568 },
  { width: 390, height: 664 },
]) {
  test.describe(`Maps' messages at ${size.width} by ${size.height}`, () => {
    test.use({ viewport: size, permissions: ["clipboard-read", "clipboard-write"] });

    test("a message stands above the readout and the credits", async ({ page }, info) => {
      await page.goto("/maps?lat=54.45&lon=-3.2&z=9");
      await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
      const copy = page.getByRole("button", { name: /^Copy these coordinates/ });
      await copy.tap();
      const message = page.locator("[data-sonner-toast]").filter({ hasText: /^Copied / });
      await expect(message).toBeVisible();
      // Once it has come up (sonner slides it in).
      await page.waitForTimeout(500);
      const shot = await page.screenshot();
      await info.attach(`toast-${size.width}`, { body: shot, contentType: "image/png" });
      const folder = process.env.OUTPOST_E2E_SHOTS;
      if (folder) await page.screenshot({ path: `${folder}/${info.project.name}-toast-${size.width}.png` });
      const toast = (await message.boundingBox())!;
      const readout = (await page.locator(".outpost-readout-coords").boundingBox())!;
      expect(toast.y + toast.height, "the message ends above the readout").toBeLessThanOrEqual(readout.y);
      expect(toast.y, "and is on the screen").toBeGreaterThanOrEqual(0);
    });
  });
}
