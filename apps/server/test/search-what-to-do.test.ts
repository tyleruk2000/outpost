/**
 * Asked what to do about an injury or an emergency (docs/search-ranking.md): which questions are read so, which
 * passages say what to do, a first aid source told from a clinical textbook, and a first aid source whose passage
 * says what to do put first with that passage shown. No rule here names a question, a leaflet or a book: each is
 * tried on a burn, a snake bite, choking and a broken arm alike.
 */
import { afterEach, describe, expect, it } from "vitest";
import { saysWhatToDo } from "../src/modules/search/instructions.ts";
import { adjustFor, applied, SAYS_WHAT_TO_DO } from "../src/modules/search/intent.ts";
import { expandQuery, parseQuery } from "../src/modules/search/query.ts";
import { intentFor, type SearchResult } from "../src/modules/search/service.ts";
import { stem } from "../src/modules/search/stem.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const intent = (q: string) => intentFor(expandQuery(parseQuery(q)).parsed);
const about = (...words: string[]) => new Set(words.map((word) => stem(word)));

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("a question asking what to do about an injury", () => {
  it("is read so in the ways people ask it", () => {
    for (const q of [
      "what to do for a burn",
      "how to treat hypothermia",
      "how do I stop a nosebleed",
      "treat a snake bite",
      "first aid for a sprained ankle",
      "sunburn treatment",
      "broken arm what do I do",
      // Only what has happened: someone is hurt now.
      "bitten by a snake",
      "someone is choking",
      "child has diarrhoea",
      "bleeding wont stop",
    ]) {
      expect(intent(q).whatToDo, q).toBe(true);
    }
  });

  it("is not read into a question about what something is, a bare subject, or anything not medical", () => {
    for (const q of [
      "what is hypothermia",
      "signs of hypothermia",
      "snake bite",
      "hypothermia",
      "can I take paracetamol and ibuprofen together",
      // "First aid" with nothing hurt: a list of what to keep.
      "first aid kit list",
      "how to change a car battery",
      "someone is at the door",
      "treat a fence",
    ]) {
      expect(intent(q).whatToDo ?? false, q).toBe(false);
    }
  });

  it("knows what the injury is, without the person or the words first aid", () => {
    expect(intent("someone is choking").subject).toEqual(about("choking"));
    // "Wont" says only that something is wrong; a child is not anyone.
    const bleeding = intent("bleeding wont stop").subject!;
    expect(bleeding.has(stem("bleeding"))).toBe(true);
    expect(["won't", "won", "t", "stop"].some((word) => bleeding.has(stem(word)))).toBe(false);
    expect(intent("child has diarrhoea").subject!.has(stem("child"))).toBe(true);
    expect(intent("first aid for a sprained ankle").subject).toEqual(about("sprained", "ankle"));
    // With the other forms of its words ("bitten"), and without the word that says what to do.
    const snake = intent("how to treat a snake bite").subject!;
    expect([...about("snake", "bite")].every((word) => snake.has(word))).toBe(true);
    expect(snake.has(stem("treat"))).toBe(false);
  });
});

