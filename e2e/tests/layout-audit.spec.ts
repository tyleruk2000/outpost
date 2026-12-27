/**
 * The layout audit, held to two small pages of its own: words that run round a button floated in their corner
 * are not under it, and words a button is set down on top of are.
 */
import { expect, test } from "@playwright/test";
import { auditLayout } from "./layout-audit";

const page_ = (button: string) => `<!doctype html><html><body style="margin:0;font:16px/1.5 sans-serif">
  <div style="position:relative;width:260px;padding:10px">
    <span style="float:right;width:44px;height:44px"></span>
    <p style="margin:0">New to the map? Short steps for finding a place, reading the height and grid reference, printing, and line of sight.</p>
    <button aria-label="Put it away" style="position:absolute;${button};width:44px;height:44px"></button>
  </div></body></html>`;

test("the audit reads text a line at a time: round a floated button is not under it, beneath one is", async ({ page }) => {
  await page.setContent(page_("top:10px;right:10px"));
  const round = await page.evaluate(auditLayout, {});
  expect(round.filter((finding) => finding.kind === "overlap")).toEqual([]);

  await page.setContent(page_("top:40px;left:60px"));
  const under = await page.evaluate(auditLayout, {});
  expect(under.filter((finding) => finding.kind === "overlap").map((finding) => finding.what)).toEqual([
    expect.stringContaining("Put it away"),
  ]);
});
