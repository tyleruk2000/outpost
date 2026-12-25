/**
 * Text from a Word document (.docx).
 *
 * A small document is read with mammoth, which turns it into simple HTML (headings,
 * paragraphs, lists, tables) that is then read like any other HTML page (`htmlSections`):
 * one section per heading. mammoth holds the whole document as trees, about a hundred times
 * the size of its XML at the peak (measured: 1 MB of XML took a reading worker 150 to 360 MB
 * more, a table costing most), so it is used only below the limits in `docxLimits`, which keep a reading under
 * about 300 MB beside the rest of the server in a 1 GB container.
 *
 * A larger document is read by Outpost itself (`docx-xml.ts`), a piece at a time, never as
 * a tree: its words, its headings (from the paragraph styles), list items as lines and each
 * table row as a line, its footnotes and endnotes after it. Its memory is bounded by the
 * words kept (`mostChars`, each paragraph, row and cell counted as words too) and by how deep
 * elements may nest, not by the file.
 *
 * Either way the archive is read through Outpost's own zip reader (`zip.ts`), never
 * unpacked by anything else: it counts the entries, reads only the parts asked for, takes
 * each part's size from a budget before reading it, and accepts no more bytes than that.
 * Only XML parts are read, so a picture is never unpacked; it is read as its description
 * (alt text), on both paths. Hidden text (`w:vanish`, directly
 * or by style), deleted text and moved-away text are not read on either path.
 */
import { XMLParser } from "fast-xml-parser";
import type { Element, ElementContent, Root } from "hast";
import mammoth from "mammoth";
import { type DocxStyle, DocxTextReader, forMammoth, headingLevel, SECTION_LEVELS, stylesOf, XmlTokenizer } from "./docx-xml.ts";
import { htmlSections, parseHtml } from "./extract-text.ts";
import { type Extracted, ExtractionError, type ExtractProgress, tidyText } from "./extract-types.ts";
import { MAX_ZIP_TOTAL_BYTES, openZip, type ZipReader } from "./zip.ts";

const MB = 1024 * 1024;

/**
 * How a Word document is read. Measured in the reading worker, in a process whose heap limits held (documents-docx.test.ts
 * asserts under 300 MB): the costliest shapes at mammoth's limits (a table, a paragraph of
 * many runs, nested tables) took the process 142 to 191 MB more than before; read by Outpost
 * itself, 100 MB of XML took 183 MB, and files built to be costly (millions of empty
 * paragraphs, a row of a million and a half cells) about 105 MB, cut short. Tests change
 * these; nothing else does.
 */
export const docxLimits = {
  /** mammoth is used when no part it reads is larger than this... */
  mammothPartBytes: 512 * 1024,
  /** ...and the parts it reads come to no more than this. */
  mammothTotalBytes: 768 * 1024,
  /** Read by Outpost itself: the most all parts may unpack to (the zip reader's own budget). */
  totalBytes: MAX_ZIP_TOTAL_BYTES,
  /** The styles, read whole to find headings and hidden text. */
  stylesBytes: 4 * MB,
  /** The most characters of words kept from one document. */
  mostChars: 4 * MB,
};

const CORE_PROPERTIES = "docProps/core.xml";
const MAX_SMALL_PART = MB;

const isXmlPart = (name: string) => /\.(xml|rels)$/i.test(name);
const TOO_LARGE_FOR_MAMMOTH = "too large for mammoth";

