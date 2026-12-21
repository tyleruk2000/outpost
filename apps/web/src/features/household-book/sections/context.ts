/**
 * What the household book's sections share: what the book is made from (`BookInputs`),
 * what a section is handed (`Context`) and gives back (`Section`), the record of the
 * sources used, and the few helpers more than one section calls. Each section is a file
 * beside this one; `../book.ts` puts them together.
 */
import {
  type BookAnswers,
  type BookFacts,
  type BookMade,
  type BookPlaceGroup,
  bookPlanIds,
  bookRadioPlanIds,
  type CommsResponse,
  type ContactDto,
  compassPoint,
  type EmergencyPlanResponse,
  type FrequencyEntry,
  formatDecimal,
  type Household,
  type MarkerDto,
  memberNeeds,
  metresWords,
  placeName,
  REFERENCE_LAYER_INFO,
  type ReferenceLayerId,
  type RepeaterDto,
  type RepeaterListDto,
  type ResolvedContact,
  type ShoppingSuggestion,
  type SuppliesResponse,
  type SupplyOutlook,
  templateById,
  templateStep,
  withinDegrees,
} from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { binderPlaces } from "@/features/household-papers/binder-places";
import type { GrabHousehold, GrabPerson } from "@/features/household-papers/grab-cards";
import type { PaperPerson } from "@/features/household-papers/household-data";
import type { OpenedSheet } from "@/features/household-papers/medical-crypto";
import type { ContactsNow } from "@/features/household-papers/medical-words";
import type { PaperHousehold } from "@/features/household-papers/paper-household";
import type { PdfPicture } from "@/features/maps/print/pdf";
import { blocksToContent, dataTable, note } from "@/features/print-kit";
import type { Block } from "@/features/propagation/plans/document";
import type { BookRadioPlan } from "../book-radio";
import type { BookRepeaterRange } from "../book-repeaters";
import type { BookJourneyMap } from "../journey-map";
import type { BookRepeaterMap } from "../repeater-figure";

export interface BookInputs {
  answers: BookAnswers;
  facts: BookFacts;
  household: Household | null;
  outlook: SupplyOutlook | null;
  /** What Supplies would buy to reach the days wanted. */
  missing: ShoppingSuggestion[];
  people: PaperPerson[];
  opened: ReadonlyMap<string, OpenedSheet>;
  /** The contacts the medical sheets link to, as they are now. */
  medicalContacts: ContactsNow;
  plans: EmergencyPlanResponse[];
  emergencyContacts: ContactDto[];
  comms: CommsResponse | null;
  markers: MarkerDto[];
  /** The contacts the places the household would go to link to. */
  destinationContacts: Record<string, ResolvedContact | null | undefined>;
  entries: readonly FrequencyEntry[];
  /** When the book is made: printed on it. */
  made: Date;
  today: string;
  previous: BookMade | null;
  /** What is kept, from Supplies. */
  supplies: SuppliesResponse | null;
  /** Each person's grab card and what every card carries; null when not worked out. */
  grab: { people: GrabPerson[]; household: GrabHousehold } | null;
  /**
   * Repeaters from Outpost's list round every place the book covers (`repeaterQueries`), in any order: the book
   * chooses from them (`chooseRepeaters`). Null when the list could not be read.
   */
  repeaters: RepeaterDto[] | null;
  /** The lists the repeaters came from, for their names and dates. */
  repeaterLists?: RepeaterListDto[];
  /** Each chosen repeater's likely range by its id, from the terrain installed; one not here is drawn at its radio horizon. */
  repeaterRanges?: Record<string, BookRepeaterRange>;
  /** The offline map under each place's repeaters, by the place's key; one not here is drawn on a plain grid. */
  repeaterMaps?: Record<string, BookRepeaterMap>;
  /** Why no offline map is under the repeaters' maps, when none could be drawn. */
  repeaterMapsMissing?: string | null;
  /** The offline map under each journey, by its place's id, drawn before the book is made; one not here keeps the drawing of its line. */
  journeyMaps?: Record<string, BookJourneyMap>;
  /** Why a journey has no map under it, by its place's id: said on its page. */
  journeyMapsMissing?: Record<string, string>;
  /** The map of home and the meeting points, drawn from the offline map before the book is made; absent, there is none. */
  placesMap?: { block: Block; pictures: ReadonlyMap<string, PdfPicture>; missing?: string | null } | null;
  /** The radio plans under Radio › Plans (everyone's), each with its kept matrix; the answers choose which go in. Absent: none. */
  radioPlans?: BookRadioPlan[];
  /** The time zone the radio plans' local times are given in; the device's when absent. */
  timeZone?: string;
  /** The household the book is for: named on the cover and in the footer when there are several. Absent: the only one. */
  which?: Pick<PaperHousehold, "name" | "kind" | "several"> | null;
  /** A portable household's people and kit, printed on the cover in place of an address. */
  travel?: { people: string[]; kit: string | null };
}