describe("a passage that says what to do", () => {
  it("is told by what it tells the reader to do, beside the subject", () => {
    expect(
      saysWhatToDo(
        "Burns can be serious so if in doubt, seek medical help. Cool the affected part of the body with cold water until pain is relieved.",
        about("burn"),
      ),
    ).toBe(true);
    expect(
      saysWhatToDo(
        "Snake bite. Keep the casualty still and calm. Do not cut the wound or try to suck out the venom. Call for help and remove rings.",
        about("snake", "bite"),
      ),
    ).toBe(true);
    expect(
      saysWhatToDo(
        "If someone is choking and cannot cough, give up to five back blows, then give up to five abdominal thrusts.",
        about("choking"),
      ),
    ).toBe(true);
    expect(
      saysWhatToDo(
        "If a broken bone is suspected, obtain expert help. Do not move the casualty unless they are in danger. Support the arm in a sling.",
        about("broken", "arm"),
      ),
    ).toBe(true);
    // A textbook's way of saying it counts too: it tells its reader what to do.
    expect(saysWhatToDo("If the infant is burned, immediately put the burned area under cool running water.", about("burn"))).toBe(true);
  });

  it("is not one that describes the condition", () => {
    expect(
      saysWhatToDo(
        "Flame burns are usually deep and appear so at presentation, whereas scald burns may appear much less severe than they are. " +
          "The extent of a burn is given as a percentage of body surface area.",
        about("burn"),
      ),
    ).toBe(false);
    expect(
      saysWhatToDo("Snake bites are most common in rural areas. The venom of vipers causes swelling and bleeding.", about("snake", "bite")),
    ).toBe(false);
    expect(saysWhatToDo("Choking is the fourth leading cause of unintentional injury death.", about("choking"))).toBe(false);
    // One word of advice in a description is not a passage of instructions.
    expect(saysWhatToDo("Burns of this depth heal within three weeks and should be reviewed.", about("burn"))).toBe(false);
  });

  it("is not one whose instructions are about something else, far from the subject", () => {
    const filler = "The store room is at the end of the corridor and holds the spare parts for the pumps. ".repeat(8);
    expect(
      saysWhatToDo(`Burns are recorded in the accident book. ${filler} Check the oil. Do not overfill. Replace the cap.`, about("burn")),
    ).toBe(false);
    expect(saysWhatToDo("Check the oil. Do not overfill. Replace the cap.", about("burn"))).toBe(false);
  });
});

describe("a first aid source and a clinical textbook", () => {
  const filed = "Medicine and first aid";

  it("are told apart by their titles, wherever they are filed", () => {
    for (const q of ["what to do for a burn", "bitten by a snake", "someone is choking", "broken arm what do I do"]) {
      const question = intent(q);
      const leaflet = adjustFor(question, { title: "Basic advice on first aid at work", collection: filed, tags: [] });
      expect(leaflet.notes, q).toContain("favoured: first aid source");
      for (const title of [
        "Medical-Surgical Nursing",
        "Pharmacology for Nurses",
        "War Surgery: working with limited resources",
        "Clinical Anatomy and Physiology",
      ]) {
        const book = adjustFor(question, { title, collection: filed, tags: [] });
        // Still a medical source, and favoured as one: only not called first aid.
        expect(book.notes, `${q}: ${title}`).toContain("favoured: medical source");
        expect(book.factor, `${q}: ${title}`).toBe(leaflet.factor);
      }
    }
    // Tagged first aid, or in a collection that is first aid and nothing else.
    const burn = intent("what to do for a burn");
    expect(adjustFor(burn, { title: "Camping list", collection: null, tags: ["first aid"] }).notes).toContain("favoured: first aid source");
    expect(adjustFor(burn, { title: "Scalds", collection: "First aid", tags: [] }).notes).toContain("favoured: first aid source");
    // Filed with medicine, and not titled first aid: a medical source.
    expect(adjustFor(burn, { title: "Basic Emergency Care", collection: filed, tags: [] }).notes).toContain("favoured: medical source");
    // A first aid source by its title even when the question says "first aid" too.
    const ankle = intent("first aid for a sprained ankle");
    expect(adjustFor(ankle, { title: "First aid manual", collection: null, tags: [] }).notes).toContain("favoured: first aid source");
  });

  it("the first aid source whose passage says what to do is the answer; a textbook's that does is not lifted", () => {
    for (const q of ["what to do for a burn", "bitten by a snake", "someone is choking", "broken arm what do I do"]) {
      const question = intent(q);
      const leaflet = { title: "Basic advice on first aid at work", collection: filed, tags: [] };
      const plain = adjustFor(question, leaflet);
      const answers = adjustFor(question, { ...leaflet, saysWhatToDo: true });
      expect(plain.bonus ?? 0, q).toBe(0);
      expect(answers.bonus, q).toBe(SAYS_WHAT_TO_DO);
      expect(answers.notes, q).toContain("says what to do");
      expect(applied(0.77, answers), q).toBeGreaterThan(applied(0.77, plain) + 0.1);
      const book = adjustFor(question, { title: "Medical-Surgical Nursing", collection: filed, tags: [], saysWhatToDo: true });
      expect(book.bonus ?? 0, q).toBe(0);
      expect(book.notes, q).not.toContain("says what to do");
    }
    // Not for a question that does not ask what to do, nor one that is not about an injury.
    const leaflet = { title: "First aid manual", collection: null, tags: [], saysWhatToDo: true };
    expect(adjustFor(intent("signs of hypothermia"), leaflet).bonus ?? 0).toBe(0);
    expect(adjustFor(intent("how to change a car battery"), leaflet).bonus ?? 0).toBe(0);
    // An encyclopaedia's article is never a first aid source for it, whatever its collection is called.
    const article = adjustFor(intent("what to do for a burn"), {
      title: "Burn",
      collection: "First aid encyclopaedia",
      tags: [],
      article: true,
      saysWhatToDo: true,
    });
    expect(article.bonus ?? 0).toBe(0);
  });

  it("leaves a score of 1 at most", () => {
    const answers = adjustFor(intent("what to do for a burn"), {
      title: "First aid manual",
      collection: null,
      tags: [],
      saysWhatToDo: true,
    });
    expect(applied(0.95, answers)).toBeLessThanOrEqual(1);
    expect(applied(0.95, answers)).toBeGreaterThan(0.95);
  });
});

