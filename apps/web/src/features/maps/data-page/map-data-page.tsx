/**
 * Offline maps (/maps/data): the one place offline map data is managed. One row per place (a
 * country, a part of one, an area drawn on the map, the world's basics), each saying where its
 * Map, Routes, Nearby places and Walk/cycle stand; a line for anything downloading; a line for
 * what is over a year old; one button, "Keep a map". Everything else that offers map data
 * (Road route, Reach, the map's first card, Storage, quick search, the Layers tab) leads here; the
 * layers' data is nearby places, added under Keep a map › Nearby places › Which kinds.
 */
import {
  type Bbox,
  type DownloadDto,
  MAP_BUNDLE_OF,
  type MapDataBundleKind,
  type MapDataItem,
  type MapDataPlace,
  type MapDataResponse,
  mapBundleOf,
  REFERENCE_LAYER_INFO,
} from "@outpost/shared";
import { ChevronRight, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Disclosure, EmptyState, ErrorState, Page, PageHeader, Rows } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { useCanChange } from "@/features/access/data";
import { useDownloads } from "@/features/downloads/use-downloads";
import { useHomeCountry } from "@/features/frequencies/home-country";
import { ON_THIS_DEVICE } from "@/features/kept/device";
import { keepingSupported, useKept } from "@/features/kept/store";
import { useCatalogue } from "@/features/layers/data";
import { ImportDialog } from "@/features/layers/dataset-manager";
import { useActiveJobs } from "@/lib/queries";
import { plural } from "@/lib/utils";
import { useMapOverview } from "../data";
import { areaNameAt } from "../panels/offline";
import { AddMapData, type AddStart, bundlesOfKinds, startOfPlace } from "./add-map-data";
import { areaNameOf } from "./map-detail";
import { type Holder, holdersOf } from "./nearby-kinds";
import { lineKey } from "./nearby-list";
import { touchSize } from "./pattern";
import { KeptHereRow, PlaceHeader, PlaceRow, type RowContext, withLiveFraction } from "./place-row";
import { RemovePlaceDialog } from "./remove-dialog";
import { PlaceUpdatesDialog } from "./update-dialog";
import { useMapData } from "./use-map-data";
import { BUNDLE_NAMES, bundleStateText, namesText, offlineSummary, placesIn, stalePlacesLine } from "./words";

const link = "text-primary underline decoration-1 underline-offset-2";

/** The title of the screen: the one place offline map data is managed. */
export const OFFLINE_MAPS = "Offline maps";

function RowsSkeleton() {
  return (
    <div className="grid gap-1" aria-busy>
      {[0, 1, 2].map((index) => (
        <div key={index} className="grid gap-2 border-b border-border py-3">
          <div className="flex justify-between gap-3">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-5 w-16" />
          </div>
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
      ))}
    </div>
  );
}

