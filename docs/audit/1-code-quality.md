# Audit area 1: Code quality

Auditor: code quality (duplication, dead code, complexity, naming, abstraction, hard-coded values).
Repository state: `16ce828d` (6 Dec 2026). Read-only; no file in the repository was changed.

## How this was measured

Analysis scripts (all read-only; the measuring scripts and their outputs such as `graph.out` were throwaway and are not in the repository):

- `graph.mjs`: import graph over every tracked `.ts/.tsx/.mjs` file (relative, `@/` and
  `@outpost/shared` subpath imports, `import()`, `new URL()`, `vi.mock`), then every
  top-level `export function|const|class|type|interface` counted by whole-word occurrence in
  every *other* file, split into app and test use. Output `graph.out`: 12 orphan files
  (all but two are entry points, `.d.ts` or the Vite alias `no-elk.ts`), 249 exports with no
  use outside tests (most are pure functions tested directly, which is fine), 84 of them in
  `packages/shared`.
- `funcs.mjs`: length of every top-level function (declaration to its column-0 closing brace).
  8,568 functions; 102 longer than 300 lines; 35 React components longer than 300 lines.
- `dupes.mjs`: copy-paste detector, windows of 10 normalised non-trivial lines repeated
  across files (data files excluded). Only 47 file pairs share any window — low for ~700k lines.
- `routes.mjs`: server `/api/...` routes whose static prefix appears in no web, e2e or script
  source (13; 11 are documented in `docs/api.md` as public API).
- `biome check .` (read-only): clean apart from 4 infos in `scripts/fishing-species.mjs` and one e2e spec.
- Targeted `grep` for repeated helper definitions (`listWords`, `hostOf`, `megabytes`,
  `goneSignal`, `isBoolean`, `Intl.DateTimeFormat`, `localStorage`, user agents, env reads).

Every dead-code claim below was re-checked with `grep -rw` across `apps`, `packages`, `e2e`,
`scripts`, Vite config and docs.

## Summary

| ID | Title | Category | Effort |
|---|---|---|---|
| CQ-1 | `MapsPage` is one 2,015-line component | High | 4–6 days |
| CQ-2 | API contract declared twice and drifting (server types vs `packages/shared`) | High | 3–5 days |
| CQ-3 | Leftover UI from the Offline maps "by place" redesign | Medium | 2–3 h |
| CQ-4 | Superseded household binder still has generator, hooks, component and an uncalled endpoint | Medium | 3–6 h |
| CQ-5 | Shared helpers exist but are bypassed by local copies | Medium | 1 day |
| CQ-6 | Date and time formatting re-made ~80 times; some ignore region and the 12-hour clock | Medium | 1 day |
| CQ-7 | Four browser-storage wrappers plus 68 hand-written `localStorage` calls | Medium | 1–1.5 days |
| CQ-8 | Oversized React components (35 over 300 lines) and `book.ts` | Medium | ongoing, 1–2 days each |
| CQ-9 | Server service factories and `applyMerge` of 1,000–1,600 lines | Medium | 1–2 days each |
| CQ-10 | Two hand-written in-memory WASI shims (P.533 and VOACAP) | Medium | 1 day |
| CQ-11 | Remaining dead exports, a dead verifier and two uncalled routes | Low | 2–3 h |
| CQ-12 | Server micro-helpers copied: `goneSignal`, `sha256`, `megabytes` (mixed units) | Low | 3–4 h |
| CQ-13 | Web micro-helpers copied with drift: `listWords`, `hostOf`, `capital`, `escapeXml`, bbox `overlaps`, `isTyping` | Low | 4–6 h |
| CQ-14 | Tile-pyramid writing duplicated in imagery `aerial.ts` and `sentinel.ts` | Low | 3–4 h |
| CQ-15 | Chess and draughts boards duplicate the keyboard grid and drag code | Low | 4–6 h |
| CQ-16 | Wizard step list copied in four screens | Low | 1–2 h |
| CQ-17 | Six names for three User-Agent strings; one with a hard-coded version | Low | 1 h |
| CQ-18 | Environment variables read outside `config.ts` | Low | 1 h |
| CQ-19 | Naming drift: request-type suffixes and -ise/-ize identifiers | Low | convention only |

Counts: Critical 0, High 2, Medium 8, Low 9.

---

## CQ-1 `MapsPage` is one 2,015-line component

- **Category:** High (significant debt)
- **Description:** `MapsPage` is a single function component holding the map, opening things,
  drawing a route, overlays, moving a saved place, all map interactions, saving places, file
  drop, layout and contour lines. Every state change re-runs a 2,000-line render function,
  every effect shares one closure, and the file is the most-edited hotspot of the web app.
  It is a long way past any reviewable size and past the next largest component (702 lines).
- **Affected files:** `apps/web/src/features/maps/maps-page.tsx:185-2199` (component),
  section markers at lines 346 (map itself), 465 (opening things), 556 (drawing a route), 641
  (overlays), 740 (moving a place), 870 (what the person does on the map, ~385 lines), 1254
  (saving places), 1288 (dropping files), 1301 (layout), 1327 (contour lines, ~450 lines),
  1775 (JSX return, ~425 lines).
- **Evidence:** `funcs.mjs`: 2,015 lines. Inside it: 130 hook calls (117 at the top level),
  37 `useEffect`, 16 `useCallback`, 11 `useState`, 7 `useRef`, 7 `useMemo`; the file has 103
  import statements and 8 `biome-ignore lint/correctness/useExhaustiveDependencies` (the most
  of any file; next is 4).
- **Recommended solution:** Extract one custom hook per existing section, in the order the
  sections already exist, without changing behaviour: `useContourLines` (1327-1775) first,
  then `useMovePlace`, `useRouteDrawing`, `useMapOverlays`, `useMapDrop`, `useMapGestures`.
  Each hook takes the engine and the few state values it needs and returns what the JSX uses.
  Split the JSX return into the existing chrome components where they already exist
  (`map-chrome.tsx`, `side-panel.tsx`). No new state library, no context unless a value is
  passed through more than two levels.
