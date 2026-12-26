/**
 * Fishing on a phone: reached from the More sheet under Games, a lake made from its number, a
 * cast made by holding Space on the button and letting go, a strike at the bite, and the fish
 * played in against the tension gauge until one is landed (casting again if one gets away). The
 * catch log keeps it in this browser through a reload, a fish's page opens from it, and Reset
 * empties it after asking. Nothing scrolls sideways, and the button is big enough for a thumb.
 * A visit starts by choosing a pace; a Patient wait survives a reload and comes back to a fish
 * still on, or to a bait gone; three rods fit at 320 px with the largest text.
 */
import type { Page } from "@playwright/test";
import { expect, test, watchForErrors } from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

const status = (page: Page) => page.getByTestId("fishing-status");
const KEYS = ["outpost.games.fishing", "outpost.games.fishing-visits", "outpost.games.fishing-session", "outpost.games.fishing-prefs"];

/** Moves the visit in progress back in time by `ms`, as if that long had passed with the page closed. */
async function timePasses(page: Page, ms: number) {
  // The page closed first: it keeps the visit as it is as it goes.
  await page.goto("/");
  await page.evaluate((by) => {
    const key = "outpost.games.fishing-session";
    const kept = JSON.parse(localStorage.getItem(key)!);
    kept.savedAt -= by;
    kept.startedAt -= by;
    localStorage.setItem(key, JSON.stringify(kept));
  }, ms);
}
const biteIn = (page: Page) =>
  page.evaluate(() => {
    const round = JSON.parse(localStorage.getItem("outpost.games.fishing-session")!).rods[0].round;
    return round.biteAt - round.clock;
  });

/**
 * Waits, in the page, for the tension gauge to pass a mark: at or over `mark` when `rising`, under
 * it when not. "gone" when the gauge has left the screen (the fish landed or lost). The page reads
 * its own gauge at every frame, so how long the answer takes to come back does not decide what
 * was seen: a loop that asked from here every 50 ms fell behind the fish on a busy machine and
 * lost it time after time (outpost-65cs).
 */
async function gauge(page: Page, rising: boolean, mark: number): Promise<"passed" | "gone"> {
  const seen = await page.waitForFunction(
    ([up, at]) => {
      const meter = document.querySelector('[role="meter"][aria-label="Line tension"]');
      if (!meter) return "gone";
      const tension = Number(meter.getAttribute("aria-valuenow") ?? 0);
      return (up ? tension >= at : tension < at) ? "passed" : false;
    },
    [rising, mark] as const,
    { timeout: 120_000 },
  );
  return (await seen.jsonValue()) as "passed" | "gone";
}

