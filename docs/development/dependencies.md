# Dependencies

Which version rule each package follows, and why the exceptions are exceptions. A
`package.json` cannot hold a comment, so the reasons are kept here. When you add, pin or
override a package, add its line.

## The rule

- **A caret range (`^1.2.3`) is the default.** `pnpm-lock.yaml` decides what is installed;
  the range says what an update may move to. Dependabot raises the weekly updates.
- **Never `latest`.** The lockfile holds such a package still only until the next time it
  is resolved again (a lockfile conflict, `pnpm update`), and then it moves across major
  versions without anyone having asked. Dependabot cannot work with it either. Write the
  caret range of the version you installed.
- **An exact version is an exception and needs a line in the table below.**
- **A package used by two workspaces has the same specifier in both**, so that an update
  to one cannot install a second copy. Today these are `zod` (server and web, `^4.6.7`),
  `pdfjs-dist` (web and e2e, `^6.5.438`; a second copy is 38 MB), `typescript`, `vitest`
  and `@types/node`.
- **A package that a dependency also brings in is given a range that includes the
  dependency's version.** `d3-scale` (`^4.0.2`) and `d3-shape` (`^3.2.0`) are used by the
  print kit's charts and are also inside Mermaid's `d3`; with a range, one copy of each
  serves both. (`d3-shape` 1.x is also installed, for Mermaid's Sankey diagrams; that
  comes from `d3-sankey` and cannot be helped here.)
- **`pnpm.overrides` in the root `package.json` is for a named reason only**, listed
  below.

After changing a specifier, run `pnpm install` and read the lockfile's difference: it
should show the package you meant and nothing else.

## Exact versions, and why

| Package | Where | Version | Why it is exact |
|---|---|---|---|
| `onnxruntime-web` | server | 1.31.1 | Its licence texts are kept in the repository for this version, and `scripts/fetch-embedding-model.mjs` stops if the two disagree. Update both together. |
| `mammoth` | server | 1.13.0 | `modules/documents/extract-docx.ts` hands it an object shaped like its own zip opener, which is not in its published types. Any update is a check by hand against the DOCX tests. |
| `@jsquash/webp` | server | 1.5.0 | `scripts/build-app.mjs` copies its WebAssembly files and licence out of the package by name. |
| `@huggingface/tokenizers` | server | 0.2.0 | Before 1.0, so a minor version may change how text is cut into tokens for search by meaning. |
| `tsdav` | server, tests only | 2.5.0 | The CardDAV client the address-book tests speak to. See the `sax` override, removed, below. |
| `openpgp` | web | 6.3.2 | LGPL. It ships unchanged as a separate file in `web/vendor/openpgp/` with a notice naming its version and where its source is, so the version is chosen on purpose. |
| `pdfmake`, `@types/pdfmake` | web | 0.3.15, 0.3.3 | The print kit loads the package's prebuilt `pdfmake.min.js`, and its drawing code works around how that build draws SVG text (`features/print-kit/rtl.ts`). Before 1.0. The types are held with it. |

These six are exact with **no reason recorded** in the code or in the commit that added
them. They were left as found by the audit of 6 December 2026 (finding DP-6), because
loosening them changes nothing that is installed today. Loosen one to a caret range when
it is next updated and its tests pass, or write its reason here:

