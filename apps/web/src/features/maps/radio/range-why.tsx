/**
 * Why the estimated range has the shape it has: a disc seen from above, north up, with the ground in sight shaded
 * by bearing and distance out to the first distance ring beyond the furthest ground in sight (a radar's picture of the
 * viewshed), with the typical range dashed over it, and below it the ground's cross-section
 * along one direction, chosen by pressing or dragging on the disc: the terrain with the Earth's curve, the line of
 * sight from the aerial to the place chosen, what is in the way and what is in sight beyond.
 *
 * The cross-section is the line-of-sight check's own chart (sight-chart.tsx), over the same profile of the ground
 * (`GET /api/maps/terrain-profile`); the disc is drawn from the range's own answer, and asks nothing.
 *
 * With a radio's reach in the answer (a point's range with a radio chosen, a repeater's with a handheld's reach), the
 * disc shows what the map shows: the reach coloured along the same ramp by the same margins (`reachMarginField`), its
 * outside edged, the key the map's bar, and the rings and the typical range the reach's (`drawnRange`). The
 * cross-section stays line of sight, and the words for the place looked at say what the reach says there too. With
 * no reach (line of sight only, or an answer from before), it is the ground in sight, as it always was.
 */
import {
  analyseSight,
  compassWords,
  destinationPoint,
  type RangeGrid,
  rangeGrid,
  rangeRadio,
  reachGrid,
  reachLevelOf,
  type SightRange,
  type SightVerdict,
  seenRunsOf,
  sightSamples,
} from "@outpost/shared";
import { type KeyboardEvent, type PointerEvent, useMemo, useState } from "react";
import { Spinner } from "@/components/ui/misc";
import {
  drawnRange,
  formatKm,
  formatReach,
  furthestOf,
  isIntoRepeater,
  isReachDrawn,
  RANGE_SHADE_OPACITY,
  REACH_SHADE_DEPTHS,
  REACH_STRENGTHS,
  rangeExtent,
  reachLevelAt,
  reachLevelWord,
  reachMarginAt,
  reachMarginField,
  reachRampColour,
  reachRampPosition,
  ringsFor,
  seenAt,
  typicalOf,
  typicalStopsAtTerrain,
} from "@/features/repeaters/map/range";
import { REACH_RAMP_GRADIENT } from "@/features/repeaters/map/range-key";
import { errorMessage } from "@/lib/api";
import { useDebounced } from "@/lib/use-debounced";
import { formatNumber } from "@/lib/utils";
import { useReachRamp } from "../hooks";
import { useTerrainProfile } from "./data";
import { formatMeters } from "./sight";
import { SightChart } from "./sight-chart";

const SIZE = 240;
const RADIUS = 110;
const CENTRE = SIZE / 2;
/** Any frequency will do: the cross-section draws no Fresnel zone, only the line of sight. */
const ANY_MHZ = 145;
/** The disc is drawn in steps of this many degrees: about 4 px wide at its edge. */
const DISC_STEP_DEG = 2;

/** Distance out from the aerial as a radius on the disc: by its square root, so the nearer ground has room. */
export const discRadius = (meters: number, max: number) => RADIUS * Math.sqrt(Math.min(1, Math.max(0, meters) / max));
const discMeters = (radius: number, max: number) => Math.min(1, Math.max(0, radius) / RADIUS) ** 2 * max;

export interface Look {
  bearingDeg: number;
  meters: number;
}

/**
 * How far out the disc reaches: to the last ring drawn, the first beyond the furthest ground in sight, as on the map;
 * at most the distance the estimate looks to.
 */
export function discReach(range: SightRange): number {
  return Math.min(range.maxMeters, ringsFor(rangeExtent(range)).at(-1) ?? range.maxMeters);
}

/**
 * The disc as two SVG paths: the ground in sight, and the ground not known (no terrain). One wedge per
 * `DISC_STEP_DEG` for each stretch, stretches closer than a pixel joined and those under half a pixel left out.
 */
