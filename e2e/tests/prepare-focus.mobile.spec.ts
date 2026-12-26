/**
 * Keyboard focus on the long Prepare forms on a phone: whatever Tab moves to is scrolled
 * clear of the top bar, the bar of screens and the bar with Save at the foot of the form
 * (WCAG 2.4.11), and that bar sits on the bar of screens rather than under it.
 *
 * Chromium with a phone's size, not a real phone: the home indicator's room
 * (env(safe-area-inset-bottom)) is nought here, and was not tried on an iPhone.
 */
import type { Page } from "@playwright/test";
import { accessibilityInBothThemes } from "./a11y";
import { api, expect, test, watchForErrors } from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

/** Tabs through the screen and lists each stop that something else lies over. */
async function coveredStops(page: Page, stops: number): Promise<string[]> {
  const covered: string[] = [];
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press("Tab");
    // The page is moved clear of the bars in the frame after the browser's own scroll to the control (focus-clear.ts):
    // looked at before then, a field the browser left under the bar of screens was counted as covered.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const found = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element || element === document.body || !element.closest("main")) return null;
      const box = element.getBoundingClientRect();
      // The middle of the element, and its top and bottom edges just inside. A stop taller
      // than the room between the bars (a whole tab panel) can never be all in sight: for it,
      // its top edge, which is what scrolling to it brings clear (2.4.11: not entirely hidden).
      const room =
        window.innerHeight -
        (document.querySelector("header")?.getBoundingClientRect().height ?? 0) -
        (document.querySelector('nav[aria-label="Main"]')?.getBoundingClientRect().height ?? 0);
      const ys = box.height > room ? [box.top + 2] : [box.top + 2, box.top + box.height / 2, box.bottom - 2];
      const points = ys.map((y) => document.elementFromPoint(box.left + box.width / 2, y));
      const over = points.find((hit) => hit && !element.contains(hit) && !hit.contains(element));
      if (!over) return null;
      const name = (element.getAttribute("aria-label") || element.textContent || element.id || element.tagName).trim().slice(0, 40);
      return `${name}: under ${over.closest("[data-save-bar], nav, header")?.tagName.toLowerCase() ?? over.tagName.toLowerCase()}`;
    });
    if (found) covered.push(found);
  }
  return covered;
}

test.describe("Focus on the Prepare forms on a phone", () => {
  test("a medical sheet and Keeping in touch keep what has the focus in sight", async ({ page }) => {
    test.setTimeout(90_000);
    const errors = watchForErrors(page);
    await page.goto("/");
    const { sheet } = await api(page, "POST", "/api/medical-sheets", {
      name: "Focus test",
      record: {
        allergies: [{ id: "a", what: "Penicillin", reaction: "Rash" }],
        conditions: [{ id: "c", what: "Asthma", note: "" }],
        medicines: [{ id: "m", name: "Salbutamol", dose: "Two puffs", when: "When needed", keptWhere: "Coat pocket" }],
      },
    });

    await page.goto(`/prepare/medical/${sheet.id}`);
    await expect(page.getByRole("heading", { level: 1, name: "Medical sheet: Focus test" })).toBeVisible();
    // With nothing changed the bar with Save stays at the foot of the form, out of the way; once something is changed it
    // stays in sight, sitting on the bar of screens, not under it.
    await expect(page.locator("[data-save-bar]")).not.toHaveAttribute("data-sticky-bottom");
    const notes = page.getByRole("textbox", { name: /^Anything else/ });
    await notes.fill("Focus test notes");
    await expect(page.locator("[data-save-bar]")).toHaveAttribute("data-sticky-bottom", "");
    await page.evaluate(() => window.scrollTo(0, 0));
    const bar = (await page.locator("[data-save-bar]").boundingBox())!;
    const nav = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!;
    expect(Math.round(bar.y + bar.height)).toBeLessThanOrEqual(Math.round(nav.y) + 1);
    expect(await coveredStops(page, 40)).toEqual([]);
    await page.locator("[data-save-bar]").getByRole("button", { name: "Save" }).click();
    await expect(page.locator("[data-save-bar]")).not.toHaveAttribute("data-sticky-bottom");

    await page.goto("/prepare/keeping-in-touch");
    await expect(page.getByRole("heading", { level: 1, name: "Keeping in touch" })).toBeVisible();
    expect(await coveredStops(page, 40)).toEqual([]);

    await page.goto("/prepare/supplies?view=household");
    await expect(page.getByRole("tab", { name: "Household", selected: true })).toBeVisible();
    expect(await coveredStops(page, 40)).toEqual([]);

    // A household's people, whose Save stays at the foot while the list is in view.
    const { currentId } = await api(page, "GET", "/api/households");
    await page.goto(`/prepare/households/${currentId}#people`);
    await page.getByRole("button", { name: "Add a person" }).click();
    expect(await coveredStops(page, 40)).toEqual([]);
    expect(errors).toEqual([]);
  });
});

