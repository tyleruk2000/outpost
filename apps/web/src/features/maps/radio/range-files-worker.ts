/**
 * The page's side of the range's files: made only when a download is pressed, the ground in sight traced in a worker
 * of its own (range-files.worker.ts) that is ended when it answers or when the person cancels. Where a browser has
 * no workers (and in the unit tests), it is traced here, after the press has been drawn.
 */

import { type RangeFileInput, type RangeFiles, rangeFiles } from "./range-files";
import type { RangeFilesWorkerResponse } from "./range-files.worker";
import type { SeenGround } from "./seen-ground";

/** A GPX with more track points than this is said to be one some GPS units will cut. */
export const GPS_TRACK_POINTS_WARNING = 10_000;

function stopped(): Error {
  const error = new Error("Making the file was stopped.");
  error.name = "AbortError";
  return error;
}

function traceInWorker(input: RangeFileInput, signal: AbortSignal): Promise<SeenGround> {
  return new Promise((resolve, reject) => {
    // Built by Vite into a file of its own under /assets, on Outpost's origin.
    const worker = new Worker(new URL("./range-files.worker.ts", import.meta.url), { type: "module", name: "outpost-range-files" });
    const end = () => {
      worker.terminate();
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      end();
      reject(stopped());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    worker.onmessage = (event: MessageEvent<RangeFilesWorkerResponse>) => {
      end();
      if ("ground" in event.data) resolve(event.data.ground);
      else reject(new Error(event.data.error));
    };
    worker.onerror = () => {
      end();
      reject(new Error("The file could not be made: the part of Outpost that traces the ground did not start."));
    };
    worker.postMessage(input.range);
  });
}

/** The range's files, made off the page where it can be; rejects with an AbortError when `signal` is aborted. */
export async function prepareRangeFiles(input: RangeFileInput, signal: AbortSignal): Promise<RangeFiles | null> {
  if (signal.aborted) throw stopped();
  if (typeof Worker === "undefined") {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (signal.aborted) throw stopped();
    return rangeFiles(input);
  }
  const ground = await traceInWorker(input, signal);
  if (signal.aborted) throw stopped();
  return rangeFiles(input, ground);
}
