/**
 * The UTM grid on the map on screen: lines of equal easting and northing in the zone of the middle of the view, each
 * with its figure in kilometres, as the printed page draws them (print/utm-grid.ts). Whether it is switched on is
 * remembered in this browser, off at first.
 */
import { useEffect } from "react";
import { isBoolean, useStoredFlag } from "@/lib/device-storage";
import { EMPTY, type FeatureCollection } from "@/lib/map/feature-collection";
import { readStored } from "@/lib/map/view";
import type { MapEngine } from "../map/engine";
import { UTM_SOURCE, utmGrid } from "../print/utm-grid";

const KEY = "outpost.maps.utmGrid";

/** Whether the grid is switched on for the map on screen, for a printed page to start from. */
export const utmGridShown = (): boolean => readStored(KEY, isBoolean, false);

/** A UTM zone's number at a longitude, any number of times round the world. */
const zoneAt = (lon: number) => (((Math.floor((lon + 180) / 6) % 60) + 60) % 60) + 1;

/**
 * The lines for the view, with the zone written once, above the middle of the view (clear of the cross): "UTM 30U".
 * Where the view reaches past the zone, the lines there carry on in its grid, as on paper: the name says so, and the
 * edge between zones is drawn dashed and named, so a figure there is not read against the readout's next zone
 * (outpost-ocam). The edges are the zones' meridians, every 6°; Norway's and Svalbard's wider zones are not drawn.
 */
export function utmGridData(bounds: [number, number, number, number], zoom: number): FeatureCollection {
  const grid = utmGrid(bounds, zoom);
  if (!grid) return EMPTY;
  const [west, south, east, north] = bounds;
  const name = grid.zone.startsWith("UPS") ? grid.zone : `UTM ${grid.zone}`;
  const zone: FeatureCollection["features"][number] = {
    type: "Feature",
    properties: { kind: "zone", label: grid.crossesZone ? `${name}, carried past the zone's edge` : name },
    geometry: { type: "Point", coordinates: [(west + east) / 2, south + (north - south) * 0.7] },
  };
  const edges: FeatureCollection["features"] = [];
  if (!grid.zone.startsWith("UPS")) {
    // UTM reaches from 80° S to 84° N.
    const [low, high] = [Math.max(south, -80), Math.min(north, 84)];
    for (let meridian = Math.floor(west / 6) * 6 + 6; meridian < east && high > low; meridian += 6) {
      if (meridian <= west) continue;
      edges.push({
        type: "Feature",
        properties: { kind: "edge", label: `Zone ${zoneAt(meridian - 3)} | zone ${zoneAt(meridian + 3)}` },
        geometry: {
          type: "LineString",
          coordinates: Array.from({ length: 9 }, (_, index): [number, number] => [meridian, low + ((high - low) * index) / 8]),
        },
      });
    }
  }
  return { type: "FeatureCollection", features: [...grid.lines.features, ...edges, zone] };
}

export function useUtmGrid(engine: MapEngine | null): [on: boolean, set: (on: boolean) => void] {
  const [on, setOn] = useStoredFlag(KEY);

  useEffect(() => {
    if (!engine) return;
    if (!on) {
      engine.setOverlay(UTM_SOURCE, EMPTY);
      return;
    }
    const draw = () => engine.setOverlay(UTM_SOURCE, utmGridData(engine.getBounds(), engine.getZoom()));
    draw();
    // As the locator grid: afresh when the map comes to rest, and now and then during a long drag or zoom.
    let last = 0;
    const offMove = engine.on("move", () => {
      const now = performance.now();
      if (now - last < 200) return;
      last = now;
      draw();
    });
    const offEnd = engine.on("moveend", draw);
    return () => {
      offMove();
      offEnd();
    };
  }, [engine, on]);

  return [on, setOn];
}
