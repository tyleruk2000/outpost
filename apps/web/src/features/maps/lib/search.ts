/** What the map's search box lists: a typed position, the person's own places and routes, and place names. */
import {
  formatDecimal,
  formatIrishGridRef,
  formatOsGridRef,
  haversineMeters,
  LOCATOR_CELL_NAMES,
  type LocatorLength,
  type MarkerDto,
  type ParsedCoordinate,
  type PlaceDto,
  parseMaidenhead,
  type TrackDto,
} from "@outpost/shared";
import { bboxCenter, formatDistance, formatHeight, type LatLon } from "@/lib/map/geo";
import { trackSummary } from "./tracks";

export type SearchResult = {
  key: string;
  title: string;
  /** What it is and where: "Mountain · 1,085 m · Wales, United Kingdom". */
  detail: string;
  position: LatLon | null;
  /** Metres from the middle of the map; null when the result has no single position. */
  distance: number | null;
} & (
  | { kind: "coordinate"; coordinate: ParsedCoordinate }
  | { kind: "marker"; marker: MarkerDto }
  | { kind: "track"; track: TrackDto }
  | { kind: "place"; place: PlaceDto }
);

/** Lower case and without accents, so "eryri" finds "Eryri" and "zurich" finds "Zürich". */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

// GeoNames gives first-level divisions as codes. Within the United Kingdom they are the
// four nations, which is how people there say where a hill is.
const UK_NATIONS: Record<string, string> = { ENG: "England", SCT: "Scotland", WLS: "Wales", NIR: "Northern Ireland" };

let regionNames: Intl.DisplayNames | undefined;

