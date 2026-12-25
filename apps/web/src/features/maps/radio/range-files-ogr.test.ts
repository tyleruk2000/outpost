/**
 * The range files as another program reads them: GDAL's `ogrinfo`, where it is installed (outpost-1yjk). GDAL reads
 * GPX and KML with the drivers the map apps' importers resemble, so a file it refuses or reads wrong (a point off by a
 * swapped pair, a ring it cannot close, a track with no points) is one those apps are likely to refuse too. Skipped,
 * and named as skipped, where there is no `ogrinfo` (or it does not run); `pnpm run doctor` says whether it is here.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { rangeFixture } from "@/features/repeaters/map/range-fixture";
import { rangeGpx, rangeKml } from "./range-files";

function ogrVersion(): string | null {
  try {
    return execFileSync("ogrinfo", ["--version"], { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

const version = ogrVersion();
describe.skipIf(!version)(`the range files read by ${version ?? "ogrinfo (not installed here)"}`, () => {
  const dir = version ? fs.mkdtempSync(path.join(os.tmpdir(), "outpost-ogr-")) : "";
  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });
  const range = rangeFixture("terrain", { seen: (bearing, meters) => meters <= (bearing < 180 ? 12_000 : 5_000) });
  const input = { range, name: "Hill top", aerialMeters: range.aerialMeters, station: "handheld, 1.5 m" };
  const write = (name: string, text: string | null) => {
    expect(text).not.toBeNull();
    const file = path.join(dir, name);
    fs.writeFileSync(file, text ?? "");
    return file;
  };
  const ogr = (...args: string[]) => execFileSync("ogrinfo", ["-ro", ...args], { stdio: ["ignore", "pipe", "pipe"] }).toString();
  const count = (summary: string, layer: string) =>
    Number(new RegExp(`Layer name: ${layer}\\n[\\s\\S]*?Feature Count: (\\d+)`).exec(summary)?.[1]);
  /** Every POINT (x y) ogrinfo prints, as [lon, lat]. */
  const points = (text: string) => [...text.matchAll(/POINT \(([-\d.]+) ([-\d.]+)/g)].map((match) => [Number(match[1]), Number(match[2])]);

  it("reads the GPX: the point as one waypoint where it is, and the ground in sight, the outline and the typical range as tracks", () => {
    const file = write("range.gpx", rangeGpx(input));
    const summary = ogr("-so", "-al", file);
    expect(count(summary, "waypoints")).toBe(1);
    expect(count(summary, "tracks")).toBe(3);
    const waypoint = ogr("-al", "-geom=YES", file, "waypoints");
    const [lon, lat] = points(waypoint)[0] ?? [];
    expect(lon).toBeCloseTo(range.at.lon, 5);
    expect(lat).toBeCloseTo(range.at.lat, 5);
    // Every track has its points: none read as empty.
    const tracks = ogr("-al", "-geom=SUMMARY", file, "tracks");
    expect(tracks).not.toMatch(/EMPTY/);
    expect(tracks.match(/MULTILINESTRING/g)?.length).toBe(3);
  });

  it("reads the KML: the point, the ground in sight as polygons, the outline as a polygon and the typical range as a line", () => {
    const file = write("range.kml", rangeKml(input));
    const summary = ogr("-so", "-al", file);
    expect(summary).toMatch(/Feature Count: 4/);
    const all = ogr("-al", "-geom=SUMMARY", file);
    expect(all).not.toMatch(/EMPTY/);
    expect(all).toMatch(/POINT/);
    expect(all).toMatch(/POLYGON/);
    expect(all).toMatch(/LINESTRING/);
    const [lon, lat] = points(ogr("-al", "-geom=YES", file))[0] ?? [];
    expect(lon).toBeCloseTo(range.at.lon, 5);
    expect(lat).toBeCloseTo(range.at.lat, 5);
  });
});
