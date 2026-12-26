/**
 * One place on Offline maps: a country, a drawn area or the world's basics, in one row. On a
 * phone: its name, its size and its menu, then one line "Map: ready, Routes: 43%, Nearby places: Add". On a
 * wide screen the same row lines up as a table: Place, Map, Routes, Nearby, Walk/cycle, Size, ⋯.
 * The row opens to what is behind each word: the days the data is from, where it is kept, the
 * source file, real progress with Pause and Cancel, and Update and Remove.
 */
import {
  type DownloadDto,
  formatBytes,
  type InstalledRegion,
  type JobDto,
  type ManagedItem,
  type MapDataBundle,
  type MapDataBundleKind,
  type MapDataItem,
  type MapDataPlace,
} from "@outpost/shared";
import { ChevronDown, CircleAlert, Scan } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Link } from "react-router";
import { Joined } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Badge, Progress } from "@/components/ui/misc";
import { DownloadControls, DownloadProgress } from "@/features/downloads/download-progress";
import { mapTaskTitle } from "@/features/downloads/download-text";
import { MoveItemsDialog } from "@/features/manage/item-dialogs";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { detailLabel } from "../lib/detail";
import { MapDetail, mapHeldInPart } from "./map-detail";
import { heldKindsText, nearbyHeldInPart } from "./nearby-kinds";
import { NearbyKindsList } from "./nearby-list";
import { isUnderWay, MapDataMenu, MapDataProgress, StateMark, touchSize } from "./pattern";
import { RemoveDialog, removable } from "./remove-dialog";
import { useRepairSourceFile, useStreetsBuildAction } from "./use-map-data";
import {
  BUNDLE_COLUMNS,
  BUNDLE_NAMES,
  bundleStateText,
  isHere,
  isStreetNames,
  KIND_NAMES,
  namesText,
  notKeptLine,
  overAYearOld,
  readyFacts,
  stateLine,
  WHILE_AWAY,
} from "./words";

/** What the rows need beside the places themselves, read once for the whole screen. */
export interface RowContext {
  downloads: DownloadDto[];
  jobs: JobDto[];
  regions: InstalledRegion[];
  now?: number;
  /** The home country, said beside its name. */
  home: string | null;
  /** The bundle columns of the screen: map, routes, nearby, and walk where the add-on is installed. */
  columns: MapDataBundleKind[];
  /** Keep a map, at this place, with this bundle ticked. */
  onAdd: (place: MapDataPlace, bundle: MapDataBundleKind) => void;
  /** Keep a map, at this place, with Nearby places and this kind of nearby place ticked (`hospitals`, `population`). */
  onAddKind: (place: MapDataPlace, kind: string) => void;
  /** Keep a map, at this country, with street names from OpenStreetMap ticked and nothing else. */
  onAddStreetNames?: (place: MapDataPlace) => void;
  onUpdate: (place: MapDataPlace) => void;
  onRemove: (place: MapDataPlace) => void;
  /**
   * Arrived at from the map's Layers (`?kind=food`): the place that holds it is opened and the kind's line (`lineKey`)
   * brought into view and lit. `at` tells one arrival from the next.
   */
  arrival?: { place: string; line: string; at: number } | null;
}

/** The camera that shows a box: its middle, at a zoom where it fills the view. */
/**
 * An item's line in a place's details: its title in Offline maps' words (an older title such as
 * "OpenStreetMap extract: France (Geofabrik)" reworded), then what it is, unless the title says so.
 */
export function itemTitle(item: MapDataItem): string {
  // "Street names from OpenStreetMap: United Kingdom" says what it is.
  if (isStreetNames(item)) return item.title;
  const title = mapTaskTitle(item.title);
  const kind = KIND_NAMES[item.kind].toLowerCase();
  return title.toLowerCase().endsWith(kind) ? title : `${title} · ${kind}`;
}

export function cameraLink(bounds: [number, number, number, number]): string {
  const [west, south, east, north] = bounds;
  const span = Math.max(east - west, (north - south) * 1.6, 0.0001);
  const zoom = Math.max(1, Math.min(14, Math.floor(Math.log2(360 / span))));
  return `/maps?lat=${((south + north) / 2).toFixed(4)}&lon=${((west + east) / 2).toFixed(4)}&z=${zoom}`;
}

