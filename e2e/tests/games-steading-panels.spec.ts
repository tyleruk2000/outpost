/**
 * The Steading's panels under the map on a wide screen, two to a row: each keeps its words under
 * its heading. Before 26 December 2026 a panel beside a taller one (the Ledger beside Households,
 * Trade beside Power) was stretched to its height, and the room was shared out between its lines,
 * leaving blank bands under the heading and above the table.
 */
import { api, expect, test, watchForErrors } from "./fixtures";

test("the Steading's Ledger and Trade keep their words under their headings beside taller panels", async ({ page }) => {
  const errors = watchForErrors(page);
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.goto("/games/steading");
  await api(page, "DELETE", "/api/games/steading");
  await page.reload();
  await page.getByRole("textbox", { name: "Seed" }).fill("outpost-tests-1");
  await page.getByRole("button", { name: "Found the settlement" }).click();
  await expect(page.getByText("outpost-tests-1", { exact: true })).toBeVisible();

  for (const name of ["Ledger", "Trade"]) {
    const heading = page.getByRole("heading", { level: 2, name, exact: true });
    // From the heading's top to the first thing under it: a line of the heading and the section's gap, not a band.
    const { gap, line } = await heading.evaluate((el) => {
      const next = el.nextElementSibling as HTMLElement;
      return {
        gap: next.getBoundingClientRect().top - el.getBoundingClientRect().top,
        line: Number.parseFloat(getComputedStyle(el).lineHeight),
      };
    });
    expect(gap, `under ${name}`).toBeLessThanOrEqual(line + 16);
  }
  await api(page, "DELETE", "/api/games/steading");
  expect(errors).toEqual([]);
});
