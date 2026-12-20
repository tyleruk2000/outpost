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
point-range tool, or Line of sight only, plus the surroundings at the relay. Both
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
would reach, shaded green, a dashed magenta circle at the typical range, grey rings at 10, 25,
50 and 100 km out to the first beyond the furthest reach, and the card's typical and furthest
distances. The card is two lines, the radio and the answer in a few words, so the map stays
clear; **Show the details** opens it out. Under **Heights and details** choose the **Radio**,
and set your aerial's height and the other station's (handheld, car, roof). **Why this shape:
look along one direction** shows the ground along any bearing.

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
is assumed of the radio. Both ends are taken to be the same kind of set.

| Radio | Frequency | Assumed |
| --- | --- | --- |
| 2 m handheld | 145 MHz | 5 W, its own short aerial |
| 70 cm handheld | 433 MHz | 5 W, its own short aerial |
| PMR446 | 446 MHz | half a watt, licence-free |
| CB | 27 MHz | 4 W, a short aerial, noisy band |
| Meshtastic (868 MHz) | 868 MHz | a small LoRa node, slow but sensitive |

These are a typical set's figures, not your set's; they are kept together in
`packages/shared/src/radio-reach.ts` and may be tuned.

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

What is counted: the radio's frequency and power, its aerial and the weakest signal it can
use, and the shape of the ground between, on an Earth of 4/3 radius: a signal bends over a
ridge and is still heard behind it, weaker, so the reach goes beyond the ground in sight. What
is not: woods, buildings and other clutter, reflections, the weather, fading, the pattern of
the aerial, a poor aerial or a body in the way. It is an estimate over bare ground from the
radio's usual figures; ground in sight is the surest part, and reach over a ridge is a
calculation. The strengths follow ITU-R P.526 (Bullington) and have not yet been checked
against signals measured in the field.

#### Surroundings

With a radio chosen, **Surroundings** (under the radio) says what stands round the other radio:
**Open ground** (the default, so figures from before do not change), **Houses or trees** or
**Town**. The reach above is worked out over bare ground: the diffraction model counts the
shape of the ground but not buildings or trees, so in a town it reads too strong (checked
against Longley-Rice on 56 real paths, the path loss agrees on average, mean -0.6 dB, but
neither counts clutter). Choosing houses or trees, or a town, takes an allowance off every
margin before the strengths, shares, typical and furthest range are worked out, so the reach
never grows. The card's line of assumptions says how much ("Allows 11 dB for houses or trees
round the other radio (ITU-R P.2108)").

The allowance is ITU-R P.2108-1 section 3.1, the height-gain terminal correction, taken once at
the other radio's end (at its height above the ground, not at your aerial), with a street 27 m
wide and clutter 10 m high for houses or trees and 15 m for a town. At or above the clutter's
height nothing is taken. For a handheld at 1.5 m that is about 11 dB (houses or trees) and 15 dB
(town) on 2 m, and 16 and 19 dB on 70 cm. The recommendation starts at 30 MHz; CB at 27 MHz is
given the same sum, so for CB it is rougher still. It is one figure for the whole map, chosen
by you: it is not read from the map's land cover, and a reach that crosses town and moor alike
is given the same allowance throughout. Open ground allows nothing: the ground itself is
already counted.

The choice is remembered with the radio, carried in a shared link (`surroundings=urban`; a link
without it is open ground), said in the printed map's note and in the GPX and KML description.
A repeater's card offers the same choice when it shows a handheld's reach, for what stands
round the handheld. The household book offers it too, on its last step, for every 2 m and
70 cm repeater in the book (`surroundings` is sent with each reach, and nothing for open
ground, so a book on open ground is as it was); the caption under each repeater map and
the note under the first table say which was chosen and the allowance on each band, and
line of sight on other bands and the radio horizon take none
([household-book.md](household-book.md#repeaters-near-your-places)).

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
another height there).
A bar on the card fills as it goes, and the range is drawn out to 25 km first, then
50 km, then all of it. Other heights, or another radio, at the same point come back quickly: the ground is kept.
While they are worked out, the last answer stays on the map, faded. Heights are asked for once
you stop changing them. It works the same way as a repeater's
[estimated range](radio.md#the-estimated-range), which is line of sight only. In the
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
