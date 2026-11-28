/**
 * The worker that traces the ground in sight for a range's files (seen-ground.ts). Broken ground takes it a second
 * or more on a phone, which on the page would freeze the map; here the page stays as it was and can stop it. It is
 * built and served with the rest of the app, reads nothing and asks nothing of the network.
 */
import type { SightRange } from "@outpost/shared";
import { type SeenGround, seenGround } from "./seen-ground";

export type RangeFilesWorkerResponse = { ground: SeenGround } | { error: string };

self.onmessage = (event: MessageEvent<SightRange>) => {
  let answer: RangeFilesWorkerResponse;
  try {
    answer = { ground: seenGround(event.data) };
  } catch (error) {
    answer = { error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(answer);
};
