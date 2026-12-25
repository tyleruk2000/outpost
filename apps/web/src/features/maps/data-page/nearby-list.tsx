/**
 * A place's nearby places, kind by kind, in its opened row: every kind the place can have, held or not, grouped by
 * where it comes from as Keep a map groups them. A kind is "Held" only where a set for the whole place holds it: then
 * it says how many places, about what they take, the day they are from and where they are kept, with Remove…. Where
 * only parts of a country hold it the line says which ("Held for Ohio and Kentucky"); each part, each drawn area asked
 * of an Overpass server and each file imported that holds it is listed under the line with its own facts and its own
 * Remove…, which takes the kind from that set alone. A kind not held for the whole place has Add, which opens Add a
 * place for the place with Nearby places and that kind ticked; a kind given only for a drawn area (flood zones) says so,
 * with the way to draw one. More of a kind from another source for a drawn area (the Food Standards Agency's shops, for
 * food and supplies) is said under that kind's line, never as a kind of its own. A kind is taken out of a set that holds
 * several on its own; a set of one kind is removed whole. Both ask first.
 */
import { formatBytes, type MapDataPlace } from "@outpost/shared";
import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Joined } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useRemovePack, useRemovePackLayer } from "@/features/layers/data";
import { errorMessage } from "@/lib/api";
import { cn, plural } from "@/lib/utils";
import {
  DRAW_AN_AREA,
  type HeldIn,
  type HeldInPart,
  heldWords,
  holdsAny,
  type KindLine,
  kindLinesFor,
  type NearbyKind,
  partlyName,
  SOURCE_FILE,
} from "./nearby-kinds";
import { touchSize } from "./pattern";
import { dayText } from "./words";

const lower = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);

/** How long a line arrived at from the map's Layers stays lit. */
export const MARK_FOR_MS = 4000;

/** A line's own key in the list: its source and its kind. */
export const lineKey = (line: KindLine) => `${line.kind.provider}:${line.kind.id}`;

/** "1,204 places · 3.1 MB · from 21 Nov 2026 · Internal storage": what is known of a kind held in these sets. */
export function heldFacts(held: HeldIn[]): string[] {
  const records = held.every((each) => each.records !== null) ? held.reduce((sum, each) => sum + (each.records ?? 0), 0) : null;
  const bytes = held.every((each) => each.sizeBytes !== null) ? held.reduce((sum, each) => sum + (each.sizeBytes ?? 0), 0) : null;
  const days = [...new Set(held.map((each) => dayText(each.item.dataDate)).filter((day): day is string => day !== null))];
  const where = [...new Set(held.map((each) => each.item.locationName).filter((name): name is string => Boolean(name)))];
  return [
    records === null ? null : records === 0 ? "No places of this kind in its source" : plural(records, "place"),
    bytes === null || bytes === 0 ? null : formatBytes(bytes),
    days.length > 0 ? `from ${days.join(" and ")}` : null,
    ...where,
  ].filter((fact): fact is string => fact !== null);
}

/** What goes: the kind of the whole place (`line.held`), or of one part, drawn area or file (`part`). */
export interface Removing {
  line: KindLine;
  part: HeldInPart | null;
}

/** Who a set of a source other than the source file is downloaded from again, by its source's first words. */
const publisherOf = (source: string) => source.replace(/,.*$/, "");
const PUBLISHERS: Record<string, string> = {
  fsa: "the Food Standards Agency",
  "ea-flood-zones": "the Environment Agency",
  ourairports: "OurAirports",
};

