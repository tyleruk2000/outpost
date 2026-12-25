# Map data: what is kept for the map

What Outpost keeps for the map, place by place: adding a place under **Offline maps**, the nearby places and source file that come with it, updating and removing, an area of your own, and keeping an area on a phone. The Maps screen itself is in [Offline maps](maps.md).

## Offline maps: everything kept for the map

**Maps → Offline maps** (also **All offline maps** in the Offline tab, and **Manage** under
Storage) is the one place map data is added, updated, moved and removed. The line under the
title says how much there is and where.

Each place is one row: a country, a part of one, an area drawn on the map, or **World
basics** (the world overview, the world's towns, borders and airports). A row says where
each thing a place can have stands:

| | What it is for |
| --- | --- |
| **Map** | The map to look at, its hills and heights, and its towns found by name |
| **Routes** | Planning a drive |
| **Nearby places** | Hospitals, shelters, food and supplies, on the map and in the lists of what is nearest |
| **Walk/cycle** | Walking, cycling and door-to-door routes, where the optional Walking and cycling add-on is installed |

On a phone the row is the place's name, its size and **…**, then one line ("Map, Routes 43%,
Nearby places: Add"); on a wider screen the same rows line up as a table. **Add** in a row
starts Keep a map for that place with that ticked; an area drawn on the map offers a map and
its nearby places (no routes), and World basics the world's. A row opens to what is behind each word:
the day the data is from, where it is kept, the source file, and progress with Pause and
Cancel. One download is shown once, with one Pause and one Cancel, where it is for two things
(routes and nearby places read from one source file); the other line says it is in the same
download. **Cancel** asks first where it would stop both, or a download part done, and says
that the part downloaded is kept under Downloads and tasks, where **Retry** carries on from it.

A country whose maps are all of areas inside it (a view kept with **Add this view**, a
ready-made area such as the Lake District) says **Map: In part**, not as if the whole
country's map were held; its detail and its hills and heights name the area they are for
("Detail held for Llyn valley"), and so do **Change detail…** and **Remove…**. A map held
stays **Ready** while hills and heights or place names for it download or fail: those are
said on their own lines.

Every row, whatever it holds, says where it stands in the same words: **Not added**,
**Waiting**, **Downloading 1.0 of 2.3 GB, 19 min left**, **Building**, **Ready, from 17 Nov
2026**, **Over a year old**, **Failed:** and what to do, **Storage not connected**, **Moving**.
Its **…** menu has the same actions in the same order: **Update**, **Move…**, **Remove…**,
**Details**.

Above the rows, a line follows anything downloading, by its own name ("United Kingdom routes:
1.0 of 2.3 GB, 19 min", "Llyn valley hills and heights: 0.4 of 1.7 MB"), and leads to it. A
map's figure moves as its bytes arrive, not only as each request of several megabytes ends;
a source that has sent nothing for a while is said to be waited for. Another line says how many places are over a year old, with **Check for
updates**. Below them: whether walking and cycling is set up, what is kept on this phone, and
**Sources and licences**.

### Keep a map

One button, **Keep a map of…**, wherever a map, routes or nearby places are offered.

On Maps on a phone the first step is a task, **Keep a map of…** (in Offline maps in the
Layers sheet, and **Keep a map of…** on the card shown while no map is held): the field is in the
bar at the top, with the places found in rows under it (a town gives two: the part of its
country and the whole country); the sheet at the foot offers where the map is now, home,
**Draw an area on the map**, the whole world and **Import a file**, and once a place is chosen
holds the steps below from step 2. **Another place** goes back to the field in the bar.

1. **Where?** Type a country, a region or a town in **Country, region or town**; a town says
   which country it is in and, where Outpost knows it, the part of it: "Chamonix-Mont-Blanc is
   in France: Rhône-Alpes (smaller) or all of France". This is answered on the device: nothing
   is looked up elsewhere. Or tap a country on the small map of the world, or choose a
   suggestion: where the map is now, home, the whole world, **Draw an area on the map**, or
   **Import a file**. Nothing is chosen for you. **The whole world** is offered while its map
   or any of its sets (country boundaries, regions, populated places, airports, nuclear power
   stations) is not held; once some are, its note names those that are not ("Some of it is
   held. Not held yet: nuclear power stations and research reactors"), and choosing it ticks
   them. A region Geofabrik names in its own language
   is found by its English name too: "Bavaria" finds Bayern, "Catalonia" Cataluña. Other parts
   of countries (a US state, England, Rhône-Alpes) are found once Geofabrik's list of its files
   has been read: until then a search says so under the box, with **Read the list of parts**
   (about 500 kB from download.geofabrik.de, on that press only, then kept). A map of
   a part is of the part alone where Outpost knows its outline (a ready-made area of its
   name, such as England, or the regions layer of Nearby places); otherwise it covers the
   whole country. Offline maps lists a map under the country most of its land is in, a map
   you imported or drew too; one across several countries is under **Other areas**.
2. **What for France?** **Map** and **Routes** are ticked, **Nearby places** is not. What
   the place holds already arrives unticked and says **Held**, with what it is: "Held
   already at Everything, 3.0 GB, on Internal storage", "Held already, roads from 21 Nov
   2026". A map, routes or walking and cycling held cannot be ticked again here, as a second
   copy would add nothing: the line says to change a map's detail or add its hills from the
   place's row (**Change detail…**) and to bring it up to date with **Update** in its menu.
   With a map and routes both held nothing is ticked. The server refuses a map of the same
   area at the same or less detail than one held, in words, whatever asks it, and leaves out
   hills and heights it holds for the area.
   Ticked, **Nearby places** opens to **Which kinds** (see below). The source file is one
   line under the ticks (see below). **More choices** has the detail of the map, hills and
   heights, and where the map and nearby places from their own sources are kept; it is shown
   only with a map ticked or such places sized. Routes and nearby places read from the source
   file have nowhere to choose: a line says they are kept in Outpost's own data (its database
   on the server's own disk), and that **Move…** in a row's menu moves files (maps, hills and
   heights, a kept source file), not these. A country Geofabrik also publishes in parts says so
   ("Germany comes in 16 parts, 4.3 GB together. All are ticked."): untick the parts you do
   not need, and only those are read. A press anywhere on a row ticks it.
3. **Check size** asks the map sources how large it is; the first time, it reads Geofabrik's
   list of regions too (download.geofabrik.de). Nothing is downloaded yet. The answer, or why
   it could not be had, is brought into view under the ticks. Where the storage location it
   would go to has no room, it says so there, under **Not enough room**, with what would be
   needed and what is free, and **Download** waits: a source file deleted once read is
   downloaded where nearby places are set to go (Storage), else to the default location. A
   map source that answers with an error is said to have ("The map source (host) answered with
   an error (HTTP 500). Try again later."). Geofabrik sends its largest
   country files (Germany's) from another server, which Outpost does not download from: for
   such a country the parts are fetched instead, each its own file, and the dialog says so.
4. **Download · 4.1 GB**. Progress shows at the top of Offline maps and under **Downloads and
   tasks**; you can leave the screen. Should the server still refuse (the room went while you
   chose), the dialog says why under **Not enough room** or **Could not start the download**.

A route that needs countries you have no roads for opens the same steps with those countries
and **Routes** ticked. A layer with nothing held, in the Layers tab, opens them with its kind
ticked ("Add hospitals for United Kingdom"). For Great Britain, a map's place names come from Ordnance Survey's OS
Open Names, with nothing more to choose (see below).

For a country, **Map** has a tick of its own under it: **Street names from OpenStreetMap**.
It reads every named street from the source file into place search, so a street that OS Open
Names or GeoNames lacks can be found ([map-places.md](map-places.md#street-names-from-openstreetmap)).
It starts ticked when **Routes** is ticked, since the file is read for routes anyway, and
unticked otherwise. After **Check size** it shows what the streets will take in the database,
worked out from the source file's size ("up to 280 MB"). The file is downloaded for street
names alone only if you tick them. Where a country already has them, the tick says **Held**.

### Which kinds of nearby places

Nearby places are the layers drawn on the map and listed by what is nearest. Under **Which
kinds**, each is ticked on its own, grouped by where it comes from:

- **A country**: hospitals; police, fire and ambulance; shelters and assembly points; food
  and supplies (shops, markets, fuel, drinking water, food banks, pharmacies); military
  sites; nuclear facilities; waymarked routes; rights of way. All are read from the source
  file, with nothing more downloaded. Also population density (WorldPop, one grid per
  country, listed under that country once held), and in Switzerland
  the official emergency meeting points.
- **World basics** (the whole world): country boundaries, regions and populated places
  (Natural Earth), airports and airfields (OurAirports), nuclear power stations and research
  reactors (Wikidata).
- **An area you draw**: the same kinds asked of an Overpass server for the area, registered
  food shops in the UK, flood zones in England (up to about 20 km across), and airports.

What is held already says **Held**: for a country, only where a set of the whole country holds
it; for a part (Ohio), where the country's set or the part's own does. Another part's set or
a drawn area's never makes it held. Choosing the whole country where only parts hold a kind
says "Held for Ohio" and leaves it ticked. Adding a kind never takes away those held: the kinds held
are read again with it. After **Check size**, each kind from its own source shows its size,
and each kind read from the source file the most its places can take in Outpost's database,
worked out from the source file's size ("up to 120 MB"): nothing more is downloaded for those.
Wikidata and the Overpass servers ask to be told what is asking: tick **Send Outpost's name
to …** (the name is shown word for word); nothing is asked of them until you do.

To see or change what a place holds, open its row (press its name). Under **Nearby places**
each set held keeps its line (what it holds, how many places, its size, where, the day), and
under it every kind the place can have is listed, held or not, grouped by where it comes
from as Keep a map groups them ("Hospitals · Held · 1,204 places · 3.1 MB · from 21 Nov
2026 · Internal storage"; "Military sites · Not held"). A kind read for that its source has
none of says so. A kind held from elsewhere that no line of the place names is listed after
them, so nothing held goes unsaid.

The server says what each set covers, and a kind is **Held** only for a set of the whole
place. The rest are listed under the kind's line, each with its own count, size, day, where
it is kept and **Remove…**:

- **The whole country, from its source file**: "Food and supplies · Held", one kind of the
  country's one set. A set an older Outpost asked of an Overpass server for a whole country,
  or one made before Outpost recorded what it was asked for, is taken as the country's.
- **A part of a country** (a US state, England), its own source file and set, filed under
  the country: the line reads "Held for Ohio and Kentucky" (more than three: "Held for 12
  parts") and keeps **Add**, for the rest or the whole country; each part is listed under it.
- **A drawn area asked of an Overpass server**, filed under the country its area is in (or
  World basics, for an area across countries): never the country's. The country's line stays
  "Not held" with **Add**; the area's set is listed under it as "A drawn area: …".
- **Registered food shops (UK)**, from the Food Standards Agency for a drawn area (two sets,
  supermarkets and other shops), are more food and supplies, not a kind of their own. They
  are said under the United Kingdom's **Food and supplies** line, quietly, with **Draw an
  area**: "Also for an area you draw: every shop registered with its council as selling
  food, from the Food Standards Agency (Open Government Licence)." Once held, each area's sets
  are listed under Food and supplies with the kind's other areas, each with its own
  **Remove…**. The line itself stays "Held" (the country's own set) or "Not held"; where it is
  not held, it says first what **Add** gets ("Add gets all of United Kingdom's, read from its
  source file."), so the drawn area reads as a further choice. (Until 7 December 2026 they
  had a line of their own, "Registered food shops (UK) · Not held", which read as if food
  and supplies held for the whole country were missing.)
- **Flood zones (England)**, from the Environment Agency, are a kind of their own with a layer
  of their own: "Flood zones (England) · Not held", added only for an area you draw, so the
  line says so, with **Draw an area**, rather than an **Add**.
- **A file you imported**: listed under the kind it holds as "A file you imported: …".

The count ("4 kinds held of 9."; the United Kingdom's is of 10, with flood zones) counts kinds
a person would know, held for the whole place only (the Agency's shops are not counted as a
kind), and says after it how many more are held
for less ("No kinds held for all of United States of America; 2 kinds held for less,
below."). Where nothing is held for the whole place, the folded row's Nearby places says **In
part** rather than a tick, and the opened row "Held in part only".

A folded row says which kinds it holds before it is opened. On a phone it shows a count,
for example "6 kinds of nearby places", which wraps rather than being cut short. On a
wider screen it names the kinds with most places first: "Food and supplies; hospitals;
4 more". The opened row lists them all. A place holding nearby places only for less than
the whole of it says "In part: …".

Sets requested for a drawn box are also listed on that area's row, beside its map, as well
as under the country. The recorded box must match; a set for an overlapping area or the
whole country is not counted as that area's own. Both rows refer to the same kept set,
so removing it from either removes that set, not a separate copy.

**From the map's Layers.** Every layer the Layers panel lists as held has **Manage** beside
its switch ("Manage food and supplies on Offline maps" to a screen reader), as has population
density. It opens Offline maps at `/maps/data?kind=food`: the place that holds the kind is
opened (the one with most of its places, where several do; `&place=country:GB` chooses one),
its line is brought into view, given the keyboard and lit for a few seconds, and a line above
the places says so in words ("Food and supplies: held under United Kingdom, opened below.")
and names each other place that holds it, a press away. A kind nothing holds says so. A world
set opens World basics. The panel's last link, **All places on Offline maps**, opens the page
as it is.

- **Add** beside a kind not held opens Keep a map for that place with Nearby places and that
  kind ticked. A country's kind is read from the kept source file with no download, or the
  file is downloaded again.
- **Remove…** beside a kind held asks first, saying what goes (its places leave the map and
  the lists of what is nearest), what is freed (about what its places take in Outpost's own
  data) and how it comes back (Add, read again from the kept source file with no download,
  or downloaded again). A country's kinds are one set read from one file: the kind is taken
  out of that set alone, the others stay, and **Update** no longer reads it; the set's last
  kind removes the set. A world set holds one kind and is removed whole. A file you imported
  is never deleted. While a place's nearby places are being read or downloaded, adding and
  removing wait.
- **Remove…** beside a part, a drawn area or a file takes the kind from that set alone and
  names it ("Remove food and supplies for Ohio from United States of America?"). It says how
  it comes back: read again from the part's kept source file with no download, or the part's
  file downloaded again; asked again of an Overpass server, which needs the internet and your
  agreement to send Outpost's name; downloaded again from the Food Standards Agency; or the
  file imported again.

Each kind's count and size are counted by the server kind by kind; its day and where it is
kept are its set's, as every kind of a set is read at once.

Nearby places are updated with the rest of the place: **Update** in its **⋯** menu, which
reads the kinds held again. A set from its own source is checked with **Check**, then
**Update**. **Remove…** in the menu removes everything of a kind of map data at once.

### A place's map: its detail, and hills and heights

The opened row's **Map** part says the detail held in the words Keep a map uses ("Detail
held: Everything. Also to be had: Roads and towns, Villages and tracks and Footpaths and
buildings.") and whether hills and heights are held.

- **Change detail…** offers the other details. **Check size** asks the map source how large
  that is; then it says what is downloaded, from where and to which storage location, and
  what goes afterwards ("The map held now (Everything, 3.00 GB) stays in use until the new
  one is in and read; then it is removed, freeing about 2.60 GB"). **Download** fetches it
  beside the one held. If that download fails or is cancelled, the map held stays as it was
  and is still used; more detail needs room for both meanwhile.
- **Add** beside hills and heights fetches them for the map's area after **Check size**;
  **Remove…** removes them on their own, the map staying.
- Where a place holds two maps, or two copies of its hills and heights, each has its own
  **Remove…**.

### The source file

Routes and nearby places are read from a country's whole OpenStreetMap record, a separate
file from Geofabrik (4.9 GB for France). It is always one line under the ticks:

- The first time, both choices are shown, each with its reason, and nothing is chosen for
  you:
  - **Keep it**: needed to add walking and cycling later, or to update without downloading
    again. The location with the most room is suggested. On a drive that is switched off,
    routes keep working and updating waits.
  - **Delete it after reading**: saves its space (2.3 GB for the United Kingdom). Routes and
    nearby places keep working; walking and cycling or an update downloads it again.
- After that, the choice you made is said in one line with **Change**: "Source file (2.3
  GB): kept on NAS. Needed to add walking and cycling or update without downloading again ·
  Change".
- With **Walking and cycling** ticked the file is kept, because it is built from it:
  "Source file (4.9 GB): kept on NAS. Walking and cycling is built from it, so it is kept."

The total under the ticks says what happens to the file either way. With the file kept,
adding routes or nearby places reads it again with no download (**Build from the kept
file**).

Versions before source files downloaded a region's roads on their own. On the first start
after updating, any such download still unfinished (waiting, paused, failed or cancelled)
is cleared, with its partial file; add that region's routes again here. One whose drive is
not connected is stopped and stays on **Downloads and tasks**, saying so, until the drive is
back; then it is cleared. One that finished
stays in the download history, and its routes keep working. A file you asked to keep is
never removed.

### Updating

Something over twelve months old says **Over a year old**; sets made once and never revised
(Natural Earth's borders, census grids) never do. Hills and heights have no date: Mapterhorn
gives none, so their row says "Mapterhorn gives no date for its heights" rather than the day
they were downloaded, they are never said to be over a year old, and **Check** says Outpost
cannot tell whether its newest copy is newer than yours (**Update** downloads it again either
way). Ordnance Survey's place names for Great Britain are dated by their edition ("from 1 Oct
2026" for October 2026's), and are checked and updated in the same list as everything else.
**Check for updates** lists each place
("France · Map from 1 Jun 2025"), and **Update** in a row's menu does the same for one place.
Nothing is checked or downloaded until you press:

- **Check** asks the source, named first, how large and how new its newest copy is. **Update**
  downloads it to the same storage location. What you have stays, and is used, until the new
  one is in place and checked; a download that stops leaves it as it was. The new one needs
  room beside the old one while it downloads.
- Routes and nearby places are read again from the kept source file with no download, or
  from a newer one (**Download a newer file**). Street names held for the country are read
  again with them whenever the file is newer than the one they came from. They are never
  downloaded on their own; **Update** on their line reads the source file again.
- **Update all** does every place listed. A map imported from a file of your own cannot be
  fetched again: import a newer file.
- A kept source file that no longer matches its checksum (Storage's check says so) offers
  **Repair the damaged part** in its place's details: only the damaged stretch is fetched
  again from download.geofabrik.de, not the whole file, and the file is then checked against
  Geofabrik's checksum. If that fails, or the damage is too large, the file is left as it was
  and you are told to download it again.

### Removing

**Remove…** in a row's menu lists what the place has, each with its size, ticked; the source
file is listed unticked. It says what stops working ("Saved routes keep their directions.")
and what is freed: **Remove · frees 3.1 GB**. What is on a storage location that is not
connected is left there until it is back.

Street names from OpenStreetMap are listed under **Map** in the country's details. Their line
gives the count, the size in Outpost's own data, the date of the source file and **Remove…**,
which removes them alone. Removing the map removes them too, and the confirmation says so: "Its
street names from OpenStreetMap go too." Removing the source file leaves them, because they are
kept in the database. A country that has a map but no street names offers **Add street names**
on the same line.

### An area of the map

**Offline** on the Maps screen shows what covers the view, with **Keep a map of this view** and **Draw
an area** (drag a box on the map; Escape stops). Both open Keep a map with that area, where
you name it. Where a map on this device (on a connected storage location) already covers the
area at that detail, **Map** starts unticked and says so ("A map you hold already covers this
view"), so satellite pictures of the view are one tick. A box cannot cross the 180° meridian (make two), and a map of over about 20
million tiles is refused: choose less detail under **More choices**. Under a container's memory
limit the ceiling is what the memory left can work out, about 80 bytes a tile: on a Raspberry Pi
given 1 GiB, about 4 million tiles (Great Britain to zoom 15 is about 2 million). A larger area is
refused with the figures, before anything is fetched: choose a smaller area or less detail. The detail levels:

| Detail | Roughly what you see |
| --- | --- |
| Roads and towns | Towns, most roads |
| Villages and tracks | Villages, tracks, larger streams |
| Footpaths and buildings, Everything | Streets and paths, for walking |

Hills and heights are less detailed than the most detailed map: the source stops before
footpath detail. Downloads can be paused and survive a
restart.

## Keeping a map area on a phone

**Offline maps → Map areas on this phone** keeps the part of the map in view in a phone's
browser, with routes and places, for when it cannot reach the server. See
[offline.md](offline.md#a-phone-out-of-reach-of-the-server).

## What is not included

- **Live navigation** of any kind. Planned road directions (main roads, junctions and
  signs) are in [road-routes.md](road-routes.md); walking and cycling routes need the
  optional add-on, above.
- **Surveyed contours**, crags, scree and spot heights.
- **Recording in the background**: only while the screen is on and Outpost is in front.
- **Measured radio coverage**: the estimated radio range is a signal-strength estimate from
  the terrain, the installed map and the radio's usual figures, not a measurement and not
  yet checked against real contacts
  ([map-sun-and-radio.md](map-sun-and-radio.md#estimated-radio-range-from-a-point)); line of
  sight between two points is geometry alone.
- **A place's time zone, moonrise and moonset.**
- **Live navigation** of any kind: no turn-by-turn spoken or followed as you go. Directions
  are planned before setting off: by road, and on foot or by bicycle where the Walking and
  cycling add-on is installed ([road-routes.md](road-routes.md#door-to-door-walking-and-cycling)).
- **Surveyed contours**, crags, scree and spot heights: contours are traced from the terrain
  download, and are only as fine as it.
- **Recording in the background**: only while the screen is on and Outpost is in front.
- **Measured radio coverage**: the estimated range is a prediction of signal strength over the
  ground (ITU-R P.1812, [map-sun-and-radio.md](map-sun-and-radio.md#estimated-radio-range-from-a-point)),
  not a survey; line of sight is geometry.
- **A place's time zone**: times are on this device's clock. Moonrise and moonset are on the
  [Night sky](night-sky.md) page, not on the map.

## If map labels are missing

A build made without its fonts draws no names: see
[troubleshooting.md](troubleshooting.md#the-map-has-no-labels).

The API is in [api.md](api.md#maps); how the map works inside is in
[development/maps.md](development/maps.md).
