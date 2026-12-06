# Audit area 4: Dependencies

Auditor 4 of 6, 6 December 2026. Repository at `16ce828d`. Read-only: nothing in the repository was changed.
Tools: `git grep`, `du`, the installed `node_modules`, `pnpm-lock.yaml`, the fresh `dist/app` (built 14:58 today,
4 minutes before HEAD's commit), esbuild (the repo's own 0.28.2, run from a throwaway folder outside the repository) to measure the bundle cost of
single libraries, and **one** `pnpm audit --json` run, which succeeded.

Scope: five manifests (`package.json`, `apps/server`, `apps/web`, `e2e`, `packages/shared`), 894 locked packages,
`Dockerfile`, `compose.yaml`, `docker/valhalla/Dockerfile`, `engines/p533/build/Dockerfile`, `.github/dependabot.yml`,
`scripts/build-app.mjs` (bundling and licence collection), `dist/app/THIRD-PARTY-LICENSES.txt`.

**Knowledge limits.** The versions installed here (React 19.3, Vite 8, TypeScript 7, Mermaid 12, Node 26, …) are
mostly newer than what I know from memory. Every claim below about vulnerabilities comes from the `pnpm audit` output,
not memory. Claims about maintenance status or end-of-life that come from memory are marked **(to verify)**.

## Summary

| Category | Count | IDs |
|---|---|---|
| Critical | 0 | |
| High | 1 | DP-1 |
| Medium | 5 | DP-2, DP-3, DP-4, DP-5, DP-6 |
| Low | 6 | DP-7 … DP-12 |

On the whole the dependency set is lean and deliberate. **No declared dependency is unused.** Every package is
imported somewhere, or is a required peer (DP-4) or a `@types` package. No package is imported without being declared
(no phantom dependencies). No devDependency reaches a production bundle, and no production dependency is used only by
tests. Exact pins are mostly justified in the code. Licence collection is automated and fails the build if it comes
out nearly empty. Most of the findings are about hygiene: one sanitizer advisory, no automation that would catch the
next one, base images that are not pinned, about 37 KB gzip of collaboration code shipped for nothing, and a
version-specifier policy that is not written down.

---

## Findings (ranked)

### DP-1: DOMPurify 3.4.18 (through Mermaid) has a high-severity advisory
- **Category:** High. A security advisory against an HTML sanitizer that ships in the web app and runs on document
  content. The evidence below shows it **cannot be exploited in the current configuration**, so it is not Critical.
- **Description:** `mermaid@12.3.0` depends on `dompurify ^3.4.17`, which resolves to 3.4.18. GHSA-hrxw-jjj6-2g2j
  (CVE-2026-144292): "SAFE_FOR_TEMPLATES bypass: nested `<form>` makes a template expression reassemble when sanitized
  output is reparsed", patched in 3.5.0 or later. The bypass needs the `SAFE_FOR_TEMPLATES` option. Mermaid's own code
  never sets it: the only occurrences in its `mermaid.core` chunks are inside DOMPurify itself. Outpost also locks
  `dompurifyConfig` in Mermaid's `secure` list, so a diagram cannot turn the option on. Even so, a sanitizer with a
  published bypass should not ship, and the fix is trivial.
- **Affected:** `apps/web/package.json:48` (`mermaid`); `pnpm-lock.yaml` (`dompurify@3.4.18`);
  `apps/web/src/features/library/figures/mermaid-render.ts:130-156` (the `SECURE` list, which includes
  `dompurifyConfig`, and `securityLevel: "strict"`); built output: `dist/app/web/assets/chunk-BG4553SI-BdUkcUyG.js`.
- **Evidence:**
  ```
  $ pnpm audit --json   → metadata.vulnerabilities {"low":1,"moderate":3,"high":1,"critical":0}
  1251537 | high | dompurify | vuln:<3.5.0 | patched:>=3.5.0 | GHSA-hrxw-jjj6-2g2j | CVE-2026-144292 | found:3.4.18
          | paths: apps/web > mermaid@12.3.0 > dompurify@3.4.18     (audit suggests target 3.5.1)
  $ grep -l SAFE_FOR_TEMPLATES dist/app/web/assets/*.js → chunk-BG4553SI-BdUkcUyG.js (DOMPurify itself)
  mermaid.core imports "dompurify" as an external module, so an override takes effect.
  ```
- **Recommended solution:** Add `"mermaid>dompurify": "^3.5.1"` to `pnpm.overrides` in the root `package.json`, or
  update Mermaid to a release that requires 3.5 or later. Then run `pnpm install`.
- **Expected benefit:** Removes the only high-severity advisory. Zero size change.
- **Effort:** 15 minutes. **Regression risk:** Very low. This is a patch-level update of the sanitizer. Run
  `mermaid.test.tsx`, `document-markdown.test.tsx` and the e2e library tests.
- **Acceptance criteria:** `pnpm audit --prod` reports no high or critical advisories. `pnpm why dompurify` shows 3.5.1
  or later only. The diagram tests pass.

### DP-2: Nothing checks dependencies automatically; Dependabot PRs go untested, and two image references are outside Dependabot's scope
- **Category:** Medium (maintainability and supply chain).
- **Description:** `.github/` contains only `dependabot.yml`. There is no workflow directory, so Dependabot's weekly
  PRs run no tests, typecheck, lint or build. No `pnpm audit` runs anywhere: no script, document or hook mentions it,
  which is how DP-1 and DP-7 went unnoticed. The `docker` ecosystem entry covers `Dockerfile` at `/` only. Dependabot
  does not watch `compose.yaml` (`ghcr.io/kiwix/kiwix-serve:3.8.2`) or `docker/valhalla/Dockerfile`.
- **Affected:** `.github/dependabot.yml:1-13`; `compose.yaml:90`; `docker/valhalla/Dockerfile:7`.
- **Evidence:**
  ```
  $ ls -a .github           → dependabot.yml   (no workflows/)
  $ git grep -n -i "pnpm audit\|npm audit" -- docs scripts .github deploy CONTRIBUTING.md SECURITY.md   → (nothing)
  ```
- **Recommended solution:** Add a minimal CI workflow for PRs: `pnpm install --frozen-lockfile`, typecheck, lint,
  server and web tests, `pnpm audit --prod --audit-level=high`. Add Dependabot entries for the `docker-compose`
  ecosystem and for the `/docker/valhalla` directory (**to verify** that `docker-compose` is supported by the
  Dependabot version in use). Also document the audit step in the release checklist (`scripts/make-release.mjs` or
  `docs/`). This overlaps with the testing auditor, who may already cover CI.
