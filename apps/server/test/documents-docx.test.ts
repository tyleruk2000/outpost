import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { docxLimits, extractDocx } from "../src/modules/documents/extract-docx.ts";
import { runExtraction } from "../src/modules/documents/extract-host.ts";
import { MAX_ZIP_ENTRIES } from "../src/modules/documents/zip.ts";
import { buildZip, multipart } from "./fixtures/documents/builders.ts";
import { buildDocx, CONTENT_TYPES, documentXml, PACKAGE_RELS, para } from "./fixtures/documents/docx.ts";
import { buildZip as buildZipSync } from "./fixtures/maps/zip.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const dir = tempDir("outpost-docx-");
const write = (name: string, bytes: Buffer) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes);
  return file;
};
const noProgress = () => {};

describe("reading a Word document", () => {
  it("keeps headings, lists and tables, and leaves pictures out", async () => {
    const result = await extractDocx(write("water.docx", await buildDocx()), noProgress);
    expect(result.meta).toEqual({ title: "Water notes", author: "Ada Moss", language: "en-GB" });
    expect(result.pageCount).toBeNull();
    expect(result.notes).toEqual([]);
    expect(result.sections).toEqual([
      { heading: "Water at the cabin", text: "Rain is collected from the roof." },
      { heading: "Storing", text: "Keep the butt covered\nRinse it each spring" },
      {
        heading: "Treating",
        text: "Filter through cloth\nBoil for one minute\n\nMethod Time\nRolling boil 1 minute\nChlorine tablet 30 minutes",
      },
    ]);
  });

  it("reads one in the extraction worker", async () => {
    const file = write("worker.docx", await buildDocx());
    const result = await runExtraction({ filePath: file, kind: "docx", maxPdfPages: 0 }, { signal: new AbortController().signal });
    expect(result.sections.map((section) => section.heading)).toEqual(["Water at the cabin", "Storing", "Treating"]);
  });

  it("reads a document without a title of its own or any styles", async () => {
    const bare = await buildZip([
      { name: "[Content_Types].xml", content: CONTENT_TYPES },
      { name: "_rels/.rels", content: PACKAGE_RELS },
      { name: "word/document.xml", content: documentXml(para("Only a line.")) },
    ]);
    const result = await extractDocx(write("bare.docx", bare), noProgress);
    expect(result).toEqual({ sections: [{ text: "Only a line." }], pageCount: null, meta: {}, notes: [] });
  });
});

describe("a Word document that is damaged or hostile", () => {
  const before = { ...docxLimits };
  afterEach(() => Object.assign(docxLimits, before));

  it("says plainly when the file is not a Word document at all", async () => {
    await expect(extractDocx(write("words.docx", Buffer.from("not a zip at all")), noProgress)).rejects.toThrow(
      /not a readable zip archive/,
    );
    const otherZip = await buildZip([{ name: "readme.txt", content: "just a zip" }]);
    await expect(extractDocx(write("other.docx", otherZip), noProgress)).rejects.toThrow(
      "This file is not a Word document that Outpost can read: it has no main document part. It may be damaged, or saved in another format under a .docx name.",
    );
  });

  it("says plainly when the document's XML is broken", async () => {
    const broken = await buildDocx({ documentXml: "<w:document><w:body><w:p>unclosed" });
    await expect(extractDocx(write("broken.docx", broken), noProgress)).rejects.toThrow(
      /^This Word document could not be read; it may be damaged\./,
    );
  });

  it("refuses a part that inflates past its limit (a zip bomb) without reading it", async () => {
    // 40 MB of spaces is about 40 KB packed.
    const bomb = await buildDocx({ documentXml: Buffer.alloc(40 * 1024 * 1024, 0x20) });
    expect(bomb.length).toBeLessThan(1024 * 1024);
    const started = Date.now();
    await expect(extractDocx(write("bomb.docx", bomb), noProgress)).rejects.toThrow(
      '"document.xml" is too large to read. Outpost reads Word documents of up to 32 MB of text and formatting.',
    );
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("stops at the limit on all the parts read together", async () => {
    docxLimits.partBytes = 4096;
    docxLimits.totalBytes = 6000;
    const padding = `<!--${"x".repeat(3000)}-->`;
    const heavy = await buildDocx({ body: `${padding}${para("Words.")}` });
    await expect(extractDocx(write("heavy.docx", heavy), noProgress)).rejects.toThrow(/is too large to read/);
  });

  it("never reads the pictures a document carries", async () => {
    docxLimits.partBytes = 4096;
    // The picture is far over the limit for a part; the text is read all the same.
    const result = await extractDocx(
      write("picture.docx", await buildDocx({ extra: [{ name: "word/media/huge.png", content: Buffer.alloc(64 * 1024, 7) }] })),
      noProgress,
    );
    expect(result.sections[0]?.heading).toBe("Water at the cabin");
  });

  it("refuses an archive with more files than Outpost will read", async () => {
    const many = buildZipSync([
      { name: "word/document.xml", content: documentXml(para("x")) },
      ...Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, index) => ({ name: `f/${index}`, content: "" })),
    ]);
    await expect(extractDocx(write("many.docx", many), noProgress)).rejects.toThrow(/holds more than 20,000 files/);
  });
});

describe("Word documents in the library", () => {
  let app: TestApp;
  afterEach(async () => {
    await app?.ctx.jobs.whenIdle();
    await app?.close();
  });

  it("stores a .docx, reads its text and makes it searchable", async () => {
    app = await createTestApp();
    const { payload, headers } = multipart({}, [{ name: "water notes.docx", content: await buildDocx() }]);
    const { status, body } = await app.api("POST", "/api/documents", payload, { headers });
    expect(status).toBe(200);
    expect(body.results[0], JSON.stringify(body.results[0])).toMatchObject({ status: "created" });
    await app.ctx.jobs.whenIdle();
    const id = body.results[0].document.id;
    const { document } = (await app.api("GET", `/api/documents/${id}`)).body;
    expect(document).toMatchObject({
      type: "docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      extraction: "done",
      title: "Water notes",
      author: "Ada Moss",
    });
    const found = (await app.api("GET", `/api/search?q=${encodeURIComponent("chlorine tablet")}`)).body;
    expect(found.results[0]).toMatchObject({ entityId: id });
    expect(found.results[0].passages[0].heading).toBe("Treating");
    // The original is handed back as a download, never shown in place.
    const file = await app.app.inject({ method: "GET", url: `/api/documents/${id}/file` });
    expect(file.headers["content-disposition"]).toMatch(/^attachment/);
  });

  it("refuses a zip named .docx that is not a Word document", async () => {
    app = await createTestApp();
    const { payload, headers } = multipart({}, [{ name: "fake.docx", content: await buildZip([{ name: "a.txt", content: "x" }]) }]);
    const { body } = await app.api("POST", "/api/documents", payload, { headers });
    expect(body.results[0]).toMatchObject({ status: "rejected", code: "unsupported" });
    expect(body.results[0].reason).toContain("is named like a Word document, but it is not one");
  });
});
