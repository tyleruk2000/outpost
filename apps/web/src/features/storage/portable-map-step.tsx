/**
 * Maps in "Also get for this drive": the map of a ready-made area, and its hills and heights, cut from the map
 * source straight onto the drive while it is written. An area is found by typing its name (there are a couple of
 * hundred), ticked, and its size asked of the map source on a press of Check size: nothing is asked of anyone before
 * that, and nothing is downloaded before the drive is written.
 *
 * Hills and heights are ticked area by area, each on its own row under its map: for an area whose map is ticked
 * here, kept on the drive, or held at home already (then the hills are all there is to get for it). What a source
 * could not size is left out with one press beside it, so one area never holds up the rest.
 */
import {
  formatBytes,
  mapDetailLabel,
  type PortableFetchable,
  type PortableFetchableMap,
  type PortableMapChoice,
  type PortableMapSizes,
  type PortableNamesChoice,
  portableMapTitle,
  portableNamesTitle,
} from "@outpost/shared";
import { useMutation } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { plural } from "@/lib/utils";
import { CheckRow } from "./parts";
import { NamesToGet, namesChoiceKey, namesToGet } from "./portable-names-step";

/** One name for a part of an area, for lists and for the sizes the map source gave. */
export const mapChoiceKey = (choice: Pick<PortableMapChoice, "regionId" | "part">) => `${choice.part}:${choice.regionId}`;

/** The sizes the sources gave: a map's by `mapChoiceKey`, a list of place names' by `namesChoiceKey`. */
export type MapSizes = Record<string, number>;

/** How many matches are listed before the person is asked to type more of the name. */
const MOST_LISTED = 12;

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

/**
 * Of the areas given, those whose name, or a word of it, starts with what was typed: without its accents or
 * capitals, those whose name starts with it first.
 */
export function areasMatching(areas: PortableFetchableMap[], typed: string): PortableFetchableMap[] {
  const query = plain(typed);
  if (!query) return [];
  const starts: PortableFetchableMap[] = [];
  const within: PortableFetchableMap[] = [];
  for (const area of areas) {
    const name = plain(area.name);
    if (name.startsWith(query)) starts.push(area);
    else if (name.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(query))) within.push(area);
  }
  return [...starts, ...within];
}

/** The maps ticked that are not on the drive yet, and so are downloaded: each needs its size before the drive is planned. */
export function mapsToGet(maps: PortableMapChoice[], onDrive: ReadonlySet<string>): PortableMapChoice[] {
  return maps.filter((choice) => !onDrive.has(mapChoiceKey(choice)));
}

const sizeOf = (sizes: MapSizes, choice: PortableMapChoice): number | null => sizes[mapChoiceKey(choice)] ?? null;

