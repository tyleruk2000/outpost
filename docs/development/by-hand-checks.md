# Checks only a person can make

What the tests, the Raspberry Pi and an automated reader could not try, as one list, by the
device you need in your hand. Written 21 December 2026; the checks that were held only in
tickets were added on 25 December. Each line says what to do and what to look for; tick
it, or write what happened beside it. What has and has not been tried, feature by
feature, is in [testing-status.md](../testing-status.md); this page is only the part that
waits for a person.

## First, at the Raspberry Pi

- [ ] **Plug in a radio.** With a sound device or an SDR attached: **Settings → Receivers**,
  switch Dire Wolf on, add a receiver with the address `host.docker.internal`, and see
  whether stations appear under **Heard on the radio**. With nothing attached the switch
  was tried and says so; decoding has never been tried.
- [ ] **Set the clock from a browser.** **Settings → Server status**: if the clock is said
  to be wrong, press the button that sets it, and check `date` on the Pi.
- [ ] **Prometheus and Grafana.** With Outpost started with `--metrics`, add the scrape job
  in [monitoring.md](../../deploy/pi/monitoring.md) to your own Prometheus, restart it, and
  see the target `outpost` up. Import `deploy/pi/grafana-outpost.json` into Grafana and
  check each panel shows figures (request times, jobs, storage, memory, temperature), not
  "No data". `/metrics` has answered `curl`; no real Prometheus has scraped it.
- [ ] **Memory for a small streets build.** Build the streets of one small country or
  region under **Maps → Offline maps** and watch `docker stats outpost-valhalla-1`: note
  the most memory it took. Only Great Britain's build has been measured (2.3 GB); the
  screen says smaller areas take less without a figure.
- [ ] **The two streets tests against the real image**, on the Pi:
  `OUTPOST_TEST_VALHALLA=1 pnpm --filter @outpost/server exec vitest run test/streets-valhalla.test.ts`
  and the same with `test/streets-valhalla-hills.test.ts`, with the `outpost-valhalla` image
  built. Neither has been run against the real service; the hills test checks the five
  assumptions listed in [street-routes-measurements.md](street-routes-measurements.md).
- [ ] **Great Britain's streets rebuilt with hills**,
  working on the Pi's own card or a USB disk (not the NAS, where the build failed). Record
  the times, memory and size as the measurements page asks, and walk Leatherhead to Box Hill
  with it.
- [ ] **France, and countries joined**, built as streets on the Pi: note the most disk
  used during the build and whether it finishes; the same on a 4 GB board or a Pi 4 if one
  is to hand. None has been run ([street-routes-measurements.md](street-routes-measurements.md)).
- [ ] **A streets build working on a USB SSD**: how much does it still write to the SD
  card? The screen already warns that a Great Britain build writes about 53 GB.
- [ ] **Health while the streets are packed.** During a full build, time
  `curl localhost:8080/api/health` while the task says "Packing the streets", and read
  `/sys/block/mmcblk0/queue/scheduler`: the build's low disk priority only works under BFQ.
- [ ] **A real power cut during a streets build**: is the three-minute wait for the
  service enough afterwards, and does the task say what happened? And a full disk on
  Docker's volume: does the build stop with a plain message?
- [ ] **A freshly written card**: the first image build from nothing, timed
  ([pi-only-review.md](pi-only-review.md), M1). Also M2 (search by meaning's memory over ten
  minutes), M5, M6 and M13 (a 4 GB board), M8 with ten large PDFs at four at once, and M14
  (what M4 and M8 write to the card).
- [ ] **Removing a reference archive**: after `docker compose restart kiwix`, is the
  archive's space on the share free (`df`)? Outpost now says the space is freed then.
- [ ] **A radio range, timed again.** The 100 km range took 2.3 s on 18 December, before
  the change of 25 December to how terrain sets are read.

## iPhone (Safari)

