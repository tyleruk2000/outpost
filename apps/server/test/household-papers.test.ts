/**
 * The household's papers: medical sheets kept as typed (or only as an encrypted message),
 * out of search and the model's tools until switched on; the communication plan linked
 * to contacts, places and repeaters as they are now; and the binder's record, which says
 * when what is in it has changed since it was made.
 */
import type { BinderStatus, CommsResponse, MedicalSheet, MedicalSheetsResponse, SearchResult } from "@outpost/shared";
import { ANTENNA_PRESETS } from "@outpost/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, storeBinderRecord, type TestApp } from "./helpers.ts";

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

const ARMOR = `-----BEGIN PGP MESSAGE-----

wy4ECQMIYm9ndXMgYnV0IHdlbGwtZm9ybWVkIGFybW91cg==
=abcd
-----END PGP MESSAGE-----`;

const found = async (q: string) =>
  (await ok<{ results: SearchResult[] }>("GET", `/api/search?q=${encodeURIComponent(q)}`)).results.filter(
    (result) => result.kind === "medical",
  );

describe("medical sheets", () => {
  let sheet: MedicalSheet;

  it("keeps a sheet as typed, with defaults for what was not given", async () => {
    sheet = (
      await ok<{ sheet: MedicalSheet }>("POST", "/api/medical-sheets", {
        memberId: "member-1",
        name: "Sam",
        record: {
          bloodGroup: "A+",
          allergies: [{ id: "a1", what: "Penicillin", reaction: "Hives" }],
          medicines: [
            {
              id: "m1",
              name: "Levothyroxine",
              dose: "50 micrograms",
              when: "Morning",
              held: 28,
              unit: "tablets",
              perDay: 1,
              countedOn: "2026-11-01",
            },
          ],
        },
      })
    ).sheet;
    expect(sheet.encrypted).toBe(false);
    expect(sheet.record?.gp).toEqual({ contactId: null, name: "", phone: "" });
    expect(sheet.record?.medicines[0]?.keptWhere).toBe("");
    const list = await ok<MedicalSheetsResponse>("GET", "/api/medical-sheets");
    expect(list.sheets).toHaveLength(1);
    expect(list.inSearch).toBe(false);
    expect(list.inTools).toBe(false);
  });

  it("is left out of search until switched on, and taken out again when switched off", async () => {
    expect(await found("Levothyroxine")).toHaveLength(0);
    await ok("PATCH", "/api/settings", { "medical.inSearch": true });
    expect((await found("Levothyroxine"))[0]?.url).toBe(`/prepare/medical/${sheet.id}`);
    await ok("PATCH", "/api/settings", { "medical.inSearch": false });
    expect(await found("Levothyroxine")).toHaveLength(0);
  });

  it("is not offered to a model until its area is switched on", async () => {
    expect(app.ctx.services.tools.offered().map((tool) => tool.name)).not.toContain("medical_sheets");
    await ok("PATCH", "/api/settings", { "tools.medical": true });
    expect(app.ctx.services.tools.offered().map((tool) => tool.name)).toContain("medical_sheets");
    const answer = await app.ctx.services.tools.call("medical_sheets", { person: "sam" }, { signal: new AbortController().signal });
    expect(answer.ok).toBe(true);
    expect(answer.text).toContain("Penicillin (Hives)");
    expect(answer.text).toContain("gives no medical advice");
  });

  it("refuses a sheet with both a record and a message, and a message that is not armour", async () => {
    expect((await app.api("POST", "/api/medical-sheets", { name: "X", record: {}, armor: ARMOR })).status).toBe(400);
    expect((await app.api("POST", "/api/medical-sheets", { name: "X", armor: "not a message" })).status).toBe(400);
    expect((await app.api("POST", "/api/medical-sheets", { name: "X" })).status).toBe(400);
  });

  it("keeps an encrypted sheet as its message only, never in search or a tool, and will not quietly decrypt it", async () => {
    await ok("PATCH", "/api/settings", { "medical.inSearch": true });
    const locked = (
      await ok<{ sheet: MedicalSheet }>("PUT", `/api/medical-sheets/${sheet.id}`, { memberId: "member-1", name: "Sam", armor: ARMOR })
    ).sheet;
    expect(locked.encrypted).toBe(true);
    expect(locked.record).toBeNull();
    expect(await found("Levothyroxine")).toHaveLength(0);
    // Nothing of what it said is left to leak: no result, title or snippet, no passage for a model, no word in the
    // index's word list for "Did you mean" to offer.
    for (const q of ["Levothyroxine", "Sam", "medical sheet", "penicillin hives"]) {
      const body = (await app.api("GET", `/api/search?q=${encodeURIComponent(q)}&reference=later`)).body;
      expect(JSON.stringify(body.results), q).not.toMatch(/Levothyroxine|Penicillin|Medical sheet/i);
      const passages = await app.ctx.services.search.searchPassages({ q, mode: "keyword" });
      const texts = app.ctx.services.search
        .getChunks(passages.hits.map((hit) => hit.chunkId))
        .map((chunk) => `${chunk.title} ${chunk.text}`);
      expect(texts.join(" "), q).not.toMatch(/Levothyroxine|Penicillin/i);
    }
    expect((await app.api("GET", "/api/search?q=levothyroxin&reference=later")).body.didYouMean).toBeNull();
    expect(app.ctx.sqlite.prepare("SELECT count(*) FROM chunks WHERE text LIKE '%levothyroxine%'").pluck().get()).toBe(0);
    const row = app.ctx.sqlite.prepare("SELECT record FROM medical_sheets WHERE id = ?").get(sheet.id) as { record: string | null };
    expect(row.record).toBeNull();
    const answer = await app.ctx.services.tools.call("medical_sheets", { person: "Sam" }, { signal: new AbortController().signal });
    expect(answer.text).toContain("encrypted and cannot be read");

    const plain = { memberId: "member-1", name: "Sam", record: { bloodGroup: "B+" } };
    expect((await app.api("PUT", `/api/medical-sheets/${sheet.id}`, plain)).status).toBe(400);
    const back = (await ok<{ sheet: MedicalSheet }>("PUT", `/api/medical-sheets/${sheet.id}`, { ...plain, removeEncryption: true })).sheet;
    expect(back.encrypted).toBe(false);
    expect(back.record?.bloodGroup).toBe("B+");
  });

  it("refuses a change made from an older version", async () => {
    const current = (await ok<MedicalSheetsResponse>("GET", "/api/medical-sheets")).sheets[0]!;
    const response = await app.api("PUT", `/api/medical-sheets/${current.id}`, {
      memberId: null,
      name: "Sam",
      record: {},
      baseUpdatedAt: current.updatedAt - 1,
    });
    expect(response.status).toBe(409);
  });
});

