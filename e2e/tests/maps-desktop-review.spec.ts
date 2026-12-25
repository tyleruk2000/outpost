/**
 * Maps on a wide screen, held to what the review of 24 December 2026 found (desktop and tablet, a mouse and a
 * keyboard): nothing over the map covers its buttons at any size, the screen fits the window under a notice, the
 * readout and the buttons share the room at 200% text, and so on. Each test failed on the build the review was made of.
 */
import type { Locator, Page } from "@playwright/test";
import { api, expect, test } from "./fixtures";
import { CENTRE, type InstalledTestMaps, installTestMaps, removeTestMaps } from "./map-fixture";
import { MAPS_PANEL, openLayers, takeUpTool } from "./maps-phone";
import { mapAtRest } from "./settled";

const VIEW = `/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=13`;
const shots = process.env.OUTPOST_E2E_SHOTS;

/** A picture of the page to OUTPOST_E2E_SHOTS, where it is set. */
const picture = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};

let maps: InstalledTestMaps | undefined;
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  maps = await installTestMaps(page);
  await page.close();
});
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await removeTestMaps(page, maps);
  await page.close();
});

/** The places the tests below save. Other specs on this server count the saved places, so these go, pass or fail. */
const SAVED = ["Keyboard cairn", "Toast cairn"];
test.afterEach(async ({ page }) => {
  // Through `api`, which sends the header the server asks of every change: a bare fetch's DELETE is refused, unseen.
  const { markers } = await api<{ markers: { id: string; name: string }[] }>(page, "GET", "/api/maps/markers");
  for (const marker of markers.filter((one) => SAVED.includes(one.name))) await api(page, "DELETE", `/api/maps/markers/${marker.id}`);
});

/** Makes the root font this many pixels before anything is drawn: 32 is 200% text. */
async function rootFont(page: Page, size: number) {
  await page.addInitScript((px) => {
    const apply = () => document.documentElement.style.setProperty("font-size", `${px}px`, "important");
    if (document.documentElement) apply();
    document.addEventListener("DOMContentLoaded", apply);
  }, size);
}

/** Says whether a press at the middle of `target` would land on it, scrolled into view in whatever scrolls it unless `scroll` is false. */
async function pressable(target: Locator, scroll = true): Promise<string | true> {
  if (scroll) await target.scrollIntoViewIfNeeded();
  return target.evaluate((element) => {
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return "not drawn";
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return `off the window at ${Math.round(x)},${Math.round(y)}`;
    const hit = document.elementFromPoint(x, y);
    if (hit && (hit === element || element.contains(hit))) return true;
    const by = hit?.closest("[aria-label], section, [role]") ?? hit;
    return `covered by ${by?.tagName.toLowerCase()} ${by?.getAttribute("aria-label") ?? by?.className.toString().slice(0, 60)}`;
  });
}

/**
 * The map's own buttons on a wide screen: Layers and Tools in sight as they are, the rest at most a scroll of their
 * column away. The coordinate format beside the readout, where the readout is shown (it steps aside, by rule, for a card
 * at the foot of a compact map).
 */
async function checkButtons(page: Page, when: string) {
  for (const name of ["Layers", "Tools"]) {
    const button = page.getByRole("button", { name: name === "Tools" ? /^Tools(:|$)/ : name, exact: name !== "Tools" });
    expect(await pressable(button, false), `${name} ${when}`).toBe(true);
  }
  const others = [
    page.getByRole("button", { name: /^(Show where I am|Stop showing where I am)/ }),
    page.getByRole("button", { name: "Zoom in", exact: true }),
    page.getByRole("button", { name: "Zoom out", exact: true }),
  ];
  for (const button of others) expect(await pressable(button), `${button} ${when}`).toBe(true);
  // Nor does the readout lie under or over any of them (at 200% text it covered Zoom in and Zoom out).
  const crossings = await page.evaluate(() => {
    const readout = document.querySelector("[data-map-footer] .outpost-readout-row")?.getBoundingClientRect();
    if (!readout || readout.height === 0) return [];
    const names = ["Layers", "Zoom in", "Zoom out", "Where I am"];
    return [...document.querySelectorAll<HTMLElement>(".outpost-touch button")]
      .filter((button) => names.some((name) => button.textContent?.trim() === name))
      .filter((button) => {
        const box = button.getBoundingClientRect();
        return (
          box.height > 0 && box.left < readout.right && box.right > readout.left && box.top < readout.bottom && box.bottom > readout.top
        );
      })
      .map((button) => button.textContent?.trim());
  });
  expect(crossings, `buttons the readout crosses ${when}`).toEqual([]);
  const format = page.getByRole("button", { name: /^Coordinate format/ });
  if (await format.isVisible()) expect(await pressable(format), `the coordinate format ${when}`).toBe(true);
  // The column back at its top, as a person would find it.
  await page.getByRole("button", { name: "Layers", exact: true }).scrollIntoViewIfNeeded();
}

