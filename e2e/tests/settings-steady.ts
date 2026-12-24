/**
 * Settings on a cold load: once a section is on the page, nothing above it changes size.
 *
 * Its sections each ask the server for their own state. They used to be drawn at once, each with a skeleton, and
 * grew as their answers came: on a new installation the Downloads section moved down the page by 4,164 px in all
 * (2,158 of it the tools section, 891 the mesh radios). A browser with scroll anchoring keeps the place of whoever is
 * reading below (Chromium, and the WebKit these tests run, which still let it slip by 84 px); one without, as Safari
 * long was, lets what was being read jump away (found 28 Nov 2026). Now a section is drawn once those above it have
 * filled in (apps/web/src/components/settings/section-order.tsx).
 *
 * Measured by where each section starts on the page, not by where the window is, so that the check does not depend
 * on what the browser does to hide a jump from a reader.
 */
import { expect, type Page } from "@playwright/test";

/**
 * Every answer of the server's is held back, each by a time of its own between 100 and 940 ms, as on a small computer
 * that is busy. With answers as quick as this machine gives them, the sections fill in within a frame or two and a
 * fault would only show now and then.
 */
export async function slowAnswers(page: Page): Promise<void> {
  await page.route("**/api/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    // The stream of live events is not an answer anything waits for.
    if (route.request().method() !== "GET" || pathname === "/api/events") return route.fallback();
    let sum = 0;
    for (const letter of pathname) sum = (sum * 31 + letter.charCodeAt(0)) % 997;
    await new Promise((done) => setTimeout(done, 100 + (sum % 8) * 120));
    await route.fallback();
  });
}

interface Seen {
  /** Where the section started, from the top of the page, when it was first drawn; then the least and the most since. */
  first: number;
  least: number;
  most: number;
  /** How tall it was when first drawn. */
  height: number;
}

/** From before the page's first script: where every section of Settings that is drawn starts, at every frame. */
async function watchSections(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: Record<string, Seen> = {};
    (window as unknown as { settingsSections: Record<string, Seen> }).settingsSections = seen;
    const look = () => {
      for (const section of Array.from(document.querySelectorAll<HTMLElement>("main section[id]"))) {
        // One kept out of sight until those above it have filled in has no box.
        if (section.getClientRects().length === 0) continue;
        const box = section.getBoundingClientRect();
        const top = box.top + window.scrollY;
        const known = seen[section.id];
        if (known) {
          known.least = Math.min(known.least, top);
          known.most = Math.max(known.most, top);
        } else {
          seen[section.id] = { first: top, least: top, most: top, height: box.height };
        }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

export async function settingsHoldsStill(page: Page): Promise<void> {
  await slowAnswers(page);
  await watchSections(page);
  await page.goto("/settings");
  const main = page.getByRole("main");
  // Whole: the last section is drawn and nothing in the screen is still a skeleton.
  await expect(main.locator("section#about")).toBeVisible({ timeout: 20_000 });
  await expect(main.locator(".skeleton")).toHaveCount(0, { timeout: 20_000 });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

  const seen = await page.evaluate(() => (window as unknown as { settingsSections: Record<string, Seen> }).settingsSections);
  const names = Object.keys(seen);
  // The sections that ask the server for something, and some after them that ask for nothing.
  for (const id of ["appearance", "semantic", "tools", "backup", "export", "mesh", "receivers", "downloads", "indexing", "maps", "about"]) {
    expect(names, `the ${id} section was drawn`).toContain(id);
  }
  // Each stayed where it was first drawn, to within a pixel of rounding.
  const moved = names
    .filter((id) => seen[id]!.most - seen[id]!.least > 2)
    .map(
      (id) =>
        `${id}: first drawn at ${Math.round(seen[id]!.first)} px, then between ${Math.round(seen[id]!.least)} and ${Math.round(seen[id]!.most)}`,
    );
  expect(moved, "sections that moved after they were drawn, because something above them changed size").toEqual([]);
}
