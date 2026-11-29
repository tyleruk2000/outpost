/**
 * A household write names its household (docs/development/households.md). One household
 * is current for the whole Outpost and any device can change it, so a screen opened on
 * Home can save after someone has made Caravan current. Every per-household write takes
 * the household it was opened for and is refused (409) when that is no longer current;
 * Supplies' Household save takes nobody off the People list as a side effect; and a
 * medical sheet never ends linked to someone gone.
 */
import { emptyPlanBody, type HouseholdDto, type HouseholdMovedDetails, isHouseholdMoved, type PeopleLeavingHolds } from "@outpost/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp({}, undefined, { voacapData: false });
});
afterEach(async () => {
  await app?.close();
});

const ok = async (method: string, url: string, body?: unknown) => {
  const response = await app.api(method, url, body);
  expect(response.status, `${method} ${url} ${JSON.stringify(response.body)}`).toBe(200);
  return response.body;
};
const create = async (name: string): Promise<HouseholdDto> => (await ok("POST", "/api/households", { name })).household;
const current = (id: string) => ok("PUT", "/api/households/current", { id });
const record = { bloodGroup: "", medicines: [], allergies: [], conditions: [], notes: "" };
const person = (name: string, householdIds: string[]) =>
  ok("POST", "/api/people", { kind: "person", name, band: "19-64", sex: "female", householdIds }).then(
    (body) => body.person as { id: string },
  );
const plan = (name: string) => ({ name, kind: "other", kindText: "", templateId: null, reviewEveryDays: 180, body: emptyPlanBody() });
const sheets = () => app.ctx.sqlite.prepare("SELECT member_id AS memberId, household_id AS householdId FROM medical_sheets").all();
const withoutStamp = <T extends { updatedAt?: unknown; energyBasis?: unknown }>(value: T) => {
  const { updatedAt: _u, energyBasis: _e, ...rest } = value;
  return rest;
};

const expectMoved = (
  response: { status: number; body: { error: { message: string; details?: unknown } } },
  openedForName: string,
  currentName: string,
) => {
  expect(response.status, JSON.stringify(response.body)).toBe(409);
  expect(response.body.error.message).toBe(
    `This was opened for ${openedForName}, and Outpost is now on ${currentName}. Nothing was saved.`,
  );
  expect(isHouseholdMoved(response.body.error.details)).toBe(true);
  expect(response.body.error.details as HouseholdMovedDetails).toMatchObject({ openedFor: "household", openedForName });
};

