/**
 * Encryption at the narrowest phone with the largest text (a root of 24 px): a field given a least width in rem
 * grows with the text, and at 14rem it was wider than the screen, pushing the By hand tab sideways.
 */
import { api, expect, test, watchForErrors } from "./fixtures";

const overflow = (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("encryption at 320 px with the largest text", () => {
  test.use({ viewport: { width: 320, height: 568 } });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("outpost.textSize", "largest"));
  });

  test("every tab fits the screen, By hand included", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/encryption");
    await expect(page.getByRole("heading", { name: "Encryption", level: 1 })).toBeVisible();
    for (const tab of ["Keys", "Text", "Files", "By hand"]) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(page.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
      expect(await overflow(page), `${tab} tab`).toBeLessThanOrEqual(1);
    }
    const cipher = await page.getByRole("combobox", { name: "Cipher" }).boundingBox();
    expect(cipher!.x + cipher!.width).toBeLessThanOrEqual(320);
    expect(errors).toEqual([]);
  });

  test("an encrypted page's passphrase field fits the screen", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/");
    const created = await api(page, "POST", "/api/notes", {
      title: "Narrow lock",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Under the third stone." }] }] },
    });
    const id = created.note.id as string;
    try {
      await page.goto(`/notes/${id}`);
      await expect(page.getByText("Under the third stone.")).toBeVisible();
      await page.getByRole("button", { name: "Page actions" }).click();
      await page.getByRole("menuitem", { name: "Encrypt this page…" }).click();
      const dialog = page.getByRole("dialog", { name: "Encrypt “Narrow lock”?" });
      await dialog.getByRole("button", { name: "Suggest one" }).click();
      await dialog.getByRole("button", { name: "Encrypt this page" }).click();
      await expect(page.getByRole("heading", { name: "This page is encrypted" })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByLabel("Passphrase for this page")).toBeVisible();
      expect(await overflow(page)).toBeLessThanOrEqual(1);
      expect(errors).toEqual([]);
    } finally {
      await page.request.delete(`/api/notes/${id}`, { headers: { "X-Outpost-Request": "1" } });
      await page.request.delete(`/api/notes/${id}?permanent=1`, { headers: { "X-Outpost-Request": "1" } });
    }
  });
});
