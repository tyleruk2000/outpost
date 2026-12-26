/**
 * A place's map in its opened row: the detail held, in the four words Keep a map uses, with the others named as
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
import { hostOf } from "@/lib/utils";
import { estimateRegion } from "../data";
import { detailChoices, detailLabel } from "../lib/detail";
import { touchSize } from "./pattern";
import { RemoveDialog } from "./remove-dialog";
import { useAddTerrain, useChangeDetail } from "./use-map-data";
import { isHere, namesText } from "./words";

/** An area's own name: a map and its hills and heights are one area ("Llyn valley" and "Llyn valley (terrain)"). */
export const areaNameOf = (title: string) => title.replace(/\s*\(terrain\)$/i, "").trim();

const fold = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

/**
 * A map that is the whole of its place's: any for a drawn area or the world's basics; for a country, its own (Keep a
 * map's ready-made `country-gb`, or one named for the country), never a view kept or a ready-made area inside it.
 */
export function isWholeMap(place: Pick<MapDataPlace, "type" | "country" | "name">, item: Pick<MapDataItem, "regionId" | "title">): boolean {
  if (place.type !== "country") return true;
  return item.regionId === `country-${place.country?.toLowerCase()}` || fold(areaNameOf(item.title)) === fold(place.name);
}

/** A country whose maps held are all of areas inside it: its Map is said "In part", not as if all of it were held. */
export function mapHeldInPart(place: MapDataPlace): boolean {
  const maps = place.items.filter((item) => item.kind === "map" && item.state === "ready" && isHere(item));
  return place.type === "country" && maps.length > 0 && !maps.some((item) => isWholeMap(place, item));
}

/** The detail levels a held map can be changed to: Keep a map's four, and the one held where it is not among them. */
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
  name,
  region,
  open,
  onOpenChange,
}: {
  /** What the map is of: the place, or the area inside it where that is all that is held ("Llyn valley"). */
  name: string;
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
      title={`Change the detail of ${name}'s map?`}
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
            setSize({ zoom, bytes: estimate.map.sizeBytes, host: hostOf(estimate.map.sourceUrl, { exact: true }) });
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
              toast.success(`Downloading ${name}'s map at ${detailLabel(zoom)}.`);
            },
            onError: (error) => setFailed(errorMessage(error)),
          },
        );
      }}
    >
      <ChoiceList
        label={`Detail of ${name}'s map`}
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
            place: name,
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
  name,
  region,
  open,
  onOpenChange,
}: {
  name: string;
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
      title={`Add hills and heights for ${name}?`}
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
            setSize({ bytes: estimate.sizeBytes, host: hostOf(estimate.sourceUrl, { exact: true }) });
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
            toast.success(`Downloading hills and heights for ${name}.`);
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

/**
 * The detail held and the hills and heights, with their changes: in the Map part of an opened row. A country holding maps
 * only of areas inside it says which area each line and button is for ("Detail held for Llyn valley"): what it changes is
 * that area's map and hills, never the country's.
 */
export function MapDetail({ place, regions }: { place: MapDataPlace; regions: InstalledRegion[] }) {
  const [dialog, setDialog] = useState<"detail" | "hills" | "remove-hills" | null>(null);
  const here = (kind: MapDataItem["kind"]) => place.items.filter((item) => item.kind === kind && item.collectionId && isHere(item));
  const regionOf = (item: MapDataItem) => regions.find((region) => region.id === item.collectionId);
  // The place's own map before an area's; of those, the most detailed, where there are two.
  const map = here("map")
    .map((item) => ({ item, region: regionOf(item), whole: isWholeMap(place, item) }))
    .filter(
      (each): each is { item: MapDataItem; region: InstalledRegion; whole: boolean } =>
        each.region !== undefined && each.region.tileType === "vector",
    )
    .sort((a, b) => Number(b.whole) - Number(a.whole) || b.region.maxZoom - a.region.maxZoom)[0];
  if (!map) return null;
  const name = map.whole ? place.name : areaNameOf(map.item.title);
  const of = map.whole ? "" : ` for ${name}`;
  // The hills and heights of that map: of the same area by name, or the same ready-made area.
  const sameArea = (item: MapDataItem) =>
    fold(areaNameOf(item.title)) === fold(areaNameOf(map.item.title)) || (item.regionId !== null && item.regionId === map.item.regionId);
  const hills = here("terrain").find(sameArea) ?? null;
  const hillsComing =
    !hills && place.items.some((item) => item.kind === "terrain" && item.downloadId && item.state !== "failed" && sameArea(item));
  // The world's overview is drawn at less detail everywhere: its detail is not changed from here.
  const changeable = place.type !== "world" && map.item.state === "ready";
  return (
    <div className="grid gap-2" data-part="map-detail">
      {/* The button goes under its line where the two do not fit side by side (a small phone, large text). */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="min-w-0 flex-[1_1_12rem] text-small text-ink">
          <span className="font-medium">Detail held{of}: </span>
          {detailLine(map.region.maxZoom)}
        </p>
        {changeable ? (
          <Button
            size="sm"
            className={touchSize}
            onClick={() => setDialog("detail")}
            aria-label={map.whole ? undefined : `Change detail of ${name}…`}
          >
            Change detail…
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="min-w-0 flex-[1_1_12rem] text-small text-ink">
          <span className="font-medium">Hills and heights{of}: </span>
          {hills
            ? `Held${hills.sizeBytes ? `, ${formatBytes(hills.sizeBytes)}` : ""}${hills.locationName ? `, on ${hills.locationName}` : ""}.`
            : hillsComing
              ? "On their way, below."
              : "Not held. Hill shading, contour lines and heights."}
        </p>
        {hills ? (
          <Button
            size="sm"
            variant="ghost"
            className={`text-danger ${touchSize}`}
            onClick={() => setDialog("remove-hills")}
            aria-label={`Remove hills and heights for ${name}…`}
          >
            Remove…
          </Button>
        ) : changeable && !hillsComing ? (
          <Button size="sm" className={touchSize} onClick={() => setDialog("hills")} aria-label={`Add hills and heights for ${name}`}>
            Add
          </Button>
        ) : null}
      </div>
      <ChangeDetail name={name} region={map.region} open={dialog === "detail"} onOpenChange={(open) => setDialog(open ? "detail" : null)} />
      <AddHills name={name} region={map.region} open={dialog === "hills"} onOpenChange={(open) => setDialog(open ? "hills" : null)} />
      {hills ? (
        <RemoveDialog item={hills} open={dialog === "remove-hills"} onOpenChange={(open) => setDialog(open ? "remove-hills" : null)} />
      ) : null}
    </div>
  );
}
