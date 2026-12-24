/**
 * A communication plan written out to be printed and carried: the same content as
 * Markdown (which must read well as plain text, tables and all) and as the pages of a
 * PDF, lettered with the PDF writer the map's printed pages use.
 *
 * Nothing here touches the network or works anything out about propagation: a plan and
 * its matrix in, text or pages out. The recommendations are the rule in
 * `@outpost/shared` applied to the engine's figures, and the rule is printed with them.
 */
import {
  APPROXIMATE_KEY,
  APPROXIMATE_MARK,
  type CommunicationPlan,
  halfWaveRangeMhz,
  hourRanges,
  MODEL_JOIN_NOTE,
  NOISE_ENVIRONMENTS,
  type PlanChoice,
  type PlanPair,
  type PlanResult,
  planBandLabel,
  planHours,
  planRecommendation,
  planRule,
  planTwoWay,
  toMaidenhead,
  utcLabel,
  wireOn,
} from "@outpost/shared";
import { type Block, toMarkdown } from "@/lib/pdf/blocks";
import { appLocale } from "@/lib/region";
import { formatLongDate } from "@/lib/utils";

const monthYear = new Intl.DateTimeFormat(appLocale(), { month: "long", year: "numeric", timeZone: "UTC" });
const dateOf = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** A two-way figure as it is written: a share of days, or decibels when bands are compared by ratio. */
export const planFigure = (value: number, byRatio: boolean): string => (byRatio ? `${value.toFixed(1)} dB` : `${Math.round(value * 100)}%`);

/** The best a band reaches, as a summary says it: "up to 62% of days", or "up to 46.0 dB". */
export const planBest = (value: number, byRatio: boolean, mark = ""): string =>
  `up to ${mark}${planFigure(value, byRatio)}${byRatio ? "" : " of days"}`;

/**
 * Why a pair has no figures on a band: one of its stations has a wire of a stated length
 * that the engine's model does not describe there (`wireOn`). Null when both antennas
 * are modelled on it. The engine's answer for such a band is blank, which must not be
 * read as "no path".
 */
export function pairNotModelled(plan: Pick<CommunicationPlan, "stations">, pair: Pick<PlanPair, "a" | "b">, mhz: number): string | null {
  const wires = [pair.a, pair.b]
    .map((id) => plan.stations.find((station) => station.id === id))
    .filter((station) => station !== undefined && wireOn(station.antenna, mhz)?.state === "not-modelled")
    .map((station) => {
      const { fromMhz, toMhz } = halfWaveRangeMhz(station!.antenna.lengthM!);
      if (station!.antenna.kind === "end-fed-sloping")
        return `${station!.name}'s ${station!.antenna.lengthM} m sloping wire (a half-wave or longer from ${fromMhz.toFixed(1)} MHz)`;
      return `${station!.name}'s ${station!.antenna.lengthM} m level wire (about a half-wave from ${fromMhz.toFixed(1)} to ${toMhz.toFixed(1)} MHz)`;
    });
  return wires.length === 0 ? null : `${wires.join(" and ")} ${wires.length > 1 ? "are" : "is"} not modelled on this band`;
}

/**
 * Why a pair's figures on a band are approximate: one of its stations has a level wire
 * longer than a half-wave there, run as VOACAP's sloping long wire. Null when neither is.
 */
export function pairApproximate(plan: Pick<CommunicationPlan, "stations">, pair: Pick<PlanPair, "a" | "b">, mhz: number): string | null {
  const wires = [pair.a, pair.b]
    .map((id) => plan.stations.find((station) => station.id === id))
    .filter((station) => station !== undefined && wireOn(station.antenna, mhz)?.state === "approximate")
    .map((station) => ({ name: `${station!.name}'s ${station!.antenna.lengthM} m`, sloping: station!.antenna.kind === "end-fed-sloping" }));
  const level = wires.filter((wire) => !wire.sloping).map((wire) => `${wire.name} level wire`);
  const sloping = wires.filter((wire) => wire.sloping).map((wire) => `${wire.name} sloping wire`);
  const words = [
    level.length > 0
      ? `${level.join(" and ")} ${level.length > 1 ? "are" : "is"} longer than a half-wave here, run as VOACAP's sloping long wire laid level`
      : "",
    sloping.length > 0
      ? `${sloping.join(" and ")} ${sloping.length > 1 ? "are" : "is"} run here as VOACAP's sloping long wire at its slope`
      : "",
  ].filter(Boolean);
  return words.length === 0 ? null : words.join("; ");
}

/** Whether a pair's figures on a band are approximate: as the matrix marks them, or, for a matrix kept before it did, as the stations' wires say. */
export const bandApproximate = (plan: Pick<CommunicationPlan, "stations">, pair: PlanPair, band: PlanPair["bands"][number]): boolean =>
  band.approximate === true || pairApproximate(plan, pair, band.mhz) !== null;

