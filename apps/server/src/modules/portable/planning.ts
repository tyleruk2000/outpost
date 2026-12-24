/**
 * Working out what a drive would hold before anything is written: which folder it may be,
 * what is to be copied or fetched, how much room that takes, and what stands in the way.
 *
 * `gather` is the one account of a request that both the plan shown to a person and the
 * job that writes the drive (build.ts) work from. Nothing here writes to the drive.
 */
import fs from "node:fs";
import path from "node:path";
import {
  FAT32_LIMIT,
  fat32CannotHoldWords,
  fat32MayNotHoldWords,
  formatBytes,
  OS_NAMES_DATASET,
  type PortableFetchableNames,
  type PortablePlan,
  type PortablePlanFetch,
  portableMapTitle,
  portableNamesTitle,
} from "@outpost/shared";
import { inArray } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest, conflict } from "../../core/errors.ts";
import { statfs } from "../../core/free-space.ts";
import { isInside, resolveInside, sizeOnDisk } from "../../core/fs-safe.ts";
import { COUNTRIES } from "../../core/geo/countries.ts";
import { newId } from "../../core/ids.ts";
import { DRIVE_RUNNING_MESSAGE, driveRunning } from "../../core/instance-lock.ts";
import { SPACE_RESERVE_BYTES } from "../../core/space-reserve.ts";
import { type CollectionMeta, collections, documents, roadNetworks } from "../../db/schema.ts";
import { OS_NAMES_LICENCE } from "../maps/os-names/credit.ts";
import { apiBase } from "../maps/os-names/source.ts";
import { ATTRIBUTIONS, hostOf } from "../maps/source.ts";
import { networkName } from "../roads/service.ts";
import { isInsideRoots } from "../storage/service.ts";
import { isFetchable, kindOfEntry, locateOnDrive, partialsOnDrive, readFetchRecord } from "./fetch.ts";
import { type MapToFetch, mapKey } from "./fetch-map.ts";
import { NAMES_DATABASE_FACTOR, type NamesToFetch, namesKey } from "./fetch-names.ts";
import { driveFileSystem } from "./file-system.ts";
import { platformLabels } from "./launchers.ts";
import {
  type DriveRequest,
  earlierCopiesIn,
  type FileCopy,
  isCurrent,
  leftOffBy,
  listFiles,
  OWN_NAMES,
  RUNTIME_ESTIMATE_BYTES,
  readManifest,
  reusable,
  WRITING_MARKER,
} from "./on-drive.ts";
import { KIWIX_DIST_HOST, kiwixSupports, localKiwix, localRuntime } from "./runtimes.ts";

/** What each part of `gather` adds to, in the order the parts run: the order the plan says it in. */
interface Gathering {
  request: DriveRequest;
  target: string;
  fileSystem: Awaited<ReturnType<(typeof driveFileSystem)["of"]>>;
  copies: FileCopy[];
  problems: string[];
  warnings: string[];
}

/** What the drive holds already of what is got for it, and the list of what is to be got, which the parts fill. */
interface OnDrive {
  record: Awaited<ReturnType<typeof readFetchRecord>>;
  partials: Awaited<ReturnType<typeof partialsOnDrive>>;
  located: Map<string, string>;
  fetchPlan: PortablePlanFetch[];
  noted: string[];
  unchecked: string[];
}

/** The collections copied from home: what is got for the drive leaves out what they already carry. */
interface FromHome {
  wanted: Array<typeof collections.$inferSelect>;
  includedCollectionIds: string[];
}

export type PortablePlanning = ReturnType<typeof createPortablePlanning>;

