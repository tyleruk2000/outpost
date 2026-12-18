/**
 * Search package 4: the mild priors for the kind of question and the other meanings of
 * a word, what "why this result" says, one row for one title, answer cards, a typing
 * slip sent to the reference collections as the near word, emergency plans and supplies
 * in search by household, and what is kept in memory to make searching fast.
 */
import { type EmergencyPlanInput, emptyPlanBody, type PlanBody } from "@outpost/shared";
import { afterEach, describe, expect, it } from "vitest";
import { collapseSameTitles, sameTitleKey } from "../src/modules/search/cards.ts";
import {
  adjusted,
  adjustFor,
  intentOf,
  MOST_FAVOUR,
  NAMES_ANOTHER,
  NOT_A_MEDICAL_SOURCE,
  OTHER_SENSE,
  OTHER_SUBJECT,
} from "../src/modules/search/intent.ts";
import { createOwners } from "../src/modules/search/owners.ts";
import { expandQuery, parseQuery } from "../src/modules/search/query.ts";
import { reasonFor, scoreFields, scoringTerms } from "../src/modules/search/score.ts";
import { intentFor, placeCard, type SearchResult } from "../src/modules/search/service.ts";
import { createFlatVectorIndex } from "../src/modules/semantic/vector-index.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { type SlowKiwix, startSlowKiwix, uuidFor, writeArchives } from "./slow-kiwix.ts";

const intent = (q: string) => intentFor(expandQuery(parseQuery(q)).parsed);

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function app(env: Record<string, string> = {}): Promise<TestApp> {
  const made = await createTestApp(env, undefined, { voacapData: false });
  cleanups.push(() => made.close());
  return made;
}
// biome-ignore lint/suspicious/noExplicitAny: answers are checked by the assertions
type Body = any;
async function ok(test: TestApp, method: string, url: string, body?: unknown): Promise<Body> {
  const response = await test.api(method, url, body);
  expect(response.status, `${method} ${url} ${JSON.stringify(response.body)}`).toBe(200);
  return response.body;
}
const search = async (test: TestApp, q: string, extra = ""): Promise<Body> =>
  ok(test, "GET", `/api/search?q=${encodeURIComponent(q)}&reference=later${extra}`);