/** A collection as the Move dialog takes it: the key it moves by, its size and where it is now. */
export function asManaged(item: MapDataItem): ManagedItem {
  return {
    key: `collection:${item.collectionId}`,
    type: "collection",
    id: item.collectionId ?? "",
    title: item.title,
    kind: "map",
    origin: "downloaded",
    sizeBytes: item.sizeBytes ?? 0,
    addedAt: 0,
    locationId: item.locationId ?? "",
    locationName: item.locationName ?? "",
    locationAvailable: item.state !== "location-offline",
    relPath: "",
    inOutpostFolder: true,
    state: "ok",
    busyReason: null,
    documents: [],
    catalogEntryId: null,
    href: "/maps/data",
  };
}

/** Moves with its storage location: everything on one, not a road network (kept with Outpost's own data). */
export const movable = (item: MapDataItem) =>
  item.kind !== "roads" && item.collectionId !== null && item.locationId !== null && item.state === "ready" && !item.downloadId;

/** Brought up to date from here. */
export const updatableHere = (item: MapDataItem) => isHere(item) && Boolean(item.update) && item.update?.how !== "elsewhere";

/** The download behind a bundle on its way, for its figures (bytes, time left). */
export function downloadOf(place: MapDataPlace, bundle: MapDataBundle, downloads: DownloadDto[]): DownloadDto | null {
  const ids = place.items.filter((item) => bundle.items.includes(item.key) && item.downloadId).map((item) => item.downloadId!);
  return downloads.find((download) => ids.includes(download.id) && download.state !== "failed") ?? null;
}

/**
 * A bundle on its way, its fraction from the downloads as they are now: the answer of /api/maps/data is read again when
 * a download's state changes, not as its bytes come, so its own figure stays where the download began (0%) until then.
 */
export function withLiveFraction(place: MapDataPlace, bundle: MapDataBundle, downloads: DownloadDto[]): MapDataBundle {
  if (bundle.state !== "downloading" && bundle.state !== "paused") return bundle;
  const ids = [
    ...new Set(
      place.items
        .filter((item) => bundle.items.includes(item.key) && item.downloadId && item.state === bundle.state)
        .map((item) => item.downloadId!),
    ),
  ];
  const live = ids.map((id) => downloads.find((download) => download.id === id));
  if (ids.length === 0 || live.some((download) => !download?.totalBytes)) return bundle;
  const total = live.reduce((sum, download) => sum + (download!.totalBytes ?? 0), 0);
  const current = live.reduce((sum, download) => sum + download!.receivedBytes, 0);
  return { ...bundle, fraction: Math.min(1, current / total) };
}

/** Under way in a place's details: which line shows each download's progress and buttons (the first that has it). */
interface Shown {
  /** The item key whose line shows the download, by download id. */
  shownBy: Map<string, string>;
  /** What that line is called ("Routes"), by download id. */
  shownUnder: Map<string, string>;
  /** Cancel's question, where it asks, by download id. */
  question: Map<string, { title: string; description: string }>;
}

/**
 * One download, one set of progress and buttons: routes and nearby places read from one source file (and the file
 * itself, where kept) say it once, under the first of them. Cancel asks first where it stops more than one thing, or
 * would stop a download part done: it says what stops, and where the part downloaded is kept.
 */
export function shownDownloads(place: MapDataPlace, downloads: DownloadDto[]): Shown {
  const shown: Shown = { shownBy: new Map(), shownUnder: new Map(), question: new Map() };
  const lines: Array<{ item: MapDataItem; under: string }> = [
    ...place.bundles.flatMap((bundle) =>
      place.items.filter((item) => bundle.items.includes(item.key)).map((item) => ({ item, under: BUNDLE_NAMES[bundle.kind] })),
    ),
    ...(place.sourceFile ? [{ item: place.sourceFile, under: "Source file" }] : []),
  ];
  for (const { item, under } of lines) {
    const id = item.downloadId;
    if (!id || shown.shownBy.has(id)) continue;
    shown.shownBy.set(id, item.key);
    shown.shownUnder.set(id, under);
    const download = downloads.find((each) => each.id === id);
    const what = [...new Set(lines.filter((line) => line.item.downloadId === id).map((line) => line.under.toLowerCase()))];
    if (!download || (what.length < 2 && download.receivedBytes === 0)) continue;
    const things = what.length > 1 ? `${place.name}'s ${namesText(what)}` : itemTitle(item);
    shown.question.set(id, {
      title: `Cancel the download of ${things}?`,
      description: [
        download.receivedBytes > 0 ? `${formatBytes(download.receivedBytes)} of it is downloaded.` : null,
        what.length > 1 ? `It is one download: cancelling it stops ${namesText(what)} at once.` : null,
        `${place.name} then no longer lists it here. The part downloaded is kept under Downloads and tasks, where Retry carries on from it.`,
      ]
        .filter(Boolean)
        .join(" "),
    });
  }
  return shown;
}

