# Saved places, place search and coordinates

Saving places on the map, finding a place with no internet, writing down where a place is in each kind of coordinate, and finding where you are from bearings. Part of the map guide, which starts at [Offline maps](maps.md).

## Markers

A saved place has a name, a note, one of seven colours, one of sixteen icons (Pin, Home,
Shelter or hut, Camp, Car park, Water, Food, First aid, Fuel, Summit, Viewpoint, Radio mast,
Meeting point, Danger, Star, Flag), a favourite flag, and optionally a link to a note page.
The app-wide search finds them. Favourites are named at every zoom, others from zoom 9.
Where places crowd together an icon gives way to its neighbour until you zoom in.

### Saving and changing a place on a phone

On a phone, saving a place is a task. **Save a place** (in Tools, or **Save a place here** on
a point pressed and held) puts a bar at the top and a sheet at the foot: move the map until
the cross is on the place and press **Use this point**, or tap the map where it is. Then the
sheet has its name, the day's sun times, a note, the colour and the icon, with the favourite
flag, the position, **Move with the cross** and the QR code behind **More**; **Save** is at the
end of the bar and ✕ at its start puts it away. **Edit** on a saved place's card opens the
same, with the place's name in the bar (press it to rename the place) and **Delete** in the
sheet. Its handle, or opening the sun times, raises the sheet to the whole screen. A saved
place moved says how far, with **Undo move**. ✕ or Escape puts it away, asking first when
something has changed (**Keep editing** or **Discard changes**); leaving Maps with a change
not saved asks too. **Cancel the move** after a move with the cross opens the place's form with
the move in it, not saved, where **Undo move** puts it back. **Move** on its card, or on a point pressed and held, moves it with the cross: the map
is brought round with the cross on the place, the place is wherever the cross is when the map
comes to rest (move the map, or press where the place goes and the map brings the cross there), and **Save new position** keeps it. On a wider screen the form is in the panel
and the place's pin is dragged.

### Every household's home

