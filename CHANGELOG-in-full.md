# Changelog in full: everything written before 0.1.0

This is the Unreleased section of [CHANGELOG.md](CHANGELOG.md) as it stood on 20 December 2026, moved here byte for byte: every entry as it was written while the work was done.
It is not edited further, except to append at the end; the release notes people read are the shorter ones in CHANGELOG.md.

Everything below is the first version of Outpost. It will be released as 0.1.0. What has
not yet been tried is listed in [docs/testing-status.md](docs/testing-status.md).

### Added

- **Library: highlight words on pages of reference collections** (Wikipedia and the like),
  with a note, from the reader. They are listed for the page and the collection, found by
  search, copied to Notes, and kept when a collection is updated or removed and added
  again; a passage whose words are gone from the page stays listed but is not marked. Any
  highlight has one address (`/library/highlights/…`). Not yet tried in a real browser.
- **Household book: a map for each journey.** Each place you would go to has a page with
  the straight line from home drawn on the offline map installed on the device, home and
  the place named and each night's stop numbered, on A4 and US Letter. Where no offline map
  covers the journey the page says so, with how to get one, and prints the drawing of the
  line instead. Nothing is fetched from the internet.
- **Portable drives: place names and routes.** Place names (the world's towns, or a
  country's GeoNames list) and OS Open Names can be got for a drive without holding them at
  home, and are read into the drive's own database; routes held here travel when ticked, so
  the drive plans a drive with no connection. Hills and heights are ticked area by area;
  something whose size could not be checked can be left out with one press. Not yet tried
  against the real sources or a real USB drive.
- **Portable drives: highlights and earlier versions of pages travel, and come home.**
  Highlights and versions made on the drive come home with a merge, counted in the preview,
  listed in the record and undone with it; nothing at home is removed for them, and a note
  changed on both sides keeps both. Words since removed from a page are therefore on the
  drive in its earlier versions ([docs/portable.md](docs/portable.md) says how to clear them).
- **Learning: collections not started are grouped by category,** and videos watched are
  counted apart from pages marked done, on screen and on the paper record.
- **Maps: the estimated radio range from a point counts and lists the repeaters held that
  stand inside it,** from the range already drawn.
- **Raspberry Pi installer: `--decoders --no-readsb`** installs Dire Wolf and the switch
  service without running readsb's install script; the help, the docs and Settings →
  Receivers say what that step downloads and runs as root.

- **Walking and cycling: hills in the build.** Where hills and heights are installed for a
  place, building walking and cycling now makes heights from them first (nothing is
  downloaded) and builds the streets with them, so walks and rides prefer gentler ways where
  that costs little. The screen says before you start whether hills will be in the build,
  what making them takes and how much room it needs; Offline maps says "Hills are in this
  build" or "Hills are not in this build". Without hills and heights a build is exactly as
  before. The streets service must be rebuilt once for this (`docker compose --profile
  routes up -d --build valhalla`); until it is, Outpost builds without hills and says so.
  Not yet run against a real Valhalla or measured on a Raspberry Pi.
- **Catalogue: four documents on keeping fish without canning**: *Smoking Fish at Home
  Safely* (Pacific Northwest Extension, PNW 238), the US Fish and Wildlife Service's *Home
  Preservation of Fishery Products* (1945), NOAA's *Sportsman's Guide to Handling, Smoking,
  and Preserving Coho Salmon* (1973) and the FAO's *Guide to Small Scale Trout Processing
  Methods*. The two older ones say they predate today's food safety advice.
- **Tools → Power: the Xiegu G90** has its own entry, from the manual on Xiegu's own site.
  The Quansheng UV-K5 is still left out, and the help page says what its maker publishes.
- **Development: checks on every pull request.** GitHub Actions runs lint, typecheck,
  catalogue validation, the link checker, the Raspberry Pi script checks, `pnpm audit` and
  the server and web unit suites in strict mode; Dependabot also watches the Valhalla image,
  the images in `compose.yaml` and the workflow's actions. `pnpm check:links`, `pnpm
  check:pi` and `pnpm check:pi:helpers` run the same checks by hand. `AGENTS.md` is the one
  instructions file for coding agents, with `CLAUDE.md` a link to it.
- **Tests: gates, strict mode and guards.** Tests that need something a machine may lack
  (VOACAP's coefficients, the embedding model, openssl, curl, bash, the P.533 engine,
  Valhalla) go through named gates; a run ends by saying how many tests each closed gate
  skipped, and `OUTPOST_TEST_STRICT=1` makes them fail instead (on a fresh clone 167 HF
  engine tests were being skipped without a word). The model's look-up tools are tested with
  two households; a guard fails when a table with a `household_id` column is not in the
  lists that removing a household works from; the web suite fails if it finds no tests.

- **Portable drives: get maps for the drive only.** The wizard's "Also get for this drive"
  step now offers the map of any ready-made country or area that is not held at home, and
  its hills and heights. Type a name, tick it, and press **Check size**: Outpost asks the
  map source how large it is (nothing is downloaded yet) and counts it in the total and in
  the drive's free-space and FAT32 checks. When the drive is written, the map is cut
  straight onto it and nothing is kept at home; it can be paused or cancelled, continues
  after a lost connection, a restart or a pulled drive, and a map that fails is named
  while the rest of the drive is finished. Place names, nearby places, routes, walking and
  cycling and satellite pictures still cannot be got for a drive;
  [docs/portable.md](docs/portable.md) says why.
- Keeping in touch can link a radio plan: a **Radio channel** step may choose one of the
  communication plans kept under **Radio → Communication plans**, with **Open** beside it,
  for which band to try at which hour. It adds to the step and replaces nothing: when and
  how to call stay the household's own words. Nothing needs it: a household with no radio
  step is not asked, and with no radio plan kept the step says so in one line. The plan is
  linked, not copied, so a renamed plan is shown and printed under its new name. If it is
  deleted, the step keeps its words and says the plan was removed, with **Clear the link**
  or another plan to choose. On paper the step is followed by the plan's name, its
  stations, its bands and where to find it ("in Outpost under Radio › Communication plans",
  or "under Radio plans in this book" when the household book has it); the radio plan's
  part of the book lists the situations that name it. Grab cards are unchanged.
- Street names from OpenStreetMap: every named street in a country's source file can be read
  into place search, so a street that OS Open Names or GeoNames lacks can be found by name.
  This includes streets outside Great Britain and the street of an address typed with its
  postcode. It is a tick under **Map** in Add a place, ticked with **Routes**, with its size
  in the database shown before anything starts. Countries held already get **Add street
  names** on their row; nothing is read on upgrade. There is one row for each street in each
  town or village. Named paths are said to be paths. A street OS Open Names has too is shown
  once, as OS's, and results are credited "© OpenStreetMap contributors". Street names are read
  again with the routes from a newer file. **Remove…** on their line removes them alone, and
  removing the country removes them too. Street names only, with no house numbers.

#### Foundation

- One Node 24 server (TypeScript, Fastify) serving the web app and an HTTP API from one
  SQLite database and a set of folders; migrations applied at start.
- A background job queue in the database: named queues with limits, pause, resume,
  cancel, retries with growing pauses, and jobs that survive a restart. Neither an
  orderly stop nor a power cut uses up one of a job's attempts; a job that was running
  when the server died three times in a row is not started again, with a note to resume
  it, so that one which takes the server down cannot do so on every start.
- Pausing, resuming or cancelling a task follows the rule for starting it: a task that
  only the computer Outpost runs on may start (erasing everything, deleting several of
  your own files at once, fetching or installing an update, reclaiming space in the
  database, including a clean-up's compacting step, and a scan of the network when it
  is kept to that computer) can only be
  paused, resumed or cancelled there, with the same message.
- Work that needs a lot of memory (reading a country file or nearby places, building
  routes, search by meaning, reading a PDF or an EPUB, OCR) does not start beside other
  such work while memory is low: less than 1 GB free, or under a container's limit less
  than 35% of it. It waits, with "Waiting for memory: … is running" on **Downloads and
  tasks**, and starts when the other ends or memory comes back, the one that has waited
  longest first. A note's text is read at once. A walking and cycling build, which runs
  in the streets service's own container, counts as such work while the service builds,
  so that building routes or reading a country file does not start beside it when memory
  is low.
- One Outpost to a data folder: a second server started on a folder in use stops before
  it opens anything there, with "Outpost is already running with this data folder" and
  the address of the one running, and a non-zero exit. A portable drive's launcher
  started twice opens the running one in the browser instead, once it answers; while the
  first is still starting it waits for it, then says "Outpost is starting in the other
  window". The lock is the operating system's and goes with the process, so a crash or
  power cut does not leave Outpost refusing to start. When the lock is held but no Outpost
  answers, Outpost says another process holds the folder, perhaps in another container or
  on another computer, and to stop that one; it deletes nothing.
- Small files of Outpost's own (the record of the last update, the reference reader's
  token, the downloaded solar-cycle table, the VOACAP coefficients' record) are written
  under a temporary name, handed to the disk and renamed into place, so a power cut
  leaves the old file or the new, never part of one.
- Live updates to the browser over one server-sent-events stream.
- An orderly stop on SIGTERM or SIGINT: stop accepting, end live streams, give requests
  three seconds, stop jobs so they resume, close the database; exit anyway after eight
  seconds, inside Docker's ten.
- A web app (React, Vite, Tailwind) with light and dark themes, a keyboard command
  palette, and layouts from phone width up.
- The 24-hour or 12-hour clock, chosen under **Settings → Appearance → Clock** and kept
  in the browser; UTC is always 24-hour.
- Every screen reachable from the navigation on any screen size, from one description
  that draws the sidebar, the phone's More sheet, the quick search and the shortcuts.
  Child screens sit indented under their parent; a test fails if a route is in no list.
  At 200% text on a desktop a child's name wraps inside the sidebar; "How search works"
  kept to one line and scrolled the whole sidebar sideways.
- Drop-downs, menus and popovers opened inside a dialog are drawn above it.
- `THIRD-PARTY-LICENSES.txt` in the packaged app and the Docker image.

#### Contacts

- A Contacts screen: names, labelled numbers, emails, addresses, notes, tags, an
  emergency mark that lists those first, a callsign with frequencies, and links to a
  saved place and to notes.
- Found as you type by name, number, place, tag or callsign; call, text, email and copy
  in one touch; a large-type view; a printable emergency sheet of marked contacts.
- vCard import (2.1, 3.0, 4.0) from a file or the phone's picker (Chrome on Android over
  HTTPS), previewed first, with likely duplicates merged, replaced or added only when
  chosen; photos left out. Export as vCard 3.0 or 4.0.
- A read-only CardDAV address book for phones, off until turned on.
- A label such as "constructor" or "__proto__" no longer breaks listing or export.
- Contacts are in backups, search, "erase everything" and portable drives (`0007_contacts`).
- The field to find a contact is first on the list; who can read the contacts is said
  under the list.

#### Storage

- Storage locations on any mounted folder (internal disks, external drives, network
  shares, Docker volumes) inside storage roots set at start-up.
- Locations recognised by a marker file, so a drive is known at a new path and a
  different drive at the old path is not mistaken for it.
- Disconnected drives reported plainly; nothing is removed while a drive is away.
- Usage by kind of content, and a free-space check with a reserve before every download,
  upload and move.
- Moving a collection, all documents or a selection of documents to another location:
  copied, read back and checked against checksums before the original is deleted.
  Checking a collection against its checksum.
- **Storage → Manage and clean up**: space by kind and location; every collection and
  document in one sortable list to remove or move; leftovers cleared only when chosen;
  and three clean-ups (remove downloaded content, rebuild search data, erase everything).
- "Erase everything" needs a typed phrase, offers a backup first, and runs only on the
  computer Outpost runs on unless `OUTPOST_ALLOW_REMOTE_ERASE=true`.
- A cancelled job can report what it had done before it stopped.

#### Database

- A Database section on Storage: the SQLite file's place and size, its write-ahead log,
  free space (warning below 256 MB), what is in it, where its bytes go in seven groups,
  the layout and SQLite versions, journal mode and last backup.
- **Check the database** (quick or full integrity check) as a job, from any device.
- **Reclaim unused space** (`VACUUM`) as a job, from the computer Outpost runs on only;
  refused without room or while other work runs, and other writes wait or are refused
  while it runs.

#### Automatic backups

- Scheduled backups (daily or weekly, at a chosen time) to a storage location, off until
  one is chosen. Each is a job that writes a consistent copy, reads it back and checks
  it; a failed one is kept, marked and reported.
- Only the two newest failed backups are kept; a failing schedule retries after one,
  two, four, eight hours, up to a day.
- A disconnected location is skipped, never replaced by another; the backup is made when
  it returns.
- The newest seven scheduled and seven hand-started backups are kept by default; only
  files Outpost can read as its own backups are ever removed.
- Backups listed with date, size, version and check, with **Back up now**, download,
  **Restore this one** and delete.
- Restoring, deleting a stored backup and keeping fewer only on the computer Outpost
  runs on, unless `OUTPOST_ALLOW_REMOTE_ERASE=true`. A restore checks every file against
  the archive's checksums.

#### Document library

- Uploads of PDF, EPUB, Word (.docx), Markdown, text, CSV, JSON, HTML and images: type checked by
  content, duplicates found by checksum, originals kept unchanged.
- Text extracted for search from PDF (by page), EPUB, Word (.docx), Markdown, HTML and
  text, in a worker thread. PDFs are read in pieces as their pages need them, for text and for OCR,
  not loaded whole first; the PDFs being read at once hold at most 512 MB between them,
  and one that would go past that waits, saying so.
- An EPUB reader: contents with cover, the book's table of contents, chapters in order,
  pictures, footnotes, tables and links between chapters, drawn from plain values (never
  the book's HTML). The place reached is kept per device; DRM books are refused; fixed
  layouts, audio, video, MathML and scripts are not supported.
- Markdown documents shown formatted, drawn from plain values and never turned into
  HTML; links to their own headings, and to catalogue entries and book chapters
  (`outpost:entry/<id>/<chapter>`), looked up by the server.
- `mermaid` diagrams and `viz` signal figures in Markdown, drawn as images that follow
  the theme, with a larger view.
- Books as folders of chapters, with contents and previous and next links; chapters are
  found by search.
- Titles, authors, categories, descriptions and tags; a PDF viewer with byte-range
  loading; originals served in a sandbox.
- Optional OCR for scanned PDFs and images (Tesseract in WebAssembly, English built in),
  as a resumable job, off by default; other languages from a data file.
- **Save a web page**: one page fetched, its article kept as a searchable document with
  its address and date, pictures inside the file if asked. Previewed first; nothing is
  crawled or fetched again; saving the same address twice asks.
- A Markdown document shows pictures carried in its own file; any other is described.
- PDFs made in Outpost (map pages, HF predictions and comparisons, coverage maps,
  communication plans, the contacts sheet, sun times) offer the same three actions:
  **Save as PDF**, **Add to library** and, where possible, **Share**. Added files go
  through the normal upload, under "Made in Outpost", with a link back to their source.
  A one-time pad and the contacts sheet ask first. A test fails if a screen makes a PDF
  without these actions.
- Sun times on paper: two weeks, a month or a year of first light, sunrise, noon, sunset,
  last light and day length.
- The PDF writer carries any script as hidden text, so search finds it; names in scripts
  the PDF fonts lack are drawn as pictures.
- An HF prediction as a two-page PDF and as Markdown, with every figure, caveat and
  version; a missing figure is a dash, never a nought.
- A coverage map as a PDF, with its legend, counts per class and the grid in figures.
- A printed map page carries what it shows as hidden text, so search finds the map.

#### Notes

- Nested pages with headings, lists, task lists, quotes, code, tables, images, callouts,
  toggles, page links and document embeds.
- Backlinks, favourites, recent pages, built-in and personal templates, duplication,
  and a trash with restore.
- Attachments with content-checked types; autosave with conflict detection.
- A block editor: slash menu, Markdown shortcuts, selection toolbar, block handles, page
  pickers, a page tree with drag and drop, and a formatting bar above a phone keyboard.
- A page tree that stays quick at thousands of pages.
- Moving pages by touch (press, hold, drag), or with "Move to…", "Move up", "Move down"
  and Alt with an arrow; every move can be undone.
- A block handle for single list items, with what is nested under them.
- Markdown export of a page or the whole workspace, with links and attachments.
- **Filter by name** over the lists on the Notes screen: every page whose name holds the
  words, nested ones too, each with the page it is in; case and accents are not needed.

#### Imports

- Markdown, HTML, text and CSV as pages and PDFs as documents, singly or in a ZIP,
  including Notion's "Markdown & CSV" export, with hierarchy, links, pictures, tags and
  databases rebuilt.
- A plan before anything is written: the page tree, warnings, what will not come across,
  and pages that already exist (skip, copy or replace; hand-written pages are never
  overwritten).
- Each file converted in a process of its own with a minute and 1 GB, so a hostile or
  huge file cannot stall the server.
- Imports can be stopped and continued without duplicates, with a report at the end.
- Code blocks in imported HTML and saved web pages keep their indents and line ends.

#### Search

- Keyword search across documents, notes, collections, catalogue entries, places and
  tracks: phrases, exclusions, prefixes, English word forms, accent-insensitive, with a
  stated fallback from "all words" to "any word".
- Ranking that weights titles, tags and headings; highlighted passages; PDFs open at the
  matching page.
- Articles from reference collections merged in, added below your own results as each
  collection answers, three archives at a time, 8 seconds each and 30 in all, with a
  note naming any left out. Every archive is searched.
- Optional search by meaning, with a resumable index build, vectors per model, and
  export and import of vectors.
- A built-in embedding model (all-MiniLM-L6-v2, Apache-2.0, 8-bit ONNX, 23.7 MB) run in
  WebAssembly, in the packaged app, Docker image and portable drives; it downloads
  nothing at run time. Long passages are read whole, in stretches averaged together.
- Hybrid ranking by reciprocal rank fusion.
- Retrieval endpoints with full provenance and cited context for a language model, and a
  flag for safety-critical sources.
- Search by meaning is one switch, and answers and chat three presses (look for Ollama,
  use the model offered, try it), with everything else under **More options**, a short
  list of suggested small models, and a set-up guide inside Outpost
  (`/help/search-and-answers`).
- Keeping the index up to date waits for someone to build it once, and never restarts a
  build they paused.
- Irregular word forms the stemmer cannot join ("child" and "children", "tooth" and
  "teeth", "bitten" and "bite"), every "-ise" verb spelt "-ize" too, "has" and "have" left
  out like "is", and a question with one word your library does not hold at all finds
  what holds the rest (28 November 2026).
- With search by meaning on, nonsense with a real word in it ("skibidi toilet") no longer
  lists pages found by meaning alone: when nothing holding all the words is itself close in
  meaning, such a page must be plainly close (28 November 2026).
- Quick search shows the answer card the Search screen shows; a medical sheet is found
  only in the households it is listed in, by words, by meaning and in what Answers are
  given; the evaluation grades a first aid document's section on the subject as the answer
  (28 November 2026).
- "Did you mean" never offers another word of the same question: "treat water from a
  stream" is no longer read as "treat water from a treat", and finds what holds the rest
  of it, saying nothing in your library mentions "stream"; nor a word for one search knows
  is spelt right ("get fit" is not "let fit") (29 November 2026).
- A search that found nothing because no page held most of its words shows the closest
  pages, holding two of its words or more, under "No result has every word; showing
  results with some"; and when the library holds nothing on what was asked, the empty
  screen says which words nothing of your own mentions, or nothing in your library once
  every reference collection was searched (29 November 2026).
- A verb with a medical and an everyday sense is read by what the question names beside
  it: "shock the pool" and "how to dress for winter" no longer favour medical sources,
  "set a broken bone" now does (29 November 2026).
- Words that only say what to do ("change", "keep", "put", "up", "went") count for a little
  less than what a question is about: "put on the spare wheel" finds the page on changing
  a tyre before a page that says "put" (29 November 2026).
- "Much" and "many" after "how" are left out like the small words: "how much water to
  stockpile" finds the page on storing water (29 November 2026).
- At Larger and Largest text on a desktop, the kinds of result stay tabs, with their
  counts, while they fit on one line; on a phone or an upright tablet they are one
  **Show** drop-down. Why a result is there goes under where it is from when the two do
  not fit side by side, rather than pushing the page sideways.
- The journey diagram on **How search works** grows with the text as a whole, so its
  words stay inside their boxes at 150% and 200%, up to the width of the column. On a
  320 px phone at 200% there is no more room: it is drawn at the normal size (labels
  12.5 px, some cut short), and the readable alternative is the sections below, each box
  linking to its own, set at the chosen size (screen readers also have the diagram as a
  table).
- A document named with no spaces (a long file name) breaks across lines in the Library
  rather than pushing the page sideways at large text.

#### Answers from your library

- **Answer from my library** on Search: a model you run yourself (Ollama, llama.cpp's
  server, LM Studio) writes a short answer from passages of your documents, notes and
  chapters. Outpost includes and downloads no model; off until set up.
- The answer streams, can be stopped, is headed as generated and names the model. Each
  citation shows its passage; the passages given are listed beneath.
- Grounding checks: answer only from the numbered passages, strike a marker that matches
  none, call out an answer citing nothing, and skip the model when nothing is found. A
  plain "not covered" reply is shown as "Your library does not seem to cover this".
- Medical, first-aid and food-preserving sources get a warning, the source's own words
  and their passages shown open.
- **Settings → Answers from your library**: address, model, a test that names what
  failed, temperature (0.2) and a context budget.
- Questions searched by what they are about; the answer says which words were used.
- *How search works* shows the real prompt and how sources are fenced off.
- Up to five passages chosen one by one by words and meaning together.
- Ollama is asked for a context large enough for the budget, and a prompt too long is
  retried once with fewer passages, saying how many were left out.
- "Loading the model" shown when Ollama says the model is not in memory.
- `OUTPOST_OLLAMA_ADDRESSES` for an Ollama on another port.
- A model server must be on this computer or a private network unless
  `OUTPOST_ALLOW_REMOTE_MODEL_SERVER=true`.
- A fixed set of 45 questions to measure real models, run by hand; the test suites never
  contact a model server.

#### Chat

- **Chat** with a model you run yourself, on the same server and own-network rule as
  answers.
- Conversations kept on the server for every device: rename, find, delete. No accounts,
  so anyone who can open Outpost can read them, and the screen says so.
- Replies stream and finish if the tab closes; Stop, regenerate, edit and resend, copy,
  and save a reply as a page in Notes.
- Replies drawn from plain values: links shown as words, pictures never fetched.
- A model picker from the server's list, remembered per conversation.
- **Use my library**, off by default, answers from your passages with citations; **Ask
  about this** starts a conversation about a document or page.
- Long conversations send the newest exchanges that fit, and show where that begins; a
  turn refused as too long is retried without the earliest messages.
- Plain words for each fault: no server, not answering, no such model, loading, cut off,
  stopped.
- Conversations are removed by "erase everything".

#### Reference collections

- A catalogue in JSON manifests, with a validator: Kiwix archives, official handbooks
  and textbooks fetched as PDFs from their publishers and pinned by size and SHA-256, and
  radio reference sheets and books that ship with Outpost. Downloaded PDFs join the
  library. Second pass on 16 November 2026: 72 more items and three packs (Weather in
  Britain, Coast and sea, Electricity and electronics).
- Radio reference sheets, the Radio Engineering Handbook and fifteen companion guides
  from LogBook73 (MIT), included and added with no connection.
- A catalogue entry can be a bundled book: one file or a folder of chapters.
- Packs: curated sets fetched together, listed first in Explore.
- `docs/sources.md`, a record of every source considered, its licence and use.
- A catalogue refresh that never contacts a publisher about a pinned file, and a
  maintainers' online check that respects crawl delays and no longer trusts a `404` to
  `HEAD` alone.
- A download manager: pause, resume, retry, resumable transfers across mirrors, checksum
  checks, a shared speed limit, a queue forecast and history; a Downloads screen led by
  the plan, and a details page per download.
- ZIM archives read through kiwix-serve behind a sandboxing proxy, with search and title
  suggestions.
- PDFs inside a collection open in the PDF viewer and can be added to the library; a bar
  lists every file a page links to and adds the chosen ones.
- A file a page links to on the internet can be saved through the download manager,
  from public addresses only, and kept only if it is what its name says.
- **Add to library**, **Add all to library** and **Add these** copy documents out of a
  collection as one resumable job, after stating the count, space and place. Documents
  added stay when the collection is removed.
- Document-list collections (openZIM's nautilus, such as the Post Disaster Resource
  Library) shown as a searchable list, read on the server.
- Registering a ZIM archive already on a storage location; updating a collection to a
  newer version.

#### Maps

- Regional extracts cut from a remote PMTiles archive, with the exact size first,
  ready-made regions, custom boxes with edge and corner handles, and optional terrain.
- Installed regions served as one vector map with bundled styles, fonts and icons; a
  configurable map source; importing a `.pmtiles` file.
- Offline place search from GeoNames.
- Satellite imagery from local files: NASA's Blue Marble for the world, and Sentinel-2
  scenes for small areas, fetching only the parts needed, with day, cloud, bytes,
  licence and cost shown first.
- Aerial photographs for small areas in New Zealand (LINZ, CC BY 4.0) and the lower 48
  United States (USDA NAIP, public domain).
- A Maps screen: saved places, routes with elevation profiles, measuring, hill shading,
  a three-position sheet on phones.
- Contour lines traced in the browser from installed terrain.
- Markers, GPX import and export, and coordinates including British National Grid.
- GPX 1.0 and 1.1 read in one pass with stated limits (1,000,000 points, 20,000
  waypoints, 10,000 tracks and routes, 100,000 segments, 20 MB); exports checked against
  the GPX 1.1 schema, with times and 180° east written the way GPX allows.
- Moving a saved place straight from the map, confirmed before it is kept.
- Icons for saved places (sixteen), shown on the map, lists, search and printed maps,
  and written to GPX as Garmin symbols (`0013_place_icons`).
- Sun times (first and last light, sunrise, sunset, noon, day length, nautical twilight,
  moon phase) for any place and date, worked out on the device; a **Sun** tab for the
  centre of the map.
- A cross at the centre of the map wherever something reads it; on a phone the centre is
  the middle of the visible map.
- A card for where you are while following the device.
- Maidenhead locators: a grid, a position's locator, and locators read by search.
- The grey line: day, night and the three twilights over the map for now or any time.
- A line-of-sight check between two points over installed terrain, with the Earth's
  curve and the first Fresnel zone. Geometry, not a coverage prediction.
- **Estimated radio range from here** on any point, shading ground in sight.
- Recording a track as you walk: kept on the device as it arrives, offered back after a
  reload, sent when Outpost is in reach. Runs only while the screen is on.
- **Print or save as PDF** of part of the map (A4, A3 or US Letter, a fixed scale or
  fit), with scale bars, north, a grid of latitude and longitude, credits, optional
  layers, and magnetic north with declination when ticked. Laid out in the sheet on a
  phone. Nothing is sent to the server.
- **Find a route** by name in OpenStreetMap, the one map feature that needs the internet;
  it names the server first and keeps the route's credit.
- On a phone, one layout rule for everything over the map: search on top, tools under it,
  one card at most three fifths of the map, credits on one line with **4 more**.
- On a phone, Maps is a bar, the map and a sheet
  ([maps-redesign.md](docs/development/maps-redesign.md), part 2): **Layers** at the end of
  the search bar (map style, every layer as a switch, what is on the map, **Offline maps**);
  **Where I am** and a named **Tools** under it in place of the column of icons and More;
  the sheet is the Maps list (**Places**, **Routes**, **Sun**, favourites nearest first) in
  place of the tabs; and a saved place, a saved route and a saved road route each open a
  card (Directions, Edit, Move; Show all of it, Details; Plan it again, Details). Directions
  puts Layers and Tools away and keeps presses on the map for itself. In search, your own
  places and routes are listed nearest the centre of the map first.
- On a phone, the map's tools are tasks with a bar and a sheet of their own
  ([maps-redesign.md](docs/development/maps-redesign.md), part 3), as Directions is: the
  task's bar across the top in the spine's colour with ✕ on its leading edge, its sheet at
  the foot, and the search bar, Layers, Tools, the cards of other things and the bar of
  screens put away until ✕. **Measure**: the running total in the bar; **Add centre**,
  **Undo**, **Clear**, **Save as a route** and **Check line of sight** in the sheet. **Line
  of sight**: A and B as rows in the bar with the swap; **Use this point as A** at the cross,
  then the answer and the side view first in the sheet. **Print**: "Print" with the paper
  and scale in the bar, the choices in the sheet, the box on the map between them. **Draw a
  route**: its name (a press renames it, in the bar) and length in the bar; **Undo**,
  **Redo**, **Add centre**, **Details** (raised) and **Done** in the sheet. **Save a place**
  and a place's **Edit**: "Save a place" or the place's name (a press renames it) with
  **Save** in the bar, the name, sun times, note, colour and icon in the sheet with the rest
  behind **More** and **Delete** for a saved place; where a place is, and **Move** on its
  card, are chosen with the cross. A route's and a saved road route's name is renamed by
  pressing it on its Details page: one field and **Save**. **Find in layers**: the field in
  the bar with the records found in rows under it, nearest first, and the chosen record's
  card in the sheet; from the Layers sheet, or from the search bar's last row. **Keep a map
  of…** (Offline maps in the Layers sheet, and the first-use card): Add a place's "Where?"
  with its field in the bar and the places found under it, the other choices (where the map
  is now, home, an area drawn, the whole world, a file) in the sheet, then Add a place's
  steps in the sheet. **Find a route**: the name in the bar with **This map view** /
  **Anywhere** under it; the sheet says first that it asks the internet and whom, then the
  answers and the route chosen. Nothing is asked until **Search**.
- Maps on an iPad and a wide screen ([maps-redesign.md](docs/development/maps-redesign.md),
  part 4). An iPad held upright (768 to 1023 px, a finger) has the phone's bar, map and
  sheet, the sheet a 24rem panel at the leading edge of the map, and every task in that
  form. A wider screen keeps the panel: **Directions** at its head, the From and To rows
  always there and the picker over the panel, planned as soon as both ends are known (the
  old form and its **Plan route** retired) and edited in place, its answer, options, page to
  print and steps under the rows, stops added and taken out where they are; under it the
  Maps list in place of the tab row. The map's buttons are one column with their names under
  their icons (**Layers**, **Tools**, **Where I am**, **North up**, **Zoom in**, **Zoom
  out**), Layers and Tools opening popovers with the phone's lists, in place of the column
  of icons and **More**. Saved road routes are listed in **Routes** on every screen.
- On a phone, Directions' finishing touches
  ([maps-redesign.md](docs/development/maps-redesign.md), part 5): **Recent**, the last eight
  ends chosen, under Where I am and Home before anything is typed, each with ✕ to remove it and **Clear recent** under them;
  kept on the device for each household, never sent anywhere, and a saved place among them
  shown under its name now (left out once deleted). What is found for the end or a stop is
  one list, nearest the start first, a name typed exactly at the top. Save keeps its one
  press, and its "Saved as …" line has **Rename**: one field and **Save**. While a point is
  chosen with the cross (Directions' Choose on the map, a place placed or moved), a press on
  the map brings the cross to the point pressed, gliding unless motion is reduced; a place
  being moved follows it, as it follows the map moved by hand. **Back** (and the edge swipe
  on an iPhone) closes the last thing opened on Maps (the picker, a task, a card, a page of
  the sheet, the Layers, Tools or Nearest sheet) rather than leaving Maps: a thing closed with
  its own ✕ takes its entry with it, Forward brings nothing back, a place with a change not
  saved asks first, and a reload leaves no entry for Back to stop on.
- A route's Details page on a phone no longer scrolls sideways: its elevation profile was
  drawn 320 px wide before it was measured and held the page open at that width (16 px too
  wide at 320, 24 px with the largest text).
- Directions' picker on a phone: **Clear** is a 44 px target, and with the largest text the
  bar grows with its field rather than cutting it and **Back** at the top of the screen.
- Maps loses nothing unasked (the whole-app review of 29 November 2026): a place being added
  or changed is asked about (**Keep editing** / **Discard**) before anything from outside it
  would put it away (a link or quick search to another place, a recording saved, a card
  opened from a list, the map's menu, Draw taken up); **Where I am** pressed in Directions'
  picker is forgotten once another point is chosen or the picker is put away; a household
  switched on another device leaves the map, its view and the task in hand as they were;
  the card a place's form came from comes back only for that form; and Directions' ends,
  stops, way of travelling and options are kept for the tab however it is left (closed,
  Back, a reload, a link away), back when it is opened again, never sent anywhere, with
  **Clear** to start afresh. A place or a route removed on another device while its form is
  open is kept as a new one, and a message says so, rather than Save failing every time.
  Smaller things: Back straight after a tool chosen from Tools puts it down rather than
  leaving Maps; **Use this point** just after a press takes the point pressed; Measure's
  **Save as a route** saves once the route is named; a place's raise handle is 44 px, its sheet no taller for it; and on
  a wide screen Directions or an area to keep offline asks first about a route being drawn.
  A saved place moved with the cross on a phone and not saved is asked about too before a
  link, a saved recording, another screen or a reload takes its place; **Use this point** while the map is still
  gliding to a press takes the point pressed; and a place's form in hand when a phone's
  screen widens is shown in the wide panel's Places.
- Place names, roads and postcodes for Great Britain from OS Open Names (OGL), on a
  press, with postcode search however typed.
- The height of the ground under the pointer or at the centre (`GET /api/maps/height`),
  and **Settings → Appearance → Heights** for metres or feet.
- **Repair the damaged part** of a kept source file that no longer matches its checksum:
  only the damaged stretch is fetched again from Geofabrik with a bounded Range request,
  then the whole file is checked against Geofabrik's checksum; if that fails, or Geofabrik
  sends the whole file instead, the file is left exactly as it was.
- **Routes from your own file**, in **Add a place**: routes built from an OpenStreetMap
  source file (`.osm.pbf`) already in a storage location, by its path. Nothing is
  downloaded and the file is left where it is; a link to a file outside every storage
  location is not followed.

#### Reference layers for the map

- A **Layers** tab: published data over the map, each layer on its own switch, a legend
  that tells published, historical and unverified records apart without colour,
  population density, filters and a search by name. A record shows its publisher,
  dates, licence and accuracy.
- Sources fetched only on a press after the size is shown: Natural Earth, OurAirports,
  OpenStreetMap (by Overpass or a Geofabrik extract), Wikidata, WorldPop and
  Switzerland's emergency meeting points; others linked, with why.
- Imports of CSV places, GeoJSON features, historical records and country figures, with
  British National Grid, Swiss and Web Mercator coordinates converted.
- A spatial store in SQLite (R*Tree, full-text names; 0016) that keeps both sources of a
  duplicate and keeps records while a pack's drive is away.
- Flood zones for England (Environment Agency Flood Map for Planning, OGL), for the area
  on screen, with the Agency's own caveat.
- **Food and supplies**: shops, markets, food banks, water, fuel and pharmacies from
  OpenStreetMap, plus the Food Standards Agency's registered shops in the UK; the
  nearest of each kind offline; a whole region from Geofabrik in one download.
- Airport radio frequencies from OurAirports on each airport's card, marked not for
  navigation.

#### Repeaters

- A repeater database of your own, used offline; Outpost ships none. Imported from the
  RSGB ETCC's lists, CHIRP, the WIA, Hearham, Outpost's own export or any CSV or JSON,
  previewed first, or entered by hand.
- Sources by country on the Repeaters screen: fetched once on **Get the list** where
  allowed (IRTS, Hearham), steps to get it by hand otherwise, or why there is none.
  Outpost scrapes no page and gets round no sign-in. Sources are declared in
  `catalog/repeater-sources.json`.
- Duplicates found on import and by **Find duplicates**, merged only by choice and never
  deleted; an update leaves your changes alone unless told otherwise.
- Filters by band, mode and distance with bearing; repeaters on the map, handed to line
  of sight, and found by the search across everything.
- On a phone, the filters past **Find** and **Measure from** are under **More filters**,
  so the list is not 650 px down the screen.
- Export as CHIRP CSV (check before transmitting) and Outpost's own CSV.
- Each entry shows its source and the date of its data.
- Frequencies read in the unit their column names, bands up to 250 GHz.
- **Estimated range** for a repeater: line of sight over terrain out to 100 km, for a
  handheld, car or roof aerial, or the smooth-Earth horizon without terrain; several
  ranges at once, each labelled.

#### HF propagation

- An HF planner under **Radio**: reliability, signal-to-noise, MUF, FOT, HPF and LUF,
  hops and take-off angle for every band from 80 m to 10 m and four modes, with NVIS
  working shown apart.
- Predictions from VOACAP in WebAssembly, in a worker with no file access; nothing is
  predicted without the engine and its data.
- Every answer names the source of its sunspot number and is never called live.
- Radio and antenna profiles, generic antennas, and predictions saved by name.
- The engine's data listed with versions and checksums; a newer solar cycle table
  fetched on request.
- Charts readable by keyboard and screen reader.
- Places chosen on the offline map.
- End-fed half-wave wires of a stated length, and sloping wires, run as VOACAP's own
  models; bands a model cannot cover are marked **Not modelled**, never 0%, and long
  wires are labelled approximate. The old "End-fed half-wave, horizontal at 6 m" is
  renamed "…recut for every band…" (0018).
- Portable presets: a 20 m end-fed wire sloping or level, and the SPOOLTENNA.
- **HF coverage**: the engine run for every cell of a grid over the map view, drawn as a
  layer, with no smoothing; up to 2,304 cells; maps saved and reopened.
- **Communication plans**: stations, hours and bands, each pair both ways, with primary
  and alternate bands chosen by a stated rule; PDF and Markdown.
- **Contact log**: contacts typed or imported from ADIF 3.1.8 (large files as a job, all
  or nothing), set beside the predictions as counts. **Edit** puts an entry right in
  place; one from a file still goes back with it.
- **Compare with a second model (ITU P.533)**: optional, built on your computer from the
  ITU's source by **Build the P.533 engine**, with its 137 MB of maps downloaded on
  request; nothing of the ITU's ships with Outpost.
- VOACAP's coefficient files are no longer shipped (the source says "All rights
  reserved"): one checked download from the planner or at set-up
  (`scripts/fetch-voacap-data.mjs`, run by `deploy/pi/install.sh`).

#### Morse trainer (Radio)

- **Radio → Morse trainer**: 40 Koch lessons, callsign, word and phrase drills, a send
  trainer for straight key, paddles and bug with timing coaching, practice contacts, an
  On the air call for the Reverse Beacon Network (nothing is asked of it), a code chart,
  and progress by lesson and character.
- Thumb-sized keys on screen, keyboard and mouse keying, and wired keys and game
  controllers where the browser allows.
- One household record of progress (`0026_morse_trainer`).

#### Games

- **Games**: Allotment, Solitaire, Peg solitaire, Sudoku, Draughts and Pairs, drawn in
  code and playable by touch, mouse and keyboard with spoken names.
- Steading's choice of land uses the app's own radios, which grow with the text.
- **Allotment**: one shared plot; crops grow only in their real British months and in
  moist beds; rain worked out from the date; nothing withers or is lost.
- Allotment, 17 November 2026: crops wait rather than wither; water lasts 12 hours, plus
  rain by date and a water butt; broad beans, garlic, onions and kale added for winter.
  Version 1 plots are read into version 2 with nothing lost.
- Solitaire (draw one or three), Peg solitaire (33 holes), Sudoku with one answer each,
  Draughts against the computer or two players, and Pairs.
- Each game's tally in one table (`0027_games`); a game in progress stays on its device.
- **Fishing**: fresh water and the sea in any region, at places made from a seed (a lake, a
  river, a reef, the open sea …) and found again by number; float, ledger, fly, lure,
  shore, boat, trolling and ice fishing, each with its own twist; rods, lines, hooks and
  baits that change what bites and how it fights; a tension gauge in words; and a catch log
  of every fish in the list, with a page of sourced facts for each. Only the log is kept,
  in the browser; Reset the log clears it after asking.
- Fishing, 6 December 2026: a visit to a place is a session, and arriving asks "How long have
  you got?": Quick, Unhurried (waits of a few minutes) or Patient (tens of minutes to hours),
  the last choice first, shown beside the place's name, until **Pack up**. At the long paces a
  still bait waits on the wall clock through a hidden tab, a locked phone or a reload, and on
  return a fish is on and waiting, or it went with the bait, said kindly. Up to three rods out
  at once, chosen with a row of buttons or the arrow keys, one fish played at a time. **Calm
  fights**, a setting, makes striking and playing gentler. **Past visits** (place, pace, date
  and catches, the last 100) are now kept beside the catch log, and **Reset…** offers either or
  both. For learning: when to use each kind of fishing and piece of tackle, why fish hold at
  each spot, when each fish bites in the game, whether it is eaten (with plain safety notes)
  and its kcal per 100 g from USDA FoodData Central for 56 species, with conservation said
  apart, and a button to search this Outpost's library for it. One tab fishes a visit at a
  time, and a fish is never counted twice. No notifications, as a locked phone cannot be woken without a
  push service.
- Fishing: a fish's page always says that its safety notes are not a complete list, or, for a
  fish with none, that no note does not mean it is safe to eat, so check local advice before
  eating a fish you have caught. The notes are given by genus and family as their sources
  (US FDA, the Queensland Government, Japan's health ministry) name them, and listed with those
  sources.
- Fishing: **Go back** to a past visit's place while a visit is in progress asks first ("Pack up
  here and go there?"), and says whether the visit here is kept; it cannot be pressed mid-fight.
- Fishing: when the catch log, past visits or the visit in progress cannot be saved on this
  device (storage full or blocked), the page says so, keeps them, and tries again until they are
  saved.

#### Frequencies to listen to (Radio)

- **Radio → Frequencies to listen to**: time, news, emergency broadcasts, weather,
  distress and calling channels, emergency nets and licence-free channels, by kind and
  country, each with the page and date it was checked against; nothing fetched.
- Time signals in detail, with how to set a clock by ear.
- Filters by kind, country, band and "a set like mine"; expired schedules shown so; a
  PDF of the list. Shortwave from further away is listed under the chosen country.
- A data test that fails on an entry with no source, date or valid frequency.

#### Supplies (Preparedness)

- **Preparedness → Supplies**: food, water, fuel, medicine, batteries and equipment, with
  quantity, place and dates (use-by and best before treated differently), made for a
  phone.
- How many days the food and water last, from named official figures you can change,
  what runs out first and what to use first.
- A shopping list in whole packs, ticked off into stock, as a PDF or text.
- A barcode scanner (typed, photo, or live camera on a secure page), looking nothing up.
- CSV in and out; `GET /api/supplies/outlook` for other screens (0016).
- Food energy by name from USDA FoodData Central (public domain, shipped, offline), and
  **Give them their energy** for foods not yet counted.

#### Weather and hazards (Preparedness)

- **Preparedness → Weather and hazards**: forecasts, warnings, flood warnings, and
  climate and sunshine averages for saved places, kept for reading offline, each with
  its source, fetch time and period, and its age in words.
- Fetched only on **Update now** or when opening the screen if ticked.
- Sources: Open-Meteo, the Met Office's warnings, the Environment Agency, NASA POWER and
  PVGIS; positions rounded to two decimals.
- A barometer log with sea-level reduction, a chart and the Met Office's tendency words;
  readings from CSV.
- **River and sea levels** (England): nearby stations with level, datum, typical range
  and trend, and three days per station.
- One meaning of "home": the saved place with the home icon (`0021_weather`).
- `GET /api/weather/home-warnings` gives other screens the warnings for home.

#### Emergency plans (Preparedness)

- **Preparedness → Emergency plans** from templates whose steps quote dated official
  sources whose terms allow it (Be Ready, GOV.UK, the Environment Agency, the Met
  Office, Ofcom), or blank; others are pointed to, never quoted.
- Steps, people, places, communication, supplies against the inventory, power and notes.
- "Use now": steps to tick, numbers and places in large type; reviews on a schedule.
- Wallet cards, a fridge sheet and a grab list to print (0018).
- A warning held for the home place is shown on the plans; a contact or place deleted
  since is shown as missing.

#### Nuclear preparedness

- **Preparedness → Nuclear preparedness**: an educational effects simulator over the
  offline map, from Glasstone and Dolan (1977), each figure cited and rounded to two
  significant figures; parameters outside the model refused (`0018_nuclear_scenarios`).
- Rings told apart by line style as well as colour; saved places measured in words;
  scenarios saved, compared and written out as PDF or Markdown.
- The reference layers in the workspace, a Records tab, people inside each ring from
  WorldPop (rounded, not a prediction of harm), radiation emergency plans, up to six
  scenarios at once (`0024_nuclear_scenario_sets`), a hue per effect, a labelled wind
  field, and maps in the PDF.

#### On a phone, out of reach of the server

- A service worker and manifest, so the app opens out of reach and can go on the Home
  Screen (HTTPS needed).
- **Keep on this phone** for notes, routes, saved places, a map area and an emergency
  plan; **On this phone** lists what is kept.
- Out of reach the app is read-only and says so; kept pages can be edited and sync back,
  asking when both sides changed; plan ticks merge.
- A kept map area refreshes without leaving a hole.

#### Encryption

- An **Encryption** screen: OpenPGP keys (Curve25519 or RSA 4096), text and files up to
  537 MB, in the browser and compatible with GnuPG, needing HTTPS or the computer itself.
- Private keys kept only in passphrase-protected form, in the browser or on Outpost.
- Encrypted pages of notes, saved only after decrypting back to the same page, with the
  old text erased from the index and database file.
- Ciphers by hand (Caesar, ROT13, Vigenère, Playfair, rail fence, columnar, one-time
  pad), with pads and a Vigenère square to print or save as PDF.
- Print buttons that are left out, or say what to do, where a browser cannot print.

#### Portable drives

- A standalone Outpost written to a removable drive: the app, checked Node runtimes,
  launchers for macOS, Windows and Linux, a narrowed database and chosen content; the
  collection reader for macOS and Linux; updated in place. Books from Calibre keep their
  covers on the drive.
- **Also get for this drive**: a wizard step listing catalogue items not held at home
  (reference collections and files), grouped and sized as in Explore. Ticked items are
  downloaded straight onto the drive while it is written, resumably from a partial file
  on the drive, and recorded only in the drive's database; home keeps nothing of them.
  The drive's free space and FAT32's 4 GB limit are checked first; one item failing
  leaves the rest of the drive usable; an update keeps what was got before.
- A catalogue download, at home or for a drive, is held to the catalogue's size: a server
  that offers or sends more is stopped, and free space is checked again when a server says
  a file is larger than was known.
- With contacts left off, the wizard says that plans are included as written, with any
  names and numbers typed into them.
- **Storage → Bring back changes from a drive**: a preview by kind, conflicts kept both
  ways unless chosen, nothing removed at home unless ticked, as a stoppable, undoable
  job that only reads the drive. A drive records what each item was when written.

#### Backup

- One-file backup of the database, attachments and extracted text, and a staged restore
  checked before it is applied, keeping what it replaces. The restart that applies it
  follows the same local-only rule.
- Backups protected with a passphrase (**Settings → Backup**), encrypted to a public key;
  Outpost keeps nothing that opens them; damaged files are told from a wrong passphrase.

#### Tools: Power and batteries

- Calculators: battery runtime, solar output and charge time, cable size and voltage
  drop, batteries in series and parallel, generator fuel, Ohm's law, resistor colours,
  resistor networks, LED resistors and dividers; each states its formula and source.
- Power plans: battery bank, loads (radios by duty cycle, a Pi, AC through an inverter,
  USB through a converter), solar by month and charging, worked into runtime, autonomy,
  break-even solar and hourly charge, saved on the server (`0016_power_plans`), compared
  and printed.
- A plan's solar section chooses its place and fetches PVGIS sun hours on a press.
- A library of common devices with makers' published figures and sources; your own
  devices kept on the server (`0025_power_devices`).

#### Security

- Local-only by default; sharing with the network is a start-up setting
  (`OUTPOST_LAN_ACCESS`), and the server will not listen on a reachable address without it.
- No accounts: everyone who can reach Outpost can do everything.
- Cross-site request protection (custom header and same origin), a Host allow-list, and
  a strict Content Security Policy.
- A guarded download client that refuses private addresses and keeps catalogue downloads
  to their listed hosts.
- Limits on archive extraction; imported Markdown and HTML sanitised into a fixed model.
- A strict GPX reader of Outpost's own, in a worker, that never reads a DOCTYPE.
- Run from source, one V8 optimisation is turned off after a crash with two workers
  starting at once.
- Saved web pages fetched through the guarded client, read under limits in a worker, and
  kept as Markdown; pages drawn by script are refused.
- No telemetry and no outbound request unless a person asks.
- Model answers: questions go only to the configured server, sources fenced as data,
  answers drawn as words.
- Optional HTTPS on the home network (port 8443) with an authority Outpost makes for
  itself, or a certificate of your own (Settings, or `tls/own`, renewed without a
  restart), with steps to trust it on each system.
- The computer Outpost runs on is recognised at its own network address as well as
  `localhost` (not in a container; `OUTPOST_OWN_ADDRESS_IS_LOCAL=false` turns it off).
- A key may be given over plain HTTP only after a warning and an explicit tick.
- An optional household PIN for changes (**Settings → Who can use this library**), with
  wrong tries limited per address; `OUTPOST_FORGET_PIN` starts without one.

#### Tools

- **Solar clock**: the sun's position, sundial time and solar noon; recovering clock time
  from a shadow or a sea sunrise with an error range; making a sundial and a nocturnal
  with template PDFs. Stars for the northern hemisphere only.
- **QR codes** from text, Wi-Fi, a contact, a number, an email or a place, made in the
  browser, as PNG, SVG or a printed sheet.
- **Devices on this network**: what answers on the computer's private networks, with
  names and makers, one ping and two ports per address, no port scanning (0016);
  `OUTPOST_NETWORK_SCAN_LOCAL_ONLY=true` limits scans to the computer itself.
- Calculators for **Water**, **Outdoors**, **Radio**, **Building** and **Cooking**, each
  with units, a sentence answer, its formula and dated source, and **Copy** and **Save
  as a page**.
- **Compass**: magnetic north from the World Magnetic Model 2025 (to the end of 2029),
  grid north, conversions, and a live compass on phones over HTTPS; the map's centre
  card gives the declination.

#### Deployment

- A Dockerfile for `linux/amd64` and `linux/arm64`, and a Compose stack that builds
  `outpost:local` with a kiwix-serve sidecar.
- A packaged app that needs only Node.
- Raspberry Pi scripts in `deploy/pi/`: `install.sh` (Docker, `--lan`, `--https`,
  `--sudo`), `hotspot.sh` for a Wi-Fi network of the Pi's own, and `nas-share.sh` to
  connect an SMB share.
- **Settings → Server status**: storage, database, last backup, card wear, memory,
  temperature, power, clock and jobs in words.
- The server's clock checked against the browser's and set from it
  (`OUTPOST_ALLOW_REMOTE_CLOCK` for other devices).
- `install.sh --lan` announces the Pi as `outpost.local`.
- `/metrics` for Prometheus (`OUTPOST_METRICS`, private networks only) and a Grafana
  dashboard.
- Local checks: lint, types, tests, catalogue validation, and browser tests against the
  packaged app with the internet blocked.

#### Messages

- **Messages**, a household board on the home network: messages, check-ins with an
  optional position, and files for another device. No accounts or push notifications
  (`0028_board`). **Settings → Message board** sets how long files are kept.
- **Mesh radio**: the board reaches a LoRa radio running Meshtastic (MQTT, with Outpost
  as broker or another) or MeshCore (USB or network), set up only on the computer
  Outpost runs on.

#### Library

- **Audiobooks** from a zip or audio files, played from the server with speed, skips,
  lock-screen controls and place kept per device; **Explore → Audiobooks** links to 15
  public-domain LibriVox recordings, never fetched by Outpost.
- **Learning progress** in reference archives per learner (pages, time, done), kept
  through updates, listed under **Library → Learning** and printable
  (`0029_learning_progress`).
- **Import from Calibre** under Library: copy the books or use them in place; the Calibre
  folder is only read. Search and the library's list find a book by its series.
- **Word documents** (.docx) in the library: words, headings, lists and tables read for
  search and shown as text, pictures left out; hidden, deleted and moved-away text and
  comments are not read. A document of up to 512 kB of XML a part is read with mammoth
  1.13.0 (BSD-2-Clause), measured at under 200 MB at that size; a larger one (or one
  mammoth cannot read) is read by Outpost itself a piece at a time (under 200 MB measured,
  structure counted as words, nesting limited), as text with its headings, a
  table a row to a line, and the first 4 million characters kept. The archive is read only
  through Outpost's own zip reader, each part's size taken from a budget before it is read,
  so a zip bomb is read in bounded memory or refused. A damaged file says so plainly.
  Calibre books with only a .docx are now brought in.

#### Catalogue additions (17 November 2026)

- Eight CDC sheets and seven FEMA guides, the NIOSH Pocket Guide, and 66 more
  publications (UK emergency plans, US DOE handbooks, Forest Service manuals, NPS
  Preservation Briefs, the ICRC's *War Surgery*, OpenStax, NASA histories).
- 18 more Kiwix archives, kept by the owner's decision although Kiwix's `robots.txt`
  disallows every client: Outpost fetches only when a person presses Download.
- Three Ordnance Survey map-reading guides added and taken out on 16 November by the
  owner's decision: not openly licensed, and a portable drive could copy them.
- Five new packs, making 22, and a "Literature and reading" category.

#### Help

- **Help**: every documentation page inside the app, grouped, offline, and found by the
  quick search.
- **Which model**: seven models compared on a Mac for answers and looking things up.
- Map and radio quick starts for whoever did not set Outpost up.
- The map and search guides in smaller parts: the Maps screen, map data, styles and
  layers, places and coordinates, reach, walking and cycling, and sun and radio; search,
  ranking, reference collections, OCR and search by meaning, each a guide of its own.
  **How search by meaning works** is listed under Help too.

#### Chat: tools a model can use, and MCP

- **Looking things up in Outpost**: Chat can let a model read places, layers, supplies,
  plans, weather, sun and compass, radio, the catalogue and the library, citing where
  each fact came from. Read only, off by default, by area; contacts, keys, encrypted
  pages and board files are never readable.
- An MCP endpoint, `/mcp`, with the same tools, off by default and switched on only at
  the computer Outpost runs on.

#### For contributors

- `e2e/tools/idle-cost.mjs` measures a screen's cost at rest.
- The catalogue's online check takes `--skip-host` and leaves Kiwix alone unless
  `--include-kiwix`.
- A test that fails when a screen breaks the rules in `docs/development/web-screens.md`.
- `apps/server/test/eval/tools-eval.ts` and `scripts/write-which-model.mjs` for model
  trials.
- README screenshots made from demonstration data, and `scripts/check-readme-links.mjs`.
  Retaken after the Maps redesign (Directions at the head of the map's panel, the Maps list
  under it), with one of Fishing added.
- `docs/development/pi-only-review.md`: what works on a Raspberry Pi alone, what is
  unmeasured or risky there, and a checklist of what to measure on the Pi.

### Raspberry Pi, first run on real hardware (17 November 2026)

- `install.sh` built and started Outpost on a Raspberry Pi 5 in about three minutes. It
  now says when `docker` is a rootless one (`--sudo` uses the system's), warns that
  memory limits are off on Raspberry Pi OS, and leaves Docker's networks out of the
  addresses it prints.
- `nas-share.sh`, new, tried against a Synology NAS.
- Follow-ups from that install: **Storage → Connect a share** in Docker leads with the
  `nas-share.sh` line filled in from the form; the restore, passphrase, keeping-fewer and
  erasing notices, and the clock's, say how to open Outpost as the Pi with
  `on-this-pi.sh`; **Settings → Who can use this library** shows the address for phones
  with a QR code made in the browser; Settings' **Set-up guide** is now **Search and chat
  set-up**, beside a new **Raspberry Pi set-up**; a guide opened at a heading stays on it
  while the page settles.
- **Tasks say what they count**: looking through an import counts files then pages,
  reading and bringing in a Calibre library books, and a map layer read from a file its
  bytes or the population grid's tiles, so a task reads "3 of 12 files", not a bare
  number. The downloads plan lists the tasks alongside, each with when it should finish.
- **The container keeps the Pi's time zone.** It had none, so it ran on UTC and the
  nightly backup ran at 4:00 am in a British summer. `compose.yaml` passes `TZ` from
  `.env` (UTC when it is not set) and `install.sh` sets it to the Pi's own zone where
  `.env` has no `TZ`. Backup file names and logs stay in UTC.

### Changed

- **Asked what to do about an injury, the first aid source that says what to do comes
  first, and each result shows the passage that says it.** A question such as "what to do
  for a burn", "how to treat hypothermia", "first aid for a sprained ankle", or only
  "someone is choking", is now read as asking what to do. For it, each document of your own
  shows first the passage that gives instructions, and opens there; a source titled or
  tagged first aid with such a passage is put first and says "says what to do". A nursing
  or pharmacology textbook or a surgical manual filed beside it now says "favoured: medical
  source". By replay of a real library's recorded searches (19 December 2026) the leaflet
  that says to cool a burn is first for "what to do for a burn" instead of twelfth, and no
  question of 165 is worse; which passages that library's books now show was not measured.
  A first aid source is still not found when it lacks a word that only says what to do
  ("stop" in "how to stop severe bleeding"). [docs/search-ranking.md](docs/search-ranking.md).
- **Fishing: the fish facts checked.** Each of the 481 fish's waters, places, regions, food
  and description was read against its Wikipedia article and GBIF records, and 178 were
  corrected. A ledger beside the data says what was read for every fish and what could not
  be checked; how each fish is angled for is still mostly our judgement. The dogtooth tuna
  and the Mediterranean moray now carry the ciguatera caution, each from a published paper
  that names it; the roe of the snow trout and the Iberian barbel has none, because no
  source was found.
- **Emergency plans:** the Queensland steps about the SES and Triple Zero, and the Dutch
  steps about the regional public broadcaster, are left out of a plan started for a home in
  another country and listed as "For Australia only" or "For the Netherlands only", to be
  put back. Canada's terms were read again and allow non-commercial copies only, so there
  is no template from Get Prepared.
- **Settings:** under a model server's address it now says how to write a server on this
  computer, and that a network name leading back to this computer can be saved from another
  device but is refused on connecting.

- **Library → Learning lists what would count, started or not** (owner's request, 7
  December: "I can never find which one would count"). A line at the top says every
  reference collection read in the reader counts, and books, PDFs and maps do not. Under the
  courses in progress, **Not started** lists every other reference collection held, for the
  learner chosen or, for everyone, those no one has opened (once, not once per learner): its
  name, description and category, "0 of 1,234 pages done" where the archive's own page
  count is already kept (otherwise "Not started"), and **Start**, which opens it in the
  reader recording for that learner, or **Open** for everyone. With none held it points to
  Explore. The printed record is unchanged: what was done only. `GET /api/learning/progress`
  answers `notStarted` from the collections' records, opening no archive.
- **The household book's repeater maps can allow for buildings and trees round the handheld**
  (owner's decision, 7 December). The book's last step offers **Surroundings** beside
  **Repeaters on each map** when the book has repeater pages: **Open ground** (the default,
  so a book made as before is the same to the byte), **Houses or trees** or **Town**, as on
  the Maps screen. Each 2 m and 70 cm reach is asked with it, so the hatching and the tables'
  likely range shrink by the allowance; line of sight on other bands and the radio horizon
  are unchanged. The caption and the note under the first table say which was chosen and the
  allowance on each band as the answer gives it ("allowing 15 dB for them on 2 m and 19 dB on
  70 cm (ITU-R P.2108)"), and the rough guide says what that does not cover. The choice is
  kept with the answers (`repeaterSurroundings`; answers kept before read as open ground).
- **A radio's reach can allow for buildings and trees round the other radio** (owner's
  decision, 7 December). The reach is worked out over bare ground, so in a town it read too
  strong. With a radio chosen, **Surroundings** offers **Open ground** (the default, so figures
  do not change), **Houses or trees** or **Town**; the last two take an allowance off every
  margin (ITU-R P.2108-1 §3.1 at the other radio's height: about 11 and 15 dB on 2 m for a
  handheld, 16 and 19 dB on 70 cm), so the reach never grows, and the card says how much. The
  same choice is on a repeater's card with a handheld's reach. It is remembered, in shared
  links, the printed map's note and the GPX and KML description; the API takes `surroundings`
  and says `surroundings` and `clutterDb` in the reach. One figure for the whole map, not read
  from land cover. The household book has its own choice (above).
- **A repeater's estimated range is a handheld's reach into it** (owner's request, 7
  December: the ranges did not take the new radio range). On the Maps screen a repeater on 2 m
  or 70 cm shows where a typical 2 m or 70 cm handheld (by its output frequency) should get
  into it, coloured along the ramp with its key, rings and typical range from the reach; the
  repeater's aerial is taken as a little better than a handheld's (3 dBi). **Shown** offers
  **A handheld's reach** (the default) or **Line of sight only**; other bands stay line of sight
  and the card says so. Several ranges are one picture, the strongest at each place, and the
  card names them. **Why this shape** draws the reach on its disc with the map's key and typical
  range, and marks where the ray is blocked yet the signal bends over. GPX, KML and the printed
  map say what is drawn. In the household book, the repeater maps hatch and outline where a
  handheld should get in with signal to spare and tint the weak fringe alone, the tables' likely
  range is the reach's, and the caption says what is assumed. The API takes `far=repeater`;
  answers without it are unchanged, and links, preferences and kept answers from before open
  as they were (old preferences as the reach, answers with no reach as line of sight).
- **A radio's reach is coloured by strength along a ramp** (owner's request, 7 December,
  after a propagation plot they use). With a radio chosen, the map colours the ground within
  reach from violet for the weakest through blue, cyan, green and yellow to orange and red for
  the strongest, blended so it reads as a gradient rather than bands, at 60% so names and roads
  show through; a faint grey hairline marks the outside of the reach. The key under the answer
  is a bar of the same colours with **Weak**, **Good** and **Strong** named where each begins,
  and their few words. The night style keeps its one red, graded by depth; the printed map
  draws the gradient in the light map's colours. A rainbow is hard to read with some colour
  blindness: the key's words, the card's figures and **Why this shape** say the same without
  colour. The answer now carries the margin over the weakest usable signal in 3 dB steps
  (`reach.margins`); an answer kept from before is drawn from its three strengths. Line of
  sight, the repeaters' ranges, the relay planner and the card's words are unchanged.
- **The estimated radio range from a point shows a radio's reach, graded by strength**
  (owner's request, 7 December). Line of sight alone was far too strict near a summit. Under
  **Heights and details** a **Radio** drop-down offers **Line of sight only** and five radios
  (2 m and 70 cm handhelds, PMR446, CB, Meshtastic at 868 MHz; a 2 m handheld unless you
  choose another), with one line of what is assumed of it. The map shades where that radio
  would reach in three depths of the range's green, strong deepest and weak lightest, with
  one edge round the outside and the rings and typical circle following the reach; the key
  names Strong, Good and Weak. The card's words, the folded line (which names the radio), the
  printed map, the GPX and KML files (the ground within reach at weak or better, naming the
  radio) and shared links (`radio=`) follow it. **Why this shape** stays line of sight and
  says where the reach still gets past a ridge. It is an estimate over bare ground from each
  radio's usual figures, and says so. Stored settings from before take the 2 m handheld; a
  link from before opens as line of sight only, as it did. A repeater's range and the relay
  planner are line of sight, as before.

- **Right-to-left paragraphs wrap in the right order on paper** (owner's decision, 6
  December): an Arabic or Hebrew paragraph across the page is broken into lines by Outpost
  itself, measured in the fonts pdfmake sets it in, and each line ordered on its own, so its
  lines read top to bottom; it is set against the right edge. Figures and Latin words inside
  keep their order. A passage in a table cell is ordered as one line, as before. pdfmake is
  not patched.

- **A point belongs to the file that holds it** (owner's decision, 6 December): which
  country's roads a route needs, and which country Map data names for a point, go by the
  country outlines unless that country's kept roads do not reach the point and another kept
  network's roads run through it (each network records where its roads are as it is built;
  older ones once, by a task). An enclave such as Baarle-Hertog is covered by Belgium's
  roads; a place whose country has no roads kept is still asked for. Outpost says nothing
  about borders.

- **The old way of installing a region's roads is gone**: routes come only from a country's
  source file. On the first start after updating, a road download made the old way that
  never finished is cleared with its partial file (add the region's routes again under Map
  data); a finished one stays in the history. Kept files are never removed.

- **At rest Outpost costs close to nothing**: no fixed-tick timers on the server but a
  few outside checks; one shared keep-alive for live streams; missing drives looked for
  every ten minutes or on **Check drives**; backups sleep until due.
- **A background tab asks the server for nothing**, and closes its live stream after a
  minute.
- **Screens at rest do no work**: games, maps, Morse, chat, timers, Downloads, Supplies,
  Contacts, Import and the set-up guide no longer poll or draw while idle or hidden.
- **Less to download**: assets precompressed (first load 262 kB gzip, was 1.1 MB), JSON
  compressed, map tiles answered `304` when unchanged, and rarely used parts loaded on
  first use.
- **Faults**: a failing screen offers **Reload** and **Home**; an uncaught exception stops
  the server in order.
- **A change saved elsewhere is not overwritten**: plans, devices and scenario sets refuse
  a save from an older copy and offer a choice; at most 500 power plans.
- **Finding your way**: Downloads, Storage and Settings always in view; child screens lead
  back; one name for each thing; Settings lists its sections.
- **Reference collections searched widely answer sooner**: their title searches, a tenth
  of a second each on a Pi, use every place at kiwix-serve the full-text searches leave
  free instead of going one at a time (never more than its four at once). Thirty
  archives had waited three to six seconds for their titles alone.
- **Quick search** finds screens and Settings sections by everyday words, and lists the
  shortcuts; Search puts what is on this device first.
- **One way everywhere**: one look for toasts, separators, dates, empty states and
  sections; "optional" in words; focus returns after dialogs; contrast met in both themes.
- **Saying before the press**: what another device may not do, what a removal or restore
  will change, and what an import will make.
- **Text size, and phones**: **Settings → Appearance → Text size**; screens fit at 150%
  and 200%; 44 px controls on phones; many phone layout fixes.
- **Library and Explore**: Explore leads with encyclopedias, medicine and maps and pages
  long lists; lists of fifty; the reader offers **Try again**.
- **Radio**: the HF answer comes first, in local time beside UTC, as a share of days;
  Repeaters and HF start from home.
- **Storage and backups**: each file counted once; Database in plain words; Storage names
  the backup location.
- **Maps**: your own area first; stale estimates refused, and an estimate with no country
  or box refused unless the source covers the world. Map layers are their own kind under
  Storage, and their summary is counted in a worker and kept until they change (about
  5 s on a Pi at every opening before).
- **Supplies and tools**: impossible CSV figures refused per row; path loss refuses
  distances under a wavelength; times rounded to what their figures support.
- The model to start with is `lfm3:1.7b`; `llama3.2:3b` stays as the most reliable on
  answers from the library.
- Radio Romania International's and Radio Exterior de España's schedules removed: their
  terms allow personal use only.
- **Reachable from here** on a phone folds its card once the areas are drawn, keeping the
  legend in a line, so that the areas show larger; **Show the choices** opens it again.
- "How to turn it on" (the streets add-on's set-up) is shown only on a device that may
  change things; a device that only reads is told whoever looks after Outpost can.
- Maps on a phone: messages stand above the readout and the credits, not over them. The
  route's plain text box is set at the small text size (it was 13 px). Directions' bar keeps
  its buttons at 44 px whatever the text size, so at 200% the start and end are named in
  full, on two lines where they must, not cut to their first letters. A route saved again
  (the same way, points, crossing, length and line) is not kept twice: it says it is already saved,
  under the name it has.
- The radio range's **Why this shape** says when its cross-section and the shading disagree
  at the place looked at, and why (the shading is read at coarser steps). The walk's rings
  are cased as strongly as the range's edge, so they hold on mid-tone satellite imagery.
- The radio range's GPX and KML hold the shaded ground in sight itself (patches with their
  holes: polygons in KML, a closed track segment per ring in GPX), not only the outline. They
  are made when a download is pressed, in a worker that can be cancelled, and kept to a
  sensible size: nothing under a hectare, edges within 5 m, at most 20,000 corners.
- **Weather and hazards** on a phone: the ten tab names, which wrapped to four rows, are one
  **View** drop-down that names the open tab (`TabsPicker`). The same tabs in the same order;
  an address with `?view=` still opens its tab; wider screens keep the row.
- **Settings** on a phone: the list of sections, about 530 px of links, is one **Go to
  section** drop-down by group at the top; choosing moves to the section and puts the focus
  on its heading, as a link to it does (Back returns). Wider screens keep the list.
- **How search works** at 200% text: the target length, the ceiling of "The first mention
  counts most" and the names of pages and headings over a document's passages ("Page 2")
  are measured at the text size in use. A name that would be cut at the drawing's edge is
  written above it or in its legend instead.
- Radio on a phone: the 24-hour tables (a communication plan compared by ratio, the second
  model's open-or-shut grid) are lists, a row for each hour with every band in it, and
  Morse's prosigns and the element-by-element echo table a row for each character or element,
  with nothing to scroll sideways. Wider screens keep the tables. On an hour chart the name
  of a level ("SSB voice needs 45 dB") moves clear of the lines, or under the chart where
  no place in it is clear.
- **Explore** with no home set: "Suggested for where you live" is one line with a link to
  set a home (or where a moving household is, or a household's home place), so the
  collections start on the first screen of a phone.
- **Solitaire**, draw three on a phone: each card under the top of the waste shows its rank
  with a small suit mark under it, in the strip the next card leaves (it showed the rank
  only, its suit under the next card).
- Wherever a country is chosen (a household's country, the country for national warnings,
  Frequencies' country or region, Licences, the reference layers' filter) the drop-down can
  be typed into to find one: names starting with what is typed first, then names holding
  it, ignoring accents, and two-letter codes ("UK", "DE"). The likely countries stay first.
  Opened by a finger it opens on the list as before, the focus on the list and the keyboard
  only once the find field is tapped; opened any other way (a tablet's keyboard too) the
  focus is in the find field and the letters typed add up. The focus stays inside until it
  closes, then goes back to the field, and the list scrolls inside the map's Layers sheet.
  Built on the popover and cmdk list the app already uses (`SearchSelect`, `CountrySelect`);
  no new dependency.
- Drop-downs and text fields are both set at 16 px across the app: a drop-down and its list
  were 14 px beside 16 px fields, and a few fields (paths, feeds, coordinates) were 14 px on a
  wide screen. The shared `Input`, `Textarea`, `Select` and `SearchSelect` keep it, whatever
  class a screen gives them, and the find fields of the pop-up pickers (an antenna, a
  satellite, a page of notes, a contact's linked page, a page's icon) are 16 px on a wide
  screen too. A pasted certificate keeps each line whole and scrolls sideways.

### Fixed

- **Backups: a backup on a network share recorded as verified could be damaged.** The
  check after writing read the backup back straight away, and on Linux that read came from
  the computer's memory of the file, which held the right bytes while the share had kept a
  run of zeros: on the owner's Raspberry Pi three of ten backups on a NAS were recorded as
  verified and were damaged (outpost-ayh8). The check, and **Test a restore**, now read
  from the drive or share itself (O_DIRECT in aligned blocks), and the record beside each
  backup says how it was read. **Check stored backups again** reads every stored backup
  again from the storage and adds `<name>.rechecked.json` beside it, changing and deleting
  nothing; it runs once by itself after the update for backups on a network share. A backup
  found damaged is listed so, not counted, never removed to keep fewer, and restoring it
  warns first. Run the check once after updating.
- **Radio: a repeater's 3 dBi aerial no longer counts as hearing 3 dB more of the noise
  round it** (outpost-4re0). ITU-R P.372's outside noise is what a lossless aerial hears
  from all round, and an aerial's directivity does not add to it; only a lossy aerial's
  figure below 0 dBi lowers it. A handheld's reach into a repeater on 2 m is 1.4 dB longer
  in the country and 2.4 dB in a town (10.5 and 7.5 dB more than handheld to handheld).

- **Road routes: a start or end is joined to the road across the 180° meridian, and to
  the whole 40 km round it far north** (outpost-4re0). The grid of road nodes did not wrap,
  so a point at 179.99° E never found a road at 179.99° W (Taveuni, Chukotka, the
  Aleutians); and above about 78° N its cells were taken as wider than they are, so at
  80° N only about 35 km east and west were looked at (Svalbard).

- **Maps: a radio range over the sea is worked out at sea level** (outpost-io5n). Terrain
  that holds the sea floor (Terrarium tiles from some sources do) was taken as the ground,
  so a boat's aerial stood under water and the reach over the sea came out far too long
  (139.6 dB at 10 km over the sea's surface, 110.6 dB over a floor 200 m down). Heights
  read for a range are now never below 0 m. The terrain Outpost installs already gives
  0 m at sea; this guards other terrain.

- **Layers: a place told by two sources is joined to the nearest of its name**
  (outpost-bvpm). Among records of the same name within 1 km, the first the spatial index
  gave was taken: a Wikidata item standing on one of two stations named alike, 778 m
  apart, was listed under the other. The nearest is taken now, as shops already were.

- **Layers: a second imported file of places is no longer hidden as duplicates of the
  first** (outpost-loks). A row with no id was given its line (`line-N`) or its place in
  the file (`feature-N`), and those were matched across every import whatever the layer, so
  line 2 of a file of police stations was "the same" as line 2 of a file of hospitals. Rows
  with ids of their own are now the same record only as the same publisher's id in the same
  layer; rows without are the same only where layer, kind, name, publisher, place (within
  a metre) and shape agree. The same file brought twice is still recognised. Places hidden
  wrongly before are shown again when the server starts, in pages of 2,000 imported rows
  between the server's other work, with no change to the database's tables.

- **Layers: a place listed twice in one imported file is drawn and found once**
  (outpost-x0q9). The duplicate check looked only at other files, so a row repeated in
  the same file, at the same point with the same name, kind and shape (or under the same
  id twice), was drawn three times over and found three times. Such a row is now the
  same record as the first. Two rows of one name a little apart are both kept.

- **Layers: an imported file of one country's places is filed under that country**
  (outpost-x0q9). A CSV whose every row said `country = GB` was listed under World basics,
  "everywhere, at less detail", because only a country chosen at the import counted. Its
  rows' own country now does, where they all name the same one.

- **Maps: a walk started in water says so** (outpost-x0q9). The walk's answer says when
  its start is in water, or on a river or a cliff the map marks (`startBarred`); the card
  asks for a point on land instead of saying the ground all round is barred, and a walk
  that reaches nowhere is not offered to print.

- **Maps: a map source that sends more than the part asked for is stopped there.** A
  reply was read whole before its length was checked, so a source or proxy that ignored
  the range could send a whole planet into memory. It is now read only as far as asked.

- **Maps: a damaged or hostile map file is refused before it takes much memory.** A few
  kilobytes of index could inflate to 512 MiB and declare 128 million entries (about
  3 GB set aside), and a leaf of the index could say it was gigabytes long. An index now
  inflates to 64 MiB at most, a directory may hold no more entries than the archive says
  it has (and never more than about 4 million), a leaf must lie inside the archive's
  leaves, and an archive whose metadata or leaves run past its end is refused on opening.

- **Maps: heights are read where terrain is held with less detail, even when finer
  terrain is held elsewhere.** The finest zoom held anywhere decided how far down a height
  was looked for, so a large area kept on a phone (or installed) to zoom 8 read as having
  no terrain once another place was held to zoom 12: no point height, profile, range or
  walk there. Each place is now read from the finest zoom held there.

- **Maps: a track over the 180° meridian is shown at its own size.** Its extent was the
  least and greatest longitude, so a walk from 179.9° E to 179.9° W was the whole world
  wide and showing it zoomed out to the world. A step over the meridian is now taken the
  short way, and the extent's east goes past 180°, as the map fits such a box.

- **Maps: an area that ends exactly on a tile edge no longer takes a row or column more.**
  Greenwich and the equator are tile edges at every zoom, so a box ending there planned,
  downloaded, measured and kept one extra column or row of tiles at each zoom. The edge now
  counts as the end, as it already did for satellite pictures.

- **Maps: working out a large area to download fits the memory there is, and the server
  answers meanwhile.** An area of up to 20 million tiles was planned wherever Outpost ran;
  that was measured at 1.6 GB, past the 1 GiB a Raspberry Pi's container is given, and the
  sort that finds shared tiles held the server for 2.5 s on a fast Mac. Under a container's
  limit the ceiling now follows the memory left (about 4 million tiles on a Pi), and a
  larger area is refused in words with the figures and what to choose instead. The sort,
  the reading of the index and the laying out of the new one give way every few
  milliseconds.

- **Maps: an MGRS reference just north of 64° S is read, and so is a UTM northing of
  exactly 10 000 000.** Outpost wrote both and could not read them back: a reference in
  band E away from its zone's central meridian (the Antarctic Peninsula, the South
  Shetlands) was taken 2 000 km too far north and refused, and a point a hair south of the
  equator has eight figures of northing. A seeded sweep of 40 000 points, weighted to zone
  and band edges, Norway, Svalbard and the poles, now reads back everything it writes.

- **Maps: a walk of 6 or 8 hours draws its later hour rings where they belong.** The grid
  held whole minutes in a byte, so everything past 4 h 14 min read 254 minutes: the 5, 6,
  7 and 8 hour rings all lay on the outer edge, and a place 7 hours out said 4 h 14 min.
  A walk past 254 minutes now keeps its times in steps of two minutes (`minutesStep` in
  the reply); shorter walks are unchanged.

- **Print: in a table a document lays out by hand, a column of Arabic or Hebrew is set
  against its right,** as the print kit's own table already was.

- **Satellites: "Knots by Wikipedia", WikiMed and other selections on one subject are no
  longer taken for a Wikipedia copy on this Outpost.** With only one of those, "Read about
  it on Wikipedia" asks online as it does with none.

- **Asked what to do for a burn, medical and first aid books come before an encyclopaedia's
  burn articles, and a note that only mentions the word is no longer first.** On a real
  library (a Raspberry Pi, 18 December) a note of the household's with "burn" in a heading
  about something else came first, then three encyclopaedia articles, then Basic Emergency
  Care. For a question about what to do, an encyclopaedia's article now counts slightly
  less than before, and for a medical one so does a result that is no medical source and is
  not named for what was asked (the result says "not a medical source" beside it). A page
  of your own named for it is left whole. Not yet solved: on that library the books now
  first show passages about how deep a burn is, and the leaflet that says to cool it under
  cold water is still twelfth. Over 165 test questions the library's results were not
  worse than before (nDCG@5 0.827 against 0.803 to 0.808), but this question itself is
  graded lower (0.06 against 0.28), because those passages do not say what to do.
- **Settings no longer jumps while it loads.** Its sections are drawn from the top down,
  each once those above it have filled in, so nothing grows above what you are reading. On
  a new installation at iPhone size the Downloads section moved by more than 4,000 px as
  Tools, Mesh and nine other sections filled in; a switch could move from under a thumb.
  A section that takes more than three seconds is no longer waited for.
- **A satellite's Wikipedia summary kept under older rules is thrown away if those rules
  were wrong.** A summary found only by an amateur satellite's "OSCAR" name could be about
  something else (FUNcube-1, AO-73, was shown a navy oiler's). Such kept summaries are
  removed when Outpost starts; **Look up** fetches the right one.
- **Calibre books on exFAT and network drives are checked by their full file numbers.**
  Such drives give files numbers too large for ordinary arithmetic, so two neighbouring
  files could look like the same one to the check made between looking at a book and
  reading it.
- **Discarding an import while it is still reading no longer fails now and then.** The
  import's working folder is removed once its task has stopped, not while it may still be
  writing there.
- **A storage folder typed in another letter case is known to be the same folder** on a
  disk that ignores case (a Mac's, exFAT, FAT32), instead of being offered as a second
  location.
- **On a Mac, the portable drive plan knows FAT32 from exFAT.** A file of 4 GB or more is
  refused for a FAT32 drive before anything is written, and no longer warned about on
  exFAT, APFS or Mac OS Extended, which can hold it. The warning itself reads the same at
  every step.
- **A portable drive is not left with two copies of the same file.** An item downloaded
  for a drive and later got at home was copied to the drive a second time. The earlier
  download is now removed, but only once the copy is proved to be the same file by its
  SHA-256 and to be a different file on the drive; anything else at that name is left.
- **An old road download stopped part-way no longer leaves its extract behind.** It is
  removed when its checksum shows it is the file Outpost downloaded; a file of that name
  that is anything else is left.
- **Items already on a portable drive show their licence note** in the drive wizard, as
  new ones do.
- **Started a second time, Outpost finds the one already running on an address of a single
  network link** (an IPv6 address such as `fe80::1%en0`). It noted no address for such a
  server, so the second start could not say where the first was or open it.
- **Maps on a phone: a message stands above a card instead of over its title and Close
  button, and goes when its time is up after being touched.** A tap on a message's words,
  or a touch the phone took over, could hold the message on the screen for good.
- **Maps on a narrow phone with large text: Where I am keeps clear of the cross, and the
  magnetic line is no longer cut off.** It goes under the sun times, or steps aside where
  there is no room (at 320 px it was cut to "Magneti" even at the usual text size).
- **Fishing: the browser's Back button asks before it packs up a visit in progress**, as
  **Go back** does. With a fish on the line nothing is packed up.
- **Fishing: four fish are no longer said to carry ciguatera on the strength of a
  relative.** Samsonfish, Japanese amberjack, golden trevally and mutton snapper now say
  that close relatives are known to carry it and that the caution is the game's own
  judgement; the three amberjacks health authorities name keep the plain warning.
- **Offline maps no longer ticks Map for a country whose map is not held.** Street names from
  OpenStreetMap are read with a country's routes and listed under Map, and place names or
  hills alone counted as "Map: Ready", so a country added for routes only showed a tick
  under Map. Map is ready only where the map itself is held; the names and hills are still
  listed under it, with "Not added. Add map" above them. Found by the end-to-end suite on
  7 December, before anyone met it.
- **A far stretch of a long road is not shown as a second road in place search.** Where
  OpenStreetMap's ways leave a road in two or three stretches and OS Open Names has the road,
  only OS's is shown: within 250 m of the stretch's extent or 1.5 km of its middle, whichever
  is further (Lake Road in Ambleside came up twice when the United Kingdom was read on a Pi).
- **Library → Learning asks who is learning, instead of quietly recording nothing** (owner,
  7 December: "I've gone to a couple and it's not making progress"). Nothing is recorded on
  a device until someone is chosen there, and the only place to choose was a small button in
  the reader's bar. On a device with no learner the tab now says "Nothing is recorded on
  this device yet" with a button for each name on offer, **Just me** and **Someone else…**;
  **Open** on a collection asks **Who is learning?** first, with **Read without recording**
  for anyone who wants none; and with recording off it says so, with **Record on this
  device**. What is recorded, and when, is unchanged.
- **Everything the map's Layers lists as held can be found and managed on Offline maps, and
  food and supplies no longer reads as missing** (owner's request, 7 December). The owner's
  Layers panel said "Food and supplies, 79,872 held", but on Offline maps the United
  Kingdom's row was folded, and lower down a line read "Registered food shops (UK) · Not
  held … Added for an area you draw", which read as "food needs an area drawn": the food
  held was there, under the folded row, but could not be found. Now the Food Standards
  Agency's registered shops are said under **Food and supplies** as more of it ("Also for an
  area you draw: every shop registered with its council as selling food, from the Food
  Standards Agency (Open Government Licence)." with **Draw an area**), never as a kind of
  their own; an area's sets are listed there with their own **Remove…**; where food is not
  held, the line says first that **Add** gets the whole country's; and the count counts kinds
  a person would know ("2 kinds held of 10"). Every layer held in the map's Layers, and
  population density, has **Manage** ("Manage food and supplies on Offline maps"), which opens
  Offline maps at `/maps/data?kind=food` with the place that holds it opened (the largest,
  where several do, the others named a press away; World basics for a world set) and the
  line in view, given the keyboard and lit for a few seconds, on a cold load too. A folded
  row says which kinds it holds under its name ("Food and supplies, hospitals and 4 more"),
  cut short on a phone so its row is no taller. The panel's last link reads **All
  places on Offline maps**. The Layers sheet says where hill shading, contour lines and
  satellite imagery come from (Offline maps) and repeaters (Radio). A population grid is
  listed under its own country, where Population density is offered and removed, rather than
  under World basics, where no line named it. A test built from the shared list of layers
  fails if a layer the panel can list has no line on Offline maps.
- **Offline maps no longer calls a part's, a drawn area's or the Food Standards Agency's
  food (or any other kind) held for the whole country** (owner's request, 7 December). Each
  set of nearby places now says what it covers (`covers` on `MapDataItem`: the country, a
  part such as Ohio or England, a drawn area, the world, a file you imported, or not recorded
  for an older set, taken as before), from the request that made it and Geofabrik's list. A
  kind's line says **Held** only for a set of the whole place; where parts hold it, "Held for
  Ohio and Kentucky" (or "for 12 parts"), with **Add** kept. Each part, drawn area and
  imported file that holds it is listed under the line with its own count, size, day, place
  and **Remove…**, which takes the kind from that set alone and says how it comes back (read
  again from the part's kept source file or downloaded again; asked again of an Overpass
  server, with the internet and your agreement; downloaded again from the Food Standards
  Agency). **Registered food shops (UK)** is its own kind from the Food Standards Agency,
  offered on the United Kingdom's row with the way to draw an area, never a second "Food and
  supplies"; flood zones (England) likewise. The count ("4 kinds held of 9") counts only
  kinds held for the whole place and says those held for less after it; the folded row says
  **In part** where nothing is held for the whole place. Add a place marks a kind held only
  where the country's set (or, for a part, the part's own) holds it, never because a county's
  worth or another state's file put places in the country, and says "Held for Ohio" when
  choosing the whole country. An Overpass set for a drawn area, which names no country, is
  filed under the country its area is in rather than under World basics.
- **Add a place no longer takes the world's map for a country's own.** With the map of the
  whole world held, a country that was not held (France) was said to be "held already at
  Roads and towns", its Map tick locked, and the person sent to a row on Offline maps that
  the country does not have. A larger map that only shows the place is now said to be that:
  Map stays ticked, and the detail offered starts above what the larger map shows already.
  Found by the owner.

- **An address with its postcode finds the postcode.** Searching the map for a whole address
  ("12 Mill Brow, Ambleside LA22 9DB") found nothing: no list holds house numbers, and no
  place is named by every word of an address. The postcode is now read out of the text and
  shown first (a few addresses, nearer than a street's middle), then the street of that name
  where OS Open Names has one within 2 km, with a line saying house numbers are not held.
  Found by the owner looking for an address.

- **Offline maps adds and removes nearby places one kind at a time, says a map's detail, and
  no longer downloads what a place holds already.** An opened row now lists under **Nearby
  places** every kind the place can have (a country, a part of one, World basics, an area
  drawn), held or not, grouped by source: each held kind with how many places, about what
  they take, the day and where; **Add** opens Add a place with that kind ticked, and
  **Remove…** asks, saying what goes, what is freed and how it comes back, then takes that
  kind alone out of a country's set (`DELETE /api/reference/packs/:id/layers/:layer`, which
  an update does not undo) or removes a world set of one kind. The Map part says the detail
  held in Add a place's four words, with **Change detail…** (a new download, its size asked
  first, that takes the place of the map held only once it is in and read) and hills and
  heights added or removed on their own; two maps or two copies of hills can each be removed.
  In Add a place a map, routes or walking and cycling held already arrive unticked, say what
  is held and point to the row (with both a map and routes held, Routes used to arrive
  ticked and rebuilt them), and the server refuses a map of the same area at the same or
  less detail and leaves out the same hills and heights again. **The whole world** stays
  offered while any of its sets is not held, naming those. **More choices** is shown only
  when it holds something; otherwise a line says routes and nearby places from the source
  file are kept in Outpost's own data. Asked for by the owner.

- **Offline maps says which nearby places a place holds, and adds more from the row.** An
  opened row named three kinds "and 3 more" and offered only Update and Remove, so there was
  no telling that hospitals were held nor where to add rights of way. Under **Nearby places**
  it now names every kind held, with **Add more kinds**, which opens Add a place for that
  place with Nearby places ticked. Asked for by the owner.

- **A message over an open sheet or dialog can be closed.** A dialog takes presses away
  from everything outside it, and messages stand outside every dialog though they are drawn
  over them: with the Layers sheet open on a phone, a finger on a message's ✕ (location
  needs HTTPS; no satellite pictures yet) pressed the row of the sheet under it instead, or
  closed the sheet. A message in sight now keeps its own presses, and pressing it leaves
  the dialog under it open. Found on the owner's iPhone.

- **Directions no longer says a route "goes outside" a whole country's roads because a
  point is far from a main road.** Since 6 December a point more than about 5 km from a
  kept road counted as outside it: with the United Kingdom's roads kept, Ben Macdui,
  Inverie, Cape Wrath and St Kilda were "outside" the United Kingdom, with a button to add
  the roads already kept. Roads added for a whole country now hold every point of it; a
  part of a country or a file of your own holds the points within 25 km of its roads. A
  point the router cannot join to a road of a whole country kept is told it is too far
  from a main road, without asking for roads, and a file named as the country itself is
  never called a part of it.
- **How search works: the counts beside a figure and the lengths under it are no longer
  cut at the drawing's edge at a large text size.** The room on the left of the passage
  lengths figure and of the line charts was a fixed width: at 200% text on a phone "300"
  lost its first digit, and the last length under the axis ran past the right edge. The
  room is now measured from the widest label at the text size in use, and a label under
  the axis is moved in rather than cut. Numbers are measured as they are set, in tabular
  numerals, where a "1" takes as much room as a "0": measured in the font's own numerals,
  "1,200" came out 3 px short and was still cut.

- **How search works: the passage lengths figure no longer draws rectangles of negative
  height.** Since 6 December the area that takes the pointer over each column was measured
  from that column's own height, not the drawing's: the browser logged an error for each
  column, and pointing above a short column showed nothing.

- **Started on a Node older than 26, Outpost says so and stops** ("Outpost needs Node 26
  or later; this is Node 24.15.0…"), before anything is opened. It used to start without a
  word and then go wrong in ways that did not say why.
- **Stopping no longer leaves `outpost.db-wal` and `outpost.db-shm` behind** because of a
  worker thread told to stop as the server stopped (the map layers' count, the database's
  measure), which could open the database after the server had closed it. The server now waits for such workers, for
  two seconds at most, before it closes its own connection.
- **The walking and cycling service's script reads its fields without `mapfile -d`**, and
  where it reads the memory left from can be set (`VALHALLA_MEMINFO`), so its tests run on
  macOS as well; nothing changes in the container.

- Kiwix could serve an empty catalogue for days while it answered, its container was
  healthy and Outpost called every reference collection ready, so the reader said "Page not
  found" and the dictionary suggested nothing. A network share that missed its check at
  03:00 had the library file written without its archives and with them again in the same
  second, and kiwix-serve, which compares the file's time in whole seconds, loaded the first
  and missed the second. Each write is now dated at least a second after the last. A
  collection is ready only when Kiwix's catalogue holds it; when it does not, the reader
  and the Kiwix status say so ("Kiwix is running but is not serving this collection") and
  Outpost asks Kiwix to load its library again, by dating the file later and, for a
  kiwix-serve it runs itself, with SIGHUP, until it does. The reader proxy no longer lets the
  browser keep a failure (it kept that "Page not found" for an hour after Kiwix recovered):
  only pages and files are kept.
- **A task that ends while the database is busy is no longer left "running" for ever.** On
  a Raspberry Pi with an SD card, a task that finished while the first-start erase ("Erasing
  what encrypted pages and sheets said") held the database stayed "running" until Outpost
  was restarted, and Reclaim unused space was refused meanwhile, with nothing said. How a
  task ended is now kept and written as soon as the database is free (tried again within
  seconds, and whenever the queue is next looked at); its place in the queue is let go at
  once; progress that cannot be written is written later and never fails the task; and a
  task that cannot be marked as started stays queued and starts shortly. Erasing freed space
  no longer holds the database while it waits for something reading to finish: it folds the
  write-ahead log in without locking it and gives up the lock at once when kept waiting, so
  other writes wait at most one short step.
- A model server address refused on connecting (a name that leads to this computer) is
  now **Test**'s answer, `failure: "address"`, not a `403`, and an answer says the reason
  instead of "Something went wrong on the server", without logging it as a fault. The
  reason says how to write a model server on this computer as Outpost reaches it: in a
  container `http://host.docker.internal:11434/v1` (127.0.0.1 there is the container
  itself), otherwise `http://127.0.0.1:11434/v1`.
