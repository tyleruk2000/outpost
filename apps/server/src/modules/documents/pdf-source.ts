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
 * through that one handle (see `core/fs-safe.ts`).
 *
 * Runs only inside the extraction and OCR worker threads.
 */
import type { FileHandle } from "node:fs/promises";
import { getResolvedPDFJS } from "unpdf";
import { openRegularFile } from "../../core/fs-safe.ts";

/** How much is read at a time. PDF.js's own default; a page's objects are usually within one or two. */
export const PDF_RANGE_CHUNK = 64 * 1024;

export interface PdfSource {
  /** What to hand to `getDocumentProxy` as its options (with no data). */
  init: { range: unknown; length: number; rangeChunkSize: number; disableAutoFetch: true; disableStream: true };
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

    const readRange = async (fh: FileHandle, begin: number, end: number): Promise<Uint8Array> => {
      const length = Math.max(0, Math.min(end, size) - begin);
      const bytes = new Uint8Array(length);
      let at = 0;
      while (at < length) {
        const { bytesRead } = await fh.read(bytes, at, length - at, begin + at);
        // The file grew shorter while it was read: PDF.js is given what there is and reports a damaged file.
        if (bytesRead === 0) break;
        at += bytesRead;
      }
      read += at;
      return at === length ? bytes : bytes.subarray(0, at);
    };

    class FileRange extends PDFDataRangeTransport {
      override requestDataRange(begin: number, end: number): void {
        if (closed) return;
        readRange(handle, begin, end).then(
          (bytes) => {
            if (!closed) this.onDataRange(begin, bytes);
          },
          // A read that fails leaves PDF.js waiting for that piece; closing the document ends the wait.
          () => undefined,
        );
      }
    }

    const range = new FileRange(size, null);
    return {
      init: { range, length: size, rangeChunkSize: PDF_RANGE_CHUNK, disableAutoFetch: true, disableStream: true },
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