const SIZES = [
  { name: "1024 by 768", width: 1024, height: 768, root: 16 },
  { name: "1280 by 720", width: 1280, height: 720, root: 16 },
  { name: "1440 by 900", width: 1440, height: 900, root: 16 },
  { name: "1920 by 1080", width: 1920, height: 1080, root: 16 },
  { name: "1440 by 900 at 200% text", width: 1440, height: 900, root: 32 },
];

for (const size of SIZES) {
  test.describe(`Maps at ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test("every key, card and notice leaves the map's buttons free to press (outpost-oqir)", async ({ page }) => {
      test.setTimeout(120_000);
      if (size.root !== 16) await rootFont(page, size.root);
      // The grey line left on at the last visit: its key is over the map from the start.
      await page.addInitScript(() => localStorage.setItem("outpost.maps.greyLine", "true"));
      await page.goto(VIEW);
      await mapAtRest(page);
      const key = page.getByRole("region", { name: "Grey line" });
      await expect(key).toBeVisible();

      const check = (when: string) => checkButtons(page, when);
      await check("with the grey line's key");

      // The key at its tallest, with the fields to choose a time open.
      await key.getByRole("button", { name: "Choose the time it is drawn for" }).click();
      await expect(key.getByLabel("Time of the grey line")).toBeVisible();
      await check("with the grey line's key opened");
      await picture(page, `keys-${size.width}-${size.root}-opened`);

      // And a card at the foot: a point found by search.
      const search = page.getByRole("combobox", { name: /Search the map/ });
      await search.fill(`${CENTRE.lat + 0.003} ${CENTRE.lon + 0.004}`);
      await search.press("Enter");
      await expect(page.locator(".outpost-map-card").first()).toBeVisible();
      await check("with a card open");
      await picture(page, `keys-${size.width}-${size.root}-card`);

      // The way out that the review could not take: Layers, by mouse, and the grey line off.
      const layers = await openLayers(page);
      await layers.getByRole("switch", { name: "Grey line (day and night)" }).click();
      await layers.getByRole("button", { name: "Done" }).click();
      await expect(key).toHaveCount(0);
    });

    test("the search field shows the whole of what it asks for (outpost-22bx)", async ({ page }) => {
      if (size.root !== 16) await rootFont(page, size.root);
      await page.goto(VIEW);
      await mapAtRest(page);
      const search = page.getByRole("combobox", { name: /Search the map/ });
      await expect(search).toBeVisible();
      // The placeholder's width in the field's own font, against the room inside the field.
      const fit = await search.evaluate((input: HTMLInputElement) => {
        const style = getComputedStyle(input);
        const context = document.createElement("canvas").getContext("2d")!;
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const room = input.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
        return { text: input.placeholder, needs: Math.ceil(context.measureText(input.placeholder).width), room: Math.floor(room) };
      });
      await picture(page, `search-${size.width}-${size.root}`);
      expect(fit.needs, `"${fit.text}", ${fit.needs} px, in ${fit.room} px`).toBeLessThanOrEqual(fit.room);
    });
  });
}

test.describe("Maps under a notice at 1440 by 900", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("fits the window, so the readout, the scale and the credits stay in sight (outpost-22bx)", async ({ page }) => {
    // The browser's clock three hours ahead of the server's: the notice that says so takes the top of the screen.
    await page.clock.setFixedTime(new Date(Date.now() + 3 * 3600_000));
    await page.goto(VIEW);
    await mapAtRest(page);
    await expect(page.getByText(/The server's clock is 3 hours behind/)).toBeVisible();
    const sizes = await page.evaluate(() => {
      const map = document.querySelector(".outpost-touch")!.getBoundingClientRect();
      const credits = document.querySelector("[data-credits]")!.getBoundingClientRect();
      return { scroll: document.documentElement.scrollHeight, window: innerHeight, map: map.bottom, credits: credits.bottom };
    });
    expect(sizes.scroll, "the page is no taller than the window").toBeLessThanOrEqual(sizes.window);
    expect(sizes.map, "the foot of the map").toBeLessThanOrEqual(sizes.window);
    expect(sizes.credits, "the foot of the credits").toBeLessThanOrEqual(sizes.window);
  });
});

test.describe("Maps from the keyboard at 1440 by 900", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("Escape closes a found place's card and gives the keyboard back to the search box (outpost-6og7)", async ({ page }) => {
    await page.goto(VIEW);
    await mapAtRest(page);
    const search = page.getByRole("combobox", { name: "Search the map" });
    await search.fill("53.075 -4.06");
    await search.press("Enter");
    const card = page.getByRole("region", { name: "Position" });
    await expect(card).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(search).toBeFocused();
  });
});

test.describe("Saving a place from the keyboard at 1440 by 900", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("leaves the keyboard on the new place, not the page's start (outpost-6og7)", async ({ page }) => {
    await page.goto(VIEW);
    await mapAtRest(page);
    await page.locator(".maplibregl-canvas").focus();
    await page.keyboard.press("Shift+F10");
    await page.getByRole("menuitem", { name: "Save a place here" }).press("Enter");
    const name = page.getByRole("textbox", { name: "Name" });
    await expect(name).toBeFocused();
    await name.fill("Keyboard cairn");
    await name.press("Enter");
    await expect(page.getByText("“Keyboard cairn” is saved to your places.")).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
    await expect(page.locator(":focus")).toContainText("Keyboard cairn");
  });
});

test.describe("A message on Maps at 1440 by 900", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("stands above the readout and the credits, not over them (outpost-22bx)", async ({ page }) => {
    await page.goto(VIEW);
    await mapAtRest(page);
    await page.locator(".maplibregl-canvas").focus();
    await page.keyboard.press("Shift+F10");
    await page.getByRole("menuitem", { name: "Save a place here" }).press("Enter");
    const name = page.getByRole("textbox", { name: "Name" });
    await name.fill("Toast cairn");
    await name.press("Enter");
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: "“Toast cairn” is saved to your places." });
    await expect(toast).toBeVisible();
    // Settled where it stands (it slides in).
    await page.waitForTimeout(600);
    await picture(page, "toast-over-foot");
    const box = (await toast.boundingBox())!;
    const foot = (await page.locator("[data-map-footer]").boundingBox())!;
    expect(box.y + box.height, "the message's foot against the top of the readout and credits").toBeLessThanOrEqual(foot.y);
  });
});

test.describe("Measure and Print at 1440 by 900", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  /** Whether a card lies anywhere over the map rather than in the panel beside it. */
  const overMap = (card: Locator) =>
    card.evaluate((element) => {
      const map = document.querySelector(".outpost-touch")!.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      return box.right > map.left + 1 && box.left < map.right && box.bottom > map.top && box.top < map.bottom;
    });

  test("have their cards in the panel, leaving the map whole to act on (outpost-22bx)", async ({ page }) => {
    await page.goto(VIEW);
    await mapAtRest(page);
    const panel = page.locator(MAPS_PANEL);

    await takeUpTool(page, "Measure a distance");
    const measure = panel.locator(".outpost-map-card");
    await expect(measure).toBeVisible();
    expect(await overMap(measure)).toBe(false);
    // Three points round the centre of the map, each a press on the map, none on a card.
    const map = (await page.locator(".outpost-touch").boundingBox())!;
    const centre = { x: map.x + map.width / 2, y: map.y + map.height / 2 };
    for (const [dx, dy] of [
      [-80, 120],
      [60, 140],
      [120, 40],
    ] as const) {
      await page.mouse.click(centre.x + dx, centre.y + dy);
    }
    await expect(measure).toContainText("2 legs");
    await picture(page, "measure-in-panel");
    await page.keyboard.press("Escape");
    await expect(measure).toHaveCount(0);

    await takeUpTool(page, "Print or save as PDF");
    const print = panel.getByRole("region", { name: "Print or save as PDF" }).or(panel.locator(".outpost-map-card"));
    await expect(print.first()).toBeVisible();
    expect(await overMap(print.first())).toBe(false);
    await picture(page, "print-in-panel");
  });
});

for (const size of [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
]) {
  test.describe(`Back on Maps at ${size.width} by ${size.height}`, () => {
    test.use({ viewport: size });

    test("steps out of the task in hand before it leaves Maps (outpost-tsev)", async ({ page }) => {
      test.setTimeout(120_000);
      // Come from another screen, as a person would: Back with nothing in hand goes there.
      await page.goto("/notes");
      await expect(page.getByRole("heading", { level: 1, name: "Notes" })).toBeVisible();
      await page.goto(VIEW);
      await mapAtRest(page);
      const map = (await page.locator(".outpost-touch").boundingBox())!;
      const centre = { x: map.x + map.width / 2, y: map.y + map.height / 2 };

      for (const task of [
        { tool: "Measure a distance", card: "Measure" },
        { tool: "Print or save as PDF", card: "Print or save as PDF" },
        { tool: "Draw a route", card: null },
        { tool: "Line of sight", card: null },
      ]) {
        await takeUpTool(page, task.tool);
        const inHand = page.getByRole("button", { name: /^Tools: .*, in hand$/ });
        await expect(inHand, task.tool).toBeVisible();
        // A press on the map for the tools that take one: what Back would lose.
        if (task.tool === "Draw a route") await page.mouse.click(centre.x + 40, centre.y + 30);
        await page.goBack();
        await expect(page, `${task.tool}: still on Maps`).toHaveURL(/\/maps/);
        // A route with a point not saved asks first, as its ✕ does.
        if (task.tool === "Draw a route") await page.getByRole("button", { name: "Discard route" }).click();
        await expect(inHand, `${task.tool}: put down`).toHaveCount(0);
        if (task.card) await expect(page.getByRole("heading", { name: task.card, exact: true })).toHaveCount(0);
      }
      // Nothing in hand: Back leaves Maps, as it did.
      await page.goBack();
      await expect(page).toHaveURL(/\/notes/);
    });
  });
}

// 1280 is the middle width, a wide map under about 1,300 px, where a card at the foot reached under where messages come
// up and no spec looked (outpost-dz4h).
for (const size of [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
]) {
  test.describe(`A message over a task's card at ${size.width} by ${size.height}`, () => {
    test.use({ viewport: size });

    test("stands clear of the map's buttons and the card, and leaves a press to the map (outpost-tsev)", async ({ page }) => {
      await page.goto(VIEW);
      await mapAtRest(page);
      await page.locator(".maplibregl-canvas").focus();
      await page.keyboard.press("Shift+F10");
      await page.getByRole("menuitem", { name: "Save a place here" }).press("Enter");
      const name = page.getByRole("textbox", { name: "Name" });
      await name.fill("Toast cairn");
      await name.press("Enter");
      const toast = page.locator("[data-sonner-toast]").filter({ hasText: "“Toast cairn” is saved to your places." });
      await expect(toast).toBeVisible();
      // A task that asks for a press on the map, with its card at the foot of it while point A is chosen.
      await takeUpTool(page, "Line of sight");
      const card = page.locator(".outpost-touch .outpost-map-card").filter({ hasText: /point A|first antenna/i });
      await expect(card.first()).toBeVisible();
      await page.waitForTimeout(600);
      await picture(page, `toast-over-sight-${size.width}`);
      await expect(toast).toBeVisible();

      const crossings = await toast.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const crosses = (other: Element) => {
          const its = other.getBoundingClientRect();
          return its.width > 0 && box.left < its.right && box.right > its.left && box.top < its.bottom && box.bottom > its.top;
        };
        const named = [...document.querySelectorAll(".outpost-touch button")].filter((button) =>
          ["Layers", "Zoom in", "Zoom out", "Where I am"].includes(button.textContent?.trim() ?? ""),
        );
        const cards = [...document.querySelectorAll(".outpost-touch .outpost-map-card")];
        return [...named, ...cards].filter(crosses).map((one) => one.textContent?.trim().slice(0, 40));
      });
      expect(crossings, "what the message lies over").toEqual([]);

      // A press on its words is the map's: the element there is the map, and its close button is still its own.
      const hit = await toast.evaluate((element) => {
        const words = element.querySelector("[data-title]")!.getBoundingClientRect();
        const there = document.elementFromPoint(words.left + 8, words.top + words.height / 2);
        return there?.closest("[data-sonner-toast]") ? "the message" : (there?.className.toString() ?? "nothing");
      });
      expect(hit).toContain("maplibregl-canvas");
      expect(
        await toast.getByRole("button", { name: "Hide this message" }).evaluate((button) => getComputedStyle(button).pointerEvents),
      ).toBe("auto");
    });
  });
}

test.describe("The keyboard on a wide screen", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("reaches the map from the start of the page in four keys: Skip to content, then Skip to the map (outpost-deh2)", async ({
    page,
  }) => {
    await page.goto(VIEW);
    await mapAtRest(page);
    // The panel beside the map is open: Directions and the Maps list, some sixty stops before the map.
    await expect(page.getByRole("button", { name: "To: not chosen. Change" })).toBeVisible();
    await page.locator("body").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("button", { name: "Skip to the map" });
    await expect(skip).toBeFocused();
    // Seen while it has the keyboard: drawn over whatever is there, not under it.
    expect((await skip.boundingBox())!.width).toBeGreaterThan(40);
    expect(await pressable(skip, false)).toBe(true);
    await picture(page, "skip-to-the-map-1440");
    await page.keyboard.press("Enter");
    await expect(page.locator(".maplibregl-canvas")).toBeFocused();
    // And the map takes the keys: an arrow pans it.
    const before = await page.locator(".outpost-map").getAttribute("data-map-bounds");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => page.locator(".outpost-map").getAttribute("data-map-bounds")).not.toBe(before);
  });
});
