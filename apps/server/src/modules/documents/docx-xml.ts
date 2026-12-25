/**
 * Word's XML read a piece at a time, never as a tree: for documents too large to hand to
 * mammoth (extract-docx.ts), and to prepare those that are not (hidden text taken out).
 *
 * The tokenizer knows only what WordprocessingML uses: elements, attributes, text, the five
 * named entities and character references. A document type declaration, which Word never
 * writes and which is how entity tricks begin, is refused; comments and processing
 * instructions and CDATA sections are skipped. Element names are given without their prefix ("w:p" is "p").
 *
 * Everything it does is one pass over the characters, with no pattern that can backtrack, and
 * what it holds is bounded: one tag (at most `MOST_TAG`), a few characters of an entity cut in
 * two, and the names of the elements open (at most `MOST_DEPTH`). A Word tag is a few hundred
 * bytes and Word nests a few dozen deep; a file past either is refused as not Word's.
 *
 * The reader below keeps the words and nothing per element once it has closed: a paragraph,
 * a row or a cell is counted against the words it may keep (`STRUCTURE_CHARS` each), so a
 * file made of millions of empty elements is cut short like one of millions of words.
 */
import { type ExtractedSection, ExtractionError, tidyText } from "./extract-types.ts";

/** The longest tag (from "<" to ">"). No real Word tag comes near it. */
export const MOST_TAG = 64 * 1024;
/** The longest comment, CDATA section or processing instruction waited for across pieces. */
const MOST_PENDING = 1024 * 1024;
/** The most elements open at once. */
export const MOST_DEPTH = 256;
/** What a paragraph, a table row or a cell costs of the words a reader keeps, so structure counts as words do. */
export const STRUCTURE_CHARS = 16;

/** Characters looked at, counted for the tests that hold the tokenizer to one pass (documents-docx.test.ts). */
export const tokenizerWork = { steps: 0 };

export interface XmlEvents {
  /** An element opens; `start` and `end` are where its tag is in the whole input. */
  open(name: string, attributes: Record<string, string>, selfClosing: boolean, start: number, end: number): void;
  close(name: string, start: number, end: number): void;
  text(text: string): void;
}

const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

/** A character a reference may stand for: none that is not a character (a lone surrogate, U+FFFE) or a control. */
function referenced(code: number): string {
  if (!(code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d)) return "�";
  if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || code === 0xfffe || code === 0xffff) return "�";
  return String.fromCodePoint(code);
}

/** Entities decoded in one pass: the five named ones and character references; anything else is left as written. */
export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  let out = "";
  let at = 0;
  for (let amp = text.indexOf("&"); amp >= 0; amp = text.indexOf("&", at)) {
    out += text.slice(at, amp);
    // A reference is at most "&#x10FFFF;" (10) long: look no further than that for its end.
    const semi = text.indexOf(";", amp);
    const body = semi > amp && semi - amp <= 10 ? text.slice(amp + 1, semi) : null;
    tokenizerWork.steps += 1 + (body?.length ?? 0);
    let decoded: string | undefined;
    if (body && body[0] === "#") {
      const hex = body[1] === "x" || body[1] === "X";
      const digits = body.slice(hex ? 2 : 1);
      if (digits.length > 0 && (hex ? /^[0-9a-fA-F]+$/ : /^[0-9]+$/).test(digits))
        decoded = referenced(Number.parseInt(digits, hex ? 16 : 10));
    } else if (body) decoded = NAMED[body];
    if (decoded === undefined) {
      out += "&";
      at = amp + 1;
    } else {
      out += decoded;
      at = semi + 1;
    }
  }
  return out + text.slice(at);
}

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const localName = (qualified: string) => qualified.slice(qualified.indexOf(":") + 1);
const isSpace = (character: string) => character === " " || character === "\t" || character === "\n" || character === "\r";

