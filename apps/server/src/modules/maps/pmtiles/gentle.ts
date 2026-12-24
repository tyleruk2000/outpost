/**
 * Long work on the server's thread in slices: planning a country's extract sorts and walks millions of entries, and
 * done in one go that held the thread for seconds on a Raspberry Pi (2.5 s for 20 million entries on a fast Mac),
 * with no request answered meanwhile.
 */
import { yieldToEventLoop } from "../../../core/event-loop.ts";

/** How long a slice of work runs before the event loop has its turn, in milliseconds. */
const SLICE_MS = 8;

/** Says when a slice has run its time; `pause()` then gives way to the event loop and starts the next. */
export function slices(signal?: AbortSignal): { due: () => boolean; pause: () => Promise<void> } {
  let started = performance.now();
  return {
    due: () => performance.now() - started >= SLICE_MS,
    pause: async () => {
      await yieldToEventLoop();
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException("Stopped.", "AbortError");
      started = performance.now();
    },
  };
}

/** Elements sorted at once before the runs are merged; small enough to take a few milliseconds on a Pi. */
const RUN = 4096;

/**
 * Sorts `order` in place by `compare`, as `Uint32Array.prototype.sort` would, giving way to the event loop every few
 * milliseconds: runs of a few thousand are sorted at once, then merged pairwise. Holds one more array of the same size
 * while it works. `compare` must order every pair (a tie broken by the values themselves keeps it deterministic).
 */
export async function sortGently(order: Uint32Array, compare: (a: number, b: number) => number, signal?: AbortSignal): Promise<void> {
  const count = order.length;
  const time = slices(signal);
  for (let from = 0; from < count; from += RUN) {
    order.subarray(from, Math.min(count, from + RUN)).sort(compare);
    if (time.due()) await time.pause();
  }
  if (count <= RUN) return;
  let source: Uint32Array = order;
  let target: Uint32Array = new Uint32Array(count);
  for (let width = RUN; width < count; width *= 2) {
    for (let left = 0; left < count; left += 2 * width) {
      const middle = Math.min(count, left + width);
      const right = Math.min(count, left + 2 * width);
      let i = left;
      let j = middle;
      let k = left;
      while (i < middle && j < right) {
        target[k] = compare(source[i]!, source[j]!) <= 0 ? source[i++]! : source[j++]!;
        k += 1;
        if ((k & 0x3fff) === 0 && time.due()) await time.pause();
      }
      if (i < middle) target.set(source.subarray(i, middle), k);
      else if (j < right) target.set(source.subarray(j, right), k);
    }
    [source, target] = [target, source];
  }
  if (source !== order) order.set(source);
}
