/**
 * Text from a Word document (.docx), read with mammoth.
 *
 * mammoth turns the document into simple HTML (headings, paragraphs, lists, tables),
 * which is then read like any other HTML page (`htmlSections`): one section per heading.
 * Pictures are left out; only words are searched.
 *
 * A .docx is a zip archive, and mammoth on its own would unzip the whole of it in
 * memory, trusting the sizes the archive declares. So it is never given the file.
 * It is given the archive through Outpost's own zip reader (`zip.ts`), which counts the
 * entries, reads only the parts asked for, and stops any part, and all of them together,
 * at the limits below by the bytes that actually come out, whatever the archive claims.
 * Only XML parts can be read at all, so a picture is never unpacked.
 */

import { XMLParser } from "fast-xml-parser";
import type { Element, ElementContent, Root } from "hast";
import mammoth from "mammoth";
import { htmlSections, parseHtml } from "./extract-text.ts";
import { type Extracted, ExtractionError, type ExtractProgress, tidyText } from "./extract-types.ts";
import { openZip, type ZipReader } from "./zip.ts";

/**
 * How much of a Word document is read. Its text and formatting are XML, which mammoth
 * holds as a tree several times its size; a book-length document is a few megabytes.
 * Tests lower these; nothing else changes them.
 */
export const docxLimits = {
  /** The most one part (the document, its styles, its notes) may unpack to. */
  partBytes: 32 * 1024 * 1024,
  /** The most all the parts read may unpack to together. */
  totalBytes: 64 * 1024 * 1024,
};

/** Extracted text kept from one document, as for an EPUB book. */
const MAX_DOCUMENT_CHARS = 64 * 1024 * 1024;
const CORE_PROPERTIES = "docProps/core.xml";
const MAX_CORE_BYTES = 1024 * 1024;

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;
const isXmlPart = (name: string) => /\.(xml|rels)$/i.test(name);

/**
 * The archive as mammoth reads it when given `{ file }`: `exists` and `read`, which is
 * what its own zip opener returns (mammoth 1.13, lib/unzip.js). Not in its published
 * types; the version is pinned, and the tests read documents through it.
 */
function mammothFile(zip: ZipReader) {
  return {
    exists: (name: string) => zip.has(name) && isXmlPart(name),
    async read(name: string, encoding?: string): Promise<string | Uint8Array> {
      if (!isXmlPart(name)) throw new ExtractionError(`"${name}" is not part of a document's text, so it is not read.`);
      let bytes: Buffer;
      try {
        bytes = await zip.read(name, docxLimits.partBytes);
      } catch (error) {
        if (error instanceof ExtractionError && /too large to read/.test(error.message)) {
          throw new ExtractionError(
            `${error.message} Outpost reads Word documents of up to ${megabytes(docxLimits.partBytes)} of text and formatting.`,
          );
        }
        throw error;
      }
      return encoding ? new TextDecoder(encoding).decode(bytes) : new Uint8Array(bytes);
    },
  };
}

const coreParser = new XMLParser({ removeNSPrefix: true, parseTagValue: false, ignoreAttributes: true, processEntities: false });

/** Title, author and language from the document's properties, when it has them. */
async function coreProperties(zip: ZipReader): Promise<Extracted["meta"]> {
  if (!zip.has(CORE_PROPERTIES)) return {};
  try {
    const parsed = coreParser.parse((await zip.read(CORE_PROPERTIES, MAX_CORE_BYTES)).toString("utf8")) as {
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

/**
 * Word puts every table cell's words in a paragraph of their own, which as text would put
 * a blank line between the cells of a row. A cell's paragraphs become lines of the cell,
 * so a row reads as one line, as it does on the page.
 */
function flattenCells(node: Root | Element): void {
  for (const child of node.children) {
    if (child.type !== "element") continue;
    if (child.tagName === "td" || child.tagName === "th") {
      const lines: ElementContent[] = [];
      for (const part of child.children) {
        const inner = part.type === "element" && part.tagName === "p" ? part.children : [part];
        if (lines.length > 0 && inner.length > 0) lines.push({ type: "element", tagName: "br", properties: {}, children: [] });
        lines.push(...inner);
      }
      child.children = lines;
    } else {
      flattenCells(child);
    }
  }
}

/** A picture becomes nothing: its bytes are never asked for. */
const noPictures = mammoth.images.imgElement(async () => ({ src: "" }));

export async function extractDocx(file: string, onProgress: (progress: ExtractProgress) => void): Promise<Extracted> {
  const zip = await openZip(file, docxLimits.totalBytes);
  try {
    onProgress({ current: 0, total: 1, message: "Reading the document" });
    let html: string;
    try {
      const input = { file: mammothFile(zip) } as unknown as Parameters<typeof mammoth.convertToHtml>[0];
      html = (await mammoth.convertToHtml(input, { convertImage: noPictures, externalFileAccess: false })).value;
    } catch (error) {
      if (error instanceof ExtractionError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      if (/main document part/i.test(message)) {
        throw new ExtractionError(
          "This file is not a Word document that Outpost can read: it has no main document part. It may be damaged, or saved in another format under a .docx name.",
        );
      }
      throw new ExtractionError(
        "This Word document could not be read; it may be damaged. Open it in a word processor and save it again as a .docx, then choose “Read text again”.",
      );
    }
    const meta = await coreProperties(zip);
    const notes: string[] = [];
    if (html.length > MAX_DOCUMENT_CHARS) {
      html = html.slice(0, MAX_DOCUMENT_CHARS);
      notes.push("This document is unusually large, so only the first part of it can be searched.");
    }
    const tree = parseHtml(html).tree;
    flattenCells(tree);
    const sections = htmlSections(tree).filter((section) => section.text || section.heading);
    onProgress({ current: 1, total: 1, message: "Reading the document" });
    return { sections, pageCount: null, meta, notes };
  } finally {
    zip.close();
  }
}
