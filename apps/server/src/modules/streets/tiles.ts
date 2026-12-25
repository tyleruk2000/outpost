/**
 * Streets: building them from kept country files, bringing in a set built elsewhere,
 * removing them, and what the set in use is.
 *
 * Outpost does not build anything itself: it leaves a `request.json` in the folder it
 * shares with the streets service (docker/valhalla/outpost-valhalla.sh documents that
 * contract) and follows the `status.json` the service writes, stage by stage, as the
 * task's progress. The service works in a folder of its own and swaps the new streets in
 * only once they are finished, so a failed or stopped build leaves the streets in use as
 * they were. Nothing is downloaded: the country files are already in storage.
 *
 * Hills: where terrain is installed for the area, Outpost first makes heights from it for the
 * service to build with (heights.ts, hgt.ts), in the build's work folder; the service removes
 * them when the build ends, and so does Outpost when its task ends. Without terrain the build
 * is as it always was, and the streets in use say that hills are not in them.
 *
 * Cancelling the task leaves a `cancel` file, which stops the build. Outpost stopping
 * (a restart, an update) does not: the build goes on, and the task follows it again when
 * Outpost is back.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type Bbox,
  formatBytes,
  listWords,
  type StreetsBuildState,
  type StreetsCountryFile,
  type StreetsEstimate,
  type StreetsEstimateRequest,
  type StreetsHillsEstimate,
  type StreetsRegion,
  type StreetsTileset,
} from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest, conflict } from "../../core/errors.ts";
import { assertMayOpen, resolveInside } from "../../core/fs-safe.ts";
import { type JobProgress, type JobRow, PermanentJobError, StoppedWithResult } from "../../core/jobs.ts";
import type { SidecarStatus, StreetsConnection, TilesetFile } from "./connection.ts";
import { areaOfCountry, areaOfFile, type HeightsPlan, planHeights } from "./heights.ts";
import { HEIGHTS_MARKER, heightsWhole } from "./heights-convert.ts";
import { type MakeHeights, makeHeightsInWorker } from "./heights-host.ts";

export const STREETS_BUILD_JOB = "streets.build";
/**
 * Outpost's own folder for a build's working files on another storage location. Outpost makes it (and the heights in
 * its `elevation` folder); the service works in its `build` folder. Both of those are removed when the build ends,
 * however it ends; the folder itself is kept, empty, as is anything else in it: it may be the one folder of a share
 * the service is let write to, and it is never Outpost's to delete.
 */
export const WORK_FOLDER = "outpost-streets-work";
/** The folder a build's heights are made in: in the streets' own folder, or in the work folder on another location. */
export const HEIGHTS_FOLDER = "elevation";
/** What a build's heights are made with and the room read for them. Tests put stand-ins here; nothing else changes them. */
export const streetsHeights: { make: MakeHeights; freeBytes: (dir: string) => Promise<number | null> } = {
  make: makeHeightsInWorker,
  freeBytes: async (dir) => {
    try {
      const stats = await fs.promises.statfs(dir);
      return stats.bavail * stats.bsize;
    } catch {
      return null;
    }
  },
};
/** The numbers that decide how a build is followed. Tests shorten them; nothing else changes them. */
export const streetsTimings = {
  /** How often status.json is read while a build is followed. */
  followEveryMs: 3_000,
  /** How long the service has to take a request before Outpost says it is not running. It looks every 5 s. */
  takeWithinMs: 60_000,
  /**
   * How long a cancelled build waits for the service to stop before the task ends. Short: a build queued
   * behind it waits for the service itself (whileBusy), however long the service takes to stop.
   */
  stopWithinMs: 5_000,
  /**
   * How long the service may say nothing of a build it took (it says it is idle or ready, with no id)
   * before Outpost takes it as lost (the service restarted part of the way through) and asks again.
   */
  lostAfterMs: 30_000,
  /** How long a build waits for the streets service to finish one it did not start (an hour's build, a slow stop). */
  busyWithinMs: 3 * 60 * 60_000,
  busyEveryMs: 5_000,
  /**
   * How long a status.json the service touches every 30 s (`heartbeatS`) may go untouched before
   * the service is taken as not running (its container stopped). Counted from when Outpost
   * started at the earliest, so that after a power cut the service has as long to start again.
   */
  silentAfterMs: 3 * 60_000,
  /** How long the status may be unreadable while a build is followed before Outpost says so. */
  unreadableAfterMs: 30_000,
  /**
   * The same for a service older than this Outpost, which never touches its status between stages: one
   * untouched this long is taken as not running. Longer than any stage measured (Great Britain's tiles,
   * 53 minutes on a Pi 5), and as long as a build waits for another.
   */
  legacySilentAfterMs: 3 * 60 * 60_000,
  /**
   * How long a cancel during the swap (past the service's last look for one) is followed before the task
   * ends without the service's word on it: the swap itself takes seconds, so this is only a bound.
   */
  swapWithinMs: 10 * 60_000,
};
/** Requests for one build in one run of its task: the first, and two more after the service lost it as it restarted. */
const MOST_SENDS = 3;

const START_IT = "Start it (with Docker: COMPOSE_PROFILES=routes, then “docker compose up -d”), then choose Try again on Offline maps.";
const AS_THEY_WERE = "The walking and cycling in use are as they were.";
const NOT_RUNNING = `The walking and cycling service is not running, so nothing was built. ${AS_THEY_WERE} ${START_IT}`;
const STOPPED_DURING = `The walking and cycling service stopped during the build, and is not running now. ${AS_THEY_WERE} ${START_IT}`;
const UNREADABLE = `The walking and cycling service's status cannot be read, so this build cannot be followed. ${AS_THEY_WERE} Restart its container (with Docker: “docker compose restart valhalla”), then choose Try again on Offline maps.`;
const OLD_SERVICE = `The walking and cycling service has said nothing for 3 hours and is older than this Outpost, so it is taken as not running. ${AS_THEY_WERE} Rebuild and start it (with Docker: “docker compose --profile routes up -d --build valhalla”), then choose Try again on Offline maps.`;
const REQUEST_UNREAD = `The walking and cycling service could not read the request for this build, so nothing was built. ${AS_THEY_WERE} A storage location's or a source file's path may have a character in it the service refuses: check its log (with Docker: “docker compose logs valhalla”).`;
const LOST_AGAIN = `The walking and cycling service restarted during this build ${MOST_SENDS} times, so it was not asked again. ${AS_THEY_WERE} Look at what it says (with Docker: “docker compose logs valhalla”), then choose Try again on Offline maps.`;

/** Said where terrain is installed but the service is one from before it could build with heights. */
export const OLD_FOR_HILLS =
  "the walking and cycling service on this device is older than Outpost and cannot use heights. Rebuild and restart it (with Docker: “docker compose --profile routes up -d --build valhalla”)";

