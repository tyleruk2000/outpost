/**
 * The household book: what its pages say from the answers and from what Outpost holds
 * (the number to call, the people and their medicines, help near home with distance and
 * direction, a site upwind of home, a journey with a stop for each night, the water worked
 * out for the days), what it says when something is not held, what changed since the last
 * book, and the screen's first state.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  BOOK_SECTIONS,
  type BookFacts,
  DEFAULT_BOOK_ANSWERS,
  type EmergencyPlan,
  type EmergencyPlanResponse,
  emptyMedicalRecord,
  emptyPlanBody,
  type Household,
  type MedicalSheet,
  planFromTemplate,
  type RepeaterDto,
  type SuppliesResponse,
  type SupplyItem,
  supplyOutlook,
  templateById,
} from "@outpost/shared";
import { RADIO_FREQUENCIES } from "@outpost/shared/radio-frequencies-data";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contentText, figure, printDocument, renderPdf } from "@/lib/print-kit";
import { type BookInputs, emergencyNumberFor, type MadeBook, makeBook } from "./book";
import { waterNeedsDrawing } from "./book-figures";
import { BookHomeLine, BookPlansLine } from "./book-line";
import BookPage, { BookSummary } from "./book-page";
import { FIRST_AID_PAGES, NHS_CREDIT, RECOVERY_POSITION } from "./first-aid";
import { FM_21_76 } from "./water-words";
import { BookWizard } from "./wizard";

afterEach(() => {
  vi.unstubAllGlobals();
});

const texts = (book: MadeBook) => contentText(book.document.content);

const household: Household = {
  daysWanted: 3,
  energyTable: "uk",
  drinkingLitres: 3,
  allUsesLitres: 7.5,
  waterBasis: "drinking",
  updatedAt: 1,
  members: [
    {
      id: "m1",
      kind: "person",
      name: "Ana",
      band: "19-64",
      sex: "female",
      kcalPerDay: null,
      drinkingLitres: null,
      allUsesLitres: null,
      note: "",
    },
    {
      id: "m2",
      kind: "person",
      name: "Kit",
      band: "7-10",
      sex: null,
      kcalPerDay: null,
      drinkingLitres: null,
      allUsesLitres: null,
      note: "",
    },
    { id: "m3", kind: "pet", name: "Rex", band: null, sex: null, kcalPerDay: 900, drinkingLitres: 1, allUsesLitres: 1, note: "Dog" },
  ],
};

const anaSheet: MedicalSheet = {
  id: "s1",
  memberId: "m1",
  name: "Ana",
  encrypted: false,
  record: {
    ...emptyMedicalRecord(),
    medicines: [
      {
        id: "x",
        name: "Salbutamol",
        dose: "Two puffs",
        when: "When needed",
        keptWhere: "Coat pocket",
        held: null,
        unit: "",
        perDay: null,
        countedOn: null,
      },
    ],
  },
  armor: null,
  createdAt: 1,
  updatedAt: 2,
};

const facts: BookFacts = {
  home: { name: "Home", lat: 51.5, lon: -1, country: "GB" },
  help: [
    {
      id: "hospitals",
      label: "Hospitals",
      layer: "hospitals",
      held: true,
      places: [{ name: "Town Hospital", kindLabel: "Hospital", lat: 51.52, lon: -1, distanceMeters: 2224, bearingDegrees: 0 }],
    },
    { id: "pharmacies", label: "Pharmacies", layer: "food", held: false, places: [] },
    { id: "water", label: "Drinking water points", layer: "food", held: false, places: [] },
  ],
  keepAway: [
    {
      id: "nuclear",
      label: "Nuclear facilities",
      layer: "nuclear",
      held: true,
      places: [
        { name: "Old Reactor", kindLabel: "Nuclear power station", lat: 51.5, lon: -1.2, distanceMeters: 13_900, bearingDegrees: 270 },
      ],
    },
  ],
  floodZones: null,
  planningZones: null,
  climate: {
    months: Array(12).fill({ meanC: 5, precipMmPerDay: 2, precipMmMonth: 60, windMs: 5, windFromDeg: 250, sunKwhLevel: 1 }),
    period: "2001 to 2025",
    fetchedAt: Date.UTC(2026, 10, 1),
    placeName: "Home",
    wind: { fromDegrees: 246, months: Array(12).fill(250), fetchedAt: Date.UTC(2026, 10, 1), period: "2001 to 2025" },
  },
  terrain: false,
  journeys: [
    {
      destinationId: "d1",
      name: "Gran's",
      lat: 51.5,
      lon: -1.6,
      distanceMeters: 41_600,
      bearingDegrees: 270,
      ground: null,
      walks: [
        {
          pace: "standard",
          hours: 9.1,
          days: 2,
          stops: [{ day: 1, lat: 51.5, lon: -1.37, alongMeters: 27_500, near: "Midway", nearMeters: 4_000 }],
        },
        { pace: "slowest", hours: 18.2, days: 4, stops: [] },
      ],
      towns: [{ name: "Midway", lat: 51.5, lon: -1.3 }],
    },
  ],
  notMeasured: [],
};

const inputs = (over: Partial<BookInputs> = {}): BookInputs => ({
  answers: {
    ...DEFAULT_BOOK_ANSWERS,
    householdName: "The Rowans",
    emergencyNumber: "",
    days: 4,
    people: [{ memberId: "m2", needs: "Hard of hearing", carries: "", childCard: true }],
    destinations: [{ id: "d1", name: "Gran's", markerId: "g", contactId: null, note: "" }],
    vehicles: [{ id: "v", name: "The van", rangeKm: 30, seats: 3, note: "" }],
    receivers: ["portable"],
  },
  facts,
  household,
  outlook: null,
  missing: [],
  people: [{ memberId: "m1", name: "Ana", sheet: anaSheet }],
  opened: new Map(),
  medicalContacts: {},
  plans: [],
  emergencyContacts: [],
  comms: null,
  markers: [],
  destinationContacts: {},
  entries: RADIO_FREQUENCIES,
  made: new Date(Date.UTC(2026, 10, 21)),
  today: "2026-11-21",
  previous: null,
  supplies: {
    items: [{ id: "i1", name: "Bottled water", category: "water", quantity: 24, unit: "litres", location: "Cellar", date: "2027-05-01" }],
    locations: [],
    household,
  } as unknown as SuppliesResponse,
  grab: {
    people: [
      { name: "Ana", bloodGroup: "O+", allergies: ["Penicillin"], needs: [], medicines: ["Salbutamol"], contacts: [], sheetLocked: false },
    ],
    household: {
      emergencyNumber: "999",
      contacts: [{ label: "Gran", phone: "01632 960002" }],
      places: ["Village hall"],
      comms: [],
      home: { name: "Home", lat: 51.5, lon: -1 },
    },
  },
  repeaters: [
    {
      id: "r1",
      listId: null,
      callsign: "GB3XX",
      outputHz: 145_725_000,
      inputHz: 145_125_000,
      band: "2m",
      modes: ["fm"],
      status: "operational",
      antennaMeters: null,
      ctcssHz: 77,
      dcsCode: null,
      place: "Hilltop",
      lat: 51.5,
      lon: -0.8268,
    } as unknown as RepeaterDto,
  ],
  ...over,
});

describe("the book's pages", () => {
  const book = makeBook(inputs());
  const all = texts(book);

  it("leads a list with what each place is when none of them has a name on the map, and marks the odd unnamed one with a dash", () => {
    const tap = { name: "", kindLabel: "Drinking water", lat: 51.46, lon: -0.19, distanceMeters: 350, bearingDegrees: 210 };
    const unnamed = texts(
      makeBook(
        inputs({
          facts: {
            ...facts,
            help: [...facts.help.slice(0, 2), { id: "water", label: "Drinking water points", layer: "food", held: true, places: [tap] }],
          },
        }),
      ),
    );
    expect(unnamed).toMatch(/What Distance Direction Position Drinking water 350 m/);
    expect(unnamed).not.toMatch(/Name What Distance Direction Position Drinking water/);
    expect(unnamed).not.toContain("No name mapped");
    const mixed = texts(
      makeBook(
        inputs({
          facts: {
            ...facts,
            help: [{ ...facts.help[0]!, places: [...facts.help[0]!.places, { ...tap, kindLabel: "Hospital" }] }, ...facts.help.slice(1)],
          },
        }),
      ),
    );
    expect(mixed).toMatch(/Name What Distance Direction Position Town Hospital Hospital .* – Hospital 350 m/);
  });

  it("has a cover with the number to call, a contents page, and the sections numbered in order", () => {
    expect(all).toContain("Household book The Rowans Made on 21 November 2026");
    expect(all).toMatch(/In an emergency, call .{0,80}999/);
    expect(all).toContain("Contents");
    expect(book.contents.map((entry) => entry.label)).toContain("First aid");
    expect(book.contents.map((entry) => entry.number)).toEqual(book.contents.map((_, index) => index + 1));
    expect(book.contents.at(-2)?.label).toBe("Sources");
    expect(book.contents.at(-1)?.label).toBe("Pages for notes");
    expect(all).toMatch(/1 The first few minutes What to do at once/);
    expect(all).toContain("This is the first book made");
  });

  it("draws what its sources say: the filter, the rain catch, boiling, the recovery position and where to press", () => {
    expect(all).toContain("crushed rock");
    expect(all).toContain(FM_21_76.rain);
    expect(all).toContain("Rolling boil");
    expect(all).toContain("Top arm: hand on bicep of bottom arm");
    expect(all).toContain(`“${RECOVERY_POSITION.parts[2]}”`);
    expect(all).toContain("lower third of the breastbone");
  });

  it("has checklists with a box to tick for what you have and what to get", () => {
    expect(all).toMatch(/What How much Got it To get Water and food Drinking water 28 litres/);
  });

  it("is a PDF a reader can search, on A4 and US Letter", async () => {
    for (const paper of ["a4", "letter"] as const) {
      const made = makeBook(inputs({ answers: { ...inputs().answers, paper } }));
      const printed = await renderPdf(made.document);
      const pdf = await getDocument({ data: printed.bytes.slice() }).promise;
      expect(pdf.numPages).toBe(printed.pages);
      const first = await (await pdf.getPage(1)).getViewport({ scale: 1 });
      expect(Math.round(first.width)).toBe(paper === "a4" ? 595 : 612);
      let words = "";
      for (let number = 1; number <= pdf.numPages; number += 1)
        words += `${(await (await pdf.getPage(number)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ")}\n`;
      expect(words).toContain("The Rowans: household book");
      expect(words).toContain("Salbutamol");
      expect(words).toContain("Got it");
      if (process.env.OUTPOST_PRINT_SAMPLES)
        fs.writeFileSync(path.join(process.env.OUTPOST_PRINT_SAMPLES, `book-${paper}.pdf`), printed.bytes);
    }
  }, 60_000);

  it("puts each person with their needs and medicines, and the pets", () => {
    expect(all).toContain("Hard of hearing");
    expect(all).toContain("Salbutamol");
    expect(all).toContain("Rex");
  });

  it("measures help from home, and says how to get what is not held", () => {
    expect(all).toContain("Town Hospital");
    expect(all).toMatch(/2\.2 km/);
    expect(all).toMatch(/N \(0°\)/);
    expect(all).toMatch(/Not held: no food and supplies layer is installed/);
  });

  it("marks a site upwind of home from the wind's average direction, and says what an average cannot", () => {
    expect(all).toContain("Old Reactor");
    expect(all).toMatch(/WSW \(246°\)/);
    expect(all).toMatch(/An average says nothing about any one day/);
    expect(all).toMatch(/COMAH/);
  });

  it("quotes the NHS website unchanged, credited, and says what it cannot hold", () => {
    expect(all).toContain(FIRST_AID_PAGES[0]!.parts[0]!.lines[0]!.slice(0, 40));
    expect(all).toContain(NHS_CREDIT.slice(0, 30));
    expect(all).toMatch(/St John Ambulance/);
  });

  it("works out the water for the people, the pet and the days", () => {
    // Ana 3 l, Kit 3 l, Rex 1 l: 7 litres a day, 28 for 4 days.
    expect(all).toContain("28 l");
  });

  it("walks the journey with a stop for each night, and says the van cannot get there on one tank", () => {
    expect(all).toContain("To Gran's");
    expect(all).toContain("Midway");
    expect(all).toMatch(/plan a road route under Maps › Routes/);
    expect(all).toMatch(/The van: about 30 km.*cannot get there on one/s);
  });

  it("makes a card for each child asked for, and lists the stations the household's radio can hear", () => {
    expect(all).toContain("My name is Kit.");
    expect(all).toContain("BBC Radio 4");
  });

  it("leaves the children's cards out, contents and all, when nobody is given one", () => {
    const base = inputs();
    const none = makeBook(inputs({ answers: { ...base.answers, people: base.answers.people.map((p) => ({ ...p, childCard: false })) } }));
    expect(book.contents.map((entry) => entry.label)).toContain("Cards for the children");
    expect(none.contents.map((entry) => entry.label)).not.toContain("Cards for the children");
    expect(none.sections).not.toContain("children");
    expect(texts(none)).not.toMatch(/Cards for the children|No one was given a card/);
    expect(none.contents.map((entry) => entry.number)).toEqual(none.contents.map((_, index) => index + 1));
    // Kept as an empty list, so that the next book can say a child's card has gone.
    expect(none.summary.children).toEqual([]);
  });

  it("lists its sources with the dates read", () => {
    expect(all).toContain("Sources");
    expect(all).toMatch(/read 16 November 2026/);
    expect(all).toMatch(/Tobler/);
    expect(all).toMatch(/NASA/);
  });

  it("says what changed since the last book", () => {
    const next = makeBook(
      inputs({
        previous: {
          madeAt: Date.UTC(2026, 10, 1),
          pages: 30,
          sections: book.sections,
          summary: { ...book.summary, people: ["Ana", "Sam"] },
        },
      }),
    );
    const words = texts(next);
    expect(words).toMatch(/Changed since the book of 1 November 2026/);
    expect(words).toMatch(/Our household: new .*Kit: Hard of hearing.* gone Sam/);
  });

  it("takes the emergency number from the answers, then from home's country", () => {
    expect(emergencyNumberFor({ ...DEFAULT_BOOK_ANSWERS, emergencyNumber: "111" }, "GB", [])).toBe("111");
    expect(emergencyNumberFor(DEFAULT_BOOK_ANSWERS, "FR", [])).toBe("112");
  });

  it("says plainly what it cannot do without a home", () => {
    const homeless = texts(makeBook(inputs({ facts: { ...facts, home: null, journeys: [] } })));
    expect(homeless).toMatch(/No saved place has the home icon/);
  });
});

const flooding = templateById("flooding")!;
function planOf(id: string, over: Partial<EmergencyPlan>): EmergencyPlanResponse {
  let n = 0;
  const input = planFromTemplate(flooding, () => `${id}-${++n}`, "999");
  return {
    plan: {
      ...input,
      id,
      use: { startedAt: null, ticks: {} },
      reviewedAt: 1,
      openedAt: null,
      createdAt: 1,
      updatedAt: 1,
      ...over,
      body: { ...input.body, ...over.body },
    },
    resolved: { contacts: {}, places: {}, commPlan: undefined, powerPlan: undefined, links: [] },
  };
}
const ownFlood = planOf("p1", { name: "Our flood plan" });
const street = planOf("p2", {
  name: "Street party gone wrong",
  templateId: null,
  kind: "other",
  kindText: "Street event",
  body: {
    ...emptyPlanBody(),
    steps: [{ id: "x1", phase: "during", text: "Walk Gran home by the back lane.", origin: null }],
    contacts: [{ id: "c1", contactId: null, name: "Jo next door", phone: "01632 960001", note: "Has a ladder", outOfArea: false }],
    supplies: [{ id: "s1", name: "Head torch", quantity: 2, unit: "", perPerson: false, perDay: false, origin: null, category: null }],
    notes: "Meet by the post box.",
  },
});

describe("the book's pages as they print, with what Supplies holds", () => {
  it("counts what is kept and what to buy in the units' plurals, as Supplies does", () => {
    const base = inputs();
    const words = texts(
      makeBook({
        ...base,
        answers: { ...base.answers, sections: ["supplies", "checklists"] },
        supplies: {
          ...base.supplies!,
          items: [{ id: "i9", name: "Tinned soup", category: "food", quantity: 12, unit: "tin", location: "", date: null }],
        } as unknown as SuppliesResponse,
        missing: [{ key: "tinned soup|tin", itemId: "i9", name: "Tinned soup", quantity: 177, unit: "tin", reasons: ["energy"], note: "" }],
      }),
    );
    expect(words).toContain("12 tins");
    expect(words).toContain("177 tins");
    expect(words).not.toMatch(/\b(12|177) tin\b/);
  });

  it("prints the grab cards' note with the cards, not on a page of its own after them", async () => {
    const base = inputs();
    const person = base.grab!.people[0]!;
    const book = makeBook({
      ...base,
      answers: { ...base.answers, sections: ["grab-cards"], grabCardSize: "wallet", paper: "a4" },
      grab: { ...base.grab!, people: ["Ada Fell", "Tom Fell", "Bea Fell"].map((name) => ({ ...person, name })) },
    });
    const pdf = await getDocument({ data: (await renderPdf(book.document)).bytes.slice() }).promise;
    const pages: string[] = [];
    for (let number = 1; number <= pdf.numPages; number += 1)
      pages.push((await (await pdf.getPage(number)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" "));
    const tail = pages.find((words) => words.includes("leaves them off"));
    expect(tail).toBeDefined();
    expect(tail).toContain("In an emergency");
  });

  it("draws each name in the litres a day whole inside the drawing, a long one or one in another script cut short", async () => {
    const names = ["Ana", "Βασιλική Παπαδοπούλου-Χατζηγεωργίου", "WOLFGANG MOZART-WIMBLEDON"];
    const drawn = waterNeedsDrawing(
      250,
      names.map((name) => ({ name, drinking: 3, allUses: 7.5 })),
    );
    const doc = printDocument({
      paper: "a4",
      title: "Litres",
      made: new Date(Date.UTC(2026, 11, 26)),
      footerName: "Litres",
      footerRight: "",
      parts: [{ kind: "plain", content: [figure(drawn.svg, { title: "Litres a day", width: 250 })] }],
    });
    const pdf = await getDocument({ data: (await renderPdf(doc)).bytes.slice() }).promise;
    const items = (await (await pdf.getPage(1)).getTextContent()).items.flatMap((item) =>
      "str" in item && item.str.trim() !== "" ? [{ str: item.str, x: item.transform[4] as number }] : [],
    );
    // The drawing's left edge on the page: the key's "to drink" is 18 pt past where the bars start, at the first rect's x.
    const bars = Number(/<rect x="([\d.]+)"/.exec(drawn.svg)![1]);
    const left = items.find((item) => item.str === "to drink")!.x - bars - 18;
    for (const start of ["Ana", "Βασιλ", "WOLF"]) {
      const label = items.find((item) => item.str.startsWith(start));
      expect(label, start).toBeDefined();
      expect(label!.x, start).toBeGreaterThanOrEqual(left - 0.5);
    }
  });

  it('says no water is counted when none is, rather than that it lasts "none"', () => {
    const soup = {
      id: "i2",
      name: "Soup",
      category: "food",
      quantity: 12,
      unit: "tin",
      kcalPerUnit: 200,
      kcalPer100g: null,
      gramsPerUnit: null,
      litresPerUnit: null,
      location: "",
      dateKind: null,
      date: null,
      minimum: null,
      barcode: null,
      notes: "",
      updatedAt: 1,
      createdAt: 1,
    } as unknown as SupplyItem;
    const outlook = supplyOutlook([soup], household, "2026-11-21");
    expect(outlook.water.days).toBe(0);
    const words = texts(
      makeBook(inputs({ outlook, answers: { ...inputs().answers, sections: BOOK_SECTIONS.map((section) => section.id) } })),
    );
    expect(words).not.toMatch(/lasts the household none|water for none|lasts none/);
    expect(words).toContain("Supplies counts no water kept for the household.");
    expect(words).toMatch(/Food for about [\d.]+ days?, no water counted, for the household as set in Supplies\./);
  });
});

describe("the household's emergency plans in the book", () => {
  it("puts every plan in, in full and as written, as their plan, with general advice only for a hazard with no plan", () => {
    const words = texts(
      makeBook(inputs({ plans: [ownFlood, street], answers: { ...inputs().answers, hazards: ["flooding", "power-cut"] } })),
    );
    expect(words).toContain("Your plan Our flood plan");
    expect(words).toContain("Your plan Street party gone wrong");
    expect(words).toContain("Walk Gran home by the back lane.");
    expect(words).toMatch(/Jo next door 01632 960001 \(phone\) Has a ladder/);
    expect(words).toMatch(/Head torch 2/);
    expect(words).toContain("Meet by the post box.");
    expect(words).toMatch(/General advice Power cut General advice; you have no plan for this yet/);
    expect(words).not.toMatch(/General advice Flooding/);
  });

  it("puts in only the plans chosen, and general advice for a hazard whose plan is left out", () => {
    const words = texts(
      makeBook(
        inputs({ plans: [ownFlood, street], answers: { ...inputs().answers, hazards: ["flooding"], planChoice: "some", planIds: ["p2"] } }),
      ),
    );
    expect(words).not.toContain("Our flood plan");
    expect(words).toContain("Street party gone wrong");
    expect(words).toMatch(/General advice Flooding General advice; you have no plan for this yet/);
  });

  it("ticks the hazards that have a plan, says so, and offers to make a plan for one that has none", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL(String(input), "http://outpost.test");
        const body =
          pathname === "/api/emergency-plans"
            ? { plans: [{ id: "p1", name: "Our flood plan", templateId: "flooding", kind: "flooding", kindText: "" }] }
            : {};
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <BookWizard
            answers={{ ...DEFAULT_BOOK_ANSWERS, hazards: ["power-cut"] }}
            household={household}
            markers={[]}
            country="GB"
            sheets={new Set()}
            saving={false}
            save={async () => {}}
            onDone={() => {}}
            startAt="readiness"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/One hazard is ticked because you have a plan for it/)).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: /Flooding/ }) as HTMLElement).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Your plan: Our flood plan")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Make a plan for this/ })).toHaveLength(1);
    expect(screen.getByRole("radio", { name: "All 1" })).toBeTruthy();
  });

  it("offers to put a plan in the book from the plan, when the book takes only some", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "PUT") sent.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify(response), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    const response = {
      householdId: "household",
      answers: { ...DEFAULT_BOOK_ANSWERS, planChoice: "some", planIds: [] },
      answersAt: 5,
      made: { madeAt: 1, pages: 30, sections: [], summary: {} },
      fingerprints: {},
      stale: ["plans"],
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
    client.setQueryData(["household-book", "answers"], response);
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <BookPlansLine planId="p2" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText("This plan is not in the household book.")).toBeTruthy();
    screen.getByRole("button", { name: "Put in the household book" }).click();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ planChoice: "some", planIds: ["p2"], baseAnswersAt: 5, householdId: "household" });
  });

  it("says a plan is in the book and the book is older than the plans", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
    client.setQueryData(["household-book", "answers"], {
      answers: DEFAULT_BOOK_ANSWERS,
      answersAt: 5,
      made: { madeAt: Date.UTC(2026, 10, 17, 12), pages: 30, sections: [], summary: {} },
      fingerprints: {},
      stale: ["plans"],
    });
    const { container } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <BookPlansLine />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(container.textContent).toContain("Every plan goes in the household book, made on 17 Nov 2026, before the plans last changed.");
    expect(screen.getByRole("link", { name: "Make the book again" }).getAttribute("href")).toBe("/prepare/book");
  });
});

describe("what the binder held, now in the book", () => {
  const book = makeBook(
    inputs({
      plans: [street],
      markers: [{ id: "g", name: "Village hall", lat: 54.3, lon: -2.2, icon: "pin" } as never],
      answers: { ...inputs().answers, meetingPoints: [{ id: "m", markerId: "g", role: "near", note: "Side door" }] },
    }),
  );
  const words = texts(book);

  it("has the binder's parts as sections, in one contents", () => {
    const labels = book.contents.map((entry) => entry.label);
    for (const part of ["Fridge sheets", "Keeping in touch", "Home and meeting points", "Radio frequencies", "Supplies", "Grab cards"])
      expect(labels).toContain(part);
    expect(labels.indexOf("Fridge sheets")).toBeLessThan(labels.indexOf("Our household"));
  });

  it("gives each plan a fridge sheet with the number, what to do and who to call", () => {
    expect(words).toMatch(/Fridge sheet · Street event Street party gone wrong In an emergency, call 999/);
    expect(words).toMatch(/What we do 1 Walk Gran home by the back lane\./);
    expect(words).toMatch(/Who to call Jo next door: 01632 960001/);
  });

  it("puts each meeting point in several grid formats", () => {
    expect(words).toMatch(/Village hall 54\.30000, -2\.20000/);
    expect(words).toMatch(/Locator IO84/);
  });

  it("lists frequencies for home's country with whether each needs a licence, and repeaters near home", () => {
    expect(words).toMatch(/Licence-free channels/);
    expect(words).toMatch(/Licence-free radio: no licence needed, within the power and equipment limits/);
    expect(words).toMatch(/Listening: no licence needed\./);
    expect(words).toMatch(
      /Home Callsign Output Input \(shift\) Tone Mode Where From here Likely range GB3XX 145\.7250 145\.1250 \(−0\.6\) 77 Hz FM Hilltop 12 km E 18 km/,
    );
    expect(words).toMatch(/Talking on any of them: Licence needed/);
    expect(words).toMatch(/Notes .*Listening: no licence needed\. Transmitting: needs an amateur licence\./);
    // Short statuses in the tables, the legal words once each in the notes.
    expect(words).toMatch(/No licence Listen only Licence needed/);
    expect(words.match(/Licence-free radio: no licence needed/g)).toHaveLength(1);
  });

  it("lists the supplies kept, and a grab card for each person", () => {
    expect(words).toMatch(/Bottled water \(Water\) 24 litres Cellar 2027-05-01/);
    expect(words).toMatch(/In an emergency Ana Call 999 Blood group: O\+ Allergies Penicillin/);
    expect(words).toMatch(/Gran: 01632 960002/);
  });

  it.runIf(process.env.OUTPOST_PRINT_SAMPLES)(
    "writes a full sample book to look at, in colour, on A4 and US Letter",
    async () => {
      for (const paper of ["a4", "letter"] as const) {
        const full = makeBook(
          inputs({
            plans: [ownFlood, street],
            markers: [{ id: "g", name: "Village hall", lat: 51.51, lon: -1.01, icon: "pin" } as never],
            answers: {
              ...inputs().answers,
              paper,
              hazards: ["flooding", "power-cut"],
              meetingPoints: [{ id: "m", markerId: "g", role: "near", note: "Side door" }],
            },
            emergencyContacts: [
              {
                id: "k",
                displayName: "Gran Rowan",
                phones: [{ value: "01632 960002", label: "home" }],
                emergencyNote: "Has a key",
                callsign: "",
              } as never,
            ],
          }),
        );
        const printed = await renderPdf(full.document);
        fs.writeFileSync(path.join(process.env.OUTPOST_PRINT_SAMPLES!, `full-${paper}.pdf`), printed.bytes);
      }
      // Only the grab cards, at A6.
      const cards = makeBook(inputs({ answers: { ...inputs().answers, sections: ["grab-cards"], grabCardSize: "a6" } }));
      fs.writeFileSync(path.join(process.env.OUTPOST_PRINT_SAMPLES!, "cards-a6.pdf"), (await renderPdf(cards.document)).bytes);
    },
    60_000,
  );

  it("marks the communication plan's own channels first", () => {
    const comms = {
      plan: {
        situations: [
          {
            id: "s",
            name: "Phones down",
            checkIn: "",
            contactIds: [],
            steps: [
              {
                id: "x",
                level: "primary",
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
            ],
          },
        ],
        checkIns: "",
        people: [],
        notes: "",
        updatedAt: 1,
      },
      resolved: { contacts: {}, places: {}, repeaters: {}, mesh: {}, radioPlans: {} },
    } as unknown as BookInputs["comms"];
    const withPlan = texts(makeBook(inputs({ comms })));
    expect(withPlan).toMatch(/Our communication plan's channels Name Frequency Licence Our plan: PMR446/);
  });
});

describe("the household book screen", () => {
  it("starts with the questions when nothing is saved yet", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL(String(input), "http://outpost.test");
        const json = (body: unknown) =>
          new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
        if (pathname === "/api/household-book") return json({ answers: DEFAULT_BOOK_ANSWERS, answersAt: null, made: null });
        if (pathname === "/api/household-book/facts") return json({ ...facts, journeys: [] });
        if (pathname === "/api/supplies") return json({ householdId: "household", items: [], locations: [], household });
        if (pathname === "/api/medical-sheets") return json({ sheets: [], inSearch: false, inTools: false });
        if (pathname === "/api/emergency-plans") return json({ householdId: "household", plans: [] });
        if (pathname === "/api/maps/markers") return json({ markers: [] });
        if (pathname === "/api/contacts/emergency") return json({ contacts: [] });
        if (pathname === "/api/keeping-in-touch")
          return json({ plan: { situations: [], checkIns: "", people: [], notes: "", updatedAt: null }, resolved: {} });
        return json({});
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <BookPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Start with the questions" })).toBeTruthy();
    screen.getByRole("button", { name: /Start the questions/ }).click();
    expect(await screen.findByText(/Step 1 of 6: People and pets/)).toBeTruthy();
    expect(screen.getByText("Kit")).toBeTruthy();
  });
});

describe("what stands round the handheld for the repeaters' reach", () => {
  /** The book's last step with these answers, and what is saved from it. */
  const lastStep = (answers: typeof DEFAULT_BOOK_ANSWERS) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })),
    );
    const saved: Array<typeof DEFAULT_BOOK_ANSWERS> = [];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <BookWizard
            answers={answers}
            household={household}
            markers={[]}
            country="GB"
            sheets={new Set()}
            saving={false}
            save={async (next) => {
              saved.push(next);
            }}
            onDone={() => {}}
            startAt="book"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return saved;
  };
  const checked = (name: string) => screen.getByRole("radio", { name }).getAttribute("aria-checked");

  it("is offered with the repeater pages, from the map until chosen, with the Maps screen's choices", () => {
    lastStep({ ...DEFAULT_BOOK_ANSWERS, sections: ["frequencies"] });
    expect(screen.getByRole("radiogroup", { name: "Surroundings" })).toBeTruthy();
    expect(screen.getByText(/From the map counts houses, works and woods where the installed map shows them/)).toBeTruthy();
    expect(checked("From the map")).toBe("true");
    expect(checked("Open ground")).toBe("false");
    expect(checked("Houses or trees")).toBe("false");
    expect(checked("Town")).toBe("false");
  });

  it("is not offered when the book has no repeater pages", () => {
    lastStep({ ...DEFAULT_BOOK_ANSWERS, sections: ["first-minutes", "radio-plans"] });
    expect(screen.queryByRole("radiogroup", { name: "Surroundings" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Town" })).toBeNull();
  });

  it("is kept with the book's answers, and the next book starts as the last was left", async () => {
    const saved = lastStep({ ...DEFAULT_BOOK_ANSWERS, sections: ["frequencies"], repeaterAmong: "urban" });
    expect(checked("Town")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Houses or trees" }));
    expect(checked("Houses or trees")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Save the answers/ }));
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ repeaterAmong: "suburban", sections: ["frequencies"] });
  });
});

