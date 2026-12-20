/**
 * What the log says of a request at the default level: enough to tell what was asked of
 * which part of Outpost, never what a person searched for, the place a map tile shows, or
 * the name of one of their files.
 */
import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { quietRequest } from "../src/app.ts";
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

  it("writes two lines for a request as before: what was asked when it arrives, the answer and the time it took when it is answered", async () => {
    app = await createTestApp({ OUTPOST_LOG_LEVEL: "info" }, undefined, { voacapData: false });
    const text = await logged(async () => {
      await app!.api("GET", "/api/search?q=water");
    });
    const lines = text
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ level: 30, msg: "incoming request", req: { method: "GET", url: "/api/search" } });
    expect(lines[1]).toMatchObject({ level: 30, msg: "request completed", res: { statusCode: 200 }, reqId: lines[0].reqId });
    expect(lines[1].responseTime).toEqual(expect.any(Number));
  });

  it("says nothing at the default level of map tiles and health probes that were answered", async () => {
    app = await createTestApp({ OUTPOST_LOG_LEVEL: "info" }, undefined, { voacapData: false });
    const text = await logged(async () => {
      for (let x = 0; x < 20; x += 1) expect((await app!.api("GET", `/api/maps/tiles/14/${8190 + x}/5447.mvt`)).status).toBe(204);
      expect((await app!.api("GET", "/api/maps/terrain/10/511/340.webp")).status).toBe(204);
      expect((await app!.api("GET", "/api/health")).status).toBe(200);
      // One that failed is said like any other.
      expect((await app!.api("GET", "/api/maps/tiles/14/8190/not-a-tile")).status).toBe(404);
    });
    const lines = text.split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ req: { url: "/api/maps/tiles/:z/:x/:file" }, res: { statusCode: 404 } });
  });

  it("says them at debug", async () => {
    app = await createTestApp({ OUTPOST_LOG_LEVEL: "debug" }, undefined, { voacapData: false });
    const text = await logged(async () => {
      await app!.api("GET", "/api/maps/tiles/14/8190/5447.mvt");
      await app!.api("GET", "/api/health");
    });
    const lines = text
      .split("\n")
      .filter((line) => line.includes('"reqId"'))
      .map((line) => JSON.parse(line));
    expect(lines.map((line) => [line.level, line.msg, line.req.url])).toEqual([
      [20, "incoming request", "/api/maps/tiles/:z/:x/:file"],
      [20, "request completed", "/api/maps/tiles/:z/:x/:file"],
      [20, "incoming request", "/api/health"],
      [20, "request completed", "/api/health"],
    ]);
  });

  it("names the route on the line of a fault, so that the line stands alone at any level", async () => {
    app = await createTestApp({ OUTPOST_LOG_LEVEL: "error" }, undefined, { voacapData: false });
    vi.spyOn(app.ctx.services.search, "search").mockRejectedValue(new Error("the index fell over"));
    const text = await logged(async () => {
      expect((await app!.api("GET", "/api/search?q=flimbertwist")).status).toBe(500);
    });
    const lines = text.split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: 50, msg: "unhandled error", req: { method: "GET", url: "/api/search" } });
    expect(text).not.toContain("flimbertwist");
  });

  it("holds a tile or a probe that was slow or failed to be worth a line, and the web app's own files always", () => {
    for (const route of [
      "/api/maps/tiles/:z/:x/:file",
      "/api/maps/terrain/:z/:x/:file",
      "/api/maps/imagery/:id/:z/:x/:file",
      "/api/health",
    ]) {
      expect(quietRequest(route, 200, 12), route).toBe(true);
      expect(quietRequest(route, 304, 1), route).toBe(true);
      expect(quietRequest(route, 200, 1500), route).toBe(false);
      expect(quietRequest(route, 404, 1), route).toBe(false);
      expect(quietRequest(route, 500, 1), route).toBe(false);
    }
    expect(quietRequest("/api/events", 200, 5)).toBe(true);
    for (const route of ["/api/search", "/api/notes/:id", "/api/streets/tiles", "/*", undefined])
      expect(quietRequest(route, 200, 1), String(route)).toBe(false);
  });
});
