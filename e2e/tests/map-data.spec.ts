/**
 * Offline maps (/maps/data): reached from the Offline tab, Storage and Downloads; a small country
 * (the suite's Monaco) added through Keep a map in a few presses (found by name, Routes and
 * Nearby places ticked, the size asked of the suite's Geofabrik stand-in on one press that reads
 * its list of regions too, the source file kept), then one row for Monaco saying where each
 * stands. A map over a year old is updated by place from the stand-in for the map source, and a
 * place is removed with ticks, its source file only when ticked. Nothing reaches the internet.
 */
import { KESWICK_BOX } from "../../apps/server/test/fixtures/layers/food-stand-in.ts";
import { accessibilityInBothThemes } from "./a11y";
import { api, expect, test, watchForErrors } from "./fixtures";
import { openLayers } from "./maps-phone";
import { removeReferencePacks } from "./reference-layers";
import { installStreets, removeStreets } from "./streets";

const filesPort = Number(process.env.OUTPOST_E2E_FILES_PORT ?? 8473);
const standIn = (build: string) => `http://127.0.0.1:${filesPort}/maps/${build}.pmtiles`;
const LUXEMBOURG: [number, number, number, number] = [5.73, 49.44, 6.53, 50.19];

type Page = import("@playwright/test").Page;

async function finished(page: Page, id: string) {
  await expect
    .poll(async () => (await api<{ download: { state: string } }>(page, "GET", `/api/downloads/${id}`)).download.state, { timeout: 30_000 })
    .toBe("completed");
}

async function removeMaps(page: Page, title: string) {
  const { collections } = await api<{ collections: Array<{ id: string; kind: string; title: string }> }>(page, "GET", "/api/collections");
  for (const collection of collections.filter((each) => each.kind === "map" && each.title === title))
    await api(page, "DELETE", `/api/collections/${collection.id}?deleteFiles=true`);
}

async function tidy(page: Page) {
  for (const network of (await api<{ networks: Array<{ id: string }> }>(page, "GET", "/api/roads/networks")).networks)
    await api(page, "DELETE", `/api/roads/networks/${network.id}`);
  await removeReferencePacks(page);
  const { collections } = await api<{ collections: Array<{ id: string; kind: string }> }>(page, "GET", "/api/collections");
  for (const collection of collections.filter((each) => each.kind === "extract"))
    await api(page, "DELETE", `/api/collections/${collection.id}?deleteFiles=true`);
}

const placeRow = (page: Page, code: string) => page.locator(`[data-place="country:${code}"]`);

