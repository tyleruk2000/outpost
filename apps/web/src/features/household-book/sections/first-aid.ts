import type { Content } from "pdfmake/interfaces";
import {
  bullets,
  type CalloutKind,
  callout,
  chestCompressions,
  figure,
  label,
  NoteList,
  note,
  PRINT_COLOURS,
  PRINT_TYPE,
  para,
  recoveryPosition,
  twoColumns,
} from "@/features/print-kit";
import { FIRST_AID_PAGES, FIRST_AID_POINTERS, NHS_CREDIT, NHS_READ, RECOVERY_POSITION } from "../first-aid";
import type { Context, Section } from "./context";

/** How each NHS page is set: those that say to call at once in red, those that warn in amber, the rest in blue. */
const FIRST_AID_KIND: Record<string, CalloutKind> = {
  "child-cpr": "act",
  "heart-attack": "act",
  stroke: "act",
  anaphylaxis: "act",
  "carbon-monoxide": "warn",
  poisoning: "warn",
};

type FirstAidPart = (typeof FIRST_AID_PAGES)[number]["parts"][number];

/**
 * A callout of an NHS page's lines, under the page's own headings, with the credit its
 * terms ask for; the page's address is a numbered note at the end of the section.
 */
function firstAidCallout(
  c: Context,
  page: (typeof FIRST_AID_PAGES)[number],
  title: string,
  parts: readonly FirstAidPart[],
  notes: NoteList,
): Content {
  const body: Content[] = [];
  for (const part of parts) {
    if (part.heading) body.push({ text: part.heading, bold: true, margin: [0, 2, 0, 1] });
    body.push(bullets(part.lines));
  }
  const cited = notes.cite(`${page.title}: ${page.url} (page last reviewed ${page.reviewed}).`);
  body.push({ text: [NHS_CREDIT, { text: ` ${cited}`, sup: true }], fontSize: PRINT_TYPE.small, color: PRINT_COLOURS.muted } as Content);
  c.used.nhs.add(page.id);
  return callout(FIRST_AID_KIND[page.id] ?? "know", title, body);
}

/** About how tall an NHS page's lines stand, to share them between two columns. */
const firstAidSize = (parts: readonly FirstAidPart[]) => parts.reduce((total, part) => total + part.lines.join(" ").length + 70, 140);

export function firstAid(c: Context): Section {
  const notes = new NoteList();
  const content: Content[] = [
    note(
      `Lines quoted unchanged from the NHS website's pages, read on ${NHS_READ}, each under its page's own title and headings. They are written for the UK: where they say 999 or NHS 111, ${
        c.country === "GB" ? "that is the number to call" : `call ${c.number || "your emergency number"}`
      }. A course teaches what words cannot.`,
    ),
  ];
  const left: Content[] = [];
  const right: Content[] = [];
  let leftSize = 0;
  let rightSize = 0;
  const [cpr, ...rest] = FIRST_AID_PAGES;
  if (cpr) {
    // Resuscitation in two callouts, the second with the drawing of where to press beside it.
    const split = cpr.parts.findIndex((part) => part.heading.startsWith("7."));
    const before = split > 0 ? cpr.parts.slice(0, split) : cpr.parts;
    const after = split > 0 ? cpr.parts.slice(split) : [];
    left.push(firstAidCallout(c, cpr, cpr.title, before, notes));
    if (after.length > 0) left.push(firstAidCallout(c, cpr, `${cpr.title}: chest compressions`, after, notes));
    left.push(
      figure(chestCompressions({ narrow: true }).svg, {
        title: "Where to press",
        width: c.half,
        caption: "Outpost's drawing of the lines above on chest compressions. It adds nothing to them.",
      }),
    );
    leftSize += firstAidSize(cpr.parts) + 900;
  }
  // The recovery position, in FEMA's words, with its drawing.
  c.used.fema = true;
  const fema = notes.cite(`${RECOVERY_POSITION.title}, ${RECOVERY_POSITION.url}. ${RECOVERY_POSITION.terms}`);
  right.push(
    callout("know", "The recovery position", [
      bullets(RECOVERY_POSITION.parts.map((part) => `“${part}”`)),
      {
        text: ["FEMA's words, unchanged.", { text: ` ${fema}`, sup: true }],
        fontSize: PRINT_TYPE.small,
        color: PRINT_COLOURS.muted,
      } as Content,
    ]),
    figure(recoveryPosition({ narrow: true }).svg, {
      width: c.half,
      caption: "Outpost's drawing of FEMA's words, numbered as they are. It shows the position, not how to roll someone into it.",
    }),
    callout("warn", "Moving someone", [
      para(`“${RECOVERY_POSITION.caution[0]}”`),
      bullets(RECOVERY_POSITION.caution.slice(1).map((line) => `“${line}”`)),
    ]),
  );
  rightSize += 1500;
  // Every other page, one callout each, into the shorter column.
  for (const page of rest) {
    const made = firstAidCallout(c, page, page.title, page.parts, notes);
    if (leftSize <= rightSize) {
      left.push(made);
      leftSize += firstAidSize(page.parts);
    } else {
      right.push(made);
      rightSize += firstAidSize(page.parts);
    }
  }
  content.push(twoColumns(left, right));
  content.push(
    callout("warn", "What this section cannot hold", [
      para(
        "The NHS website no longer has its own pages on CPR for an adult, the recovery position, choking or severe bleeding: it sends readers to St John Ambulance. Those, and the British Red Cross's and Resuscitation Council UK's, may not be reprinted, so they are not here. Learn them on a course, keep a first aid manual with this book, and keep a first aid collection in Outpost's library (Explore › Medicine and first aid).",
      ),
      bullets(FIRST_AID_POINTERS.map((pointer) => `**${pointer.what}:** ${pointer.who}, ${pointer.url}`)),
    ]),
    label("Notes"),
    ...notes.content(),
  );
  c.summary["first-aid"] = FIRST_AID_PAGES.map((page) => `${page.title} (reviewed ${page.reviewed})`);
  return { subtitle: `Call ${c.number || "the emergency services"} first if you can. Then the words below, quoted unchanged.`, content };
}
