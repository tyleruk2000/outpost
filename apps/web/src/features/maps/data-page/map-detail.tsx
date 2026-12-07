/**
 * A place's map in its opened row: the detail held, in the four words Add a place uses, with the others named as
 * what could be had; whether hills and heights are held. Both can be changed from here. A change of detail is a new
 * download at the chosen detail, its size asked first, that takes the place of the map held only once it is in and
 * read: a download that fails or is cancelled leaves the map held as it was. Hills and heights are added where not
 * held, and removed on their own where held.
 */
import { formatBytes, type InstalledRegion, type MapDataItem, type MapDataPlace, type MapEstimate } from "@outpost/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ChoiceList } from "@/features/downloads/choice-list";
import { api, errorMessage } from "@/lib/api";
import { estimateRegion } from "../data";
import { detailChoices, detailLabel } from "../lib/detail";
import { touchSize } from "./pattern";
import { RemoveDialog } from "./remove-dialog";
import { useAddTerrain, useChangeDetail } from "./use-map-data";
import { isHere, namesText } from "./words";

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** The detail levels a held map can be changed to: Add a place's four, and the one held where it is not among them. */
export function detailOptions(held: number): number[] {
  return [...new Set([...detailChoices(undefined), held])].sort((a, b) => a - b);
}

/** "Detail held: Everything. Also to be had: Roads and towns, Villages and tracks and Footpaths and buildings." */
export function detailLine(held: number): string {
  const others = detailOptions(held)
    .filter((zoom) => zoom !== held)
    .map((zoom) => detailLabel(zoom));
  return `${detailLabel(held)}.${others.length > 0 ? ` Also to be had: ${namesText(others)}.` : ""}`;
}

/** What a change of detail does, said before it is confirmed. */
export function changeDetailWords(input: {
  place: string;
  held: { maxZoom: number; sizeBytes: number; locationName: string };
  to: number;
  sizeBytes: number;
  host: string;
}): string {
  const { held, to } = input;
  const freed = held.sizeBytes - input.sizeBytes;
  return [
    `Downloads the map of ${input.place} at ${detailLabel(to)} (${formatBytes(input.sizeBytes)}) from ${input.host}, to ${held.locationName}.`,
    `The map held now (${detailLabel(held.maxZoom)}, ${formatBytes(held.sizeBytes)}) stays in use until the new one is in and read; then it is removed${
      to < held.maxZoom && freed > 0 ? `, freeing about ${formatBytes(freed)}` : ""
    }.`,
    to > held.maxZoom ? `Both need room on ${held.locationName} meanwhile.` : null,
    "If the download fails or is cancelled, the map held stays as it is.",
  ]
    .filter(Boolean)
    .join(" ");
}

function ChangeDetail({
  place,
  region,
  open,
  onOpenChange,
}: {
  place: MapDataPlace;
  region: InstalledRegion;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [to, setTo] = useState<string>();
  const [size, setSize] = useState<{ zoom: number; bytes: number; host: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const change = useChangeDetail();
  const zoom = to === undefined ? null : Number(to);
  const sized = size && size.zoom === zoom ? size : null;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setTo(undefined);
          setSize(null);
          setFailed(null);
        }
        onOpenChange(next);
      }}
      title={`Change the detail of ${place.name}'s map?`}
      description={`Held now: ${detailLabel(region.maxZoom)}, ${formatBytes(region.sizeBytes)}, on ${region.locationName}. Choose another detail, then check its size: nothing is downloaded until you confirm.`}
      confirmVariant="primary"
      confirmLabel={sized ? `Download · ${formatBytes(sized.bytes)}` : "Check size"}
      loading={checking || change.isPending}
      onConfirm={async () => {
        if (zoom === null) return setFailed("Choose a detail first.");
        setFailed(null);
        if (!sized) {
          setChecking(true);
          try {
            const estimate = await estimateRegion({ bbox: region.bounds, maxZoom: zoom, includeTerrain: false });
            setSize({ zoom, bytes: estimate.map.sizeBytes, host: hostOf(estimate.map.sourceUrl) });
          } catch (error) {
            setFailed(errorMessage(error));
          } finally {
            setChecking(false);
          }
          return;
        }
        change.mutate(
          { collectionId: region.id, maxZoom: zoom },
          {
            onSuccess: () => {
              onOpenChange(false);
              toast.success(`Downloading ${place.name}'s map at ${detailLabel(zoom)}. Progress is shown on Offline maps.`);
            },
            onError: (error) => setFailed(errorMessage(error)),
          },
        );
      }}
    >
      <ChoiceList
        label={`Detail of ${place.name}'s map`}
        value={to}
        onChange={(value) => {
          setTo(value);
          setFailed(null);
        }}
        choices={detailOptions(region.maxZoom).map((each) => ({
          value: String(each),
          title: detailLabel(each),
          detail: each === region.maxZoom ? "Held now" : each > region.maxZoom ? "More detail, a larger download" : "Less detail, smaller",
          disabled: each === region.maxZoom,
        }))}
      />
      {sized && zoom !== null ? (
        <p className="mt-2 text-small text-ink" aria-live="polite">
          {changeDetailWords({
            place: place.name,
            held: { maxZoom: region.maxZoom, sizeBytes: region.sizeBytes, locationName: region.locationName },
            to: zoom,
            sizeBytes: sized.bytes,
            host: sized.host,
          })}
        </p>
      ) : (
        <p className="mt-2 text-small text-ink-muted">Check size asks the map source how large it is (it needs a connection).</p>
      )}
      {failed ? (
        <p role="alert" className="mt-2 text-small text-danger">
          {failed}
        </p>
      ) : null}
    </ConfirmDialog>
  );
}

