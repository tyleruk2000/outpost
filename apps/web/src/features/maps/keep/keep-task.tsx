/**
 * "Keep a map of…", as a task on a phone: Keep a map's first step with its field in the bar
 * (a country, a region or a town, found on this device) and its rows under it; the sheet holds
 * the other ways to say where (where the map is now, home, an area drawn on the map, the whole
 * world, a file), and once a place is chosen, the rest of Keep a map's steps. A wide screen,
 * and the Map data screen, keep the Keep a map dialog.
 */
import type { MapDataWhereResult } from "@outpost/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, FileUp, Globe, House, LocateFixed, SquareDashedMousePointer } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { ErrorState } from "@/components/page";
import { Skeleton } from "@/components/ui/misc";
import { useHomeCountry } from "@/features/frequencies/home-country";
import { errorMessage } from "@/lib/api";
import type { LatLon } from "@/lib/map/geo";
import { cn } from "@/lib/utils";
import { useBackLayer } from "../back/use-back";
import { AddMapDataSteps, chosenOf, WORLD, whereIs } from "../data-page/add-map-data";
import { mapDataKeys, useMapData } from "../data-page/use-map-data";
import { TaskSheet } from "../task/frame";
import { SuggestBar, SuggestNote, SuggestRow } from "../task/suggest-bar";
import { TaskBar } from "../task/task-bar";
import type { KeepMap } from "./use-keep-map";

function useSettled(text: string) {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text), 150);
    return () => window.clearTimeout(timer);
  }, [text]);
  return settled;
}

/** The rows for one place found: a town gives the part of its country it is in and the whole country. */
export function keepRows(result: MapDataWhereResult): Array<{ key: string; title: string; detail: string; part: boolean }> {
  if (result.type === "town") {
    const whole = {
      key: `${result.name}-all`,
      title: `All of ${result.countryName}`,
      detail: `${result.name} is in ${result.countryName}`,
      part: false,
    };
    return result.part
      ? [
          {
            key: `${result.name}-part`,
            title: result.part.name,
            detail: `${result.name} is in ${result.part.name}, ${result.countryName}`,
            part: true,
          },
          whole,
        ]
      : [whole];
  }
  return [
    {
      key: `${result.type}-${result.part?.regionId ?? result.country}`,
      title: result.name,
      detail: result.type === "part" ? `Part of ${result.countryName}` : "A country",
      part: result.type === "part",
    },
  ];
}

export function KeepBar({ keep, onClose }: { keep: KeepMap; onClose: () => void }) {
  useBackLayer("task:keep", onClose);
  const typed = useSettled(keep.text.trim());
  const found = useQuery({
    queryKey: [...mapDataKeys.all, "where", typed],
    queryFn: () => whereIs(`q=${encodeURIComponent(typed)}`),
    enabled: keep.active && !keep.chosen && typed.length >= 2,
    placeholderData: keepPreviousData,
  });
  if (keep.chosen) {
    const name = keep.chosen.places?.[0]?.name ?? (keep.chosen.world ? "the whole world" : "a place");
    return <TaskBar title={`Keep a map of ${name}`} closeLabel="Stop keeping a map" onClose={onClose} />;
  }
  const results = typed.length >= 2 ? (found.data?.results ?? []) : [];
  // The places of the words before are kept while the newer answer is on its way (or the words are still being
  // typed), dimmed and not to be pressed.
  const stale = typed !== keep.text.trim() || (found.isFetching && found.isPlaceholderData);
  let rows: ReactNode | null = null;
  if (keep.text.trim().length >= 2) {
    rows = found.isError ? (
      <SuggestNote tone="danger">{errorMessage(found.error)}</SuggestNote>
    ) : results.length === 0 ? (
      found.isFetching || typed !== keep.text.trim() ? (
        <SuggestNote>Looking…</SuggestNote>
      ) : (
        <SuggestNote>Nothing is called that. Try a country's name in English.</SuggestNote>
      )
    ) : (
      <>
        {stale ? <SuggestNote>Looking…</SuggestNote> : null}
        <ul
          aria-label="Places found"
          aria-busy={stale || undefined}
          inert={stale || undefined}
          className={cn("divide-y divide-border", stale && "pointer-events-none opacity-50")}
        >
          {results.flatMap((result) =>
            keepRows(result).map((row) => (
              <SuggestRow
                key={row.key}
                mark={<Globe aria-hidden className="size-5 shrink-0 text-ink-muted" />}
                title={row.title}
                detail={row.detail}
                onChoose={() => keep.choose({ places: [chosenOf(result, row.part)] })}
              />
            )),
          )}
        </ul>
      </>
    );
  }
  return (
    <SuggestBar
      title="Keep a map of…"
      label="Keep a map of… a country, region or town"
      placeholder="Keep a map of… France, Bavaria"
      value={keep.text}
      onChange={keep.setText}
      closeLabel="Stop keeping a map"
      maxLength={120}
      onClose={onClose}
      rows={rows}
    />
  );
}

