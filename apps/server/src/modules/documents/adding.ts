/**
 * Adding a document. Files arrive two ways, through an upload or through `ingestFile` for a
 * file already on disk, and both end in `commit`: check for a duplicate, move the staged
 * file into `documents/<id>/`, record it, and queue reading its text.
 *
 * A person's own file is left exactly where it was if anything goes wrong.
 */
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { DocumentDto } from "@outpost/shared";
import { asc, eq } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest } from "../../core/errors.ts";
import { assertMayOpen, READ_NO_FOLLOW, resolveInside, safeFileName } from "../../core/fs-safe.ts";
import { sha256File } from "../../core/hashing.ts";
import { newId } from "../../core/ids.ts";
import {
  assertContentMatches,
  defaultTitle,
  displayName,
  formatForName,
  isEpubHead,
  SUPPORTED_TYPES_TEXT,
} from "../../core/ingest/file-types.ts";
import {
  assertReadsBack,
  changedWhileRead,
  describeWriteError,
  discardPart,
  type FileIdentity,
  INCOMING_DIR,
  identityOf,
  isSameFile,
  leftWhereMoved,
  moveFile,
  moveOriginal,
  newPartPath,
  putBack,
  readHead,
  replacedSinceChecked,
  type StagedFile,
  tooLarge,
} from "../../core/ingest/staging.ts";
import type { JobRow } from "../../core/jobs.ts";
import { storageWriteStream } from "../../core/synced-write.ts";
import { documents } from "../../db/schema.ts";
import type { LocationRow } from "../storage/service.ts";
import type { DocumentReading } from "./reading.ts";
import { cleanTags, type DocumentTags } from "./tags.ts";
import { isDocxArchive, isEpubArchive } from "./zip.ts";

type DocumentRow = typeof documents.$inferSelect;

/** Said with a document added from a file that was to be moved, when the original was left where it was. */
const ORIGINAL_LEFT =
  "The original was left where it was, because it changed after it was copied: the library holds the version that was read, and the newer one is still at its old place.";

export const MAX_TITLE_LENGTH = 300;
const MAX_SOURCE_LENGTH = 1000;

export interface CommitOptions {
  title?: string;
  /** Where the file came from, in words. Recorded as the document's source. */
  source?: string | null;
  category?: string | null;
  tags?: string[];
  allowDuplicate?: boolean;
  /**
   * With a file recorded where it lies (`inPlace`): the folder holding it is one Outpost made
   * (a book's), so the file is Outpost's own and goes with its document. Without this, a file
   * recorded where it lay is the person's, and removing the document never deletes it.
   */
  inOutpostsFolder?: boolean;
}

export interface IngestInput extends CommitOptions {
  /** Absolute path of a file already on this machine. */
  sourcePath: string;
  /** Name to record and to derive the type from; `sourcePath` may be a temporary name. */
  originalName: string;
  /** Destination storage location; the default location when omitted. */
  locationId?: string;
  /** Move the file instead of copying it. A duplicate is never moved or removed. */
  move?: boolean;
  /**
   * Record the file where it is instead of taking it into a folder of its own. It must
   * already be inside the storage location given. Used for the chapters of a book, which
   * stay together in the book's folder.
   */
  inPlace?: boolean;
  /**
   * Which file the caller checked before asking (its device and file number, as bigints): the
   * file opened here must be that very one, or nothing is added. For a caller whose check says
   * more than the name can (every folder above the file an ordinary folder, as the Calibre
   * import's is), so a file or a folder swapped between that check and this open is refused.
   */
  checked?: { dev: bigint; ino: bigint };
}

export interface IngestOutcome {
  status: "created" | "duplicate";
  /** The new document, or the one already holding the same bytes. */
  document: DocumentDto;
  /** Anything the person should be told about their original, in words. */
  note?: string;
}

export const blankToNull = (value: string | null | undefined) => value?.trim() || null;

