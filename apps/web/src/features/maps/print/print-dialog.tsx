/**
 * The second step of "Print or save as PDF": the page itself. A preview of the sheet as
 * it will be made, what to put on it, and the making.
 *
 * The preview is the real thing at low resolution: the same off-screen map, the same
 * layout, one device pixel to each of the map's instead of two and a half. Nothing is
 * made until "Make the PDF" is pressed, and the file is then offered to save or share;
 * a browser will not let a page start a download by itself long after the press that
 * asked for it, so saving is a second, deliberate press.
 */
import { type Bbox, formatBytes, magneticModelInfo, northsAt, type TrackWithGeometryDto } from "@outpost/shared";
import { type UseQueryResult, useQueries } from "@tanstack/react-query";
import { CircleAlert, Printer } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ErrorState, Notice } from "@/components/page";
import { PrintNotice } from "@/components/print-notice";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Checkbox, Progress, Segmented, Select, Skeleton } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { formatBboxSize, overlaps } from "@/lib/map/geo";
import { graticule } from "@/lib/map/graticule";
import { DEFAULT_MAP_STYLE, MAP_STYLE_IDS, MAP_STYLES, type MapStyleId } from "@/lib/map/map-styles";
import { FALLBACK_THEME } from "@/lib/map/palette";
import { formatScale, frameOfBox } from "@/lib/map/scale";
import type { StyleInput } from "@/lib/map/style";
import { readStored, STORAGE_KEYS } from "@/lib/map/view";
import type { MadePdf } from "@/lib/pdf/made-pdf";
import { type PageGeometry, PT_PER_MM, paperName } from "@/lib/pdf/paper";
import { PdfButtons, PdfStatus, useMadePdf } from "@/lib/pdf/pdf-actions";
import { fitPage, layoutPages, type MagneticNorth, printedTitle } from "@/lib/pdf/sheet";
import { usePrinting } from "@/lib/printing";
import { cn, formatLongDate } from "@/lib/utils";
import { mapsKeys, useMapOverview, useMarkers, useTracks } from "../data";
import { useStoredState } from "../hooks";
import { imageryCredits } from "../imagery/use-satellite";
import type { ReadoutFormat } from "../lib/coords";
import type { OverlaySource } from "../map/overlays";
import { creditsFor } from "../map-footer";
import { coverageWarning, mapCoverage } from "./coverage";
import { printedCredits } from "./credits";
import {
  assemblePdf,
  deviceLimits,
  drawPage,
  drawPieces,
  type MapPicture,
  PREVIEW_PLAN,
  PrintMap,
  PrintMapError,
  pageDay,
  pieceView,
} from "./export";
import { mapFileName, mapLibraryTitle, mapViewPath, mapWords, withMapWords } from "./map-words";
import { overlayOn, PRINT_OVERLAYS, type PrintContext, type PrintSelection, partsOn, printStyle } from "./overlays";
import { planNote, type RasterPlan, type Resolution } from "./pieces";
import { SheetView } from "./sheet-view";

/** What the map on screen may show that no tick box puts on paper, by the overlay source it is drawn from: said in the dialog when showing. */
const NOT_PRINTED: ReadonlyArray<readonly [OverlaySource, string]> = [
  ["o-population", "population density"],
  ["o-satellites", "satellites overhead"],
  ["o-celnav", "lines of position and the fix"],
];

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
/** Magnetic north at the middle of the box today, and how far it moves in a year; null outside the model's years. */
function magneticAt(bbox: Bbox, lines: boolean, now = new Date()): MagneticNorth | null {
  const lat = (bbox[1] + bbox[3]) / 2;
  const lon = (bbox[0] + bbox[2]) / 2;
  try {
    const declination = northsAt(lat, lon, now).declination;
    const later = northsAt(lat, lon, new Date(now.getTime() + 365.25 * 86_400_000)).declination;
    if (!Number.isFinite(declination) || !Number.isFinite(later)) return null;
    return { declination, annualChange: later - declination, model: magneticModelInfo().name, lines };
  } catch {
    return null;
  }
}

