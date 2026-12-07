/**
 * A message standing over an open sheet, on a phone. Found on the owner's iPhone: the message that location needs
 * HTTPS stood over the Layers sheet and its ✕ did nothing. The sheet is a dialog, which takes presses away from
 * everything outside it, and the messages are outside it: a finger on the ✕ pressed the row of the sheet under it.
 */
import type { Page } from "@playwright/test";
import { expect, watchForErrors } from "./fixtures";
import { openLayers } from "./maps-phone";

/** The state of every choice in the Layers sheet: which style, which layers. */
const choices = (page: Page) =>
  page
    .getByRole("dialog", { name: "Layers" })
    .locator('[role="radio"], [role="switch"]')
    .evaluateAll((all) => all.map((each) => `${each.getAttribute("aria-label") ?? each.id}:${each.getAttribute("aria-checked")}`));

export async function hidesAMessageOverLayers(page: Page): Promise<void> {
  const errors = watchForErrors(page);
  await page.goto("/maps?lat=53.07&lon=-4.07&z=12");
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
  const dismiss = page.getByRole("button", { name: "Dismiss" });
  if (await dismiss.isVisible()) await dismiss.tap();

  // Satellite imagery with nothing downloaded says what to get, in a message, while the sheet is open.
  const layers = await openLayers(page);
  await layers.getByRole("switch", { name: "Satellite imagery" }).tap();
  const message = page.locator("[data-sonner-toast]").first();
  await expect(message).toBeVisible();
  const before = await choices(page);

  // Its ✕ is what a finger on it presses: the message goes, the sheet stays, and nothing in the sheet is changed.
  const hide = message.locator("[data-close-button]");
  // Once the message has come to rest (it slides in, and its action, Offline maps, is beside the ✕).
  let last = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await hide.boundingBox());
      const still = now === last;
      last = now;
      return still;
    })
    .toBe(true);
  const box = (await hide.boundingBox())!;
  const pressed = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x!, y!)?.closest("[data-close-button]") !== null,
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  expect(pressed, "the ✕ is what is under the finger").toBe(true);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(message).toBeHidden();
  await expect(layers).toBeVisible();
  expect(await choices(page)).toEqual(before);

  // The sheet still closes by its own Done.
  await layers.getByRole("button", { name: "Done" }).tap();
  await expect(layers).toBeHidden();
  expect(errors).toEqual([]);
}
