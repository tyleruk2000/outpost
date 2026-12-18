#!/usr/bin/env node
/**
 * Makes the fishing game's food facts (apps/web/src/features/games/fishing/data/food.json): for each
 * species, kcal per 100 g of raw flesh where USDA FoodData Central has the species, matched by its
 * scientific name, with the match recorded; and an "eaten / not usually eaten / do not eat" line with a
 * plain safety note, which is judgement (the rules are below and in SOURCES.md).
 *
 *   node scripts/fishing-food.mjs fetch   downloads FoodData Central's SR Legacy bulk download (JSON, about
 *                                          13 MB zipped) into scripts/fishing-species/.cache/ (git-ignored), and
 *                                          writes scripts/fishing-species/usda-extract.json: every Finfish and
 *                                          Shellfish food that has a scientific name, with its kcal per 100 g
 *   node scripts/fishing-food.mjs build   makes food.json from usda-extract.json, usda-synonyms.json and
 *                                          species.json; needs no network
 *
 * FoodData Central is a US government work in the public domain (CC0). Its API needs a key, so the bulk
 * download is used instead; it is read once, with a plain user agent. Nothing is estimated: a species with
 * no match has no figure.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const here = path.join(import.meta.dirname, "fishing-species");
const cacheDir = path.join(here, ".cache");
const extractFile = path.join(here, "usda-extract.json");
const synonymsFile = path.join(here, "usda-synonyms.json");
const edibilityFile = path.join(here, "edibility.json");
const data = path.resolve(import.meta.dirname, "../apps/web/src/features/games/fishing/data");
const speciesFile = path.join(data, "species.json");
const out = path.join(data, "food.json");
const DATASET = "FoodData_Central_sr_legacy_food_json_2018-04";
const URL = `https://fdc.nal.usda.gov/fdc-datasets/${DATASET}.zip`;
const USER_AGENT = "food-data-builder/1.0 (open data script)";

const log = (message) => console.log(`[fishing food] ${message}`);
const fail = (message) => {
  console.error(`[fishing food] ${message}`);
  process.exit(1);
};
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

async function fetchUsda() {
  fs.mkdirSync(cacheDir, { recursive: true });
  const zip = path.join(cacheDir, `${DATASET}.zip`);
  if (!fs.existsSync(zip)) {
    log(`downloading ${URL}`);
    const response = await fetch(URL, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(300_000) });
    if (!response.ok) fail(`${URL}: HTTP ${response.status}`);
    fs.writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
  }
  const folder = path.join(cacheDir, DATASET);
  const unzip = spawnSync("unzip", ["-o", "-q", zip, "-d", folder], { stdio: "inherit" });
  if (unzip.status !== 0) fail("unzip failed (is unzip installed?)");
  const file = fs.readdirSync(folder).find((name) => name.endsWith(".json"));
  if (!file) fail("no JSON in the download");
  const foods = readJson(path.join(folder, file)).SRLegacyFoods;
  const rows = [];
  for (const food of foods) {
    if (food.foodCategory?.description !== "Finfish and Shellfish Products" || !food.scientificName) continue;
    const energy = (food.foodNutrients ?? []).find((each) => each.nutrient?.number === "208" && each.nutrient?.unitName === "kcal");
    rows.push({
      fdcId: food.fdcId,
      description: food.description,
      scientificName: food.scientificName,
      kcal: typeof energy?.amount === "number" ? energy.amount : null,
    });
  }
  rows.sort((a, b) => a.fdcId - b.fdcId);
  fs.writeFileSync(
    extractFile,
    `${JSON.stringify({ source: "USDA FoodData Central, SR Legacy (April 2018 release), bulk JSON download", dataset: DATASET, fetched: new Date().toISOString().slice(0, 10), foods: rows }, null, 2)}\n`,
  );
  log(`kept ${rows.length} foods with a scientific name in ${path.relative(process.cwd(), extractFile)}`);
}

/**
 * The species a USDA scientific name names, as lower-case binomials with any subspecies: authorities in
 * brackets dropped, "spp." and family names naming nothing, and "H. stenolepis" after "Hippoglossus
 * hippoglossus" read as "hippoglossus stenolepis".
 */
