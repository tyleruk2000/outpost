import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestApp, queueWaitingJobs, type TestApp } from "./helpers.ts";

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

  beforeEach(async () => {
    app = await createTestApp();
    first = await addDocument("tides.md", "# Tide tables\n\nHigh water at Dover is at noon.");
    await addDocument("kit.txt", "Stove, gas, lighter.");
    ssd = (
      await app.api("POST", "/api/storage/locations", { name: "Field SSD", path: path.join(app.dir, "storage", "ssd"), kind: "external" })
    ).body.location;
  });
  afterEach(() => app.close());

  it("moves every document, keeps their ids, and removes the originals only after checking the copies", async () => {
    const before = app.ctx.services.documents.absolutePath(first.id);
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
    // Search and the file itself still work from the new place.
    expect((await app.api("GET", "/api/search?q=dover ")).body.results[0].entityId).toBe(first.id);
    expect((await app.app.inject({ method: "GET", url: moved.fileUrl, headers: { host: "localhost" } })).statusCode).toBe(200);
    // Nothing left to move.
    expect((await app.api("POST", "/api/documents/move", { locationId: ssd.id })).status).toBe(409);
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
