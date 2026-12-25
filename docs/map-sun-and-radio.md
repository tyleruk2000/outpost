# Sun, grey line, line of sight and radio range

The map's tools for the sky and the radio: sunrise and sunset anywhere, day and night over the map, whether two points can see each other, and how far a radio might reach. Part of the map guide, which starts at [Offline maps](maps.md).

## Sunrise and sunset

Worked out on your device; nothing is looked up. The **Sun** tab (on a phone, **Sun** in the Maps list) gives the day for the
centre of the map; on a phone today's sunrise and sunset are also under the readout. A
saved place, a found point, **Sun times here** and where you are each have a **Sun** line too.

| Row | What it is |
| --- | --- |
| First light, last light | Civil twilight: enough light to see by in clear weather. |
| Sunrise, sunset | The sun's upper edge on the horizon. |
| Solar noon | The sun at its highest, and how high. |
| Rises towards, sets towards | True bearing of sunrise and sunset. |
| Day length | And the change from the day before. |
| Nautical twilight | The sun less than 12° below the horizon. |
| Moon | Phase and percentage lit. |

Step a day with the arrows or pick a date. Days with no sunrise or sunset are said in words
("Does not set on this date (midnight sun)").

### Sun times on paper

**A PDF of sun times, day by day** makes a sheet for two weeks, a month or a year: **Save as
PDF**, **Add to library** or **Share**.

### Time zones

Offline, Outpost does not know a point's time zone. Times are on this device's clock, with
the zone named, or in **UTC**. Far from home, a line warns that local clocks probably read
differently; one zone over gets no warning, so check the zone named. The 12- or 24-hour
clock is under **Settings → Appearance → Clock**.

### How accurate it is

Within a minute or so between 72° N and S, a few minutes near the edges of the midnight sun.
**The horizon is taken as flat and at sea level: hills make the real sunrise later and
sunset earlier**, by many minutes in a valley. Moonrise and moonset are not given.

## The grey line: day and night

