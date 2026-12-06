# Audit area 2: Architecture

Auditor 2 of 6. Read-only. Repository at HEAD (608 commits). Evidence was gathered with
throwaway scripts, which are not in the repository (`ar/graph.mjs` builds the folder-level import graph of
`apps/server/src/modules` and `apps/web/src/features`; `ar/scc2.mjs` finds file-level
runtime cycles in the web features; `ar/order.mjs` compares `ctx.services.*` use with
registration order; `ar/shared.mjs` checks which side uses each `packages/shared` file).
Raw outputs: `ar/server.txt`, `ar/web.txt`, `ar/server.json`, `ar/web.json`.

## Summary

The overall shape is sound and simple: one Fastify process, a small `core/` that imports
no feature module, feature modules registered from one list, a job queue on SQLite, one
event stream, typed API contracts in `packages/shared`. The problems are where features
meet:

- **Server**: 58 modules, 167 cross-module import edges, three runtime import cycles
  (`documents↔ocr`; `search/semantic/answers/retrieval/kiwix`; `maps/layers/roads`).
  Two coupling channels are used at once: late-bound `ctx.services.x` and direct imports
  of other modules' internals, and several modules bypass both and read other modules'
  tables with raw SQL.
- **Web**: 58 feature folders, 287 cross-feature edges; 44 features form one strongly
  connected component at folder level, because shared infrastructure (the map engine,
  PDF helpers, print kit) lives inside feature folders. At file level only one cross-feature
  runtime cycle exists (`maps/map/overlays.ts` ↔ `satellites/map.tsx`, `households/map.ts`).
- **Cross-cutting registries are hand-maintained lists** (household tables, erase-everything,
  map overlays, live-event invalidations). Where a guard test exists (`table-coverage.test.ts`
  for tables) it works well; where it does not (household tables, events), drift is possible.

| Category | Count |
| --- | --- |
| Critical | 0 |
| High | 4 |
| Medium | 7 |
| Low | 3 |

---

## AR-1 Per-household and personal-data knowledge is scattered across five modules, with no guard for household tables

**Category:** High

**Description.** What a household owns, and what "erase everything" erases, is not declared
by the owning modules: it is written out by hand in `households`, `manage`, `database`,
`export-all`, the shared DTOs and the web. The household lists have no test that compares
them with the schema, unlike the per-table decisions in `test/table-coverage.test.ts`.
A new household-scoped table that is not added to `HOUSEHOLD_ROW_TABLES` keeps its rows when
the household is removed (rows of a household id that no longer exists, counted nowhere),
and the screen's "what goes with it" count (`holds`) silently omits it.

