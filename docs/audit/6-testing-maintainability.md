# Audit area 6: testing and maintainability

Auditor 6 of 6. Read-only. Repository at HEAD `16ce828d` (6 Dec 2026). No files in the repository were changed.

## How this was done

- Read CLAUDE.md, AGENTS.md, README.md, CONTRIBUTING.md, docs/architecture.md, docs/development/server-modules.md, docs/testing-status.md, all three test configs (`apps/server/vitest.config.ts`, `apps/web/vite.config.ts` `test:` block, `e2e/playwright.config.ts`) and the test helpers (`apps/server/test/helpers.ts`, `voacap-data.ts`, `work-cost.ts`, `apps/web/src/test-setup.ts`, `e2e/tests/fixtures.ts`).
- Mapped every server module and web feature to its tests by file name, by `/api/<prefix>` route use and by imports of `src/modules/<name>/` (Appendix A). **No coverage tool was run.** Coverage statements are reasoned from that mapping and from reading test names, not measured line coverage.
- Ran these single test files (Node 26.13.1, `/opt/node26/bin`) to count skips and time things:
  - 10 skip-gated server files (156 tests: 125 passed, 31 skipped, 0 failed).
  - The 11 VOACAP-gated server files with `OUTPOST_VOACAP_CACHE=/nonexistent-voacap` (218 tests: 51 passed, **167 skipped**).
  - `apps/web/src/features/games/fishing/fishing-page.test.tsx` twice: 97.6 s wall, 87.3 s inside the tests.
- Read the earlier full-suite logs (`full-server.log`, `full-web.log`, both 28 Nov) for Vitest's own isolation hints.
- The JSON outputs and lists named below (`tm-*.json`, `tm-all-envs.txt`) and the measuring scripts were throwaway and are not in the repository.

**Summary: Critical 0, High 4, Medium 7, Low 7 (18 findings).**

The headline is good news. The server suite is unusually strong on the paths where a fault loses data or opens a hole: restore (including power cuts mid-restore), migrations, the PIN on every route, backups never carrying the PIN, the three-way drive merge (including a hostile drive), household separation in search, erase-everything against every table. I found **no critical path that is untested**, so there is no Critical finding. The weaknesses are about the process around the tests, not the tests themselves. Nothing runs automatically. A fresh clone quietly skips the propagation engine's tests. The browser suite takes two hours on one shared server. One privacy path (the model's look-up tools across households) has no regression guard.

---

## Findings, ranked

### TM-1. Nothing runs automatically: no CI, yet Dependabot is turned on

- **Category:** High
- **Description:** The repository has `.github/dependabot.yml` (weekly npm, monthly Docker) but no `.github/workflows/`. No lint, typecheck, unit suite, e2e, catalogue validation, Docker build or Pi script check runs on a push or a pull request. CONTRIBUTING.md says so plainly ("There is no build service: run every check yourself"). Dependabot PRs will therefore arrive with no checks at all, and the `retries: process.env.CI ? 1 : 0` and HTML-reporter branches in the Playwright config never apply. Every guarantee depends on whoever (or whichever agent) made the change running about 20 minutes of unit suites plus about 2 hours of e2e by hand.
- **Affected files:** `.github/dependabot.yml:1-13`; `.github/workflows/` (absent); `CONTRIBUTING.md:38-52`; `e2e/playwright.config.ts:279-280`.
- **Evidence:** `ls .github` gives `dependabot.yml` only. No git hooks (`.git/hooks` holds only samples; no husky or lefthook).
- **Recommended solution:** A GitHub Actions workflow in stages:
  1. On every PR: `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm catalog:validate` (offline).
  2. On every PR: the server and web Vitest suites, each sharded (`vitest --shard=i/4`) over a matrix. Cache `engines/voacap/.cache` and the embedding model with `actions/cache`, keyed on `engines/voacap/coefficients.json` and the model manifest, so the gated tests run (see TM-2).
  3. Nightly, or on a `main` merge: `build-app.mjs` plus e2e sharded with per-shard ports (TM-4), `docker build` for `linux/arm64` and `linux/amd64` without pushing, `deploy/pi/test/scripts.sh`, and the WebKit project on a macOS runner (TM-5).
- **Expected benefit:** Regressions caught before merge. Dependabot PRs become safe to merge. The e2e suite's 2 hours moves off the developer's machine.
- **Effort:** M (1-2 days for stages 1-2; another 1-2 days for stage 3 with caching and sharding).
- **Regression risk:** None to the product. CI may at first expose existing flakes (TM-4, TM-9).
- **Acceptance criteria:** A PR shows required checks for lint, typecheck, catalogue, server and web tests. A nightly e2e run publishes its report as an artifact. A Dependabot PR runs the same checks. CONTRIBUTING.md describes what runs where.

### TM-2. On a fresh clone 167 propagation tests skip silently, and the e2e suite will not start

- **Category:** High
- **Description:** `describeWithVoacapData` turns every test of the real HF engine into `describe.skip` when the git-ignored `engines/voacap/.cache` is empty. It writes a `console.warn` and nothing else, and the run still passes. The long-quoted baseline of "3,845 passed, 198 skipped" was almost entirely this: 167 of the 198 skips are VOACAP-gated. The other 31 are 13 needing the embedding model, 13 needing the P.533 engine, 3 needing Valhalla, 1 scale test and 1 macOS-only test. So for as long as that baseline was accepted as normal, the core of the HF propagation feature was not being tested. Four whole files skip completely: `propagation-kept`, `propagation-sloping`, `propagation-sloping-api`, `propagation-wire`. The cache was only filled in this environment at 14:28 today (directory mtime). Meanwhile `e2e/playwright.config.ts` *throws* without the cache, and CLAUDE.md, AGENTS.md and CONTRIBUTING.md never mention the step that fills it. The README (line 263) calls the data "optional" and shows only the `--data-dir` form, not `--cache`.
- **Affected files:** `apps/server/test/voacap-data.ts:28-50`; the 11 files importing it (Appendix B); `e2e/playwright.config.ts:214-219`; `CLAUDE.md` Build & Test; `CONTRIBUTING.md:21-52`; `README.md:263`.
- **Evidence:** With `OUTPOST_VOACAP_CACHE=/nonexistent-voacap`: 218 tests, 51 passed, 167 skipped (Appendix B per file). With the cache present, the ten other gated files give 31 skipped. 167 + 31 = 198, exactly the old baseline. The 28 Nov full-run log shows "255 passed | 6 skipped (261) … 198 skipped".
- **Recommended solution:**
  - Add `OUTPOST_TEST_REQUIRE=voacap,model,…` (or a single `OUTPOST_TEST_STRICT=1`). Under it, a gated suite *fails* with its reason instead of skipping. CI and the release checklist set it.
  - Have a Vitest `globalSetup` print one end-of-run line naming each gate that was closed and how many tests it skipped.
  - Add the `fetch-voacap-data.mjs --cache` step, and `playwright install chromium`, to CLAUDE.md's Build & Test block and CONTRIBUTING.md's setup. Correct README line 263 so it says the cache is needed for the tests.
