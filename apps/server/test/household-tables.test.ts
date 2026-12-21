/**
 * Every table that holds a household's rows, against the household lists.
 *
 * Removing a household deletes its rows from the tables the modules registered as kept
 * for a household (`household.rows` and `household.singletons` of `ctx.personal.register`,
 * core/personal.ts; gathered by `householdKeeping` in modules/households/service.ts), and
 * the screen says first what goes with it (`holds`). A table with a `household_id` column
 * that no module registered keeps its rows when its household is removed: rows of a
 * household that no longer exists, counted nowhere. So a table with that column, read
 * here from schema.ts, must be registered or in EXCEPTIONS below with the reason; and
 * then a household with a row in every one of them is removed for real, and nothing of
 * it may be left.
 */
import { getTableName, is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema.ts";
import { householdKeeping } from "../src/modules/households/service.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

/**
 * Tables with a `household_id` column that no module registers as a household's rows, on purpose:
 * why, and what removing the household does with their rows instead.
 */
const EXCEPTIONS: Record<string, string> = {
  medical_sheets:
    "A sheet goes with its person, not the household. remove() deletes the household's sheets for nobody in particular and unlinks the rest (household_id set to null).",
  household_people: "Who is in the household: remove() deletes these rows itself, and nobody leaves the People list.",
  household_positions: "Where a portable household has been: remove() deletes these rows itself, and holds() counts them as positions.",
};

const configs = new Map(
  (Object.values(schema) as unknown[])
    .filter((value): value is SQLiteTable => is(value, SQLiteTable))
    .map((table) => [getTableName(table), getTableConfig(table)] as const),
);
const withHouseholdId = [...configs]
  .filter(([, config]) => config.columns.some((column) => column.name === "household_id"))
  .map(([name]) => name)
  .sort();

let app: TestApp;
/** The tables registered as holding a household's rows, and the one-row tables keyed by its id. */
let HOUSEHOLD_ROW_TABLES: string[];
let HOUSEHOLD_SINGLETON_TABLES: readonly string[];

beforeAll(async () => {
  app = await createTestApp({}, undefined, { voacapData: false });
  const keeping = householdKeeping(app.ctx);
  HOUSEHOLD_ROW_TABLES = keeping.rows.map((row) => row.table);
  HOUSEHOLD_SINGLETON_TABLES = keeping.singletons;
});
afterAll(async () => {
  await app?.close();
});

describe("tables with a household_id column", () => {
  it("are found in the schema at all (or this test checks nothing)", () => {
    expect(HOUSEHOLD_ROW_TABLES.length).toBeGreaterThan(0);
    expect(HOUSEHOLD_SINGLETON_TABLES.length).toBeGreaterThan(0);
    expect(withHouseholdId.length).toBeGreaterThanOrEqual(HOUSEHOLD_ROW_TABLES.length);
    expect(withHouseholdId).toContain("supply_items");
  });

  it("are each registered as a household's rows, or excepted here with a reason", () => {
    const listed = new Set<string>(HOUSEHOLD_ROW_TABLES);
    const undecided = withHouseholdId.filter((name) => !listed.has(name) && !Object.hasOwn(EXCEPTIONS, name));
    expect(
      undecided,
      "These tables have a household_id column and are neither registered by their module (household.rows of ctx.personal.register, see docs/development/households.md) nor in EXCEPTIONS: removing a household would leave their rows behind. Register each, or add it to EXCEPTIONS with what removing does instead.",
    ).toEqual([]);
  });

  it("have no line left over: every table listed or excepted exists and has the column, and none is both", () => {
    for (const name of HOUSEHOLD_ROW_TABLES) expect(withHouseholdId, `registered as a household's rows: ${name}`).toContain(name);
    for (const [name, reason] of Object.entries(EXCEPTIONS)) {
      expect(withHouseholdId, `EXCEPTIONS: ${name}`).toContain(name);
      expect(HOUSEHOLD_ROW_TABLES, `${name} is registered and excepted`).not.toContain(name);
      expect(reason.length, name).toBeGreaterThan(20);
    }
    expect(new Set(HOUSEHOLD_ROW_TABLES).size).toBe(HOUSEHOLD_ROW_TABLES.length);
  });

  it("the one-row tables are keyed by the household's id and carry no household_id of their own", () => {
    for (const name of HOUSEHOLD_SINGLETON_TABLES) {
      const config = configs.get(name);
      expect(config, name).toBeDefined();
      const id = config!.columns.find((column) => column.name === "id");
      expect(id?.primary, `${name}.id is the primary key`).toBe(true);
      expect(withHouseholdId, `${name} is in one list only`).not.toContain(name);
    }
    expect(new Set(HOUSEHOLD_SINGLETON_TABLES).size).toBe(HOUSEHOLD_SINGLETON_TABLES.length);
  });
});

describe("removing a household that has a row in every one of its tables", () => {
  let id: string;
  let personId: string;

  beforeAll(async () => {
    const made = await app.api("POST", "/api/households", { name: "Caravan" });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    id = made.body.household.id;
    const person = await app.api("POST", "/api/people", { kind: "person", name: "Cat", band: "19-64", sex: "female", householdIds: [id] });
    expect(person.status, JSON.stringify(person.body)).toBe(200);
    personId = person.body.person.id;
  });

  const count = (sql: string, ...params: unknown[]) =>
    app.ctx.sqlite
      .prepare(sql)
      .pluck()
      .get(...params) as number;

  /** One row of the household's in a table, whatever its other columns are: each filled by its type. */
  function fill(table: string, key: "household_id" | "id", extra: Record<string, unknown> = {}): void {
    const columns = app.ctx.sqlite.pragma(`table_info("${table}")`) as Array<{
      name: string;
      type: string;
      notnull: number;
      dflt_value: unknown;
      pk: number;
    }>;
    const values: Record<string, unknown> = {};
    for (const column of columns) {
      if (column.name === key) values[column.name] = id;
      else if (Object.hasOwn(extra, column.name)) values[column.name] = extra[column.name];
      else if (column.pk > 0 && column.type.toLowerCase() === "integer") continue;
      else if (column.pk > 0) values[column.name] = `guard-${table}`;
      else if (column.notnull === 1 && column.dflt_value === null) values[column.name] = column.type.toLowerCase() === "text" ? "{}" : 1;
    }
    const names = Object.keys(values);
    app.ctx.sqlite
      .prepare(`INSERT INTO "${table}" (${names.map((name) => `"${name}"`).join(", ")}) VALUES (${names.map(() => "?").join(", ")})`)
      .run(...Object.values(values));
  }

  it("counts a row of each listed table in what goes with it", () => {
    const { households } = app.ctx.services;
    for (const table of HOUSEHOLD_ROW_TABLES) {
      const before = JSON.stringify(households.holds(id));
      fill(table, "household_id");
      expect(count(`SELECT count(*) FROM "${table}" WHERE household_id = ?`, id), table).toBe(1);
      expect(JSON.stringify(households.holds(id)), `holds() does not count ${table}`).not.toBe(before);
    }
    const before = households.holds(id).papers;
    for (const table of HOUSEHOLD_SINGLETON_TABLES) fill(table, "id");
    expect(households.holds(id).papers).toBe(before + HOUSEHOLD_SINGLETON_TABLES.length);
  });

  it("leaves no row of it in any table with a household_id, nor in the one-row tables", () => {
    // The excepted tables: a sheet for nobody in particular, one for its person, and a position.
    fill("medical_sheets", "household_id", { member_id: null });
    fill("medical_sheets", "household_id", { id: "guard-sheet-of-person", member_id: personId });
    fill("household_positions", "household_id");
    expect(count("SELECT count(*) FROM household_people WHERE household_id = ?", id)).toBe(1);
    for (const table of withHouseholdId)
      expect(count(`SELECT count(*) FROM "${table}" WHERE household_id = ?`, id), `${table} was filled`).toBeGreaterThan(0);

    app.ctx.services.households.remove(id, { confirm: true });

    for (const table of withHouseholdId) expect(count(`SELECT count(*) FROM "${table}" WHERE household_id = ?`, id), table).toBe(0);
    for (const table of HOUSEHOLD_SINGLETON_TABLES) expect(count(`SELECT count(*) FROM "${table}" WHERE id = ?`, id), table).toBe(0);
    expect(count("SELECT count(*) FROM households WHERE id = ?", id)).toBe(0);
    // A person's sheet stays with the person, and the person stays in the People list.
    expect(count("SELECT count(*) FROM medical_sheets WHERE id = 'guard-sheet-of-person' AND household_id IS NULL")).toBe(1);
    expect(count("SELECT count(*) FROM medical_sheets WHERE id = ?", "guard-medical_sheets")).toBe(0);
  });
});
