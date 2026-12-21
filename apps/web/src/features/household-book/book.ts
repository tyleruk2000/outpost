/**
 * The household book: what the household answered, what Outpost holds and what published
 * sources say, made into one printed document. A cover, a page with the contents, what
 * changed since the last book and what the book cannot know, then each chosen section
 * under its own number, then the sources with the dates they were read.
 *
 * Every piece of advice is a source's words: the official guidance the emergency plan
 * templates carry (paraphrased under the Open Government Licence, as there), the NHS
 * website's first aid pages (unchanged, credited as its terms ask), FEMA's words on the
 * recovery position, the CDC's, EPA's, WHO's and the US Army's words on water (quoted).
 * The household's own emergency plans go in as they wrote them, as their plan. Outpost's
 * own words say only what a thing is, where it is, how a figure was worked out and what
 * is not known. The drawings show what the words beside them say and no more.
 *
 * Laid out with the print kit (features/print-kit). Pure: what Outpost holds in, a
 * document out. Nothing touches the page or the network; render.ts makes the PDF.
 */
import {
  BOOK_SECTIONS,
  type BookAnswers,
  type BookSectionId,
  bookChanges,
  bookSectionLabel,
  EMERGENCY_NUMBERS,
  type EmergencyPlanResponse,
  energyTableOf,
  energyTableSource,
  FLOOD_ZONE_WORDS,
  FNNE_SOURCE,
  MONTH_NAMES,
  NO_HOME_PLACE,
  type PlanSource,
  REFERENCE_LAYER_INFO,
  sourceById,
  termsOf,
  toMaidenhead,
} from "@outpost/shared";
import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import { ageWords, whereWasWords } from "@/features/household-papers/paper-household";
import {
  bookCover,
  bullets,
  COVER_BAND,
  callout,
  card,
  contents as contentsTable,
  contourArt,
  dataTable,
  heading,
  label,
  measureOf,
  note,
  notesPage,
  PRINT_COLOURS,
  PRINT_MARGINS,
  PRINT_PAPERS,
  PRINT_SPACE,
  type PrintPart,
  para,
  printDocument,
  sectionHeader,
  seedOf,
  sheetItemsToSvg,
  steps as stepList,
  twoColumns,
} from "@/features/print-kit";
import { WATER_SOURCES } from "@/features/tools/water/guidance";
import { formatLongDate } from "@/lib/utils";
import { CDC_HYGIENE, FIRST_AID_PAGES, NHS_CREDIT, NHS_READ, RECOVERY_POSITION } from "./first-aid";
import { checklists } from "./sections/checklists";
import { at4, type BookInputs, base64Of, breakLong, type Context, type Section, steps, Used } from "./sections/context";
import { firstAid } from "./sections/first-aid";
import { firstMinutes } from "./sections/first-minutes";
import { foodHygiene } from "./sections/food-hygiene";
import { frequencies } from "./sections/frequencies";
import { fridgeSheets } from "./sections/fridge-sheets";
import { grabCards } from "./sections/grab-cards";
import { helpNearHome } from "./sections/help-near-home";
import { journeys } from "./sections/journeys";
import { keepAway } from "./sections/keep-away";
import { keepingInTouch } from "./sections/keeping-in-touch";
import { people } from "./sections/people";
import { places } from "./sections/places";
import { radioPlans } from "./sections/radio-plans";
import { situations } from "./sections/situations";
import { supplies } from "./sections/supplies";
import { warmthRadio } from "./sections/warmth-radio";
import { water } from "./sections/water";
import { CDC_SAFE_WATER, FM_21_76 } from "./water-words";

// The names other files know this one by, now kept beside the sections.
export type { BookInputs } from "./sections/context";
export { bookMapPlaces } from "./sections/context";
export { bookRepeaterGroups, REPEATER_KEY } from "./sections/repeaters";

export interface MadeBook {
  /** The document, for `renderPdf`. */
  document: TDocumentDefinitions;
  sections: BookSectionId[];
  /** Each numbered part, in order, with the id its first page is found by. */
  contents: Array<{ number: number; label: string; id: string }>;
  /** A few lines a section, for the next book to compare itself with. */
  summary: Record<string, string[]>;
}