- **Expected benefit:** A green run means the engine was tested. Nobody accepts a skip count as normal again.
- **Effort:** S (half a day).
- **Regression risk:** Very low (test infrastructure only).
- **Acceptance criteria:** With the cache absent and strict mode on, `pnpm --filter @outpost/server test` fails and names the missing cache. Without strict mode the summary lists "voacap: 167 skipped". CLAUDE.md and CONTRIBUTING.md list the cache step. The documented baseline skip count is updated to the true figure for a fully provisioned machine (about 31 here; fewer with the model).

### TM-3. The model's look-up tools are not tested across households, and `medical_sheets` has no test at all

- **Category:** High (a privacy regression guard is missing. Current behaviour appears correct by delegation, so this is not Critical.)
- **Description:** Chat and MCP clients can call `medical_sheets`, `supplies` and `emergency_plans` (`modules/tools/`). Each one delegates to the screen's household-scoped service, so today it returns only the current household's data. But `test/tools.test.ts` has describe blocks for `supplies` and `emergency_plans` and none for `medical_sheets`. No test in `tools.test.ts`, `chat-tools.test.ts`, `mcp.test.ts` or `review2-mcp*.test.ts` creates a second household. The search path is guarded thoroughly (`household-papers-households.test.ts`, `search-intent.test.ts:381-430`), but MCP is an interface for external programs, and nothing would catch a refactor that made a tool call `list()` with no household, or `listAll()`.
- **Affected files:** `apps/server/src/modules/tools/medical.ts:16-40`, `supplies.ts:33-110`, `plans.ts:15-30`; `apps/server/test/tools.test.ts:187-236` (no `medical_sheets` block); `apps/server/src/modules/household-papers/medical.ts:119-137`.
- **Evidence:** `grep medical_sheets test/*.ts` finds nothing. `grep -l household test/tools.test.ts test/chat-tools.test.ts test/mcp.test.ts` finds only a board-message string.
- **Recommended solution:** Add one describe block, "tools with several households", to `tools.test.ts`. Make two households with a sheet, a supply and a plan each. Call each tool directly and through `/mcp`, and assert that the other household's names never appear. Repeat after switching the current household. Also cover `medical_sheets` itself: plain and encrypted counts, the person filter, and that GP and next-of-kin contacts are left out (its doc comment promises this).
- **Expected benefit:** A regression guard on the one route where household data leaves Outpost for a third-party program.
- **Effort:** S (half a day).
- **Regression risk:** None (tests only).
- **Acceptance criteria:** The new tests fail if `medical.list()` in the tool is replaced by `listAll()`, and fail if contact fields appear in the answer.

### TM-4. The e2e suite is one shared server, one worker, over two hours, and order-dependent

- **Category:** High
- **Description:** `playwright.config.ts` runs all 205 spec files (about 524 tests) with `workers: 1` and `fullyParallel: false` against one "open" server whose data directory lives for the whole run. Nothing resets state between specs. Each spec cleans up after itself where someone noticed a leak: `emergency-plans.mobile.spec.ts:12-17` now deletes its saved place "left behind, it was counted by the Maps specs that come after", and `fixtures.ts:86-93` has `clearPages` because "pages left by earlier tests" broke drag tests. Some specs cannot run twice on one server. `merge.spec.ts:30` writes a fixed `"Homecoming drive"` folder and `:54` inserts the fixed id `01e2emergedrivepage0000000`. `tasks.spec.ts:80` skips when the test before it did not leave a `jobId`, which hides a failure as a skip. The result is a suite too slow to run before each change, whose failures depend on what ran first.
- **Affected files:** `e2e/playwright.config.ts:275-282` (workers, fullyParallel), `:345-375` (single open server); `e2e/tests/fixtures.ts:86-93`; `e2e/tests/merge.spec.ts:30,54`; `e2e/tests/tasks.spec.ts:80`; `e2e/tests/emergency-plans.mobile.spec.ts:12-17`.
- **Evidence:** As listed above. 82 spec files carry their own `afterEach`/`afterAll` cleanup. The config already supports a second suite on other ports (`OUTPOST_E2E_PORT`, `OUTPOST_E2E_FILES_PORT`, `OUTPOST_E2E_OUTPUT`; CONTRIBUTING.md:53-58).
- **Recommended solution:**
  1. **Shard now, at no code cost.** `playwright test --shard=i/N`, each shard with its own `OUTPOST_E2E_PORT` and files port, gives N fresh servers. That is roughly N times faster, and it exposes order dependence, which is useful.
  2. **Make specs idempotent.** Use unique names and ids (`Homecoming drive ${Date.now()}`, a ULID for the inserted note), so any spec can run twice on one server. Add a `--repeat-each=2` run of a sample to prove it.
  3. **Tag a smoke subset** (`@smoke`, about 40 tests across the main screens, under 10 minutes) for use before every change. The full suite runs nightly (TM-1).
  4. Make dependent pairs such as `tasks.spec.ts` `test.describe.serial`, so a failure is reported as a failure, not as a skip.