**Grey line (day and night)** shades where it is night and hatches it with fine diagonal
lines, so that night reads in either theme and in greyscale. The shade deepens through civil, nautical
and astronomical twilight, for now or a time you choose. Radio amateurs call the twilight
band along its edge the grey line: HF signals along it often travel well at dawn and dusk.
The legend gives the time it is drawn for; its clock button chooses another, and **Back to
now** returns. It shares its date with the Sun tab. It is good to about 2 km; the real edge
of daylight is softer. It is also on Radio → HF coverage
([radio.md](radio.md#radio-tools-on-the-map)).

## Line of sight

**This checks geometry against terrain. It does not predict signal strength or coverage.**

1. Press **Line of sight between two points** and press the map at A and B (a saved place
   puts the end exactly on it). Or use the ruler's **Check line of sight**, or a repeater's.
2. Give each aerial's height above the ground (**Handhelds, 1.5 m** or **Masts, 10 m** sets both at once) and the band or frequency.
3. Read the answer. **Swap A and B** turns it round; Escape puts the tool down.

On a phone, line of sight is a task: A and B are two rows in its bar at the top (press one to
choose it again; ✕ before them leaves, the arrows after them swap the ends). While an end is
being chosen the sheet at the foot has **Use this point as A** (or B) for the point under the
cross, and, when moving an end that was already chosen, **Keep A where it was**. Once both are
chosen the sheet gives the answer and the side view first, then the distance and bearings, the
aerials and the band, and **Start again**.

### What it shows

Distance, bearings both ways, each end's locator, and the answer:

| Answer | Meaning |
| --- | --- |
| Clear | No ground in the way, and at least 60% of the first Fresnel zone clear. |
| In sight, with the Fresnel zone partly blocked | No ground in the way, but less than 60% clear somewhere. |
| Blocked | Ground above the line: how far, and where. |
| Not known | Terrain is missing for part of the path. |
| No terrain here | None installed along the path. |

The side view shows the ground, the ray and the Fresnel zone; move along it for the figures
at each point. If the ends cannot see each other, **Find ground both ends can reach**
shades the ground reachable from both ends and lists up to eight high and eight near
places for a relay (ends up to 200 km apart). Choose the same radio models as the
point-range tool, or Line of sight only, plus the surroundings (from the map unless you choose
one kind everywhere). With a radio, the card says under the count what within reach
promises (about 9 places in 10 on each link) and where the surroundings came from. Both
links must be usable; the binary shading does not claim a signal strength. All three
sets are assumed to be the same kind. This remains an estimate: check both paths
and try the radios before relying on a site.

### The sums

The Earth's curve uses an effective radius of 4/3 × 6,371 km, the standard atmosphere radio
planning assumes; on a given day the air bends signals more or less. 60% of the first
Fresnel zone should be clear. The ray runs from aerial top to aerial top.

### Limits

- **Terrain only**: no buildings, trees or masts. A wood or a row of houses can block a path
  this calls clear.
- Narrow ridges read low, and anything narrower than a terrain cell is missing.
- **A blocked path may still work and a clear one may not**: diffraction, reflection and
  weather are not modelled.
- Where terrain is missing, no verdict is given.

## Estimated radio range from a point

Press and hold the map and choose **Estimated radio range from here**: where a radio there
would reach, shaded by strength, a dashed magenta circle at the usual reach, grey rings at 10, 25,
50 and 100 km out to the first beyond the furthest reach (each with its distance written along
it wherever it is on screen), and the card's usual and furthest
distances ("Usually reaches about 4 km; furthest 31 km to the north-east"). The usual reach is
how far out at least half of all directions are still within reach; the furthest is one
direction, often a single hilltop. With **Line of sight only** the circle is the typical range,
as it was: the middle of the furthest ground in sight over every direction. While repeaters'
ranges are on the map as well, only the point's range is shaded, so that its colours mean what
its key says; the repeaters' are left as their edges and dashed circles, and each circle is
labelled with whose it is ("GB3XX: usual reach 8 km", "From here: usual reach 4 km"), the grey
rings' distances too ("GB3XX: 10 km"); the ranges' key shows their edges, not the colours. A
printed page does the same. The card is two lines, the radio and the answer in a few words, so the map stays
clear; **Show the details** opens it out. Under **Heights and details** choose the **Radio**,
and set your aerial's height and the other station's (handheld, car, roof). **Why this shape:
look along one direction** shows the ground along any bearing.

The sea is taken at sea level: where the terrain gives a height below 0 m (some terrain
holds the sea floor), the range and the reach read it as 0 m. Land below sea level, such
as a polder or the shore of the Dead Sea, is read as at sea level too.

Where repeaters are held, the opened card counts those inside the range, "4 repeaters inside
this range", and lists them when pressed: callsign (a link to its page), the frequency to
listen on, distance and bearing from the point and, with a radio chosen, how strong the reach
is there. It is the range already on the map, read at each repeater's listed position; nothing
more is worked out, and those listed as off air are left out. The range is for the other
station chosen (a handheld unless you say otherwise), not for a repeater's higher and better
aerial, and it takes no account of the band a repeater is on, so the count is cautious: one
just outside may still be worked. At most the nearest 600 are checked, and the card says when
more were not.

### The radio

The **Radio** drop-down offers **Line of sight only** and five radios; a 2 m handheld unless
you choose another, and the choice is remembered on this device. Under it, one line says what
is assumed of the radio. Both ends are taken to be the same kind of set, held at the head by a
person standing.

| Radio | Frequency | Power leaving the set as held | Receiving aerial | Weakest usable signal | May lose, before outside noise |
| --- | --- | --- | --- | --- | --- |
| 2 m handheld | 145 MHz | 5 W, 27.8 dBm after the aerial | −9.2 dBi | −121 dBm | 139.6 dB |
| 70 cm handheld | 433 MHz | 5 W, 33.0 dBm | −4.0 dBi | −121 dBm | 150.0 dB |
| PMR446 | 446 MHz | 500 mW radiated, 26.2 dBm | −4.0 dBi | −119 dBm | 141.2 dB |
| CB | 27 MHz | 4 W, 23.1 dBm | −12.9 dBi | −113 dBm | 123.2 dB |
| Meshtastic (868 MHz) | 868 MHz | 22 dBm, 19 dBm | −3 dBi | −130 dBm | 146 dB |

Where the figures come from:

- **The aerials.** A handheld's short aerial against the head is a poor aerial. TIA TSB-88.1-D
  (Annex D, Table D5) gives the median loss, against a half-wave dipole, of a portable held at
  head level: 11.3 dB for a helical aerial at 150 MHz and 6.1 dB at 450 MHz, which are −9.2 and
  −4.0 dBi. Its default for 30 to 50 MHz, −15 dBd (−12.9 dBi), is the only figure found near CB's
  27 MHz. On a belt TSB-88 gives 10 dB or more worse again: the presets are for a set held up to
  talk.
- **The weakest usable signal.** Makers give 0.2 µV for 12 dB SINAD (−121 dBm) for amateur
  handhelds, speech that can be followed with effort, and 0.18 to 0.35 µV for PMR446 sets.
  Semtech's SX1276 data sheet gives −130 dBm at spreading factor 11 in 250 kHz, Meshtastic's Long
  Fast.
- **PMR446.** The law's 500 mW is power radiated from the set's fixed aerial, measured with
  nobody holding it, so on sending only the body's part of the loss comes off (3 dB, an
  assumption).
- **Assumed, with no source found:** CB's −113 dBm (0.5 µV); a Meshtastic node's −3 dBi at each
  end (a small whip, not held at the head); every receiver's own noise, 7 dB above thermal (6 dB
  for the LoRa node).
