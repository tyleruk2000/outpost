/**
 * A file written into a storage location, or onto a drive a person named, goes through `core/synced-write.ts`
 * (`storageWriteStream`, or `copyIntoStorage` for a copy), which writes it in whole blocks where the place may be a
 * network share. On the first Raspberry Pi (a kernel with 16 KiB pages, a CIFS share) a write ending part-way
 * through a page left the rest of the page as zeros: a 2.29 GB country file in November, the 20 December 03:00
 * backup on the NAS (outpost-gbfa). Downloads were given whole blocks then; backups, moves and the rest were not.
 *
 * This reads every server source file and fails on a write stream or a file copy made anywhere else, unless the
 * file is listed below with what it writes and why that is never a storage location. A new writer either goes
 * through the helper or is added here with its reason.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const SRC = path.resolve(import.meta.dirname, "../src");
const HELPER = path.join("core", "synced-write.ts");

/** What writes or copies a file: `fs.createWriteStream`, a handle's `createWriteStream`, `syncedWriteStream`, `copyFile`, `cp`. */
const WRITER = /\b(?:createWriteStream|syncedWriteStream|copyFile|copyFileSync|cpSync)\s*\(|\.cp\s*\(/g;

/**
 * Files allowed to write without the helper: how many such calls each has, and why. Each writes in the data
 * directory, which is this device's own disk (docs/storage.md: a database on a network share can be corrupted),
 * or onto a portable drive, a removable drive plugged into this computer (docs/portable.md), never a share.
 */
const EXCEPTIONS: Record<string, { calls: number; why: string }> = {
  "modules/backup/archive.ts": { calls: 1, why: "the database out of a backup being checked, into a scratch file in the data directory" },
  "modules/backup/index.ts": { calls: 1, why: "a restore upload, into restore-pending in the data directory" },
  "modules/backup/restore.ts": { calls: 1, why: "a restore unpacked into restore-pending in the data directory" },
  "modules/board/files.ts": { calls: 1, why: "a file sent on the household board, into board/.incoming in the data directory" },
  "modules/imports/extract.ts": { calls: 1, why: "an import archive unpacked into staging in the data directory" },
  "modules/imports/index.ts": { calls: 1, why: "an import upload, into staging in the data directory" },
  "modules/imports/service.ts": { calls: 1, why: "an import file copied within staging in the data directory" },
  "modules/merge/drive.ts": { calls: 1, why: "a portable drive's database copied in to read, into the data directory" },
  "modules/notes/attachments.ts": { calls: 1, why: "a page attachment, into attachments/.incoming in the data directory" },
  "modules/portable/build.ts": { calls: 1, why: "a file copied onto a portable drive, a removable drive plugged in here" },
  "modules/portable/on-drive.ts": { calls: 1, why: "a program copied onto a portable drive, a removable drive plugged in here" },
  "modules/portable/runtimes.ts": { calls: 2, why: "Node and kiwix-serve archives, into the runtime cache in the data directory" },
  "modules/portable/tar.ts": { calls: 1, why: "a program unpacked from those archives, into the same cache" },
  "modules/propagation/p533/build.ts": { calls: 2, why: "the P.533 engine's sources and toolchain, built in the data directory" },
  "modules/update/index.ts": { calls: 3, why: "an update image, an upload of one, and the backup before an update, in data/update" },
  "modules/update/release.ts": { calls: 1, why: "an update image unpacked from its release, in data/update" },
};

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, found);
    else if (/\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name)) found.push(full);
  }
  return found;
}

/** The code of a file with its comments taken out, so that a writer named in a comment is not counted. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

test("every write into a storage location goes through core/synced-write.ts, and every exception is still there", () => {
  const found: Record<string, number> = {};
  for (const file of sourceFiles(SRC)) {
    const relative = path.relative(SRC, file).split(path.sep).join("/");
    if (relative === HELPER.split(path.sep).join("/")) continue;
    const calls = code(fs.readFileSync(file, "utf8")).match(WRITER)?.length ?? 0;
    if (calls > 0) found[relative] = calls;
  }
  const expected = Object.fromEntries(Object.entries(EXCEPTIONS).map(([file, { calls }]) => [file, calls]));
  // A file not listed writes without the helper; a listed file that no longer writes is to come off the list.
  expect(found).toEqual(expected);
});