- **Expected benefit:** Advisories and broken bumps are caught before merge, not by an audit.
- **Effort:** Half a day. **Regression risk:** None, as it changes no code.
- **Acceptance criteria:** A PR from Dependabot shows passing or failing checks. CI fails on a high advisory.
  `dependabot.yml` lists the compose and Valhalla images.

### DP-3: The shipped runtime image is the one base image not pinned by digest, and it is on Debian 12
- **Category:** Medium (reliability and supply chain).
- **Description:** The build tooling pins its images by digest (`docker/valhalla/Dockerfile:7`,
  `engines/p533/build/Dockerfile:7`, both commented "Pinned by digest"). The image people actually run uses a floating
  tag, `node:26-bookworm-slim`, for both the build stage and the runtime stage. Two builds a day apart can therefore
  differ in Node patch release and in Debian packages, with no record of either. Bookworm (Debian 12) is oldstable.
  From memory, its regular security support ended in mid-2026 and it is now in Debian LTS **(to verify)**, and
  `node:26-trixie-slim` probably exists **(to verify)**. `kiwix-serve:3.8.2` is pinned by tag only. Smaller points:
  - The build stage installs every workspace, including `e2e` (Playwright) and all development tools (`Dockerfile:12-16`).
  - The `trim` stage keeps both `linux-x64` and `linux-arm64` `better-sqlite3` prebuilds in each single-architecture
    image. About 2.1 MB is dead weight per image (`Dockerfile:24`).
  - The runtime image still carries npm, which it never uses.
- **Affected:** `Dockerfile:6`, `Dockerfile:16`, `Dockerfile:24`, `Dockerfile:27`; `compose.yaml:90`.
- **Evidence:**
  ```
  Dockerfile:6   FROM --platform=$BUILDPLATFORM node:26-bookworm-slim AS build
  Dockerfile:27  FROM node:26-bookworm-slim
  docker/valhalla/Dockerfile:7  FROM ghcr.io/valhalla/valhalla:3.9.3@sha256:cf618cca…
  engines/p533/build/Dockerfile:7  FROM debian:12-slim@sha256:734a72b3…
  dist/app/server/node_modules/better-sqlite3/prebuilds: linux-arm64.node 2.1M, linux-x64.node 2.2M (both kept by `! -name 'linux-*'`)
  ```
- **Recommended solution:** Pin `node:26-<debian>-slim@sha256:…` in both stages (Dependabot's docker ecosystem updates
  digests). Move to the trixie variant after a test build on the Pi. Pin kiwix-serve by digest. Optionally:
  - Install with `--filter '!@outpost/e2e'` in the build stage.
  - In `trim`, keep only `linux-${TARGETARCH/amd64/x64}`.
- **Expected benefit:** Images are reproducible, the OS receives security fixes, and the image is about 2 MB smaller.
- **Effort:** 2 to 3 hours, including a Pi test. **Regression risk:** Low to medium. A Debian major change can alter
  glibc, so check that the better-sqlite3 prebuilds load and that the image's health check passes on arm64.
- **Acceptance criteria:** Every `FROM` and `image:` carries a digest. The runtime image is on a Debian release with
  regular security support. `docker compose up` passes its health check on amd64 and arm64.

### DP-4: The drag handle pulls Yjs and the collaboration stack into the notes editor (about 37 KB gzip), and two of those packages are specified as `latest`
- **Category:** Medium (efficiency).
- **Description:** `@tiptap/extension-drag-handle` declares `@tiptap/extension-collaboration`, `@tiptap/y-tiptap`
  and `@tiptap/extension-node-range` as required peers, and they pull in `yjs`, `y-protocols` and `lib0`. Outpost has
  no collaborative editing. The drag handle calls `ySyncPluginKey.getState(state)` and returns early when it is
  undefined, and `isChangeOrigin(tr)` is `!!tr.getMeta(ySyncPluginKey)`. So the whole CRDT stack is bundled but never
  runs. Measured with esbuild (React, ProseMirror and Tiptap core external):
  - the drag handle as it is: 142,205 B minified, 46,234 B gzip;
  - with `y-tiptap` and `extension-collaboration` stubbed: 25,926 B minified, 9,610 B gzip.
  The difference, about 116 KB minified and 37 KB gzip, is about 13% of the 276 KB-gzip `tag-editor` chunk. The built
  chunk contains Yjs's "Yjs was already imported" string. Separately, `yjs` and `@tiptap/y-tiptap` are specified as
  `latest`. The lockfile holds them for now, but any re-lock moves them freely across majors.
- **Affected:** `apps/web/package.json:21` (collaboration), `:23` (drag-handle), `:28` (node-range), `:35`
  (`@tiptap/y-tiptap: latest`), `:59` (`yjs: latest`); `apps/web/src/features/notes/editor/block-handle.tsx:13`;
  `dist/app/web/assets/tag-editor-CNkmglZo.js` (891,128 B, 275,843 B gzip).
- **Evidence:**
  ```
  @tiptap/extension-drag-handle 3.34.0 peerDependencies: {"@tiptap/extension-collaboration":"3.34.0",
     "@tiptap/extension-node-range":"3.34.0","@tiptap/y-tiptap":"^3.0.7", …}
  extension-drag-handle/dist/index.js:655  const ystate = ySyncPluginKey.getState(state); if (!ystate) return null;
  measure2.mjs:  as-is raw 142205 gz 46234   |   stubbed raw 25926 gz 9610
  $ grep -l "Yjs was already imported" dist/app/web/assets/*.js → tag-editor-CNkmglZo.js
  ```
- **Recommended solution:** Do what was already done for `elkjs` (`apps/web/vite.config.ts:101-104`): alias
  `@tiptap/y-tiptap` and `@tiptap/extension-collaboration` to a small local module. It should export a `PluginKey`
  named `ySyncPluginKey` that is never registered, plus no-op position helpers and `isChangeOrigin = () => false`.
  Keep the packages declared, because they satisfy peers for type-checking. Replace `latest` with `^3.3.1` and
  `^13.6.33`. If aliasing peers feels too clever, at least fix the specifiers and record the cost.
