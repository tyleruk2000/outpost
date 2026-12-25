# Layers on the map

Layers of published data for the map: boundaries, populated places, airports and their
radio frequencies, publicly mapped military sites and nuclear facilities, hospitals and
emergency services, shelters and meeting points, emergency planning zones, flood zones in
England, population, historical records, walking and cycling routes with rights of way,
and food and supplies.

Nothing is bundled and nothing is fetched by itself. The layers are **nearby places**: a
country's are added in **Offline maps → Keep a map → Nearby places → Which kinds**, the
worldwide sets under **World basics** the same way, each after its size has been shown; a
file you obtained is imported. Every record
keeps its source, dates, accuracy and licence, and the map says what kind of record it is:

| Class | On the map | Meaning |
| --- | --- | --- |
| Published public record | a filled dot | From a published dataset. Outpost has not checked it on the ground. |
| Historical document | a ring marked H | What a historical document records about the past. |
| Unverified or speculative | a ring marked ? | Not from a published record, or an author's speculation. |
| Your own | a pin | Saved places and routes. |
| Modelled estimate | a dashed outline | The nuclear effects simulator's rings. |

**What these layers never do.** A mapped site is shown as what a public dataset lists,
nothing more. No layer, sort, filter, score, heat map or export presents a modern place
as a likely target, and no probability is attached to any place. Historical records,
mapped infrastructure and anything modelled are kept apart and never counted together.

## Where it is