describe("keeping in touch", () => {
  it("starts empty, and answers each link as it is now", async () => {
    const empty = await ok<CommsResponse>("GET", "/api/keeping-in-touch");
    expect(empty.plan.situations).toEqual([]);
    expect(empty.plan.updatedAt).toBeNull();

    const contactId = (
      await ok<{ contact: { id: string } }>("POST", "/api/contacts", {
        kind: "person",
        name: { prefix: "", given: "Ana", additional: "", family: "Silva", suffix: "" },
        phones: [{ value: "+44 7700 900123", label: "mobile" }],
      })
    ).contact.id;
    const markerId = (await ok<{ marker: { id: string } }>("POST", "/api/maps/markers", { name: "Church", lat: 54.3, lon: -2.2 })).marker
      .id;
    const saved = await ok<CommsResponse>("PUT", "/api/keeping-in-touch", {
      baseUpdatedAt: null,
      situations: [
        {
          id: "s1",
          name: "Phones down",
          checkIn: "12:00",
          contactIds: [contactId, "gone"],
          steps: [
            { id: "p", level: "primary", means: "phone", contactId },
            { id: "a", level: "alternate", means: "mesh", meshChannel: "meshtastic:longfast" },
            { id: "c", level: "contingency", means: "radio", frequency: { entryId: "pmr446-analogue", channel: "3" }, when: "On the hour" },
            { id: "e", level: "emergency", means: "meet", markerId, when: "Noon" },
          ],
        },
      ],
      checkIns: "Every day at 12:00",
      people: [{ id: "x", memberId: null, name: "Sam", note: "Wait at the school office" }],
    });
    expect(saved.plan.updatedAt).not.toBeNull();
    expect(saved.resolved.contacts[contactId]?.displayName).toBe("Ana Silva");
    expect(saved.resolved.contacts.gone).toBeNull();
    expect(saved.resolved.places[markerId]?.name).toBe("Church");
    expect(saved.resolved.mesh["meshtastic:longfast"]).toBeNull();
    // No step links a radio plan: nothing is asked of Radio, and every step says so.
    expect(saved.resolved.radioPlans).toEqual({});
    expect(saved.plan.situations[0]!.steps.map((step) => step.radioPlanId)).toEqual([null, null, null, null]);

    const stale = await app.api("PUT", "/api/keeping-in-touch", { baseUpdatedAt: saved.plan.updatedAt! - 1, situations: [] });
    expect(stale.status).toBe(409);
  });

  it("links a radio step to a plan under Radio by its id: a rename follows, and one deleted is said to be gone with the step kept", async () => {
    const station = (id: string, name: string, lat: number) => ({
      id,
      name,
      lat,
      lon: -1,
      powerWatts: 10,
      antenna: ANTENNA_PRESETS[0]!.spec,
      antennaName: "",
      noise: "residential",
    });
    const radioPlan = {
      name: "Family net",
      notes: "",
      stations: [station("home", "Home", 51.5), station("gran", "Gran's", 54.4)],
      date: "2026-11-16",
      fromUtc: 8,
      toUtc: 17,
      bands: ["80m", "40m"],
      mode: "ssb",
      requiredSnrDb: null,
      referenceBandwidthHz: null,
      solar: { source: "table" },
      links: [],
    };
    const added = (await ok<{ plan: { id: string; updatedAt: number } }>("POST", "/api/radio/communication-plans", radioPlan)).plan;
    const before = await ok<CommsResponse>("GET", "/api/keeping-in-touch");
    const step = {
      id: "c",
      level: "contingency",
      means: "radio",
      radioPlanId: added.id,
      when: "On the hour, for five minutes",
      text: "Call on 40 m, say who you are",
    };
    const saved = await ok<CommsResponse>("PUT", "/api/keeping-in-touch", {
      baseUpdatedAt: before.plan.updatedAt,
      situations: [{ id: "s1", name: "Phones down", steps: [step] }],
    });
    expect(saved.plan.situations[0]!.steps[0]).toMatchObject(step);
    // What the plan is now, by its id: its name, who it is between and its bands, for the printed page.
    expect(saved.resolved.radioPlans).toEqual({ [added.id]: { name: "Family net", stations: ["Home", "Gran's"], bands: ["80m", "40m"] } });

    await ok("PATCH", `/api/radio/communication-plans/${added.id}`, {
      ...radioPlan,
      name: "Family HF net",
      baseUpdatedAt: added.updatedAt,
    });
    const renamed = await ok<CommsResponse>("GET", "/api/keeping-in-touch");
    expect(renamed.resolved.radioPlans[added.id]?.name).toBe("Family HF net");
    // Following a rename is not a change to the household's plan.
    expect(renamed.plan.updatedAt).toBe(saved.plan.updatedAt);

    await ok("DELETE", `/api/radio/communication-plans/${added.id}`);
    const after = await ok<CommsResponse>("GET", "/api/keeping-in-touch");
    expect(after.resolved.radioPlans).toEqual({ [added.id]: null });
    // The step is as the household wrote it, link and all: nothing is dropped for them.
    expect(after.plan.situations[0]!.steps[0]).toMatchObject(step);
    expect(after.plan.updatedAt).toBe(saved.plan.updatedAt);

    // The link is cleared by a save that says so, and by nothing else.
    const cleared = await ok<CommsResponse>("PUT", "/api/keeping-in-touch", {
      baseUpdatedAt: after.plan.updatedAt,
      situations: [{ id: "s1", name: "Phones down", steps: [{ ...step, radioPlanId: null }] }],
    });
    expect(cleared.resolved.radioPlans).toEqual({});
    expect(cleared.plan.situations[0]!.steps[0]).toMatchObject({ radioPlanId: null, text: step.text, when: step.when });
  });

  it("reads a plan saved before a step could link a radio plan as linking none", async () => {
    const stored = { situations: [{ id: "s", name: "Phones down", checkIn: "", contactIds: [], steps: [] as unknown[] }] };
    stored.situations[0]!.steps.push({
      id: "1",
      level: "primary",
      means: "radio",
      contactId: null,
      frequency: null,
      repeaterId: null,
      meshChannel: null,
      markerId: null,
      when: "Noon",
      text: "Channel 3",
    });
    app.ctx.sqlite
      .prepare("UPDATE comms_plans SET body = ? WHERE id = 'household'")
      .run(JSON.stringify({ ...stored, checkIns: "", people: [], notes: "" }));
    const read = await ok<CommsResponse>("GET", "/api/keeping-in-touch");
    expect(read.plan.situations[0]!.steps[0]).toMatchObject({ radioPlanId: null, text: "Channel 3", when: "Noon" });
    expect(read.resolved.radioPlans).toEqual({});
  });

  it("refuses a step of a kind it does not know", async () => {
    const response = await app.api("PUT", "/api/keeping-in-touch", {
      situations: [{ id: "s", name: "x", steps: [{ id: "1", level: "primary", means: "pigeon" }] }],
    });
    expect(response.status).toBe(400);
  });
});

