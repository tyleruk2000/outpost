# Maps redesign: bar, map, sheet

The owner chose this model on 24 November 2026 (issue `outpost-9an2`). Part 0 and part 1
(Directions on a phone, commit `62422ff`) are built. The first design document lived in a
session's scratch folder and was lost; this one was rebuilt on 28 November 2026 from part
1's code and the titles of parts 2 to 5, and is the reference from here on. Where it says
"ruling", the rebuild had to decide something the lost document may have said differently.

## The model

A phone screen on Maps is always three things and nothing else:

- **A bar** across the top. While browsing it is the search bar. While a task is in hand
  (Directions, Measure, Draw, a place being edited, Print…) it is that task's bar in the
  spine's colour, with a way out on its leading edge and the task's name or its fields.
- **The map**, with as little on it as possible.
- **A sheet** at the foot. While browsing it is the Maps list. With a thing picked it is
  that thing's card. With a task in hand it is the task's sheet.

Rules that follow, and bind every part:

1. One bar at a time. Search bar on top means the app's bottom bar is there; a task's bar
   on top means the bottom bar is put away (DESIGN.md, Layout).
2. Nothing with suggestions is typed in a sheet. A field that suggests is in the bar, at
   the top, with its rows under it (DESIGN.md, Motion). Plain fields (a name, a note) may
   be in a sheet.
3. One card for every thing. Whatever is picked — on the map, from a list, from search,
   from Nearest, from a link — shows the same kind of card in the sheet's place: its name,
   one line saying what it is, one primary action, at most three more, and Close.
4. A task hides what is not the task: the search, the Tools and Layers buttons, cards of
   other things. Presses on the map belong to the task.
5. Targets are 44 px or more; rows in a sheet's list are 56 px. Everything works at 320 px
   wide and at the largest text size, in both themes. Tokens only.
6. Every state has words: loading, nothing yet, failed.

## Part 2 — browsing (`outpost-5dsr`)

Phone only (`!isDesktop`); wide screens change in part 4.

### The bar
- The search box stays where it is and gains a **Layers** button at its trailing edge,
  outside the field, the same height (icon and the word "Layers"; the word is dropped
  below 360 px wide, the accessible name stays).
- Search results are rows under the bar as now. Ruling: saved places and saved routes
  that match are listed first, nearest to the centre of the map first.

### The map
- The column of tools goes. In its place, top right under the bar: **Where I am**, **North
  up** (only when turned), and a **Tools** button with its name under the icon, where More
  was. While a track is being recorded its card shows as now.
- The readout, scale and credits stay where they are.

### The Layers sheet
Opened by the Layers button; a sheet from the foot (a dialog, per DESIGN.md), full height
available, closing with Done, Escape or a drag down. One scrolling list in this order:
1. **Map style** — the style choices.
2. **Shown on the map** — every `mapTools()` entry with `layer: true` as a switch row with
   its name (hill shading, contours, satellite imagery, road numbers, grids, grey line,
   repeaters, magnetic north…). Unavailable ones say why, as More does now.
3. **Things on the map** — what the Layers tab holds today: heard on the radio,
   satellites, and the reference layers panel with its switches. "Find in the reference
   layers" stays as it is until part 3.
4. A row **Offline maps** leading to what the Offline tab holds today, shown as a page
   inside this sheet with a "← Layers" head.