- **Noise from outside.** ITU-R P.372 gives the man-made noise of the country, of housing and
  of a town. It is added to the receiver's own as powers, by the kind of ground the listening
  set stands on. A handheld's lossy aerial hears little of it (under 1.5 dB even in a town);
  CB loses 8 dB to it on a farm and 17 dB in a town, which is why CB is the roughest of these.

Before this, the presets assumed far better aerials. What each radio may lose, then and now, in
dB in open country at the median, the country's noise counted (so a little under the table's
last column, and 8 dB under it for CB): 2 m handheld 144 then, 139.3 now; 70 cm 150 and 149.7;
PMR446 142 and 140.9; CB 127 and 114.9; Meshtastic 148 and 146.0. A further 2.4 to 2.5 dB now
comes off for 9 places in 10, below. So every reach is shorter than it was, the 2 m handheld's
and CB's most. The figures are kept together in
`packages/shared/src/radio-reach.ts`.

With a radio chosen, the ground within reach is coloured by how far the signal is above the
weakest the set can use, along a ramp from violet for the weakest through blue, cyan, green
and yellow to orange and red for the strongest (the owner's choice, after a propagation plot
they use). The colours run smoothly into one another; one colour every 5 dB, from nothing to
30 dB and more. The key under the answer is a bar of the same colours, weakest at the left,
with each strength named where it begins:

- **Weak** (violet and blue, from just above the weakest): may be scratchy; a few steps can
  lose it.
- **Good** (cyan and green, from 10 dB above it): should be clear.
- **Strong** (yellow, orange and red, from 20 dB): clear, with room to spare.

Ground left clear is out of reach. A faint grey hairline is drawn round the outside of the
reach, not round each strength, so that it does not fight the colours.

A ramp of many colours is hard to read with some colour blindness: cyan and green, and violet
and blue, can look much alike. The colours are never the only way to tell: the key names the
strengths in words, the card gives the share of the ground within reach and at good or
strong, and **Why this shape** says the strength in words wherever you look along one
direction.

In the **Night (red)** map style the reach keeps the style's one red, graded by depth instead
(strong deepest, weak lightest), and the key's bar is the same red at the same depths. On a
printed map the reach is drawn with the light map's colours, whatever the screen shows.

What is counted: the radio's frequency and power, the aerials as they are on a person, the
weakest signal the set can use over the noise where it is heard, the shape of the ground
between on an Earth of 4/3 radius, and the houses, works and woods the installed map shows. A
signal bends over a ridge and is still heard behind it, weaker, so the reach goes beyond the
ground in sight. What is not: single buildings and trees, streets that carry a signal along
them, reflections, the weather, the quick fading within a few steps, the pattern of the aerial,
being indoors or in a car, and a radio worn on a belt. The method is the ITU's for this kind of
estimate: ITU-R P.1812-8 (Bullington's diffraction over the terrain and what stands on it, and
the smooth-Earth part that matters with low aerials), with both aerials at their own heights.

#### What the shading promises

The shading is where the radio should get through at **about 9 places in 10**. A signal varies
from one spot to the next by more than any map knows, so the edge of the reach is drawn where
the weakest usable signal still arrives at nine spots in ten, not at half of them as it was
before. About one place in ten inside the shading will be worse, and some places outside it
will work. The card says so beside the answer.

