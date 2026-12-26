/**
 * Two of the things the Maps screen puts in the map's furniture (map-furniture.tsx): the search bar at the top, with
 * what stands at its ends, and the foot, with the readout, the lines under it and the credits. Each is the screen's
 * wiring of a component that knows nothing of the screen (search-box.tsx, map-footer.tsx).
 */
import type { NearestKind } from "@outpost/shared";
import { PanelLeftOpen, Radar } from "lucide-react";
import type { ComponentProps, RefObject } from "react";
import type { NavigateFunction } from "react-router";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/misc";
import { CentreLines } from "@/features/compass/magnetic-glance";
import type { useReferenceLayers } from "@/features/layers/use-reference-layers";
import { cn } from "@/lib/utils";
import { LayersButton } from "./browse/map-buttons";
import type { useBrowse } from "./browse/use-browse";
import type { useMapOverview, useMapSources, useMarkers } from "./data";
import type { useFindInLayers } from "./find-layers/use-find-in-layers";
import type { ReadoutFormat } from "./lib/coords";
import type { SearchResult } from "./lib/search";
import type { MapEngine } from "./map/engine";
import type { Tool } from "./map-chrome";
import { MapFooter } from "./map-footer";
import type { OfflineIntent } from "./panels/offline";
import { SunGlance } from "./panels/sun-glance";
import { SearchBox } from "./search-box";
import { focusWhenDrawn } from "./side-panel";
import type { PanelState } from "./use-open-things";

/** The search bar over the map. */
export function MapSearchBar({
  isDesktop,
  engine,
  markers,
  allTracks,
  overview,
  reference,
  findLayers,
  browse,
  panel,
  setPanel,
  chooseResult,
  navigate,
  setNearestKind,
  setNearestOpen,
}: {
  isDesktop: boolean;
  engine: MapEngine | null;
  markers: Pick<ReturnType<typeof useMarkers>, "data">;
  allTracks: ComponentProps<typeof SearchBox>["tracks"];
  overview: Pick<ReturnType<typeof useMapOverview>, "data">;
  reference: Pick<ReturnType<typeof useReferenceLayers>, "installed">;
  findLayers: Pick<ReturnType<typeof useFindInLayers>, "start">;
  browse: Pick<ReturnType<typeof useBrowse>, "setLayersAt">;
  panel: PanelState;
  setPanel: (next: (current: PanelState) => PanelState) => void;
  chooseResult: (result: SearchResult) => void;
  navigate: NavigateFunction;
  setNearestKind: (kind: NearestKind) => void;
  setNearestOpen: (open: boolean) => void;
}) {
  return (
    // On a phone the search bar ends in the Layers button, outside the field (browse/map-buttons.tsx).
    <div className={cn("flex min-w-0 gap-[8px]", isDesktop && "contents")}>
      <SearchBox
        className={cn("pointer-events-auto w-full min-w-0 md:max-w-[28rem]", !isDesktop && "flex-1")}
        markers={markers.data ?? []}
        tracks={allTracks}
        placesInstalled={(overview.data?.places.length ?? 0) > 0}
        getCenter={() => engine?.getCenter() ?? null}
        onChoose={chooseResult}
        onAddPlaceNames={() => navigate("/maps/data?names=1")}
        // Only where a layer is held: with none, there is nothing to find there.
        onFindInLayers={
          isDesktop || reference.installed.length === 0 ? undefined : (words) => findLayers.start(words, engine?.getCenter() ?? null)
        }
        onNearest={(kind) => {
          setNearestKind(kind);
          setNearestOpen(true);
        }}
        trailing={
          isDesktop ? (
            <Button variant="ghost" size="sm" onClick={() => setNearestOpen(true)} className="shrink-0">
              <Radar aria-hidden /> Nearest
            </Button>
          ) : undefined
        }
        leading={
          isDesktop && !panel.open ? (
            <Tooltip label="Show places, routes and offline maps" side="bottom">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Show places, routes and offline maps"
                // The two buttons take turns: each takes itself away, and from the keyboard the other has it.
                data-panel-toggle=""
                onClick={(event) => {
                  setPanel((current) => ({ ...current, open: true }));
                  // From the keyboard only, as Hide this panel (side-panel.tsx).
                  if (event.detail === 0) focusWhenDrawn(() => document.querySelector<HTMLElement>("[data-panel-toggle]"));
                }}
              >
                <PanelLeftOpen />
              </Button>
            </Tooltip>
          ) : undefined
        }
      />
      {isDesktop ? null : <LayersButton onPress={() => browse.setLayersAt("top")} />}
    </div>
  );
}

/** The foot of the map: the readout, the lines under it and the credits. */
export function MapFoot({
  isDesktop,
  engine,
  format,
  setFormat,
  credits,
  inTask,
  side,
  area,
  taskHeight,
  sources,
  openOffline,
  sunLine,
  showSun,
  repeaters,
  tool,
}: {
  isDesktop: boolean;
  engine: MapEngine | null;
  format: ReadoutFormat;
  setFormat: (format: ReadoutFormat) => void;
  credits: ComponentProps<typeof MapFooter>["credits"];
  /** A task is in hand on a phone, with a sheet this tall; `side` when the sheet is at the leading edge instead. */
  inTask: boolean;
  side: boolean;
  area: RefObject<HTMLDivElement | null>;
  taskHeight: number;
  sources: Pick<ReturnType<typeof useMapSources>, "data">;
  openOffline: (intent: OfflineIntent) => void;
  /** Whether today's sunrise and sunset are written under the readout. */
  sunLine: boolean;
  showSun: () => void;
  repeaters: { ranging: unknown };
  tool: Tool;
}) {
  return (
    // No map drawn, nothing to credit.
    <MapFooter
      engine={engine}
      format={format}
      onFormatChange={setFormat}
      credits={engine ? credits : []}
      // A task's sheet that leaves under 240 px of map: the credits fold to one word, clear of what the task shows.
      tight={inTask && !side && (area.current?.clientHeight ?? 0) - taskHeight < 240}
      heights={{ terrain: sources.data?.hasTerrain ?? false, onGetTerrain: () => openOffline({ type: "add" }) }}
      underReadout={
        engine && (sunLine || isDesktop) ? (
          <CentreLines
            engine={engine}
            sun={sunLine ? <SunGlance engine={engine} onOpen={showSun} where={isDesktop ? "At the centre" : undefined} /> : null}
          />
        ) : undefined
      }
      // On a phone the credits always have a line of their own under the readout, never the space beside it:
      // what the readout has room for is worked out from their height, which must not depend on the answer.
      // While a repeater's estimated range is drawn on a phone, the coordinates of the centre step aside (they are
      // in the Sun tab and under a long press) so that the outline has the room: at large text it was 70 px across.
      // The same while a page to print is laid out, when the sheet is raised and the box has what map is left:
      // with the coordinates there, the box on a phone in a browser was 55 px across, too small to take hold of.
      className={cn(
        "w-full",
        !isDesktop && "flex-col flex-nowrap items-stretch",
        // A task keeps the map for what it shows: the coordinates and the sun times step aside while it is in hand.
        !isDesktop && (repeaters.ranging || tool === "print" || inTask) && "[&_.outpost-readout-row]:hidden",
      )}
    />
  );
}
