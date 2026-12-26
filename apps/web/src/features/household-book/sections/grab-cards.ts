import type { Content } from "pdfmake/interfaces";
import { CARD_HEIGHT, CARD_WIDTH } from "@/features/emergency-plans/cards";
import { gridLines } from "@/features/household-papers/grab-cards";
import { cutCard, note, PRINT_COLOURS, para, printable } from "@/lib/print-kit";
import { formatLongDate } from "@/lib/utils";
import type { Context, Section } from "./context";

/** A6, in points: 105 by 148 mm. */
const A6 = { width: (105 / 25.4) * 72, height: (148 / 25.4) * 72 };

/**
 * A card for each person, at its real size, with marks to cut along: wallet size (front
 * and back, folded along the broken line) two across, or A6 two to a sheet laid across.
 */
export function grabCards(c: Context): Section {
  const content: Content[] = [];
  const people = c.grab?.people ?? [];
  const household = c.grab?.household;
  const a6 = c.answers.grabCardSize === "a6";
  if (!household || people.length === 0) {
    c.summary["grab-cards"] = [];
    return {
      subtitle: "A card for each person to carry.",
      content: [para("No people are listed yet. Add them in the questions or under Prepare, Households.")],
    };
  }
  const size = a6 ? 1 : 0.9;
  const small = (text: string): Content => ({ text, fontSize: 6.5 * size + 0.5, color: PRINT_COLOURS.muted, margin: [0, 2.5, 0, 0.5] });
  const line = (text: Content, bold = false): Content => ({ text: text as never, fontSize: 8 * size, bold, lineHeight: 1.1 });
  const cards = people.map((person) => {
    const front: Content[] = [
      { text: "In an emergency", fontSize: 7.5, bold: true, color: PRINT_COLOURS.act },
      { text: printable(person.name || "Name not given"), fontSize: 11 * size + 1, bold: true, margin: [0, 0.5, 0, 1] },
      {
        text: ["Call ", { text: household.emergencyNumber || c.number || "the emergency services", bold: true, color: PRINT_COLOURS.act }],
        fontSize: 10 * size,
      },
    ];
    if (person.sheetLocked) front.push(small("Medical sheet kept encrypted: not on this card."));
    else {
      front.push(line(`Blood group: ${person.bloodGroup || "not known"}`));
      if (person.allergies.length > 0) front.push(small("Allergies"), line(printable(person.allergies.join("; ")), true));
      if (person.needs.length > 0) front.push(small("Medical"), line(printable(person.needs.join("; "))));
      if (person.medicines.length > 0) front.push(small("Medicines"), line(printable(person.medicines.join("; "))));
    }
    const back: Content[] = [];
    const calls = [...person.contacts, ...household.contacts].filter((entry) => entry.phone).slice(0, 4);
    if (calls.length > 0)
      back.push(small("Who to contact"), ...calls.map((entry) => line([`${printable(entry.label)}: `, { text: entry.phone, bold: true }])));
    if (household.places.length > 0)
      back.push(small("Where we meet"), ...household.places.slice(0, 3).map((place) => line(printable(place))));
    if (household.comms.length > 0)
      back.push(small("Keeping in touch"), ...household.comms.slice(0, 2).map((text) => line(printable(text))));
    if (household.home)
      back.push(
        small(`Home: ${printable(household.home.name)}`),
        line(printable(gridLines(household.home.lat, household.home.lon, ["decimal", "osgb", "maidenhead"]).join("\n"))),
      );
    back.push({
      text: `Made ${formatLongDate(c.made)} in Outpost. Our own plan: follow official warnings.`,
      fontSize: 6,
      color: PRINT_COLOURS.muted,
      margin: [0, 3, 0, 0],
    });
    return a6
      ? cutCard([[...front, ...back]], { width: A6.width, height: A6.height, inset: 12 })
      : cutCard([front, back], { width: CARD_WIDTH, height: CARD_HEIGHT, inset: 8 });
  });
  // The note goes above the cards: under them, a page of cards left it a page of its own, or half of it.
  content.push(
    note(
      `${a6 ? "A6, 105 by 148 mm, two to a sheet laid across" : "Wallet size, 85.6 by 54 mm: fold along the broken line, front and back"}. Print at actual size (100%) and cut along the corner marks. A card holds medical lines from each person's medical sheet; a sheet kept encrypted and not open on this device leaves them off.`,
    ),
  );
  for (let index = 0; index < cards.length; index += 2)
    content.push({ columns: [cards[index]!, cards[index + 1] ?? { text: "" }], columnGap: 20 } as Content);
  c.summary["grab-cards"] = people.map((person) => person.name);
  return {
    subtitle: "A card for each person to carry, at its real size. Cut along the corner marks.",
    content,
    ...(a6 ? { orientation: "landscape" as const } : {}),
  };
}