export const direction = (degrees: number) => `${compassPoint(degrees)} (${Math.round(degrees) % 360}°)`;

export const at4 = (lat: number, lon: number) => formatDecimal(lat, lon, 4);

/** The words of official sources a section used, so that the sources page lists them and the credits go with them. */
export class Used {
  plan = new Set<string>();
  nhs = new Set<string>();
  cdc = false;
  water = false;
  nasa = false;
  tobler = false;
  fema = false;
  /** The engines the radio plans in the book were worked out with. */
  radio = new Set<string>();
  layers = new Set<ReferenceLayerId>();
}

/** A template's lines, by id, as the book prints them; each one's source is noted as used. */
export function steps(ids: string[], used: Used): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const found = templateStep(id);
    if (!found) continue;
    used.plan.add(found.step.source);
    out.push(found.step.text);
  }
  return out;
}

export function supplyLines(
  ids: string[],
  used: Used,
): Array<{ name: string; quantity: number | null; unit: string; perPerson: boolean; perDay: boolean }> {
  const out = [];
  for (const template of ["shelter-at-home", "power-cut", "evacuate", "flooding", "cold", "heat", "comms-failure"]) {
    for (const supply of templateById(template)?.supplies ?? []) {
      if (!ids.includes(supply.id)) continue;
      used.plan.add(supply.source);
      out.push(supply);
    }
  }
  return out;
}

export interface Context extends BookInputs {
  number: string;
  country: string | null;
  used: Used;
  summary: Record<string, string[]>;
  /** The licence statements the words used need, once each. */
  attributions: Set<string>;
  /** The width of the page's text, and of one of two columns. */
  measure: number;
  half: number;
  /** How home is named in a sentence: "Cottage", or "where The van was on 20 November 2026" for a household that moves. */
  homeWords: string;
  /** What to say when there is no home to measure from. */
  noHome: string;
}

export interface Section {
  /** The grey line under the section's title. */
  subtitle: string;
  content: Content[];
  /** Laid across the page: A6 grab cards, two to a sheet. */
  orientation?: "landscape";
}

/**
 * A web address longer than a line has nowhere to break, and runs off the page: it is
 * broken after a slash, with a space, so that it wraps. The reader types it in anyway.
 */
export function breakLong(text: string, longest = 60): string {
  return text.replace(/\S{61,}/g, (word) => {
    if (word.length <= longest) return word;
    let out = "";
    let run = 0;
    for (const character of word) {
      out += character;
      run += 1;
      if (run >= 40 && (character === "/" || character === "-" || character === "_")) {
        out += " ";
        run = 0;
      }
    }
    return out;
  });
}

const wrapLong = (blocks: Block[]): Block[] =>
  blocks.map((block) =>
    block.kind === "para"
      ? { ...block, text: breakLong(block.text) }
      : block.kind === "list"
        ? { ...block, items: block.items.map((item) => breakLong(item)) }
        : block,
  );

/** Blocks from another paper (a medical sheet, the communication plan, the frequencies), in the book's look. */
export const fromBlocks = (c: Context, blocks: Block[], width = c.measure): Content[] => blocksToContent(wrapLong(blocks), width);

/** The note a section ends with when it carries the UK government's words and home is elsewhere. */
export function ukWordsNote(country: string | null, number: string): Content[] {
  if (country === "GB") return [];
  return [
    note(
      `These are the words of UK official guidance, the official guidance Outpost holds. Where they say 999, call ${number || "your emergency number"}${
        country ? ` in ${placeName(country)}` : ""
      }, and follow your own country's emergency services where they say something different.`,
    ),
  ];
}

/**
 * The places on the map of home and the meeting points, numbered as the map numbers them:
 * home, then the meeting points from the questions, then each plan's places once each.
 */
