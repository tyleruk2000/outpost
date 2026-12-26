import path from "node:path";
import { api, expect, test, watchForErrors } from "./fixtures";
import { motionOver, steady } from "./settled";

test.describe("the shell", () => {
  test("opens on Home with every asset served locally and a strict content policy", { tag: "@smoke" }, async ({ page }) => {
    const errors = watchForErrors(page);
    const response = await page.goto("/");
    const policy = response!.headers()["content-security-policy"];
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).not.toContain("http");
    await expect(page.getByRole("heading", { name: "Your library" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Knowledge" })).toBeVisible();
    await expect(page.getByText("Ready offline")).toBeVisible();
    // The interface fonts are bundled, not fetched from a font service.
    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter((font) => font.status === "loaded").map((font) => font.family.replace(/"/g, ""));
    });
    expect(fonts.join(",")).toContain("Atkinson Hyperlegible Next");
    expect(errors).toEqual([]);
  });

  test("navigates by sidebar, by keyboard shortcut and by the command palette", { tag: "@smoke" }, async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Storage" }).click();
    await expect(page.getByRole("heading", { name: "Storage", level: 1 })).toBeVisible();

    await page.keyboard.press("g");
    await page.keyboard.press("h");
    await expect(page).toHaveURL(/\/$/);

    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: "Search and go to" });
    await expect(palette).toBeVisible();
    await palette.getByRole("combobox").fill("sett");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  });

  test("shows the focus on quick search's field as a ring, not only the caret", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: "Search and go to" });
    const field = palette.getByRole("combobox");
    // The row round the field draws the ring: the field's own outline is off.
    const row = field.locator("xpath=..");
    const ring = () => row.evaluate((element) => getComputedStyle(element).boxShadow);
    const focus = await page.evaluate(() => {
      const probe = document.createElement("i");
      probe.style.color = "var(--focus)";
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    });

    // With a fine pointer the field is the only stop in the dialog, so Tab keeps the keyboard on it.
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(field).toBeFocused();
    expect(await field.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("none");
    await expect.poll(ring).toContain("inset");
    expect(await ring()).toContain(`${focus} 0px 0px 0px 2px`);
  });

  test("keeps a long word that matches nothing inside quick search, and takes a position on to the map", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: "Search and go to" });
    await palette.getByRole("combobox").fill("x".repeat(120));
    const nothing = palette.getByText(/^Nothing in your library matches/);
    await expect(nothing).toBeVisible();
    // It ran out of the box, past its right edge, before the word could break.
    const [box, said] = await Promise.all([palette.boundingBox(), nothing.boundingBox()]);
    expect(said!.x + said!.width).toBeLessThanOrEqual(box!.x + box!.width);
    expect(await nothing.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);

    // "See all results" for a position: the search page offers the map there, as its empty screen promises.
    await palette.getByRole("combobox").fill("54.4542, -3.2116");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/search\?q=54\.4542/);
    await page
      .getByRole("region", { name: "Go to" })
      .getByRole("link", { name: /Maps: 54\.4542, -3\.2116/ })
      .click();
    await expect(page).toHaveURL(/\/maps\?lat=54\.45420&lon=-3\.21160&z=15/);
    expect(errors).toEqual([]);
  });

  test("goes from quick search to a place inside a screen: a section of Settings, the map's Layers tab", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const open = async (words: string) => {
      await page.getByRole("button", { name: "Quick search" }).click();
      const palette = page.getByRole("dialog", { name: "Search and go to" });
      await palette.getByRole("combobox").fill(words);
      await expect(palette.getByRole("option").first()).toBeVisible();
      await page.keyboard.press("Enter");
    };
    await open("mesh");
    await expect(page).toHaveURL(/\/settings#mesh$/);
    await expect(page.getByRole("heading", { name: "Mesh radio", level: 2 })).toBeInViewport();
    await open("text size");
    await expect(page).toHaveURL(/\/settings#text-size$/);
    await open("supermarket");
    await expect(page).toHaveURL(/\/maps\?tab=layers$/);
    // The Layers popover, from the Layers button over the map (part 4: the tab row has gone).
    await expect(page.getByRole("dialog", { name: "Layers" })).toBeVisible();
    // A tool of the map, not only a list: Directions asks where to, and the page to print is taken up.
    await page.keyboard.press("Escape");
    await open("directions");
    await expect(page).toHaveURL(/\/maps\?tab=routes&road=1$/);
    await expect(page.getByRole("heading", { name: "Directions", exact: true })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Where to?" })).toBeVisible();
    await page.keyboard.press("Escape");
    await open("print");
    await expect(page).toHaveURL(/\/maps\?print=1$/);
    await expect(page.getByRole("heading", { name: "Print or save as PDF" })).toBeVisible({ timeout: 20_000 });
  });

  test("remembers the theme and the collapsed sidebar", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("radio", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await page.getByRole("radio", { name: "System" }).click();
  });

  test("sends the app's files compressed, fingerprinted ones cached for good, and the page itself never cached", async ({ page }) => {
    const response = await page.goto("/");
    expect(response!.headers()["cache-control"]).toBe("no-cache");
    const entry = /\/assets\/index-[\w-]+\.js/.exec(await response!.text())![0];
    const script = await page.request.get(entry, { headers: { "accept-encoding": "gzip" } });
    expect(script.headers()["content-encoding"]).toBe("gzip");
    expect(script.headers()["cache-control"]).toContain("immutable");
    const worker = await page.request.get("/sw.js", { headers: { "accept-encoding": "gzip" } });
    expect(worker.headers()["cache-control"]).toBe("no-cache");
  });

  test("answers unknown addresses with a page, and unknown API routes with JSON", { tag: "@smoke" }, async ({ page }) => {
    await page.goto("/no/such/place");
    await expect(page.getByRole("heading", { name: "There is nothing at this address" })).toBeVisible();
    await page.getByRole("link", { name: "Go to Home" }).click();
    await expect(page.getByRole("heading", { name: "Your library" })).toBeVisible();
    const response = await page.request.get("/api/no-such-route");
    expect(response.status()).toBe(404);
    expect((await response.json()).error.code).toBe("not_found");
  });
});