The allowance is 1.28 standard deviations of that variation, by ITU-R P.1812-8's own figure for
its own method (its equation 64, for a square 100 m across): about 1.9 dB of deviation, so 2.4
to 2.5 dB on every band and every path. The 7 dB that ITU-R P.1411-13 gives for its
measurements between low aerials in towns is not used: much of that is the difference between
one street and the next, which the map's own buildings on each path already account for, and
among buildings the estimate is already on the cautious side of those measurements (below).
P.1812 makes the spread less for an aerial above the roofs; that is not applied. The strengths
keep their steps: good is 10 dB above weak, strong 20 dB.

#### Surroundings

With a radio chosen, **Surroundings** (under the radio) says where the reach takes what stands
on the ground from:

- **From the map** (the default). The installed map knows where houses, shops and works, and
  woods are. They are read along every path and at both ends. Where it draws nothing at all,
  what is round the spot decides (below).
- **Open ground**, **Houses or trees** or **Town**: that one kind everywhere, your own end
  included, whatever the map shows.

| The map's land use | Taken as | Height |
| --- | --- | --- |
| residential; school, university, college, hospital grounds | houses | 10 m |
| commercial, retail, industrial | town | 15 m |
| wood, forest | trees | 15 m |
| park, garden, grass, golf course, pitch, cemetery, aerodrome, railway; fields, meadow, heath, scrub, wetland, beach; water | open | 0 m |
| nothing drawn there at all | houses or open, by what is round it (below) | 10 m or 0 m |

The heights are ITU-R P.1812-8's (Table 2: suburban 10 m, urban or trees 15 m). A park inside a
town is open, and a wood inside a park is trees. Ground the map calls a nature reserve, a
national park or a military area is left as whatever else is drawn there, since those say who
looks after the ground and not what stands on it. Single buildings do not count on their own: a
farmhouse on a moor is open ground.

**Ground with nothing drawn on it.** Much of a town has no land use on the map. The roads
between the houses never have, and in the middle of a city, where every building is drawn, the
block the buildings stand in often has none either. On the map of one dense inner city a third
of the ground within 1.5 km had nothing drawn on it, the point asked about (in a street of
houses) among it; the range then took all of that as open, and reached too far. Such ground is
now taken as houses, 10 m, in three cases:

- where the map's own coarse picture of land cover (in its far-out zooms, made from satellite
  pictures) has it inside a **built-up area**. Only large towns and cities have one, and its
  edge is rough by a kilometre or so;
- where **at least half of the ground within 150 m** is drawn as houses, shops or works. That
  is the roads inside any town or village, and a gap among the houses up to about 150 m across;
- where **at least a third of the ground within 150 m is under the map's buildings**, or as
  much between the two (a cell under a building counts as one and a half of houses by land
  use). That is a small town of which only the buildings are mapped, and a block with only its
  buildings drawn in a town. The map carries buildings in its closer zooms only, those close
  together merged into one shape, so this reaches the ground read to 25 km and not beyond, and
  a map downloaded only to "Roads and towns" has none. Houses on both sides of a country road,
  merged across it, stay open up to a band about 75 m wide, as does a farmyard.

Everywhere else it is open, as before. Ground the map draws as open (a park, a field, a river
or any other water) is never filled in, whatever is round it, and nothing is ever filled in as
woods. A village does not grow: ground just outside its edge has less than half of its
surroundings built on. Over 320 km² of villages and country on the same map the houses grew by
3%: the roads and the nooks inside the villages. In the inner city the share of ground taken as houses within
1.5 km went from 39% to 70%, and within 25 km from 40% to 53%.

This is a judgement, not a reading: the map does not say what stands on ground nobody has
labelled. It will be wrong where a built-up area holds unlabelled open ground (a car park, a
wharf, waste ground: taken as houses); where a town centre's shops have no land use (taken as
houses of 10 m, not a town's 15 m); in a block with nothing drawn on it at all, not even its
buildings, which stays open where it is wider than 150 m; and at the edge of a town of
buildings alone, where up to 100 m (most at its corners) stays open, and beyond 25 km, where
such a town is open. The last 100 m of a street running out of a town stays open too. The map's coarse land cover also has forest; it is not used, because on the map measured
it lay over half of all the ground, houses included.

