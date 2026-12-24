# Codebase audit, 6 December 2026

This folder holds the results of a whole-codebase audit carried out at the owner's request
(bead `outpost-5ruy`) and the plan that follows from it. The work is tracked under the epic
`outpost-p5g8`. **No refactoring starts until the owner authorises it.**

| File | Area | Finding IDs |
| --- | --- | --- |
| [1-code-quality.md](1-code-quality.md) | Code quality: duplication, dead code, complexity, naming, hard-coded values | CQ-1 to CQ-19 |
| [2-architecture.md](2-architecture.md) | Architecture: structure, coupling, cycles, registries, documentation of the design | AR-1 to AR-14 |
| [3-performance.md](3-performance.md) | Performance: CPU, memory, queries, start-up, bundles | PF-1 to PF-12 |
| [4-dependencies.md](4-dependencies.md) | Dependencies: advisories, pins, overlap, images, licences | DP-1 to DP-12 |
| (held privately) | Security and reliability | SR-1 to SR-11 |
| [6-testing-maintainability.md](6-testing-maintainability.md) | Testing and maintainability: coverage, gated suites, CI, docs, developer setup | TM-1 to TM-18 |

## Scope and method

- **Six auditors, one per area, all read-only.** Each audited the whole repository at commit
  `16ce828d` for its own area and wrote one report. No application code, test or
  configuration was changed during the audit; the only additions to the repository are this
  folder and the beads.
- **Every finding** has a description, affected files with line numbers, evidence, a
  recommended solution, the expected benefit, an estimated effort, the regression risk and
  acceptance criteria, and a category: Critical (security, data loss, significant
  reliability), High (significant debt, architecture, performance), Medium
  (maintainability, efficiency) or Low (cleanup).
- **Measured versus reasoned.**
  - Measured: import graphs, cycles, function lengths and copy-paste windows (code quality,
    architecture); start-up time, idle and loaded memory, heap snapshots, CPU profiles of
    search, notes-tree payloads, request throughput and log volume, bundle sizes (performance,
    on the packaged app); one `pnpm audit` run, installed sizes and single-library bundle cost
    (dependencies); skip counts and timings of selected test files (testing).
  - Reasoned from reading the code: coverage (no coverage tool was run; the module-to-test
    map in the testing report is a mapping, not a measurement), the effect of the tab-return
    refetch (PF-8), phone parse time (PF-9), the out-of-memory path inside a 1 GB container
    (PF-1), and most claims of drift between documents and code.
  - Each performance finding says whether it is "Measured" or "Speculative".
- **Knowledge limits.**
  - **No Raspberry Pi measurements.** All timings were taken on a 4-core x86-64 VM; any Pi
    figure is an extrapolation and the acceptance criteria say where to re-take it on the Pi.
  - No container runtime was available, so the 1 GB cgroup limit, V8's cgroup-derived heap
    limit and the OOM path were not reproduced.
  - **The WebKit (iPhone) e2e specs were never run**, and the full e2e suite was not run in
    this audit (no browsers installed). Known e2e flakes come from code reading.
  - No browser runtime profiling; no map archives, ZIM files, models or large documents in
    the sandbox, so map tiles, routing, imagery, Kiwix, semantic search, OCR and PDF
    extraction peaks were not measured.
  - Several dependency claims about maintenance or end-of-life status come from memory and
    are marked "(to verify)" in the dependencies report; vulnerability claims come only from
    `pnpm audit` output.
  - The measuring scripts and their raw outputs were throwaway and are not in the repository.

## Counts

| Area | Critical | High | Medium | Low | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 Code quality | 0 | 2 | 8 | 9 | 19 |
| 2 Architecture | 0 | 4 | 7 | 3 | 14 |
| 3 Performance | 0 | 1 | 5 | 6 | 12 |
| 4 Dependencies | 0 | 1 | 5 | 6 | 12 |
| 5 Security and reliability | 1 | 3 | 2 | 5 | 11 |
| 6 Testing and maintainability | 0 | 4 | 7 | 7 | 18 |
| **All** | **1** | **15** | **34** | **36** | **86** |

**Security and reliability.** A security and reliability audit was carried out with the
others. It found 1 Critical, 3 High, 2 Medium and 5 Low findings. They were fixed on 6 December
2026, each with tests and an independent review; the CHANGELOG and `docs/security.md` describe
how Outpost behaves now. The report itself is held by the owner and is not part of the plan
below.

## Top findings

In rough order of what they protect, across the five published areas:

1. **TM-1 (with DP-2): nothing runs automatically.** There is no CI. Lint, typecheck, unit
   suites, `pnpm audit` and e2e run only when someone runs them by hand, and Dependabot PRs
   arrive with no checks at all.
2. **TM-2: 167 propagation tests skip silently on a fresh clone.** Without the git-ignored
   VOACAP cache the real HF engine tests turn into skips and the run still passes; the
   long-accepted "198 skipped" baseline was almost entirely this.
3. **TM-3: no regression guard that the model's look-up tools stay within one household.**
   Chat and MCP tools return only the current household's data today, by delegation, but no
   test creates a second household and `medical_sheets` has no test at all.
4. **AR-1: what a household owns is listed by hand in five modules, with no guard for
   household tables.** A new household-scoped table that is missed keeps its rows when the
   household is removed.
5. **PF-1: worker heap limits of up to 1 GB inside a 1 GB container.** A large PDF, scan or
   import could take the whole server down instead of failing as one job (speculative; the
   limits and idle size are measured).
6. **DP-1: a high-severity advisory in DOMPurify (through Mermaid).** Not reachable in
   Outpost's configuration, but a one-line override clears it.
7. **CQ-1 and AR-4: `MapsPage` is one 2,015-line component** with 37 effects, and every map
   layer is wired into it by hand, which also creates the web app's only cross-feature cycle.
8. **CQ-2: the API contract is declared twice and has drifted.** Server modules redeclare
   shared response types; the compiler does not compare what the server returns with what
   the web reads, contrary to what the architecture document says.
9. **TM-4: the e2e suite takes over two hours on one shared server and is order-dependent.**
   Too slow to run before each change, and some specs cannot run twice.
10. **AR-2: modules read other modules' tables with raw SQL**, including another module's
    private JSON layout, so a rename breaks them without a compile error.
11. **AR-3: OpenStreetMap and country plumbing is split between `maps` and `layers`**,
    giving a `maps`-`layers`-`roads` runtime cycle in the largest server module.
12. **PF-2: the whole notes tree is fetched again in every open tab on every autosave**
    (58 kB Brotli at 2,000 pages, 281 kB at 10,000).
13. **PF-6: the server bundle is held in memory as a 26 MB UTF-16 string** because a few
    non-Latin-1 characters remain in comments and regex literals; about 16 MB of heap can be
    saved with a build option and a handful of escapes.

## Where the reports agree

