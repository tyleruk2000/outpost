import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { docxLimits, extractDocx } from "../src/modules/documents/extract-docx.ts";
import { runExtraction } from "../src/modules/documents/extract-host.ts";
import { MAX_ZIP_ENTRIES, openZip } from "../src/modules/documents/zip.ts";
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

  it("reads a part that inflates enormously (a zip bomb) a piece at a time, in bounded time", async () => {
    // 40 MB of spaces is about 40 KB packed: read by Outpost itself, a piece at a time, never held whole.
    const bomb = await buildDocx({ documentXml: Buffer.alloc(40 * 1024 * 1024, 0x20) });
    expect(bomb.length).toBeLessThan(1024 * 1024);
    const started = Date.now();
    const result = await extractDocx(write("bomb.docx", bomb), noProgress);
    expect(result.sections).toEqual([]);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("stops at the limit on all the parts read together, before reading past it", async () => {
    docxLimits.totalBytes = 6000;
    const padding = `<!--${"x".repeat(8000)}-->`;
    const heavy = await buildDocx({ body: `${padding}${para("Words.")}` });
    await expect(extractDocx(write("heavy.docx", heavy), noProgress)).rejects.toThrow(/is too large to read/);
  });

  it("takes each part's size from the budget before reading it, so parts read at once cannot pass it together", async () => {
    const zip = await openZip(
      write("three.docx", await buildZip(["a", "b", "c"].map((name) => ({ name: `${name}.xml`, content: "x".repeat(4000) })))),
      10_000,
    );
    try {
      const reads = await Promise.allSettled(["a", "b", "c"].map((name) => zip.read(`${name}.xml`, 1e6)));
      expect(reads.map((read) => read.status)).toEqual(["fulfilled", "fulfilled", "rejected"]);
    } finally {
      zip.close();
    }
  });

  it("never reads the pictures a document carries", async () => {
    docxLimits.mammothPartBytes = 4096;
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

/** A document with hidden, deleted and moved-away text, a footnote and a comment, none of which but the footnote is to be read. */
const TRACKED_BODY = [
  para("Notes for the stove", { style: "Heading1" }),
  `<w:p><w:r><w:t xml:space="preserve">Kept words </w:t></w:r><w:del w:id="1" w:author="A"><w:r><w:delText>DELETEDWORD</w:delText></w:r></w:del><w:ins w:id="2" w:author="A"><w:r><w:t>inserted</w:t></w:r></w:ins><w:r><w:rPr><w:vanish/></w:rPr><w:t>HIDDENWORD</w:t></w:r><w:r><w:rPr><w:vanish w:val="false"/></w:rPr><w:t xml:space="preserve"> shown</w:t></w:r><w:r><w:rPr><w:rStyle w:val="Secret"/></w:rPr><w:t>STYLEDHIDDEN</w:t></w:r><w:moveFrom w:id="3" w:author="A"><w:r><w:t>MOVEDAWAY</w:t></w:r></w:moveFrom><w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:commentReference w:id="0"/></w:r></w:p>`,
].join("");
const TRACKED_EXTRA = [
  {
    name: "word/footnotes.xml",
    content: `<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:id="1"><w:p><w:r><w:t>Footnote words.</w:t></w:r></w:p></w:footnote></w:footnotes>`,
  },
  {
    name: "word/comments.xml",
    content: `<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="0" w:author="A"><w:p><w:r><w:t>COMMENTWORD</w:t></w:r></w:p></w:comment></w:comments>`,
  },
];

describe("what is read of a Word document, small or large", () => {
  const before = { ...docxLimits };
  afterEach(() => Object.assign(docxLimits, before));
  const trackedDocx = () =>
    buildDocx({
      body: TRACKED_BODY,
      extra: TRACKED_EXTRA,
      styles: '<w:style w:type="character" w:styleId="Secret"><w:name w:val="Secret"/><w:rPr><w:vanish/></w:rPr></w:style>',
    });

  for (const way of ["mammoth", "Outpost's own reader"] as const) {
    it(`leaves out hidden, deleted and moved-away text and note furniture, by ${way}`, async () => {
      if (way !== "mammoth") docxLimits.mammothPartBytes = 0;
      const result = await extractDocx(write(`tracked-${way}.docx`, await trackedDocx()), noProgress);
      const all = JSON.stringify(result.sections);
      expect(result.sections[0]).toMatchObject({ heading: "Notes for the stove" });
      expect(all).toContain("Kept words inserted shown");
      for (const word of ["DELETEDWORD", "HIDDENWORD", "STYLEDHIDDEN", "MOVEDAWAY", "COMMENTWORD", "↑", "[1]"])
        expect(all).not.toContain(word);
      expect(all).toContain("Footnote words.");
    });
  }

  it("reads a large document by itself: headings, lists as lines, a table a row to a line, and says so", async () => {
    docxLimits.mammothPartBytes = 0;
    const result = await extractDocx(write("large.docx", await buildDocx()), noProgress);
    expect(result.sections).toEqual([
      { heading: "Water at the cabin", text: "Rain is collected from the roof." },
      { heading: "Storing", text: "Keep the butt covered\nRinse it each spring" },
      {
        heading: "Treating",
        text: "Filter through cloth\nBoil for one minute\n\nMethod Time\nRolling boil 1 minute\nChlorine tablet 30 minutes",
      },
    ]);
    expect(result.notes).toEqual(["This document is large, so it was read as text: headings are kept, tables are read a row to a line."]);
  });

  it("keeps the first part of a document whose words are more than it keeps, and says so", async () => {
    docxLimits.mammothPartBytes = 0;
    docxLimits.mostChars = 200;
    const long = await buildDocx({ body: Array.from({ length: 50 }, (_, index) => para(`Line ${index} of many.`)).join("") });
    const result = await extractDocx(write("long.docx", long), noProgress);
    expect(result.sections[0]!.text.length).toBeLessThanOrEqual(260);
    expect(result.notes[0]).toMatch(/only the first part of it can be searched/);
  });
});

/** The process's resident memory at its highest while `work` runs, above what it was before. */
async function peakWhile(work: () => Promise<unknown>): Promise<number> {
  await new Promise((resolve) => setTimeout(resolve, 200));
  const base = process.memoryUsage().rss;
  let peak = base;
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 5);
  try {
    await work();
  } finally {
    clearInterval(timer);
  }
  return (peak - base) / (1024 * 1024);
}

describe("the memory a Word document takes to read, in the worker as the server reads it", () => {
  const read = (file: string) => runExtraction({ filePath: file, kind: "docx", maxPdfPages: 0 }, { signal: new AbortController().signal });
  // A table is the costliest shape for mammoth (measured 191 MB at its limit; a reading stays under about 300 MB).
  const tableOf = (bytes: number) => {
    const cell = "<w:tc><w:p><w:r><w:t>cell</w:t></w:r></w:p></w:tc>";
    const row = `<w:tr>${cell.repeat(6)}</w:tr>`;
    return documentXml(`<w:tbl>${row.repeat(Math.floor(bytes / row.length))}</w:tbl>`);
  };

  it("stays under 300 MB for a document at mammoth's limit", async () => {
    const file = write("at-limit.docx", await buildDocx({ documentXml: tableOf(docxLimits.mammothPartBytes - 4096) }));
    const peak = await peakWhile(async () => {
      const result = await read(file);
      expect(result.notes).toEqual([]);
    });
    expect(peak).toBeLessThan(300);
  }, 60_000);

  it("stays under 300 MB for a large document, read a piece at a time", async () => {
    const cell = "<w:tc><w:p><w:r><w:t>cell</w:t></w:r></w:p></w:tc>";
    const words = para("Word word word, a sentence of an ordinary length for a report.");
    const body = `${words.repeat(60_000)}<w:tbl>${`<w:tr>${cell.repeat(6)}</w:tr>`.repeat(30_000)}</w:tbl>`;
    const file = write("large-memory.docx", await buildDocx({ documentXml: documentXml(body) }));
    const peak = await peakWhile(async () => {
      const result = await read(file);
      expect(result.notes[0]).toMatch(/read as text/);
    });
    expect(peak).toBeLessThan(300);
  }, 60_000);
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