- A service Outpost runs beside it (`kiwix`, `valhalla`) is called that in Settings and
  in the refusal, not "on this computer" or "a machine on your network", and is no longer
  refused at a model server's port as not ending in `/v1`. Where such a service is reached
  on this computer itself (Kiwix at `127.0.0.1` without Docker), a model server there is
  still "on this computer". A name that leads to this
  computer is said to lead there; this computer's own addresses, and `0.0.0.0`, are shown
  as this computer (an address at `0.0.0.0` was saved, then called "on the internet").
- The refusal for a setting held to the computer says what is true for how Outpost runs:
  in Docker, `.env` beside `compose.yaml`, or a browser through
  `deploy/pi/on-this-pi.sh`; started any other way, the option set where Outpost is
  started, since it then reads no `.env` file.
- Moving documents to another storage location never replaces a file already there. A
  document kept where you put it (a Calibre library added in place, say) has your own
  folder and name, and a file of yours with the same name at the destination used to be
  written over. Now that document stays where it is, the task lists it with the name of
  the file in the way, and the rest are moved. Finished downloads, imported reference
  files, collections copied from a drive, collection moves and exports to a storage
  location also never take the place of a file that appeared while they were written.
- A restore whose backup database went missing before it was applied changes nothing, and
  the database it would have replaced is put back with its write-ahead log; a damaged
  restore plan no longer stops Outpost starting.
