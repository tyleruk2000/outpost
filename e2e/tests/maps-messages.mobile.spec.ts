import { test } from "./fixtures";
import { hidesAMessageOverLayers } from "./maps-messages";

test("a message over the Layers sheet is hidden by its own ✕, which presses nothing under it", async ({ page }) => {
  await hidesAMessageOverLayers(page);
});
