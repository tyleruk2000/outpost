/**
 * What the Downloads screen reads about the queue: everything known about one download,
 * and the plan for all that are waiting (how long, and whether there is room).
 *
 * Nothing here writes.
 */
import type { DownloadDetail, DownloadDto, DownloadPlan, DownloadPlanItem } from "@outpost/shared";
import { inArray } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { statfs } from "../../core/free-space.ts";
import type { RateLimiter } from "../../core/throttle.ts";
import { downloads } from "../../db/schema.ts";
import { forecastQueue } from "./plan.ts";
import { type DownloadRows, type Live, text } from "./rows.ts";
import type { JobPayload } from "./run.ts";
import type { DownloadRow } from "./types.ts";

/** What a download is held to and what it turned out to be. A publisher's MD5, where that is what there is, is kept with the row's other details. */
function integrityOf(row: DownloadRow): DownloadDetail["integrity"] {
  const md5Expected = text(row.meta.md5Expected) ?? null;
  const md5Actual = text(row.meta.md5Actual) ?? null;
  const published = [
    [row.sha256Expected, row.sha256Actual],
    [md5Expected, md5Actual],
  ].filter(([expected]) => expected);
  return {
    sha256Expected: row.sha256Expected,
    sha256Actual: row.sha256Actual,
    md5Expected,
    md5Actual,
    verified:
      published.length === 0 || published.some(([, actual]) => !actual)
        ? null
        : published.every(([expected, actual]) => expected === actual),
  };
}