- **Expected benefit:** e2e becomes usable during development, and flakes caused by ordering disappear or become visible.
- **Effort:** S for sharding and smoke tagging. M for making all specs idempotent, done gradually as specs fail under sharding.
- **Regression risk:** Low. Sharding may surface hidden order dependence, which is the point.
- **Acceptance criteria:** `pnpm e2e --shard=1/4` through `4/4` each pass on fresh servers. `merge.spec.ts` passes with `--repeat-each=2`. A documented `pnpm e2e:smoke` runs in under 10 minutes.

### TM-5. Gated suites that no machine is known to run

- **Category:** Medium
- **Description:** These suites run only when someone sets them up by hand, and nothing records whether anyone has:
  - **The 21 `*.iphone.spec.ts` files.** The `iphone` project needs WebKit. They have never run in the cloud environment, and nowhere records whether they run on the owner's Mac. `testing-status.md` says screens were "walked … in WebKit", but that is not the same claim.
  - **`semantic.spec.ts`** (3 tests). They skip when `dist/app` was built without the model, and `build-app.mjs:212` only prints a WARNING.
  - **`propagation-p533.test.ts` "on a real server"** (4 tests) and **`propagation-p533-reference.test.ts`** (9). They need `build-p533-engine.mjs`, which needs Docker, git and the internet.
  - **`streets-valhalla.test.ts`** (3). It needs `OUTPOST_TEST_VALHALLA=1` and a running service.
  - **`repeaters-scale.test.ts`** (1). It needs `OUTPOST_SCALE=1`.
  - **The semantic tests** (13 in all), including the only test of household separation through search by meaning (`household-papers-households.test.ts:335`). They need `fetch-embedding-model.mjs`.
  - **`deploy/pi/test/scripts.sh`**. No package script refers to it.
- **Affected files:** `e2e/playwright.config.ts:290-292`; `e2e/tests/semantic.spec.ts:40,112,151`; `apps/server/test/propagation-p533.test.ts:429-436`; `propagation-p533-reference.test.ts:44-63`; `streets-valhalla.test.ts:31,67`; `repeaters-scale.test.ts:56`; `household-papers-households.test.ts:335`; `semantic-built-in.test.ts:28,332`; `search-quality.test.ts:99,284`; `simple-setup.test.ts:200,220`; `scripts/build-app.mjs:209-213`.
- **Evidence:** Skip counts from the run in Appendix B. `~/.cache/ms-playwright` and `apps/server/models` are absent here.
- **Recommended solution:**
  - Put the model and P.533 engine in the CI cache (TM-1) so their 26 tests run on every PR.
  - Run the iPhone project nightly on a macOS runner.
  - Record in docs/testing-status.md, per gated suite, when it was last run green, where, and by whom.
  - Make `build-app.mjs` fail without the model unless `--without-model` is given, so a packaged app used for e2e cannot drop the semantic specs silently.
- **Expected benefit:** Every test in the repository has a known place where it runs.
- **Effort:** S (docs, build flag). M (macOS runner).
- **Regression risk:** None.
- **Acceptance criteria:** testing-status.md has a table "gated suite, gate, last green run". `build-app.mjs` without the model fails unless told otherwise. Nightly CI runs `--project=iphone`.

### TM-6. Fresh-clone setup takes six manual, network-needing steps, and some docs omit them

- **Category:** Medium
- **Description:** A working development and test setup needs, in order:
  1. Node 26 on PATH. Nothing pins it: no `.nvmrc`, `.node-version` or `engine-strict`. The machine default here is Node 22.23.5, and `pnpm install` does not refuse it.
  2. `fetch-map-assets.mjs` (network).
  3. `fetch-embedding-model.mjs` (network; otherwise 13 tests and 3 e2e tests skip).
  4. `fetch-voacap-data.mjs --cache` (network; otherwise 167 tests skip and e2e throws).
  5. `playwright install chromium`, plus `webkit` for iPhone (network).
  6. `build-p533-engine.mjs` (Docker and network; otherwise 13 skip).

  Each lives in a different document. CLAUDE.md lists only step 2. CONTRIBUTING.md lists 2, 3 and 5. The README lists 2, 3 and the wrong form of 4. Nothing checks for them, and every one of them needed doing by hand in this session.
- **Affected files:** `package.json:9-24` (no setup script; `engines` only `>=26`); `CLAUDE.md` Build & Test; `AGENTS.md` (has none; TM-7); `CONTRIBUTING.md:7-25,40-52`; `README.md:254-266`.
- **Evidence:** `node --version` gives v22.23.5. `/opt/node26/bin/node` gives v26.13.1. There is no `.npmrc` and no `.nvmrc`.
- **Recommended solution:**
  - Add `.nvmrc` (`26`) and `.npmrc` with `engine-strict=true`.
  - Add one `pnpm setup:dev` script (`scripts/setup-dev.mjs`). It runs steps 2 to 5 idempotently, reports what is already present, and prints how to do step 6.
  - Add `pnpm doctor`, which lists the gates from TM-2 and whether each is open.
  - Point CLAUDE.md, AGENTS.md, CONTRIBUTING.md and README at that script, not at individual steps.
- **Expected benefit:** From clone to a full green run with one command after `pnpm install`. Docs that cannot drift apart on setup.
- **Effort:** S.
- **Regression risk:** Very low. `engine-strict` could refuse an old Node that previously limped along, which is intended.
- **Acceptance criteria:** On a clean clone, `pnpm install && pnpm setup:dev` leaves `pnpm doctor` all green except P.533, which is shown with its command. Installing under Node 22 fails with a clear message.

### TM-7. AGENTS.md has drifted from CLAUDE.md: other agents get no conventions

- **Category:** Medium
- **Description:** AGENTS.md (111 lines) is the beads boilerplate twice: a generated "Agent Instructions" header (lines 1-48) and then the same "Beads Issue Tracker" and "Session Completion" sections as CLAUDE.md. It has none of CLAUDE.md's "Build & Test", "Architecture Overview" or "Conventions & Patterns". An agent that reads AGENTS.md rather than CLAUDE.md (Codex, Cursor and others) is never told:
  - "never move, overwrite or delete a person's files";
  - "never make an outbound request except as the direct result of a person's action";
  - `resolveInside`;
  - British spelling;
  - how to run one test.

  CONTRIBUTING.md:93 points contributors to AGENTS.md for `bd`.
