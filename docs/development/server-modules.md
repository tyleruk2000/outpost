# Writing a server module

The server is a small core plus feature modules. This page is the contract a module
works to; the code is the authority.

## Layout

```
apps/server/src/
  config.ts            deployment configuration (environment variables)
  app.ts               builds the Fastify app; used by index.ts and by tests
  core/                context, request guard, errors, jobs, events, safe paths, HTTP client, hashing
  db/schema.ts         every table (Drizzle); db/migrations/ is generated from it
  modules/<name>/      one folder per feature: index.ts registers routes and services
apps/server/test/      Vitest suites; helpers.ts gives a full server on a temp directory
packages/shared/src/   API types shared with the web app, one file per module
```

The server runs TypeScript directly on Node 26 (type stripping): import with the `.ts`
extension; erasable syntax only (no `enum`, `namespace` or parameter properties);
`import type` for types (`verbatimModuleSyntax`).

## A module

`modules/<name>/index.ts` exports `register<Name>(app, ctx)`, which creates the service,
assigns it to `ctx.services.<name>` and adds routes. Services are typed by declaration
merging:

```ts
declare module "../../core/context.ts" {
  interface Services { documents: DocumentsService }
}
```

`app.ts` registers `settings`, `access`, `storage` and `system` itself, then every other
module in the order of `modules/index.ts`. In the body of `register<Name>`, use only
services registered before yours: the others are not there yet. Inside a route handler, a
job or a callback every service exists, whatever the order, and modules do call later ones
there (`storage` asks `database` whether it is busy). Because every service exists by then,
none is optional in its type and none is read with `?.`; a test holds the code to that.

The first rule is checked when the server runs from source (`pnpm dev` and every test):
`ctx.services` is then read through `core/registration-check.ts`, and a read of a service
that no module has provided yet throws at start, naming it. The packaged app has no such
check: there an early read is `undefined`, as before. A timer or a device that can call back
while a slow start is still registering asks first (`"database" in ctx.services`, as
`storage`'s regular check, the mesh link and the vectors' timer do). Clean up with `ctx.onClose.push(fn)`.

## What the core gives you

| Need | Use |
| --- | --- |
| Configuration | `ctx.config` |
| Database | `ctx.db` (Drizzle), `ctx.sqlite` (better-sqlite3) for raw SQL and transactions |
| Ids and time | `newId()` (`core/ids.ts`); `Date.now()` milliseconds |
| Errors | throw `AppError` (or `notFound`, `badRequest`, `conflict`) from `core/errors.ts` |
| Settings | `ctx.services.settings.get("indexing.chunkSize")` |
| Files in a location | `ctx.services.storage.resolve(locationId, relPath)`, `getDefault()`, `assertSpace()`; before writing, moving or deleting, `resolveChecked`; before reading a recorded file to hand it on, `resolveForReading` (a document: `documents.pathForReading(id)`). On a network share `resolve` looks at no folder on the way, so only these two refuse a folder that has become a link leading out |
| Safe paths and names | `resolveInside`, `safeFileName` (`core/fs-safe.ts`) |
| Opening a file a person keeps | `openRegularFile` (never through a link) or `storage.openFollowingLinks`; before any other open of a file in a location or on a drive (a stream, a whole-file read, a zip or database library given the path), `assertMayOpen(file)` |
| Hashing | `sha256File` (`core/hashing.ts`) |
| Long work | `ctx.jobs.register(type, { queue, access, run })`, `ctx.jobs.enqueue(type, payload, { title })` |
| Your own jobs | `ctx.jobs.list({ states, types: [MY_JOB] })`, always with `types`, or newer jobs of other kinds hide yours |
| A fetcher for the download manager | `downloads.registerFetcher`; report what you write through `context.written` (`core/written.ts`: `append`, `cutTo`, `run().place`) so damaged parts are fetched again |
| Yielding in long work | `await yieldToEventLoop()` (`core/event-loop.ts`) between batches |
| Uploads | `await registerMultipart(app)` (`core/multipart.ts`) and your own `limits` on every `request.parts(...)` |
| Telling the browser | `ctx.events.publish({ type: "documents.changed", id })`; a new name goes in `SERVER_EVENT_TYPES` (`packages/shared/src/server-events.ts`) first, and the web app must then say what it refreshes |
| Outbound HTTP | `createHttpClient({ allowPrivate: ctx.config.allowPrivateDownloads })` (`core/http.ts`) |
| Countries and OpenStreetMap data | `core/geo/`: the country list and outlines (`countries.ts`, `borders.ts`), the `.osm.pbf` reader and tag tables (`pbf.ts`, `osm-tags.ts`, `food-tags.ts`), Geofabrik's regions and dated files, the declared route sources, the GeoTIFF reader (`cog.ts`). Several modules read these; take them from here, not from another module's folder (`test/module-cycles.test.ts` fails on a loop between modules) |
| Search | `ctx.services.search.upsert({...})`, `.remove(kind, entityId)` |
| A person's own things you keep | `ctx.personal.register({ key, count, eraseAll, household })` (`core/personal.ts`), so that Erase everything counts and erases them and a removed household takes its rows; see "How a feature becomes per-household" in `households.md` |
| Downloads | `ctx.services.downloads.start({...})` (`modules/downloads/types.ts`) |
| Is this request local? | `isLocalRequest(request, ctx.config)` (`core/local.ts`) |
| Ending a long response on shutdown | `ctx.stopping` (an `AbortSignal`) |