interface Lines {
  geometries: TrackWithGeometryDto[];
  pending: boolean;
  error: unknown;
}
// Kept outside the component so that its result keeps its identity until a route's data changes.
const combineLines = (results: Array<UseQueryResult<TrackWithGeometryDto>>): Lines => ({
  geometries: results.flatMap((result) => (result.data ? [result.data] : [])),
  pending: results.some((result) => result.isPending),
  error: results.find((result) => result.isError)?.error,
});

/**
 * What the dialog holds outside React's state: the off-screen map of the preview, a
 * making in progress, and the addresses of pictures and files, which a browser keeps
 * in memory until they are given back.
 */
class Holdings {
  previewMap: Promise<PrintMap> | null = null;
  making: AbortController | null = null;
  private readonly urls = new Set<string>();

  hold(blob: Blob): string {
    const url = URL.createObjectURL(blob);
    this.urls.add(url);
    return url;
  }

  release(url: string | undefined): void {
    if (!url) return;
    URL.revokeObjectURL(url);
    this.urls.delete(url);
  }

  closePreviewMap(): void {
    const open = this.previewMap;
    this.previewMap = null;
    void open?.then((map) => map.destroy()).catch(() => undefined);
  }

  /** Everything, on leaving. */
  dispose(): void {
    this.making?.abort();
    this.closePreviewMap();
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.urls.clear();
  }
}

type Preview = { status: "drawing"; url?: string } | { status: "ready"; url: string } | { status: "error"; message: string };

type Made =
  | { status: "idle" }
  | { status: "making"; done: number; of: number }
  | { status: "error"; message: string }
  | {
      status: "ready";
      url: string;
      file: File;
      /** What the library calls it, should it be added there. */
      libraryTitle: string;
      plan: RasterPlan;
      pictures: Array<MapPicture & { url: string }>;
      /** Lines of lettering drawn as pictures because the PDF's typeface lacks their characters. */
      drawnAsPictures: number;
    };

