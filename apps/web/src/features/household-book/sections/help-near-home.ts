/** The household book's section “Help near home”. */
import { FOOD_WORDS, REFERENCE_LAYER_INFO, type ReferenceLayerId } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { label, note, para } from "@/features/print-kit";
import { at4, type Context, notHeld, placesTable, type Section } from "./context";

export function helpNearHome(c: Context): Section {
  const subtitle = "Hospitals, pharmacies and other help, measured in a straight line from home.";
  if (!c.facts.home) return { subtitle, content: [para(c.noHome)] };
  const content: Content[] = [
    note(
      `Measured in a straight line from ${c.homeWords} (${at4(c.facts.home.lat, c.facts.home.lon)}), from the reference layers installed on this Outpost. ${FOOD_WORDS.emergency} A place listed may have closed or moved: check before you need it.`,
    ),
  ];
  const summary: string[] = [];
  for (const group of c.facts.help) {
    content.push(label(group.label));
    c.used.layers.add(group.layer as ReferenceLayerId);
    if (!group.held) content.push(note(notHeld(group, c.country)));
    else if (group.places.length === 0) content.push(note("None near home in the layer held."));
    else {
      content.push(placesTable(group, null));
      summary.push(...group.places.map((place) => `${group.label}: ${place.name}`));
    }
    if (group.id === "shelters" && group.held) content.push(note(REFERENCE_LAYER_INFO.shelters.about));
  }
  content.push(note(FOOD_WORDS.coverage));
  c.summary["help-near-home"] = summary;
  return { subtitle, content };
}
