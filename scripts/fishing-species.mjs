#!/usr/bin/env node
/**
 * Makes the fishing game's species table (apps/web/src/features/games/fishing/data/species.json)
 * from a hand-curated list and a compact extract of facts fetched from open sources.
 *
 *   node scripts/fishing-species.mjs fetch    reads the sources over the network (slow, polite),
 *                                              keeps every raw response in scripts/fishing-species/.cache/
 *                                              (git-ignored) and writes scripts/fishing-species/extract.json
 *   node scripts/fishing-species.mjs build    makes species.json from the curated lines, overrides.json
 *                                              and extract.json; needs no network
 *
 * Inputs, all in scripts/fishing-species/:
 *   curated/*.txt   one species per line, written by hand: names, group, water, habitats, regions,
 *                   methods, baits, diet and the "about" text (see the header of 01-fresh-europe.txt)
 *   overrides.json  per species: the Wikidata item when the scientific name does not find it, a NOAA
 *                   page, a family, a figure to drop because the parse was wrong, or another common
 *                   name the fish goes by (`alsoCalled`; the curated name leads)
 *   extract.json    what fetch kept from each source, as published (text and numbers before conversion)
 *
 * Sources and their licences are in apps/web/src/features/games/fishing/data/SOURCES.md:
 * Wikidata (CC0), the USGS Nonindigenous Aquatic Species database and NOAA Fisheries species pages
 * (US government works, public domain). Nothing is taken from FishBase, SeaLifeBase or Wikipedia text.
 * A figure is only ever copied from a source; with no source the field is null.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const here = path.join(import.meta.dirname, "fishing-species");
const cacheDir = path.join(here, ".cache");
const extractFile = path.join(here, "extract.json");
const overridesFile = path.join(here, "overrides.json");
const wikipediaFiguresFile = path.join(here, "wikipedia-figures.json");
const out = path.resolve(import.meta.dirname, "../apps/web/src/features/games/fishing/data/species.json");
const USER_AGENT = "species-data-builder/1.0 (open data script)";
const PAUSE_MS = 1200;

const command = process.argv[2];
const log = (message) => console.log(`[fishing species] ${message}`);
const fail = (message) => {
  console.error(`[fishing species] ${message}`);
  process.exit(1);
};
const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const slug = (scientific) =>
  scientific
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// ---------- the curated lines ----------

const FIELDS = ["scientific", "name", "group", "water", "habitats", "regions", "methods", "baits", "diet", "about"];

function readCurated() {
  const folder = path.join(here, "curated");
  const species = [];
  for (const file of fs
    .readdirSync(folder)
    .filter((name) => name.endsWith(".txt"))
    .sort()) {
    const lines = fs.readFileSync(path.join(folder, file), "utf8").split("\n");
    lines.forEach((line, at) => {
      if (!line.trim() || line.startsWith("#")) return;
      const parts = line.split(" | ").map((part) => part.trim());
      if (parts.length !== FIELDS.length) fail(`${file}:${at + 1} has ${parts.length} fields, not ${FIELDS.length}`);
      const row = Object.fromEntries(FIELDS.map((field, index) => [field, parts[index]]));
      const list = (text) =>
        text
          .split(",")
          .map((each) => each.trim())
          .filter(Boolean);
      const places = list(row.regions);
      species.push({
        scientific: row.scientific,
        name: row.name,
        group: row.group,
        water: list(row.water),
        habitats: list(row.habitats),
        regions: places.map((place) => place.replace(/^\+/, "")),
        native: places.filter((place) => !place.startsWith("+")),
        methods: list(row.methods),
        baits: list(row.baits),
        diet: row.diet,
        about: row.about,
        where: `${file}:${at + 1}`,
      });
    });
  }
  return species;
}

// ---------- fetching ----------

async function get(url, cacheName, accept = "application/json") {
  const cached = path.join(cacheDir, cacheName);
  if (fs.existsSync(cached)) return { status: 200, body: fs.readFileSync(cached, "utf8"), cached: true };
  await sleep(PAUSE_MS);
  const response = await fetch(url, { headers: { "user-agent": USER_AGENT, accept }, signal: AbortSignal.timeout(60_000) });
  const body = await response.text();
  if (response.status === 200) {
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.writeFileSync(cached, body);
  }
  return { status: response.status, body, cached: false };
}

async function sparql(query, label) {
  // The cache name carries a hash of the query, so a changed batch is fetched again.
  const cacheName = `${label}-${createHash("sha256").update(query).digest("hex").slice(0, 12)}.json`;
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`;
  const { status, body } = await get(url, cacheName, "application/sparql-results+json");
  if (status !== 200) fail(`Wikidata answered ${status} for ${cacheName}`);
  try {
    return JSON.parse(body).results.bindings;
  } catch {
    // A query that runs out of time comes back as 200 with an error part-way through the body.
    fs.rmSync(path.join(cacheDir, cacheName), { force: true });
    fail(`Wikidata sent an unreadable answer for ${cacheName} (probably a timeout); try again`);
  }
}

const IUCN = {
  Q211005: "LC",
  Q719675: "NT",
  Q278113: "VU",
  Q11394: "EN",
  Q219127: "CR",
  Q3245245: "DD",
  Q96377276: "EN", // a second Wikidata item for "endangered", used on some taxa
};
const MAXIMUM = "Q10578722";
const UNCONFIRMED = "Q28831311";
const UNITS = { Q174728: "cm", Q11573: "m", Q174789: "mm", Q11570: "kg", Q41803: "g", Q100995: "lb", Q218593: "in" };
const entity = (uri) => uri?.replace("http://www.wikidata.org/entity/", "");

async function fetchWikidata(species, overrides) {
  const result = {};
  const lookups = species.map((each) => ({
    scientific: each.scientific,
    name: overrides[each.scientific]?.wikidataName ?? each.scientific,
  }));
  const forced = Object.fromEntries(
    species.filter((each) => overrides[each.scientific]?.wikidata).map((each) => [each.scientific, overrides[each.scientific].wikidata]),
  );
  const batchSize = 60;
  for (let at = 0; at < lookups.length; at += batchSize) {
    const batch = lookups.slice(at, at + batchSize);
    const values = batch.map((each) => JSON.stringify(each.name)).join(" ");
    const items = await sparql(
      `SELECT ?name ?item ?links WHERE { VALUES ?name { ${values} } ?item wdt:P225 ?name; wdt:P105 wd:Q7432. ?item wikibase:sitelinks ?links. }`,
      `wikidata/items-${at}`,
    );
    for (const each of batch) {
      const found = items.filter((row) => row.name.value === each.name).sort((a, b) => Number(b.links.value) - Number(a.links.value));
      const qid = forced[each.scientific] ?? entity(found[0]?.item.value);
      if (qid) result[each.scientific] = { qid, lookedUp: each.name };
    }
    log(`Wikidata items ${at + 1}–${at + batch.length}: ${batch.filter((each) => result[each.scientific]).length} found`);
  }
  const qids = Object.values(result).map((each) => each.qid);
  const byQid = Object.fromEntries(Object.entries(result).map(([scientific, each]) => [each.qid, scientific]));
  for (let at = 0; at < qids.length; at += batchSize) {
    const values = qids
      .slice(at, at + batchSize)
      .map((qid) => `wd:${qid}`)
      .join(" ");
    const facts = await sparql(
      `SELECT ?item ?taxon ?label ?enlabel ?status WHERE { VALUES ?item { ${values} }
        OPTIONAL { ?item wdt:P225 ?taxon. }
        OPTIONAL { ?item rdfs:label ?label. FILTER(LANG(?label) = "en-gb") }
        OPTIONAL { ?item rdfs:label ?enlabel. FILTER(LANG(?enlabel) = "en") }
        OPTIONAL { ?item wdt:P141 ?status. } }`,
      `wikidata/facts-${at}`,
    );
    // The family is the nearest ancestor ranked "family" (Q35409), following parent taxon (P171).
    const families = await sparql(
      `SELECT DISTINCT ?item ?familyName WHERE { VALUES ?item { ${values} }
        ?item wdt:P171 ?genus. ?genus wdt:P171* ?family. ?family wdt:P105 wd:Q35409; wdt:P225 ?familyName. }`,
      `wikidata/families-${at}`,
    );
    const names = await sparql(
      `SELECT ?item ?common WHERE { VALUES ?item { ${values} } ?item wdt:P1843 ?common. FILTER(LANG(?common) IN ("en", "en-gb")) }`,
      `wikidata/names-${at}`,
    );
    const measures = await sparql(
      `SELECT ?item ?property ?statement ?amount ?unit ?qualifier ?qualifierValue ?statedIn WHERE { VALUES ?item { ${values} }
        VALUES (?property ?p ?psv) { ("length" p:P2043 psv:P2043) ("mass" p:P2067 psv:P2067) }
        ?item ?p ?statement. ?statement ?psv [ wikibase:quantityAmount ?amount; wikibase:quantityUnit ?unit ].
        OPTIONAL { ?statement ?pq ?qualifierValue. ?qualifier wikibase:qualifier ?pq. }
        OPTIONAL { ?statement prov:wasDerivedFrom/pr:P248 ?statedIn. } }`,
      `wikidata/measures-${at}`,
    );
    for (const row of facts) {
      const entry = result[byQid[entity(row.item.value)]];
      if (!entry) continue;
      entry.taxon = row.taxon?.value ?? entry.taxon ?? null;
      entry.label = row.label?.value ?? entry.label ?? row.enlabel?.value ?? null;
      if (row.status) entry.statuses = [...new Set([...(entry.statuses ?? []), entity(row.status.value)])];
    }
    for (const row of families) {
      const entry = result[byQid[entity(row.item.value)]];
      if (entry) entry.families = [...new Set([...(entry.families ?? []), row.familyName.value])];
    }
    for (const row of names) {
      const entry = result[byQid[entity(row.item.value)]];
      if (entry) entry.names = [...new Set([...(entry.names ?? []), row.common.value])];
    }
    const statements = {};
    for (const row of measures) {
      const id = row.statement.value;
      const qid = entity(row.item.value);
      statements[id] ??= {
        qid,
        property: row.property.value,
        amount: Number(row.amount.value),
        unit: UNITS[entity(row.unit.value)] ?? entity(row.unit.value),
        qualifiers: [],
        statedIn: [],
      };
      if (row.qualifierValue) statements[id].qualifiers.push(entity(row.qualifierValue.value));
      if (row.statedIn) statements[id].statedIn.push(entity(row.statedIn.value));
    }
    for (const statement of Object.values(statements)) {
      const entry = result[byQid[statement.qid]];
      if (!entry) continue;
      const { qid, ...kept } = statement;
      kept.qualifiers = [...new Set(kept.qualifiers)];
      kept.statedIn = [...new Set(kept.statedIn)];
      entry.measures = [...(entry.measures ?? []), kept];
    }
    log(`Wikidata facts ${at + 1}–${Math.min(at + batchSize, qids.length)}`);
  }
  return result;
}

function cleanText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&ndash;/g, "–")
    .replace(/&#\d+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchUsgs(species) {
  const result = {};
  for (const each of species) {
    const [genus, name] = each.scientific.split(" ");
    const search = await get(
      `https://nas.er.usgs.gov/api/v2/species/search?genus=${encodeURIComponent(genus)}&species=${encodeURIComponent(name)}`,
      `usgs/search-${slug(each.scientific)}.json`,
    );
    if (search.status !== 200) {
      log(`USGS search answered ${search.status} for ${each.scientific}`);
      continue;
    }
    const match = JSON.parse(search.body).results?.find(
      (row) => row.genus === genus && row.species === name && !row.subspecies && row.group === "Fishes",
    );
    if (!match) continue;
    const sheet = await get(
      `https://nas.er.usgs.gov/queries/FactSheet.aspx?speciesID=${match.speciesID}`,
      `usgs/factsheet-${match.speciesID}.html`,
      "text/html",
    );
    const text = sheet.status === 200 ? cleanText(sheet.body) : "";
    const size = text.match(/Size:\s*([^.]*?(?:\d[^.]*?)?)(?:\.\s|\s+Native Range:)/)?.[1]?.trim() ?? null;
    result[each.scientific] = {
      speciesID: match.speciesID,
      common: match.common_name,
      nativeExotic: match.native_exotic,
      water: match["Fresh/Marine/Brackish"],
      size,
    };
    log(`USGS ${each.scientific}: ${size ?? "no size"}`);
  }
  return result;
}

async function fetchNoaa(species, overrides) {
  const directory = {};
  for (let page = 0; page < 30; page++) {
    const listing = await get(
      `https://www.fisheries.noaa.gov/species-directory?items_per_page=100&page=${page}`,
      `noaa/directory-${page}.html`,
      "text/html",
    );
    if (listing.status !== 200) break;
    const rows = [...listing.body.matchAll(/href="\/species\/([a-z0-9-]+)"[^>]*>[^<]*<\/a><\/div>\s*<div class="italic">([^<]+)<\/div>/g)];
    if (rows.length === 0) break;
    for (const [, page, scientific] of rows) directory[scientific.trim()] ??= page;
  }
  log(`NOAA directory lists ${Object.keys(directory).length} species`);
  const result = {};
  for (const each of species) {
    const page = overrides[each.scientific]?.noaa ?? directory[each.scientific];
    if (!page) continue;
    const sheet = await get(`https://www.fisheries.noaa.gov/species/${page}`, `noaa/species-${page}.html`, "text/html");
    if (sheet.status !== 200) {
      log(`NOAA answered ${sheet.status} for ${page}`);
      continue;
    }
    const text = cleanText(sheet.body);
    const facts = text.match(/Quick Facts (.*?) Region /)?.[1] ?? "";
    const weight = facts.match(/Weight (.*?)(?= Length | Lifespan |$)/)?.[1]?.trim() ?? null;
    const length = facts.match(/Length (.*?)(?= Lifespan | Weight |$)/)?.[1]?.trim() ?? null;
    // The page's own sentences about size and depth, kept whole so the build can be checked by eye.
    const section = (from, to) => {
      const start = text.indexOf(` ${from} `);
      if (start < 0) return "";
      const ends = to.map((name) => text.indexOf(` ${name} `, start + from.length + 2)).filter((at) => at > 0);
      return text.slice(start + from.length + 2, ends.length ? Math.min(...ends) : start + 3000);
    };
    const sentencesOf = (part) => part.split(/(?<=[.!?])\s+(?=[A-Z])/);
    const biology = section("Biology", ["Where They Live", "Predators and Prey", "Life Cycle", "Behavior"]);
    const living = section("Where They Live", ["Lifespan", "Biology", "Predators and Prey", "Life Cycle"]);
    const growth = sentencesOf(biology)
      .filter((line) => /\b(?:inches|feet|pounds)\b/.test(line))
      .slice(0, 4);
    const depth = sentencesOf(`${living} ${biology}`)
      .filter((line) => /\bfeet\b/.test(line) && /\b(?:deep|depths?)\b/.test(line))
      .slice(0, 4);
    result[each.scientific] = { page, weight, length, growth, depth };
    log(`NOAA ${each.scientific}: ${length ?? "-"} / ${weight ?? "-"} / ${growth.length} size and ${depth.length} depth lines`);
  }
  return result;
}

// ---------- Wikipedia: single measurements only, read as facts ----------

/** The English Wikipedia article for each Wikidata item, from Wikidata's sitelinks. */
async function wikipediaTitles(qids) {
  const titles = {};
  for (let at = 0; at < qids.length; at += 100) {
    const values = qids
      .slice(at, at + 100)
      .map((qid) => `wd:${qid}`)
      .join(" ");
    const rows = await sparql(
      `SELECT ?item ?title WHERE { VALUES ?item { ${values} } ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?title. }`,
      `wikidata/enwiki-${at}`,
    );
    for (const row of rows) titles[entity(row.item.value)] = row.title.value;
  }
  return titles;
}

