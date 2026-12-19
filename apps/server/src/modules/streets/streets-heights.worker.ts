/** Makes a build's heights in a process of its own, at the lowest priority (heights-host.ts). */
import os from "node:os";
import { convertHeights, type HeightsRequest, type HeightsResult } from "./heights-convert.ts";

export type HeightsMessage = { progress: [done: number, total: number] } | { result: HeightsResult };

const send = (message: HeightsMessage) => process.send!(message);
process.once("message", async (request: HeightsRequest) => {
  try {
    // The lowest processor priority, as the build itself runs at: where it is not allowed, at the usual one.
    try {
      os.setPriority(os.constants.priority.PRIORITY_LOW);
    } catch {
      // Not allowed here.
    }
    const result = await convertHeights(request, (done, total) => send({ progress: [done, total] }));
    send({ result });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    process.disconnect?.();
  }
});