/** A tag's attributes, read by hand in one pass: `name = "value"` or `name = 'value'`; anything else is skipped over. */
export function attributesOf(inside: string): Record<string, string> {
  const found: Record<string, string> = {};
  let at = 0;
  const end = inside.length;
  while (at < end) {
    tokenizerWork.steps += 1;
    while (at < end && isSpace(inside[at]!)) at += 1;
    const nameStart = at;
    while (at < end && !isSpace(inside[at]!) && inside[at] !== "=" && inside[at] !== "/") at += 1;
    const name = inside.slice(nameStart, at);
    tokenizerWork.steps += at - nameStart;
    while (at < end && isSpace(inside[at]!)) at += 1;
    if (inside[at] !== "=") {
      // Not an attribute (a stray "/" or word): step past one character and go on.
      if (at === nameStart) at += 1;
      continue;
    }
    at += 1;
    while (at < end && isSpace(inside[at]!)) at += 1;
    const quote = inside[at];
    if (quote !== '"' && quote !== "'") continue;
    const close = inside.indexOf(quote, at + 1);
    if (close < 0) break;
    tokenizerWork.steps += close - at;
    if (name) found[localName(name)] = decodeEntities(inside.slice(at + 1, close));
    at = close + 1;
  }
  return found;
}

export const NOT_WORD =
  "This file is not a Word document that Outpost can read: its text is not in the form Word writes. It may be damaged.";

export class XmlTokenizer {
  private pending = "";
  /** Where `pending` begins in the whole input. */
  private offset = 0;
  private depth = 0;
  private readonly events: XmlEvents;

  constructor(events: XmlEvents) {
    this.events = events;
  }

  write(piece: string): void {
    this.pending += piece;
    this.drain(false);
    if (this.pending.length > MOST_PENDING) throw new ExtractionError(NOT_WORD);
  }

  /** The end of the input: a tag cut off, or an element never closed, is not Word's. */
  end(): void {
    this.drain(true);
    if (this.depth > 0) throw new ExtractionError(NOT_WORD);
  }

  private take(count: number): void {
    this.pending = this.pending.slice(count);
    this.offset += count;
  }

  private drain(final: boolean): void {
    for (;;) {
      const text = this.pending;
      if (text.length === 0) return;
      if (text[0] !== "<") {
        let stop = text.indexOf("<");
        if (stop < 0) {
          if (!final) {
            // Keep back an entity cut in two (at most ten characters).
            const amp = text.lastIndexOf("&");
            stop = amp >= 0 && text.length - amp <= 10 && !text.includes(";", amp) ? amp : text.length;
            if (stop === 0) return;
          } else stop = text.length;
        }
        tokenizerWork.steps += stop;
        this.events.text(decodeEntities(text.slice(0, stop)));
        this.take(stop);
        continue;
      }
      if (text.startsWith("<!--") || text.startsWith("<![CDATA[") || text.startsWith("<?")) {
        const [closing, skip] = text.startsWith("<!--") ? ["-->", 4] : text.startsWith("<?") ? ["?>", 2] : ["]]>", 9];
        const end = text.indexOf(closing, skip);
        if (end < 0) {
          this.needMore(final);
          return;
        }
        tokenizerWork.steps += end;
        // CDATA is skipped like a comment: Word never writes it, and mammoth's reading leaves it out.
        this.take(end + closing.length);
        continue;
      }
      if (text.startsWith("<!") || (text.length < 9 && "<![CDATA[".startsWith(text) && !final)) {
        if (text.length < 9 && !final) return;
        throw new ExtractionError(NOT_WORD);
      }
      // A tag: its end is the first ">" outside quotes.
      let quote = "";
      let end = -1;
      const limit = Math.min(text.length, MOST_TAG);
      for (let index = 1; index < limit; index += 1) {
        const character = text[index]!;
        if (quote) {
          if (character === quote) quote = "";
        } else if (character === '"' || character === "'") quote = character;
        else if (character === ">") {
          end = index;
          break;
        }
      }
      tokenizerWork.steps += end < 0 ? limit : end;
      if (end < 0) {
        if (text.length >= MOST_TAG) throw new ExtractionError(NOT_WORD);
        this.needMore(final);
        return;
      }
      const start = this.offset;
      const inside = text.slice(1, end);
      if (inside.startsWith("/")) {
        this.depth = Math.max(0, this.depth - 1);
        this.events.close(localName(inside.slice(1).trim()), start, start + end + 1);
      } else {
        const selfClosing = inside.endsWith("/");
        const body = selfClosing ? inside.slice(0, -1) : inside;
        let space = 0;
        while (space < body.length && !isSpace(body[space]!)) space += 1;
        const name = localName(body.slice(0, space));
        if (!selfClosing && ++this.depth > MOST_DEPTH) throw new ExtractionError(NOT_WORD);
        this.events.open(name, space < body.length ? attributesOf(body.slice(space)) : {}, selfClosing, start, start + end + 1);
        if (selfClosing) this.events.close(name, start + end + 1, start + end + 1);
      }
      this.take(end + 1);
    }
  }