- A power cut while a restore was being applied could leave Outpost starting with an empty
  database, the restored one moved into a second "Data set aside by a restore" folder. The
  restore now writes down its plan before it moves anything, moves each file only while it
  is still where the plan expects, hands each step to the disk before the next, and is
  marked done only at the end, so the next start finishes it whatever step it stopped at.
  If that plan is found damaged once moving has begun, a folder the backup brought that
  this machine did not have (book covers, extracted text) stays in place; it was set aside
  with the data replaced.
- Encrypting a medical sheet, or a step or note of an emergency plan, now erases what it
  said from the database file and the search index, as encrypting a page does; before, it
  stayed there and went into every later backup and portable drive. Pages, sheets, plans
  and supplies are taken out of the search index with erasing on at every save, so a word
  an ordinary edit removed is not left in the index either. Encrypting also writes zeros
  over the database's freed space: at once when there is little of it, otherwise as a task,
  "Erasing freed space in the database", that runs beside everything else and carries on
  after a restart; the sheet's page says when that is still going on. Space freed inside
  the database is zeroed as it is freed. On the first start of this version, where
  anything was encrypted earlier, the search index is merged once and freed space erased,
  without changing what is encrypted. In a database from before this version, compact it
  once (**Storage → Manage and clean up**) to remove what may still be inside parts in
  use. A backup is now written from a compacted copy, so it holds none of that either.
