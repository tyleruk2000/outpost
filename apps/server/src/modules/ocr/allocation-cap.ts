/**
 * A ceiling on any one block of memory asked for in the OCR worker's own JavaScript.
 *
 * PDF.js leaves out a picture whose dictionary says it is too large (`maxImageSize`), but
 * it decodes a JPEG at the size the JPEG's own frame header states, which a crafted file
 * makes far larger than its dictionary: a 900 by 300 picture whose JPEG says 50,000 by
 * 50,000 took the process past 4 GB. Its decoder is inside PDF.js, out of reach, so the
 * ceiling is put on what it allocates instead: every typed array and ArrayBuffer made by
 * length in this thread is checked, and one larger than any picture OCR reads could need
 * is refused with a sentence. The worker reads one document and ends, so nothing else
 * shares the ceiling; WebAssembly memory is not affected.
 *
 * Runs only inside the OCR worker thread.
 */
import { OcrError } from "./types.ts";

const CONSTRUCTORS = [
  "ArrayBuffer",
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
] as const;

export const PICTURE_TOO_LARGE =
  "A picture in this PDF is larger than OCR will read: its own header gives a size far beyond what the file says. It may have been made to use up memory.";

let installed = false;

/** Refuses, from now on in this thread, any typed array or ArrayBuffer of more than `maxBytes`. */
export function capAllocations(maxBytes: number): void {
  if (installed) return;
  installed = true;
  const scope = globalThis as unknown as Record<string, unknown>;
  for (const name of CONSTRUCTORS) {
    const original = scope[name] as (new (...args: unknown[]) => unknown) & { BYTES_PER_ELEMENT?: number };
    if (typeof original !== "function") continue;
    const perElement = original.BYTES_PER_ELEMENT ?? 1;
    scope[name] = new Proxy(original, {
      construct(target, args, newTarget) {
        const [first] = args;
        // Only a length is checked: a view over memory that exists already costs nothing new.
        if (typeof first === "number" && first * perElement > maxBytes) throw new OcrError(PICTURE_TOO_LARGE);
        return Reflect.construct(target, args, newTarget) as object;
      },
    });
  }
}
