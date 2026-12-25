/**
 * Whether kiwix-serve actually serves the archives Outpost has installed, and what Outpost
 * does when it does not (bead outpost-je5e).
 *
 * On a Raspberry Pi kiwix-serve answered, its container was "healthy" and Outpost said the
 * dictionary was ready, while kiwix-serve's catalogue was empty: a share that stopped
 * answering its check at 03:00 had the library file written without its archives and then
 * with them again 65 ms later, and kiwix-serve, which looks for a newer modification time
 * once a second in whole seconds, loaded the first and never noticed the second.
 */
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type LibraryBook, touchLibrary, writeLibrary } from "../src/modules/kiwix/library.ts";
import { servingTimings } from "../src/modules/kiwix/tuning.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const UUID = "b37270fd-f267-39ba-fc4f-9f3c720e5d8f";
const BOOK = "wiktionary_en-simple_all_nopic_2026-10";

const timings = { ...servingTimings };
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  Object.assign(servingTimings, timings);
});

function zimHeader(uuid = UUID): Buffer {
  const header = Buffer.alloc(80);
  header.writeUInt32LE(0x044d495a, 0);
  header.writeUInt16LE(6, 4);
  header.writeUInt16LE(3, 6);
  Buffer.from(uuid.replace(/-/g, ""), "hex").copy(header, 8);
  return header;
}

