/**
 * Reading pages: the tree, one page with what is shown around it (its path, the pages
 * that link to it, its sub-pages and tags), and the statements the rest of the module
 * reads the tree with.
 */
import type { NoteDetail, NoteDoc, NoteRef, NoteSaveResult, NoteTreeItem } from "@outpost/shared";
import { encryptedNoteArmor } from "@outpost/shared";
import { eq } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { notFound } from "../../core/errors.ts";
import { notes } from "../../db/schema.ts";
import { attachmentHref } from "./content/index.ts";

type NoteRow = typeof notes.$inferSelect;

interface TreeRow {
  id: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  position: number;
  isFavorite: number;
  updatedAt: number;
}

export type NoteReading = ReturnType<typeof createNoteReading>;

export function createNoteReading(ctx: AppContext) {
  const { db, sqlite } = ctx;

  /** The columns a save can set that change a row of the tree, or put a page in or out of it (`updatedAt` apart). */
  const TREE_FIELDS = ["title", "icon", "parentId", "position", "isFavorite", "isTemplate"] as const satisfies ReadonlyArray<keyof NoteRow>;
  const TREE_COLUMNS = `id, parent_id AS parentId, title, icon, position, is_favorite AS isFavorite, updated_at AS updatedAt`;
  const LIST_COLUMNS = `id, parent_id AS parentId, title, icon, is_favorite AS isFavorite, updated_at AS updatedAt, last_viewed_at AS lastViewedAt`;
  /** Pages people see in the tree: not in the trash and not a template. */
  const VISIBLE = `trashed_at IS NULL AND is_template = 0`;

  const treeStatement = sqlite.prepare(`SELECT ${TREE_COLUMNS} FROM notes WHERE ${VISIBLE} ORDER BY parent_id, position, id`);

  const siblingsStatement = sqlite.prepare(
    `SELECT id, position FROM notes WHERE parent_id IS @parentId AND ${VISIBLE} AND id IS NOT @exceptId ORDER BY position, id`,
  );
  const setPosition = sqlite.prepare(`UPDATE notes SET position = ? WHERE id = ?`);

  /** The page and everything under it. UNION (not UNION ALL) so that damaged data with a loop still ends. */
  const subtreeStatement = sqlite.prepare(
    `WITH RECURSIVE sub(id) AS (
       SELECT id FROM notes WHERE id = ?
       UNION
       SELECT n.id FROM notes n JOIN sub ON n.parent_id = sub.id
     )
     SELECT n.id AS id, n.trashed_at AS trashedAt FROM sub JOIN notes n ON n.id = sub.id`,
  );

  /** Ancestors of a page, nearest first. The depth limit ends a loop in damaged data. */
  const ancestorsStatement = sqlite.prepare(
    `WITH RECURSIVE up(id, parent_id, title, icon, depth) AS (
       SELECT p.id, p.parent_id, p.title, p.icon, 1 FROM notes c JOIN notes p ON p.id = c.parent_id WHERE c.id = ?
       UNION ALL
       SELECT p.id, p.parent_id, p.title, p.icon, up.depth + 1 FROM up JOIN notes p ON p.id = up.parent_id WHERE up.depth < 200
     )
     SELECT id, title, icon FROM up ORDER BY depth`,
  );

  const backlinksStatement = sqlite.prepare(
    `SELECT n.id AS id, n.title AS title, n.icon AS icon
     FROM note_links l JOIN notes n ON n.id = l.source_id
     WHERE l.target_kind = 'note' AND l.target_id = @id AND n.id != @id AND n.trashed_at IS NULL
     ORDER BY n.title COLLATE NOCASE, n.id`,
  );

  const childrenStatement = sqlite.prepare(`SELECT id, title, icon FROM notes WHERE parent_id = ? AND ${VISIBLE} ORDER BY position, id`);

  const tagNamesStatement = sqlite.prepare(
    `SELECT t.name AS name FROM note_tags nt JOIN tags t ON t.id = nt.tag_id WHERE nt.note_id = ? ORDER BY t.name COLLATE NOCASE`,
  );

  function getRow(id: string): NoteRow {
    const row = db.select().from(notes).where(eq(notes.id, id)).get();
    if (!row) throw notFound("Page");
    return row;
  }

  const ancestors = (id: string): NoteRef[] => (ancestorsStatement.all(id) as NoteRef[]).reverse();
  const tagsOf = (id: string): string[] => (tagNamesStatement.all(id) as Array<{ name: string }>).map((row) => row.name);
  const subtree = (id: string) => subtreeStatement.all(id) as Array<{ id: string; trashedAt: number | null }>;

  function toTreeItem(row: TreeRow, childCount: number): NoteTreeItem {
    return {
      id: row.id,
      parentId: row.parentId,
      title: row.title,
      icon: row.icon,
      position: row.position,
      isFavorite: Boolean(row.isFavorite),
      childCount,
      updatedAt: row.updatedAt,
    };
  }

  function tree(): NoteTreeItem[] {
    // One indexed query, then one pass to count children: a few thousand pages cost a
    // few milliseconds, and the sidebar asks for this often.
    const rows = treeStatement.all() as TreeRow[];
    const counts = new Map<string, number>();
    for (const row of rows) if (row.parentId) counts.set(row.parentId, (counts.get(row.parentId) ?? 0) + 1);
    return rows.map((row) => toTreeItem(row, counts.get(row.id) ?? 0));
  }

  const treeItemStatement = sqlite.prepare(`SELECT ${TREE_COLUMNS} FROM notes WHERE id = ?`);
  function treeItem(id: string): NoteTreeItem {
    const row = treeItemStatement.get(id) as TreeRow;
    return toTreeItem(row, childrenStatement.all(id).length);
  }

  function toDetail(row: NoteRow): NoteDetail {
    return {
      id: row.id,
      parentId: row.parentId,
      title: row.title,
      icon: row.icon,
      content: row.content as unknown as NoteDoc,
      encrypted: encryptedNoteArmor(row.content) !== null,
      tags: tagsOf(row.id),
      isFavorite: row.isFavorite,
      isTemplate: row.isTemplate,
      position: row.position,
      coverAttachmentId: row.coverAttachmentId,
      coverUrl: row.coverAttachmentId ? attachmentHref(row.coverAttachmentId) : null,
      breadcrumbs: ancestors(row.id),
      backlinks: backlinksStatement.all({ id: row.id }) as NoteRef[],
      children: childrenStatement.all(row.id) as NoteRef[],
      trashedAt: row.trashedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      lastViewedAt: row.lastViewedAt,
    };
  }

  function toSaveResult(row: NoteRow): NoteSaveResult {
    return {
      id: row.id,
      title: row.title,
      icon: row.icon,
      updatedAt: row.updatedAt,
      tags: tagsOf(row.id),
      isFavorite: row.isFavorite,
      isTemplate: row.isTemplate,
      coverAttachmentId: row.coverAttachmentId,
      coverUrl: row.coverAttachmentId ? attachmentHref(row.coverAttachmentId) : null,
    };
  }

  return {
    TREE_FIELDS,
    LIST_COLUMNS,
    VISIBLE,
    siblingsStatement,
    setPosition,
    childrenStatement,
    getRow,
    ancestors,
    tagsOf,
    subtree,
    tree,
    treeItem,
    toDetail,
    toSaveResult,
  };
}