- With a household PIN set, a device that is not unlocked could download a backup, and
  every backup held the PIN's hash, from which a four-digit PIN can be found in minutes
  on any computer. Backups, downloaded or automatic, no longer hold the PIN or the
  unlocked devices, and downloading one needs an unlocked device. Restoring an older
  backup still keeps this Outpost's PIN and ignores the backup's. If a backup made before
  this version has left your hands, choose a new PIN. docs/security.md now says what the
  PIN does and does not protect, and how long a PIN takes to guess each way.
- With a household PIN set, a device that is not unlocked can no longer record that the
  binder was made, which decided what the binder says has changed since.
- A household PIN is counted before it is checked, and PINs are checked one at a time,
  so PINs sent at once are held to the same five-then-one-a-minute as PINs sent one after
  another. Unlocking is counted by address and, for all addresses together, to thirty
  then one a minute; while that is spent, devices not yet unlocked are told "Too many
  wrong PINs on this network" and unlocked ones carry on, as do addresses that gave the
  right PIN in the last 30 days, held to their own five. Changing or removing the PIN is
  counted by the unlocked device. While many are waiting to be checked, or two from one
  address or device, more are refused uncounted ("Outpost is busy checking PINs").
- A typed network-share password that cannot be spared while another for the same user
  is unanswered is asked to wait five seconds, and a count shared by users past the
  bounded table is kept per server and only a wait clears it. A server is counted by the
  address Outpost connects to, written one way, and a user by the account the name stands
  for, so other spellings of either share the count; a user who signed in on a server in
  the last 30 days is always counted on their own.
