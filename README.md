# Outpost

**Knowledge beyond the network.**

Outpost is a self-hosted, offline-first knowledge and preparedness app. One program, on a
laptop, a home server, a NAS or a Raspberry Pi, holds an offline encyclopedia, your own
documents and notes, offline maps and road routes, contacts, a household message board,
radio planning tools, calculators, and each household's emergency plans, supplies and
printed book, behind one search box.
You choose what to download while you have a connection; after that, everything you kept
works with the network cable pulled out. Phones and other computers on your home network
use it in their browser.

**What it is not:**

- **Not a cloud service.** It runs on a computer you own. No telemetry, no analytics.
- **Not an account system.** There is no sign-in: everyone who can reach it can read and
  change everything, so it is for one person or a household on a network they trust.
- **Not an emergency service.** Its plans, calculators, forecasts and simulator are
  general information; its board and mesh radio are not a way to call for help. In an
  emergency, follow the emergency services and official warnings.
- **Not chatty.** Nothing leaves the machine except as the direct result of a press (see
  [offline.md](docs/offline.md)).

Outpost is open source under the [MIT Licence](LICENSE). It is version 0.1.0, not yet
released, and has been tried by hand on a Mac with Apple Silicon and one Raspberry Pi 5.
[What has not been tried](docs/testing-status.md) lists the rest, by feature.

![Home](docs/screenshots/home.webp)

*Home, with made-up demonstration data, as are all the pictures here.*

## Features

Each guide, also inside Outpost under **Help**, says what a feature does and does not do.

### Home and search

| Feature | What it does |
| --- | --- |
| Home | What is in the library, free space, the emergency plan, how long food and water last, and anything new on the board. |
| [One search](docs/search.md) | One ranked list from documents, notes, reference archives, places, contacts, plans and supplies, each with the reason it was found; other spellings and word forms are searched too, a typo gets "did you mean", and a word your library never mentions is named. |
| [Quick search](docs/search.md) | Ctrl or Cmd + K finds screens, settings and guide sections by name or everyday words. |
| [Search by meaning and OCR](docs/search-by-meaning.md) | One switch, and the model that comes with Outpost finds passages saying the same thing in other words. Scanned pages are read in English. **How search by meaning works** and **How search was tuned** explain each step with diagrams. |

![Search results, each with the reason it was found](docs/screenshots/search-reasons.webp)

![How search by meaning works](docs/screenshots/how-meaning-works.webp)

### Library, collections and the reader

