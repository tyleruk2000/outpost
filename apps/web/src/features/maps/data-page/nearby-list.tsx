/**
 * A place's nearby places, kind by kind, in its opened row: every kind the place can have, held or not, grouped by
 * where it comes from as Add a place groups them. A held kind says how many places, about what they take, the day
 * they are from and where they are kept, with Remove…; a kind not held has Add, which opens Add a place for this
 * place with Nearby places and that kind ticked. A kind is taken out of a set that holds several (a country's, read
 * from one source file) on its own; a set of one kind (the world's) is removed whole. Both ask first.
 */
import { formatBytes, type MapDataPlace } from "@outpost/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Joined } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useRemovePack, useRemovePackLayer } from "@/features/layers/data";
import { errorMessage } from "@/lib/api";
import { cn, plural } from "@/lib/utils";
import { type KindLine, kindLinesFor, SOURCE_FILE } from "./nearby-kinds";
import { touchSize } from "./pattern";
import { dayText } from "./words";

const lower = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);

/** "1,204 places · 3.1 MB · from 21 Nov 2026 · Internal storage": what is known of a held kind. */
export function heldFacts(line: KindLine): string[] {
  const records = line.held.every((each) => each.records !== null) ? line.held.reduce((sum, each) => sum + (each.records ?? 0), 0) : null;
  const bytes = line.held.every((each) => each.sizeBytes !== null) ? line.held.reduce((sum, each) => sum + (each.sizeBytes ?? 0), 0) : null;
  const days = [...new Set(line.held.map((each) => dayText(each.item.dataDate)).filter((day): day is string => day !== null))];
  const where = [...new Set(line.held.map((each) => each.item.locationName).filter((name): name is string => Boolean(name)))];
  return [
    records === null ? null : records === 0 ? "No places of this kind in its source" : plural(records, "place"),
    bytes === null || bytes === 0 ? null : formatBytes(bytes),
    days.length > 0 ? `from ${days.join(" and ")}` : null,
    ...where,
  ].filter((fact): fact is string => fact !== null);
}

/** What a kind's removal says: what goes, what stops working, what is freed, and how it comes back. */
export function removeKindWords(
  line: KindLine,
  place: Pick<MapDataPlace, "name" | "sourceFile" | "lastRead">,
): { title: string; goes: string; frees: string | null; back: string } {
  const name = lower(line.kind.name);
  const facts = heldFacts(line);
  const records = facts.find((fact) => / places?$/.test(fact));
  const bytes = line.held.every((each) => each.sizeBytes !== null) ? line.held.reduce((sum, each) => sum + (each.sizeBytes ?? 0), 0) : null;
  const imported = line.held.some((each) => each.item.imported);
  const fromFile = line.kind.provider === SOURCE_FILE;
  const kept = place.sourceFile && place.sourceFile.state === "ready";
  const back = imported
    ? "The file you imported is left where it is: import it again to have these places back."
    : fromFile
      ? kept
        ? "To have them again, press Add here: they are read again from the kept source file, with no download."
        : `To have them again, press Add here: the source file${place.lastRead ? ` (about ${formatBytes(place.lastRead.bytes)})` : ""} is downloaded again and read.`
      : line.offered
        ? `To have them again, press Add here: they are downloaded again from ${line.kind.source.replace(/,.*$/, "")}.`
        : "To have them again, add them as they were added.";
  return {
    title: `Remove ${name} from ${place.name}?`,
    goes: `${records ? `Its ${records} leave` : "They leave"} the map and the lists of what is nearest: the ${name} layer shows nothing for ${place.name}. Other kinds stay as they are.`,
    frees: bytes ? `Frees about ${formatBytes(bytes)} in Outpost's own data.` : null,
    back,
  };
}

function RemoveKind({
  line,
  place,
  open,
  onOpenChange,
}: {
  line: KindLine;
  place: MapDataPlace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const removeLayer = useRemovePackLayer();
  const removePack = useRemovePack();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const words = removeKindWords(line, place);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (next) setFailed(null);
        onOpenChange(next);
      }}
      title={words.title}
      description={[words.goes, words.frees].filter(Boolean).join(" ")}
      confirmLabel={`Remove ${lower(line.kind.name)}`}
      loading={busy}
      onConfirm={async () => {
        setBusy(true);
        setFailed(null);
        try {
          for (const held of line.held) {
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
          toast.success(`Removed ${lower(line.kind.name)} from ${place.name}.`);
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

function KindRow({
  line,
  place,
  busy,
  onAdd,
  onRemove,
}: {
  line: KindLine;
  place: MapDataPlace;
  busy: boolean;
  onAdd: () => void;
  onRemove: () => void;
}) {
  const held = line.held.length > 0;
  const facts = held ? heldFacts(line) : [];
  return (
    <li data-kind={line.kind.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-1.5">
      <div className="min-w-0">
        <p className="text-small text-ink">
          <span className="font-medium">{line.kind.name}</span>
          <span className="text-ink-muted"> · {held ? "Held" : "Not held"}</span>
        </p>
        {line.kind.detail ? <p className="text-micro text-ink-muted">{line.kind.detail}</p> : null}
        {facts.length > 0 ? (
          <p className="tabular text-micro text-ink-muted">
            <Joined parts={facts} />
          </p>
        ) : null}
      </div>
      {held ? (
        <Button
          size="sm"
          variant="ghost"
          className={cn("text-danger", touchSize)}
          disabled={busy || line.held.every((each) => !each.item.packId)}
          onClick={onRemove}
          aria-label={`Remove ${lower(line.kind.name)} from ${place.name}…`}
        >
          Remove…
        </Button>
      ) : line.offered ? (
        <Button
          size="sm"
          className={touchSize}
          disabled={busy}
          onClick={onAdd}
          aria-label={`Add ${lower(line.kind.name)} for ${place.name}`}
        >
          Add
        </Button>
      ) : null}
    </li>
  );
}

/** The list itself, for the opened row. `busy`: something is being read or downloaded for the place, so it waits. */
export function NearbyKindsList({ place, busy, onAdd }: { place: MapDataPlace; busy: boolean; onAdd: (kindId: string) => void }) {
  const lines = kindLinesFor(place);
  const [removing, setRemoving] = useState<KindLine | null>(null);
  const sources = [...new Set(lines.map((line) => line.kind.source))];
  const heldCount = lines.filter((line) => line.held.length > 0).length;
  return (
    <div className="grid gap-2" data-part="kinds">
      <p className="text-small text-ink-muted">
        {heldCount === 0 ? "No kinds held yet." : `${plural(heldCount, "kind")} held of ${lines.length}.`}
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
                  key={`${line.kind.provider}:${line.kind.id}`}
                  line={line}
                  place={place}
                  busy={busy}
                  onAdd={() => onAdd(line.kind.id)}
                  onRemove={() => setRemoving(line)}
                />
              ))}
          </ul>
        </div>
      ))}
      {removing ? (
        <RemoveKind line={removing} place={place} open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)} />
      ) : null}
    </div>
  );
}
