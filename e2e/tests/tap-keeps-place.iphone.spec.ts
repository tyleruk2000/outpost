/**
 * The first tap on a button far down a screen used to send an iPhone to the top of the page: Safari focuses the
 * screen's own box (`<main tabIndex={-1}>`) rather than a tapped button, and the page was moved to clear that box
 * of the top bar (owner's review, 24 Nov 2026). A tap leaves the page where it is.
 *
 * The switch is pressed the moment it is drawn, while the server is still answering, with no wait for Settings to
 * settle. Settings used to draw every section at once and let each grow as its answer came, some 2,400 px in all
 * above this switch in a full run: the switch was carried away from under the finger, or the window was moved to
 * keep up with it, and either read here as the page jumping. Now a section is drawn once those above it have filled
 * in (settings-steady.ts), so a switch that can be seen stays where it is; were that undone, this test would fail too.
 */
import { expect, test } from "./fixtures";
import { slowAnswers } from "./settings-steady";

test("a tap on a switch far down Settings leaves the page where it is", async ({ page }) => {
  await slowAnswers(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const main = page.getByRole("main");
  // In "Reading documents", below every section that asks the server for its own state.
  const far = main.getByRole("switch", { name: "Read text from scans automatically", exact: true });
  await expect(far).toBeVisible({ timeout: 20_000 });
  await far.scrollIntoViewIfNeeded();
  const place = () => far.evaluate((element) => ({ window: window.scrollY, top: element.getBoundingClientRect().top }));
  const before = await place();
  expect(before.window).toBeGreaterThan(400);
  const was = await far.getAttribute("aria-checked");
  await far.tap();
  // Saved (the switch has turned and is pressable again), the whole screen filled in, and drawn after it: any jump
  // would have happened by now.
  await expect(far).not.toHaveAttribute("aria-checked", was ?? "");
  await expect(far).toBeEnabled();
  await expect(main.locator("section#about")).toBeVisible();
  await expect(main.locator(".skeleton")).toHaveCount(0);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const after = await place();
  // Neither the window nor the switch in it has moved.
  expect(Math.abs(after.window - before.window)).toBeLessThan(80);
  expect(Math.abs(after.top - before.top)).toBeLessThan(80);
  // Put it back as it was.
  await far.tap();
  await expect(far).toHaveAttribute("aria-checked", was ?? "");
});
