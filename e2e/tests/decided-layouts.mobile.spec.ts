/**
 * Layouts the owner decided on 6 December 2026, held at a phone's width: what a row of names, a contents list or a
 * grid of hours becomes on a phone, and that the wider screen keeps what it had.
 */
import type { Page } from "@playwright/test";
import { api, expect, test, watchForErrors } from "./fixtures";
import { backToOneHousehold } from "./households";
import { openLayers } from "./maps-phone";
import { removeReferencePacks } from "./reference-layers";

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

/** A household of this test's own, with no home place, made the current one; `backToOneHousehold` puts things back. */
async function householdWithNoHome(page: Page, name: string): Promise<string> {
  await page.goto("/");
  const { household } = await api<{ household: { id: string } }>(page, "POST", "/api/households", { name, kind: "fixed" });
  await api(page, "PUT", "/api/households/current", { id: household.id });
  return household.id;
}

test.describe("Explore on a phone with no home set", () => {
  test.afterEach(async ({ page }) => backToOneHousehold(page));

  test("says so in one line with a link to set one, and the first collection is on the first screen", async ({ page }) => {
    await householdWithNoHome(page, "E2E Cottage");
    await page.goto("/explore");
    await expect(page.getByRole("heading", { level: 1, name: "Explore" })).toBeVisible();
    const line = page.getByTestId("suggested-no-home");
    await expect(line).toHaveText("Suggestions for where you live need E2E Cottage's home place. Choose one");
    await expect(line.getByRole("link", { name: "Choose one" })).toHaveAttribute("href", "/prepare/households");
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
      // The three slide out from the stock: measured once they have come to rest.
      await page.waitForFunction(() =>
        [...document.querySelectorAll("[data-drop='waste'] [data-card]")].every(
          (element) => element.getAnimations({ subtree: true }).length === 0,
        ),
      );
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

test.describe("The country field with every country", () => {
  test.afterEach(async ({ page }) => backToOneHousehold(page));

  test("on a household's form finds one of two hundred by typing, and the likely ones come first", async ({ page }) => {
    const id = await householdWithNoHome(page, "E2E Country");
    await page.goto(`/prepare/households/${id}`);
    const field = page.getByRole("combobox", { name: "Country" });
    await field.tap();
    const list = page.getByRole("listbox");
    await expect(list).toBeFocused();
    expect(await list.getByRole("option").count()).toBeGreaterThan(200);
    await expect(list.getByRole("option").first()).toHaveText(/^As worked out/);
    const find = page.getByRole("combobox", { name: "Find a country" });
    await find.tap();
    await find.fill("zimb");
    await expect(list.getByRole("option")).toHaveText(["Zimbabwe"]);
    await list.getByRole("option", { name: "Zimbabwe" }).tap();
    await expect(field).toHaveText("Zimbabwe");
    await expect(field).toBeFocused();
  });
});

test.describe("The country field in the map's Layers sheet", () => {
  test.afterEach(async ({ page }) => removeReferencePacks(page));

  test("scrolls inside the sheet to a country far down the list, and chooses it", async ({ page }) => {
    // Thirty packs of made-up records, each a record in another country, so that the filter lists thirty countries.
    const codes = ["AD", "AE", "AF", "AG", "AL", "AM", "AO", "AR", "AT", "AU", "AZ", "BA", "BB", "BD", "BE"];
    codes.push("BF", "BG", "BH", "BI", "BJ", "BN", "BO", "BR", "BS", "BT", "BW", "BY", "BZ", "CA", "ZW");
    const csv = [
      "record_id,name,latitude,longitude,location_text,country,period,record_type,document_title,document_publisher,document_date,archive_ref,classification,target_category,evidence_quality,geographic_precision,citations,document_url,library_document_id,publisher,license,notes",
      "E2E-C-CODE,Made-up record CODE,54.515,-3.06,,CODE,1960,assessment,A made-up paper,A made-up archive,1960,REF 1,Declassified,Test,Stated,About 5 km,p. 4,,,The tests,Made up for the tests,",
    ].join("\n");
    await page.goto("/");
    for (const code of codes) {
      const sent = await page.request.post("/api/reference/imports", {
        headers: { "X-Outpost-Request": "1" },
        multipart: {
          format: "historical-csv",
          title: `Made-up history ${code}`,
          options: JSON.stringify({ country: code }),
          file: { name: "historical.csv", mimeType: "text/csv", buffer: Buffer.from(csv.replaceAll("CODE", code)) },
        },
      });
      expect(sent.ok()).toBe(true);
    }
    await expect
      .poll(async () => (await api<{ packs: unknown[] }>(page, "GET", "/api/reference/packs")).packs.length, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(codes.length);

    await page.goto("/maps?lat=54.52&lon=-3.05&z=11");
    const sheet = await openLayers(page);
    const historical = sheet.getByRole("switch", { name: "Historical records" });
    if ((await historical.getAttribute("aria-checked")) !== "true") await historical.tap();
    const field = sheet.getByRole("combobox", { name: "Country" });
    await field.scrollIntoViewIfNeeded();
    await field.tap();
    const list = page.getByRole("listbox");
    await expect(list).toBeVisible();
    const far = list.getByRole("option", { name: "Zimbabwe" });
    await expect(far).toHaveCount(1);
    // Dragged by a finger over the list (a touch scroll gesture): the sheet's scroll lock must not hold it still.
    const box = (await list.boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    const inList = () =>
      far.evaluate((option) => {
        const shown = option.closest("[role=listbox]")!.getBoundingClientRect();
        const own = option.getBoundingClientRect();
        return own.top >= shown.top && own.bottom <= shown.bottom;
      });
    const x = box.x + box.width / 2;
    for (let turn = 0; turn < 20 && !(await inList()); turn += 1) {
      // A finger put down low on the list and drawn up it, in steps.
      const from = box.y + box.height * 0.8;
      const to = box.y + box.height * 0.3;
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] });
      for (let step = 1; step <= 10; step += 1)
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: from + ((to - from) * step) / 10 }] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      // Kept: the sleep is the input itself: a pause between two swipes, so the next is not taken as the same one.
      await page.waitForTimeout(100);
    }
    expect(await inList()).toBe(true);
    expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(far).toBeInViewport();
    await far.tap();
    await expect(field).toHaveText("Zimbabwe");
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
        // The fields are drawn from what the screen asks the server for: measured once it has its answers.
        await page.waitForLoadState("networkidle");
        const found = await measureControls(page);
        expect(found.small, path).toEqual([]);
        expect(found.past, path).toEqual([]);
        expect(await overflow(page), path).toBeLessThanOrEqual(1);
      }
      // The find fields of the pop-up pickers: an antenna on the HF planner, a page of notes linked to a contact.
      for (const [path, opener] of [
        ["/radio/propagation", page.locator("button[aria-haspopup=listbox]").first()],
        ["/contacts/new", page.getByRole("button", { name: "Link a page" })],
      ] as const) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await opener.click();
        const find = page.locator("[data-radix-popper-content-wrapper] input").first();
        await expect(find).toBeVisible();
        expect(await find.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize)), path).toBeGreaterThanOrEqual(16);
        expect((await measureControls(page)).small, path).toEqual([]);
        await page.keyboard.press("Escape");
      }
    });
  }
});

/** The form controls on the page drawn under 16 px, and those that run past the screen's right edge. */
function measureControls(page: Page) {
  return page.evaluate(() => {
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        "input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]):not([type=hidden]), textarea, select, button[role=combobox], button[aria-haspopup=listbox]",
      ),
    ].filter((element) => element.getClientRects().length > 0);
    const name = (element: HTMLElement) => `${element.tagName} ${element.getAttribute("aria-label") ?? element.id}`;
    return {
      small: controls
        .filter((element) => Number.parseFloat(getComputedStyle(element).fontSize) < 16)
        .map((element) => `${name(element)}: ${getComputedStyle(element).fontSize}`),
      past: controls.filter((element) => element.getBoundingClientRect().right > document.documentElement.clientWidth + 1).map(name),
    };
  });
}

test.describe("How search works at 200% text on a phone", () => {
  test("cuts no label of a figure at the drawing's edge", async ({ page }) => {
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("font-size", "32px", "important"));
    });
    for (const path of ["/search/how-it-works", "/search/how-it-was-tuned"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      // The figures are drawn from what the screen asks the server for: measured once it has its answers.
      await page.waitForLoadState("networkidle");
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