- **Affected files:** `AGENTS.md:1-111`; `CLAUDE.md:67-117`.
- **Evidence:** `diff AGENTS.md CLAUDE.md`: AGENTS.md lacks CLAUDE.md lines 67-117 and repeats the beads quick reference with different wording (`bd dolt push` in one copy, not the other).
- **Recommended solution:** Make one file the source. Either make CLAUDE.md a one-line `@AGENTS.md` import with AGENTS.md holding everything, or the reverse with a symlink. Drop the duplicated beads block.
- **Expected benefit:** Every agent works to the same safety rules.
- **Effort:** XS.
- **Regression risk:** None.
- **Acceptance criteria:** `diff` of the effective instructions is empty. The beads section appears once. The project's safety rules appear in the file every agent reads.

### TM-8. Web suite speed: `isolate: false` is not safe here; the real gain is in a few slow files

- **Category:** Medium
- **Description:** Vitest's hint says `isolate: false` would save "at least ~128.6 s" of the web suite's 458 s (28 %). It is **not safe as things stand**:
  - 49 web test files use `vi.mock` (module mocks persist across files without isolation);
  - 138 assign or stub globals (`window.x =`, `globalThis.x =`, `vi.stubGlobal`);
  - 58 source modules under `lib/` and `features/` keep module-level mutable state (`let` or `new Map` at the top level);
  - `test-setup.ts` clears `sessionStorage` after each test but **not `localStorage`**, which many features use. Today that is safe only because each file gets a fresh jsdom.

  The cheaper win is the slowest files. `fishing-page.test.tsx` takes 97.6 s on its own: four tests that play a fight tick by tick through React and `getByRole` take 62 s of it (23.0, 19.0, 11.5 and 8.9 s). With parallel workers the suite cannot finish sooner than its longest file, so this one file sets a floor on the whole run. The fight logic is already unit-tested in `fishing/engine.test.ts` and `session.test.ts`.

  Other `60_000`-timeout tests are PDF and print builders (`household-book`, `propagation/print`, `qr/encoder`, `nuclear/print`, `celestial-navigation/print`).
- **Affected files:** `apps/web/vite.config.ts:120-128`; `apps/web/src/test-setup.ts:9-16`; `apps/web/src/features/games/fishing/fishing-page.test.tsx:189-215,~520-555,~840-865` (the `90_000` tests).
- **Evidence:**
  - `full-web.log` (28 Nov): "424 workers spawned · ~916ms startup each … at least ~128.60s faster with isolate: false". Environment set-up was 24 % of the run.
  - Fishing timing: `tm-fish.json`.
  - grep counts as stated above.
- **Recommended solution:**
  1. Split `fishing-page.test.tsx` into two or three files so they run in parallel. Drive the fights with a test hook that advances the session engine in larger steps, or assert the end state after `vi.advanceTimersByTime` in one jump rather than querying the meter every tick. Keep one full tick-by-tick fight.
  2. Add `localStorage.clear()` and `vi.unstubAllGlobals()` to the `afterEach` in `test-setup.ts`. Both are correct with or without isolation.
  3. Only then try `isolate: false` in a branch, with `--sequence.shuffle` run three times, and keep it only if all three pass. Try `pool: 'vmThreads'` likewise, watching memory.
  4. Run the slowest-files report (`--reporter=json`, sort by duration) once and record the top 20 in docs.
- **Expected benefit:** About 60-90 s off the web suite from step 1 alone. More from step 3 if it proves safe.
- **Effort:** S (steps 1, 2 and 4). M (step 3, including fixing the leaks it reveals).
- **Regression risk:** Low for steps 1 and 2. Medium for step 3: hidden coupling between files could make tests pass for the wrong reason, hence the shuffle requirement.
- **Acceptance criteria:** No single web test file exceeds 30 s on the reference machine. `test-setup.ts` resets `localStorage` and stubbed globals. Any change to isolation is accompanied by three shuffled green runs.

### TM-9. 79 fixed sleeps in e2e, and intermittent taps on the map

- **Category:** Medium
- **Description:** `page.waitForTimeout` appears 79 times across the e2e specs and helpers. Examples:
  - `maps-browse.mobile.spec.ts:61` waits 450 ms after `data-map-idle="true"` because "the sheet and the camera take 200 ms to settle";
  - `directions-fit.mobile.spec.ts:116` waits 500 ms because "the fit is a short ease";
  - `games-fishing.mobile.spec.ts` has 8;
  - `study-reading.ts`, `phone-layout`, `morse` and `maps-finishing` have 4 each.

  The known intermittent tap in `directions-fit` and `maps-browse` sits beside these waits. A fixed sleep is too short on a loaded machine and wasted time on a quiet one.
- **Affected files:** `e2e/tests/maps-browse.mobile.spec.ts:59-62,159`; `e2e/tests/directions-fit.mobile.spec.ts:73,116`; `e2e/tests/games-fishing.mobile.spec.ts` (8 uses); `e2e/tests/study-reading.ts` (4); others per `grep -c waitForTimeout`.
- **Evidence:** `grep -rn waitForTimeout e2e/tests | wc -l` gives 79.
- **Recommended solution:** Have the map component expose a "camera settled" attribute once `moveend` fires after the last ease (it already exposes `data-map-idle` and `data-map-bounds`), and have the sheet expose `data-settled` after its transition. Replace each sleep with `expect(locator).toHaveAttribute(…)` or `expect.poll`. Before tapping, wait for the target to be stable (`locator.waitFor()` plus a bounding-box poll), or use `click({ trial: true })`.
- **Expected benefit:** Fewer intermittent failures and shorter runs.
- **Effort:** M (spread across specs; start with the maps specs).
- **Regression risk:** Low. The product change is two data attributes.
- **Acceptance criteria:** `waitForTimeout` count under 15, each with a comment saying why no state can be awaited. `directions-fit` and `maps-browse` pass with `--repeat-each=10`.

### TM-10. Wall-clock limits left in a few server tests

