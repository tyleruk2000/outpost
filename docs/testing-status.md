# What has not been tried

Outpost's automated tests run a real server against stand-ins for the outside world. This page lists,
by feature, what has not yet been tried with real hardware, real data or a real browser. A feature not
listed here has nothing known to be untried beyond the general points in the first section. The limits
of what each feature does are in its own guide.

## Everywhere

### Computers

- Used daily only on macOS on Apple Silicon: from source, as the packaged app, and with the Compose
  stack on the `arm64` image. Nothing builds or tests it automatically, and no image is published.
- Not tried: Linux on x86-64, an Intel Mac, Windows 10 or 11 (with Docker Desktop and WSL 2, or the
  packaged app), Outpost on a NAS, Outpost behind a reverse proxy.
- Raspberry Pi: one Pi 5 (8 GB, Raspberry Pi OS based on Debian 12, Docker 27.5) was set up once with
  `install.sh --lan --https --sudo` and opened from a Mac; `nas-share.sh` connected a Synology folder
  over SMB that survived an unmount and a restart. On 20 December 2026 the same Pi was updated with
  `--lan --metrics --decoders --no-readsb`: `outpost.local` answered from a Mac (slowly, see
  [device.md](device.md#reaching-it-as-outpostlocal)), `/metrics` answered, and Dire Wolf's switch in
  Outpost reached the Pi's helper with no radio attached. Not tried: a Pi 4, a 4 GB board, writing the card,
  `--install-docker`, `hotspot.sh` (only `--dry-run`), setting the clock through the clock service,
  `--metrics` with a real Prometheus, a decoder with a radio attached, HTTPS from a phone, restoring a
  backup, NFS, a large collection on the share, the `cgroup_enable=memory` remedy, and everyday use with a
  real library. No feature's speed has been measured on a Pi unless its section below says so; the
  first image build on a fresh Pi has not been timed.
- `on-this-pi.sh` (opening Outpost as the Pi, through SSH) was tried against the server on a Mac
  with a stand-in for Docker, not on a Pi. Walking and cycling building on a NAS was tried once on the
  Pi, 22 December 2026 (M5b, the streets service given one writable folder on a Synology share over SMB):
  it failed at reading boundaries, because Valhalla could not save its boundaries database there. Tried
  again 24 December 2026 with that database on the streets' own volume: it passed the boundaries and
  failed in the tiles stage, which renames a file over one still open, which the share refuses. A build
  no longer works on a network share (refused on the screen, by the server and by the streets service);
  the Pi's streets were built on its own disk, and a build with hills on the card or a USB disk has not
  been run yet. The scripts' checks run with `pnpm check:pi`
  (`deploy/pi/test/scripts.sh`), and the root helpers' with `pnpm check:pi:helpers`.
- Walking and cycling builds going wrong (Try again, the service's container stopped mid-build, a
  power cut with the service restarting, a full disk on the copy back, a cancel as the build ends)
  are tested against a stand-in for the service and the sidecar script with stand-ins for
  Valhalla's tools, not on a Pi: the heartbeat's 3 minutes against a real Pi's start-up after a
  power cut, a real ENOSPC from Docker's volume, and the new image are untried there.

### Phones and browsers

- No real iPhone or Android phone has been used. Phone sizes were tried in Chromium's emulation (Pixel 7
  profile, 390 × 844 and 320 px) with touch.
- Screens are built and tested in Chromium. Safari and Firefox are untried except where a section says.
- Settings holding still while it loads (`e2e/tests/settings-steady.ts`) is checked by where each section
  starts on the page, in Chromium and in WebKit 27.2 at an iPhone's size. Both of those keep a reader's
  place by themselves when the page grows above it (scroll anchoring); a Safari that does not, on a real
  iPhone, is untried. A section whose answer takes more than three seconds is no longer waited for, and
  may still move what is below it when it comes.
- At 125% and 150% text on 320–375 px phones, some map cards reach the centre cross, some panels scroll
  sideways, and the shared dialog's buttons fall below the screen at 150% on 320 × 568.
- No screen reader has been used; spoken names are checked by tests.

### Paper

- Nothing has been printed: map pages, emergency and wallet cards, cipher pads, the binder, the sundial
  and the nocturnal were checked as PDF files only. Printers that scale to fit print cards smaller.

## Accessibility

- **Checked automatically:** every screen reached from the navigation, wide and on a
  phone, light and dark, with axe-core against WCAG 2.2 AA. Serious and critical
  findings fail the suite; waivers and their reasons are in `e2e/tests/a11y-waivers.ts`.
  Only the first state of each screen is checked: dialogs, menus and screens opened
  from inside another are not.
- **Not tried:** a pass by hand with a screen reader. No one has used the map, the notes
  editor or the reader with VoiceOver from start to finish.
- **Maps, accepted:** the names on the map in the Night (red) style are 1.1 to 3.5:1 against their
  halos, under WCAG 1.4.3's 4.5:1. The style is for eyes used to the dark, and red bright enough
  to reach 4.5:1 spoils that, so it is kept dim; choosing it says so on screen and offers High
  contrast, the style to read. Every other style's names reach 4.5:1 in light and dark, worked out
  from the style by a unit test.
- **Maps, not tried:** VoiceOver, TalkBack or a switch on a real phone; Safari on a real
  iPhone with its bars and on-screen keyboard (WebKit in a test is not that); a real
  compass, GPS fix or long press on glass. The keyboard routes (Shift F10 for the
  centre's menu, Enter to measure or save at the centre, a search result's card taking
  the keyboard) were checked in Chromium only; whether a screen reader in browse mode
  passes Shift F10 and Enter through to the map is not known. Contrast of names drawn on
  the map was worked out from the style's colours, not measured on screen.
- **Home, Search, Help, Settings and the app's bars:** walked in Chromium at 1280 by 800,
  390 by 844 and 320 by 568, in WebKit at an iPhone's size, light and dark, with the text at
  200% and at Largest, by keyboard alone, with axe-core and Playwright's reading of the
  accessibility tree. Not tried: VoiceOver, TalkBack or NVDA reading the screen names and the
  setting hints aloud; a real phone or tablet with a keyboard, switch access or the
  on-screen keyboard over a setting's field; Windows high contrast.
- **Library, reader, notes, contacts, messages and Kept:** walked full and empty at 1280 by 800,
  390 by 844 (Chromium and WebKit) and 320 by 568, light and dark, at 150% and 200% text, by
  keyboard, and with their menus and dialogs open. Not tried: VoiceOver or TalkBack on a real
  phone, a phone's own text size, the on-screen keyboard over the notes editor and the contact
  form, a switch or voice control, and a real audiobook played to the end. The notes editor's
  formatting bar over a selection is reached by its shortcuts, not by Tab; that it is enough has
  not been tried with anyone who uses only a keyboard.
- **Tools and Games, not tried:** VoiceOver or TalkBack playing any game or working any
  calculator (the move and state announcements were read from the page, not heard); a real
  phone's touch, on-screen keyboard and safe areas (only Chromium and WebKit with touch at
  phone sizes); the live compass, the phone's motion sensors and the camera on a real device;
  Windows High Contrast and forced colours; a switch device or voice control.
