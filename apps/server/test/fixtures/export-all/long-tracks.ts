/**
 * Test-only: saves several tracks at the most points a recording may hold, then asks for the
 * estimate of "Take everything out" and makes the export of places for downloading, as the
 * server does, and prints what came of it as JSON. Run in a child process with a small heap
 * (export-all.test.ts), so that building every track's whole text at once cannot pass.
 *
 * With `routes` as its third argument it asks instead for the map's own exports of every place and route
 * (`/api/maps/export.gpx`, `.kml` and `.geojson`) over a real connection, read as it arrives, and prints their sizes.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { MAX_RECORDING_POINTS } from "@outpost/shared";
import yauzl from "yauzl";
import { buildApp } from "../../../src/app.ts";
import { loadConfig } from "../../../src/config.ts";
import { standInForFreeSpace } from "../../../src/core/free-space.ts";
import { newId } from "../../../src/core/ids.ts";
import { tracks } from "../../../src/db/schema.ts";

const dir = process.argv[2]!;
const count = Number(process.argv[3] ?? 4);
standInForFreeSpace(() => 1e12);
const built = await buildApp(
  loadConfig({
    NODE_ENV: "test",
    OUTPOST_DATA_DIR: path.join(dir, "data"),
    OUTPOST_STORAGE_ROOTS: path.join(dir, "storage"),
    OUTPOST_CATALOG_DIR: path.join(dir, "catalog"),
    OUTPOST_WEB_DIR: path.join(dir, "web"),
  }),
);
fs.mkdirSync(path.join(dir, "storage"), { recursive: true });
await built.app.ready();
const { ctx } = built;
const inject = async (method: "GET" | "POST", url: string, payload?: unknown) => {
  const response = await built.app.inject({
    method,
    url,
    payload: payload as never,
    headers: { host: "localhost", "x-outpost-request": "1" },
  });
  return response.json() as Record<string, unknown>;
};

const ids: string[] = [];
const start = Date.UTC(2026, 5, 1);
for (let n = 0; n < count; n += 1) {
  const coordinates: number[][] = [];
  const times: string[] = [];
  for (let i = 0; i < MAX_RECORDING_POINTS; i += 1) {
    coordinates.push([-3.1 + i * 1e-6 + n * 0.01, 54.5 + i * 1e-6, 100 + (i % 50)]);
    times.push(new Date(start + i * 1000).toISOString());
  }
  const now = Date.now();
  const id = newId();
  ids.push(id);
  ctx.db
    .insert(tracks)
    .values({
      id,
      name: `Long walk ${n + 1}`,
      geojson: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: { type: "LineString", coordinates },
            properties: { _gpxType: "trk", _recorded: true, coordinateProperties: { times } },
          },
        ],
      },
      pointCount: MAX_RECORDING_POINTS,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}
ctx.services.maps.annotations.createMarker({ name: "Village hall", lat: 54.3, lon: -2.2 });

if (process.argv[4] === "routes") {
  const address = await built.app.listen({ host: "127.0.0.1", port: 0 });
  const { port } = new URL(address);
  /** Reads a download as it arrives, keeping only its size, so the client's side holds none of it. */
  const size = (url: string) =>
    new Promise<number | string>((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port, path: url, headers: { host: "localhost", "x-outpost-request": "1" } }, (response) => {
          let bytes = 0;
          response.on("data", (chunk: Buffer) => (bytes += chunk.length));
          response.on("end", () => resolve(response.statusCode === 200 ? bytes : `status ${response.statusCode}`));
          response.on("error", reject);
        })
        .on("error", reject);
    });
  const query = `markers=1&tracks=${ids.join(",")}`;
  const sizes: Record<string, number | string> = {};
  for (const format of ["gpx", "kml", "geojson"]) sizes[format] = await size(`/api/maps/export.${format}?${query}`);
  await built.app.close();
  console.log(JSON.stringify({ sizes }));
  process.exit(0);
}

const estimate = (await inject("GET", "/api/export-all/estimate")) as { sections: Array<{ id: string; bytes: number; count: number }> };
const places = estimate.sections.find((section) => section.id === "places")!;
const started = (await inject("POST", "/api/export-all", { destination: { kind: "download" }, include: ["places"] })) as {
  job: { id: string };
};
await ctx.jobs.whenIdle();
const job = ctx.jobs.get(started.job.id)!;
const file = path.join(ctx.config.dataDir, "exports", `${job.id}.zip`);
const sizes: Record<string, number> = {};
if (job.state === "succeeded") {
  await new Promise<void>((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      zip.on("entry", (entry: yauzl.Entry) => {
        sizes[entry.fileName] = entry.uncompressedSize;
        zip.readEntry();
      });
      zip.on("end", () => resolve());
      zip.readEntry();
    });
  });
}
await built.app.close();
console.log(JSON.stringify({ estimate: places, state: job.state, error: job.error, sizes }));