- **Expected benefit:** Reviewable units (each under ~300 lines), effects whose dependency
  lists can be checked by the linter instead of suppressed, smaller re-render surface, and
  tests that can drive one behaviour at a time.
- **Estimated effort:** 4–6 days, one hook per PR.
- **Regression risk:** Medium-high: the map is the busiest screen, effects are ordered, and
  several depend on refs shared across sections. Mitigate with the existing maps tests and e2e
  maps specs run after every extraction, one section per change.
- **Acceptance criteria:** `MapsPage` under 600 lines; no extracted hook over 400 lines;
  `useExhaustiveDependencies` suppressions in the maps page area not increased; maps unit
  tests, `pnpm e2e` maps specs, typecheck and lint pass after each step; no visible change.

## CQ-2 API contract declared twice and drifting

- **Category:** High (architecture / significant debt). Cross-area with Architecture.
- **Description:** `docs/architecture.md` says API types live in `packages/shared` so "the API
  contract is checked by the compiler on both sides", and `docs/development/web-screens.md`
  says "Types from `@outpost/shared`; never redeclared". In practice:
  1. Several server modules declare their own response types with the same names as the
     shared ones instead of importing them, and they have drifted.
  2. Request bodies are validated by inline zod schemas on the server; the shared request
     types are hand-written in parallel and many are referenced by nobody.
  3. Web calls type response envelopes inline at the call site (`api.get<{ markers: MarkerDto[] }>`).
  So nothing makes the compiler compare what the server returns with what the web reads.
- **Affected files (examples):**
  - `apps/server/src/modules/search/service.ts:125` `SearchResponse` vs
    `packages/shared/src/search.ts:132`: shared has `notInLibrary?`, `apart?`, `looseHeld?`
    that the server interface lacks (the server sets `notInLibrary` and `apart` anyway at
    `service.ts:1209-1210`, untyped); `card` and `householdShown` are required on the server,
    optional in shared.
  - `apps/server/src/modules/semantic/index.ts:28` `SemanticStatus` vs `packages/shared/src/semantic.ts:24`
    (shared lacks `installed`, `reason`, `name`, `licence`, `madeBy`, `languages`, `dimensions`, `bytes`, `threads`).
  - `apps/server/src/modules/portable/index.ts:182` `PortablePlan` copied from
    `packages/shared/src/portable.ts:118` (shapes now differ in `earlierCopies` nesting/comments);
    `PortableRequest` (`portable/index.ts:126`, zod-inferred) vs `shared/portable.ts:16`;
    `PortablePlatform` (`portable/launchers.ts:11`) vs `shared/portable.ts:2`.
  - Unused shared request/response types (no reference anywhere): `BoardPostInput`,
    `BoardEditInput`, `BoardRemoveInput` (`shared/board.ts`; server uses `postBody` zod at
    `modules/board/index.ts:45`), `CatalogDownloadRequest`, `DeleteCollectionRequest`,
    `MoveCollectionRequest`, `SetClockRequest`, `TagListResponse`, `SaveKeyBody`,
    `SavePrivateKeyBody`, `ExportStartRequest`, `HighlightSearchResponse`,
    `HighlightsToNotesBody`, `HouseholdPeopleInput`, `ReferenceBooksResponse`,
    `RouteCreateRequest`, `RoutePointsRequest`, `MeshOnMapInput`, `DuplicateNoteBody`,
    `RestoreNoteVersionBody`, `EventLogQuery`, `RoutineCheckDoneInput`, `RoadCoverageRequest`,
    `RoadCountriesRequest/Response`, `RoutePreviewRequest`, `ListServerSharesRequest`,
    `ReconnectShareRequest`, `StreetsBuildRequest/Response` (full list in `graph.out`).
  - 160 inline envelope types in web `api.*<{ ... }>` calls, e.g. `apps/web/src/features/maps/data.ts`
    (12), `power/data.ts` (10), `repeaters/data.ts` (8).
- **Evidence:** `join` of shared exported type names against server/web declarations; field
  diff of the three interfaces above (commands in the transcript); `graph.out` unused list.
- **Recommended solution:** Incrementally, per module: (a) delete the server copy and import
  the shared type, adding `satisfies SharedType` on the route's return so the compiler compares
  them; (b) where the server validates with zod, either export the zod schema's inferred type
  from shared or delete the unused hand-written shared request type; (c) name response
  envelopes in shared (`MarkersResponse`) when touched. Start with search, semantic, portable.
  Do not introduce a code generator.
- **Expected benefit:** The contract becomes compiler-checked as the architecture claims;
  drift like the `SearchResponse` fields cannot recur silently; ~45 dead types go.
- **Estimated effort:** 3–5 days across modules; 2–4 h per module.
- **Regression risk:** Low at runtime (types only); medium in effort because aligning types
  will surface real mismatches that need a decision each.
- **Acceptance criteria:** No server-declared interface duplicates a shared one by name for
  search, semantic and portable; those routes' handlers `satisfies` the shared response type;
  every shared `*Request|*Input|*Body` type is either used by web or server or removed;
  typecheck passes on all packages.

## CQ-3 Leftover UI from the Offline maps "by place" redesign

- **Category:** Medium (maintainability; dead code)
- **Description:** Commit `4d8dd5d9` (23 Nov, "Offline maps by place") replaced the per-item
  dialogs with place-based ones (`RemovePlaceDialog`, `PlaceUpdatesDialog`). The old ones and
  their wording remain, compiled and type-checked but never rendered.
- **Affected files:**
  - `apps/web/src/features/maps/data-page/remove-dialog.tsx:22-254` — `freesLine`,
    `WHAT_STOPS`, `RemoveFile`, `RemoveNames`, `RemoveRoads`, `RemovePlaces`,
    `RemoveStreets`, `RemoveDialog` (~230 lines; only `removable`, `removeLines`,
    `freesTotal`, `RemovePlaceDialog` are used).
  - `apps/web/src/features/maps/data-page/update-dialog.tsx:276-321` — `UpdatesDialog`.
  - `apps/web/src/features/maps/data-page/words.ts` — unused: `NOT_ADDED` (33),
    `activeLine` (152), `FILE_EXPLAINER` (158), `DELETE_TITLE` (161), `KEEP_TITLE` (162),
    `deleteDetail` (164), `KEEP_DETAIL` (169), `AWAY_LINE` (172), `keptFileLine` (174),
    `staleItems` (212), `staleLine` (218), `olderFiles` (233); `statusSentence` (139) and
    `askedLine` (180) are used only by `words.test.ts`.
  - `apps/web/src/features/maps/data-page/use-map-data.ts:139` — `useCheckSizes`.
  - `apps/web/src/features/maps/home-place.tsx` — whole file; its last importer went in
    `3dc65aaf` (6 Dec), yet `docs/development/households.md:250` still names it.
