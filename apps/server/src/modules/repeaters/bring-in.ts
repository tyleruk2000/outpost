/**
 * Bringing a file of repeaters in: a new list, or a newer copy of one held, written a thousand rows at a time and put
 * back whole if it cannot be finished. What the person changed or removed outlasts it unless they chose otherwise.
 */
import { bandOfHz, type RepeaterImportResult, type RepeaterListFetch } from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { badRequest } from "../../core/errors.ts";
import { yieldToEventLoop } from "../../core/event-loop.ts";
import { newId } from "../../core/ids.ts";
import { fold } from "./duplicates.ts";
import type { RepeaterFinder, Row } from "./finding.ts";
import { fieldsOf, sameFields } from "./formats.ts";
import type { createRepeaterLists } from "./lists.ts";
import type { ImportLock } from "./lock.ts";
import { type Existing, read, type Step, stepsOf } from "./reading.ts";
import type { createRepeaterSame, Match } from "./same.ts";
import type { ImportOptions, RepeaterUpload } from "./service.ts";
import type { RepeaterWriter } from "./writing.ts";

/** Rows written per transaction during an import, with a pause between so that requests are answered. */
const WRITE_BATCH = 1000;

/** What only the service may say of an import: that Outpost fetched the file, and where from. */
export interface Provenance {
  fetched?: RepeaterListFetch;
}

export interface BringInNeeds {
  lock: ImportLock;
  lists: ReturnType<typeof createRepeaterLists>;
  finder: RepeaterFinder;
  writer: RepeaterWriter;
  same: ReturnType<typeof createRepeaterSame>;
  /** The entries a list holds now, as the steps of an update read them. */
  existingOf(listId: string): Existing[];
  changed(): void;
}

