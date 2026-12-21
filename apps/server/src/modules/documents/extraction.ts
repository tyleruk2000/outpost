/**
 * Reading a document's own text: the job that does it, and what is recorded of what was read.
 *
 * The original is only ever read. What is read from it (the text, counts, and metadata for
 * fields nobody has filled in) lives in the data directory and can be rebuilt at any time.
 */
import type fs from "node:fs";
import { eq } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { AppError, messageOf } from "../../core/errors.ts";
import { openRegularFile } from "../../core/fs-safe.ts";
import { defaultTitle, formatForExt } from "../../core/ingest/file-types.ts";
import { PermanentJobError } from "../../core/jobs.ts";
import { documents } from "../../db/schema.ts";
import { MAX_TITLE_LENGTH } from "./adding.ts";
import { readAudioFacts } from "./audio-tags.ts";
import { ExtractionFailure, runExtraction } from "./extract-host.ts";
import { type Extracted, type ExtractedSection, type ExtractKind, withHeading } from "./extract-types.ts";
import type { ExtractedStore } from "./extracted-store.ts";
import type { DocumentOcr } from "./ocr.ts";
import type { PdfBudget } from "./pdf-budget.ts";

type DocumentRow = typeof documents.$inferSelect;

export const EXTRACT_JOB = "document.extract";
/** A whole PDF is held in memory while it is read, so very large ones are not attempted. */
const MAX_PDF_BYTES = 512_000_000;

const IMAGE_DETAIL = "An image has no text of its own to search. It is stored and shown, and it can still be found by its title and tags.";
const AUDIO_DETAIL =
  "A recording's words are not transcribed, so they cannot be searched. It is found by its title, its author and its tags.";
const NO_TEXT_DETAIL: Record<ExtractKind, string> = {
  pdf: "This PDF has no text of its own. Its pages appear to be scans (pictures of text). The file is stored and can be opened, and it can still be found by its title and tags.",
  epub: "No readable text was found in this book. It may be copy-protected (DRM) or made only of images. It can still be found by its title and tags.",
  docx: "No text was found in this Word document. It may hold only pictures. It can still be found by its title and tags.",
  markdown: "This file has no text to search.",
  html: "This page has no text to search.",
  text: "This file has no text to search.",
};