/** Where the main document is: the package's `officeDocument` relationship, else Word's usual place. */
async function mainPartOf(zip: ZipReader): Promise<string> {
  if (!zip.has("_rels/.rels")) return "word/document.xml";
  let target = "";
  const tokenizer = new XmlTokenizer({
    open(name, attributes) {
      if (name === "Relationship" && /\/officeDocument$/.test(attributes.Type ?? "") && !target) target = attributes.Target ?? "";
    },
    close() {},
    text() {},
  });
  tokenizer.write((await zip.read("_rels/.rels", MAX_SMALL_PART)).toString("utf8"));
  tokenizer.end();
  return target.replace(/^\//, "") || "word/document.xml";
}

const folderOf = (part: string) => (part.includes("/") ? part.slice(0, part.lastIndexOf("/") + 1) : "");

async function stylesIn(zip: ZipReader, folder: string): Promise<Map<string, DocxStyle>> {
  const name = `${folder}styles.xml`;
  if (!zip.has(name) || (zip.sizeOf(name) ?? 0) > docxLimits.stylesBytes) return new Map();
  try {
    return stylesOf(decode(await zip.read(name, docxLimits.stylesBytes)));
  } catch {
    // Without its styles a document still reads; its headings are then not told apart.
    return new Map();
  }
}

/** XML as Word writes it: UTF-8, or UTF-16 with its byte-order mark. */
function decoderFor(first: Buffer): TextDecoder {
  if (first[0] === 0xff && first[1] === 0xfe) return new TextDecoder("utf-16le");
  if (first[0] === 0xfe && first[1] === 0xff) return new TextDecoder("utf-16be");
  return new TextDecoder("utf-8");
}
const decode = (bytes: Buffer) => decoderFor(bytes).decode(bytes);

/** The parts mammoth reads, where they are in this document. */
function mammothParts(zip: ZipReader, main: string): string[] {
  const folder = folderOf(main);
  const base = main.slice(folder.length);
  return [
    "[Content_Types].xml",
    "_rels/.rels",
    main,
    `${folder}_rels/${base}.rels`,
    ...["styles.xml", "numbering.xml", "footnotes.xml", "endnotes.xml", "comments.xml"].map((name) => `${folder}${name}`),
  ].filter((name) => zip.has(name));
}

/**
 * The archive as mammoth reads it when given `{ file }`: `exists` and `read`, which is
 * what its own zip opener returns (mammoth 1.13, lib/unzip.js). Not in its published
 * types; the version is pinned, and the tests read documents through it. Each part is
 * held to mammoth's limits and counted before it is read; its hidden runs are taken out.
 */
function mammothFile(zip: ZipReader, styles: ReadonlyMap<string, DocxStyle>) {
  let used = 0;
  return {
    exists: (name: string) => zip.has(name) && isXmlPart(name),
    async read(name: string, encoding?: string): Promise<string | Uint8Array> {
      if (!isXmlPart(name)) throw new ExtractionError(`"${name}" is not part of a document's text, so it is not read.`);
      const declared = zip.sizeOf(name) ?? 0;
      used += declared;
      if (declared > docxLimits.mammothPartBytes || used > docxLimits.mammothTotalBytes) throw new Error(TOO_LARGE_FOR_MAMMOTH);
      const bytes = await zip.read(name, docxLimits.mammothPartBytes);
      if (!encoding) return new Uint8Array(bytes);
      const text = new TextDecoder(encoding).decode(bytes);
      return /(^|\/)(styles|numbering|settings)\.xml$|\.rels$|Content_Types/.test(name) ? text : forMammoth(text, styles);
    },
  };
}

const coreParser = new XMLParser({ removeNSPrefix: true, parseTagValue: false, ignoreAttributes: true, processEntities: false });

/** Title, author and language from the document's properties, when it has them. */
async function coreProperties(zip: ZipReader): Promise<Extracted["meta"]> {
  if (!zip.has(CORE_PROPERTIES)) return {};
  try {
    const parsed = coreParser.parse((await zip.read(CORE_PROPERTIES, MAX_SMALL_PART)).toString("utf8")) as {
      coreProperties?: Record<string, unknown>;
    };
    const field = (name: string) => {
      const value = parsed.coreProperties?.[name];
      return typeof value === "string" ? tidyText(value).slice(0, 300) || undefined : undefined;
    };
    const meta: Extracted["meta"] = {};
    const title = field("title");
    const author = field("creator");
    const language = field("language")?.slice(0, 35);
    if (title) meta.title = title;
    if (author) meta.author = author;
    if (language) meta.language = language;
    return meta;
  } catch {
    // Properties are a nicety: a document without readable ones is still read.
    return {};
  }
}

const hrefOf = (element: Element) => String(element.properties?.href ?? "");
const isNoteLink = (element: Element) => element.tagName === "a" && /^#(footnote|endnote|comment)-/.test(hrefOf(element));

/**
 * What mammoth adds round the words that is not in the document: a note's number in the text
 * ("[1]", a link to the note) and the link back from the note ("↑"). The notes' own words stay.
 * Word puts every table cell's words in a paragraph of their own, which as text would put a
 * blank line between the cells of a row: a cell's paragraphs become lines of the cell, so a
 * row reads as one line, as it does on the page. A picture becomes its description.
 */
function tidyTree(node: Root | Element): void {
  node.children = node.children.filter(
    (child) =>
      !(
        child.type === "element" &&
        (isNoteLink(child) || (child.tagName === "sup" && child.children.every((inner) => inner.type === "element" && isNoteLink(inner))))
      ),
  ) as typeof node.children;
  // A picture is read as its description (mammoth's `alt`), set apart from the words beside it.
  node.children = node.children.map((child) => {
    if (child.type !== "element" || child.tagName !== "img") return child;
    const alt = String(child.properties?.alt ?? "").trim();
    return { type: "text", value: alt ? ` ${alt} ` : "" };
  }) as typeof node.children;
  for (const child of node.children) {
    if (child.type !== "element") continue;
    tidyTree(child);
    if (child.tagName === "td" || child.tagName === "th") {
      const lines: ElementContent[] = [];
      for (const part of child.children) {
        const inner = part.type === "element" && part.tagName === "p" ? part.children : [part];
        if (lines.length > 0 && inner.length > 0) lines.push({ type: "element", tagName: "br", properties: {}, children: [] });
        lines.push(...inner);
      }
      child.children = lines;
    }
  }
}

/** A picture becomes nothing: its bytes are never asked for. */
const noPictures = mammoth.images.imgElement(async () => ({ src: "" }));

const DAMAGED =
  "This Word document could not be read; it may be damaged. Open it in a word processor and save it again as a .docx, then choose “Read text again”.";
const NO_MAIN =
  "This file is not a Word document that Outpost can read: it has no main document part. It may be damaged, or saved in another format under a .docx name.";

/** mammoth's paragraphs given the heading levels Outpost's own reader gives them, so the two read a document alike. */
const HEADING_STYLE = (level: number) => `Outpost heading ${level}`;
const STYLE_MAP = [
  ...Array.from({ length: SECTION_LEVELS }, (_, index) => `p[style-name='${HEADING_STYLE(index + 1)}'] => h${index + 1}:fresh`),
  // mammoth writes nothing for a page or column break, which would join the words either side: a line break, as Outpost's own reader reads it.
  "br[type='page'] => br",
  "br[type='column'] => br",
  // mammoth's own rules for lists (its default style map, which is otherwise not used): items as lines.
  ...["unordered", "ordered"].flatMap((kind) =>
    Array.from({ length: 5 }, (_, depth) => {
      const outer = "ul|ol > li > ".repeat(depth);
      return `p:${kind}-list(${depth + 1}) => ${outer}${kind === "ordered" ? "ol" : "ul"} > li:fresh`;
    }),
  ),
];

interface MammothElement {
  type: string;
  styleId?: string | null;
  styleName?: string | null;
  children?: MammothElement[];
}

/**
 * Names each paragraph by the heading level its style gives (following the styles it is based
 * on and their outline levels, as `stylesOf` works it out), and no other way: a heading inside a
 * table cell or a text box is not one, as in Outpost's own reader.
 */
function namedForHeadings(styles: ReadonlyMap<string, DocxStyle>) {
  const visit = (element: MammothElement, inside: boolean): void => {
    if (element.type === "paragraph") {
      const level = inside ? null : headingLevel(styles, element.styleId);
      element.styleName = level !== null && level <= SECTION_LEVELS ? HEADING_STYLE(level) : "Outpost paragraph";
    }
    const deeper = inside || element.type === "table" || element.type === "paragraph";
    for (const child of element.children ?? []) visit(child, deeper);
  };
  return (document: MammothElement) => {
    visit(document, false);
    return document;
  };
}

async function withMammoth(zip: ZipReader, styles: ReadonlyMap<string, DocxStyle>): Promise<Extracted["sections"]> {
  const input = { file: mammothFile(zip, styles) } as unknown as Parameters<typeof mammoth.convertToHtml>[0];
  const options = {
    convertImage: noPictures,
    externalFileAccess: false,
    includeDefaultStyleMap: false,
    styleMap: STYLE_MAP,
    transformDocument: namedForHeadings(styles),
  } as unknown as Parameters<typeof mammoth.convertToHtml>[1];
  const html = (await mammoth.convertToHtml(input, options)).value;
  const tree = parseHtml(html).tree;
  tidyTree(tree);
  return htmlSections(tree).filter((section) => section.text || section.heading);
}

/** Streams one part into a reader, decoding as it goes. */
async function streamInto(zip: ZipReader, name: string, reader: DocxTextReader): Promise<void> {
  let decoder: TextDecoder | null = null;
  await zip.stream(name, docxLimits.totalBytes, (chunk) => {
    decoder ??= decoderFor(chunk);
    reader.write(decoder.decode(chunk, { stream: true }));
    // Once the words kept are full, the rest of the part is not read.
    return reader.full ? false : undefined;
  });
  if (decoder) reader.write((decoder as TextDecoder).decode());
  reader.end();
}

async function byOurselves(zip: ZipReader, main: string, styles: ReadonlyMap<string, DocxStyle>) {
  const body = new DocxTextReader(styles, docxLimits.mostChars);
  await streamInto(zip, main, body);
  const sections = [...body.sections];
  let full = body.full;
  const kept = sections.reduce((sum, section) => sum + section.text.length, 0);
  for (const notes of ["footnotes.xml", "endnotes.xml"].map((name) => `${folderOf(main)}${name}`)) {
    if (full || !zip.has(notes)) continue;
    const reader = new DocxTextReader(styles, Math.max(0, docxLimits.mostChars - kept));
    await streamInto(zip, notes, reader);
    sections.push(...reader.sections);
    full = reader.full;
  }
  return { sections, full };
}

export async function extractDocx(file: string, onProgress: (progress: ExtractProgress) => void): Promise<Extracted> {
  const zip = await openZip(file, docxLimits.totalBytes);
  try {
    onProgress({ current: 0, total: 1, message: "Reading the document" });
    let main: string;
    try {
      main = await mainPartOf(zip);
    } catch {
      throw new ExtractionError(DAMAGED);
    }
    if (!zip.has(main)) throw new ExtractionError(NO_MAIN);
    const styles = await stylesIn(zip, folderOf(main));
    const parts = mammothParts(zip, main);
    const small =
      parts.every((name) => (zip.sizeOf(name) ?? 0) <= docxLimits.mammothPartBytes) &&
      parts.reduce((sum, name) => sum + (zip.sizeOf(name) ?? 0), 0) <= docxLimits.mammothTotalBytes;
    const notes: string[] = [];
    let sections: Extracted["sections"] | null = null;
    if (small) {
      try {
        sections = await withMammoth(zip, styles);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/main document part/i.test(message)) throw new ExtractionError(NO_MAIN);
        // Anything else mammoth cannot do (a part larger than it said, UTF-16 text, tables nested deeper than it
        // goes): Outpost's own reader reads it instead, and says plainly if the file is damaged.
        sections = null;
      }
    }
    if (!sections) {
      const read = await byOurselves(zip, main, styles).catch((error: unknown) => {
        throw error instanceof ExtractionError ? error : new ExtractionError(DAMAGED);
      });
      sections = read.sections;
      const how = "It was read as text: headings are kept, tables are read a row to a line.";
      notes.push(
        read.full
          ? `This document is unusually large, so only the first part of it can be searched. ${how}`
          : small
            ? how
            : `This document is large, so it was read as text: headings are kept, tables are read a row to a line.`,
      );
    }
    const meta = await coreProperties(zip);
    onProgress({ current: 1, total: 1, message: "Reading the document" });
    return { sections, pageCount: null, meta, notes };
  } finally {
    zip.close();
  }
}