export function createPortablePlanning(ctx: AppContext, deps: { nodeVersion: string }) {
  const { config, db } = ctx;
  const { storage } = ctx.services;
  const { nodeVersion } = deps;

  /**
   * The lists of place names a drive can be given, by GeoNames' own name for each: the world's towns and cities, and
   * each country of Outpost's own list of countries. The address of each is worked out here, never taken from a request.
   */
  function namesLists(): Map<string, PortableFetchableNames & { url: string }> {
    const lists = new Map<string, PortableFetchableNames & { url: string }>();
    const add = (dataset: string, name: string, detail: string, world: boolean) => {
      const url = ctx.services.maps.places.sourceUrl(dataset);
      lists.set(dataset, { dataset, name, detail, source: "geonames", host: hostOf(url), world, url });
    };
    add("cities500", "Towns and cities of the world", "Every town of more than 500 people · GeoNames, CC BY 4.0", true);
    // Great Britain's from Ordnance Survey: its Downloads API is asked for the edition, the size and the address.
    const os = apiBase(config.osDownloadsUrl);
    lists.set(OS_NAMES_DATASET, {
      dataset: OS_NAMES_DATASET,
      name: "Great Britain (OS Open Names)",
      detail: "Every road, village, hill and postcode · Ordnance Survey, Open Government Licence",
      source: "os",
      host: hostOf(os),
      world: false,
      url: os,
    });
    for (const country of COUNTRIES) {
      if (!/^[A-Z]{2}$/.test(country.code)) continue;
      add(country.code, country.name, "Towns, villages, hills, lakes and landmarks · GeoNames, CC BY 4.0", false);
    }
    return lists;
  }
  /** The lists of place names home holds, by GeoNames' name for each. */
  const namesAtHome = () =>
    new Set(
      ctx.services.collections.list({ kind: "places" }).flatMap((row) => (typeof row.meta.dataset === "string" ? [row.meta.dataset] : [])),
    );

  const bundleAvailable = () => fs.existsSync(path.join(config.appBundleDir, "server", "outpost.mjs"));

  /**
   * This library's identity, made the first time a drive is written. The drive records
   * it, so that when the drive comes home Outpost knows it is its own (modules/merge).
   */
  function libraryId(): string {
    ctx.sqlite.prepare("INSERT OR IGNORE INTO library_meta (key, value) VALUES ('library.id', ?)").run(newId());
    return (ctx.sqlite.prepare("SELECT value FROM library_meta WHERE key = 'library.id'").get() as { value: string }).value;
  }

  /** The folder must be inside a storage root, and must not be somewhere Outpost itself lives. */
  function resolveTarget(input: string): string {
    const target = path.resolve(input);
    if (config.storageRoots.includes(target) || !isInsideRoots(config.storageRoots, target)) {
      throw new AppError("forbidden", "Choose a folder on a drive that is inside one of the storage roots this server allows.");
    }
    if (isInside(config.dataDir, target) || isInside(target, config.dataDir)) {
      throw badRequest("That folder holds Outpost's own data. Choose a folder on the drive you want to take away.");
    }
    for (const location of storage.list()) {
      if (isInside(location.path, target) || isInside(target, location.path)) {
        throw badRequest(`That folder overlaps the storage location "${location.name}". Choose a separate folder on the drive.`);
      }
    }
    // The drive's own Outpost holds its data folder while it runs; writing the drive under it would corrupt both.
    if (driveRunning(path.join(target, "data"), config.dataDir)) throw conflict(DRIVE_RUNNING_MESSAGE);
    return target;
  }

  /** The app itself. */
  async function gatherApp(g: Gathering) {
    const { target, copies, problems } = g;
    const appFiles = bundleAvailable() ? await listFiles(config.appBundleDir) : [];
    if (!bundleAvailable()) {
      problems.push(
        "This Outpost is running from source, so there is no packaged app to put on a drive. Run `node scripts/build-app.mjs` first, or use the Docker image or a release build.",
      );
    }
    for (const file of appFiles)
      copies.push({
        from: path.join(config.appBundleDir, file.rel),
        to: path.join(target, "app", file.rel),
        bytes: file.bytes,
        label: "Outpost",
      });
    return appFiles;
  }

  /** Runtimes, and the reader of reference collections for each system. */
  function gatherRuntimes(g: Gathering) {
    const { request, warnings } = g;
    const runtimes = request.platforms.map((platform) => ({
      platform,
      label: platformLabels[platform],
      cached: Boolean(localRuntime(config.dataDir, nodeVersion, platform)),
    }));

    const reader = request.reader
      ? request.platforms.map((platform) => ({
          platform,
          label: platformLabels[platform],
          supported: kiwixSupports(platform),
          cached: Boolean(localKiwix(config.dataDir, platform)),
        }))
      : [];
    const unsupportedReader = reader.filter((item) => !item.supported);
    if (unsupportedReader.length > 0) {
      warnings.push(
        `Reference collections such as Wikipedia cannot be opened from this drive on ${unsupportedReader.map((item) => item.label).join(" or ")}: the Kiwix project does not publish its reader for that system. Documents, notes, maps and search still work there.`,
      );
    }
    return { runtimes, reader };
  }

  /** Collections. */
  async function gatherCollections(g: Gathering) {
    const { request, target, fileSystem, copies, problems, warnings } = g;
    const wanted = request.collectionIds.length
      ? db.select().from(collections).where(inArray(collections.id, request.collectionIds)).all()
      : [];
    const collectionPlan: PortablePlan["collections"] = [];
    const includedCollectionIds: string[] = [];
    /** Catalogue entries copied from home as one file, with where each goes in the drive's library. */
    const copiedFiles: Array<{ entryId: string; relPath: string }> = [];
    for (const row of wanted) {
      const available = storage.isAvailable(row.locationId) && row.status === "installed";
      let alreadyOnDrive = false;
      if (available) {
        const from = storage.resolve(row.locationId, row.relPath);
        const stat = await fs.promises.stat(from).catch(() => undefined);
        if (!stat) {
          problems.push(`"${row.title}" is missing from its storage location and cannot be copied.`);
        } else {
          const files = stat.isDirectory()
            ? (await listFiles(from)).map((file) => ({ rel: path.join(row.relPath, file.rel), bytes: file.bytes }))
            : [{ rel: row.relPath, bytes: stat.size }];
          const location = storage.get(row.locationId);
          const mine = files.map((file) => ({
            from: resolveInside(location.path, file.rel),
            to: resolveInside(path.join(target, "library"), file.rel),
            bytes: file.bytes,
            label: row.title,
          }));
          alreadyOnDrive = (await Promise.all(mine.map(isCurrent))).every(Boolean);
          copies.push(...mine);
          includedCollectionIds.push(row.id);
          if (row.catalogEntryId && !stat.isDirectory()) copiedFiles.push({ entryId: row.catalogEntryId, relPath: row.relPath });
          for (const file of files) {
            if (file.bytes <= FAT32_LIMIT) continue;
            if (fileSystem === "fat") problems.push(fat32CannotHoldWords(row.title, "planning"));
            else if (fileSystem !== "other") warnings.push(fat32MayNotHoldWords([row.title]));
          }
        }
      } else {
        const away = `"${row.title}" is on a storage location that is not connected, so it cannot be copied.`;
        const reason = storage.unavailableMessage(storage.get(row.locationId), "");
        problems.push(reason ? `"${row.title}" cannot be copied. ${reason}` : away);
      }
      collectionPlan.push({ id: row.id, title: row.title, kind: row.kind, bytes: row.sizeBytes, available, alreadyOnDrive });
    }
    return { wanted, collectionPlan, includedCollectionIds, copiedFiles };
  }

  /** Documents. */
  function gatherDocuments(g: Gathering) {
    const { request, target, copies, warnings } = g;
    const documentRows = request.documents === "all" ? db.select().from(documents).all() : [];
    const includedDocumentIds: string[] = [];
    let documentBytes = 0;
    let skippedDocuments = 0;
    const unusedReasons = new Map<string, number>();
    for (const row of documentRows) {
      if (!storage.isAvailable(row.locationId)) {
        // One that is, or holds, the data folder is said with its own reason, below.
        const reason = storage.unavailableMessage(storage.get(row.locationId), "");
        if (reason) unusedReasons.set(reason, (unusedReasons.get(reason) ?? 0) + 1);
        else skippedDocuments += 1;
        continue;
      }
      const location = storage.get(row.locationId);
      // Through resolveInside on both sides: a record must never be able to point the copy outside its folder.
      copies.push({
        from: resolveInside(location.path, row.relPath),
        to: resolveInside(path.join(target, "library"), row.relPath),
        bytes: row.sizeBytes,
        label: row.title,
        ownFile: true,
      });
      includedDocumentIds.push(row.id);
      documentBytes += row.sizeBytes;
    }
    if (skippedDocuments > 0)
      warnings.push(
        `${skippedDocuments} document${skippedDocuments === 1 ? " is" : "s are"} on a storage location that is not connected and will be left out.`,
      );
    for (const [reason, count] of unusedReasons) warnings.push(`${count} document${count === 1 ? " is" : "s are"} left out. ${reason}`);
    return { includedDocumentIds, documentBytes };
  }

  /** Routes: each road network ticked, a file of this Outpost's own data folder, into the drive's. */
  async function gatherRoads(g: Gathering) {
    const { request, target, fileSystem, copies, problems, warnings } = g;
    const roadsPlan: PortablePlan["roads"] = [];
    const includedRoadIds: string[] = [];
    if (request.roadNetworkIds.length > 0) {
      const networks = db
        .select()
        .from(roadNetworks)
        .where(inArray(roadNetworks.id, request.roadNetworkIds))
        .orderBy(roadNetworks.name)
        .all();
      if (networks.length < new Set(request.roadNetworkIds).size) {
        problems.push("One of the routes chosen is no longer held here. Go back and choose again.");
      }
      for (const row of networks) {
        const name = `Routes: ${networkName(row)}`;
        // Through resolveInside on both sides: a record must never be able to point the copy outside its folder.
        const from = resolveInside(config.dataDir, row.relPath);
        const stat = await fs.promises.lstat(from).catch(() => undefined);
        if (!stat?.isFile() || !row.relPath.startsWith("roads/")) {
          problems.push(
            `“${name}” cannot be copied: its file is missing from this Outpost’s data folder. Add its routes again under Offline maps.`,
          );
          continue;
        }
        if (stat.size > FAT32_LIMIT) {
          if (fileSystem === "fat") problems.push(fat32CannotHoldWords(name, "planning"));
          else if (fileSystem !== "other") warnings.push(fat32MayNotHoldWords([name]));
        }
        const copy: FileCopy = {
          from,
          to: resolveInside(path.join(target, "data-incoming"), row.relPath),
          bytes: stat.size,
          label: name,
          reuse: resolveInside(path.join(target, "data"), row.relPath),
        };
        copies.push(copy);
        includedRoadIds.push(row.id);
        roadsPlan.push({ id: row.id, name: networkName(row), bytes: stat.size, alreadyOnDrive: await reusable(copy) });
      }
    }
    return { roadsPlan, includedRoadIds };
  }

  /**
   * Notes attachments and extracted text travel with the database, and so do the covers
   * kept for books from Calibre (named by the document's id), and the copy of VOACAP's
   * coefficients the planner reads, so that the drive predicts offline.
   */
  async function gatherCarried(g: Gathering, includedDocumentIds: string[]): Promise<void> {
    const { target, copies } = g;
    const carried = new Set(includedDocumentIds);
    for (const folder of ["attachments", "extracted", "covers", "propagation/voacap-coefficients"]) {
      const root = path.join(config.dataDir, folder);
      for (const file of await listFiles(root)) {
        if (folder === "extracted" && !carried.has(path.basename(file.rel, ".json"))) continue;
        if (folder === "covers" && !carried.has(path.basename(file.rel, path.extname(file.rel)))) continue;
        copies.push({
          from: path.join(root, file.rel),
          to: path.join(target, "data-incoming", folder, file.rel),
          bytes: file.bytes,
          label: folder.startsWith("propagation/") ? "HF propagation data" : folder === "covers" ? "Book covers" : "Notes and index",
        });
      }
    }
  }

  /**
   * Catalogue entries to download straight onto the drive. Nothing here asks the network:
   * sizes are the catalogue's, as last refreshed.
   */
  function planEntries(g: Gathering, drive: OnDrive, home: FromHome): void {
    const { request, fileSystem, problems, warnings } = g;
    const { record, partials, located, fetchPlan, noted, unchecked } = drive;
    const { wanted, includedCollectionIds } = home;
    const catalog = ctx.services.catalog;
    const listed = request.fetchEntryIds.length
      ? new Map(catalog.list({ adopt: false }).entries.map((entry) => [entry.id, entry]))
      : new Map();
    // Entries copied from home with the collections: the drive lists each once, as copied.
    const copiedEntries = new Set(
      wanted.filter((row) => includedCollectionIds.includes(row.id) && row.catalogEntryId).map((row) => row.catalogEntryId),
    );
    for (const entryId of new Set(request.fetchEntryIds)) {
      if (copiedEntries.has(entryId)) continue;
      const entry = catalog.getEntry(entryId);
      const dto = listed.get(entryId);
      if (!entry || !dto) {
        problems.push("One of the catalogue items chosen to get for the drive is no longer in the catalogue. Go back and choose again.");
        continue;
      }
      if (!isFetchable(entry)) {
        problems.push(`"${entry.name}" ships with Outpost, so there is nothing to download. Add it on the drive from Explore.`);
        continue;
      }
      const onDrive = located.has(entryId);
      if (!onDrive && ctx.services.collections.list({ catalogEntryId: entryId }).length > 0) {
        problems.push(`"${entry.name}" is already here at home. Tick it under collections and maps to copy it instead.`);
        continue;
      }
      const bytes = onDrive ? (record.find((item) => item.entryId === entryId)?.sizeBytes ?? dto.sizeBytes) : dto.sizeBytes;
      if (!onDrive && bytes !== null && bytes > FAT32_LIMIT) {
        if (fileSystem === "fat") problems.push(fat32CannotHoldWords(entry.name, "planning"));
        else if (fileSystem !== "other") warnings.push(fat32MayNotHoldWords([entry.name]));
      }
      if (!onDrive && dto.availability === "unavailable")
        warnings.push(`"${entry.name}" was not available from its source when the catalogue was last refreshed: ${dto.unavailableReason}`);
      if (entry.licenseNote) noted.push(entry.name);
      if (!onDrive && entry.source.type === "http" && !entry.source.sha256) unchecked.push(entry.name);
      fetchPlan.push({
        entryId,
        title: entry.name,
        kind: kindOfEntry(entry),
        bytes,
        sizeIsEstimate: !onDrive && dto.sizeIsEstimate,
        alreadyOnDrive: onDrive,
        partialBytes: onDrive ? 0 : (partials.get(entryId)?.bytes ?? 0),
        license: entry.license,
        licenseNote: entry.licenseNote ?? null,
      });
    }
  }

  /**
   * Parts of ready-made map areas to cut from the map source straight onto the drive. Nothing here asks the
   * network either: each size is the one the source gave when the person pressed Check size.
   */
  function planMaps(g: Gathering, drive: OnDrive, home: FromHome) {
    const { request, fileSystem, problems, warnings } = g;
    const { record, partials, located, fetchPlan } = drive;
    const { wanted, includedCollectionIds } = home;
    const mapsToFetch = new Map<string, MapToFetch>();
    if (request.fetchMaps.length > 0) {
      const { regions } = ctx.services.maps;
      const presets = new Map(regions.presets().map((preset) => [preset.id, preset]));
      const hosts = regions.sourceHosts();
      const regionOf = (row: { meta: CollectionMeta }) => (typeof row.meta.regionId === "string" ? row.meta.regionId : null);
      for (const choice of request.fetchMaps) {
        const key = mapKey(choice.regionId, choice.part);
        if (mapsToFetch.has(key)) continue;
        const preset = presets.get(choice.regionId);
        if (!preset) {
          problems.push("One of the maps chosen to get for the drive is no longer in Outpost’s list of areas. Go back and choose again.");
          continue;
        }
        // Copied from home with the collections: the drive lists it once, as copied.
        if (wanted.some((row) => includedCollectionIds.includes(row.id) && row.kind === choice.part && regionOf(row) === preset.id))
          continue;
        const title = portableMapTitle(preset.name, choice.part);
        const onDrive = located.has(key);
        if (!onDrive && ctx.services.collections.list({ kind: choice.part }).some((row) => regionOf(row) === preset.id)) {
          problems.push(`“${title}” is already here at home. Tick it under collections and maps to copy it instead.`);
          continue;
        }
        if (!onDrive && choice.part === "terrain" && hosts.terrain === null) {
          problems.push(`No source of hills and heights is set (Settings, Maps), so “${title}” cannot be got.`);
          continue;
        }
        const bytes = onDrive ? (record.find((item) => item.entryId === key)?.sizeBytes ?? null) : (choice.sizeBytes ?? null);
        if (!onDrive && bytes === null) {
          problems.push(
            `The size of “${title}” has not been checked, so the drive’s free space cannot be. Go back a step and press Check size.`,
          );
          continue;
        }
        if (!onDrive && bytes !== null && bytes > FAT32_LIMIT) {
          if (fileSystem === "fat") problems.push(fat32CannotHoldWords(title, "planning"));
          else if (fileSystem !== "other") warnings.push(fat32MayNotHoldWords([title]));
        }
        mapsToFetch.set(key, {
          key,
          regionId: preset.id,
          part: choice.part,
          name: preset.name,
          bbox: preset.bbox,
          maxZoom: preset.recommendedMaxZoom,
        });
        fetchPlan.push({
          entryId: key,
          title,
          kind: choice.part,
          bytes,
          // As the source said when asked: a newer day's build may come a little larger or smaller.
          sizeIsEstimate: !onDrive,
          alreadyOnDrive: onDrive,
          partialBytes: onDrive ? 0 : Math.min(partials.get(key)?.bytes ?? 0, bytes ?? 0),
          license: (choice.part === "map" ? ATTRIBUTIONS.basemap : ATTRIBUTIONS.terrain).license,
          licenseNote: null,
        });
      }
    }
    return mapsToFetch;
  }

  /** Lists of place names to download onto the drive and read into its database. Nothing here asks the network. */
  function planNames(g: Gathering, drive: OnDrive, home: FromHome) {
    const { request, fileSystem, problems, warnings } = g;
    const { record, partials, located, fetchPlan } = drive;
    const { wanted, includedCollectionIds } = home;
    const namesToFetch = new Map<string, NamesToFetch>();
    if (request.fetchNames.length > 0) {
      const lists = namesLists();
      const atHome = namesAtHome();
      for (const choice of request.fetchNames) {
        const key = namesKey(choice.dataset);
        if (namesToFetch.has(key)) continue;
        const list = lists.get(choice.dataset);
        if (!list) {
          problems.push("One of the lists of place names chosen to get for the drive is not one Outpost knows. Go back and choose again.");
          continue;
        }
        // Copied from home with the collections: the drive lists it once, as copied.
        if (wanted.some((row) => includedCollectionIds.includes(row.id) && row.kind === "places" && row.meta.dataset === list.dataset))
          continue;
        const title = portableNamesTitle(list.name);
        const onDrive = located.has(key);
        if (!onDrive && atHome.has(list.dataset)) {
          problems.push(`“${title}” is already here at home. Tick it under collections and maps to copy it instead.`);
          continue;
        }
        const bytes = onDrive ? (record.find((item) => item.entryId === key)?.sizeBytes ?? null) : (choice.sizeBytes ?? null);
        if (!onDrive && bytes === null) {
          problems.push(
            `The size of “${title}” has not been checked, so the drive’s free space cannot be. Go back a step and press Check size.`,
          );
          continue;
        }
        if (!onDrive && bytes !== null && bytes > FAT32_LIMIT) {
          if (fileSystem === "fat") problems.push(fat32CannotHoldWords(title, "planning"));
          else if (fileSystem !== "other") warnings.push(fat32MayNotHoldWords([title]));
        }
        namesToFetch.set(key, { key, dataset: list.dataset, source: list.source, name: title, url: list.url, sizeBytes: bytes });
        fetchPlan.push({
          entryId: key,
          title,
          kind: "places",
          bytes,
          // As its publisher said when asked: the list is made again each day.
          sizeIsEstimate: !onDrive,
          alreadyOnDrive: onDrive,
          partialBytes: onDrive ? 0 : Math.min(partials.get(key)?.bytes ?? 0, bytes ?? 0),
          license: list.source === "os" ? OS_NAMES_LICENCE : ATTRIBUTIONS.places.license,
          licenseNote: null,
        });
      }
    }
    return namesToFetch;
  }

  async function gather(request: DriveRequest) {
    const target = resolveTarget(request.targetPath);
    const problems: string[] = [];
    const warnings: string[] = [];
    const manifest = await readManifest(target);
    const existing = await fs.promises.readdir(target).catch(() => undefined);
    const exists = existing !== undefined;
    // A new drive whose writing stopped part-way (a restart, the drive pulled out) holds only Outpost's own names.
    const resuming =
      !manifest &&
      Boolean((await fs.promises.lstat(path.join(target, WRITING_MARKER)).catch(() => undefined))?.isFile()) &&
      (existing ?? []).every((name) => name.startsWith(".") || OWN_NAMES.has(name));
    if (exists && !manifest && !resuming && existing.filter((name) => !name.startsWith(".")).length > 0) {
      problems.push(
        "That folder already has files in it that are not an Outpost drive. Choose an empty folder, or make a new one, so nothing of yours is mixed up or overwritten.",
      );
    }
    if (manifest && !request.replaceExisting) {
      warnings.push(
        "This folder is already an Outpost drive. Updating it replaces the notes and library index on the drive with this Outpost's. What the drive holds now is kept in a dated folder on the drive.",
      );
    }
    const earlier = await earlierCopiesIn(target);
    const leftOff = leftOffBy(manifest, request);
    // Earlier versions are never left on a drive that is not said to be encrypted: the earlier copy that holds them
    // cannot be kept. Asked to keep it, the write is refused, not the copy removed against what was asked.
    const versionsLeftOff = leftOff.includes("earlier versions of pages");
    if (versionsLeftOff && request.earlierCopy === "keep") {
      problems.push(
        'This drive carries earlier versions of pages, which travel only on an encrypted drive. The earlier copy of the drive\'s data still holds them, so it cannot be kept: choose "Remove the earlier copy", or say that the drive is encrypted.',
      );
    }
    const removeEarlier = versionsLeftOff || (request.earlierCopy ? request.earlierCopy === "remove" : leftOff.length > 0);
    if (manifest) {
      const what = leftOff.length > 2 ? `${leftOff.slice(0, -1).join(", ")} and ${leftOff.at(-1)}` : leftOff.join(" and ");
      warnings.push(
        leftOff.length > 0
          ? removeEarlier
            ? `This write leaves off the ${what}, but the earlier copy of the drive's data kept on the drive still holds them. It is removed once the new copy is in place, with any earlier copies before it, so anything written on the drive since it was last written and not yet brought back goes with it.`
            : `This write leaves off the ${what}, but the earlier copy of the drive's data kept on the drive still holds them, and is kept: anyone with the drive can read them there. Choose "Remove the earlier copy" to take them off.`
          : removeEarlier
            ? "The earlier copy of the drive's data, which still holds everything that was on it before, is removed once the new copy is in place, with any earlier copies before it."
            : "What the drive holds now is kept on the drive in a dated folder, with everything that was on it, until it is removed.",
      );
    }

    // Space is measured on the nearest existing folder: the target may not exist yet.
    let probe = target;
    while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
    const space = await statfs(probe).then(
      (stats) => ({ freeBytes: stats.bavail * stats.bsize, totalBytes: stats.blocks * stats.bsize }),
      () => ({ freeBytes: null, totalBytes: null }),
    );
    const fileSystem = await driveFileSystem.of(target);

    const copies: FileCopy[] = [];
    const g: Gathering = { request, target, fileSystem, copies, problems, warnings };

    const appFiles = await gatherApp(g);
    const { runtimes, reader } = gatherRuntimes(g);
    const { wanted, collectionPlan, includedCollectionIds, copiedFiles } = await gatherCollections(g);
    const { includedDocumentIds, documentBytes } = gatherDocuments(g);
    const { roadsPlan, includedRoadIds } = await gatherRoads(g);
    await gatherCarried(g, includedDocumentIds);

    // What the drive already holds of what is got for it, and what is got for it: catalogue entries, map areas, lists
    // of place names.
    const library = path.join(target, "library");
    const record = await readFetchRecord(library);
    const partials = await partialsOnDrive(library);
    const located = new Map<string, string>();
    for (const item of record) {
      const at = await locateOnDrive(library, item);
      if (at) located.set(item.entryId, at);
    }
    const fetchPlan: PortablePlanFetch[] = [];
    const noted: string[] = [];
    /** Entries whose catalogue gives no checksum: taken as they arrive. */
    const unchecked: string[] = [];
    const drive: OnDrive = { record, partials, located, fetchPlan, noted, unchecked };
    const home: FromHome = { wanted, includedCollectionIds };
    planEntries(g, drive, home);
    const mapsToFetch = planMaps(g, drive, home);
    const namesToFetch = planNames(g, drive, home);
    if (unchecked.length > 0) {
      warnings.push(
        `The catalogue gives no checksum for ${unchecked.map((name) => `"${name}"`).join(", ")}, so ${unchecked.length === 1 ? "it is" : "they are"} taken as ${unchecked.length === 1 ? "it arrives" : "they arrive"}, checked only for size and against what was written to the drive.`,
      );
    }
    if (noted.length > 0) {
      warnings.push(
        `Outpost gets what you tick without checking licences. The catalogue notes conditions for ${noted.map((name) => `"${name}"`).join(", ")}: check them before you pass the drive on.`,
      );
    }

    return {
      target,
      manifest,
      exists,
      space,
      fileSystem,
      library,
      record,
      located,
      partials,
      fetchPlan,
      mapsToFetch,
      namesToFetch,
      copies,
      runtimes,
      reader,
      collectionPlan,
      roadsPlan,
      includedRoadIds,
      includedCollectionIds,
      copiedFiles,
      includedDocumentIds,
      documentBytes,
      problems,
      warnings,
      earlier,
      leftOff,
      removeEarlier,
      appBytes: appFiles.reduce((sum, file) => sum + file.bytes, 0),
    };
  }

  async function plan(request: DriveRequest): Promise<PortablePlan> {
    const gathered = await gather(request);
    const pending = (
      await Promise.all(gathered.copies.map(async (copy) => ((await isCurrent(copy)) || (await reusable(copy)) ? 0 : copy.bytes)))
    ).reduce((sum, bytes) => sum + bytes, 0);
    const databaseBytes = await sizeOnDisk(path.join(config.dataDir, "outpost.db"));
    const missingRuntimes = gathered.runtimes.filter((runtime) => !runtime.cached);
    const missingReader = gathered.reader.filter((item) => item.supported && !item.cached);
    if (missingReader.length > 0) {
      gathered.warnings.push(
        `The reader for reference collections will be downloaded from ${KIWIX_DIST_HOST} for ${missingReader.map((item) => item.label).join(", ")} and kept for next time. This step needs a connection.`,
      );
    }
    const runtimeBytes = gathered.runtimes.length * RUNTIME_ESTIMATE_BYTES;
    const toFetch = gathered.fetchPlan.filter((item) => !item.alreadyOnDrive);
    const fetchBytes = toFetch.reduce((sum, item) => sum + Math.max(0, (item.bytes ?? 0) - item.partialBytes), 0);
    // Place names are read into the drive's database each time it is made, those kept from an earlier write too.
    const names = gathered.fetchPlan.filter((item) => gathered.namesToFetch.has(item.entryId));
    const namesBytes = names.reduce((sum, item) => sum + (item.bytes ?? 0) * NAMES_DATABASE_FACTOR, 0);
    const bytesToWrite = pending + databaseBytes + runtimeBytes + fetchBytes + namesBytes;
    const enoughSpace = gathered.space.freeBytes === null || gathered.space.freeBytes >= bytesToWrite + SPACE_RESERVE_BYTES;
    if (!enoughSpace) gathered.problems.push("The drive does not have enough free space for this selection.");
    const unsized = toFetch.filter((item) => item.bytes === null);
    if (unsized.length > 0) {
      gathered.warnings.push(
        `The size of ${unsized.map((item) => `"${item.title}"`).join(", ")} is not known until the download starts, so it is not counted above. The drive's free space is checked again then.`,
      );
    }
    const entriesToFetch = toFetch.filter((item) => !gathered.mapsToFetch.has(item.entryId) && !gathered.namesToFetch.has(item.entryId));
    const namesToFetch = toFetch.filter((item) => gathered.namesToFetch.has(item.entryId));
    const mapsToFetch = toFetch.filter((item) => gathered.mapsToFetch.has(item.entryId));
    if (entriesToFetch.length > 0) {
      const n = entriesToFetch.length;
      gathered.warnings.push(
        `${n === 1 ? "The catalogue item" : `The ${n} catalogue items`} to get for this drive ${n === 1 ? "is" : "are"} downloaded from ${n === 1 ? "its publisher" : "their publishers"} straight onto the drive while it is written, and not kept here. This step needs a connection.`,
      );
    }
    if (mapsToFetch.length > 0) {
      const hosts = ctx.services.maps.regions.sourceHosts();
      const asked = [...new Set(mapsToFetch.map((item) => (item.kind === "terrain" ? hosts.terrain : hosts.map)))].filter(Boolean);
      const n = mapsToFetch.length;
      gathered.warnings.push(
        `${n === 1 ? `“${mapsToFetch[0]!.title}” is` : `The ${n} maps to get for this drive are`} cut from the map ${asked.length === 1 ? "source" : "sources"} (${asked.join(" and ")}) straight onto the drive while it is written, and not kept here. No checksum is published for ${n === 1 ? "it, so it" : "them, so each"} is checked against what was written to the drive and opened as a map before the drive lists it. This step needs a connection.`,
      );
    }
    if (namesToFetch.length > 0) {
      const n = namesToFetch.length;
      const sources = namesToFetch.map((item) => gathered.namesToFetch.get(item.entryId)!);
      const hosts = [...new Set(sources.map((names) => hostOf(names.url)))];
      const unchecked = sources.filter((names) => names.source === "geonames").length;
      const checked = sources.length - unchecked;
      gathered.warnings.push(
        `${n === 1 ? `“${namesToFetch[0]!.title}” is` : `The ${n} lists of place names to get for this drive are`} downloaded from ${hosts.join(" and ")} straight onto the drive while it is written, and not kept here. ${
          unchecked === 0
            ? "Ordnance Survey’s is checked against the checksum it publishes."
            : `GeoNames publishes no checksum${checked > 0 ? " (Ordnance Survey’s is checked against the one it publishes)" : ""}.`
        } ${n === 1 ? "It is" : "Each is"} checked against what was written to the drive and read through as place names before the drive lists it. This step needs a connection.`,
      );
    }
    if (names.length > 0) {
      gathered.warnings.push(
        `Place names are read into the drive’s own database as it is written, which takes a few minutes and up to ${formatBytes(namesBytes)} more of the drive than the ${names.length === 1 ? "download" : "downloads"}: that room is counted above.`,
      );
    }
    if (missingRuntimes.length > 0) {
      gathered.warnings.push(
        `The programs that run Outpost on ${missingRuntimes.map((runtime) => runtime.label).join(", ")} will be downloaded from nodejs.org (about 50 MB each) and kept for next time. This step needs a connection.`,
      );
    }
    return {
      target: {
        path: gathered.target,
        exists: gathered.exists,
        isOutpostDrive: Boolean(gathered.manifest),
        freeBytes: gathered.space.freeBytes,
        totalBytes: gathered.space.totalBytes,
        lastWritten: gathered.manifest?.updatedAt ?? null,
      },
      app: { available: bundleAvailable(), bytes: gathered.appBytes },
      runtimes: gathered.runtimes,
      reader: gathered.reader,
      collections: gathered.collectionPlan,
      roads: gathered.roadsPlan,
      documents: { count: gathered.includedDocumentIds.length, bytes: gathered.documentBytes },
      fetch: gathered.fetchPlan,
      fileSystem: gathered.fileSystem,
      bytesToWrite,
      enoughSpace,
      needsConnection: missingRuntimes.length > 0 || missingReader.length > 0 || toFetch.length > 0,
      earlierCopies: { copies: gathered.earlier, leftOff: gathered.leftOff, removeByDefault: gathered.leftOff.length > 0 },
      problems: gathered.problems,
      warnings: [...new Set(gathered.warnings)],
    };
  }

  return { namesLists, namesAtHome, bundleAvailable, libraryId, resolveTarget, gather, plan };
}