- **Category:** Medium
- **Description:** `test/work-cost.ts` and `country-lookup-speed.test.ts` show the right pattern: CPU time against a calibration loop, so machine load drops out. A few tests still assert wall-clock limits that judge the machine, not the code:
  - `downloads-plan.test.ts:56`: a rate limiter must finish in under 700 ms;
  - `imports-conversion.test.ts:69`: under 2 s;
  - `streets.test.ts:401`: under 5 s;
  - `search-reference-routing.test.ts:478,489`: against `TITLE_MS`;
  - `stop.test.ts:240`.

  These are the tests that fail on a Pi or on a busy CI runner.
- **Affected files:** as listed.
- **Evidence:** `grep -nE 'expect\((elapsed|took|ms)…\)\.toBeLessThan'`.
- **Recommended solution:** Where the property is "not pathologically slow", use `work-cost.ts`. Where it is "waits at least X" (the rate limiter), keep the lower bound and widen or drop the upper bound, or use fake timers, since `RateLimiter` takes its time from a clock.
- **Expected benefit:** No false failures under load or on slower hardware.
- **Effort:** S.
- **Regression risk:** Low (a looser upper bound may let a real slowdown through; `work-cost` covers that).
- **Acceptance criteria:** No server test compares a wall-clock duration with a fixed upper bound unless a comment explains why CPU-time calibration does not apply.

### TM-11. Test-only stand-ins live in the production config, and some are undocumented

- **Category:** Medium
- **Description:** `config.ts` accepts 14 variables commented "For tests". Their only job is to point outbound requests at a local stand-in:
  - `OUTPOST_WEATHER_STAND_IN` and `OUTPOST_SATELLITES_STAND_IN`;
  - `OUTPOST_FLOOD_ZONES_URL`, `OUTPOST_FSA_URL`, `OUTPOST_GEOFABRIK_URL`, `OUTPOST_GEONAMES_URL`, `OUTPOST_OURAIRPORTS_URL` and `OUTPOST_OS_DOWNLOADS_URL`;
  - the eight `OUTPOST_IMAGERY_*`;
  - `OUTPOST_NETWORK_STAND_IN`.

  A production server honours them too. 25 `OUTPOST_*` names read in `apps/server/src`, `scripts`, `deploy` or `docker` appear in no file under `docs/` and not in the README. Most are these stand-ins, plus `OUTPOST_HOTSPOT_PASSWORD`, `OUTPOST_UPDATE_HEALTH_WAIT`, `OUTPOST_UPDATE_WORK`, `OUTPOST_VALHALLA_IMAGE`, `OUTPOST_RELEASE_KEY_FILE` and `OUTPOST_BUILD_VERSION`. As a maintainability matter, a reader cannot tell the supported configuration from the test seams. The security implications belong to auditor 5.
- **Affected files:** `apps/server/src/config.ts:76-109` (the "For tests" block), `:330-370`.
- **Evidence:** The list was gathered in a throwaway file, `tm-all-envs.txt` (79 names, not in the repository), checked against `docs/` and README.
- **Recommended solution:** Group the stand-ins under one prefix (`OUTPOST_TEST_*`), or a single `OUTPOST_TEST_STAND_INS=<json file>`, accepted only when `NODE_ENV !== "production"` or when an explicit `OUTPOST_ALLOW_TEST_STAND_INS=1` is set (the e2e config sets it). Add a generated table of every supported variable to docs/deployment.md, produced from the zod schema by a small script and checked by a server test, as `table-coverage.test.ts` does for tables.
- **Expected benefit:** One authoritative, tested list of configuration, with test seams clearly marked.
- **Effort:** S-M (renames touch the e2e config and the test helpers).
- **Regression risk:** Low-Medium (renamed variables; e2e must be updated in the same change).
- **Acceptance criteria:** A test fails if a variable in `envSchema` is absent from the docs table. Stand-ins are ignored by a production start unless explicitly allowed.

### TM-12. CHANGELOG: one 1,340-line "Unreleased" section

- **Category:** Low
- **Description:** CHANGELOG.md has a single `[Unreleased]` section running from line 8 to about line 1345: Added (about 840 lines), a dated Pi sub-section inside Added, Changed, Fixed, Security, and a stray `### Who is told what is asking` heading (line 1337) that is not a Keep-a-Changelog category. No version has been cut, although `package.json` says 0.1.0. Discipline is otherwise reasonable: 175 of the 608 commits since 1 Nov touch CHANGELOG.md, and most of the rest are beads or merge commits.
- **Affected files:** `CHANGELOG.md:8-1345`.
- **Recommended solution:** Before the first release, condense Unreleased into a `0.1.0` entry of the user-visible changes, about 100 lines. Move engineering detail to docs, or leave it to git history. Fold line 1337 into Security.
- **Expected benefit:** A changelog someone updating can read.
- **Effort:** S.
- **Regression risk:** None.
- **Acceptance criteria:** The `0.1.0` section fits on two screens. Only Keep-a-Changelog headings are used.

### TM-13. Orphaned checks: link checker and Pi script tests are wired to nothing

- **Category:** Low
- **Description:** `scripts/check-readme-links.mjs` is referenced by no package script, document or other script. `deploy/pi/test/scripts.sh` and `run.sh` are referenced only in prose (testing-status.md). Both are useful checks that only their author knows to run.
- **Affected files:** `scripts/check-readme-links.mjs`; `deploy/pi/test/run.sh`, `scripts.sh`; `package.json:9-24`.
- **Recommended solution:** Add `pnpm check:links` and `pnpm check:pi`, list them in CONTRIBUTING's Checks, and run both in CI stage 1 (TM-1).
- **Effort:** XS.
- **Regression risk:** None.
- **Acceptance criteria:** Both are reachable from `pnpm run`, and CI runs them.

### TM-14. Test files named after review rounds, not modules

- **Category:** Low
- **Description:** Twelve server test files are named `review2-*.test.ts` (audio tags, board, download size, fetch, fetch-geofabrik, file names, learning, lifecycle, mcp, mcp-tools, mesh, portable-mcp). E2E has `household-review` and `reading-review` (and their `.iphone` twins). A reader looking for a module's tests (`ls test | grep ^mesh`) misses `review2-mesh.test.ts`. The name records when a test was written, not what it covers.
- **Affected files:** `apps/server/test/review2-*.test.ts` (12 files).
- **Recommended solution:** Rename each to its module, for example `mesh-review-fixes.test.ts`, or merge it into the module's existing file. Do it as a pure `git mv` commit.
- **Effort:** XS.
- **Regression risk:** None.
- **Acceptance criteria:** No test file name starts with `review`. Every server test file starts with a module or core name.

