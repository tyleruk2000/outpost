/**
 * The radio screens on a 390 px phone with the text at 150% and at 200% (a root font size
 * of 24 and 32 px): none is wider than the screen. Long badges and buttons wrap, the
 * prosign table and a plan's table of shares scroll in their own box, and the Morse
 * trainer's step buttons keep a finger's size. The phone's bottom bar is the shell's, and
 * is left out at 200%, where its five names do not fit.
 */
import type { Locator, Page } from "@playwright/test";
import { api, expect, test, watchForErrors } from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

/** What reaches past the right of the screen, outside the bottom bar; nothing when the page does not scroll sideways. */
function tooWide(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return (
      [...document.querySelectorAll("main *")]
        .filter((element) => !element.closest("svg") || element.tagName.toLowerCase() === "svg")
        // A table kept for screen readers (sr-only: a box of one pixel that hides what overflows it) is out of sight on purpose.
        .filter((element) => {
          for (let box: Element | null = element; box && box !== document.body; box = box.parentElement) {
            if (box.getBoundingClientRect().width <= 1 && getComputedStyle(box).overflow === "hidden") return false;
          }
          return true;
        })
        .filter((element) => {
          // Inside a box that scrolls sideways, or in text cut short with an ellipsis on purpose, and that box within
          // the screen, is not past the edge. Anything else clipped is: words cut off are as lost as words off screen.
          for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
            const style = getComputedStyle(parent);
            if (/auto|scroll/.test(style.overflowX) || style.textOverflow === "ellipsis")
              return parent.getBoundingClientRect().right > width + 1;
          }
          return true;
        })
        .map((element) => ({ element, box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && box.right > width + 1)
        .slice(0, 5)
        .map(
          ({ element, box }) =>
            `${element.tagName.toLowerCase()} "${(element.textContent ?? "").trim().slice(0, 40)}" to ${Math.round(box.right)}`,
        )
    );
  });
}

const dipole = { kind: "horizontal-dipole", heightM: 5, ground: "average", broadsideDeg: null, gainDb: 0, feedlineLossDb: 0 };
const station = (id: string, name: string, lat: number, lon: number) => ({
  id,
  name,
  lat,
  lon,
  powerWatts: 5,
  antenna: dipole,
  antennaName: "Low horizontal dipole, 5 m",
  noise: "residential",
});

for (const size of ["24px", "32px"]) {
  test(`the radio screens fit a phone with the root text at ${size}`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors = watchForErrors(page);
    await page.addInitScript((value) => {
      const apply = () => document.documentElement.style.setProperty("font-size", value, "important");
      if (document.documentElement) apply();
      document.addEventListener("DOMContentLoaded", apply);
    }, size);
    await page.goto("/");
    const { plan } = await api(page, "POST", "/api/radio/communication-plans", {
      name: "Large text plan",
      notes: "",
      stations: [station("a", "Car park", 54.45, -3.02), station("b", "Summit shelter", 54.53, -3.21)],
      date: "2026-11-16",
      fromUtc: 8,
      toUtc: 16,
      bands: ["80m", "40m"],
      mode: "ssb",
      requiredSnrDb: null,
      referenceBandwidthHz: null,
      solar: { source: "table" },
      links: [],
    });
    try {
      // Worked out before the screens are walked, with time for a cold start of the engine (a request's own limit is 30 s).
      const matrix = await page.request.post(`/api/radio/communication-plans/${plan.id}/matrix`, {
        headers: { "X-Outpost-Request": "1" },
        timeout: 120_000,
      });
      expect(matrix.ok(), await matrix.text()).toBe(true);
      // What shows each screen is ready. Waited for a while, not for the whole of the test's time: a name changed on a
      // screen (the On the air callsign field, 21 Nov 2026) once left the wait to run out the test's three minutes,
      // which read as the plan's matrix taking too long.
      const screens: Array<[string, () => Locator]> = [
        ["/radio/propagation", () => page.getByRole("button", { name: /choose on the map/ }).first()],
        ["/radio/coverage", () => page.getByRole("link", { name: "One path, in the planner" })],
        [`/radio/plans/${plan.id}`, () => page.getByText(/share of days$/).first()],
        // Get a list folds its countries on a phone with no home to go by: its heading is what is in sight once it is read.
        ["/radio/repeaters", () => page.getByRole("group", { name: "The north" })],
        ["/radio/morse?tab=receive", () => page.getByRole("group", { name: "Koch lesson" })],
        ["/radio/morse?tab=send", () => page.getByRole("group", { name: "Keyer speed" })],
        // With no radio licence set in Settings, the callsign is one to practise with.
        ["/radio/morse?tab=rbn", () => page.getByLabel("A callsign to practise with")],
        // On a phone the prosigns are a list, a row each; the table is the wider screens' (decided-layouts.mobile.spec.ts).
        ["/radio/morse?tab=reference", () => page.getByRole("list", { name: "Prosigns" })],
        ["/radio/frequencies", () => page.getByText("Only some of the time, or when activated").first()],
      ];
      for (const [address, ready] of screens) {
        await page.goto(address);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(ready(), `what shows ${address} is ready`).toBeVisible({ timeout: 20_000 });
        expect(await tooWide(page), `${address} at ${size}`).toEqual([]);
      }
      // An icon-only step button is a finger's size, not the text's.
      await page.goto("/radio/morse?tab=receive");
      const step = (await page.getByRole("button", { name: "Increase koch lesson" }).boundingBox())!;
      expect(Math.round(step.width)).toBe(44);
    } finally {
      await api(page, "DELETE", `/api/radio/communication-plans/${plan.id}`);
    }
    expect(errors).toEqual([]);
  });
}

