/**
 * The Offline tab of Maps: only what needs the map in view. What covers the view now; "Add this
 * view" (or an area drawn on the map), which opens Keep a map on Offline maps with that area,
 * where its map and its satellite pictures are ticks; keeping the view on this device; and one
 * link to Offline maps, the one place map data is managed.
 */
import { ACTIVE_DOWNLOAD_STATES, type Bbox, type DownloadDto, formatBytes, type InstalledRegion, type MapOverview } from "@outpost/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import { ArrowRight, CircleAlert, Plus, Scan, SquareDashedMousePointer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { ErrorState, Joined, Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/misc";
import { DownloadControls, DownloadProgress } from "@/features/downloads/download-progress";
import { useDownloads } from "@/features/downloads/use-downloads";
import { KeepAreaSection } from "@/features/kept/keep-controls";
import { isValidBbox, overlaps } from "@/lib/map/geo";
import { detailLabel } from "../lib/detail";
import type { MapEngine } from "../map/engine";
import { MapCard } from "../map-chrome";
import { PanelHeading, PanelLoading } from "../ui";

/** What the panel was opened to do, when it was opened from elsewhere on the screen. */
export type OfflineIntent = { type: "add"; presetId?: string; draw?: boolean } | { type: "imagery" } | null;

/** Keep a map, on Offline maps, for an area of the map. */
/**
 * The name an area kept or drawn arrives with, until the person gives one: where it is ("Area at 52.95° N, 4.00° W"),
 * so that two are told apart on Offline maps, rather than each "This view" and "This view (terrain)".
 */
export function areaNameAt(bbox: Bbox): string {
  const lat = (bbox[1] + bbox[3]) / 2;
  const lon = (bbox[0] + bbox[2]) / 2;
  return `Area at ${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? "N" : "S"}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? "E" : "W"}`;
}

export function addAreaLink(bbox: Bbox, name = areaNameAt(bbox)): string {
  const box = bbox.map((value) => Number(value.toFixed(5))).join(",");
  return `/maps/data?add=1&bbox=${box}&name=${encodeURIComponent(name)}`;
}

/** Keep a map for a ready-made area an older link names: the world, or a country (`country-ke`). */
export function addPresetLink(presetId: string | undefined): string {
  if (presetId === "world") return "/maps/data?add=1&world=1";
  const country = /^country-([a-z]{2})$/.exec(presetId ?? "")?.[1];
  return country ? `/maps/data?add=1&country=${country.toUpperCase()}` : "/maps/data?add=1";
}

/** The view, a little inside its edges: the area "Keep a map of this view" offers. */
export function viewArea(view: Bbox): Bbox {
  const inset = (low: number, high: number) => (high - low) * 0.06;
  return [
    view[0] + inset(view[0], view[2]),
    view[1] + inset(view[1], view[3]),
    view[2] - inset(view[0], view[2]),
    view[3] - inset(view[1], view[3]),
  ];
}

function ActiveDownloads({ downloads }: { downloads: DownloadDto[] }) {
  if (downloads.length === 0) return null;
  return (
    <ul className="divide-y divide-border border-y border-border" aria-label="Downloads in progress">
      {downloads.map((download) => (
        <li key={download.id} className="py-3">
          <p className="min-w-0 text-small font-medium text-ink">{download.title}</p>
          <DownloadProgress download={download} className="mt-2" />
          <DownloadControls download={download} className="mt-1 -ml-2" />
        </li>
      ))}
    </ul>
  );
}

function CoverRow({ region }: { region: InstalledRegion }) {
  const terrain = region.tileType === "terrain";
  const trouble = !region.available
    ? "Storage not connected"
    : region.status === "missing"
      ? "The file is missing"
      : region.status === "damaged"
        ? "The file is damaged"
        : region.status === "moving"
          ? "Moving"
          : null;
  return (
    <li className="py-2.5">
      <p className="text-body font-medium text-ink">{region.name}</p>
      <p className="tabular text-small text-ink-muted">
        <Joined parts={[terrain ? "Hills and heights" : detailLabel(region.maxZoom), formatBytes(region.sizeBytes)]} />
      </p>
      {trouble ? (
        <Badge tone="warning" className="mt-1">
          <CircleAlert aria-hidden /> {trouble}
        </Badge>
      ) : null}
    </li>
  );
}