- A typed network-share password is counted for its user and server when it is sent,
  not when the server answers, so passwords sent at once are held back as passwords
  sent one after another. The count for a user who is held back, or was wrong within the
  hour, is kept however many other user names are tried; the table of counts stays bounded.
- Wrong household PINs and wrong network-share passwords were counted in memory only, so
  restarting Outpost, or waiting for it to restart, started the counts again. They are
  now written to `held-back/` in the data folder as each try is made, and survive a
  restart and a power cut. They are never in a backup, and a restore leaves them as they
  are. A clock set back no longer holds a device or a share user back for longer than the
  wait they earned (before, setting the clock back an hour could hold a device for an
  hour).
- A file in a storage location is never read or written through a folder on its way that
  is a symbolic link leading out of every location (one put on a drive or share, say);
  before, only a link at the file's own name was refused.
  Wherever Outpost writes or deletes, this is now checked on a network share too (it was
  left out there, but for downloads and moving documents), and so is the last part of the
  path: the streets work folder, for one, was written into wherever a link at its name led.
  On a share the check gives up after a few seconds rather than wait on one that stopped.
- A guide or chapter opened at a heading no longer pulls the text back to it, while the
  page settles, after it is scrolled by find in page, a screen reader or the book reader.
- Deleting a household no longer asks the server for that household's places once it
  has gone, when the list of households took a moment to draw.