/** The number for the emergency services where home is: the household's answer, or the published one for home's country. */
export function emergencyNumberFor(answers: BookAnswers, country: string | null, plans: EmergencyPlanResponse[]): string {
  if (answers.emergencyNumber.trim()) return answers.emergencyNumber.trim();
  const published = country ? EMERGENCY_NUMBERS.find((entry) => entry.regions.includes(country)) : undefined;
  return published?.number ?? plans[0]?.plan.emergencyNumber ?? "";
}

// ── Sections ────────────────────────────────────────────────────────────────

function localRisks(c: Context): Section {
  const subtitle = "Flood zones at home where a layer is held, and the climate's extremes.";
  if (!c.facts.home) return { subtitle, content: [para(c.noHome)] };
  const content: Content[] = [];
  const summary: string[] = [];
  content.push(heading("Flood zones"));
  if (c.facts.floodZones === null)
    content.push(
      note(
        "No flood zone layer is held. Outpost's flood zones are the Environment Agency's, for England only; elsewhere your national or local authority publishes flood maps.",
      ),
    );
  else if (c.facts.floodZones.length === 0) content.push(para(`Home is in none of the flood zones held. ${FLOOD_ZONE_WORDS.caveat}`));
  else {
    content.push(
      callout("warn", "Home is in a flood zone", [
        bullets(c.facts.floodZones.map((zone) => `**${zone.kindLabel}:** ${zone.name}`)),
        bullets([FLOOD_ZONE_WORDS.zone3, FLOOD_ZONE_WORDS.zone2]),
        note(`${FLOOD_ZONE_WORDS.caveat} ${FLOOD_ZONE_WORDS.notForecast} ${FLOOD_ZONE_WORDS.attribution}`),
      ]),
    );
    summary.push(...c.facts.floodZones.map((zone) => zone.kindLabel));
  }
  content.push(heading("The climate at home"));
  const climate = c.facts.climate;
  if (!climate)
    content.push(
      note(
        "Outpost holds no climate averages for home. Fetch them under Weather and hazards › Climate (it needs the internet once), and make the book again.",
      ),
    );
  else {
    c.used.nasa = true;
    const months = climate.months;
    const pick = (value: (month: (typeof months)[number]) => number | null, most: boolean) => {
      let best: { index: number; value: number } | null = null;
      months.forEach((month, index) => {
        const figure = value(month);
        if (figure === null) return;
        if (!best || (most ? figure > best.value : figure < best.value)) best = { index, value: figure };
      });
      return best as { index: number; value: number } | null;
    };
    const coldest = pick((month) => month.meanC, false);
    const warmest = pick((month) => month.meanC, true);
    const wettest = pick((month) => month.precipMmMonth, true);
    const windiest = pick((month) => month.windMs, true);
    const rows: string[][] = [];
    if (coldest) rows.push(["Coldest month", MONTH_NAMES[coldest.index]!, `${coldest.value.toFixed(1)} °C on average`]);
    if (warmest) rows.push(["Warmest month", MONTH_NAMES[warmest.index]!, `${warmest.value.toFixed(1)} °C on average`]);
    if (wettest) rows.push(["Wettest month", MONTH_NAMES[wettest.index]!, `${Math.round(wettest.value)} mm of rain`]);
    if (windiest) rows.push(["Windiest month", MONTH_NAMES[windiest.index]!, `${windiest.value.toFixed(1)} m/s at 10 m on average`]);
    content.push(
      dataTable(["", "Month", "Average"], rows, { bold: [0] }),
      note(
        `Monthly averages over ${climate.period}, from NASA POWER, for ${climate.placeName}, fetched ${formatLongDate(new Date(climate.fetchedAt))}. An average month hides its worst days: a cold snap or a heatwave goes well past these.`,
      ),
    );
    summary.push(...rows.map((row) => `${row[0]}: ${row[1]}`));
  }
  c.summary["local-risks"] = summary;
  return { subtitle, content };
}

