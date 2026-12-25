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

Added 19 Dec 2026. **Making the heights has been measured on a Pi (22 Dec 2026, below);
Valhalla building with them has not, on a Pi or in the real Valhalla test**: the one try on
the Pi failed before Valhalla read the heights, for a reason that has nothing to do with
them. What is below is what the code does, what was timed on a Mac without Valhalla, what
was measured on the Pi, and what is still to run and record.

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

**Expected on a Pi 5 for Great Britain** (written 19 Dec, before the measurement below):
Geofabrik's box for Great Britain holds about 140 squares, of which about 75 have land.
Making them was guessed at 12 s a square, 15 to 20 minutes; the Pi took 3.1 s a square
planned (below). They are made at `nice` 19 (and `ionice` idle where the container allows
it); about 2 GB of `.hgt` files in the work folder while the build runs (the check before
it starts asks for the upper bound, every square, 3.6 GB, plus the build's own three
times the source file). How much longer Valhalla's own build takes with heights, how much
more it writes and how much memory it takes are **not known**. Since 25 Dec 2026 the estimate
shown before the button gives one time for the whole build, the heights counted in it: "This
takes about N minutes on a Raspberry Pi 5 with the hills' heights made first (a guess until
it is timed)", and the hills' line gives only the room they need (it used to say "Making them
takes about N more minutes …" beside the build's own time). The heights' part is from
`HEIGHTS_SECONDS_PER_CELL` in
`apps/server/src/modules/streets/heights.ts`, **3.1 s a square planned since 24 Dec 2026**:
the 22 Dec run's 6 min 50 s (410 s) over its 132 squares planned. It is counted per
square planned, not per square written (4.9 s), because the estimate is made before
anyone knows which squares hold land; 132 squares then add about 7 minutes. The
countdown during the build still uses the figures measured without heights, so it will
say "taking longer than usual" towards the end until the table above is measured again.

**Measured on the Pi 5, 22 December 2026 (M5b): the heights made, the build failed.** The
owner's Pi 5 (8 GB, SD card, memory cgroup on: Outpost capped at 1 GiB, the streets service
at 3 GiB), at commit ec6a8acf. The installed United
Kingdom streets (2,885,406,720-byte tiles tar, built 23 Nov without heights) built again
for the United Kingdom (source file 2,291,161,370 bytes, kept on the NAS) with the United
Kingdom's terrain, **Where it works** on the NAS (a Synology share over SMB 3.0, connected
by `nas-share.sh`; for the run the streets service was given one writable folder,
`outpost-streets-work`, and the rest of the share stayed read-only to it). Asked through
the API as the screen asks; one run; sampled every 10 s.

| What | Measured |
| --- | --- |
| Before the button | 59 minutes for the build, and "Hills are in this build … That takes about 27 more minutes on a Raspberry Pi 5 (a guess: not measured yet) and up to 3.4 GB more room where the build works": 132 squares planned |
| Making heights from the terrain | about 6 min 50 s from the first square to the last (within the 10 s sampling): 3.1 s a square planned, 4.9 s a square written |
| `outpost-streets-work/elevation` at its end | 84 `.hgt` files, 2,178,489,768 bytes (84 × 25,934,402); the other 48 squares hold no land and were not written |
| The heights process | `/app/server/workers/streets-heights.mjs`, `NI` 19, about 258 MB resident; Outpost's container (`docker stats`) 383 MiB at most |
| The service's log | "building with heights from /storage/nas/docs/outpost-streets-work/elevation" as the boundaries began |
| Reading boundaries | 86 s, then failed (77 s for Great Britain without heights, on the card) |
| Building tiles, packing | not reached |
| Lowest available memory | 5,957 MB (6,871 MB before); the streets service 684 MiB at most (`docker stats`) |
| Written | 82 MB to the card in the 8.5 minutes; about 2.2 GB to the NAS (its free space) |
| Serving meanwhile | `/api/health` every 10 s under 10 ms (42 samples); a walk across central London every minute in 0.06 to 0.15 s (9 of 9) |
| After | tiles tar unchanged (2,885,406,720 bytes, same build date, no hills); `outpost-streets-work` held neither `build` nor `elevation`; routes as before (Leatherhead to Box Hill on foot: 6,319 m, 167 m of climb, "chosen as if the ground were flat") |

