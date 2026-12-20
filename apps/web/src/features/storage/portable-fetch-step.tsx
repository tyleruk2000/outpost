/**
 * "Also get for this drive": catalogue items and maps that are not held here, downloaded
 * straight onto the drive while it is written and never kept on this computer. Catalogue
 * items are grouped and sized as Explore shows them; maps are found by name and sized by
 * asking the map source (portable-map-step.tsx). What an earlier write got for the drive
 * comes first, ticked (by the wizard, once for each drive), so that updating the drive keeps it.
 */
import {
  FAT32_LIMIT,
  fat32MayNotHoldWords,
  formatBytes,
  type PortableFetchable,
  type PortableFetchableEntry,
  type PortableInspection,
  type PortableMapChoice,
  type PortableNamesChoice,
  portableMapTitle,
  portableNamesTitle,
} from "@outpost/shared";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { formatNumber, plural } from "@/lib/utils";
import { CheckRow } from "./parts";
import { type MapSizes, MapsToGet, mapChoiceKey, mapsToGet } from "./portable-map-step";
import { namesChoiceKey, namesToGet } from "./portable-names-step";

/** A size as Explore says it: "about" for the catalogue's estimate, and plainly when nobody knows. */
export function sizeWords(entry: { sizeBytes: number | null; sizeIsEstimate: boolean }): string {
  if (entry.sizeBytes === null) return "Size not known";
  return entry.sizeIsEstimate ? `About ${formatBytes(entry.sizeBytes)}` : formatBytes(entry.sizeBytes);
}

/**
 * A total of sizes: only the known ones are added, "about" when one of those is the catalogue's
 * estimate, and the rest counted as of unknown size rather than as nothing.
 */
export function totalWords(sizes: Array<{ bytes: number | null; sizeIsEstimate: boolean }>): string {
  const known = sizes.filter((size): size is { bytes: number; sizeIsEstimate: boolean } => size.bytes !== null);
  const unknown = sizes.length - known.length;
  if (known.length === 0) return unknown === 1 ? "size not known" : "sizes not known";
  const sum = known.reduce((total, size) => total + size.bytes, 0);
  const words = `${known.some((size) => size.sizeIsEstimate) ? "about " : ""}${formatBytes(sum)}`;
  return unknown > 0 ? `${words} and ${formatNumber(unknown)} of unknown size` : words;
}

/**
 * What a FAT32 drive may not hold, in plain words: anything 4 GB or larger, and anything whose
 * size nobody knows. On a drive seen to be FAT32 (`fat`), only the unknown ones: the plan already
 * stops what is too large. What is too large is said in the words the server's plan uses for it
 * (`fat32MayNotHoldWords`).
 */
export function fat32Words(items: Array<{ name: string; bytes: number | null }>, fat: boolean): string[] {
  const names = (list: typeof items) => list.map((item) => `“${item.name}”`).join(", ");
  const large = items.filter((item) => item.bytes !== null && item.bytes > FAT32_LIMIT);
  const unknown = items.filter((item) => item.bytes === null);
  const lines: string[] = [];
  if (!fat && large.length > 0) lines.push(fat32MayNotHoldWords(large.map((item) => item.name)));
  if (unknown.length > 0) {
    const they = unknown.length === 1 ? "it" : "they";
    lines.push(
      fat
        ? `Size not known for ${names(unknown)}: ${they} may not fit this drive, which is formatted as FAT32 and holds no file of 4 GB or more.`
        : `Size not known for ${names(unknown)}: ${they} may not fit a drive formatted as FAT32, which holds no file of 4 GB or more.`,
    );
  }
  return lines;
}

/** What has been got for the drive before, and is still on it: kept by an update unless unticked. */
export function useDriveFetched(targetPath: string | undefined) {
  return useQuery({
    queryKey: ["portable", "inspect", targetPath],
    queryFn: () => api.get<PortableInspection>("/api/portable/inspect", { path: targetPath ?? "" }),
    enabled: Boolean(targetPath),
  });
}

/** The parts of map areas an earlier write got for a drive, by `mapChoiceKey`, and the lists of place names, by `namesChoiceKey`. */
export function mapsOnDrive(inspection: PortableInspection | undefined): Set<string> {
  return new Set(
    (inspection?.fetched ?? []).flatMap((item) => (item.map ? [mapChoiceKey(item.map)] : item.names ? [namesChoiceKey(item.names)] : [])),
  );
}

/** What to say when nothing is left to offer, and why. */
export function emptyWords(fetchable: Pick<PortableFetchable, "groups" | "unavailable">, onDriveCount: number): string {
  const offered = fetchable.groups.reduce((sum, group) => sum + group.entries.length, 0);
  const first =
    offered > 0 || onDriveCount > 0
      ? "Everything else in the catalogue is already at home or on this drive."
      : "Everything in the catalogue is already at home.";
  if (fetchable.unavailable === 0) return first;
  const n = fetchable.unavailable;
  return `${first} ${plural(n, "other item")} ${n === 1 ? "was" : "were"} not available from ${n === 1 ? "its" : "their"} source when the catalogue was last refreshed.`;
}

