/**
 * A download's row: reading it, saying what it is to the browser, and writing a change to it.
 *
 * Every change of state goes through `write`, which keeps it as a line of history on the
 * row itself and announces the row. What a transfer in flight has received is held in
 * memory (`Live`) and shown in place of the row's own figures.
 */
import path from "node:path";
import type { DownloadDto } from "@outpost/shared";
import { eq } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { notFound } from "../../core/errors.ts";
import { downloads } from "../../db/schema.ts";
import type { DownloadRow } from "./types.ts";

export const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

export type DownloadState = DownloadRow["state"];

/** In-memory view of a transfer in flight; the row is only written every so often. */
export interface Live {
  receivedBytes: number;
  totalBytes: number | null;
  message: string | null;
  samples: Array<{ at: number; bytes: number }>;
  /** One reading a second for the last quarter of an hour, for the speed chart. */
  history: Array<{ at: number; bytes: number }>;
  lastFlush: number;
  /** When the bytes received last moved (or the run began): how long the source has been quiet. */
  movedAt?: number;
}

/** Nothing arriving for this long is said ("Nothing has arrived for 20 seconds"), and the speed and time left dropped. */
export const QUIET_MS = 15_000;

const EVENT_LIMIT = 80;

/** One line of a download's history: when it entered a state, and why if it says. */
export interface DownloadEvent {
  at: number;
  state: string;
  detail?: string;
}

export type DownloadRows = ReturnType<typeof createDownloadRows>;

export function createDownloadRows(ctx: AppContext, live: Map<string, Live>) {
  const { db } = ctx;
  const { storage } = ctx.services;

  function get(id: string): DownloadRow | undefined {
    return db.select().from(downloads).where(eq(downloads.id, id)).get();
  }

  function requireRow(id: string): DownloadRow {
    const row = get(id);
    if (!row) throw notFound("Download");
    return row;
  }

  function locationName(locationId: string): string {
    return storage.list().find((location) => location.id === locationId)?.name ?? "Unknown location";
  }

  function speedOf(state: Live): number | null {
    const first = state.samples[0];
    const last = state.samples.at(-1);
    if (!first || !last || last.at - first.at < 500) return null;
    const rate = ((last.bytes - first.bytes) * 1000) / (last.at - first.at);
    return rate > 0 ? Math.round(rate) : null;
  }

  function toDto(row: DownloadRow): DownloadDto {
    const state = live.get(row.id);
    const receivedBytes = state?.receivedBytes ?? row.receivedBytes;
    const totalBytes = state ? state.totalBytes : row.totalBytes;
    // Once the size is known: before, a map's index is still being read, and its answers are not counted as bytes.
    const quietMs = state?.movedAt !== undefined && state.totalBytes !== null && row.state === "running" ? Date.now() - state.movedAt : 0;
    const quietSeconds = quietMs >= QUIET_MS ? Math.floor(quietMs / 1000) : null;
    // The speed of the last bytes is not the speed now when nothing has come since.
    const bytesPerSecond = state && row.state === "running" && quietSeconds === null ? speedOf(state) : null;
    let message = state?.message ?? null;
    if (!state && row.jobId && (row.state === "queued" || row.state === "paused")) {
      // "Waiting for a connection", "Waiting to retry", "Resuming after restart".
      message = ctx.jobs.get(row.jobId)?.progressMessage ?? null;
    }
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      catalogEntryId: row.catalogEntryId,
      url: row.url,
      locationId: row.locationId,
      locationName: locationName(row.locationId),
      relPath: row.relPath,
      ...(hasKeptFile(row)
        ? {
            keptFile: {
              name: path.basename(row.relPath),
              sizeBytes: row.receivedBytes,
              available: storage.isAvailable(row.locationId),
            },
          }
        : {}),
      state: row.state,
      receivedBytes,
      totalBytes,
      bytesPerSecond,
      etaSeconds:
        bytesPerSecond && totalBytes !== null && totalBytes >= receivedBytes
          ? Math.ceil((totalBytes - receivedBytes) / bytesPerSecond)
          : null,
      ...(quietSeconds !== null ? { quietSeconds } : {}),
      message,
      error: row.error,
      errorKind: row.errorKind,
      attempts: row.attempts,
      collectionId: row.collectionId,
      documentId: typeof row.meta.documentId === "string" ? row.meta.documentId : null,
      createdAt: row.createdAt,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
      updatedAt: row.updatedAt,
    };
  }

  function announce(row: DownloadRow): void {
    ctx.events.publish({ type: "download.updated", id: row.id, data: toDto(row) });
  }

  function write(id: string, patch: Partial<typeof downloads.$inferInsert>, why?: string): DownloadRow {
    // Every change of state is kept as a line of history on the row itself.
    const before = patch.state ? get(id) : undefined;
    if (before && patch.state !== before.state) {
      const meta = (patch.meta ?? before.meta) as Record<string, unknown>;
      const events = [...((meta.events as DownloadEvent[] | undefined) ?? [])];
      const detail = typeof patch.error === "string" ? patch.error : why;
      events.push({ at: Date.now(), state: patch.state!, ...(detail ? { detail } : {}) });
      patch = { ...patch, meta: { ...meta, events: events.slice(-EVENT_LIMIT) } };
    }
    db.update(downloads)
      .set({ ...patch, updatedAt: Date.now() })
      .where(eq(downloads.id, id))
      .run();
    const row = requireRow(id);
    announce(row);
    return row;
  }

  return { get, requireRow, locationName, toDto, announce, write };
}

/**
 * Whether the person chose to keep this download's file for itself, beyond what is read out of it. A download
 * says so in its own words, as the module that started it wrote them:
 *
 * - a country file (`meta.countryFile.keep`): "keep the source file" in Add a place and Map data (`keep` on
 *   `/api/maps/data/add`, optionally remembered as `maps.countryFileKeep`), and "keep the file" on Places to find;
 * - a road extract from before country files (`meta.roads.keepExtract`);
 * - a places file from before country files (`meta.reference.options.keep` of "file").
 *
 * Every other download has no such choice: its file is what gets installed, and is nobody's until it is.
 *
 * A kept file stays in place on failure, retry and automatic cleanup. Only an explicit choice
 * on Remove may delete it, after checking ownership again (`ownPlacedFile` in service.ts).
 *
 * A module that adds a choice to keep a download's file must add its words here.
 */
export function keptByChoice(row: Pick<DownloadRow, "meta">): boolean {
  const meta = row.meta as {
    countryFile?: { keep?: unknown } | null;
    roads?: { keepExtract?: unknown } | null;
    reference?: { options?: { keep?: unknown } | null } | null;
  };
  const of = <T extends object>(value: T | null | undefined | boolean): T | undefined =>
    value !== null && typeof value === "object" ? value : undefined;
  return of(meta.countryFile)?.keep === true || of(meta.roads)?.keepExtract === true || of(of(meta.reference)?.options)?.keep === "file";
}

/** An unfinished install with a complete, checked file, as recorded by the download.
 * A failed checksum also records its hash but clears the byte count and discards the file.
 * The record is enough to ask about the file, never enough to delete it. */
export function hasKeptFile(row: DownloadRow): boolean {
  return (
    (row.state === "failed" || row.state === "cancelled") &&
    row.collectionId === null &&
    row.sha256Actual !== null &&
    row.receivedBytes > 0 &&
    keptByChoice(row)
  );
}
