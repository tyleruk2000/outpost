/** Kinds of computer a portable drive can start on. */
export type PortablePlatform = "darwin-arm64" | "darwin-x64" | "linux-x64" | "linux-arm64" | "win-x64" | "win-arm64";

export interface PortableStatus {
  /** This Outpost is itself running from a portable drive. */
  runningFromDrive: boolean;
  /** False when running from source: there is no packaged app to copy. */
  packagedAppAvailable: boolean;
  nodeVersion: string;
  thisComputer: PortablePlatform | null;
  /** Host the per-platform programs are downloaded from. */
  runtimeSource: string;
  platforms: Array<{ platform: PortablePlatform; label: string; cached: boolean }>;
}

export interface PortableRequest {
  targetPath: string;
  platforms: PortablePlatform[];
  collectionIds: string[];
  documents: "all" | "none";
  /** Contacts travel with the notes unless "none" is asked for. */
  contacts?: "all" | "none";
  /**
   * The person says the drive is encrypted (BitLocker, FileVault, LUKS, VeraCrypt): Outpost cannot tell. Only then
   * do earlier versions of pages travel, which hold words since taken out of a page; left out or false, the drive
   * carries pages as they are now.
   */
  driveEncrypted?: boolean;
  /** Routes held at home to take: the ids of their road networks. */
  roadNetworkIds?: string[];
  /** Also put the reader for reference collections (kiwix-serve) on the drive. */
  reader?: boolean;
  /** Must be true to update a folder that is already an Outpost drive. */
  replaceExisting?: boolean;
  /**
   * Updating a drive: whether Outpost's earlier copies of the drive's data (the
   * `data-before-update-…` folders, the one this update makes included) are removed once the
   * new data is in place. Left out, they are removed when this write leaves off contacts,
   * documents or earlier versions of pages the drive carried
   * (`PortablePlan.earlierCopies.removeByDefault`), kept otherwise. "keep" is refused when
   * earlier versions are left off: they are never left on a drive not said to be encrypted.
   */
  earlierCopy?: "remove" | "keep";
  /**
   * Catalogue entries not held at home to download straight onto the drive while it is
   * written ("Also get for this drive"). Nothing of them is kept at home.
   */
  fetchEntryIds?: string[];
  /**
   * Ready-made map areas not held at home, each cut from the map source straight onto the drive while it is
   * written: the map to look at, or its hills and heights. Nothing of them is kept at home.
   */
  fetchMaps?: PortableMapChoice[];
  /**
   * Lists of place names not held at home, each downloaded from its publisher straight onto the drive and read
   * into the drive's own database while it is written. Nothing of them is kept at home.
   */
  fetchNames?: PortableNamesChoice[];
}

/** One list of place names to get for a drive. */
export interface PortableNamesChoice {
  /**
   * The list: "cities500" (the world's towns and cities), a country's two letters ("FR"), or "os-open-names"
   * (Ordnance Survey's OS Open Names, for Great Britain).
   */
  dataset: string;
  /**
   * The size its publisher gave when it was asked (`POST /api/portable/map-sizes`): what the drive's free space
   * is checked against before writing starts. Left out for a list an earlier write put on the drive.
   */
  sizeBytes?: number;
}

/** Who publishes a list of place names. */
export type PortableNamesSource = "geonames" | "os";

/** The name a list of place names goes by in the wizard, the plan and the task: "Place names: France". */
export function portableNamesTitle(name: string): string {
  return `Place names: ${name}`;
}

/**
 * The room a list's rows may take in a drive's database, beside the download itself: so many times the size of
 * the download. An allowance: OS Open Names measured five times at home (103 MB to download, 519 MB in the
 * database); GeoNames' lists are worked out from their shape, not measured (the server's
 * `portable/fetch-names.ts` says how).
 */
export const PORTABLE_NAMES_DATABASE_FACTOR = 8;

/** One part of a ready-made map area to get for a drive. */
export interface PortableMapChoice {
  /** The area's id in Outpost's list of ready-made areas (`catalog/map-regions.json`). */
  regionId: string;
  /** "map": the map to look at. "terrain": its hills and heights. */
  part: PortableMapPart;
  /**
   * The size the map source gave when it was asked (`POST /api/portable/map-sizes`): what the drive's free space
   * is checked against before writing starts. Left out for a part an earlier write put on the drive.
   */
  sizeBytes?: number;
}