- **MapsPage size and map wiring.** CQ-1 (split the component into one hook per section) and
  AR-4 (an overlay registry instead of naming every layer) describe the same hotspot from two
  sides. Their actions differ, so they have separate beads; they must not edit
  `maps-page.tsx` at the same time.
- **No CI.** TM-1 and DP-2 both find that nothing runs on a PR or a Dependabot bump. Merged
  into one bead (`outpost-p5g8.59`). TM-5, TM-13 and TM-16 also lean on CI existing.
- **Mammoth and the DOCX path.** DP-5 finds two DOCX readers, an undocumented internal
  interface and about 350 KB of dependencies; the dependency-policy finding DP-6 lists
  Mammoth among the exact pins whose reason must be written down.
- **Household data listed by hand.** AR-1 (households, manage, database, export-all, shared
  DTOs, web) and AR-12 (the per-household recipe in `households.md` is incomplete) agree;
  TM-3 adds the missing guard on the tools side.
- **API and event types.** CQ-2 (response and request types duplicated) and AR-10 (event
  names untyped on both sides) are the same gap: the shared package is meant to make the
  contract compiler-checked, and in places it does not. AR-11 adds that the shared barrel
  also carries browser-only data.
- **Memory caps.** PF-1 (workers may each use up to 1 GB) and PF-4 (no heap ceiling for the
  main process) are two halves of one budget inside a 1 GB container; PF-6 and PF-11 lower
  the main process's floor and should come first.
- **Silent skips and unknown runs.** TM-2 (VOACAP cache), TM-5 (gated suites no machine is
  known to run) and TM-6 (six manual setup steps spread over several documents) describe the
  same problem: a green run does not say what was tested. CQ-10 (one WASI module for both
  engines) depends on those engine tests actually running.
- **Helpers owned by one feature or copied.** CQ-5, CQ-12, CQ-13 (helpers copied with
  drift), AR-7 (`contentDisposition`, ingest helpers and `VERSION` imported across features),
  AR-8 (bounded body reading written eleven times) and CQ-7 (device storage living in the
  maps feature) all point to the same habit; AR-9 is its web-wide consequence.
- **Large server files.** CQ-9 (service factories of 1,000-1,600 lines) and AR-13 (services
  kept in `index.ts`) overlap on `portable` and `kiwix`; separate beads, one change per module.
- **Dependency specifiers.** DP-4 and DP-6 both flag `latest` on `yjs` and `@tiptap/y-tiptap`;
  DP-6 fixes the specifiers first.

## Found sound: leave alone

The reports agree that much of the codebase is simple, correct and efficient. These should
not be "improved":

- **Server shape.** One Fastify process, a small `core/` that imports no feature module,
  modules registered from one list, one job queue implementation, one event stream. The
  closure-factory service pattern is consistent and testable (CQ-9 is about size only).
- **Guard tests.** `table-coverage.test.ts` forces a decision per table for erase, restore,
  drive and Storage groups; it is the model for AR-1 and TM-11. `work-cost.ts` (CPU time
  against calibration) is the model for TM-10.
- **Critical-path server tests.** Restore including power cuts, migrations, the PIN on every
  route, backups without the PIN, the three-way drive merge including a hostile drive,
  household separation in search, erase-everything against every table.
- **Raw SQL alongside Drizzle** is the documented approach, not an inconsistency.
- **Outbound requests.** Source URLs in per-module `sources.ts` with injectable fetchers;
  large fetches through the download manager; small ones through the guarded HTTP client.
  The e2e offline guard fails any test that reaches outside.
- **Dependencies.** No unused and no undeclared dependencies; dev and production placement is
  correct; licence collection is automated; heavy libraries (MapLibre, Tiptap, pdfmake,
  pdf.js, Mermaid, OpenPGP, CJK fonts) are lazy chunks; OpenPGP ships as a separate,
  replaceable file.
- **Performance at rest.** Idle CPU 0.18% of a core; no leak seen; notes writes 2-3 ms;
  compression off the main thread; tide and food tables loaded lazily; web data fetching
  with sensible stale times and batched live invalidations.
- **Lint and hygiene.** Biome clean; no `TODO`/`FIXME`, commented-out code or stray
  `console.log`; no snapshot tests and no committed `.only`; kebab-case file names
  throughout.
- **Server test isolation.** TM-18 recommends *not* turning off isolation for the server
  suite (2% gain, real risk); shard in CI instead. No bead.
- **Mermaid** stays (DP-10 asks only for a recorded decision on diagram types).

## Implementation plan

The plan orders the work so that each risky change happens behind a safety net that already
exists. Each bead is one change (or a short series of changes, one per module or per hook),
reviewed before the next starts. Bead IDs are listed at the end.

### Phase 0: safety nets first