describe("a write opened for one household after another was made current", () => {
  it("does not replace Caravan's keeping-in-touch plan with Home's", async () => {
    const caravan = await create("Caravan");
    await current(caravan.id);
    await ok("PUT", "/api/keeping-in-touch", {
      situations: [],
      checkIns: "CARAVAN",
      people: [],
      notes: "caravan notes",
      baseUpdatedAt: null,
    });
    await current("household");
    await ok("PUT", "/api/keeping-in-touch", { situations: [], checkIns: "HOME", people: [], notes: "home notes", baseUpdatedAt: null });
    // A phone opens Home's plan; someone else makes the caravan current; the phone saves.
    const opened = await ok("GET", "/api/keeping-in-touch");
    expect(opened.householdId).toBe("household");
    await current(caravan.id);
    const { updatedAt, ...body } = opened.plan;
    const refused = await app.api("PUT", "/api/keeping-in-touch", {
      ...body,
      notes: "home notes edited",
      baseUpdatedAt: updatedAt,
      householdId: opened.householdId,
    });
    expectMoved(refused, "Home", "Caravan");
    expect((await ok("GET", "/api/keeping-in-touch")).plan).toMatchObject({ checkIns: "CARAVAN", notes: "caravan notes" });
    // Back on Home, the same save goes through.
    await current("household");
    await ok("PUT", "/api/keeping-in-touch", { ...body, notes: "home notes edited", baseUpdatedAt: updatedAt, householdId: "household" });
    expect((await ok("GET", "/api/keeping-in-touch")).plan.notes).toBe("home notes edited");
  });

  it("refuses every per-household write and changes nothing", async () => {
    // Rows of Home's, made while it is current, to be changed by id.
    const item = (await ok("POST", "/api/supplies/items", { name: "Rice", category: "food", quantity: 3 })).item;
    const line = (await ok("POST", "/api/supplies/shopping", { name: "Matches" })).line;
    const sowing = (await ok("POST", "/api/garden/sowings", { name: "Beans", sownOn: "2026-04-01" })).sowing;
    const logLine = (await ok("POST", "/api/event-log", { author: "Ana", text: "Power went off" })).line;
    const check = (await ok("POST", "/api/routine-checks", { name: "Bleed the radiators", everyDays: 365 })).check;
    const homePlan = (await ok("POST", "/api/emergency-plans", plan("Flood"))).plan;
    const home = (await ok("GET", "/api/supplies")).household;
    for (const url of [
      "/api/supplies",
      "/api/supplies/shopping",
      "/api/garden",
      "/api/event-log",
      "/api/routine-checks",
      "/api/emergency-plans",
      "/api/keeping-in-touch",
      "/api/household-book",
      "/api/household-binder",
    ]) {
      expect((await ok("GET", url)).householdId, url).toBe("household");
    }

    const caravan = await create("Caravan");
    await current(caravan.id);
    const before = app.ctx.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[];

    const snapshot = () =>
      JSON.stringify(
        [
          "supply_items",
          "supply_shopping",
          "supply_household",
          "supply_members",
          "household_people",
          "garden_sowings",
          "garden_settings",
          "event_log",
          "routine_checks",
          "emergency_plans",
          "comms_plans",
          "household_book",
          "household_binder",
          "medical_sheets",
          "notes",
        ]
          .filter((table) => before.includes(table))
          .map((table) => app.ctx.sqlite.prepare(`SELECT * FROM ${table}`).all()),
      );
    const was = snapshot();
    const H = { householdId: "household" };
    const q = "?household=household";
    const writes: Array<[string, string, unknown?]> = [
      ["POST", "/api/supplies/items", { ...H, name: "Pasta", category: "food", quantity: 1 }],
      ["PATCH", `/api/supplies/items/${item.id}`, { ...H, quantity: 9 }],
      ["POST", `/api/supplies/items/${item.id}/adjust`, { ...H, by: -1 }],
      ["DELETE", `/api/supplies/items/${item.id}${q}`],
      ["PUT", "/api/supplies/household", { ...H, ...withoutStamp(home) }],
      ["POST", "/api/supplies/shopping/work-out", { ...H }],
      ["POST", "/api/supplies/shopping", { ...H, name: "Candles" }],
      ["PATCH", `/api/supplies/shopping/${line.id}`, { ...H, name: "Long matches" }],
      ["DELETE", `/api/supplies/shopping/${line.id}${q}`],
      ["POST", `/api/supplies/shopping/${line.id}/bought`, { ...H, quantity: 1 }],
      ["POST", "/api/supplies/import/apply", { ...H, rows: [] }],
      ["PUT", "/api/garden/settings", { ...H, lastFrost: "05-12", baseUpdatedAt: null }],
      ["POST", "/api/garden/sowings", { ...H, name: "Peas", sownOn: "2026-04-02" }],
      ["PUT", `/api/garden/sowings/${sowing.id}`, { ...H, name: "Broad beans", sownOn: "2026-04-01" }],
      ["DELETE", `/api/garden/sowings/${sowing.id}${q}`],
      ["POST", "/api/event-log", { ...H, author: "Ana", text: "Water off" }],
      ["PATCH", `/api/event-log/${logLine.id}`, { ...H, text: "Power back" }],
      ["DELETE", `/api/event-log/${logLine.id}${q}`],
      ["POST", "/api/event-log/to-notes", { ...H }],
      ["POST", "/api/routine-checks", { ...H, name: "Test the alarms", everyDays: 30 }],
      ["POST", `/api/routine-checks/suggested${q}`],
      ["PUT", `/api/routine-checks/${check.id}`, { ...H, name: "Bleed them", everyDays: 365 }],
      ["DELETE", `/api/routine-checks/${check.id}${q}`],
      ["POST", `/api/routine-checks/${check.id}/done`, { ...H, by: "Ana" }],
      ["POST", "/api/emergency-plans", { ...H, ...plan("Fire") }],
      ["POST", `/api/emergency-plans/${homePlan.id}/copy${q}`],
      ["PUT", "/api/keeping-in-touch", { ...H, situations: [], checkIns: "x", people: [], notes: "", baseUpdatedAt: null }],
      ["PUT", "/api/household-book", { ...H, householdName: "The Rowans" }],
      ["POST", "/api/household-book/made", { ...H, pages: 4, sections: ["people"], summary: {} }],
      ["POST", "/api/household-binder/made", { ...H, parts: ["plans"], contentAt: 1, pages: 2 }],
      ["POST", "/api/medical-sheets", { ...H, memberId: null, name: "Visitor", record }],
    ];
    for (const [method, url, body] of writes) {
      const response = await app.api(method, url, body);
      expect(response.status, `${method} ${url}: ${JSON.stringify(response.body)}`).toBe(409);
      // A file brought in says so in its own words.
      if (!url.includes("/import/"))
        expect(response.body.error.message, `${method} ${url}`).toBe(
          "This was opened for Home, and Outpost is now on Caravan. Nothing was saved.",
        );
      expect(isHouseholdMoved(response.body.error.details), `${method} ${url}`).toBe(true);
    }
    expect(snapshot()).toBe(was);
    // A plan's copy goes into the current household: named for the caravan, it goes there.
    const copy = (await ok("POST", `/api/emergency-plans/${homePlan.id}/copy?household=${caravan.id}`)).plan;
    expect(app.ctx.sqlite.prepare("SELECT household_id FROM emergency_plans WHERE id = ?").pluck().get(copy.id)).toBe(caravan.id);
  });

  it("goes through when it names the current household, or none (an older page)", async () => {
    const caravan = await create("Caravan");
    await current(caravan.id);
    await ok("POST", "/api/supplies/items", { householdId: caravan.id, name: "Pasta", category: "food", quantity: 1 });
    await ok("POST", "/api/supplies/items", { name: "Rice", category: "food", quantity: 1 });
    const line = (await ok("POST", "/api/supplies/shopping", { householdId: caravan.id, name: "Candles" })).line;
    await ok("DELETE", `/api/supplies/shopping/${line.id}?household=${caravan.id}`);
    expect((await ok("GET", "/api/supplies")).items.map((each: { name: string }) => each.name).sort()).toEqual(["Pasta", "Rice"]);
    expect((await ok("GET", "/api/supplies")).householdId).toBe(caravan.id);
  });

  it("says so plainly when the household it was opened for has been removed", async () => {
    const caravan = await create("Caravan");
    await current(caravan.id);
    await ok("DELETE", `/api/households/household?confirm=true`);
    const refused = await app.api("POST", "/api/event-log", { householdId: "household", author: "Ana", text: "x" });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(
      "This was opened for a household that has since been removed, and Outpost is now on Caravan. Nothing was saved.",
    );
  });
});

