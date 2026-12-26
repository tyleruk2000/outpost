# Road routes

Plan a drive the way you would write it down for yourself: the main roads, which way,
the junction to leave at and the place on the signs to follow. From London to Chamonix
that reads:

```
M25
M20 - Folkestone
Eurotunnel, Folkestone – Calais
A26 (E17) - Reims (A4)
A26 (E17) - Troyes
A5 (E17 - E54)
A31 - Dijon
A39 - Geneve
A40 (E21 E62) - Geneve
A40 (E25) - Chamonix
N205 - Chamonix
```

Each line is a road, the European route numbers it carries in brackets, and the place
signed to follow, spelt as the sign spells it. Under it, smaller: which way, the junction
to join and to leave at ("leave at J10 (Ardley) for Bicester", "exit 21" outside Britain
and Ireland), the distance and the time. A long trip comes out at fifteen to thirty lines.
A new line starts where the road or the place to follow changes; a road signed again for a
place its signs gave before, or first signed only with its own number ("M6(N)"), stays one
line, with its European routes together ("M6 (E05 - E22 - E18) - Preston"). An A road with
no sign of its own takes the place the next road is signed for ("A501 - Preston"); with
none, it is its number alone. A via point reads by its name ("Via Oxford"); one with no
name, or only its position, reads by the place the road to it was signed for.

Everything is worked out on this device from the routes you have added under Offline maps. Once the
countries you need are added, nothing goes on the internet.

## What it is, and what it is not

- **Planned, never live.** A route is worked out once, before you go. There is no
  following along, no "recalculating", no voice.
- **Not turn by turn.** Main roads only: motorways, trunk roads, A and B roads (and
  their equivalents abroad). Getting from your door to the first main road, and from the
  last one to where you are going, is "local roads".
- **No traffic, roadworks or closures.** Times are for free-flowing traffic with no
  stops. Real journeys take longer.
- **Check the signs and closures before you go.** The signs and junction numbers are as
  mapped in OpenStreetMap; signs change, and a place on the list may be spelt or placed
  a little differently on the road.
- **Crossings are booked and timetabled.** The time given is time on board; check-in,
  waiting and the timetable are not included.

## Adding routes for a place

