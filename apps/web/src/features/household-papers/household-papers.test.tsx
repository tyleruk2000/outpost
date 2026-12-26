/**
 * The household's papers: what a medical sheet says and counts down, a grab card's
 * lines, a communication plan's steps, the binder's contents page, and the medical
 * screen's honesty about who can read the sheets.
 */
import {
  type CommsPlan,
  type CommsResolved,
  emptyMedicalRecord,
  type MedicalRecord,
  type MedicalSheet,
  medicineLeft,
  staleParts,
} from "@outpost/shared";
import { RADIO_FREQUENCIES } from "@outpost/shared/radio-frequencies-data";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Sheet } from "@/lib/pdf/sheet";
import { commsBlocks, frequencyText, stepText } from "./comms-words";
import { GrabCardView } from "./grab-card-view";
import { type GrabHousehold, grabCard, grabSheets, gridLines } from "./grab-cards";
import { grabHousehold, grabPerson } from "./household-data";
import MedicalPage from "./medical-page";
import MedicalSheetPage from "./medical-sheet-page";
import { medicalBlocks, medicineLeftWords, recordOf } from "./medical-words";
import { ageWords, kitWords, whereWasWords } from "./paper-household";

afterEach(() => {
  vi.unstubAllGlobals();
});

const record = (over: Partial<MedicalRecord> = {}): MedicalRecord => ({
  ...emptyMedicalRecord(),
  bloodGroup: "O+",
  allergies: [{ id: "a", what: "Penicillin", reaction: "Hives" }],
  conditions: [{ id: "c", what: "Asthma", note: "" }],
  medicines: [
    {
      id: "m",
      name: "Salbutamol",
      dose: "Two puffs",
      when: "When needed",
      keptWhere: "Coat pocket",
      held: null,
      unit: "",
      perDay: null,
      countedOn: null,
    },
    {
      id: "n",
      name: "Levothyroxine",
      dose: "50 mcg",
      when: "Morning",
      keptWhere: "",
      held: 28,
      unit: "tablets",
      perDay: 1,
      countedOn: "2026-11-01",
    },
  ],
  nextOfKin: [{ id: "k", contactId: null, name: "Ana Silva", phone: "+44 7700 900123", relation: "Mother" }],
  ...over,
});

const sheet = (over: Partial<MedicalSheet> = {}): MedicalSheet => ({
  id: "s1",
  memberId: "m1",
  name: "Sam",
  encrypted: false,
  record: record(),
  armor: null,
  createdAt: 1,
  updatedAt: Date.UTC(2026, 10, 20),
  ...over,
});

const texts = (pages: Sheet[]) =>
  pages.flatMap((page) => page.items.flatMap((item) => (item.kind === "text" && !item.hidden ? [item.text] : [])));

describe("medicines counted down", () => {
  it("takes a day's use off for each day since the count, and says when it runs out", () => {
    const line = record().medicines[1]!;
    expect(medicineLeft(line, "2026-11-21")).toEqual({ left: 8, days: 8, runsOut: "2026-11-29" });
    expect(medicineLeftWords(line, "2026-11-21")).toBe("about 8 days left, runs out about 29 Nov 2026");
    expect(medicineLeftWords(line, "2026-12-30")).toBe("none left by the count");
  });

  it("does not count down a medicine taken only when needed, or not counted", () => {
    expect(medicineLeft(record().medicines[0]!, "2026-11-21")).toBeNull();
  });
});