| Feature | What it does |
| --- | --- |
| [Your documents](docs/library.md) | PDFs, EPUBs, Word documents (.docx), Markdown, HTML, text and images, indexed by page, originals untouched. |
| [Highlights and margin notes](docs/library.md#highlights-and-margin-notes) | Highlight words in a PDF, Markdown document or EPUB chapter, add a note, and copy them all to a page in Notes; the file is never changed. |
| [Books from Calibre](docs/library.md#books-from-calibre) | Your Calibre e-books with their authors, series, tags and covers; the Calibre folder is only read. |
| [Audiobooks](docs/library.md) | A zip of chapters becomes one book; each device keeps its place. |
| [Save a web page](docs/notes-and-imports.md) | Keep a readable copy of an article from its address. |
| [Explore and packs](docs/sources.md) | A catalogue of 469 entries (Kiwix archives and official handbooks) in 24 packs, browsable offline; each states its size and licence first ([format](catalog/README.md)). |
| [Reference collections](docs/architecture.md) | ZIM archives (Wikipedia and the like) read in the app through kiwix-serve behind a sandboxing proxy. |
| [Learning progress](docs/learning.md) | Where each learner got to in the reference collections, and which of those held have not been started: every one read in the reader counts once someone has said who is learning on the device, and the tab asks. Unstarted collections are grouped by category and say **Not started**, without page counts; videos watched are counted apart from pages marked done. |
| [Included with Outpost](docs/radio.md) | Nine radio reference sheets compiled from regulators' documents, and sixteen LogBook73 radio books. No download needed. |

![A shipped radio reference sheet in the reader](docs/screenshots/reader.webp)

### Maps

| Feature | What it does |
| --- | --- |
| [The map](docs/maps.md) | On a phone, a search bar, the map and a sheet, with **Layers** and **Tools**; on a computer, Directions at the head of the panel beside the map. Back closes the last thing opened. |
| [Offline maps](docs/map-data.md) | **Keep a map of…** (a country, part of one or an area you draw), tick Map, Routes, Nearby places or Walking and cycling, and see the size before anything downloads. One row a place, updated from there: opened, it lists each kind held with its size and its own **Remove**, and **Change detail** fetches a place's map again at more or less detail. A folded row shows a count of nearby-place kinds on a phone, or their names separated by semicolons on a wider screen. Sets requested for a drawn box are listed on its row as well as under the country. It says what each set covers (the whole place, a part of it or a drawn area) and will not fetch the same thing twice. Routes and street names can also be built from a source file you already hold. When everything selected comes from kept files, **Build from the kept file** is offered directly, with a local size estimate and no request to a map source. |
| [Terrain and contours](docs/map-styles.md) | Every map comes with its hills: hill shading, contour lines and the height of the ground, in metres or feet. |
| [Places and routes](docs/map-routes.md) | Saved places; routes drawn with distance, ascent and profile; GPX, KML, KMZ and GeoJSON in, GPX out. |
| [Directions](docs/road-routes.md) | Drive, Door to door, Walk or Cycle, worked out on this device and written as you would write it down: the road, the place on the signs, the junctions, the ferry or tunnel. Planned as soon as both ends are known; the last places chosen are kept on the device. Says which country still needs its roads. A printable route card and a plain-text copy. |
| [Reachable from here](docs/map-getting-around.md) | How far you get in 15, 30 or 60 minutes from any point, over main roads or, with Walking and cycling, every street. |
| [Find and record routes](docs/map-routes.md) | Look a named route up in OpenStreetMap, or record where you walk while the screen is on, over `https`. |
| [Coordinates and place search](docs/map-places.md) | Grid references, UTM, MGRS and Maidenhead; offline place names, and every British postcode. An address typed whole is found by its postcode, with the street beside it where the place names have it. Street names can be read from a country's OpenStreetMap source file, for the streets other lists lack (no house numbers). Results include the town or village where known, including when choosing a household's home. |
| [Sun, grey line, line of sight](docs/map-sun-and-radio.md) | Sunrise and twilight anywhere, day and night over the map, and whether two points can see each other. |
| [Estimated radio range](docs/map-sun-and-radio.md) | From any point, the ground a handheld, PMR446, CB or mesh radio should reach over the hills installed: coloured from weak to strong, with a typical range and the share of ground in reach. It bends round ridges as radio does (ITU-R P.526) and, with **Surroundings**, allows for houses, trees or a town round the other radio (ITU-R P.2108). **Why this shape** shows the ground along any direction, and the card counts and lists the repeaters held that stand inside the range. A rough guide from typical figures, not a measurement. |
| [Relay planning](docs/map-sun-and-radio.md) | In **Line of sight**, choose two ends and **Find ground both ends can reach** to find possible relay sites. Uses the selected radio model and surroundings at the relay, or line of sight only; all three radios are assumed to be the same kind. Both links must be usable. An estimate to check on the ground, not a guarantee. |
| [Satellite imagery](docs/map-imagery.md) | NASA's Blue Marble for the world, 10 m Sentinel-2 for an area, and aerial photographs for New Zealand and the US. |
| [Layers on the map](docs/reference-layers.md) | Published data for the map (boundaries, airports, shelters, population, flood zones), each with its source and licence. **Manage** beside a layer opens Offline maps at the place that holds it, on its own line, where it is updated or removed. |
| [Food and supplies](docs/reference-layers.md) | Shops, food banks, water, fuel and pharmacies from OpenStreetMap (and in the UK the Food Standards Agency), with the nearest of each to home worked out offline. Each kind is held for a whole place, a part of one or an area you draw, and Offline maps says which. |
| [Printing](docs/map-printing.md) | A one-page PDF map at a stated scale. |

![The map with places and a route](docs/screenshots/maps.webp)

![Offline maps: one row for each place, saying where its map, routes and nearby places stand](docs/screenshots/offline-maps.webp)

<img src="docs/screenshots/add-a-place.webp" width="480" alt="Keep a map, asking what it is for"> <img src="docs/screenshots/route-needs-france.webp" width="300" alt="Directions saying France has no roads yet, with a button to add them">

![A drive from Leatherhead to Chamonix, with its directions](docs/screenshots/road-route.webp)

<img src="docs/screenshots/route-card.webp" width="420" alt="The printable route card">

![Reachable from here: 30 minutes' drive from Leatherhead](docs/screenshots/reachable.webp)

*The drive's roads are made up, not OpenStreetMap's; the reach is a recorded real answer.*

### Notes

| Feature | What it does |
| --- | --- |
| [Notes](docs/notes-and-imports.md) | A page tree and block editor with links between pages, templates and Markdown export. |
| [Import files](docs/notes-and-imports.md) | Brings in Markdown, HTML and Notion exports, saying first what will be made and what left alone. |
| [Encrypted pages](docs/encryption.md) | A page can be encrypted with an OpenPGP key, so it is ciphertext wherever it is copied. |

![The notes editor, in the dark theme](docs/screenshots/notes-dark.webp)

### Chat and answers from the library

| Feature | What it does |
| --- | --- |
| [Answer from my library](docs/ai.md) | With a language model you run yourself (Ollama, llama.cpp or LM Studio), search writes a short answer from your documents, citing each statement. Outpost includes no model; the [set-up guide](docs/setup-guide.md) gets one running. |
| [Chat](docs/ai.md) | Conversations with the same model, kept on your Outpost and readable by everyone who can open it. |
| [Looking things up](docs/ai.md) | Off by default: a model in Chat can read places, supplies, plans, weather and the library, and shows what it read. |
| [Which model](docs/which-model.md) | Seven small models measured on one Mac, one of them also on a Raspberry Pi, with a recommendation where a model is chosen. |
| [Tools for other programs (MCP)](docs/mcp.md) | The same read-only tools at `/mcp` for programs on the home network; off by default, switched on only at Outpost's own computer. |

![A Chat reply showing what it looked at](docs/screenshots/chat-looked-at.webp)

*The reply is from the test suite's stand-in model server, not a language model.*

### Contacts, messages and encryption

| Feature | What it does |
| --- | --- |
| [Contacts](docs/contacts.md) | People to reach when the phones are down, with a one-page emergency list; vCard in, and a read-only CardDAV copy for a phone. |
| [The household board](docs/messages.md) | Messages, check-ins and files between devices on the home network, with no internet; anyone on it can post under any name. |
| [Mesh radio](docs/mesh-radio.md) | The board reaches beyond the Wi-Fi through a Meshtastic or MeshCore LoRa radio. |
| [OpenPGP](docs/encryption.md) | Make keys, encrypt and sign text and files, and encrypt pages, in the browser; checked against GnuPG but not audited. |
| [Ciphers by hand](docs/encryption.md) | Pencil-and-paper ciphers with printable pads, for interest; they protect nothing from a computer. |

<img src="docs/screenshots/phone-messages.webp" width="320" alt="The household board on a phone">

### Radio

| Feature | What it does |
| --- | --- |
| [HF propagation](docs/hf-propagation.md) | How often a shortwave path gets through, hour by hour and band by band, for your equipment, by VOACAP on your computer. A monthly median for planning, not today's conditions. |
| [A second model](docs/hf-propagation.md) | Optionally runs the ITU's P.533 beside VOACAP and states where they differ; you build its engine yourself. |
| [Coverage, plans and log](docs/hf-propagation.md) | Where one transmitter is heard, which band serves each pair of stations hour by hour, and a contact log beside the prediction. |
| [Repeaters](docs/radio.md) | Repeaters from a file, by hand or from publishers that allow it, on the map. For a 2 m or 70 cm repeater, where a handheld should get into it, coloured by strength as the radio range is; line of sight for other bands. |
| [Heard on the radio](docs/heard-on-the-radio.md) | APRS stations, aircraft and ships your own receivers decode, on the map; listening only. |
| [Satellites](docs/satellites.md) | When amateur, weather and crewed satellites pass over and what to tune to through a pass, worked out on the device. **Satellites now** in the map's Layers panel links to **Radio, under Satellites**, where they are managed. |
| [Morse trainer](docs/morse-trainer.md) | Learn by ear with the Koch method, send on screen, keyboard or a real key, and practise a contact. |
| [Frequencies to listen to](docs/radio-frequencies.md) | Time signals, broadcasters, weather, distress channels and emergency nets by country, each with its source and the day it was checked. |
| [What needs a licence](docs/radio-licences.md) | What you may listen to and send on in the UK and the US, from the regulators' own documents. |

<img src="docs/screenshots/radio-hub.webp" width="560" alt="The Radio hub: listen, learn, plan">

![An HF prediction from London to Birmingham on 40 m](docs/screenshots/propagation.webp)

### Tools

Every calculator answers as you type and shows, under **How this is worked out**, its
formula, its source with the date read, and the range it holds for.

| Feature | What it does |
| --- | --- |
| [Water](docs/tools.md) | Water to store by the UK, CDC, Ready.gov or WHO figure, rain from a roof, filter life, and making water safe to drink. |
| [Outdoors](docs/tools.md) | Walking time by Naismith's rule, gradient, bearing, wind chill and heat index. |
| [Radio calculators](docs/tools.md) | Antenna lengths, path loss, radio horizon, cable loss, dBm and S-units. |
| [Building and cooking](docs/tools.md) | Concrete, roof pitch, heat loss; roasting times, safe temperatures and recipe scaling. |
| [Power and batteries](docs/tools-power.md) | How long a battery bank or power station runs your devices, from makers' figures; the bank drawn as wired; solar, cable and generator calculators and saved power plans. |
| [Compass](docs/tools-compass.md) | Magnetic and grid north from true north at a place (World Magnetic Model 2025), and a live compass on a phone over `https`. |
| [Solar clock](docs/tools-solar-clock.md) | The sun's position, setting a clock from a shadow after a power cut, and a sundial and nocturnal to print. |
| [Night sky](docs/night-sky.md) | The Moon's phase and times, a star chart for a place and time, and finding north by the stars. |
| [Celestial navigation](docs/celestial-navigation.md) | A position from sextant sights, the almanac worked out on the device; for learning, not for navigating a vessel. |
| [Tide times](docs/tides.md) | High and low water at stations within 100 km, worldwide, from NOAA's and TICON-4's constants; not for navigation. |
| [Garden](docs/garden.md) | What to sow, plant and harvest this month in the UK, from the RHS calendar, and a record of sowings. |
| [QR codes and devices on this network](docs/tools-qr-and-network.md) | Make QR codes on the device, and list what answers on the local network. |

![A power plan's battery bank, drawn as it is wired](docs/screenshots/power-bank.webp)

### Preparedness

| Feature | What it does |
| --- | --- |
| [Households](docs/households.md) | One household or several, fixed or on the move: each with its own people, supplies, plans and papers, chosen from the sidebar. Preparedness opens with **Getting ready**: five steps. |
| [Emergency plans](docs/emergency-plans.md) | Plans for a power cut, flood, severe weather, sheltering or leaving, from templates naming whose guidance each step is; **Use now** shows them in large type. |
| [Household papers](docs/household-papers.md) | A medical sheet for each person, the communication plan, grab cards and one PDF binder. Records only, no medical advice. |
| [Household book](docs/household-book.md) | A few questions, then a printable emergency book from the answers and what Outpost holds: first minutes, people, help near home, first aid, water, journeys, the radio plan and the repeaters round home, mapped with where a handheld should get into each, worked out for open ground or allowing for houses, trees or a town. |
| [Check-ins, log, checks, drill](docs/readiness.md) | "I'm safe" in one press with a roll call, a log of events, routine checks with what is overdue, and an offline drill. |
| [Supplies](docs/supplies.md) | Food, water and kit at home: how many days they last for your household, what to use first, and what to buy; food energy from USDA FoodData Central, shipped. |
| [Weather and hazards](docs/weather.md) | Forecasts, national warnings (UK, Europe, US, Canada, New Zealand, Japan), climate averages and England's river levels, fetched on a press. A barometer log. |
| [Nuclear preparedness](docs/nuclear-preparedness.md) | An educational workspace: an effects simulator from Glasstone and Dolan's published model, reference layers and a radiation emergency plan. Estimates for an idealised case, never targets or casualty figures. |

![Getting ready: five steps, three done, the emergency plan next](docs/screenshots/getting-ready.webp)

![Two households: a home, and a caravan that moves](docs/screenshots/households.webp)

![An emergency plan's steps, each with its source](docs/screenshots/emergency-plan.webp)

<img src="docs/screenshots/book-repeaters.webp" width="520" alt="The household book's page of repeaters round home">

### Games

| Feature | What it does |
| --- | --- |
| [Allotment and Steading](docs/games.md) | A household plot that grows in real British months, and a settlement of workshops, belts and power on a land you choose; nothing is lost while you are away. |
| [Cards and puzzles](docs/games.md) | Solitaire, peg solitaire, Sudoku, Pairs and Snake. |
| [Draughts and chess](docs/games.md) | Against the computer or two at one device; chess reads and writes PGN and FEN. |
| [Fishing](docs/games.md#fishing) | Fresh water and the sea anywhere in the world, at made-up places. A visit is at the pace you choose (bites in seconds, or waits of minutes to hours that go on while the page is hidden or reloaded), with up to three rods. A catch log of 481 species, each with its sources and, as food, safety notes that name theirs. For learning the idea of fishing, not a guide to identifying fish or to local rules. |
| [Skerry](docs/games.md) | Twelve puzzles solved at a pretend terminal that teach files, searching and pipes. |

![Fishing at a made-up lake: a fish just landed, with the spot, the tackle and the catch log](docs/screenshots/fishing.webp)

### Looking after it

| Feature | What it does |
| --- | --- |
| [Downloads and tasks](docs/downloads-and-tasks.md) | Every download and task in one place, each with a page of its own: progress, time left and what happened; downloads resume and are checksummed. |
| [Storage](docs/storage.md) | Disks, USB drives and NAS shares as storage locations; collections move between them with verification. Offline maps are one row, opened by place. |
| [Manage and clean up](docs/storage.md) | Everything installed in one list; each removal says first whether it can be undone. |
| [Backups](docs/storage.md#backing-up) | The database, attachments and text to a file, by hand or on a schedule, optionally encrypted. |
| [Portable drives](docs/portable.md) | A USB drive that runs Outpost on another computer with nothing installed, and brings back what was written on it. Catalogue items not held at home can be downloaded straight onto the drive. |
| [Take everything out](docs/storage.md#taking-everything-out) | One `.zip` of your things in formats other programs read: Markdown, vCard, GPX, CSV, ADIF and the original documents. |
| [On this phone](docs/offline.md) | Over HTTPS the app, chosen notes, routes, map areas and plans stay on a phone to read away from the server. |
| [HTTPS on your network](docs/deployment.md#https-on-your-network) | An `https` address with no domain and no internet, from a certificate Outpost makes or one of your own. |
| [Server status and updates](docs/device.md) | The server's health, clock and `outpost.local`; updates from the app or a USB stick. |

![The page of one task: what it was, how it ended and what happened](docs/screenshots/task-page.webp)

![Settings, in groups](docs/screenshots/settings.webp)

## Install and run

**Setting up a Raspberry Pi for a household?** Follow
[On a Raspberry Pi, step by step](docs/deployment.md#on-a-raspberry-pi-step-by-step) from
the start ([below](#on-a-raspberry-pi) in short). Every way to install, and every
setting, is in [deployment.md](docs/deployment.md).

### With Docker Compose

You need Docker with the Compose plugin. The build needs the internet; no image is
published.

```bash
git clone https://github.com/tyleruk2000/outpost.git
cd outpost
cp .env.example .env
docker compose up -d --build
```

Open <http://localhost:8080>. While you still have the internet, fetch VOACAP's data so
the HF planner works offline (559 kB):

```bash
docker compose exec outpost node /app/scripts/fetch-voacap-data.mjs --data-dir /data
```

It answers only on its own computer. To let other devices on your network in, read
[deployment.md](docs/deployment.md), set these in `.env` and run `docker compose up -d`:

```ini
OUTPOST_LAN_ACCESS=true
OUTPOST_BIND=0.0.0.0
```

### From source

You need Node.js 26 or newer and pnpm 9 (pnpm refuses an older Node.js, and says so).

```bash
git clone https://github.com/tyleruk2000/outpost.git
cd outpost
pnpm install
pnpm setup:dev     # once, with the internet: map fonts and icons, the search-by-meaning model (24 MB),
                   # and for the tests the HF planner's data and a browser; `pnpm run doctor` lists them
pnpm build
node scripts/fetch-voacap-data.mjs --data-dir apps/server/data   # the HF planner's data (559 kB)
pnpm start
```

Open <http://localhost:8080>. `pnpm start` does not read `.env`: set `OUTPOST_DATA_DIR`,
`OUTPOST_STORAGE_ROOTS` and, for LAN access, `OUTPOST_HOST=0.0.0.0` with
`OUTPOST_LAN_ACCESS=true` in the shell. Reference collections need kiwix-serve beside it.
One Outpost runs on a data folder at a time: a second started on the same folder stops
and names the address of the one already running.

The packaged app (`node scripts/build-app.mjs`, a folder that runs with only Node 26) is
described in [deployment.md](docs/deployment.md).

### On a Raspberry Pi

**Start with [On a Raspberry Pi, step by step](docs/deployment.md#on-a-raspberry-pi-step-by-step)**:
from writing the card to the family's phones, with a NAS, nightly backups, maps, walking
and cycling, and a reference library, using only the Pi and a laptop. A 64-bit system and
a card of 64 GB or more are needed; 4 GB of memory is enough for keyword search, reading,
notes and maps. In short, signed in to the Pi:

```bash
sudo apt update && sudo apt install -y git
git clone https://github.com/tyleruk2000/outpost.git && cd outpost
./deploy/pi/install.sh --dry-run --install-docker --lan   # what it would do
./deploy/pi/install.sh --install-docker --lan             # needs the internet this once
```

Where `.env` has no time zone yet, the installer gives Outpost the Pi's, so nightly
backups run by the Pi's clock; one already set is left alone. The scripts in `deploy/pi/`
also connect a NAS folder (`nas-share.sh`), make a Wi-Fi hotspot (`hotspot.sh`) and open
Outpost as the Pi for restoring a backup (`on-this-pi.sh`); run each with `--dry-run` or
`--help` first. Back up before updating (**Settings → Automatic backups → Back up now**).

## What needs a download or a build first

Outpost ships its code, catalogue, reference sheets and radio books, the frequencies to
listen to, USDA FoodData Central's energy table, the World Magnetic Model, NOAA's and
TICON-4's tide constants, and the fishing game's species, tackle and food facts.
Everything else is fetched only on a press or a set-up line, and states its size first:

| What | Size, and why it is not bundled |
| --- | --- |
| [Offline maps: map and hills](docs/map-data.md) | Shown at Check size (an area of up to 60 GB); OpenStreetMap data for the place you choose |
| [Offline maps: routes and nearby places](docs/road-routes.md) | Read from the country's source file (Great Britain's 2.2 GB makes 30 MB of routes), kept or deleted after, as you choose |
| [Walking and cycling](docs/deployment.md#street-routes) | An optional add-on (`./deploy/pi/install.sh --street-routes`); on a Pi 5, Great Britain takes 2.7 GB and 56 minutes to build, the United Kingdom 2.9 GB and 91 minutes |
| [Street names from OpenStreetMap](docs/map-places.md#street-names-from-openstreetmap) | Built locally from a country source file; the source file is downloaded only when asked if it is not already kept. Estimated database space is 12% of the source file's size. The reader runs in a separate process that exits after the read, releasing its memory ([measurements](docs/map-places.md#street-names-from-openstreetmap)). |
| [Place names](docs/map-places.md) | A GeoNames dataset; for Great Britain OS Open Names, 103 MB |
| [Reference collections](docs/sources.md) | A few megabytes to many gigabytes, each under its publisher's licence |
| [VOACAP's data](docs/hf-propagation.md) | 559 kB; the ITU has not given permission to pass it on |
| [The second HF model](docs/hf-propagation.md) | Built on your computer with Docker, plus 137 MB of maps; under no open licence |
| [Satellite imagery and aerial photographs](docs/map-imagery.md) | The world at 2 km: 256 MB fetched, 15.5 MB kept; Sentinel-2 about 16 MB per 100 km² |
| [Layers on the map, food and supplies](docs/reference-layers.md) | Stated per item; a source file runs from 1.95 MB (Rutland) to 1.72 GB (England) |
| [Catalogue items for a portable drive only](docs/portable.md#getting-things-for-the-drive-only) | The catalogue's size for each, totalled and checked against the drive's free space; written straight to the drive, nothing kept at home |
| [Audiobooks](docs/library.md) | Downloaded by your browser from LibriVox's links |
| [A model server](docs/setup-guide.md) | Several gigabytes a model; your choice, Outpost includes none |
| [The device-maker registry](docs/tools-qr-and-network.md) | About 3.9 MB; the IEEE states no permission to pass it on |
| [Map fonts, icons, search model](docs/deployment.md) | The model is 24 MB; fetched once at build time |

## Privacy and security in brief

The full threat model is in [security.md](docs/security.md).

- **No accounts.** Whoever can reach Outpost can read and change everything; a household
  PIN limits changes to devices unlocked with it, but is no defence against someone
  determined. A device is unlocked only by typing the PIN on it; no device can let another in. Wrong PINs are limited for each address and for the whole network, and while
  a PIN is set only an unlocked device can download a backup; backups and drives hold no
  PIN. By default only the computer it runs on can reach Outpost. Turn LAN access on only
  on a network where you trust everyone, and never expose it to the internet without a
  proxy that asks people to sign in.
- **Some things only the computer itself may do**: erasing everything, restoring a
  backup, changing the backup passphrase or certificates, setting up the mesh radio or
  MCP, and pointing Outpost at a model or embedding server on that computer other than
  where one usually listens (unless started with `OUTPOST_ALLOW_REMOTE_ERASE=true` or
  `OUTPOST_ALLOW_REMOTE_SETTINGS=true`). A task only the computer may start can only be
  paused, resumed or cancelled there too.
- **Every outbound request follows a press**, except three a person set up earlier (an
  embedding server, a remembered network share, the mesh radio's link). No telemetry,
  CDN or remote fonts. Downloads and saved web pages cannot be pointed inside your network,
  and never reach a link-local address, even where downloads from private addresses are
  allowed. The log names each request by its route, never what was searched for.
- **Your model, your address.** Answers and Chat send your question and passages of your
  library only to the model server you set; each request is checked against the address
  it actually connects to. While MCP is on, any program on the network that speaks it can
  read what the tools read.
- **Reference archives are shown only inside Outpost**, in a sandbox that cannot read
  Outpost's storage or API; another site cannot frame their pages.
- **Storage.** Outpost never reads or writes its own files on a storage location or drive
  through a link, never uses a storage location that is or holds its data folder, and runs
  one server to a data folder. Wrong network share passwords are held back, which stops
  guessing through Outpost and locking you out of the NAS.
- **The board and the mesh radio** are readable by everyone on the network or channel.
- **Nothing is encrypted at rest** except private keys, what you encrypt, and backups
  with a passphrase. Use encrypted drives for anything that leaves the house.

Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Data sources and licences

Every source and its terms, in its publisher's words, are in [sources.md](docs/sources.md);
the fishing game's are in its own
[SOURCES.md](apps/web/src/features/games/fishing/data/SOURCES.md).

| Source | Licence or terms |
| --- | --- |
| OpenStreetMap (maps, street names, routes, nearby places, layers, food and supplies) | ODbL |
| Ordnance Survey OS Open Names; Environment Agency; Food Standards Agency | OGL v3.0 |
| Mapterhorn (terrain) | Various open licences ([attribution](https://mapterhorn.com/attribution)) |
| GeoNames; Natural Earth | CC BY 4.0; public domain |
| Kiwix archives; kiwix-serve | Each archive its own; GPL-3.0, run as a separate program |
| Official publishers in the catalogue (CDC, FEMA, UK government, WHO and others) | Each its own, stated on each entry |
| NASA Blue Marble; Copernicus Sentinel-2; LINZ; USDA NAIP | Credit to NASA; free, full and open; CC BY 4.0; public domain |
| VOACAP via hfcast-engine; ITU-R ITURHFProp | Apache-2.0, coefficients not shipped; no open licence, nothing shipped |
| Open-Meteo; Met Office; NASA POWER; PVGIS | CC BY 4.0; Crown copyright; credit to NASA; credit to the JRC |
| OurAirports; Wikidata; WorldPop; BABS | Public domain; CC0; CC BY 4.0; open use with source |
| USDA FoodData Central; World Magnetic Model 2025; NOAA tide constants (shipped) | CC0; public domain; public domain |
| TICON-4 tide constants, DGFI-TUM (shipped) | CC BY 4.0 |
| Fishing species: Wikidata; USGS Nonindigenous Aquatic Species; NOAA Fisheries; Fishes of Australia (shipped) | CC0; public domain; public domain; CC BY 3.0 AU |
| Fishing species: single figures from English Wikipedia, each revision linked (shipped) | Facts only, no text copied |
| Fishing safety notes: US FDA; Queensland Government; Japan's Ministry of Health, Labour and Welfare | Only which species each names is used, no wording copied |
| Frequencies, the RHS's growing months | Facts, each page named and dated |
| Emergency plan templates (UK Government and others) | OGL v3 and others, quoted where allowed |
| Glasstone and Dolan, *The Effects of Nuclear Weapons* (1977) | A US Government work |

Outpost and its reference sheets are under the [MIT Licence](LICENSE); the LogBook73 radio
books under that project's MIT licence. Dependencies' licences are in
[architecture.md](docs/architecture.md) and `THIRD-PARTY-LICENSES.txt`; OpenPGP.js
(LGPL-3.0) ships as a separate file. Typefaces: Atkinson Hyperlegible and Literata (SIL
Open Font Licence).

SPOOLTENNA is a trade mark of Panther Creek Solutions LLC, named only to say which
antenna is meant. QR Code is a registered trademark of DENSO WAVE INCORPORATED.

Projects that showed the way (no code taken): Internet-in-a-Box, PrepperPi, Offgrid Pi,
Paperless-ngx, Organic Maps.

## Developing and contributing

Code, catalogue entries and documentation are welcome: start with
[CONTRIBUTING.md](CONTRIBUTING.md), which has the checks to run (there is no continuous
integration). The README pictures are made again with
`cd e2e && pnpm exec playwright test -c readme-screenshots.config.ts` after
`node scripts/build-app.mjs`.

## Documentation

Every page of `docs/` and `docs/development/` is also inside Outpost, under **Help**.
Besides the guides linked above:
[Deployment](docs/deployment.md), [Updating](docs/updating.md),
[Troubleshooting](docs/troubleshooting.md), [Security](docs/security.md),
[Offline use](docs/offline.md), [Map quick start](docs/map-quick-start.md),
[Radio quick start](docs/radio-quick-start.md), [Reading EPUB books](docs/epub.md),
[Scanned pages (OCR)](docs/ocr.md), [How search ranks results](docs/search-ranking.md),
[Reference collections in search](docs/search-reference-collections.md) and
[What has not been tried](docs/testing-status.md).

For developers: [Architecture](docs/architecture.md), [API](docs/api.md),
[Server modules](docs/development/server-modules.md),
[Web screens](docs/development/web-screens.md), [Design quality](docs/development/design-quality.md),
[Releases](docs/development/releases.md), [Dependencies](docs/development/dependencies.md), [Checks only a person can make](docs/development/by-hand-checks.md), and how each area works:
[answers and search](docs/development/answers-and-search.md),
[library, notes and games](docs/development/library-and-games.md),
[encryption and contacts](docs/development/encryption-and-contacts.md),
[households](docs/development/households.md),
[preparedness](docs/development/preparedness.md),
[printed pages](docs/development/printed-pages.md),
[storage, backups and HTTPS](docs/development/storage-and-https.md),
[maps](docs/development/maps.md), [Maps redesign](docs/development/maps-redesign.md),
[Maps on a phone](docs/development/maps-on-a-phone.md),
[road routes](docs/development/road-routes.md),
[street routes](docs/development/street-routes.md) and
[their measurements](docs/development/street-routes-measurements.md),
[radio](docs/development/radio.md), [HF propagation and Morse](docs/development/propagation.md),
[tools](docs/development/tools.md), [working worldwide](docs/development/worldwide.md),
the [offline audit](docs/development/offline-audit.md) and the
[Pi-only review](docs/development/pi-only-review.md). The
[codebase audit of 6 December 2026](docs/audit/README.md) holds its reports and the plan
that follows from them; it is not inside Outpost.
