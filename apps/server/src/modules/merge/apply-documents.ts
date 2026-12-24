/**
 * A merge's documents: copying one from the drive, updating its details, removing one at home.
 *
 * Each goes through the documents service, so a file from a drive is checked, hashed and
 * read like an upload. The file on the drive is only ever read.
 */
import type { MergeItem } from "@outpost/shared";
import { badRequest } from "../../core/errors.ts";
import { sha256File } from "../../core/hashing.ts";
import { CHANGED_SINCE, DriveGone, driveIsThere, type MergeRun, safeTags } from "./apply-run.ts";
import { GONE } from "./diff.ts";
import { fileInside } from "./drive.ts";
import { currentDocumentHash } from "./fingerprint.ts";

export function documentSteps(run: MergeRun) {
  const { sqlite } = run.ctx;
  const { documents } = run.ctx.services;
  const { merge, signal, drive, libraryRoot, record, documentIds } = run;

  async function addDocument(item: MergeItem): Promise<void> {
    const theirs = drive.documents.get(item.driveItemId);
    if (!theirs) throw badRequest("This document's record could not be read from the drive.");
    const source = await fileInside(libraryRoot, theirs.relPath);
    if (!source && !driveIsThere(merge)) throw new DriveGone();
    if (!source) throw badRequest("Its file is not on the drive, so it was not added.");
    if ((await sha256File(source.file, { signal })) !== theirs.sha256) {
      throw badRequest("The file on the drive does not match its checksum. It may be damaged, so it was not added.");
    }
    // Copies: the file on the drive is never moved, renamed or removed.
    const outcome = await documents.ingestFile({
      sourcePath: source.file,
      originalName: theirs.originalName,
      title: theirs.title,
      category: theirs.category,
      tags: safeTags(theirs.tags),
    });
    const id = outcome.document.id;
    documentIds.set(theirs.id, id);
    if (outcome.status === "duplicate") {
      record({
        itemKey: item.key,
        kind: "document",
        outcome: "already",
        title: outcome.document.title,
        message: "The same file is already in your library, so it was not copied again.",
        driveItemId: theirs.id,
        homeItemId: id,
        driveHash: theirs.hash,
        homeHash: currentDocumentHash(sqlite, id),
      });
      return;
    }
    if ((await sha256File(await documents.pathForReading(id), { signal })) !== theirs.sha256) {
      await documents.remove(id);
      documentIds.delete(theirs.id);
      throw badRequest("The copy did not match the file on the drive, so it was removed again. Try once more.");
    }
    if (theirs.description || theirs.author || theirs.source || theirs.language) {
      await documents.update(id, {
        description: theirs.description,
        author: theirs.author,
        source: theirs.source,
        language: theirs.language,
      });
    }
    record({
      itemKey: item.key,
      kind: "document",
      outcome: "added",
      title: outcome.document.title,
      message: "Copied from the drive and checked against its checksum.",
      driveItemId: theirs.id,
      homeItemId: id,
      driveHash: theirs.hash,
      homeHash: currentDocumentHash(sqlite, id),
    });
  }

  async function updateDocument(item: MergeItem): Promise<void> {
    const theirs = drive.documents.get(item.driveItemId);
    const id = item.homeItemId!;
    if (!theirs) throw badRequest("This document's record could not be read from the drive.");
    if (currentDocumentHash(sqlite, id) !== item.homeHash) {
      record({ itemKey: item.key, kind: "document", outcome: "skipped", title: item.title, message: CHANGED_SINCE, homeItemId: id });
      return;
    }
    const before = documents.get(id);
    await documents.update(id, {
      title: theirs.title.trim() || before.title,
      category: theirs.category,
      description: theirs.description,
      author: theirs.author,
      source: theirs.source,
      language: theirs.language,
      tags: safeTags(theirs.tags),
    });
    record({
      itemKey: item.key,
      kind: "document",
      outcome: "updated",
      title: theirs.title.trim() || before.title,
      message: "Its details were updated from the drive. What they were is kept in this record.",
      driveItemId: theirs.id,
      homeItemId: id,
      driveHash: theirs.hash,
      homeHash: currentDocumentHash(sqlite, id),
      undo: {
        type: "document",
        title: before.title,
        category: before.category,
        description: before.description,
        author: before.author,
        source: before.source,
        language: before.language,
        tags: before.tags,
      },
    });
  }

  async function removeDocument(item: MergeItem): Promise<void> {
    const id = item.homeItemId!;
    if (currentDocumentHash(sqlite, id) !== item.homeHash) {
      record({ itemKey: item.key, kind: "document", outcome: "skipped", title: item.title, message: CHANGED_SINCE, homeItemId: id });
      return;
    }
    const { fileKept } = await documents.remove(id);
    record({
      itemKey: item.key,
      kind: "document",
      outcome: "removed",
      title: item.title,
      // A file Outpost did not place (a book in a Calibre folder) is never deleted: only the record goes.
      message: fileKept
        ? "Removed from your library because you ticked it. Its file was left where it is, because Outpost did not put it there."
        : "Removed from your library, with its file, because you ticked it. This cannot be undone.",
      driveItemId: item.driveItemId,
      homeItemId: id,
      driveHash: GONE,
      ...(fileKept ? { undo: { type: "document", fileKept: true } } : {}),
    });
  }

  return { addDocument, updateDocument, removeDocument };
}
