/**
 * Query understanding (docs/search.md): the last word as a prefix only when the word
 * itself finds too little, other spellings and ways of saying a word (synonyms.ts), and
 * "Did you mean" from the words the library holds.
 */
import { afterEach, describe, expect, it } from "vitest";
import { wordFormsOf } from "../src/modules/search/forms.ts";
import { ACTION_SHARE, termShares } from "../src/modules/search/keyword.ts";
import { alternateQuery, expandQuery, parseQuery, plainQuery, toFtsQuery } from "../src/modules/search/query.ts";
import { FORM_CREDIT, scoreFields, scoringTerms } from "../src/modules/search/score.ts";
import { editDistance } from "../src/modules/search/suggest.ts";
import { findExpansions, SYNONYM_ENTRIES, spellingsOf } from "../src/modules/search/synonyms.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { startSlowKiwix, uuidFor, writeArchives } from "./slow-kiwix.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function app(): Promise<TestApp> {
  const made = await createTestApp();
  cleanups.push(() => made.close());
  return made;
}

const note = (test: TestApp, entityId: string, title: string, text: string) =>
  test.ctx.services.search.upsert({ kind: "note", entityId, title, url: `/notes/${entityId}`, sections: [{ text }] });

type Result = { entityId: string; title: string; score: number; why?: string };
const ids = (body: { results: Result[] }) => body.results.map((result) => result.entityId);
const search = async (test: TestApp, q: string, extra = "") =>
  (await test.api("GET", `/api/search?q=${encodeURIComponent(q)}&reference=later${extra}`)).body;

describe("the last word", () => {
  it("is looked for as typed, and as the start of a longer word only when that finds too little", async () => {
    const test = await app();
    note(test, "pot", "Cooking pot", "A heavy pot for the stove.");
    note(test, "potatoes", "Potatoes", "Potatoes keep in the dark.");
    note(test, "batteries", "Batteries", "Lithium cells last longest.");
    // "pot" is in one item: fewer than five, so items holding a word it begins follow, after it.
    expect(ids(await search(test, "pot"))).toEqual(["pot", "potatoes"]);
    // Still being typed: "batt" is found as the start of "batteries".
    expect(ids(await search(test, "batt"))).toEqual(["batteries"]);
  });

  it("is not widened to longer words once the word itself finds enough", async () => {
    const test = await app();
    for (let index = 0; index < 5; index += 1) note(test, `pot-${index}`, `Pot ${index}`, "A heavy pot.");
    note(test, "potatoes", "Potatoes", "Potatoes keep in the dark.");
    expect(ids(await search(test, "pot"))).not.toContain("potatoes");
  });

  it("is asked of the index exactly, or as a prefix when asked for", () => {
    const parsed = parseQuery("water purif");
    expect(toFtsQuery(parsed, "all", undefined, false)).toBe('("water" AND "purif")');
    expect(toFtsQuery(parsed)).toBe('("water" AND "purif"*)');
  });
});

