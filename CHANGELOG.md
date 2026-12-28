# Changelog

All notable changes to Outpost are recorded in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Releases are tagged `v<major>.<minor>.<patch>`.

## [Unreleased]

Everything below is the first version of Outpost. It will be released as 0.1.0. These
notes are for someone deciding whether to install it. The full record, every entry as it
was written while the work was done, is kept unchanged in
[CHANGELOG-in-full.md](CHANGELOG-in-full.md). Nothing was released before, so there is no
"Fixed" section: a fault found on the way is part of its feature's entry.

**Not yet tried.** What has not been tried with real hardware, real data or a real
browser is listed by feature in [docs/testing-status.md](docs/testing-status.md). Each
entry below says so where it applies; in short:

- Highlights on pages of reference collections have not been tried in a real browser.
- Place names got for a portable drive, and routes carried on one, have not been tried
  against the real sources or a real USB drive.
- Hills in a walking and cycling build have not been run against a real Valhalla. On a
  Raspberry Pi 5 the heights were made (about 7 minutes for the United Kingdom), but both
  builds tried with them failed for another reason: they worked on a NAS over SMB, which
  Valhalla cannot build on. A build no longer works on a network share; one with hills on
  the Pi's own card or a USB disk has not been run yet.
- The Raspberry Pi installer was run on a Raspberry Pi 5, and `nas-share.sh` was tried
  against a Synology NAS; no other hardware is recorded.
- The models for answers and Chat were compared on a Mac; one, `lfm3:1.7b`, has been timed
  on a Raspberry Pi 5 with 8 GB (about two minutes a reply), and none on a 4 GB board. The
  45 questions that measure real models are run by hand; the test suites never contact a
  model server.
- For first aid questions, the order of results was measured by replaying a real
  library's recorded searches; which passages that library's books now show was not.

### Added

**Outpost as a whole**

- **One program for a household.** One server gives the web app to the devices on your
  home network from one SQLite database and a set of folders. It runs as a packaged app
  that needs only Node (26 or later; on an older Node it says so and stops), or in Docker
  on `linux/amd64` and `linux/arm64` with kiwix-serve beside it.
- **A web app from phone width up**, with light and dark themes, a keyboard command
  palette, and every screen reachable from the navigation on any screen size. Quick
  search finds screens and Settings sections by everyday words, and lists the shortcuts.
- **Text size and units.** **Settings → Appearance** sets the text size, a 24-hour or
  12-hour clock (UTC is always 24-hour) and heights in metres or feet. Screens fit at
  150% and 200% text, and controls on phones are 44 px. One limit: on a 320 px phone at
  200% the journey diagram on **How search works** is drawn at the normal size with some
  labels cut short; the sections below it say the same at the chosen size. At the
  largest text on a 320 px phone, Sudoku's buttons, the radio calculators' drawings, a
  long repeater callsign and a screen's quick start line fit, the hour grids of the HF
  planner and radio plans grow with the text, and the sidebar breaks "Preparedness"
  between syllables rather than where it meets the edge.
- **Households.** One Outpost can hold several households, with one current at a time.
  Each has its people, country, home place, plans, supplies and medical sheets. A screen
  opened for one household refuses to save into another made current since on a
  different device, keeps what was typed and offers to switch back. A portable
  household's mark on the map opens its card, with Directions and We're here now.
  Someone just added to a household stays on its page once saved, rather than the list
  reading "Nobody yet" until the page is opened again. A person's kcal and litres fields
  go two or one to a row on a small phone or with larger text, rather than cutting the
  table's 2,250 kcal to "225".
