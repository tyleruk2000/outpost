/**
 * What the Maps screen says over the map itself: that it is loading or could not be started, that part of it could not
 * be loaded, and that files held over it can be dropped.
 */
import { CircleAlert, FileUp } from "lucide-react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { errorMessage } from "@/lib/api";
import type { useMapOverview, useMapSources } from "./data";
import type { useMapEngine } from "./use-map-engine";

/** Part of the map, or what is installed, could not be read: said once, with a way to try again. */
export function LoadNotice({
  sources,
  overview,
  setLoadError,
}: {
  sources: ReturnType<typeof useMapSources>;
  overview: Pick<ReturnType<typeof useMapOverview>, "refetch">;
  setLoadError: (message: undefined) => void;
}) {
  return (
    <Notice
      tone="warning"
      icon={<CircleAlert />}
      className="pointer-events-auto max-w-lg shadow-float"
      action={
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setLoadError(undefined);
            void sources.refetch();
            void overview.refetch();
          }}
        >
          Try again
        </Button>
      }
    >
      {sources.isError
        ? `What is installed could not be read, so only the outline map is shown. ${errorMessage(sources.error)}`
        : "Part of the map could not be loaded. If its files are on an external drive, check that the drive is connected."}
    </Notice>
  );
}

/** In the map's place until it is drawn, and if it cannot be. */
export function MapStatusNotice({
  mapStatus,
  mapError,
  isDesktop,
}: {
  mapStatus: ReturnType<typeof useMapEngine>["mapStatus"];
  mapError: string | undefined;
  isDesktop: boolean;
}) {
  return mapStatus === "loading" ? (
    <div className="absolute inset-0 grid place-content-center" aria-busy>
      <Skeleton className="h-2 w-40" />
      <span className="sr-only">Loading the map</span>
    </div>
  ) : mapStatus !== "ready" ? (
    <div className="absolute inset-0 grid place-content-center p-6">
      <Notice
        tone="warning"
        icon={<CircleAlert />}
        title={mapStatus === "unsupported" ? "The map cannot be drawn in this browser" : "The map could not be started"}
        className="max-w-md"
      >
        <p>{mapError}</p>
        <p className="mt-1 text-ink-muted">
          Your saved places, routes and downloaded regions are still listed{isDesktop ? " in the panel" : " below"}, and search still finds
          them.
        </p>
      </Notice>
    </div>
  ) : null;
}

/** Over the map while files are held over it. */
export function DropHint() {
  return (
    <div className="pointer-events-none absolute inset-3 z-30 grid place-content-center rounded-panel border-2 border-dashed border-primary bg-page/80">
      <p className="flex items-center gap-2.5 text-lead font-semibold text-ink">
        <FileUp aria-hidden className="size-5 text-primary" /> Drop GPX, KML or GeoJSON files to import them
      </p>
    </div>
  );
}
