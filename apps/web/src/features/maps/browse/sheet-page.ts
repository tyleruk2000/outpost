/**
 * Browsing on a phone (docs/development/maps-redesign.md, part 2): the sheet at the foot is the
 * Maps list, or one of the three pages it leads to; Layers and Offline maps are behind the
 * Layers button over the map. These are the words for which is which, and for what a `?tab=`
 * link or the tab kept on the device opens.
 */
import type { PanelTab } from "../side-panel";

/** The pages of the phone's sheet while browsing: the Maps list, and the three it leads to. */
export const SHEET_PAGES = ["maps", "places", "routes", "sun"] as const;
export type SheetPage = (typeof SHEET_PAGES)[number];

/** What is kept on the device as the panel's tab: one of the wide panel's tabs, or the phone's Maps list. */
export type StoredTab = PanelTab | "maps";

/** Where the Layers sheet opens: at its top, or at the page of offline maps inside it. */
export type LayersAt = "top" | "offline";

/** What a tab named in a link opens on a phone. */
export type PhoneTarget = { page: SheetPage } | { layers: LayersAt };

/** `places`, `routes` and `sun` open that page of the sheet; `layers` and `offline` open the Layers sheet. */
export function phoneTarget(tab: string | null): PhoneTarget | null {
  if (tab === "layers") return { layers: "top" };
  if (tab === "offline") return { layers: "offline" };
  return (SHEET_PAGES as readonly unknown[]).includes(tab) ? { page: tab as SheetPage } : null;
}

/**
 * The page the kept tab opens the sheet at on a phone. A kept `layers` or `offline` opens the Maps list: the Layers
 * sheet is a dialog, and a dialog does not open by itself on arriving.
 */
export function phonePage(stored: StoredTab): SheetPage {
  const target = phoneTarget(stored);
  return target && "page" in target ? target.page : "maps";
}

/** The tab the wide panel shows for what is kept: the phone's Maps list is Places there until the panel has a Maps list of its own. */
export function wideTab(stored: StoredTab): PanelTab {
  return stored === "maps" ? "places" : stored;
}
