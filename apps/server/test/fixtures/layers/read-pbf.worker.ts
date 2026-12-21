/** Reads an `.osm.pbf` in a thread of its own, so a test can give the read a heap of a known size. */
import crypto from "node:crypto";
import { parentPort, workerData } from "node:worker_threads";
import { readPbf } from "../../../src/core/geo/pbf.ts";

const { file, memoryBytes, workDir } = workerData as { file: string; memoryBytes?: number; workDir?: string };
const hash = crypto.createHash("sha256");
let objects = 0;
let skipped = 0;
let passes = 0;
await readPbf(file, {
  wanted: (tags) => tags.highway === "path" || tags.route === "hiking" || tags.amenity === "shelter",
  onObject: async (object) => {
    objects += 1;
    hash.update(`${JSON.stringify(object)}\n`);
  },
  onSkip: (reason) => {
    skipped += 1;
    hash.update(`skip ${reason}\n`);
  },
  progress: (_pass, of) => {
    passes = Math.max(passes, of);
  },
  ...(memoryBytes ? { memoryBytes } : {}),
  ...(workDir ? { workDir } : {}),
});
parentPort!.postMessage({ objects, skipped, passes, digest: hash.digest("hex") });