Routes are part of a place on **Maps → Offline maps** (one row per place: **Map**,
**Routes**, **Nearby places**), with the day their data is from and their size. You need
not add countries before you plan: **Directions** says which countries a route needs and
adds exactly those (see [Which countries a route needs](#which-countries-a-route-needs)).

Routes come by country, or by part of a country, from OpenStreetMap. Add every country you
will drive through: a trip from England to Austria needs the United Kingdom, France, and
Belgium or Luxembourg and Germany (or however you go), and Austria. Neighbouring countries
join at their borders by themselves.

1. Press **Keep a map of…** (or **Add** under **Routes** on a place's row), and say where:
   a country, a part of one, or a town (Outpost finds its country on this device).
2. In **What for France?**, tick **Routes** ("Plan a drive").
3. **Check size** asks the map source how large the country's source file is. Nothing is
   downloaded yet.
4. The first time, choose what happens to the source file once read: **Keep the source
   file** (rebuild routes and places later with no download), and where, or **Delete it
   after reading** (saves its room; an update downloads it again). The routes kept are about
   1–2% of the file (the United Kingdom's 2.3 GB file makes about 30 MB of routes). The
   choice is remembered, and can be changed under **More choices**.
5. **Download**. The file is checked against its publisher's checksum and read for its main
   roads; the row shows the progress, as does **Downloads and tasks**. Building runs in
   the background: on a Raspberry Pi 5, Great Britain's 2.2 GB file took under three
   minutes (168 s, at most 367 MB of memory); France's, over twice the size, has not been
   timed on a Pi.

Germany (and some other large countries) comes in parts: all are ticked, and they join.

Each place's **⋯** menu has **Update**, which reads its source file again (downloading it
when none is kept) and replaces the routes, and **Remove…**, which lets you tick what to
remove (saved routes keep their directions). Routes can also be built from an `.osm.pbf`
file already in your storage: in **Keep a map of…**, choose **Routes from your own file**, the
storage location and the file's path in it (`maps/kent-latest.osm.pbf`), a name and, if you
like, its country, then **Build routes**. Nothing is downloaded; that file is yours and is
never moved or deleted.

## Planning a route

### On a phone

Press **Directions** at the foot of the map, type where to, and press it in the list. That is
all: the route starts from your household's home and is planned as soon as both ends are
known. **Directions** is also on a saved place's first line, as **Directions to here** on a
place you found and in the menu a long press opens, and in **Routes**.

- **Where to.** The field is at the top of the screen with its list under it, so the list
  stays above the keyboard. Before you type: **Choose on the map** (move the map until the
  cross is on the place, or press the place and the map brings the cross to it, then **Use
  this point as the end**), **Recent** (the last eight
  places you chose, newest first; ✕ beside one removes it, **Clear recent** under them all of them) and your saved places,
  favourites first, each with its distance. Recent places are kept on this device only, for
  each household, and never sent anywhere; a saved place among them shows under the name it
  has now, and one you deleted is left out. Type a saved place, a town (with place names
  installed), coordinates or a grid reference. Your saved places and the places found are one
  list, the nearest to the start first, with a name typed exactly at the top (so "Reims"
  is above "Reims-la-Brûlée" however far); a stop is found the same way. Return chooses the
  first.
- **Where from.** Your household's home; for a household on the move, where it was last
  put; while the map is following where you are, from there. With no home set, or when the
  end is home itself, it asks where from next, and offers:
  - **Choose on the map**, first and largest. The map opens where you last were: where it
    was looking when you pressed Directions, if that was close in, otherwise the last point
    you chose on the map. Move it until the cross is where you are, then **Use this point as
    the start**.
  - **Where I am**, the device's own position. On a plain `http://` address phones do not
    share their position, so the row is greyed and says why: it needs Outpost over HTTPS
    (**Settings › HTTPS**).
  - Your saved places, the nearest to where you last were first.
  - Or type where you are: a postcode (with OS place names for Great Britain installed), a
    place, a grid reference such as `TQ 30 80`, coordinates or a Maidenhead locator.

  So directions home on foot from where you are is: **Directions**, **Home**, **Choose on
  the map**, **Use this point as the start**. Walking, once chosen, is remembered on the
  device.
- **Planning.** It starts at once and says so, with **Cancel**. The first route after a
  while takes longest, up to a minute on a small computer, while the roads are read; nothing
  is sent anywhere. A route asked for again in the same visit (after swapping the ends and
  back, say) is there at once.
- **The bar at the top** shows the two ends: press one to change it, **⇅** swaps them,
  and with the Walking and cycling add-on **Drive**, **Door to door**, **Walk** and
  **Cycle** are under them. A change plans the route again. **✕** ends Directions. The bar
  of screens at the foot is put away while Directions is open.
- **The answer** is at the foot of the screen, the route drawn above it: the distance and
  time first, then one line of how ("Driving, with the Eurotunnel, through United Kingdom and
  France"), then **Steps**, **Save**, **Print** and **Options**.
  - **Steps** opens the directions as a page; **Map** goes back. Press a line to see that
    step on the map, then **Next** and **Previous** walk the route one step at a time;
    **All steps** goes back to the list.
  - **Save** keeps the route under its own name ("Home to Reims", or "Home to Reims, via
    Troyes" with a stop, whether it is a drive, a walk or a ride) with one press, and says
    so under the buttons; **Rename** beside that line gives it another name (one field and
    **Save**; **Cancel** keeps it as it is). Saved routes are listed in **Routes**; one opened there has
    **Plan it again**, which brings it back to Directions.
  - **Print** has the printable route card (under its title every point of the way, stops
    included, which are marked on its map), **Save GPX** (the route as a file for a GPS or
    another app) and the plain text. To put the route on a printed map instead, take up
    **Print or save as PDF** while it shows: **Route from Directions** is ticked.
  - **Options** has the stops (**Add a stop**, up to ten, each removed with ✕), the way of
    travelling, kilometres or miles, the sea crossing when there is one, and **Save GPX**.

**Back** undoes the last thing opened: the picker, choosing on the map, a step, the Steps,
Print or Options page, then Directions itself; it leaves Maps only when nothing is open.

If the route cannot be planned, the sheet says why, with what puts it right first
(**Change the end**, or **Add roads for France**) and **Try again**.

An iPad held upright has Directions as a phone has it, with its sheet at the left of the map.

### On a computer or a tablet on its side

**Directions** is at the head of the panel beside the map, its **From** and **To** rows
always there (type "directions" in the quick search to go straight to it). Press **To** and
the same list as on a phone opens over the panel, with its field at the top: your saved
places, **Choose on the map**, or a town (with place names installed), coordinates or a grid
reference typed. With no start yet it then asks where from. You can also right-click a point
on the map and choose **Directions from here** or **Directions to here**. There is no **Plan
route** button: the route is planned as soon as both ends are known.

The route is edited where it is. Under the rows: the distance and time, **Save** (under the
route's own name; rename it on its page in **Routes**), **Print** (the route card, **Save
GPX** and the plain text, opened under it) and **Whole route**; kilometres or miles and the
sea crossing; then the steps: the start ("Join the A24"), a line for each road, the crossing
in a band of its own, each stop as a rule across, and the end ("Leave the N205, then local
roads"). Choose a line to see that part on the map; **Whole route** shows all of it again.
**Add a stop** puts up to ten stops in, each with ✕ to take it out; **⇅** swaps the ends; the
way of travelling is beside **Add a stop** where the Walking and cycling add-on is installed.
Each change plans the route again. Each point is joined to the nearest main road; the result
says how far that is, and warns when it is more than 5 km. **End directions** clears it.

**Sea crossing** appears only when the route crosses the sea. Choose **Any** (the
quickest), or a particular crossing from those in the roads kept: a ferry by name, or
**Eurotunnel** where the roads kept include the Channel Tunnel. A crossing reaches both
sides only when the roads on both sides are kept.

### Which countries a route needs

Directions is always there, with or without roads kept. Until From and To are chosen it says
so.

Once they are, Outpost works out on this device which countries' roads the route needs:
each point's own, and those the straight line between points crosses for more than a corner.
A point counts for the country the outlines Outpost carries put it in, unless that
country's kept roads do not reach it and another kept network's roads run through it: each
network records, as it is built, where its roads are (a grid of cells about 1 km a side; a
region so large that its cells come out coarser than about 1.5 km, such as Canada or Russia,
is left to the outlines).
So an enclave such as Baarle-Hertog, which the simplified outlines give the Netherlands, is
covered by Belgium's roads once both are kept. A place whose country has no roads kept is
still asked for, however near another country's roads are, so you are told what to add.
Outpost makes no statement about borders: it finds the file with the data. **Map data**'s
search for a point names the country of the file to add to in the same way. Networks built
before this have their roads' cells worked out once, by a task after the update; until it
has run, the outlines answer. Before you press anything it says what is missing:

- **France has no roads yet**: "This route runs through France. Great Britain is
  ready." **Add roads for France** opens **Keep a map of…** for France alone, which asks
  the size first; it needs a connection once. Several are named together ("France and
  Switzerland have no roads yet") and added with one press. The route waits until then.
- **Only part of France has roads**: roads are kept for a part of the country and a point
  of the route is outside it. **Add roads for all of France**. Roads added for a whole
  country hold every point of it, however far from a main road (a summit in the Cairngorms,
  St Kilda). A part of a country, or a file of your own, holds the points within 25 km of
  its roads: further than that, the point is taken to be beyond it.
- **Great Britain and Northern Ireland**: roads kept for England, Scotland and Wales alone
  (Geofabrik's Great Britain, or a file of your own) are called **Great Britain**, not the
  United Kingdom, by what their roads reach. A point in Northern Ireland is not taken as
  covered by them, nor joined to a road across the sea: the message says Northern Ireland's
  roads are not held, and **Add roads for all of the United Kingdom** brings them.
- **On their way**: while a country's roads download and are built, the panel shows it in
  the words of Offline maps with a bar: "France: Downloading 1.20 of 4.90 GB, 18 minutes left",
  then "Building". You can leave the screen. When they are ready it says "France is
  ready." and the route is planned.

The line between points is only a guide: a road may go round a country the line crosses.
If a route still cannot be planned, the message names the countries, with the same button,
or the point that is too far from any main road kept ("more than 40 km from any main road
kept for France: only Nord-Pas-de-Calais is kept"). A point is named by its own name; one
pressed on the map, which has none, by its place: "The end (45.9237, 6.8694) is more than
40 km…", or, once it has joined a road, "No road route joins the start (on the A40) and
the end (on the N205)".

Distances are in kilometres or miles, as you choose.

### How fast

| Road | Speed used |
| --- | --- |
| Where a limit is mapped | 90% of the limit, at most 120 km/h on motorways, 100 on trunk roads, 90 on A roads, 80 on B roads |
| Motorway, no limit mapped | 105 km/h |
| Trunk road | 85 km/h |
| A road (primary) | 65 km/h |
| B road (secondary) | 55 km/h |
| Slip roads | 35–55 km/h |
| Roundabouts | at most 30 km/h |
| Ferry with no time mapped | 28 km/h |

These are Outpost's assumptions, kept under the legal limits (in the United Kingdom
70 mph on motorways and dual carriageways, 60 mph on single carriageways).

## Door to door, walking and cycling

Where the optional Walking and cycling add-on is installed, **Directions** has four ways of
travelling at its top. Without it (most installations) there is nothing to choose and the
form plans a drive, as above; one line under it says the other ways exist.

| Way | What you get |
| --- | --- |
| **Drive** | The main-road lines above, unchanged. |
| **Door to door** | The same main-road lines, with the streets from your door to the first main road and from the last one to your door. Each end is one line, "From your door to the A24 (8 turns, 2.1 km)", which opens to its turns; the turns from your door end where they join the main road ("Join Leatherhead Road (A24), then the main roads below"). Under 15 km between the doors, or with no routes added, the whole drive is turn by turn instead. |
| **Walk** | Turn by turn on streets and paths: "Turn left onto Church Street (B2450)", each with the distance to the next. Timed over the hills (below). |
| **Cycle** | The same by bicycle, on streets, lanes and cycle paths. Timed over the hills too. |

Choose a road or a turn to see it on the map. The route card and the condensed plain text
carry the turns too: on a door-to-door card each end is a band with its turns in smaller
type and a box to tick. Routes on streets are saved like a drive (see
[Saving and printing](#saving-and-printing)).

### Hills on a walk or a ride

Whether the way itself minds the hills depends on how walking and cycling was built for the
place. Built where hills and heights were installed, the streets hold their steepness, a
gentler way is taken where it costs little, and the route says "The way was chosen with the
hills in mind"; Offline maps says "Hills are in this build". Built without, the way is
chosen as if the land were flat, and where terrain has been added since, the route says so
and says to build walking and cycling again
([Walking and cycling](map-getting-around.md#walking-and-cycling)).

Either way, where terrain is installed (**Offline maps**) the times count the hills: under the totals,
the climb and the descent ("↑ 310 m ↓ 280 m") and the steepest stretch ("Steepest: 14%
uphill for 250 m, 1.2 km from the start"). Each turn keeps the streets' own time for its
stretch (steps and rough paths are slower) and is slowed or sped by its slopes:

- **On foot**, by Tobler's hiking function, as **Reachable from here** walks: 10% uphill
  takes about 1.4 times as long as the flat, a gentle descent a little less.
- **By bicycle**, by the streets service's own table of speed for each slope: half speed
  up 10%, 2.2 times as fast down 10% or steeper. Where the streets were built with hills
  the service has already timed the ride by that table, and its time is kept as it came.

The heights are read every 25 m and smoothed over about 100 m, so the terrain's noise and a
building are not counted as climbing; a bridge over a deep valley can still read as a dip.
With no terrain installed the route says so ("No terrain on this Outpost, so hills aren't
counted") and the time is for the flat. No stops or rests are counted. The route card adds
the heights along the way as a profile, with the steepest stretch shaded, and each turn's
time.

### Ferries

Walks, rides and the streets of a drive avoid ferries: a river bus or a foot ferry is
taken only where the streets built offer no other way, or only one far longer. When a
route still takes one, it says so at the top ("This walk takes a ferry from Lombard Road
to Cadogan Pier, 2 km on the water…"), the line in the directions reads "Take the ferry
… Check it is running: it may not be in a power cut", and the stretch on the water is
drawn dashed on the map, as a sea crossing is on a drive. Check the ferry before you set
off, or plan via a bridge.

A way that cannot be used yet still shows, and choosing it says why in one line with the
step that puts it right: **Add walking and cycling for** the point's country (not built
yet), or **See its progress** while it is being built. A point outside what is built is
said plainly ("Walking and cycling is not added for France").

To turn the add-on on, see [Street routes on a Raspberry Pi](deployment.md#street-routes)
(the screens link there only on a device that may change things; one that only reads, under
a household PIN, says that whoever looks after Outpost can turn it on);
**Walking and cycling** is then one of the choices in **Keep a map of…** (see
[map-getting-around.md](map-getting-around.md#walking-and-cycling)).

## Reachable from here

Press and hold (right-click) a point on the map and choose **Reachable from here**, or
type "reachable" in the quick search for the middle of the map. A card shows the areas you
could reach by car or bicycle in up to **2 hours** (15 min, 30 min, 1 h, 1½ h, 2 h), or on
foot in up to **8 hours** (30 min, 1, 2, 4, 6 or 8 h); each way keeps its own time. The time
you choose is drawn with up to two shorter ones inside it (2 hours' drive: 30 minutes,
1 and 2 hours; 8 hours on foot: 2, 4 and 8 hours), as steps of one colour, darkest nearest,
each with its own outline (solid for the shortest, then dashed, then dotted) and its time
written on it, so they read apart in grey too. The legend says which is which and where
the areas come from:

- **Streets**: over every street, by car or bicycle, where walking and cycling is added for
  the place.
- **On foot**: over the installed terrain, faster on paths, barred by water and cliffs, at
  the pace you choose (see [map-getting-around.md](map-getting-around.md#on-foot-over-the-terrain)). It needs terrain,
  not streets, and counts the hills.
- **Main roads only**: by car over the routes added, on every installation with them. The point is joined to the nearest main road; streets off the main roads are
  not counted, so the true area is a little larger near towns.

Where the point's own country has no roads kept, the card says so ("France has no roads
yet.") with **Add roads for France**; walking and cycling, where it is not added there,
names that country too ("Add walking and cycling for France"). Outpost never offers
your home country in place of where the point is.

Drives are for **free-flowing traffic, no stops**; by bicycle, a steady pace on the flat
with no stops (the streets hold no heights, so hills are not counted). Over 2 hours
on foot, or an hour by bicycle, the card adds that no rests are counted: a real day's walk
reaches far less than the 8 hour area. **Print or save as PDF** in the card opens the
map's print with the areas ticked (**Reachable areas**, or **Reachable on foot** for a
walk), with the legend in words under the map.

On a phone the card folds itself once the areas are drawn, so that they show larger: the
legend stays in a line (on foot, the way and the time), and **Show the choices** opens the
rest. Opened, it stays open while you try other times.

## Saving and printing

Any route can be saved: a drive, door to door, a walk or a ride, with its via points.
Give it a name and press **Save route**. It is kept exactly as it was planned, with its
directions and the day it was planned: opening it never plans it again, so it opens and
prints even if you later remove or update the routes or the streets. Saved routes are
listed under the form, as **Saved routes**, each with its way of travelling: open one to
rename it, delete it, print it, save it as GPX or **Plan it again** on what you have now.
A route already saved (the same way of travelling, points, crossing, length and line) is
not saved twice: saving it again says **Already saved as** the name it has, and if it was
planned in other units (km or miles) the saved one takes the units asked for now. Planned
again on newer roads, with a different line, it is another route.

**Save GPX**, on a planned or a saved route, downloads the route as a GPX 1.1 file, made on
this device, for a GPS, a walking app or another map: the line as a track, the start, via
points and end as waypoints, and each line of the directions as a route point named with
its instruction ("Turn left onto Church Street (B2450)"). The file carries the map credit
and any warnings, such as a ferry. Imported again into Outpost (Routes, **Import a map
file**), it gives back the route's line and its start, via points and end; the directions
are marked as such in the file and are not drawn as a second line.

**Printable route card (PDF)** makes the card on this device, on A4 or US Letter (chosen
above the buttons): first an overview map of the whole route across the width of the page
(your offline map where a place covers it, otherwise the plain map of coastlines and
borders; a route running north and south shows more ground either side) with the main roads
drawn bold, the via points and the crossing marked, and the notice that it was planned in
advance on the same page; then the directions in large type, each road's line bold with the
detail small under it, the distance and time in columns, the crossing in its own band, and
a box to tick for each line. At the foot: planned in advance and not live, the day it was
planned, check the signs and closures, and the OpenStreetMap credit. There are no maps of
junctions. Save it, add it to the library or share it as with any PDF Outpost makes.

The **condensed plain text** is the whole route in lines no wider than 48 characters, in a
box with a **Copy** button, ready to paste into a message or a note or to print on a small
printer of your own (Outpost does not print it itself). Tick **Plain letters only (ASCII)**
if your printer lacks accents ("Genève" becomes "Geneve").

## The data

Road data © OpenStreetMap contributors, under the Open Database Licence 1.0, from
Geofabrik's downloads of it. Every route, saved route and printed page carries that credit and
the date of the data. See [sources.md](sources.md#road-routes).
