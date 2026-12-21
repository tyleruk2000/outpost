/**
 * Portable drives: a complete, runnable copy of Outpost on a USB disk.
 *
 * A running Outpost writes the packaged app, a Node runtime for each chosen kind of
 * computer, launch scripts, a narrowed copy of its database and the chosen content to
 * a folder on a removable drive. Plugged into another computer, the drive starts with
 * a double-click and needs no installation, no Docker and no network.
 *
 * Writing a drive again updates it: unchanged files are skipped. Outpost only writes
 * inside the folder it was pointed at, and only into an empty folder or one that is
 * already an Outpost drive. The data the drive held before an update is kept on the
 * drive, never discarded.
 */
import fs from "node:fs";
import path from "node:path";
import {
  CATALOG_CATEGORIES,
  type PortableFetchable,
  type PortableInspection,
  type PortableMapSizes,
  type PortablePlan,
  type PortableStatus,
  portableMapTitle,
  portableNamesTitle,
} from "@outpost/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest, classifyNetworkError, conflict } from "../../core/errors.ts";
import { createHttpClient, type HttpClient } from "../../core/http.ts";
import { PermanentJobError, toJobDto } from "../../core/jobs.ts";
import { fetchOffer } from "../maps/os-names/source.ts";
import { createPortableBuild } from "./build.ts";
import { isFetchable, kindOfEntry, locateOnDrive, NOT_OFFERED, readFetchRecord } from "./fetch.ts";
import { mapKey } from "./fetch-map.ts";
import { datasetOf } from "./fetch-names.ts";
import { currentPlatform, PORTABLE_PLATFORMS, type PortablePlatform, platformLabels } from "./launchers.ts";
import {
  DISCONNECTED,
  type DriveRequest,
  driveIdentityOf,
  earlierCopiesIn,
  mapChoiceSchema,
  namesChoiceSchema,
  readManifest,
  requestSchema,
} from "./on-drive.ts";
import { createPortablePlanning } from "./planning.ts";
import { ensureRuntime, localRuntime, NODE_DIST_HOST } from "./runtimes.ts";

