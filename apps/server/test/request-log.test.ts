/**
 * What the log says of a request at the default level: enough to tell what was asked of
 * which part of Outpost, never what a person searched for, the place a map tile shows, or
 * the name of one of their files.
 */
import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";

let app: TestApp | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await app?.close();
  app = undefined;
});

/** What is written to standard output while `work` runs (the log goes there, a line at a time). */
async function logged(work: () => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const writeSync = fs.writeSync;
  const write = fs.write;
  vi.spyOn(fs, "writeSync").mockImplementation(((fd: number, data: unknown, ...rest: unknown[]) => {
    if (fd !== 1) return (writeSync as (...args: unknown[]) => number)(fd, data, ...rest);
    lines.push(String(data));
    return Buffer.byteLength(String(data));
  }) as typeof fs.writeSync);
  vi.spyOn(fs, "write").mockImplementation(((fd: number, data: unknown, ...rest: unknown[]) => {
    if (fd !== 1) return (write as (...args: unknown[]) => void)(fd, data, ...rest);
    lines.push(String(data));
    const done = rest.at(-1) as (error: null, written: number) => void;
    process.nextTick(() => done(null, Buffer.byteLength(String(data))));
  }) as typeof fs.write);
  await work();
  // The log is written a moment later.
  await new Promise((resolve) => setTimeout(resolve, 50));
  vi.restoreAllMocks();
  return lines.join("");
}

describe("the request log", () => {
  it("leaves out what was searched for, where a map tile is, and the names in a path", async () => {
    app = await createTestApp({ OUTPOST_LOG_LEVEL: "info" }, undefined, { voacapData: false });
    const text = await logged(async () => {
      await app!.api("GET", "/api/search?q=flimbertwist%20allergy");
      await app!.api("GET", "/api/maps/tiles/14/8190/5447.pbf");
      await app!.api("GET", "/api/backup/stored/zyxquorvate-backup.zip/download");
      await app!.api("GET", "/api/no-such-thing/glorbaxin?q=glorbaxin");
    });
    expect(text).toContain("incoming request");
    expect(text).toContain("/api/search");
    expect(text).toContain("/api/maps/tiles/:z/:x/:file");
    for (const word of ["flimbertwist", "8190", "5447", "zyxquorvate", "glorbaxin?", "q="]) expect(text, word).not.toContain(word);
  });
});