/** Where one thing stands, in words, with real progress while something is happening to it. */
export function ItemState({
  item,
  context,
  title,
  shown,
}: {
  item: MapDataItem;
  context: RowContext;
  title?: string | null;
  /** In a place's details: where its download is shown, if on another line, and Cancel's question. */
  shown?: Shown;
}) {
  const download = item.downloadId ? context.downloads.find((each) => each.id === item.downloadId) : undefined;
  const job = item.taskId ? context.jobs.find((each) => each.id === item.taskId) : undefined;
  const region = context.regions.find((each) => each.id === item.collectionId);
  const detail = item.kind === "map" && region ? detailLabel(region.maxZoom) : null;
  const line = stateLine(item);
  const heading = title ? <span className="font-medium text-ink">{title}</span> : null;

  if (download && (item.state === "downloading" || item.state === "paused" || item.state === "waiting" || item.state === "failed")) {
    const owner = shown?.shownBy.get(download.id);
    if (owner && owner !== item.key) {
      return (
        <p className="text-small text-ink-muted">
          {heading}
          {heading ? ": " : null}
          in the same download as {shown?.shownUnder.get(download.id) ?? "the line above"}, above.
        </p>
      );
    }
    return (
      <div className="grid gap-1">
        {heading ? <p className="text-small">{heading}</p> : null}
        {/* What it waits behind, or for, where the server says: the download's own line says "Waiting to start" or why it waits. */}
        {item.state === "waiting" && line && (item.ahead || item.progress?.message) ? (
          <p className="text-small text-ink-muted">{line}</p>
        ) : null}
        <DownloadProgress download={download} />
        <DownloadControls download={download} className="-ml-2" confirmCancel={shown?.question.get(download.id) ?? null} />
      </div>
    );
  }
  if (item.state === "processing" || item.state === "moving" || (item.state === "waiting" && !download)) {
    const progress = job ? { current: job.progress.current, total: job.progress.total } : item.progress;
    const value = progress?.total ? progress.current / progress.total : null;
    const message =
      job?.progress.message && item.state === "processing"
        ? { ...item, progress: { ...item.progress!, message: job.progress.message } }
        : item;
    return (
      <div className="grid gap-1.5">
        {heading ? <p className="text-small">{heading}</p> : null}
        <Progress
          value={item.state === "waiting" ? 0 : value}
          tone={item.state === "waiting" ? "muted" : "lamp"}
          label={`Progress of ${item.title}`}
        />
        <p className="text-small text-ink">{stateLine(message as MapDataItem)}</p>
        {item.kind === "streets" && item.taskId ? <StreetsBuildControls item={item} /> : null}
      </div>
    );
  }
  const trouble = item.state === "failed" || item.state === "missing" || item.state === "damaged";
  return (
    <div className="grid gap-1">
      <p className="tabular text-small text-ink-muted">
        <Joined parts={[heading, ...readyFacts(item, detail)]} />
      </p>
      {/* Something more the server says of it while it is ready: for walking and cycling, whether hills are in the build. */}
      {item.state === "ready" && item.note ? <p className="max-w-[70ch] text-small text-ink-muted">{item.note}</p> : null}
      {item.state === "location-offline" ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink-muted">
          <Badge tone="warning">
            <CircleAlert aria-hidden /> Storage not connected: {item.locationName ?? "its storage location"}
          </Badge>
          {WHILE_AWAY[item.kind]}
        </p>
      ) : null}
      {trouble ? (
        <p className="flex items-start gap-1.5 text-small text-danger">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          Failed: {line}
        </p>
      ) : null}
      {item.state === "failed" && item.kind === "streets" && item.taskId ? <StreetsBuildControls item={item} /> : null}
      {item.state === "damaged" && item.kind === "extract" && item.collectionId ? (
        <RepairSourceFile collectionId={item.collectionId} hosts={item.update?.hosts ?? []} />
      ) : null}
      {item.state === "ready" && !item.ageless && overAYearOld(item.dataDate, context.now) ? (
        <p>
          <Badge>Over a year old</Badge>
        </p>
      ) : null}
    </div>
  );
}