**Findings:** TM-1 + DP-2 (PR CI: lint, typecheck, catalogue validation, sharded server and
web suites, `pnpm audit --prod --audit-level=high`, Dependabot for the compose and Valhalla
images), TM-2 (strict mode so gated suites fail instead of skipping, end-of-run skip summary,
setup docs), TM-3 (household separation tests for the model's tools, `medical_sheets` tests),
AR-1 step 1 (guard test: every table with `household_id` is listed or excepted), TM-16
(`--passWithNoTests` and `forbidOnly`), TM-7 (one agent instructions file so every agent gets
the safety rules), TM-13 (link checker and Pi script tests runnable and in CI).

**Baselines.** Before Phase 1, record the baselines the later tickets name, in one session on
x86 and one on the owner's Pi, and keep them with the tickets: a full green server, web and
e2e run with the true skip count; warm and first start time with a CPU profile (PF-5, PF-7);
an idle heap snapshot (PF-6, PF-11); `docker stats` idle and under the notes-tree and search
load scripts in Compose with the 1 GB cap (PF-1, PF-4); search latency at 2,000 and 10,000
pages (PF-3); notes-tree requests while typing with two tabs (PF-2); log bytes for a map pan
(PF-10); initial bundle size (PF-9).

**Why first:** these change no product behaviour and make every later regression visible.
Without CI and strict mode, "tests pass" does not mean the propagation engine was tested;
without the AR-1 guard and TM-3, the household refactor in Phase 2 would have no net.

**Dependencies:** TM-13 needs the PR workflow. TM-2 has no dependencies and should land before
or with the PR workflow, so CI runs in strict mode from the start.

**Done, 19 December 2026** (authorised by the owner that day). Decisions taken and what remains:

- **TM-2.** Gated tests go through `apps/server/test/gates.ts`; a reporter
  (`test/skip-summary.ts`, not a `globalSetup`, because only a reporter sees each test's
  result) ends the run with the count per closed gate. `OUTPOST_TEST_STRICT=1` requires
  `voacap`, `model`, `openssl`, `curl`, `bash` (and `gpg` in the web suite);
  `p533`, `valhalla` and `scale` are required only when named in `OUTPOST_TEST_REQUIRE`,
  because a plain machine cannot be asked to open them. Measured on macOS: 197 skipped on a
  fresh clone (voacap 167, model 13, p533 13, valhalla 3, scale 1); 17 with the two fetched
  sets. Remaining: the platform skips (`skipIf` on the operating system, root, a
  case-insensitive disk, a link-local address) are counted under "no gate" and are not
  gates; the e2e suite still throws without the VOACAP cache, as before.
- **TM-3.** `apps/server/test/tools-households.test.ts`, a file of its own, not a block in
  `tools.test.ts`, so that it does not wait for that file's filled server. No leak was found.
- **AR-1 step 1.** `apps/server/test/household-tables.test.ts`. All ten tables with
  `household_id` were already listed or handled; `power_plans` is in the list today, so the
  exceptions are `medical_sheets`, `household_people` and `household_positions`. Remaining:
  the one-row tables (`HOUSEHOLD_SINGLETON_TABLES`) are keyed by `id` and cannot be found
  from the schema, so a new one that is not listed is still not caught; steps 2-3 stand.
- **TM-16.** Biome does not flag `test.only` in this configuration (tried), so
  `forbidOnly` is the only guard, and only where `CI` is set.
- **TM-7.** `AGENTS.md` holds the text and `CLAUDE.md` is a symbolic link to it (CI checks
  the link). If a tool rewrites `CLAUDE.md` as a file, that check fails.
- **TM-13.** `pnpm check:links` (extended from the README to all of `docs/`),
  `pnpm check:pi`, `pnpm check:pi:helpers`.
- **TM-1 + DP-2.** `.github/workflows/ci.yml`. It has been parsed and its commands run
  locally, but **it has not run on GitHub**: the first run there may show Linux-only
  failures, and `pnpm audit` will fail until DP-1 (DOMPurify) is fixed. The checks become
  "required" only when the owner marks them so in the repository's branch protection.
  Remaining: stage 3 (`outpost-p5g8.60`).

### Phase 1: small, low-risk fixes

**Findings:**
- Dependencies: DP-1 (DOMPurify override), DP-6 (replace `latest`, deduplicate d3, align
  `zod`/`pdfjs-dist`, write the pin policy), then DP-7 (minimatch advisories), DP-8 (print-font
  licence notices, `khroma`, `sax` override), DP-9 (`@types/better-sqlite3`), DP-11 (glibc
  only), DP-12 (stale `sharp` external), DP-3 (pin base images by digest; Debian move after a
  Pi test), DP-10 (record the Mermaid decision).
- Dead code and one-line fixes: CQ-3 (old Offline maps dialogs), CQ-4 (web binder; server part
  needs a decision), CQ-11 (dead exports, uncalled verifier, two client-less routes), CQ-16
  (one step list), CQ-17 (User-Agent names and version), CQ-18 (two variables into the config
  schema), CQ-19 (write the naming convention), AR-4 step 1 (move `EMPTY` to break the web
  cycle), AR-14 (`documents`-`ocr` cycle), AR-10 (typed event names), AR-12 (architecture docs).
- Performance with measured wins and low risk: PF-6 (Latin-1, whitespace-minified bundle),
  PF-11 (borders on first use), PF-5 (skip unchanged catalogue indexing), PF-7 (compile
  cache), PF-10 (request logging and Compose log rotation), PF-12 (indexes, by a new
  migration).
- Testing and developer experience: TM-5 (where each gated suite runs; `build-app` fails
  without the model unless told), TM-6 (`pnpm setup:dev`, `pnpm doctor`, Node pin), TM-8
  (split the 97 s fishing test, reset `localStorage` and globals; `isolate: false` only after
  three shuffled green runs), TM-10 (wall-clock bounds), TM-12 (changelog), TM-14 (rename
  `review2-*` tests), TM-15 (assert state, not classes), TM-17 (backup section tests).

**Why in this order:** each is hours, touches few files and is proved by typecheck, an
existing test or a byte-identical build. DP-1 removes the only high advisory. The dead-code
removals shrink what Phase 2 and 3 must read and move. AR-4 step 1 and AR-14 remove cycles
before the larger moves. PF-6 and PF-11 lower the memory floor that PF-4 will be set against.

**Dependencies:** DP-7 and DP-8 record their reasons in the dependency document written by
DP-6. TM-5 needs the PR workflow (to cache the model and P.533 engine). TM-6 builds on
TM-2's gates. PF-12 adds a migration; never edit a shipped one.

### Phase 2: medium refactors behind tests

**Findings:** CQ-2 (shared API types with `satisfies`, starting with search, semantic,
portable), AR-1 steps 2-3 (personal-data registry in `core/`, one module per change; update
`households.md`), AR-2 (owner methods for search passages and emergency-plan facts), AR-7
(`contentDisposition` and ingest helpers into `core/`), AR-8 (`readBounded` in `core/http.ts`),
AR-5 (untangle search, semantic, retrieval, answers, kiwix), AR-6 (real registration rule,
Proxy check in development and tests), AR-11 (browser-only data behind subpath exports),
CQ-5, CQ-12, CQ-13 (consolidate helpers, choosing one rule where copies disagree), CQ-6 (one
set of date formatters), CQ-7 (`lib/device-storage.ts`; never rename stored keys), CQ-10 (one
WASI module), CQ-14 (shared tile pyramid), CQ-15 (shared board drag), PF-2 (notes-tree
refresh only on tree changes), PF-3 (batched search snippets, hoisted statements, memoised
tokens; golden test of ids, order and snippets), PF-1 (worker heap from container memory),
PF-4 (explicit main-process heap ceiling from a measurement), PF-8 (refetch on tab return),
DP-4 (alias away the Yjs stack), DP-5 (Mammoth decision), TM-9 (replace e2e sleeps with
settled state), TM-11 (test stand-ins separated from configuration; generated variable
table).

**Why in this order:** these change structure or behaviour in one area each and are covered
by tests that Phase 0 made trustworthy. Types first (CQ-2; AR-10 will have landed in Phase 1) because
they surface mismatches cheaply; the household registry only after its guard; owner methods and
helper moves before the larger module moves of Phase 3, so those moves carry less.

**Dependencies:** AR-1 registry needs the AR-1 guard (Phase 0). CQ-10 needs TM-2 so the
engine tests run. PF-4 needs PF-6. DP-4 follows DP-6. PF-1 and PF-4 should use the same
container baseline and be reviewed together. CQ-5 and CQ-12 both touch size formatting;
do them in sequence.

### Phase 3: larger structural work

**Findings:** CQ-1 (split `MapsPage`, one hook per change: `useContourLines` first, then
`useMovePlace`, `useRouteDrawing`, `useMapOverlays`, `useMapDrop`, `useMapGestures`), AR-4 steps
2-3 (overlay registry, one overlay at a time), AR-3 (OpenStreetMap and country plumbing into
one neutral module; then consider the country-file orchestration), AR-9 (web libraries out of
feature folders, with a direction test), CQ-8 (largest components and `book.ts` by section),
CQ-9 (`applyMerge` first, then the largest factories), AR-13 (services out of large
`index.ts` files when next changed), TM-4 (shard e2e onto fresh servers, idempotent specs,
`@smoke` subset), TM-1 stage 3 (nightly sharded e2e, Docker builds for both architectures, Pi
script tests, WebKit on macOS), PF-9 (initial bundle, only if a phone profile shows it
matters).

**Why last:** each is days of work across many files, on the busiest screen or on modules that
write people's data, and needs the full safety net. Every MapsPage step runs the maps unit
tests and the e2e maps specs against the Phase 0 baseline; every merge step runs
`merge.test.ts` unchanged.

**Dependencies:** AR-4 registry needs AR-4 step 1. TM-1 stage 3 needs the PR workflow and
TM-4's per-shard servers. CQ-1 and AR-4 must not be in flight on `maps-page.tsx` at the same
time; doing CQ-1 first gives AR-4 smaller hooks to move. CQ-1 has no blocking dependency but
must record its baseline before the first extraction. AR-9 is easier after AR-4 step 1.

### Findings with no bead

- **TM-18**: the report recommends leaving server test isolation as it is.
- **SR-1 to SR-11**: fixed on 6 December 2026 (see above); the report is held by the owner.
- Informational notes in the reports ("Not covered", "Looked at and found sound", "Possible
  simplification, not a finding" such as `node:sqlite`) are not findings.

## Refactoring rules

Set by the owner for any work under this plan:

1. Preserve existing behaviour and public interfaces (API routes, stored data, settings keys,
   file layouts people rely on).
2. Prefer incremental changes over rewrites; one module, hook or overlay per change.
3. Take baseline tests and performance measurements before changing anything they cover.
4. Add regression tests where a change is not already covered.
5. Run tests, lint, typecheck and the build after each change.
6. Make no unrelated changes, and add no needless dependencies or abstractions.
7. Measure improvements where practical, against the recorded baseline.
8. Review each change before starting the next ticket.
9. Document architectural decisions and the debt that remains, in the bead and in this file.

**The owner authorised every finding on 19 December 2026**, to be done in the plan's order under
these rules. What was done is recorded under "Decisions taken and the debt that remains".

## Decisions taken and the debt that remains

The owner authorised every finding on 19 December 2026. This section is rule 9's record: what
was decided while the work was done, and what is still owed. The bead for each finding holds
the detail.

### Phases 0 and 1 (finished 21 December 2026)

- **Guards before moves.** Tests now fail on an import cycle between web features or server
  modules, on an event name that is not in `packages/shared/src/server-events.ts`, on a table
  with no owner, and on a stored browser key that is not listed.
- **Dependencies.** The pin policy and each decision are in
  `docs/development/dependencies.md`. Base images are pinned by digest. Debt: the move off
  Debian 12 (DP-3) waits for a test on the Pi.
- **Bundle and start.** The server bundle is ASCII and the build fails otherwise; the
  compile cache is kept under the data folder. Measured on a Pi 5: memory 241 MB to 190 MB,
  start time unchanged.
- **Debt:** `isolate: false` for the web suite (TM-8) needs three shuffled green runs first. (Tried on 24 December and not taken: see TM-8 under Phase 3.)

### Phase 2 (finished 21 December 2026)

- **AR-1.** Each module registers what it keeps for a household (`core/personal.ts`); "Erase
  everything" and removing a household read that registry. The medical sheets, household
  people and positions tables, and the order of erasing, stay written out by name because
  independence between modules' erasing was not proved. After a household is removed the same
  six events go out in another order.
- **PF-8 and PF-2.** A tab that comes back is sent the events it missed (the server keeps its
  latest 1,000); the report's smaller option was not taken because the stream is closed while
  a tab is hidden.
- **CQ-12.** Sizes in messages count in units of 1,000. The owner then chose (21 December) to
  round the limits themselves to decimal numbers; that change is its own bead.
- **TM-11.** The configuration table is generated from the schema and checked. The owner
  chose (21 December) that a real install ignores the 20 stand-in variables unless one
  variable allows them; that change is its own bead.
- **Debt:** the web side of the shared types (CQ-2); 76 end-to-end sleeps, 27 of which need a
  "settled" attribute on the map and sheets (TM-9); search at 10,000 pages missed its target by
  7 points and needs the `group` design (PF-3); worker and main heap limits (PF-1, PF-4) wait
  for memory limits to be on on the Pi.
- **CQ-2, web side (21 December, after the debt line above was written).** Every web
  feature outside maps now sends and reads the shared request and response types where one
  existed, with `satisfies` on the body. The four types that lived as separate web and server
  copies (`RepeaterInput`, the repeater import choices, `ShareResult`, the passages response)
  are in `packages/shared`; `JobResponse` was added for the nine screens that follow a job.
  The only differences found were in the typing (repeater fields required on the web and
  optional on the server; an optional `baseUpdatedAt` where the route requires it), none of
  them a fault in what a screen sent or read. **Debt:** about 130 inline envelopes with no
  shared name, request bodies checked by zod with no shared type, and the whole of
  `features/maps` (held back while the map screen is being split) are still not compared by
  the compiler.

### Phase 3 (in progress)

- **CQ-1 (part).** Five sections of `MapsPage` moved into hooks of their own beside the page
  (`useContourLines`, `useMovePlace`, `useMapOverlays`, `useMapDrop`, `useMapGestures`), each
  called where its section stood so effects keep their order; shared state (the place in hand,
  the draft, the pin, the menu) stays in the page and is passed in. `useRouteDrawing` was not
  made because drawing already lives in `draw/use-draw.ts`. Debt: the component is still about
  1,750 lines against a target of 600; what remains is the JSX return and the cards, panel body
  and tool lists built above it (to go into the chrome components), the effects that read the
  address, and the opening and tool-switching callbacks. All 8 dependency-list suppressions
  are still in the page.
- **AR-3.** The OpenStreetMap and country code that maps, the reference layers and roads
  shared (country list and outlines, the `.osm.pbf` reader and tag tables, Geofabrik's region
  list and dated files, the route sources, the GeoTIFF reader with its decoders, and three
  small helpers) moved unchanged to `core/geo/`. `test/module-cycles.test.ts` now allows no
  loop and fails if another module reaches into `layers/adapters` or `maps/route-finder`. The
  country-file orchestration stays in maps: it reaches roads, layers and streets only through
  `ctx.services` at run time, and its job, personal key and event are all named `maps.*`.
  Debt: `core/geo` holds reference-layer knowledge (`osm-tags.ts`, `food-tags.ts`) and a WebP
  encoder only maps uses.
- **CQ-9 (part).** `applyMerge` now holds only the order of work (194 lines); each kind's
  steps are in `merge/apply-{pages,documents,places,tracks,collections}.ts` and take one
  `MergeRun` (`apply-run.ts`). Every move was verbatim, with the same writes inside the same
  transactions; `merge.test.ts` and `merge-alongside.test.ts` pass unchanged. The repeaters
  factory went from 1,605 to 624 lines. Debt: `bringIn` and the `importing` lock it shares
  with `mergeAll` and `eraseAll` stay in the factory, because moving them needs a shared lock
  object and so is a rewrite; `undoMerge` is unsplit; the search, downloads, portable, kiwix,
  documents and notes factories are not started, and the two `register*` functions need a
  state object designed before their routes can move.
- **CQ-8.** `PowerPlanPage` 702 to 215 lines, `CoveragePage` 684 to 297, `EncryptedNote` 604
  to 223, and `book.ts` 2,661 to 349 with one file per section under
  `household-book/sections/`. Before the first move the book's whole output was pinned by
  fingerprint for five fixed households (`household-book.test.tsx`, "the whole book,
  pinned"); that test must be updated in the same change whenever the book is meant to
  change. Debt: the other 31 components over 300 lines are untouched (the soft rule applies
  when they are next changed); the parent pages still own all state and pass it down.
- **TM-4.** The suite can be run as four shards, each on its own ports, servers and empty
  data folder (`pnpm e2e:shards`), and a 47-test `@smoke` subset runs in about six minutes
  (`pnpm e2e:smoke`). On 21 December 2026 the shards ran 158, 153, 155 and 155 tests, 621 in
  all, and all passed (the fourth on its second run). Debt: about one smoke test in five
  cannot run twice on the same server, and `maps-touch.iphone.spec.ts:176` fails about one
  run in five on its own.
- **TM-1 stage 3.** `.github/workflows/nightly.yml` runs the Chromium projects in four shards
  on Linux and the iPhone project on macOS, builds and starts the Docker image for amd64 and
  arm64 without pushing, and runs the Pi script tests; it needs no secret. Debt: until its
  first run it was checked only as YAML; the streets image and the P.533 engine are not
  built in CI.
- **Stand-ins (TM-11, owner's decision of 21 December).** The 20 test stand-ins are obeyed
  only by a start that sets `OUTPOST_ALLOW_TEST_STAND_INS`, which `createTestApp` and both
  Playwright configs do; any other start drops them before the configuration is read and
  names them once in a warning, without values. Debt: nothing stops a person setting the
  switch on a real install.
- **Sizes (CQ-12, owner's decision of 21 December).** Every limit stated in a message, a
  screen or the guide is a whole number of 1,000,000 (or 1,000, or 1,000,000,000) bytes with
  its figure unchanged, written with `formatByteLimit`. Debt: memory figures stay in MiB, the
  MCP body stays 262,144 bytes, the upload default became 2,000 MB on 22 December.
- **Catalogue (owner's decision of 21 December).** Every entry that bars commercial use says
  "Non-commercial use only" and then the exact licence or whose terms; a test holds the form.
  Three entries whose terms are not a plain bar were left as written.
- **CQ-9 (rest).** `undoMerge` holds only which kind each line of the record is, with each
  kind in `merge/undo-*.ts`. The downloads, documents and notes factories and
  `registerPortable` were split by verbatim moves (downloads 1,060 to about 430 lines,
  documents 878 to about 320, notes 814 to about 150, `registerPortable` 1,358 to about 330).
  The one seam that is not a plain move is in downloads: what a run did in its `finally` is
  the manager's `ended(id)`. Debt: `gather`, `build` and `runDownload` are still single
  functions of 300 to 440 lines; `registerKiwix`, the search factory and repeaters' `bringIn`
  with its lock are not started, the first and last because they need a shared state object.
- **PF-3 (rest).** The pass over the full-text index with BM25, three fifths of a search at
  10,000 pages, cannot be made cheaper without changing results, so its answer is kept by
  match until anything in the database changes (at most 3 MB). A repeated question costs
  about a third less at 10,000 pages, with order, scores and snippets identical. Debt: a
  first-time question costs what it did; lowering that means bounding the ranked set,
  changing the what-to-do scan's rank or adding a prefix index, each the owner's decision.
- **Not started:** AR-4 steps 2-3 (overlay registry; it can start on `use-map-overlays.ts`),
  AR-9, AR-13, PF-9.

- **CQ-1, the rest (21 December).** `MapsPage` is 899 lines (from 1,912), with 9 effects and
  no dependency-list suppression of its own. Opening things, the address links, engine
  start-up, tool switching, the layout measurements, what other features put on the map and
  what the map does for what is in hand are hooks beside the page, each called where its
  effects stood; the address links are five hooks because other sections' effects stand
  between them. The cards, the phone's task bars and sheets, the dialogs, the notices, the
  search bar and footer, and the tool lists are in files of their own, not in
  `map-chrome.tsx`, which was already 895 lines. **Debt:** the 600-line target is not met.
  What is left is state declarations and hook wiring that only grouping the state (or a
  context) would shorten, which is a design change and not a move; some callbacks
  (`saveDraft`, `chooseResult`, `changeMapStyle`); about 150 lines of JSX. `PhoneTasks` and
  `handCardOf` each take over 30 inputs. Render counts were never measured.
- **CQ-1, finished (24 December, the owner's design).** `maps-page.tsx` is 481 lines (from
  897 that morning). Its loose state is four hooks of plain state with no effects, each
  returning one object: `useLayerState` (style, shading, contours, road numbers, hidden routes,
  readout format, and `changeMapStyle`), `useSheetState` (panel and sheet height, compact
  layout, a task's bar and sheet height, the wide panel's element, the saved route open on a
  phone, the engine, and the three sheet callbacks), `useHandState` (tool, reveal, line of
  sight's start, draft, moving, pin, open route, Find a route and its preview, profile point)
  and `useAskState` (print asked, the map's menu, files dropped, Offline maps' intent and
  `clearIntent`, the two cards put away, Nearest and its kind), in `features/maps/state/`.
  The existing hooks take the groups they read, typed as a `Pick` of each and taken apart on
  their first line, so every dependency list names what it did. The returned JSX is one body
  component, `MapsBody` (`maps-body.tsx`), with the values only it read. **Kept as they
  were:** the grids, grey line, imagery and line of sight stay hooks of their own in the page
  (they have effects and need the engine); `useMapDrop` keeps its one callback, and
  `usePhoneBrowse` and `useDraw` their inputs, which their tests build. **Measured:** 4
  `useEffect` calls are written in the page (the entry above counted 9 by another reckoning)
  and 157 are reached through its hooks on one render, none a layout effect; the list of
  their call chains, in order, is identical before and after (traced with a wrapped
  `useEffect` in a throwaway test). Renders for a fixed run (open, switch a layer, open and
  close the sheet or panel, take up and put down a tool, save a place from the map's menu),
  as screen / the part holding the map / commits: phone 28 / 24 / 47-48 and wide 26 / 22 / 45,
  the same before and after, step by step; `maps-page-renders.test.tsx` keeps them as upper
  bounds. Gzipped (Vite's figures): main entry 154.98 KB before and 154.97 after (480,698
  bytes both), the shared `overlays` chunk 12.36 and 12.35 (44,246 bytes both), the maps-page
  chunk 119.72 and 120.49 (387,424 to 390,793 bytes; the property names of the groups and of
  `MapsBody`'s props). **Debt:** `MapsBody` takes about 70 props, and `PhoneTasks` and
  `handCardOf` still take over 30 each.
- **AR-4 steps 2-3.** Not started. `use-map-things.ts` is now the one place in maps that
  calls every other feature's on-map hook, and is where the registry should start, with
  `use-map-overlays.ts`.

- **CQ-2, maps (21 December).** `features/maps` now sends and reads the shared types where
  one existed, with `satisfies` on the body; `MarkerInput` and `MarkerResponse` are in
  `packages/shared`, and the five answers that start a download are `DownloadResponse` on
  both sides. The differences found were in the typing only (marker fields required on the
  web and optional on the route, no `noteId`; a saved recording read without
  `alreadySaved`). **Debt:** maps' inline bodies with no shared name (track patch, estimate,
  imagery, place-name datasets, repair) and the zod-only bodies are still not compared by
  the compiler.
- **AR-4 steps 2-3 (part, 21 December).** What other features put on the map is one list
  (`maps/map/overlay-list.ts`) of entries each feature exports from its own `map-overlay`
  file. The map's style, the printed map, the Layers sheet and `use-map-things.ts` read it,
  with layer order kept by five named places in the stack and effect order by three stages,
  and the whole stack pinned by id in `overlay-entry.test.tsx`. All nine features' layers and
  sources come through the list, and `map/overlays.ts` imports no feature; households,
  celestial navigation, satellites and mesh also give their hooks, and heard its print
  entry. This replaces the "Not started" line above. **Debt:** the hooks of heard, a
  receiver's range, repeaters and the reference layers need a wider context than the engine;
  the heard and reference rows in the Layers sheet, the repeaters' print entry (mid-list) and
  the card chain in `map-cards.tsx` are still named by maps; the order of keys in the
  style's `sources` object changed, which nothing reads.

- **PF-1 (21 December).** Worker heap limits are fitted to what a container's memory limit
  leaves (`fittedHeapMb` in `core/memory.ts`: the usual constant, or free memory less a
  128 MiB margin, refused in words below 128 MiB) at the five sites the finding lists. The
  country-file reader that stopped the owner's Pi three times that day, its first under the
  1 GiB limit, no longer holds what matched in memory: it sets it aside on disk and reads
  positions in rounds of at most 256 MiB (United Kingdom: 1,614 MiB heap before, 51 MiB
  after, the same output by SHA-256). A file left under its final name by a stop goes with
  its download when removed, only when it is that download's own and the person did not
  choose to keep it. **Debt:** the margin, the floor and the round size are judgements until
  measured in Compose on the Pi under the limit; the GPX and propagation workers and the
  roads build's typed arrays are not fitted; a kept file whose download failed and was
  removed stays with no record (an owner question).
- **PF-4 (not done, an owner decision).** V8's ceiling in a 1 GiB container was measured at
  536 MiB, so the main process already has one that follows `OUTPOST_MEMORY_LIMIT`. The
  recommended `--max-old-space-size` would also cap every worker (measured: a worker asking
  for 1,024 MB got 408 MiB under `=384`).

- **AR-4 steps 2-3, finished (22 December).** Every feature's map hook now runs from its
  own entry, at a typed stage, and entries also give Layers-sheet rows, print tick boxes, a
  card and map-button switches, so `use-map-things.ts`, `use-phone-browse.tsx`,
  `print/overlays.ts`, the card chain and the map's tools name no overlay feature. Layer,
  source, print, card and row order are unchanged and pinned by tests. Each overlay is three
  halves side by side in its feature's folder: the drawn half (`map-overlay.ts`: sources and
  layers), which is all that every map loads; the screen half (`map-overlay-screen.tsx`),
  read only by the Maps page; and the print half (`map-print.ts`), read only by the lazily
  fetched print dialog. The types tie each half to its drawn half and
  `overlay-list.test.ts` fails if a half is unlisted or out of order. The first version put
  everything in one entry and took the shared overlays chunk from 13 to 39 KB gzipped for
  about 16 map screens; the split brought it to 12.3 KB and no other screen loads more than
  before. **Debt:** the maps-page chunk is 1.5 KB gzipped larger; the screen still names
  features for `cardOpen`/`recordOpen`, `repeaters.ranging`, the find-in-layers task,
  `reference.open` in the dialogs, reference credits, the `SightStart` type and the place
  images.

- **PF-9 (24 December): measured, nothing restructured.** The finding said to act only if
  a phone profile showed that parse time matters. The first paint's files are 28, 1,143,267
  bytes raw and 295,106 Brotli (27, 1,127,068 and 288,366 on 6 December). Home in Chromium
  as a Pixel 7 with the processor slowed six times, the cache off and no service worker,
  median of five loads from the packaged app on the development Mac while it was busy with
  other work: first contentful paint 552 ms, load event 260 ms. That is not a wait worth
  trading for lazy sidebar code and a regenerated keep-list, so the notes tree and shell
  notices stay in the first bundle. **Not measured:** a real phone over Wi-Fi from the Pi.
- **AR-13 (24 December).** Four modules that kept their service in `index.ts` now have a
  `service.ts`, and `index.ts` is routes and wiring, registering jobs, hooks and listeners in
  the order it did before: `semantic` 665 to 162 lines (service 448; writing and reading
  vectors as files in `vectors-file.ts`, 157), `database` 629 to 122 (service 586, with the
  jobs' handlers), `emergency-plans` 670 to 233 (service 448), `streets` 656 to 152 (service
  459; the sentences about hills in `hills-words.ts`, 61). What other modules imported from
  the routes' files of `tools`, `retrieval`, `answers` and `learning` moved beside them
  (`tools/types.ts`, `retrieval/context.ts`, `answers/subject.ts` and `limits.ts`,
  `learning/archive-key.ts`), and manage reads the reclaim job's name from
  `database/service.ts`. `test/module-index-imports.test.ts` fails when a module imports
  another module's `index.ts`, types included, with no exceptions now that kiwix is split
  (next entry). **Debt:** `index.ts` files still over 500 lines, not in this step:
  `maps/imagery` 1,133, `maps` 637, `satellites` and `update` 517, `learning` 504,
  `answers` 503.
- **CQ-9, the leftovers (24 December), with AR-13 for kiwix.** All verbatim moves; routes,
  responses, log lines, messages, job names and timings are unchanged, and tests changed
  only where they import from. `kiwix/index.ts` 1,316 to 175 lines: what `registerKiwix`
  shared became one `KiwixState` first (`state.ts`), then the service went to `service.ts`
  (`createKiwix`, which makes the parts and pushes `ctx.onClose` in the old order), with
  `library-sync.ts`, `serving.ts`, `book-search.ts`, `reference-source.ts`, `proxy.ts`
  and `tuning.ts` beside it; `satellites` now imports `kiwix/service.ts`, so no module
  imports another's `index.ts` for kiwix. The search factory 1,156 to 396 lines
  (`service.ts` 1,849 to 1,002): `writing.ts`, `erasing.ts`, `hidden.ts`, `words.ts` and
  `passages.ts`, sharing one `SearchShared`; what moved is still exported from
  `service.ts`. The repeaters factory 624 to 399: the `importing` flag is `lock.ts`'s
  `ImportLock`, and with it `bringIn` moved to `bring-in.ts`. `gather` 441 to 126 lines,
  its sections functions beside it adding to one `Gathering`. **Left whole:** `build`
  (434 lines), because its numbered steps share the running byte count and the checks
  that the folder is still on the drive it was queued for (`recorded` changes when the
  marker is noted), so splitting it would thread a mutable context through the code that
  keeps a write off the wrong drive; `runDownload` (287), because every step reassigns the
  one `row` the final `catch` explains and the repair and refetch loop shares its counters,
  and downloads' behaviour is held as decided; and the search factory's `search()` (241),
  which is the order of one search over a dozen shared locals.
- **AR-9 (24 December).** The libraries that lived in feature folders moved, by `git mv`
  and one library to a commit, to `lib/map/` (geometry, scale, graticule and the map's
  style), `lib/pdf/` (the PDF writer and its page, the made-PDF actions and the block page
  model, which is the one split: `propagation/plans/document.ts` kept the plan's own blocks),
  `lib/print-kit/`, `lib/markdown/` (the Markdown renderer and its figures) and
  `lib/tool-kit/` (the calculators' kit); the parts of a settings section went to
  `components/settings/`. No re-export was left. `lib/shared-direction.test.ts` fails when
  `lib/` or `components/` imports a feature, or `lib/` the shell; `web-screens.md` lists the
  folders. Measured on the feature-level import graph (type imports counted or not, the
  same): the largest strongly connected group went from 44 features to 29, and mutual pairs
  from 43 to 32. The first-paint files are the same 26, and the entry, the shared `overlays`
  chunk and the maps page changed by +3, -2 and -12 bytes gzipped. Left, and why: the map
  engine (`maps/map/engine.ts`) draws the overlay registry's layers, so it cannot leave Maps
  without that being handed to it, which is a change and not a move (other features import
  only its type); `households/home.tsx` and `maps/data.ts` are the households' and the map's
  own data hooks and lines on screen, and moving them with `use-household.ts` would take
  the group only from 29 to 26 (measured on the graph, not done).
  **Debt:** the target of "a handful" is not met. The 29 are tied by screen parts, not
  libraries: the overlay list imports every overlay feature, which import the map's screen
  pieces (`overlay-screen`, `map-footer`, `map-chrome`) back; households, propagation,
  emergency plans, the household papers and the out-of-reach app use one another's screens
  and data. Three smaller groups remain: chat, help, search and set-up; downloads and manage;
  library and the reader. Three tests that moved still read feature code (`lib/pdf/pdf.test.ts`
  reads the map export's `pageDay`; `lib/map/style.test.ts` and `map-styles.test.ts` the
  overlays' layers); the guard looks at source files only. This replaces AR-9 in the
  "Not started" line above.
- **TM-8 (24 December 2026, steps 3 and 4).** Isolation stays on. Measured on an Apple M2
  Max with other work beside it (load average at start and end in brackets): the plain web
  suite took 82 s (5 to 19) before and 103 s (10 to 30) after, 5,189 passed and 2 skipped,
  the slowest file 17-22 s, so no file is over 30 s. Tried with `--sequence.shuffle`:
  `isolate: false` (seed 1111: 11 files and 45 tests failed, 389 s, because one file's tests
  each waited out the 20 s limit; again after the fixes below, seed 1111: 8 files and 18
  tests failed, 42 s); `pool: 'vmThreads'` (seed 1111: 42 files and 124 tests failed and
  10 tests were not collected, 288 s: no `ReadableStream`, `location` that cannot be
  redefined, a module that would not resolve); and two Vitest projects, the 52 files that
  call `vi.mock` isolated and the rest sharing a jsdom (seeds 1111, 2222 and 3333: 5, 3
  and 3 files failed, 83, 121 and 171 s). Every file that failed passed alone with the same
  seed, so the failures are between files and change with the order; chasing them one by
  one was not pursued. Fixed on the way, each right with isolation on: `test-setup.ts`
  now also calls `vi.restoreAllMocks()` (six files left spies in place, among them a
  silenced `console.error` and `window.location`'s getter); `test-setup.test.ts` passes in
  either order for a reason; the live gpg exchange in `encryption/engine.test.ts` keeps its
  steps in order (`shuffle: false`); `maps/back/use-back.test.tsx` and
  `maps/recording/record-ui.test.tsx` no longer depend on the test before them. With
  isolation on, shuffled runs with seeds 1111, 2222 and 3333 then all passed (5,189 and 2
  skipped; 105, 97 and 103 s at load 26 to 38). The slowest twenty are in
  `docs/testing-status.md`. **Debt:** the files that failed when sharing a jsdom, any of
  them possibly a victim of another: `lib/notify`, `kept/area`, `qr/qr-page`,
  `qr/qr-sheet-pdf`, `encryption/print-view`, `notes/encrypted-note`, `notes/page-tree`,
  `settings/backup-section`, `maps/radio/range-repeaters`, `maps/imagery/imagery`,
  `propagation/wire`, `propagation/plans/plans`, `components/ui/dialog`,
  `explore/explore-page`, `maps/data-page/map-data-page`, `maps/directions/directions`,
  `search/answer`, `maps/task/frame`, `markdown/figures/mermaid`, `lib/use-address-text`,
  `games/skerry/skerry-page`, `markdown/document-markdown`, `supplies/supplies` and
  `maps/map-chrome`. Most of those in the first runs mock a module with `vi.mock`, which a
  shared module cache does not undo.
- **TM-9 (24 December).** Two signals, written on the element and not kept in React state:
  the map's element carries `data-map-camera`, "moving" from the start of a move and
  "settled" a turn after the last one ends with none still owed (a press waiting to move the
  cross, padding waiting for a fly); the Maps list sheet and the Layers and Tools sheets carry
  `data-settled` once their own transition or animation has ended, at once with reduced
  motion (`lib/settled-mark.ts`). `e2e/tests/settled.ts` has `mapAtRest` (camera settled,
  map idle, no sheet sliding, checked again two frames on) and `steady` (a target's box the
  same two frames running). Before: 76 sleeps, which the 21 December note split as 27
  waiting for the map or a sheet, 22 the input, 15 that nothing happens and 12 unverified.
  Counted again one by one: 34 went, 29 that waited for the map, a sheet or CSS movement and
  5 that waited for a response, a drawn PDF page, a scroll or the focus coming to rest. The
  42 left each carry a comment saying why: 16 are the input itself (a press or a hold of
  that length, a finger's pace), 17 assert that nothing happens in that time, and 9 wait for
  something with no signal, in the reading specs (10 to 15 minutes a run) and three others,
  not run to prove a change. So the criterion is met in its second reading (every remaining
  sleep says why), not the first (under 15). `directions-fit` and `maps-browse` passed
  `--repeat-each=10` (210 of 210). The 22 other spec files whose waits changed ran four
  times: 104 of 105, then 105 of 105 three times in a row. **Debt:** the 9 unproved ones.
  The one failure: in `maps-tasks.mobile.spec.ts` at 320 by 568 with the largest text, the
  message about an unsaved move covered the task bar's way out and did not go, so the tap
  waited until the test's time ran out; the likeliest cause is the test's mouse, left over
  the message by the drag before it, which holds a message open. It did not recur in seven
  further runs of that test, two of them on the spec as it was before.

## Bead index

Epic: `outpost-p5g8`. Priority follows the category: High = P1, Medium = P2, Low = P3.

| Phase | Finding | Bead | Priority |
| --- | --- | --- | --- |
| 0 | AR-1 step 1 (guard test) | outpost-p5g8.20 | P1 |
| 0 | TM-1 + DP-2 (PR CI) | outpost-p5g8.59 | P1 |
| 0 | TM-2 | outpost-p5g8.61 | P1 |
| 0 | TM-3 | outpost-p5g8.62 | P1 |
| 0 | TM-7 | outpost-p5g8.66 | P2 |
| 0 | TM-13 | outpost-p5g8.72 | P3 |
| 0 | TM-16 | outpost-p5g8.75 | P3 |
| 1 | CQ-3 | outpost-p5g8.3 | P2 |
| 1 | CQ-4 | outpost-p5g8.4 | P2 |
| 1 | CQ-11 | outpost-p5g8.11 | P3 |
| 1 | CQ-16 | outpost-p5g8.16 | P3 |
| 1 | CQ-17 | outpost-p5g8.17 | P3 |
| 1 | CQ-18 | outpost-p5g8.18 | P3 |
| 1 | CQ-19 | outpost-p5g8.19 | P3 |
| 1 | AR-4 step 1 (move `EMPTY`) | outpost-p5g8.24 | P1 |
| 1 | AR-10 | outpost-p5g8.31 | P2 |
| 1 | AR-12 | outpost-p5g8.33 | P3 |
| 1 | AR-14 | outpost-p5g8.35 | P3 |
| 1 | PF-5 | outpost-p5g8.40 | P2 |
| 1 | PF-6 | outpost-p5g8.41 | P2 |
| 1 | PF-7 | outpost-p5g8.42 | P3 |
| 1 | PF-10 | outpost-p5g8.45 | P3 |
| 1 | PF-11 | outpost-p5g8.46 | P3 |
| 1 | PF-12 | outpost-p5g8.47 | P3 |
| 1 | DP-1 | outpost-p5g8.48 | P1 |
| 1 | DP-3 | outpost-p5g8.49 | P2 |
| 1 | DP-6 | outpost-p5g8.52 | P2 |
| 1 | DP-7 | outpost-p5g8.53 | P3 |
| 1 | DP-8 | outpost-p5g8.54 | P3 |
| 1 | DP-9 | outpost-p5g8.55 | P3 |
| 1 | DP-10 | outpost-p5g8.56 | P3 |
| 1 | DP-11 | outpost-p5g8.57 | P3 |
| 1 | DP-12 | outpost-p5g8.58 | P3 |
| 1 | TM-5 | outpost-p5g8.64 | P2 |
| 1 | TM-6 | outpost-p5g8.65 | P2 |
| 1 | TM-8 | outpost-p5g8.67 | P2 |
| 1 | TM-10 | outpost-p5g8.69 | P2 |
| 1 | TM-12 | outpost-p5g8.71 | P3 |
| 1 | TM-14 | outpost-p5g8.73 | P3 |
| 1 | TM-15 | outpost-p5g8.74 | P3 |
| 1 | TM-17 | outpost-p5g8.76 | P3 |
| 2 | CQ-2 | outpost-p5g8.2 | P1 |
| 2 | CQ-5 | outpost-p5g8.5 | P2 |
| 2 | CQ-6 | outpost-p5g8.6 | P2 |
| 2 | CQ-7 | outpost-p5g8.7 | P2 |
| 2 | CQ-10 | outpost-p5g8.10 | P2 |
| 2 | CQ-12 | outpost-p5g8.12 | P3 |
| 2 | CQ-13 | outpost-p5g8.13 | P3 |
| 2 | CQ-14 | outpost-p5g8.14 | P3 |
| 2 | CQ-15 | outpost-p5g8.15 | P3 |
| 2 | AR-1 steps 2-3 (registry) | outpost-p5g8.21 | P1 |
| 2 | AR-2 | outpost-p5g8.22 | P1 |
| 2 | AR-5 | outpost-p5g8.26 | P2 |
| 2 | AR-6 | outpost-p5g8.27 | P2 |
| 2 | AR-7 | outpost-p5g8.28 | P2 |
| 2 | AR-8 | outpost-p5g8.29 | P2 |
| 2 | AR-11 | outpost-p5g8.32 | P2 |
| 2 | PF-1 | outpost-p5g8.36 | P1 |
| 2 | PF-2 | outpost-p5g8.37 | P2 |
| 2 | PF-3 | outpost-p5g8.38 | P2 |
| 2 | PF-4 | outpost-p5g8.39 | P2 |
| 2 | PF-8 | outpost-p5g8.43 | P3 |
| 2 | DP-4 | outpost-p5g8.50 | P2 |
| 2 | DP-5 | outpost-p5g8.51 | P2 |
| 2 | TM-9 | outpost-p5g8.68 | P2 |
| 2 | TM-11 | outpost-p5g8.70 | P2 |
| 3 | CQ-1 | outpost-p5g8.1 | P1 |
| 3 | CQ-8 | outpost-p5g8.8 | P2 |
| 3 | CQ-9 | outpost-p5g8.9 | P2 |
| 3 | AR-3 | outpost-p5g8.23 | P1 |
| 3 | AR-4 steps 2-3 (overlay registry) | outpost-p5g8.25 | P1 |
| 3 | AR-9 | outpost-p5g8.30 | P2 |
| 3 | AR-13 | outpost-p5g8.34 | P3 |
| 3 | PF-9 | outpost-p5g8.44 | P3 |
| 3 | TM-1 stage 3 (nightly) | outpost-p5g8.60 | P1 |
| 3 | TM-4 | outpost-p5g8.63 | P1 |

Dependencies recorded in beads: AR-1 registry on AR-1 guard; AR-4 registry on AR-4 step 1;
TM-1 stage 3 on the PR workflow and TM-4; TM-5 and TM-13 on the PR workflow; TM-6 on TM-2;
CQ-10 on TM-2; PF-4 on PF-6; DP-4, DP-7 and DP-8 on DP-6.
