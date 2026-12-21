/**
 * Changing pages: where a page goes among its siblings, and making, saving, moving,
 * duplicating, trashing, restoring and deleting one.
 *
 * Each change is one transaction, run by the service with `.immediate`, and writes
 * everything derived from the page's content (derived.ts) with it. Deleting is in two
 * steps: only `deletePermanently` removes rows and attachment files.
 */
import type { NoteChangedEvent, NoteDoc } from "@outpost/shared";
import { encryptedNoteArmor } from "@outpost/shared";
import { and, eq, sql } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { badRequest, conflict, notFound } from "../../core/errors.ts";
import { newId } from "../../core/ids.ts";
import { notes, noteTags } from "../../db/schema.ts";
import type { AttachmentStore } from "./attachments.ts";
import { attachmentHref, emptyDoc, extractLinks, sanitizeDoc } from "./content/index.ts";
import { CONTROL_CHARACTERS, cleanTags, type NoteDerived, tagKey, UNTITLED } from "./derived.ts";
import { needsRenumbering, positionBetween } from "./positions.ts";
import type { NoteReading } from "./reading.ts";
import type { AdoptNoteInput, CreateNoteInput, UpdateNoteInput } from "./service.ts";
import { BUILTIN_PREFIX, findBuiltinTemplate } from "./templates.ts";
import type { NoteVersions } from "./versions.ts";

type NoteRow = typeof notes.$inferSelect;

/** Titles are one line. Spaces are kept as typed: a save arrives while a title is still being written. */
const cleanTitle = (title: string): string => title.replace(CONTROL_CHARACTERS, " ");

interface SiblingRow {
  id: string;
  position: number;
}

