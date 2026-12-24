/**
 * Letters the book's typeface does not have: names in Greek, Cyrillic, Arabic, Hebrew,
 * Devanagari, Thai, Chinese, Japanese kana or Korean, and Latin letters beyond it. Each
 * run of words is set in Atkinson Hyperlegible Next where it has the letter, and in a
 * Noto Sans font (SIL Open Font License, fonts/noto/OFL.txt) where it does not.
 *
 * pdfmake chooses a font for a run of text, not for a letter, so a document is split into
 * runs before it is laid out (`withFallbacks`). Only the fallback fonts a document uses are
 * loaded, each its own part of the app's files, when a PDF is made.
 *
 * The Noto files are subsets made for print: Latin, Greek and Cyrillic in full; Chinese
 * to the 3,755 characters of GB 2312 level 1 with kana; Korean to the 2,350 syllables of
 * KS X 1001. A rarer character prints as an empty box. Arabic and Hebrew words are put in
 * the order they are drawn (order.ts) when the document is given a `RightToLeft`.
 */
import type { Bidi } from "bidi-js";
import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import type { lineStarts } from "./lines";
import { hasRightToLeft, paragraphIsRightToLeft, startsRightToLeft, visualLines, visualPieces } from "./order";

/** The code points Atkinson Hyperlegible Next Regular has, as ranges (worked out from the font file with fontkit). */
const PRINT_COVERAGE: ReadonlyArray<readonly [number, number]> = [
  [32, 126],
  [160, 172],
  [174, 180],
  [182, 263],
  [266, 275],
  [278, 283],
  [286, 291],
  [294, 295],
  [298, 299],
  [302, 307],
  [310, 311],
  [313, 318],
  [321, 328],
  [336, 341],
  [344, 347],
  [350, 357],
  [362, 363],
  [366, 382],
  [402, 402],
  [536, 539],
  [567, 567],
  [710, 711],
  [713, 713],
  [728, 733],
  [768, 772],
  [774, 776],
  [778, 780],
  [786, 786],
  [806, 808],
  [916, 916],
  [937, 937],
  [956, 956],
  [960, 960],
  [7808, 7813],
  [7838, 7838],
  [7922, 7923],
  [8201, 8201],
  [8211, 8212],
  [8216, 8218],
  [8220, 8222],
  [8224, 8226],
  [8230, 8230],
  [8240, 8240],
  [8249, 8250],
  [8260, 8260],
  [8364, 8364],
  [8377, 8377],
  [8467, 8467],
  [8482, 8482],
  [8494, 8494],
  [8706, 8706],
  [8719, 8719],
  [8721, 8722],
  [8725, 8725],
  [8729, 8730],
  [8734, 8734],
  [8747, 8747],
  [8776, 8776],
  [8800, 8800],
  [8804, 8805],
  [9674, 9674],
  [9834, 9834],
];

/** Whether the book's own typeface has this letter. Line breaks and other controls count as had. */
export function printCovers(code: number): boolean {
  if (code < 32) return true;
  let low = 0;
  let high = PRINT_COVERAGE.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const [start, end] = PRINT_COVERAGE[middle]!;
    if (code < start) high = middle - 1;
    else if (code > end) low = middle + 1;
    else return true;
  }
  return false;
}

export type FallbackFont =
  | "NotoSans"
  | "NotoSansArabic"
  | "NotoSansHebrew"
  | "NotoSansDevanagari"
  | "NotoSansThai"
  | "NotoSansSC"
  | "NotoSansKR";

const within = (code: number, ...ranges: Array<[number, number]>) => ranges.some(([start, end]) => code >= start && code <= end);

