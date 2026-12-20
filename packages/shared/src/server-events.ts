/**
 * The names of the live events the server sends to open tabs (`GET /api/events`). The
 * server may publish only these (`AppEvent` in the server's `core/events.ts`) and the web
 * app must say what each one refreshes (`invalidations` in `apps/web/src/lib/events.tsx`),
 * so a name that is mistyped, or added on one side only, fails `pnpm typecheck`.
 *
 * A name is what goes over the wire: add to this list, and do not change a name that is
 * here (`apps/server/test/event-names.test.ts` holds them as they were).
 */
export const SERVER_EVENT_TYPES = [
  "job.updated",
  "download.updated",
  "download.removed",
  "storage.changed",
  "settings.changed",
  "chat.changed",
  "documents.changed",
  "notes.changed",
  "highlights.changed",
  "collections.changed",
  "catalog.changed",
  "maps.changed",
  "layers.changed",
  "contacts.changed",
  "repeaters.changed",
  "roads.changed",
  "streets.changed",
  "imports.changed",
  "semantic.changed",
  "portable.changed",
  "merge.changed",
  "calibre.changed",
  "backup.changed",
  "update.changed",
  "export-all.changed",
  "database.changed",
  "https.changed",
  "encryption.changed",
  "propagation.changed",
  "power.changed",
  "supplies.changed",
  "nuclear.changed",
  "network.changed",
  "weather.changed",
  "emergency-plans.changed",
  "household-papers.changed",
  "household-book.changed",
  "readiness.changed",
  "garden.changed",
  "morse.changed",
  "games.changed",
  "board.changed",
  "learning.changed",
  "mesh.changed",
  "satellites.changed",
  "heard.changed",
  "households.changed",
  "manage.changed",
] as const;

export type ServerEventType = (typeof SERVER_EVENT_TYPES)[number];
