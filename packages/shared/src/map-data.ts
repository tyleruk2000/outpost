/**
 * Map data: everything Outpost keeps for the map, in one answer (`GET /api/maps/data`),
 * grouped by what it is for rather than where it came from; and the one way to add a
 * country's roads, places and country file together (`POST /api/maps/data/add`).
 *
 * A country file is a Geofabrik extract (`.osm.pbf`): the full OpenStreetMap record of a
 * country or region. It is downloaded once and read for both road routes and places to
 * find; afterwards it is kept (a collection of kind "extract" on a storage location) or
 * deleted, as the person chose.
 */

const DETAIL_LABELS: Array<[maxZoom: number, label: string]> = [
  [5, "Continents and countries"],
  [7, "Countries and cities"],
  [9, "Main roads and large towns"],
  [11, "Roads and towns"],
  [13, "Villages and tracks"],
  [14, "Footpaths and buildings"],
  [15, "Everything"],
];

/** What a map downloaded to this zoom shows, in plain words ("Roads and towns", "Everything"). */
export function mapDetailLabel(maxZoom: number): string {
  return DETAIL_LABELS.find(([limit]) => maxZoom <= limit)?.[1] ?? "Everything";
}

/**
 * Whether a held map's box holds the whole of another, to within about ten metres: an archive records its box in
 * steps of a ten-millionth of a degree, so the same area asked for again can differ in its last places.
 */
export function boxCovers(held: readonly number[], asked: readonly number[], tolerance = 1e-4): boolean {
  return (
    held[0]! <= asked[0]! + tolerance &&
    held[1]! <= asked[1]! + tolerance &&
    held[2]! >= asked[2]! - tolerance &&
    held[3]! >= asked[3]! - tolerance
  );
}

/** The six rows each country has, in the order they are shown. */
export const MAP_DATA_COUNTRY_KINDS = ["map", "terrain", "names", "roads", "places", "extract"] as const;

/**
 * What a piece of map data is for: "map" the map to look at, "terrain" hills and heights,
 * "names" place names for search, "roads" roads for routes, "places" places to find
 * (reference layers), "extract" a country file, "imagery" satellite pictures, "streets"
 * streets for routes (door to door, walking, cycling, reachable areas: the optional add-on).
 */
export type MapDataKind = (typeof MAP_DATA_COUNTRY_KINDS)[number] | "imagery" | "streets";

/**
 * Where a piece of map data stands. "waiting" is queued behind other downloads or tasks;
 * "processing" is being read or built after it arrived (with real progress); "location-offline"
 * is installed on a storage location that is not connected now.
 */
export type MapDataState =
  | "waiting"
  | "downloading"
  | "paused"
  | "processing"
  | "ready"
  | "failed"
  | "location-offline"
  | "missing"
  | "damaged"
  | "moving";

export interface MapDataProgress {
  current: number;
  /** Null while the total is not known. */
  total: number | null;
  /** What `current` and `total` count ("bytes", "ways"); null when not said. */
  unit: string | null;
  /** What is happening, as the task says it ("Reading the main roads"). */
  message: string | null;
  /** Which step of a country file's work this is, where it has more than one: reading roads, then places. */
  step: { at: number; of: number } | null;
}

