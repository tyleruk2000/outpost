/**
 * Once, for medical sheets encrypted before the encrypting save erased what they said
 * (review of 29 November 2026): their words were left in the search index, as entries
 * marking them deleted, and in pages of the database that had been freed. This erases
 * them, as `search.scrubbing` does for a save now: the index's own tables are merged
 * (which drops what deleted entries still hold), with every page that frees written over
 * with zeros, and every page left free is zeroed too.
 *
 * The sheets themselves are not touched: no row of `medical_sheets` is written. What a
 * database written before `secure_delete = FAST` may still hold inside pages in use is
 * removed only by reclaiming unused space (Storage), which rewrites the whole file and
 * stops changes while it does, so it is left to a person to start.
 */
import type { AppContext } from "../../core/context.ts";

export const MEDICAL_SCRUB_JOB = "medical.scrub";
/** In `library_meta` once done, or once found to have nothing to do. */
const DONE_KEY = "medical.scrubbedEncrypted";
const ACTIVE = new Set(["queued", "running", "paused"]);

export function registerMedicalScrub(ctx: AppContext): void {
  const { sqlite } = ctx;
  const done = () => Boolean(sqlite.prepare("SELECT 1 FROM library_meta WHERE key = ?").get(DONE_KEY));
  const markDone = () =>
    sqlite.prepare("INSERT INTO library_meta (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run(DONE_KEY);

  ctx.jobs.register<Record<string, never>>(MEDICAL_SCRUB_JOB, {
    queue: "maintenance",
    async run(run) {
      run.progress({ message: "Erasing what encrypted sheets said from the search index" });
      ctx.services.search.scrubbing(() => {
        // Merging the index into one part drops every entry marked deleted, and the words they hold.
        for (const index of ["chunks_fts", "chunks_words"]) sqlite.exec(`INSERT INTO ${index}(${index}) VALUES('optimize')`);
      });
      markDone();
      return {
        message:
          "The words of medical sheets encrypted earlier were erased from the search index and the database's free space. Reclaiming unused space on the Storage screen also rewrites the pages in use.",
      };
    },
  });

  if (done()) return;
  if (ctx.jobs.findBySubject(MEDICAL_SCRUB_JOB).some((job) => ACTIVE.has(job.state))) return;
  if (!sqlite.prepare("SELECT 1 FROM medical_sheets WHERE armor IS NOT NULL LIMIT 1").get()) {
    // Nothing encrypted yet: a sheet encrypted from now on is erased as it is saved.
    markDone();
    return;
  }
  ctx.jobs.enqueue(MEDICAL_SCRUB_JOB, {}, { title: "Erasing what encrypted medical sheets said", subject: MEDICAL_SCRUB_JOB });
}