describe("the kind of question", () => {
  it("favours medical and first aid sources for a first aid question, and says so", () => {
    const question = intent("rescue breaths for a child");
    expect(question.medical).toBe(true);
    const wikimed = adjustFor(question, { title: "Rescue breaths", collection: "WikiMed Medical Encyclopedia", tags: [], article: true });
    expect(wikimed.factor).toBe(1.25);
    expect(wikimed.notes).toEqual(["favoured: medical source"]);
    // One of the person's own, by the words of its title that are not the question's.
    const manual = adjustFor(question, { title: "First aid manual", collection: null, tags: [] });
    expect(manual.notes).toEqual(["favoured: first aid source"]);
    const forum = adjustFor(question, { title: "Rescue breaths?", collection: "The Great Outdoors Q&A", tags: [], article: true });
    expect(forum.factor).toBe(1);
    // Trusted for the question, which is what lets meaning put the manual first (search-meaning.test.ts).
    expect([wikimed.trusted, manual.trusted, forum.trusted]).toEqual([true, true, false]);
    expect(adjustFor(intent("car battery"), { title: "First aid manual", collection: null, tags: [] }).trusted).toBe(false);
  });

  it("reads a word with a medical and an everyday sense by what the question names beside it", () => {
    // Plainly medical words (bleeding, shock, stroke, strain) stay medical unless something names their other sense;
    // the everyday verbs (cut, set, dress, break, drain) count only beside the body, a person or a wound.
    const table: Array<[string, boolean]> = [
      ["shock", true],
      ["dress a burn", true],
      ["dress a wound", true],
      ["bleeding wont stop", true],
      ["bleeding heavily", true],
      ["bleeding gums", true],
      ["crash victim bleeding", true],
      ["dog bleeding", true],
      ["person in shock after accident", true],
      ["stroke symptoms", true],
      ["muscle strain", true],
      ["set a broken bone", true],
      ["set a broken arm", true],
      ["broken arm", true],
      ["deep cut on my hand", true],
      ["my son cut his foot on glass", true],
      ["cut my hand on a knife", true],
      ["stroke", true],
      ["signs of shock in a child", true],
      ["nosebleed that will not stop", true],
      ["shock the pool", false],
      ["shock absorber", false],
      ["electric shock", false],
      ["how to dress for winter", false],
      ["how to dress", false],
      ["dress a deer", false],
      ["bleed the radiator", false],
      ["bleed the brakes", false],
      ["two stroke engine oil", false],
      ["set the map", false],
      ["set", false],
      ["break", false],
      ["drain", false],
      ["clean drain", false],
      ["check drain", false],
      ["fix broken", false],
      ["repair broken", false],
      ["broken car window", false],
      ["power cut", false],
      ["cut of beef", false],
      ["cut the grass", false],
      ["strain the pasta", false],
      ["break a password", false],
      ["set a table", false],
    ];
    for (const [q, medical] of table) expect(intent(q).medical, q).toBe(medical);
  });

  it("does not count the question's own words in a title as the kind of source", () => {
    // "car" is the question's word: a chemistry page is not a vehicle source for saying it.
    const chemistry = adjustFor(intent("car battery"), { title: "Electric car battery chemistry", collection: null, tags: [] });
    expect(chemistry.factor).toBe(1);
    const garage = adjustFor(intent("car battery"), {
      title: "Car battery",
      collection: "Motor Vehicle Mechanics Q&A",
      tags: [],
      article: true,
    });
    expect(garage.notes).toEqual(["favoured: vehicle source"]);
  });

  it("lowers what is no medical source and is not named for it, asked what to do about an injury", () => {
    const burn = intent("what to do for a burn");
    // A note with the word in a heading and nothing else to say what it is about (seen first on a real library).
    const orbit = adjustFor(burn, { title: "Autopilot Accuracy Campaign — Can We Hit 1 km Everywhere?", collection: null, tags: [] });
    expect(orbit.factor).toBe(NOT_A_MEDICAL_SOURCE);
    expect(orbit.notes).toEqual(["not a medical source"]);
    expect(adjustFor(burn, { title: "Chemistry, Volume 2", collection: "Science and education", tags: [] }).factor).toBe(
      NOT_A_MEDICAL_SOURCE,
    );
    // Named for it, the person's own page is whole: nothing else says what a note is about.
    expect(adjustFor(burn, { title: "Burns: what we do", collection: null, tags: [] }).factor).toBe(1);
    expect(
      adjustFor(burn, { title: "Scalds in the kitchen", collection: "Cooking Q&A (Seasoned Advice)", tags: [], article: true }).notes,
    ).not.toContain("not a medical source");
    // A medical source is favoured as before, by its title, its tag or its collection.
    expect(adjustFor(burn, { title: "First aid notes", collection: null, tags: [] }).factor).toBeGreaterThan(1);
    expect(adjustFor(burn, { title: "Camping list", collection: null, tags: ["first aid"] }).factor).toBeGreaterThan(1);
    expect(adjustFor(burn, { title: "Basic Emergency Care", collection: "Medicine and first aid", tags: [] }).factor).toBeGreaterThan(1);
    // A collection for the whole household is about every question.
    expect(adjustFor(burn, { title: "Are You Ready?", collection: "Disaster preparedness", tags: [] }).factor).toBe(1);
    // Lowered for its collection's subject already: not twice.
    const radio = adjustFor(burn, { title: "Operating procedures", collection: "Radio communications", tags: [] });
    expect(radio.notes).not.toContain("not a medical source");
    expect(radio.factor).toBeGreaterThanOrEqual(OTHER_SUBJECT);
    // Only a question that asks what to do: "burn" alone, or what a burn is, is asked of every source alike.
    expect(adjustFor(intent("burn"), { title: "Autopilot Accuracy Campaign", collection: null, tags: [] }).factor).toBe(1);
    // And only a medical one: a note is as good a place as any for how to change a tyre.
    expect(adjustFor(intent("how to change a tyre"), { title: "Garage jobs", collection: null, tags: [] }).factor).toBe(1);
  });

  it("lowers a collection plainly about another subject, but never one for the whole household", () => {
    const flat = intent("car battery flat");
    const radio = adjustFor(flat, { title: "Best practices", collection: "Radio communications", tags: [] });
    expect(radio.factor).toBe(OTHER_SUBJECT);
    expect(radio.notes).toEqual(["on another subject"]);
    // The question's own subjects: vehicles, and batteries (electricity).
    expect(adjustFor(flat, { title: "Battery basics", collection: "Engineering and electronics", tags: [] }).factor).toBe(1);
    expect(adjustFor(flat, { title: "Car battery", collection: "Motor Vehicle Mechanics Q&A", tags: [], article: true }).factor).toBe(1.2);
    // Preparedness is about every question; a woodshop is not about a first aid kit.
    const kit = intent("first aid kit list");
    expect(adjustFor(kit, { title: "Emergency supply list", collection: "Disaster preparedness", tags: [] }).factor).toBeGreaterThanOrEqual(
      1,
    );
    expect(adjustFor(kit, { title: "Woodshop first aid", collection: "Woodworking Q&A", tags: [], article: true }).factor).toBeLessThan(1);
    // A question naming no subject, and a collection naming none, are left alone.
    expect(adjustFor(intent("signal for rescue"), { title: "X6100", collection: "Radio communications", tags: [] }).factor).toBe(1);
    expect(adjustFor(flat, { title: "Physics", collection: "Science and education", tags: [] }).factor).toBe(1);
  });

  it("favours how-to sources for how-to questions, safety guidance for using a generator safely, and caps the two together", () => {
    const question = intent("how to use a generator safely");
    expect(question.howTo).toBe(true);
    expect(question.safety).toBe(true);
    const both = adjustFor(question, { title: "Generators", collection: "Fire safety guides", tags: [], article: true });
    expect(both.factor).toBe(MOST_FAVOUR);
    expect(both.notes).toEqual(["favoured: safety guidance"]);
    // Fuel is not a car: storing petrol is a question for the shed.
    expect(intent("store petrol safely").vehicle).toBe(false);
  });

  // outpost-1cws, as a rule for every subject: asked how to do something, or what to do, an encyclopaedia's article
  // says what the thing is; a manual, a guide or a questions and answers site says what to do.
  it("counts an encyclopaedia's article for less than practical guidance when asked how to do something or what to do", () => {
    const encyclopaedia = (q: string) =>
      adjustFor(intent(q), { title: "Automotive battery", collection: "Wikipedia", tags: [], article: true });
    for (const q of [
      "how to change a car battery",
      "how do I change a car battery",
      "what to do when the car battery is flat",
      "replace the car battery",
    ]) {
      expect(intent(q).practical, q).toBe(true);
      expect(encyclopaedia(q).factor, q).toBeLessThan(1);
      expect(encyclopaedia(q).notes, q).toContain("says what it is, not what to do");
      const guide = adjustFor(intent(q), {
        title: "Replacing a battery",
        collection: "Motor Vehicle Mechanics Q&A",
        tags: [],
        article: true,
      });
      expect(guide.factor, q).toBeGreaterThan(encyclopaedia(q).factor);
    }
    // Not asking what to do: how something works, how long or how much, or just its name.
    for (const q of ["how does a car battery work", "how long does a car battery last", "car battery", "replace car battery"]) {
      expect(intent(q).practical, q).toBe(false);
      expect(encyclopaedia(q).notes, q).not.toContain("says what it is, not what to do");
    }
    // The person's own pages and other kinds of reference collection are never judged so.
    const own = adjustFor(intent("how to change a car battery"), { title: "Car battery", collection: "Wikipedia", tags: [] });
    expect(own.notes).not.toContain("says what it is, not what to do");
  });

  it("knows a question asking how to do something or what to do by the order of its words", () => {
    const practical = [
      "how to change a tyre",
      "How to tie a bowline",
      "how do I boil water",
      "how can we keep warm in a power cut",
      "how should I store petrol",
      "what to do for a burn",
      "what to do if the power goes off",
      "what do I do if a child swallows a battery",
      "what should we do in a flood",
      "treat a burn",
      "change the wiper blades",
      "fix my bike puncture",
      "stop the bleeding",
      "purify the stream water",
    ];
    const notPractical = [
      "how long to boil an egg",
      "how much to feed a dog",
      "how many days to cure bacon",
      "how far to walk in a day",
      "how often to check tyre pressure",
      "how old to babysit",
      "how does a fridge work",
      "what do bees eat",
      "what do ticks look like",
      "what is hypothermia",
      "stop sign",
      "use by date",
      "change management",
      "make of car",
      "replace car battery",
      "burn",
    ];
    for (const q of practical) expect(intent(q).practical, q).toBe(true);
    for (const q of notPractical) expect(intent(q).practical, q).toBe(false);
    // A title in the shape of a question reads as one: words alone cannot tell them apart.
    expect(intent("how to train your dragon").practical).toBe(true);
  });

  it("lowers a result plainly in another meaning of a word, unless the question asks for that meaning", () => {
    const railway = {
      title: "Canadian Pacific Railway",
      collection: "Best of Wikipedia",
      tags: [],
      text: "The CPR built a railway.",
      article: true,
    };
    const cpr = adjustFor(intent("cpr on a child"), railway);
    expect(cpr.factor).toBe(OTHER_SENSE);
    expect(cpr.notes).toEqual(["another meaning of “cpr”"]);
    expect(adjustFor(intent("cpr railway history"), railway).factor).toBe(1);
    const signals = {
      title: "PWM signal generator",
      collection: "Arduino Q&A",
      tags: [],
      text: "A function generator for PWM.",
      article: true,
    };
    expect(adjustFor(intent("how to use a generator safely"), signals).notes).toContain("another meaning of “generator”");
    // Without a word that says which generator, none is assumed.
    expect(intentOf({ words: ["generator"], ignored: [] }).senses).toEqual([]);
  });

  it("raises a score by at most the factor and never to full marks", () => {
    expect(adjusted(0.4, 1.25)).toBe(0.5);
    expect(adjusted(0.9, 1.25)).toBe(0.92);
    expect(adjusted(0.99, 1.3)).toBeLessThan(1);
    expect(adjusted(0.8, OTHER_SENSE)).toBe(0.6);
  });

  it("puts a first aid manual above a hiking forum that uses the same words", async () => {
    const test = await app();
    const { search: index } = test.ctx.services;
    index.upsert({
      kind: "note",
      entityId: "forum",
      title: "Rescue breaths for a child at camp",
      url: "/notes/forum",
      sections: [{ text: "Someone asked about rescue breaths for a child on a hike." }],
    });
    index.upsert({
      kind: "document",
      entityId: "manual",
      title: "Rescue breaths for a child",
      collection: "First aid",
      url: "/library/documents/manual",
      sections: [{ text: "Give five rescue breaths to a child who is not breathing." }],
    });
    const body = await search(test, "rescue breaths for a child");
    expect(body.results[0].entityId).toBe("manual");
    expect(body.results[0].why).toContain("favoured: first aid source");
    expect(body.results[0].score).toBeLessThan(1);
  });
});

