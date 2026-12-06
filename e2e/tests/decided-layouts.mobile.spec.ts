/**
 * Layouts the owner decided on 6 December 2026, held at a phone's width: what a row of names, a contents list or a
 * grid of hours becomes on a phone, and that the wider screen keeps what it had.
 */
import type { Page } from "@playwright/test";
import { expect, test, watchForErrors } from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("Weather and hazards on a phone", () => {
  test("is one View picker naming the open tab, which a deep link opens; a wide screen keeps the row of tabs", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/prepare/weather?view=climate");
    const picker = page.getByRole("combobox", { name: "View" });
    await expect(picker).toBeVisible();
    await expect(picker).toHaveText("Climate");
    await expect(page.getByRole("tablist", { name: "Weather and hazards" })).toBeHidden();
    expect((await picker.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    // Its rows are the tabs, and choosing one opens it and gives it an address.
    await picker.tap();
    await page.getByRole("option", { name: "Barometer" }).tap();
    await expect(picker).toHaveText("Barometer");
    await expect(page).toHaveURL(/view=barometer/);
    await expect(page.getByRole("tabpanel")).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByRole("tablist", { name: "Weather and hazards" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Barometer" })).toHaveAttribute("aria-selected", "true");
    await expect(picker).toBeHidden();
    expect(errors).toEqual([]);
  });
});

test.describe("Settings on a phone", () => {
  test("is one 'Go to section' picker that moves to the section and focuses its heading; a wide screen keeps the list", async ({
    page,
  }) => {
    const errors = watchForErrors(page);
    await page.goto("/settings");
    const picker = page.getByRole("combobox", { name: "Go to section" });
    await expect(picker).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Sections of Settings" })).toBeHidden();
    // The first section starts within the first screen, not under a list of links half a screen tall.
    const appearance = page.getByRole("heading", { level: 2, name: "Appearance" });
    expect((await appearance.boundingBox())?.y ?? 9999).toBeLessThan(844 - 100);
    await picker.tap();
    await page.getByRole("option", { name: "Updates" }).tap();
    const heading = page.getByRole("heading", { level: 2, name: "Updates" });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await expect(page).toHaveURL(/#updates$/);
    await expect(picker).toHaveText("Choose a section");
    expect(await overflow(page)).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByRole("navigation", { name: "Sections of Settings" })).toBeVisible();
    await expect(picker).toBeHidden();
    expect(errors).toEqual([]);
  });
});

test.describe("Radio's charts on a phone", () => {
  test("Morse's prosigns are a list, a row each, with nothing to scroll sideways, at 100% and at 200% text", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/radio/morse?tab=reference");
    const list = page.getByRole("list", { name: "Prosigns" });
    await expect(list).toBeVisible();
    await expect(page.getByRole("region", { name: "Table of prosigns" })).toBeHidden();
    const listBox = (await list.boundingBox())!;
    expect(listBox.x + listBox.width).toBeLessThanOrEqual(390);
    expect(await overflow(page)).toBeLessThanOrEqual(1);
    await page.evaluate(() => document.documentElement.style.setProperty("font-size", "32px", "important"));
    await expect(list.getByRole("listitem").first()).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(1);
    for (const scroller of await page.locator("main [tabindex='0']").all()) {
      // No box of the chart scrolls sideways on its own either.
      const sideways = await scroller.evaluate((element) => element.scrollWidth - element.clientWidth);
      if (await scroller.isVisible()) expect(sideways).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByRole("region", { name: "Table of prosigns" })).toBeVisible();
    await expect(list).toBeHidden();
    expect(errors).toEqual([]);
  });
});

test.describe("Explore on a phone with no home set", () => {
  test("says so in one line with a link to set one, and the first collection is on the first screen", async ({ page }) => {
    await page.goto("/explore");
    await expect(page.getByRole("heading", { level: 1, name: "Explore" })).toBeVisible();
    const line = page.getByTestId("suggested-no-home");
    await expect(line.or(page.getByRole("heading", { name: /^Suggested for / }))).toBeVisible();
    // Another test on this server may have set a home; then there is no line to measure.
    test.skip(!(await line.isVisible()), "a home is set on this server");
    await expect(line.getByRole("link", { name: "Set a home" })).toBeVisible();
    const lineHeight = await line.evaluate((element) => Number.parseFloat(getComputedStyle(element).lineHeight));
    expect((await line.boundingBox())!.height).toBeLessThanOrEqual(lineHeight * 2 + 1);
    const first = page.getByRole("heading", { level: 2, name: "Wikipedia and encyclopedias" });
    await expect(first).toBeVisible();
    expect((await first.boundingBox())!.y).toBeLessThan(844);
  });
});

test.describe("Solitaire's draw three on a phone", () => {
  for (const width of [390, 320]) {
    test(`shows the rank and a suit mark of each card under the top of the waste at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/games/solitaire");
      await page.getByRole("radio", { name: "Draw three" }).tap();
      await page.locator("[data-stock]").tap();
      const under = page.locator("[data-drop='waste'] span[data-card]");
      await expect(under).toHaveCount(2);
      const cards = await page.locator("[data-drop='waste'] [data-card]").evaluateAll((elements) =>
        elements.map((element) => {
          const box = element.getBoundingClientRect();
          const corner = element.querySelector("[data-strip-corner]");
          const mark = corner?.querySelector("svg")?.getBoundingClientRect();
          return {
            left: box.left,
            mark: mark ? { left: mark.left, right: mark.right, width: mark.width } : null,
            rank: corner?.textContent,
          };
        }),
      );
      for (let index = 0; index < 2; index += 1) {
        const card = cards[index]!;
        expect(card.rank, `card ${index}`).toBeTruthy();
        expect(card.mark?.width ?? 0, `card ${index}`).toBeGreaterThanOrEqual(8);
        // The suit mark lies in the strip the next card leaves uncovered.
        expect(card.mark!.right, `card ${index}`).toBeLessThanOrEqual(cards[index + 1]!.left + 0.5);
      }
    });
  }
});

test.describe("A country field on a phone", () => {
  test("opens on the list without the keyboard, finds by typing once the field is tapped, and chooses with a tap", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/radio/licences");
    const field = page.getByRole("combobox", { name: "Country" });
    await field.tap();
    const list = page.getByRole("listbox");
    await expect(list).toBeVisible();
    const find = page.getByRole("combobox", { name: "Find a country" });
    // As the drop-down it replaced: a list to scroll, the keyboard not over half of it until asked for.
    await expect(find).not.toBeFocused();
    const first = list.getByRole("option").first();
    expect((await first.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await find.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(16);
    await find.tap();
    await expect(find).toBeFocused();
    await find.fill("uni");
    const names = await list.getByRole("option").allTextContents();
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name.toLowerCase()).toContain("uni");
    await list.getByRole("option").first().tap();
    await expect(list).toBeHidden();
    await expect(field).toHaveText(names[0]!);
    expect(await overflow(page)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
});

test.describe("Form controls' text", () => {
  // The densest forms: the calculators, a contact, the HF planner, Settings, the filters of Frequencies.
  const FORMS = [
    "/tools/power",
    "/tools/building",
    "/tools/rations",
    "/tools/water",
    "/tools/radio",
    "/contacts/new",
    "/radio/propagation",
    "/settings",
    "/radio/frequencies",
    "/radio/licences",
  ];
  for (const width of [320, 1280]) {
    test(`is never under 16 px in a field or a drop-down, and no form runs past the screen, at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const path of FORMS) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await page.waitForTimeout(300);
        const found = await page.evaluate(() => {
          const controls = [
            ...document.querySelectorAll<HTMLElement>(
              "input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]):not([type=hidden]), textarea, select, button[role=combobox]",
            ),
          ].filter((element) => element.getClientRects().length > 0);
          return {
            count: controls.length,
            small: controls
              .filter((element) => Number.parseFloat(getComputedStyle(element).fontSize) < 16)
              .map(
                (element) =>
                  `${element.tagName} ${element.getAttribute("aria-label") ?? element.id}: ${getComputedStyle(element).fontSize}`,
              ),
            past: controls
              .filter((element) => element.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
              .map((element) => `${element.tagName} ${element.getAttribute("aria-label") ?? element.id}`),
          };
        });
        expect(found.small, path).toEqual([]);
        expect(found.past, path).toEqual([]);
        expect(await overflow(page), path).toBeLessThanOrEqual(1);
      }
    });
  }
});

test.describe("How search works at 200% text on a phone", () => {
  test("cuts no label of a figure at the drawing's edge", async ({ page }) => {
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("font-size", "32px", "important"));
    });
    for (const path of ["/search/how-it-works", "/search/how-it-was-tuned"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForTimeout(500);
      const cut = await page.evaluate(() =>
        [...document.querySelectorAll("figure svg text")].flatMap((text) => {
          const svg = (text.closest("svg") as SVGSVGElement).getBoundingClientRect();
          const box = text.getBoundingClientRect();
          return box.width > 0 && (box.left < svg.left - 1 || box.right > svg.right + 1 || box.top < svg.top - 1)
            ? [
                `${text.textContent} (${Math.round(box.left)} to ${Math.round(box.right)} in ${Math.round(svg.left)} to ${Math.round(svg.right)})`,
              ]
            : [];
        }),
      );
      expect(cut, path).toEqual([]);
    }
  });
});