function AddHills({
  place,
  region,
  open,
  onOpenChange,
}: {
  place: MapDataPlace;
  region: InstalledRegion;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [size, setSize] = useState<{ bytes: number; host: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const add = useAddTerrain();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setSize(null);
          setFailed(null);
        }
        onOpenChange(next);
      }}
      title={`Add hills and heights for ${place.name}?`}
      description="Hill shading, contour lines and heights, for the area of the map held. Nothing is downloaded until you confirm."
      confirmVariant="primary"
      confirmLabel={size ? `Download · ${formatBytes(size.bytes)}` : "Check size"}
      loading={checking || add.isPending}
      onConfirm={async () => {
        setFailed(null);
        if (!size) {
          setChecking(true);
          try {
            const estimate = await api.post<MapEstimate>("/api/maps/estimate", {
              bbox: region.bounds,
              maxZoom: region.maxZoom,
              tileType: "terrain",
            });
            setSize({ bytes: estimate.sizeBytes, host: hostOf(estimate.sourceUrl) });
          } catch (error) {
            setFailed(errorMessage(error));
          } finally {
            setChecking(false);
          }
          return;
        }
        add.mutate(region.id, {
          onSuccess: () => {
            onOpenChange(false);
            toast.success(`Downloading hills and heights for ${place.name}. Progress is shown on Offline maps.`);
          },
          onError: (error) => setFailed(errorMessage(error)),
        });
      }}
    >
      <p className="text-small text-ink-muted">
        {size
          ? `${formatBytes(size.bytes)} from ${size.host}, kept where new hills and heights are set to go (Storage). The map is not changed.`
          : "Check size asks the hills and heights source how large it is (it needs a connection)."}
      </p>
      {failed ? (
        <p role="alert" className="mt-2 text-small text-danger">
          {failed}
        </p>
      ) : null}
    </ConfirmDialog>
  );
}

/** The detail held and the hills and heights, with their changes: in the Map part of an opened row. */
export function MapDetail({ place, regions }: { place: MapDataPlace; regions: InstalledRegion[] }) {
  const [dialog, setDialog] = useState<"detail" | "hills" | "remove-hills" | null>(null);
  const here = (kind: MapDataItem["kind"]) => place.items.filter((item) => item.kind === kind && item.collectionId && isHere(item));
  const regionOf = (item: MapDataItem) => regions.find((region) => region.id === item.collectionId);
  // The most detailed map held, where there are two.
  const map = here("map")
    .map((item) => ({ item, region: regionOf(item) }))
    .filter(
      (each): each is { item: MapDataItem; region: InstalledRegion } => each.region !== undefined && each.region.tileType === "vector",
    )
    .sort((a, b) => b.region.maxZoom - a.region.maxZoom)[0];
  if (!map) return null;
  const hills = here("terrain")[0] ?? null;
  // The world's overview is drawn at less detail everywhere: its detail is not changed from here.
  const changeable = place.type !== "world" && map.item.state === "ready";
  return (
    <div className="grid gap-2" data-part="map-detail">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
        <p className="min-w-0 text-small text-ink">
          <span className="font-medium">Detail held: </span>
          {detailLine(map.region.maxZoom)}
        </p>
        {changeable ? (
          <Button size="sm" className={touchSize} onClick={() => setDialog("detail")}>
            Change detail…
          </Button>
        ) : null}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
        <p className="min-w-0 text-small text-ink">
          <span className="font-medium">Hills and heights: </span>
          {hills
            ? `Held${hills.sizeBytes ? `, ${formatBytes(hills.sizeBytes)}` : ""}${hills.locationName ? `, on ${hills.locationName}` : ""}.`
            : "Not held. Hill shading, contour lines and heights."}
        </p>
        {hills ? (
          <Button
            size="sm"
            variant="ghost"
            className={`text-danger ${touchSize}`}
            onClick={() => setDialog("remove-hills")}
            aria-label={`Remove hills and heights for ${place.name}…`}
          >
            Remove…
          </Button>
        ) : changeable ? (
          <Button size="sm" className={touchSize} onClick={() => setDialog("hills")} aria-label={`Add hills and heights for ${place.name}`}>
            Add
          </Button>
        ) : null}
      </div>
      <ChangeDetail
        place={place}
        region={map.region}
        open={dialog === "detail"}
        onOpenChange={(open) => setDialog(open ? "detail" : null)}
      />
      <AddHills place={place} region={map.region} open={dialog === "hills"} onOpenChange={(open) => setDialog(open ? "hills" : null)} />
      {hills ? (
        <RemoveDialog item={hills} open={dialog === "remove-hills"} onOpenChange={(open) => setDialog(open ? "remove-hills" : null)} />
      ) : null}
    </div>
  );
}