  private needMore(final: boolean): void {
    if (final) throw new ExtractionError(NOT_WORD);
  }
}

/** Whether an on/off property (`<w:vanish/>`, `<w:vanish w:val="false"/>`) is on. */
const isOn = (attributes: Record<string, string>) => !["0", "false", "off"].includes((attributes.val ?? "").toLowerCase());

export interface DocxStyle {
  name: string;
  /** Text in this style is hidden (`w:vanish`), by itself or by the style it is based on. */
  hidden: boolean;
  /** The heading level a paragraph in this style has (1 is the highest), by its name ("heading 2", "Title") or outline level; null for none. */
  level: number | null;
}

/** How deep a chain of styles based on styles is followed. */
const MOST_BASES = 32;

/**
 * The styles a document defines, by id: whether they hide their text and what heading level
 * they give, each following the style it is based on where it does not say for itself.
 */
export function stylesOf(xml: string): Map<string, DocxStyle> {
  interface Own {
    name: string;
    basedOn: string | null;
    vanish: boolean | null;
    outline: number | null;
  }
  const own = new Map<string, Own>();
  let current: { id: string; style: Own } | null = null;
  let inRunProperties = false;
  let inParagraphProperties = false;
  const tokenizer = new XmlTokenizer({
    open(name, attributes) {
      if (name === "style" && attributes.styleId)
        current = { id: attributes.styleId, style: { name: "", basedOn: null, vanish: null, outline: null } };
      else if (!current) return;
      else if (name === "name") current.style.name = attributes.val ?? "";
      else if (name === "basedOn") current.style.basedOn = attributes.val ?? null;
      else if (name === "rPr") inRunProperties = true;
      else if (name === "pPr") inParagraphProperties = true;
      else if (inRunProperties && name === "vanish") current.style.vanish = isOn(attributes);
      else if (inParagraphProperties && name === "outlineLvl") {
        const level = Number.parseInt(attributes.val ?? "", 10);
        current.style.outline = Number.isInteger(level) && level >= 0 && level <= 8 ? level + 1 : null;
      }
    },
    close(name) {
      if (name === "rPr") inRunProperties = false;
      else if (name === "pPr") inParagraphProperties = false;
      else if (name === "style" && current) {
        own.set(current.id, current.style);
        current = null;
      }
    },
    text() {},
  });
  tokenizer.write(xml);
  tokenizer.end();
  const nameLevel = (name: string) => {
    const heading = /^heading ([1-9])$/i.exec(name.trim());
    return heading ? Number(heading[1]) : /^title$/i.test(name.trim()) ? 1 : null;
  };
  const styles = new Map<string, DocxStyle>();
  for (const [id, style] of own) {
    let hidden: boolean | null = null;
    let level: number | null = null;
    const seen = new Set<string>();
    for (let at: string | null = id, steps = 0; at && !seen.has(at) && steps < MOST_BASES; steps += 1) {
      seen.add(at);
      const each = own.get(at);
      if (!each) break;
      hidden ??= each.vanish;
      level ??= nameLevel(each.name) ?? each.outline;
      at = each.basedOn;
    }
    styles.set(id, { name: style.name, hidden: hidden ?? false, level });
  }
  return styles;
}

/** A paragraph style's heading level: from its definition, else, with no styles to go by, Word's own ids ("Heading2", "Title"). */
export function headingLevel(styles: ReadonlyMap<string, DocxStyle>, id: string | null | undefined): number | null {
  if (!id) return null;
  const style = styles.get(id);
  if (style) return style.level;
  const byId = /^heading([1-9])$/i.exec(id);
  return byId ? Number(byId[1]) : /^title$/i.test(id) ? 1 : null;
}

/** Headings that start a section, as an HTML page's h1 to h3 do. */
export const SECTION_LEVELS = 3;

/**
 * Tracks which runs are hidden: `w:vanish` in the run's own properties, or a character or
 * paragraph style that hides its text. Holds one entry per element open, never more.
 */
class Hiding {
  private readonly styles: ReadonlyMap<string, DocxStyle>;
  private paragraphHidden: boolean[] = [];
  private runs: Array<{ hidden: boolean; start: number }> = [];
  private inParagraphProperties = 0;
  private inRunProperties = 0;

  constructor(styles: ReadonlyMap<string, DocxStyle>) {
    this.styles = styles;
  }