export function bookMapPlaces(
  answers: Pick<BookAnswers, "meetingPoints">,
  markers: MarkerDto[],
  plans: EmergencyPlanResponse[],
  /** Home, or where a portable household was (`paperHomePlace`): the first place. */
  first: { role: string; name: string; lat: number; lon: number } | null,
): ReturnType<typeof binderPlaces> {
  const { mapped, described } = binderPlaces({ plans, home: first });
  const [home, ...fromPlans] = first ? mapped : [undefined, ...mapped];
  const meeting = answers.meetingPoints
    .map((point) => ({ point, marker: markers.find((marker) => marker.id === point.markerId) }))
    .filter((entry) => entry.marker)
    .map((entry) => ({
      number: 0,
      role: entry.point.role === "near" ? "Meet near home" : "Meet outside the area",
      name: entry.marker!.name,
      lat: entry.marker!.lat,
      lon: entry.marker!.lon,
      note: entry.point.note,
    }));
  const seen = new Set<string>();
  const all = [...(home ? [home] : []), ...meeting, ...fromPlans].filter((place): place is NonNullable<typeof place> => {
    if (!place) return false;
    const key = `${place.lat.toFixed(5)},${place.lon.toFixed(5)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { mapped: all.map((place, index) => ({ ...place, number: index + 1 })), described };
}

/** The plans that go in the book, by the answers. */
export const bookPlans = (c: Context) => {
  const included = new Set(
    bookPlanIds(
      c.answers,
      c.plans.map((each) => each.plan),
    ),
  );
  return c.plans.filter((each) => included.has(each.plan.id));
};

/** The radio plans that go in the book, by the answers, with their matrices. */
export const bookRadioPlans = (c: Pick<BookInputs, "answers" | "radioPlans">): BookRadioPlan[] => {
  const all = c.radioPlans ?? [];
  const included = new Set(
    bookRadioPlanIds(
      c.answers,
      all.map((each) => each.plan),
    ),
  );
  return all.filter((each) => included.has(each.plan.id));
};

/**
 * What an emergency plan says about keeping in touch, each part named: its words, the
 * frequency, when, and the radio plan it names, with where that is in the book.
 */
export function planCommsLines(c: Context, own: EmergencyPlanResponse): string[] {
  const comms = own.plan.body.comms;
  const out: string[] = [];
  if (comms.text.trim()) out.push(comms.text.trim());
  if (comms.frequency.trim()) out.push(`**On:** ${comms.frequency.trim()}`);
  if (comms.schedule.trim()) out.push(`**When:** ${comms.schedule.trim()}`);
  const radio = own.resolved.commPlan;
  if (comms.commPlanId && radio === null) out.push("**Radio plan:** one no longer in Outpost");
  else if (radio) {
    const inBook =
      c.answers.sections.includes("radio-plans") && bookRadioPlans(c).some((each) => each.plan.id === radio.id)
        ? "under Radio plans in this book"
        : "in Outpost under Radio › Plans";
    out.push(`**Radio plan:** ${radio.name}, ${inBook}`);
  }
  return out;
}

export function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

export function placesTable(group: BookPlaceGroup, wind: number | null): Content {
  // Most taps and many shelters carry no name on the map: with none named, the list leads with what each is.
  const named = group.places.some((place) => place.name.trim() !== "");
  return dataTable(
    [...(named ? ["Name"] : []), "What", "Distance", "Direction", "Position", ...(wind !== null ? ["Upwind"] : [])],
    group.places.map((place) => [
      ...(named ? [place.name.trim() || "–"] : []),
      place.kindLabel,
      metresWords(place.distanceMeters),
      direction(place.bearingDegrees),
      at4(place.lat, place.lon),
      ...(wind !== null ? [withinDegrees(place.bearingDegrees, wind) ? "**Yes**" : ""] : []),
    ]),
    { bold: [0], right: [named ? 2 : 1] },
  );
}

export function notHeld(group: BookPlaceGroup, country: string | null): string {
  const layer = REFERENCE_LAYER_INFO[group.layer as ReferenceLayerId];
  return `Not held: no ${layer?.label.toLowerCase() ?? group.layer} layer is installed. Add one under Maps › Layers, from a reference pack for ${
    country ? placeName(country) : "where home is"
  } (it needs the internet once), and make the book again.`;
}

/** Each person's and pet's daily water and energy, from Supplies' household. */
export function needs(c: Context) {
  const list = c.household ? memberNeeds(c.household) : [];
  const days = c.answers.days;
  const drinking = list.reduce((total, need) => total + (need.drinking ?? 0), 0);
  const allUses = list.reduce((total, need) => total + (need.allUses ?? 0), 0);
  const kcal = list.reduce((total, need) => total + (need.kind === "person" ? (need.kcal ?? 0) : 0), 0);
  const petKcal = list.reduce((total, need) => total + (need.kind === "pet" ? (need.kcal ?? 0) : 0), 0);
  return { list, days, drinking, allUses, kcal, petKcal };
}