- Search counts every match, so every page can be reached.
- With several households, one household's searches no longer change which reference
  collections another's are asked of first, and the search index's figures count only what
  the current household can find.
- With search by meaning on, your own pages no longer rise above better articles in
  reference collections just for being near the question in meaning: meaning lifts a page
  only by how much nearer it is than the others found, since reference articles cannot be
  read by meaning at all.
- "How to preserve fish" finds the canning guide: "preserve" beside a food also finds
  canning, curing, smoking, salting, drying and pickling it.
- Which reference collections answered well for which words is remembered across a
  restart, so the likeliest are still asked first; **Erase everything** forgets it.
- "What to do for a burn" and "treat a burn" put first aid first, not encyclopaedia
  articles named for the injury (or "Ken Burns"): asked what to do about an injury or an
  illness, an encyclopaedia's article says what it is. The same holds for any question
  asking how to do something or what to do ("how to change a car battery"): an
  encyclopaedia's article counts a little less than a manual, a guide or questions and
  answers ("how to…", "how do I…", "what to do…", "treat a burn"); asked how something
  works, how long, how much or how many, or for a phrase such as "stop sign", it does not.
- A whole book found by its words says which chapter matched: a PDF's bookmarks name the
  chapter of each page, scanned pages read by OCR included, and are searched and shown
  as other documents' headings are. A PDF added before gets them with **Read text again**.