describe("why this result", () => {
  const terms = (q: string) => scoringTerms(expandQuery(parseQuery(q)).parsed, () => 1);

  it("names a word that is missing, and the other way of saying a word that was found", () => {
    expect(reasonFor(scoreFields(terms("filter water sand"), { title: "Water filters", text: "A filter for water." }))).toBe(
      "2 of 3 words, not “sand”",
    );
    expect(reasonFor(scoreFields(terms("tyre pressure"), { title: "Tire pressure", text: "" }))).toBe(
      "All 2 words in the title; also matched tire",
    );
  });

  it("counts words held far apart for less than words together, and says so", () => {
    const question = terms("car battery flat");
    const filler = " the antenna, the belt clip and the channel list are checked after every update and kept clean".repeat(3);
    const apart = scoreFields(question, {
      title: "Best practices",
      text: `Charge it in the car.${filler}. Leave the battery half charged, not flat.`,
    });
    const together = scoreFields(question, { title: "Best practices", text: `If the car battery is flat, jump start it.${filler}.` });
    const titled = scoreFields(question, { title: "Car battery flat after sitting for 9 months", text: "It will not start." });
    expect(apart.apart).toBe(true);
    expect(reasonFor(apart)).toBe("All 3 words, far apart");
    expect(together.apart).toBe(false);
    expect(apart.score).toBeLessThan(together.score - 0.05);
    expect(titled.score).toBeGreaterThan(together.score);
    // Coverage itself is untouched: it still decides which results hold most of what was asked.
    expect(apart.coverage).toBeCloseTo(together.coverage, 5);
  });

  it("is said for every result of a search", async () => {
    const test = await app();
    const { search: index } = test.ctx.services;
    index.upsert({ kind: "note", entityId: "a", title: "Tire pressure", url: "/notes/a", sections: [{ text: "Check it monthly." }] });
    index.upsert({ kind: "note", entityId: "b", title: "Tyre care", url: "/notes/b", sections: [{ text: "Pressure matters." }] });
    index.upsert({ kind: "note", entityId: "c", title: "Pressure cooker", url: "/notes/c", sections: [{ text: "Not a tyre." }] });
    const body = await search(test, "tyre pressure");
    expect(body.results.length).toBeGreaterThan(1);
    for (const result of body.results) expect(result.why).toMatch(/\w/);
  });
});

