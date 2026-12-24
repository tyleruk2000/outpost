/**
 * Contour lines on the Maps screen: whether they can be drawn where the map is now (from the terrain that is held),
 * and switching them on, which says why when nothing would appear. The switch itself is kept by the screen, with the
 * map's other settings; a map style may switch it on too.
 */
import type { MapOverview } from "@outpost/shared";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { type ContourReach, contourReach, contoursSupported } from "@/lib/map/contours";
import { notify } from "@/lib/notify";
import type { MapEngine } from "./map/engine";
import { CONTOUR_NOTES } from "./map-chrome";
import type { LayerState } from "./state/layers";

export function useContourLines({
  engine,
  overview,
  layers,
  onOpenOffline,
}: {
  engine: MapEngine | null;
  /** What is installed, for the boxes of its terrain. */
  overview: MapOverview | undefined;
  /** The switch, kept with the map's other layers. */
  layers: Pick<LayerState, "setContours">;
  /** Opens Offline maps at adding a region, from the message that says terrain is wanted. */
  onOpenOffline: () => void;
}) {
  const { setContours } = layers;
  /** The boxes of the terrain that can be read right now: what contour lines can be drawn from. */
  const terrainBoxes = useMemo(
    () =>
      (overview?.regions ?? [])
        .filter(
          (region) => region.tileType === "terrain" && region.available && (region.status === "installed" || region.status === "moving"),
        )
        .map((region) => region.bounds),
    [overview],
  );
  const [reach, setReach] = useState<ContourReach>("drawn");
  useEffect(() => {
    if (!engine) return;
    const update = () => setReach(contourReach({ bounds: engine.getBounds(), zoom: engine.getZoom() }, terrainBoxes));
    update();
    return engine.on("moveend", update);
  }, [engine, terrainBoxes]);

  const changeContours = (on: boolean) => {
    if (!on) return setContours(false);
    if (!contoursSupported()) {
      notify.error("This browser cannot draw contour lines. An up-to-date browser can.");
      return;
    }
    const now = engine ? contourReach({ bounds: engine.getBounds(), zoom: engine.getZoom() }, terrainBoxes) : reach;
    // With no terrain at all there is nothing to switch on yet; the control says what it needs instead.
    if (now !== "no-terrain") setContours(true);
    if (now === "drawn") return;
    toast(CONTOUR_NOTES[now].message, now === "too-far-out" ? undefined : { action: { label: "Offline maps", onClick: onOpenOffline } });
  };

  return { reach, changeContours };
}
