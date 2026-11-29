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
  /** Also put the reader for reference collections (kiwix-serve) on the drive. */
  reader?: boolean;
  /** Must be true to update a folder that is already an Outpost drive. */
  replaceExisting?: boolean;
  /**
   * Updating a drive: whether Outpost's earlier copies of the drive's data (the
   * `data-before-update-…` folders, the one this update makes included) are removed once the
   * new data is in place. Left out, they are removed when this write leaves off contacts or
   * documents the drive carried (`PortablePlan.earlierCopies.removeByDefault`), kept otherwise.
   */
  earlierCopy?: "remove" | "keep";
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
  documents: { count: number; bytes: number };
  bytesToWrite: number;
  enoughSpace: boolean;
  needsConnection: boolean;
  /** For a drive being updated: the earlier copies on it, and what this write leaves off that the drive carries. */
  earlierCopies: {
    copies: PortableEarlierCopy[];
    /** What the drive carries now that this write leaves off: "contacts", "documents". */
    leftOff: Array<"contacts" | "documents">;
    removeByDefault: boolean;
  };
  /** Things that stop the drive being written. */
  problems: string[];
  /** Things worth knowing that do not stop it. */
  warnings: string[];
}