- [ ] **Open `http://outpost.local:8080`.** Does it open at once, or after about five
  seconds? From a Mac, `curl` waited 5 s to look the name up
  ([device.md](../device.md#reaching-it-as-outpostlocal)).
- [ ] **HTTPS.** **Settings → HTTPS on your network**: turn it on, trust the certificate on
  the phone, and open the `https://` address on port 8443.
- [ ] **Highlights on a reference page.** Open an article in a reference collection, select
  a sentence, highlight it, leave and come back: is it painted where it was? Do the same
  on a page with a table and on one in a right-to-left language.
- [ ] **Learning.** **Library → Learning**: is what was not started grouped by category, and
  are videos watched counted apart from pages marked done?
- [ ] **A range from a hilltop.** On the map, hold a hilltop, choose the radio range, and
  check the repeaters it lists against ones you know you can reach.
- [ ] **Print or save a PDF** of an emergency plan's cards from the phone.
- [ ] **The country list by finger.** On the map's Layers sheet, open the type-to-find
  country field and scroll its list with a finger: it should scroll, not move the sheet or
  the map. Tried only in Chromium.
- [ ] **Directions on the phone.** Plan a route: is the whole line fitted into view, with
  nothing off the right edge? Passed in a desktop browser against the Pi on 7 December.
- [ ] **Maps with the keyboard open.** Open a place's card, start typing in a field: does
  the docked card stay in view above the keyboard?
- [ ] **VoiceOver** over the map, the notes editor and the reader (and in Safari on a Mac):
  can each control be reached and is it named? Automated checks run on every screen; a
  screen reader has not.
- [ ] **A PDF inside a reference archive, and saving a link**, in Safari on the phone and in
  Firefox on a computer.
- [ ] **Outdoors leftovers**: messages no longer cover the map's readout, the route result's
  text box is readable, the route bar holds at the largest text, and saving a route twice
  says it is already saved. All four are tested; none has been seen on a real phone.
- [ ] **The Layers country field and Fishing** after a reload, in the background and in a
  second tab.

## A phone and a computer

- [ ] **Walk every screen**, on a real phone (an iPhone in Safari leaves about 390 by 664)
  and on a computer: each state (loading, empty, error, offline, a storage location away),
  light and dark, larger text, and on a phone the sheet at every height with the browser's
  bars. One area at a time, and file what is found: Maps (every tool and card, printing,
  offline regions, layers, satellite, routes, places, Sun, line of sight); Prepare and
  Tools (plans, supplies, weather, nuclear, power, compass, water, cooking, games,
  encryption, chat); Settings, the set-up guide and a first run on an empty install; Notes,
  Messages, Contacts and Kept; Storage, Manage and clean up, Downloads, Explore, Import and
  Bring back changes; the Library and reader (documents, collections, books, PDFs, EPUB,
  audiobooks, reference archives, Learning); Radio (propagation, coverage, plans,
  frequencies, repeaters, log, Morse); Home, Search, How search works and Help.
- [ ] **Play Fishing**, on a phone and a computer, at every pace. The Quick pace should stay
  easy for common fish (a simulated first-timer landed 15 of 15 in 22 to 31 s each); big and
  rare fish should be the challenge, and the giants on big-game tackle a long fight. Note
  bite waits, fight lengths and losses that feel wrong. Nobody has played the long paces.
- [ ] **Steading, Snake and chess on a phone.** Steading: is it quick enough, and can the
  zoomed-out buttons be pressed with a finger? Snake: do swipes turn it reliably? Chess: how
  long the computer takes to move, and how strong it feels, on an old phone (and on the Pi).
- [ ] **Range and walk colours over satellite imagery.** Turn satellite imagery on, show a
  radio range and a walking reach over hills, woods, towns and water, and say whether the
  range's and the walk's colours can still be told from the picture under them.
- [ ] **Range files in other apps.** Save a range as GPX and KML and open them in OsmAnd,
  Google Earth and Gaia GPS: the point, the ground in sight with its holes, the outline and
  the typical range should be where the map drew them. GDAL reads both
  ([testing-status.md](../testing-status.md)); no map app has opened them.
- [ ] **A real Calibre library.** Make the folder of a real Calibre library a storage
  location and use **Library → Import from Calibre**: titles, authors, series, covers, and
  books held only as MOBI or AZW3 left out and said so. Only made-up libraries have been
  read.
- [ ] **Wikipedia for twenty satellites.** On **Radio → Satellites**, press **Look up** for
  twenty satellites of different kinds (weather, amateur, the station, old and new): is the
  article the right satellite each time? Matching was spot-checked by hand only.

## Outdoors and in the dark

- [ ] **Night style with adapted eyes.** Once your eyes have adapted to a dark room (twenty
  minutes or more), turn on the map's Night (red) style: can the reds of a range and a walk,
  and the dimmed satellite imagery, be read without spoiling the eyes' adaptation? Worked
  out from contrast figures only.
- [ ] **High contrast in sunshine.** On a phone outdoors in bright sun, the map in High
  contrast: can the roads, labels and the cross be read at arm's length?
- [ ] **A sextant sight.** Take a sight of the sun with a real sextant, enter it in
  **Tools → Celestial navigation**, and compare the line of position with where you stood.
- [ ] **Irish Grid and ITM on the ground.** In Ireland or Northern Ireland, compare the
  map's Irish Grid and ITM references with a printed OSi or OSNI map, or a GPS, at a few
  marked points. Checked against OSi's worked examples and PROJ only.

## A printer

- [ ] **The household book's journey maps.** Make the book for a household with a journey
  planned, print the journey's map page, and check the route, the place names and the scale
  bar can be read on paper. A sample made from real map data looked right on screen.
- [ ] **A page with Arabic or Hebrew in a table**: columns should be right-aligned.
- [ ] **Low ink.** Print a map page in the Low ink style on a real printer: are the
  roads, contours and labels clear with little ink?
- [ ] **Grab cards at 100%.** Print the A6 and the wallet grab cards with scaling off
  (100%, not "fit to page"): measure them (the wallet card folds to 85.6 by 54 mm) and check
  the cut marks line up.
- [ ] **The household book's map of home and the meeting points**, printed at A4 and at
  Letter with real map tiles installed, and looked at in light, dark and on a phone first:
  the places should be on the map and named, and nothing cut off at either size. Tested only
  with a stand-in for the map.
- [ ] **A road route card** for a route across Great Britain and France, printed.
- [ ] **The household book's repeater maps**: is the hatching clear on paper and in other
  PDF readers?

## Radios

- [ ] **A mesh radio.** Connect a Meshtastic radio under **Settings → Mesh radio**: messages
  both ways, a radio's position on the map and the roll call (switched on for that radio
  only), the radio's own TLS, and Mosquitto installed from apt on the Pi and on Windows.
  Never tried with a real radio; MeshCore positions also wait on one.
- [ ] **A LoRa APRS board with NOCALL.** Flash CA2RXU's LoRa_APRS_iGate, receive-only, with
  the callsign left as NOCALL and `enableServer` on: does Outpost read stations from its
  KISS port 8001, and does the board send nothing?
- [ ] **An AIS decoder over UDP.** On another computer, run AIS-catcher sending NMEA by UDP
  to Outpost's address, with the ship receiver set to **It sends to Outpost (UDP)** and, in
  Docker, the port line in `compose.yaml` uncommented. Ships should appear; then try a
  decoder on the same computer, which should be counted as from another address and
  ignored ([heard-on-the-radio.md](../heard-on-the-radio.md)). Check also that 144.390 MHz
  is still North America's APRS frequency.

## A USB drive

- [ ] **Make a portable drive** with place names, OS place names and the routes you hold
  ticked. None of the three has been tried against the real sources or a real drive.
- [ ] **The encrypted switch.** Make the drive once with **This drive is encrypted** off:
  an earlier version of a page should not be on it. Turn it on and update: it should be.
  Turn it off and update again: it should be gone.
- [ ] **Start Outpost from the drive** on another computer, change a page, highlight a
  passage in a reference collection, and **Bring changes back** at home.
- [ ] **Pull the drive out in the middle of a download.** On the Pi, start writing a
  portable drive (or any download to a location on a USB drive) and pull the drive out
  while an item is downloading. The write should stop, saying the drive is not connected,
  and **Storage** should show the location as disconnected. Then look at the empty folder
  it was mounted at (`ls` the mount point): nothing should have been written there, on the
  Pi's card. Plug it back in, choose **Try again**, and see it carry on from the partial
  file rather than start again ([portable.md](../portable.md),
  [storage.md](../storage.md#what-happens-when-a-drive-is-unplugged)). Only a removed folder
  has stood in for a pulled drive so far.
- [ ] **Copying to a real USB stick, timed**, on the Pi and on a Mac: each file is flushed
  as it is written; if that adds minutes, say so in the ticket.

## A Quansheng UV-K5

- [ ] **Read its manual.** The maker's page gives neither the battery voltage nor the
  receive current, and the manuals are Dropbox links that bar automated readers, so the
  radio is not among the power devices. With the manual open (or the radio and a meter),
  note the battery's voltage and capacity and the current on receive and on transmit.

## A browser: pages that refused an automated reader

These were not read, and were not worked around. Each needs the page opened and its terms
(and the document, where one is named) read; say what you find and the entry can be added
or left out.

- [ ] **Public Safety Canada**, *Your emergency preparedness guide: 72 hours*
  (`publications.gc.ca/site/eng/9.695019/publication.html`): the PDF sits behind an
  "Information Archived on the Web" page. Also *Keeping the Heat In* (Natural Resources
  Canada), on the same site.
- [ ] **Transport Canada**, *Safe Boating Guide* (TP 511E, 2026), on `tc.canada.ca`.
- [ ] **New Zealand Get Ready** (`getready.govt.nz/copyright/`) and its household plan.
- [ ] **Ireland** (`gov.ie/en/help/copyright/`) and its emergency guidance.
- [ ] **Australia's federal NEMA** terms (`nema.gov.au`; it timed out twice).
- [ ] **MetService** (New Zealand): its code of practice for reusing warnings.
- [ ] **Broadcasters' schedules and frequencies** for the radio sheets: BBC (the Radio 4
  long wave end date, the World Service), NHK World, DW, RFI, RNZ and RNZ Pacific, ABC,
  CHU, ACMA, CBC and ISED, KBS, SABC; ComReg 02/71 R17; Switzerland's VVNF Anhang 1; the
  French licence-free services. These sheets are marked "not verified" until read.
- [ ] **US Army Publishing Directorate** (`armypubs.army.mil`): its `robots.txt` bars
  automated readers, so the survival and mountaineering manuals are linked, not listed as
  files. A check of the FM 21-76 filter quote against an official copy waits on the same.
- [ ] **MeteoAlarm's members page**: the service names were read from a search engine's
  copy, not the page itself.
- [ ] **NIOSH's *Cold Stress* card** (`cdc.gov`, which answered 403): if its terms allow,
  it can be listed among the survival sources.
- [ ] **The RNLI's sea safety advice**: its terms have not been examined.
- [ ] **WFP's papers on prioritising rations** (403): not used for the ration calculator.
- [ ] **Four NOAA tide stations**, 9415265, 9415423, 9415584 and 9416131: NOAA's metadata
  service answered 403 every time, so they are left out of Tide times. Open each on
  `tidesandcurrents.noaa.gov` and say whether they have harmonic constants.

## Decisions still open

- [ ] **Tide gauges**: about 650 gauges' terms are set by each provider (GESLA). Include
  them all, only those whose terms were read, or none?
- [ ] **Three messages** (to NCTV, the Army Publishing Directorate and the SQLite library's
  maintainers) were left unsent at your word on 19 December. They stay unsent until you say.
- [ ] **A release key**, so Outpost can update itself from the app: "not now" on 19 December.
- [ ] **Three fish** (inconnu, eastern Pacific bonito, yellowtail amberjack): the names are
  settled; which species and range each name covers is not.
- [ ] **HTTPS on the Pi stays off.** The port is published but HTTPS has not been turned on,
  so on a phone the browser gives no secure context (`window.isSecureContext`): it cannot
  keep copies out of reach of the server, encrypt, use the live compass or find its own
  position ([offline.md](../offline.md), [encryption.md](../encryption.md)). Accept that, or
  turn it on for a test?
- [ ] **`hotspot.sh`** has only been run with `--dry-run`. Try it on the Pi, or leave it
  marked untested?
- [ ] **MOBI and AZW3 books**: no reader for them in the browser is in the lockfile. Write
  or add one, or keep saying "convert it to EPUB in Calibre"?
- [ ] **Environment Canada's alerts** are read in English only. Show the French text too
  (for a household that asks, or always beside the English)?
- [ ] **The Moon** is out by up to 1.9 arcminutes against five USNO moments. Enough, or add
  a fuller theory (ELP-2000/82 or Meeus's chapter 47 tables, with a source added)?
- [ ] **Fishing's methods and baits** (about 420 fish) have no open source to check them
  against. Keep them, labelled as judgement, or leave them out?
- [ ] **Removing the built streets on the Pi** would test removal for real but deletes the
  2.9 GB build, about an hour and a half to make again. Do it, and when?
- [ ] **A portable drive's maps**: street names and nearby places not held at home, satellite
  pictures and walking and cycling cannot be put on a drive today. Each is a feature of its
  own (the last needs Valhalla packaged for the drive). Build any of them, or leave them?
- [ ] **Kept medical sheets locked to a key**, opened on the phone without the server, and
  **tags, icon and cover changed on a kept page out of reach**: both are worth building only
  if HTTPS is turned on (above). Build them then, or drop them?
- [ ] **Five damaged backups** on the network share (18, 19 and 20 December and 25 December
  03:00 among them) fail their check. Outpost never deletes a backup it cannot verify
  without being asked. Delete them by hand, or keep them?
- [ ] **Power devices without a datasheet** (AnyTone current draw, PMR446, Samsung 25R and
  40T, LG HG2, iPhone 15, Anker): find the datasheets on the web, or leave them out?

### From the page-by-page review of 26 December (first seven units)

Left as they were; each is a matter of taste or design, not a fault.

Maps on a wide screen:
- [ ] At 1024×768 with the largest text and the panel opened again, the map is about 240 px
  wide: the search field shrinks to about 24 px and Tools and Where I am overlap the cross.
  Should a reopened panel give way there?
- [ ] Browser Back with the place form open leaves Maps altogether (panel pages are not Back
  steps on a wide screen). Should they be? Forward after Back does not reopen a closed card.
- [ ] Escape does nothing in the wide place form; a reload part-way through a new place
  loses it without asking.
- [ ] Cancel on a new place nobody has touched now asks "Discard this place?", as the phone
  does. Should an untouched new place close at once on both?
- [ ] After End directions the From and To rows read "Not chosen"; pressing To brings the
  kept route back but opens no list. Show the kept route in the rows, or open the list too?

Maps on a phone:
- [ ] At the largest text on a 320 px phone a place card's title wraps a word or two a line
  and pushes Directions, Edit and Move below the fold.
- [ ] A phone held sideways (844×390) gets the tablet layout, and the Tools sheet opens over
  the navigation rail.

Directions and routes:
- [ ] Country names are written without "the" ("through United Kingdom and France").
- [ ] A planned route's GPX and PDF are named without its stop; the saved route's name has it.
- [ ] "Change the end" is the first button for every error, a server error included.
- [ ] A very short drive is headed "0 km, about 1 min".
- [ ] A 6 km walk is a small line in the middle of a large map on its route card.
- [ ] Stops cannot be reordered in Directions: only added, removed, and the ends swapped.

Offline maps:
- [ ] At 320×568 with the largest text the Keep a map dialog's stacked buttons take about
  half its height.
- [ ] The empty state shows "Keep a map of…" twice (header and card).
- [ ] Cancelling a download that has received nothing removes the place without asking.
- [ ] Skeleton bars barely show in the dark theme (the shared component).

Radio and sky on Maps:
- [ ] Magnetic north lines are drawn at the centre's declination across the whole view:
  about 11° out at the coasts at continent zoom. Hide them below some zoom, or give each
  line its own declination?
- [ ] Line of sight loses both ends on a reload; a radio range survives.
- [ ] Line of sight from an aircraft's card uses the ground under it and ignores its altitude.
- [ ] With nothing heard, Layers shows no "Heard on the radio" group at all.
- [ ] "Phone's compass" is offered on a desktop, and ends with "was not allowed".

Home and search:
- [ ] Results from an unplugged drive are not marked as unopenable in the list.
- [ ] Home with only pages leaves the left column empty (recent documents are listed, not
  recent pages).
- [ ] In quick search every item under "Available to download" repeats those words.
- [ ] "51 results" on Everything counts catalogue entries that are listed apart.
- [ ] Ranking oddities, unchanged: "AND OR NOT" returns 30 results; a run of single letters
  returns catalogue entries.

Library:
- [ ] A few links in running text are small touch targets on a phone (Packs on Explore,
  "Set a home", the LibriVox link, "Download the original").
- [ ] On the phone bar "More" lights up together with "Library" on the Calibre screen.

Only a real device can show: a real GPS reading the GPX with Outpost's own mark on its
directions; Back after a reload in real Safari and Chrome, and whether Safari flashes an
error screen as it leaves; a real phone compass taking a bearing for true north; a pulled
USB drive; imported map files on the NAS staying put after Remove.

### From the page-by-page review of 26 December (the last seven units)

Thirty-nine questions were left by these units. The owner answered ten on 26 December and
left the rest to judgement; what was decided is in the changelog. These are still open:
some were found not to be what they seemed, and some came up while the decisions were made.

- [ ] **Storage** says "470 passages in the search index" beside "Your library is empty". The
  passages are the catalogue's descriptions of what can be downloaded, not guides that come
  with Outpost. Say so in the sentence, or leave it?
- [ ] **Earlier versions**: rows saved in the same minute now show their seconds. Should the
  heading of the comparison ("As it was on …") show them too?
- [ ] **Check-in**: the roll call is the whole Outpost's, not one household's, so no
  "For <household>" line was added. Should the page say whose roll call it is?
- [ ] **Offline drill**: Frequencies now reads "No channel of your own chosen", but still
  counts in "N things missing or out of date" and carries the red mark. Count it, or show it
  more quietly?
- [ ] **Keeping in touch**: a step's "When, for this step" field lines up with the foot of
  its neighbour's hint, as the medical sheets' fields did. Give it the same fix?
- [ ] **Weather**: Update now fetches GDACS and the USGS in every country, and MeteoAlarm in
  the UK, not only in a UK plan; it is no longer greyed out before a place is chosen. Keep
  it worldwide, or the UK only?
- [ ] **Supplies**: the Change dialog asks before throwing away what was typed, as Add now
  does (they are one dialog). Keep it asking?
- [ ] **Printed pages**: the plan's "Which band for each pair" is in a new plain box (grey
  border, no mark), a fourth kind beside the red, blue and amber ones. Keep the new kind?
- [ ] **Heard**: the APRS tab's licence line says something different from the page's, so
  both stay. The Aircraft and Ships tabs repeat the page's line word for word. Drop those two?
- [ ] **PDF file names**: a radio plan's now has its date before its name. Eight others can
  still lose the date behind a long name (HF prediction, comparison and coverage, power
  plan, medical sheet, satellite pass, Sun times, learning progress). Fix them the same way?
- [ ] **The Moon's "tonight"** now runs from the place's own midday. The sentence still says
  "between midday and midday" beside times on another clock. Say whose midday?
- [ ] **Recipe scaling** at exactly 1 writes a pack as "1 × 400 g tin". Leave the line as
  typed there instead?
- [ ] **Power plan**: a figure of 0 (0 V, say) is dropped without a word; an emptied field
  now says the last figure is kept. Say the same for 0?

Left as they were, by judgement, unless the owner says otherwise: the contact editor's Cancel
and Save bar at the largest text; the NHS credit's "as at 211126" (their terms ask for it);
the forecast chart's first hour (it is the hour in progress, kept so there is a figure for
now); an arrow key not starting Snake again after a crash; a peg solitaire game given up not
counting toward "Fewest pegs left"; a packaged app run directly is not a supported install.

Only a real device can show: tel and SMS links, CardDAV and the Android contact picker over
HTTPS; kept copies with the server really gone; a real USB drive and a real NAS share in the
wizards; a long check or reclaim on the Pi (the way to meet "already being checked");
"Use this device's location" for a portable household; cards and the sundial printed at 100%
and measured; the barcode scanner with a real camera; Morse audio and a wired key; real
receivers on Heard; the live compass, the cooking timer on a sleeping phone, and phones
reading the QR codes; how fast the chess and draughts computer answers on the Pi; touch
drags in Solitaire, Snake and the Steading on a real phone.
