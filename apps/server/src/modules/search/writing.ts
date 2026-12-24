/**
 * Writing the index: an item's row and its passages, a passage again under a new number when only its title or tags
 * changed, and taking an item out. Items that can be encrypted are written and removed with erasing on.
 */
import { and, eq } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { chunks, searchEntities } from "../../db/schema.ts";
import { type ChunkOptions, chunkSections } from "./chunker.ts";
import { forgetPassageCount } from "./keyword.ts";
import { householdsOf, type Owners } from "./owners.ts";
import type { IndexEntity } from "./service.ts";

/** Bumped when chunking or indexing rules change in a way that needs a rebuild. */
export const INDEX_VERSION = 1;

/**
 * Kinds whose text can be replaced by an encrypted message: their passages are always taken
 * out of the index with erasing on, so that when one is encrypted no word it ever held is left
 * in the index's own tables (an ordinary delete leaves entries that hold the words it removed).
 */
export const ENCRYPTABLE_KINDS = new Set(["note", "medical", "plan", "supply"]);

export const TAG_SEPARATOR = " , ";

export interface IndexWriting {
  upsert(entity: IndexEntity): { chunks: number; changed: boolean };
  remove(kind: string, entityId: string): void;
  onChunksChanged(listener: (entityRowId: number) => void): void;
  onChunksRenumbered(listener: (moves: Array<[from: number, to: number]>) => void): void;
}