describe("Supplies' Household save and the People list", () => {
  it("refuses a stale tab's people, so that Caravan keeps its own and nobody is deleted", async () => {
    const caravan = await create("Caravan");
    const gran = await person("Gran", [caravan.id]);
    await person("Mum", ["household"]);
    await ok("POST", "/api/medical-sheets", { memberId: gran.id, name: "Gran", record });
    const opened = await ok("GET", "/api/supplies"); // a tab open on Home
    await current(caravan.id);
    const refused = await app.api("PUT", "/api/supplies/household", { ...withoutStamp(opened.household), householdId: opened.householdId });
    expectMoved(refused, "Home", "Caravan");
    const people = (await ok("GET", "/api/people")).people.map((each: { name: string; householdIds: string[] }) => [
      each.name,
      each.householdIds,
    ]);
    expect(people).toEqual([
      ["Gran", [caravan.id]],
      ["Mum", ["household"]],
    ]);
    expect(sheets()).toEqual([{ memberId: gran.id, householdId: null }]);
  });

  it("asks before taking someone with a medical sheet off the People list, then keeps the sheet with the household", async () => {
    const caravan = await create("Caravan");
    const gran = await person("Gran", [caravan.id]);
    await ok("POST", "/api/medical-sheets", { memberId: gran.id, name: "Gran", record });
    await current(caravan.id);
    const opened = await ok("GET", "/api/supplies");
    const body = { ...withoutStamp(opened.household), members: [], householdId: caravan.id };
    const refused = await app.api("PUT", "/api/supplies/household", body);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toContain("Gran");
    expect(refused.body.error.details as PeopleLeavingHolds).toEqual({ leaving: [{ id: gran.id, name: "Gran", medicalSheets: 1 }] });
    // Nothing changed: Gran is still in the caravan.
    expect((await ok("GET", "/api/people")).people).toHaveLength(1);
    expect((await ok("GET", "/api/supplies")).household.members).toHaveLength(1);

    await ok("PUT", "/api/supplies/household?confirm=true", body);
    expect((await ok("GET", "/api/people")).people).toHaveLength(0);
    // The sheet is kept, linked to nobody, with the caravan: never a member gone and no household.
    expect(sheets()).toEqual([{ memberId: null, householdId: caravan.id }]);
    expect((await ok("GET", `/api/medical-sheets?household=${caravan.id}`)).sheets.map((each: { name: string }) => each.name)).toEqual([
      "Gran",
    ]);
    expect((await ok("GET", "/api/medical-sheets?household=household")).sheets).toEqual([]);
  });

  it("takes someone without sheets off without asking, and keeps one who is in another household on the list", async () => {
    const caravan = await create("Caravan");
    const both = await person("Both", ["household", caravan.id]);
    const onlyHere = await person("Only here", ["household"]);
    await ok("POST", "/api/medical-sheets", { memberId: both.id, name: "Both", record });
    const opened = await ok("GET", "/api/supplies");
    await ok("PUT", "/api/supplies/household", { ...withoutStamp(opened.household), members: [], householdId: "household" });
    const people = (await ok("GET", "/api/people")).people.map((each: { id: string; householdIds: string[] }) => [
      each.id,
      each.householdIds,
    ]);
    expect(people).toEqual([[both.id, [caravan.id]]]);
    expect(people.some(([id]: [string]) => id === onlyHere.id)).toBe(false);
    expect(sheets()).toEqual([{ memberId: both.id, householdId: null }]);
  });

  it("publishes households.changed once the people are saved, so the sheet is read under its household", async () => {
    const caravan = await create("Caravan");
    const gran = await person("Gran", [caravan.id]);
    await ok("POST", "/api/medical-sheets", { memberId: gran.id, name: "Gran", record });
    await current(caravan.id);
    const seen: unknown[] = [];
    const stop = app.ctx.events.subscribe((event) => {
      if (event.type === "households.changed") {
        seen.push({ people: app.ctx.sqlite.prepare("SELECT count(*) FROM supply_members").pluck().get(), sheets: sheets() });
      }
    });
    const opened = await ok("GET", "/api/supplies");
    await ok("PUT", "/api/supplies/household?confirm=true", { ...withoutStamp(opened.household), members: [], householdId: caravan.id });
    stop();
    expect(seen).toEqual([{ people: 0, sheets: [{ memberId: null, householdId: caravan.id }] }]);
  });

  it("keeps a sheet already left linked to someone gone visible and editable, with the first household", async () => {
    // Data damaged before the fix: the person deleted, the sheet still naming them, with no household.
    const sheet = (await ok("POST", "/api/medical-sheets", { memberId: null, name: "Gran", record })).sheet;
    app.ctx.sqlite.prepare("UPDATE medical_sheets SET member_id = 'gone-person', household_id = NULL WHERE id = ?").run(sheet.id);
    const listed = (await ok("GET", "/api/medical-sheets")).sheets;
    expect(listed.map((each: { name: string; memberId: string | null }) => [each.name, each.memberId])).toEqual([["Gran", "gone-person"]]);
    const people = (await ok("GET", "/api/people")).people as Array<{ id: string }>;
    // The screen tells it by its memberId not being on the People list.
    expect(people.some((each) => each.id === "gone-person")).toBe(false);
    const saved = (
      await ok("PUT", `/api/medical-sheets/${sheet.id}`, {
        memberId: null,
        name: "Gran (Mum's side)",
        record,
        baseUpdatedAt: listed[0].updatedAt,
      })
    ).sheet;
    expect(saved.name).toBe("Gran (Mum's side)");
    expect((await ok("GET", "/api/medical-sheets")).sheets).toHaveLength(1);
  });

  it("leaves such a sheet where it is shown when it is changed with another household current; moving it is the person's choice", async () => {
    const sheet = (await ok("POST", "/api/medical-sheets", { memberId: null, name: "Gran", record })).sheet;
    app.ctx.sqlite.prepare("UPDATE medical_sheets SET member_id = 'gone-person', household_id = NULL WHERE id = ?").run(sheet.id);
    const caravan = await create("Caravan");
    await current(caravan.id);
    const edited = (
      await ok("PUT", `/api/medical-sheets/${sheet.id}`, {
        memberId: "gone-person",
        name: "Gran",
        record: { ...record, notes: "Hearing aid" },
        baseUpdatedAt: sheet.updatedAt,
      })
    ).sheet;
    // Still shown under Home, the first household, as before the edit; not moved to the caravan.
    expect(sheets()).toEqual([{ memberId: "gone-person", householdId: null }]);
    expect((await ok("GET", "/api/medical-sheets?household=household")).sheets).toHaveLength(1);
    expect((await ok("GET", `/api/medical-sheets?household=${caravan.id}`)).sheets).toHaveLength(0);
    // The person says it is for nobody in particular, kept with the caravan: then it goes there.
    await ok("PUT", `/api/medical-sheets/${sheet.id}`, {
      memberId: null,
      name: "Gran",
      record,
      keepWith: caravan.id,
      baseUpdatedAt: edited.updatedAt,
    });
    expect(sheets()).toEqual([{ memberId: null, householdId: caravan.id }]);
  });
});

describe("the emergency-plan limit", () => {
  it("is per household", async () => {
    const insert = app.ctx.sqlite.prepare(
      "INSERT INTO emergency_plans (id, household_id, name, kind, kind_text, template_id, emergency_number, review_every_days, body, use, reviewed_at, opened_at, created_at, updated_at) SELECT ?, household_id, name, kind, kind_text, template_id, emergency_number, review_every_days, body, use, reviewed_at, opened_at, created_at, updated_at FROM emergency_plans WHERE id = ?",
    );
    const first = (await ok("POST", "/api/emergency-plans", plan("Flood"))).plan;
    for (let index = 1; index < 200; index += 1) insert.run(`p${index}`, first.id);
    expect((await app.api("POST", "/api/emergency-plans", plan("One too many"))).status).toBe(409);
    const caravan = await create("Caravan");
    await current(caravan.id);
    await ok("POST", "/api/emergency-plans", plan("Caravan fire"));
  });
});
