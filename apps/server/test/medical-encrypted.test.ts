/**
 * Encrypting a medical sheet erases what it said from the database file, its log and the
 * search index's own tables, as encrypting a page does; and sheets encrypted before that
 * was so are scrubbed once, on the next start, without the sheets themselves changing.
 */
import fs from "node:fs";
import path from "node:path";
import { emptyPlanBody, encryptedNoteDoc, PLAN_PHASES } from "@outpost/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const ARMOR = fs.readFileSync(path.join(import.meta.dirname, "fixtures/pgp/message-symmetric.asc"), "utf8").trim();
const FILLER = Array.from({ length: 200 }, (_, index) => `Ordinary sentence ${index}.`).join(" ");
const SECRETS = ["zyxquorvate", "zyxquorv", "flimbertwist", "flimbertw"];

let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function ok(method: string, url: string, body?: unknown) {
  const response = await app!.api(method, url, body);
  if (response.status !== 200) throw new Error(`${method} ${url}: ${response.status} ${JSON.stringify(response.body)}`);
  return response.body;
}

const page = (title: string) => ({
  title,
  content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: FILLER }] }] },
});

/** A plain sheet, with other pages written before and after it so that its passages share pages of the file. */
async function plainSheet(inSearch: boolean) {
  if (inSearch) await ok("PATCH", "/api/settings", { "medical.inSearch": true });
  for (let index = 0; index < 8; index += 1) await ok("POST", "/api/notes", page(`Other ${index}`));
  const record = {
    bloodGroup: "",
    medicines: [{ id: "m1", name: "zyxquorvate", dose: "5mg", when: "", keptWhere: "" }],
    allergies: [],
    conditions: [],
    notes: `flimbertwist diagnosis ${FILLER.slice(0, 3500)}`,
  };
  const { sheet } = await ok("POST", "/api/medical-sheets", { memberId: null, name: "Gran", record });
  for (let index = 0; index < 4; index += 1) await ok("POST", "/api/notes", page(`Later ${index}`));
  return sheet as { id: string; updatedAt: number };
}

/** Every file under a folder. */
function filesIn(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) filesIn(full, found);
    else if (entry.isFile()) found.push(full);
  }
  return found;
}

/** The words of the sheet still anywhere in the data directory's files, as they are now. */
function onDiskNow(words = SECRETS): string[] {
  const files = filesIn(path.join(app!.dir, "data"));
  return words.filter((word) => files.some((file) => fs.readFileSync(file).includes(word)));
}

/** The same once the log has been folded in. */
function leftOnDisk(words = SECRETS): string[] {
  app!.ctx.sqlite.pragma("wal_checkpoint(TRUNCATE)");
  return onDiskNow(words);
}

const record = (medicine: string, notes: string) => ({
  bloodGroup: "",
  medicines: [{ id: "m1", name: medicine, dose: "5mg", when: "", keptWhere: "" }],
  allergies: [],
  conditions: [],
  notes,
});

