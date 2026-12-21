/**
 * What the index holds, for the modules that have to ask: an item's passages, how many
 * there are, which entries no longer have their owner, and clearing up after "erase
 * everything". These are the only way another module reads or deletes the index's tables
 * (`search_entities`, `chunks` and the keyword indexes over them), so that their layout
 * can change here without a search through the rest of the server.
 */
import type { AppContext } from "../../core/context.ts";
import { yieldToEventLoop } from "../../core/event-loop.ts";

export interface SearchHeld<Passage> {
  /** The passages of one indexed thing in reading order, at most `limit`: all of them, or with `page` those of one page. */
  passagesOf(kind: string, entityId: string, options: { page?: number; limit: number }): Passage[];
  /** The ids of everything of one kind the index holds. */
  entityIds(kind: string): string[];
  /** The ids the index holds of one kind that are the `id` of no row in any of `ownerTables`. */
  orphans(kind: string, ownerTables: readonly string[]): string[];
  /** How many things of one kind the index holds. */
  entityCount(kind: string): number;
  /** How many passages the index holds, of every kind and every household. */
  passageCount(): number;
  /** Bytes of passage text, read a slice of the table at a time so requests keep being answered. */
  passageBytes(signal: AbortSignal): Promise<number>;
  /**
   * For "erase everything", inside its transaction: forgets everything of every kind but
   * those named, and of a kind named with a table, what is the `id` of no row left in
   * that table. Only the rows go: nothing is told to listeners, as nothing was.
   */
  eraseAllBut(kept: Record<string, string | null>): void;
  /**
   * Builds the keyword indexes again from the passages that are left. They keep the words
   * of a deleted passage in their own storage until their segments are merged, which
   * compacting does not do; built again, they hold none of what was erased.
   */
  rebuildKeywordIndexes(): void;
}

export function createSearchHeld<Passage>(
  ctx: Pick<AppContext, "sqlite">,
  getChunks: (chunkIds: number[]) => Passage[],
): SearchHeld<Passage> {
  const { sqlite } = ctx;
  return {
    passagesOf(kind, entityId, { page, limit }) {
      const ids = sqlite
        .prepare(
          `SELECT c.id AS id FROM chunks c JOIN search_entities e ON e.id = c.entity_row_id
           WHERE e.kind = ? AND e.entity_id = ?${page === undefined ? "" : " AND c.page = ?"} ORDER BY c.ordinal LIMIT ?`,
        )
        .pluck()
        .all(...(page === undefined ? [kind, entityId, limit] : [kind, entityId, page, limit])) as number[];
      return getChunks(ids);
    },

    entityIds: (kind) => sqlite.prepare("SELECT entity_id FROM search_entities WHERE kind = ?").pluck().all(kind) as string[],

    orphans(kind, ownerTables) {
      return sqlite
        .prepare(
          `SELECT entity_id FROM search_entities WHERE kind = ?${ownerTables.map((table) => ` AND entity_id NOT IN (SELECT id FROM ${table})`).join("")}`,
        )
        .pluck()
        .all(kind) as string[];
    },

    entityCount: (kind) => sqlite.prepare("SELECT count(*) FROM search_entities WHERE kind = ?").pluck().get(kind) as number,

    passageCount: () => (sqlite.prepare("SELECT count(*) AS n FROM chunks").get() as { n: number }).n,

    async passageBytes(signal) {
      const range = sqlite.prepare("SELECT min(id) AS low, max(id) AS high FROM chunks").get() as {
        low: number | null;
        high: number | null;
      };
      if (range.low === null || range.high === null) return 0;
      const slice = sqlite.prepare(
        "SELECT coalesce(sum(length(CAST(text AS BLOB)) + length(CAST(title AS BLOB)) + length(CAST(heading AS BLOB)) + length(CAST(tags AS BLOB))), 0) AS bytes FROM chunks WHERE id BETWEEN ? AND ?",
      );
      let total = 0;
      for (let from = range.low; from <= range.high; from += 5000) {
        signal.throwIfAborted();
        total += (slice.get(from, from + 4999) as { bytes: number }).bytes;
        await yieldToEventLoop();
      }
      return total;
    },

    eraseAllBut(kept) {
      const kinds = Object.keys(kept);
      sqlite.prepare(`DELETE FROM search_entities WHERE kind NOT IN (${kinds.map(() => "?").join(", ")})`).run(...kinds);
      for (const [kind, table] of Object.entries(kept)) {
        if (table !== null)
          sqlite.prepare(`DELETE FROM search_entities WHERE kind = ? AND entity_id NOT IN (SELECT id FROM ${table})`).run(kind);
      }
    },

    rebuildKeywordIndexes() {
      sqlite.exec("INSERT INTO chunks_fts(chunks_fts) VALUES ('rebuild')");
      sqlite.exec("INSERT INTO chunks_words(chunks_words) VALUES ('rebuild')");
    },
  };
}