test.describe("request safety", () => {
  test("refuses requests that claim another host or come from another site", { tag: "@smoke" }, async ({ page }) => {
    const rebinding = await page.request.get("/api/health", { headers: { Host: "attacker.example" } });
    expect(rebinding.status()).toBe(403);
    const forged = await page.request.patch("/api/settings", {
      data: { "downloads.concurrency": 3 },
      headers: { Origin: "https://evil.example", "X-Outpost-Request": "1" },
    });
    expect(forged.status()).toBe(403);
    const missingHeader = await page.request.patch("/api/settings", { data: { "downloads.concurrency": 3 } });
    expect(missingHeader.status()).toBe(403);
  });
});

test.describe("storage", () => {
  // The location it adds is taken away again (its folder stays: nothing of a person's is deleted), and the next run
  // makes a folder of another name, so that the same server can run it twice.
  test.afterEach(async ({ page }) => {
    const { locations } = await api<{ locations: Array<{ id: string; name: string }> }>(page, "GET", "/api/storage/locations");
    for (const location of locations.filter((each) => each.name === "Field SSD"))
      await api(page, "DELETE", `/api/storage/locations/${location.id}`);
  });

  test("shows the internal location and adds an external one from the folder browser", { tag: "@smoke" }, async ({ page }) => {
    await page.goto("/storage");
    await expect(page.getByRole("heading", { name: "Internal storage" })).toBeVisible();
    await expect(page.getByText("Connected").first()).toBeVisible();

    await page.getByRole("button", { name: "Add location" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a storage location" });
    await dialog.getByRole("list", { name: "Folders" }).getByRole("button").first().click();
    await dialog.getByRole("button", { name: "New folder" }).click();
    await dialog.getByLabel("Name of the new folder").fill(`field-ssd-${Date.now().toString(36)}`);
    await dialog.getByLabel("Name", { exact: true }).fill("Field SSD");
    await dialog.getByRole("button", { name: "Add location" }).click();
    await expect(page.getByRole("heading", { name: "Field SSD" })).toBeVisible();

    // Nothing outside the storage roots can be reached through the browser.
    const outside = await page.request.get(`/api/storage/browse?path=${encodeURIComponent(path.resolve("/etc"))}`);
    expect(outside.status()).toBe(403);
  });

  test("offers to connect a network share, and is honest about what it can do here", async ({ page }) => {
    await page.goto("/storage");
    await expect(page.getByRole("heading", { name: "Network shares" })).toBeVisible();
    const { mode } = await api<{ mode: string }>(page, "GET", "/api/storage/shares");
    test.skip(mode === "unsupported", "this platform has nothing to offer for shares");

    await page.getByRole("button", { name: "Connect a network share" }).click();
    const dialog = page.getByRole("dialog", { name: "Connect a network share" });

    if (mode === "macos") {
      // A Mac run directly connects the share itself, in steps: the server, a sign-in,
      // then the shared folders the server offers. Only servers on the home network are
      // ever asked: 8.8.8.8 is refused before anything is contacted, so this needs no network.
      await expect(dialog.getByText("Step 1 of 4")).toBeVisible();
      await dialog.getByLabel(/type its name or address|^Server$/).fill("8.8.8.8");
      await dialog.getByRole("button", { name: "Continue" }).click();
      await expect(dialog.getByText("Step 2 of 4")).toBeVisible();
      await dialog.getByLabel("User name").fill("walker");
      await dialog.getByLabel("Password", { exact: true }).fill("not a real password");
      await dialog.getByRole("button", { name: "Show shared folders" }).click();
      await expect(dialog.getByRole("alert")).toContainText("only connects to file servers on your own network");
      // Nothing was remembered, and the password is not echoed anywhere on the page.
      expect((await api<{ shares: unknown[] }>(page, "GET", "/api/storage/shares")).shares).toEqual([]);
      await expect(page.getByText("not a real password")).toHaveCount(0);
      // The way back keeps the server and asks for the password again.
      await dialog.getByRole("button", { name: "Back" }).click();
      await expect(dialog.getByLabel(/type its name or address|^Server$/)).toHaveValue("8.8.8.8");
    } else {
      // In a container or on Linux it cannot, says so, and writes out what to do instead.
      await expect(dialog.getByText("Outpost cannot connect this share for you here")).toBeVisible();
      await expect(dialog.getByLabel("Password")).toHaveCount(0);
      await dialog.getByLabel("Server").fill("192.168.1.20");
      await dialog.getByLabel("Share", { exact: true }).fill("media");
      await dialog.getByLabel("User name").fill("walker");
      await expect(dialog.getByRole("heading", { name: "What to do" })).toBeVisible();
      await expect(dialog.getByText(mode === "docker" ? "type: cifs" : "//192.168.1.20/media", { exact: false }).first()).toBeVisible();
      await expect(dialog.getByRole("button", { name: /Copy the text/ }).first()).toBeVisible();
    }
  });
});

test("on a 13-inch laptop the screen in view is shown clear of the sidebar's fade, not dimmed under it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const screen of ["/tools/garden", "/radio/heard", "/games"]) {
    await page.goto(screen);
    const lit = page.locator('aside[aria-label="Main"] nav [aria-current="page"]').first();
    await expect(lit).toBeInViewport();
    // The tree of pages arrives a moment after the screen (its skeleton is aria-busy until then) and the sidebar looks
    // again: the lit row is where it comes to rest once the tree is drawn, and the fade has finished fading.
    await expect(page.locator('aside[aria-label="Main"] [aria-busy="true"]')).toHaveCount(0);
    await steady(lit);
    await motionOver(page);
    const fade = page.locator('aside[aria-label="Main"] [data-more-below]');
    if ((await fade.count()) === 0) continue;
    const litBox = (await lit.boundingBox())!;
    const fadeBox = (await fade.boundingBox())!;
    expect(litBox.y + litBox.height, `${screen}: the lit row runs under the fade`).toBeLessThanOrEqual(fadeBox.y + 1);
  }
});