/** A two-way figure as the matrix prints it: "~62" where it is approximate. */
const matrixFigure = (text: string, approximate: boolean) => (approximate && text !== "-" ? `${APPROXIMATE_MARK}${text}` : text);

/** One recommendation in a sentence. */
export function choiceWords(choice: PlanChoice, byRatio: boolean): string {
  const what = byRatio ? "two-way signal-to-noise ratio" : "two-way reliability";
  const approximate = choice.approximate === true;
  return `${planBandLabel(choice.bandId)} (${choice.mhz} MHz)${approximate ? ", approximate" : ""}, ${hourRanges(choice.hours)} UTC. Its ${what} reaches ${planFigure(choice.best, byRatio)}${byRatio ? " in 1 Hz" : " of days"} at ${utcLabel(choice.bestHour)} and averages ${planFigure(choice.mean, byRatio)} over the window.${choice.belowHalf ? " It is below half the days at every hour of the window." : ""}${approximate ? " These figures are approximate: a station's end-fed wire is run on this band as VOACAP's sloping long wire, whose level is unchecked." : ""}`;
}

/** A recommendation in the summary table: "15 m, approximate, up to ~62% of days". */
const choiceCell = (choice: PlanChoice, byRatio: boolean) =>
  choice.approximate
    ? `${planBandLabel(choice.bandId)}, approximate, ${planBest(choice.best, byRatio, APPROXIMATE_MARK)}`
    : `${planBandLabel(choice.bandId)}, ${planBest(choice.best, byRatio)}`;

