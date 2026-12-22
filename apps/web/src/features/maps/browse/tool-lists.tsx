/**
 * The one list of the map's tools, and the Layers and Tools lists drawn from it: sheets from the foot on a phone,
 * popovers from their named buttons over a wide map (layers-sheet.tsx, tools-sheet.tsx). Worked out from the Maps
 * screen's state as values, which the screen then puts where each belongs.
 */
import { Layers } from "lucide-react";
import type { useMapSources } from "../data";
import type { useGreyLine } from "../grey-line/grey-line";
import type { useGeolocation } from "../hooks";
import type { useSatellite } from "../imagery/use-satellite";
import type { MapEngine } from "../map/engine";
import { type OverlaysOnMap, overlaySwitchesOf } from "../map/overlay-screen";
import { MAP_OVERLAY_SCREENS } from "../map/overlay-screen-list";
import { type MapToolsInput, mapTools } from "../map-chrome";
import { LayersSheet } from "./layers-sheet";
import { NamedMapButton, WideToolsButton } from "./map-buttons";
import { ToolsSheet } from "./tools-sheet";
import type { useBrowse } from "./use-browse";
import type { usePhoneBrowse } from "./use-phone-browse";

export function toolListsOf({
  isDesktop,
  inTask,
  engine,
  browse,
  phone,
  tool,
  changeTool,
  rotated,
  locate,
  toggleLocate,
  sources,
  hillshade,
  setHillshade,
  contours,
  reach,
  changeContours,
  locatorGrid,
  setLocatorGrid,
  greyLine,
  satellite,
  onMap,
  mapStyle,
  changeMapStyle,
  roadNumbers,
  setRoadNumbers,
  magneticLines,
  setMagneticLines,
  utmGridOn,
  setUtmGrid,
  recordTool,
}: {
  isDesktop: boolean;
  /** A task is in hand on a phone: the lists are put away. */
  inTask: boolean;
  engine: MapEngine | null;
  browse: Pick<ReturnType<typeof useBrowse>, "layersAt" | "setLayersAt" | "toolsOpen" | "setToolsOpen">;
  phone: Pick<ReturnType<typeof usePhoneBrowse>, "bodies" | "atPoint">;
  tool: MapToolsInput["tool"];
  changeTool: MapToolsInput["onToolChange"];
  rotated: MapToolsInput["rotated"];
  locate: Pick<ReturnType<typeof useGeolocation>, "supported" | "state">;
  toggleLocate: MapToolsInput["onLocate"];
  sources: Pick<ReturnType<typeof useMapSources>, "data">;
  hillshade: boolean;
  setHillshade: MapToolsInput["onHillshadeChange"];
  contours: MapToolsInput["contours"];
  reach: MapToolsInput["contourReach"];
  changeContours: MapToolsInput["onContoursChange"];
  locatorGrid: MapToolsInput["locatorGrid"];
  setLocatorGrid: MapToolsInput["onLocatorGridChange"];
  greyLine: Pick<ReturnType<typeof useGreyLine>, "on" | "setOn">;
  satellite: Pick<ReturnType<typeof useSatellite>, "on" | "label" | "setOn">;
  /** What the listed overlays' hooks returned, for their switches (map/overlay-screen-list.ts). */
  onMap: OverlaysOnMap;
  mapStyle: MapToolsInput["mapStyle"];
  changeMapStyle: MapToolsInput["onMapStyleChange"];
  roadNumbers: MapToolsInput["roadNumbers"];
  setRoadNumbers: MapToolsInput["onRoadNumbersChange"];
  magneticLines: MapToolsInput["magneticLines"];
  setMagneticLines: MapToolsInput["onMagneticLinesChange"];
  utmGridOn: MapToolsInput["utmGrid"];
  setUtmGrid: MapToolsInput["onUtmGridChange"];
  recordTool: MapToolsInput["record"];
}) {
  // Every place the map's tools are shown is drawn from this one list.
  const toolsInput = {
    tool,
    onToolChange: changeTool,
    rotated,
    onResetNorth: () => engine?.resetNorth(),
    locate: locate.supported ? locate.state : undefined,
    onLocate: toggleLocate,
    hillshade: sources.data?.hasTerrain ? hillshade : undefined,
    onHillshadeChange: setHillshade,
    contours,
    contourReach: reach,
    onContoursChange: changeContours,
    locatorGrid,
    onLocatorGridChange: setLocatorGrid,
    greyLine: greyLine.on,
    onGreyLineChange: greyLine.setOn,
    satellite: satellite.on,
    satelliteLabel: satellite.label,
    onSatelliteChange: satellite.setOn,
    switches: overlaySwitchesOf(MAP_OVERLAY_SCREENS, onMap),
    mapStyle,
    onMapStyleChange: changeMapStyle,
    roadNumbers,
    onRoadNumbersChange: setRoadNumbers,
    magneticLines,
    onMagneticLinesChange: setMagneticLines,
    utmGrid: utmGridOn,
    onUtmGridChange: setUtmGrid,
    record: recordTool,
    disabled: !engine,
  };
  const tools = mapTools(toolsInput);

  /**
   * The Layers and Tools lists: sheets from the foot on a phone, popovers from their named buttons over a wide map. The
   * same lists either way (browse/layers-sheet.tsx, browse/tools-sheet.tsx).
   */
  const named = (word: "Layers" | "Tools") =>
    word === "Layers" ? <NamedMapButton icon={<Layers />} word="Layers" /> : <WideToolsButton tools={tools} />;
  const layersList = (
    <LayersSheet
      at={inTask ? null : browse.layersAt}
      onAt={browse.setLayersAt}
      tools={tools}
      things={phone.bodies.layers}
      offline={phone.bodies.offline}
      trigger={isDesktop ? named("Layers") : undefined}
    />
  );
  const toolsList = (
    <ToolsSheet
      open={browse.toolsOpen && !inTask}
      onOpenChange={browse.setToolsOpen}
      tools={tools}
      trigger={isDesktop ? named("Tools") : undefined}
      here={{
        onReach: () => engine && phone.atPoint.reach(engine.getCenter()),
        onSun: () => engine && phone.atPoint.sun(engine.getCenter(), "The centre of the map"),
        onRange: () => engine && phone.atPoint.range(engine.getCenter()),
      }}
    />
  );

  return { tools, layersList, toolsList };
}
