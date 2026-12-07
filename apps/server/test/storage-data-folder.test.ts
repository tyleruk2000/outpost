/**
 * A storage location is never Outpost's data folder, nor a folder holding it. These are
 * the cases a container start meets: the data folder inside the default location
 * (`OUTPOST_DATA_DIR=/storage/internal/outpost-data`), on a fresh start and after; and
 * every refusal says why the location cannot be used and what to do, never "reconnect it".
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { storageLocations } from "../src/db/schema.ts";
import { HOLDS_DATA_FOLDER, IS_DATA_FOLDER } from "../src/modules/storage/service.ts";
import { multipart } from "./fixtures/documents/builders.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const apps: TestApp[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

const MARKER = ".outpost-location.json";

/** A start with the data folder inside the default location, as in the container set-up above. */
async function dataInsideDefault(): Promise<{ app: TestApp; root: string; internal: string; dataDir: string }> {
  const dir = tempDir("outpost-datafolder-");
  const root = path.join(dir, "storage");
  const internal = path.join(root, "internal");
  const dataDir = path.join(internal, "outpost-data");
  const app = await createTestApp({ OUTPOST_LOG_LEVEL: "silent", OUTPOST_STORAGE_ROOTS: root, OUTPOST_DATA_DIR: dataDir }, dir);
  apps.push(app);
  return { app, root, internal, dataDir };
}

type Shown = { id: string; name: string; path: string; status: string; statusDetail: string | null; isDefault: boolean };
const listed = async (app: TestApp): Promise<Shown[]> => (await app.api("GET", "/api/storage/locations")).body.locations;

/** Everything below `dir`, as paths relative to it. */
function everything(dir: string): string[] {
  return (fs.readdirSync(dir, { recursive: true }) as string[]).sort();
}

describe("a fresh start with the data folder inside the default location", () => {
  it("starts, and shows the default location as unavailable with the reason; nothing is written in it", async () => {
    const { app, internal } = await dataInsideDefault();
    const [only, ...others] = await listed(app);
    expect(others).toEqual([]);
    expect(only).toMatchObject({ name: "Internal storage", path: internal, status: "unavailable", isDefault: true });
    expect(only!.statusDetail).toBe(HOLDS_DATA_FOLDER);
    expect(fs.existsSync(path.join(internal, MARKER))).toBe(false);
    // A check keeps it so, with the same reason, rather than looking for it elsewhere.
    await app.api("POST", "/api/storage/refresh");
    expect((await listed(app))[0]).toMatchObject({ status: "unavailable", statusDetail: HOLDS_DATA_FOLDER });
  });

  it("starts again on the same folders", async () => {
    const { app, root, dataDir } = await dataInsideDefault();
    await app.close();
    apps.length = 0;
    const again = await createTestApp(
      { OUTPOST_LOG_LEVEL: "silent", OUTPOST_STORAGE_ROOTS: root, OUTPOST_DATA_DIR: dataDir },
      path.dirname(root),
    );
    apps.push(again);
    expect(await listed(again)).toHaveLength(1);
  });

  it("lets the person add a folder for content, inside the one holding the data folder too, and then remove the old entry", async () => {
    const { app, internal } = await dataInsideDefault();
    const old = (await listed(app))[0]!;
    const library = await app.api("POST", "/api/storage/locations", {
      name: "Library",
      path: path.join(internal, "library"),
      kind: "internal",
      makeDefault: true,
    });
    expect(library.status).toBe(200);
    expect(library.body.location).toMatchObject({ status: "available", isDefault: true });
    expect((await app.api("DELETE", `/api/storage/locations/${old.id}`)).status).toBe(200);
    expect((await listed(app)).map((row) => row.name)).toEqual(["Library"]);
  });
});

describe("the native default, a library inside the data folder", () => {
  it("is a location like any other", async () => {
    const dir = tempDir("outpost-datafolder-");
    const library = path.join(dir, "data", "library");
    const app = await createTestApp({ OUTPOST_LOG_LEVEL: "silent", OUTPOST_STORAGE_ROOTS: library }, dir);
    apps.push(app);
    expect(await listed(app)).toMatchObject([{ name: "Internal storage", path: library, status: "available", statusDetail: null }]);
  });
});