function Sources() {
  const catalogue = useCatalogue();
  return (
    <Disclosure summary="Sources and licences">
      <ul className="grid max-w-[70ch] gap-2 text-ink-muted">
        <li>Maps: Protomaps, drawn from OpenStreetMap, © OpenStreetMap contributors, under the Open Database Licence (ODbL).</li>
        <li>Hills and heights: Mapterhorn, from public elevation data; each source is credited on the map.</li>
        <li>
          Towns by name: GeoNames, under CC BY 4.0; for Great Britain, Ordnance Survey's OS Open Names, under the Open Government Licence.
        </li>
        <li>
          Routes, nearby places and source files: OpenStreetMap, © OpenStreetMap contributors (ODbL), in extracts made by Geofabrik GmbH.
        </li>
        <li>
          Nearby places from their own publishers: borders and towns from Natural Earth and airports from OurAirports (both public domain);
          nuclear facilities from Wikidata (CC0); population from WorldPop (CC BY 4.0); Swiss meeting points from the Federal Office for
          Civil Protection; UK food shops from the Food Standards Agency and England's flood zones from the Environment Agency (Open
          Government Licence); a drawn area's places from OpenStreetMap through an Overpass server.
        </li>
        <li>Satellite pictures: each set says its publisher, its licence and the day it was taken, wherever it is shown.</li>
      </ul>
      {(catalogue.data?.linked ?? []).length > 0 ? (
        <div className="grid gap-1">
          <p className="font-medium text-ink">Sources that are linked, not downloaded</p>
          <ul className="grid gap-1.5">
            {catalogue.data!.linked.map((source) => (
              <li key={source.id}>
                <a href={source.url} target="_blank" rel="noreferrer" className={link}>
                  {source.name}
                </a>
                <span className="text-ink-muted">: {source.why}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Disclosure>
  );
}

const UNDER_WAY_ITEM: MapDataItem["state"][] = ["waiting", "downloading", "paused", "processing", "moving"];

/**
 * What one thing on its way is called in the line over the places: a map or its hills and heights by the area they are
 * of ("Llyn valley hills and heights", "United Kingdom map"); anything else by the place and what it is for, a download
 * that is two of them once ("United Kingdom routes and nearby places").
 */
export function underWayName(place: MapDataPlace, items: MapDataItem[]): string {
  const [first] = items;
  if (items.length === 1 && first && (first.kind === "map" || first.kind === "terrain"))
    return `${areaNameOf(first.title)} ${first.kind === "terrain" ? "hills and heights" : "map"}`;
  const bundles = [...new Set(items.map((item) => MAP_BUNDLE_OF[item.kind]).filter((kind) => kind !== null))];
  return `${place.name} ${namesText(bundles.map((kind) => BUNDLE_NAMES[kind].toLowerCase()))}`;
}

/** The top line while anything is on its way: "United Kingdom routes: 1.0 of 2.3 GB, 19 min ›". */
function UnderWay({ places, context }: { places: MapDataPlace[]; context: RowContext }) {
  // Each thing on its way by its own name, not its bundle's: hills and heights coming for a map held are not "the map".
  // One download for two bundles (routes and nearby places from one file) is said once.
  const lines: Array<{ place: MapDataPlace; items: MapDataItem[]; download: DownloadDto | null }> = [];
  const at = new Map<string, number>();
  for (const place of places) {
    for (const item of place.items) {
      if (!UNDER_WAY_ITEM.includes(item.state) || MAP_BUNDLE_OF[item.kind] === null) continue;
      const key = item.downloadId ?? item.taskId ?? `${place.key}:${item.key}`;
      const known = at.get(key);
      if (known !== undefined) {
        lines[known]!.items.push(item);
        continue;
      }
      at.set(key, lines.length);
      const download = item.downloadId
        ? (context.downloads.find((each) => each.id === item.downloadId && each.state !== "failed") ?? null)
        : null;
      lines.push({ place, items: [item], download });
    }
  }
  if (lines.length === 0) return null;
  const [first, ...rest] = lines;
  const to = first!.download ? `/downloads/${first!.download.id}` : "/downloads";
  const what = underWayName(first!.place, first!.items);
  const bundle = withLiveFraction(first!.place, mapBundleOf(MAP_BUNDLE_OF[first!.items[0]!.kind]!, first!.items), context.downloads);
  return (
    // The dot stays with the words when they wrap, rather than on a line of its own on a phone.
    <p className="flex items-start gap-x-2 text-small">
      <span aria-hidden className="mt-[0.4em] inline-block size-2 shrink-0 rounded-full bg-lamp md:mt-[0.45em]" />
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <Link to={to} className="inline-flex min-h-11 min-w-0 items-center gap-1 text-ink hover:underline md:min-h-6">
          <span className="tabular min-w-0">
            {what}: {bundleStateText(bundle, first!.download).replace(/^Downloading /, "")}
          </span>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-muted" />
        </Link>
        {rest.length > 0 ? (
          <Link to="/downloads" className={`${link} inline-flex min-h-11 items-center md:min-h-6`}>
            and {plural(rest.length, "more")}
          </Link>
        ) : null}
      </span>
    </p>
  );
}

/** Arrived at from a layer in the map's Layers: the kind, the place opened for it, and the other places that hold it. */
export interface Arrival {
  kind: string;
  /** The place opened and its line; null where nothing on this device holds the kind. */
  at: Holder | null;
  others: Holder[];
  /** When it was arrived at: a second arrival at the same line opens and lights it again. */
  when: number;
}

/** Where `?kind=` leads: the place asked for where it holds the kind, else the largest holder; the rest said after. */
export function arrivalAt(places: MapDataPlace[], kind: string, place: string | null = null): Arrival {
  const holders = holdersOf(places, kind);
  const at = holders.find((each) => each.place.key === place) ?? holders[0] ?? null;
  return { kind, at, others: holders.filter((each) => each !== at), when: Date.now() };
}

/** The name a kind arrived at goes by, where nothing holds it to name it: the layer's own, or population's. */
function kindName(kind: string): string {
  if (kind === "population") return "Population density";
  return (REFERENCE_LAYER_INFO as Record<string, { label: string } | undefined>)[kind]?.label ?? kind;
}

/**
 * Above the places, on arriving from the map's Layers: which place holds the kind, opened below with its line lit; the
 * other places that hold it too, each a press away; or that nothing here holds it.
 */
function ArrivalNote({ arrival, onGo }: { arrival: Arrival; onGo: (holder: Holder) => void }) {
  const name = arrival.at?.line.kind.name ?? kindName(arrival.kind);
  return (
    <div role="status" data-part="arrival" className="grid gap-1 border-b border-border pb-3 text-small">
      {arrival.at ? (
        <p className="text-ink">
          <span className="font-medium">{name}</span>: held under {arrival.at.place.name}, opened below.
        </p>
      ) : (
        <p className="text-ink">
          <span className="font-medium">{name}</span>: nothing on this device holds it now. Keep a map of it to have it again.
        </p>
      )}
      {arrival.others.length > 0 ? (
        <p className="flex flex-wrap items-center gap-x-2 text-ink-muted">
          <span>Also held under </span>
          {arrival.others.map((holder, index) => (
            <span key={holder.place.key} className="inline-flex items-center">
              <button
                type="button"
                onClick={() => onGo(holder)}
                className={`${link} inline-flex min-h-11 items-center md:min-h-6`}
                aria-label={`Open ${name.charAt(0).toLowerCase()}${name.slice(1)} under ${holder.place.name}`}
              >
                {holder.place.name}
              </button>
              {index < arrival.others.length - 1 ? <span aria-hidden>,</span> : null}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

function KeptHere() {
  const kept = useKept();
  if (!keepingSupported() || !kept) return null;
  const areas = kept.filter((item) => item.kind === "area");
  if (areas.length === 0) return null;
  const bytes = areas.reduce((sum, item) => sum + item.bytes, 0);
  return <KeptHereRow name={ON_THIS_DEVICE} line={`${plural(areas.length, "map area")} kept in this browser`} bytes={bytes} />;
}

export default function MapDataPage() {
  const data = useMapData();
  const overview = useMapOverview();
  const downloads = useDownloads();
  const jobs = useActiveJobs();
  const home = useHomeCountry();
  const canChange = useCanChange();
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState<AddStart | null>(null);
  const [importing, setImporting] = useState(false);
  const [updating, setUpdating] = useState<{ places: MapDataPlace[]; review: boolean } | null>(null);
  const [removing, setRemoving] = useState<MapDataPlace | null>(null);
  // Arriving from the map's Layers (?kind=food, with &place=country:GB to choose the place): the kind asked for, then
  // where it was found once the places are known.
  const [asked, setAsked] = useState<{ kind: string; place: string | null } | null>(null);
  const [arrival, setArrival] = useState<Arrival | null>(null);

  // Arriving to do something: ?add=1 (with &countries=FR,CH or &country=GB, &kinds=roads, or an area
  // drawn: &bbox=w,s,e,n&name=…; &layers=hospitals for which kinds of nearby places), ?get=places, ?names=1, ?streets=1.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each arrival
  useEffect(() => {
    const kinds = (params.get("kinds") ?? "").split(",").filter(Boolean);
    const bundles = bundlesOfKinds(kinds);
    const countries = (params.get("countries") ?? params.get("country") ?? "")
      .split(",")
      .map((code) => code.trim().toUpperCase())
      .filter((code) => /^[A-Z]{2}$/.test(code));
    const bbox = (params.get("bbox") ?? "").split(",").map(Number);
    const layers = (params.get("layers") ?? "")
      .split(",")
      .map((each) => each.trim())
      .filter((each) => /^[a-z-]{2,30}$/.test(each));
    if (params.get("add") || params.get("names")) {
      const area =
        bbox.length === 4 && bbox.every(Number.isFinite)
          ? { name: (params.get("name") ?? "").trim() || areaNameAt(bbox as Bbox), bbox: bbox as Bbox }
          : undefined;
      setAdding({
        ...(countries.length > 0 ? { countries } : {}),
        ...(params.get("names") ? { bundles: ["map"] as MapDataBundleKind[] } : bundles.length > 0 ? { bundles } : {}),
        ...(area ? { area } : {}),
        ...(params.get("world") ? { world: true } : {}),
        ...(layers.length > 0 ? { layers } : {}),
      });
    }
    // Layer data (an older link, ?get=places): nearby places are a tick of Keep a map like the rest.
    if (params.get("get"))
      setAdding({ ...(countries.length > 0 ? { countries } : {}), bundles: ["nearby"], ...(layers.length > 0 ? { layers } : {}) });
    // Walking and cycling are a tick of Keep a map, as every kind of map data is added.
    // On a phone, "Import a file" in "Keep a map of…" on Maps leads here (?import=1).
    if (params.get("import")) setImporting(true);
    if (params.get("streets")) setAdding({ ...(countries.length > 0 ? { countries } : {}), bundles: ["walk"] as MapDataBundleKind[] });
    // From a layer in the map's Layers: its line, in the place that holds it.
    const kind = (params.get("kind") ?? "").trim();
    if (/^[a-z-]{2,30}$/.test(kind)) setAsked({ kind, place: params.get("place") });
    if (params.get("add") || params.get("get") || params.get("names") || params.get("streets") || params.get("import") || kind)
      setParams({}, { replace: true });
  }, [params.toString()]);

  const answer: MapDataResponse | undefined = data.data;
  const places = useMemo(() => (answer ? placesIn(answer) : []), [answer]);
  // Once the places are known (on a cold load, once they have come): the largest holder, or the place asked for.
  useEffect(() => {
    if (!asked || !answer) return;
    setArrival(arrivalAt(places, asked.kind, asked.place));
    setAsked(null);
  }, [asked, answer, places]);
  const streets = answer?.streetsInstalled ?? false;
  const columns = useMemo<MapDataBundleKind[]>(() => ["map", "routes", "nearby", ...(streets ? (["walk"] as const) : [])], [streets]);
  const context: RowContext = useMemo(
    () => ({
      downloads: downloads.data ?? [],
      jobs: jobs.data ?? [],
      regions: overview.data?.regions ?? [],
      home: home?.code ?? null,
      columns,
      onAdd: (place, bundle) => setAdding(startOfPlace(place, bundle)),
      onAddKind: (place, kind) => setAdding({ ...startOfPlace(place, "nearby"), layers: [kind] }),
      // Nothing else ticked: the size of the source file, or that the kept one is read, is said before anything starts.
      onAddStreetNames: (place) => setAdding({ ...startOfPlace(place, "map"), bundles: [], streetNames: true }),
      onUpdate: (place) => setUpdating({ places: [place], review: false }),
      onRemove: (place) => setRemoving(place),
      arrival: arrival?.at ? { place: arrival.at.place.key, line: lineKey(arrival.at.line), at: arrival.when } : null,
    }),
    [downloads.data, jobs.data, overview.data, home?.code, columns, arrival],
  );
  const stale = places.filter((place) => place.stale > 0);
  const added = (place: { code: string | null }) => {
    if (!place.code) return;
    window.setTimeout(() => document.querySelector(`[data-place="country:${place.code}"]`)?.scrollIntoView({ block: "nearest" }), 300);
  };

  return (
    <Page>
      <PageHeader
        title={OFFLINE_MAPS}
        description={
          answer ? (
            <>
              {offlineSummary(answer.summary)}
              {answer.summary.locations
                .filter((location) => !location.available)
                .map((location) => (
                  <span key={location.locationId ?? "own"} className="block text-warning">
                    Storage not connected: {location.name}. What is on it waits until it is back.
                  </span>
                ))}
            </>
          ) : data.isPending ? (
            <span aria-hidden className="skeleton inline-block h-5 w-64 max-w-full align-middle" />
          ) : null
        }
        actions={
          <Button variant="primary" onClick={() => setAdding({})} disabled={!answer}>
            <Plus /> Keep a map of…
          </Button>
        }
      />

      {data.isError ? (
        <ErrorState error={data.error} onRetry={() => data.refetch()} />
      ) : !answer ? (
        <RowsSkeleton />
      ) : (
        <div className="grid gap-6">
          {arrival ? (
            <ArrivalNote
              arrival={arrival}
              onGo={(holder) =>
                setArrival((current) =>
                  current
                    ? {
                        ...current,
                        at: holder,
                        others: [...(current.at ? [current.at] : []), ...current.others.filter((each) => each !== holder)],
                        when: Date.now(),
                      }
                    : current,
                )
              }
            />
          ) : null}
          {answer.summary.active > 0 || stale.length > 0 ? (
            <div className="grid gap-1 border-b border-border pb-3">
              <UnderWay places={places} context={context} />
              {stale.length > 0 ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="text-small text-ink">{stalePlacesLine(stale.length)}</p>
                  <Button size="sm" className={touchSize} onClick={() => setUpdating({ places: stale, review: true })}>
                    Check for updates
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          {places.length === 0 ? (
            <EmptyState
              title="No offline maps yet"
              level={2}
              compact
              action={
                <Button variant="primary" onClick={() => setAdding({})}>
                  <Plus /> Keep a map of…
                </Button>
              }
            >
              Add a country, a part of one, or an area you draw. Its map, routes and nearby places then work with no connection.
            </EmptyState>
          ) : (
            <div>
              <PlaceHeader columns={columns} />
              <Rows aria-label="Places" className="border-t-0">
                {places.map((place) => (
                  <PlaceRow key={place.key} place={place} context={context} />
                ))}
                <KeptHere />
              </Rows>
            </div>
          )}

          <div className="grid gap-3 text-small">
            {answer.streetsInstalled === false ? (
              <p className="text-ink-muted">
                Walking and cycling: not set up
                {canChange === true ? (
                  <>
                    {" · "}
                    <Link to="/help/deployment#h-street-routes" className={link}>
                      How to add it
                    </Link>
                  </>
                ) : null}
              </p>
            ) : null}
            <p>
              <Link to="/kept" className={`${link} inline-flex min-h-11 items-center gap-1 md:min-h-6`}>
                {ON_THIS_DEVICE} <ChevronRight aria-hidden className="size-4" />
              </Link>
            </p>
            <Sources />
          </div>
        </div>
      )}

      {answer ? (
        <AddMapData
          open={adding !== null}
          onOpenChange={(open) => !open && setAdding(null)}
          data={answer}
          start={adding}
          onAdded={added}
          onImport={() => setImporting(true)}
        />
      ) : null}
      <ImportDialog open={importing} onOpenChange={setImporting} />
      {answer ? (
        <PlaceUpdatesDialog
          places={updating?.places ?? []}
          review={updating?.review ?? false}
          data={answer}
          open={updating !== null}
          onOpenChange={(open) => !open && setUpdating(null)}
        />
      ) : null}
      <RemovePlaceDialog place={removing} open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)} />
    </Page>
  );
}
