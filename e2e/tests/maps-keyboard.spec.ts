/**
 * The Maps screen without a pointer, and what a screen reader is told there. A map canvas cannot be
 * used by a keyboard or a screen reader by its nature, so every action on it has another way in:
 * the point is the centre of the map, which the cross marks, and the keys say so in the map's name.
 * Found in the usability and accessibility study of November 2026.
 */
import type { Page } from "@playwright/test";
import { CHANNEL_TRIP } from "../../apps/web/src/features/maps/road-route/test-route.ts";
import { accessibilityFindings } from "./a11y";
import { api, expect, test, watchForErrors } from "./fixtures";
import { CENTRE, installTestMaps, removeTestMaps } from "./map-fixture";
import { MAPS_PANEL, openLayers, openPanelPage, openTools, takeUpTool } from "./maps-phone";

const VIEW = `/maps?lat=${CENTRE.lat}&lon=${CENTRE.lon}&z=12`;

async function open(page: Page) {
  await page.goto(VIEW);
  await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible({ timeout: 20_000 });
}

const focusOnMap = (page: Page) => page.locator(".maplibregl-canvas").focus();

/** The sun's times under the readout and the magnetic line beside them do not lie over each other, and no word is cut. */
async function sunAndMagneticApart(page: Page) {
  const sun = page.locator("[data-sun-glance]");
  const magnetic = page.getByRole("link", { name: /^Magnetic / });
  await expect(sun).toBeVisible();
  const [a, b] = [(await sun.boundingBox())!, (await magnetic.boundingBox())!];
  // Where the magnetic line's longest word does not fit beside the sun times (320 px), it goes under them on a
  // line of its own: apart then means below, and whole means inside the screen.
  if (b.y >= a.y + a.height - 0.5) {
    const width = page.viewportSize()!.width;
    expect(b.x, "the magnetic line starts off the screen").toBeGreaterThanOrEqual(0);
    expect(b.x + b.width, "the magnetic line is cut off").toBeLessThanOrEqual(width + 0.5);
    return;
  }
  expect(a.x + a.width).toBeLessThanOrEqual(b.x + 0.5);
  for (const piece of await sun.locator("span.whitespace-nowrap").all()) {
    const box = (await piece.boundingBox())!;
    expect(box.x + box.width, "a sun time runs under the magnetic line").toBeLessThanOrEqual(b.x + 0.5);
  }
}