export function MapsToGet({
  offered,
  onDrive,
  maps,
  onChange,
  sizes,
  onSizes,
  offeredNames,
  names,
  onNamesChange,
}: {
  offered: PortableFetchable["maps"];
  /** The lists of place names not held here, those ticked, and what to do when one is. */
  offeredNames: PortableFetchable["names"];
  names: PortableNamesChoice[];
  onNamesChange: (names: PortableNamesChoice[]) => void;
  /** What an earlier write got for this drive (`mapChoiceKey`, `namesChoiceKey`): listed with what the drive holds, not here. */
  onDrive: ReadonlySet<string>;
  maps: PortableMapChoice[];
  onChange: (maps: PortableMapChoice[]) => void;
  sizes: MapSizes;
  onSizes: (update: (current: MapSizes) => MapSizes) => void;
}) {
  const [typed, setTyped] = useState("");
  const check = useMutation({
    mutationFn: (asked: { items: PortableMapChoice[]; names: PortableNamesChoice[] }) =>
      api.post<PortableMapSizes>("/api/portable/map-sizes", asked),
    onSuccess: (answer) =>
      onSizes((current) => {
        const next = { ...current };
        for (const item of answer.items) if (item.sizeBytes !== null) next[mapChoiceKey(item)] = item.sizeBytes;
        for (const item of answer.names) if (item.sizeBytes !== null) next[namesChoiceKey(item)] = item.sizeBytes;
        return next;
      }),
  });

  const byId = new Map(offered.groups.flatMap((group) => group.areas).map((area) => [area.regionId, area]));
  const held = (regionId: string, part: PortableMapChoice["part"]) => onDrive.has(mapChoiceKey({ regionId, part }));
  const has = (regionId: string, part: PortableMapChoice["part"]) =>
    maps.some((choice) => choice.regionId === regionId && choice.part === part);
  /** Whether an area's map can be got: home does not hold it, nor does the drive. */
  const mapFor = (area: PortableFetchableMap) => area.parts.includes("map") && !held(area.regionId, "map");
  /** Whether hills and heights can be got for an area: a source is set, home does not hold them, nor does the drive. */
  const hillsFor = (area: PortableFetchableMap) => area.parts.includes("terrain") && !held(area.regionId, "terrain");
  /** An area whose map is held here already, so that its hills and heights are what there is to get. */
  const hillsAlone = (area: PortableFetchableMap) => hillsFor(area) && !area.parts.includes("map");
  /** Whether an area's hills and heights have a row: beside a map that is ticked, kept on the drive, or held here. */
  const hillsRow = (area: PortableFetchableMap) => hillsFor(area) && (hillsAlone(area) || has(area.regionId, "map"));

  // An area is offered for what can still be got of it: what the drive holds already is listed with the drive's own.
  const all = offered.groups.flatMap((group) => group.areas);
  const areas = all.filter((area) => mapFor(area) || hillsAlone(area));
  // Kept in view whatever is typed: an area with something ticked, and one whose map the drive keeps and whose hills it could have.
  const pinned = all.filter(
    (area) =>
      (mapFor(area) && has(area.regionId, "map")) || (hillsFor(area) && (has(area.regionId, "terrain") || has(area.regionId, "map"))),
  );
  const found = areasMatching(areas, typed);
  const matches = found.filter((area) => !pinned.includes(area));
  const listed = [...pinned, ...matches.slice(0, MOST_LISTED)];

  const toggleMap = (area: PortableFetchableMap, on: boolean) => {
    // Unticked, its hills and heights go with it; what the drive holds already is kept or not on its own row.
    const rest = maps.filter((choice) => choice.regionId !== area.regionId || onDrive.has(mapChoiceKey(choice)));
    onChange(on ? [...rest, { regionId: area.regionId, part: "map" }] : rest);
  };
  const toggleHills = (area: PortableFetchableMap, on: boolean) => {
    const rest = maps.filter((choice) => choice.regionId !== area.regionId || choice.part !== "terrain");
    if (!on) return onChange(rest);
    // Beside its map, so that the list reads area by area.
    const at = rest.findIndex((choice) => choice.regionId === area.regionId && choice.part === "map");
    const hills: PortableMapChoice = { regionId: area.regionId, part: "terrain" };
    onChange(at === -1 ? [...rest, hills] : [...rest.slice(0, at + 1), hills, ...rest.slice(at + 1)]);
  };
  /** Takes out one thing a source could not size, and only that (a map's own hills go with it). */
  const leaveOut = (item: { map: PortableMapChoice | null; dataset: PortableNamesChoice["dataset"] | null }) => {
    if (item.dataset !== null) return onNamesChange(names.filter((choice) => choice.dataset !== item.dataset));
    const choice = item.map;
    if (!choice) return;
    onChange(
      maps.filter((other) =>
        other.regionId !== choice.regionId ? true : choice.part === "map" ? onDrive.has(mapChoiceKey(other)) : other.part !== "terrain",
      ),
    );
  };

  const getting = mapsToGet(maps, onDrive);
  const unsized = getting.filter((choice) => sizeOf(sizes, choice) === null);
  const namesUnsized = namesToGet(names, onDrive).filter((choice) => sizes[namesChoiceKey(choice)] === undefined);
  const listOf = (dataset: string) => offeredNames.find((list) => list.dataset === dataset);
  const hosts = [
    ...new Set([
      ...unsized.map((choice) => (choice.part === "map" ? offered.sources.map : (offered.sources.terrain ?? offered.sources.map))),
      ...namesUnsized.flatMap((choice) => listOf(choice.dataset)?.host ?? []),
    ]),
  ];
  const nameOf = (choice: Pick<PortableMapChoice, "regionId" | "part">) =>
    portableMapTitle(byId.get(choice.regionId)?.name ?? choice.regionId, choice.part);
  // What the source could not say last time, of what is still ticked and still without a size.
  const unanswered = [
    ...(check.data?.items ?? [])
      .filter((item) => item.error && unsized.some((choice) => mapChoiceKey(choice) === mapChoiceKey(item)))
      .map((item) => ({
        key: mapChoiceKey(item),
        name: nameOf(item),
        error: item.error,
        map: { regionId: item.regionId, part: item.part } as PortableMapChoice | null,
        dataset: null as PortableNamesChoice["dataset"] | null,
      })),
    ...(check.data?.names ?? [])
      .filter((item) => item.error && namesUnsized.some((choice) => choice.dataset === item.dataset))
      .map((item) => ({
        key: namesChoiceKey(item),
        name: portableNamesTitle(listOf(item.dataset)?.name ?? item.dataset),
        error: item.error,
        map: null,
        dataset: item.dataset,
      })),
  ];

  const namesPart = <NamesToGet offered={offeredNames} onDrive={onDrive} names={names} onChange={onNamesChange} sizes={sizes} />;
  const asked = unsized.length + namesUnsized.length;
  const checking =
    asked > 0 ? (
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button
          size="sm"
          loading={check.isPending}
          onClick={() =>
            check.mutate({
              items: unsized.map(({ regionId, part }) => ({ regionId, part })),
              names: namesUnsized.map(({ dataset }) => ({ dataset })),
            })
          }
        >
          Check size
        </Button>
        <p className="min-w-[min(16rem,100%)] flex-1 text-small text-ink-muted">
          {namesUnsized.length === 0
            ? hosts.length === 1
              ? `Asks the map source (${hosts[0]}) how large it is. Nothing is downloaded yet.`
              : `Asks the map sources (${hosts.join(" and ")}) how large each is. Nothing is downloaded yet.`
            : `Asks ${hosts.join(" and ")} how large ${asked === 1 ? "it" : "each"} is. Nothing is downloaded yet.`}
        </p>
      </div>
    ) : null;
  const answers = check.isError ? (
    <Notice tone="danger" icon={<CircleAlert />} title="The sizes could not be checked" className="mt-2">
      {errorMessage(check.error)}
    </Notice>
  ) : unanswered.length > 0 ? (
    <Notice
      tone="danger"
      icon={<CircleAlert />}
      title={`The size of ${plural(unanswered.length, unanswered.every((item) => item.map !== null) ? "map" : "item")} could not be checked`}
      className="mt-2"
    >
      <ul>
        {unanswered.map((item) => (
          <li key={item.key} className="flex flex-wrap items-baseline gap-x-3">
            <span className="min-w-0">
              {item.name}: {item.error}
            </span>
            <Button variant="link" size="sm" aria-label={`Leave out ${item.name}`} onClick={() => leaveOut(item)}>
              Leave it out
            </Button>
          </li>
        ))}
      </ul>
      <p className="mt-1">Press Check size to ask again, or leave out what cannot be sized: the rest is not held up by it.</p>
    </Notice>
  ) : null;

  if (areas.length === 0 && pinned.length === 0 && getting.length === 0)
    return (
      <>
        {namesPart}
        {checking}
        {answers}
      </>
    );
  return (
    <div className="mt-4" data-testid="fetch-maps">
      <p className="text-small font-medium text-ink">Maps</p>
      <p className="mt-0.5 text-small text-ink-muted">
        The map of a country or area, at the detail Outpost suggests for it, and its hills and heights if you tick them. For another detail,
        or a box of your own, add it on Offline maps and tick it on the step before.
      </p>
      <Field
        label="Country or area"
        hint={`${plural(areas.length, "area")} to choose from. Type a name to find one.`}
        className="mt-3 max-w-sm"
      >
        {(ids) => <Input {...ids} type="search" autoComplete="off" value={typed} onChange={(event) => setTyped(event.target.value)} />}
      </Field>
      {listed.length > 0 ? (
        <ul className="mt-2 divide-y divide-border border-y border-border">
          {listed.flatMap((area) => {
            const rows = [];
            if (mapFor(area)) {
              const on = has(area.regionId, "map");
              const size = sizeOf(sizes, { regionId: area.regionId, part: "map" });
              rows.push(
                <CheckRow
                  key={`map-${area.regionId}`}
                  id={`fetch-map-${area.regionId}`}
                  checked={on}
                  onChange={(value) => toggleMap(area, value)}
                  title={area.name}
                  detail={`Map · ${mapDetailLabel(area.maxZoom)}`}
                  trailing={size !== null ? `About ${formatBytes(size)}` : on ? "Size not checked" : undefined}
                />,
              );
            }
            if (hillsRow(area)) {
              const on = has(area.regionId, "terrain");
              const size = sizeOf(sizes, { regionId: area.regionId, part: "terrain" });
              rows.push(
                <CheckRow
                  key={`hills-${area.regionId}`}
                  id={`fetch-hills-${area.regionId}`}
                  checked={on}
                  onChange={(value) => toggleHills(area, value)}
                  title={portableMapTitle(area.name, "terrain")}
                  detail={
                    hillsAlone(area)
                      ? "Shaded hills, contour lines and heights · its map is held here"
                      : mapFor(area)
                        ? "Shaded hills, contour lines and heights"
                        : "Shaded hills, contour lines and heights · its map is on the drive"
                  }
                  trailing={size !== null ? `About ${formatBytes(size)}` : on ? "Size not checked" : undefined}
                />,
              );
            }
            return rows;
          })}
        </ul>
      ) : null}
      {typed.trim() && found.length === 0 ? (
        <p className="mt-2 text-small text-ink-muted">No area by that name with a map, or hills and heights, still to get.</p>
      ) : matches.length > MOST_LISTED ? (
        <p className="mt-2 text-small text-ink-muted">
          {plural(matches.length - MOST_LISTED, "more area")} by that name. Type more of it to find one.
        </p>
      ) : null}

      {namesPart}
      {checking}
      {answers}
    </div>
  );
}
