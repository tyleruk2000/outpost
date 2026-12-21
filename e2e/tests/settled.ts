/**
 * Waits for things the page really does, in place of a sleep "to let it settle".
 */
import type { Page } from "@playwright/test";

/**
 * Waits until nothing on the page is part-way through a CSS animation or transition: a sheet
 * sliding up, a dialog fading in, a message coming up. The browser says when each one ends, so
 * this takes as long as the movement does and no longer. Ones that never end (a spinner) are
 * not waited for, and one that is cancelled counts as over.
 *
 * It knows nothing of movement made by a script: the map's camera is one, and is waited for by
 * the map's own `data-map-idle`.
 */
export async function motionOver(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const ending = document
      .getAnimations()
      .filter((one) => one.playState === "running" && Number.isFinite(Number(one.effect?.getComputedTiming().endTime)));
    await Promise.allSettled(ending.map((one) => one.finished));
  });
}