describe("other ways of saying a word", () => {
  it("has a table of at least 150 entries", () => {
    expect(SYNONYM_ENTRIES).toBeGreaterThanOrEqual(150);
  });

  it("widens British and American words both ways, and household names for the same thing", () => {
    expect(expandQuery(parseQuery("tyre pressure ")).also).toEqual(["tire"]);
    expect(expandQuery(parseQuery("tire pressure ")).also).toEqual(["tyre"]);
    expect(expandQuery(parseQuery("petrol ")).also).toEqual(["gasoline"]);
    expect(expandQuery(parseQuery("torch ")).also).toEqual(["flashlight"]);
    expect(expandQuery(parseQuery("nappy ")).also).toEqual(["diaper"]);
    expect(expandQuery(parseQuery("paracetamol ")).also).toEqual(["acetaminophen"]);
    expect(expandQuery(parseQuery("aluminium ")).also).toEqual(["aluminum"]);
    expect(expandQuery(parseQuery("CPR ")).also).toContain("resuscitation");
    expect(expandQuery(parseQuery("burns ")).also).toEqual(["scald", "burnt"]);
  });

  it("knows a phrase of the table by its words that matter, since the small ones are dropped first", () => {
    // "of" and "and" are left out of what is searched before the table is read.
    const soda = expandQuery(parseQuery("bicarbonate of soda "));
    expect(soda.also).toEqual(["baking soda", "bicarb"]);
    expect(soda.parsed).toMatchObject({ required: ["bicarbonate soda"], joined: [true], ignored: ["of"], prefixLast: false });
    expect(expandQuery(parseQuery("how much bicarbonate of soda in scones")).also).toContain("baking soda");
    expect(expandQuery(parseQuery("accident and emergency ")).also).toContain("emergency room");
    // And the other way: the phrase is asked for as written, small words and all.
    expect(expandQuery(parseQuery("baking soda ")).also).toEqual(["bicarbonate of soda", "bicarb"]);
    expect(toFtsQuery(expandQuery(parseQuery("bicarb ")).parsed)).toBe('("bicarb" OR "bicarbonate of soda" OR "baking soda")');
  });

  it("finds the ways of preserving food for 'preserve', beside food, one way only", () => {
    const also = (q: string) => expandQuery(parseQuery(q)).also;
    expect(also("how to preserve fish")).toEqual(["canner", "curing", "smoking", "salting", "drying", "pickling"]);
    expect(also("preserving vegetables ")).toContain("pickling");
    // Not without food, and not the other way round.
    expect(also("preserve old brick ")).toEqual([]);
    expect(also("smoking fish ")).not.toContain("preserve");
    expect(also("smoking fish ")).not.toContain("canner");
  });

  it("never takes one word for a phrase of the table that has more", () => {
    // "can" and "being" are left out of a search, but a phrase is not one word because of it.
    const also = (q: string) => expandQuery(parseQuery(q)).also;
    expect(also("gas ")).not.toContain("jerry can");
    expect(also("gas ")).not.toContain("jerrycan");
    expect(also("fuel gauge ")).not.toContain("jerry can");
    expect(also("bottle opener ")).not.toContain("tin opener");
    expect(also("sick child ")).not.toContain("vomiting");
    expect(also("feeling sick ")).not.toContain("vomiting");
  });

  it("carries a spelling's ending over, and leaves other words alone", () => {
    expect(spellingsOf("colours")).toEqual(["colors"]);
    expect(spellingsOf("sterilising")).toEqual(["sterilizing"]);
    expect(spellingsOf("sterilization")).toEqual(["sterilisation"]);
    expect(spellingsOf("centres")).toEqual(["centers"]);
    expect(spellingsOf("diarrhoea")).toEqual(["diarrhea"]);
    expect(spellingsOf("haemorrhage")).toEqual(["hemorrhage"]);
    expect(spellingsOf("travelled")).toEqual(["traveled"]);
    expect(spellingsOf("travel")).toEqual([]);
    expect(spellingsOf("colorado")).toEqual([]);
    expect(spellingsOf("organism")).toEqual([]);
  });

  it("spells any 'ise' verb with 'ize' and back, by rule, but not words whose 'ise' is no ending", () => {
    // By rule only where the library holds the other spelling: everything is known here.
    const known = () => true;
    expect(spellingsOf("moisturise", known)).toEqual(["moisturize"]);
    expect(spellingsOf("moisturize", known)).toEqual(["moisturise"]);
    expect(spellingsOf("liquidised", known)).toEqual(["liquidized"]);
    expect(spellingsOf("baptizing", known)).toEqual(["baptising"]);
    expect(spellingsOf("emphasize", known)).toEqual(["emphasise"]);
    // A spelling no passage holds is never made up: "practise" is not "practize", nor "imprecise" "imprecize".
    const library = new Set(["moisturize"]);
    const held = (word: string) => library.has(word);
    expect(spellingsOf("moisturise", held)).toEqual(["moisturize"]);
    expect(spellingsOf("practise", held)).toEqual([]);
    expect(spellingsOf("imprecise", held)).toEqual([]);
    // Without a word list, only the spellings listed (ISE): never one made by rule.
    expect(spellingsOf("moisturise")).toEqual([]);
    expect(spellingsOf("sterilise")).toEqual(["sterilize"]);
    for (const word of [
      "exercise",
      "promise",
      "surprise",
      "advertise",
      "supervised",
      "otherwise",
      "sunrise",
      "tortoise",
      "disguise",
      "capsize",
      "oversized",
      "size",
      "raise",
      "visiting",
    ]) {
      expect(spellingsOf(word, known), word).toEqual([]);
    }
  });

  it("searches a made spelling only when the library holds it", async () => {
    const test = await app();
    note(test, "p", "Practise drills", "Practise the fire drill twice a year.");
    note(test, "m", "Dry hands", "Moisturize after washing in cold weather.");
    expect((await search(test, "practise")).alsoSearched).toEqual([]);
    expect((await search(test, "moisturise")).alsoSearched).toEqual(["moisturize"]);
  });

  it("does not take a word for another that shares its stem", () => {
    // "tired" stems to "tire", but is not a tyre.
    expect(expandQuery(parseQuery("tired driving ")).also).toEqual([]);
  });

  it("joins the words of a phrase that has other names, and asks for them near each other", () => {
    const { parsed, also } = expandQuery(parseQuery("what to do in a power cut"));
    expect(parsed.required).toEqual(["power cut"]);
    expect(parsed.joined).toEqual([true]);
    expect(also).toEqual(["power outage", "blackout", "power failure"]);
    expect(toFtsQuery(parsed)).toBe('(NEAR("power" "cut", 4) OR "power outage" OR "blackout" OR "power failure")');
    // kiwix-serve is asked the plain words, and once more the first other way of saying them.
    expect(plainQuery(parsed)).toBe("power cut");
    expect(alternateQuery(parsed)).toBe('"power outage"');
  });

  it("widens some words only beside others: a part is changed or replaced", () => {
    expect(expandQuery(parseQuery("change car battery ")).also).toEqual(["replace", "fit"]);
    expect(expandQuery(parseQuery("change of plan ")).also).toEqual([]);
    expect(expandQuery(parseQuery("treat water ")).also).toEqual(["purify", "disinfect"]);
    expect(expandQuery(parseQuery("treat a burn ")).also).toEqual(["scald", "burnt"]);
  });

  it("never widens a word in quotes", () => {
    expect(expandQuery(parseQuery('"tyre" pressure ')).also).toEqual([]);
    expect(findExpansions(["tyre", "pressure"], [true, false])).toEqual([]);
  });

  it("counts a word as typed a little more than another way of saying it", () => {
    const { parsed } = expandQuery(parseQuery("tyre pressure "));
    const terms = scoringTerms(parsed, () => 1);
    const typed = scoreFields(terms, { title: "Notes", text: "Check tyre pressure monthly." });
    const other = scoreFields(terms, { title: "Notes", text: "Check tire pressure monthly." });
    expect(other.found).toBe(2);
    expect(typed.score).toBeGreaterThan(other.score);
    expect(other.coverage).toBeCloseTo((1 + FORM_CREDIT.synonym) / 2);
    // "tired" shares the stem of "tire" but is another word: it counts for less than "tyre" said as "tire".
    const tire = scoringTerms(expandQuery(parseQuery("tire ")).parsed, () => 1);
    expect(scoreFields(tire, { title: "Notes", text: "Tired drivers." }).coverage).toBeLessThan(
      scoreFields(tire, { title: "Notes", text: "Tyre care." }).coverage,
    );
  });

  it("finds what is said another way, says so, and can search only what was typed", async () => {
    const test = await app();
    note(test, "uk", "Car tyre pressures", "Check tyre pressure monthly, with tyres cold.");
    note(test, "us", "Tire care", "Check tire pressure once a month.");
    note(test, "outage", "Power outage plan", "Keep the freezer closed.");
    note(test, "cut", "Notes from the storm", "The power was cut at nine.");

    const tyre = await search(test, "tyre pressure");
    expect(ids(tyre)).toEqual(["uk", "us"]);
    expect(tyre.alsoSearched).toEqual(["tire"]);
    expect(tyre.results[1].why).toBe("All 2 words, side by side; also matched tire");

    const asTyped = await search(test, "tyre pressure", "&exact=1");
    expect(ids(asTyped)).toEqual(["uk"]);
    expect(asTyped.alsoSearched).toEqual([]);

    // "The power was cut": the words near each other, and the other name for it.
    expect(ids(await search(test, "power cut")).sort()).toEqual(["cut", "outage"]);
  });

  it("finds the other name for a phrase that has a small word in it, both ways", async () => {
    const test = await app();
    note(test, "uk", "Soda bread", "Mix the flour with a teaspoon of bicarbonate of soda.");
    note(test, "us", "Pancakes", "Add one teaspoon of baking soda.");
    note(test, "other", "Soda water", "Bicarbonate is not needed here; buy soda water.");
    const uk = await search(test, "bicarbonate of soda");
    expect(ids(uk)).toContain("us");
    expect(ids(uk)[0]).toBe("uk");
    expect(uk.alsoSearched).toEqual(["baking soda", "bicarb"]);
    expect(ids(await search(test, "baking soda")).sort()).toEqual(["uk", "us"]);
  });

  it("asks each reference collection once more for the other spelling, and no more", async () => {
    const kiwix = await startSlowKiwix({
      books: [
        {
          uuid: uuidFor(1),
          name: "qa",
          title: "Motoring Q&A",
          delayMs: 0,
          articles: [],
          hits: [
            { title: "What tire pressure for winter?", path: "q/1", snippet: "...tire pressure drops in the cold..." },
            { title: "Tyre pressure on a caravan", path: "q/2", snippet: "...tyre pressure when towing..." },
          ],
        },
      ],
    });
    cleanups.push(() => kiwix.close());
    const test = await createTestApp({ OUTPOST_KIWIX_URL: kiwix.url });
    cleanups.push(() => test.close());
    const location = test.ctx.services.storage.getDefault();
    const [relPath] = writeArchives(location.path, kiwix.books);
    await test.api("POST", "/api/kiwix/import", { locationId: location.id, relPath, title: "Motoring Q&A" });

    const { body } = await test.api("GET", `/api/search?q=${encodeURIComponent("tyre pressure")}`);
    expect(kiwix.started.sort()).toEqual(["qa: tire pressure", "qa: tyre pressure"]);
    expect(body.results.map((result: Result) => result.title)).toEqual(["Tyre pressure on a caravan", "What tire pressure for winter?"]);

    kiwix.started.length = 0;
    await test.api("GET", `/api/search?q=${encodeURIComponent("caravan pressure")}`);
    expect(kiwix.started).toEqual(["qa: caravan pressure"]);
  });
});

