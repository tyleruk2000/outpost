# 3. Performance audit

Auditor: performance (CPU, memory, I/O, queries, bundles, start-up). Read-only on the repository.
Commit audited: `16ce828d` (2026-12-06), packaged app in `dist/app` built from it.

## How the numbers were taken

- **Machine**: 4-core x86-64 VM, 16 GB, Node 26.13.1. **Not a Raspberry Pi.** A Pi 4/5 is roughly 3–6× slower per
  core; every timing below is an x86 figure, and any Pi figure is an extrapolation and says so.
- **The sandbox sets `NODE_OPTIONS=--max-old-space-size=8192`.** Memory figures marked "default heap" were re-run
  with `NODE_OPTIONS=` cleared; figures marked "512 MB heap" with `--max-old-space-size=512`.
- **Server**: the packaged bundle `dist/app/server/outpost.mjs`, run on throwaway data directories. Ready time = launch until `GET /api/health` answers (curl every 10–20 ms).
- **Profiles**: `node --cpu-prof` (start-up, search load), `--heapsnapshot-signal` (idle heap), `/proc/<pid>/smaps`
  (resident memory), `/proc/<pid>/stat` and `status` (idle CPU, context switches). Summaries by
  `perf/prof.mjs` and `perf/heapsum.mjs`.
- **Load**: `perf/load.mjs` created 2,000 and then 10,000 note pages through the API (title + six 60-word paragraphs
  from a 36-word vocabulary, so nearly every page matches every query: a worst case for search, stated where used).
  `perf/searchload.mjs`: 200 searches over 8 queries. `perf/bench.mjs`: request throughput.