- "Bicarbonate of soda" also finds "baking soda" and "bicarb", and "accident and
  emergency" the other names for it: a name in the table of other ways of saying things
  with a small word in it never matched, as the small words are left out of a search first.
- **Run the full check** under Storage, Database also checks the search index against
  the passages it was built from, says in words when they differ, and offers **Build the
  search index again** instead of a restore.
- Encrypting a page no longer breaks the search index ("database disk image is
  malformed" from "Did you mean"). A passage retitled or retagged had been changed in
  place, which SQLite 3.54's erasing delete cannot then take out cleanly; passages are now
  put back under new numbers with their vectors, and both indexes are built again once at
  the update (a few seconds on a Pi), which also repairs one already broken.
- CSV numbers read by the file's own decimal mark, with ambiguous cells refused.
- Answers decline only when the model says the passages do not hold the answer.
- Stream errors on a full or unplugged drive fail the download, not the process.
- A download whose server sends no length and more than the stated size is held to
  that size on every attempt; the retry no longer takes and installs whatever it is sent.
- "Reclaim unused space" waits for writes under way, and blocks all writes, `/dav/` too.
- A refused reference import leaves nothing behind.
- Wrong-size search-by-meaning vectors are refused.
- A phone screen opened from a scrolled list starts at its top.
- Erasing a portable drive no longer lets a later merge remove things at home.
- A portable drive pulled out while it was written, and unmounted before the write was
  tried again or carried on after a restart, is no longer written onto the computer's own
  disk at its empty mount point: the write notes which drive it is for and refuses, in
  words, to write anywhere else. Only the drive's own folder is made, never the folders
  above it.
- Writing a portable drive again takes an item got for it whose write stopped just after it
  was put in place as fetched, rather than refusing it or downloading it twice; clears the
  temporary files a stopped write left (its own, by exact name); lists an item once when it
  is also copied from home; and says a download stopped at FAT32's limit is too large for
  the drive's format.
- Clearing road downloads from earlier versions no longer removes the file at the
  download's final name (never Outpost's own while unfinished), and keeps an extract the
  person asked to keep, under its own name.
- A backup slept through is made on waking, recorded once, and never written after
  shutdown; a backup is listed only after its check.
- Free space refreshed every 256 MiB of change.
- Network shares looked for again while any location is away.
- Manage and clean up no longer counts a download in progress as left over.
- The "Add all to library" count moves again.
- Archive pages whose names end in `.html` no longer answer 404 on reload.
- Bundled sheets update to the new edition.
- Updating an OpenStreetMap or OurAirports pack twice in a day works.
- A device's announcement can no longer make Outpost look up a name of its choosing.
- A weather place removed during an update keeps nothing.
- Names such as `constructor` from imports and devices are a `404`, not a `500`.
- Notes: "Try again" opens the page; Import's "Replace" leaves an encrypted page alone.
- Power screens no longer report a busy database as a change elsewhere.
- Emergency plans keep typed numbers; Supplies hidden fields no longer block saving.
- A wind from 360° is north in the nuclear simulator.
- The Sun tab moves to the new day at midnight.
- Mesh radio: a radio cannot rename another, and a long topic no longer wipes state.
- M4A or M4B files of thousands of parts no longer stall reading tags.
- The server no longer aborts ("FATAL ERROR: Error::New napi_get_last_error_info") when
  a database check or a count of map layers is stopped in the moment its worker loads
  SQLite: such a worker is ended only once SQLite has loaded in it.
- Very long Japanese or emoji file names are shortened instead of failing.
- A model reply stops where its reader stopped; Chat no longer scrolls you back down.
- A failed decryption no longer leaves the Encryption screen busy.
- An HF basis sentence is dated, not "(today)"; a map page made twice a day is one
  document; `formatDuration` never says "60 seconds".
- On a phone, the Directions sheet shows a walk's or a ride's climb and its steepest
  stretch under the totals, as the panel does.
- Many small layout fixes on phones and narrow windows.
- Road routes put Freilassing in Germany, Vancouver in Canada and Maseru in Lesotho: they
  use the same country outlines as the rest of Outpost, not a coarser copy.
- Road routes say **Great Britain** for the United Kingdom's roads when those are Great
  Britain's alone (England, Scotland and Wales), and no longer take a point in Northern
  Ireland as covered by them or join it to a road across the North Channel.
- A road route's start, end or via point pressed on the map is named in its messages by
  where it is ("The end (45.9237, 6.8694) is more than 40 km…", "the start (on the A40)"),
  not only as "the start" or "the end".
- Offline maps lists a map under the country most of its land is in, by the country
  outlines, not by boxes: Bavaria under Germany, a map imported from a file under its
  country rather than **Other areas**. A map of a part of a country (England, a region the
  regions layer knows) is of the part, not the whole country, and is named for it; a town
  finds its part from its place names (England, Ohio, Cumbria) without the regions layer.
- A walk's or a ride's reachable area, with walking and cycling built but the streets
  service stopped, says the service is not answering and where to look, rather than
  asking to add walking and cycling again. Troubleshooting lists the streets service's
  messages.