| Package | Where | Version | Used by |
|---|---|---|---|
| `bidi-js` | web | 1.1.0 | Print kit, right-to-left text (`print-kit/rtl.ts`, `order.ts`) |
| `fontkit` | web | 3.0.0 | Print kit, shaping Arabic and Hebrew in drawings (`print-kit/rtl.ts`, through the package's `core`, `formats` and `shapers` entry points) |
| `linebreak` | web | 2.0.0 | Print kit, breaking lines (`print-kit/lines.ts`) |
| `maplibre-contour` | web | 0.1.1 | Contour lines on the map (`maps/map/contour.worker.ts`). Before 1.0. |
| `satellite.js` | web | 6.0.2 | Satellite passes (`satellites/engine.ts`) |
| `jsqr` | web, tests only | 1.4.0 | Reading back the QR codes the tests make |

## Declared but not shipped

| Package | Where | Why it is declared, and what ships instead |
|---|---|---|
| `@tiptap/extension-collaboration`, `@tiptap/y-tiptap`, `yjs` | web | `@tiptap/extension-drag-handle` (the grip beside a block in Notes) names them as peers, for keeping a dragged block's place while other people edit the same page. Outpost has no shared editing and never registers the sync plugin, so that code never ran, and it brought Yjs, y-protocols and lib0 into the notes editor. `apps/web/vite.config.ts` points the two `@tiptap` names at `features/notes/editor/no-collaboration.ts`, which gives the handle the four names it imports with the answers they give when nothing is synchronised (audit finding DP-4, 21 December 2026: the notes editor file went from 891 kB to 777 kB, 275 kB to 240 kB gzip). The tests read the handle through the same aliases. On an update of the handle, `no-collaboration.test.ts` says whether it now imports a name the stand-in lacks. Shared editing, if ever added, needs the real packages: remove the two aliases. |

## Overrides

| Override | Why |
|---|---|
| `mermaid>dompurify: ^3.5.1` | Mermaid 12.3.0 asks for `dompurify ^3.4.17`, which resolved to 3.4.18, a version with a high-severity advisory (GHSA-hrxw-jjj6-2g2j, fixed in 3.5.0). Remove the override when Mermaid itself asks for 3.5 or later. |
| `archiver>readdir-glob: ^4.0.0` | archiver 8.0.0 asks for `readdir-glob ^3.0.0`, which needs minimatch 10, and minimatch 10 has two moderate advisories (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4). readdir-glob 4.0.0 is the same source as 3.0.0 (compared file by file on 20 December 2026); it differs only in asking for minimatch 11 and Node 20. Remove the override when archiver asks for readdir-glob 4 itself. |

### The `sax` override, removed

Until 20 December 2026 there was a third override, `xml-js>sax: 1.2.4`. `tsdav` (tests
only) reads XML with `xml-js`, which reads it with `sax`, and the override was added with
`tsdav` (commit c41104b1) to hold that parser at 1.2.4, the last release under the ISC
licence; later releases are under BlueOak-1.0.0, which is also permissive. It protected
nothing that ships: `sax` 1.6.1 is in the web app in any case, through `pdfmake` >
`xmldoc`, and is listed in `THIRD-PARTY-LICENSES.txt`. So the override was taken out
(audit finding DP-8). The lockfile still holds 1.2.4 for `xml-js`, whose own range
(`^1.2.4`) allows it; a later resolve may move it to the copy `xmldoc` uses, and the
address-book tests (`test/contacts-dav.test.ts`) say whether `tsdav` still reads with it.

## Licence notices

`scripts/build-app.mjs` writes `THIRD-PARTY-LICENSES.txt` from the packages the server
and the web app depend on when running, each with the licence files found in it. Two
things it cannot read from a package are in `scripts/third-party-notices.mjs`:

- **A package whose `package.json` names no licence** is listed under the licence in
  `KNOWN_LICENCES`, written there after reading the package's own licence file (today
  `khroma`, MIT). The build stops at a package that names none and is not in that list;
  nothing is listed as "Unknown".
- **The print kit's fonts** (`apps/web/src/features/print-kit/fonts/`) are files of this
  repository, built into the web app's JavaScript. Each folder of them becomes a section
  with every font's own copyright line, read from the font, and the folder's `OFL.txt`.
  A new font needs nothing but its `.ttf` and the `OFL.txt` beside it; the build stops if
  either the licence file or the font's copyright line is missing.

## Native packages for Linux: glibc only

Biome, Rolldown (Vite), LightningCSS, Tailwind's engine and `@napi-rs/canvas` each
publish one package per platform, and two for Linux: one for glibc (Debian, Ubuntu,
Raspberry Pi OS, the Docker build) and one for musl (Alpine). pnpm 9.15.9 installed both
on every Linux machine, about 190 MB too many, because the registry's install data does
not say which is which. The setting meant for this, `pnpm.supportedArchitectures.libc`,
was tried on 20 December 2026 and changes nothing here, for the same reason.

So the ten musl packages are named in `pnpm.ignoredOptionalDependencies` in the root
`package.json`, and are not in the lockfile. None of them ships; they are development
tools. What follows from it:

- **Outpost cannot be developed on Alpine or another musl Linux** as it stands: Biome,
  Vite and Tailwind would not find their binaries. To do so, take the names out of the
  list and run `pnpm install`.
- When a tool with native packages is added or changes how it names them, look for
  `-musl` in `pnpm-lock.yaml` and add the new names. Leaving one out costs disk space,
  nothing else.
- If a later pnpm learns each package's libc, the list can go and
  `supportedArchitectures` (or nothing at all) will do.

## Container images

Every image is named by tag **and** digest, so two builds a day apart use the same bytes:

| Image | Where | Used for |
|---|---|---|
| `node:26-bookworm-slim` | `Dockerfile`, both stages (keep them the same) | Building Outpost, and the image people run |
| `ghcr.io/kiwix/kiwix-serve:3.8.2` | `compose.yaml` | Serving ZIM archives |
| `ghcr.io/valhalla/valhalla:3.9.3` | `docker/valhalla/Dockerfile` | The optional streets service |
| `debian:12-slim` | `engines/p533/build/Dockerfile` | Building the P.533 engine |

The digest is the one of the tag's whole index, not of one platform's image, so that
linux/amd64 and linux/arm64 each still get their own. Dependabot proposes newer digests
(`.github/dependabot.yml`). By hand: `docker buildx imagetools inspect <image:tag>`,
check that both platforms are listed, and put its `Digest` after the `@`.

