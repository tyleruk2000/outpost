# Where the fishing game's facts come from

The species table (`species.json`), the kinds of fishing (`methods.json`) and the tackle
(`tackle.json`) are built for an open project, so every fact in them comes from a source whose
licence lets us redistribute it, and every sentence a person reads was written for this project.
No text is copied from any source. Nothing at all is taken from FishBase or SeaLifeBase.

`species.json` is generated. To rebuild it without the network:

```bash
node scripts/fishing-species.mjs build
```

To fetch the sources again (slow on purpose: at least 1.2 seconds between requests, longer when a
site asks for it; raw answers kept in the git-ignored `scripts/fishing-species/.cache/`), then
rebuild:

```bash
node scripts/fishing-species.mjs fetch      # or: fetch wikidata | usgs | noaa | foa | wikipedia
node scripts/fishing-species.mjs build
```

The test `species.test.ts` checks the result against the data contract and checks that every
figure names the source it came from.

## Inputs

| File | What it is |
| --- | --- |
| `scripts/fishing-species/curated/*.txt` | One line per species, written by hand: the common name, group, water, habitats, regions (with introduced ones marked), angling methods, baits, diet and the "about" text. |
| `scripts/fishing-species/overrides.json` | Hand corrections, each with its reason: a Wikidata name when the scientific name used here is filed under another; a family where Wikidata gives two; a NOAA page found under another name; a figure dropped because the automatic reading took the wrong number (for example a size at maturity) or because it disagrees badly with other sources; two figures read by hand from a source page, quoted; and another common name for three fish (`alsoCalled`). |
| `scripts/fishing-species/wikipedia-figures.json` | The figures taken from Wikipedia, chosen by hand (see below): for each, the value, the unit and which size sentence of the recorded revision it was read from. |
| `scripts/fishing-species/extract.json` | What `fetch` kept from each source: Wikidata item, labels, English names, IUCN status item, families and measurement statements; USGS species number, water type and fact-sheet "Size" line; NOAA page name, its "Quick Facts" length and weight text, and the page's own sentences about size and depth; the Fishes of Australia page number, its "Max Size", "Max weight" and "Depth" facts and its citation line; and for Wikipedia only the article title, revision id and date, and for each size sentence its figures and the names of the sources it cites, never its wording. Small enough to commit, so the table can be rebuilt and audited offline. |

## Sources

