/**
 * One row in every table of schema.ts, for the tests that then do something to all of
 * them (test/table-coverage.test.ts, test/personal-registry.test.ts).
 */
import type Database from "better-sqlite3";
import { getTableName, is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import * as schema from "../../src/db/schema.ts";
import type { TestApp } from "../helpers.ts";

/** A word put in every text column, to look for in the full-text indexes' own storage. */
export const WORD = "zqvlantern";
export const PLACES_PACK = "places-pack";

export const configs = new Map(
  (Object.values(schema) as unknown[])
    .filter((value): value is SQLiteTable => is(value, SQLiteTable))
    .map((table) => [getTableName(table), getTableConfig(table)]),
);

/** The value a column gets: the same for a column and every column that refers to it. */
export function valueFor(app: TestApp, table: string, columnName: string): unknown {
  if (table === "storage_locations" && columnName === "id") return app.ctx.services.storage.getDefault().id;
  // Place names belong to a place-names pack (added by fillEveryTable), reference records to a reference pack.
  if (table === "places" && columnName === "collection_id") return PLACES_PACK;
  if (table !== "collections" && columnName === "collection_id") return valueFor(app, "collections", "id");
  if (table === "collections" && columnName === "kind") return "dataset";
  // Kept for a weather place: tidied away at start when there is none.
  if (table === "weather_cache" && columnName === "place_id") return valueFor(app, "weather_places", "id");
  if (table === "collections" && columnName === "meta") return JSON.stringify({ reference: { provider: "import" } });
  // A receiver is connected to as soon as a server starts with it: one on this computer, where nothing listens on its
  // port, so that no test reaches out for a made-up name (test/outbound-guard.ts).
  if (table === "heard_receivers" && columnName === "host") return "127.0.0.1";
  const column = configs.get(table)!.columns.find((candidate) => candidate.name === columnName)!;
  const enumValues = (column as { enumValues?: string[] }).enumValues;
  if (enumValues && enumValues.length > 0) return enumValues[0];
  switch (column.getSQLType()) {
    case "text":
      return column.columnType === "SQLiteTextJson" ? "{}" : `${WORD} ${table} ${columnName}`;
    case "real":
      return 1.5;
    case "blob":
      return Buffer.from(WORD);
    default:
      return 1;
  }
}

/** One row in every table of schema.ts, the tables it refers to first. Columns that may be empty are left empty. */
export function fillEveryTable(app: TestApp): void {
  const db: Database.Database = app.ctx.sqlite;
  const done = new Set<string>();
  const visit = (name: string) => {
    if (done.has(name)) return;
    done.add(name);
    const config = configs.get(name)!;
    const refs = new Map<string, unknown>();
    for (const fk of config.foreignKeys) {
      const reference = fk.reference();
      const target = getTableName(reference.foreignTable);
      if (target !== name) visit(target);
      for (const [i, column] of reference.columns.entries())
        refs.set(column.name, valueFor(app, target, reference.foreignColumns[i]!.name));
    }
    const columns = config.columns.filter((column) => column.notNull && !column.hasDefault).map((column) => column.name);
    const values = columns.map((column) => (refs.has(column) ? refs.get(column) : valueFor(app, name, column)));
    db.prepare(
      `INSERT OR IGNORE INTO "${name}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    ).run(...values);
  };
  for (const name of configs.keys()) visit(name);
  const columns = configs.get("collections")!.columns.map((column) => `"${column.name}"`);
  db.prepare(
    `INSERT INTO collections (${columns.join(", ")}) SELECT ${columns.map((column) => (column === '"id"' ? "?" : column === '"kind"' ? "'places'" : column)).join(", ")} FROM collections`,
  ).run(PLACES_PACK);
}