/** A control character (a line break, a tab): never in a path the service is asked to read. */
const CONTROL = /\p{Cc}/u;
const CONTROL_IN_PATH =
  "A source file or storage location for this build has a line break or another control character in its path, which the streets service cannot be asked to read. Rename it, then ask again.";

/**
 * Why a build never works on a network share. Valhalla 3.9.3's tiles stage renames a sorted file over the one it
 * still holds open ("cannot rename: Input/output error" on way_nodes.bin, Pi 5 and a Synology share over SMB,
 * 24 Dec 2026), which such a share refuses; nothing Outpost puts elsewhere changes that. Its source files may still
 * be read from one.
 */
export const networkWorkWords = (name: string) =>
  `“${name}” is a network share, and a walking and cycling build cannot work on one: the routing engine renames its files in a way a network share refuses. Choose This device's own disk or a USB disk under Where it works. Source files kept on the share can still be read from there.`;
/** Said once in the history of a build whose network share was chosen before that was refused. */
export const networkFallbackWords = (name: string) =>
  `“${name}” is a network share, where a build cannot work: working on this device's own disk instead`;

/** The task a request to the service was for: its id, or its id and the try (`<id>~2`). */
export const jobOfRequest = (id: string) => id.replace(/~\d+$/, "");

// ── What a build costs ──────────────────────────────────────────────────────
//
// Measured on a Raspberry Pi 5 (8 GB, SD card) with two threads, 23 Nov 2026
// (docs/development/street-routes-measurements.md): country file size against build time,
// bytes written and the size of the result. Between the points the figures are read off a
// straight line; beyond Great Britain, along the last stretch, and said to be guesses.
const MB = 1_000_000;
const MEASURED: Array<{ input: number; seconds: number; written: number; result: number }> = [
  { input: 54 * MB, seconds: 59, written: 700 * MB, result: 77 * MB }, // Kent
  { input: 131 * MB, seconds: 142, written: 2_300 * MB, result: 185 * MB }, // Greater London
  { input: 2_210 * MB, seconds: 56 * 60, written: 53_000 * MB, result: 2_730 * MB }, // Great Britain
];
/** Memory the Great Britain build took from what was free; smaller areas were not measured, and take less. */
const GB_MEMORY = 2_300 * MB;
const GB_INPUT = MEASURED.at(-1)!.input;
/** The stages of a Great Britain build, as a share of its time: boundaries 77 s, tiles 53 min, packing 75 s. */
const STAGE_SHARE: Record<string, number> = { merge: 0.03, admins: 0.023, tiles: 0.95, extract: 0.022, swap: 0.005 };

function along(input: number, key: "seconds" | "written" | "result"): number {
  const points = MEASURED;
  if (input <= points[0]!.input) return (points[0]![key] * input) / points[0]!.input;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (input <= b.input || i === points.length - 1) return a[key] + ((b[key] - a[key]) * (input - a.input)) / (b.input - a.input);
  }
  return points.at(-1)![key];
}

// Under a gigabyte the size is said in its own unit ("120 MB"), never "0 GB".
const gb = (bytes: number) =>
  bytes < 1e9 ? formatBytes(bytes) : `${(bytes / 1e9).toLocaleString("en-GB", { maximumFractionDigits: bytes < 10e9 ? 1 : 0 })} GB`;
function minutesWords(minutes: number): string {
  if (minutes < 50) return `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round((minutes / 60) * 2) / 2;
  return hours === 1 ? "about an hour" : `about ${hours.toLocaleString("en-GB")} hours`;
}

/**
 * The first thing said of a build: how long it takes, one time for the whole of it. With hills, making their heights
 * first is counted in, not said apart as a second time (outpost-dz4h); how much longer the build itself takes with
 * heights is not measured, so the time is then a guess.
 */
export function timeWarning(minutes: number, hillsMinutes = 0): string {
  const time =
    hillsMinutes > 0
      ? `This takes ${minutesWords(minutes + hillsMinutes)} on a Raspberry Pi 5 with the hills' heights made first (a guess until it is timed)`
      : `This takes ${minutesWords(minutes)} on a Raspberry Pi 5`;
  return `${time}, which is slower for everything else while it builds. The walking and cycling in use keep working until the new ones are ready.`;
}

/**
 * Whether a build will have hills in it, said before it starts: what the heights are made from and what making
 * them takes, or that there is no terrain for the area and what to do about it.
 */
export function hillsEstimate(plan: HeightsPlan | null, oldService = false): StreetsHillsEstimate {
  if (plan && oldService)
    return {
      included: false,
      terrain: [],
      squares: 0,
      bytes: 0,
      minutes: 0,
      line: `Hills are not in this build: ${OLD_FOR_HILLS}, then build, to have them.`,
    };
  if (!plan)
    return {
      included: false,
      terrain: [],
      squares: 0,
      bytes: 0,
      minutes: 0,
      line: "Hills are not in this build: no hills and heights are installed for this area, so routes are chosen as if the ground were flat. Add hills and heights for the place first, then build, to have them.",
    };
  const from = plan.terrain.length === 1 ? `“${plan.terrain[0]}”` : "the installed hills and heights";
  return {
    included: true,
    terrain: plan.terrain,
    squares: plan.cells.length,
    bytes: plan.bytes,
    minutes: plan.minutes,
    // Their time is in the build's own line, which says one time for the whole build (`minutes`, outpost-dz4h).
    line: `Hills are in this build: heights are made first from ${from}, with nothing downloaded, so that routes prefer gentler ways. They need up to ${gb(plan.bytes)} more room where the build works, freed afterwards.`,
  };
}

export function estimateBuild(regions: StreetsRegion[], inputBytes: number, joined: boolean, totalMemory = os.totalmem()): StreetsEstimate {
  const minutes = Math.max(1, Math.ceil(along(inputBytes, "seconds") / 60) + (joined ? Math.ceil(inputBytes / (500 * MB)) : 0));
  const writtenBytes = Math.round(along(inputBytes, "written"));
  const resultBytes = Math.round(along(inputBytes, "result"));
  const memoryBytes = inputBytes <= GB_INPUT ? GB_MEMORY : Math.round((GB_MEMORY * inputBytes) / GB_INPUT);
  const freeSpaceBytes = inputBytes * (joined ? 4 : 3);
  const measured = inputBytes <= GB_INPUT * 1.05;
  const warnings: string[] = [
    timeWarning(minutes),
    `It writes about ${gb(writtenBytes)} to the disk it works on. An SD card wears with writes: build again only when the roads have changed, or work on a USB SSD.`,
    `It needs ${gb(freeSpaceBytes)} free to work in, and walking and cycling take about ${gb(resultBytes)} afterwards.`,
    inputBytes <= GB_INPUT
      ? `It takes up to ${gb(memoryBytes)} of memory (measured for Great Britain; smaller areas take less).`
      : `It may take ${gb(memoryBytes)} of memory or more.`,
  ];
  if (!measured)
    warnings.push(
      "This is larger than anything built on a Raspberry Pi so far (Great Britain, 2.2 GB): the figures are guesses. Expect several hours, and choose a smaller area if this computer has 4 GB of memory.",
    );
  else if (totalMemory < 6e9 && inputBytes > 500 * MB)
    warnings.push(
      `This computer has ${gb(totalMemory)} of memory. Great Britain took 2.3 GB on top of everything else running: a smaller area (a county, a city) is the safer choice.`,
    );
  if (joined) warnings.push("Several source files are joined into one first, which takes longer and needs more room.");
  return { regions, inputBytes, joined, minutes, memoryBytes, writtenBytes, freeSpaceBytes, resultBytes, measured, warnings };
}