### TM-15. A handful of tests assert CSS class strings

- **Category:** Low
- **Description:** 113 `toHaveClass`/`.className` assertions in 43 of 456 web test files, about 10 % of files. The heaviest are `maps/map-furniture.test.tsx` (10), `components/ui/field-size.test.tsx` (7), `notes/page-tree.test.tsx` (6) and `maps/centre-mark.test.tsx` (6). Most of these are legitimate: jsdom has no layout, so `max-md:hidden` and `fixed` are the only way a unit test can check a responsive rule, and e2e measures the real layout. Some test styling for its own sake (`field-size.test.tsx:53` expects `"font-mono", "text-body"`) and will break on any token rename. There are no snapshot tests, which is good.
- **Affected files:** as listed.
- **Recommended solution:** Leave the responsive-visibility assertions alone. Where a class stands for state (`opacity-0` for hidden, `frame.test.tsx:162`), assert the accessible state instead (`not.toBeVisible()`, `aria-hidden`). Drop pure typography assertions or move them to a design-token test.
- **Effort:** S.
- **Regression risk:** None.
- **Acceptance criteria:** No web test asserts a typography or colour utility class. State is asserted through roles and ARIA.

### TM-16. Small safety nets missing from the test configs

- **Category:** Low
- **Description:**
  - `apps/web/package.json:11` runs `vitest run --passWithNoTests`. With 456 files, a broken `include` glob would pass with zero tests. `packages/shared/package.json:17` does the same, which is reasonable there because the package has no tests of its own (they live in the server and web suites).
  - `playwright.config.ts` has no `forbidOnly: !!process.env.CI`. Biome's recommended `noFocusedTests` probably covers this at lint time, but lint is not enforced anywhere (TM-1).
- **Affected files:** `apps/web/package.json:11`; `e2e/playwright.config.ts:275`.
- **Recommended solution:** Drop `--passWithNoTests` from the web script. Add `forbidOnly: !!process.env.CI`.
- **Effort:** XS.
- **Regression risk:** None.
- **Acceptance criteria:** An emptied web include glob fails the run. A committed `test.only` fails CI.

### TM-17. Thin web unit tests for a few screens (covered by e2e instead)

- **Category:** Low
- **Description:** Every web feature has at least one test file except `setup/` (517 lines: `model-setup`, `answers-offer`, `recommended-models`), which is exercised through the chat and settings tests. `settings/backup-section.tsx` (310 lines) and `restore-test.tsx` (84) have no unit test of their own. Restore staging and protected restore are covered end to end by `e2e/tests/backup.spec.ts:14,91`, and "test a restore" by `automatic-backups.test.tsx`. Given the strength of the server side and the e2e coverage, this is low priority.
- **Affected files:** `apps/web/src/features/setup/*`; `apps/web/src/features/settings/backup-section.tsx`.
- **Recommended solution:** Add a component test for `backup-section.tsx`'s error and empty states (TM-4 makes e2e slow to rely on for those). Nothing else is needed.
- **Effort:** S.
- **Regression risk:** None.
- **Acceptance criteria:** `backup-section.tsx` has loading, empty, error and confirm-before-restore tests.

### TM-18. Server `isolate: false` would save 2 %: leave it

- **Category:** Low (a recommendation **not** to change)
- **Description:** Vitest's hint for the server suite says "at least ~17.40 s faster with isolate: false", out of 715 s (2.4 %). The server tests each start a real app in a forked process with `execArgv` V8 flags, set up a temporary-directory guard per process, and touch about 31 modules that keep module-level state. Turning isolation off would buy 17 s at real risk of tests interfering with each other. Import (25 % of the run) and the tests themselves (70 %) dominate. Sharding in CI (TM-1) is the lever for the server suite, not isolation.
- **Affected files:** `apps/server/vitest.config.ts:4-21`.
- **Evidence:** `full-server.log`: "261 workers spawned · ~202ms startup each … at least ~17.40s faster".
- **Recommended solution:** Keep `pool: "forks"` with isolation. Shard in CI.
- **Effort:** none.
- **Acceptance criteria:** n/a.

---

## Appendix A. Module-to-tests map

Counts are test files, found by name prefix, by `/api/<prefix>` use and by import of `src/modules/<name>/`. A test file may count for several modules. LOC is the module's TypeScript source.

### Server (`apps/server/src/modules/*`, 286 files in `apps/server/test`)