describe("one row for one title", () => {
  const result = (kind: string, title: string, collection: string | null = null) =>
    ({ kind, entityId: `${kind}:${title}`, title, collection, subtitle: null, url: `/${kind}` }) as unknown as SearchResult;

  it("keeps the first of a title and names the others under it, leaving reference articles alone", () => {
    const { results, collapsed } = collapseSameTitles([
      result("collection", "Wikimed medical encyclopedia"),
      result("reference", "Burn", "WikiMed"),
      result("reference", "Burn", "Best of Wikipedia"),
      result("document", "WikiMed Medical Encyclopedia", "Collections"),
      result("catalog", "WikiMed: Medical Encyclopedia"),
    ]);
    expect(collapsed).toBe(2);
    expect(results.map((each) => each.title)).toEqual(["Wikimed medical encyclopedia", "Burn", "Burn"]);
    expect(results[0]!.alsoIn?.map((each) => each.kind)).toEqual(["document", "catalog"]);
    expect(sameTitleKey("Quick reference card")).toBe(sameTitleKey("Quick Reference Card."));
  });

  it("shows repeated quick reference cards once in a search", async () => {
    const test = await app();
    for (const radio of ["UV-5R", "FT-60", "IC-705"]) {
      test.ctx.services.search.upsert({
        kind: "document",
        entityId: radio,
        title: "Quick reference card",
        collection: `${radio} manuals`,
        url: `/library/documents/${radio}`,
        sections: [{ text: `Keys of the ${radio} radio at a glance.` }],
      });
    }
    const body = await search(test, "quick reference card");
    expect(body.results).toHaveLength(1);
    expect(body.results[0].alsoIn).toHaveLength(2);
    expect(body.total).toBe(1);
  });
});

