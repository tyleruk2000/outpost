# Street routes: the streets service and its API

Door-to-door drives, walking and cycling routes and reachable areas, from an optional
streets service (Valhalla) beside Outpost's own main-roads router. Outpost's router stays
the "Drive" route and the spine of a door-to-door one ([road-routes.md](road-routes.md));
why both, and what everything costs on a Raspberry Pi, is in
[street-routes-measurements.md](street-routes-measurements.md). The code is
`apps/server/src/modules/streets/`; the shapes are `packages/shared/src/streets.ts`.

## How it fits together

```
compose.yaml profile "routes":  valhalla container ── internal network "streets" ── outpost
                                       │                                               │
                     valhalla-tiles volume (/tiles there, OUTPOST_VALHALLA_DIR here)  │
                       status.json   ◀── written by the service, read by Outpost      │
                       request.json  ◀── written by Outpost, taken by the service     │
                       cancel        ◀── written by Outpost to stop a build           │
                       current/      tiles.tar, tileset.json: the streets served      │
                                                                                       │
POST /api/streets/route ─▶ door-to-door.ts: roads.plan() is the spine; client.ts asks /route for each end
                         ─▶ narrative.ts: manoeuvres → short lines
POST /api/streets/reach ─▶ reach.ts: /isochrone; or main-roads-reach.ts over Outpost's own network
POST /api/streets/tiles ─▶ tiles.ts: task streets.build writes request.json, follows status.json
```

- **Not installed** (most installations): there is no `status.json` in
  `OUTPOST_VALHALLA_DIR`. Outpost then asks nothing of the network at all, reports
  `state: "not-installed"`, offers none of the modes and adds no Map data row. Only a
  drive's reachable area works, over Outpost's own main roads.
- **connection.ts** reads `status.json` (checked, 256 KB at most) and asks the service
  `/status` only once streets are built, at most every 5 s. `OUTPOST_VALHALLA_URL`
  (default `http://valhalla:8002`, the Compose service) must be this computer or its own
  network (a loopback or private address, or a name without dots); anything else is
  refused with a sentence, so routes and places never leave for the internet.
- **client.ts**: `POST /route` (costing `auto`, `bicycle` or `pedestrian`, `language:
  en-GB`, kilometres) and `POST /isochrone`, both with `costing_options.<costing>.use_ferry:
  0`: Valhalla's pedestrian costing defaults to 1 (a ferry at half its time), which sent a
  Battersea to Chelsea walk by river bus; at 0 a ferry costs ten times its time plus six
  hours to board (`valhalla/sif/dynamiccost.h`), so it is taken only for want of another
  way. A manoeuvre of type 28 (or `ferry: true`) becomes a `ferries` entry on the
  directions (its ends, name, length and line), a "Take the ferry … Check it is running"
  line and a warning; the web app draws it dashed. Each with a time limit (20 s and 30 s), the
  person's request's signal (a closed browser stops the question), a size limit on the
  reply (4 MB and 8 MB) and a zod check of its shape. Valhalla's refusals keep its error
  code: 170 to 172 (no streets near a point) become "Streets are not installed for
  France" or "away from every street"; 442/443 "no way joins these points"; 154/155 "too
  far for this way of travelling".

## The sidecar contract

`docker/valhalla/outpost-valhalla.sh` documents it at its top. In short:

| File | Who writes it | What |
| --- | --- | --- |
| `request.json` | Outpost | `{ id, name, extracts: [absolute paths], regions: [StreetsRegion], work? }` to build; `{ id, name, import: path }` to bring in a `.tar`; `{ id, remove: true }` to delete the streets in use. Taken once (renamed `last-request.json`). `id` is the task's id for its first request and `<task id>~2`, `~3` for each after (Try again, or asked again after the service lost it), skipping any id `status.json` already shows (a failure left by an Outpost from before tries were named). The service refuses a request with a control character in an id, a path or `work` (Outpost refuses such paths first, at the route), answering `failed` with stage `request` under the request's id when it could read that (Outpost says "could not read the request", never a lost build); makes one in `name` a space, counts `remove` only as JSON `true`, and passes the fields to the shell NUL-separated, so a line break in a name cannot become a path or "remove". |
| `cancel` | Outpost | The id of the request to stop. One naming another id is left over and stops nothing. Looked for before each step, every 5 s during one, and before the swap. |
| `status.json` | the service | `{ state: idle \| building \| ready \| failed, id, name, stage, message, startedAt, finishedAt, current, heartbeatS }`. `id` is the request's. `heartbeatS` (30): the service touches the file that often for as long as it runs, from a process of its own. |
| `current/tileset.json` | the service | `{ name, extracts, builtAt, tarBytes, valhalla, regions, hills }`. `hills` is `{ terrain: [names], squares }` where the streets were built with heights, else null. |
| `elevation/` (or `<work>/elevation/`) | Outpost | Heights for one build, made from installed terrain: `.hgt` files and `heights.json`. Named in the request as `elevation: "home"` (this folder) or `"work"` (the work folder's), never as a path; the request's `hills: { terrain }` is copied into the tileset. The service builds with them and removes the folder when the build ends, and after a restart cut one short (`heights-in-use` names the folder it had taken). |

The country files' paths are Outpost's own (`storage.resolve`): the service must mount
every storage location at the same path, as `compose.yaml` does for `/storage/...`.
`work` puts the build's working files on another storage location (a USB SSD rather than
an SD card): Outpost passes `<location>/outpost-streets-work`, the service refuses any
folder not so named, builds in it, copies the finished streets onto its own volume, and
deletes it. That location must be mounted read-write in the `valhalla` service. It is
never a network share: Outpost does not offer or accept a location of kind `network`
(`networkWorkWords`; a build queued with one before works on the streets' own volume and
says so once), and the service refuses a folder on `cifs`, `smb3`, `smbfs`, `nfs` or `nfs4`
(`network_fs`, from `/proc/self/mountinfo`), because Valhalla 3.9.3's tiles stage renames a
file over one it still holds open, which such a share refuses (Pi 5, 24 Dec 2026).

