/**
 * The notes workspace: a tree of pages.
 *
 * A page's `content` (an editor document) is the source of truth. Everything else that
 * depends on it is derived here whenever it changes and never edited separately: the
 * plain text and its hash, the links to other pages (which is what backlinks are read
 * from) and the page's entry in the search index.
 *
 * Deleting is in two steps. "Delete" moves a page and its sub-pages to the trash, where
 * they keep everything and can be restored. Only an explicit permanent delete removes
 * rows and attachment files.
 *
 * This file holds what the rest of Outpost can ask of the workspace. Reading the tree and a
 * page is in `reading.ts`, what is derived from a page in `derived.ts`, every change to a
 * page in `writing.ts`, and the lists beside the tree in `lists.ts`.
 */
import type {
  AttachmentDto,
  NoteChangedEvent,
  NoteDetail,
  NoteListItem,
  NoteLookupItem,
  NoteSaveResult,
  NoteTemplate,
  NoteTreeItem,
  TrashedNote,
} from "@outpost/shared";
import { encryptedNoteArmor } from "@outpost/shared";
import { eq } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { conflict } from "../../core/errors.ts";
import { notes } from "../../db/schema.ts";
import type { AttachmentStore } from "./attachments.ts";
import * as content from "./content/index.ts";
import { createNoteDerived } from "./derived.ts";
import { createNoteLists } from "./lists.ts";
import { createNoteReading } from "./reading.ts";
import { createNoteVersions, type NoteVersions } from "./versions.ts";
import { createNoteWriting } from "./writing.ts";

export type NoteRow = typeof notes.$inferSelect;

export interface CreateNoteInput {
  parentId?: string | null;
  title?: string;
  icon?: string | null;
  content?: unknown;
  templateId?: string;
  /** Place the page right after this sibling. Without `parentId`, the sibling's parent is used. */
  afterId?: string;
  tags?: string[];
  /** Where an imported page came from; see `findByImportKey`. */
  importKey?: string;
  /**
   * The id the page is to have, made by the device that wrote it (a phone sending what it
   * held while out of reach). Sent again, it finds the page made the first time and makes
   * no second one, whatever has happened to that page since.
   */
  clientId?: string;
}

export interface UpdateNoteInput {
  title?: string;
  icon?: string | null;
  content?: unknown;
  tags?: string[];
  isFavorite?: boolean;
  coverAttachmentId?: string | null;
  isTemplate?: boolean;
  baseUpdatedAt?: number;
  /**
   * Has to be true for a save that replaces an encrypted page's content with content
   * that is not encrypted. Without it such a save is refused, so that an editor left
   * open from before the page was encrypted cannot put the old text back by accident.
   */
  removeEncryption?: boolean;
  /**
   * Set for saves that come from a browser. They may only put ciphertext in place of
   * text, or text in place of ciphertext, on top of the version named by
   * `baseUpdatedAt`, and the second only with `removeEncryption`. A merge or an import
   * replaces a page as the direct result of a person's choice and has its own check
   * that the page is the one they were shown.
   */
  guardEncryption?: boolean;
  /** The browser tab that saved, repeated in the `notes.changed` event (see `UpdateNoteBody.origin`). */
  origin?: string;
}

/** A page brought in whole from another library; see `NotesService.adopt`. */
export interface AdoptNoteInput {
  /** Keep this id when no page has it; the page is refused when one does. */
  id?: string;
  parentId: string | null;
  /** Place the page right after this sibling instead of last. */
  afterId?: string;
  title: string;
  icon: string | null;
  content: unknown;
  tags: string[];
  coverAttachmentId?: string | null;
  isTemplate?: boolean;
  isFavorite?: boolean;
  /** When the page was written where it came from. Dates in the future are brought back to now. */
  createdAt?: number;
  updatedAt?: number;
}

export interface NotesService {
  tree(): NoteTreeItem[];
  create(input?: CreateNoteInput): NoteDetail;
  /**
   * Adds a page that already exists in another library (a portable drive coming home),
   * keeping its id and dates where it can. The content goes through the same sanitiser
   * as every other page. Used by the merge module; nothing else should need it.
   */
  adopt(input: AdoptNoteInput): NoteDetail;
  /** `view: true` also records that the page was opened, for the list of recent pages. */
  get(id: string, options?: { view?: boolean }): NoteDetail;
  /** Applies a change. Throws 409 `conflict` when `baseUpdatedAt` is older than the stored page. */
  update(id: string, patch: UpdateNoteInput): NoteSaveResult;
  move(id: string, target: { parentId: string | null; afterId?: string | null }): NoteTreeItem;
  duplicate(id: string, options?: { withChildren?: boolean }): NoteDetail;
  /** Moves a page and its sub-pages to the trash. Returns the ids that went. */
  trash(id: string): string[];
  restore(id: string): NoteDetail;
  /** Deletes a page in the trash for good, with the attachments no other page uses. */
  deletePermanently(id: string): Promise<{ deletedNotes: number; deletedAttachments: number }>;
  listTrash(): TrashedNote[];
  recent(limit?: number): NoteListItem[];
  favorites(): NoteListItem[];
  templates(): NoteTemplate[];
  lookup(query: string, limit?: number): NoteLookupItem[];
  /** The page an importer created earlier from the same source, if it still exists. */
  findByImportKey(key: string): NoteDetail | undefined;
  setImportKey(id: string, key: string | null): void;
  /** For importers: copies a file from disk into the attachments, with the same checks as an upload. */
  createAttachmentFromFile(input: { sourcePath: string; filename: string; noteId?: string }): Promise<AttachmentDto>;
  /** Removes an attachment that no page uses any more. */
  deleteAttachment(id: string): Promise<void>;
  /** The stored row, for code in this module that needs more than the DTO. */
  getRow(id: string): NoteRow;
  /** Earlier versions of pages: listed, read and measured here; kept by `update`. */
  versions: Pick<NoteVersions, "list" | "get" | "space" | "adopt" | "remove">;
  /** Makes an earlier version the page's newest, keeping what it says now as a version. */
  restoreVersion(id: string, versionId: string, options: { baseUpdatedAt: number; origin?: string }): NoteSaveResult;
  /** Removes every earlier version of every page, erasing the space they took. */
  clearVersions(): number;
  /** Pure helpers for page documents (Markdown and HTML conversion, text, links). */
  content: typeof content;
}

