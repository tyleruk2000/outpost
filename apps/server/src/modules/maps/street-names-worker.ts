/** A fresh reader per import: its large arrays and heap go away when it exits. */
import { fork } from "node:child_process";
import { workerUrl } from "../../core/paths.ts";
import type { readStreets, StreetReadResult, StreetRow } from "./street-names-read.ts";

export type StreetMessage = { rows: StreetRow[] } | { progress: [number, number, string] } | { result: StreetReadResult };

export async function readStreetsInWorker(filePath: string, options: Parameters<typeof readStreets>[1]): Promise<StreetReadResult> {
  options.signal?.throwIfAborted();
  const worker = fork(workerUrl(new URL("./street-names.worker.ts", import.meta.url), "street-names"), [], {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    // Do not inherit development watch mode or inspector ports. Node 26 reads TypeScript directly.
    execArgv: [],
  });
  let failure = "";
  worker.stderr?.on("data", (chunk: Buffer) => {
    failure = (failure + chunk.toString()).slice(-4000);
  });
  const exited = new Promise<void>((resolve) => worker.once("close", () => resolve()));
  try {
    return await new Promise<StreetReadResult>((resolve, reject) => {
      let result: StreetReadResult | undefined;
      const abort = () => reject(options.signal?.reason);
      options.signal?.addEventListener("abort", abort, { once: true });
      worker.once("close", (code) => {
        options.signal?.removeEventListener("abort", abort);
        if (code === 0 && result) resolve(result);
        else reject(new Error(failure || "The street names reader stopped before finishing."));
      });
      worker.once("error", reject);
      worker.on("message", (message: StreetMessage) => {
        if ("result" in message) result = message.result;
        else if ("progress" in message) {
          try {
            options.progress?.(...message.progress);
          } catch (error) {
            reject(error);
          }
        } else if ("rows" in message) {
          // Acknowledge only once written, so at most one batch is waiting in the server.
          Promise.resolve()
            .then(() => options.onStreets(message.rows))
            .then(() => {
              if (worker.connected)
                worker.send("next", (error) => {
                  if (error) reject(error);
                });
            }, reject);
        }
      });
      worker.send({ filePath, batch: options.batch });
      if (options.signal?.aborted) abort();
    });
  } finally {
    if (worker.exitCode === null && worker.signalCode === null) worker.kill();
    await exited;
  }
}
