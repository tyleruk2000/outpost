/**
 * "Keep a map": the one way offline map data is added, from everywhere that offers it.
 *
 * Step 1, "Where?": a country, a part of one or a town typed in ("Chamonix is in France:
 * Rhône-Alpes (smaller) or all of France"), a country tapped on a small map of the world, or a
 * suggestion: where the map is now, home, the whole world, an area drawn on the map, a file.
 * Nothing is chosen for the person: Outpost is used anywhere.
 *
 * Step 2, "What for France?": Map (the map, its hills and its place names), Routes and Nearby
 * places, ticked; Nearby places opens to "Which kinds" (hospitals, shelters, food and supplies…),
 * each with its source as a detail line; More choices for the detail, the hills and where things
 * are kept. The source file is always one line on this view: the first time both choices (keep
 * it, or delete it once read) with their reasons, afterwards the remembered one with Change.
 * One button changes as it goes: "Check size" (which asks the map sources and, the first time,
 * reads Geofabrik's list of regions) and then "Download · 4.1 GB".
 *
 * Walking and cycling (where the add-on is installed) and Satellite pictures are ticks of step 2
 * too, each with its cost: walking and cycling is built on this device from the kept source file
 * (with the time on a Raspberry Pi, the writes to the disk, and where it works); satellite
 * pictures of an area go on to choosing the day of the picture, and of the world, NASA's picture.
 *
 * Arriving with countries (/maps/data?add=1&countries=FR,CH, from a route that needs them) opens
 * at step 2 with Routes ticked for each.
 */
import {
  type Bbox,
  boxCovers,
  formatBytes,
  layerAllowance,
  type MapDataAddRequest,
  type MapDataBundleKind,
  type MapDataPlace,
  type MapDataResponse,
  type MapDataWhereResponse,
  type MapDataWhereResult,
  type MapRegionPresetStatus,
  type OsNamesCheck,
  type ReferenceEstimate,
  type ReferenceEstimateRequest,
  type ReferenceLayersResponse,
  type ReferenceRegionDto,
  type ReferenceRegionsResponse,
  type StorageLocation,
  streetNamesAllowance,
} from "@outpost/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronRight,
  CircleAlert,
  FileUp,
  Globe,
  House,
  LocateFixed,
  Route,
  Search,
  SquareDashedMousePointer,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { Disclosure, Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Checkbox, Progress, Segmented, Spinner } from "@/components/ui/misc";
import { ChoiceList } from "@/features/downloads/choice-list";
import { locationProblem, SPACE_RESERVE_BYTES } from "@/features/downloads/location-picker";
import { useHomeCountry } from "@/features/frequencies/home-country";
import { useCatalogue, useLayersSummary, useStartDownloads } from "@/features/layers/data";
import { ApiError, api, errorMessage } from "@/lib/api";
import { countTiles } from "@/lib/map/geo";
import { isCameraView, readStored, STORAGE_KEYS } from "@/lib/map/view";
import { cn, hostOf } from "@/lib/utils";
import { estimateRegion, type RegionEstimate, useMapOverview, useMapRegions, useStartPlaces } from "../data";
import { useImagery, useStartWorld } from "../imagery/data";
import { SATELLITE_AREA_COST, SatellitePicture, WorldPictureChoice, worldLine } from "../imagery/panel";
import { detailChoices, detailLabel } from "../lib/detail";
import { fold } from "../lib/search";
import { DestinationPicker, useDestination } from "../panels/destination";
import { suggestedFileLocation } from "./country-file-choice";
import { heldKind, heldText, type NearbyKind, type NearbyPlace, nearbyKindsFor, otherRequests, SOURCE_FILE } from "./nearby-kinds";
import { OwnRoadsFile } from "./own-roads-file";
import { touchSize } from "./pattern";
import { OWN, WalkDetails, walkCostLine } from "./streets-build";
import { mapDataKeys, useAddMapData } from "./use-map-data";
import { BUNDLE_DETAILS, BUNDLE_NAMES, dayText, keptFileFor, namesText, placesIn, streetNamesOf } from "./words";
import { WorldPick } from "./world-pick";

/** A road network kept is 1 to 2% of the source file it is read from (30 MB of Great Britain's 2.2 GB). */
const ROADS_SHARE = 0.02;
/** The server refuses a map of more tiles than this. */
const MAX_TILES = 20_000_000;

/** A place chosen in step 1. */
export interface Chosen {
  type: "country" | "area" | "world";
  /** Two letters, for a country or a part of one. */
  code: string | null;
  /** "France", "Rhône-Alpes", "Chamonix valley", "The whole world". */
  name: string;
  /** For a part: its country's name. */
  countryName: string | null;
  /** Geofabrik's region for the whole country, where its list has been read. */
  regionId: string | null;
  /** A part of the country, chosen instead of all of it: routes and nearby places for it only. */
  part: { regionId: string; name: string } | null;
  bbox: Bbox | null;
}

/** What a link or a row asked for. */
export interface AddStart {
  /** One country, two letters. */
  country?: string | null;
  /** Several countries (?countries=FR,CH, from a route that needs them). */
  countries?: string[];
  /** What to tick: the bundles, or the older kinds (?kinds=roads). */
  bundles?: MapDataBundleKind[];
  /** An area drawn on the map (?bbox=w,s,e,n&name=…). */
  area?: { name: string; bbox: Bbox };
  /** The whole world's basics. */
  world?: boolean;
  /** Which kinds of nearby places to tick (?layers=hospitals): a layer, or "population". */
  layers?: string[];
  /** Places already chosen, a part of a country among them: on a phone, chosen in the bar of "Keep a map of…". */
  places?: Chosen[];
  /** Street names from OpenStreetMap ticked under Map ("Add street names" on a country's row). */
  streetNames?: boolean;
}

/** The older kinds a link may still give, as the bundles they are part of. */
export function bundlesOfKinds(kinds: string[]): MapDataBundleKind[] {
  const out = new Set<MapDataBundleKind>();
  for (const kind of kinds) {
    if (kind === "map" || kind === "terrain" || kind === "names") out.add("map");
    if (kind === "roads") out.add("routes");
    if (kind === "places") out.add("nearby");
    if (kind === "streets") out.add("walk");
    if (kind === "imagery") out.add("imagery");
  }
  return [...out];
}

type Choosable = "map" | "routes" | "nearby" | "walk" | "imagery";
const CHOOSABLE: Choosable[] = ["map", "routes", "nearby", "walk", "imagery"];

/** A where-result as a place to add for. */
export function chosenOf(result: MapDataWhereResult, part: boolean): Chosen {
  return {
    type: "country",
    code: result.country,
    name: part && result.part ? result.part.name : result.countryName,
    countryName: part && result.part ? result.countryName : null,
    regionId: result.regionId,
    part: part ? result.part : null,
    // A part's own box where the server knows it, so that a map of Kent is not a map of the United Kingdom.
    bbox: part && result.part && result.partBbox ? result.partBbox : result.bbox,
  };
}

export const WORLD: Chosen = {
  type: "world",
  code: null,
  name: "The whole world",
  countryName: null,
  regionId: null,
  part: null,
  bbox: [-180, -85, 180, 85],
};

/**
 * The ready-made map of a country (`country-fr`), or of anything of the same name. For a part
 * of a country, only a ready-made area of the part's own name (England): never the country's,
 * whose box is the whole country.
 */
export function presetFor(place: Chosen, presets: MapRegionPresetStatus[]): MapRegionPresetStatus | null {
  if (place.type === "world") return presets.find((preset) => preset.id === "world") ?? null;
  if (place.type === "area") return null;
  if (place.part) {
    const names = new Set([fold(place.part.name), fold(place.part.name.replace(/\s*\(.*\)$/, ""))]);
    return presets.find((preset) => names.has(fold(preset.name))) ?? null;
  }
  const code = place.code?.toLowerCase();
  const name = fold(place.countryName ?? place.name);
  return presets.find((preset) => preset.id === `country-${code}`) ?? presets.find((preset) => fold(preset.name) === name) ?? null;
}

/**
 * What a map of a place is called and which ready-made area it is: a country by its name and
 * `country-xx`; a part by its own name ("Kent"), as the ready-made area of that name where there
 * is one and as no ready-made area otherwise, so that it is not taken for all of its country.
 */
export function mapAreaOf(place: Chosen, preset: MapRegionPresetStatus | null): { name: string; regionId: string | undefined } {
  if (place.part) return { name: preset?.name ?? place.name, regionId: preset?.id };
  if (place.type === "country")
    return {
      name: place.countryName ?? place.name,
      regionId: preset?.id ?? (place.code ? `country-${place.code.toLowerCase()}` : undefined),
    };
  return { name: preset?.name ?? place.name, regionId: preset?.id };
}

/** The deepest detail a box can have and stay a sensible download. */
export function defaultZoom(bbox: Bbox, preset: MapRegionPresetStatus | null): number {
  if (preset) return preset.recommendedMaxZoom;
  return [14, 12, 10, 8, 6].find((zoom) => countTiles(bbox, 0, zoom) <= 1_000_000) ?? 6;
}

function SuggestionButton({ icon, title, note, onChoose }: { icon: ReactNode; title: ReactNode; note?: ReactNode; onChoose: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onChoose}
        className="flex min-h-11 w-full items-center gap-3 rounded-control px-2 py-2 text-left text-small transition-colors duration-(--duration-fast) hover:bg-surface active:bg-surface-strong focus-visible:-outline-offset-2"
      >
        <span className="shrink-0 text-ink-muted [&_svg]:size-4">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-ink">{title}</span>
          {note ? <span className="block text-micro text-ink-muted">{note}</span> : null}
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-muted" />
      </button>
    </li>
  );
}

/** Asks the server, offline, where a text, a point or a list of countries is. */
export async function whereIs(query: string): Promise<MapDataWhereResponse> {
  return api.get<MapDataWhereResponse>(`/api/maps/data/where?${query}`);
}

