/**
 * Finding repeaters: a page of a list, what a map view holds, and the few that match a search.
 *
 * Reads only. Everything here asks the two tables as they are; nothing is written.
 */
import {
  bearingDegrees,
  formatMHz,
  formatShift,
  haversineMeters,
  modeName,
  REPEATER_MODE_IDS,
  REPEATER_OVERLAY_POINTS,
  type RepeaterBand,
  type RepeaterDto,
  type RepeaterListResponse,
  type RepeaterMode,
  type RepeaterOverlayResponse,
  type RepeaterPoint,
  type RepeaterSort,
  type RepeaterStatus,
} from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { notFound } from "../../core/errors.ts";
import type { SearchResult } from "../search/service.ts";

export interface Row {
  id: string;
  listId: string | null;
  sourceKey: string | null;
  callsign: string;
  outputHz: number;
  inputHz: number | null;
  band: string;
  modes: string;
  ctcssHz: number | null;
  dcsCode: string | null;
  dmrColourCode: number | null;
  talkgroups: string;
  accessNote: string;
  channel: string;
  place: string;
  region: string;
  country: string;
  lat: number | null;
  lon: number | null;
  locator: string;
  positionPrecisionM: number | null;
  antennaM: number | null;
  keeper: string;
  status: string;
  statusText: string;
  notes: string;
  sourceRow: string | null;
  editedAt: number | null;
  removedAt: number | null;
  mergedInto: string | null;
  createdAt: number;
  updatedAt: number;
}

export const COLUMNS = `r.id AS id, r.list_id AS listId, r.source_key AS sourceKey, r.callsign AS callsign, r.output_hz AS outputHz,
  r.input_hz AS inputHz, r.band AS band, r.modes AS modes, r.ctcss_hz AS ctcssHz, r.dcs_code AS dcsCode,
  r.dmr_colour_code AS dmrColourCode, r.talkgroups AS talkgroups, r.access_note AS accessNote, r.channel AS channel,
  r.place AS place, r.region AS region, r.country AS country, r.lat AS lat, r.lon AS lon, r.locator AS locator,
  r.position_precision_m AS positionPrecisionM, r.antenna_m AS antennaM, r.keeper AS keeper, r.status AS status,
  r.status_text AS statusText, r.notes AS notes, r.source_row AS sourceRow, r.edited_at AS editedAt,
  r.removed_at AS removedAt, r.merged_into AS mergedInto, r.created_at AS createdAt, r.updated_at AS updatedAt`;