**Why it failed.** The task ended "Valhalla stopped at "admins": …": Valhalla's
`valhalla_build_admins` builds its boundaries database in memory and then could not write
it to the work folder on the share ("failed to save database to
/storage/nas/docs/outpost-streets-work/build/admins.sqlite"). It is SQLite (with SpatiaLite)
on an SMB share, and it is the build's first file there, so **every build working on that
NAS over SMB fails the same way, with or without hills**: no build on a NAS work folder had
been tried before. Not looked into further (a single run was allowed). Two more things seen:
the message the task shows is the build log's last three lines cut at 400 characters
(`outpost-valhalla.sh:226`), and here the first of them was one of Valhalla's harmless
"NOT NULL constraint failed: admin_access.admin_id" warnings (28 of them in the 23 Nov build
that succeeded), so the real cause was cut off part of the way through its path; and the
NAS's free space stayed about 2.2 GB lower after the work folder was removed, as though the
share keeps deleted files (a recycle bin), which was not looked at.

**What changed after it (24 Dec 2026), not yet run on the Pi.** A build working on
another disk keeps Valhalla's boundaries database, the one SQLite file a build writes
(`valhalla_build_timezones` is never run, and the timezones file the configuration names
is never made), in the streets' own work folder, `/tiles/work` in the `valhalla-tiles`
volume, and removes it once the tiles are packed, or with that folder when the build
fails or is stopped, or when the service starts again after a restart cut one short. The
large files stay in `outpost-streets-work/build`: the tiles, the joined source file, the
packed tar, and `valhalla_build_tiles`'s own working files (`ways.bin`, `nodes.bin`,
`edges.bin` and the rest), which are plain files it maps into memory, with no locks;
whether those behave on an SMB share has **not been tried**. The size of `admins.sqlite`
for Great Britain was not recorded (it was removed after the 23 Nov build); tens of
megabytes are expected, and the service asks for 256 MB free on the streets' own volume
before such a build starts. A failed step now says one line of the log: the last marked
`[ERROR]` or `[FATAL]`, else a crash's own words (after `what():`), else the last line that
reads as an error and is not marked `[WARN]` or `[INFO]`; at most 300 characters, keeping
the start and the end. The whole log stays in `last-build.log` in the volume.
`outpost-streets-work` itself is kept, empty, when a build ends: only its `build` and
`elevation` folders, which the build made, are removed (the comments had said the folder
was deleted).

**Measured on the Pi 5, 24 December 2026 (M5b again): the boundaries passed, the tiles
failed; a build no longer works on a network share.** The same Pi 5 and Synology share
(SMB, mounted `cifs`, `vers=3.0,cache=strict,nounix,mapposix`), at commit 4e53f31d: Great
Britain for walking and cycling, with hills, **Where it works** on the NAS. One run.

| What | Measured |
| --- | --- |
| Before the button | heights "about 7 more minutes": 132 squares planned |
| Making heights from the terrain | 6 min 40 s; 85 `.hgt` files, 2.20 GB on the NAS |
| Reading boundaries | passed in about 85 s; `admins.sqlite` 10,067,968 bytes, in `/tiles/work` on the `valhalla-tiles` volume (the change after 22 Dec works) |
| Building tiles | **failed** after 15 min 1 s, 1,408 s into the task, just after the log line "Sorting osm way node references by node id..." |
| The task's message | one line: "Valhalla stopped at "tiles": filesystem error: cannot rename: Input/output error [.../outpost-streets-work/build/tiles/way_nodes.bin.tmp] [.../build/tiles/way_nodes.bin]" |
| Serving meanwhile | no failed route in 110 samples; `/api/health` 0.19 s at the slowest |
| Memory | the streets service 2,594 MiB at most, Outpost 383 MiB |
| Written | 1.0 GB to the card; the NAS 9.8 GB used at most |
| After | the tiles in use unchanged; the work folder's `build` and `elevation` removed |

