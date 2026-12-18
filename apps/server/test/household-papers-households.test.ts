/**
 * Each household's papers on a real server: medical sheets that stay with their person (one
 * sheet in both households of someone in two), a plan for keeping in touch, a book and a
 * binder record for each household, and the book read round a portable household's
 * position. With one household everything is as it was.
 */
import type {
  BinderStatus,
  BookFacts,
  BookResponse,
  CommsResponse,
  HouseholdDto,
  HouseholdResponse,
  MedicalSheet,
  MedicalSheetsResponse,
  PersonResponse,
} from "@outpost/shared";
import { ANTENNA_PRESETS, emptyPlanBody } from "@outpost/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { builtInInstallation, defaultModelDir } from "../src/modules/semantic/built-in-model.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp({}, undefined, { voacapData: false });
});
afterEach(async () => {
  await app?.close();
});

const ok = async <T = unknown>(method: string, url: string, body?: unknown): Promise<T> => {
  const response = await app.api(method, url, body);
  expect(response.status, `${method} ${url} ${JSON.stringify(response.body)}`).toBe(200);
  return response.body as T;
};
const person = async (name: string, householdIds?: string[]) =>
  (
    await ok<PersonResponse>("POST", "/api/people", {
      kind: "person",
      name,
      band: "19-64",
      sex: "female",
      ...(householdIds ? { householdIds } : {}),
    })
  ).person.id;
const household = async (body: Record<string, unknown>): Promise<HouseholdDto> =>
  (await ok<HouseholdResponse>("POST", "/api/households", body)).household;
const use = (id: string) => ok("PUT", "/api/households/current", { id });
const sheet = async (name: string, memberId: string | null) =>
  (await ok<{ sheet: MedicalSheet }>("POST", "/api/medical-sheets", { name, memberId, record: { bloodGroup: "O+" } })).sheet.id;
const names = async () => (await ok<MedicalSheetsResponse>("GET", "/api/medical-sheets")).sheets.map((each) => each.name).sort();
const comms = (notes: string, baseUpdatedAt?: number | null) =>
  ok<CommsResponse>("PUT", "/api/keeping-in-touch", { notes, ...(baseUpdatedAt === undefined ? {} : { baseUpdatedAt }) });

describe("one household", () => {
  it("keeps every paper under the household's id, as before, and says there is only one", async () => {
    const ana = await person("Ana");
    await sheet("Ana", ana);
    await sheet("Visitor", null);
    const body = await ok<MedicalSheetsResponse>("GET", "/api/medical-sheets");
    expect(body.sheets.map((each) => each.name)).toEqual(["Ana", "Visitor"]);
    expect(body.household).toEqual({ id: "household", name: "Home", several: false });
    await comms("Ring at six");
    await ok("PUT", "/api/household-book", { householdName: "The Rowans" });
    await ok("POST", "/api/household-binder/made", { parts: ["plans"], contentAt: 1, pages: 2 });
    const ids = (table: string) => app.ctx.sqlite.prepare(`SELECT id FROM ${table}`).pluck().all();
    expect(ids("comms_plans")).toEqual(["household"]);
    expect(ids("household_book")).toEqual(["household"]);
    expect(ids("household_binder")).toEqual(["household"]);
    // A person's sheet goes with the person; one for nobody in particular is kept with the household.
    expect(app.ctx.sqlite.prepare("SELECT name, household_id AS h FROM medical_sheets ORDER BY name").all()).toEqual([
      { name: "Ana", h: null },
      { name: "Visitor", h: "household" },
    ]);
  });
});

