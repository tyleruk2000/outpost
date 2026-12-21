/**
 * The same repeater twice: telling that two entries are one repeater, saying so in a
 * preview, and making one entry of several without throwing any away.
 *
 * `duplicates.ts` holds the rules for what counts as the same; this asks the database.
 */
import type { RepeaterBand, RepeaterDuplicatePair, RepeaterDuplicateSide, RepeaterImportDuplicates } from "@outpost/shared";
import { bandOfHz } from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { byHandOf, createMatchIndex, type Foldable, fold, type Matchable, metersBetween } from "./duplicates.ts";
import type { RepeaterFinder, Row } from "./finding.ts";
import { fieldsOf, type ReadRow, sameFields } from "./formats.ts";
import { parseSource, type Step } from "./reading.ts";
import type { RepeaterWriter } from "./writing.ts";

/** Pairs shown side by side in a preview. */
const DUPLICATE_EXAMPLES = 12;

/** An entry that is held and shown, as much of it as telling duplicates apart needs. */
export interface Held extends Matchable {
  id: string;
  listId: string | null;
  editedAt: number | null;
  updatedAt: number;
}

/** What is to be done with one new row of a file because of what it matches. */
export interface Match {
  /** The earlier row of the same file that it repeats: the id that row has or will have. */
  earlier?: { id: string; row: ReadRow | null };
  /** Entries held elsewhere that are the same repeater, the one to prefer first. */
  held: Held[];
  /** An entry held elsewhere that may be the same under another callsign. */
  possible?: Held;
}