describe("other forms of the same word", () => {
  it("knows the forms the stemmer cannot join: irregular plurals and past forms", () => {
    expect(wordFormsOf("child")).toEqual(["children"]);
    expect(wordFormsOf("children")).toEqual(["child"]);
    expect(wordFormsOf("teeth")).toEqual(["tooth"]);
    expect(wordFormsOf("foot")).toEqual(["feet"]);
    expect(wordFormsOf("knives")).toEqual(["knife"]);
    expect(wordFormsOf("bitten")).toContain("bite");
    expect(wordFormsOf("biting")).toContain("bitten");
    expect(wordFormsOf("frozen")).toEqual(expect.arrayContaining(["freeze", "froze"]));
    expect(wordFormsOf("tying")).toContain("tie");
    // "dies" and "died" share a stem: the index finds both by either.
    expect(wordFormsOf("dying")).toEqual(["die", "dies"]);
    // Regular endings are the stemmer's: nothing to add. Longer words that share a stem are other words.
    expect(wordFormsOf("battery")).toEqual([]);
    expect(wordFormsOf("personal")).toEqual([]);
    expect(wordFormsOf("childhood")).toEqual([]);
  });

  it("leaves out every family where a form is commonly another word or sense", () => {
    // Either side: "a sink" and "sank", "tears" and "torn", "lights" and "lit", "a fly" and "flew", "to found" and "find".
    for (const word of [
      ...["sink", "sank", "tears", "torn", "light", "lights", "lit", "drives", "drove", "means", "meant", "fly", "flies"],
      ...["flew", "hide", "hidden", "find", "found", "people", "fed", "broke", "fall", "fallen", "drunk", "thought", "stand"],
      ...["stood", "made", "lying", "lies", "given", "loaves", "appendices", "woke", "swollen", "blown", "drawn", "struck"],
    ]) {
      expect(wordFormsOf(word), word).toEqual([]);
    }
    expect(wordFormsOf("broken")).toEqual(["break"]);
  });

  it("searches them with the word, says so, and counts them nearly as typed", async () => {
    const test = await app();
    note(test, "r", "Rashes in children", "A rash that does not fade under a glass needs a doctor at once.");
    note(test, "t", "Teeth", "Brush teeth twice a day.");
    const child = await search(test, "child with a rash");
    expect(ids(child)).toEqual(["r"]);
    expect(child.alsoSearched).toContain("children");
    expect(child.results[0].why).not.toMatch(/said another way/);
    expect(ids(await search(test, "tooth"))).toEqual(["t"]);
    const { parsed } = expandQuery(parseQuery("child "));
    const terms = scoringTerms(parsed, () => 1);
    expect(scoreFields(terms, { title: "Children", text: "" }).coverage).toBeCloseTo(FORM_CREDIT.inflected);
  });

  it("leaves the word still being typed open: 'men' may become 'menu'", () => {
    expect(expandQuery(parseQuery("radio men")).parsed.prefixLast).toBe(true);
  });

  it("finds what holds the rest of a question when one of its words is in no passage at all", async () => {
    const test = await app();
    note(test, "dehydration", "Dehydration", "Signs of dehydration: thirst, dark urine, dizziness. Give small sips often.");
    note(test, "water", "Water storage", "Store four litres of water per person per day. Water prevents dehydration.");
    // "toddler" is in no passage, and is no slip for a word that is: what holds "dehydrated" is found, and says so.
    const toddler = await search(test, "toddler dehydrated");
    expect(ids(toddler)).toEqual(["dehydration", "water"]);
    expect(toddler.relaxed).toBe(true);
    expect(toddler.notInLibrary).toEqual(["toddler"]);
    expect(toddler.apart).toBe(false);
    // A slip for a word the library holds still counts in full: it is offered, not searched without.
    const slip = await search(test, "dehydratoin storage");
    expect(slip.didYouMean?.query).toBe("dehydration storage");
  });

  it("offers the best partial matches, said to be so, when nothing holds every word or most of them", async () => {
    const test = await app();
    note(test, "first-aid", "Severe bleeding", "To stop bleeding, press firmly on the wound with a clean pad. Keep pressing.");
    note(test, "power", "Power cut checklist", "In a power cut, unplug appliances and use torches.");
    note(test, "car", "Car won't start", "When the car won't start and only clicks, the battery is flat.");
    note(test, "bus", "Bus stop timetable", "The bus stop by the shop has a timetable.");
    const body = await search(test, "cut wont stop bleeding");
    expect(ids(body)[0]).toBe("first-aid");
    expect(body.relaxed).toBe(true);
    expect(body.everyWord).toBe(0);
    // One word alone is no partial match: "cut", "won't" or "stop" find pages on anything.
    expect(ids(body)).toEqual(["first-aid"]);
  });

  it("says which words nothing in the library holds when nothing is found, and shows no page for one word of it", async () => {
    const test = await app();
    note(test, "flood", "Flood: what to do", "Never walk or drive through flood water.");
    note(test, "battery", "Changing a car battery", "Lift the old battery out and fit the new one.");
    note(test, "knots", "Knots", "A long rope and a short one.");
    const axe = await search(test, "how to sharpen an axe");
    expect(axe.results).toEqual([]);
    expect(axe.notInLibrary).toEqual(["sharpen", "axe"]);
    // Most of what it is about is in no passage: a page holding "walk" or "fit" is not an answer.
    const fitness = await search(test, "exercises to get fit for a long walk");
    expect(fitness.results).toEqual([]);
    expect(fitness.notInLibrary).toEqual(["exercises"]);
  });

  it("counts what a question is about for more than the words that say what to do", async () => {
    const test = await app();
    note(test, "wheel", "Changing a tyre", "Loosen the nuts, jack the car up and swap in the spare wheel.");
    note(test, "kettle", "Making tea", "Put the kettle on and warm the pot first.");
    for (let index = 0; index < 6; index += 1) note(test, `other-${index}`, `Garage ${index}`, "The garage door sticks.");
    // "put" and "spare wheel" are as rare as each other here: the page on the wheel answers it; one on tea, holding
    // only "put", holds less than half of what matters.
    const body = await search(test, "put on the spare wheel");
    expect(ids(body)).toEqual(["wheel"]);
  });

  it("offers nothing for a word search already knows to be spelt right", async () => {
    const test = await app();
    note(test, "a", "Cooling", "Let it cool before you fit the cover.");
    note(test, "b", "Dough", "Let the dough rise, then fit it to the tin.");
    note(test, "c", "Fresh fish", "Flush the fish with cold water while it is fresh.");
    // "get" is one letter from "let", but it is a word ("get", "keep", "put"... query.ts ACTION_WORDS), not a slip.
    expect((await search(test, "get fit")).didYouMean).toBeNull();
    expect((await search(test, "kept fresh")).didYouMean).toBeNull();
  });

  it("weighs a word that says what to do for less only beside what the question is about", () => {
    expect(termShares(["change", "car", "battery"])).toEqual([ACTION_SHARE, 1, 1]);
    // "back" is also the back ("back pain"), "off" changes the meaning, "go" names a go bag: never weighed down.
    expect(termShares(["back", "pain"])).toEqual([1, 1]);
    expect(termShares(["turn", "off", "gas"])).toEqual([1, 1, 1]);
    expect(termShares(["go", "bag"])).toEqual([1, 1]);
    // Nothing else to be about: the words that say what to do are the subject.
    expect(termShares(["keep", "going"])).toEqual([1, 1]);
  });

  it("counts terms, not words, when it asks for two of them in a partial match", async () => {
    const test = await app();
    note(test, "power", "Power cut checklist", "In a power cut, use torches, not candles.");
    note(test, "kettle", "Tea", "Put the kettle on.");
    note(test, "whistle", "Signals", "Six blasts on a whistle.");
    // "power cut" is one term of three: a page holding it alone holds one of them.
    expect(ids(await search(test, "power cut kettle whistle"))).toEqual([]);
  });

  it("never takes a word for a slip for another word of the same question", async () => {
    const test = await app();
    note(test, "handbook", "Water treatment", "Treat water by boiling it. Treat cloudy water after filtering it.");
    note(test, "tablets", "Treatment tablets", "Treat a litre with one tablet.");
    // "stream" is two edits from "treat", but "treat" is typed already: nobody means "treat water from a treat".
    const body = await search(test, "treat water from a stream");
    expect(body.didYouMean).toBeNull();
    expect(ids(body)[0]).toBe("handbook");
    expect(body.notInLibrary).toEqual(["stream"]);
  });

  it("never takes pages holding only the action word for the answer when the subject is in no passage", async () => {
    const test = await app();
    note(test, "water", "Treating water", "Treat water by boiling it for a minute. Store it in clean containers.");
    note(test, "burn", "Treating a burn", "Cool a burn under running water for twenty minutes. Fix a dressing loosely.");
    note(test, "bike", "Fixing a puncture", "Fix the puncture with a patch, then store the bike indoors.");
    // "tetanus", "sprocket", "anchovies", "gout": no passage holds them, and what is left says only what to do.
    for (const [q, subject] of [
      ["treating tetanus", "tetanus"],
      ["fixing a sprocket", "sprocket"],
      ["storing anchovies", "anchovies"],
      ["how to treat gout", "gout"],
    ] as const) {
      const body = await search(test, q);
      expect(body.notInLibrary, q).toEqual([subject]);
      // Whatever holds the other words is offered apart from the results, never as the answer.
      expect(body.apart, q).toBe(true);
    }
  });

  it("leaves out 'much' and 'many' after 'how': they ask an amount, which an answer gives without them", () => {
    expect(parseQuery("how much water to stockpile").required).toEqual(["water", "stockpile"]);
    expect(parseQuery("how many tins per person").ignored).toContain("many");
    // Elsewhere they are words like any other, and "how long" is how a guide titles it ("How long food lasts").
    expect(parseQuery("too much salt").required).toEqual(["too", "much", "salt"]);
    expect(parseQuery("how long does rice keep").required).toEqual(["long", "rice", "keep"]);
  });

  it("leaves out 'has' and 'have', as it does 'is' and 'does'", () => {
    expect(parseQuery("child has a fever").required).toEqual(["child", "fever"]);
    expect(parseQuery("what to have in a grab bag").required).toEqual(["grab", "bag"]);
  });
});

