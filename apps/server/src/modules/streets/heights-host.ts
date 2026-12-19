/**
 * Starts the making of a build's heights in a process of its own and follows it: the lowest processor priority
 * (`nice` 19) and, where `ionice` is there and allowed, the disk only when nothing else wants it, as the build's own
 * steps run. Stopped with the task's signal; what it had written is the caller's to remove.
 */
import { execFile, fork } from "node:child_process";
import { workerUrl } from "../../core/paths.ts";
import type { HeightsRequest, HeightsResult } from "./heights-convert.ts";
import type { HeightsMessage } from "./streets-heights.worker.ts";

export type MakeHeights = (
  request: HeightsRequest,
  options: { signal?: AbortSignal; progress?: (done: number, total: number) => void },
) => Promise<HeightsResult>;

export const makeHeightsInWorker: MakeHeights = async (request, options) => {
  options.signal?.throwIfAborted();
  const worker = fork(workerUrl(new URL("./streets-heights.worker.ts", import.meta.url), "streets-heights"), [], {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    // Do not inherit development watch mode or inspector ports. Node 26 reads TypeScript directly.
    execArgv: [],
  });
  if (worker.pid && process.platform === "linux") {
    // Best effort: a system without ionice, or a container that refuses it, makes the heights without it.
    execFile("ionice", ["-c", "3", "-p", String(worker.pid)], () => {});
  }
  let failure = "";
  worker.stderr?.on("data", (chunk: Buffer) => {
    failure = (failure + chunk.toString()).slice(-4000);
  });
  const exited = new Promise<void>((resolve) => worker.once("close", () => resolve()));
  try {
    return await new Promise<HeightsResult>((resolve, reject) => {
      let result: HeightsResult | undefined;
      const abort = () => reject(options.signal?.reason ?? new DOMException("Stopped.", "AbortError"));
      options.signal?.addEventListener("abort", abort, { once: true });
      worker.once("close", (code) => {
        options.signal?.removeEventListener("abort", abort);
        if (code === 0 && result) resolve(result);
        else reject(new Error(failure.trim() || "The making of the heights stopped before finishing."));
      });
      worker.once("error", reject);
      worker.on("message", (message: HeightsMessage) => {
        if ("result" in message) result = message.result;
        else if ("progress" in message) options.progress?.(...message.progress);
      });
      worker.send(request);
      if (options.signal?.aborted) abort();
    });
  } finally {
    if (worker.exitCode === null && worker.signalCode === null) worker.kill();
    await exited;
  }
};
