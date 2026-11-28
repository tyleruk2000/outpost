/**
 * Find in layers, as a task on a phone: the field is in the bar with its rows under it, nearest
 * home (or the middle of the map) first; the chosen record's card has the sheet. A wide screen
 * keeps the field in its Layers tab.
 */
import type { LayerSearchHit, ReferenceLayerId } from "@outpost/shared";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useLayerSearch } from "@/features/layers/data";
import { ProvenanceMark } from "@/features/layers/marks";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { formatDistance, type LatLon } from "../lib/geo";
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
}) {
  const found = useLayerSearch(find.active ? find.text : "", { layers: installed }, near);
  const typed = find.text.trim().length >= 2;
  const hits = found.data?.hits ?? [];
  let rows: ReactNode | null = null;
  if (typed && find.rowsOpen) {
    rows = found.isError ? (
      <SuggestNote tone="danger">The search could not be made. {errorMessage(found.error)}</SuggestNote>
    ) : found.isPending ? (
      <SuggestNote>Looking in the layers…</SuggestNote>
    ) : hits.length === 0 ? (
      <SuggestNote>Nothing by that name in the layers held here.</SuggestNote>
    ) : (
      <ul
        className="divide-y divide-border"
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
    );
  }
  return (
    <SuggestBar
      label="Find in layers"
      placeholder="Find in layers: a name or a kind"
      value={find.text}
      onChange={find.setText}
      closeLabel="Stop finding in layers"
      onClose={onClose}
      rows={rows}
    />
  );
}

export function FindLayersSheet({
  card,
  held,
  ready,
  nearHome,
}: {
  /** The chosen record's card, once one is chosen. */
  card: ReactNode | null;
  /** Whether any layer is held on this device. */
  held: boolean;
  ready: boolean;
  nearHome: boolean;
}) {
  if (card) {
    return (
      <TaskSheet
        label="Found in layers"
        low
        // The card fills the sheet edge to edge; its folded sections are a finger's height, as its buttons are.
        className="[&_.outpost-map-card]:max-w-none [&_.outpost-map-card]:border-0 [&_.outpost-map-card]:shadow-none [&_summary]:min-h-11 [&_summary]:py-2.5"
      >
        {card}
      </TaskSheet>
    );
  }
  return (
    <TaskSheet label="Find in layers" low>
      <div className={cn("scroll-quiet grid min-h-0 gap-2 overflow-y-auto", sheetPad)}>
        {!ready ? (
          <p className="text-small text-ink-muted" role="status">
            Reading what is held…
          </p>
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
                Map data
              </Link>
              .
            </p>
          </>
        )}
      </div>
    </TaskSheet>
  );
}
