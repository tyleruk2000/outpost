/** The household book's section “What to do, by situation”. */
import { bookPlanIds, type EmergencyPlanResponse, PLAN_PHASES, type TemplateStep, templateById, templateStep } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { readableOf } from "@/features/emergency-plans/printable";
import { bullets, callout, checklist, dataTable, label, note, PRINT_COLOURS, para, steps as stepList } from "@/features/print-kit";
import { type Context, planCommsLines, type Section, ukWordsNote } from "./context";

/** One of the household's emergency plans, in full and as written: their plan, with what it links to as it is now. */
function planContent(c: Context, own: EmergencyPlanResponse, first: boolean): Content[] {
  const readable = readableOf(own.plan, own.resolved);
  const content: Content[] = [
    {
      stack: [
        { text: "Your plan", fontSize: 8, bold: true, color: PRINT_COLOURS.accent, characterSpacing: 0.4 },
        { text: readable.name, fontSize: 15, bold: true, margin: [0, 1, 0, 1] },
        {
          text: [
            readable.kind,
            readable.emergencyNumber && readable.emergencyNumber !== c.number ? `Emergency number in it: ${readable.emergencyNumber}` : "",
          ]
            .filter(Boolean)
            .join(". "),
          fontSize: 8.5,
          color: PRINT_COLOURS.muted,
        },
      ],
      margin: [0, first ? 0 : 6, 0, 8],
      headlineLevel: 2,
      pageBreak: first ? undefined : "before",
    } as Content,
  ];
  for (const phase of PLAN_PHASES) {
    const lines = readable.steps.filter((step) => step.phase === phase.id).map((step) => step.text);
    if (lines.length > 0) content.push(label(phase.label), stepList(lines));
  }
  if (readable.steps.length === 0) content.push(note("This plan has no steps yet."));
  for (const step of own.plan.body.steps)
    if (step.origin) {
      const found = templateStep(step.origin);
      if (found) c.used.plan.add(found.step.source);
    }
  for (const line of [...own.plan.body.supplies, ...own.plan.body.where])
    if (line.origin) {
      const source = sourceOfLine(line.origin);
      if (source) c.used.plan.add(source);
    }
  for (const attribution of readable.attributions) c.attributions.add(attribution);

  if (readable.contacts.length > 0)
    content.push(
      label("Who to contact"),
      dataTable(
        ["Who", "Numbers", "Note"],
        readable.contacts.map((contact) => [
          `${contact.name}${contact.outOfArea ? " (out of the area)" : ""}${contact.missing ? " (deleted from Contacts since)" : ""}`,
          contact.numbers.map((number) => `${number.value} (${number.label})`).join(", "),
          contact.note,
        ]),
        { bold: [0] },
      ),
    );
  if (readable.places.length > 0)
    content.push(
      label("Places"),
      dataTable(
        ["What for", "Where", "Position", "Note"],
        readable.places.map((place) => [
          place.role,
          `${place.name}${place.missing ? " (no longer on the map)" : ""}`,
          place.coords ?? "",
          place.note,
        ]),
        { bold: [1] },
      ),
    );
  if (readable.people.length > 0)
    content.push(
      label("People"),
      dataTable(
        ["Who", "Remember", "Medical", "Numbers"],
        readable.people.map((person) => [
          `${person.name}${person.missing ? " (deleted from Contacts since)" : ""}`,
          person.remember,
          person.medical,
          person.numbers.map((number) => number.value).join(", "),
        ]),
        { bold: [0] },
      ),
    );
  const comms = planCommsLines(c, own);
  if (comms.length > 0) content.push(label("Keeping in touch"), bullets(comms));
  if (readable.where.length > 0)
    content.push(
      label("Where things are"),
      dataTable(
        ["What", "Where"],
        readable.where.map((item) => [item.what, item.where]),
        { bold: [0] },
      ),
    );
  if (readable.supplies.length > 0)
    content.push(
      label("Supplies"),
      checklist([{ heading: readable.name, rows: readable.supplies.map((supply) => ({ what: supply.name, amount: supply.amount })) }], {
        amount: "How much",
      }),
    );
  if (own.resolved.powerPlan) content.push(note(`Power plan: ${own.resolved.powerPlan.name}, in Outpost under Power.`));
  if (own.plan.body.notes.trim()) content.push(label("Notes"), para(own.plan.body.notes.trim()));
  if (own.plan.body.links.length > 0)
    content.push(
      note(
        `Also linked in Outpost: ${own.plan.body.links.length} ${own.plan.body.links.length === 1 ? "thing" : "things"}. Open the plan to see them.`,
      ),
    );
  return content;
}

/** The source of a template's supply or "where" line, by its id. */
function sourceOfLine(origin: string): string | null {
  const template = templateById(origin.split(".")[0] ?? "");
  const line = [...(template?.supplies ?? []), ...(template?.where ?? [])].find((each) => each.id === origin);
  return line?.source ?? null;
}

export function situations(c: Context): Section {
  const content: Content[] = [];
  const summary: string[] = [];
  const included = new Set(
    bookPlanIds(
      c.answers,
      c.plans.map((each) => each.plan),
    ),
  );
  const plans = c.plans.filter((each) => included.has(each.plan.id));
  plans.forEach((own, index) => {
    content.push(...planContent(c, own, index === 0));
    summary.push(`Plan: ${own.plan.name}`);
  });
  // A hazard whose plan is in the book gets the plan; one with no plan in the book gets general advice.
  const planned = new Set(plans.map((each) => each.plan.templateId).filter(Boolean));
  const general = c.answers.hazards.filter((hazard) => !planned.has(hazard));
  if (plans.length === 0 && general.length === 0)
    content.push(para("No emergency plan is in the book, and no hazard was chosen in the questions."));
  general.forEach((hazard, index) => {
    const template = templateById(hazard);
    if (!template) return;
    content.push({
      stack: [
        { text: "General advice", fontSize: 8, bold: true, color: PRINT_COLOURS.muted, characterSpacing: 0.4 },
        { text: template.name, fontSize: 15, bold: true, margin: [0, 1, 0, 4] },
      ],
      margin: [0, 6, 0, 4],
      headlineLevel: 2,
      pageBreak: index === 0 && plans.length > 0 ? "before" : undefined,
    } as Content);
    content.push(
      callout(
        "know",
        "General advice; you have no plan for this yet",
        para(
          "Official guidance from the plan template for this hazard. Make a plan of your own from it under Preparedness › Emergency plans, and it goes in the book in place of this.",
          0,
        ),
        { keep: true },
      ),
    );
    for (const phase of PLAN_PHASES) {
      const lines = template.steps.filter((step: TemplateStep) => step.phase === phase.id);
      for (const step of lines) c.used.plan.add(step.source);
      if (lines.length > 0) content.push(label(phase.label), stepList(lines.map((step) => step.text)));
    }
    summary.push(`General: ${template.name}`);
  });
  content.push(...ukWordsNote(c.country, c.number));
  c.summary.situations = summary;
  return {
    subtitle:
      plans.length > 0
        ? `Your ${plans.length === 1 ? "plan" : `${plans.length} plans`} in full, as you wrote ${plans.length === 1 ? "it" : "them"}${general.length > 0 ? ", then general advice for the hazards with no plan yet" : ""}.`
        : "General advice for each hazard chosen. You have no plan of your own in the book yet.",
    content,
  };
}