describe("a medical sheet on paper", () => {
  it("gives the blood group, allergies, medicines, who to tell, and the caveat", () => {
    const blocks = medicalBlocks("Sam", record(), {}, "2026-11-21");
    const words = JSON.stringify(blocks);
    expect(words).toContain("Blood group: O+");
    expect(words).toContain("Penicillin: Hives");
    expect(words).toContain("about 8 days left");
    expect(words).toContain("Next of kin: Ana Silva (Mother), +44 7700 900123");
    expect(words).toContain("gives no medical advice");
  });

  it("names a linked contact as it is now, and one deleted as missing", () => {
    const linked = record({
      gp: { contactId: "gp", name: "Old surgery", phone: "" },
      nextOfKin: [{ id: "k", contactId: "gone", name: "Ana", phone: "", relation: "" }],
    });
    const words = JSON.stringify(
      medicalBlocks(
        "Sam",
        linked,
        { gp: { displayName: "Fell Surgery", phones: [{ value: "01632 960 000", label: "" }], callsign: "" }, gone: null },
        "2026-11-21",
      ),
    );
    expect(words).toContain("Doctor: Fell Surgery, 01632 960 000");
    expect(words).toContain("Ana, no longer in Contacts");
  });

  it("reads an encrypted sheet only when it was opened here from the very message stored", () => {
    const locked = sheet({ encrypted: true, record: null, armor: "A" });
    const lock = { kind: "passphrase" as const, passphrase: "x" };
    expect(recordOf(locked, new Map())).toBeNull();
    expect(recordOf(locked, new Map([["s1", { armor: "B", record: record(), lock }]]))).toBeNull();
    expect(recordOf(locked, new Map([["s1", { armor: "A", record: record(), lock }]]))?.bloodGroup).toBe("O+");
  });
});

const household: GrabHousehold = {
  emergencyNumber: "999",
  contacts: [{ label: "Grandma (out of area)", phone: "+44 1632 960 111" }],
  places: ["If the home cannot be used: Number 12's porch"],
  comms: ["Phones down: Phone call, then Mesh radio message"],
  home: { name: "Home", lat: 54.3, lon: -2.2 },
};

describe("grab cards", () => {
  it("writes home in each grid format asked for, leaving out a grid that does not reach it", () => {
    // 54.3 N, 2.2 W: field IO, square 84, subsquare VH (2.2 W is 21 five-minute steps into the square, 54.3 N is 7 steps up).
    expect(gridLines(54.3, -2.2, ["decimal", "osgb", "maidenhead"])).toEqual([
      "54.30000, -2.20000",
      "OS grid SD 87081 89394",
      "Locator IO84VH52",
    ]);
    const paris = gridLines(48.85, 2.35, ["osgb", "maidenhead"]);
    expect(paris).toHaveLength(1);
    expect(paris[0]).toMatch(/^Locator JN18/);
  });

  it("names the card shown on screen for the device it is on: “On this computer” on a computer, not “On this phone”", () => {
    const person = grabPerson({ memberId: "m1", name: "Sam", sheet: sheet() }, new Map(), {});
    render(
      <MemoryRouter>
        <GrabCardView people={[person]} household={household} householdTo="/prepare/households/household" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "On this computer" })).toBeInTheDocument();
  });

  it("puts the person's medical lines, who to call, where to meet and home on the card, and it fits", () => {
    const person = grabPerson({ memberId: "m1", name: "Sam", sheet: sheet() }, new Map(), {});
    const card = grabCard(person, household, { size: "wallet", formats: ["decimal"], made: new Date(2026, 10, 20) });
    expect(card.overflow).toBe(false);
    const words = card.items.flatMap((item) => (item.kind === "text" ? [item.text] : [])).join(" ");
    for (const expected of [
      "Sam",
      "Blood group: O+",
      "Penicillin (Hives)",
      "Asthma",
      "Salbutamol",
      "Ana Silva (Mother)",
      "Number 12",
      "54.30000, -2.20000",
    ])
      expect(words).toContain(expected);
  });

  it("says a locked sheet is not on the card instead of leaving the card silently empty", () => {
    const person = grabPerson({ memberId: "m1", name: "Sam", sheet: sheet({ encrypted: true, record: null, armor: "A" }) }, new Map(), {});
    expect(person.sheetLocked).toBe(true);
    const { pages } = grabSheets([person], household, { size: "a6", formats: ["decimal"], made: new Date(2026, 10, 20), paper: "a4" });
    expect(texts(pages).join(" ")).toContain("Medical sheet kept encrypted: not on this card.");
  });

  it("lays A6 cards two to a sheet turned sideways, and wallet cards four to a sheet", () => {
    const people = Array.from({ length: 4 }, (_, index) => grabPerson({ memberId: null, name: `P${index}`, sheet: null }, new Map(), {}));
    for (const paper of ["a4", "letter"] as const) {
      const a6 = grabSheets(people, household, { size: "a6", formats: [], made: new Date(), paper }).pages;
      expect(a6).toHaveLength(2);
      expect(a6[0]!.width).toBeGreaterThan(a6[0]!.height);
      expect(grabSheets(people, household, { size: "wallet", formats: [], made: new Date(), paper }).pages).toHaveLength(1);
    }
  });
});