- **Preparedness screens** (plans, medical sheets, Keeping in touch, grab cards, check-in, log, checks,
  offline drill, supplies, weather): walked in Chromium at 1280, 390 and 320 wide, light and dark, text
  at 200% and at Largest, with axe, a layout measure, a Tab walk and the accessibility tree read back,
  and every dialog opened from the keyboard. Not tried: VoiceOver or TalkBack reading them, Safari on a
  real iPhone (the bar of screens' room for the home indicator is worked out, not seen), Windows High
  Contrast, a switch or voice control, the barcode scanner with a screen reader, and the sheets and
  cards printed and read by someone with low vision.
- **Storage, backups, downloads, import and access, not tried:** VoiceOver or TalkBack through
  adding a location, connecting a share, restoring a backup or entering the PIN; a real USB drive
  pulled out, a real NAS switched off and a really full disk (each was stood in for by a removed
  folder or a changed answer from the server); the Mac Keychain prompt and real SMB mounts from
  the Connect a network share dialog; Docker's and Linux's mount lines typed into a real system.
- **Game boards on small phones, accepted:** Sudoku's cells are 40 px on a phone 390 px wide,
  and the squares of Chess and Draughts, the holes of Peg solitaire, Solitaire's cards and
  Allotment's stall are 36 to 41 px at 320 px wide. A whole board has to fit the screen, so they
  stay under the 44 px the design asks of touch controls. They meet WCAG 2.5.8 (24 px), each is a
  separate square with no other control inside it, and every board can also be played from the
  keyboard.
- **Radio screens, not tried:** VoiceOver or TalkBack on a real phone reading the
  propagation charts, the coverage map's legend and a plan's tables; a real iPhone or
  Android phone's on-screen keyboard over the forms (the phone sizes were browsers set to
  that size, and WebKit); Morse sent with a real key or paddle while a screen reader runs;
  the app's own large-text setting with the phone's text size raised as well.

## Installing and looking after it

### HTTPS on your network