const modesOf = (stored: string): RepeaterMode[] => REPEATER_MODE_IDS.filter((mode) => stored.includes(`,${mode},`));
export function toDto(row: Row): RepeaterDto {
  return {
    id: row.id,
    listId: row.listId,
    callsign: row.callsign,
    outputHz: row.outputHz,
    inputHz: row.inputHz,
    band: row.band as RepeaterBand,
    modes: modesOf(row.modes),
    ctcssHz: row.ctcssHz,
    dcsCode: row.dcsCode,
    dmrColourCode: row.dmrColourCode,
    talkgroups: row.talkgroups,
    accessNote: row.accessNote,
    channel: row.channel,
    place: row.place,
    region: row.region,
    country: row.country,
    lat: row.lat,
    lon: row.lon,
    locator: row.locator,
    positionPrecisionMeters: row.lat === null ? null : row.positionPrecisionM,
    antennaMeters: row.antennaM,
    keeper: row.keeper,
    status: row.status as RepeaterStatus,
    statusText: row.statusText,
    notes: row.notes,
    edited: row.editedAt !== null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface RepeaterFilter {
  q?: string;
  band?: RepeaterBand;
  mode?: RepeaterMode;
  /** Leave out the ones their list says are not operational. */
  hideOffAir?: boolean;
  /** A list's id, or "own" for entries made by hand. */
  list?: string;
}

export interface RepeaterQuery extends RepeaterFilter {
  near?: { lat: number; lon: number };
  /** With `near`: only those within this many kilometres. */
  withinKm?: number;
  /** Nearest first (with `near`, and the default then), by callsign (the default without), or by the frequency to listen on. */
  sort?: RepeaterSort;
  limit?: number;
  offset?: number;
}

/** One word of what was typed: a frequency to match by range, or text to find in an entry's words. */
type Token = { kind: "frequency"; fromHz: number; toHz: number; text?: string } | { kind: "text"; text: string };

export function tokensOf(q: string): Token[] {
  const tokens: Token[] = [];
  for (const word of q.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6)) {
    // "145", "145.7", "433,2": megahertz, matching every frequency that starts that way.
    const number = /^(\d{1,6})(?:[.,](\d{0,6}))?(?:mhz)?$/.exec(word);
    if (number && Number(number[1]) >= 1) {
      const decimals = number[2] ?? "";
      const fromHz = Number(number[1]) * 1_000_000 + Number(decimals.padEnd(6, "0"));
      // A whole number may also be part of a name ("Hut 12"): it is looked for both ways.
      tokens.push({
        kind: "frequency",
        fromHz,
        toHz: fromHz + 10 ** (6 - decimals.length),
        ...(number[2] === undefined ? { text: number[1]! } : {}),
      });
    } else {
      tokens.push({ kind: "text", text: word.replace(/mhz$/, "") || word });
    }
  }
  return tokens;
}

const likeEscape = (text: string) => text.replace(/[\\%_]/g, (mark) => `\\${mark}`);

export type RepeaterFinder = ReturnType<typeof createRepeaterFinder>;

export function createRepeaterFinder(sqlite: AppContext["sqlite"]) {
  function whereOf(filter: RepeaterFilter): { sql: string; args: Array<string | number> } {
    const parts = ["r.removed_at IS NULL"];
    const args: Array<string | number> = [];
    if (filter.band) {
      parts.push("r.band = ?");
      args.push(filter.band);
    }
    if (filter.mode) {
      parts.push("r.modes LIKE ?");
      args.push(`%,${filter.mode},%`);
    }
    if (filter.hideOffAir) parts.push("r.status != 'off-air'");
    if (filter.list === "own") parts.push("r.list_id IS NULL");
    else if (filter.list) {
      parts.push("r.list_id = ?");
      args.push(filter.list);
    }
    // What was typed is looked for in an index that holds only the words and the two frequencies
    // (repeaters_search_idx), so that finding reads that and not every row. Words are kept in
    // lower case, so a plain look for the letters is enough.
    const typed: string[] = [];
    for (const token of tokensOf(filter.q ?? "")) {
      if (token.kind === "frequency") {
        const named = token.text === undefined ? "" : " OR instr(s.search_text, ?) > 0";
        typed.push(`((s.output_hz >= ? AND s.output_hz < ?) OR (s.input_hz >= ? AND s.input_hz < ?)${named})`);
        args.push(token.fromHz, token.toHz, token.fromHz, token.toHz);
        if (token.text !== undefined) args.push(token.text);
      } else {
        typed.push("instr(s.search_text, ?) > 0");
        args.push(token.text);
      }
    }
    if (typed.length > 0) {
      parts.push(
        `r.id IN (SELECT s.id FROM repeaters s INDEXED BY repeaters_search_idx WHERE s.removed_at IS NULL AND ${typed.join(" AND ")})`,
      );
    }
    return { sql: parts.join(" AND "), args };
  }

  function rowsByIds(ids: string[]): Row[] {
    if (ids.length === 0) return [];
    const found = new Map<string, Row>();
    for (let start = 0; start < ids.length; start += 500) {
      const slice = ids.slice(start, start + 500);
      const rows = sqlite
        .prepare(`SELECT ${COLUMNS} FROM repeaters r WHERE r.id IN (${slice.map(() => "?").join(",")})`)
        .all(...slice) as Row[];
      for (const row of rows) found.set(row.id, row);
    }
    return ids.map((id) => found.get(id)).filter((row): row is Row => row !== undefined);
  }

  /** A page of what matches, by callsign: one typed in full first, then those that start with what was typed. */
  function inCallsignOrder(
    filter: RepeaterFilter,
    where: { sql: string; args: Array<string | number> },
    limit: number,
    offset: number,
  ): Row[] {
    const first = tokensOf(filter.q ?? "").find((token) => token.kind === "text");
    const order = first ? "(r.callsign = ? COLLATE NOCASE) DESC, (r.callsign LIKE ? ESCAPE '\\') DESC, " : "";
    const orderArgs = first && first.kind === "text" ? [first.text, `${likeEscape(first.text)}%`] : [];
    return sqlite
      .prepare(
        `SELECT ${COLUMNS} FROM repeaters r WHERE ${where.sql} ORDER BY ${order}r.callsign COLLATE NOCASE, r.output_hz, r.id LIMIT ? OFFSET ?`,
      )
      .all(...where.args, ...orderArgs, limit, offset) as Row[];
  }

  /**
   * The entries a query asks for, in order, with the count of all that match. With
   * `near`, every match that has a position is measured exactly and sorted by distance;
   * those with none follow in callsign order, unless a distance limit rules them out.
   */
  function select(query: RepeaterQuery, maxLimit: number): RepeaterListResponse {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), maxLimit);
    const offset = Math.max(query.offset ?? 0, 0);
    const where = whereOf(query);
    const near = query.near;

    if (!near) {
      const counts = sqlite
        .prepare(`SELECT count(*) AS total, coalesce(sum(r.lat IS NULL), 0) AS unplaced FROM repeaters r WHERE ${where.sql}`)
        .get(...where.args) as { total: number; unplaced: number };
      const rows =
        query.sort === "frequency"
          ? (sqlite
              .prepare(
                `SELECT ${COLUMNS} FROM repeaters r WHERE ${where.sql} ORDER BY r.output_hz, r.callsign COLLATE NOCASE, r.id LIMIT ? OFFSET ?`,
              )
              .all(...where.args, limit, offset) as Row[])
          : inCallsignOrder(query, where, limit, offset);
      return { total: counts.total, withoutPosition: counts.unplaced, repeaters: rows.map(toDto) };
    }

    // A box round the place first, so a distance limit does not measure the whole world.
    let box = "";
    const boxArgs: number[] = [];
    const within = query.withinKm;
    if (within !== undefined) {
      const dLat = within / 111.195 + 0.01;
      box += " AND r.lat >= ? AND r.lat <= ?";
      boxArgs.push(near.lat - dLat, near.lat + dLat);
      const shrink = Math.cos((Math.min(89.9, Math.abs(near.lat) + dLat) * Math.PI) / 180);
      const dLon = dLat / Math.max(shrink, 0.001);
      // A box that reaches the 180° meridian or a pole is left unbounded east to west; the exact sum below still decides.
      if (dLon < 180 && near.lon - dLon >= -180 && near.lon + dLon <= 180) {
        box += " AND r.lon >= ? AND r.lon <= ?";
        boxArgs.push(near.lon - dLon, near.lon + dLon);
      }
    }
    const placed = sqlite
      .prepare(
        `SELECT r.id AS id, r.lat AS lat, r.lon AS lon, r.callsign AS callsign, r.output_hz AS hz FROM repeaters r WHERE ${where.sql} AND r.lat IS NOT NULL${box}`,
      )
      .raw()
      .all(...where.args, ...boxArgs) as Array<[string, number, number, string, number]>;
    let measured = placed.map(([id, lat, lon, callsign, hz]) => ({
      id,
      meters: haversineMeters(near.lat, near.lon, lat, lon),
      callsign,
      hz,
    }));
    if (within !== undefined) measured = measured.filter((item) => item.meters <= within * 1000);
    const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const byCallsign = (a: { callsign: string; hz: number; id: string }, b: { callsign: string; hz: number; id: string }) =>
      a.callsign.localeCompare(b.callsign, "en", { sensitivity: "base" }) || a.hz - b.hz || byId(a, b);
    if (query.sort === "callsign") measured.sort(byCallsign);
    else if (query.sort === "frequency") measured.sort((a, b) => a.hz - b.hz || byCallsign(a, b));
    else measured.sort((a, b) => a.meters - b.meters || byId(a, b));

    const withoutPosition =
      within === undefined
        ? (sqlite.prepare(`SELECT count(*) AS n FROM repeaters r WHERE ${where.sql} AND r.lat IS NULL`).get(...where.args) as { n: number })
            .n
        : 0;
    const page = measured.slice(offset, offset + limit);
    const distances = new Map(page.map((item) => [item.id, item.meters]));
    const repeaters: RepeaterDto[] = rowsByIds(page.map((item) => item.id)).map((row) => ({
      ...toDto(row),
      distanceMeters: distances.get(row.id)!,
      bearingDegrees: bearingDegrees(near.lat, near.lon, row.lat!, row.lon!),
    }));
    // Past the last one with a position, carry on into those without.
    if (repeaters.length < limit && withoutPosition > 0) {
      const skip = Math.max(0, offset - measured.length);
      const rest = sqlite
        .prepare(
          `SELECT ${COLUMNS} FROM repeaters r WHERE ${where.sql} AND r.lat IS NULL ORDER BY r.callsign COLLATE NOCASE, r.output_hz, r.id LIMIT ? OFFSET ?`,
        )
        .all(...where.args, limit - repeaters.length, skip) as Row[];
      repeaters.push(...rest.map(toDto));
    }
    return { total: measured.length + withoutPosition, withoutPosition, repeaters };
  }

  function rowOf(id: string): Row {
    const row = sqlite.prepare(`SELECT ${COLUMNS} FROM repeaters r WHERE r.id = ? AND r.removed_at IS NULL`).get(id) as Row | undefined;
    if (!row) throw notFound("That repeater");
    return row;
  }

  function overlay({
    bbox,
    near,
    withinKm,
    ...filter
  }: {
    bbox: [number, number, number, number];
    near?: { lat: number; lon: number };
    withinKm?: number;
  } & RepeaterFilter): RepeaterOverlayResponse {
    const [west, south, east, north] = bbox;
    const where = whereOf(filter);
    // A view that spans the 180° meridian has its west edge east of its east edge.
    const box = west <= east ? "r.lon >= ? AND r.lon <= ?" : "(r.lon >= ? OR r.lon <= ?)";
    // Within a distance of a place, as the list has it: measured exactly, after the cheaper box.
    const ring = near && withinKm !== undefined ? " AND repeater_meters(?, ?, r.lat, r.lon) <= ?" : "";
    const sql = `${where.sql} AND r.lat >= ? AND r.lat <= ? AND ${box}${ring}`;
    const args = [
      ...where.args,
      south,
      north,
      west,
      east,
      ...(near && withinKm !== undefined ? [near.lat, near.lon, withinKm * 1000] : []),
    ];
    const total = (sqlite.prepare(`SELECT count(*) AS n FROM repeaters r WHERE ${sql}`).get(...args) as { n: number }).n;
    const pointColumns =
      "r.id AS id, r.callsign AS callsign, r.lat AS lat, r.lon AS lon, r.output_hz AS outputHz, r.band AS band, r.status AS status";
    if (total <= REPEATER_OVERLAY_POINTS) {
      const points = sqlite.prepare(`SELECT ${pointColumns} FROM repeaters r WHERE ${sql} ORDER BY r.id`).all(...args) as RepeaterPoint[];
      return { total, points, cells: [] };
    }
    // Too many to tell apart: count them by patch. Patches are a power of two of a degree
    // on a fixed grid, about eight to the height of the view, so they do not shift as the map is dragged.
    const height = Math.max(north - south, 1e-6);
    const latSize = 2 ** Math.round(Math.log2(height / 8));
    const middle = Math.min(85, Math.abs((south + north) / 2));
    const lonSize = 2 ** Math.round(Math.log2(latSize / Math.cos((middle * Math.PI) / 180)));
    const patches = sqlite
      .prepare(
        `SELECT count(*) AS count, avg(r.lat) AS lat, avg(r.lon) AS lon, min(r.id) AS id
         FROM repeaters r WHERE ${sql}
         GROUP BY CAST((r.lat + 90) / ? AS INTEGER), CAST((r.lon + 180) / ? AS INTEGER)`,
      )
      .all(...args, latSize, lonSize) as Array<{ count: number; lat: number; lon: number; id: string }>;
    // A patch with one repeater in it is that repeater.
    const alone = patches.filter((patch) => patch.count === 1).map((patch) => patch.id);
    const points =
      alone.length === 0
        ? []
        : (sqlite
            .prepare(`SELECT ${pointColumns} FROM repeaters r WHERE r.id IN (${alone.map(() => "?").join(",")})`)
            .all(...alone) as RepeaterPoint[]);
    return {
      total,
      points,
      cells: patches
        .filter((patch) => patch.count > 1)
        .map((patch) => ({ lat: Number(patch.lat.toFixed(5)), lon: Number(patch.lon.toFixed(5)), count: patch.count })),
    };
  }

  function search(q: string, limit: number): SearchResult[] {
    const tokens = tokensOf(q);
    if (tokens.length === 0) return [];
    // Asked on every search of the library, so it counts nothing: one look for the best few.
    const repeaters = inCallsignOrder({ q }, whereOf({ q }), Math.min(limit, 50), 0).map(toDto);
    if (repeaters.length === 0) return [];
    const lists = new Map(
      (
        sqlite.prepare("SELECT id, name, source, data_date AS dataDate FROM repeater_lists").all() as Array<{
          id: string;
          name: string;
          source: string;
          dataDate: number;
        }>
      ).map((row) => [row.id, row]),
    );
    const words = tokens.filter((token) => token.kind === "text").map((token) => token.text);
    return repeaters.map((repeater, index) => {
      const list = repeater.listId ? lists.get(repeater.listId) : undefined;
      const from = list
        ? `From ${list.source || list.name}, data of ${new Date(list.dataDate).toISOString().slice(0, 10)}.`
        : "Entered by hand.";
      const access = [
        repeater.modes.map(modeName).join(", "),
        `shift ${formatShift(repeater.outputHz, repeater.inputHz)}`,
        repeater.ctcssHz !== null ? `CTCSS ${repeater.ctcssHz.toFixed(1)} Hz` : "",
        repeater.dmrColourCode !== null ? `colour code ${repeater.dmrColourCode}` : "",
      ]
        .filter(Boolean)
        .join(", ");
      return {
        kind: "repeater",
        entityId: repeater.id,
        title: repeater.callsign,
        titleSegments: [{ text: repeater.callsign, hit: words.some((word) => repeater.callsign.toLowerCase().includes(word)) }],
        subtitle: [`${formatMHz(repeater.outputHz)} MHz`, repeater.place].filter(Boolean).join(", "),
        collection: "Repeaters",
        url: `/radio/repeaters/${repeater.id}`,
        tags: [],
        score: 1 - index / Math.max(repeaters.length, 1),
        passages: [{ chunkId: null, segments: [{ text: `${access}. ${from}`, hit: false }], page: null, heading: null }],
        sources: ["keyword"],
      } satisfies SearchResult;
    });
  }

  return { rowsByIds, select, rowOf, overlay, search };
}
