/**
 * Where a disk compares names without regard to letter case (macOS by default, Windows,
 * exFAT and FAT drives), a folder typed in another case is the same folder: it is inside the
 * storage roots when that folder is, it is recorded under the name the disk has for it, and
 * the data folder typed in another case is still the data folder. These run only where the
 * temporary directory is on such a disk.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { asSpelledOnDisk, isInsideRoots, isInsideRootsAsync } from "../src/modules/storage/service.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const ignoresCase = (() => {
  const probe = tempDir("outpost-case-probe-");
  fs.mkdirSync(path.join(probe, "Probe"));
  const ignores = fs.existsSync(path.join(probe, "probe")) && fs.existsSync(path.join(probe, "PROBE"));
  // Removed here: where the tests below are skipped (a disk that minds case), nothing else removes it.
  fs.rmSync(probe, { recursive: true, force: true });
  return ignores;
})();

describe.skipIf(!ignoresCase)("a folder typed in another letter case, on a disk that takes no notice of case", () => {
  let app: TestApp | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  const add = (server: TestApp, folder: string, name = "Library") =>
    server.api("POST", "/api/storage/locations", { name, path: folder, kind: "internal" });

  it("is inside the storage roots, and is recorded as the disk spells it", async () => {
    const dir = tempDir("outpost-case-");
    app = await createTestApp({}, dir);
    const root = path.join(dir, "storage");
    const typed = path.join(dir, "STORAGE", "Books");
    const added = await add(app, typed);
    expect(added.body.error?.message).toBeUndefined();
    expect(added.status).toBe(200);
    // The root's own name as it is on the disk; the new folder's as it was typed.
    expect(added.body.location.path).toBe(path.join(root, "Books"));
    expect(fs.readdirSync(root)).toContain("Books");

    // The same folder again, in yet another case, is the location just added.
    const again = await add(app, path.join(dir, "Storage", "BOOKS"), "Again");
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe("That folder is already one of your storage locations.");

    // And it is still in use after the regular check.
    await app.api("POST", "/api/storage/refresh");
    const { locations } = (await app.api("GET", "/api/storage/locations")).body as {
      locations: Array<{ id: string; status: string; path: string }>;
    };
    expect(locations.find((row) => row.id === added.body.location.id)).toMatchObject({
      status: "available",
      path: path.join(root, "Books"),
    });
  });

  it("is the storage root itself when it is the root's path in another case", async () => {
    const dir = tempDir("outpost-case-");
    // A second root, a drive's own folder, with nothing of Outpost's in it yet.
    const root = path.join(dir, "drive");
    fs.mkdirSync(root);
    app = await createTestApp({ OUTPOST_STORAGE_ROOTS: `${path.join(dir, "storage")},${root}` }, dir);
    const added = await add(app, path.join(dir, "DRIVE"), "Drive");
    expect(added.body.error?.message).toBeUndefined();
    expect(added.status).toBe(200);
    expect(added.body.location.path).toBe(root);
    const browsed = await app.api("GET", `/api/storage/browse?path=${encodeURIComponent(path.join(dir, "DRIVE"))}`);
    expect(browsed.status).toBe(200);
  });

  it("is inside a root that the configuration spells in another case than the disk", async () => {
    const dir = tempDir("outpost-case-");
    fs.mkdirSync(path.join(dir, "storage"));
    app = await createTestApp({ OUTPOST_STORAGE_ROOTS: path.join(dir, "STORAGE") }, dir);
    const added = await add(app, path.join(dir, "storage", "Maps"));
    expect(added.body.error?.message).toBeUndefined();
    expect(added.status).toBe(200);
    await app.api("POST", "/api/storage/refresh");
    const { locations } = (await app.api("GET", "/api/storage/locations")).body as { locations: Array<{ id: string; status: string }> };
    expect(locations.find((row) => row.id === added.body.location.id)?.status).toBe("available");
  });

  it("is still Outpost's own data folder, and still outside the roots when it is", async () => {
    const dir = tempDir("outpost-case-");
    app = await createTestApp({ OUTPOST_STORAGE_ROOTS: dir }, dir);
    const own = await add(app, path.join(dir, "DATA"));
    expect(own.status).toBe(400);
    expect(own.body.error.message).toMatch(/Outpost's own data folder/);
    const holding = await add(app, dir.toUpperCase());
    expect(holding.status).toBe(400);

    const elsewhere = tempDir("outpost-case-elsewhere-");
    const outside = await add(app, path.join(elsewhere.toUpperCase(), "library"));
    expect(outside.status).toBe(403);
    expect(outside.body.error.message).toMatch(/outside the storage roots/);
    expect(fs.readdirSync(elsewhere)).toEqual([]);
  });

  it("follows no link to find a folder's name: a path through a link stays a path through it", async () => {
    const dir = fs.realpathSync.native(tempDir("outpost-case-"));
    const root = path.join(dir, "Storage");
    const outside = path.join(dir, "Elsewhere");
    fs.mkdirSync(path.join(root, "Shelf"), { recursive: true });
    fs.mkdirSync(path.join(outside, "Inner"), { recursive: true });
    fs.symlinkSync(outside, path.join(root, "Way Out"));

    expect(asSpelledOnDisk(path.join(dir, "STORAGE", "shelf", "New Folder"))).toBe(path.join(root, "Shelf", "New Folder"));
    expect(asSpelledOnDisk(path.join(dir, "storage", "WAY OUT", "INNER"))).toBe(path.join(root, "Way Out", "Inner"));
    // Inside the root as written, in any case; through the link it really lies outside, in any case.
    expect(isInsideRoots([root], path.join(dir, "STORAGE", "SHELF"))).toBe(true);
    expect(await isInsideRootsAsync([root], path.join(dir, "STORAGE", "SHELF"))).toBe(true);
    expect(isInsideRoots([root], path.join(dir, "STORAGE", "WAY OUT", "INNER"))).toBe(false);
    expect(await isInsideRootsAsync([root], path.join(dir, "STORAGE", "WAY OUT", "INNER"))).toBe(false);
    expect(isInsideRoots([root], path.join(dir, "ELSEWHERE"))).toBe(false);
    expect(await isInsideRootsAsync([root], path.join(dir, "ELSEWHERE"))).toBe(false);
  });
});
