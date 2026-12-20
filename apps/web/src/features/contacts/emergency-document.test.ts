/** The emergency sheet's entries and words. Every person here is made up. */
import { type ContactDto, emptyContactFields } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { textWidth } from "@/features/maps/print/helvetica";
import { emergencyTitle, entriesWithUnwritable, entryOf, wrapLine } from "./emergency-document";

const contact = (over: Partial<ContactDto>): ContactDto => ({
  ...emptyContactFields(),
  id: "c1",
  displayName: "Maya Okafor",
  place: null,
  pages: [],
  otherFields: [],
  source: "manual",
  createdAt: 1_000,
  updatedAt: 2_000,
  isEmergency: true,
  ...over,
});

const maya = contact({
  displayName: "Dr. Maya Okafor",
  kind: "person",
  title: "GP",
  organisation: "Fellside Surgery",
  emergencyNote: "Two doors up. Has a spare key and a generator.",
  phones: [
    { value: "+44 7700 900123", label: "mobile" },
    { value: "01632 960188", label: "out of hours, ask for the duty doctor" },
  ],
  callsign: "M0ZOE",
  channels: [
    { frequency: "145.500 MHz", mode: "FM calling, on the hour" },
    { frequency: "433.500 MHz", mode: "FM" },
  ],
  emails: [
    {
      value: "maya.okafor-featherstonehaugh@a-very-long-domain-name-for-a-surgery-and-cottage-hospital-in-the-lakes.example",
      label: "work",
    },
  ],
  addresses: [
    { label: "home", street: "The Old Forge\n4 Kästner Lane", locality: "Ambleside", region: "Cumbria", postcode: "LA22 9ZZ", country: "" },
  ],
  place: { id: "p1", name: "Fellside Surgery", lat: 54.43218, lon: -2.96311 },
});
const eleni = contact({
  id: "c2",
  displayName: "Ελένη Παπαδοπούλου",
  phones: [{ value: "+30 21 0123 4567", label: "κινητό" }],
  addresses: [{ label: "", street: "Οδός Ερμού 12", locality: "Αθήνα", region: "", postcode: "105 63", country: "Greece" }],
});
const zoe = contact({ id: "c3", displayName: "Zoë Łukasiewicz", phones: [{ value: "+48 22 123 45 67", label: "" }] });
const council = contact({ id: "c4", kind: "organisation", displayName: "Parish council", department: "Flood wardens", phones: [] });

const MADE = new Date(2026, 10, 16, 14, 5);

describe("the emergency sheet's entries", () => {
  it("has every entry's rows in the order the sheet on screen has them, each value exactly as kept", () => {
    expect(entryOf(maya)).toEqual({
      name: "Dr. Maya Okafor",
      lines: ["GP, Fellside Surgery", "Two doors up. Has a spare key and a generator."],
      rows: [
        { label: "mobile", value: "+44 7700 900123", number: true },
        { label: "out of hours, ask for the duty doctor", value: "01632 960188", number: true },
        { label: "callsign", value: "M0ZOE", number: true },
        { label: "radio", lead: "145.500 MHz", value: "FM calling, on the hour" },
        { label: "", lead: "433.500 MHz", value: "FM" },
        {
          label: "email",
          value: "maya.okafor-featherstonehaugh@a-very-long-domain-name-for-a-surgery-and-cottage-hospital-in-the-lakes.example",
        },
        { label: "home", value: "The Old Forge, 4 Kästner Lane, Ambleside, Cumbria LA22 9ZZ" },
        { label: "on the map", value: "Fellside Surgery", quiet: "54.43218, -2.96311" },
      ],
    });
    expect(entryOf(council)).toMatchObject({ name: "Parish council", lines: ["Flood wardens"], rows: [] });
  });

  it("wraps a line at its words, counts the entries with letters the typeface lacks, and names the sheet", () => {
    expect(wrapLine("one two three", 10, textWidth("one two", 10) + 0.1)).toEqual(["one two", "three"]);
    expect(entriesWithUnwritable([maya, eleni, zoe, council])).toBe(2);
    expect(emergencyTitle([maya, eleni, zoe], MADE)).toBe("Emergency sheet, 3 contacts, made 16 Nov 2026");
  });
});
