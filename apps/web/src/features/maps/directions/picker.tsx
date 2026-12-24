/**
 * Choosing a point of a route on a phone: one field at the top of the screen, its rows under
 * it, the keyboard under them. A layer over the whole screen, mounted before it is needed and
 * shown and focused inside the press that opens it, so that iOS raises the keyboard once and
 * has nothing to pan: the field is the first thing on the screen. The list is the scroller,
 * with room at its foot for the keyboard, so the last row can always be brought above it.
 * No timers, and nothing resized.
 */
import type { MarkerDto, RoadDistanceUnit } from "@outpost/shared";
import { ArrowLeft, Crosshair, History, House, LocateFixed, MapPin, Star, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { searchRowFocus } from "@/components/ui/input";
import { Spinner } from "@/components/ui/misc";
import { errorMessage } from "@/lib/api";
import type { LatLon } from "@/lib/map/geo";
import { useDebounced } from "@/lib/use-debounced";
import { keepFieldFocus } from "@/lib/use-dismiss";
import { cn } from "@/lib/utils";
import { usePlaceSearch } from "../data";
import { buildSearchResults } from "../lib/search";
import { pointName, type RoutePointChoice } from "../road-route/words";
import { useBoxOf } from "./over-panel";
import { usePickerFrame } from "./picker-frame";
import { type RecentEnd, recentRows } from "./recent";
import type { Directions, PickerTarget } from "./use-directions";
import {
  distanceFrom,
  type HomeStart,
  homeDetail,
  keepShown,
  nearestFirst,
  pointLabel,
  rankFromStart,
  samePlace,
  type WhereIAm,
} from "./words";

const MAX_LISTED = 8;

/** How much of the foot of the screen the keyboard covers, from the visual viewport (0 where it cannot say). */
function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !viewport) return;
    const measure = () => setInset(Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)));
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
    };
  }, [active]);
  return inset;
}

interface Row {
  key: string;
  icon: ReactNode;
  title: string;
  detail?: string;
  distance?: string | null;
  choose: () => void;
  /** Choose on the map: in the primary colour, and large: the way to say where you are when the device cannot. */
  action?: boolean;
  /** Shown, but cannot be used here; `detail` says why. */
  disabled?: boolean;
  /** Listed after the recent ends, in the second list (before anything is typed). */
  after?: boolean;
}

const iconClass = "mt-0.5 size-5 shrink-0";

