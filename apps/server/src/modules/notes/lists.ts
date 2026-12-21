/**
 * The lists of pages beside the tree: recently opened, favourites, the trash, pages found
 * by the start of their title, and the templates a new page can be made from.
 */
import type { NoteListItem, NoteLookupItem, NoteRef, NoteTemplate, TrashedNote } from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { UNTITLED } from "./derived.ts";
import type { NoteReading } from "./reading.ts";
import { BUILTIN_TEMPLATES } from "./templates.ts";

const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");

export function createNoteLists(ctx: AppContext, reading: Pick<NoteReading, "LIST_COLUMNS" | "VISIBLE" | "ancestors" | "subtree">) {
  const { sqlite } = ctx;
  const { LIST_COLUMNS, VISIBLE, ancestors, subtree } = reading;

  const toListItem = (row: Omit<NoteListItem, "isFavorite"> & { isFavorite: number }): NoteListItem => ({
    ...row,
    isFavorite: Boolean(row.isFavorite),
  });

  const recentStatement = sqlite.prepare(
    `SELECT ${LIST_COLUMNS} FROM notes WHERE ${VISIBLE} AND last_viewed_at IS NOT NULL ORDER BY last_viewed_at DESC, id LIMIT ?`,
  );
  const favoritesStatement = sqlite.prepare(
    `SELECT ${LIST_COLUMNS} FROM notes WHERE ${VISIBLE} AND is_favorite = 1 ORDER BY title COLLATE NOCASE, id`,
  );
  // Only the page that was deleted is listed, not each sub-page that went with it.
  const trashStatement = sqlite.prepare(
    `SELECT n.id AS id, n.title AS title, n.icon AS icon, n.trashed_at AS trashedAt
     FROM notes n LEFT JOIN notes p ON p.id = n.parent_id
     WHERE n.trashed_at IS NOT NULL AND (p.id IS NULL OR p.trashed_at IS NULL OR p.trashed_at != n.trashed_at)
     ORDER BY n.trashed_at DESC, n.id`,
  );
  // Titles that start with what was typed come first, then the most recently edited.
  const lookupStatement = sqlite.prepare(
    `SELECT id, title, icon, updated_at AS updatedAt FROM notes
     WHERE ${VISIBLE} AND title LIKE @contains ESCAPE '\\'
     ORDER BY (title LIKE @prefix ESCAPE '\\') DESC, updated_at DESC, id
     LIMIT @limit`,
  );
  const ownTemplatesStatement = sqlite.prepare(
    `SELECT id, title, icon, content_text AS text FROM notes WHERE is_template = 1 AND trashed_at IS NULL ORDER BY title COLLATE NOCASE, id`,
  );

  const listRows = (statement: { all(...params: unknown[]): unknown[] }, ...params: unknown[]): NoteListItem[] =>
    (statement.all(...params) as Array<Omit<NoteListItem, "isFavorite"> & { isFavorite: number }>).map(toListItem);

  function listTrash(): TrashedNote[] {
    const rows = trashStatement.all() as Array<NoteRef & { trashedAt: number }>;
    return rows.map((row) => ({
      ...row,
      descendantCount: subtree(row.id).filter((entry) => entry.trashedAt === row.trashedAt).length - 1,
    }));
  }

  function lookup(query: string, limit = 10): NoteLookupItem[] {
    const q = query.trim();
    const rows = lookupStatement.all({ contains: `%${escapeLike(q)}%`, prefix: `${escapeLike(q)}%`, limit }) as Array<
      NoteRef & { updatedAt: number }
    >;
    return rows.map((row) => ({
      ...row,
      path: ancestors(row.id)
        .map((ancestor) => ancestor.title.trim() || UNTITLED)
        .join(" / "),
    }));
  }

  function templates(): NoteTemplate[] {
    const own = ownTemplatesStatement.all() as Array<NoteRef & { text: string }>;
    return [
      ...BUILTIN_TEMPLATES.map(({ id, title, icon, description, builtin }) => ({ id, title, icon, description, builtin })),
      ...own.map((row) => ({
        id: row.id,
        title: row.title,
        icon: row.icon,
        // The first words of the page say what a personal template is for.
        description: row.text.replace(/\s+/g, " ").trim().slice(0, 140),
        builtin: false,
      })),
    ];
  }

  return { listRows, recentStatement, favoritesStatement, listTrash, lookup, templates };
}