export interface MapDataItem {
  /** Stable for the life of the thing: "collection:<id>", "road-network:<id>", "download:<id>" or "task:<id>". */
  key: string;
  kind: MapDataKind;
  title: string;
  state: MapDataState;
  /** Bytes on disk; for a download, the size it will be once arrived, where known. */
  sizeBytes: number | null;
  /**
   * Why it has no date, where its source gives none (Mapterhorn's hills and heights): said in its
   * place, rather than the day it was downloaded passed off as the day of its data.
   */
  undated?: string | null;
  /** The area a map or satellite picture of a drawn area covers, where it is listed as an area of its own. */
  bbox?: [number, number, number, number] | null;
  /** The storage location; null for a road network, which is kept with Outpost's own data. */
  locationId: string | null;
  locationName: string | null;
  /** The day the data is from ("2026-11-21"), or null where the source gives none. */
  dataDate: string | null;
  progress: MapDataProgress | null;
  /** Why it failed or what is wrong, in words for the person; null otherwise. */
  reason: string | null;
  /** Something more to say of it while it is ready, in one sentence: for walking and cycling, whether hills are in the build. */
  note?: string | null;
  /** For "waiting": how many downloads are ahead of it. */
  ahead: number | null;
  /** How many places, names or road junctions it holds, where that is counted. */
  count: number | null;
  /** For places to find: the layers it holds ("hospitals", "food"). */
  layers: string[];
  /**
   * For place names: which list it is ("os-open-names", "osm-streets", or a GeoNames list such as "GB"), so that the
   * street names read from a source file are told apart from the place names downloaded beside them.
   */
  namesDataset?: string;
  /**
   * For a set of nearby places: who it comes from ("osm-extract" for a country's source file, "natural-earth",
   * "ourairports", "worldpop", "import"), so a kind is matched to the set that holds it.
   */
  provider?: string;
  /** For a set of nearby places: each kind it holds, with how many places and about what they take. */
  byLayer?: Array<{ layer: string; records: number; sizeBytes: number }>;
  /**
   * Brought by the person from a file of their own: a set of nearby places, a map or hills and heights. The file is
   * theirs, and is never deleted by Outpost as a side effect of removing it.
   */
  imported?: boolean;
  /**
   * For a set of nearby places: what it covers, said by the server from the request that made it and Geofabrik's list of
   * regions, so that the screen never takes a part's or a drawn area's set for the whole place's.
   */
  covers?: MapDataCoverage;
  /** Geofabrik's region for roads, places and country files; the map region's id for a map. */
  regionId: string | null;
  /** Links for "Details" and the row menu. */
  collectionId: string | null;
  networkId: string | null;
  packId: string | null;
  /** The download to open at /downloads/:id. */
  downloadId: string | null;
  /** The task to open at /downloads/tasks/:id (a build, a read, a move). */
  taskId: string | null;
  /** How it is brought up to date, where it can be; absent or null where it cannot (an imported file). */
  update?: MapDataUpdateWay | null;
  /**
   * A set made once and never revised (Natural Earth's 2022 borders, a census grid): it is never
   * "over a year old" and never offered an update. Absent means false.
   */
  ageless?: boolean;
}

/**
 * What a set of nearby places covers. "country": the whole of the country it is filed under (a source file of all of it,
 * or a set an older Outpost asked of an Overpass server for the country); "part": a part of it (a state, England), read
 * from that part's own source file; "area": an area drawn on the map, asked of a source that answers by area (an
 * Overpass server, the Food Standards Agency); "world": the whole world; "file": a file the person imported, which
 * covers what it holds; "unrecorded": a set made before Outpost recorded what it was asked for, taken as it always was,
 * for the whole place it is filed under.
 */
export interface MapDataCoverage {
  type: "country" | "part" | "area" | "world" | "file" | "unrecorded";
  /** The country's or the part's name ("Ohio"); a drawn area's name where an area of the same box is listed; else null. */
  name: string | null;
  /** For a part: Geofabrik's id for it ("us/ohio"). */
  regionId?: string;
  /** For a drawn area: its box, so that two sets of one area (the Agency's two lists) are said as one area. */
  bbox?: [number, number, number, number];
}

/**
 * How one piece of map data is brought up to date. "download": fetched again from `hosts`, the
 * old kept until the new one is in place and checked. "country-file": read again from the kept
 * country file (no download), or from a new one fetched from `hosts`. "elsewhere": `note` says where.
 */
export interface MapDataUpdateWay {
  how: "download" | "country-file" | "elsewhere";
  /** Who is asked, on a press, for the newest one's size and date, and who it comes from. */
  hosts: string[];
  note: string | null;
}

export interface MapDataRow {
  kind: MapDataKind;
  /** Empty: not added. */
  items: MapDataItem[];
}

/** A country file read and then deleted: what the Country file row says when none is kept. */
export interface CountryFileRead {
  regionId: string;
  name: string;
  fileName: string;
  bytes: number;
  dataDate: string | null;
  readAt: number;
  kept: boolean;
}

