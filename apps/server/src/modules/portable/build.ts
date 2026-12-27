/**
 * Writing a drive: the job that makes or updates the folder on the drive, one step at a time.
 *
 * Outpost only writes inside the folder it was pointed at. The data the drive held before
 * an update is kept on the drive, never discarded, and nothing is put in place until it is
 * whole. What is to be written is worked out first, by `gather` (planning.ts).
 */
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { PortableFetchOutcome } from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { AppError } from "../../core/errors.ts";
import { statfs } from "../../core/free-space.ts";
import {
  assertMayOpen,
  CREATE_NEW_NO_FOLLOW,
  flushFile,
  openRegularFile,
  resolveInsideReal,
  sizeOnDisk,
  writeOwnFile,
} from "../../core/fs-safe.ts";
import type { HttpClient } from "../../core/http.ts";
import { newId } from "../../core/ids.ts";
import { type JobRun, PermanentJobError } from "../../core/jobs.ts";
import { RateLimiter } from "../../core/throttle.ts";
import { VERSION } from "../../core/version.ts";
import { fetchOffer } from "../maps/os-names/source.ts";
import { prepareDriveDatabase } from "./database.ts";
import { classifyFetchFailure, type FetchedItem, fetchOne, removeFetchedDuplicate, removePartial, writeFetchRecord } from "./fetch.ts";
import { fetchMapOne } from "./fetch-map.ts";
import { fetchNamesOne, readNamesIntoDrive } from "./fetch-names.ts";
import { linuxLauncher, macLauncher, PORTABLE_PLATFORMS, readme, windowsLauncher } from "./launchers.ts";
import {
  assertSameDrive,
  copyIntoPlace,
  DISCONNECTED,
  type DriveIdentity,
  type DriveManifest,
  type DriveRequest,
  deviceOf,
  driveIdentitySchema,
  earlierCopiesIn,
  type FileCopy,
  isCurrent,
  LOCATION_MARKER,
  MANIFEST,
  markerIdOf,
  NOT_THE_DRIVE,
  removeOwnTemporaries,
  requestSchema,
  reusable,
  WRITING_MARKER,
} from "./on-drive.ts";
import type { PortablePlanning } from "./planning.ts";
import { binaryName, ensureKiwix, ensureRuntime } from "./runtimes.ts";