### Jobs

A job runs on the queue its type names when it is registered. Every queue runs one job
at a time (`core/jobs.ts`), except the two a setting widens: `download` (**Downloads at
once**) and `index` (**Documents processed at once**), set in `app.ts`. The queues:

| Queue | What runs on it |
| --- | --- |
| `download` | downloads; fetching the programs for a portable drive |
| `index` | reading documents (extraction); embeddings |
| `ocr` | OCR |
| `transfer` | moving and verifying collections; moving documents; building a portable drive |
| `import` | imports, Calibre, reference packs, country files, merging, contact logs (ADIF), road networks |
| `manage` | removing, clearing and erasing from Manage |
| `backup` | backups, the test of restoring one, and checking stored ones again |
| `webpage` | saving web pages |
| `reference-files` | adding files to a reference collection, one collection at a time |
| `database` | checking, reclaiming, rebuilding search, erasing; holds every other queue with `ctx.jobs.holdFor` while reclaiming |
| `engine-build` | building the P.533 engine |
| `update` | preparing and applying an update |
| `export` | taking everything out |
| `network` | scanning the network; the makers list |
| `propagation` | predictions and coverage |
| `streets` | building streets for routes |
| `audiobooks` | adding audiobooks |

A test (`test/tasks.test.ts`) holds this table to the queues the server registers. Handlers
get an `AbortSignal` and must stop promptly. Report progress with
`run.progress({ current, total, message })`, with `unit` ("passages", "pages", "bytes")
when it counts something and `stage` when it moves on to a step a person would name
("Sorting the junctions"); the runner samples progress for the task's rate and time left
and records each stage in its history (`job_samples`, `job_events`, bounded and kept a
week). A new job type needs an entry in `TASK_KINDS` (`packages/shared/src/tasks.ts`):
its name in words, what it does, and whether it can be paused, cancelled or retried.
Every type declares `access`, who may start one and so pause, resume or cancel one through
`/api/jobs/:id/:action`: `"anyone"`, or a check `(origin, payload)` (the request's `RequestOrigin`) that throws a
`forbidden` `AppError` in words. A route that starts a job of a held-back type asks the
same check with `ctx.jobs.assertMay(type, payload, request)` rather than one of its own,
so the two cannot drift; `test/job-access.test.ts` lists the types held back.
Throw `PermanentJobError` for what
retrying cannot fix, and `StoppedWithResult` when cancelled part-way through work that
cannot be undone, with an account of what was done.

The runner does not poll: it starts work on queue, resume, release, a free slot or a
concurrency change, and sets one timer for the earliest retry. A handler that throws
fails its job (or queues a retry) and the queue goes on.

### At rest

Outpost runs for months on a Pi, maybe on a battery. No `setInterval` on a fixed tick:
schedule a timer for the next due thing, or react to an event, and `unref()` it. A
repeating check of something outside Outpost runs no more often than its result matters,
stops when unused, and publishes only when something visible changed.

### Worker threads

A worker is `<name>.worker.ts` beside its module, found with `workerUrl`
(`core/paths.ts`), bundled to `workers/<name>.mjs`. A worker's heap limit is a last line,
not a guarantee: running out during one large allocation ends the process. So bound what
a worker reads by counting (as the GPX reader does), or use a child process (as
`imports/convert-host.ts` does) ([security.md](../security.md#files-people-upload)).
Give a worker its heap limit through `fittedHeapMb` (`core/memory.ts`), not as a bare constant: under a
container's memory limit a worker allowed more than the container has left reaches the container's limit
before its own, and then the kernel stops the server with it. `fittedHeapMb` gives what is left, or null
when that is too little to start with: refuse the task then, with `NOT_ENOUGH_MEMORY`. Work on the server's
own thread that can go in smaller pieces takes its size from `fittedBytes` (the country-file reader's rounds).
A worker's `resourceLimits` do not hold in a process started with `--max-old-space-size`
(on its command line or in NODE_OPTIONS, as some development shells set): V8 gives that limit
to every worker. Run the server, and tests that measure memory, without it; the documents
module logs a warning when it is set, and the memory tests run in a child process without it. Run
from source, a worker compiles WebAssembly as it starts; see `core/v8-flags.ts`.

### Search

Describe an entity with its natural sections; the index chunks them:

```ts
ctx.services.search.upsert({
  kind: "document",
  entityId: doc.id,
  title: doc.title,
  url: `/library/documents/${doc.id}`,   // in-app route; ?page=N is appended for PDFs
  collection: doc.category,
  tags: ["water"],
  sections: [{ page: 1, heading: "Boiling", text: "…" }],
});
```

A module with tens of thousands of small things (repeaters) registers its own source with
`ctx.services.search.addSource({ layer: "local", kind, … })` instead.

No other module reads or deletes the index's tables (`search_entities`, `chunks`,
`embeddings` and the keyword indexes) itself. Ask the owner: `ctx.services.search` has
`getChunks`, `passagesOf`, `entityIds`, `entityCount`, `orphans`, `passageCount` and what
"erase everything" needs (`search/held.ts`); stored vectors are
`ctx.services.semantic.index`'s. The same holds for `emergency_plans` and its stored
JSON, which only `ctx.services.emergencyPlans` reads. The whole-database tools
(`database`, `merge`, `portable`) are the exception. `test/table-owners.test.ts` fails
for SQL, or a Drizzle import, that names one of these tables anywhere else; add a
method to the owner when none answers the question.

## Rules

1. **Paths** are stored relative to a location (`locationId` + `relPath`) or the data
   directory. Never accept absolute paths; every path from input goes through
   `resolveInside`.
2. **Never move, overwrite or delete a person's files as a side effect.** Deleting is only
   the direct result of a request that says so. Bulk removal (`modules/manage`) goes
   through the owning services one item at a time.
3. **Validate input with zod** at the route; a `ZodError` becomes a 400.
4. **Streams, not buffers,** for anything large.
5. **Files served back** get `Content-Security-Policy: sandbox; default-src 'none'` unless
   known-safe.
6. **No outbound requests** except through the HTTP client, as the direct result of a
   person's action.
7. **No accounts, no roles.** `core/guard.ts` holds every request to the Host check, and
   every non-`GET`/`HEAD`/`OPTIONS` request under `/api/` to the header and same-origin
   rule. So a `GET` must never change anything, and a route outside `/api/` (`/dav/`,
   `/metrics`) must change nothing by any method. A status that depends on something
   outside the database (the update service's answer) is read on `GET` and filed at start
   and on the next change. The one write on any request is the household PIN's note of
   when an unlocked device was last seen, at most hourly (`modules/access/service.ts`):
   it only keeps a device still in use from expiring. The routes that ask where a request came
   from (erasing, restoring and deleting backups, keeping fewer, reclaiming the database,
   replacing or deleting HTTPS certificates, uploading a key, setting the clock) use
   `isLocalRequest`; that is not a permission, and nothing else should lean on it
   without as strong a reason.
8. **Messages are for people**: what happened and what to do next.
9. **Regular expressions are written in ASCII**: a character outside it as an escape
   (`/[\u2013\u2014]/`, not the dashes themselves). One such character in the packaged
   server makes Node hold all of its source at two bytes a character, 10 MB more for as
   long as it runs; `scripts/build-app.mjs` fails on one and names it. Strings and comments
   may hold anything.

## Names

For new code. Names that exist keep working as they are: rename one only when its file is
being changed for another reason, never in a sweep.

- **What a route takes and gives**, in `packages/shared/src/`: the body of a request is
  `<Thing>Request` and the reply is `<Thing>Response` (`MapDataAddRequest`,
  `MapDataAddResponse`). One thing as the API gives it, inside a reply or by itself, is
  `<Thing>Dto` (`ContactDto`). Older request types end in `Input` or `Body`; they mean the
  same, and new ones do not use those endings.
- **British spelling in identifiers**, as in the words people read: `normalise`,
  `initialise`, `serialise`, `colour`, `catalogue`. Three kinds of name are not ours to
  spell and stay as they are: a platform's or a library's (`String.prototype.normalize`,
  the CSS `color` property, MapLibre's `line-color`); one a file format or another
  program fixes; and anything already stored or public, which is never renamed for
  spelling: a route (`/api/notes/favorites`), a field in a reply (`isFavorite`), a settings
  key, a column.

## Schema changes

`db/schema.ts` is the source of truth. After changing it:

```bash
pnpm --filter @outpost/server db:generate --name describe_the_change
```

Virtual tables and triggers go in a custom migration (`drizzle-kit generate --custom
--name …`). Never edit a migration that has shipped.

## Tests

`createTestApp()` in `test/helpers.ts` returns a real server on a temporary directory:

```ts
const app = await createTestApp();
const { status, body } = await app.api("POST", "/api/notes", { title: "Hello" });
await app.close();
```

`app.ctx` exposes services; `app.ctx.jobs.whenIdle()` waits for background work. Tests
must not reach the internet: use a local `http.createServer` fixture (private addresses
are allowed in tests).

Free space is read through `statfs` and `statfsSync` in `src/core/free-space.ts`, not
`fs.promises.statfs` directly (the street routes' build keeps a stand-in of its own,
`streetsHeights.freeBytes` in `modules/streets/tiles.ts`), so that the test server can state it: every folder reports
`TEST_FREE_BYTES` (a terabyte) free unless the test says otherwise, with
`createTestApp({}, undefined, { freeBytes })` or `app.setFreeBytes(...)` (a figure, or a
function of the folder). A test about a full disk states the small figure; no test passes
or fails by how full the host's disk is. A test that spies on `fs.promises.statfs` (to make
a drive FAT32, say) states its figures itself and they are used as they are.