describe("the household binder, as an Outpost that still made binders left its record", () => {
  it("records no new binder: the route that did is gone, and the record is only read", async () => {
    const refused = await app.api("POST", "/api/household-binder/made", { parts: ["plans"], contentAt: 1, pages: 2 });
    expect(refused.status).toBe(404);
    expect(app.ctx.sqlite.prepare("SELECT count(*) AS n FROM household_binder").get()).toEqual({ n: 0 });
    expect((await ok<BinderStatus>("GET", "/api/household-binder")).made).toBeNull();
  });

  it("says nothing is stale where there is none, and which parts changed since the one there is", async () => {
    const before = await ok<BinderStatus>("GET", "/api/household-binder");
    expect(before.made).toBeNull();
    expect(before.stale).toEqual([]);
    expect(before.changedAt.comms).not.toBeNull();

    const contentAt = Math.max(...Object.values(before.changedAt).filter((at): at is number => at !== null));
    storeBinderRecord(app, { parts: ["comms", "medical", "supplies"], contentAt, pages: 6 });
    const made = await ok<BinderStatus>("GET", "/api/household-binder");
    expect(made.made).toMatchObject({ parts: ["comms", "medical", "supplies"], contentAt, pages: 6 });
    expect(made.stale).toEqual([]);

    await new Promise((resolve) => setTimeout(resolve, 5));
    const current = await ok<CommsResponse>("GET", "/api/keeping-in-touch");
    await ok("PUT", "/api/keeping-in-touch", { ...current.plan, baseUpdatedAt: current.plan.updatedAt, updatedAt: undefined });
    const after = await ok<BinderStatus>("GET", "/api/household-binder");
    expect(after.stale).toEqual(["comms"]);
  });

  it("is out of date when something in it is deleted", async () => {
    const sheet = await ok<{ sheet: MedicalSheet }>("POST", "/api/medical-sheets", { name: "Kit", record: {} });
    const status = await ok<BinderStatus>("GET", "/api/household-binder");
    storeBinderRecord(app, { parts: ["medical", "supplies"], contentAt: Date.now(), pages: 3, fingerprints: status.fingerprints });
    expect((await ok<BinderStatus>("GET", "/api/household-binder")).stale).toEqual([]);
    await ok("DELETE", `/api/medical-sheets/${sheet.sheet.id}`);
    expect((await ok<BinderStatus>("GET", "/api/household-binder")).stale).toEqual(["medical"]);
  });

  it("is counted and erased with everything else", async () => {
    expect(app.ctx.services.householdPapers.kept.count()).toBe(3);
    expect(app.ctx.services.householdPapers.kept.eraseAll()).toBe(3);
    expect((await ok<MedicalSheetsResponse>("GET", "/api/medical-sheets")).sheets).toEqual([]);
    expect((await ok<BinderStatus>("GET", "/api/household-binder")).made).toBeNull();
  });
});