export function discPaths(range: SightRange, grid: RangeGrid, max = discReach(range)): { seen: string; unknown: string } {
  const per = Math.max(1, Math.round((DISC_STEP_DEG * grid.bearingCount) / 360));
  const point = (bearingDeg: number, radius: number) => {
    const angle = bearingDeg * (Math.PI / 180);
    return `${(CENTRE + radius * Math.sin(angle)).toFixed(1)},${(CENTRE - radius * Math.cos(angle)).toFixed(1)}`;
  };
  const wedge = (left: number, right: number, inner: number, outer: number) =>
    `M${point(left, inner)}L${point(left, outer)}L${point(right, outer)}L${point(right, inner)}Z`;
  let seen = "";
  let unknown = "";
  for (let first = 0; first < grid.bearingCount; first += per) {
    const left = (first * 360) / grid.bearingCount - 180 / grid.bearingCount;
    const right = left + (per * 360) / grid.bearingCount;
    const middle = (left + right) / 2;
    // In sight where most of the bearings in the step are, read at each pixel's distance along the middle one.
    let start: number | null = null;
    let end = 0;
    for (let pixel = 0; pixel <= RADIUS; pixel += 1) {
      const meters = discMeters(pixel + 0.5, max);
      let count = 0;
      for (let offset = 0; offset < per; offset += 1) count += seenAt(range, grid, ((first + offset) * 360) / grid.bearingCount, meters);
      const inSight = count * 2 >= per;
      if (inSight) {
        if (start === null) start = pixel;
        end = pixel + 1;
      } else if (start !== null) {
        seen += wedge(left, right, start, end);
        start = null;
      }
    }
    if (start !== null) seen += wedge(left, right, start, end);
    const bearing = range.bearings[Math.round((middle * grid.bearingCount) / 360 + grid.bearingCount) % grid.bearingCount];
    if (bearing?.unknownFromMeters != null && bearing.unknownFromMeters < max)
      unknown += wedge(left, right, discRadius(bearing.unknownFromMeters, max), RADIUS);
  }
  return { seen, unknown };
}

/** How finely the disc's reach is coloured: one colour every this many dB of margin, as near smooth as a drawing needs. */
const DISC_MARGIN_STEP_DB = 2;
/** How solid the disc's reach is: the map's ramp over a plain disc, where nothing needs to show through, made deeper. */
const DISC_REACH_OPACITY = 0.85;

/** One colour of the disc's reach: its fill, how solid, and the wedges in it. */
export interface DiscReachPath {
  fill: string;
  opacity: number;
  /** The margin it stands for, in dB (the middle of its step). */
  marginDb: number;
  d: string;
}

/**
 * A radio's reach on the disc, as the map colours it: for each `DISC_STEP_DEG` wedge and each pixel out, within reach
 * where most of the wedge's bearings are (`reachMarginAt`, blended between bearings as the map's picture is), at the
 * mean margin of those, in steps of `DISC_MARGIN_STEP_DB`. Along `ramp` (the map's `--map-reach-*`) each step its colour
 * there; with no ramp (the night style) one colour at each strength's depth, as the map draws it. `outline` is all of
 * the reach, for its edge. Empty without a reach.
 */
export function discReachPaths(
  range: SightRange,
  ramp: readonly string[] | null,
  max = discReach(range),
  colour = "var(--map-range)",
): { paths: DiscReachPath[]; outline: string } {
  const grid = range.reach && range.bearingCount > 0 ? reachGrid(range) : null;
  if (!grid) return { paths: [], outline: "" };
  const field = reachMarginField(range, grid);
  const per = Math.max(1, Math.round((DISC_STEP_DEG * grid.bearingCount) / 360));
  const point = (bearingDeg: number, radius: number) => {
    const angle = bearingDeg * (Math.PI / 180);
    return `${(CENTRE + radius * Math.sin(angle)).toFixed(1)},${(CENTRE - radius * Math.cos(angle)).toFixed(1)}`;
  };
  const wedge = (left: number, right: number, inner: number, outer: number) =>
    `M${point(left, inner)}L${point(left, outer)}L${point(right, outer)}L${point(right, inner)}Z`;
  const byStep = new Map<number, string>();
  let outline = "";
  for (let first = 0; first < grid.bearingCount; first += per) {
    const left = (first * 360) / grid.bearingCount - 180 / grid.bearingCount;
    const right = left + (per * 360) / grid.bearingCount;
    let step: number | null = null;
    let start = 0;
    let reachFrom: number | null = null;
    const close = (end: number) => {
      if (step === null) return;
      byStep.set(step, (byStep.get(step) ?? "") + wedge(left, right, start, end));
    };
    for (let pixel = 0; pixel <= RADIUS + 1; pixel += 1) {
      let here: number | null = null;
      if (pixel <= RADIUS) {
        const meters = discMeters(pixel + 0.5, max);
        let reached = 0;
        let sum = 0;
        let count = 0;
        for (let offset = 0; offset < per; offset += 1) {
          const at = reachMarginAt(range, grid, field, ((first + offset) * 360) / grid.bearingCount, meters);
          if (!at) continue;
          reached += at.reached;
          sum += at.marginDb;
          count += 1;
        }
        if (reached * 2 >= per && count > 0) {
          const margin = sum / count;
          // On the ramp one colour a step; in one colour, one depth a strength.
          here = ramp ? Math.floor(Math.min(margin, 30) / DISC_MARGIN_STEP_DB) : reachLevelOf(margin);
        }
      }
      if (here !== step) {
        close(pixel);
        step = here;
        start = pixel;
      }
      if (here !== null && reachFrom === null) reachFrom = pixel;
      if (here === null && reachFrom !== null) {
        outline += wedge(left, right, reachFrom, pixel);
        reachFrom = null;
      }
    }
  }
  const paths = [...byStep.entries()]
    .sort(([a], [b]) => a - b)
    .map(([step, d]): DiscReachPath => {
      if (ramp) {
        const marginDb = (step + 0.5) * DISC_MARGIN_STEP_DB;
        const [red, green, blue] = reachRampColour(ramp, reachRampPosition(marginDb));
        return {
          fill: `rgb(${red}, ${green}, ${blue})`,
          opacity: DISC_REACH_OPACITY,
          marginDb,
          d,
        };
      }
      const level = Math.max(1, Math.min(3, step)) as 1 | 2 | 3;
      return { fill: colour, opacity: RANGE_SHADE_OPACITY * REACH_SHADE_DEPTHS[level], marginDb: [0, 5, 15, 25][level]!, d };
    });
  return { paths, outline };
}

