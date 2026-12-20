/**
 * What comes home from a portable drive with the pages and documents: highlights (in
 * documents and on pages of reference archives) and earlier versions of pages. Two real
 * libraries, as in merge.test.ts: home is a real server, the drive is written by the real
 * portable code and run as a second server to change things on it. The drive's files are
 * hashed before and after: nothing on it changes.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { MergeDto } from "@outpost/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { decide } from "../src/modules/merge/alongside.ts";
import { highlightNoteHash } from "../src/modules/merge/fingerprint.ts";
import { cachePath } from "../src/modules/portable/runtimes.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

// biome-ignore lint/suspicious/noExplicitAny: responses are read loosely in tests, as in helpers.ts
type Json = Record<string, any>;

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const textDoc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const WATER = "# Water\n\nBoil water for one minute to make it safe to drink. At altitude, boil it for three minutes. Keep the lid on.\n";

function fingerprintOf(root: string): Record<string, string> {
  const found: Record<string, string> = {};
  const walk = (relative: string) => {
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const rel = path.join(relative, entry.name);
      if (entry.isDirectory()) walk(rel);
      else
        found[rel] = createHash("sha256")
          .update(fs.readFileSync(path.join(root, rel)))
          .digest("hex");
    }
  };
  walk("");
  return found;
}

async function addFile(app: Pick<BuiltApp, "ctx">, dir: string, name: string, text: string): Promise<string> {
  const file = path.join(dir, `source-${Date.now()}-${Math.round(Math.random() * 1e9)}-${name}`);
  fs.writeFileSync(file, text);
  const outcome = await app.ctx.services.documents.ingestFile({ sourcePath: file, originalName: name });
  fs.rmSync(file);
  await app.ctx.jobs.whenIdle();
  return outcome.document.id;
}

interface World {
  home: TestApp;
  drive: string;
  writeDrive(): Promise<void>;
  travel(work: (away: BuiltApp, api: TestApp["api"]) => Promise<void>): Promise<void>;
}

/** `encrypted`: the drive is written as one said to be encrypted, so earlier versions of pages travel on it. */
async function makeWorld(options: { encrypted?: boolean } = {}): Promise<World> {
  const bundle = tempDir("outpost-bundle-");
  cleanups.push(() => fs.rmSync(bundle, { recursive: true, force: true }));
  fs.mkdirSync(path.join(bundle, "server"), { recursive: true });
  fs.writeFileSync(path.join(bundle, "server", "outpost.mjs"), "console.log('outpost')\n");
  fs.mkdirSync(path.join(bundle, "web"));
  fs.writeFileSync(path.join(bundle, "web", "index.html"), "<!doctype html>");
  const home = await createTestApp({ OUTPOST_APP_DIR: bundle });
  cleanups.push(() => home.close());
  const runtime = cachePath(home.ctx.config.dataDir, process.version, "linux-x64");
  fs.mkdirSync(path.dirname(runtime), { recursive: true });
  fs.writeFileSync(runtime, "runtime");
  const drive = path.join(home.dir, "storage", "usb", "Outpost");
  fs.mkdirSync(path.dirname(drive), { recursive: true });
  let written = false;
  const writeDrive = async () => {
    const started = await home.api("POST", "/api/portable/build", {
      targetPath: drive,
      platforms: ["linux-x64"],
      collectionIds: [],
      documents: "all",
      driveEncrypted: options.encrypted === true,
      replaceExisting: written,
    });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    await home.ctx.jobs.whenIdle();
    expect((await home.api("GET", `/api/jobs/${started.body.job.id}`)).body.job.state).toBe("succeeded");
    written = true;
  };
  const travel: World["travel"] = async (work) => {
    const away = await buildApp(
      loadConfig({
        NODE_ENV: "test",
        OUTPOST_PORTABLE: "true",
        OUTPOST_DATA_DIR: path.join(drive, "data"),
        OUTPOST_STORAGE_ROOTS: path.join(drive, "library"),
        OUTPOST_WEB_DIR: path.join(drive, "app/web"),
        OUTPOST_CATALOG_DIR: path.join(drive, "app/catalog"),
      }),
    );
    await away.app.ready();
    const api: TestApp["api"] = async (method, url, body) => {
      const response = await away.app.inject({
        method: method as "GET",
        url,
        payload: body as never,
        headers: { host: "localhost", "x-outpost-request": "1" },
      });
      return { status: response.statusCode, body: response.json() as never, headers: response.headers };
    };
    try {
      await work(away, api);
      await away.ctx.jobs.whenIdle();
    } finally {
      await away.app.close();
    }
  };
  return { home, drive, writeDrive, travel };
}