export function DirectionsPicker({
  directions,
  markers,
  home,
  getCenter,
  whereIAm,
  onWhereIAm,
  over = null,
}: {
  directions: Directions;
  markers: readonly MarkerDto[];
  home: HomeStart | null;
  getCenter: () => LatLon | null;
  /** Whether the device can say where it is on this page, and if not why. */
  whereIAm: WhereIAm;
  /** Takes where the device is for this point, once it is known. */
  onWhereIAm: (target: PickerTarget) => void;
  /** On a wide screen, the panel the picker lies over (over-panel.ts); else the whole screen. */
  over?: HTMLElement | null;
}) {
  const { picker, points, pickerText: text, setPickerText: setText, units } = directions;
  const open = picker !== null;
  const listId = useId();
  /** The row in hand, by its key: rows arriving later do not move it. Null: the first row, once something is typed. */
  const [activeKey, setActiveKey] = useState<string | null>(null);
  /** The order rows were shown in for the words typed: those already in sight keep their places as more arrive. */
  const shown = useRef<{ query: string; keys: string[] }>({ query: "", keys: [] });
  const inset = useKeyboardInset(open);
  const box = useBoxOf(over, open);
  const layerRef = useRef<HTMLDivElement>(null);
  usePickerFrame(layerRef, open, !over, () => directions.closePicker());
  /**
   * The words typed, as they are: the saved places for them are listed at once, so that the list in sight is always the
   * one for the words in the field (a row pressed straight after the last key is the row it says). Only the question to
   * the server for places found waits until typing pauses (`query`).
   */
  const typed = text.trim();
  const query = useDebounced(typed, 180);
  const label = picker ? (picker.adding ? `Stop ${picker.index}` : pointLabel(picker.index, points.length)) : "To";
  const forStart = picker !== null && picker.index === 0 && !picker.adding;
  // Distances are from the start. For the start itself they are from where the person last was (the map's view when
  // Directions opened, or the last point chosen on the map), failing that from the end; failing both, the middle of the map.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once per opening and query, so the list does not reshuffle
  const from = useMemo<LatLon | null>(() => {
    const start = forStart ? (directions.near ?? points.at(-1)) : points[0];
    return start ?? (open ? getCenter() : null);
  }, [open, query, points, forStart]);
  const search = usePlaceSearch(open ? query : "", from ?? undefined);

  /** The ends last chosen, under Where I am and Home until something is typed: saved places as they are now. */
  const recentEnds = directions.recent.ends;
  const recents = useMemo<RecentEnd[]>(
    () => (open && typed.length < 2 ? recentRows(recentEnds, { markers, home }) : []),
    [open, typed, recentEnds, markers, home],
  );
  const [removed, setRemoved] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: what was said last time is not said again on opening
  useEffect(() => setRemoved(""), [open]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the first row is in hand again whenever the words change
  useEffect(() => setActiveKey(null), [typed]);

  const rows = useMemo<Row[]>(() => {
    if (!picker) return [];
    const take = (point: RoutePointChoice & { markerId?: string }) => directions.choose(picker, point);
    const onMap: Row = {
      key: "on-map",
      icon: <Crosshair aria-hidden className={cn(iconClass, "text-primary")} />,
      title: "Choose on the map",
      detail: forStart && directions.near ? "Opens where you last looked at the map" : undefined,
      choose: () => directions.startChoosing(picker),
      action: true,
    };
    const here: Row[] = forStart
      ? [
          {
            key: "here",
            icon: (
              <LocateFixed aria-hidden className={cn(iconClass, whereIAm.state === "unavailable" ? "text-ink-faint" : "text-primary")} />
            ),
            title: whereIAm.state === "finding" ? "Finding where you are…" : "Where I am",
            detail: whereIAm.state === "unavailable" ? whereIAm.reason : "From this device's location",
            disabled: whereIAm.state !== "ready",
            choose: () => whereIAm.state === "ready" && onWhereIAm(picker),
          },
        ]
      : [];
    if (typed.length < 2) {
      const homeRow: Row[] =
        home && !markers.some((marker) => samePlace(marker, home))
          ? [
              {
                key: "home",
                icon: <House aria-hidden className={cn(iconClass, "text-ink-muted")} />,
                title: home.name,
                detail: homeDetail(home),
                distance: distanceFrom(from, home, units as RoadDistanceUnit),
                choose: () => take({ name: home.name, lat: home.lat, lon: home.lon, from: "place" }),
              },
            ]
          : [];
      // For the start, the saved places nearest where the person last was come first; for the end, favourites. A place
      // among the recent ends is listed there, not twice.
      const inRecent = new Set(recents.map((end) => end.markerId));
      const saved = (forStart ? nearestFirst(markers, from) : nearestFirst(markers, null))
        .filter((marker) => !inRecent.has(marker.id))
        .map(
          (marker): Row => ({
            key: `marker-${marker.id}`,
            icon: marker.isFavorite ? (
              <Star aria-hidden className={cn(iconClass, "text-lamp")} />
            ) : (
              <MapPin aria-hidden className={cn(iconClass, "text-ink-muted")} />
            ),
            title: marker.name,
            detail: marker.isFavorite ? "Saved place · favourite" : "Saved place",
            distance: distanceFrom(from, marker, units),
            choose: () => take({ name: marker.name, lat: marker.lat, lon: marker.lon, from: "place", markerId: marker.id }),
            after: true,
          }),
        );
      return [onMap, ...here, ...homeRow, ...saved];
    }
    const results = buildSearchResults({
      query: typed,
      coordinate: search.data && search.data.query === typed ? search.data.coordinate : null,
      otherReadings: search.data?.otherReadings,
      // Only the answer for these words: places found for the words before would be swapped out under the finger.
      places: search.data && search.data.query === typed ? search.data.places : [],
      markers: [...markers],
      tracks: [],
      center: from,
    }).filter((result) => result.position !== null);
    // For the end and the stops, saved places and places found are one list, nearest the start first (exact names first).
    const ranked = forStart ? results : rankFromStart(results, typed);
    // Places found arrive after the saved places: those already shown keep their places, the new ones go under them.
    const ordered = shown.current.query === typed ? keepShown(shown.current.keys, ranked) : ranked;
    shown.current = { query: typed, keys: ordered.map((result) => result.key) };
    const found = ordered.slice(0, MAX_LISTED).map(
      (result): Row => ({
        key: result.key,
        icon:
          result.kind === "marker" && result.marker.isFavorite ? (
            <Star aria-hidden className={cn(iconClass, "text-lamp")} />
          ) : result.kind === "coordinate" ? (
            <Crosshair aria-hidden className={cn(iconClass, "text-ink-muted")} />
          ) : (
            <MapPin aria-hidden className={cn(iconClass, "text-ink-muted")} />
          ),
        title: result.title,
        detail: result.detail,
        distance: result.position ? distanceFrom(from, result.position, units) : null,
        choose: () =>
          result.position &&
          take({
            name: result.kind === "coordinate" ? pointName(result.position) : result.title,
            lat: result.position.lat,
            lon: result.position.lon,
            from: result.kind === "marker" ? "place" : "search",
            ...(result.kind === "marker" ? { markerId: result.marker.id } : {}),
          }),
      }),
    );
    return [...found, onMap];
  }, [picker, typed, search.data, markers, home, from, units, directions, forStart, whereIAm, onWhereIAm, recents]);

  // Still looking while the words typed have not been asked about yet, as while their answer is on its way.
  const searching = typed.length >= 2 && (typed !== query || search.isFetching);
  const failed = typed.length >= 2 && !searching && search.isError && rows.length <= 1;
  const nothing = typed.length >= 2 && !searching && !search.isError && rows.length <= 1;

  const at = activeKey === null ? -1 : rows.findIndex((row) => row.key === activeKey);
  const active = Math.max(0, at);
  /** A row is in hand: the first once something is typed, or the one the arrows moved to. */
  const highlighted = typed.length >= 2 || at >= 0;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      directions.closePicker();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      if (rows.length > 0) setActiveKey(rows[(active + step + rows.length) % rows.length]!.key);
    } else if (event.key === "Enter") {
      event.preventDefault();
      // Return chooses the row in hand: the first, until the arrows move it.
      // The row in hand as Return is pressed, wherever later rows have come in.
      if (highlighted) rows[active]?.choose();
    }
  };

  const option = (row: Row, index: number) => (
    // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the field; the list is driven through aria-activedescendant
    // biome-ignore lint/a11y/useKeyWithClickEvents: arrow keys and Enter are handled by the field
    <div
      key={row.key}
      id={`${listId}-${index}`}
      role="option"
      aria-selected={index === active && highlighted}
      aria-disabled={row.disabled || undefined}
      onClick={row.disabled ? undefined : row.choose}
      className={cn(
        "flex min-h-14 items-center gap-3 px-4 py-2",
        row.disabled ? "cursor-default" : "cursor-pointer hover:bg-surface active:bg-surface-strong",
        index === active && highlighted && "bg-surface-strong",
        // Choose on the map, before anything is typed, is the large first row: the answer to "where am I" at http.
        row.action && (typed.length < 2 && forStart ? "min-h-16 bg-surface" : "min-h-12"),
      )}
    >
      {row.icon}
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block text-body break-words",
            row.action ? "font-semibold text-primary" : row.disabled ? "font-semibold text-ink-muted" : "font-semibold text-ink",
          )}
        >
          {row.title}
        </span>
        {row.detail ? (
          <span className={cn("block text-small text-ink-muted", row.disabled ? "break-words" : "truncate")}>{row.detail}</span>
        ) : null}
      </span>
      {row.distance ? <span className="tabular shrink-0 text-small text-ink-muted">{row.distance}</span> : null}
    </div>
  );

  const layer = (
    <div
      hidden={!open}
      ref={layerRef}
      role="dialog"
      aria-modal={over ? undefined : "true"}
      aria-label={label === "To" ? "Where to?" : label === "From" ? "Where from?" : `${label}: where?`}
      style={box}
      className={cn("fixed z-(--z-dialog) flex flex-col bg-page", box ? "border-r border-border shadow-float" : "inset-0")}
    >
      <div className="shrink-0 bg-spine pt-[env(safe-area-inset-top)] pr-[max(0.5rem,env(safe-area-inset-right))] pl-[max(0.25rem,env(safe-area-inset-left))]">
        <div className="flex min-h-[60px] items-center gap-1 py-1">
          <button
            type="button"
            aria-label="Back"
            onClick={() => directions.closePicker()}
            className="grid size-[44px] shrink-0 place-content-center rounded-control text-spine-ink hover:bg-spine-active focus-visible:outline-spine-ink"
          >
            <ArrowLeft aria-hidden className="size-5" strokeWidth={1.8} />
          </button>
          <div className={cn("flex h-11 min-w-0 flex-1 items-center gap-2 rounded-control bg-page pr-1 pl-3", searchRowFocus)}>
            <span aria-hidden className="shrink-0 text-small font-semibold text-ink-muted">
              {label}
            </span>
            <span aria-hidden className="h-5 w-px shrink-0 bg-border" />
            <input
              ref={directions.inputRef}
              type="search"
              role="combobox"
              aria-label={`${label}: place, coordinates or grid reference`}
              aria-expanded={open}
              aria-controls={rows.some((row) => row.after) ? `${listId} ${listId}-saved` : listId}
              aria-autocomplete="list"
              aria-activedescendant={rows[active] && highlighted ? `${listId}-${active}` : undefined}
              placeholder={forStart ? "Postcode, place or grid ref" : "Place, postcode or grid ref"}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={onKeyDown}
              autoComplete="off"
              autoCapitalize="words"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              className="h-full min-w-0 flex-1 bg-transparent text-body text-ink placeholder:text-ink-faint focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {searching ? <Spinner delay label="Searching" className="shrink-0" /> : null}
            {text ? (
              <button
                type="button"
                aria-label="Clear"
                {...keepFieldFocus}
                onClick={() => setText("")}
                className="-mr-1 grid size-11 shrink-0 place-content-center rounded-control text-ink-muted hover:bg-surface-strong hover:text-ink"
              >
                <X aria-hidden className="size-4" />
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div
        className="scroll-quiet min-h-0 flex-1 overflow-y-auto overscroll-contain"
        // The keyboard's height at the foot, so the last row can be brought above it.
        style={{ paddingBottom: `calc(${inset}px + env(safe-area-inset-bottom))` }}
        {...keepFieldFocus}
      >
        {failed ? (
          <div className="grid justify-items-start gap-2 border-b border-border px-4 py-3" role="alert">
            <p className="text-small text-danger">{errorMessage(search.error)}</p>
            <Button size="sm" onClick={() => void search.refetch()}>
              Try again
            </Button>
          </div>
        ) : nothing ? (
          <p className="border-b border-border px-4 py-3 text-small text-ink-muted" role="status">
            Nothing found called that. Try a saved place, a town or postcode with place names installed, a grid reference such as TQ 30 80,
            coordinates such as 51.30, -0.33, or a locator such as IO91wv.
          </p>
        ) : null}
        <div
          id={listId}
          role="listbox"
          aria-label={`Places for ${label.toLowerCase()}`}
          className="divide-y divide-border border-b border-border"
        >
          {rows.map((row, index) => (row.after ? null : option(row, index)))}
        </div>
        {recents.length > 0 ? (
          <section aria-labelledby={`${listId}-recent`} className="border-b border-border">
            <h2 id={`${listId}-recent`} className="px-4 pt-3 pb-1 text-small font-semibold text-ink-muted">
              Recent
            </h2>
            <ul className="divide-y divide-border">
              {recents.map((end) => (
                <li key={end.key} className="flex items-center">
                  <button
                    type="button"
                    onClick={() =>
                      picker &&
                      directions.choose(picker, {
                        name: end.name,
                        lat: end.lat,
                        lon: end.lon,
                        from: end.from,
                        ...(end.markerId ? { markerId: end.markerId } : {}),
                      })
                    }
                    className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 pl-4 text-left hover:bg-surface focus-visible:-outline-offset-2 active:bg-surface-strong"
                  >
                    <History aria-hidden className={cn(iconClass, "text-ink-muted")} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-body font-semibold break-words text-ink">{end.name}</span>
                      {/* The distance on this line, not beside the name: the row has the button to remove it at its end. */}
                      <span className="tabular block text-small break-words text-ink-muted">
                        {[end.markerId ? "Saved place" : "Chosen before", from ? distanceFrom(from, end, units) : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove “${end.name}” from recent`}
                    onClick={() => {
                      directions.recent.forget(end.key);
                      // The row and its button go: the keyboard stays in the field, not dropped on the page.
                      directions.inputRef.current?.focus({ preventScroll: true });
                      setRemoved(`“${end.name}” removed from recent.`);
                    }}
                    className="mx-1 grid size-11 shrink-0 place-content-center rounded-control text-ink-muted hover:bg-surface-strong hover:text-ink"
                  >
                    <X aria-hidden className="size-5" />
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => {
                directions.recent.clear();
                setRemoved("Recent places cleared.");
                directions.inputRef.current?.focus({ preventScroll: true });
              }}
              className="mx-2 my-1 inline-flex min-h-11 items-center rounded-control px-2 text-small font-semibold text-primary hover:bg-surface"
            >
              Clear recent
            </button>
          </section>
        ) : null}
        {rows.some((row) => row.after) ? (
          <div
            id={`${listId}-saved`}
            role="listbox"
            aria-label={`Saved places for ${label.toLowerCase()}`}
            className="divide-y divide-border border-b border-border"
          >
            {rows.map((row, index) => (row.after ? option(row, index) : null))}
          </div>
        ) : null}
        <p className="sr-only" role="status">
          {removed}
        </p>
      </div>
    </div>
  );
  return createPortal(layer, document.body);
}