| Module | LOC | by name | by API route | by import | Notes |
|---|---:|---:|---:|---:|---|
| access (PIN) | 420 | 1 | (shared prefixes) | 1 | `access.test.ts` (11, incl. "PIN on every route"), `backup-pin.test.ts` (5). Strong. |
| answers | 1861 | 3 | 3 | 4 | |
| audiobooks | 872 | 1 | 1 | 1 | |
| backup | 3070 | 6 | 21 | 5 | restore, interrupted restore (8), test-a-restore, protection (16), automatic (29), PIN. Strong. |
| board | 1315 | 1 | 5 | 0 | plus `review2-board` |
| books | 355 | 0 | 15 | 0 | via collections tests |
| calibre | 898 | 1 | 26 | 1 | |
| catalog | 2161 | 6 | 8 | 6 | |
| chat | 2152 | 3 | 7 | 3 | no household case (TM-3) |
| collections | 901 | 1 | 15 | 1 | |
| contacts | 2676 | 3 | 8 | 2 | DAV and vCard |
| database | 1088 | 2 | 1 | 8 | plus `table-coverage` |
| device | 1195 | 1 | 5 | 1 | |
| documents | 7639 | 9 | 29 | 11 | |
| downloads | 1868 | 4 | 11 | 9 | 37 tests in `downloads.test.ts` |
| emergency-plans | 732 | 2 | 11 | 0 | |
| encryption | 453 | 1 | 1 | 1 | 21 tests, plus notes-encrypted and medical-encrypted |
| export-all | 1090 | 1 | 4 | 1 | plus `households-export` |
| games | 468 | 1 | 5 | 0 | engines in shared, tested here |
| garden | 224 | 1 | 4 | 0 | |
| heard | 2655 | 6 | 3 | 5 | |
| highlights | 271 | 1 | 26 | 0 | |
| household-papers | 1540 | 2 | 8 | 0 | separation in search: strong |
| households | 944 | 5 | 10 | 0 | plus `household-writes` (stale-tab writes) |
| https | 2662 | 3 | 4 | 3 | |
| imports | 2780 | 5 | 3 | 4 | |
| kiwix | 3774 | 2 | 13 | 4 | plus `nautilus` |
| layers | 8284 | 8 | 14 | 13 | |
| learning | 478 | 1 | 2 | 2 | |
| links | 228 | 1 | 1 | 0 | |
| manage (bulk remove) | 2526 | 1 | 24 | 0 | 32 tests |
| maps | 18640 | 22 | 41 | 25 | |
| merge (drive) | 3990 | 1 | 6 | 2 | 27 tests incl. hostile drive, unplugged mid-merge, undo. Strong for its size. |
| mesh | 4456 | 4 | 6 | 6 | |
| morse | 246 | 6 | 1 | 0 | |
| network | 1672 | 3 | 1 | 4 | |
| notes | 4007 | 6 | 31 | 6 | versions, encrypted |
| nuclear | 249 | 3 | 2 | 0 | |
| ocr | 1148 | 0 | n/a | 2 | via `documents-ocr` |
| portable | 2617 | 2 | 4 | 9 | 20 + 34 tests, plus `review2-portable-mcp` |
| power | 483 | 2 | 5 | 0 | |
| propagation | 7573 | 16 | 14 | 15 | **167 tests gated on the VOACAP cache (TM-2)**, 13 on P.533 |
| readiness | 1072 | 1 | 5 | 0 | |
| repeaters | 4246 | 2 | 5 | 2 | scale test env-gated |
| retrieval | 1031 | 1 | 3 | 3 | |
| roads | 4608 | 5 | 6 | 5 | |
| satellites | 1229 | 2 | 2 | 1 | |
| search | 5010 | 11 | 54 | 11 | |
| semantic | 2099 | 4 | 11 | 11 | built-in model tests gated (TM-5) |
| settings | 276 | 0 | n/a | 2 | via `/api/settings` everywhere |
| storage | 3262 | 7 | 15 | 3 | |
| streets | 3020 | 5 | 3 | 2 | real Valhalla env-gated |
| supplies | 1301 | 5 | 13 | 2 | |
| system | 191 | 0 | 65 | 0 | |
| tides | 174 | 1 | 1 | 1 | |
| tools (model tools/MCP) | 2532 | 3 | 3 | 6 | **no `medical_sheets`, no households (TM-3)** |
| update | 861 | 1 | 1 | 1 | 15 tests |
| weather | 3096 | 7 | 5 | 4 | |
| webpages | 2329 | 2 | 1 | 2 | |

Core: `core-*.test.ts` (compress, database, faults, jobs, memory, multipart, sqlite-worker), `stop`, `synced-write`, `changed-elsewhere`, `security` (9), `local` (24), `migrations` (5, including first-migration-to-latest with rows kept), `table-coverage` (every table against erase, backup, restore, drive and Storage groups).

### Web (`apps/web/src/features/*`, 456 test files in all, 46 outside `features/`)

Test count in brackets (`it`/`test` calls).

| Feature | src LOC | test files (tests) |
|---|---:|---|
| access | 483 | 2 (6) |
| audiobooks | 1355 | 1 (19) |
| board | 1660 | 3 (27) |
| celestial-navigation | 1564 | 2 (11) |
| chat | 3054 | 8 (65) |
| compass | 1155 | 2 (21) |
| contacts | 3525 | 4 (30) |
| device | 346 | 1 (7) |
| diagrams | 544 | 1 (5) |
| downloads | 5214 | 14 (136) |
| emergency-plans | 4804 | 2 (51) |
| encryption | 5854 | 9 (137; live gpg exchange gated on gpg) |
| explore | 2021 | 4 (57) |
| frequencies | 1077 | 3 (37) |
| games | 21692 | 30 (423; fishing page 97 s, TM-8) |
| garden | 549 | 1 (11) |
| heard | 3050 | 2 (9) |
| help | 1475 | 7 (41) |
| home | 606 | 2 (8) |
| household-book | 6725 | 4 (70; one test gated on OUTPOST_PRINT_SAMPLES) |
| household-papers | 4713 | 4 (38) |
| households | 2720 | 4 (39) |
| how-meaning-works | 1032 | 1 (7) |
| how-search-tuned | 2172 | 1 (10) |
| imports | 1838 | 4 (32) |
| kept | 4595 | 8 (71) |
| layers | 2654 | 3 (31) |
| learning | 1110 | 2 (17) |
| library | 10843 | 21 (215) |
| manage | 2899 | 2 (36) |
| maps | 46387 | 97 (981) |
| merge | 1573 | 2 (20) |
| mesh | 2072 | 3 (22) |
| morse | 5968 | 17 (108) |
| network | 636 | 1 (12) |
| night-sky | 648 | 1 (7) |
| notes | 9238 | 15 (203) |
| nuclear | 5183 | 11 (92) |
| power | 6860 | 6 (91) |
| prepare | 335 | 1 (4) |
| print-kit | 2984 | 2 (29) |
| propagation | 12333 | 16 (188) |
| qr | 2126 | 7 (43) |
| radio | 588 | 2 (12) |
| reader | 2251 | 3 (41) |
| readiness | 1879 | 1 (13) |
| repeaters | 6652 | 6 (58) |
| satellites | 4951 | 11 (68) |
| search | 1902 | 2 (63) |
| settings | 5850 | 13 (149; `backup-section.tsx` has none of its own, TM-17) |
| setup | 517 | 0 (exercised via chat and settings) |
| solar-clock | 4863 | 9 (79) |
| storage | 4083 | 5 (35) |
| supplies | 4031 | 6 (67) |
| tides | 503 | 1 (9) |
| tools | 8252 | 14 (117) |
| understand | 6097 | 3 (42) |
| weather | 3770 | 2 (52) |
| webpages | 626 | 1 (14) |