function childCards(c: Context): Section {
  const subtitle = "A card for each child to carry. Cut along the broken line.";
  const content: Content[] = [];
  const children = c.answers.people
    .filter((person) => person.childCard)
    .map((person) => c.household?.members.find((member) => member.id === person.memberId))
    .filter((member): member is NonNullable<typeof member> => !!member);
  const teach = steps(["shelter-at-home.before.6"], c.used);
  content.push(para(`${teach.join(" ")} Cut each card out, talk it through, and keep it in a coat or bag.`));
  if (children.length === 0) {
    content.push(note("No one was given a card in the questions (People and pets: “A card of their own”)."));
    c.summary.children = [];
    return { subtitle, content };
  }
  const meet = c.answers.meetingPoints
    .map((point) => ({ point, marker: c.markers.find((marker) => marker.id === point.markerId) }))
    .filter((entry) => entry.marker);
  const grownUps = c.emergencyContacts
    .filter((contact) => contact.phones[0])
    .slice(0, 3)
    .map((contact) => `${contact.displayName}: ${contact.phones[0]!.value}`);
  const cards = children.map((child) => {
    const lines: Content[] = [
      `My name is ${child.name}.`,
      ...(c.which?.kind === "portable"
        ? [`I am travelling with ${c.which.name}.`]
        : c.facts.home
          ? [`I live at ${c.facts.home.name}.`]
          : []),
      {
        text: [
          `If I am lost or someone is hurt, I call `,
          { text: c.number || "the emergency number", bold: true, color: PRINT_COLOURS.act },
          ".",
        ],
        fontSize: 10.5,
        margin: [0, 0, 0, 3],
      },
      ...(grownUps.length > 0 ? [{ text: "My grown-ups:", bold: true, fontSize: 10.5, margin: [0, 2, 0, 1] } as Content, ...grownUps] : []),
      ...meet.map((entry) => `${entry.point.role === "near" ? "We meet at" : "Or we meet at"}: ${entry.marker!.name}`),
    ];
    return card(lines, c.half - 24);
  });
  for (let index = 0; index < cards.length; index += 2)
    content.push(twoColumns([cards[index]!], cards[index + 1] ? [cards[index + 1]!] : []));
  c.summary.children = children.map((child) => child.name);
  return { subtitle, content };
}

function sourcesSection(c: Context): Section {
  const content: Content[] = [];
  const plan = [...c.used.plan].map((id) => sourceById(id)).filter((source): source is PlanSource => !!source);
  if (plan.length > 0) {
    content.push(label("Official guidance"));
    content.push(
      bullets(
        plan.map((source) =>
          breakLong(`${source.publisher}, “${source.title}”, ${source.url}. ${source.pageDate}; read ${source.checked}.`),
        ),
      ),
    );
    for (const source of plan) {
      const attribution = termsOf(source)?.attribution;
      if (attribution) c.attributions.add(attribution);
    }
  }
  if (c.used.nhs.size > 0 || c.used.fema) {
    content.push(label("First aid"));
    content.push(
      bullets([
        ...FIRST_AID_PAGES.filter((page) => c.used.nhs.has(page.id)).map((page) =>
          breakLong(`NHS website, “${page.title}”, ${page.url}. Page last reviewed ${page.reviewed}; read ${NHS_READ}.`),
        ),
        ...(c.used.fema
          ? [breakLong(`${RECOVERY_POSITION.title}, ${RECOVERY_POSITION.url}; read ${RECOVERY_POSITION.read}. ${RECOVERY_POSITION.terms}`)]
          : []),
      ]),
    );
    if (c.used.nhs.size > 0) content.push(note(`${NHS_CREDIT} Lines are quoted unchanged.`));
  }
  if (c.used.cdc) content.push(bullets([breakLong(`${CDC_HYGIENE.title}, ${CDC_HYGIENE.url}; read ${CDC_HYGIENE.read}.`)]));
  if (c.used.water) {
    content.push(label("Water"));
    content.push(
      bullets([
        ...Object.values(WATER_SOURCES)
          .filter((source): source is { name: string; url: string; read: string } => "url" in source && "read" in source)
          .map((source) => breakLong(`${source.name}, ${source.url}; read ${source.read}.`)),
        breakLong(
          `${CDC_SAFE_WATER.name}, ${CDC_SAFE_WATER.url}; read ${CDC_SAFE_WATER.read}. Source: CDC; the CDC does not endorse this book.`,
        ),
        breakLong(`${FM_21_76.name}, a US federal work with no copyright, read from a reprint, ${FM_21_76.url}; read ${FM_21_76.read}.`),
      ]),
    );
  }
  const figures: string[] = [];
  if (c.used.tobler)
    figures.push(
      "Walking pace: W. Tobler, “Three presentations on geographical analysis and modeling”, NCGIA Technical Report 93-1 (1993), the hiking function W = 6 exp(-3.5 |S + 0.05|) km/h.",
    );
  if (c.used.nasa)
    figures.push(
      "Climate and the wind's direction: The data was obtained from National Aeronautics and Space Administration (NASA) Langley Research Center's Prediction Of Worldwide Energy Resources (POWER) project funded through the NASA Earth Science Division.",
    );
  if (c.used.layers.size > 0)
    figures.push(
      `Places near home: the reference layers installed on this Outpost (${[...c.used.layers]
        .map((id) => REFERENCE_LAYER_INFO[id]?.label)
        .filter(Boolean)
        .join(
          ", ",
        )}); each layer's publisher and licence is listed under Maps › Layers. OpenStreetMap data © OpenStreetMap contributors, Open Database Licence.`,
    );
  figures.push(`Energy needs: ${c.household ? energyTableSource(energyTableOf(c.household)) : FNNE_SOURCE}, as Supplies uses them.`);
  if (c.used.radio.size > 0)
    figures.push(
      `Radio plans: worked out on this Outpost with ${[...c.used.radio].join(", ")}, as each plan's own paper says. The rule that picks the bands is printed under Radio › Plans.`,
    );
  figures.push("The drawings are Outpost's own, each of the words printed beside it.");
  content.push(label("Figures, places and drawings"), bullets(figures));
  if (c.attributions.size > 0) content.push(label("Licences"), bullets([...c.attributions]));
  content.push(
    note(
      "The typeface is Atkinson Hyperlegible Next, by the Braille Institute of America, under the SIL Open Font License; letters it lacks are set in Noto Sans, by the Noto Project Authors, under the same licence.",
    ),
  );
  return {
    subtitle: "Where every piece of advice in this book comes from, with the date it was read. Pages change: these are as they stood then.",
    content,
  };
}