/** The fallback font for a letter the typeface lacks, by the script it belongs to. */
export function fallbackFor(code: number): FallbackFont {
  if (within(code, [0x600, 0x6ff], [0x750, 0x77f], [0xfb50, 0xfdff], [0xfe70, 0xfeff])) return "NotoSansArabic";
  if (within(code, [0x590, 0x5ff], [0xfb1d, 0xfb4f])) return "NotoSansHebrew";
  if (within(code, [0x900, 0x97f], [0xa8e0, 0xa8ff])) return "NotoSansDevanagari";
  if (within(code, [0xe00, 0xe7f])) return "NotoSansThai";
  if (within(code, [0x1100, 0x11ff], [0x3130, 0x318f], [0xac00, 0xd7af])) return "NotoSansKR";
  if (within(code, [0x2e80, 0x2fdf], [0x3000, 0x30ff], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff], [0xff00, 0xffef]))
    return "NotoSansSC";
  return "NotoSans";
}

/** Words cut into runs, each with the font that has its letters; undefined is the book's own. */
export function fontRuns(text: string): Array<{ text: string; font?: FallbackFont }> {
  const runs: Array<{ text: string; font?: FallbackFont }> = [];
  // A word is set whole in one font, so that a Greek word keeps its own π and a Latin one its Ĉ.
  for (const piece of text.match(/[\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+/gu) ?? []) {
    const word = /[\p{L}\p{M}\p{N}]/u.test(piece);
    let font: FallbackFont | undefined;
    if (word) {
      for (const character of piece) {
        const code = character.codePointAt(0)!;
        if (!printCovers(code)) {
          font = fallbackFor(code);
          break;
        }
      }
    } else {
      // Spaces and punctuation between words of another script stay with them.
      const before = runs.at(-1)?.font;
      font = before && [...piece].every((character) => /[\s,.;:'’()-]/.test(character)) ? before : undefined;
      if (!font) for (const character of piece) if (!printCovers(character.codePointAt(0)!)) font = fallbackFor(character.codePointAt(0)!);
    }
    const last = runs.at(-1);
    if (last && last.font === font) last.text += piece;
    else runs.push({ text: piece, font });
  }
  return runs;
}

const decodeXml = (text: string) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
const encodeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const needsFallback = (text: string) => {
  for (const character of text) if (!printCovers(character.codePointAt(0)!)) return true;
  return false;
};

/** What puts Arabic and Hebrew in drawn order (render.ts loads it, with rtl.ts, when a document has them). */
export interface RightToLeft {
  bidi: Bidi;
  /**
   * A drawing's `<text>` holding right-to-left words, given its opening tag and its words,
   * drawn another way (rtl.ts draws the letters as shapes); null leaves it to `<tspan>`s.
   */
  drawText?: (open: string, words: string) => { svg: string; fonts: FallbackFont[] } | null;
  /** The width pdfmake will give some words in a font (book's own when undefined), bold or not, at a size; NaN when its font is not loaded. */
  measure?: (text: string, font: FallbackFont | undefined, bold: boolean, size: number) => number;
  /** Where a paragraph's lines start (lines.ts), loaded with the rest of this only when a document has Arabic or Hebrew. */
  lineStarts?: typeof lineStarts;
}

/** Words cut into runs for their fonts, Arabic and Hebrew words put in drawn order first when `rtl` is given. */
export function orderedRuns(text: string, rtl?: RightToLeft): Array<{ text: string; font?: FallbackFont }> {
  if (!rtl || !hasRightToLeft(text)) return fontRuns(text);
  return visualPieces(rtl.bidi, text).flatMap((piece) =>
    piece.rtl ? [{ text: piece.text, font: fallbackFor(piece.text.codePointAt(0)!) }] : fontRuns(piece.text),
  );
}

/** Whether a document has right-to-left words: its fallback fonts include Arabic or Hebrew. */
export const needsRightToLeft = (fonts: ReadonlySet<FallbackFont>): boolean => fonts.has("NotoSansArabic") || fonts.has("NotoSansHebrew");

/** An Arabic or Hebrew letter, or a mark or joiner, as order.ts keeps in a word. */
const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Mn}\u200c\u200d]/u;

type Margins = number | [number, number] | [number, number, number, number];
/** Left plus right of pdfmake's margins, however they are given. */
const across = (margins: unknown): number => {
  if (typeof margins === "number") return 2 * margins;
  if (Array.isArray(margins) && margins.length === 2) return 2 * Number(margins[0]);
  if (Array.isArray(margins) && margins.length === 4) return Number(margins[0]) + Number(margins[2]);
  return 0;
};
/** Keys of a paragraph the kit can break into lines itself; anything else (italics, spacing, justified) is left to pdfmake. */
const BREAKABLE_KEYS = new Set([
  "text",
  "margin",
  "fontSize",
  "bold",
  "color",
  "font",
  "alignment",
  "lineHeight",
  "headlineLevel",
  "style",
]);

/**
 * A right-to-left paragraph across the measure (owner's decision, 6 December 2026), broken
 * into lines here with the fonts pdfmake will use (lines.ts), each line put in drawn order with
 * the paragraph's levels (order.ts `visualLines`), so a wrapped passage reads its lines in
 * order. A paragraph that reads right to left is set against the right edge. Null for anything
 * else, which is handled as before: one that fits on one line, one with styles the kit does not
 * measure (italics, or a style the document defines), or one whose fonts are not loaded.
 */
function brokenParagraph(
  record: Record<string, unknown>,
  width: number,
  rtl: RightToLeft,
  defaults: { fontSize: number; font: string | undefined; styles: Record<string, unknown> },
): { node: Record<string, unknown>; fonts: FallbackFont[] } | null {
  const { measure, lineStarts } = rtl;
  if (!measure || !lineStarts || Object.keys(record).some((key) => !BREAKABLE_KEYS.has(key))) return null;
  // A style the document defines may change the size, font or spacing, and the kit measures at the default style.
  const named = Array.isArray(record.style) ? record.style : record.style === undefined ? [] : [record.style];
  if (named.some((name) => typeof name !== "string" || Object.hasOwn(defaults.styles, name))) return null;
  if (record.font !== undefined && record.font !== defaults.font) return null;
  if (record.alignment !== undefined && record.alignment !== "left" && record.alignment !== "right") return null;
  // Words as `rich` gives them: a string, runs, or one run holding runs ({ text: [...] }).
  const inner = record.text as { text?: unknown } | null;
  const given =
    inner && typeof inner === "object" && !Array.isArray(inner) && Object.keys(inner).length === 1 && Array.isArray(inner.text)
      ? inner.text
      : record.text;
  const runs = typeof given === "string" ? [given] : Array.isArray(given) ? (given as unknown[]) : null;
  if (!runs) return null;
  // Runs of plain words, or bold ones: what `rich` gives.
  const parts: Array<{ text: string; bold: boolean }> = [];
  for (const run of runs) {
    if (typeof run === "string") parts.push({ text: run, bold: record.bold === true });
    else if (run && typeof run === "object" && typeof (run as { text?: unknown }).text === "string") {
      const { text, bold, ...rest } = run as { text: string; bold?: unknown };
      if (Object.keys(rest).length > 0) return null;
      parts.push({ text, bold: bold === undefined ? record.bold === true : bold === true });
    } else return null;
  }
  const text = parts.map((part) => part.text).join("");
  if (!hasRightToLeft(text)) return null;
  const size = typeof record.fontSize === "number" ? record.fontSize : defaults.fontSize;
  const usable = width - (Array.isArray(record.margin) ? across(record.margin) : typeof record.margin === "number" ? 2 * record.margin : 0);
  const boldAt = new Uint8Array(text.length);
  let at = 0;
  for (const part of parts) {
    boldAt.fill(part.bold ? 1 : 0, at, at + part.text.length);
    at += part.text.length;
  }
  // A piece's width as pdfmake will measure it: by runs of one weight, each in the font that has its letters.
  // How the words will be set: an Arabic or Hebrew word whole in its font (order.ts gives fontkit each one alone),
  // anything else in runs for the fonts that have its letters, one weight at a time.
  const setAs = (piece: string, rtlWord: boolean) =>
    rtlWord ? [{ text: piece, font: fallbackFor(piece.codePointAt(0)!) as FallbackFont | undefined }] : fontRuns(piece);
  const widthOf = (start: number, end: number) => {
    let total = 0;
    for (let from = start; from < end; ) {
      const rtlWord = RTL_LETTER.test(text[from]!);
      let to = from + 1;
      while (to < end && boldAt[to] === boldAt[from] && RTL_LETTER.test(text[to]!) === rtlWord) to += 1;
      for (const run of setAs(text.slice(from, to), rtlWord)) total += measure(run.text, run.font, boldAt[from] === 1, size);
      from = to;
    }
    return total;
  };
  if (!(widthOf(0, text.length) >= 0)) return null;
  const readsRight = paragraphIsRightToLeft(rtl.bidi, text);
  // Broken, then checked as it will be set: should a line come out wider than the measure (a word's spaces set in
  // another font once in drawn order), it is broken again across a measure narrower by as much.
  let measureLeft = usable;
  let starts: number[] = [0];
  let lines: ReturnType<typeof visualLines> = [];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    starts = lineStarts(text, measureLeft, (start, end) => {
      let content = end;
      while (content > start && /[ \t]/.test(text[content - 1]!)) content -= 1;
      const whole = widthOf(start, end);
      return { width: whole, trailing: whole - widthOf(start, content) };
    });
    lines = visualLines(rtl.bidi, text, starts, (index) => boldAt[index]!);
    const widest = Math.max(
      ...lines.map((line) =>
        line.reduce(
          (sum, piece) =>
            sum + setAs(piece.text, piece.rtl).reduce((width, run) => width + measure(run.text, run.font, piece.style === 1, size), 0),
          0,
        ),
      ),
    );
    if (widest <= usable - 0.25 || starts.length === 1) break;
    measureLeft -= widest - (usable - 0.25);
  }
  if (starts.length === 1 && !readsRight) return null;
  const fonts = new Set<FallbackFont>();
  const pieces: Array<string | { text: string; font?: FallbackFont; bold?: boolean }> = [];
  lines.forEach((line, index) => {
    if (index > 0) pieces.push("\n");
    for (const piece of line) {
      const bold = piece.style === 1;
      for (const run of setAs(piece.text, piece.rtl)) {
        if (run.font) fonts.add(run.font);
        pieces.push({ text: run.text, ...(run.font ? { font: run.font } : {}), ...(bold ? { bold: true } : {}) });
      }
    }
  });
  const { text: _words, bold: _bold, ...rest } = record;
  return {
    node: { ...rest, ...(readsRight && record.alignment === undefined ? { alignment: "right" } : {}), text: pieces },
    fonts: [...fonts],
  };
}

