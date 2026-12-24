/**
 * The repeaters a person holds: lists brought in from files, and entries made by hand.
 *
 * Everything is in two tables of the main database, so it is in every backup and on
 * every portable drive, and all of it is answered with no connection. A list arrives as
 * a file the person obtained, or, for the few publishers whose terms allow it, as a
 * file Outpost fetches once when the person presses a button (`sources.ts`, `fetch.ts`
 * and docs/sources.md). Either way it goes through the same reading and the same
 * preview.
 *
 * Four things here are promises to the person:
 *
 * - **Their changes outlast an update.** An entry they changed keeps `editedAt` and what
 *   the list said then (`sourceRow`); an entry they removed stays as a row marked
 *   `removedAt`. Bringing in a newer copy of the list leaves both alone unless the
 *   person chooses otherwise, having been shown how many there are.
 * - **Nothing is kept until it has been shown.** `preview` reads a file and says what
 *   would happen; `importFile` is the same reading, committed.
 * - **A list's date is the date of its data**, not the day it was imported, and every
 *   answer carries it.
 * - **One repeater is shown once, and nothing is thrown away to do it.** An entry that
 *   is the same repeater as another is set aside, as a row marked `removedAt` that
 *   names the entry shown in its place (`mergedInto`). What the person typed on it is
 *   carried onto that entry first. It comes back when the entries are separated, and
 *   by itself if the entry shown in its place goes with its list.
 *
 * The service is put together here and keeps what changes entries one at a time. Its
 * parts are beside it: `finding.ts` (the list, the map and the search), `lists.ts`,
 * `writing.ts` (the statements), `reading.ts` (a file into rows and steps), `same.ts`
 * (the same repeater twice), `bring-in.ts` (writing a file's rows), `lock.ts` (one
 * bringing-in or "Merge all" at a time) and `fetched.ts` (a list Outpost fetched, held
 * until the person decides).
 */

import {
  APPROXIMATE_POSITION_METERS,
  bandOfHz,
  formatMHz,
  haversineMeters,
  MAX_CHIRP_ROWS,
  REPEATER_FORMAT_NAMES,
  REPEATER_MODE_IDS,
  type RepeaterBand,
  type RepeaterDetailResponse,
  type RepeaterDto,
  type RepeaterDuplicateChoice,
  type RepeaterDuplicateGroup,
  type RepeaterDuplicatesResponse,
  type RepeaterEditedChoice,
  type RepeaterExportFormat,
  type RepeaterFetchResponse,
  type RepeaterFields,
  type RepeaterGoneChoice,
  type RepeaterImportPreview,
  type RepeaterImportResult,
  type RepeaterInput,
  type RepeaterListDto,
  type RepeaterListResponse,
  type RepeaterMergeResult,
  type RepeaterOverlayResponse,
  type RepeaterSourcesResponse,
  type RepeatersOverview,
} from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest } from "../../core/errors.ts";
import { yieldToEventLoop } from "../../core/event-loop.ts";
import { newId } from "../../core/ids.ts";
import type { SearchResult } from "../search/service.ts";
import { createBringIn } from "./bring-in.ts";
import { groupSame, isPossiblySame, isSame, metersBetween, pairsPossiblySame } from "./duplicates.ts";
import { toChirpCsv, toOutpostCsv } from "./export.ts";
import type { RepeaterFetchClient } from "./fetch.ts";
import { createRepeaterFetched } from "./fetched.ts";
import { createRepeaterFinder, type RepeaterFilter, type RepeaterQuery, type Row, toDto, tokensOf } from "./finding.ts";
import { sameFields } from "./formats.ts";
import { createRepeaterLists } from "./lists.ts";
import { createImportLock } from "./lock.ts";
import { type Existing, parseSource, planOf, read, stepsOf, warningsOf } from "./reading.ts";
import { createRepeaterSame, type Held } from "./same.ts";
import type { LoadedRepeaterSources } from "./sources.ts";
import { createRepeaterWriter } from "./writing.ts";

