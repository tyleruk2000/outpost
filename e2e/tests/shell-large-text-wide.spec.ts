/**
 * The sidebar on a wide window with larger text: no more than 22% of the window, and every name in it still
 * whole. At Largest it took 384 px of 1280, and 512 px with the text at 200%.
 */
import { expect, test } from "./fixtures";

for (const [step, root] of [
  ["largest", null],
  ["200%", 32],
] as const) {
  test(`the sidebar keeps to its share of a 1280 px window with the text ${step}, its names whole`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    if (root)
      await page.addInitScript((size) => {
        const apply = () => document.documentElement.style.setProperty("font-size", `${size}px`, "important");
        if (document.documentElement) apply();
        document.addEventListener("DOMContentLoaded", apply);
      }, root);
    else await page.addInitScript(() => localStorage.setItem("outpost.textSize", "largest"));
    await page.goto("/settings");
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    const sidebar = await page.locator('aside[aria-label="Main"]').boundingBox();
    expect(sidebar!.width).toBeLessThanOrEqual(Math.ceil(1280 * 0.22));
    const cut = await page
      .locator('aside[aria-label="Main"] nav li > div > a > span, aside[aria-label="Main"] nav a[data-child] > span')
      .evaluateAll((spans) => spans.filter((span) => span.scrollWidth > span.clientWidth + 1).map((span) => span.textContent));
    expect(cut).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

for (const width of [1024, 1280]) {
  test(`the sidebar's names break between words, or where a long word is marked, never mid-word, on a ${width} px window at the largest text`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.addInitScript(() => localStorage.setItem("outpost.textSize", "largest"));
    await page.goto("/prepare");
    await expect(page.getByRole("heading", { level: 1, name: "Preparedness" })).toBeVisible();
    // The screens under Preparedness are open, so their longer names ("Nuclear preparedness") are measured too.
    // A line that ends inside one run of letters is a word cut where it happened to meet the edge: "Preparednes / s".
    const cut = await page
      .locator('aside[aria-label="Main"] nav li > div > a > span, aside[aria-label="Main"] nav a[data-child] > span')
      .evaluateAll((spans) =>
        spans.flatMap((span) => {
          const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
          const found: string[] = [];
          for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
            const text = node.data;
            const range = document.createRange();
            let top: number | null = null;
            for (let index = 0; index < text.length; index++) {
              range.setStart(node, index);
              range.setEnd(node, index + 1);
              const rect = range.getClientRects()[0];
              if (!rect) continue;
              if (top !== null && rect.top > top + 2 && text[index - 1] !== " " && text[index] !== " ")
                found.push(`${span.textContent}: "${text.slice(0, index)} / ${text.slice(index)}"`);
              top = rect.top;
            }
          }
          return found;
        }),
      );
    expect(cut).toEqual([]);
  });
}