/** A walking and cycling build's own buttons: Cancel while under way or waiting; Try again and Dismiss once it failed. */
function StreetsBuildControls({ item }: { item: MapDataItem }) {
  const act = useStreetsBuildAction();
  const jobId = item.taskId!;
  const what = item.title.replace(/^Streets for routes: /, "");
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {item.state === "failed" ? (
        <>
          <Button size="sm" className={touchSize} loading={act.isPending} onClick={() => act.mutate({ jobId, action: "resume" })}>
            Try again
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className={touchSize}
            disabled={act.isPending}
            onClick={() => act.mutate({ jobId, action: "dismiss" })}
            aria-label={`Dismiss: walking and cycling for ${what}`}
          >
            Dismiss
          </Button>
        </>
      ) : (
        <Button
          size="sm"
          variant="ghost"
          className={cn("-ml-2", touchSize)}
          loading={act.isPending}
          onClick={() => act.mutate({ jobId, action: "cancel" })}
          aria-label={`Cancel walking and cycling for ${what}`}
        >
          Cancel
        </Button>
      )}
      {act.isError ? (
        <span role="alert" className="text-small text-danger">
          {errorMessage(act.error)}
        </span>
      ) : null}
    </div>
  );
}

/** A damaged source file: fetch only the damaged stretch again, saying from where before the press. */
function RepairSourceFile({ collectionId, hosts }: { collectionId: string; hosts: string[] }) {
  const repair = useRepairSourceFile();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button size="sm" className={touchSize} disabled={repair.isPending || repair.isSuccess} onClick={() => repair.mutate(collectionId)}>
        Repair the damaged part
      </Button>
      {/* A failure is an alert, so a screen reader says it as it appears; the hint before it is plain text. */}
      {repair.isError ? (
        <span role="alert" className="text-small text-danger">
          {errorMessage(repair.error)}
        </span>
      ) : (
        <span className="text-small text-ink-muted">
          {repair.isSuccess
            ? "Repairing: follow it in Downloads and tasks."
            : `Fetches only the damaged part again${hosts.length > 0 ? `, from ${hosts.join(" and ")}` : ""}, not the whole file.`}
        </span>
      )}
    </div>
  );
}

/** What a place's name says beside it: home, drawn, everywhere. */
function placeNote(place: MapDataPlace, home: string | null): string | null {
  if (place.type === "country" && place.country === home) return "Home";
  if (place.type === "area") return "Drawn on the map";
  if (place.type === "world") return "Everywhere, at less detail";
  return null;
}

/** The columns' names over the rows, on a wide screen only (each cell says its own name to a screen reader). */
export function PlaceHeader({ columns }: { columns: MapDataBundleKind[] }) {
  return (
    <div
      aria-hidden
      className="hidden gap-x-4 border-b border-border pb-2 text-small font-medium text-ink-muted md:grid"
      style={{ gridTemplateColumns: gridColumns(columns.length) }}
    >
      <span>Place</span>
      {columns.map((kind) => (
        <span key={kind}>{BUNDLE_COLUMNS[kind]}</span>
      ))}
      <span className="text-right">Size</span>
      <span />
    </div>
  );
}

const gridColumns = (count: number) => `minmax(0,1.7fr) repeat(${count}, minmax(0,1fr)) 5.5rem 2.75rem`;

