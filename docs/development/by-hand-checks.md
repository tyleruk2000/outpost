# Checks only a person can make

What the tests, the Raspberry Pi and an automated reader could not try, as one list, by the
device you need in your hand. Written 21 December 2026. Each line says what to do and what
to look for; tick it, or write what happened beside it. What has and has not been tried,
feature by feature, is in [testing-status.md](../testing-status.md); this page is only the
part that waits for a person.

## First, at the Raspberry Pi

- [ ] **Restart it once** (`sudo reboot`). The memory limits written to
  `/boot/firmware/cmdline.txt` on 19 December take effect only then. Afterwards
  `cat /proc/cmdline` should no longer say `cgroup_disable=memory`, and `docker stats`
  should show a limit for each of Outpost's three containers (1 GB, 512 MB, 3 GB). The
  earlier file is beside it as `cmdline.txt.before-cgroup-20261219`. Five measurements and
  the rebuild of Great Britain's streets with hills wait for this.
- [ ] **Plug in a radio.** With a sound device or an SDR attached: **Settings → Receivers**,
  switch Dire Wolf on, add a receiver with the address `host.docker.internal`, and see
  whether stations appear under **Heard on the radio**. With nothing attached the switch
  was tried and says so; decoding has never been tried.
- [ ] **Set the clock from a browser.** **Settings → Server status**: if the clock is said
  to be wrong, press the button that sets it, and check `date` on the Pi.

## iPhone (Safari)

- [ ] **Open `http://outpost.local:8080`.** Does it open at once, or after about five
  seconds? From a Mac, `curl` waited 5 s to look the name up
  ([device.md](../device.md#reaching-it-as-outpostlocal)).
- [ ] **HTTPS.** **Settings → HTTPS on your network**: turn it on, trust the certificate on
  the phone, and open the `https://` address on port 8443.
- [ ] **Highlights on a reference page.** Open an article in a reference collection, select
  a sentence, highlight it, leave and come back: is it painted where it was? Do the same
  on a page with a table and on one in a right-to-left language.
- [ ] **Learning.** **Library → Learning**: is what was not started grouped by category, and
  are videos watched counted apart from pages marked done?
- [ ] **A range from a hilltop.** On the map, hold a hilltop, choose the radio range, and
  check the repeaters it lists against ones you know you can reach.
- [ ] **Print or save a PDF** of an emergency plan's cards from the phone.

## A printer

- [ ] **The household book's journey maps.** Make the book for a household with a journey
  planned, print the journey's map page, and check the route, the place names and the scale
  bar can be read on paper. A sample made from real map data looked right on screen.
- [ ] **A page with Arabic or Hebrew in a table**: columns should be right-aligned.

## A USB drive

- [ ] **Make a portable drive** with place names, OS place names and the routes you hold
  ticked. None of the three has been tried against the real sources or a real drive.
- [ ] **The encrypted switch.** Make the drive once with **This drive is encrypted** off:
  an earlier version of a page should not be on it. Turn it on and update: it should be.
  Turn it off and update again: it should be gone.
- [ ] **Start Outpost from the drive** on another computer, change a page, highlight a
  passage in a reference collection, and **Bring changes back** at home.
- [ ] **Pull the drive out in the middle of a download.** On the Pi, start writing a
  portable drive (or any download to a location on a USB drive) and pull the drive out
  while an item is downloading. The write should stop, saying the drive is not connected,
  and **Storage** should show the location as disconnected. Then look at the empty folder
  it was mounted at (`ls` the mount point): nothing should have been written there, on the
  Pi's card. Plug it back in, choose **Try again**, and see it carry on from the partial
  file rather than start again ([portable.md](../portable.md),
  [storage.md](../storage.md#what-happens-when-a-drive-is-unplugged)). Only a removed folder
  has stood in for a pulled drive so far.

## A Quansheng UV-K5

- [ ] **Read its manual.** The maker's page gives neither the battery voltage nor the
  receive current, and the manuals are Dropbox links that bar automated readers, so the
  radio is not among the power devices. With the manual open (or the radio and a meter),
  note the battery's voltage and capacity and the current on receive and on transmit.

## A browser: pages that refused an automated reader

These were not read, and were not worked around. Each needs the page opened and its terms
(and the document, where one is named) read; say what you find and the entry can be added
or left out.

- [ ] **Public Safety Canada**, *Your emergency preparedness guide: 72 hours*
  (`publications.gc.ca/site/eng/9.695019/publication.html`): the PDF sits behind an
  "Information Archived on the Web" page. Also *Keeping the Heat In* (Natural Resources
  Canada), on the same site.
- [ ] **Transport Canada**, *Safe Boating Guide* (TP 511E, 2026), on `tc.canada.ca`.
- [ ] **New Zealand Get Ready** (`getready.govt.nz/copyright/`) and its household plan.
- [ ] **Ireland** (`gov.ie/en/help/copyright/`) and its emergency guidance.
- [ ] **Australia's federal NEMA** terms (`nema.gov.au`; it timed out twice).
- [ ] **MetService** (New Zealand): its code of practice for reusing warnings.
- [ ] **Broadcasters' schedules and frequencies** for the radio sheets: BBC (the Radio 4
  long wave end date, the World Service), NHK World, DW, RFI, RNZ and RNZ Pacific, ABC,
  CHU, ACMA, CBC and ISED, KBS, SABC; ComReg 02/71 R17; Switzerland's VVNF Anhang 1; the
  French licence-free services. These sheets are marked "not verified" until read.
- [ ] **US Army Publishing Directorate** (`armypubs.army.mil`): its `robots.txt` bars
  automated readers, so the survival and mountaineering manuals are linked, not listed as
  files. A check of the FM 21-76 filter quote against an official copy waits on the same.
- [ ] **MeteoAlarm's members page**: the service names were read from a search engine's
  copy, not the page itself.

## Decisions still open

- [ ] **Tide gauges**: about 650 gauges' terms are set by each provider (GESLA). Include
  them all, only those whose terms were read, or none?
- [ ] **Three messages** (to NCTV, the Army Publishing Directorate and the SQLite library's
  maintainers) were left unsent at your word on 19 December. They stay unsent until you say.
- [ ] **A release key**, so Outpost can update itself from the app: "not now" on 19 December.
- [ ] **Three fish** (inconnu, eastern Pacific bonito, yellowtail amberjack): the names are
  settled; which species and range each name covers is not.