test.describe("Getting ready on a phone", () => {
  test("leads in order, at most one step marked Next, straight to a household's people", async ({ page }) => {
    await page.goto("/prepare");
    const steps = page.getByRole("list", { name: "Steps to get ready" });
    await expect(steps.getByRole("link")).toHaveCount(5);
    expect(await steps.locator('[aria-current="step"]').count()).toBeLessThanOrEqual(1);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    expect(await accessibilityInBothThemes(page, "/prepare")).toEqual([]);
    await steps.getByRole("link", { name: /^Who lives here/ }).click();
    await expect(page).toHaveURL(/\/prepare\/households\/[^/]+#people$/);
    await expect(page.getByRole("button", { name: "Add a person" })).toBeInViewport();
  });
});

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("A plan in use on the smallest phone", () => {
  test.use({ viewport: { width: 320, height: 568 } });
  test("wraps a step that holds a web address", async ({ page }) => {
    await page.goto("/");
    const { plan } = await api(page, "POST", "/api/emergency-plans", {
      name: "Wrapping test",
      kind: "other",
      kindText: "",
      templateId: null,
      emergencyNumber: "999",
      reviewEveryDays: 180,
      body: {
        steps: [{ id: "s1", phase: "after", text: "Read https://www.redcross.org.uk/get-help/prepare-for-emergencies/power-cut first" }],
      },
    });
    await page.goto(`/prepare/plans/${plan.id}/use`);
    await expect(page.getByText(/redcross\.org\.uk/)).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});

test.describe("Supplies with the text at 200% on a wide screen", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test("keeps the search field and both choices on the screen", async ({ page }) => {
    await page.addInitScript(() => {
      const apply = () => document.documentElement.style.setProperty("font-size", "32px", "important");
      if (document.documentElement) apply();
      document.addEventListener("DOMContentLoaded", apply);
    });
    await page.goto("/");
    await api(page, "POST", "/api/supplies/items", { name: "Wide text beans", category: "food", quantity: 2, location: "Pantry" });
    await page.goto("/prepare/supplies");
    const search = page.getByRole("searchbox", { name: "Find in supplies" });
    await expect(search).toBeVisible();
    expect((await search.boundingBox())!.width).toBeGreaterThan(200);
    const keptIn = (await page.getByRole("combobox", { name: "Kept in" }).boundingBox())!;
    expect(keptIn.x + keptIn.width).toBeLessThanOrEqual(1280);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});

test.describe("Prepare at 320 with the Largest text", () => {
  test.use({ viewport: { width: 320, height: 568 } });
  test("no screen scrolls sideways", async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => {
      localStorage.setItem("outpost.textSize", "largest");
      localStorage.setItem("outpost.board.name", "Sam");
    });
    await page.goto("/");
    await api(page, "POST", "/api/routine-checks/suggested");
    await api(page, "POST", "/api/event-log", { author: "Sam", text: "Called the network operator. They expect the power back by six." });
    await api(page, "POST", "/api/supplies/items", {
      name: "Tinned tomatoes",
      category: "food",
      quantity: 2,
      unit: "tin",
      location: "Pantry",
    });
    await api(page, "POST", "/api/supplies/shopping/work-out");
    await api(page, "PUT", "/api/supplies/household", {
      daysWanted: 3,
      energyTable: null,
      drinkingLitres: 3,
      allUsesLitres: 7.5,
      waterBasis: "drinking",
      members: [
        { kind: "pet", name: "Biscuit", band: null, sex: null, kcalPerDay: 400, drinkingLitres: 0.5, allUsesLitres: null, note: "" },
      ],
    });
    await api(page, "POST", "/api/medical-sheets", { name: "Largest text", record: { allergies: [{ id: "a", what: "Penicillin" }] } });
    for (const where of [
      "/prepare/checks",
      "/prepare/log",
      "/prepare/medical",
      "/prepare/keeping-in-touch",
      "/prepare/supplies",
      "/prepare/supplies?view=shopping",
      "/prepare/supplies?view=household",
      "/prepare/book",
      "/prepare/book?step=people",
      "/prepare/book?step=places",
      "/prepare/book?step=readiness",
      "/prepare/book?step=book",
    ]) {
      await page.goto(where);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForLoadState("networkidle");
      expect(await sideways(page), where).toBeLessThanOrEqual(0);
    }
  });

  test("a line of the log puts its time above its words, which keep the width of the row", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("outpost.textSize", "largest"));
    await page.goto("/");
    const { line } = await api(page, "POST", "/api/event-log", {
      author: "Sam",
      text: "Layout test: the water main is off at the stopcock.",
    });
    try {
      await page.goto("/prepare/log");
      const words = page.getByText("Layout test: the water main is off at the stopcock.");
      await expect(words).toBeVisible();
      const row = words.locator("xpath=ancestor::li[1]");
      const time = (await row.locator("time").boundingBox())!;
      const text = (await words.boundingBox())!;
      const width = (await row.boundingBox())!.width;
      // Before 26 December 2026 the words had a column about one word wide beside the time and the icon.
      expect(text.y, "the words start under the time").toBeGreaterThanOrEqual(time.y + time.height - 1);
      expect(text.width).toBeGreaterThan(width * 0.75);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      // On an ordinary phone with the default text the words stay beside the time, the buttons on the row.
      await page.setViewportSize({ width: 375, height: 812 });
      await page.addInitScript(() => localStorage.setItem("outpost.textSize", "default"));
      await page.reload();
      await expect(words).toBeVisible();
      const time2 = (await row.locator("time").boundingBox())!;
      expect((await words.boundingBox())!.y, "the words beside the time").toBeLessThan(time2.y + time2.height);
    } finally {
      await api(page, "DELETE", `/api/event-log/${line.id}`);
    }
  });

  test("a household's figure fields show the table's kcal whole, not cut to three figures", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("outpost.textSize", "largest"));
    await page.goto("/");
    const { person } = await api(page, "POST", "/api/people", { kind: "person", name: "E2E Figures", band: "19-64", sex: "male" });
    try {
      await page.goto("/prepare/households/household");
      const row = page
        .getByRole("list", { name: /^People of / })
        .getByRole("listitem")
        .filter({ has: page.locator('input[value="E2E Figures"]') });
      const kcal = row.getByLabel("kcal a day");
      await expect(kcal).toBeVisible();
      const room = await kcal.evaluate((input: HTMLInputElement) => {
        const style = getComputedStyle(input);
        const context = document.createElement("canvas").getContext("2d")!;
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const inside = input.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
        return { inside, needed: context.measureText(input.placeholder).width, placeholder: input.placeholder };
      });
      expect(room.placeholder).toMatch(/^\d{4}$/);
      expect(room.inside, `room for "${room.placeholder}"`).toBeGreaterThanOrEqual(room.needed);
    } finally {
      await api(page, "DELETE", `/api/people/${person.id}?confirm=true`);
    }
  });
});

