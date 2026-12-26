/**
 * "Estimated radio range from here": the outline a repeater's range draws, for any point on the map, chosen from the
 * menu a long press or a right-click opens. For working out what a radio could reach from a hilltop or a planned site.
 *
 * It is the repeaters' estimate and nothing new: the same answer from `/api/maps/sight-range` (how far out a station at
 * a stated height stays in sight of the aerial over the installed terrain, bearing by bearing), drawn by the same
 * layers and read out in the same words (`repeaters/map/range.ts`). Only the aerial is the person's: how high it is
 * above the ground here, a handheld's 1.5 m unless told otherwise. One point at a time; the heights are remembered on
 * this device.
 *
 * Line of sight alone was found far too strict near a summit, so a radio can be chosen (a 2 m handheld unless told
 * otherwise): the answer then carries where that radio would still reach, graded strong, good or weak, and the map,
 * the words, the printed page and the files show the reach in the place of the ground in sight (`drawnRange`). "Line
 * of sight only" is the range as it always was; the why view stays line of sight and says what the reach adds.
 *
 * Once the range is known the card counts the repeaters held that stand inside it, and lists them (`range-repeaters.tsx`):
 * the whole-coverage view from a hilltop.
 *
 * A fresh point takes the server a second or two (reading the terrain out to 100 km), so it is asked a line at a time
 * (`use-range-lines.ts`): the card shows how far along it is, and the map draws the near ground first. Other heights
 * at the same point are quick, and while they are worked out the last answer stays on the map, faded.
 */
