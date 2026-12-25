/**
 * The parts of "Take everything out": for each, how much there is, and how it is
 * written into the zip. Each part reuses the single export its own screen offers
 * (notes as Markdown, contacts as vCard, places as GPX, supplies and the barometer log
 * as CSV) so that the files are the ones a person already knows.
 */
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { type ExportSection, type ExportSectionEstimate, FIRST_HOUSEHOLD_ID, readTrackSource } from "@outpost/shared";
import type { ZipArchive } from "archiver";
import type { AppContext } from "../../core/context.ts";
import { AppError } from "../../core/errors.ts";
import { yieldToEventLoop } from "../../core/event-loop.ts";
import { openRegularFile, safeFileName } from "../../core/fs-safe.ts";
import { VERSION } from "../../core/version.ts";
import { buildGpx, type GpxDocument } from "../maps/gpx.ts";
import { addEntry } from "../notes/export.ts";
import { toCsv as suppliesCsv } from "../supplies/csv.ts";
import { writeReadingsCsv } from "../weather/csv.ts";
import { placesGeoJson } from "../weather/places-file.ts";
import { type LogRow, writeAdif } from "./adif.ts";
import { planFile } from "./plan-file.ts";

export interface Written {
  count: number;
  leftOut: string[];
}

export interface Section {
  id: ExportSection;
  label: string;
  format: string;
  /** What the README says this folder holds. */
  readme: string;
  estimate(ctx: AppContext): Promise<Omit<ExportSectionEstimate, "id" | "label" | "format">>;
  write(ctx: AppContext, archive: ZipArchive, folder: string, now: number, signal: AbortSignal): Promise<Written>;
}

const bytesOf = (text: string) => Buffer.byteLength(text, "utf8");
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const scalar = <T>(ctx: AppContext, sql: string, ...params: unknown[]) =>
  ctx.sqlite
    .prepare(sql)
    .pluck()
    .get(...params) as T;

/** A CSV cell: quoted when it must be, and never starting a formula in a spreadsheet. */
function cell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text) && !/^[+-]?[\d.]+$/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
const csvLine = (values: Array<string | number | null | undefined>) => values.map(cell).join(",");
const iso = (at: number | null | undefined) => (at ? new Date(at).toISOString() : "");

