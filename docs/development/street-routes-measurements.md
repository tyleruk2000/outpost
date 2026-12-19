# Street routes: Valhalla against our router, measured

Measured 23 Nov 2026 on the owner's Raspberry Pi 5 (8 GB, SD card, Raspberry Pi OS,
Outpost and a monitoring stack running) and, for comparison only, a Mac with Apple silicon
(10 cores, Docker with 23 GB). Valhalla 3.9.3, `ghcr.io/valhalla/valhalla:3.9.3`
(arm64). The country file for both routers: Geofabrik's Great Britain extract of
22 Nov 2026, 2.21 GB.

## Decision: both, everything built on the Pi

**Our router stays the default "Drive".** **Valhalla is an optional add-on for door to
door, walking, cycling and reachable areas, built on the Pi itself.** A Mac is not part
of the path.

Why:

- **A Pi 5 builds Great Britain for Valhalla on its own: 56 minutes, two threads,
  completed**, with at least 4.0 GB of memory left all the way through and Outpost
  answering throughout. So a person with only a Pi can have it. The costs are real and are
  said up front: keep 8 GB of disk free to build (the working folder held 5.2 GB when the
  build ended; its peak was not measured), 2.7 GB afterwards, about 53 GB
  written to the disk per build, and the Pi busy (slower, swap full) for that hour.
- **Our router is still better at what it does**: the owner's high-level lines (7 to 8
  lines for 350–670 km, against Valhalla's 26 to 59 turn-by-turn steps), the named
  Channel crossing choice, 0.08–0.18 s on the Pi, a 30 MB network built in under three
  minutes on the Pi with 47 MB written. Nothing about it needs to change.