  open(name: string, attributes: Record<string, string>, start: number): void {
    if (name === "p") this.paragraphHidden.push(false);
    else if (name === "pPr") this.inParagraphProperties += 1;
    else if (name === "r") this.runs.push({ hidden: this.paragraphHidden.at(-1) ?? false, start });
    else if (name === "rPr") this.inRunProperties += 1;
    else if (name === "pStyle" && this.inParagraphProperties > 0 && this.paragraphHidden.length > 0) {
      if (this.styles.get(attributes.val ?? "")?.hidden) this.paragraphHidden[this.paragraphHidden.length - 1] = true;
    } else if (this.inRunProperties > 0 && this.inParagraphProperties === 0 && this.runs.length > 0) {
      const run = this.runs.at(-1)!;
      if (name === "vanish") run.hidden = isOn(attributes);
      else if (name === "rStyle" && this.styles.get(attributes.val ?? "")?.hidden) run.hidden = true;
    }
  }

  /** Follows a closing tag; for a run, says where it began and whether it was hidden. */
  close(name: string): { start: number; hidden: boolean } | null {
    if (name === "p") this.paragraphHidden.pop();
    else if (name === "pPr") this.inParagraphProperties = Math.max(0, this.inParagraphProperties - 1);
    else if (name === "rPr") this.inRunProperties = Math.max(0, this.inRunProperties - 1);
    else if (name === "r") return this.runs.pop() ?? null;
    return null;
  }

  /** Whether text here is hidden. */
  get hidden(): boolean {
    return this.runs.at(-1)?.hidden ?? false;
  }
}

/**
 * A part's XML as mammoth is given it: hidden runs taken out (mammoth does not know hidden
 * text), symbols from symbol fonts (`w:sym`) left out, as Outpost's own reader leaves them,
 * a carriage return (`w:cr`), which mammoth does not read, made the line break it is, and an
 * older picture's title, which it cannot read, put after the picture as words.
 */
export function forMammoth(xml: string, styles: ReadonlyMap<string, DocxStyle>): string {
  const hiding = new Hiding(styles);
  let vmlTitle = "";
  const cuts: Array<[number, number, string]> = [];
  const cut = (start: number, end: number, replacement = "") => {
    // A cut inside one already made (a run in a hidden run's text box) goes with it.
    while (cuts.length > 0 && cuts.at(-1)![0] >= start) cuts.pop();
    cuts.push([start, end, replacement]);
  };
  const tokenizer = new XmlTokenizer({
    open(name, attributes, selfClosing, start, end) {
      hiding.open(name, attributes, start);
      if (name === "sym" && selfClosing) cut(start, end);
      else if (name === "cr" && selfClosing) cut(start, end, "<w:br/>");
      else if (name === "imagedata" && attributes.id && attributes.title?.trim() && !hiding.hidden) vmlTitle = attributes.title;
    },
    close(name, _start, end) {
      const run = hiding.close(name);
      if (run?.hidden) cut(run.start, end);
      else if (name === "r" && vmlTitle) {
        // mammoth knows no `o:` namespace, so never reads an older (VML) picture's title: its words follow the picture's run.
        cut(end, end, `<w:r><w:t xml:space="preserve"> ${escapeXml(vmlTitle)} </w:t></w:r>`);
      }
      if (name === "r") vmlTitle = "";
    },
    text() {},
  });
  tokenizer.write(xml);
  tokenizer.end();
  if (cuts.length === 0) return xml;
  let out = "";
  let at = 0;
  for (const [start, end, replacement] of cuts) {
    out += xml.slice(at, start) + replacement;
    at = end;
  }
  return out + xml.slice(at);
}

/**
 * Elements whose content is not read, as mammoth does not read it: deleted and moved-away text,
 * the newer of two alternatives (mammoth reads the fallback), equations and simple fields (a
 * page number's figure).
 */
const SKIPPED = new Set(["del", "moveFrom", "Choice", "oMath", "oMathPara", "fldSimple"]);

interface Paragraph {
  words: string[];
  style: string;
  list: boolean;
  /** Its mark is a deleted tracked change: its words run on into the next paragraph, as mammoth reads it. */
  markDeleted: boolean;
  /** The paragraphs of a text box in it, placed after it, as mammoth places them. */
  after: string[];
}

/**
 * The words of a document, its footnotes or its endnotes, read from its XML a piece at a
 * time: paragraphs, headings (from the paragraph's style) starting sections as an HTML page's
 * h1 to h3 do, list items as lines, a table's rows as lines with their cells side by side,
 * a picture as its description. Deleted, moved-away and hidden text, equations and symbols are left out. Finished
 * paragraphs and rows go straight into the section's text; what it holds besides that text is
 * one entry per element open. Stops taking words at `mostChars`, structure counted.
 */