describe("a library with a first aid leaflet and clinical books", () => {
  type Body = { results: SearchResult[] };
  const page = (n: number, text: string, heading?: string) => ({ page: n, text, ...(heading ? { heading } : {}) });
  /** Pages that mention the injury often and say nothing to do about it: what the words alone like best. */
  const describing = (injury: string, plural: string, from: number) =>
    Array.from({ length: 6 }, (_, index) =>
      page(
        from + index,
        `${plural} ${plural} ${plural}. The classification of ${plural} in table ${index + 1} follows the depth, the extent and the cause of the ${injury}. ` +
          `Statistics for ${plural}: the incidence of ${injury} injury varies by age group, and ${injury} outcomes depend on the ${injury} centre.`,
        // Under a heading that names it: the words like these pages best.
        `Classification of ${plural}`,
      ),
    );

  async function library(): Promise<TestApp> {
    const test = await createTestApp();
    cleanups.push(() => test.close());
    const filed = "Medicine and first aid";
    const add = (entityId: string, title: string, sections: Array<{ page: number; text: string; heading?: string }>) =>
      test.ctx.services.search.upsert({
        kind: "document",
        entityId,
        title,
        collection: filed,
        url: `/library/documents/${entityId}`,
        sections,
      });
    add("leaflet", "Basic advice on first aid for the home", [
      page(1, "What to put in a first aid box, and who to tell. This leaflet does not replace training."),
      page(
        2,
        "Burns can be serious so if in doubt, seek medical help. Cool the affected part of the body with cold water until pain is relieved. " +
          "Thorough cooling may take 20 minutes: do not stop sooner. Do not use creams. Cover the burn loosely with cling film.",
      ),
      page(
        3,
        "Snake bite. Someone bitten by a snake must keep still. Lay the casualty down, keep the bitten limb below the heart and call for help. " +
          "Do not cut the wound or try to suck out the venom.",
      ),
      page(
        4,
        "Choking. If someone is choking and cannot cough, give up to five back blows between the shoulder blades. " +
          "If that fails, give up to five abdominal thrusts. Call an ambulance if the blockage does not clear.",
      ),
      page(
        5,
        "Broken bones. If a broken arm or leg is suspected, obtain expert help. Do not move the casualty unless they are in danger. " +
          "Support a broken arm in a sling and keep it still.",
      ),
    ]);
    add("nursing", "Medical-Surgical Nursing", [
      ...describing("burn", "burns", 500),
      page(
        540,
        "Families will ask what they ought to have done at home before the ambulance came, and why it matters so much in the first minutes. " +
          "If a patient is burned at home, immediately put the injured area under cool running water. Remove clothing and jewellery nearby. " +
          "Do not apply ice.",
      ),
      ...describing("snake bite", "snake bites", 600),
      ...describing("choking", "choking episodes", 700),
      ...describing("broken arm", "broken arms", 800),
    ]);
    add("surgery", "War Surgery: working with limited resources", [
      ...describing("burn", "burns", 280),
      ...describing("snake bite", "snake bites", 300),
      ...describing("broken arm", "broken arms", 320),
    ]);
    return test;
  }
  const search = async (test: TestApp, q: string): Promise<Body> => {
    const response = await test.app.inject({ method: "GET", url: `/api/search?q=${encodeURIComponent(q)}&reference=later&mode=keyword` });
    expect(response.statusCode).toBe(200);
    return response.json();
  };
  const shown = (result: SearchResult) => result.passages.map((passage) => passage.segments.map((segment) => segment.text).join(""));

  it("puts the first aid leaflet first, with the passage that says what to do, for one injury as for another", async () => {
    const test = await library();
    for (const [q, says] of [
      ["what to do for a burn", /cool the affected part/i],
      ["bitten by a snake", /keep still|below the heart/i],
      ["someone is choking", /back blows/i],
      ["broken arm what do I do", /sling|do not move/i],
    ] as const) {
      const body = await search(test, q);
      const first = body.results[0]!;
      expect(first.entityId, q).toBe("leaflet");
      expect(first.why, q).toContain("favoured: first aid source");
      expect(first.why, q).toContain("says what to do");
      expect(shown(first)[0], q).toMatch(says);
      for (const result of body.results.slice(1)) {
        expect(result.why, `${q}: ${result.title}`).toContain("favoured: medical source");
        expect(result.why, `${q}: ${result.title}`).not.toContain("says what to do");
      }
    }
  });

  it("shows a book's passage that says what to do before those that describe, and opens the book there", async () => {
    const test = await library();
    const body = await search(test, "what to do for a burn");
    const nursing = body.results.find((result) => result.entityId === "nursing")!;
    expect(shown(nursing)[0]).toMatch(/immediately put the injured area under cool running water/i);
    expect(nursing.url).toContain("page=540");
    // A book with no such passage shows what it showed before.
    const surgery = body.results.find((result) => result.entityId === "surgery")!;
    expect(shown(surgery)[0]).toMatch(/classification of burns/i);
  });

  it("counts a passage that lacks only a word saying what to do or that something is wrong, not one lacking the injury", async () => {
    const test = await library();
    // The leaflet never says "wont": its page on burns still says what to do about one.
    const burn = await search(test, "burn wont stop");
    const leaflet = burn.results.find((result) => result.entityId === "leaflet")!;
    expect(leaflet.why).toContain("says what to do");
    expect(shown(leaflet)[0]).toMatch(/cool the affected part/i);
    // Its page on a snake's bite says nothing to do about a dog's.
    const dog = await search(test, "bitten by a dog");
    for (const result of dog.results) expect(result.why).not.toContain("says what to do");
  });

  it("changes nothing when the question does not ask what to do", async () => {
    const test = await library();
    const body = await search(test, "burn");
    const nursing = body.results.find((result) => result.entityId === "nursing")!;
    expect(shown(nursing)[0]).toMatch(/classification of burns/i);
    expect(nursing.url).not.toContain("page=540");
    // The page that says what to do is not among the book's best by words: it was looked for, asked what to do.
    expect(shown(nursing).some((text) => /cool running water/i.test(text))).toBe(false);
    for (const result of body.results) expect(result.why).not.toContain("says what to do");
  });
});
