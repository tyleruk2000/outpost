/**
 * A made-up source file for street names from OpenStreetMap, in the Lake District and at
 * Aberystwyth, placed by the National Grid so that it lines up with the OS Open Names sample
 * (os-names-sample.ts): Ambleside, Grasmere and Aberystwyth are where OS has them, and so is
 * Ffordd Caradog, a street both have.
 *
 * What is in it, and what the street names tests look for:
 * - Compston Road, Ambleside: three ways end to end and a fourth after a gap of about 100 m,
 *   one street. OS's sample does not have it (as OS lacked the street the owner looked for);
 *   LA22 9DB, a postcode OS does have, is beside it.
 * - Church Street in Ambleside and Church Street in Grasmere, two streets of one name.
 * - Ambleside Road, Grasmere: a street named for the town, which must not come before it.
 * - Ffordd Caradog, Aberystwyth, with its English name: OS has it, so only OS's is shown.
 * - Stock Ghyll Path, a named footpath, kept and said to be a path.
 * - Lake Road, with other names (an older name and a Welsh one, made up).
 * - What is left out: an unnamed residential street, named steps, a road only proposed, a
 *   named building.
 */
import { fromOsGrid } from "@outpost/shared";
import { buildPbf, type PbfNode, type PbfWay } from "../layers/builders.ts";

const grid = (easting: number, northing: number) => {
  const at = fromOsGrid(easting, northing);
  if (!at) throw new Error("off the grid");
  return at;
};

/** Points along a line from a National Grid position, every `step` metres east and north. */
function line(first: number, from: [number, number], steps: number, step: [number, number]): PbfNode[] {
  return Array.from({ length: steps }, (_, i) => ({ id: first + i, ...grid(from[0] + step[0] * i, from[1] + step[1] * i) }));
}

export const AMBLESIDE_GRID: [number, number] = [337621, 504558];
export const GRASMERE_GRID: [number, number] = [333645, 507578];
export const ABERYSTWYTH_GRID: [number, number] = [258382, 281709];
/** Where OS's sample puts Ffordd Caradog. */
export const CARADOG_GRID: [number, number] = [259071, 281775];

export interface StreetSampleOptions {
  /** The day the file is from. */
  timestamp?: number;
  /** A street added in a newer file. */
  newStreet?: boolean;
}

export function streetNamesPbf(options: StreetSampleOptions = {}): Buffer {
  const nodes: PbfNode[] = [
    { id: 1, ...grid(...AMBLESIDE_GRID), tags: { place: "town", name: "Ambleside" } },
    { id: 2, ...grid(...GRASMERE_GRID), tags: { place: "village", name: "Grasmere" } },
    { id: 3, ...grid(...ABERYSTWYTH_GRID), tags: { place: "town", name: "Aberystwyth" } },
  ];
  const ways: PbfWay[] = [];
  const street = (id: number, points: PbfNode[], tags: Record<string, string>) => {
    nodes.push(...points.filter((point) => !nodes.some((node) => node.id === point.id)));
    ways.push({ id, refs: points.map((point) => point.id), tags });
  };

  // Compston Road: from beside LA22 9DB north-east, in three ways sharing their ends, then a gap, then a fourth.
  const compston = line(100, [337660, 504400], 10, [20, 25]);
  street(1001, compston.slice(0, 4), { highway: "tertiary", name: "Compston Road" });
  street(1002, compston.slice(3, 7), { highway: "tertiary", name: "Compston Road", bridge: "yes" });
  street(1003, compston.slice(6, 10), { highway: "residential", name: "Compston Road", alt_name: "Compston Street" });
  const after = line(120, [337660 + 20 * 9 + 60, 504400 + 25 * 9 + 80], 3, [20, 25]);
  street(1004, after, { highway: "residential", name: "Compston Road" });

  // Church Street in each of the two places.
  street(1011, line(200, [AMBLESIDE_GRID[0] - 100, AMBLESIDE_GRID[1] + 50], 4, [30, 0]), {
    highway: "residential",
    name: "Church Street",
  });
  street(1012, line(210, [GRASMERE_GRID[0] - 50, GRASMERE_GRID[1] + 40], 4, [30, 0]), {
    highway: "residential",
    name: "Church Street",
  });
  // A street named for the town, in the next village.
  street(1013, line(220, [GRASMERE_GRID[0] + 300, GRASMERE_GRID[1] - 200], 5, [40, -20]), {
    highway: "unclassified",
    name: "Ambleside Road",
  });
  // A street OS has too, under its Welsh name with the English beside it.
  street(1021, line(300, [CARADOG_GRID[0] - 60, CARADOG_GRID[1] - 20], 4, [40, 15]), {
    highway: "residential",
    name: "Ffordd Caradog",
    "name:en": "Caradog Road",
    "name:cy": "Ffordd Caradog",
  });
  // The same road further on, past a gap: a kilometre from the point OS gives for it, and still the road OS has.
  street(1022, line(320, [CARADOG_GRID[0] + 900, CARADOG_GRID[1] + 350], 4, [40, 15]), {
    highway: "residential",
    name: "Ffordd Caradog",
    "name:en": "Caradog Road",
  });
  // A named footpath.
  street(1031, line(400, [AMBLESIDE_GRID[0] + 100, AMBLESIDE_GRID[1] + 100], 5, [30, 30]), {
    highway: "footway",
    name: "Stock Ghyll Path",
  });
  // Other names.
  street(1041, line(500, [AMBLESIDE_GRID[0] - 200, AMBLESIDE_GRID[1] - 300], 4, [0, -40]), {
    highway: "residential",
    name: "Lake Road",
    old_name: "Old Lake Lane;Waterhead Road",
    "name:cy": "Ffordd y Llyn",
  });
  // What is left out: the main road between the two, known by its number alone (and read for routes), …
  street(1050, line(800, AMBLESIDE_GRID, 9, [(GRASMERE_GRID[0] - AMBLESIDE_GRID[0]) / 8, (GRASMERE_GRID[1] - AMBLESIDE_GRID[1]) / 8]), {
    highway: "primary",
    ref: "A591",
  });
  // … an unnamed street, steps, a road only proposed and a building.
  street(1051, line(600, [AMBLESIDE_GRID[0] + 300, AMBLESIDE_GRID[1] - 100], 3, [30, 0]), { highway: "residential" });
  street(1052, line(610, [AMBLESIDE_GRID[0] + 300, AMBLESIDE_GRID[1] - 200], 3, [10, 0]), { highway: "steps", name: "Kirkstone Steps" });
  street(1053, line(620, [AMBLESIDE_GRID[0] + 300, AMBLESIDE_GRID[1] - 300], 3, [30, 0]), {
    highway: "proposed",
    name: "Bypass Road",
  });
  street(1054, line(630, [AMBLESIDE_GRID[0] + 400, AMBLESIDE_GRID[1]], 3, [10, 0]), {
    building: "yes",
    name: "Armitt Museum",
  });
  if (options.newStreet)
    street(1061, line(700, [AMBLESIDE_GRID[0] - 300, AMBLESIDE_GRID[1] + 300], 4, [30, 10]), {
      highway: "residential",
      name: "Rothay Gardens",
    });

  nodes.sort((a, b) => a.id - b.id);
  return buildPbf({ nodes, ways, relations: [], timestamp: options.timestamp ?? Date.UTC(2026, 10, 21) / 1000 });
}