export function createRepeaterSame(sqlite: AppContext["sqlite"], finder: RepeaterFinder, writer: RepeaterWriter) {
  const { rowsByIds } = finder;
  const { fieldsOfRow, overwrite, values, repoint, setAsideRow } = writer;

  /** Every entry that is shown, but for those of one list: a list is never compared with itself here. */
  function heldEntries(exceptListId: string | null): Held[] {
    const rows = sqlite
      .prepare(
        `SELECT id, list_id, callsign, output_hz, lat, lon, position_precision_m, edited_at, updated_at
         FROM repeaters WHERE removed_at IS NULL AND (? IS NULL OR list_id IS NULL OR list_id != ?)`,
      )
      .raw()
      .all(exceptListId, exceptListId) as Array<
      [string, string | null, string, number, number | null, number | null, number | null, number | null, number]
    >;
    return rows.map(([id, listId, callsign, outputHz, lat, lon, positionPrecisionMeters, editedAt, updatedAt]) => ({
      id,
      listId,
      callsign,
      outputHz,
      lat,
      lon,
      positionPrecisionMeters,
      editedAt,
      updatedAt,
    }));
  }

  const listDates = () =>
    new Map(
      (
        sqlite.prepare("SELECT id, name, source, data_date AS dataDate FROM repeater_lists").all() as Array<{
          id: string;
          name: string;
          source: string;
          dataDate: number;
        }>
      ).map((row) => [row.id, row]),
    );

  /** An entry that is held, as one side of a pair. */
  function sideOf(row: Row, lists: ReturnType<typeof listDates>): RepeaterDuplicateSide {
    const list = row.listId ? lists.get(row.listId) : undefined;
    return {
      ...fieldsOfRow(row),
      id: row.id,
      band: row.band as RepeaterBand,
      line: null,
      listName: list?.name ?? null,
      dataDate: list?.dataDate ?? null,
      byHand: !row.listId || row.editedAt !== null,
    };
  }

  const sideOfRow = (row: ReadRow, dataDate: number): RepeaterDuplicateSide => ({
    ...fieldsOf(row),
    id: null,
    band: row.band,
    line: row.line,
    listName: null,
    dataDate,
    byHand: false,
  });

  /** What a held entry brings to a merge: its fields, and which of them the person typed. */
  function foldable(row: Row): Foldable {
    const fields = fieldsOfRow(row);
    const listed = row.listId ? parseSource(row.sourceRow) : null;
    // An entry of a list whose first reading has been lost is treated as the person's own, so that nothing of it can be overwritten.
    return {
      fields,
      byHand: byHandOf(fields, row.listId ? (listed ?? null) : null, row.listId ? row.editedAt !== null || listed === null : true),
    };
  }

  /**
   * Looks at each row that would be added and says what it matches: an earlier row of
   * the file, entries held in other lists or made by hand, or (failing both) an entry
   * that may be the same under another spelling.
   */
  function matchesOf(steps: Step[], exceptListId: string | null): Map<string, Match> {
    const held = heldEntries(exceptListId);
    const index = createMatchIndex(held);
    const lists = listDates();
    const dateOf = (item: Held) => (item.listId ? (lists.get(item.listId)?.dataDate ?? 0) : Number.POSITIVE_INFINITY);
    // The person's own first, then the newest data.
    const preferred = (a: Held, b: Held) =>
      Number(b.listId === null || b.editedAt !== null) - Number(a.listId === null || a.editedAt !== null) || dateOf(b) - dateOf(a);
    /**
     * Rows of the file a new row may repeat, each with the id of its entry. First every row
     * that is an entry of the list already and is shown, changed in this copy or not:
     * `heldEntries` leaves the list being brought up to date out, so this is the only place
     * they are seen, and they are there wherever in the file the new row comes. Then the
     * new rows read so far.
     */
    const inFile = createMatchIndex<Matchable & { id: string; row: ReadRow | null }>();
    for (const step of steps) {
      if (step.kind === "add" || step.kind === "removed") continue;
      inFile.add({ ...matchable(step.row), id: step.kind === "edited-differs" ? step.existing.id : step.id, row: step.row });
    }
    const matches = new Map<string, Match>();
    for (const step of steps) {
      if (step.kind !== "add") continue;
      const earlier = inFile.same(step.row)[0];
      const same = index.same(step.row).sort(preferred);
      const possible = !earlier && same.length === 0 ? index.possible(step.row)[0] : undefined;
      if (earlier || same.length > 0 || possible) {
        matches.set(step.id, { earlier: earlier ? { id: earlier.id, row: earlier.row } : undefined, held: same, possible });
      }
      inFile.add({ ...matchable(step.row), id: step.id, row: step.row });
    }
    return matches;
  }

  const matchable = (row: Matchable): Matchable => ({
    callsign: row.callsign,
    outputHz: row.outputHz,
    lat: row.lat,
    lon: row.lon,
    positionPrecisionMeters: row.positionPrecisionMeters,
  });

  function duplicatesOf(steps: Step[], matches: Map<string, Match>, dataDate: number): RepeaterImportDuplicates {
    const summary: RepeaterImportDuplicates = { held: 0, heldByHand: 0, withinFile: 0, possible: 0, examples: [] };
    const lists = listDates();
    /** A few of each kind, so that one kind does not crowd out the others. */
    const shown = { held: 0, file: 0, possible: 0 };
    const each = Math.floor(DUPLICATE_EXAMPLES / 3);
    const wanted: Array<{
      pair: Omit<RepeaterDuplicatePair, "existing">;
      existingId?: string;
      existingRow?: ReadRow;
      kind: keyof typeof shown;
    }> = [];
    for (const step of steps) {
      if (step.kind !== "add") continue;
      const match = matches.get(step.id);
      if (!match) continue;
      const incoming = sideOfRow(step.row, dataDate);
      if (match.earlier) {
        summary.withinFile += 1;
        if (shown.file < each && match.earlier.row) {
          shown.file += 1;
          wanted.push({
            kind: "file",
            existingRow: match.earlier.row,
            pair: { strength: "same", against: "file", incoming, distanceMeters: metersBetween(step.row, match.earlier.row) },
          });
        }
      }
      if (match.held.length > 0) {
        summary.held += 1;
        if (match.held.some((item) => item.listId === null || item.editedAt !== null)) summary.heldByHand += 1;
        if (shown.held < each) {
          shown.held += 1;
          wanted.push({
            kind: "held",
            existingId: match.held[0]!.id,
            pair: { strength: "same", against: "held", incoming, distanceMeters: metersBetween(step.row, match.held[0]!) },
          });
        }
      }
      if (match.possible) {
        summary.possible += 1;
        if (shown.possible < each) {
          shown.possible += 1;
          wanted.push({
            kind: "possible",
            existingId: match.possible.id,
            pair: { strength: "possible", against: "held", incoming, distanceMeters: metersBetween(step.row, match.possible) },
          });
        }
      }
    }
    const rows = new Map(rowsByIds(wanted.flatMap((item) => (item.existingId ? [item.existingId] : []))).map((row) => [row.id, row]));
    for (const item of wanted) {
      const existing = item.existingRow
        ? { ...sideOfRow(item.existingRow, dataDate) }
        : item.existingId && rows.has(item.existingId)
          ? sideOf(rows.get(item.existingId)!, lists)
          : null;
      if (existing) summary.examples.push({ ...item.pair, existing });
    }
    return summary;
  }

  /** The entry of a group that is kept unless the person says otherwise: of a list before by hand, the newest data first. */
  function keepOf(rows: Row[], lists: ReturnType<typeof listDates>): Row {
    const dateOf = (row: Row) => (row.listId ? (lists.get(row.listId)?.dataDate ?? 0) : -1);
    return [...rows].sort((a, b) => dateOf(b) - dateOf(a) || b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1))[0]!;
  }

  /** Makes one entry of several, inside a transaction the caller opens. Returns how many were set aside. */
  function mergeRows(kept: Row, others: Row[], now: number): number {
    const before = fieldsOfRow(kept);
    const after = fold(foldable(kept), others.map(foldable));
    if (!sameFields(before, after)) {
      overwrite.run({
        id: kept.id,
        ...values(after, bandOfHz(after.outputHz)),
        sourceRow: kept.sourceRow,
        // An entry of a list that now holds something its list does not say is the person's, as if they had typed it.
        editedAt: kept.listId ? (kept.editedAt ?? now) : null,
        now,
      });
    }
    for (const other of others) {
      repoint.run({ into: kept.id, from: other.id });
      setAsideRow.run({ id: other.id, into: kept.id, now });
    }
    return others.length;
  }

  return { heldEntries, listDates, sideOf, foldable, matchesOf, matchable, duplicatesOf, keepOf, mergeRows };
}