const MAX_PAGE = 200;
const SAMPLE_ROWS = 8;
/** Groups of duplicates listed at once. */
const DUPLICATE_GROUPS_SHOWN = 100;
/** No more entries than this are made one in a single merge. */
const MAX_MERGE = 20;

export { tokensOf };

export interface RepeaterUpload {
  text: string;
  fileName: string | null;
  sizeBytes: number;
}

export interface ImportOptions {
  /** How the columns are read, when the person has corrected it. */
  mapping?: unknown;
  /** The list this file is a newer copy of. Without it, a new list is made. */
  listId?: string;
  name?: string;
  source?: string;
  sourceUrl?: string | null;
  /** The day the data is from. */
  dataDate?: number;
  edited?: RepeaterEditedChoice;
  gone?: RepeaterGoneChoice;
  /** What to do with rows that are the same repeater as one already held or as an earlier row. Without it, both are kept. */
  duplicates?: RepeaterDuplicateChoice;
}

export interface RepeatersService {
  overview(): RepeatersOverview;
  list(query: RepeaterQuery): RepeaterListResponse;
  get(id: string): RepeaterDetailResponse;
  create(input: RepeaterInput): RepeaterDto;
  update(id: string, patch: Partial<RepeaterInput>): RepeaterDto;
  /** Puts an entry the person changed back to what its list says. */
  revert(id: string): RepeaterDto;
  remove(id: string): void;
  /** Entries held that are the same repeater, and pairs that may be. Nothing is changed by asking. */
  duplicates(): RepeaterDuplicatesResponse;
  /** Makes one entry of several: `keepId` stays, with what the person typed on the others carried onto it; the others are set aside. */
  merge(input: { keepId: string; mergeIds: string[] }): RepeaterMergeResult;
  /** Merges every group whose callsign and frequency agree, keeping in each the entry with the newest data. */
  mergeAll(): Promise<RepeaterMergeResult>;
  /** Brings back the entries that were merged into this one. */
  separate(id: string): { separated: number };
  /** The declared sources, each with the list held from it, if any. Contacts nobody. */
  sources(): RepeaterSourcesResponse;
  /** Fetches a source's file once, holds it unsaved, and says what it would bring in. */
  fetchSource(sourceId: string, signal?: AbortSignal): Promise<RepeaterFetchResponse>;
  /** The same held file read again, with the columns matched differently or another choice about duplicates. */
  previewFetched(token: string, options: ImportOptions): Promise<RepeaterImportPreview>;
  importFetched(token: string, options: ImportOptions): Promise<RepeaterImportResult>;
  /** Forgets a held file the person decided against. */
  discardFetched(token: string): void;
  /** With `near` and `withinKm`, only those within that distance of it: the map then shows what the list does. */
  overlay(
    query: { bbox: [number, number, number, number]; near?: { lat: number; lon: number }; withinKm?: number } & RepeaterFilter,
  ): RepeaterOverlayResponse;
  preview(upload: RepeaterUpload, options: ImportOptions): Promise<RepeaterImportPreview>;
  importFile(upload: RepeaterUpload, options: ImportOptions): Promise<RepeaterImportResult>;
  updateList(id: string, patch: { name?: string; source?: string; sourceUrl?: string | null; dataDate?: number }): RepeaterListDto;
  removeList(id: string): { removed: number };
  /** Brings back the entries of a list that the person removed. */
  restoreRemoved(listId: string): { restored: number };
  exportFile(query: RepeaterQuery & { format: RepeaterExportFormat }): { filename: string; body: string; count: number };
  /** For the search across everything. */
  search(q: string, limit: number): SearchResult[];
  /** How many entries there are to see, a list's and the person's own, and how many lists. */
  count(): { repeaters: number; lists: number };
  /** Removes every list and every entry, the person's own included. Only "erase everything" calls it. */
  eraseAll(): Promise<{ repeaters: number; lists: number }>;
}

export interface RepeaterServiceDeps {
  sources: LoadedRepeaterSources;
  fetcher: RepeaterFetchClient;
}

