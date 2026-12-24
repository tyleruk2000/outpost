import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, describe, expect, it } from "vitest";
import { migrationsDir } from "../src/core/paths.ts";
import { openDatabase } from "../src/db/client.ts";
import { tempDir } from "./temp.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDb(): string {
  const dir = tempDir("outpost-migrate-");
  dirs.push(dir);
  return path.join(dir, "outpost.db");
}

const migrationFiles = () =>
  fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort();

describe("database migrations", () => {
  it("builds the full schema on a new database", () => {
    const { sqlite } = openDatabase(tempDb());
    try {
      const names = (
        sqlite.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'trigger')").all() as Array<{ name: string }>
      ).map((row) => row.name);
      for (const table of [
        "settings",
        "storage_locations",
        "jobs",
        "collections",
        "downloads",
        "documents",
        "tags",
        "notes",
        "note_links",
        "attachments",
        "imports",
        "search_entities",
        "chunks",
        "embeddings",
        "embedding_models",
        "places",
        "markers",
        "tracks",
        "chunks_fts",
        "places_fts",
      ]) {
        expect(names, table).toContain(table);
      }
      for (const trigger of ["chunks_fts_ai", "chunks_fts_ad", "chunks_not_updated", "places_fts_ai", "places_fts_ad"])
        expect(names, trigger).toContain(trigger);
      // Passages are put back under new numbers, never changed in place (0049).
      for (const trigger of ["chunks_fts_au", "chunks_words_au"]) expect(names, trigger).not.toContain(trigger);
      const applied = sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number };
      expect(applied.n).toBe(migrationFiles().length);
      expect(sqlite.pragma("journal_mode", { simple: true })).toBe("wal");
      expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
      expect(sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
    } finally {
      sqlite.close();
    }
  });

  it("finds a tag's documents and pages, and a location's documents, by an index and not by reading the table (0052)", () => {
    const { sqlite } = openDatabase(tempDb());
    try {
      const plan = (sql: string) =>
        (sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("x") as Array<{ detail: string }>).map((row) => row.detail).join("; ");
      // What deleting a tag looks for in each table that names it, and what removing a storage location asks.
      expect(plan("SELECT 1 FROM document_tags WHERE tag_id = ?")).toMatch(
        /^SEARCH document_tags USING COVERING INDEX document_tags_tag_idx/,
      );
      expect(plan("SELECT 1 FROM note_tags WHERE tag_id = ?")).toMatch(/^SEARCH note_tags USING COVERING INDEX note_tags_tag_idx/);
      expect(plan("SELECT count(*) FROM documents WHERE location_id = ?")).toMatch(
        /^SEARCH documents USING COVERING INDEX documents_location_idx/,
      );
      // Whether a tag is still used (documents/tags.ts and notes/derived.ts, `pruneTag`).
      const prune = plan(
        "DELETE FROM tags WHERE id = ? AND NOT EXISTS (SELECT 1 FROM document_tags WHERE tag_id = tags.id) AND NOT EXISTS (SELECT 1 FROM note_tags WHERE tag_id = tags.id)",
      );
      expect(prune).not.toMatch(/SCAN (document_tags|note_tags)/);
    } finally {
      sqlite.close();
    }
  });

  it("keeps data and applies nothing twice when opened again", () => {
    const file = tempDb();
    const first = openDatabase(file);
    first.sqlite.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('probe', '1', 1)").run();
    first.sqlite.close();
    const second = openDatabase(file);
    try {
      expect(second.sqlite.prepare("SELECT value FROM settings WHERE key = 'probe'").get()).toEqual({ value: "1" });
      expect((second.sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n).toBe(
        migrationFiles().length,
      );
    } finally {
      second.sqlite.close();
    }
  });

  it("brings a database made by the first migration alone up to date without losing rows", () => {
    // Simulates upgrading an older installation: apply only 0000 by hand, add a row,
    // then let the migrator take over.
    const file = tempDb();
    const raw = new Database(file);
    const [first] = migrationFiles();
    const journal = JSON.parse(fs.readFileSync(path.join(migrationsDir, "meta/_journal.json"), "utf8")) as {
      entries: Array<{ tag: string; when: number }>;
    };
    const sql = fs.readFileSync(path.join(migrationsDir, first!), "utf8");
    for (const statement of sql.split("--> statement-breakpoint")) raw.exec(statement);
    raw.exec("CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)");
    raw
      .prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)")
      .run(createHash("sha256").update(sql).digest("hex"), journal.entries[0]!.when);
    raw.prepare("INSERT INTO markers (id, name, lat, lon, created_at, updated_at) VALUES ('m1', 'Cairn', 54.45, -3.21, 1, 1)").run();
    raw.close();

    const { sqlite } = openDatabase(file);
    try {
      expect(sqlite.prepare("SELECT name FROM markers").get()).toEqual({ name: "Cairn" });
      expect((sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n).toBe(migrationFiles().length);
      // The later migration's full-text table now exists and works.
      sqlite.prepare("INSERT INTO search_entities (kind, entity_id, title, url, updated_at) VALUES ('note', 'n', 'T', '/n', 1)").run();
      sqlite
        .prepare(
          "INSERT INTO chunks (entity_row_id, ordinal, title, text, content_hash, index_version) VALUES (1, 0, 'T', 'granite tor', 'h', 1)",
        )
        .run();
      expect(sqlite.prepare("SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH 'granite'").get()).toEqual({ n: 1 });
    } finally {
      sqlite.close();
    }
  });

  it("brings a database from before 0048 to the same schema as a new one, with its passages still found", () => {
    // The migrations up to 0047 alone, from a folder of their own, as an installation of that time had them.
    const older = tempDir("outpost-migrations-0047-");
    dirs.push(older);
    fs.mkdirSync(path.join(older, "meta"));
    const journal = JSON.parse(fs.readFileSync(path.join(migrationsDir, "meta/_journal.json"), "utf8")) as {
      entries: Array<{ tag: string }>;
    };
    const kept = journal.entries.filter((entry) => Number(entry.tag.slice(0, 4)) <= 47);
    // 0048 and 0049, and those since (0050 gave places their reach).
    expect(kept.length).toBe(48);
    fs.writeFileSync(path.join(older, "meta/_journal.json"), JSON.stringify({ ...journal, entries: kept }));
    for (const entry of kept) fs.copyFileSync(path.join(migrationsDir, `${entry.tag}.sql`), path.join(older, `${entry.tag}.sql`));

    const file = tempDb();
    const raw = new Database(file);
    migrate(drizzle(raw), { migrationsFolder: older });
    raw.prepare("INSERT INTO search_entities (kind, entity_id, title, url, updated_at) VALUES ('note', 'n', 'Hut', '/n', 1)").run();
    raw
      .prepare(
        "INSERT INTO chunks (entity_row_id, ordinal, title, text, content_hash, index_version) VALUES (1, 0, 'Hut', 'granite tor', 'h', 1)",
      )
      .run();
    // As upsert did then: in place. The rebuild of 0049 leaves the index matching the passages all the same.
    raw.prepare("UPDATE chunks SET tags = 'walks'").run();
    raw.close();

    const schema = (db: Database.Database) =>
      db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
    const upgraded = openDatabase(file).sqlite;
    const fresh = openDatabase(tempDb()).sqlite;
    try {
      expect(schema(upgraded)).toEqual(schema(fresh));
      for (const table of ["jobs", "chunks"]) expect(upgraded.pragma(`table_info(${table})`)).toEqual(fresh.pragma(`table_info(${table})`));
      for (const index of ["chunks_fts", "chunks_words"])
        upgraded.prepare(`INSERT INTO ${index}(${index}, rank) VALUES ('integrity-check', 1)`).run();
      expect(upgraded.prepare("SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH 'granite'").get()).toEqual({ n: 1 });
    } finally {
      upgraded.close();
      fresh.close();
    }
  });

  it("gives places saved before there were icons the plain pin, and loses none of them", () => {
    // An installation as it was before 0013: every migration before it applied by hand, with places in it.
    const file = tempDb();
    const raw = new Database(file);
    const journal = JSON.parse(fs.readFileSync(path.join(migrationsDir, "meta/_journal.json"), "utf8")) as {
      entries: Array<{ tag: string; when: number }>;
    };
    const before = journal.entries.filter((entry) => entry.tag < "0013_place_icons");
    expect(before).toHaveLength(13);
    expect(journal.entries.map((entry) => entry.tag)).toContain("0013_place_icons");
    raw.exec("CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)");
    for (const entry of before) {
      const sql = fs.readFileSync(path.join(migrationsDir, `${entry.tag}.sql`), "utf8");
      for (const statement of sql.split("--> statement-breakpoint")) raw.exec(statement);
      raw
        .prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)")
        .run(createHash("sha256").update(sql).digest("hex"), entry.when);
    }
    const columnsOf = (db: InstanceType<typeof Database>) =>
      (db.prepare("SELECT name FROM pragma_table_info('markers')").all() as Array<{ name: string }>).map((column) => column.name);
    expect(columnsOf(raw)).not.toContain("icon");
    const insert = raw.prepare(
      "INSERT INTO markers (id, name, note, lat, lon, color, is_favorite, note_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    insert.run("m1", "Cairn", "On the col", 54.45, -3.21, "amber", 1, null, 10, 20);
    insert.run("m2", "Bothy", "", 57.05, -3.65, "green", 0, null, 30, 40);
    raw.close();

    const { sqlite } = openDatabase(file);
    try {
      expect(columnsOf(sqlite)).toEqual(expect.arrayContaining(["icon", "gpx_sym"]));
      expect(sqlite.prepare("SELECT * FROM markers ORDER BY id").all()).toEqual([
        {
          id: "m1",
          name: "Cairn",
          note: "On the col",
          lat: 54.45,
          lon: -3.21,
          color: "amber",
          is_favorite: 1,
          note_id: null,
          created_at: 10,
          updated_at: 20,
          icon: "pin",
          gpx_sym: null,
        },
        {
          id: "m2",
          name: "Bothy",
          note: "",
          lat: 57.05,
          lon: -3.65,
          color: "green",
          is_favorite: 0,
          note_id: null,
          created_at: 30,
          updated_at: 40,
          icon: "pin",
          gpx_sym: null,
        },
      ]);
      expect((sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n).toBe(migrationFiles().length);
      // A place can be given an icon straight away, and one saved without is a pin.
      sqlite.prepare("UPDATE markers SET icon = 'shelter' WHERE id = 'm2'").run();
      sqlite.prepare("INSERT INTO markers (id, name, lat, lon, created_at, updated_at) VALUES ('m3', 'New', 1, 2, 3, 4)").run();
      expect(sqlite.prepare("SELECT id, icon FROM markers ORDER BY id").all()).toEqual([
        { id: "m1", icon: "pin" },
        { id: "m2", icon: "shelter" },
        { id: "m3", icon: "pin" },
      ]);
      expect(sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
    } finally {
      sqlite.close();
    }
  });

  it("marks a document recorded where its file lay as the person's file, and no other (0053)", () => {
    const older = tempDir("outpost-migrations-0052-");
    dirs.push(older);
    fs.mkdirSync(path.join(older, "meta"));
    const journal = JSON.parse(fs.readFileSync(path.join(migrationsDir, "meta/_journal.json"), "utf8")) as {
      entries: Array<{ tag: string }>;
    };
    const kept = journal.entries.filter((entry) => Number(entry.tag.slice(0, 4)) <= 52);
    fs.writeFileSync(path.join(older, "meta/_journal.json"), JSON.stringify({ ...journal, entries: kept }));
    for (const entry of kept) fs.copyFileSync(path.join(migrationsDir, `${entry.tag}.sql`), path.join(older, `${entry.tag}.sql`));
    const file = tempDb();
    const raw = new Database(file);
    migrate(drizzle(raw), { migrationsFolder: older });
    /** A row with every required column filled, and the ones given. */
    const insert = (table: string, values: Record<string, unknown>) => {
      const columns = raw
        .prepare(`SELECT name, type, "notnull" AS required, dflt_value AS fallback FROM pragma_table_info(?)`)
        .all(table) as Array<{
        name: string;
        type: string;
        required: number;
        fallback: unknown;
      }>;
      const row: Record<string, unknown> = {};
      for (const column of columns) {
        if (column.name in values) row[column.name] = values[column.name];
        else if (column.required && column.fallback === null) row[column.name] = column.type.toLowerCase() === "integer" ? 1 : "x";
      }
      const names = Object.keys(row);
      raw.prepare(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((name) => `@${name}`).join(", ")})`).run(row);
    };
    insert("storage_locations", { id: "loc", path: "/library" });
    insert("collections", { id: "book", location_id: "loc", rel_path: "collections/books/Knots" });
    insert("documents", { id: "own", location_id: "loc", rel_path: "documents/own/notes.txt" });
    insert("documents", { id: "calibre", location_id: "loc", rel_path: "Calibre Library/Jane Doe/Knots (2)/Knots.epub" });
    insert("documents", { id: "chapter", location_id: "loc", rel_path: "collections/books/Knots/001 Bowline.txt" });
    insert("documents", { id: "lookalike", location_id: "loc", rel_path: "documents/own/other.txt" });
    insert("book_chapters", { collection_id: "book", document_id: "chapter", key: "001", position: 0 });
    raw.close();

    const { sqlite } = openDatabase(file);
    try {
      const rows = sqlite.prepare("SELECT id, kept_in_place AS kept FROM documents ORDER BY id").all();
      expect(rows).toEqual([
        { id: "calibre", kept: 1 },
        { id: "chapter", kept: 0 },
        // In another document's folder, not its own: not a file Outpost placed for it.
        { id: "lookalike", kept: 1 },
        { id: "own", kept: 0 },
      ]);
    } finally {
      sqlite.close();
    }
  });
});