test.describe("Tabs, fields and leaving with changes not saved", () => {
  test("Tab goes from the units to the chosen weather tab after a tab was pressed, never to the row of tabs", async ({ page }) => {
    // The row of tabs is the wider screens': a phone has one View picker in its place (decided-layouts.mobile.spec.ts).
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/prepare/weather");
    await page.getByRole("tab", { name: "Warnings" }).click();
    // The tab is chosen by ?view=: wait for the screen to have drawn itself again for it.
    await expect(page).toHaveURL(/view=warnings/);
    await expect(page.getByRole("tabpanel", { name: "Warnings" })).toBeVisible();
    // Focus what comes just before the row of tabs (the units, or a place's choices when there are places), then Tab.
    await page.evaluate(() => {
      const list = document.querySelector('[role="tablist"]')!;
      const before = [...document.querySelectorAll<HTMLElement>('main button, main a[href], main input, main [tabindex="0"]')].filter(
        (element) =>
          // In sight: the phone's View picker stands just before the row in the page, hidden at this width.
          !list.contains(element) &&
          element.tabIndex >= 0 &&
          element.getClientRects().length > 0 &&
          list.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING,
      );
      before.at(-1)!.focus();
    });
    await page.keyboard.press("Tab");
    await expect(page.getByRole("tab", { name: "Warnings" })).toBeFocused();
  });

  test("a text field's focus is a 2 px ring in the focus colour, in light and dark", async ({ page }) => {
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/prepare/log");
      const field = page.getByRole("textbox").first();
      await field.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(field).toBeFocused();
      const read = () =>
        field.evaluate((element) => {
          const probe = document.createElement("span");
          probe.style.color = "var(--focus)";
          document.body.append(probe);
          const focusColour = getComputedStyle(probe).color;
          probe.remove();
          const ring = getComputedStyle(element).boxShadow;
          return ring.includes("0px 0px 0px 2px") && ring.includes(focusColour) ? "ring" : ring;
        });
      // The ring comes in over 150 ms.
      await expect.poll(read, { message: scheme }).toBe("ring");
    }
  });

  test("asks before leaving a medical sheet with changes not saved", async ({ page }) => {
    await page.goto("/");
    const { sheet } = await api(page, "POST", "/api/medical-sheets", { name: "Leaving test", record: {} });
    await page.goto(`/prepare/medical/${sheet.id}`);
    await page.getByRole("textbox", { name: "Anything else to know (optional)" }).fill("Wears glasses.");
    await page.getByRole("link", { name: "Medical sheets" }).first().tap();
    const ask = page.getByRole("alertdialog", { name: "Leave without saving?" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Stay here" }).tap();
    await expect(page.getByRole("heading", { level: 1, name: "Medical sheet: Leaving test" })).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).tap();
    await expect(page.getByText(/^Saved /)).toBeVisible();
    await page.getByRole("link", { name: "Medical sheets" }).first().tap();
    await expect(page.getByRole("heading", { level: 1, name: "Medical sheets" })).toBeVisible();
  });
});