export function countryName(code: string | null): string | null {
  if (!code) return null;
  try {
    regionNames ??= new Intl.DisplayNames(["en-GB"], { type: "region" });
    return regionNames.of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

export function placeRegion(place: Pick<PlaceDto, "country" | "admin1"> & { source?: PlaceDto["source"] }): string | null {
  // OS Open Names gives the area in words: "Aberystwyth, Ceredigion, Wales".
  if (place.source === "os") return place.admin1;
  const country = countryName(place.country);
  // A street from OpenStreetMap gives the town or village it is in, where one is near: "Ambleside, United Kingdom".
  if (place.source === "osm") return place.admin1 ? [place.admin1, country].filter(Boolean).join(", ") : country;
  const nation = place.country === "GB" && place.admin1 ? UK_NATIONS[place.admin1] : undefined;
  return nation && country ? `${nation}, ${country}` : country;
}

export function placeDetail(place: PlaceDto): string {
  return [place.kindLabel, place.elevation !== null && place.elevation > 0 ? formatHeight(place.elevation) : null, placeRegion(place)]
    .filter(Boolean)
    .join(" · ");
}

const COORDINATE_KINDS: Record<ParsedCoordinate["format"], string> = {
  decimal: "Coordinates",
  ddm: "Coordinates",
  dms: "Coordinates",
  geo: "Coordinates",
  osgb: "Grid reference",
  irish: "Irish Grid reference",
  itm: "ITM coordinates",
  maidenhead: "Maidenhead locator",
  utm: "UTM coordinates",
  mgrs: "MGRS reference",
};

/** "UTM coordinates · 54.46090, -3.08860", "MGRS reference, the middle of a 10 m square · …". */
function gridDetail(coordinate: ParsedCoordinate): string {
  const position = formatDecimal(coordinate.lat, coordinate.lon, 5);
  const kind =
    coordinate.format === "utm" && coordinate.reference?.startsWith("UPS") ? "UPS coordinates" : COORDINATE_KINDS[coordinate.format];
  const square = coordinate.precisionMeters;
  const size =
    square === undefined || square <= 1
      ? ""
      : square >= 1000
        ? `, the middle of a ${square / 1000} km square`
        : `, the middle of a ${square} m square`;
  // A zone letter S may be band S (32° to 40° N) or the southern hemisphere; say which this reading takes.
  const side =
    coordinate.format === "utm" && !coordinate.reference?.startsWith("UPS")
      ? coordinate.lat < 0
        ? ", south of the equator"
        : ", north of the equator"
      : "";
  return `${kind}${size}${side} · ${position}`;
}

/** "Middle of a locator subsquare, 5.53 km × 4.63 km · 53.52083, -2.62500" */
function locatorDetail(coordinate: ParsedCoordinate): string {
  const square = parseMaidenhead(coordinate.locator ?? "");
  const position = formatDecimal(coordinate.lat, coordinate.lon, 5);
  if (!square) return `Maidenhead locator · ${position}`;
  const width = haversineMeters(square.lat, square.west, square.lat, square.east);
  const height = haversineMeters(square.south, square.lon, square.north, square.lon);
  const name = LOCATOR_CELL_NAMES[square.locator.length as LocatorLength];
  // A locator names a cell, and the cell is not small: say which kind, how big, and that this is its middle.
  // The words that matter come first, because the list cuts a long line short.
  return `Middle of a locator ${name}, ${formatDistance(width)} × ${formatDistance(height)} · ${position}`;
}

export function coordinateDetail(coordinate: ParsedCoordinate): string {
  if (coordinate.format === "maidenhead") return locatorDetail(coordinate);
  if (coordinate.format === "utm" || coordinate.format === "mgrs" || coordinate.format === "itm") return gridDetail(coordinate);
  if (coordinate.format !== "osgb" && coordinate.format !== "irish") {
    // The grid used where the point is: the British one in Great Britain, the Irish one in Ireland (outpost-atcl).
    const grid = formatOsGridRef(coordinate.lat, coordinate.lon, 8);
    if (grid) return `Coordinates · grid reference ${grid}`;
    const irish = formatIrishGridRef(coordinate.lat, coordinate.lon, 8);
    return irish ? `Coordinates · Irish Grid reference ${irish}` : COORDINATE_KINDS[coordinate.format];
  }
  const square = coordinate.precisionMeters;
  const size =
    square === undefined ? "" : square >= 1000 ? `, the middle of a ${square / 1000} km square` : `, the middle of a ${square} m square`;
  return `${COORDINATE_KINDS[coordinate.format]}${size} · ${formatDecimal(coordinate.lat, coordinate.lon, 5)}`;
}

/** The longest text the server searches for (its `q` is up to 200 characters). */
export const MAX_SEARCH_LENGTH = 200;

/** Two plain numbers and nothing else: "53.08, -4.06", "-4.06 53.08". */
function numberPair(text: string): [number, number] | null {
  const match = /^\s*([+-]?\d+(?:\.\d+)?)\s*[,;\s]\s*([+-]?\d+(?:\.\d+)?)\s*$/.exec(text.replace(/\u2212/g, "-"));
  return match ? [Number(match[1]), Number(match[2])] : null;
}

/** What to say of two numbers that are not, or not likely, the position meant, and the reading the other way round. */
export interface NumbersHint {
  /** A line for the list: why the numbers as typed are not a position. */
  note: string | null;
  /** The numbers read the other way round, longitude first, when that is a position worth offering. */
  swapped: LatLon | null;
}

/**
 * Two numbers typed as a position (outpost-1f3k). "91, 0" is no position: latitude goes from -90 to 90, which is said,
 * with "0, 91" offered. "-4.06, 53.08" is a point in the Indian Ocean: when the numbers as typed are over 1,000 km from
 * the map and the other way round is a quarter of that or nearer, the other way round is offered as well, since
 * longitude is often written first (GeoJSON, many GPS exports).
 */
export function numbersHint(query: string, coordinate: ParsedCoordinate | null, center: LatLon | null): NumbersHint {
  const pair = numberPair(query);
  if (!pair) return { note: null, swapped: null };
  const [first, second] = pair;
  const other = Math.abs(second) <= 90 && Math.abs(first) <= 180 && first !== second ? { lat: second, lon: first } : null;
  if (!coordinate) {
    if (Math.abs(first) > 90) return { note: `Latitude goes from −90 to 90, so ${first} cannot be one.`, swapped: other };
    if (Math.abs(second) > 180) return { note: `Longitude goes from −180 to 180, so ${second} cannot be one.`, swapped: null };
    return { note: null, swapped: null };
  }
  if (!other || !center || coordinate.format !== "decimal") return { note: null, swapped: null };
  const asTyped = haversineMeters(center.lat, center.lon, coordinate.lat, coordinate.lon);
  const turned = haversineMeters(center.lat, center.lon, other.lat, other.lon);
  return { note: null, swapped: asTyped > 1_000_000 && turned < asTyped / 4 ? other : null };
}

export interface SearchInput {
  query: string;
  coordinate: ParsedCoordinate | null;
  /** Other positions the same text can mean: a few four-character texts are both a grid reference and a locator. */
  otherReadings?: ParsedCoordinate[];
  places: PlaceDto[];
  markers: MarkerDto[];
  tracks: TrackDto[];
  center: LatLon | null;
  /** How many of the person's own places and routes to list. */
  ownLimit?: number;
  /** The numbers typed, read the other way round (`numbersHint`): listed after the position as typed. */
  swapped?: LatLon | null;
}

/**
 * The list under the search box. A typed position comes first, then the person's own
 * places and routes whose names contain the text, nearest to the middle of the map first,
 * then place names in the order the server ranked them.
 */
export function buildSearchResults(input: SearchInput): SearchResult[] {
  const { center } = input;
  const needle = fold(input.query);
  const distanceTo = (position: LatLon | null) =>
    center && position ? haversineMeters(center.lat, center.lon, position.lat, position.lon) : null;
  const results: SearchResult[] = [];
  if (needle.length === 0) return results;

  const readings = input.coordinate ? [input.coordinate, ...(input.otherReadings ?? [])] : [];
  // "SY23" is a grid reference and a postcode district; with OS place names installed, the
  // postcode is what a person in Britain most likely means, so it is listed first.
  const first = input.places[0];
  const postcodeFirst =
    first?.featureCode?.startsWith("os:Postcode") === true && fold(first.name).replace(/\s/g, "") === needle.replace(/\s/g, "");
  const typed: SearchResult[] = [];
  readings.forEach((coordinate, index) => {
    const position = { lat: coordinate.lat, lon: coordinate.lon };
    typed.push({
      kind: "coordinate",
      key: index === 0 ? "coordinate" : `coordinate-${index}`,
      title:
        coordinate.format === "osgb" || coordinate.format === "irish"
          ? input.query.trim().toUpperCase()
          : (coordinate.locator ?? coordinate.reference ?? formatDecimal(position.lat, position.lon, 5)),
      detail: coordinateDetail(coordinate),
      position,
      distance: distanceTo(position),
      coordinate,
    });
  });
  if (input.swapped) {
    const coordinate: ParsedCoordinate = { lat: input.swapped.lat, lon: input.swapped.lon, format: "decimal" };
    typed.push({
      kind: "coordinate",
      key: "coordinate-swapped",
      title: formatDecimal(coordinate.lat, coordinate.lon, 5),
      detail: `The other way round, longitude first · ${coordinateDetail(coordinate)}`,
      position: input.swapped,
      distance: distanceTo(input.swapped),
      coordinate,
    });
  }
  if (!postcodeFirst) results.push(...typed);

  // The person's own places and routes that match, nearest to the centre of the map first (the nearest of each kind kept
  // when there are more than the limit), ahead of place names.
  const limit = input.ownLimit ?? 4;
  const nearestFirst = <T extends SearchResult>(list: T[]) =>
    list
      .map((result, order) => ({ result, order }))
      .sort((a, b) => (a.result.distance ?? Infinity) - (b.result.distance ?? Infinity) || a.order - b.order)
      .map(({ result }) => result);
  const own: SearchResult[] = [];
  const ownMarkers: SearchResult[] = [];
  for (const marker of input.markers.filter((item) => fold(item.name).includes(needle))) {
    const position = { lat: marker.lat, lon: marker.lon };
    ownMarkers.push({
      kind: "marker",
      key: `marker-${marker.id}`,
      title: marker.name,
      detail: marker.isFavorite ? "Saved place · favourite" : "Saved place",
      position,
      distance: distanceTo(position),
      marker,
    });
  }
  own.push(...nearestFirst(ownMarkers).slice(0, limit));
  const ownTracks: SearchResult[] = [];
  for (const track of input.tracks.filter((item) => fold(item.name).includes(needle))) {
    const position = track.bounds ? bboxCenter(track.bounds) : null;
    ownTracks.push({
      kind: "track",
      key: `track-${track.id}`,
      title: track.name,
      detail: `Route · ${trackSummary(track)}`,
      position,
      distance: distanceTo(position),
      track,
    });
  }
  own.push(...nearestFirst(ownTracks).slice(0, limit));
  results.push(...nearestFirst(own));
  for (const place of input.places) {
    const position = { lat: place.lat, lon: place.lon };
    results.push({
      kind: "place",
      key: `place-${place.id}`,
      title: place.name,
      detail: placeDetail(place),
      position,
      distance: distanceTo(position),
      place,
    });
  }
  if (postcodeFirst) results.splice(results.findIndex((result) => result.kind === "place") + 1, 0, ...typed);
  return results;
}
