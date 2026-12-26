/**
 * Help's pages for developers on a 390 px phone with the root text at 32 px (200%): folded
 * away on /help, so the walk to every screen never opens them. Their paths (a file's name
 * as a link, "In the repository as docs/development/…") wrap rather than run off the screen.
 */
import type { Page } from "@playwright/test";
import { expect, test, watchForErrors } from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

/** What reaches past the right of the screen inside the page, as in radio-large-text.mobile.spec.ts. */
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

test("Help's pages for developers fit a phone with the root text at 32 px", async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watchForErrors(page);
  await page.addInitScript(() => {
    const apply = () => document.documentElement.style.setProperty("font-size", "32px", "important");
    if (document.documentElement) apply();
    document.addEventListener("DOMContentLoaded", apply);
  });
  await page.goto("/help");
  await page.getByText(/^For developers: \d+ pages$/).click();
  const developers = page.locator("main details[open] a");
  await expect(developers.first()).toBeVisible();
  expect(await tooWide(page), "/help, its pages for developers open").toEqual([]);
  const addresses = await developers.evaluateAll((links) => links.map((link) => link.getAttribute("href")!));
  expect(addresses.length).toBeGreaterThan(10);
  for (const address of addresses) {
    await page.goto(address);
    await expect(page.locator("main h1").first()).toBeVisible();
    expect(await tooWide(page), `${address} at 32 px`).toEqual([]);
  }
  expect(errors).toEqual([]);
});

test.describe("a screen's quick start line on a 320 px phone with the largest text", () => {
  test.use({ viewport: { width: 320, height: 568 } });

  test("reads as a paragraph, not a word or two to a line beside its icon and its close button", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.addInitScript(() => localStorage.setItem("outpost.textSize", "largest"));
    await page.goto("/radio");
    const line = page.getByRole("complementary", { name: "Quick start" });
    await expect(line).toBeVisible();
    // How wide the words run, against the line's own width: 102 px of 260 (a word or two a line) beside the icon and the button.
    const share = await line.evaluate((aside) => {
      const range = document.createRange();
      range.selectNodeContents(aside.querySelector("p")!);
      const lines = new Map<number, { left: number; right: number }>();
      for (const rect of range.getClientRects()) {
        if (rect.width < 1) continue;
        const top = Math.round(rect.top);
        const seen = lines.get(top);
        lines.set(top, { left: Math.min(seen?.left ?? rect.left, rect.left), right: Math.max(seen?.right ?? rect.right, rect.right) });
      }
      const widest = Math.max(...[...lines.values()].map((each) => each.right - each.left));
      return widest / aside.getBoundingClientRect().width;
    });
    expect(share).toBeGreaterThanOrEqual(0.7);
    await expect(line.getByRole("button", { name: "Put the quick start away" })).toBeVisible();
    expect(await tooWide(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
});
