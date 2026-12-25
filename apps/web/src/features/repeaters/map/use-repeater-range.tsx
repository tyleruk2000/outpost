/**
 * Estimated ranges on the map: a switch in each repeater's card, the heights they are
 * worked out with, the outlines on the map and what they mean.
 *
 * What is shown is a handheld's reach into the repeater (`far=repeater`): for a 2 m
 * repeater a 2 m handheld's, for a 70 cm one a 70 cm handheld's, graded by strength and
 * drawn as a point's reach is (`drawnRange`, the ramp, the key's bar). Line of sight only
 * can be chosen instead, and a repeater on any other band is line of sight only, since no
 * handheld is modelled for it; an answer with no reach in it (a server from before) is
 * drawn as line of sight too. With several reaches on the map they are one picture, the
 * strongest at each place (`strongestShade`).
 *
 * The switch belongs to the repeater. Each repeater switched on keeps its outline on
 * the map after its card is closed, until it is switched off in its card or all are
 * hidden; up to RANGE_MOST at once, remembered on this device. While none is chosen, or
 * the map's repeaters are switched off, nothing is asked of the server and nothing is
 * drawn. Each chosen repeater is asked about once for each pair of heights and installed
 * terrain (the query's key starts with "maps", so installing or removing terrain asks
 * again), each outline drawn as its answer comes; moving or zooming the map asks nothing.
 */