- Chains and the authority's name limits were checked with Node, OpenSSL, `curl` and macOS's own
  verification on macOS 15.6. Name limits in Chrome, Edge and Firefox on computers, and on Android, were
  read from their documentation and source, not tried; other Windows programs and Firefox for Android
  are not known.
- Not tried: trusting the certificate on a real iPhone, iPad, Android phone, Windows or Linux computer,
  or in a browser with it really trusted; marking it trusted in a real macOS keychain.
- The device steps were written from makers' documentation. Not confirmed: that the iOS download must be
  made in Safari; which Android phones say "More security & privacy" instead; the Windows wizard's
  "Current User" label and the exact `certutil` lines; removal on Fedora and openSUSE; whether Chrome on
  Linux uses the system list.
- A certificate of your own: not tried from a real public authority, as a PKCS#12 file made by anything
  but OpenSSL 3.6, in Docker, or with a real renewal by Certbot. The renewal `install` example and the
  Docker `cat` lines have not been run.
- The end-to-end test makes Chromium accept the server's exact key; it cannot add an authority.

### Storage and backups

- The Linux `/etc/fstab` line and the Compose volume that Storage writes out were followed as written on
  a Raspberry Pi against a real NAS over SMB, by IPv4 and by link-local IPv6. NFS is untried (that NAS
  has no NFS), and so is a global IPv6 address.
- Container detection (Docker, Podman, LXC, Kubernetes) is checked against made-up files, not in real
  containers.
- The read-back check after a download catches a block written wrongly; a system that caches the right
  bytes and stores wrong ones would pass it.
- A share dropping part-way through a backup on a real NAS is untried.
- The map kept answering with the NAS off on one Pi; other hardware is unmeasured.
- Protected backups: not tried on a computer with too little memory for the cost they ask; not read by
  any program but Outpost.
- On macOS no documentation was found that arriving packets forged with the computer's own address are
  dropped; the "this computer only" rule rests on the TCP argument there.

### Portable drives

- Not tried: starting a drive on an Intel Mac, Linux, Windows or a Pi; carrying a real USB drive to a
  second computer and merging it back (tests use a folder on one computer); a drive written by an older
  release (none exists yet).
- Search by meaning from a drive gave identical vectors on an Apple Silicon Mac and in ARM64 and AMD64
  Linux containers; not tried on Windows or an Intel Mac.

### Updating

- No release has been published or signed. Not tried: fetching from a release page, loading a real
  image and replacing the container on a Pi, `scripts/make-release.mjs` with a real image.
  `update.sh` was run in a Debian container with a stand-in for Docker.

### The server process

- In the packaged app, OCR, the built-in embedding model and the HF engines run WebAssembly in worker
  threads without the V8 setting used from source; the fault it avoids has not been seen there.

## Search, answers and the library

### Search by meaning and OCR

- The built-in model has been timed building an index on one Raspberry Pi 5 (about four minutes per
  thousand passages); not run on a Pi 4, an Intel Mac, Windows or musl Linux (Alpine), and AMD64 only
  under emulation. Its memory use on a Pi is unmeasured (about 430 MiB for the container during an
  index build on a laptop).
- A local embedding server is tested against a stand-in only.
- OCR was timed on one Raspberry Pi 5 (8 GB, Outpost capped at 1 GB) on 21 December 2026: 7.1 s a page
  for a 200-page scan made for the test (A4 at 200 dpi), the process's own memory 626 MB at most; a
  367 MB PDF of 1,500 pages was read for its text in 10.6 s
  ([pi-only-review.md](development/pi-only-review.md), M8). One run each; real scans, several large
  PDFs at once and a 4 GB board are untried; JBIG2 scans are untried.

### Answers and Chat

- Tried with Ollama 0.40.16 on one Apple M2 Max Mac, with seven small models, on a made-up
  16-document library. On 22 December 2026 `lfm3:1.7b` was asked the 16 look-up questions once
  on a Raspberry Pi 5 with 8 GB, Ollama in a container (version not recorded) held to 4 GB, asked
  by the evaluation's Outpost on a Mac: 11 of 16, 67.9 s to the first word and 109.9 s to the whole reply
  (medians), 1.48 GB held ([pi-only-review.md](development/pi-only-review.md), M3). Not tried: a
  real household library, `llama3.2:3b` or any other model on a Pi, the 45 library questions on a
  Pi, a Pi with 4 GB, Outpost in Docker with a model server, a model server at another computer's
  address (M3 reached the Pi through a tunnel, as 127.0.0.1), Windows, Linux, llama.cpp's server,
  LM Studio.
- Not tried with a real model: the server stopping mid-answer, a first load from disk, the retry with
  fewer passages, the screens themselves (trials read the same events from the command line), a real
  model's Markdown on screen, and Ollama's `"think": false`.