// ── The book ────────────────────────────────────────────────────────────────

const SECTION_MAKERS: Record<Exclude<BookSectionId, "notes">, (c: Context) => Section> = {
  "first-minutes": firstMinutes,
  people,
  "keeping-in-touch": keepingInTouch,
  "first-aid": firstAid,
  "help-near-home": helpNearHome,
  "keep-away": keepAway,
  situations,
  water,
  "food-hygiene": foodHygiene,
  "warmth-radio": warmthRadio,
  "radio-plans": radioPlans,
  journeys,
  checklists,
  "local-risks": localRisks,
  children: childCards,
  "fridge-sheets": fridgeSheets,
  places,
  frequencies,
  supplies,
  "grab-cards": grabCards,
};

function frontContent(c: Context): Content[] {
  const changes = bookChanges(c.previous?.summary ?? null, c.summary);
  const changed: Content[] = !c.previous
    ? [para("This is the first book made. The next one will say what changed since.", 0)]
    : changes.length === 0
      ? [para("Nothing the book compares has changed. Replace the old copy anyway: this one is dated.", 0)]
      : [
          bullets(
            changes
              .slice(0, 14)
              .map((change) =>
                [
                  `**${bookSectionLabel(change.section)}:**`,
                  change.added.length > 0
                    ? `new ${change.added.slice(0, 4).join("; ")}${change.added.length > 4 ? ` and ${change.added.length - 4} more` : ""}.`
                    : "",
                  change.removed.length > 0
                    ? `gone ${change.removed.slice(0, 4).join("; ")}${change.removed.length > 4 ? ` and ${change.removed.length - 4} more` : ""}.`
                    : "",
                ]
                  .filter(Boolean)
                  .join(" "),
              ),
          ),
        ];
  return [
    twoColumns(
      [
        callout(
          "know",
          c.previous ? `Changed since the book of ${formatLongDate(new Date(c.previous.madeAt))}` : "The first book",
          changed,
        ),
        callout("know", "Keep it where you can find it", stepList(steps(["shelter-at-home.before.1", "shelter-at-home.before.2"], c.used))),
      ],
      [
        callout("warn", "What this book cannot know", [
          bullets([
            "Whether a place listed is open, stocked or still there: it is what the reference layers held.",
            "The roads: each journey is a straight line, and the way on the ground is longer.",
            "What your emergency services will say on the day. Follow them, and official warnings, over anything here.",
            "Anything that changed after it was made. Make it again when the household, its plans or its places change.",
            "Medical advice of its own: it quotes the NHS website and FEMA, records what you typed, and checks no dose.",
            ...(c.country !== "GB"
              ? ["Much of the official guidance in it is the UK government's, the guidance Outpost holds. Your own country's may differ."]
              : []),
          ]),
        ]),
      ],
    ),
  ];
}