/** Casts, strikes at the bite and plays the fish as a first-timer would: true if it was landed. */
async function fishOnce(page: Page): Promise<boolean> {
  const button = page.locator("button[data-fishing-keys]");
  await button.focus();
  await page.keyboard.down(" ");
  // Kept: the sleep is the input itself: the cast is a press held this long.
  await page.waitForTimeout(350);
  await page.keyboard.up(" ");
  await expect(status(page)).toHaveText(/It's under! Strike now\.|Nothing took the bait/, { timeout: 30_000 });
  if (!(await status(page).textContent())?.startsWith("It's under")) return false;
  await page.keyboard.down(" ");
  // Held until the line is nearly too tight, let go until it has eased, and so on until the gauge goes.
  let holding = true;
  while ((await gauge(page, holding, holding ? 78 : 55)) === "passed") {
    if (holding) await page.keyboard.up(" ");
    else await page.keyboard.down(" ");
    holding = !holding;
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
    await page.evaluate((keys) => {
      for (const key of keys) localStorage.removeItem(key);
    }, KEYS);

    // Reached from the More sheet, under Games.
    await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "More" }).tap();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Show the screens under Games" }).tap();
    await page.getByRole("dialog", { name: "More" }).locator('a[href="/games/fishing"]').first().tap();
    await expect(page.getByRole("heading", { level: 1, name: "Fishing" })).toBeVisible();
    await expect(status(page)).toBeVisible();

    // A place by its address: the same lake every time.
    await page.goto("/games/fishing?region=europe&water=fresh&kind=lake&place=42");
    await expect(page.getByText(/, a lake in Europe · place 42$/)).toBeVisible();
    // Arriving asks one thing; the first choice is one press away.
    await expect(status(page)).toHaveText(/^How long have you got\?/);
    for (const pace of ["quick", "unhurried", "patient"]) {
      const box = (await page.getByTestId(`fishing-pace-${pace}`).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    await page.getByTestId("fishing-pace-quick").tap();
    await expect(page.getByText(/, a lake in Europe · place 42 · Quick$/)).toBeVisible();
    await expect(page.getByText(/Hold the button and let go to cast/)).toBeVisible();
    const box = (await page.locator("button[data-fishing-keys]").boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(await overflow()).toBeLessThanOrEqual(0);

    let landed = false;
    for (let go = 0; go < 6 && !landed; go++) landed = await fishOnce(page);
    expect(landed).toBe(true);
    await expect(page.getByText(/^1 of \d+ kinds caught, 1 fish in all\.$/)).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);

    // The visit has the fish.
    await expect(page.getByRole("list", { name: "Past visits" }).getByRole("listitem").first()).toContainText(/Quick · .* · now/);
    await expect(page.getByRole("list", { name: "Past visits" }).getByRole("listitem").first()).toContainText("1 fish: ");

    // The log is kept in this browser, and the visit goes on after a reload.
    await page.reload();
    await expect(page.getByText(/^1 of \d+ kinds caught, 1 fish in all\.$/)).toBeVisible();
    await expect(page.getByText(/ · place 42 · Quick$/)).toBeVisible();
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

    await page.getByRole("button", { name: "Reset…" }).first().tap();
    await page.getByRole("alertdialog", { name: "Reset what is kept?" }).getByRole("button", { name: "Reset" }).tap();
    await expect(page.getByText(/^0 of \d+ kinds caught\.$/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("a patient wait survives a reload: a fish still on, or the bait gone, said kindly", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    await page.goto("/");
    await page.evaluate((keys) => {
      for (const key of keys) localStorage.removeItem(key);
    }, KEYS);
    await page.goto("/games/fishing?region=europe&water=fresh&kind=lake&place=42");
    await page.getByTestId("fishing-pace-patient").tap();
    await expect(page.getByText(/ · place 42 · Patient$/)).toBeVisible();
    const button = page.locator("button[data-fishing-keys]");
    await button.focus();
    await page.keyboard.down(" ");
    // Kept: the sleep is the input itself: the cast is a press held this long.
    await page.waitForTimeout(350);
    await page.keyboard.up(" ");
    await expect(status(page)).toHaveText(/you can leave it and come back\.$/);
    // A minute after the bite, with the page closed.
    await timePasses(page, (await biteIn(page)) + 60_000);
    await page.goto("/games/fishing?region=europe&water=fresh&kind=lake&place=42");
    await expect(page.getByText("While you were away", { exact: true })).toBeVisible();
    await expect(status(page)).toHaveText("The float has gone under: a fish is on. Strike when you are ready.");
    await button.focus();
    await page.keyboard.down(" ");
    await expect(page.getByRole("meter", { name: "Line tension" })).toBeVisible();
    await page.keyboard.up(" ");
    // Let it go, cast again, and come back an hour after the next bite: it has gone with the bait.
    await expect(status(page)).toHaveText(/shook free|went slack|Landed|broke|ran off/, { timeout: 60_000 });
    await page.keyboard.down(" ");
    // Kept: the sleep is the input itself: the cast is a press held this long.
    await page.waitForTimeout(350);
    await page.keyboard.up(" ");
    await expect(status(page)).toHaveText(/you can leave it and come back\.$/);
    await timePasses(page, (await biteIn(page)) + 60 * 60_000);
    await page.goto("/games/fishing?region=europe&water=fresh&kind=lake&place=42");
    await expect(status(page)).toHaveText(/went off with it\. No matter: bait up and cast again\./);
    // Pack up: the visit is in Past visits, and the question is asked again, Patient first.
    await page.getByRole("button", { name: "Pack up" }).tap();
    await expect(page.getByRole("list", { name: "Past visits" }).getByRole("listitem").first()).toContainText(/Patient · /);
    await expect(page.getByTestId("fishing-pace-patient")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("three rods fit at 320 px with the largest text, each named with its state", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("/");
    await page.evaluate((keys) => {
      for (const key of keys) localStorage.removeItem(key);
      localStorage.setItem("outpost.textSize", "largest");
    }, KEYS);
    await page.goto("/games/fishing?region=europe&water=fresh&kind=lake&place=42");
    await page.getByTestId("fishing-pace-unhurried").tap();
    const button = page.locator("button[data-fishing-keys]");
    for (let rod = 0; rod < 3; rod++) {
      if (rod > 0) await page.getByRole("button", { name: "Add a rod" }).tap();
      await button.focus();
      await page.keyboard.down(" ");
      // Kept: the sleep is the input itself: the cast is a press held this long.
      await page.waitForTimeout(350);
      await page.keyboard.up(" ");
      await expect(status(page)).toHaveText(/Wait for it to go under/);
    }
    const rods = page.getByRole("group", { name: "Rods" }).getByRole("button");
    await expect(rods).toHaveCount(3);
    for (let rod = 0; rod < 3; rod++) {
      const box = (await rods.nth(rod).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
      await expect(rods.nth(rod)).toHaveAccessibleName(new RegExp(`^Rod ${rod + 1}, float fishing: waiting`));
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    // Come back to a fish on, strike it, and play it: the rods, the gauge and the button are all in view, between the bars.
    await timePasses(page, (await biteIn(page)) + 30_000);
    await page.goto("/games/fishing?region=europe&water=fresh&kind=lake&place=42");
    await expect(status(page)).toHaveText(/a fish is on\. Strike when you are ready\./);
    await button.focus();
    await page.keyboard.down(" ");
    const meter = page.getByRole("meter", { name: "Line tension" });
    await expect(meter).toBeVisible();
    await page.keyboard.up(" ");
    // Kept: what is asserted is that nothing happens in this time, and nothing happening has no state to wait for: the fish stays on a slack line.
    await page.waitForTimeout(700);
    await expect(meter).toBeVisible();
    const top = (await page.locator("header").first().boundingBox())!;
    const nav = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!;
    for (const [name, locator] of [
      ["rods", page.getByRole("group", { name: "Rods" })],
      ["gauge", meter],
      ["button", button],
    ] as const) {
      const box = (await locator.boundingBox())!;
      expect(box.y, `${name} below the top bar`).toBeGreaterThanOrEqual(top.y + top.height - 1);
      expect(box.y + box.height, `${name} above the bottom bar`).toBeLessThanOrEqual(nav.y + 1);
    }
    await page.screenshot({ path: test.info().outputPath("three-rods-fight-320-largest.png") });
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
      await page.evaluate(
        ([textSize, keys]) => {
          for (const key of keys as string[]) localStorage.removeItem(key);
          if (textSize) localStorage.setItem("outpost.textSize", textSize as string);
          else localStorage.removeItem("outpost.textSize");
        },
        [size, KEYS] as const,
      );
      await page.goto("/games/fishing?region=europe&water=fresh&kind=lake&place=42");
      await page.getByTestId("fishing-pace-quick").tap();
      const button = page.locator("button[data-fishing-keys]");
      await button.focus();
      await page.keyboard.down(" ");
      // Kept: the sleep is the input itself: the cast is a press held this long.
      await page.waitForTimeout(350);
      await page.keyboard.up(" ");
      await expect(status(page)).toHaveText(/It's under! Strike now\./, { timeout: 30_000 });
      await page.keyboard.down(" ");
      const meter = page.getByRole("meter", { name: "Line tension" });
      await expect(meter).toBeVisible();
      // Let go at once, so the fish stays on (a slack line holds it for a few seconds) while the layout is measured.
      await page.keyboard.up(" ");
      // Kept: what is asserted is that nothing happens in this time, and nothing happening has no state to wait for: the fish stays on a slack line.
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