test.describe("a pair of drop-downs side by side, on a 320 px phone at the largest text", () => {
  test.use({ viewport: { width: 320, height: 568 } });

  /** Whether the choice a drop-down shows is cut short: "4…" for "40 m", "0…" for "08:00". */
  const cutShort = (page: Page, name: string) =>
    page
      .getByRole("combobox", { name, exact: true })
      .first()
      .locator("span.truncate")
      .evaluate((shown) => shown.scrollWidth > shown.clientWidth);

  test("shows the band, and a plan's hours, in full: each drop-down takes the width when two do not fit", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.addInitScript(() => localStorage.setItem("outpost.textSize", "largest"));
    await page.goto("/");
    const { plan } = await api(page, "POST", "/api/radio/communication-plans", {
      name: "Small screen plan",
      notes: "",
      stations: [station("a", "Car park", 54.45, -3.02), station("b", "Summit shelter", 54.53, -3.21)],
      date: "2026-11-16",
      fromUtc: 8,
      toUtc: 16,
      bands: ["40m"],
      mode: "ssb",
      requiredSnrDb: null,
      referenceBandwidthHz: null,
      solar: { source: "table" },
      links: [],
    });
    try {
      await page.goto("/radio/propagation");
      await expect(page.getByRole("combobox", { name: "Band", exact: true })).toContainText("40 m");
      expect(await cutShort(page, "Band"), "the planner's band").toBe(false);
      await page.goto("/radio/coverage");
      await expect(page.getByRole("combobox", { name: "Band", exact: true })).toContainText("40 m");
      expect(await cutShort(page, "Band"), "coverage's band").toBe(false);
      await page.goto(`/radio/plans/${plan.id}`);
      await expect(page.getByRole("combobox", { name: "From", exact: true })).toContainText("08:00");
      expect(await cutShort(page, "From"), "the plan's first hour").toBe(false);
      expect(await cutShort(page, "To"), "the plan's last hour").toBe(false);
    } finally {
      await api(page, "DELETE", `/api/radio/communication-plans/${plan.id}`);
    }
    expect(errors).toEqual([]);
  });
});