- **Web**: sizes read from `dist/app/web` (`.br` files are the build's own Brotli output). Per-route lazy cost from
  Vite's `__vite__mapDeps` table in the entry chunk, minus what `index.html` already preloads.
- **Bundle variants**: the server was re-bundled with the repository's own esbuild options into
  `perf/esb-*` (scratch only) to measure what minifying would change.

The measuring scripts (`perf/*.mjs`, `perf/*.cjs`) and raw logs were throwaway and are not in the repository.

## Summary

| ID | Title | Basis | Category |
| --- | --- | --- | --- |
| PF-1 | Worker heap limits of up to 1 GB inside a 1 GB container | Speculative (sizes measured) | High |
| PF-2 | Whole notes tree fetched again on every autosave, in every tab | Measured | Medium |
| PF-3 | Keyword search spends most of its time re-scoring in JavaScript and asking for snippets one by one | Measured | Medium |
| PF-4 | No heap ceiling for the main process; resident memory 236–262 MB idle, 510 MB after reads | Measured | Medium |
| PF-5 | Catalogue re-indexed into search on every start, one transaction per entry | Measured | Medium |
| PF-6 | Server bundle held in memory as a 26 MB two-byte string | Measured | Medium |
| PF-7 | Node's compile cache not used: about 220 ms of each start | Measured | Low |
| PF-8 | Returning to a tab refetches every active query | Speculative | Low |
| PF-9 | Initial web bundle 288 kB Brotli / 1.13 MB raw | Measured | Low |
| PF-10 | Every request logged twice at info, map tiles and health probes included | Measured | Low |
| PF-11 | Country borders table compiled into the main bundle and kept from start | Measured | Low |
| PF-12 | Five foreign-key columns without an index | Measured (existence) / Speculative (impact) | Low |

Counts: Critical 0, High 1, Medium 5, Low 6.

---

## PF-1 Worker heap limits of up to 1 GB inside a 1 GB container

- **Basis**: Speculative. The limits and the idle process size are measured; a peak inside the 1 GB container was not
  produced (no large PDF/scan and no cgroup here).
- **Category**: High (significant reliability of the whole server under the documented deployment).
- **Description**: Compose caps the Outpost container at 1 GB (`compose.yaml:84`, `OUTPOST_MEMORY_LIMIT:-1g`). The main
  process alone is 236–262 MB resident at rest (measured, PF-4). Several workers are allowed far more than what is
  left: text extraction and OCR 1,024 MB of old-generation heap each, the Markdown/HTML converter child 1,024 MB, the
  saved-web-page reader 768 MB, GPX 384 MB, the embedding model 512 MB (plus WebAssembly memory outside the heap). A
  worker that reaches its V8 limit fails cleanly with `ERR_WORKER_OUT_OF_MEMORY`; one that reaches the **cgroup**
  limit first takes the kernel OOM killer to the container, i.e. the server and every open screen.
  `core/memory.ts` keeps two heavy jobs from running side by side when memory is low, but by design "a heavy job with
  nothing heavy beside it always starts" (`core/memory.ts:56-75`), and nothing lowers a worker's own limit to fit the
  container. `docs/development/pi-only-review.md` lists extraction and OCR as "Works, unmeasured (bounded)".
- **Affected files**: `apps/server/src/modules/documents/extract-host.ts:17,23,65`; `apps/server/src/modules/ocr/host.ts:22,52`;
  `apps/server/src/modules/imports/convert-host.ts:72`; `apps/server/src/modules/webpages/read-host.ts:27,76`;
  `apps/server/src/modules/semantic/built-in.ts:36,127`; `apps/server/src/core/memory.ts:56-75,173-185`; `compose.yaml:84`.
- **Evidence**: constants above (grep of `maxOldGenerationSizeMb`); idle RSS 236–262 MB measured (PF-4);
  1,024 MB + 236 MB > 1,024 MB.
- **Recommended solution**: compute each worker's heap limit from `readMemory()` when a container limit applies:
  `min(constant, (limit − current RSS − margin) / 1 MiB)`, with a floor below which the job is refused with a plain
  message ("Not enough memory to read this file in Outpost's container"), and do the same for the converter child's
  `--max-old-space-size`. Keep the constants as the ceiling outside containers.
- **Expected benefit**: a large PDF, scan or import fails as one job instead of restarting the server.
- **Effort**: S–M (one helper in `core/memory.ts`, used at five call sites, tests with the existing fake cgroup root).
- **Regression risk**: Low–Medium: a file that reads today inside a container on a host with cgroup limits off
  (Raspberry Pi OS default, `deploy/pi/install.sh:224`) is unaffected; one that fit by luck under the cap may now be
  refused.
- **Acceptance criteria**: Baseline first: in Compose with the 1 GB cap on, read the largest test PDF and a 40 MP scan
  with OCR and record peak container memory (`docker stats`) and whether the container restarted. After: the same files
  either succeed or fail as a job with a message, and the container never restarts; a unit test shows the limit shrinks
  with a fake 1 GB cgroup.

## PF-2 Whole notes tree fetched again on every autosave, in every tab

- **Basis**: Measured (payload, server time); the per-keystroke cadence from code (800 ms debounce).
- **Category**: Medium (efficiency; grows with the size of the notes workspace).
- **Description**: Saving a page's text emits `notes.changed` (`notes/service.ts:946`). The web app maps that event to
  the prefix `["notes"]` (`lib/events.tsx:40`), which includes `["notes","tree"]`. The tree is mounted in the sidebar
  of **every** screen whenever the sidebar is expanded (`app.tsx:162`, `components/sidebar.tsx:479`), so every save on
  any device makes every such tab download and re-index the whole tree. Autosave runs 800 ms after typing pauses
  (`features/notes/autosave.ts:85`). The save itself is cheap; the tree is not: it carries every page.
  The tree items only change on a text save through `updatedAt`, which the sidebar does not draw.
- **Affected files**: `apps/web/src/lib/events.tsx:40`; `apps/web/src/features/notes/notes-data.ts:34-49,66-80`;
  `apps/web/src/app.tsx:162`; `apps/server/src/modules/notes/service.ts:209,281-288,946`.
- **Evidence** (packaged server, x86):

  | Pages | `/api/notes/tree` raw | Brotli | Server p50 / p95 |
  | --- | --- | --- | --- |
  | 2,000 | 395 kB | 58 kB | 7.5 / 51.6 ms |
  | 10,000 | 1,979 kB | 281 kB | 66.5 / 120.4 ms |

  Content save (`PATCH /api/notes/:id`) p50 3.0–3.3 ms. So with 2,000 pages each save costs about 2.5× its own work
  again in tree work, per open tab, plus a JSON parse and `buildTreeIndex` in each browser.
- **Recommended solution**: send what changed in the event's data (`{ id, treeChanged: boolean }`, set only when
  title, icon, parent, position, favourite or trash state changed) and, in `events.tsx`, invalidate `["notes","tree"]`
  only when `treeChanged`; or patch the one tree item from the event (as `job.updated` already does for jobs).
  Leave `recent` and `search` as they are.