describe("did you mean", () => {
  it("measures edits, a swap of two letters counting as one", () => {
    expect(editDistance("purifiy", "purify")).toBe(1);
    expect(editDistance("hypothermai", "hypothermia")).toBe(1);
    expect(editDistance("water", "wtaer")).toBe(1);
    expect(editDistance("stove", "radio")).toBe(3);
  });

  it("offers the nearest word the library holds, and never searches for it instead", async () => {
    const test = await app();
    note(test, "a", "Water treatment", "To purify water, boil it for a minute. Purify cloudy water after filtering.");
    note(test, "b", "Purifying tablets", "Purify a litre with one tablet.");
    note(test, "c", "Sand filters", "A sand filter clears cloudy water.");

    const typo = await search(test, "purifiy water");
    expect(typo.didYouMean).toEqual({ query: "purify water", words: ["purify"] });
    // The typed words are what was searched: nothing holds "purifiy", so nothing holds every word.
    expect(typo.everyWord).toBe(0);

    // A rare word that is spelt right ("sand", one item) is not taken for a common small one ("and").
    expect((await search(test, "filter water with sand")).didYouMean).toBeNull();
    // A word nothing near: no suggestion.
    expect((await search(test, "zzqx flurble")).didYouMean).toBeNull();
    // Found plenty: nothing to suggest.
    expect((await search(test, "water")).didYouMean).toBeNull();
  });

  it("prefers a word with the same first letter, then the commoner", async () => {
    const test = await app();
    note(test, "a", "Kettle", "Boil the kettle. Boil again. The boil is quick.");
    note(test, "b", "More", "Boil water. A coil of rope.");
    note(test, "c", "Rope", "A coil of rope, and a soil sample.");
    // "boyl" is one edit from "boil" and two from "coil": the nearest wins, whatever its first letter.
    expect((await search(test, "boyl")).didYouMean?.query).toBe("boil");
  });

  it("takes a slip of the first key for the far commoner word, not a rare one that starts as typed", async () => {
    const test = await app();
    // "vatter" is in two passages (a name, say); "battery" in many. Both are one edit from "vattery".
    note(test, "v1", "Letters", "Dear Vatter, the harvest is in.");
    note(test, "v2", "More letters", "Vatter wrote back.");
    for (let index = 0; index < 45; index += 1) note(test, `b${index}`, `Battery ${index}`, "The battery is flat; charge the battery.");
    expect((await search(test, "car vattery flat")).didYouMean).toEqual({ query: "car battery flat", words: ["battery"] });
    // As common as each other, the word that starts as typed still wins.
    expect((await search(test, "vattr")).didYouMean?.query).toBe("vatter");
  });

  it("follows the library as passages change", async () => {
    const test = await app();
    note(test, "a", "Compass", "Read the compass bearing. Set the compass on the map.");
    note(test, "b", "Map", "A compass and a map.");
    expect((await search(test, "compss")).didYouMean?.query).toBe("compass");
    test.ctx.services.search.remove("note", "a");
    test.ctx.services.search.remove("note", "b");
    expect((await search(test, "compss")).didYouMean).toBeNull();
    note(test, "c", "Bearings", "Take a bearing with a compass. Walk on the compass needle.");
    note(test, "d", "Again", "The compass again.");
    expect((await search(test, "compss")).didYouMean?.query).toBe("compass");
  });
});