export function createRepeatersService(ctx: AppContext, deps: RepeaterServiceDeps): RepeatersService {
  const { sqlite } = ctx;
  // The distance the list measures, for the map's "within" ring to agree with it to the metre.
  sqlite.function("repeater_meters", { deterministic: true }, (lat1, lon1, lat2, lon2) =>
    haversineMeters(Number(lat1), Number(lon1), Number(lat2), Number(lon2)),
  );
  const changed = () => ctx.events.publish({ type: "repeaters.changed" });
  const lock = createImportLock();

  const lists = createRepeaterLists(sqlite);
  const { toListDto, listRows, listRow } = lists;
  const finder = createRepeaterFinder(sqlite);
  const { rowsByIds, select, rowOf } = finder;

  const writer = createRepeaterWriter(sqlite);
  const { insert, SHOWN, releaseOrphans, overwrite, values, merge, fieldsOfRow } = writer;
  const same = createRepeaterSame(sqlite, finder, writer);
  const { heldEntries, listDates, sideOf, matchesOf, matchable, duplicatesOf, keepOf, mergeRows } = same;

  const existingOf = (listId: string) =>
    sqlite
      .prepare(
        `SELECT id, source_key AS sourceKey, source_row AS sourceRow, edited_at AS editedAt, removed_at AS removedAt,
                merged_into AS mergedInto, callsign, output_hz AS outputHz
         FROM repeaters WHERE list_id = ?`,
      )
      .all(listId) as Existing[];

  const bringIn = createBringIn(sqlite, { lock, lists, finder, writer, same, existingOf, changed });

  const fetched = createRepeaterFetched({
    sources: deps.sources,
    fetcher: deps.fetcher,
    lists: () => listRows().map(toListDto),
    preview: (upload, options) => service.preview(upload, options),
    bringIn,
  });

  const service: RepeatersService = {
    overview() {
      const lists = listRows().map(toListDto);
      const live = "removed_at IS NULL";
      const one = (sql: string) => (sqlite.prepare(sql).get() as { n: number }).n;
      const bands: RepeatersOverview["bands"] = {};
      for (const row of sqlite.prepare(`SELECT band, count(*) AS n FROM repeaters WHERE ${live} GROUP BY band`).all() as Array<{
        band: RepeaterBand;
        n: number;
      }>) {
        bands[row.band] = row.n;
      }
      const modes: RepeatersOverview["modes"] = {};
      for (const mode of REPEATER_MODE_IDS) {
        const n = (sqlite.prepare(`SELECT count(*) AS n FROM repeaters WHERE ${live} AND modes LIKE ?`).get(`%,${mode},%`) as { n: number })
          .n;
        if (n > 0) modes[mode] = n;
      }
      return {
        lists,
        ownCount: one(`SELECT count(*) AS n FROM repeaters WHERE ${live} AND list_id IS NULL`),
        total: one(`SELECT count(*) AS n FROM repeaters WHERE ${live}`),
        withPosition: one(`SELECT count(*) AS n FROM repeaters WHERE ${live} AND lat IS NOT NULL`),
        bands,
        modes,
      };
    },

    list(query) {
      return select(query, MAX_PAGE);
    },

    get(id) {
      const row = rowOf(id);
      const asListed = row.editedAt !== null ? parseSource(row.sourceRow) : null;
      const merged = sqlite
        .prepare(
          `SELECT r.id AS id, r.callsign AS callsign, r.output_hz AS outputHz, l.name AS listName, l.data_date AS dataDate
           FROM repeaters r LEFT JOIN repeater_lists l ON l.id = r.list_id WHERE r.merged_into = ? ORDER BY r.callsign, r.id`,
        )
        .all(id) as RepeaterDetailResponse["merged"];
      return { repeater: toDto(row), list: row.listId ? toListDto(listRow(row.listId)) : null, asListed, merged };
    },

    create(input) {
      const blank: RepeaterFields = {
        callsign: "",
        outputHz: input.outputHz,
        inputHz: null,
        modes: [],
        ctcssHz: null,
        dcsCode: null,
        dmrColourCode: null,
        talkgroups: "",
        accessNote: "",
        channel: "",
        place: "",
        region: "",
        country: "",
        lat: null,
        lon: null,
        locator: "",
        positionPrecisionMeters: null,
        antennaMeters: null,
        keeper: "",
        status: "unknown",
        statusText: "",
        notes: "",
      };
      const fields = merge(blank, input);
      const id = newId();
      insert.run({
        id,
        listId: null,
        sourceKey: null,
        ...values(fields, bandOfHz(fields.outputHz)),
        sourceRow: null,
        editedAt: null,
        ...SHOWN,
        now: Date.now(),
      });
      changed();
      return toDto(rowOf(id));
    },

    update(id, patch) {
      const row = rowOf(id);
      const current = fieldsOfRow(row);
      const next = merge(current, patch);
      if (sameFields(current, next)) return toDto(row);
      overwrite.run({
        id,
        ...values(next, bandOfHz(next.outputHz)),
        sourceRow: row.sourceRow,
        // An entry from a list is now the person's: an update of the list will leave it alone.
        editedAt: row.listId ? Date.now() : null,
        now: Date.now(),
      });
      changed();
      return toDto(rowOf(id));
    },

    revert(id) {
      const row = rowOf(id);
      const listed = parseSource(row.sourceRow);
      if (!row.listId || row.editedAt === null || !listed) {
        throw badRequest("This entry has nothing to go back to: it was entered by hand, or it is as its list has it.");
      }
      overwrite.run({ id, ...values(listed, bandOfHz(listed.outputHz)), sourceRow: row.sourceRow, editedAt: null, now: Date.now() });
      changed();
      return toDto(rowOf(id));
    },

    remove(id) {
      const row = rowOf(id);
      // An entry of a list is kept as a mark, so the next update of the list does not bring it back.
      if (row.listId) sqlite.prepare("UPDATE repeaters SET removed_at = ?, updated_at = ? WHERE id = ?").run(Date.now(), Date.now(), id);
      else {
        sqlite.transaction(() => {
          // Removing a repeater removes it, not one of its listings: what was set aside for it stays out of sight.
          // Those of a list stay as marks, as if removed by hand; those made by hand have nothing left to guard.
          sqlite.prepare("UPDATE repeaters SET merged_into = NULL WHERE merged_into = ? AND list_id IS NOT NULL").run(id);
          sqlite.prepare("DELETE FROM repeaters WHERE merged_into = ? AND list_id IS NULL").run(id);
          sqlite.prepare("DELETE FROM repeaters WHERE id = ?").run(id);
        })();
      }
      changed();
    },

    duplicates() {
      const held = heldEntries(null);
      const groups = groupSame(held);
      const groupOf = new Map(groups.flatMap((group, index) => group.map((item) => [item.id, index] as const)));
      // A pair is not offered as possibly one when the two are already in one group: they are the same,
      // and are listed as that. Two entries of different groups may still be one repeater under two callsigns.
      const pairs = pairsPossiblySame(held).filter(([a, b]) => groupOf.get(a.id) === undefined || groupOf.get(a.id) !== groupOf.get(b.id));
      const lists = listDates();
      const order = (a: Held[], b: Held[]) => a[0]!.callsign.localeCompare(b[0]!.callsign) || a[0]!.outputHz - b[0]!.outputHz;
      const build = (sets: Held[][], strength: RepeaterDuplicateGroup["strength"]): RepeaterDuplicateGroup[] => {
        const shown = [...sets].sort(order).slice(0, DUPLICATE_GROUPS_SHOWN);
        const rows = new Map(rowsByIds(shown.flat().map((item) => item.id)).map((row) => [row.id, row]));
        return shown.flatMap((set) => {
          const members = set.map((item) => rows.get(item.id)).filter((row): row is Row => row !== undefined);
          if (members.length < 2) return [];
          let spread: number | null = null;
          for (const a of members) {
            for (const b of members) {
              const meters = a.id < b.id ? metersBetween(matchable(toDto(a)), matchable(toDto(b))) : null;
              if (meters !== null) spread = Math.max(spread ?? 0, meters);
            }
          }
          return [
            {
              key: members
                .map((row) => row.id)
                .sort()
                .join("+"),
              strength,
              entries: members.map((row) => sideOf(row, lists)),
              keepId: keepOf(members, lists).id,
              spreadMeters: spread === null ? null : Math.round(spread),
            },
          ];
        });
      };
      return {
        same: build(groups, "same"),
        sameTotal: groups.length,
        possible: build(
          pairs.map(([a, b]) => [a, b]),
          "possible",
        ),
        possibleTotal: pairs.length,
      };
    },

    merge({ keepId, mergeIds }) {
      const ids = [...new Set(mergeIds)].filter((id) => id !== keepId);
      if (ids.length === 0) throw badRequest("Choose at least two entries to make into one.");
      if (ids.length >= MAX_MERGE) throw badRequest(`No more than ${MAX_MERGE} entries are merged at once.`);
      const kept = rowOf(keepId);
      const others = ids.map((id) => rowOf(id));
      const base = matchable(toDto(kept));
      for (const other of others) {
        const candidate = matchable(toDto(other));
        if (!isSame(base, candidate) && !isPossiblySame(base, candidate)) {
          throw badRequest(
            `${other.callsign} on ${formatMHz(other.outputHz)} MHz and ${kept.callsign} on ${formatMHz(kept.outputHz)} MHz are not on one frequency at one place, so Outpost will not make one entry of them.`,
          );
        }
      }
      const setAside = sqlite.transaction(() => mergeRows(kept, others, Date.now()))();
      changed();
      return { merged: 1, setAside, kept: [keepId] };
    },

    async mergeAll() {
      lock.take("A list of repeaters is being brought in. Wait for it to finish, then try again.");
      try {
        const lists = listDates();
        const groups = groupSame(heldEntries(null));
        const result: RepeaterMergeResult = { merged: 0, setAside: 0, kept: [] };
        const now = Date.now();
        const apply = sqlite.transaction((batch: Held[][]) => {
          for (const set of batch) {
            // Read again here: an earlier group of this run, or a person, may have changed them since they were gathered.
            const rows = rowsByIds(set.map((item) => item.id)).filter((row) => row.removedAt === null);
            if (rows.length < 2) continue;
            const kept = keepOf(rows, lists);
            result.setAside += mergeRows(
              kept,
              rows.filter((row) => row.id !== kept.id),
              now,
            );
            result.merged += 1;
            if (result.kept.length < 200) result.kept.push(kept.id);
          }
        });
        for (let start = 0; start < groups.length; start += 200) {
          apply(groups.slice(start, start + 200));
          await yieldToEventLoop();
        }
        if (result.merged > 0) changed();
        return result;
      } finally {
        lock.release();
      }
    },

    separate(id) {
      rowOf(id);
      const { changes } = sqlite
        .prepare("UPDATE repeaters SET removed_at = NULL, merged_into = NULL, updated_at = ? WHERE merged_into = ?")
        .run(Date.now(), id);
      if (changes > 0) changed();
      return { separated: changes };
    },

    overlay: finder.overlay,

    async preview(upload, options) {
      const list = options.listId ? listRow(options.listId) : null;
      const reading = await read(upload, options, list);
      const bands: RepeaterImportPreview["bands"] = {};
      for (const row of reading.rows) bands[row.band] = (bands[row.band] ?? 0) + 1;
      const warnings = warningsOf(reading);
      if (reading.problem) warnings.unshift(reading.problem);
      return {
        fileName: upload.fileName,
        sizeBytes: upload.sizeBytes,
        format: reading.format,
        formatName: REPEATER_FORMAT_NAMES[reading.format],
        columns: reading.columns,
        mapping: reading.mapping,
        rows: reading.total,
        usable: reading.rows.length,
        skippedCount: reading.skippedCount,
        skipped: reading.skipped,
        sample: reading.rows.slice(0, SAMPLE_ROWS).map(({ key: _key, ...row }) => row),
        withPosition: reading.rows.filter((row) => row.lat !== null).length,
        approximatePositions: reading.rows.filter((row) => (row.positionPrecisionMeters ?? 0) >= APPROXIMATE_POSITION_METERS).length,
        bands,
        warnings,
        ...(() => {
          if (reading.problem) return { update: null, duplicates: { held: 0, heldByHand: 0, withinFile: 0, possible: 0, examples: [] } };
          const { steps, gone } = stepsOf(reading.rows, list ? existingOf(list.id) : []);
          return {
            update: list ? planOf(list, steps, gone) : null,
            duplicates: duplicatesOf(steps, matchesOf(steps, list?.id ?? null), options.dataDate ?? Date.now()),
          };
        })(),
      };
    },

    importFile(upload, options) {
      return bringIn(upload, options, {});
    },

    sources: fetched.sources,
    fetchSource: fetched.fetchSource,
    previewFetched: fetched.previewFetched,
    importFetched: fetched.importFetched,
    discardFetched: fetched.discardFetched,

    updateList(id, patch) {
      const row = listRow(id);
      const name = patch.name === undefined ? row.name : patch.name.trim();
      if (!name) throw badRequest("Give the list a name.");
      sqlite
        .prepare("UPDATE repeater_lists SET name = ?, source = ?, source_url = ?, data_date = ?, updated_at = ? WHERE id = ?")
        .run(
          name,
          patch.source === undefined ? row.source : patch.source.trim(),
          patch.sourceUrl === undefined ? row.sourceUrl : patch.sourceUrl,
          patch.dataDate ?? row.dataDate,
          Date.now(),
          id,
        );
      changed();
      return toListDto(listRow(id));
    },

    removeList(id) {
      const row = listRow(id);
      // The rows go with the list (the foreign key says so), the person's changes to them included.
      sqlite.prepare("DELETE FROM repeater_lists WHERE id = ?").run(id);
      // A repeater this list was shown for, that another list or the person also has, is shown from there again.
      releaseOrphans();
      changed();
      return { removed: row.count };
    },

    restoreRemoved(listId) {
      listRow(listId);
      const { changes } = sqlite
        // Not those set aside as duplicates: they were not removed, and come back by being separated.
        .prepare(
          "UPDATE repeaters SET removed_at = NULL, updated_at = ? WHERE list_id = ? AND removed_at IS NOT NULL AND merged_into IS NULL",
        )
        .run(Date.now(), listId);
      if (changes > 0) changed();
      return { restored: changes };
    },

    exportFile({ format, ...query }) {
      const lists = new Map(listRows().map((row) => [row.id, toListDto(row)]));
      const cap = format === "chirp" ? MAX_CHIRP_ROWS : 100_000;
      const { repeaters } = select({ ...query, limit: Math.min(query.limit ?? cap, cap), offset: 0 }, cap);
      if (repeaters.length === 0) throw new AppError("not_found", "No repeaters match, so there is nothing to export.");
      const day = new Date().toISOString().slice(0, 10);
      return format === "chirp"
        ? { filename: `repeaters-chirp-${day}.csv`, body: toChirpCsv(repeaters, { lists }), count: repeaters.length }
        : { filename: `repeaters-outpost-${day}.csv`, body: toOutpostCsv(repeaters, { lists }), count: repeaters.length };
    },

    search: finder.search,

    count() {
      const one = (sql: string) => (sqlite.prepare(sql).get() as { n: number }).n;
      return {
        repeaters: one("SELECT count(*) AS n FROM repeaters WHERE removed_at IS NULL"),
        lists: one("SELECT count(*) AS n FROM repeater_lists"),
      };
    },

    async eraseAll() {
      // A file being brought in is let finish first, so that it does not write into a list that has gone.
      for (let waited = 0; lock.held && waited < 600; waited += 1) await new Promise((resolve) => setTimeout(resolve, 100));
      const erased = service.count();
      sqlite.transaction(() => {
        // Marks of removal go too: they are rows of the same table.
        sqlite.prepare("DELETE FROM repeaters").run();
        sqlite.prepare("DELETE FROM repeater_lists").run();
      })();
      changed();
      return erased;
    },
  };

  return service;
}
