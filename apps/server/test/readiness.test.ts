/**
 * Readiness: the roll call (everyone's latest check-in, who has checked in since an ask),
 * check-ins written on a phone and sent later, the log of events with check-ins and
 * ticked steps beside it, routine checks, and the offline drill's lines.
 */
import {
  type BoardMessageResponse,
  type EmergencyPlanResponse,
  type EventLogLine,
  type EventLogResponse,
  emptyPlanBody,
  type OfflineDrillResponse,
  ROUTINE_CHECK_TEMPLATE,
  type RollCallAskResponse,
  type RollCallResponse,
  type RoutineCheck,
  type RoutineChecksResponse,
} from "@outpost/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp({}, undefined, { voacapData: false });
});
afterAll(async () => {
  await app.close();
});

async function ok<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await app.api<T>(method, url, body);
  if (response.status !== 200) throw new Error(`${method} ${url}: ${response.status} ${JSON.stringify(response.body)}`);
  return response.body;
}

const DAY = 24 * 60 * 60 * 1000;

describe("roll call", () => {
  it("counts who has checked in since the latest ask", async () => {
    await ok("POST", "/api/board/check-ins", { author: "Sam", status: "safe" });
    const before = await ok<RollCallResponse>("GET", "/api/board/roll-call");
    expect(before.lines.find((line) => line.name === "Sam")?.answered).toBe(true);

    const asked = await ok<RollCallAskResponse>("POST", "/api/board/roll-calls", { by: "Ana", note: "Power is off." });
    expect(asked.ask.askedBy).toBe("Ana");
    const board = await ok<{ messages: Array<{ body: string }> }>("GET", "/api/board/messages");
    expect(board.messages.at(-1)?.body).toBe("Roll call: please check in. Power is off.");

    const after = await ok<RollCallResponse>("GET", "/api/board/roll-call");
    expect(after.since).toBe(asked.ask.at);
    expect(after.asks[0]?.id).toBe(asked.ask.id);
    // Sam's check-in was before the ask: not answered yet, but still shown with its time.
    const sam = after.lines.find((line) => line.name === "Sam")!;
    expect(sam.answered).toBe(false);
    expect(sam.latest?.status).toBe("safe");

    await new Promise((resolve) => setTimeout(resolve, 5));
    await ok("POST", "/api/board/check-ins", { author: "sam", status: "help", body: "Car stuck" });
    const answered = await ok<RollCallResponse>("GET", "/api/board/roll-call");
    expect(answered.lines.find((line) => line.name.toLowerCase() === "sam")?.answered).toBe(true);
    expect(answered.answered).toBeGreaterThanOrEqual(1);

    // A time chosen by the person instead.
    const lastWeek = await ok<RollCallResponse>("GET", `/api/board/roll-call?since=${Date.now() - 7 * DAY}`);
    expect(lastWeek.lines.every((line) => line.latest === null || line.answered)).toBe(true);
  });

  it("lists every household's people, the current household's first, each once", async () => {
    const person = (name: string, householdIds?: string[]) =>
      ok("POST", "/api/people", { kind: "person", name, band: "19-64", sex: "female", ...(householdIds ? { householdIds } : {}) });
    await person("Ana");
    const { household: cabin } = await ok<{ household: { id: string } }>("POST", "/api/households", { name: "The cabin" });
    // Zed is only in the other household, is in no plan and has not checked in; Ana is in both.
    await person("Zed", [cabin.id]);
    await person("ana", [cabin.id]);
    const names = async () => (await ok<RollCallResponse>("GET", "/api/board/roll-call")).lines.map((line) => line.name);
    const here = await names();
    expect(here).toContain("Zed");
    expect(here.indexOf("Ana")).toBeLessThan(here.indexOf("Zed"));
    expect(here.filter((name) => name.toLowerCase() === "ana")).toEqual(["Ana"]);
    const zed = (await ok<RollCallResponse>("GET", "/api/board/roll-call")).lines.find((line) => line.name === "Zed")!;
    expect(zed).toMatchObject({ latest: null, answered: false });
    // From the other household the same people are listed, its own first.
    await ok("PUT", "/api/households/current", { id: cabin.id });
    const there = (await names()).map((name) => name.toLowerCase());
    expect([...there].sort()).toEqual(here.map((name) => name.toLowerCase()).sort());
    expect(there.indexOf("zed")).toBeLessThan(there.indexOf("ana"));
    await ok("PUT", "/api/households/current", { id: "household" });
  });

  it("names the radio a check-in heard over the mesh came from, so its last position can be shown beside it", async () => {
    app.ctx.services.board.receive({
      channel: "meshtastic:longfast",
      source: "meshtastic",
      externalId: "roll-1",
      kind: "checkin",
      status: "safe",
      author: "Kit",
      body: "",
      meta: { node: { id: "!a1b2c3d4", shortName: "KIT", longName: "Kit's radio" } },
    });
    await ok("POST", "/api/board/check-ins", { author: "Lee", status: "safe" });
    const roll = await ok<RollCallResponse>("GET", "/api/board/roll-call");
    expect(roll.lines.find((line) => line.name === "Kit")?.latest).toMatchObject({ channel: "meshtastic:longfast", radio: "!a1b2c3d4" });
    // One written here came from no radio; the roll call never carries a position itself.
    expect(roll.lines.find((line) => line.name === "Lee")?.latest?.radio).toBeNull();
    expect(JSON.stringify(roll)).not.toMatch(/"(lat|lon|position)":/);
  });

  it("asks on a radio channel named as well as on the board", async () => {
    const asked = await ok<RollCallAskResponse>("POST", "/api/board/roll-calls", { by: "Ana", alsoOn: ["meshtastic:longfast"] });
    expect(asked.refused).toEqual([]);
    const radio = await ok<{ messages: Array<{ body: string }> }>("GET", "/api/board/messages?channel=meshtastic:longfast");
    expect(radio.messages.at(-1)?.body).toBe("Roll call: please check in.");
  });

  it("keeps a check-in written on a phone with the time it was written, once however often it is sent", async () => {
    const writtenAt = Date.now() - 2 * 60 * 60 * 1000;
    const input = { author: "Jo", status: "safe", writtenAt, clientId: "phone-check-in-0001" };
    const first = await ok<BoardMessageResponse>("POST", "/api/board/check-ins", input);
    expect(first.message.createdAt).toBe(writtenAt);
    expect(first.message.sentAt).toBeGreaterThan(writtenAt);
    const again = await ok<BoardMessageResponse>("POST", "/api/board/check-ins", input);
    expect(again.message.id).toBe(first.message.id);
    // Never more than a week back.
    const old = await ok<BoardMessageResponse>("POST", "/api/board/check-ins", {
      author: "Jo",
      status: "safe",
      writtenAt: Date.now() - 30 * DAY,
      clientId: "phone-check-in-0002",
    });
    expect(old.message.createdAt).toBeGreaterThan(Date.now() - 8 * DAY);
  });
});

