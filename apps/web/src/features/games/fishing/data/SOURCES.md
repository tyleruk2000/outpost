# Where the fishing game's facts come from

The species table (`species.json`), the kinds of fishing (`methods.json`) and the tackle
(`tackle.json`) are built for an open project, so every fact in them comes from a source whose
licence lets us redistribute it, and every sentence a person reads was written for this project.
Nothing is copied from FishBase, SeaLifeBase or Wikipedia.

`species.json` is generated. To rebuild it without the network:

```bash
node scripts/fishing-species.mjs build
```

To fetch the sources again (slow on purpose: one request every 1.2 seconds, raw answers kept in
the git-ignored `scripts/fishing-species/.cache/`), then rebuild:

```bash
node scripts/fishing-species.mjs fetch      # or: fetch wikidata | fetch usgs | fetch noaa
node scripts/fishing-species.mjs build
```

The test `species.test.ts` checks the result against the data contract.

## Inputs

| File | What it is |
| --- | --- |
| `scripts/fishing-species/curated/*.txt` | One line per species, written by hand: the common name, group, water, habitats, regions (with introduced ones marked), angling methods, baits, diet and the "about" text. |
| `scripts/fishing-species/overrides.json` | Hand corrections, each with its reason: a Wikidata name when the scientific name used here is filed under another; a family where Wikidata gives two; a NOAA page found under another name; a figure dropped because the automatic reading took the wrong number (for example a size at maturity); and two figures read by hand from the source page, quoted word for word. |
| `scripts/fishing-species/extract.json` | What `fetch` kept from each source, as published: Wikidata item, labels, English names, IUCN status item, families and measurement statements; USGS species number, water type and fact-sheet "Size" line; NOAA page name, its "Quick Facts" length and weight text, and the page's own sentences about size (from "Biology") and depth. It is small enough to commit, so the table can be rebuilt and audited offline. |

## Sources