test.describe("maps from the keyboard", () => {
  // Wide enough for the panel and the map beside it, the map's buttons named in one column (part 4).
  test.use({ viewport: { width: 1360, height: 900 } });
  let maps: Awaited<ReturnType<typeof installTestMaps>> | undefined;
  test.beforeEach(async ({ page }) => {
    maps = await installTestMaps(page);
  });
  test.afterEach(async ({ page }) => {
    await removeTestMaps(page, maps);
  });

  test("Shift F10 on the map opens the menu for the centre, and its radio range and what is reachable", async ({ page }) => {
    const errors = watchForErrors(page);
    await open(page);
    const map = page.locator(".maplibregl-canvas");
    await expect(map).toHaveAccessibleName(/Shift F10 opens the menu for the point at the centre/);
    await focusOnMap(page);
    await page.keyboard.press("Shift+F10");
    const menu = page.getByRole("menu", { name: "At this point" });
    await expect(menu).toBeVisible();
    await expect(menu.getByText("53.07000, -4.07000")).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Save a place here" })).toBeFocused();
    // Escape gives the keyboard back to the map.
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(map).toBeFocused();

    await page.keyboard.press("Shift+F10");
    // One entry for what is reachable, on foot over the terrain as well as by car or bicycle.
    await expect(menu.getByRole("menuitem", { name: "How far on foot from here" })).toHaveCount(0);
    await menu.getByRole("menuitem", { name: "Reachable from here" }).press("Enter");
    await expect(page.getByRole("heading", { name: "Reachable from here", level: 2 })).toBeVisible();
    await page.getByRole("button", { name: "Stop showing what is reachable" }).click();

    await focusOnMap(page);
    await page.keyboard.press("Shift+F10");
    await menu.getByRole("menuitem", { name: "Estimated radio range from here" }).press("Enter");
    await expect(page.getByRole("region", { name: "Estimated radio range" })).toBeVisible({ timeout: 15_000 });
    expect(errors).toEqual([]);
  });

  test("measuring and saving a place take the centre from a button or from Enter, and each point is said", async ({ page }) => {
    await open(page);
    await takeUpTool(page, "Measure a distance");
    const card = page.locator(".outpost-map-card").filter({ has: page.getByRole("heading", { name: "Measure" }) });
    const said = card.locator('[aria-live="polite"]').first();
    await expect(said).toContainText("set the first point");
    await card.getByRole("button", { name: "Add the centre of the map" }).click();
    await expect(said).toContainText("First point set");
    // Then Enter on the map, moved east with the arrow keys.
    await expect(page.locator(".maplibregl-canvas")).toHaveAccessibleName(/Enter adds a point at the centre/);
    await focusOnMap(page);
    for (let step = 0; step < 4; step += 1) await page.keyboard.press("ArrowRight");
    await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(said).toContainText(/\d+(\.\d+)? (m|km)/);
    await page.keyboard.press("Escape");

    await takeUpTool(page, "Save a place");
    await expect(page.locator(".maplibregl-canvas")).toHaveAccessibleName(/Enter saves a place at the centre/);
    await focusOnMap(page);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "New place" })).toBeVisible();
  });

  test("line of sight takes its ends from Enter at the centre, and the map never offers a menu a tool has put away", async ({ page }) => {
    const errors = watchForErrors(page);
    await open(page);
    const map = page.locator(".maplibregl-canvas");
    await takeUpTool(page, "Line of sight");
    const panel = page.getByRole("region", { name: "Line of sight" });
    // Shift F10 opens the map's menu only while browsing: with a tool in hand the map's name had still said it did.
    await expect(map).toHaveAccessibleName(/Enter puts point A at the centre/);
    await expect(map).not.toHaveAccessibleName(/Shift F10/);
    await focusOnMap(page);
    await page.keyboard.press("Enter");
    await expect(panel.getByText("53.07000, -4.07000")).toBeVisible();
    await expect(map).toHaveAccessibleName(/Enter puts point B at the centre/);
    for (let step = 0; step < 4; step += 1) await page.keyboard.press("ArrowRight");
    await expect(page.locator('.outpost-map[data-map-idle="true"]')).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(panel.getByText(/^A to B 90° E \(true\)$/)).toBeVisible();
    // Both ends chosen, Enter has nothing to put down, and the name says nothing of it.
    await expect(map).not.toHaveAccessibleName(/Enter|Shift F10/);
    await panel.getByRole("button", { name: "Done" }).click();

    await takeUpTool(page, "Find where you are from bearings");
    await expect(map).not.toHaveAccessibleName(/Shift F10/);
    await page.getByRole("button", { name: "Stop finding where you are" }).click();
    await expect(map).toHaveAccessibleName(/Shift F10 opens the menu for the point at the centre/);
    expect(errors).toEqual([]);
  });

  test("a search result chosen from the keyboard gives its card the keyboard", async ({ page }) => {
    await open(page);
    const search = page.getByLabel("Search the map");
    await search.fill("53.08, -4.06");
    await expect(page.getByRole("option").first()).toBeVisible();
    await search.press("Enter");
    // A position's card is titled Position (outpost-1f3k), its coordinates on the line under the title.
    const card = page.getByRole("region", { name: "Position" });
    await expect(card).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(card.getByRole("button", { name: "Remove this pin" })).toBeFocused();
  });

  test("cards have close buttons of 24 px, stay on the map together, and pass the automated check", async ({ page }) => {
    await open(page);
    // The pin of a search result is named and is an image (a div may not carry a name).
    await page.getByLabel("Search the map").fill("53.08, -4.06");
    await expect(page.getByRole("option").first()).toBeVisible();
    await page.getByLabel("Search the map").press("Enter");
    await expect(page.locator(".outpost-pin")).toHaveAttribute("role", "img");
    expect(await accessibilityFindings(page, "/maps", "light")).toEqual([]);
    await page.getByRole("button", { name: "Remove this pin" }).click();

    // A recording's card and a tool's card at once: both on the map, below the search box.
    await takeUpTool(page, "Record a track");
    await takeUpTool(page, "Find where you are from bearings");
    const searchBox = (await page.getByLabel("Search the map").boundingBox())!;
    for (const name of ["Record a track", "Find where you are from bearings"]) {
      const heading = page.getByRole("heading", { name, level: 2 });
      await expect(heading).toBeInViewport({ ratio: 1 });
      expect((await heading.boundingBox())!.y).toBeGreaterThan(searchBox.y + searchBox.height);
    }
    const close = page.getByRole("button", { name: "Stop finding where you are" });
    const box = (await close.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);
    await close.click();
    // Escape in the recording's card closes it, as it does a tool's.
    await page.getByRole("region", { name: "Record a track" }).getByRole("button", { name: "Start recording" }).focus();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "Record a track" })).toHaveCount(0);

    // Line of sight: its points are a list of terms that holds only terms and definitions.
    await takeUpTool(page, "Line of sight");
    await page.getByRole("button", { name: "Use the centre of the map" }).click();
    expect(await accessibilityFindings(page, "/maps", "light")).toEqual([]);
  });

  test("what opens in the panel in place of what had the keyboard takes it: a place or a route found or listed, and Hide and Show", async ({
    page,
  }) => {
    const { marker } = await api(page, "POST", "/api/maps/markers", { name: "Keyboard hut", lat: CENTRE.lat + 0.004, lon: CENTRE.lon });
    const { track } = await api(page, "POST", "/api/maps/tracks", {
      name: "Keyboard walk",
      points: [
        { lat: CENTRE.lat, lon: CENTRE.lon },
        { lat: CENTRE.lat + 0.01, lon: CENTRE.lon + 0.01 },
      ],
    });
    try {
      const errors = watchForErrors(page);
      await open(page);
      const panel = page.locator(MAPS_PANEL);
      const search = page.getByLabel("Search the map");
      // A saved place chosen from the search box: its form in the panel, the list it was chosen from gone with the
      // search box's keyboard. It fell to the page, and Tab started again at the top of the app.
      await search.fill("Keyboard hut");
      await expect(page.getByRole("option", { name: /^Keyboard hut/ })).toBeVisible();
      await search.press("Enter");
      const toPlaces = panel.getByRole("button", { name: "Places", exact: true });
      await expect(toPlaces).toBeFocused();
      // Its way back, from the keyboard, to Places; and a row of Places pressed with Enter, which goes as the form comes.
      await page.keyboard.press("Enter");
      const row = panel.getByRole("button", { name: /^Keyboard hut/ });
      await row.press("Enter");
      await expect(toPlaces).toBeFocused();
      await page.keyboard.press("Enter");
      // A saved route chosen from the search box: its page in the panel.
      await search.fill("Keyboard walk");
      await expect(page.getByRole("option", { name: /^Keyboard walk/ })).toBeVisible();
      await search.press("Enter");
      await expect(panel.getByRole("button", { name: "Routes", exact: true })).toBeFocused();
      // The panel's Hide and Show each take their own button away: the other one has the keyboard.
      await panel.getByRole("button", { name: "Hide this panel" }).press("Enter");
      await expect(panel).toHaveCount(0);
      const show = page.getByRole("button", { name: "Show places, routes and offline maps" });
      await expect(show).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(panel.getByRole("button", { name: "Hide this panel" })).toBeFocused();
      expect(errors).toEqual([]);
    } finally {
      await api(page, "DELETE", `/api/maps/markers/${marker.id}`);
      await api(page, "DELETE", `/api/maps/tracks/${track.id}`);
    }
  });

  test("a saved drive and Find a route opened from Routes with the keyboard take it in the panel", async ({ page }) => {
    const road = (await api(page, "POST", "/api/roads/routes", { name: "Keyboard drive", route: CHANNEL_TRIP })).id;
    try {
      const errors = watchForErrors(page);
      await open(page);
      const panel = page.locator(MAPS_PANEL);
      const routes = await openPanelPage(page, "Routes");
      // A drive saved from Directions: its page, by its way back.
      await routes.getByRole("button", { name: /^Keyboard drive/ }).press("Enter");
      const toRoutes = panel.getByRole("button", { name: "Routes", exact: true });
      await expect(toRoutes).toBeFocused();
      await page.keyboard.press("Enter");
      // Find a route: its field, once the servers it can ask have been read and it is there.
      await panel.getByRole("button", { name: "Find a route" }).press("Enter");
      await expect(panel.getByRole("textbox", { name: /^Name of the route/ })).toBeFocused();
      expect(errors).toEqual([]);
    } finally {
      await api(page, "DELETE", `/api/roads/routes/${road}`);
    }
  });

  test("what takes the place of the button pressed has the keyboard, not the page", async ({ page }) => {
    await open(page);
    // Offline maps is a page of the Layers popover; Draw an area puts the popover away for its card on the map.
    const layers = await openLayers(page);
    await layers.getByRole("button", { name: /^Offline maps/ }).press("Enter");
    await page.getByRole("dialog", { name: "Offline maps" }).getByRole("button", { name: "Draw an area" }).press("Enter");
    // The card that takes the place of the popover has the keyboard, named by its heading.
    await expect(page.getByRole("region", { name: "Draw an area" })).toBeFocused();
    await page.getByRole("button", { name: "Stop drawing" }).first().click();
    // Keeping the places on this computer: the button is busy a moment, and keeps the keyboard through it.
    const { marker } = await api(page, "POST", "/api/maps/markers", { name: "Kept hut", lat: CENTRE.lat, lon: CENTRE.lon });
    try {
      await openPanelPage(page, "Places");
      await page.getByRole("button", { name: /^Keep on this/ }).press("Enter");
      await expect(page.getByRole("button", { name: /^Remove from this/ })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("button", { name: /^Keep on this/ })).toBeFocused();
    } finally {
      await api(page, "DELETE", `/api/maps/markers/${marker.id}`);
    }
  });
});

