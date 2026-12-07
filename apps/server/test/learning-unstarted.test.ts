/**
 * What would count towards learning (modules/learning `notStarted`): every reference
 * collection held, opened or not, with how many pages it has where that is already known.
 * On a real server with the stand-in course archive (course-archive.ts) and a second
 * archive whose page count was never read.
 */
import fs from "node:fs";
import path from "node:path";
import type { LearningProgressResponse } from "@outpost/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { COURSE_BOOK, COURSE_NAME, COURSE_TITLE, COURSE_UUID } from "./course-archive.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { type NautilusArchive, startNautilusArchive, zimHeader } from "./nautilus-archive.ts";

const GUIDE_BOOK = "field-guide_en_all_2026-10";
const GUIDE_UUID = "0b1c2d3e-4f50-4617-8a9b-1c2d3e4f5a6b";

let kiwix: NautilusArchive;
let app: TestApp;
let course: string;
let guide: string;
let gone: string;

beforeAll(async () => {
  kiwix = await startNautilusArchive();
  app = await createTestApp({ OUTPOST_KIWIX_URL: kiwix.url });
  const { collections, storage } = app.ctx.services;
  const location = storage.getDefault();
  const write = (relPath: string, bytes: Buffer) => {
    fs.mkdirSync(path.dirname(path.join(location.path, relPath)), { recursive: true });
    fs.writeFileSync(path.join(location.path, relPath), bytes);
  };

  write(`collections/zim/${COURSE_BOOK}.zim`, zimHeader(COURSE_UUID));
  const imported = await app.api("POST", "/api/kiwix/import", { locationId: location.id, relPath: `collections/zim/${COURSE_BOOK}.zim` });
  expect(imported.status, JSON.stringify(imported.body)).toBe(200);
  course = imported.body.collection.id;
  const until = Date.now() + 10_000;
  while (!(collections.get(course)?.meta.kiwix as { enriched?: boolean } | undefined)?.enriched) {
    if (Date.now() > until) throw new Error("the course's details were never read");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  // An archive from the catalogue whose own details have not been read: no page count is known.
  write(`collections/zim/${GUIDE_BOOK}.zim`, zimHeader(GUIDE_UUID));
  guide = (
    await collections.create({
      kind: "zim",
      title: "A field guide",
      locationId: location.id,
      relPath: `collections/zim/${GUIDE_BOOK}.zim`,
      description: "Plants and birds of the hills.",
      category: "survival",
      catalogEntryId: "test.field-guide",
      meta: { zim: { bookName: GUIDE_BOOK, uuid: GUIDE_UUID } },
    })
  ).id;

  // An archive whose file has gone: it cannot be read, so it is not offered.
  write("collections/zim/gone_en_all_2026-01.zim", zimHeader("1c2d3e4f-5a6b-4718-8a9b-2c3d4e5f6a7b"));
  gone = (
    await collections.create({
      kind: "zim",
      title: "Gone",
      locationId: location.id,
      relPath: "collections/zim/gone_en_all_2026-01.zim",
      meta: { zim: { bookName: "gone_en_all_2026-01", uuid: "1c2d3e4f-5a6b-4718-8a9b-2c3d4e5f6a7b" } },
    })
  ).id;
  collections.update(gone, { status: "missing" });

  // A file that is not a reference collection: the reader does not open it, so it never counts.
  write("collections/files/atlas.bin", Buffer.from("not an archive"));
  await collections.create({ kind: "file", title: "Road atlas", locationId: location.id, relPath: "collections/files/atlas.bin" });

  await app.ctx.jobs.whenIdle();
  await app.ctx.services.kiwix.sync();
});
afterAll(async () => {
  await app?.close();
  await kiwix?.close();
});
beforeEach(async () => {
  await app.api("DELETE", "/api/learning/progress?everyone=1");
});

const visit = (learner: string, pagePath: string) =>
  app.api("POST", "/api/learning/visits", { learner, collectionId: course, path: pagePath, title: pagePath, seconds: 5, opened: true });
const progress = async (query: string) => {
  const response = await app.api("GET", `/api/learning/progress?${query}`);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as LearningProgressResponse;
};

describe("what would count", () => {
  it("lists every reference collection held for a learner who has opened nothing, with the pages known and nothing else", async () => {
    const { courses, notStarted } = await progress("learner=Sam");
    expect(courses).toEqual([]);
    expect(notStarted).toEqual([
      {
        archive: GUIDE_BOOK.replace(/_\d{4}-\d{2}$/, ""),
        collectionId: guide,
        title: "A field guide",
        description: "Plants and birds of the hills.",
        category: "survival",
        pages: null,
        available: true,
      },
      expect.objectContaining({ archive: COURSE_NAME, collectionId: course, title: COURSE_TITLE, pages: 10, available: true }),
    ]);
    // A missing archive and a plain file are not offered.
    expect(notStarted.map((entry) => entry.collectionId)).not.toContain(gone);
    expect(notStarted.map((entry) => entry.title)).not.toContain("Road atlas");
  });

  it("moves a course the learner opened out of the list, for them alone", async () => {
    await visit("Sam", "lessons/halves");
    const sam = await progress("learner=Sam");
    expect(sam.courses.map((entry) => entry.archive)).toEqual([COURSE_NAME]);
    expect(sam.notStarted.map((entry) => entry.collectionId)).toEqual([guide]);
    // Alex has opened nothing: both are still to start.
    expect((await progress("learner=Alex")).notStarted.map((entry) => entry.collectionId)).toEqual([guide, course]);
  });

  it("for everyone, lists once what no one has opened, not once for each learner", async () => {
    await visit("Sam", "lessons/halves");
    await visit("Alex", "lessons/quarters");
    const everyone = await progress("everyone=1");
    expect(everyone.courses).toHaveLength(2);
    expect(everyone.notStarted.map((entry) => entry.collectionId)).toEqual([guide]);
  });

  it("is empty once everything held has been opened, and asks about one archive alone on its own page", async () => {
    await visit("Sam", "lessons/halves");
    await app.api("POST", "/api/learning/visits", {
      learner: "Sam",
      collectionId: guide,
      path: "index",
      title: "Index",
      seconds: 5,
      opened: true,
    });
    expect((await progress("learner=Sam")).notStarted).toEqual([]);
    const one = await progress(`learner=Alex&collectionId=${guide}`);
    expect(one.notStarted.map((entry) => entry.collectionId)).toEqual([guide]);
  });
});