describe("the book's summary on screen", () => {
  it("does not count the children's cards when nobody is given one, as the book leaves them out", () => {
    const sections = DEFAULT_BOOK_ANSWERS.sections;
    const kit = { memberId: "m1", needs: "", carries: "", childCard: true };
    const { container, rerender } = render(<BookSummary answers={{ ...DEFAULT_BOOK_ANSWERS, people: [kit] }} madeAt={null} pages={null} />);
    expect(container.textContent).toContain(`${sections.length} sections, on`);
    rerender(<BookSummary answers={{ ...DEFAULT_BOOK_ANSWERS, people: [{ ...kit, childCard: false }] }} madeAt={null} pages={null} />);
    expect(container.textContent).toContain(`${sections.length - 1} sections, on`);
  });
});

describe("Home's line about the book", () => {
  it("says what the book last made is older than, and nothing when it is not", () => {
    const show = (stale: string[]) => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
      client.setQueryData(["household-book", "answers"], {
        answers: DEFAULT_BOOK_ANSWERS,
        answersAt: 1,
        made: { madeAt: Date.UTC(2026, 10, 17, 12), pages: 30, sections: [], summary: {} },
        fingerprints: {},
        stale,
      });
      return render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <BookHomeLine />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    };
    const { container, unmount } = show(["answers", "places", "medical"]);
    expect(container.textContent).toContain(
      "The household book made on 17 Nov 2026 is older than its answers, saved places and medical sheets: make it again",
    );
    expect(screen.getByRole("link", { name: "make it again" }).getAttribute("href")).toBe("/prepare/book");
    unmount();
    expect(show([]).container.textContent).toBe("");
  });
});