export type PortableMapPart = "map" | "terrain";

/** The name a part of a map area goes by in the wizard, the plan and the task: "France", "France: hills and heights". */
export function portableMapTitle(name: string, part: PortableMapPart): string {
  return part === "map" ? name : `${name}: hills and heights`;
}

/** The largest file FAT32 holds, in bytes: it cannot hold one of 4 GiB or more. */
export const FAT32_LIMIT = 4 * 1024 ** 3 - 1;

/** Names in a sentence, each in quotes: “A”, “B”. */
const quoted = (names: readonly string[]) => names.map((name) => `“${name}”`).join(", ");

/**
 * Said of what is 4 GB or larger where the drive's format is not known: a warning. The one wording for the
 * server's plan and the wizard's own line.
 */
export function fat32MayNotHoldWords(names: readonly string[]): string {
  const one = names.length === 1;
  return `${quoted(names)} ${one ? "is" : "are"} 4 GB or larger: a drive formatted as FAT32 cannot hold ${one ? "it" : "them"}. exFAT, NTFS, APFS and ext4 can.`;
}

/**
 * Said of an item of 4 GB or more where the drive is seen to be FAT32: a refusal, with what to do while the
 * drive is planned (untick it, or reformat) or once it is being written (reformat).
 */
export function fat32CannotHoldWords(name: string, when: "planning" | "writing"): string {
  return `${quoted([name])} is 4 GB or larger, and this drive is formatted as FAT32, which cannot hold a file that large. ${
    when === "planning" ? "Untick it, or reformat the drive as exFAT." : "Reformat the drive as exFAT to take it."
  }`;
}

/** What a thing fetched for a drive is, in the wizard's words: a catalogue entry, or a part of a map area. */
export type PortableFetchKind = "reference" | "document" | PortableMapPart | "places";

/** One catalogue entry the wizard offers to download straight onto a drive. */
export interface PortableFetchableEntry {
  id: string;
  name: string;
  publisher: string;
  kind: PortableFetchKind;
  /** The catalogue's format: "zim", "pdf", "epub", "html", "markdown", "other". */
  format: string;
  /** Exact when the catalogue has resolved it, else the manifest's estimate; null when neither is known. */
  sizeBytes: number | null;
  sizeIsEstimate: boolean;
  license: string;
  licenseNote: string | null;
}

/** A ready-made map area the wizard offers to cut from the map source straight onto a drive. */
export interface PortableFetchableMap {
  regionId: string;
  name: string;
  /** The detail its map comes at: the one Outpost suggests for the area (`mapDetailLabel` says it in words). */
  maxZoom: number;
  /** The parts not held at home, and so offered. Never empty. */
  parts: PortableMapPart[];
}

/** A list of place names the wizard offers to download straight onto a drive. */
export interface PortableFetchableNames {
  dataset: string;
  /** "Towns and cities of the world", or a country's name. */
  name: string;
  /** What it holds, in a few words. */
  detail: string;
  source: PortableNamesSource;
  /** The host asked, on Check size and on Write. */
  host: string;
  /** True for the list of the whole world: offered as a row of its own, the rest found by typing. */
  world: boolean;
}

/** `POST /api/portable/map-sizes`: what each source said of what was asked about, on that press. */
export interface PortableMapSizes {
  items: Array<{
    regionId: string;
    part: PortableMapPart;
    /** Null when the source could not say; `error` then says why. */
    sizeBytes: number | null;
    error: string | null;
  }>;
  /** The same for each list of place names asked about. */
  names: Array<{ dataset: string; sizeBytes: number | null; error: string | null }>;
}

/** Catalogue entries not held at home, grouped as Explore groups them; and the map areas not held at home. */
export interface PortableFetchable {
  groups: Array<{ slug: string; label: string; entries: PortableFetchableEntry[] }>;
  maps: {
    /** The hosts asked, on Check size and on Write; `terrain` is null when no source of hills and heights is set. */
    sources: { map: string; terrain: string | null };
    groups: Array<{ name: string; areas: PortableFetchableMap[] }>;
  };
  /** The lists of place names not held at home. */
  names: PortableFetchableNames[];
  /** Kinds of thing that cannot be fetched for a drive yet, and why, in plain words. */
  notOffered: string[];
  /** Entries not held here that their source did not have when the catalogue was last refreshed: not offered. */
  unavailable: number;
}

