/** The household book's section “Warmth, light and the radio”. */
import { type FrequencyEntry, filterFrequencies, placeName, RECEIVER_PROFILES } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { frequencyBlocks } from "@/features/frequencies/document";
import { bullets, callout, heading, label, note, para, twoColumns } from "@/features/print-kit";
import { type Context, fromBlocks, type Section, steps } from "./context";

export function warmthRadio(c: Context): Section {
  const content: Content[] = [
    twoColumns(
      [
        label("Warmth"),
        bullets(
          steps(["power-cut.during.10", "power-cut.during.11", "cold.during.1", "cold.during.2", "cold.during.3", "cold.before.2"], c.used),
        ),
        callout(
          "warn",
          "Carbon monoxide",
          para(
            "See “Carbon monoxide poisoning” under First aid, from the NHS website, before using any stove, heater or generator indoors.",
            0,
          ),
        ),
      ],
      [
        label("Light"),
        bullets(steps(["power-cut.before.1", "power-cut.during.16"], c.used)),
        label("The radio"),
        bullets(steps(["power-cut.before.2", "power-cut.before.3", "power-cut.during.13"], c.used)),
      ],
    ),
  ];
  const sets = RECEIVER_PROFILES.filter((profile) => c.answers.receivers.includes(profile.id));
  const summary: string[] = [];
  if (c.answers.sections.includes("frequencies")) {
    content.push(note("The stations to listen to, and every other frequency, are under Radio frequencies."));
  } else if (sets.length === 0) {
    content.push(note("No radio sets were named in the questions, so no stations are listed. Name them, and make the book again."));
  } else if (!c.country) {
    content.push(
      note("Which country home is in is not known (no home is marked, or no reference layers are installed), so no stations are listed."),
    );
  } else {
    const kinds = ["emergency", "broadcasters", "weather", "licence-free"] as const;
    const seen = new Set<string>();
    const entries: FrequencyEntry[] = [];
    for (const profile of sets)
      for (const kind of kinds)
        for (const entry of filterFrequencies(c.entries, { kind, place: c.country, receiver: profile.id }))
          if (!seen.has(entry.id) && entry.status !== "closed") {
            seen.add(entry.id);
            entries.push(entry);
          }
    content.push(heading("What our radios can hear"), para(`Our sets: ${sets.map((profile) => profile.label).join(", ")}.`));
    if (entries.length === 0) content.push(note(`Outpost's list holds nothing for ${placeName(c.country)} that these sets can receive.`));
    else
      content.push(
        ...fromBlocks(
          c,
          frequencyBlocks({
            entries,
            chosen: `What our sets can receive, for ${placeName(c.country)}`,
            today: c.today,
            written: c.made,
          }).map((block) => (block.kind === "title" ? { kind: "heading" as const, text: block.text } : block)),
        ),
      );
    summary.push(...entries.map((entry) => entry.name));
  }
  c.summary["warmth-radio"] = summary;
  return { subtitle: "Keeping warm and lit, and the stations your radios can hear.", content };
}
