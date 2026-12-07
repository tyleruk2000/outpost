/**
 * What a set of nearby places covers (`MapDataItem.covers`), said by the server from the request that made it and
 * Geofabrik's list of regions: a country's source file covers the country; a part's (Ohio, England) the part; a box
 * asked of an Overpass server or the Food Standards Agency a drawn area; a file the person imported what it holds; a
 * set made before the request was recorded is taken as it always was. Offline maps says Held for a country only for
 * a set that covers it whole.
 */
import type { ReferencePackDto } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { coverageOf } from "../src/modules/maps/map-data.ts";

const REGIONS = [
  { id: "us", name: "United States of America", depth: 0, country: "US" },
  { id: "us/ohio", name: "Ohio", depth: 1, country: "US" },
  { id: "united-kingdom", name: "United Kingdom", depth: 0, country: "GB" },
  { id: "england", name: "England", depth: 1, country: "GB" },
];

type Pack = Pick<ReferencePackDto, "origin" | "request" | "countries" | "provider">;
const pack = (over: Partial<Pack>): Pack => ({ origin: "download", request: null, countries: [], provider: "osm-extract", ...over });

describe("what a set of nearby places covers", () => {
  it("is the whole country for a country's own source file, by its region or by its code", () => {
    expect(
      coverageOf(pack({ countries: ["GB"], request: { provider: "osm-extract", scope: { regions: ["united-kingdom"] } } }), REGIONS),
    ).toEqual({ type: "country", name: "United Kingdom" });
    expect(coverageOf(pack({ countries: ["FR"], request: { provider: "osm-extract", scope: { countries: ["FR"] } } }), REGIONS)).toEqual({
      type: "country",
      name: "France",
    });
  });

  it("is a part, named and with its region, for a part's own source file", () => {
    expect(coverageOf(pack({ countries: ["US"], request: { provider: "osm-extract", scope: { regions: ["us/ohio"] } } }), REGIONS)).toEqual(
      { type: "part", name: "Ohio", regionId: "us/ohio" },
    );
    expect(coverageOf(pack({ countries: ["GB"], request: { provider: "osm-extract", scope: { regions: ["england"] } } }), REGIONS)).toEqual(
      {
        type: "part",
        name: "England",
        regionId: "england",
      },
    );
  });

  it("tells a part from its country by name where Geofabrik's list is not kept", () => {
    const of = (id: string, code: string) =>
      coverageOf(pack({ countries: [code], request: { provider: "osm-extract", scope: { regions: [id] } } }), null);
    expect(of("united-kingdom", "GB")).toEqual({ type: "country", name: "United Kingdom" });
    expect(of("us/kentucky", "US")).toEqual({ type: "part", name: "Kentucky", regionId: "us/kentucky" });
  });

  it("is a drawn area for a box asked of an Overpass server or the Food Standards Agency, named where an area of the box is listed", () => {
    const box: [number, number, number, number] = [-3.15, 54.5985, -3.128, 54.6055];
    expect(coverageOf(pack({ provider: "osm", countries: ["GB"], request: { provider: "osm", scope: { bbox: box } } }), REGIONS)).toEqual({
      type: "area",
      name: null,
      bbox: box,
    });
    expect(
      coverageOf(pack({ provider: "fsa", countries: ["GB"], request: { provider: "fsa", scope: { bbox: box } } }), REGIONS, [
        { name: "Keswick", bbox: [-3.1501, 54.5985, -3.128, 54.6055] },
      ]),
    ).toEqual({ type: "area", name: "Keswick", bbox: box });
  });

  it("is the whole country for a country asked of an Overpass server by an older Outpost", () => {
    expect(
      coverageOf(pack({ provider: "osm", countries: ["LU"], request: { provider: "osm", scope: { countries: ["LU"] } } }), REGIONS),
    ).toEqual({ type: "country", name: "Luxembourg" });
  });

  it("is the world for a set asked with no place, a file for an import, and unrecorded for an older set with no request", () => {
    expect(coverageOf(pack({ provider: "natural-earth", request: { provider: "natural-earth", scope: {} } }), REGIONS)).toEqual({
      type: "world",
      name: null,
    });
    expect(coverageOf(pack({ provider: "import", origin: "import", countries: ["FR"] }), REGIONS)).toEqual({ type: "file", name: null });
    // An imported source file is read by the source file's reader, and is still the person's file.
    expect(coverageOf(pack({ provider: "osm-extract", origin: "import", countries: ["FR"] }), REGIONS)).toEqual({
      type: "file",
      name: null,
    });
    expect(coverageOf(pack({ provider: "osm-extract", countries: ["FR"], request: null }), REGIONS)).toEqual({
      type: "unrecorded",
      name: null,
    });
  });
});
