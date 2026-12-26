/**
 * The only module that talks to MapLibre for the map on screen. The rest of the maps
 * screen describes what should be on the map (a style, overlay data, a camera) and
 * listens for what the person did; this turns that into MapLibre calls and back.
 * (`print-map.ts`, beside it, draws the off-screen map a printed page is made from.)
 *
 * It is loaded on demand, so the rest of the app never pays for the map library.
 */
import "maplibre-gl/dist/maplibre-gl.css";
import type { Bbox } from "@outpost/shared";
import {
  AJAXError,
  addProtocol,
  type GeoJSONSource,
  type LngLat,
  Map as MapLibreMap,
  type MapMouseEvent,
  type MapTouchEvent,
  Marker,
  setWorkerUrl,
} from "maplibre-gl";
// Served from Outpost's own origin, as the content security policy requires.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import {
  BOX_HANDLES,
  type BoxHandle,
  boxHandleName,
  boxHandlePosition,
  edgeHandleFits,
  edgeValue,
  isCornerHandle,
  moveBoxHandle,
} from "@/lib/map/box-handles";
import { CONTOUR_PROTOCOL } from "@/lib/map/contours";
import { EMPTY, type FeatureCollection } from "@/lib/map/feature-collection";
import { type BoxResult, boxFromCorners, type LatLon, viewBoxes, wrapLongitude } from "@/lib/map/geo";
import { overlayTheme } from "@/lib/map/map-styles";
import { arrowNudge } from "@/lib/map/nudge";
import { buildStyle, countryLabelPoints, SOURCE_IDS, type StyleInput } from "@/lib/map/style";
import { createTileLoader, TILE_PROTOCOL } from "@/lib/map/tiles";
import type { CameraView } from "@/lib/map/view";
import { midpoints } from "../lib/route-edit";
import { loadContourTile } from "./contours";
import {
  boxData,
  type DrawState,
  drawData,
  middleMinZoom,
  OVERLAY_LAYERS,
  type OverlaySource,
  overlayLayers,
  overlaySources,
} from "./overlays";
import { providePlaceImages } from "./place-images";
import { loadShade, SHADE_PROTOCOL, type Shade, type ShadeGroup, shadeStyle } from "./shades";

setWorkerUrl(workerUrl);
addProtocol(
  TILE_PROTOCOL,
  createTileLoader(
    (input, init) => fetch(input, init),
    (url) => new AJAXError(404, "No tile here", url, new Blob()),
  ),
);
// Contour lines are traced in a worker of our own from installed terrain; see contours.ts.
addProtocol(CONTOUR_PROTOCOL, loadContourTile);
// Shading drawn in the page (shades.ts) is handed to the map by name, not fetched: nothing leaves the page.
addProtocol(SHADE_PROTOCOL, loadShade);

export class MapUnsupportedError extends Error {
  constructor() {
    super("This browser cannot draw the map: it needs WebGL 2, which is switched off or not supported here.");
    this.name = "MapUnsupportedError";
  }
}

export interface MapHit {
  type: "marker" | "track";
  id: string;
}

export interface MapEvents {
  /** Every frame while the camera moves. Listeners must stay cheap and out of React state. */
  move: undefined;
  /** The camera came to rest. */
  moveend: CameraView;
  /** The camera came to rest after a move the person made (a pan, a pinch, a key): not a fly, a fit or a first fix. */
  personmoveend: undefined;
  /** The pointer's position over the map, or null when it leaves (and on touch screens). */
  pointer: LatLon | null;
  click: { position: LatLon; point: { x: number; y: number }; hit: MapHit | null };
  /** Right-click or long press. `hit` is the saved place or route under it, if any. */
  context: { position: LatLon; point: { x: number; y: number }; hit: MapHit | null };
  /** True while the map is turned away from north. */
  rotated: boolean;
  /** The pin of the place being edited or moved was put somewhere new: dropped after a drag, or stepped with an arrow key. */
  pindrag: LatLon;
  /** Enter was pressed on the pin: the person has finished moving it. */
  pinconfirm: undefined;
  /** A saved place was pressed and held. It is now being carried, and should become the pin. */
  placepick: { id: string };
  /** The download box was drawn, or one of its handles was moved by a drag or an arrow key. */
  box: BoxResult;
  /** A point of the route being drawn was pressed and let go without being moved. */
  routepoint: { index: number };
  /** A point of the route being drawn was dragged somewhere new. */
  routemove: { index: number; position: LatLon };
  /** The handle in the middle of a leg was dragged or pressed: a new point there, to become number `index`. */
  routeinsert: { index: number; position: LatLon };
  /** A map tile or data file could not be loaded. */
  loaderror: string;
  idle: undefined;
}

type Listener<K extends keyof MapEvents> = (payload: MapEvents[K]) => void;

/** A point or a mid-leg handle of the route being drawn, while it is held. */
interface HeldHandle {
  kind: "point" | "middle";
  index: number;
  /** Where on screen it was taken hold of. */
  start: { x: number; y: number };
  position: LatLon;
  /** False until it has been dragged far enough to mean it. */
  moved: boolean;
}

/** A saved place under a press, before it has been held long enough to be picked up. */
interface PlaceHold {
  id: string;
  position: LatLon;
  /** Where on screen the press began. */
  at: { x: number; y: number };
  touch: boolean;
  timer: number;
}

/** A saved place that has been picked up and follows the pointer until it is let go. */
interface PlaceCarry {
  id: string;
  /** Where the pointer was when the place was picked up, and where the place was on screen. */
  from: { x: number; y: number };
  origin: { x: number; y: number };
  /** Where it has been carried to; null until it has moved far enough to mean it. */
  position: LatLon | null;
}

const MAP_LABEL = "Map. Arrow keys pan, plus and minus zoom.";
const MAP_LABEL_DRAWING = `${MAP_LABEL} Enter adds a point of the route at the centre.`;
/** What the keyboard does at the centre while browsing: the menu a right-click or a long press opens. */
const MAP_KEY_MENU = "Shift F10 opens the menu for the point at the centre.";

/** How near a press must be to a point of the route to take hold of it, in pixels. */
const HANDLE_REACH_MOUSE = 9;
const HANDLE_REACH_TOUCH = 22;

/**
 * Moving a saved place straight from the map takes a press held this long on it. A drag
 * that merely starts on a place pans the map as it always did, so a place is never
 * moved by accident; a hold is deliberate with a finger and with a mouse alike.
 */
const PLACE_HOLD_MS = 500;
const PLACE_REACH_MOUSE = 8;
const PLACE_REACH_TOUCH = 18;
/** A held pointer is never quite still. Further than this and it was the start of a pan, not a hold. */
const PLACE_HOLD_SLOP_MOUSE = 4;
const PLACE_HOLD_SLOP_TOUCH = 10;

export interface PinState {
  position: LatLon;
  /** Hex colour of the pin's head. */
  color: string;
  draggable: boolean;
  label: string;
  /**
   * An icon drawn in the pin's head in place of its dot, for a saved place that has one:
   * strokes and filled shapes on a 24 × 24 grid, the colour to draw them in, and a name
   * that changes when any of that does.
   */
  glyph?: { id: string; strokes: string[]; fills?: string[]; color: string };
}

const SVG = "http://www.w3.org/2000/svg";

