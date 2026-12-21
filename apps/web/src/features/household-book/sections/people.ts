/** The household book's section “Our household”. */
import { MEDICAL_CAVEAT, medicineLeft } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import type { PaperPerson } from "@/features/household-papers/household-data";
import { medicalBlocks, recordOf } from "@/features/household-papers/medical-words";
import { callout, dataTable, heading, note, para } from "@/features/print-kit";
import { formatLongDate } from "@/lib/utils";
import { type Context, fromBlocks, type Section } from "./context";

export function people(c: Context): Section {
  const content: Content[] = [];
  const members = c.household?.members ?? [];
  const persons = members.filter((member) => member.kind === "person");
  const pets = members.filter((member) => member.kind === "pet");
  const summary: string[] = [];
  if (persons.length === 0) {
    content.push(
      para("No people are listed for the household. Add them in the questions or under Prepare, Households, and make the book again."),
    );
  } else {
    content.push(
      dataTable(
        ["Name", "Age", "Needs", "Carries"],
        persons.map((member) => {
          const extra = c.answers.people.find((person) => person.memberId === member.id);
          summary.push([member.name, extra?.needs].filter(Boolean).join(": "));
          return [
            member.name || "Unnamed",
            member.band ? (bandLabel(member.band) ?? "") : "",
            extra?.needs.trim() || member.note.trim(),
            extra?.carries.trim() ?? "",
          ];
        }),
        { bold: [0] },
      ),
    );
  }
  if (pets.length > 0) {
    content.push(
      heading("Pets"),
      dataTable(
        ["Name", "Note"],
        pets.map((pet) => [pet.name, pet.note]),
        { bold: [0] },
      ),
    );
    summary.push(...pets.map((pet) => `Pet: ${pet.name}`));
  }

  const readable = c.people
    .map((person) => ({ person, record: person.sheet ? recordOf(person.sheet, c.opened) : null }))
    .filter((entry): entry is { person: PaperPerson; record: NonNullable<typeof entry.record> } => entry.record !== null);
  const locked = c.people.filter((person) => person.sheet?.encrypted && !c.opened.has(person.sheet.id)).length;
  const allergies = readable.flatMap(({ person, record }) => record.allergies.map((line) => [person.name, line.what, line.reaction]));
  if (allergies.length > 0)
    content.push(callout("warn", "Allergies", dataTable(["Who", "Allergic to", "What happens"], allergies, { bold: [0] }), { keep: true }));
  const medicines = readable.flatMap(({ person, record }) =>
    record.medicines.map((line) => {
      const left = medicineLeft(line, c.today);
      return [
        person.name,
        line.name,
        [line.dose, line.when].filter(Boolean).join(", "),
        line.keptWhere,
        left ? `about ${Math.floor(left.days)} days (to ${formatLongDate(new Date(`${left.runsOut}T00:00:00`))})` : "",
      ];
    }),
  );
  if (medicines.length > 0) {
    content.push(
      heading("Medicines"),
      dataTable(["Who", "Medicine", "Dose and when", "Kept", "Lasts"], medicines, { bold: [0, 1] }),
      note("How long a medicine lasts is the count typed on its medical sheet, less a day's use for each day since it was counted."),
    );
    summary.push(...medicines.map((row) => `${row[0]}: ${row[1]}`));
  }
  if (locked > 0)
    content.push(
      note(
        `${locked === 1 ? "One medical sheet is" : `${locked} medical sheets are`} encrypted and not open on the device this book was made on, so ${locked === 1 ? "it is" : "they are"} not in it.`,
      ),
    );
  if (c.answers.medicalInFull)
    for (const { person, record } of readable)
      content.push(...fromBlocks(c, medicalBlocks(person.sheet?.name ?? person.name, record, c.medicalContacts, c.today, false)));
  if (readable.length > 0) content.push(note(MEDICAL_CAVEAT));
  c.summary.people = summary;
  return { subtitle: "Who lives here, what each person needs, and their medicines.", content };
}

function bandLabel(band: string): string | null {
  const labels: Record<string, string> = {
    "under-1": "Under 1",
    "1": "1",
    "2-3": "2 to 3",
    "4-6": "4 to 6",
    "7-10": "7 to 10",
    "11-14": "11 to 14",
    "15-18": "15 to 18",
    "19-64": "19 to 64",
    "65-74": "65 to 74",
    "75+": "75 and over",
  };
  return labels[band] ?? null;
}
