/** The household book's section “Places to keep away from”. */
import { compassPoint, MONTH_NAMES, type ReferenceLayerId } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { bullets, callout, dataTable, label, note, para } from "@/features/print-kit";
import { type Context, direction, notHeld, placesTable, type Section } from "./context";

export function keepAway(c: Context): Section {
  const subtitle = "Sites near home to keep away from, and which way the wind usually blows.";
  if (!c.facts.home) return { subtitle, content: [para(c.noHome)] };
  const content: Content[] = [];
  const wind = c.facts.climate?.wind ?? null;
  const summary: string[] = [];
  if (wind) {
    c.used.nasa = true;
    content.push(
      callout("know", `The wind at home: usually from the ${direction(wind.fromDegrees)}`, [
        para(
          `NASA POWER gives the average direction the wind comes from at ${c.facts.climate!.placeName} as ${direction(wind.fromDegrees)}, over ${wind.period}. A site below within 45° of that direction is marked upwind: with the wind from there, air from it comes towards home. An average says nothing about any one day, when the wind can come from any side: listen for official warnings, and go in, stay in and tune in if told to.`,
        ),
        dataTable([...MONTH_NAMES], [wind.months.map((value) => (value === null ? "" : compassPoint(value)))]),
      ]),
    );
    summary.push(`Wind from ${compassPoint(wind.fromDegrees)}`);
  } else if (c.facts.climate) {
    content.push(
      note(
        "The climate averages kept for home were fetched before Outpost asked for the wind's direction. Fetch them again under Weather and hazards › Climate, and make the book again, for which way the wind usually blows.",
      ),
    );
  } else {
    content.push(
      note(
        "Outpost holds no climate averages for home, so the book cannot say which way the wind usually blows. Fetch them under Weather and hazards › Climate (it needs the internet once), and make the book again.",
      ),
    );
  }
  for (const group of c.facts.keepAway) {
    content.push(label(group.label));
    c.used.layers.add(group.layer as ReferenceLayerId);
    if (!group.held) content.push(note(notHeld(group, c.country)));
    else if (group.places.length === 0) content.push(note("None near home in the layer held."));
    else {
      content.push(placesTable(group, wind?.fromDegrees ?? null));
      summary.push(...group.places.map((place) => `${group.label}: ${place.name}`));
    }
  }
  content.push(
    callout(
      "warn",
      "What is not here",
      bullets([
        "Power stations other than nuclear ones, chemical works, fuel depots and other industrial sites: Outpost's reference layers do not hold them.",
        "Major hazard sites (in Great Britain, those under the COMAH regulations) and the public information zones round them: Outpost has no openly licensed copy it can fetch. Your local authority publishes them.",
        `Emergency planning zones round nuclear sites: ${
          c.facts.planningZones === null
            ? "none is held. Where your authority publishes them as a file, it can be brought in under Maps › Layers."
            : c.facts.planningZones.length > 0
              ? `home is in ${c.facts.planningZones.map((zone) => zone.name).join(", ")}.`
              : "home is in none of the zones held."
        }`,
      ]),
    ),
  );
  c.summary["keep-away"] = summary;
  return { subtitle, content };
}
