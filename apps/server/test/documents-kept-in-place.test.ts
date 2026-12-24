/**
 * A document recorded where its file lies (a book read from a Calibre folder, say) is the
 * person's file, not Outpost's: removing the document forgets it, whatever the caller asks,
 * and the file is never touched. A file Outpost placed itself goes with its document.
 */
import fs from "node:fs";
import path from "node:path";
import type { CleanupResult, JobDto } from "@outpost/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
});
afterEach(async () => {
  await app.close();
});

/** A file of the person's own inside the storage location, recorded where it is. */
async function keptWhereItIs(name = "Knots - Jane Doe.txt") {
  const { documents, storage } = app.ctx.services;
  const location = storage.getDefault();
  const file = path.join(location.path, "Calibre Library", "Jane Doe", "Knots (2)", name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "A bowline makes a fixed loop at the end of a line.");
  const outcome = await documents.ingestFile({ sourcePath: file, originalName: name, locationId: location.id, inPlace: true });
  await app.ctx.jobs.whenIdle();
  return { id: outcome.document.id, file };
}

async function placedByOutpost() {
  const source = path.join(app.dir, "my notes.txt");
  fs.writeFileSync(source, "Water boils at a lower temperature at altitude.");
  const outcome = await app.ctx.services.documents.ingestFile({ sourcePath: source, originalName: "my notes.txt" });
  await app.ctx.jobs.whenIdle();
  return { id: outcome.document.id, file: app.ctx.services.documents.absolutePath(outcome.document.id) };
}

async function finished(id: string): Promise<JobDto> {
  for (let tries = 0; tries < 400; tries += 1) {
    const job = (await app.api("GET", `/api/jobs/${id}`)).body.job as JobDto;
    if (["succeeded", "failed", "cancelled"].includes(job.state)) return job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("the job did not finish");
}

describe("removing a document whose file Outpost did not place", () => {
  it("says which files are Outpost's own", async () => {
    const kept = await keptWhereItIs();
    const placed = await placedByOutpost();
    expect((await app.api("GET", `/api/documents/${kept.id}`)).body.document.ownFile).toBe(false);
    expect((await app.api("GET", `/api/documents/${placed.id}`)).body.document.ownFile).toBe(true);
  });

  it("only forgets it when the caller does not say forget, and leaves the file as it was", async () => {
    const kept = await keptWhereItIs();
    const before = fs.readFileSync(kept.file, "utf8");
    const removed = await app.api("DELETE", `/api/documents/${kept.id}`);
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ ok: true, fileKept: true });
    expect((await app.api("GET", `/api/documents/${kept.id}`)).status).toBe(404);
    expect(fs.readFileSync(kept.file, "utf8")).toBe(before);
  });

  it("only forgets it when the service is called directly, as merges and clean-ups do", async () => {
    const kept = await keptWhereItIs();
    expect(await app.ctx.services.documents.remove(kept.id)).toEqual({ fileKept: true });
    expect(fs.existsSync(kept.file)).toBe(true);
  });

  it("forgets it even while its drive is disconnected, since the file is not touched", async () => {
    const kept = await keptWhereItIs();
    const { storage } = app.ctx.services;
    const isAvailable = storage.isAvailable.bind(storage);
    storage.isAvailable = (id: string) => (id === storage.getDefault().id ? false : isAvailable(id));
    try {
      const removed = await app.api("DELETE", `/api/documents/${kept.id}`);
      expect(removed.status).toBe(200);
    } finally {
      storage.isAvailable = isAvailable;
    }
    expect(fs.existsSync(kept.file)).toBe(true);
  });

  it("still deletes a file Outpost placed itself, with its folder", async () => {
    const placed = await placedByOutpost();
    const removed = await app.api("DELETE", `/api/documents/${placed.id}`);
    expect(removed.body).toEqual({ ok: true, fileKept: false });
    expect(fs.existsSync(placed.file)).toBe(false);
    expect(fs.existsSync(path.dirname(placed.file))).toBe(false);
  });

  it("is forgotten, not deleted, by a clean-up that deletes files, and the plan says it stays", async () => {
    const kept = await keptWhereItIs();
    const keys = [`document:${kept.id}`];
    const plan = (await app.api("POST", "/api/manage/plan", { scope: "items", keys })).body;
    expect(plan.remove.count).toBe(0);
    expect(plan.outside.count).toBe(1);
    const started = await app.api("POST", "/api/manage/remove", { keys, files: "delete" });
    expect(started.status).toBe(200);
    const job = await finished(started.body.job.id);
    const result = job.result as CleanupResult;
    expect(result.removed.count).toBe(0);
    expect(result.forgotten.count).toBe(1);
    expect(fs.existsSync(kept.file)).toBe(true);
    expect((await app.api("GET", `/api/documents/${kept.id}`)).status).toBe(404);
  });
});