describe("leaving the questions with answers not saved", () => {
  it("asks on reload or close until the answers are saved", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } })),
    );
    const asked = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <BookWizard
            answers={{ ...DEFAULT_BOOK_ANSWERS, hazards: [] }}
            household={household}
            markers={[]}
            country="GB"
            sheets={new Set()}
            saving={false}
            save={async () => {}}
            onDone={() => {}}
            startAt="readiness"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(asked()).toBe(false);
    // The parts of a step are headed under the step's own heading.
    expect(await screen.findByRole("heading", { level: 3, name: "Which hazards matter" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("checkbox", { name: /Flooding/ }));
    expect(asked()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save and stop here" }));
    await vi.waitFor(() => expect(asked()).toBe(false));
  });
});

describe("the book with several households", () => {
  const footerOf = (book: MadeBook) => {
    const sections = book.document.content as unknown as Array<{ footer: ((page: number) => { columns: Array<{ text: string }> }) | null }>;
    return sections.find((section) => section.footer)!.footer!(2).columns[0]!.text;
  };

  it("is as it was with one household: no household named but the one typed", () => {
    const book = makeBook(
      inputs({ answers: { ...inputs().answers, householdName: "" }, which: { name: "Home", kind: "fixed", several: false } }),
    );
    expect(book.document.info?.title).toBe("Our household book");
    expect(footerOf(book)).toBe("Our household book");
  });

  it("names the household on the cover and in the footer when no name was typed", () => {
    const book = makeBook(
      inputs({ answers: { ...inputs().answers, householdName: "" }, which: { name: "Gran's flat", kind: "fixed", several: true } }),
    );
    expect(texts(book)).toContain("Household book Gran's flat Made on 21 November 2026");
    expect(footerOf(book)).toBe("Gran's flat: household book");
  });

  it("keeps the typed name and adds the household's when they differ", () => {
    const book = makeBook(inputs({ which: { name: "Cottage", kind: "fixed", several: true } }));
    expect(texts(book)).toContain("Household book · Cottage The Rowans");
    expect(footerOf(book)).toBe("The Rowans: household book (Cottage)");
  });

  it("says where a portable household was and how old that was, and prints its people and kit, not an address", () => {
    const setAt = Date.UTC(2026, 10, 20, 12);
    const book = makeBook(
      inputs({
        answers: { ...inputs().answers, householdName: "" },
        facts: { ...facts, home: { name: "Where The van is now", lat: 56.8, lon: -5.1, country: "GB", kind: "here", at: setAt } },
        which: { name: "The van", kind: "portable", several: true },
        travel: { people: ["Ana", "Ben"], kit: "12 things in Supplies, in the boot" },
      }),
    );
    const all = texts(book);
    expect(all).toContain("Where The van was on 20 November 2026");
    expect(all).toContain("Set 12 hours before this book was made. It moves: this is not an address.");
    expect(all).toMatch(/People\s+Ana, Ben/);
    expect(all).toMatch(/Kit\s+12 things in Supplies, in the boot/);
    expect(all).not.toMatch(/Home\s+Where The van/);
    expect(all).toContain("Measured in a straight line from where The van was on 20 November 2026");
    // The child's card does not give a position as where the child lives.
    expect(all).toContain("I am travelling with The van.");
    expect(all).not.toContain("I live at");
  });

  it("asks for a portable household's position to be set when there is none", () => {
    const book = makeBook(
      inputs({ facts: { ...facts, home: null, journeys: [] }, which: { name: "The van", kind: "portable", several: true } }),
    );
    expect(texts(book)).toContain("Where The van is has not been set.");
  });
});