export class DocxTextReader {
  readonly sections: ExtractedSection[] = [];
  /** Set when the words came to more than the reader keeps. */
  full = false;
  private readonly tokenizer: XmlTokenizer;
  private readonly styles: ReadonlyMap<string, DocxStyle>;
  private readonly hiding: Hiding;
  private readonly mostChars: number;
  private chars = 0;
  private heading: string | undefined;
  /** The section's text so far, and what the last block placed in it was (to join list items and rows by lines). */
  private text: string[] = [];
  private lastKind = "";
  /** Words of a paragraph whose mark was deleted, waiting for the next. */
  private carried: string[] = [];
  private paragraphs: Paragraph[] = [];
  /** Tables open: the cells of the row open (each the text of its paragraphs), and how many tables were opened before. */
  private tables: Array<{ id: number; cells: string[][] | null; rowDeleted: boolean }> = [];
  private tablesSeen = 0;
  private inText = 0;
  private skip = 0;
  private inParagraphProperties = 0;
  private inRunProperties = 0;
  private inRowProperties = 0;
  /** The description of the picture being read, until its image is found. */
  private pictureWords = "";

  constructor(styles: ReadonlyMap<string, DocxStyle>, mostChars: number) {
    this.styles = styles;
    this.hiding = new Hiding(styles);
    this.mostChars = mostChars;
    this.tokenizer = new XmlTokenizer({
      open: (name, attributes, selfClosing, start) => this.open(name, attributes, selfClosing, start),
      close: (name) => this.close(name),
      text: (text) => {
        if (this.inText > 0 && this.skip === 0 && !this.hiding.hidden) this.add(text);
      },
    });
  }

  write(piece: string): void {
    this.tokenizer.write(piece);
  }

  end(): void {
    // Stopped once full, the part was not read to its end: what was cut off there is not an error.
    if (!this.full) this.tokenizer.end();
    this.flush();
  }

  /** Counts characters against what the reader keeps; false once it is full. */
  private charge(count: number): boolean {
    if (this.full) return false;
    this.chars += count;
    if (this.chars > this.mostChars) this.full = true;
    return !this.full;
  }

  private add(words: string): void {
    const paragraph = this.paragraphs.at(-1);
    if (paragraph && this.charge(words.length)) paragraph.words.push(words);
  }

  private open(name: string, attributes: Record<string, string>, selfClosing: boolean, start: number): void {
    this.hiding.open(name, attributes, start);
    if (name === "del" && selfClosing && this.inParagraphProperties > 0 && this.inRunProperties > 0) {
      const paragraph = this.paragraphs.at(-1);
      if (paragraph) paragraph.markDeleted = true;
      return;
    }
    if (name === "del" && selfClosing && this.inRowProperties > 0) {
      const table = this.tables.at(-1);
      if (table) table.rowDeleted = true;
      return;
    }
    if (SKIPPED.has(name)) {
      if (!selfClosing) this.skip += 1;
      return;
    }
    if (this.skip > 0) return;
    switch (name) {
      case "p":
        this.paragraphs.push({ words: [], style: "", list: false, markDeleted: false, after: [] });
        break;
      case "pPr":
        this.inParagraphProperties += 1;
        break;
      case "rPr":
        this.inRunProperties += 1;
        break;
      case "trPr":
        this.inRowProperties += 1;
        break;
      case "pStyle":
        if (this.inParagraphProperties > 0 && this.paragraphs.length > 0) this.paragraphs.at(-1)!.style = attributes.val ?? "";
        break;
      case "numPr":
        if (this.inParagraphProperties > 0 && this.paragraphs.length > 0) this.paragraphs.at(-1)!.list = true;
        break;
      case "t":
        if (!selfClosing) this.inText += 1;
        break;
      case "tab":
        if (this.inParagraphProperties === 0 && !this.hiding.hidden) this.add("\t");
        break;
      case "br":
      case "cr":
        // A line break, a carriage return, or a page or column break: each ends a line, so the words either side stay apart.
        if (!this.hiding.hidden && ["textWrapping", "page", "column"].includes(attributes.type ?? "textWrapping")) this.add("\n");
        break;
      case "docPr":
        // A picture's description, else its title; read where the picture is, once its image is found (as mammoth reads it).
        if (!this.hiding.hidden) this.pictureWords = attributes.descr?.trim() ? attributes.descr : (attributes.title ?? "");
        break;
      case "blip":
        if (!this.hiding.hidden && this.pictureWords.trim()) this.add(` ${this.pictureWords} `);
        this.pictureWords = "";
        break;
      case "imagedata":
        // An older (VML) picture: its title.
        if (!this.hiding.hidden && attributes.id && attributes.title?.trim()) this.add(` ${attributes.title} `);
        break;
      case "noBreakHyphen":
        if (!this.hiding.hidden) this.add("‑");
        break;
      case "softHyphen":
        if (!this.hiding.hidden) this.add("­");
        break;
      case "tbl":
        this.tablesSeen += 1;
        this.tables.push({ id: this.tablesSeen, cells: null, rowDeleted: false });
        break;
      case "tr": {
        const table = this.tables.at(-1);
        if (table) {
          table.cells = [];
          table.rowDeleted = false;
        }
        break;
      }
      case "tc": {
        const cells = this.tables.at(-1)?.cells;
        if (cells && this.charge(STRUCTURE_CHARS)) cells.push([]);
        break;
      }
    }
  }