/** What a kind's removal says: exactly what goes, what stops working, what is freed, and how it comes back from its source. */
export function removeKindWords(
  { line, part }: Removing,
  place: Pick<MapDataPlace, "name" | "sourceFile" | "lastRead" | "items">,
): { title: string; goes: string; frees: string | null; back: string; confirm: string } {
  const name = lower(line.kind.name);
  const held = part ? [part] : line.held;
  const facts = heldFacts(held);
  const records = facts.find((fact) => / places?$/.test(fact));
  const bytes = held.every((each) => each.sizeBytes !== null) ? held.reduce((sum, each) => sum + (each.sizeBytes ?? 0), 0) : null;
  const frees = bytes ? `Frees about ${formatBytes(bytes)} in Outpost's own data.` : null;
  const leave = records ? `Its ${records} leave` : "They leave";
  if (part) {
    const { covers, item } = part;
    const where =
      covers.type === "area"
        ? "a drawn area"
        : covers.type === "file"
          ? `“${item.title}”, a file you imported`
          : covers.type === "world"
            ? "the whole world"
            : (covers.name ?? "a part");
    const provider = item.provider ?? line.kind.provider;
    const keptFile = place.items.some(
      (each) => each.kind === "extract" && covers.regionId && each.regionId === covers.regionId && each.state === "ready",
    );
    const back =
      covers.type === "file"
        ? "The file you imported is left where it is: import it again to have these places back."
        : covers.type === "part" && provider === SOURCE_FILE
          ? keptFile
            ? `To have them again, choose ${where} in Keep a map: they are read again from ${where}'s kept source file, with no download.`
            : `To have them again, choose ${where} in Keep a map: ${where}'s source file is downloaded again and read.`
          : covers.type === "area" && provider === "osm"
            ? "To have them again, draw the area again in Keep a map: they are asked again of an Overpass server, which needs the internet and your agreement to send it Outpost's name."
            : covers.type === "area"
              ? `To have them again, draw the area again in Keep a map: they are downloaded again from ${PUBLISHERS[provider] ?? publisherOf(line.kind.source)}, which needs the internet.`
              : "To have them again, add them as they were added.";
    return {
      title: covers.type === "file" ? `Remove ${name} of ${where}, from ${place.name}?` : `Remove ${name} for ${where} from ${place.name}?`,
      goes: `${leave} the map and the lists of what is nearest: “${item.title}” no longer holds ${name}. Other kinds, and other sets of ${name}, stay as they are.`,
      frees,
      back,
      confirm: covers.type === "file" ? `Remove ${name} of “${item.title}”` : `Remove ${name} for ${where}`,
    };
  }
  const imported = line.held.some((each) => each.item.imported);
  const fromFile = line.kind.provider === SOURCE_FILE;
  const kept = place.sourceFile && place.sourceFile.state === "ready";
  const back = imported
    ? "The file you imported is left where it is: import it again to have these places back."
    : fromFile
      ? kept
        ? "To have them again, press Add here: they are read again from the kept source file, with no download."
        : `To have them again, press Add here: the source file${place.lastRead ? ` (about ${formatBytes(place.lastRead.bytes)})` : ""} is downloaded again and read.`
      : line.offer === "add"
        ? `To have them again, press Add here: they are downloaded again from ${publisherOf(line.kind.source)}.`
        : "To have them again, add them as they were added.";
  const others =
    line.partly.length > 0 ? ` What is held for ${line.partly.length === 1 ? "a part or an area" : "parts or areas"} stays.` : "";
  return {
    title: `Remove ${name} from ${place.name}?`,
    goes: `${leave} the map and the lists of what is nearest: the ${name} layer shows nothing for ${place.name}. Other kinds stay as they are.${others}`,
    frees,
    back,
    confirm: `Remove ${name}`,
  };
}

