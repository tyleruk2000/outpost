# Contributing to Outpost

Outpost is MIT-licensed; by contributing you agree your contribution is licensed under
the same terms ([LICENSE](LICENSE)). See the [code of conduct](CODE_OF_CONDUCT.md).

## Setting up

You need **Node.js 26 or newer** and **pnpm 9**. Node 26 does not include Corepack;
install pnpm with `npm install --global pnpm@9`. `.nvmrc` names the Node version for nvm and
fnm, and pnpm refuses to install or run a script under an older one (`.npmrc`), saying which
it found and which it wants.

```bash
git clone https://github.com/<your-username>/outpost.git   # your fork
cd outpost
pnpm install
pnpm setup:dev     # once, with the internet: what the repository does not hold
pnpm dev
```

`pnpm dev` runs the API server on <http://localhost:8080> (TypeScript run directly,
restarting on change, reading `.env` if present) and the web app on
<http://localhost:5173>, which proxies `/api` and `/kiwix`. Data goes to
`apps/server/data`, which git ignores.

`pnpm setup:dev` fetches four things that are not in the repository, and is the only
command here that uses the internet without being asked for by name: VOACAP's coefficients
for the tests (559 kB; without them 167 tests of the HF engine are skipped and the browser
tests will not start), the search-by-meaning model (24 MB; without it 13 tests are skipped),
the map's fonts and icons, and Playwright's Chromium for the browser tests. It leaves alone
what is already there, so running it again fetches nothing; `--check` says what it would
fetch and fetches nothing; `--webkit` adds WebKit for the iPhone specs.