/** An item fetched for a drive by an earlier write, recorded on the drive itself. */
export interface PortableFetchedOnDrive {
  /** The catalogue entry's id; for a part of a map area, `map:<area>` or `terrain:<area>`; for place names, `names:<list>`. */
  entryId: string;
  /** Set for a part of a map area: what to send in `fetchMaps` to keep it. */
  map?: { regionId: string; part: PortableMapPart };
  /** Set for a list of place names: what to send in `fetchNames` to keep it. */
  names?: { dataset: string };
  title: string;
  sizeBytes: number;
  kind: PortableFetchKind;
  /**
   * What the catalogue notes about its licence (conditions on passing it on, say): as noted on the drive when it
   * was got, else as the catalogue says now. Null when there is no note.
   */
  licenseNote: string | null;
}

/** `GET /api/portable/inspect`. */
export interface PortableInspection {
  path: string;
  /** The drive's manifest, or null when the folder is not an Outpost drive. */
  drive: Record<string, unknown> | null;
  /** What earlier writes fetched straight onto this drive and is still there. */
  fetched: PortableFetchedOnDrive[];
}

/** How one ticked catalogue entry or part of a map area stands, before writing. */
export interface PortablePlanFetch {
  /** The catalogue entry's id; for a part of a map area, `map:<area>` or `terrain:<area>`. */
  entryId: string;
  title: string;
  kind: PortableFetchKind;
  /** Size as the catalogue knows it (for a map, as its source said when asked); null when it is not known until the download starts. */
  bytes: number | null;
  sizeIsEstimate: boolean;
  /** Fetched by an earlier write and still on the drive: kept, not downloaded again. */
  alreadyOnDrive: boolean;
  /** Bytes already on the drive from an interrupted download, which continues from there. */
  partialBytes: number;
  license: string;
  licenseNote: string | null;
}

/** How one ticked catalogue entry came out, in a finished write's result (`fetched`). */
export interface PortableFetchOutcome {
  entryId: string;
  title: string;
  state: "fetched" | "kept" | "failed";
  bytes: number;
  error?: string;
}

/** One earlier copy of a drive's data that Outpost kept on the drive when it updated it. */
export interface PortableEarlierCopy {
  /** Its folder on the drive, `data-before-update-<date and time>`. */
  name: string;
  /** When it was set aside (ISO, UTC). */
  savedAt: string;
}

export interface PortablePlan {
  target: {
    path: string;
    exists: boolean;
    isOutpostDrive: boolean;
    freeBytes: number | null;
    totalBytes: number | null;
    lastWritten: string | null;
  };
  app: { available: boolean; bytes: number };
  runtimes: Array<{ platform: PortablePlatform; label: string; cached: boolean }>;
  reader: Array<{ platform: PortablePlatform; label: string; supported: boolean; cached: boolean }>;
  collections: Array<{ id: string; title: string; kind: string; bytes: number; available: boolean; alreadyOnDrive: boolean }>;
  /** The routes (road networks) ticked: `alreadyOnDrive` when the drive holds the same file, which is then not written again. */
  roads: Array<{ id: string; name: string; bytes: number; alreadyOnDrive: boolean }>;
  documents: { count: number; bytes: number };
  /** Catalogue entries to download straight onto the drive. */
  fetch: PortablePlanFetch[];
  /**
   * "fat" where the drive's file system was seen to be FAT (no file of 4 GB or more); "other" where it was
   * seen to be one without that limit (exFAT, APFS or Mac OS Extended, on a Mac); null when it could not be told.
   */
  fileSystem: "fat" | "other" | null;
  bytesToWrite: number;
  enoughSpace: boolean;
  needsConnection: boolean;
  /** For a drive being updated: the earlier copies on it, and what this write leaves off that the drive carries. */
  earlierCopies: {
    copies: PortableEarlierCopy[];
    /** What the drive carries now that this write leaves off, in words that read in a sentence. */
    leftOff: Array<"contacts" | "documents" | "earlier versions of pages">;
    removeByDefault: boolean;
  };
  /** Things that stop the drive being written. */
  problems: string[];
  /** Things worth knowing that do not stop it. */
  warnings: string[];
}