**Affected files.**
- `apps/server/src/modules/households/service.ts:49-67` (`HOUSEHOLD_ROW_TABLES`,
  `HOUSEHOLD_SINGLETON_TABLES`, other modules' table names), `:515-528` (`holds()` names each
  table again, with its own field per module), `:544-566` (`remove()` deletes those tables
  with raw SQL and publishes six other modules' `*.changed` events by name).
- `apps/server/src/modules/manage/cleanup.ts:262-286` (counts, 20 services by name plus raw
  `SELECT count(*) FROM notes|markers`), `:591-635` (erase, 20 services by name),
  `:593` (`DELETE FROM country_files`, a maps table).
- `packages/shared/src/manage.ts:171-178, 269-272` (one optional field per module, twice).
- `apps/web/src/features/manage/manage-text.ts:325-342` (one words function per module).
- `apps/server/src/modules/database/inspect.ts:101-102` (group per table, guarded by the test).
- `docs/development/households.md:191-203` ("How a feature becomes per-household" omits
  adding to `HOUSEHOLD_ROW_TABLES`, `holds()` and the `remove()` event list).

**Evidence.** Adding the garden touched `households/service.ts` (3 places),
`manage/cleanup.ts`, `database/inspect.ts`, `shared/manage.ts`, `web/manage-text.ts`,
`web/lib/events.tsx` (found with `grep -rl garden` outside the garden folders).
`grep -rl HOUSEHOLD_ROW_TABLES apps/server/test` finds nothing; the only check is a
hand-listed snapshot in `test/household-writes.test.ts:113-131`. The "kept" contract
(`{ count(), eraseAll() }`) is re-declared inline in 11 modules
(`emergency-plans/index.ts:80`, `games/index.ts:66`, `garden/index.ts:38`, …) while 8 others
expose `count()`/`eraseAll()` at the top level (`contacts`, `supplies`, `nuclear`, `network`,
`weather`, `powerDevices`, `repeaters`, `roads`).

**Recommended solution (incremental).**
1. First, a guard test: every table with a `household_id` column (read from the Drizzle
   schema, as `table-coverage.test.ts` does) is in `HOUSEHOLD_ROW_TABLES` or in an explicit
   exceptions list with a reason (`medical_sheets`, `power_plans`, `household_people`,
   `household_positions`).
2. Then a small registry in `core/` (e.g. `ctx.personal.register({ key, count, eraseAll,
   householdTables?, events? })`) with one shared `Kept<T>` type. `manage` and
   `households.remove` iterate it instead of naming modules. Move one module per change;
   the existing counts DTO can stay as is until the end.
3. Update `households.md` §"How a feature becomes per-household".

**Expected benefit.** A per-household feature is added in its own folder plus one
registration; orphaned rows become a test failure; `manage` loses ~20 service dependencies.
**Effort:** step 1: 0.5 day; step 2: 2-3 days across modules; step 3: 1 hour.
**Regression risk:** Low for step 1; Medium for step 2 (erase-everything and household
removal are destructive; `table-coverage.test.ts` and `household-writes.test.ts` cover them).
**Acceptance criteria.** A test fails when a table with `household_id` is neither listed nor
excepted; `manage/cleanup.ts` names no feature service for counting or erasing; household
removal publishes events from the registry; existing erase/household tests pass unchanged.

---

## AR-2 Modules read and write other modules' tables directly, including another module's JSON layout

**Category:** High

**Description.** `architecture.md` says modules describe what they hold to search "and never
see how search works", and `server-modules.md` rule 2 says bulk work goes "through the owning
services". In practice several modules query search's tables and another module's stored
JSON shape with raw SQL. Renaming a column or changing the plan body's shape breaks them
with no compile error (strings in `prepare`), and only some paths are exercised by tests.

**Affected files.**
- `apps/server/src/modules/chat/run.ts:134-141` and `apps/server/src/modules/tools/library.ts:76-83`:
  the same `SELECT c.id FROM chunks c JOIN search_entities e …` copied, then
  `search.getChunks(ids)`.
- `apps/server/src/modules/highlights/index.ts:105` (reads `search_entities`).
- `apps/server/src/modules/manage/cleanup.ts:669-672` (deletes from `search_entities` by kind),
  `manage/survey.ts:298-301`, `manage/usage.ts:69` (`chunks`), `manage/cleanup.ts:290,425`
  (`embeddings`).
- `apps/server/src/modules/learning/index.ts:343` (`json_each(emergency_plans.body, '$.people')`)
  and `apps/server/src/modules/board/service.ts:153` (`SELECT body FROM emergency_plans`):
  both depend on emergency-plans' private body format.
- `apps/server/src/modules/household-papers/fingerprints.ts:42`, `binder.ts:60`,
  `medical-scrub.ts:32`, `export-all/sections.ts:323` (emergency_plans).

**Evidence.** Tables touched outside their owner (raw SQL, non-test):
`search_entities` by chat, highlights, manage, portable, retrieval, semantic, tools;
`emergency_plans` by board, database, export-all, household-papers, learning;
`documents` by database, export-all, highlights, layers, manage, merge, portable.
(`database`, `merge` and `portable` are whole-database tools and are expected; the others are
not.) `SearchService` (`search/service.ts:482-485`) offers `getChunks(ids)` but no way to ask
for an entity's passages, which is why chat and tools wrote the SQL.

**Recommended solution.** Add the missing owner methods and switch callers one at a time:
`search.passagesOf(kind, entityId, { page?, limit })`, `search.removeKindsExcept(...)` /
`search.count()`; `emergencyPlans.peopleNames()` and `emergencyPlans.bodies()` (or the
specific fact board needs). Leave `database`, `merge`, `portable` as they are (documented
whole-database readers). Optionally add a lint-style test listing allowed (module, foreign
table) pairs.

**Expected benefit.** Storage of search and plans can change in one place; duplicated SQL goes.
**Effort:** 1-2 days. **Regression risk:** Low (same queries moved behind a method).
**Acceptance criteria.** No `chunks`/`search_entities`/`embeddings` SQL outside `search`,
`semantic`, `retrieval`, `database`, `portable`; no `emergency_plans` SQL outside its module and
the whole-database tools; chat and tools share one passage lookup.

---

## AR-3 OpenStreetMap and country infrastructure is split between `maps` and `layers`, giving a `maps↔layers↔roads` cycle

**Category:** High

**Description.** Generic geodata plumbing (the `.osm.pbf` reader, Geofabrik region index and
file fetch, OSM tag tables, country outlines and lists, Overpass route sources) lives inside
two feature modules and is imported by five others. `maps` imports `layers` and `roads`,
`layers` and `roads` import `maps`, and `maps` (registered #21) drives `roads` (#55),
`layers` (#37) and `streets` (#56) through `ctx.services` for country files.

**Affected files.**
- `apps/server/src/modules/maps/country-files.ts` (imports `layers/adapters/pbf.ts`,
  `geofabrik-file.ts`, `geofabrik-regions.ts`, `osm-tags.ts`; calls
  `ctx.services.roads.buildFromCountryFile` at :249, `ctx.services.layers.readCountryFile`
  at :267, `ctx.services.streets?.…` at :417, :499, :538).
- `apps/server/src/modules/maps/map-data.ts` (imports `layers/store.ts`, `borders.ts`,
  `countries.ts`, `roads/plan.ts`; reads `services.layers?`, `roads?`, `streets?` at :409-469).
- `apps/server/src/modules/layers/adapters/overpass.ts`, `osm-tags.ts` → `maps/route-finder/{overpass,sources}.ts`;
  `layers/population.ts` → `maps/imagery/cog.ts`.
- `apps/server/src/modules/roads/plan.ts` → `maps/route-finder/sources.ts`; `roads/*` → `layers/*` (6 edges).
- `layers/borders.ts` is also imported by `households`, `tools`, `weather`; `layers/countries.ts`
  by `streets`, `weather`.

**Evidence.** `ar/server.txt`: runtime SCC `layers maps roads`; mutual pairs
`layers <-> maps: 3 / 12`, `maps <-> roads: 2 / 1`.

**Recommended solution.** Move the pure, stateless files into one neutral place (a module
`modules/osm/` or `core/geo/`): `pbf.ts`, `osm-read.ts`, `osm-tags.ts`, `geofabrik-*.ts`,
`borders.ts`(+json), `countries.ts`(+json), `route-finder/sources.ts`, `overpass.ts`
transport, `imagery/cog.ts` reader. Pure file moves with re-exports first, then update
imports. Separately, consider moving the country-file orchestration (`country-files.ts`)
into its own module registered after `roads` and `streets`, so the dependency points one way.

**Expected benefit.** Removes the cycle; `maps` (18.6k lines, the largest server module)
loses an unrelated responsibility; roads/streets/weather depend on a small library instead of
two features. **Effort:** 1 day for moves; 1-2 days for the orchestration move.
**Regression risk:** Low (moves); Medium (orchestration; covered by country-file and roads tests).
**Acceptance criteria.** `ar/graph.mjs` reports no runtime SCC containing `maps`; no module
imports `maps/route-finder/*` or `layers/adapters/*` except through the new location.

---

## AR-4 Map layers are wired into `maps` by hand, which creates the web's one cross-feature cycle and a 2,000-line composition root

**Category:** High

**Description.** Each feature that shows something on the map exports layer specs and hooks,
and `maps` imports every one of them by name in four places. Features in turn import
`EMPTY`/`FeatureCollection` from `maps/map/overlays.ts`, so a file cycle results. The
`mapTools` registry (`map-chrome.tsx`) shows the codebase already knows a registry pattern;
overlays do not use one. `MapsPage` is a single function component from line 185 to 2199
with 37 `useEffect`, ~40 pieces of state and ~45 feature hooks.

**Affected files.**
- `apps/web/src/features/maps/map/overlays.ts:8-16` (imports celestial-navigation, heard,
  households, layers, nuclear, propagation, repeaters, satellites), `:104` (`EMPTY`).
- `apps/web/src/features/maps/print/overlays.ts:29-30` (heard, repeaters again for print).
- `apps/web/src/features/maps/browse/use-phone-browse.tsx` (heard, satellites again).
- `apps/web/src/features/maps/maps-page.tsx:185-2199` (`useSatellitesOnMap`,
  `useRepeatersOnMap`, `useMeshOnMap`, `useRangeOnMap`, heard, celestial, compass …).
- `apps/web/src/features/satellites/map.tsx:29`, `apps/web/src/features/households/map.ts:16`
  (import `EMPTY` back from overlays).

**Evidence.** `ar/scc2.mjs`: file cycle `satellites/map.tsx → maps/map/overlays.ts →
satellites/map.tsx` (with `households/map.ts`). Folder-level: `maps <-> repeaters 11/43`,
`maps <-> propagation 1/44`, `maps <-> nuclear 4/34`, `maps <-> heard 6/13`.

**Recommended solution.** (1) Move `EMPTY`/`FeatureCollection` to `maps/lib/` (breaks the
cycle; minutes). (2) Introduce an overlay registry alongside `mapTools`: each feature
exports `{ id, layers(theme), printLayers?, phoneEntry?, useOnMap? }` and one list in
`maps` (or the feature itself) registers it; `overlays.ts`, `print/overlays.ts` and
`use-phone-browse.tsx` iterate it. Move one overlay at a time. (3) As overlays move out,
the corresponding effects leave `maps-page.tsx`.

**Expected benefit.** A new map layer is added in its own feature; the screen, print and
phone sheet cannot disagree about which layers exist; `maps-page.tsx` shrinks.
**Effort:** (1) 0.5 hour; (2) 3-5 days; (3) follows (2).
**Regression risk:** Medium (map rendering, print and phone layout; covered by
`layout.test.tsx`, `map-furniture.test.tsx`, `phone-layout.mobile.spec.ts`, `maps.iphone.spec.ts`).
**Acceptance criteria.** No file cycle across features in `ar/scc2.mjs`; adding a dummy
overlay needs no edit to `overlays.ts`, `print/overlays.ts` or `use-phone-browse.tsx`;
`maps-page.tsx` has measurably fewer effects; map e2e specs pass.

---

## AR-5 The search layer is tangled with Reference, meaning and Answers (5-module runtime cycle)

**Category:** Medium

**Description.** `search`, `semantic`, `retrieval`, `answers` and `kiwix` form one cycle
through small shared constants and helpers, and `search/service.ts` (1,943 lines) doubles as
a library of scoring and reference-gathering functions that `kiwix` and `retrieval` import.

**Affected files / evidence.**
- `search/intent.ts:22` imports `TOPICS` from `kiwix/routing.ts`; `kiwix/routing.ts` imports
  `search/query.ts`, `search/stem.ts`.
- `kiwix/index.ts:28` imports `gatherParts, referenceBudgets, referenceClock` from `search/service.ts`.
- `search/service.ts:19` imports `BUILT_IN_MODEL_ID` from `semantic/built-in-model.ts`;
  `semantic/index.ts` imports `search/service.ts` types.
- `semantic/providers.ts` imports `answers/address.ts`; `retrieval/explain.ts` imports
  `search/{fusion,keyword,query,score}.ts` and `semantic/providers.ts`; `answers/index.ts`
  imports `retrieval/index.ts`.
- `settings/service.ts:11-12` (a core service created in `app.ts`) imports
  `answers/address.ts` and `https/names.ts`.
- `ar/server.txt`: runtime SCC `answers kiwix retrieval search semantic`.

**Recommended solution.** Move the shared vocabulary to the lowest owner or to
`packages/shared`: `TOPICS` to `search/` (or shared), `BUILT_IN_MODEL_ID` to a constants
file, `parseModelServerAddress` and `parseName/splitNames` to `core/` or shared. Split
`search/service.ts` into `service.ts` (the service) and `reference-parts.ts` (gather,
budgets, clock) that `kiwix` imports.
**Expected benefit.** A one-way stack (search → semantic → retrieval → answers → chat); the
core settings service no longer depends on features. **Effort:** 1 day.
**Regression risk:** Low (moves of pure code). **Acceptance criteria.** No runtime SCC among
these five; `settings/` imports nothing from `modules/*`; search tests pass.

---

## AR-6 The service-registry contract in the docs is not what the code does

**Category:** Medium

**Description.** `architecture.md:290` and `server-modules.md:35` say a module may use the
services of modules registered before it. The code calls services of later modules in 36
places (by request time everything is registered, so it works). Some call sites guard with
`?.` although every service is typed non-optional, others do not, so a reader cannot tell
which modules are really optional; nothing detects a call made during registration, which is
the case that would actually fail.

**Affected files / evidence.** (`ar/order.mjs`) e.g. `search/service.ts:844,976,1474` →
`households`, `database`; `storage/index.ts:52` → `database?.`; `documents/index.ts:105,154`
→ `books?.`, `catalog?.`; `maps/map-data.ts:409-469` → `layers?.`, `roads?.`, `streets?.`;
`chat/index.ts`, `chat/run.ts:130` → `tools`; `manage/cleanup.ts` → 16 later modules;
`device/index.ts` → `backup`, `database`, `downloads`. Optional chaining: `streets?.` ×5,
`layers?.` ×4, `roads?.` ×3, `database?.` ×2, others once; `interface Services` declares none
optional.

**Recommended solution.** Restate the rule as it is: "register synchronously; read other
services only inside handlers, jobs and callbacks, never in the body of `register*`". Enforce
it cheaply: wrap `ctx.services` in a Proxy during registration in `app.ts` that throws on a read
of a not-yet-registered name (development/test only). Remove `?.` where the service always
exists, or make the few truly optional services optional in their type.
**Expected benefit.** Order mistakes fail at start in tests rather than at first use; the type
tells the truth. **Effort:** 0.5-1 day. **Regression risk:** Low.
**Acceptance criteria.** Docs state the real rule; a test app starts with the Proxy check on;
no `services.x?.` for a service whose type is non-optional.

---

## AR-7 Generic server helpers live inside feature modules and are re-implemented

**Category:** Medium

**Description.** Several helpers every module needs are owned by one feature, so features
import each other for utilities, and others write their own copy.

**Affected files / evidence.**
- `Content-Disposition`: `contentDisposition` in `notes/attachments.ts:230` (used by board,
  contacts, network) and a second copy in `documents/http.ts:47-53`; hand-built with RFC 5987
  in `maps/index.ts:501,531`; plain `filename="${…}"` in `repeaters/index.ts:288`,
  `weather/index.ts:315`, `backup/index.ts:107`, `backup/automatic.ts:712`,
  `export-all/index.ts:246`, `https/index.ts:89`, `layers/index.ts:321`, `semantic/index.ts:533`.
- File ingest: `documents/file-types.ts` (imported by audiobooks, catalog, kiwix, links,
  webpages) and `documents/staging.ts` (audiobooks, kiwix, webpages).
- `SPACE_RESERVE_BYTES` from `storage/service.ts` (database, imports, kiwix, portable).
- `VERSION` lives in `core/version.ts` but `backup/archive.ts:19` and `portable/index.ts:48`
  import it via `system/index.ts` (a module's register file).
- `readiness/drill.ts:30`, `device/index.ts:18` import `lastDownloadedBackup` from `backup/index.ts`.

**Recommended solution.** Move `contentDisposition` to `core/` (one implementation) and use it
in every download route; move `file-types.ts` and `staging.ts` to `core/ingest/` (or keep in
documents but export through a documented `documents/public.ts`); import `VERSION` from
`core/version.ts`. Pure moves.
**Expected benefit.** Fewer cross-feature edges (about 25), one correct filename header
(non-ASCII names survive everywhere). **Effort:** 0.5-1 day. **Regression risk:** Low.
**Acceptance criteria.** One `contentDisposition`, used by all `Content-Disposition` headers
with a variable name; no module imports another module's `index.ts` for a constant.

---

## AR-8 Bounded reading of an HTTP response is re-implemented eleven times

**Category:** Medium

**Description.** `core/http.ts` gives a guarded `fetch` but no way to read a body with a size
limit, so each caller writes the same loop (check `content-length`, iterate `response.body`,
count bytes, throw past a limit, concat).

**Affected files.** `catalog/kiwix.ts:183`, `repeaters/fetch.ts:54`, `update/index.ts:240`,
`network/service.ts:312`, `layers/adapters/http.ts:64`,
`layers/adapters/ourairports-frequencies.ts:134`, `weather/sources.ts:402`,
`maps/os-names/source.ts:77`, `maps/imagery/ranges.ts:123`, `maps/imagery/aerial-sources.ts:150`,
`maps/route-finder/overpass.ts:300`; interface at `core/http.ts:148-151`.

**Evidence.** `grep -rn "for await (const chunk of (response|res|answer).body"`: 11 hits, 36
`MAX_BYTES`/`content-length` checks in modules.

**Recommended solution.** Add `readBounded(response, maxBytes, tooMuch)` (and `readJsonBounded`)
to `core/http.ts` with tests; replace callers one by one (the large, streamed downloads that go
through the download manager stay as they are).
**Expected benefit.** One audited limit implementation; ~200 lines removed.
**Effort:** 1 day. **Regression risk:** Low. **Acceptance criteria.** No hand-written bounded
body loop outside `core/http.ts` and the download manager; module tests pass.

---

## AR-9 Web shared infrastructure lives in feature folders, so 44 of 58 features are one dependency knot

**Category:** Medium

**Description.** `web-screens.md` says `features/<name>/` is "one folder per screen or feature",
but several folders are libraries used across the app: the map engine and style helpers, PDF
naming and picture types, the made-PDF actions, the print kit, diagrams. Features depend on each
other through these, so there is no dependency direction among features and nothing stops a
real cycle (AR-4 is the one that formed).

**Affected files / evidence** (`ar/web.json`, number of features importing):
`print-kit` 19 + `print-kit/use-kit-pdf` 16; `library/made/pdf-actions` 17;
`households/home` 16; `maps/map/engine` 11; `maps/data` 11; `maps/lib/style` 10;
`maps/map/overlays` 10; `maps/print/paper` 9, `maps/print/sheet` 9; `maps/lib/view` 9.
`pdfFileName` and the `PdfPicture` type are imported from `features/maps/print/pdf.ts` by
nuclear, propagation, household-book, household-papers and library (only for those two names).
`ar/web.txt`: one SCC of 44 features; 44 mutual pairs.

**Recommended solution.** Name the libraries and give them a direction: move generic pieces
to `src/lib/` or a clearly marked shared folder (`lib/pdf/` for `pdfFileName`, `PdfPicture`,
`made-pdf`, `pdf-actions`; `lib/map/` for engine, style, view, geo). Leave screen code in
features. Then add a test in the style of `lib/one-product.test.ts` that fails when a file in
`lib/` or a marked shared folder imports a screen feature. Move one library per change with
re-exports.
**Expected benefit.** A visible layering (lib ← shared kits ← features ← shell); smaller
blast radius per change. **Effort:** 2-3 days in small steps. **Regression risk:** Low (moves),
mostly import churn. **Acceptance criteria.** The direction test exists and passes; the
feature-level SCC is reduced to genuinely related features (target: no SCC larger than a
handful); `web-screens.md` lists the shared folders.

---

## AR-10 Live-event names are untyped strings on both sides

**Category:** Medium

**Description.** The server publishes `{ type: string }` (`core/events.ts:7-14`) and the web
keeps the authoritative list of types and their query-key effects in a `Record<string, …>`
(`apps/web/src/lib/events.tsx:22-104`). Today the two sets agree (48 types each, checked with
grep), but nothing enforces it: a typo or a renamed event silently stops screens refreshing.
Two publishers build types dynamically (`households/service.ts:556-564`,
`manage/cleanup.ts:752`).

**Recommended solution.** Add `export type ServerEventType = "documents.changed" | …` (or a
`const` array) to `packages/shared`; type `AppEvent.type` with it and the web map as
`Record<ServerEventType, string[][]>` so a missing or unknown entry is a compile error.
**Expected benefit.** Event drift caught by `pnpm typecheck`. **Effort:** 0.5 day.
**Regression risk:** Very low. **Acceptance criteria.** Publishing an unknown type or leaving
one out of `invalidations` fails typecheck.

---

## AR-11 `packages/shared` mixes the API contract with browser-only data and logic in one barrel

**Category:** Medium

**Description.** The package is described as "API types and pure helpers used by both sides",
but `src/index.ts` re-exports 106 files including large data tables used only by the browser.
The package already has subpath exports for some heavy parts (`./sky`, `./games/*`,
`./radio-frequencies-data`), so the pattern exists but is applied unevenly. The server, which
runs TypeScript directly, loads the whole barrel at start.

**Evidence** (`ar/shared.mjs`, runtime exports referenced by name): web-only files total about
7,900 lines, e.g. `power-devices-data.ts` (2,637 lines, `index.ts:77`),
`emergency-templates-data.ts` (2,642, through `emergency-templates.ts`, `index.ts:33`),
`rations.ts`, `radio-licence-statements.ts`, `wmm.ts`, `country-languages.ts`; the source folder
is 1.5 MB. (Whether the start-up memory matters on a Pi is for the performance auditor to measure.)

**Recommended solution.** Move browser-only data behind subpath exports like the existing
ones (`@outpost/shared/power-devices-data`, `…/emergency-templates`), one file per change;
keep the barrel for types and helpers both sides use.
**Expected benefit.** A clearer contract; the server stops loading data it never uses.
**Effort:** 0.5-1 day. **Regression risk:** Low (import paths only; typecheck catches misses).
**Acceptance criteria.** No file over ~500 lines of data in the root barrel unless the server
uses it; typecheck and both test suites pass.

---

## AR-12 Documentation of the architecture has drifted from the code in several places

**Category:** Low

**Evidence.**
- Registration rule: see AR-6 (`architecture.md:290`, `server-modules.md:35`).
- Queues (`server-modules.md:64-66`) list 13 queues; code also uses `network`, `propagation`,
  `streets`, `audiobooks`. "`ocr` and every queue from `manage` on run one at a time" implies
  others do not, but every queue defaults to 1 (`core/jobs.ts:202`) except `download` and
  `index` (`app.ts:219-223`); `setConcurrency(…, 1)` in `webpages/index.ts:229`,
  `manage/index.ts:50`, `kiwix/add-files.ts:101` is therefore redundant.
- `web-screens.md:209` says PDFs are made by `features/maps/print/pdf.ts`; most papers now use
  the print kit (pdfmake), and `maps/print/pdf.ts` is used for the printed map page and, by
  others, only for `pdfFileName`/`PdfPicture`.
- `architecture.md:363-367`: the pdfmake and `sax` rows appear twice, with contradictory text
  ("other papers still use Outpost's own PDF writer" vs "every other paper is laid out with it
  too"); the second matches the code.
- `modules/index.ts:1-5` and the layout tables omit that `access`, `storage`, `system` and
  `settings` are registered in `app.ts:24-26,160-162` before the list.
- `households.md:191-203`: see AR-1.

**Recommended solution.** One docs pass correcting these; list queues from a constant in code.
**Effort:** 1-2 hours. **Regression risk:** None (redundant `setConcurrency` calls may stay).
**Acceptance criteria.** Each item above matches the code; no duplicated licence rows.

---

## AR-13 Large modules keep the service, routes and helpers in `index.ts`, unlike most modules

**Category:** Low

**Description.** 27 modules split `service.ts` from `index.ts`; others put everything in the
register function's file: `portable/index.ts` 1,281 lines (`registerPortable` from line 387,
~900 lines of closure), `kiwix/index.ts` 1,139, `semantic/index.ts` 693, `database/index.ts`
625, `emergency-plans/index.ts` 606, `streets/index.ts` 602. Other modules then import from
these files (`satellites/wikipedia-offline.ts:13` → `kiwix/index.ts`), pulling in route code.
**Recommended solution.** When one of these is next changed, move its service into `service.ts`
and leave `index.ts` as routes + wiring (as `documents`, `notes`, `layers` do). No big-bang.
**Effort:** ~0.5 day per module. **Regression risk:** Low.
**Acceptance criteria.** No module imports another module's `index.ts`; the largest `index.ts`
files are under ~500 lines.

---

## AR-14 Small remaining cycle: `documents↔ocr`

**Category:** Low

**Evidence.** `documents/ocr.ts` imports `ocr/host.ts`, `ocr/tesseract-assets.ts`,
`ocr/types.ts`; `ocr/pdf-pages.ts` imports `documents/pdf-source.ts` (`ar/server.txt`).
**Recommended solution.** Move `pdf-source.ts` (a PDF reading helper) beside the other PDF code
in a neutral place, or have `documents` pass a page source into OCR.
**Effort:** 1 hour. **Regression risk:** Low. **Acceptance criteria.** No `documents`/`ocr` SCC.

---

## Implementation order (lowest risk first)

1. AR-4 step 1 (move `EMPTY`), AR-14, AR-12, AR-10 — hours each, near-zero risk.
2. AR-1 step 1 (household table guard test) — closes the one silent-data-orphan gap.
3. AR-7, AR-8, AR-5, AR-3 moves — pure relocations, each its own change.
4. AR-2 owner methods, AR-6 registration check.
5. AR-9, AR-11 — import churn in small steps.
6. AR-1 registry and AR-4 overlay registry — the larger structural changes, after the guards exist.
7. AR-13 opportunistically.

## Looked at and found sound

- **`core/` layering**: no file under `core/`, `db/` or `config.ts` imports a feature module.
  `web/src/lib` imports no feature; only the shell components (`nav.ts`, `sidebar.tsx`,
  `app-shell.tsx`, …) import features, which is expected.
- **Job system**: one queue implementation (`core/jobs.ts`), 37 registrations through
  `ctx.jobs.register`, consistent `module.action` type names, `TASK_KINDS` checked by
  `test/tasks.test.ts`; `ctx.jobs.list` without `types` appears only in whole-system places
  (manage, shares, device vitals) where every kind is meant.
- **Download manager**: large fetches use `registerFetcher` (maps extracts, imagery, layers
  queries, propagation data and P.533 maps); small fetches use the guarded `createHttpClient`
  consistently (13 modules). No raw outbound `fetch` outside the model-server clients.
- **Table coverage**: `test/table-coverage.test.ts` forces a decision per table for erase,
  database groups, backup restore and the drive. A good pattern to copy for AR-1 and AR-10.
- **Live events and query keys**: server and web event sets agree today; query keys use
  feature prefixes (44 literal prefixes, ~40 key factories); a few key prefixes not refreshed by
  any event (`health`, `help`, `understand`, `directions`, `world-outline`) are static or
  local data, which is correct.
- **Household write guard**: `households/opened-for.ts` is used by every per-household writer
  (supplies, emergency plans, readiness, garden, papers); power's nullable-household plans are a
  documented exception.
- **Aggregator modules** (`tools`, `household-papers`, `export-all`, `settings` screen) depend on
  many others by nature; this is fine as long as they are leaves, which they are.
- **Direct `fetch` in the web app** is limited to uploads, streams, keep-alive saves and static
  files, as the docs allow.
- **Out-of-reach app and service worker**: isolated under `features/kept` and `sw/`, decisions in
  plain functions; not re-audited in depth.

## Not covered

- Code-level duplication, naming and function complexity inside modules (auditor 1), except
  where it is a cross-module reuse issue (AR-7, AR-8).
- Performance and memory of the shared barrel, map page and search (auditor 3).
- Dependencies, licences and package structure beyond `packages/shared` (auditor 4).
- Security of the guard, HTTP client, header values and uploads (auditor 5).
- Test coverage and the wider docs set (auditor 6), except architecture docs (AR-12).
- `e2e/`, `scripts/`, `engines/` and `deploy/` structure were only listed, not analysed.
- Games (`features/games`, 21.7k lines; `packages/shared/src/games`) were not examined beyond
  the import graph.