- **Maps → Layers**: a switch, mark and count for each installed layer; population with
  its scale; filters by country, source and kind; a search by name; the legend. A layer
  with nothing held is offered as the step that adds it, for the country in the middle of
  the map (or home): "Add hospitals for United Kingdom", or "Add country boundaries for the
  whole world". Each layer held, and population density, has **Manage** beside its switch:
  it opens Offline maps with the place that holds it opened and the layer's line in view and
  lit, where its size, day and storage location are and its **Remove…** is (see
  [map-data.md](map-data.md#which-kinds-of-nearby-places)). **All places on Offline maps**
  at the foot opens the page as it is. Nothing is downloaded or removed from the Layers tab
  itself. In the Layers sheet's switches, hill shading, contour lines and satellite imagery
  say they come from what is kept on Offline maps, and repeaters that they are your list in
  Radio, under Repeaters; what was heard on the radio links to its receivers in Radio.
- **Find in layers** on a phone is a task: **Find in layers** in the Layers sheet, or the
  last row of the search bar's results ("Find in layers: …", with what was typed), puts a
  field in the bar at the top with the records it finds in rows under it, nearest home (or
  the middle of the map) first. The record chosen opens its card in the sheet at the foot;
  closing the card (Back, or its ✕) gives the same rows back, scrolled as they were, to
  look at the next one; ✕ in the bar ends it. On a wider screen the search is in the
  Layers tab.
- **A press on a record** opens its card: kind, class, source, dates, licence, accuracy,
  and every field the source gives.
- **Maps → Offline maps** (also from Storage): the one place layer data is managed. Open a
  place's row (a country, a part of one, an area you draw, or **World basics**): under
  **Nearby places** every kind it can have is listed, held or not, with how many places,
  their size, the day and where for each held; **Add** beside a kind opens Keep a map with
  it ticked, and **Remove…** takes that kind away on its own after saying what goes and how it
  comes back. A kind is **Held** only where a set of the whole place holds it; a part's, a
  drawn area's or an imported file's set is listed under the kind with its own **Remove…**. **Update** in each place's **⋯** menu reads the kinds held again; **Remove…**
  there removes all of them with the rest of the place. **Keep a map of…** adds the kinds you
  tick for a country, a part of one, an area you draw or the world; **Sources and licences**
  lists the sources that are only linked, with why.
- **Preparedness → Nuclear preparedness** shows the same layers
  ([nuclear-preparedness.md](nuclear-preparedness.md)). **Search** finds records by name.

## Getting a set

In **Keep a map of…**, choose the place (a country, a part of one such as a US state, an area
you draw, or the whole world), tick **Nearby places**, then the kinds under **Which kinds**.
Each kind says its source. A country's kinds are read from its source file; the others are
asked of their own source on **Check size**, which shows each kind's size, then the total and
where it is kept. Press **Download** within half an hour. ([maps.md](maps.md) has the steps.)

Downloads resume and are checked where a checksum exists. A file that cannot be read
leaves the installed set as it was. **Update** in the place's menu asks the source again
(**Check**) and replaces the set (**Update**). If a set's drive is unplugged its records
stay on the map.

**One kind at a time.** From a place's opened row, **Add** beside a kind adds it (a country's
from its source file: the kinds held are read again with it), and **Remove…** removes it. A
country's kinds are one set: removing one deletes its places from the set, and the set
remembers it no longer holds it, so **Update** does not bring it back; removing the last
kind removes the set. A world set holds one kind and is removed whole, its downloaded file
with it. A file you imported is never deleted. The whole world stays in Keep a map's
suggestions while any of its sets is not held.

**Importing.** GeoJSON and CSV in WGS 84, Web Mercator, the British National Grid (to
about 5 m) or the Swiss grids (about 1 m); others are refused. A WorldPop grid downloaded
by hand imports if it is the 2020, 1 km, UN-adjusted product. A CSV whose every row names
one country (its `country` column), or one imported with a country chosen, is listed under
that country on Offline maps; any other file is under World basics. Over 1,500 records in a view
are counted into patches: move closer.

**The same record in two files.** A row of an imported file is shown once even when another
file holds it too, and only then:
- where both files give it an id (`source_id` in a CSV, `id` in GeoJSON): the same
  publisher's same id, in the same layer;
- where a file gives none: the same layer, kind, name, publisher, place (within a metre)
  and shape. Its line or its place in the file is not what it is, so two different files
  never hide each other, and the same file brought twice is still recognised.

The same holds inside one file: a place listed twice, the same in every way (or under one
id twice), is drawn and found once. Two rows of one name a little apart are both kept, as
they may be two buildings.

An imported file's record says so on its card ("From a file you imported: its publisher, its
licence, imported on the day"), and the map credits the file, with the publisher and licence
it gives, only while one of its own layers is drawn.

A database where an earlier Outpost hid a second file's rows as "the same" as the first
file's, line for line, is put right in the background when the server starts.

## Providers

Each publisher's terms, quoted with the day read, are in
[sources.md](sources.md#reference-layers) (RL1 to RL19).

| Provider | What | How it is used |
| --- | --- | --- |
| Natural Earth (public domain) | Countries, first-level regions, populated places | Fetched on a press, release v5.1.2, the countries file checked against a recorded SHA-256 |
| OurAirports (public domain) | Airports, airfields, heliports, and their frequencies | Fetched on a press (12.8 MB and 1.3 MB), the chosen area kept. Nothing says an airfield is military, and nothing is guessed |
| OpenStreetMap by Overpass (ODbL) | Military sites, nuclear facilities, hospitals, police, fire and ambulance stations, shelters; food and supplies | One layer of one country (or a box up to 20° by 20°) per question, paced, from dresel.systems or a server you declare. Private.coffee is not used: its terms exclude military uses |
| OpenStreetMap from Geofabrik (ODbL) | The same, plus routes and rights of way, from a `.osm.pbf` source file | At most three files per estimate, MD5 checked; or a file you downloaded |
| Wikidata (CC0) | Nuclear power stations and research reactors | Only after you agree to send Outpost's name ([below](#the-name-a-source-is-given)). A large country may time out |
| WorldPop (CC BY 4.0) | Population, 2020, about 1 km | One GeoTIFF per country, with WorldPop's citation |
| BABS, Switzerland | Emergency meeting points | One GeoJSON file, 1.5 MB |
| Environment Agency (OGL) | Flood Zones 2 and 3, England | [Below](#flood-zones-england) |
| Food Standards Agency (OGL) | Registered food retailers, UK | [Below](#food-and-supplies) |
| FAS, SIPRI, NTI, IAEA PRIS | Country-level estimates and lists | Linked only. A figure you read can be imported in a country figures file with its citation |
| GeoNuclearData, WRI, Global Energy Monitor | Power plant lists | Not used |

### Historical records

No machine-readable record of historical targeting cleared for redistribution was found,
so **none ships**, and Outpost transcribed none. The documents are linked in the dataset
manager: the US Strategic Air Command's *Atomic Weapons Requirements Study for 1959*
(National Security Archive, Briefing Book 538), FEMA's *Nuclear Attack Planning Base 1990*,
and the UK's Square Leg and Hard Rock files (The National Archives, HO 322, not digitised).

You can import a historical records CSV; the template, with every column, is at
`/api/reference/templates/historical-csv.csv` on your Outpost. Each row needs its
`record_type` (`target-list`, `assessment` or `speculation`), period, document, evidence,
precision, citations, publisher and licence, or it is refused. A speculation is shown as
unverified or speculative.

### Emergency planning zones and shelters

- **UK** REPPIR zones are councils' PDFs with no open licence: linked; a council's GeoJSON
  can be imported.
- **United States**: no national dataset found.
- **Switzerland**: meeting points fetched; ENSI zone plans and cantonal shelter files
  importable.
- **Taiwan** and **South Korea** publish shelter data: importable as CSV. None found for
  Finland or Germany.

OpenStreetMap shelters are `amenity=shelter` with `shelter_type=bomb_shelter`, bunkers
tagged `bunker_type=bomb_shelter`, `air_raid_shelter` or `nuclear`, and
`emergency=assembly_point`. A mark is what a mapper recorded: it does not mean a shelter
is open, kept up or meant for you.

### Flood zones (England)

The Environment Agency's Flood Zones 2 and 3, from rivers and the sea. England only.

- **Getting it**: **Keep a map → Draw an area on the map**, then **Nearby places →
  Flood zones (England)** and **Check size**. At most 0.2° by 0.3° (about 22 by 20 km) and
  5,000 areas, so draw a small area. Larger boxes went unanswered.
- **On the map** once a town fills a phone, at most 3,000 to a view. Zone 3 is
  the deeper tone with a solid edge, zone 2 lighter with a broken edge.
- **The legend** gives each zone in the Agency's words (Zone 3: a 1% or greater annual
  chance of flooding from rivers, or 0.5% from the sea), that it ignores flood defences,
  and that it is "not suitable for showing whether an individual property is at risk of
  flooding". It is neither a forecast nor a warning.

### Airport frequencies

Fetched with the airports. If the file cannot be had or is not as expected, the
airports are installed without them and the set says so: update it to try again.

The card lists them first, tower first, then ATIS and information, each with what it is
for and the frequency in MHz. They are **not for navigation or flight planning**: a
community list that may be out of date or wrong. "No frequencies listed" means the file
has none, not that there are none.

### The name a source is given

Most sources are asked under Outpost's plain name. The public Overpass servers and
Wikidata ask programs to identify themselves, so to those two Outpost sends
`Outpost/0.1.0 (self-hosted offline library; +https://github.com/tyleruk2000/outpost)`,
the same for every copy and nothing about you (the source sees your address, as any site
does). It is never done quietly: the name is shown word for word, and **Check size** (or
**Check**, for an update) stays off until you tick **Send Outpost's name to …**, each time,
updates included.

## OpenStreetMap: which tags

| Layer | Tags | Left out |
| --- | --- | --- |
| Military sites | `landuse=military`; `military=base`, `airfield`, `barracks`, `naval_base`, `range`, `training_area`, `danger_area`, `academy`, `office`, `checkpoint`, `school`, `nuclear_explosion_site` | `military=bunker` alone (mostly old pillboxes) |
| Nuclear facilities | `power=plant` + `plant:source=nuclear` | Single reactors; research reactors come from Wikidata |
| Hospitals | `amenity=hospital`, `healthcare=hospital` | |
| Emergency services | `amenity=police`, `amenity=fire_station`, `emergency=ambulance_station` | |
| Walking and cycling routes | `route=hiking`, `foot`, `bicycle`, `mtb` | Bus, road, ferry, horse routes |
| Rights of way | `designation=public_footpath`, `public_bridleway`, `restricted_byway`, `byway_open_to_all_traffic`, `public_right_of_way`, `core_path` | Permissive paths |
| Food and supplies | `shop=supermarket`, `convenience`, `general`, `greengrocer`, `butcher`, `bakery`, `farm`; `amenity=marketplace`, `fuel`, `pharmacy`, `drinking_water`, `water_point`; `man_made=water_tap`; `social_facility=food_bank` | Restaurants, cafés, pubs; water tagged not drinkable |

In some countries it is illegal to map military sites or use a map of them; Outpost shows
the OpenStreetMap wiki's warning before that layer is estimated.

**The licence.** Keeping a set for your household owes nothing. The map credits
"© OpenStreetMap contributors, ODbL" while such a layer is drawn. Outpost has no export of
reference layers; anyone passing the downloaded files on must offer them under the ODbL.

## Walking and cycling routes, and rights of way

From a country's or region's source file: tick **Walking and cycling routes**,
**Rights of way**, or both (also under **Also read** when importing).

- Routes are a solid line once the map shows about a region, rights of way a broken line once
  it shows about a town. A press
  opens the card: name or number, network, distance, from and to.
- Only paths tagged with a `designation` are shown. In England and Wales the council's
  definitive map is the legal record: a path missing here may still be a right of way, and
  a line here is not permission to walk it nor a promise it is open.
- England's rights of way are hundreds of thousands of paths: on a small computer, read a
  county. To add routes to an area read before, read its source file again.

## Food and supplies

Shops and facilities a household looks for when the cupboard runs low: supermarkets,
small shops, greengrocers, butchers, bakers, farm shops, markets, food banks, drinking
water, fuel and pharmacies; in the UK, every shop registered as selling food.

**How complete.** Well mapped in towns in Britain and much of Europe; patchy elsewhere.
The Food Standards Agency's list is fuller for UK shops but places some at the postcode.

**Getting it**:

- **A country or a part of one**: **Food and supplies** under **Which kinds**, read from
  its source file ([below](#food-and-supplies-for-a-state-or-region)).
- **An area you draw**: **Food and supplies**, asked of an Overpass server, after you tick
  to send it Outpost's name. At most 1.5° by 2° (about a county) and 30,000 places.
- **Food Standards Agency (UK)**: **Registered food shops (UK)** for an area you draw, same limits; two sets,
  supermarkets and other shops. **Hygiene ratings are not kept or shown.**

A shop in both sources is shown once, the other listed under "Also recorded by".

**Seeing and removing what is held**: open the place's row on Offline maps (see
[map-data.md](map-data.md#which-kinds-of-nearby-places)). **Food and supplies** says
**Held** only for a set of the whole country; a state's or region's own set makes it "Held
for Ohio", and an area asked of an Overpass server is listed under it as "A drawn area", each
with its own **Remove…**. The Agency's shops are more food and supplies, said under the
United Kingdom's **Food and supplies** line ("Also for an area you draw: every shop
registered with its council as selling food, from the Food Standards Agency (Open Government
Licence)." with **Draw an area**), and each area held is listed there with its own
**Remove…**: never a second kind, and never "Not held" beside food and supplies held for the
whole country. Keep a map counts a country as holding food only where its whole set does,
and a part where the country's or its own does. **Manage** beside Food and supplies in the
map's Layers opens that line.

**The Layers tab** (on a phone, the Layers sheet at the end of the search bar): the kinds held with counts (press one to show it alone), and the
nearest of each, from the current household's home or the middle of the map, with straight-line
distance and bearing, within 100 km, worked out from what is held. Typing "supermarket",
"pharmacy" or "drinking water" in the quick search opens it.

**The card** gives what the source says; water not marked either way is "treat it as
untested". It does not say a place is open, stocked or still there. **In an emergency
shops may be shut or empty, and taps and pumps may not work.**

**Give Food** (UK food banks) asks to be contacted first and its data kept up to date
several times a day, which an offline copy cannot do: linked, not fetched.

### Food and supplies for a state or region

In **Keep a map of…**, type the state or region ("Ohio", "Bavaria"). Parts of countries are
found once Geofabrik's list of regions has been read, which the first **Check size** does
(about 500 kB); a country Geofabrik publishes in parts also offers **Choose parts**.

1. Choose the part (**Ohio**), tick **Nearby places**, and under **Which kinds** tick **Food
   and supplies** (and any other kind, read from the same file).
2. **Check size**: Ohio is 328 MB to download.
3. Say what happens to the source file, then **Download**. Each region is its own set.

Sizes run from Cumbria's 46 MB to England's 1.72 GB and the United States' 12.3 GB. The
file is deleted once read or kept, as you choose on the source file's line.

Reading takes a bounded amount of memory whatever the size of the file and however many
kinds are ticked. What matches is set aside on disk as it is found (in the temporary
folder of the disk Outpost runs from: about 230 MB for the United Kingdom with every
kind ticked, gone when the read ends), and the positions of paths and routes are then
read in rounds of at most 256 MB each. Where a container's memory limit leaves less than
that, the rounds are smaller and there are more of them: the read takes longer, and does
not stop. The United Kingdom (2.29 GB) with every kind ticked took 3 minutes 10 seconds
and 430 MB of memory in all on a Mac. On a Raspberry Pi 5 with 8 GB and an SD card,
England with all eight kinds (1.73 GB) took 31 minutes including the download, under
Outpost's 1 GB limit. The server was slow to answer at times then; on a Mac, with a
made-up set of the same size, nothing now holds it up for more than a fraction of a second,
but that has not been timed on the Pi yet. See the
[measurements](development/pi-only-review.md) under M9. Germany's whole-country
file is on another host, which Outpost does not follow: choose its Länder.

### A second source for the United States (not built)

The USDA's list of SNAP retailers could be a second US source, but its pages refused to
be read, so its terms are unknown and nothing was built ([sources.md](sources.md), RL19).
In the European Union no official list was found: OpenStreetMap is the source (RL15).

## What is not built, and why

Besides what is said above: no terrain or wind layers (terrain is the map's hill
shading; wind has no source); region downloads only where Geofabrik publishes the region;
OpenStreetMap relations drawn as outlines, not filled; no export of reference layers.

How it works, for developers: [development/preparedness.md](development/preparedness.md).
