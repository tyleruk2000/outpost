/**
 * Waits for things the page really does, in place of a sleep "to let it settle".
 */
import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Waits until nothing on the page is part-way through a CSS animation or transition: a sheet
 * sliding up, a dialog fading in, a message coming up. The browser says when each one ends, so
 * this takes as long as the movement does and no longer. Ones that never end (a spinner) are
 * not waited for, and one that is cancelled counts as over.
 *
 * It knows nothing of movement made by a script: the map's camera is one, and is waited for by
 * `mapAtRest`.
 */
export async function motionOver(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const ending = document
      .getAnimations()
      .filter((one) => one.playState === "running" && Number.isFinite(Number(one.effect?.getComputedTiming().endTime)));
    await Promise.allSettled(ending.map((one) => one.finished));
  });
}

/**
 * Waits until the map is at rest: its camera has settled (`data-map-camera`, set by the map's engine once the last
 * move has ended and none is owed), it has drawn what that view needs (`data-map-idle`), no sheet is part-way through
 * a slide (`data-settled="false"`), and no CSS movement is under way. Each is checked again two frames on, so that a
 * move set off by what was just pressed (a fit run from an effect) has had its turn to begin.
 */
export async function mapAtRest(page: Page, timeout = 20_000): Promise<void> {
  // The map's first drawing on a page is the longest wait of all: its shaders compiled (in software, in a test's
  // browser), every tile of the view decoded in its workers, the labels' glyphs fetched and placed. It is work for the
  // processor and grows with the machine's load: 10 to 15 s with forty busy processes, past 20 s at a hundred, against
  // well under 5 s for any settle after it. So until the map has once been at rest (the bounds it writes then), it has
  // three times as long, and only for that.
  const first = await page.evaluate(() => !document.querySelector<HTMLElement>(".outpost-map")?.dataset.mapBounds);
  if (first) await page.locator('.outpost-map[data-map-idle="true"]').waitFor({ state: "attached", timeout: timeout * 3 });
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
          const still = () => {
            const map = document.querySelector<HTMLElement>(".outpost-map");
            if (!map) return "no map";
            if (map.dataset.mapCamera !== "settled") return "camera moving";
            if (map.dataset.mapIdle !== "true") return "map drawing";
            if (document.querySelector('[data-settled="false"]')) return "sheet sliding";
            return "at rest";
          };
          if (still() !== "at rest") return still();
          await frame();
          await frame();
          return still();
        }),
      { timeout, intervals: [50, 100, 250] },
    )
    .toBe("at rest");
  await motionOver(page);
}

/**
 * Waits until what is about to be pressed stands still: the same box two frames running. A press on something still
 * sliding into place lands where it was, not where it is going.
 */
export async function steady(target: Locator, timeout = 10_000): Promise<void> {
  await target.waitFor({ state: "visible", timeout });
  await expect
    .poll(
      () =>
        target.evaluate(async (element) => {
          const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
          const box = () => JSON.stringify(element.getBoundingClientRect());
          const before = box();
          await frame();
          await frame();
          return before === box();
        }),
      { timeout, intervals: [50, 100, 250] },
    )
    .toBe(true);
}

/**
 * Waits until the page has laid itself out: the fonts it asked for are loaded, and the page's size and the box of
 * each of `boxes` (the page's main region by default) are the same two frames running, so that whatever a screen
 * measures and draws again (a ResizeObserver, a layout effect) has had its turn; then no CSS movement is under way.
 * For after something that changes the layout at once (a text size, a face, a theme), or once a screen has filled in.
 */
export async function laidOut(page: Page, boxes = "#content, main", timeout = 15_000): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async (selector) => {
          await document.fonts.ready;
          const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
          const measure = () =>
            JSON.stringify([
              document.documentElement.scrollWidth,
              document.documentElement.scrollHeight,
              [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect()),
            ]);
          const before = measure();
          await frame();
          await frame();
          return before === measure();
        }, boxes),
      { timeout, intervals: [50, 100, 250] },
    )
    .toBe(true);
  await motionOver(page);
}