- The Chat box above a phone's on-screen keyboard: emulated phone only.

### MCP

- No real MCP client (Claude Code, VS Code or another) has been connected; only hand-written requests.
  The connection steps come from each program's documentation, read 17 November 2026.

### Reference archives and collections

- Archives whose page is a small web app, and the reader's second token-protected frame address, are
  checked in Chromium only.
- Collections that are a list of documents: one real collection (Post Disaster Resource Library, May
  2024, 108 PDFs); none with recordings or films, none made before October 2022. **Add all to
  library**, sizes and the room check were tried against a stand-in only, and not timed on a Pi.

### EPUB books

- Tested with books built for the tests, not a set of published books. Not tried: real copy-protected
  books (Adobe ADEPT, Readium LCP, Apple FairPlay; detection goes by the files those schemes leave),
  right-to-left and vertical text, a Pi or Windows.

### Audiobooks, Calibre and PDFs

- Lock-screen controls, playing with the screen off and the next chapter while locked: not tried on a
  real phone. No real LibriVox zip has been downloaded.
- Calibre: tried with folders laid out as Calibre writes them, not a library Calibre made.
- PDFs made in Outpost: not tried in iOS Safari or from an iPhone's Home Screen.

### Learning progress

- Not tried with the real Khan Academy archive (180 GB) or any real course archive, or on a phone.

### Notes and imports

- Saving a web page was tried by hand on two public pages (a Wikipedia article and an MDN guide).
- Notion imports cover its Markdown & CSV export; Notion's menu names may change.

### Encryption

