# Learning progress

Outpost can hold course archives through Kiwix (Khan Academy, PhET, LibreTexts and
others). Learning progress records where each learner got to, so a child can carry on
tomorrow and a parent can see what has been covered. It relies only on which page is
open, its links, and whether a video on it played to the end, not on any archive's own
markup. What has not been tried is in [testing-status.md](testing-status.md#learning-progress).

## What counts

**Every reference collection counts**: any ZIM archive read in the reader, an
encyclopaedia, a video channel or a manual as much as a course. There is no flag or
category that makes one a course. Books, PDFs, EPUBs, maps and other documents are not
recorded. More reference collections come from **Explore**.

## Who is learning

The reader's bar has a button with the learner's name, or **Who is learning?**. It lists
people with progress and the household's people, **Just me** (one unnamed learner),
**Someone else…**, and **Stop recording on this device**. Two children sharing a tablet
switch in two presses. The choice is remembered on the device.

**Nothing is recorded on a device until someone is chosen there**, nor while recording is
off ("Not recording").

The Library's **Learning** tab asks too, so that this is not missed: on a device where no
one has been chosen it says "Nothing is recorded on this device yet" with a button for each
name on offer, **Just me** and **Someone else…**; with recording off it says so, with
**Record on this device**.

**A name is not proof of anything.** There are no accounts: anyone with the device can
pick any name, and anyone in the house can see and remove everyone's progress.

## What is recorded

For each learner and page: when it was first and last opened, how long it was on screen
while visible, and whether it is done: **marked** (the learner pressed **Done**) or
**watched** (a video on it played at least nine tenths through to the end). Press **Done**
again to undo. A video in a frame of its own, or a player that is not a plain video, is
not seen. Time per day per archive gives "about 2 hours this week"; weeks start Monday.

Progress is written when a page is left, when the tab is hidden, and at most once a
minute otherwise. It is kept by the archive's name without its date, so it carries on
when the archive is updated, and stays when the archive is removed.

**Topics.** Where a topic page is a plain list of links, the Learning view says "2 of 3
done in Fractions": the count is the lessons that page links to, so it can include
links that are not lessons. Where links are drawn by a script, or a page has over 300,
only the pages done are counted.

## Where it is seen

- A collection's page says "Carry on where Sam left off".
- **Library → Learning** shows, for the learner chosen or **Everyone**, each course: where
  they got to, pages opened and done, time this week, and topic lines. Where a video was
  played through, the videos watched are counted apart from the pages marked done ("9
  pages opened · 3 pages marked done · 2 videos watched"), and the paper record says how
  many of the pages done were videos. A page marked done by hand before its video ended
  stays counted as marked, and a video in a frame of its own is not seen, so the count of
  videos is the least there were. **Carry on** opens
  that page and makes that learner the device's. **On paper** makes a PDF
  ([library.md](library.md#learning-progress-on-paper)) of what was done only: courses not
  started are left off it.
- Under **Not started** it lists every other reference collection held, grouped by
  catalogue category in the catalogue's own order and by title inside each, with its
  description and **Not started**. A collection added by hand, or under a category the
  catalogue no longer has, is listed last under **Other collections**. Page counts are
  left off these rows: archive totals can include menus and indexes rather than learning
  material.
  For one learner **Start** opens it in the reader and makes that learner the
  device's, turning recording back on, as **Carry on** does. For **Everyone** the list is
  what no one has opened, once (not once per learner), and **Open** leaves the device's
  learner as it is. Where the device has no learner yet, **Open** first asks **Who is
  learning?** (the names on offer, another name, or **Read without recording**), so a
  collection is never read with nothing recorded and nothing said. A collection on a drive that is not connected is listed without a way
  in. With no reference collection held, the tab points to **Explore**.

Progress is never put in search or sent to a model server.

## Removing it

**Storage → Manage and clean up → Clean up → Learning progress** removes one learner's
progress or everyone's, after asking. Erase everything removes it all. It is in every
backup and goes onto a portable drive, but is not brought back from one.

Limits: 50 learners, 20,000 pages each (the oldest not-done page makes room), names of 40
characters.

## Not done

- EPUB and PDF reading is not tracked per learner (an EPUB remembers its place per
  device). OpenStax books in the Schoolroom pack are library PDFs, not archives.
- Whether an exercise was answered correctly is not known.