function notAnEpub(originalName: string): AppError {
  return new AppError(
    "unsupported",
    `"${originalName}" is named like an EPUB book, but it is not one (an EPUB is a zip archive that declares itself as "application/epub+zip"). Supported types: ${SUPPORTED_TYPES_TEXT}.`,
    { ext: "epub" },
  );
}

function notADocx(originalName: string): AppError {
  return new AppError(
    "unsupported",
    `"${originalName}" is named like a Word document, but it is not one (a .docx is a zip archive holding the document's parts). Supported types: ${SUPPORTED_TYPES_TEXT}.`,
    { ext: "docx" },
  );
}

export function createDocumentAdding(
  ctx: AppContext,
  deps: {
    requireRow: (id: string) => DocumentRow;
    changed: (id: string) => void;
    enqueueExtraction: (row: DocumentRow) => JobRow;
    tags: Pick<DocumentTags, "tagIdsOf" | "pruneTag" | "setTags">;
    reading: Pick<DocumentReading, "toDto" | "index">;
  },
) {
  const { db, sqlite } = ctx;
  const { storage } = ctx.services;
  const { requireRow, changed, enqueueExtraction } = deps;
  const { tagIdsOf, pruneTag, setTags } = deps.tags;
  const { toDto, index } = deps.reading;

  function uploadLocation(locationId?: string): LocationRow {
    const location = locationId ? storage.get(locationId) : storage.defaultFor("documents");
    if (!storage.isAvailable(location.id)) {
      throw new AppError(
        "storage_unavailable",
        storage.unavailableMessage(
          location,
          `"${location.name}" is not connected. Reconnect it or choose another storage location, then try again.`,
        ),
        { locationId: location.id },
      );
    }
    return location;
  }

  const findBySha = (sha256: string) =>
    db.select().from(documents).where(eq(documents.sha256, sha256)).orderBy(asc(documents.createdAt)).limit(1).get();

  /**
   * Commits run one at a time. Checking for a duplicate and inserting the row are
   * separated by file operations, and two copies of the same file arriving together
   * would otherwise both pass the check.
   */
  let commits: Promise<unknown> = Promise.resolve();
  function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
    const run = commits.then(task, task);
    commits = run.catch(() => undefined);
    return run;
  }

  async function commit(staged: StagedFile, options: CommitOptions): Promise<IngestOutcome> {
    const location = storage.get(staged.locationId);
    // A part file is Outpost's own and is cleaned up; a file being moved in is the
    // person's original and is left exactly where it was if anything goes wrong.
    const discard = () => (staged.owned ? discardPart(staged.partPath) : Promise.resolve());
    try {
      const tagList = cleanTags(options.tags ?? []);
      if (staged.format.type === "epub" && !isEpubHead(staged.head) && !(await isEpubArchive(staged.partPath))) {
        throw notAnEpub(staged.originalName);
      }
      if (staged.format.type === "docx" && !(await isDocxArchive(staged.partPath))) throw notADocx(staged.originalName);
      if (!options.allowDuplicate) {
        const existing = findBySha(staged.sha256);
        if (existing) {
          await discard();
          return { status: "duplicate", document: toDto(existing) };
        }
      }

      const id = newId();
      const fallbackName = `document.${staged.format.ext}`;
      let fileName = safeFileName(staged.originalName, fallbackName);
      if (!fileName.toLowerCase().endsWith(`.${staged.format.ext}`)) fileName = fallbackName;
      const relPath = staged.keepAt ?? `documents/${id}/${fileName}`;
      // Kept where it is, the file is the person's and is checked by its name as it is recorded; anything else is written here.
      const finalPath = staged.keepAt ? storage.resolve(location.id, relPath) : await storage.resolveChecked(location.id, relPath);
      const folder = path.dirname(finalPath);
      const now = Date.now();
      if (!staged.keepAt) await fs.promises.mkdir(folder, { recursive: true });
      let moved = false;
      let recorded = false;
      let note: string | undefined;
      const whereNow = `"${location.name}" (${relPath})`;
      try {
        if (!staged.keepAt) {
          // A person's own file is checked after the rename: anything else swapped in at the last moment goes
          // back to its old name if that is free, and is otherwise left where it is, with the person told where.
          if (staged.identity) {
            const { leftAtSource } = await moveOriginal(staged.partPath, finalPath, staged.identity, staged.originalName, whereNow, {
              sha256: staged.sha256,
              place: location,
            });
            if (leftAtSource) note = ORIGINAL_LEFT;
          } else await moveFile(staged.partPath, finalPath);
          moved = true;
        }
        sqlite.transaction(() => {
          db.insert(documents)
            .values({
              id,
              title: (blankToNull(options.title) ?? defaultTitle(staged.originalName)).slice(0, MAX_TITLE_LENGTH),
              originalName: staged.originalName,
              mime: staged.format.mime,
              ext: staged.format.ext,
              sizeBytes: staged.sizeBytes,
              sha256: staged.sha256,
              locationId: location.id,
              relPath,
              keptInPlace: staged.keepAt !== undefined && options.inOutpostsFolder !== true,
              category: blankToNull(options.category),
              source: blankToNull(options.source)?.slice(0, MAX_SOURCE_LENGTH) ?? null,
              extraction: "pending",
              createdAt: now,
              updatedAt: now,
            })
            .run();
          setTags(id, tagList);
        })();
        recorded = true;
        // Recorded where it lies, by name: the name must still be the file read once the record exists,
        // or a link swapped in after the last look would be what the record points at. A swap after this is
        // possible too: every read of a document's file refuses a link or anything that is not a file.
        if (staged.keepAt && staged.identity && !(await isSameFile(finalPath, staged.identity))) {
          throw changedWhileRead(staged.originalName);
        }
      } catch (error) {
        if (recorded) {
          const tagIds = tagIdsOf(id);
          sqlite.transaction(() => {
            db.delete(documents).where(eq(documents.id, id)).run();
            for (const tagId of tagIds) pruneTag.run({ id: tagId });
          })();
        }
        let failure = error;
        if (!staged.keepAt) {
          if (staged.owned) {
            // Outpost's own part file, moved or half copied: it is Outpost's to remove.
            await fs.promises.rm(finalPath, { force: true }).catch(() => undefined);
          } else if (moved && !(await putBack(finalPath, staged.partPath))) {
            // A moved-in original goes back to its own name, never over what is there now; if it cannot, it stays and the person is told where.
            failure = leftWhereMoved(staged.originalName, whereNow);
          }
          // The folder made for the document goes only if nothing is left in it: it may hold a person's file.
          await fs.promises.rmdir(folder).catch(() => undefined);
        }
        throw failure;
      }

      const row = requireRow(id);
      // Findable by title and tags straight away; the text follows when it has been read.
      index(row, []);
      enqueueExtraction(row);
      changed(id);
      return { status: "created", document: toDto(row), ...(note ? { note } : {}) };
    } catch (error) {
      await discard();
      throw describeWriteError(error, location.name);
    }
  }

  async function ingestFile(input: IngestInput): Promise<IngestOutcome> {
    const originalName = displayName(input.originalName);
    const format = formatForName(originalName);
    const location = uploadLocation(input.locationId);
    const source = path.resolve(input.sourcePath);
    // Opened once, never through a link, and everything below is read through this handle, so what is
    // checked and hashed is one file. What is then kept is chosen by name, so the name is checked again
    // after the file is moved or recorded (commit); a name swapped in between is not kept.
    // O_NONBLOCK: a pipe put in its place cannot hold up every other file waiting to be added.
    assertMayOpen(source);
    const handle = await fs.promises.open(source, READ_NO_FOLLOW).catch((error: unknown) => {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ELOOP" || code === "EMLINK")
        throw badRequest(`"${originalName}" is a link to somewhere else, so it was not added to the library.`);
      throw badRequest(`"${originalName}" could not be found, so it was not added to the library.`);
    });
    let stat: fs.Stats;
    let identity: FileIdentity;
    let head: Buffer;
    let sha256: string;
    let partPath: string | null = null;
    let sameDrive = false;
    try {
      stat = await handle.stat();
      identity = identityOf(await handle.stat({ bigint: true }));
      if (!stat.isFile()) throw badRequest(`"${originalName}" could not be found, so it was not added to the library.`);
      // What the caller checked is what is open: from here on everything is read through this handle.
      if (input.checked && (identity.dev !== input.checked.dev || identity.ino !== input.checked.ino))
        throw replacedSinceChecked(originalName);
      if (stat.size > ctx.config.maxUploadBytes) throw tooLarge(originalName, ctx.config.maxUploadBytes);

      head = await readHead(handle);
      assertContentMatches(format, head, stat.size <= head.length, originalName);
      if (format.type === "epub" && !isEpubHead(head) && !(await isEpubArchive({ handle, size: stat.size }))) throw notAnEpub(originalName);
      if (format.type === "docx" && !(await isDocxArchive({ handle, size: stat.size }))) throw notADocx(originalName);

      sha256 = await sha256File(handle);
      if (!input.allowDuplicate) {
        // Checked before copying so that re-importing a folder does not copy it all again.
        const existing = findBySha(sha256);
        if (existing) return { status: "duplicate", document: toDto(existing) };
      }

      if (!input.inPlace) {
        const incoming = await storage.resolveChecked(location.id, INCOMING_DIR);
        await fs.promises.mkdir(incoming, { recursive: true });
        sameDrive = (await fs.promises.stat(incoming)).dev === stat.dev;
        if (!(input.move && sameDrive)) {
          await storage.assertSpace(location.id, stat.size);
          partPath = await newPartPath(incoming);
          try {
            // In whole blocks to a network share, and on the disk before it is closed (`core/synced-write.ts`).
            await pipeline(
              handle.createReadStream({ start: 0, autoClose: false }),
              storageWriteStream(partPath, location, { flags: "wx", flush: true }),
            );
            const after = await handle.stat({ bigint: true });
            if (
              (await fs.promises.stat(partPath)).size !== stat.size ||
              after.size !== identity.size ||
              after.mtimeNs !== identity.mtimeNs
            ) {
              throw new AppError(
                "conflict",
                `"${originalName}" changed while it was being copied. Try again once it is no longer being written.`,
              );
            }
            // As the drive or share holds it: with "move", the original is deleted on the strength of this copy.
            await assertReadsBack(partPath, sha256, originalName, location.name);
          } catch (error) {
            await discardPart(partPath);
            throw describeWriteError(error, location.name);
          }
        }
      }
    } finally {
      await handle.close();
    }

    const facts = { locationId: location.id, originalName, format, sha256, sizeBytes: stat.size, head };
    if (partPath) {
      const outcome = await oneAtATime(() => commit({ ...facts, partPath: partPath!, owned: true }, input));
      if (!input.move || outcome.status !== "created") return outcome;
      // The original goes only while its name is still the file that was copied, unchanged: a newer version saved
      // over it during the copy is kept, and the person is told. Between this check and the unlink lies the same
      // small window as in `moveOriginal`, and for the same reasons it is left (see there).
      if (!(await isSameFile(source, identity))) return { ...outcome, note: ORIGINAL_LEFT };
      await fs.promises.unlink(source).catch(() => undefined);
      return outcome;
    }
    // Kept where it is, or moved by a rename: by its name, so the name must still be the file read.
    // Checked here and again once moved in or recorded, which is the check that cannot be raced.
    if (!(await isSameFile(source, identity))) throw changedWhileRead(originalName);
    if (input.inPlace) {
      const keepAt = path
        .relative(location.path, resolveInside(location.path, path.relative(location.path, source)))
        .split(path.sep)
        .join("/");
      if (!keepAt) throw badRequest(`"${originalName}" is not a file inside "${location.name}", so it cannot be recorded where it is.`);
      return oneAtATime(() => commit({ ...facts, partPath: source, owned: false, keepAt, identity }, input));
    }
    // A rename is instant and cannot half-finish, so the original goes straight in.
    return oneAtATime(() => commit({ ...facts, partPath: source, owned: false, identity }, input));
  }

  return { uploadLocation, oneAtATime, commit, ingestFile };
}