describe("encrypting a medical sheet", () => {
  for (const inSearch of [false, true]) {
    it(`leaves none of its words in the database file (${inSearch ? "in search" : "out of search"})`, async () => {
      app = await createTestApp({}, undefined, { voacapData: false });
      const sheet = await plainSheet(inSearch);
      expect(leftOnDisk()).toContain("zyxquorvate");
      const saved = await ok("PUT", `/api/medical-sheets/${sheet.id}`, {
        memberId: null,
        name: "Gran",
        armor: ARMOR,
        baseUpdatedAt: sheet.updatedAt,
      });
      expect(saved.sheet.encrypted).toBe(true);
      expect(leftOnDisk()).toEqual([]);
      const { sqlite } = app.ctx;
      expect(sqlite.pragma("secure_delete", { simple: true })).toBe(2);
      expect(sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
    });
  }
});

describe("a word removed by an ordinary edit, before encrypting", () => {
  it("is not left in the index's files once the sheet is encrypted", async () => {
    app = await createTestApp({}, undefined, { voacapData: false });
    let sheet = await plainSheet(true);
    sheet = (
      await ok("PUT", `/api/medical-sheets/${sheet.id}`, {
        memberId: null,
        name: "Gran",
        record: record("aspirin", `nothing much ${FILLER.slice(0, 3500)}`),
        baseUpdatedAt: sheet.updatedAt,
      })
    ).sheet;
    for (let index = 0; index < 4; index += 1) await ok("POST", "/api/notes", page(`Even later ${index}`));
    await ok("PUT", `/api/medical-sheets/${sheet.id}`, { memberId: null, name: "Gran", armor: ARMOR, baseUpdatedAt: sheet.updatedAt });
    expect(leftOnDisk([...SECRETS, "aspirin"])).toEqual([]);
    const { sqlite } = app.ctx;
    expect(sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
    for (const index of ["chunks_fts", "chunks_words"])
      sqlite.prepare(`INSERT INTO ${index}(${index}, rank) VALUES('integrity-check', 1)`).run();
  });

  it("nor for a page of notes", async () => {
    app = await createTestApp({}, undefined, { voacapData: false });
    for (let index = 0; index < 8; index += 1) await ok("POST", "/api/notes", page(`Other ${index}`));
    const paragraph = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
    let { note } = await ok("POST", "/api/notes", { title: "Combination", content: paragraph(`zyxquorvate flimbertwist ${FILLER}`) });
    for (let index = 0; index < 4; index += 1) await ok("POST", "/api/notes", page(`Later ${index}`));
    note = (
      await ok("PATCH", `/api/notes/${note.id}`, { content: paragraph(`Changed its mind. ${FILLER}`), baseUpdatedAt: note.updatedAt })
    ).note;
    for (let index = 0; index < 4; index += 1) await ok("POST", "/api/notes", page(`Even later ${index}`));
    await ok("PATCH", `/api/notes/${note.id}`, { content: encryptedNoteDoc(ARMOR), baseUpdatedAt: note.updatedAt });
    expect(leftOnDisk()).toEqual([]);
  });
});

describe("erasing a lot of freed space", () => {
  it("is left to a job in the worker, which the save says is still going on", async () => {
    app = await createTestApp({}, undefined, { voacapData: false });
    const sheet = await plainSheet(true);
    const { sqlite } = app.ctx;
    // Freed space of a pack deleted earlier, more than an encrypting save writes over at once.
    sqlite.exec("CREATE TABLE junk (b BLOB)");
    sqlite.prepare("INSERT INTO junk VALUES (randomblob(?))").run(2 * 1024 * 1024);
    sqlite.exec("DROP TABLE junk");
    app.ctx.services.search.setEraseInlineBytes(256 * 1024);
    const saved = await ok("PUT", `/api/medical-sheets/${sheet.id}`, {
      memberId: null,
      name: "Gran",
      armor: ARMOR,
      baseUpdatedAt: sheet.updatedAt,
    });
    expect(saved.erasing).toBe(true);
    await app.ctx.jobs.whenIdle();
    const jobs = (await ok("GET", "/api/jobs?types=database.erase")).jobs as Array<{ state: string }>;
    expect(jobs.map((job) => job.state)).toEqual(["succeeded"]);
    expect(leftOnDisk()).toEqual([]);
    expect(sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
    expect(sqlite.prepare("SELECT count(*) FROM sqlite_master WHERE name LIKE 'outpost_erasing%'").pluck().get()).toBe(0);
  });

  it("empties the write-ahead log once a reader that held it has finished", async () => {
    app = await createTestApp({}, undefined, { voacapData: false });
    const sheet = await plainSheet(false);
    const reader = new Database(path.join(app.dir, "data", "outpost.db"), { readonly: true, fileMustExist: true });
    reader.exec("BEGIN");
    reader.prepare("SELECT count(*) FROM medical_sheets").get();
    const saved = await ok("PUT", `/api/medical-sheets/${sheet.id}`, {
      memberId: null,
      name: "Gran",
      armor: ARMOR,
      baseUpdatedAt: sheet.updatedAt,
    });
    expect(saved.erasing).toBe(true);
    reader.exec("COMMIT");
    reader.close();
    // Nobody folds the log in by hand: Outpost tries again by itself.
    const deadline = Date.now() + 5000;
    while (onDiskNow().length > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
    expect(onDiskNow()).toEqual([]);
    expect(app.ctx.services.search.erasePending()).toBe(false);
  });
});

describe("encrypting a step of an emergency plan", () => {
  it("leaves none of what it said in the database file", async () => {
    app = await createTestApp({}, undefined, { voacapData: false });
    for (let index = 0; index < 8; index += 1) await ok("POST", "/api/notes", page(`Other ${index}`));
    const body = emptyPlanBody();
    const step = {
      id: "s1",
      phase: PLAN_PHASES[0]!.id,
      text: `The key is under the zyxquorvate stone by the flimbertwist. ${FILLER.slice(0, 500)}`,
      origin: null,
    };
    const input = { name: "Flood", kind: "other", kindText: "", templateId: null, emergencyNumber: "999", reviewEveryDays: 180 };
    const { plan } = await ok("POST", "/api/emergency-plans", { ...input, body: { ...body, steps: [step] } });
    for (let index = 0; index < 4; index += 1) await ok("POST", "/api/notes", page(`Later ${index}`));
    expect(leftOnDisk()).toContain("zyxquorvate");
    await ok("PUT", `/api/emergency-plans/${plan.id}`, { ...input, body: { ...plan.body, steps: [{ ...step, text: ARMOR }] } });
    expect(leftOnDisk()).toEqual([]);
  });
});

describe("sheets encrypted before that", () => {
  it("are scrubbed once on the next start, and the sheets are left exactly as they were", async () => {
    // Kept between starts (a directory of the test's own, which closing does not remove).
    const dir = tempDir("medical-scrub-");
    app = await createTestApp({}, dir, { voacapData: false });
    const sheet = await plainSheet(true);
    // As an earlier version saved it: the ciphertext in place of the record, the words left in freed space and the index.
    const { sqlite } = app.ctx;
    sqlite.prepare("UPDATE medical_sheets SET record = NULL, armor = ?, updated_at = updated_at + 1 WHERE id = ?").run(ARMOR, sheet.id);
    // Taken out of the index as earlier versions did, without erasing.
    sqlite.prepare("DELETE FROM search_entities WHERE kind = 'medical' AND entity_id = ?").run(sheet.id);
    expect(leftOnDisk()).not.toEqual([]);
    // An earlier version had no record of the scrub, done or not needed.
    sqlite.prepare("DELETE FROM library_meta WHERE key = 'medical.scrubbedEncrypted'").run();
    const before = sqlite.prepare("SELECT * FROM medical_sheets").all();
    await app.close();

    app = await createTestApp({}, dir, { voacapData: false });
    await app.ctx.jobs.whenIdle();
    const jobs = (await ok("GET", "/api/jobs?types=database.erase")).jobs as Array<{ state: string; title: string }>;
    expect(jobs.map((job) => [job.state, job.title])).toEqual([["succeeded", "Erasing what encrypted pages and sheets said"]]);
    expect(leftOnDisk()).toEqual([]);
    expect(app.ctx.sqlite.prepare("SELECT * FROM medical_sheets").all()).toEqual(before);
    expect(app.ctx.sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
    for (const index of ["chunks_fts", "chunks_words"])
      app.ctx.sqlite.prepare(`INSERT INTO ${index}(${index}, rank) VALUES('integrity-check', 1)`).run();
    // Other pages are still found.
    expect((await ok("GET", "/api/search?q=ordinary")).results.length).toBeGreaterThan(0);

    // And only once.
    await app.close();
    app = await createTestApp({}, dir, { voacapData: false });
    await app.ctx.jobs.whenIdle();
    expect(((await ok("GET", "/api/jobs?types=database.erase")).jobs as unknown[]).length).toBe(1);
  });

  it("is tried at most three times", async () => {
    const dir = tempDir("medical-scrub-");
    app = await createTestApp({}, dir, { voacapData: false });
    const sheet = await plainSheet(false);
    const { sqlite } = app.ctx;
    sqlite.prepare("UPDATE medical_sheets SET record = NULL, armor = ? WHERE id = ?").run(ARMOR, sheet.id);
    sqlite.prepare("DELETE FROM library_meta WHERE key = 'medical.scrubbedEncrypted'").run();
    // Three starts that each began it and never finished.
    sqlite.prepare("INSERT INTO library_meta (key, value) VALUES ('medical.scrubbedEncrypted.attempts', '3')").run();
    await app.close();
    app = await createTestApp({}, dir, { voacapData: false });
    await app.ctx.jobs.whenIdle();
    expect(((await ok("GET", "/api/jobs?types=database.erase")).jobs as unknown[]).length).toBe(0);
  });

  it("has nothing to do where no sheet is encrypted", async () => {
    app = await createTestApp({}, undefined, { voacapData: false });
    await app.ctx.jobs.whenIdle();
    expect(((await ok("GET", "/api/jobs?types=database.erase")).jobs as unknown[]).length).toBe(0);
  });
});