/** A choice that cannot be made yet, or at all, saying why: in the list where it would be. */
function Waiting({ icon, words }: { icon: ReactNode; words: string }) {
  return (
    <li className="flex min-h-14 items-center gap-3 px-4 py-2 text-small text-ink-muted" role="status">
      <span className="shrink-0 [&_svg]:size-5">{icon}</span>
      {words}
    </li>
  );
}

function Choice({ icon, title, note, onChoose }: { icon: ReactNode; title: string; note?: string; onChoose: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onChoose}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span className="shrink-0 text-ink-muted [&_svg]:size-5">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-ink">{title}</span>
          {note ? <span className="block text-small text-ink-muted">{note}</span> : null}
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-muted" />
      </button>
    </li>
  );
}

export function KeepSheet({
  keep,
  centre,
  onDraw,
  onImport,
}: {
  keep: KeepMap;
  /** The middle of the map as the task was taken up: "Where the map is now". */
  centre: LatLon | null;
  /** Draws an area on the map: the task gives way to it. */
  onDraw: () => void;
  /** Imports a file, on Offline maps. */
  onImport: () => void;
}) {
  const data = useMapData();
  const home = useHomeCountry();
  const at = useMemo(() => centre, [centre]);
  const here = useQuery({
    queryKey: [...mapDataKeys.all, "where", "view", at?.lat.toFixed(3), at?.lon.toFixed(3)],
    queryFn: () => whereIs(`lat=${at!.lat.toFixed(4)}&lon=${at!.lon.toFixed(4)}`),
    enabled: at !== null && !keep.chosen,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const homeAt = useQuery({
    queryKey: [...mapDataKeys.all, "where", "countries", home?.code],
    queryFn: () => whereIs(`countries=${home!.code}`),
    enabled: home !== null && !keep.chosen,
    staleTime: Number.POSITIVE_INFINITY,
  });

  if (keep.chosen) {
    return (
      <TaskSheet label="Keep a map" full>
        {data.isPending ? (
          <div className="grid gap-3 p-4" aria-busy>
            <p className="text-small text-ink-muted" role="status">
              Reading what is held here…
            </p>
            <Skeleton className="h-8" />
            <Skeleton className="h-32" />
          </div>
        ) : data.isError ? (
          <div className="p-4">
            <ErrorState error={data.error} onRetry={() => data.refetch()} />
          </div>
        ) : (
          // The steps' own body scrolls and their buttons stand at the foot, as in the dialog.
          <div className="flex min-h-0 flex-1 flex-col pb-[env(safe-area-inset-bottom)]">
            <AddMapDataSteps data={data.data} start={keep.chosen} onClose={keep.stop} onImport={onImport} onAnotherPlace={keep.back} />
          </div>
        )}
      </TaskSheet>
    );
  }
  const nowAt = here.data?.results[0] ?? null;
  const homeResult = homeAt.data?.results[0] ?? null;
  return (
    <TaskSheet label="Keep a map of…">
      <div className={cn("scroll-quiet min-h-0 overflow-y-auto pt-1 pb-[max(1rem,env(safe-area-inset-bottom))]")}>
        <ul aria-label="Or keep a map of" className="divide-y divide-border">
          {nowAt ? (
            <Choice
              icon={<LocateFixed />}
              title={`Where the map is now: ${nowAt.countryName}`}
              onChoose={() => keep.choose({ places: [chosenOf(nowAt, false)] })}
            />
          ) : at ? (
            // Not left out without a word while the country is looked for, or when there is none there.
            <Waiting
              icon={<LocateFixed />}
              words={
                here.isPending
                  ? "Where the map is now: finding the country…"
                  : here.isError
                    ? "Where the map is now: the country could not be found"
                    : "Where the map is now: no country there"
              }
            />
          ) : null}
          {home && homeResult ? (
            <Choice icon={<House />} title={`Home: ${home.name}`} onChoose={() => keep.choose({ places: [chosenOf(homeResult, false)] })} />
          ) : home ? (
            <Waiting
              icon={<House />}
              words={homeAt.isPending ? `Home: finding ${home.name}…` : `Home: ${home.name} could not be found here`}
            />
          ) : null}
          <Choice
            icon={<SquareDashedMousePointer />}
            title="Draw an area on the map"
            note="A valley, an island, the way you are going"
            onChoose={onDraw}
          />
          <Choice
            icon={<Globe />}
            title="The whole world"
            note="Countries, cities and main roads everywhere, at less detail; borders and airports"
            onChoose={() => keep.choose({ places: [WORLD] })}
          />
          <Choice
            icon={<FileUp />}
            title="Import a file"
            note="GeoJSON, KML, GPX or a CSV of places, on Offline maps"
            onChoose={onImport}
          />
        </ul>
        <p className="px-4 pt-3 text-small text-ink-muted">
          Or type a country, a region or a town in the bar. It is found on this device: nothing is looked up elsewhere.
        </p>
      </div>
    </TaskSheet>
  );
}