/** The words of runs as written: a string, runs, or a run holding runs; null for anything that is not words alone. */
function wordsOf(text: unknown): string | null {
  if (typeof text === "string") return text;
  if (Array.isArray(text)) {
    const parts = text.map(wordsOf);
    return parts.includes(null) ? null : parts.join("");
  }
  if (text && typeof text === "object" && "text" in text) return wordsOf((text as { text: unknown }).text);
  return null;
}

/**
 * A table's rows with each column whose words all read right to left set against its right, its heading with it:
 * what `dataTable` does for the kit's own table, for a table a document lays out by hand. A cell reads right to left
 * by its first letter with a direction (order.ts `startsRightToLeft`), looked at as written, before its words are put
 * in drawn order. A column that mixes directions keeps its one edge, and a column a document has aligned itself
 * (any cell of it) is left alone, so `dataTable`'s columns are as it set them. Cells that are not words alone (a
 * drawing, a stack) or that span columns are passed over.
 */
function rightToLeftColumns(table: { body?: unknown[][]; headerRows?: unknown }): unknown[][] | undefined {
  const body = table.body;
  if (!body) return body;
  if (!body.some((row) => row.some((cell) => hasRightToLeft(wordsOf(cell) ?? "")))) return body;
  const headerRows = typeof table.headerRows === "number" ? table.headerRows : 0;
  const columns = Math.max(...body.map((row) => row.length));
  const right = new Set<number>();
  for (let column = 0; column < columns; column += 1) {
    let reads = 0;
    let fits = true;
    body.forEach((row, index) => {
      const cell = row[column];
      const record = cell && typeof cell === "object" && !Array.isArray(cell) ? (cell as Record<string, unknown>) : null;
      if (record && record.alignment !== undefined) fits = false;
      if (index < headerRows || (record && typeof record.colSpan === "number" && record.colSpan > 1)) return;
      const words = record && !("text" in record) ? null : wordsOf(cell);
      if (words === null || words.trim() === "") return;
      if (startsRightToLeft(words)) reads += 1;
      else fits = false;
    });
    if (fits && reads > 0) right.add(column);
  }
  if (right.size === 0) return body;
  return body.map((row) =>
    row.map((cell, column) => {
      if (!right.has(column)) return cell;
      if (typeof cell === "string") return cell.trim() === "" ? cell : { text: cell, alignment: "right" };
      if (cell && typeof cell === "object" && !Array.isArray(cell) && "text" in cell) return { ...cell, alignment: "right" };
      return cell;
    }),
  );
}