test.describe("Large text on a wide screen and the smallest phone", () => {
  test("Nuclear preparedness at 200% on a wide screen puts the map above the panel, its zoom in reach", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => {
      const apply = () => document.documentElement.style.setProperty("font-size", "32px", "important");
      if (document.documentElement) apply();
      document.addEventListener("DOMContentLoaded", apply);
    });
    await page.goto("/prepare/nuclear");
    const zoom = page.getByRole("button", { name: "Zoom in" });
    await expect(zoom).toBeVisible({ timeout: 20_000 });
    const box = (await zoom.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(1280);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

  test("the passphrase's Show button is inside the encrypt dialog at 320 with the Largest text", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.addInitScript(() => localStorage.setItem("outpost.textSize", "largest"));
    await page.goto("/");
    const { sheet } = await api(page, "POST", "/api/medical-sheets", { name: "Passphrase test", record: {} });
    await page.goto(`/prepare/medical/${sheet.id}`);
    await page.getByRole("button", { name: "Encrypt this sheet" }).tap();
    const show = page.getByRole("dialog").getByRole("button", { name: "Show passphrase" }).first();
    await show.scrollIntoViewIfNeeded();
    const box = (await show.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  });
});

test.describe("A medical sheet's fields on a wide screen", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test("a button and the fields beside a field with a hint sit level with its input, not with the foot of the hint", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/prepare/medical");
    const other = page.getByRole("textbox", { name: "Someone else" });
    await expect(other).toBeVisible();
    const make = page.getByRole("button", { name: "Make a sheet", exact: true });
    const top = async (locator: typeof other) => (await locator.boundingBox())!.y;
    const bottom = async (locator: typeof other) => {
      const box = (await locator.boundingBox())!;
      return box.y + box.height;
    };
    expect(Math.abs((await bottom(make)) - (await bottom(other)))).toBeLessThanOrEqual(1);

    const { sheet } = await api(page, "POST", "/api/medical-sheets", { name: "Alignment test", record: {} });
    try {
      await page.goto(`/prepare/medical/${sheet.id}`);
      const name = page.getByRole("textbox", { name: "Name", exact: true });
      await expect(name).toBeVisible();
      const blood = page.getByRole("combobox", { name: /^Blood group/ });
      const born = page.getByRole("textbox", { name: /^Born/ });
      expect(Math.abs((await top(name)) - (await top(blood)))).toBeLessThanOrEqual(1);
      expect(Math.abs((await top(born)) - (await top(blood)))).toBeLessThanOrEqual(1);
    } finally {
      await api(page, "DELETE", `/api/medical-sheets/${sheet.id}`);
    }
    expect(errors).toEqual([]);
  });
});

test.describe("A step of Keeping in touch on a wide screen", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test("a step's own time sits level with the means beside it, not with the foot of that field's hint", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/prepare/keeping-in-touch");
    await expect(page.getByRole("heading", { level: 1, name: "Keeping in touch" })).toBeVisible();
    const means = page.getByRole("combobox", { name: /^Primary/ }).first();
    if (!(await means.isVisible())) await page.getByRole("button", { name: "Add a situation" }).click();
    await means.click();
    await page.getByRole("option", { name: "Phone call" }).click();
    const when = page.getByRole("textbox", { name: /^When, for this step/ }).first();
    await expect(when).toBeVisible();
    const top = async (locator: typeof when) => (await locator.boundingBox())!.y;
    expect(Math.abs((await top(when)) - (await top(means)))).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
});