/** The plan as blocks of text, in reading order. */
export function planDocument(plan: CommunicationPlan, result: PlanResult, written: Date): Block[] {
  const hours = planHours(plan.fromUtc, plan.toUtc);
  const byRatio = result.mode.requiredSnrDbHz === null;
  const name = (id: string) => plan.stations.find((station) => station.id === id)?.name ?? id;
  const needs =
    result.mode.requiredSnrDbHz === null
      ? "no stated requirement"
      : `taken to need ${result.mode.requiredSnrDbHz} dB signal-to-noise ratio in a 1 Hz bandwidth`;
  const blocks: Block[] = [
    { kind: "title", text: `Communication plan: ${plan.name}` },
    {
      kind: "para",
      text: `For ${formatLongDate(dateOf(plan.date), { utc: true })}, ${utcLabel(plan.fromUtc)} to ${utcLabel(plan.toUtc)} UTC. The model works by month, so this is a plan for any day of ${monthYear.format(dateOf(plan.date))}. Mode: ${result.mode.label}, ${needs}. Written out on ${formatLongDate(written, { utc: true })}.`,
    },
    { kind: "para", text: `${result.basis.summary} It is not a reading of the ionosphere on the day.` },
    { kind: "heading", text: "Stations" },
    {
      kind: "table",
      head: ["Station", "Position", "Locator", "Power", "Antenna", "Noise"],
      rows: plan.stations.map((station) => [
        station.name,
        `${station.lat.toFixed(2)}, ${station.lon.toFixed(2)}`,
        toMaidenhead(station.lat, station.lon, 6) ?? "",
        `${station.powerWatts} W`,
        station.antennaName || "Not named",
        (NOISE_ENVIRONMENTS.find((item) => item.id === station.noise)?.label ?? station.noise).replace(/ \(.*\)$/, "").replace(/,.*$/, ""),
      ]),
    },
    { kind: "heading", text: "Which band for each pair" },
  ];
  const chosen = result.pairs.map((pair) => ({ pair, pick: planRecommendation(pair, hours, byRatio) }));
  blocks.push({
    kind: "table",
    head: ["Between", "km", "Primary", "Alternate"],
    right: [1],
    rows: chosen.map(({ pair, pick }) => [
      `${name(pair.a)} and ${name(pair.b)}`,
      pair.problem ? "" : String(Math.round(pair.distanceKm)),
      pick.primary ? choiceCell(pick.primary, byRatio) : "None",
      pick.alternate ? choiceCell(pick.alternate, byRatio) : "None",
    ]),
  });
  const anyApproximate = chosen.some(({ pick }) => pick.primary?.approximate || pick.alternate?.approximate);
  blocks.push({
    kind: "para",
    text: `${
      byRatio
        ? "The figure is the lower of the two directions' median signal-to-noise ratios in a 1 Hz bandwidth, at the band's best hour in the window."
        : "The figure is the two-way reliability at the band's best hour in the window: the share of days on which the weaker of the two directions is predicted to reach what the mode needs."
    }${anyApproximate ? ` A recommendation marked approximate may be followed, knowing that. ${APPROXIMATE_KEY}` : ""}`,
  });

  for (const { pair, pick } of chosen) {
    blocks.push({ kind: "heading", text: `${name(pair.a)} and ${name(pair.b)}` });
    if (pair.problem) {
      blocks.push({ kind: "para", text: `Not worked out. ${pair.problem}` });
      continue;
    }
    blocks.push({
      kind: "para",
      text: `${Math.round(pair.distanceKm)} km. Bearing ${Math.round(pair.bearingDeg)}° from ${name(pair.a)}, ${Math.round(pair.backBearingDeg)}° from ${name(pair.b)}.`,
    });
    blocks.push({
      kind: "list",
      items: [
        pick.primary ? `Primary: ${choiceWords(pick.primary, byRatio)}` : `Primary: none. ${pick.none ?? ""}`,
        pick.alternate ? `Alternate: ${choiceWords(pick.alternate, byRatio)}` : "Alternate: none. No second band of the plan qualifies.",
      ],
    });
    blocks.push({
      kind: "table",
      head: ["UTC", ...hours.map((hour) => String(hour).padStart(2, "0"))],
      right: hours.map((_, index) => index + 1),
      rows: pair.bands.map((band) => [
        planBandLabel(band.bandId),
        ...hours.map((hour) => {
          if (pairNotModelled(plan, pair, band.mhz)) return "n/m";
          const value = planTwoWay(band, hour, byRatio);
          return matrixFigure(
            value === null ? "-" : byRatio ? String(Math.round(value)) : String(Math.round(value * 100)),
            bandApproximate(plan, pair, band),
          );
        }),
      ]),
    });
    blocks.push({
      kind: "para",
      text: byRatio
        ? "Each figure is the lower of the two directions' median signal-to-noise ratios in 1 Hz, in dB, at that hour (24 is midnight at the end of the day). A dash is an hour at which the engine found no path."
        : "Each figure is the two-way reliability in per cent of days, at that hour (24 is midnight at the end of the day). A dash is an hour at which the engine found no path.",
    });
    // A band with no figures because an antenna is not modelled on it is said to be that, band by band: it is not a band that does badly.
    const without = pair.bands.flatMap((band) => {
      const why = pairNotModelled(plan, pair, band.mhz);
      return why ? [`${planBandLabel(band.bandId)}: ${why}.`] : [];
    });
    if (without.length > 0)
      blocks.push({
        kind: "para",
        text: `n/m is not modelled: the engine has no model of that antenna on that band, so there is no figure and the band cannot be recommended. ${without.join(" ")}`,
      });
    // A band whose figures are approximate is said to be that, band by band, beside the bands that are not modelled.
    const rough = pair.bands.flatMap((band) => {
      if (!bandApproximate(plan, pair, band)) return [];
      return [`${planBandLabel(band.bandId)}: ${pairApproximate(plan, pair, band.mhz) ?? "an antenna is run as an approximation"}.`];
    });
    if (rough.length > 0) {
      // Where a level wire is the dipole on one band of the pair and the long wire on another, the step between them is said here.
      const mixed = pair.bands.some(
        (band) =>
          !bandApproximate(plan, pair, band) &&
          [pair.a, pair.b].some(
            (id) => wireOn(plan.stations.find((station) => station.id === id)!.antenna, band.mhz)?.state === "half-wave",
          ),
      );
      blocks.push({ kind: "para", text: `${APPROXIMATE_KEY} ${rough.join(" ")}${mixed ? ` ${MODEL_JOIN_NOTE}` : ""}` });
    }
  }

  blocks.push({ kind: "heading", text: "How the bands were chosen" }, { kind: "list", items: planRule(byRatio) });
  blocks.push(
    { kind: "heading", text: "What these figures are" },
    { kind: "list", items: result.limits },
    {
      kind: "para",
      text: `Worked out by ${result.engine.model} (${result.engine.implementation}) from ${result.datasets.map((item) => `${item.id} ${item.version}`).join("; ")}, on ${formatLongDate(new Date(result.computedAt), { utc: true })}.`,
    },
  );
  if (plan.notes.trim()) {
    blocks.push({ kind: "heading", text: "Notes" });
    for (const paragraph of plan.notes.split(/\n\s*\n/)) if (paragraph.trim()) blocks.push({ kind: "para", text: paragraph.trim() });
  }
  const linked = plan.linked.filter((link) => link.title !== null);
  if (linked.length > 0) {
    blocks.push(
      { kind: "heading", text: "Linked in Outpost" },
      { kind: "list", items: linked.map((link) => `${link.title} (${link.kind === "note" ? "a note" : "a document in the library"})`) },
    );
  }
  return blocks;
}

export const planMarkdown = (plan: CommunicationPlan, result: PlanResult, written: Date): string =>
  toMarkdown(planDocument(plan, result, written));