- **Expected benefit:** About 116 KB minified and 37 KB gzip less in the notes editor chunk. Less to parse on a phone.
- **Effort:** 2 hours. **Regression risk:** Low to medium. Dragging blocks, Alt-drag of whole blocks, and the lock and
  unlock meta must still work. Add or extend a block-handle test, and an e2e drag in notes if one exists.
- **Acceptance criteria:** The `tag-editor` chunk shrinks by at least 30 KB gzip. Built assets no longer contain "Yjs
  was already imported". Notes drag-and-drop tests pass. No `latest` specifiers remain for these two packages.

### DP-5: Two DOCX readers; Mammoth is pinned to rely on an undocumented internal interface and brings about 350 KB of dependencies
- **Category:** Medium (maintainability, overlapping libraries).
- **Description:** `extract-docx.ts` reads small documents with `mammoth@1.13.0`. It reads larger ones with
  Outpost's own streaming reader (`docx-xml.ts`: `DocxTextReader`, `XmlTokenizer`), which already produces headings,
  list items, table rows, footnotes and endnotes and skips hidden or deleted text. The Mammoth path feeds Mammoth an
  object that imitates its internal zip opener ("Not in its published types; the version is pinned", lines 110-114),
  so every Mammoth update is a manual compatibility check. Mammoth's dependency closure also brings into the server
  bundle:
  - its own XML stack (`@xmldom/xmldom@0.8.15`, a second version beside the test-only 0.9.12; `xmlbuilder`),
  - a zip library the code bypasses (`jszip`, `pako`, `readable-stream@2`),
  - `underscore`, `lop`, `argparse@1`.
  The same file also uses `fast-xml-parser` (`extract-docx.ts:23`). The server therefore has three XML readers on the
  DOCX path alone.
- **Affected:** `apps/server/package.json:27`; `apps/server/src/modules/documents/extract-docx.ts:1-60` and
  `:110-120`; `apps/server/src/modules/documents/docx-xml.ts`.
- **Evidence:**
  ```
  esbuild (node, minified) of `mammoth`: 352,791 B. Largest inputs: @xmldom/xmldom 70,564, mammoth 59,002,
     pako 46,193, xmlbuilder 43,791, jszip 43,410, underscore 27,155, readable-stream 24,391
  pnpm-lock.yaml mammoth@1.13.0 deps: @xmldom/xmldom 0.8.15, argparse 1.0.10, jszip 3.10.2, lop 0.4.2, underscore 1.13.8, xmlbuilder 10.1.1
  ```
- **Recommended solution:** Compare the two paths on the existing DOCX fixtures (`documents-docx.test.ts`). If the
  streaming reader's sections are as good for search and reading, make it the only path and remove Mammoth. If Mammoth
  still clearly gives better structure, keep it, but record the decision and the pin reason in
  `docs/development/server-modules.md`, and add a test that fails loudly if Mammoth's internal `{ file }` contract
  changes. The comment says the tests already read documents through it; make sure an update would fail CI.
- **Expected benefit:** About 350 KB less in the extraction worker. Eight fewer transitive packages, including one of
  the two `@xmldom` versions and `readable-stream@2`. One DOCX code path instead of two.
- **Effort:** 1 to 2 days, mostly comparing output. **Regression risk:** Medium. Extracted text and sections for
  small DOCX files would change, which affects search results and the reader view.
- **Acceptance criteria:** Either Mammoth is gone and every DOCX fixture test passes with the same sections or text,
  or the decision is documented with a contract test. `pnpm why jszip` shows no production path in either case.

### DP-6: The version-specifier policy is unwritten and inconsistent: 7 `latest`, 18 exact pins, and pins that create duplicates
- **Category:** Medium (maintainability and reproducibility).
- **Description:** Of the 101 non-workspace specifiers, 7 are `latest`, 18 are exact pins and 76 use a caret.
  - **`latest`** for `@types/archiver`, `@types/hast` and `@types/mdast` (server), and for `@tiptap/y-tiptap`, `yjs`,
    `@testing-library/jest-dom` and `@testing-library/user-event` (web). The lockfile freezes them today. A
    re-resolve, for example after a lockfile conflict or `pnpm update`, jumps majors silently. `jest-dom` is already
    on 8.0.0 through this route. Dependabot cannot express a range for them.
  - **Justified exact pins**, with a reason in the code: `onnxruntime-web` (licence texts checked by
    `fetch-embedding-model.mjs:109-112`), `mammoth` (DP-5), `openpgp` (LGPL file shipped separately), `pdfmake` with
    `@types/pdfmake`, `@jsquash/webp` and `@tesseract.js-data/eng` (files copied by name in `build-app.mjs`),
    `@huggingface/tokenizers`, and `tsdav` (with the `sax` override).
  - **Exact pins with no reason that cause or risk duplicates:**
    - `d3-scale 4.0.2` and `d3-shape 3.2.0`, while Mermaid's `d3@7.9.2` wants 4.0.3 and 3.2.1. The lockfile holds
      two versions of each. The print chart chunk (`chart-9a28rhTC.js`, 10 KB) carries its own copies, while
      Mermaid's chunks share `d3-scale-BdFpCFTd.js` and `d3-shape-C7r3Zshq.js`.
    - `zod 4.6.7` in web against `^4.6.7` in server.
    - `pdfjs-dist 6.5.438` in e2e against `^6.5.438` in web. The first bump of web's would install a second 38 MB
      pdf.js.
    - `bidi-js`, `fontkit`, `linebreak`, `maplibre-contour`, `satellite.js` and `jsqr` have no stated reason.
  - Nothing documents which rule applies. `package.json` cannot hold comments, and the reasons live in commit
    messages, for example c41104b1 for the `sax` override.
- **Affected:** `apps/server/package.json:16,17,27,28,44,47,48,55`;
  `apps/web/package.json:35,36,40,41,42,43,46,49,51,56,59,63,65,68,73,78`; `e2e/package.json:14`;
  `package.json:33-35`.
- **Evidence:**
  ```
  apps/server: caret 33 | exact @huggingface/tokenizers@0.2.0, @jsquash/webp@1.5.0, mammoth@1.13.0, onnxruntime-web@1.31.1, tsdav@2.5.0 | latest @types/archiver, @types/hast, @types/mdast
  apps/web:    caret 46 | exact bidi-js@1.1.0, d3-scale@4.0.2, d3-shape@3.2.0, fontkit@3.0.0, linebreak@2.0.0, maplibre-contour@0.1.1, openpgp@6.3.2, pdfmake@0.3.15, satellite.js@6.0.2, @types/pdfmake@0.3.3, jsqr@1.4.0, zod@4.6.7 | latest @tiptap/y-tiptap, yjs, @testing-library/jest-dom, @testing-library/user-event
  e2e:         exact pdfjs-dist@6.5.438
  lockfile:    d3-scale 4.0.2 + 4.0.3; d3-shape 1.3.7 + 3.2.0 + 3.2.1 (1.3.7 via mermaid's d3-sankey, unavoidable)
  ```
