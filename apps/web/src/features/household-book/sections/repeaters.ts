/** The household book: the repeaters near each place it covers, the part of “Radio frequencies” that lists and draws them. */
import { bookPlanIds, compassPoint, licenceLine, metresWords, modeName, NO_RADIO_LICENCE, type RepeaterDto } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { paperHomePlace } from "@/features/household-papers/paper-household";
import { dataTable, figure, heading, label, licenceStatus, type NoteList, note, PRINT_TYPE, para, rich } from "@/lib/print-kit";
import { formatLongDate } from "@/lib/utils";
import { type RepeaterExample, repeaterHowDrawing } from "../book-figures";
import {
  type BookRepeaterRange,
  type ChosenRepeater,
  chooseRepeaters,
  horizonRange,
  placeLabel,
  type RepeaterGroup,
  repeaterLocations,
  repeaterMapGroups,
  SEARCH_WORDS,
  surroundingsSentence,
} from "../book-repeaters";
import { repeaterFigure } from "../repeater-figure";
import { type BookInputs, bookMapPlaces, type Context } from "./context";

/** The places the book lists repeaters round, and the repeaters chosen for each. */
export function bookRepeaterGroups(
  inputs: Pick<BookInputs, "answers" | "markers" | "plans" | "facts" | "which" | "repeaters">,
): RepeaterGroup[] {
  const included = new Set(
    bookPlanIds(
      inputs.answers,
      inputs.plans.map((each) => each.plan),
    ),
  );
  const first = paperHomePlace(inputs.which ?? null, inputs.facts.home);
  const locations = repeaterLocations({
    answers: inputs.answers,
    markers: inputs.markers,
    mapped: bookMapPlaces(
      inputs.answers,
      inputs.markers,
      inputs.plans.filter((each) => included.has(each.plan.id)),
      first,
    ).mapped,
    first,
    journeys: inputs.facts.journeys,
  });
  return chooseRepeaters(locations, inputs.repeaters ?? []);
}

const mhz = (hz: number) => (hz / 1e6).toFixed(4);

/** The input, with the shift from the output: "145.1250 (−0.6)". */
function inputCell(repeater: RepeaterDto): string {
  if (repeater.inputHz === null) return "";
  if (repeater.inputHz === repeater.outputHz) return "Simplex";
  const shift = (repeater.inputHz - repeater.outputHz) / 1e6;
  return `${mhz(repeater.inputHz)} (${shift > 0 ? "+" : "−"}${formatDecimalShift(Math.abs(shift))})`;
}

const formatDecimalShift = (value: number) => String(Number(value.toFixed(4)));

/** A repeater's figures as the drawing of how one works writes them. */
const repeaterExample = (repeater: RepeaterDto): RepeaterExample => ({
  callsign: repeater.callsign,
  output: `${mhz(repeater.outputHz)} MHz`,
  input: `${mhz(repeater.inputHz ?? repeater.outputHz)} MHz`,
  tone: repeater.ctcssHz ? `the tone ${repeater.ctcssHz} Hz` : repeater.dcsCode ? `DCS ${repeater.dcsCode}` : null,
});

/** The likely range as the table says it: marked by what it was worked out from, and "at least" where the terrain stops first. */
function likelyRange(range: BookRepeaterRange): string {
  if (range.basis !== "terrain") return metresWords(range.meters);
  const mark = range.radio ? " (reach)" : " (in sight)";
  return range.atLeast
    ? `at least ${metresWords(range.meters)}${mark}, where the terrain held runs out`
    : `${metresWords(range.meters)}${mark}`;
}

function repeaterRow(c: Context, each: ChosenRepeater, journey: boolean): string[] {
  const { repeater } = each;
  const range = c.repeaterRanges?.[repeater.id] ?? horizonRange(repeater);
  const where = journey
    ? `${metresWords(each.distanceMeters)} ${compassPoint(each.bearingDegrees)} of the line, ${metresWords(each.alongMeters ?? 0)} along`
    : `${metresWords(each.distanceMeters)} ${compassPoint(each.bearingDegrees)}`;
  return [
    `**${repeater.callsign}**`,
    mhz(repeater.outputHz),
    inputCell(repeater),
    repeater.ctcssHz ? `${repeater.ctcssHz} Hz` : repeater.dcsCode ? `DCS ${repeater.dcsCode}` : "None listed",
    repeater.modes.length > 0 ? repeater.modes.map(modeName).join(", ") : "FM",
    repeater.place,
    where,
    likelyRange(range),
  ];
}

/** What a repeater table's columns mean, printed under the first. */
export const REPEATER_KEY =
  "**Output:** the frequency you listen on (the repeater transmits, your radio receives). **Input:** the frequency you transmit on (your radio sends, the repeater listens). **Shift:** input minus output. **Tone (CTCSS):** the sub-audible tone your radio must send to open the repeater; DCS is a digital code used the same way. **Likely range:** how far out, typically, a handheld at head height should get into the repeater: marked (reach), from the terrain installed and a typical 2 m or 70 cm handheld's signal; (in sight), line of sight over the terrain only, for a band no handheld is modelled for; unmarked, the radio horizon over flat ground, where no terrain is installed.";