- Only Chromium; not Firefox, Safari or a phone. Not tried: printing or saving the PDF on an iPhone
  (or whether `beforeprint` arrives on iOS); HTTPS on a real home network (tested on `localhost`); long
  pages on a slow device; any OpenPGP program but GnuPG (2.5 on a Mac by the tests; by hand on 20 December 2026, a Curve25519 key
  made as Outpost makes them imported, decrypted and signed in GnuPG 2.2.40, 2.4.4, 2.4.7, 2.4.8 and
  2.4.9 on Debian and Ubuntu, except with libgcrypt 1.12.0: see [encryption.md](encryption.md#working-with-gnupg)). Outpost's use of OpenPGP.js has not been
  audited.
- A 1 GiB file did not complete in Chromium (the browser cancelled the save), so the limit is 512 MB.

### Contacts

- No phone has been connected to the CardDAV address book; tried with tsdav 2.5.0 and vdirsyncer 0.21.0.
  Unknown: whether an iPhone accepts an address book without `sync-collection`, what it does when an
  edit is refused, and whether it goes on with no password.
- The Contact Picker over Outpost's own certificate on a real Android phone; the export steps for iPhone
  and Android (from Apple's and Google's help pages; Samsung's menu path not confirmed).

## Maps

- **Recording a track**: nobody has walked with it. Real GPS noise, a locked screen, Safari on iPhone,
  Chrome and Firefox on Android, a browser stopped for memory, and battery life are untried.
- **Not walked on a phone**: the long-press menu, a repeater's card, the card of where you are, a phone
  on its side, browsers without container queries (Safari before 16).
- **Height of the ground, line of sight, radio range**: not checked with a real Mapterhorn download (what
  tiles hold over the sea, decode time); speed measured with made-up terrain; whether each terrain
  source is bare ground or surface is not checked.
- **Radio range beyond 50 km**: now read from finer tiles where they are installed; not compared again
  with `gdal_viewshed` or a 5 m walk. On a Raspberry Pi 5 a new point took 2.3 s to the full range on
  18 December 2026 (M11 in [pi-only-review.md](development/pi-only-review.md)), before the change of
  25 December in how several terrain sets are read (outpost-cpo8), which has not been timed there.
- **Irish Grid and ITM**: checked against OSi's worked examples, OSi's published GPS station coordinates (ITM), one NISRA reference and PROJ; not
  against a printed OSi or OSNI map or a GPS on the ground.
- **Night style**: its reds for a range and a walk, and the dimmed satellite imagery, are worked out from
  contrast figures; not looked at in the dark with eyes adapted to it.
- **UTM grid on the map**: not checked against a printed map's grid on paper.
- **Icons**: speed not measured on a phone; exported symbols not opened in Garmin software or units.
- **GPX**: exported files have not been opened in another program (BaseCamp, OsmAnd, Organic Maps, Gaia
  GPS, Komoot, QGIS, GPXSee, gpx.studio, Google Earth, JOSM). No long national trail has been fetched to
  try the size limits.
- **Range files (GPX and KML)**: read back by GDAL 3.13's `ogrinfo` in the web suite
  (`range-files-ogr.test.ts`, skipped where GDAL is not installed): the point where it is, the ground
  in sight, the outline and the typical range, none empty. Not opened in OsmAnd, Google Earth or Gaia.
- **Finding a known route**: not tried with a route of thousands of ways from a real source, with real
  gaps or branches, from a phone, or over a slow connection; a found route's heights not seen on real
  terrain.
- **Printing**: not tried on an iPhone, iPad or in Safari; canvas limits come from WebKit's source and
  bug tracker. Poppler drew bold lines regular.
- **Place names for Great Britain**: search speed not measured on a Pi.
- **Satellite imagery**: the encoder was tried on macOS arm64 and, for one scene over 20 km² (7.0 s,
  20 December 2026), on a Pi 5; not tried on an iPhone or iPad;
  the 500 m world has never been built (its size is estimated).
- **Keeping maps on a phone**: areas of thousands of tiles, and how long a phone takes to work out a
  radio range, are untried; Safari older than 16.4 gets unpacked tiles two to three times larger.

- **Directions**: routes built and planned from real Geofabrik source files (Great Britain,
  France and smaller ones) on a Mac; on one Raspberry Pi 5, Great Britain's routes built in 168 s (367 MB at
  most, [street-routes-measurements.md](development/street-routes-measurements.md)), and on 21 December 2026, with Outpost
  capped at 1 GB, France's in 6 min 39 s after a 64 min download, Leatherhead to Chamonix planned in 3.2 s
  the first time and about 0.35 s after; with both countries loaded Outpost stood at 892 MiB of its 1 GiB
  ([pi-only-review.md](development/pi-only-review.md), M4). A third country on a Pi is untried. Routes
  through Germany and Austria (downloaded by Land) untried. The printed route card not printed or
  followed on a drive; directions compared with one person's own written route only.
- **Walking and cycling**: built on one Raspberry Pi 5 (8 GB, SD card) for Kent, Greater London and
  Great Britain, on its own disk (the figures in
  [street-routes-measurements.md](development/street-routes-measurements.md)); the United
  Kingdom's 91 minutes and anything larger than Great Britain are estimates. Not tried: a Pi 4 or a
  4 GB board, working on a USB disk, a build stopped by a power cut, a second build waiting
  for the first and starting by itself (tried against a stand-in only), and walks, rides and
  reachable areas compared with a person on foot or on a bicycle. The test against the real
  streets service (`OUTPOST_TEST_VALHALLA=1`, `test/streets-valhalla.test.ts`) needs Docker and is not part of the usual runs.
  **Hills in a build**: on 22 December 2026 the Pi made the heights for the United Kingdom from its installed
  terrain in about 6 min 50 s (84 squares, 2.18 GB, at `nice` 19, about 258 MB), with the work folder on a NAS;
  the build then failed at reading boundaries, as above, so Valhalla building with heights, its time, memory
  and writes, and routes chosen with the hills are untried on a Pi, and the real Valhalla test with hills
  (`test/streets-valhalla-hills.test.ts`) has not been run
  ([street-routes-measurements.md](development/street-routes-measurements.md#hills-in-a-build)).

## Keeping things on a phone

- Not tried on a real phone, in Safari or Firefox, or from a Home Screen app. What browsers do with kept
  copies over days comes from their documentation.
- A phone with a network but no route to the server (the four-second limit) is not exercised.
- Kept emergency plans and their ticks, and heights and range from kept terrain, are tested with a
  stand-in for browser storage, not end to end with the server stopped.

## Radio

### Repeaters

- **Get the list** has been tried against a stand-in only, never Hearham or the IRTS. Each file was read
  once by hand on 16 November 2026 (Hearham 22,816 of 22,947 rows, IRTS 45 of 45, WIA 914 repeaters
  from 1,023 rows).
- The by-hand steps for RepeaterBook and the Finnish site have not been walked through.
- Quotations of several repeater publishers' pages were read through an extracting fetch tool and are
  worth a second look by eye.
- The CHIRP export has not been loaded into CHIRP or a radio.
- 50,000 entries were measured on an Apple M2 Max, not a Pi.
- The no-terrain radio-horizon formula has not been checked against a published copy.

### Reference sheets

- The LogBook73 radio guides have not been checked against the manufacturers' manuals.
- The distress and bands entries in **Frequencies to listen to** were not compared again by hand (92
  other facts were, none wrong).

### HF propagation

- No prediction, from either model, has been compared with signals measured on the air. The engine was
  held to the Fortran original's printed output on three circuits.
- Wire and antenna models not compared with NEC or a real antenna.
- Not run on Windows or an Intel Mac; on a Pi only as a linux/arm64 container on a Mac.
- The coverage layer not seen over a real installed region; a coverage PDF crossing the 180° meridian
  not tried.
- No ADIF file from a real logging program imported.

### Morse trainer

- Not tried on a real iPhone (first-tap sound, the silent switch, sound after sleep), or with a real
  paddle on a USB serial adapter, game-controller interface or mouse adapter. The suite's audio was not
  listened to.
- The Farnsworth formula was not checked against the QEX article itself, the Koch order against LCWO's
  list, or the keyer presets against makers' manuals.

### Mesh radio and the board

- No real Meshtastic or MeshCore radio has been connected, and Outpost's opening of a real USB radio
  has not been run. Stand-ins: an MQTT client as a Meshtastic radio, a MeshCore companion on a socket.
- Unseen: a Meshtastic radio's real JSON for a text message and for positions; MeshCore's network port
  (assumed to use the USB frames); TLS from a radio to a broker; what a real radio does with the
  broker's limits (no QoS 2, retained messages or sessions).
- Mosquitto tried in Docker and on a Mac only, not on Raspberry Pi OS or Windows.
- The board: not tried on real phones on a real home network, with a real device's position, or with
  iOS's handling of a downloaded file.

### Heard on the radio

- No real receiver: built against recordings from Dire Wolf, readsb and pyais, and stand-in decoders.
  The decoder set-up commands are marked tried or untried per platform on the screen.

## Tools

- **Calculators**: the timer's tone and vibration, and Safari's handling of it while locked, are untried
  on an iPhone.
- **Compass**: the live compass has not been tried on a phone (whether a browser fires the orientation
  events, and whether its heading is magnetic or already true); nor the landscape correction. No
  Ordnance Survey publication with worked grid-convergence figures was found; the method is checked
  against NOAA's UTM example and textbook series.
- **Solar clock**: nobody has gone out with a stick; methods are checked by running the arithmetic back
  from a known instant. The sundial and nocturnal were not cut out or used; the gnomon's thickness is
  left out. The decorative Plough and Cassiopeia stars were not re-read from the source (no time is
  worked from them).
- **QR codes**: decoding is checked with jsQR only, not a phone camera.
- **Devices on this network**: one real scan, on the build Mac's network, before the fix to "this
  computer" marking. Not tried on Linux, a Pi (including whether ping works without root), or a
  container with host networking.
- **Power**: the devices' figures were read from makers' pages and not measured on the devices; the
  battery bank drawing and a power station's figures not checked against a real bank or station.
- **Cooking**: USDA's food-safety pages refused every request on the day the figures were
  gathered, so none of its figures is used.

## Preparing

- **Households**: **We're here now** from a device's position not tried on a real phone; a portable
  household moved across a border (its country, warnings and frequencies changing) tried with made-up
  places only.
- **Household book**: repeater coverage maps timed on a laptop only (about a second a repeater), not on
  a Pi or a phone; books with dozens of repeaters and journeys not measured for size. Names in Arabic
  and Hebrew were checked by extracting the PDF's words, not read by someone who reads those scripts;
  a right-to-left passage that wraps onto a second line inside a table cell or a column reads its
  lines in the wrong order (across the page it is broken and ordered line by line).
- **Weather and hazards**: the publishers' real answers were fetched by hand once (Bedford, 16 November
  2026; King's Lynn river stations, 17 November); the tests use recorded answers. Environment Agency
  warning times carry no zone and are read as UK time, unverified in summer and across a clock change.
  No real device position was asked for; a whole river-levels press for a real place was not timed.
  Two publishers' pages that build themselves with JavaScript were read through a summary (marked
  "(summary)" in [sources.md](sources.md)) and not read again on the page.
- **Reference layers**: Overpass, Wikidata, Natural Earth, OurAirports, WorldPop, BABS and one Geofabrik
  source file were each fetched once by hand; the airport frequencies file, flood zones, Food Standards
  Agency and Ohio downloads only against stand-ins. Flood zones have no browser test.
  On a Pi 5 with Outpost capped at 1 GiB, England failed first on heap use and then on
  storage checks on 21 December 2026. On 22 December the 1.73 GB download and read
  finished in 31 minutes on the first attempt. All eight kinds were present, with
  523,614 records and peak sampled anonymous memory of 811 MB. Three health requests
  exceeded 10 seconds ([M9](development/pi-only-review.md)). The six usual kinds alone
  under the cap were not timed.
- **Nuclear preparedness**: effect colours over imagery measured against three ground tones; PDF maps
  over a real region not measured for size or time.
- **Emergency plans**: `tel:` links, adding **Use now** to the Home Screen and the type at arm's length,
  untried on a phone.
- **Supplies**: the barcode reader is tested on generated pictures and a stand-in camera, not a phone's
  camera; the browser's own BarcodeDetector path has no test.

## Games

- **Allotment**: rain, drying and seasons are checked in engine tests and with a server's clock moved,
  not by leaving a plot for days or across a real change of month.
- **Steading**: a settlement left a day, a month and a year, in engine tests only. Speed measured in
  Chromium at 390 by 844 with the processor slowed six times (opens in 1.1 s, drags at 60 frames a
  second), not on a real phone.
- **Chess**: reply time on a Pi or old phone, and the levels' strength against real players, unmeasured.
- **Snake**: swipes and arrow buttons untried on a phone.

## The tests themselves

### Tests that run only where something is set up

Some tests need what a plain machine may not have. Each goes through a gate
(`apps/server/test/gates.ts`): where the thing is missing the tests are skipped and counted at the end
of the run, and under `OUTPOST_TEST_STRICT=1` they fail. `pnpm run doctor` says which are open on this
computer. A suite nobody is known to have run is a suite that may be broken, so this table says where
each one runs and when it last ran green. **Change the last two columns when you run one**; "not
recorded" means nobody has written it down, not that it fails.

| Suite | Gate, and what opens it | Runs by itself | Last green run | Where, by whom |
| --- | --- | --- | --- | --- |
| The HF engine's server tests (167) | `voacap`: `node scripts/fetch-voacap-data.mjs --cache` | Every pull request (CI, strict) | 20 December 2026 | GitHub Actions, Linux x86-64 |
| Search by meaning, server tests (13), with household separation by meaning | `model`: `node scripts/fetch-embedding-model.mjs` | Every pull request (CI, strict) | 20 December 2026 | GitHub Actions, Linux x86-64 |
| HTTPS with real `openssl` and `curl`; the streets service's script under `bash` | `openssl`, `curl`, `bash`: the programs | Every pull request (CI, strict) | 20 December 2026 | GitHub Actions, Linux x86-64 |
| The web suite's live exchange with GnuPG | `gpg` on the path; required under strict mode | Every pull request (CI, strict) | Not recorded. The test that failed on Linux in the first CI run (20 December 2026) failed on libgcrypt 1.12.0's own fault (dev.gnupg.org T8094), not Outpost's: since 21 December (45933600) it starts gpg's agent afresh and imports again where gpg names that version, and it passed 20 of 20 runs in an `ubuntu:26.04` container; since 24 December (8ceeb5a2) its steps keep their order in a shuffled run. No CI run of it since is recorded. 25 December 2026, by hand: 43 of 43 (gpg 2.5.24, libgcrypt 1.12.4) | macOS, a developer's machine; the container by hand on 21 December |
| The Raspberry Pi scripts (`deploy/pi/test/scripts.sh`, `run.sh`) | `pnpm check:pi` (bash; Docker if running), `pnpm check:pi:helpers` (Docker) | Every pull request (CI), and every night | 25 December 2026, `pnpm check:pi` by hand, 31 of 31 with Docker running (`check:pi:helpers` not run) | macOS, a developer's machine |
| The web suite's reading of the range files with GDAL (2) | `ogrinfo` on the path (GDAL); optional, not required under strict mode | No | 25 December 2026, by hand: 2 of 2 with GDAL 3.13.3 (Homebrew's GDAL here would not start until a missing `simdjson` library was found for it) | macOS, a developer's machine |
| P.533 on a real server (4) and against the ITU's reference cases (9) | `p533`: `node scripts/build-p533-engine.mjs` (Docker, git, the internet); required only by `OUTPOST_TEST_REQUIRE=p533` | No | Not recorded | |
| Streets against a real Valhalla (3) | `valhalla`: `OUTPOST_TEST_VALHALLA=1` and the `outpost-valhalla` image | No | Not recorded | |
| The worldwide repeater list at full size (1) | `scale`: `OUTPOST_SCALE=1` | No | Not recorded | |
| Browser tests, desktop and phone (`pnpm e2e`) | The packaged app (`node scripts/build-app.mjs`), the `voacap` cache, Playwright's Chromium | Every night (`nightly.yml`, four shards on Linux); its runs of 22 December were not green (below) | 21 December 2026, by hand in four shards (`pnpm e2e:shards`), with the iPhone specs: 158, 153, 155 and 155 passed, 621 in all; the fourth on its second run (below) | macOS, a developer's machine |
| Browser tests of search by meaning (`semantic.spec.ts`, 3) | A packaged app that holds the model: `build-app.mjs` stops without it unless told `--without-model`, and against an app built that way these three skip | Every night (`nightly.yml`); no green run recorded | 21 December 2026, in the run above | macOS, a developer's machine |
| Safari on an iPhone (23 `*.iphone.spec.ts` files) | Playwright's WebKit (`pnpm setup:dev --webkit`), then `pnpm e2e --project=iphone` | Every night (`nightly.yml`, on a Mac); two specs failed on 22 December (below) | 21 December 2026, all 63, in the fourth shard of the run above on its second run (62 on its first) | macOS, a developer's machine |

The dates in the first three rows are GitHub's first run of `.github/workflows/ci.yml`, in which the
server suite passed. Not yet arranged: the
P.533 engine in CI (it is built in Docker from the ITU's repository, which neither workflow does).
The nightly run of the packaged app, the browser tests, the iPhone specs on a Mac and the Docker
image for both architectures (`.github/workflows/nightly.yml`) has run, and no green run of it is
recorded. What the commits of 22 December say of its runs before them: the five browser test
records of run 51034763184, joined by hand, held 618 passed, two failed and one flaky test; the two
failures were iPhone specs, `maps-touch.iphone.spec.ts:176` and `repeaters-map.iphone.spec.ts:55`,
each on both of its tries, and were faults in the app (mended in 81e93084 and fda779b4); the step
that joins the records stopped, because the Mac's and Linux's records name different folders
(mended in 0fe29757); and the Docker image refused to start on both architectures, because the
workflow's `docker run` did not say the port is published only on 127.0.0.1 (mended in 7ad722bf).
Whether a run since then has passed is not written here: put the date of its first green run in the
rows above when it has.

The browser test that failed in the fourth shard's first run on 21 December is `maps-touch.iphone.spec.ts`, "Keep a map's Where? and
the Layers tab's find": after the tap on Find in layers the search box did not have the focus within
8 seconds. Alone on an empty server it failed once in five runs, so it is not a matter of what ran
before it.

### The slowest web test files

With one worker for each file, the web suite cannot end sooner than its slowest file. The twenty slowest,
measured on 24 December 2026 on an Apple M2 Max Mac (12 cores) with Vitest's default workers and other
work running beside them (load average about 10 at the start, 30 at the end): 487 files, 5,189 tests
passed and 2 skipped, 103 s from start to end, 471 s of file time in all. No file takes 30 s (TM-8's
mark). An earlier run the same morning at a lower load (5 at the start) took 82 s, and the same files
led it, each a few seconds quicker. Before 20 December the Fishing screen's tests were one file of 46
tests that took 51 s on the same machine (98 s on the cloud machine the audit used); they are now four
files with the same 46 tests.

| File (under `apps/web/src/`) | Tests | Seconds |
| --- | ---: | ---: |
| `features/games/fishing/fishing-page.test.tsx` | 13 | 22.0 |
| `features/power/power.test.tsx` | 28 | 19.8 |
| `features/games/fishing/fishing-page-sessions.test.tsx` | 23 | 19.5 |
| `features/repeaters/map/range.test.tsx` | 52 | 12.5 |
| `features/maps/data-page/map-data-page.test.tsx` | 74 | 10.4 |
| `features/encryption/engine.test.ts` | 43 | 10.1 |
| `features/games/fishing/world.test.ts` | 34 | 9.6 |
| `features/emergency-plans/emergency-plans.test.tsx` | 45 | 9.6 |
| `features/kept/kept-screens.test.tsx` | 19 | 8.3 |
| `features/maps/radio/point-range.test.tsx` | 26 | 7.4 |
| `features/propagation/plans/plans.test.tsx` | 28 | 7.2 |
| `features/games/fishing/fishing-page-learning.test.tsx` | 7 | 6.1 |
| `features/notes/encrypted-note.test.tsx` | 13 | 5.4 |
| `lib/markdown/figures/mermaid.test.tsx` | 10 | 5.2 |
| `features/tools/screens.test.tsx` | 28 | 4.9 |
| `features/games/fishing/fishing-page-address.test.tsx` | 4 | 4.6 |
| `features/games/draughts/draughts-page.test.tsx` | 12 | 4.5 |
| `features/household-book/journey-maps.test.ts` | 26 | 4.5 |
| `features/search/search-page.test.tsx` | 35 | 4.4 |
| `features/nuclear/nuclear-page.test.tsx` | 27 | 4.2 |

Each file still gets a fresh jsdom (Vitest's `isolate`, on by default). Sharing one between files was
tried on 24 December and failed in every shuffled run; `docs/audit/README.md` (TM-8) has the runs.

To measure again: `pnpm --filter @outpost/web exec vitest run --reporter=json --outputFile=web.json`,
then sort `testResults` by `endTime - startTime`. Not measured on a Pi or on the CI runner.