export function createNoteWriting(
  ctx: AppContext,
  deps: {
    attachments: AttachmentStore;
    versions: NoteVersions;
    changed: (id: string, data?: NoteChangedEvent) => void;
    reading: Pick<NoteReading, "TREE_FIELDS" | "siblingsStatement" | "setPosition" | "childrenStatement" | "getRow" | "tagsOf" | "subtree">;
    derived: NoteDerived;
  },
) {
  const { db, sqlite } = ctx;
  const { search } = ctx.services;
  const { attachments, versions, changed } = deps;
  const { TREE_FIELDS, siblingsStatement, setPosition, childrenStatement, getRow, tagsOf, subtree } = deps.reading;
  const { pruneTag, setTags, derive, writeLinks, index, indexDescendants } = deps.derived;

  // ── Positions ─────────────────────────────────────────────────────────────

  /**
   * The position for a page among the children of `parentId`: last when `afterId` is
   * undefined, first when it is null, otherwise right after that sibling. `movingId` is
   * the page being placed, which must not count as its own neighbour.
   */
  function place(parentId: string | null, movingId: string | null, afterId: string | null | undefined): number {
    const siblings = siblingsStatement.all({ parentId, exceptId: movingId }) as SiblingRow[];
    let beforeIndex: number;
    if (afterId === undefined) beforeIndex = siblings.length - 1;
    else if (afterId === null) beforeIndex = -1;
    else {
      beforeIndex = siblings.findIndex((sibling) => sibling.id === afterId);
      if (beforeIndex < 0) throw badRequest("The page to put this one after is no longer in that place. Refresh and try again.");
    }
    if (needsRenumbering(siblings[beforeIndex]?.position, siblings[beforeIndex + 1]?.position)) {
      siblings.forEach((sibling, order) => {
        sibling.position = order + 1;
        setPosition.run(sibling.position, sibling.id);
      });
    }
    return positionBetween(siblings[beforeIndex]?.position, siblings[beforeIndex + 1]?.position);
  }

  /** A page that other pages can be put inside: it exists, is not in the trash and is not a template. */
  function assertParent(parentId: string): NoteRow {
    const parent = db.select().from(notes).where(eq(notes.id, parentId)).get();
    if (!parent) throw badRequest("The page this was meant to go inside no longer exists.");
    if (parent.trashedAt !== null) throw badRequest("That page is in the trash. Restore it before adding pages to it.");
    if (parent.isTemplate) throw badRequest("Templates cannot have sub-pages.");
    return parent;
  }

  // ── Writing ───────────────────────────────────────────────────────────────

  interface NewPage {
    parentId: string | null;
    position: number;
    title: string;
    icon: string | null;
    doc: NoteDoc;
    tags: string[];
    coverAttachmentId?: string | null;
    importKey?: string | null;
    /** The id to give it; a new one when absent. */
    id?: string;
  }

  /** Inserts a page with everything derived from its content. Call inside a transaction. */
  function insert(page: NewPage): string {
    const id = page.id ?? newId();
    const now = Date.now();
    db.insert(notes)
      .values({
        id,
        parentId: page.parentId,
        title: page.title,
        icon: page.icon,
        coverAttachmentId: page.coverAttachmentId ?? null,
        content: page.doc as unknown as Record<string, unknown>,
        ...derive(page.doc),
        position: page.position,
        importKey: page.importKey ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    if (page.tags.length > 0) setTags(id, page.tags);
    writeLinks(id, page.doc);
    index(getRow(id));
    return id;
  }

  function templateSource(templateId: string): { title: string; icon: string | null; content: unknown } {
    if (templateId.startsWith(BUILTIN_PREFIX)) {
      const builtin = findBuiltinTemplate(templateId);
      if (!builtin) throw notFound("Template");
      return builtin;
    }
    const row = db.select().from(notes).where(eq(notes.id, templateId)).get();
    if (!row?.isTemplate || row.trashedAt !== null) throw notFound("Template");
    return row;
  }

  const create = sqlite.transaction((input: CreateNoteInput = {}): { id: string; made: boolean } => {
    if (input.clientId) {
      const known = db.select({ id: notes.id }).from(notes).where(eq(notes.id, input.clientId)).get();
      if (known) return { id: known.id, made: false };
    }
    const template = input.templateId ? templateSource(input.templateId) : undefined;
    const after = input.afterId ? db.select().from(notes).where(eq(notes.id, input.afterId)).get() : undefined;
    if (input.afterId && !after) throw badRequest("The page to put this one after no longer exists. Refresh and try again.");

    const parentId = input.parentId !== undefined ? input.parentId : (after?.parentId ?? null);
    if (parentId) assertParent(parentId);

    const id = insert({
      parentId,
      position: place(parentId, null, input.afterId),
      title: cleanTitle(input.title ?? template?.title ?? ""),
      icon: input.icon !== undefined ? input.icon : (template?.icon ?? null),
      doc: sanitizeDoc(input.content ?? template?.content ?? emptyDoc()),
      tags: cleanTags(input.tags ?? []),
      importKey: input.importKey,
      id: input.clientId,
    });
    return { id, made: true };
  });

  const update = sqlite.transaction((id: string, patch: UpdateNoteInput): { row: NoteRow; dirty: boolean; treeChanged: boolean } => {
    const row = getRow(id);
    if (row.trashedAt !== null) throw conflict("This page is in the trash. Restore it before changing it.");
    if (patch.baseUpdatedAt !== undefined && row.updatedAt > patch.baseUpdatedAt) {
      throw conflict(
        "This page was changed somewhere else after you opened it, in another tab or on another device. Your changes were not saved over it; reload to see the newer version.",
        { current: { updatedAt: row.updatedAt, title: row.title } },
      );
    }

    const set: Partial<NoteRow> = {};
    let textChanged = false;
    let tagsChanged = false;

    if (patch.title !== undefined && cleanTitle(patch.title) !== row.title) set.title = cleanTitle(patch.title);
    if (patch.icon !== undefined && patch.icon !== row.icon) set.icon = patch.icon;

    let doc: NoteDoc | undefined;
    if (patch.content !== undefined) {
      doc = sanitizeDoc(patch.content);
      // Both sides went through the same sanitiser, so equal documents serialise equally.
      if (JSON.stringify(doc) !== JSON.stringify(row.content)) {
        const wasEncrypted = encryptedNoteArmor(row.content) !== null;
        const willBeEncrypted = encryptedNoteArmor(doc) !== null;
        if (patch.guardEncryption && (wasEncrypted || willBeEncrypted)) {
          // Putting ciphertext in place of text, or the other way round, replaces the
          // whole page. It is only done on top of the version the person was looking at.
          if (patch.baseUpdatedAt === undefined) {
            throw badRequest("An encrypted page can only be saved over the version it was made from. Reload the page and try again.");
          }
          if (wasEncrypted && !willBeEncrypted && patch.removeEncryption !== true) {
            throw conflict(
              "This page is encrypted. What was sent would have replaced it with text that is not, so it was not saved. Reload the page.",
            );
          }
        }
        if (willBeEncrypted && row.isTemplate && patch.isTemplate !== false) {
          throw badRequest("A template cannot be encrypted: every page made from it would start as text nobody can read.");
        }
        const derived = derive(doc);
        textChanged = derived.contentHash !== row.contentHash;
        Object.assign(set, { content: doc, ...derived });
      } else {
        doc = undefined;
      }
    }

    if (patch.coverAttachmentId !== undefined && patch.coverAttachmentId !== row.coverAttachmentId) {
      if (patch.coverAttachmentId !== null) {
        const cover = attachments.find(patch.coverAttachmentId);
        if (!cover) throw badRequest("That cover picture no longer exists. Upload it again.");
        if (!attachments.isImage(cover)) throw badRequest("A page cover has to be a picture.");
      }
      set.coverAttachmentId = patch.coverAttachmentId;
    }

    if (patch.isTemplate !== undefined && patch.isTemplate !== row.isTemplate) {
      if (patch.isTemplate && encryptedNoteArmor(patch.content !== undefined ? sanitizeDoc(patch.content) : row.content) !== null) {
        throw conflict("An encrypted page cannot be a template: every page made from it would start as text nobody can read.");
      }
      if (patch.isTemplate) {
        // A template is a single page outside the tree; sub-pages would be left hanging.
        if (childrenStatement.all(id).length > 0) {
          throw conflict("This page has sub-pages. Move them somewhere else before turning it into a template.");
        }
        Object.assign(set, { isTemplate: true, parentId: null, isFavorite: false });
      } else {
        Object.assign(set, { isTemplate: false, parentId: null, position: place(null, id, undefined) });
      }
    }

    if (patch.tags !== undefined) {
      const next = cleanTags(patch.tags);
      // The same tags in another order or capitalisation are not a change.
      const keys = (names: string[]) => names.map(tagKey).sort().join("\n");
      if (keys(next) !== keys(tagsOf(id))) {
        setTags(id, next);
        tagsChanged = true;
      }
    }

    // Starring a page is not an edit of the page: it must not make an open editor think
    // someone else changed the text, so it leaves `updatedAt` alone.
    const touched = Object.keys(set).length > 0 || tagsChanged;
    if (touched) set.updatedAt = Math.max(Date.now(), row.updatedAt + 1);
    if (patch.isFavorite !== undefined && patch.isFavorite !== row.isFavorite && set.isTemplate !== true) {
      set.isFavorite = patch.isFavorite;
    }
    if (Object.keys(set).length === 0) return { row, dirty: false, treeChanged: false };
    // What a row of the tree of pages shows besides `updatedAt`, and whether the page is in the tree at all.
    const treeChanged = TREE_FIELDS.some((field) => field in set);

    // What the page said before this save is kept as an earlier version, except plain
    // text of a page that is now being encrypted: that, and every plain version before
    // it, is erased, so an encrypted page keeps ciphertext versions only.
    if (set.content !== undefined || set.title !== undefined) {
      const encrypting = set.content !== undefined && encryptedNoteArmor(set.content) !== null;
      if (encrypting) versions.dropPlain(id);
      if (!encrypting || encryptedNoteArmor(row.content) !== null) versions.keep(row);
    }

    db.update(notes).set(set).where(eq(notes.id, id)).run();
    const next = getRow(id);
    if (doc) writeLinks(id, doc);
    if (touched) index(next, { textChanged });
    // Sub-pages show this page's title in their search entry.
    if (set.title !== undefined) indexDescendants(id);
    return { row: next, dirty: true, treeChanged };
  });

  const move = sqlite.transaction((id: string, target: { parentId: string | null; afterId?: string | null }): void => {
    const row = getRow(id);
    if (row.trashedAt !== null) throw conflict("This page is in the trash. Restore it before moving it.");
    if (row.isTemplate) throw conflict("Templates are kept outside the page tree and cannot be moved into it.");

    if (target.parentId) {
      assertParent(target.parentId);
      const inside = target.parentId === id || subtree(id).some((entry) => entry.id === target.parentId);
      if (inside) throw badRequest("A page cannot be moved inside itself or one of its own sub-pages.");
    }
    if (target.afterId === id) throw badRequest("A page cannot be placed after itself.");

    const position = place(target.parentId, id, target.afterId);
    db.update(notes).set({ parentId: target.parentId, position }).where(eq(notes.id, id)).run();
    if (target.parentId !== row.parentId) {
      // The breadcrumb path of the page and everything under it has changed.
      index(getRow(id));
      indexDescendants(id);
    }
  });

  const duplicate = sqlite.transaction((id: string, withChildren: boolean): string => {
    const row = getRow(id);
    if (row.trashedAt !== null) throw conflict("This page is in the trash. Restore it before duplicating it.");

    const copy = (source: NoteRow, parentId: string | null, position: number, title: string): string =>
      insert({
        parentId,
        position,
        title,
        icon: source.icon,
        doc: source.content as unknown as NoteDoc,
        tags: tagsOf(source.id),
        coverAttachmentId: source.coverAttachmentId,
      });

    // A copy of a template is an ordinary page; making more templates is a deliberate act.
    const parentId = row.isTemplate ? null : row.parentId;
    const position = row.isTemplate ? place(null, null, undefined) : place(parentId, null, row.id);
    const copyId = copy(row, parentId, position, `${row.title.trim() || UNTITLED} (copy)`);

    if (withChildren) {
      const pending: Array<{ sourceId: string; copyId: string }> = [{ sourceId: id, copyId }];
      while (pending.length > 0) {
        const current = pending.pop()!;
        const children = db
          .select()
          .from(notes)
          .where(and(eq(notes.parentId, current.sourceId), sql`${notes.trashedAt} IS NULL`, eq(notes.isTemplate, false)))
          .all();
        for (const child of children) {
          pending.push({ sourceId: child.id, copyId: copy(child, current.copyId, child.position, child.title) });
        }
      }
    }
    return copyId;
  });

  const latestTrashedStatement = sqlite.prepare(`SELECT max(trashed_at) AS latest FROM notes`);
  const markTrashed = sqlite.prepare(`UPDATE notes SET trashed_at = ? WHERE id = ?`);
  const unmarkTrashed = sqlite.prepare(`UPDATE notes SET trashed_at = NULL WHERE id = ?`);

  const trash = sqlite.transaction((id: string): string[] => {
    const row = getRow(id);
    if (row.trashedAt !== null) return [];
    // Sub-pages already in the trash keep their own time, so they stay there when this
    // page is restored. A time later than any other keeps each trip to the trash apart.
    const latest = (latestTrashedStatement.get() as { latest: number | null }).latest ?? 0;
    const trashedAt = Math.max(Date.now(), latest + 1);
    const ids = subtree(id)
      .filter((entry) => entry.trashedAt === null)
      .map((entry) => entry.id);
    for (const entryId of ids) {
      markTrashed.run(trashedAt, entryId);
      search.remove("note", entryId);
    }
    return ids;
  });

  const restore = sqlite.transaction((id: string): void => {
    const row = getRow(id);
    if (row.trashedAt === null) return;
    const batch = subtree(id).filter((entry) => entry.trashedAt === row.trashedAt);

    // Back to where it was if that place still exists; otherwise to the top level.
    const parent = row.parentId ? db.select().from(notes).where(eq(notes.id, row.parentId)).get() : undefined;
    const parentUsable = parent !== undefined && parent.trashedAt === null && !parent.isTemplate;
    for (const entry of batch) unmarkTrashed.run(entry.id);
    if (row.parentId && !parentUsable) {
      db.update(notes)
        .set({ parentId: null, position: place(null, id, undefined) })
        .where(eq(notes.id, id))
        .run();
    }
    for (const entry of batch) index(getRow(entry.id));
  });

  const referencesStatement = sqlite.prepare(`SELECT id FROM notes WHERE cover_attachment_id = @id OR instr(content, @href) > 0 LIMIT 5`);
  /** Pages (including ones in the trash, which can come back) that still use an attachment. */
  const referencesTo = (attachmentId: string): string[] =>
    (referencesStatement.all({ id: attachmentId, href: attachmentHref(attachmentId) }) as Array<{ id: string }>).map((row) => row.id);

  async function deletePermanently(id: string): Promise<{ deletedNotes: number; deletedAttachments: number }> {
    const candidates = new Set<string>();
    const ids = sqlite.transaction((): string[] => {
      const row = getRow(id);
      if (row.trashedAt === null) throw conflict("Move this page to the trash first. Only pages in the trash can be deleted for good.");
      const doomed = subtree(id)
        .filter((entry) => entry.trashedAt !== null)
        .map((entry) => entry.id);
      const ownedBy = sqlite.prepare(`SELECT id FROM attachments WHERE note_id = ?`);
      const release = sqlite.prepare(`UPDATE attachments SET note_id = NULL WHERE note_id = ?`);
      const orphan = sqlite.prepare(`UPDATE notes SET parent_id = NULL WHERE parent_id = ? AND trashed_at IS NULL`);
      for (const noteId of doomed) {
        const page = getRow(noteId);
        for (const attachmentId of extractLinks(page.content as unknown as NoteDoc).attachmentIds) candidates.add(attachmentId);
        if (page.coverAttachmentId) candidates.add(page.coverAttachmentId);
        for (const owned of ownedBy.all(noteId) as Array<{ id: string }>) candidates.add(owned.id);
        const tagIds = db.select({ tagId: noteTags.tagId }).from(noteTags).where(eq(noteTags.noteId, noteId)).all();
        release.run(noteId);
        // Cannot happen through this service, but a live page must never be left under a deleted one.
        orphan.run(noteId);
        search.remove("note", noteId);
        db.delete(notes).where(eq(notes.id, noteId)).run();
        for (const { tagId } of tagIds) pruneTag.run({ id: tagId });
      }
      return doomed;
    })();

    let deletedAttachments = 0;
    for (const attachmentId of candidates) {
      // Checked after the pages are gone, so only pages that remain can keep a file.
      if (!attachments.find(attachmentId) || referencesTo(attachmentId).length > 0) continue;
      await attachments.remove(attachmentId);
      deletedAttachments += 1;
    }
    changed(id);
    return { deletedNotes: ids.length, deletedAttachments };
  }

  const adopt = sqlite.transaction((input: AdoptNoteInput): string => {
    const id = input.id ?? newId();
    if (db.select({ id: notes.id }).from(notes).where(eq(notes.id, id)).get()) {
      throw conflict("A page with that id already exists, so the incoming page was not added over it.");
    }
    const isTemplate = input.isTemplate === true;
    // A template lives outside the tree.
    const parentId = isTemplate ? null : input.parentId;
    if (parentId) assertParent(parentId);
    if (input.coverAttachmentId) {
      const cover = attachments.find(input.coverAttachmentId);
      if (!cover || !attachments.isImage(cover)) throw badRequest("A page cover has to be a picture that is stored here.");
    }
    const doc = sanitizeDoc(input.content);
    const now = Date.now();
    const createdAt = Math.min(input.createdAt ?? now, now);
    db.insert(notes)
      .values({
        id,
        parentId,
        title: cleanTitle(input.title).slice(0, 300),
        icon: input.icon,
        coverAttachmentId: input.coverAttachmentId ?? null,
        content: doc as unknown as Record<string, unknown>,
        ...derive(doc),
        position: isTemplate ? 0 : place(parentId, null, input.afterId),
        isTemplate,
        isFavorite: !isTemplate && input.isFavorite === true,
        createdAt,
        updatedAt: Math.max(createdAt, Math.min(input.updatedAt ?? now, now)),
      })
      .run();
    const tagList = cleanTags(input.tags);
    if (tagList.length > 0) setTags(id, tagList);
    writeLinks(id, doc);
    index(getRow(id));
    return id;
  });

  return { create, update, move, duplicate, trash, restore, referencesTo, deletePermanently, adopt };
}