test.describe("Offline maps", () => {
  test.afterEach(async ({ page }) => {
    await tidy(page);
  });

  test("is one press from the Offline tab, from Storage and from Downloads", async ({ page }) => {
    await page.goto("/maps?tab=offline");
    const link = page.getByRole("link", { name: /All offline maps/ });
    await expect(link).toBeVisible();
    // What needs the map stays: what covers the view, adding the view or an area drawn, satellite pictures, keeping the view.
    await expect(page.getByRole("region", { name: "What covers this view" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Keep a map of this view" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Draw an area" })).toBeVisible();
    // Satellite pictures are a tick of Keep a map now, said beside the one link.
    await expect(page.getByText(/satellite pictures: add, update and remove them there/)).toBeVisible();
    await expect(page.getByRole("region", { name: "Satellite imagery" })).toHaveCount(0);
    // What moved is not here twice.
    await expect(page.getByRole("heading", { name: "Add a region" })).toHaveCount(0);
    await link.click();
    await expect(page.getByRole("heading", { name: "Offline maps", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Keep a map of…" }).first()).toBeVisible();

    await page.goto("/storage");
    // One row among the kinds of content, not a table by kind: Offline maps · size · where › Manage.
    const offline = page.getByRole("row", { name: /Offline maps/ });
    await expect(offline).toBeVisible();
    await expect(page.getByRole("row", { name: /Country files|Place names|Terrain/ })).toHaveCount(0);
    await offline.getByRole("link", { name: "Manage", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Offline maps", level: 1 })).toBeVisible();

    await page.goto("/downloads");
    await page.getByRole("main").getByRole("link", { name: "Offline maps" }).first().click();
    await expect(page.getByRole("heading", { name: "Offline maps", level: 1 })).toBeVisible();
  });

  test("adds routes and nearby places for a country found by name, keeps its source file, and shows one row for it", async ({
    page,
    sealed,
  }) => {
    test.setTimeout(90_000);
    const errors = watchForErrors(page);
    await page.goto("/maps/data");
    await page.getByRole("button", { name: "Keep a map of…" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Keep a map" });
    await expect(dialog.getByRole("heading", { name: "Where?" })).toBeVisible();
    await dialog.getByLabel("Country, region or town").fill("Monaco");
    await dialog
      .getByRole("list", { name: "Places found" })
      .getByRole("button", { name: /^Monaco/ })
      .click();
    await expect(dialog.getByRole("heading", { name: "What for Monaco?" })).toBeVisible();
    // Map and Routes are ticked; for this test, routes and nearby places only.
    await dialog.getByRole("checkbox", { name: /^Map/ }).click();
    await dialog.getByRole("checkbox", { name: /Nearby places/ }).click();
    await expect(dialog.getByText(/Asks the map sources how large it is\. Nothing is downloaded yet\./)).toBeVisible();
    await dialog.getByRole("button", { name: "Check size" }).click();
    const download = dialog.getByRole("button", { name: /^Download · / });
    await expect(download).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText(/Sizes from 127\.0\.0\.1/)).toBeVisible();

    // The source file, on the main view: both choices the first time, else the remembered one in a line with Change.
    const keep = dialog.getByRole("radio", { name: /^Keep it/ });
    if (!(await keep.isVisible()))
      await dialog
        .getByRole("region", { name: "The source file" })
        .getByRole("button", { name: /^Change/ })
        .click();
    await keep.click();
    await expect(
      dialog.getByRole("radiogroup", { name: "Where to keep the source file" }).getByRole("radio", { checked: true }),
    ).toHaveCount(1);
    await download.click();
    await expect(dialog).toBeHidden();

    // One row for Monaco, its routes and nearby places ready; it opens to the days and the source file.
    // Two, not three: the street names read with the routes sit under Map, and Map is not ticked without the map itself.
    const monaco = placeRow(page, "MC");
    await expect(monaco.locator('[data-pattern="state"][data-state="ready"]')).toHaveCount(2, { timeout: 60_000 });
    await monaco.getByRole("button", { name: /^Monaco/ }).click();
    const detail = monaco.getByRole("region", { name: "Monaco in detail" });
    await expect(detail).toContainText(/roads from \d+ Nov 2026/);
    await expect(detail).toContainText(/Source file/);
    await expect(detail).toContainText(/from 21 Nov 2026/);
    const networks = (await api<{ networks: Array<{ regionId: string; extract: { kept: boolean } }> }>(page, "GET", "/api/roads/networks"))
      .networks;
    expect(networks).toEqual([expect.objectContaining({ regionId: "monaco", extract: expect.objectContaining({ kept: true }) })]);

    // Remembered: the next time the choice is said in one line on the main view, with Change; nothing is folded away.
    await page.getByRole("button", { name: "Keep a map of…" }).first().click();
    await dialog.getByLabel("Country, region or town").fill("Luxembourg");
    await dialog
      .getByRole("list", { name: "Places found" })
      .getByRole("button", { name: /^Luxembourg/ })
      .click();
    await expect(dialog.getByRole("radio", { name: /^Keep it/ })).toHaveCount(0);
    const line = dialog.getByRole("region", { name: "The source file" });
    await expect(line).toContainText(
      /^Source file: kept on .+\. Needed to add walking and cycling or update without downloading again · Change/,
    );
    await line.getByRole("button", { name: /^Change/ }).click();
    await expect(dialog.getByRole("radio", { name: /^Keep it/ })).toBeChecked();
    await page.keyboard.press("Escape");

    // Storage's row opens to Monaco with the same marks; Downloads and tasks titles the work in the same words.
    await page.goto("/storage");
    await page
      .getByRole("row", { name: /Offline maps/ })
      .getByRole("button", { name: "Offline maps" })
      .click();
    const byPlace = page.getByRole("list", { name: "Offline maps by place" });
    const there = byPlace.locator('[data-pattern="row"]').filter({ hasText: "Monaco" });
    await expect(there.locator('[data-pattern="state"][data-state="ready"]')).toHaveCount(2);
    await expect(there).toContainText("Routes");
    await page.goto("/downloads");
    // Street names are read with the routes (ticked with them), and the task says so.
    await expect(page.getByRole("main").getByText("Monaco: routes, nearby places and street names").first()).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(/Country file|Geofabrik|road network/);
    expect(errors).toEqual([]);
    expect(sealed.external).toEqual([]);
  });

  test("lists a place's nearby places kind by kind, adds one from its row and removes one on its own, wide and on a phone", async ({
    page,
    sealed,
  }, info) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    const shots = process.env.OUTPOST_E2E_OUTPUT ? `${process.env.OUTPOST_E2E_OUTPUT}/shots` : null;
    const shoot = async (name: string, locator: import("@playwright/test").Locator) => {
      // The bars fixed to the top and foot of a phone, and messages, are drawn over a tall part's picture: left out of it.
      const body = await locator.screenshot({
        style: "header, nav, [data-sonner-toaster], [data-sonner-toast] { visibility: hidden !important; }",
      });
      await info.attach(name, { body, contentType: "image/png" });
      if (shots) {
        const fs = await import("node:fs");
        fs.mkdirSync(shots, { recursive: true });
        fs.writeFileSync(`${shots}/${name}.png`, body);
      }
    };
    await page.goto("/maps/data");
    // Monaco's hospitals and food and supplies, read from its source file (kept); the world's airports from their stand-in.
    await api(page, "POST", "/api/reference/regions", {});
    await api(page, "POST", "/api/maps/data/add", { regionId: "monaco", kinds: ["places"], keep: true, layers: ["hospitals", "food"] });
    const airports = await api<{ estimateId: string }>(page, "POST", "/api/reference/estimate", {
      provider: "ourairports",
      scope: { countries: ["GB"] },
    });
    await api(page, "POST", "/api/reference/downloads", { estimateId: airports.estimateId, keys: ["airports"] });
    await expect
      .poll(async () => (await api<{ packs: unknown[] }>(page, "GET", "/api/reference/packs")).packs.length, { timeout: 60_000 })
      .toBe(2);
    await page.reload();

    const monaco = placeRow(page, "MC");
    await monaco.getByRole("button", { name: /^Monaco/ }).click();
    const detail = monaco.getByRole("region", { name: "Monaco in detail" });
    const fromFile = detail.getByRole("list", { name: "Kinds of nearby places from OpenStreetMap, read from the source file" });
    await expect(fromFile.locator('[data-kind="hospitals"]')).toContainText("Hospitals · Held");
    await expect(fromFile.locator('[data-kind="military"]')).toContainText("Military sites · Not held");
    await expect(detail).toContainText(/kinds held of 9/);
    await shoot("monaco-kinds-wide", detail);

    // Add opens Keep a map for Monaco with that kind ticked, and nothing is downloaded until asked.
    await fromFile.getByRole("button", { name: "Add shelters and assembly points for Monaco" }).click();
    const dialog = page.getByRole("dialog", { name: "Keep a map" });
    await expect(dialog.getByRole("heading", { name: "What for Monaco?" })).toBeVisible();
    await expect(dialog.getByRole("checkbox", { name: /^Nearby places/ })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: "Shelters and assembly points" })).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Removing one kind asks first, then takes it alone out of the set: hospitals stay.
    await fromFile.getByRole("button", { name: "Remove food and supplies from Monaco…" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Remove food and supplies from Monaco?" });
    await expect(confirm).toContainText(/leave the map and the lists of what is nearest/);
    await expect(confirm).toContainText(/read again from the kept source file, with no download/);
    await confirm.getByRole("button", { name: "Remove food and supplies" }).click();
    await expect(confirm).toBeHidden();
    await expect(fromFile.locator('[data-kind="food"]')).toContainText("Not held");
    await expect(fromFile.locator('[data-kind="hospitals"]')).toContainText("Held");

    // World basics, the same list: airports held, the rest to add.
    const world = page.locator('[data-place="world"]');
    await world.getByRole("button", { name: /^World basics/ }).click();
    const worldDetail = world.getByRole("region", { name: "World basics in detail" });
    await expect(worldDetail.locator('[data-kind="airports"]')).toContainText("Held");
    await expect(worldDetail.getByRole("button", { name: "Add country boundaries for World basics" })).toBeVisible();
    await shoot("world-kinds-wide", worldDetail);

    // On a phone, at large text: the same, no sideways scroll, each button a thumb high.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "125%";
    });
    await expect(fromFile).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const button = fromFile.getByRole("button", { name: "Add military sites for Monaco" });
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await shoot("monaco-kinds-phone", detail);
    await shoot("world-kinds-phone", worldDetail);
    // By keyboard: the buttons are reached in order and pressed with Enter.
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("checkbox", { name: "Military sites" })).toBeChecked();
    await page.keyboard.press("Escape");

    expect(errors).toEqual([]);
    expect(sealed.external).toEqual([]);
  });

  test("says what a part, a drawn area and the Food Standards Agency hold as theirs, never the whole country's, wide and on a phone", async ({
    page,
    sealed,
  }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    const shots = process.env.OUTPOST_E2E_OUTPUT ? `${process.env.OUTPOST_E2E_OUTPUT}/shots` : null;
    const shoot = async (name: string, locator: import("@playwright/test").Locator) => {
      if (!shots) return;
      const fs = await import("node:fs");
      fs.mkdirSync(shots, { recursive: true });
      fs.writeFileSync(
        `${shots}/${name}.png`,
        await locator.screenshot({ style: "header, nav, [data-sonner-toaster], [data-sonner-toast] { visibility: hidden !important; }" }),
      );
    };
    await page.goto("/maps/data");
    // Ohio's food and hospitals from its own source file; Keswick's food asked of the Overpass stand-in, and its
    // registered food shops of the Food Standards Agency's.
    await api(page, "POST", "/api/reference/regions", {});
    await api(page, "POST", "/api/maps/data/add", { regionId: "us/ohio", kinds: ["places"], keep: false, layers: ["food", "hospitals"] });
    for (const provider of ["osm", "fsa"]) {
      const estimate = await api<{ estimateId: string; items: Array<{ key: string }> }>(page, "POST", "/api/reference/estimate", {
        provider,
        scope: { bbox: KESWICK_BOX },
        layers: ["food"],
        ...(provider === "osm" ? { clientNameAgreed: true } : {}),
      });
      await api(page, "POST", "/api/reference/downloads", {
        estimateId: estimate.estimateId,
        keys: estimate.items.map((item) => item.key),
      });
    }
    await expect
      .poll(async () => (await api<{ packs: unknown[] }>(page, "GET", "/api/reference/packs")).packs.length, { timeout: 60_000 })
      .toBe(4);
    await page.reload();

    // The United States: food held for Ohio alone, said so, with Add for the rest and Ohio's own Remove….
    const us = placeRow(page, "US");
    await expect(us.locator('[data-pattern="state"][data-state="partly"]')).toContainText("In part");
    await us.getByRole("button", { name: /^United States/ }).click();
    const usDetail = us.getByRole("region", { name: /in detail$/ });
    const usFood = usDetail.locator('li[data-kind="food"]');
    await expect(usFood).toContainText("Food and supplies · Held for Ohio");
    await expect(usFood.getByRole("button", { name: /^Add food and supplies for United States/ })).toBeVisible();
    await expect(usFood.locator('li[data-covers="part"]')).toContainText(/^Ohio.*places/);
    await expect(usDetail).toContainText(/No kinds held for all of United States of America; 2 kinds held for less, below\./);
    await shoot("part-wide", usDetail);

    // The United Kingdom: the drawn area's food is the area's, the country's own line not held, with Add for the whole
    // country; the Agency's shops are more food and supplies for the area, listed under it, never a kind of their own.
    const uk = placeRow(page, "GB");
    await uk.getByRole("button", { name: /^United Kingdom/ }).click();
    const ukDetail = uk.getByRole("region", { name: /in detail$/ });
    const ukFood = ukDetail.locator('li[data-kind="food"]');
    await expect(ukFood).toContainText("Food and supplies · Not held");
    await expect(ukFood).toContainText("Add gets all of United Kingdom's, read from its source file.");
    await expect(ukFood).toContainText(
      "Also for an area you draw: every shop registered with its council as selling food, from the Food Standards Agency (Open Government Licence).",
    );
    const areas = ukFood.locator('li[data-covers="area"]');
    await expect(areas).toHaveCount(3);
    await expect(areas.filter({ hasText: "Food Standards Agency" })).toHaveCount(2);
    await expect(areas.filter({ hasNotText: "Food Standards Agency" })).toContainText(/^A drawn area: /);
    const shops = ukFood.locator('[data-addition="food-register"]');
    await expect(shops.getByRole("link", { name: "Draw an area for registered food shops (UK)" })).toHaveAttribute(
      "href",
      "/maps?offline=draw",
    );
    await expect(ukDetail.locator('li[data-kind="food-register"]')).toHaveCount(0);
    await expect(ukDetail.getByText("Food and supplies", { exact: true })).toHaveCount(1);
    await shoot("drawn-area-and-fsa-wide", ukDetail);

    // On a phone, at large text: no sideways scroll, each button a thumb high.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "125%";
    });
    await expect(ukFood).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const ohioRemove = usFood.getByRole("button", { name: "Remove food and supplies for Ohio from United States of America…" });
    expect((await ohioRemove.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await shops.getByRole("link", { name: /^Draw an area/ }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await shoot("part-phone", usDetail);
    await shoot("drawn-area-and-fsa-phone", ukDetail);

    // Ohio's food goes from Ohio's set alone: its hospitals stay.
    await ohioRemove.click();
    const confirm = page.getByRole("alertdialog", { name: "Remove food and supplies for Ohio from United States of America?" });
    await expect(confirm).toContainText(/Ohio's source file is downloaded again and read/);
    await confirm.getByRole("button", { name: "Remove food and supplies for Ohio" }).click();
    await expect(confirm).toBeHidden();
    await expect(usFood).toContainText("Food and supplies · Not held");
    await expect(usDetail.locator('li[data-kind="hospitals"]')).toContainText("Hospitals · Held for Ohio");

    expect(errors).toEqual([]);
    expect(sealed.external).toEqual([]);
  });

  test("from a layer held in the map's Layers, Manage lands on its line on Offline maps, the place opened and the line lit", async ({
    page,
    sealed,
  }) => {
    test.setTimeout(120_000);
    const errors = watchForErrors(page);
    const shots = process.env.OUTPOST_E2E_OUTPUT ? `${process.env.OUTPOST_E2E_OUTPUT}/shots` : null;
    const shoot = async (name: string, locator: import("@playwright/test").Locator) => {
      if (!shots) return;
      const fs = await import("node:fs");
      fs.mkdirSync(shots, { recursive: true });
      fs.writeFileSync(
        `${shots}/${name}.png`,
        await locator.screenshot({ style: "header, nav, [data-sonner-toaster], [data-sonner-toast] { visibility: hidden !important; }" }),
      );
    };
    await page.goto("/maps/data");
    // Monaco's food and supplies, hospitals and shelters, read from its source file.
    await api(page, "POST", "/api/reference/regions", {});
    await api(page, "POST", "/api/maps/data/add", {
      regionId: "monaco",
      kinds: ["places"],
      keep: false,
      layers: ["food", "hospitals", "shelters"],
    });
    await expect
      .poll(async () => (await api<{ packs: unknown[] }>(page, "GET", "/api/reference/packs")).packs.length, { timeout: 60_000 })
      .toBe(1);

    // Folded, the row says which kinds it holds.
    await page.reload();
    const monaco = placeRow(page, "MC");
    await expect(monaco.locator('[data-part="held-kinds"]')).toContainText(/Food and supplies|Hospitals|Shelters/);
    await shoot("folded-row-wide", page.getByRole("list", { name: "Places" }));

    // The map's Layers: each layer held has Manage, named for a screen reader.
    await page.goto("/maps?lat=43.73&lon=7.42&z=13");
    const layers = await openLayers(page);
    const manage = layers.getByRole("link", { name: "Manage food and supplies on Offline maps" });
    await expect(manage).toBeVisible();
    await expect(layers.getByRole("link", { name: "Manage hospitals on Offline maps" })).toBeVisible();
    await expect(layers.getByRole("link", { name: "All places on Offline maps" })).toBeVisible();
    await shoot("layers-manage-wide", layers.getByRole("region", { name: "Layers", exact: true }));
    await manage.click();

    // Offline maps, Monaco opened, its food line in view, given the keyboard and lit, and said in words.
    await expect(page).toHaveURL(/\/maps\/data$/);
    await expect(page.getByRole("status").filter({ hasText: "held under Monaco" })).toContainText(
      "Food and supplies: held under Monaco, opened below.",
    );
    const detail = monaco.getByRole("region", { name: "Monaco in detail" });
    const food = detail.locator('li[data-kind="food"]');
    await expect(food).toContainText("Food and supplies · Held");
    await expect(food).toBeFocused();
    await expect(food).toHaveAttribute("data-marked", "");
    await expect(food).toBeInViewport();
    await expect(food.getByRole("button", { name: "Remove food and supplies from Monaco…" })).toBeVisible();
    await shoot("opened-row-wide", detail);
    // Lit for a few seconds only.
    await expect(food).not.toHaveAttribute("data-marked", "", { timeout: 8_000 });

    // On a phone, the same journey from the Layers sheet; a thumb high, no sideways scroll at 320 px and at large text.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/maps?lat=43.73&lon=7.42&z=13");
    const sheet = await openLayers(page);
    const phoneManage = sheet.getByRole("link", { name: "Manage food and supplies on Offline maps" });
    await phoneManage.scrollIntoViewIfNeeded();
    expect((await phoneManage.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await shoot("layers-manage-phone", sheet.getByRole("region", { name: "Layers", exact: true }));
    await phoneManage.click();
    const phoneFood = placeRow(page, "MC").locator('li[data-kind="food"]');
    await expect(phoneFood).toBeFocused();
    await expect(phoneFood).toBeInViewport();
    await shoot("opened-row-phone", placeRow(page, "MC"));
    await page.goto("/maps/data");
    await shoot("folded-row-phone", page.getByRole("list", { name: "Places" }));
    for (const [width, size] of [
      [320, "100%"],
      [320, "200%"],
    ] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate((fontSize) => {
        document.documentElement.style.fontSize = fontSize;
      }, size);
      await expect(placeRow(page, "MC").locator('[data-part="held-kinds-count"]')).toHaveText(/3 kinds of nearby places/);
      await expect(placeRow(page, "MC").locator('[data-part="held-kinds-count"]')).toBeVisible();
      await expect(placeRow(page, "MC").locator('[data-part="held-kinds"]')).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    }

    expect(errors).toEqual([]);
    expect(sealed.external).toEqual([]);
  });

  test("adds walking and cycling through Keep a map: the source file downloaded and kept first, the build said and queued", async ({
    page,
    sealed,
  }) => {
    test.setTimeout(90_000);
    const errors = watchForErrors(page);
    installStreets("none");
    try {
      await page.goto("/maps/data?add=1&country=MC&kinds=streets");
      const dialog = page.getByRole("dialog", { name: "Keep a map" });
      await expect(dialog.getByRole("heading", { name: "What for Monaco?" })).toBeVisible();
      await expect(dialog.getByRole("checkbox", { name: /Walking and cycling/ })).toBeChecked();
      await expect(dialog.getByText(/Needs Monaco's source file.*downloaded and kept first/)).toBeVisible();
      await dialog.getByRole("button", { name: "Check size" }).click();
      const download = dialog.getByRole("button", { name: /^Download · / });
      await expect(download).toBeVisible({ timeout: 15_000 });
      // The build's own figures, in the flow: the time on a Raspberry Pi 5 and what it writes.
      const takes = dialog.getByTestId("streets-estimate");
      await expect(takes).toContainText(/Raspberry Pi 5/);
      await expect(takes).toContainText(/writes about/i);
      // Kept, not asked: walking and cycling are built from it.
      await expect(dialog.getByRole("radio", { name: /Delete it after reading/ })).toHaveCount(0);
      await download.click();
      await expect(dialog).toBeHidden();
      // Once the file is kept, the build is queued, titled in Offline maps' words.
      await expect
        .poll(
          async () =>
            (await api<{ jobs: Array<{ title: string; type: string }> }>(page, "GET", "/api/jobs?active=true")).jobs
              .filter((job) => job.type === "streets.build")
              .map((job) => job.title),
          { timeout: 45_000 },
        )
        .toEqual(["Monaco: walking and cycling"]);
      expect(errors).toEqual([]);
      expect(sealed.external).toEqual([]);
    } finally {
      for (const job of (await api<{ jobs: Array<{ id: string; type: string }> }>(page, "GET", "/api/jobs?active=true")).jobs)
        if (job.type === "streets.build") await api(page, "POST", `/api/jobs/${job.id}/cancel`).catch(() => undefined);
      removeStreets();
    }
  });

  test("updates a map over a year old by place, keeping the old one until the new one is in", async ({ page, sealed }) => {
    test.setTimeout(90_000);
    const errors = watchForErrors(page);
    const before = (await api<{ settings: Record<string, unknown> }>(page, "GET", "/api/settings")).settings["maps.tileSource"] ?? "";
    try {
      await api(page, "PATCH", "/api/settings", { "maps.tileSource": standIn("20250601") });
      const started = await api<{ downloads: Array<{ id: string }> }>(page, "POST", "/api/maps/regions", {
        name: "Luxembourg",
        regionId: "country-lu",
        bbox: LUXEMBOURG,
        maxZoom: 6,
      });
      await finished(page, started.downloads[0]!.id);
      // The source has a newer build now; nothing is asked of it until the press.
      await api(page, "PATCH", "/api/settings", { "maps.tileSource": standIn("20261122") });

      await page.goto("/maps/data");
      const luxembourg = placeRow(page, "LU");
      await expect(luxembourg.getByText("Over a year old")).toBeVisible();
      await expect(page.getByText(/places? (is|are) over a year old\./)).toBeVisible();
      expect(await accessibilityInBothThemes(page, "/maps/data")).toEqual([]);

      await page.getByRole("button", { name: "Actions for Luxembourg" }).click();
      await page.getByRole("menuitem", { name: "Update" }).click();
      const dialog = page.getByRole("dialog", { name: "Update Luxembourg" });
      await expect(dialog.getByRole("heading", { name: "Luxembourg · Map from 1 Jun 2025" })).toBeVisible();
      await expect(dialog).toContainText("Check asks 127.0.0.1 how large and how new the newest copy is.");
      await dialog.getByRole("button", { name: /Check for a newer copy/ }).click();
      await expect(dialog).toContainText(/A newer one is there, from 22 Nov 2026: .+ to download from 127\.0\.0\.1/);
      await dialog.getByRole("button", { name: "Update: Luxembourg" }).click();
      await expect(dialog.getByRole("status")).toContainText("The one you have stays, and is used, until the new one is in place");
      await dialog.getByRole("button", { name: "Done" }).click();

      await expect(luxembourg.getByText("Over a year old")).toHaveCount(0, { timeout: 30_000 });
      // The new map is recorded (and the row can say so) a moment before the old one and its file are removed: the list
      // is asked until it holds the new one alone, not read once as the row changes.
      await expect
        .poll(
          async () =>
            (
              await api<{ collections: Array<{ kind: string; title: string; version: string }> }>(page, "GET", "/api/collections")
            ).collections
              .filter((each) => each.kind === "map" && each.title === "Luxembourg")
              .map((each) => each.version),
          { timeout: 30_000 },
        )
        .toEqual(["20261122"]);
      expect(errors).toEqual([]);
      expect(sealed.external).toEqual([]);
    } finally {
      await api(page, "PATCH", "/api/settings", { "maps.tileSource": before });
      await removeMaps(page, "Luxembourg");
    }
  });

  test("removes a place with ticks, its source file only when ticked, saying what it frees", async ({ page, sealed }) => {
    test.setTimeout(90_000);
    await api(page, "POST", "/api/reference/regions", {});
    await api(page, "POST", "/api/maps/data/add", { regionId: "monaco", kinds: ["roads"], keep: true });
    await page.goto("/maps/data");
    const monaco = placeRow(page, "MC");
    await expect(monaco.locator('[data-pattern="state"][data-state="ready"]')).toHaveCount(1, { timeout: 60_000 });

    await page.getByRole("button", { name: "Actions for Monaco" }).click();
    // A road network is kept with Outpost's own data: only the source file could move, and it is offered.
    await page.getByRole("menuitem", { name: "Remove…" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Remove Monaco?" });
    await expect(dialog).toContainText("Saved routes keep their directions.");
    await expect(dialog.getByRole("checkbox", { name: /Routes/ })).toBeChecked();
    const file = dialog.getByRole("checkbox", { name: /Source file/ });
    await expect(file).not.toBeChecked();
    await file.click();
    await dialog.getByRole("button", { name: /^Remove · frees / }).click();
    await expect(dialog).toBeHidden();
    await expect(monaco).toHaveCount(0);
    const { collections } = await api<{ collections: Array<{ kind: string }> }>(page, "GET", "/api/collections");
    expect(collections.filter((each) => each.kind === "extract")).toEqual([]);
    expect((await api<{ networks: unknown[] }>(page, "GET", "/api/roads/networks")).networks).toEqual([]);
    expect(sealed.external).toEqual([]);
  });
});