/**
 * A document with every run of text the typeface cannot set given a fallback font, and
 * which fallback fonts it needs. A document that needs none is given back as it is. With
 * `rtl`, Arabic and Hebrew words are put in the order they are drawn.
 */
export function withFallbacks(doc: TDocumentDefinitions, rtl?: RightToLeft): { doc: TDocumentDefinitions; fonts: Set<FallbackFont> } {
  const fonts = new Set<FallbackFont>();
  const split = (text: string): Content => {
    const runs = orderedRuns(text, rtl);
    for (const run of runs) if (run.font) fonts.add(run.font);
    return runs.map((run) => (run.font ? { text: run.text, font: run.font } : run.text)) as Content;
  };
  const inline = (value: unknown): unknown => {
    if (typeof value === "string") return needsFallback(value) ? { text: split(value) } : value;
    if (Array.isArray(value)) return value.map(inline);
    if (value && typeof value === "object" && "text" in value) {
      const node = value as { text: unknown };
      if (typeof node.text === "string" && needsFallback(node.text)) {
        // pdfmake does not pass a run's style (bold, a colour) down to runs inside it, so each piece is given it.
        const { text, ...style } = node as { text: string } & Record<string, unknown>;
        const pieces = split(text) as unknown as Array<string | { text: string; font: FallbackFont }>;
        return { text: pieces.map((piece) => (typeof piece === "string" ? { ...style, text: piece } : { ...style, ...piece })) };
      }
      if (Array.isArray(node.text)) return { ...node, text: node.text.map(inline) };
    }
    return value;
  };
  // A drawing's words: each run the typeface lacks becomes a tspan in its fallback font, which pdfmake's SVG drawing looks up by family.
  const svgWords = (svg: string): string =>
    svg.replace(/(<text\b[^>]*>)([^<]*)(<\/text>)/g, (whole, open: string, words: string, close: string) => {
      const plain = decodeXml(words);
      if (!needsFallback(plain)) return whole;
      if (rtl && hasRightToLeft(plain)) {
        const drawn = rtl.drawText?.(open, plain);
        if (drawn) {
          for (const font of drawn.fonts) fonts.add(font);
          return drawn.svg;
        }
        const runs = orderedRuns(plain.replace(/\s+/g, " ").trim(), rtl);
        for (const run of runs) if (run.font) fonts.add(run.font);
        return `${open}${runs.map((run) => (run.font ? `<tspan font-family="${run.font}">${encodeXml(run.text)}</tspan>` : encodeXml(run.text))).join("")}${close}`;
      }
      // pdfmake's SVG drawing leaves a gap where the font changes next to a letter, so a drawing changes font only at a space:
      // a word holding a letter the typeface lacks is set whole, its punctuation with it, in the fallback.
      const runs: Array<{ text: string; font?: FallbackFont }> = [];
      for (const piece of plain.split(/(\s+)/)) {
        if (piece === "") continue;
        const missing = [...piece].find((character) => !printCovers(character.codePointAt(0)!));
        const font = /^\s+$/.test(piece) ? runs.at(-1)?.font : missing ? fallbackFor(missing.codePointAt(0)!) : undefined;
        const last = runs.at(-1);
        if (last && last.font === font) last.text += piece;
        else runs.push({ text: piece, font });
      }
      for (const run of runs) if (run.font) fonts.add(run.font);
      return `${open}${runs.map((run) => (run.font ? `<tspan font-family="${run.font}">${encodeXml(run.text)}</tspan>` : encodeXml(run.text))).join("")}${close}`;
    });
  const page = doc.pageSize as { width?: unknown } | undefined;
  const pageWidth = page && typeof page === "object" && typeof page.width === "number" ? page.width : undefined;
  const style = (doc.defaultStyle ?? {}) as { fontSize?: unknown; font?: unknown };
  const defaults = {
    fontSize: typeof style.fontSize === "number" ? style.fontSize : 12,
    font: typeof style.font === "string" ? style.font : undefined,
    styles: (doc.styles ?? {}) as Record<string, unknown>,
  };
  // `width` is the measure a block runs across when it is a paragraph across the page (not in a table, a column or a
  // list, whose width only pdfmake works out); undefined otherwise.
  const walk = (node: unknown, width?: number): unknown => {
    if (typeof node === "string") {
      if (width !== undefined && rtl && hasRightToLeft(node)) {
        const broken = brokenParagraph({ text: node }, width, rtl, defaults);
        if (broken) {
          for (const font of broken.fonts) fonts.add(font);
          return broken.node;
        }
      }
      return needsFallback(node) ? { text: split(node) } : node;
    }
    if (typeof node === "function") return (...args: unknown[]) => walk((node as (...a: unknown[]) => unknown)(...args));
    if (Array.isArray(node)) return node.map((child) => walk(child, width));
    if (!node || typeof node !== "object") return node;
    const record = { ...(node as Record<string, unknown>) };
    if (width !== undefined && rtl && "text" in record) {
      const broken = brokenParagraph(record, width, rtl, defaults);
      if (broken) {
        for (const font of broken.fonts) fonts.add(font);
        return broken.node;
      }
    }
    if (typeof record.svg === "string") record.svg = svgWords(record.svg);
    if ("text" in record) {
      if (typeof record.text === "string") {
        if (needsFallback(record.text)) record.text = split(record.text);
      } else if (Array.isArray(record.text)) record.text = record.text.map(inline);
      // Words given as one run of their own ({ text: [...] }, as `rich` gives a table cell): its runs are looked at too.
      else if (record.text && typeof record.text === "object") record.text = inline(record.text);
    }
    if ("section" in record) {
      // A section runs across its own page, which may be turned or have margins of its own.
      const own = record.pageSize as { width?: unknown; height?: unknown } | undefined;
      const sectionWidth = own && typeof own.width === "number" ? own.width : pageWidth !== undefined ? pageWidth : undefined;
      const margins = (record.pageMargins ?? doc.pageMargins) as Margins | undefined;
      record.section = walk(record.section, sectionWidth === undefined ? undefined : sectionWidth - across(margins ?? 40));
    }
    if ("stack" in record) record.stack = walk(record.stack, width === undefined ? undefined : width - across(record.margin));
    for (const key of ["columns", "ul", "ol", "content", "header", "footer"]) if (key in record) record[key] = walk(record[key]);
    if (record.table && typeof record.table === "object") {
      const table = record.table as { body?: unknown[][]; headerRows?: unknown };
      // With right-to-left words in it, a column of them is set against its right first, while the words are as written.
      const body = rtl ? rightToLeftColumns(table) : table.body;
      record.table = { ...table, body: body?.map((row) => row.map((cell) => walk(cell))) };
    }
    return record;
  };
  const content = walk(doc.content, pageWidth === undefined ? undefined : pageWidth - across(doc.pageMargins ?? 40)) as Content;
  const header = doc.header ? walk(doc.header) : doc.header;
  const footer = doc.footer ? walk(doc.footer) : doc.footer;
  return { doc: { ...doc, content, header: header as never, footer: footer as never }, fonts };
}

