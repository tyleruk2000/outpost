/**
 * The print kit: each component says what it was given, a drawing's labels are in it,
 * and a document made from them is a PDF whose words a reader can find, on A4 and US
 * Letter, with a running header on a section's later pages only and the page count known.
 *
 * Set OUTPOST_PRINT_SAMPLES to a folder to have the sample written there, to look at.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import bidiFactory from "bidi-js";
import { create as createFont } from "fontkit/core";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Content } from "pdfmake/interfaces";
import { describe, expect, it } from "vitest";
import {
  blocksToContent,
  boiling,
  bottleFilter,
  callout,
  checklist,
  chestCompressions,
  contents,
  contentText,
  cover,
  cutCard,
  dataTable,
  fallbackFor,
  figure,
  fontRuns,
  heading,
  label,
  licenceStatus,
  measureOf,
  NoteList,
  para,
  printCovers,
  printDocument,
  rainCatch,
  recoveryPosition,
  renderPdf,
  rich,
  sectionHeader,
  stepMark,
  steps,
  twoColumns,
  withFallbacks,
} from ".";
import { BOOK_LINE, withBookLine } from "./fallback";
import { startsRightToLeft, visualPieces } from "./order";
import { loadRightToLeft } from "./rtl";
import { writeSample } from "./samples";

async function pdfWords(bytes: Uint8Array): Promise<string[]> {
  const pdf = await getDocument({ data: bytes.slice() }).promise;
  const pages: string[] = [];
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const text = await (await pdf.getPage(number)).getTextContent();
    pages.push(
      text.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " "),
    );
  }
  return pages;
}

function sample(paper: "a4" | "letter") {
  const measure = measureOf(paper);
  const half = (measure - 16) / 2;
  const long = Array.from({ length: 70 }, (_, index) => para(`Line ${index + 1} of a section long enough to run on to a second page.`));
  return printDocument({
    paper,
    title: "Sample",
    made: new Date(Date.UTC(2026, 10, 22)),
    footerName: "Sample book",
    footerRight: "22 November 2026",
    parts: [
      {
        kind: "cover",
        content: cover({
          kicker: "Household book",
          title: "The Rowans",
          subtitle: "Made on 22 November 2026",
          call: { label: "In an emergency, call", number: "999" },
          facts: [["Home", "Elm Cottage"]],
          measure,
        }),
      },
      {
        kind: "plain",
        content: [heading("Contents"), contents([{ number: 1, label: "Water", id: "s-water", about: "How much, and making it safe" }])],
      },
      {
        kind: "section",
        running: "1 · Water",
        content: [
          sectionHeader({ number: 1, title: "Water", subtitle: "How much to keep, and making it safe", id: "s-water" }, measure),
          callout("act", "Kill the germs", para("**Boil it.** A rolling boil for 1 minute.")),
          twoColumns(
            [
              steps(["**Let it settle.** Then pour off the clear top.", "Strain it through a cloth."], { mark: "letter" }),
              steps(["Boil it.", "Or use tablets."]),
            ],
            [
              figure(bottleFilter().svg, { title: "A layered filter", caption: "Clears water; does not make it safe.", width: half * 0.8 }),
              callout("know", "Rain", para("Usually clean.")),
            ],
          ),
          callout("warn", "Not for fuel or chemicals", para("Nothing here makes them safe.")),
          figure(rainCatch().svg, { title: "Catching rain", width: 250 }),
          figure(boiling().svg, { title: "Boiling", width: 300 }),
          figure(recoveryPosition().svg, { title: "The recovery position", width: 360 }),
          figure(chestCompressions().svg, { title: "Chest compressions", width: 424 }),
          dataTable(
            ["Who", "Litres a day"],
            [
              ["Ana", "3"],
              ["Kit", "3"],
            ],
            { right: [1] },
          ),
          checklist([
            { heading: "Water", rows: [{ what: "Drinking water", amount: "28 litres" }] },
            { heading: "Light", rows: [{ what: "Torch", amount: "2" }] },
          ]),
          ...long,
        ],
      },
    ],
  });
}

describe("the print kit's parts", () => {
  it("reads **bold** runs in words", () => {
    expect(rich("plain")).toBe("plain");
    // Marks the typeface lacks are written with ones it has.
    expect(rich("51°30′36″N")).toBe("51°30'36\"N");
    expect(rich("**Boil it.** Then cool it.")).toEqual({ text: [{ text: "Boil it.", bold: true }, " Then cool it."] });
  });

  it("numbers and letters steps", () => {
    expect([0, 1, 2].map((index) => stepMark(index, "number"))).toEqual(["1", "2", "3"]);
    expect([0, 1, 2].map((index) => stepMark(index, "letter"))).toEqual(["a", "b", "c"]);
    expect(contentText(steps(["Settle it", "Strain it"], { mark: "letter" }))).toBe("a Settle it b Strain it");
  });

  it("gives a section header its number, title and subtitle, and a callout its heading and words", () => {
    expect(contentText(sectionHeader({ number: 7, title: "Water", subtitle: "Making it safe" }, 500))).toBe("7 Water Making it safe");
    expect(contentText(callout("warn", "Careful", para("Hot water scalds.")))).toContain("Careful Hot water scalds.");
  });

  it("puts a group heading over its lines and a box for each in a checklist", () => {
    const list = checklist([
      { heading: "Water", rows: [{ what: "Bottled water", amount: "28 litres" }] },
      { heading: "Empty", rows: [] },
    ]);
    const words = contentText(list);
    expect(words).toBe("What How much Got it To get Water Bottled water 28 litres");
  });

  it("labels each drawing with the words of its source", () => {
    expect(contentText({ svg: recoveryPosition().svg })).toContain("Top arm: hand on bicep of bottom arm");
    expect(contentText({ svg: recoveryPosition().svg })).toContain("Mouth: pointed downward");
    expect(contentText({ svg: chestCompressions().svg })).toContain("lower third of the breastbone");
    expect(contentText({ svg: bottleFilter().svg })).toContain("charcoal");
    expect(contentText({ svg: rainCatch().svg })).toContain("tarp or sheet");
    expect(contentText({ svg: boiling().svg })).toContain("Rolling boil");
  });

  it("brings the old blocks across, a drawing as SVG with its words under it", () => {
    const content = blocksToContent(
      [
        { kind: "title", text: "Old title" },
        { kind: "table", head: ["A", "B"], rows: [["1", "2"]] },
        {
          kind: "drawing",
          height: 20,
          draw: (x, y) => [{ kind: "text", x, y: y + 10, text: "Drawn", size: 8, color: [0, 0, 0] }],
          words: "A drawing.",
        },
      ],
      400,
    );
    expect(contentText(content as Content)).toBe("Old title A B 1 2 Drawn A drawing.");
  });
});

describe("a printed document", () => {
  for (const paper of ["a4", "letter"] as const) {
    it(`is a PDF whose words can be found, on ${paper}`, async () => {
      const made = await renderPdf(sample(paper));
      expect(new TextDecoder().decode(made.bytes.slice(0, 5))).toBe("%PDF-");
      const pages = await pdfWords(made.bytes);
      expect(made.pages).toBe(pages.length);
      expect(pages.length).toBeGreaterThanOrEqual(4);
      expect(pages[0]).toContain("The Rowans");
      expect(pages[0]).not.toContain("Sample book");
      // The contents finds the section's page.
      expect(pages[1]).toMatch(/Water How much, and making it safe 3/);
      expect(pages[2]).toContain("Boil it.");
      expect(pages.join(" ")).toContain("Got it");
      // The running header is on the section's later pages, not its first.
      expect(pages[2]).not.toContain("1 · Water");
      expect(pages.at(-1)).toContain("1 · Water");
      expect(pages.at(-1)).toContain("Sample book");
      if (process.env.OUTPOST_PRINT_SAMPLES)
        fs.writeFileSync(path.join(process.env.OUTPOST_PRINT_SAMPLES, `print-kit-${paper}.pdf`), made.bytes);
    });
  }
});

describe("a heading at the foot of a page", () => {
  it("goes over to the next page with what follows it, a heading over it too, wherever the page ends", async () => {
    // A gap of each height puts the heading lower down the page, until it is the last thing on it.
    for (let gap = 640; gap <= 730; gap += 6) {
      const doc = printDocument({
        paper: "a4",
        title: "Kept together",
        made: new Date(Date.UTC(2026, 11, 26)),
        footerName: "Kept together",
        footerRight: "26 December 2026",
        parts: [
          {
            kind: "plain",
            content: [
              { text: "Above the heading", margin: [0, 0, 0, gap] },
              label("General advice"),
              heading("Where each place is"),
              dataTable(["What for", "Where"], [["Home", "Bridge End"]]),
            ],
          },
        ],
      });
      const pages = await pdfWords((await renderPdf(doc)).bytes);
      const headingPage = pages.findIndex((words) => words.includes("Where each place is"));
      const rowPage = pages.findIndex((words) => words.includes("Bridge End"));
      expect(headingPage, `a gap of ${gap} pt`).toBe(rowPage);
      // A heading over a heading goes over with both.
      expect(
        pages.findIndex((words) => words.includes("General advice")),
        `a gap of ${gap} pt`,
      ).toBe(rowPage);
    }
  });

  const onePage = (content: Content[]) =>
    printDocument({
      paper: "a4",
      title: "Kept together",
      made: new Date(Date.UTC(2026, 11, 26)),
      footerName: "Kept together",
      footerRight: "26 December 2026",
      parts: [{ kind: "plain", content }],
    });

  it("goes over with what follows it when the heading is a stack of lines, as the book's plan headers are", async () => {
    for (let gap = 640; gap <= 730; gap += 6) {
      const pages = await pdfWords(
        (
          await renderPdf(
            onePage([
              { text: "Above the heading", margin: [0, 0, 0, gap] },
              {
                stack: [
                  { text: "General advice", fontSize: 8 },
                  { text: "Power cut", fontSize: 15 },
                ],
                headlineLevel: 2,
              },
              dataTable(["What for", "Where"], [["Home", "Bridge End"]]),
            ]),
          )
        ).bytes,
      );
      const rowPage = pages.findIndex((words) => words.includes("Bridge End"));
      expect(
        pages.findIndex((words) => words.includes("Power cut")),
        `a gap of ${gap} pt`,
      ).toBe(rowPage);
    }
  });

  it("is left where pdfmake puts it inside a column, so a column is not moved apart from the others", async () => {
    for (let gap = 640; gap <= 730; gap += 6) {
      const doc = onePage([
        { text: "Above the columns", margin: [0, 0, 0, gap] },
        {
          columns: [
            { stack: [label("Food"), { text: Array(30).fill("Left line.").join("\n") }] },
            { text: ["Water first.", ...Array(30).fill("Right line.")].join("\n") },
          ],
        },
      ]);
      const where = async (definition: typeof doc) => {
        const pages = await pdfWords((await renderPdf(definition)).bytes);
        return [pages.findIndex((words) => words.includes("Food")), pages.findIndex((words) => words.includes("Water first."))];
      };
      expect(await where(doc), `a gap of ${gap} pt`).toEqual(await where({ ...doc, pageBreakBefore: undefined }));
    }
  });
});

describe("licence statuses and numbered notes", () => {
  it("gives the same words one number, and a status its words and the notes it cites", () => {
    const notes = new NoteList();
    expect(notes.cite("Listening: no licence needed.")).toBe(1);
    expect(notes.cite("Transmitting: needs an amateur licence.")).toBe(2);
    expect(notes.cite("Listening: no licence needed.")).toBe(1);
    expect(notes.cite("  ")).toBe(0);
    expect(contentText(notes.content())).toBe("Listening: no licence needed. Transmitting: needs an amateur licence.");
    expect(contentText(licenceStatus("listen", [1, 1, 2]))).toBe("Listen only 1,2");
    expect(contentText(licenceStatus("free"))).toBe("No licence");
  });

  it("makes a card at its size, with the panels' words", () => {
    expect(contentText(cutCard([["Front"], ["Back"]], { width: 242, height: 153 }))).toBe("Front Back");
  });
});

describe("names in other scripts", () => {
  it("cuts words into runs for the fonts that have their letters", () => {
    expect(fontRuns("Ana")).toEqual([{ text: "Ana", font: undefined }]);
    expect(fontRuns("Ελένη Παπαδοπούλου, mum")).toEqual([
      { text: "Ελένη Παπαδοπούλου, ", font: "NotoSans" },
      { text: "mum", font: undefined },
    ]);
    expect(fontRuns("王小明").map((run) => run.font)).toEqual(["NotoSansSC"]);
    expect(fontRuns("김민수").map((run) => run.font)).toEqual(["NotoSansKR"]);
    expect(printCovers("Ł".codePointAt(0)!)).toBe(true);
    expect(fallbackFor("Ж".codePointAt(0)!)).toBe("NotoSans");
  });

  it("prints them in a fallback font, as words a reader can find", async () => {
    const doc = printDocument({
      paper: "a4",
      title: "Names",
      made: new Date(Date.UTC(2026, 10, 22)),
      footerName: "Names",
      footerRight: "",
      parts: [
        {
          kind: "plain",
          content: [
            dataTable(
              ["Name", "Phone"],
              [
                ["Ελένη Παπαδοπούλου", "+30 21 0123 4567"],
                ["Иван Петров", "+7 495 000 0000"],
                ["王小明", "+44 7700 900123"],
                ["김민수", "+82 2 000 0000"],
              ],
            ),
            para("Bożena Wiśniewska and Ĉiu"),
          ],
        },
      ],
    });
    expect(withFallbacks(doc).fonts).toEqual(new Set(["NotoSans", "NotoSansSC", "NotoSansKR"]));
    const made = await renderPdf(doc);
    const words = (await pdfWords(made.bytes)).join(" ");
    for (const name of ["Ελένη Παπαδοπούλου", "Иван Петров", "王小明", "김민수", "Bożena Wiśniewska"]) expect(words).toContain(name);
    const file = new TextDecoder("latin1").decode(made.bytes);
    expect(file).toMatch(/\/FontName \/[A-Z]{6}\+NotoSans-Regular/);
    expect(file).toMatch(/\/FontName \/[A-Z]{6}\+NotoSansSC/);
    if (process.env.OUTPOST_PRINT_SAMPLES) fs.writeFileSync(path.join(process.env.OUTPOST_PRINT_SAMPLES, "names.pdf"), made.bytes);
  }, 60_000);

  it("sets a drawing's words in a fallback font too, run by run", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40" viewBox="0 0 200 40"><text x="100" y="20" font-family="Atkinson" font-size="9" text-anchor="middle">London to Москва &amp; 北京</text></svg>`;
    const doc = printDocument({
      paper: "a4",
      title: "Drawn names",
      made: new Date(Date.UTC(2026, 10, 22)),
      footerName: "Names",
      footerRight: "",
      parts: [{ kind: "plain", content: [figure(svg, { width: 200 })] }],
    });
    const fallen = withFallbacks(doc);
    expect(fallen.fonts).toEqual(new Set(["NotoSans", "NotoSansSC"]));
    expect(JSON.stringify(fallen.doc.content)).toContain('<tspan font-family=\\"NotoSans\\">Москва');
    const words = (await pdfWords((await renderPdf(doc)).bytes)).join(" ");
    for (const name of ["London", "Москва", "北京"]) expect(words).toContain(name);
  }, 60_000);
});

/** What the tests read of a font, as fontkit gives it. */
interface FontkitFont {
  unitsPerEm: number;
  ascent: number;
  descent: number;
  lineGap: number;
  hhea: { ascent: number };
  "OS/2": { typoAscender: number; typoDescender: number };
  layout(text: string): { advanceWidth: number; glyphs: Array<{ bbox: { minY: number } }>; positions: Array<{ yOffset: number }> };
}