| Source | Licence | Fetched | Used for |
| --- | --- | --- | --- |
| [Wikidata](https://www.wikidata.org/), through the SPARQL endpoint `query.wikidata.org` | CC0 1.0 (public domain dedication) | 29 November 2026 | Finding each species' item by taxon name (P225, rank species); the family (nearest ancestor of rank family through parent taxon, P171); the IUCN conservation status (P141); English common names (P1843) to check our names; length (P2043) and mass (P2067) where a statement is qualified as a maximum. |
| [USGS Nonindigenous Aquatic Species database](https://nas.er.usgs.gov/) (API `nas.er.usgs.gov/api/v2/species/search` and the species fact sheets) | US federal government work, public domain in the United States | 29 November 2026 | Maximum length (and, rarely, a usual length or a weight) from the fact sheet's "Size" line, for the fish it covers. |
| [NOAA Fisheries species directory](https://www.fisheries.noaa.gov/species-directory) and species pages | US federal government work, public domain in the United States | 29 November 2026 | Maximum and average length and weight from each page's "Quick Facts" or, failing that, its "Biology" sentences ("may reach 40 inches long and 50 pounds"), and a depth range where the page states one in feet. The directory is matched to our species by scientific name. |

Requests used a plain, generic user agent and were spaced out; every answer was cached so no
page was asked for twice.

### Sources considered and not used

- **FishBase and SeaLifeBase**: CC BY-NC. Not used for any figure or text. Where a USGS fact sheet
  credits its size figure to FishBase (Froese and Pauly), the build leaves that figure out.
- **Wikipedia**: CC BY-SA. Read only to check that a fact we already held was right; no sentence
  or list was copied.
- **IUCN Red List assessments**: only the category, as recorded in Wikidata, is used. No assessment
  text is copied.
- **NOAA FishWatch API** (`fishwatch.gov/api/species`): retired; the address now redirects to a
  NOAA web page. The NOAA species pages above were used instead.
- **GBIF**: data licences vary by dataset (CC0, CC BY and CC BY-NC are mixed), so it was not used.
- **Government fisheries pages of Australia, New Zealand, Canada and South Africa**: their
  licences differ from site to site and were not checked one by one, so none was used. This is
  why figures for fish outside the United States' waters are thin.

## Field by field

| Field | How it is made |
| --- | --- |
| `id` | The scientific name in lower case with a hyphen for the space. |
| `name` | Written by hand: the usual English name in British usage (for example "Pike", not "Northern pike"; "Coalfish", not "Pollock"). Checked against Wikidata's English labels and common names. Where a fish is better known by a local name (kahawai, snoek, roman), that name is used and the about text gives the others. |
| `scientific` | Written by hand and checked: each name must find a Wikidata item of rank species whose taxon name (P225) matches. *Opsariichthys platypus* is filed in Wikidata as *Zacco platypus* (see `overrides.json`). |
| `family` | Wikidata: the nearest ancestor of rank family. Where Wikidata gives two (it carries both an older and a newer arrangement for *Chondrostoma* and *Girella*), `overrides.json` picks one. |
| `group` | Written by hand: a plain-word grouping for the catch log. These follow families loosely and are not a classification. |
| `water`, `habitats` | Judgement, from general knowledge of each species. Kept to the obvious: where it spends most of its life and where anglers meet it. |
| `regions`, `native` | Judgement, from general knowledge of each species' range; not taken from a source. Fresh-water fish are placed on continents. Sea fish are placed in their ocean or sea and, where they are caught near land, on the continents whose coasts they live off, so that "Africa, sea shore" finds the fish of African shores. Regions marked "+" in the curated lines are where the fish was introduced by people; `native` lists only the others. |
| `lengthCm` | `max`: NOAA "Quick Facts" ("Up to 51 inches") or the first "Biology" sentence that gives a size after "up to", "may reach", "grow to" and the like, converted from inches or feet and rounded to the nearest centimetre; otherwise the USGS fact-sheet size; otherwise a Wikidata length statement qualified as a maximum (Q10578722) and not marked unconfirmed. `common`: NOAA's "average" figure, or a USGS "common length" or "common to". Lengths are as each source gives them; a few USGS figures are standard length (to the base of the tail) rather than total length. Unqualified Wikidata lengths are not used, because they do not say what they measure. No source → `null`. |
| `weightKg` | `max`: NOAA "Quick Facts" ("Up to 77 pounds") or its "Biology" sentences, read the same way, converted from pounds and rounded to 0.1 kg; otherwise a single weight in a USGS size line; otherwise a Wikidata mass statement qualified as a maximum. `common`: NOAA's "average" figure. No source → `null`. |
| `depthM` | NOAA only: the first sentence on the species page that gives a depth range in feet ("at depths of around 30 to 500 feet"), converted to metres; where it gives only the deepest point ("to depths of up to 810 feet"), `min` is `null`. No such sentence → `null`. |
| `diet` | Judgement: a short, plain list from general knowledge, kept to what is well known. |
| `methods`, `baits` | Judgement, from general angling knowledge of the species and its family, kept to the obvious (trout: fly and spinning; carp: float and ledger; tuna: trolling). Every bait, lure and fly named is explained in `tackle.json`. |
| `status` | Wikidata P141 (best rank), mapped to LC, NT, VU, EN, CR or DD. Any other value, or none, → `null`. |
| `about` | Written for this project in our own words, two to four sentences, British spelling, no figures. It says how to know the fish, where it lives and one thing worth knowing. Statements about decline or recovery were checked against the IUCN status above. It avoids superlatives we cannot back, and says nothing about the law. |
| `sources` | Wikidata for every species; NOAA and USGS where the species has a page there. |

## Coverage (build of 29 November 2026)

481 species. Every one has a Wikidata item, a family and an about text; 130 also cite USGS and 68
NOAA.

| Field | Sourced | `null` |
| --- | --- | --- |
| `lengthCm.max` | 159 | 322 |
| `lengthCm.common` | 5 | 476 |
| `weightKg.max` | 57 | 424 |
| `weightKg.common` | 0 | 481 |
| `depthM` | 20 | 461 |
| `status` | 400 | 81 |

Every NOAA figure was checked by eye against the sentence it came from (they are all in
`extract.json`); the wrong readings found are corrected in `overrides.json`.

## methods.json and tackle.json

General angling knowledge, written in our own words and kept conservative: what each kind of
fishing or piece of tackle is, when it is used, and a tip for a beginner. Line strengths and hook
sizes are given as broad, usual ranges, not rules. Nothing in them is taken from a source, and
they contain no records and no legal rules; `methods.json` says once, plainly, that real fishing
has local rules, seasons and licences, and that the game teaches the idea, not the law.

## Known weak spots

- Figures (length, weight, depth) come only from US government sources and a few Wikidata
  statements, so fish of the United States and its seas are well covered and others mostly have
  none. Depth is the thinnest field.
- Regions, habitats, methods, baits and diet are judgement, not sourced, and are coarse: "asia" and
  "atlantic" cover huge areas.
- The Southern Ocean has very few fish that people catch on a line; the few listed are there to
  show what lives there.
