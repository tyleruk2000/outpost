/**
 * A merge's collections: copying a reference collection or a map from the drive.
 *
 * The file is copied beside the library's own, checked against the drive's checksum, and
 * never put over a file that is already there. Nothing on the drive is written.
 */
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { MergeItem } from "@outpost/shared";
import { z } from "zod";
import { badRequest } from "../../core/errors.ts";
import { assertMayOpen, placeWithoutReplacing, safeFileName } from "../../core/fs-safe.ts";
import { sha256File } from "../../core/hashing.ts";
import { storageWriteStream } from "../../core/synced-write.ts";
import { DriveGone, driveIsThere, type MergeRun } from "./apply-run.ts";
import { fileInside } from "./drive.ts";

const SUPPORTED_COLLECTIONS = ["zim", "map", "terrain"] as const;

const collectionMeta = z.object({
  zim: z
    .object({
      bookName: z.string().max(300),
      uuid: z.string().max(100),
      articleCount: z.number().int().nonnegative().optional(),
      flavour: z.string().max(100).optional(),
    })
    .optional(),
  map: z
    .object({
      bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
      minZoom: z.number().int().min(0).max(30),
      maxZoom: z.number().int().min(0).max(30),
      tileType: z.enum(["vector", "terrain"]),
      sourceBuild: z.string().max(100).optional(),
      format: z.enum(["pmtiles", "mbtiles"]),
    })
    .optional(),
});

export function collectionSteps(run: MergeRun) {
  const { collections, storage } = run.ctx.services;
  const { merge, signal, staged, drive, libraryRoot, record } = run;

  async function copyCollection(item: MergeItem, onBytes: (label: string) => void): Promise<void> {
    const row = staged.db
      .prepare(
        "SELECT kind, title, catalog_entry_id, description, category, language, publisher, license, attribution, version, rel_path, size_bytes, sha256, meta FROM collections WHERE id = ?",
      )
      .get(item.driveItemId) as Record<string, unknown> | undefined;
    const theirs = drive.collections.find((entry) => entry.id === item.driveItemId);
    if (!row || !theirs) throw badRequest("This collection's record could not be read from the drive.");
    const kind = SUPPORTED_COLLECTIONS.find((supported) => supported === theirs.kind);
    if (!kind || theirs.isBook) throw badRequest("A merge copies reference collections and maps only.");
    let meta: z.infer<typeof collectionMeta>;
    try {
      meta = collectionMeta.parse(JSON.parse(String(row.meta)));
    } catch {
      throw badRequest("Its record on the drive is incomplete, so it was not copied. Download it at home from Explore instead.");
    }
    const source = await fileInside(libraryRoot, theirs.relPath);
    if (!source && !driveIsThere(merge)) throw new DriveGone();
    if (!source) throw badRequest("Its file is not on the drive, so it was not copied.");

    const location = storage.getDefault();
    const fileName = safeFileName(path.basename(theirs.relPath.replaceAll("\\", "/")), `collection-${item.driveItemId}`);
    // The same folders a download uses: collections/zim, collections/maps, collections/terrain.
    const relPath = `collections/${kind === "map" ? "maps" : kind}/${fileName}`;
    const target = await storage.resolveChecked(location.id, relPath);
    if (fs.existsSync(target)) {
      throw badRequest(`A file named “${fileName}” is already in your library’s folder, so nothing was copied over it.`);
    }
    await storage.assertSpace(location.id, source.size);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    const partial = `${target}.part`;
    try {
      assertMayOpen(source.file);
      await pipeline(
        fs.createReadStream(source.file, { highWaterMark: 1024 * 1024 }),
        async function* (chunks) {
          for await (const chunk of chunks) {
            onBytes(`Copying ${theirs.title}`);
            yield chunk;
          }
        },
        // In whole blocks to a network share, and on the disk before it is checked (`core/synced-write.ts`).
        storageWriteStream(partial, location, { flags: "wx", flush: true }),
        { signal },
      );
      const expected = theirs.sha256?.toLowerCase() ?? null;
      // As the drive or share holds it, not as this device remembers writing it.
      const actual = await sha256File(partial, { signal, fromStorage: true });
      if (expected ? actual !== expected : (await sha256File(source.file, { signal })) !== actual) {
        throw badRequest("The copy does not match the file on the drive (or the drive’s checksum for it), so it was not kept.");
      }
      // Never over a file put there while this one was copied.
      await placeWithoutReplacing(partial, target).catch((error: NodeJS.ErrnoException) => {
        throw error.code === "EEXIST"
          ? badRequest(`A file named “${fileName}” is already in your library’s folder, so nothing was copied over it.`)
          : error;
      });
      const text = (value: unknown, max: number) => (typeof value === "string" && value ? value.slice(0, max) : null);
      const created = await collections.create({
        kind,
        title: theirs.title.trim() || fileName,
        locationId: location.id,
        relPath,
        catalogEntryId: theirs.catalogEntryId,
        description: text(row.description, 20_000),
        category: text(row.category, 200),
        language: text(row.language, 64),
        publisher: text(row.publisher, 300),
        license: text(row.license, 300),
        attribution: text(row.attribution, 2000),
        version: theirs.version,
        sizeBytes: source.size,
        sha256: actual,
        meta,
      });
      record({
        itemKey: item.key,
        kind: "collection",
        outcome: "added",
        title: created.title,
        message: "Copied from the drive and checked against its checksum.",
        driveItemId: item.driveItemId,
        homeItemId: created.id,
      });
    } catch (error) {
      // A ".part" that was already there (EEXIST from "wx") is not Outpost's to remove.
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") await fs.promises.rm(partial, { force: true });
      throw error;
    }
  }

  return { copyCollection };
}