export interface MapDataCountry {
  /** Two letters, upper case ("GB"). */
  country: string;
  name: string;
  /** Geofabrik's region for the whole country, to add roads, places or the country file from; null until the list is read or where it has none. */
  regionId: string | null;
  /**
   * Six, in `MAP_DATA_COUNTRY_KINDS` order; and a seventh, "streets" (Streets for routes),
   * only where the streets add-on is installed.
   */
  rows: MapDataRow[];
  /** The newest country file read for this country, kept or not. */
  lastRead: CountryFileRead | null;
}

export interface MapDataResponse {
  summary: {
    /** Bytes of everything listed that is on disk. */
    totalBytes: number;
    /** Where it is, largest first; road networks are under Outpost's own data (`locationId` null). */
    locations: Array<{ locationId: string | null; name: string; bytes: number; available: boolean }>;
    /** Downloads and tasks under way or waiting for map data. */
    active: number;
  };
  countries: MapDataCountry[];
  /** The world overview, world towns, world-wide layers (Natural Earth, airports), world satellite pictures. */
  world: MapDataItem[];
  /** Areas drawn by hand, satellite areas, and anything not one country's. */
  other: MapDataItem[];
  /** Every kept country file, also listed under its country. */
  countryFiles: MapDataItem[];
  /** Map areas kept on a phone live in that phone's browser: the server cannot know them. */
  onThisPhone: null;
  /** The last choice for a country file, to preselect: null until one was made (ask, preselecting nothing). */
  countryFileChoice: { keep: boolean | null; locationId: string | null };
  /** Geofabrik's list of regions has been read on this device: a country's region can be chosen. */
  regionsListed: boolean;
  /**
   * The same data by place: one entry per country (with its parts), drawn area and the world's
   * basics, each saying where its Map, Routes, Nearby places and Walk/cycle stand. Every item is
   * in exactly one place; a download that serves two bundles (one source file for routes and
   * nearby places) is listed once.
   */
  places?: MapDataPlace[];
  /** The streets add-on (walking and cycling) is installed: the Walk/cycle bundle is offered. */
  streetsInstalled?: boolean;
}

/**
 * What a place is for, as a person would say it. "map": the map to look at with its hills and
 * place names; "routes": roads to plan a drive; "nearby": hospitals, shelters, food; "walk":
 * walking and cycling (the streets add-on); "imagery": satellite pictures of a drawn area.
 */
export type MapDataBundleKind = "map" | "routes" | "nearby" | "walk" | "imagery";

/** Where a bundle stands: the one word the row shows. */
export type MapDataBundleState =
  | "none"
  | "waiting"
  | "downloading"
  | "paused"
  | "building"
  | "moving"
  | "ready"
  | "failed"
  | "location-offline";

export interface MapDataBundle {
  kind: MapDataBundleKind;
  state: MapDataBundleState;
  /** The keys of the items in it (`MapDataPlace.items`). */
  items: string[];
  /** Bytes on disk, and for a download under way the bytes it will be. */
  sizeBytes: number;
  /** For "downloading", "paused" and "building": how far, 0 to 1, where known. */
  fraction: number | null;
  /** The oldest day its data is from, of what is here (ageless sets left out). */
  dataDate: string | null;
  /** Why it failed, or what is wrong, in words for the person. */
  reason: string | null;
}

export interface MapDataPlace {
  /** "country:FR", "area:<item key>" or "world". */
  key: string;
  type: "country" | "area" | "world";
  name: string;
  /** Two letters for a country; null for a drawn area and the world. */
  country: string | null;
  /** Geofabrik's region for the whole country, where its list has been read. */
  regionId: string | null;
  /** The parts of the country added on their own ("Rhône-Alpes"), by name. */
  parts: string[];
  /** Always map, routes and nearby for a country (walk too where the add-on is installed); what it has for the others. */
  bundles: MapDataBundle[];
  /** Every item of the place, once: the bundles' and the kept source file. */
  items: MapDataItem[];
  /** The kept source file (the country's OpenStreetMap record), where one is kept or on its way to be. */
  sourceFile: MapDataItem | null;
  /** The newest source file read for this country, kept or not. */
  lastRead: CountryFileRead | null;
  /** Bytes on disk, the source file included. */
  sizeBytes: number;
  /** The storage locations it is on, by name. */
  locations: string[];
  /** How many of its items are over a year old (ageless sets left out). */
  stale: number;
  /** A drawn area's box, where its items say it: what Keep a map adds more to. */
  bbox?: [number, number, number, number] | null;
}