import {
  RANGE_BEARINGS,
  RANGE_MAX_HEIGHT_METERS,
  RANGE_MAX_METERS,
  RANGE_STATIONS,
  type RangeRadioId,
  REPEATER_END,
  type ReachAmong,
  type RepeaterDetailResponse,
  type RepeaterDto,
  rangeRadio,
  type SightRange,
} from "@outpost/shared";
import { type UseQueryResult, useQueries, useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, ChevronUp, CircleAlert, X } from "lucide-react";
import { type ReactNode, type Ref, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { Segmented, Select, Spinner, Switch } from "@/components/ui/misc";
import { useReachRamp, useShadeColour } from "@/features/maps/hooks";
import type { MapEngine } from "@/features/maps/map/engine";
import { canShade } from "@/features/maps/map/shades";
import { useShades } from "@/features/maps/map/use-shades";
import { RangeWhy } from "@/features/maps/radio/range-why";
import { NumberField } from "@/features/maps/radio/sight-panel";
import { mapCard, mapSurface } from "@/features/maps/ui";
import { ScrollBox } from "@/features/radio/scroll-box";
import { ApiError, api, errorMessage } from "@/lib/api";
import { readStored, useStoredState } from "@/lib/device-storage";
import { EMPTY } from "@/lib/map/feature-collection";
import { useDebounced } from "@/lib/use-debounced";
import { cn } from "@/lib/utils";
import { repeaterQuery } from "../data";
import {
  aerialOf,
  chosenSurroundingsWords,
  describeRangeTerrain,
  drawnRange,
  formatHeight,
  formatReach,
  isIntoRepeater,
  isRangePrefs,
  isReachDrawn,
  migrateRangePrefs,
  RANGE_ACCURACY,
  RANGE_KEY,
  RANGE_MOST,
  RANGE_SHADE_OPACITY,
  RANGE_SOURCE,
  RANGE_STALE_FADE,
  type RangePrefs,
  REACH_ACCURACY,
  REACH_ESTIMATE,
  radioAssumptions,
  rangeFitBounds,
  rangesData,
  readRange,
  repeaterBandName,
  repeaterRadio,
  type ShownRange,
  SURROUNDINGS_CHOICES,
  SURROUNDINGS_HINT,
  setRangesShown,
  shadesOf,
  stationOf,
  typicalOf,
  typicalStopsAtTerrain,
} from "./range";
import { RangeKey } from "./range-key";

/**
 * The part of the map the repeater's card leaves clear, measured: on a phone the card
 * spans the width of the map at its foot, on a wide screen it stands at the top right
 * beside the map's tools. Of the room above the card, below it and beside it, the
 * largest is the room the outline is fitted into.
 */
function cardClearance(inside: Element | null): { keepClear?: { top?: number; right?: number; bottom?: number } } {
  const card = inside?.closest(".outpost-map-card")?.getBoundingClientRect();
  const map = document.querySelector(".outpost-map")?.getBoundingClientRect();
  if (!card || !map) return {};
  const above = { bottom: Math.max(0, map.bottom - card.top + 8) };
  const below = { top: Math.max(0, card.bottom - map.top + 8) };
  const beside = { right: Math.max(0, map.right - card.left + 8) };
  const room = [
    { keep: above, area: map.width * (card.top - map.top) },
    { keep: below, area: map.width * (map.bottom - card.bottom) },
    { keep: beside, area: (card.left - map.left) * map.height },
  ];
  return { keepClear: room.reduce((best, next) => (next.area > best.area ? next : best)).keep };
}

type Placed = Pick<RepeaterDto, "id" | "callsign" | "lat" | "lon" | "antennaMeters"> & Partial<Pick<RepeaterDto, "outputHz">>;

/**
 * A repeater's range as asked of the server: with a radio, that handheld's reach into the repeater (`far=repeater`) as
 * well as the line of sight. Its key is the line of sight's with the radio and "repeater" after it, apart from a point's
 * reach with the same radio (`use-range-lines.ts`), which is to a set of its own kind; and the surroundings after that,
 * where they are chosen by hand and not taken from the map.
 */
function sightRangeQuery(
  at: { lat: number; lon: number } | null,
  aerial: number,
  station: number,
  radio: RangeRadioId | null = null,
  among: ReachAmong = "map",
) {
  const where = at ? `${at.lat.toFixed(5)},${at.lon.toFixed(5)}` : "";
  const round = radio && among !== "map" ? among : null;
  return {
    queryKey: radio
      ? ["maps", "sight-range", where, aerial, station, radio, "repeater", ...(round ? [round] : [])]
      : ["maps", "sight-range", where, aerial, station],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<SightRange>(
        "/api/maps/sight-range",
        {
          at: where,
          aerial: String(aerial),
          station: String(station),
          ...(radio ? { radio, far: "repeater" } : {}),
          ...(round ? { surroundings: round } : {}),
        },
        signal,
      ),
    enabled: Boolean(at),
    // The answer changes only with the terrain or the map installed, and installing either asks again.
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  };
}

export function useSightRange(
  at: { lat: number; lon: number } | null,
  aerial: number,
  station: number,
  radio: RangeRadioId | null = null,
  among: ReachAmong = "map",
) {
  return useQuery(sightRangeQuery(at, aerial, station, radio, among));
}

// Kept outside the hook: with a stable `combine`, each list keeps its identity until an answer changes, so the
// outlines are not drawn again on every render.
const chosenRepeaters = (results: Array<UseQueryResult<RepeaterDetailResponse>>) =>
  results.map((result) => ({
    repeater: result.data?.repeater,
    // Its list was removed, or it was: the range is dropped quietly.
    gone: result.error instanceof ApiError && result.error.status === 404,
  }));
const outlinesOf = (results: Array<UseQueryResult<SightRange>>) => results.map((result) => result.data);

const isPlaced = (repeater: Placed | undefined): repeater is Placed & { lat: number; lon: number } =>
  Boolean(repeater && repeater.lat !== null && repeater.lon !== null);

/** What is stored, read once and made into the present shape (see migrateRangePrefs). */
const storedPrefs = () => migrateRangePrefs(readStored(RANGE_KEY, (value: unknown): value is unknown => true, null));

export interface RepeaterRange {
  /** The switch and what it says, for the repeater's card; null for a repeater with no position. */
  control: ReactNode | null;
  /** A button for the card's header that folds the card to one line, while its range is on. */
  foldButton: ReactNode | null;
  /** The card folded to one line (callsign, the answer in a few words, the switch), or null when it is not folded. */
  folded: ReactNode | null;
  /** Classes for the repeater's card: while its range is on, on a wide screen, it scrolls inside a greatest height rather than growing over the map. */
  cardClass: string | undefined;
  /** Switches this repeater's range on and brings its outline into view once it is worked out: what a link from the repeater's page does. */
  show(id: string): void;
  /**
   * While ranges are drawn and no repeater's card is open: one line for under the search box that names whose they
   * are, opens their key and hides them all. Null otherwise: an open card says all that itself.
   */
  notice: ReactNode | null;
}

export function useRepeaterRange({
  engine,
  visible,
  repeater,
  onOpenOffline,
  onClose,
  extra,
}: {
  /**
   * One more outline drawn with the repeaters', whether or not they are switched on: a point's range
   * (maps/radio/point-range.tsx). `dim` while it is the last answer, kept on the map as other heights are worked out.
   */
  extra?: { range: SightRange; name: string; dim?: boolean } | null;
  engine: MapEngine | null;
  /** The map's repeaters are switched on: the chosen ranges are drawn only then, as the dots are. */
  visible: boolean;
  /** The repeater that is open on the map, or null when none is. */
  repeater: Placed | null;
  /** Opens the part of the map's panel where terrain is downloaded. */
  onOpenOffline?: () => void;
  /** Closes the repeater's card. */
  onClose?: () => void;
}): RepeaterRange {
  const [initial] = useState(storedPrefs);
  const [prefs, setPrefs] = useStoredState<RangePrefs>(RANGE_KEY, isRangePrefs, initial);
  const [folded, setFolded] = useState(false);
  // The repeater whose switch was pressed with RANGE_MOST already shown: its card says so.
  const [full, setFull] = useState<string | null>(null);
  // A height being typed is asked about once the typing stops.
  const assumed = useDebounced(prefs.assumedAerial, 600);
  const station = stationOf(prefs.station);

  // Every chosen repeater: where it is from its own record (the one its card shows), then its outline.
  const chosen = useQueries({ queries: (visible ? prefs.chosen : []).map(repeaterQuery), combine: chosenRepeaters });
  const placedChosen = chosen.flatMap(({ repeater: one }) => (isPlaced(one) ? [one] : []));
  const outlines = useQueries({
    queries: placedChosen.map((one) =>
      sightRangeQuery(one, one.antennaMeters ?? assumed, station.meters, repeaterRadio(one, prefs), prefs.among),
    ),
    combine: outlinesOf,
  });
  const names = placedChosen.map((one) => one.callsign).join("\n");
  // Each as the map draws it: its reach where the answer carries one, else its line of sight.
  const repeatersDrawn = useMemo(() => {
    const callsigns = names.split("\n");
    return outlines.flatMap(
      (range, index): Array<{ range: SightRange; name: string; dim?: boolean }> =>
        range ? [{ range: drawnRange(range), name: callsigns[index] ?? "" }] : [],
    );
  }, [outlines, names]);
  // A point's range is marked as one: while it is drawn, only it is shaded (`shadedOf`), and each circle is named.
  const drawn = useMemo(
    (): ShownRange[] => (extra ? [...repeatersDrawn, { ...extra, point: true }] : repeatersDrawn),
    [repeatersDrawn, extra],
  );
  useEffect(() => {
    engine?.setOverlay(RANGE_SOURCE, drawn.length > 0 ? rangesData(drawn) : EMPTY);
    setRangesShown(engine ? drawn : []);
  }, [engine, drawn]);
  useEffect(
    () => () => {
      engine?.setOverlay(RANGE_SOURCE, EMPTY);
      setRangesShown([]);
    },
    [engine],
  );
  // The ground in sight, one picture for each range, painted once for each answer and theme.
  const colour = useShadeColour("range");
  // A point's range with a radio chosen is coloured by its margin along this ramp; null in the night style.
  const ramp = useReachRamp();
  const pictures = useMemo(
    () =>
      engine && canShade()
        ? // The repeaters' reaches as one picture, the strongest at each place; line of sight and a point's range each their own.
          shadesOf(drawn, colour, ramp, (one, together) =>
            // The near part of a range still being worked out (to 25 km, then 50 km) is painted coarser: it is replaced
            // within a second or two, and painting it in full took a quarter of a second each time on a laptop. One
            // picture for several reaches is painted in full: it stands for all of them.
            one.range.maxMeters < RANGE_MAX_METERS ? 768 : together > 1 ? 1536 : drawn.length > 2 ? 1024 : 1536,
          ).map(({ of, picture }) =>
            // The last answer, kept while other heights are worked out: faded, so it reads as not the answer yet.
            of.length === 1 && of[0]!.dim ? { ...picture, fade: RANGE_STALE_FADE } : picture,
          )
        : [],
    [engine, drawn, colour, ramp],
  );
  useShades(engine, "range", pictures, RANGE_SHADE_OPACITY);

  // A repeater that is no longer held, or no longer has a position, is dropped from the chosen.
  const dropped = prefs.chosen.filter((_, index) => {
    const one = visible ? chosen[index] : undefined;
    return Boolean(one && (one.gone || (one.repeater && !isPlaced(one.repeater))));
  });
  const droppedKey = dropped.join(",");
  useEffect(() => {
    if (!droppedKey) return;
    const gone = new Set(droppedKey.split(","));
    setPrefs((current) => ({ ...current, chosen: current.chosen.filter((id) => !gone.has(id)) }));
  }, [droppedKey, setPrefs]);

  // The open repeater: its own switch, and its outline's answer for the card (the same request as the one drawn).
  const placed = isPlaced(repeater ?? undefined) ? { lat: repeater!.lat!, lon: repeater!.lon! } : null;
  const aerial = aerialOf(repeater?.antennaMeters ?? null, prefs);
  const id = repeater?.id;
  const on = Boolean(id && prefs.chosen.includes(id));
  const radio = repeater ? repeaterRadio(repeater, prefs) : null;
  const range = useSightRange(on && visible ? placed : null, repeater?.antennaMeters ?? assumed, station.meters, radio, prefs.among);
  // As the map draws it: the reach where the answer carries one.
  const answer = range.data ? drawnRange(range.data) : undefined;
  const shown = on ? answer : undefined;

  // Switched on: once the outline is known the card folds to one line, so that there is room to see it, and that
  // outline (not the others) is brought into the part of the map the card leaves clear.
  const pending = useRef<string | null>(null);
  const card = useRef<HTMLElement | null>(null);
  const fitting = useRef<number | undefined>(undefined);
  // Another repeater opened, or none: its card starts open out, with nothing said of the limit.
  const [opened, setOpened] = useState(id);
  if (opened !== id) {
    setOpened(id);
    setFolded(false);
    setFull(null);
  }
  useEffect(() => {
    if (!engine || !shown || !id || pending.current !== id) return;
    if (!folded) {
      setFolded(true);
      return;
    }
    pending.current = null;
    // Once the folded card and the readout under it have settled (the line of sun times gives way to the card, and
    // the camera's room follows in 200 ms), so that the outline is fitted into the room there is, not the room there was.
    const bounds = rangeFitBounds(shown);
    window.clearTimeout(fitting.current);
    fitting.current = window.setTimeout(() => engine.fitBounds(bounds, cardClearance(card.current)), 260);
  }, [engine, shown, folded, id]);
  useEffect(() => () => window.clearTimeout(fitting.current), []);

  const latest = useRef(prefs.chosen);
  latest.current = prefs.chosen;
  const choose = useCallback(
    (which: string, next: boolean) => {
      const now = latest.current;
      if (next && !now.includes(which) && now.length >= RANGE_MOST) {
        setFull(which);
        return;
      }
      setFull(null);
      pending.current = next ? which : null;
      if (!next) setFolded(false);
      setPrefs((current) => ({
        ...current,
        chosen: next ? [...current.chosen.filter((one) => one !== which), which] : current.chosen.filter((one) => one !== which),
      }));
    },
    [setPrefs],
  );
  const setOn = useCallback((next: boolean) => (id ? choose(id, next) : undefined), [choose, id]);
  const show = useCallback((which: string) => choose(which, true), [choose]);
  const hideAll = useCallback(() => {
    setFull(null);
    setFolded(false);
    pending.current = null;
    setPrefs((current) => ({ ...current, chosen: [] }));
  }, [setPrefs]);
  const keep = useCallback((element: HTMLElement | null) => {
    if (element) card.current = element;
  }, []);

  const reading = answer ? readRange(answer) : null;
  const control = placed ? (
    <RangeControl
      ref={keep}
      on={on}
      callsign={repeater?.callsign ?? ""}
      radio={radio}
      band={repeater ? repeaterBandName(repeater) : null}
      answer={answer}
      shownNames={visible ? placedChosen.map((one) => one.callsign) : []}
      reachesTogether={drawn.filter(({ range: one }) => isReachDrawn(one) && isIntoRepeater(one)).length}
      count={visible ? prefs.chosen.length : 0}
      full={full !== null && full === id}
      onHideAll={hideAll}
      prefs={prefs}
      onPrefs={setPrefs}
      onOn={setOn}
      aerial={aerial}
      range={range}
      onOpenOffline={onOpenOffline}
    />
  ) : null;
  const foldButton =
    placed && on ? (
      <Button variant="ghost" size="icon-sm" aria-label="Show less" aria-expanded onClick={() => setFolded(true)} className="-mt-1">
        <ChevronDown />
      </Button>
    ) : null;
  const short = range.isPending ? "Working out the range" : range.isError ? "The range could not be worked out" : (reading?.short ?? "");
  const foldedCard =
    placed && on && folded && repeater ? (
      // Two short lines: the callsign with the switch and the buttons, then the answer in a few words. Kept that
      // small so that it fits in the room a phone gives a card even with large text, and leaves the map clear.
      <section ref={keep} aria-label={`${repeater.callsign}: estimated range`} className={cn(mapCard, "py-1.5")}>
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 flex-1 text-body font-semibold text-ink">{repeater.callsign}</h2>
          <Switch aria-label="Estimated range" checked={on} onCheckedChange={setOn} className="max-md:my-[10px]" />
          <Button variant="ghost" size="icon-sm" aria-label="Show the details" aria-expanded={false} onClick={() => setFolded(false)}>
            <ChevronUp />
          </Button>
          {onClose ? (
            <Button variant="ghost" size="icon-sm" aria-label="Close this repeater" onClick={onClose} className="-mr-1.5 max-w-none">
              <X />
            </Button>
          ) : null}
        </div>
        <p className="tabular text-small text-ink-muted">{short}</p>
      </section>
    ) : null;
  // At most three quarters of a wide screen: the outline is fitted into the map beside it, and needs the rest.
  const cardClass = placed && on ? "md:max-h-[min(40rem,75vh)] md:overflow-y-auto md:overscroll-contain" : undefined;
  const notice =
    !repeater && repeatersDrawn.length > 0 ? (
      <ShownRangesNotice
        names={repeatersDrawn.map((one) => one.name)}
        reach={repeatersDrawn.some((one) => isReachDrawn(one.range))}
        typical={repeatersDrawn.some((one) => (typicalOf(one.range) ?? 0) > 0 && !typicalStopsAtTerrain(one.range))}
        outlined={Boolean(extra)}
        onHide={hideAll}
      />
    ) : null;
  return { control, foldButton, folded: foldedCard, cardClass, show, notice };
}

/**
 * The repeaters' ranges drawn with no card open, in one line under the search box (as the grey line's key is): whose
 * they are, their key behind a button, and a way to hide them all. Without it the shading, once a card was closed or
 * the page reloaded, said nothing of whose it was or what its colours meant, and nothing on the map took it away.
 */
function ShownRangesNotice({
  names,
  reach,
  typical,
  outlined,
  onHide,
}: {
  names: readonly string[];
  reach: boolean;
  typical: boolean;
  /** A point's range is drawn as well: only it is shaded, and these are their edges and circles (`shadedOf`). */
  outlined: boolean;
  onHide: () => void;
}) {
  const [open, setOpen] = useState(false);
  const keyId = useId();
  const many = names.length > 1;
  return (
    <section
      aria-label="Estimated ranges shown"
      className={cn(mapSurface, "pointer-events-auto grid w-full gap-1.5 px-3 py-1.5 md:max-w-[24rem]")}
    >
      <div className="flex items-center gap-1">
        <p className="min-w-0 flex-1 text-small text-ink">
          <span className="font-semibold">{many ? "Estimated ranges" : "Estimated range"}</span>: {listed(names)}
        </p>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={open ? keyId : undefined}
          onClick={() => setOpen(!open)}
          className="text-primary"
        >
          Key
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={many ? "Hide the estimated ranges" : "Hide the estimated range"}
          onClick={onHide}
          className="-mr-1.5 text-primary"
        >
          Hide
        </Button>
      </div>
      {open ? (
        <div id={keyId} className="grid gap-1 pb-1">
          <RangeKey typical={typical} reach={reach} outlined={outlined} />
          <p className="text-micro text-ink-muted">
            {reach ? "Where a handheld should get into each repeater." : "The ground in sight of each repeater."}
            {outlined
              ? " Beside the range from a point they are drawn as outlines only, so that its colours read alone."
              : many && reach
                ? " Where their reaches overlap, the colour is the strongest of them."
                : ""}{" "}
            Press a repeater for its own.
          </p>
        </div>
      ) : null}
    </section>
  );
}

const STATION_OPTIONS = RANGE_STATIONS.map((station) => ({ value: station.id, label: station.name }));
/** What is shown, cut down from the point range's choice of radio to two: the handheld is chosen by the repeater's band. */
const SHOWN_OPTIONS = [
  { value: "reach" as const, label: "A handheld's reach" },
  { value: "sight" as const, label: "Line of sight only" },
];

/** "GB3AA", "GB3AA and GB3BB", "GB3AA, GB3BB and GB3CC". */
const listed = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? ""));