- **Evidence:** `graph.out` (internal=0, tests=0 for each); `grep -wc` shows `RemoveFile` etc.
  occur only at their definition and inside `RemoveDialog`; `RemoveDialog`/`UpdatesDialog`
  have no importer.
- **Recommended solution:** Delete the listed symbols and file; delete tests that only test
  removed words; update the households doc line.
- **Expected benefit:** ~330 fewer lines in the busiest feature folder; no confusion over
  which dialog is live.
- **Estimated effort:** 2–3 hours.
- **Regression risk:** Low (typecheck proves nothing references them).
- **Acceptance criteria:** Symbols and file removed; `grep -rw` finds no reference; web
  typecheck, lint and `map-data-page.test.tsx` pass; docs line updated.

## CQ-4 Superseded household binder leftovers

- **Category:** Medium (maintainability; dead code with a server tail)
- **Description:** `/prepare/binder` now redirects to `/prepare/book` (`apps/web/src/app.tsx:241`).
  The binder's web generator, status line and hooks remain, used only by tests, and the server
  still serves `POST /api/household-binder/made`, which no screen calls any more (only server
  tests do). The server's binder status is still read by the book service
  (`apps/server/src/modules/household-papers/index.ts:46-52`), so the server part needs a
  decision rather than a blind delete.
- **Affected files:**
  - `apps/web/src/features/household-papers/binder.ts` (249 lines; `binderPages`,
    `partPages`, `partHolds` used only by `household-papers.test.tsx`; its `BinderSources`
    type is used by `binder-places.ts`).
  - `apps/web/src/features/household-papers/binder-line.tsx` (`BinderHomeLine` unused; only
    `partsWords` imported, by a test).
  - `apps/web/src/features/household-papers/data.ts:98-118` (`useBinderStatus` used only by
    the unused `BinderHomeLine`; `useBinderMade` unused).
  - `apps/server/src/modules/household-papers/index.ts:100-102` and `binder.ts` (126 lines).
- **Evidence:** `graph.out` (binder-line.tsx is test-only; `useBinderMade` tests=0);
  `grep -rn "household-binder/made"` hits only server code and server tests.
- **Recommended solution:** Remove the web binder generator, line and hooks (move
  `BinderSources` next to `binder-places.ts` if still needed). Then decide on the server: if
  the book only reads the binder record for a one-off migration, fold that into the book
  service and remove the binder endpoints and service; otherwise document why it stays.
- **Expected benefit:** ~430 web lines and possibly ~130 server lines and two endpoints gone;
  one "papers" concept instead of two.
- **Estimated effort:** 3–6 hours (web part 1–2 h).
- **Regression risk:** Low for web; medium for server (the book reads `binder.status()`).
- **Acceptance criteria:** No web code references the binder generator or `/api/household-binder*`;
  server decision recorded; household-book and household-papers tests pass.

## CQ-5 Shared helpers exist but are bypassed by local copies

- **Category:** Medium (DRY; inconsistent behaviour)
- **Description:** Helpers written for exactly these jobs sit unused or under-used while
  modules re-implement them, sometimes with different rules.
- **Affected files:**
  - Bearing to words: `packages/shared/src/weather.ts:583-584` `compassWord` (exported, no
    user) vs identical 8-point tables in `apps/server/src/modules/roads/directions.ts:173`,
    `apps/server/src/modules/streets/narrative.ts:25`, `apps/web/src/features/nuclear/words.ts:31-32`
    (`compass`), `apps/web/src/features/maps/find-route/words.ts:26`; 16-point tables in
    `packages/shared/src/compass.ts:168` (`compassPoint`), `packages/shared/src/weather-zambretti.ts:111`,
    `apps/web/src/features/maps/lib/geo.ts:119`.
  - Callsigns: `packages/shared/src/radio-licence.ts:38-44` `normaliseCallsign` and
    `isPlausibleCallsignText` (no user) vs the server's own rule
    `apps/server/src/modules/settings/service.ts:180-186` (`/^[A-Z0-9/]+$/`, more permissive),
    `packages/shared/src/propagation-plans.ts:44` `PLAN_CALLSIGN`, and inline normalisation in
    `apps/web/src/features/morse/tabs/on-the-air-tab.tsx:204`.
  - Sizes: `packages/shared/src/common.ts:41` `formatBytes` (decimal units, used in 104 files)
    vs 11 local `megabytes` helpers (see CQ-12), several in binary units labelled "MB".
  - Yielding: `apps/server/src/core/event-loop.ts` `yieldToEventLoop` (used in 16 files) vs
    inline `new Promise((resolve) => setImmediate(resolve))` in `semantic/embed.worker.ts:174`,
    `semantic/index.ts:203`, `maps/imagery/sentinel.ts:404`, `maps/imagery/aerial.ts:372`.
- **Evidence:** `grep` for the table literals and helper names (transcript); `graph.out`.
- **Recommended solution:** Use `compassWord`/`compassPoint` everywhere and delete the copies;
  make `normaliseCallsign` + one validator the single rule, used by the settings zod schema,
  plans and morse; replace inline yields with `yieldToEventLoop`. Keep behaviour identical
  except where the copies disagree — then pick one rule and note it in the changelog.
- **Expected benefit:** One rule per concept; a callsign accepted in Settings is accepted by plans.
- **Estimated effort:** 1 day.
- **Regression risk:** Low-medium (callsign rule tightening could reject a stored value; keep the
  settings schema tolerant of existing values).
- **Acceptance criteria:** No other bearing-word table in `apps/` or `packages/`; one exported
  callsign normaliser and validator used by settings, plans and morse; tests for each pass.