export function PrintDialog({
  geometry: chosenGeometry,
  bbox: chosenBox,
  scale,
  style,
  format,
  resolution,
  onResolutionChange,
  onBack,
  onScreen,
}: {
  /** The page as the box on the map was drawn for it, with the strip under the map at its usual height. */
  geometry: PageGeometry;
  /** The ground in the box on the map. The page may show a little less of it, top and bottom, to make room for its notes. */
  bbox: Bbox;
  /** The 1:n along the middle of the sheet. */
  scale: number;
  /** The style of the map on screen: what is installed, and how the map is set. */
  style: Omit<StyleInput, "overlays">;
  format: ReadoutFormat;
  resolution: Resolution;
  onResolutionChange: (resolution: Resolution) => void;
  /** Back to the map, to change the area or the paper. */
  onBack: () => void;
  /** What one of the map's overlay sources holds on screen now, for the overlays that print what the map shows. */
  onScreen?: PrintContext["onScreen"];
}) {
  const overview = useMapOverview();
  const markers = useMarkers();
  const tracks = useTracks();
  const here = useMemo(
    () => (tracks.data ?? []).filter((track) => track.bounds && overlaps(track.bounds, chosenBox)),
    [tracks.data, chosenBox],
  );
  const lines = useQueries({
    queries: here.map((track) => ({
      queryKey: mapsKeys.track(track.id),
      queryFn: () => api.get<{ track: TrackWithGeometryDto }>(`/api/maps/tracks/${track.id}`).then((data) => data.track),
      staleTime: 5 * 60_000,
    })),
    combine: combineLines,
  });

  // The zoom the page is drawn at: the same for the box on the map and for the page, which is as wide, at the same scale.
  const zoom = useMemo(() => frameOfBox(chosenBox, chosenGeometry.mapPixels).zoom, [chosenBox, chosenGeometry]);
  const [limits] = useState(deviceLimits);
  // Which routes are hidden on the map on screen, read once: the page starts from what is showing.
  const [hiddenTracks] = useState(() => readStored(STORAGE_KEYS.hiddenTracks, isStringArray, []));

  const chosenTicks = useMemo(
    () => graticule(chosenBox, chosenGeometry.map, format === "dms" ? "dms" : "decimal"),
    [chosenBox, chosenGeometry, format],
  );

  const loading = overview.isPending || markers.isPending || tracks.isPending || lines.pending;
  const failed = overview.error ?? markers.error ?? tracks.error ?? lines.error;
  const context = useMemo<PrintContext | null>(() => {
    if (!overview.data || !markers.data || !tracks.data || lines.pending) return null;
    return {
      bbox: chosenBox,
      zoom,
      // Paper is light whatever the screen is set to.
      theme: style.flavour === "light" ? style.theme : FALLBACK_THEME.light,
      sources: style.sources,
      regions: overview.data.regions,
      markers: markers.data,
      tracks: tracks.data,
      geometries: lines.geometries,
      graticule: chosenTicks,
      live: {
        hillshade: style.hillshade,
        contours: style.contours ?? false,
        hiddenTracks,
        satellite: style.satellite ?? false,
        roadNumbers: style.roadNumbers ?? false,
      },
      onScreen,
    };
  }, [overview.data, markers.data, tracks.data, lines, chosenBox, zoom, style, chosenTicks, hiddenTracks, onScreen]);

  const [selection, setSelection] = useState<PrintSelection>({ overlays: {}, parts: {} });
  // A page that shows one route is most likely a page about that route.
  const [title, setTitle] = useState<string | null>(null);
  /**
   * Magnetic north on the sheet: the MN arrow, its figure, and lines across the map to set a compass against. Off unless
   * chosen, so the page is as it always was; the choice is remembered in this browser.
   */
  const [magneticOn, setMagneticOn] = useStoredState<boolean>(
    "outpost.maps.print.magnetic",
    (value): value is boolean => typeof value === "boolean",
    false,
  );
  const suggested = here.length === 1 ? here[0]!.name : "";
  const shownTitle = title ?? suggested;

  /** The page starts in the style of the map on screen, if that one prints; the night style does not. */
  const [mapStyle, setMapStyle] = useState<MapStyleId>(() =>
    style.mapStyle && MAP_STYLES[style.mapStyle].printable ? style.mapStyle : DEFAULT_MAP_STYLE,
  );
  const printed = useMemo(
    () => (context ? printStyle(context, selection, PRINT_OVERLAYS, { origin: style.origin, cacheKey: style.cacheKey, mapStyle }) : null),
    [context, selection, style.origin, style.cacheKey, mapStyle],
  );
  const hasTiles = style.sources?.hasTiles ?? false;
  const credits = useMemo(() => {
    const attributions = style.sources?.attributions ?? [];
    const drawn = [
      ...creditsFor(attributions, { hasTiles, terrain: printed?.usesTerrain ?? false }),
      ...imageryCredits(printed?.imagery ?? []),
    ];
    return printedCredits(drawn, attributions);
  }, [style.sources, hasTiles, printed?.usesTerrain, printed?.imagery]);

  // ── The page: the notes and credits measured first, the map given the height that leaves (lib/pdf/sheet.ts) ──

  const date = formatLongDate(new Date());
  const magnetic = useMemo(() => (magneticOn ? magneticAt(chosenBox, true) : null), [magneticOn, chosenBox]);
  const notes = printed?.notes;
  const { geometry, bbox } = useMemo(
    () =>
      fitPage({
        paper: chosenGeometry.paper,
        orientation: chosenGeometry.orientation,
        bbox: chosenBox,
        scale,
        title: shownTitle,
        date,
        credits,
        notes,
        magnetic,
      }),
    [chosenGeometry, chosenBox, scale, shownTitle, date, credits, notes, magnetic],
  );
  const pixels = geometry.mapPixels;
  const frame = useMemo(() => frameOfBox(bbox, pixels), [bbox, pixels]);
  const ticks = useMemo(() => graticule(bbox, geometry.map, format === "dms" ? "dms" : "decimal"), [bbox, geometry, format]);
  /** The title as the page prints it: cut short where it would run into the scale, which the field then says. */
  const titleOnPage = useMemo(
    () => printedTitle({ geometry, scale, title: shownTitle, magnetic }),
    [geometry, scale, shownTitle, magnetic],
  );
  const titleCut = titleOnPage !== shownTitle.trim();
  /** How much shorter than the box on the map the map is, in millimetres, to make room for the notes under it. */
  const shortenedBy = Math.round((chosenGeometry.map.height - geometry.map.height) / PT_PER_MM);

  // ── The preview ──

  const [preview, setPreview] = useState<Preview>({ status: "drawing" });
  const [held] = useState(() => new Holdings());
  useEffect(() => () => held.dispose(), [held]);
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is there to draw again after a failure
  useEffect(() => {
    if (!printed) return;
    const stop = new AbortController();
    setPreview((current) => ({ status: "drawing", url: current.status === "error" ? undefined : current.url }));
    // A moment's pause, so that ticking three boxes draws once.
    const timer = window.setTimeout(async () => {
      try {
        const plan = PREVIEW_PLAN(pixels);
        if (held.previewMap) (await held.previewMap).setStyle(printed.style);
        else held.previewMap = PrintMap.create(printed.style, pieceView(frame, pixels, plan.pieces[0]!, plan.pixelRatio), limits.maxSide);
        const map = await held.previewMap;
        if (stop.signal.aborted) return;
        const [picture] = await drawPieces(map, frame, pixels, plan, undefined, stop.signal);
        if (stop.signal.aborted || !picture) return;
        const url = held.hold(picture.blob);
        setPreview((current) => {
          if (current.status !== "error") held.release(current.url);
          return { status: "ready", url };
        });
      } catch (error) {
        if (stop.signal.aborted || (error instanceof PrintMapError && error.failure === "stopped")) return;
        // A map that has failed is not used again.
        held.closePreviewMap();
        setPreview({ status: "error", message: errorMessage(error) });
      }
    }, 150);
    return () => {
      window.clearTimeout(timer);
      stop.abort();
    };
  }, [held, printed, frame, pixels, limits.maxSide, attempt]);

  // ── The file ──

  const [made, setMade] = useState<Made>({ status: "idle" });
  // Anything that changes the page makes a file already made out of date.
  // biome-ignore lint/correctness/useExhaustiveDependencies: listed because the page is made from them, not because they are read here
  useEffect(() => {
    held.making?.abort();
    setMade((current) => {
      if (current.status === "ready") {
        held.release(current.url);
        for (const picture of current.pictures) held.release(picture.url);
      }
      return { status: "idle" };
    });
  }, [held, printed, frame, pixels, shownTitle, resolution, credits, magneticOn]);

  const sheetsOf = (pictures: Array<{ id: string; x: number; y: number; width: number; height: number }>) =>
    layoutPages({ geometry, bbox, scale, title: shownTitle, date, credits, notes, graticule: ticks, pictures, magnetic });
  const sheets = sheetsOf(made.status === "ready" ? made.pictures : [{ id: "preview", x: 0, y: 0, ...pixels }]);
  const pictureUrls =
    made.status === "ready"
      ? Object.fromEntries(made.pictures.map((picture) => [picture.id, picture.url]))
      : { preview: preview.status === "error" ? undefined : preview.url };

  /** The ticked parts of one of the things that can be put on the map, or null when it is not ticked at all. */
  const ticked = (id: string): Set<string> | null => {
    const overlay = PRINT_OVERLAYS.find((item) => item.id === id);
    return overlay && context && overlayOn(overlay, context, selection) ? partsOn(overlay, context, selection) : null;
  };

  const make = async () => {
    if (!printed) return;
    const stop = new AbortController();
    held.making = stop;
    setMade({ status: "making", done: 0, of: 0 });
    try {
      // One off-screen map at a time: the preview's is closed first, and opened again if something is changed afterwards.
      held.closePreviewMap();
      const drawn = await drawPage(
        (first, maxSide) => PrintMap.create(printed.style, first, maxSide),
        frame,
        pixels,
        resolution,
        limits,
        (done, of) => !stop.signal.aborted && setMade({ status: "making", done, of }),
        stop.signal,
      );
      const now = new Date();
      // The picture cannot be searched, so the file also says in words what it shows (map-words.ts).
      const words = mapWords({
        title: shownTitle,
        bbox,
        scale,
        date: formatLongDate(now),
        paper: paperName(geometry.paper, geometry.orientation),
        names: drawn.pictures.flatMap((picture) => picture.names),
        // Only what was ticked, and so drawn: the words say what is on the page, not what could have been.
        places: ticked("places")
          ? (markers.data ?? [])
              .filter((marker) => marker.lon >= bbox[0] && marker.lon <= bbox[2] && marker.lat >= bbox[1] && marker.lat <= bbox[3])
              .map((marker) => marker.name)
          : [],
        routes: here.filter((track) => ticked("routes")?.has(track.id)).map((track) => track.name),
      });
      const [mapPage, ...notesPages] = sheetsOf(drawn.pictures);
      const file = await assemblePdf(
        [withMapWords(mapPage!, geometry.map, words), ...notesPages],
        drawn.pictures,
        shownTitle.trim() || "Map",
        pageDay(now),
      );
      if (stop.signal.aborted) return;
      setMade({
        status: "ready",
        url: held.hold(file.blob),
        file: new File([file.blob], mapFileName(shownTitle, bbox, scale, now), { type: "application/pdf" }),
        libraryTitle: mapLibraryTitle(shownTitle, bbox, scale, now),
        plan: drawn.plan,
        pictures: drawn.pictures.map((picture) => ({ ...picture, url: held.hold(picture.blob) })),
        drawnAsPictures: file.drawnAsPictures,
      });
    } catch (error) {
      if (stop.signal.aborted || (error instanceof PrintMapError && error.failure === "stopped")) return;
      setMade({ status: "error", message: errorMessage(error) });
    }
  };

  // Saving, adding to the library and sharing are the same three things as for every PDF made here.
  const pdf = useMemo<MadePdf | null>(
    () =>
      made.status === "ready"
        ? { file: made.file, title: made.libraryTitle, kind: "Map", from: { what: "the map", path: mapViewPath(bbox, frame.zoom) } }
        : null,
    [made, bbox, frame.zoom],
  );
  const madePdf = useMadePdf(pdf);

  // ── What to say about the page before it is made ──

  const coverage = useMemo(
    () => coverageWarning(mapCoverage(bbox, overview.data?.regions ?? [], frame.zoom), hasTiles),
    [bbox, overview.data, frame.zoom, hasTiles],
  );
  const terrainShare = useMemo(() => {
    if (!printed?.usesTerrain) return 1;
    // Terrain is drawn from whatever zoom there is, so any of it counts.
    const covered = mapCoverage(bbox, overview.data?.regions ?? [], 0, "terrain");
    return covered.full + covered.coarser;
  }, [printed?.usesTerrain, bbox, overview.data]);

  const titleId = useId();
  // The browser's own print is offered beside the file, and said to have failed where it does nothing (lib/printing.ts).
  const printing = usePrinting();
  const summary = `${paperName(geometry.paper, geometry.orientation)}, ${formatScale(scale)}, ${formatBboxSize(bbox)}`;
  /** What the map on screen shows that will not be on paper, said under the tick boxes. */
  const leftOff = onScreen ? NOT_PRINTED.filter(([source]) => (onScreen(source)?.features.length ?? 0) > 0).map(([, words]) => words) : [];
  /** What making room for the notes did to the page, said before it is made. */
  const roomNote = [
    shortenedBy > 0
      ? `To make room for the notes under it, the map is ${shortenedBy} mm shorter than the box on the map, and shows ${formatBboxSize(bbox)}.`
      : "",
    sheets.length > 1
      ? `The notes that do not fit under the map are on ${sheets.length === 2 ? "a second page" : `${sheets.length - 1} more pages`} after it.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const pageCount = sheets.length === 1 ? "One page" : sheets.length === 2 ? "Two pages" : `${sheets.length} pages`;
  const busy = made.status === "making";

  return (
    <Dialog open onOpenChange={(open) => !open && onBack()}>
      <DialogContent
        title="Print or save as PDF"
        description={`${pageCount}: ${summary}.`}
        size="xl"
        className="max-md:max-h-[94dvh]"
        // Pressing outside while a page is being drawn would throw the work away.
        onInteractOutside={(event) => busy && event.preventDefault()}
      >
        <DialogBody className="grid gap-5 md:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="grid min-w-0 content-start gap-3">
            <div className="relative grid place-items-center rounded-panel bg-surface-strong p-3 md:p-5">
              {failed ? (
                <ErrorState error={failed} onRetry={() => void Promise.all([overview.refetch(), markers.refetch(), tracks.refetch()])} />
              ) : loading ? (
                <div className="grid w-full gap-2 py-10" aria-busy>
                  <Skeleton className="mx-auto aspect-[3/4] w-2/3 max-w-xs" />
                  <p className="text-center text-small text-ink-muted">Reading your places and routes</p>
                </div>
              ) : (
                <>
                  {/* Every page that will print, side by side: the map's, then any page of the notes that do not fit under it. */}
                  <div className={cn("grid w-full place-items-center gap-3", sheets.length > 1 && "grid-cols-2 items-start")}>
                    {sheets.map((sheet, index) => (
                      <SheetView
                        // biome-ignore lint/suspicious/noArrayIndexKey: the pages are in order and only ever added to or taken from the end
                        key={index}
                        sheet={sheet}
                        pictures={pictureUrls}
                        label={
                          index === 0
                            ? `Preview of the page. ${summary}. ${shownTitle.trim()}`
                            : `Preview of page ${index + 1}: the notes that do not fit under the map.`
                        }
                        className="block h-auto max-h-[42dvh] w-auto max-w-full shadow-float md:max-h-[min(62dvh,34rem)]"
                      />
                    ))}
                  </div>
                  {preview.status === "drawing" ? (
                    <p
                      role="status"
                      className="absolute inset-x-0 bottom-1 mx-auto w-fit rounded-control bg-raised px-2.5 py-1 text-micro text-ink shadow-float"
                    >
                      Drawing the preview
                    </p>
                  ) : null}
                </>
              )}
            </div>
            {preview.status === "error" ? (
              <Notice
                tone="danger"
                icon={<CircleAlert />}
                title="The preview could not be drawn"
                action={
                  <Button size="sm" variant="ghost" onClick={() => setAttempt((current) => current + 1)}>
                    Try again
                  </Button>
                }
              >
                {preview.message}
              </Notice>
            ) : null}
            {roomNote ? <Notice tone="info">{roomNote}</Notice> : null}
            {coverage ? (
              <Notice tone="warning" icon={<CircleAlert />} title={coverage.title}>
                {coverage.detail}
              </Notice>
            ) : null}
            {terrainShare < 0.98 ? (
              <Notice tone="info">
                Terrain is downloaded for {terrainShare < 0.02 ? "none" : `only about ${Math.round(terrainShare * 100)}%`} of this area.
                Contour lines and hill shading stop at its edge.
              </Notice>
            ) : null}
          </div>

          <div className="grid min-w-0 content-start gap-5">
            <Field
              label="Title"
              hint={
                titleCut
                  ? `Too long for this paper: printed under the map as “${titleOnPage}”. Also used to name the file.`
                  : "Printed under the map, and used to name the file."
              }
            >
              {(ids) => (
                <Input
                  {...ids}
                  value={shownTitle}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={80}
                  placeholder="Helvellyn from Glenridding"
                  disabled={busy}
                />
              )}
            </Field>

            <Field label="Map style" hint={MAP_STYLES[mapStyle].hint}>
              {(ids) => (
                <Select<MapStyleId>
                  id={ids.id}
                  aria-describedby={ids["aria-describedby"]}
                  value={mapStyle}
                  onChange={setMapStyle}
                  disabled={busy}
                  options={MAP_STYLE_IDS.filter((id) => MAP_STYLES[id].printable).map((id) => ({ value: id, label: MAP_STYLES[id].label }))}
                />
              )}
            </Field>

            <fieldset className="grid gap-1" disabled={busy}>
              <legend className="pb-1 text-small font-medium text-ink">On the map</legend>
              <ul className="divide-y divide-border border-y border-border">
                {PRINT_OVERLAYS.map((overlay) => {
                  const id = `${titleId}-${overlay.id}`;
                  const reason = context ? overlay.unavailable?.(context) : undefined;
                  const on = context ? overlayOn(overlay, context, selection) : false;
                  const parts = context && on ? (overlay.parts?.(context) ?? []) : [];
                  const ticked = context && on ? partsOn(overlay, context, selection) : new Set<string>();
                  const hint = reason ?? (context ? overlay.hint?.(context) : undefined);
                  return (
                    <li key={overlay.id} className="py-2.5">
                      <div className="flex items-start gap-3">
                        <Checkbox
                          id={id}
                          checked={on}
                          disabled={!context || Boolean(reason)}
                          aria-describedby={hint ? `${id}-hint` : undefined}
                          onCheckedChange={(checked) =>
                            setSelection((current) => ({ ...current, overlays: { ...current.overlays, [overlay.id]: checked === true } }))
                          }
                          className="mt-0.5"
                        />
                        <label htmlFor={id} className="min-w-0 text-small text-ink">
                          {overlay.label}
                          {hint ? (
                            <span id={`${id}-hint`} className="block text-ink-muted">
                              {hint}
                            </span>
                          ) : null}
                        </label>
                      </div>
                      {parts.length > 1 ? (
                        <ul className="mt-2 grid gap-2 pl-[30px]" aria-label={overlay.label}>
                          {parts.map((part) => (
                            <li key={part.id} className="flex items-start gap-3">
                              <Checkbox
                                id={`${id}-${part.id}`}
                                checked={ticked.has(part.id)}
                                onCheckedChange={(checked) =>
                                  setSelection((current) => ({
                                    ...current,
                                    parts: {
                                      ...current.parts,
                                      [overlay.id]: { ...current.parts[overlay.id], [part.id]: checked === true },
                                    },
                                  }))
                                }
                                className="mt-0.5"
                              />
                              <label htmlFor={`${id}-${part.id}`} className="min-w-0 truncate text-small text-ink">
                                {part.label}
                              </label>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
                <li className="py-2.5">
                  <div className="flex items-start gap-3">
                    <Checkbox
                      id={`${titleId}-magnetic`}
                      checked={magneticOn}
                      aria-describedby={`${titleId}-magnetic-hint`}
                      onCheckedChange={(checked) => setMagneticOn(checked === true)}
                      className="mt-0.5"
                    />
                    <label htmlFor={`${titleId}-magnetic`} className="min-w-0 text-small text-ink">
                      Magnetic north
                      <span id={`${titleId}-magnetic-hint`} className="block text-ink-muted">
                        A blue MN arrow beside true north with its angle for today, and blue lines across the map every 30 mm pointing to
                        magnetic north, to set a compass against anywhere on the sheet.
                      </span>
                    </label>
                  </div>
                </li>
              </ul>
              {leftOff.length > 0 ? (
                <p className="pt-2 text-small text-ink-muted">
                  Showing on the map but not printed: {leftOff.join(", ").replace(/, ([^,]*)$/, " and $1")}.
                </p>
              ) : null}
            </fieldset>

            <div className="grid gap-1.5">
              <h3 className="text-small font-medium text-ink">Print quality</h3>
              <Segmented
                label="Print quality"
                value={String(resolution) as "300" | "150"}
                onChange={(next) => !busy && onResolutionChange(Number(next) as Resolution)}
                options={[
                  { value: "300", label: "Best: 300 dpi" },
                  { value: "150", label: "Draft: 150 dpi" },
                ]}
                className="justify-self-start"
              />
              <p className="text-small text-ink-muted">
                300 dots to the inch is sharp on any printer. 150 is quicker to make, and about a quarter of the size to keep or send.
              </p>
            </div>
          </div>
        </DialogBody>

        {/* On a phone what is said about the page takes the first line, and the buttons a row of their own under it. */}
        <DialogFooter className="justify-between max-md:gap-3 max-md:[&>:first-child]:basis-full">
          {made.status === "making" ? (
            <div className="grid min-w-0 flex-1 gap-1.5" role="status">
              <Progress value={made.of ? made.done / made.of : null} tone="lamp" label="Drawing the page" />
              <p className="text-small text-ink-muted">
                {made.of > 1
                  ? `Drawing the map: piece ${Math.min(made.done + 1, made.of)} of ${made.of}.`
                  : "Drawing the map at print resolution."}{" "}
                Keep this tab in front.
              </p>
            </div>
          ) : made.status === "ready" ? (
            <div className="min-w-0 flex-1 text-small" role="status">
              {/* The name says where, at what scale and when, so it is long: it wraps rather than widening the dialog. */}
              <p className="font-medium text-ink [overflow-wrap:anywhere]">
                {made.file.name} <span className="tabular font-normal text-ink-muted">· {formatBytes(made.file.size)}</span>
              </p>
              <p className="text-ink-muted">
                {paperName(geometry.paper, geometry.orientation)} at {made.plan.dpi} dots per inch. Print it at 100%, not “fit to page”, for
                the scale to hold.
              </p>
              {planNote(made.plan, resolution) ? <p className="text-ink-muted">{planNote(made.plan, resolution)}</p> : null}
              {made.drawnAsPictures > 0 ? (
                <p className="text-ink-muted">
                  The title has letters the PDF’s built-in typeface lacks, so it is in the file as a picture, not as text.
                </p>
              ) : null}
              {printing.unanswered ? <PrintNotice printing={printing} instead="Save the PDF and print that." className="mt-2" /> : null}
              <PdfStatus made={madePdf} className="mt-2" />
            </div>
          ) : made.status === "error" ? (
            <Notice tone="danger" icon={<CircleAlert />} title="The page was not made" className="min-w-0 flex-1">
              {made.message}
            </Notice>
          ) : (
            <p className="min-w-0 flex-1 text-small text-ink-muted">
              Made on this device from the maps installed here. Nothing is sent anywhere.
            </p>
          )}
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 max-md:w-full max-md:shrink">
            {made.status === "making" ? (
              <Button
                onClick={() => {
                  held.making?.abort();
                  setMade({ status: "idle" });
                }}
              >
                Stop
              </Button>
            ) : made.status === "ready" ? (
              <>
                {printing.canPrint ? (
                  <Button onClick={printing.print}>
                    <Printer /> Print
                  </Button>
                ) : null}
                {/* From the Home Screen a phone may not save a file at all; the library is the way that always works. */}
                <PdfButtons made={madePdf} lead={printing.standalone ? "library" : "save"} />
              </>
            ) : (
              <>
                <Button onClick={onBack}>Change the area</Button>
                {/* Not before the preview is there to be seen: the page is made from what it shows. */}
                <Button variant="primary" onClick={make} disabled={!printed || preview.status !== "ready"}>
                  {made.status === "error" ? "Try again" : "Make the PDF"}
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>

      {/* What the browser's own Print prints while this is open: the sheet alone, at the size of the paper (see maps.css). */}
      {createPortal(
        <div className="outpost-print-sheet" aria-hidden>
          <style>{`@page { size: ${geometry.width}pt ${geometry.height}pt; margin: 0; }`}</style>
          {sheets.map((sheet, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the pages are in order
            <SheetView key={index} sheet={sheet} pictures={pictureUrls} label="" actualSize />
          ))}
        </div>,
        document.body,
      )}
    </Dialog>
  );
}