const catalogue = (ids: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><id>5bc5e5d7-ad3d-4b0f-8a3f-7b1c0b1d0e11</id><totalResults>${ids.length}</totalResults>${ids
    .map((id) => `<entry><id>urn:uuid:${id}</id><title>A book</title></entry>`)
    .join("")}</feed>`;

async function waitFor(check: () => boolean | Promise<boolean>, ms = 6000): Promise<void> {
  const until = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > until) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const seconds = (file: string) => Math.floor(fs.statSync(file).mtimeMs / 1000);

describe("the library file and kiwix-serve's --monitorLibrary", () => {
  /** kiwix-serve 3.8.2's check, as it is in kiwix-serve.cpp: once a second, whole seconds, strictly later. */
  function monitor(file: string) {
    let stamp = seconds(file);
    let loaded = fs.readFileSync(file, "utf8");
    return {
      poll() {
        const now = seconds(file);
        if (now > stamp) {
          stamp = now;
          loaded = fs.readFileSync(file, "utf8");
        }
      },
      loaded: () => loaded,
    };
  }

  it("dates each write after the last, so a second write in the same second is not missed", async () => {
    const dir = tempDir("outpost-library-");
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "library.xml");
    const book: LibraryBook = { id: UUID, path: "/storage/nas/docs/collections/zim/w.zim", title: "Wiktionary", language: "eng" };
    await writeLibrary(file, [book]);
    // Loaded long ago, as on the Pi.
    fs.utimesSync(file, Date.now() / 1000 - 3600, Date.now() / 1000 - 3600);
    const kiwix = monitor(file);
    // Early in a second, so that both writes fall in it, as they did 65 ms apart on the Pi.
    while (Date.now() % 1000 > 300) await new Promise((resolve) => setTimeout(resolve, 10));

    expect(await writeLibrary(file, [])).toBe(true); // the share did not answer its check
    kiwix.poll(); // kiwix-serve looked in between
    expect(kiwix.loaded()).not.toContain(UUID);
    expect(await writeLibrary(file, [book])).toBe(true); // it answered after all
    await new Promise((resolve) => setTimeout(resolve, 1100));
    kiwix.poll();
    expect(kiwix.loaded()).toContain(UUID);
  });

  it("can be touched to have kiwix-serve load it again, unchanged", async () => {
    const dir = tempDir("outpost-library-");
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "library.xml");
    await writeLibrary(file, []);
    const before = seconds(file);
    const content = fs.readFileSync(file, "utf8");
    await touchLibrary(file);
    expect(seconds(file)).toBeGreaterThan(before);
    expect(fs.readFileSync(file, "utf8")).toBe(content);
  });
});

/** A kiwix-serve whose catalogue is whatever the test says. */
async function fakeKiwix() {
  const state = { served: [] as string[] | null, entriesAsked: 0 };
  const server = http.createServer((request, response) => {
    const url = request.url ?? "";
    if (url === "/catalog/v2/root.xml") return response.end("<feed/>");
    if (url.startsWith("/catalog/v2/entries")) {
      state.entriesAsked += 1;
      if (state.served === null) {
        response.statusCode = 404;
        return response.end("nope");
      }
      response.setHeader("Content-Type", "application/atom+xml");
      return response.end(catalogue(state.served));
    }
    response.statusCode = 404;
    response.end("nope");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, state };
}

async function withBook(env: Record<string, string>) {
  const app: TestApp = await createTestApp(env);
  cleanups.push(() => app.close());
  const location = app.ctx.services.storage.getDefault();
  const relPath = `docs/collections/zim/${BOOK}.zim`;
  fs.mkdirSync(path.dirname(path.join(location.path, relPath)), { recursive: true });
  fs.writeFileSync(path.join(location.path, relPath), zimHeader());
  const libraryPath = app.ctx.config.kiwix.libraryPath;
  const id = (await app.api("POST", "/api/kiwix/import", { locationId: location.id, relPath })).body.collection.id as string;
  await waitFor(() => fs.readFileSync(libraryPath, "utf8").includes(UUID));
  return { app, id, libraryPath };
}

describe("whether kiwix-serve serves an installed archive", () => {
  it("says an archive kiwix-serve leaves out of its catalogue is not ready, asks it to load the library again, and is ready once it does", async () => {
    Object.assign(servingTimings, { catalogueFreshMs: 0, reloadGraceMs: 0, reloadEveryMs: 0 });
    const kiwix = await fakeKiwix();
    const { app, id, libraryPath } = await withBook({ OUTPOST_KIWIX_URL: kiwix.url });
    const before = seconds(libraryPath);

    const { body } = await app.api("GET", `/api/kiwix/books/${id}`);
    expect(body.book.ready).toBe(false);
    expect(body.reason).toMatch(/Kiwix is running but is not serving this collection/);
    expect((await app.api("GET", "/api/kiwix/books")).body.books[0].ready).toBe(false);
    expect((await app.api("GET", "/api/kiwix/status")).body).toMatchObject({
      available: true,
      problem: expect.stringMatching(/not serving 1 installed collection/),
    });
    // Asked to load it again: in another container, by dating the library file later.
    await waitFor(() => seconds(libraryPath) > before);

    kiwix.state.served = [UUID];
    await waitFor(async () => (await app.api("GET", `/api/kiwix/books/${id}`)).body.book.ready === true);
    expect((await app.api("GET", `/api/kiwix/books/${id}`)).body.reason).toBeNull();
    expect((await app.api("GET", "/api/kiwix/status")).body.problem).toBeNull();
  });

  it("gives kiwix-serve time to notice a library just written before judging it", async () => {
    Object.assign(servingTimings, { catalogueFreshMs: 0, reloadGraceMs: 60_000 });
    const kiwix = await fakeKiwix();
    const { app, id } = await withBook({ OUTPOST_KIWIX_URL: kiwix.url });
    expect((await app.api("GET", `/api/kiwix/books/${id}`)).body.book.ready).toBe(true);
  });

  it("asks the catalogue at most once in a while, not on every request", async () => {
    Object.assign(servingTimings, { catalogueFreshMs: 60_000, reloadGraceMs: 0 });
    const kiwix = await fakeKiwix();
    kiwix.state.served = [UUID];
    const { app, id } = await withBook({ OUTPOST_KIWIX_URL: kiwix.url });
    for (let i = 0; i < 5; i++) expect((await app.api("GET", `/api/kiwix/books/${id}`)).body.book.ready).toBe(true);
    expect(kiwix.state.entriesAsked).toBeLessThanOrEqual(1);
  });

  it("takes a kiwix-serve that cannot list its catalogue at its word that it is up", async () => {
    Object.assign(servingTimings, { catalogueFreshMs: 0, reloadGraceMs: 0 });
    const kiwix = await fakeKiwix();
    kiwix.state.served = null;
    const { app, id } = await withBook({ OUTPOST_KIWIX_URL: kiwix.url });
    expect((await app.api("GET", `/api/kiwix/books/${id}`)).body.book.ready).toBe(true);
  });
});

/**
 * A stand-in for the kiwix-serve program, for Outpost to run itself: it watches its library
 * file exactly as kiwix-serve 3.8.2 does (whole seconds, strictly later, once a second),
 * reloads on SIGHUP, and can be told to forget its library, as kiwix-serve on the Pi had.
 */
const FAKE_KIWIX_SERVE = `#!/usr/bin/env node
const fs = require("node:fs");
const http = require("node:http");
const args = process.argv.slice(2);
const port = Number(args[args.indexOf("--port") + 1]);
const library = args.at(-1);
const mtime = () => { try { return Math.floor(fs.statSync(library).mtimeMs / 1000); } catch { return 0; } };
let ids = [];
let hups = 0;
// As kiwix-serve 3.8 does: an archive once opened stays open, whatever the library says later.
const opened = new Map();
const load = () => {
  ids = [...fs.readFileSync(library, "utf8").matchAll(/<book id="([^"]+)"/g)].map((m) => m[1]);
  for (const [, file] of fs.readFileSync(library, "utf8").matchAll(/path="([^"]+)"/g)) {
    if (!opened.has(file)) { try { opened.set(file, fs.openSync(file, "r")); } catch {} }
  }
};
let stamp = mtime();
load();
let must = false;
process.on("SIGHUP", () => { hups += 1; must = true; });
setInterval(() => {
  const now = mtime();
  if (!must) must = now > stamp;
  if (must) { stamp = now; load(); must = false; }
}, 1000);
http.createServer((request, response) => {
  if (request.url === "/catalog/v2/root.xml") return response.end("<feed/>");
  if (request.url.startsWith("/catalog/v2/entries")) {
    return response.end("<feed>" + ids.map((id) => "<entry><id>urn:uuid:" + id + "</id></entry>").join("") + "</feed>");
  }
  if (request.url === "/test/forget") { ids = []; return response.end("forgotten"); }
  if (request.url === "/test/hups") return response.end(String(hups));
  if (request.url === "/test/pid") return response.end(String(process.pid));
  response.statusCode = 404;
  response.end("nope");
}).listen(port, "127.0.0.1");
`;

describe("a kiwix-serve Outpost runs itself", () => {
  it("is asked to load its library again when it has dropped an installed archive", async () => {
    Object.assign(servingTimings, { catalogueFreshMs: 0, reloadGraceMs: 0, reloadEveryMs: 0 });
    const dir = tempDir("outpost-fake-kiwix-");
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bin = path.join(dir, "kiwix-serve");
    fs.writeFileSync(bin, FAKE_KIWIX_SERVE, { mode: 0o755 });
    const { app, id } = await withBook({ OUTPOST_KIWIX_BIN: bin });
    const base = () => app.ctx.services.kiwix.connection.baseUrl()!;
    const ready = async () => (await app.api("GET", `/api/kiwix/books/${id}`)).body.book.ready === true;
    await waitFor(ready, 8000);

    // As on the Pi: kiwix-serve answers, but its catalogue has lost the archive.
    await fetch(`${base()}/test/forget`);
    const { body } = await app.api("GET", `/api/kiwix/books/${id}`);
    expect(body.book.ready).toBe(false);
    expect(body.reason).toMatch(/not serving this collection/);

    await waitFor(ready, 8000);
    expect(Number(await (await fetch(`${base()}/test/hups`)).text())).toBeGreaterThan(0);
  }, 20_000);
  it("is restarted when an archive is removed with its file, so that the file's space is freed", async () => {
    Object.assign(servingTimings, { catalogueFreshMs: 0, reloadGraceMs: 0, reloadEveryMs: 0 });
    const dir = tempDir("outpost-fake-kiwix-");
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bin = path.join(dir, "kiwix-serve");
    fs.writeFileSync(bin, FAKE_KIWIX_SERVE, { mode: 0o755 });
    const { app, id } = await withBook({ OUTPOST_KIWIX_BIN: bin });
    const base = () => app.ctx.services.kiwix.connection.baseUrl()!;
    await waitFor(async () => (await app.api("GET", `/api/kiwix/books/${id}`)).body.book.ready === true, 8000);
    const before = Number(await (await fetch(`${base()}/test/pid`)).text());

    const removed = await app.api("DELETE", `/api/collections/${id}`, { deleteFiles: true });
    expect(removed.status).toBe(200);
    // Nothing to tell: the process that held the file is gone, so its space is free.
    expect(removed.body).toEqual({ ok: true, deletedFiles: true });
    expect(() => process.kill(before, 0)).toThrow();
    await waitFor(async () => app.ctx.services.kiwix.connection.isUp(), 8000);
    expect(Number(await (await fetch(`${base()}/test/pid`)).text())).not.toBe(before);
  }, 20_000);

  it("is left running when an archive is removed and its file kept", async () => {
    Object.assign(servingTimings, { catalogueFreshMs: 0, reloadGraceMs: 0, reloadEveryMs: 0 });
    const dir = tempDir("outpost-fake-kiwix-");
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bin = path.join(dir, "kiwix-serve");
    fs.writeFileSync(bin, FAKE_KIWIX_SERVE, { mode: 0o755 });
    const { app, id } = await withBook({ OUTPOST_KIWIX_BIN: bin });
    const base = () => app.ctx.services.kiwix.connection.baseUrl()!;
    await waitFor(async () => (await app.api("GET", `/api/kiwix/books/${id}`)).body.book.ready === true, 8000);
    const before = Number(await (await fetch(`${base()}/test/pid`)).text());
    expect((await app.api("DELETE", `/api/collections/${id}`, { deleteFiles: false })).body).toEqual({ ok: true, deletedFiles: false });
    expect(Number(await (await fetch(`${base()}/test/pid`)).text())).toBe(before);
  }, 20_000);
});

describe("a kiwix-serve in another container", () => {
  it("cannot be restarted by Outpost, so removing an archive with its file says when its space is freed", async () => {
    Object.assign(servingTimings, { catalogueFreshMs: 0, reloadGraceMs: 0 });
    const kiwix = await fakeKiwix();
    kiwix.state.served = [UUID];
    const { app, id } = await withBook({ OUTPOST_KIWIX_URL: kiwix.url });
    const { body } = await app.api("DELETE", `/api/collections/${id}`, { deleteFiles: true });
    expect(body).toMatchObject({ ok: true, deletedFiles: true });
    expect(body.note).toMatch(/freed once Kiwix lets go of the file.*docker compose restart kiwix/);
  });

  it("says nothing more when the file is kept", async () => {
    const kiwix = await fakeKiwix();
    kiwix.state.served = [UUID];
    const { app, id } = await withBook({ OUTPOST_KIWIX_URL: kiwix.url });
    expect((await app.api("DELETE", `/api/collections/${id}`, { deleteFiles: false })).body).toEqual({ ok: true, deletedFiles: false });
  });
});