const comms: CommsPlan = {
  checkIns: "Every day at 12:00",
  people: [{ id: "p", memberId: "m1", name: "Sam", note: "Wait at the school office" }],
  notes: "",
  updatedAt: 1,
  situations: [
    {
      id: "s",
      name: "Phones down",
      checkIn: "On the hour",
      contactIds: ["k1", "gone"],
      steps: [
        {
          id: "3",
          level: "contingency",
          means: "radio",
          contactId: null,
          frequency: { entryId: "lf-pmr446-analogue", channel: "3" },
          repeaterId: null,
          meshChannel: null,
          markerId: null,
          radioPlanId: null,
          when: "on the hour",
          text: "",
        },
        {
          id: "1",
          level: "primary",
          means: "phone",
          contactId: "k1",
          frequency: null,
          repeaterId: null,
          meshChannel: null,
          markerId: null,
          radioPlanId: null,
          when: "",
          text: "",
        },
        {
          id: "4",
          level: "emergency",
          means: "meet",
          contactId: null,
          frequency: null,
          repeaterId: null,
          meshChannel: null,
          markerId: "gone-place",
          radioPlanId: null,
          when: "noon",
          text: "",
        },
      ],
    },
  ],
};
const resolvedComms: CommsResolved = {
  contacts: { k1: { displayName: "Ana Silva", phones: [{ value: "+44 7700 900123", label: "" }], callsign: "" }, gone: null },
  places: { "gone-place": null },
  repeaters: {},
  mesh: {},
  radioPlans: {},
};