/**
 * Where the cross-section's verdict at the place looked at differs from the shading there, why: the shading (the
 * viewshed) is read at fixed steps along fixed bearings, and the cross-section along the exact direction from a finer
 * profile of the ground, so at the edge of a shaded patch the two can be a reading apart. Null where they agree, or
 * where the cross-section cannot say (no terrain, part of the way unknown).
 */
export function shadingDiffers(range: SightRange, grid: RangeGrid, look: Look, verdict: SightVerdict): string | null {
  const sees = verdict === "clear" || verdict === "fresnel" ? true : verdict === "blocked" ? false : null;
  if (sees === null) return null;
  const shaded = seenAt(range, grid, look.bearingDeg, look.meters) >= 0.5;
  if (shaded === sees) return null;
  const step = range.bands.find((band) => look.meters <= band.toMeters)?.stepMeters ?? range.bands.at(-1)?.stepMeters ?? 0;
  return `The shading says it is ${shaded ? "in sight" : "hidden"}: it is read every ${formatNumber(step)} m along bearings ${formatNumber(360 / grid.bearingCount)}° apart, this cross-section more finely, so at the edge of a shaded patch the two can differ by a reading.`;
}

/**
 * What the radio's reach says at the place looked at, beside the cross-section's line of sight: read from the levels the
 * map is shaded from, so that it says what the shading there shows. Null without a reach, or where the cross-section
 * cannot say (no terrain, part of the way unknown).
 */
export function reachVerdict(range: SightRange, look: Look, verdict: SightVerdict): string | null {
  if (!range.reach || range.coverage === "none" || range.bearingCount === 0) return null;
  const sees = verdict === "clear" || verdict === "fresnel" ? true : verdict === "blocked" ? false : null;
  if (sees === null) return null;
  const grid = reachGrid(range);
  if (!grid) return null;
  const name = rangeRadio(range.reach.radio).name;
  const level = reachLevelWord(reachLevelAt(range, grid, look.bearingDeg, look.meters));
  if (range.reach.far === "repeater") {
    // A handheld here, getting into the repeater.
    if (sees)
      return level
        ? `A ${name} here should get into the repeater: ${level}.`
        : `In sight, but a ${name} here is too weak this far out to get into the repeater.`;
    return level
      ? `Out of sight, but a ${name} here should still get into the repeater: ${level}.`
      : `A ${name} here would not get into the repeater either.`;
  }
  if (sees)
    return level
      ? `A ${name} should reach here: ${level}.`
      : `In sight, but out of reach of a ${name}: its signal is too weak this far out.`;
  return level ? `Out of sight, but a ${name} should still reach here: ${level}.` : `Out of reach of a ${name} too.`;
}