/** `GET /api/maps/data/where?q=` (or `?lat=&lon=`, or `?countries=FR,CH`): a country, a part or a town, found offline. */
export interface MapDataWhereResult {
  type: "country" | "part" | "town";
  /** As found: "France", "Rhône-Alpes", "Chamonix-Mont-Blanc". */
  name: string;
  /** Two letters. */
  country: string;
  countryName: string;
  /** Geofabrik's region of the country (or of the part), where its list has been read. */
  regionId: string | null;
  /** For a town: the part of its country it is in, where that is known. For a part: the part itself. */
  part: { regionId: string; name: string } | null;
  /** The country's box, for a map of it where no ready-made one is listed. */
  bbox: [number, number, number, number] | null;
  /**
   * The part's own box, for a map of the part alone: from a ready-made area of its name, or
   * the Natural Earth regions layer where it is held; null where neither knows it (a map of
   * the part then takes the country's box).
   */
  partBbox?: [number, number, number, number] | null;
  /** Where a town is. */
  lat: number | null;
  lon: number | null;
}

export interface MapDataWhereResponse {
  results: MapDataWhereResult[];
  /** Geofabrik's list has been read: parts of countries can be found and offered. */
  regionsListed: boolean;
}

/**
 * What can be added for a country in one press. "street-names": the named streets of the source file, read into
 * place search (street names from OpenStreetMap), with the routes and nearby places or on their own.
 */
export type MapDataAddKind = "map" | "terrain" | "names" | "roads" | "places" | "extract" | "street-names";

/** `POST /api/maps/data/add`. */
export interface MapDataAddRequest {
  /** Geofabrik's region ("united-kingdom", "us/ohio"), for roads, places, street names and the country file. */
  regionId?: string;
  kinds: MapDataAddKind[];
  /** Where it goes: the country file (kept or only while it is read), and the map and terrain. Defaults per kind. */
  locationId?: string;
  /** The country file once read: keep it (true) or delete it (false). Required whenever a country file is involved. */
  keep?: boolean;
  /** Only when the person chose a new default in Keep a map. */
  remember?: boolean;
  /** For places to find: the layers to read; the five safety layers and food and supplies when left out. */
  layers?: string[];
  /** Read a kept country file only if its data is from this day or later ("2026-11-01"); otherwise download a new one. */
  newerThan?: string;
  /** For "map" (and "terrain"): the area, as the map regions list gives it. */
  map?: { name: string; regionId?: string; bbox: [number, number, number, number]; maxZoom: number; minZoom?: number };
  /** Walking and cycling, built on this device from the source file once it is kept (needs `keep`). */
  streets?: { workLocationId?: string };
  /** For "names": the country whose GeoNames list to fetch, two letters. */
  country?: string;
}

export interface MapDataAddResponse {
  /** How the country file is had, when one is needed. */
  countryFile:
    | { source: "kept"; collectionId: string; dataDate: string | null; fileName: string }
    | {
        source: "download";
        downloadId: string;
        fileName: string;
        /** From the dated file name. */
        dataDate: string | null;
        /** Set when Geofabrik's latest file was not there and an older dated one is fetched instead. */
        fallback: string | null;
      }
    | null;
  /** Every download started, and every task queued (reading a kept file). */
  downloadIds: string[];
  taskIds: string[];
}

/** `POST /api/maps/data/check`: ask the source, on a press, how large and how new its newest copy is. */
export interface MapDataCheckRequest {
  collectionId: string;
}

export interface MapDataCheckResponse {
  /** Who was asked. */
  hosts: string[];
  /** The size of the newest copy, where the source says. */
  sizeBytes: number | null;
  /** The day the newest copy is from ("2026-11-22"), where the source says. */
  dataDate: string | null;
  /** Newer than the one kept; null when the source gives no date to compare. */
  newer: boolean | null;
}

/** `POST /api/maps/data/update`: download the same area or list again; the old one stays until the new one is in place and checked. */
export interface MapDataUpdateRequest {
  collectionId: string;
}

export interface MapDataUpdateResponse {
  downloadIds: string[];
}