function RangeControl({
  ref,
  on,
  callsign,
  radio,
  band,
  answer,
  shownNames,
  reachesTogether,
  count,
  full,
  onHideAll,
  prefs,
  onPrefs,
  onOn,
  aerial,
  range,
  onOpenOffline,
}: {
  ref: Ref<HTMLElement | null> | ((element: HTMLElement | null) => void);
  /** This repeater's range is shown. */
  on: boolean;
  callsign: string;
  /** The handheld whose reach into it is asked for, or null for line of sight only (chosen, or its band). */
  radio: RangeRadioId | null;
  /** Its band in words, for saying why it is line of sight only; null when not known. */
  band: string | null;
  /** The answer as the map draws it (`drawnRange`). */
  answer: SightRange | undefined;
  /** The callsigns of the ranges shown, in the order chosen. */
  shownNames: readonly string[];
  /** How many of them are drawn as a handheld's reach, one picture with the strongest at each place. */
  reachesTogether: number;
  /** How many ranges are shown, this one among them or not. */
  count: number;
  /** This one was switched on with as many shown as there can be. */
  full: boolean;
  onHideAll: () => void;
  prefs: RangePrefs;
  onPrefs: (next: (current: RangePrefs) => RangePrefs) => void;
  onOn: (on: boolean) => void;
  aerial: { meters: number; listed: boolean };
  range: ReturnType<typeof useSightRange>;
  onOpenOffline: (() => void) | undefined;
}) {
  const id = useId();
  const station = stationOf(prefs.station);
  const reading = answer ? readRange(answer) : null;
  const terrain = range.data ? describeRangeTerrain(range.data) : null;
  const reached = answer ? isReachDrawn(answer) : false;
  const handheld = radio ? rangeRadio(radio) : null;
  // What is shown, in plain words, before the figures.
  const what = handheld
    ? `Where a ${handheld.name} should get into ${callsign}.`
    : prefs.reach
      ? `Line of sight only: no handheld is modelled for ${band ? `the ${band} band` : "its band"}.`
      : "Line of sight only.";
  // Surroundings chosen by hand, said with the heights; the map's own are said beside the answer, as it says them.
  const clutter = handheld ? chosenSurroundingsWords(prefs.among) : null;
  return (
    <section ref={ref} aria-label="Estimated range" className="mt-3 border-t border-border pt-2.5">
      <div className="flex items-center gap-3">
        <label htmlFor={id} className="min-w-0 flex-1 text-small font-medium text-ink">
          Estimated range
        </label>
        <Switch id={id} checked={on} onCheckedChange={onOn} className="max-md:my-[10px]" />
      </div>
      {full || count > 1 ? (
        // One line of words with the way out written into it, as "Get terrain in Offline maps" is, so that it adds
        // little to the card's height.
        <p role="status" className="mt-0.5 text-small text-ink-muted">
          {full
            ? `${RANGE_MOST} ranges are shown, as many as can be at once. Switch one off in its card, or hide them all, to show this one.`
            : `${count} ranges are shown on the map${shownNames.length === count ? `: ${listed(shownNames)}` : ""}.${reachesTogether > 1 ? " Where their reaches overlap, the colour is the strongest of them." : ""}`}{" "}
          <button
            type="button"
            onClick={onHideAll}
            className="font-medium text-primary underline underline-offset-2 hover:no-underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
          >
            Hide all ranges
          </button>
        </p>
      ) : null}
      {on ? (
        <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)] gap-2.5">
          <Segmented
            label="Shown"
            value={prefs.reach ? "reach" : "sight"}
            onChange={(next) => onPrefs((current) => ({ ...current, reach: next === "reach" }))}
            options={SHOWN_OPTIONS}
          />
          <Segmented
            label="The other station"
            value={prefs.station}
            onChange={(next) => onPrefs((current) => ({ ...current, station: next }))}
            options={STATION_OPTIONS}
          />
          {handheld ? (
            <Field label="Surroundings" hint={SURROUNDINGS_HINT} className="max-w-80">
              {(ids) => (
                <Select
                  {...ids}
                  value={prefs.among}
                  onChange={(next) => onPrefs((current) => ({ ...current, among: next }))}
                  options={SURROUNDINGS_CHOICES.map(({ value, label }) => ({ value, label }))}
                />
              )}
            </Field>
          ) : null}
          {aerial.listed ? null : (
            <div className="max-w-44">
              <NumberField
                label="Repeater aerial"
                value={prefs.assumedAerial}
                min={0}
                max={RANGE_MAX_HEIGHT_METERS}
                unit="m"
                onChange={(assumedAerial) => onPrefs((current) => ({ ...current, assumedAerial }))}
              />
            </div>
          )}
          <p className="tabular text-small text-ink-muted">
            {what} {handheld ? `${radioAssumptions(handheld, "repeater")}. ` : ""}
            {clutter ? `${clutter}. ` : ""}Repeater aerial {formatHeight(aerial.meters)} above the ground,{" "}
            {aerial.listed ? "as listed" : "assumed: its list gives no height"}. {station.name} {formatHeight(station.meters)}:{" "}
            {station.about}. Out to {formatReach(RANGE_MAX_METERS)}.
          </p>
          {handheld && range.data && !reached && range.data.coverage !== "none" ? (
            <p className="text-small text-ink-muted">
              This Outpost's server worked out line of sight only, so that is what is shown. Updating Outpost adds the handheld's reach.
            </p>
          ) : null}

          <div aria-live="polite">
            {range.isPending ? (
              <p className="flex items-center gap-2 text-small text-ink-muted">
                <Spinner label="Working out the range" /> Working out the range from the terrain
              </p>
            ) : range.isError ? (
              <Notice
                tone="danger"
                icon={<CircleAlert />}
                title="The range could not be worked out"
                action={
                  <Button size="sm" variant="ghost" onClick={() => range.refetch()}>
                    Try again
                  </Button>
                }
              >
                {errorMessage(range.error)}
              </Notice>
            ) : reading ? (
              <div className="grid gap-1 text-small">
                <p className="font-medium text-ink">{reading.title}</p>
                {reading.furthest ? <p className="text-ink">{reading.furthest}</p> : null}
                {reading.typicalMeans ? <p className="text-ink-muted">{reading.typicalMeans}</p> : null}
                {reading.promise ? <p className="text-ink-muted">{reading.promise}</p> : null}
                {range.data && range.data.coverage !== "none" ? <RangeKey typical={Boolean(reading.typicalMeans)} reach={reached} /> : null}
                {reading.note ? (
                  <p className="text-ink-muted">
                    {reading.note}{" "}
                    {onOpenOffline && reading.needsTerrain ? (
                      <button
                        type="button"
                        onClick={onOpenOffline}
                        className="font-medium text-primary underline underline-offset-2 hover:no-underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
                      >
                        Get terrain in Offline maps
                      </button>
                    ) : null}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          <details className="group">
            <summary className="flex min-h-11 cursor-default items-center gap-2 py-1 text-small font-medium text-ink marker:content-none hover:text-primary [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden className="size-4 text-ink-muted transition-transform group-open:rotate-90" />
              What this is, and is not
            </summary>
            {/* The long account scrolls inside the card rather than growing it over the map. */}
            <ScrollBox
              label="What this is, and is not"
              className="scroll-quiet grid max-h-56 gap-1.5 overflow-y-auto pb-1 pl-6 text-small text-ink-muted"
            >
              {reading?.sentences.map((sentence) => (
                <p key={sentence}>{sentence}</p>
              ))}
              {reached && answer?.reach ? (
                <RepeaterReachWords radio={rangeRadio(answer.reach.radio).name} />
              ) : (
                <>
                  <p>
                    An estimate of line of sight only: along {RANGE_BEARINGS} bearings, which ground a station at the height above would be
                    in sight of the repeater's aerial from, on an Earth of 4/3 radius, as the line-of-sight check uses.
                  </p>
                  <p>
                    It takes no account of transmitter power, aerial gain or pattern, frequency, buildings and trees, or signals bending
                    over ridges. A repeater may be heard from ground left clear and not heard from shaded ground.
                  </p>
                  <p>
                    The shaded ground is in sight of the aerial; ground left clear is hidden by nearer ground, or too far. The grey rings
                    are 10, 25, 50 and 100 km from the aerial, drawn out to the first beyond the furthest ground in sight. The dashed circle
                    is the typical range: half the directions round the aerial reach further, half not as far.
                  </p>
                </>
              )}
              <p>
                With no terrain the dashed circle is the smooth-Earth radio horizon, about 4.12 × (√h1 + √h2) km for heights in metres above
                the ground around them.
              </p>
              {terrain ? <p>{terrain}</p> : null}
              {range.data && range.data.coverage !== "none" && !reached ? <p>{RANGE_ACCURACY}</p> : null}
            </ScrollBox>
          </details>
          {range.data && range.data.coverage !== "none" ? (
            <details className="group/why">
              <summary className="flex min-h-11 cursor-default items-center gap-2 py-1 text-small font-medium text-ink marker:content-none hover:text-primary [&::-webkit-details-marker]:hidden">
                <ChevronRight aria-hidden className="size-4 text-ink-muted transition-transform group-open/why:rotate-90" />
                Why this shape: look along one direction
              </summary>
              <div className="pb-1">
                <RangeWhy range={range.data} aerialName="the repeater" />
              </div>
            </details>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/**
 * What a handheld's reach into a repeater is and is not, behind "What this is, and is not": the point range's account
 * (`ReachWords` in maps/radio/point-range.tsx) for the way into a repeater, and the assumption made at its end.
 */
function RepeaterReachWords({ radio }: { radio: string }) {
  return (
    <>
      <p>
        Where a {radio} at the height above should get its signal into the repeater: along {RANGE_BEARINGS} bearings, from the handheld's
        usual figures (its frequency, power and aerial held at the head), the shape of the ground between on an Earth of 4/3 radius, and
        what stands on it. A signal bends over a ridge and is still heard behind it, weaker, so the reach goes beyond the ground in sight;
        houses, works and woods along the way and round the handheld take some of it.
      </p>
      <p>
        The way in is the one worked out: a repeater sends with far more power than a handheld, so if it hears you, you will usually hear
        it. At the repeater an aerial a little better than a handheld's is assumed ({REPEATER_END.gainDbi} dBi), at the height listed; its
        list gives no power or gain to go on, and a real one may do better.
      </p>
      <p>{REACH_ESTIMATE}</p>
      <p>
        Strength is shown by colour, as the key's bar names it: weak may be scratchy and a few steps can lose it; good should be clear;
        strong has room to spare. Ground left clear is out of reach. The grey rings are 10, 25, 50 and 100 km from the aerial, drawn out to
        the first beyond the furthest reach. The dashed circle is the usual reach: how far out at least half of all directions are still
        within reach. "Why this shape" shows the line of sight along one direction, and what the reach says there.
      </p>
      <p>
        {REACH_ACCURACY} The method is the ITU's for signals over hills and among buildings (ITU-R P.1812 and P.526); the guide gives the
        figures.
      </p>
    </>
  );
}
