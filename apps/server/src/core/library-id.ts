/**
 * This library's identity: `library.id` in `library_meta`, a random id made the first time anything needs one.
 * A portable drive records it, so that a drive coming home is known for this library's own (modules/merge), and
 * an automatic backup notes it beside itself, so that two Outposts keeping backups in one folder each keep and
 * delete only their own (modules/backup/stored.ts). It lives in the database, so a restore brings back the
 * identity of the library the backup was made from.
 */
import type { Sqlite } from "../db/client.ts";
import { newId } from "./ids.ts";

export function libraryId(sqlite: Sqlite): string {
  sqlite.prepare("INSERT OR IGNORE INTO library_meta (key, value) VALUES ('library.id', ?)").run(newId());
  return (sqlite.prepare("SELECT value FROM library_meta WHERE key = 'library.id'").get() as { value: string }).value;
}
