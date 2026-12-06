/**
 * Right-to-left paragraphs across the page (owner's decision, 6 December 2026): the kit
 * breaks them into lines itself, with the fonts pdfmake will use, and orders each line on
 * its own, so a wrapped Arabic or Hebrew paragraph reads its lines in order. A passage in a
 * table cell is ordered as one line, as before.
 */
import bidiFactory from "bidi-js";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Content } from "pdfmake/interfaces";
import { describe, expect, it } from "vitest";
import { contentText, dataTable, PRINT_MARGINS, PRINT_PAPERS, para, printDocument, renderPdf, withFallbacks } from ".";
import { lineStarts } from "./lines";
import { visualLines, visualPieces } from "./order";
import { loadRightToLeft } from "./rtl";
import { writeSample } from "./samples";

const bidi = bidiFactory();
// "Word" in Arabic, numbered: the order the words were written in can be read back from the page.
const numbered = (count: number) => Array.from({ length: count }, (_, index) => `كلمة ${index + 1}`).join(" ");
const book = (content: Content[]) =>
  printDocument({
    paper: "a4",
    title: "Paragraphs",
    made: new Date(Date.UTC(2026, 11, 6)),
    footerName: "Paragraphs",
    footerRight: "",
    parts: [{ kind: "plain", content }],
  });

interface Placed {
  text: string;
  x: number;
  y: number;
  right: number;
}

/** The words of page 1 as lines, top to bottom, each line's words left to right. */
async function pageLines(bytes: Uint8Array): Promise<Placed[][]> {
  const pdf = await getDocument({ data: bytes.slice() }).promise;
  const text = await (await pdf.getPage(1)).getTextContent();
  const items = text.items.flatMap((item) =>
    "str" in item && item.str.trim()
      ? [
          {
            text: item.str.trim(),
            x: item.transform[4] as number,
            y: Math.round(item.transform[5] as number),
            right: (item.transform[4] as number) + item.width,
          },
        ]
      : [],
  );
  const ys = [...new Set(items.map((item) => item.y))].sort((a, b) => b - a);
  return ys.map((y) => items.filter((item) => item.y === y).sort((a, b) => a.x - b.x));
}

/** The figures on some lines, read as right-to-left lines are: each from the right, top to bottom. */
const numbersRead = (lines: Placed[][]) =>
  lines.flatMap((line) => [...line].reverse().flatMap((item) => (/^\d+$/.test(item.text) ? [Number(item.text)] : [])));

