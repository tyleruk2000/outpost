import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storageRead } from "../src/core/storage-read.ts";
import { NETWORK_BLOCK_BYTES } from "../src/core/synced-write.ts";
import { MOVE_PART } from "../src/modules/documents/move.ts";
import { createTestApp, queueWaitingJobs, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

describe("moving documents between storage locations", () => {
  let app: TestApp;
  let ssd: { id: string; path: string };
  let first: { id: string; relPath: string; locationId: string };

  async function addDocument(name: string, text: string) {
    const source = path.join(app.dir, name);
    fs.writeFileSync(source, text);
    const result = await app.ctx.services.documents.ingestFile({ sourcePath: source, originalName: name });
    await app.ctx.jobs.whenIdle();
    return result.document!;
  }

  let dir: string;

  beforeEach(async () => {
    // A folder of the test's own, so that a test can stop the server and start it again on the same data.
    dir = tempDir("outpost-move-");
    app = await createTestApp({}, dir);
    first = await addDocument("tides.md", "# Tide tables\n\nHigh water at Dover is at noon.");
    await addDocument("kit.txt", "Stove, gas, lighter.");
    ssd = (
      await app.api("POST", "/api/storage/locations", { name: "Field SSD", path: path.join(app.dir, "storage", "ssd"), kind: "external" })
    ).body.location;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** What a move did, in order: each copy read back from the storage, each flush to the disk, each file removed. */
  function watchSteps(): string[] {
    const steps: string[] = [];
    const open = storageRead.open;
    vi.spyOn(storageRead, "open").mockImplementation(async (file: string) => {
      steps.push(`read back ${file}`);
      return open(file);
    });
    const fsync = fs.fsync;
    vi.spyOn(fs, "fsync").mockImplementation(((fd: number, done: (error: NodeJS.ErrnoException | null) => void) => {
      steps.push("flushed");
      return fsync(fd, done);
    }) as never);
    const rm = fs.promises.rm;
    vi.spyOn(fs.promises, "rm").mockImplementation(async (file, options) => {
      steps.push(`removed ${String(file)}`);
      return rm(file, options);
    });
    return steps;
  }

  it("moves every document, keeps their ids, and removes the originals only after checking the copies", async () => {
    const before = app.ctx.services.documents.absolutePath(first.id);
    const steps = watchSteps();
    const started = await app.api("POST", "/api/documents/move", { locationId: ssd.id });
    expect(started.status).toBe(200);
    expect(started.body.documents).toBe(2);
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
    expect(job).toMatchObject({ state: "succeeded", result: { moved: 2, left: [] } });

    const moved = (await app.api("GET", `/api/documents/${first.id}`)).body.document;
    expect(moved).toMatchObject({ id: first.id, locationId: ssd.id, relPath: first.relPath });
    expect(fs.existsSync(before)).toBe(false);
    expect(fs.readFileSync(path.join(ssd.path, first.relPath), "utf8")).toContain("Dover");
    // The copy was flushed to the drive and read back from it before the original went.
    const removed = steps.findIndex((step) => step.startsWith("removed ") && step.endsWith(path.basename(before)));
    const readBack = steps.findIndex((step) => step.startsWith("read back ") && step.endsWith(`${first.relPath}${MOVE_PART}`));
    expect(readBack).toBeGreaterThanOrEqual(0);
    expect(removed).toBeGreaterThan(readBack);
    expect(steps.slice(0, readBack)).toContain("flushed");
    // Search and the file itself still work from the new place.
    expect((await app.api("GET", "/api/search?q=dover ")).body.results[0].entityId).toBe(first.id);
    expect((await app.app.inject({ method: "GET", url: moved.fileUrl, headers: { host: "localhost" } })).statusCode).toBe(200);
    // Nothing left to move.
    expect((await app.api("POST", "/api/documents/move", { locationId: ssd.id })).status).toBe(409);
  });

  it("leaves the original where it was when the copy does not read back as written, and removes only that copy", async () => {
    // A share that stores zeros for what it is sent (the first Pi's NAS lost the tail of a page this way).
    const create = fs.createWriteStream;
    vi.spyOn(fs, "createWriteStream").mockImplementation(((file: fs.PathLike, options?: never) => {
      const real = create(file, options);
      if (!String(file).endsWith(MOVE_PART)) return real;
      const write = real.write.bind(real);
      real.write = ((chunk: Buffer, ...rest: never[]) => write(Buffer.alloc(chunk.length), ...rest)) as never;
      return real;
    }) as never);
    const original = app.ctx.services.documents.absolutePath(first.id);
    const text = fs.readFileSync(original, "utf8");
    const started = await app.api("POST", "/api/documents/move", { locationId: ssd.id, ids: [first.id] });
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
    expect(job.state).toBe("succeeded");
    expect(job.result).toMatchObject({
      moved: 0,
      left: [{ title: "Tide tables", reason: expect.stringMatching(/did not read back the same.*left where it is/) }],
    });
    expect(fs.readFileSync(original, "utf8")).toBe(text);
    const destination = path.join(ssd.path, first.relPath);
    expect(fs.existsSync(destination)).toBe(false);
    expect(fs.existsSync(`${destination}${MOVE_PART}`)).toBe(false);
    expect((await app.api("GET", `/api/documents/${first.id}`)).body.document.locationId).toBe(first.locationId);
  });

  it("writes a move to a network location in whole blocks", async () => {
    const big = await addDocument("log.txt", "The tide came in at noon and went out again.\n".repeat(60_000));
    const share = path.join(app.dir, "storage", "nas");
    fs.mkdirSync(share, { recursive: true });
    const nas = await app.ctx.services.storage.add({ name: "NAS", path: share, kind: "network" });
    const sizes: number[] = [];
    const write = fs.write;
    vi.spyOn(fs, "write").mockImplementation(((fd: number, buffer: Buffer, ...rest: unknown[]) => {
      sizes.push(buffer.length);
      return (write as (...args: unknown[]) => void)(fd, buffer, ...rest);
    }) as never);
    const started = await app.api("POST", "/api/documents/move", { locationId: nas.id, ids: [big.id] });
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
    expect(job.result).toMatchObject({ moved: 1, left: [] });
    expect(big.sizeBytes).toBeGreaterThan(2 * NETWORK_BLOCK_BYTES);
    // Every write but the last ends on a block boundary.
    let at = 0;
    const off: number[] = [];
    for (const size of sizes) {
      at += size;
      if (at % NETWORK_BLOCK_BYTES !== 0) off.push(at);
    }
    expect(off).toEqual([big.sizeBytes]);
  });

  it("finishes a move that a power cut stopped after the copy was put in place, and loses neither file", async () => {
    const destination = path.join(ssd.path, first.relPath);
    const original = app.ctx.services.documents.absolutePath(first.id);
    // As the move left it: the checked copy in place, the record still at the original, the job still running.
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(original, destination);
    const doc = (await app.api("GET", `/api/documents/${first.id}`)).body.document;
    const now = Date.now();
    app.ctx.sqlite
      .prepare(
        "INSERT INTO jobs (id, type, queue, state, title, payload, run_after, created_at, updated_at) VALUES ('cut', 'documents.move', 'transfer', 'running', 'Move', ?, 0, ?, ?)",
      )
      .run(
        JSON.stringify({ locationId: ssd.id, ids: [first.id], placing: { id: first.id, relPath: first.relPath, sha256: doc.sha256 } }),
        now,
        now,
      );
    await app.close();
    app = await createTestApp({}, dir);
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", "/api/jobs/cut")).body.job;
    expect(job).toMatchObject({ state: "succeeded", result: { moved: 1, left: [] } });
    expect((await app.api("GET", `/api/documents/${first.id}`)).body.document.locationId).toBe(ssd.id);
    expect(fs.readFileSync(destination, "utf8")).toContain("Dover");
    expect(fs.existsSync(original)).toBe(false);
  });

  it("removes the copy it put in place when the record cannot be pointed at it, and keeps the original", async () => {
    vi.spyOn(app.ctx.services.documents, "relocate").mockRejectedValueOnce(new Error("the database is busy"));
    const original = app.ctx.services.documents.absolutePath(first.id);
    const started = await app.api("POST", "/api/documents/move", { locationId: ssd.id, ids: [first.id] });
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
    expect(job.result).toMatchObject({ moved: 0, left: [{ reason: "the database is busy" }] });
    expect((app.ctx.jobs.get(job.id)!.payload as { placing?: unknown }).placing).toBeUndefined();
    expect(fs.readFileSync(original, "utf8")).toContain("Dover");
    expect(fs.existsSync(path.join(ssd.path, first.relPath))).toBe(false);
    expect((await app.api("GET", `/api/documents/${first.id}`)).body.document.locationId).toBe(first.locationId);
  });

  it("removes its own copy, and the folder it made for it, when the document is deleted while it is being copied", async () => {
    const original = app.ctx.services.documents.absolutePath(first.id);
    const destination = path.join(ssd.path, first.relPath);
    // Deleted from the library while the move is reading its copy back.
    const open = storageRead.open;
    let removed: Promise<unknown> | undefined;
    vi.spyOn(storageRead, "open").mockImplementation(async (file: string) => {
      if (!removed && file.endsWith(MOVE_PART)) removed = app.ctx.services.documents.remove(first.id);
      return open(file);
    });
    const started = await app.api("POST", "/api/documents/move", { locationId: ssd.id, ids: [first.id] });
    await app.ctx.jobs.whenIdle();
    await removed;
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
    expect(job.result).toMatchObject({ moved: 0, left: [{ title: "Tide tables", reason: "It was deleted while it was being moved." }] });
    expect(fs.existsSync(original)).toBe(false);
    expect(fs.existsSync(destination)).toBe(false);
    expect(fs.existsSync(`${destination}${MOVE_PART}`)).toBe(false);
    expect(fs.existsSync(path.dirname(destination))).toBe(false);
    expect((await app.api("GET", `/api/documents/${first.id}`)).status).toBe(404);
  });

  it("removes its own copy when the document is deleted while the record is being pointed at it", async () => {
    const destination = path.join(ssd.path, first.relPath);
    // The deletion starts just before the record is pointed at the copy, and finishes after.
    const relocate = app.ctx.services.documents.relocate;
    let removed: Promise<unknown> | undefined;
    vi.spyOn(app.ctx.services.documents, "relocate").mockImplementation(async (...args) => {
      removed = app.ctx.services.documents.remove(first.id);
      return relocate(...args);
    });
    const started = await app.api("POST", "/api/documents/move", { locationId: ssd.id, ids: [first.id] });
    await app.ctx.jobs.whenIdle();
    await removed?.catch(() => {});
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
    expect(job.state).toBe("succeeded");
    expect((await app.api("GET", `/api/documents/${first.id}`)).status).toBe(404);
    expect(fs.existsSync(destination)).toBe(false);
    expect(fs.existsSync(path.dirname(destination))).toBe(false);
  });

  it("never removes a file the person put at the destination after the document was deleted", async () => {
    const destination = path.join(ssd.path, first.relPath);
    const open = storageRead.open;
    let removed: Promise<unknown> | undefined;
    vi.spyOn(storageRead, "open").mockImplementation(async (file: string) => {
      if (!removed && file.endsWith(MOVE_PART)) {
        // The document goes, and the person puts a file of their own at the name the copy would take.
        removed = app.ctx.services.documents.remove(first.id).then(() => fs.writeFileSync(destination, "my own notes"));
        await removed;
      }
      return open(file);
    });
    await app.api("POST", "/api/documents/move", { locationId: ssd.id, ids: [first.id] });
    await app.ctx.jobs.whenIdle();
    expect(fs.readFileSync(destination, "utf8")).toBe("my own notes");
    expect(fs.existsSync(`${destination}${MOVE_PART}`)).toBe(false);
  });

  it("says when what is in the way is a copy of the document itself, and still neither uses nor removes it", async () => {
    const destination = path.join(ssd.path, first.relPath);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(app.ctx.services.documents.absolutePath(first.id), destination);
    const started = await app.api("POST", "/api/documents/move", { locationId: ssd.id, ids: [first.id] });
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
    expect(job.result).toMatchObject({ moved: 0, left: [{ reason: expect.stringMatching(/same contents as this document/) }] });
    expect(fs.readFileSync(destination, "utf8")).toContain("Dover");
    expect(fs.existsSync(app.ctx.services.documents.absolutePath(first.id))).toBe(true);
  });

  it("leaves a document whose file has changed exactly where it was, and says so", async () => {
    const original = app.ctx.services.documents.absolutePath(first.id);
    fs.writeFileSync(original, "tampered since it was added");
    const started = await app.api("POST", "/api/documents/move", { locationId: ssd.id });
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
    expect(job.result.moved).toBe(1);
    expect(job.result.left).toEqual([{ title: expect.any(String), reason: expect.stringMatching(/no longer matches the checksum/) }]);
    expect(fs.readFileSync(original, "utf8")).toBe("tampered since it was added");
    expect(fs.existsSync(path.join(ssd.path, first.relPath))).toBe(false);
    expect(fs.existsSync(`${path.join(ssd.path, first.relPath)}.part`)).toBe(false);
    expect((await app.api("GET", `/api/documents/${first.id}`)).body.document.locationId).toBe(first.locationId);
  });

  it("never replaces a person's own file at the destination, says which one was in the way, and moves the rest", async () => {
    // A document kept where a person put it has their own relative path, which may already exist elsewhere.
    const defaultPath = app.ctx.services.storage.getDefault().path;
    fs.mkdirSync(path.join(defaultPath, "Manuals"), { recursive: true });
    fs.mkdirSync(path.join(ssd.path, "Manuals"), { recursive: true });
    const theirs = path.join(defaultPath, "Manuals", "pump.txt");
    const inTheWay = path.join(ssd.path, "Manuals", "pump.txt");
    fs.writeFileSync(theirs, "Pump manual, 2019 edition.");
    fs.writeFileSync(inTheWay, "My own notes on the pump: the only copy.");
    // And a person's own file where the partial copy would be written.
    fs.mkdirSync(path.dirname(path.join(ssd.path, first.relPath)), { recursive: true });
    fs.writeFileSync(`${path.join(ssd.path, first.relPath)}.part`, "A file of mine that happens to end in .part");
    const pump = (await app.ctx.services.documents.ingestFile({ sourcePath: theirs, originalName: "pump.txt", inPlace: true })).document!;
    await app.ctx.jobs.whenIdle();
    expect(pump.relPath).toBe("Manuals/pump.txt");

    const started = await app.api("POST", "/api/documents/move", { locationId: ssd.id });
    expect(started.status).toBe(200);
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;

    expect(fs.readFileSync(inTheWay, "utf8")).toBe("My own notes on the pump: the only copy.");
    expect(fs.readFileSync(theirs, "utf8")).toBe("Pump manual, 2019 edition.");
    expect(fs.readFileSync(`${path.join(ssd.path, first.relPath)}.part`, "utf8")).toBe("A file of mine that happens to end in .part");
    expect((await app.api("GET", `/api/documents/${pump.id}`)).body.document.locationId).not.toBe(ssd.id);
    // The file of the person's that merely ends in ".part" is no concern of a move's: the document beside it moved.
    expect((await app.api("GET", `/api/documents/${first.id}`)).body.document.locationId).toBe(ssd.id);
    expect(job.result.moved).toBe(2);
    expect(job.result.left).toEqual([{ title: pump.title, reason: expect.stringContaining("Manuals/pump.txt") }]);
  });

  it("clears what a move stopped by a power cut left, and only that", async () => {
    const destination = path.join(ssd.path, first.relPath);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    // Half a copy, under the name only a move gives one.
    fs.writeFileSync(`${destination}.outpost-move.part`, "half a copy");
    const started = await app.api("POST", "/api/documents/move", { locationId: ssd.id, ids: [first.id] });
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
    expect(job.result).toMatchObject({ moved: 1, left: [] });
    expect(fs.readFileSync(destination, "utf8")).toContain("Dover");
    expect(fs.existsSync(`${destination}.outpost-move.part`)).toBe(false);
  });

  it("moves to a drive that has no hard links, or refuses them in another way", async () => {
    const link = vi.spyOn(fs.promises, "link").mockRejectedValue(Object.assign(new Error("permission denied"), { code: "EACCES" }));
    try {
      const started = await app.api("POST", "/api/documents/move", { locationId: ssd.id, ids: [first.id] });
      await app.ctx.jobs.whenIdle();
      const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
      expect(job.result).toMatchObject({ moved: 1, left: [] });
      expect(link).toHaveBeenCalled();
    } finally {
      link.mockRestore();
    }
  });

  it("does not follow a dangling link at the destination either", async () => {
    const destination = path.join(ssd.path, first.relPath);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    const elsewhere = path.join(app.dir, "not-yet-there.md");
    fs.symlinkSync(elsewhere, destination);
    const started = await app.api("POST", "/api/documents/move", { locationId: ssd.id, ids: [first.id] });
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
    expect(job.result).toMatchObject({ moved: 0, left: [{ title: "Tide tables", reason: expect.stringContaining(first.relPath) }] });
    expect(fs.existsSync(elsewhere)).toBe(false);
    expect(fs.lstatSync(destination).isSymbolicLink()).toBe(true);
  });

  it("refuses a second move while one is waiting, however much other work has been queued since", async () => {
    queueWaitingJobs(app, "documents.move", 1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    queueWaitingJobs(app, "test.other", 150);
    const second = await app.api("POST", "/api/documents/move", { locationId: ssd.id });
    expect(second.status).toBe(409);
    expect(second.body.error.message).toContain("Documents are already being moved");
  });

  it("needs a connected destination, and checks for room", async () => {
    expect((await app.api("POST", "/api/documents/move", { locationId: "nope" })).status).toBe(404);
    fs.renameSync(ssd.path, path.join(app.dir, "unplugged"));
    await app.api("POST", "/api/storage/refresh");
    expect((await app.api("POST", "/api/documents/move", { locationId: ssd.id })).status).toBe(503);
  });
});
