/**
 * The model's look-up tools with several households, and the medical sheets tool itself.
 *
 * A language model in Chat, and any outside program speaking MCP, reads Outpost through
 * `ctx.services.tools`. Each household's sheets, supplies and plans are its own, so a tool
 * must answer for the current household and never name anything of another. Two households
 * are made here, each with a sheet, a supply and a plan under names found nowhere else;
 * every tool that reads them is called directly (as Chat calls it) and through `/mcp`, in
 * each household, and no answer may hold a word of the other's.
 *
 * `medical_sheets` is also tested for what its own comment promises: encrypted sheets are
 * counted and never read, a person's name picks one sheet, and the GP, the pharmacy and the
 * next of kin are left out.
 */
import fs from "node:fs";
import path from "node:path";
import type { HouseholdResponse, PersonResponse } from "@outpost/shared";
import { emptyPlanBody } from "@outpost/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";

const ARMOR = fs.readFileSync(path.join(import.meta.dirname, "fixtures/pgp/message-symmetric.asc"), "utf8").trim();

/** Words that appear only in one household's records. */
const HOME = {
  sheet: "Hawthorn",
  locked: "Hazelwood",
  allergy: "Homepenicillin",
  medicine: "Homesalbutamol",
  supply: "Homebeans",
  plan: "Homeflood",
  step: "Homestep",
  place: "Homeporch",
};
const FAMILY = {
  sheet: "Fennel",
  member: "Foxglove",
  locked: "Figwort",
  allergy: "Famlatex",
  medicine: "Faminsulin",
  supply: "Famlentils",
  plan: "Famfire",
  step: "Famstep",
  place: "Famchapel",
};
/** Contacts on a sheet: never given to a model, in any household. */
const CONTACTS = ["Dr Gpsurname", "01604 000111", "Pharmacyname", "01604 000222", "Kinperson", "07700 900123", "Kinrelation"];

let app: TestApp;
let familyId: string;
let next = 10;

const ok = async <T = unknown>(method: string, url: string, body?: unknown): Promise<T> => {
  const response = await app.api(method, url, body);
  expect(response.status, `${method} ${url} ${JSON.stringify(response.body)}`).toBe(200);
  return response.body as T;
};
const use = (id: string) => ok("PUT", "/api/households/current", { id });

/** The tool as Chat runs it: the service, in this process. */
const direct = async (name: string, args: unknown): Promise<string> => {
  const result = await app.ctx.services.tools.call(name, args, { signal: new AbortController().signal });
  expect(result.ok, `${name}: ${result.text}`).toBe(true);
  return [result.text, result.label ?? "", result.url ?? ""].join("\n");
};