- Add a place: the kinds of nearby places read from the source file say what each takes
  after **Check size** ("up to 120 MB", the most they can take, from the source file's size), as the kinds from their
  own source did; a part of a country can be found in **Where?** before Geofabrik's list has
  been read, with **Read the list of parts** under the search, instead of choosing the
  country and pressing **Check size** first.
- Radio buttons and tick boxes grow with the text: at 200% the radio's dot no longer
  spilled out of its ring, and the source file's choices no longer looked half the size of
  their words. Their reach for a finger is at least 44 px at any text size, smaller text
  included.
- Walking and cycling asked for while another build runs (a source file finishing its
  download mid-build, or a second country) is a task queued behind it: it shows as waiting
  on Offline maps and under Downloads and tasks, can be cancelled from either, survives a
  restart, and starts once the service is free, building on what the one in front made. It
  was only written to the server's log, and never built. Asking again for places already
  being built or waiting says so instead of building them again. A build that cannot start
  (its source file removed meanwhile) says why by name, with **Try again** and **Dismiss**.
  Add a place says before the press whether the build in front is under way or waiting.
- Walking and cycling builds end truthfully. **Try again** asks the service again (it said
  the old failure again at once, so "Not enough free space" stayed after space was freed),
  is refused for places already being built, and a build dismissed and tried again shows
  if it fails again. A service that is not running is said at once ("The walking and
  cycling service is not running…", with what to do), also when its container stopped part
  of the way through a build, which was followed for ever and held the next build three
  hours. After a power cut a build the service lost as it restarted is asked for again
  (it ended "lost track"). The service no longer puts new streets in use after a cancel as
  a build ends, says when the disk filled as the streets were copied in (and removes what
  was half copied, here and on a USB SSD after a restart), keeps the streets in use
  answering during a build, and reads a request so that a line break in a name can never
  be taken as a path or as "remove"; names and paths with one are refused.
- Storage: Offline maps' figure and the locations' bars agree. Nearby places' records,
  which are in Outpost's database, were counted on the location of the file they were read
  from; they are now under Outpost's own data, and the row says how much of its size the
  bars do not show. Its places list no longer squeezes where and how big into a column of a
  word or two on a phone at 200% text.
- Satellite pictures of the view: Add this view leaves **Map** unticked where a map on a
  connected storage location already covers the view, and says so beside it ("A map you hold
  already covers this view"): one press fewer (eight, as before Add a place).
- Offline maps on a phone: a place's note ("Everywhere, at less detail", "Drawn on the map",
  "Home") is a line under its name instead of breaking after a dot; a kind a place cannot
  have takes no room in its row; at large text the size goes under the name, which was
  squeezed to a letter a line. A drawn area offers **Nearby places: Add**, opening Add a
  place for the same box, as Add a place offers them for an area.
- Words: nearby places' source is "OpenStreetMap, from a country's source file", and the
  Overpass messages send you to the country's nearby places on Offline maps rather than "a
  Geofabrik extract"; keeping a map area on a phone with no map yet links to Add a place
  rather than saying "Download a map region first"; a routes task's last stage is "Saving
  the roads for routes", not "Writing the network"; a satellite picture's update says to add
  the area again and choose a newer picture.
- Hills and heights no longer show the day they were downloaded as the day of their data:
  Mapterhorn gives no date, and Offline maps and **Check** say so. OS Open Names is dated by
  its edition (it was dated by its download too), so it is over a year old when its edition
  is, and is checked and updated through **Check for updates** like the rest.
- Walking and cycling under Docker: Compose passes `OUTPOST_UID` and `OUTPOST_GID` (1000 by
  default) to the streets service, which gives that user their shared folder; the test
  against the real service runs the service as root and Outpost as uid 1000, as Docker
  does, so a folder Outpost cannot write in fails the test as it failed on the Pi.
- Nuclear preparedness: with no population grid for the rings, the button is **Add
  population density for** the rings' country, opening Add a place with it ticked; it no
  longer said "Get layer data", a dialog that is gone.
- Celestial navigation's plotting sheet draws a line of position that passes more than
  eight miles from the position worked from; it drew an empty sheet. Its north arrow's N
  is no longer cut by the edge, and no name is put over the scale.
- The night sky's chart names the Moon, the planets and the bright stars on a phone; kept
  clear of every faint dot, it had room for one name. "True north" and "True south" sit
  beside the horizon, not across it.
- Home and the household book say the book is older than the repeaters when a repeater
  is added, changed or removed under **Radio → Repeaters** after a book with radio
  frequencies in it was made; they did not notice before.
- Japan's weather warnings, for a home in Japan: **Your prefecture**, chosen once for each
  household (the three nearest offices suggested first, then all 47), puts its office's
  warnings first, lifted or not. Until one is chosen, the three nearest offices are shown
  under **Nearest to Home** with their distances, never as Home's own: the nearest office
  is often not a place's own (Hakodate is nearer Aomori's than Sapporo's).
- A household's **Country** list puts the country worked out, and any within a few
  kilometres of home, first; they were among 236 in alphabetical order.
- A change made on a screen opened for one household no longer lands in another made
  current since on a different device. Keeping in touch, the household book, Supplies
  (stock, shopping list, Household), the garden, the log, routine checks, a new
  emergency plan or medical sheet: each names the household it was opened for, and
  if that is no longer current the save is refused with "This was opened for Home, and
  Outpost is now on Caravan. Nothing was saved." What was typed stays on screen, with
  **Switch back to Home** and **Open Caravan's instead**. Before, a phone left open on
  Home's plan replaced Caravan's with it.
- A form with changes not saved (Supplies' Household, an item, the shopping list, the
  household book's questions, Keeping in touch, a medical sheet, the garden, the log,
  routine checks, a new plan) stays on screen with what was typed when another device
  makes a different household current: it says so at once, Save waits, and **Switch
  back to Home** keeps the changes to save. Before, the screen was read again for the
  other household and what was typed was lost.
- Saving Supplies' **Household** with someone left out no longer deletes them from the
  People list without asking: if they are in no other household and have a medical
  sheet, Outpost asks first, as the People list does, and keeps the sheet, linked to
  nobody, with the household. Before, the sheet was left linked to someone gone and
  shown under the first household. A sheet already left so is listed as "linked to
  someone no longer on the People list", and can be opened and changed as before:
  changing it no longer moves it to whichever household is current. Whose it is now is
  chosen on the sheet, under **Whose sheet this is**.
- The limit of 200 emergency plans is each household's, as the guide says; it counted
  every household's plans together.
- **Weather and hazards** says once that a place is needed, in the tab that needs one; it
  was said above the tabs and again under them. The units sit with the forecast (wind and
  temperature) and the climate (temperature) rather than above every tab, so on a phone
  the tabs come a row sooner.
- A household's page draws one hairline between the last person and **Save people**, not
  two.
- On a short laptop window the screen in view is scrolled into the sidebar clear of the
  fade at its foot; it was put just under the fade, dimmed (Games, Garden, Heard on the
  radio at 1280 × 720).
- The small icon buttons (a PDF's Download original, Details, zoom) draw their icons at
  the size of the text: at 200% on a phone they were 15 px specks in 88 px boxes.
- The list of audiobooks, while it loads, holds rows shaped as a book's (icon, title,
  byline, facts), so nothing jumps when it arrives.
- The sidebar and the More sheet list the radio screens in the Radio screen's order:
  listening first, then learning, then planning and transmitting.
- **Repeaters → Get a list** on a phone, with no home to go by, folds every country and
  leaves Worldwide open; all open, the sources were about 4,000 px long.

### Security

- **Archive pages carry a second small script, for highlights.** The sandbox and its policy
  are unchanged; a page's own scripts can learn which passages of that page were marked,
  never notes, other pages or documents ([docs/security.md](docs/security.md)).

- **Network shares: a file server is sent no more than eight wrong passwords in any ten
  minutes, whatever user names are tried,** as well as five for each user. Several made-up
  names could otherwise get this computer, and the shares it already has connected, blocked
  by a NAS that blocks an address after repeated failed sign-ins.
- **A document kept on a network share is no longer shown, downloaded, read for its text or
  exported through a folder that someone with access to the share has swapped for a link
  into the rest of the computer.**
- **Taking everything out no longer follows a link put at the name of a document kept where
  you put it** (the README in the export says it was left out), and recording a map archive
  where it is now reads the file it checked.

- **A file is added only if it is the one that was checked.** Adding a Calibre book checks
  the file, then reads it; a link or another file put at its name between the two is now
  refused ("was replaced by something else while it was being added"). Every other direct
  read of a file in a storage location or on a drive (44 places) now asks the same guard
  that keeps Outpost's own lock files from being opened by name.
- **Outpost's own files on a storage location or drive are never read or written through
  a link.** Adding a storage location refuses a folder where a link, or anything that is not
  a file, has the name of Outpost's marker (`.outpost-location.json`), and leaves it as it
  is. A file of that name that does not read as Outpost's own marker (a person's file, an
  empty or cut-off one) is refused and left as it is too, never replaced; a marker saved
  again with a byte order mark is still read. The marker is written whole under a new
  name, flushed to the disk, and then put in place; these small files are read only up to
  the size Outpost's own have, so an oversized one is not read at all. A marker that is
  a link no longer counts as the location being there. A drive's `outpost-portable.json`
  and the records kept beside backups are read only as regular files at their own names.
- **A storage location cannot be Outpost's data folder or a folder that holds it** (a
  folder inside it, such as the default library, is still allowed). A location saved
  earlier that is, or holds, the data folder is shown as not used with that reason ("This
  folder is Outpost's own data folder…" or "This folder holds Outpost's own data folder…"),
  at start and at every check; nothing in it is used or opened, and the entry is kept until
  removed. The data folder's lock and its notes are never opened through a storage
  location, by any path to them. A first start whose default location would hold the data
  folder (`OUTPOST_DATA_DIR=/storage/internal/outpost-data` in a container) starts, with
  "Internal storage" recorded as not used and nothing written in it, rather than stopping
  with an error and restarting for ever. Every refusal to use such a location (an upload,
  with or without a location chosen, a move into it, a saved link, opening a file in it, a
  backup, an export, a map download) gives that reason and what to do, never "is not
  connected. Reconnect it"; it cannot be made the default or the place for a kind of
  content. A refused new location leaves nothing behind: no folder is made before every
  check has passed.
- **A query parameter given twice is answered with a plain 400**, not a server error, on
  browsing storage, looking at a drive, and searching a reference collection.
- **On macOS, the guards against a link swapped in for a file hold as they do on Linux.**
  Two did not there. A file opened from a storage location to be read (a map layer, a
  roads file, a reference archive, a release file) was opened and checked, then read again
  by its name, so a link put at that name after the check was followed, to any file
  Outpost's user can read; it is now read through what was opened (`/.vol` on APFS and
  HFS+; on exFAT, FAT and network shares, a second open checked to be the same file). And
  putting a file back at its own name after a refused move made, when a link had been
  swapped in for it, a second name for what the link led to (a hard link on macOS follows
  a link; on Linux it does not): a link is now put back as a link. Both needed someone
  able to write to the storage location. Linux and the Docker image were not affected.
- **A file added to the library from a folder is not kept if something is swapped in for it
  at the last moment.** A person's own file moved in, or recorded where it is, is checked by
  its name once it has been moved or recorded. What was swapped in is put back at its old
  name only if that name is free (never over a newer file there); otherwise it is left where
  it was moved to and the message says where. Nothing is added to the library either way.
- **A file moved in from another drive is removed only while it is still the file copied**,
  unchanged; one saved again during the copy is left where it is, and the person is told.
- **A document's file is never read through a link.** Opening it, reading its text, OCR,
  pictures, audio tags and moving it to another location all open it by its own name and
  refuse a link or anything that is not a file, with "This file has been replaced by a link,
  so Outpost will not open it."

- **A symbolic link in a storage root no longer opens the whole disk.** Paths are checked
  as written and again with links followed (on a Mac `/Volumes/Macintosh HD` links to `/`).
- **Erasing everything clears erased words from the search index's storage.**
- **What a person searches for no longer goes into the log.** At the default level each
  request was logged with its whole address, so every search's words, the place of every
  map tile and the names of backups landed in standard output and `docker compose logs`.
  A request is now logged by its method and the route it reached.
- **Erasing freed space after an encrypting save is tried until it has finished.** With
  the disk full it failed once and was never tried again, and Outpost then said nothing
  was left to erase; a stop at its last step left its table of zeros behind, so that
  **Reclaim** found no unused space. It is now tried again a quarter of an hour later and
  at the next start, the table left behind is removed at start, and "still erasing" is
  said until an erase has finished. A save whose erasing at once did not fit on the disk
  answered with an error although the page was saved encrypted; it now answers that it was
  saved, and the erasing is left to the task.
- **A drive updated without its contacts or documents no longer keeps them in its earlier
  copy.** An update kept the drive's old data on it as `data-before-update-…`, contacts and
  all. The update now says so before it starts and removes that copy when it leaves off
  contacts or documents the drive carried (a choice, **Remove the earlier copy**), and the
  last step lists the earlier copies on the drive with their dates and **Remove**.
- **A portable drive written without contacts, documents or a collection holds no word
  of them.** Their rows were deleted, but the search index kept their words (a contact's
  names and phone number among them) in its own storage, which compacting copied onto the
  drive. The drive's search indexes are now built again from what it carries, and the
  places, map-layer features and country figures of a collection left off stay at home.
- **Another device cannot delete several of a person's own files in one step**, or
  overwrite their own HTTPS key.
- **Reader pages are framed at a secret per-installation address** (`reader-token`), so
  web-app archives work without letting other sites read the library.
- **A model or embedding server address on the computer Outpost runs on** is accepted from
  another device only where a model server usually listens (Ollama, LM Studio and
  llama.cpp's ports under `/v1`, the default and `host.docker.internal` included); any other
  is set at that computer, or from every device with `OUTPOST_ALLOW_REMOTE_SETTINGS=true`,
  and Settings says why under the address. This computer includes its own network
  addresses, and the services named in `OUTPOST_KIWIX_URL` and `OUTPOST_VALHALLA_URL` when
  those are set (as in Docker) are held at any port. Each request is held to the same
  rules on the address it connects to. Link-local addresses are never used. The embedding server's address is now
  checked as strictly as the model server's, and one saved earlier that is no longer a
  valid address goes back to the default, `http://127.0.0.1:11434/v1`. An embedding
  server address with no path now means its `/v1`, as the model server's does.
- **In Docker, the computer is held at the addresses that lead out of the container to
  it** (outpost-tzn5). Another device could save `http://172.17.0.1:9999/v1` (what
  `host.docker.internal` leads to), the container network's gateway, or the computer's own
  network address, at any port, and Test then reached a program on the computer. Now the
  address `host.docker.internal` leads to, the default gateway in the container's routing
  table, the gateway of each of its networks, and IP addresses in `OUTPOST_ALLOWED_HOSTS`
  count as this computer when an address is set and when it is connected to, by address
  or by a name that leads there. The computer's own network address cannot be seen from a
  container: the IP addresses Outpost has been opened at count when an address is set,
  and listing it in `OUTPOST_ALLOWED_HOSTS` holds it for certain. Where a model server
  usually listens stays open from every device.
- **Downloads and saved web pages never reach a link-local address**, nor where a cloud
  machine keeps its own settings, even with `OUTPOST_ALLOW_PRIVATE_DOWNLOADS=true`.
- **Reference pages can be framed only by Outpost itself**, and their reports of the page
  on show go only to Outpost's reader, at whatever address Outpost is opened by. A frame
  inside an archive page that shows another of its pages is left empty.
- **Quick search failing to load no longer blanks the app.**
- **A search-by-meaning import refuses a line over 1 MB.**
- **The MCP endpoint is switched on only at the computer Outpost runs on**, compares the
  whole origin, and refuses forwarded or outside requests.
- **The mesh radio link** is set up only on the computer itself, keeps passwords out of
  the database, and closes outside broker connections; a restore or a portable drive no
  longer carries it or the MCP switch to another machine.
- The MQTT broker limits wrong passwords and unsigned connections per address.
- Learning progress cannot fill the disk.
- A download stops as soon as more arrives than it should.
- **A NAS that is switched off no longer stops the map**: storage checks wait elsewhere,
  five seconds at most.
  On the first Pi with its NAS blocked, health then answered within 21 ms and tiles within
  70 ms over 90 seconds (the map had stalled 10 to 25 seconds at a time). The check stays
  every 30 seconds: every 5 seconds cost about 1.3 ms of processor time each.
- **Devices on this network** no longer marks other devices "this computer" because macOS
  loopback and tunnel interfaces carry link-local addresses (16 November).
- **Storage → Manage and clean up → Installed** lists map layers (Natural Earth, airports,
  OpenStreetMap extracts) as a kind of their own rather than with the radio data.
- **What is written to storage is read back** against a checksum per megabyte, and a bad
  part is fetched again; added after a NAS share lost a 4 KiB block of a 2.3 GB file.
- Geofabrik extracts are held to their published MD5, and a failed file is deleted so
  **Retry** fetches it again.
- A test fails when the server asks a host that `docs/security.md` and `docs/offline.md`
  do not both name.
- **A server under test can reach nothing but this computer** (outpost-47jp). The
  end-to-end suite's offline guard watched only the browser, and the server's settings name
  the real map and terrain hosts by default: a review run that left Map ticked fetched about
  4 MB from build.protomaps.com and 2 MB from download.mapterhorn.com. Every server test
  process and every server the end-to-end suite starts now refuses any connection, name
  lookup or datagram that is not to loopback before it leaves, in words naming the host,
  and the test that tried it fails (`apps/server/test/outbound-guard.ts`). Only the test
  harnesses load it.

### Who is told what is asking

- Wikidata and Overpass show the client name they are sent, word for word, and wait for
  the person to agree.
- Finding a known route shows the same name beside its server.
- Repeater lists are fetched under the plain name "Outpost (self-hosted offline
  library)".
