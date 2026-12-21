/** The household book's section “Local risks”. */
import { FLOOD_ZONE_WORDS, MONTH_NAMES } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { bullets, callout, dataTable, heading, note, para } from "@/features/print-kit";
import { formatLongDate } from "@/lib/utils";
import type { Context, Section } from "./context";

export function localRisks(c: Context): Section {
  const subtitle = "Flood zones at home where a layer is held, and the climate's extremes.";
  if (!c.facts.home) return { subtitle, content: [para(c.noHome)] };
  const content: Content[] = [];
  const summary: string[] = [];
  content.push(heading("Flood zones"));
  if (c.facts.floodZones === null)
    content.push(
      note(
        "No flood zone layer is held. Outpost's flood zones are the Environment Agency's, for England only; elsewhere your national or local authority publishes flood maps.",
      ),
    );
  else if (c.facts.floodZones.length === 0) content.push(para(`Home is in none of the flood zones held. ${FLOOD_ZONE_WORDS.caveat}`));
  else {
    content.push(
      callout("warn", "Home is in a flood zone", [
        bullets(c.facts.floodZones.map((zone) => `**${zone.kindLabel}:** ${zone.name}`)),
        bullets([FLOOD_ZONE_WORDS.zone3, FLOOD_ZONE_WORDS.zone2]),
        note(`${FLOOD_ZONE_WORDS.caveat} ${FLOOD_ZONE_WORDS.notForecast} ${FLOOD_ZONE_WORDS.attribution}`),
      ]),
    );
    summary.push(...c.facts.floodZones.map((zone) => zone.kindLabel));
  }
  content.push(heading("The climate at home"));
  const climate = c.facts.climate;
  if (!climate)
    content.push(
      note(
        "Outpost holds no climate averages for home. Fetch them under Weather and hazards › Climate (it needs the internet once), and make the book again.",
      ),
    );
  else {
    c.used.nasa = true;
    const months = climate.months;
    const pick = (value: (month: (typeof months)[number]) => number | null, most: boolean) => {
      let best: { index: number; value: number } | null = null;
      months.forEach((month, index) => {
        const figure = value(month);
        if (figure === null) return;
        if (!best || (most ? figure > best.value : figure < best.value)) best = { index, value: figure };
      });
      return best as { index: number; value: number } | null;
    };
    const coldest = pick((month) => month.meanC, false);
    const warmest = pick((month) => month.meanC, true);
    const wettest = pick((month) => month.precipMmMonth, true);
    const windiest = pick((month) => month.windMs, true);
    const rows: string[][] = [];
    if (coldest) rows.push(["Coldest month", MONTH_NAMES[coldest.index]!, `${coldest.value.toFixed(1)} °C on average`]);
    if (warmest) rows.push(["Warmest month", MONTH_NAMES[warmest.index]!, `${warmest.value.toFixed(1)} °C on average`]);
    if (wettest) rows.push(["Wettest month", MONTH_NAMES[wettest.index]!, `${Math.round(wettest.value)} mm of rain`]);
    if (windiest) rows.push(["Windiest month", MONTH_NAMES[windiest.index]!, `${windiest.value.toFixed(1)} m/s at 10 m on average`]);
    content.push(
      dataTable(["", "Month", "Average"], rows, { bold: [0] }),
      note(
        `Monthly averages over ${climate.period}, from NASA POWER, for ${climate.placeName}, fetched ${formatLongDate(new Date(climate.fetchedAt))}. An average month hides its worst days: a cold snap or a heatwave goes well past these.`,
      ),
    );
    summary.push(...rows.map((row) => `${row[0]}: ${row[1]}`));
  }
  c.summary["local-risks"] = summary;
  return { subtitle, content };
}