const planInput = (name: string, kind: EmergencyPlanInput["kind"], body: Partial<PlanBody> = {}): EmergencyPlanInput => ({
  name,
  kind,
  kindText: "",
  templateId: null,
  emergencyNumber: "999",
  reviewEveryDays: null,
  body: { ...emptyPlanBody(), ...body },
});

describe("answer cards", () => {
  it("offers Tools: Water for making water safe, and nothing for water alone", async () => {
    const test = await app();
    expect((await search(test, "purify water")).card).toMatchObject({ kind: "tool", url: "/tools/water" });
    expect((await search(test, "how do I boil water")).card?.url).toBe("/tools/water");
    expect((await search(test, "water")).card).toBeNull();
    // Only on the first page, and not on a tab of one kind.
    expect((await search(test, "purify water", "&offset=20")).card).toBeNull();
    expect((await search(test, "purify water", "&kinds=note")).card).toBeNull();
  });

  it("offers the current household's power cut plan for a power cut, and only that household's", async () => {
    const test = await app();
    expect((await search(test, "power cut")).card).toBeNull();
    const { plan } = await ok(test, "POST", "/api/emergency-plans", planInput("When the lights go out", "power-cut"));
    const card = (await search(test, "what to do in a power cut")).card;
    expect(card).toMatchObject({ kind: "plan", title: "When the lights go out", url: `/prepare/plans/${plan.id}` });
    expect((await search(test, "blackout")).card?.url).toBe(`/prepare/plans/${plan.id}`);
    const { household } = await ok(test, "POST", "/api/households", { name: "Cabin" });
    await ok(test, "PUT", "/api/households/current", { id: household.id });
    expect((await search(test, "power cut")).card).toBeNull();
  });

  it("offers the map for the exact name of one place, when the library says little of it", () => {
    const place = { kind: "map-feature", title: "Waterfields", subtitle: "Village, GB", url: "/maps?feature=1" } as SearchResult;
    expect(placeCard("waterfields", [place], 0)).toMatchObject({ kind: "place", url: "/maps?feature=1" });
    expect(placeCard("waterfields", [place], 9)).toBeNull();
    expect(placeCard("water", [place], 0)).toBeNull();
    expect(placeCard("waterfields", [place, { ...place, url: "/maps?feature=2" }], 0)).toBeNull();
  });
});