`pnpm run doctor` says what this computer has and lacks, with the command for each thing
missing. It only reports, and never uses the network. (`pnpm doctor` without `run` is a
command of pnpm's own.) The one thing neither fetches is the P.533 engine, which is built
in Docker (`node scripts/build-p533-engine.mjs`); 13 tests are skipped without it.

Reference collections need `kiwix-serve`, with `OUTPOST_KIWIX_BIN` set to its path.

## Where things are

`apps/server/` (Fastify, SQLite), `apps/web/` (React, Vite, Tailwind), `packages/shared/`
(API types used by both), `catalog/` (manifests), `scripts/`, `e2e/` (Playwright),
`docs/`. Before changing code read [architecture.md](docs/architecture.md),
[server-modules.md](docs/development/server-modules.md) (adding a module or route),
[web-screens.md](docs/development/web-screens.md) (adding a screen), and
[PRODUCT.md](PRODUCT.md) and [DESIGN.md](DESIGN.md), whose rules are not optional.

## Checks

**What runs by itself.** On every pull request and every push to `main`, GitHub Actions
(`.github/workflows/ci.yml`) runs lint, typecheck, catalogue validation, `pnpm check:links`,
the two Raspberry Pi script checks, `pnpm audit --prod --audit-level=high`, and the server
and web unit suites in four shards each, in strict mode (below). Dependabot's pull requests
get the same checks.

**What runs every night.** `.github/workflows/nightly.yml` (also started by hand, from the
Actions tab) builds the packaged app and runs the browser tests against it: the Chromium
projects in four shards on Linux and the iPhone project (WebKit) on a Mac, with one report
kept as the artifact `browser-tests-report`. It builds the Docker image for `linux/amd64`
and `linux/arm64` and starts each once, pushing nothing, and runs the Raspberry Pi scripts'
tests. It needs no secret. Its set-up steps fetch what `pnpm setup:dev` fetches and keep it
in the cache; the file's first lines say what and from where.

**What does not run before a merge.** The packaged app and the browser tests
(`build-app.mjs`, `pnpm e2e`), the Docker image builds and the WebKit (iPhone) specs are
checked only by that nightly run, after the change is on `main`. Run them yourself before
a change that could touch them, and run the rest before you push rather than waiting to be
told. From the repository root, in this order (`pnpm e2e` tests the app
`build-app.mjs` has just written; it stops if the search-by-meaning model has not been
fetched, unless told `--without-model`, so that the browser tests of search by meaning are
never skipped unnoticed). Which gated suites run where, and when each last ran green, is in
[testing-status.md](docs/testing-status.md#tests-that-run-only-where-something-is-set-up):

```bash
pnpm lint                              # Biome; `pnpm format` fixes
pnpm typecheck
pnpm --filter @outpost/server test     # a real server on temporary folders, no network
pnpm --filter @outpost/web test
pnpm catalog:validate
pnpm check:links                       # every relative link in the README and docs leads somewhere
pnpm check:pi                          # the Raspberry Pi scripts, in scratch copies (bash; uses Docker if running)
pnpm check:pi:helpers                  # the Pi's root helpers, as root in a Debian container (needs Docker)
node scripts/build-app.mjs
pnpm e2e                               # the packaged app, internet blocked
pnpm audit --prod --audit-level=high   # known advisories in the packages that ship (asks the registry)
```

One server test file: `cd apps/server && pnpm exec vitest run test/search.test.ts`. The
browser tests use ports 8471 and 8473 to 8478; `OUTPOST_E2E_SOURCE=1` runs them against the
source after `pnpm build`. To run two suites at once, give the second ports of its own
(`OUTPOST_E2E_PORT=8910 OUTPOST_E2E_FILES_PORT=8912`): it then writes its traces and
screenshots to `e2e/test-results-8910` rather than `e2e/test-results`, which each run
empties when it starts. `OUTPOST_E2E_OUTPUT` names another folder. If you could not run a check, say so in the pull request.

**The browser tests in parts.** `pnpm e2e` is every test, one after another against one
server: more than an hour. Two shorter ways to run them:

```bash
pnpm e2e:smoke                         # the tests marked @smoke: the main screens, about six minutes
pnpm e2e:shards                        # the whole suite as four runs of about 20 minutes, each on servers and a data folder of its own
pnpm e2e:shards --only=2               # one of the four
pnpm e2e:shards --at-once              # the four at the same time, on a machine with the cores for it
pnpm e2e --shard=2/4                   # the same cut, on the usual ports
```

`pnpm e2e:shards` (`e2e/tools/shards.mjs`) gives each shard ports of its own, twenty apart
from 8491 (`OUTPOST_E2E_SHARD_PORT` names another start), so it can run beside a plain
`pnpm e2e`; it ends with each shard's counts and their sum. Run the smoke tests before a
change that touches a screen, and the shards before one that touches many. A spec file
must pass alone on an empty server: make what it needs, and take away what the next file
would trip over. A new one should also pass twice on the same server
(`pnpm exec playwright test tests/<file> --repeat-each=2` in `e2e/`), by giving what it makes
a name of its own, as `merge.spec.ts` and `portable.spec.ts` do; many older ones do not yet.
A test marked `@smoke` (`test("…", { tag: "@smoke" }, …)`) must also pass without the
untagged tests of its file.

**Skipped tests and strict mode.** A server test that needs something a machine may not
have goes through a gate (`apps/server/test/gates.ts`): `voacap`, `model`, `openssl`,
`curl`, `bash`, `p533`, `valhalla`, `scale`. A run ends with one line naming each closed
gate and how many tests it skipped, so a skip count is never a bare number. On a machine
with both sets of data above, the only skips left are `p533` (13: the ITU's engine and
maps, built by `node scripts/build-p533-engine.mjs` with Docker), `valhalla` (3: a running
streets service) and `scale` (1: `OUTPOST_SCALE=1`): 17 on a Mac. Linux skips a few more that
no gate covers (macOS's own trust check, a disk that ignores letter case); the line lists
them by file under "no gate".

`OUTPOST_TEST_STRICT=1` makes the gates a script or a package manager can open (`voacap`,
`model`, `openssl`, `curl`, `bash`, and `gpg` in the web suite) **fail** when closed,
saying what is missing. `OUTPOST_TEST_REQUIRE=p533,valhalla` requires the gates it names as
well. Run the suites strictly before a release, and before reporting that they pass:

```bash
OUTPOST_TEST_STRICT=1 pnpm --filter @outpost/server test
OUTPOST_TEST_STRICT=1 pnpm --filter @outpost/web test
```

A new test that can only run on some machines takes a gate, not a bare `skipIf`.

Tests must not reach the internet: use a local `http.createServer` fixture,
`createTestApp()` from `apps/server/test/helpers.ts`, and `tempDir()` from
`apps/server/test/temp.ts`. Add a test with any change in behaviour.

## Conventions

- Server code is TypeScript run by Node: `.ts` import extensions, erasable syntax only
  (no `enum`, no parameter properties). Validate input with zod at the route, throw
  `AppError` for anything a person should see, make long work a job, and pass request
  paths through `resolveInside`.
- Never move, overwrite or delete a person's files as a side effect. Never add an
  outbound request that is not the direct result of a person's action, a CDN, a remote
  font or analytics.
- Schema changes: edit `apps/server/src/db/schema.ts`, then
  `pnpm --filter @outpost/server db:generate --name what_changed`. Never edit a shipped
  migration.
- Words are for people: say what happened and what to do next, in British spelling and
  sentence case, with no marketing. Do not claim more than is true.
- New dependencies must be MIT, ISC, BSD or Apache-2.0
  ([dependency licences](docs/architecture.md#dependency-licences)).

## Pull requests

One subject each, with a short imperative commit subject ("Add offline place search").
Say what changes, why, how you tested it and on which system; screenshots in light, dark
and phone width help. Update `docs/` and [CHANGELOG.md](CHANGELOG.md) when behaviour
changes. Catalogue entries follow [catalog/README.md](catalog/README.md).

### The changelog

[CHANGELOG.md](CHANGELOG.md) is release notes for someone deciding whether to install or
update Outpost, not a record of commits.

- Add to **Unreleased**, under Added, Changed, Removed, Fixed or Security, beside the
  entries for the same part of Outpost (Library, Maps, Radio and so on). Where an entry
  for the feature is already there and unreleased, change that entry rather than add a
  second: a fault mended in something not yet released is part of its entry, not a line
  under Fixed.
- Write what a person can now do, in a few lines and plain words. Leave out tests,
  refactoring, tooling and how it was built; those belong in the commit message and
  `docs/`.
- Keep what is true and unwelcome: what is not yet tried, what was tried on one device
  only, and each limit. Quote a measurement exactly or leave it out.
- [CHANGELOG-in-full.md](CHANGELOG-in-full.md) is the long record written before 0.1.0.
  It is kept as it was, and new work goes in `CHANGELOG.md` only. The one thing that may
  be appended to it is a long entry written before 20 December 2026 and merged after.

## Issues

Use GitHub issues. For a bug give the version, how you run Outpost, your operating
system, what you did, expected and got, and the relevant log lines; check
[troubleshooting.md](docs/troubleshooting.md) first. Maintainers track work with `bd`
([AGENTS.md](AGENTS.md)); contributors do not need it. Report security problems
privately, as [SECURITY.md](SECURITY.md) describes.