export function createDocumentExtraction(
  ctx: AppContext,
  deps: {
    findRow: (id: string) => DocumentRow | undefined;
    changed: (id: string) => void;
    index: (row: DocumentRow, sections: ExtractedSection[]) => void;
    extracted: ExtractedStore;
    exclusive: <T>(id: string, task: () => Promise<T>) => Promise<T>;
    ocr: DocumentOcr;
    pdfBudget: PdfBudget;
  },
) {
  const { db } = ctx;
  const { storage, settings } = ctx.services;
  const { findRow, changed, index, extracted, exclusive, ocr, pdfBudget } = deps;

  function setExtraction(id: string, extraction: DocumentRow["extraction"], extractionDetail: string | null): void {
    const result = db.update(documents).set({ extraction, extractionDetail, updatedAt: Date.now() }).where(eq(documents.id, id)).run();
    if (result.changes > 0) changed(id);
  }

  /**
   * Records what was read: the text itself, counts, and metadata for fields left empty.
   * Text that OCR read earlier from pages with no text of their own is kept: reading the
   * file again cannot improve on it, and OCR is slow to repeat.
   */
  function storeExtraction(
    id: string,
    kind: ExtractKind | "image" | "audio",
    result: Extracted,
  ): Promise<DocumentRow["extraction"] | "removed"> {
    return exclusive(id, async () => {
      const row = findRow(id);
      if (!row) return "removed";

      const before = await extracted.readAll(id);
      const ownPages = new Set(result.sections.map((section) => section.page ?? 0));
      const pageless = result.sections.some((section) => section.page === undefined);
      const stillScanned = (page: number) => !ownPages.has(page) && !(page === 0 && pageless);
      // Kept, under the heading the file now gives its page (its bookmarks may have changed).
      const pageHeadings = result.pageHeadings ?? {};
      const fromOcr = before.sections
        .filter((section) => section.ocr && stillScanned(section.page ?? 0))
        .map((section) => withHeading(section, section.page === undefined ? undefined : pageHeadings[section.page]));
      const ocrPages = before.ocrPages.filter(stillScanned);
      const sections = [...result.sections, ...fromOcr].sort((a, b) => (a.page ?? 0) - (b.page ?? 0));

      const textChars = sections.reduce((total, section) => total + section.text.length, 0);
      const extraction = textChars > 0 ? "done" : "unsupported";
      const reason = kind === "image" ? IMAGE_DETAIL : kind === "audio" ? AUDIO_DETAIL : NO_TEXT_DETAIL[kind];
      const detail = (textChars > 0 ? result.notes : [reason, ...result.notes]).join(" ") || null;
      // What OCR could try: the PDF pages that gave no text, or the one picture of an image.
      const scanPages = kind === "pdf" ? (result.pagesWithoutText ?? 0) : kind === "image" && ocr.kindOf(row) ? 1 : 0;

      await extracted.write(id, sections, ocrPages, pageHeadings);
      const patch: Partial<DocumentRow> = {
        extraction,
        extractionDetail: detail,
        textChars,
        pageCount: result.pageCount,
        scanPages,
        ocrPages: ocrPages.length > 0 ? ocrPages.length : null,
        updatedAt: Date.now(),
      };
      // Metadata from inside the file only fills what nobody has filled in. A title still
      // equal to the file name counts as not filled in.
      if (result.meta.title && row.title === defaultTitle(row.originalName)) patch.title = result.meta.title.slice(0, MAX_TITLE_LENGTH);
      if (result.meta.author && !row.author) patch.author = result.meta.author.slice(0, MAX_TITLE_LENGTH);
      if (result.meta.language && !row.language) patch.language = result.meta.language;
      db.update(documents).set(patch).where(eq(documents.id, id)).run();

      const fresh = findRow(id);
      if (!fresh) {
        // Deleted while its text was being written.
        await extracted.remove(id);
        return "removed";
      }
      index(fresh, sections);
      changed(id);
      return extraction;
    });
  }

  /** After a document's own text has been read: OCR for what is left, if the setting asks for it. */
  async function afterExtraction(id: string): Promise<void> {
    const row = findRow(id);
    if (row) await ocr.startIfAutomatic(row);
  }

  ctx.jobs.register<{ documentId: string }>(EXTRACT_JOB, {
    queue: "index",
    access: "anyone",
    // Heavy (it waits for memory, core/memory.ts) only for what can be large to read: a note is searchable at once.
    heavy: ({ documentId }) => {
      const row = findRow(documentId);
      const type = row ? formatForExt(row.ext)?.type : undefined;
      return type === "pdf" || type === "epub" || type === "docx";
    },
    async run({ payload, signal, progress }) {
      const id = payload.documentId;
      const row = findRow(id);
      if (!row) return { skipped: "The document was removed before its text was read." };
      const format = formatForExt(row.ext);
      const empty: Extracted = { sections: [], pageCount: null, meta: {}, notes: [] };

      if (!format || format.type === "image") {
        const extraction = await storeExtraction(id, "image", empty);
        await afterExtraction(id);
        return { extraction };
      }
      if (format.type === "pdf" && row.sizeBytes > MAX_PDF_BYTES) {
        const megabytes = Math.round(MAX_PDF_BYTES / 1_000_000);
        setExtraction(
          id,
          "unsupported",
          `This PDF is larger than ${megabytes} MB, which is more than Outpost can read text from in this version. It is stored and can be opened, and it can still be found by its title and tags.`,
        );
        return { extraction: "unsupported" };
      }

      // Nothing is removed when the original cannot be reached: text read earlier stays
      // searchable, and the file is assumed to be coming back with its drive.
      let file: string;
      try {
        // On a share, with the folders above it looked at: one swapped for a link that leads out is not read through.
        file = await storage.resolveForReading(row.locationId, row.relPath);
      } catch (error) {
        // Reconnecting cannot help a location that is, or holds, the data folder: its own words say what will.
        const unused = storage.unavailableMessage(storage.get(row.locationId), "");
        const detail =
          unused || `${messageOf(error)} The text of this document will be read when you choose "Read text again" after reconnecting.`;
        setExtraction(id, "failed", detail);
        throw new PermanentJobError(detail, "storage_unavailable");
      }
      // A link or a pipe put at its name is refused here and again by every read below, each opened without following links.
      const opened = await openRegularFile(file).catch((error: unknown) => error);
      let size = row.sizeBytes;
      if (!(opened instanceof Error)) {
        const { handle, stat } = opened as { handle: fs.promises.FileHandle; stat: fs.Stats };
        size = stat.size;
        await handle.close();
      } else if (opened instanceof AppError) {
        const detail = `${opened.message} It is at "${storage.get(row.locationId).name}" (${row.relPath}); put the file itself back there and choose "Read text again".`;
        setExtraction(id, "failed", detail);
        throw new PermanentJobError(detail, "conflict");
      } else {
        const detail = `The file is missing from "${storage.get(row.locationId).name}" (${row.relPath}). If it was moved or deleted outside Outpost, put it back and choose "Read text again".`;
        setExtraction(id, "failed", detail);
        throw new PermanentJobError(detail, "not_found");
      }

      setExtraction(id, "running", null);
      if (format.type === "audio") {
        // Only the tags are read: the title and author fill what nobody has filled in.
        const facts = await readAudioFacts(file, row.ext);
        const extraction = await storeExtraction(id, "audio", {
          ...empty,
          meta: { title: facts.title, author: facts.artist ?? facts.albumArtist },
        });
        return { extraction };
      }
      let result: Extracted;
      let release: (() => void) | undefined;
      try {
        // A PDF's worker may come to hold the whole file: room is made for it among the others first.
        if (format.type === "pdf") release = await pdfBudget.hold(size, signal, progress);
        result = await runExtraction(
          { filePath: file, kind: format.type, maxPdfPages: settings.get("indexing.maxPdfPages") },
          { signal, onProgress: progress },
        );
      } catch (error) {
        if (signal.aborted) {
          // Paused or shutting down: it will run again. Cancelled: say so.
          if (signal.reason === "cancelled")
            setExtraction(id, "failed", 'Reading the text was cancelled. Choose "Read text again" to try again.');
          else setExtraction(id, "pending", null);
          throw error;
        }
        if (!findRow(id)) return { skipped: "The document was removed while its text was being read." };
        const detail = error instanceof ExtractionFailure ? error.message : `This file could not be read: ${messageOf(error)}`;
        setExtraction(id, "failed", detail);
        throw new PermanentJobError(detail, "extraction");
      } finally {
        release?.();
      }
      const extraction = await storeExtraction(id, format.type, result);
      await afterExtraction(id);
      return { extraction, sections: result.sections.length, pageCount: result.pageCount };
    },
  });
}