A digest is the exact image: a machine with no internet can start `kiwix` only if it
already holds the image with that digest. One that pulled `kiwix-serve:3.8.2` by its tag
holds it, unless the tag has been pushed again since (the pinned image was built on
11 September 2026). `docker image inspect --format '{{.RepoDigests}}' <image>` shows what
a machine holds.

The runtime image is still on Debian 12 (bookworm), which by Debian's usual three years
left regular security support in mid-2026 and is in long-term support (from memory; not
checked against Debian's own pages). Moving to the Debian 13 variant is waiting for a
test build and run on a Raspberry Pi (audit finding DP-3): a new Debian brings a new
glibc, and the SQLite binary and the health check have to be seen working on arm64
first.

## Advisories

CI runs `pnpm audit --prod --audit-level=high` and fails on a high or critical advisory
in anything that ships. Run `pnpm audit` (with the development packages) before a
release. On 20 December 2026 `pnpm audit --prod` found nothing, and `pnpm audit` found
the one below. An advisory that is left in place is listed here with the reason:

| Advisory | Package | Why it is left |
|---|---|---|
| GHSA-67mh-4wv8-2f99 (moderate) | `esbuild` 0.18.20, through `drizzle-kit` > `@esbuild-kit/esm-loader` > `@esbuild-kit/core-utils` | Development only: `drizzle-kit` runs for `db:generate` and nothing of it ships. The advisory is about esbuild's development server answering any website, and drizzle-kit does not start that server. The two `@esbuild-kit` packages are also marked deprecated ("Merged into tsx"). drizzle-kit 0.31.11, the newest release on 20 December 2026, still asks for them; the 1.0 line was at a release candidate. Look again at each drizzle-kit update, and remove this line when the loader is gone. |

To move a package that only other packages ask for (as minimatch was moved from 11.0.8
to 11.0.19), do not use `pnpm update --depth Infinity`: it also moves packages you did
not name. Add a temporary override for the version wanted, run `pnpm install`, take the
override out and run `pnpm install` again; the lockfile keeps the new version.

## Types older than their library

`better-sqlite3` 13.2.0 ships no types. They come from `@types/better-sqlite3`, whose
newest release is 9.6.0 (looked up on 20 December 2026; DefinitelyTyped has nothing
later), so the types describe a library four major versions older. `drizzle-orm` is
checked against the same types. What that means here:

- Everything the types declare is still in the library:
  `apps/server/test/sqlite-types.test.ts` asks the installed library for each declared
  method, property and opening option, so a method that is dropped later fails a test
  and not only at run time.
- What 13.2.0 has and the types lack, found by listing the library's own members:
  `Database.prototype.explain`, opening a database from a file descriptor (the `journalFd`
  option), and `nativeBinding` given as an object. Outpost uses none of them. If it comes
  to need one, declare it in a local `better-sqlite3.d.ts` and do not cast.

When `@types/better-sqlite3` catches up, move to it and take this section out.

## Mermaid: kept whole

Mermaid draws the diagrams in documents (`features/library/figures/mermaid-render.ts`).
It is the largest dependency of the web app: the audit of 6 December 2026 measured 120 MB
installed and about 3.8 MB of JavaScript in the built app, about 16% of it, and the
catalogue's own pages use only two of its diagram types (flowcharts and sequence
diagrams). The question was whether to ship fewer types. The decision, recorded on
20 December 2026 (audit finding DP-10), is **to keep Mermaid as it is**:

- **The size is not paid when a page opens.** Mermaid 12 loads each kind of diagram when
  one is first drawn, and the build keeps that: one file for each kind, fetched only by a
  page that has such a diagram. Leaving kinds out would save room on the disk and in the
  image (2 to 3 MB), not time.
- **Mermaid 12 has no supported way to leave built-in kinds out.** Its public interface
  adds diagram types (`registerExternalDiagrams`) and cannot remove them: every built-in
  kind is registered inside `mermaid.core` the first time anything is drawn. Leaving one
  out would mean pointing Mermaid's internal files at stand-ins, as is done for `elkjs`,
  once for each kind and again whenever Mermaid renames them.
- **The "tiny" build is not for this.** `@mermaid-js/tiny` (12.4.1 looked at) is one file
  made to be loaded from a CDN, which its own notes say not to install from npm; it has
  no loading on demand and leaves out only mind maps, architecture diagrams and KaTeX.
- **A person's own Markdown may use any kind of diagram**, and a kind left out would
  show as its source text.

What stays in place: `elkjs` (EPL-2.0) is replaced by a stand-in and not shipped
(`apps/web/vite.config.ts`), and the override for Mermaid's `dompurify` is above. Look at
this again if a Mermaid release offers choosing diagram types, or if a second advisory
arrives through one of the kinds nobody uses.