- **Recommended solution:**
  - Replace every `latest` with a caret range of the locked version.
  - Change `d3-scale` and `d3-shape` to `^4.0.2` and `^3.2.0` so that they deduplicate with Mermaid's copies.
  - Give `zod` in web and `pdfjs-dist` in e2e the same specifier as their sibling workspace, or use pnpm's `catalog:`
    protocol (pnpm 9.5 or later) for packages shared across workspaces.
  - Write a short "Dependencies" section in `docs/development/` listing each deliberate exact pin and why, including
    the `sax` override.
- **Expected benefit:** Lockfile regeneration becomes reproducible, two duplicate packages go, and future e2e/web and
  web/server drift is prevented. Bundle saving is small (under 10 KB).
- **Effort:** 1 to 2 hours. **Regression risk:** Low. The lockfile diff should touch only the deduplicated d3 entries.
- **Acceptance criteria:** No `latest` remains in any manifest. `pnpm why d3-scale` shows one version.
  `zod`/`pdfjs-dist` specifiers match across workspaces (or use a catalog). The pin policy is documented.

### DP-7: Moderate and low advisories in transitive packages that cannot be reached, plus a deprecated loader under drizzle-kit
- **Category:** Low. Each is reported by `pnpm audit`, but none can be reached as Outpost uses these packages.
- **Description:**
  - `minimatch@10.2.6` through `archiver@8 > readdir-glob@3`: GHSA-g3hv-75wg-m249 (CVE-2026-118764, denial of service
    through globparts amplification) and GHSA-c859-jr93-m5j4 (CVE-2026-140006, `escape()` mismatch). Outpost only
    calls `archive.directory(full, folder)` (`backup/archive.ts:403`), with archiver's fixed pattern. No pattern comes
    from a person.
  - `minimatch@11.0.8` through `@fastify/static > glob`: GHSA-3924-r96c-gp9w (low, cache-key bypass). The patterns are
    the server's own.
  - `esbuild@0.18.20` through `drizzle-kit > @esbuild-kit/esm-loader > @esbuild-kit/core-utils`: GHSA-67mh-4wv8-2f99,
    about the development server's CORS. This is dev-only, and drizzle-kit does not run esbuild's server.
    `@esbuild-kit/core-utils@3.3.2` and `@esbuild-kit/esm-loader@2.6.5` are also marked deprecated in the lockfile
    ("Merged into tsx").
- **Affected:** `apps/server/package.json:20,15,52`; `pnpm-lock.yaml:495-501`.
- **Evidence:** `pnpm audit` output (see DP-1), with the paths given above. `pnpm-lock.yaml:497`
  `deprecated: 'Merged into tsx: https://tsx.hirok.io'`.
- **Recommended solution:** Refresh the lockfile for `minimatch` (`pnpm update minimatch --depth Infinity`, or an
  override `"readdir-glob>minimatch": "^11.0.10"`, after checking that readdir-glob accepts 11). Wait for a
  drizzle-kit release that drops `@esbuild-kit`, and track it.
- **Expected benefit:** A clean `pnpm audit`, so that real advisories stand out.
- **Effort:** 30 minutes. **Regression risk:** Low. Run the backup and export tests.
- **Acceptance criteria:** `pnpm audit --prod` shows no moderate advisories, or each remaining one is listed with its
  reason in the dependency document from DP-6.

### DP-8: Licence notices — print fonts' OFL not shipped, one "Unknown" licence, and a `sax` override whose reason does not hold in production
- **Category:** Low (compliance and cleanup).
- **Description:**
  - **Print fonts.** `scripts/build-app.mjs` collects licences only from npm packages. The print kit's fonts are
    committed TTF subsets: Atkinson Hyperlegible Next ×4 and Noto Sans ×10, all OFL-1.1, with `OFL.txt` beside them in
    `src/features/print-kit/fonts/`. They are inlined into JavaScript as base64 (for example
    `NotoSansSC-Regular-aOskRCkw.js`, 1.9 MB) and their `OFL.txt` is not shipped. "Noto" appears 0 times in
    `THIRD-PARTY-LICENSES.txt`. The fonts' name tables do carry the copyright and licence strings, and
    `docs/architecture.md:360` credits them. That may meet OFL §2's "machine-readable metadata" allowance, but not
    "easily viewed by the user" once base64-encoded **(owner to judge)**. The map fonts get their `OFL.txt`
    (`web/map-assets/fonts/OFL.txt`); the print fonts do not.
  - **"Unknown" licence.** `khroma 2.1.0` (a Mermaid dependency) is listed as `Licence: Unknown` although its MIT text
    is printed right below. 15 packages ship no licence file at all; their entries rely on the SPDX field in
    `package.json`.
  - **`sax` override.** The root override `"xml-js>sax": "1.2.4"` keeps the *dev-only* `tsdav` on the ISC release of
    `sax` (commit c41104b1: "its XML reader's parser is held at the ISC release"). Yet `sax@1.6.1` (BlueOak-1.0.0)
    ships in production anyway, through `pdfmake > xmldoc`. BlueOak-1.0.0 is permissive. The override therefore
    protects nothing that ships, and it is the only override in the repository.
- **Affected:** `scripts/build-app.mjs:254-336`; `apps/web/src/features/print-kit/fonts/OFL.txt`,
  `apps/web/src/features/print-kit/fonts/noto/OFL.txt`; `apps/web/src/features/print-kit/fallback.ts:453-475`;
  `package.json:33-35`; `dist/app/THIRD-PARTY-LICENSES.txt` (line 15410: khroma).
- **Evidence:**
  ```
  $ grep -c -i noto dist/app/THIRD-PARTY-LICENSES.txt → 0
  $ grep -rl "SIL OPEN FONT LICENSE" dist/app (excluding .br/.gz) → web/map-assets/fonts/OFL.txt, THIRD-PARTY-LICENSES.txt
  Licence tally (580 entries): MIT 456, ISC 45, BSD-3 27, Apache-2.0 26, BlueOak 7, BSD-2 7, OFL 3, LGPL-3.0+ 1 (openpgp, shipped separately), Unknown 1 (khroma), …
  "(The package ships no licence file…)" × 15
  pnpm-lock snapshots: xmldoc@2.0.3 → sax 1.6.1 (prod, via pdfmake); xml-js@1.6.11 → sax 1.2.4 (dev, via tsdav)
  ```
