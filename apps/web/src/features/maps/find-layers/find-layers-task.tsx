/**
 * Find in layers, as a task on a phone: the field is in the bar with its rows under it, nearest
 * home (or the middle of the map) first; the chosen record's card has the sheet. A wide screen
 * keeps the field in its Layers tab.
 */
import type { LayerSearchHit, ReferenceLayerId } from "@outpost/shared";
import { type ReactNode, useEffect, useRef } from "react";
import { Link } from "react-router";
import { useLayerSearch } from "@/features/layers/data";
import { ProvenanceMark } from "@/features/layers/marks";
import { errorMessage } from "@/lib/api";
import { formatDistance, type LatLon } from "@/lib/map/geo";
import { cn } from "@/lib/utils";
import { useBackLayer } from "../back/use-back";
import { sheetPad, TaskSheet } from "../task/frame";
import { SuggestBar, SuggestNote, SuggestRow } from "../task/suggest-bar";
import type { FindInLayers } from "./use-find-in-layers";

export function FindLayersBar({
  find,
  installed,
  colours,
  near,
  nearHome,
  onOpen,
  onClose,
  cardOpen = false,
}: {
  find: FindInLayers;
  /** The layers held on this device: all of them are searched. */
  installed: ReferenceLayerId[];
  colours: Record<ReferenceLayerId, string>;
  /** Where the rows are measured from: home, else the middle of the map. */
  near: LatLon | null;
  nearHome: boolean;
  onOpen: (hit: LayerSearchHit) => void;
  onClose: () => void;
  /** A found record's card has the sheet: once it is closed (Back, or its close button), the rows come back. */
  cardOpen?: boolean;
}) {
  useBackLayer("task:find-layers", onClose);
  // The words stayed in the bar when the card was closed, but their rows did not, and a second result could be looked
  // at only by typing again (outpost-x0q9).
  const wasOpen = useRef(cardOpen);
  const { reopen } = find;
  useEffect(() => {
    if (wasOpen.current && !cardOpen) reopen();
    wasOpen.current = cardOpen;
  }, [cardOpen, reopen]);
  // Where the rows of these words were scrolled to, so that a card closed gives them back where they were, not at the
  // top (outpost-x0q9). Other words are another list, from the top.
  const scrolled = useRef({ text: "", top: 0 });
  const found = useLayerSearch(find.active ? find.text : "", { layers: installed }, near);
  const typed = find.text.trim().length >= 2;
  const hits = found.data?.hits ?? [];
  // The rows of the words before are kept while the newer answer is on its way, dimmed and not to be pressed.
  const stale = found.isFetching && found.isPlaceholderData;
  let rows: ReactNode | null = null;
  if (typed && find.rowsOpen) {
    rows = found.isError ? (
      <SuggestNote tone="danger">The search could not be made. {errorMessage(found.error)}</SuggestNote>
    ) : found.isPending || (stale && hits.length === 0) ? (
      <SuggestNote>Looking in the layers…</SuggestNote>
    ) : hits.length === 0 ? (
      <SuggestNote>Nothing by that name in the layers held here.</SuggestNote>
    ) : (
      <>
        {stale ? <SuggestNote>Looking in the layers…</SuggestNote> : null}
        <ul
          className={cn("divide-y divide-border", stale && "pointer-events-none opacity-50")}
          aria-busy={stale || undefined}
          inert={stale || undefined}
          aria-label={near ? `Found in the layers, nearest ${nearHome ? "home" : "the middle of the map"} first` : "Found in the layers"}
        >
          {hits.map((hit) => (
            <SuggestRow
              key={hit.id}
              mark={<ProvenanceMark provenance={hit.provenance} colour={colours[hit.layer]} />}
              title={hit.name || hit.kindLabel}
              detail={[hit.name ? hit.kindLabel : null, hit.place ? `near ${hit.place}` : null].filter(Boolean).join(" · ") || undefined}
              end={
                typeof hit.distanceMeters === "number" ? (
                  <>
                    {formatDistance(hit.distanceMeters)}
                    <span className="sr-only">{nearHome ? " from home" : " from the middle of the map"}</span>
                  </>
                ) : undefined
              }
              onChoose={() => {
                find.chosen();
                onOpen(hit);
              }}
            />
          ))}
        </ul>
      </>
    );
  }
  return (
    <SuggestBar
      label="Find in layers"
      placeholder="Find in layers: a name or a kind"
      value={find.text}
      onChange={find.setText}
      closeLabel="Stop finding in layers"
      maxLength={200}
      onClose={onClose}
      rows={rows}
      rowsScrollTop={scrolled.current.text === find.text ? scrolled.current.top : 0}
      onRowsScroll={(top) => {
        scrolled.current = { text: find.text, top };
      }}
    />
  );
}

export function FindLayersSheet({
  card,
  held,
  ready,
  nearHome,
  searching = false,
}: {
  /** The chosen record's card, once one is chosen. */
  card: ReactNode | null;
  /** Whether any layer is held on this device. */
  held: boolean;
  ready: boolean;
  nearHome: boolean;
  /** Rows for what was typed are under the bar: the words that ask for something to be typed give way (outpost-6dsx). */
  searching?: boolean;
}) {
  if (card) {
    return <FoundCard card={card} />;
  }
  return (
    <TaskSheet label="Find in layers" low>
      <div className={cn("scroll-quiet grid min-h-0 gap-2 overflow-y-auto", sheetPad)}>
        {!ready ? (
          <p className="text-small text-ink-muted" role="status">
            Reading what is held…
          </p>
        ) : held && searching ? (
          <p className="text-small text-ink-muted">Choose a row above to see its record on the map.</p>
        ) : held ? (
          <p className="text-small text-ink-muted">
            Type a name or a kind in the bar (a hospital, a pharmacy, a shelter, an airport): what is held on this device is found, nearest{" "}
            {nearHome ? "home" : "the middle of the map"} first. Nothing is asked of the internet.
          </p>
        ) : (
          <>
            <p className="text-body font-semibold text-ink">No layer data on this device yet</p>
            <p className="text-small text-ink-muted">
              Hospitals, shelters, food and supplies and more for a country, and borders and airports for the world, are added on{" "}
              <Link to="/maps/data?get=places" className="font-medium text-primary underline underline-offset-2">
                Offline maps
              </Link>
              .
            </p>
          </>
        )}
      </div>
    </TaskSheet>
  );
}

/** The chosen record's card in the sheet; its heading takes the keyboard as it comes, as a step's heading does. */
function FoundCard({ card }: { card: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The record is read as the card opens: its heading is looked for on each frame until it is there (a second at most).
    let frame = 0;
    let tries = 0;
    const look = () => {
      const heading = box.current?.querySelector<HTMLElement>("h2, h3");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      } else if (tries++ < 60) frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <TaskSheet
      label="Found in layers"
      low
      // The card fills the sheet edge to edge; its folded sections are a finger's height, as its buttons are.
      className="[&_.outpost-map-card]:max-w-none [&_.outpost-map-card]:border-0 [&_.outpost-map-card]:shadow-none [&_summary]:min-h-11 [&_summary]:py-2.5"
    >
      <div ref={box} className="contents">
        {card}
      </div>
    </TaskSheet>
  );
}
