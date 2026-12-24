/**
 * "Print or save as PDF", its state: the paper, which way up and the resolution (remembered in
 * this browser), the box on the map the shape of the page, the scale it is held to, and which
 * step is in hand (the box on the map, or the page itself). The box is kept on the map while the
 * tool is in hand and taken off when it is put down.
 */
import type { Bbox } from "@outpost/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatBboxSize } from "@/lib/map/geo";
import { boxAtScale, formatScale, frameOfBox, MAX_SCALE, MIN_SCALE, type PixelSize, scaleOfBox, shapeBox } from "@/lib/map/scale";
import { notify } from "@/lib/notify";
import { isOrientation, isPaperId, type Orientation, type PaperId, pageGeometry, paperName } from "@/lib/pdf/paper";
import { deviceRegion, likelyPaperFor } from "@/lib/region";
import { useStoredState } from "../hooks";
import type { MapEngine } from "../map/engine";
import { RESOLUTIONS, type Resolution } from "./pieces";

export interface PrintPrefs {
  paper: PaperId;
  orientation: Orientation;
  resolution: Resolution;
}

/** Remembered in this browser, like the other map preferences. */
const PREFS_KEY = "outpost.maps.print";
const isPrefs = (value: unknown): value is PrintPrefs =>
  Boolean(value) &&
  isPaperId((value as PrintPrefs).paper) &&
  isOrientation((value as PrintPrefs).orientation) &&
  (RESOLUTIONS as readonly unknown[]).includes((value as PrintPrefs).resolution);

/** A scale to three figures, which is how it is printed, so that the page is drawn at exactly the scale it states. */
function tidyScale(scale: number): number {
  const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
  const magnitude = 10 ** Math.max(0, Math.floor(Math.log10(clamped)) - 2);
  return Math.round(clamped / magnitude) * magnitude;
}

/** A box about the same middle at the nearest scale that can be written in three figures. */
function tidyBox(bbox: Bbox, pixels: PixelSize): Bbox {
  return boxAtScale(frameOfBox(bbox, pixels).center, tidyScale(scaleOfBox(bbox, pixels)), pixels);
}

/**
 * The page-shaped box that fits in the middle of what the map shows, with room round it for its handles.
 * The middle is the map's own centre, which on a phone is the middle of the part the sheet leaves in view,
 * not of the whole rectangle the map is drawn in.
 */
function boxInView(engine: MapEngine, pixels: PixelSize): Bbox {
  const [west, south, east, north] = engine.getBounds();
  const centre = engine.getCenter();
  const [halfWidth, halfHeight] = [(east - west) * 0.36, (north - south) * 0.36];
  const view: Bbox = [
    Math.max(-180, centre.lon - halfWidth),
    centre.lat - halfHeight,
    Math.min(180, centre.lon + halfWidth),
    centre.lat + halfHeight,
  ];
  return tidyBox(shapeBox(view, pixels.width / pixels.height, "inside"), pixels);
}

export function usePrint({
  engine,
  clearBottom,
}: {
  engine: MapEngine;
  /** How much of the foot of the map lies under what holds the settings: a box is fitted clear of it. */
  clearBottom: () => number;
}) {
  const [prefs, setPrefs] = useStoredState<PrintPrefs>(PREFS_KEY, isPrefs, {
    paper: likelyPaperFor(deviceRegion()),
    orientation: "portrait",
    resolution: 300,
  });
  const geometry = useMemo(() => pageGeometry(prefs.paper, prefs.orientation), [prefs.paper, prefs.orientation]);
  const pixels = geometry.mapPixels;
  const [box, setBox] = useState<Bbox>(() => boxInView(engine, pixels));
  /** A round scale being held to, or null when the scale is whatever the box makes it. */
  const [held, setHeld] = useState<number | null>(null);
  const [step, setStep] = useState<"area" | "page">("area");
  const scale = held ?? tidyScale(scaleOfBox(box, pixels));

  // The box on the map: held to the page's shape while its handles are moved, and gone when the tool is put down.
  useEffect(() => {
    const aspect = pixels.width / pixels.height;
    engine.setBoxShape((bbox, handle) => shapeBox(bbox, aspect, handle));
    return () => engine.setBoxShape(null);
  }, [engine, pixels]);
  useEffect(() => {
    engine.setBox(box, step === "area");
  }, [engine, box, step]);
  useEffect(() => () => engine.setBox(null, false), [engine]);

  useEffect(
    () =>
      engine.on("box", (result) => {
        if (!result.ok) {
          notify.error(
            result.reason === "antimeridian"
              ? "A page cannot cross the 180° meridian. Keep the box to one side of it."
              : "That is too small an area to print. Make the box larger.",
          );
          return;
        }
        // Moving a handle sets the scale by hand.
        setHeld(null);
        setBox(tidyBox(result.bbox, pixels));
      }),
    [engine, pixels],
  );

  const latestBox = useRef(box);
  latestBox.current = box;
  const latestClear = useRef(clearBottom);
  latestClear.current = clearBottom;
  /** Brings all of the box into view, clear of what lies over the foot of the map. */
  const fitBox = (next: Bbox = latestBox.current) => engine.fitBounds(next, { maxZoom: 17, clearBottom: latestClear.current() });
  const place = (next: Bbox) => {
    setBox(next);
    fitBox(next);
  };

  return {
    prefs,
    setPrefs,
    geometry,
    box,
    held,
    scale,
    step,
    setStep,
    fitBox,
    /** The same middle at the same scale, in the new page's shape. */
    repaper: (change: Partial<Pick<PrintPrefs, "paper" | "orientation">>) => {
      const next = { ...prefs, ...change };
      setPrefs(next);
      place(boxAtScale(frameOfBox(box, pixels).center, scale, pageGeometry(next.paper, next.orientation).mapPixels));
    },
    rescale: (choice: string) => {
      if (choice === "fit") return setHeld(null);
      const next = Number(choice);
      setHeld(next);
      place(boxAtScale(frameOfBox(box, pixels).center, next, pixels));
    },
    centreHere: () => place(boxAtScale(engine.getCenter(), scale, pixels)),
    /** What is on the page, in a line: "2.1 by 3.0 km on A4 portrait at 1:10,000". */
    onThePage: `${formatBboxSize(box)} on ${paperName(prefs.paper, prefs.orientation)} at ${formatScale(scale)}`,
  };
}

export type Print = ReturnType<typeof usePrint>;
