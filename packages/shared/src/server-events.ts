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

/**
 * The first thing every stream says, which is not one of the events above: it is about the
 * stream itself. Every event carries its place in the server's run as the stream's `id`; a
 * tab that was away opens the stream again with the last place it heard
 * (`GET /api/events?since=<id>`). `resumed: true` says that everything published after that
 * place follows, so nothing was missed; `false`, that it cannot be said (no place given, the
 * server was started again, or too much has happened), and what is on screen is to be
 * fetched again.
 */
export const STREAM_OPENED = "stream.opened";

export interface StreamOpenedEvent {
  resumed: boolean;
}

/**
 * Said on every open stream every `EVENTS_HEARTBEAT_MS` (20 s), with no `id` and empty data: about the
 * stream, not one of the events. A server that loses power while the router stays up leaves the
 * connection open and silent, and nothing else would tell the page; the page treats a stream silent
 * for longer than a few of these as a lost server (`lib/events.tsx`). It is an event, not a comment
 * line, because a comment never reaches the page's EventSource.
 */
export const STREAM_BEAT = "stream.beat";