function contentsPage(_c: Context, entries: Array<{ number: number; label: string; id: string; about?: string }>): Content[] {
  return [{ text: "Contents", fontSize: 19, bold: true, margin: [0, 0, 0, 10] } as Content, contentsTable(entries)];
}

/** How home is named in a sentence, by the kind of household. */
function homeWordsOf(inputs: BookInputs): string {
  const home = inputs.facts.home;
  if (!home) return "home";
  if (inputs.which?.kind !== "portable") return home.name;
  const words = whereWasWords(inputs.which.name, { name: home.name, at: home.at ?? null });
  return words.charAt(0).toLowerCase() + words.slice(1);
}

/** What the book says when there is no home to measure from. */
function noHomeOf(which: BookInputs["which"] | null): string {
  if (which?.kind === "portable")
    return `Where ${which.name} is has not been set. Set it on the household's page under Preparedness › Households, and make the book again.`;
  if (which?.several)
    return `${which.name} has no home place. Choose one on the household's page under Preparedness › Households, and make the book again.`;
  return NO_HOME_PLACE;
}

/**
 * The cover's lines for a household that moves: where it was when the position was last
 * set and how old that was when the book was made, then its people and its kit. Never an
 * address: by the time the book is read the household may be somewhere else.
 */
function portableFacts(inputs: BookInputs): Array<[string, string]> {
  const which = inputs.which!;
  const home = inputs.facts.home;
  const lines: Array<[string, string]> = [];
  if (home) {
    const age = home.at == null ? null : ageWords(Math.max(0, inputs.made.getTime() - home.at));
    lines.push([
      "Last position",
      `**${whereWasWords(which.name, { name: home.name, at: home.at ?? null })}**\n${at4(home.lat, home.lon)}${age ? `\nSet ${age} before this book was made. It moves: this is not an address.` : ""}`,
    ]);
  } else lines.push(["Last position", "Not set when this book was made."]);
  const people = inputs.travel?.people ?? [];
  if (people.length > 0) lines.push(["People", people.join(", ")]);
  if (inputs.travel?.kit) lines.push(["Kit", inputs.travel.kit]);
  return lines;
}