| Source | Licence and attribution | Fetched | Used for |
| --- | --- | --- | --- |
| [Wikidata](https://www.wikidata.org/), SPARQL endpoint `query.wikidata.org` | CC0 1.0. No attribution required; each species links its item. | 29 November 2026 | Each species' item by taxon name (P225, rank species); the family (nearest ancestor of rank family through parent taxon, P171); the IUCN category (P141); English common names (P1843) to check ours; length (P2043) and mass (P2067) only where a statement is qualified as a maximum; the English Wikipedia article of each item. |
| [USGS Nonindigenous Aquatic Species database](https://nas.er.usgs.gov/) (API and species fact sheets) | US federal government work, public domain in the United States. | 29 November 2026 | Maximum length (rarely a usual length or a weight) from the fact sheet's "Size" line. |
| [NOAA Fisheries species directory](https://www.fisheries.noaa.gov/species-directory) and species pages | US federal government work, public domain in the United States. | 29 November 2026 | Maximum and average length and weight from "Quick Facts" or the "Biology" sentences ("may reach 40 inches long and 50 pounds"), and a depth range stated in feet. |
| [Fishes of Australia](https://fishesofaustralia.net.au/), Museums Victoria on behalf of the OzFishNet community | CC BY 3.0 Australia ("Content on the Fishes of Australia website is licensed under a Creative Commons Attribution 3.0 Australia License unless otherwise indicated"). Each species' `credit` carries the page's own citation, for example "Bray, D.J. 2024, *Lates calcarifer* in Fishes of Australia", followed by "Fishes of Australia, Museums Victoria, CC BY 3.0 AU". The field guide should show it. | 29 November 2026 | "Max Size" (length, sometimes weight), "Max weight" and "Depth" from each species page's "Quick Facts". Its robots.txt asks for a second between requests and forbids its search, so the script walks family, genus and species pages from its sitemap instead. |
| English Wikipedia, as **"Wikipedia (fact only)"** | Text is CC BY-SA 4.0, but only individual measurements are taken, which are facts; no sentence, list or table is copied. Each such source links the exact revision read (`oldid`) and its `credit` names the article, revision and date. | 29 November 2026 (API `en.wikipedia.org/w/api.php`, which rate-limits scripts; the fetch waits as long as it is asked) | A maximum length, maximum weight, usual length or depth range, only where no source above gives it. See the rules below. |

### The Wikipedia rules

A figure is taken from a Wikipedia article only if all of these hold, checked by hand for each one:

1. The sentence states it for the species as a maximum, a largest recorded fish, a world (IGFA or
   national) record, or a usual size, with its unit. Sizes at maturity, at hatching, of one sample,
   of a region only, or "anecdotal" and "unconfirmed" claims were not taken.
2. The sentence cites a source that can be named. Sentences with no citation of their own were
   not used, and neither were sentences citing FishBase or SeaLifeBase (256 of the 1,504 size
   sentences found), because FishBase's data are CC BY-NC.
3. The build checks that the figure appears in that sentence of the recorded revision and that the
   sentence cites no FishBase or SeaLifeBase source; otherwise it stops.

**Spot check.** For 40 species that already had a length or weight from NOAA, USGS or Fishes of
Australia, the Wikipedia figure for the same field was compared with it. 10 of the 40 differ by
20% or more (25%); most of those are standard against total length, or a typical against a record
size, and two look like errors on one side. This is why Wikipedia comes last in the order below.

### Sources considered and not used

- **FishBase and SeaLifeBase**: CC BY-NC. Not used for any figure or text, directly or through
  another source: a USGS size credited to FishBase, or a Wikipedia sentence citing it, is left out.
- **Wikipedia text**: CC BY-SA. No wording is copied; see above for the figures.
- **IUCN Red List assessments**: only the category, as recorded in Wikidata. No assessment text.
- **NOAA FishWatch API**: retired; the address now redirects to a NOAA web page.
- **GBIF**: its species API answers scripts, but each dataset carries its own licence (CC0, CC BY
  and CC BY-NC are mixed), its terms page refused the script (HTTP 403), and it offers vernacular
  names and distributions rather than sizes. Not used.
- **British Record (rod-caught) Fish Committee** (Angling Trust): the list refused the script
  (HTTP 403), so it was not read and its terms were not checked. Not used.
- **UK Environment Agency, Cefas, Marine Management Organisation**: Open Government Licence would
  allow reuse with attribution, but no per-species size data were found to use. Not used.
- **Fisheries and Oceans Canada**: looked at again on 19 December 2026. Its species profiles
  (`dfo-mpo.gc.ca/species-especes/profiles-profils/`) give sizes and depths, but they are web pages,
  not open data: the site's terms allow copying for non-commercial use and forbid reproducing its
  material "for the purposes of commercial redistribution" without written permission, and do not
  mention the Open Government Licence – Canada (that licence covers datasets published under it on the
  federal open data portal, which was not searched for fish sizes). An open project cannot carry that
  condition, so nothing is taken. The earlier line here, that the Open Government Licence would allow
  it, was wrong for these pages.
- **New Zealand Department of Conservation**: checked 19 December 2026. Crown copyright, reusable
  under CC BY 4.0 with credit to the department unless a page says otherwise. Usable, and its eel page
  gives sizes for the two New Zealand eels, but no figure is taken yet: the build has no entry for it.
- **NIWA (since July 2025 Earth Sciences New Zealand)**: checked 19 December 2026. Its terms license
  web material under CC BY 4.0 (photographs and third-party content apart), but bar scraping and text
  and data mining without written permission, so the script must not read it. Not used.
- **South Africa (SAIAB)**: checked 19 December 2026. The site says "All rights reserved" and no
  page of reuse terms was found. Not used.
- **FAO species fact sheets**: CC BY-NC-SA, which this project cannot carry. Not used.

## Field by field

| Field | How it is made |
| --- | --- |
| `id` | The scientific name in lower case with a hyphen for the space. |
| `name` | Written by hand: the usual English name in British usage (for example "Pike", not "Northern pike"; "Coalfish", not "Pollock"). Checked against Wikidata's English labels and common names. Where a fish is better known by a local name (kahawai, snoek, roman), that name is used and the about text gives the others. |
| `alsoCalled` | Optional, written by hand in `overrides.json` with its reason: another common name as accepted as the one that leads, shown as "Also called" in the catch log and on the fish's page. Three fish have one (see "The check of December 2026"); the name that leads is the one the fish's article in the ledger uses first. |
| `scientific` | Written by hand and checked: each name must find a Wikidata item of rank species whose taxon name (P225) matches. *Opsariichthys platypus* is filed in Wikidata as *Zacco platypus* (see `overrides.json`). |
| `family` | Wikidata: the nearest ancestor of rank family. Where Wikidata gives two (an older and a newer arrangement for *Chondrostoma* and *Girella*), `overrides.json` picks one of them. |
| `group` | Written by hand: a plain-word grouping for the catch log, not a classification. |
| `water`, `habitats` | Judgement, from general knowledge of each species, kept to the obvious, then read against a source for each species in December 2026 (see "The check of December 2026"). `open-sea` also stands for offshore ground fished from a boat, so a bottom fish may carry it. |
| `regions`, `native` | Judgement, from general knowledge of each species' range, then read against a source for each species in December 2026 (see below); the wording and the coarse placing are still ours. Fresh-water fish are placed on continents. Sea fish are placed in their ocean or sea and, where they are caught near land, on the continents whose coasts they live off. Regions marked "+" in the curated lines are where the fish was introduced by people; `native` lists only the others. The eastern Mediterranean and Black Sea coasts are covered by `mediterranean`, not by `asia`; strays and fish known only from farms earn no region. |
| `lengthCm`, `weightKg`, `depthM` | Each takes the first source in this order that gives it: a figure read by hand in `overrides.json`; NOAA; USGS; Fishes of Australia; a Wikidata statement qualified as a maximum; Wikipedia (fact only). Lengths are as each source gives them: some are standard or fork length rather than total length. Inches and feet are converted and rounded to the nearest centimetre or metre, pounds to 0.1 kg. Where a depth gives only the deepest point, `min` is `null`. A `common` figure above its `max` is dropped. No source → `null`. |
| `diet` | Judgement: a short, plain list from general knowledge, kept to what is well known; read against a source in December 2026 where the source spoke of food (376 of 481). |
| `methods`, `baits` | Judgement, from general angling knowledge of the species and its family, kept to the obvious. Every bait, lure and fly named is explained in `tackle.json`. Still mostly unchecked: the sources read in December 2026 say how a fish is angled for in only 62 cases (methods) and 44 (baits). |
| `status` | Wikidata P141 (best rank), mapped to LC, NT, VU, EN, CR or DD. Any other value, or none, → `null`. |
| `about` | Written for this project in our own words, two to four sentences, British spelling, no figures. Statements about decline or recovery were checked against the IUCN status, and words about size against the sourced figures (six were changed in this pass, where an about called a fish "small" that the sources show is not). It avoids superlatives we cannot back, and says nothing about the law. Each was read against a source in December 2026 and 33 were corrected. |
| `sources` | Wikidata for every species, then NOAA, USGS, Fishes of Australia and Wikipedia where used. Each entry lists in `fields` the fields it supplied (`family`, `status`, `lengthCm.max`, `lengthCm.common`, `weightKg.max`, `weightKg.common`, `depthM`), so every number can be traced; Fishes of Australia and Wikipedia entries also carry a `credit` with the attribution to show. |

## The check of December 2026

The fields written from general knowledge (`water`, `habitats`, `regions`, `methods`, `baits`, `diet`
and `about`) were read, species by species, against a source on 19 December 2026. The ledger is
[`VERIFICATION.tsv`](VERIFICATION.tsv), one line per species: whether it was checked, what was read,
which fields the source supports, which it says nothing on (those are **not checked**, not confirmed),
what was changed and why, and what was raised and kept as it was.

| Source | Licence | How it was used |
| --- | --- | --- |
| English Wikipedia, each species' article at the revision the ledger names (API `en.wikipedia.org/w/api.php`, at least 1.2 seconds between requests) | Text CC BY-SA 4.0 | Read to check facts only. Nothing is copied and no figure was added; every corrected sentence is our own. |
| Spanish, Portuguese and Japanese Wikipedia, for seven fish with no English article | Text CC BY-SA 4.0 | The same. |
| [GBIF](https://www.gbif.org/) occurrence search API (`api.gbif.org`): for each species the count of records by country, and for about 200 sea fish the count inside rough boxes drawn round each ocean | Each dataset carries its own licence (CC0, CC BY or CC BY-NC) | Counts only, to weigh a range against: a continent with no records, or with many where none was claimed. No record, name or figure is taken into the data. |

How it was done: for each species the article's lead and its sections on range, habitat, food,
description and fishing were put beside the game's fields, with the GBIF counts, and read by a
reviewing agent that was told to mark a field supported only where the text says so, and "nothing
said" otherwise. Every point it raised (319 in all) was then judged one by one against the article, the
quoted phrase being searched for in the fetched text, and either applied through the curated lines or
recorded in the ledger as kept. Six species where nothing was raised were read again as a sample and
agreed.

Result: 458 species checked, 22 checked in part (the article is a stub, or only another language's
short article exists), 1 not checked (*Percichthys trucha*: no usable article). 178 species were
changed: regions for 58 (34 native regions added, 16 introduced ones added, 14 removed), habitats 57,
water 40, the about text 33, diet 23, baits 11, methods 3. Among the fields the source supports:
water 420 species, regions 374, habitats 374, diet 376, about 434, methods 62, baits 44.

What it does not show. An English Wikipedia article is a secondary source of uneven quality, and it
was the only text read for most fish: "checked" means "agrees with that article", not "proven".
Methods and baits remain this project's judgement for most species. For three fish the source and
the entry disagree about which species the name covers: the inconnu
(*Stenodus leucichthys*; the article keeps that name for the Caspian fish and calls the Arctic one
*Stenodus nelma*), the eastern Pacific bonito (*Sarda chiliensis*; the article gives the fish of
California and Mexico to *Sarda lineolata*) and the yellowtail amberjack (*Seriola lalandi*). The
three also go by two common names each. Decided on 20 December 2026: each leads with the common name
its article in the ledger uses first (inconnu, eastern Pacific bonito, yellowtail amberjack), and the
other is shown beside it as "also called" (sheefish, Pacific bonito, yellowtail kingfish; the articles
were read again that day at the ledger's revisions, and "Pacific Bonito" is Wikidata's English common
name, the article giving one name only). Scientific names, ids and regions are as they were. Adding
fresh water to four sea fish that enter rivers (yellowfin bream, thick-lipped grey mullet, fourfinger
threadfin and grey snapper) also gave them the `parasites` note, by its rule.

## Coverage (build of 29 November 2026)

481 species. Every one has a Wikidata item, a family and an about text.

| Field | Sourced | from NOAA / USGS / Fishes of Australia / Wikidata / Wikipedia | `null` |
| --- | --- | --- | --- |
| `lengthCm.max` | 281 | 51 / 107 / 60 / 1 / 62 | 200 |
| `lengthCm.common` | 14 | 1 / 4 / 1 / 0 / 8 | 467 |
| `weightKg.max` | 178 | 45 / 11 / 29 / 1 / 92 | 303 |
| `weightKg.common` | 0 | – | 481 |
| `depthM` | 100 | 20 / 0 / 66 / 0 / 14 | 381 |
| `status` | 400 | Wikidata | 81 |

Every NOAA figure was checked by eye against the sentence it came from; the wrong readings found
are corrected in `overrides.json`.

## methods.json and tackle.json

General angling knowledge, written in our own words and kept conservative: what each kind of
fishing or piece of tackle is, what it is used for (`when`), when and why it is the right choice
in a line of at most about thirty words (`why`, shown as "When to use it"), and a tip for a beginner. Line strengths and hook
sizes are given as broad, usual ranges, not rules. Nothing in them is taken from a source, and
they contain no records and no legal rules; `methods.json` says once, plainly, that real fishing
has local rules, seasons and licences, and that the game teaches the idea, not the law.

## food.json: fish as food

Generated, without the network, by `node scripts/fishing-food.mjs build` from
`scripts/fishing-species/usda-extract.json` (committed), `scripts/fishing-species/usda-synonyms.json`
`scripts/fishing-species/edibility.json` and `species.json`. `node scripts/fishing-food.mjs fetch` downloads the source again.

| Field | How it is made |
| --- | --- |
| `food.kcal` | **Sourced.** Energy (nutrient 208, kcal) per 100 g of the raw food, from [USDA FoodData Central](https://fdc.nal.usda.gov/), SR Legacy, April 2018 release, read from its bulk JSON download (fetched 6 December 2026; the API needs a key, so it was not used). FoodData Central is a US government work, public domain (CC0 1.0). Only the category "Finfish and Shellfish Products" is read. Rounded to the whole kcal. |
| `food.fdcId`, `food.description` | The FoodData Central entry the figure is from, shown on the fish's page with a link that is followed only when pressed. |
| `food.match`, `food.listedAs` | How the species was matched, by scientific name only, and the name the entry gives. `exact`: the same binomial (a subspecies counts only if it is the species' own form, so the Pacific herring entry is not used for the Atlantic herring). `synonym`: a former name or misspelling listed, with its reason, in `usda-synonyms.json` (11 names, such as *Salmo gairdneri* for the rainbow trout). `shared`: one entry for two species (Atlantic and Pacific halibut; white and yellow perch; black sea bass and Japanese sea bass), so the figure is the same for both. Where several raw entries match, wild is taken before farmed. No match → `null`, never estimated. |
| `eat` | **Judgement**, from general knowledge, written in `scripts/fishing-species/edibility.json`: `yes` ("Eaten") where the fish is commonly eaten somewhere it is caught, `seldom` ("Not usually eaten") where it mostly is not, and `null` where we are not sure, when the page says nothing. A usual answer for each group, with the exceptions named species by species after going through all 481. It is about eating only: never about safety (the notes) or conservation (the IUCN status, said on its own line of the page as "many places limit or ban taking it; check the local rules"). |
| `notes` | Each says what the caution is and defers to local health advice. Given by the rules below, which `edibility.json` writes as entries: a rule that names a genus, family or group is applied to every species of ours in it by the build (`genus:`, `family:`, `@group`), never species by species, so none in it can be missed. `species.test.ts` checks that every species each entry covers, and every genus, family and species named in italics in the rules below, carries its note. |

### The safety notes

These are not a complete list of hazards, and the page says so wherever it shows them: no note does not
mean a fish is safe to eat.

- `ciguatera` (some reef and coastal predators can carry ciguatera): from US FDA Table 3-2 [1], every species of the genera it marks for ciguatera fish poisoning (CFP) as a whole, which are among ours the groupers *Epinephelus*, *Mycteroperca* and *Plectropomus*, the emperors *Lethrinus*, the jacks and trevallies *Caranx* and the jobfish *Aprion*; from the same table, the species *Sphyraena barracuda*, *Lachnolaimus maximus*, *Elagatis bipinnulata*, *Scomberomorus cavalla*, *Scomberomorus commerson*, *Lutjanus bohar*, *Lutjanus cyanopterus*, *Lutjanus griseus*, *Lutjanus sebae*, *Ocyurus chrysurus* (where FDA says the toxin was found in its research but not tied to illness), *Seriola dumerili* and *Seriola rivoliana*; *Seriola lalandi* (yellowtail kingfish) from the Queensland Government [2] and Japan's Ministry of Health, Labour and Welfare [3]; and, each from a published paper that names the species, *Gymnosarda unicolor* (dogtooth tuna) [4] and *Muraena helena* (Mediterranean moray) [5]. Not the small sea basses of the grouper family.
- `ciguatera-related` (fish closely related to this one are known to carry ciguatera; no authority read names this fish itself): this project's own judgement, kept from the first pass and said as judgement on the page, for the two amberjacks no source above names, *Seriola hippos* (samsonfish) and *Seriola quinqueradiata* (Japanese amberjack), whose genus has three species named for ciguatera; the golden trevally (*Gnathanodon speciosus*, read as a "trevally" of Queensland's list [2], which names no species); and the mutton snapper (*Lutjanus analis*), whose genus has five species in FDA's table [1]. A fish has this note or the `ciguatera` one, never both.
- `mercury` (a big, long-lived predator holds more mercury): after the United States FDA and EPA advice on eating fish, every shark and every billfish (swordfish, marlins and sailfish: the groups `sharks` and `billfish`), the tilefish *Lopholatilus chamaeleonticeps*, the king mackerel *Scomberomorus cavalla*, and the big tunas *Thunnus obesus*, *Thunnus thynnus*, *Thunnus orientalis*, *Thunnus maccoyii* and *Thunnus alalunga*.
- `roe` (its eggs are poisonous, cooked or not; the only note that says something is not eaten): judgement, general knowledge, for the barbel *Barbus barbus*, every gar (*Lepisosteidae*) and the cabezon *Scorpaenichthys marmoratus*.
- `parasites` (if eaten raw or undercooked): judgement, general knowledge, for every fish of fresh water and every fish of the group `trout and salmon`.

Sources for the notes, read on 6 December 2026 ([1] to [3]) and 19 December 2026 ([4] and [5]) with a
plain user agent; only which species they name is used, and no wording is copied:

1. US Food and Drug Administration, *Fish and Fishery Products Hazards and Controls Guidance*, June 2022
   edition, Chapter 3, Table 3-2, "Potential vertebrate species-related hazards", natural toxin column
   (https://www.fda.gov/media/80748/download). A US federal government work.
2. Queensland Government, "Naturally occurring seafood toxins" (last updated 9 June 2021), which names
   coral trout, Spanish mackerel, red emperor, wrasse, coral cod, surgeonfish, trevally and yellowtail
   kingfish as fish that can carry ciguatera
   (https://www.qld.gov.au/health/staying-healthy/food-pantry/food-safety-for-consumers/food-warnings-and-advice/seafood/naturally-occurring-seafood-toxins).
3. Ministry of Health, Labour and Welfare, Japan, 自然毒のリスクプロファイル: 魚類: シガテラ毒 (natural toxin
   risk profile: fish: ciguatera), which names *Seriola lalandi* among the species that cause it in Japan
   (https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/shokuhin/syokuchu/poison/animal_det_02.html).
4. Randall, J.E. 1980, "A survey of ciguatera at Enewetak and Bikini, Marshall Islands, with notes on the
   systematics and food habits of ciguatoxic fishes", *Fishery Bulletin* 78(2): 201–249 (US National Marine
   Fisheries Service, a US federal government publication). Of thirteen dogtooth tuna from Enewetak whose
   liver was tested, six gave a reaction for ciguatoxin (pages 235 and 236), and the paper counts the
   dogtooth tuna among the roving predators that are the most dangerous ciguatoxic fish
   (https://spo.nmfs.noaa.gov/sites/default/files/pdf-content/1980/782/randall.pdf).
5. Ramos-Sosa, M.J. and others 2022, "Ciguatoxin detection in flesh and liver of relevant fish species from
   the Canary Islands", *Toxins* 14(1): 46, an open-access paper (CC BY 4.0). Eleven morays it names as
   *Muraena helena*, caught in Canary waters from 2016 to 2019: all showed ciguatoxin-like toxicity in the
   liver and seven in the flesh, and Caribbean ciguatoxin-1 was confirmed in the flesh of two
   (https://doi.org/10.3390/toxins14010046). The paper calls its fish the "black moray eel", a name more
   often given to *Muraena augusti*; the note rests on the scientific name it prints.

The owner's rule of 19 December 2026 for a fish that had no note: it gets a caution only where a
food-safety agency, WHO or FAO, or a published paper names that species, cited as above; never by
relation. Under it the dogtooth tuna and the Mediterranean moray gained the `ciguatera` note ([4], [5];
FDA's table lists the first with no natural toxin and marks the second only as ichthyohaemotoxic, a
toxin in the blood, and Japan's list [3] and FAO's 2004 *Marine biotoxins* chapter on ciguatera name
neither). Two were looked for on 19 December 2026 and stay without a note, **no source found**: the
roe of the snow trout (*Schizothorax richardsonii*) and the roe of the Iberian barbel (*Luciobarbus
bocagei*). Looked at: FDA's table [1]; the VAPAGuide page on fish with poisonous roe (it names the
genera *Schizothorax* and *Barbus* as a whole, no species of ours but the barbel, and calls much of the
old evidence doubtful); a 2023 review of the snow trout (Bhatt and Manish, *Indian Journal of Fisheries*
70(2): 148–155), which says nothing of its roe; the English Wikipedia articles on both fish and on the
barbel; and web searches for each scientific name with "roe", "eggs", "toxic" and "poisoning", which
found a paper naming only another species (*Schizothorax zarudnyi*). Not read: the ULPGC repository copy
of an earlier Canary Islands moray paper (Sánchez-Henao and others 2020, *Aquatic Toxicology* 221), which
turns automated readers away.

Left without a note because no source above or other authority read says it for them, though some
may well carry a hazard: the silver trevally (*Pseudocaranx georgianus*, a fish of temperate New Zealand and
southern Australian waters: the "trevally" of Queensland's list [2] is read, as this project's own judgement,
as the tropical reef trevallies of Queensland's waters, which takes in the golden trevally but not this one;
no source read names it), the other snappers (*Lutjanus*) and Spanish mackerels, and the other barracudas.

A kcal figure is shown wherever FoodData Central has one, whatever the fish's conservation status.
Nothing in play depends on this file, and no total is ever made for a catch.

Coverage (build of 19 December 2026): kcal for 56 of 481 species (40 by the same name, 10 by a former
name, rank or spelling, 6 from entries shared by two species); eaten 407, not usually eaten 25, not said 49;
notes: parasites 229, mercury 31, ciguatera 32, ciguatera by relation (our judgement) 4, roe 5.

## Known weak spots

- Figures are best for fish of United States and Australian waters. Fresh-water fish of Africa,
  South America and Asia have the fewest.
- Many weights are angling records, which are the largest fish caught on a rod, not the largest
  that exist.
- Regions, habitats, methods, baits and diet are judgement and coarse. They were read against a source
  in December 2026 (above), but methods and baits could be checked for few species.
- The Southern Ocean has very few fish that people catch on a line.
