import type { Content } from "pdfmake/interfaces";
import { card, PRINT_COLOURS, para, twoColumns } from "@/lib/print-kit";
import { type Context, type Section, steps } from "./context";

/** The children's own cards; none (and no page) when nobody was given one in the questions. */
export function childCards(c: Context): Section | null {
  const subtitle = "A card for each child to carry. Cut along the broken line.";
  const content: Content[] = [];
  const children = c.answers.people
    .filter((person) => person.childCard)
    .map((person) => c.household?.members.find((member) => member.id === person.memberId))
    .filter((member): member is NonNullable<typeof member> => !!member);
  if (children.length === 0) {
    // Kept as none, so that the next book can say a child's card has gone.
    c.summary.children = [];
    return null;
  }
  const teach = steps(["shelter-at-home.before.6"], c.used);
  content.push(para(`${teach.join(" ")} Cut each card out, talk it through, and keep it in a coat or bag.`));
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