E2E: 205 spec files (about 524 tests): desktop, phone (Pixel 7), not-secure desktop and phone, and 21 iPhone/WebKit specs. axe-core runs on every screen reached from the navigation.

## Appendix B. Every skipped test, and why

Server, with the VOACAP cache absent (the state behind the long-quoted "198 skipped"):

| File | Tests | Skipped | Gate |
|---|---:|---:|---|
| propagation.test.ts | 29 | 28 | VOACAP cache |
| propagation-wire-api.test.ts | 31 | 29 | VOACAP cache |
| propagation-wire.test.ts | 25 | 25 | VOACAP cache (whole file) |
| propagation-engine.test.ts | 24 | 20 | VOACAP cache |
| propagation-coverage.test.ts | 22 | 18 | VOACAP cache |
| propagation-sloping.test.ts | 15 | 15 | VOACAP cache (whole file) |
| propagation-sloping-api.test.ts | 14 | 14 | VOACAP cache (whole file) |
| propagation-plans.test.ts | 15 | 8 | VOACAP cache |
| propagation-observations.test.ts | 23 | 5 | VOACAP cache |
| propagation-kept.test.ts | 3 | 3 | VOACAP cache (whole file) |
| propagation-engine-data.test.ts | 17 | 2 | VOACAP cache |
| **subtotal** | | **167** | |
| semantic-built-in.test.ts | 18 | 9 | embedding model (`fetch-embedding-model.mjs`) |
| search-quality.test.ts | 8 | 2 | embedding model |
| household-papers-households.test.ts | 11 | 1 | embedding model (household separation by meaning) |
| simple-setup.test.ts | 25 | 1 | embedding model |
| propagation-p533-reference.test.ts | 10 | 9 | P.533 engine, ITU maps and reference cases (Docker + internet) |
| propagation-p533.test.ts | 20 | 4 | P.533 engine |
| streets-valhalla.test.ts | 3 | 3 | `OUTPOST_TEST_VALHALLA=1` and a running service (whole file) |
| repeaters-scale.test.ts | 1 | 1 | `OUTPOST_SCALE=1` (whole file) |
| https.test.ts | 36 | 1 | macOS trust evaluation (`MACOS`) |
| local.test.ts | 24 | 0 here | skips only with no non-loopback address |
| **subtotal** | | **31** | |
| **total** | | **198** | |

Other conditional skips: `https*.test.ts` for openssl and curl (present here, so they run); `streets-sidecar` for bash (present).

Web: `encryption/engine.test.ts:498` (live gpg, `describe.skipIf(!home)`); `household-book.test.tsx:579` (`runIf(OUTPOST_PRINT_SAMPLES)`, a sample generator, rightly opt-in). No `.only`, `.todo` or `.fixme` anywhere in web or e2e.

E2E: `merge.spec.ts:22` and `portable.spec.ts:8` skip without the packaged app (always present under the default config); `semantic.spec.ts:40,112,151` skip without the model in `dist/app`; `shell.spec.ts:170` skips on a platform without share support; `tasks.spec.ts:80` skips when the previous test failed (TM-4); and the 21 iPhone specs, which need WebKit.

## Looked at and found sound (leave alone)

- **Server test harness.** `createTestApp()` gives a real server on a temp dir. The global-temp guard fails a run that leaves files behind. The no-Ollama guards in both suites and in e2e (`tools/no-ollama.mjs`) fail any attempt to reach a real model. `work-cost.ts` (CPU time against calibration) is an excellent answer to timing tests and should be the model for TM-10.
- **Critical-path server coverage:**
  - restore, including power cuts at every step and twice in a row (`backup-restore-interrupted.test.ts`);
  - `table-coverage.test.ts`, which forces a decision about erase, restore, drive and Storage for every new table;
  - the PIN on every route, and backups never holding the PIN even in free pages;
  - drive merge, including a hostile drive, unplugging mid-merge and no overwrite after a preview;
  - stale-tab household writes (`household-writes.test.ts`);
  - search separation by household, including "no hint" of another household's words;
  - migrations from the first migration to the latest with rows kept.
- **The e2e offline guard** (`fixtures.ts` `sealed`, auto-applied). Every test fails if the app reaches outside. It enforces a core product rule mechanically.
- **The e2e stand-ins.** Weather, imagery, kiwix, Valhalla, model server and network are all local, and ports are configurable, so suites can run side by side (the basis for TM-4's sharding).
- **Accessibility.** axe-core runs on every navigable screen with a documented waiver file.
- **Documentation accuracy.** Every repository file path cited in backticks across `docs/`, CLAUDE.md, AGENTS.md, README.md and CONTRIBUTING.md was checked (274 paths). All exist except seven runtime or external paths (`current/tileset.json`, `products/noaa-*.json` and similar), which are correct as references. Every `pnpm` command and `scripts/*` file cited exists. `docs/development/server-modules.md` matches the code (registration, jobs and queues, `resolveInside`, the test recipe). `docs/testing-status.md` is candid about what is untried. CONTRIBUTING.md is honest that there is no build service.
- **`config.ts`.** One zod schema with an inline comment on every variable; nothing read ad hoc from `process.env` across modules (12 direct reads in all).
- **No snapshot tests, and no committed `.only`.** Biome's recommended rules include `noFocusedTests`.

## Not covered

- **Line or branch coverage.** No coverage tool was run (none is installed; `coverage/` is git-ignored). Appendix A is a mapping, not a measurement.
- **Full suites.** Not run, per the brief. E2E was not run at all: no browsers are installed here, so no flake rates were measured; the known flakes are taken from the brief and from code reading.
- **The iPhone/WebKit project.** Its tests could not be run, so they were not assessed for brittleness.
- **Code under test.** Correctness of the code under test, security of the test-seam variables (auditor 5), dependency pinning such as `"latest"` in devDependencies (auditor 4), and performance outside the test suites (auditor 3).
- **`test/eval/` and `scripts/search-eval`.** The model and search evaluation harnesses are manual by design and were not assessed.
- **`deploy/pi/test/*.sh`.** Not run.