/** The icon of a pin's head, as SVG built piece by piece: nothing here is ever parsed from text. */
function pinGlyph(glyph: NonNullable<PinState["glyph"]>): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = (d: string, filled: boolean) => {
    const element = document.createElementNS(SVG, "path");
    element.setAttribute("d", d);
    element.setAttribute("fill", filled ? glyph.color : "none");
    element.setAttribute("stroke", filled ? "none" : glyph.color);
    element.setAttribute("stroke-width", "2.4");
    element.setAttribute("stroke-linecap", "round");
    element.setAttribute("stroke-linejoin", "round");
    return element;
  };
  svg.append(...glyph.strokes.map((d) => path(d, false)), ...(glyph.fills ?? []).map((d) => path(d, true)));
  return svg;
}

const lngLatOf = (position: LngLat): LatLon => ({ lat: position.lat, lon: wrapLongitude(position.lng) });

function supportsWebGL2(): boolean {
  try {
    return Boolean(document.createElement("canvas").getContext("webgl2"));
  } catch {
    return false;
  }
}

/** Two taps closer than this are a double tap (MapLibre zooms on them); a single press waits this long before moving. */
const DOUBLE_TAP_MS = 500;
const PRESS_SETTLE_MS = 280;

/** How far a mark at the end of a fitted route reaches past its point: a saved place's disc with its ring (BADGE), and a little. */
const MARK_REACH = 16;

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export class MapEngine {
  private readonly map: MapLibreMap;
  private readonly listeners = new Map<keyof MapEvents, Set<Listener<never>>>();
  private readonly overlayData: Partial<Record<OverlaySource, FeatureCollection>> = {};
  private readonly shades: Partial<Record<ShadeGroup, Shade[]>> = {};
  private styleInput: Omit<StyleInput, "overlays">;
  private countryLabels: FeatureCollection | undefined;
  private pin: Marker | undefined;
  private pinState: PinState | undefined;
  private readonly boxHandles = new Map<BoxHandle, Marker>();
  private box: Bbox | null = null;
  private boxShape: ((bbox: Bbox, handle: BoxHandle) => Bbox) | null = null;
  private placesMovable = false;
  private placeHold: PlaceHold | undefined;
  private carry: PlaceCarry | undefined;
  private drawStart: LatLon | undefined;
  private drawing = false;
  private rotated = false;
  private longPress: number | undefined;
  /** The finger whose long press was timed here is still down. */
  private longPressed = false;
  private lastContextAt = 0;
  private route: DrawState | null = null;
  private held: HeldHandle | undefined;
  private ignoreClickUntil = 0;
  private baseCursor: "" | "crosshair" = "";
  private readonly abort = new AbortController();
  private destroyed = false;

  constructor(container: HTMLElement, view: CameraView, style: Omit<StyleInput, "overlays">) {
    if (!supportsWebGL2()) throw new MapUnsupportedError();
    this.styleInput = style;
    try {
      this.map = new MapLibreMap({
        container,
        style: this.composeStyle(),
        center: [view.lon, view.lat],
        zoom: view.zoom,
        // Outpost draws its own controls and credits, in its own type.
        attributionControl: false,
        maplibreLogo: false,
        // A flat map: no tilting, on any device.
        maxPitch: 0,
        pitchWithRotate: false,
        touchPitch: false,
        maxZoom: 19,
        keyboard: true,
        reduceMotion: prefersReducedMotion() ? true : undefined,
      });
    } catch (error) {
      // MapLibre throws when the browser reports WebGL 2 but cannot create a context.
      throw error instanceof Error && /webgl/i.test(error.message) ? new MapUnsupportedError() : error;
    }
    container.dataset.mapIdle = "false";
    container.dataset.mapCamera = "settled";
    providePlaceImages(this.map);
    this.bind();
    void this.loadCountryLabels();
  }

  // ── Events ──

  on<K extends keyof MapEvents>(type: K, listener: Listener<K>): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener as Listener<never>);
    return () => set.delete(listener as Listener<never>);
  }

  private emit<K extends keyof MapEvents>(type: K, payload: MapEvents[K]): void {
    for (const listener of this.listeners.get(type) ?? []) (listener as Listener<K>)(payload);
  }

  private bind(): void {
    const { map } = this;
    const container = map.getContainer();

    map.on("move", () => this.emit("move", undefined));
    map.on("movestart", (event) => {
      // Moved by a pointer, a finger or a key: what was fitted last is no longer what the person is looking at.
      if ((event as { originalEvent?: unknown }).originalEvent) this.lastFit = null;
      container.dataset.mapIdle = "false";
      container.dataset.mapCamera = "moving";
      delete container.dataset.mapBounds;
      this.cancelLongPress();
      // The map moved under the press: it was a pan, not a hold on a place.
      this.cancelPlaceHold();
    });
    // How long the edges of the download box are on screen decides whether they have room for a handle.
    map.on("zoom", () => {
      if (this.box && this.boxHandles.size > 0) this.fitEdgeHandles(this.box);
    });
    map.on("moveend", (event) => {
      // West, south, east and north of the whole canvas where a move ended, for the end-to-end tests to place what is drawn.
      container.dataset.mapBounds = map.getBounds().toArray().flat().join(",");
      this.emit("moveend", this.getView());
      // MapLibre gives a move made by a pointer, a finger or a key the event that made it; one made by code has none.
      if ((event as { originalEvent?: unknown }).originalEvent) this.emit("personmoveend", undefined);
      this.checkCamera();
    });
    map.on("dataloading", () => {
      container.dataset.mapIdle = "false";
    });
    map.on("idle", () => {
      container.dataset.mapIdle = "true";
      // At rest the bounds are known too, a map that has not moved since it opened included.
      container.dataset.mapBounds = map.getBounds().toArray().flat().join(",");
      this.emit("idle", undefined);
    });
    map.on("rotate", () => {
      const rotated = Math.abs(map.getBearing()) > 0.5;
      if (rotated !== this.rotated) {
        this.rotated = rotated;
        this.emit("rotated", rotated);
      }
    });
    map.on("load", () => this.flushOverlays());
    // The map grew or shrank under a fit nobody has moved away from since: fitted again into what it now has. A stop
    // added on a phone gives Directions' bar a third row once the route is planned, and the start lay under the bar
    // (outpost-dz4h); a phone's keyboard, a window resized, the same.
    map.on("resize", () => {
      const fit = this.lastFit;
      if (fit) this.fitBounds(fit.bbox, { ...fit.options, animate: false });
    });
    map.on("error", (event) => {
      const error = event.error as { message?: string; status?: number } | undefined;
      // A tile that does not exist is normal: it is how the edge of a region is found.
      if (error?.status === 404) return;
      this.emit("loaderror", error?.message ?? "Part of the map could not be loaded.");
    });

    map.on("mousemove", (event) => {
      if (this.drawStart) this.updateDraw(lngLatOf(event.lngLat));
      if (this.held) this.dragHandle(event.point, lngLatOf(event.lngLat));
      else if (this.route) this.showHandleCursor(event.point);
      if (this.carry) this.carryPlace(event.point);
      else if (this.placeHold && this.strayed(this.placeHold, event.point, PLACE_HOLD_SLOP_MOUSE)) this.cancelPlaceHold();
      this.emit("pointer", lngLatOf(event.lngLat));
    });
    map.on("mouseout", () => this.emit("pointer", null));

    map.on("click", (event) => {
      // The press that let go of a route point is not also a press on the map.
      if (this.drawing || performance.now() < this.ignoreClickUntil) return;
      this.emit("click", {
        position: lngLatOf(event.lngLat),
        point: { x: event.point.x, y: event.point.y },
        hit: this.hitTest(event.point.x, event.point.y, 6),
      });
    });
    map.on("contextmenu", (event) => {
      event.preventDefault();
      if (this.carry) return;
      // Android reports its own long press as a context menu. On a saved place that is the hold itself, arriving early.
      if (this.placeHold?.touch) return this.pickUpPlace();
      this.cancelPlaceHold();
      this.emitContext(lngLatOf(event.lngLat), event.point);
    });

    // Drawing the download box: press, drag, release. Panning is switched off while the tool is armed.
    map.on("mousedown", (event: MapMouseEvent) => {
      if (event.originalEvent.button !== 0) return;
      if (this.drawing) {
        event.preventDefault();
        this.drawStart = lngLatOf(event.lngLat);
        return;
      }
      // Taking hold of a point of the route being drawn: the map stays still while it is dragged.
      const handle = this.handleAt(event.point, HANDLE_REACH_MOUSE);
      if (handle) {
        event.preventDefault();
        this.holdHandle(handle, event.point);
        return;
      }
      // A press on a saved place may turn out to be a hold. The map is left free to pan until it does.
      // A press on something lying over the place (a handle of the download box, a pin) belongs to that thing.
      const place = this.onMapItself(event) ? this.placeAt(event.point, PLACE_REACH_MOUSE) : null;
      if (place) this.holdPlace(place, event.point, false);
    });
    map.on("mouseup", (event) => {
      this.finishDraw(lngLatOf(event.lngLat));
      this.releaseHandle();
      this.releasePlace();
    });

    map.on("touchstart", (event: MapTouchEvent) => {
      this.cancelLongPress();
      this.longPressed = false;
      if (event.points.length !== 1) {
        // A second finger means a pinch: whatever was held is let go where it is.
        this.releasePlace();
        return;
      }
      if (this.drawing) {
        event.preventDefault();
        this.drawStart = lngLatOf(event.lngLat);
        return;
      }
      const handle = this.handleAt(event.point, HANDLE_REACH_TOUCH);
      if (handle) {
        event.preventDefault();
        this.holdHandle(handle, event.point);
        return;
      }
      // A long press on a saved place picks it up; anywhere else it opens the menu for that point.
      const place = this.onMapItself(event) ? this.placeAt(event.point, PLACE_REACH_TOUCH) : null;
      if (place) {
        this.holdPlace(place, event.point, true);
        return;
      }
      const position = lngLatOf(event.lngLat);
      const point = { x: event.point.x, y: event.point.y };
      // iOS has no long-press "contextmenu" event, so the press is timed here.
      this.longPress = window.setTimeout(() => {
        this.longPress = undefined;
        this.longPressed = true;
        this.emitContext(position, point);
      }, 600);
    });
    map.on("touchmove", (event) => {
      this.cancelLongPress();
      if (this.drawStart && event.points.length === 1) this.updateDraw(lngLatOf(event.lngLat));
      if (this.held) {
        // A second finger means a pinch: let go without moving anything.
        if (event.points.length === 1) this.dragHandle(event.point, lngLatOf(event.lngLat));
        else this.dropHandle();
      }
      if (this.carry) {
        if (event.points.length === 1) this.carryPlace(event.point);
        else this.releasePlace();
      } else if (this.placeHold && (event.points.length !== 1 || this.strayed(this.placeHold, event.point, PLACE_HOLD_SLOP_TOUCH))) {
        this.cancelPlaceHold();
      }
    });
    map.on("touchend", (event) => {
      this.cancelLongPress();
      if (this.longPressed) {
        this.longPressed = false;
        // Lifting the finger that was held is not also a press on the map: where the browser makes a click of it,
        // that click would close the menu the hold has just opened, unless the menu happened to be under the finger.
        this.ignoreClickUntil = performance.now() + 350;
      }
      this.finishDraw(lngLatOf(event.lngLat));
      this.releaseHandle();
      this.releasePlace();
    });
    map.on("touchcancel", () => {
      this.cancelLongPress();
      this.longPressed = false;
      this.drawStart = undefined;
      this.dropHandle();
      this.releasePlace();
    });

    // The canvas hears the keyboard; MapLibre's handler pans and zooms from it.
    map.getCanvas().setAttribute("aria-label", this.canvasLabel());
  }

  private emitContext(position: LatLon, point: { x: number; y: number }): void {
    // Android fires both our timed long press and its own contextmenu; act once.
    const now = Date.now();
    if (now - this.lastContextAt < 900 || this.drawing) return;
    this.lastContextAt = now;
    this.emit("context", { position, point: { x: point.x, y: point.y }, hit: this.hitTest(point.x, point.y, 6) });
  }

  private cancelLongPress(): void {
    if (this.longPress !== undefined) window.clearTimeout(this.longPress);
    this.longPress = undefined;
  }

  private hitTest(x: number, y: number, tolerance: number): MapHit | null {
    const box: [[number, number], [number, number]] = [
      [x - tolerance, y - tolerance],
      [x + tolerance, y + tolerance],
    ];
    const layers = [OVERLAY_LAYERS.markers, OVERLAY_LAYERS.tracksHit].filter((id) => this.map.getLayer(id));
    if (layers.length === 0) return null;
    const features = this.map.queryRenderedFeatures(box, { layers });
    const marker = features.find((feature) => feature.layer.id === OVERLAY_LAYERS.markers);
    const found = marker ?? features[0];
    const id = found?.properties?.id;
    if (!found || typeof id !== "string") return null;
    return { type: found.layer.id === OVERLAY_LAYERS.markers ? "marker" : "track", id };
  }

  // ── Style and overlays ──

  private composeStyle() {
    const shades = shadeStyle(this.shades);
    return buildStyle({
      ...this.styleInput,
      overlays: {
        sources: { ...overlaySources(this.overlayData), ...shades.sources },
        layers: [
          ...shades.layers,
          ...overlayLayers(overlayTheme(this.styleInput.mapStyle, this.styleInput.flavour, this.styleInput.theme)),
        ],
      },
    });
  }

  /**
   * Shading drawn as pictures over the map (the ground in sight of an aerial, the ground a walk reaches): each group
   * replaces what it showed before. The style is applied again in place, so only the pictures that changed are loaded.
   */
  setShades(group: ShadeGroup, shades: Shade[]): void {
    if (this.destroyed) return;
    const current = this.shades[group] ?? [];
    if (current.length === 0 && shades.length === 0) return;
    this.shades[group] = shades;
    this.map.setStyle(this.composeStyle(), { diff: true });
  }

  /** Applies a new style in place: the camera, the overlays and loaded tiles that still apply are kept. */
  setStyle(input: Omit<StyleInput, "overlays">): void {
    this.styleInput = input;
    this.map.setStyle(this.composeStyle(), { diff: true });
    this.applyCountryLabels();
  }

  setOverlay(id: OverlaySource, data: FeatureCollection): void {
    // A tool that tidies up after itself may do so just after the map has gone.
    if (this.destroyed) return;
    this.overlayData[id] = data;
    this.map.getSource<GeoJSONSource>(id)?.setData(data as never);
  }

  /** What an overlay source holds now, as it was last set: "Print or save as PDF" puts the same marks on paper. */
  overlayShown(id: OverlaySource): FeatureCollection | undefined {
    return this.overlayData[id];
  }

  private flushOverlays(): void {
    for (const [id, data] of Object.entries(this.overlayData)) this.map.getSource<GeoJSONSource>(id)?.setData(data as never);
    this.applyCountryLabels();
  }

  private async loadCountryLabels(): Promise<void> {
    try {
      const response = await fetch("/world/countries.json", { signal: this.abort.signal });
      if (!response.ok) return;
      this.countryLabels = countryLabelPoints((await response.json()) as { features: unknown[] }) as FeatureCollection;
      this.applyCountryLabels();
    } catch {
      // The outline map still draws without names.
    }
  }

  private applyCountryLabels(): void {
    if (this.countryLabels && !this.destroyed)
      this.map.getSource<GeoJSONSource>(SOURCE_IDS.countryLabels)?.setData(this.countryLabels as never);
  }

  // ── Camera ──

  getView(): CameraView {
    const center = this.map.getCenter();
    return { lat: center.lat, lon: wrapLongitude(center.lng), zoom: this.map.getZoom() };
  }

  /** Centre and size, for things that follow the camera frame by frame (scale bar, readout). */
  getCenter(): LatLon {
    return lngLatOf(this.map.getCenter());
  }

  getZoom(): number {
    return this.map.getZoom();
  }

  /**
   * The view's corners as the map has them: not wrapped, so across the 180° meridian one edge is past ±180. Right for
   * drawing over the view (a grid, the print box); to compare the view with regions or data, use `getViewBoxes`.
   */
  getBounds(): Bbox {
    const bounds = this.map.getBounds();
    return [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
  }

  /** The view as one or two boxes within -180 to 180 (two across the 180° meridian), to compare with regions' bounds. */
  getViewBoxes(): Bbox[] {
    return viewBoxes(this.getBounds());
  }

  /**
   * The part of the map that nothing lies over: inside the space kept by `setPadding`. On a phone that is the map
   * above the sheet at its half height (a raised sheet is counted as half), so what is chosen from it can be seen.
   */
  getClearBounds(): Bbox {
    const canvas = this.map.getCanvas();
    const { top, right, bottom, left } = this.padding;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    // Too little left clear (a phone on its side with a tall sheet): the whole map, as before.
    if (width - left - right < 48 || height - top - bottom < 48) return this.getBounds();
    const corners = [
      [left, top],
      [width - right, top],
      [width - right, height - bottom],
      [left, height - bottom],
    ].map(([x, y]) => this.map.unproject([x!, y!]));
    const lons = corners.map((corner) => corner.lng);
    const lats = corners.map((corner) => corner.lat);
    return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
  }

  /**
   * Space the floating chrome takes at each edge, so "fit" and "fly" land in the clear part of the map.
   *
   * With `hold`, the camera keeps that space all the time, not only while it flies: the map's centre is then
   * always the middle of the part that is clear. A phone asks for this, because its sheet covers the lower part
   * of the map and the centre would otherwise be behind it. When the space changes (the sheet is raised) the
   * same point stays the centre and the map slides to keep it in view.
   *
   * `spare` is the part of the bottom space that is kept free for a card to come up into (a phone keeps a fifth of
   * the clear map for it): a card's height, given to `flyTo` or `fitBounds` as `clearBottom`, is counted from the
   * foot of the clear map, so only what it takes beyond the spare room is added.
   *
   * `fitRight` is room on the right that a fit keeps clear and the camera does not: the column of map buttons on a
   * phone or a compact wide screen, which a fitted route must not end under, though the centre stays the middle.
   * `fitEdges` is the same at the top and the foot: on a wide screen the search box over the top of the map and the
   * readout and credits over its foot, which a fitted route's ends and names must not lie under (outpost-x0q9).
   */
  setPadding(
    padding: { top: number; right: number; bottom: number; left: number },
    hold = false,
    spare = 0,
    fitRight = 0,
    fitEdges: { top: number; bottom: number } = { top: 0, bottom: 0 },
  ): void {
    this.padding = padding;
    this.holdPadding = hold;
    this.spare = spare;
    this.fitRight = fitRight;
    this.fitEdges = fitEdges;
    if (!hold) return;
    const first = !this.paddingHeld;
    const apply = () => {
      if (this.destroyed || this.padding !== padding || !this.holdPadding) return;
      this.paddingHeld = true;
      // The centre is named, so that it is the same point afterwards to the last digit, not one worked back from the screen.
      const center = this.map.getCenter();
      if (first || prefersReducedMotion()) this.map.jumpTo({ padding, center });
      else this.map.easeTo({ padding, center, duration: 200 });
    };
    // A fly that is under way is left to finish: stopping it here would strand the map half-way.
    if (!this.map.isMoving()) {
      apply();
      return;
    }
    // Waiting to slide counts as moving: the camera has not settled while a move it owes is still to come.
    this.cameraOwed += 1;
    this.markCameraMoving();
    this.map.once("moveend", () =>
      this.whenStill(() => {
        this.cameraOwed -= 1;
        apply();
        this.checkCamera();
      }),
    );
  }

  /**
   * `data-map-camera` on the map's element: "moving" from the start of a move, "settled" once the last one has ended
   * and none is owed (a press waiting to move the cross, padding waiting for a fly to end). The end-to-end tests wait
   * for it instead of a sleep. It is set on the element, not in React state, so a move costs no render.
   */
  private markCameraMoving(): void {
    window.clearTimeout(this.cameraCheck);
    this.map.getContainer().dataset.mapCamera = "moving";
  }

  /**
   * Settled is told a turn after the end of a move, as `whenStill` waits: a move stopped for the next one (a fit that
   * follows a fit) ends before the next one has started.
   */
  private checkCamera(): void {
    window.clearTimeout(this.cameraCheck);
    this.cameraCheck = window.setTimeout(() => {
      if (this.destroyed || this.map.isMoving() || this.pressTarget !== null || this.cameraOwed > 0) return;
      this.map.getContainer().dataset.mapCamera = "settled";
    }, 0);
  }
  private cameraCheck: number | undefined;
  /** Moves the engine has promised and not yet begun (padding waiting for a fly to end). */
  private cameraOwed = 0;

  /**
   * Runs `then` once the map is still. A move ends either by finishing or by being stopped for the next one (a fit
   * that follows a fit), and in that case the next one has not started yet when the end is told: `then` waits a turn,
   * and for that one too, rather than stopping it.
   */
  private whenStill(then: () => void): void {
    window.setTimeout(() => {
      if (this.destroyed) return;
      if (this.map.isMoving()) this.map.once("moveend", () => this.whenStill(then));
      else then();
    }, 0);
  }
  private padding = { top: 0, right: 0, bottom: 0, left: 0 };
  /** The last fit, while nothing has moved the map since: fitted again when the map changes size. */
  private lastFit: { bbox: Bbox; options: Parameters<MapEngine["fitBounds"]>[1] } | null = null;
  private fitRight = 0;
  private fitEdges = { top: 0, bottom: 0 };
  /** How much of the bottom padding nothing lies over yet: room kept for a card, which a card's own height is not added to. */
  private spare = 0;
  private holdPadding = false;
  private paddingHeld = false;

  /** Where the centre of the map is on screen, relative to the map's top-left corner: the point `getCenter` names. */
  centrePoint(): { x: number; y: number } {
    const point = this.map.project(this.map.getCenter());
    return { x: point.x, y: point.y };
  }

  /** `clearBottom` is how much more of the bottom of the map is covered just now, beyond the usual chrome. */
  flyTo(position: LatLon, zoom?: number, clearBottom = 0): void {
    const target = zoom === undefined ? Math.max(this.map.getZoom(), 12) : zoom;
    this.lastFit = null;
    this.map.flyTo({ center: [position.lon, position.lat], zoom: target, padding: this.paddingWith(clearBottom), essential: false });
  }

  private paddingWith(clearBottom: number) {
    return { ...this.padding, bottom: this.padding.bottom + Math.max(0, clearBottom - this.spare) };
  }

  /**
   * A press on the map while a point is chosen with the cross: the map is moved so that the cross is on the point
   * pressed, gliding unless motion is reduced. It is the person's own move (`personmoveend`): MapLibre hands the end of
   * the move what it is given here, as it hands it the pointer that dragged the map.
   */
  moveCrossTo(position: LatLon): void {
    // A second tap soon after the first is a double tap, which zooms the map: neither moves the cross. A single press
    // waits that long to be sure, and no longer.
    const now = Date.now();
    const second = now - this.lastPress < DOUBLE_TAP_MS;
    this.lastPress = second ? 0 : now;
    window.clearTimeout(this.pressMove);
    this.pressTarget = null;
    if (second) {
      this.checkCamera();
      return;
    }
    this.pressTarget = position;
    this.markCameraMoving();
    this.pressMove = window.setTimeout(() => {
      this.pressTarget = null;
      if (this.destroyed) return;
      // A glide to where the cross already is makes no move, and so no end of one.
      this.checkCamera();
      const center: [number, number] = [position.lon, position.lat];
      const made = { originalEvent: { type: "press" } };
      if (prefersReducedMotion()) return this.map.jumpTo({ center }, made);
      this.map.easeTo({ center, duration: 200 }, made);
      // Still on its way there while it glides (until it ends, or is stopped by a drag): Use this point then takes where
      // it is going, not a centre on the way.
      this.gliding = position;
      this.map.once("moveend", () => {
        if (this.gliding === position) this.gliding = null;
      });
    }, PRESS_SETTLE_MS);
  }
  private lastPress = 0;
  private pressMove: number | undefined;
  /** Where a press waiting to move the cross will bring it. */
  private pressTarget: LatLon | null = null;
  /** Where the glide of a press is taking the cross, while it lasts. */
  private gliding: LatLon | null = null;

  /**
   * The point under the cross, for "Use this point": a press still waiting to move the cross there (`moveCrossTo`) is
   * carried out at once first, and one gliding there is brought to its end, so that a press and then Use this point straight
   * after takes the point pressed.
   */
  settledCenter(): LatLon {
    const target = this.pressTarget ?? this.gliding;
    window.clearTimeout(this.pressMove);
    this.pressTarget = null;
    this.gliding = null;
    if (target) {
      this.map.jumpTo({ center: [target.lon, target.lat] }, { originalEvent: { type: "press" } });
      this.checkCamera();
    }
    return this.getCenter();
  }

  jumpTo(view: CameraView): void {
    this.lastFit = null;
    this.map.jumpTo({ center: [view.lon, view.lat], zoom: view.zoom });
  }

  /**
   * `clearBottom` keeps that many more pixels at the foot of the map free, for a card that lies over it;
   * `keepClear` is a measured card's room instead: pixels from each edge of the map that the fit stays inside,
   * counted from the edge itself (not added to what the camera keeps), for a card whose place is measured.
   * `dockedBottom` is the measured room of a card in a phone's sheet's place (use-map-padding.ts, `dockedCardRoom`): it
   * replaces what the camera keeps at the foot, the lowered sheet and the readout, which that card has put away.
   */
  fitBounds(
    bbox: Bbox,
    options: {
      maxZoom?: number;
      animate?: boolean;
      clearBottom?: number;
      keepClear?: { top?: number; right?: number; bottom?: number };
      dockedBottom?: number;
    } = {},
  ): void {
    this.lastFit = { bbox, options };
    const { left } = this.padding;
    const canvas = this.map.getCanvas();
    const keep = options.keepClear ?? {};
    // The search box and the readout (`fitEdges`) are kept clear by as much at the top as at the foot, the more of the
    // two, so that what is fitted stays clear of both and its middle is still the middle of the part the camera keeps:
    // the cross, a fly and an opened place all use that one. Kept only where each is, the fit landed 26 px below the
    // middle of the clear map, and the cross with it (outpost-x0q9).
    const edge = Math.max(0, this.fitEdges.top - this.padding.top, this.fitEdges.bottom - this.padding.bottom);
    const top = Math.max(this.padding.top, Math.min(Math.max(keep.top ?? 0, this.padding.top + edge), canvas.clientHeight - 72));
    // The space to keep at the foot gives way before the fit does: at least 72 px of map stay to fit into.
    const asked = Math.max(
      edge > 0 ? this.padding.bottom + edge : 0,
      // A card in the sheet's place: its room is all there is to keep at the foot, even when it is less than the camera
      // keeps. Added to the camera's room, a range was fitted into a strip above the sheet and the readout the card had
      // put away, as well as the card (outpost-co2e).
      options.dockedBottom ??
        (keep.bottom !== undefined ? Math.max(this.padding.bottom, keep.bottom) : this.paddingWith(options.clearBottom ?? 0).bottom),
    );
    const bottom = Math.max(0, Math.min(asked, canvas.clientHeight - top - 72));
    const right = Math.max(this.padding.right, Math.min(Math.max(keep.right ?? 0, this.fitRight), canvas.clientWidth - left - 72));
    // A margin round what is fitted: 48 px where there is room, less on a small phone, where 48 px each side
    // of little room left nothing to fit into and the map did not move at all. Never less than a mark drawn at an end of
    // what is fitted reaches past its point (a saved place's disc and ring, 13 px), or a home at the start of a route lay
    // half under the bar of Directions (outpost-x0q9).
    const margin = (across: number) => Math.max(MARK_REACH, Math.min(48, across / 8));
    const padX = margin(canvas.clientWidth - left - right);
    const padY = margin(canvas.clientHeight - top - bottom);
    this.map.fitBounds(
      [
        [bbox[0], bbox[1]],
        [bbox[2], bbox[3]],
      ],
      {
        padding: { top: top + padY, right: right + padX, bottom: bottom + padY, left: left + padX },
        // This is all of the space to keep, not more of it on top of what the camera keeps already. A phone's camera
        // keeps its space all the time, and a wide screen's keeps it from the first fly onwards (`flyTo` leaves its
        // padding on the camera): counted twice, the fit lands off the middle of the clear part of the map, and a
        // phone has no room left to fit anything in.
        absolutePadding: true,
        maxZoom: options.maxZoom ?? 15,
        animate: options.animate ?? true,
        // A short, straight ease, not a flight: a flight's length grows with the distance (over three seconds
        // across a country), and what is fitted sat at the edge of the screen until it landed.
        linear: true,
        duration: prefersReducedMotion() ? 0 : 200,
      },
    );
  }

  zoomIn(): void {
    this.map.zoomIn();
  }

  zoomOut(): void {
    this.map.zoomOut();
  }

  resetNorth(): void {
    this.map.resetNorth();
  }

  /** The map's name for a screen reader: how to move it, and what Enter or Shift F10 does with the tool in hand. */
  private canvasLabel(): string {
    if (this.route) return MAP_LABEL_DRAWING;
    const hint = this.keyHint ?? MAP_KEY_MENU;
    return hint ? `${MAP_LABEL} ${hint}` : MAP_LABEL;
  }

  private keyHint: string | null = null;

  /**
   * Says what a key does at the centre with the tool in hand (Enter adds a point), in place of the menu's key: null for
   * the menu's key (Shift F10, while browsing), "" for no key at all.
   */
  setKeyHint(hint: string | null): void {
    this.keyHint = hint;
    this.map.getCanvas().setAttribute("aria-label", this.canvasLabel());
  }

  focus(): void {
    this.map.getCanvas().focus({ preventScroll: true });
  }

  resize(): void {
    this.map.resize();
  }

  /** Where a position is on screen, relative to the map's top-left corner. */
  /** What is drawn within `reach` pixels of a point on screen in the given layers: for a layer of a feature's own to open what was pressed. */
  renderedAt(point: { x: number; y: number }, layers: string[], reach = 10): Array<{ layer: string; properties: Record<string, unknown> }> {
    const present = layers.filter((id) => this.map.getLayer(id));
    if (present.length === 0) return [];
    return this.map
      .queryRenderedFeatures(
        [
          [point.x - reach, point.y - reach],
          [point.x + reach, point.y + reach],
        ],
        { layers: present },
      )
      .map((feature) => ({ layer: feature.layer.id, properties: (feature.properties ?? {}) as Record<string, unknown> }));
  }

  project(position: LatLon): { x: number; y: number } {
    const point = this.map.project([position.lon, position.lat]);
    return { x: point.x, y: point.y };
  }

  setCursor(cursor: "" | "crosshair"): void {
    this.baseCursor = cursor;
    this.map.getCanvas().style.cursor = cursor;
  }

  // ── The route being drawn ──

  /**
   * Shows the route being drawn or reshaped, or clears it. While one is shown, its
   * points can be dragged, the handle in the middle of each leg adds a point there, and
   * what the person did is reported as `routepoint`, `routemove` and `routeinsert`.
   * Presses on the map itself still arrive as `click`.
   */
  setRoute(state: DrawState | null): void {
    const was = this.route !== null;
    this.route = state;
    if (!state) this.dropHandle();
    if (!this.held) this.setOverlay("o-draw", drawData(state));
    if (was === (state !== null)) return;
    this.map.getCanvas().setAttribute("aria-label", this.canvasLabel());
    // Two quick points close together must not zoom the map.
    if (state) this.map.doubleClickZoom.disable();
    else {
      this.map.doubleClickZoom.enable();
      this.map.getCanvas().style.cursor = this.baseCursor;
    }
  }

  /** The point or mid-leg handle of the route under a place on screen, a point winning over a handle. */
  private handleAt(at: { x: number; y: number }, reach: number): Pick<HeldHandle, "kind" | "index" | "position"> | null {
    const route = this.route;
    if (!route || route.points.length === 0) return null;
    let best: Pick<HeldHandle, "kind" | "index" | "position"> | null = null;
    let nearest = reach;
    const consider = (kind: HeldHandle["kind"], index: number, position: LatLon, handicap: number) => {
      const point = this.map.project([position.lon, position.lat]);
      const distance = Math.hypot(point.x - at.x, point.y - at.y);
      if (distance <= reach && distance + handicap < nearest) {
        nearest = distance + handicap;
        best = { kind, index, position };
      }
    };
    route.points.forEach((position, index) => {
      consider("point", index, position, 0);
    });
    const zoom = Math.floor(this.map.getZoom());
    midpoints(route.points).forEach((position, index) => {
      // Hidden while its leg is too short on screen to hold one: the same rule the layer draws by.
      if (zoom >= middleMinZoom(route.points[index]!, route.points[index + 1]!)) consider("middle", index + 1, position, reach / 2);
    });
    return best;
  }

  private showHandleCursor(at: { x: number; y: number }): void {
    const handle = this.handleAt(at, HANDLE_REACH_MOUSE);
    this.map.getCanvas().style.cursor = handle ? (handle.kind === "point" ? "move" : "copy") : this.baseCursor;
  }

  private holdHandle(handle: Pick<HeldHandle, "kind" | "index" | "position">, at: { x: number; y: number }): void {
    this.cancelLongPress();
    this.held = { ...handle, start: { x: at.x, y: at.y }, moved: false };
    // The pointer may be let go outside the map, where the map's own events do not reach.
    window.addEventListener("mouseup", this.releaseHandle);
  }

  private dragHandle(at: { x: number; y: number }, position: LatLon): void {
    const held = this.held;
    const route = this.route;
    if (!held || !route) return;
    if (!held.moved && Math.hypot(at.x - held.start.x, at.y - held.start.y) < 4) return;
    held.moved = true;
    held.position = position;
    const points =
      held.kind === "point"
        ? route.points.map((point, index) => (index === held.index ? position : point))
        : [...route.points.slice(0, held.index), position, ...route.points.slice(held.index)];
    this.setOverlay("o-draw", drawData({ ...route, points, selected: held.index }));
    this.map.getCanvas().style.cursor = "grabbing";
  }

  /** Lets go of the held handle and reports what was done with it. */
  private readonly releaseHandle = (): void => {
    const held = this.held;
    if (!held) return;
    this.endHold();
    this.ignoreClickUntil = performance.now() + 350;
    if (held.kind === "middle") this.emit("routeinsert", { index: held.index, position: held.position });
    else if (held.moved) this.emit("routemove", { index: held.index, position: held.position });
    else this.emit("routepoint", { index: held.index });
  };

  /** Lets go of the held handle as if it had never been touched. */
  private dropHandle(): void {
    if (this.held) this.endHold();
  }

  private endHold(): void {
    this.held = undefined;
    window.removeEventListener("mouseup", this.releaseHandle);
    this.setOverlay("o-draw", drawData(this.route));
    this.map.getCanvas().style.cursor = this.baseCursor;
  }

  // ── The pin: a search result, a place about to be saved, or the place being edited or moved ──

  setPin(state: PinState | null): void {
    if (!state) {
      this.pin?.remove();
      this.pin = undefined;
      this.pinState = undefined;
      return;
    }
    if (!this.pin) {
      const element = document.createElement("div");
      element.className = "outpost-pin";
      element.append(document.createElement("span"));
      element.addEventListener("keydown", this.onPinKey);
      this.pin = new Marker({ element, anchor: "bottom", draggable: state.draggable })
        .setLngLat([state.position.lon, state.position.lat])
        .addTo(this.map);
      this.pin.on("dragend", () => {
        const position = this.pin?.getLngLat();
        if (position) this.emit("pindrag", lngLatOf(position));
      });
    }
    const element = this.pin.getElement();
    element.style.setProperty("--pin-color", state.color);
    element.setAttribute("aria-label", state.label);
    const head = element.firstElementChild as HTMLElement;
    if ((head.dataset.glyph ?? "") !== (state.glyph?.id ?? "")) {
      head.replaceChildren();
      if (state.glyph) {
        head.dataset.glyph = state.glyph.id;
        head.append(pinGlyph(state.glyph));
      } else delete head.dataset.glyph;
    }
    element.dataset.draggable = String(state.draggable);
    // A pin that can be moved can be moved from the keyboard, so it takes focus; one that only marks a spot does not.
    if (state.draggable) {
      element.tabIndex = 0;
      // No ARIA role describes something moved in two directions; "application" hands the arrow keys to the page.
      element.setAttribute("role", "application");
      element.setAttribute("aria-roledescription", "movable pin");
    } else {
      element.removeAttribute("tabindex");
      // A mark with a name: an image, so that the name is said (a plain div may not carry one).
      element.setAttribute("role", "img");
      element.removeAttribute("aria-roledescription");
    }
    if (this.pinState?.draggable !== state.draggable) this.pin.setDraggable(state.draggable);
    const current = this.pinState?.position;
    if (!current || current.lat !== state.position.lat || current.lon !== state.position.lon)
      this.pin.setLngLat([state.position.lon, state.position.lat]);
    this.pinState = state;
    // A place that was picked up may already have been carried on by the time its pin arrives.
    if (this.carry && state.draggable) {
      element.dataset.carried = "true";
      if (this.carry.position) this.pin.setLngLat([this.carry.position.lon, this.carry.position.lat]);
    }
  }

  /** Gives the keyboard to the pin, so the arrow keys move it. */
  focusPin(): void {
    this.pin?.getElement().focus({ preventScroll: true });
  }

  /** Arrow keys step a pin that can be moved; Shift steps further; Enter says it is where it should be. */
  private readonly onPinKey = (event: KeyboardEvent): void => {
    if (!this.pin || !this.pinState?.draggable || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      this.emit("pinconfirm", undefined);
      return;
    }
    const step = arrowNudge(event.key, event.shiftKey);
    if (!step) return;
    // Otherwise the map underneath would pan with the same key.
    event.preventDefault();
    event.stopPropagation();
    const at = this.map.project(this.pin.getLngLat());
    const next = this.map.unproject([at.x + step.x, at.y + step.y]);
    this.pin.setLngLat(next);
    this.keepInView(next);
    this.emit("pindrag", lngLatOf(next));
  };

  /** Whether a position is on the part of the map that is in plain view: not under the chrome, and not at the very edge. */
  isInView(position: LatLon, clearBottom = 0): boolean {
    const point = this.map.project([position.lon, position.lat]);
    const canvas = this.map.getCanvas();
    const { top, right, bottom, left } = this.paddingWith(clearBottom);
    // Where little of the map is left clear, the margin gives way before the map does.
    const margin = Math.max(8, Math.min(56, (canvas.clientHeight - top - bottom) / 4, (canvas.clientWidth - left - right) / 4));
    return (
      point.x >= left + margin &&
      point.x <= canvas.clientWidth - right - margin &&
      point.y >= top + margin &&
      point.y <= canvas.clientHeight - bottom - margin
    );
  }

  /** Slides the map so that a position is in the middle of the part in plain view, at the zoom it has. */
  panTo(position: LatLon, clearBottom = 0): void {
    this.lastFit = null;
    this.map.panTo([position.lon, position.lat], { duration: prefersReducedMotion() ? 0 : 200, padding: this.paddingWith(clearBottom) });
  }

  /** Brings a position that has been stepped to the edge of the map, or past it, back into view. */
  private keepInView(position: LngLat): void {
    if (!this.isInView(lngLatOf(position))) this.map.panTo(position, { duration: prefersReducedMotion() ? 0 : 200 });
  }

  // ── Picking a saved place up from the map ──

  /**
   * While set, a press held on a saved place picks it up: `placepick` says which, the
   * place then follows the pointer as the pin, and where it is let go arrives as
   * `pindrag`. Nothing is saved here; the screen asks before keeping the new position.
   */
  setPlacesMovable(movable: boolean): void {
    this.placesMovable = movable;
    if (!movable) this.cancelPlaceHold();
  }

  /** The saved place nearest a point on screen, within `reach` pixels. */
  private placeAt(at: { x: number; y: number }, reach: number): Pick<PlaceHold, "id" | "position"> | null {
    if (!this.placesMovable || this.carry || !this.map.getLayer(OVERLAY_LAYERS.markers)) return null;
    const found = this.map.queryRenderedFeatures(
      [
        [at.x - reach, at.y - reach],
        [at.x + reach, at.y + reach],
      ],
      { layers: [OVERLAY_LAYERS.markers] },
    );
    let best: Pick<PlaceHold, "id" | "position"> | null = null;
    let nearest = Number.POSITIVE_INFINITY;
    for (const feature of found) {
      const id = feature.properties?.id;
      // The position as it was given, not as the map's tiles have rounded it.
      const source = typeof id === "string" ? this.overlayData["o-markers"]?.features.find((item) => item.properties.id === id) : undefined;
      const coordinates = source?.geometry.coordinates as [number, number] | undefined;
      if (typeof id !== "string" || !coordinates) continue;
      const point = this.map.project(coordinates);
      const distance = Math.hypot(point.x - at.x, point.y - at.y);
      if (distance < nearest) {
        nearest = distance;
        best = { id, position: { lat: coordinates[1], lon: coordinates[0] } };
      }
    }
    return best;
  }

  /** Whether a press landed on the map's own surface, rather than on a pin or handle that floats over it. */
  private onMapItself(event: MapMouseEvent | MapTouchEvent): boolean {
    return event.originalEvent.target === this.map.getCanvas();
  }

  private strayed(hold: PlaceHold, at: { x: number; y: number }, slop: number): boolean {
    return Math.hypot(at.x - hold.at.x, at.y - hold.at.y) > slop;
  }

  private holdPlace(place: Pick<PlaceHold, "id" | "position">, at: { x: number; y: number }, touch: boolean): void {
    this.cancelPlaceHold();
    this.placeHold = { ...place, at: { x: at.x, y: at.y }, touch, timer: window.setTimeout(() => this.pickUpPlace(), PLACE_HOLD_MS) };
    // The pointer may be let go outside the map, where the map's own events do not reach.
    window.addEventListener("mouseup", this.releasePlace);
  }

  private cancelPlaceHold(): void {
    if (this.placeHold) window.clearTimeout(this.placeHold.timer);
    this.placeHold = undefined;
    if (!this.carry) window.removeEventListener("mouseup", this.releasePlace);
  }

  /** The press was held long enough: the place leaves the map and follows the pointer. */
  private pickUpPlace(): void {
    const hold = this.placeHold;
    if (!hold) return;
    window.clearTimeout(hold.timer);
    this.placeHold = undefined;
    const origin = this.map.project([hold.position.lon, hold.position.lat]);
    this.carry = { id: hold.id, from: hold.at, origin: { x: origin.x, y: origin.y }, position: null };
    // The same finger or button would otherwise drag the map along with the place.
    this.map.dragPan.disable();
    // The hold is not also a long press for the menu.
    this.cancelLongPress();
    this.lastContextAt = Date.now();
    this.map.getCanvas().style.cursor = "grabbing";
    this.emit("placepick", { id: hold.id });
  }

  private carryPlace(at: { x: number; y: number }): void {
    const carry = this.carry;
    if (!carry) return;
    if (!carry.position && Math.hypot(at.x - carry.from.x, at.y - carry.from.y) < 4) return;
    // It moves as far as the pointer has, from where it was: no jump to the pointer when it is picked up.
    carry.position = lngLatOf(this.map.unproject([carry.origin.x + at.x - carry.from.x, carry.origin.y + at.y - carry.from.y]));
    if (this.pin && this.pinState?.draggable) this.pin.setLngLat([carry.position.lon, carry.position.lat]);
  }

  /** Lets go of a place being carried and reports where; or gives up on a hold that had not got that far. */
  private readonly releasePlace = (): void => {
    const carry = this.carry;
    this.carry = undefined;
    this.cancelPlaceHold();
    if (!carry) return;
    if (!this.drawing) this.map.dragPan.enable();
    this.map.getCanvas().style.cursor = this.baseCursor;
    this.pin?.getElement().removeAttribute("data-carried");
    // Letting go is not also a press on the map, which would open the place or whatever lies under it.
    this.ignoreClickUntil = performance.now() + 350;
    if (carry.position) this.emit("pindrag", carry.position);
  };

  // ── The download box ──

  /** Arms or disarms drawing: while armed, a drag on the map draws a box instead of panning. */
  setDrawing(drawing: boolean): void {
    this.drawing = drawing;
    this.drawStart = undefined;
    if (drawing) this.map.dragPan.disable();
    else this.map.dragPan.enable();
    this.setCursor(drawing ? "crosshair" : "");
  }

  /**
   * Holds the box to a shape while its handles are moved: each box a drag or an arrow key
   * asks for is passed through `shape` first, with the handle that asked. The page being
   * laid out for printing uses this to keep the box the shape of the paper.
   */
  setBoxShape(shape: ((bbox: Bbox, handle: BoxHandle) => Bbox) | null): void {
    this.boxShape = shape;
  }

  private shaped(result: BoxResult, handle: BoxHandle): BoxResult {
    return result.ok && this.boxShape ? { ok: true, bbox: this.boxShape(result.bbox, handle) } : result;
  }

  /**
   * Shows a box. With `handles` it can be adjusted: a handle on each corner and in the
   * middle of each edge, moved by dragging or, once focused, with the arrow keys.
   */
  setBox(bbox: Bbox | null, handles: boolean): void {
    this.box = bbox;
    this.setOverlay("o-box", boxData(bbox));
    if (!bbox || !handles) {
      for (const handle of this.boxHandles.values()) handle.remove();
      this.boxHandles.clear();
      return;
    }
    // Made once and then moved, so a handle keeps the keyboard while the box changes under it.
    if (this.boxHandles.size === 0) for (const id of BOX_HANDLES) this.boxHandles.set(id, this.createBoxHandle(id, bbox));
    this.placeBoxHandles(bbox);
  }

  private createBoxHandle(id: BoxHandle, bbox: Bbox): Marker {
    const element = document.createElement("div");
    element.className = "outpost-box-handle";
    element.dataset.handle = id;
    element.tabIndex = 0;
    if (isCornerHandle(id)) {
      // No ARIA role describes something moved in two directions; "application" hands the arrow keys to the page.
      element.setAttribute("role", "application");
      element.setAttribute("aria-roledescription", "corner handle");
      element.setAttribute("aria-label", `${boxHandleName(id)} of the box. Drag to adjust, or use the arrow keys; Shift moves it further.`);
    } else {
      // An edge moves along one line: a slider, whose value is the edge's latitude or longitude.
      element.setAttribute("role", "slider");
      element.setAttribute("aria-orientation", id === "n" || id === "s" ? "vertical" : "horizontal");
      element.setAttribute("aria-label", `${boxHandleName(id)} of the box. Drag to adjust, or use the arrow keys; Shift moves it further.`);
    }
    const start = boxHandlePosition(bbox, id);
    const handle = new Marker({ element, draggable: true }).setLngLat([start.lon, start.lat]).addTo(this.map);

    /** The box as it was when the drag began: the other edges are measured from it, not from handles that follow along. */
    let from: Bbox | null = null;
    const dragged = () => this.shaped(moveBoxHandle(from ?? this.box ?? bbox, id, lngLatOf(handle.getLngLat())), id);
    handle.on("dragstart", () => {
      from = this.box;
    });
    handle.on("drag", () => {
      const result = dragged();
      if (!result.ok) return;
      this.setOverlay("o-box", boxData(result.bbox));
      // A box held to a shape does not follow the pointer freely, so its handle is put back on it.
      this.placeBoxHandles(result.bbox, this.boxShape ? undefined : id);
    });
    handle.on("dragend", () => {
      const result = dragged();
      from = null;
      // A box that cannot be (too small, across the 180° meridian) leaves the old one, handles and all.
      if (!result.ok && this.box) {
        this.setOverlay("o-box", boxData(this.box));
        this.placeBoxHandles(this.box);
      }
      this.emit("box", result);
    });
    element.addEventListener("keydown", (event) => this.nudgeBoxHandle(id, event));
    return handle;
  }

  /** Puts every handle where it belongs on a box. The one being dragged is left under the pointer. */
  private placeBoxHandles(bbox: Bbox, dragging?: BoxHandle): void {
    for (const [id, handle] of this.boxHandles) {
      const at = boxHandlePosition(bbox, id);
      if (id !== dragging) handle.setLngLat([at.lon, at.lat]);
      else if (!isCornerHandle(id)) {
        // An edge handle slides across its edge only, staying in the middle of it.
        const held = handle.getLngLat();
        handle.setLngLat(id === "n" || id === "s" ? [at.lon, held.lat] : [held.lng, at.lat]);
      }
      if (id === "n" || id === "e" || id === "s" || id === "w") {
        const value = edgeValue(bbox, id);
        const element = handle.getElement();
        element.setAttribute("aria-valuemin", String(value.min));
        element.setAttribute("aria-valuemax", String(value.max));
        element.setAttribute("aria-valuenow", String(value.now));
        element.setAttribute("aria-valuetext", value.text);
      }
    }
    this.fitEdgeHandles(bbox, dragging);
  }

  /**
   * An edge too short on screen to hold a handle between its corners goes without one,
   * so that no two touch targets overlap; the corners can do everything an edge can.
   */
  private fitEdgeHandles(bbox: Bbox, dragging?: BoxHandle): void {
    const [west, south, east, north] = bbox;
    const topLeft = this.map.project([west, north]);
    const topRight = this.map.project([east, north]);
    const bottomLeft = this.map.project([west, south]);
    const across = edgeHandleFits(Math.hypot(topRight.x - topLeft.x, topRight.y - topLeft.y));
    const down = edgeHandleFits(Math.hypot(bottomLeft.x - topLeft.x, bottomLeft.y - topLeft.y));
    for (const [id, handle] of this.boxHandles) {
      if (isCornerHandle(id)) continue;
      const element = handle.getElement();
      // One in use is never taken out of the person's hands.
      if (id === dragging || element === document.activeElement) continue;
      element.hidden = !(id === "n" || id === "s" ? across : down);
    }
  }

  /** An arrow key on a focused handle moves it a few pixels; with Shift, further. */
  private nudgeBoxHandle(id: BoxHandle, event: KeyboardEvent): void {
    if (!this.box || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = arrowNudge(event.key, event.shiftKey);
    if (!step) return;
    // Otherwise the map underneath would pan with the same key.
    event.preventDefault();
    event.stopPropagation();
    // An edge moves across itself only; the keys along it do nothing.
    if ((id === "n" || id === "s") && step.y === 0) return;
    if ((id === "e" || id === "w") && step.x === 0) return;
    const at = boxHandlePosition(this.box, id);
    const point = this.map.project([at.lon, at.lat]);
    const target = this.map.unproject([point.x + step.x, point.y + step.y]);
    const result = this.shaped(moveBoxHandle(this.box, id, lngLatOf(target)), id);
    if (result.ok) {
      this.box = result.bbox;
      this.setOverlay("o-box", boxData(result.bbox));
      this.placeBoxHandles(result.bbox);
      this.keepInView(target);
    }
    this.emit("box", result);
  }

  private updateDraw(position: LatLon): void {
    if (!this.drawStart) return;
    const result = boxFromCorners(this.drawStart, position);
    this.setOverlay("o-box", result.ok ? boxData(result.bbox) : EMPTY);
  }

  private finishDraw(position: LatLon): void {
    if (!this.drawStart) return;
    const start = this.drawStart;
    this.drawStart = undefined;
    const result = boxFromCorners(start, position);
    if (!result.ok) this.setOverlay("o-box", boxData(this.box));
    this.emit("box", result);
  }

  destroy(): void {
    this.destroyed = true;
    window.clearTimeout(this.cameraCheck);
    this.abort.abort();
    this.cancelLongPress();
    window.removeEventListener("mouseup", this.releaseHandle);
    this.cancelPlaceHold();
    window.removeEventListener("mouseup", this.releasePlace);
    this.listeners.clear();
    this.pin?.remove();
    for (const handle of this.boxHandles.values()) handle.remove();
    // Removes every source, layer, listener and the WebGL context.
    this.map.remove();
  }
}
