/** The household book's section “Home and meeting points”. */
import { compassPoint, GRID_FORMATS, type MarkerDto, metresWords } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { gridLines } from "@/features/household-papers/grab-cards";
import { paperHomePlace } from "@/features/household-papers/paper-household";
import { bullets, dataTable, figure, heading, label, note, para, sheetItemsToSvg } from "@/features/print-kit";
import type { GoRow } from "../book-figures";
import { goFlow } from "../book-figures";
import { base64Of, bookMapPlaces, bookPlans, type Context, type Section } from "./context";

/** A place's position in every grid format Outpost writes, one to a line; a grid that does not reach it is left out. */
const positions = (lat: number, lon: number) =>
  gridLines(
    lat,
    lon,
    GRID_FORMATS.map((format) => format.id),
  ).join("\n");

export function places(c: Context): Section {
  const content: Content[] = [];
  const summary: string[] = [];
  const { mapped, described } = bookMapPlaces(c.answers, c.markers, bookPlans(c), paperHomePlace(c.which ?? null, c.facts.home));
  if (c.placesMap) {
    const block = c.placesMap.block;
    if (block.kind === "drawing") {
      const pictures = new Map([...c.placesMap.pictures].map(([id, picture]) => [id, `data:image/jpeg;base64,${base64Of(picture.jpeg)}`]));
      const items = block.draw(0, 0, c.measure);
      content.push(
        figure(sheetItemsToSvg(items, { x: 0, y: 0, width: c.measure, height: block.height }, pictures), {
          // The drawing's own captions already say when no map is under it: not twice.
          width: c.measure,
        }),
      );
    }
  } else if (mapped.length > 0)
    content.push(
      note("The map of these places is drawn from the offline map on the device the book is made on; none was drawn for this one."),
    );
  const flow = goRows(c, mapped);
  if (flow.length > 0)
    content.push(
      figure(goFlow(c.measure, flow).svg, {
        title: "Where we go",
        width: c.measure,
        caption:
          "Our meeting points and the people we would go to, from the questions. Numbers are the map's. Go to the first; if it cannot be reached, the next.",
      }),
    );
  if (mapped.length > 0)
    content.push(
      heading("Where each place is"),
      dataTable(
        ["", "What for", "Where", "Position", "Note"],
        mapped.map((place) => [String(place.number), place.role, `**${place.name}**`, positions(place.lat, place.lon), place.note]),
      ),
    );
  summary.push(...mapped.map((place) => `${place.role}: ${place.name}`));
  const pointRows = c.answers.meetingPoints.map((point) => {
    const marker = c.markers.find((each) => each.id === point.markerId);
    summary.push(`Meet: ${marker?.name ?? "a place no longer saved"}`);
    return [
      point.role === "near" ? "Near home" : "Outside the area",
      `**${marker?.name ?? "No longer on the map"}**`,
      marker ? positions(marker.lat, marker.lon) : "",
      point.note,
    ];
  });
  if (pointRows.length > 0) content.push(heading("Where we meet"), dataTable(["When", "Where", "Position", "Note"], pointRows));
  if (described.length > 0)
    content.push(
      label("Described in a plan, not on the map"),
      bullets(described.map((place) => `**${place.role}: ${place.name}.** ${place.note || "Described only: no saved place on the map."}`)),
    );
  const home = c.facts.home;
  const destinations = c.answers.destinations.map((destination) => {
    const contact = destination.contactId ? c.destinationContacts[destination.contactId] : null;
    const journey = c.facts.journeys.find((each) => each.destinationId === destination.id);
    summary.push(`Go to: ${destination.name}`);
    return [
      `**${destination.name}**`,
      contact ? `${contact.displayName}${contact.phones[0] ? `, ${contact.phones[0].value}` : ""}` : "",
      journey && home ? `${metresWords(journey.distanceMeters)} ${compassPoint(journey.bearingDegrees)}` : "",
      destination.note,
    ];
  });
  if (destinations.length > 0)
    content.push(heading("The people we would go to"), dataTable(["Who", "Contact", "From home", "Note"], destinations));
  if (content.length === 0)
    content.push(
      para("No home or meeting point is saved yet. Mark home on the map, and add meeting points in the questions or in a plan."),
    );
  c.summary.places = summary;
  return { subtitle: "Where home and every meeting point is, in several grid formats, and who you would go to.", content };
}

/** The meeting points and the people the household would go to, as the drawing "Where we go" has them. */
function goRows(c: Context, mapped: Array<{ number: number; name: string; lat: number; lon: number }>): GoRow[] {
  const numberOf = (marker: MarkerDto | undefined) =>
    marker
      ? (mapped.find((place) => Math.abs(place.lat - marker.lat) < 1e-5 && Math.abs(place.lon - marker.lon) < 1e-5)?.number ?? null)
      : null;
  const points = (role: "near" | "away") =>
    c.answers.meetingPoints
      .filter((point) => point.role === role)
      .map((point) => c.markers.find((marker) => marker.id === point.markerId))
      .filter((marker): marker is MarkerDto => !!marker)
      .map((marker) => ({ name: marker.name, number: numberOf(marker) }));
  const rows: GoRow[] = [];
  const near = points("near");
  if (near.length > 0) rows.push({ kind: "near", when: "If we cannot get home, or must leave home", places: near });
  const away = points("away");
  if (away.length > 0) rows.push({ kind: "away", when: "If the area round home is closed", places: away });
  const stay = c.answers.destinations.map((destination) => {
    const contact = destination.contactId ? c.destinationContacts[destination.contactId] : null;
    const marker = destination.markerId ? c.markers.find((each) => each.id === destination.markerId) : undefined;
    return {
      name: destination.name,
      number: numberOf(marker),
      also: contact ? [contact.displayName, contact.phones[0]?.value].filter(Boolean).join(", ") : undefined,
    };
  });
  if (stay.length > 0) rows.push({ kind: "stay", when: "To stay with someone", places: stay });
  return rows;
}