import {
  isRangeRadioId,
  isReachAmong,
  isReachSurroundings,
  RANGE_BEARINGS,
  RANGE_MAX_HEIGHT_METERS,
  RANGE_MAX_METERS,
  RANGE_RADIOS,
  RANGE_STATIONS,
  type RangeRadioId,
  type RangeStationId,
  type ReachAmong,
  rangeRadio,
  reachAmongFrom,
  type SightRange,
} from "@outpost/shared";
import { ChevronDown, ChevronRight, ChevronUp, CircleAlert, Download, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { Progress, Segmented, Select, Spinner } from "@/components/ui/misc";
import { ShareCodeButton } from "@/features/qr/share-code";
import {
  chosenSurroundingsWords,
  describeRangeTerrain,
  drawnRange,
  formatHeight,
  formatKm,
  formatReach,
  isReachDrawn,
  RANGE_ACCURACY,
  REACH_ACCURACY,
  REACH_ESTIMATE,
  radioAssumptions,
  rangeFitBounds,
  readRange,
  SURROUNDINGS_CHOICES,
  SURROUNDINGS_HINT,
  stationOf,
} from "@/features/repeaters/map/range";
import { RangeKey } from "@/features/repeaters/map/range-key";
import { errorMessage } from "@/lib/api";
import type { LatLon } from "@/lib/map/geo";
import { readStored } from "@/lib/map/view";
import { useDebounced } from "@/lib/use-debounced";
import { cn } from "@/lib/utils";
import { useBackLayer } from "../back/use-back";
import { useStoredState } from "../hooks";
import type { MapEngine } from "../map/engine";
import { MapCard, useCardKeys } from "../map-chrome";
import { mapCard } from "../ui";
import { dockedCardRoom } from "../use-map-padding";
import { downloadText, rangeFileName, rangeShapes } from "./range-files";
import { GPS_TRACK_POINTS_WARNING, prepareRangeFiles } from "./range-files-worker";
import { RangeRepeaters } from "./range-repeaters";
import { RangeWhy } from "./range-why";
import { NumberField } from "./sight-panel";
import { type RangeWork, useStreamedSightRange } from "./use-range-lines";

/** A radio held in the hand: the height the other end is assumed at too, unless chosen otherwise. */
export const POINT_AERIAL_DEFAULT_METERS = 1.5;
/**
 * Heights are asked about once they have stopped changing for this long: a height typed or stepped through (1, 1.5,
 * 5, 10) or the other station tapped twice asks once, not once for each. What was asked and is no longer wanted is
 * given up, and the server stops working on it.
 */
export const POINT_RANGE_SETTLE_MS = 300;
export const POINT_RANGE_PREFS_KEY = "outpost.maps.pointRange";
/** The radio a range is worked out for unless another is chosen: the commonest set in a walker's pocket. */
export const POINT_RADIO_DEFAULT: RangeRadioId = "vhf";

/** The heights and the radio a point's range is worked out with: what is remembered here and what a link carries. */
export interface PointRangePrefs {
  aerial: number;
  station: RangeStationId;
  /** The radio whose reach is shaded, or null for line of sight only. */
  radio: RangeRadioId | null;
  /** Where the reach takes its surroundings from (`REACH_AMONG`): the installed map, or one kind everywhere. */
  among: ReachAmong;
}

export const DEFAULT_POINT_RANGE_PREFS: PointRangePrefs = {
  aerial: POINT_AERIAL_DEFAULT_METERS,
  station: "handheld",
  radio: POINT_RADIO_DEFAULT,
  among: "map",
};

const isAerial = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= RANGE_MAX_HEIGHT_METERS;
const isStation = (value: unknown): value is RangeStationId => RANGE_STATIONS.some((station) => station.id === value);

export const isPointRangePrefs = (value: unknown): value is PointRangePrefs =>
  typeof value === "object" &&
  value !== null &&
  isAerial((value as PointRangePrefs).aerial) &&
  isStation((value as PointRangePrefs).station) &&
  "radio" in value &&
  ((value as PointRangePrefs).radio === null || isRangeRadioId((value as PointRangePrefs).radio)) &&
  isReachAmong((value as PointRangePrefs).among);

/**
 * What is stored, made into the present shape. Before the radio was chosen only the heights were kept: they are kept,
 * and the radio is the default one, since the range was found far too strict as line of sight alone. A radio chosen
 * (line of sight only among them) is kept. Before the map could be read the surroundings were chosen by hand
 * (`surroundings`): houses or a town are kept as chosen, and open ground, which everyone had who chose nothing,
 * becomes the map's own (`reachAmongFrom`).
 */
export function migratePointRangePrefs(value: unknown): PointRangePrefs {
  if (isPointRangePrefs(value)) return value;
  const old = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    aerial: isAerial(old.aerial) ? old.aerial : DEFAULT_POINT_RANGE_PREFS.aerial,
    station: isStation(old.station) ? old.station : DEFAULT_POINT_RANGE_PREFS.station,
    radio:
      isRangeRadioId(old.radio) || ("radio" in old && old.radio === null)
        ? (old.radio as RangeRadioId | null)
        : DEFAULT_POINT_RANGE_PREFS.radio,
    among: reachAmongFrom(old.among, old.surroundings),
  };
}

const storedPrefs = () => migratePointRangePrefs(readStored(POINT_RANGE_PREFS_KEY, (value: unknown): value is unknown => true, null));

export interface PointRangeAt {
  position: LatLon;
  /** A saved place's name, when the point is one; otherwise the coordinates say where it is. */
  name?: string;
  /** The heights and radio to work it out with, when they come with it (a shared link); otherwise the ones remembered here. */
  heights?: PointRangePrefs;
}

/**
 * The address that opens the map at a point with its range drawn, worked out with these heights and this radio: what
 * the QR code holds. Line of sight only has no `radio`, as every link did before a radio could be chosen;
 * surroundings taken from the map have no `surroundings`, and ones chosen by hand (open ground among them) name it.
 */