- **Expected benefit**: removes one full tree request per save per tab: 58 kB/7.5 ms at 2,000 pages,
  281 kB/66 ms at 10,000 pages (more on a Pi), and the browser-side re-index on phones.
- **Effort**: S.
- **Regression risk**: Low–Medium: a rename or move made elsewhere must still refresh the tree; covered by
  `events.test.tsx`-style tests.
- **Acceptance criteria**: Baseline: with 2,000 pages and two tabs open, count `/api/notes/tree` requests while typing
  for 30 s (expected ≈ one per save per tab). After: zero tree requests for text-only saves; one per tab after a
  rename, move, icon change, favourite or delete; existing notes tests pass.

## PF-3 Keyword search spends most of its time re-scoring in JavaScript and asking for snippets one by one

- **Basis**: Measured (CPU profile of 200 searches; latency at two library sizes).
- **Category**: Medium (search is the app's central action; on a Pi this is the difference between ~100 and ~250 ms).
- **Description**: Per query, `rankKeyword` reads every matching passage from FTS5 with `bm25()` (needed for the
  per-kind counts), then re-scores up to 200 items plus three more passages each for the top 60 by re-reading the
  passage text and **tokenising and stemming it again** (`scoreFields` → `tokenize`, `stem`, `nearness`). Snippets are
  then fetched by `markPassages` with one `MATCH … AND rowid = ?` query per result passage. Statements are prepared on
  each call (`keyword.ts` `find`, `markPassages`, `passageText` per 500-id slice).
- **Affected files**: `apps/server/src/modules/search/keyword.ts:187-257` (group, passageText, scorePassages, score),
  `keyword.ts` `markPassages` (bundle line 142403); `apps/server/src/modules/search/score.ts` (`scoreFields`,
  `tokenize`, `occurrences`, `nearness`); `apps/server/src/modules/search/stem.ts`.
- **Evidence**: latency (worst-case corpus, see method): 2,000 pages p50 24–34 ms, 200-search average 36.4 ms;
  10,000 pages p50 49–93 ms, p95 94–132 ms, average 63.9 ms. Profile of 200 searches at 2,000 pages, 6,044 ms in the
  handler:
  - `scoreFields` and below 2,374 ms (39%): `tokenize` 1,218, `stem` 666, `occurrences` 618, `nearness` 454
  - `group` (FTS MATCH over all matches + grouping) 1,228 ms (20%)
  - `markPassages` (one snippet query per passage) 1,098 ms (18%)
  - `prepare` 283 ms (5%); garbage collection 465 ms
  A real library matches a smaller share of passages per word, so absolute times will be lower for the same size,
  but the shares show where the cost is.
- **Recommended solution** (in order of value/risk): (1) fetch snippets for all result passages in one statement
  (`… MATCH ? AND rowid IN (…)`, as `search/service.ts:1335` already does elsewhere); (2) hoist the fixed statements
  to the service and cache the `IN (…)` ones by arity; (3) memoise tokenised+stemmed passage text per
  `(chunkId, contentHash)` in a small LRU (a few thousand passages), so the type-ahead sequence "b", "ba", "bat" and a
  page change reuse it. Do not touch the ranking rules themselves (the search-tuning tests guard them).
- **Expected benefit**: (1)+(2) ≈ 20% of server time per search from the profile; (3) up to the 39% scoring share on
  repeated and successive queries. Estimate 30–50% lower p50.
- **Effort**: M.
- **Regression risk**: Medium: ranking and snippets must stay identical; the search tests and the "how search is
  tuned" fixtures must pass unchanged.
- **Acceptance criteria**: Baseline with `perf/searchload.mjs` on the 2,000 and 10,000-page data sets (36.4 / 63.9 ms
  average on this machine) and on the owner's Pi with a real library. After: same result ids, order and snippets for
  a fixed query set (golden test), and at least 25% lower average.

## PF-4 No heap ceiling for the main process; resident memory 236–262 MB idle, 510 MB after reads

- **Basis**: Measured.
- **Category**: Medium (headroom in a 1 GB container; interacts with PF-1).
- **Description**: The packaged server idles at 236–262 MB resident. Of that, V8's heap holds 46 MB live after a full
  GC but 101–115 MB committed; `[heap]` (malloc: SQLite's page cache of up to 32 MB per connection, native buffers)
  45–65 MB; the Node binary 56 MB. Under a read workload (tree and search on 10,000 pages) with the default heap limit
  the process grew to **510 MB and stayed there** (not a leak: flat 15 s later and after repeated runs); with a 512 MB
  heap cap the same workload peaked at 356 MB and settled at 340 MB, with searches ~25% slower (78.9 vs 62.1 ms). The
  Dockerfile and Compose set no `--max-old-space-size`, so the heap ceiling is whatever V8 derives from the cgroup.
- **Affected files**: `Dockerfile` (CMD/ENV: no heap flag), `compose.yaml:84`, `apps/server/src/db/client.ts:28`.
- **Evidence**: `/proc/<pid>/smaps` rollup (174 MB anonymous, 60 MB file-backed); heap snapshot 75.7 MB total of which
  26 MB is the bundle's source text (PF-6) and 18 MB compiled code; runs `run11.log`.
- **Recommended solution**: measure inside the real container (cgroup on) what heap limit V8 picks, then set an
  explicit `NODE_OPTIONS=--max-old-space-size=<n>` in the image (e.g. 384) so the main process leaves a known share of
  the 1 GB for workers (and PF-1's computation becomes predictable). Do PF-6 first; it lowers the floor.
- **Expected benefit**: a bounded main process (≈350 MB measured with a 512 MB cap under load) instead of growth to
  ~500 MB; more room for one heavy worker.
- **Effort**: S (one line plus a measurement on the Pi).
- **Regression risk**: Low–Medium: too low a ceiling turns a big import in the main thread into an out-of-memory crash;
  choose from measurement.
- **Acceptance criteria**: Baseline: `docker stats` of the idle container and after the PF-2/PF-3 load scripts on the
  Pi. After: peak main-process RSS under the chosen budget for the same load; full server test file for jobs passes.

## PF-5 Catalogue re-indexed into search on every start, one transaction per entry

- **Basis**: Measured.
- **Category**: Medium (start-up; first start especially).
- **Description**: `createCatalogService` calls `reload()` at registration, which calls `indexEntries()`: for each of
  the 432 catalogue entries, `search.upsert()`, i.e. one SQLite transaction each that selects the entity, **always
  updates it** (`updatedAt: now`), chunks the description and compares it with the stored passages. Nothing records
  that the catalogue is unchanged since the last start.
- **Affected files**: `apps/server/src/modules/catalog/service.ts:200-226,802`;
  `apps/server/src/modules/search/service.ts:855-955,1564-1572`.
- **Evidence**: CPU profile of a warm start (1,100 ms to ready): `indexEntries` 181 ms inclusive (16%). First start on
  an empty directory: `indexEntries` 1,725 ms of 2,465 ms in `buildApp` (ready at 3.2 s; another first start measured
  8.1 s on this VM's slower moment). Micro-benchmark of the same shape (432 upserts with an FTS5 insert, WAL,
  `synchronous=NORMAL`): 48–66 ms as 432 transactions vs 7.6–8.2 ms as one (`perf/txbench.cjs`).
- **Recommended solution**: store a hash of the loaded manifests (entries' indexed fields) in `library_meta`; skip
  `indexEntries` when it matches; otherwise run the loop inside one `sqlite.transaction` (the per-entity transaction
  nests as a savepoint) and do not bump `updatedAt` when nothing changed.
- **Expected benefit**: ≈180 ms off every warm start here (≈0.5–1 s on a Pi, extrapolated); first start ≈1.5 s
  shorter; 432 fewer row writes per start on an SD card.
- **Effort**: S.
- **Regression risk**: Low: a changed manifest must still re-index (hash covers it); a test that edits a manifest and
  restarts.
- **Acceptance criteria**: Baseline: `--cpu-prof` of a warm start, `indexEntries` inclusive time (181 ms here). After:
  0 ms when unchanged; under 30 ms when one manifest changed; search for a catalogue entry still finds it.

## PF-6 Server bundle held in memory as a 26 MB two-byte string

- **Basis**: Measured.
- **Category**: Medium (memory on a 1 GB device; start-up compile time).
- **Description**: The server bundle is not minified, so esbuild keeps comments. 3,093 characters above U+00FF remain
  (2,251 of them box-drawing `─` in comments such as `// ─── Prototype pollution ───` inside a bundled
  dependency and Outpost's `// ── Manifests ──`; the rest in about eight regular-expression literals such as
  `/[−–—]/g`, `/[̀-ͯ]/g`, `/['’_-]/`). One such character makes V8 store the whole 13.07 MB source as UTF-16. The heap
  snapshot's largest object is that source string: **26.1 MB of a 75.7 MB heap**, kept for the life of the process
  (V8 needs it for lazy compilation). The 13 MB also costs 232–278 ms of `compileSourceTextModule` at every start.
  Composition (esbuild metafile): `layers/borders.json` 1.99 MB, `undici` 1.38 MB, `zod` 0.75 MB, fastify 0.34 MB.
- **Affected files**: `scripts/build-app.mjs:89-110` (no `minifyWhitespace`); regex literals in
  `apps/server/src/modules/maps/*` (`parseLatLon`), search `query.ts`/`forms.ts` (`[^\p{L}\p{N}\s'’_-]`, `[-'’_]`),
  retrieval citation patterns (`[-–]`), and the three `normalize(...).replace(/[̀-ͯ]/g, "")` helpers.
- **Evidence**: heap snapshot (`perf/heapsum.mjs`); re-bundled with the same options: plain 13,065,624 bytes / 3,093
  non-Latin-1; `minifyWhitespace` 9,729,184 bytes / 109 non-Latin-1 (all in regex literals; `charset: "ascii"` does
  not escape regex literals, measured).
- **Recommended solution**: add `minifyWhitespace: true` (keep identifiers: stack traces stay readable) and write the
  ~8 regex literals with `\u` escapes (`/[−–—]/g`, `/[̀-ͯ]/g`, …) so the bundle is pure
  Latin-1; add a build check that fails if `outpost.mjs` has a character above U+00FF.
- **Expected benefit**: source string 26.1 MB → ≈9.7 MB (one byte per character): ≈16 MB less heap for the life of
  the process; smaller file to read and compile at start.
- **Effort**: S.
- **Regression risk**: Low (regex escapes are equivalent; stack traces keep names, only line numbers change).
- **Acceptance criteria**: Baseline: heap snapshot of the idle packaged server, size of the largest string (26.1 MB).
  After: under 10 MB; build check present; e2e suite passes.

## PF-7 Node's compile cache not used: about 220 ms of each start

- **Basis**: Measured.
- **Category**: Low.
- **Description**: Node 22+ can keep V8's compiled code for ES modules on disk (`module.enableCompileCache()` or
  `NODE_COMPILE_CACHE`). The packaged server compiles 13 MB of source on every start.
- **Affected files**: `apps/server/src/index.ts:1-4` (first lines), `Dockerfile` (alternative: an `ENV`).
- **Evidence**: five alternating starts each, same data directory: without cache average 1,139 ms (949–1,271), with
  `NODE_COMPILE_CACHE` average 917 ms (796–1,026): −19%. Cache size 6.8 MB.
- **Recommended solution**: when bundled, call `module.enableCompileCache(path.join(dataDir, "cache/compile"))` before
  the bundle's heavy imports (it must run in a small first module; the cache is keyed by file content, so a new
  release recompiles once).
- **Expected benefit**: ≈220 ms per start here (≈0.7–1 s on a Pi, extrapolated); matters for portable drives and
  restarts after updates.
- **Effort**: S.
- **Regression risk**: Low (Node checks the cache's validity; 6.8 MB of disk).
- **Acceptance criteria**: Baseline: 5 warm starts' ready time. After: second and later starts ≥15% faster; a portable
  (read-only app dir) start still works because the cache lives in the data directory.

## PF-8 Returning to a tab refetches every active query

- **Basis**: Speculative (from reading; not measured in a browser).
- **Category**: Low.
- **Description**: The events stream is closed whenever a tab is hidden (deliberately, for HTTP/1.1's six connections)
  and marked `missed`. When it reopens, `opened.onopen` calls `client.invalidateQueries()` with no key, which refetches
  **every active query** of the screen, in addition to the keys collected in `staleWhileHidden`. On a phone, switching
  apps and back does this each time: e.g. the notes tree (PF-2) plus every list on screen.
- **Affected files**: `apps/web/src/lib/events.tsx:229-236,256-266`.
- **Evidence**: code path; the comment says "what is on screen is fetched once in case an event was missed".
- **Recommended solution**: keep the broad refetch only after a real outage (`onerror` path) and, for a plain
  hide/show, rely on `staleWhileHidden` plus queries already stale (`refetchQueries({ type: "active", stale: true })`);
  or ask the server for events since an id (the SSE `Last-Event-ID` mechanism) and replay them.
- **Expected benefit**: fewer requests on every return to the app on phones; size depends on the screen.
- **Effort**: S (first option) / M (replay).
- **Regression risk**: Medium: a change made while hidden must not be missed; the hidden-tab tests in
  `events.test.tsx` and `work-polls.test.tsx` cover the area.
- **Acceptance criteria**: Baseline: in the e2e suite or a browser, count API requests on hide→show of Home and Notes.
  After: only the keys changed while hidden (plus any stale) are fetched; tests for missed events pass.

## PF-9 Initial web bundle 288 kB Brotli / 1.13 MB raw

- **Basis**: Measured (sizes); impact on a slow phone Speculative.
- **Category**: Low.
- **Description**: Route-level splitting is in place (94 `lazy()` screens; Home adds 187 kB raw / 60 kB Brotli; Notes
  16 kB). The first paint still loads 27 files: 920 kB of JavaScript and 208 kB of CSS raw (342 kB gzip, 288 kB
  Brotli). The entry chunk is 469 kB raw / 126 kB Brotli (React DOM, router, the shell). Things in the initial set
  that most screens do not need: the national weather-service list (`weather-*.js`, 18 kB raw), the games' and screens'
  descriptions in `nav-*.js` (43 kB raw), the notes tree with its menus and move dialog (`app.tsx:11`), the map
  recording indicator and board toasts in the shell (`components/app-shell.tsx:5-21`). CSS is a single 208 kB file.
- **Affected files**: `apps/web/src/app.tsx:1-13`; `apps/web/src/components/app-shell.tsx:1-21`;
  `apps/web/src/components/nav.ts*`; `dist/app/web/index.html`.
- **Evidence**: `dist/app/web` sizes; largest lazy chunks for context: Noto Sans SC 1.91 MB (print kit, on demand),
  MapLibre `engine-*.js` 1.09 MB / 243 kB Br, Tiptap `tag-editor-*.js` 891 kB / 227 kB Br, pdfmake 828 kB, Mermaid
  629 kB — all lazy. Service-worker precache: 160 files, 4.97 MB raw / 1.94 MB Br (background, once).
- **Recommended solution**: only if a phone profile shows parse time matters: make the sidebar's notes tree and the
  shell notices lazy (`React.lazy` inside the shell), and move the weather-provider list and long nav descriptions
  out of the shared chunks. Measure with a bundle visualiser first; do not restructure blind.
- **Expected benefit**: estimated 60–120 kB raw less to parse before first paint (≈5–10%).
- **Effort**: S–M.
- **Regression risk**: Low (out-of-reach app and service-worker keep-lists must be regenerated; `sw-plugin.ts` does).
- **Acceptance criteria**: Baseline: sum of `index.html`'s scripts and CSS (1,127,068 B raw / 288,366 B Br) and a
  Lighthouse/DevTools CPU-throttled (6×) load of Home. After: smaller sum and no slower first paint; e2e passes.

## PF-10 Every request logged twice at info, map tiles and health probes included

- **Basis**: Measured (volume); throughput impact measured as not significant.
- **Category**: Low.
- **Description**: Fastify's request logging is on at `info` (the default level outside tests and portable mode), so
  every request writes "incoming request" and "request completed". A map pan fetches dozens of tiles; open tabs probe
  `/api/health`. In Docker these go to the json-file log, and `compose.yaml` sets no `logging:` rotation.
- **Affected files**: `apps/server/src/app.ts:92-103`; `apps/server/src/config.ts:324`; `compose.yaml` (no `logging`).
- **Evidence**: 20,000 requests wrote 6.84 MB (≈343 B per request); 8,172 requests during the note load wrote
  32,690 lines. Throughput of `/api/health` 4,598–5,113 req/s at info vs 3,409–4,229 at warn (noise; logging is not
  the bottleneck).
- **Recommended solution**: `disableRequestLogging` and one line per completed request at `debug` for tiles, fonts,
  health and SSE, keeping errors and slow requests at `info`/`warn`; add `logging: { driver: json-file, options:
  { max-size: "10m", max-file: "3" } }` to Compose.
- **Expected benefit**: far less write volume on SD cards and bounded container logs.
- **Effort**: S.
- **Regression risk**: Low (troubleshooting guide may cite request lines; check `docs/troubleshooting.md`).
- **Acceptance criteria**: Baseline: log bytes for a scripted map pan of 200 tiles. After: ≥90% fewer bytes; errors
  still logged with their route.

## PF-11 Country borders table compiled into the main bundle and kept from start

- **Basis**: Measured.
- **Category**: Low.
- **Description**: `layers/borders.ts` imports `borders.json` statically. The table is decoded lazily, but the JSON
  itself is evaluated at start and held for the life of the process, and it is the largest single input of the main
  bundle (1.99 MB of output, doubled by PF-6). It is used only to say which country a home or a route point is in.
- **Affected files**: `apps/server/src/modules/layers/borders.ts:7-17`; `apps/server/src/modules/layers/borders.json`
  (1.55 MB).
- **Evidence**: esbuild metafile (1.99 MB of `outpost.mjs`); parsing the file alone retains 3.9 MB of heap and takes
  14 ms.
- **Recommended solution**: `await import("./borders.json", { with: { type: "json" } })` inside `load()` (esbuild
  then emits a separate chunk, as it already does for the tide and food tables), or read it with `fs` on first use.
- **Expected benefit**: ≈4 MB of heap and ≈2 MB of bundle (≈4 MB as UTF-16 today) until first asked; ~10–15 ms of start.
- **Effort**: S (the callers become async or preload once).
- **Regression risk**: Low.
- **Acceptance criteria**: Baseline: idle heap snapshot. After: no borders arrays in the idle heap; country lookups'
  tests pass.

## PF-12 Five foreign-key columns without an index

- **Basis**: Measured (existence, `PRAGMA foreign_key_list` vs `index_list` on a database made by the packaged app);
  Speculative (impact: tables were empty here).
- **Category**: Low.
- **Description**: Deleting a tag cascades to `document_tags` and `note_tags` by `tag_id`; deleting a storage location
  or a board file checks `documents.location_id`, `downloads.location_id`, `board_messages.file_id`. Each is a full
  table scan per deleted parent. The other 102 foreign keys are covered.
- **Affected files**: `apps/server/src/db/schema.ts` (tables `document_tags`, `note_tags`, `documents`, `downloads`,
  `board_messages`).
- **Evidence**: `perf/fkidx.cjs` output: `document_tags.tag_id`, `note_tags.tag_id`, `documents.location_id`,
  `downloads.location_id`, `board_messages.file_id`.
- **Recommended solution**: add indexes where a query filters on the column (`tag_id` for "pages/documents with tag
  X" and tag deletion; `documents.location_id` for per-location lists), via a new migration. Skip
  `board_messages.file_id` and `downloads.location_id` unless a query needs them.
- **Expected benefit**: tag and location operations stay O(matches) as libraries grow; small on today's sizes.
- **Effort**: S.
- **Regression risk**: Low (new migration; slight write cost).
- **Acceptance criteria**: Baseline: `EXPLAIN QUERY PLAN` of the tag-filtered list and `DELETE FROM tags WHERE id=?`
  shows `SCAN document_tags`/`note_tags`. After: `SEARCH … USING INDEX`.

---

## Measured and found acceptable

- **Warm start**: 0.93–1.28 s to ready (x86), of which module compile 232–278 ms, catalogue indexing 181 ms (PF-5),
  route registration ~50–90 ms. Graceful stop 1.5 s.
- **Idle CPU**: 110 ms of CPU per minute (0.18% of one core) with the server idle. Main-thread wake-ups fall from
  ≈50/s (event-loop delay histogram at 20 ms resolution, `device/vitals.ts:19-20,109`) to 31 per minute once 2 min pass
  without requests. Deliberate and cheap.
- **Notes writes**: create p50 2.1–2.4 ms (p95 6–10 ms); content save p50 3.0–3.3 ms (p95 12–28 ms), with search
  re-indexing, at 2,000 and 10,000 pages. `/api/notes/recent` 1.2–4.6 ms; `/api/search/stats` 1.8–5 ms.
- **Notes tree on the server**: one indexed query plus one pass (`notes/service.ts:281-288`); the cost in PF-2 is how
  often it is asked, not how.
- **Response compression**: asynchronous Brotli q4 / gzip off the main thread (`core/compress.ts:19-50`); the 395 kB
  tree compresses to 58 kB for +2 ms.
- **Throughput**: `/api/health` 3.4–5.1k req/s with 16 concurrent clients.
- **No leak seen**: RSS flat 15 s after load and across repeated load runs; SSE handlers unsubscribe and clear their
  heartbeat on close (`system/index.ts:127-153`).
- **Search owner map**: passages' owners kept in an `Int32Array` (`search/owners.ts`) instead of a join; measured
  part of `group` is the FTS read itself.
- **Large data tables lazily loaded**: tides (NOAA 529 kB, TICON 1.19 MB) and food energy (770 kB) are separate chunks
  imported on use; none were in the idle heap.
- **Web data fetching**: `staleTime` 30 s, no refetch on focus (`lib/query-client.ts`); polling is conditional on a job
  running and mostly off while the events stream is connected; live-event invalidation is batched every 500 ms and
  deferred while hidden; the command palette debounces search.
- **Route splitting**: 94 lazy screens; heavy libraries (MapLibre, Tiptap, pdfmake, Mermaid, KaTeX, CJK fonts) are all
  lazy chunks.
- **Service worker precache**: 160 files, 4.97 MB raw / 1.94 MB Brotli, fetched once in the background.
- **Threadpool 16 and tile archives**: bounded open archives with a small directory cache (`maps/tile-server.ts:19,74`);
  read, not load-tested (no map data here).

## Not covered

- **Any Raspberry Pi measurement.** All timings are x86; Pi figures are extrapolations and should be re-taken there
  (the acceptance criteria say which).
- **The 1 GB cgroup itself**: no container runtime here, so V8's cgroup-derived heap limit and PF-1's OOM path were not
  reproduced.
- **Browser runtime**: no browser profiling (React render cost, MapLibre, editor typing latency, phone parse time).
  Bundle sizes only.
- **Map tiles, terrain, routing, walk reach, imagery, Kiwix proxy, semantic search, OCR and PDF extraction peaks**: no
  map archives, ZIM files, models or large documents in the sandbox.
- **Search on a real library** (books, documents, Kiwix "reference: later"): the synthetic corpus is a worst case for
  match counts, not representative of ranking work on real text.
- **The first-start layers count worker** (`layers/summary.ts:97`) exited with code 1 once under my `--import`
  instrumentation; not reproduced without it, so not reported.
