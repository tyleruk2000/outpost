/**
 * Street names from OpenStreetMap: the named streets of a country's source file (the
 * Geofabrik extract read for routes and nearby places), read into place search as a list
 * of place names of their own, so that a street Ordnance Survey's OS Open Names lacks, or
 * any street outside Great Britain, is found by name. Street names only: no house numbers.
 */

/** The dataset name street names from OpenStreetMap are recorded under among the places datasets. */
export const OSM_STREETS_DATASET = "osm-streets";

/** The credit OpenStreetMap asks for, as plain text. */
export const OSM_STREETS_CREDIT = "© OpenStreetMap contributors";

/**
 * What street names take in Outpost's database for each byte of the source file they are read
 * from, at most: an upper bound, for the size Add a place says before anything is downloaded.
 * An estimate, not a measurement of a real country (docs/map-places.md): about 230 bytes a
 * street, measured on a made-up file, times about a million streets for the United Kingdom's
 * 2.3 GB file is about 0.1 of the file; set a little above that.
 */
export const STREET_NAMES_DATABASE_SHARE = 0.12;

/** The most street names read from a source file of this many bytes are likely to take in the database. */
export function streetNamesAllowance(sourceBytes: number): number {
  return Math.round(sourceBytes * STREET_NAMES_DATABASE_SHARE);
}
