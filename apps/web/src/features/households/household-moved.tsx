/**
 * A household write names its household (docs/development/households.md). A screen keeps
 * the household it read what it shows from, and every change it sends names it; if
 * another device has made a different household current since, the server answers 409
 * and saves nothing. The screen then keeps what the person typed, says so, and offers to
 * switch back to the household it was opened for, or to open the current one's instead.
 */
import { HOUSEHOLD_WRITE_PARAM, type HouseholdMovedDetails, isHouseholdMoved } from "@outpost/shared";
import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";
import { useSetCurrentHousehold } from "./use-household";

/** The household a refused write was opened for, and the one current now; null for any other failure. */
export function householdMoved(error: unknown): HouseholdMovedDetails | null {
  return error instanceof ApiError && error.status === 409 && isHouseholdMoved(error.details) ? error.details : null;
}

/** A URL for a write with no body (a DELETE), naming its household. */
export function forHousehold(url: string, householdId: string | undefined): string {
  if (!householdId) return url;
  return `${url}${url.includes("?") ? "&" : "?"}${HOUSEHOLD_WRITE_PARAM}=${encodeURIComponent(householdId)}`;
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

// What a form held when the person chose to switch back: given back to the same form once
// it is drawn again for that household. Kept in memory only, for this tab.
const kept = new Map<string, { householdId: string; value: unknown }>();

/** Keeps a form's unsaved state across the switch back to the household it was opened for. */
export function keepDraft(key: string, householdId: string, value: unknown): void {
  kept.set(key, { householdId, value });
}

/** The state kept for this form and household, once; undefined when there is none. */
export function takeDraft<T>(key: string, householdId: string | undefined): T | undefined {
  const entry = kept.get(key);
  if (!entry || householdId === undefined || entry.householdId !== householdId) return undefined;
  kept.delete(key);
  return entry.value as T;
}

/**
 * Said where a save was refused because another household was made current: the server's
 * words, that what was typed is still here, and the two ways on. `onSwitchBack` is called
 * before the switch (to keep the draft); `onReload` drops the changes for the current
 * household's own.
 */
export function HouseholdMovedNotice({
  error,
  onSwitchBack,
  onReload,
  className,
}: {
  error: unknown;
  onSwitchBack?: (moved: HouseholdMovedDetails) => void;
  onReload: () => void;
  className?: string;
}) {
  const setCurrent = useSetCurrentHousehold();
  const moved = householdMoved(error);
  if (!moved) return null;
  return (
    <Notice tone="danger" icon={<CircleAlert />} className={className}>
      <p>{error instanceof Error ? error.message : null} What you typed is still here.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {moved.openedForName !== null ? (
          <Button
            size="sm"
            loading={setCurrent.isPending}
            onClick={() => {
              onSwitchBack?.(moved);
              setCurrent.mutate({ id: moved.openedFor });
            }}
          >
            Switch back to {moved.openedForName}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={onReload}>
          Open {moved.currentName}&rsquo;s instead
        </Button>
      </div>
    </Notice>
  );
}
