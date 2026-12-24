/**
 * Turns a copy of this installation's database into the database of a portable drive.
 *
 * The copy keeps all notes, tags, saved places, settings and the search index. It is
 * then narrowed to what actually travels on the drive: one storage location (the
 * drive's own library folder) and only the collections and documents that were chosen.
 * Machine-specific state (job and download history, the schedule of automatic backups)
 * is cleared, and so are conversations with a language model: a drive is made to be
 * handed on, and they are not part of the library. Earlier versions of pages, which hold
 * words since taken out of a page, are cleared too unless the person said the drive is
 * encrypted.
 *
 * Last, the copy records what everything in it is at this moment (see
 * modules/merge/fingerprint.ts). When the drive comes home, that record is how Outpost
 * tells what was changed on the drive from what was changed at home.
 */
import Database from "better-sqlite3";
import { writeBaseline } from "../merge/fingerprint.ts";
import { type ChunkOptions, chunkSections } from "../search/chunker.ts";
import { INDEX_VERSION } from "../search/service.ts";
import type { FetchedItem } from "./fetch.ts";

type Sqlite = InstanceType<typeof Database>;

/**
 * The collections fetched for the drive, each as the collections service would record
 * it (a row, and a search entry with its passages: the full-text index follows the
 * passages by trigger). Nothing of them goes into home's database. A map or hills and
 * heights (`fetch-map.ts`) needs no more than this row: the drive's Outpost serves its
 * tiles from the archive the row points at, as home does. A list of place names
 * (`fetch-names.ts`) gets its row here and its places afterwards, read from its zip
 * on the drive into this same file.
 */
function insertFetched(db: Sqlite, contents: DriveContents, now: number): void {
  const insertCollection = db.prepare(
    `INSERT INTO collections (id, kind, catalog_entry_id, title, description, category, language, publisher, license, attribution,
       version, location_id, rel_path, size_bytes, sha256, status, meta, installed_at, verified_at, updated_at)
     VALUES (@id, @kind, @entryId, @title, @description, @category, @language, @publisher, @license, @attribution,
       @version, @locationId, @relPath, @sizeBytes, @sha256, 'installed', @meta, @installedAt, @installedAt, @now)`,
  );
  const insertEntity = db.prepare(
    `INSERT INTO search_entities (kind, entity_id, title, subtitle, collection, url, source_path, meta, updated_at)
     VALUES ('collection', ?, ?, ?, ?, ?, NULL, '{"tags":[]}', ?)`,
  );
  const insertChunk = db.prepare(
    `INSERT INTO chunks (entity_row_id, ordinal, title, tags, heading, text, page, char_start, char_end, content_hash, index_version)
     VALUES (@entityRowId, @ordinal, @title, '', @heading, @text, @page, @charStart, @charEnd, @contentHash, @indexVersion)`,
  );
  for (const item of contents.fetched ?? []) {
    insertCollection.run({
      id: item.id,
      kind: item.kind,
      // A map, hills and heights or a list of place names is no catalogue entry: home records the same with none.
      entryId: item.kind === "map" || item.kind === "terrain" || item.kind === "places" ? null : item.entryId,
      title: item.title,
      description: item.description,
      category: item.category,
      language: item.language,
      publisher: item.publisher,
      license: item.license,
      attribution: item.attribution,
      version: item.version,
      locationId: contents.locationId,
      relPath: item.at,
      sizeBytes: item.sizeBytes,
      sha256: item.sha256,
      meta: JSON.stringify(item.meta),
      installedAt: item.fetchedAt,
      now,
    });
    const rowId = Number(
      insertEntity.run(item.id, item.title, item.publisher, item.category, `/library/collections/${item.id}`, now).lastInsertRowid,
    );
    let passages = chunkSections(item.description ? [{ text: item.description }] : [], contents.chunk ?? { size: 1200, overlap: 150 });
    if (passages.length === 0) passages = [{ ordinal: 0, text: "", heading: "", page: null, charStart: 0, charEnd: 0, contentHash: "" }];
    for (const passage of passages) insertChunk.run({ entityRowId: rowId, title: item.title, indexVersion: INDEX_VERSION, ...passage });
  }
}

export interface DriveContents {
  /** Identity of the drive's library folder (its marker id). */
  locationId: string;
  locationName: string;
  /** Absolute path of the library folder as seen while writing; corrected by the marker on first start. */
  locationPath: string;
  collectionIds: string[];
  /** Ids of documents whose files are on the drive. */
  documentIds: string[];
  /** Ids of the road networks whose files are in the drive's data folder: the routes ticked. None unless given. */
  roadNetworkIds?: string[];
  /** Identity of the library the drive is written from; see `MergeService.libraryId`. */
  madeFrom: string;
  /** False leaves the contacts off the drive. They travel unless that was asked for. */
  contacts?: boolean;
  /**
   * True takes the earlier versions of pages. They hold words since taken out of a page, so they travel only on a
   * drive the person said is encrypted (Outpost cannot tell); left out, the drive carries pages as they are now.
   */
  earlierVersions?: boolean;
  /**
   * Catalogue entries and maps downloaded straight onto the drive (`fetch.ts`, `fetch-map.ts`), with where each is in
   * the drive's library now. Recorded as installed there, with their search entries; home
   * never had them.
   */
  fetched?: Array<FetchedItem & { at: string }>;
  /** How the search index cuts text into passages here, so the drive's entries match its own. */
  chunk?: ChunkOptions;
}

