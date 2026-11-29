/**
 * A household write names its household (docs/development/households.md). A screen keeps
 * the household it read what it shows from, and every change it sends names it; if
 * another device has made a different household current since, the server answers 409
 * and saves nothing.
 *
 * A per-household form never loses what the person typed to that: while it has unsaved
 * changes it holds its screen (`useHouseholdForm` with a `hold` key; the screen's queries
 * answer the data it was opened with through `useHeldQuery`, even while every query is read
 * again after a switch), says that the household has changed under it, blocks Save, and
 * offers to switch back to the household it was opened for or to open the current one's.
 */
import { HOUSEHOLD_WRITE_PARAM, type HouseholdMovedDetails, householdMovedMessage, isHouseholdMoved } from "@outpost/shared";
import { type UseQueryResult, useQueryClient } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";
import { useHouseholds, useSetCurrentHousehold } from "./use-household";

/** The household a refused write was opened for, and the one current now; null for any other failure. */
export function householdMoved(error: unknown): HouseholdMovedDetails | null {
  return error instanceof ApiError && error.status === 409 && isHouseholdMoved(error.details) ? error.details : null;
}

/**
 * Every per-household write this app sends names its household (household-writes.test.ts
 * checks each call goes through `namedFor` or `forHousehold`). A screen that has not read
 * its household yet has nothing to change, so a write without one is refused here.
 */
function known(householdId: string | undefined): string {
  if (!householdId) throw new Error("This screen has not finished reading its household yet. Try again in a moment.");
  return householdId;
}

/** A write's body, naming the household its screen was read for. */
export function namedFor<T extends object>(body: T, householdId: string | undefined): T & { householdId: string } {
  return { ...body, householdId: known(householdId) };
}

/** A URL for a write with no body (a DELETE), naming its household. */
export function forHousehold(url: string, householdId: string | undefined): string {
  return `${url}${url.includes("?") ? "&" : "?"}${HOUSEHOLD_WRITE_PARAM}=${encodeURIComponent(known(householdId))}`;
}

/**
 * The household a form was opened for: the first one its data was read for, kept for as
 * long as the form is open, so that a save made after a switch on another device names
 * the household the person was looking at, not the one current at the moment of saving.
 * `reopen` takes the household its data is for now (after "open the current one's").
 */
export function useOpenedFor(loaded: string | undefined): { openedFor: string | undefined; reopen: (id: string | undefined) => void } {
  const [openedFor, setOpenedFor] = useState(loaded);
  if (openedFor === undefined && loaded !== undefined) setOpenedFor(loaded);
  return { openedFor: openedFor ?? loaded, reopen: setOpenedFor };
}

// ── Holding a screen while a form on it has unsaved changes ──────────────────

/** The screens whose forms hold them, by the key their queries are held under. */
export const HOLD = {
  supplies: "supplies",
  book: "household-book",
  comms: "keeping-in-touch",
  medical: "medical-sheets",
  garden: "garden",
  checks: "routine-checks",
  log: "event-log",
  plans: "emergency-plans",
} as const;
export type HoldKey = (typeof HOLD)[keyof typeof HOLD];

const holders = new Map<string, Set<symbol>>();
const listeners = new Set<() => void>();
const told = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const isHeld = (key: string) => (holders.get(key)?.size ?? 0) > 0;

/** Whether a form on this screen has unsaved changes, so that the screen stays as it is. */
export function useHolding(key: HoldKey): boolean {
  return useSyncExternalStore(subscribe, () => isHeld(key));
}

/** Holds the screen under `key` for as long as `on` (a form's unsaved changes). */
function useHold(key: HoldKey | undefined, on: boolean): void {
  useEffect(() => {
    if (!key || !on) return;
    const token = Symbol(key);
    const set = holders.get(key) ?? new Set<symbol>();
    set.add(token);
    holders.set(key, set);
    told();
    return () => {
      set.delete(token);
      told();
    };
  }, [key, on]);
}

/**
 * A screen's query, as the screen should draw it: while a form on it holds it, the data
 * it was opened with, also while every query is read again after another household was
 * made current (and once read, if it is another household's). `householdOf` says whose
 * the data is; without one, only the gap while it is read again is bridged.
 */
export function useHeldQuery<T>(
  key: HoldKey,
  query: UseQueryResult<T>,
  householdOf: (data: T) => string | undefined = (data) => (data as { householdId?: string } | undefined)?.householdId,
): UseQueryResult<T> {
  const held = useHolding(key);
  const last = useRef<T | undefined>(query.data);
  const data = query.data;
  const keep =
    held &&
    last.current !== undefined &&
    (data === undefined || (householdOf(data) !== undefined && householdOf(data) !== householdOf(last.current)));
  if (!keep) last.current = data;
  if (!keep) return query;
  return {
    ...query,
    data: last.current,
    isPending: false,
    isLoading: false,
    isError: false,
    isSuccess: true,
    status: "success",
  } as UseQueryResult<T>;
}

/**
 * What a per-household form needs: it holds its screen while `dirty`; `moved` is set when
 * the household it was opened for is no longer current (seen live, or said by a refused
 * save passed to `refused`), and then Save is to be blocked and `notice` shown. "Open
 * <current>'s instead" calls `onReload` (drop the changes) and reads everything again.
 */
export function useHouseholdForm({
  hold,
  openedFor,
  dirty,
  onReload,
}: {
  hold?: HoldKey;
  openedFor: string | undefined;
  dirty: boolean;
  onReload?: () => void;
}): { moved: HouseholdMovedDetails | null; refused: (error: unknown) => boolean; notice: ReactNode } {
  const [released, setReleased] = useState(false);
  const [refusal, setRefusal] = useState<HouseholdMovedDetails | null>(null);
  useEffect(() => {
    if (!dirty) setReleased(false);
  }, [dirty]);
  useHold(hold, dirty && !released);
  const households = useHouseholds().data;
  const client = useQueryClient();
  const setCurrent = useSetCurrentHousehold();
  const list = Array.isArray(households?.households) ? households.households : [];
  const currentId = households?.currentId;
  const live: HouseholdMovedDetails | null =
    openedFor && currentId && currentId !== openedFor && list.length > 0
      ? {
          householdMoved: true,
          openedFor,
          openedForName: list.find((each) => each.id === openedFor)?.name ?? null,
          currentId,
          currentName: list.find((each) => each.id === currentId)?.name ?? "another household",
        }
      : null;
  // A refusal stands until the person chooses: this device's list of households may be older than the server's.
  const moved = live ?? refusal;
  const refused = (error: unknown) => {
    const details = householdMoved(error);
    if (details) setRefusal(details);
    return details !== null;
  };
  const notice = moved ? (
    <Notice tone="danger" icon={<CircleAlert />} className="w-full">
      <p>{householdMovedMessage(moved.openedForName, moved.currentName)} What you typed is still here.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {moved.openedForName !== null ? (
          <Button
            size="sm"
            loading={setCurrent.isPending}
            onClick={() => setCurrent.mutate({ id: moved.openedFor }, { onSuccess: () => setRefusal(null) })}
          >
            Switch back to {moved.openedForName}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setReleased(true);
            setRefusal(null);
            onReload?.();
            void client.resetQueries();
          }}
        >
          Open {moved.currentName}&rsquo;s instead
        </Button>
      </div>
    </Notice>
  ) : null;
  return { moved, refused, notice };
}