**Why it failed.** Tried by hand on the share, in a throwaway folder: renaming a closed
file, a file with a writer open, a memory-mapped file, and renaming over an existing closed
file all succeed; renaming over a file that is **still open** fails (`EACCES` from Python;
`EIO` from Valhalla's `std::filesystem`). Valhalla 3.9.3's sort writes `way_nodes.bin.tmp`
and renames it over `way_nodes.bin` while it still holds that open. That is inside
Valhalla and nothing Outpost puts elsewhere changes it. So **a build no longer works on a
network share**: the screen does not offer one under **Where it works** (and says in one
line why, where the household has one), the server refuses one by name
(`networkWorkWords` in `streets/tiles.ts`), a build asked for on one before this works on
the streets' own disk and its history says so once, and the streets service refuses a work
folder on `cifs`, `smb3`, `smbfs`, `nfs` or `nfs4` (from `/proc/self/mountinfo`) before it
builds anything. Source files are only read, and may stay on a NAS. The heights go where
the build works: making them alone on the NAS would mean a third place for the service to
read them from, its own room check and clean-up, for 2.2 GB written once. A USB disk, or
the card, is the way to a build with hills on a Pi.

So still **not measured**: how much longer Valhalla's build takes with heights, what it
writes, how much memory it takes, the tiles' size with heights, and routes chosen with the
hills. `HEIGHTS_SECONDS_PER_CELL` was 12 s a square planned, about four times what the Pi
took (3.1 s), hence the screen's 27 minutes against about 7; it is 3.1 s now.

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

**To measure on the Pi** (Great Britain, terrain for it installed, working on the card or
a USB disk; the source file may stay on the NAS, it is only read):

1. Before: `free -m`; `cat /sys/block/mmcblk0/stat` (seventh field, sectors written); the
   free space where it works; `docker compose --profile routes up -d --build valhalla` so
   the sidecar is this branch's. For a USB disk, mount it read-write in the `valhalla`
   service in `compose.override.yaml` and add it under Storage as a USB drive. A network
   share is not offered and is refused (above).
2. **Offline maps → Keep a map → Great Britain → Walking and cycling**, **Where it works**
   on this device's own disk or the USB disk. Write down the last line under "What building
   it takes" (the squares' minutes and room it guesses), and that the NAS is not in the
   list and the line under it says why.
3. While "Making heights from the terrain: n of N squares" runs: the time from the first
   square to the last (Downloads and tasks shows the step); `top` for the
   `streets-heights` process (its `NI` should be 19, and its memory); `du -sh` of the
   `elevation` folder where it works at the end and the count of `.hgt` files; whether
   Outpost's `/api/health` still answers in milliseconds.
4. While Valhalla builds: the time of each stage as before (boundaries, tiles, packing),
   lowest `MemAvailable`, `docker stats outpost-valhalla-1`, and from
   `docker compose logs valhalla` the line "building with heights from …".
5. After: the tiles tar's size (was 2.73 GB); that `outpost-streets-work` holds neither
   `build` nor `elevation`; sectors written; Offline maps says "Hills are in this build";
   then three routes each way (Leatherhead → Box Hill on foot, Leatherhead → Dorking by
   bicycle, a walk across the Lake District or Snowdonia) with their times in the table
   under Serving, and the same routes' distance and climb against the build without
   heights, if their figures were kept.
6. Put the figures in the tables above, check `HEIGHTS_SECONDS_PER_CELL` against what was
   measured, add Great Britain with heights to `MEASURED` in `tiles.ts`, and take "not
   measured" out of the estimate's sentence. While the boundaries stage runs, note the size
   of `/tiles/work/admins.sqlite` in the streets service
   (`docker compose --profile routes exec valhalla ls -l /tiles/work`).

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
On the owner's Raspberry Pi 5 the sidecar has run in Compose (profile `routes`) since
23 November 2026: it built the United Kingdom's streets on the Pi itself (2.9 GB) and was
rebuilt with the deploys of 7 December. Checked end to end through Outpost's API there on
18 December: status ready (Valhalla 3.9.3, data of 22 November), a walk from Trafalgar
Square to Westminster in 0.58 s, cycling 0.23 s, door to door 0.36 s, a 30-minute walking
reach 0.26 s (outpost-gkar.5).