// ── The task ────────────────────────────────────────────────────────────────

interface FileRef {
  locationId: string;
  relPath: string;
}

export interface StreetsBuildPayload {
  [key: string]: unknown;
  name: string;
  /** Build: the country files, joined in this order. */
  files?: FileRef[];
  regions?: StreetsRegion[];
  /** Where the working files go, when not in the streets' own volume. */
  workLocationId?: string | null;
  /** Import: a tiles file built elsewhere. */
  import?: FileRef;
  expectedMs?: number | null;
  /**
   * The places asked for, by name too: the files and the places kept from the streets in use are
   * worked out when the build starts, so that one queued behind another builds on what that one made.
   */
  requested?: Array<{ regionId: string; name: string; country?: string | null }>;
  /** Keep the places the streets in use have (with a kept file still) beside those asked for. */
  keep?: boolean;
  /** Set by the person on Offline maps: a failed build no longer shown there. Cleared when it is tried again. */
  dismissed?: boolean;
  /**
   * The id of the request the service was last asked, while the task follows it: the task's id
   * for the first, `<id>~2` and on for each request after (Try again, or asked again after the
   * service lost it). Cleared when the task ends, so that Try again asks afresh.
   */
  sent?: string | null;
  /** How many requests this task has made, for the next one's id. */
  sends?: number;
  /** Heights made from installed terrain for this build: how many squares at most, from which terrain. Null with none. */
  heights?: { squares: number; terrain: string[] } | null;
}

const STAGES: Record<string, string> = {
  heights: "Making heights from the terrain",
  merge: "Joining the source files",
  admins: "Reading boundaries",
  tiles: "Building walking and cycling (the long part)",
  extract: "Packing the streets",
  import: "Copying the streets",
  swap: "Starting the new streets",
  remove: "Removing the streets",
};

/**
 * A stage's words with the time left of the build: what is left by the clock, or what the
 * stages after this one take if more. Once this stage has run past where the estimate had
 * it ended (a Pi building Great Britain for over an hour), no countdown can be trusted: it
 * says so instead of "about 2 minutes left" while the long stage goes on.
 */
export function timeLeftText(words: string, stages: string[], at: number, expectedMs: number, elapsedMs: number): string {
  const share = (list: string[]) => list.reduce((sum, s) => sum + (STAGE_SHARE[s] ?? 0), 0);
  const total = share(stages) || 1;
  const after = (expectedMs * share(stages.slice(at + 1))) / total;
  const byClock = expectedMs - elapsedMs;
  if (byClock < after) return `${words}: taking longer than usual`;
  const left = Math.max(1, Math.round(byClock / 60_000));
  return `${words}: about ${left} minute${left === 1 ? "" : "s"} left of the build`;
}

function stagesOf(payload: StreetsBuildPayload): string[] {
  if (payload.import) return ["import", "swap"];
  return [
    ...(payload.heights ? ["heights"] : []),
    ...((payload.files?.length ?? 0) > 1 ? ["merge"] : []),
    "admins",
    "tiles",
    "extract",
    "swap",
  ];
}

