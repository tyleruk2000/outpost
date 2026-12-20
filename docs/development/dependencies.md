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
| `tsdav` | server, tests only | 2.5.0 | The CardDAV client the address-book tests speak to. Held with the `sax` override below. |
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

## Overrides

| Override | Why |
|---|---|
| `mermaid>dompurify: ^3.5.1` | Mermaid 12.3.0 asks for `dompurify ^3.4.17`, which resolved to 3.4.18, a version with a high-severity advisory (GHSA-hrxw-jjj6-2g2j, fixed in 3.5.0). Remove the override when Mermaid itself asks for 3.5 or later. |
| `xml-js>sax: 1.2.4` | See below. |

### The `sax` override

`tsdav` (tests only) reads XML with `xml-js`, which reads it with `sax`. The override was
added with `tsdav` (commit c41104b1) to hold that parser at 1.2.4, the last release under
the ISC licence; later releases are under BlueOak-1.0.0.
