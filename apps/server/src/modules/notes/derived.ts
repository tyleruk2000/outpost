/**
 * What is derived from a page whenever it changes, and never edited separately: its tags
 * in the shared tag list, the plain text and its hash, the links to other pages (which
 * is what backlinks are read from) and the page's entry in the search index.
 */
import type { NoteDoc } from "@outpost/shared";
import { encryptedNoteArmor } from "@outpost/shared";
import { eq } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { badRequest } from "../../core/errors.ts";
import { newId, sha256Hex } from "../../core/ids.ts";
import { noteLinks, type notes, noteTags, tags } from "../../db/schema.ts";
import { docToSections, docToText, extractLinks, noteHref } from "./content/index.ts";
import type { NoteReading } from "./reading.ts";

type NoteRow = typeof notes.$inferSelect;

const MAX_TAGS = 50;
const MAX_TAG_LENGTH = 50;
export const UNTITLED = "Untitled";

// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
export const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]+/g;

/** Tags are the same tag whatever their capitalisation; the documents module agrees. */
export const tagKey = (name: string) => name.normalize("NFC").toLowerCase();

/** Trims, drops blanks and repeats, and refuses names the shared tag list cannot hold. */
export function cleanTags(input: readonly string[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const raw of input) {
    const name = raw.normalize("NFC").replace(CONTROL_CHARACTERS, " ").replace(/\s+/g, " ").trim();
    if (!name || seen.has(tagKey(name))) continue;
    if (name.includes(",")) throw badRequest(`Tags cannot contain commas ("${name}"). Add each tag separately.`);
    if (name.length > MAX_TAG_LENGTH) {
      throw badRequest(`The tag "${name.slice(0, 20)}…" is too long. Keep tags to ${MAX_TAG_LENGTH} characters or fewer.`);
    }
    seen.add(tagKey(name));
    names.push(name);
  }
  if (names.length > MAX_TAGS) throw badRequest(`A page can have at most ${MAX_TAGS} tags.`);
  return names;
}

export type NoteDerived = ReturnType<typeof createNoteDerived>;

export function createNoteDerived(ctx: AppContext, reading: Pick<NoteReading, "getRow" | "ancestors" | "tagsOf" | "subtree">) {
  const { db, sqlite } = ctx;
  const { search } = ctx.services;
  const { getRow, ancestors, tagsOf, subtree } = reading;

  const pruneTag = sqlite.prepare(
    `DELETE FROM tags WHERE id = @id
       AND NOT EXISTS (SELECT 1 FROM document_tags WHERE tag_id = @id)
       AND NOT EXISTS (SELECT 1 FROM note_tags WHERE tag_id = @id)`,
  );

  /** Replaces a page's tags, creating any that do not exist yet. Call inside a transaction. */
  function setTags(noteId: string, names: string[]): void {
    const known = new Map(
      db
        .select()
        .from(tags)
        .all()
        .map((tag) => [tagKey(tag.name), tag.id]),
    );
    const before = db.select({ tagId: noteTags.tagId }).from(noteTags).where(eq(noteTags.noteId, noteId)).all();
    const after = new Set<string>();
    db.delete(noteTags).where(eq(noteTags.noteId, noteId)).run();
    for (const name of names) {
      let tagId = known.get(tagKey(name));
      if (!tagId) {
        tagId = newId();
        db.insert(tags).values({ id: tagId, name, createdAt: Date.now() }).run();
        known.set(tagKey(name), tagId);
      }
      after.add(tagId);
      db.insert(noteTags).values({ noteId, tagId }).run();
    }
    // A tag nothing uses any more is dropped, so a typo does not linger as a suggestion.
    for (const { tagId } of before) if (!after.has(tagId)) pruneTag.run({ id: tagId });
  }

  /**
   * An encrypted page (see `encryptedNoteArmor`) has no text the server can read. Its
   * ciphertext is kept out of everything derived from content, so no preview, search
   * passage or vector is ever made of it; the hash still changes when the message does.
   */
  function derive(doc: NoteDoc): { contentText: string; contentHash: string } {
    const armor = encryptedNoteArmor(doc);
    if (armor !== null) return { contentText: "", contentHash: sha256Hex(armor) };
    const contentText = docToText(doc);
    return { contentText, contentHash: sha256Hex(contentText) };
  }

  function writeLinks(noteId: string, doc: NoteDoc): void {
    const links = extractLinks(doc);
    db.delete(noteLinks).where(eq(noteLinks.sourceId, noteId)).run();
    for (const targetId of links.noteIds) {
      // A page that mentions itself is not a backlink.
      if (targetId !== noteId) db.insert(noteLinks).values({ sourceId: noteId, targetId, targetKind: "note" }).run();
    }
    for (const targetId of links.documentIds) {
      db.insert(noteLinks).values({ sourceId: noteId, targetId, targetKind: "document" }).run();
    }
  }

  /** Puts a page into the search index, or takes it out when it is in the trash or a template. */
  function index(row: NoteRow, options: { textChanged?: boolean } = {}): void {
    if (row.trashedAt !== null || row.isTemplate) {
      search.remove("note", row.id);
      return;
    }
    const entity = {
      kind: "note",
      entityId: row.id,
      title: row.title.trim() || UNTITLED,
      url: noteHref(row.id),
      subtitle:
        ancestors(row.id)
          .map((ancestor) => ancestor.title.trim() || UNTITLED)
          .join(" / ") || null,
      tags: tagsOf(row.id),
      // An encrypted page stays findable by its title and tags, which are not encrypted.
      sections: encryptedNoteArmor(row.content) !== null ? [] : docToSections(row.content as unknown as NoteDoc),
    };
    const result = search.upsert(entity);
    // The index compares passages by their text alone, so renaming a heading without
    // touching the text under it looks like "nothing changed" and the old heading
    // would stay searchable. Rebuilding the entry is the way to make it notice.
    if (options.textChanged && !result.changed) {
      search.remove("note", row.id);
      search.upsert(entity);
    }
  }

  /** Re-indexes everything under a page: their breadcrumb path is part of their search entry. */
  function indexDescendants(id: string): void {
    for (const entry of subtree(id)) {
      if (entry.id !== id && entry.trashedAt === null) index(getRow(entry.id));
    }
  }

  return { pruneTag, setTags, derive, writeLinks, index, indexDescendants };
}
