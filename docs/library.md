# The library, and PDFs made in Outpost

The library holds the files you add: PDFs, EPUB books, Word documents (.docx), Markdown,
text, HTML, pictures and audio. Each is checked to be what its name says, refused if the library already holds
the same bytes, read for search ([search.md](search.md)), and included in backups and
on portable drives.

## Reading

A document Outpost draws as text (an EPUB, a Word document, Markdown, text or a web page) has **Text** in
its top bar: typeface, size and spacing, the same choices as **Settings → Appearance**,
kept on this device (the size is for all of Outpost). A PDF keeps its own pages; use its
zoom.

## Word documents

A Word document (.docx) is kept as it is and read for search: its words, headings, lists
and tables, and its footnotes. Outpost shows the text it read, under the document's headings;
pictures, page layout, comments, hidden text and deleted tracked changes are left out, and
**Download the original** gives back the file itself to open in a word processor. The older
Word format (.doc) is not read; save it again as .docx.

A small document (up to 512 kB of text and formatting in a part) is read with
[mammoth](https://github.com/mwilliamson/mammoth.js) (BSD licence). A larger one, such as a
long report or a book, is read by Outpost itself a piece at a time: it comes through as
text with its headings, list items as lines, and each table row as one line with its cells
side by side (tables are flattened), and its note says so. The first 4 million characters
are kept. Either way the reading stays under about 300 MB of memory, and a damaged or
hostile file built to fill memory stops with a message instead. Nothing is fetched.

## Suggested for where you live

At the top of **Explore**, Outpost suggests downloads for the country Home is in (near a
border it may pick the neighbour, and says so). Every country gets: the map and terrain of the smallest region round
Home, place names, reference layers, Wikipedia in the country's languages, radio and
weather; the United Kingdom also gets Ordnance Survey names, food shops, flood data and
Met Office warnings. Each row opens the screen that fetches it, size shown first.
Nothing is fetched to make the suggestions.

## Packs for the outdoors

**Explore** lists packs first. Three are for the outdoors:

- **Survival guide** gathers open sources that between them cover the ground of a classic
  wilderness survival handbook: being ready, cold and hot country, shelter and fire, water,
  wild food, finding your way, first aid, the sea, signals and rescue, and knots. Two of
  them are US War Department manuals from the 1940s; some of their first aid is out of date, so follow
  the current guides in the pack where they differ.
- **Climbing and mountains** is for rock climbing, mountaineering, alpinism and ski
  touring: the UIAA's mountain medicine and safety papers, an avalanche handbook, knots,
  map and compass, mountain weather and distress signals.
- **Hills and navigation** is for walking and camping.

Their entries are also under **Survival and wilderness skills** and **Climbing and
mountaineering** in Explore's categories. Each is free from its publisher; where each source comes from and on what terms is in
[sources.md](sources.md#survival-climbing-and-mountains-read-on-2026-11-23).

## Highlights and margin notes

In a PDF, a Markdown document or an EPUB chapter, select words, press **Highlight**, add a
note if you like, and **Save highlight**. The document's file is never changed.

- **Details** (top right) lists a document's highlights; press one to go to it. Search
  finds highlights by their words or notes.
- **Edit note** and **Delete highlight** change or remove one.
- **Copy all to a page in Notes** makes a page of quotes with notes and links back.

A highlight whose words are no longer in the file stays listed but is not marked. Not
available on plain text, HTML or pictures. Browsers without the CSS
Custom Highlight API list highlights but cannot mark them.

### On pages of reference collections

On a page of Wikipedia or another reference collection, select words and press
**Highlight** at the foot of the page, add a note if you like, and **Save highlight**.
The collection's file is never changed.

- **Highlights** (the pen in the reader's bar, with the number on this page) lists this
  page's highlights and those on other pages of the collection; press one to go to it.
  **Edit note**, **Delete highlight** and **Copy this collection's highlights to a page in
  Notes** are there too.
- Search finds them by their words or notes, beside documents' highlights.
- They are kept for the household under the collection's name, not its date, so
  **updating a collection keeps them**, and so does removing it and adding it again. While
  it is not installed they are still found by search and shown with their notes, with why
  the page cannot be opened.
- A passage is found again by its words and the words either side. After an update:
  if the words are still on the page, anywhere on it, it is marked (where the same words
  come twice, the one whose surroundings match best); if the words were rewritten, or
  the passage moved to another page, or the page is gone, the highlight **stays listed
  with its words and note but is not marked**, and the list says so. Outpost does not
  look for it on other pages.
- Up to 4,000 characters a highlight and 500 highlights a page. Words a page keeps hidden
  until a press (a folded section) can be marked only while shown. Not available in a
  collection's PDFs and EPUBs opened from the reader, or in a collection shown as a list
  of documents.

What a collection's page can learn of this is in
[security.md](security.md#reference-zim-content).

## Audiobooks

Public-domain audiobooks, kept on the server and played in the browser.

### Getting one

- **Explore → Audiobooks** has a starter shelf of fifteen LibriVox books, with readers,
  running time and an approximate size. **Download the zip** is a link your browser
  follows; then **Add the downloaded zip**. Outpost never fetches a recording itself
  (the reasons are in
  [sources.md](sources.md#audiobooks-and-the-niosh-pocket-guide-added-on-2026-11-17)).
  On an iPhone, Safari saves the zip to Files → Downloads.
- **Library → Documents, Type: Audiobooks → Add audiobook** takes a zip of chapters, or
  several audio files (MP3, M4A, M4B, AAC, Ogg, Opus, FLAC, WAV), with an optional title.
- **Add documents** takes one audio file as a book of one chapter.

Only audio files are kept from a zip. Chapters go by track number, or else file name.
Title, author and readers come from LibriVox for a shelf book, otherwise from tags the
files agree on; nothing is guessed. Chapters inside
one M4B file are not read, so it plays as one chapter.

### Playing

Find books under **Library → Documents, Type: Audiobooks**; search finds them by title,
author, reader and chapter title (not by the words spoken). A book's page has the player:
**Back 30**, **Forward 30**, **Play**, **Pause**, **Previous**, **Next**, **Speed** (0.75×
to 2×) and the chapter list. The next chapter follows on.

- Whether a file plays is the browser's to say; one it cannot play (Safari and Ogg, for
  instance) is offered as a download.
- **Your place** in each book is kept on this device only (up to 200 books); the button
  then says **Resume**. Finishing the last chapter forgets it.
- Where the browser supports it, the lock screen shows the chapter with play, pause,
  skip and seek controls, and play can continue with the screen off.
- **Leaving the page stops the book**, keeping your place.

## Books from Calibre

**Library → Import from Calibre** brings in your Calibre e-books with authors, series,
tags, description and cover. The Calibre folder is only read, never changed: removing a book
used in place forgets it and leaves its file, from the document's page, a clean-up or a
merge alike, because the server decides that and not the screen. Search, and
the search box of the library's list, find a book by the name of its series as well as its
title. Books brought in before this are made findable by their series once, by a task under
**Tasks** after the update (on a large library, minutes).

1. Make the drive or folder holding the Calibre library a storage location (**Storage →
   Add location**).
2. Open the folder with `metadata.db` in it (one author's folder works too) and press
   **Read this library**. Outpost says how many books, how much space, how many covers,
   and what will be left out and why. **Discard** changes nothing.
3. Choose **Copy them into Outpost** (to a storage location you pick) or **Use them where
   they are** (no extra space, but unreadable while that drive is disconnected), then
   **Add**.

Each book brings one file: EPUB, else PDF, else Word (.docx), else text, Markdown or HTML.
A book with only MOBI or AZW3 is left out; convert it to EPUB in Calibre. Books already in the
library are skipped, so reading the library again adds only what is new. Up to 20,000
books per import. A book used where it is offers **Remove from Outpost only**, leaving
its file. Symbolic links in the Calibre folder are never followed; such a book is listed
as not added, with the reason.

## Where Outpost makes a PDF

| Screen | The PDF |
| --- | --- |
| Maps → **Print or save as PDF** | One page of map at a stated scale ([map-printing.md](map-printing.md)) |
| Maps → Sun tab, or a place's Sun section | Sun times for two weeks, a month or a year ([map-sun-and-radio.md](map-sun-and-radio.md#sun-times-on-paper)) |
| Maps → Routes → Road route | A route card: overview map and directions ([road-routes.md](road-routes.md)) |
| Radio → HF propagation | A prediction, or a comparison ([hf-propagation.md](hf-propagation.md#a-prediction-on-paper)) |
| Radio → HF coverage | The coverage map, with its grid in figures ([hf-propagation.md](hf-propagation.md#a-coverage-map-on-paper)) |
| Radio → Communication plans | A plan written out ([hf-propagation.md](hf-propagation.md#exports)) |
| Radio → Frequencies to listen to | The chosen frequencies as a sheet |
| Radio → Satellites | One pass, with what to tune to through it |
| Encryption → By hand | One-time pads (**asks first**) and the cipher square |
| Contacts → Emergency sheet | The marked contacts, dated to the minute (**asks first**; [contacts.md](contacts.md#using-them)) |
| Preparedness → Household book | The household's emergency book ([household-book.md](household-book.md)) |
| Preparedness → Medical sheets, Keeping in touch, Grab cards | Each paper, and the binder of them all ([household-papers.md](household-papers.md)) |
| Preparedness → Emergency plans | Wallet cards, a fridge sheet or a grab list (**asks first**) |
| Preparedness → Log of events | The log, as a record |
| Preparedness → Supplies | The shopping list |
| Preparedness → Nuclear preparedness | The scenarios with their maps (**asks first** with saved places ticked; [nuclear-preparedness.md](nuclear-preparedness.md#on-paper)) |
| Tools → Power and batteries | A saved power plan, with its battery bank drawn |
| Tools → Water, Cooking, Rations | The official guidance as quoted, with the date read |
| Tools → QR codes | The code and what it holds (**asks first** for a Wi-Fi password or contact) |
| Tools → Solar clock | Sundial and nocturnal templates to cut out |
| Tools → Celestial navigation | A sight form to fill in by hand |
| Library → Learning, **On paper** | Each learner's progress, dated (**asks first**; [learning.md](learning.md)) |

Each offers the same three buttons:

- **Save as PDF** saves the file on this device; Outpost keeps no copy.
- **Add to library** files it in the library under the category **Made in Outpost**
  (**Change where** picks another, remembered in this browser), with a title saying what
  it is, of what and for when, a tag for its kind, and a link back to the screen that
  made it. It works where saving does not, such as Outpost opened from a phone's Home
  Screen ([encryption.md](encryption.md#printing-from-a-phone)), and is then the main
  button.
- **Share**, where the device has a share sheet.

If the library already holds the same bytes, nothing is added and it says where the
copy is (an emergency sheet or map page is always new). If there is no room, the PDF is still there to save. Text in these PDFs is
searchable, and a map page carries the names drawn on it, so a search for a hill finds
the map.

## Paper aids: a pad asks first

A one-time pad should exist as two sheets of paper and nowhere else, while everyone on
the network can read the library, and it is in every backup, portable drive and the
search index. So **Add to library** for a pad asks first; use it only for practice pads.
The cipher square is not secret and is added without asking.

## The emergency sheet asks first

The sheet holds other people's names, numbers and addresses, and a copy in the library
does not change when a contact is corrected or removed, so **Add to library** asks
first. Saving it to the device asks nothing.

## Learning progress, on paper

Progress itself is kept out of search; a copy in the library is a searchable, unchanging
record of what a child has covered, so **Add to library** asks first.

## Other alphabets

Names and words in other scripts print in a matching typeface: Greek, Cyrillic, Arabic
and Hebrew (right to left, joined), Devanagari, Thai, Chinese, Japanese kana and Korean.
A rare character outside these prints as an empty box.

Not made as PDFs: drawn routes, place lists and repeaters (they export GPX or radio formats),
notes (Markdown), contacts (vCard), keys and encrypted files (deliberately kept out of
the library).

How these work, for developers:
[development/library-and-games.md](development/library-and-games.md).
