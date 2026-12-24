/**
 * What a file system says of itself (`statfs`): its free space, its size and its kind.
 * Every free-space check in the server reads it through here.
 *
 * On a real machine these are `fs.promises.statfs` and `fs.statfsSync`, unchanged. The
 * tests' server (`createTestApp`, test/helpers.ts) puts a stand-in for the free space in
 * their place, so that a test does not pass or fail by how full the disk it runs on is:
 * the file system's other figures (its size, its kind) are still the real ones, and the
 * free space is the figure the test states. The stand-in is one for the process, as the
 * checks that read it have no server to ask (portable/fetch.ts, for one); with two test
 * servers open, the one opened last is heard until it closes.
 */
import fs from "node:fs";

/** The free bytes to report for a folder, or undefined for the real figure. */
export type FreeSpaceStandIn = (dir: string) => number | undefined;

const standIns: FreeSpaceStandIn[] = [];

function withStandIn(dir: string, real: fs.StatsFs): fs.StatsFs {
  const free = standIns.at(-1)?.(dir);
  if (free === undefined) return real;
  const blocks = Math.floor(free / real.bsize);
  return { ...real, bavail: blocks, bfree: blocks, blocks: Math.max(real.blocks, blocks) };
}

export async function statfs(dir: string): Promise<fs.StatsFs> {
  return withStandIn(dir, await fs.promises.statfs(dir));
}

export function statfsSync(dir: string): fs.StatsFs {
  return withStandIn(dir, fs.statfsSync(dir));
}

/** For tests only: reports the stand-in's free space instead of the disk's. Returns what puts the real figures back. */
export function standInForFreeSpace(next: FreeSpaceStandIn): () => void {
  standIns.push(next);
  return () => {
    const at = standIns.lastIndexOf(next);
    if (at !== -1) standIns.splice(at, 1);
  };
}
