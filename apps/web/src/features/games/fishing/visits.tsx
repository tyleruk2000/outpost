/**
 * Past visits: each session (one visit to one place) with its place and number, its pace, when it
 * was, and what was caught on it, newest first; a visit can be gone back to or removed. And the
 * one Reset for what the game keeps, which offers the catch log and the past visits, after asking.
 */
import { memo, useEffect, useId, useState } from "react";
import { Link } from "react-router";
import { EmptyState, Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/misc";
import { plural } from "@/lib/utils";
import { type FishData, REGION_NAMES, type Region } from "./data";
import { PACE_NAMES } from "./engine";
import type { Log } from "./log";
import { kindName } from "./place";
import type { Visit, Visits } from "./session";

const SHOWN = 10;

export const dayWords = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const timeWords = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** The address of a visit's place, to go back to it. */
export const visitHref = (visit: Visit) =>
  `/games/fishing?${new URLSearchParams({ region: visit.place.region, water: visit.place.water, kind: visit.place.kind, place: String(visit.place.seed) })}`;

/** What was caught on a visit, in words: "2 roach and a perch", or "Nothing caught". */
export function caughtWords(data: FishData, visit: Visit): string {
  if (visit.catches.length === 0) return "Nothing caught";
  const counts = new Map<string, number>();
  for (const each of visit.catches) counts.set(each.species, (counts.get(each.species) ?? 0) + 1);
  const parts = [...counts.entries()].map(([id, count]) => {
    const name = data.byId.get(id)?.name ?? "a kind no longer in the list";
    return count === 1 ? name : `${name} (${count})`;
  });
  return `${plural(visit.catches.length, "fish", "fish")}: ${parts.join(", ")}`;
}

function placeLine(visit: Visit): string {
  const region = REGION_NAMES[visit.place.region as Region] ?? visit.place.region;
  const kind = kindName({ kind: visit.place.kind as never, water: visit.place.water as never }) ?? visit.place.kind;
  return `${visit.place.name}, ${kind} in ${region}`;
}

export const PastVisits = memo(function PastVisits({
  data,
  visits,
  current,
  inProgress,
  busy,
  onGoBack,
  onRemove,
  onAskReset,
}: {
  data: FishData;
  visits: Visits;
  /** The visit in progress, marked as now. */
  current: string | null;
  /**
   * Visits in progress but not fished here: one another tab holds, and one whose rods are still out at another place.
   * Neither can be removed from here.
   */
  inProgress: { otherTab: string | null; elsewhere: string | null };
  /** A cast being made or a fish being played: no visit can be gone back to. */
  busy: boolean;
  /** Going back to a visit's place: true when it was taken in hand here (asked first), so the link is not followed. */
  onGoBack: (visit: Visit) => boolean;
  onRemove: (id: string) => void;
  onAskReset: () => void;
}) {
  const [limit, setLimit] = useState(SHOWN);
  const list = visits.visits;
  return (
    <Section
      className="mt-8"
      title="Past visits"
      description={list.length === 0 ? undefined : `${plural(list.length, "visit")}, newest first. The last 100 are kept.`}
      actions={
        list.length > 0 ? (
          <Button variant="secondary" size="sm" onClick={onAskReset}>
            Reset…
          </Button>
        ) : null
      }
    >
      {list.length === 0 ? (
        <EmptyState title="No visits yet" compact level={3}>
          Each time you start fishing at a place, the visit is kept here with what you caught.
        </EmptyState>
      ) : (
        <ul aria-label="Past visits" className="divide-y divide-border border-y border-border">
          {list.slice(0, limit).map((visit) => (
            <li key={visit.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-2.5">
              <div className="grid min-w-0 gap-0.5">
                <span className="font-medium text-ink">
                  {placeLine(visit)} · place {visit.place.seed}
                </span>
                <span className="text-small text-ink">
                  {PACE_NAMES[visit.pace]} · {dayWords(visit.startedAt)}, {timeWords(visit.startedAt)}
                  {visit.id === current
                    ? " · now"
                    : visit.id === inProgress.otherTab
                      ? " · now, in another tab"
                      : visit.id === inProgress.elsewhere
                        ? " · rods still out"
                        : visit.endedAt
                          ? ` to ${dayWords(visit.endedAt) === dayWords(visit.startedAt) ? "" : `${dayWords(visit.endedAt)}, `}${timeWords(visit.endedAt)}`
                          : ""}
                </span>
                <span className="text-small text-ink-muted">{caughtWords(data, visit)}</span>
              </div>
              <div className="flex gap-2">
                {busy ? (
                  <Button variant="secondary" size="sm" disabled aria-label={`Go back to ${visit.place.name}, place ${visit.place.seed}`}>
                    Go back
                  </Button>
                ) : (
                  <Button asChild variant="secondary" size="sm">
                    <Link
                      to={visitHref(visit)}
                      aria-label={`Go back to ${visit.place.name}, place ${visit.place.seed}`}
                      onClick={(event) => {
                        if (onGoBack(visit)) event.preventDefault();
                      }}
                    >
                      Go back
                    </Link>
                  </Button>
                )}
                {visit.id === current || visit.id === inProgress.otherTab || visit.id === inProgress.elsewhere ? null : (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove the visit to ${visit.place.name} on ${dayWords(visit.startedAt)}`}
                    onClick={() => onRemove(visit.id)}
                  >
                    Remove
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.length > limit ? (
        <Button variant="secondary" className="mt-3" onClick={() => setLimit((current) => current + SHOWN * 3)}>
          Show {Math.min(SHOWN * 3, list.length - limit)} more of {list.length - limit}
        </Button>
      ) : null}
    </Section>
  );
});

/**
 * Asked before going to another place packs up the visit in progress here: back to a past visit's place, or to the
 * place the browser's Back button would show.
 */
export function GoThereDialog({
  to,
  here,
  kept,
  onCancel,
  onGo,
}: {
  /** The place to go to; null when nothing is asked. */
  to: { name: string; seed: number } | null;
  here: string;
  /** Whether the visit here is kept under Past visits (it has had a cast): a visit with none is not. */
  kept: boolean;
  onCancel: () => void;
  onGo: () => void;
}) {
  return (
    <ConfirmDialog
      open={to !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title="Pack up here and go there?"
      description={
        to
          ? `Your rods are out at ${here}. Going to ${to.name}, place ${to.seed}, packs them up; ${
              kept ? "the visit is kept under Past visits." : "nothing has been cast here, so no visit is kept."
            }`
          : ""
      }
      cancelLabel="Keep fishing here"
      confirmLabel="Pack up and go"
      confirmVariant="primary"
      onConfirm={() => {
        if (to) onGo();
      }}
    />
  );
}

/** The one Reset: the catch log, the past visits, or both, after asking. */
export function ResetDialog({
  open,
  onOpenChange,
  log,
  visits,
  onReset,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  log: Log;
  visits: Visits;
  onReset: (what: { log: boolean; visits: boolean }) => void;
}) {
  const id = useId();
  const [clearLog, setClearLog] = useState(true);
  const [clearVisits, setClearVisits] = useState(true);
  // Each time it is opened, both are offered.
  useEffect(() => {
    if (!open) return;
    setClearLog(true);
    setClearVisits(true);
  }, [open]);
  const fish = Object.values(log.entries).reduce((sum, entry) => sum + entry.caught, 0);
  const kinds = Object.keys(log.entries).length;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Reset what is kept?"
      description="Choose what to forget on this device. It cannot be undone."
      confirmLabel="Reset"
      onConfirm={() => {
        if (!clearLog && !clearVisits) return;
        onReset({ log: clearLog, visits: clearVisits });
        onOpenChange(false);
      }}
    >
      <div className="grid gap-3 text-small text-ink">
        <div className="flex items-start gap-3">
          <Checkbox id={`${id}-log`} checked={clearLog} onCheckedChange={(next) => setClearLog(next === true)} />
          <label htmlFor={`${id}-log`}>
            The catch log: {plural(fish, "fish", "fish")} of {plural(kinds, "kind")}
          </label>
        </div>
        <div className="flex items-start gap-3">
          <Checkbox id={`${id}-visits`} checked={clearVisits} onCheckedChange={(next) => setClearVisits(next === true)} />
          <label htmlFor={`${id}-visits`}>Past visits: {plural(visits.visits.length, "visit")}</label>
        </div>
        {!clearLog && !clearVisits ? <p className="text-ink-muted">Nothing is chosen, so nothing would be reset.</p> : null}
      </div>
    </ConfirmDialog>
  );
}