export function PlaceRow({ place, context }: { place: MapDataPlace; context: RowContext }) {
  const arrived = context.arrival?.place === place.key ? context.arrival : null;
  const [open, setOpen] = useState(arrived !== null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: opened once for each arrival, then left as the person leaves it
  useEffect(() => {
    if (arrived) setOpen(true);
  }, [arrived?.at]);
  const [moving, setMoving] = useState(false);
  const detailsId = useId();
  const now = context.now ?? Date.now();
  const byKind = new Map(place.bundles.map((bundle) => [bundle.kind, withLiveFraction(place, bundle, context.downloads)]));
  const note = placeNote(place, context.home);
  const canUpdate = place.items.some(updatableHere);
  const toMove = place.items.filter(movable);
  const canRemove = place.items.some(removable);
  const imagery = byKind.get("imagery");
  // A drawn area or the world's basics offer only what they can have: a map and nearby places, no routes or walking and cycling.
  const offered = (kind: MapDataBundleKind) => place.type === "country" || kind === "map" || kind === "nearby";
  const nearbyInPart = nearbyHeldInPart(place);
  const mapInPart = mapHeldInPart(place);
  const kinds = heldKindsText(place);
  const kindCount = heldKindsText(place, true);
  return (
    // A narrow column for the text (a phone at large text; rem here follows the text): the size goes under the name, so the
    // name is not squeezed to a letter a line beside the size and the menu.
    <li data-pattern="row" data-place={place.key} className="@container/place py-1">
      <div
        className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-0.5 py-2 @max-[20rem]/place:grid-cols-[minmax(0,1fr)_auto] md:[grid-template-columns:var(--place-grid)] md:gap-x-4"
        style={{ "--place-grid": gridColumns(context.columns.length) } as React.CSSProperties}
      >
        <h3 className="min-w-0 @max-[20rem]/place:col-start-1 @max-[20rem]/place:row-start-1 md:col-auto">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen((current) => !current)}
            className="group flex min-h-11 w-full min-w-0 items-center gap-1.5 rounded-control text-left md:min-h-8 md:pointer-coarse:min-h-11"
          >
            <span className="min-w-0">
              <span className="text-body font-medium text-ink [overflow-wrap:anywhere] group-hover:underline group-hover:decoration-1 group-hover:underline-offset-2">
                {place.name}
              </span>
              {/* A line of its own: beside the name it broke after the dot on a phone ("World basics ·" / "everywhere, less detail"). */}
              {note ? (
                <>
                  <span className="sr-only"> · </span>
                  <span className={cn("block text-small text-ink-muted", kinds && "sr-only")}>{note}</span>
                </>
              ) : null}
              {/* Phones show a count without cutting it short; desktop keeps the kind names. */}
              {kinds ? (
                <>
                  <span data-part="held-kinds-count" className="block text-small text-ink-muted md:hidden">
                    {note ? (
                      <span aria-hidden>
                        {note}
                        {" · "}
                      </span>
                    ) : null}
                    {kindCount}
                  </span>
                  <span data-part="held-kinds" title={kinds} className="hidden text-small text-ink-muted md:block">
                    {note ? (
                      <span aria-hidden>
                        {note}
                        {" · "}
                      </span>
                    ) : null}
                    <span className="sr-only"> · Nearby places held: </span>
                    {kinds}
                  </span>
                </>
              ) : null}
              {place.parts.length > 0 ? <span className="block text-micro text-ink-muted">{place.parts.join(", ")}</span> : null}
            </span>
            <ChevronDown
              aria-hidden
              className={cn("size-4 shrink-0 text-ink-muted transition-transform duration-(--duration-fast)", open && "rotate-180")}
            />
          </button>
        </h3>
        <div
          data-part="marks"
          className="order-last col-span-3 flex flex-wrap items-center gap-x-4 gap-y-1 @max-[20rem]/place:col-span-full md:order-none md:col-span-1 md:contents"
        >
          {context.columns.map((kind) => (
            // A kind a place cannot have holds its column on a wide screen; on a phone it takes no room.
            <span key={kind} className="min-w-0 max-md:has-[[data-state=not-offered]]:hidden">
              <StateMark
                bundle={offered(kind) ? (byKind.get(kind) ?? null) : null}
                name={BUNDLE_NAMES[kind]}
                place={place.name}
                onAdd={() => context.onAdd(place, kind)}
                partly={kind === "nearby" ? nearbyInPart : kind === "map" && mapInPart}
                now={now}
              />
            </span>
          ))}
          {imagery ? (
            <span className="md:hidden">
              <StateMark bundle={imagery} name={BUNDLE_NAMES.imagery} place={place.name} now={now} />
            </span>
          ) : null}
        </div>
        <span className="tabular text-right text-small text-ink-muted @max-[20rem]/place:col-start-1 @max-[20rem]/place:row-start-2 @max-[20rem]/place:text-left">
          {place.sizeBytes > 0 ? formatBytes(place.sizeBytes) : "–"}
        </span>
        <div className="@max-[20rem]/place:col-start-2 @max-[20rem]/place:row-start-1">
          <MapDataMenu
            label={`Actions for ${place.name}`}
            onUpdate={canUpdate ? () => context.onUpdate(place) : undefined}
            onMove={toMove.length > 0 ? () => setMoving(true) : undefined}
            onRemove={canRemove ? () => context.onRemove(place) : undefined}
            onDetails={() => setOpen((current) => !current)}
            detailsOpen={open}
          />
        </div>
      </div>
      {open ? <PlaceDetails id={detailsId} place={place} context={context} /> : <div id={detailsId} hidden />}
      {toMove.length > 0 ? <MoveItemsDialog items={toMove.map(asManaged)} open={moving} onOpenChange={setMoving} /> : null}
    </li>
  );
}