## CQ-6 Date and time formatting re-made ~80 times

- **Category:** Medium (DRY; inconsistent output)
- **Description:** `apps/web/src/lib/utils.ts` provides `formatDate`/`formatDateTime`
  (region-aware via `appLocale()`, cached) and `lib/clock.ts` provides `formatTimeOfDay`
  (honours the 12-hour clock setting). Despite that, non-test web code builds
  `new Intl.DateTimeFormat` 80 times; the same "21 Nov 2026" options object is repeated 23
  times and "21 November 2026" 26 times. Nine sites hard-code `"en-GB"`, so they ignore the
  device region the rest of the app follows, and two UI time formats hard-code 24-hour
  `"2-digit"` hours, ignoring the clock setting.
- **Affected files:** identical copies, e.g. `features/propagation/{plans/plan-export.tsx:21,
  prediction-document.ts:46-47, coverage-map/coverage-document.ts:48-49, comparison-document.ts:16-17,
  planner.tsx:58, print/prediction-print.ts:44, print/plan-print.ts:31, plans/document.ts:50}`,
  `features/household-papers/{grab-cards-page.tsx:34, grab-cards.ts:80, medical-sheet-page.tsx:38,
  comms-page.tsx:52, kit-papers.ts:48, binder.ts:73, paper-household.ts:59}`,
  `features/emergency-plans/{kit-cards.ts:41, cards-page.tsx:32, cards.ts:29}`,
  `features/contacts/emergency-document.ts:124-125`, `features/nuclear/{print.ts:54, print-maps.ts:122}`.
  Hard-coded locale: `features/household-book/book.ts:230`, `features/chat/transcript.tsx:29-30`,
  `features/maps/road-route/route-card.ts:29`, `features/maps/road-route/street-words.ts:190`,
  `features/tides/tides-page.tsx:268`, `features/games/fishing/visits.tsx:22`,
  `features/household-book/book-radio.ts:53,60,67` (the radio ones may be deliberate UTC/24 h).
- **Evidence:** `grep -rn "new Intl.DateTimeFormat"` (80), option-literal counts (23/26),
  `grep 'Intl.DateTimeFormat("en'` (9).
- **Recommended solution:** Add `formatLongDate`, `formatShortDate` (with an optional
  `timeZone: "UTC"`) beside `formatDate` in `lib/utils.ts` (or a `lib/dates.ts`), use them in
  screens and print documents, and route all UI times through `formatTimeOfDay`. Keep
  explicit `en-GB`/h23 only where a printed radio schedule needs it, with a comment.
- **Expected benefit:** One place for date style; chat and fishing times follow the 12-hour
  setting; documents follow the device region like the screens.
- **Estimated effort:** 1 day.
- **Regression risk:** Low-medium: print snapshot/PDF tests that assert date text will change
  where the locale was hard-coded.
- **Acceptance criteria:** No `new Intl.DateTimeFormat` with the long/short date options
  outside the helper module; no `"en-GB"` date/time formatter without a comment stating why;
  chat transcript times follow the clock setting (test added); web tests pass.

## CQ-7 Four browser-storage wrappers plus 68 hand-written `localStorage` calls

- **Category:** Medium (DRY; misplaced generic code)
- **Description:** Device-local preferences are read and written four different ways, and
  32 files hand-write their own `try { localStorage... } catch` blocks. The generic hook
  `useStoredState` lives in the maps feature, and 13 files from other features import
  `features/maps/hooks` for it; each caller redefines the same `isBoolean` guard (13 copies).
  Key naming also varies (`outpost.x.y` mostly; `celnav.plot`, `celnav.sights`, `celnav.run`
  without the prefix; 13 keys using `outpost:`).
- **Affected files:** wrappers `apps/web/src/features/maps/lib/view.ts:59-75` (`readStored`,
  `writeStored`), `apps/web/src/features/maps/hooks.ts:58-74` (`useStoredState`),
  `apps/web/src/features/tools/kit/device-pref.ts:9-20`, `apps/web/src/features/games/kit/device-save.ts:16-25`,
  `apps/web/src/features/morse/prefs.ts:52-68`; hand-written e.g. `features/weather/barometer-view.tsx:39-45`,
  `features/propagation/data.ts:242-250`; `isBoolean` copies in `repeaters/map/use-repeaters-on-map.tsx:38`,
  `mesh/map.tsx:24`, `heard/use-heard-on-map.tsx:37`, `maps/grey-line/grey-line.tsx:29`,
  `maps/grey-line/coverage.tsx:14`, `maps/magnetic/use-magnetic-lines.ts:9`, `maps/panels/sun.tsx:47`,
  `maps/imagery/use-satellite.ts:15`, `maps/lib/use-utm-grid.ts:14`, `maps/maps-page.tsx:154`,
  `maps/radio/use-locator-grid.ts:10`, `kept/kept-map-screen.tsx:40`, `satellites/map.tsx:81`.
- **Evidence:** `grep -rn "localStorage\.(getItem|setItem)"` → 68 calls in 32 files;
  importers of `maps/hooks` outside `features/maps` (13 files).