describe("several households", () => {
  it("lists a household's people's sheets and its own, with a person in two households in both", async () => {
    const ana = await person("Ana");
    const ben = await person("Ben");
    const family = await household({ name: "Family" });
    const cat = await person("Cat", [family.id]);
    await ok("PUT", `/api/households/${family.id}/people`, { personIds: [ana, cat] });
    await sheet("Ana", ana);
    await sheet("Ben", ben);
    await sheet("Lodger", null);
    await use(family.id);
    await sheet("Cat", cat);
    await sheet("Neighbour", null);

    expect(await names()).toEqual(["Ana", "Cat", "Neighbour"]);
    const body = await ok<MedicalSheetsResponse>("GET", "/api/medical-sheets");
    expect(body.household).toEqual({ id: family.id, name: "Family", several: true });
    await use("household");
    expect(await names()).toEqual(["Ana", "Ben", "Lodger"]);
    // One sheet for Ana, not one in each household.
    expect(app.ctx.sqlite.prepare("SELECT count(*) FROM medical_sheets WHERE member_id = ?").pluck().get(ana)).toBe(1);
    // The model's tools read the current household's, as the screen does; search holds every plain sheet.
    expect(app.ctx.services.householdPapers.medical.list().map((each) => each.name)).toEqual(["Ana", "Ben", "Lodger"]);
    expect(app.ctx.services.householdPapers.medical.listAll()).toHaveLength(5);
    // A phone bringing its copy of the family's sheets up to date asks for that household by name, whichever is current.
    const theirs = await ok<MedicalSheetsResponse>("GET", `/api/medical-sheets?household=${family.id}`);
    expect(theirs.sheets.map((each) => each.name).sort()).toEqual(["Ana", "Cat", "Neighbour"]);
    expect(theirs.household).toEqual({ id: family.id, name: "Family", several: true });
    expect((await app.api("GET", "/api/medical-sheets?household=gone")).status).toBe(404);
  });

  it("finds a sheet in search in each household it is listed in, and in no other", async () => {
    await ok("PATCH", "/api/settings", { "medical.inSearch": true });
    const ana = await person("Ana");
    const ben = await person("Ben");
    const family = await household({ name: "Family" });
    const cat = await person("Cat", [family.id]);
    await ok("PUT", `/api/households/${family.id}/people`, { personIds: [ana, cat] });
    const write = (name: string, memberId: string | null) =>
      ok("POST", "/api/medical-sheets", { name, memberId, record: { notes: `${name} takes warfarin daily` } });
    await write("Ana", ana);
    await write("Ben", ben);
    await use(family.id);
    await write("Cat", cat);
    const found = async () => {
      const body = await ok<{ results: Array<{ kind: string; title: string }>; householdShown: string | null }>(
        "GET",
        "/api/search?q=warfarin&reference=later",
      );
      return {
        titles: body.results
          .filter((result) => result.kind === "medical")
          .map((result) => result.title)
          .sort(),
        body,
      };
    };
    const inFamily = await found();
    expect(inFamily.titles).toEqual(["Medical sheet: Ana", "Medical sheet: Cat"]);
    expect(inFamily.body.householdShown).toBe("Family");
    await use("household");
    expect((await found()).titles).toEqual(["Medical sheet: Ana", "Medical sheet: Ben"]);
    // The passages a model is given follow the household too.
    const passages = await app.ctx.services.search.searchPassages({ q: "warfarin", mode: "keyword" });
    const owners = app.ctx.services.search.getChunks(passages.hits.map((hit) => hit.chunkId)).map((chunk) => chunk.title);
    expect(owners.sort()).toEqual(["Medical sheet: Ana", "Medical sheet: Ben"]);
    // Ben joins Family: his sheet is found there as well, as the screen lists it there.
    await ok("PUT", `/api/households/${family.id}/people`, { personIds: [ana, cat, ben] });
    await use(family.id);
    expect((await found()).titles).toEqual(["Medical sheet: Ana", "Medical sheet: Ben", "Medical sheet: Cat"]);
  });

  it("gives no hint in another household that a word is in a sheet, a plan or a supply list", async () => {
    await ok("PATCH", "/api/settings", { "medical.inSearch": true });
    const family = await household({ name: "Family" });
    // Household A (Home): two sheets and a plan saying words nothing else in the library holds.
    const ana = await person("Ana");
    const ben = await person("Ben");
    await ok("POST", "/api/medical-sheets", { name: "Ana", memberId: ana, record: { notes: "Ana takes warfarin nightly" } });
    await ok("POST", "/api/medical-sheets", { name: "Ben", memberId: ben, record: { notes: "Ben takes warfarin mornings" } });
    await ok("POST", "/api/emergency-plans", {
      name: "Meeting at the rendezvous",
      kind: "other",
      kindText: "",
      templateId: null,
      emergencyNumber: "999",
      reviewEveryDays: 180,
      body: emptyPlanBody(),
    });
    for (const name of ["Sauerkraut jars", "Sauerkraut tins"]) {
      await ok("POST", "/api/supplies/items", { category: "food", quantity: 1, name });
    }
    // What every household may find: a note about plasters, in both.
    for (const id of ["one", "two"]) {
      app.ctx.services.search.upsert({
        kind: "note",
        entityId: id,
        title: "First aid box",
        url: `/notes/${id}`,
        sections: [{ text: "Plasters and bandages." }],
      });
    }
    // In A the words are there, and a slip for them is put right.
    expect((await ok<{ didYouMean: { query: string } | null }>("GET", "/api/search?q=warfarn&reference=later")).didYouMean?.query).toBe(
      "warfarin",
    );
    await use(family.id);
    const asked = async (q: string) => {
      const body = await ok<{
        results: Array<{ entityId: string }>;
        didYouMean: unknown;
        relaxed: boolean;
        total: number;
        everyWord: number;
        facets: Record<string, number>;
        alsoSearched: string[];
        notInLibrary: string[];
        apart: boolean;
      }>("GET", `/api/search?q=${encodeURIComponent(q)}&reference=later`);
      return {
        ids: body.results.map((result) => result.entityId),
        didYouMean: body.didYouMean,
        relaxed: body.relaxed,
        total: body.total,
        everyWord: body.everyWord,
        facets: body.facets,
        // Other ways of saying a word are searched only when the library holds them: none of the other household's count.
        alsoSearched: body.alsoSearched,
        // The word is "not in the library" here, as a word no passage holds at all is.
        notInLibrary: body.notInLibrary.length,
        apart: body.apart,
      };
    };
    // In B: no offer of the word, and every answer is the one given for a word no passage holds at all.
    for (const q of ["warfarn", "rendevous", "warfarin", "rendezvous", "sauerkrat", "sauerkraut"])
      expect((await asked(q)).didYouMean, q).toBeNull();
    expect(await asked("warfarin plasters")).toEqual(await asked("qzxqzxqz plasters"));
    expect(await asked("rendezvous plasters")).toEqual(await asked("qzxqzxqzxq plasters"));
    expect(await asked("warfarin")).toEqual(await asked("qzxqzxqz"));
    expect(await asked("sauerkraut plasters")).toEqual(await asked("qzxqzxqzxq plasters"));
    // The passages given to an answer say nothing of it either.
    expect(
      (await app.ctx.services.search.searchPassages({ q: "warfarin plasters", mode: "keyword" })).hits.map((hit) => hit.coverage),
    ).toEqual((await app.ctx.services.search.searchPassages({ q: "qzxqzxqz plasters", mode: "keyword" })).hits.map((hit) => hit.coverage));
  });

  it("counts in the search index's figures only what the current household may find", async () => {
    const family = await household({ name: "Family" });
    await use(family.id);
    const before = await ok<{ entities: Record<string, number>; chunks: number }>("GET", "/api/search/stats");
    await use("household");
    await ok("POST", "/api/emergency-plans", {
      name: "Meeting at the rendezvous",
      kind: "other",
      kindText: "",
      templateId: null,
      emergencyNumber: "999",
      reviewEveryDays: 180,
      body: emptyPlanBody(),
    });
    const home = await ok<{ entities: Record<string, number>; chunks: number }>("GET", "/api/search/stats");
    expect(home.chunks).toBeGreaterThan(before.chunks);
    await use(family.id);
    // The other household's plan changes nothing here.
    expect(await ok("GET", "/api/search/stats")).toEqual(before);
  });

  it("keeps a sheet whose person left every household where it was kept, and the sheets of someone removed with their household", async () => {
    const ana = await person("Ana");
    const family = await household({ name: "Family" });
    await sheet("Ana", ana);
    // Taken out of every household, Ana is still on the People list: her sheet stays in this household.
    await ok("PUT", "/api/households/household/people", { personIds: [] });
    expect(await names()).toEqual(["Ana"]);
    await use(family.id);
    expect(await names()).toEqual([]);
    // Put in Family, her sheet goes with her.
    await ok("PUT", `/api/households/${family.id}/people`, { personIds: [ana] });
    expect(await names()).toEqual(["Ana"]);
    await use("household");
    expect(await names()).toEqual([]);
  });

  it("keeps a plan for keeping in touch, a book and a binder record for each household", async () => {
    const family = await household({ name: "Family" });
    const home = await comms("Ring at six");
    await ok("PUT", "/api/household-book", { householdName: "The Rowans", days: 7 });
    await ok("POST", "/api/household-binder/made", { parts: ["plans"], contentAt: 1, pages: 2 });

    await use(family.id);
    const fresh = await ok<CommsResponse>("GET", "/api/keeping-in-touch");
    expect(fresh.plan.updatedAt).toBeNull();
    expect(fresh.plan.notes).toBe("");
    // A plan read before it was ever saved in this household saves, whatever the other household holds.
    await comms("Meet at the church", null);
    expect((await ok<BookResponse>("GET", "/api/household-book")).answers.householdName).toBe("");
    expect((await ok<BinderStatus>("GET", "/api/household-binder")).made).toBeNull();
    await ok("PUT", "/api/household-book", { householdName: "Gran's", days: 3 });

    await use("household");
    expect((await ok<CommsResponse>("GET", "/api/keeping-in-touch")).plan).toMatchObject({
      notes: "Ring at six",
      updatedAt: home.plan.updatedAt,
    });
    expect((await ok<BookResponse>("GET", "/api/household-book")).answers).toMatchObject({ householdName: "The Rowans", days: 7 });
    expect((await ok<BinderStatus>("GET", "/api/household-binder")).made?.pages).toBe(2);
    expect(app.ctx.sqlite.prepare("SELECT id FROM comms_plans ORDER BY id = 'household' DESC").pluck().all()).toEqual([
      "household",
      family.id,
    ]);
    // Counted and erased in every household.
    expect(app.ctx.services.householdPapers.kept.count()).toBe(5);
    app.ctx.services.householdPapers.kept.eraseAll();
    expect(app.ctx.services.householdPapers.kept.count()).toBe(0);
  });

  it("lets each household link a radio plan, which is everyone's, and keeps each household's link its own", async () => {
    const station = (id: string, lat: number) => ({
      id,
      name: id,
      lat,
      lon: -1,
      powerWatts: 10,
      antenna: ANTENNA_PRESETS[0]!.spec,
      antennaName: "",
      noise: "residential",
    });
    const radio = (
      await ok<{ plan: { id: string } }>("POST", "/api/radio/communication-plans", {
        name: "Family net",
        notes: "",
        stations: [station("home", 51.5), station("gran", 54.4)],
        date: "2026-11-16",
        fromUtc: 8,
        toUtc: 17,
        bands: ["40m"],
        mode: "ssb",
        requiredSnrDb: null,
        referenceBandwidthHz: null,
        solar: { source: "table" },
        links: [],
      })
    ).plan.id;
    const linking = (householdId: string) => ({
      householdId,
      baseUpdatedAt: null,
      situations: [{ id: "s", name: "Phones down", steps: [{ id: "1", level: "primary", means: "radio", radioPlanId: radio }] }],
    });
    const family = await household({ name: "Family" });
    const home = await ok<CommsResponse>("PUT", "/api/keeping-in-touch", linking("household"));
    expect(home.resolved.radioPlans[radio]?.name).toBe("Family net");

    // Family's plan is its own: Home's link is not in it, and nothing of the radio plan is answered until Family links it.
    await use(family.id);
    const fresh = await ok<CommsResponse>("GET", "/api/keeping-in-touch");
    expect(fresh.plan.situations).toEqual([]);
    expect(fresh.resolved.radioPlans).toEqual({});
    // A save opened for Home is refused once Family is current, so a link never lands in the wrong household.
    expect((await app.api("PUT", "/api/keeping-in-touch", linking("household"))).status).toBe(409);
    // Radio plans are kept for every household, so Family may link the same one.
    const theirs = await ok<CommsResponse>("PUT", "/api/keeping-in-touch", linking(family.id));
    expect(theirs.resolved.radioPlans[radio]?.name).toBe("Family net");

    // Deleted, it is gone for both, and each household's step stays.
    await ok("DELETE", `/api/radio/communication-plans/${radio}`);
    expect((await ok<CommsResponse>("GET", "/api/keeping-in-touch")).resolved.radioPlans).toEqual({ [radio]: null });
    await use("household");
    const back = await ok<CommsResponse>("GET", "/api/keeping-in-touch");
    expect(back.resolved.radioPlans).toEqual({ [radio]: null });
    expect(back.plan.situations[0]!.steps[0]!.radioPlanId).toBe(radio);
  });

  it("says one household's book is out of date for its own sheets, not another's", async () => {
    const ana = await person("Ana");
    const family = await household({ name: "Family" });
    await ok("POST", "/api/household-book/made", { pages: 10, sections: ["people"], summary: {} });
    await use(family.id);
    await ok("POST", "/api/household-book/made", { pages: 10, sections: ["people"], summary: {} });
    await use("household");
    await sheet("Ana", ana);
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toContain("medical");
    await use(family.id);
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).not.toContain("medical");
  });

  it("removes a household's own papers and unlinked sheets with it, and keeps its people's sheets", async () => {
    const ana = await person("Ana");
    const family = await household({ name: "Family", copyPeopleFrom: "household" });
    await use(family.id);
    await sheet("Ana", ana);
    await sheet("Neighbour", null);
    await comms("Family plan");
    await ok("DELETE", `/api/households/${family.id}?confirm=true`);
    expect(await names()).toEqual(["Ana"]);
    expect(app.ctx.sqlite.prepare("SELECT id FROM comms_plans").pluck().all()).toEqual([]);
  });

  it("reads the book round a portable household's position, saying when it was set", async () => {
    await ok("POST", "/api/maps/markers", { name: "Cottage", lat: 51.5, lon: -1, icon: "home" });
    const van = await household({ name: "The van", kind: "portable" });
    await use(van.id);
    expect((await ok<BookFacts>("GET", "/api/household-book/facts")).home).toBeNull();
    const before = Date.now();
    await ok("PUT", `/api/households/${van.id}/here`, { lat: 56.8, lon: -5.1, source: "map" });
    const facts = await ok<BookFacts>("GET", "/api/household-book/facts");
    expect(facts.home).toMatchObject({ kind: "here", name: "Where The van is now", lat: 56.8, lon: -5.1, country: "GB" });
    expect(facts.home!.at).toBeGreaterThanOrEqual(before);
    await use("household");
    expect((await ok<BookFacts>("GET", "/api/household-book/facts")).home).toMatchObject({ kind: "place", name: "Cottage", at: null });
  });
});