describe("keeping in touch", () => {
  it("names a channel from the list of frequencies, with its number and frequency", () => {
    expect(frequencyText({ entryId: "lf-pmr446-analogue", channel: "3" }, RADIO_FREQUENCIES)).toMatch(
      /^PMR446.*channel 3, 446\.03125 MHz$/,
    );
    expect(frequencyText({ entryId: "not-in-the-list", channel: "1" }, RADIO_FREQUENCIES)).toBeNull();
  });

  it("puts each person's page in PACE order, with their own note first, and says what has gone", () => {
    const blocks = commsBlocks(comms, resolvedComms, comms.people[0]!, RADIO_FREQUENCIES, { checkIn: false });
    expect(blocks[0]).toEqual({ kind: "title", text: "Keeping in touch: Sam" });
    expect(blocks[1]).toEqual({ kind: "para", text: "Wait at the school office" });
    const table = blocks.find((block) => block.kind === "table");
    expect(table && table.kind === "table" ? table.rows.map((row) => row[0]) : []).toEqual(["Primary", "Contingency", "Emergency"]);
    expect(JSON.stringify(blocks)).toContain("Phone call: Ana Silva, +44 7700 900123");
    expect(JSON.stringify(blocks)).toContain("the saved place is no longer on the map");
    expect(JSON.stringify(blocks)).toContain("A contact no longer in Contacts");
  });

  it("says a step's missing link rather than dropping it", () => {
    const step = { ...comms.situations[0]!.steps[1]!, contactId: "gone" };
    expect(stepText(step, resolvedComms, RADIO_FREQUENCIES).missing).toBe("the contact is no longer in Contacts");
  });

  describe("a radio plan linked from a radio step", () => {
    const radio = { ...comms.situations[0]!.steps[0]!, radioPlanId: "rp", text: "Say who you are" };
    const linked: CommsPlan = {
      ...comms,
      situations: [{ ...comms.situations[0]!, steps: [radio, ...comms.situations[0]!.steps.slice(1)] }],
    };
    const withPlan: CommsResolved = {
      ...resolvedComms,
      radioPlans: { rp: { name: "Family HF net", stations: ["Home", "Gran's", "The caravan"], bands: ["80m", "40m"] } },
    };

    it("names the plan as it is called now, says what it is a plan of and where it is, in words paper can carry", () => {
      const said = stepText(radio, withPlan, RADIO_FREQUENCIES);
      expect(said.missing).toBeNull();
      // The step's own words are as they were: the plan adds to them.
      expect(said.text).toMatch(/^Radio channel: PMR446.*channel 3, 446\.03125 MHz, Say who you are, on the hour$/);
      expect(said.radioPlan).toBe(
        "Radio plan “Family HF net”, between Home, Gran's and The caravan, on 80 m and 40 m: which band to try at which hour is in the plan, in Outpost under Radio › Communication plans.",
      );
      const page = JSON.stringify(commsBlocks(linked, withPlan, null, RADIO_FREQUENCIES, { checkIn: false }));
      expect(page).toContain("Say who you are, on the hour. Radio plan “Family HF net”");
      // No address: a page cannot follow one, and the plan's hours are not when the household checks in.
      expect(page).not.toMatch(/\/radio\/plans|https?:/);
      // Renamed, the page made next says the new name: nothing of the plan is kept in the step but its id.
      const renamed = { ...withPlan, radioPlans: { rp: { ...withPlan.radioPlans.rp!, name: "Winter net" } } };
      expect(stepText(radio, renamed, RADIO_FREQUENCIES).radioPlan).toContain("Radio plan “Winter net”");
    });

    it("says where the plan is in the book when the book says so", () => {
      const page = JSON.stringify(
        commsBlocks(linked, withPlan, null, RADIO_FREQUENCIES, { checkIn: false, radioPlanWhere: () => "under Radio plans in this book" }),
      );
      expect(page).toContain("which band to try at which hour is in the plan, under Radio plans in this book.");
      expect(page).not.toContain("in Outpost under Radio");
    });

    it("says a plan deleted since is gone, and keeps every word of the step", () => {
      const gone = { ...resolvedComms, radioPlans: { rp: null } };
      const said = stepText(radio, gone, RADIO_FREQUENCIES);
      expect(said.missing).toBe("the linked radio plan is no longer in Outpost");
      expect(said.radioPlan).toBeNull();
      expect(said.text).toMatch(/Say who you are, on the hour$/);
      const page = JSON.stringify(commsBlocks(linked, gone, null, RADIO_FREQUENCIES, { checkIn: false }));
      expect(page).toContain("Say who you are, on the hour (the linked radio plan is no longer in Outpost)");
    });

    it("says both when the channel and the plan have gone", () => {
      const step = { ...radio, frequency: { entryId: "not-in-the-list", channel: "1" } };
      expect(stepText(step, { ...resolvedComms, radioPlans: { rp: null } }, RADIO_FREQUENCIES).missing).toBe(
        "the channel is not in this version's list of frequencies; the linked radio plan is no longer in Outpost",
      );
    });

    it("adds nothing to a step with no plan, or to one that is not a radio channel", () => {
      expect(stepText(comms.situations[0]!.steps[0]!, withPlan, RADIO_FREQUENCIES).radioPlan).toBeNull();
      const phone = { ...comms.situations[0]!.steps[1]!, radioPlanId: "rp" };
      expect(stepText(phone, withPlan, RADIO_FREQUENCIES)).toMatchObject({ radioPlan: null, missing: null });
      expect(JSON.stringify(commsBlocks(comms, resolvedComms, null, RADIO_FREQUENCIES, { checkIn: false }))).not.toMatch(/radio plan/i);
    });
  });
});

describe("the record of the household binder last made", () => {
  it("is older than its contents when a part in it changed after it was made", () => {
    const changed = { plans: 5, contacts: null, comms: 20, "grab-cards": 5, medical: 5, frequencies: 20, places: null, supplies: 50 };
    expect(staleParts({ parts: ["plans", "comms"], contentAt: 10, madeAt: 11, pages: 4 }, changed)).toEqual(["comms"]);
    expect(staleParts(null, changed)).toEqual([]);
  });
});