/**
 * The view, as the boxes within one world it covers (two across the 180° meridian), kept up to date as the map moves:
 * for the maps and terrain whose area meets it.
 */
function useView(engine: MapEngine | null): Bbox[] | null {
  const [view, setView] = useState<Bbox[] | null>(() => engine?.getViewBoxes() ?? null);
  useEffect(() => {
    if (!engine) return;
    setView(engine.getViewBoxes());
    return engine.on("moveend", () => setView(engine.getViewBoxes()));
  }, [engine]);
  return view;
}

/** Drawing a box on the map for an area to keep: once drawn, Keep a map on Offline maps opens for it. Escape stops. */
function useDrawArea(engine: MapEngine | null, onDone: () => void, onNeedMap: () => void): string | null {
  const navigate = useNavigate();
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!engine) return;
    onNeedMap();
    engine.setDrawing(true);
    const off = engine.on("box", (result) => {
      engine.setDrawing(false);
      if (result.ok) navigate(addAreaLink(result.bbox));
      else
        setProblem(
          result.reason === "antimeridian"
            ? "That box crosses the 180° meridian. Draw it on one side, then the other."
            : "That box is too small. Drag a larger one.",
        );
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onDone();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      off();
      engine.setDrawing(false);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [engine, navigate, onDone, onNeedMap]);
  return problem;
}

const DRAW_WORDS = "Drag on the map from one corner of the area to the opposite one.";
const noRoomNeeded = () => {};

/**
 * On a phone, drawing an area has a card in the sheet's place, the map in view above it: the Layers sheet it was asked
 * for from has gone, as a dialog over the map would cover the map being drawn on.
 */
export function DrawAreaCard({ engine, onDone }: { engine: MapEngine | null; onDone: () => void }) {
  const problem = useDrawArea(engine, onDone, noRoomNeeded);
  return (
    <MapCard title="Draw an area" onClose={onDone} closeLabel="Stop drawing" focusOnOpen>
      {engine ? (
        <p className="text-small text-ink-muted">{DRAW_WORDS}</p>
      ) : (
        <p className="text-small text-ink-muted">The map cannot be drawn in this browser, so an area cannot be drawn on it.</p>
      )}
      {problem ? <p className="mt-1 text-small text-danger">{problem}</p> : null}
    </MapCard>
  );
}

/** Drawing an area on the map, in the panel beside it: drag a box, then Keep a map for it. Escape stops. */
function DrawArea({ engine, onDone, onNeedMap }: { engine: MapEngine | null; onDone: () => void; onNeedMap: () => void }) {
  const problem = useDrawArea(engine, onDone, onNeedMap);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <div className="grid gap-3 px-4 py-4">
      {/* Takes the place of the button pressed: its heading has the keyboard (WCAG 2.4.3). */}
      <h3 ref={heading} tabIndex={-1} className="text-body font-semibold text-ink focus:outline-none">
        Draw an area
      </h3>
      {engine ? (
        <p className="text-small text-ink">{DRAW_WORDS} Press Escape to stop.</p>
      ) : (
        <Notice tone="warning" icon={<CircleAlert />}>
          The map cannot be drawn in this browser, so an area cannot be drawn on it.
        </Notice>
      )}
      {problem ? <p className="text-small text-danger">{problem}</p> : null}
      <div>
        <Button onClick={onDone}>Stop drawing</Button>
      </div>
    </div>
  );
}

