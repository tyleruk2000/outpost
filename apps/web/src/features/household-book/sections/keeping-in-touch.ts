import type { Content } from "pdfmake/interfaces";
import { commsBlocks, RADIO_PLAN_IN_OUTPOST } from "@/features/household-papers/comms-words";
import { callout, dataTable, heading, note, para } from "@/features/print-kit";
import { bookRadioPlans, type Context, fromBlocks, type Section } from "./context";

export function keepingInTouch(c: Context): Section {
  const content: Content[] = [];
  const summary: string[] = [];
  content.push(callout("act", "Emergency services", para(`Call **${c.number || "not given"}**.`, 0), { keep: true }));
  if (c.emergencyContacts.length > 0) {
    content.push(
      heading("Contacts marked for emergencies"),
      dataTable(
        ["Name", "Phone", "Callsign", "Note"],
        c.emergencyContacts.map((contact) => [
          `**${contact.displayName}**`,
          contact.phones.map((phone) => `${phone.value}${phone.label ? ` (${phone.label})` : ""}`).join("\n"),
          contact.callsign,
          contact.emergencyNote,
        ]),
      ),
    );
    summary.push(...c.emergencyContacts.map((contact) => `Contact: ${contact.displayName}`));
  } else content.push(note("No contact is marked for emergencies. Mark them under Contacts, and make the book again."));
  if (c.comms?.plan.updatedAt) {
    const { plan, resolved } = c.comms;
    content.push(heading("When the phones are down"));
    // A radio plan a step links is in this book under Radio plans, or only in Outpost: the page says which.
    const inBook = c.answers.sections.includes("radio-plans") ? new Set(bookRadioPlans(c).map((each) => each.plan.id)) : new Set<string>();
    const options = {
      checkIn: false,
      title: false,
      radioPlanWhere: (id: string) => (inBook.has(id) ? "under Radio plans in this book" : RADIO_PLAN_IN_OUTPOST),
    };
    content.push(...fromBlocks(c, commsBlocks(plan, resolved, null, c.entries, options)));
    // A page for each person, with their own part of the plan, as the binder had.
    const people = c.people
      .map((person) => plan.people.find((entry) => entry.memberId === person.memberId && person.memberId) ?? null)
      .filter((person): person is NonNullable<typeof person> => person !== null);
    for (const person of people)
      content.push(
        { ...(heading(`For ${person.name}`) as object), pageBreak: "before" } as Content,
        ...fromBlocks(c, commsBlocks(plan, resolved, person, c.entries, options)),
      );
    summary.push(...plan.situations.map((situation) => `Situation: ${situation.name}`));
  } else {
    content.push(
      callout(
        "know",
        "No communication plan yet",
        para("Make one under Preparedness › Keeping in touch: what to try first and next when phones are down, and when to check in.", 0),
      ),
    );
  }
  c.summary["keeping-in-touch"] = summary;
  return { subtitle: "Who to call, and what to try when the phones are down.", content };
}
