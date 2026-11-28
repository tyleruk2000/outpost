/**
 * Maps on a phone while browsing (docs/development/maps-redesign.md, part 2): the sheet at the
 * foot is the Maps list, whose rows lead to Places, Routes and Sun; the map's layers are behind
 * the Layers button at the end of the search bar, and its tools behind the Tools button under it.
 * The ways there, for the phone specs. Presses are clicks, which a touch screen takes as taps.
 */
import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixtures";

/** The phone's sheet at the foot of the map. */
export const MAPS_SHEET = 'section[aria-label="Maps list"]';

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Raises the lowered sheet (to half its height) and opens one of the Maps list's pages from it. */
export async function openSheetPage(page: Page, name: "Places" | "Routes" | "Sun"): Promise<Locator> {
  const sheet = page.locator(MAPS_SHEET);
  // The screen may still be drawing itself: wait for the sheet's handle before asking how high it is.
  const handle = sheet.getByRole("button", { name: /^Panel height/ });
  await expect(handle).toBeVisible({ timeout: 15_000 });
  if (/lowered/.test((await handle.getAttribute("aria-label")) ?? "")) await handle.click();
  await expect(handle).not.toHaveAttribute("aria-label", /lowered/);
  // On another page of the sheet already, or a page under one (a route's, a place's form): back to the list first.
  for (let step = 0; step < 3; step += 1) {
    // At the list already: its Sun row is there.
    if (await sheet.getByRole("button", { name: "Sun", exact: true }).isVisible()) break;
    const back = sheet.getByRole("button", { name: "Maps", exact: true });
    if (await back.isVisible()) {
      await back.click();
      break;
    }
    const up = sheet.getByRole("button", { name: /^(Routes|Places)$/ });
    if ((await up.count()) === 0 || !(await up.first().isVisible())) break;
    await up.first().click();
  }
  await sheet.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect(sheet.getByRole("button", { name: "Maps", exact: true })).toBeVisible();
  return sheet;
}

/** Opens the Layers sheet from the button at the end of the search bar. */
export async function openLayers(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Layers" });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Switches one of the map's layers on or off in the Layers sheet, and puts the sheet away. */
export async function setLayer(page: Page, name: string, on: boolean): Promise<void> {
  const sheet = await openLayers(page);
  const control = sheet.getByRole("switch", { name, exact: true });
  if ((await control.getAttribute("aria-checked")) !== String(on)) await control.click();
  await expect(control).toHaveAttribute("aria-checked", String(on));
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();
}

/** Opens the Tools sheet from the button under the search bar. */
export async function openTools(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Tools", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Tools" });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Takes up a tool from the Tools sheet by its name ("Measure a distance"); the sheet goes as it is taken up. */
export async function takeUpTool(page: Page, name: string): Promise<void> {
  const sheet = await openTools(page);
  await sheet.getByRole("button", { name: new RegExp(`^${literal(name)}`) }).click();
  await expect(sheet).toBeHidden();
}

/**
 * Finds a record in the reference layers on a phone (part 3): Find in layers is a task, taken up from the Layers sheet,
 * its field in the bar and its rows under it. Returns the list of rows for `words`.
 */
export async function findInLayers(page: Page, words: string): Promise<Locator> {
  const field = page.getByRole("searchbox", { name: "Find in layers" });
  if (!(await field.isVisible())) {
    const open = page.getByRole("dialog", { name: "Layers" });
    const layers = (await open.isVisible()) ? open : await openLayers(page);
    const row = layers.getByRole("button", { name: /^Find in layers/ });
    await row.scrollIntoViewIfNeeded();
    await row.click();
    await expect(field).toBeFocused();
  }
  await field.fill(words);
  return page.getByRole("list", { name: /^Found in the layers/ });
}
