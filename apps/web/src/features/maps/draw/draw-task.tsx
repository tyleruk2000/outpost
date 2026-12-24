/**
 * Drawing a route, as a task on a phone: the bar is the route's name (pressing it renames it) and
 * its length; the sheet has Undo, Redo, Add centre and Done, and the details (name, colour, the
 * points one by one) behind Details, which raises the sheet. Done saves, asking for a name in the
 * bar first when the route has none. A wide screen keeps its card and panel.
 */
import type { Bbox } from "@outpost/shared";
import { Check, ChevronDown, Crosshair, ListOrdered, Redo2, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { formatDistanceWithMiles } from "@/lib/map/geo";
import { cn, plural } from "@/lib/utils";
import { useBackLayer } from "../back/use-back";
import { measure } from "../lib/measure";
import { pressWord } from "../lib/press";
import { canRedo, canSave, canUndo, isChanged, isFull, movePoint, redo, undo } from "../lib/route-edit";
import type { MapEngine } from "../map/engine";
import { RouteEditor, STRAIGHT_LINES } from "../panels/route-editor";
import { sheetPad, TaskSheet, taskAction } from "../task/frame";
import { RenameBar, TaskBar } from "../task/task-bar";
import type { Drawing } from "./use-draw";

/** What the bar says under the name: the length once there is a leg, else what to do. */
export function drawDetail(points: number, totalMeters: number): string {
  if (points === 0) return `${pressWord()} the map to place the first point`;
  if (points === 1) return "First point placed. Place the next one";
  return `${formatDistanceWithMiles(totalMeters)} · ${plural(points, "point")}`;
}

export function DrawBar({ drawing }: { drawing: Drawing }) {
  const draft = drawing.routeDraft;
  // Back is Stop drawing: points not saved are asked about first.
  useBackLayer(draft ? "task:draw" : null, () => drawing.closeDrawing());
  useBackLayer(draft && drawing.naming ? "draw:name" : null, () => drawing.setNaming(null));
  // A path handed over to be saved (Measure's Save as a route): the name is asked for in the bar at once, and Save there
  // saves it, as the button that handed it over said; the request is spent, so it does not pull the keyboard to the
  // name field in Details later.
  const { nameRequested, nameShown, setNaming } = drawing;
  useEffect(() => {
    if (!nameRequested) return;
    nameShown();
    setNaming("save");
  }, [nameRequested, nameShown, setNaming]);
  if (!draft) return null;
  const reshaping = Boolean(draft.trackId);
  if (drawing.naming) {
    const thenSave = drawing.naming === "save";
    return (
      <RenameBar
        name={draft.name}
        saving={drawing.saving}
        maxLength={200}
        placeholder="Name of the route"
        onSave={(name) => {
          drawing.rename(name);
          drawing.setNaming(null);
          if (thenSave) drawing.saveDrawnRoute(name);
        }}
        onCancel={() => drawing.setNaming(null)}
      />
    );
  }
  const name = draft.name.trim();
  return (
    <TaskBar
      title={name || (reshaping ? "Edit shape" : "Draw a route")}
      onRename={() => drawing.setNaming("rename")}
      // The words on the button are in its name (WCAG 2.5.3).
      renameLabel={name ? undefined : "Draw a route, name this route"}
      live
      detail={drawDetail(draft.edit.points.length, measure(draft.edit.points).totalMeters)}
      closeLabel="Stop drawing"
      onClose={() => drawing.closeDrawing()}
    />
  );
}

export function DrawSheet({
  drawing,
  engine,
  terrain,
}: {
  drawing: Drawing;
  engine: Pick<MapEngine, "getCenter"> | null;
  /** The box installed terrain covers, for what saving will do about heights. */
  terrain: Bbox | null;
}) {
  const [details, setDetails] = useState(false);
  const draft = drawing.routeDraft;
  useBackLayer(draft && details ? "draw:details" : null, () => setDetails(false));
  if (!draft) return null;
  const { edit } = draft;
  const reshaping = Boolean(draft.trackId);
  const ready = canSave(edit) && (!reshaping || isChanged(edit));
  const done = () => {
    if (!draft.name.trim()) drawing.setNaming("save");
    else drawing.saveDrawnRoute();
  };

  if (details) {
    return (
      <TaskSheet label="Route details" full>
        <div className="flex items-center border-b border-border px-2 py-1.5">
          <Button variant="ghost" size="sm" onClick={() => setDetails(false)}>
            <ChevronDown /> Back to the map
          </Button>
        </div>
        <RouteEditor
          headless
          draft={draft}
          terrain={terrain}
          mapReady={Boolean(engine)}
          saving={drawing.saving}
          error={drawing.error}
          nameRequested={drawing.nameRequested}
          onNameShown={drawing.nameShown}
          onChange={drawing.setRouteDraft}
          onAddAtCentre={drawing.addAtCentre}
          onMoveToCentre={(index) => {
            const centre = engine?.getCenter();
            if (centre)
              drawing.setRouteDraft((current) => (current ? { ...current, edit: movePoint(current.edit, index, centre) } : current));
          }}
          onSave={drawing.saveDrawnRoute}
          onClose={() => drawing.closeDrawing()}
        />
      </TaskSheet>
    );
  }

  return (
    <TaskSheet label={reshaping ? "Edit shape" : "Draw a route"} low>
      {/* What is pressed first, what explains it last: in a short sheet the last is what scrolls. */}
      <div className={cn("scroll-quiet grid min-h-0 gap-3 overflow-y-auto", sheetPad)}>
        <div className="grid grid-cols-4 gap-2">
          <Button className={taskAction} onClick={() => drawing.stepRoute(undo)} disabled={!canUndo(edit)}>
            <Undo2 aria-hidden /> Undo
          </Button>
          <Button className={taskAction} onClick={() => drawing.stepRoute(redo)} disabled={!canRedo(edit)}>
            <Redo2 aria-hidden /> Redo
          </Button>
          <Button className={taskAction} onClick={drawing.addAtCentre} disabled={!engine || isFull(edit)}>
            <Crosshair aria-hidden /> Add centre
          </Button>
          <Button className={taskAction} onClick={() => setDetails(true)}>
            <ListOrdered aria-hidden /> Details
          </Button>
        </div>
        <Button variant="primary" size="lg" onClick={done} loading={drawing.saving} disabled={!ready}>
          <Check aria-hidden /> Done
        </Button>
        {drawing.error ? (
          <Notice tone="danger" title="The route was not saved">
            {drawing.error}
          </Notice>
        ) : null}
        <p className="text-small text-ink-muted" aria-live="polite">
          {edit.points.length < 2
            ? `${pressWord()} the map for each point, or move the map and add the centre, where the cross is. ${STRAIGHT_LINES}`
            : reshaping && !isChanged(edit)
              ? "Drag a point to move it. Nothing has been changed yet."
              : `Drag a point to move it, or the small handle between two points to add one there. Done saves the route${draft.name.trim() ? "" : ", once it has a name"}.`}
        </p>
      </div>
    </TaskSheet>
  );
}