/**
 * Each fallback font's files, as base64, loaded when first needed. Noto Sans, Arabic and Hebrew have a bold; the
 * others are single-weight and use their one file for bold.
 */
export const FALLBACK_LOADERS: Record<FallbackFont, () => Promise<{ regular: string; bold: string }>> = {
  NotoSans: async () => {
    const [regular, bold] = await Promise.all([
      import("./fonts/noto/NotoSans-Regular.ttf?inline"),
      import("./fonts/noto/NotoSans-Bold.ttf?inline"),
    ]);
    return { regular: fontFile(regular.default), bold: fontFile(bold.default) };
  },
  NotoSansArabic: async () => {
    const [regular, bold] = await Promise.all([
      import("./fonts/noto/NotoSansArabic-Regular.ttf?inline"),
      import("./fonts/noto/NotoSansArabic-Bold.ttf?inline"),
    ]);
    return { regular: fontFile(regular.default), bold: fontFile(bold.default) };
  },
  NotoSansHebrew: async () => {
    const [regular, bold] = await Promise.all([
      import("./fonts/noto/NotoSansHebrew-Regular.ttf?inline"),
      import("./fonts/noto/NotoSansHebrew-Bold.ttf?inline"),
    ]);
    return { regular: fontFile(regular.default), bold: fontFile(bold.default) };
  },
  NotoSansDevanagari: async () => single((await import("./fonts/noto/NotoSansDevanagari-Regular.ttf?inline")).default),
  NotoSansThai: async () => single((await import("./fonts/noto/NotoSansThai-Regular.ttf?inline")).default),
  NotoSansSC: async () => single((await import("./fonts/noto/NotoSansSC-Regular.ttf?inline")).default),
  NotoSansKR: async () => single((await import("./fonts/noto/NotoSansKR-Regular.ttf?inline")).default),
};