test.describe("the repeaters list on a 320 px phone at the largest text", () => {
  test.use({ viewport: { width: 320, height: 568 } });

  test("a callsign of 20 letters breaks onto a second line rather than running past the edge", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.addInitScript(() => localStorage.setItem("outpost.textSize", "largest"));
    await page.goto("/");
    const { repeater } = await api<{ repeater: { id: string } }>(page, "POST", "/api/repeaters", {
      callsign: "QZ3ABCDEFGHIJKLMNOPQ",
      outputHz: 145_725_000,
      lat: 57,
      lon: -3.4,
      place: "Between the ridges",
    });
    try {
      await page.goto("/radio/repeaters");
      const callsign = page.getByText("QZ3ABCDEFGHIJKLMNOPQ", { exact: true }).first();
      await expect(callsign).toBeVisible();
      const box = (await callsign.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(320);
      expect(await tooWide(page)).toEqual([]);
      // And its own page, whose heading is the callsign.
      await page.goto(`/radio/repeaters/${repeater.id}`);
      await expect(page.getByRole("heading", { level: 1, name: "QZ3ABCDEFGHIJKLMNOPQ" })).toBeVisible();
      expect(await tooWide(page)).toEqual([]);
    } finally {
      await api(page, "DELETE", `/api/repeaters/${repeater.id}`);
    }
    expect(errors).toEqual([]);
  });
});

test.describe("the hour grids on a 320 px phone at the largest text", () => {
  test.use({ viewport: { width: 320, height: 568 } });

  /**
   * Each hour grid on the page: its figures (the hours, the bands or frequencies) grown with the text as everything
   * else is, none overlapping another, and the grid within the screen. They stayed at 11 px beside 24 px text.
   */
  const gridProblems = (page: Page) =>
    page.locator("section[aria-label*='Arrow keys read a cell']").evaluateAll((grids) => {
      const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      return grids.flatMap((grid, index) => {
        const svg = grid.querySelector("svg")!;
        const frame = svg.getBoundingClientRect();
        const problems: string[] = [];
        if (frame.right > document.documentElement.clientWidth + 1) problems.push(`grid ${index} reaches ${frame.right}`);
        const texts = [...svg.querySelectorAll("text")].map((text) => ({
          text: text.textContent ?? "",
          box: text.getBoundingClientRect(),
          size: Number.parseFloat(getComputedStyle(text).fontSize),
        }));
        for (const [i, a] of texts.entries()) {
          if (a.size < root * 0.6875 - 0.01) problems.push(`grid ${index}: "${a.text}" is ${a.size}px with the text at ${root}px`);
          if (a.box.left < frame.left - 1 || a.box.right > frame.right + 1) problems.push(`grid ${index}: "${a.text}" runs outside`);
          for (const b of texts.slice(i + 1))
            if (
              Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 0.5 &&
              Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 0.5
            )
              problems.push(`grid ${index}: "${a.text}" overlaps "${b.text}"`);
        }
        return problems;
      });
    });

  test("a plan's grid and the planner's grids grow with the text and still fit the width", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    await page.addInitScript(() => localStorage.setItem("outpost.textSize", "largest"));
    await page.goto("/");
    const { plan } = await api(page, "POST", "/api/radio/communication-plans", {
      name: "Hour grid plan",
      notes: "",
      stations: [station("a", "Car park", 54.45, -3.02), station("b", "Summit shelter", 54.53, -3.21)],
      date: "2026-11-16",
      fromUtc: 8,
      toUtc: 16,
      bands: ["80m", "40m"],
      mode: "ssb",
      requiredSnrDb: null,
      referenceBandwidthHz: null,
      solar: { source: "table" },
      links: [],
    });
    try {
      const matrix = await page.request.post(`/api/radio/communication-plans/${plan.id}/matrix`, {
        headers: { "X-Outpost-Request": "1" },
        timeout: 90_000,
      });
      expect(matrix.ok(), await matrix.text()).toBe(true);
      await page.goto(`/radio/plans/${plan.id}`);
      await expect(page.locator("section[aria-label*='Arrow keys read a cell']").first()).toBeVisible({ timeout: 20_000 });
      expect(await gridProblems(page), "the plan").toEqual([]);
    } finally {
      await api(page, "DELETE", `/api/radio/communication-plans/${plan.id}`);
    }

    await page.goto("/radio/propagation");
    await page.getByRole("button", { name: /^Try London to/ }).click();
    await page.getByRole("button", { name: "Predict", exact: true }).click();
    await expect(page.locator("section[aria-label*='Arrow keys read a cell']").first()).toBeVisible({ timeout: 60_000 });
    expect(await page.locator("section[aria-label*='Arrow keys read a cell']").count()).toBeGreaterThan(1);
    expect(await gridProblems(page), "the planner").toEqual([]);
    expect(await tooWide(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
});
