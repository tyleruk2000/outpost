/**
 * better-sqlite3 ships no types of its own: they come from @types/better-sqlite3, whose
 * newest release (9.6.0) describes a much older library than the one installed
 * (docs/development/dependencies.md). A method the types still declare but the library
 * has dropped would pass `pnpm typecheck` and fail when called, so this asks the
 * installed library for every member the types declare.
 */
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";

const db = new Database(":memory:");
afterAll(() => {
  db.close();
});

describe("the installed better-sqlite3 against the types it is checked with", () => {
  it("has every method and property the types give a database", () => {
    const methods: (keyof Database.Database)[] = [
      "prepare",
      "transaction",
      "exec",
      "pragma",
      "function",
      "aggregate",
      "loadExtension",
      "close",
      "defaultSafeIntegers",
      "backup",
      "table",
      "unsafeMode",
      "serialize",
    ];
    for (const name of methods) expect(typeof db[name], name).toBe("function");
    const properties: (keyof Database.Database)[] = ["memory", "readonly", "name", "open", "inTransaction"];
    for (const name of properties) expect(name in db, name).toBe(true);
    expect(typeof Database.SqliteError).toBe("function");
  });

  it("has every method and property the types give a statement", () => {
    const statement = db.prepare("SELECT 1 AS one");
    const methods: (keyof Database.Statement)[] = [
      "run",
      "get",
      "all",
      "iterate",
      "pluck",
      "expand",
      "raw",
      "bind",
      "columns",
      "safeIntegers",
    ];
    for (const name of methods) expect(typeof statement[name], name).toBe("function");
    const properties: (keyof Database.Statement)[] = ["database", "source", "reader", "readonly", "busy"];
    for (const name of properties) expect(name in statement, name).toBe(true);
    expect(statement.get()).toEqual({ one: 1 });
  });

  it("still takes the options the types give for opening a database", () => {
    const seen: unknown[] = [];
    const other = new Database(":memory:", {
      readonly: false,
      fileMustExist: false,
      timeout: 1000,
      verbose: (message) => seen.push(message),
    });
    other.exec("SELECT 1");
    other.close();
    expect(seen).toEqual(["SELECT 1"]);
  });
});
