/**
 * A PDF opened for PDF.js by reading the file in pieces, as it asks for them, instead of
 * reading the whole of it into memory first.
 *
 * PDF.js can work from a "range transport": it asks for the bytes from one place to
 * another, and is handed them when they have been read. With automatic fetching turned
 * off it asks only for what it needs: the cross-reference table at the end, then the
 * objects of each page as that page is read. Reading the text of a scanned book asks
 * for the page descriptions and their text, not for the pictures, so most of a 500 MB
 * scan is never read at all. What PDF.js has been given it keeps until the document is
 * closed (in a buffer the size of the file whose untouched parts take no memory), so a
 * file read from end to end can still come to its whole size: `PdfBudget` bounds that.
 *
 * The file is opened by its own name, not through a link, and every piece is read
 * through that one handle (see `fs-safe.ts`).
 *
 * Runs only inside the extraction and OCR worker threads. It is here, not with either of
 * them, because both use it: in `documents` it made that module and `ocr` import each other.
 */
import type { FileHandle } from "node:fs/promises";
import { getResolvedPDFJS } from "unpdf";
import { openRegularFile } from "./fs-safe.ts";

/** How much is read at a time. PDF.js's own default; a page's objects are usually within one or two. */
export const PDF_RANGE_CHUNK = 64 * 1024;

/** How a piece of the file is read. The seam the tests stand in for, to cut a file short or fail a read. */
export const pdfFileReads = {
  read: (handle: FileHandle, buffer: Uint8Array, offset: number, length: number, position: number) =>
    handle.read(buffer, offset, length, position),
};

/**
 * A piece of the file could not be had: it ended before its size said (`short`: cut short
 * or damaged), or the drive would not give it (`error`). PDF.js itself would only wait for
 * the piece for ever, so this is what ends the reading.
 */
export class PdfReadFailure extends Error {
  readonly kind: "short" | "error";
  constructor(kind: "short" | "error", cause?: unknown) {
    super(kind === "short" ? "The file ended before its size said it would." : "A part of the file could not be read.", { cause });
    this.name = "PdfReadFailure";
    this.kind = kind;
  }
}

export interface PdfSource {
  /** What to hand to `getDocumentProxy` as its options (with no data). */
  init: { range: unknown; length: number; rangeChunkSize: number; disableAutoFetch: true; disableStream: true };
  /**
   * `work`, or the failure of a piece read for it, whichever comes first: every call into
   * PDF.js that may read goes through this, so that a piece that never comes ends it at once.
   */
  guard<T>(work: Promise<T>): Promise<T>;
  /** The failure, once a piece could not be read. */
  failed(): PdfReadFailure | null;
  /** Bytes read from the file so far, for the tests. */
  bytesRead(): number;
  size: number;
  close(): Promise<void>;
}

export async function openPdfSource(file: string): Promise<PdfSource> {
  const { handle, stat } = await openRegularFile(file);
  try {
    const { PDFDataRangeTransport } = await getResolvedPDFJS();
    let read = 0;
    let closed = false;
    const size = stat.size;
    let failure: PdfReadFailure | null = null;
    let fail!: (error: PdfReadFailure) => void;
    const failing = new Promise<never>((_, reject) => {
      fail = (error) => {
        if (failure) return;
        failure = error;
        reject(error);
      };
    });
    // Nothing may be waiting on it when it fails: that is not an unhandled rejection.
    failing.catch(() => undefined);

    const readRange = async (begin: number, end: number): Promise<Uint8Array> => {
      const length = Math.max(0, Math.min(end, size) - begin);
      const bytes = new Uint8Array(length);
      let at = 0;
      while (at < length) {
        const { bytesRead } = await pdfFileReads.read(handle, bytes, at, length - at, begin + at);
        // The file is shorter than it was when it was opened: handed a short piece, PDF.js would wait for ever.
        if (bytesRead === 0) throw new PdfReadFailure("short");
        at += bytesRead;
      }
      read += at;
      return bytes;
    };

    class FileRange extends PDFDataRangeTransport {
      override requestDataRange(begin: number, end: number): void {
        if (closed || failure) return;
        readRange(begin, end).then(
          (bytes) => {
            if (!closed && !failure) this.onDataRange(begin, bytes);
          },
          (error: unknown) => fail(error instanceof PdfReadFailure ? error : new PdfReadFailure("error", error)),
        );
      }
    }

    const range = new FileRange(size, null);
    return {
      init: { range, length: size, rangeChunkSize: PDF_RANGE_CHUNK, disableAutoFetch: true, disableStream: true },
      guard: (work) => Promise.race([work, failing]),
      failed: () => failure,
      bytesRead: () => read,
      size,
      async close() {
        if (closed) return;
        closed = true;
        await handle.close().catch(() => undefined);
      },
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}