export function FetchStep({
  targetPath,
  chosen,
  onChange,
  maps,
  onMapsChange,
  mapSizes,
  onMapSizes,
  names,
  onNamesChange,
  earlierLeftOut,
  onLeaveEarlierOut,
}: {
  targetPath: string | undefined;
  chosen: string[];
  onChange: (ids: string[]) => void;
  /** The maps, and hills and heights, ticked: those to get and those an earlier write got that are kept. */
  maps: PortableMapChoice[];
  onMapsChange: (maps: PortableMapChoice[]) => void;
  /** The lists of place names ticked: those to get and those an earlier write got that are kept. */
  names: PortableNamesChoice[];
  onNamesChange: (names: PortableNamesChoice[]) => void;
  /** What its source said each map and list of place names is, since Check size was pressed. */
  mapSizes: MapSizes;
  onMapSizes: (update: (current: MapSizes) => MapSizes) => void;
  /** The person chose to go on although what the drive holds could not be read. */
  earlierLeftOut: boolean;
  onLeaveEarlierOut: () => void;
}) {
  const fetchable = useQuery({
    queryKey: ["portable", "fetchable"],
    queryFn: () => api.get<PortableFetchable>("/api/portable/fetchable"),
  });
  const onDrive = useDriveFetched(targetPath);

  const toggle = (id: string, on: boolean) => onChange(on ? [...new Set([...chosen, id])] : chosen.filter((item) => item !== id));
  const already = onDrive.data?.fetched ?? [];
  const alreadyIds = new Set(already.map((item) => item.entryId));
  const groups = (fetchable.data?.groups ?? [])
    .map((group) => ({ ...group, entries: group.entries.filter((entry) => !alreadyIds.has(entry.id)) }))
    .filter((group) => group.entries.length > 0);
  const entries = new Map<string, PortableFetchableEntry>(groups.flatMap((group) => group.entries.map((entry) => [entry.id, entry])));
  const toGet = chosen.flatMap((id) => {
    const entry = entries.get(id);
    return entry ? [entry] : [];
  });
  const heldMaps = mapsOnDrive(onDrive.data);
  const areaNames = new Map((fetchable.data?.maps.groups ?? []).flatMap((group) => group.areas.map((area) => [area.regionId, area.name])));
  // A map's size is what the map source said when asked; until then it is not known, and the step is not left.
  const mapsGot = mapsToGet(maps, heldMaps).map((choice) => ({
    name: portableMapTitle(areaNames.get(choice.regionId) ?? choice.regionId, choice.part),
    sizeBytes: mapSizes[mapChoiceKey(choice)] ?? null,
    sizeIsEstimate: true,
  }));
  const listNames = new Map((fetchable.data?.names ?? []).map((list) => [list.dataset, list.name]));
  const namesGot = namesToGet(names, heldMaps).map((choice) => ({
    name: portableNamesTitle(listNames.get(choice.dataset) ?? choice.dataset),
    sizeBytes: mapSizes[namesChoiceKey(choice)] ?? null,
    sizeIsEstimate: true,
  }));
  mapsGot.push(...namesGot);
  const getting = [...toGet, ...mapsGot];
  const fat32 = fat32Words(
    // A map without its size is asked about before the step is left, so it is not said twice here.
    [...toGet, ...mapsGot.filter((map) => map.sizeBytes !== null)].map((entry) => ({ name: entry.name, bytes: entry.sizeBytes })),
    false,
  );
  const isKept = (item: PortableInspection["fetched"][number]) =>
    item.map
      ? maps.some((choice) => mapChoiceKey(choice) === mapChoiceKey(item.map!))
      : item.names
        ? names.some((choice) => choice.dataset === item.names!.dataset)
        : chosen.includes(item.entryId);
  const keep = (item: PortableInspection["fetched"][number], on: boolean) => {
    if (item.names) {
      const list = item.names;
      const rest = names.filter((choice) => choice.dataset !== list.dataset);
      return onNamesChange(on ? [...rest, list] : rest);
    }
    const map = item.map;
    if (!map) return toggle(item.entryId, on);
    const rest = maps.filter((choice) => mapChoiceKey(choice) !== mapChoiceKey(map));
    onMapsChange(on ? [...rest, map] : rest);
  };

  return (
    <fieldset>
      <legend className="text-small font-semibold text-ink">Also get for this drive</legend>
      <p className="mt-0.5 text-small text-ink-muted">
        Things from the catalogue, and maps, that are not here. They are downloaded straight onto the drive while it is written, and nothing
        of them is kept on this computer. This needs a connection.
      </p>
      {targetPath && onDrive.isPending ? (
        // Until it is known, going on would leave what an earlier write got out of the drive's library.
        <p className="mt-3 text-small text-ink-muted" aria-busy data-testid="reading-drive">
          Reading what this drive already holds…
        </p>
      ) : null}

      {fetchable.isPending ? (
        <div className="mt-3 grid gap-2" aria-busy>
          <Skeleton />
          <Skeleton className="w-2/3" />
          <Skeleton className="w-1/2" />
        </div>
      ) : fetchable.isError ? (
        <Notice
          tone="danger"
          icon={<CircleAlert />}
          title="The catalogue could not be read"
          className="mt-3"
          action={
            <Button size="sm" onClick={() => void fetchable.refetch()}>
              Try again
            </Button>
          }
        >
          {errorMessage(fetchable.error)}
        </Notice>
      ) : (
        <>
          {onDrive.isError && !earlierLeftOut ? (
            <Notice
              tone="danger"
              icon={<CircleAlert />}
              title="What this drive already holds could not be read"
              className="mt-3"
              action={
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void onDrive.refetch()}>
                    Try again
                  </Button>
                  <Button size="sm" variant="ghost" onClick={onLeaveEarlierOut}>
                    Go on without them
                  </Button>
                </div>
              }
            >
              {errorMessage(onDrive.error)} Anything got for it before would be left out of its library (the files stay on the drive).
            </Notice>
          ) : null}
          {already.length > 0 ? (
            <div className="mt-4" data-testid="fetched-before">
              <p className="text-small font-medium text-ink">Already on this drive</p>
              <ul className="mt-1 divide-y divide-border border-y border-border">
                {already.map((item) => (
                  <CheckRow
                    key={item.entryId}
                    id={`fetched-${item.entryId}`}
                    checked={isKept(item)}
                    onChange={(on) => keep(item, on)}
                    title={item.title}
                    detail={isKept(item) ? "Kept" : "Left on the drive, not in its library"}
                    trailing={formatBytes(item.sizeBytes)}
                    note={item.licenseNote ?? undefined}
                  />
                ))}
              </ul>
            </div>
          ) : null}

          <MapsToGet
            offered={fetchable.data.maps}
            onDrive={heldMaps}
            maps={maps}
            onChange={onMapsChange}
            sizes={mapSizes}
            onSizes={onMapSizes}
            offeredNames={fetchable.data.names}
            names={names}
            onNamesChange={onNamesChange}
          />

          {groups.length === 0 ? (
            <p className="mt-3 text-small text-ink-muted">{emptyWords(fetchable.data, already.length)}</p>
          ) : (
            groups.map((group) => (
              <div key={group.slug} className="mt-4">
                <p className="text-small font-medium text-ink">{group.label}</p>
                <ul className="mt-1 divide-y divide-border border-y border-border">
                  {group.entries.map((entry) => (
                    <CheckRow
                      key={entry.id}
                      id={`fetch-${entry.id}`}
                      checked={chosen.includes(entry.id)}
                      onChange={(on) => toggle(entry.id, on)}
                      title={entry.name}
                      detail={`${entry.publisher}, ${entry.license}`}
                      trailing={sizeWords(entry)}
                      note={entry.licenseNote ?? undefined}
                    />
                  ))}
                </ul>
              </div>
            ))
          )}

          <p className="tabular mt-3 text-small text-ink" aria-live="polite" data-testid="fetch-total">
            {getting.length === 0
              ? "Nothing chosen to download."
              : `To download: ${plural(getting.length, "item")}, ${totalWords(getting.map((entry) => ({ bytes: entry.sizeBytes, sizeIsEstimate: entry.sizeIsEstimate })))}. The drive's free space is checked on the next step.`}
          </p>
          {mapsGot.some((map) => map.sizeBytes === null) ? (
            <p className="mt-2 text-small text-ink" data-testid="fetch-maps-unsized">
              Press Check size under Maps before going on: the drive’s free space is checked against what{" "}
              {namesGot.some((list) => list.sizeBytes === null) ? "these" : "the maps"} take.
            </p>
          ) : null}
          {fat32.map((line) => (
            <p key={line} className="mt-2 text-small text-ink-muted">
              {line}
            </p>
          ))}
          <p className="mt-2 text-small text-ink-muted">
            Outpost gets what you tick without checking licences, and a few catalogue items may be kept but not passed on.
            {already.some((item) => item.licenseNote) || groups.some((group) => group.entries.some((entry) => entry.licenseNote))
              ? " Read the notes on licences above, and check"
              : " Check"}{" "}
            before you hand the drive to someone else.
          </p>
          {fetchable.data?.notOffered.map((line) => (
            <p key={line} className="mt-2 text-small text-ink-muted">
              {line}
            </p>
          ))}
        </>
      )}
    </fieldset>
  );
}