export function createDownloadReading(
  ctx: AppContext,
  deps: { live: Map<string, Live>; limiter: RateLimiter; rows: Pick<DownloadRows, "requireRow" | "toDto"> },
) {
  const { db } = ctx;
  const { storage, settings } = ctx.services;
  const { live, limiter } = deps;
  const { requireRow, toDto } = deps.rows;

  /** Per-second speeds from the byte counts held for a running transfer. */
  function speedHistory(id: string): Array<{ at: number; bytesPerSecond: number }> {
    const history = live.get(id)?.history ?? [];
    const points: Array<{ at: number; bytesPerSecond: number }> = [];
    for (let index = 1; index < history.length; index += 1) {
      const previous = history[index - 1]!;
      const current = history[index]!;
      const seconds = (current.at - previous.at) / 1000;
      if (seconds > 0) points.push({ at: current.at, bytesPerSecond: Math.max(0, Math.round((current.bytes - previous.bytes) / seconds)) });
    }
    return points;
  }

  async function detail(id: string): Promise<DownloadDetail> {
    const row = requireRow(id);
    const meta = row.meta as Record<string, unknown>;
    const job = row.jobId ? ctx.jobs.get(row.jobId) : undefined;
    const location = storage.list().find((item) => item.id === row.locationId);
    const speeds = speedHistory(id);
    const moving = speeds.filter((point) => point.bytesPerSecond > 0);
    let requestedHost = "";
    try {
      requestedHost = new URL(row.url).hostname;
    } catch {
      // Fetchers other than "http" may keep something that is not a plain address here.
    }
    const region = meta.bbox && Array.isArray(meta.bbox) ? meta : undefined;
    return {
      download: toDto(row),
      source: {
        requestedUrl: row.url,
        requestedHost,
        servedBy: text(meta.servedBy) && text(meta.servedBy) !== requestedHost ? text(meta.servedBy)! : null,
        fetcher: text((job?.payload as JobPayload | undefined)?.fetcher) ?? "http",
        etag: row.etag,
        lastModified: row.lastModified,
      },
      integrity: integrityOf(row),
      destination: {
        locationId: row.locationId,
        locationName: location?.name ?? "Unknown location",
        locationAvailable: location?.status === "available",
        relPath: row.relPath,
        freeBytes: location?.freeBytes ?? null,
        totalBytes: location?.totalBytes ?? null,
      },
      timing: {
        createdAt: row.createdAt,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
        averageBytesPerSecond: moving.length
          ? Math.round(moving.reduce((sum, point) => sum + point.bytesPerSecond, 0) / moving.length)
          : null,
        peakBytesPerSecond: moving.length ? Math.max(...moving.map((point) => point.bytesPerSecond)) : null,
      },
      speedHistory: speeds,
      events: ((meta.events as DownloadDetail["events"] | undefined) ?? []).slice(),
      attempts: {
        made: job?.attempts ?? row.attempts,
        allowed: job?.maxAttempts ?? settings.get("downloads.maxAttempts"),
        nextAttemptAt: job?.state === "queued" && job.runAfter > Date.now() ? job.runAfter : null,
      },
      about:
        text(meta.publisher) || text(meta.license) || text(meta.description)
          ? {
              publisher: text(meta.publisher),
              license: text(meta.license),
              attribution: text(meta.attribution),
              version: text(meta.version),
              description: text(meta.description),
              language: text(meta.language),
            }
          : null,
      region: region
        ? {
            bbox: region.bbox as [number, number, number, number],
            minZoom: Number(region.minZoom ?? 0),
            maxZoom: Number(region.maxZoom ?? 0),
            tileType: text(region.tileType) ?? "vector",
            sourceBuild: text(region.sourceBuild),
          }
        : null,
      rateLimitBytesPerSecond: limiter.limit,
    };
  }

  async function plan(): Promise<DownloadPlan> {
    const rows = db
      .select()
      .from(downloads)
      .where(inArray(downloads.state, ["queued", "running", "verifying", "paused", "failed"]))
      .all()
      .sort((a, b) => a.createdAt - b.createdAt);
    const dtos = rows.map((row) => toDto(row));
    const phaseOf = (state: string): DownloadPlanItem["phase"] | undefined =>
      state === "running" || state === "verifying" ? "active" : state === "queued" ? "waiting" : state === "paused" ? "paused" : undefined;

    const measured = dtos.reduce((sum, dto) => sum + (dto.bytesPerSecond ?? 0), 0);
    const assumed = measured > 0 ? measured : limiter.limit;
    const concurrency = settings.get("downloads.concurrency");
    const forecastable = dtos.filter((dto) => phaseOf(dto.state) === "active" || phaseOf(dto.state) === "waiting");
    const remainingOf = (dto: DownloadDto) => (dto.totalBytes === null ? null : Math.max(0, dto.totalBytes - dto.receivedBytes));
    const forecast = new Map(
      forecastQueue(
        // Verifying transfers no longer use the network; they do not hold a share of the speed.
        forecastable.map((dto) => ({
          id: dto.id,
          phase: phaseOf(dto.state) as "active" | "waiting",
          remainingBytes: dto.state === "verifying" ? 0 : remainingOf(dto),
        })),
        { concurrency, bytesPerSecond: assumed },
      ).map((item) => [item.id, item]),
    );

    const queue: DownloadPlanItem[] = [];
    for (const dto of dtos) {
      const phase = phaseOf(dto.state);
      if (!phase) continue;
      queue.push({
        id: dto.id,
        title: dto.title,
        kind: dto.kind,
        state: dto.state,
        phase,
        receivedBytes: dto.receivedBytes,
        totalBytes: dto.totalBytes,
        remainingBytes: remainingOf(dto),
        locationId: dto.locationId,
        locationName: dto.locationName,
        startsInSeconds: forecast.get(dto.id)?.startsInSeconds ?? null,
        finishesInSeconds: forecast.get(dto.id)?.finishesInSeconds ?? null,
      });
    }

    // Space is measured now rather than read from the last periodic check.
    const locations = await Promise.all(
      storage.list().map(async (location) => {
        const pendingBytes = queue
          .filter((item) => item.locationId === location.id)
          .reduce((sum, item) => sum + (item.remainingBytes ?? 0), 0);
        const space =
          location.status === "available"
            ? await statfs(location.path).then(
                (stats) => ({ free: stats.bavail * stats.bsize, total: stats.blocks * stats.bsize }),
                () => undefined,
              )
            : undefined;
        const freeBytes = space?.free ?? location.freeBytes;
        return {
          locationId: location.id,
          name: location.name,
          available: location.status === "available",
          totalBytes: space?.total ?? location.totalBytes,
          freeBytes,
          pendingBytes,
          freeAfterBytes: freeBytes === null ? null : freeBytes - pendingBytes,
          enough: freeBytes === null || freeBytes - pendingBytes >= 0,
        };
      }),
    );

    const finishes = queue.filter((item) => item.phase !== "paused").map((item) => item.finishesInSeconds);
    return {
      concurrency,
      rateLimitBytesPerSecond: limiter.limit,
      bytesPerSecond: measured > 0 ? measured : null,
      assumedBytesPerSecond: assumed,
      basis: measured > 0 ? "measured" : limiter.limit ? "limit" : null,
      remainingBytes: queue.filter((item) => item.phase !== "paused").reduce((sum, item) => sum + (item.remainingBytes ?? 0), 0),
      unknownSizes: queue.filter((item) => item.phase !== "paused" && item.remainingBytes === null).length,
      finishesInSeconds: finishes.length > 0 && finishes.every((value) => value !== null) ? Math.max(...(finishes as number[])) : null,
      counts: {
        active: queue.filter((item) => item.phase === "active").length,
        waiting: queue.filter((item) => item.phase === "waiting").length,
        paused: queue.filter((item) => item.phase === "paused").length,
        failed: dtos.filter((dto) => dto.state === "failed").length,
      },
      queue,
      locations: locations.filter((location) => location.pendingBytes > 0 || location.available),
    };
  }

  return { detail, plan };
}