describe("the medical sheets screen", () => {
  it("says who can read the sheets, lists the household, and says the switches are off", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL(String(input), "http://outpost.test");
        const json = (body: unknown) =>
          new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
        if (pathname === "/api/medical-sheets") return json({ sheets: [sheet()], inSearch: false, inTools: false });
        if (pathname === "/api/supplies")
          return json({
            items: [],
            locations: [],
            household: {
              daysWanted: 3,
              drinkingLitres: 2,
              allUsesLitres: 15,
              waterBasis: "drinking",
              updatedAt: 1,
              members: [
                {
                  id: "m1",
                  kind: "person",
                  name: "Sam",
                  band: null,
                  sex: null,
                  kcalPerDay: null,
                  drinkingLitres: null,
                  allUsesLitres: null,
                  note: "",
                },
                {
                  id: "m2",
                  kind: "person",
                  name: "Alex",
                  band: null,
                  sex: null,
                  kcalPerDay: null,
                  drinkingLitres: null,
                  allUsesLitres: null,
                  note: "",
                },
              ],
            },
          });
        return json({});
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <MedicalPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/Anyone who can reach it on your network can open a sheet that is not encrypted/)).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Sam" })).toBeTruthy();
    expect(screen.getByText("Alex")).toBeTruthy();
    // The switch is named by its title alone, with the long explanation as its description.
    const inSearch = screen.getByRole("switch", { name: "Find them in search" });
    expect(inSearch.getAttribute("aria-checked")).toBe("false");
    expect(inSearch).toHaveAccessibleDescription(/Medicines, allergies and conditions of sheets/);
    // Each row's button says whose it is.
    expect(screen.getByRole("link", { name: "Open Sam’s sheet" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Make a sheet for Alex" })).toBeTruthy();
    expect(screen.getByText(/Off: neither Chat nor other programs over MCP can read them/)).toBeTruthy();
  });
});