/** Wikipedia's API rate-limits anonymous scripts; wait as long as it asks, then try again. */
async function getWikipedia(url, cacheName) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const cached = path.join(cacheDir, cacheName);
    if (fs.existsSync(cached)) return JSON.parse(fs.readFileSync(cached, "utf8"));
    await sleep(PAUSE_MS * 2);
    let response;
    let body;
    try {
      response = await fetch(url, {
        headers: { "user-agent": USER_AGENT, accept: "application/json" },
        signal: AbortSignal.timeout(90_000),
      });
      body = await response.text();
    } catch (error) {
      log(`Wikipedia request failed (${error.name}); trying again`);
      continue; // a request that hangs or drops is tried again
    }
    if (response.status === 429) {
      const wait = Math.min(Number(response.headers.get("retry-after") ?? 5), 120);
      log(`Wikipedia asks us to wait ${wait} s`);
      await sleep((wait + 1) * 1000 * (attempt + 1));
      continue;
    }
    if (response.status !== 200) fail(`Wikipedia answered ${response.status} for ${cacheName}`);
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.writeFileSync(cached, body);
    return JSON.parse(body);
  }
  fail(`Wikipedia kept refusing ${cacheName}; try again later`);
}

/** Plain text of a wikitext sentence: links unwrapped, {{convert}} kept as "60 cm", other templates dropped. */
function plainWikitext(text) {
  let out = text
    .replace(
      /\{\{\s*(?:convert|cvt)\s*\|\s*([\d.,]+)\s*\|\s*(?:(?:-|–|to|and)\s*\|\s*([\d.,]+)\s*\|\s*)?([a-z]+)[^{}]*\}\}/gi,
      (_, a, b, unit) => (b ? `${a}–${b} ${unit}` : `${a} ${unit}`),
    )
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/'''?/g, "")
    .replace(/&nbsp;/g, " ");
  for (let pass = 0; pass < 4; pass++) out = out.replace(/\{\{[^{}]*\}\}/g, "");
  return out.replace(/\s+/g, " ").trim();
}

const SIZE_UNITS = String.raw`(cm|mm|m|in|ft|kg|g|lb|metres|meters|centimetres|centimeters|kilograms|pounds|inches|feet)`;

/**
 * Sentences of an article that state a size, weight or depth, each with the references cited right
 * after it. Only these are kept in extract.json; whether one is used is decided by hand in
 * wikipedia-figures.json.
 */
function sizeSentences(wikitext) {
  const refs = {};
  for (const m of wikitext.matchAll(/<ref\s+name\s*=\s*"?([^">/]+)"?\s*>([\s\S]*?)<\/ref>/gi)) refs[m[1].trim()] = m[2];
  // Swap each reference for a marker first, so splitting into sentences stays simple and fast.
  const cited = [];
  const body = wikitext
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref(?:\s+name\s*=\s*"?([^">/]+)"?)?[^>]*?(?:\/>|>([\s\S]*?)<\/ref>)/gi, (_, name, content) => {
      const raw = content ?? refs[name?.trim()] ?? `(reference ${name})`;
      // Keep the citation template's name and its title, author or website, so the source can be named.
      const template = raw.match(/\{\{\s*([^|}]+)/)?.[1]?.trim();
      const field = (key) => raw.match(new RegExp(`\\|\\s*${key}\\s*=\\s*([^|}]+)`, "i"))?.[1]?.trim();
      const named = [
        template,
        field("title"),
        field("last1?") ?? field("author"),
        field("website") ?? field("journal") ?? field("publisher"),
      ];
      const label = named.filter(Boolean).join(" · ") || plainWikitext(raw);
      cited.push(label.slice(0, 120));
      return ` ⟦${cited.length - 1}⟧`;
    });
  const found = [];
  for (const part of body.split(/(?<=[.!?](?: ⟦\d+⟧)*)\s+(?=[A-Z[{'])/)) {
    const citations = [...part.matchAll(/⟦(\d+)⟧/g)].map((m) => cited[Number(m[1])]);
    const sentence = plainWikitext(part.replace(/ ?⟦\d+⟧/g, ""));
    if (sentence.length > 400 || sentence.startsWith("|") || sentence.startsWith("{")) continue;
    if (!new RegExp(String.raw`\d\s*${SIZE_UNITS}\b`).test(sentence)) continue;
    if (!/maxim|up to|reach|grow|record|largest|length|long|weigh|depth|deep|typical|usual|average|common/i.test(sentence)) continue;
    // Only the figures and the names of the cited sources are kept, never Wikipedia's wording.
    const figures = [...sentence.matchAll(new RegExp(String.raw`(\d[\d,]*(?:\.\d+)?)\s*${SIZE_UNITS}`, "g"))].map((m) => `${m[1]} ${m[2]}`);
    found.push({ figures, citations });
  }
  return found.slice(0, 8);
}

async function fetchWikipedia(wikidata) {
  const qids = Object.values(wikidata).map((each) => each.qid);
  const titles = await wikipediaTitles(qids);
  const result = {};
  const entries = Object.entries(wikidata).filter(([, each]) => titles[each.qid]);
  for (let at = 0; at < entries.length; at += 20) {
    const batch = entries.slice(at, at + 20);
    const names = batch.map(([, each]) => titles[each.qid]);
    const url =
      "https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=revisions" +
      `&rvprop=ids|timestamp|content&rvslots=main&titles=${encodeURIComponent(names.join("|"))}`;
    const answer = await getWikipedia(url, `wikipedia/batch-${createHash("sha256").update(url).digest("hex").slice(0, 12)}.json`);
    const pages = Object.fromEntries((answer.query?.pages ?? []).map((page) => [page.title, page]));
    const renamed = Object.fromEntries((answer.query?.redirects ?? []).map((r) => [r.from, r.to]));
    const normal = Object.fromEntries((answer.query?.normalized ?? []).map((r) => [r.from, r.to]));
    for (const [scientific, each] of batch) {
      let title = titles[each.qid];
      title = normal[title] ?? title;
      title = renamed[title] ?? title;
      let page = pages[title];
      if (!page?.revisions?.[0]) {
        // A batch that is too large comes back with some pages left out; ask for those one by one.
        const one =
          "https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=revisions" +
          `&rvprop=ids|timestamp|content&rvslots=main&titles=${encodeURIComponent(titles[each.qid])}`;
        const single = await getWikipedia(one, `wikipedia/page-${slug(scientific)}.json`);
        page = single.query?.pages?.[0];
      }
      const revision = page?.revisions?.[0];
      if (!revision) continue;
      result[scientific] = {
        title: page.title,
        revid: revision.revid,
        timestamp: revision.timestamp,
        sentences: sizeSentences(revision.slots.main.content),
      };
    }
    log(`Wikipedia ${at + 1}–${at + batch.length}`);
  }
  return result;
}

// ---------- Fishes of Australia (Museums Victoria; CC BY 3.0 AU) ----------

/**
 * Fishes of Australia has no search a script may use (robots.txt disallows /search), so this walks
 * its classification as its sitemap lists it: family pages, then the genus pages of our genera,
 * then the species pages of our species. Its robots.txt asks for a second between requests.
 */
async function fetchFishesOfAustralia(species) {
  const base = "https://fishesofaustralia.net.au";
  const page = (kind, id) => get(`${base}/home/${kind}/${id}`, `foa/${kind}-${id}.html`, "text/html");
  const sitemap = await get(`${base}/sitemap.xml`, "foa/sitemap.xml", "application/xml");
  const familyIds = [...new Set([...sitemap.body.matchAll(/\/family\/(\d+)/g)].map((m) => m[1]))];
  const wantedGenera = new Set(species.map((each) => each.scientific.split(" ")[0]));
  const wanted = new Set(species.map((each) => each.scientific));
  const genusIds = new Map();
  for (const id of familyIds) {
    const family = await page("family", id);
    if (family.status !== 200) continue;
    for (const m of family.body.matchAll(/href="\/home\/genus\/(\d+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const genus = cleanText(m[2]).split(/[\s(]/)[0];
      if (wantedGenera.has(genus)) genusIds.set(m[1], genus);
    }
  }
  log(`Fishes of Australia: ${familyIds.length} families, ${genusIds.size} of our genera`);
  const speciesIds = {};
  for (const [id, genusName] of genusIds) {
    const genus = await page("genus", id);
    if (genus.status !== 200) continue;
    for (const m of genus.body.matchAll(/href="\/home\/species\/(\d+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const name = `${genusName} ${cleanText(m[2]).split(" ")[0]}`;
      if (wanted.has(name)) speciesIds[name] ??= m[1];
    }
  }
  const result = {};
  for (const [scientific, id] of Object.entries(speciesIds)) {
    const sheet = await page("species", id);
    if (sheet.status !== 200) continue;
    const text = cleanText(sheet.body);
    const facts = text.match(/Quick Facts (.*?) Species Image Gallery/)?.[1] ?? "";
    // "Quick Facts" is a run of "Label: value" pairs; keep the first of each label (some pages repeat
    // a label on a later, unrelated value). The build accepts a value only in the expected form.
    const pairs = {};
    const labels = [
      ...facts.matchAll(
        /(?:^|\s)(CAAB Code|Conservation|Depth|Habitat|Max Size|Max weight|Native|Fishing|Feeding|Aquarium|Danger|Remarks):\s/gi,
      ),
    ];
    labels.forEach((label, index) => {
      const start = label.index + label[0].length;
      const end = index + 1 < labels.length ? labels[index + 1].index : facts.length;
      pairs[label[1].toLowerCase()] ??= facts.slice(start, end).trim();
    });
    result[scientific] = {
      id,
      size: pairs["max size"] ?? null,
      weight: pairs["max weight"] ?? null,
      depth: pairs.depth ?? null,
      cite: text.match(/Cite this page as: (.*?), accessed/)?.[1]?.trim() ?? null,
    };
    log(
      `Fishes of Australia ${scientific}: ${result[scientific].size ?? "-"} / ${result[scientific].weight ?? "-"} / ${result[scientific].depth ?? "-"}`,
    );
  }
  return result;
}

// ---------- building ----------

const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;
const toCm = (amount, unit) =>
  ({ cm: amount, mm: amount / 10, m: amount * 100, in: amount * 2.54, inches: amount * 2.54, feet: amount * 30.48 })[unit];
const toKg = (amount, unit) => ({ kg: amount, g: amount / 1000, lb: amount * 0.45359237, pounds: amount * 0.45359237 })[unit];
const number = (text) => Number(text.replace(/,/g, ""));

/** NOAA Quick Facts such as "Up to 51 inches", "Average 20 inches, up to 4 feet", "Up to 1,500 pounds". */
function parseNoaaFigure(text, kind) {
  if (!text) return {};
  const clean = text
    .replace(/(\d)\s*½/g, "$1.5")
    .replace(/(\d)\s*¼/g, "$1.25")
    .replace(/(\d)\s*¾/g, "$1.75");
  const units = kind === "length" ? "inches|inch|feet|foot" : "pounds|pound";
  const convert = (amount, unit) =>
    kind === "length" ? toCm(amount, unit.replace(/^inch$/, "inches").replace(/^foot$/, "feet")) : toKg(amount, "pounds");
  const cue = String.raw`(?:up to|may reach|can reach|reach(?:es|ing)?|can grow (?:up )?to|grows? (?:up )?to|as (?:long|large|big|heavy) as|maximum (?:of )?)`;
  const hedge = String.raw`(?:about |approximately |around |nearly |more than |over )?`;
  // After a cue such as "up to" or "may reach", the first figure of each kind in the same clause:
  // "may reach 40 inches long and 50 pounds", "up to 16.5 inches and 2.2 pounds".
  let max = null;
  for (const clause of clean.split(/;|, but |\. /)) {
    const at = clause.search(new RegExp(cue, "i"));
    if (at < 0) continue;
    const found = clause.slice(at).match(new RegExp(String.raw`${hedge}([\d.,]+)\s*(${units})\b`, "i"));
    if (found) {
      max = convert(number(found[1]), found[2].toLowerCase());
      break;
    }
  }
  const usual = clean.match(
    new RegExp(String.raw`(?:average|averages|usually|typically|commonly)\s+(?:of\s+)?${hedge}([\d.,]+)\s*(${units})\b`, "i"),
  );
  const common = usual ? convert(number(usual[1]), usual[2].toLowerCase()) : null;
  return { max: max ?? null, common: common ?? null };
}

/** NOAA sentences such as "found at 30 to 620 feet deep" or "at depths of up to 3,000 feet" → metres. */
function parseNoaaDepth(lines) {
  const metres = (feet) => Math.round(number(feet) * 0.3048);
  for (const line of lines) {
    const range = line.match(/([\d,]+)\s*(?:feet\s+)?(?:to|and|-|–)\s*([\d,]+)\s*feet/i);
    if (range) return { min: metres(range[1]), max: metres(range[2]), line };
    const deepest = line.match(
      /(?:up to|as deep as|down to|to depths of|depths of up to)\s+(?:about |around |approximately )?([\d,]+)\s*feet/i,
    );
    if (deepest) return { min: null, max: metres(deepest[1]), line };
  }
  return null;
}

/**
 * A USGS fact-sheet "Size:" line. Most give the largest recorded length ("69 cm", "Up to 62 cm TL",
 * "84 cm total maximum length"); a few also give a usual length or a weight. A range of lengths
 * ("grows to 120 to 220 mm") is a usual size, never a maximum; a range of weights is left out.
 */
function parseUsgsSize(text) {
  if (!text) return {};
  const length = String.raw`([\d.,]+)\s*(cm|mm|m)\b`;
  const pick = (re) => {
    const found = text.match(re);
    return found ? toCm(number(found[1]), found[2]) : null;
  };
  const max =
    pick(new RegExp(String.raw`maximum(?: size| length)?(?:\s*:|\s+of|\s+to|\s+about|\s+exceeds)*\s*${length}`, "i")) ??
    pick(new RegExp(`${length}[^,;(]*?maximum`, "i")) ??
    pick(new RegExp(String.raw`^(?:up to|to|to about|about)?\s*${length}(?!\s*(?:to|-|–)\s*\d)`, "i"));
  const common =
    pick(new RegExp(String.raw`${length}\s*common length`, "i")) ?? pick(new RegExp(String.raw`(?:common to|averages)\s*${length}`, "i"));
  const kg = text.match(/(?<![\d.,]\s*(?:-|–|to)\s*)(?<![\d.,])([\d.,]+)\s*kg\b(?!\s*(?:-|–|to)\s*\d)/i);
  const rangeOfKg = /[\d.,]+\s*(?:-|–|to)\s*[\d.,]+\s*kg/i.test(text);
  return { max, common, weightMax: kg && !rangeOfKg ? number(kg[1]) : null };
}

/** Fishes of Australia "Max Size", such as "8 cm TL", "3.65m TL; 350 kg", "72cm TL; commonly 35cm". */
function parseFoaSize(size, weightText) {
  if (!size && !weightText) return {};
  const text = size ?? "";
  const length = text.match(/^(?:to\s+)?([\d.,]+)\s*(cm|mm|m)\b/i);
  const usual = text.match(/commonly\s+(?:to\s+)?([\d.,]+)\s*(cm|mm|m)\b/i);
  const kg = `${text} ${weightText ?? ""}`.match(/(?<![\d.,]\s*(?:-|–|to)\s*)([\d.,]+)\s*kg\b/i);
  return {
    max: length ? toCm(number(length[1]), length[2]) : null,
    common: usual ? toCm(number(usual[1]), usual[2]) : null,
    weightMax: kg ? number(kg[1]) : null,
  };
}

/** Fishes of Australia "Depth", such as "0-50 m", "0-150m (to >1000m)", "0-200+ m", "100-900 metres". */
function parseFoaDepth(text) {
  const range = text?.match(/^([\d,]+)\s*(?:-|–)\s*([\d,]+)\+?\s*(?:m|metres)\b/);
  return range ? { min: number(range[1]), max: number(range[2]) } : null;
}

function build() {
  const species = readCurated();
  const overrides = readJson(overridesFile, {});
  const wikipediaFigures = readJson(wikipediaFiguresFile, {});
  const extract = readJson(extractFile, null);
  if (!extract) fail("scripts/fishing-species/extract.json is missing: run `node scripts/fishing-species.mjs fetch` first.");
  const notes = [];
  const rows = species.map((each) => {
    const override = overrides[each.scientific] ?? {};
    const wd = extract.wikidata[each.scientific];
    const usgs = extract.usgs[each.scientific];
    const noaa = extract.noaa[each.scientific];
    const foa = extract.foa?.[each.scientific];
    const wp = extract.wikipedia?.[each.scientific];
    const wiki = wikipediaFigures[each.scientific];
    const sources = [];

    const families = wd?.families ?? [];
    const family = override.family ?? (families.length === 1 ? families[0] : null);
    if (!family) notes.push(`${each.scientific}: family ${families.length ? `ambiguous (${families.join(", ")})` : "not found"}`);

    const statuses = (wd?.statuses ?? []).map((qid) => IUCN[qid]).filter(Boolean);
    const status = statuses.length === 1 ? statuses[0] : null;
    if (statuses.length > 1) notes.push(`${each.scientific}: several IUCN statuses ${statuses.join(", ")}, left out`);

    // Lengths, weights and depth. Each field takes the first source in this order that gives it:
    // NOAA, USGS, Fishes of Australia, a Wikidata statement marked as a maximum, then a figure read
    // by hand from the species' Wikipedia article (wikipedia-figures.json). `from` records which.
    const length = { common: null, max: null };
    const weight = { common: null, max: null };
    let depth = null;
    const from = {};
    const offer = (figure, part, field, value, source) => {
      if (figure[part] === null && value) {
        figure[part] = value;
        from[field] = source;
      }
    };
    // NOAA's "Quick Facts" first, then the size sentences in its "Biology" section.
    const fromNoaa = (field, kind) => {
      const facts = parseNoaaFigure(noaa?.[field], kind);
      const prose = parseNoaaFigure((noaa?.growth ?? []).join(" "), kind);
      return { max: facts.max ?? prose.max, common: facts.common ?? prose.common };
    };
    // A figure read by hand from a source page where the automatic reading picked the wrong number;
    // overrides.json quotes the sentence it comes from and names the source.
    if (override.lengthMax)
      offer(length, "max", "lengthCm.max", toCm(override.lengthMax.value, override.lengthMax.unit), override.lengthMax.source);
    if (override.weightMax)
      offer(weight, "max", "weightKg.max", toKg(override.weightMax.value, override.weightMax.unit), override.weightMax.source);
    const noaaLength = override.dropNoaaLength || !noaa ? {} : fromNoaa("length", "length");
    const noaaWeight = override.dropNoaaWeight || !noaa ? {} : fromNoaa("weight", "weight");
    offer(length, "max", "lengthCm.max", noaaLength.max, "noaa");
    offer(length, "common", "lengthCm.common", noaaLength.common, "noaa");
    offer(weight, "max", "weightKg.max", noaaWeight.max, "noaa");
    offer(weight, "common", "weightKg.common", noaaWeight.common, "noaa");
    const noaaDepth = override.dropNoaaDepth ? null : parseNoaaDepth(noaa?.depth ?? []);
    if (noaaDepth) {
      depth = { min: noaaDepth.min, max: noaaDepth.max };
      from.depthM = "noaa";
    }
    // A USGS size that USGS itself credits to FishBase is left out: FishBase's data are CC BY-NC.
    const fromFishBase = /froese|fishbase/i.test(usgs?.size ?? "");
    if (fromFishBase) notes.push(`${each.scientific}: USGS size credited to FishBase, left out`);
    if (!override.dropUsgsSize && !fromFishBase) {
      const size = parseUsgsSize(usgs?.size);
      offer(length, "max", "lengthCm.max", size.max, "usgs");
      offer(length, "common", "lengthCm.common", size.common, "usgs");
      offer(weight, "max", "weightKg.max", size.weightMax, "usgs");
    }
    if (foa && !override.dropFoa) {
      const size = override.dropFoaSize ? {} : parseFoaSize(foa.size, foa.weight);
      offer(length, "max", "lengthCm.max", size.max, "foa");
      offer(length, "common", "lengthCm.common", size.common, "foa");
      offer(weight, "max", "weightKg.max", size.weightMax, "foa");
      const range = parseFoaDepth(foa.depth);
      if (!depth && range) {
        depth = range;
        from.depthM = "foa";
      }
    }
    for (const measure of wd?.measures ?? []) {
      // Only a statement qualified as a maximum, and not marked unconfirmed, says what the figure is.
      if (!measure.qualifiers.includes(MAXIMUM) || measure.qualifiers.includes(UNCONFIRMED) || override.dropWikidataMeasures) continue;
      if (measure.property === "length") offer(length, "max", "lengthCm.max", toCm(measure.amount, measure.unit), "wikidata");
      if (measure.property === "mass") offer(weight, "max", "weightKg.max", toKg(measure.amount, measure.unit), "wikidata");
    }
    if (wiki && wp) {
      // [value, unit, n]: the figure as the n-th size sentence of the recorded revision gives it.
      const checked = (entry, field) => {
        const sentence = wp.sentences[entry.at(-1)];
        const whole = String(Math.trunc(entry[0]));
        if (!sentence?.figures.some((figure) => figure.replace(/,/g, "").startsWith(whole))) {
          fail(
            `wikipedia-figures.json: ${each.scientific} ${field} ${entry[0]} is not in size sentence ${entry.at(-1)} of revision ${wp.revid}`,
          );
        }
        if (sentence.citations.some((cite) => /fishbase|froese|sealifebase/i.test(cite))) {
          fail(`wikipedia-figures.json: ${each.scientific} ${field} cites FishBase or SeaLifeBase`);
        }
        return entry;
      };
      const unitOf = (unit) => ({ ft: "feet", lb: "pounds" })[unit] ?? unit;
      if (wiki.lengthMax)
        offer(length, "max", "lengthCm.max", toCm(checked(wiki.lengthMax, "lengthMax")[0], unitOf(wiki.lengthMax[1])), "wikipedia");
      if (wiki.lengthCommon) {
        offer(
          length,
          "common",
          "lengthCm.common",
          toCm(checked(wiki.lengthCommon, "lengthCommon")[0], unitOf(wiki.lengthCommon[1])),
          "wikipedia",
        );
      }
      if (wiki.weightMax)
        offer(weight, "max", "weightKg.max", toKg(checked(wiki.weightMax, "weightMax")[0], unitOf(wiki.weightMax[1])), "wikipedia");
      if (wiki.depth && !depth) {
        const [min, max, unit] = checked(wiki.depth.slice(1), "depth") && wiki.depth;
        const metres = (value) => (value === null ? null : unit === "ft" ? Math.round(value * 0.3048) : value);
        depth = { min: metres(min), max: metres(max) };
        from.depthM = "wikipedia";
      }
    }
    for (const [figure, field] of [
      [length, "lengthCm"],
      [weight, "weightKg"],
    ]) {
      if (figure.common !== null && figure.max !== null && figure.common > figure.max) {
        notes.push(`${each.scientific}: common ${figure.common} above max ${figure.max}, common left out`);
        figure.common = null;
        delete from[`${field}.common`];
      }
    }

    // Each source says which fields it supports, so a reader can see where every number came from.
    const fieldsFrom = (source) =>
      Object.entries(from)
        .filter(([, each]) => each === source)
        .map(([field]) => field)
        .sort();
    if (wd) {
      const fields = [...(family ? ["family"] : []), ...(status ? ["status"] : []), ...fieldsFrom("wikidata")];
      sources.push({ name: "Wikidata", id: wd.qid, url: `https://www.wikidata.org/wiki/${wd.qid}`, fields });
    }
    if (noaa)
      sources.push({
        name: "NOAA Fisheries",
        id: noaa.page,
        url: `https://www.fisheries.noaa.gov/species/${noaa.page}`,
        fields: fieldsFrom("noaa"),
      });
    if (usgs) {
      sources.push({
        name: "USGS Nonindigenous Aquatic Species",
        id: String(usgs.speciesID),
        url: `https://nas.er.usgs.gov/queries/FactSheet.aspx?speciesID=${usgs.speciesID}`,
        fields: fieldsFrom("usgs"),
      });
    }
    if (foa && fieldsFrom("foa").length) {
      sources.push({
        name: "Fishes of Australia",
        id: foa.id,
        url: `https://fishesofaustralia.net.au/home/species/${foa.id}`,
        fields: fieldsFrom("foa"),
        credit: `${foa.cite ?? "Fishes of Australia"}, Fishes of Australia, Museums Victoria, CC BY 3.0 AU`,
      });
    }
    if (wp && fieldsFrom("wikipedia").length) {
      sources.push({
        name: "Wikipedia (fact only)",
        id: String(wp.revid),
        url: `https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(wp.title.replace(/ /g, "_"))}&oldid=${wp.revid}`,
        fields: fieldsFrom("wikipedia"),
        credit: `"${wp.title}", English Wikipedia, revision ${wp.revid} of ${wp.timestamp.slice(0, 10)}; figures only, no text`,
      });
    }
    const tidy = (figure, places) =>
      figure.common === null && figure.max === null
        ? null
        : {
            common: figure.common === null ? null : round(figure.common, places),
            max: figure.max === null ? null : round(figure.max, places),
          };
    return {
      id: slug(each.scientific),
      name: each.name,
      // Other common names, for the few fish that have one as accepted as the name that leads.
      ...(Array.isArray(override.alsoCalled) && override.alsoCalled.length > 0 ? { alsoCalled: override.alsoCalled } : {}),
      scientific: each.scientific,
      family,
      group: each.group,
      water: each.water,
      habitats: each.habitats,
      regions: each.regions,
      native: each.native,
      lengthCm: tidy(length, 0),
      weightKg: tidy(weight, 1),
      depthM: depth,
      diet: each.diet,
      methods: each.methods,
      baits: each.baits,
      status,
      about: each.about,
      sources,
    };
  });
  rows.sort((a, b) => a.name.localeCompare(b.name, "en-GB"));
  const json = `[\n${rows.map((row) => JSON.stringify(row)).join(",\n")}\n]\n`;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, json);
  for (const note of notes) log(note);
  const count = (pick) => rows.filter(pick).length;
  log(
    `${rows.length} species, ${Math.round(json.length / 1024)} KB: length ${count((r) => r.lengthCm)}, weight ${count((r) => r.weightKg)}, ` +
      `depth ${count((r) => r.depthM)}, status ${count((r) => r.status)}, family ${count((r) => r.family)}`,
  );
}

async function fetchAll() {
  const species = readCurated();
  const overrides = readJson(overridesFile, {});
  const only = process.argv[3];
  const extract = readJson(extractFile, { fetched: {}, wikidata: {}, usgs: {}, noaa: {}, wikipedia: {} });
  const today = new Date().toISOString().slice(0, 10);
  if (!only || only === "wikidata") {
    extract.wikidata = await fetchWikidata(species, overrides);
    extract.fetched.wikidata = today;
  }
  if (!only || only === "usgs") {
    extract.usgs = await fetchUsgs(species);
    extract.fetched.usgs = today;
  }
  if (!only || only === "noaa") {
    extract.noaa = await fetchNoaa(species, overrides);
    extract.fetched.noaa = today;
  }
  if (!only || only === "foa") {
    extract.foa = await fetchFishesOfAustralia(species);
    extract.fetched.foa = today;
  }
  if (!only || only === "wikipedia") {
    extract.wikipedia = await fetchWikipedia(extract.wikidata);
    extract.fetched.wikipedia = today;
  }
  const sorted = (record) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
  const compact = {
    fetched: extract.fetched,
    wikidata: sorted(extract.wikidata),
    usgs: sorted(extract.usgs),
    noaa: sorted(extract.noaa),
    foa: sorted(extract.foa ?? {}),
    wikipedia: sorted(extract.wikipedia ?? {}),
  };
  fs.writeFileSync(extractFile, `${JSON.stringify(compact, null, 1)}\n`);
  const missing = species.filter((each) => !extract.wikidata[each.scientific]).map((each) => each.scientific);
  log(`Wikidata found ${species.length - missing.length} of ${species.length}${missing.length ? `; missing: ${missing.join(", ")}` : ""}`);
}

if (command === "fetch") await fetchAll();
else if (command === "build") build();
else {
  const text = fs.readFileSync(import.meta.filename, "utf8");
  console.log(text.slice(text.indexOf("/**") + 3, text.indexOf("*/")).replace(/^ \* ?/gm, ""));
  process.exit(command ? 1 : 0);
}