export function binomials(name) {
  const words = name
    .replace(/\(.*?\)/g, " ")
    .replace(/[,;]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const found = [];
  let genus = null;
  for (let index = 0; index < words.length - 1; index += 1) {
    const word = words[index];
    const next = words[index + 1];
    if (/^[A-Z]\.$/.test(word) && genus && genus[0].toUpperCase() === word[0] && /^[a-z]+$/.test(next)) {
      found.push(`${genus} ${next}`);
      index += 1;
    } else if (/^[A-Z][a-z]+$/.test(word) && /^[a-z]+$/.test(next) && next !== "spp" && next !== "and") {
      genus = word.toLowerCase();
      const third = words[index + 2];
      // A subspecies: "Clupea harengus pallasi" is the Pacific herring, not the Atlantic.
      const subspecies = third && /^[a-z]+$/.test(third) && third !== "and" ? third : null;
      found.push(subspecies ? `${genus} ${next} ${subspecies}` : `${genus} ${next}`);
      index += subspecies ? 2 : 1;
    }
  }
  return [...new Set(found)];
}

/** The species a name in `binomials` is of, for a species of ours: a subspecies counts only if it is the species' own (nominate) form. */
function speciesOf(name) {
  const [genus, epithet, subspecies] = name.split(" ");
  if (subspecies && subspecies !== epithet) return null;
  return `${genus} ${epithet}`;
}

/** The raw food to use of several for one species: raw flesh, wild before farmed, plain before "may contain additives". */
function bestRaw(foods) {
  const raw = foods.filter((food) => /\braw\b/.test(food.description) && !/canned|cooked|smoked|dried|roe|eggs/i.test(food.description));
  const score = (food) => (/\bfarmed\b/.test(food.description) ? 1 : 0) + (/additives/.test(food.description) ? 2 : 0);
  return raw.sort((a, b) => score(a) - score(b) || a.fdcId - b.fdcId)[0] ?? null;
}

// ---------- edibility and safety notes: judgement, in edibility.json ----------

/** The order the notes are said in. */
const NOTES = ["ciguatera", "ciguatera-related", "mercury", "roe", "parasites"];

/**
 * Who each safety note is for, from edibility.json: species by name, "genus:<Genus>" or "family:<Family>" for every
 * species of ours in it (so a rule written for a genus or family cannot miss one), "@<group>" for a whole group,
 * and "@fresh" for every fish of fresh water. A name, group, genus or family that covers no species stops the build.
 */
export function noteTargets(judgement, species) {
  const byName = new Map(species.map((each) => [each.name, each]));
  const groups = new Set(species.map((each) => each.group));
  const targets = {};
  for (const note of NOTES) {
    const ids = new Set();
    for (const entry of judgement.notes[note] ?? []) {
      const [, rank, taxon] = /^(genus|family):(.+)$/.exec(entry) ?? [];
      if (rank) {
        const covered = species.filter((each) => (rank === "genus" ? each.scientific.split(" ")[0] : each.family) === taxon);
        if (covered.length === 0) fail(`edibility.json: no species in ${rank} "${taxon}"`);
        for (const each of covered) ids.add(each.id);
      } else if (entry === "@fresh") {
        for (const each of species) if (each.water.includes("fresh")) ids.add(each.id);
      } else if (entry.startsWith("@")) {
        const group = entry.slice(1);
        if (!groups.has(group)) fail(`edibility.json: no group "${group}"`);
        for (const each of species) if (each.group === group) ids.add(each.id);
      } else {
        const found = byName.get(entry);
        if (!found) fail(`edibility.json: no species named "${entry}"`);
        ids.add(found.id);
      }
    }
    targets[note] = ids;
  }
  return targets;
}

/** Whether a fish is eaten ("yes", "seldom" or null when unsure), and its safety notes. Conservation is not here. */
function edibility(species, judgement, targets) {
  const named = Object.hasOwn(judgement.species, species.name);
  const eat = named ? judgement.species[species.name] : (judgement.groups[species.group] ?? null);
  return { eat, notes: NOTES.filter((note) => targets[note].has(species.id)) };
}

function build() {
  if (!fs.existsSync(extractFile)) fail(`${extractFile} is missing: run fetch first`);
  const extract = readJson(extractFile);
  const synonyms = fs.existsSync(synonymsFile) ? readJson(synonymsFile).synonyms : {};
  for (const [name, entry] of Object.entries(synonyms))
    if (entry.kind !== "former" && entry.kind !== "misspelling")
      fail(`usda-synonyms.json: "${name}" needs a kind, "former" or "misspelling"`);
  const species = readJson(speciesFile);
  const judgement = readJson(edibilityFile);
  for (const name of Object.keys(judgement.species))
    if (!species.some((each) => each.name === name)) fail(`edibility.json: no species named "${name}"`);
  for (const group of Object.keys(judgement.groups))
    if (!species.some((each) => each.group === group)) fail(`edibility.json: no group "${group}"`);
  const targets = noteTargets(judgement, species);
  const byName = new Map();
  for (const food of extract.foods) {
    const names = binomials(food.scientificName);
    for (const full of names) {
      // A synonym may name a subspecies that is now a species of its own ("Clupea harengus pallasi").
      const name = synonyms[full] ? full : speciesOf(full);
      if (!name) continue;
      const ours = synonyms[name]?.name ?? name;
      if (!byName.has(ours)) byName.set(ours, []);
      byName.get(ours).push({ ...food, mixed: names.length > 1, synonym: synonyms[name] ? name : null });
    }
  }
  const entries = {};
  let covered = 0;
  for (const each of species) {
    const candidates = byName.get(each.scientific.toLowerCase()) ?? [];
    const raw = bestRaw(candidates);
    const food =
      raw && raw.kcal !== null
        ? {
            kcal: Math.round(raw.kcal),
            fdcId: raw.fdcId,
            description: raw.description,
            // How the match was made: the same scientific name, a former name or spelling (usda-synonyms.json), or an
            // entry that covers this species with others.
            match: raw.mixed ? "shared" : raw.synonym ? "synonym" : "exact",
            listedAs: raw.scientificName,
            // For a synonym, which kind: a former name (or rank, or spelling), or a misspelling, said as such.
            synonym: !raw.mixed && raw.synonym ? synonyms[raw.synonym].kind : null,
          }
        : null;
    if (food) covered += 1;
    entries[each.id] = { food, ...edibility(each, judgement, targets) };
  }
  const result = {
    source: {
      name: "USDA FoodData Central",
      dataset: extract.source,
      fetched: extract.fetched,
      licence: "Public domain (CC0 1.0), US Department of Agriculture, Agricultural Research Service",
      url: "https://fdc.nal.usda.gov/",
    },
    covered,
    species: entries,
  };
  fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  const counts = {};
  for (const entry of Object.values(entries)) {
    counts[`eat ${entry.eat}`] = (counts[`eat ${entry.eat}`] ?? 0) + 1;
    for (const note of entry.notes) counts[note] = (counts[note] ?? 0) + 1;
  }
  log(`kcal for ${covered} of ${species.length} species; ${JSON.stringify(counts)}`);
}

const command = process.argv[2];
if (command === "fetch") await fetchUsda();
else if (command === "build") build();
else if (command !== undefined || import.meta.url === `file://${process.argv[1]}`) fail("usage: node scripts/fishing-food.mjs fetch|build");