export function OfflinePanel({
  overview,
  engine,
  intent,
  onIntentHandled,
  onNeedMap,
  onDraw,
  onKeep,
  onShowArea,
}: {
  /** On a phone: uncovers a map area being kept, once it is measured, so the box can be seen (`KeepAreaSection`). */
  onShowArea?: () => void;
  /** On a phone: "Keep a map of…", Keep a map's first step as a task with its field in the bar. */
  onKeep?: () => void;
  overview: UseQueryResult<MapOverview>;
  engine: MapEngine | null;
  intent: OfflineIntent;
  onIntentHandled: () => void;
  /** Asks the screen to uncover the map (on a phone, lowers the sheet). */
  onNeedMap: () => void;
  /** Draws the area somewhere else than here (on a phone, with a card over the map: `DrawAreaCard`). */
  onDraw?: () => void;
}) {
  const navigate = useNavigate();
  const downloads = useDownloads();
  const [drawing, setDrawing] = useState(false);
  const view = useView(engine);
  const regions = overview.data?.regions ?? [];
  const covering = view ? regions.filter((region) => view.some((part) => overlaps(region.bounds, part))) : regions;

  useEffect(() => {
    if (!intent) return;
    if (intent.type === "add") {
      // Adding is done in one place, Keep a map on Offline maps; only drawing needs the map.
      if (intent.draw) (onDraw ?? (() => setDrawing(true)))();
      else navigate(addPresetLink(intent.presetId));
    }
    // Satellite pictures are added through Keep a map, for this view or an area drawn.
    if (intent.type === "imagery") navigate("/maps/data?add=1&kinds=imagery");
    onIntentHandled();
  }, [intent, onIntentHandled, navigate, onDraw]);

  if (drawing) return <DrawArea engine={engine} onDone={() => setDrawing(false)} onNeedMap={onNeedMap} />;
  if (overview.isPending) return <PanelLoading />;
  if (overview.isError) {
    return (
      <div className="p-4">
        <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
      </div>
    );
  }

  const mapDownloads = (downloads.data ?? []).filter(
    (download) =>
      (download.kind === "map" || download.kind === "terrain") &&
      (ACTIVE_DOWNLOAD_STATES.includes(download.state) || download.state === "failed"),
  );
  const nothingYet = regions.length === 0;
  // An area is one box, west to east: a view across the 180° meridian cannot be one.
  const acrossMeridian = view !== null && view.length > 1;
  const area = view && !acrossMeridian ? viewArea(view[0]!) : null;
  const canAddView = area !== null && isValidBbox(area) && area[2] - area[0] < 300;

  return (
    <div className="scroll-quiet grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-6 overflow-y-auto px-4 py-4">
      <section aria-label="What covers this view">
        <PanelHeading>What covers this view</PanelHeading>
        {covering.length > 0 ? (
          <ul className="mt-1 divide-y divide-border border-y border-border">
            {covering.map((region) => (
              <CoverRow key={region.id} region={region} />
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-small text-ink-muted">
            {nothingYet
              ? "No offline maps yet. Outpost draws coastlines and borders until a place is added; it then works with no connection."
              : "No offline map covers this view, so only coastlines and borders are drawn here."}
          </p>
        )}
        {mapDownloads.length > 0 ? (
          <div className="mt-3">
            <ActiveDownloads downloads={mapDownloads} />
          </div>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          {onKeep ? (
            <Button variant={nothingYet ? "primary" : "secondary"} onClick={onKeep}>
              <Plus /> Keep a map of…
            </Button>
          ) : null}
          <Button
            variant={nothingYet && !onKeep ? "primary" : "secondary"}
            disabled={!canAddView}
            onClick={() => area && navigate(addAreaLink(area))}
          >
            <Scan /> Keep a map of this view
          </Button>
          <Button variant="ghost" onClick={onDraw ?? (() => setDrawing(true))} disabled={!engine}>
            <SquareDashedMousePointer /> Draw an area
          </Button>
        </div>
        {!canAddView && view ? (
          <p className="mt-1 text-small text-ink-muted">
            {acrossMeridian
              ? "Move the map off the 180° meridian to add the view: an area cannot cross it. Draw an area each side instead."
              : "Zoom in to add the view: it shows more than one area can hold."}
          </p>
        ) : null}
        <p className="mt-4 text-small">
          <Link
            to="/maps/data"
            className="inline-flex min-h-11 items-center gap-1.5 font-medium text-primary underline decoration-1 underline-offset-2 hover:decoration-2 md:min-h-8"
          >
            All offline maps <ArrowRight aria-hidden className="size-4" />
          </Link>
          <span className="block text-ink-muted">
            Countries, routes, nearby places and satellite pictures: add, update and remove them there.
          </span>
        </p>
      </section>

      <KeepAreaSection engine={engine} onShowArea={onShowArea} />
    </div>
  );
}
