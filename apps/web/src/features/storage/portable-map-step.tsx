/**
 * Maps in "Also get for this drive": the map of a ready-made area, and its hills and heights, cut from the map
 * source straight onto the drive while it is written. An area is found by typing its name (there are a couple of
 * hundred), ticked, and its size asked of the map source on a press of Check size: nothing is asked of anyone before
 * that, and nothing is downloaded before the drive is written.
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
 * The areas whose map can be got and whose name, or a word of it, starts with what was typed: without its accents
 * or capitals, those whose name starts with it first.
 */
export function areasMatching(areas: PortableFetchableMap[], typed: string): PortableFetchableMap[] {
  const query = plain(typed);
  if (!query) return [];
  const starts: PortableFetchableMap[] = [];
  const within: PortableFetchableMap[] = [];
  for (const area of areas) {
    if (!area.parts.includes("map")) continue;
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

  // An area is offered for its map: one already on the drive is listed with what the drive holds.
  const areas = offered.groups
    .flatMap((group) => group.areas)
    .filter((area) => area.parts.includes("map") && !onDrive.has(mapChoiceKey({ regionId: area.regionId, part: "map" })));
  const byId = new Map(offered.groups.flatMap((group) => group.areas).map((area) => [area.regionId, area]));
  const has = (regionId: string, part: PortableMapChoice["part"]) =>
    maps.some((choice) => choice.regionId === regionId && choice.part === part);
  /** Whether hills and heights can be got for an area: a source is set, home does not hold them, nor does the drive. */
  const hillsFor = (regionId: string) =>
    Boolean(byId.get(regionId)?.parts.includes("terrain")) && !onDrive.has(mapChoiceKey({ regionId, part: "terrain" }));

  const ticked = areas.filter((area) => has(area.regionId, "map"));
  const found = areasMatching(areas, typed);
  const matches = found.filter((area) => !has(area.regionId, "map"));
  const listed = [...ticked, ...matches.slice(0, MOST_LISTED)];
  // Hills and heights go with the maps ticked, those kept on the drive among them.
  const withMap = [...new Set(maps.filter((choice) => choice.part === "map").map((choice) => choice.regionId))].filter(hillsFor);
  const hills = withMap.length > 0 && withMap.every((regionId) => has(regionId, "terrain"));

  const toggleMap = (area: PortableFetchableMap, on: boolean) => {
    const rest = maps.filter((choice) => choice.regionId !== area.regionId || onDrive.has(mapChoiceKey(choice)));
    if (!on) return onChange(rest);
    const added: PortableMapChoice[] = [{ regionId: area.regionId, part: "map" }];
    if (hills && hillsFor(area.regionId)) added.push({ regionId: area.regionId, part: "terrain" });
    onChange([...rest, ...added]);
  };
  const toggleHills = (on: boolean) => {
    const rest = maps.filter((choice) => choice.part !== "terrain" || onDrive.has(mapChoiceKey(choice)));
    if (!on) return onChange(rest);
    // Each beside its map, so that the list reads area by area.
    onChange(
      rest.flatMap((choice) => (choice.part === "map" && hillsFor(choice.regionId) ? [choice, { ...choice, part: "terrain" }] : [choice])),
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
      .map((item) => ({ key: mapChoiceKey(item), name: nameOf(item), error: item.error, map: true })),
    ...(check.data?.names ?? [])
      .filter((item) => item.error && namesUnsized.some((choice) => choice.dataset === item.dataset))
      .map((item) => ({
        key: namesChoiceKey(item),
        name: portableNamesTitle(listOf(item.dataset)?.name ?? item.dataset),
        error: item.error,
        map: false,
      })),
  ];
  const hillsToGet = getting.filter((choice) => choice.part === "terrain");
  const hillsBytes = hillsToGet.reduce((sum, choice) => sum + (sizeOf(sizes, choice) ?? 0), 0);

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
      title={`The size of ${plural(unanswered.length, unanswered.every((item) => item.map) ? "map" : "item")} could not be checked`}
      className="mt-2"
    >
      <ul>
        {unanswered.map((item) => (
          <li key={item.key}>
            {item.name}: {item.error}
          </li>
        ))}
      </ul>
      <p className="mt-1">Press Check size to ask again, or untick what cannot be sized.</p>
    </Notice>
  ) : null;

  if (areas.length === 0 && getting.length === 0)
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
        The map of a country or area, at the detail Outpost suggests for it. For another detail, or a box of your own, add it on Offline
        maps and tick it on the step before.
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
          {listed.map((area) => {
            const on = has(area.regionId, "map");
            const size = sizeOf(sizes, { regionId: area.regionId, part: "map" });
            return (
              <CheckRow
                key={area.regionId}
                id={`fetch-map-${area.regionId}`}
                checked={on}
                onChange={(value) => toggleMap(area, value)}
                title={area.name}
                detail={`Map · ${mapDetailLabel(area.maxZoom)}`}
                trailing={size !== null ? `About ${formatBytes(size)}` : on ? "Size not checked" : undefined}
              />
            );
          })}
        </ul>
      ) : null}
      {typed.trim() && found.length === 0 ? (
        <p className="mt-2 text-small text-ink-muted">No area by that name whose map is not here already.</p>
      ) : matches.length > MOST_LISTED ? (
        <p className="mt-2 text-small text-ink-muted">
          {plural(matches.length - MOST_LISTED, "more area")} by that name. Type more of it to find one.
        </p>
      ) : null}

      {withMap.length > 0 ? (
        <ul className="mt-2">
          <CheckRow
            id="fetch-map-hills"
            checked={hills}
            onChange={toggleHills}
            title="Hills and heights for these maps"
            detail="Shaded hills, contour lines and heights"
            trailing={
              hillsToGet.length === 0
                ? undefined
                : hillsToGet.some((choice) => sizeOf(sizes, choice) === null)
                  ? "Size not checked"
                  : `About ${formatBytes(hillsBytes)}`
            }
          />
        </ul>
      ) : null}

      {namesPart}
      {checking}
      {answers}
    </div>
  );
}