export function prepareDriveDatabase(
  file: string,
  contents: DriveContents,
): { collections: number; documents: number; notes: number; contacts: number; versions: number } {
  const db = new Database(file);
  try {
    db.pragma("journal_mode = DELETE");
    db.pragma("foreign_keys = ON");
    const now = Date.now();

    const apply = db.transaction(() => {
      db.exec("CREATE TEMP TABLE keep_collections (id TEXT PRIMARY KEY); CREATE TEMP TABLE keep_documents (id TEXT PRIMARY KEY);");
      const keepCollection = db.prepare("INSERT OR IGNORE INTO keep_collections VALUES (?)");
      for (const id of contents.collectionIds) keepCollection.run(id);
      const keepDocument = db.prepare("INSERT OR IGNORE INTO keep_documents VALUES (?)");
      for (const id of contents.documentIds) keepDocument.run(id);

      // Search entries first: deleting them cascades to passages and their vectors,
      // and the triggers keep the full-text index in step.
      db.exec(`
        DELETE FROM search_entities WHERE kind = 'document' AND entity_id NOT IN (SELECT id FROM keep_documents);
        DELETE FROM search_entities WHERE kind = 'collection' AND entity_id NOT IN (SELECT id FROM keep_collections);
        DELETE FROM search_entities WHERE kind = 'highlight'
          AND entity_id NOT IN (SELECT id FROM document_highlights WHERE document_id IN (SELECT id FROM keep_documents))
          AND entity_id NOT IN (SELECT id FROM reference_highlights);
        DELETE FROM documents WHERE id NOT IN (SELECT id FROM keep_documents);
        DELETE FROM places WHERE collection_id NOT IN (SELECT id FROM keep_collections);
        DELETE FROM reference_features WHERE collection_id NOT IN (SELECT id FROM keep_collections);
        DELETE FROM country_figures WHERE collection_id NOT IN (SELECT id FROM keep_collections);
        DELETE FROM collections WHERE id NOT IN (SELECT id FROM keep_collections);
        DELETE FROM downloads;
        DELETE FROM jobs;
        DELETE FROM imports;
        DELETE FROM calibre_imports;
        DELETE FROM network_shares;
        DELETE FROM drive_merges;
        DELETE FROM settings WHERE key = 'backup.schedule';
        DELETE FROM settings WHERE key = 'contacts.carddav';
        DELETE FROM settings WHERE key = 'tools.mcp';
        DELETE FROM library_meta WHERE key IN ('backup.state', 'backup.claimsUnnoted');
        DELETE FROM chat_conversations;
        DELETE FROM board_messages;
        DELETE FROM board_files;
        DELETE FROM roll_calls;
        DELETE FROM settings WHERE key IN ('mesh.config', 'mesh.heard');
        DELETE FROM heard_receivers;
        DELETE FROM heard_reports;
        DELETE FROM heard_stations;
        DELETE FROM heard_range_tests;
        DELETE FROM settings WHERE key IN ('access.pin', 'access.devices');
      `);

      // Routes: only the road networks whose files were copied into the drive's data folder. The source file each
      // was built from stays at home, so none is recorded as kept.
      db.exec("CREATE TEMP TABLE keep_roads (id TEXT PRIMARY KEY)");
      const keepRoad = db.prepare("INSERT OR IGNORE INTO keep_roads VALUES (?)");
      for (const id of contents.roadNetworkIds ?? []) keepRoad.run(id);
      db.exec(`
        DELETE FROM road_networks WHERE id NOT IN (SELECT id FROM keep_roads);
        UPDATE road_networks SET extract = json_object('kept', json('false'), 'locationId', NULL, 'relPath', NULL,
          'bytes', coalesce(json_extract(extract, '$.bytes'), 0), 'collectionId', NULL);
      `);

      if (contents.contacts === false) {
        // Search entries first, as above; a contact's tags and links go with it.
        db.exec("DELETE FROM search_entities WHERE kind = 'contact'; DELETE FROM contacts;");
      }

      // Earlier versions of pages: the one place the rule is applied. Before the record of what the drive holds is
      // written below, so that it names none; VACUUM at the end leaves no page of the file holding their words.
      if (contents.earlierVersions !== true) db.exec("DELETE FROM note_versions");

      // Everything that remains lives in the drive's one location, at the same relative paths.
      db.exec("PRAGMA defer_foreign_keys = ON");
      db.prepare("UPDATE collections SET location_id = ?, status = 'installed', updated_at = ?").run(contents.locationId, now);
      db.prepare("UPDATE documents SET location_id = ?").run(contents.locationId);
      db.exec("DELETE FROM storage_locations");
      db.prepare(
        `INSERT INTO storage_locations (id, name, path, kind, is_default, status, created_at, updated_at)
         VALUES (?, ?, ?, 'external', 1, 'available', ?, ?)`,
      ).run(contents.locationId, contents.locationName, contents.locationPath, now, now);
      insertFetched(db, contents, now);
      writeBaseline(db, { madeFrom: contents.madeFrom, writtenAt: now });

      // A full-text index keeps the words of a deleted row in its own tables until its
      // segments are merged, and VACUUM copies those tables as they are: a contact left
      // off would still be on the drive, name and number. Built again from the rows that
      // remain, each index holds only their words. (Rebuilt, not erased with the index's
      // secure-delete, which breaks the index in SQLite 3.54; see migration 0049.)
      for (const index of ["chunks_fts", "chunks_words", "places_fts", "reference_features_fts"]) {
        db.exec(`INSERT INTO ${index}(${index}) VALUES ('rebuild')`);
      }
    });
    apply();

    const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    const summary = {
      collections: count("collections"),
      documents: count("documents"),
      notes: count("notes"),
      contacts: count("contacts"),
      versions: count("note_versions"),
    };
    db.exec("VACUUM");
    return summary;
  } finally {
    db.close();
  }
}
