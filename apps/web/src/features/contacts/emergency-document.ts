/**
 * The emergency sheet's entries and words: the same entries as the sheet on screen, in
 * the same order. The sheet itself is laid out by the print kit (kit-emergency.ts), which
 * takes its entries, its measure of a line and its words from here.
 *
 * Each entry is a name, the lines under it (title and organisation, the note), and a
 * table of two columns: what each thing is, and the thing. A phone number or a callsign
 * is marked as a number: it is never broken across lines, because a number split in two
 * can be read as two numbers.
 *
 * Every value is given exactly as it is kept. Nothing here touches the page or the
 * network: contacts in, entries out.
 */
import { addressLines, type ContactDto } from "@outpost/shared";
import { textWidth } from "@/features/maps/print/helvetica";
import { writable } from "@/features/maps/print/lettering";
import { type ClockStyle, clockText } from "@/lib/clock";
import { appLocale } from "@/lib/region";
import { plural } from "@/lib/utils";
import { labelOr } from "./contacts-data";

export type SheetPaper = "a4" | "letter";

/** One row of an entry's table. */
export interface EntryRow {
  label: string;
  value: string;
  /** A phone number or a callsign: large, bold, and never broken. */
  number?: boolean;
  /** Set in bold before the rest of the value: a frequency before its mode. */
  lead?: string;
  /** Said quietly after the value: a place's coordinates. */
  quiet?: string;
}

export interface Entry {
  name: string;
  lines: string[];
  rows: EntryRow[];
}

/** A contact as the sheet has it: the same rows, in the same order, as the sheet on screen (emergency-sheet.tsx). */
export function entryOf(contact: ContactDto): Entry {
  const lines = [
    contact.kind === "person" ? [contact.title, contact.organisation].filter(Boolean).join(", ") : contact.department,
    contact.emergencyNote,
  ].filter(Boolean);
  const rows: EntryRow[] = [
    ...contact.phones.map((phone) => ({ label: labelOr(phone.label, "phone"), value: phone.value, number: true })),
    ...(contact.callsign ? [{ label: "callsign", value: contact.callsign, number: true }] : []),
    ...contact.channels.map((channel, index) => ({ label: index === 0 ? "radio" : "", lead: channel.frequency, value: channel.mode })),
    ...contact.emails.map((email, index) => ({ label: index === 0 ? "email" : "", value: email.value })),
    ...contact.addresses.map((address) => ({ label: labelOr(address.label, "address"), value: addressLines(address).join(", ") })),
    ...(contact.place
      ? [{ label: "on the map", value: contact.place.name, quiet: `${contact.place.lat.toFixed(5)}, ${contact.place.lon.toFixed(5)}` }]
      : []),
  ];
  return { name: contact.displayName, lines, rows };
}

/** Every piece of text of an entry, as it is printed. */
const entryTexts = (entry: Entry) => [
  entry.name,
  ...entry.lines,
  ...entry.rows.flatMap((row) => [row.label, row.lead ?? "", row.value, row.quiet ?? ""]),
];

/** How many entries hold letters the PDF's typefaces cannot write. */
export const entriesWithUnwritable = (contacts: ContactDto[]): number =>
  contacts.filter((contact) => entryTexts(entryOf(contact)).some((text) => !writable(text))).length;

/**
 * The width of text as the page will have it. Letters the typeface lacks are drawn as
 * pictures in the device's type; a Chinese or Japanese character there is a full em
 * wide, so they are counted as that, and anything else the typeface lacks as an average letter.
 */
export function measure(text: string, size: number, bold = false): number {
  let width = 0;
  for (const character of text) {
    if (writable(character)) width += textWidth(character, size, bold);
    else width += (character.codePointAt(0)! >= 0x2e80 ? 1 : 0.6) * size;
  }
  return width;
}

/** Breaks text into lines no wider than `width`, at spaces, and inside a word only where the word is wider than a line. */
export function wrapLine(text: string, size: number, width: number, bold = false): string[] {
  const lines: string[] = [];
  let line = "";
  const push = (word: string) => {
    const candidate = line ? `${line} ${word}` : word;
    if (measure(candidate, size, bold) <= width) {
      line = candidate;
      return;
    }
    if (line) lines.push(line);
    line = "";
    // A word wider than the line (a long email address, a name with no spaces) is broken between its characters.
    let piece = "";
    for (const character of word) {
      if (piece && measure(piece + character, size, bold) > width) {
        lines.push(piece);
        piece = "";
      }
      piece += character;
    }
    line = piece;
  };
  for (const word of text.split(/\s+/).filter(Boolean)) push(word);
  if (line) lines.push(line);
  return lines;
}

const longDate = (date: Date) => new Intl.DateTimeFormat(appLocale(), { day: "numeric", month: "long", year: "numeric" }).format(date);
const shortDate = (date: Date) => new Intl.DateTimeFormat(appLocale(), { day: "numeric", month: "short", year: "numeric" }).format(date);

/** "16 November 2026 at 14:05": when the sheet was made, on this device's clock. */
export const madeWords = (made: Date, style: ClockStyle) => `${longDate(made)} at ${clockText(made.getHours(), made.getMinutes(), style)}`;

/** What the library calls it. */
export const emergencyTitle = (contacts: ContactDto[], made: Date) =>
  `Emergency sheet, ${plural(contacts.length, "contact")}, made ${shortDate(made)}`;