- **Background tasks you can see.** Long work is a task that can be paused, resumed and
  cancelled, is retried, survives a restart and says what it counts ("3 of 12 files"). A
  power cut does not use up an attempt; a task running when the server died three times
  in a row is not started again. Work that needs a lot of memory waits while less than
  1 GB is free (or less than 35% of a container's limit) and says what it waits for.
- **One Outpost to a data folder.** A second one started on a folder in use stops and
  says where the first is running. The lock goes with the process, so a crash or power
  cut does not leave Outpost refusing to start.
- **Close to no cost at rest.** Screens and the server do not poll or draw while idle; a
  background tab asks the server for nothing and closes its live stream after a minute.
  The first load is 262 kB gzip (it was 1.1 MB).
- **Help inside the app.** Every documentation page, grouped, offline and found by quick
  search, with quick starts for maps and radio for whoever did not set Outpost up, and
  set-up guides for the Raspberry Pi and for search and chat.
- **Finding and choosing.** Wherever a country is chosen the drop-down can be typed into.
  A failing screen offers **Reload** and **Home**. Plans, devices and scenario sets
  refuse a save from an older copy and offer a choice, so a change saved elsewhere is
  not overwritten.
- **Saying what is going on.** While a slow server is awaited at start-up the screen says
  it is connecting, then still waiting; one that does not answer is named by its address,
  not said to be on this device, and the app carries on by itself once it answers. Quick
  search names the library when only the library has nothing, with no "Did you mean"
  under screens that matched. A document or plan that is not there says so as the page's
  heading, with a way on rather than **Try again**. Cancel or Remove on a download hands
  focus to the next row, not the top of the page.

**Library**

- **Documents.** Upload PDF, EPUB, Word (.docx), Markdown, text, CSV, JSON, HTML and
  images. The type is checked by content, duplicates are found by checksum, and
  originals are kept unchanged, with titles, authors, categories, descriptions and tags.
  A new document has one name in the upload summary, its reading task and the list.
- **Reading PDFs.** A PDF viewer that loads by byte range; a book found by its words says
  which chapter matched, from the PDF's bookmarks. PDFs are read for text in pieces, not
  loaded whole; those being read at once hold at most 512 MB between them, and one that
  would go past that waits and says so.
- **An EPUB reader** with contents, cover, chapters in order, pictures, footnotes, tables
  and links between chapters; the place reached is kept per device. Books with DRM are
  refused; fixed layouts, audio, video, MathML and scripts are not supported.
- **Markdown documents and books.** Markdown is shown formatted, with `mermaid` diagrams
  and signal figures drawn as images that follow the theme. A book can be a folder of
  chapters with contents and previous and next links; chapters are found by search.
  When a Markdown file has gone from its drive behind Outpost's back, the text read from it
  is shown with a line saying the original is missing, in place of a download link that
  could only fail.
- **Word documents.** Words, headings, lists and tables are read for search and shown as
  text, and a picture as its description (alt text); hidden, deleted and moved-away text
  and comments are not. A carriage return, and a page or column break inside a
  paragraph, end a line (both were dropped, joining the words either side). A document of
  up to 512 kB of XML a part is read with mammoth, measured at under 200 MB at that
  size; a larger one is read a piece at a time (under 200 MB measured), as text with its
  headings, and only its first 4 million characters are kept.
- **OCR for scanned PDFs and images**, optional and off by default: Tesseract in
  WebAssembly as a resumable task, English built in, other languages from a data file.
  Its offer above a page or picture takes at most half the room and scrolls beyond that:
  on a small phone with the largest text it left the picture no height and its viewing
  controls under the bar of screens.
- **Save a web page.** One page is fetched and its article kept as a searchable document
  with its address and date, previewed first. Nothing is crawled or fetched again, and
  pages drawn by script are refused.
- **Audiobooks** from a zip or audio files, played from the server with speed, skips,
  lock-screen controls and the place kept per device. **Explore → Audiobooks** links to
  15 public-domain LibriVox recordings; Outpost never fetches them itself. A file or link
  already at a new book's folder name is never written into or removed.
- **Import from Calibre.** Copy the books or use them in place; the Calibre folder is
  only read. Search and the library's list find a book by its series. Removing a book
  used in place, from the library, a clean-up or a merge, only forgets it: the server
  never deletes a file it did not put there, whatever the request asks.
- **Pages made in Outpost on paper.** Map pages, HF predictions, coverage maps,
  communication plans, the contacts sheet and sun times offer **Save as PDF**, **Add to
  library** and, where possible, **Share**. The PDFs carry their words as hidden text so
  search finds them, and Arabic and Hebrew paragraphs wrap in the right order.
  An HF prediction, comparison or coverage map, a power plan, a medical sheet, a satellite
  pass and a sheet of sun times are titled, and their files named, with the day before the
  names ("hf-prediction-for-16-nov-2026-london-to-edinburgh-20-m.pdf"), as a communication
  plan's are: a file's name is cut at 80 characters, and a long name cut the day off.
  A coverage map's hour comes with its day, before the transmitter's name ("HF coverage
  for 16 Nov 2026 at 12:00 UTC, London, 40 m, reliability"), so that two maps at different
  hours never share a file name. The key to the shares of days keeps each entry on one
  line ("10 to 29%" broke after "to").
- **Reference collections.** Kiwix (ZIM) archives such as Wikipedia are read through
  kiwix-serve behind a sandboxing proxy, with search and title suggestions. PDFs inside a
  collection open in the viewer and can be copied into the library, where they stay when
  the collection is removed. An archive already on a storage location can be registered,
  and a collection updated to a newer version. A collection is called ready only when
  Kiwix is serving it; when it is not, the reader says so and Outpost asks Kiwix to load
  its library again. Removed with its file, an archive's space was not freed while Kiwix
  ran, as kiwix-serve keeps an archive it has opened open (seen on a Pi with an archive on
  a NAS): a kiwix-serve Outpost runs itself is now restarted, a second or two without
  reference pages; one in another container, as with Docker Compose, cannot be, and the
  removal says its space is freed when Kiwix restarts (`docker compose restart kiwix`).
- **Highlights on reference pages**, with a note, from the reader: listed for the page
  and the collection, found by search, copied to Notes, and kept when a collection is
  updated or removed and added again. A passage whose words are gone from the page stays
  listed but is not marked. Not yet tried in a real browser. The address of a highlight
  since deleted, and the reader opened at a collection since removed, say so as the
  screen's heading with the way on, where they offered **Try again** and no way back.
- **Learning.** Progress through reference collections is kept per learner (pages, time,
  done), through updates, and can be printed. **Library → Learning** asks who is
  learning before anything is recorded, lists collections not yet started by category,
  and counts videos watched apart from pages marked done. Books, PDFs and maps do not
  count.
- **A catalogue to download from.** Kiwix archives, official handbooks and textbooks
  fetched as PDFs from their publishers and pinned by size and SHA-256, and radio
  reference sheets and books from LogBook73 that ship with Outpost and need no
  connection, with 22 packs fetched together. Kiwix's `robots.txt` disallows every
  client; its archives are kept by the owner's decision, and Outpost fetches only when a
  person presses Download. Entries whose terms allow non-commercial use only say so in
  their licence line, on the row, in the download dialog and on a portable drive: among
  them three Health Canada guides to extreme heat. [docs/sources.md](docs/sources.md)
  records every source considered, its licence and its use.
- **Downloads.** Pause, resume and retry; transfers that carry on across mirrors;
  checksum checks; a shared speed limit; a queue forecast and history. A download is held
  to the catalogue's size, and what is written to storage is read back against a checksum
  per megabyte, with a bad part fetched again. A download that stopped says it is waiting
  to retry, or for a connection, before saying why, in words rather than the network
  library's ("terminated"). A link at a file's name counts as taken even when it leads
  nowhere: a download or a copy from the catalogue takes the next free name, or is
  refused, and is never written through it.

**Notes**

- **Pages.** Nested pages with headings, lists, task lists, quotes, code, tables, images,
  callouts, toggles, page links and document embeds, in a block editor with a slash menu,
  Markdown shortcuts and a formatting bar above a phone keyboard.
- **Keeping pages in order.** A page tree with drag and drop, moving by touch or
  keyboard with undo, backlinks, favourites, recent pages, templates, a trash with
  restore, and **Filter by name** across every page.
- **Saving.** Autosave detects a conflict; there is no live co-editing. Attachments have
  their types checked by content. A page or the whole workspace exports as Markdown with
  links and attachments. **Earlier versions** of a page are compared beside it and
  restored; for a page in the trash they say to restore the page first rather than offer
  a restore that fails, and for a page that is gone they say so rather than offer to try
  again. Versions saved within the same minute are listed to the second, so that they can
  be told apart, and the comparison's "As it was on" gives the time as the row chosen does.
- **Imports.** Markdown, HTML, text and CSV as pages and PDFs as documents, singly or in
  a ZIP, including Notion's "Markdown & CSV" export. A plan is shown before anything is
  written, and hand-written pages are never overwritten. Each file is converted in a
  process of its own with a minute and 1 GB; an import can be stopped and continued
  without duplicates. With no pages yet, Import, Trash and the templates are offered
  once each.

**Search, answers and chat**

- **Search across everything**: documents, notes, collections, catalogue entries, places
  and tracks, with phrases, exclusions, prefixes, English word forms and no need for
  accents. Titles, tags and headings weigh more; passages are highlighted and PDFs open
  at the matching page. A position typed as the search ("54.4542, -3.2116", a grid
  reference) offers the map there. A search longer than 500 characters is cut there
  instead of refused; a filter that finds nothing stays chosen, at 0; an address past the
  last page of results opens the last page.
- **Questions in plain words.** Irregular word forms and other names for a thing are
  joined ("bicarbonate of soda" finds "baking soda"). When no page holds every word, the
  closest are shown under "No result has every word; showing results with some", and the
  empty screen says which words nothing in your library mentions.
- **First aid questions.** Asked what to do about an injury, the first aid source that
  says what to do comes first and each result shows the passage that says it. By replay
  of a real library's recorded searches (19 December 2026) the leaflet that says to cool
  a burn is first for "what to do for a burn" instead of twelfth, and no question of 165
  is worse; which passages that library's books now show was not measured. A first aid
  source is still not found when it lacks a word that only says what to do ("stop" in
  "how to stop severe bleeding"). See [docs/search-ranking.md](docs/search-ranking.md).
- **Reference collections in search.** Their articles are added below your own results
  as each collection answers: three archives at a time, 8 seconds each and 30 in all,
  with a note naming any left out. Title searches, a tenth of a second each on a Pi, no
  longer go one at a time (never more than four at once); thirty archives had waited
  three to six seconds for their titles alone. They are no longer left out without a word:
  on a Pi, straight after 165 searches, the next 14 had none. A kiwix-serve busy with
  searches is waited for instead of taken for gone, and collections whose drive or share is
  not answering are named as missing, and searched again as soon as it answers.
- **Search by meaning**, optional, as one switch. The built-in model (all-MiniLM-L6-v2,
  23.7 MB) is small and English-only, runs in WebAssembly and downloads nothing at run
  time. Reference articles cannot be read by meaning at all. On a Raspberry Pi, Settings
  gives the Pi's time to build the index first (about four minutes a thousand passages),
  not a laptop's. While the index is being built, or after a build stopped part-way, a
  search by meaning says how many passages it has read, also when it finds nothing.
- **Answers from your library.** A model you run yourself (Ollama, llama.cpp's server,
  LM Studio) writes a short answer from passages of your documents, notes and chapters,
  with citations, the passages listed and a warning on medical, first-aid and
  food-preserving sources. Outpost includes and downloads no model; this is off until
  set up, and answers do not read reference collections. When Ollama is not found, the
  message says where another address is entered from the screen it is read on.
- **Chat** with a model you run yourself. Conversations are kept on the server for every
  device; with no accounts, anyone who can open Outpost can read them, and the screen
  says so. **Use my library**, off by default, answers from your passages with
  citations. With Ollama, a model that thinks through its whole allowance and writes
  nothing is asked once more with thinking off, and the reply says so.
- **Looking things up in Outpost.** Chat can let a model read places, layers, supplies,
  plans, weather, sun and compass, radio, the catalogue and the library, citing where
  each fact came from: read only, off by default, by area. Contacts, keys, encrypted
  pages and board files are never readable. The same tools are offered at an MCP
  endpoint, `/mcp`, off by default.
- **Which model.** Seven models were compared on a Mac for answers and looking things up.
  The one to start with is `lfm3:1.7b`; `llama3.2:3b` stays as the most reliable on
  answers from the library. On a Raspberry Pi 5 with 8 GB `lfm3:1.7b` took one to two
  minutes an answer that looks something up, and the screen and the Chat model picker say
  so, and say "not timed on a Raspberry Pi" of the others.
- **How search works**, a screen that shows the real prompt and how sources are fenced
  off. **Run the full check** under Storage checks the search index against the passages
  it was built from and offers to build it again.

**Maps**

- **Offline maps of the places you choose.** A map is cut from a remote archive for a
  ready-made region or a box you draw, with the exact size shown first, and served with
  styles, fonts and icons that ship with Outpost. A `.pmtiles` file can be imported.
  New downloads depend on the map source staying available. How large an area can be
  worked out follows the memory left: on a Raspberry Pi given 1 GiB, about 4 million
  tiles (Great Britain to zoom 15 is about 2 million); a larger one is refused first, in
  words. A damaged or hostile map file is refused before it can take much memory.
- **Offline maps, managed place by place.** Each place lists what it holds (the map and
  its detail, hills and heights, routes, nearby places by kind) with how much, how old
  and where; each kind is added or removed on its own, and **Remove…** says what goes and
  how it comes back. A set held for part of a country is said to be for that part, and a
  map of an area kept inside a country is named for the area, failed or not ("Map: In
  part"). Each download is named for what it fetches and shown once, its figure moving as
  the bytes come; a source gone quiet, or one answering with an error, is said to be, with
  what to do. Check size says where there is not room, with the figures, before Download.
  A repair, a walking and cycling build's **Try again** or **Cancel**, or reading the list
  of a country's parts that fails says so as an alert, so a screen reader reads it out.
  Removing a place never deletes a file you imported (a map, hills and heights, nearby
  places): it says they stay where they are, and counts only what it frees; it deleted
  them. A file sent to Outpost is its own copy, and goes with its set. Deleting a map's
  own file from its line says it is yours and cannot be downloaded again. On a small phone with large text a place's map lines put their buttons under
  them, where **Change detail…** was drawn over the words.
- **Finding places** offline from GeoNames; for Great Britain from OS Open Names, with
  postcodes however typed; and by street name from OpenStreetMap, read from a country's
  source file. Street names only: no list holds house numbers, and a whole address finds
  its postcode and street and says so.
- **Hills, heights and contours** from a terrain download: hill shading, contour lines
  traced in the browser, and the height of the ground under the pointer.
- **Satellite and aerial pictures** from local files: NASA's Blue Marble for the world,
  Sentinel-2 scenes for small areas (day, cloud, size, licence and cost shown first), and
  aerial photographs for small areas in New Zealand (LINZ) and the lower 48 United
  States (USDA NAIP).
- **Your own places and routes.** Saved places with sixteen icons, routes with elevation
  profiles, measuring, markers, and GPX, KML and GeoJSON import and export; an export
  imported again gives back the same routes and places, with their names, descriptions,
  colours, icons, favourites and waypoints, in any of the three. An export of many long
  recordings is sent a route at a time, so it does not run the server out of memory.
  Coordinates include British
  National Grid and Maidenhead locators. A track can be recorded as you walk; it runs
  only while the screen is on, goes on when you leave Maps (closing the tab asks first),
  and holds back a fix that jumps further than 70 m/s could go until the next one
  confirms it.
- **Directions by road.** Routes are built on your computer from a country's
  OpenStreetMap source file, downloaded or one of your own, and planned as soon as both
  ends are known, with stops. A damaged source file can have only its damaged part
  fetched again. A point that cannot be joined to a kept road is told it is too far from
  a main road. In a drive's GPX file the line for a stop ("Via Reims") is where the route
  meets the roads at that stop; it was at latitude 0, longitude 0, off the coast of Africa.
  Such a file imported again gives back the route's own line: its directions were read
  as a second line of straight strokes from junction to junction, and the distance came
  out about twice as long. The list of saved routes gives each distance in kilometres or
  miles as chosen, as each route's own page does; it was always in kilometres.
- **Walking and cycling**, built by a separate streets service (Valhalla), with the area
  reachable from a point. A build asked for while another runs waits behind it as a task.
  Where hills and heights are installed a build uses them, so walks and rides prefer
  gentler ways where that costs little, and Directions shows the climb and the steepest
  stretch. Hills in the build have not yet been run against a real Valhalla. On a
  Raspberry Pi 5 the heights for the United Kingdom took about 7 minutes and 2.2 GB (the
  screen now says so before the button, one time for the whole build with the heights
  counted in; it said 27, as a second time beside the build's), but the build tried with them failed:
  it worked on a NAS over SMB, where Valhalla could not save its boundaries database.
  With that database kept on the streets' own disk, a second try (24 December 2026)
  passed the boundaries and stopped in the tiles stage: Valhalla renames a file over one
  it still holds open, which a network share refuses. So a build no longer works on a
  network share: **Where it works** offers this device's own disk and USB disks, says in
  one line why the NAS is not there, and a NAS named anyway is refused; a build asked for
  on one before this works on this device's own disk and says so once. Source files can
  still be kept on the NAS and read from there. A failed build says the line of
  Valhalla's log that names the cause, not its last three lines.
- **Sun and daylight.** First and last light, sunrise, sunset, noon, day length, nautical
  twilight and moon phase for any place and date, worked out on the device; the grey line
  over the map; and sun times on paper for two weeks, a month or a year.
- **Line of sight** between two points over installed terrain, with the Earth's curve and
  the first Fresnel zone. It is geometry, not a coverage prediction. From the keyboard,
  Enter on the map puts the point being chosen at the centre, as it adds a point when
  measuring; with any tool in hand the map's spoken name no longer offers Shift F10, which
  opens the map's menu only while browsing.
- **Estimated radio range from a point.** Line of sight alone, or the reach of one of
  five radios (2 m and 70 cm handhelds, PMR446, CB, Meshtastic at 868 MHz), coloured by
  strength with a key in words, and counting the repeaters held inside it. The shading
  is where a link should work at about 9 places in 10. Built-up land and woods are read
  from the installed map along every path and at both ends (ITU-R P.1812-8), or chosen
  by hand for the whole map; a small town whose map draws its buildings but no land use
  counts as built up to 25 km out, while a farm or a row of houses along a country road
  stays open. A phone working offline has no land use and says so. Each
  radio's figures are for its own aerial held at the head, from published measurements.
  On flat ground two 2 m handhelds reach about 4.4 km in open country and about 0.8 km
  in a town. Checked against published models, not yet against real contacts: within
  3 dB of plane-earth loss on open ground to 10 km and mostly within 8 dB of
  Okumura-Hata from a mast; between two handhelds among buildings at 433 MHz it is 9
  to 19 dB cautious, so that reach is drawn short; over an open plain toward higher
  ground on 2 m it is about 10 dB generous. CB is the roughest. The rainbow of colours
  is hard to read with some colour blindness; the key's words and the card's figures
  say the same. Where the terrain held runs out before the radio does, the usual reach is
  said as "at least" that far and no circle is drawn at the terrain's edge; the household
  book's repeater tables say it the same way, and a share within 10 or 25 km is said to be
  of the ground held where the terrain runs out sooner. With several sets of terrain (a
  large area at little detail and finer ones over it or beside it), each place is read
  from the sets whose areas hold it, at the detail each holds: a range read over an
  imported set of one zoom alone no longer shrinks to about 2 km once terrain for somewhere
  else is installed, and over a coarser set it is read in its own detail, not the coarser
  set's. Beside
  repeaters' ranges only the point's is shaded, so that its colours mean what its key
  says; theirs are left as outlines, which the ranges' key then shows as an edge, and
  each circle is named, its distance with whose it is. A ring's distance is written along
  it wherever it is on screen, not once at its top, where on a phone it fell under the
  keys or off the map.
- **Print or save part of the map** on A4, A3 or US Letter at a fixed scale or to fit,
  with scale bars, north, a grid, credits and optional magnetic north. The notes on what
  is drawn and the credits are measured first and the map takes the rest of the page;
  notes that would leave too little map go, whole, on a second page, and the credits
  always print whole on the map's page. Repeaters, nearby places, households and the
  route from Directions print as the map shows them, each with a key in words, and the
  dialog names what is showing but does not print. Stations heard on the radio print each
  on its own with its name and age, never gathered into a "2 stations" disc that paper
  cannot open. Nothing is sent to the server.
- **Find a route by name** in OpenStreetMap: the one map feature that needs the
  internet. It names the server first and asks nothing until **Search**.
- **Maps on a phone, a tablet and a wide screen.** On a phone the map is a search bar,
  the map and a sheet, and each tool (Directions, Measure, Line of sight, Print, Draw a
  route, Save a place) has a bar and sheet of its own. **Back**, on a phone and a wide
  screen alike, closes the last thing opened or puts down the tool in hand rather than
  leaving Maps, and a place or route being changed is asked about before anything puts it
  away. After a reload Back leaves Maps at once, also where the browser answers it by
  loading Maps afresh: it then sometimes showed Maps again. Downloading an area is **Keep a map of…** everywhere. On a wide screen the map's
  buttons have a lane of their own: no key, card or notice lies over them at any size
  (the grey line's key covered Layers at 1024 by 768), and messages come up beside them,
  above the readout and above a card they would cover, and leave presses to the map
  around their own buttons. The keys over the map take at most three tenths of its height
  and fade where there is more to scroll to, as the column of buttons does. Print fits its
  box below the keys and, with its card in the panel, into the whole height of the map;
  a point's range is fitted below the keys too. Measure's button that forgets the points
  is **Start again**, as in Directions and Line of sight. After a rename (a route just
  saved in Directions, a name on a Details page) the keyboard goes back to **Rename**
  once it is drawn again: on a slow device it could fall to the start of the page. With
  the panel open, the first stop on Maps is **Skip to the map**, past the sixty or so in
  the panel. Whatever was fitted last (a route, a range) is fitted again when the map
  changes size until the map is moved: a stop added on a phone gives Directions' bar a
  third row, and the start lay under it and the end under the credits. On a
  third row, and the start lay under it and the end under the credits. On a phone a
  point's range, or what is reachable from a point, is fitted into the map above its card
  where the card has taken the lowered sheet's place: on a 320 by 568 phone it was fitted
  into a strip under the search bar, a disc the size of a fingertip.
  once it is drawn again: on a slow device it could fall to the start of the page. On a
  wide screen a fitted route keeps clear of the search box and the readout by as much at
  the top as at the foot, so its middle is still the centre the cross marks, as a fly's
  and an opened place's are: it landed some 26 px below it. On a wide screen a saved place
  or route opened from the search box or a list, or a saved drive from Routes, gives the
  keyboard to its way back in the panel, Find a route to its field, and **Hide this panel** and the button that shows it again hand it to each other:
  it fell to the start of the page. Where the column of buttons over the map is taller than
  the room it has (the largest text on a short screen), it scrolls: its buttons were
  squeezed until their icons were a few pixels high. A place typed or changed in the wide
  panel's form is asked about before its **← Places** or **Cancel** throws it away, as on
  a phone: it went unasked.
- **Several overlays at once.** Repeaters, heard stations, mesh radios and nearby places
  can be on together: the words of one source are drawn over every source's marks and
  give way where they would overprint, and a press on a mark's words opens it as a press
  on the mark does; a press elsewhere closes a repeater's or a heard station's card.
  The Night (red) style draws them all in its reds, nearby places, food marks and
  repeaters' marks among them; saved places' names are light on dark there, as the map's
  own are, and the grey line's key is drawn in the same reds. A disc that stands for
  several heard stations has their number in it. The repeater whose card is open is drawn
  over heard stations, its callsign always written; a heard station's mark is edged in
  ink, so that APRS's orange stands out on a walk's, on paper too; and several imported
  files drawn at once are credited in one line. A heard station's card says what it is and
  which source heard it without the same word twice: an aircraft's said "Aircraft ·
  Aircraft".
- **Reference layers over the map**: published data, each layer on its own switch, with
  publisher, dates, licence and accuracy on every record. Sources are fetched only on a
  press after the size is shown (Natural Earth, OurAirports, OpenStreetMap, Wikidata,
  WorldPop, Switzerland's emergency meeting points), and CSV and GeoJSON can be imported.
  Two imported files never hide each other's places as duplicates; the same file brought
  twice is still recognised, and places an earlier version hid that way come back. A place
  listed twice in one file, the same in every way, is drawn and found once. The layers'
  colours follow a switch between the light and dark themes without leaving Maps.
- **Food, water and fuel nearby**: shops, markets, food banks, water, fuel and pharmacies
  from OpenStreetMap, with the nearest of each kind offline, plus the Food Standards
  Agency's registered shops in the UK. Flood zones are for England only (Environment
  Agency, with its own caveat). Airport radio frequencies are marked not for navigation.

**Radio**

- **Repeaters.** A repeater database of your own, used offline; Outpost ships none.
  Import from the RSGB ETCC's lists, CHIRP, the WIA, Hearham or any CSV or JSON,
  previewed first, or fetch a list on a press where the source allows it. Outpost
  scrapes no page and gets round no sign-in. Export as CHIRP CSV (check before
  transmitting).
- **A repeater's estimated range.** On 2 m and 70 cm it is where a typical handheld
  should get into the repeater, with the repeater's aerial taken as a little better than
  a handheld's (3 dBi), or **Line of sight only**. Other bands stay line of sight and the
  card says so. A range stays on the map after its card is closed; while no card is
  open, a line under the search box names whose ranges are drawn, with their key and
  **Hide**.
- **HF propagation.** Reliability, signal-to-noise, MUF, FOT, HPF and LUF, hops and
  take-off angle for every band from 80 m to 10 m and four modes, from VOACAP in
  WebAssembly. Every answer names the source of its sunspot number and is never called
  live; bands an antenna model cannot cover are marked **Not modelled**, and long wires
  are labelled approximate. VOACAP's data is one checked download, not shipped.
- **HF coverage maps, communication plans and a contact log.** Coverage is the engine
  run for each cell of a grid over the map view (up to 2,304 cells, no smoothing). Plans
  set stations, hours and bands with primary and alternate bands by a stated rule. The
  log takes contacts typed or imported from ADIF and sets them beside the predictions.
  On a phone the caption of a plan's table for the chosen hour, and of the log's table of
  where the entries fell, runs across the table: it was a column a word wide. On a
  printed plan's world, stations a few kilometres apart no longer have their names
  written one over another; a third or later station with no room there for its name is
  marked by its number, which the table of stations gives before the name. On a narrow
  phone at the largest text, the band in the
  planner and in coverage, and a plan's first and last hours, are shown in full, each
  drop-down a line to itself: they read "4…" and "0…".
  "Callsign" is one word on every radio screen, Contacts and their PDFs: a plan's station
  dialog, its notes and the licence pages said "call sign".
  On a printed plan, which band for each pair stands in a plain grey box at the top: it
  was in the red box with the alert mark that is kept for what must be done now.
  A plan's PDF is named with its day first ("communication-plan-for-16-nov-2026-family-net.pdf"),
  so that a long plan name is cut short and the day never is: it could end "…-for-16.pdf".
  An entry the log refuses puts the cursor in the field to put right; it stayed on **Add to
  the log**.
- **A second HF model (ITU P.533)**, optional: built on your computer from the ITU's
  source, with its 137 MB of maps downloaded on request. Nothing of the ITU's ships with
  Outpost.
- **Morse trainer.** 40 Koch lessons, callsign, word and phrase drills, a send trainer
  for straight key, paddles and bug with timing coaching, and practice contacts, with
  on-screen keys and wired keys where the browser allows.
- **Frequencies to listen to**: time signals, news, emergency broadcasts, weather,
  distress and calling channels, emergency nets and licence-free channels by kind and
  country, each with the page and date it was checked against. Nothing is fetched.
- **Ships over UDP in Docker.** `compose.yaml` has a commented line that publishes the
  port, and **Settings → Receivers** says, when Outpost runs in a container, that a ship
  decoder on the same computer is to be read over TCP at `host.docker.internal`: Docker
  hands on its datagrams from its own network's address, which Outpost ignores.
- **Heard on the radio.** An empty list says what an APRS, aircraft or ship receiver
  would put there in plain words: it said "What a APRS receiver hears" and "What a
  Aircraft (ADS-B) receiver hears". The Aircraft and Ships tabs no longer repeat the
  page's licence line word for word; the APRS tab keeps its own, which differs.
- **Satellites, the night sky and celestial navigation.** A satellite's Wikipedia summary
  is fetched on **Look up**; the night sky's chart names the Moon, the planets and the
  bright stars; celestial navigation's plotting sheet draws a line of position. A
  geostationary satellite in the list of passes is **Up all the time**; it read as a pass
  from now to now ("10:05 UTC to 10:05 UTC"). The Moon's rising and setting are given in
  the order they happen: on the days it set before it rose again, the rising was put
  first, as if it set after it. The Moon's "tonight" runs from the place's own
  midday to its next, whatever clock its times are shown on: for a place far from that
  clock it ran from the clock's midday, which there could be early morning. The sentence
  beside its times says whose midday: "between the place's own midday and the next"; it
  said "between midday and midday" beside times on another clock.

**Prepare**

- **Supplies.** Food, water, fuel, medicine, batteries and equipment with quantity, place
  and dates. Outpost works out how many days the food and water last from named official
  figures you can change, what runs out first and what to use first, and writes a
  shopping list in whole packs. A barcode scanner looks nothing up. Where nothing stocked
  has its energy given, the list's line reads "about 48,800 kcal more", grouped like
  every other figure. Closing the Add or Change dialog with something typed in it, by
  Escape, Cancel or a press outside, asks before throwing it away; with nothing typed it
  closes at once.
- **Weather and hazards.** Forecasts, warnings, flood warnings and climate averages for
  saved places, kept for reading offline with their source and age, and fetched only on
  **Update now** or on opening the screen if ticked. Positions are rounded to two
  decimals. River and sea levels are for England only. A barometer log is included. The
  forecast's days are the place's own days, and "today" is today there. One press of
  **Update now** fetches every feed the screen shows, the disasters and earthquakes
  worldwide and MeteoAlarm included, so it works before a place is chosen; a feed not
  yet fetched names both buttons that fetch it.
- **Emergency plans** from templates whose steps quote dated official sources where
  their terms allow it, or blank: steps, people, places, communication, supplies and
  power, a "Use now" view, and wallet cards, a fridge sheet and a grab list to print.
  The Queensland and Dutch steps that apply only there are left out of a plan started
  for a home in another country and listed to put back. There is no template from
  Canada's Get Prepared, whose terms allow non-commercial copies only. A new plan reads
  "Not opened before" rather than "Last opened never before". A place for something not
  yet given reads "Not written down yet." both on **Use now** and when reading the plan.
  A grab card shown on screen is headed "On this computer" or "On this tablet" there,
  not "On this phone".
- **Keeping in touch.** A radio channel step can link one of the communication plans, on
  screen and on paper; it replaces none of the household's own words. The first
  situation's suggested name, "Phones down", is selected when it first takes the focus,
  so typing replaces it. A step's own time is "When, for this step", apart from the
  plan-wide "When", and sits level with the means beside it, not with the foot of its hint.
- **Medical sheets.** An allergy, medicine or condition just added takes the focus, and
  one left empty is named in plain words ("Allergy 1: say what the allergy is to") before
  anything is sent. **Make a sheet** beside **Someone else**, and the name and birth date
  beside the blood group, sit level with the field beside them, not with the foot of its
  hint.
- **Check-in and roll call.** The roll call is the whole Outpost's and says so: it
  lists every household's people, the current household's first, everyone in an
  emergency plan and anyone else who checks in. It listed only the current household's,
  so someone in another household who had not checked in was not on it.
- **Offline drill.** Start again clears what was written under What to put right along
  with the answers, so it is not kept with the next drill's result. Frequencies, whose
  list comes with Outpost, says "No channel of your own chosen" rather than "Missing"
  when Keeping in touch names no radio channel, in grey, and is not counted with what is
  missing or out of date.
- **The log.** Where a line's words would have only a narrow column beside its time (the
  smallest phone with the largest text), the time goes above them.
- **The household book.** A printed book for a household. Each place you would go to has
  a page with the straight line from home drawn on the offline map, on A4 and US Letter;
  where no offline map covers the journey the page says so. A route saved under
  **Maps › Routes** from home to the place is drawn bold beside the line, and a drive's
  length and time are given under **By car**. Its repeater maps show where a handheld
  should get in, with the same **Surroundings** choice as the map, and Home says when the
  book is older than the repeaters, the offline maps and terrain, or the saved routes.
  A heading is not left alone at the foot of a page, in the book or any other paper
  Outpost prints: it goes over with what it heads. Where Supplies counts no water (or
  food), the book says so rather than that it "lasts the household none". A long name, or
  one in another script, in the water section's litres a day is cut short inside the
  drawing rather than losing its first letters off the edge. The grab cards' note on
  printing them goes above the cards, where under them it could spill onto a page alone.
  What Supplies keeps and works out to buy is counted as Supplies counts it: "12 tins",
  not "12 tin". With nobody given a card of their own, the book has no children's cards
  page, and neither its contents nor the screen's count of sections names one. A
  station's sign is headed "Callsign", one word, as the log, repeaters and contacts have it.
- **Nuclear preparedness.** An educational effects simulator over the offline map, from
  Glasstone and Dolan (1977), each figure cited and rounded to two significant figures.
  People inside each ring come from WorldPop, rounded, and are not a prediction of harm.

**Tools**

- **Power and batteries.** Calculators that each state their formula and source, and
  power plans worked into runtime, autonomy and break-even solar, with a library of
  common devices from makers' published figures. The Xiegu G90 has an entry; the
  Quansheng UV-K5 is left out, and the help page says what its maker publishes. The
  address of a deleted plan (a link in Notes, a tab left open) says the plan is no longer
  here, with the way to the others; it offered Try again, which could never find it. A
  plan's figure left empty says on its field that it was not taken and which figure the
  plan keeps; the page said only "Saved.". A 0 where 0 cannot be (0 V, a 0% efficiency)
  says the same on its field ("0 is not taken: the plan keeps 12.8 V."); it was dropped
  without a word.
- **Solar clock**: the sun's position, sundial time and solar noon, clock time recovered
  from a shadow with an error range, and templates for a sundial and a nocturnal. Stars
  are for the northern hemisphere only. The templates' third page has the same footer as the first
  two (the title and "Page 3 of 3"); it had the print kit's own.
- **Compass**: magnetic north from the World Magnetic Model 2025 (to the end of 2029),
  grid north and conversions, and a live compass on phones over HTTPS. On the map, **Find
  where you are from bearings** takes a bearing from the phone's compass; with bearings
  from true north it is turned by the declination where you are, which it had left out
  (near Banff a bearing taken that way was 14° out).
- **Tide times** at the stations nearest a place, worked out with no internet. **Tides
  here**, in the map's menu at a point (press and hold, or right-click), opens them for
  that point without changing the place remembered. A start day before 1900 or after
  2099 is said to be outside the years worked out, on the field; it showed the server's
  check ("expected number to be <=4102444800000") with Try again.
- **Calculators** for water, outdoors, radio, building and cooking, each with units, a
  sentence answer, its formula and dated source. Rations' days food lasts are rounded
  down, as the day it runs out is: 17.8 days said "18 days, to" the 17th. The rations
  sheet's "Kept on full" says "no" for someone who is not, rather than nothing. Scaling a
  recipe counts a pack with its size: "400 g tin of tomatoes" for half as many again is
  "1.5 × 400 g tins of tomatoes", where it said "600 g tin". For as many people as the
  recipe serves, every line is left as it was typed: a pack read "1 × 400 g tin", and "1/2"
  was written "0.5". One pack or less is written in the singular: "0.5 × 400 g tin",
  and "2 × 400 g tins" for half as many is "1 × 400 g tin", where both said "tins".
- **QR codes** made in the browser, and **Devices on this network**: what answers on the
  computer's private networks, with one ping and two ports per address and no port
  scanning.
- **Garden.** Each sowing's **Change** and **Remove** name the sowing to a screen reader
  ("Change the sowing of Carrots, sown 12 Apr 2026"); every row's were read the same.

**Contacts, messages and games**

- **Contacts** with labelled numbers, addresses, tags, an emergency mark, a callsign and
  links to a saved place and notes; a large-type view and a printable emergency sheet.
  vCard import and export, and a read-only CardDAV address book for phones, off until
  turned on. Escape closes large type, as its button does, and the focus goes back to
  the Large type button. With no contacts yet, the wide screen's "Choose a contact" is not
  shown beside the invitation to add the first.
- **Messages.** A household board on the home network: messages, check-ins with an
  optional position, and files for another device. There are no push notifications, and
  a name on it proves nothing.
- **Mesh radio.** The board reaches a LoRa radio running Meshtastic or MeshCore.
- **Games**: Allotment, Solitaire, Peg solitaire, Sudoku, Draughts and Pairs, playable by
  touch, mouse and keyboard with spoken names. With the largest text on a laptop, the
  allotment's stall and the Steading's column keep a readable width beside the plot or
  map: they were squeezed to a word a line and stuck out past the page. The Steading's
  Ledger and Trade keep their words under their headings beside a taller panel, with no
  blank bands between. The Games page no longer says a game of Snake being played stays on
  the device: a reload ends it, and only its speed, edges and best scores are kept. A
  Skerry level solved before offers **Next level** after a reload or when chosen again
  from the list; only the list was there. Sudoku's undo answers ⌘Z on a Mac as well as Ctrl+Z,
  as Solitaire's does. Chess opened from an address with a seed counts the game in
  progress it replaces as given up, as Sudoku, Pairs and Solitaire do, and keeps a game
  already on that seed.
- **Fishing**, a game that teaches: fresh water and the sea in any region, eight kinds of
  fishing, visits paced from quick to hours on the wall clock, and a page of sourced
  facts for each fish. The 481 fish were read against Wikipedia and GBIF and 178
  corrected; how each fish is angled for is still mostly our judgement. Safety notes are
  not a complete list, and no note does not mean a fish is safe to eat. There are no
  notifications.

**Encryption**

- **OpenPGP in the browser.** Keys (Curve25519 or RSA 4096), text and files up to 537 MB,
  compatible with GnuPG; it needs HTTPS or the computer itself. Private keys are kept
  only in passphrase-protected form. A Curve25519 key made as Outpost makes them was
  imported, decrypted with and signed with in GnuPG 2.2.40 to 2.5.24; with libgcrypt
  1.12.0 (Ubuntu 26.04 as shipped) GnuPG answers "Bad passphrase" for one imported with
  `--batch`, a fault in that library: [docs/encryption.md](docs/encryption.md).
- **Encrypted pages, medical sheets and plan steps.** What they said is erased from the
  database file and the search index, and the freed space is written over with zeros, as
  a task that is tried until it finishes. Apart from these, protected backups and
  private keys, nothing is encrypted at rest. On a 320 px phone with the largest text an
  encrypted page's passphrase field and its bar fit the screen; they pushed it sideways.
- **Ciphers by hand** (Caesar, ROT13, Vigenère, Playfair, rail fence, columnar, one-time
  pad), with pads and a Vigenère square to print. The tab fits a 320 px phone with the
  largest text; the cipher's field made it scroll sideways.

**On a phone, out of reach of the server**

- **The app opens out of reach** and can go on the Home Screen (HTTPS needed). **Keep on
  this phone** holds notes, routes, saved places, a map area and an emergency plan. Out
  of reach the app is read-only and says so, except that kept pages can be edited and
  sync back, asking when both sides changed. A reverse proxy's 502, 503 or 504 counts as
  the server out of reach.
- **Nothing being written is lost when the server comes back.** A check-in or page half
  written on Write, or a kept page being edited, keeps its screen and asks "Carry on here,
  or open the full app"; what is typed on Write is kept on the phone as a draft.
- **A track being recorded carries on out of reach**, shown on every kept screen and on
  the kept map with its line, Pause, Stop and Save; after a reload away it is offered back.
- **A server that goes silent is noticed.** It says it is there every 20 seconds on the
  live stream, and a page that hears nothing for 45 seconds says it cannot reach Outpost
  (or opens the kept copies) and connects again.
- **Opening away from home is quicker**: with the server's address not answering, the
  app waits for it once, not twice (about 4.9 s instead of 8.9 s, 2.3 s on a second try).
- **Keeping a map area on a phone** measures the part of the map above the sheet and
  lowers the sheet so the box is seen; running out of room part way leaves the list
  saying what is really stored, and carrying on counts every tile already stored, those a
  closed tab had not yet recorded among them; the browser's answer about clearing what is stored is
  said beside the progress, not in a toast over Stop.
- **The kept map** draws names and pins when lettering is missing, works out heights from
  PNG terrain as well as WebP, has a one-row out-of-reach line, and keeps clear of the
  notch on an iPhone held on its side.

**Storage, backups and portable drives**

- **Storage locations** on any mounted folder: internal disks, external drives, network
  shares and Docker volumes. A drive is known by a marker file wherever it is mounted,
  and nothing is removed while a drive is away. Free space is checked, with a reserve,
  before every download, upload and move. Rename opens with the location's name, not a
  name typed and cancelled the time before.
- **Moving and cleaning up.** Collections and documents are copied, flushed to the drive,
  read back from the drive or share itself and checked before the original is deleted, and
  a move never replaces a file already there. A document move a power cut stops after its
  copy is in place finishes at the next start. A document deleted while it is being moved
  takes the move's copy, and the folder the move made for it, with it; a file the person
  put at that name stays.
  **Storage → Manage and clean up** shows space by kind and location. "Erase everything"
  needs a typed phrase and offers a backup first. A supply or plan it could not remove stays
  findable (it was lost from search until Outpost restarted), and the vectors held in memory for search by meaning go with it.
  It says offline maps can also be updated "where they were downloaded", not "where it was".
- **The database in plain words**: its size and what is in it, a quick or full check, and
  **Reclaim unused space**. The size is given in all first, then as the file and the recent
  changes kept beside it, which on a new install are most of it. Its count of passages in
  the search index says how many are the catalogue's descriptions of what can be
  downloaded, so an empty library no longer seems to hold 470 of its own.
- **Backups.** One file holding the database, attachments and extracted text. A restore
  is staged and checked before it is applied and keeps what it replaces; a power cut
  part-way is finished at the next start. **Cancel restore** says why when it fails, where it did nothing.
- **Scheduled backups**, daily or weekly, off until a location is chosen. Each is read
  back and checked from the drive or share itself, and written to a network share in whole
  blocks (a CIFS share on a Raspberry Pi with 16 KiB pages kept zeros after a write that
  ended inside a page). Until 25 December 2026 the check read the backup back from the
  computer's memory of it, so a backup to a network share could be recorded as verified and
  yet be damaged: on one Pi, three of ten were. **Check stored backups again** reads each
  stored backup from the storage and marks one found damaged, deleting and changing nothing;
  a damaged one is never counted or removed automatically, and restoring it warns first.
  SQLite's check of the database in a backup (after it is written, when stored backups
  are checked again, and before a restore) is made in a worker: on the server's thread a
  large database held every request for up to a minute on a Raspberry Pi. After that the
  Pi still waited 1.5 to 3.2 s a few times while 11 backups were checked: the copy of the
  database the check reads (1.6 GB) was left in memory to be written, and the server's own
  database writes waited behind it on the card. It is now handed to the disk every 16 MB,
  as a restored database is; not yet timed on the Pi. A disconnected location is skipped, never replaced by another, and a
  backup slept through is made on waking. The newest seven scheduled and seven
  hand-started are kept by default, and only files Outpost can read as its own backups
  are ever removed. Two Outposts sharing one backup folder each keep and delete only their
  own, and list the other's as such.
- **Protected backups**, encrypted to a public key with a passphrase. Outpost keeps
  nothing that opens them.
- **Take everything out**: one zip of your things in open formats, sized from what is
  stored before it starts and checked for room, the data folder's too when it is made
  for downloading. Routes are written one at a time, so long recordings take no more
  memory than one of them.
- **Portable drives.** A standalone Outpost written to a removable drive: the app, Node
  runtimes, launchers for macOS, Windows and Linux, and the content you choose, updated
  in place. The reader for reference collections is for macOS and Linux; on Windows
  they cannot be opened. A drive pulled out while it is written is never written onto
  the computer's own disk instead, and every file copied is flushed to the drive before
  the drive is marked complete. **Cancel writing** says why when it is refused, where it did
  nothing.
- **Get things for the drive only.** Catalogue items, maps, hills and heights, and place
  names not held at home are downloaded straight onto the drive, resumably, after the
  drive's free space and FAT32's 4 GB limit are checked; routes held at home travel when
  ticked. Nearby places, walking and cycling and satellite pictures cannot be got for a
  drive. Place names and routes on a drive have not yet been tried against the real
  sources or a real USB drive.
- **Bring back changes from a drive**: a preview by kind, conflicts kept both ways unless
  chosen, nothing removed at home unless ticked, and the whole merge can be undone.
  Highlights travel and come home. Earlier versions of pages travel only when the wizard's
  **This drive is encrypted** switch is on (off by default; Outpost takes your word and
  does not check), because words since removed from a page are in its earlier versions.
  With the switch off a later update takes them off the drive again;
  [docs/portable.md](docs/portable.md) says what stays.
- **Network shares.** A NAS that is switched off does not stop the map: on the first Pi
  with its NAS blocked, health answered within 21 ms and tiles within 70 ms over 90
  seconds (the map had stalled 10 to 25 seconds at a time).

**Raspberry Pi and running it**

- **Raspberry Pi installer.** `install.sh` built and started Outpost on a Raspberry Pi 5
  in about three minutes. It announces the Pi as `outpost.local` with `--lan` (from a
  Mac, looking that name up took 5 s with `curl`, because it is announced for IPv4 only;
  the address has no such wait), keeps the Pi's time zone, and warns that memory limits are off on Raspberry Pi OS. `hotspot.sh`
  makes a Wi-Fi network of the Pi's own; `nas-share.sh` connects an SMB share and was
  tried against a Synology NAS.
- **Under a memory limit.** With the limits in `compose.yaml` in force on a Raspberry Pi 5
  (the installer now sees whether they are, and makes the containers again once when they
  were made without one), France's routes were built, a 200-page scan was read (7.1 s a
  page) and a 367 MB PDF was read, all within Outpost's 1 GB. Reading nearby places for
  England with every kind took 31 minutes including the download. Outpost now sets
  matches aside on disk, writes paths in smaller batches and allows for a busy server
  when checking whether a drive is still connected. Such a set no longer holds up other
  requests while it is read in, checked for duplicates, made visible, replaced or removed:
  it is written under its own id and held back until a change of a few rows shows it
  whole, the database's log is copied by a worker, Wikidata's items are matched against it
  in slices, and its removal goes in turns of about 20 ms. On a Mac, with a made-up set of
  England's size (523,614 records), the longest any step held other requests went from
  125 s (Wikidata's nuclear sites after it) and 18 s (reading it again) to under 0.2 s of
  the server's own work, with the same records kept and the same duplicates hidden. On
  the Pi's card health checks still waited up to 9.5 s, most of it while the set was
  checked for duplicates: the server's own connection went back to copying the log
  itself once the set was read in, and the log had grown to 2.6 GB, as small writes made
  while a worker copied it kept it from being used from its start again. Once the
  server is up, only a worker copies the log, it copies again what was written
  meanwhile, and long writing pauses for a share of any long wait for the disk. Timed on
  the Pi, waits over 1.5 s fell from 163 to 18 and no health check failed during the
  install, but each copy took seconds and a job's progress written meanwhile still kept
  the log from its start; when removal began, SQLite's own checkpoint, let back on as a
  safety net, held the server 50 s. Now each copy has the server hold back its own long
  writing and progress for a moment while the worker finishes it, a long log is cut back
  to nothing there, and SQLite's own checkpoint is never turned back on. The worker also
  makes the first write after it, which starts the log again and is the one that syncs it:
  left to the server, while stored backups were checked on the Pi, that sync held its
  thread up to 7.4 s, as the log was copied whenever it went quiet. Less than 4 MiB is now
  left in the log until there is more. The duplicate check's reads moved to a worker as well; the server only writes what
  each page found. Neither has been timed on the Pi yet. Workers that
  read documents, scans, web pages and imports are given what the limit leaves, and say
  so in words when it is too little. A download whose file was in place when Outpost
  stopped can be tried again without fetching it, and goes with its download when removed,
  unless you chose to keep the file.
- **Radio decoders on a Pi.** `--decoders --no-readsb` installs Dire Wolf and the switch
  service without running readsb's install script; the help says what that step
  downloads and runs as root. On a Pi 5 the switch in Outpost reached the Pi's helper and
  said so when no sound device was plugged in; no radio has been attached yet. Starting a
  decoder with no device chosen says whether there is one to choose, rather than that the
  device is no longer plugged in. A
  position past a pole or the date line, from any source, is dropped and the station
  kept.
- **Less memory and quieter logs.** The packaged server starts sooner and holds less
  (on a Mac, warm start 499 ms to 295 ms and idle memory about 290 MB to about 205 MB;
  on a Pi 5 memory went from 241 MB to 190 MB and the start showed no clear change). Map
  tiles, health checks and the events stream are no longer logged unless they fail or
  take a second, and Docker's logs are kept to 30 MB.
- **Less fetching between tabs.** A tab that comes back after being hidden is sent the
  changes it missed and fetches only what they name; before, it fetched everything on
  screen again (Home: 19 requests to none, measured with 2,000 pages). Typing in a note
  no longer makes every other open tab fetch the whole tree of pages. After more than
  five minutes away, or a restart of the server, everything is fetched as before.
- **A search asked again costs less.** The next page, another tab or the same words typed
  again reuse what the index gave until anything is changed: about a third less work at
  10,000 pages, with the same results in the same order. A first search costs what it did.
- **Dates, times and sizes said one way.** The household book, road routes, tide tables
  and the roads step of a portable drive write dates as the device's region does (they
  were always British); chat and fishing times follow the clock chosen under Settings.
  Sizes in messages count in units of 1,000, as the screens do, and every limit a person
  is told is a round number in those units: an attachment up to 50 MB, a GPX file 20 MB,
  a page of notes 5 MB, a file to encrypt 512 MB. Each is about 5% to 7% lower than it
  was. Something already kept that sits between an old limit and a new one is still read;
  a page of notes or a game save of that size cannot be saved again until it is smaller.
- **Licences that bar commercial use say so the same way.** 53 catalogue entries read
  "Non-commercial use only", then the exact licence or whose terms in brackets. A
  collection already installed keeps its old wording until it is fetched again.
- **Test stand-ins are ignored by a real install.** The 20 variables that let the test
  suites swap a real part for a stand-in do nothing unless `OUTPOST_ALLOW_TEST_STAND_INS`
  is set; a start that finds one without it names it once in the log.
- **For developers.** The end-to-end suite runs as four independent shards
  (`pnpm e2e:shards`) or as a 47-test smoke subset in about six minutes
  (`pnpm e2e:smoke`). A nightly workflow on GitHub for the packaged app, both Docker
  architectures and the Pi scripts is written and has not yet run.
- **Server status** in words under Settings: storage, database, last backup, card wear,
  memory, temperature, power, clock and tasks. The server's clock is checked against the
  browser's and can be set from it. `/metrics` for Prometheus is optional. **Check now** on the
  database's line says why when the check is refused (one already running), where it
  did nothing.
- **HTTPS on the home network**, optional, on port 8443, with an authority Outpost makes
  for itself or a certificate of your own, and steps to trust it on each system. A
  PKCS#12 file is bounded in the work it may ask for as a whole and opened off the
  server's thread, so other requests are answered meanwhile.
- **A backup's copy of the database is made off the server's thread.** A backup, and a
  portable drive, copy the database in a worker on a connection of its own. Before, each
  piece was read on the server's thread, and on a Pi's card just after a restart the
  server could answer nothing for up to 15 seconds at a time.
- **The log names what held the server.** A database statement that takes a second or more is
  written to the log as a warning, by its text alone and never what was put into it, and so is
  any stretch of a second or more in which the server answered nothing, with how much of it
  the server worked and how much it waited.
- **A large set of places is not counted on the server's thread.** The list of sets counted a
  set's records each time it was asked for; on a Pi, with England's set just added, that held
  the server 14 seconds. A set of 50,000 records or more is now counted in a worker and the
  figures kept; after a restart the list shows the set's record count at once and the rest a
  moment later.
- **A write waits its turn instead of failing with "database is locked".** A change that
  read before it wrote was refused at once whenever the background copy of the database's log
  held the lock; on a Pi that made the install of England's places fail part-way and begin
  again. Every such change now asks for the lock as it begins, and waits for it.
- **Reading a country file lets the server answer between its passes.** Gathering what the
  next pass looks for was one stretch of work, 4.5 seconds on a Pi for England; it now gives
  way every 20 ms.
- **Outpost's memory is kept off the card's swap.** Its container had as much swap again as
  its memory ceiling, and on a Pi that swap is on the SD card: reading it back held the server
  for 3 and 7 seconds while a country's places were added. A new setting,
  `OUTPOST_MEMORY_WITH_SWAP`, allows 16 MiB of swap and no more, and the ceiling is 1.5 GiB
  in place of 1 GiB. `deploy/pi/install.sh` adds the setting to an `.env` already there; an
  `.env` that says `OUTPOST_MEMORY_LIMIT=1g` keeps 1 GiB and is worth raising to `1536m`.
- **A Pi on an SD card can stop waiting for the card's journal.** `deploy/pi/install.sh
  --lazytime` adds `lazytime` to the Pi's root file system: small writes no longer wait
  1 to 8 seconds for the journal to take a file's changed time. Only when asked for.
- **Sorting a country file's ids no longer holds the server.** A round's ids were sorted in
  one stretch, 1.1 seconds on a Pi for England; they are sorted a part at a time.

### Changed

For anyone who ran a build made before this release.

- **Node 26 or later is needed.** Started on an older one, Outpost says so and stops.
- **VOACAP's coefficient files are no longer shipped**: one checked download from the HF
  planner or at set-up.
- **Search indexes are built again once** at the update (a few seconds on a Pi), which
  also repairs one broken by encrypting a page.
- **Where anything was encrypted earlier**, the first start merges the search index once
  and erases freed space, without changing what is encrypted. Compact the database once
  (**Storage → Manage and clean up**) to remove what may still be inside parts in use.
- **Run Settings → Automatic backups → Check stored backups again once.** Backups recorded
  as verified before this version were checked through the computer's memory, and on a
  network share may be damaged. It runs by itself a few minutes after the update when the
  backups are on a network share; protected backups need their passphrase.
- **Backups no longer hold the household PIN.** Earlier ones held its hash, from which a
  four-digit PIN can be found in minutes on any computer. If a backup made before this
  version has left your hands, choose a new PIN.
- **Hills for walking and cycling made from more than one terrain set are made again** at
  the next build, once: those made before could leave out ground that a coarser set held.
- **Hills in walking and cycling need the streets service rebuilt once** (`docker compose
  --profile routes up -d --build valhalla`); until then Outpost builds without hills and
  says so.
- **A walking and cycling build no longer works on a NAS.** One chosen there before now
  works on this device's own disk, said once in its history; to spare an SD card, use a
  USB disk. The source files may stay on the NAS.
- **A repeater's estimated range is now a handheld's reach into it**, and the range from
  a point defaults to a 2 m handheld. Links and kept answers from before open as they
  were.
- **A kept satellite summary found under older rules is thrown away** at start where
  those rules were wrong; **Look up** fetches the right one.

### Removed

- **The old way of installing a region's roads.** Routes come only from a country's
  source file. On the first start an old road download that never finished is cleared
  with its partial file; a finished one stays in the history, and kept files are never
  removed.
- **Radio Romania International's and Radio Exterior de España's schedules**: their
  terms allow personal use only.
- **Three Ordnance Survey map-reading guides** from the catalogue: not openly licensed,
  and a portable drive could copy them.

### Security

- **Local-only by default.** Sharing with the network is a start-up setting
  (`OUTPOST_LAN_ACCESS`); the server will not listen on a reachable address without it.
- **No accounts.** Everyone who can reach Outpost can do everything, and there are no
  per-page permissions. An optional household PIN guards changes; wrong tries are held
  to five then one a minute per address, counted across a restart and a power cut.
  [docs/security.md](docs/security.md) says what the PIN does and does not protect.
- **Some things only the computer Outpost runs on may do**: erase everything, restore or
  delete a backup, delete several of your own files at once, install an update, reclaim
  space in the database, and switch on the MCP endpoint or the mesh radio link. Erasing,
  restoring and deleting backups can be opened to other devices with
  `OUTPOST_ALLOW_REMOTE_ERASE=true`.
- **No telemetry, and no outbound request unless a person asks.** Wikidata and Overpass
  show the client name they are sent and wait for the person to agree. A test fails when
  the server asks a host the security and offline guides do not both name. A server under
  test, in the server's tests and in the end-to-end suite, can reach nothing but its own
  computer: anything else is refused before it leaves, and fails the test.
- **Protections for the browser**: cross-site request protection, a Host allow-list and
  a strict Content Security Policy.
- **Downloads** refuse private addresses unless allowed, never reach a link-local
  address, keep catalogue downloads to their listed hosts, and stop as soon as more
  arrives than should.
- **Reference pages run in a sandbox**, framed at a secret per-installation address and
  only by Outpost itself. One consequence: an archive page that shows another of its own
  pages in a frame shows that frame empty. A page's own scripts can learn which passages
  of that page you highlighted, never notes, other pages or documents.
- **Files are never read or written through a link.** A symbolic link in a storage
  location, on a drive or on a network share that leads out of every location is refused,
  and a file is added only if it is the one that was checked. On macOS two of these
  guards did not hold and now do; both needed someone able to write to the storage
  location. Linux and the Docker image were not affected. A map, terrain or satellite
  archive is checked as it is opened for its tiles, on a share too, and read only through
  that open, so a link swapped in at its name later is not followed.
- **A storage location cannot be Outpost's data folder** or a folder that holds it.
- **A model server must be on this computer or a private network** unless
  `OUTPOST_ALLOW_REMOTE_MODEL_SERVER=true`. From another device, an address on the
  computer itself is accepted only where a model server usually listens. Questions go
  only to the configured server, sources are fenced as data, and replies are drawn as
  words: links shown as words, pictures never fetched. What an embedding server answers
  is read only up to what the vectors asked for could take.
- **What a person searches for does not go into the log.** A request is logged by its
  method and route, not its whole address.
- **A portable drive written without contacts, documents or a collection holds no word
  of them**: its search indexes are built again from what it carries. An update that
  leaves them off removes the earlier copy it would have kept on the drive.
- **Network shares.** A file server is sent no more than eight wrong passwords in any
  ten minutes, whatever user names are tried, and five for each user, so made-up names
  cannot get this computer blocked by a NAS.
- **Hostile files.** Imports are converted under limits in a process of their own,
  archive extraction is limited (a Word file that is a zip bomb is read in bounded memory
  or refused), and imported Markdown and HTML are sanitised into a fixed model. OCR
  refuses a picture whose size it cannot read, reads a JPEG's size past stray bytes as the
  decoder does and a GIF's from its largest frame, and caps what decoding a PDF's pictures
  may take, so a crafted 17 KB file cannot take a gigabyte or more.
- **The mesh radio link** keeps passwords out of the database, and a restore or a
  portable drive does not carry it or the MCP switch to another machine.

## Known limitations

These are deliberate, and explained in
[docs/architecture.md](docs/architecture.md#limits-and-trade-offs). What has not been
tried is in [docs/testing-status.md](docs/testing-status.md).

- **Scale**: one node and one SQLite writer, for a household or a classroom.
- **Search by meaning** uses a flat index, comfortable to about 100,000 passages; the
  built-in model is small and English-only.
- **OCR** is slow, makes mistakes, and reads English only unless a language file is added.
- **No language model is included**; answers and Chat need a model server you run, and
  read documents, notes and chapters, not reference collections.
- **Reference collections need kiwix-serve**; on a portable drive they cannot be opened
  on Windows. An archive page that shows another of its own pages in a frame shows that
  frame empty, because archive pages may be framed only by Outpost itself.
- **Maps** use the Protomaps schema only, with planned directions but no live navigation;
  hill shading and contours need a terrain download, and new downloads depend on the map
  source staying available.
- **Notes** detect conflicts but have no live co-editing.
- **A portable drive is a copy**, not a sync partner; conflicts are settled per page.
- **The message board has no push notifications**, and a name on it proves nothing.
- **River and sea levels are England's only**; OS Open Names covers Great Britain only.
- **No accounts** and no per-page permissions.
- **No encryption at rest**, apart from protected backups and private keys; use encrypted
  drives where that matters.
- **The HTTP API is not versioned.**
