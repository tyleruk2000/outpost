/**
 * A document's tags: cleaning the names a person gives, reading them, and replacing them.
 *
 * The `tags` table is shared with notes, so a tag is dropped only when neither uses it.
 */
import { eq, inArray, sql } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { badRequest } from "../../core/errors.ts";
import { newId } from "../../core/ids.ts";
import { documentTags, tags } from "../../db/schema.ts";

const MAX_TAGS = 50;
const MAX_TAG_LENGTH = 50;

/** Tags are the same tag whatever their capitalisation: "Water" and "water". */
export const tagKey = (name: string) => name.normalize("NFC").toLowerCase();

/** Trims, drops blanks and repeats, and refuses names the tag list cannot hold. */
export function cleanTags(input: readonly string[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const raw of input) {
    const name = raw
      .normalize("NFC")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being removed
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!name || seen.has(tagKey(name))) continue;
    if (name.includes(",")) throw badRequest(`Tags cannot contain commas ("${name}"). Add each tag separately.`);
    if (name.length > MAX_TAG_LENGTH) {
      throw badRequest(`The tag "${name.slice(0, 20)}…" is too long. Keep tags to ${MAX_TAG_LENGTH} characters or fewer.`);
    }
    seen.add(tagKey(name));
    names.push(name);
  }
  if (names.length > MAX_TAGS) throw badRequest(`A document can have at most ${MAX_TAGS} tags.`);
  return names;
}

export type DocumentTags = ReturnType<typeof createDocumentTags>;

export function createDocumentTags(ctx: AppContext) {
  const { db, sqlite } = ctx;

  function tagNames(documentIds: string[]): Map<string, string[]> {
    const byDocument = new Map<string, string[]>();
    if (documentIds.length === 0) return byDocument;
    const rows = db
      .select({ documentId: documentTags.documentId, name: tags.name })
      .from(documentTags)
      .innerJoin(tags, eq(tags.id, documentTags.tagId))
      .where(inArray(documentTags.documentId, documentIds))
      .orderBy(sql`${tags.name} collate nocase`)
      .all();
    for (const row of rows) byDocument.set(row.documentId, [...(byDocument.get(row.documentId) ?? []), row.name]);
    return byDocument;
  }

  const tagIdsOf = (documentId: string) =>
    db
      .select({ tagId: documentTags.tagId })
      .from(documentTags)
      .where(eq(documentTags.documentId, documentId))
      .all()
      .map((row) => row.tagId);

  /**
   * Drops tags nothing uses any more, so a typo does not linger as a suggestion. The
   * table is shared with notes, hence the second check.
   */
  const pruneTag = sqlite.prepare(
    `DELETE FROM tags WHERE id = @id
       AND NOT EXISTS (SELECT 1 FROM document_tags WHERE tag_id = @id)
       AND NOT EXISTS (SELECT 1 FROM note_tags WHERE tag_id = @id)`,
  );

  /** Replaces a document's tags, creating any that do not exist. Call inside a transaction. */
  function setTags(documentId: string, names: string[]): void {
    const known = new Map(
      db
        .select()
        .from(tags)
        .all()
        .map((tag) => [tagKey(tag.name), tag.id]),
    );
    const before = tagIdsOf(documentId);
    const after = new Set<string>();
    db.delete(documentTags).where(eq(documentTags.documentId, documentId)).run();
    for (const name of names) {
      let tagId = known.get(tagKey(name));
      if (!tagId) {
        tagId = newId();
        db.insert(tags).values({ id: tagId, name, createdAt: Date.now() }).run();
        known.set(tagKey(name), tagId);
      }
      after.add(tagId);
      db.insert(documentTags).values({ documentId, tagId }).run();
    }
    for (const tagId of before) if (!after.has(tagId)) pruneTag.run({ id: tagId });
  }

  return { tagNames, tagIdsOf, pruneTag, setTags };
}