test.describe("the map's layout on a wide screen", () => {
  test.use({ viewport: { width: 1360, height: 900 } });
  let maps: Awaited<ReturnType<typeof installTestMaps>> | undefined;
  test.beforeEach(async ({ page }) => {
    maps = await installTestMaps(page);
  });
  test.afterEach(async ({ page }) => {
    await removeTestMaps(page, maps);
  });

  test("with room, the whole column of named buttons; and messages come up clear of it", async ({ page }) => {
    await open(page);
    await expect(page.locator(".outpost-touch")).not.toHaveAttribute("data-compact");
    await expect(page.getByRole("button", { name: "More map tools" })).toHaveCount(0);
    // Every button over the map with its name: Layers, Tools, Where I am, the zooms; no column of icons.
    for (const [name, word] of [
      ["Layers", "Layers"],
      ["Tools", "Tools"],
      ["Show where I am", "Where I am"],
      ["Zoom in", "Zoom in"],
      ["Zoom out", "Zoom out"],
    ] as const) {
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toBeInViewport({ ratio: 1 });
      await expect(button).toContainText(word);
    }
    await expect(page.getByRole("button", { name: "Measure a distance" })).toHaveCount(0);
    // Satellite with nothing downloaded says what to get, in a message: to the left of the column, not over it.
    const layers = await openLayers(page);
    await layers.getByRole("switch", { name: "Satellite imagery" }).click();
    await layers.getByRole("button", { name: "Done" }).click();
    const toast = page.locator("[data-sonner-toast]").first();
    await expect(toast).toBeVisible();
    const column = (await page.getByRole("button", { name: "Zoom in" }).boundingBox())!;
    const message = (await toast.boundingBox())!;
    expect(message.x + message.width).toBeLessThanOrEqual(column.x);
  });

  test("too narrow for the wide layout, the phone's: the named buttons, the card in hand docked at the foot", async ({ page }) => {
    // The panel open beside a 1024 px window leaves a map under 30rem wide.
    await page.setViewportSize({ width: 1024, height: 768 });
    await open(page);
    await expect(page.locator(".outpost-touch")).toHaveAttribute("data-compact", "");
    const tools = page.getByRole("button", { name: "Tools", exact: true });
    await expect(tools).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "More map tools" })).toHaveCount(0);
    await takeUpTool(page, "Line of sight");
    const card = page.locator(".outpost-furniture-dock > .outpost-map-card");
    await expect(card.getByRole("heading", { name: "Line of sight" })).toBeVisible();
    // Docked: on the map's foot, across its width. Measured once it has come to rest: the dock slides up into place
    // (maps.css, outpost-dock-in), and a fast computer has the heading on screen before it has arrived.
    const area = (await page.locator(".outpost-touch").boundingBox())!;
    await expect
      .poll(async () => {
        const box = (await card.boundingBox())!;
        return Math.abs(box.y + box.height - (area.y + area.height));
      })
      .toBeLessThanOrEqual(1);
    const box = (await card.boundingBox())!;
    expect(box.width).toBeGreaterThan(area.width - 2);
  });

  test("with the largest text, the panel starts hidden rather than leave the map too narrow for the wide layout", async ({ page }) => {
    await page.addInitScript(() => {
      const apply = () => document.documentElement.style.setProperty("font-size", "24px", "important");
      if (document.documentElement) apply();
      document.addEventListener("DOMContentLoaded", apply);
    });
    await open(page);
    // The panel beside it would have left the map under 30rem wide: it is put away once, and the map keeps its wide
    // layout, its buttons and readout clear of each other (outpost-22bx).
    await expect(page.locator(MAPS_PANEL)).toHaveCount(0);
    await expect(page.locator(".outpost-touch")).not.toHaveAttribute("data-compact");
    await expect(page.getByRole("button", { name: "Tools", exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Layers", exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByLabel("Search the map")).toBeInViewport({ ratio: 1 });
    await sunAndMagneticApart(page);
  });

  test("with the largest text on a short screen, the panel opened again: the column of buttons scrolls, its icons whole", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 660 });
    await page.addInitScript(() => {
      const apply = () => document.documentElement.style.setProperty("font-size", "24px", "important");
      if (document.documentElement) apply();
      document.addEventListener("DOMContentLoaded", apply);
    });
    await open(page);
    await page.getByRole("button", { name: "Show places, routes and offline maps" }).click();
    await expect(page.locator(MAPS_PANEL)).toBeVisible();
    // The column is taller than the room it has: the buttons kept their height and the column scrolled, rather than
    // each button being squeezed until its icon was a few pixels high.
    for (const name of ["Layers", "Tools", "Show where I am", "Zoom in", "Zoom out"]) {
      const button = page.getByRole("button", { name, exact: true });
      // Where I am is drawn again as the map learns whether a position can be asked for: tried again until it holds.
      await expect(async () => {
        await button.scrollIntoViewIfNeeded({ timeout: 1000 });
        const icon = (await button.locator("svg").boundingBox())!;
        expect(Math.round(icon.height), `the icon of ${name}`).toBe(Math.round(icon.width));
        await expect(button, name).toBeInViewport({ ratio: 0.95, timeout: 1000 });
      }).toPass({ timeout: 8000 });
    }
  });

  test("choosing the night style says it is dim on purpose, and offers the readable one", async ({ page }) => {
    await open(page);
    const layers = await openLayers(page);
    await layers.getByRole("radio", { name: "Night (red)" }).click();
    await layers.getByRole("button", { name: "Done" }).click();
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: "dim on purpose" });
    await expect(toast).toContainText("High contrast");
    await toast.getByRole("button", { name: "Use High contrast" }).click();
    await expect((await openLayers(page)).getByRole("radio", { name: "High contrast" })).toBeChecked();
  });
});

test.describe("map credits", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the button that shows them all is named by the words it shows", async ({ page }) => {
    const maps = await installTestMaps(page);
    try {
      await open(page);
      const more = page.locator(".outpost-credits-more");
      const shows = ((await more.textContent()) ?? "").trim();
      await expect(more).toHaveAccessibleName(new RegExp(`^${shows}: show all \\d+ map credits$`));
    } finally {
      await removeTestMaps(page, maps);
    }
  });
});

test.describe("the sheet of every tool on the narrowest phone", () => {
  test.use({ viewport: { width: 320, height: 568 } });
  test("is wholly on the screen", async ({ page }) => {
    const maps = await installTestMaps(page);
    try {
      await open(page);
      await sunAndMagneticApart(page);
      const menu = await openTools(page);
      const box = (await menu.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
    } finally {
      await removeTestMaps(page, maps);
    }
  });
});
