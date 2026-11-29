/**
 * Fishing on a phone: reached from the More sheet under Games, a lake made from its number, a
 * cast made by holding Space on the button and letting go, a strike at the bite, and the fish
 * played in against the tension gauge until one is landed (casting again if one gets away). The
 * catch log keeps it in this browser through a reload, a fish's page opens from it, and Reset
 * the log empties it after asking. Nothing scrolls sideways, and the button is big enough for a
 * thumb.
 */
import type { Page } from "@playwright/test";
import { expect, test, watchForErrors } from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

const status = (page: Page) => page.getByTestId("fishing-status");

/** Casts, strikes at the bite and plays the fish as a first-timer would: true if it was landed. */
async function fishOnce(page: Page): Promise<boolean> {
  const button = page.locator("button[data-fishing-keys]");
  await button.focus();
  await page.keyboard.down(" ");
  await page.waitForTimeout(350);
  await page.keyboard.up(" ");
  await expect(status(page)).toHaveText(/It's under! Strike now\.|Nothing took the bait/, { timeout: 30_000 });
  if (!(await status(page).textContent())?.startsWith("It's under")) return false;
  await page.keyboard.down(" ");
  let holding = true;
  const meter = page.getByRole("meter", { name: "Line tension" });
  for (let tries = 0; tries < 2400; tries++) {
    if ((await meter.count()) === 0) break;
    const tension = Number((await meter.getAttribute("aria-valuenow").catch(() => "0")) ?? 0);
    if (holding && tension >= 78) {
      await page.keyboard.up(" ");
      holding = false;
    } else if (!holding && tension < 55) {
      await page.keyboard.down(" ");
      holding = true;
    }
    await page.waitForTimeout(50);
  }
  if (holding) await page.keyboard.up(" ");
  return /^Landed: /.test((await status(page).textContent()) ?? "");
}

test.describe("Fishing on a phone", () => {
  test("a fish is cast for, struck, played in and kept in the catch log", async ({ page }) => {
    test.setTimeout(240_000);
    const errors = watchForErrors(page);
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await page.goto("/");
    await page.evaluate(() => localStorage.removeItem("outpost.games.fishing"));

    // Reached from the More sheet, under Games.
    await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "More" }).tap();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Show the screens under Games" }).tap();
    await page.getByRole("dialog", { name: "More" }).locator('a[href="/games/fishing"]').first().tap();
    await expect(page.getByRole("heading", { level: 1, name: "Fishing" })).toBeVisible();
    await expect(status(page)).toBeVisible();

    // A place by its address: the same lake every time.
    await page.goto("/games/fishing?region=europe&water=fresh&kind=lake&place=42");
    await expect(page.getByText(/, a lake in Europe · place 42$/)).toBeVisible();
    await expect(page.getByText(/Hold the button and let go to cast/)).toBeVisible();
    const box = (await page.locator("button[data-fishing-keys]").boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(await overflow()).toBeLessThanOrEqual(0);

    let landed = false;
    for (let go = 0; go < 6 && !landed; go++) landed = await fishOnce(page);
    expect(landed).toBe(true);
    await expect(page.getByText(/^1 of \d+ kinds caught, 1 fish in all\.$/)).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);

    // The log is kept in this browser.
    await page.reload();
    await expect(page.getByText(/^1 of \d+ kinds caught, 1 fish in all\.$/)).toBeVisible();
    // The log of hundreds of kinds, narrowed to those caught.
    await page.getByRole("combobox", { name: "Show" }).tap();
    await page.getByRole("option", { name: "Caught", exact: true }).tap();
    const caught = page
      .getByRole("list", { name: "Catch log" })
      .getByRole("button")
      .filter({ hasText: /Caught 1/ });
    await caught.tap();
    await expect(page.getByRole("dialog").getByText(/^Your catches$/)).toBeVisible();
    await expect(page.getByRole("dialog")).toContainText("place 42");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).tap();

    await page.getByRole("button", { name: "Reset the log" }).tap();
    await page.getByRole("alertdialog", { name: "Reset the log?" }).getByRole("button", { name: "Reset the log" }).tap();
    await expect(page.getByText(/^0 of \d+ kinds caught\.$/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  for (const [width, height, size] of [
    [320, 568, "largest"],
    [390, 844, null],
  ] as const) {
    test(`keeps the picture, the gauge and the button in view together while a fish is on, at ${width} px${size ? " with the largest text" : ""}`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      const errors = watchForErrors(page);
      await page.setViewportSize({ width, height });
      await page.goto("/");
      await page.evaluate((textSize) => {
        localStorage.removeItem("outpost.games.fishing");
        if (textSize) localStorage.setItem("outpost.textSize", textSize);
        else localStorage.removeItem("outpost.textSize");
      }, size);
      await page.goto("/games/fishing?region=europe&water=fresh&kind=lake&place=42");
      const button = page.locator("button[data-fishing-keys]");
      await button.focus();
      await page.keyboard.down(" ");
      await page.waitForTimeout(350);
      await page.keyboard.up(" ");
      await expect(status(page)).toHaveText(/It's under! Strike now\./, { timeout: 30_000 });
      await page.keyboard.down(" ");
      const meter = page.getByRole("meter", { name: "Line tension" });
      await expect(meter).toBeVisible();
      // Let go at once, so the fish stays on (a slack line holds it for a few seconds) while the layout is measured.
      await page.keyboard.up(" ");
      await page.waitForTimeout(700);
      await expect(meter).toBeVisible();
      const top = (await page.locator("header").first().boundingBox())!;
      const nav = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!;
      for (const [name, locator] of [
        ["picture", page.locator("[role=img][data-fishing-keys]")],
        ["gauge", meter],
        ["button", button],
      ] as const) {
        const box = (await locator.boundingBox())!;
        expect(box.y, `${name} below the top bar`).toBeGreaterThanOrEqual(top.y + top.height - 1);
        expect(box.y + box.height, `${name} above the bottom bar`).toBeLessThanOrEqual(nav.y + 1);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: test.info().outputPath(`fight-${width}${size ? "-largest" : ""}.png`) });
      expect(errors).toEqual([]);
    });
  }
});