export function createPortableBuild(
  ctx: AppContext,
  deps: { client: () => HttpClient; nodeVersion: string; planning: Pick<PortablePlanning, "resolveTarget" | "gather" | "libraryId"> },
) {
  const { config, jobs } = ctx;
  const { client, nodeVersion } = deps;
  const { resolveTarget, gather, libraryId } = deps.planning;

  async function build({ payload, signal, progress, job, log }: JobRun<DriveRequest>): Promise<Record<string, unknown>> {
    const request = requestSchema.parse(payload);
    // On every attempt, before anything is read or made there: is the folder still on the drive it was queued for?
    const recordedDrive = driveIdentitySchema.safeParse((payload as { drive?: unknown }).drive);
    if (!recordedDrive.success) {
      throw new PermanentJobError(
        "This write was queued by an earlier version of Outpost, which did not note which drive it was for, so it is not carried on. Nothing was written. Write the drive again.",
      );
    }
    let recorded: DriveIdentity = recordedDrive.data;
    await assertSameDrive(resolveTarget(request.targetPath), recorded);
    const gathered = await gather(request);
    // Again once the folder has been looked at, which takes a while on a large drive: it may have gone meanwhile.
    await assertSameDrive(gathered.target, recorded);
    if (gathered.problems.length > 0) throw new PermanentJobError(gathered.problems[0]!);
    if (gathered.manifest && !request.replaceExisting) {
      throw new PermanentJobError(
        "This folder is already an Outpost drive. Confirm that its notes and index may be replaced, then try again.",
      );
    }
    const { target } = gathered;
    const toFetch = gathered.fetchPlan.filter((item) => !item.alreadyOnDrive);
    const total = gathered.copies.reduce((sum, copy) => sum + copy.bytes, 0) + toFetch.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
    let done = 0;
    const step = (message: string) => progress({ current: done, total, message });

    // Only the drive's own folder is made, never a folder above it: a missing parent is a drive that is not there.
    await fs.promises.mkdir(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    // And once it is made, before anything is written in it. The device it is on now holds for the rest of this
    // attempt, checked again before each step that writes.
    const found = await assertSameDrive(target, recorded);
    const deviceNow = found.dev;
    const stillOnTheDrive = async () => {
      if (!fs.existsSync(target)) throw new PermanentJobError(DISCONNECTED, "storage_unavailable");
      if ((await deviceOf(target).catch(() => undefined)) !== deviceNow) throw new PermanentJobError(NOT_THE_DRIVE, "storage_unavailable");
      await assertSameDrive(target, recorded);
    };
    /** Makes a folder in the drive's folder, one level at a time below it: never the drive's folder or one above it. */
    const makeOnDrive = async (folder: string) => {
      const root = fs.realpathSync(target);
      const relative = path.relative(root, folder);
      if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error(`${folder} is not inside the drive's folder`);
      let at = root;
      for (const part of relative.split(path.sep).filter(Boolean)) {
        at = path.join(at, part);
        await fs.promises.mkdir(at).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "EEXIST") throw error;
        });
      }
    };
    /**
     * A place in the drive's folder, resolved before anything is made or written there: the folders on the way with
     * their links followed and held inside the drive, the last name as it is (a link left at it is replaced by a
     * write, never followed).
     */
    const onDrive = (...parts: string[]) => {
      const relative = path.join(...parts);
      return path.join(resolveInsideReal(target, path.dirname(relative)), path.basename(relative));
    };
    await removeOwnTemporaries(target);
    // Clearing took a moment: the drive is checked again before the first thing is written on it.
    await stillOnTheDrive();
    if (!gathered.manifest) await writeOwnFile(onDrive(WRITING_MARKER), `${JSON.stringify({ startedAt: Date.now() })}\n`);
    await makeOnDrive(onDrive("library"));
    // The drive's library marker, made first of all on a new drive: it tells this drive from any other when the write
    // is tried again, under whatever device number the drive comes back. A marker noted already is never replaced (it
    // was checked above); one is taken up only when none was noted and the device has just been found the same.
    const markerFile = onDrive("library", LOCATION_MARKER);
    let locationId: string;
    if (recorded.marker !== null) {
      locationId = recorded.marker;
    } else {
      const existing = await markerIdOf(target);
      locationId = existing ?? newId();
      if (existing === null)
        await writeOwnFile(markerFile, `${JSON.stringify({ id: locationId, name: "This drive", createdAt: Date.now() }, null, 2)}\n`);
      // Noted only if the folder is still on the drive's device now that the marker is there: a marker made on
      // whatever took the drive's place must never become the drive's identity, or Try again would refuse the drive.
      await stillOnTheDrive();
      recorded = { dev: recorded.dev, marker: locationId };
      jobs.annotate(job.id, { ...(payload as Record<string, unknown>), drive: recorded });
    }
    await fs.promises.rm(path.join(target, "data-incoming"), { recursive: true, force: true });

    // 1. Runtimes: the only step that may need the network, so it goes first.
    for (const { platform, label } of gathered.runtimes) {
      signal.throwIfAborted();
      step(`Getting the program that runs Outpost on ${label}`);
      const source = await ensureRuntime({
        dataDir: config.dataDir,
        version: nodeVersion,
        platform,
        http: client(),
        distBase: config.nodeDistUrl,
        signal,
      }).catch((error) => {
        throw error instanceof AppError ? new PermanentJobError(error.message) : error;
      });
      await stillOnTheDrive();
      const destination = onDrive("runtime", platform, binaryName(platform));
      await makeOnDrive(path.dirname(destination));
      if (!(await isCurrent({ from: source, to: destination, bytes: 0, label }))) await copyIntoPlace(source, destination, 0o755);
    }

    for (const item of gathered.reader) {
      if (!item.supported) continue;
      signal.throwIfAborted();
      step(`Getting the reader for reference collections on ${item.label}`);
      const source = await ensureKiwix({
        dataDir: config.dataDir,
        platform: item.platform,
        http: client(),
        distBase: config.kiwixDistUrl,
        signal,
      }).catch((error) => {
        throw error instanceof AppError ? new PermanentJobError(error.message) : error;
      });
      await stillOnTheDrive();
      const destination = onDrive("runtime", item.platform, "kiwix-serve");
      await makeOnDrive(path.dirname(destination));
      if (!(await isCurrent({ from: source, to: destination, bytes: 0, label: item.label })))
        await copyIntoPlace(source, destination, 0o755);
    }

    // 2. Files: the app, then content. Each is written to a temporary name and
    //    renamed, so an interrupted copy never leaves a half file under its real name.
    /** Road networks the drive holds already, as they are at home: moved into the new data folder, not copied again. */
    const reused: FileCopy[] = [];
    for (const copy of gathered.copies) {
      signal.throwIfAborted();
      if (await isCurrent(copy)) {
        done += copy.bytes;
        continue;
      }
      if (await reusable(copy)) {
        reused.push(copy);
        done += copy.bytes;
        continue;
      }
      step(`Copying ${copy.label}`);
      if ((await deviceOf(target).catch(() => undefined)) !== deviceNow) throw new PermanentJobError(NOT_THE_DRIVE, "storage_unavailable");
      const to = onDrive(path.relative(target, copy.to));
      await makeOnDrive(path.dirname(to));
      const partial = `${to}.part`;
      // Never written through a link put at the temporary name: anything there (Outpost's own, from an earlier try) goes first.
      await fs.promises.rm(partial, { force: true });
      const before = done;
      try {
        assertMayOpen(copy.from);
        await pipeline(
          copy.ownFile
            ? (await openRegularFile(copy.from)).handle.createReadStream({ highWaterMark: 1024 * 1024 })
            : fs.createReadStream(copy.from, { highWaterMark: 1024 * 1024 }),
          async function* (source) {
            for await (const chunk of source) {
              done += (chunk as Buffer).length;
              progress({ current: done, total, message: `Copying ${copy.label}` });
              yield chunk;
            }
          },
          (await fs.promises.open(partial, CREATE_NEW_NO_FOLLOW, 0o644)).createWriteStream(),
          { signal },
        );
        // On the drive before it takes its name, and so before the manifest says the drive is complete.
        await flushFile(partial);
        await fs.promises.rename(partial, to);
      } catch (error) {
        await fs.promises.rm(partial, { force: true });
        done = before;
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "EFBIG")
          throw new PermanentJobError(`"${copy.label}" is too large for this drive's format. Reformat the drive as exFAT and try again.`);
        if (code === "ENOSPC") throw new PermanentJobError("The drive is full. Free some space or choose less to take with you.");
        if (copy.ownFile && error instanceof AppError)
          throw new PermanentJobError(`"${copy.label}" was not copied. ${error.message}`, error.code);
        throw error;
      }
    }

    // 3. Catalogue entries got for the drive: downloaded straight onto it (`fetch.ts`). One that
    //    fails is reported, and the drive is made from the rest.
    const { library } = gathered;
    const wanted = new Set(gathered.fetchPlan.map((item) => item.entryId));
    // Partial downloads of what is no longer ticked are Outpost's own, and only take room.
    for (const [entryId, partial] of gathered.partials) {
      if (!wanted.has(entryId) || gathered.located.has(entryId)) await removePartial(library, partial.relPath);
    }
    const record = new Map(gathered.record.map((item) => [item.entryId, item]));
    // Got for the drive by an earlier write, and since got at home too and copied above with the collections: the
    // drive lists the copy, and the earlier download, where it is the very same file, would only take room
    // (`removeFetchedDuplicate` says when it goes; anything else at its name stays).
    const duplicatesRemoved: Array<{ title: string; relPath: string }> = [];
    for (const copied of gathered.copiedFiles) {
      const item = record.get(copied.entryId);
      if (!item) continue;
      signal.throwIfAborted();
      await stillOnTheDrive();
      const removed = await removeFetchedDuplicate(library, item, copied.relPath, signal).catch((error: unknown) => {
        if (signal.aborted) throw error;
        // Not read just now (a failing drive, say): it stays, and the next step says so if the drive has gone.
        log.warn({ entry: item.entryId, err: error }, "an earlier download on a portable drive could not be compared with its copy");
        return false;
      });
      if (!removed) continue;
      record.delete(item.entryId);
      gathered.located.delete(item.entryId);
      await writeFetchRecord(library, [...record.values()]);
      duplicatesRemoved.push({ title: item.title, relPath: item.relPath });
      progress({ stage: `Removed the earlier download of ${item.title}: the copy from home is the same file` });
    }
    const outcomes: PortableFetchOutcome[] = [];
    const lastAttempt = job.attempts >= job.maxAttempts;
    const limiter = new RateLimiter();
    limiter.setLimit(ctx.services.settings.get("downloads.rateLimitKbps") * 1000);
    for (const item of gathered.fetchPlan) {
      if (item.alreadyOnDrive) {
        outcomes.push({ entryId: item.entryId, title: item.title, state: "kept", bytes: item.bytes ?? 0 });
        continue;
      }
      signal.throwIfAborted();
      await stillOnTheDrive();
      const before = done;
      progress({ current: done, total, message: `Downloading ${item.title}`, stage: `Downloading ${item.title}` });
      const shared = {
        library,
        fileSystem: gathered.fileSystem,
        signal,
        throttle: (bytes: number) => limiter.take(bytes, signal),
        check: stillOnTheDrive,
        progress: (received: number, _total: number | null, message?: string) => progress({ current: before + received, total, message }),
        // On the drive's list before the download's note beside it goes.
        placed: async (item: FetchedItem) => {
          record.set(item.entryId, item);
          await writeFetchRecord(library, [...record.values()]);
        },
      };
      const map = gathered.mapsToFetch.get(item.entryId);
      const names = gathered.namesToFetch.get(item.entryId);
      try {
        const fetched = names
          ? await fetchNamesOne({
              ...shared,
              names,
              client: client(),
              // Ordnance Survey is asked what it offers now, because the person pressed Write.
              ...(names.source === "os" ? { offer: await fetchOffer(client(), { base: config.osDownloadsUrl, signal }) } : {}),
            })
          : map
            ? await fetchMapOne({
                ...shared,
                map,
                // Asked of the map source now, because the person pressed Write.
                plan: () =>
                  ctx.services.maps.regions.planOf(
                    map.part === "map" ? "vector" : "terrain",
                    { bbox: map.bbox, maxZoom: map.maxZoom },
                    signal,
                  ),
                fetcher: ctx.services.maps.extractFetcher,
              })
            : await fetchOne({
                ...shared,
                entry: ctx.services.catalog.getEntry(item.entryId)!,
                resolve: () => ctx.services.catalog.resolveForDownload(item.entryId, { record: false }),
                client: client(),
                allowedHosts: ctx.services.catalog.allowedHosts(),
              });
        gathered.located.set(fetched.entryId, fetched.relPath);
        done = before + fetched.sizeBytes;
        outcomes.push({ entryId: item.entryId, title: item.title, state: "fetched", bytes: fetched.sizeBytes });
      } catch (error) {
        if (signal.aborted || !fs.existsSync(target)) throw error;
        // A drive gone from under the download is not an item that failed: nothing more is written.
        await stillOnTheDrive();
        const failure = classifyFetchFailure(error);
        if (failure.kind === "retry" && !lastAttempt) throw failure.error;
        const message =
          failure.kind === "item"
            ? failure.message
            : "The connection kept failing. What was downloaded is kept on the drive: write the drive again to continue from there.";
        log.warn({ entry: item.entryId, err: error }, "a catalogue item could not be got for a portable drive");
        progress({ stage: `Could not get ${item.title}: ${message}` });
        outcomes.push({ entryId: item.entryId, title: item.title, state: "failed", bytes: 0, error: message });
        done = before + (item.bytes ?? 0);
      }
    }

    // 4. The database, narrowed to what is on the drive.
    signal.throwIfAborted();
    step("Writing notes and the library index");
    // Room for the database first: a drive filled by what was got for it says so, and keeps what it held.
    const databaseBytes = await sizeOnDisk(path.join(config.dataDir, "outpost.db"));
    const freeNow = await statfs(target).then(
      (stats) => stats.bavail * stats.bsize,
      () => null,
    );
    if (freeNow !== null && freeNow < databaseBytes + 16 * 1024 * 1024) throw Object.assign(new Error("no room"), { code: "ENOSPC" });
    await stillOnTheDrive();
    const incoming = onDrive("data-incoming");
    await makeOnDrive(incoming);
    const stagedDb = path.join(incoming, "outpost.db");
    await fs.promises.rm(stagedDb, { force: true });
    await ctx.services.database.copyTo(stagedDb);
    const summary = prepareDriveDatabase(stagedDb, {
      locationId,
      locationName: "This drive",
      locationPath: path.join(target, "library"),
      collectionIds: gathered.includedCollectionIds,
      documentIds: gathered.includedDocumentIds,
      roadNetworkIds: gathered.includedRoadIds,
      madeFrom: libraryId(),
      contacts: request.contacts !== "none",
      earlierVersions: request.driveEncrypted,
      // What was got for the drive, where it is on the drive now; and the list of it brought up to date.
      fetched: [...wanted].flatMap((entryId) => {
        const item = record.get(entryId);
        const at = gathered.located.get(entryId);
        return item && at ? [{ ...item, at }] : [];
      }),
      chunk: { size: ctx.services.settings.get("indexing.chunkSize"), overlap: ctx.services.settings.get("indexing.chunkOverlap") },
    });
    await writeFetchRecord(
      library,
      [...record.values()].flatMap((item) => {
        const at = gathered.located.get(item.entryId);
        return at ? [{ ...item, relPath: at }] : [];
      }),
    );
    // Place names got for the drive, by this write or an earlier one: read from their zips on the drive into the
    // drive's staged database, and no other (`fetch-names.ts`). One that cannot be read is said, and left out.
    const notRead = await readNamesIntoDrive({
      database: stagedDb,
      library,
      items: [...wanted].flatMap((entryId) => {
        const item = record.get(entryId);
        const at = gathered.located.get(entryId);
        return item && at && item.kind === "places" ? [{ ...item, at }] : [];
      }),
      signal,
      check: stillOnTheDrive,
      progress: (message) => progress({ current: done, total, message }),
    });
    for (const failure of notRead) {
      const outcome = outcomes.find((item) => item.entryId === failure.entryId);
      if (!outcome) continue;
      log.warn({ entry: failure.entryId, reason: failure.error }, "place names could not be read into a portable drive's database");
      progress({ stage: `Could not read ${outcome.title}: ${failure.error}` });
      Object.assign(outcome, { state: "failed", bytes: 0, error: failure.error });
      summary.collections -= 1;
    }

    // 5. Swap the data folder in. Whatever the drive held is kept beside it.
    const dataDir = path.join(target, "data");
    let setAside: string | undefined;
    if (fs.existsSync(dataDir)) {
      // Named for the second it was set aside; two updates within one second take the next free second.
      let at = Date.now();
      const named = () => path.join(target, `data-before-update-${new Date(at).toISOString().slice(0, 19).replace(/[:T]/g, "-")}`);
      while (fs.existsSync(named())) at += 1000;
      await fs.promises.rename(dataDir, named());
      setAside = path.basename(named());
    }
    // Every file of the new data folder on the drive before the folder takes its name.
    for (const name of await fs.promises.readdir(incoming, { recursive: true })) {
      const file = path.join(incoming, name);
      if ((await fs.promises.lstat(file)).isFile()) await flushFile(file);
    }
    await fs.promises.rename(incoming, dataDir);
    // Road networks the drive held already, unchanged at home: each moved from the data folder just set aside into
    // the new one, so that a file of hundreds of megabytes is neither written again nor kept twice. Outpost's own
    // file, built from map data; the earlier copy keeps everything a person wrote. One that cannot be moved is copied.
    for (const copy of reused) {
      signal.throwIfAborted();
      await stillOnTheDrive();
      const relative = path.relative(path.join(target, "data"), copy.reuse!);
      const to = onDrive("data", relative);
      await makeOnDrive(path.dirname(to));
      const from = setAside ? onDrive(setAside, relative) : undefined;
      const held = from ? await fs.promises.lstat(from).catch(() => undefined) : undefined;
      const moved =
        from !== undefined &&
        held?.isFile() === true &&
        (await fs.promises.rename(from, to).then(
          () => true,
          () => false,
        ));
      if (!moved) {
        step(`Copying ${copy.label}`);
        await copyIntoPlace(copy.from, to, 0o644);
      }
    }
    // Asked for before it started (the plan said so): Outpost's own earlier copies go, now that the new one is in place.
    // Only folders by their exact name, made by an update; nothing else on the drive is touched.
    const removedEarlier: string[] = [];
    if (gathered.removeEarlier) {
      for (const copy of await earlierCopiesIn(target)) {
        step("Removing the earlier copy of the drive's data");
        await fs.promises.rm(path.join(target, copy.name), { recursive: true, force: true });
        removedEarlier.push(copy.name);
      }
    }

    await stillOnTheDrive();
    // 6. Launchers, notes for the person holding the drive, and the manifest last:
    //    its presence is what marks the drive as complete.
    const now = new Date().toISOString();
    const hasKiwix = gathered.runtimes.some(({ platform }) =>
      fs.existsSync(path.join(target, "runtime", platform, platform.startsWith("win-") ? "kiwix-serve.exe" : "kiwix-serve")),
    );
    // Each written whole under a new name and put in place: never through a link someone left at the name.
    await writeOwnFile(onDrive("Start Outpost.command"), macLauncher, 0o755);
    await writeOwnFile(onDrive("start-outpost.sh"), linuxLauncher, 0o755);
    await writeOwnFile(onDrive("Start Outpost.bat"), windowsLauncher);
    const platforms = PORTABLE_PLATFORMS.filter((platform) => fs.existsSync(path.join(target, "runtime", platform, binaryName(platform))));
    await writeOwnFile(onDrive("README.txt"), readme({ version: VERSION, createdAt: now.slice(0, 10), platforms, hasKiwix }));
    const manifest: DriveManifest = {
      format: "outpost-portable",
      version: 1,
      appVersion: VERSION,
      nodeVersion,
      createdAt: gathered.manifest?.createdAt ?? now,
      updatedAt: now,
      platforms,
      locationId,
      contents: { ...summary, bytes: total },
      // Still on the drive: written now, or in an earlier copy of its data that this write did not remove.
      earlierVersions: summary.versions > 0 || (gathered.manifest?.earlierVersions === true && !gathered.removeEarlier),
    };
    await writeOwnFile(onDrive(MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
    await fs.promises.rm(path.join(target, WRITING_MARKER), { force: true });
    const failed = outcomes.filter((item) => item.state === "failed");
    progress({
      current: total,
      total,
      message: failed.length > 0 ? `Drive is ready, without ${failed.map((item) => item.title).join(", ")}` : "Drive is ready",
    });
    ctx.events.publish({ type: "portable.changed" });
    return { target, ...summary, platforms, bytes: total, removedEarlier, fetched: outcomes, duplicatesRemoved };
  }

  return { build };
}
