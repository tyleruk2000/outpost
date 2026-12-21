/**
 * The lists of repeaters a person holds: one row for each file brought in, with its
 * date, where it came from and how its columns were read.
 */
import {
  REPEATER_FORMAT_IDS,
  REPEATER_FORMAT_NAMES,
  type RepeaterFormatId,
  type RepeaterListDto,
  type RepeaterListFetch,
} from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { notFound } from "../../core/errors.ts";

/** Where a list is set aside while it is brought up to date. One import runs at a time, so one name is enough. */
const ASIDE = "repeaters_set_aside";

export interface ListRow {
  id: string;
  name: string;
  source: string;
  sourceUrl: string | null;
  format: string;
  mapping: string | null;
  fileName: string | null;
  dataDate: number;
  createdAt: number;
  updatedAt: number;
  count: number;
  editedCount: number;
  setAsideCount: number;
  fetched: string | null;
}

export function createRepeaterLists(sqlite: AppContext["sqlite"]) {
  const LIST_COLUMNS = `l.id AS id, l.name AS name, l.source AS source, l.source_url AS sourceUrl, l.format AS format,
    l.mapping AS mapping, l.file_name AS fileName, l.data_date AS dataDate, l.fetched AS fetched,
    l.created_at AS createdAt, l.updated_at AS updatedAt,
    (SELECT count(*) FROM repeaters r WHERE r.list_id = l.id AND r.removed_at IS NULL) AS count,
    (SELECT count(*) FROM repeaters r WHERE r.list_id = l.id AND r.removed_at IS NULL AND r.edited_at IS NOT NULL) AS editedCount,
    (SELECT count(*) FROM repeaters r WHERE r.list_id = l.id AND r.merged_into IS NOT NULL) AS setAsideCount`;

  /** What was recorded when Outpost fetched a list, if it is whole. */
  const fetchOf = (text: string | null): RepeaterListFetch | null => {
    if (!text) return null;
    try {
      const value = JSON.parse(text) as Partial<RepeaterListFetch> | null;
      if (!value || typeof value.sourceId !== "string" || typeof value.url !== "string" || typeof value.fetchedAt !== "number") return null;
      return {
        sourceId: value.sourceId,
        url: value.url,
        fetchedAt: value.fetchedAt,
        sizeBytes: typeof value.sizeBytes === "number" ? value.sizeBytes : 0,
        publisher: String(value.publisher ?? ""),
        termsUrl: String(value.termsUrl ?? ""),
        termsNote: String(value.termsNote ?? ""),
        termsRead: String(value.termsRead ?? ""),
        attribution: String(value.attribution ?? ""),
      };
    } catch {
      return null;
    }
  };

  const toListDto = (row: ListRow): RepeaterListDto => {
    const format = ((REPEATER_FORMAT_IDS as readonly string[]).includes(row.format) ? row.format : "csv") as RepeaterFormatId;
    return {
      id: row.id,
      name: row.name,
      source: row.source,
      sourceUrl: row.sourceUrl,
      format,
      formatName: REPEATER_FORMAT_NAMES[format],
      fileName: row.fileName,
      dataDate: row.dataDate,
      importedAt: row.createdAt,
      updatedAt: row.updatedAt,
      count: row.count,
      editedCount: row.editedCount,
      setAsideCount: row.setAsideCount,
      fetched: fetchOf(row.fetched),
    };
  };

  const listRows = () => sqlite.prepare(`SELECT ${LIST_COLUMNS} FROM repeater_lists l ORDER BY l.name COLLATE NOCASE`).all() as ListRow[];

  /**
   * Sets a list and its entries aside, exactly as they are, so that an update that
   * cannot be finished can be undone. `putBack` restores them in one step; `discard`
   * forgets the copy. The copy does not outlast the server: if the process is stopped
   * part-way through an update, what was written by then stays, and bringing the same
   * file in again completes it.
   */
  function setAside(listId: string): { putBack(): void; discard(): void } {
    sqlite.exec(`DROP TABLE IF EXISTS temp.${ASIDE}`);
    sqlite.prepare(`CREATE TEMP TABLE ${ASIDE} AS SELECT * FROM repeaters WHERE list_id = ?`).run(listId);
    const list = sqlite.prepare("SELECT * FROM repeater_lists WHERE id = ?").get(listId) as Record<string, unknown>;
    const columns = Object.keys(list).filter((column) => column !== "id");
    return {
      putBack: sqlite.transaction(() => {
        sqlite.prepare("DELETE FROM repeaters WHERE list_id = ?").run(listId);
        sqlite.prepare(`INSERT INTO repeaters SELECT * FROM temp.${ASIDE}`).run();
        // Changed where it stands: replacing the row would take its entries with it.
        sqlite
          .prepare(`UPDATE repeater_lists SET ${columns.map((column) => `"${column}" = @${column}`).join(", ")} WHERE id = @id`)
          .run(list);
      }),
      discard: () => sqlite.exec(`DROP TABLE IF EXISTS temp.${ASIDE}`),
    };
  }

  function listRow(id: string): ListRow {
    const row = sqlite.prepare(`SELECT ${LIST_COLUMNS} FROM repeater_lists l WHERE l.id = ?`).get(id) as ListRow | undefined;
    if (!row) throw notFound("That list of repeaters");
    return row;
  }

  return { toListDto, listRows, setAside, listRow };
}