function RemoveKind({
  removing,
  place,
  open,
  onOpenChange,
}: {
  removing: Removing;
  place: MapDataPlace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const removeLayer = useRemovePackLayer();
  const removePack = useRemovePack();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const words = removeKindWords(removing, place);
  const { line, part } = removing;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (next) setFailed(null);
        onOpenChange(next);
      }}
      title={words.title}
      description={[words.goes, words.frees].filter(Boolean).join(" ")}
      confirmLabel={words.confirm}
      loading={busy}
      onConfirm={async () => {
        setBusy(true);
        setFailed(null);
        try {
          for (const held of part ? [part] : line.held) {
            const id = held.item.packId;
            if (!id) continue;
            if (held.shared) {
              for (const layer of line.kind.layers) await removeLayer.mutateAsync({ id, layer });
            } else {
              // A set of this kind alone: removed whole, its file deleted only where Outpost downloaded it.
              await removePack.mutateAsync({ id, deleteFiles: !held.item.imported && held.item.state !== "location-offline" });
            }
          }
          onOpenChange(false);
          toast.success(`${words.confirm.replace(/^Remove/, "Removed")} from ${place.name}.`);
        } catch (error) {
          setFailed(errorMessage(error));
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-small text-ink-muted">{words.back}</p>
      {failed ? (
        <p role="alert" className="mt-2 text-small text-danger">
          Failed: {failed}
        </p>
      ) : null}
    </ConfirmDialog>
  );
}

const removeButton = "text-danger";

/**
 * Under a kind another source adds to for an area drawn: "Also for an area you draw: every shop registered with its
 * council as selling food, from the Food Standards Agency (Open Government Licence)." Said as more of the kind, never as
 * a kind of its own that is "Not held".
 */
export function additionText(addition: NearbyKind): string {
  const [publisher, ...licence] = addition.source.split(", ");
  const from = PUBLISHERS[addition.provider] ?? publisher;
  const what = addition.detail ? lower(addition.detail) : lower(addition.name);
  return `Also for an area you draw: ${what}, from ${from}${licence.length > 0 ? ` (${licence.join(", ")})` : ""}.`;
}

/** Beside Add, where more of the kind is had for an area drawn: what Add gets, so the drawn area reads as further. */
export function addGetsText(line: KindLine, place: Pick<MapDataPlace, "name" | "type">): string {
  const whose = place.type === "world" ? "the whole world's" : `all of ${place.name}'s`;
  return line.kind.provider === SOURCE_FILE
    ? `Add gets ${whose}, read from its source file.`
    : `Add gets ${whose}, from ${PUBLISHERS[line.kind.provider] ?? publisherOf(line.kind.source)}.`;
}

function KindRow({
  line,
  place,
  busy,
  onAdd,
  onRemove,
  marked = false,
}: {
  line: KindLine;
  place: MapDataPlace;
  busy: boolean;
  onAdd: () => void;
  onRemove: (part: HeldInPart | null) => void;
  /** Arrived at from the map's Layers: brought into view, given the keyboard, and lit for a few seconds. */
  marked?: boolean;
}) {
  const held = line.held.length > 0;
  const facts = held ? heldFacts(line.held) : [];
  const name = lower(line.kind.name);
  const ref = useRef<HTMLLIElement>(null);
  // Lit from its first drawing where it is arrived at, not a moment after.
  const [lit, setLit] = useState(marked);
  // As the row is drawn, in the same commit: a passive effect gave the keyboard to it a moment after the row was there,
  // which a press or a screen reader could come between.
  useLayoutEffect(() => {
    if (!marked) return;
    const element = ref.current;
    element?.scrollIntoView?.({ block: "center" });
    element?.focus({ preventScroll: true });
    setLit(true);
    const timer = window.setTimeout(() => setLit(false), MARK_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [marked]);
  return (
    <li
      ref={ref}
      data-kind={line.kind.id}
      data-marked={lit ? "" : undefined}
      tabIndex={marked ? -1 : undefined}
      aria-current={marked ? "location" : undefined}
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-1.5 transition-colors duration-(--duration-slow) focus:outline-none",
        // Lit without moving anything: a wash of the selected rows' colour, edged out past the text by a shadow of it.
        lit && "rounded-control bg-primary-soft shadow-[0_0_0_0.375rem_var(--color-primary-soft)]",
      )}
    >
      <div className="min-w-0">
        <p className="text-small text-ink">
          <span className="font-medium">{line.kind.name}</span>
          <span className="text-ink-muted"> · {heldWords(line)}</span>
        </p>
        {line.kind.detail ? <p className="text-micro text-ink-muted">{line.kind.detail}</p> : null}
        {facts.length > 0 ? (
          <p className="tabular text-micro text-ink-muted">
            <Joined parts={facts} />
          </p>
        ) : null}
        {line.offer === "draw" && !held ? (
          <p className="text-micro text-ink-muted">Added for an area you draw: in Keep a map, choose Draw an area on the map.</p>
        ) : null}
        {line.offer === "add" && !held && line.additions.length > 0 ? (
          <p className="text-micro text-ink-muted">{addGetsText(line, place)}</p>
        ) : null}
      </div>
      {held ? (
        <Button
          size="sm"
          variant="ghost"
          className={cn(removeButton, touchSize)}
          disabled={busy || line.held.every((each) => !each.item.packId)}
          onClick={() => onRemove(null)}
          aria-label={`Remove ${name} from ${place.name}…`}
        >
          Remove…
        </Button>
      ) : line.offer === "add" ? (
        <Button size="sm" className={touchSize} disabled={busy} onClick={onAdd} aria-label={`Add ${name} for ${place.name}`}>
          Add
        </Button>
      ) : line.offer === "draw" ? (
        <Button
          asChild
          size="sm"
          variant="ghost"
          // On a phone the link has a line to itself: beside the words it squeezed them into a narrow column.
          className={cn(
            "text-primary underline decoration-1 underline-offset-2 max-sm:col-span-full max-sm:-ml-2.5 max-sm:justify-self-start",
            touchSize,
          )}
        >
          <Link to={DRAW_AN_AREA} aria-label={`Draw an area for ${name}`}>
            Draw an area
          </Link>
        </Button>
      ) : null}
      {line.additions.map((addition) => (
        <div
          key={addition.id}
          data-addition={addition.id}
          className="col-span-full flex flex-wrap items-center gap-x-3 max-sm:grid max-sm:grid-cols-1 max-sm:justify-items-start"
        >
          <p className="min-w-0 flex-1 text-micro text-ink-muted">{additionText(addition)}</p>
          <Button
            asChild
            size="sm"
            variant="ghost"
            className={cn("-ml-2.5 text-primary underline decoration-1 underline-offset-2 sm:ml-0", touchSize)}
          >
            <Link to={DRAW_AN_AREA} aria-label={`Draw an area for ${lower(addition.name)}`}>
              Draw an area
            </Link>
          </Button>
        </div>
      ))}
      {line.partly.length > 0 ? (
        <ul aria-label={`${line.kind.name} held for less than all of ${place.name}`} className="col-span-full mt-1 grid gap-1 pl-3">
          {line.partly.map((part) => {
            const label = partlyName(part);
            return (
              <li
                key={part.item.key}
                data-covers={part.covers.type}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-l border-border pl-3"
              >
                <div className="min-w-0">
                  <p className="text-small text-ink [overflow-wrap:anywhere]">{label}</p>
                  <p className="tabular text-micro text-ink-muted">
                    <Joined parts={heldFacts([part])} />
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className={cn(removeButton, touchSize)}
                  disabled={busy || !part.item.packId}
                  onClick={() => onRemove(part)}
                  aria-label={`Remove ${name} for ${part.covers.type === "part" ? (part.covers.name ?? label) : lower(label)} from ${place.name}…`}
                >
                  Remove…
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </li>
  );
}

/** "4 kinds held of 9.": only a kind held for the whole place counts; those held for less are said after. */
export function kindsCountText(lines: KindLine[], place: Pick<MapDataPlace, "name" | "type">): string {
  const whole = lines.filter((line) => line.held.length > 0).length;
  const partOnly = lines.filter((line) => line.held.length === 0 && holdsAny(line)).length;
  const all = place.type === "world" ? "the whole world" : `all of ${place.name}`;
  if (whole === 0 && partOnly === 0) return "No kinds held yet.";
  if (whole === 0) return `No kinds held for ${all}; ${plural(partOnly, "kind")} held for less, below.`;
  return `${plural(whole, "kind")} held of ${lines.length}.${partOnly > 0 ? ` ${plural(partOnly, "more kind")} held for less than ${all}, below.` : ""}`;
}

/** The list itself, for the opened row. `busy`: something is being read or downloaded for the place, so it waits. */
export function NearbyKindsList({
  place,
  busy,
  onAdd,
  mark = null,
}: {
  place: MapDataPlace;
  busy: boolean;
  onAdd: (kindId: string) => void;
  /** The line arrived at from the map's Layers (`lineKey`), brought into view and lit. */
  mark?: string | null;
}) {
  const lines = kindLinesFor(place);
  const [removing, setRemoving] = useState<Removing | null>(null);
  const sources = [...new Set(lines.map((line) => line.kind.source))];
  return (
    <div className="grid gap-2" data-part="kinds">
      <p className="text-small text-ink-muted">
        {kindsCountText(lines, place)}
        {busy ? " Being read or downloaded now: adding and removing wait until it is done." : ""}
      </p>
      {sources.map((source) => (
        <div key={source} className="grid">
          {sources.length > 1 ? <p className="text-micro font-medium text-ink-muted">From {source}</p> : null}
          <ul aria-label={`Kinds of nearby places from ${source}`} className="grid divide-y divide-border">
            {lines
              .filter((line) => line.kind.source === source)
              .map((line) => (
                <KindRow
                  key={lineKey(line)}
                  line={line}
                  place={place}
                  busy={busy}
                  marked={mark === lineKey(line)}
                  onAdd={() => onAdd(line.kind.id)}
                  onRemove={(part) => setRemoving({ line, part })}
                />
              ))}
          </ul>
        </div>
      ))}
      {removing ? (
        <RemoveKind removing={removing} place={place} open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)} />
      ) : null}
    </div>
  );
}
