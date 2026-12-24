# Library, notes and games: how they work

Routes are in [api.md](../api.md). This page holds what the guides leave out.

## Games

- Server state: `game_saves`, one row per game (JSON state up to 64 kB, a version per
  write). Results: `POST /api/games/:game/results`, sent once when a game ends.
- Browser state: `localStorage` `outpost.games.<game>`, read in `try`/`catch` and checked
  field by field; written a moment after a move and on page hide; tabs follow each other
  through the `storage` event.
- Allotment engine: `packages/shared/src/games/allotment/` (`advance(state, now,
  hemisphere)`, pure actions, numbers in `numbers.ts`, almanac words in `notes.ts`).
  Growth is integrated exactly over months and moist stretches, so one large step equals
  many small ones. A wet UTC day is a hash of the day number against the month's chance.
  The server applies actions with its own clock, clamped so time never runs back; `GET`
  works the plot out without writing. Plot `v: 1` is read into `v: 2` on load.
- Steading: flows are steady between events, so state is worked out from time exactly.
  Between events (a store or yard fills, batteries fill or reach their floor, a tank runs
  dry, sunrise or sunset, the month turns, a household moves in) every flow is steady;
  within a month whole days are carried forward at once. A version 1 settlement is read as
  version 2 on Ashgill, with no belts and empty batteries. The screen's script is 111 KB
  (38 KB compressed), loaded with the screen; a map is drawn again from its seed, not kept.
  The plan has a button per square only while a square is at least 44 px (coarse pointer)
  or 24 px (fine); zoomed further out it is one button (`valley.tsx`).
- Draughts searches 6 plies alpha-beta (man 100, king 160); chess 1 to 4 plies with
  quiescence. Both run in a Web Worker started per reply.
- Sudoku: full grid by randomised search, cells emptied while the answer stays unique.
- Fishing: rules in `features/games/fishing/engine.ts` (`step(round, ms, input)`, pure, seeded;
  each kind of fishing is a row of `METHOD_RULES`), places in `place.ts` (from region, water,
  kind and seed), tackle and which fish can bite in `tackle.ts`, the log in `log.ts`
  (`outpost.games.fishing`, version 2; lines for ids gone from the data are kept). The data
  (`data/*.json`, built by `scripts/fishing-species.mjs`, sources in `data/SOURCES.md`) is a
  dynamic import, a chunk of its own. It is checked strictly with zod in
  `data/species.test.ts` (a test-only dependency); while playing, a light reader in `data.ts`
  leaves out what it cannot use. `world.test.ts` checks the game against it (every bait a fish
  takes can be chosen, every method and rod is explained). A kind with no sourced size fights
  by a size class for its group (`GROUP_GRAMS` in `tackle.ts`), never shown. The tuning is in
  `engine.test.ts` (simulated players).

## Notes and imports

- Block types: `packages/shared/src/notes.ts`; nothing outside it is stored.
- Saves carry the version they were based on; a stale save is refused. Unsaved changes
  are also kept in the tab.
- Markdown, HTML and text are converted in a child process (4 MB input, one minute, 1 GB).
- Replace needs `replaceConfirmed`. Upload size: `OUTPOST_MAX_UPLOAD_MB`.

## Highlights

- Documents: `document_highlights`, `apps/server/src/modules/highlights/index.ts`,
  `apps/web/src/features/library/highlights/` (a text quote: `exact`, `prefix`, `suffix`;
  found again by `quote.ts`, painted with the CSS Custom Highlight API).
- Archive pages: `reference_highlights`, keyed by `archiveKey` (the archive's name without
  its date, as learning progress) and the page's path; `modules/highlights/reference.ts`.
  No foreign key to `collections`: they outlive the archive. `collections.changed` writes
  their search entries again (the archive's title is in them).
- The reader cannot look into its sandboxed frame, so the text work is done in the page by
  `READER_MARKS_SCRIPT` (`packages/shared/src/reader-marks.ts`, added by the Kiwix proxy
  after `BRIDGE`): `outpost:selection` up, `outpost:marks` down (the only message a page
  takes; from `parent` at the page's own origin, for its own path), `outpost:marked` up
  with the ids found and missing. The reader's side is
  `apps/web/src/features/reader/page-highlights.tsx`. The script is ES5 text in the shared
  package so that the web tests run it in jsdom (`page-highlights.test.tsx`) and the
  server tests in `node:vm` (`highlights-reference.test.ts`).
- One address for either kind, `/library/highlights/:id` (`highlight-page.tsx`), which is
  what search entries and pages in Notes hold: it leads to the document, or to the page in
  whichever copy of the archive is installed.

## Audiobooks

- Tags and running times: `apps/server/src/modules/documents/audio-tags.ts` (ID3 1 to
  2.4, Xing/Info/VBRI frame counts or CBR bitrate, MP4 atoms, Vorbis comments, WAV
  INFO). Reads the first 4 MB and last 128 KB; an MP4's `moov` up to 16 MB.
- Unpacked under `documents/.incoming/`, filed to `collections/audiobooks/<title>/` as
  `001 <name>`; a book is a collection with `book_chapters` and `meta.audiobook`.
- The player is a plain `<audio>` on the file route (byte ranges), the next chapter from
  `ended`, Media Session where present. Place: `outpost.audiobooks.places`.
- Module: `apps/server/src/modules/audiobooks/`; shelf data `catalog/audiobooks.json`;
  web `apps/web/src/features/audiobooks/`.

## PDFs made in Outpost

- Every paper but the printed map page is laid out with the print kit
  ([printed-pages.md](printed-pages.md)): pdfmake, Atkinson Hyperlegible Next, and Noto
  fallbacks for other scripts, Arabic and Hebrew in drawn order.
- The map page keeps its own writer, `apps/web/src/lib/pdf/pdf.ts`
  (Helvetica and Courier, not embedded), to place its picture at exact scale. Its words
  are text in rendering mode 3 (`map-words.ts`); other scripts are drawn by
  `lettering.ts` at 300 dpi, with the words in an invisible Type 3 font with a ToUnicode
  map.
- **Add to library** posts to `POST /api/documents` with `title` and `source`; category
  choice in `outpost.library.madeCategory`.
- The rule that every PDF goes through the shared actions: `apps/web/src/lib/made-pdf-rule.test.ts`.
- Actions: `apps/web/src/lib/pdf/` (`made-pdf.ts`, `pdf-actions.tsx`).

## EPUB reader

- `apps/server/src/modules/documents/epub-package.ts` (container, package, spine,
  contents, DRM detection by `META-INF/rights.xml`, `license.lcpl`, `sinf.xml` or a
  non-font `encryption.xml`), `epub-view.ts` (XHTML to `MarkdownBlock` via parse5),
  `epub-reader.ts` (routes, limits; nothing unpacked to disk; 16 books' metadata cached).
- Chapter address `?chapter=N#h-<id>`; ids normalised by `anchorId`. Parsing is
  synchronous, one chapter at a time.

## Learning progress

- Tables `learning_pages`, `learning_days`, `learning_topics`. Writes are capped to the
  time since the last write plus five seconds, two minutes at most.
- The Kiwix proxy's `BRIDGE` script (`apps/server/src/modules/kiwix/proxy.ts`) posts
  video ends and same-archive links (up to 600) to the reader; the sandbox is unchanged.
  A topic's lessons are its links less the archive's first page's links.
- Code: `apps/server/src/modules/learning/`, `apps/web/src/features/learning/`; test
  archive `apps/server/test/course-archive.ts`.
