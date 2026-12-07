import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { journalWarning, openDatabase } from "../src/db/client.ts";
import { createTestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("the database", () => {
  it("is opened for one writer and many readers, and waits a while for a lock rather than failing", async () => {
    const app = await createTestApp();
    const pragma = (name: string) => app.ctx.sqlite.pragma(name, { simple: true });
    expect(pragma("journal_mode")).toBe("wal");
    expect(pragma("synchronous")).toBe(1);
    expect(pragma("busy_timeout")).toBe(5000);
    expect(pragma("foreign_keys")).toBe(1);
    expect(pragma("journal_size_limit")).toBe(67_108_864);
    await app.close();
  });

  it("warns when its write-ahead log was refused, as SQLite does without a word on a network share", () => {
    const dir = tempDir("outpost-db-journal-");
    dirs.push(dir);
    const file = path.join(dir, "outpost.db");
    const { sqlite, journalMode } = openDatabase(file);
    expect(journalMode).toBe("wal");
    expect(journalWarning(file, journalMode)).toBeNull();
    sqlite.close();
    expect(journalWarning(":memory:", "memory")).toBeNull();
    // What an SMB share on macOS gives (checked on one, December 2026).
    expect(journalWarning(file, "delete")).toMatch(
      /could not use its write-ahead log \(journal mode "delete"\).*network share.*local disk/,
    );
  });

  it("is closed cleanly when the server stops: the write-ahead log is folded in and removed", async () => {
    const dir = tempDir("outpost-db-close-");
    dirs.push(dir);
    const app = await createTestApp({}, dir);
    expect((await app.api("POST", "/api/notes", { title: "Kept" })).status).toBe(200);
    const file = path.join(app.ctx.config.dataDir, "outpost.db");
    expect(fs.existsSync(`${file}-wal`)).toBe(true);
    await app.close();
    expect(app.ctx.sqlite.open).toBe(false);
    expect(fs.existsSync(`${file}-wal`)).toBe(false);
  });
});
