/**
 * What "erase everything" and removing a household do, held as it was before the
 * personal-data registry (core/personal.ts, audit finding AR-1) took over from the lists
 * written out by hand in modules/manage/cleanup.ts and modules/households/service.ts.
 *
 * The figures below were recorded from the code as it stood before the registry, with one
 * row in every table. They hold: what the plan counts and what the erase reports, field by
 * field and in the same order; the order modules are erased in (seen as the order of their
 * live events); which tables go with a household and which field of "what goes with it"
 * counts each; and the live events a removal sends (which ones, not their order). A module moved to the registry must
 * leave every one of them as it is.
 */
import type { CleanupPlan, CleanupResult, HouseholdHolds } from "@outpost/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEvent } from "../src/core/events.ts";
import { waitFor } from "./fixtures/downloads/file-server.ts";
import { fillEveryTable } from "./fixtures/every-table.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

/** Live events as they were published, but for the progress of jobs. */
function listen(app: TestApp): { types: string[]; stop(): void } {
  const types: string[] = [];
  const stop = app.ctx.events.subscribe((event: AppEvent) => {
    if (event.type !== "job.updated") types.push(event.type);
  });
  return { types, stop };
}

describe("erase everything, with one row in every table", () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await createTestApp();
    fillEveryTable(app);
  });
  afterAll(async () => {
    await app?.close();
  });

  it("counts, in the plan, what it always counted, field by field and in the same order", async () => {
    const plan = (await app.api<CleanupPlan>("POST", "/api/manage/plan", { scope: "everything" })).body;
    expect(JSON.stringify(plan.personal)).toBe(PLAN);
  });

  it("erases module by module in the order it always did, and reports the same", async () => {
    const heard = listen(app);
    const started = await app.api("POST", "/api/manage/cleanup/everything", { confirm: "erase everything" });
    expect(started.status).toBe(200);
    const job = await waitFor(
      () => {
        const row = app.ctx.jobs.get(started.body.job.id);
        return row && ["succeeded", "failed", "cancelled"].includes(row.state) ? row : undefined;
      },
      "the erase to finish",
      30_000,
    );
    heard.stop();
    expect(job.state).toBe("succeeded");
    const result = job.result as CleanupResult;
    expect(result.failed).toEqual([]);
    expect(JSON.stringify(result.personal)).toBe(RESULT);
    expect(heard.types).toEqual(EVENTS);
  }, 60_000);
});

describe("a household with a different number of rows in each of its tables", () => {
  let app: TestApp;
  let id: string;
  beforeAll(async () => {
    app = await createTestApp({}, undefined, { voacapData: false });
    const made = await app.api("POST", "/api/households", { name: "Caravan" });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    id = made.body.household.id;
  });
  afterAll(async () => {
    await app?.close();
  });

  /** `rows` rows of the household's in a table, each column filled by its type. */
  function fill(table: string, rows: number, key: "household_id" | "id" = "household_id"): void {
    const columns = app.ctx.sqlite.pragma(`table_info("${table}")`) as Array<{
      name: string;
      type: string;
      notnull: number;
      dflt_value: unknown;
      pk: number;
    }>;
    for (let row = 0; row < rows; row += 1) {
      const values: Record<string, unknown> = {};
      for (const column of columns) {
        if (column.name === key) values[column.name] = id;
        else if (column.pk > 0 && column.type.toLowerCase() === "integer") continue;
        else if (column.pk > 0) values[column.name] = `pin-${table}-${row}`;
        else if (column.notnull === 1 && column.dflt_value === null) values[column.name] = column.type.toLowerCase() === "text" ? "{}" : 1;
      }
      const names = Object.keys(values);
      app.ctx.sqlite
        .prepare(`INSERT INTO "${table}" (${names.map((name) => `"${name}"`).join(", ")}) VALUES (${names.map(() => "?").join(", ")})`)
        .run(...Object.values(values));
    }
  }

  it("says what goes with it table by table, and sends the same live events when it goes", () => {
    for (const [index, table] of ROW_TABLES.entries()) fill(table, index + 1);
    for (const table of ONE_ROW_TABLES) fill(table, 1, "id");
    const holds: HouseholdHolds = app.ctx.services.households.holds(id);
    expect(JSON.stringify(holds)).toBe(HOLDS);

    const heard = listen(app);
    app.ctx.services.households.remove(id, { confirm: true });
    heard.stop();
    expect(heard.types[0]).toBe("households.changed");
    expect(heard.types.slice(1).sort()).toEqual(REMOVE_EVENTS);
    for (const table of ROW_TABLES) {
      expect(app.ctx.sqlite.prepare(`SELECT count(*) FROM "${table}" WHERE household_id = ?`).pluck().get(id), table).toBe(0);
    }
    for (const table of ONE_ROW_TABLES) {
      expect(app.ctx.sqlite.prepare(`SELECT count(*) FROM "${table}" WHERE id = ?`).pluck().get(id), table).toBe(0);
    }
  });
});