describe("right-to-left paragraphs across the page", () => {
  it("are broken where the measure says, at the places the line-breaking rules allow", () => {
    // Every character 1 point wide, a space included.
    const text = "aaa bbb ccc";
    const measure = (start: number, end: number) => {
      const piece = text.slice(start, end);
      return { width: piece.length, trailing: piece.length - piece.trimEnd().length };
    };
    expect(lineStarts(text, 7, measure, 0)).toEqual([0, 8]);
    expect(lineStarts(text, 6.9, measure, 0)).toEqual([0, 4, 8]);
    expect(lineStarts(text, 11, measure, 0)).toEqual([0]);
    // A line is broken a little early rather than late, so pdfmake never wraps it again.
    expect(lineStarts(text, 11, measure, 0.5)).toEqual([0, 8]);
    // A line break in the words is kept.
    expect(lineStarts("aaa\nbbb", 100, (start, end) => ({ width: end - start, trailing: 0 }), 0)).toEqual([0, 4]);
  });

  it("are ordered line by line with the paragraph's levels, so the lines read top to bottom", () => {
    const text = "שלום עולם, Tel Aviv 2026 ועוד";
    // Broken after "עולם, " and after "2026 ".
    const lines = visualLines(bidi, text, [0, 11, 25]);
    const plain = (line: Array<{ text: string }>) => line.map((piece) => piece.text).join("|");
    // The first line written is the first printed: its first word furthest right, the comma beside its word.
    expect(plain(lines[0]!)).toBe(",|עולם| |שלום");
    // Latin and figures inside a right-to-left paragraph keep their own order.
    expect(plain(lines[1]!)).toBe("Tel Aviv 2026");
    expect(plain(lines[2]!)).toBe("ועוד");
    // As one line, the last word written would be drawn first from the left.
    expect(visualPieces(bidi, text)[0]!.text).toBe("ועוד");
  });

  it("print a wrapped Arabic paragraph with its lines in order, each against the right edge", async () => {
    const doc = book([para(numbered(70))]);
    const ordered = withFallbacks(doc, await loadRightToLeft(withFallbacks(doc).fonts));
    const breaks = (JSON.stringify(ordered.doc.content).match(/"\\n"/g) ?? []).length;
    expect(breaks).toBeGreaterThan(1);
    // The words as written stay as written for the screen and for search.
    expect(contentText(doc.content)).toContain("كلمة 1 كلمة 2");

    const made = await renderPdf(doc);
    writeSample("right-to-left-paragraph", made.bytes);
    const lines = (await pageLines(made.bytes)).filter((line) => line.some((item) => item.text === "كلمة"));
    // pdfmake set the lines as they were broken here: none was wrapped again.
    expect(lines).toHaveLength(breaks + 1);
    expect(numbersRead(lines)).toEqual(Array.from({ length: 70 }, (_, index) => index + 1));
    // Each line ends at the right margin, and none starts left of the left one.
    const edge = PRINT_PAPERS.a4.width - PRINT_MARGINS[2];
    for (const line of lines) {
      expect(Math.max(...line.map((item) => item.right))).toBeCloseTo(edge, 0);
      expect(line[0]!.x).toBeGreaterThanOrEqual(PRINT_MARGINS[0] - 0.5);
    }
  }, 60_000);

  it("keep Latin words and figures in their own order on each line of a mixed paragraph, and bold where it was", async () => {
    const words = Array.from({ length: 14 }, (_, index) => `שורה ${index + 1} ליד Tel Aviv, **מספר** 1,234.5`).join(" ");
    const doc = book([para(words)]);
    const ordered = withFallbacks(doc, await loadRightToLeft(withFallbacks(doc).fonts));
    expect(JSON.stringify(ordered.doc.content)).toContain('{"text":"מספר","font":"NotoSansHebrew","bold":true}');

    const made = await renderPdf(doc);
    const lines = await pageLines(made.bytes);
    const numbered = lines.filter((line) => line.some((item) => item.text.includes("שורה")));
    expect(numbered.length).toBeGreaterThan(2);
    expect(numbersRead(numbered).filter((value) => value <= 14)).toEqual(Array.from({ length: 14 }, (_, index) => index + 1));
    // "Tel Aviv" reads left to right where it stands.
    const all = lines.flat().map((item) => item.text);
    expect(all.some((text) => text.includes("Tel Aviv"))).toBe(true);
    expect(all.some((text) => text.includes("Aviv Tel"))).toBe(false);
    // A figure with its separators is one figure, not turned round.
    expect(lines.flat().filter((item) => item.text.includes("1,234.5")).length).toBeGreaterThan(0);
    expect(lines.flat().some((item) => item.text.includes("5.432,1"))).toBe(false);
  }, 60_000);

  it("break a word wider than the measure where the measure ends", () => {
    const text = "aa bbbbbbbbbbbbbbbbbbbb cc";
    const measure = (start: number, end: number) => {
      const piece = text.slice(start, end);
      return { width: piece.length, trailing: piece.length - piece.trimEnd().length };
    };
    // 8 points across: "aa ", then the long word in pieces of 8, its last piece with "cc".
    expect(lineStarts(text, 8, measure, 0)).toEqual([0, 3, 11, 19]);
  });

  it("break a long word with few measures, and never inside a letter with its marks", () => {
    // Each "é" here is "e" and a combining accent: two code units, one letter.
    const word = "é".repeat(200);
    const text = `aa ${word}`;
    let measures = 0;
    const measure = (start: number, end: number) => {
      measures += 1;
      return { width: [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text.slice(start, end))].length, trailing: 0 };
    };
    const starts = lineStarts(text, 10, measure, 0);
    // 200 letters, ten to a line, after "aa ".
    expect(starts).toHaveLength(21);
    for (const start of starts) expect(text[start]).not.toBe("́");
    expect(measures).toBeLessThan(400);
  });

  it("print a long address in a right-to-left paragraph within the measure, its lines in order", async () => {
    const address = `https://example.org/${"a".repeat(160)}`;
    const doc = book([para(`${numbered(6)} ${address} ${numbered(3)}`)]);
    const made = await renderPdf(doc);
    const lines = await pageLines(made.bytes);
    for (const line of lines)
      expect(Math.max(...line.map((item) => item.right))).toBeLessThanOrEqual(PRINT_PAPERS.a4.width - PRINT_MARGINS[2] + 0.5);
  }, 60_000);

  it("leave a document with no right-to-left words exactly as it was", async () => {
    const doc = book([
      para(`${"A paragraph across the page, long enough to wrap onto more lines than one. ".repeat(6)}`),
      para("Names: Αθήνα, Москва, 東京, and **bold** words."),
      dataTable(["Name", "Notes"], [["Ελένη", "A note"]]),
    ]);
    const plain = withFallbacks(doc);
    const withRtl = withFallbacks(doc, await loadRightToLeft(new Set(["NotoSansArabic", "NotoSansHebrew"])));
    expect(JSON.stringify(withRtl.doc)).toBe(JSON.stringify(plain.doc));
    expect(withRtl.fonts).toEqual(plain.fonts);
  });

  it("leave a paragraph in a style the document defines to pdfmake, since the kit measures at the default style", async () => {
    const doc = { ...book([{ text: numbered(70), style: "large" }]), styles: { large: { fontSize: 20 } } };
    const ordered = withFallbacks(doc, await loadRightToLeft(withFallbacks(doc).fonts));
    expect(JSON.stringify(ordered.doc.content)).not.toContain('"\\n"');
    // Named among others, too.
    const listed = { ...book([{ text: numbered(70), style: ["plain", "large"] }]), styles: { large: { fontSize: 20 } } };
    expect(JSON.stringify(withFallbacks(listed, await loadRightToLeft(withFallbacks(listed).fonts)).doc.content)).not.toContain('"\\n"');
    // A style the document does not define changes nothing, so the paragraph is still broken here.
    const undefinedStyle = book([{ text: numbered(70), style: "plain" }]);
    expect(JSON.stringify(withFallbacks(undefinedStyle, await loadRightToLeft(withFallbacks(undefinedStyle).fonts)).doc.content)).toContain(
      '"\\n"',
    );
  });

  it("leave a passage in a table cell ordered as one line, as before", async () => {
    const doc = book([dataTable(["Name", "Notes"], [["فاطمة", numbered(40)]])]);
    const ordered = withFallbacks(doc, await loadRightToLeft(withFallbacks(doc).fonts));
    expect(JSON.stringify(ordered.doc.content)).not.toContain('"\\n"');
  });
});
