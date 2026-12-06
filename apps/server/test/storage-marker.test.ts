/**
 * A storage location's marker file (`.outpost-location.json`) is Outpost's own file on a
 * folder, drive or share that a person chose, and others may have written to. Outpost
 * reads and writes it only as a regular file at its own name: never through a link, and
 * never over anything else that is there.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";

const MARKER = ".outpost-location.json";

let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function locationsNamed(server: TestApp, name: string) {
  const { body } = await server.api("GET", "/api/storage/locations");
  return (body.locations as Array<{ name: string }>).filter((row) => row.name === name);
}

describe("adding a storage location", () => {
  it("writes its marker as a regular file, whole, with nothing left beside it", async () => {
    app = await createTestApp();
    const folder = path.join(app.dir, "storage", "plain");
    const added = await app.api("POST", "/api/storage/locations", { name: "Plain", path: folder, kind: "external" });
    expect(added.status).toBe(200);
    const marker = path.join(folder, MARKER);
    expect(fs.lstatSync(marker).isFile()).toBe(true);
    expect(JSON.parse(fs.readFileSync(marker, "utf8"))).toMatchObject({ id: added.body.location.id, name: "Plain" });
    expect(fs.readdirSync(folder)).toEqual([MARKER]);
  });

  it.each([
    ["an absolute link", (target: string) => target],
    ["a relative link", (target: string, folder: string) => path.relative(folder, target)],
  ])("refuses a folder whose marker is %s to another file, and leaves that file and the link as they were", async (_what, linkTo) => {
    app = await createTestApp();
    const kept = path.join(app.dir, "kept-notes.txt");
    fs.writeFileSync(kept, "a person's only copy\n");
    const folder = path.join(app.dir, "storage", "stick");
    fs.mkdirSync(folder, { recursive: true });
    const link = path.join(folder, MARKER);
    fs.symlinkSync(linkTo(kept, folder), link);

    const added = await app.api("POST", "/api/storage/locations", { name: "Stick", path: folder, kind: "external" });
    expect(added.status).toBe(409);
    expect(added.body.error.message).toMatch(/link/);
    expect(fs.readFileSync(kept, "utf8")).toBe("a person's only copy\n");
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readlinkSync(link)).toBe(linkTo(kept, folder));
    expect(await locationsNamed(app, "Stick")).toEqual([]);
  });

  it("refuses a folder whose marker is a link to nothing, and makes no file where it points", async () => {
    app = await createTestApp();
    const nowhere = path.join(app.dir, "not-there.txt");
    const folder = path.join(app.dir, "storage", "stick");
    fs.mkdirSync(folder, { recursive: true });
    fs.symlinkSync(nowhere, path.join(folder, MARKER));

    const added = await app.api("POST", "/api/storage/locations", { name: "Stick", path: folder, kind: "external" });
    expect(added.status).toBe(409);
    expect(fs.existsSync(nowhere)).toBe(false);
    expect(fs.lstatSync(path.join(folder, MARKER)).isSymbolicLink()).toBe(true);
  });

  it("does not take up another location's identity through a link at the marker's name", async () => {
    app = await createTestApp();
    const first = path.join(app.dir, "storage", "first");
    const added = await app.api("POST", "/api/storage/locations", { name: "First", path: first, kind: "external" });
    expect(added.status).toBe(200);
    const second = path.join(app.dir, "storage", "second");
    fs.mkdirSync(second, { recursive: true });
    fs.symlinkSync(path.join(first, MARKER), path.join(second, MARKER));

    const again = await app.api("POST", "/api/storage/locations", { name: "Second", path: second, kind: "external" });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toMatch(/link/);
    // Browsing shows the folder as not a location: a link is not its marker.
    const listing = await app.api("GET", `/api/storage/browse?path=${encodeURIComponent(path.join(app.dir, "storage"))}`);
    const entry = (listing.body.entries as Array<{ name: string; locationId?: string }>).find((row) => row.name === "second");
    expect(entry?.locationId).toBeUndefined();
  });

  it("refuses a folder where something other than a file has the marker's name", async () => {
    app = await createTestApp();
    const folder = path.join(app.dir, "storage", "odd");
    fs.mkdirSync(path.join(folder, MARKER), { recursive: true });
    fs.writeFileSync(path.join(folder, MARKER, "inside.txt"), "kept");

    const added = await app.api("POST", "/api/storage/locations", { name: "Odd", path: folder, kind: "external" });
    expect(added.status).toBe(409);
    expect(fs.readFileSync(path.join(folder, MARKER, "inside.txt"), "utf8")).toBe("kept");
  });
});

describe("checking a storage location", () => {
  it("does not count a link at the marker's name as the location being there", async () => {
    app = await createTestApp();
    const folder = path.join(app.dir, "storage", "library");
    const added = await app.api("POST", "/api/storage/locations", { name: "Library", path: folder, kind: "external" });
    const id = added.body.location.id as string;
    // The marker moved elsewhere, and a link put in its place.
    const elsewhere = path.join(app.dir, "elsewhere.json");
    fs.renameSync(path.join(folder, MARKER), elsewhere);
    fs.symlinkSync(elsewhere, path.join(folder, MARKER));

    const { body } = await app.api("POST", "/api/storage/refresh");
    const row = (body.locations as Array<{ id: string; status: string }>).find((location) => location.id === id);
    expect(row?.status).toBe("unavailable");
  });
});

describe("an Outpost drive's description of itself", () => {
  it("is not read through a link at its name, by the drive screen or by bringing changes back", async () => {
    app = await createTestApp();
    const elsewhere = path.join(app.dir, "storage", "elsewhere.json");
    fs.writeFileSync(elsewhere, JSON.stringify({ format: "outpost-portable", version: 1, locationId: "drive-elsewhere" }));
    const drive = path.join(app.dir, "storage", "drive");
    fs.mkdirSync(path.join(drive, "data"), { recursive: true });
    fs.writeFileSync(path.join(drive, "data", "outpost.db"), "");
    fs.symlinkSync(elsewhere, path.join(drive, "outpost-portable.json"));

    const inspected = await app.api("GET", `/api/portable/inspect?path=${encodeURIComponent(drive)}`);
    expect(inspected.status).toBe(200);
    expect(inspected.body.drive).toBeNull();
    const merge = await app.api("GET", `/api/merge/inspect?path=${encodeURIComponent(drive)}`);
    expect(merge.status).toBe(200);
    expect(merge.body.drive).toBeNull();
    expect(fs.lstatSync(path.join(drive, "outpost-portable.json")).isSymbolicLink()).toBe(true);
  });
});