/** Names that are unique within one folder. */
function namer() {
  const used = new Set<string>();
  return (wanted: string, extension: string) => {
    const base = safeFileName(wanted, "untitled").slice(0, 80);
    let name = `${base}${extension}`;
    for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base} (${n})${extension}`;
    used.add(name.toLowerCase());
    return name;
  };
}

/**
 * The households, each with a folder of its own name when there are several. With one (as
 * most Outposts have) its things are at the top of the section's folder, as they always were.
 */
function householdFolders(ctx: AppContext): Array<{ id: string; prefix: string }> {
  const list = ctx.services.households.list();
  if (list.length <= 1) return [{ id: list[0]?.id ?? FIRST_HOUSEHOLD_ID, prefix: "" }];
  const name = namer();
  return list.map((household) => ({ id: household.id, prefix: `${name(household.name, "")}/` }));
}

/** A medical sheet as its file: the armoured message of a locked one, else JSON. */
function sheetFile(sheet: SheetRow, name: string): { name: string; text: string } {
  return sheet.armor
    ? { name: `${name}.asc`, text: sheet.armor }
    : {
        name: `${name}.json`,
        text: json({
          name: sheet.name,
          created: iso(sheet.createdAt),
          updated: iso(sheet.updatedAt),
          sheet: JSON.parse(sheet.record ?? "{}"),
        }),
      };
}

interface SheetRow {
  name: string;
  record: string | null;
  armor: string | null;
  memberId: string | null;
  householdId: string | null;
  createdAt: number;
  updatedAt: number;
}

/** A section made of a few text files, worked out in full both to estimate and to write. */
function textSection(
  id: ExportSection,
  label: string,
  format: string,
  readme: string,
  files: (ctx: AppContext, now: number) => { count: number; files: Array<{ name: string; text: string }>; leftOut?: string[] },
): Section {
  return {
    id,
    label,
    format,
    readme,
    async estimate(ctx) {
      const made = files(ctx, Date.now());
      return { count: made.count, bytes: made.files.reduce((sum, file) => sum + bytesOf(file.text), 0), leftOut: made.leftOut ?? [] };
    },
    async write(ctx, archive, folder, now) {
      const made = files(ctx, now);
      if (made.count === 0) return { count: 0, leftOut: made.leftOut ?? [] };
      for (const file of made.files) await addEntry(archive, file.text, `${folder}/${file.name}`, new Date(now));
      return { count: made.count, leftOut: made.leftOut ?? [] };
    },
  };
}

// ── Notes ──

const notes: Section = {
  id: "notes",
  label: "Notes",
  format: "Markdown, with attachments",
  readme:
    "Every page as a Markdown (.md) file, in folders as the pages are nested. Links between pages and pictures are relative, so the folder works in any Markdown editor. Attachments are in `_attachments/`. Pages in the bin are left out.",
  async estimate(ctx) {
    const pages = scalar<number>(ctx, "SELECT count(*) FROM notes WHERE trashed_at IS NULL");
    const text = scalar<number | null>(ctx, "SELECT sum(length(content)) FROM notes WHERE trashed_at IS NULL") ?? 0;
    const files = scalar<number | null>(
      ctx,
      "SELECT sum(size_bytes) FROM attachments WHERE note_id IN (SELECT id FROM notes WHERE trashed_at IS NULL)",
    );
    // The stored page is JSON; its Markdown is about half as long.
    return { count: pages, bytes: Math.round(text / 2) + (files ?? 0), leftOut: [] };
  },
  async write(ctx, archive, folder) {
    const done = await ctx.services.notesExport.into(archive, folder);
    return { count: done.pages, leftOut: [] };
  },
};

// ── Contacts ──

const contacts = textSection(
  "contacts",
  "Contacts",
  "vCard",
  "Every contact in one vCard 4.0 file (`contacts.vcf`), which phones' and computers' contacts apps open.",
  (ctx) => {
    const count = ctx.services.contacts.count();
    if (count === 0) return { count, files: [] };
    return { count, files: [{ name: "contacts.vcf", text: ctx.services.contacts.exportCards({}, "4.0").body }] };
  },
);

// ── Places and routes ──

interface Feature {
  type: "Feature";
  geometry: unknown;
  properties: Record<string, unknown>;
}

/** A GPX file's text between its metadata and its end: the points, routes and tracks in it. */
function gpxBody(gpx: string): { waypoints: string; routes: string; tracks: string } {
  const metadataEnd = gpx.indexOf("  </metadata>\n");
  const body = gpx.slice(metadataEnd < 0 ? 0 : metadataEnd + "  </metadata>\n".length, gpx.lastIndexOf("</gpx>"));
  // Text inside elements is escaped, so a line that opens a route or a track is one.
  const routeAt = body.indexOf("  <rte>\n");
  const trackAt = body.indexOf("  <trk>\n");
  const routesStart = routeAt >= 0 ? routeAt : trackAt >= 0 ? trackAt : body.length;
  const tracksStart = trackAt >= 0 ? trackAt : body.length;
  return { waypoints: body.slice(0, routesStart), routes: body.slice(routesStart, tracksStart), tracks: body.slice(tracksStart) };
}

/** Of every stored text of a route, how much its GPX and GeoJSON come to (measured on recordings at the cap). */
const PLACES_PER_STORED_BYTE = 3.4;

/**
 * Markers and routes, as `places.gpx` (the map's own export of everything) and
 * `places.geojson`. A recording at the cap is a 9 MB GPX, and there can be many of them:
 * so the size is worked out from what is stored, and each file is written one route at a
 * time as the zip takes it, never as one string of every route.
 */
const places: Section = {
  id: "places",
  label: "Places and routes",
  format: "GPX and GeoJSON",
  readme:
    "Your map markers and saved routes and tracks: `places.gpx` for GPS devices and mapping apps, and `places.geojson` (GeoJSON, WGS 84 longitude and latitude) for GIS programs.",
  async estimate(ctx) {
    const markers = ctx.services.maps.annotations.listMarkers();
    const stored = ctx.sqlite.prepare("SELECT count(*) AS n, coalesce(sum(length(geojson)), 0) AS bytes FROM tracks").get() as {
      n: number;
      bytes: number;
    };
    const count = markers.length + stored.n;
    if (count === 0) return { count, bytes: 0, leftOut: [] };
    const markerBytes =
      markers.length > 0
        ? bytesOf(ctx.services.maps.annotations.exportSelection({ markers: true, trackIds: [] }).gpx) +
          markers.reduce((sum, marker) => sum + bytesOf(JSON.stringify(markerFeature(marker))) + 2, 0)
        : 0;
    return { count, bytes: Math.round(markerBytes + stored.bytes * PLACES_PER_STORED_BYTE), leftOut: [] };
  },
  async write(ctx, archive, folder, now, signal) {
    const { annotations } = ctx.services.maps;
    const markers = annotations.listMarkers();
    const trackIds = (ctx.sqlite.prepare("SELECT id FROM tracks ORDER BY rowid").pluck().all() as string[]).filter(Boolean);
    const count = markers.length + trackIds.length;
    if (count === 0) return { count, leftOut: [] };
    const date = new Date(now);

    // The file's own credit, as the map's export gives it: one party's only when all of it is.
    const sources = (
      ctx.sqlite.prepare("SELECT json_extract(geojson, '$.source') FROM tracks ORDER BY rowid").pluck().all() as Array<string | null>
    ).map((raw) => {
      try {
        return raw ? readTrackSource({ source: JSON.parse(raw) }) : null;
      } catch {
        return null;
      }
    });
    let opening: string;
    const first = trackIds[0];
    if (first && markers.length === 0 && sources.every((source) => source !== null)) {
      // All of it is OpenStreetMap's: the credit the map gives its first route alone is the file's.
      const alone = annotations.exportSelection({ markers: false, trackIds: [first] }).gpx;
      opening = alone.slice(0, alone.indexOf("  </metadata>\n") + "  </metadata>\n".length);
    } else {
      const header: GpxDocument = { name: "Outpost export", lines: [], waypoints: [] };
      const any = sources.find((source) => source !== null);
      if (any) {
        header.description = `Some of the routes in this file contain information from OpenStreetMap, which is made available under the ${any.license}: ${any.creditUrl}. Each says so in its own source.`;
      }
      const built = buildGpx(header);
      opening = built.slice(0, built.lastIndexOf("</gpx>"));
    }

    // GPX keeps every point before any route, and every route before any track: three passes, one route at a time.
    async function* gpx(): AsyncGenerator<string> {
      yield opening;
      if (markers.length > 0) yield gpxBody(annotations.exportSelection({ markers: true, trackIds: [] }).gpx).waypoints;
      for (const part of ["waypoints", "routes", "tracks"] as const) {
        for (const id of trackIds) {
          signal.throwIfAborted();
          const text = gpxBody(annotations.exportSelection({ markers: false, trackIds: [id] }).gpx)[part];
          if (text) yield text;
          await yieldToEventLoop();
        }
      }
      yield "</gpx>\n";
    }
    async function* geojson(): AsyncGenerator<string> {
      yield '{\n  "type": "FeatureCollection",\n  "features": [\n';
      let separator = "";
      for (const marker of markers) {
        yield `${separator}    ${JSON.stringify(markerFeature(marker))}`;
        separator = ",\n";
      }
      for (const id of trackIds) {
        signal.throwIfAborted();
        const track = annotations.getTrack(id);
        for (const feature of (track.geojson as { features?: Feature[] }).features ?? []) {
          yield `${separator}    ${JSON.stringify({ ...feature, properties: { ...feature.properties, kind: "route", route: track.name } })}`;
          separator = ",\n";
        }
        await yieldToEventLoop();
      }
      yield "\n  ]\n}\n";
    }
    await addEntry(archive, Readable.from(gpx()), `${folder}/places.gpx`, date);
    await addEntry(archive, Readable.from(geojson()), `${folder}/places.geojson`, date);
    return { count, leftOut: [] };
  },
};

function markerFeature(marker: { lon: number; lat: number; name: string; note: string; isFavorite: boolean; createdAt: number }): Feature {
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [marker.lon, marker.lat] },
    properties: { kind: "marker", name: marker.name, note: marker.note, favourite: marker.isFavorite, created: iso(marker.createdAt) },
  };
}

// ── Supplies ──

const supplies = textSection(
  "supplies",
  "Supplies",
  "CSV",
  "The supplies list as `supplies.csv`, the same columns Supplies reads back in. Opens in any spreadsheet. With several households, each has a folder of its own name with its own `supplies.csv`.",
  (ctx) => {
    // Every household's own list, not only the current one's: this is everything taken out.
    let count = 0;
    const files: Array<{ name: string; text: string }> = [];
    for (const folder of householdFolders(ctx)) {
      const items = ctx.services.supplies.items(folder.id);
      count += items.length;
      if (items.length > 0) files.push({ name: `${folder.prefix}supplies.csv`, text: suppliesCsv(items) });
    }
    return { count, files };
  },
);

// ── Barometer ──

const barometer = textSection(
  "barometer",
  "Barometer readings",
  "CSV",
  "The barometer log as `barometer-readings.csv`, the same file Weather reads back in.",
  (ctx) => {
    const readings = ctx.services.weather.readings();
    return { count: readings.length, files: readings.length ? [{ name: "barometer-readings.csv", text: writeReadingsCsv(readings) }] : [] };
  },
);

// ── Radio contact log ──

const LOG_COLUMNS = [
  "time_utc",
  "outcome",
  "frequency_mhz",
  "band",
  "mode",
  "sent_by",
  "sender_lat",
  "sender_lon",
  "received_by",
  "receiver_lat",
  "receiver_lon",
  "power_watts",
  "antenna",
  "report_sent",
  "report_received",
  "propagation",
  "notes",
];

const radioLog = textSection(
  "radio-log",
  "Radio contact log",
  "ADIF and CSV",
  "The contact log as `contact-log.adi` (ADIF 3.1.8), which logging programs import: contacts made and stations heard. `contact-log.csv` has every entry, attempts that failed included.",
  (ctx, now) => {
    const rows = ctx.sqlite
      .prepare(
        `SELECT at, frequency_mhz AS frequencyMhz, band, mode, outcome, tx_call AS txCall, tx_lat AS txLat, tx_lon AS txLon,
          rx_call AS rxCall, rx_lat AS rxLat, rx_lon AS rxLon, power_watts AS powerWatts, antenna,
          report_sent AS reportSent, report_received AS reportReceived, notes, prop_mode AS propMode
         FROM radio_observations ORDER BY at, id`,
      )
      .all() as LogRow[];
    if (rows.length === 0) return { count: 0, files: [] };
    const csv = [
      LOG_COLUMNS.join(","),
      ...rows.map((row) =>
        csvLine([
          iso(row.at),
          row.outcome,
          row.frequencyMhz,
          row.band,
          row.mode,
          row.txCall,
          row.txLat,
          row.txLon,
          row.rxCall,
          row.rxLat,
          row.rxLon,
          row.powerWatts,
          row.antenna,
          row.reportSent,
          row.reportReceived,
          row.propMode,
          row.notes,
        ]),
      ),
    ].join("\r\n");
    return {
      count: rows.length,
      files: [
        { name: "contact-log.adi", text: writeAdif(rows, now, VERSION) },
        { name: "contact-log.csv", text: `${csv}\r\n` },
      ],
    };
  },
);

// ── Emergency plans ──

const plans = textSection(
  "plans",
  "Emergency plans",
  "JSON",
  "Each emergency plan as a JSON file: its steps, people, places and contacts as you wrote them, and how far through it you were. JSON opens in any text editor. With several households, each has a folder of its own name with its plans.",
  (ctx) => {
    const rows = ctx.services.emergencyPlans.stored();
    const folders = householdFolders(ctx);
    const prefixOf = new Map(folders.map((folder) => [folder.id, folder.prefix]));
    const names = new Map<string, ReturnType<typeof namer>>();
    return {
      count: rows.length,
      files: rows.map((row) => {
        // With one household every plan is at the top; a plan of a household since removed is too.
        const prefix = folders.length === 1 ? "" : (prefixOf.get(row.householdId) ?? "");
        const name = names.get(prefix) ?? namer();
        names.set(prefix, name);
        return {
          name: `${prefix}${name(row.name, ".json")}`,
          text: json({
            name: row.name,
            kind: row.kindText || row.kind,
            emergencyNumber: row.emergencyNumber,
            reviewEveryDays: row.reviewEveryDays,
            reviewed: iso(row.reviewedAt as number),
            created: iso(row.createdAt as number),
            updated: iso(row.updatedAt as number),
            plan: JSON.parse(row.body),
            inUse: JSON.parse(row.use),
          }),
        };
      }),
    };
  },
);

// ── Weather places ──

const weatherPlaces = textSection(
  "weather-places",
  "Weather places",
  "GeoJSON",
  "The places Weather and hazards keeps forecasts for, as `weather-places.geojson` (GeoJSON points, WGS 84 longitude and latitude, each with its name and Met Office region). Weather and hazards reads it back in, as do GIS programs.",
  (ctx) => {
    const places = ctx.services.weather.places();
    return { count: places.length, files: places.length ? [{ name: "weather-places.geojson", text: placesGeoJson(places) }] : [] };
  },
);

// ── Communication plans ──

const radioPlans = textSection(
  "radio-plans",
  "Communication plans",
  "JSON",
  "Each communication plan (Radio, Communication plans) as a JSON file: its stations, hours, bands, mode and notes. Communication plans reads each one back in. The worked-out matrix is not included: it is worked out again from the plan.",
  (ctx, now) => {
    const name = namer();
    const plans = ctx.services.propagation.plans.list();
    return {
      count: plans.length,
      files: plans.map(({ id: _id, createdAt: _created, updatedAt: _updated, linked: _linked, workedOut: _worked, ...plan }) => ({
        name: name(plan.name, ".json"),
        text: json(planFile("radio", plan, now)),
      })),
    };
  },
);

// ── Power plans ──

const powerPlans = textSection(
  "power-plans",
  "Power plans",
  "JSON",
  "Each power plan (Tools, Power and batteries) as a JSON file: the battery, the loads, the solar and the charger as typed in. Power and batteries reads each one back in.",
  (ctx, now) => {
    const name = namer();
    const plans = ctx.services.power.listAll();
    return {
      count: plans.length,
      files: plans.map(({ id: _id, createdAt: _created, updatedAt: _updated, ...plan }) => ({
        name: name(plan.name, ".json"),
        text: json(planFile("power", plan, now)),
      })),
    };
  },
);

// ── Household papers ──

const papers = textSection(
  "papers",
  "Medical sheets and keeping in touch",
  "JSON, and OpenPGP for locked sheets",
  "Medical sheets as JSON, one file each; a sheet locked with a passphrase stays locked, as the armoured OpenPGP message (`.asc`) it is kept as, and opens with that passphrase in any OpenPGP program. `keeping-in-touch.json` is the household's communication plan. With several households, each has a folder of its own name with its people's sheets (someone in two households is in both) and its own plan; a sheet of someone in no household is at the top.",
  (ctx) => {
    const sheets = ctx.sqlite
      .prepare(
        "SELECT name, record, armor, member_id AS memberId, household_id AS householdId, created_at AS createdAt, updated_at AS updatedAt FROM medical_sheets ORDER BY name",
      )
      .all() as SheetRow[];
    const folders = householdFolders(ctx);
    const files: Array<{ name: string; text: string }> = [];
    const written = new Set<SheetRow>();
    for (const folder of folders) {
      const people = new Set(ctx.services.households.personIds(folder.id));
      // A household's sheets: its people's, and its own for nobody in particular. With one household, every sheet.
      const own =
        folders.length === 1
          ? sheets
          : sheets.filter((sheet) => (sheet.memberId ? people.has(sheet.memberId) : sheet.householdId === folder.id));
      const name = namer();
      for (const sheet of own) {
        written.add(sheet);
        files.push(sheetFile(sheet, `${folder.prefix}${name(`Medical sheet - ${sheet.name}`, "")}`));
      }
      const comms = ctx.sqlite.prepare("SELECT body FROM comms_plans WHERE id = ?").pluck().get(folder.id) as string | undefined;
      if (comms) files.push({ name: `${folder.prefix}keeping-in-touch.json`, text: json(JSON.parse(comms)) });
    }
    // A sheet of someone in no household is not left out.
    const name = namer();
    for (const sheet of sheets.filter((entry) => !written.has(entry)))
      files.push(sheetFile(sheet, name(`Medical sheet - ${sheet.name}`, "")));
    return { count: files.length, files };
  },
);

// ── Households and people ──

const households = textSection(
  "households",
  "Households and people",
  "JSON",
  "`households.json`: each household, whether it stays put or moves, its home or where it was last, its country, and who is in it. `people.json`: everyone on the People list with their needs (age, energy and water a day) and the households they are in. `household-book.json` holds the household book's answers; with several households there is one for each, named after it.",
  (ctx) => {
    const service = ctx.services.households;
    const list = service.list();
    const people = service.people.list();
    const nameOf = new Map(list.map((household) => [household.id, household.name]));
    const personName = new Map(people.map((person) => [person.id, person.name]));
    const files: Array<{ name: string; text: string }> = [];
    // The one household Outpost always has, with nobody in it, is nothing of a person's own.
    if (people.length > 0 || list.length > 1) {
      files.push({
        name: "households.json",
        text: json(
          list.map((household) => ({
            name: household.name,
            kind: household.kind,
            home: household.home
              ? {
                  name: household.home.name,
                  lat: household.home.lat,
                  lon: household.home.lon,
                  asOf: household.home.at ? iso(household.home.at) : null,
                }
              : null,
            country: household.country,
            people: household.personIds.map((id) => personName.get(id) ?? ""),
          })),
        ),
      });
      files.push({
        name: "people.json",
        text: json(
          people.map((person) => ({
            name: person.name,
            kind: person.kind,
            ageBand: person.band,
            sex: person.sex,
            kcalPerDay: person.kcalPerDay,
            drinkingLitres: person.drinkingLitres,
            allUsesLitres: person.allUsesLitres,
            note: person.note,
            households: person.householdIds.map((id) => nameOf.get(id) ?? id),
          })),
        ),
      });
    }
    const books = ctx.sqlite.prepare("SELECT id, answers FROM household_book ORDER BY id").all() as Array<{ id: string; answers: string }>;
    const name = namer();
    for (const book of books) {
      const named = list.length > 1 && nameOf.has(book.id) ? `household-book - ${nameOf.get(book.id)}` : "household-book";
      files.push({ name: name(named, ".json"), text: json(JSON.parse(book.answers)) });
    }
    return { count: files.length === 0 ? 0 : list.length + people.length + books.length, files };
  },
);

// ── The household board ──

interface BoardRow {
  createdAt: number;
  channel: string;
  kind: string;
  author: string;
  body: string;
  status: string | null;
  place: string | null;
  lat: number | null;
  lon: number | null;
  fileId: string | null;
  editedAt: number | null;
}

const BOARD_SQL = `SELECT created_at AS createdAt, channel, kind, author, body, status, place, lat, lon, file_id AS fileId, edited_at AS editedAt
  FROM board_messages WHERE removed_at IS NULL ORDER BY channel, created_at, id`;

const board: Section = {
  id: "board",
  label: "Message board",
  format: "Plain text, with the files sent",
  readme:
    "The household board as plain text, one file per channel, oldest message first, with check-ins and where they were sent from. Files sent on the board are in `files/`. Messages that were removed are left out.",
  async estimate(ctx) {
    const count = scalar<number>(ctx, "SELECT count(*) FROM board_messages WHERE removed_at IS NULL");
    const text = scalar<number | null>(ctx, "SELECT sum(length(body) + length(author) + 40) FROM board_messages WHERE removed_at IS NULL");
    const files = scalar<number | null>(ctx, "SELECT sum(size_bytes) FROM board_files WHERE gone_at IS NULL");
    return { count, bytes: (text ?? 0) + (files ?? 0), leftOut: [] };
  },
  async write(ctx, archive, folder, now, signal) {
    const rows = ctx.sqlite.prepare(BOARD_SQL).all() as BoardRow[];
    if (rows.length === 0) return { count: 0, leftOut: [] };
    const fileName = namer();
    const leftOut: string[] = [];
    const byChannel = new Map<string, string[]>();
    for (const row of rows) {
      signal.throwIfAborted();
      let line = `${iso(row.createdAt).slice(0, 16).replace("T", " ")} UTC  ${row.author}`;
      if (row.kind === "checkin") line += ` checked in: ${row.status === "safe" ? "safe" : row.status === "help" ? "needs help" : "other"}`;
      line += row.editedAt ? " (edited)" : "";
      line += "\n";
      if (row.body) line += `${row.body.replace(/^/gm, "    ")}\n`;
      if (row.place || row.lat !== null)
        line += `    Where: ${[row.place, row.lat !== null ? `${row.lat}, ${row.lon}` : null].filter(Boolean).join(", ")}\n`;
      if (row.fileId) {
        try {
          const file = ctx.services.board.fileOf(row.fileId);
          if (file.row.goneAt === null && fs.existsSync(file.path)) {
            const name = fileName(path.parse(file.row.filename).name, path.extname(file.row.filename));
            await addEntry(archive, fs.createReadStream(file.path), `${folder}/files/${name}`, new Date(row.createdAt));
            line += `    File: files/${name}\n`;
          } else {
            line += `    File: ${file.row.filename} (no longer kept)\n`;
          }
        } catch {
          leftOut.push("A file sent on the board could not be read.");
        }
      }
      const lines = byChannel.get(row.channel) ?? [];
      lines.push(line);
      byChannel.set(row.channel, lines);
    }
    const name = namer();
    for (const [channel, lines] of byChannel) {
      await addEntry(
        archive,
        `${lines.join("\n")}`,
        `${folder}/${name(channel === "board" ? "household board" : channel, ".txt")}`,
        new Date(now),
      );
    }
    return { count: rows.length, leftOut };
  },
};

// ── Documents ──

interface DocumentRow {
  title: string;
  originalName: string;
  ext: string;
  sizeBytes: number;
  locationId: string | null;
  relPath: string;
  category: string | null;
  createdAt: number;
}

function documentRows(ctx: AppContext): DocumentRow[] {
  return ctx.sqlite
    .prepare(
      `SELECT title, original_name AS originalName, ext, size_bytes AS sizeBytes, location_id AS locationId, rel_path AS relPath,
        category, created_at AS createdAt FROM documents ORDER BY category, title`,
    )
    .all() as DocumentRow[];
}

/** Which documents can be read now, and words for the ones that cannot. */
function documentPlan(ctx: AppContext): { readable: DocumentRow[]; leftOut: string[] } {
  const locations = new Map(ctx.services.storage.list().map((row) => [row.id, row]));
  const away = new Map<string, { count: number; location: ReturnType<typeof locations.get> }>();
  const readable: DocumentRow[] = [];
  for (const row of documentRows(ctx)) {
    const location = row.locationId ? locations.get(row.locationId) : undefined;
    if (location && ctx.services.storage.isAvailable(location.id)) readable.push(row);
    else {
      const name = location?.name ?? "a storage location that has been removed";
      away.set(name, { count: (away.get(name)?.count ?? 0) + 1, location });
    }
  }
  const leftOut = [...away].map(([name, { count, location }]) => {
    const documents = `${count} document${count === 1 ? "" : "s"} on "${name}"`;
    const notConnected = `${documents}, which is not connected. Connect it and export again to include ${count === 1 ? "it" : "them"}.`;
    // One that is, or holds, the data folder cannot be connected: why it is not used, and what to do.
    const reason = location ? ctx.services.storage.unavailableMessage(location, "") : "";
    return reason ? `${documents} ${count === 1 ? "is" : "are"} left out. ${reason}` : notConnected;
  });
  return { readable, leftOut };
}

const documents: Section = {
  id: "documents",
  label: "Documents",
  format: "The original files",
  readme:
    "Every document in the library as the file that was added (PDF, EPUB, Word and so on), in a folder per category. `documents.csv` lists each with its title and category.",
  async estimate(ctx) {
    const { readable, leftOut } = documentPlan(ctx);
    return { count: readable.length, bytes: readable.reduce((sum, row) => sum + row.sizeBytes, 0), leftOut };
  },
  async write(ctx, archive, folder, _now, signal) {
    const { readable, leftOut } = documentPlan(ctx);
    if (readable.length === 0) return { count: 0, leftOut };
    const names = new Map<string, ReturnType<typeof namer>>();
    const listed = [csvLine(["file", "title", "category", "added"])];
    let count = 0;
    let missing = 0;
    let replaced = 0;
    let ledOut = 0;
    for (const row of readable) {
      signal.throwIfAborted();
      // On a share, with the folders above it looked at: one swapped for a link that leads out is not read through.
      let file: string;
      try {
        file = await ctx.services.storage.resolveForReading(row.locationId!, row.relPath);
      } catch (error) {
        if (!(error instanceof AppError) || error.code !== "forbidden") throw error;
        ledOut += 1;
        continue;
      }
      // Opened once, by its own name and only if it is a file, and read through that open: a document kept
      // where a person put it may since have had a link put at its name, which is not followed.
      let handle: fs.promises.FileHandle;
      try {
        handle = (await openRegularFile(file)).handle;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (error instanceof AppError) replaced += 1;
        else if (code === "ENOENT" || code === "ENOTDIR") missing += 1;
        else throw error;
        continue;
      }
      const category = row.category ? safeFileName(row.category, "Other") : "Uncategorised";
      const name = names.get(category) ?? namer();
      names.set(category, name);
      const extension = row.ext ? `.${row.ext.replace(/^\./, "")}` : path.extname(row.originalName);
      const entry = `${category}/${name(path.parse(row.originalName).name || row.title, extension)}`;
      // The stream closes the handle when it ends or fails; a way out before it is read closes it here.
      const stream = handle.createReadStream();
      try {
        await addEntry(archive, stream, `${folder}/${entry}`, new Date(row.createdAt));
      } catch (error) {
        stream.destroy();
        throw error;
      }
      listed.push(csvLine([entry, row.title, row.category, iso(row.createdAt)]));
      count += 1;
    }
    await addEntry(archive, `${listed.join("\r\n")}\r\n`, `${folder}/documents.csv`, new Date());
    if (missing > 0)
      leftOut.push(
        `${missing} document${missing === 1 ? " whose file is" : "s whose files are"} missing from where ${missing === 1 ? "it was" : "they were"} kept.`,
      );
    if (replaced > 0)
      leftOut.push(
        `${replaced} document${replaced === 1 ? " whose file has" : "s whose files have"} been replaced by a link or by something that is not a file, so ${replaced === 1 ? "it was" : "they were"} not opened.`,
      );
    if (ledOut > 0)
      leftOut.push(
        `${ledOut} document${ledOut === 1 ? "" : "s"} kept in a folder that is now a link leading out of every storage location, so ${ledOut === 1 ? "it was" : "they were"} not read.`,
      );
    return { count, leftOut };
  },
};

export const SECTIONS: Section[] = [
  notes,
  contacts,
  places,
  supplies,
  barometer,
  radioLog,
  plans,
  weatherPlaces,
  radioPlans,
  powerPlans,
  papers,
  households,
  board,
  documents,
];
