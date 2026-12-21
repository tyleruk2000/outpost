/**
 * A merge's pages: adding one from the drive, updating, moving and trashing one at home.
 *
 * Each goes through the notes service, and each change is written with its line in the
 * record in one transaction (`together`). See apply.ts for the order they are done in.
 */
import type { MergeItem, NoteNodeJson } from "@outpost/shared";
import { AppError, badRequest } from "../../core/errors.ts";
import { newId } from "../../core/ids.ts";
import { CHANGED_SINCE, DriveGone, driveIsThere, type MergeRun, PREFIX, safeTags } from "./apply-run.ts";
import { GONE } from "./diff.ts";
import { currentPageHash, LIMITS, type PageState } from "./fingerprint.ts";

export function pageSteps(run: MergeRun) {
  const { sqlite } = run.ctx;
  const { notes } = run.ctx.services;
  const { merge, staged, drive, baseline, from, record, together } = run;
  const { allocated, attachmentIds, homePage, usablePage, resolvePage, resolveDocument, ensureAttachment } = run;

  /** A page's content from the drive, sanitised, with everything it points at pointing at home's copies. */
  async function contentOf(driveId: string): Promise<{ doc: unknown; missing: number }> {
    const row = staged.db.prepare(`SELECT content FROM notes WHERE id = ? AND length(content) <= ${LIMITS.pageBytes}`).get(driveId) as
      | { content: unknown }
      | undefined;
    if (typeof row?.content !== "string")
      throw new AppError("too_large", "This page is too large or could not be read, so it was left on the drive.");
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.content);
    } catch {
      throw badRequest("This page's content on the drive could not be read.");
    }
    // The same sanitiser as imports and the editor: only the page model's own nodes survive, to a bounded depth.
    const doc = notes.content.sanitizeDoc(parsed) as unknown as NoteNodeJson;
    let missing = 0;
    for (const id of notes.content.extractLinks(doc).attachmentIds.slice(0, 5000)) {
      if (!(await ensureAttachment(id))) missing += 1;
    }
    // One picture that cannot be copied is reported; a drive that has gone is a reason to stop.
    if (missing > 0 && !driveIsThere(merge)) throw new DriveGone();
    const mapHref = (href: string): string => {
      const target = notes.content.parseInAppHref(href);
      if (!target) return href;
      const [prefix, old, next] =
        target.type === "note"
          ? [PREFIX.note, target.noteId, resolvePage(target.noteId)]
          : target.type === "document"
            ? [PREFIX.document, target.documentId, resolveDocument(target.documentId)]
            : [PREFIX.attachment, target.attachmentId, attachmentIds.get(target.attachmentId) ?? null];
      return next && next !== old ? `${prefix}${next}${href.slice(prefix.length + old.length)}` : href;
    };
    const visit = (node: NoteNodeJson): void => {
      if (node.type === "pageLink" && typeof node.attrs?.noteId === "string") {
        node.attrs.noteId = resolvePage(node.attrs.noteId) ?? node.attrs.noteId;
      } else if (node.type === "documentEmbed" && typeof node.attrs?.documentId === "string") {
        node.attrs.documentId = resolveDocument(node.attrs.documentId) ?? node.attrs.documentId;
      } else if (node.type === "image" && typeof node.attrs?.src === "string") {
        node.attrs.src = mapHref(node.attrs.src);
      }
      for (const mark of node.marks ?? []) {
        if (mark.type === "link" && typeof mark.attrs?.href === "string") mark.attrs.href = mapHref(mark.attrs.href);
      }
      for (const child of node.content ?? []) visit(child);
    };
    visit(doc);
    return { doc, missing };
  }

  async function coverOf(page: PageState): Promise<string | null> {
    if (!page.coverAttachmentId) return null;
    const id = await ensureAttachment(page.coverAttachmentId);
    if (!id) return null;
    const row = sqlite.prepare("SELECT mime FROM attachments WHERE id = ?").get(id) as { mime: string } | undefined;
    return row?.mime.startsWith("image/") ? id : null;
  }

  const missingWords = (missing: number) =>
    missing > 0
      ? ` ${missing} picture${missing === 1 ? "" : "s"} or file${missing === 1 ? "" : "s"} in it could not be copied from the drive.`
      : "";

  const drivePage = (item: MergeItem): PageState => {
    const page = drive.pages.get(item.driveItemId);
    if (!page || page.hash === null) throw badRequest("This page could not be read from the drive.");
    return page;
  };

  async function createPage(item: MergeItem, options: { beside?: string } = {}): Promise<void> {
    const page = drivePage(item);
    const { doc, missing } = await contentOf(page.id);
    const cover = await coverOf(page);
    let parentId: string | null = null;
    let afterId: string | undefined;
    let note = "";
    let id: string;
    let title = page.title;
    if (options.beside) {
      // The drive's version of a page that also changed at home: a sibling, named for where it came from.
      const mine = homePage(options.beside);
      parentId = mine && usablePage(mine.parentId) ? mine.parentId : null;
      if (mine && mine.trashedAt === null && !mine.isTemplate && mine.parentId === parentId) afterId = mine.id;
      id = newId();
      title = `${page.title.trim() || "Untitled"} (${from})`.slice(0, 300);
    } else {
      const wanted = page.parentId ? resolvePage(page.parentId) : null;
      if (wanted && usablePage(wanted) && !homePage(wanted)?.isTemplate) parentId = wanted;
      else if (page.parentId) note = " The page it sat under is not at home, so it is at the top level.";
      id = allocated.get(page.id) ?? newId();
      if (homePage(id)) id = newId();
    }
    together(() => {
      const created = notes.adopt({
        id,
        parentId,
        afterId,
        title,
        icon: page.icon,
        content: doc,
        tags: safeTags(page.tags),
        coverAttachmentId: cover,
        isTemplate: page.isTemplate,
        isFavorite: options.beside ? false : page.isFavorite,
        // A copy beside home's page is a new page here; a page brought across keeps the dates it was written.
        createdAt: options.beside ? undefined : page.createdAt,
        updatedAt: options.beside ? undefined : page.updatedAt,
      });
      record({
        itemKey: item.key,
        kind: "page",
        outcome: options.beside ? "copied" : "added",
        title: created.title.trim() || "Untitled",
        message:
          (options.beside ? "Home’s version was kept; the drive’s version was added beside it." : "Added from the drive.") +
          note +
          missingWords(missing),
        driveItemId: page.id,
        homeItemId: created.id,
        driveHash: page.hash,
        homeHash: currentPageHash(sqlite, created.id),
      });
    });
  }

  async function updatePage(item: MergeItem): Promise<void> {
    const page = drivePage(item);
    const id = item.homeItemId!;
    const { doc, missing } = await contentOf(page.id);
    const cover = await coverOf(page);
    together(() => {
      const row = homePage(id);
      if (!row || row.trashedAt !== null || currentPageHash(sqlite, id) !== item.homeHash) {
        record({ itemKey: item.key, kind: "page", outcome: "skipped", title: item.title, message: CHANGED_SINCE, homeItemId: id });
        return;
      }
      const before = notes.get(id);
      notes.update(id, { title: page.title, icon: page.icon, content: doc, tags: safeTags(page.tags), coverAttachmentId: cover });
      record({
        itemKey: item.key,
        kind: "page",
        outcome: "updated",
        title: page.title.trim() || "Untitled",
        message: `Updated from the drive. The version from before is kept in this record.${missingWords(missing)}`,
        driveItemId: page.id,
        homeItemId: id,
        driveHash: page.hash,
        homeHash: currentPageHash(sqlite, id),
        undo: {
          type: "page",
          title: before.title,
          icon: before.icon,
          content: before.content,
          tags: before.tags,
          coverAttachmentId: before.coverAttachmentId,
        },
      });
    });
  }

  function movePage(item: MergeItem): void {
    const page = drive.pages.get(item.driveItemId);
    const id = item.homeItemId!;
    const row = homePage(id);
    const was = baseline?.pages.get(item.driveItemId);
    if (!page || !row || row.trashedAt !== null || !was || row.parentId !== was.parentId) {
      record({
        itemKey: item.key,
        kind: "page",
        outcome: "skipped",
        title: item.title,
        message: "It was moved or removed at home in the meantime, so it stays where it is.",
        homeItemId: id,
      });
      return;
    }
    const target = page.parentId ? resolvePage(page.parentId) : null;
    if (page.parentId && (!target || !usablePage(target))) {
      record({
        itemKey: item.key,
        kind: "page",
        outcome: "skipped",
        title: item.title,
        message: "The page it was moved under is not at home, so it stays where it is.",
        homeItemId: id,
      });
      return;
    }
    together(() => {
      notes.move(id, { parentId: target });
      record({
        itemKey: item.key,
        kind: "page",
        outcome: "moved",
        title: item.title,
        message: target ? "Moved as it was on the drive." : "Moved to the top level, as it was on the drive.",
        driveItemId: item.driveItemId,
        homeItemId: id,
        undo: { type: "move", parentId: row.parentId, movedTo: target },
      });
    });
  }

  function trashPage(item: MergeItem): void {
    const id = item.homeItemId!;
    together(() => {
      const row = homePage(id);
      if (!row || row.trashedAt !== null) {
        record({
          itemKey: item.key,
          kind: "page",
          outcome: "skipped",
          title: item.title,
          message: "It is no longer among your pages.",
          homeItemId: id,
          driveItemId: item.driveItemId,
          driveHash: GONE,
        });
        return;
      }
      if (currentPageHash(sqlite, id) !== item.homeHash) {
        record({ itemKey: item.key, kind: "page", outcome: "skipped", title: item.title, message: CHANGED_SINCE, homeItemId: id });
        return;
      }
      const went = notes.trash(id);
      record({
        itemKey: item.key,
        kind: "page",
        outcome: "trashed",
        title: item.title,
        message:
          went.length > 1
            ? `Moved to the trash with ${went.length - 1} sub-page${went.length === 2 ? "" : "s"}. Restore it from the trash in Notes, or undo this merge.`
            : "Moved to the trash. Restore it from the trash in Notes, or undo this merge.",
        driveItemId: item.driveItemId,
        homeItemId: id,
        driveHash: GONE,
        undo: { type: "trash" },
      });
      for (const member of item.members ?? []) {
        record({
          kind: "page",
          outcome: "trashed",
          title: item.title,
          message: "Went to the trash with the page above it.",
          driveItemId: member,
          driveHash: GONE,
        });
      }
    });
  }

  return { createPage, updatePage, movePage, trashPage };
}
