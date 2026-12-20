/**
 * Highlights on pages of reference archives: kept under the archive's name without its
 * date, listed for a page and for the archive, found by search, copied to Notes, and still
 * there when the archive is taken away and a copy of it is added again. The proxy adds the
 * script that marks them to each page without changing the page's sandbox.
 */
import fs from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { MAX_REFERENCE_HIGHLIGHTS_PER_PAGE, READER_MARKS_SCRIPT } from "@outpost/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { COURSE_BOOK, COURSE_NAME, COURSE_TITLE, COURSE_UUID } from "./course-archive.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { type NautilusArchive, startNautilusArchive, zimHeader } from "./nautilus-archive.ts";

// biome-ignore lint/suspicious/noExplicitAny: responses are read loosely in tests, as in helpers.ts
type Json = Record<string, any>;

let kiwix: NautilusArchive;
let app: TestApp;
let course: string;

async function addCourse(): Promise<string> {
  const location = app.ctx.services.storage.getDefault();
  const relPath = `collections/zim/${COURSE_BOOK}.zim`;
  fs.mkdirSync(path.dirname(path.join(location.path, relPath)), { recursive: true });
  fs.writeFileSync(path.join(location.path, relPath), zimHeader(COURSE_UUID));
  const imported = await app.api("POST", "/api/kiwix/import", { locationId: location.id, relPath });
  expect(imported.status, JSON.stringify(imported.body)).toBe(200);
  const id = imported.body.collection.id as string;
  const until = Date.now() + 10_000;
  while (!(app.ctx.services.collections.get(id)?.meta.kiwix as { enriched?: boolean } | undefined)?.enriched) {
    if (Date.now() > until) throw new Error("the course's details were never read");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  await app.ctx.services.kiwix.sync();
  return id;
}

beforeAll(async () => {
  kiwix = await startNautilusArchive();
  app = await createTestApp({ OUTPOST_KIWIX_URL: kiwix.url });
  course = await addCourse();
});
afterAll(async () => {
  await app?.close();
  await kiwix?.close();
});
beforeEach(() => {
  for (const { id } of app.ctx.sqlite.prepare("SELECT id FROM reference_highlights").all() as Json[]) {
    app.ctx.services.highlights.reference.remove(id);
  }
});

const mark = (body: Json) =>
  app.api("POST", "/api/reference-highlights", { collectionId: course, path: "lessons/halves", title: "Halves", ...body });
const found = async (words: string) =>
  ((await app.api("GET", `/api/search?q=${encodeURIComponent(words)}`)).body.results as Json[]).filter((hit) => hit.kind === "highlight");

describe("highlights on an archive's page", () => {
  it("marks a passage with a note, lists it for the page and the archive, edits it and removes it", async () => {
    const created = await mark({ exact: "two  equal\nparts", prefix: "A half is one of ", suffix: " of a whole.", note: "Zennorquay" });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const highlight = created.body.highlight;
    expect(highlight).toMatchObject({
      archive: COURSE_NAME,
      archiveTitle: COURSE_TITLE,
      collectionId: course,
      path: "lessons/halves",
      title: "Halves",
      exact: "two equal parts",
      note: "Zennorquay",
      url: `/library/highlights/${highlight.id}`,
      readerUrl: `/library/read/${course}/lessons/halves?highlight=${highlight.id}`,
    });

    const elsewhere = (await mark({ path: "lessons/quarters", title: "Quarters", exact: "four equal parts" })).body.highlight;
    const onPage = await app.api("GET", `/api/reference-highlights?collectionId=${course}&path=lessons/halves`);
    expect(onPage.body.highlights.map((entry: Json) => entry.id)).toEqual([highlight.id]);
    const inArchive = await app.api("GET", `/api/reference-highlights?collectionId=${course}`);
    expect(inArchive.body.highlights.map((entry: Json) => entry.id).sort()).toEqual([highlight.id, elsewhere.id].sort());

    // The same id serves either kind of highlight.
    const looked = await app.api("GET", `/api/highlights/${highlight.id}`);
    expect(looked.body).toMatchObject({ kind: "reference", highlight: { id: highlight.id } });
    const edited = await app.api("PATCH", `/api/highlights/${highlight.id}`, { note: "Porthcurnow", baseUpdatedAt: highlight.updatedAt });
    expect(edited.body.highlight).toMatchObject({ note: "Porthcurnow", collectionId: course });
    const stale = await app.api("PATCH", `/api/highlights/${highlight.id}`, { note: "older", baseUpdatedAt: highlight.updatedAt });
    expect(stale.status).toBe(409);

    // The list across everything names it beside documents' highlights.
    const all = await app.api("GET", "/api/highlights?q=Porthcurnow");
    expect(all.body.highlights).toEqual([]);
    expect(all.body.reference.map((entry: Json) => entry.id)).toEqual([highlight.id]);

    expect((await app.api("DELETE", `/api/highlights/${highlight.id}`)).status).toBe(200);
    expect((await app.api("GET", `/api/highlights/${highlight.id}`)).status).toBe(404);
    expect(await found("Porthcurnow")).toEqual([]);
  });

  it("is found by search by its words and its note, at an address that does not name a copy of the archive", async () => {
    const { highlight } = (await mark({ exact: "a snarbleduck of halves", note: "Trevossick" })).body;
    for (const words of ["snarbleduck", "Trevossick"]) {
      const hits = await found(words);
      expect(hits, words).toHaveLength(1);
      expect(hits[0]).toMatchObject({ title: "Halves", url: `/library/highlights/${highlight.id}` });
    }
  });

  it("keeps the same passage once, refuses nothing selected, too much, a page outside the archive and what is not an archive", async () => {
    const first = (await mark({ exact: "two equal parts", prefix: "one of " })).body.highlight;
    const again = (await mark({ exact: "two equal parts", prefix: "one of ", note: "Added the second time" })).body.highlight;
    expect(again).toMatchObject({ id: first.id, note: "Added the second time" });

    expect((await mark({ exact: "   " })).status).toBe(400);
    expect((await mark({ exact: "x".repeat(4001) })).status).toBe(400);
    expect((await mark({ exact: "words", path: "../../etc/passwd" })).status).toBe(400);
    expect((await mark({ exact: "words", collectionId: "not-a-collection" })).status).toBe(404);
    // What a page says of itself is only ever kept as plain words.
    const odd = (await mark({ exact: "tab\there\u0000", title: "Line\nbreak" })).body.highlight;
    expect(odd).toMatchObject({ exact: "tab here", title: "Line break" });
  });

  it("stops at the number of passages a page can be asked to mark", async () => {
    for (let i = 0; i < MAX_REFERENCE_HIGHLIGHTS_PER_PAGE; i++) {
      app.ctx.services.highlights.reference.create({ collectionId: course, path: "lessons/halves", exact: `passage ${i}` });
    }
    const over = await mark({ exact: "one too many" });
    expect(over.status).toBe(400);
    expect(over.body.error.message).toContain("500 highlights");
    expect((await mark({ path: "lessons/quarters", exact: "another page is fine" })).status).toBe(200);
  });

  it("copies an archive's highlights to a page in Notes with a link back to each", async () => {
    const { highlight } = (await mark({ exact: "two equal parts", note: "The whole idea" })).body;
    const copied = await app.api("POST", "/api/reference-highlights/to-notes", { collectionId: course });
    expect(copied.status, JSON.stringify(copied.body)).toBe(200);
    expect(copied.body.note.title).toBe(`Highlights from ${COURSE_TITLE}`);
    const page = JSON.stringify((await app.api("GET", `/api/notes/${copied.body.note.id}`)).body);
    expect(page).toContain("two equal parts");
    expect(page).toContain("The whole idea");
    expect(page).toContain(`/library/highlights/${highlight.id}`);
    expect((await app.api("POST", "/api/reference-highlights/to-notes", { collectionId: course, path: "lessons/none" })).status).toBe(400);
  });

  it("stays when the archive is taken away, and belongs to the copy added afterwards", async () => {
    const { highlight } = (await mark({ exact: "two equal parts", note: "Kept through an update" })).body;
    expect((await app.api("DELETE", `/api/collections/${course}?deleteFiles=true`)).status).toBe(200);
    await app.ctx.jobs.whenIdle();
    expect(app.ctx.services.collections.get(course)).toBeUndefined();

    const away = (await app.api("GET", `/api/highlights/${highlight.id}`)).body;
    expect(away).toMatchObject({ kind: "reference", highlight: { collectionId: null, readerUrl: null, archiveTitle: COURSE_TITLE } });
    // Still found, and still at the same address.
    expect((await found("Kept through an update"))[0]).toMatchObject({ url: `/library/highlights/${highlight.id}` });
    // A note can still be changed, and the highlight deleted, with the archive away.
    expect((await app.api("PATCH", `/api/highlights/${highlight.id}`, { note: "Kept through an update, twice" })).status).toBe(200);

    const before = course;
    course = await addCourse();
    expect(course).not.toBe(before);
    const back = (await app.api("GET", `/api/highlights/${highlight.id}`)).body.highlight;
    expect(back).toMatchObject({ collectionId: course, readerUrl: `/library/read/${course}/lessons/halves?highlight=${highlight.id}` });
    const onPage = await app.api("GET", `/api/reference-highlights?collectionId=${course}&path=lessons/halves`);
    expect(onPage.body.highlights.map((entry: Json) => entry.id)).toEqual([highlight.id]);
  });
});

describe("the script the proxy adds for highlights", () => {
  const page = () =>
    app.app.inject({ method: "GET", url: `/kiwix/open/content/${COURSE_BOOK}/lessons/halves`, headers: { host: "localhost" } });

  it("is on every page after the bridge, and the page's sandbox and policy are as they were", async () => {
    const response = await page();
    expect(response.statusCode).toBe(200);
    const scripts = [...response.body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
    expect(scripts[0]).toContain("outpost:reader");
    expect(scripts[1]).toBe(READER_MARKS_SCRIPT);
    const csp = String(response.headers["content-security-policy"]);
    expect(csp).toBe(
      "default-src 'self' http://localhost data: blob: 'unsafe-inline' 'unsafe-eval'; frame-ancestors 'self'; sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads",
    );
    expect(csp).not.toContain("allow-same-origin");
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("reports only to the page's own address, and takes passages only from the window framing it there", () => {
    expect(READER_MARKS_SCRIPT).not.toContain('"*"');
    expect(READER_MARKS_SCRIPT).not.toContain("</script");
    const listeners = new Map<string, (event: unknown) => void>();
    const sent: Array<{ message: Json; target: string }> = [];
    const parent = { postMessage: (message: Json, target: string) => sent.push({ message, target }) };
    const text = { data: "A half is one of two equal parts of a whole.", parentNode: { nodeName: "P" }, parentElement: null };
    const walker = () => {
      const left = [text];
      return { nextNode: () => left.shift() ?? null };
    };
    const set = new Map<string, unknown>();
    class Highlight {
      ranges: unknown[] = [];
      add(range: unknown) {
        this.ranges.push(range);
      }
    }
    const document = {
      body: {},
      head: { appendChild: () => {} },
      addEventListener: () => {},
      createTreeWalker: walker,
      createElement: () => ({}),
      createRange: () => ({ setStart() {}, setEnd() {}, startContainer: text }),
    };
    const window = {
      document,
      location: new URL(`http://192.168.1.20:8080/kiwix/open/content/${COURSE_BOOK}/lessons/halves`),
      parent,
      addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
      Highlight,
      CSS: { highlights: { set: (name: string, value: unknown) => set.set(name, value), delete: (name: string) => set.delete(name) } },
      Int32Array,
      Array,
      Math,
      String,
      setTimeout,
      clearTimeout,
    };
    runInNewContext(READER_MARKS_SCRIPT, window);
    const message = listeners.get("message")!;
    const marks = {
      type: "outpost:marks",
      path: window.location.pathname,
      marks: [
        { id: "h-1", exact: "two equal parts", prefix: "one of ", suffix: " of a whole" },
        { id: "h-2", exact: "words that are not on the page", prefix: "", suffix: "" },
      ],
    };

    // From another window, from the framing window at another address, and for another page: nothing happens.
    message({ source: {}, origin: "http://192.168.1.20:8080", data: marks });
    message({ source: parent, origin: "https://elsewhere.example", data: marks });
    message({ source: parent, origin: "null", data: marks });
    message({ source: parent, origin: "http://192.168.1.20:8080", data: { ...marks, path: "/kiwix/open/content/other/page" } });
    message({ source: parent, origin: "http://192.168.1.20:8080", data: { ...marks, type: "outpost:run" } });
    expect(sent).toEqual([]);
    expect(set.size).toBe(0);

    message({ source: parent, origin: "http://192.168.1.20:8080", data: marks });
    expect(sent).toEqual([
      {
        target: "http://192.168.1.20:8080",
        message: { type: "outpost:marked", path: window.location.pathname, found: ["h-1"], missing: ["h-2"], painted: true },
      },
    ]);
    expect((set.get("outpost-highlight") as Highlight).ranges).toHaveLength(1);
  });
});