/**
 * The book's line, from Atkinson Hyperlegible Next Regular's own metrics (hhea: ascender 984, descender −316, no
 * gap, in 1,000 units to the em). pdfmake sets a line's baseline by the tallest ascender on it and its height by
 * the fonts' ascender and descender, so a fallback with its own (Noto Sans Arabic's are 1,374 and −738) would sit a
 * name lower than the Latin beside it and make its table row taller. Each fallback is given the book's instead.
 */
export const BOOK_LINE = { ascender: 0.984, descender: -0.316 } as const;

/**
 * A font file, as base64, with its ascender and descender set to the book's line (scaled to its own units to the
 * em) and its line gap to none: in hhea, and in OS/2's typographic metrics, which the font engine inside pdfmake
 * reads instead where the font says to use them (as the Noto fonts do). Only those numbers change; the letters, and
 * the OS/2 Windows metrics, stay as they are.
 */
export function withBookLine(file: string): string {
  const bytes = Uint8Array.from(atob(file), (character) => character.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const tables = new Map<string, number>();
  const count = view.getUint16(4);
  for (let index = 0; index < count; index += 1) {
    const record = 12 + index * 16;
    const tag = String.fromCharCode(...bytes.subarray(record, record + 4));
    tables.set(tag, view.getUint32(record + 8));
  }
  const head = tables.get("head");
  if (head === undefined) return file;
  const units = view.getUint16(head + 18);
  const ascender = Math.round(BOOK_LINE.ascender * units);
  const descender = Math.round(BOOK_LINE.descender * units);
  // hhea: ascender, descender and line gap at 4, 6 and 8; OS/2: sTypoAscender, sTypoDescender and sTypoLineGap at 68, 70 and 72.
  const places = [
    ["hhea", 4],
    ["OS/2", 68],
  ] as const;
  for (const [tag, offset] of places) {
    const table = tables.get(tag);
    if (table === undefined) continue;
    const at = table + offset;
    view.setInt16(at, ascender);
    view.setInt16(at + 2, descender);
    view.setInt16(at + 4, 0);
  }
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

const fontFile = (url: string) => withBookLine(url.slice(url.indexOf(",") + 1));
const single = (url: string) => {
  const file = fontFile(url);
  return { regular: file, bold: file };
};