  private close(name: string): void {
    this.hiding.close(name);
    if (SKIPPED.has(name)) {
      this.skip = Math.max(0, this.skip - 1);
      return;
    }
    if (this.skip > 0) return;
    switch (name) {
      case "t":
        this.inText = Math.max(0, this.inText - 1);
        break;
      case "pPr":
        this.inParagraphProperties = Math.max(0, this.inParagraphProperties - 1);
        break;
      case "rPr":
        this.inRunProperties = Math.max(0, this.inRunProperties - 1);
        break;
      case "trPr":
        this.inRowProperties = Math.max(0, this.inRowProperties - 1);
        break;
      case "p": {
        const paragraph = this.paragraphs.pop();
        if (paragraph) this.paragraphDone(paragraph);
        break;
      }
      case "tr": {
        const table = this.tables.at(-1);
        if (table?.cells) {
          const row = table.cells.map((cell) => cell.join("\n").trim()).filter(Boolean);
          table.cells = null;
          if (!table.rowDeleted && row.length > 0 && this.charge(STRUCTURE_CHARS)) {
            // A table inside a cell puts its rows in that cell, as lines.
            const outer = this.tables.at(-2)?.cells?.at(-1);
            if (outer) outer.push(row.join("\t"));
            else this.place(row.join("\t"), `table ${table.id}`);
          }
        }
        break;
      }
      case "tbl":
        this.tables.pop();
        break;
    }
  }

  /**
   * Words that belong where the reader is: in the cell of the table open, in the paragraph a
   * text box is in, or the section. Blocks of the same kind (list items, rows of one table)
   * are joined by a line; others by a blank line.
   */
  private place(text: string, kind = ""): void {
    if (!text.trim()) return;
    const cell = this.tables.at(-1)?.cells?.at(-1);
    if (cell) cell.push(text);
    else if (this.paragraphs.length > 0) this.paragraphs.at(-1)!.after.push(text);
    else {
      if (this.text.length > 0) this.text.push(kind && kind === this.lastKind ? "\n" : "\n\n");
      this.text.push(text);
      this.lastKind = kind;
    }
  }

  private paragraphDone(paragraph: Paragraph): void {
    if (!this.charge(STRUCTURE_CHARS)) return;
    if (paragraph.markDeleted) {
      this.carried.push(...paragraph.words);
      return;
    }
    const text = [...this.carried, ...paragraph.words].join("");
    this.carried = [];
    const outer = this.paragraphs.at(-1);
    if (outer) {
      // A text box's paragraph: after the paragraph it is in.
      outer.after.push(text, ...paragraph.after);
      return;
    }
    const level = headingLevel(this.styles, paragraph.style);
    const inCell = (this.tables.at(-1)?.cells?.length ?? 0) > 0;
    if (level !== null && level <= SECTION_LEVELS && !inCell) {
      this.flush();
      this.heading = tidyText(text) || undefined;
    } else this.place(text, paragraph.list ? "list" : "");
    for (const box of paragraph.after) this.place(box);
  }

  private flush(): void {
    const text = tidyText(this.text.join(""));
    if (text || this.heading) this.sections.push(this.heading ? { heading: this.heading, text } : { text });
    this.text = [];
    this.lastKind = "";
  }
}