With several households, each one's home is labelled on the map with the household's name:
a fixed household's under its saved place, a portable household's (a caravan, a car, a group
on foot) as a ringed dot where it was last said to be, with how old that is ("as of 3 hours
ago"). The ring is larger for the household Outpost is set to now, and it is that household's
home that distances on the map are measured from (what was heard on the radio, the range of
a point). With one household whose home is a saved place, nothing is added.

### A place, a route or a range on a phone, by QR code

**QR code** on a saved place, a route or a radio range shows a code for a phone to scan:

- **Open in Outpost**: the same thing in Outpost, for a phone on the same network. For a
  range from a point, the map opens at the point with the range drawn, worked out there for
  the same two heights (which that phone then remembers).
- **Map apps (geo:)**: opens the point in the phone's own map apps, no network needed.
- **GPX file**, for a route: downloads it on the same network.

If Outpost answers this computer only, a phone cannot open the links: share it under
**Settings → Who can use this library**.

The QR code for a range holds only the point and the heights. For the shape itself in other
map apps, **GPX** and **KML** beside it download it, made on this device: the ground in
sight itself, as the map shades it (**Ground in sight**: each patch with holes where nearer
ground hides what is inside it), the furthest ground in sight on each bearing joined into
one closed line, the typical-range circle, and the point. In KML the ground in sight is
filled polygons in the range's green, outer edges anticlockwise and holes clockwise; GPX has
no polygons, so it is one track with a closed segment for each edge, which most apps draw as
lines only. With no terrain there is nothing shaded and the outline is the smooth-Earth
horizon. The files are made when a button is pressed, away from the page ("Preparing the
file…", with **Cancel**), as broken ground takes a while to trace. Patches in sight and
pockets hidden inside them smaller than a hectare are left out, and edges are simplified to
within 5 m; on very broken ground the smallest go until the ground in sight has at most
20,000 corners, about 1.1 MB of GPX and 0.6 MB of KML. The file's description says how
large the smallest kept is and what share of the ground in sight was left out. A GPX of more
than 10,000 track points is said to be one some GPS units will cut. Not yet opened in
OsmAnd, Google Earth or Gaia.

### Moving a saved place

Press and hold a place for half a second and drag it (or right-click → **Move**, or the move
button in the Places list; then the arrow keys). Nothing is kept until **Save new
position**; **Cancel** or Escape puts it back, and a saved move can be undone. A drag that
does not start with a held press moves the map instead.

## Offline place search

Place names come with a map on **Offline maps**: a country's **Map** brings its places, hills,
waters, parks and landmarks (GeoNames), and **The whole world** brings every town over 500
people. Every word typed must match the start of a word in a name; accents are ignored.
Your own places come first, then the best matches nearest the map's centre. Among places of
the same name, those in your household's country and in the country the map is over come first:
for a household in England, Olney finds the town in England before those in the United States,
whatever part of the world is in view. A place's other names count too: "Munich" finds München
and "Bavaria" finds Bayern, where the names held list them.

When no place has every word, the search says so above the list and tries again more loosely:

- A kind of place said with the name ("Waterloo station", "Lake Windermere") finds the places
  of that name, that kind first.
- A word no place has ("Ambleside Cumbria") is left out.
- A slip of a letter, or two letters the wrong way round ("Amblesdie"), finds the nearest
  spellings.

A word for the nearest of something ("pharmacy", "A&E", "petrol near me") puts **Nearest
pharmacies** (or hospitals, shelters, drinking water, fuel) first in the list, above any
street of that name.

### Limits

No house numbers, no businesses, and no look-up from a position to a name. Street addresses
are found by their postcode in Great Britain only. Coordinates work with no names installed.

## Street names from OpenStreetMap

A country's source file (the OpenStreetMap file routes and nearby places are read from) holds
every street with a name, including streets OS Open Names lacks and every street outside Great
Britain. **Street names from OpenStreetMap** reads them into place search as a list of their
own, "Street names from OpenStreetMap: United Kingdom". It holds street names only, with no house
numbers.

- **Adding them.** In **Keep a map of…**, tick **Street names from OpenStreetMap** under **Map**.
  It starts ticked when **Routes** is ticked, because the file is read for routes anyway. In
  every other case it starts unticked, so the file is never downloaded for street names unless
  you ask. A country held before street names existed is not read when Outpost is upgraded.
  Its row offers **Add street names** instead. That reads the kept source file, or asks for the
  file first, with its size shown before anything starts. The size the tick shows ("up to
  280 MB") comes from the source file's size: about 0.12 of it.
- **What a street is.** A way tagged `highway` with a `name`. It must be one of motorway,
  trunk, primary, secondary, tertiary, unclassified, residential, living_street, pedestrian,
  road, service, track, bridleway, cycleway, footway or path. Slip roads (`*_link`) are named
  for the road they join. Steps are seldom named. Proposed and unbuilt roads are not there
  yet. All three are left out. Named footpaths, bridleways and cycle paths are kept, because
  people look for them, and the search calls them **Path**. Everything else is called
  **Street or road**.
- **One street, one row.** A street is usually several ways. Ways of the same name in the same
  place whose boxes come within 300 m of each other become one row, placed at the middle of
  them all. A street that crosses a wider gap stays two rows. The same name in two towns is two
  rows: each row is given the town, village or suburb it lies in, found from OpenStreetMap's
  `place` points (within 15 km of a city, 6 km of a town, 3 km of a village, 2 km of a
  suburb). A long road that passes through several villages is one row per village, as OS
  Open Names has it. The search shows the place beside the name ("Ambleside, United Kingdom").
- **Other names.** `alt_name`, `old_name`, `official_name`, `loc_name`, `short_name` and
  every `name:xx` (Welsh, Gaelic, English…) are searched too: "Caradog Road" finds Ffordd
  Caradog.
- **Beside OS Open Names and GeoNames.** Streets rank as streets, below towns and villages of
  the same name. A street OS Open Names has too is shown once, as OS's: where OS has a road of
  the same name (or one of its other names), ignoring case and accents, within 250 m of the
  OpenStreetMap street's extent, and never less than 1.5 km from its middle (OS gives one
  point for a long road, which OpenStreetMap's ways can leave in two or three stretches). An address with a postcode finds a street of its name from
  either list.
- **Credit.** "© OpenStreetMap contributors" is shown under results that include them.
- **Where they are kept.** In Outpost's own database. A short record of the read is kept
  beside the source file. Their line under **Map** on the country's row gives the count, the
  size in the database, the date of the file and **Remove…**.
- **Updating.** Street names are read again from the source file, not downloaded on their own.
  **Update** of the country's routes or nearby places reads them again from the newer file and
  replaces the old list once the new one is in. Until then, search uses the old list.
- **Removing.** Removing the source file leaves them: they are in the database. Removing the
  country's map, or the whole country, removes them, and the confirmation says so.

How much, measured. **The United Kingdom on a Raspberry Pi 5 (8 GB), 7 December 2026**, from
the kept source file of 22 November 2026 (2.29 GB, on a network share): 1,051,955 streets,
248 MB in the database (236 bytes a street), read in 7 minutes 5 seconds: about 4 minutes
going through the file twice, 3 minutes writing and indexing the rows. The server's memory
rose from about 370 MB to a peak of about 900 MB, and stayed near 800 MB afterwards until
the server was next started. Nothing was downloaded.

Before that it was measured on a made-up file shaped like a country's (400,000 streets in
1.2 million named ways, 154 MB): 18.5 s on a recent Mac laptop, 231 bytes a street, memory up
by about 330 MB. The size shown before a read ("up to 280 MB" for the United Kingdom) is
0.12 of the source file's size, a little over what the Pi's read came to.

A follow-up on 7 December 2026 reproduced retention without SQLite: a synthetic
400,000-street file read on the Mac took the parent process from 262 MB RSS to
417 MB after a one-second idle period (398 MB after forced garbage collection).
The same run with a disposable reader process went from 255 MB to 277 MB after
idle (277 MB after collection). These are parent-process figures, not total peak
memory including the child, and use a different fixture from the earlier benchmark.
SQLite is not needed to reproduce this retention; its configured page cache is
32 MB. A worker thread released its heap but still retained allocator memory in
this experiment, so imports now use a separate process that exits. It passes one
batch at a time, waiting for the server to write it before continuing. Cancellation
and write failures stop the reader and preserve the existing list. A full UK
before/after measurement using the UK file has not yet been repeated.

The same synthetic 400,000-street fixture, bundled as production is, was also run
on the Raspberry Pi 5 in its Outpost container (Node 26.14.0), without opening the
live database. The old reader took 3.86 s: RSS 69.8 MB before, 285.8 MB peak,
271.7 MB after idle, 247.5 MB after forced collection. The separate reader took
4.79 s: parent RSS 69.8 MB before and 78.8 MB peak/after idle/after collection.
The child's memory is not included in that parent peak; the improvement is memory
returned after reading, not a claim of lower combined peak usage.

## Place names for Great Britain

Adding the **Map** for the United Kingdom on **Offline maps** adds Ordnance Survey's OS Open
Names, with nothing more to choose: postcodes, roads, settlements, hills, waters and woods, with Welsh and Gaelic names.

- Postcodes are typed any way; a part postcode ("SY23" or "SY23 3") finds its area.
- An address typed or pasted with its postcode ("12 Mill Brow, Ambleside LA22 9DB") finds the postcode, which is a
  few addresses, and the street of that name where one is named within 2 km of it. House numbers are in none of the
  lists, and not every street is in OS Open Names: where the street is missing, the postcode is the nearest answer.
- Not every name on a Landranger or Explorer map, and no heights.
- Not covered: Northern Ireland, the Isle of Man and the Channel Islands.
- 103 MB to download; 519 MB in the database with streets, 366 MB without (untick streets
  first). On a Raspberry Pi 5 (8 GB, an SD card), 20 December 2026, downloading and reading
  them took 12 min 46 s, wrote 6.2 GB to the card and the server reached 671 MB of memory;
  removing them took 71 s. One run.
- OS publishes a new edition every three months; **Update** on the row asks for it.
- The Open Government Licence credit is shown on the map while the names are installed
  ([sources.md](sources.md)).

## Coordinate formats

The search box reads these as positions:

| Format | Example |
| --- | --- |
| Decimal degrees | `54.4609, -3.0886` |
| Hemisphere letters | `54.4609N 3.0886W` |
| Degrees and minutes, or minutes and seconds | `54°27.654'N 3°05.316'W` · `54°27'39"N 3°05'19"W` |
| `geo:` link | `geo:54.4609,-3.0886` |
| British National Grid | `NY 215 072` · `321540 507210` |
| Irish Grid | `O 159 346` · `J 338 740` |
| Irish Transverse Mercator (ITM) | `ITM 715830 734697` · `itm 715830, 734697` |
| Maidenhead locator | `IO83QM` |
| UTM and UPS | `30U 448251 5411932` · `UPS N 2000000 2000000` |
| MGRS (US National Grid) | `18S UJ 23483 06479` |

- Latitude comes first unless letters say otherwise.
- A grid reference or locator names a square; Outpost goes to its middle and says how big it
  is.
- National Grid conversion is good to about 5 m, Irish Grid to about a metre. An Irish Grid
  reference is one letter and figures; two letters are a British one.
- ITM needs `ITM` before or after the figures, in any case: plain six-figure pairs are read
  as a British easting and northing, which they look like. Easting first, then northing, in
  metres; decimals are kept. ITM figures name a point, not a square.
- UTM and MGRS are on WGS 84; references from older maps on other datums can be hundreds of
  metres off.

## Maidenhead locators

Radio amateurs give positions as Maidenhead locators: `IO` is a field (20° by 10°), `IO83` a
square (about 130 by 110 km), `IO83QM` a subsquare (about 5.5 by 4.6 km), `IO83QM54` about
550 by 460 m. **Maidenhead locator grid** draws them on the map, finer as you zoom in. The
six-character locator is shown beside coordinates; press it to copy. A locator names a
cell, not a point.

## Finding where you are from bearings

With no GPS, take compass bearings to two or three landmarks you can find on the map.

1. Press **Find where you are from bearings**.
2. Press the map (or a saved place) where landmark A is, then B.
3. Type the bearing to each. On a phone at an HTTPS address, **Phone's compass** can take it.
4. Your position is where the lines cross. **Add a third landmark** for a check: the size of
   the triangle shows how good the bearings were.
5. **Save this place** keeps it.

Bearings are magnetic unless you choose **True north**. Choose landmarks 60° to 120° apart.
A hand compass reads to a degree or two, about 90 m at 5 km, so expect a few hundred metres.
