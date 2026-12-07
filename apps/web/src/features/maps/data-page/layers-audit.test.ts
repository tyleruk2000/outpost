/**
 * The audit of 7 December 2026, kept: everything the map's Layers can list or switch on that needs data on this device
 * is offered on Offline maps and, once held, listed there under a place with its size, its day, where it is kept and
 * Remove…, and the Layers panel's Manage link for it lands on that line. Built from the shared catalogue
 * (`REFERENCE_LAYERS`), so a layer added later fails here until Offline maps has a line for it.
 */
import { type MapDataItem, REFERENCE_LAYER_INFO, REFERENCE_LAYERS, type ReferenceLayerId } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { LAYER_WHERE } from "../browse/layers-sheet";
import { arrivalAt } from "./map-data-page";
import {
  COUNTRY_LAYERS,
  holdersOf,
  holdsAny,
  kindLinesFor,
  manageLayerLink,
  type NearbyKind,
  nearbyKindsFor,
  WORLD_LAYERS,
} from "./nearby-kinds";
import { heldFacts } from "./nearby-list";
import { country, item, mapData } from "./test-data";
import { placesIn } from "./words";

/** Layers had only from a file you obtained and import (Add a place › Import a file): no publisher Outpost downloads from. */
const IMPORTED_ONLY: Partial<Record<ReferenceLayerId, string>> = {
  "planning-zones": "Authorities publish the zones round nuclear sites only for a person to fetch",
  historical: "Records transcribed from declassified documents",
};

const offered = (layer: string): NearbyKind[] =>
  [
    ...nearbyKindsFor({ type: "country", code: "GB" }),
    ...nearbyKindsFor({ type: "country", code: "CH" }),
    ...nearbyKindsFor({ type: "world" }),
    ...nearbyKindsFor({ type: "area" }),
  ].filter((kind) => (kind.layers as string[]).includes(layer) || kind.id === layer);

/** A set of nearby places as the server lists it. */
const set = (key: string, over: Partial<MapDataItem>): MapDataItem =>
  item({ key, kind: "places", collectionId: key, packId: key, sizeBytes: 2_000_000, dataDate: "2026-11-17", ...over });

/** Sets of the whole world are listed under World basics; a country's (WorldPop's too) under the country, as the server files them. */
const WORLD_PROVIDERS = new Set(["natural-earth", "ourairports", "wikidata"]);

/** The one set that holds a layer, from the source that offers it (or a file imported), filed where the server files it. */
function holding(layer: string) {
  const kind = offered(layer)[0];
  const provider = kind ? (kind.provider === "osm-extract" ? "osm-extract" : kind.provider) : "import";
  const layers = layer === "population" ? [] : [layer];
  const held = set(`pack-${layer}`, {
    title: `${layer}: a set`,
    provider,
    imported: provider === "import",
    covers:
      provider === "import"
        ? { type: "file", name: null }
        : WORLD_PROVIDERS.has(provider)
          ? { type: "world", name: null }
          : provider === "fsa" || provider === "ea-flood-zones"
            ? { type: "area", name: "Keswick", bbox: [-3.15, 54.59, -3.12, 54.6] }
            : { type: "country", name: "United Kingdom" },
    layers,
    count: 1_234,
    byLayer: layers.map((each) => ({ layer: each, records: 1_234, sizeBytes: 2_000_000 })),
  });
  const code = provider === "babs" ? "CH" : "GB";
  return placesIn(
    mapData({
      countries: WORLD_PROVIDERS.has(provider) ? [] : [country(code, code === "CH" ? "Switzerland" : "United Kingdom", { places: [held] })],
      world: WORLD_PROVIDERS.has(provider) ? [held] : [],
    }),
  );
}

describe("everything the map's Layers can list has its line on Offline maps", () => {
  const everything = [...REFERENCE_LAYERS, "population"] as const;

  it.each(everything)("%s is offered on Offline maps, by a kind of Add a place or by Import a file", (layer) => {
    const kinds = offered(layer);
    if (kinds.length === 0) expect(IMPORTED_ONLY[layer as ReferenceLayerId], `${layer} is offered nowhere`).toBeTruthy();
    else expect(IMPORTED_ONLY[layer as ReferenceLayerId]).toBeUndefined();
  });

  it.each(everything)("%s, once held, is listed under a place with its facts and Remove…, and Manage lands on that line", (layer) => {
    const places = holding(layer);
    const holders = holdersOf(places, layer);
    expect(holders.length, `${layer} is held but no line of Offline maps lists it`).toBe(1);
    const { line, place } = holders[0]!;
    expect(holdsAny(line)).toBe(true);
    // Every set that holds it can be removed, and says how many, how big, what day and where.
    const sets = [...line.held, ...line.partly];
    expect(sets.every((each) => each.item.packId)).toBe(true);
    const facts = heldFacts(sets);
    expect(facts.join(" · ")).toMatch(/2\.00 MB.*from 17 Nov 2026.*Internal storage/);
    // Listed once only: no second line of the place names the same set.
    const naming = kindLinesFor(place).filter((each) => [...each.held, ...each.partly].some((held) => held.item.key === sets[0]!.item.key));
    expect(naming).toHaveLength(1);
    // The Layers panel's link for it opens that place at that line.
    expect(manageLayerLink(layer)).toBe(`/maps/data?kind=${layer}`);
    const arrival = arrivalAt(places, layer);
    expect(arrival.at?.place.key).toBe(place.key);
    expect(arrival.at?.line).toEqual(line);
  });

  it("offers each layer that Layers lists as Not on this device yet, for the place its link names", () => {
    for (const layer of COUNTRY_LAYERS)
      expect(nearbyKindsFor({ type: "country", code: "GB" }).some((kind) => kind.id === layer || kind.layers.includes(layer))).toBe(true);
    expect(nearbyKindsFor({ type: "country", code: "GB" }).some((kind) => kind.id === "population")).toBe(true);
    for (const layer of WORLD_LAYERS) expect(nearbyKindsFor({ type: "world" }).some((kind) => kind.id === layer)).toBe(true);
    // Every layer is in the shared catalogue, with the name the panel shows.
    for (const layer of [...COUNTRY_LAYERS, ...WORLD_LAYERS]) expect(REFERENCE_LAYER_INFO[layer].label).toBeTruthy();
  });

  it("says where the switches that draw data held are managed: hills and heights, satellite pictures, repeaters", () => {
    expect(LAYER_WHERE).toEqual({
      hillshade: expect.stringMatching(/Offline maps/),
      contours: expect.stringMatching(/Offline maps/),
      satellite: expect.stringMatching(/Offline maps/),
      repeaters: expect.stringMatching(/Radio/),
    });
  });
});