describe("the log of events", () => {
  let plan: EmergencyPlanResponse;
  let entry: EventLogLine;

  it("writes a line with who and when, linked to the plan in use", async () => {
    plan = await ok("POST", "/api/emergency-plans", {
      name: "Power cut",
      kind: "power-cut",
      kindText: "",
      templateId: null,
      emergencyNumber: "999",
      reviewEveryDays: null,
      body: { ...emptyPlanBody(), steps: [{ id: "s1", phase: "during", text: "Switch off the oven", origin: null }] },
    });
    await ok("POST", `/api/emergency-plans/${plan.plan.id}/ticks`, { stepId: "s1", done: true });
    const empty = await ok<EventLogResponse>("GET", "/api/event-log");
    expect(empty.planInUse?.id).toBe(plan.plan.id);

    const at = Date.now() - 20 * 60_000;
    entry = (
      await ok<{ line: EventLogLine }>("POST", "/api/event-log", { author: "Ana", text: "Power went off", at, planId: plan.plan.id })
    ).line;
    expect(entry).toMatchObject({ kind: "entry", at, author: "Ana", text: "Power went off", planName: "Power cut" });
    await ok("POST", "/api/event-log", { author: "Ana", text: "Called the network operator\nno answer" });

    const log = await ok<EventLogResponse>("GET", "/api/event-log");
    expect(log.lines.map((line) => line.text)).toEqual(["Power went off", "Called the network operator no answer"]);
    const withOthers = await ok<EventLogResponse>("GET", "/api/event-log?others=1");
    expect(withOthers.lines.some((line) => line.kind === "tick" && line.text === "Done: Switch off the oven")).toBe(true);
  });

  it("refuses a time in the future, and an edit made on a copy that is out of date", async () => {
    const future = await app.api("POST", "/api/event-log", { author: "Ana", text: "x", at: Date.now() + DAY });
    expect(future.status).toBe(400);
    const edited = await ok<{ line: EventLogLine }>("PATCH", `/api/event-log/${entry.id}`, {
      by: "Sam",
      text: "Power went off at the fuse box",
      baseUpdatedAt: entry.updatedAt,
    });
    expect(edited.line.edited?.by).toBe("Sam");
    const stale = await app.api("PATCH", `/api/event-log/${entry.id}`, { by: "Jo", text: "y", baseUpdatedAt: entry.updatedAt });
    expect(stale.status).toBe(409);
  });

  it("writes the log to a page of Notes", async () => {
    const made = await ok<{ note: { id: string; title: string }; lines: number }>("POST", "/api/event-log/to-notes", {});
    expect(made.note.title).toMatch(/^Log of events, /);
    expect(made.lines).toBe(2);
    const page = await ok<{ note: { content: unknown } }>("GET", `/api/notes/${made.note.id}`);
    expect(JSON.stringify(page.note.content)).toContain("Power went off at the fuse box");
  });
});

