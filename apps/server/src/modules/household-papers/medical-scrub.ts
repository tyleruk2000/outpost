/**
 * Once, for medical sheets (and pages and plan steps) encrypted before the encrypting save erased what they said
 * (review of 29 November 2026): their words were left in the search index, as entries
 * marking them deleted, and in pages of the database that had been freed. Erasing them is
 * a `database.erase` job with the index merged first (modules/database/erase.ts): in the
 * worker, a step at a time, so the server keeps answering; a stop part way carries on.
 *
 * The sheets themselves are not touched: no row of `medical_sheets` is written. It is
 * tried at most three times; after that Outpost says so in its log and does not queue it
 * again, and compacting the database (Storage) does the same and more.
 */
import type { AppContext } from "../../core/context.ts";

/** In `library_meta` once done, or once found to have nothing to do; its tries are counted under `<key>.attempts`. */
export const MEDICAL_SCRUB_KEY = "medical.scrubbedEncrypted";
const MAX_ATTEMPTS = 3;

export function registerMedicalScrub(ctx: AppContext): void {
  const { sqlite } = ctx;
  const meta = (key: string) => sqlite.prepare("SELECT value FROM library_meta WHERE key = ?").pluck().get(key) as string | undefined;
  const markDone = () =>
    sqlite
      .prepare("INSERT INTO library_meta (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'")
      .run(MEDICAL_SCRUB_KEY);

  if (meta(MEDICAL_SCRUB_KEY)) return;
  // Pages and plan steps encrypted earlier left the same behind them: an ordinary edit before encrypting left
  // entries in the index that hold the words it removed, which compacting the database does not reach.
  const encrypted =
    sqlite.prepare("SELECT 1 FROM medical_sheets WHERE armor IS NOT NULL LIMIT 1").get() ||
    sqlite.prepare("SELECT 1 FROM notes WHERE instr(content, 'BEGIN PGP MESSAGE') > 0 LIMIT 1").get() ||
    sqlite.prepare("SELECT 1 FROM emergency_plans WHERE instr(body, 'BEGIN PGP MESSAGE') > 0 LIMIT 1").get();
  if (!encrypted) {
    // Nothing encrypted yet: what is encrypted from now on is erased as it is saved.
    markDone();
    return;
  }
  if (Number(meta(`${MEDICAL_SCRUB_KEY}.attempts`) ?? 0) >= MAX_ATTEMPTS) {
    ctx.log.warn(
      "Erasing what medical sheets encrypted before 29 November 2026 said did not finish after three tries, so it is not tried again. Compacting the database (Storage, Manage and clean up) removes it.",
    );
    return;
  }
  // Queued once: a job already waiting from an earlier start is the one returned.
  ctx.services.database.erase({ mergeIndex: true, title: "Erasing what encrypted pages and sheets said", once: MEDICAL_SCRUB_KEY });
}