export function tilesetOf(file: TilesetFile | null | undefined): StreetsTileset | null {
  if (!file) return null;
  const regions: StreetsRegion[] = file.regions ?? [];
  const countries = [
    ...new Set(
      regions
        .map((r) => r.country)
        .filter((c): c is string => Boolean(c))
        .map((c) => c.toUpperCase()),
    ),
  ];
  const dates = regions
    .map((r) => r.dataDate)
    .filter((d): d is string => Boolean(d))
    .sort();
  return {
    name: file.name,
    regions,
    countries,
    extracts: file.extracts,
    builtAt: file.builtAt,
    sizeBytes: file.tarBytes,
    valhalla: file.valhalla,
    dataDate: dates.at(-1) ?? null,
    hills: file.hills && file.hills.squares > 0 ? { terrain: file.hills.terrain, squares: file.hills.squares } : null,
  };
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

export interface StreetsTiles {
  countryFiles(): StreetsCountryFile[];
  estimate(regionIds: string[], coming?: StreetsEstimateRequest["coming"]): StreetsEstimate;
  /** The same, with whether hills will be in the build (read from the source files' headers and the installed terrain). */
  estimateWithHills(regionIds: string[], coming?: StreetsEstimateRequest["coming"]): Promise<StreetsEstimate>;
  /** Whether installed terrain reaches the streets in use: for saying what building again would add. */
  terrainForCurrent(): boolean;
  /** Whether the service builds with heights; false for one older than this Outpost. */
  canHeights(): boolean;
  build(input: { regions: string[]; workLocationId?: string }): { jobId: string; estimate: StreetsEstimate };
  /**
   * Refuses, in words, a storage location a build may not work on: one not known, not connected, or a network
   * share. For a choice made now (Keep a map checks it before a source file is fetched).
   */
  assertWorkLocation(locationId: string): void;
  /**
   * A build asked for as a consequence of something else (Keep a map, once the source file is kept):
   * started now with the streets in use kept, or, while another build runs, kept waiting and started
   * once that one has finished. Offline maps says it is waiting. Its work location was chosen before (and
   * checked then): a network share named still, from before a build could not work on one, is not refused
   * but replaced by this device's own disk when the build starts, and its history says so.
   */
  buildOrWait(input: { regions: string[]; workLocationId?: string }): { jobId: string; waiting: boolean };
  /** The builds under way and waiting, oldest first: the first is the one the service is (or will be) on. */
  queue(): JobRow[];
  /** The last build, when it failed and the person has not dismissed it from Offline maps. */
  lastFailure(): JobRow | null;
  /** Takes a failed build off Offline maps. */
  dismiss(jobId: string): void;
  /** The regions a build adding these keeps: those in the streets in use (with a kept file still) and these. */
  adding(regionIds: string[]): string[];
  importFile(input: { locationId: string; relPath: string; name?: string }): { jobId: string };
  remove(): Promise<void>;
  tileset(): StreetsTileset | null;
  /** A build under way or waiting, or the last one that failed (until a newer one starts). */
  buildState(): StreetsBuildState | null;
  /** Called by the job runner when a build's task has ended, however it ended. */
  settled(job: JobRow): void;
  /** Called by the job runner before a build is tried again: refuses one for places already being built or waiting. */
  beforeResume(job: JobRow): void;
  runJob(input: {
    jobId: string;
    payload: StreetsBuildPayload;
    signal: AbortSignal;
    progress: (update: JobProgress) => void;
  }): Promise<Record<string, unknown>>;
}

export function createStreetsTiles(ctx: AppContext, connection: StreetsConnection): StreetsTiles {
  const dir = connection.dir;
  const file = (name: string) => resolveInside(dir, name);
  /** When this Outpost started: a service quiet since before then is given as long again to show it runs. */
  const startedAt = Date.now();
  // A build waiting was once kept in this file; it is a queued task now. One left by an earlier build is not read.
  const oldWaiting = path.join(ctx.config.dataDir, "streets-waiting.json");
  if (fs.existsSync(oldWaiting)) {
    ctx.log.warn({ file: oldWaiting }, "a walking and cycling build waiting in an old file was not read; ask for it again");
    fs.rmSync(oldWaiting, { force: true });
  }
  // The service's build is heavy work on this computer (2.3 GB for Great Britain), though not in Outpost's
  // process: counted by the memory gate while the service says it is building, so that a heavy task does not
  // start beside it when memory is low.
  ctx.jobs.addOutsideWork(() => {
    const said = connection.status();
    if (said?.state !== "building" || !said.id || said.stage === "remove" || quiet(said) !== null) return [];
    const job = ctx.jobs.get(jobOfRequest(said.id));
    return [
      {
        id: job?.id ?? said.id,
        type: STREETS_BUILD_JOB,
        title: job?.title ?? `${said.name ?? "Streets"}: walking and cycling`,
        state: "running",
      },
    ];
  });

  function countryFiles(): StreetsCountryFile[] {
    const { storage } = ctx.services;
    const locations = new Map(storage.list().map((l) => [l.id, l]));
    const best = new Map<string, StreetsCountryFile>();
    for (const { row, meta } of ctx.services.countryFiles.keptFiles()) {
      if (row.status !== "installed" || !storage.isAvailable(row.locationId)) continue;
      const entry: StreetsCountryFile = {
        regionId: meta.regionId,
        name: meta.name,
        country: meta.country,
        dataDate: meta.dataDate,
        bytes: row.sizeBytes,
        locationId: row.locationId,
        locationName: locations.get(row.locationId)?.name ?? "Unknown location",
        collectionId: row.id,
      };
      const had = best.get(meta.regionId);
      if (!had || (entry.dataDate ?? "") > (had.dataDate ?? "")) best.set(meta.regionId, entry);
    }
    return [...best.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));
  }

  function chosen(regionIds: string[]) {
    if (regionIds.length === 0) throw badRequest("Choose at least one place to build walking and cycling for.");
    const files = countryFiles();
    return [...new Set(regionIds)].map((id) => {
      const found = files.find((f) => f.regionId === id);
      if (!found)
        throw badRequest(
          `There is no kept source file for “${id}” on a connected storage location. Add the place with its source file kept, under Offline maps, first.`,
        );
      return found;
    });
  }

  function estimate(regionIds: string[], coming: NonNullable<StreetsEstimateRequest["coming"]> = []) {
    const files = [
      ...(regionIds.length > 0 || coming.length === 0 ? chosen(regionIds) : []),
      // Files on their way (Keep a map downloads them first): their size as Check size found it.
      ...coming.map((c) => ({ ...c, dataDate: null })),
    ];
    return estimateBuild(
      files.map((f) => ({ regionId: f.regionId, name: f.name, country: f.country, dataDate: f.dataDate })),
      files.reduce((sum, f) => sum + f.bytes, 0),
      files.length > 1,
    );
  }

  /** The area of each kept file (its header's box, else its country's), and each country's box for files on their way. */
  async function areasOf(
    kept: Array<{ path: string; country: string | null }>,
    coming: Array<{ country: string | null }> = [],
  ): Promise<Bbox[]> {
    const areas: Bbox[] = [];
    for (const each of kept) {
      const box = (await areaOfFile(each.path)) ?? areaOfCountry(each.country);
      if (box) areas.push(box);
    }
    for (const each of coming) {
      const box = areaOfCountry(each.country);
      if (box) areas.push(box);
    }
    return areas;
  }

  async function estimateWithHills(regionIds: string[], coming: NonNullable<StreetsEstimateRequest["coming"]> = []) {
    const base = estimate(regionIds, coming);
    const kept = (regionIds.length > 0 || coming.length === 0 ? chosen(regionIds) : []).map((f) => ({
      path: ctx.services.collections.absolutePath(f.collectionId),
      country: f.country,
    }));
    const hills = hillsEstimate(planHeights(ctx, await areasOf(kept, coming)), !canHeights());
    const [, ...rest] = base.warnings;
    const time = timeWarning(base.minutes, hills.included ? hills.minutes : 0);
    return { ...base, hills, warnings: [time, ...rest, hills.line] };
  }

  /** Whether the service builds with heights: one older than this Outpost does not say so, and is made none. */
  const canHeights = () => connection.status()?.heights === true;

  /** The squares being made for a build's heights now, by task: Offline maps shows it as building, not waiting. */
  const making = new Map<string, { done: number; total: number; since: number }>();

  /** Builds under way or waiting, oldest first: the queue runs one at a time, in this order. */
  function activeJobs() {
    return ctx.jobs.list({ states: ["queued", "running", "paused"], types: [STREETS_BUILD_JOB] }).reverse();
  }

  function assertInstalled() {
    if (!connection.installed())
      throw badRequest(
        "Streets for routes are not installed. They are an optional add-on: with Docker, set COMPOSE_PROFILES=routes and start Outpost again.",
      );
  }

  /** The places a build under way or waiting is for, as far as its record says. */
  function placesOf(job: JobRow): Set<string> {
    const payload = job.payload as StreetsBuildPayload;
    return new Set([
      ...(payload.requested ?? []).map((r) => r.regionId),
      ...(payload.regions ?? []).flatMap((r) => (r.regionId ? [r.regionId] : [])),
    ]);
  }

  /** Asking again for what is being built, or already waiting, would build the same for an hour again: said instead. */
  function assertNotAsked(regionIds: string[], names: string[], except?: string) {
    for (const job of activeJobs()) {
      if (job.id === except) continue;
      const has = placesOf(job);
      if (regionIds.length > 0 && regionIds.every((id) => has.has(id)))
        throw conflict(
          job.state === "running"
            ? `Walking and cycling for ${listWords(names)} are already being built.`
            : `Walking and cycling for ${listWords(names)} are already waiting to be built.`,
        );
    }
  }

  /**
   * A build of these places, as a task on the streets queue (one at a time): it starts now, or once
   * the one in front has finished. Its files are worked out when it starts. `keep`: with the places
   * the streets in use have.
   */
  function assertWorkLocation(locationId: string) {
    const location = ctx.services.storage.list().find((l) => l.id === locationId);
    if (!location) throw badRequest("That storage location is not known.");
    if (location.kind === "network") throw badRequest(networkWorkWords(location.name));
    if (!ctx.services.storage.isAvailable(location.id))
      throw badRequest(ctx.services.storage.unavailableMessage(location, `“${location.name}” is not connected.`));
  }

  function enqueue(input: { regions: string[]; workLocationId?: string; keep: boolean; remembered: boolean }) {
    assertInstalled();
    const files = chosen(input.regions);
    assertNotAsked(
      files.map((f) => f.regionId),
      files.map((f) => f.name),
    );
    if (input.workLocationId) {
      const location = ctx.services.storage.list().find((l) => l.id === input.workLocationId);
      if (!location) throw badRequest("That storage location is not known.");
      // A network share remembered from before is replaced as the build starts (send), and said there.
      if (location.kind !== "network" || !input.remembered) assertWorkLocation(location.id);
    }
    for (const f of files) {
      const row = ctx.services.collections.get(f.collectionId);
      if (row && CONTROL.test(ctx.services.storage.resolve(row.locationId, row.relPath))) throw badRequest(CONTROL_IN_PATH);
    }
    if (input.workLocationId && CONTROL.test(ctx.services.storage.resolve(input.workLocationId, WORK_FOLDER)))
      throw badRequest(CONTROL_IN_PATH);
    const est = estimate(input.keep ? adding(input.regions) : input.regions);
    const name = listWords(files.map((f) => f.name));
    const waiting = activeJobs().length > 0;
    const payload: StreetsBuildPayload = {
      name,
      requested: files.map((f) => ({ regionId: f.regionId, name: f.name, country: f.country })),
      keep: input.keep,
      workLocationId: input.workLocationId ?? null,
      expectedMs: est.minutes * 60_000,
    };
    // No subject: a source file may be removed while its build waits, and the build then says so.
    const job = ctx.jobs.enqueue(STREETS_BUILD_JOB, payload, { title: `${name}: walking and cycling`, maxAttempts: 1 });
    ctx.events.publish({ type: "streets.changed" });
    ctx.events.publish({ type: "maps.changed" });
    return { jobId: job.id, estimate: est, waiting };
  }

  function build(input: { regions: string[]; workLocationId?: string }) {
    const { jobId, estimate: est } = enqueue({ ...input, keep: false, remembered: false });
    return { jobId, estimate: est };
  }

  function buildOrWait(input: { regions: string[]; workLocationId?: string }) {
    const { jobId, waiting } = enqueue({ ...input, keep: true, remembered: true });
    return { jobId, waiting };
  }

  /** Works out, as it starts, what a build asked for by place builds: the files kept now, and the places kept from those in use. */
  function resolve(payload: StreetsBuildPayload): StreetsBuildPayload {
    if (!payload.requested) return payload;
    const files = countryFiles();
    for (const asked of payload.requested) {
      if (!files.some((f) => f.regionId === asked.regionId))
        throw new PermanentJobError(
          `${asked.name}'s source file is no longer kept on a connected storage location, so walking and cycling for it cannot be built. Add ${asked.name} again with its source file kept, then try again.`,
        );
    }
    const ids = payload.keep ? adding(payload.requested.map((r) => r.regionId)) : payload.requested.map((r) => r.regionId);
    const chosenFiles = chosen(ids);
    const est = estimate(ids);
    return {
      ...payload,
      name: listWords(chosenFiles.map((f) => f.name)),
      files: chosenFiles.map((f) => {
        const row = ctx.services.collections.get(f.collectionId)!;
        return { locationId: row.locationId, relPath: row.relPath };
      }),
      regions: est.regions,
      expectedMs: est.minutes * 60_000,
    };
  }

  /** The places a build adding these keeps: those in the streets in use (with a kept file still) and these. */
  function adding(regionIds: string[]) {
    // One set of streets is in use at a time: the places it has already, with a kept file still, and these.
    const kept = new Set(countryFiles().map((f) => f.regionId));
    const had = (tilesetOf(connection.status()?.current)?.regions ?? [])
      .map((r) => r.regionId)
      .filter((id): id is string => id !== null && kept.has(id));
    return [...new Set([...had, ...regionIds])];
  }

  function importFile(input: { locationId: string; relPath: string; name?: string }) {
    assertInstalled();
    const resolved = ctx.services.storage.resolve(input.locationId, input.relPath);
    if (!resolved.endsWith(".tar")) throw badRequest("Choose a streets file: a .tar made by deploy/valhalla/build-tiles.sh.");
    if (!fs.existsSync(resolved)) throw badRequest("That file is not there.");
    const name = input.name?.trim() || path.basename(resolved, ".tar");
    const job = ctx.jobs.enqueue(
      STREETS_BUILD_JOB,
      { name, import: { locationId: input.locationId, relPath: input.relPath }, expectedMs: null } satisfies StreetsBuildPayload,
      { title: `${name}: walking and cycling, brought in`, maxAttempts: 1 },
    );
    ctx.events.publish({ type: "streets.changed" });
    return { jobId: job.id };
  }

  /** Leaves a request for the service, written whole and renamed into place, so it never reads half of one. */
  function ask(request: Record<string, unknown>) {
    const tmp = file("request.json.part");
    fs.writeFileSync(tmp, JSON.stringify(request));
    fs.renameSync(tmp, file("request.json"));
  }

  async function waitFor(
    test: (status: SidecarStatus | null) => boolean,
    withinMs: number,
    signal?: AbortSignal,
  ): Promise<SidecarStatus | null> {
    const until = Date.now() + withinMs;
    for (;;) {
      const status = connection.status();
      if (test(status)) return status;
      if (Date.now() > until || signal?.aborted) return status;
      await sleep(Math.min(streetsTimings.followEveryMs, 1000), signal);
    }
  }

  /**
   * Whether the service is not running, by how long since anything touched status.json (counted
   * from when Outpost started at the earliest): "stopped" when it says it touches it every so
   * often and nothing has for `silentAfterMs`; "old" when it is a service older than this Outpost,
   * which never says so, saying it is building and untouched for `legacySilentAfterMs`; else null.
   */
  function quiet(status: SidecarStatus | null): "stopped" | "old" | null {
    if (!status) return null;
    const touched = connection.touchedAt();
    if (touched === null) return null;
    const silent = Date.now() - Math.max(touched, startedAt);
    if (status.heartbeatS) return silent > streetsTimings.silentAfterMs ? "stopped" : null;
    return status.state === "building" && silent > streetsTimings.legacySilentAfterMs ? "old" : null;
  }
  /** The words for a service that is not running: before a build (`during` false) or part of the way through. */
  const notRunning = (kind: "stopped" | "old", during: boolean) =>
    new PermanentJobError(kind === "old" ? OLD_SERVICE : during ? STOPPED_DURING : NOT_RUNNING);

  /**
   * Waits while the service is building something that is not this task's request (one cancelled and
   * slow to stop, one Outpost did not start, or an earlier try of this task), up to a bound; a cancel
   * while waiting stops nothing of the other's. A service that has stopped is said at once.
   */
  async function whileBusy(signal: AbortSignal, progress: (update: JobProgress) => void) {
    const until = Date.now() + streetsTimings.busyWithinMs;
    let said = false;
    for (;;) {
      const status = connection.status();
      const stopped = quiet(status);
      if (stopped) throw notRunning(stopped, false);
      if (status?.state !== "building") return;
      if (!said) {
        const message = "Waiting for the streets service to finish the build it is doing";
        progress({ current: 0, total: null, message, stage: message });
        said = true;
      }
      if (Date.now() > until)
        throw new PermanentJobError(
          "The walking and cycling service was still busy with another build after 3 hours. Choose Try again on Offline maps once it has finished.",
        );
      await sleep(streetsTimings.busyEveryMs, signal);
      if (signal.aborted) throw new DOMException("Stopped.", "AbortError");
    }
  }

  async function runJob({ jobId, payload: given, signal, progress }: Parameters<StreetsTiles["runJob"]>[0]) {
    let payload = given;
    /** Keeps what the task now knows with it, so that a restart, and Try again, read it. */
    const keep = (next: StreetsBuildPayload) => {
      payload = next;
      ctx.jobs.annotate(jobId, next);
    };
    // Tried again after the person dismissed its failure: a new failure is shown again.
    if (payload.dismissed) keep({ ...payload, dismissed: false });
    // A build asked for by an Outpost from before requests were named by try (its record says nothing of one):
    // followed by its own id while the service is on it or has finished it, rather than asked for again.
    const said = connection.status();
    if (payload.sent === undefined && said?.id === jobId && (said.state === "building" || said.state === "ready"))
      keep({ ...payload, sends: 1, sent: jobId });
    const ours = (s: SidecarStatus | null) => Boolean(payload.sent) && s?.id === payload.sent;
    let stages = stagesOf(payload);

    /** Leaves a request for the service; first waits while it is busy with another build. */
    async function send() {
      if (!connection.installed()) throw new PermanentJobError("Streets for routes are not installed, so nothing can build them.");
      if (!payload.import && !payload.files && !payload.requested) {
        ctx.log.error({ job: jobId, payload }, "a walking and cycling build's record names no places");
        throw new PermanentJobError(
          "This build's record is damaged: it names no places. Ask for walking and cycling again on Offline maps.",
        );
      }
      await whileBusy(signal, progress);
      let next = resolve(payload);
      // A network share chosen before a build could not work on one: this device's own disk instead, said once.
      const share = next.workLocationId ? ctx.services.storage.list().find((l) => l.id === next.workLocationId) : undefined;
      if (share?.kind === "network") {
        next = { ...next, workLocationId: null };
        keep(next);
        const words = networkFallbackWords(share.name);
        ctx.log.info(
          { job: jobId, location: share.id },
          "a walking and cycling build named a network share to work on; it works on the streets' own disk",
        );
        progress({ current: 0, total: null, message: words, stage: words });
      }
      const request: Record<string, unknown> = { name: next.name };
      if (next.import) {
        request.import = ctx.services.storage.resolve(next.import.locationId, next.import.relPath);
      } else {
        const files = next.files ?? [];
        for (const f of files) {
          if (!ctx.services.storage.isAvailable(f.locationId)) {
            const location = ctx.services.storage.list().find((l) => l.id === f.locationId);
            const away = `“${location?.name ?? "A storage location"}”, where a source file is kept, is not connected. Connect it and try again.`;
            throw new PermanentJobError(location ? ctx.services.storage.unavailableMessage(location, away) : away);
          }
        }
        request.extracts = files.map((f) => ctx.services.storage.resolve(f.locationId, f.relPath));
        request.regions = next.regions ?? [];
        if (next.workLocationId) {
          const work = await ctx.services.storage.resolveChecked(next.workLocationId, WORK_FOLDER);
          await fs.promises.mkdir(work, { recursive: true });
          request.work = work;
        }
        // Hills: heights made from the installed terrain, where it reaches the area, before the service is asked.
        const countries = new Map((next.regions ?? []).map((r, index) => [index, r.country]));
        const plan = canHeights()
          ? planHeights(
              ctx,
              await areasOf((request.extracts as string[]).map((each, index) => ({ path: each, country: countries.get(index) ?? null }))),
            )
          : null;
        const heightsDir = heightsDirOf(next, request.work as string | undefined);
        next = { ...next, heights: plan ? { squares: plan.cells.length, terrain: plan.terrain } : null };
        if (!plan) await fs.promises.rm(heightsDir, { recursive: true, force: true }).catch(() => undefined);
        else {
          keep(next);
          stages = stagesOf(next);
          const made = await makeHeights(plan, heightsDir, next);
          if (made.written.length > 0) {
            request.elevation = next.workLocationId ? "work" : "home";
            request.hills = { terrain: plan.terrain, squares: made.written.length };
          } else {
            // Terrain that turned out to hold nothing above the sea here: built as without it.
            await fs.promises.rm(heightsDir, { recursive: true, force: true }).catch(() => undefined);
            next = { ...next, heights: null };
          }
        }
      }
      for (const path of [request.import, request.work, ...((request.extracts as string[] | undefined) ?? [])])
        if (typeof path === "string" && CONTROL.test(path)) throw new PermanentJobError(CONTROL_IN_PATH);
      // Never an id the service's status already shows (a failure of an earlier try, or of a build from before
      // requests were named by try): it would be read back as this request's answer.
      const shown = connection.status()?.id;
      let sends = (next.sends ?? 0) + 1;
      const idOf = (n: number) => (n === 1 ? jobId : `${jobId}~${n}`);
      while (idOf(sends) === shown) sends += 1;
      next = { ...next, sends, sent: idOf(sends) };
      // Kept with the task before it is asked, so that its stages, and a restart following it, read what it builds.
      keep(next);
      stages = stagesOf(payload);
      fs.rmSync(file("cancel"), { force: true });
      ask({ id: payload.sent, ...request });
      progress({ current: 0, total: stages.length, message: "Waiting for the streets service", stage: "Waiting for the streets service" });
    }

    /** Where this build's heights are made: with its working files on another location, or in the streets' own folder. */
    function heightsDirOf(of: StreetsBuildPayload, work?: string) {
      if (of.workLocationId) return path.join(work ?? ctx.services.storage.resolve(of.workLocationId, WORK_FOLDER), HEIGHTS_FOLDER);
      return file(HEIGHTS_FOLDER);
    }

    /**
     * The heights for this build, made now unless the folder holds them whole already (a second request for the
     * same build). The room is checked first, for the heights and for the build after them, and said in words.
     */
    async function makeHeights(plan: HeightsPlan, dir: string, of: StreetsBuildPayload) {
      const had = heightsWhole(dir, plan.key);
      if (had) return had;
      await fs.promises.rm(dir, { recursive: true, force: true });
      const where = of.workLocationId
        ? `“${ctx.services.storage.list().find((l) => l.id === of.workLocationId)?.name ?? "the storage location it works on"}”`
        : "the streets' own disk (the valhalla-tiles volume)";
      const inputBytes = (of.files ?? []).reduce((sum, f) => {
        try {
          return sum + fs.statSync(ctx.services.storage.resolve(f.locationId, f.relPath)).size;
        } catch {
          return sum;
        }
      }, 0);
      const buildBytes = inputBytes * ((of.files?.length ?? 0) > 1 ? 4 : 3);
      const free = await streetsHeights.freeBytes(path.dirname(dir));
      if (free !== null && free < plan.bytes + buildBytes)
        throw new PermanentJobError(
          `Not enough free space on ${where}: the heights for hills need up to ${gb(plan.bytes)} and the build about ${gb(buildBytes)} more, and ${gb(free)} is free. ${AS_THEY_WERE} Free some space there, or choose another disk under Where it works, then try again.`,
        );
      // The archives are read by a process of its own: the same refusal the server's own readers give, before it starts.
      for (const archive of plan.archives) assertMayOpen(archive.path);
      const total = plan.cells.length;
      const say = (done: number) => {
        making.set(jobId, { done, total, since: making.get(jobId)?.since ?? Date.now() });
        const message = `${STAGES.heights}: ${done} of ${total} square${total === 1 ? "" : "s"}`;
        progress({ current: 0, total: stages.length, message, ...(done === 0 ? { stage: STAGES.heights } : {}) });
      };
      say(0);
      ctx.events.publish({ type: "streets.changed" });
      try {
        const made = await streetsHeights.make({ archives: plan.archives, cells: plan.cells, dir }, { signal, progress: say });
        await fs.promises.writeFile(path.join(dir, HEIGHTS_MARKER), JSON.stringify({ key: plan.key, ...made }));
        return made;
      } catch (error) {
        await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
        if (signal.aborted) throw new DOMException("Stopped.", "AbortError");
        ctx.log.error({ err: error, job: jobId }, "the heights for a walking and cycling build could not be made");
        throw new PermanentJobError(
          `The heights for hills could not be made from the installed terrain: ${error instanceof Error ? error.message : String(error)} ${AS_THEY_WERE}`,
        );
      } finally {
        making.delete(jobId);
        ctx.events.publish({ type: "streets.changed" });
      }
    }

    /** Removes this build's heights: the service does when its build ends; this is for a build that never reached it. */
    async function dropHeights() {
      if (!payload.heights) return;
      try {
        await fs.promises.rm(heightsDirOf(payload), { recursive: true, force: true });
      } catch {
        // Its location is away, or the service has it: the service removes it as it starts.
      }
    }

    /**
     * Cancelled: stop the build (the streets in use stay), with a cancel naming its request; one that
     * came too late, once the service had put the new streets in use, says so. Paused or shutting
     * down: leave it building, to be followed again.
     */
    async function stopped(stop: AbortSignal): Promise<never> {
      if (stop.reason === "cancelled") {
        fs.rmSync(file("request.json"), { force: true });
        if (payload.sent) fs.writeFileSync(file("cancel"), payload.sent);
        // The service stops at its next look for a cancel (within seconds); once it is swapping, past its last
        // look, the task waits for its last word on the swap, however long that takes, so that what the task
        // says is what happened. Bounded all the same, and never past a service that has stopped.
        const asked = Date.now();
        let end = connection.status();
        for (;;) {
          end = connection.status();
          if (!ours(end) || end!.state !== "building" || quiet(end)) break;
          const waited = Date.now() - asked;
          if (waited > streetsTimings.swapWithinMs || (waited > streetsTimings.stopWithinMs && end!.stage !== "swap")) break;
          await sleep(Math.min(streetsTimings.followEveryMs, 1000));
        }
        connection.forget();
        ctx.events.publish({ type: "streets.changed" });
        if (ours(end) && end!.state === "ready") {
          const tileset = tilesetOf(end!.current);
          ctx.log.warn({ job: jobId }, "a walking and cycling build was cancelled after its streets were put in use");
          ctx.events.publish({ type: "maps.changed" });
          throw new StoppedWithResult({
            inUse: true,
            name: tileset?.name ?? payload.name,
            sizeBytes: tileset?.sizeBytes ?? null,
            message: "The cancel came too late: the new walking and cycling were already in use.",
          });
        }
      }
      throw new DOMException("Stopped.", "AbortError");
    }

    try {
      let sendsNow = 0;
      /** Since when the request followed now was left (or this run began following it). */
      let since = Date.now();
      let lostSince: number | null = null;
      let unreadableSince: number | null = null;
      let lastStage = "";
      for (;;) {
        if (!payload.sent) {
          if (sendsNow >= MOST_SENDS) throw new PermanentJobError(LOST_AGAIN);
          // Not running: said at once, with nothing left for a service started later to build.
          const stopped = quiet(connection.status());
          if (stopped) throw notRunning(stopped, false);
          await send();
          sendsNow += 1;
          since = Date.now();
          lostSince = null;
        }
        const status = connection.status();
        const waiting = fs.existsSync(file("request.json"));
        if (ours(status)) {
          lostSince = null;
          unreadableSince = null;
          if (status!.state === "ready") break;
          if (status!.state === "failed") {
            connection.forget();
            ctx.events.publish({ type: "streets.changed" });
            if (status!.stage === "request") throw new PermanentJobError(REQUEST_UNREAD);
            throw new PermanentJobError(status!.message ?? `Walking and cycling could not be built. ${AS_THEY_WERE}`);
          }
          const stopped = quiet(status);
          if (stopped) throw notRunning(stopped, true);
          const stage = status!.stage ?? "";
          if (stage) {
            const at = Math.max(0, stages.indexOf(stage));
            const words = STAGES[stage] ?? status!.message ?? stage;
            let message = words;
            if (payload.expectedMs && status!.startedAt)
              message = timeLeftText(words, stages, at, payload.expectedMs, Date.now() - status!.startedAt);
            progress({ current: at, total: stages.length, message, ...(stage !== lastStage ? { stage: words } : {}) });
            if (stage !== lastStage) ctx.events.publish({ type: "streets.changed" });
            lastStage = stage;
          }
        } else if (status === null) {
          // Missing or unreadable (a service is never seen half-way through writing it): not followed for ever.
          unreadableSince ??= Date.now();
          if (Date.now() - unreadableSince > streetsTimings.unreadableAfterMs) {
            if (waiting) fs.rmSync(file("request.json"), { force: true });
            throw new PermanentJobError(
              connection.installed() ? UNREADABLE : "Streets for routes are no longer installed, so nothing can build them.",
            );
          }
        } else if (waiting) {
          // Not taken yet: a service that is not running never takes it, and what is left is taken back.
          unreadableSince = null;
          const stopped = quiet(status);
          if (stopped || Date.now() - since > streetsTimings.takeWithinMs) {
            fs.rmSync(file("request.json"), { force: true });
            throw notRunning(stopped ?? "stopped", false);
          }
        } else {
          unreadableSince = null;
          const stopped = quiet(status);
          if (stopped) throw notRunning(stopped, true);
          // Taken, and its id could not be read either: the service says so, since this request was left.
          if (status.state === "failed" && status.stage === "request" && status.id === null && (status.finishedAt ?? 0) >= since)
            throw new PermanentJobError(REQUEST_UNREAD);
          // Taken, and then nothing said of it: the service takes a request a moment before it says so, so
          // only a long silence means it lost it, as it does when it restarts part of the way through (a power
          // cut). It builds on a copy, so asking again is safe; send() waits first if it is building another.
          lostSince ??= Date.now();
          if (Date.now() - lostSince > streetsTimings.lostAfterMs) {
            ctx.log.warn({ job: jobId, request: payload.sent, status: status.state }, "the streets service lost a build; asking it again");
            keep({ ...payload, sent: null });
            progress({ message: "The walking and cycling service restarted; asking it again", stage: "Asked the streets service again" });
            continue;
          }
        }
        await sleep(streetsTimings.followEveryMs, signal);
        if (signal.aborted) return await stopped(signal);
      }
    } catch (error) {
      // Ended (failed or cancelled): Try again asks afresh. Paused or shutting down: followed again, as it is.
      if (!signal.aborted || signal.reason === "cancelled") {
        await dropHeights();
        keep({ ...payload, sent: null });
      }
      throw error;
    }
    await dropHeights();
    connection.forget();
    progress({ current: stages.length, total: stages.length, message: "Ready" });
    ctx.events.publish({ type: "streets.changed" });
    ctx.events.publish({ type: "maps.changed" });
    const tileset = tilesetOf(connection.status()?.current);
    return { name: tileset?.name ?? payload.name, sizeBytes: tileset?.sizeBytes ?? null };
  }

  /** A build that has ended asks afresh when tried again, whatever ended it (Outpost going down with it, too). */
  function settled(job: JobRow) {
    const payload = job.payload as StreetsBuildPayload;
    if (job.state !== "succeeded" && payload?.sent) ctx.jobs.annotate(job.id, { ...payload, sent: null });
  }

  /** Try again on a build of places already being built, or waiting, is refused as asking for them again is. */
  function beforeResume(job: JobRow) {
    const payload = job.payload as StreetsBuildPayload;
    const ids = [...placesOf(job)];
    const names = payload.requested?.map((r) => r.name) ?? payload.regions?.map((r) => r.name) ?? [];
    assertNotAsked(ids, names.length > 0 ? names : [payload.name], job.id);
  }

  return {
    countryFiles,
    estimate,
    estimateWithHills,
    canHeights,
    terrainForCurrent() {
      const regions = tilesetOf(connection.status()?.current)?.regions ?? [];
      const areas = regions.map((r) => areaOfCountry(r.country)).filter((box): box is Bbox => box !== null);
      return planHeights(ctx, areas) !== null;
    },
    build,
    assertWorkLocation,
    buildOrWait,
    queue: activeJobs,
    lastFailure() {
      // The build that ended last, not the one asked for last: one tried again ends after those asked for since.
      const ended = ctx.jobs
        .list({ types: [STREETS_BUILD_JOB], states: ["succeeded", "failed", "cancelled"], limit: 20 })
        .sort((a, b) => (b.finishedAt ?? b.updatedAt) - (a.finishedAt ?? a.updatedAt));
      const last = ended[0];
      return last?.state === "failed" && !(last.payload as StreetsBuildPayload).dismissed ? last : null;
    },
    dismiss(jobId) {
      const job = ctx.jobs.get(jobId);
      if (!job || job.type !== STREETS_BUILD_JOB) throw new AppError("not_found", "That build was not found.");
      if (job.state !== "failed") throw conflict("Only a build that failed can be dismissed.");
      ctx.jobs.annotate(jobId, { ...(job.payload as StreetsBuildPayload), dismissed: true });
      ctx.events.publish({ type: "maps.changed" });
      ctx.events.publish({ type: "streets.changed" });
    },
    adding,
    importFile,
    async remove() {
      if (!connection.installed()) throw badRequest("Streets for routes are not installed.");
      if (activeJobs().length > 0 || connection.status()?.state === "building")
        throw conflict("Streets are being built. Stop that first, or wait for it to finish.");
      if (!connection.status()?.current) return;
      const id = `remove-${Date.now()}`;
      ask({ id, name: "Remove", remove: true });
      const done = await waitFor((s) => s?.id === id && s.state !== "building", 30_000);
      connection.forget();
      ctx.events.publish({ type: "streets.changed" });
      ctx.events.publish({ type: "maps.changed" });
      if (done?.id !== id || done.current) {
        if (fs.existsSync(file("request.json"))) fs.rmSync(file("request.json"), { force: true });
        throw new AppError("upstream", "The streets service did not remove the streets. Check that it is running, and try again.");
      }
    },
    tileset: () => tilesetOf(connection.status()?.current),
    buildState() {
      const job = activeJobs()[0];
      const said = connection.status();
      if (job) {
        const payload = job.payload as StreetsBuildPayload;
        const stages = stagesOf(payload);
        const ours = said?.id === (payload.sent ?? job.id) && said.state === "building";
        const stage = ours ? (said.stage ?? null) : null;
        const heights = making.get(job.id);
        if (heights)
          return {
            jobId: job.id,
            name: payload.name ?? null,
            state: "building",
            stage: "heights",
            stageLabel: STAGES.heights!,
            step: { at: 1, of: stages.length },
            message: job.progressMessage ?? null,
            startedAt: heights.since,
            expectedMs: null,
          };
        return {
          jobId: job.id,
          name: payload.name ?? null,
          state: ours ? "building" : "waiting",
          stage,
          stageLabel: stage ? (STAGES[stage] ?? stage) : null,
          step: stage ? { at: Math.max(0, stages.indexOf(stage)) + 1, of: stages.length } : null,
          message: job.progressMessage ?? null,
          startedAt: ours ? (said.startedAt ?? null) : null,
          expectedMs: payload.expectedMs ?? null,
        };
      }
      if (said?.state === "failed" && said.id && !said.id.startsWith("remove-"))
        return {
          jobId: ctx.jobs.get(jobOfRequest(said.id)) ? jobOfRequest(said.id) : null,
          state: "failed",
          stage: null,
          stageLabel: null,
          step: null,
          message: said.message,
          startedAt: said.startedAt,
          expectedMs: null,
        };
      return null;
    },
    runJob,
    settled,
    beforeResume,
  };
}
