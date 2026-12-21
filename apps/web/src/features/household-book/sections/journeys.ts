/** The household book's section “Journeys”. */
import { type BookJourney, metresWords, WALK_PACES } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { bullets, callout, dataTable, figure, heading, label, note, para, sheetItemsToSvg, twoColumns } from "@/features/print-kit";
import { journeyFigure, journeyMapMostHeight } from "../journey-map";
import { routeDrawing } from "../route-drawing";
import { at4, type Context, direction, type Section } from "./context";

export function journeys(c: Context): Section {
  const subtitle = "To each place you would go: on foot, a stop for each day, and by car.";
  const content: Content[] = [];
  const summary: string[] = [];
  if (!c.facts.home) return { subtitle, content: [para(c.noHome)] };
  if (c.answers.destinations.length === 0) return { subtitle, content: [para("No place to go to was given in the questions.")] };
  c.used.tobler = true;
  content.push(
    callout(
      "know",
      "How these are worked out",
      para(
        `Each journey is the straight line from home, so the way on the ground is longer; for the roads to take, plan a road route under Maps › Routes and print its route card. The time on foot is worked out along that line with Tobler's hiking function (5 km/h on level ground, slower up and down the slopes of the ground along the line, from the terrain installed), for a fit adult with no load, and at half that pace, Outpost's allowance for someone hurt, tired, unused to hills, or with small children. ${c.answers.walkHoursPerDay} hours of walking a day is your own figure from the questions.`,
        0,
      ),
    ),
  );
  c.facts.journeys.forEach((journey, index) => {
    content.push(...journeyContent(c, journey, summary, index));
  });
  for (const missing of c.facts.notMeasured) content.push(heading(missing.name), note(`Not worked out. ${missing.why}`));
  c.summary.journeys = summary;
  return { subtitle, content };
}

function journeyContent(c: Context, journey: BookJourney, summary: string[], index: number): Content[] {
  const home = c.facts.home!;
  const homeName = home.name || "Home";
  summary.push(`${journey.name}: ${metresWords(journey.distanceMeters)}`);
  const ground = journey.ground;
  const content: Content[] = [
    { ...(heading(`To ${journey.name}`) as object), pageBreak: index > 0 ? "before" : undefined } as Content,
    para(
      `From **${homeName}**: **${metresWords(journey.distanceMeters)}** in a straight line, setting out **${direction(journey.bearingDegrees)}**. ${
        ground
          ? `Along the line the ground climbs ${ground.climbMeters} m and falls ${ground.descentMeters} m in all, between ${ground.lowestMeters} m and ${ground.highestMeters} m${ground.coverage === "partial" ? " where terrain is installed (not the whole way: the rest is taken as level)" : ""}.`
          : c.facts.terrain
            ? "The installed terrain does not cover the line (or it is longer than 1,000 km), so it is taken as level, which it will not be."
            : "No terrain is installed, so the line is taken as level, which it will not be."
      }`,
    ),
  ];
  const fit = journey.walks.find((walk) => walk.pace === "standard");
  const stops = fit?.stops ?? [];
  const nights = stops.length > 0 ? ` Night stops: ${stops.map((stop) => `${stop.day}, ${at4(stop.lat, stop.lon)}`).join("; ")}.` : "";
  const map = c.journeyMaps?.[journey.destinationId] ?? null;
  // What the page has room for, so that the whole journey stays on it.
  const mostHeight = journeyMapMostHeight({
    paper: c.answers.paper,
    first: index === 0,
    nights: stops.length,
    vehicles: c.answers.vehicles.length,
  });
  if (map) {
    // The offline map installed on this device, with the line over it.
    content.push(
      journeyFigure(
        {
          route: { home, journey, stops },
          map,
          measure: c.measure,
          mostHeight,
        },
        `The straight line from ${homeName} to ${journey.name} on the offline map installed on this Outpost. It is not a route: the way on the ground is longer.${nights}${map.uncovered ? ` ${map.uncovered}` : ""}${map.credits ? ` Map: ${map.credits}.` : ""}`,
      ),
    );
  } else {
    // No map under it: said plainly, and the line drawn to scale with the towns near it.
    const why = c.journeyMapsMissing?.[journey.destinationId];
    if (why) content.push(callout("know", "No map under this journey", para(why, 0)));
    // The drawing is lower by the room the words above it take, and never lower than a drawing can be read.
    const height = Math.max(200, Math.min(300, mostHeight - (why ? 64 : 0)));
    // Drawn a little inside the frame, so that a name at either end has room.
    const items = routeDrawing({ home, journey, stops }, { x: 24, y: 8, width: c.measure - 48, height: height - 16 });
    content.push(
      figure(sheetItemsToSvg(items, { x: 0, y: 0, width: c.measure, height }), {
        width: c.measure,
        caption: `A drawing of the straight line from home to ${journey.name}, with the night stops and towns near it.${nights}`,
      }),
    );
  }
  content.push(
    twoColumns(
      [
        label("On foot"),
        dataTable(
          ["Pace", "Hours walking", `Days at ${c.answers.walkHoursPerDay} h a day`],
          journey.walks.map((walk) => [
            WALK_PACES.find((pace) => pace.id === walk.pace)?.name ?? walk.pace,
            walk.hours.toFixed(1),
            String(walk.days),
          ]),
          { right: [1, 2] },
        ),
      ],
      stops.length > 0
        ? [
            label("Where each day's walking ends"),
            dataTable(
              ["Night", "Along the line", "Near"],
              stops.map((stop) => [
                String(stop.day),
                metresWords(stop.alongMeters),
                stop.near ? `${stop.near} (${metresWords(stop.nearMeters ?? 0)} away)` : "No town in the layers near",
              ]),
              // Widths of its own: left to the words, a long "Near" squeezes "Night" onto two lines.
              { right: [1], widths: [30, 62, "*"] },
            ),
            note(`At the fit pace, numbered on the ${map ? "map" : "drawing"}. Positions are under it.`),
          ]
        : [],
    ),
  );
  const cars = c.answers.vehicles.map((vehicle) => {
    if (vehicle.rangeKm === null) return `${vehicle.name}: its range was not given.`;
    const short = vehicle.rangeKm * 1000 < journey.distanceMeters;
    return `${vehicle.name}: about ${vehicle.rangeKm} km on a full tank or charge, as you gave it${short ? ", less than the straight line: it cannot get there on one" : ""}.`;
  });
  content.push(
    label("By car"),
    para("The roads are not known to Outpost. Keep a paper road map with this book, and agree a route and a second one."),
    ...(cars.length > 0 ? [bullets(cars)] : []),
  );
  return content;
}
