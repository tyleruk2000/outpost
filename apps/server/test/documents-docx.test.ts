import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { attributesOf, decodeEntities, MOST_TAG, NOT_WORD, tokenizerWork, XmlTokenizer } from "../src/modules/documents/docx-xml.ts";
import { docxLimits, extractDocx } from "../src/modules/documents/extract-docx.ts";
import { runExtraction, workerHeapLimitsHold } from "../src/modules/documents/extract-host.ts";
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
  it("keeps headings, lists and tables, and a picture by its description", async () => {
    const result = await extractDocx(write("water.docx", await buildDocx()), noProgress);
    expect(result.meta).toEqual({ title: "Water notes", author: "Ada Moss", language: "en-GB" });
    expect(result.pageCount).toBeNull();
    expect(result.notes).toEqual([]);
    expect(result.sections).toEqual([
      { heading: "Water at the cabin", text: "Rain is collected from the roof." },
      { heading: "Storing", text: "Keep the butt covered\nRinse it each spring\n\nA water butt" },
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
    // mammoth cannot read it, and Outpost's own reader says why.
    await expect(extractDocx(write("broken.docx", broken), noProgress)).rejects.toThrow(NOT_WORD);
  });

  it("reads a part that inflates enormously (a zip bomb) a piece at a time, in bounded time", async () => {
    // 40 MB of spaces is about 40 KB packed: read by Outpost itself, a piece at a time, never held whole.
    const bomb = await buildDocx({ documentXml: Buffer.alloc(40 * 1024 * 1024, 0x20) });
    expect(bomb.length).toBeLessThan(1024 * 1024);
    const started = Date.now();
    const result = await extractDocx(write("bomb.docx", bomb), noProgress);
    expect(result.sections).toEqual([]);
    // The clock's time: zlib inflates the part off this thread, so this thread's CPU time (`work-cost.ts`)
    // would leave that out. Ten seconds is generous, for a machine busy with other tests.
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
      { heading: "Storing", text: "Keep the butt covered\nRinse it each spring\n\nA water butt" },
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

const R = (words: string, properties = "") =>
  `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ""}<w:t xml:space="preserve">${words}</w:t></w:r>`;
/** A picture in a run, as Word places one, with the given attributes on its `wp:docPr`. */
const drawing = (docPr: string, runProperties = "") =>
  `<w:r>${runProperties}<w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:docPr id="1" name="Picture 1" ${docPr}/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId3"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
const MC = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';

/** Documents that test how the two ways of reading agree, each with what both must give. */
const ALIKE: Record<string, { body: string; styles?: string; sections: Array<{ heading?: string; text: string }> }> = {
  "a text box (read once, after its paragraph)": {
    body: `<w:p>${R("Before ")}<mc:AlternateContent ${MC}><mc:Choice Requires="wps"><w:r><w:drawing><wps:txbx xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><w:txbxContent><w:p>${R("Box words")}</w:p></w:txbxContent></wps:txbx></w:drawing></w:r></mc:Choice><mc:Fallback><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent><w:p>${R("Box words")}</w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></mc:Fallback></mc:AlternateContent>${R(" after")}</w:p><w:p>${R("next")}</w:p>`,
    sections: [{ text: "Before after\n\nBox words\n\nnext" }],
  },
  "fields, tabs and breaks": {
    body: `<w:p>${R("See ")}<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> HYPERLINK "http://x" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${R("the link")}<w:r><w:fldChar w:fldCharType="end"/></w:r><w:fldSimple w:instr="PAGE">${R("7")}</w:fldSimple></w:p><w:p>${R("a")}<w:r><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t><w:cr/><w:t>d</w:t><w:noBreakHyphen/><w:t>e</w:t><w:br w:type="page"/><w:sym w:font="Wingdings" w:char="F04A"/><w:t>f</w:t></w:r></w:p>`,
    sections: [{ text: "See the link\n\na b\nc\nd\u2011e\nf" }],
  },
  "pictures by their descriptions (a drawing's, its title without one, an old picture's title; none when hidden)": {
    body: `<w:p>${R("Before")}${drawing('descr="A water butt"')}${R("after")}</w:p><w:p>${drawing('descr=" " title="The roof"')}</w:p><w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:imagedata xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:o="urn:schemas-microsoft-com:office:office" r:id="rId3" o:title="An old map"/></v:shape></w:pict></w:r></w:p><w:p>${drawing('descr="HIDDENPICTURE"', "<w:rPr><w:vanish/></w:rPr>")}${R("end")}</w:p>`,
    sections: [{ text: "Before A water butt after\n\nThe roof\n\nAn old map\n\nend" }],
  },
  "a page break or a column break inside a paragraph, and one on its own": {
    body: `<w:p>${R("one")}<w:r><w:br w:type="page"/></w:r>${R("two")}<w:r><w:br w:type="column"/><w:t>three</w:t></w:r></w:p><w:p><w:r><w:br w:type="page"/></w:r></w:p><w:p>${R("four")}</w:p>`,
    sections: [{ text: "one\ntwo\nthree\n\nfour" }],
  },
  "headings by name, by the style they are based on and by outline level; Title; hidden by a base style": {
    styles: `<w:style w:type="paragraph" w:styleId="MyHead"><w:name w:val="My Head"/><w:basedOn w:val="Kop1"/></w:style><w:style w:type="paragraph" w:styleId="Kop1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Outlined"><w:name w:val="Outlined"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="H4"><w:name w:val="heading 4"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style><w:style w:type="character" w:styleId="Base"><w:name w:val="Base"/><w:rPr><w:vanish/></w:rPr></w:style><w:style w:type="character" w:styleId="Child"><w:name w:val="Child"/><w:basedOn w:val="Base"/></w:style>`,
    body: [
      para("Localised", { style: "Kop1" }),
      para("one"),
      para("Based on", { style: "MyHead" }),
      `<w:p>${R("two ")}${R("HIDDENBYBASE", '<w:rStyle w:val="Child"/>')}</w:p>`,
      para("By outline", { style: "Outlined" }),
      para("Four", { style: "H4" }),
      para("Titled", { style: "Title" }),
      para("three"),
    ].join(""),
    sections: [
      { heading: "Localised", text: "one" },
      { heading: "Based on", text: "two" },
      { heading: "By outline", text: "Four" },
      { heading: "Titled", text: "three" },
    ],
  },
  "lists and a nested table": {
    body: `${[para("one", { numId: 1 }), para("two", { numId: 1 }), para("plain")].join("")}<w:tbl><w:tr><w:tc>${para("A1")}</w:tc><w:tc>${para("B1 top")}<w:tbl><w:tr><w:tc>${para("x")}</w:tc><w:tc>${para("y")}</w:tc></w:tr></w:tbl>${para("B1 bottom")}</w:tc></w:tr><w:tr><w:trPr><w:del w:id="5" w:author="A"/></w:trPr><w:tc>${para("GONE")}</w:tc></w:tr><w:tr><w:tc>${para("A2")}</w:tc><w:tc>${para("B2")}</w:tc></w:tr></w:tbl>`,
    sections: [{ text: "one\ntwo\n\nplain\n\nA1 B1 top\nx y\nB1 bottom\nA2 B2" }],
  },
  "a deleted paragraph mark, equations, comments and CDATA": {
    body: `<w:p><w:pPr><w:rPr><w:del w:id="9" w:author="a"/></w:rPr></w:pPr>${R("first")}</w:p><w:p>${R("second ")}<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>a+b</m:t></m:r></m:oMath><!-- a comment --><w:r><w:t><![CDATA[cdata]]></w:t></w:r></w:p>`,
    sections: [{ text: "firstsecond" }],
  },
};

describe("the two ways of reading a Word document agree", () => {
  const before = { ...docxLimits };
  afterEach(() => Object.assign(docxLimits, before));

  for (const [name, { body, styles, sections }] of Object.entries(ALIKE)) {
    it(`on ${name}`, async () => {
      const file = write(`alike-${name.replace(/\W+/g, "-")}.docx`, await buildDocx({ body, ...(styles ? { styles } : {}) }));
      const byMammoth = await extractDocx(file, noProgress);
      expect(byMammoth.notes).toEqual([]);
      docxLimits.mammothPartBytes = 0;
      const byOurselves = await extractDocx(file, noProgress);
      expect(byOurselves.notes).toHaveLength(1);
      expect(byMammoth.sections).toEqual(sections);
      expect(byOurselves.sections).toEqual(sections);
    });
  }

  it("reads with its own reader what mammoth cannot: UTF-16 text", async () => {
    const xml = documentXml(para("Sixteen bits."));
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml.replace('encoding="UTF-8"', 'encoding="UTF-16"'), "utf16le")]);
    const result = await extractDocx(write("utf16.docx", await buildDocx({ documentXml: utf16 })), noProgress);
    expect(result.sections).toEqual([{ text: "Sixteen bits." }]);
  });
});

describe("the Word reader on hostile XML", () => {
  const stepsFor = (xml: string) => {
    tokenizerWork.steps = 0;
    const tokenizer = new XmlTokenizer({ open() {}, close() {}, text() {} });
    try {
      for (let at = 0; at < xml.length; at += 65_536) tokenizer.write(xml.slice(at, at + 65_536));
      tokenizer.end();
    } catch {
      // Refused or not: what is counted is the work done.
    }
    return tokenizerWork.steps;
  };

  it("does work in proportion to what it is given, however a tag is written", () => {
    const shapes = [
      (n: number) => `<w:style ${"a".repeat(n)}/>`,
      (n: number) => `<w:p ${"a=".repeat(n / 2)}>`,
      (n: number) => `<w:p a${" ".repeat(n)}>`,
      (n: number) => `<w:p ${'a="'.repeat(n / 3)}>`,
      (n: number) => `<w:p>${"&#1".repeat(n / 3)}</w:p>`,
      (n: number) => `<w:p>${"&".repeat(n)}</w:p>`,
    ];
    for (const shape of shapes) {
      const small = stepsFor(shape(20_000));
      const large = stepsFor(shape(40_000));
      expect(large / small, shape(8)).toBeLessThan(2.5);
    }
    // Attributes are read by hand, one pass.
    tokenizerWork.steps = 0;
    expect(attributesOf(` w:val="a" ${"x".repeat(50_000)} w:other='b'`)).toEqual({ val: "a", other: "b" });
    expect(tokenizerWork.steps).toBeLessThan(150_000);
  });

  it("refuses a tag longer than any Word writes, and nesting deeper than Word goes", () => {
    expect(() => {
      const tokenizer = new XmlTokenizer({ open() {}, close() {}, text() {} });
      tokenizer.write(`<w:style ${"a".repeat(MOST_TAG)}/>`);
      tokenizer.end();
    }).toThrow(NOT_WORD);
    expect(() => {
      const tokenizer = new XmlTokenizer({ open() {}, close() {}, text() {} });
      tokenizer.write("<w:p>".repeat(1000));
    }).toThrow(NOT_WORD);
  });

  it("reads a document whose styles are not Word's, without them", async () => {
    const styles = `<w:style ${"a".repeat(300_000)}/>`;
    const result = await extractDocx(write("bad-styles.docx", await buildDocx({ styles })), noProgress);
    expect(result.sections.map((section) => section.text).join(" ")).toContain("Rain is collected from the roof.");
  });

  it("gives no character a reference names that is not one", () => {
    expect(decodeEntities("&#0;&#1;&#xD800;&#x110000;&#xFFFE;&#x1F600;&amp;lt;&nbsp;&#9;")).toBe(
      "\ufffd\ufffd\ufffd\ufffd\ufffd\u{1F600}&lt;&nbsp;\t",
    );
  });

  it("knows when the workers' heap limits cannot hold", () => {
    expect(workerHeapLimitsHold([], "--use-openssl-ca")).toBe(true);
    expect(workerHeapLimitsHold([], "--use-openssl-ca --max-old-space-size=8192")).toBe(false);
    expect(workerHeapLimitsHold(["--max_old_space_size=4096"], "")).toBe(false);
  });
});

/**
 * Reads a document in the extraction worker in a child process started without
 * `--max-old-space-size` (which, set for a process, overrides every worker's heap limit), and
 * gives the most memory the process took above where it began, in MB, and what came of it.
 */
function readInChild(file: string): { limitsHold: boolean; peakMb: number; notes?: string[]; sections?: number; error?: string } {
  const nodeOptions = (process.env.NODE_OPTIONS ?? "")
    .split(/\s+/)
    .filter((flag) => flag && !/^--max[-_]old[-_]space[-_]size/.test(flag))
    .join(" ");
  const output = execFileSync(process.execPath, [path.join(import.meta.dirname, "fixtures/documents/peak-rss.ts"), file], {
    env: { ...process.env, NODE_OPTIONS: nodeOptions },
    encoding: "utf8",
    timeout: 120_000,
  });
  return JSON.parse(output.trim().split("\n").at(-1)!);
}

describe("the memory a Word document takes to read, in the worker as the server reads it", () => {
  // A table is the costliest shape for mammoth (measured 142 to 191 MB at its limit; a reading is held under 300 MB).
  const tableOf = (bytes: number) => {
    const cell = "<w:tc><w:p><w:r><w:t>cell</w:t></w:r></w:p></w:tc>";
    const row = `<w:tr>${cell.repeat(6)}</w:tr>`;
    return documentXml(`<w:tbl>${row.repeat(Math.floor(bytes / row.length))}</w:tbl>`);
  };
  const within = (file: string, check: (outcome: ReturnType<typeof readInChild>) => void) => {
    const outcome = readInChild(file);
    expect(outcome.limitsHold).toBe(true);
    check(outcome);
    expect(outcome.peakMb).toBeLessThan(300);
  };

  it("stays under 300 MB for a document at mammoth's limit", async () => {
    const file = write("at-limit.docx", await buildDocx({ documentXml: tableOf(docxLimits.mammothPartBytes - 4096) }));
    within(file, (outcome) => expect(outcome.notes).toEqual([]));
  }, 120_000);

  it("stays under 300 MB for a large document, read a piece at a time", async () => {
    const cell = "<w:tc><w:p><w:r><w:t>cell</w:t></w:r></w:p></w:tc>";
    const words = para("Word word word, a sentence of an ordinary length for a report.");
    const body = `${words.repeat(60_000)}<w:tbl>${`<w:tr>${cell.repeat(6)}</w:tr>`.repeat(30_000)}</w:tbl>`;
    const file = write("large-memory.docx", await buildDocx({ documentXml: documentXml(body) }));
    within(file, (outcome) => expect(outcome.notes?.[0]).toMatch(/read as text/));
  }, 120_000);

  it("stays under 300 MB for two million empty paragraphs and for a row of a million and a half cells", async () => {
    const paragraphs = write("empty-paragraphs.docx", await buildDocx({ documentXml: documentXml("<w:p></w:p>".repeat(2_000_000)) }));
    within(paragraphs, (outcome) => expect(outcome.notes?.[0]).toMatch(/only the first part/));
    const cells = write(
      "wide-row.docx",
      await buildDocx({ documentXml: documentXml(`<w:tbl><w:tr>${"<w:tc><w:p/></w:tc>".repeat(1_500_000)}</w:tr></w:tbl>`) }),
    );
    within(cells, (outcome) => expect(outcome.notes?.[0]).toMatch(/only the first part/));
    // Opened and never closed: refused once deeper than Word goes.
    const unclosed = write("unclosed.docx", await buildDocx({ documentXml: documentXml("<w:p>".repeat(2_000_000)) }));
    within(unclosed, (outcome) => expect(outcome.error).toBe(NOT_WORD));
  }, 300_000);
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
