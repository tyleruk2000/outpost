/** Reads in a disposable process; database writes stay on the server's connection. */
import { readStreets } from "./street-names-read.ts";
import type { StreetMessage } from "./street-names-worker.ts";

const send = (message: StreetMessage) => process.send!(message);
process.once("message", async (input: { filePath: string; batch?: number }) => {
  try {
    const result = await readStreets(input.filePath, {
      ...(input.batch ? { batch: input.batch } : {}),
      progress: (...progress) => send({ progress }),
      onStreets: (rows) =>
        new Promise<void>((resolve) => {
          process.once("message", () => resolve());
          send({ rows });
        }),
    });
    send({ result });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    process.disconnect?.();
  }
});