/** The whole book. */
export function makeBook(inputs: BookInputs): MadeBook {
  const country = inputs.facts.home?.country ?? null;
  const paper = inputs.answers.paper;
  const measure = measureOf(paper);
  const c: Context = {
    ...inputs,
    number: emergencyNumberFor(inputs.answers, country, inputs.plans),
    country,
    used: new Used(),
    summary: {},
    attributions: new Set(),
    measure,
    half: (measure - PRINT_SPACE.gutter) / 2,
    homeWords: homeWordsOf(inputs),
    noHome: noHomeOf(inputs.which ?? null),
  };
  const which = inputs.which ?? null;
  // With several households the book names the one it is for, as typed in the questions or as the household is called.
  const typed = inputs.answers.householdName.trim();
  const name = typed || (which?.several ? which.name : "");
  const alsoNamed = which?.several && typed && typed.toLocaleLowerCase() !== which.name.toLocaleLowerCase() ? which.name : null;
  const parts: PrintPart[] = [];
  const entries: Array<{ number: number; label: string; id: string; about?: string }> = [];
  const sections: BookSectionId[] = [];
  const numbered = (id: string, title: string, about: string, made: Section) => {
    const number = entries.length + 1;
    entries.push({ number, label: title, id: `section-${id}`, about });
    const across = made.orientation === "landscape";
    // Laid across, with narrower margins, so that two A6 cards fit side by side.
    const margins: [number, number, number, number] = [30, 34, 30, 40];
    const width = across ? PRINT_PAPERS[paper].height - margins[0] - margins[2] : measure;
    parts.push({
      kind: "section",
      running: `${number} · ${title}`,
      content: [sectionHeader({ number, title, subtitle: made.subtitle, id: `section-${id}` }, width), ...made.content],
      ...(across ? { orientation: "landscape" as const, margins } : {}),
    });
  };
  for (const section of BOOK_SECTIONS) {
    if (!inputs.answers.sections.includes(section.id) || section.id === "notes") continue;
    numbered(section.id, section.label, section.about, SECTION_MAKERS[section.id](c));
    sections.push(section.id);
  }
  numbered("sources", "Sources", "Every source, with the date it was read.", sourcesSection(c));
  if (inputs.answers.sections.includes("notes") && inputs.answers.notesPages > 0) {
    sections.push("notes");
    const height = PRINT_PAPERS[paper].height - PRINT_MARGINS[1] - PRINT_MARGINS[3] - 60;
    const pages = Array.from({ length: inputs.answers.notesPages }, (_, index) => [
      ...(index > 0 ? [{ text: "", pageBreak: "before" } as Content] : []),
      ...notesPage(measure, height),
    ]);
    entries.push({ number: entries.length + 1, label: "Pages for notes", id: "section-notes" });
    parts.push({
      kind: "plain",
      content: [{ text: "", id: "section-notes" } as Content, ...pages.flat()],
    });
  }

  const title = name ? `${name}: household book${alsoNamed ? ` (${alsoNamed})` : ""}` : "Our household book";
  const made = formatLongDate(inputs.made);
  const home = inputs.facts.home;
  // A small map of where home is, from the map of home and the meeting points when one was drawn.
  const placesBlock = inputs.placesMap?.block;
  const locator =
    placesBlock && placesBlock.kind === "drawing"
      ? {
          svg: sheetItemsToSvg(
            placesBlock.draw(0, 0, measure).filter((item) => item.kind !== "text"),
            { x: 0, y: 0, width: measure, height: placesBlock.height },
            new Map(
              [...(inputs.placesMap?.pictures ?? new Map())].map(([id, picture]) => [
                id,
                `data:image/jpeg;base64,${base64Of(picture.jpeg)}`,
              ]),
            ),
          ),
          caption: "Home and the meeting points. The full map is under Home and meeting points.",
        }
      : undefined;
  const moving = which?.kind === "portable";
  const coverPage = bookCover({
    kicker: alsoNamed ? `Household book · ${alsoNamed}` : "Household book",
    title: name || "Our household",
    subtitle: `Made on ${made} from what Outpost held then.`,
    call: {
      label: "In an emergency, call",
      number: c.number || "not given",
      note: inputs.answers.sections.includes("first-minutes") ? "Then turn to section 1, The first few minutes." : undefined,
    },
    facts: [
      ...(moving ? portableFacts(inputs) : []),
      ...(home && !moving
        ? ([
            [
              "Home",
              `**${home.name}**\n${at4(home.lat, home.lon)}${toMaidenhead(home.lat, home.lon, 6) ? `  ·  ${toMaidenhead(home.lat, home.lon, 6)}` : ""}`,
            ],
          ] as Array<[string, string]>)
        : []),
      ["Made", made],
      ["In it", `${entries.length} sections; contents overleaf`],
    ],
    art: contourArt(PRINT_PAPERS[paper].width, COVER_BAND, { seed: seedOf(name || "household"), colour: "#5f98a2" }).svg,
    locator,
    footnote: "Our household's own book, made in advance. In a real emergency, follow the emergency services and official warnings.",
    paper,
  });
  const front: PrintPart[] = [
    { kind: "cover", content: coverPage.content, background: coverPage.background },
    { kind: "plain", content: [...contentsPage(c, entries), ...frontContent(c)] },
  ];
  const document = printDocument({
    paper,
    title,
    subject: "Household book made in Outpost",
    made: inputs.made,
    footerName: title,
    footerRight: `Made ${made}`,
    parts: [...front, ...parts],
  });
  return {
    document,
    sections,
    contents: entries.map(({ number, label: words, id }) => ({ number, label: words, id })),
    summary: c.summary,
  };
}