/** One thing in a bundle's details; where the bundle holds two of the same kind (two maps), each with its own Remove…. */
function ItemLine({ item, context, alone, shown }: { item: MapDataItem; context: RowContext; alone: boolean; shown: Shown }) {
  const [removing, setRemoving] = useState(false);
  if (alone) return <ItemState item={item} context={context} title={itemTitle(item)} shown={shown} />;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3">
      <div className="min-w-0">
        <ItemState item={item} context={context} title={itemTitle(item)} shown={shown} />
      </div>
      <Button
        size="sm"
        variant="ghost"
        className={cn("text-danger", touchSize)}
        onClick={() => setRemoving(true)}
        aria-label={`Remove ${itemTitle(item)}…`}
      >
        Remove…
      </Button>
      <RemoveDialog item={item} open={removing} onOpenChange={setRemoving} />
    </div>
  );
}

function BundleDetail({
  place,
  bundle,
  context,
  shown,
}: {
  place: MapDataPlace;
  bundle: MapDataBundle;
  context: RowContext;
  shown: Shown;
}) {
  const items = place.items.filter((item) => bundle.items.includes(item.key));
  const download = downloadOf(place, bundle, context.downloads);
  // Two of one kind (two maps, or two copies of hills and heights): each can be removed on its own. Street names from
  // OpenStreetMap can always be removed on their own, the map kept.
  const twice = (item: MapDataItem) =>
    (isStreetNames(item) && removable(item)) ||
    ((item.kind === "map" || item.kind === "terrain") &&
      removable(item) &&
      items.filter((other) => other.kind === item.kind && removable(other)).length > 1);
  // A country with its map and no street names: offered, never read unasked (an Outpost that held the country before
  // street names were read does not read them on its upgrade).
  const offerStreets =
    bundle.kind === "map" && place.type === "country" && bundle.state !== "none" && !items.some(isStreetNames) && context.onAddStreetNames;
  return (
    <div className="grid gap-2 md:grid-cols-[10rem_minmax(0,1fr)] md:gap-x-6">
      <h4 className="text-small font-semibold text-ink">{BUNDLE_NAMES[bundle.kind]}</h4>
      <div className="grid min-w-0 gap-3">
        {bundle.state === "none" ? (
          <p className="text-small text-ink-muted">
            Not added.{" "}
            {bundle.kind === "nearby" ? (
              "Add each kind below."
            ) : (
              <button
                type="button"
                onClick={() => context.onAdd(place, bundle.kind)}
                className="text-primary underline decoration-1 underline-offset-2"
              >
                Add {BUNDLE_NAMES[bundle.kind].toLowerCase()}
              </button>
            )}
          </p>
        ) : isUnderWay(bundle) && !download ? (
          <MapDataProgress bundle={bundle} label={`${BUNDLE_NAMES[bundle.kind]} for ${place.name}`} />
        ) : (
          <p className="tabular text-small text-ink">
            {bundle.state === "ready" &&
            (bundle.kind === "nearby" ? nearbyHeldInPart(place) : bundle.kind === "map" && mapHeldInPart(place))
              ? bundleStateText(bundle, download, context.now).replace(/^Ready/, "Held in part only")
              : bundleStateText(bundle, download, context.now)}
          </p>
        )}
        {bundle.kind === "map" && bundle.state !== "none" ? <MapDetail place={place} regions={context.regions} /> : null}
        {items.map((item) => (
          <ItemLine key={item.key} item={item} context={context} alone={!twice(item)} shown={shown} />
        ))}
        {offerStreets ? (
          <p className="text-small text-ink-muted">
            <span className="font-medium text-ink">Street names from OpenStreetMap</span>: not added. Every named street, to find by name,
            read from the country's source file.{" "}
            <button
              type="button"
              onClick={() => context.onAddStreetNames?.(place)}
              className="text-primary underline decoration-1 underline-offset-2"
            >
              Add street names
            </button>
          </p>
        ) : null}
        {/* Every kind the place can have, held or not: each added or removed on its own. */}
        {bundle.kind === "nearby" ? (
          <NearbyKindsList
            place={place}
            busy={isUnderWay(bundle)}
            onAdd={(kind) => context.onAddKind(place, kind)}
            mark={context.arrival?.place === place.key ? context.arrival.line : null}
          />
        ) : null}
      </div>
    </div>
  );
}