function useTyped(text: string) {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text), 150);
    return () => window.clearTimeout(timer);
  }, [text]);
  return settled;
}

/**
 * Whether the whole world is still offered, and its note: while its map or any of its sets is not held. Once some are
 * held, the note names those that are not ("Not held yet: nuclear power stations and research reactors").
 */
export function worldKindsMissing(
  world: MapDataPlace | undefined,
  summary: ReferenceLayersResponse | undefined,
): { offered: boolean; note: string } {
  const usual = "Countries, cities and main roads everywhere, at less detail; borders and airports";
  if (!world) return { offered: true, note: usual };
  const mapHeld = world.bundles.some((bundle) => bundle.kind === "map" && bundle.state !== "none");
  const missing = nearbyKindsFor({ type: "world" }).filter((kind) => !heldKind(kind, { type: "world" }, summary));
  const names = [...(mapHeld ? [] : ["the world map"]), ...missing.map((kind) => kind.name.charAt(0).toLowerCase() + kind.name.slice(1))];
  if (names.length === 0) return { offered: false, note: usual };
  return { offered: true, note: `Some of it is held. Not held yet: ${namesText(names)}` };
}

/** Step 1: Where? */
function Where({
  data,
  onChoose,
  onDraw,
  onImport,
  onOwnRoads,
  heading,
}: {
  data: MapDataResponse;
  onChoose: (places: Chosen[]) => void;
  onDraw: () => void;
  onImport: () => void;
  onOwnRoads: () => void;
  heading: React.RefObject<HTMLHeadingElement | null>;
}) {
  const home = useHomeCountry();
  const [text, setText] = useState("");
  const typed = useTyped(text.trim());
  const fieldId = useId();
  const found = useQuery({
    queryKey: [...mapDataKeys.all, "where", typed],
    queryFn: () => whereIs(`q=${encodeURIComponent(typed)}`),
    enabled: typed.length >= 2,
    placeholderData: keepPreviousData,
  });
  // Where the map was last left, in this browser: the first suggestion.
  const view = useMemo(() => readStored(STORAGE_KEYS.view, isCameraView, null), []);
  const here = useQuery({
    queryKey: [...mapDataKeys.all, "where", "view", view?.lat, view?.lon],
    queryFn: () => whereIs(`lat=${view!.lat.toFixed(4)}&lon=${view!.lon.toFixed(4)}`),
    enabled: view !== null && (view?.zoom ?? 0) >= 3,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const client = useQueryClient();
  /** Geofabrik's list of regions, read on the person's press: until it is, parts of countries are found only by their English names. */
  const readList = useMutation({
    mutationFn: () => api.post<ReferenceRegionsResponse>("/api/reference/regions", {}),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["layers", "regions"] });
      return client.invalidateQueries({ queryKey: mapDataKeys.all });
    },
  });
  const [picking, setPicking] = useState(false);
  const [pickFailed, setPickFailed] = useState(false);
  const pick = async (point: { lat: number; lon: number }) => {
    setPicking(true);
    setPickFailed(false);
    try {
      const answer = await whereIs(`lat=${point.lat.toFixed(4)}&lon=${point.lon.toFixed(4)}`);
      const first = answer.results[0];
      if (first) onChoose([chosenOf(first, false)]);
      else setPickFailed(true);
    } finally {
      setPicking(false);
    }
  };
  const nowAt = here.data?.results[0] ?? null;
  const world = placesIn(data).find((place) => place.type === "world");
  const layersHeld = useLayersSummary();
  const worldMissing = worldKindsMissing(world, layersHeld.data);
  const results = typed.length >= 2 ? (found.data?.results ?? []) : [];

  return (
    <div className="grid gap-5">
      <h3 ref={heading} tabIndex={-1} className="font-title text-lead text-ink focus:outline-none">
        Where?
      </h3>
      <div className="grid gap-1.5">
        <label htmlFor={fieldId} className="text-small font-medium text-ink">
          Country, region or town
        </label>
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-muted" />
          <Input
            id={fieldId}
            type="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="pl-8"
            autoComplete="off"
            enterKeyHint="search"
            placeholder="France, Bavaria, Chamonix"
          />
          {found.isFetching ? <Spinner delay className="absolute top-1/2 right-2.5 -translate-y-1/2" label="Looking" /> : null}
        </div>
        <p className="text-micro text-ink-muted">Found on this device: nothing is looked up elsewhere.</p>
      </div>

      {typed.length >= 2 ? (
        results.length === 0 && !found.isFetching ? (
          <p className="text-small text-ink-muted">Nothing is called that. Try a country's name in English, or tap it on the map.</p>
        ) : (
          <ul aria-label="Places found" className="-mx-2 grid gap-0.5">
            {results.map((result) =>
              result.type === "town" ? (
                <li key={`town-${result.name}-${result.lat}`} className="grid gap-1 px-2 py-2">
                  <p className="text-small text-ink">
                    <span className="font-medium">{result.name}</span> is in {result.countryName}
                    {result.part ? `: ${result.part.name} (smaller) or all of ${result.countryName}` : ""}.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {result.part ? (
                      <Button size="sm" className={touchSize} onClick={() => onChoose([chosenOf(result, true)])}>
                        {result.part.name}
                      </Button>
                    ) : null}
                    <Button size="sm" className={touchSize} onClick={() => onChoose([chosenOf(result, false)])}>
                      {result.part ? `All of ${result.countryName}` : result.countryName}
                    </Button>
                  </div>
                </li>
              ) : (
                <SuggestionButton
                  key={`${result.type}-${result.part?.regionId ?? result.country}`}
                  icon={<Globe />}
                  title={result.name}
                  note={result.type === "part" ? `Part of ${result.countryName}` : null}
                  onChoose={() => onChoose([chosenOf(result, result.type === "part")])}
                />
              ),
            )}
          </ul>
        )
      ) : null}
      {typed.length >= 2 && found.data && !found.data.regionsListed ? (
        <div className="grid justify-items-start gap-2" data-testid="read-regions">
          <p className="max-w-[60ch] text-small text-ink-muted">
            A part of a country (a state, a region, England) is found once Geofabrik's list of its files is read: about 500 kB from
            download.geofabrik.de, read once and kept.
          </p>
          <Button size="sm" className={touchSize} onClick={() => readList.mutate()} loading={readList.isPending}>
            Read the list of parts
          </Button>
          {readList.isError ? (
            <p role="alert" className="text-small text-danger">
              {errorMessage(readList.error)}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-1.5">
        <p className="text-small text-ink-muted" id={`${fieldId}-map`}>
          Or tap a country.
        </p>
        <div className="relative">
          <WorldPick onPick={pick} className={cn(picking && "opacity-60")} />
          {picking ? <Spinner delay className="absolute top-2 right-2" label="Finding the country" /> : null}
        </div>
        {pickFailed ? <p className="text-small text-ink-muted">No country there. Tap on land.</p> : null}
      </div>

      <ul aria-label="Suggestions" className="-mx-2 grid gap-0.5 border-t border-border pt-3">
        {nowAt ? (
          <SuggestionButton
            icon={<LocateFixed />}
            title={`Where the map is now: ${nowAt.countryName}`}
            onChoose={() => onChoose([chosenOf(nowAt, false)])}
          />
        ) : null}
        {home ? (
          <SuggestionButton
            icon={<House />}
            title={`Home: ${home.name}`}
            onChoose={() =>
              void whereIs(`countries=${home.code}`).then((answer) => answer.results[0] && onChoose([chosenOf(answer.results[0], false)]))
            }
          />
        ) : null}
        {worldMissing.offered ? (
          <SuggestionButton icon={<Globe />} title="The whole world" note={worldMissing.note} onChoose={() => onChoose([WORLD])} />
        ) : null}
        <SuggestionButton
          icon={<SquareDashedMousePointer />}
          title="Draw an area on the map"
          note="A valley, an island, the way you are going"
          onChoose={onDraw}
        />
        <SuggestionButton icon={<FileUp />} title="Import a file" note="GeoJSON, KML, GPX or a CSV of places" onChoose={onImport} />
        <SuggestionButton
          icon={<Route />}
          title="Routes from your own file"
          note="An OpenStreetMap source file (.osm.pbf) already in storage"
          onChoose={onOwnRoads}
        />
      </ul>
    </div>
  );
}

/** One tick of step 2. */
function Tick({
  name,
  detail,
  checked,
  onChange,
  trailing,
  disabled,
  children,
}: {
  name: string;
  detail: ReactNode;
  checked: boolean;
  onChange: (on: boolean) => void;
  trailing?: ReactNode;
  disabled?: boolean;
  /** What more it needs once ticked (walking and cycling's build, NASA's picture). */
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <li className="py-1">
      <TickRow id={id} checked={checked} disabled={disabled} onChange={onChange} described={["detail", ...(trailing ? ["size"] : [])]}>
        <label
          htmlFor={id}
          className={cn(
            "flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4",
            // The whole row is the target, not the 18 px box: the label's own layer covers it.
            "before:absolute before:inset-0 before:content-['']",
            disabled ? "cursor-not-allowed" : "cursor-pointer",
          )}
        >
          <span className="min-w-0">
            <span id={`${id}-name`} className={cn("block text-small font-medium", disabled ? "text-ink-muted" : "text-ink")}>
              {name}
            </span>
            <span id={`${id}-detail`} className="block text-small text-ink-muted">
              {detail}
            </span>
          </span>
          {trailing ? (
            <span id={`${id}-size`} className="tabular shrink-0 text-small text-ink-muted">
              {trailing}
            </span>
          ) : null}
        </label>
      </TickRow>
      {children}
    </li>
  );
}

/**
 * A tick and its label as one target the height of a thumb: the label (given as children) covers
 * the row with its `before:` layer, the box sits above it so a press on the box itself is the box's.
 */
function TickRow({
  id,
  checked,
  disabled,
  onChange,
  children,
  className,
  described,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean | undefined;
  onChange: (on: boolean) => void;
  children: ReactNode;
  className?: string;
  /** Named by the label's `${id}-name` alone, and described by these of its other parts (`${id}-detail`, `${id}-size`). */
  described?: string[];
}) {
  return (
    <div className={cn("relative flex min-h-11 items-start gap-3 py-2 md:min-h-9 md:pointer-coarse:min-h-11", className)}>
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
        className="z-[1] mt-0.5"
        {...(described
          ? {
              "aria-labelledby": `${id}-name`,
              ...(described.length > 0 ? { "aria-describedby": described.map((part) => `${id}-${part}`).join(" ") } : {}),
            }
          : {})}
      />
      {children}
    </div>
  );
}

/** What Check size found. */
interface Sizes {
  /** By place key. */
  map: Record<string, RegionEstimate>;
  /** Source files by region: bytes, or null where one is kept and nothing is downloaded. */
  file: Record<string, number | null>;
  names: OsNamesCheck | null;
  hosts: string[];
  /** Geofabrik's list, read on the press where it was not held. */
  regions: ReferenceRegionDto[];
  /** Nearby places from their own sources (Natural Earth, OurAirports, WorldPop…), one answer each. */
  others: ReferenceEstimate[];
}

/** What Nearby places offers for the places chosen. */
function nearbyPlaceOf(places: Chosen[]): NearbyPlace {
  const first = places[0];
  if (!first || first.type === "world") return { type: "world" };
  if (first.type === "area") return { type: "area" };
  // A part (Ohio) is held by its country's whole set or its own, never by another part's or a drawn area's.
  return places.length === 1 ? { type: "country", code: first.code, part: first.part } : { type: "country", code: null };
}

/** "“Internal storage” does not have room for the source file: 4.00 PB would be needed and 12.0 GB is free, …" */
export function noRoomWords(location: Pick<StorageLocation, "name" | "freeBytes">, what: string, bytes: number): string {
  return location.freeBytes === null
    ? `“${location.name}” does not have room for ${what} (${formatBytes(bytes)}).`
    : `“${location.name}” does not have room for ${what}: ${formatBytes(bytes)} would be needed and ${formatBytes(location.freeBytes)} is free, of which Outpost keeps ${formatBytes(SPACE_RESERVE_BYTES)} clear.`;
}

/** No connected location has room: the one with most free space said, with its figures. */
function noRoomAnywhere(what: string, bytes: number, locations: StorageLocation[]): string {
  const roomiest = locations
    .filter((location) => location.status === "available")
    .sort((a, b) => (b.freeBytes ?? 0) - (a.freeBytes ?? 0))[0];
  return roomiest
    ? `${noRoomWords(roomiest, what, bytes)} No other storage location connected has more. Free some space, connect a drive, or choose less.`
    : `No storage location is connected to keep ${what} on. Reconnect a drive, or add a location under Storage.`;
}

/** A source that asks to be told what is asking, by a short name for the tick. */
const askerName = (provider: string, name: string) =>
  provider === "osm" ? "the Overpass server" : provider === "wikidata" ? "Wikidata" : name;

const placeKey = (place: Chosen) =>
  place.type === "area" ? `area:${place.bbox?.join(",")}` : `${place.type}:${place.code ?? ""}:${place.part?.regionId ?? ""}`;

/** The dialog: a sheet from the foot of a phone. */
export function AddMapData({
  open,
  onOpenChange,
  data,
  start,
  onAdded,
  onImport,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: MapDataResponse;
  start: AddStart | null;
  onAdded?: (place: Chosen) => void;
  onImport: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Keep a map" size="lg" className="max-md:h-[calc(100dvh-2rem)]">
        {open ? (
          <Flow
            data={data}
            start={start}
            onClose={() => onOpenChange(false)}
            onAdded={onAdded}
            onImport={() => {
              onOpenChange(false);
              onImport();
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The steps of Keep a map, outside its dialog: on a phone, after "Keep a map of…" on Maps has chosen the place
 * (keep/keep-task.tsx). "Another place" goes back there rather than to the step with a field of its own.
 */
export function AddMapDataSteps(props: {
  data: MapDataResponse;
  start: AddStart;
  onClose: () => void;
  onImport: () => void;
  onAnotherPlace: () => void;
}) {
  return <Flow {...props} />;
}

function Flow({
  data,
  start,
  onClose,
  onAdded,
  onImport,
  onAnotherPlace,
}: {
  data: MapDataResponse;
  start: AddStart | null;
  onClose: () => void;
  onAdded?: ((place: Chosen) => void) | undefined;
  onImport: () => void;
  onAnotherPlace?: () => void;
}) {
  const toWhere = () => (onAnotherPlace ? onAnotherPlace() : setStep("where"));
  const navigate = useNavigate();
  // On Offline maps itself, where the progress is the next thing seen: the toast does not send the person there.
  const onOfflineMaps = useLocation().pathname.startsWith("/maps/data");
  const client = useQueryClient();
  const presets = useMapRegions(true);
  const add = useAddMapData();
  const startPlaces = useStartPlaces();
  const heading = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState<"where" | "what" | "picture" | "own-roads">("where");
  const [places, setPlaces] = useState<Chosen[]>([]);
  const [ticks, setTicks] = useState<Set<Choosable>>(new Set());
  const [hills, setHills] = useState(true);
  const [zoom, setZoom] = useState<number | null>(null);
  const [keep, setKeep] = useState<boolean | undefined>(data.countryFileChoice.keep ?? undefined);
  const firstTime = data.countryFileChoice.keep === null;
  /** The source file's line opened to its choices by Change. */
  const [changingFile, setChangingFile] = useState(false);
  /** The kinds of nearby places ticked, by id (`hospitals`, `population`). */
  const [nearby, setNearby] = useState<Set<string>>(new Set());
  /** Street names from OpenStreetMap, ticked or unticked by the person; null while it follows what else is read. */
  const [streetChoice, setStreetChoice] = useState<boolean | null>(null);
  /** Sources that may be told Outpost's name, as each asks (Wikidata, an Overpass server): ticked by the person. */
  const [agreed, setAgreed] = useState<Set<string>>(new Set());
  const summary = useLayersSummary();
  const catalogue = useCatalogue();
  const startOthers = useStartDownloads();
  /** Parts left out, by country: none left out means the whole country's one file. */
  const [leftOut, setLeftOut] = useState<Set<string>>(new Set());
  /**
   * Countries whose one whole file Geofabrik sends from a mirror on another host (Germany's), which Outpost does not
   * download from: their parts are fetched, each its own file, without the person having to choose them.
   */
  const [split, setSplit] = useState<Set<string>>(new Set());
  /** The result of Check size, where the person is looking: scrolled to when it comes, and said aloud. */
  const resultRef = useRef<HTMLDivElement>(null);
  const [sizes, setSizes] = useState<{ key: string; sizes: Sizes } | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<unknown>(null);
  /** Why Download did not start: said as that, not as a size that could not be checked. */
  const [sendError, setSendError] = useState<unknown>(null);
  const [sending, setSending] = useState(false);
  // The answer is at the foot of a long dialog: brought into view once it is drawn (a timer set as the check ended ran
  // before the answer was drawn, and on a phone left it half under the buttons).
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each answer, Check size's or Download's
  useEffect(() => {
    if (!checking) resultRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [checking, checkError, sendError]);
  /** Where a walking and cycling build works: Outpost's own disk, or another location. */
  const [workWhere, setWorkWhere] = useState(OWN);
  /** NASA's picture of the world, when Satellite pictures is ticked for the world. */
  const [worldPicture, setWorldPicture] = useState<string>();
  const imagery = useImagery();
  const startWorld = useStartWorld();
  const regionsHeld = useQuery({
    queryKey: ["layers", "regions", ""],
    queryFn: () => api.get<ReferenceRegionsResponse>("/api/reference/regions"),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const allPresets = useMemo(() => (presets.data?.groups ?? []).flatMap((group) => group.regions), [presets.data]);
  const known = placesIn(data);

  function choose(next: Chosen[], asked?: MapDataBundleKind[], layers?: string[]) {
    setPlaces(next);
    // Which kinds of nearby places: those asked for, else the usual ones not held already.
    const where = nearbyPlaceOf(next);
    const kinds = nearbyKindsFor(where);
    setNearby(
      new Set(
        (layers?.length
          ? kinds.filter((kind) => layers.includes(kind.id))
          : // The usual kinds not held; where those are all held, every kind not held (the world's nuclear stations).
            kinds.filter((kind) => kind.usual && !heldKind(kind, where, summary.data, known)).length > 0
            ? kinds.filter((kind) => kind.usual && !heldKind(kind, where, summary.data, known))
            : kinds.filter((kind) => !heldKind(kind, where, summary.data, known))
        ).map((kind) => kind.id),
      ),
    );
    // What the place holds already arrives unticked, and says so: Keep a map never adds a second copy of it by default.
    // A larger map that only shows the place at less detail (the world's, over France) is not the place's own: not held.
    const heldNow = (bundle: Choosable) => next.length > 0 && next.every((place) => heldOf(place, bundle)?.locked === true);
    const wanted: Choosable[] = asked
      ? (asked.filter((each) => (CHOOSABLE as string[]).includes(each)) as Choosable[]).filter((each) => !heldNow(each))
      : next[0]?.type === "country"
        ? (["map", "routes"] as const).filter((each) => !heldNow(each))
        : heldNow("map")
          ? next[0]?.type === "world"
            ? ["nearby"]
            : []
          : ["map"];
    // Nothing more is ticked in place of what is held: a country with its map and routes arrives with nothing ticked.
    setTicks(new Set(wanted));
    setStreetChoice(null);
    setZoom(null);
    setLeftOut(new Set());
    setSizes(null);
    setCheckError(null);
    setSendError(null);
    setStep("what");
  }

  // Arriving with a place: straight to what to add for it.
  const [applied, setApplied] = useState(false);
  const overview = useMapOverview();
  /**
   * An area a map on this device already covers at the detail it would be added at: its Map is not ticked, so
   * that adding satellite pictures of the view on screen is one tick, not a map to untick first.
   */
  const mapped = (bbox: Bbox) =>
    (overview.data?.regions ?? []).some(
      (region) =>
        region.tileType !== "terrain" &&
        region.status === "installed" &&
        // On a drive that is unplugged now, it covers nothing.
        region.available &&
        region.bounds[0] <= bbox[0] &&
        region.bounds[1] <= bbox[1] &&
        region.bounds[2] >= bbox[2] &&
        region.bounds[3] >= bbox[3] &&
        region.maxZoom >= defaultZoom(bbox, null),
    );
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the place is known
  useEffect(() => {
    if (applied || !start) return;
    // An area waits for what maps are held, to know whether to tick Map.
    if (start.area && overview.isPending) return;
    const codes = start.countries?.length ? start.countries : start.country ? [start.country] : [];
    setApplied(true);
    if (start.places?.length) return choose(start.places, start.bundles, start.layers);
    if (start.world) return choose([WORLD], start.bundles, start.layers);
    if (start.area)
      return choose(
        [{ type: "area", code: null, name: start.area.name, countryName: null, regionId: null, part: null, bbox: start.area.bbox }],
        start.bundles ?? (mapped(start.area.bbox) ? [] : ["map"]),
        start.layers,
      );
    if (codes.length === 0) return;
    void whereIs(`countries=${codes.join(",")}`).then((answer) => {
      if (answer.results.length === 0) return;
      // Several countries came from a route that needs them: their routes are what is asked for.
      choose(
        answer.results.map((result) => chosenOf(result, false)),
        start.bundles ?? (codes.length > 1 ? ["routes"] : undefined),
        start.layers,
      );
    });
  }, [start, overview.isPending]);

  // Each step's heading has the keyboard, so the step is read from its start (WCAG 2.4.3).
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each step
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  const countries = places.filter((place) => place.type === "country");
  // Nearby places: the kinds chosen, read from the source file or asked of their own sources.
  const nearbyPlace = nearbyPlaceOf(places);
  const kinds = nearbyKindsFor(nearbyPlace);
  const chosenKinds = ticks.has("nearby") ? kinds.filter((kind) => nearby.has(kind.id)) : [];
  const fileLayers = [...new Set(chosenKinds.filter((kind) => kind.provider === SOURCE_FILE).flatMap((kind) => kind.layers))];
  const askerOf = (provider: string) => catalogue.data?.providers.find((each) => each.id === provider && each.clientName);
  const otherScope =
    nearbyPlace.type === "world"
      ? {}
      : nearbyPlace.type === "area"
        ? { bbox: places[0]!.bbox! }
        : { countries: countries.flatMap((place) => (place.code ? [place.code] : [])) };
  const others: ReferenceEstimateRequest[] = otherRequests(chosenKinds, otherScope, agreed, (provider) => Boolean(askerOf(provider)));
  const unagreed = others.filter((request) => request.clientNameAgreed === false).map((request) => request.provider);
  /**
   * Street names from OpenStreetMap, under Map for countries: read from the same source file, so ticked to begin with
   * where the whole file is read for routes anyway, or where the row asked for them; never where a download of the file
   * would be for them alone, unasked, nor added to one kind of nearby place asked for from elsewhere (Layers' "Add
   * shelters"). Not offered where they are held: an update of the routes reads them again.
   */
  const streetsOffered = countries.length > 0 && countries.length === places.length;
  const streetsHeld = streetsOffered && countries.every((place) => place.code !== null && streetNamesOf(data, place.code) !== null);
  const streetsTicked = streetsOffered && !streetsHeld && (streetChoice ?? (Boolean(start?.streetNames) || ticks.has("routes")));
  const fromFile = ticks.has("routes") || ticks.has("walk") || (countries.length > 0 && fileLayers.length > 0) || streetsTicked;
  /** Walking and cycling are built from the source file: ticked, it is kept. */
  const mustKeep = ticks.has("walk");
  const keepChoice = mustKeep ? true : keep;
  const worldOptions = (imagery.data?.world ?? []).filter((option) => !option.installed && option.downloadId === null);
  const worldOption = worldOptions.find((option) => option.id === worldPicture) ?? worldOptions[0] ?? null;
  const areaPicture = ticks.has("imagery") && places[0]?.type === "area";
  /** Only satellite pictures of an area: nothing to check here, the picture is chosen next. */
  const pictureOnly = areaPicture && ticks.size === 1;
  const regionList = sizes?.sizes.regions.length ? sizes.sizes.regions : regionsHeld.data?.held ? regionsHeld.data.regions : [];
  const wholeRegion = (place: Chosen) =>
    place.regionId ?? regionList.find((region) => region.depth === 0 && region.country === place.code)?.id ?? null;
  const partsOf = (place: Chosen) => {
    const whole = wholeRegion(place);
    return place.part || !whole ? [] : regionList.filter((region) => region.parent === whole && region.depth === 1);
  };
  /** The source files to read for a place: a part, all its parts' one whole file, or the parts left ticked. */
  const filesOf = (place: Chosen): string[] => {
    if (place.part) return [place.part.regionId];
    const whole = wholeRegion(place);
    const parts = partsOf(place);
    const ticked = parts.filter((part) => !leftOut.has(part.id));
    if (parts.length > 0 && (ticked.length < parts.length || (whole !== null && split.has(whole)))) return ticked.map((part) => part.id);
    return whole ? [whole] : [];
  };
  const keptFor = (regionId: string) => keptFileFor(data, regionId);

  const presetOf = (place: Chosen) => presetFor(place, allPresets);
  const boxOf = (place: Chosen) => presetOf(place)?.bbox ?? place.bbox;
  /** The most detailed map held that covers the place's area, or null. */
  const coveringMap = (place: Chosen) => {
    const box = boxOf(place);
    if (!box) return null;
    return (
      (overview.data?.regions ?? [])
        .filter((each) => each.tileType === "vector" && each.status === "installed" && each.available && boxCovers(each.bounds, box))
        .sort((a, b) => b.maxZoom - a.maxZoom)[0] ?? null
    );
  };
  /** The row the place has on Offline maps, where it has one. */
  const rowOf = (place: Chosen) =>
    known.find((each) => place.code && each.key === `country:${place.code}`) ??
    (place.type === "world" ? known.find((each) => each.type === "world") : undefined);
  /**
   * A map held for somewhere larger that also shows this place (the world's map over France), not the place's own: the
   * finding was France said to be "held already" with a row to open that it does not have, because the world's map
   * covers it. Null where the map covering it is its own, or none covers it.
   */
  const largerMapOver = (place: Chosen) => {
    const region = coveringMap(place);
    if (!region || place.type === "area") return null;
    const own = (rowOf(place)?.items ?? []).some((item) => item.kind === "map" && item.collectionId === region.id);
    return own ? null : region;
  };
  /** The detail levels a place's map can be added at: those a larger map held does not show already. */
  const detailsFor = (place: Chosen) => {
    const larger = largerMapOver(place);
    const all = detailChoices(presetOf(place)?.recommendedMaxZoom);
    return larger ? all.filter((each) => each > larger.maxZoom && detailLabel(each) !== detailLabel(larger.maxZoom)) : all;
  };
  const zoomOf = (place: Chosen) => {
    const usual = boxOf(place) ? defaultZoom(boxOf(place)!, presetOf(place)) : 10;
    const offered = detailsFor(place);
    if (zoom !== null && (offered.length === 0 || offered.includes(zoom))) return zoom;
    // More than a larger map shows already: the usual detail where that is more, else the next level up.
    return largerMapOver(place) ? (offered.find((each) => each >= usual) ?? offered[0] ?? usual) : usual;
  };
  /**
   * What a place holds already of a bundle, in words, or null: the map that covers its area (the most detailed), the
   * routes read from the same source file, walking and cycling. Said under the tick, which arrives unticked; `locked`
   * where ticking it would only add a copy of what is held.
   */
  function heldOf(place: Chosen, bundle: Choosable): { text: string; locked: boolean } | null {
    const have = rowOf(place);
    if (bundle === "map") {
      const box = boxOf(place);
      const region = coveringMap(place);
      if (!box || !region) return null;
      if (largerMapOver(place)) {
        // Not the place's own map: more detail can be added, and there is no row of the place's to send anyone to.
        const shown = `“${region.name}”, a map you hold, already shows ${place.name} at ${detailLabel(region.maxZoom)}`;
        return detailsFor(place).length > 0
          ? { text: `${shown}. Tick Map to add ${place.name} at more detail.`, locked: false }
          : { text: `${shown}, the most there is. A map of ${place.name} would add nothing.`, locked: true };
      }
      const facts = `Held already at ${detailLabel(region.maxZoom)}, ${formatBytes(region.sizeBytes)}, on ${region.locationName}.`;
      // A drawn area held only at less detail than it would be added at (the world's overview): not held, for this.
      if (place.type === "area" && region.maxZoom < defaultZoom(box, null)) return null;
      return {
        text:
          place.type === "area"
            ? `A map you hold already covers this view. ${facts} A map of the same or less detail would add nothing.`
            : `${facts} To change its detail or add hills and heights, open ${have?.name ?? place.name} on Offline maps (Change detail…). Update in its menu brings it up to date.`,
        locked: true,
      };
    }
    if (bundle === "routes" && place.type === "country") {
      const files = filesOf({ ...place, regionId: wholeRegion(place) });
      const roads = (have?.items ?? []).find(
        (item) =>
          item.kind === "roads" &&
          item.networkId !== null &&
          item.state === "ready" &&
          (files.length === 0 || files.includes(item.regionId ?? "")),
      );
      if (!roads) return null;
      const day = dayText(roads.dataDate);
      return {
        text: `Held already${day ? `, roads from ${day}` : ""}. To bring them up to date, use Update in ${have?.name ?? place.name}'s menu on Offline maps.`,
        locked: true,
      };
    }
    if (bundle === "walk" && have?.bundles.some((each) => each.kind === "walk" && each.state === "ready"))
      return { text: `Held already. To bring it up to date, use Update in ${have.name}'s menu on Offline maps.`, locked: true };
    return null;
  }
  const heldHere = (bundle: Choosable) => (places.length === 1 && places[0] ? heldOf(places[0], bundle) : null);
  const wantsOsNames = ticks.has("map") && countries.some((place) => place.code === "GB");

  const signatureOf = (splitSet: ReadonlySet<string>) =>
    JSON.stringify({
      places: places.map(placeKey),
      ticks: [...ticks].sort(),
      hills,
      zoom,
      leftOut: [...leftOut].sort(),
      split: [...splitSet].sort(),
      world: ticks.has("imagery") ? (worldOption?.id ?? null) : null,
      nearby: chosenKinds.map((kind) => kind.id),
      streets: streetsTicked,
      others,
    });
  const signature = signatureOf(split);
  // A kept file supplies both the data and its size. Do not ask the sources, even
  // when their region list has not been kept.
  const localFiles = countries.flatMap(filesOf);
  const localOnly =
    fromFile &&
    countries.length === places.length &&
    countries.every((place) => filesOf(place).length > 0) &&
    localFiles.every((id) => keptFor(id) !== null) &&
    !ticks.has("map") &&
    !ticks.has("imagery") &&
    others.length === 0;
  const found: Sizes | null = localOnly
    ? { map: {}, file: Object.fromEntries(localFiles.map((id) => [id, null])), names: null, hosts: [], regions: regionList, others: [] }
    : sizes?.key === signature
      ? sizes.sizes
      : null;

  const checkSize = async () => {
    setChecking(true);
    setCheckError(null);
    setSendError(null);
    try {
      const hosts: string[] = [];
      let regions = regionsHeld.data?.held ? regionsHeld.data.regions : [];
      // Geofabrik's list is read on this press the first time: the press is the person's.
      if (fromFile && countries.length > 0 && regions.length === 0) {
        const list = await api.post<ReferenceRegionsResponse>("/api/reference/regions", {});
        hosts.push(hostOf(list.source, { exact: true }));
        regions = list.regions;
        void client.invalidateQueries({ queryKey: ["layers", "regions"] });
        void client.invalidateQueries({ queryKey: mapDataKeys.all });
      }
      const result: Sizes = { map: {}, file: {}, names: null, hosts, regions, others: [] };
      const splitNow = new Set(split);
      if (fromFile) {
        /** The files to read for each place, and the wholes that could be fetched as their parts instead. */
        const plan = () => {
          const ids: string[] = [];
          const kept: string[] = [];
          const wholes: string[] = [];
          for (const place of countries) {
            const whole = place.regionId ?? regions.find((region) => region.depth === 0 && region.country === place.code)?.id ?? null;
            if (place.part && !regions.some((region) => region.id === place.part!.regionId) && regions.length > 0)
              throw new Error(
                `Geofabrik's list has no part called ${place.part.name} now. Choose ${place.countryName ?? "its country"} instead.`,
              );
            const parts = place.part || !whole ? [] : regions.filter((region) => region.parent === whole && region.depth === 1);
            const ticked = parts.filter((part) => !leftOut.has(part.id));
            const files = place.part
              ? [place.part.regionId]
              : parts.length > 0 && (ticked.length < parts.length || (whole !== null && splitNow.has(whole)))
                ? ticked.map((p) => p.id)
                : whole
                  ? [whole]
                  : [];
            if (files.length === 0)
              throw new Error(`Geofabrik has no file for ${place.name}. Draw an area instead, or choose one of its parts.`);
            if (whole && files.length === 1 && files[0] === whole && parts.length > 0) wholes.push(whole);
            for (const id of files) (keptFor(id) ? kept : ids).push(id);
          }
          return { ids, kept, wholes };
        };
        let { ids, kept, wholes } = plan();
        let estimate: ReferenceEstimate | null = null;
        try {
          estimate =
            ids.length > 0
              ? await api.post<ReferenceEstimate>("/api/reference/estimate", { provider: "osm-extract", scope: { regions: ids } })
              : null;
        } catch (error) {
          // A whole country Geofabrik sends from a mirror: its parts instead, each its own file, without asking.
          if (wholes.length === 0 || !/mirror/i.test(errorMessage(error))) throw error;
          for (const whole of wholes) splitNow.add(whole);
          setSplit(new Set(splitNow));
          ({ ids, kept, wholes } = plan());
          estimate =
            ids.length > 0
              ? await api.post<ReferenceEstimate>("/api/reference/estimate", { provider: "osm-extract", scope: { regions: ids } })
              : null;
        }
        for (const id of kept) result.file[id] = null;
        estimate?.items.forEach((item, index) => {
          if (item.host) hosts.push(item.host);
          result.file[ids[index] ?? item.key] = item.bytes || null;
        });
      }
      if (ticks.has("map")) {
        for (const place of places) {
          const box = boxOf(place);
          if (!box) continue;
          const zoomHere = zoomOf(place);
          if (countTiles(box, 0, zoomHere) > MAX_TILES)
            throw new Error(`${place.name} is too large at this detail. Choose less detail under More choices.`);
          const estimate = await estimateRegion({ bbox: box, maxZoom: zoomHere, includeTerrain: hills });
          hosts.push(hostOf(estimate.map.sourceUrl, { exact: true }));
          if (estimate.terrain) hosts.push(hostOf(estimate.terrain.sourceUrl, { exact: true }));
          result.map[placeKey(place)] = estimate;
        }
        if (wantsOsNames) {
          try {
            result.names = await api.post<OsNamesCheck>("/api/maps/places/os-names/check", {});
            hosts.push(result.names.host);
          } catch {
            // OS out of reach: GeoNames' list for the country is downloaded instead, its size said when it starts.
            result.names = null;
          }
        }
      }
      // Nearby places from their own sources: each asked once for its size, on this press.
      for (const request of others) {
        const estimate = await api.post<ReferenceEstimate>("/api/reference/estimate", request);
        for (const item of estimate.items) if (item.host) hosts.push(item.host);
        result.others.push(estimate);
      }
      setSizes({ key: signatureOf(splitNow), sizes: { ...result, hosts: [...new Set(hosts)] } });
    } catch (error) {
      setCheckError(error);
    } finally {
      setChecking(false);
    }
  };

  const fileBytes = found ? Object.values(found.file).reduce<number>((sum, bytes) => sum + (bytes ?? 0), 0) : 0;
  /** The source files read, downloaded or kept: what the kinds read from them are worked out from. */
  const sourceBytes = found
    ? Object.entries(found.file).reduce<number>((sum, [id, bytes]) => sum + (bytes ?? keptFor(id)?.sizeBytes ?? 0), 0)
    : 0;
  const mapBytes = found ? Object.values(found.map).reduce((sum, estimate) => sum + estimate.totalBytes, 0) : 0;
  const namesBytes = found?.names && !found.names.installed ? found.names.sizeBytes : 0;
  const worldBytes = ticks.has("imagery") && places[0]?.type === "world" && worldOption ? worldOption.transferBytes : 0;
  const otherBytes = found
    ? found.others.reduce((sum, estimate) => sum + estimate.items.reduce((each, item) => each + item.bytes, 0), 0)
    : 0;
  const total = fileBytes + mapBytes + namesBytes + worldBytes + otherBytes;
  const allKept = fromFile && found !== null && Object.values(found.file).every((bytes) => bytes === null);

  const mapDestination = useDestination(found ? mapBytes + namesBytes + worldBytes : null, "maps");
  const fileDestination = useDestination(found && fileBytes > 0 ? fileBytes : null);
  const layersDestination = useDestination(found && otherBytes > 0 ? otherBytes : null, "layers");
  const [suggested, setSuggested] = useState(false);
  useEffect(() => {
    if (suggested || fileDestination.locations.length === 0) return;
    setSuggested(true);
    const id = suggestedFileLocation(fileDestination.locations, data.countryFileChoice.locationId);
    if (id) fileDestination.choose(id);
  }, [suggested, fileDestination, data.countryFileChoice.locationId]);

  const askFile = fromFile && countries.length > 0 && !allKept;
  /**
   * Where there is no room, said at Check size beside the total, with the figures, and Download held back: not after
   * Download, as a size that "could not be checked". A source file not kept is downloaded where nearby places are set to
   * go, else to the default location, to be read there and deleted (the server's downloads.start).
   */
  const readWhere =
    fileDestination.locations.find((location) => location.defaultFor?.includes("layers")) ??
    fileDestination.locations.find((location) => location.isDefault);
  const noRoom = !found
    ? []
    : [
        askFile && keepChoice === false && fileBytes > 0 && readWhere && locationProblem(readWhere, fileBytes) === "too_small"
          ? `${noRoomWords(readWhere, "the source file", fileBytes)} Free some space there, or keep the source file on a storage location with room.`
          : null,
        askFile && keepChoice && fileBytes > 0 && fileDestination.locations.length > 0 && !fileDestination.locationId
          ? noRoomAnywhere("the source file", fileBytes, fileDestination.locations)
          : null,
        (ticks.has("map") || worldBytes > 0) &&
        mapBytes + namesBytes + worldBytes > 0 &&
        mapDestination.locations.length > 0 &&
        !mapDestination.locationId
          ? noRoomAnywhere("the map", mapBytes + namesBytes + worldBytes, mapDestination.locations)
          : null,
        otherBytes > 0 && layersDestination.locations.length > 0 && !layersDestination.locationId
          ? noRoomAnywhere("the nearby places", otherBytes, layersDestination.locations)
          : null,
      ].filter((each): each is string => each !== null);
  /** What stops Check size: nothing is asked of anyone until these are settled. */
  const before = [
    ticks.size === 0 && !streetsTicked ? "Choose what to add." : null,
    ticks.has("nearby") && chosenKinds.length === 0 ? "Choose which kinds of nearby places." : null,
    unagreed.length > 0
      ? `Tick to send Outpost's name to ${askerName(unagreed[0]!, askerOf(unagreed[0]!)?.name ?? unagreed[0]!)}, or leave its kinds out.`
      : null,
  ].filter((each): each is string => each !== null);
  const problems = [
    ...before,
    noRoom.length > 0 ? "Not enough room: see above." : null,
    askFile && keepChoice === undefined ? "Choose what happens to the source file." : null,
    otherBytes > 0 && !layersDestination.locationId ? "Choose where to keep the nearby places." : null,
    askFile && keepChoice && fileBytes > 0 && !fileDestination.locationId ? "Choose where to keep the source file." : null,
    (ticks.has("map") || worldBytes > 0) && found && !mapDestination.locationId ? "Choose where to keep the map." : null,
    ticks.has("imagery") && places[0]?.type === "world" && !worldOption ? "NASA's picture of the world is added already." : null,
  ].filter((each): each is string => each !== null);

  const download = async () => {
    if (pictureOnly) return setStep("picture");
    if (!found || problems.length > 0) return;
    setSending(true);
    try {
      for (const place of places) {
        const requests: MapDataAddRequest[] = [];
        if (place.type === "country" && fromFile) {
          for (const regionId of filesOf({ ...place, regionId: wholeRegion(place) })) {
            const kept = keptFor(regionId);
            const read = [
              ...(ticks.has("routes") ? (["roads"] as const) : []),
              ...(fileLayers.length > 0 ? (["places"] as const) : []),
              ...(streetsTicked ? (["street-names"] as const) : []),
            ];
            requests.push({
              regionId,
              // Only walking and cycling: the source file itself, kept, to build it from.
              kinds: read.length > 0 ? read : ["extract"],
              ...(fileLayers.length > 0 ? { layers: fileLayers } : {}),
              keep: kept ? true : (keepChoice ?? false),
              ...(!kept && !mustKeep && keepChoice !== data.countryFileChoice.keep ? { remember: true } : {}),
              ...(ticks.has("walk") ? { streets: workWhere !== OWN ? { workLocationId: workWhere } : {} } : {}),
              ...(kept
                ? { locationId: kept.locationId ?? undefined }
                : keepChoice && fileDestination.locationId
                  ? { locationId: fileDestination.locationId }
                  : {}),
            });
          }
        }
        const box = boxOf(place);
        if (ticks.has("map") && box) {
          const preset = presetOf(place);
          const area = mapAreaOf(place, preset);
          requests.push({
            kinds: ["map", ...(hills ? (["terrain"] as const) : []), ...(place.code ? (["names"] as const) : [])],
            map: {
              name: area.name,
              ...(area.regionId ? { regionId: area.regionId } : {}),
              bbox: box,
              maxZoom: zoomOf(place),
            },
            ...(place.code ? { country: place.code } : {}),
            ...(mapDestination.locationId ? { locationId: mapDestination.locationId } : {}),
          });
        }
        for (const request of requests) await add.mutateAsync(request);
        // The world's towns, to find any town by name: with the world's map.
        if (place.type === "world" && ticks.has("map"))
          await startPlaces.mutateAsync({
            dataset: "cities500",
            ...(mapDestination.locationId ? { locationId: mapDestination.locationId } : {}),
          });
        if (place.type === "world" && worldBytes > 0 && worldOption)
          await startWorld.mutateAsync({
            entryId: worldOption.id,
            ...(mapDestination.locationId ? { locationId: mapDestination.locationId } : {}),
          });
      }
      // Nearby places from their own sources: started from the sizes just shown.
      for (const estimate of found.others) {
        if (estimate.items.length === 0) continue;
        await startOthers.mutateAsync({
          estimateId: estimate.estimateId,
          keys: estimate.items.map((item) => item.key),
          ...(layersDestination.locationId ? { locationId: layersDestination.locationId } : {}),
        });
      }
      mapDestination.remember();
      toast.success(`Adding ${namesText(places.map((place) => place.name))}.${onOfflineMaps ? "" : " Progress is shown on Offline maps."}`);
      onAdded?.(places[0]!);
      // Satellite pictures of an area: the picture is chosen next, in this dialog.
      if (areaPicture) setStep("picture");
      else onClose();
    } catch (error) {
      setSendError(error);
    } finally {
      setSending(false);
    }
  };

  // In "Keep a map of…" on a phone, where the place is was asked in the bar: the step with a field of its own is never shown.
  if (step === "where" && onAnotherPlace) return null;
  if (step === "where") {
    return (
      <DialogBody className="grid content-start gap-6">
        <Where
          data={data}
          heading={heading}
          // Arriving to add something with no place yet (?get=places): what was asked is ticked once it is chosen.
          onChoose={(next) => choose(next, start?.bundles, start?.layers)}
          onDraw={() => {
            onClose();
            navigate("/maps?offline=draw");
          }}
          onImport={onImport}
          onOwnRoads={() => setStep("own-roads")}
        />
      </DialogBody>
    );
  }

  if (step === "own-roads") {
    return (
      <OwnRoadsFile
        heading={
          <h3 ref={heading} tabIndex={-1} className="font-title text-lead text-ink focus:outline-none">
            Routes from your own file
          </h3>
        }
        onBack={toWhere}
        onDone={onClose}
      />
    );
  }

  const title = namesText(places.map((place) => place.name));
  const first = places[0];
  if (step === "picture" && first?.type === "area" && first.bbox) {
    return (
      <SatellitePicture area={{ bbox: first.bbox, name: first.name }} heading={heading} onBack={() => setStep("what")} onDone={onClose} />
    );
  }
  /** The files to build walking and cycling from: kept ones by region, those on their way with the size found. */
  const walkFiles = countries.flatMap((place) => filesOf({ ...place, regionId: wholeRegion(place) }));
  const walkHeld = walkFiles.length > 0 && walkFiles.every((id) => keptFor(id));
  const walkRequest =
    walkFiles.length === 0 || (!walkHeld && !found)
      ? null
      : {
          regions: walkFiles.filter((id) => keptFor(id)),
          coming: walkFiles
            .filter((id) => !keptFor(id))
            .map((id) => ({
              regionId: id,
              name: regionList.find((region) => region.id === id)?.name ?? countries[0]?.name ?? id,
              country: regionList.find((region) => region.id === id)?.country ?? countries[0]?.code ?? null,
              bytes: found?.file[id] ?? 0,
            })),
        };
  const detailOf = (bundle: Choosable): ReactNode => {
    const held = heldHere(bundle);
    if (held)
      return (
        <>
          {bundle === "map" && first?.type === "world"
            ? "Countries, cities and main roads everywhere, and the world's towns by name"
            : BUNDLE_DETAILS[bundle]}
          <span className="block">{held.text}</span>
        </>
      );
    if (bundle === "map" && first?.type === "area" && first.bbox && mapped(first.bbox))
      return (
        <>
          {BUNDLE_DETAILS.map}
          <span className="block">A map you hold already covers this view.</span>
        </>
      );
    if (bundle === "map" && first?.type === "world") return "Countries, cities and main roads everywhere, and the world's towns by name";
    if (bundle === "map" && first?.countryName) return `${BUNDLE_DETAILS.map}: all of ${first.countryName}`;
    if (bundle === "walk")
      return (
        <>
          {BUNDLE_DETAILS.walk}
          <span className="block">{walkCostLine(title, fileBytes || null, walkHeld, ticks.has("walk"))}</span>
        </>
      );
    if (bundle === "imagery" && first?.type === "world")
      return (
        <>
          {BUNDLE_DETAILS.imagery}
          <span className="block">
            {worldOption ? `${worldLine(worldOption)}. Free, no account.` : "NASA's picture of the world is added already."}
          </span>
        </>
      );
    if (bundle === "imagery")
      return (
        <>
          {BUNDLE_DETAILS.imagery}
          <span className="block">{SATELLITE_AREA_COST}</span>
        </>
      );
    return BUNDLE_DETAILS[bundle];
  };
  const sizeOf = (bundle: Choosable): ReactNode => {
    if (heldHere(bundle)?.locked && !ticks.has(bundle)) return "Held";
    if (bundle === "imagery") return first?.type === "world" && worldOption ? formatBytes(worldOption.transferBytes) : null;
    if (!found) return null;
    if (bundle === "map") return mapBytes > 0 ? formatBytes(mapBytes + namesBytes) : null;
    if (bundle === "walk") return walkHeld ? "Built here" : "Source file kept";
    if (bundle === "nearby" && otherBytes > 0)
      return fileLayers.length > 0 ? `${formatBytes(otherBytes)} and the file` : formatBytes(otherBytes);
    if (bundle === "nearby" && fileLayers.length === 0) return null;
    if (allKept) return "No download";
    if (bundle === "routes") return fileBytes > 0 ? `about ${formatBytes(fileBytes * ROADS_SHARE)} kept` : null;
    return ticks.has("routes") ? "Read from the same file" : null;
  };
  const offered: Choosable[] =
    first?.type === "country"
      ? ["map", "routes", "nearby", ...(data.streetsInstalled ? (["walk"] as const) : [])]
      : first?.type === "world"
        ? ["map", "nearby", ...(worldOptions.length > 0 ? (["imagery"] as const) : [])]
        : ["map", "nearby", "imagery"];
  const partsNote = countries.length === 1 && !countries[0]!.part ? partsOf(countries[0]!) : [];
  const splitWhole = countries.length === 1 && split.has(wholeRegion(countries[0]!) ?? "");
  const wholeSize = found && countries.length === 1 ? found.file[wholeRegion(countries[0]!) ?? ""] : undefined;

  const fileSize = fileBytes > 0 ? ` (${formatBytes(fileBytes)})` : "";
  const keptOn = fileDestination.location ? ` on ${fileDestination.location.name}` : "";
  /** Both choices shown: the first time, while none is made, or on Change. Walking and cycling settles it: kept. */
  const fileOpen = !mustKeep && (firstTime || changingFile || keepChoice === undefined);
  const change = (
    <button
      type="button"
      onClick={() => setChangingFile(true)}
      className="-my-2.5 inline-block py-2.5 text-primary underline decoration-1 underline-offset-2 md:-my-1 md:py-1"
    >
      Change<span className="sr-only">{mustKeep ? " where the source file is kept" : " what happens to the source file"}</span>
    </button>
  );
  const fileLine = !askFile ? null : fileOpen ? (
    <section className="grid gap-2" aria-label="The source file">
      <div>
        <h4 id="add-file" className="text-small font-semibold text-ink">
          Source file{fileSize}
        </h4>
        <p className="max-w-[60ch] text-small text-ink-muted">
          Routes and nearby places are read from {countries.length === 1 ? `${countries[0]!.name}'s` : "each country's"} whole OpenStreetMap
          record. Keep it, or delete it once read?
        </p>
      </div>
      <ChoiceList
        label="The source file"
        value={keep === undefined ? undefined : keep ? "keep" : "delete"}
        onChange={(next) => setKeep(next === "keep")}
        choices={[
          {
            value: "keep",
            title: `Keep it${keptOn}`,
            detail: "Needed to add walking and cycling later, or to update without downloading again",
          },
          {
            value: "delete",
            title: "Delete it after reading",
            detail: `${fileBytes > 0 ? `Saves ${formatBytes(fileBytes)}. ` : ""}Routes and nearby places keep working; walking and cycling or an update downloads it again`,
          },
        ]}
      />
      {keep && fileBytes > 0 ? <DestinationPicker destination={fileDestination} label="Where to keep the source file" /> : null}
      {changingFile ? (
        <div>
          <Button size="sm" className={touchSize} onClick={() => setChangingFile(false)}>
            Done
          </Button>
        </div>
      ) : null}
    </section>
  ) : (
    <section className="grid gap-2" aria-label="The source file">
      <p className="text-small text-ink">
        <span className="font-medium">Source file{fileSize}:</span>{" "}
        {mustKeep ? (
          <>kept{keptOn}. Walking and cycling is built from it, so it is kept.</>
        ) : keepChoice ? (
          <>kept{keptOn}. Needed to add walking and cycling or update without downloading again</>
        ) : (
          <>deleted after reading. Routes and nearby places keep working</>
        )}
        {mustKeep && (changingFile || fileBytes === 0) ? null : <> · {change}</>}
      </p>
      {mustKeep && changingFile && fileBytes > 0 ? (
        <>
          <DestinationPicker destination={fileDestination} label="Where to keep the source file" />
          <div>
            <Button size="sm" className={touchSize} onClick={() => setChangingFile(false)}>
              Done
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );

  /** The size of one kind from its own source, once asked; held kinds say so. */
  const kindTrailing = (kind: NearbyKind): ReactNode => {
    if (kind.provider === SOURCE_FILE) {
      // Nothing more is downloaded for it: what its places take in the database, worked out from the source file's size.
      if (found && nearby.has(kind.id) && sourceBytes > 0)
        return `up to ${formatBytes(kind.layers.reduce((sum, layer) => sum + layerAllowance(sourceBytes, layer), 0))}`;
      return heldText(kind, nearbyPlace, summary.data, known);
    }
    const bytes = (found?.others ?? [])
      .filter((estimate) => estimate.provider === kind.provider)
      .flatMap((estimate) => estimate.items)
      .filter((item) => kind.layers.length === 0 || item.layers.some((layer) => kind.layers.includes(layer)))
      .reduce((sum, item) => sum + item.bytes, 0);
    if (found && nearby.has(kind.id)) return bytes > 0 ? formatBytes(bytes) : "Nothing here";
    return heldText(kind, nearbyPlace, summary.data, known);
  };
  const sources = [...new Set(kinds.map((kind) => kind.source))];
  const askers = [...new Set(chosenKinds.map((kind) => kind.provider))].flatMap((provider) => {
    const asker = askerOf(provider);
    return asker ? [asker] : [];
  });
  const caution = chosenKinds.some((kind) => kind.id === "military")
    ? catalogue.data?.providers.find((each) => each.id === SOURCE_FILE)?.caution
    : null;
  const whichKinds = (
    <div className="grid gap-2 pb-2 pl-[30px]">
      <p className="text-small font-medium text-ink" id="add-kinds">
        Which kinds
      </p>
      {sources.map((source) => (
        <div key={source} className="grid">
          <p className="text-micro text-ink-muted">From {source}</p>
          {found &&
          sourceBytes > 0 &&
          kinds.some((kind) => kind.source === source && kind.provider === SOURCE_FILE && nearby.has(kind.id)) ? (
            <p className="max-w-[70ch] text-micro text-ink-muted">
              Nothing more is downloaded for these: each size is the most its places take in Outpost's database, worked out from the source
              file's size.
            </p>
          ) : null}
          <ul aria-label={`Kinds from ${source}`} aria-describedby="add-kinds" className="grid">
            {kinds
              .filter((kind) => kind.source === source)
              .map((kind) => (
                <KindTick
                  key={`${kind.provider}:${kind.id}`}
                  kind={kind}
                  checked={nearby.has(kind.id)}
                  trailing={kindTrailing(kind)}
                  onChange={(on) =>
                    setNearby((current) => {
                      const next = new Set(current);
                      if (on) next.add(kind.id);
                      else next.delete(kind.id);
                      return next;
                    })
                  }
                />
              ))}
          </ul>
        </div>
      ))}
      {askers.map((asker) => (
        <AgreeTick
          key={asker.id}
          name={askerName(asker.id, asker.name)}
          clientName={asker.clientName ?? ""}
          checked={agreed.has(asker.id)}
          onChange={(on) =>
            setAgreed((current) => {
              const next = new Set(current);
              if (on) next.add(asker.id);
              else next.delete(asker.id);
              return next;
            })
          }
        />
      ))}
      {caution ? <p className="max-w-[70ch] text-micro text-ink-muted">Military sites: {caution}</p> : null}
      {(found?.others ?? [])
        .flatMap((estimate) => estimate.notes)
        .map((note) => (
          <p key={note} className="max-w-[70ch] text-small text-ink-muted">
            {note}
          </p>
        ))}
    </div>
  );

  /** More choices holds the detail, the hills and where the map or the other sources' places are kept: shown only with one of those. */
  const moreChoices = ticks.has("map") || otherBytes > 0;
  const fromFileTicked = [
    ticks.has("routes") ? "Routes" : null,
    fileLayers.length > 0 ? "nearby places read from the source file" : null,
    streetsTicked ? "street names" : null,
  ].filter((each): each is string => each !== null);
  /** What street names take in the database, worked out from the source file's size once it is known; "Held" where held. */
  const streetsTrailing: ReactNode = streetsHeld
    ? "Held"
    : streetsTicked && found && sourceBytes > 0
      ? `up to ${formatBytes(streetNamesAllowance(sourceBytes))}`
      : null;
  const streetsTick = streetsOffered ? (
    <ul aria-label="With the map" className="grid pb-2 pl-[30px]">
      <StreetNamesTick
        checked={streetsTicked}
        disabled={streetsHeld}
        trailing={streetsTrailing}
        detail={
          streetsHeld
            ? "Held already. Update on its row reads them again from a newer source file."
            : "Every named street and path, to find by name, read from the source file. No house numbers."
        }
        onChange={setStreetChoice}
      />
    </ul>
  ) : null;
  const ownDataLine =
    fromFileTicked.length > 0
      ? `${namesText(fromFileTicked).replace(/^./, (letter) => letter.toUpperCase())} ${fromFileTicked.length > 1 || streetsTicked ? "are" : "is"} kept in Outpost's own data, in its database on the server's own disk, wherever the source file is kept: there is nothing to choose. Move… in a row's menu moves files (maps, hills and heights, a kept source file), not these.`
      : null;
  return (
    <>
      <DialogBody className="grid content-start gap-5">
        <section className="grid gap-3" aria-labelledby="add-what">
          <div>
            <h3 id="add-what" ref={heading} tabIndex={-1} className="font-title text-lead text-ink focus:outline-none">
              What for {title}?
            </h3>
            {first?.countryName ? <p className="text-small text-ink-muted">Part of {first.countryName}</p> : null}
          </div>
          {first?.type === "area" ? (
            <Field label="Name" hint="How it is listed, such as “Chamonix valley”.">
              {(ids) => (
                <Input
                  {...ids}
                  value={first.name}
                  maxLength={120}
                  enterKeyHint="done"
                  onChange={(event) => setPlaces([{ ...first, name: event.target.value }])}
                />
              )}
            </Field>
          ) : null}
          <ul aria-label={`What to add for ${title}`} className="divide-y divide-border border-y border-border">
            {offered.map((bundle) => (
              <Tick
                key={bundle}
                name={BUNDLE_NAMES[bundle]}
                detail={detailOf(bundle)}
                checked={ticks.has(bundle)}
                onChange={(on) =>
                  setTicks((current) => {
                    const next = new Set(current);
                    if (on) next.add(bundle);
                    else next.delete(bundle);
                    return next;
                  })
                }
                trailing={sizeOf(bundle)}
                disabled={heldHere(bundle)?.locked === true && !ticks.has(bundle)}
              >
                {bundle === "map" && streetsTick ? (
                  streetsTick
                ) : bundle === "walk" && ticks.has("walk") ? (
                  <WalkDetails request={walkRequest} where={workWhere} onWhere={setWorkWhere} />
                ) : bundle === "nearby" && ticks.has("nearby") ? (
                  whichKinds
                ) : bundle === "imagery" && ticks.has("imagery") && first?.type === "world" && worldOptions.length > 1 ? (
                  <div className="pt-2 pl-8">
                    <WorldPictureChoice options={worldOptions} value={worldOption?.id} onChange={setWorldPicture} />
                  </div>
                ) : null}
              </Tick>
            ))}
          </ul>
          {fromFile && partsNote.length > 1 ? (
            <div className="grid gap-1.5 text-small">
              <p className="text-ink">
                {countries[0]!.name} comes in {partsNote.length} parts
                {wholeSize ? `, ${formatBytes(wholeSize)} together` : ""}.{" "}
                {leftOut.size === 0 ? "All are ticked." : `${partsNote.length - leftOut.size} of them are ticked.`}
              </p>
              {splitWhole ? (
                <p className="text-ink-muted">
                  Geofabrik sends {countries[0]!.name}'s one whole file from another server, which Outpost does not download from, so each
                  part is fetched as its own file instead.
                </p>
              ) : null}
              <Disclosure summary="Choose parts">
                <ul aria-label={`Parts of ${countries[0]!.name}`} className="grid gap-0.5">
                  {partsNote.map((part) => (
                    <PartTick
                      key={part.id}
                      name={part.name}
                      checked={!leftOut.has(part.id)}
                      onChange={(on) =>
                        setLeftOut((current) => {
                          const next = new Set(current);
                          if (on) next.delete(part.id);
                          else next.add(part.id);
                          return next;
                        })
                      }
                    />
                  ))}
                </ul>
              </Disclosure>
            </div>
          ) : null}
        </section>

        {fileLine}

        {/* What is kept in Outpost's own database has no place to choose: said in a line, not behind a control that opens to nothing. */}
        {ownDataLine ? <p className="max-w-[70ch] text-small text-ink-muted">{ownDataLine}</p> : null}

        {moreChoices ? (
          <Disclosure summary="More choices">
            <div className="grid gap-5">
              {ticks.has("map") && first ? (
                <div className="grid gap-2">
                  <h4 className="text-small font-semibold text-ink">Detail</h4>
                  <Segmented
                    label="Detail"
                    value={String(zoomOf(first))}
                    onChange={(value) => setZoom(Number(value))}
                    options={detailsFor(first).map((each) => ({
                      value: String(each),
                      label: detailLabel(each),
                    }))}
                  />
                  <label
                    htmlFor="add-hills"
                    className="mt-1 flex min-h-11 cursor-pointer items-start gap-3 py-1 text-small text-ink md:min-h-0"
                  >
                    <Checkbox id="add-hills" checked={hills} onCheckedChange={(on) => setHills(on === true)} className="mt-0.5" />
                    <span>
                      Hills and heights
                      <span className="block text-ink-muted">Hill shading, contour lines and heights, with the map</span>
                    </span>
                  </label>
                </div>
              ) : null}
              {ticks.has("map") ? (
                <div className="grid gap-2">
                  <h4 className="text-small font-semibold text-ink">Where the map is kept</h4>
                  <DestinationPicker destination={mapDestination} label="Where the map is kept" />
                </div>
              ) : null}
              {otherBytes > 0 ? (
                <div className="grid gap-2">
                  <h4 className="text-small font-semibold text-ink">Where nearby places are kept</h4>
                  <DestinationPicker destination={layersDestination} label="Where nearby places are kept" />
                </div>
              ) : null}
            </div>
          </Disclosure>
        ) : null}

        <div ref={resultRef} aria-live="polite" className="grid scroll-mb-4 gap-2">
          {checking ? (
            <div role="status" className="grid gap-2">
              <Progress label="Checking the size" tone="lamp" />
              <p className="text-small text-ink-muted">Checking size. It needs a connection and takes a few seconds.</p>
            </div>
          ) : checkError ? (
            <Notice tone="danger" icon={<CircleAlert />} title="Could not check the size">
              {errorMessage(checkError)}
            </Notice>
          ) : found ? (
            <>
              <p className="text-small text-ink">
                <span className="tabular font-semibold">
                  {allKept && mapBytes === 0 ? "No download: read from the kept file" : `${formatBytes(total)} to download`}
                </span>
                {fromFile && !allKept
                  ? keepChoice === undefined
                    ? `, the source file${fileSize} kept or deleted as you choose`
                    : keepChoice
                      ? `, the source file${fileSize} kept${keptOn}`
                      : `, the source file${fileSize} deleted once read`
                  : ""}
                .{found.hosts.length > 0 ? <span className="block text-ink-muted">Sizes from {namesText(found.hosts)}.</span> : null}
              </p>
              {noRoom.length > 0 ? (
                <Notice tone="danger" icon={<CircleAlert />} title="Not enough room">
                  {noRoom.join(" ")}
                </Notice>
              ) : null}
              {sendError ? (
                <Notice
                  tone="danger"
                  icon={<CircleAlert />}
                  title={
                    sendError instanceof ApiError && sendError.code === "insufficient_space"
                      ? "Not enough room"
                      : "Could not start the download"
                  }
                >
                  {errorMessage(sendError)}
                </Notice>
              ) : null}
            </>
          ) : (
            <p className="max-w-[60ch] text-small text-ink-muted">
              Asks the map sources how large it is. Nothing is downloaded yet.
              {fromFile && countries.length > 0 && !regionsHeld.data?.held
                ? " The first time, Geofabrik's list of regions is read too (download.geofabrik.de)."
                : ""}
            </p>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        {(found ? problems[0] : before[0]) ? (
          <span className="mr-auto text-small text-ink-muted">{found ? problems[0] : before[0]}</span>
        ) : null}
        <Button onClick={toWhere}>
          <ArrowLeft /> Another place
        </Button>
        {pictureOnly ? (
          <Button variant="primary" onClick={download}>
            Choose the picture
          </Button>
        ) : found ? (
          <Button variant="primary" onClick={download} loading={sending} disabled={problems.length > 0}>
            {allKept && mapBytes === 0 ? "Build from the kept file" : `Download · ${formatBytes(total)}`}
          </Button>
        ) : (
          <Button variant="primary" onClick={checkSize} loading={checking} disabled={before.length > 0}>
            {checkError ? "Check size again" : "Check size"}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

function PartTick({ name, checked, onChange }: { name: string; checked: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <li>
      <TickRow id={id} checked={checked} onChange={onChange} className="items-center py-1 md:min-h-8">
        <label htmlFor={id} className="cursor-pointer text-small text-ink before:absolute before:inset-0 before:content-['']">
          {name}
        </label>
      </TickRow>
    </li>
  );
}

/** One kind of nearby place: the whole row is the target. */
function KindTick({
  kind,
  checked,
  trailing,
  onChange,
}: {
  kind: NearbyKind;
  checked: boolean;
  trailing: ReactNode;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <li>
      <TickRow
        id={id}
        checked={checked}
        onChange={onChange}
        className="py-1.5"
        described={[...(kind.detail ? ["detail"] : []), ...(trailing ? ["size"] : [])]}
      >
        <label
          htmlFor={id}
          className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-baseline justify-between gap-x-4 before:absolute before:inset-0 before:content-['']"
        >
          <span className="min-w-0">
            <span id={`${id}-name`} className="block text-small text-ink">
              {kind.name}
            </span>
            {kind.detail ? (
              <span id={`${id}-detail`} className="block text-micro text-ink-muted">
                {kind.detail}
              </span>
            ) : null}
          </span>
          {trailing ? (
            <span id={`${id}-size`} className="tabular shrink-0 text-small text-ink-muted">
              {trailing}
            </span>
          ) : null}
        </label>
      </TickRow>
    </li>
  );
}

/** Street names from OpenStreetMap, under Map: the whole row is the target. */
function StreetNamesTick({
  checked,
  disabled,
  detail,
  trailing,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  detail: string;
  trailing: ReactNode;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <li>
      <TickRow
        id={id}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="py-1.5"
        described={["detail", ...(trailing ? ["size"] : [])]}
      >
        <label
          htmlFor={id}
          className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-baseline justify-between gap-x-4 before:absolute before:inset-0 before:content-['']"
        >
          <span className="min-w-0">
            <span id={`${id}-name`} className="block text-small text-ink">
              Street names from OpenStreetMap
            </span>
            <span id={`${id}-detail`} className="block text-micro text-ink-muted">
              {detail}
            </span>
          </span>
          {trailing ? (
            <span id={`${id}-size`} className="tabular shrink-0 text-small text-ink-muted">
              {trailing}
            </span>
          ) : null}
        </label>
      </TickRow>
    </li>
  );
}

/** A source that asks to be told what is asking: sent only when ticked, on this press. */
function AgreeTick({
  name,
  clientName,
  checked,
  onChange,
}: {
  name: string;
  clientName: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <TickRow id={id} checked={checked} onChange={onChange} className="mt-1 border-t border-border pt-2.5">
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer before:absolute before:inset-0 before:content-['']">
        <span className="block text-small font-medium text-ink">Send Outpost's name to {name}</span>
        <span className="block text-small text-ink-muted">
          It asks programs to say what they are. The name gives the project's web address and nothing about you or this device:{" "}
          <span className="font-mono text-[0.8125rem] break-all">{clientName}</span>
        </span>
      </label>
    </TickRow>
  );
}

/** The place a row stands for, as Keep a map starts from it. */
export function startOfPlace(place: MapDataPlace, bundle: MapDataBundleKind): AddStart {
  if (place.type === "world") return { world: true, bundles: [bundle] };
  if (place.country) return { country: place.country, bundles: [bundle] };
  // A drawn area: Keep a map for the same box, with what was asked ticked.
  if (place.type === "area" && place.bbox) return { area: { name: place.name, bbox: place.bbox }, bundles: [bundle] };
  return { bundles: [bundle] };
}