describe("a module that registers what it keeps, and is named nowhere else", () => {
  let app: TestApp;
  let erasedAfter: string[] | null = null;
  beforeAll(async () => {
    app = await createTestApp({}, undefined, { voacapData: false });
    app.ctx.sqlite.exec("CREATE TABLE test_kept (id INTEGER PRIMARY KEY, household_id TEXT NOT NULL)");
    app.ctx.sqlite.exec("CREATE TABLE test_kept_one (id TEXT PRIMARY KEY)");
    const heard = listen(app);
    app.ctx.personal.register({
      key: "test-kept",
      count: () => ({ heard: 40, routes: 2 }),
      eraseAll(failed) {
        erasedAfter = [...heard.types];
        failed("One of the test's things", "It would not go.");
        app.ctx.sqlite.exec("DELETE FROM test_kept; DELETE FROM test_kept_one");
        return { heard: 40, routes: 2 };
      },
      household: { rows: [{ table: "test_kept", holds: "sowings" }], singletons: ["test_kept_one"], events: ["calibre.changed"] },
    });
  });
  afterAll(async () => {
    await app?.close();
  });

  it("may register once", () => {
    expect(() => app.ctx.personal.register({ key: "test-kept", eraseAll: () => ({}) })).toThrow(/twice/);
  });

  it("has its household rows counted and removed with the household, and its event sent", async () => {
    const made = await app.api("POST", "/api/households", { name: "Caravan" });
    const id: string = made.body.household.id;
    app.ctx.sqlite.prepare("INSERT INTO test_kept (household_id) VALUES (?), (?), ('another')").run(id, id);
    app.ctx.sqlite.prepare("INSERT INTO test_kept_one (id) VALUES (?), ('another')").run(id);
    expect(app.ctx.services.households.holds(id)).toMatchObject({ sowings: 2, papers: 1 });
    const heard = listen(app);
    app.ctx.services.households.remove(id, { confirm: true });
    heard.stop();
    expect(heard.types).toContain("calibre.changed");
    // Its own went; another household's stayed.
    expect(app.ctx.sqlite.prepare("SELECT household_id FROM test_kept").pluck().all()).toEqual(["another"]);
    expect(app.ctx.sqlite.prepare("SELECT id FROM test_kept_one").pluck().all()).toEqual(["another"]);
  });

  it("is counted in the plan and erased after the modules that have always been erased, its figures added to theirs", async () => {
    const plan = (await app.api<CleanupPlan>("POST", "/api/manage/plan", { scope: "everything" })).body;
    expect(plan.personal).toMatchObject({ heard: 40, routes: 2 });
    const started = await app.api("POST", "/api/manage/cleanup/everything", { confirm: "erase everything" });
    const job = await waitFor(
      () => {
        const row = app.ctx.jobs.get(started.body.job.id);
        return row && ["succeeded", "failed", "cancelled"].includes(row.state) ? row : undefined;
      },
      "the erase to finish",
      30_000,
    );
    const result = job.result as CleanupResult;
    expect(result.personal).toMatchObject({ heard: 40, routes: 2 });
    expect(result.failed).toEqual([{ title: "One of the test's things", reason: "It would not go." }]);
    // The modules that have always been erased went first: the board is the last of them to send an event from an empty server.
    expect(erasedAfter?.at(-1)).toBe("board.changed");
    expect(app.ctx.sqlite.prepare("SELECT count(*) FROM test_kept").pluck().get()).toBe(0);
  }, 60_000);
});