- **Valhalla does what ours cannot**: real streets at both ends (ours stops at "then local
  roads to the end"), walking and cycling, and reachable-area shapes. Our main-roads graph
  can do drive-time reach quickly (0.35 s for an hour on the Pi) and its extent matches
  Valhalla's, but it has only main roads: no walking, cycling or door to door.
- **Hosting stays simple**: off by default, one switch to turn on (below), no port opened,
  nothing fetched from the internet after the image, and the rest of Outpost unchanged
  without it.

What the owner does:

- **Install**: `./deploy/pi/install.sh --street-routes` (or `COMPOSE_PROFILES=routes` in
  `.env`, then `docker compose up -d --build`). It downloads Valhalla's image once
  (about 700 MB). Then, from Offline maps → Map data, build streets for a country whose
  country file is in storage: about an hour for Great Britain on a Pi 5.
- **Update**: build again from Map data. The streets in use keep working until the new
  ones are ready; a failed or stopped build leaves them as they were.
- **Remove**: take `routes` out of `COMPOSE_PROFILES` and run `docker compose up -d`;
  delete the `valhalla-tiles` volume to free the disk.

Limits to say plainly in the guide:

- An SD card wears with writes: a monthly rebuild of Great Britain is about 0.6 TB a
  year. A USB SSD is better for anyone rebuilding often. (No figure for any particular
  card's endurance is claimed here.)
- France (5.1 GB, 2.3 times Great Britain) and joined countries were not built on the Pi.
  Expect two to three hours and more memory; offer them on a Pi only once measured.
- A Pi 4, or a Pi with 4 GB, was not tried. The Great Britain build used about 2.3 GB on
  top of what was running; with Outpost and Kiwix beside it, 4 GB is likely too tight.
  Smaller areas (a county, Greater London) build in one to three minutes and are the
  safe offer there.

## Building, Great Britain

| | Pi 5, Valhalla (2 threads) | Pi 5, ours | Mac, Valhalla (4 threads, comparison) | Mac, ours |
| --- | --- | --- | --- | --- |
| Wall time | 56 min (boundaries 77 s, tiles 53 min, packing 75 s) | 168 s | 54 min* | 184 s |
| Memory | 2.3 GB taken from what was available (6.3 → 4.0 GB at the lowest); its processes' resident size peaked at 7.5 GB, mostly memory-mapped working files | 367 MB peak | 12.7 GiB (Docker's figure, with page cache) | 630 MB peak |
| Swap | 511 of 511 MB used (other services paged out) | none | — | — |
| Result on disk | 2.73 GB tiles tar (tiles folder 2.6 GB, deleted after packing) | 30 MB | 2.73 GB | 30 MB |
| Written to the disk | 53 GB (the Pi's background is 13 MB a minute) | 47 MB | — | — |
| Completed | yes | yes | yes | yes |

\* The Mac's Valhalla build read the country file through Docker Desktop's file sharing,
which made it slower than the Pi; it is here only to show the Mac is not needed.

During the Pi build Outpost's `/api/health` answered in 1 to 130 ms, once 1.3 s; load
average 3 to 8 with up to 47% of the time waiting on the disk. Docker's memory limit is
not applied on Raspberry Pi OS (the memory cgroup is off), so the build was guarded by a
watchdog stopping it below 1 GB available; it never came near. The sidecar keeps that
guard (`VALHALLA_MIN_AVAILABLE_MB`, default 800).

Smaller areas on the Pi (2 threads):

| Area (Geofabrik) | Country file | Build | Tiles tar | Written |
| --- | --- | --- | --- | --- |
| Kent | 54 MB | 59 s | 77 MB | 0.7 GB |
| Greater London | 131 MB | 142 s | 185 MB | 2.3 GB |
| Great Britain | 2.21 GB | 56 min | 2.73 GB | 53 GB |

## Serving on the Pi

Valhalla served the Pi-built tiles with two threads on a port bound to 127.0.0.1. At rest
70 MB; after the runs below 2.1 GB resident, of which 0.7 GB its own and 1.4 GB tile data
mapped from the tar (the system drops that when short).

Times in milliseconds, three runs each (two for reachable areas); the first run of a
session reads tiles from the card.

| Request | Valhalla on the Pi | Ours on the Pi |
| --- | --- | --- |
| Leatherhead → Epsom, car, 7 km | 675, 34, 32 | — |
| Leatherhead → Box Hill, walk, 6 km | 16, 17, 16 | — |
| Leatherhead → Dorking, cycle, 9 km | 33, 34, 32 | — |
| King's Cross → Tower of London, walk, 6 km | 219, 269, 214 | — |
| Westminster → Camden Town, cycle, 5 km | 202, 207, 227 | — |
| Leatherhead → Manchester, car | 630, 332, 324 (347 km, 3 h 14) | 257, 111, 109 (346 km, 3 h 35) |
| Leatherhead → Edinburgh, car | 265, 215, 220 (644 km, 6 h 20) | 212, 179, 180 (667 km, 7 h 00) |
| Leatherhead → Penzance, car | 118, 95, 96 (442 km, 4 h 11) | 77, 79, 76 (441 km, 4 h 41) |
| Reachable, drive 15 min from Trafalgar Square | 619, 598 | 59 (main roads only) |
| Reachable, drive 30 min | 1,777, 1,726 | 147 |
| Reachable, drive 60 min | 5,605, 4,698 | 349 |
| Reachable, drive 15, 30 and 60 min in one request | 4,610, 4,563 | — |
| Reachable, walk 30 min | 111, 112 | — |

Valhalla's drive times are 10–15% shorter than ours: its default speeds are higher than
our table (ours drives at 90% of the limit, under a ceiling). Neither counts traffic.

## Quality

**Directions for the long drives.** Ours, Leatherhead → Manchester, 7 lines:

```
M25 (E30) - Watford          Clockwise, join at J9 (Leatherhead), leave at J16 (Denham) for Birmingham
M40 (E05) - Birmingham       … leave at Umberslade for Birmingham (E,N & C)
M42 (E05) - Birmingham (E,N & C)
M6 (E05) - Birmingham (C & N)  … leave at J19 (Tabley Interchange) for Manchester
A556 - Manchester (M56(E))
M56 - City Centre
A5103                        … then local roads to the end
```

Valhalla's, 26 steps, from "Drive northeast on Upper Fairfield Road." through "Enter the
roundabout and take the 2nd exit onto M25.", "Take exit 16 onto M40 (W) towards
Birmingham/Oxford.", "Keep left to take exit 3A onto M42 North towards Birmingham
(E,N & C)/…", "Keep right to stay on E 05." (that is the M6), "Take exit 19 onto
M56(E)/A556 towards Manchester/Stockport." to "Turn left onto Lloyd Street." and "Your
destination is on the left." Edinburgh is 59 steps against our 8 lines; Penzance 44
against 8.

- **Signs** come through well in Valhalla: exit numbers, the road branched to and the
  places towards, as separate fields (`sign.exit_number_elements`, `exit_branch_elements`,
  `exit_toward_elements`).
- **European routes** (`int_ref`) come through only as street names: the M6 stretch is
  named "E 05" alone, so the instruction reads "Keep right to stay on E 05", which no one
  in Britain would recognise. Ours keeps the road number first and the E-routes in
  brackets. Valhalla's narrative should not replace the owner's lines.
- **Door-to-door ends**: ours joins the B2122 16 m from the Leatherhead start and ends
  "then local roads to the end" (Manchester, from the A5103; Penzance 1 km). Valhalla gives
  the streets: 6 steps from the door to the M25 and 7 from the M56 to the door, with
  roundabout exits counted. That is what door to door should add.
- **Route choice** differs on Edinburgh: Valhalla takes the M1, A1(M) and A68 (644 km),
  ours the M6, A74(M) and A701 (667 km). Both are reasonable; it comes from the speed
  tables. Valhalla names part of the A1 "E 15" here too.

**Reachable areas.** Rendered and looked at: Valhalla's 15, 30 and 60 minute drive areas
from Trafalgar Square nest as expected (15 minutes a ragged patch of central London,
60 minutes out to about the M25, with fingers along the motorways), and the 30 minute
walk is an area about 2.5 km in radius. Our own 60 minute reach
over main roads covers almost the same extent as Valhalla's 60 minute area, so a drive-
only reach on our network would be a fair cheaper option; walking would not.

## Hills in a build

Added 19 Dec 2026. **Nothing in this section has been measured on a Pi yet, and the real
Valhalla test for it has not been run**: no Valhalla image was on the computer it was
written on, and fetching one was not allowed there. What is below is what the code does,
what was timed on a Mac without Valhalla, and what to run and record.

**What it does.** Where hills and heights (terrain) are installed for the area of a build,
Outpost first makes heights from its own terrain tiles in the form Valhalla reads: `.hgt`
files as the Shuttle Radar Topography Mission has them, one a square of one degree, 3,601
by 3,601 heights (one every arc second, about 30 m), whole metres, two bytes each with the
high byte first, from the north-west corner, -32768 where the terrain does not say;
25,934,402 bytes a square, in `N51/N51W001.hgt` under the build's work folder
(`<work>/outpost-streets-work/elevation`, or `elevation` in the `valhalla-tiles` volume
when it works on the device's own disk). Nothing is downloaded: the squares are those that
hold some of the source files' area (the box in each file's header, else its country's)
and some installed terrain, read at the zoom whose cells are about 30 m, and a square with
no terrain in it, or none of it above the sea, is not written. The sidecar builds with
`additional_data.elevation` set to that folder and removes it when the build ends, however
it ends; the streets are served with no heights folder, and no address to fetch heights
from is ever configured (and the service's network has no way out). The tileset says
`hills: { terrain, squares }`. Walks and rides are then asked for with `use_hills` 0.5
(Valhalla's own default for both, sent explicitly), so a way round a steep hill is taken
where it costs little. A ride's time from such streets already counts the hills and is
kept as it came; a walk's is still put right by Outpost over the terrain (Tobler's rule),
as before. The climb, the descent and the profile are read from Outpost's own terrain in
both cases: Valhalla returns none of them with a route unless it holds the heights while
serving, which it does not here.

**Without terrain** a build, its request to the sidecar and every request to Valhalla are
exactly as they were, and the screen says "Hills are not in this build". **Terrain added
after a build**: times are put right over it as before (that never needed a rebuild), the
route says its way "was chosen as if the ground were flat", and Offline maps says to build
again to have the hills in the choice.

**Timed on a Mac (Apple silicon), without Valhalla, 19 Dec 2026**: one square wholly
covered by made-up terrain (66 PNG tiles of 512 cells at zoom 11) took 4.6 s to make, in a
process of 0.4 GB; a square the terrain does not reach is skipped after one look.

**Expected on a Pi 5 for Great Britain, not measured**: Geofabrik's box for Great Britain
holds about 140 squares, of which about 75 have land. At a guess of 12 s a square with
land, 15 to 20 minutes before the build proper, at `nice` 19 (and `ionice` idle where the
container allows it); about 2 GB of `.hgt` files in the work folder while the build runs
(the check before it starts asks for the upper bound, every square, 3.6 GB, plus the
build's own three times the source file). How much longer Valhalla's own build takes with
heights, how much more it writes and how much memory it takes are **not known**. The
estimate shown before the button says "about N more minutes … (a guess: not measured
yet)" from `HEIGHTS_SECONDS_PER_CELL` in `apps/server/src/modules/streets/heights.ts`; the
countdown during the build still uses the figures measured without heights, so it will
say "taking longer than usual" towards the end until the table above is measured again.

**To run on a computer with the image** (a few minutes; builds a made-up village round a
made-up hill twice, without and with heights, and prints a table):

```bash
docker build -t outpost-valhalla:local docker/valhalla
OUTPOST_TEST_VALHALLA=1 pnpm --filter @outpost/server exec vitest run test/streets-valhalla-hills.test.ts
```

It fails if a walk or a ride over the hill does not go round it once the streets have
heights, if Valhalla's configuration names anywhere to fetch heights from, or if either
line of `VALHALLA_TIMES_HILLS` (`client.ts`: a ride's time counts the hills, a walk's does
not) is wrong; that last is taken from reading Valhalla's source, not yet from a run.

**To measure on the Pi** (Great Britain, terrain for it installed, work folder on the NAS):

1. Before: `free -m`; `cat /sys/block/mmcblk0/stat` (seventh field, sectors written); the
   NAS share's free space; `docker compose --profile routes up -d --build valhalla` so the
   sidecar is this branch's.
2. **Offline maps → Add a place → Great Britain → Walking and cycling**, **Where it works**
   on the NAS. Write down the last line under "What building it takes" (the squares'
   minutes and room it guesses).
3. While "Making heights from the terrain: n of N squares" runs: the time from the first
   square to the last (Downloads and tasks shows the step); `top` for the
   `streets-heights` process (its `NI` should be 19, and its memory); `du -sh` of
   `outpost-streets-work/elevation` on the NAS at the end and the count of `.hgt` files;
   whether Outpost's `/api/health` still answers in milliseconds.
4. While Valhalla builds: the time of each stage as before (boundaries, tiles, packing),
   lowest `MemAvailable`, `docker stats outpost-valhalla-1`, and from
   `docker compose logs valhalla` the line "building with heights from …".
5. After: the tiles tar's size (was 2.73 GB); that `outpost-streets-work` holds neither
   `build` nor `elevation`; sectors written; Offline maps says "Hills are in this build";
   then three routes each way (Leatherhead → Box Hill on foot, Leatherhead → Dorking by
   bicycle, a walk across the Lake District or Snowdonia) with their times in the table
   under Serving, and the same routes' distance and climb against the build without
   heights, if their figures were kept.
6. Put the figures in the tables above, set `HEIGHTS_SECONDS_PER_CELL` to what was
   measured, add Great Britain with heights to `MEASURED` in `tiles.ts`, and take "not
   measured" out of the estimate's sentence.

## The sidecar

`docker/valhalla/` (image pinned by digest, plus osmium-tool to join neighbouring country
files), `outpost-valhalla.sh` (serves `current/tiles.tar`; builds or imports when Outpost
leaves `request.json` in the `valhalla-tiles` volume; `status.json` per stage; stops on
`cancel` or short memory; swaps only a finished build in), the Compose service `valhalla`
under the profile `routes` on an internal network with no published port,
`deploy/valhalla/build-tiles.sh` (build on any computer with Docker, optional), the
`.env.example` lines and `deploy/pi/install.sh --street-routes`. Tried on the Mac: a build
joining Kent and East Sussex, an import, a stopped build (the tiles in use kept serving),
a missing file, a build replacing the tiles in use, and a stop of the container in 2 s.
Not yet run on the Pi in Compose.
