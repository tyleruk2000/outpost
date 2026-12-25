import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHttpClient } from "../src/core/http.ts";
import { LOCK_FILE, takeInstanceLock } from "../src/core/instance-lock.ts";
import { collections, documents } from "../src/db/schema.ts";
import {
  cachePath,
  distFile,
  ensureKiwix,
  ensureRuntime,
  kiwixCachePath,
  kiwixSupports,
  parseShasums,
} from "../src/modules/portable/runtimes.ts";
import { extractOneFromTarGz } from "../src/modules/portable/tar.ts";
import { createTestApp, queueWaitingJobs, type TestApp } from "./helpers.ts";
import { holdDataFolder } from "./lock-holder.ts";
import { tempDir as sharedTempDir } from "./temp.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A minimal ustar archive with the given files. */
function tar(files: Record<string, Buffer>): Buffer {
  const blocks: Buffer[] = [];
  for (const [name, content] of Object.entries(files)) {
    const header = Buffer.alloc(512);
    header.write(name, 0, 100, "utf8");
    header.write("0000755\0", 100);
    header.write("0000000\0", 108);
    header.write("0000000\0", 116);
    header.write(`${content.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write("00000000000\0", 136);
    header.write("        ", 148);
    header.write("0", 156);
    header.write("ustar\0", 257);
    header.write("00", 263);
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
    blocks.push(header, content, Buffer.alloc((512 - (content.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

function tempDir(): string {
  const dir = sharedTempDir("outpost-portable-");
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Stands in for nodejs.org/dist: a checksum list and the runtime files. */
async function distServer(version: string, tamper = false) {
  const fakeNode = Buffer.from("#!/bin/sh\necho fake node\n");
  const archive = gzipSync(
    tar({
      [`node-${version}-linux-x64/README.md`]: Buffer.from("readme"),
      [`node-${version}-linux-x64/bin/node`]: fakeNode,
      [`node-${version}-linux-x64/bin/npm`]: Buffer.from("npm"),
    }),
  );
  const exe = Buffer.from("MZ fake windows node");
  const sha = (buffer: Buffer) => createHash("sha256").update(buffer).digest("hex");
  const sums = `${sha(archive)}  node-${version}-linux-x64.tar.gz\n${sha(exe)}  win-x64/node.exe\n`;
  const requests: string[] = [];
  const server = http.createServer((request, response) => {
    requests.push(request.url ?? "");
    if (request.url === `/${version}/SHASUMS256.txt`) return response.end(sums);
    if (request.url === `/${version}/node-${version}-linux-x64.tar.gz`)
      return response.end(tamper ? Buffer.concat([archive, Buffer.from("x")]) : archive);
    if (request.url === `/${version}/win-x64/node.exe`) return response.end(exe);
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, fakeNode, exe, requests };
}

describe("runtime downloads", () => {
  it("extracts exactly one file from a tar.gz stream", async () => {
    const dir = tempDir();
    const archive = path.join(dir, "a.tar.gz");
    const big = Buffer.alloc(70_000, 7);
    fs.writeFileSync(archive, gzipSync(tar({ "pkg/other": Buffer.from("no"), "pkg/bin/node": big, "pkg/after": Buffer.from("later") })));
    const out = path.join(dir, "node");
    expect(await extractOneFromTarGz(fs.createReadStream(archive), (name) => name === "pkg/bin/node", out)).toBe(true);
    expect(fs.readFileSync(out).equals(big)).toBe(true);
    expect(await extractOneFromTarGz(fs.createReadStream(archive), (name) => name === "pkg/missing", path.join(dir, "none"))).toBe(false);
  });

  it("fails, rather than ending the process, when the file it writes cannot be made", async () => {
    const dir = tempDir();
    const archive = path.join(dir, "a.tar.gz");
    fs.writeFileSync(archive, gzipSync(tar({ "pkg/bin/node": Buffer.alloc(70_000, 7) })));
    await expect(
      extractOneFromTarGz(fs.createReadStream(archive), (name) => name === "pkg/bin/node", path.join(dir, "gone", "node")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reads the published checksum list", () => {
    const sums = parseShasums(`${"a".repeat(64)}  node-v24.0.0-linux-x64.tar.gz\n${"b".repeat(64)}  win-x64/node.exe\nnot a line\n`);
    expect(sums.get("win-x64/node.exe")).toBe("b".repeat(64));
    expect(sums.size).toBe(2);
    expect(distFile("v24.0.0", "darwin-arm64")).toBe("node-v24.0.0-darwin-arm64.tar.gz");
    expect(distFile("v24.0.0", "win-arm64")).toBe("win-arm64/node.exe");
  });

  it("downloads, verifies, unpacks and caches a runtime", async () => {
    const dist = await distServer("v99.0.0");
    const dataDir = tempDir();
    const client = createHttpClient({ allowPrivate: true });
    cleanups.push(() => client.close());
    const file = await ensureRuntime({ dataDir, version: "v99.0.0", platform: "linux-x64", http: client, distBase: dist.base });
    expect(file).toBe(cachePath(dataDir, "v99.0.0", "linux-x64"));
    expect(fs.readFileSync(file).equals(dist.fakeNode)).toBe(true);
    const windows = await ensureRuntime({ dataDir, version: "v99.0.0", platform: "win-x64", http: client, distBase: dist.base });
    expect(fs.readFileSync(windows).equals(dist.exe)).toBe(true);
    // The second request for a cached runtime touches the network not at all.
    const before = dist.requests.length;
    await ensureRuntime({ dataDir, version: "v99.0.0", platform: "linux-x64", http: client, distBase: dist.base });
    expect(dist.requests.length).toBe(before);
    expect(fs.readdirSync(path.dirname(file))).toEqual(["node"]);
  });

  it("discards a runtime that does not match its checksum", async () => {
    const dist = await distServer("v99.0.0", true);
    const dataDir = tempDir();
    const client = createHttpClient({ allowPrivate: true });
    cleanups.push(() => client.close());
    await expect(ensureRuntime({ dataDir, version: "v99.0.0", platform: "linux-x64", http: client, distBase: dist.base })).rejects.toThrow(
      /checksum/,
    );
    expect(fs.existsSync(cachePath(dataDir, "v99.0.0", "linux-x64"))).toBe(false);
    await expect(
      ensureRuntime({ dataDir, version: "v99.0.0", platform: "darwin-arm64", http: client, distBase: dist.base }),
    ).rejects.toThrow(/no official build/);
  });
});

describe("the reader for reference collections", () => {
  it("is fetched from the Kiwix project's builds, checked and cached", async () => {
    const binary = Buffer.from("#!/bin/sh\necho kiwix-serve\n");
    const archive = gzipSync(
      tar({ "kiwix-tools_linux-x86_64-3.8.2/kiwix-manage": Buffer.from("manage"), "kiwix-tools_linux-x86_64-3.8.2/kiwix-serve": binary }),
    );
    const md5 = createHash("md5").update(archive).digest("hex");
    let corrupt = false;
    const server = http.createServer((request, response) => {
      if (request.url === "/kiwix-tools_linux-x86_64-3.8.2.tar.gz.md5")
        return response.end(`${md5}  kiwix-tools_linux-x86_64-3.8.2.tar.gz\n`);
      if (request.url === "/kiwix-tools_linux-x86_64-3.8.2.tar.gz")
        return response.end(corrupt ? archive.subarray(0, archive.length - 5) : archive);
      response.statusCode = 404;
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const distBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const client = createHttpClient({ allowPrivate: true });
    cleanups.push(() => client.close());

    const dataDir = tempDir();
    corrupt = true;
    await expect(ensureKiwix({ dataDir, platform: "linux-x64", http: client, distBase })).rejects.toThrow(/checksum/);
    expect(fs.existsSync(kiwixCachePath(dataDir, "linux-x64"))).toBe(false);
    corrupt = false;
    const file = await ensureKiwix({ dataDir, platform: "linux-x64", http: client, distBase });
    expect(fs.readFileSync(file).equals(binary)).toBe(true);
    expect(kiwixSupports("win-x64")).toBe(false);
    await expect(ensureKiwix({ dataDir, platform: "win-x64", http: client, distBase })).rejects.toThrow(/does not publish/);
  });
});

describe("writing a portable drive", () => {
  async function setup() {
    const bundle = tempDir();
    fs.mkdirSync(path.join(bundle, "server"), { recursive: true });
    fs.writeFileSync(path.join(bundle, "server", "outpost.mjs"), "console.log('outpost')\n");
    fs.mkdirSync(path.join(bundle, "web"));
    fs.writeFileSync(path.join(bundle, "web", "index.html"), "<!doctype html>");
    const app: TestApp = await createTestApp({ OUTPOST_APP_DIR: bundle });
    cleanups.push(() => app.close());
    const { ctx } = app;
    const location = ctx.services.storage.getDefault();

    // Runtimes are seeded into the cache so the test never needs the network.
    for (const platform of ["darwin-arm64", "win-x64"] as const) {
      const file = cachePath(ctx.config.dataDir, process.version, platform);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `runtime for ${platform}`);
    }

    const now = Date.now();
    const addCollection = (id: string, title: string, relPath: string, content: string) => {
      const full = path.join(location.path, relPath);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
      ctx.db
        .insert(collections)
        .values({
          id,
          kind: "zim",
          title,
          locationId: location.id,
          relPath,
          sizeBytes: content.length,
          meta: {},
          installedAt: now,
          updatedAt: now,
        })
        .run();
      ctx.services.search.upsert({ kind: "collection", entityId: id, title, url: `/library/collections/${id}`, sections: [] });
    };
    addCollection("c-knots", "Knots", "collections/zim/knots.zim", "ZIM knots data");
    addCollection("c-wiki", "Whole Wikipedia", "collections/zim/wiki.zim", "ZIM big wikipedia data");

    const addDocument = (id: string, title: string, text: string) => {
      const relPath = `documents/${id}/${title}.txt`;
      const full = path.join(location.path, relPath);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, text);
      ctx.db
        .insert(documents)
        .values({
          id,
          title,
          originalName: `${title}.txt`,
          mime: "text/plain",
          ext: "txt",
          sizeBytes: text.length,
          sha256: id,
          locationId: location.id,
          relPath,
          extraction: "done",
          createdAt: now,
          updatedAt: now,
        })
        .run();
      ctx.services.search.upsert({ kind: "document", entityId: id, title, url: `/library/documents/${id}`, sections: [{ text }] });
    };
    addDocument("d-tides", "Tide tables", "High water at Dover is at noon.");
    ctx.services.search.upsert({
      kind: "note",
      entityId: "n1",
      title: "Passage plan",
      url: "/notes/n1",
      sections: [{ text: "Leave on the ebb." }],
    });
    await app.api("PATCH", "/api/settings", { "downloads.concurrency": 4 });

    const drive = path.join(app.dir, "storage", "usb", "Outpost");
    fs.mkdirSync(path.dirname(drive), { recursive: true });
    return { app, drive, location, bundle };
  }

  const request = (drive: string, extra: Record<string, unknown> = {}) => ({
    targetPath: drive,
    platforms: ["darwin-arm64", "win-x64"],
    collectionIds: ["c-knots"],
    documents: "all",
    ...extra,
  });

  it("plans the copy with honest sizes and no surprises", async () => {
    const { app, drive } = await setup();
    const { status, body } = await app.api("POST", "/api/portable/plan", request(drive));
    expect(status).toBe(200);
    expect(body.problems).toEqual([]);
    expect(body.target).toMatchObject({ path: drive, exists: false, isOutpostDrive: false });
    expect(body.app.available).toBe(true);
    expect(body.runtimes).toEqual([
      { platform: "darwin-arm64", label: "Mac (Apple Silicon)", cached: true },
      { platform: "win-x64", label: "Windows (64-bit PC)", cached: true },
    ]);
    expect(body.collections).toEqual([{ id: "c-knots", title: "Knots", kind: "zim", bytes: 14, available: true, alreadyOnDrive: false }]);
    expect(body.documents.count).toBe(1);
    expect(body.needsConnection).toBe(false);
    expect(body.bytesToWrite).toBeGreaterThan(0);
  });

  it("writes a complete drive whose database holds only what was copied", async () => {
    const { app, drive, location } = await setup();
    const started = await app.api("POST", "/api/portable/build", request(drive));
    expect(started.status).toBe(200);
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
    expect(job.error).toBeNull();
    expect(job.state).toBe("succeeded");

    for (const file of [
      "Start Outpost.command",
      "Start Outpost.bat",
      "start-outpost.sh",
      "README.txt",
      "outpost-portable.json",
      "app/server/outpost.mjs",
      "app/web/index.html",
      "runtime/darwin-arm64/node",
      "runtime/win-x64/node.exe",
      "data/outpost.db",
      "library/.outpost-location.json",
      "library/collections/zim/knots.zim",
      "library/documents/d-tides/Tide tables.txt",
    ]) {
      expect(fs.existsSync(path.join(drive, file)), file).toBe(true);
    }
    expect(fs.existsSync(path.join(drive, "library/collections/zim/wiki.zim"))).toBe(false);
    expect(fs.existsSync(path.join(drive, "data/secret.key"))).toBe(false);
    if (process.platform !== "win32") expect(fs.statSync(path.join(drive, "Start Outpost.command")).mode & 0o111).not.toBe(0);
    expect(fs.readFileSync(path.join(drive, "README.txt"), "utf8")).toContain("Mac (Apple Silicon)");

    const manifest = JSON.parse(fs.readFileSync(path.join(drive, "outpost-portable.json"), "utf8"));
    expect(manifest).toMatchObject({
      format: "outpost-portable",
      platforms: ["darwin-arm64", "win-x64"],
      contents: { collections: 1, documents: 1 },
    });

    const db = new Database(path.join(drive, "data/outpost.db"), { readonly: true });
    try {
      const locations = db.prepare("SELECT id, path, is_default FROM storage_locations").all() as Array<{
        id: string;
        path: string;
        is_default: number;
      }>;
      expect(locations).toHaveLength(1);
      expect(locations[0]!.id).toBe(manifest.locationId);
      expect(locations[0]!.id).not.toBe(location.id);
      expect(db.prepare("SELECT id, location_id AS l FROM collections").all()).toEqual([{ id: "c-knots", l: manifest.locationId }]);
      expect(db.prepare("SELECT kind, entity_id AS e FROM search_entities ORDER BY kind, entity_id").all()).toEqual([
        { kind: "collection", e: "c-knots" },
        { kind: "document", e: "d-tides" },
        { kind: "note", e: "n1" },
      ]);
      // The full-text index went with the rows that were removed.
      expect(db.prepare("SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH 'wikipedia'").get()).toEqual({ n: 0 });
      expect(db.prepare("SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH 'dover'").get()).toEqual({ n: 1 });
      expect(db.prepare("SELECT count(*) AS n FROM jobs").get()).toEqual({ n: 0 });
      // A drive is carried to other networks: it has no business knowing this one's file servers or user names.
      expect(db.prepare("SELECT count(*) AS n FROM network_shares").get()).toEqual({ n: 0 });
      expect(db.prepare("SELECT value FROM settings WHERE key = 'downloads.concurrency'").get()).toEqual({ value: "4" });
    } finally {
      db.close();
    }
  });

  it("flushes every file it puts in place on the drive before the drive is marked complete", async () => {
    const { app, drive } = await setup();
    // Which file each open handle is, which were flushed, and in what order things were put in place.
    const opened = new Map<number, string>();
    const flushed = new Set<string>();
    const placed: Array<{ to: string; flushed: boolean }> = [];
    const open = fs.promises.open;
    const probe = await open(import.meta.filename, "r");
    await probe.close();
    const handleProto = Object.getPrototypeOf(probe) as fs.promises.FileHandle;
    const sync = handleProto.sync;
    const rename = fs.promises.rename;
    const spies = [
      vi.spyOn(fs.promises, "open").mockImplementation(async (file, ...rest) => {
        const handle = await open(file, ...(rest as [fs.OpenMode]));
        opened.set(handle.fd, path.resolve(String(file)));
        return handle;
      }),
      vi.spyOn(handleProto, "sync").mockImplementation(async function (this: fs.promises.FileHandle) {
        const file = opened.get(this.fd);
        if (file) flushed.add(file);
        return sync.call(this);
      }),
      vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
        const target = path.resolve(String(to));
        const root = [drive, fs.realpathSync(drive)].find((folder) => target.startsWith(`${folder}${path.sep}`));
        const source = path.resolve(String(from));
        // A folder put in place whole (the data folder) is flushed when every file in it is.
        const files = fs.statSync(source).isDirectory()
          ? (fs.readdirSync(source, { recursive: true }) as string[])
              .map((name) => path.join(source, String(name)))
              .filter((file) => fs.statSync(file).isFile())
          : [source];
        if (root) placed.push({ to: path.relative(root, target), flushed: files.every((file) => flushed.has(file)) });
        return rename(from, to);
      }),
    ];
    try {
      const started = await app.api("POST", "/api/portable/build", request(drive));
      await app.ctx.jobs.whenIdle();
      expect((await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job.state).toBe("succeeded");
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const manifestAt = placed.findIndex((entry) => entry.to === "outpost-portable.json");
    expect(manifestAt).toBeGreaterThan(0);
    for (const file of ["library/collections/zim/knots.zim", "library/documents/d-tides/Tide tables.txt", "runtime/darwin-arm64/node"]) {
      const at = placed.findIndex((entry) => entry.to === file);
      expect(at, file).toBeGreaterThanOrEqual(0);
      expect(at, file).toBeLessThan(manifestAt);
    }
    expect(placed.filter((entry) => !entry.flushed).map((entry) => entry.to)).toEqual([]);
  });

  it("holds no word of what it leaves out, in any table, index or file on the drive", async () => {
    const { app, drive } = await setup();
    const { ctx } = app;
    const now = Date.now();
    // A contact, left off the drive.
    const contact = await app.api("POST", "/api/contacts", {
      name: { prefix: "", given: "Zyxquorvate", additional: "", family: "Flimbertwist", suffix: "" },
      phones: [{ type: "mobile", value: "07700 900461" }],
      note: "Glorbaxin allergy",
    });
    expect(contact.status).toBe(200);
    // The collection not chosen ("Whole Wikipedia"), with places, map features and figures read from it.
    ctx.services.search.upsert({
      kind: "collection",
      entityId: "c-wiki",
      title: "Whole Wikipedia",
      url: "/library/collections/c-wiki",
      sections: [{ text: "Thrumbleweed" }],
    });
    ctx.sqlite
      .prepare("INSERT INTO places (collection_id, name, alt_names, lat, lon) VALUES ('c-wiki', 'Quoxtonbury', 'Quoxtonbury Magna', 1, 2)")
      .run();
    ctx.sqlite
      .prepare(
        `INSERT INTO reference_features (collection_id, provider, source_id, layer, name, alt_names, lat, lon, props, provenance, accuracy, publisher, license, retrieved_at)
         VALUES ('c-wiki', 'import', 'x1', 'places', 'Plinthwarden', '', 1, 2, '{}', 'user', 'exact', 'Someone', 'CC0', ?)`,
      )
      .run(now);
    ctx.sqlite
      .prepare(
        `INSERT INTO country_figures (collection_id, country, indicator, source_title, publisher, notes, retrieved_at)
         VALUES ('c-wiki', 'GB', 'x', 'Vortlemig report', 'Someone', '', ?)`,
      )
      .run(now);
    // The document left off, with its extracted text and cover.
    fs.mkdirSync(path.join(ctx.config.dataDir, "extracted"), { recursive: true });
    fs.writeFileSync(path.join(ctx.config.dataDir, "extracted", "d-tides.json"), JSON.stringify({ sections: [{ text: "Snarbleduck" }] }));
    fs.writeFileSync(path.join(ctx.config.dataDir, "extracted", "d-tides.ocr.json"), JSON.stringify([{ text: "Snarbleduck" }]));
    fs.mkdirSync(path.join(ctx.config.dataDir, "covers"), { recursive: true });
    fs.writeFileSync(path.join(ctx.config.dataDir, "covers", "d-tides.jpg"), "Snarbleduck cover");
    // A conversation does not go. Nor does an earlier version of a page that travels, on a drive not said to be
    // encrypted: it holds words since taken out of the page.
    const note = (await app.api("POST", "/api/notes", { title: "Shopping", content: { type: "doc", content: [] } })).body.note;
    ctx.sqlite
      .prepare(
        "INSERT INTO note_versions (id, note_id, title, content, saved_at) VALUES ('v1', ?, 'Grimblestock', '{\"text\":\"Grimblestock\"}', ?)",
      )
      .run(note.id, now);
    ctx.sqlite
      .prepare("INSERT INTO chat_conversations (id, title, created_at, updated_at) VALUES ('chat1', 'Wobblethorpe', ?, ?)")
      .run(now, now);

    const started = await app.api("POST", "/api/portable/build", request(drive, { documents: "none", contacts: "none" }));
    expect(started.status).toBe(200);
    await ctx.jobs.whenIdle();
    expect((await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job.state).toBe("succeeded");

    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) files.push(full);
      }
    };
    walk(drive);
    const markers = [
      "zyxquorvate",
      "flimbertwist",
      "900461",
      "glorbaxin",
      "thrumbleweed",
      "quoxtonbury",
      "plinthwarden",
      "vortlemig",
      "dover",
      "snarbleduck",
      "wobblethorpe",
      "grimblestock",
    ];
    const found: string[] = [];
    for (const file of files) {
      const bytes = fs.readFileSync(file).toString("latin1").toLowerCase();
      for (const marker of markers) if (bytes.includes(marker)) found.push(`${marker} in ${path.relative(drive, file)}`);
    }
    expect(found).toEqual([]);

    // What it does carry is sound and found.
    const db = new Database(path.join(drive, "data/outpost.db"), { readonly: false });
    try {
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
      for (const index of ["chunks_fts", "chunks_words", "places_fts", "reference_features_fts"])
        expect(() => db.prepare(`INSERT INTO ${index}(${index}, rank) VALUES ('integrity-check', 1)`).run(), index).not.toThrow();
      expect(db.prepare("SELECT count(*) AS n FROM note_versions").get()).toEqual({ n: 0 });
      expect(db.prepare("SELECT count(*) AS n FROM drive_baseline WHERE kind = 'version'").get()).toEqual({ n: 0 });
      expect(db.prepare("SELECT title FROM notes").all()).toEqual([{ title: "Shopping" }]);
      expect(db.prepare("SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH 'grimblestock'").get()).toEqual({ n: 0 });
      expect(db.prepare("SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH 'ebb'").get()).toEqual({ n: 1 });
      expect(db.prepare("SELECT count(*) AS n FROM chunks_words WHERE chunks_words MATCH 'knots'").get()).toEqual({ n: 1 });
    } finally {
      db.close();
    }
  });

  describe("updated without what it carried before", () => {
    const filesUnder = (dir: string, found: string[] = []) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) filesUnder(full, found);
        else if (entry.isFile()) found.push(full);
      }
      return found;
    };
    const holding = (drive: string, words: string[]) =>
      filesUnder(drive).flatMap((file) => {
        const text = fs.readFileSync(file).toString("latin1").toLowerCase();
        return words.filter((word) => text.includes(word)).map((word) => `${word} in ${path.relative(drive, file)}`);
      });
    const withContact = async (app: TestApp) =>
      expect(
        (
          await app.api("POST", "/api/contacts", {
            name: { prefix: "", given: "Zyxquorvate", additional: "", family: "Flimbertwist", suffix: "" },
            phones: [{ type: "mobile", value: "07700 900461" }],
          })
        ).status,
      ).toBe(200);
    const build = async (app: TestApp, body: Record<string, unknown>) => {
      const started = await app.api("POST", "/api/portable/build", body);
      expect(started.status, JSON.stringify(started.body)).toBe(200);
      await app.ctx.jobs.whenIdle();
      const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
      expect(job.state, job.error).toBe("succeeded");
      return job;
    };

    it("says so before it starts, removes the earlier copy that still holds them, and touches nothing else", async () => {
      const { app, drive } = await setup();
      await withContact(app);
      await build(app, request(drive));
      expect(holding(drive, ["flimbertwist"])).not.toEqual([]);
      // Things of the person's own on the drive, and a link named as an earlier copy would be.
      const outside = path.join(app.dir, "outside");
      fs.mkdirSync(outside);
      fs.writeFileSync(path.join(outside, "keep.txt"), "Flimbertwist's own file");
      fs.writeFileSync(path.join(drive, "my-list.txt"), "flimbertwist shopping");
      fs.mkdirSync(path.join(drive, "data-before-update-mine"));
      fs.writeFileSync(path.join(drive, "data-before-update-mine", "x.txt"), "mine");
      fs.symlinkSync(outside, path.join(drive, "data-before-update-2020-01-01-00-00-00"));

      const update = request(drive, { contacts: "none", replaceExisting: true });
      const plan = (await app.api("POST", "/api/portable/plan", update)).body;
      expect(plan.earlierCopies).toEqual({ copies: [], leftOff: ["contacts"], removeByDefault: true });
      expect(plan.warnings.join(" ")).toContain("the earlier copy of the drive's data kept on the drive still holds them");
      const job = await build(app, update);
      expect(job.result.removedEarlier).toHaveLength(1);

      expect(fs.readdirSync(drive).filter((name) => /^data-before-update-\d/.test(name))).toEqual([
        "data-before-update-2020-01-01-00-00-00",
      ]);
      const hits = holding(drive, ["zyxquorvate", "flimbertwist", "900461"]).filter((hit) => !hit.endsWith("my-list.txt"));
      expect(hits).toEqual([]);
      expect(fs.readFileSync(path.join(drive, "my-list.txt"), "utf8")).toBe("flimbertwist shopping");
      expect(fs.readFileSync(path.join(drive, "data-before-update-mine", "x.txt"), "utf8")).toBe("mine");
      expect(fs.readFileSync(path.join(outside, "keep.txt"), "utf8")).toBe("Flimbertwist's own file");
    });

    it("keeps the earlier copy when asked, shows it with its date, and removes it from the drive's screen", async () => {
      const { app, drive } = await setup();
      await withContact(app);
      await build(app, request(drive));
      await build(app, request(drive, { contacts: "none", replaceExisting: true, earlierCopy: "keep" }));
      const plan = (await app.api("POST", "/api/portable/plan", request(drive, { replaceExisting: true }))).body;
      expect(plan.earlierCopies.copies).toHaveLength(1);
      expect(plan.earlierCopies.removeByDefault).toBe(false);
      const [copy] = plan.earlierCopies.copies;
      expect(Number.isNaN(Date.parse(copy.savedAt))).toBe(false);
      expect(holding(drive, ["flimbertwist"])).not.toEqual([]);

      const refused = await app.api("POST", "/api/portable/earlier-copies/remove", { targetPath: drive, name: "library" });
      expect(refused.status).toBe(400);
      expect(fs.existsSync(path.join(drive, "library"))).toBe(true);
      const removed = await app.api("POST", "/api/portable/earlier-copies/remove", { targetPath: drive, name: copy.name });
      expect(removed.status).toBe(200);
      expect(removed.body.earlierCopies).toEqual([]);
      expect(holding(drive, ["zyxquorvate", "flimbertwist", "900461"])).toEqual([]);
    });
  });

  describe("earlier versions of pages", () => {
    const filesUnder = (dir: string, found: string[] = []) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) filesUnder(full, found);
        else if (entry.isFile()) found.push(full);
      }
      return found;
    };
    /** Every file on the drive that holds the word only an earlier version has. */
    const holdingTheWord = (drive: string) =>
      filesUnder(drive)
        .filter((file) => fs.readFileSync(file).toString("latin1").toLowerCase().includes("grimblestock"))
        .map((file) => path.relative(drive, file));
    /** A page whose earlier version holds a word the page no longer has. */
    const withVersion = async (app: TestApp) => {
      const note = (await app.api("POST", "/api/notes", { title: "Shopping", content: { type: "doc", content: [] } })).body.note;
      app.ctx.sqlite
        .prepare(
          "INSERT INTO note_versions (id, note_id, title, content, saved_at) VALUES ('v1', ?, 'Grimblestock', '{\"text\":\"Grimblestock\"}', ?)",
        )
        .run(note.id, Date.now());
    };
    const build = async (app: TestApp, body: Record<string, unknown>) => {
      const started = await app.api("POST", "/api/portable/build", body);
      expect(started.status, JSON.stringify(started.body)).toBe(200);
      await app.ctx.jobs.whenIdle();
      const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
      expect(job.state, job.error).toBe("succeeded");
      return job;
    };
    const versionsOn = (drive: string) => {
      const db = new Database(path.join(drive, "data/outpost.db"), { readonly: true });
      try {
        return {
          rows: (db.prepare("SELECT title FROM note_versions").all() as Array<{ title: string }>).map((row) => row.title),
          recorded: (db.prepare("SELECT count(*) AS n FROM drive_baseline WHERE kind = 'version'").get() as { n: number }).n,
        };
      } finally {
        db.close();
      }
    };
    const manifestOf = (drive: string) => JSON.parse(fs.readFileSync(path.join(drive, "outpost-portable.json"), "utf8"));
    const earlierCopiesOn = (drive: string) => fs.readdirSync(drive).filter((name) => /^data-before-update-\d/.test(name));

    it("stay at home unless the drive is said to be encrypted, and travel when it is", async () => {
      const { app, drive } = await setup();
      await withVersion(app);
      await build(app, request(drive));
      expect(versionsOn(drive)).toEqual({ rows: [], recorded: 0 });
      expect(holdingTheWord(drive)).toEqual([]);
      expect(manifestOf(drive)).toMatchObject({ earlierVersions: false, contents: { versions: 0 } });
      // Home keeps them.
      expect(app.ctx.sqlite.prepare("SELECT title FROM note_versions").all()).toEqual([{ title: "Grimblestock" }]);

      const { app: other, drive: encrypted } = await setup();
      await withVersion(other);
      await build(other, request(encrypted, { driveEncrypted: true }));
      expect(versionsOn(encrypted)).toEqual({ rows: ["Grimblestock"], recorded: 1 });
      expect(manifestOf(encrypted)).toMatchObject({ earlierVersions: true, contents: { versions: 1 } });
    });

    it("leave a drive updated without saying it is encrypted, the earlier copy that holds them with them", async () => {
      const { app, drive } = await setup();
      await withVersion(app);
      await build(app, request(drive, { driveEncrypted: true }));
      // Updated as an encrypted drive, the earlier copy is kept as ever, and holds them too.
      await build(app, request(drive, { driveEncrypted: true, replaceExisting: true }));
      expect(earlierCopiesOn(drive)).toHaveLength(1);
      expect(holdingTheWord(drive)).toHaveLength(2);

      const update = request(drive, { replaceExisting: true });
      const plan = (await app.api("POST", "/api/portable/plan", update)).body;
      expect(plan.problems).toEqual([]);
      expect(plan.earlierCopies).toMatchObject({ leftOff: ["earlier versions of pages"], removeByDefault: true });
      expect(plan.warnings.join(" ")).toContain("This write leaves off the earlier versions of pages");

      // Keeping the earlier copy would keep them on the drive: refused, and nothing on the drive is touched.
      const keep = { ...update, earlierCopy: "keep" };
      const keepPlan = (await app.api("POST", "/api/portable/plan", keep)).body;
      expect(keepPlan.problems.join(" ")).toContain("it cannot be kept");
      const refused = await app.api("POST", "/api/portable/build", keep);
      expect(refused.status).toBe(409);
      expect(earlierCopiesOn(drive)).toHaveLength(1);
      expect(versionsOn(drive).rows).toEqual(["Grimblestock"]);

      const job = await build(app, update);
      expect(job.result.removedEarlier).toHaveLength(2);
      expect(earlierCopiesOn(drive)).toEqual([]);
      expect(versionsOn(drive)).toEqual({ rows: [], recorded: 0 });
      expect(holdingTheWord(drive)).toEqual([]);
      expect(manifestOf(drive).earlierVersions).toBe(false);
      // Nothing is left to leave off: the next update keeps its earlier copy, as any other does.
      const next = (await app.api("POST", "/api/portable/plan", update)).body;
      expect(next.earlierCopies).toMatchObject({ leftOff: [], removeByDefault: false });
    });

    it("are remembered while an earlier copy may hold them, and come when a drive is later said to be encrypted", async () => {
      const { app, drive } = await setup();
      await withVersion(app);
      await build(app, request(drive));
      await build(app, request(drive, { driveEncrypted: true, replaceExisting: true }));
      expect(versionsOn(drive)).toEqual({ rows: ["Grimblestock"], recorded: 1 });

      // Home's versions are removed, and the drive written again as encrypted: its data holds none now, but the
      // earlier copy kept beside it does, so the drive still counts as holding them.
      app.ctx.sqlite.prepare("DELETE FROM note_versions").run();
      await build(app, request(drive, { driveEncrypted: true, replaceExisting: true }));
      expect(versionsOn(drive).rows).toEqual([]);
      expect(holdingTheWord(drive)).not.toEqual([]);
      expect(manifestOf(drive)).toMatchObject({ earlierVersions: true, contents: { versions: 0 } });

      const job = await build(app, request(drive, { replaceExisting: true }));
      expect(job.result.removedEarlier.length).toBeGreaterThan(0);
      expect(holdingTheWord(drive)).toEqual([]);
    });
  });

  it("copies no document through a link put in its place", async () => {
    const { app, drive, location } = await setup();
    const secret = path.join(app.dir, "not-in-storage.txt");
    fs.writeFileSync(secret, "the computer's own secret");
    const kept = path.join(location.path, "documents/d-tides/Tide tables.txt");
    fs.rmSync(kept);
    fs.symlinkSync(secret, kept);
    const started = await app.api("POST", "/api/portable/build", request(drive));
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
    expect(job.state).toBe("failed");
    expect(job.error).toBe('"Tide tables" was not copied. This file has been replaced by a link, so Outpost will not open it.');
    expect(fs.existsSync(path.join(drive, "library/documents/d-tides/Tide tables.txt"))).toBe(false);
  });

  it("carries the cover of each book it carries, and no other", async () => {
    const { app, drive } = await setup();
    const covers = path.join(app.ctx.config.dataDir, "covers");
    fs.mkdirSync(covers, { recursive: true });
    fs.writeFileSync(path.join(covers, "d-tides.jpg"), "cover of the tide tables");
    fs.writeFileSync(path.join(covers, "d-gone.png"), "cover of a book not carried");
    await app.api("POST", "/api/portable/build", request(drive));
    await app.ctx.jobs.whenIdle();
    expect(fs.readFileSync(path.join(drive, "data/covers/d-tides.jpg"), "utf8")).toBe("cover of the tide tables");
    expect(fs.existsSync(path.join(drive, "data/covers/d-gone.png"))).toBe(false);
  });

  it("refuses to write a drive while Outpost runs from it", async () => {
    const { app, drive } = await setup();
    fs.mkdirSync(path.join(drive, "data"), { recursive: true });
    const running = await holdDataFolder(path.join(drive, "data"));
    try {
      const refused = await app.api("POST", "/api/portable/build", request(drive));
      expect(refused.status).toBe(409);
      expect(refused.body.error.message).toMatch(/^Outpost is running from this drive/);
      expect(fs.readdirSync(drive).sort()).toEqual(["data"]);
    } finally {
      await running.stop();
    }
    // Once it has stopped, the drive can be written.
    expect((await app.api("POST", "/api/portable/plan", request(drive))).status).toBe(200);
  });

  // Permissions do not stop the administrator, and Windows has none of this kind.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "refuses to write a drive when it could not tell whether Outpost runs from it, and says so",
    async () => {
      const { app, drive } = await setup();
      const data = path.join(drive, "data");
      // A drive Outpost has run from, whose lock cannot be opened now: whether one runs from it is not known.
      takeInstanceLock(data).release();
      const lock = path.join(data, LOCK_FILE);
      const before = fs.readdirSync(data).sort();
      fs.chmodSync(lock, 0);
      try {
        for (const route of ["plan", "build"]) {
          const refused = await app.api("POST", `/api/portable/${route}`, request(drive));
          expect(refused.status, route).toBe(503);
          expect(refused.body.error.code, route).toBe("storage_unavailable");
          const said: string = refused.body.error.message;
          expect(said.startsWith(`Outpost could not tell whether another Outpost is using ${data} (`), `${route}: ${said}`).toBe(true);
          expect(said, route).toMatch(/\)\. Check the drive, then try again\.$/);
          // Not taken for "nothing runs from it", nor for "one does".
          expect(said, route).not.toMatch(/Outpost is running from this drive/);
        }
        // Nothing was written, and nothing was set going to write it.
        expect(fs.readdirSync(drive).sort()).toEqual(["data"]);
        expect(fs.readdirSync(data).sort()).toEqual(before);
        expect(app.ctx.sqlite.prepare("SELECT count(*) AS n FROM jobs WHERE type = 'portable.build'").get()).toEqual({ n: 0 });
      } finally {
        fs.chmodSync(lock, 0o600);
      }
      // Once the lock can be opened again, the drive can be written.
      expect((await app.api("POST", "/api/portable/plan", request(drive))).status).toBe(200);
    },
  );

  it("writes a drive whose data folder holds a file of the lock's name that is not a lock, and keeps that file", async () => {
    const { app, drive } = await setup();
    const build = async (body: Record<string, unknown>) => {
      const started = await app.api("POST", "/api/portable/build", body);
      expect(started.status, JSON.stringify(started.body)).toBe(200);
      await app.ctx.jobs.whenIdle();
      const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
      expect(job.state, job.error).toBe("succeeded");
    };
    await build(request(drive));
    fs.writeFileSync(path.join(drive, "data", "instance.lock"), "kept as it was\n");
    await build(request(drive, { replaceExisting: true }));
    const aside = fs.readdirSync(drive).filter((name) => name.startsWith("data-before-update-"));
    expect(aside).toHaveLength(1);
    expect(fs.readFileSync(path.join(drive, aside[0] as string, "instance.lock"), "utf8")).toBe("kept as it was\n");
    expect(fs.existsSync(path.join(drive, "data", "instance.lock"))).toBe(false);
  });

  it("refuses a second drive while one is waiting to be written, however much other work has been queued since", async () => {
    const { app, drive } = await setup();
    queueWaitingJobs(app, "portable.build", 1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    queueWaitingJobs(app, "test.other", 150);
    const second = await app.api("POST", "/api/portable/build", request(drive));
    expect(second.status).toBe(409);
    expect(second.body.error.message).toContain("A drive is already being written");
  });

  it("starts from the drive as its own installation, wherever the drive is mounted", async () => {
    const { app, drive } = await setup();
    await app.api("POST", "/api/portable/build", request(drive));
    await app.ctx.jobs.whenIdle();

    // Unplug and plug in elsewhere: the folder now has a different path.
    const elsewhere = path.join(tempDir(), "E-drive", "Outpost");
    fs.mkdirSync(path.dirname(elsewhere), { recursive: true });
    fs.renameSync(drive, elsewhere);

    const { buildApp } = await import("../src/app.ts");
    const { loadConfig } = await import("../src/config.ts");
    const portable = await buildApp(
      loadConfig({
        NODE_ENV: "test",
        OUTPOST_PORTABLE: "true",
        OUTPOST_DATA_DIR: path.join(elsewhere, "data"),
        OUTPOST_STORAGE_ROOTS: path.join(elsewhere, "library"),
        OUTPOST_WEB_DIR: path.join(elsewhere, "app/web"),
        OUTPOST_CATALOG_DIR: path.join(elsewhere, "app/catalog"),
      }),
    );
    await portable.app.ready();
    cleanups.push(() => portable.app.close());
    const inject = async (url: string) => (await portable.app.inject({ method: "GET", url, headers: { host: "localhost" } })).json();

    const storage = await inject("/api/storage/locations");
    expect(storage.locations).toHaveLength(1);
    expect(storage.locations[0]).toMatchObject({ status: "available", path: path.join(elsewhere, "library"), isDefault: true });
    expect((await inject("/api/search?q=dover ")).total).toBe(1);
    expect((await inject("/api/search?q=ebb ")).total).toBe(1);
    expect((await inject("/api/system")).portable).toBe(true);
    expect(portable.ctx.services.storage.resolve(storage.locations[0].id, "collections/zim/knots.zim")).toBe(
      path.join(elsewhere, "library/collections/zim/knots.zim"),
    );
  });

  it("updates a drive by copying only what changed, and keeps what the drive held", async () => {
    const { app, drive } = await setup();
    await app.api("POST", "/api/portable/build", request(drive));
    await app.ctx.jobs.whenIdle();
    const copied = path.join(drive, "library/collections/zim/knots.zim");
    const firstWrite = fs.statSync(copied).mtimeMs;

    // Without confirmation an existing drive is not touched.
    const refused = await app.api("POST", "/api/portable/build", request(drive, { collectionIds: ["c-knots", "c-wiki"] }));
    expect(refused.status).toBe(409);
    expect(refused.body.error.details.needsConfirmation).toBe(true);

    const plan = (await app.api("POST", "/api/portable/plan", request(drive, { collectionIds: ["c-knots", "c-wiki"] }))).body;
    expect(plan.target.isOutpostDrive).toBe(true);
    expect(plan.collections.map((item: { id: string; alreadyOnDrive: boolean }) => [item.id, item.alreadyOnDrive])).toEqual([
      ["c-knots", true],
      ["c-wiki", false],
    ]);

    const again = await app.api(
      "POST",
      "/api/portable/build",
      request(drive, { collectionIds: ["c-knots", "c-wiki"], replaceExisting: true }),
    );
    expect(again.status).toBe(200);
    await app.ctx.jobs.whenIdle();
    expect((await app.api("GET", `/api/jobs/${again.body.job.id}`)).body.job.state).toBe("succeeded");
    expect(fs.statSync(copied).mtimeMs).toBe(firstWrite);
    expect(fs.existsSync(path.join(drive, "library/collections/zim/wiki.zim"))).toBe(true);
    const kept = fs.readdirSync(drive).filter((name) => name.startsWith("data-before-update-"));
    expect(kept).toHaveLength(1);
    expect(fs.existsSync(path.join(drive, kept[0]!, "outpost.db"))).toBe(true);
  });

  it("clears its own temporary files a stopped write left on the drive, and nothing that only looks like one", async () => {
    const { app, drive } = await setup();
    await app.api("POST", "/api/portable/build", request(drive));
    await app.ctx.jobs.whenIdle();
    const uuid = (n: number) => `0b6f1c2e-5a4d-4e3b-9c8d-${String(n).padStart(12, "0")}`;
    const put = (rel: string, content = "left") => {
      fs.mkdirSync(path.dirname(path.join(drive, rel)), { recursive: true });
      fs.writeFileSync(path.join(drive, rel), content);
    };
    // Outpost's own, left by a write stopped part-way.
    const own = [
      `.README.txt.${uuid(1)}.tmp`,
      `.outpost-portable.json.${uuid(2)}.tmp`,
      `library/..outpost-location.json.${uuid(3)}.tmp`,
      `library/..outpost-fetched.json.${uuid(4)}.tmp`,
      `runtime/win-x64/.node.exe.${uuid(5)}.tmp`,
      `library/collections/files/.guide.pdf.fetch.json.${uuid(6)}.tmp`,
    ];
    for (const rel of own) put(rel);
    // Not Outpost's: a name it does not write, a name not its pattern, a folder, and a link.
    const outside = path.join(app.dir, "outside.txt");
    fs.writeFileSync(outside, "the person's");
    const theirs = [`.notes.txt.${uuid(7)}.tmp`, `.README.txt.backup.tmp`, `library/collections/files/.guide.pdf.${uuid(8)}.tmp`];
    for (const rel of theirs) put(rel, "mine");
    fs.mkdirSync(path.join(drive, `.start-outpost.sh.${uuid(9)}.tmp`));
    fs.symlinkSync(outside, path.join(drive, `.Start Outpost.bat.${uuid(10)}.tmp`));

    const again = await app.api("POST", "/api/portable/build", request(drive, { replaceExisting: true }));
    await app.ctx.jobs.whenIdle();
    expect((await app.api("GET", `/api/jobs/${again.body.job.id}`)).body.job.state).toBe("succeeded");
    for (const rel of own) expect(fs.existsSync(path.join(drive, rel)), rel).toBe(false);
    for (const rel of theirs) expect(fs.readFileSync(path.join(drive, rel), "utf8"), rel).toBe("mine");
    expect(fs.statSync(path.join(drive, `.start-outpost.sh.${uuid(9)}.tmp`)).isDirectory()).toBe(true);
    expect(fs.lstatSync(path.join(drive, `.Start Outpost.bat.${uuid(10)}.tmp`)).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(outside, "utf8")).toBe("the person's");
  });

  it("puts the reader on the drive where one exists, and says where it does not", async () => {
    const { app, drive } = await setup();
    const cached = kiwixCachePath(app.ctx.config.dataDir, "darwin-arm64");
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.writeFileSync(cached, "kiwix for mac");
    const plan = (await app.api("POST", "/api/portable/plan", request(drive, { reader: true }))).body;
    expect(plan.reader).toEqual([
      { platform: "darwin-arm64", label: "Mac (Apple Silicon)", supported: true, cached: true },
      { platform: "win-x64", label: "Windows (64-bit PC)", supported: false, cached: false },
    ]);
    expect(plan.warnings.join(" ")).toMatch(/cannot be opened from this drive on Windows/);
    expect(plan.needsConnection).toBe(false);
    await app.api("POST", "/api/portable/build", request(drive, { reader: true }));
    await app.ctx.jobs.whenIdle();
    expect(fs.readFileSync(path.join(drive, "runtime/darwin-arm64/kiwix-serve"), "utf8")).toBe("kiwix for mac");
    expect(fs.existsSync(path.join(drive, "runtime/win-x64/kiwix-serve"))).toBe(false);
    expect(fs.readFileSync(path.join(drive, "README.txt"), "utf8")).toContain("are included and readable");
  });

  it("refuses folders it should not write to", async () => {
    const { app, drive, location } = await setup();
    const outside = await app.api("POST", "/api/portable/plan", request("/etc/outpost-drive"));
    expect(outside.status).toBe(403);
    const insideLocation = await app.api("POST", "/api/portable/plan", request(path.join(location.path, "drive")));
    expect(insideLocation.status).toBe(400);
    // A folder with someone's own files in it is never used.
    fs.mkdirSync(drive, { recursive: true });
    fs.writeFileSync(path.join(drive, "holiday-photos.txt"), "mine");
    const occupied = await app.api("POST", "/api/portable/build", request(drive));
    expect(occupied.status).toBe(409);
    expect(occupied.body.error.message).toMatch(/already has files/);
    expect(fs.readdirSync(drive)).toEqual(["holiday-photos.txt"]);
  });

  it("says plainly when it runs from source and has no packaged app", async () => {
    const app = await createTestApp({ OUTPOST_APP_DIR: path.join(os.tmpdir(), "outpost-no-such-bundle") });
    cleanups.push(() => app.close());
    const drive = path.join(app.dir, "storage", "usb", "Outpost");
    const { body } = await app.api("POST", "/api/portable/plan", {
      targetPath: drive,
      platforms: ["linux-x64"],
      collectionIds: [],
      documents: "none",
    });
    expect(body.app.available).toBe(false);
    expect(body.problems[0]).toMatch(/running from source/);
    expect(body.needsConnection).toBe(true);
  });
});