/** The tables whose rows carry a `household_id` and go with their household, as they were listed. */
const ROW_TABLES = ["supply_items", "supply_shopping", "emergency_plans", "event_log", "routine_checks", "garden_sowings", "power_plans"];
/** The one-row tables keyed by the household's id, as they were listed. */
const ONE_ROW_TABLES = ["supply_household", "comms_plans", "household_book", "household_binder", "garden_settings"];

const PLAN =
  '{"pages":1,"attachments":{"count":1,"bytes":1},"places":1,"routes":1,"contacts":1,"conversations":1,"repeaters":1,"repeaterLists":1,"radio":{"plans":1,"observations":1,"equipment":2,"saved":1},"powerPlans":1,"powerDevices":1,"supplies":{"items":1,"members":1,"shopping":1,"barcodes":1},"nuclearScenarios":2,"networkDevices":1,"weather":{"places":1,"readings":1,"copies":1,"copyBytes":31},"emergencyPlans":1,"householdPapers":4,"households":{"households":2,"positions":1},"readiness":3,"morse":{"sessions":1,"progress":1},"games":{"saves":1},"garden":{"sowings":1,"settings":1},"board":{"messages":1,"files":1,"fileBytes":1},"learning":{"learners":1,"pages":1},"heard":1,"pgpKeys":1,"driveMerges":1,"settings":1,"vectors":1,"previous":{"count":0,"bytes":0}}';
const RESULT =
  '{"pages":1,"attachments":1,"places":1,"routes":2,"contacts":1,"conversations":1,"repeaters":1,"repeaterLists":1,"radio":{"plans":1,"observations":1,"equipment":2,"saved":1},"powerPlans":1,"powerDevices":1,"supplies":{"items":1,"members":1,"shopping":1,"barcodes":1},"nuclearScenarios":2,"networkDevices":1,"weather":{"places":1,"readings":1,"copies":1,"copyBytes":31},"emergencyPlans":1,"householdPapers":4,"households":{"households":2,"positions":1},"readiness":3,"morse":{"sessions":1,"progress":1},"games":{"saves":1},"garden":{"sowings":1,"settings":1},"board":{"messages":1,"files":1,"fileBytes":1},"learning":{"learners":1,"pages":1},"heard":1,"pgpKeys":1,"driveMerges":1,"settings":1}';
/**
 * Every live event of the erase but a job's progress, in order. From "notes.changed" (twice: to the trash, then for
 * good) to "highlights.changed" it is the modules being erased one after another; learning progress and what was
 * heard on the radio send none.
 */
const EVENTS = [
  "imports.changed",
  "download.updated",
  "download.removed",
  "propagation.changed",
  "layers.changed",
  "collections.changed",
  "documents.changed",
  "maps.changed",
  "layers.changed",
  "collections.changed",
  "roads.changed",
  "notes.changed",
  "notes.changed",
  "maps.changed",
  "maps.changed",
  "roads.changed",
  "contacts.changed",
  "chat.changed",
  "repeaters.changed",
  "propagation.changed",
  "power.changed",
  "power.changed",
  "supplies.changed",
  "households.changed",
  "nuclear.changed",
  "network.changed",
  "weather.changed",
  "emergency-plans.changed",
  "household-papers.changed",
  "household-papers.changed",
  "household-papers.changed",
  "household-book.changed",
  "readiness.changed",
  "readiness.changed",
  "readiness.changed",
  "morse.changed",
  "games.changed",
  "garden.changed",
  "board.changed",
  "highlights.changed",
  "settings.changed",
  "https.changed",
  "notes.changed",
  "maps.changed",
  "contacts.changed",
  "chat.changed",
  "repeaters.changed",
  "propagation.changed",
  "supplies.changed",
  "network.changed",
  "weather.changed",
  "emergency-plans.changed",
  "documents.changed",
  "collections.changed",
  "semantic.changed",
  "storage.changed",
];
const HOLDS =
  '{"supplies":1,"shoppingLines":2,"emergencyPlans":3,"logEntries":4,"routineChecks":5,"sowings":6,"powerPlans":7,"medicalSheets":0,"papers":5,"positions":0,"people":0,"peopleOnlyHere":0,"theirMedicalSheets":0}';
/** After `households.changed`, one event for each module that kept something for the household. Their order is not held: nothing reads it. */
const REMOVE_EVENTS = [
  "emergency-plans.changed",
  "garden.changed",
  "household-papers.changed",
  "power.changed",
  "readiness.changed",
  "supplies.changed",
];
