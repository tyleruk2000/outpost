/** Settings holds still while it loads, at phone size in Chromium (settings-steady.iphone.spec.ts is the same in Safari). */
import { test } from "./fixtures";
import { settingsHoldsStill } from "./settings-steady";

test("on a cold load of Settings, no section moves once it is drawn", async ({ page }) => {
  await settingsHoldsStill(page);
});