describe("what is said of a location that cannot be used because of the data folder", () => {
  /** The fresh start above, with a second location holding one document. */
  async function withDocument() {
    const set = await dataInsideDefault();
    const { app, root } = set;
    const internalId = (await listed(app))[0]!.id;
    const content = (
      await app.api("POST", "/api/storage/locations", { name: "Content", path: path.join(root, "content"), kind: "internal" })
    ).body.location;
    const { payload, headers } = multipart({ locationId: content.id }, [{ name: "water.md", content: "# Water\n\nBoil it.\n" }]);
    const uploaded = await app.api("POST", "/api/documents", payload, { headers });
    expect(uploaded.status).toBe(200);
    const documentId = uploaded.body.results[0].document.id as string;
    await app.ctx.jobs.whenIdle();
    return { ...set, internalId, content, documentId };
  }

  const reason = /"Internal storage" holds Outpost's own data folder, so Outpost does not use it\. Add a folder for your content/;

  it("says the real reason for every refusal, never that it is not connected", async () => {
    const { app, internalId, documentId } = await withDocument();
    const refusals: Array<[string, { status: number; body: { error: { code: string; message: string } } }]> = [];

    const upload = (fields: Record<string, string>) => {
      const { payload, headers } = multipart(fields, [{ name: "salt.md", content: "# Salt\n" }]);
      return app.api("POST", "/api/documents", payload, { headers });
    };
    refusals.push(["an upload to it", await upload({ locationId: internalId })]);
    refusals.push(["an upload to the default", await upload({})]);
    refusals.push(["a move into it", await app.api("POST", "/api/documents/move", { locationId: internalId, ids: [documentId] })]);
    refusals.push(["a link saved into it", await app.api("POST", "/api/links/save", { url: "http://127.0.0.1:9/paper.pdf" })]);
    // A document recorded as being in it.
    app.ctx.sqlite.prepare("UPDATE documents SET location_id = ? WHERE id = ?").run(internalId, documentId);
    refusals.push(["opening a document in it", await app.api("GET", `/api/documents/${documentId}/file`)]);

    for (const [what, refused] of refusals) {
      expect(refused.status, what).toBe(503);
      expect(refused.body.error.code, what).toBe("storage_unavailable");
      expect(refused.body.error.message, what).toMatch(reason);
      expect(refused.body.error.message, what).not.toMatch(/not connected|Reconnect/);
    }
  });

  it("is told apart for a location that is the data folder itself", async () => {
    const dir = tempDir("outpost-datafolder-");
    const app = await createTestApp({ OUTPOST_LOG_LEVEL: "silent", OUTPOST_STORAGE_ROOTS: dir }, dir);
    apps.push(app);
    const dataDir = app.ctx.config.dataDir;
    // Saved before such locations were refused.
    const now = Date.now();
    fs.writeFileSync(path.join(dataDir, MARKER), JSON.stringify({ id: "old-data", name: "Data", createdAt: now }));
    app.ctx.db
      .insert(storageLocations)
      .values({
        id: "old-data",
        name: "Data",
        path: dataDir,
        kind: "internal",
        isDefault: false,
        status: "available",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const opened = await app.api("POST", "/api/kiwix/import", { locationId: "old-data", relPath: "outpost.db" });
    expect(opened.status).toBe(503);
    expect(opened.body.error.message).toMatch(/"Data" is Outpost's own data folder/);
    expect(opened.body.error.message).not.toMatch(/holds|inside/);

    await app.api("POST", "/api/storage/refresh");
    const shown = (await listed(app)).find((row) => row.id === "old-data")!;
    expect(shown).toMatchObject({ status: "unavailable", statusDetail: IS_DATA_FOLDER });
    expect(IS_DATA_FOLDER).not.toMatch(/holds|inside this folder/);

    const refused = await app.api("POST", "/api/storage/locations", { name: "Data again", path: dataDir, kind: "internal" });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toMatch(/is Outpost's own data folder/);
    expect(refused.body.error.message).not.toMatch(/holds|inside/);
  });
});

describe("a refused new location", () => {
  it("leaves nothing behind: no folder is made for a location that is refused", async () => {
    const { app, root } = await dataInsideDefault();
    const before = everything(root);
    const cases: Array<[string, string]> = [["inside another location", path.join(root, "content", "more", "deeper")]];
    const content = await app.api("POST", "/api/storage/locations", {
      name: "Content",
      path: path.join(root, "content"),
      kind: "internal",
    });
    expect(content.status).toBe(200);
    const withContent = everything(root);
    expect(withContent.length).toBeGreaterThan(before.length);
    for (const [what, folder] of cases) {
      const refused = await app.api("POST", "/api/storage/locations", { name: "New", path: folder, kind: "internal" });
      expect(refused.status, what).toBeGreaterThanOrEqual(400);
      expect(fs.existsSync(folder), what).toBe(false);
      expect(fs.existsSync(path.dirname(folder)), what).toBe(false);
    }
    expect(everything(root)).toEqual(withContent);
  });
});

describe("a default for a kind of content", () => {
  it("is never set to a location that cannot be used because of the data folder; one already set is kept", async () => {
    const { app, internalId } = await (async () => {
      const set = await dataInsideDefault();
      return { ...set, internalId: (await listed(set.app))[0]!.id };
    })();
    const refused = await app.api("PUT", "/api/storage/kind-defaults", { kind: "maps", locationId: internalId });
    expect(refused.status).toBe(503);
    expect(refused.body.error.message).toMatch(/holds Outpost's own data folder/);
    expect(app.ctx.services.settings.get("storage.kindDefaults")).toEqual({});

    // One set before is left as it is, as on the upgrade path.
    app.ctx.services.settings.update({ "storage.kindDefaults": { maps: internalId } });
    const shown = (await app.api("GET", "/api/storage/locations")).body.locations[0];
    expect(shown.defaultFor).toEqual(["maps"]);
    // Clearing it is always allowed.
    expect((await app.api("PUT", "/api/storage/kind-defaults", { kind: "maps", locationId: null })).status).toBe(200);
  });
});
