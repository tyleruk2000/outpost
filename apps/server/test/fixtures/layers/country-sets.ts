/**
 * Installing and removing the made-up country's sets (country-like.ts) as Outpost does, for a test and for
 * scripts/bench-places-country.ts: a country's set read from its file as a country file is
 * (`layers.readCountryFile`), the Food Standards Agency's shops and Wikidata's nuclear sites by the installer a finished
 * download goes to, and removal by the route a person uses.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ReferenceLayerId } from "@outpost/shared";
import type { TestApp } from "../../helpers.ts";

const EIGHT: ReferenceLayerId[] = ["military", "nuclear", "hospitals", "emergency", "shelters", "food", "routes", "rights-of-way"];

export const storageRoot = (app: TestApp) => app.ctx.services.storage.resolve(app.ctx.services.storage.getDefault().id, "");

/** A country's set, every kind, read from `relPath` (in the default storage location) as a country file is. */
export async function readCountrySet(app: TestApp, relPath: string, key: string, title: string): Promise<{ id: string; records: number }> {
  const filePath = path.join(storageRoot(app), relPath);
  const read = await app.ctx.services.layers.readCountryFile({
    reference: {
      provider: "osm-extract",
      key,
      title,
      layers: EIGHT,
      request: null,
      countries: ["GB"],
      bbox: null,
      sourceUrl: null,
      origin: "download",
      options: { region: key },
    },
    filePath,
    locationId: app.ctx.services.storage.getDefault().id,
    fileRelPath: relPath,
    sizeBytes: fs.statSync(filePath).size,
    kept: true,
    signal: new AbortController().signal,
    progress: () => {},
  });
  return { id: read.packId, records: read.records };
}

/** A downloaded file of `provider`'s, at `relPath`, installed by the installer a finished download goes to. */
export async function installDownloaded(
  app: TestApp,
  provider: "fsa" | "wikidata",
  layer: ReferenceLayerId,
  relPath: string,
  title: string,
): Promise<string> {
  const filePath = path.join(storageRoot(app), relPath);
  const installed = await app.ctx.services.layers.installer({
    download: {
      id: `made-up-${provider}`,
      locationId: app.ctx.services.storage.getDefault().id,
      relPath,
      lastModified: null,
      meta: {
        reference: {
          provider,
          key: `made-up:${provider}`,
          title,
          layers: [layer],
          request: null,
          countries: ["GB"],
          bbox: null,
          sourceUrl: null,
          origin: "download",
        },
      },
    } as never,
    filePath,
    sizeBytes: fs.statSync(filePath).size,
    sha256: null,
    signal: new AbortController().signal,
    progress: () => {},
  } as never);
  return installed!.collectionId!;
}

/** Removes a set by the route a person uses, and waits for what follows it. */
export async function removeSet(app: TestApp, id: string): Promise<void> {
  const removed = await app.api("DELETE", `/api/reference/packs/${id}`);
  if (removed.status !== 200) throw new Error(JSON.stringify(removed.body));
  await app.ctx.jobs.whenIdle();
}

/**
 * Which records are hidden under which, by the sets' titles and the sources' own ids (row ids differ from run to run):
 * a digest of every record's line, and the counts.
 */
export function duplicatesSnapshot(app: TestApp): { digest: string; records: number; hidden: number; lines: string[] } {
  const titles = new Map(app.ctx.services.collections.list({ kind: "dataset" }).map((row) => [row.id, row.title]));
  const rows = app.ctx.sqlite
    .prepare(
      `SELECT f.collection_id AS pack, f.provider AS provider, f.source_id AS sourceId, o.collection_id AS originalPack,
         o.provider AS originalProvider, o.source_id AS originalSourceId, f.duplicate_of AS duplicateOf
       FROM reference_features f LEFT JOIN reference_features o ON o.id = f.duplicate_of`,
    )
    .all() as Array<{
    pack: string;
    provider: string;
    sourceId: string;
    originalPack: string | null;
    originalProvider: string | null;
    originalSourceId: string | null;
    duplicateOf: number | null;
  }>;
  const lines = rows
    .map(
      (row) =>
        `${titles.get(row.pack) ?? row.pack}|${row.provider}|${row.sourceId} -> ${
          row.duplicateOf === null
            ? "shown"
            : row.originalPack === null
              ? "hidden under a record that is gone"
              : `${titles.get(row.originalPack) ?? row.originalPack}|${row.originalProvider}|${row.originalSourceId}`
        }`,
    )
    .sort();
  const digest = crypto.createHash("sha256").update(lines.join("\n")).digest("hex");
  return { digest, records: rows.length, hidden: rows.filter((row) => row.duplicateOf !== null).length, lines };
}

/** A file of places imported by the route a person uses; returns the set's id. */
export async function importCsv(app: TestApp, relPath: string, title: string): Promise<string> {
  const started = await app.api("POST", "/api/reference/imports/from-storage", {
    format: "features-csv",
    locationId: app.ctx.services.storage.getDefault().id,
    relPath,
    title,
    options: {},
  });
  if (started.status !== 200) throw new Error(JSON.stringify(started.body));
  for (;;) {
    const { job } = (await app.api("GET", `/api/jobs/${started.body.jobId}/detail`)).body;
    if (job.state !== "queued" && job.state !== "running") {
      if (job.state !== "succeeded") throw new Error(`The import of ${relPath} ended ${job.state}: ${job.error}`);
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const packs = (await app.api("GET", "/api/reference/packs")).body.packs as Array<{ id: string; title: string }>;
  return packs.find((pack) => pack.title === title)!.id;
}