### The Tools sheet
Opened by the Tools button; same kind of sheet. A list of named 56 px rows, icon then
name then one line saying what it does: every `mapTools()` entry that is not a layer and
not Where I am / North up (Measure a distance, Draw a route, Save a place, Record a track,
Line of sight, Find where you are from bearings, Print or save as PDF), then **Reachable
from here**, **Sun times here** and **Estimated radio range** (acting on the centre of the
map, as the context menu's do on a point). Choosing a row closes the sheet and takes the
tool up exactly as the column did. The More menu component is retired on phones.

### The sheet while browsing: the Maps list
The tab row goes. The lowered sheet's first row keeps the handle, **Nearest** and
**Directions**. Raised, the sheet is one list:
- **Places** with the count ›, **Routes** with the count ›, **Sun** ›.
- Under them, favourite places (starred), nearest first, as rows that open the place's
  card. Nothing starred: nothing shown.
Each of the three rows opens what its tab held, as a page in the sheet with a "← Maps"
head on its first line (the pattern the place form's "← Places" already uses). Layers and
Offline are no longer here; they are behind the Layers button. `?tab=` links keep working:
`places`, `routes` and `sun` open that page; `layers` and `offline` open the Layers sheet
(at Offline maps for `offline`). The stored panel tab is read the same way.

### One card for every thing
New cards, all on `MapCard`, joining the existing chain in `handCard`:
- **A saved place** (pressed on the map, chosen from Places, search, Nearest, a link):
  name with its icon and colour; one line (the note's first line, else coordinates) and
  how far from where the device is or from home; **Directions** (primary), **Edit**,
  **Move**, favourite star, Close. Edit opens today's form. The form no longer opens on a
  press.
- **A saved route (a track)**: name; length and climb if known; **Show all of it**
  (primary), **Details** (today's RouteDetail page), Close.
- **A saved road route**: name; ends and distance; **Plan it again** (primary, into
  Directions), **Details**, Close.
- The found-place card, layer record, repeater, heard and the rest keep their content;
  check each has the same order (name, what it is, primary, others, Close) and fix those
  that differ.
- Nearest stays a dialog for choosing; choosing a row closes it and shows that thing's
  card.

### Directions
- While Directions is in hand on a phone the Tools button and the Layers button are
  hidden; Where I am and North up stay.
- Presses on the map during Directions do not open cards or forms. (Pressing to move the
  cross is part 5.)

### Tests and docs
Unit tests for the Maps list, the Layers and Tools sheets and each new card. E2E: update
every phone spec that used tabs, the column or More to the new places; add a spec walking
bar → Layers → each group, Tools → each tool taken up, each kind of card, at 320 and 390,
both themes, largest text. Rewrite the opening of `docs/maps.md` and the quick start for
the new model; update DESIGN.md's Layout lines if they name the tab row or the column.

### Rulings made while building part 2
- **Wide screens too:** the order every card keeps (name, what it is, primary, others,
  Close) and search listing your own places and routes first, nearest the centre first,
  apply on wide screens as well. The cards of picked things (a saved place, a route, a
  saved road route) are the phone's: on a wide screen a saved place opens in its form and
  a route in the panel, as before; a screen that widens with a card open opens it that way.
- A stored `layers` or `offline` tab opens the Maps list: a dialog never opens by itself.
  Links (`?tab=layers`, `?tab=offline`) still open the Layers sheet.
- The Layers sheet's map style rows give names only.
- Favourites, and a place card's distance, are measured from where the device is (while it
  is followed and its position is under five minutes old), else from home.
- The Routes count includes saved road routes; where those cannot be read it is the tracks'
  count with "+".
- A typed coordinate stays first in search, ahead of your own places and routes.
- Draw an area (Layers → Offline maps) closes the Layers sheet and shows a card in the
  sheet's place while the area is drawn on the map.
- In little room while browsing, Where I am and North up give way (first to a row, last out
  of sight); Tools never does. During a task they stay whatever the room.
- Saving a place changed through Edit on its card brings the card back; its form's way
  back does too. Places and Routes chosen from the Maps list open with the sheet's whole
  height; closing a card picked from a raised page puts the sheet back as it was.

## Part 3 — tasks on the bar and sheet (`outpost-yzdg`)

Each of these becomes a task with its own bar (spine colour, ✕ leading, the bottom bar put
away) and its own sheet, built the way Directions was: one hook owning the state, a bar
component, a sheet component.

| Task | Bar | Sheet |
|---|---|---|
| Save a place / edit a place | "Save a place" or the place's name; **Save** trailing | Name, note, colour, icon, the rest behind "More"; Delete for a saved one. Moving it is choosing on the map with the cross. |
| Find a route (online) | A search field with its rows under it; "This map view / Anywhere" | Results as cards; says plainly that it asks the internet. |
| Find in layers | A search field with rows under it, nearest first | The chosen record's card. Reached from the Layers sheet and from the search bar's results as a last row "Find in layers: …". |
| Offline: Where? | "Keep a map of…" with a search field (country, region, town) and rows | The choices now on step 1 (Where the map is now, Home, Draw an area, The whole world, Import a file) and then the existing steps. |
| Measure | "Measure" and the running total | Add centre, Undo, Clear, Save as a route, Check line of sight. |
| Draw a route | The route's name (pressing it renames) and length | Undo, Add centre, Done; details behind a raise. |
| Line of sight | The two ends as rows, like Directions | The answer and the profile. |
| Print | "Print" and the paper size | The print choices; the box on the map. |
| Rename | Anything with a name is renamed by pressing its name in its bar or on its card's Details page: one plain field, Save. |

### What part 3 built

The frame is `features/maps/task/`: `TaskBar` (✕ leading, the title, a line under it, what
finishes the task at the trailing edge; a title that is a thing's name is a button that
renames it, `RenameBar`), `TaskSheet` (as tall as it holds, to seven tenths of the map, or
under half with `low`, or the whole room; it tells the screen its height through
`TaskFrameProvider` and publishes `--sheet-height`), `NameToRename` for a Details page, and
`phoneTaskOf`, which says which task is in hand. Directions uses the same frame. Built on it:
Save a place and a place's Edit and Move (`place/`), Measure (`measure/`), Draw a route
(`draw/`), Line of sight (`radio/sight-task.tsx`), Print (`print/use-print.ts`), and Rename (a
drawn route's name and a saved place's name in their bars; a route's and a saved road route's
name on their Details pages), Find in layers (`find-layers/`) and Offline "Where?" as "Keep a
map of…" (`keep/`; the steps after "Where?" are Add a place's own, `AddMapDataSteps`), and
Find a route (`find-route/find-route-panel.tsx` with `phone`). Every row of the table is built. A bar that is a field with
suggestions is `task/suggest-bar.tsx`: the field in the spine, its rows on the page's surface
straight under the bar, over the map.

### Rulings made while building part 3
- **The sheet's height.** A task that puts a point at the cross (Measure, Draw, Line of sight,
  a place being placed or moved) and the forms and answers of Line of sight, Print and a place
  have a low sheet (under half the map), except a place's form, which shows no cross: it is
  a sheet of the usual height with a handle that raises it to the whole room (overturned on
  review: it had been held low, and Name was out of sight at 320 px with the largest text): at 320 px with the largest text a taller one left the
  cross under the map's credits. What is pressed comes first in each sheet and what explains it
  last, so that what scrolls is the explanation. Directions keeps its own heights.
- **The total is said once.** Measure's running total is in its bar only; its sheet says it to
  a screen reader with the legs, not written twice.
- **Done in Draw a route saves.** With no name yet, the bar becomes the name field first and
  Save there saves the route. A route whose shape is changed is renamed in its bar too
  (overturned on review). Details (the points one by one, the colour) raises the sheet to the
  whole room with "Back to the map".
- **Line of sight's ends** are rows in the bar saying "Choosing" or "Not chosen" while they
  are, their name or locator after; the sheet while one is chosen has "Use this point as A/B"
  and, when moving an end that was chosen, "Keep A where it was".
- **Print's bar** says "Print" and the paper, which way up and the scale ("A4 portrait ·
  1:25,000"); Preview the page stays first in the sheet, not in the bar.
- **A place's sun times** stay one line straight under its name in the sheet (an earlier
  rule, held by the Sun specs), with the favourite flag, the position, "Move with the cross"
  and the QR code behind More. A saved place's name is renamed in the bar as well as in the
  Name field.
- **Moving a place with the cross.** The map is brought round with the cross on the place;
  the place is where the cross is when the map comes to rest after a move the person made (a
  fly to a first fix or a fit made by code does not move it; its pin is put away while it is,
  the cross being the place). This holds for Move on a card and the map's menu, and for "Move
  with the cross" in a place's form. A wide screen keeps the pin to drag.
- **Putting a place away** with ✕ or Escape asks first when anything has changed (Keep editing
  / Discard), as Draw does; with nothing changed it closes at once. A saved place moved shows
  how far, with **Undo move**, which keeps the other changes.
- **Leaving Maps** (Back, a link such as the sun times' Settings → Appearance, a reload) with a
  place changed and not saved asks first, with the app's own question (`LeaveGuard`). A route
  being drawn is not asked about: it is kept in the tab and comes back with Maps.
- **Cancel the move**, with the place moved by the cross: the place's form opens with the move
  in it, not saved, and says so; **Undo move** there puts it back. Nothing moved: put away at
  once. (The simpler of the two ways offered on review; nothing is lost unasked.)
- **Credits in a strip of map.** Where a task's sheet leaves under 240 px of map, the credits
  fold to one word, **Credits**, a press from all of them, so that they lie over nothing the
  task shows.
- **Rows of the words before** stay while a newer answer is on its way, dimmed, inert and
  marked busy, under "Looking…". Where the map is now and Home say that they are being found,
  or could not be, rather than being left out.
- **The keyboard** goes to a task's bar as it is taken up (its field, else its heading), unless
  it is in the task already or on the map; put away, back to what last had it outside the task,
  else Tools. Renaming in a bar gives it back to the name. A measured path handed to Draw is
  named in the bar at once.
- **The keyboard on the screen** (Safari on an iPhone): a task's sheet stands on it and takes
  what is left, as the Maps list does.
- **The coordinates under the cross** step aside during every task, as they did for
  Directions: the map is for the task. Presses on the map during a task belong to it: tools
  that take them (Measure, Draw, Line of sight, Save a place) take them; Directions and a
  place's form take none.
- **The cross** is put away while a task's sheet has the whole room.
- **Keep a map of…** is taken up on Maps (Offline maps in the Layers sheet, the first-use
  card). The Map data screen keeps its Add a place dialog: it is not the map. Draw an area
  hands over to drawing the area on the map, as before; Import a file opens the import on Map
  data. A town found gives two rows, the part of its country and the whole country. Reading
  Geofabrik's list of parts is left on Map data.
- **Find a route's bar has no rows.** Its rows would be suggestions, and a suggestion would
  be a question sent to a server on the internet as letters are typed; nothing is asked until
  Search. The name and "This map view / Anywhere" are in the bar; the sheet says first, in one
  line, that Search asks the internet and which server, then the rest of what it sends, Search,
  and the answers as a list of routes, each opening that route in the sheet with its name in
  the bar. Its state stays in its component, as it is on a wide screen.
- **Rows over the map.** A bar's rows lie over the map, its buttons and its credits, as a
  list dropped from a field does; the audit holds the bar and the rows, not what is under them.
- **Rename on a Details page** is phone only; a wide screen keeps the name field lower on the
  page, as the part's "wide screens keep today's behaviour" asks.

## Part 4 — iPad and desktop (`outpost-kl3k`)

- An iPad held upright (768 to 1023 px) with a coarse pointer gets the phone's bar, map and
  sheet, the sheet as a 24rem panel at the leading edge rather than across the foot.
- Wider screens keep the side panel. Its head is **Directions**: the From and To fields at
  the panel's head, always there, using `useDirections` (planned as soon as both ends are
  known; the old form and its Plan route button retire). The route is edited in place: the
  result is under the fields, not a second page; stops, way of travelling and options
  change it where it is.
- Under Directions the panel is the Maps list of part 2 (no tab row); Layers and Tools are
  named buttons on the map (icon and word), opening popovers with the same lists as the
  phone's sheets. Every map button has its name beside or under it.

### What part 4 built

Which model a screen has is `hooks.ts`: `useIsDesktop` is true for `MAPS_WIDE` (1024 px and
up, or 768 px and up with a mouse or no pointer) and `useSheetAtSide` for the rest from 768 px
(an iPad held upright). The iPad runs the phone's code: the Maps screen marks its root
`data-sheet-side`, and `maps.css` turns the Maps list (`MobileSheet`), a task's sheet
(`TaskSheet`), a card in the sheet's place and the Layers and Tools sheets into a 24rem panel
at the leading edge; the camera's padding, now worked out in `use-map-padding.ts`, keeps that
width clear on the left instead of the sheet's height at the foot. On a wide screen the panel
(`DesktopPanel`) holds `directions/directions-panel.tsx` and, under it, the phone's Maps list
and its pages (`use-phone-browse.tsx`'s `sheetBody`). Directions there uses `useDirections` and
the phone's picker (`picker.tsx`, laid over the panel with `over`) and the parts of the
phone's sheet (`route-sheet.tsx`: `SheetBody` in place, `StepsBody`, `PrintBody`,
`OptionFields`, `ChooseFoot`). The map's buttons are `WideMapButtons` and `NamedMapButton`
(`browse/map-buttons.tsx`); `MapSheet` with a `trigger` is a popover, so `LayersSheet` and
`ToolsSheet` are the same lists on every screen. Retired: `PanelTabs`, the column of icons
(`MapControls`, `MapToolColumn`), `MapMenu` (More), and the old form as a way to plan (its
saved route's page stays, as a saved road route's Details).

### Rulings made while building part 4
- **Which screens are an iPad.** 768 to 1023 px wide with a coarse primary pointer. A tablet
  whose main pointer is a trackpad or a mouse, and any screen from 1024 px, has the wide
  layout; turning an iPad on its side (1180 px) gives it the wide layout too.
- **The panel on an iPad stands on the foot of the map**: it is the phone's sheet narrowed to
  24rem at the leading edge, with its three heights and its handle, not a column the height
  of the screen. The search bar stands over it; Where I am, Tools, the cards and the readout
  are in the map beside it. A card that takes the sheet's place takes it there. With the
  largest text the panel is never more than 55% of the map's width, so that the map, its
  readout and credits keep the rest; a notice above the screen (a wrong clock) takes its room
  from the map, as on a phone, rather than pushing the panel's foot off the screen.
- **The picker of a point** takes the whole screen on an iPad, as on a phone: the keyboard
  covers half of it and the list needs the height. On a wide screen it lies over the panel,
  its field where the rows were. Its rows are not changed (part 5 is changing them).
- **Directions is always at the head** of the wide panel, except while Line of sight has the
  panel, as it had before. Before anything is chosen its rows say "Not chosen"; pressing one
  begins Directions from where the device is or home, as on a phone.
- **In place** there is no Steps or Options button and no step card: the steps and options
  are under the answer, a line pressed picks out its part on the map and in the list, and
  **Whole route** shows it all again. The answer's one-line warning is left out there, the
  steps under it saying it in full. When it was planned and what its time allows for is said
  over the steps, as the old form said it.
- **Save** on a wide screen is the phone's one press under the route's own name. The old form's
  "Name to save it under" is gone; a saved route is renamed on its page in Routes, which keeps
  its Name field on a wide screen (part 3's ruling).
- **Saved road routes** are listed in Routes on every screen; on a wide screen a row opens the
  route's page there (no card, as part 2 ruled for wide screens).
- **The named buttons** are one column at the map's right, 5.5rem wide, Layers and Tools first
  and the zooms last. A wide screen whose map is under 30rem wide (the panel open at 1024 px)
  or too short for the column keeps the phone's furniture and docks cards at the foot, with
  the same named column; there is no More anywhere.
- **Draw an area** from Offline maps in the Layers popover puts the popover away and draws the
  area with its card, as on a phone: a popover goes as the map is pressed.
- **Links and the kept page.** `?tab=places`, `routes` and `sun` open that page under
  Directions; `layers` and `offline` open the Layers popover. A kept `layers` or `offline`
  opens the Maps list, as on a phone; the Maps list is where a first visit opens on every
  screen. Quick search's Directions and a `?tab=routes&road=1` link open Directions with its
  picker asking where to, opening the panel if it was hidden.
- **The old form's code is gone.** `RoadRoutePanel` is now `SavedRoadRoutePage`
  (`road-route/saved-route-page.tsx`), a saved route's page and nothing else; `PointField` went
  with the form, its name for a point kept in `road-route/words.ts`. Its tests of planning, the
  roads and streets a route needs and the sea crossing now drive Directions.
- **One line for each owner.** Directions' route and a saved road route's page or card draw
  their lines apart (`directions/shown-line.ts`): the saved route's while it is open, Directions'
  again once it is closed, so that the map shows what the panel does.
- **Where the streets add-on is not installed** the Directions head says, as the old form did,
  that door to door, walking and cycling come with it, and how to turn it on (or who can).
- **The picker as a dialog.** Over the whole screen it is modal: Tab goes round inside it and
  Escape anywhere puts it away. Over the wide panel it is a non-modal dialog beside the map:
  Escape in it, or a press outside it, puts it away.
- **The phone model by layout, not width.** A `phone:` variant (`styles/base.css`) matches a
  phone and the iPad's `data-sheet-side` alike, for what follows the phone's layout (a card's
  sticky foot, keyboard-only hints, the grey line's key giving way); `maps-wide:` is the rest.
- **The iPad's camera** keeps the panel's width clear only while the panel is at least half
  the map's height; lowered, or a task's low sheet, it keeps its height at the foot instead.
- **Tools in hand.** On a wide screen the Tools button shows the tool in hand by its icon,
  and says it in its name ("Tools: Measure a distance, in hand").

## Part 5 — finishing (`outpost-15yj`)

- **Recent ends**: the last eight ends chosen in Directions, kept on the device, shown in
  the picker before anything is typed, under Where I am and Home; a row can be removed.
- **Rename after save**: Save in Directions keeps its one press; the "Saved as …" line
  gains **Rename**.
- **Back**: opening a task, a card, a page in the sheet or the picker adds a history entry;
  Back (and an edge swipe on iOS) undoes the last of these rather than leaving Maps.
- **Press the map to move the cross**: while choosing on the map, a press moves the map so
  the cross is on the pressed point.
- **Results ranked from the start**: in the picker for To and for stops, saved places and
  found places are ordered by distance from the start once anything is typed (exact name
  matches first).
