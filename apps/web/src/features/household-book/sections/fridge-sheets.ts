import type { Content } from "pdfmake/interfaces";
import { readableOf } from "@/features/emergency-plans/printable";
import { bullets, callout, label, note, PRINT_COLOURS, para, steps as stepList, twoColumns } from "@/features/print-kit";
import { bookPlans, type Context, planCommsLines, type Section } from "./context";

/** One page for each plan, to put on the fridge: the number, what to do, who to call, where to meet. */
export function fridgeSheets(c: Context): Section {
  const plans = bookPlans(c);
  const content: Content[] = [];
  plans.forEach((own, index) => {
    const readable = readableOf(own.plan, own.resolved);
    const during = readable.steps.filter((step) => step.phase === "during").map((step) => step.text);
    const shown = during.length > 0 ? during : readable.steps.map((step) => step.text);
    content.push(
      {
        stack: [
          { text: `Fridge sheet · ${readable.kind}`, fontSize: 8, bold: true, color: PRINT_COLOURS.accent, characterSpacing: 0.4 },
          { text: readable.name, fontSize: 22, bold: true, margin: [0, 2, 0, 8] },
        ],
        pageBreak: index > 0 ? "before" : undefined,
        headlineLevel: 2,
      } as Content,
      callout(
        "act",
        "In an emergency, call",
        { text: readable.emergencyNumber || c.number || "not given", fontSize: 26, bold: true, color: PRINT_COLOURS.act },
        { keep: true },
      ),
      twoColumns(
        [
          label(during.length > 0 ? "What we do" : "Our steps"),
          stepList(shown.slice(0, 14)),
          ...(shown.length > 14
            ? [note(`And ${shown.length - 14} more steps: the plan in full is under “What to do, by situation”.`)]
            : []),
        ],
        [
          ...(readable.contacts.length > 0
            ? [
                callout(
                  "know",
                  "Who to call",
                  bullets(
                    readable.contacts.map(
                      (contact) =>
                        `**${contact.name}**${contact.outOfArea ? " (out of the area)" : ""}: ${contact.numbers.map((number) => number.value).join(", ") || "no number"}`,
                    ),
                  ),
                ),
              ]
            : []),
          ...(readable.places.length > 0
            ? [
                callout(
                  "know",
                  "Where we meet",
                  bullets(readable.places.map((place) => `**${place.role}:** ${place.name}${place.coords ? ` (${place.coords})` : ""}`)),
                ),
              ]
            : []),
          ...(planCommsLines(c, own).length > 0 ? [callout("know", "Keeping in touch", bullets(planCommsLines(c, own)))] : []),
        ],
      ),
      note("Our household's own plan, made in advance. In a real emergency, follow the emergency services and official warnings."),
    );
  });
  if (plans.length === 0) content.push(para("No emergency plan is in the book. Make one under Preparedness › Emergency plans."));
  c.summary["fridge-sheets"] = plans.map((own) => own.plan.name);
  return { subtitle: "One page for each emergency plan. Cut it out and put it where everyone will see it.", content };
}