/** Repeaters round every place, grouped by place, with a map of each; the lists they came from and their dates. */
export function repeaterContent(c: Context, notes: NoteList, summary: string[]): Content[] {
  const content: Content[] = [label("Repeaters near our places")];
  const groups = bookRepeaterGroups(c);
  if (groups.length === 0) return [...content, note(c.noHome)];
  if (c.repeaters === null) return [...content, note("Outpost's repeater list could not be read when the book was made.")];
  if (groups.every((group) => group.chosen.length === 0))
    return [
      ...content,
      note("No repeater in Outpost's repeater list is near any of the book's places. Bring a list in under Radio › Repeaters."),
    ];
  const cited = notes.cite(licenceLine("listen-and-transmit", NO_RADIO_LICENCE)?.text ?? "");
  content.push(
    para(`The nearest useful repeaters round each place in this book, each listed once, under the first place it is near. ${SEARCH_WORDS}`),
    {
      columns: [
        { text: "Talking on any of them:", fontSize: PRINT_TYPE.small, width: "auto", margin: [0, 1, 4, 0] },
        licenceStatus("licence", [cited]),
      ],
      margin: [0, 0, 0, 4],
    } as Content,
  );
  let keyed = false;
  // What the tables' reaches promise and where their surroundings came from, said once with the key.
  const listed = groups.flatMap((group) => group.chosen.map((each) => c.repeaterRanges?.[each.repeater.id] ?? horizonRange(each.repeater)));
  const among = surroundingsSentence(
    listed,
    listed.some((range) => !range.radio),
  );
  for (const group of groups) {
    const journey = Boolean(group.location.to);
    const title = placeLabel(group.location);
    content.push(heading(title));
    if (group.chosen.length > 0) {
      content.push(
        dataTable(
          ["Callsign", "Output", "Input (shift)", "Tone", "Mode", "Where", journey ? "From the line" : "From here", "Likely range"],
          group.chosen.map((each) => repeaterRow(c, each, journey)),
          { right: [1, 2] },
        ),
      );
      // What the columns mean, once, under the first table, and the same drawn, with a repeater of the table's own.
      if (!keyed) {
        content.push({
          text: rich(among ? `${REPEATER_KEY} ${among}` : REPEATER_KEY) as never,
          fontSize: PRINT_TYPE.small,
          margin: [0, 0, 0, 6],
        } as Content);
        const shown = group.chosen.find((each) => each.repeater.inputHz !== null && each.repeater.inputHz !== each.repeater.outputHz);
        content.push(
          figure(repeaterHowDrawing(c.measure, shown ? repeaterExample(shown.repeater) : null).svg, {
            title: "How a repeater works",
            width: c.measure,
            caption: `The key above, drawn${shown ? `, with ${shown.repeater.callsign} from the table` : ""}. Two radios out of reach of each other can each reach a repeater on high ground: it hears one on the input and sends it out again on the output, where the other listens. Set both frequencies, and the tone, in your radio.`,
          }),
        );
      }
      keyed = true;
    }
    if (group.also.length > 0) {
      // Grouped by the place each is listed under: "Also near: GB3AA 4 km N, GB3BB 7 km E (listed under Home)."
      const under = [...new Set(group.also.map((each) => each.listedUnder))];
      const runs = under.map(
        (place) =>
          `${group.also
            .filter((each) => each.listedUnder === place)
            .map(
              (each) =>
                `${each.repeater.callsign} ${metresWords(each.distanceMeters)} ${compassPoint(each.bearingDegrees)}${journey ? ` of the line, ${metresWords(each.alongMeters ?? 0)} along` : ""}`,
            )
            .join(", ")} (listed under ${place})`,
      );
      content.push(note(`${group.chosen.length > 0 ? "Also near" : "Near"}: ${runs.join("; ")}.`));
    }
    if (group.chosen.length === 0 && group.also.length === 0) content.push(note("No repeater in the list is near it."));
    summary.push(...group.chosen.map((each) => `Repeater: ${each.repeater.callsign}`));
  }
  // Where the repeaters come from, and how old the list is.
  const used = new Set(groups.flatMap((group) => group.chosen.map((each) => each.repeater.listId)));
  const lists = (c.repeaterLists ?? []).filter((list) => used.has(list.id));
  const from = [
    ...lists.map((list) => `${list.name}${list.source ? ` (${list.source})` : ""}, data of ${formatLongDate(new Date(list.dataDate))}`),
    ...(used.has(null) ? ["entries made by hand on this Outpost"] : []),
  ];
  content.push(
    note(
      `Amateur radio repeaters from Outpost's repeater list${from.length > 0 ? `: ${from.join("; ")}` : ""}. A list says what was listed on its date, not what is on the air now.`,
    ),
  );
  for (const group of repeaterMapGroups(groups, c.answers.repeaterMapMost ?? null))
    content.push(
      repeaterFigure({
        group,
        locations: groups.map((each) => each.location),
        ranges: c.repeaterRanges ?? {},
        map: c.repeaterMaps?.[group.location.key] ?? null,
        missing: c.repeaterMapsMissing ?? null,
        measure: c.measure,
      }),
    );
  return content;
}