async function preview(world: World): Promise<MergeDto> {
  const started = await world.home.api("POST", "/api/merge", { path: world.drive });
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  await world.home.ctx.jobs.whenIdle();
  return (await world.home.api("GET", `/api/merge/${started.body.merge.id}`)).body.merge;
}
async function commit(world: World, merge: MergeDto): Promise<MergeDto> {
  const sent = await world.home.api("POST", `/api/merge/${merge.id}/commit`, { choices: {} });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  await world.home.ctx.jobs.whenIdle();
  return (await world.home.api("GET", `/api/merge/${merge.id}`)).body.merge;
}

const mark = async (api: TestApp["api"], documentId: string, exact: string, note = ""): Promise<string> => {
  const made = await api("POST", `/api/documents/${documentId}/highlights`, { exact, note });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  return made.body.highlight.id;
};
const onPage = (exact: string, note: string, id: string) => ({
  id,
  archive: "wikipedia_en_knots",
  archiveTitle: "Knots",
  path: "Bowline",
  title: "Bowline",
  exact,
  prefix: "",
  suffix: "",
  note,
  createdAt: Date.now(),
});

describe("what comes home with the pages and documents", () => {
  it("decides by the drive's record: new comes, a deletion on either side stays as it is, both notes are kept", () => {
    const record = (entries: Record<string, string>) => ({
      baseline: { highlights: new Map(Object.entries(entries).map(([id, note]) => [id, highlightNoteHash(note)])) } as never,
      otherLibrary: false,
      writtenAt: 1000,
    });
    const theirs = (note: string, at = 500) => ({ id: "h", note, createdAt: at, updatedAt: at });
    expect(decide(theirs("n"), undefined, record({}))).toBe("add");
    // It was at home when the drive was written, and is not now: deleted at home.
    expect(decide(theirs("n"), undefined, record({ h: "n" }))).toBeNull();
    expect(decide(theirs("same"), { note: "same" }, record({ h: "old" }))).toBeNull();
    expect(decide(theirs("old"), { note: "home's" }, record({ h: "old" }))).toBeNull();
    expect(decide(theirs("drive's"), { note: "old" }, record({ h: "old" }))).toBe("set");
    expect(decide(theirs(""), { note: "old" }, record({ h: "old" }))).toBe("set");
    expect(decide(theirs("drive's"), { note: "home's" }, record({ h: "old" }))).toBe("both");
    expect(decide(theirs("drive's"), { note: "home's\n\nFrom the drive: drive's" }, record({ h: "old" }))).toBeNull();
    expect(decide(theirs(""), { note: "home's" }, record({ h: "old" }))).toBeNull();

    // A drive written before highlights were recorded: by the time it was written.
    const dates = { baseline: null, otherLibrary: false, writtenAt: 1000 };
    expect(decide(theirs("n", 500), undefined, dates)).toBeNull();
    expect(decide(theirs("n", 1500), undefined, dates)).toBe("add");
    expect(decide(theirs("drive's", 1500), { note: "" }, dates)).toBe("set");
    expect(decide(theirs("drive's", 1500), { note: "home's" }, dates)).toBe("both");
    expect(decide(theirs("drive's", 500), { note: "home's" }, dates)).toBeNull();
    expect(decide(theirs("n", 1500), undefined, { ...dates, writtenAt: null })).toBeNull();
    // A drive from another library offers what it holds.
    expect(decide(theirs("n", 500), undefined, { baseline: null, otherLibrary: true, writtenAt: null })).toBe("add");
  });

  it("carries highlights and earlier versions onto an encrypted drive, brings back what was made there, and undoes it", async () => {
    const world = await makeWorld({ encrypted: true });
    const { home } = world;
    const { highlights } = home.ctx.services;
    const sql = home.ctx.sqlite;

    const water = await addFile(home, home.dir, "water.md", WATER);
    const plan = (await home.api("POST", "/api/notes", { title: "Passage plan", content: textDoc("Leave on the ebb.") })).body.note.id;
    await home.api("PATCH", `/api/notes/${plan}`, { content: textDoc("Leave on the ebb, at six.") });
    const versionsAt = (app: Pick<BuiltApp, "ctx">) => app.ctx.services.notes.versions.list(plan).map((version) => version.id);
    const homeVersions = versionsAt(home);
    expect(homeVersions).toHaveLength(1);

    const driveEdit = await mark(home.api, water, "Boil water for one minute", "old");
    const both = await mark(home.api, water, "boil it for three minutes", "as written");
    const driveDeleted = await mark(home.api, water, "Keep the lid on", "stays at home");
    const homeDeleted = await mark(home.api, water, "safe to drink", "gone from home");
    const pageEdit = highlights.reference.adopt(onPage("a loop that does not slip", "old", "r-edit")).id;

    await world.writeDrive();
    // Both are on the drive, with the record of what there was.
    const onDrive = new Database(path.join(world.drive, "data", "outpost.db"), { readonly: true });
    try {
      expect((onDrive.prepare("SELECT count(*) AS n FROM note_versions").get() as Json).n).toBe(1);
      expect((onDrive.prepare("SELECT count(*) AS n FROM document_highlights").get() as Json).n).toBe(4);
      expect((onDrive.prepare("SELECT count(*) AS n FROM reference_highlights").get() as Json).n).toBe(1);
      const kinds = onDrive.prepare("SELECT kind, count(*) AS n FROM drive_baseline GROUP BY kind").all() as Json[];
      expect(Object.fromEntries(kinds.map((row) => [row.kind, row.n]))).toMatchObject({ highlight: 5, version: 1 });
      // A highlight on an archive's page stays in the drive's search though the archive is not on it.
      expect(onDrive.prepare("SELECT 1 FROM search_entities WHERE kind = 'highlight' AND entity_id = ?").get(pageEdit)).toBeDefined();
    } finally {
      onDrive.close();
    }

    let made = "";
    let onNewDocument = "";
    let pilot = "";
    let pageMade = "";
    await world.travel(async (away, api) => {
      expect((await api("GET", `/api/documents/${water}/highlights`)).body.highlights).toHaveLength(4);
      expect(versionsAt(away)).toEqual(homeVersions);
      made = await mark(api, water, "At altitude", "Snarbleduck: made on the drive");
      pilot = await addFile(away, path.join(world.drive, "library"), "pilot.md", "# Pilot\n\nKeep the red buoy to port.\n");
      onNewDocument = await mark(api, pilot, "red buoy to port", "on a document made on the drive");
      await api("PATCH", `/api/highlights/${driveEdit}`, { note: "new from the drive" });
      await api("PATCH", `/api/highlights/${both}`, { note: "the drive says" });
      await api("DELETE", `/api/highlights/${driveDeleted}`);
      await api("PATCH", `/api/highlights/${pageEdit}`, { note: "new from the drive" });
      pageMade = away.ctx.services.highlights.reference.adopt(onPage("the king of knots", "made on the drive", "r-made")).id;
      await api("PATCH", `/api/notes/${plan}`, { content: textDoc("Leave on the ebb, at six. Zennorquay by dusk.") });
      await api("PATCH", `/api/notes/${plan}`, { content: textDoc("Leave on the ebb, at six. Zennorquay by dark.") });
      expect(versionsAt(away)).toHaveLength(3);
    });
    await home.api("PATCH", `/api/highlights/${both}`, { note: "home says" });
    await home.api("DELETE", `/api/highlights/${homeDeleted}`);

    const before = fingerprintOf(world.drive);
    const ready = await preview(world);
    expect(ready.state).toBe("ready");
    expect(ready.analysis!.alongside).toEqual({ highlights: 6, versions: 2 });
    const merged = await commit(world, ready);
    expect(merged.state, merged.error ?? "").toBe("completed");
    expect(fingerprintOf(world.drive)).toEqual(before);

    const note = (id: string) =>
      (
        sql
          .prepare("SELECT note FROM document_highlights WHERE id = ? UNION ALL SELECT note FROM reference_highlights WHERE id = ?")
          .get(id, id) as { note: string } | undefined
      )?.note;
    expect(note(made)).toBe("Snarbleduck: made on the drive");
    expect(note(driveEdit)).toBe("new from the drive");
    expect(note(both)).toBe("home says\n\nFrom the drive: the drive says");
    expect(note(driveDeleted)).toBe("stays at home");
    expect(note(homeDeleted)).toBeUndefined();
    expect(note(pageEdit)).toBe("new from the drive");
    expect(note(pageMade)).toBe("made on the drive");
    // The document made on the drive came home, and its highlight with it, on home's copy.
    const homePilot = (sql.prepare("SELECT id FROM documents WHERE original_name = 'pilot.md'").get() as Json).id;
    expect(
      (sql.prepare("SELECT document_id AS documentId FROM document_highlights WHERE id = ?").get(onNewDocument) as Json).documentId,
    ).toBe(homePilot);
    // They are in search at home.
    const hits = (await home.api("GET", "/api/search?q=Snarbleduck")).body.results as Json[];
    expect(hits.filter((hit) => hit.kind === "highlight")).toHaveLength(1);

    // The page was changed on the drive only: home has the drive's text, and the versions made on the way.
    const versions = home.ctx.services.notes.versions.list(plan);
    expect(versions.length).toBeGreaterThanOrEqual(3);
    const texts = versions.map((version) => JSON.stringify(home.ctx.services.notes.versions.get(plan, version.id).content));
    expect(texts.some((text) => text.includes("Zennorquay by dusk"))).toBe(true);

    // The record names each highlight, and no line for each earlier version.
    const actions = merged.report!.actions.filter((action) => action.kind === "highlight" || action.kind === "version");
    expect(actions.map((action) => action.kind)).toEqual(Array(6).fill("highlight"));
    expect(actions.map((action) => action.outcome).sort()).toEqual(["added", "added", "added", "updated", "updated", "updated"]);
    expect(actions.every((action) => action.undo === "can")).toBe(true);

    // Looking at the drive again offers none of it twice.
    const again = await preview(world);
    expect(again.analysis!.alongside).toBeUndefined();
    await home.api("DELETE", `/api/merge/${again.id}`);

    // Undo: what was added goes, notes are as they were, and a note changed since is left alone.
    await home.api("PATCH", `/api/highlights/${pageEdit}`, { note: "changed at home after the merge" });
    const undone = (await home.api("POST", `/api/merge/${merged.id}/undo`, {})).body.merge as MergeDto;
    await home.ctx.jobs.whenIdle();
    expect(undone.error ?? null).toBeNull();
    expect(note(made)).toBeUndefined();
    expect(note(pageMade)).toBeUndefined();
    expect(note(driveEdit)).toBe("old");
    expect(note(both)).toBe("home says");
    expect(note(pageEdit)).toBe("changed at home after the merge");
    expect(note(driveDeleted)).toBe("stays at home");
    const left = home.ctx.services.notes.versions.list(plan).map((version) => version.id);
    expect(left.filter((id) => !homeVersions.includes(id)).length).toBeLessThan(versions.length - homeVersions.length);
    const textsLeft = left.map((id) => JSON.stringify(home.ctx.services.notes.versions.get(plan, id).content));
    expect(textsLeft.some((text) => text.includes("Zennorquay by dusk"))).toBe(false);
  }, 120_000);

  it("keeps home's earlier versions when a drive that carried none comes back, and adds those made on it", async () => {
    const world = await makeWorld();
    const { home } = world;
    const { versions } = home.ctx.services.notes;
    const plan = (await home.api("POST", "/api/notes", { title: "Passage plan", content: textDoc("Leave on the ebb. Grimblestock.") })).body
      .note.id;
    await home.api("PATCH", `/api/notes/${plan}`, { content: textDoc("Leave on the ebb.") });
    const untouched = (await home.api("POST", "/api/notes", { title: "Stores", content: textDoc("Wobblethorpe biscuits.") })).body.note.id;
    await home.api("PATCH", `/api/notes/${untouched}`, { content: textDoc("Biscuits.") });
    const before = {
      plan: versions.list(plan).map((version) => version.id),
      untouched: versions.list(untouched).map((version) => version.id),
    };
    expect(before.plan).toHaveLength(1);
    expect(before.untouched).toHaveLength(1);

    await world.writeDrive();
    // The drive is not said to be encrypted: it has the pages as they are now, and no earlier version or word of one.
    const onDrive = new Database(path.join(world.drive, "data", "outpost.db"), { readonly: true });
    try {
      expect((onDrive.prepare("SELECT count(*) AS n FROM note_versions").get() as Json).n).toBe(0);
      expect((onDrive.prepare("SELECT count(*) AS n FROM drive_baseline WHERE kind = 'version'").get() as Json).n).toBe(0);
      expect((onDrive.prepare("SELECT count(*) AS n FROM notes").get() as Json).n).toBe(2);
    } finally {
      onDrive.close();
    }
    const holding: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/grimblestock|wobblethorpe/i.test(fs.readFileSync(full).toString("latin1")))
          holding.push(path.relative(world.drive, full));
      }
    };
    walk(world.drive);
    expect(holding).toEqual([]);

    await world.travel(async (away, api) => {
      expect(away.ctx.services.notes.versions.list(plan)).toEqual([]);
      await api("PATCH", `/api/notes/${plan}`, { content: textDoc("Leave on the ebb. Zennorquay by dusk.") });
      await api("PATCH", `/api/notes/${plan}`, { content: textDoc("Leave on the ebb. Zennorquay by dark.") });
      expect(away.ctx.services.notes.versions.list(plan).length).toBeGreaterThan(0);
    });

    const ready = await preview(world);
    expect(ready.state).toBe("ready");
    expect(ready.analysis!.alongside!.versions).toBeGreaterThan(0);
    const merged = await commit(world, ready);
    expect(merged.state, merged.error ?? "").toBe("completed");

    // Home's text is the drive's now; every version home had is still there, and those made on the drive beside them.
    expect(JSON.stringify((await home.api("GET", `/api/notes/${plan}`)).body.note.content)).toContain("Zennorquay by dark");
    const after = versions.list(plan).map((version) => version.id);
    expect(after).toEqual(expect.arrayContaining(before.plan));
    expect(after.length).toBeGreaterThan(before.plan.length);
    expect(JSON.stringify(versions.get(plan, before.plan[0]!).content)).toContain("Grimblestock");
    expect(versions.list(untouched).map((version) => version.id)).toEqual(before.untouched);
    expect(JSON.stringify(versions.get(untouched, before.untouched[0]!).content)).toContain("Wobblethorpe");

    // Undoing the merge takes back only what it added.
    const undone = (await home.api("POST", `/api/merge/${merged.id}/undo`, {})).body.merge as MergeDto;
    await home.ctx.jobs.whenIdle();
    expect(undone.error ?? null).toBeNull();
    expect(versions.list(plan).map((version) => version.id)).toEqual(expect.arrayContaining(before.plan));
    expect(versions.list(untouched).map((version) => version.id)).toEqual(before.untouched);
  }, 120_000);

  it("reads a drive written before highlights were recorded by dates, and takes nothing a drive's database cannot back up", async () => {
    const world = await makeWorld();
    const { home } = world;
    const water = await addFile(home, home.dir, "water.md", WATER);
    const homeDeleted = await mark(home.api, water, "safe to drink", "gone from home");
    await world.writeDrive();
    // As a drive written by an Outpost before this: no record of its highlights or versions.
    const file = path.join(world.drive, "data", "outpost.db");
    const old = new Database(file);
    old.exec(
      "DELETE FROM drive_baseline WHERE kind IN ('highlight', 'version'); DELETE FROM library_meta WHERE key = 'drive.baseline.alongside';",
    );
    old.close();

    let made = "";
    await world.travel(async (_away, api) => {
      // The drive's clock is the test's: a moment later than the drive was written.
      await new Promise((resolve) => setTimeout(resolve, 20));
      made = await mark(api, water, "At altitude", "made on the drive");
    });
    await home.api("DELETE", `/api/highlights/${homeDeleted}`);
    // Rows that are not highlights at all, as a damaged or hostile drive might hold.
    const bad = new Database(file);
    bad.pragma("foreign_keys = OFF");
    const insert = bad.prepare(
      "INSERT INTO document_highlights (id, document_id, page, chapter, exact, prefix, suffix, note, created_at, updated_at) VALUES (?, ?, NULL, NULL, ?, '', '', ?, ?, ?)",
    );
    const later = Date.now() + 60_000;
    insert.run("../../etc", water, "words", "", later, later);
    insert.run("too-long", water, "x".repeat(5000), "", later, later);
    insert.run("control", water, "bell\u0007", "", later, later);
    insert.run("no-document", "not-a-document-here", "words", "", later, later);
    bad.close();

    const ready = await preview(world);
    const merged = await commit(world, ready);
    expect(merged.state, merged.error ?? "").toBe("completed");
    const ids = (home.ctx.sqlite.prepare("SELECT id FROM document_highlights ORDER BY id").all() as Json[]).map((row) => row.id);
    expect(ids).toEqual([made]);
  }, 120_000);
});
