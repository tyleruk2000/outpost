/**
 * Reading a file of repeaters, and what each of its rows is to the list as it stands.
 *
 * Nothing here touches the database: a file is read into rows, the rows are set against
 * the entries a list already has, and the result is what a preview shows and what
 * bringing the file in then does.
 */
import {
  APPROXIMATE_POSITION_METERS,
  isGuessedRepeaterFormat,
  type RepeaterColumnMap,
  type RepeaterFields,
  type RepeaterFormatId,
  type RepeaterImportPreview,
  type RepeaterUpdatePlan,
} from "@outpost/shared";
import { yieldToEventLoop } from "../../core/event-loop.ts";
import { newId } from "../../core/ids.ts";
import { cleanMapping, createRowReader, detectFormat, type ReadRow, readTable, sameFields, storedFields } from "./formats.ts";
import type { ListRow } from "./lists.ts";
import type { ImportOptions, RepeaterUpload } from "./service.ts";

const SKIPPED_SHOWN = 20;

export interface Reading {
  format: RepeaterFormatId;
  columns: string[];
  mapping: RepeaterColumnMap;
  rows: ReadRow[];
  total: number;
  skipped: RepeaterImportPreview["skipped"];
  skippedCount: number;
  problem: string | null;
}

export async function read(upload: RepeaterUpload, options: ImportOptions, list: ListRow | null): Promise<Reading> {
  const table = await readTable(upload.text);
  const detected = detectFormat(table.columns, table.kind);
  let mapping = detected.mapping;
  if (options.mapping !== undefined) mapping = cleanMapping(options.mapping, table.columns);
  else if (list?.mapping && isGuessedRepeaterFormat(detected.format)) {
    // A newer copy of a list whose columns the person matched by hand: read it the same way.
    try {
      const remembered = cleanMapping(JSON.parse(list.mapping), table.columns);
      if (remembered.callsign && remembered.output) mapping = remembered;
    } catch {
      // Not readable: fall back to matching by name.
    }
  }
  const reader = createRowReader(table.columns, mapping, detected.format);
  const reading: Reading = {
    format: detected.format,
    columns: table.columns,
    mapping,
    rows: [],
    total: table.rows.length,
    skipped: [],
    skippedCount: 0,
    problem: reader.problem,
  };
  if (reader.problem) return reading;
  for (const [index, row] of table.rows.entries()) {
    const outcome = reader.read(row);
    if (outcome.ok) reading.rows.push(outcome.row);
    else if ("ignored" in outcome) reading.total -= 1;
    else {
      reading.skippedCount += 1;
      if (reading.skipped.length < SKIPPED_SHOWN) reading.skipped.push({ line: outcome.line, reason: outcome.reason, text: outcome.text });
    }
    if (index % 2000 === 1999) await yieldToEventLoop();
  }
  return reading;
}

export interface Existing {
  id: string;
  sourceKey: string | null;
  sourceRow: string | null;
  editedAt: number | null;
  removedAt: number | null;
  mergedInto: string | null;
  callsign: string;
  outputHz: number;
}

export const parseSource = (text: string | null): RepeaterFields | null => {
  if (!text) return null;
  try {
    return storedFields(JSON.parse(text));
  } catch {
    return null;
  }
};

/** What each row of the file is to the list as it stands. */
export type Step =
  | { kind: "add"; row: ReadRow; id: string }
  | { kind: "change"; row: ReadRow; id: string }
  | { kind: "same"; row: ReadRow; id: string }
  | { kind: "edited-same"; row: ReadRow; id: string }
  | { kind: "edited-differs"; row: ReadRow; existing: Existing }
  | { kind: "removed"; row: ReadRow; id: string; setAside: boolean };

export function stepsOf(rows: ReadRow[], existing: Existing[]): { steps: Step[]; gone: Existing[] } {
  const byKey = new Map(existing.filter((item) => item.sourceKey !== null).map((item) => [item.sourceKey!, item]));
  const met = new Set<string>();
  const steps: Step[] = [];
  for (const row of rows) {
    const current = byKey.get(row.key);
    if (!current) {
      // Named now, so that a later row of the same file can be set aside for this one.
      steps.push({ kind: "add", row, id: newId() });
      continue;
    }
    met.add(current.id);
    const before = parseSource(current.sourceRow);
    const same = before !== null && sameFields(before, row);
    if (current.removedAt !== null) steps.push({ kind: "removed", row, id: current.id, setAside: current.mergedInto !== null });
    else if (current.editedAt !== null) {
      steps.push(same ? { kind: "edited-same", row, id: current.id } : { kind: "edited-differs", row, existing: current });
    } else steps.push(same ? { kind: "same", row, id: current.id } : { kind: "change", row, id: current.id });
  }
  return { steps, gone: existing.filter((item) => !met.has(item.id)) };
}

export function planOf(list: ListRow, steps: Step[], gone: Existing[]): RepeaterUpdatePlan {
  const count = (kind: Step["kind"]) => steps.filter((step) => step.kind === kind).length;
  const setAside = steps.filter((step) => step.kind === "removed" && step.setAside).length;
  const differing = steps.filter((step): step is Extract<Step, { kind: "edited-differs" }> => step.kind === "edited-differs");
  return {
    listId: list.id,
    listName: list.name,
    added: count("add"),
    changed: count("change"),
    unchanged: count("same"),
    gone: gone.filter((item) => item.removedAt === null && item.editedAt === null).length,
    editedSame: count("edited-same"),
    editedDiffering: differing.length,
    editedExamples: differing.slice(0, 5).map((step) => ({ callsign: step.existing.callsign, outputHz: step.existing.outputHz })),
    removedByYou: count("removed") - setAside,
    editedGone: gone.filter((item) => item.removedAt === null && item.editedAt !== null).length,
    setAside,
  };
}

export function warningsOf(reading: Reading): string[] {
  const warnings: string[] = [];
  const rows = reading.rows;
  if (rows.length === 0) return warnings;
  const placed = rows.filter((row) => row.lat !== null).length;
  if (placed === 0) {
    warnings.push(
      reading.format === "chirp"
        ? "CHIRP files hold no positions, so these will be in the list but not on the map, and have no distance. A locator or a position can be added to an entry by hand."
        : "No positions were found, so these will be in the list but not on the map, and have no distance.",
    );
  } else if (placed < rows.length) {
    warnings.push(`${(rows.length - placed).toLocaleString("en-GB")} of these have no position, and will not be on the map.`);
  }
  const rough = rows.filter((row) => (row.positionPrecisionMeters ?? 0) >= APPROXIMATE_POSITION_METERS).length;
  if (rough > 0) {
    warnings.push(
      `${rough.toLocaleString("en-GB")} of the positions are written to the nearest few kilometres or more (a short locator, or one decimal place). Lists do this on purpose for private sites. Outpost marks them as approximate.`,
    );
  }
  if (rows.every((row) => row.inputHz === null)) {
    warnings.push("No input frequencies or shifts were found, so only the frequency to listen on is known for these.");
  }
  if (rows.every((row) => row.modes.length === 0)) warnings.push("No modes were found. These cannot be filtered by mode.");
  return warnings;
}
