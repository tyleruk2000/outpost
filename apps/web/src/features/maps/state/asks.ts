/**
 * What has been asked of the Maps screen and the dialogs and menus it opens: the page to print asked for in the
 * address, the map's menu at a point, map files dropped to import, what Offline maps was opened for, the first-use and
 * where-I-am cards put away, and Nearest with the kind it shows (kept on this device).
 *
 * Plain state and no effects (CQ-1), so that where it is called cannot change the order of the screen's effects. The
 * setters are React's own and the one callback is memoised, so each stays the same from one render to the next.
 */
import type { NearestKind } from "@outpost/shared";
import { useCallback, useState } from "react";
import { useStoredFlag } from "@/lib/device-storage";
import { STORAGE_KEYS } from "@/lib/map/view";
import { useStoredState } from "../hooks";
import { isNearestKind } from "../nearest/nearest";
import type { OfflineIntent } from "../panels/offline";
import type { MapMenu } from "../use-map-gestures";

export function useAskState() {
  /** The page to print was asked for in the address (/maps?print=1, from the quick search): taken up once the map is drawn. */
  const [printAsked, setPrintAsked] = useState(false);
  /** The menu for a point on the map; `keyboard` when it was opened for the centre from the keyboard, which then has it back. */
  const [contextMenu, setContextMenu] = useState<MapMenu | null>(null);
  const [importFiles, setImportFiles] = useState<File[] | null>(null);
  const [offlineIntent, setOfflineIntent] = useState<OfflineIntent>(null);
  const clearIntent = useCallback(() => setOfflineIntent(null), []);
  // Put away for good on this device, under the name kept for it since Maps was first made: it had been plain state, so
  // the card came back on every visit, though Offline maps is always a tap away (outpost-1f3k).
  const [firstUseDismissed, setFirstUseDismissed] = useStoredFlag(STORAGE_KEYS.firstUseDismissed);
  const [hereDismissed, setHereDismissed] = useState(false);
  /** Maps' Nearest (nearest/nearest.tsx): open, and the kind shown, kept on this device. */
  const [nearestOpen, setNearestOpen] = useState(false);
  const [nearestKind, setNearestKind] = useStoredState<NearestKind>("outpost.maps.nearest.kind", isNearestKind, "hospital");

  return {
    ...{ printAsked, setPrintAsked, contextMenu, setContextMenu, importFiles, setImportFiles, offlineIntent, setOfflineIntent },
    ...{ clearIntent, firstUseDismissed, setFirstUseDismissed, hereDismissed, setHereDismissed },
    ...{ nearestOpen, setNearestOpen, nearestKind, setNearestKind },
  };
}

export type AskState = ReturnType<typeof useAskState>;