export function createBringIn(
  sqlite: AppContext["sqlite"],
  needs: BringInNeeds,
): (upload: RepeaterUpload, options: ImportOptions, provenance: Provenance) => Promise<RepeaterImportResult> {
  const { lock, existingOf, changed } = needs;
  const { toListDto, setAside, listRow } = needs.lists;
  const { rowsByIds } = needs.finder;
  const { insert, setAsideRow, repoint, releaseOrphans, overwrite, setSourceRow, values } = needs.writer;
  const { listDates, foldable, matchesOf } = needs.same;

  async function bringIn(upload: RepeaterUpload, options: ImportOptions, provenance: Provenance): Promise<RepeaterImportResult> {
    lock.take("Another list of repeaters is being brought in. Wait for it to finish, then try again.");
    try {
      const existingList = options.listId ? listRow(options.listId) : null;
      const reading = await read(upload, options, existingList);
      if (reading.problem) throw badRequest(reading.problem);
      if (reading.rows.length === 0) {
        throw badRequest("None of the rows in that file could be kept as a repeater, so nothing was imported. The preview says why.");
      }
      const now = Date.now();
      const result = {
        added: 0,
        updated: 0,
        unchanged: 0,
        removed: 0,
        keptEdits: 0,
        replacedEdits: 0,
        duplicatesSetAside: 0,
        heldSetAside: 0,
        carriedEdits: 0,
      };
      const listId = existingList?.id ?? newId();
      const mappingText = JSON.stringify(reading.mapping);
      const dataDate = options.dataDate ?? now;
      const fetchedText = provenance.fetched ? JSON.stringify(provenance.fetched) : null;

      // An update is written a thousand rows at a time, so that a long list does not hold
      // up everything else the server is doing. If it cannot be finished, a list half
      // old and half new under the new date would be worse than either. So the list as
      // it is now is set aside first, in a table that lasts only as long as this
      // connection, and put back whole if anything below fails.
      const before = existingList ? setAside(listId) : null;

      if (existingList) {
        sqlite
          .prepare(
            `UPDATE repeater_lists SET name = ?, source = ?, source_url = ?, format = ?, mapping = ?, file_name = ?, data_date = ?,
               fetched = coalesce(?, fetched), updated_at = ?
             WHERE id = ?`,
          )
          .run(
            options.name?.trim() || existingList.name,
            options.source === undefined ? existingList.source : options.source.trim(),
            options.sourceUrl === undefined ? existingList.sourceUrl : options.sourceUrl,
            reading.format,
            mappingText,
            upload.fileName,
            dataDate,
            // A list brought up to date from a file keeps the record of the last time Outpost fetched it.
            fetchedText,
            now,
            listId,
          );
      } else {
        sqlite
          .prepare(
            `INSERT INTO repeater_lists (id, name, source, source_url, format, mapping, file_name, data_date, fetched, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            listId,
            options.name?.trim() || upload.fileName?.replace(/\.[a-z0-9]{1,5}$/i, "") || "Imported repeaters",
            options.source?.trim() ?? "",
            options.sourceUrl ?? null,
            reading.format,
            mappingText,
            upload.fileName,
            dataDate,
            fetchedText,
            now,
            now,
          );
      }

      try {
        const { steps, gone } = stepsOf(reading.rows, existingList ? existingOf(listId) : []);

        // What each new row is the same repeater as, and so how it goes in. Worked out before anything is written.
        const choice = options.duplicates ?? "keep-both";
        const matches = choice === "keep-both" ? new Map<string, Match>() : matchesOf(steps, existingList?.id ?? null);
        const lists = listDates();
        /** For a new row that is set aside: the entry shown in its place. */
        const into = new Map<string, string>();
        /** For a new row that takes the place of entries held elsewhere: those entries, to be set aside at the end. */
        const displaces = new Map<string, Row[]>();
        for (const step of steps) {
          if (step.kind !== "add") continue;
          const match = matches.get(step.id);
          if (!match) continue;
          if (match.earlier) {
            // The earlier row may itself have been set aside for something held: this one goes the same way.
            into.set(step.id, into.get(match.earlier.id) ?? match.earlier.id);
            continue;
          }
          if (match.held.length === 0) continue;
          const held = rowsByIds(match.held.map((item) => item.id)).filter((row) => row.removedAt === null);
          if (held.length === 0) continue;
          if (choice === "skip") {
            into.set(step.id, held[0]!.id);
            continue;
          }
          // The newer data is shown. A held entry of a list with later data than this file stays, and this row is set aside for it.
          const newer = held
            .filter((row) => row.listId && (lists.get(row.listId)?.dataDate ?? 0) > dataDate)
            .sort((a, b) => (lists.get(b.listId!)?.dataDate ?? 0) - (lists.get(a.listId!)?.dataDate ?? 0))[0];
          if (newer) into.set(step.id, newer.id);
          else displaces.set(step.id, held);
        }

        const apply = sqlite.transaction((batch: Step[]) => {
          for (const step of batch) {
            if (step.kind === "same") result.unchanged += 1;
            else if (step.kind === "edited-same") result.keptEdits += 1;
            else if (step.kind === "add") {
              const target = into.get(step.id);
              const held = displaces.get(step.id);
              // Only what the person typed is carried over: a new row is not filled in from another list's.
              const mine = held?.map(foldable).filter((item) => item.byHand.size > 0) ?? [];
              const fields =
                mine.length > 0 ? fold({ fields: fieldsOf(step.row), byHand: new Set() }, mine, { fillGaps: false }) : step.row;
              const carried = mine.length > 0 && !sameFields(fieldsOf(step.row), fields);
              insert.run({
                id: step.id,
                listId,
                sourceKey: step.row.key,
                ...values(fields, carried ? bandOfHz(fields.outputHz) : step.row.band),
                sourceRow: JSON.stringify(fieldsOf(step.row)),
                editedAt: carried ? now : null,
                removedAt: target ? now : null,
                mergedInto: target ?? null,
                now,
              });
              if (target) result.duplicatesSetAside += 1;
              else result.added += 1;
              if (carried) result.carriedEdits += 1;
            } else if (step.kind === "change") {
              overwrite.run({
                id: step.id,
                ...values(step.row, step.row.band),
                sourceRow: JSON.stringify(fieldsOf(step.row)),
                editedAt: null,
                now,
              });
              result.updated += 1;
            } else if (step.kind === "removed") {
              // Still removed or set aside; what the list says now is remembered in case it is brought back.
              overwrite.run({
                id: step.id,
                ...values(step.row, step.row.band),
                sourceRow: JSON.stringify(fieldsOf(step.row)),
                editedAt: null,
                now,
              });
            } else if (options.edited === "replace") {
              overwrite.run({
                id: step.existing.id,
                ...values(step.row, step.row.band),
                sourceRow: JSON.stringify(fieldsOf(step.row)),
                editedAt: null,
                now,
              });
              result.replacedEdits += 1;
            } else {
              // The person's version stays; what the list now says is kept beside it.
              setSourceRow.run(JSON.stringify(fieldsOf(step.row)), step.existing.id);
              result.keptEdits += 1;
            }
          }
        });
        for (let start = 0; start < steps.length; start += WRITE_BATCH) {
          apply(steps.slice(start, start + WRITE_BATCH));
          await yieldToEventLoop();
        }

        // No longer in the file: marks of removal have nothing left to guard, entries the person
        // changed are theirs and stay, and the rest go unless the person asked to keep them.
        const drop = gone.filter((item) => item.removedAt !== null || (item.editedAt === null && options.gone !== "keep"));
        result.removed = drop.filter((item) => item.removedAt === null).length;
        result.keptEdits += gone.filter((item) => item.removedAt === null && item.editedAt !== null).length;
        const remove = sqlite.prepare("DELETE FROM repeaters WHERE id = ?");
        const removeBatch = sqlite.transaction((ids: string[]) => {
          for (const id of ids) remove.run(id);
        });
        for (let start = 0; start < drop.length; start += WRITE_BATCH) {
          removeBatch(drop.slice(start, start + WRITE_BATCH).map((item) => item.id));
          await yieldToEventLoop();
        }

        // Last, and in one step, the only writes to entries of other lists: those this list's newer rows are
        // shown in place of are set aside. Everything above touched this list alone, which is what is put back
        // on failure; done here, a failure before this point leaves the other lists exactly as they were.
        if (displaces.size > 0) {
          result.heldSetAside = sqlite.transaction(() => {
            let count = 0;
            for (const [id, held] of displaces) {
              for (const row of held) {
                repoint.run({ into: id, from: row.id });
                count += setAsideRow.run({ id: row.id, into: id, now }).changes;
              }
            }
            return count;
          })();
        }
      } catch (error) {
        // A new list that could not be written whole is not left half there, and one
        // that was being brought up to date is put back as it was, its date included.
        if (before) before.putBack();
        else sqlite.prepare("DELETE FROM repeater_lists WHERE id = ?").run(listId);
        throw error;
      } finally {
        before?.discard();
      }
      // An entry that was shown in place of others may have left the list: those others are shown again.
      releaseOrphans();
      changed();
      return { list: toListDto(listRow(listId)), ...result, skipped: reading.skippedCount };
    } finally {
      lock.release();
    }
  }

  return bringIn;
}
