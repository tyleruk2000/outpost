/**
 * Word's XML read a piece at a time, never as a tree: for documents too large to hand to
 * mammoth (extract-docx.ts), and to take hidden text out of those that are not.
 *
 * The tokenizer knows only what WordprocessingML uses: elements, attributes, text, the five
 * named entities and character references. A document type declaration, which Word never
 * writes and which is how entity tricks begin, is refused; comments and processing
 * instructions are skipped. Element names are taken without their prefix ("w:p" is "p").
 * What it holds at any time is one unfinished tag or one piece of text, bounded below.
 */
import { type ExtractedSection, ExtractionError, tidyText } from "./extract-types.ts";

/** The longest single tag, or run of text between tags, waited for across pieces. A Word tag is a few hundred bytes. */
const MOST_PENDING = 1024 * 1024;

export interface XmlEvents {
  /** An element opens; `start` and `end` are where its tag is in the whole input. */
  open(name: string, attributes: Record<string, string>, selfClosing: boolean, start: number, end: number): void;
  close(name: string, start: number, end: number): void;
  text(text: string): void;
}

const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,4});/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return NAMED[name] ?? whole;
  });
}

const localName = (qualified: string) => qualified.slice(qualified.indexOf(":") + 1);

function attributesOf(inside: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const match of inside.matchAll(/([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    found[localName(match[1]!)] = decodeEntities(match[2] ?? match[3] ?? "");
  }
  return found;
}

const NOT_WORD = "This file is not a Word document that Outpost can read: its text is not in the form Word writes. It may be damaged.";

export class XmlTokenizer {
  private pending = "";
  /** Where `pending` begins in the whole input. */
  private offset = 0;
  private readonly events: XmlEvents;

  constructor(events: XmlEvents) {
    this.events = events;
  }

  write(piece: string): void {
    this.pending += piece;
    this.drain(false);
    if (this.pending.length > MOST_PENDING) throw new ExtractionError(NOT_WORD);
  }

  end(): void {
    this.drain(true);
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
            // Keep back an entity cut in two.
            const amp = text.lastIndexOf("&");
            stop = amp >= 0 && !text.includes(";", amp) ? amp : text.length;
            if (stop === 0) return;
          } else stop = text.length;
        }
        this.events.text(decodeEntities(text.slice(0, stop)));
        this.take(stop);
        continue;
      }
      if (text.startsWith("<!--")) {
        const end = text.indexOf("-->");
        if (end < 0) {
          this.needMore(final);
          return;
        }
        this.take(end + 3);
        continue;
      }
      if (text.startsWith("<![CDATA[")) {
        const end = text.indexOf("]]>");
        if (end < 0) {
          this.needMore(final);
          return;
        }
        this.events.text(text.slice(9, end));
        this.take(end + 3);
        continue;
      }
      if (text.startsWith("<?")) {
        const end = text.indexOf("?>");
        if (end < 0) {
          this.needMore(final);
          return;
        }
        this.take(end + 2);
        continue;
      }
      if (text.startsWith("<!")) {
        if (text.length < 9 && !final) return;
        throw new ExtractionError(NOT_WORD);
      }
      // A tag: its end is the first ">" outside quotes.
      let quote = "";
      let end = -1;
      for (let index = 1; index < text.length; index += 1) {
        const character = text[index]!;
        if (quote) {
          if (character === quote) quote = "";
        } else if (character === '"' || character === "'") quote = character;
        else if (character === ">") {
          end = index;
          break;
        }
      }
      if (end < 0) {
        this.needMore(final);
        return;
      }
      const start = this.offset;
      const inside = text.slice(1, end);
      if (inside.startsWith("/")) this.events.close(localName(inside.slice(1).trim()), start, start + end + 1);
      else {
        const selfClosing = inside.endsWith("/");
        const body = selfClosing ? inside.slice(0, -1) : inside;
        const space = body.search(/\s/);
        const name = localName(space < 0 ? body : body.slice(0, space));
        this.events.open(name, space < 0 ? {} : attributesOf(body.slice(space)), selfClosing, start, start + end + 1);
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
  /** Text in this style is hidden (`w:vanish` in its run properties). */
  hidden: boolean;
}

/** The styles a document defines, by id: their names (to find headings) and whether they hide their text. */
export function stylesOf(xml: string): Map<string, DocxStyle> {
  const styles = new Map<string, DocxStyle>();
  let current: { id: string; style: DocxStyle } | null = null;
  let inRunProperties = false;
  const tokenizer = new XmlTokenizer({
    open(name, attributes) {
      if (name === "style" && attributes.styleId) current = { id: attributes.styleId, style: { name: "", hidden: false } };
      else if (current && name === "name") current.style.name = attributes.val ?? "";
      else if (current && name === "rPr") inRunProperties = true;
      else if (current && inRunProperties && name === "vanish") current.style.hidden = isOn(attributes);
    },
    close(name) {
      if (name === "rPr") inRunProperties = false;
      else if (name === "style" && current) {
        styles.set(current.id, current.style);
        current = null;
      }
    },
    text() {},
  });
  tokenizer.write(xml);
  tokenizer.end();
  return styles;
}

/**
 * Tracks which runs are hidden: `w:vanish` in the run's own properties, or a character or
 * paragraph style that hides its text. Shared by the reader below and `withoutHiddenRuns`.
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

  /** Follows an opening tag. */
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

/** A part's XML with its hidden runs taken out, for mammoth, which does not know hidden text. */
export function withoutHiddenRuns(xml: string, styles: ReadonlyMap<string, DocxStyle>): string {
  if (!xml.includes("vanish") && ![...styles.values()].some((style) => style.hidden)) return xml;
  const hiding = new Hiding(styles);
  const cuts: Array<[number, number]> = [];
  const tokenizer = new XmlTokenizer({
    open(name, attributes, _selfClosing, start) {
      hiding.open(name, attributes, start);
    },
    close(name, _start, end) {
      const run = hiding.close(name);
      if (run?.hidden) {
        // A run inside one already cut (a text box in a hidden run) is cut with it.
        while (cuts.length > 0 && cuts.at(-1)![0] >= run.start) cuts.pop();
        cuts.push([run.start, end]);
      }
    },
    text() {},
  });
  tokenizer.write(xml);
  tokenizer.end();
  if (cuts.length === 0) return xml;
  let out = "";
  let at = 0;
  for (const [start, end] of cuts) {
    out += xml.slice(at, start);
    at = end;
  }
  return out + xml.slice(at);
}

const HEADING = /^(heading [1-3]|title)$/i;
const HEADING_ID = /^(heading[1-3]|title)$/i;

/**
 * The words of a document, its footnotes or its endnotes, read from its XML a piece at a
 * time: paragraphs, headings (from the paragraph's style) starting sections as an HTML
 * page's do, list items as lines, a table's rows as lines with their cells side by side.
 * Deleted and moved-away text and hidden text are left out. Stops taking words at `mostChars`.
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
  private blocks: Array<{ text: string; list: boolean }> = [];
  /** Paragraphs open (a text box's paragraphs are inside another's), each with its words and style. */
  private paragraphs: Array<{ words: string[]; style: string; list: boolean }> = [];
  /** Tables open: each holds its rows; a row its cells; a cell its paragraphs. */
  private tables: Array<{ rows: string[][]; cells: string[][] | null }> = [];
  private inText = 0;
  private skip = 0;
  private inParagraphProperties = 0;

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

  private add(words: string): void {
    const paragraph = this.paragraphs.at(-1);
    if (!paragraph || this.full) return;
    this.chars += words.length;
    if (this.chars > this.mostChars) {
      this.full = true;
      return;
    }
    paragraph.words.push(words);
  }

  private open(name: string, attributes: Record<string, string>, selfClosing: boolean, start: number): void {
    this.hiding.open(name, attributes, start);
    if (name === "del" || name === "moveFrom") {
      if (!selfClosing) this.skip += 1;
      return;
    }
    if (this.skip > 0) return;
    switch (name) {
      case "p":
        this.paragraphs.push({ words: [], style: "", list: false });
        break;
      case "pPr":
        this.inParagraphProperties += 1;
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
      case "ptab":
        if (this.inParagraphProperties === 0 && !this.hiding.hidden) this.add(" ");
        break;
      case "br":
      case "cr":
        if (!this.hiding.hidden) this.add("\n");
        break;
      case "noBreakHyphen":
        if (!this.hiding.hidden) this.add("-");
        break;
      case "tbl":
        this.tables.push({ rows: [], cells: null });
        break;
      case "tr":
        if (this.tables.length > 0) this.tables.at(-1)!.cells = [];
        break;
      case "tc":
        this.tables.at(-1)?.cells?.push([]);
        break;
    }
  }

  private close(name: string): void {
    this.hiding.close(name);
    if (name === "del" || name === "moveFrom") {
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
      case "p": {
        const paragraph = this.paragraphs.pop();
        if (paragraph) this.paragraphDone(paragraph);
        break;
      }
      case "tc": {
        // Nothing to do: a cell's paragraphs were put in it as they closed.
        break;
      }
      case "tr": {
        const table = this.tables.at(-1);
        if (table?.cells) {
          table.rows.push(table.cells.map((cell) => cell.join(" ").trim()));
          table.cells = null;
        }
        break;
      }
      case "tbl": {
        const table = this.tables.pop();
        if (!table) break;
        const text = table.rows.map((row) => row.filter(Boolean).join(" ")).join("\n");
        this.place(text);
        break;
      }
    }
  }

  /** Words that belong where the reader is: in the cell of the table open, in the paragraph a text box is in, or the page. */
  private place(text: string, list = false): void {
    if (!text.trim()) return;
    const cell = this.tables.at(-1)?.cells?.at(-1);
    if (cell) cell.push(text);
    else if (this.paragraphs.length > 0) this.paragraphs.at(-1)!.words.push(` ${text} `);
    else this.blocks.push({ text, list });
  }

  private paragraphDone(paragraph: { words: string[]; style: string; list: boolean }): void {
    const text = paragraph.words.join("");
    const style = this.styles.get(paragraph.style);
    const isHeading = HEADING_ID.test(paragraph.style) || (style !== undefined && HEADING.test(style.name));
    const inCell = (this.tables.at(-1)?.cells?.length ?? 0) > 0;
    if (isHeading && !inCell && this.paragraphs.length === 0) {
      this.flush();
      this.heading = tidyText(text) || undefined;
      return;
    }
    this.place(text, paragraph.list);
  }

  private flush(): void {
    // A run of list items reads as lines; other paragraphs as blocks.
    const text = tidyText(
      this.blocks
        .map((block, index) => (index === 0 ? "" : block.list && this.blocks[index - 1]!.list ? "\n" : "\n\n") + block.text)
        .join(""),
    );
    if (text || this.heading) this.sections.push(this.heading ? { heading: this.heading, text } : { text });
    this.blocks = [];
  }
}