export async function registerPortable(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { config, jobs } = ctx;
  const nodeVersion = process.version;
  let http: HttpClient | undefined;
  const client = () => (http ??= createHttpClient({ allowPrivate: config.allowPrivateDownloads }));
  ctx.onClose.push(() => http?.close());

  const planning = createPortablePlanning(ctx, { nodeVersion });
  const { namesLists, namesAtHome, bundleAvailable, resolveTarget, plan } = planning;
  const { build } = createPortableBuild(ctx, { client, nodeVersion, planning });

  const buildRunning = () => jobs.list({ states: ["queued", "running"], types: ["portable.build"], limit: 1 }).length > 0;

  jobs.register<DriveRequest>("portable.build", {
    queue: "transfer",
    access: "anyone",
    beforeResume() {
      if (buildRunning()) {
        throw conflict("A drive is already being written. Wait for it to finish, or cancel it on the Downloads and tasks screen.");
      }
    },
    async run(run) {
      try {
        return await build(run);
      } catch (error) {
        // A drive pulled out mid-write: say so, rather than whatever the file system said about it.
        const target = path.resolve(String((run.payload as { targetPath?: unknown }).targetPath ?? ""));
        if (!run.signal.aborted && !(error instanceof PermanentJobError) && !fs.existsSync(target)) {
          throw new PermanentJobError(DISCONNECTED, "storage_unavailable");
        }
        // A full drive, or a file its format cannot hold, in words, and not tried again: trying again cannot help.
        // The half-made data folder goes (it is Outpost's own); the drive's data, if it had any, is untouched.
        const code = (error as NodeJS.ErrnoException).code;
        if (!run.signal.aborted && (code === "ENOSPC" || code === "EFBIG")) {
          await fs.promises.rm(path.join(target, "data-incoming"), { recursive: true, force: true }).catch(() => undefined);
          throw new PermanentJobError(
            code === "ENOSPC"
              ? "The drive is full. What it held before is as it was; free some space on it or choose less, then write the drive again."
              : "The drive's format cannot hold a file this large. Reformat the drive as exFAT, then write it again.",
            code === "ENOSPC" ? "insufficient_space" : "too_large",
          );
        }
        throw error;
      }
    },
  });

  jobs.register<{ platforms: PortablePlatform[] }>("portable.runtimes", {
    queue: "download",
    access: "anyone",
    async run({ payload, signal, progress }) {
      let index = 0;
      for (const platform of payload.platforms) {
        progress({ current: index, total: payload.platforms.length, message: `Downloading for ${platformLabels[platform]}` });
        await ensureRuntime({
          dataDir: config.dataDir,
          version: nodeVersion,
          platform,
          http: client(),
          distBase: config.nodeDistUrl,
          signal,
        });
        index += 1;
      }
      ctx.events.publish({ type: "portable.changed" });
      return { platforms: payload.platforms };
    },
  });

  // ── Routes ──
  app.get("/api/portable/status", async (): Promise<PortableStatus> => {
    return {
      runningFromDrive: config.portable,
      packagedAppAvailable: bundleAvailable(),
      nodeVersion,
      thisComputer: currentPlatform() ?? null,
      runtimeSource: NODE_DIST_HOST,
      platforms: PORTABLE_PLATFORMS.map((platform) => ({
        platform,
        label: platformLabels[platform],
        cached: Boolean(localRuntime(config.dataDir, nodeVersion, platform)),
      })),
    };
  });

  const inspectQuery = z.object({ path: z.string().max(4096, "That path is too long.").optional() });
  app.get("/api/portable/inspect", async (request) => {
    const query = inspectQuery.parse(request.query);
    if (!query.path) throw badRequest("Say which folder to look at with ?path=.");
    const target = resolveTarget(query.path);
    const drive = (await readManifest(target)) ?? null;
    const library = path.join(target, "library");
    // What earlier writes got for this drive and is still there: the wizard ticks it again.
    const fetched: PortableInspection["fetched"] = [];
    if (drive) {
      for (const item of await readFetchRecord(library)) {
        if (!(await locateOnDrive(library, item))) continue;
        // The note kept with the item when it was got; a drive's list from before notes were kept has the catalogue's.
        const noted = item.meta.licenseNote;
        if (item.kind === "map" || item.kind === "terrain") {
          // A part of a map area: named as the wizard names it, with what to send to keep it.
          const regionId = typeof item.meta.regionId === "string" ? item.meta.regionId : null;
          if (regionId === null || item.entryId !== mapKey(regionId, item.kind)) continue;
          const preset = ctx.services.maps.regions.presets().find((candidate) => candidate.id === regionId);
          fetched.push({
            entryId: item.entryId,
            map: { regionId, part: item.kind },
            title: preset ? portableMapTitle(preset.name, item.kind) : item.title,
            sizeBytes: item.sizeBytes,
            kind: item.kind,
            licenseNote: null,
          });
          continue;
        }
        if (item.kind === "places") {
          // A list of place names: named as the wizard names it, with what to send to keep it.
          const dataset = datasetOf(item);
          const list = dataset === null ? undefined : namesLists().get(dataset);
          if (!list) continue;
          fetched.push({
            entryId: item.entryId,
            names: { dataset: list.dataset },
            title: portableNamesTitle(list.name),
            sizeBytes: item.sizeBytes,
            kind: "places",
            licenseNote: null,
          });
          continue;
        }
        fetched.push({
          entryId: item.entryId,
          title: item.title,
          sizeBytes: item.sizeBytes,
          kind: item.kind === "zim" ? "reference" : "document",
          licenseNote:
            typeof noted === "string" && noted.trim() ? noted : (ctx.services.catalog.getEntry(item.entryId)?.licenseNote ?? null),
        });
      }
    }
    return { path: target, drive: drive as unknown as Record<string, unknown> | null, fetched } satisfies PortableInspection;
  });

  // "Also get for this drive": catalogue entries not held at home, grouped as Explore groups them. Reads no network.
  app.get("/api/portable/fetchable", async (): Promise<PortableFetchable> => {
    const { catalog, collections: installed } = ctx.services;
    const atHome = new Set(installed.list().map((row) => row.catalogEntryId));
    const groups = new Map<string, PortableFetchable["groups"][number]>();
    let unavailable = 0;
    for (const dto of catalog.list({ adopt: false }).entries) {
      const entry = catalog.getEntry(dto.id);
      if (!entry || !isFetchable(entry) || atHome.has(dto.id)) continue;
      // Not what is on its way home, nor what its source no longer has.
      if (dto.status !== "not_installed" && dto.status !== "failed") continue;
      if (dto.availability === "unavailable") {
        unavailable += 1;
        continue;
      }
      const label = CATALOG_CATEGORIES.find((category) => category.slug === dto.category)?.label ?? dto.category;
      const group = groups.get(dto.category) ?? { slug: dto.category, label, entries: [] };
      group.entries.push({
        id: dto.id,
        name: dto.name,
        publisher: dto.publisher,
        kind: kindOfEntry(dto),
        format: dto.format,
        sizeBytes: dto.sizeBytes,
        sizeIsEstimate: dto.sizeIsEstimate,
        license: dto.license,
        licenseNote: dto.licenseNote ?? null,
      });
      groups.set(dto.category, group);
    }
    // Ready-made map areas: the map of each, and its hills and heights, where home holds neither. In the list's own order.
    const { regions } = ctx.services.maps;
    const sources = regions.sourceHosts();
    const held = { map: new Set<string>(), terrain: new Set<string>() };
    for (const part of ["map", "terrain"] as const) {
      for (const row of installed.list({ kind: part })) if (typeof row.meta.regionId === "string") held[part].add(row.meta.regionId);
    }
    const mapGroups = new Map<string, PortableFetchable["maps"]["groups"][number]>();
    for (const preset of regions.presets()) {
      const parts = (["map", "terrain"] as const).filter(
        (part) => !held[part].has(preset.id) && (part === "map" || sources.terrain !== null),
      );
      if (parts.length === 0) continue;
      const group = mapGroups.get(preset.group) ?? { name: preset.group, areas: [] };
      group.areas.push({ regionId: preset.id, name: preset.name, maxZoom: preset.recommendedMaxZoom, parts });
      mapGroups.set(preset.group, group);
    }
    // In Explore's order of categories.
    const order: string[] = CATALOG_CATEGORIES.map((category) => category.slug);
    return {
      groups: [...groups.values()].sort((a, b) => order.indexOf(a.slug) - order.indexOf(b.slug)),
      maps: { sources, groups: [...mapGroups.values()] },
      names: (() => {
        const atHome = namesAtHome();
        return [...namesLists().values()].filter((list) => !atHome.has(list.dataset)).map(({ url: _url, ...list }) => list);
      })(),
      notOffered: NOT_OFFERED,
      unavailable,
    };
  });

  // "Check size", for the maps ticked in that step: asks the map source how large each would be, on that press only.
  // Nothing is downloaded, and nothing is kept of the answer here: the wizard sends it back with what it asks to write.
  app.post("/api/portable/map-sizes", async (request): Promise<PortableMapSizes> => {
    const body = z
      .object({ items: z.array(mapChoiceSchema).max(200).default([]), names: z.array(namesChoiceSchema).max(300).default([]) })
      .refine((value) => value.items.length + value.names.length > 0, "Say what to check the size of.")
      .parse(request.body);
    const { regions } = ctx.services.maps;
    const presets = new Map(regions.presets().map((preset) => [preset.id, preset]));
    const items: PortableMapSizes["items"] = [];
    // Each thing once, however often it was named: a source is never asked twice for the same answer on one press.
    const distinctItems = [...new Map(body.items.map((item) => [mapKey(item.regionId, item.part), item])).values()];
    const distinctNames = [...new Map(body.names.map((item) => [item.dataset, item])).values()];
    for (const item of distinctItems) {
      const preset = presets.get(item.regionId);
      if (!preset) {
        items.push({ ...item, sizeBytes: null, error: "This area is no longer in Outpost’s list of areas. Choose again." });
        continue;
      }
      try {
        const { summary } = await regions.planOf(
          item.part === "map" ? "vector" : "terrain",
          { bbox: preset.bbox, maxZoom: preset.recommendedMaxZoom },
          ctx.stopping,
        );
        items.push({ ...item, sizeBytes: summary.sizeBytes, error: null });
      } catch (error) {
        // Said beside the area it is about; the others are still asked.
        if (!(error instanceof AppError)) throw error;
        items.push({ ...item, sizeBytes: null, error: error.message });
      }
    }
    // A list of place names: its publisher is asked for the file's size alone (a HEAD request), as an update at home asks.
    const lists = namesLists();
    const names: PortableMapSizes["names"] = [];
    for (const { dataset } of distinctNames) {
      const list = lists.get(dataset);
      if (!list) {
        names.push({ dataset, sizeBytes: null, error: "This is not a list of place names Outpost knows. Choose again." });
        continue;
      }
      try {
        if (list.source === "os") {
          // Ordnance Survey's Downloads API says the current edition's size; nothing of the file is asked for.
          const offer = await fetchOffer(client(), { base: config.osDownloadsUrl, signal: ctx.stopping });
          names.push({ dataset, sizeBytes: offer.sizeBytes, error: null });
          continue;
        }
        const { response } = await client().fetch(list.url, { method: "HEAD", allowedHosts: [list.host], signal: ctx.stopping });
        await response.body?.cancel().catch(() => undefined);
        const length = Number(response.headers.get("content-length"));
        if (!response.ok)
          names.push({ dataset, sizeBytes: null, error: `${list.host} answered ${response.status} for this list. Try again later.` });
        else if (!Number.isFinite(length) || length <= 0)
          names.push({ dataset, sizeBytes: null, error: `${list.host} did not say how large this list is. Try again later.` });
        else names.push({ dataset, sizeBytes: length, error: null });
      } catch (error) {
        if (error instanceof AppError) names.push({ dataset, sizeBytes: null, error: error.message });
        else if (classifyNetworkError(error) === "offline")
          names.push({ dataset, sizeBytes: null, error: `Outpost could not reach ${list.host}. Checking a size needs a connection.` });
        else names.push({ dataset, sizeBytes: null, error: `${list.host} could not be asked. Try again later.` });
      }
    }
    return { items, names };
  });

  app.post("/api/portable/plan", async (request): Promise<PortablePlan> => {
    return plan(requestSchema.parse(request.body));
  });

  app.post("/api/portable/build", async (request) => {
    const body = requestSchema.parse(request.body);
    const current = await plan(body);
    if (current.problems.length > 0) throw conflict(current.problems[0]!, { problems: current.problems });
    if (current.target.isOutpostDrive && !body.replaceExisting) {
      throw conflict("This folder is already an Outpost drive. Confirm that its notes and index may be replaced.", {
        needsConfirmation: true,
      });
    }
    if (buildRunning()) {
      throw conflict("A drive is already being written. Wait for it to finish, or cancel it on the Downloads and tasks screen.");
    }
    // Which drive this is, so that an attempt tried again never writes elsewhere (`assertSameDrive`).
    const drive = await driveIdentityOf(current.target.path);
    const job = jobs.enqueue(
      "portable.build",
      { ...body, drive },
      {
        title: `Write portable drive to ${path.basename(current.target.path)}`,
        subject: "portable",
        // A download to the drive that loses its connection is tried again, from where it stopped; on the last
        // attempt it is reported and the drive is finished without it.
        maxAttempts: current.fetch.some((item) => !item.alreadyOnDrive) ? 3 : 1,
      },
    );
    return { job: toJobDto(job) };
  });

  // The drive's screen: an earlier copy of its data, removed when the person asks.
  app.post("/api/portable/earlier-copies/remove", async (request) => {
    const body = z.object({ targetPath: z.string().min(1).max(1000), name: z.string().max(100) }).parse(request.body);
    const target = resolveTarget(body.targetPath);
    if (!(await readManifest(target))) throw badRequest("That folder is not an Outpost drive.");
    if (jobs.list({ states: ["queued", "running"], types: ["portable.build"], limit: 1 }).length > 0) {
      throw conflict("A drive is being written. Wait for it to finish, then remove the earlier copy.");
    }
    const copy = (await earlierCopiesIn(target)).find((item) => item.name === body.name);
    if (!copy) throw badRequest("That is not an earlier copy Outpost kept on this drive, so it was left alone.");
    await fs.promises.rm(path.join(target, copy.name), { recursive: true, force: true });
    return { removed: copy.name, earlierCopies: await earlierCopiesIn(target) };
  });

  app.post("/api/portable/runtimes", async (request) => {
    const body = z.object({ platforms: z.array(z.enum(PORTABLE_PLATFORMS)).min(1) }).parse(request.body);
    const job = jobs.enqueue("portable.runtimes", body, {
      title: "Download programs for portable drives",
      subject: "portable-runtimes",
      maxAttempts: 3,
    });
    return { job: toJobDto(job) };
  });
}
