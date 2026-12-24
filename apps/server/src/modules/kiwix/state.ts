/**
 * What the parts of the kiwix module share: the state object they are handed, and how a collection's kiwix details
 * are read from its row.
 */
import type { CollectionRow } from "../collections/service.ts";
import type { ArchiveAdding } from "./add-files.ts";
import type { DocumentLists } from "./document-lists.ts";
import type { ArchiveFilesService } from "./files.ts";
import type { SearchMark } from "./search-health.ts";

export interface KiwixMeta {
  name?: string;
  language?: string;
  creator?: string;
  publisher?: string;
  date?: string;
  tags?: string;
  mediaCount?: number;
  /** Details were read from the archive itself. */
  enriched?: boolean;
  /** Set when it can be searched by its titles only (search-health.ts). */
  search?: SearchMark;
}

/**
 * What the parts of kiwix share and change: written down in one object, so that who holds what is plain.
 * Each part keeps what only it reads in its own closure (what kiwix-serve was last found serving, which archives
 * answered well for which words).
 */
export interface KiwixState {
  /** The server is stopping: work in the background ends quietly and starts nothing more. */
  closed: boolean;
  /** The rewrite of the library file under way. One writer at a time; each run sees the latest state. */
  syncing: Promise<void>;
  /**
   * The parts made with the routes they need: the documents an archive lists, the files kept from archives, and
   * adding them to the library. Unset until the routes exist; nothing is installed or removed before then.
   */
  lists: DocumentLists | undefined;
  files: ArchiveFilesService | undefined;
  adding: ArchiveAdding | undefined;
}

export const zimOf = (row: CollectionRow) => row.meta.zim;
export const kiwixOf = (row: CollectionRow) => (row.meta.kiwix ?? {}) as KiwixMeta;