The service runs as root and Outpost as another user (the image's `node`, uid 1000). On
starting, the service gives the shared folder to `OUTPOST_UID`:`OUTPOST_GID` (1000:1000
unless `compose.yaml` passes others from `.env`), so that Outpost can write `request.json`
and `cancel` there. `test/streets-valhalla.test.ts` (`OUTPOST_TEST_VALHALLA=1`, Docker)
runs it the same way: the service as root in a folder Docker makes, Outpost as the user
running the test, or as uid 1000 when that is root.

A build asked for while another runs is a `streets.build` task queued behind it (the
queue runs one at a time). Its record names the places asked for; which files, and which
places of the streets in use are kept beside them, is worked out when it starts. Before
writing `request.json` it waits, up to three hours, while the service says it is building
something else (a cancelled build slow to stop, one Outpost did not start, an earlier try
of the same task), then fails with words and can be tried again. A request for places
already being built or waiting is refused (409) rather than queued again, and so is **Try
again** (`POST /api/jobs/:id/resume`, through the handler's `beforeResume`) on a failed
build of such places.

## The build task

`streets.build` (queue `streets`, one at a time, not paused or retried by itself). The
waits below are `streetsTimings` in `tiles.ts`; the tests shorten them.

1. Writes `request.json` (whole, then renamed into place), after recording the request's id
   with the task (`payload.sent`), and waits up to a minute for the service to take it.
   **Not running.** A service whose `status.json` (with `heartbeatS`) has not been touched
   for 3 minutes, counted from Outpost's own start at the earliest so that after a power
   cut the service has as long to come back, is not running: the build fails at once, with
   no request left, saying "The walking and cycling service is not running, so nothing was
   built…" and how to start it, then **Try again**. A request not taken within the minute
   ends the same way, and is taken back. (Only "busy with another build" waits, three hours.)
   A service older than this Outpost (no `heartbeatS`) saying `building` with its status
   untouched for 3 hours is taken as not running, with words to rebuild its image, so it
   neither blocks the next build nor counts as heavy work for ever.
2. Follows `status.json` every 3 s. Progress is stage `at` of `of`: `merge` (several files
   only), `admins`, `tiles`, `extract`, `swap`; or `import`, `swap`. The message adds the
   time left, from the expected time of the whole build and the measured shares of each
   stage (tiles are 95% of it). Once a stage has run past where the estimate had it end
   (a Pi building Great Britain for over an hour), it says "taking longer than usual"
   instead of counting down.
3. Ends when `status.json` says `ready` with its request's id; fails with the service's
   own sentence when it says `failed`. The streets in use stay until a build has finished.
   It never follows for ever: a service that stops touching its status during the build
   (its container stopped) ends it, "stopped during the build, and is not running now"; a
   status that cannot be read for 30 s ends it, saying so. A request taken and then not
   spoken of for 30 s (the service says idle or ready with no id: it restarted part of the
   way through and cleaned up) is asked for again under a new id, once the service is not
   building anything, at most three requests in one run; then it fails with words.
4. Whatever ends it, `payload.sent` is cleared (in the task and in `onSettled`), so **Try
   again** asks the service afresh under a new id rather than reading the old failure
   back; a dismissed build tried again is no longer dismissed. Offline maps shows the build
   that ended last, by when it ended.

While the service says it is building, the job runner counts that as heavy work running
(`JobQueue.addOutsideWork`): a heavy job (routes, a country file read) waits beside it when
memory is low, as beside a heavy job of Outpost's own. `streets.build` itself is not in
`HEAVY_JOB_TYPES`, so a build waiting its turn holds nothing back.

Each step of a build runs as `nice -n 19 ionice -c 3` (lowest processor priority, idle
disk class) so that Outpost stays quick while it builds; either is left out where it is
not installed or the container refuses it (`outpost-valhalla.sh priority` prints what is
used, and the service logs it at start). `ionice` only counts with an I/O scheduler that
honours classes (BFQ); with `mq-deadline` or `none` it changes nothing.

Cancelling removes a request not yet taken and writes `cancel` with the request's id (so a
cancel written just as the service takes the request still counts). The service looks
once more before the swap, so a cancel as a build ends keeps the streets in use; one that
comes after the swap has begun is too late: the service's last status is `ready` with stage
`cancel-too-late`, the task waits for that word while the service says `swap` (up to 10
minutes, never past a service that has stopped), and, cancelled, says so in its result
(`inUse: true`). Outpost stopping or restarting leaves the build running: the task is
queued again and follows it, by its request's id. A task from before requests were named
by try is followed by its own id. The service itself, on starting, removes the work
folder a restart cut short, here and the `outpost-streets-work/build` named in
`last-request.json`; a failed copy onto its own volume removes both, before it writes its
status, so a full disk has room for the status that says so ("The disk ran out of
space…"). During a build it starts `valhalla_service` again if it stops, so the streets in
use keep answering.

### Hills

Where installed terrain reaches the area of a build (`heights.ts`: the box in each source
file's header, else its country's, against the installed terrain's boxes), the task's
first step makes heights from it (`hgt.ts`, `heights-convert.ts`): `.hgt` files as Valhalla
reads them, one a square of one degree, in a process of its own at the lowest priority
(`streets-heights.worker.ts`), with the room checked first and said in words ("Not enough
free space on …: the heights for hills need up to …"). The task says "Making heights from
the terrain: 12 of 80 squares" and counts it as step 1; `status.build` is `building` with
stage `heights` meanwhile. A cancel stops the process and removes the folder; so does the
end of the task, however it ends, and the service itself once its build has ended. Heights
whole from an earlier request of the same build (`heights.json` names the squares and the
terrain) are not made again.

The streets in use then carry `tileset.hills`, and `tileset.hillsNote` and the row's `note`
on `GET /api/maps/data` say in a sentence whether hills are in the build and, where they
are not, whether to add hills and heights first or only to build again. With hills, walks,
rides and their reachable areas are asked for with `use_hills` (`USE_HILLS` in `client.ts`,
0.5 for both; never for a drive), and a route's warnings say how its way was chosen. A
ride's time from such streets is the service's own, kept as it came
(`VALHALLA_TIMES_HILLS`); a walk's is still put right over the terrain. Without terrain
nothing of this happens: the request to the service and every request to Valhalla are as
they were. The same with a service older than this Outpost (its `status.json` has no
`heights: true`): no heights are made, and the estimate and Offline maps say to rebuild and
restart it. See [the measurements](street-routes-measurements.md#hills-in-a-build) for what
is and is not measured.

### What a build costs

`POST /api/streets/tiles/estimate` and the build's own answer give the figures the screen
shows before the button (`StreetsEstimate`). They are read off straight lines between
three builds measured on a Pi 5 (8 GB, SD card, two threads): Kent 54 MB (59 s, 0.7 GB
written, 77 MB result), Greater London 131 MB (142 s, 2.3 GB, 185 MB) and Great Britain
2.21 GB (56 min, 53 GB, 2.73 GB). Memory is Great Britain's 2.3 GB for anything up to its
size; free space is the service's own check, three times the country files (four when
several are joined). Past Great Britain's size `measured` is false and the warnings say
the figures are guesses. On a computer with under 6 GB of memory, a large area gets a
warning to choose a smaller one. `hills` (`StreetsHillsEstimate`) and the last warning say
whether hills will be in the build: the squares to make at most, their room and a guess
at the minutes (not measured on a Pi yet), or that no hills and heights are installed for
the area.

## Door to door

`mode: "drive-door"`: Outpost's road route (`ctx.services.roads.plan`) is the spine, its
legs unchanged. The streets service routes the door to Outpost's first join point and its
last join point to the door, when either is more than 100 m off; the last road leg's
"then local roads to the end" becomes "then the streets to the door", and the streets
from the door end "Join Kingston Road (B2430), then the main roads below" rather than
"Arrive at the end" (the main road's number alone, "Join the A24", when the last turn is
not onto it). A via point of a walk or ride is named as the main-road planner names it: a
name for its role only ("via") or its position is none, and the street it is on is said. An end outside the
streets built keeps Outpost's route to its main road, with a warning. Doors under 15 km
apart (straight line), or no road network installed, are driven on streets all the way
(`spine: "streets"`).

## Turn-by-turn lines

`narrative.ts` writes each manoeuvre from its type, street names and sign rather than
using Valhalla's sentence: "Drive north-east on Bell Lane", "Turn left onto Guildford Road
(B2122)", "At the roundabout, take the 2nd exit onto Leatherhead Road (A24)", "Take exit
16 (Denham) onto M40 towards Birmingham, Oxford". A road's name comes before its number;
a European route alone ("E 05", Valhalla's name for the M6) is dropped where the road has
another name and written "E05" where it has none; a step that stays on the same road
folds into the line before; leaving a roundabout folds into entering it. Distances are to
the next line: metres and kilometres, or yards (under a quarter of a mile) and miles.

## Reachable areas

Any one to three times (`STREETS_REACH_MINUTES`): by car or bicycle 15, 30, 60, 90 or
120 minutes; on foot 30, 60, 120, 240, 360 or 480. The card asks for the time chosen and up
to two shorter ones (120 by car: 30, 60, 120; 480 on foot: 120, 240, 480). Anything else
is a `400` naming the times for that way.

- **Streets** (`source: "streets"`): Valhalla's isochrones as GeoJSON polygons, with
  `denoise` 0.5 (pieces under half the size of the largest go) and `generalize` 100 m for
  driving, 75 m for cycling, 50 m on foot (outlines simplified to within that), growing
  with the longest time over an hour (two hours on foot): 200 m for 2 hours' drive, 150 m
  for 2 hours' ride, 200 m for 8 hours' walk. Valhalla's own grid is a 300th of the
  furthest the time could go (70 mph by car, 20 by bicycle, 5 on foot), held between 0.001
  and 0.005 degrees, so a long time does not grow its grid without end; the work does grow
  with the streets inside it. Outpost waits 30 s for an hour or less, 90 s for longer.
  The sidecar's configuration sets `service_limits.isochrone.max_time_contour` to 480
  (Valhalla's default is 120) and `max_contours` to 4; a service started from an older
  image refuses over 2 hours with error 151, which Outpost says plainly.
- **Main roads only** (`source: "main-roads"`, drive only): for installations without the
  service, or asked for with `source: "main-roads"`. The point is joined to the nearest
  main road at 30 km/h; Dijkstra's method over the main roads (sea crossings left out)
  marks a grid of cells with the earliest time along each road, part-way along the last;
  each time's cells are grown by one of its own cells, enclosed gaps are filled, and the
  outline is traced and simplified to 60% of a cell. The grid is set by the shortest time
  asked: 375 m for 15 minutes, 750 m for 30, 1.5 km for 60, 3 km for 120
  (`settings.gridM`), and coarsened when that would put more than 1,200 cells across the
  grid (15 minutes with 2 hours: about 400 m), which bounds it at 1.44 million cells. Over
  Great Britain's network on a Mac, an hour's area takes about 50 ms and is 4 KB. On the
  test network, 15, 30 and 60 minutes took 27 ms; 2 hours alone 1 ms; 15 minutes, an hour
  and 2 hours together (the 1,200-cell grid, the most work there is) 117 ms.

A drive says "Free-flowing traffic, no stops" (`note`): neither source counts traffic or
waits. A ride or a walk says "a steady pace on the flat with no stops" (the tiles hold no
heights); over an hour by bicycle or 2 hours on foot it adds "no rests counted".

## API

| Method and path | Purpose |
| --- | --- |
| `GET /api/streets/status` | `StreetsStatusResponse`: `state` (`not-installed`, `no-streets`, `ready`, `not-answering`, `problem`), `installed`, `message`, the streets in use (`tileset`: name, regions, countries, size, data date, Valhalla's version), a build under way or the last failed one (`build`), the `modes` available now, kept `countryFiles` to build from, `reachMinutes`. |
| `POST /api/streets/route` | `{ points (2–12: {lat, lon, name?} or {placeId}), mode: drive-door \| walk \| cycle, units?: km \| miles, crossing? }` → `StreetsRouteResult`: `spine`, `road` (Outpost's `RoadRouteResult`), `start`, `end` or `streets` (each `{ lines, distanceM, durationS, geometry }`), `summary`, `geometry`, `warnings`, `credit`. `415` not installed; `400` "Streets are not installed for France", no way, too far; `503` the service not answering; `502` a bad or late reply. |
| `POST /api/streets/reach` | `{ point, mode: drive \| walk \| cycle, minutes: [one to three of the way's times], source?: auto \| main-roads }` → `StreetsReachResult`: `source`, `label` ("Streets" or "Main roads only"), `note`, `areas` (a FeatureCollection, smallest time first, `properties.minutes`), `settings`, `credit`. Walking and cycling without the add-on: `415`; installed with none built: `400`; built but the service not answering: `503` with its sentence (a drive's area then comes from the main roads). |
| `POST /api/streets/tiles/estimate` | `{ regions: [Geofabrik ids of kept country files] }` → `StreetsEstimate`, with `hills` (whether heights will be made from installed terrain, how many squares, their room and minutes) and the same as its last warning. |
| `POST /api/streets/tiles` | `{ regions, workLocationId? }` builds one set from those country files, joined, replacing the set in use; `{ import: { locationId, relPath, name? } }` brings in a `.tar` from `deploy/valhalla/build-tiles.sh`. → `{ jobId, estimate }`. `409` while one is under way. |
| `DELETE /api/streets/tiles` | Stops serving and deletes the streets in use. `409` while building. |

`GET /api/maps/data` gains a seventh row per country, `kind: "streets"` ("Streets for
routes"), only where the service is installed: the set in use under each country it
covers (state, size, data date), a build under way with its progress, or the last failed
build (under `other`). Live event: `streets.changed`.

## Tests

`apps/server/test/streets.test.ts` runs against a stand-in answering with replies recorded
from a real Valhalla serving Great Britain (`test/fixtures/streets/`), and plays the
service's side of the folder: not installed, words, door to door joined to the road-route
fixture, streets outside the area built, reach on streets and on main roads, the build
followed stage by stage, a failure, a cancel, removal and Map data's row; and what goes
wrong with a build: Try again after a failure (and after a dismissal), Try again refused
for places being built, a service not running (at once, and not taking the request), its
container stopping mid-build, an unreadable status, a power cut with the service losing
the build or finishing it, a service that keeps losing it, a cancel too late, an older
Outpost's task, the build counted by the memory gate, and control characters refused.
`streets-errors.test.ts` uses the same stand-in for what goes wrong: the service installed
with streets built but nothing listening (every way of travelling and each reachable area
says it is not answering, `503`, never "add it"), a health check answering 500, something
other than Valhalla at the address, an unreadable `status.json`, nothing built yet,
Valhalla's refusals 442/443, 154/155 and 171 in words, an unknown one kept as Valhalla said
it (`502`), an answer that is not JSON, and the service stopping between two questions.
`streets-hills.test.ts` re-times walks and rides over made-up terrain (Tobler's rule, the
bicycle table, gaps in the terrain, noise not counted as climbing).
`streets-hgt.test.ts` checks the heights made for Valhalla against grounds whose height is
known everywhere: the squares' names and which are needed, a file's size, order and bytes,
what the terrain does not know, squares left out, a stop, and the same read from a terrain
archive, in-process and in the process that makes them on a Pi.
`streets-build-hills.test.ts` plays the service's side for a build without terrain (as
before, to the field), with terrain added after it, and with terrain: the estimate's words,
no room, a cancel while the heights are made, the heights made for real in the work folder
and named in the request, then `use_hills` on routes and areas, a ride not slowed twice,
and the words on the route and on Offline maps.
`streets-sidecar.test.ts` runs the sidecar script's `priority` with stand-ins for `nice`
and `ionice` (there, missing, refused), and its handling of a request with stand-ins for
Valhalla's tools on a temporary folder: a build and swap, a line break in a name, control
characters refused, a request taken back, a cancel for this build and one left over, a
cancel as the build ends, a full disk on the copy back, clean-up after a restart,
`valhalla_service` started again mid-build, the heartbeat, and heights: built with them and
served without, none read unless named, the work folder's, missing ones and any folder but
its own refused, removed on a stop and after a restart. Not covered by a stand-in: a reply slower than the
20 s and 30 s limits (the limits are fixed, so a test would wait that long). `streets-valhalla.test.ts` starts the real sidecar image with Docker, builds from the
road-route fixture's country file on a work folder, routes, draws an area and removes the
streets. It is off unless asked for, and needs Docker and the image built first (the build
fetches Valhalla's image, about 700 MB, so it needs the internet once; the test itself
does not):

```bash
docker build -t outpost-valhalla:local docker/valhalla
OUTPOST_TEST_VALHALLA=1 pnpm --filter @outpost/server exec vitest run test/streets-valhalla.test.ts
```

`OUTPOST_TEST_VALHALLA_IMAGE` names another image (a release's). It takes a minute or two.
`streets-valhalla-hills.test.ts`, behind the same switch, builds a made-up village round a
made-up hill twice, without and with heights, and checks that walks and rides then go round
the hill, that nothing names an address to fetch heights from, whose time counts the hills,
and the walk beside Outpost's own over the terrain. **It has not been run yet** (19 Dec
2026): see [the measurements](street-routes-measurements.md#hills-in-a-build).
