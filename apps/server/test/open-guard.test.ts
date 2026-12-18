/**
 * The data folder's lock belongs to the process: opening `instance.lock` anywhere in it and
 * closing it again lets go of the lock (core/instance-lock.ts). The storage-location rule
 * keeps paths out of the data folder; a second name for the lock file inside a storage
 * location (a hard link) passes that rule, so everything that opens a file there by a call of
 * its own asks `assertMayOpen` first. Each reader here is given such a link, and the lock must
 * still be held, as another process sees it, afterwards.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import { assertMayOpen } from "../src/core/fs-safe.ts";
import { hashFile, sha256File } from "../src/core/hashing.ts";
import { type InstanceLock, LOCK_FILE, takeInstanceLock } from "../src/core/instance-lock.ts";
import { readSealedHeader } from "../src/modules/backup/sealed.ts";
import { readOrdinaryFile } from "../src/modules/calibre/scan.ts";
import { readZimUuid } from "../src/modules/kiwix/library.ts";
import { csvRecords } from "../src/modules/layers/adapters/csv.ts";
import { md5File } from "../src/modules/layers/adapters/geofabrik.ts";
import { blobs } from "../src/modules/layers/adapters/pbf.ts";
import { findDamage, restoreFromUndo, undoPathOf } from "../src/modules/maps/country-file-repair.ts";
import { LocalArchive } from "../src/modules/maps/pmtiles/reader.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const LOCK_MODULE = path.join(import.meta.dirname, "../src/core/instance-lock.ts");
const FS_SAFE_MODULE = path.join(import.meta.dirname, "../src/core/fs-safe.ts");
const REFUSED = /the lock Outpost keeps on its data folder/;

/** Whether another process finds `dataDir` taken, asked from a fresh process. */
function takenFromOutside(dataDir: string): boolean {
  const script = `import { folderInUse } from ${JSON.stringify(LOCK_MODULE)};
process.stdout.write(folderInUse(${JSON.stringify(dataDir)}) ? "taken" : "free");`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout === "taken";
}

async function drain(source: AsyncIterable<unknown>): Promise<void> {
  for await (const _ of source) break;
}

describe("the data folder's lock and a direct open of a second name for it", () => {
  let lock: InstanceLock | undefined;
  let app: TestApp | undefined;
  afterEach(async () => {
    lock?.release();
    lock = undefined;
    await app?.close();
    app = undefined;
  });

  /** A held data folder, and a folder beside it (as a storage location is) with a hard link to the lock in it. */
  function heldWithLink(name: string): { dataDir: string; link: string } {
    const dir = tempDir("outpost-open-guard-");
    const dataDir = path.join(dir, "data");
    lock = takeInstanceLock(dataDir);
    const library = path.join(dir, "library");
    fs.mkdirSync(library);
    const link = path.join(library, name);
    fs.linkSync(path.join(dataDir, LOCK_FILE), link);
    return { dataDir, link };
  }

  const readers: Array<[string, string, (file: string) => Promise<unknown>]> = [
    ["a checksum", "file.bin", (file) => sha256File(file)],
    ["a checksum read from the storage", "file.bin", (file) => hashFile(file, ["sha256", "md5"], { fromStorage: true })],
    ["Geofabrik's checksum of a country file", "country.osm.pbf", (file) => md5File(file)],
    ["the blocks of a country file", "country.osm.pbf", (file) => drain(blobs(file))],
    ["the damage check of a country file", "country.osm.pbf", (file) => findDamage(file, 1024)],
    ["the rows of a CSV file", "places.csv", (file) => drain(csvRecords(file))],
    ["a map archive", "region.pmtiles", (file) => LocalArchive.open(file)],
    ["a backup's header", "backup.outpost-backup", (file) => readSealedHeader(file)],
    ["a file of a Calibre library", "metadata.opf", (file) => readOrdinaryFile(path.dirname(file), path.basename(file), 1024 * 1024)],
  ];

  for (const [what, name, read] of readers) {
    it(`refuses it for ${what}, and the lock is still held`, async () => {
      const { dataDir, link } = heldWithLink(name);
      await expect(read(link)).rejects.toThrow(REFUSED);
      expect(takenFromOutside(dataDir)).toBe(true);
    });
  }

  it("says an archive that is the lock is no ZIM archive, without opening it", async () => {
    const { dataDir, link } = heldWithLink("wiki.zim");
    expect(await readZimUuid(link)).toBeUndefined();
    expect(takenFromOutside(dataDir)).toBe(true);
  });

  it("does not open it as the file a repair's undo is put back into, or as the undo itself", async () => {
    const { dataDir, link } = heldWithLink("country.osm.pbf");
    // An undo file as a repair leaves it, naming one stretch of the file to put back.
    fs.writeFileSync(undoPathOf(link), `OUTPOST-REPAIR-UNDO 1\n${JSON.stringify({ originalSize: 0, stretches: [[0, 1]] })}\nx`);
    await expect(restoreFromUndo(link)).rejects.toThrow(REFUSED);
    expect(takenFromOutside(dataDir)).toBe(true);
    fs.rmSync(undoPathOf(link));
    const other = path.join(path.dirname(link), "other.osm.pbf");
    fs.writeFileSync(other, "x");
    fs.linkSync(link, undoPathOf(other));
    await expect(restoreFromUndo(other)).rejects.toThrow(REFUSED);
    expect(takenFromOutside(dataDir)).toBe(true);
  });

  it("does not add it to the library as a document", async () => {
    const dir = tempDir("outpost-open-guard-");
    app = await createTestApp({ OUTPOST_LOG_LEVEL: "silent" }, dir);
    const dataDir = app.ctx.config.dataDir;
    const link = path.join(app.ctx.services.storage.getDefault().path, "notes.txt");
    fs.linkSync(path.join(dataDir, LOCK_FILE), link);
    await expect(app.ctx.services.documents.ingestFile({ sourcePath: link, originalName: "notes.txt" })).rejects.toThrow(REFUSED);
    expect((await app.api("GET", "/api/documents")).body.documents).toEqual([]);
    expect(takenFromOutside(dataDir)).toBe(true);
  });

  it("is refused in a worker thread started while the lock is held, as in the server's own", async () => {
    const { dataDir, link } = heldWithLink("scan.pdf");
    expect(() => assertMayOpen(link)).toThrow(REFUSED);
    const asked = (file: string) =>
      new Promise<string>((resolve, reject) => {
        const worker = new Worker(
          `const { parentPort, workerData } = require("node:worker_threads");
import(workerData.module).then((safe) => {
  try {
    safe.assertMayOpen(workerData.file);
    parentPort.postMessage("may open");
  } catch (error) {
    parentPort.postMessage(error.message);
  }
});`,
          { eval: true, workerData: { module: pathToFileURL(FS_SAFE_MODULE).href, file } },
        );
        worker.once("message", (message: string) => resolve(message));
        worker.once("error", reject);
      });
    expect(await asked(link)).toMatch(REFUSED);
    const ordinary = path.join(path.dirname(link), "ordinary.pdf");
    fs.writeFileSync(ordinary, "%PDF-");
    expect(await asked(ordinary)).toBe("may open");
    expect(takenFromOutside(dataDir)).toBe(true);
    // Let go of, it may be opened again by a worker started afterwards.
    lock?.release();
    lock = undefined;
    expect(await asked(link)).toBe("may open");
  });
});