- **Recommended solution:**
  - In `build-app.mjs`, append the two print-kit `OFL.txt` files, with the font names and copyright lines, to
    `THIRD-PARTY-LICENSES.txt`.
  - Add a small `KNOWN_LICENCES` map (`khroma: "MIT"`) for packages whose `package.json` has no licence field.
  - Either remove the `sax` override or document its scope (dev-only) in the DP-6 document.
- **Expected benefit:** The shipped notices match what ships. One less unexplained override.
- **Effort:** 1 hour. **Regression risk:** None to the app. The licences build step must still pass its
  "at least 50 sections" check.
- **Acceptance criteria:** `THIRD-PARTY-LICENSES.txt` contains the OFL text and copyright for Atkinson Hyperlegible
  Next and every Noto subset. No entry reads "Unknown". The override is removed or documented.

### DP-9: `@types/better-sqlite3` 9.6.0 describes a library four majors older than the installed better-sqlite3 13.2.0
- **Category:** Low.
- **Description:** `better-sqlite3@13.2.0` ships no `types` field, so the type definitions come from DefinitelyTyped
  at 9.6.0. Options or methods added in versions 10 to 13 are not typed, and removed ones still type-check. drizzle-orm
  is also resolved against those types (`drizzle-orm@0.45.4_@types+better-sqlite3@9.6.0`).
- **Affected:** `apps/server/package.json:21,45`.
- **Evidence:** `better-sqlite3/package.json "version": "13.2.0"` (no `types`); `@types/better-sqlite3 "version": "9.6.0"`.
- **Recommended solution:** Check whether DefinitelyTyped has a newer `@types/better-sqlite3` **(to verify online)**.
  If it does, move to it. If not, add a local `better-sqlite3.d.ts` augmentation for whatever the code uses beyond 9.x,
  or note the gap.
- **Expected benefit:** Types that match the runtime.
- **Effort:** 30 minutes. **Regression risk:** Very low (types only).
- **Acceptance criteria:** The `@types` major matches the runtime major, or the mismatch is documented. `pnpm
  typecheck` passes.

### DP-10: Mermaid is the largest dependency: 120 MB installed and about 3.8 MB of lazy chunks, while bundled content uses two diagram types
- **Category:** Low (it is lazy-loaded, so the cost is image size and how many packages need updating, not page speed).
- **Description:** Mermaid accounts for about 16% of all built JavaScript, and it is the route by which DP-1 arrived.
  It brings in Cytoscape, KaTeX, d3, dagre, Langium and others. `elkjs` is already aliased away
  (`vite.config.ts:101-104`; `build-app.mjs:260`). The catalogue's 235 Markdown files with diagrams use only
  `flowchart` (541 diagrams) and `sequenceDiagram` (22). People's own Markdown may use any type, so dropping types is
  a product decision.