- **Recommended solution:** Create `apps/web/src/lib/device-storage.ts` with `readStored`,
  `writeStored`, `useStoredState`, `useStoredFlag(key, fallback)` and the common guards; move
  the maps versions there (re-export from the old place during transition), then migrate
  callers as they are touched. Do not rename existing keys (that would lose people's settings);
  new keys follow `outpost.<feature>.<name>`.
- **Expected benefit:** One tested, private-mode-safe storage path; maps stops being a utility
  dependency for unrelated features.
- **Estimated effort:** 1–1.5 days for the module and the 13 map-layer callers; the rest as touched.
- **Regression risk:** Low (same keys, same parsing).
- **Acceptance criteria:** `lib/device-storage.ts` exists with tests; no `isBoolean` re-definitions;
  no non-maps feature imports `features/maps/hooks` for storage; key convention written in
  `docs/development/web-screens.md`.

## CQ-8 Oversized React components and `book.ts`

- **Category:** Medium (maintainability)
- **Description:** Besides CQ-1, 34 more components exceed 300 lines as single functions. They
  mix data loading, derived state and large JSX, which makes review and testing coarse.
  `household-book/book.ts` (2,608 lines) is well sectioned but is one file with ~25 section
  builders.
- **Affected files (lines = function length):** `features/power/plan-page.tsx:174`
  `PowerPlanPage` 702; `features/propagation/coverage-map/coverage-page.tsx:233` `CoveragePage` 684;
  `features/notes/encrypted-note.tsx:70` `EncryptedNote` 604; `features/nuclear/nuclear-page.tsx:137`
  `NuclearPage` 600; `features/search/search-page.tsx:464` `SearchPage` 584;
  `features/propagation/planner.tsx:63` `Planner` 574; `features/reader/reader-page.tsx:59`
  `ReaderPage` 565; `features/household-papers/medical-sheet-page.tsx:100` `Editor` 550;
  `features/contacts/contact-editor.tsx:342` `Form` 536; `features/repeaters/repeaters-page.tsx:554`
  `RepeatersPage` 512; `features/games/allotment/crops.tsx:49` `Plant` 503; full list `funcs-all.out`.
  `features/household-book/book.ts` sections at 353-2357.
- **Evidence:** `funcs.mjs` (35 web `.tsx` functions > 300 lines).
- **Recommended solution:** Not a sweep. Adopt a soft rule (component ≤ 300 lines, extract a
  hook or sub-component when touched beyond it) and apply it opportunistically, starting with
  the three largest. For `book.ts`, move each section builder to `household-book/sections/<name>.ts`
  sharing the existing `Context` type.
- **Expected benefit:** Smaller review units; behaviour-level tests.
- **Estimated effort:** 1–2 days per large component; `book.ts` split ~1 day.
- **Regression risk:** Medium per component; low for `book.ts` (pure functions, PDF tests).
- **Acceptance criteria:** Per ticket: the named component under 300 lines, tests unchanged and
  passing, no behaviour change.

## CQ-9 Server service factories and `applyMerge` of 1,000–1,600 lines

- **Category:** Medium (maintainability)
- **Description:** The server's closure-factory pattern (`createXService(ctx)` returning an
  object of inner functions) is consistent and works, but the largest factories now hold a
  whole module in one function scope, and `applyMerge` is a single 1,011-line async function
  with ~30 nested closures. Inner helpers cannot be unit-tested or imported, and shared closure
  state is implicit.
- **Affected files:** `apps/server/src/modules/repeaters/service.ts:364` (1,605 lines, 37 inner
  functions); `modules/search/service.ts:809` (1,135); `modules/downloads/service.ts:209` (1,060);
  `modules/merge/apply.ts:189` `applyMerge` (1,011; sections pages 379, documents 591, places 712,
  tracks 820, collections 939, order of work 1029); `modules/portable/index.ts:387`
  `registerPortable` (895); `modules/kiwix/index.ts:257` `registerKiwix` (883);
  `modules/documents/service.ts:244` (859); `modules/notes/service.ts:204` (811). 102 server/web/shared
  functions exceed 300 lines.
- **Evidence:** `funcs.mjs`; inner-function counts by grep.
- **Recommended solution:** Keep the pattern; split by seams that already exist in comments.
  `applyMerge`: one file per kind (`apply-pages.ts`, `apply-documents.ts`, ...) taking a small
  `MergeRun` object (record, choiceOf, resolvers), with `applyMerge` keeping only the order of
  work. Repeaters: move import/sources and map-query parts into their own factories. Register
  functions: move route groups into `routes-*.ts` files.