describe("routine checks", () => {
  let check: RoutineCheck;

  it("starts from the suggested list, all of it overdue until done", async () => {
    const added = await ok<{ added: RoutineCheck[] }>("POST", "/api/routine-checks/suggested");
    expect(added.added).toHaveLength(ROUTINE_CHECK_TEMPLATE.length);
    expect((await ok<{ added: RoutineCheck[] }>("POST", "/api/routine-checks/suggested")).added).toHaveLength(0);
    const list = await ok<RoutineChecksResponse>("GET", "/api/routine-checks");
    expect(list.checks.every((each) => each.overdue)).toBe(true);
    check = list.checks[0]!;
  });

  it("is due again its interval after it was done", async () => {
    const done = await ok<{ check: RoutineCheck }>("POST", `/api/routine-checks/${check.id}/done`, { by: "Sam" });
    expect(done.check.overdue).toBe(false);
    expect(done.check.lastDoneBy).toBe("Sam");
    expect(done.check.dueAt).toBe(done.check.lastDoneAt! + check.everyDays * DAY);
    const longAgo = await ok<{ check: RoutineCheck }>("POST", `/api/routine-checks/${check.id}/done`, {
      by: "Sam",
      at: Date.now() - (check.everyDays + 1) * DAY,
    });
    expect(longAgo.check.overdue).toBe(true);
  });

  it("keeps the household's own, and refuses an interval that is not whole days", async () => {
    const own = await ok<{ check: RoutineCheck }>("POST", "/api/routine-checks", { name: "Bleed the radiators", everyDays: 365 });
    expect(own.check.templateId).toBeNull();
    expect((await app.api("POST", "/api/routine-checks", { name: "x", everyDays: 0 })).status).toBe(400);
    await ok("DELETE", `/api/routine-checks/${own.check.id}`);
  });
});

describe("the offline drill", () => {
  it("says what is held and what is missing, from what Outpost holds", async () => {
    const drill = await ok<OfflineDrillResponse>("GET", "/api/offline-drill");
    const state = (id: string) => drill.lines.find((line) => line.id === id)?.state;
    expect(state("home")).toBe("missing");
    expect(state("map")).toBe("missing");
    expect(state("plan")).toBe("held");
    expect(state("backup")).toBe("missing");
    expect(state("radio-mains")).toBe("untried");
    expect(drill.lines.find((line) => line.id === "radio-mains")?.summary).toMatch(/^No receiver is set up/);
    // No radio channel of the household's own is nothing missing: the list comes with Outpost.
    expect(state("frequencies")).toBe("untried");
    expect(drill.lines.find((line) => line.id === "frequencies")?.stateWords).toBe("No channel of your own chosen");
    expect(drill.lastRun).toBeNull();
  });

  it("names the receivers set up and when one last heard anything", async () => {
    const sqlite = app.ctx.sqlite;
    sqlite
      .prepare(
        "INSERT INTO heard_receivers (id, kind, name, host, port, created_at, updated_at) VALUES ('r-drill', 'aprs', 'Shack', '127.0.0.1', 8001, ?, ?)",
      )
      .run(Date.now(), Date.now());
    try {
      let drill = await ok<OfflineDrillResponse>("GET", "/api/offline-drill");
      expect(drill.lines.find((line) => line.id === "radio-mains")?.summary).toMatch(/^1 receiver set up, nothing heard yet\./);
      sqlite
        .prepare(
          "INSERT INTO heard_stations (id, source, key, name, details, first_at, last_at) VALUES ('s-drill', 'aprs', 'M0ABC-9', 'M0ABC-9', '{}', ?, ?)",
        )
        .run(Date.now(), Date.now());
      sqlite
        .prepare("INSERT INTO heard_reports (station_id, receiver_id, at, lat, lon) VALUES ('s-drill', 'r-drill', ?, 56.8, -4.1)")
        .run(Date.now() - 3 * 3600_000);
      drill = await ok<OfflineDrillResponse>("GET", "/api/offline-drill");
      expect(drill.lines.find((line) => line.id === "radio-mains")?.summary).toMatch(/^1 receiver set up, last heard 3 hours ago\./);
    } finally {
      sqlite.prepare("DELETE FROM heard_reports WHERE station_id = 's-drill'").run();
      sqlite.prepare("DELETE FROM heard_stations WHERE id = 's-drill'").run();
      sqlite.prepare("DELETE FROM heard_receivers WHERE id = 'r-drill'").run();
    }
  });

  it("keeps the result of a drill followed on a phone", async () => {
    const run = await ok<{ run: { answers: Record<string, string> } }>("POST", "/api/offline-drill/runs", {
      by: "Sam",
      startedAt: Date.now() - 60_000,
      answers: { map: "worked", radio: "failed", unknown: "worked" },
      notes: "The radio needs batteries.",
    });
    expect(run.run.answers).toEqual({ map: "worked", radio: "failed" });
    expect((await ok<OfflineDrillResponse>("GET", "/api/offline-drill")).lastRun?.notes).toBe("The radio needs batteries.");
  });
});