/** The tool as an outside program runs it: a JSON-RPC `tools/call` to `/mcp`, each from an address of its own. */
const mcp = async (name: string, args: unknown): Promise<string> => {
  const response = await app.app.inject({
    method: "POST",
    url: "/mcp",
    remoteAddress: `192.168.9.${next++}`,
    headers: { host: "localhost", "content-type": "application/json" },
    payload: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  expect(response.statusCode, response.body).toBe(200);
  const body = response.json();
  expect(body.error, response.body).toBeUndefined();
  expect(body.result.isError, response.body).toBe(false);
  // Everything the program is sent, not only the text: a name in any field would be a leak.
  return JSON.stringify(body.result);
};

const WAYS = [
  { name: "called directly, as Chat does", run: direct },
  { name: "called through /mcp", run: mcp },
] as const;

async function fill(words: typeof HOME | typeof FAMILY, memberId: string | null): Promise<void> {
  await ok("POST", "/api/medical-sheets", {
    memberId,
    name: words.sheet,
    record: {
      bloodGroup: "O+",
      allergies: [{ id: "a1", what: words.allergy, reaction: "Rash" }],
      conditions: [{ id: "c1", what: "Asthma", note: "Mild" }],
      medicines: [{ id: "m1", name: words.medicine, dose: "Two puffs", when: "When needed", keptWhere: "Coat pocket" }],
      gp: { contactId: null, name: "Dr Gpsurname", phone: "01604 000111" },
      pharmacy: { contactId: null, name: "Pharmacyname", phone: "01604 000222" },
      nextOfKin: [{ id: "k1", contactId: null, name: "Kinperson", phone: "07700 900123", relation: "Kinrelation" }],
      notes: "Carries a card.",
    },
  });
  await ok("POST", "/api/medical-sheets", { memberId: null, name: words.locked, armor: ARMOR });
  await ok("POST", "/api/supplies/items", {
    name: words.supply,
    category: "food",
    quantity: 4,
    unit: "tin",
    kcalPer100g: 84,
    gramsPerUnit: 400,
  });
  const body = emptyPlanBody();
  body.steps = [{ id: "step-1", phase: "before", text: `${words.step}: put the torches by the door.`, origin: null }];
  body.places = [{ id: "place-1", role: "near", markerId: null, name: words.place, note: "Knock twice" }];
  await ok("POST", "/api/emergency-plans", {
    name: words.plan,
    kind: "power-cut",
    kindText: "",
    templateId: null,
    emergencyNumber: "999",
    reviewEveryDays: 180,
    body,
  });
}

beforeAll(async () => {
  app = await createTestApp({}, undefined, { voacapData: false });
  await ok("PATCH", "/api/settings", { "tools.medical": true });
  await ok("PUT", "/api/tools/mcp", { enabled: true });
  // The first household, with its own records.
  await fill(HOME, null);
  // A second, with a person who is in it alone: one of its sheets is that person's, one is the household's.
  familyId = (await ok<HouseholdResponse>("POST", "/api/households", { name: "Family" })).household.id;
  const member = (
    await ok<PersonResponse>("POST", "/api/people", {
      kind: "person",
      name: FAMILY.member,
      band: "19-64",
      sex: "female",
      householdIds: [familyId],
    })
  ).person.id;
  await use(familyId);
  await fill(FAMILY, null);
  await ok("POST", "/api/medical-sheets", { memberId: member, name: FAMILY.member, record: { bloodGroup: "A+" } });
  await use("household");
  await app.ctx.jobs.whenIdle();
}, 60_000);

afterAll(async () => {
  await app?.close();
});

/**
 * Every call a model could make to the tools that read a household's own records, asking for both households' things.
 * Asked in small letters: a tool repeats what it was asked, and the records are written with a capital, so a
 * name in an answer exactly as it was recorded came from a record and not from the question.
 */
const asked = (word: string) => word.toLowerCase();
const CALLS: Array<[string, Record<string, unknown>]> = [
  ["medical_sheets", {}],
  ...[HOME, FAMILY].flatMap(
    (words): Array<[string, Record<string, unknown>]> => [
      ["medical_sheets", { person: asked(words.sheet) }],
      ["medical_sheets", { person: asked(words.locked) }],
      ["supplies", { query: asked(words.supply) }],
      ["emergency_plans", { plan: asked(words.plan) }],
      ["search_library", { query: asked(`${words.sheet} ${words.allergy} ${words.supply} ${words.plan} ${words.step}`) }],
      ["search_library", { query: asked(words.supply) }],
      ["search_library", { query: asked(words.plan) }],
    ],
  ),
  ["medical_sheets", { person: asked(FAMILY.member) }],
  ["supplies", {}],
  ["supplies", { category: "food" }],
  ["emergency_plans", {}],
];

for (const way of WAYS) {
  describe(`tools with several households, ${way.name}`, () => {
    const cases = [
      { household: "the first household", id: () => "household", own: HOME, other: FAMILY },
      { household: "the second, after switching to it", id: () => familyId, own: FAMILY, other: HOME },
      { household: "the first again, after switching back", id: () => "household", own: HOME, other: FAMILY },
    ];
    for (const each of cases) {
      it(`answers for ${each.household}, and never names anything of the other`, async () => {
        await use(each.id());
        try {
          const answers: string[] = [];
          for (const [name, args] of CALLS) {
            const text = await way.run(name, args);
            answers.push(text);
            for (const word of Object.values(each.other))
              expect(text, `${name} ${JSON.stringify(args)} named "${word}"`).not.toContain(word);
          }
          // The guard is only worth having if the tools did answer with this household's own.
          const all = answers.join("\n");
          for (const word of [
            each.own.sheet,
            each.own.allergy,
            each.own.medicine,
            each.own.supply,
            each.own.plan,
            each.own.step,
            each.own.place,
          ])
            expect(all, `nothing named "${word}"`).toContain(word);
        } finally {
          await use("household");
        }
      });
    }

    it("counts only the current household's sheets, plain and encrypted", async () => {
      const first = await way.run("medical_sheets", {});
      expect(first).toContain("1 sheet is encrypted and cannot be read here.");
      expect(first).toContain(`- ${HOME.sheet}, changed`);
      expect(first.match(/, changed \d/g)).toHaveLength(1);
      await use(familyId);
      try {
        const second = await way.run("medical_sheets", {});
        expect(second).toContain("1 sheet is encrypted and cannot be read here.");
        expect(second.match(/, changed \d/g)).toHaveLength(2);
        expect(second).toContain(`- ${FAMILY.sheet}, changed`);
        expect(second).toContain(`- ${FAMILY.member}, changed`);
      } finally {
        await use("household");
      }
    });

    it("leaves the GP, the pharmacy and the next of kin out of a sheet", async () => {
      for (const args of [{}, { person: HOME.sheet }, { person: HOME.locked }, { person: "nobody of that name" }]) {
        const text = await way.run("medical_sheets", args);
        for (const word of CONTACTS) expect(text, `${JSON.stringify(args)} gave "${word}"`).not.toContain(word);
      }
    });
  });
}

describe("medical_sheets", () => {
  const call = (args: unknown) => app.ctx.services.tools.call("medical_sheets", args, { signal: new AbortController().signal });

  it("is off until a person turns the area on", async () => {
    await ok("PATCH", "/api/settings", { "tools.medical": false });
    try {
      expect(app.ctx.services.tools.offered().map((tool) => tool.name)).not.toContain("medical_sheets");
      const refused = await call({});
      expect(refused.ok).toBe(false);
      expect(refused.text).not.toContain(HOME.sheet);
    } finally {
      await ok("PATCH", "/api/settings", { "tools.medical": true });
    }
    expect(app.ctx.services.tools.offered().map((tool) => tool.name)).toContain("medical_sheets");
  });

  it("lists whose sheets can be read, and how many are encrypted", async () => {
    const result = await call({});
    expect(result).toMatchObject({ ok: true, held: true, label: "1 sheet", url: "/prepare/medical" });
    expect(result.text.split("\n")).toEqual([
      "Medical sheets held:",
      expect.stringMatching(new RegExp(`^- ${HOME.sheet}, changed \\d+ \\w+`)),
      "1 sheet is encrypted and cannot be read here.",
      "Ask again with person to read one.",
    ]);
    // An encrypted sheet's name is not given either: only the count.
    expect(result.text).not.toContain(HOME.locked);
  });

  it("reads one person's sheet by name, whole or part, whatever the letter case", async () => {
    for (const person of [HOME.sheet, HOME.sheet.toUpperCase(), HOME.sheet.slice(0, 5)]) {
      const result = await call({ person });
      expect(result.held, person).toBe(true);
      expect(result.url).toMatch(/^\/prepare\/medical\/.+/);
      expect(result.text).toContain(`Medical sheet: ${HOME.sheet}, last changed`);
      expect(result.text).toContain("Blood group: O+.");
      expect(result.text).toContain(`Allergies: ${HOME.allergy} (Rash).`);
      expect(result.text).toContain("Conditions: Asthma (Mild).");
      expect(result.text).toContain(`- ${HOME.medicine}, Two puffs, When needed (kept: Coat pocket)`);
      expect(result.text).toContain("Notes: Carries a card.");
    }
  });

  it("does not read an encrypted sheet, asked for by name, and says who can be read", async () => {
    const result = await call({ person: HOME.locked });
    expect(result.ok).toBe(true);
    expect(result.held).toBe(false);
    expect(result.text).toBe(
      `No readable medical sheet for "${HOME.locked}". Readable sheets: ${HOME.sheet}. 1 sheet is encrypted and cannot be read here.`,
    );
    expect(result.text).not.toContain("BEGIN PGP");
  });

  it("says so when every sheet is encrypted, and when there are none", async () => {
    const fresh = await createTestApp({}, undefined, { voacapData: false });
    try {
      const run = (args: unknown) => fresh.ctx.services.tools.call("medical_sheets", args, { signal: new AbortController().signal });
      expect((await fresh.api("PATCH", "/api/settings", { "tools.medical": true })).status).toBe(200);
      expect((await run({})).text).toBe("No medical sheet can be read. Sheets are made under Preparedness → Medical sheets.");
      expect((await fresh.api("POST", "/api/medical-sheets", { memberId: null, name: "Locked", armor: ARMOR })).status).toBe(200);
      const locked = await run({});
      expect(locked.held).toBe(false);
      expect(locked.text).toBe(
        "No medical sheet can be read. Sheets are made under Preparedness → Medical sheets. 1 sheet is encrypted and cannot be read here.",
      );
    } finally {
      await fresh.close();
    }
  });
});