Along the path, the height is added to the ground the signal must clear, at every point between
the two aerials, as ITU-R P.1812-8 has it (its section 3.2.1). Both aerials stay at their own
heights. So a handheld at 1.5 m among 10 m houses has to get its signal over the nearest of
them, and that is where most of the loss among buildings comes from: over 2 km of flat ground,
houses at one end cost 16 dB on 2 m, 21 dB on 70 cm and 25 dB at 868 MHz more than bare ground
(a town or a wood 4 dB more), and houses at both ends 29, 34 and 38 dB. No path loses less than
it would over bare ground.

**How near the nearest roof is** is a figure Outpost has chosen, not one the Recommendation
gives: 50 m, at both ends. Nothing nearer an aerial than that is counted, and an aerial that
stands among buildings or trees is taken to have some at just that distance, however far apart
the ground happens to be read. P.1812-8 puts the clutter one step of its profile from each
aerial and asks only that the step be "no less than the order of 30 m"; 50 m is the step this
range itself reads the ground at from 2 to 25 km. It was chosen against the published
measurements below: at 27 m (a street's width) every path with an end among buildings loses 3
to 5 dB more at that end, which is further from them over all.

A repeater's aerial is at the height its list gives, and what the map shows from 50 m out counts
against it as against any other. One 10 m up or more is not said to be "among houses", and is
taken to hear the country's noise, not a town's.

The card says where the surroundings came from: "Buildings and woods are counted where the
installed map shows them; your aerial is among houses", or "Worked out with a town's buildings
everywhere, as chosen". Where no map is installed, and on a phone working a range out away from
its Outpost (it keeps terrain but not the map's land use), the reach is over open ground and the
card says so: "No map is held for here, so buildings and trees are not counted: among them it
reaches less far".

The choice is remembered with the radio. A choice of houses or town made before the map could be
read is kept; open ground, which everyone had who chose nothing, becomes **From the map**. A
shared link carries a choice made by hand (`surroundings=urban`, or `surroundings=open`); a link
without it takes the surroundings from the map where it is opened. The printed map's note and
the GPX and KML description say where the surroundings came from. A repeater's card and the
household book's last step offer the same choice
([household-book.md](household-book.md#repeaters-near-your-places)).

#### How close it is

Nobody has yet measured signals against these estimates, so the check is against published
models that were fitted to measurements, over made-up flat ground (the tests are
`packages/shared/src/radio-reach-validation.test.ts`). The difference is this model's loss less
the reference's: positive means this model is the more cautious.

| Compared with | Where | Difference |
| --- | --- | --- |
| Plane-earth loss, open flat ground | 145 and 433 MHz, aerials 1.5 to 30 m, 1 to 10 km | −2.8 to +1.5 dB |
| | the same at 20 km | +1.2 to +4.1 dB: past the horizon, which plane earth does not know |
| ITU-R P.1411-13 section 4.3.1, two handhelds among buildings, 100 m to 3 km | 868 MHz, town | +1.4 to +6.1 dB |
| | 868 MHz, houses | +4.1 to +8.9 dB |
| | 433 MHz, town | +9.2 to +16.2 dB |
| | 433 MHz, houses | +12.0 to +18.9 dB |
| Okumura-Hata, a mast to a handheld in a town, 1 to 20 km | 450 and 900 MHz, mast 30, 100 or 200 m | −5.9 to +5.8 dB |
| | 150 MHz | −0.1 to +9.7 dB |
| Okumura-Hata, the same in a suburb | mast 30 m, 150 to 900 MHz | −0.1 to +7.9 dB |
| | mast 100 m | +2.4 to +10.4 dB |
| | mast 200 m, from 2 km | +3.5 to +12.1 dB |
| | mast 200 m, at 1 km | −8.9 to −2.9 dB |
| Okumura-Hata, open country | 450 and 900 MHz, 1 to 20 km | −9.8 to +5.0 dB |
| | 150 MHz | +0.9 to +14.2 dB |

Read plainly:

- **From a mast into a town or a suburb** it is within about 8 dB at 450 and 900 MHz in a town
  and from a 30 m mast anywhere, and the difference stays put as the distance grows (it moves by
  under 6 dB between 2 and 20 km). 8 dB is most of one step of strength. This is how a repeater
  is reached.
- **Between two handhelds among buildings** it is cautious: close at 868 MHz (Meshtastic), and
  9 to 19 dB more loss than was measured at 433 MHz. The measurements' loss rises faster with
  frequency than getting over one roof at each end does, because some of a real signal comes
  along the streets and between the houses, and more of it the longer the wave. Nothing read
  gives a way to count that over a map. So for 70 cm and PMR446 handhelds among buildings, and
  very likely 2 m, the reach drawn is short of the truth: 12 dB is about half the distance.
- **Where it is the more generous**: a suburb 1 km from a very tall mast (up to 9 dB), a town at
  900 MHz from a 30 m mast (up to 6 dB), and open country at 900 MHz (up to 10 dB against Hata's
  open-country figures).
- At 150 MHz Hata's own figures are low, below plane earth itself over open country, so the
  larger differences there are partly between the references.
- CB is rougher than any of this: 27 MHz is below the range of every one of these
  recommendations.

With the nearest roof at 27 m in place of 50 m, the figures between handhelds are all 5.4 dB
higher (+6.8 to +24.3 dB), and those from a mast 3 to 5 dB higher from 30 m and up to +15 dB
from 200 m.

An earlier method (aerials taken up to roof height, with ITU-R P.2108's loss from there down to
them) agreed with the measurements between handhelds at 1 km but lost too little with distance:
by 3 km it was 10 dB too generous between handhelds, and from a 30 m mast across 20 km of town,
17 dB. It was given up for this one, which is cautious where it is wrong.

What stands on the ground costs the same whether the ground is read every 10, 50 or 250 m.

**Why this shape** stays line of sight; where the place looked at is out of sight but within
the reach, it says so ("Out of sight, but a 2 m handheld should still reach here: weak").
**Line of sight only** shades only the ground in strict line of sight, as the range did
before radios could be chosen, and says so.

A shared link or QR code carries the radio (`radio=vhf`); a link made before radios could be
chosen has none and opens as line of sight only. The printed map's **Estimated radio range**
draws what the screen draws, graded the same way, with a note naming the radio. The GPX and
KML files hold the ground within reach at weak or better, not graded, and say which radio;
with line of sight only, the ground in sight, as before. A server older than this change
answers line of sight only, and the card says so.

### How quickly

A new point takes longer than another height at the same one, since the ground is read out to
100 km (about 0.6 s on a laptop; 2.3 s on a Raspberry Pi 5, and a quarter of a second for
another height there, measured before the surroundings were read from the map). Reading the
map's land use adds about two thirds of a second on a laptop the first time a district is asked
about (0.64 s; 0.42 s before ground with nothing drawn on it was settled; reading the
buildings as well added about a fifth on made-up tiles),
and the sums with buildings in them take about twice as long as over bare ground (0.35 to 0.65 s
on a laptop against 0.2 to 0.3 s); neither has been timed on a Raspberry Pi yet.
A bar on the card fills as it goes, and the range is drawn out to 25 km first, then
50 km, then all of it. Other heights, or another radio, at the same point come back quickly: the ground is kept.
While they are worked out, the last answer stays on the map, faded. Heights are asked for once
you stop changing them. It works the same way as a repeater's
[estimated range](radio.md#the-estimated-range). In the
**Night (red)** map style the shading, its edge and the circles are drawn in reds, the
typical-range circle the brightest.

## Repeaters on the map

**Repeaters** draws the repeaters you hold ([radio.md](radio.md#repeaters)); Outpost has none
until you add them. Each is drawn by the shape of its band (a circle for 2 m, a square for
70 cm, a triangle for 6 m and 10 m, a diamond for 23 cm and up; hollow if listed as not
operational), with its callsign and frequency as you zoom in; many are counted in discs.
Press one for its card: frequencies, access, distance and bearing from where you are (when
followed) or else from Home,
**Check line of sight** and **Estimated range** (up to eight at once). On 2 m and 70 cm the
estimated range is a handheld's reach into the repeater, coloured along the same ramp as a
point's reach; with several on, one picture with the strongest at each place. Other bands,
and **Line of sight only**, shade the ground in sight of its aerial
([radio.md](radio.md#the-estimated-range)). Repeaters with no position are not drawn.