/** The choice as words: "north-east (45°), 31 km out". */
export function describeLook(look: Look): string {
  return `${compassWords(look.bearingDeg)} (${Math.round(look.bearingDeg)}°), ${formatReach(look.meters)} out`;
}

/** `aerialName` is what the aerial is called in the words: "the aerial", "the repeater". */
export function RangeWhy({ range, aerialName = "the aerial" }: { range: SightRange; aerialName?: string }) {
  const grid = useMemo(() => rangeGrid(range), [range]);
  // What the map draws: the reach where the answer has one. The disc, its rings and its typical range follow it; the
  // cross-section and its verdict stay line of sight, from the answer itself.
  const view = useMemo(() => drawnRange(range), [range]);
  const reached = isReachDrawn(view);
  const ramp = useReachRamp();
  const max = discReach(view);
  const rings = ringsFor(rangeExtent(view));
  // No circle where the terrain held runs out first: it would be the terrain's edge, not the radio's (the card says so).
  const typical = typicalStopsAtTerrain(view) ? null : typicalOf(view);
  const paths = useMemo(() => discPaths(range, grid, discReach(view)), [range, grid, view]);
  const reach = useMemo(() => (reached ? discReachPaths(view, ramp, discReach(view)) : null), [reached, view, ramp]);
  const radioName = reached && range.reach ? rangeRadio(range.reach.radio).name : null;
  const [look, setLook] = useState<Look>(() => {
    const far = furthestOf(range);
    return far ? { bearingDeg: far.bearingDeg, meters: far.meters } : { bearingDeg: 0, meters: 10_000 };
  });
  const chosen = useDebounced(look, 300);
  const end = useMemo(() => destinationPoint(range.at, chosen.bearingDeg, chosen.meters), [range.at, chosen]);
  const profile = useTerrainProfile(range.at, end);

  const fromPointer = (event: PointerEvent<HTMLDivElement>) => {
    if (event.type === "pointermove" && event.buttons === 0 && event.pointerType === "mouse") return;
    const box = event.currentTarget.getBoundingClientRect();
    const scale = SIZE / Math.max(1, box.width);
    const x = (event.clientX - box.left) * scale - CENTRE;
    const y = (event.clientY - box.top) * scale - CENTRE;
    const bearingDeg = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
    setLook({
      bearingDeg: Math.round(bearingDeg * 2) / 2,
      meters: Math.max(200, Math.round(discMeters(Math.hypot(x, y), max) / 100) * 100),
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const turn = { ArrowRight: 2, ArrowLeft: -2, PageDown: 22.5, PageUp: -22.5 }[event.key];
    const reach = { ArrowUp: 1.25, ArrowDown: 0.8 }[event.key];
    if (turn === undefined && reach === undefined) return;
    event.preventDefault();
    setLook((current) => ({
      bearingDeg: (((current.bearingDeg + (turn ?? 0)) % 360) + 360) % 360,
      meters: Math.min(max, Math.max(200, Math.round((current.meters * (reach ?? 1)) / 100) * 100)),
    }));
  };

  const input = useMemo(
    () =>
      profile.data
        ? {
            distanceMeters: profile.data.distanceMeters,
            heights: profile.data.heights,
            antennaFromMeters: range.aerialMeters,
            antennaToMeters: range.stationMeters,
            frequencyMHz: ANY_MHZ,
          }
        : null,
    [profile.data, range.aerialMeters, range.stationMeters],
  );
  const samples = useMemo(() => {
    const all = input ? sightSamples(input) : null;
    return all ? all.map((sample) => ({ ...sample, fresnelRadiusMeters: 0 })) : null;
  }, [input]);
  const result = useMemo(() => (input ? analyseSight(input) : null), [input]);
  // The stretches in sight along the bearing chosen, out to the place chosen: drawn along the ground in the chart.
  const seen = useMemo(() => {
    const index = Math.round((chosen.bearingDeg * grid.bearingCount) / 360) % grid.bearingCount;
    return seenRunsOf(grid, index).flatMap(
      ([from, to]): Array<[number, number]> => (from > chosen.meters ? [] : [[from, Math.min(to, chosen.meters)]]),
    );
  }, [grid, chosen]);

  const blocked = result?.verdict === "blocked" ? result.obstruction : null;
  const verdict = !result
    ? null
    : result.verdict === "no-terrain" || result.verdict === "end-unknown"
      ? "No terrain is held there, so there is no saying."
      : blocked
        ? blocked.depthMeters < 2
          ? "On the edge of sight: the line of sight just grazes the ground on the way."
          : `Hidden: ground ${formatReach(blocked.distanceMeters)} out stands ${formatMeters(blocked.depthMeters)} above the line of sight.`
        : result.verdict === "incomplete"
          ? "Nothing is in the way where terrain is held, but part of the way has none."
          : "In sight: nothing stands in the way.";
  // A cross-section that just grazes the ground is "on the edge of sight" either way: nothing more to explain there.
  const grazing = Boolean(blocked && blocked.depthMeters < 2);
  // The disc shades the reach, not the ground in sight, so there is no shading of line of sight to differ from.
  const differs = result && !grazing && !reached ? shadingDiffers(range, grid, chosen, result.verdict) : null;
  // With a radio, what its reach says here as well: the map shades the reach, and the two must agree.
  const reachWords = result ? reachVerdict(range, chosen, grazing ? "clear" : result.verdict) : null;
  const reachedThere = useMemo(() => {
    const levels = reached ? reachGrid(range) : null;
    return levels ? reachLevelAt(range, levels, chosen.bearingDeg, chosen.meters) > 0 : false;
  }, [reached, range, chosen]);
  const lookX = CENTRE + discRadius(look.meters, max) * Math.sin((look.bearingDeg * Math.PI) / 180);
  const lookY = CENTRE - discRadius(look.meters, max) * Math.cos((look.bearingDeg * Math.PI) / 180);

  return (
    <div className="grid gap-2">
      <p className="text-small text-ink-muted">
        {radioName
          ? isIntoRepeater(range)
            ? `From above, north up: the ground from which a ${radioName} should get into ${aerialName} is coloured by strength, as on the map, out to ${formatReach(max)}.`
            : `From above, north up: the ground a ${radioName} here should reach is coloured by strength, as on the map, out to ${formatReach(max)}.`
          : `From above, north up: the ground in sight is shaded, out to ${formatReach(max)}.`}{" "}
        Press or drag on the disc to look along one direction.
      </p>
      <div className="flex flex-wrap items-start gap-3">
        {/* A range input cannot hold the drawing, so this is the slider pattern on a div. */}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Direction to look along. Left and right arrows turn; up and down arrows look further or nearer."
          aria-valuemin={0}
          aria-valuemax={359}
          aria-valuenow={Math.round(look.bearingDeg)}
          aria-valuetext={describeLook(look)}
          onPointerDown={fromPointer}
          onPointerMove={fromPointer}
          onKeyDown={onKeyDown}
          className="w-full max-w-60 shrink-0 cursor-crosshair touch-none rounded-full select-none"
        >
          <svg aria-hidden viewBox={`0 0 ${SIZE} ${SIZE}`} className="block h-auto w-full">
            <circle cx={CENTRE} cy={CENTRE} r={RADIUS} className="fill-surface-strong" />
            <path d={paths.unknown} fill="var(--chart-grid)" />
            {reach ? (
              <g data-testid="disc-reach">
                {/* The outside of the reach edged in muted ink, as the map edges it: the colours, each stroked in its own
                    colour to close the hairlines between wedges, cover all of it but the half outside. */}
                <path d={reach.outline} fill="none" stroke="var(--ink-muted)" strokeWidth={1.5} strokeLinejoin="round" />
                {reach.paths.map((path) => (
                  <path
                    key={path.marginDb}
                    d={path.d}
                    data-margin={path.marginDb}
                    fill={path.fill}
                    fillOpacity={path.opacity}
                    stroke={path.fill}
                    strokeOpacity={path.opacity}
                    strokeWidth={0.6}
                    strokeLinejoin="round"
                  />
                ))}
              </g>
            ) : (
              // Edged as on the map, so that a sliver in sight a fraction of a degree wide still shows.
              <path
                d={paths.seen}
                fill="var(--map-range)"
                fillOpacity={0.7}
                stroke="var(--map-range)"
                strokeWidth={1.25}
                strokeLinejoin="round"
              />
            )}
            {rings.map((meters) => (
              <g key={meters}>
                <circle cx={CENTRE} cy={CENTRE} r={discRadius(meters, max)} fill="none" stroke="var(--ink-muted)" strokeOpacity={0.85} />
                <text
                  x={CENTRE + 3}
                  y={CENTRE - discRadius(meters, max) + 11}
                  className="tabular fill-ink-muted stroke-page text-[10px] [paint-order:stroke] [stroke-width:3px]"
                >
                  {formatNumber(meters / 1000)} km
                </text>
              </g>
            ))}
            {typical && typical > 0 ? (
              <circle
                cx={CENTRE}
                cy={CENTRE}
                r={discRadius(typical, max)}
                fill="none"
                stroke="var(--map-range-typical)"
                strokeWidth={2}
                strokeDasharray="5 2.5"
              />
            ) : null}
            <text x={CENTRE} y={8} textAnchor="middle" className="fill-ink text-[10px] font-medium">
              N
            </text>
            <line x1={CENTRE} y1={CENTRE} x2={lookX} y2={lookY} className="stroke-ink" strokeWidth={1.5} />
            <circle cx={lookX} cy={lookY} r={4.5} className="fill-page stroke-ink" strokeWidth={2} />
            <circle cx={CENTRE} cy={CENTRE} r={3} className="fill-ink" />
          </svg>
        </div>
        <ul className="grid gap-1 text-micro text-ink-muted" aria-label="What the disc shows">
          {reach ? (
            <>
              {/* The map's key: the ramp's bar, weakest at the left, each strength named where it begins. */}
              <li className="w-40" data-testid="disc-reach-key">
                <span aria-hidden className="block h-2.5 rounded-sm" style={{ background: REACH_RAMP_GRADIENT }} />
                <ul aria-label="Strength, weakest first" className="mt-1 grid grid-cols-3 gap-x-1">
                  {[...REACH_STRENGTHS].reverse().map((strength) => (
                    <li key={strength.level} className="border-l border-border-strong pl-1 font-medium text-ink">
                      {strength.name}
                    </li>
                  ))}
                </ul>
              </li>
              <li className="flex items-center gap-1.5">
                <span aria-hidden className="inline-block size-3 rounded-sm border border-[var(--ink-muted)] bg-surface-strong" /> Out of
                reach
              </li>
            </>
          ) : (
            <>
              <li className="flex items-center gap-1.5">
                <span aria-hidden className="inline-block size-3 rounded-sm border-2 border-[var(--map-range)] bg-[var(--map-range)]/70" />{" "}
                In sight
              </li>
              <li className="flex items-center gap-1.5">
                <span aria-hidden className="inline-block size-3 rounded-sm bg-surface-strong" /> Hidden by nearer ground
              </li>
            </>
          )}
          {typical && typical > 0 ? (
            <li className="flex items-center gap-1.5">
              <svg aria-hidden viewBox="0 0 12 6" className="h-1.5 w-3">
                <line x1="0" x2="12" y1="3" y2="3" stroke="var(--map-range-typical)" strokeWidth="2" strokeDasharray="4 2" />
              </svg>
              {reached ? "Usual reach" : "Typical range"}, {formatKm(typical)}
            </li>
          ) : null}
          {paths.unknown ? (
            <li className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block size-3 rounded-sm bg-[var(--chart-grid)]" /> No terrain
            </li>
          ) : null}
        </ul>
      </div>

      <p className="tabular text-small text-ink" aria-live="polite">
        Looking {describeLook(look)}.{verdict && look === chosen ? ` ${verdict}` : ""}
        {reachWords && look === chosen ? ` ${reachWords}` : ""}
        {differs && look === chosen ? <span className="block text-ink-muted">{differs}</span> : null}
      </p>
      {profile.isPending ? (
        <p className="flex items-center gap-2 text-small text-ink-muted">
          <Spinner label="Reading the ground" /> Reading the ground along it
        </p>
      ) : profile.isError ? (
        <p className="text-small text-danger">{errorMessage(profile.error)}</p>
      ) : samples && result ? (
        <SightChart
          samples={samples}
          names={{ from: aerialName, to: "There", title: `The ground ${compassWords(chosen.bearingDeg)} of ${aerialName}` }}
          seen={seen}
          fresnel={false}
          mark={
            blocked && blocked.depthMeters >= 2
              ? {
                  distanceMeters: blocked.distanceMeters,
                  // Blocked, yet the reach says the signal still gets there: it bends over what is in the way.
                  label: reachedThere ? "In the way; the signal bends over" : "In the way",
                }
              : null
          }
          tone={blocked && blocked.depthMeters >= 2 ? "danger" : "success"}
          midBulgeMeters={result.midBulgeMeters}
          onScrub={noScrub}
        />
      ) : null}
    </div>
  );
}

const noScrub = () => undefined;
