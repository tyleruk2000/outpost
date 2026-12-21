/**
 * The memory the extraction and OCR workers may hold of their PDFs between them (see
 * `pdfReading` in extract-types.ts). One budget per server, shared by both jobs.
 */
import { formatBytes } from "@outpost/shared";
import { MEMORY_WAIT_PREFIX } from "../../core/jobs.ts";
import { ByteBudget } from "../../core/memory.ts";
import { pdfReading } from "./extract-types.ts";

export interface PdfBudget {
  /**
   * Holds room for a PDF of `bytes` until the function it resolves to is called, waiting
   * for room first if need be, with `say` told why. Rejects when `signal` stops the job.
   */
  hold(bytes: number, signal: AbortSignal, say: (progress: { message: string; stage: string }) => void): Promise<() => void>;
}

export function createPdfBudget(capacity = pdfReading.bytesAtOnce): PdfBudget {
  const budget = new ByteBudget(capacity);
  return {
    hold(bytes, signal, say) {
      return budget.acquire(bytes, signal, () => {
        const words = `${MEMORY_WAIT_PREFIX}other PDFs are being read. This one (${formatBytes(bytes)}) starts when there is room for it within the ${formatBytes(budget.capacity)} they share.`;
        // A step in its history as well, so that a slow read can be seen to have waited.
        say({ message: words, stage: words });
      });
    },
  };
}
