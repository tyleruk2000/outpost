/** Settings holds still while it loads, in Safari on an iPhone, which does not keep a reader's place for them. */
import { test } from "./fixtures";
import { settingsHoldsStill } from "./settings-steady";

test("on a cold load of Settings, no section moves once it is drawn", async ({ page }) => {
  await settingsHoldsStill(page);
});