- **Affected:** `apps/web/package.json:48`; `apps/web/src/features/library/figures/mermaid-render.ts:21`.
- **Evidence:**
  ```
  du node_modules/.pnpm/mermaid@12.3.0 → 120.5M (second largest after onnxruntime-web)
  esbuild bundle of `mermaid` with splitting: 108 files, 3,770,706 B raw, 1,088,226 B gzip
  built: cytoscape.esm 441,717 B, katex 258,780 B, chunk-NGNAAXSQ 629,040 B, usecaseDiagram 187,908 B, …
  git grep '^```mermaid' catalog → flowchart 541, sequenceDiagram 22 (235 files)
  ```
- **Recommended solution:** Keep Mermaid. Record the decision, and find out whether Mermaid 12 allows registering only
  selected diagram types or a "tiny" build **(to verify)**. If it does, and the owner accepts that unsupported types
  show as code, register only the common ones. Otherwise leave it, as the size is lazy-loaded.
- **Expected benefit:** Possibly 2 to 3 MB less in the image (×3 with the `.br`/`.gz` copies). Fewer advisories in
  future.
- **Effort:** Investigation 2 hours. **Regression risk:** Medium if diagram types are cut; none if only documented.
- **Acceptance criteria:** A decision is recorded, and if types are restricted, the e2e and unit diagram tests still
  pass for flowchart and sequence diagrams.

### DP-11: Development installs carry both glibc and musl native binaries (about 190 MB)
- **Category:** Low (developer experience and Docker build time only; nothing ships).
- **Description:** The lockfile carries no `libc` field for several native packages, so pnpm installs both Linux
  variants: Biome CLI 95 MB ×2, `@napi-rs/canvas` 34 MB + 30 MB (an optional peer of pdf.js, jsdom and unpdf), the
  Rolldown binding 20 MB ×2, LightningCSS 9.6 MB ×2. Total `node_modules` is 1.4 GB.
- **Affected:** `package.json` / `pnpm-workspace.yaml` (no `supportedArchitectures`).
- **Evidence:** `du node_modules/.pnpm/*`: `@biomejs+cli-linux-x64-musl 95.3M`, `@biomejs+cli-linux-x64 95.1M`,
  `@napi-rs+canvas-linux-x64-gnu 34.1M`, `…-musl 30.5M`, `@rolldown+binding-linux-x64-{gnu,musl} 20.2M` each.
- **Recommended solution:** Add `pnpm.supportedArchitectures: { libc: ["glibc"] }` (with `os` and `cpu` left as
  current) **(to verify the field's behaviour in pnpm 9.15)**. Check first that nobody develops on Alpine.
- **Expected benefit:** About 190 MB less per install. A faster Docker build stage.
- **Effort:** 30 minutes. **Regression risk:** Low. It would break only an Alpine or musl development machine.
- **Acceptance criteria:** A fresh `pnpm install` on Debian or Ubuntu installs no `*-musl` packages. Lint, tests and
  the build pass.

### DP-12: Stale `sharp` in the server bundle's externals
- **Category:** Low (cleanup).
- **Description:** `build-app.mjs` marks `sharp` external ("Native code cannot be bundled"). `sharp` is not a
  dependency of any workspace, appears nowhere in the lockfile, and no source file imports it. Imagery WebP encoding
  uses `@jsquash/webp`. The entry is dead configuration that suggests a native dependency the app does not have.
- **Affected:** `scripts/build-app.mjs:95`.
- **Evidence:** `git grep -n sharp -- ':!*.md' ':!pnpm-lock.yaml'` finds only comments and data ("sharpening",
  "use_sharp_yuv", "cheddar, sharp") and `build-app.mjs:95`.
- **Recommended solution:** Remove `"sharp"` from `external`.
- **Expected benefit:** Clarity.
- **Effort:** 5 minutes. **Regression risk:** None, because nothing imports it, so the bundle is unchanged.
- **Acceptance criteria:** `node scripts/build-app.mjs` produces a byte-identical `outpost.mjs`.

---

## Direct dependencies

Sizes are each package's own installed folder (`du -sh` of its real path), not its whole dependency closure.
"Bundle" figures are from `dist/app` where they could be attributed.

### Root `package.json` (devDependencies)
| Package | Spec | Used | Size | Note |
|---|---|---|---|---|
| @biomejs/biome | ^2.6.8 | y: `pnpm lint`/`format`, `biome.json` | 1.2M (+95M binary ×2, DP-11) | |
| esbuild | ^0.28.2 | y: `scripts/build-app.mjs` (server bundle) | 12M | `onlyBuiltDependencies` |
| typescript | ^7.0.2 | y: shared version for editors; each workspace also declares it | 3.6M (+27M native) | deduplicated, no cost |

### apps/server
| Package | Spec | Used (where) | Size | Note |
|---|---|---|---|---|
| @fastify/multipart | ^10.1.8 | y: `core/multipart.ts` | 388K | |
| @fastify/static | ^10.1.11 | y: `app.ts` | 752K | brings glob/minimatch (DP-7) |
| @huggingface/tokenizers | 0.2.0 | y: `semantic/embed.worker.ts`, `build-app.mjs` | 648K | pre-1.0, pin justified |
| @jsquash/webp | 1.5.0 | y: `maps/imagery/webp.ts`, wasm copied by `build-app.mjs` | 988K | pin justified |
| @outpost/shared | workspace | y: widely | 2.8M | |
| @tesseract.js-data/eng | ^1.0.0 | y: `ocr/tesseract-assets.ts`, `build-app.mjs` | 14M | 2.9M gz shipped |
| archiver | ^8.0.0 | y: backup, export-all, notes export | 72K | readdir-glob → minimatch (DP-7) |
| better-sqlite3 | ^13.2.0 | y: `db/client.ts`, backup | 27M | native. 17M of prebuilds copied to dist, trimmed in Docker (DP-3) |
| csv-parse | ^7.0.3 | y: imports, layers, repeaters, supplies | 1.6M | |
| drizzle-orm | ^0.45.4 | y: `db/*`, `core/jobs.ts`, … | 16M | pre-1.0 |
| fast-xml-parser | ^5.12.1 | y: catalogue/kiwix OPDS, `extract-docx.ts` | 1.5M | overlaps on DOCX (DP-5) |
| fastify | ^5.12.8 | y: `app.ts`, core | 3.9M | |
| hast-util-to-text | ^4.0.3 | y: documents, notes | 68K | |
| mammoth | 1.13.0 | y: `documents/extract-docx.ts` | 2.0M (~350K bundled) | DP-5 |
| onnxruntime-web | 1.31.1 | y: `semantic/*`, `build-app.mjs`, `fetch-embedding-model.mjs` | 145M | ships one 15M wasm. Pin enforced by a script |
| rehype-parse / rehype-remark / rehype-sanitize | ^9 / ^10 / ^6 | y: documents, notes, webpages | ~55K each | |
| remark-gfm / remark-parse / remark-stringify | ^4 / ^11 / ^11 | y: notes, chat, documents, CLI | ~50K each | |
| tesseract.js-core | ^7.0.0 | y: `ocr/*`, `build-app.mjs` | 44M | |
| ulid | ^3.0.2 | y: `core/ids.ts` | 128K | |
| undici | ^8.12.4 | y: `core/http.ts` (connect-time address checks through `Agent`) | 2.7M | justified over the built-in fetch |
| unified | ^11.0.5 | y: Markdown/HTML pipelines | 180K | |
| unpdf | ^2.2.1 | y: `extract-pdf.ts`, `pdf-source.ts`, `ocr/pdf-pages.ts` | 3.6M | its own pdf.js, no canvas |
| yauzl | ^3.4.0 | y: backup restore, documents zip, imports, os-names | 124K | |
| zod | ^4.6.7 | y: every route | 7.5M | |
| @types/archiver / hast / mdast | latest | y: types | <50K | `latest` (DP-6) |
| @types/better-sqlite3 | ^9.6.0 | y: types | 24K | 4 majors behind (DP-9) |
| @types/geojson, @types/node ^26, @types/yauzl | | y: types | | |
| @xmldom/xmldom | ^0.9.12 | y: `test/maps-draw.test.ts` only | 460K | correctly dev |
| drizzle-kit | ^0.31.11 | y: `drizzle.config.ts`, `db:generate` | 9.8M | deprecated `@esbuild-kit` (DP-7) |
| pino-pretty | ^13.2.0 | y: `app.ts:101`, development only, external in the bundle | 508K | correctly dev |
| pmtiles | ^4.5.0 | y: `test/maps-pmtiles.test.ts`, test fixtures only (production has its own reader) | 400K | correctly dev |
| tsdav | 2.5.0 | y: `test/contacts-dav.test.ts` | 784K | with the `sax` override (DP-8) |
| typescript, vitest | ^7.0.2, ^5.1.0 | y | | |

### apps/web
| Package | Spec | Used (where) | Size | Note |
|---|---|---|---|---|
| @fontsource-variable/atkinson-hyperlegible-mono, -next, literata | ^5.3.0 | y: `styles/base.css`, `mermaid-render.ts` | 128K / 180K / 1.2M | 20 woff2 files, 912K |
| @outpost/shared | workspace | y | | |
| @protomaps/basemaps | ^5.7.2 | y: `maps/lib/style.ts`, `map-styles.ts` | 484K | |
| @tanstack/react-query | ^5.107.1 | y: app-wide | 1.7M | |
| @tiptap/extension-code-block-lowlight | ^3.34.0 | y: `notes/editor/code-block.tsx` | 100K | lowlight `common` only (good) |
| @tiptap/extension-collaboration | ^3.34.0 | n: required peer of drag-handle | 148K | DP-4 |
| @tiptap/extension-details, -highlight, -list, -table, @tiptap/extensions | ^3.34.0 | y: `notes/editor/extensions.ts` | 80K–1.6M | |
| @tiptap/extension-drag-handle | ^3.34.0 | n directly: peer of drag-handle-react | 540K | DP-4 |
| @tiptap/extension-drag-handle-react | ^3.34.0 | y: `block-handle.tsx` | 84K | |
| @tiptap/extension-image | ^3.34.0 | y: `notes/editor/image.tsx` | 108K | |
| @tiptap/extension-node-range | ^3.34.0 | n: peer of drag-handle | 160K | needed, small |
| @tiptap/pm, react, starter-kit, suggestion | ^3.34.0 | y: editor, kept notes | 100K–720K | |
| @tiptap/y-tiptap | latest | n: peer of drag-handle/collaboration | 1.1M | DP-4, DP-6 |
| bidi-js | 1.1.0 | y: print-kit `rtl.ts`, `order.ts` | 224K | |
| class-variance-authority | ^0.7.1 | y: `ui/button.tsx`, `ui/misc.tsx` | 52K | used in only 2 files; with clsx and tailwind-merge ~9.5K gz |
| clsx, tailwind-merge | ^2.1.1, ^3.7.0 | y: `lib/utils.ts` | 48K, 1.2M | |
| cmdk | ^1.1.1 | y: command palette, pickers | 100K | |
| d3-scale, d3-shape | 4.0.2, 3.2.0 | y: print-kit `chart.ts` | 256K, 468K | duplicate versions (DP-6) |
| fontkit | 3.0.0 | y: print-kit `rtl.ts` (subpath imports) | 608K | ~24K gz. pdfmake.min has its own copy (see "Found sound") |
| linebreak | 2.0.0 | y: print-kit `lines.ts` | 64K | ~9.6K gz, same note |
| lowlight | ^3.3.0 | y: `code-block.tsx` | 108K | |
| lucide-react | ^1.73.0 | y: everywhere | 45M | tree-shaken, one chunk per icon |
| maplibre-contour | 0.1.1 | y: `maps/map/contour.worker.ts` | 720K | |
| maplibre-gl | ^6.18.0 | y: maps | 30M | `engine-*.js` 1.09 MB plus a 520K worker. Core feature |
| mermaid | ^12.3.0 | y: `library/figures/mermaid-render.ts` | 121M | DP-1, DP-10 |
| openpgp | 6.3.2 | y: `encryption/*` (loaded from `web/vendor/`) | 17M | LGPL, shipped as a separate replaceable file (good) |
| pdfjs-dist | ^6.5.438 | y: `library/pdf-viewer.tsx`, `pdf-pages.ts`, print preview; assets copied by `vite.config.ts` | 38M | 5.8M `/pdfjs` + 1.27M worker |
| pdfmake | 0.3.15 | y: print-kit `render.ts` (prebuilt `pdfmake.min.js`, lazy) | 12M | 827K chunk |
| radix-ui | ^1.8.1 | y: shell, dialogs, … | 804K | no duplicate @radix-ui versions in the lockfile |
| react, react-dom | ^19.3.1 | y | 268K, 7.9M | |
| react-router | ^8.5.1 | y | 2.7M | |
| satellite.js | 6.0.2 | y: `satellites/engine.ts` | 680K | |
| sonner | ^2.0.8 | y: toasts | 192K | |
| yjs | latest | n: peer of the collaboration stack | 2.6M | DP-4, DP-6 |
| @tailwindcss/vite, tailwindcss | ^4.3.5 | y: `vite.config.ts`, `base.css` | 44K, 864K | |
| @testing-library/jest-dom, user-event | latest | y: `test-setup.ts`, tests | 476K, 1.6M | `latest` (DP-6) |
| @testing-library/react | ^16.3.3 | y: tests | 400K | |
| @types/d3-scale, d3-shape, pdfmake, react, react-dom | | y: types | | |
| @vitejs/plugin-react, vite, vitest | | y: `vite.config.ts` | | |
| jsdom | ^31.0.1 | y: vitest environment. `charts/measure.ts` only checks the user-agent string | 8.6M | correctly dev |
| jsqr | 1.4.0 | y: QR tests only | 360K | correctly dev |
| typescript | ^7.0.2 | y | | |
| zod | 4.6.7 | y: one test (`games/fishing/data/species.test.ts`) | 7.5M (shared) | exact pin against the server's caret (DP-6) |

### e2e
| Package | Spec | Used | Size | Note |
|---|---|---|---|---|
| @axe-core/playwright | ^4.14.0 | y: `tests/a11y.ts` | 76K | |
| @playwright/test | ^1.65.1 | y: config and specs | 68K (+13.5M core) | browsers not in the lockfile |
| @types/node | ^26 | y | | |
| pdfjs-dist | 6.5.438 | y: PDF assertions | shared | exact against web's caret (DP-6) |
| typescript | ^7.0.2 | y | | |

### packages/shared
| Package | Spec | Used | Note |
|---|---|---|---|
| typescript, vitest | ^7.0.2, ^5.1.0 | y | No runtime dependencies (good: `sideEffects: false`) |

### Duplicate versions in `pnpm-lock.yaml` (894 packages)
| Package | Versions | Why | Ships? |
|---|---|---|---|
| esbuild (+24 platform packages) | 0.18.20, 0.25.12, 0.28.2 | drizzle-kit (`@esbuild-kit`), drizzle-kit, root | dev only |
| d3-shape | 1.3.7, 3.2.0, 3.2.1 | d3-sankey (Mermaid), web pin, d3 (Mermaid) | yes (DP-6) |
| d3-scale | 4.0.2, 4.0.3 | web pin, d3 (Mermaid) | yes (DP-6) |
| d3-array / d3-path / internmap | 2.x + 3.x / 1.x + 3.x / 1.x + 2.x | d3-sankey wants d3 v1/v2 | yes, Mermaid's Sankey only. Upstream issue |
| @xmldom/xmldom | 0.8.15, 0.9.12 | mammoth, server tests | 0.8 ships (DP-5) |
| readable-stream / safe-buffer / string_decoder | 2.x + 4.x | jszip, lazystream (archiver) | yes, small |
| minimatch | 10.2.6, 11.0.8 | readdir-glob, glob | yes (DP-7) |
| sax | 1.2.4, 1.6.1 | override for tsdav (dev), xmldoc (prod) | 1.6.1 ships (DP-8) |
| sonic-boom, fast-uri | 4/5, 3/4 | pino-pretty (dev) against fastify's pino | dev only |
| layout-base / cose-base, commander | 1/2, 7/15 | Cytoscape layouts (Mermaid), d3-dsv | yes, inside Mermaid |

---

## Looked at and found sound

- **Unused dependencies.** None. Every package name was searched across tracked files (imports, scripts, configs, CSS,
  build scripts). The only declared-but-not-imported packages are the drag handle's required peers (DP-4) and
  `@types/*`.
- **Phantom (undeclared) imports.** None in any workspace. Bare-specifier imports were compared against each manifest.
- **Development and production placement.** Correct throughout. `pmtiles`, `@xmldom/xmldom`, `tsdav` and
  `pino-pretty` are server devDependencies, and their only imports are tests or a development-only transport that is
  marked external (`app.ts:99-102`, `build-app.mjs:95`). `jsqr`, `zod`, `jsdom` and `@testing-library/*` in web are
  test-only. pdf.js's legacy build is imported only by test helpers (`propagation/print/read-pdf.ts`, which says so).
- **Overlap that is justified.**
  - `archiver` writes zips and `yauzl` reads them.
  - `unpdf` (server, with its own pdf.js and no canvas, as stated in `ocr/pdf-pages.ts:1-3`) is separate from
    `pdfjs-dist` (browser).
  - `undici` is needed for the connect-time address checks in `core/http.ts`.
  - The `clsx`, `tailwind-merge` and `cva` trio costs about 9.5 KB gzip.
  - `radix-ui` and `cmdk` resolve to one set of Radix packages.
  - The separate `fontkit` and `linebreak` beside the prebuilt `pdfmake.min.js`, which carries its own copies, are
    deliberate and documented (`print-kit/rtl.ts:1-11`: shaping SVG text that pdfmake's SVG path drops). They cost about
    34 KB gzip and are lazy-loaded. Not worth a finding.
- **Code splitting.** The initial load is about 300 KB gzip (entry plus 26 module preloads). Heavy libraries (Mermaid,
  pdfmake, pdf.js, MapLibre, OpenPGP, the Noto fallback fonts, the Tiptap editor) all sit in lazy chunks. Lowlight
  uses only `common`. Lucide icons are one chunk per icon.
- **Licence handling.**
  - The build walks the production closure, writes 580 entries, and refuses to ship fewer than 50.
  - OpenPGP (LGPL-3.0+) ships unchanged as a separate, replaceable file with its source notice.
  - `elkjs` (EPL-2.0) is aliased out and excluded.
  - ONNX Runtime, the Tesseract and WebP notices go beside their files.
  - `fetch-embedding-model.mjs` fails if the onnxruntime-web version and its stored notices disagree.
  - No GPL or AGPL code in the production closure except `jszip`'s dual "MIT OR GPL-3.0" (take it as MIT).
- **Build-time images.** `docker/valhalla/Dockerfile` and `engines/p533/build/Dockerfile` are pinned by digest, and
  wasi-sdk is checked by SHA-256. The Valhalla image is built locally, not redistributed (`install.sh:388`), so
  `osmium-tool`'s licence is not a distribution concern.
- **Docker runtime image.** It installs no system packages and runs as the unprivileged `node` user. The health check
  needs no curl.
- **Install hygiene.** `pnpm install --frozen-lockfile` in Docker. `onlyBuiltDependencies: ["esbuild"]`, so no other
  install scripts run. better-sqlite3 13 ships prebuilds and needs no node-gyp.
- **Deprecation.** The lockfile's only `deprecated:` markers are the two `@esbuild-kit` packages (DP-7). No installed
  `package.json` carries a `deprecated` field.

## Not covered / to verify online

- **`pnpm audit` was run once and succeeded.** Its results are in DP-1 and DP-7 (1 high, 3 moderate, 1 low). It covers
  only npm advisories known to the registry today. Re-run it before release.
- **Not covered by `pnpm audit`, which deserve a manual check:**
  - The Debian packages and Node binary inside `node:26-bookworm-slim` (scan the image with Trivy or Grype).
  - `kiwix-serve:3.8.2` and `valhalla:3.9.3` for CVEs and newer releases.
  - **Vendored WebAssembly**, which no npm advisory database tracks for the native code inside: `tesseract.js-core`
    (Leptonica and Tesseract image decoders run on images people upload), `@jsquash/webp` (libwebp, which has had
    severe heap-overflow CVEs in the past; check the bundled libwebp version), `onnxruntime-web`, and pdf.js inside
    `unpdf` (server-side PDF parsing of uploaded files; check which pdf.js version unpdf 2.2.1 bundles).
  - The voacap and p533 engines built from source.
- **Maintenance and status claims, all from memory (to verify):**
  - Debian 12's move to LTS and whether a `node:26-trixie-slim` tag exists (DP-3).
  - Whether pnpm 9 is still maintained now that pnpm 10 is current (the repository pins `pnpm@9.15.9`).
  - Whether a newer `@types/better-sqlite3` exists (DP-9).
  - Whether Mermaid 12 offers selective diagram registration or a "tiny" build (DP-10).
  - Whether `supportedArchitectures.libc` works as expected in pnpm 9.15 (DP-11).
  - Whether Dependabot supports the `docker-compose` ecosystem (DP-2).
  - Upstream activity of `maplibre-contour` (0.1.1, pre-1.0), `bidi-js`, `linebreak` and `@huggingface/tokenizers`
    (0.x).
- **Possible simplification, not a finding:** Node 26's built-in `node:sqlite` might one day replace the native
  `better-sqlite3` (27 MB, per-platform prebuilds). Whether drizzle-orm supports it, and how they compare on
  performance and features (backup API, user functions), needs checking. It is a large change, listed only for the
  long-term plan.
- **Server bundle composition** (`outpost.mjs` 13 MB, `workers/ocr.mjs` 12 MB, `workers/extract.mjs` 4.3 MB) was not
  broken down module by module. That is left to the performance auditor. Only Mammoth's share was measured (DP-5).
- **Python helper tools** (`scripts/make-print-fonts.py` pins fonttools 4.60.1 in its docstring; test fixture
  generators use sentence-transformers, torch and PIL) have no requirements file. They are developer-only and were not
  audited.