function PlaceDetails({ id, place, context }: { id: string; place: MapDataPlace; context: RowContext }) {
  const file = place.sourceFile;
  const map = place.items.find((item) => item.kind === "map" && item.collectionId);
  const region = map ? context.regions.find((each) => each.id === map.collectionId) : undefined;
  const shown = shownDownloads(place, context.downloads);
  return (
    <section id={id} aria-label={`${place.name} in detail`} className="mb-3 grid gap-4 rounded-panel bg-surface px-4 py-4">
      {place.bundles.map((bundle) => (
        <BundleDetail
          key={bundle.kind}
          place={place}
          bundle={withLiveFraction(place, bundle, context.downloads)}
          context={context}
          shown={shown}
        />
      ))}
      {place.type === "country" ? (
        <div className="grid gap-2 md:grid-cols-[10rem_minmax(0,1fr)] md:gap-x-6">
          <h4 className="text-small font-semibold text-ink">Source file</h4>
          <div className="grid gap-2">
            {file ? (
              <ItemState item={file} context={context} title={file.title} shown={shown} />
            ) : (
              <p className="text-small text-ink-muted">{notKeptLine(place.lastRead)}</p>
            )}
            <p className="max-w-[60ch] text-small text-ink-muted">
              OpenStreetMap's whole record of the country. Routes and nearby places are read from it.
            </p>
          </div>
        </div>
      ) : null}
      <p className="text-small text-ink-muted">
        <Joined
          parts={[
            // "228 kB on Internal storage", as the screen's own line says it: not "Kept on" under a source file "Not kept".
            place.sizeBytes > 0 && place.locations.length > 0
              ? `${formatBytes(place.sizeBytes)} on ${namesText(place.locations)}`
              : place.locations.length > 0
                ? `On ${namesText(place.locations)}`
                : place.sizeBytes > 0
                  ? formatBytes(place.sizeBytes)
                  : null,
            place.stale > 0 ? `${place.stale} over a year old` : null,
          ]}
        />
      </p>
      <div className="flex flex-wrap gap-2">
        {place.items.some(updatableHere) ? (
          <Button size="sm" className={touchSize} onClick={() => context.onUpdate(place)}>
            Update
          </Button>
        ) : null}
        {place.items.some(removable) ? (
          <Button size="sm" variant="ghost" className={cn("text-danger", touchSize)} onClick={() => context.onRemove(place)}>
            Remove…
          </Button>
        ) : null}
        {region ? (
          <Button size="sm" variant="ghost" asChild className={touchSize}>
            <Link to={cameraLink(region.bounds)}>
              <Scan /> Show on the map
            </Link>
          </Button>
        ) : null}
      </div>
    </section>
  );
}

/** "On this phone": map areas kept in this browser, in the same row as every place. */
export function KeptHereRow({ name, line, bytes }: { name: string; line: string; bytes: number }) {
  return (
    <li data-pattern="row" data-place="on-this-device" className="py-1">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 py-2 md:gap-x-4">
        <h3 className="min-w-0">
          <Link
            to="/kept"
            className="flex min-h-11 items-center text-body font-medium text-ink hover:underline hover:decoration-1 hover:underline-offset-2 md:min-h-8"
          >
            {name}
          </Link>
        </h3>
        <span className="tabular text-right text-small text-ink-muted">{bytes > 0 ? formatBytes(bytes) : "–"}</span>
        <MapDataMenu label={`Actions for ${name}`} />
        <p data-pattern="state" className="col-span-3 text-small text-ink-muted">
          {line}
        </p>
      </div>
    </li>
  );
}