describe("a medical sheet being changed", () => {
  function openSheet() {
    const sent: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const { pathname } = new URL(String(input), "http://outpost.test");
        const json = (body: unknown) =>
          new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
        if (init?.method === "PUT") {
          sent.push(JSON.parse(String(init.body)));
          return json({ sheet: sheet() });
        }
        if (pathname === "/api/medical-sheets")
          return json({ sheets: [sheet({ record: emptyMedicalRecord() })], inSearch: false, inTools: false });
        return json({});
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/prepare/medical/s1"]}>
          <Routes>
            <Route path="/prepare/medical/:id" element={<MedicalSheetPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return sent;
  }

  it("puts the focus in the line just added, so that what is typed goes into it", async () => {
    openSheet();
    await userEvent.click(await screen.findByRole("button", { name: "Add an allergy" }));
    expect(screen.getByLabelText("Allergy to")).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Add a medicine" }));
    expect(screen.getByLabelText("Medicine")).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Add a condition" }));
    expect(screen.getByLabelText("Condition")).toHaveFocus();
  });

  it("says in plain words which line is empty, and sends nothing", async () => {
    const sent = openSheet();
    await userEvent.click(await screen.findByRole("button", { name: "Add an allergy" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Allergy 1: say what the allergy is to, or remove the line. Nothing was saved.")).toBeTruthy();
    expect(screen.queryByText(/record\./)).toBeNull();
    expect(screen.getByLabelText("Allergy to")).toHaveFocus();
    expect(sent).toEqual([]);
  });
});

describe("papers for a household that moves", () => {
  const which = { name: "The van", kind: "portable" as const, home: null };

  it("prints the people and kit on a portable household's card, and no address", () => {
    const portable = grabHousehold(
      [],
      [],
      {
        ...which,
        home: { kind: "here", id: null, name: "Where The van is now", lat: 56.8, lon: -5.1, country: "GB", at: 1, source: "map" },
      },
      null,
      {
        people: ["Sam", "Alex"],
        kit: kitWords({ items: [{ location: "Boot" }, { location: "Roof box" }, { location: "Boot" }] as never }),
      },
    );
    expect(portable.home).toBeNull();
    const person = grabPerson({ memberId: "m1", name: "Sam", sheet: sheet() }, new Map(), {});
    const card = grabCard(person, portable, { size: "a6", formats: ["decimal"], made: new Date(2026, 10, 20) });
    const words = card.items.flatMap((item) => (item.kind === "text" ? [item.text] : [])).join(" ");
    expect(words).toContain("Travelling with The van");
    expect(words).toContain("Sam, Alex");
    expect(words).toContain("Kit: 3 things in Supplies, in Boot and Roof box");
    expect(words).not.toContain("56.80000");
  });

  it("prints a fixed household's home as before", () => {
    const fixed = grabHousehold(
      [],
      [],
      {
        name: "Home",
        kind: "fixed",
        home: { kind: "place", id: "h", name: "Cottage", lat: 54.3, lon: -2.2, country: "GB", at: null, source: null },
      },
      null,
    );
    expect(fixed.home).toEqual({ name: "Cottage", lat: 54.3, lon: -2.2, address: "" });
    expect(fixed.travelling).toBeNull();
    // With an address, it is printed first under Home, in bold, before the position.
    const addressed = grabHousehold(
      [],
      [],
      {
        name: "Home",
        kind: "fixed",
        address: "3 Mill Lane\nKirkby Stephen",
        home: { kind: "place", id: "h", name: "Cottage", lat: 54.3, lon: -2.2, country: "GB", at: null, source: null },
      },
      null,
    );
    const [card] = grabSheets([grabPerson({ memberId: "m1", name: "Sam", sheet: sheet() }, new Map(), {})], addressed, {
      size: "a6",
      formats: ["decimal"],
      made: new Date(2026, 10, 20),
      paper: "a4",
    }).cards;
    const words = card!.items.filter((item) => item.kind === "text").map((item) => (item as { text: string }).text);
    expect(words.indexOf("3 Mill Lane")).toBeGreaterThan(words.indexOf("Home: Cottage"));
    expect(words.indexOf("54.30000, -2.20000")).toBeGreaterThan(words.indexOf("Kirkby Stephen"));
  });

  it("says how old a position is and where it was", () => {
    expect(ageWords(20 * 60_000)).toBe("less than an hour");
    expect(ageWords(3 * 3_600_000)).toBe("3 hours");
    expect(ageWords(3 * 86_400_000)).toBe("3 days");
    expect(ageWords(21 * 86_400_000)).toBe("3 weeks");
    expect(whereWasWords("The van", { name: "Where The van is now", at: null })).toBe("Where The van was");
    expect(whereWasWords("The van", { name: "Glen Nevis campsite", at: null })).toBe("Where The van was (Glen Nevis campsite)");
    expect(kitWords({ items: [] })).toBeNull();
  });
});

const households = (several: boolean) => ({
  currentId: "f",
  households: [
    { id: "household", name: "Home", kind: "fixed", home: null, personIds: [] },
    ...(several ? [{ id: "f", name: "Family", kind: "fixed", home: null, personIds: [] }] : []),
  ],
});

describe("which household the papers are for", () => {
  const renderMedical = (several: boolean) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL(String(input), "http://outpost.test");
        const json = (body: unknown) =>
          new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
        if (pathname === "/api/medical-sheets") return json({ sheets: [sheet()], inSearch: false, inTools: false });
        if (pathname === "/api/households") return json(households(several));
        if (pathname === "/api/supplies")
          return json({ items: [], locations: [], household: { daysWanted: 3, members: [], updatedAt: 1 } });
        return json({});
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <MedicalPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it("says nothing about households when there is only one", async () => {
    renderMedical(false);
    expect(await screen.findByRole("link", { name: "Sam" })).toBeTruthy();
    expect(screen.queryByText(/^For /)).toBeNull();
    expect(screen.queryByRole("link", { name: "Change" })).toBeNull();
  });

  it("says which household under the title when there are several, with the way to change it", async () => {
    renderMedical(true);
    expect(await screen.findByText(/For Family/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Change" }).getAttribute("href")).toBe("/prepare/households");
  });
});