/**
 * The whole of what `makeBook` returns for fixed households, as a fingerprint: the document with every part,
 * the sections, the contents and the summary. A section moved to another file, or any other change that is
 * meant to leave the book as it was, must leave these as they are. When the book is meant to change, the
 * new fingerprints are in the failure message; put them here in the same change.
 */
describe("the whole book, pinned", () => {
  /** Everything that reaches the page, in a form that can be compared: sets and maps as lists, a function by its name, bytes by their count. */
  const plain = (_key: string, value: unknown): unknown =>
    typeof value === "function"
      ? `[function ${value.name}]`
      : value instanceof Map
        ? [...value.entries()]
        : value instanceof Set
          ? [...value.values()]
          : value instanceof Uint8Array
            ? `[${value.length} bytes]`
            : value;
  const fingerprint = (book: MadeBook) => {
    const { footer, header, background } = book.document;
    const page = { width: 595.28, height: 841.89, orientation: "portrait" };
    const called = [footer, header, background].map((made) =>
      typeof made === "function" ? (made as (...given: unknown[]) => unknown)(2, 9, page) : (made ?? null),
    );
    const text = JSON.stringify({ book, called }, plain);
    return `${text.length} ${createHash("sha256").update(text).digest("hex")}`;
  };
  const everySection = BOOK_SECTIONS.map((section) => section.id);
  const full = (): BookInputs =>
    inputs({
      plans: [ownFlood, street],
      markers: [{ id: "g", name: "Village hall", lat: 54.3, lon: -2.2, icon: "pin" } as never],
      answers: {
        ...inputs().answers,
        sections: everySection,
        notesPages: 2,
        hazards: ["flooding", "power-cut"],
        meetingPoints: [{ id: "m", markerId: "g", role: "near", note: "Side door" }],
      },
      previous: { madeAt: Date.UTC(2026, 10, 1), pages: 30, sections: everySection, summary: { people: ["Ana", "Sam"] } },
    });

  const nowhere = { ...facts, home: null, journeys: [] };
  // Made while the file is read, before any test runs, so that the order of the tests cannot matter to them.
  const prints = {
    start: fingerprint(makeBook(inputs())),
    a4: fingerprint(makeBook(full())),
    letter: fingerprint(makeBook({ ...full(), answers: { ...full().answers, paper: "letter" } })),
    moving: fingerprint(
      makeBook({
        ...full(),
        facts: nowhere,
        which: { name: "The van", kind: "portable", several: true },
        travel: { people: ["Ana"], kit: "Go bag" },
      }),
    ),
    noHome: fingerprint(makeBook({ ...full(), facts: nowhere, which: { name: "Cottage", kind: "fixed", several: true } })),
  };

  it("a household with the answers as they start", () => {
    expect(prints.start).toMatchInlineSnapshot(`"374986 327db5f803f082f97c11c5502981c9ef50589f2d4afa6e6dcb52d4348a545502"`);
  });

  it("every section, with two plans, a meeting point, hazards and an earlier book, on A4 and on US Letter", () => {
    expect(prints.a4).toMatchInlineSnapshot(`"375471 a8bd1f88b8b66789546b31c995337a819b12413d92a180a5f1e1a986386be20d"`);
    expect(prints.letter).toMatchInlineSnapshot(`"375771 26577491ee3ee307d3b183697b43b62a6515824a46ed763bb6fda983ac077814"`);
  });

  it("a household that moves, with no position set, and one of several with no home", () => {
    expect(prints.moving).toMatchInlineSnapshot(`"297387 177ab374fda89bd423e5ab86ff0893a8915ea374b01a962a317304ff32fd252d"`);
    expect(prints.noHome).toMatchInlineSnapshot(`"296966 ac0e7d23dd5e4f8a498566369c6690931e64804aef897497b9d42fcac42a7ec0"`);
  });
});