describe("right-to-left names", () => {
  const bidi = bidiFactory();

  /** The words on a page with where each starts, left to right. */
  async function placedWords(bytes: Uint8Array): Promise<Array<{ text: string; x: number; y: number; width: number }>> {
    const pdf = await getDocument({ data: bytes.slice() }).promise;
    const text = await (await pdf.getPage(1)).getTextContent();
    return text.items.flatMap((item) =>
      "str" in item && item.str.trim()
        ? [{ text: item.str, x: item.transform[4] as number, y: item.transform[5] as number, width: item.width }]
        : [],
    );
  }
  const xOf = (words: Array<{ text: string; x: number }>, word: string) => {
    const found = words.find((item) => item.text === word || item.text.split(/\s+/).includes(word));
    if (!found) throw new Error(`${word} is not on the page: ${words.map((item) => item.text).join(" | ")}`);
    return found.x;
  };

  it("puts Arabic and Hebrew words in the order they are drawn, each word in written order", () => {
    expect(visualPieces(bidi, "Arabic: محمد علي")).toEqual([
      { text: "Arabic: ", rtl: false },
      { text: "علي", rtl: true },
      { text: " ", rtl: false },
      { text: "محمد", rtl: true },
    ]);
    // A line that starts in Hebrew reads from the right: the Latin after it comes first from the left, the comma beside its word.
    expect(visualPieces(bidi, "שלום עליכם, Tel Aviv")).toEqual([
      { text: "Tel Aviv ,", rtl: false },
      { text: "עליכם", rtl: true },
      { text: " ", rtl: false },
      { text: "שלום", rtl: true },
    ]);
    // Brackets are mirrored; Arabic-Indic figures read left to right, so fontkit, which turns Arabic round, is given them backwards.
    expect(visualPieces(bidi, "(علي) Ali")).toEqual([
      { text: "Ali (", rtl: false },
      { text: "علي", rtl: true },
      { text: ")", rtl: false },
    ]);
    expect(visualPieces(bidi, "رقم ١٢٣")).toEqual([
      { text: "٣٢١", rtl: true },
      { text: " ", rtl: false },
      { text: "رقم", rtl: true },
    ]);
  });

  it("prints them joined and in order, in text and in a drawing, as words a reader can find", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="70" viewBox="0 0 300 70"><text x="150" y="20" font-family="Atkinson" font-size="12" text-anchor="middle">Meet at: بيت محمد</text><text x="290" y="50" font-family="Atkinson" font-size="12" font-weight="bold" text-anchor="end">שלום עליכם, Tel Aviv</text></svg>`;
    const doc = printDocument({
      paper: "a4",
      title: "Names",
      made: new Date(Date.UTC(2026, 10, 22)),
      footerName: "Names",
      footerRight: "",
      parts: [
        {
          kind: "plain",
          content: [
            para("Arabic: محمد علي السيد, phone 123"),
            dataTable(
              ["Name", "Phone"],
              [
                ["فاطمة بنت يوسف", "+20 2 0000 0000"],
                ["דוד כהן", "+972 3 000 0000"],
              ],
            ),
            figure(svg, { width: 300 }),
          ],
        },
      ],
    });
    // The words as written stay as written for the screen and for tests.
    expect(contentText(doc.content)).toContain("محمد علي السيد");
    const plain = withFallbacks(doc);
    expect(plain.fonts).toEqual(new Set(["NotoSansArabic", "NotoSansHebrew"]));
    const ordered = withFallbacks(doc, await loadRightToLeft(plain.fonts));
    // The drawing's Arabic and Hebrew are drawn as shapes (pdfmake's drawing would drop the dots), with the words over them unseen.
    expect(JSON.stringify(ordered.doc.content)).toMatch(/<g><path d=\\"M[\d.]+,[\d.]+/);
    expect(JSON.stringify(ordered.doc.content)).toContain(
      'font-family=\\"NotoSansArabic\\" font-size=\\"12\\" fill=\\"#000\\" fill-opacity=\\"0.001\\">بيت',
    );

    const made = await renderPdf(doc);
    writeSample("right-to-left", made.bytes);
    const words = await placedWords(made.bytes);
    const all = words.map((item) => item.text).join(" ");
    // No stray control characters where a letter's dots are a glyph of their own.
    expect([...all].filter((character) => character.charCodeAt(0) < 32)).toEqual([]);
    // That rests on pdfkit's insides (render.ts, textForMarks): its fonts' maps back to text were found, and the dots given
    // the zero width joiner. After a pdfmake or pdfkit upgrade, this is what says whether they are still where it looks.
    expect(made.textMaps.fonts).toBeGreaterThanOrEqual(3);
    expect(made.textMaps.marks).toBeGreaterThan(0);
    for (const word of ["محمد", "علي", "السيد", "فاطمة", "يوسف", "דוד", "כהן", "بيت", "שלום", "עליכם", "Tel Aviv"])
      expect(all).toContain(word);
    // Right to left: the first word written is the furthest right.
    expect(xOf(words, "محمد")).toBeGreaterThan(xOf(words, "علي"));
    expect(xOf(words, "علي")).toBeGreaterThan(xOf(words, "السيد"));
    expect(xOf(words, "phone")).toBeGreaterThan(xOf(words, "محمد"));
    expect(xOf(words, "فاطمة")).toBeGreaterThan(xOf(words, "يوسف"));
    // A column of names that read right to left is set against its right edge, its heading with it; one in Latin
    // against the left, as its heading.
    const rightOf = (word: string) => {
      const found = words.find((item) => item.text === word || item.text.split(/\s+/).includes(word))!;
      return found.x + found.width;
    };
    const nameEdge = rightOf("Name");
    expect(rightOf("فاطمة")).toBeCloseTo(nameEdge, 0);
    expect(rightOf("דוד")).toBeCloseTo(nameEdge, 0);
    expect(xOf(words, "+20")).toBeCloseTo(xOf(words, "Phone"), 0);
    // Set on the same line as the Latin beside it: the fallback fonts take the book's line height, so a name in
    // Arabic or Hebrew does not sit lower in its row than the number next to it, nor make the row taller.
    const yOf = (word: string) => words.find((item) => item.text === word || item.text.split(/\s+/).includes(word))!.y;
    expect(yOf("فاطمة")).toBeCloseTo(yOf("+20"), 1);
    expect(yOf("דוד")).toBeCloseTo(yOf("+972"), 1);
    expect(yOf("Name") - yOf("+20")).toBeCloseTo(yOf("+20") - yOf("+972"), 0);
    expect(yOf("محمد")).toBeCloseTo(yOf("phone"), 1);
    expect(xOf(words, "דוד")).toBeGreaterThan(xOf(words, "כהן"));
    expect(xOf(words, "بيت")).toBeGreaterThan(xOf(words, "Meet"));
    expect(xOf(words, "שלום")).toBeGreaterThan(xOf(words, "Tel"));
  }, 60_000);

  it("was checked against this pdfmake and pdfkit: an upgrade asks for the checks again", () => {
    // render.ts's textForMarks reads pdfkit's `_fontFamilies[…].unicode`, and order.ts relies on pdfmake laying a line
    // out word by word without moving words past each other. Both were read in these versions' sources. After an upgrade:
    // run this file (the test above checks the zero width joiner mapping on a real PDF), read textForMarks against the new
    // pdfkit, look at the right-to-left sample (OUTPOST_PRINT_SAMPLES), then set the versions here.
    const require = createRequire(import.meta.url);
    const pdfmakeFile = require.resolve("pdfmake/package.json");
    const version = (file: string) => (JSON.parse(fs.readFileSync(file, "utf8")) as { version: string }).version;
    expect(version(pdfmakeFile)).toBe("0.3.15");
    // pdfmake's browser build carries its own pdfkit: the one it depends on.
    expect(version(path.join(path.dirname(pdfmakeFile), "..", "pdfkit", "package.json"))).toBe("0.21.0");
  });

  it("gives every fallback font the book's own line, from the typeface's file", () => {
    const fonts = path.resolve(import.meta.dirname, "fonts");
    const open = (file: string) => createFont(new Uint8Array(fs.readFileSync(path.join(fonts, file)))) as unknown as FontkitFont;
    const book = open("AtkinsonHyperlegibleNext-Regular.ttf");
    expect(BOOK_LINE.ascender * book.unitsPerEm).toBe(book.ascent);
    expect(BOOK_LINE.descender * book.unitsPerEm).toBe(book.descent);
    for (const file of ["NotoSansArabic-Regular.ttf", "NotoSansArabic-Bold.ttf", "NotoSansHebrew-Regular.ttf", "NotoSansSC-Regular.ttf"]) {
      const raw = fs.readFileSync(path.join(fonts, "noto", file));
      const given = createFont(
        Uint8Array.from(atob(withBookLine(raw.toString("base64"))), (c) => c.charCodeAt(0)),
      ) as unknown as FontkitFont;
      // As the font engine reads it, whether from hhea or (where the font asks) from OS/2's typographic metrics.
      expect([given.ascent, given.descent, given.lineGap], file).toEqual([984, -316, 0]);
      expect([given["OS/2"].typoAscender, given["OS/2"].typoDescender, given.hhea.ascent], file).toEqual([984, -316, 984]);
      // The letters are as they were.
      expect(given.layout("محمد שלום 中").advanceWidth, file).toBe(open(`noto/${file}`).layout("محمد שלום 中").advanceWidth);
    }
  });

  it("leaves room under Arabic marks that reach low, clear of the rule under the row", async () => {
    // Kasra and kasratan under the letters, in the regular and the bold: the lowest Arabic marks there are.
    const low = "كِتَابٍ ـِـٍ";
    const doc = printDocument({
      paper: "a4",
      title: "Marks",
      made: new Date(Date.UTC(2026, 10, 22)),
      footerName: "Marks",
      footerRight: "",
      parts: [
        {
          kind: "plain",
          content: [
            dataTable(
              ["Name", "Note"],
              [
                [low, "kasra below"],
                [`**${low}**`, "bold"],
                ["Ann Lee", "Latin"],
              ],
            ),
          ],
        },
      ],
    });
    const made = await renderPdf(doc);
    writeSample("arabic-marks", made.bytes);
    // How far the lowest mark reaches below the baseline, in the fonts as printed, against the room the row leaves.
    const fonts = path.resolve(import.meta.dirname, "fonts", "noto");
    const lowest = (file: string) => {
      const font = createFont(
        Uint8Array.from(atob(withBookLine(fs.readFileSync(path.join(fonts, file)).toString("base64"))), (c) => c.charCodeAt(0)),
      ) as unknown as FontkitFont;
      const laid = font.layout(low);
      return Math.min(...laid.glyphs.map((glyph, index) => glyph.bbox.minY + laid.positions[index]!.yOffset)) / font.unitsPerEm;
    };
    const pdf = await getDocument({ data: made.bytes.slice() }).promise;
    const items = (await (await pdf.getPage(1)).getTextContent()).items.flatMap((item) =>
      "str" in item && item.str.trim() ? [{ text: item.str, y: item.transform[5] as number, width: item.width }] : [],
    );
    const yOf = (word: string) => items.find((item) => item.text.includes(word))!.y;
    // The **bold** cell is set in the bold, not in boxes for letters the book's own bold lacks.
    const words = items.filter((item) => item.text.includes("\u0643"));
    expect(words).toHaveLength(2);
    expect(words[1]!.width / words[0]!.width).toBeGreaterThan(1.03);
    // Rows in order down the page: the gap from one baseline to the next is the row's room below its baseline and
    // above the next one's. The row of marks must leave its own marks at least a point above the rule.
    const { PRINT_TYPE } = await import("./tokens");
    for (const [file, from, to] of [
      ["NotoSansArabic-Regular.ttf", "kasra", "bold"],
      ["NotoSansArabic-Bold.ttf", "bold", "Latin"],
    ] as const) {
      const room = yOf(from) - yOf(to) - PRINT_TYPE.table * BOOK_LINE.ascender - 2; // less the next row's ascent and top padding
      const below = -lowest(file) * PRINT_TYPE.table;
      expect(room - below, file).toBeGreaterThanOrEqual(1);
    }
  }, 60_000);

  it("knows a passage that reads right to left by its first letter that has a direction", () => {
    expect(startsRightToLeft("فاطمة بنت يوسف")).toBe(true);
    expect(startsRightToLeft("**דוד** כהן")).toBe(true);
    expect(startsRightToLeft("123 שלום")).toBe(true);
    expect(startsRightToLeft("Tel Aviv שלום")).toBe(false);
    expect(startsRightToLeft("+20 2 0000")).toBe(false);
    const table = dataTable(["Name", "Phone"], [["فاطمة بنت يوسف", "Ann"]], { right: [1] }) as {
      table: { body: Array<Array<{ alignment: string }>> };
    };
    // A column of right-to-left names is set right, its heading with it, so the column keeps one edge.
    expect(table.table.body[1]!.map((cell) => cell.alignment)).toEqual(["right", "right"]);
    expect(table.table.body[0]!.map((cell) => cell.alignment)).toEqual(["right", "right"]);
    const columnOf = (head: string, names: string[]) =>
      (
        dataTable(
          [head],
          names.map((name) => [name]),
        ) as {
          table: { body: Array<Array<{ alignment: string }>> };
        }
      ).table.body.map((row) => row[0]!.alignment);
    // Mixed, a column goes by its heading's direction: left under "Name", right under an Arabic heading.
    expect(columnOf("Name", ["فاطمة بنت يوسف", "Ann Lee", "דוד כהן"])).toEqual(["left", "left", "left", "left"]);
    expect(columnOf("الاسم", ["فاطمة بنت يوسف", "Ann Lee"])).toEqual(["right", "right", "right"]);
    expect(columnOf("Name", ["Ann Lee", "", "Bo"])).toEqual(["left", "left", "left", "left"]);
  });

  it("sets a right-to-left column of a table built by hand against its right, as the kit's own table is", async () => {
    // A table a document lays out itself (a plan's supplies, a card's lines), not through dataTable.
    const byHand = (rows: unknown[][], headerRows = 1) =>
      printDocument({
        paper: "a4",
        title: "By hand",
        made: new Date(Date.UTC(2026, 11, 20)),
        footerName: "By hand",
        footerRight: "",
        parts: [{ kind: "plain", content: [{ table: { headerRows, widths: [150, "*", "*"], body: rows } } as Content] }],
      });
    const alignments = async (rows: unknown[][], headerRows = 1) => {
      const doc = byHand(rows, headerRows);
      const ordered = withFallbacks(doc, await loadRightToLeft(withFallbacks(doc).fonts));
      const table = (JSON.parse(JSON.stringify(ordered.doc.content)) as unknown[]).flatMap(function find(node: unknown): unknown[] {
        if (Array.isArray(node)) return node.flatMap(find);
        if (!node || typeof node !== "object") return [];
        const record = node as Record<string, unknown>;
        if (record.table) return [record.table];
        return Object.values(record).flatMap(find);
      })[0] as { body: Array<Array<{ alignment?: string } | string>> };
      return table.body.map((row) => row.map((cell) => (typeof cell === "string" ? undefined : cell.alignment)));
    };
    // Every name reads right to left: the column is set right, its heading with it, whether a cell was words alone,
    // words with a style, or runs. The other columns are left as they were.
    expect(
      await alignments([
        [{ text: "Name", bold: true }, { text: "Phone", bold: true }, "Notes"],
        [{ text: "فاطمة بنت يوسف", fontSize: 13 }, "+20 2 0000 0000", { text: "x", alignment: "center" }],
        ["דוד כהן", { text: "+972 3 000 0000" }, ""],
        [{ text: ["محمد ", { text: "علي", bold: true }] }, "123", ""],
      ]),
    ).toEqual([
      ["right", undefined, undefined],
      ["right", undefined, "center"],
      ["right", undefined, undefined],
      ["right", undefined, undefined],
    ]);
    // A column that mixes directions keeps its one edge, and so does one a document has aligned itself.
    expect(
      await alignments([
        ["Name", "Place"],
        ["فاطمة بنت يوسف", { text: "القاهرة", alignment: "left" }],
        ["Ann Lee", { text: "حيفا", alignment: "left" }],
      ]),
    ).toEqual([
      [undefined, undefined],
      [undefined, "left"],
      [undefined, "left"],
    ]);
    // The kit's own table is as it was: by column, a mixed one by its heading.
    const kit = dataTable(["Name"], [["فاطمة بنت يوسف"], ["Ann Lee"]]);
    const doc = printDocument({
      paper: "a4",
      title: "Kit",
      made: new Date(Date.UTC(2026, 11, 20)),
      footerName: "Kit",
      footerRight: "",
      parts: [{ kind: "plain", content: [kit] }],
    });
    const ordered = withFallbacks(doc, await loadRightToLeft(withFallbacks(doc).fonts));
    expect(JSON.stringify(ordered.doc.content)).not.toContain('"alignment":"right"');
    // And on the page: the names end where the heading ends.
    const made = await renderPdf(
      byHand([
        [{ text: "Name", bold: true }, "Phone", ""],
        ["فاطمة بنت يوسف", "+20 2 0000 0000", ""],
        [{ text: "דוד כהן" }, "+972 3 000 0000", ""],
      ]),
    );
    writeSample("right-to-left-table-by-hand", made.bytes);
    const words = await placedWords(made.bytes);
    const rightOf = (word: string) => {
      const found = words.find((item) => item.text === word || item.text.split(/\s+/).includes(word))!;
      return found.x + found.width;
    };
    expect(rightOf("فاطمة")).toBeCloseTo(rightOf("Name"), 0);
    expect(rightOf("דוד")).toBeCloseTo(rightOf("Name"), 0);
    expect(xOf(words, "+20")).toBeCloseTo(xOf(words, "Phone"), 0);
  }, 60_000);

  it("prints bold Arabic and Hebrew in their bold, in text and in a drawing", async () => {
    const svgWord = (word: string, bold: boolean, y: number) =>
      `<text x="10" y="${y}" font-family="Atkinson" font-size="20"${bold ? ' font-weight="bold"' : ""}>${word}</text>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120" viewBox="0 0 300 120">${svgWord("محمد", false, 25)}${svgWord("محمد", true, 55)}${svgWord("שלום", false, 85)}${svgWord("שלום", true, 115)}</svg>`;
    const doc = printDocument({
      paper: "a4",
      title: "Bold",
      made: new Date(Date.UTC(2026, 10, 22)),
      footerName: "Bold",
      footerRight: "",
      parts: [
        {
          kind: "plain",
          content: [
            { text: "محمد", fontSize: 20 },
            { text: "محمد", fontSize: 20, bold: true },
            { text: "שלום", fontSize: 20 },
            { text: "שלום", fontSize: 20, bold: true },
          ],
        },
      ],
    });
    const pdf = await getDocument({ data: (await renderPdf(doc)).bytes.slice() }).promise;
    const items = (await (await pdf.getPage(1)).getTextContent()).items.flatMap((item) =>
      "str" in item && item.str.trim() ? [{ text: item.str, width: item.width }] : [],
    );
    const widths = (word: string) => items.filter((item) => item.text === word).map((item) => item.width);
    for (const word of ["محمد", "שלום"]) {
      const [regular, bold] = widths(word);
      expect(regular, word).toBeGreaterThan(0);
      // The same letters at the same size: the bold's strokes take more room.
      expect(bold! / regular!, word).toBeGreaterThan(1.03);
    }
    // In a drawing the words are drawn as shapes, the bold from the bold font, wider for the same letters.
    const ordered = withFallbacks(
      { content: [figure(svg, { width: 300 })] },
      await loadRightToLeft(new Set(["NotoSansArabic", "NotoSansHebrew"])),
    );
    const paths = [...JSON.stringify(ordered.doc.content).matchAll(/<path d=\\"([^"\\]+)\\"/g)].map((match) => match[1]!);
    expect(paths).toHaveLength(4);
    const extent = (d: string) => {
      const xs = [...d.matchAll(/([\d.]+),[\d.]+/g)].map((match) => Number(match[1]));
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(extent(paths[1]!) / extent(paths[0]!)).toBeGreaterThan(1.03);
    expect(extent(paths[3]!) / extent(paths[2]!)).toBeGreaterThan(1.03);
  }, 60_000);
});