// With the model that comes with Outpost, when its files are here.
describe.skipIf(!builtInInstallation(defaultModelDir()).installed)("several households, with search by meaning on", () => {
  it("finds by meaning only the current household's sheets, and another's take none of its places", { timeout: 120_000 }, async () => {
    await ok("PATCH", "/api/settings", { "medical.inSearch": true });
    const family = await household({ name: "Family" });
    for (let index = 0; index < 12; index += 1) {
      await ok("POST", "/api/medical-sheets", {
        name: `Home ${index}`,
        memberId: null,
        record: { notes: `Takes warfarin, a blood thinner, dose ${index}` },
      });
    }
    await use(family.id);
    await ok("POST", "/api/medical-sheets", { name: "Cat", memberId: null, record: { notes: "Takes an anticoagulant to thin the blood" } });
    await ok("PATCH", "/api/settings", { "search.semantic.enabled": true });
    await app.ctx.services.semantic.settled();
    await app.ctx.jobs.whenIdle(100_000);
    const q = encodeURIComponent("blood thinning medicine");
    const titles = async (extra: string) =>
      (await ok<{ results: Array<{ title: string }> }>("GET", `/api/search?q=${q}&reference=later${extra}`)).results.map(
        (result) => result.title,
      );
    // Twelve sheets of the other household are nearer in meaning; this household's one is still found, and none of theirs.
    expect(await titles("&mode=semantic&limit=2")).toEqual(["Medical sheet: Cat"]);
    expect((await titles("&loose=1")).filter((title) => title.startsWith("Medical sheet: Home"))).toEqual([]);
    const passages = await app.ctx.services.search.searchPassages({ q: "blood thinning medicine", mode: "semantic", limit: 3 });
    expect(app.ctx.services.search.getChunks(passages.hits.map((hit) => hit.chunkId)).map((chunk) => chunk.title)).toEqual([
      "Medical sheet: Cat",
    ]);
    // With meaning on, what the list says about the words (counts, words searched, words not in the library) is the
    // same for a word only the other household's sheets hold as for one no passage holds.
    const about = async (word: string) => {
      const body = await ok<{
        facets: Record<string, number>;
        total: number;
        everyWord: number;
        alsoSearched: string[];
        notInLibrary: string[];
        didYouMean: unknown;
        results: Array<{ title: string }>;
      }>("GET", `/api/search?q=${encodeURIComponent(`${word} blood`)}&reference=later`);
      expect(body.results.filter((result) => result.title.startsWith("Medical sheet: Home"))).toEqual([]);
      return {
        facets: body.facets,
        total: body.total,
        everyWord: body.everyWord,
        alsoSearched: body.alsoSearched,
        notInLibrary: body.notInLibrary.length,
        didYouMean: body.didYouMean,
      };
    };
    expect(await about("warfarin")).toEqual(await about("qzxqzxqz"));
  });
});
