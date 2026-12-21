/** The household book's section “Radio frequencies”. */
import {
  type FrequencyEntry,
  filterFrequencies,
  formatFrequency,
  licenceLine,
  NO_RADIO_LICENCE,
  placeName,
  type RadioUse,
} from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { usedEntries } from "@/features/household-papers/comms-words";
import {
  callout,
  dataTable,
  type LicenceStatusKind,
  label,
  licenceKey,
  licenceStatus,
  NoteList,
  note,
  PRINT_COLOURS,
  PRINT_TYPE,
  printable,
} from "@/features/print-kit";
import type { Context, Section } from "./context";
import { repeaterContent } from "./repeaters";

/** What each kind of frequency needs, as the radio screens' own licence lines say (`licenceLine`). */
function radioUseOf(entry: FrequencyEntry): RadioUse {
  return entry.kind === "licence-free"
    ? "licence-free"
    : entry.kind === "amateur"
      ? "listen-and-transmit"
      : entry.kind === "distress"
        ? "listen-restricted"
        : "listen";
}

const STATUS_OF: Record<RadioUse, LicenceStatusKind> = {
  "licence-free": "free",
  listen: "listen",
  "listen-restricted": "listen",
  transmit: "licence",
  "listen-and-transmit": "licence",
};

/**
 * A frequency's values, run together: values that share a note are listed together
 * with the note once ("92 to 95 MHz, 103 to 105 MHz: BBC Radio 4 on FM"). A long note goes
 * to the section's notes and is cited by its number.
 */
function frequencyCell(entry: FrequencyEntry, notes: NoteList): Content {
  const groups: Array<{ note: string; values: string[] }> = [];
  for (const frequency of entry.frequencies) {
    const value = [formatFrequency(frequency), frequency.channel ? `ch ${frequency.channel}` : ""].filter(Boolean).join(" ");
    const about = [frequency.power, frequency.hours, frequency.note].filter(Boolean).join(", ");
    const group = groups.find((each) => each.note === about);
    if (group) group.values.push(value);
    else groups.push({ note: about, values: [value] });
  }
  const runs: Content[] = [];
  groups.forEach((group, index) => {
    const values = group.values.length > 8 ? [...group.values.slice(0, 6), `and ${group.values.length - 6} more`] : group.values;
    if (index > 0) runs.push("; ");
    runs.push(values.join(", "));
    if (!group.note) return;
    if (group.note.length <= 28) runs.push(` (${group.note})`);
    else runs.push({ text: `${notes.cite(group.note)}`, sup: true, color: PRINT_COLOURS.muted });
  });
  return { text: runs, fontSize: PRINT_TYPE.table } as Content;
}

/** One row: the name, the frequencies, and whether it needs a licence, with the note that says why. */
function frequencyRow(entry: FrequencyEntry, notes: NoteList, ours: boolean): Content[] {
  const use = radioUseOf(entry);
  const cited = [notes.cite(licenceLine(use, NO_RADIO_LICENCE)?.text ?? ""), ...(entry.listening ? [notes.cite(entry.listening)] : [])];
  return [
    {
      text: [...(ours ? [{ text: "Our plan: ", color: PRINT_COLOURS.act }] : []), { text: printable(entry.name), bold: true }],
      fontSize: PRINT_TYPE.table,
    } as Content,
    frequencyCell(entry, notes),
    licenceStatus(STATUS_OF[use], cited),
  ];
}

export function frequencies(c: Context): Section {
  const content: Content[] = [];
  const summary: string[] = [];
  const notes = new NoteList();
  const head = ["Name", "Frequency", "Licence"];
  const widths = ["30%", "48%", "22%"];
  const planned = c.comms?.plan.updatedAt ? usedEntries(c.comms.plan, c.entries) : [];
  if (planned.length > 0) {
    content.push(
      callout("act", "Our communication plan's channels", [
        dataTable(
          head,
          planned.map((entry) => frequencyRow(entry, notes, true)),
          { widths },
        ),
        note("Marked “Our plan” wherever they appear below."),
      ]),
    );
    summary.push(...planned.map((entry) => `Plan: ${entry.name}`));
  }
  const ours = new Set(planned.map((entry) => entry.id));
  content.push(licenceKey());
  if (!c.country)
    content.push(
      note(
        "Which country home is in is not known (no home is marked, or no reference layers are installed), so only the plan's channels are listed.",
      ),
    );
  else {
    const groups: Array<{ kind: "licence-free" | "emergency" | "distress" | "broadcasters" | "weather"; title: string }> = [
      { kind: "licence-free", title: "Licence-free channels" },
      { kind: "emergency", title: "Emergency broadcasting" },
      { kind: "distress", title: "Distress and calling" },
      { kind: "broadcasters", title: "Broadcasters to listen to" },
      { kind: "weather", title: "Weather" },
    ];
    for (const group of groups) {
      // Broadcasts are the ones the household's own sets can receive, where it named them.
      const listen = group.kind === "broadcasters" || group.kind === "weather";
      const receivers = listen ? c.answers.receivers : [];
      const seen = new Set<string>();
      const entries = (receivers.length > 0 ? receivers : [undefined])
        .flatMap((receiver) => filterFrequencies(c.entries, { kind: group.kind, place: c.country ?? undefined, receiver }))
        .filter((entry) => entry.status !== "closed" && !seen.has(entry.id) && seen.add(entry.id) !== undefined);
      if (entries.length === 0) continue;
      content.push(
        label(group.title),
        dataTable(
          head,
          entries.map((entry) => frequencyRow(entry, notes, ours.has(entry.id))),
          { widths },
        ),
      );
      summary.push(...entries.map((entry) => entry.name));
    }
  }
  content.push(...repeaterContent(c, notes, summary));
  content.push(
    label("Notes"),
    ...notes.content(),
    note(
      `From Outpost's list of frequencies${c.country ? ` for ${placeName(c.country)}` : ""}. The licence lines are the radio screens' own; the regulators' words behind them are under Help › What needs a radio licence. Check a set's own rules before talking on anything.`,
    ),
  );
  c.summary.frequencies = summary;
  return {
    subtitle:
      "The communication plan's channels first, then what home's country has, each with whether it needs a licence, and the repeaters near our places with maps of their range.",
    content,
  };
}