export function pointRangePath(at: PointRangeAt, heights: PointRangePrefs): string {
  const params = new URLSearchParams({
    lat: at.position.lat.toFixed(5),
    lon: at.position.lon.toFixed(5),
    z: "12",
    range: String(heights.aerial),
    station: heights.station,
  });
  if (heights.radio) params.set("radio", heights.radio);
  if (heights.radio && heights.among !== "map") params.set("surroundings", heights.among);
  if (at.name) params.set("name", at.name);
  return `/maps?${params.toString()}`;
}

/**
 * The point, name, heights and radio of a range from an address made by `pointRangePath`, or null if it holds none. A
 * link with no radio (every link made before one could be chosen) is line of sight only, so it shows what it showed;
 * one with no surroundings takes them from the map where it is opened (before the map could be read, such a link
 * was worked out over open ground), and one that names them, open ground among them, is that choice everywhere.
 */
export function readPointRangePath(params: URLSearchParams): PointRangeAt | null {
  const aerialText = params.get("range");
  if (aerialText === null) return null;
  const lat = Number(params.get("lat"));
  const lon = Number(params.get("lon"));
  const aerial = Number(aerialText);
  const station = params.get("station") ?? "handheld";
  const radio = params.get("radio");
  if (!(params.get("lat") && params.get("lon") && Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null;
  if (!(aerialText !== "" && aerial >= 0 && aerial <= RANGE_MAX_HEIGHT_METERS)) return null;
  if (!isStation(station)) return null;
  if (radio !== null && !isRangeRadioId(radio)) return null;
  const surroundings = params.get("surroundings");
  if (surroundings !== null && !isReachSurroundings(surroundings)) return null;
  const name = params.get("name")?.trim().slice(0, 120);
  return {
    position: { lat, lon },
    ...(name ? { name } : {}),
    heights: { aerial, station, radio, among: radio && surroundings ? surroundings : "map" },
  };
}

/** The choice of radio: line of sight only, then each radio by name. */
const LINE_OF_SIGHT = "sight";
const RADIO_OPTIONS = [
  { value: LINE_OF_SIGHT, label: "Line of sight only" },
  ...RANGE_RADIOS.map((radio) => ({ value: radio.id as string, label: radio.name })),
];

export interface PointRange {
  /** Takes the range away. */
  stop(): void;
  /** Shows the range from this point (one at a time). */
  start(at: PointRangeAt): void;
  /** The card while a range is shown, or null. */
  card: ReactNode | null;
  /**
   * The outline to draw with the repeaters' outlines, once it is known: the near part while the rest is worked out,
   * and the last answer, faded (`dim`), while other heights are.
   */
  outline: { range: SightRange; name: string; dim?: boolean } | null;
}

/**
 * How far down the map the keys over the top of it reach (the grey line's, the ranges'), with a gap, or 0 when none
 * shows. On a phone the camera keeps only the search bar clear, and the reach was fitted into the map with its top under
 * the keys (outpost-6dsx).
 */
function keysFoot(): number {
  const map = document.querySelector(".outpost-map")?.getBoundingClientRect();
  const keys = document.querySelector(".outpost-furniture-notice")?.getBoundingClientRect();
  if (!map || !keys || keys.height <= 0) return 0;
  return Math.max(0, Math.round(keys.bottom - map.top + 8));
}

export function usePointRange({
  engine,
  where,
  onOpenOffline,
}: {
  engine: MapEngine | null;
  /** The point's coordinates in the readout's format, for the card. */
  where: (position: LatLon) => string;
  onOpenOffline?: () => void;
}): PointRange {
  const [at, setAt] = useState<PointRangeAt | null>(null);
  // The card is short unless asked: where it is from and the answer, so that the outline has the map. The heights
  // and what the estimate is are a press away.
  const [details, setDetails] = useState(false);
  const [why, setWhy] = useState(false);
  // Folded to two short lines once taken up, as a repeater's range is: the shading is what was asked for, and on a
  // phone the whole card took three fifths of the screen. The answer in full is a press away.
  const [folded, setFolded] = useState(true);
  // Opened, the drawing of why the shape is as it is is brought into view: it was below the fold of the card.
  const whyDrawing = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (why) whyDrawing.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [why]);
  const [initial] = useState(storedPrefs);
  const [prefs, setPrefs] = useStoredState<PointRangePrefs>(POINT_RANGE_PREFS_KEY, isPointRangePrefs, initial);
  // Heights being typed or tapped through are asked about once they settle; ones that came with a shared range, at once.
  const settled = useDebounced(prefs, POINT_RANGE_SETTLE_MS);
  const [given, setGiven] = useState<PointRangePrefs | null>(null);
  const asked =
    given !== null &&
    given.aerial === prefs.aerial &&
    given.station === prefs.station &&
    given.radio === prefs.radio &&
    given.among === prefs.among
      ? given
      : settled;
  const station = stationOf(prefs.station);
  const chosenRadio = prefs.radio ? rangeRadio(prefs.radio) : null;
  const range = useStreamedSightRange(
    at?.position ?? null,
    asked.aerial,
    stationOf(asked.station).meters,
    asked.radio,
    asked.radio ? asked.among : "map",
  );
  // The answer for the heights asked, not one kept on the map while they are worked out.
  const answer = range.stale ? undefined : range.data;
  // What is drawn and said of it: with a radio, its reach in the place of the ground in sight (`drawnRange`). An older
  // server that knows no radio gives none, and line of sight is drawn and said, as before.
  const shown = answer ? drawnRange(answer) : undefined;
  const reached = shown ? isReachDrawn(shown) : false;
  // Surroundings chosen by hand, said with the heights; the map's own are said beside the answer, as it says them.
  const clutter = chosenRadio ? chosenSurroundingsWords(prefs.among) : null;

  // Once the outline is known, all of it is brought into view, clear of the card; again for another radio, whose reach
  // can be much further or nearer than the last.
  const card = useRef<HTMLDivElement>(null);
  const fitted = useRef<string | null>(null);
  useEffect(() => {
    if (!engine || !shown || !at) return;
    const key = `${at.position.lat},${at.position.lon},${shown.reach?.radio ?? ""},${shown.reach?.clutter ?? ""},${shown.reach?.surroundings ?? ""}`;
    if (fitted.current === key) return;
    fitted.current = key;
    const clearBottom = (card.current?.closest(".outpost-map-card")?.getBoundingClientRect().height ?? 0) + 16;
    engine.fitBounds(rangeFitBounds(shown), {
      clearBottom,
      maxZoom: 13,
      keepClear: { top: keysFoot() },
      dockedBottom: dockedCardRoom(card.current),
    });
  }, [engine, shown, at]);

  const name = at?.name ?? "Estimated range";
  // What the map draws: the near part while the rest is read, else the answer, or the last one faded while other
  // heights are worked out. The same object until that or the name changes, so it is not drawn again on every render.
  const part = range.working?.part ?? null;
  const drawn = part ?? range.data;
  const dim = !part && range.stale;
  const outline = useMemo(() => (at && drawn ? { range: drawnRange(drawn), name, dim } : null), [at, drawn, name, dim]);
  const reading = shown ? readRange(shown, "here") : null;
  const terrain = answer ? describeRangeTerrain(answer) : null;
  const ground = (answer ?? drawn)?.groundMeters;
  // The files are made only when a download is pressed (broken ground takes a while), off the page, and can be stopped.
  // They hold what the map draws: with a radio, the ground within its reach (range-files.ts).
  const filesInput = useMemo(
    () =>
      shown && rangeShapes(shown)
        ? {
            range: shown,
            name,
            aerialMeters: shown.aerialMeters,
            station: `${station.name.toLowerCase()}, ${formatHeight(shown.stationMeters)}`,
          }
        : null,
    [shown, name, station.name],
  );
  const [preparing, setPreparing] = useState<{ label: string; stop: AbortController } | null>(null);
  const [fileNote, setFileNote] = useState<{ tone: "note" | "error"; text: string } | null>(null);
  // Another answer, or the card put away: a file still being made is no longer wanted.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run again for each new answer, to stop what was asked of the last
  useEffect(
    () => () => {
      setPreparing((current) => {
        current?.stop.abort();
        return null;
      });
      setFileNote(null);
    },
    [filesInput],
  );
  const download = (extension: "gpx" | "kml", label: string, type: string) => {
    if (!filesInput) return;
    const stop = new AbortController();
    setPreparing({ label, stop });
    setFileNote(null);
    prepareRangeFiles(filesInput, stop.signal)
      .then((files) => {
        if (!files) return;
        downloadText(rangeFileName(name, extension), files[extension], type);
        if (extension === "gpx" && files.trackPoints > GPS_TRACK_POINTS_WARNING)
          setFileNote({
            tone: "note",
            text: `The GPX holds ${files.trackPoints.toLocaleString("en-GB")} track points: some GPS units keep fewer than that in a track and will cut it. Other map apps read all of it.`,
          });
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === "AbortError") return;
        setFileNote({ tone: "error", text: errorMessage(error) });
      })
      .finally(() => setPreparing((current) => (current?.stop === stop ? null : current)));
  };

  const close = () => {
    setAt(null);
    fitted.current = null;
  };
  // Back puts the range away, folded or whole: registered here, in the same drawing as the range is asked for, since the
  // folded card is not a MapCard and had no entry at all (outpost-zt8d).
  useBackLayer(at ? "card:range" : null, close);
  // On a wide screen Escape closes it folded, as it does open (the MapCard's own): the folded card is not a MapCard, and
  // took no Escape (outpost-6dsx).
  useCardKeys(at && folded ? close : undefined, card);
  const short = range.isError
    ? "The range could not be worked out"
    : range.working
      ? workingWords(range.working)
      : (reading?.short ?? "Working out the range");
  const content = !at ? null : folded ? (
    <section aria-label="Estimated radio range" className={cn(mapCard, "py-1.5")}>
      <div ref={card} className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 text-body font-semibold text-ink">Estimated radio range</h2>
        <Button variant="ghost" size="icon-sm" aria-label="Show the details" aria-expanded={false} onClick={() => setFolded(false)}>
          <ChevronUp />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Stop showing this range" onClick={close} className="-mr-1.5 max-w-none">
          <X />
        </Button>
      </div>
      <p className="tabular text-small text-ink-muted" aria-live="polite">
        {short}
      </p>
      {range.working ? (
        <Progress value={range.working.done} label="Working out the range" className="mt-1 mb-0.5 h-1 animate-reveal" />
      ) : null}
    </section>
  ) : (
    <MapCard
      title="Estimated radio range"
      onClose={close}
      back={false}
      // Escape closes it as its close button does: held to Back's rule, it took no Escape at all (outpost-6dsx).
      escapeCloses
      closeLabel="Stop showing this range"
      action={
        <Button variant="ghost" size="icon-sm" aria-label="Show less" aria-expanded onClick={() => setFolded(true)} className="-mt-1">
          <ChevronDown />
        </Button>
      }
    >
      <div ref={card} className="mt-1 grid grid-cols-[minmax(0,1fr)] gap-2.5">
        <p className="tabular text-small text-ink-muted">
          From {at.name ? `“${at.name}”, ` : ""}
          {where(at.position)}
          {ground !== null && ground !== undefined ? `, ground ${formatHeight(ground)} above sea level` : ""}
        </p>

        <div aria-live="polite">
          {range.working ? (
            <RangeWorking work={range.working} stale={range.stale} />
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
              {answer && answer.coverage !== "none" ? <RangeKey typical={Boolean(reading.typicalMeans)} reach={reached} /> : null}
              {reading.note ? (
                <p className="text-ink-muted">
                  {reading.note}{" "}
                  {onOpenOffline && reading.needsTerrain ? (
                    <button
                      type="button"
                      onClick={onOpenOffline}
                      className="font-medium text-primary underline underline-offset-2 hover:no-underline max-md:inline-flex md:pointer-coarse:inline-flex max-md:min-h-11 md:pointer-coarse:min-h-11 max-md:items-center md:pointer-coarse:items-center"
                    >
                      Get terrain in Offline maps
                    </button>
                  ) : null}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* The whole-coverage view: which of the repeaters held stand inside what the map shades. */}
        {shown ? (
          <RangeRepeaters range={shown} station={`${/^[aeiou]/i.test(station.name) ? "an" : "a"} ${station.name.toLowerCase()}`} />
        ) : null}

        {answer && answer.coverage !== "none" ? (
          <>
            <button
              type="button"
              aria-expanded={why}
              onClick={() => setWhy((open) => !open)}
              className="flex min-h-11 items-center gap-2 text-left text-small font-medium text-ink hover:text-primary"
            >
              <ChevronRight aria-hidden className={cn("size-4 text-ink-muted transition-transform", why && "rotate-90")} />
              Why this shape: look along one direction
            </button>
            {why ? (
              <div ref={whyDrawing} className="scroll-mb-3">
                <RangeWhy range={answer} />
              </div>
            ) : null}
          </>
        ) : null}
        <div className="flex flex-wrap items-center gap-1">
          {/* The link carries the point and the heights; the phone's Outpost works the outline out again and draws it. */}
          <ShareCodeButton
            target={{
              name: name === "Estimated range" ? "this range" : `the range from ${name}`,
              outpostPath: pointRangePath(at, prefs),
              geo: at.position,
              outpostNote: `It opens the map at the point with the range drawn, worked out there for ${chosenRadio ? `a ${chosenRadio.name} with ` : ""}your aerial at ${formatHeight(prefs.aerial)} and ${station.name.toLowerCase()} at the other end${chosenRadio ? "" : ", line of sight only"}${chosenRadio && prefs.among !== "map" ? `, with ${SURROUNDINGS_CHOICES.find((each) => each.value === prefs.among)!.words} everywhere` : ""}.`,
            }}
          />
          {/* The range itself, for other map apps (the ground in sight or within reach, the outline, the typical circle): made here from the answer on screen. */}
          {preparing ? (
            <span className="flex items-center gap-2 text-small text-ink-muted" role="status">
              <Spinner label={`Preparing the ${preparing.label} file`} /> Preparing the file…
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  preparing.stop.abort();
                  setPreparing(null);
                }}
              >
                Cancel
              </Button>
            </span>
          ) : filesInput ? (
            (
              [
                ["gpx", "GPX", "application/gpx+xml"],
                ["kml", "KML", "application/vnd.google-earth.kml+xml"],
              ] as const
            ).map(([extension, label, type]) => (
              <Button
                key={extension}
                size="sm"
                variant="ghost"
                aria-label={`Download the range as ${label}`}
                onClick={() => download(extension, label, type)}
              >
                <Download /> {label}
              </Button>
            ))
          ) : null}
        </div>
        {fileNote ? (
          <p
            className={cn("text-small", fileNote.tone === "error" ? "text-danger" : "text-ink-muted")}
            role={fileNote.tone === "error" ? "alert" : "status"}
          >
            {fileNote.text}
          </p>
        ) : null}

        <button
          type="button"
          aria-expanded={details}
          onClick={() => setDetails((open) => !open)}
          className="flex min-h-11 items-center gap-2 text-left text-small font-medium text-ink hover:text-primary"
        >
          <ChevronRight aria-hidden className={cn("size-4 text-ink-muted transition-transform", details && "rotate-90")} />
          Heights and details: {chosenRadio ? `${chosenRadio.name}, ` : ""}your aerial {formatHeight(prefs.aerial)},{" "}
          {station.name.toLowerCase()} at the other end
        </button>

        {details ? (
          <>
            <Field
              label="Radio"
              hint={chosenRadio ? radioAssumptions(chosenRadio) : "The ground in strict line of sight, for any radio"}
              className="max-w-80"
            >
              {(ids) => (
                <Select
                  {...ids}
                  value={prefs.radio ?? LINE_OF_SIGHT}
                  onChange={(next) => setPrefs((current) => ({ ...current, radio: isRangeRadioId(next) ? next : null }))}
                  options={RADIO_OPTIONS}
                />
              )}
            </Field>
            {chosenRadio ? (
              <Field label="Surroundings" hint={SURROUNDINGS_HINT} className="max-w-80">
                {(ids) => (
                  <Select
                    {...ids}
                    value={prefs.among}
                    onChange={(next) => setPrefs((current) => ({ ...current, among: next }))}
                    options={SURROUNDINGS_CHOICES.map(({ value, label }) => ({ value, label }))}
                  />
                )}
              </Field>
            ) : null}
            {chosenRadio && answer && !reached && answer.coverage !== "none" ? (
              <p className="text-small text-ink-muted">
                This Outpost's server worked out line of sight only, so that is what is shown. Updating Outpost adds the radio's reach.
              </p>
            ) : null}
            <div className="flex flex-wrap items-end gap-2.5">
              <div className="w-40">
                <NumberField
                  label="Your aerial"
                  value={prefs.aerial}
                  min={0}
                  max={RANGE_MAX_HEIGHT_METERS}
                  unit="m"
                  onChange={(next) => setPrefs((current) => ({ ...current, aerial: next }))}
                />
              </div>
              <Segmented
                label="The other station"
                value={prefs.station}
                onChange={(next) => setPrefs((current) => ({ ...current, station: next }))}
                options={RANGE_STATIONS.map((option) => ({ value: option.id, label: option.name }))}
              />
            </div>
            <p className="tabular text-small text-ink-muted">
              {chosenRadio ? `${chosenRadio.name}.` : "Line of sight only."} {clutter ? `${clutter}. ` : ""}Your aerial{" "}
              {formatHeight(prefs.aerial)} above the ground here (1.5 m is a radio held in the hand; give a mast's height if it is on one).{" "}
              {station.name} {formatHeight(station.meters)}: {station.about}. Out to {formatReach(RANGE_MAX_METERS)}.
            </p>

            <details className="group">
              <summary className="flex min-h-11 cursor-default items-center gap-2 py-1 text-small font-medium text-ink marker:content-none hover:text-primary [&::-webkit-details-marker]:hidden">
                <ChevronRight aria-hidden className="size-4 text-ink-muted transition-transform group-open:rotate-90" />
                What this is, and is not
              </summary>
              <div className="scroll-quiet grid max-h-56 gap-1.5 overflow-y-auto pb-1 pl-6 text-small text-ink-muted">
                {reading?.sentences.map((sentence) => (
                  <p key={sentence}>{sentence}</p>
                ))}
                {reached && shown?.reach ? (
                  <ReachWords radio={rangeRadio(shown.reach.radio).name} />
                ) : (
                  <>
                    <p>
                      The ground a radio here can see over the terrain: along {RANGE_BEARINGS} bearings, which ground the other station
                      would be in sight of your aerial from, on an Earth of 4/3 radius, as the line-of-sight check and the repeaters' range
                      use. It is not a circle, because a hill blocks one side and not another.
                    </p>
                    <p>
                      It is an estimate, not a promise. It takes no account of power, the band, aerials, woods and buildings, or signals
                      bending over ridges: radio often reaches less than this, and sometimes more. Choose a radio to see where it would
                      still reach over a ridge.
                    </p>
                    <p>
                      The shaded ground is in sight of your aerial; ground left clear is hidden by nearer ground, as the slopes just below a
                      summit usually are. The grey rings are 10, 25, 50 and 100 km from here, drawn out to the first beyond the furthest
                      ground in sight. The dashed circle is the typical range: half the directions from here reach further, half not as far.
                      With no terrain it is the smooth-Earth radio horizon, a plain dashed circle, and says so.
                    </p>
                  </>
                )}
                {terrain ? <p>{terrain}</p> : null}
                {answer && answer.coverage !== "none" && !reached ? <p>{RANGE_ACCURACY}</p> : null}
              </div>
            </details>
          </>
        ) : null}
      </div>
    </MapCard>
  );

  return {
    start(next) {
      fitted.current = null;
      setDetails(false);
      setWhy(false);
      setFolded(true);
      const { heights, ...point } = next;
      setGiven(heights ?? null);
      if (heights) setPrefs(heights);
      setAt(point);
    },
    stop() {
      setAt(null);
      fitted.current = null;
    },
    card: content,
    outline,
  };
}

/**
 * What a radio's reach is and is not, behind "What this is, and is not": how it is worked out, an honest line on how
 * far to trust it, and what the map shows. Nothing here claims more than the estimate can.
 */
function ReachWords({ radio }: { radio: string }) {
  return (
    <>
      <p>
        Where a {radio} here would reach a set of the same kind: along {RANGE_BEARINGS} bearings, from the radio's usual figures (its
        frequency, power and aerial held at the head, and the weakest signal it can use), the shape of the ground between on an Earth of 4/3
        radius, and what stands on it. A signal bends over a ridge and is still heard behind it, weaker, so the reach goes beyond the ground
        in sight; houses, works and woods along the way and round either radio take some of it.
      </p>
      <p>{REACH_ESTIMATE}</p>
      <p>
        The deepest shading is strong, then good; the lightest is weak, where the signal may be scratchy and a few steps can lose it. Ground
        left clear is out of reach. The edge is drawn round the outside of the reach. The grey rings are 10, 25, 50 and 100 km from here,
        drawn out to the first beyond the furthest reach. The dashed circle is the usual reach: how far out at least half of all directions
        are still within reach. “Why this shape” shows the line of sight along one direction, and what the reach says there.
      </p>
      <p>
        {REACH_ACCURACY} The method is the ITU's for signals over hills and among buildings (ITU-R P.1812 and P.526); the guide gives the
        figures.
      </p>
    </>
  );
}

/** How long the last fresh answer took on this server, in whole seconds, when it was a second or more. */
const expectSeconds = (work: RangeWork) => (work.expectMs !== null && work.expectMs >= 1000 ? Math.round(work.expectMs / 1000) : null);

/** The work in a few words, for the folded card. */
function workingWords(work: RangeWork): string {
  if (work.part) return `Drawn out to ${formatKm(work.part.maxMeters)}, working out further`;
  const seconds = expectSeconds(work);
  return seconds ? `Working out the range, about ${seconds} s` : "Working out the range";
}

/**
 * How far along the work is: a bar that fills band by band as the server reads the ground (near first), and what it
 * is doing in words. Seen only once it has taken longer than a moment, so a quick answer shows no flicker; the words
 * are read out as they change (politely, by the region round it), the bar's every step is not.
 */
function RangeWorking({ work, stale }: { work: RangeWork; stale: boolean }) {
  const seconds = expectSeconds(work);
  const what = work.part?.reach && work.part.coverage !== "none" ? "The reach" : "The ground in sight";
  return (
    <div className="grid gap-1.5 animate-reveal">
      <Progress value={work.done} label="Working out the range" />
      <p className="tabular text-small text-ink-muted">
        {work.part
          ? `${what} out to ${formatKm(work.part.maxMeters)} is drawn; working out the ground further out.`
          : `Working out the range from the ground's shape${seconds ? `, about ${seconds} s on this Outpost` : ""}.`}
        {stale && !work.part ? " The last answer stays on the map, faded, until this one is ready." : ""}
      </p>
    </div>
  );
}
