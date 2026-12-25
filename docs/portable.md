# Portable drives

A portable drive is a complete copy of Outpost on a USB stick or external disk. Plug it
into another computer, double-click, and it opens in the browser, with nothing
installed and no internet needed.

## What a drive contains

```
<folder on the drive>/
  Start Outpost.command      launcher for macOS
  Start Outpost.bat          launcher for Windows
  start-outpost.sh           launcher for Linux
  README.txt                 how to start it
  outpost-portable.json      marks a finished drive
  app/                       Outpost itself
  runtime/<platform>/        node, and kiwix-serve where a reader is included
  data/                      the drive's database, attachments and extracted text
  library/                   documents, collections and maps
```

- **Always copied:** notes with attachments and tags, as they are now,
  highlights on pages of reference collections (whether or not the collection is on the
  drive), map markers and tracks, settings,
  the search index (with vectors for search by meaning, if built), and your other
  records: repeaters and the radio planner's plans, log, profiles and predictions, Morse
  progress, power plans, every household with its people (the drive screen names them), supplies, weather places and barometer readings, emergency
  plans, nuclear scenarios, reference layers, network devices, games, and PGP keys (a
  private key only in its passphrase-protected form).
- **Only on a drive you say is encrypted:** the [earlier versions](notes-and-imports.md#earlier-versions)
  of your pages. They hold words you have since deleted from a page, so on any other drive
  they stay at home: see [earlier versions and encrypted drives](#earlier-versions-and-encrypted-drives).
- **Your choice:** all documents or none (with their highlights; books from Calibre with their covers), contacts (on by default), the collections
  and maps you tick, the [routes](#routes-on-a-drive) you tick, and catalogue items, maps and place names not held at home, downloaded straight
  onto the drive ([getting things for the drive only](#getting-things-for-the-drive-only)).
- **Never copied:** the mesh radio set-up and radios heard, the MCP switch, Heard on the
  radio's receivers and what they heard, download history, jobs,
  import and merge records, network shares, [Chat](ai.md#chat) conversations, the
  household board, the setting that shares contacts with phones, the routes you do not
  tick (saved road routes are always copied, with their directions), and walking and cycling.
- The drive's database lists only what was copied, with one location, "This drive", and
  holds no trace of what was left out: the search indexes (and those of places and map
  layers) are built again from what remains before the file is compacted, so a contact,
  document or collection left off leaves not even a word in it. Places, map-layer features
  and country figures read from a collection that is not ticked stay at home with it. It
  also records what every page, document, place and track was when written, so changes
  can be [brought back](#bringing-changes-back-from-a-drive) exactly.

**Outpost does not encrypt a drive.** Anyone who holds it can read what is on it, unless
you have encrypted the drive yourself (BitLocker, FileVault, LUKS, VeraCrypt). Turn **Contacts** off for a drive you will hand on: they are
other people's details. Saved web pages travel with documents; they belong to their
publishers, so think before passing them on. Outpost copies what you tick without
checking licences, and a few catalogue entries may be kept but not passed on: see
[how the catalogue treats licences](sources.md#how-the-catalogue-treats-licences).

If your backups are [protected with a passphrase](storage.md#protecting-backups-with-a-passphrase),
a drive carries the backup key wrapped under that passphrase, as every protected backup file
does, so backups made from the drive are protected too. Choose a strong backup passphrase
and do not use it anywhere else.

### Earlier versions and encrypted drives

A page's earlier versions hold what the page used to say, words you have since deleted
among it. So a drive carries your pages as they are now, and their earlier versions stay
at home, unless you turn on **This drive is encrypted** when you make or update it.

- Outpost cannot tell whether a drive is encrypted, and does not encrypt it: it goes by
  what you say, each time the drive is written. Left off (as it starts), no earlier
  version is on the drive, in its database or anywhere else, and the last step says so.
- Turned on, the earlier versions go with their pages, as they are at home (an encrypted
  page keeps only encrypted versions). Anyone who can unlock the drive can read them.
- **Updating a drive that carried them, without saying it is encrypted, takes them off.**
  The [earlier copy](#updating-a-drive) of the drive's data still holds them, so it is
  removed once the new copy is in place, with any earlier copies before it; the last step
  says so before you write. Keeping the earlier copy is refused in that case. Bring back
  what was written on the drive first.
- Either way, a version saved **on the drive** while you work from it is the drive's own
  and stays on it, and comes home with the drive's changes. Bringing changes back never
  removes a version held at home, whether or not the drive carried any.
- Pictures and files attached to pages travel with the notes as before, whichever version
  uses them.

## Making a drive

The drive's folder must be inside a storage root (in Docker, mounted under `/storage`:
see [storage.md](storage.md#external-usb-drives)). Running from source, build the app
first with `node scripts/build-app.mjs`.

**Storage → Take it with you → Make a portable drive**:

1. **Where.** An empty folder, a new one, or an existing Outpost drive to update.
   Outpost writes only there, and refuses a folder with other files, Outpost's own
   data, or one overlapping a storage location.
2. **What to take.** The kinds of computer to start on, documents or not, contacts or
   not, whether [the drive is encrypted](#earlier-versions-and-encrypted-drives) (only then
   do earlier versions of pages go; the step says in words which it will be), which collections and maps, and which routes. With contacts left off it says so: **plans are
   included as written, with any names and numbers typed into them** (a name or number in
   an emergency plan's own text travels with the plan).
3. **Also get for this drive.** Catalogue items that are not held at home, grouped and
   sized as in Explore, and the maps and place names of countries and areas that are not: see
   [below](#getting-things-for-the-drive-only).
4. **Check and write.** It shows what will be written (whether earlier versions of pages
   go among it), the free space and any warnings.

### Getting things for the drive only

The third step lists Explore's reference collections (ZIM) and files (PDF, EPUB, HTML,
Markdown and others) that this Outpost does not hold, and
[maps](#maps-for-the-drive-only) and [place names](#place-names-for-the-drive-only) of the countries and areas it does not. What you tick is downloaded
straight onto the drive while it is written, and nothing of it is kept here: it works
when home has no room for it at all.

- **Only when you press Write.** Nothing is asked of the internet before then (but for the
  size of a map or of place names, when you press **Check size**); sizes are
  the catalogue's as last refreshed ("about" where only estimated). Downloads go through
  the same fetcher as Explore's (the first request to the catalogue's hosts, each
  redirect only to a public address) and are checked against the catalogue's checksum
  where it gives one, and against what was written to the drive as it arrived. An item
  whose catalogue entry has no checksum is named before you write: it is taken as it
  arrives. See [security.md](security.md#downloads-the-ssrf-guard).
- **Space and file size.** The total is shown and the drive's free space checked before
  writing starts; a size not known until the download starts is said, and checked then.
  No item may be larger than the catalogue says (a tenth more where its size is an
  estimate; with no size, more than the drive can spare): a server that offers or sends
  more is stopped and the part removed. Where the drive is seen to be FAT32, an item of
  4 GB or more is refused before starting; where the format cannot be told, it is a
  warning (Linux says only whether a drive is FAT32; on a Mac an exFAT, APFS or Mac OS
  Extended drive is known to have no such limit, and there is no warning). A drive that fills up anyway says so, and keeps what it held.
- **Where it goes.** Into `library/collections/zim` or `library/collections/files` on
  the drive (maps: [below](#maps-for-the-drive-only)). The partial file (`<name>.part`, with a small `<name>.fetch.json` beside it)
  is on the drive too, never on this computer. A file already on the drive is never
  replaced: the download takes another name. `library/.outpost-fetched.json` lists what
  was got, so a later update knows.
- **On the drive.** Each item is recorded as installed in the drive's database only, with
  its search entry, before the drive's indexes are rebuilt. A reference collection is
  read by the drive's reader; a file becomes a document in the drive's library the first
  time the drive's Outpost starts, which reads its text then.
- **Under Downloads and tasks** the write shows each item as it downloads. It can be
  paused or cancelled; a lost connection is tried again from where it stopped; after a
  restart it carries on. If the drive is pulled out, plug it back in and choose **Try
  again** (or write the drive again): downloads continue from the partial files. The
  write notes which drive it is for (the drive's device, and the marker in its `library`
  folder); tried again with something else at the folder's place, such as the empty
  mount point a drive leaves behind, it stops and writes nothing there. An item
  that still fails is named, with the reason, and the drive is finished without it.
  A partial download of something no longer ticked is removed when the drive is next
  written.
- **Updating** the drive offers the step again, with what was got before ticked and kept
  as it is. Unticked, it stays in `library` but leaves the drive's library index. An
  item got for the drive that you have since got at home too, and tick with the
  collections, is listed once, as copied; where the copy is the very same file (by its
  SHA-256), the earlier download is removed from `collections/zim` or `collections/files`
  so the drive does not hold it twice. A file put at its name since, a different edition,
  or one the drive's Outpost has taken into its documents stays.
- **Bringing changes back** lists these under "Downloaded on the drive", not copied
  unless ticked, like anything downloaded on the drive itself.
- **Licences.** As for copied collections: Outpost gets what you tick without checking
  licences, and names the items whose catalogue entry notes conditions; an item already on
  the drive shows its note in its row too.

#### Routes on a drive

**Routes** on the second step lists the road networks held here (a place's **Routes** under
Offline maps), none ticked. A ticked one is copied into the drive's own data folder
(`data/roads/`), with its record, so the drive plans a drive with no connection, on any
computer. Nothing is downloaded: a network is a file this Outpost built from a place's
source file.

- A network is from a few megabytes to a few hundred; its size is in the row and in the
  total on the last step, with the free-space and FAT32 checks every copied file gets.
- The source file it was built from stays here, and the drive's record says it is not kept:
  to bring a drive's roads up to date, update them here and write the drive again.
- **Updating a drive** that holds a network unchanged here does not write it again: the file
  is moved from the data folder being set aside into the new one, so the drive never holds
  it twice. That is the one thing taken out of the
  [earlier copy](#updating-a-drive) of the drive's data; it is Outpost's own file, built
  from map data, and everything you wrote stays in the earlier copy. A network no longer
  ticked stays in the earlier copy until that is removed.
- One whose file is missing from this computer cannot be ticked, and says to add its routes
  again.
- Routes cannot be **got** for a drive that are not held here: see the table below.
  Walking and cycling does not travel.

#### Maps for the drive only

Under **Maps** on the same step, type the name of a country or area from Outpost's list
of ready-made map areas (`catalog/map-regions.json`) and tick it. Its **map** is got at
the detail Outpost suggests for the area. Under each map ticked is a row for that area's
**hills and heights** ("France: hills and heights"), ticked area by area: take them for
one area and not another. An area whose map is held at home is listed for its hills and
heights alone, where those are not held too (tick its map on the step before, and it is
copied); so is one whose map an earlier write put on the drive.

- **Check size.** A map has no size until the map source is asked: it is cut from one
  very large archive, and how much of that an area takes is read from the archive's own
  index. **Check size** asks, on that press, the source named beside the button
  (`build.protomaps.com` for maps, `download.mapterhorn.com` for hills and heights, or
  the sources set under **Settings → Maps**); it reads the index only, and nothing of the
  map is downloaded. This is the one thing on the step that uses the connection before
  **Write drive**, and only when pressed. The step cannot be left with a map ticked and
  not sized, and the size goes into the total, the free-space check and the FAT32 check
  on the last step like any other. What a source could not size is named with the reason
  and a **Leave it out** beside it, which unticks that one thing (a map's own hills go
  with it) and nothing else, so one area's hills never hold up the rest. Each thing is
  asked about once on a press, however often it was named.
- **When you press Write** the source is asked again, since a newer daily build may have
  been published, and the drive's free space and FAT32's 4 GB limit are checked against
  that answer before anything of the map is written. The map is then cut by the same
  fetcher a map download at home uses (range requests through the guarded client, the
  first only to the source's host), into a file on the drive.
- **Where it goes.** `library/collections/maps/<area>-<build>.pmtiles` and
  `library/collections/terrain/<area>-<build>.pmtiles`. While it is cut, the partial file
  (`<name>.part`) has `<name>.fetch.json` and three working files beside it
  (`<name>.part.plan.json`, `.part.head`, `.part.progress.json`); all are on the drive,
  none on this computer, and all go when the map is whole. Nothing is added to this
  Outpost's database, search index or downloads.
- **Continuing.** A lost connection, a pause, a restart or a pulled drive continues from
  the requests already written, as long as the source still offers the archive the map
  was started from. With a newer daily build published since, the partial is let go and
  the map starts again from that build. The address is always the one the source gives
  now: one written in a file on the drive is never asked for.
- **What is checked.** The map sources publish no checksum, and the last step says so.
  What was written is compared with what the drive gives back, the finished file must
  open as an archive of the right kind of tile, and its bounds and detail are read from
  the file itself. Its SHA-256 as read from the drive is recorded in the drive's database.
- **On the drive** each is recorded as the same download at home would be, so the
  drive's Outpost lists it under **Offline maps**, draws it, and knows which area it is.
  Updating the drive keeps it while it stays ticked; unticked, the file stays in `library`
  and leaves the drive's library index.
- **A part that fails** is named with the reason, and the drive is finished without it.

#### Place names for the drive only

Under **Place names** on the same step: **Towns and cities of the world** (every town of
more than 500 people), and a country's own list, found by typing the country's name
(towns, villages, hills, lakes and landmarks). Both are GeoNames' (CC BY 4.0). Typing
"Great" also finds **Great Britain (OS Open Names)**: Ordnance Survey's list of every road,
village, hill and postcode ([below](#os-open-names-for-a-drive)). A list held
at home is not offered: tick it on the step before, and it is copied with its places.

- **Check size** is the same press as for maps: it asks `download.geonames.org` how large
  each list ticked is (the file's size only; nothing is downloaded), and the step cannot be
  left with a list ticked and not sized.
- **When you press Write** the zip is downloaded to `library/collections/places/` on the
  drive, where home keeps the same, with its partial file and note beside it and nothing on
  this computer. It may be no more than a tenth larger than GeoNames said. GeoNames
  publishes no checksum, and the last step says so: the zip is checked against what was
  written to the drive and read through as place names before the drive lists it. One that
  is not place names is removed and named.
- **Read into the drive's own search.** Once the drive's database has been made, each list
  is read from its zip on the drive into that database, by the same reader that installs
  place names at home, given the drive's database in place of this Outpost's. Nothing is
  added to this Outpost's database, search or downloads. So the drive finds a place by name
  the first time it starts, on any computer, with no connection.
- **Room.** The rows take more of the drive than the zip does. The last step counts up to
  eight times the size of each download for them (an allowance, not a measurement), says
  so, and checks the drive's free space against the total; the room is checked again
  before each list is read.
- **Updating** the drive keeps a list while it stays ticked: the drive's database is made
  afresh, so the list is read again from the zip on the drive, which takes the same few
  minutes and asks no one. The zip is read only if it is still the file that was downloaded
  (by its size and SHA-256); one changed on the drive since is left out of the drive's
  search and named, and the file stays. Unticked, the zip stays in `library` and leaves the
  drive's library index and its search.
- **A list that fails** to download or to be read is named with the reason, and the drive
  is finished without it.

##### OS Open Names for a drive

The same, with what differs for Ordnance Survey's list, as at home
([map-places.md](map-places.md)):

- **Check size** asks Ordnance Survey's Downloads API (`api.os.uk`) for the current
  edition and its size, and **Write** asks again, for that and the file's MD5: a newer
  edition may have been published.
- The download is held to `api.os.uk` and OS's file store at every redirect, may be no
  larger than OS said, and must match OS's MD5 before it is read through; one that does not
  is removed and named. A partial file of an earlier edition is let go, not continued.
- It goes to `library/collections/places/os-open-names-<edition>.zip`, and is read with its
  streets and numbered roads. At home the October 2026 edition was 103 MB to download and
  519 MB in the database; the last step allows eight times the download.
- The drive lists it as home would, with OS's own attribution statement from the zip.

**What cannot be got for a drive, and why.** Each of these is made at home by reading a
download into this Outpost's own database or data folder, and nothing yet does that for a
drive's. What is held at home travels when ticked on the step before, except where said.

| Kind | Why not | What it would take |
| --- | --- | --- |
| Street names | Read from a country's road file of up to several GB, in a worker thread tied to this Outpost's database. | The street-names reader taking a database to write to, as the two readers of place names do now ([above](#place-names-for-the-drive-only)), and the country's road file fetched for the drive. |
| Nearby places and map layers | The same: features, records and figures are rows read into this Outpost's database, and the population grid is a file in its data folder (which a drive does not carry today, even when copied). | As above, and the population grid carried in the drive's data folder. |
| Routes not held here | A road network is built in three passes from a country file of several GB, as a heavy task that waits for memory, into this Outpost's own data folder and records. Those held here [travel when ticked](#routes-on-a-drive). | The builder writing into a drive's data folder and staged database; the country file downloaded to the drive or to a temporary place here. Add the routes here and tick them instead. |
| Walking and cycling | Needs the Valhalla service, which a drive does not have. | A drive that can run Valhalla. |
| Satellite pictures | A picture is chosen by date and cloud and rendered here from many source files; the step has no way to choose one. It would travel as one file once made. | The chooser in the wizard, and the renderer writing to the drive. |
| A map at another detail, or a box of your own | The step offers each area at the detail Outpost suggests. | Add it under Offline maps and tick it on the step before. |
| Language models | Not in the catalogue. | |

Get these on the drive's own Outpost when it has a connection. Items that ship with
Outpost are not listed: the drive adds them from Explore with no connection.

A drive that holds a map got this way lists it in `library/.outpost-fetched.json` beside
the catalogue items. An Outpost from before this was added does not read that list when
it updates such a drive, and so does not offer to keep what was got for it: update a
drive with the Outpost that made it, or a newer one.

Writing runs as a task under **Downloads and tasks**; you can close the window. An interrupted
write continues where it stopped; `outpost-portable.json` is written last, after every file
copied is flushed to the drive. Eject the drive before unplugging it.

## Which computers it runs on

| Platform | Outpost | Reference collections |
| --- | --- | --- |
| Mac, Apple Silicon or Intel | yes | yes |
| Linux, 64-bit PC or ARM64 (Raspberry Pi 4 and 5, 64-bit) | yes | yes |
| Windows, 64-bit PC or ARM64 | yes | no |

A drive starts only on the platforms ticked. Each adds a Node runtime of about 110 MB,
the official nodejs.org build checked against its published SHA-256 (Linux builds need
glibc). Where collections are included, kiwix-serve 3.8.2 comes from
`download.kiwix.org`, checked only against the MD5 Kiwix publishes; Kiwix has no Windows
build, so a Windows drive cannot open reference collections. Both are cached in
`<data directory>/runtimes/`, so only the first drive for a new kind of computer needs a
connection. Mirrors: `OUTPOST_NODE_DIST_URL`, `OUTPOST_KIWIX_DIST_URL`.

## Starting Outpost from the drive

| System | What to do |
| --- | --- |
| macOS | Double-click **Start Outpost.command**. The first time, right-click it, **Open**, then **Open** again. |
| Windows | Double-click **Start Outpost.bat**. If SmartScreen appears, **More info**, then **Run anyway**. |
| Linux | In a terminal in the folder: `sh start-outpost.sh`. |

A terminal window stays open while Outpost runs and the browser opens
<http://localhost:8080>. If 8080 is taken, it tries the next twenty ports and opens the
one it got (or set `OUTPOST_PORT`). Close the window or press Ctrl+C before unplugging.
Started a second time while it runs, the launcher opens the one already running in the
browser instead of starting another, and its window closes. If the first is still starting
(a slow drive can take a minute), the second waits for it; if it is still not ready, the
second says "Outpost is starting in the other window" and the first opens the browser
when it is ready.

Outpost holds the drive's data folder with a lock the computer keeps for it while it runs.
Keep the drive plugged into the computer that runs it: opened over a network share, the
lock may not be seen by the other computer. If Outpost says another process still holds
the data folder, an Outpost is using it somewhere, perhaps on another computer the drive
is shared with: stop that one. Only when you are sure nothing else uses the drive,
restarting the computer, or unplugging the drive and plugging it in again, clears a lock
left behind.

While Outpost runs from a drive, the Outpost at home will not write a new copy onto it
or read it to bring changes back: it says "Outpost is running from this drive". Stop the
one on the drive first. Only a lock a running Outpost holds counts: anything else named
`instance.lock` in the drive's data folder stops neither, and a new copy sets it aside,
untouched, with the rest of the earlier data folder.
On a computer the drive was not made for, the launcher says so.

Search by meaning works from the drive on every platform with no connection. Settings
travel: a drive set to use an embedding or model server looks for one at the same
address, and says so if none answers.

## Drive formats

| Format | Works on | Notes |
| --- | --- | --- |
| exFAT | macOS, Windows, Linux | Best for a drive that moves between systems. |
| FAT32 | all | No file of 4 GB or more; many collections and maps are. Outpost warns first. |
| NTFS | Windows; read-only on macOS without extra software | |
| APFS | macOS only | |
| ext4 | Linux only | |

## Updating a drive

**Bring back what you wrote on it first**: updating does not. Then make a drive again in
the same folder and confirm **Replace the notes and library index on this drive**. The
app and `data` are replaced; the old `data` is kept as
`data-before-update-<date and time>` (its changes can still be brought back); files
already there are not copied again; collections no longer included are left in
`library` for you to delete.

That earlier copy still holds everything that was on the drive before, contacts and
documents included. Before it starts, the update says so, and offers **Remove the earlier
copy**: ticked when this write leaves off contacts, documents or
[earlier versions of pages](#earlier-versions-and-encrypted-drives) the drive carried, so
that a drive written without them really is without them; unticked otherwise. (For
earlier versions it cannot be unticked: the write is refused until it is ticked, or the
drive is said to be encrypted.) Removing it
also removes any earlier copies before it, and anything written on the drive and not yet
brought back goes with them. The last step of the update lists the earlier copies on the
drive, each with its date and **Remove**. Only folders by exactly that name, which Outpost
made, are ever removed; nothing else on the drive is touched.

## Bringing changes back from a drive

Plug the drive into the computer with your main Outpost: **Storage → Take it with you →
Bring back changes from a drive**. Nothing on the drive is ever changed (Outpost reads a
copy of its database), nothing at home is overwritten without a way back, and nothing
happens until you have read the preview.

1. **Choose the drive's Outpost folder** (inside a storage root). Stop Outpost on the
   drive first.
2. **Check what changed.** A grouped, counted preview. A backup is offered; take it if
   the library matters, as it puts back anything a merge does.
3. **Bring it back.** A job with progress, ending with a record of everything done.

| Group | Unless you choose otherwise |
| --- | --- |
| **Changed on both sides** (or not certain) | **Both kept**: the drive's arrives beside home's, named for where it came from. |
| **New on the drive** (pages with sub-pages and files, documents, places, routes, tracks) | Added. |
| **Changed on the drive** only | Home's copy updated; the old one kept in the record. |
| **Removed on the drive** | **Kept.** Tick each one to remove it. |
| **Downloaded on the drive** (collections, maps) | Not copied; tick to copy. |
| **Cannot be brought back** | Stays on the drive, with the reason. |

Each item can be opened, and conflicts shown side by side. Choose **Keep both**, **Keep
home's** or **Use the drive's** per item or for all; untick new or changed items to
leave them for next time. A removed page goes to the trash with its sub-pages. **A
removed document's file is deleted for good**: the one thing a merge cannot undo. A
document whose file Outpost did not put there (a book used in place in a Calibre folder)
is only forgotten, and its file stays where it is.

**Highlights and earlier versions of pages** made on the drive come with the rest without
being asked about one by one; the preview says how many, and they come even when nothing
else changed. Only ever added to, never removed:

- A highlight made on the drive is added, in a document or on a page of a reference
  collection (the collection need not be installed at home). One in a document that
  stayed on the drive waits for the document.
- A note changed on the drive replaces home's if home's was not changed. Changed on both
  sides, home's is kept and the drive's added under it ("From the drive: …"); if the two
  together pass 2,000 characters home's is kept alone and the record says so.
- A highlight deleted on the drive **stays at home**; one deleted at home is not brought
  back.
- Earlier versions saved on the drive are added to their page's history, also when you
  keep home's text of a page. None held at home is removed, also when the drive carried
  none of them ([a drive not said to be encrypted](#earlier-versions-and-encrypted-drives)). Pictures in an old version that are not at home show as
  missing. An encrypted page takes only encrypted versions.
- The record lists each highlight (not each version); **Undo this merge** takes back the
  highlights and versions it added and puts notes back, unless a note was changed since.
- A drive written before this (it has no record of its highlights) is read by dates:
  highlights made or changed after it was written count as the drive's. A wrong clock on
  the away computer can mislead that; write the drive again to fix it.

What comes across: pages with their tree, tags, dates and links pointed at home's
copies; pictures, files and documents, each checked against its checksum and not copied
twice; places; routes and tracks as GPX would carry them (a drawn route's height profile
is worked out again). **Not brought across:** contacts (export them as vCard on the
drive and bring them in at home: [contacts.md](contacts.md#contacts-that-look-like-one-already-here)),
settings, favourites and order of existing pages, the search index, the drive's trash,
catalogue books, place names and models added on the drive (add those from Explore), and
every other record written on the drive: households and people, supplies, emergency
plans and papers, power and radio plans, the radio log and the rest stay on the drive.

Changes are told apart by the record written on the drive, not by clocks. A drive from
an older Outpost without that record is compared by content and dates; unclear items
go under "Changed on both sides", moves are not followed and document removals are not
offered (a wrong clock on the away computer can mislead it; write the drive again to
fix that). A drive made by a different Outpost offers only what is new.

Merging again offers only what is new or was left unticked. Stopping part-way leaves a
whole library; look at the drive again to carry on. If the drive was updated before its
changes came back, choose it as usual and pick the `data-before-update-…` folder under
"Which notes to read".

**Storage → Bring back changes from a drive → Earlier merges** keeps each record, with
**Update this drive** and **Undo this merge**. Undo removes what was added (to the
trash; a page written in since stays, and the record says so), puts back what was changed or moved unless changed since (then adds the earlier
version beside it), restores removed pages, places and tracks, and leaves copied
documents and collections unless you tick otherwise. A removed document cannot be
undone. Its changes are offered again next time. Undo runs once: pressed again, or from
another device, while it runs, it is told it is already under way.

**Limits:** one merge at a time; at most 20,000 changes in a preview; at most 100,000
pages, documents and places, 20,000 tracks and a 32 GB database from one drive (a page
over 5 MB or a track over 20 MB stays behind; a drive beyond these is refused whole); a
drive from a newer Outpost is refused. Keep it plugged in until the merge ends; if
unplugged, looking again carries on.

## Security

- From a drive, Outpost listens on `127.0.0.1` only, and writes nothing to the host
  computer.
- **Anyone with the drive can read everything on it.** If that matters, use an encrypted
  drive (BitLocker, FileVault, LUKS, VeraCrypt) and unlock it before starting. Earlier
  versions of pages go only on a drive you say is encrypted
  ([above](#earlier-versions-and-encrypted-drives)).
- A drive that comes home is read defensively and never written to
  ([security.md](security.md#bringing-a-drive-back)).

See also [offline.md](offline.md).