- **Expected benefit:** Testable units; smaller diffs; clearer state ownership.
- **Estimated effort:** 1–2 days per module; start with `applyMerge` (data-safety critical, well tested).
- **Regression risk:** Medium (merge writes people's data) — mitigated by `merge.test.ts` (1,302 lines).
- **Acceptance criteria:** `applyMerge` under 200 lines with per-kind modules; merge tests pass
  unchanged; repeat per module ticket.

## CQ-10 Two hand-written in-memory WASI shims

- **Category:** Medium (duplication in sandbox code)
- **Description:** The P.533 and VOACAP engines each have their own in-memory WASI
  implementation with the same errno/filetype/oflags constants, root fd, path normalisation,
  fd table and exit error class, renamed (`ProgramExit` vs `EngineExit`, `normalisePath` vs
  `normalise`). Fixes to one (e.g. P.533's `ERRNO_FBIG`, `WHENCE_*` seek support,
  `CONSOLE_LIMIT`) do not reach the other.
- **Affected files:** `apps/server/src/modules/propagation/p533/wasi.ts` (286 lines),
  `apps/server/src/modules/propagation/voacap/wasi.ts` (216 lines); also similar host glue in
  `propagation/host.ts:81` and `propagation/p533/host.ts:56` (6 shared windows).
- **Evidence:** `dupes.mjs` (9 shared 10-line windows); `diff` shows 212 changed lines of 502,
  i.e. most of the VOACAP file is present in P.533's.
- **Recommended solution:** One `propagation/wasi-memory.ts` with options (writable files, size
  caps, console limit), used by both engines; keep the per-engine file layout outside it.
- **Expected benefit:** One sandbox surface to review; fixes apply to both engines.
- **Estimated effort:** 1 day.
- **Regression risk:** Medium (engine output must stay byte-identical) — the propagation tests
  compare outputs.
- **Acceptance criteria:** One WASI module; both engines' tests pass with unchanged results.

## CQ-11 Remaining dead exports, a dead verifier and two uncalled routes

- **Category:** Low (cleanup)
- **Description:** Value exports with no use anywhere (app or tests), after excluding the
  maps data page and binder items above:
  - Server: `chat/models.ts:49` `forgetModelLists`; `documents/markdown-view.ts:343`
    `readMarkdownBlocks`; `roads/graph.ts:497` `edgeIsLink`; `layers/adapters/geofabrik.ts:32`
    `GEOFABRIK_INDEX`; `layers/adapters/ourairports.ts:27` `OURAIRPORTS_URL`;
    `propagation/p533/files.ts:76` `MAPS_BYTES`; `update/minisign.ts:92` `verifyFile` (the
    hashed-file verifier is never called; the comment at `minisign.ts:101` cites
    `scripts/sign-release.mjs`, which does not exist).
  - Web: `components/ui/button.tsx:43` `buttonClasses`; `device/status-page.tsx:17` `STATUS_PATH`;
    `diagrams/plate.tsx:311` `StepPlates`; `encryption/parts.tsx:71` `copyFingerprint`;
    `household-papers/medical-words.ts:57` `medicineText`; `kept/area.ts:144` `countAreaPositions`;
    `layers/data.ts:147,158` `useRegions`, `useReadRegions`; `learning/device.ts:69` `learningDevice`;
    `maps/data.ts:265` `useStartRegion`; `maps/road-route/street-words.ts:35,162` `MODE_LINES`, `streetsEnds`;
    `maps/road-route/streets-data.ts:45` `useStopStreetsBuild`; `maps/lib/sky.ts:35` `SIDEREAL_RATE`;
    `lib/heights.ts:30` `HEIGHT_UNITS`; `help/guides.ts:759` `REPOSITORY`; games
    `fishing/rods.ts:166` `allBetween`, `skerry/game.ts:47` `promptOf`, `steading/belts.tsx:275`
    `beltable`, `steading/valley.tsx:741` `modesLaid`. (`dialog/menu/misc` Radix re-exports
    `DialogClose`, `MenuGroup`, `PopoverAnchor`, `PopoverClose` are a UI kit surface; keep.)
  - Shared: `audiobooks.ts:11` `AUDIO_EXTENSIONS`; `chat.ts:153` `RECOMMENDED_TOOL_MODELS`;
    `households.ts:253` `HOUSEHOLDS_CHANGED`; `meshtastic-regions.ts:79`; `morse/encode.ts:24`
    `textToElements`; `notes.ts:190` `EMPTY_DOC`; `propagation.ts:557,665` `antennaModelledOn`,
    `cellRun`; `radio-range.ts:46,49`; `reference-layers.ts:228` `isFoodKind`; `supplies.ts:182`
    `ENERGY_TABLES`; `supplies-energy.ts:46`; `tides.ts:355` `tideHeight`; `weather.ts:70,73,600`
    `LIVE_KINDS`, `UK_ONLY_KINDS`, `hpaToInHg`; `weather-alerts.ts:145`; `weather-rivers.ts:213`;
    games `allotment/engine.ts:99,529`, `allotment/index.ts:6`, `peg-solitaire/index.ts:6`,
    `steading/electric.ts:38`, `steading/numbers.ts:433,438`.
  - Routes with no client and not in `docs/api.md`: `GET /api/notes/favorites`
    (`apps/server/src/modules/notes/index.ts:90`), `POST /api/roads/countries`
    (`apps/server/src/modules/roads/index.ts:203`).
- **Evidence:** `graph.out` (internal=0, tests=0), confirmed with `grep -rlw`; `routes.mjs`.
- **Recommended solution:** Delete each (or un-export where used internally later). For
  `verifyFile`, delete it or wire it where large release files are verified; fix the comment.
  Remove the two routes or document them in `docs/api.md`. Optionally add a periodic
  dead-export check (e.g. knip) — a Dependencies/Testing decision.
- **Expected benefit:** Less surface to read and keep compiling.
- **Estimated effort:** 2–3 hours.
- **Regression risk:** Low.
- **Acceptance criteria:** Listed symbols removed or justified in a comment; typecheck and tests pass.

## CQ-12 Server micro-helpers copied

- **Category:** Low (DRY; one user-visible inconsistency)
- **Description:**
  - `goneSignal(reply)` (abort when the browser goes) is defined identically five times, one of
    them exported: `modules/repeaters/index.ts:47`, `modules/weather/index.ts:53`,
    `modules/maps/route-finder/index.ts:26`, `modules/streets/index.ts:560`,
    `modules/maps/sight-range.ts:227`; 8 further inline `reply.raw.once("close")` handlers.
  - `sha256` hex helper six times: `propagation/solar.ts:86`, `propagation/voacap/files.ts:65`,
    `propagation/voacap/coefficients.ts:82`, `propagation/p533/files.ts:92`, `access/service.ts:45`,
    `cli/import-logbook73.ts:393`.
  - `megabytes` eight times with different arithmetic and wording; some use binary units
    while printing "MB", against the decimal convention of `formatBytes`:
    `notes/attachments.ts:69` (MiB, shown at :147), `documents/epub-reader.ts:63` (MiB),
    `core/memory.ts:194` (MiB), `downloads/http-fetcher.ts:81`, `webpages/fetch.ts:60`,
    `maps/imagery/index.ts:161`, `propagation/p533/index.ts:45`, `propagation/p533/build.ts:90`.
  - `escapeXml` twice: `contacts/dav.ts:75`, `maps/gpx.ts:163`.
- **Evidence:** grep of definitions; `md5sum` of the five `goneSignal` bodies differ only in comments.
- **Recommended solution:** `core/http.ts` (or `core/request-gone.ts`) exports `goneSignal`;
  `core/hashing.ts` exports `sha256Hex`; use `formatBytes` from shared for any size shown to a
  person (keep MiB only for internal memory logs, labelled "MiB").
- **Expected benefit:** One implementation each; size messages agree with the sizes the web shows.
- **Estimated effort:** 3–4 hours.
- **Regression risk:** Low (error text for oversized attachments/chapters changes slightly).
- **Acceptance criteria:** One `goneSignal`, one `sha256Hex`; no user-facing "MB" computed with 1024²; server tests pass.

## CQ-13 Web micro-helpers copied with drift

- **Category:** Low (DRY)
- **Description:** Small helpers are redefined per file, and the copies have drifted:
  - `listWords` ("a, b and c") ×7: `households/words.ts:38`, `power/device-text.ts:128`,
    `satellites/about.ts:12`, `games/fishing/data.ts:399`, `games/peg-solitaire/peg-solitaire-page.tsx:40`,
    `games/draughts/draughts-page.tsx:471`, `games/allotment/panels.tsx:299` (+ server `roads/plan.ts:82`).
  - `hostOf` ×6; three strip `www.` and three do not, so the same source is named differently
    on different screens: `repeaters/repeaters-page.tsx:484`, `repeaters/sources-section.tsx:65`,
    `settings/semantic-section.tsx:29`, `maps/data-page/add-map-data.tsx:533`,
    `maps/data-page/use-map-data.ts:122`, `satellites/about-satellite.tsx:28`.
  - `escapeXml` ×4, two of which do not escape `"` although output may be an attribute:
    `qr/render.ts:44`, `print-kit/blocks.ts:25` (no `"`), `print-kit/components.ts:32`,
    `maps/recording/gpx.ts:13`.
  - Bbox `overlaps` ×6 in maps alone: `maps/panels/offline.tsx:27`, `maps/imagery/print.ts:9`,
    `maps/imagery/use-satellite.ts:32`, `maps/lib/contours.ts:111`, `maps/print/overlays.ts:117`,
    `maps/print/print-dialog.tsx:61`.
  - `capital` ×5; `mhz` ×4 in propagation (`prediction-document.ts:73`, `results.tsx:78`,
    `coverage-map/coverage-document.ts:52`, `comparison-document.ts:19`).
  - "Is the person typing?" ×3 with different rules (`components/app-shell.tsx:59` includes
    `SELECT`; `maps/maps-page.tsx:180` and `library/document-viewer.ts:30` do not).
- **Evidence:** grep of definitions (transcript).
- **Recommended solution:** Put `listWords`, `hostOf`, `capital`, `escapeXml`, `isTypingTarget`
  in `apps/web/src/lib/` (or `packages/shared` where the server needs them too), bbox helpers in
  `maps/lib/geo.ts`, `mhz` in a propagation words module; replace copies when touched,
  choosing one rule for `hostOf` (strip `www.`) and `escapeXml` (escape quotes).
- **Expected benefit:** Consistent wording; one safe XML escaper.
- **Estimated effort:** 4–6 hours.
- **Regression risk:** Low (some snapshot text changes for host names).
- **Acceptance criteria:** One definition of each helper; `grep` finds no local re-definitions; web tests pass.

## CQ-14 Tile-pyramid writing duplicated in imagery

- **Category:** Low
- **Description:** The reprojection loop's tail and the whole pyramid step (cut tiles at the
  deepest zoom, halve, write, keep the chunk's own tiles, then build coarser zooms) are copied
  between the aerial and Sentinel builders.
- **Affected files:** `apps/server/src/modules/maps/imagery/aerial.ts:~355-420`,
  `apps/server/src/modules/maps/imagery/sentinel.ts:~387-452`.
- **Evidence:** `dupes.mjs` — 27 shared 10-line windows, the largest pair in the repository;
  `diff` of the ranges differs only in the per-pixel sampling.
- **Recommended solution:** Extract `writePyramid(level, part, zooms, writer, kept, report)` into
  the imagery module's shared file; keep sampling per source.
- **Expected benefit:** One place for tile cutting and progress.
- **Estimated effort:** 3–4 hours.
- **Regression risk:** Low-medium (imagery tests compare output tiles).
- **Acceptance criteria:** Shared function used by both; imagery tests pass with identical tiles.

## CQ-15 Chess and draughts boards duplicate the keyboard grid and drag code

- **Category:** Low
- **Description:** `Board` in chess and draughts share `placeOf`/`squareOfPlace`, the `Drag`
  record, `endDrag`, the swallow-click trick and the grid markup; peg solitaire repeats part.
- **Affected files:** `apps/web/src/features/games/chess/board.tsx:95-295`,
  `apps/web/src/features/games/draughts/board.tsx:24-277`, `apps/web/src/features/games/peg-solitaire/board.tsx:94-110`.
- **Evidence:** `dupes.mjs` — 24 windows chess↔draughts, 4 chess↔peg solitaire.
- **Recommended solution:** `games/kit/use-board-drag.ts` (pointer drag + drop to `data-square`)
  and a `useGridFocus(nextFocus)` hook; each game keeps its own piece drawing and focus rule.
- **Expected benefit:** One accessible board interaction to fix.
- **Estimated effort:** 4–6 hours.
- **Regression risk:** Low-medium (pointer/keyboard tests exist for both games).
- **Acceptance criteria:** Shared hook(s) used by chess and draughts; game tests pass.

## CQ-16 Wizard step list copied in four screens

- **Category:** Low
- **Description:** The numbered step indicator (`StepList`, `aria-current="step"`, check mark
  for done steps) is copied verbatim in three wizard pages and as a variant in a fourth.
- **Affected files:** `apps/web/src/features/imports/import-page.tsx:34-58`,
  `apps/web/src/features/library/calibre/calibre-page.tsx:~34-58`,
  `apps/web/src/features/merge/merge-page.tsx:~35-60`, `apps/web/src/features/storage/portable-drive.tsx:93-110`.
- **Evidence:** `dupes.mjs` (9 windows across the three pages); grep for `aria-current`.
- **Recommended solution:** `components/step-list.tsx` taking `steps` and `current`.
- **Expected benefit:** Consistent wizard chrome; one a11y implementation.
- **Estimated effort:** 1–2 hours.
- **Regression risk:** Low.
- **Acceptance criteria:** One component used by the four screens; their tests pass.

## CQ-17 Six names for three User-Agent strings

- **Category:** Low (consistency; hard-coded value)
- **Description:** `core/http.ts:153` `USER_AGENT` and `core/client-name.ts` `PROJECT_CLIENT_NAME`
  are the two intended names (documented in `client-name.ts`). They are re-exported under
  aliases `REFERENCE_USER_AGENT` (`layers/adapters/http.ts:6`), `REPEATER_FETCH_USER_AGENT`
  (`repeaters/index.ts:44`), `ROUTE_FINDER_USER_AGENT` (`maps/route-finder/index.ts:23`), and a
  third string `WIKIPEDIA_USER_AGENT = "Outpost/0.1 (self-hosted offline library) bot"`
  (`satellites/wikipedia.ts:34`) hard-codes a version that will go stale when `core/version.ts` changes.
- **Evidence:** grep for `USER_AGENT` (transcript).
- **Recommended solution:** Use the two core constants directly (tests can import them);
  build the Wikipedia one from `VERSION`.
- **Expected benefit:** The version sent always matches the release; fewer names.
- **Estimated effort:** 1 hour.
- **Regression risk:** Low (tests assert the header values).
- **Acceptance criteria:** No alias constants; Wikipedia UA contains `VERSION`.

## CQ-18 Environment variables read outside `config.ts`

- **Category:** Low (configuration convention)
- **Description:** `config.ts` parses and documents every `OUTPOST_*` variable with zod, but
  `OUTPOST_SUPERVISED` is read directly three times and `OUTPOST_OPEN_BROWSER` once, so they are
  not validated, not in the config type, and not overridable in tests through `createTestApp`.
- **Affected files:** `apps/server/src/modules/backup/index.ts:67,158`,
  `apps/server/src/modules/backup/restore.ts:421`, `apps/server/src/index.ts:40`.
- **Evidence:** `grep -rn "process\.env\." apps/server/src | grep -v config.ts` (11 hits; the
  others are OS variables such as `TMPDIR`, `PATH`, `UV_THREADPOOL_SIZE`, which are fine).
- **Recommended solution:** Add both to the config schema (`supervised: boolean`,
  `openBrowser: boolean`) and read `ctx.config`.
- **Expected benefit:** One documented configuration surface; testable restart behaviour.
- **Estimated effort:** 1 hour.
- **Regression risk:** Low.
- **Acceptance criteria:** No `OUTPOST_*` read outside `config.ts`; backup tests pass.

## CQ-19 Naming drift: request-type suffixes and -ise/-ize identifiers

- **Category:** Low (convention)
- **Description:** Shared request types use three suffixes for the same role: `*Input` (61),
  `*Request` (34), `*Body` (19). Identifiers mix `normalise`/`normalize` (69/74 occurrences),
  `initialise`/`initialize` (1/13), `serialise`/`serialize` (4/13). CLAUDE.md requires British
  spelling only in user-facing text, so this is not a rule breach, but it makes names hard to
  guess and grep.
- **Affected files:** `packages/shared/src/*.ts` (request types); identifiers across `apps/`.
- **Evidence:** grep counts (transcript).
- **Recommended solution:** Write the convention down (e.g. `*Request` for bodies, `*Response`
  for replies; British spelling in new identifiers) in `docs/development/server-modules.md`;
  rename only when a file is otherwise being changed. No mass rename.
- **Expected benefit:** Predictable names for new code.
- **Estimated effort:** 30 min for the convention.
- **Regression risk:** None (documentation).
- **Acceptance criteria:** Convention documented; new code follows it in review.

---

## Looked at and found sound

- **Lint and hygiene:** `biome check .` is clean (4 infos in a script and an e2e spec). No
  `TODO/FIXME/XXX/HACK` in source; no commented-out code; no stray `console.log` outside CLI
  and the portable start message; 27 `any` uses outside tests, mostly at library boundaries.
- **Lint suppressions:** 140 `useExhaustiveDependencies` and 149 `noArrayIndexKey`
  suppressions; a sample of each carries a specific reason. Not a finding by itself; CQ-1 is
  where they cluster.
- **Copy-paste overall:** only 47 file pairs share any 10-line window across ~700k lines; the
  ones worth acting on are CQ-10, CQ-14, CQ-15, CQ-16.
- **Server module layout:** 58 of 60 modules have `index.ts`; `ocr` and `settings` are
  services without routes of their own by design. Closure-factory services are a consistent,
  testable pattern (CQ-9 is about size only).
- **Raw SQL alongside Drizzle** (509 `prepare` calls, 467 Drizzle queries) is the documented
  approach (`docs/development/server-modules.md:43`), not an inconsistency. Schema tables
  referenced only by raw SQL (e.g. `noteVersions`, `heardStations`) are needed by drizzle-kit.
- **Outbound URLs:** source URLs are gathered in per-module `sources.ts` files with
  injectable fetchers or `OUTPOST_*_URL` overrides for tests; not scattered magic values.
- **Print colours:** hex values outside `print-kit/tokens.ts` are illustration fills in
  diagram modules (and `#ffffff` paper); acceptable for drawings.
- **Scripts:** standalone, small (largest is `fishing-species.mjs`, 913 lines), each referenced
  from docs or other code; their one-line `sha256`/`megabytes` copies are reasonable for
  dependency-free scripts and need no shared module.
- **Orphan files:** apart from `maps/home-place.tsx` (CQ-3), all are entry points
  (`index.ts`, `main.tsx`, `sw.ts`, `pre-paint.js`), `.d.ts` files, the curated generator
  `maps/build-regions.mjs` (documented in `catalog/map-regions.json`) or the Vite alias
  target `library/figures/no-elk.ts`.
- **Test-only exports** (e.g. `parseAdif`, `encodeTnc2`, `kissEncode`, `signBytes`,
  `positionFrom`): pure functions tested directly or test fixtures; fine.
- **Large data modules** (`emergency-templates-data.ts`, `power-devices-data.ts`,
  `radio-frequencies/*.ts`): data as typed code, appropriate.
- **File naming:** all source files are kebab-case; all hooks files `use-*.ts`.
- **Version:** `core/version.ts` is the single server version source (apart from CQ-17).

## Not covered

- Performance of the duplicated code (e.g. polling: 28 `refetchInterval` sites with ad-hoc
  intervals, only 7 following the "poll only while the event stream is down" rule in
  `web-screens.md`) — one line for the Performance auditor.
- Dependencies (unused packages, `@tiptap/y-tiptap: "latest"` in `apps/web/package.json`) — Dependencies auditor.
- Security of the duplicated `escapeXml` variants beyond noting the missing quote escape — Security auditor.
- Tests and e2e code quality, CSS, Markdown docs accuracy (beyond the stale lines noted in
  CQ-3 and CQ-11), `scripts/build-vectors.mjs` being undocumented in `docs/` — Testing/docs auditor.
- `engines/` native/Rust/C sources and patches.
- Architecture-level coupling between features (e.g. 13 features importing `features/maps`
  hooks, mentioned in CQ-7 only for storage) — Architecture auditor.