declare module "../../core/context.ts" {
  interface Services {
    notes: NotesService;
  }
}

export function createNotesService(ctx: AppContext, attachments: AttachmentStore): NotesService {
  const { db } = ctx;
  const { search } = ctx.services;
  const versions = createNoteVersions(ctx);

  const changed = (id: string, data?: NoteChangedEvent) => ctx.events.publish({ type: "notes.changed", id, data });

  // ── Reading the tree ──────────────────────────────────────────────────────

  const reading = createNoteReading(ctx);
  const { getRow, tree, treeItem, toDetail, toSaveResult } = reading;

  // ── Derived data: tags, links, search ─────────────────────────────────────

  const derived = createNoteDerived(ctx, reading);

  // ── Positions and writing ─────────────────────────────────────────────────

  const { create, update, move, duplicate, trash, restore, referencesTo, deletePermanently, adopt } = createNoteWriting(ctx, {
    attachments,
    versions,
    changed,
    reading,
    derived,
  });

  // ── Lists ─────────────────────────────────────────────────────────────────

  const { listRows, recentStatement, favoritesStatement, listTrash, lookup, templates } = createNoteLists(ctx, reading);

  // ── The service ───────────────────────────────────────────────────────────

  const service: NotesService = {
    tree,
    getRow,
    content,
    versions,

    restoreVersion(id, versionId, options) {
      const version = versions.get(id, versionId);
      return service.update(id, {
        title: version.title,
        content: version.content,
        baseUpdatedAt: options.baseUpdatedAt,
        guardEncryption: true,
        origin: options.origin,
      });
    },

    clearVersions() {
      const cleared = search.scrubbing(() => versions.clear());
      if (cleared > 0) ctx.events.publish({ type: "notes.changed" });
      return cleared;
    },

    create(input) {
      const { id, made } = create.immediate(input);
      if (made) changed(id);
      return toDetail(getRow(id));
    },

    adopt(input) {
      const id = adopt.immediate(input);
      changed(id);
      return toDetail(getRow(id));
    },

    get(id, options = {}) {
      let row = getRow(id);
      if (options.view && row.trashedAt === null) {
        db.update(notes).set({ lastViewedAt: Date.now() }).where(eq(notes.id, id)).run();
        row = getRow(id);
      }
      return toDetail(row);
    },

    update(id, patch) {
      // A save that puts ciphertext in place of a page's text also erases that text from
      // the database file and the search index, rather than leaving it in freed space.
      const encrypting = patch.content !== undefined && encryptedNoteArmor(patch.content) !== null;
      const result = encrypting ? search.scrubbing(() => update.immediate(id, patch)) : update.immediate(id, patch);
      if (result.dirty) changed(id, { updatedAt: result.row.updatedAt, origin: patch.origin, treeChanged: result.treeChanged });
      return toSaveResult(result.row);
    },

    move(id, target) {
      move.immediate(id, target);
      changed(id);
      return treeItem(id);
    },

    duplicate(id, options = {}) {
      const copyId = duplicate.immediate(id, options.withChildren === true);
      changed(copyId);
      return toDetail(getRow(copyId));
    },

    trash(id) {
      const ids = trash.immediate(id);
      if (ids.length > 0) changed(id);
      return ids;
    },

    restore(id) {
      restore.immediate(id);
      changed(id);
      return toDetail(getRow(id));
    },

    deletePermanently,
    listTrash,
    lookup,
    templates,

    recent(limit = 20) {
      return listRows(recentStatement, limit);
    },

    favorites() {
      return listRows(favoritesStatement);
    },

    findByImportKey(key) {
      const row = db.select().from(notes).where(eq(notes.importKey, key)).orderBy(notes.createdAt).get();
      return row ? toDetail(row) : undefined;
    },

    setImportKey(id, key) {
      getRow(id);
      db.update(notes).set({ importKey: key }).where(eq(notes.id, id)).run();
    },

    async createAttachmentFromFile(input) {
      return attachments.toDto(await attachments.saveFile(input));
    },

    async deleteAttachment(id) {
      attachments.get(id);
      const users = referencesTo(id);
      if (users.length > 0) {
        // Duplicated pages share their pictures, so "I removed it from this page" is
        // not enough to know the file is unused.
        throw conflict("This file is still used on a page. Remove it from the page first.", { noteIds: users });
      }
      await attachments.remove(id);
    },
  };

  return service;
}