export function createIndexWriting(ctx: AppContext, options: { owners: Owners; erasing: <T>(work: () => T) => T }): IndexWriting {
  const { db, sqlite } = ctx;
  const { owners, erasing } = options;
  const chunkListeners: Array<(entityRowId: number) => void> = [];
  const renumberListeners: Array<(moves: Array<[from: number, to: number]>) => void> = [];

  const chunkOptions = (): ChunkOptions => ({
    size: ctx.services.settings.get("indexing.chunkSize"),
    overlap: ctx.services.settings.get("indexing.chunkOverlap"),
  });

  const insertChunk = sqlite.prepare(
    `INSERT INTO chunks (entity_row_id, ordinal, title, tags, heading, text, page, char_start, char_end, content_hash, index_version)
     VALUES (@entityRowId, @ordinal, @title, @tags, @heading, @text, @page, @charStart, @charEnd, @contentHash, @indexVersion)`,
  );
  /** A passage again under a new number, with its vectors; then the old one taken out. */
  const renumberChunk = {
    copy: sqlite.prepare(
      `INSERT INTO chunks (entity_row_id, ordinal, title, tags, heading, text, page, char_start, char_end, content_hash, index_version)
       SELECT entity_row_id, ordinal, @title, @tags, heading, text, page, char_start, char_end, content_hash, index_version FROM chunks WHERE id = @id`,
    ),
    vectors: sqlite.prepare(
      `INSERT INTO embeddings (chunk_id, model_id, vector, content_hash, created_at)
       SELECT @to, model_id, vector, content_hash, created_at FROM embeddings WHERE chunk_id = @id`,
    ),
    remove: sqlite.prepare("DELETE FROM chunks WHERE id = ?"),
  };

  /** The passages `upsert` gave new numbers (old → new), for the listeners once it returns. */
  let renumbered: Array<[from: number, to: number]> = [];

  const upsert = sqlite.transaction((entity: IndexEntity) => {
    const now = Date.now();
    const tags = (entity.tags ?? []).join(TAG_SEPARATOR);
    const existing = db
      .select()
      .from(searchEntities)
      .where(and(eq(searchEntities.kind, entity.kind), eq(searchEntities.entityId, entity.entityId)))
      .get();

    const values = {
      kind: entity.kind,
      entityId: entity.entityId,
      title: entity.title,
      subtitle: entity.subtitle ?? null,
      collection: entity.collection ?? null,
      url: entity.url,
      sourcePath: entity.sourcePath ?? null,
      meta: {
        ...entity.meta,
        tags: entity.tags ?? [],
        ...(entity.household ? { household: entity.household } : entity.households ? { households: entity.households } : {}),
      },
      updatedAt: now,
    };
    let rowId: number;
    if (existing) {
      rowId = existing.id;
      db.update(searchEntities).set(values).where(eq(searchEntities.id, rowId)).run();
    } else {
      rowId = Number(db.insert(searchEntities).values(values).run().lastInsertRowid);
    }
    owners.noteItem(rowId, { kind: entity.kind, households: householdsOf(entity.household, entity.households) });

    let passages = chunkSections(entity.sections, chunkOptions());
    if (passages.length === 0) {
      // Keep the entity findable by title and tags even when it has no body text.
      passages = [{ ordinal: 0, text: "", heading: "", page: null, charStart: 0, charEnd: 0, contentHash: "" }];
    }

    const current = existing
      ? db
          .select({
            id: chunks.id,
            title: chunks.title,
            tags: chunks.tags,
            ordinal: chunks.ordinal,
            contentHash: chunks.contentHash,
            indexVersion: chunks.indexVersion,
            heading: chunks.heading,
            page: chunks.page,
          })
          .from(chunks)
          .where(eq(chunks.entityRowId, rowId))
          .orderBy(chunks.ordinal)
          .all()
      : [];
    const sameContent =
      current.length === passages.length &&
      current.every((row, index) => {
        const passage = passages[index]!;
        return (
          row.contentHash === passage.contentHash &&
          row.indexVersion === INDEX_VERSION &&
          row.heading === passage.heading &&
          row.page === passage.page
        );
      });

    if (sameContent) {
      // Text is unchanged, so the vectors made from it still hold. Only a new title or new
      // tags need the passages indexed again, and then each is put back under a new number
      // with its vectors, never updated in place: a passage taken out of the full-text index
      // and put back under the same number cannot later be erased from it safely (in SQLite
      // 3.54, erasing it with secure-delete on, as an encrypting save does, breaks the index).
      const stale = current.filter((row) => row.title !== entity.title || row.tags !== tags);
      for (const row of stale) {
        const to = Number(renumberChunk.copy.run({ id: row.id, title: entity.title, tags }).lastInsertRowid);
        renumberChunk.vectors.run({ id: row.id, to });
        renumberChunk.remove.run(row.id);
        owners.notePassage(to, rowId);
        renumbered.push([row.id, to]);
      }
      return { chunks: passages.length, changed: false, rowId };
    }

    db.delete(chunks).where(eq(chunks.entityRowId, rowId)).run();
    for (const passage of passages) {
      const inserted = insertChunk.run({
        entityRowId: rowId,
        ordinal: passage.ordinal,
        title: entity.title,
        tags,
        heading: passage.heading,
        text: passage.text,
        page: passage.page,
        charStart: passage.charStart,
        charEnd: passage.charEnd,
        contentHash: passage.contentHash,
        indexVersion: INDEX_VERSION,
      });
      owners.notePassage(Number(inserted.lastInsertRowid), rowId);
    }
    return { chunks: passages.length, changed: true, rowId };
  });

  function upsertEntity(entity: IndexEntity): { chunks: number; changed: boolean } {
    renumbered = [];
    const write = () => upsert(entity);
    const { rowId, ...outcome } = ENCRYPTABLE_KINDS.has(entity.kind) ? erasing(write) : write();
    if (outcome.changed) forgetPassageCount(sqlite);
    if (outcome.changed) for (const listener of chunkListeners) listener(rowId);
    if (renumbered.length > 0) for (const listener of renumberListeners) listener(renumbered);
    return outcome;
  }

  function removeEntity(kind: string, entityId: string): void {
    const write = () =>
      db
        .delete(searchEntities)
        .where(and(eq(searchEntities.kind, kind), eq(searchEntities.entityId, entityId)))
        .run();
    if (ENCRYPTABLE_KINDS.has(kind)) erasing(write);
    else write();
    forgetPassageCount(sqlite);
  }

  return {
    upsert: upsertEntity,
    remove: removeEntity,
    onChunksChanged(listener) {
      chunkListeners.push(listener);
    },

    onChunksRenumbered(listener) {
      renumberListeners.push(listener);
    },
  };
}