describe("emergency plans and supplies in search", () => {
  it("finds the current household's plans and supplies, never a person's medical notes, and says whose they are", async () => {
    const test = await app();
    await ok(
      test,
      "POST",
      "/api/emergency-plans",
      planInput("Flood plan", "flooding", {
        steps: [{ id: "s1", phase: "during", text: "Move the sandbags to the back door.", origin: null }],
        people: [{ id: "p1", name: "Gran", remember: "Spare glasses", medical: "Takes warfarin", contactId: null }],
      }),
    );
    await ok(test, "POST", "/api/supplies/items", { name: "Sandbags", category: "equipment", quantity: 12, location: "Garage" });

    const found = await search(test, "sandbags");
    expect(found.householdShown).toBeNull();
    expect(found.results.map((result: Body) => result.kind).sort()).toEqual(["plan", "supply"]);
    const plan = found.results.find((result: Body) => result.kind === "plan");
    expect(plan.url).toMatch(/^\/prepare\/plans\//);
    expect(plan.passages[0].heading).toBe("During");
    expect((await search(test, "warfarin")).total).toBe(0);
    expect((await search(test, "spare glasses")).total).toBe(1);

    // Another household's are not this one's.
    const { household } = await ok(test, "POST", "/api/households", { name: "Cabin" });
    await ok(test, "PUT", "/api/households/current", { id: household.id });
    expect((await search(test, "sandbags")).total).toBe(0);
    await ok(test, "PUT", "/api/households/current", { id: "household" });
    const again = await search(test, "sandbags");
    expect(again.total).toBe(2);
    // With two households, a result says whose it is.
    expect(again.results.find((result: Body) => result.kind === "supply").subtitle).toContain("for ");
    expect(again.householdShown).toMatch(/\w/);

    // Removed, it is gone from search.
    const item = again.results.find((result: Body) => result.kind === "supply");
    expect((await test.api("DELETE", `/api/supplies/items/${item.entityId}`)).status).toBe(200);
    expect((await search(test, "sandbags")).total).toBe(1);
  });
});

describe("a typing slip sent to the reference collections", () => {
  let kiwix: SlowKiwix | undefined;
  afterEach(async () => {
    await kiwix?.close();
    kiwix = undefined;
  });

  it("asks them for the near word as well, and says so", async () => {
    const books = [
      {
        uuid: uuidFor(1),
        name: "water-book",
        title: "Water treatment library",
        delayMs: 0,
        articles: [],
        hits: [{ title: "How to purify water", path: "purify", snippet: "Boil water to purify it." }],
      },
    ];
    kiwix = await startSlowKiwix({ books });
    const test = await app({ OUTPOST_KIWIX_URL: kiwix.url });
    const location = test.ctx.services.storage.getDefault();
    for (const [index, relPath] of writeArchives(location.path, books).entries()) {
      await ok(test, "POST", "/api/kiwix/import", { locationId: location.id, relPath, title: books[index]!.title });
    }
    for (const id of ["one", "two"]) {
      test.ctx.services.search.upsert({
        kind: "note",
        entityId: id,
        title: "Water",
        url: `/notes/${id}`,
        sections: [{ text: "Purify water by boiling." }],
      });
    }
    const base = await test.app.listen({ port: 0, host: "127.0.0.1" });
    const text = await (await fetch(`${base}/api/search/reference?q=${encodeURIComponent("purifiy water")}`)).text();
    const lines = text
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    expect(lines[0]).toMatchObject({ type: "start", instead: { query: "purify water", words: ["purify"] } });
    expect(kiwix.started.some((asked) => asked.includes("purify water"))).toBe(true);
    const found = lines.filter((line) => line.type === "collection").flatMap((line) => line.results);
    expect(found.map((result: Body) => result.title)).toContain("How to purify water");
    // A word the library holds is asked as typed only.
    const plain = await (await fetch(`${base}/api/search/reference?q=${encodeURIComponent("purify water")}`)).text();
    expect(JSON.parse(plain.split("\n")[0]!).instead).toBeUndefined();
  });
});

describe("snippets", () => {
  it("marks the words in every result shown, among many passages holding them", async () => {
    const test = await app();
    for (let index = 0; index < 40; index += 1) {
      test.ctx.services.search.upsert({
        kind: "note",
        entityId: `n${index}`,
        title: `Note ${index}`,
        url: `/notes/n${index}`,
        sections: [{ text: index % 3 === 0 ? `Boil water ${index} for a minute.` : `Water ${index} in the tank.` }],
      });
    }
    const body = await search(test, "boil water");
    expect(body.results.length).toBeGreaterThan(10);
    for (const result of body.results) {
      expect(result.passages.length, result.title).toBeGreaterThan(0);
      const marked = result.passages[0].segments.filter((segment: Body) => segment.hit).map((segment: Body) => segment.text.toLowerCase());
      expect(marked, result.title).toContain("water");
      // Each result's own passage, not another's.
      expect(result.passages[0].segments.map((segment: Body) => segment.text).join("")).toContain(result.title.replace("Note ", ""));
    }
  });
});

describe("what is kept in memory", () => {
  it("knows the owner of every passage, those written before it started included", async () => {
    const test = await app();
    test.ctx.services.search.upsert({ kind: "note", entityId: "x", title: "X", url: "/notes/x", sections: [{ text: "Something." }] });
    const owners = createOwners(test.ctx.sqlite);
    owners.reload();
    const row = test.ctx.sqlite.prepare("SELECT c.id AS chunk, c.entity_row_id AS item FROM chunks c").get() as {
      chunk: number;
      item: number;
    };
    expect(owners.ownerOf(row.chunk)).toBe(row.item);
    expect(owners.item(row.item)).toEqual({ kind: "note", households: null });
    expect(owners.ownerOf(row.chunk + 10_000)).toBe(0);
  });

  it("keeps the vectors in step: new ones are found, and removed ones are not", async () => {
    const test = await app();
    const { sqlite } = test.ctx;
    const { search: index } = test.ctx.services;
    for (const id of ["a", "b", "c"])
      index.upsert({ kind: "note", entityId: id, title: id, url: `/notes/${id}`, sections: [{ text: `Text ${id}.` }] });
    sqlite.prepare("INSERT INTO embedding_models (id, provider, model, dimensions, created_at) VALUES ('t', 'test', 't', 2, 0)").run();
    const chunk = (id: string) =>
      (
        sqlite.prepare("SELECT c.id FROM chunks c JOIN search_entities e ON e.id = c.entity_row_id WHERE e.entity_id = ?").get(id) as {
          id: number;
        }
      ).id;
    const vectors = createFlatVectorIndex(sqlite);
    vectors.upsert("t", [
      { chunkId: chunk("a"), contentHash: "", vector: Float32Array.from([1, 0]) },
      { chunkId: chunk("b"), contentHash: "", vector: Float32Array.from([0, 1]) },
    ]);
    expect(vectors.query("t", Float32Array.from([1, 0]), 1)[0]?.chunkId).toBe(chunk("a"));
    vectors.upsert("t", [{ chunkId: chunk("c"), contentHash: "", vector: Float32Array.from([0.8, 0.6]) }]);
    expect(vectors.query("t", Float32Array.from([0.8, 0.6]), 1)[0]?.chunkId).toBe(chunk("c"));
    // Replaced in place.
    vectors.upsert("t", [{ chunkId: chunk("c"), contentHash: "", vector: Float32Array.from([-1, 0]) }]);
    expect(vectors.query("t", Float32Array.from([1, 0]), 3).map((hit) => hit.chunkId)).toEqual([chunk("a"), chunk("b"), chunk("c")]);
    // Its passage removed, a vector goes with it.
    const gone = chunk("a");
    index.remove("note", "a");
    expect(vectors.query("t", Float32Array.from([1, 0]), 3).map((hit) => hit.chunkId)).not.toContain(gone);
  });
});

describe("the persona tests' questions", () => {
  it("reads a contraction typed without its apostrophe as written with it, and keeps it", () => {
    expect(parseQuery("bleeding wont stop").required).toEqual(["bleeding", "won't", "stop"]);
    expect(parseQuery("car dont start").required).toEqual(["car", "don't", "start"]);
    expect(parseQuery('"wont"').required).toEqual(["wont"]);
  });

  it("takes bleeding on its own as a person's, and brakes as the other sense", () => {
    const question = intent("bleeding wont stop");
    expect(question.medical).toBe(true);
    const forum = adjustFor(question, {
      title: "brakes wont bleed after replacing lines",
      collection: "Motor Vehicle Mechanics Q&A",
      tags: [],
      article: true,
    });
    expect(forum.notes).toContain("another meaning of “bleeding”");
    expect(intent("bleeding brakes").senses).toEqual([]);
  });

  it("counts a medical article titled for another medicine for less than one titled for what was asked", () => {
    const question = intent("can I take paracetamol and ibuprofen together");
    const nhs = "NHS Medicines A to Z";
    const other = adjustFor(question, {
      title: "Taking acrivastine with other medicines and herbal supplements - NHS",
      collection: nhs,
      tags: [],
      article: true,
    });
    const named = adjustFor(question, {
      title: "Paracetamol for adults: painkiller for pain and high temperature - NHS",
      collection: nhs,
      tags: [],
      article: true,
    });
    expect(other.factor).toBeCloseTo(named.factor * NAMES_ANOTHER);
    expect(other.notes).toContain("about something else");
    // A first aid manual's title never names the question: only articles are judged by their titles.
    expect(adjustFor(intent("rescue breaths"), { title: "First aid manual", collection: null, tags: [] }).notes).not.toContain(
      "about something else",
    );
  });
});
