/**
 * Stands in for `@tiptap/y-tiptap` and `@tiptap/extension-collaboration`.
 *
 * The block handle (`@tiptap/extension-drag-handle`) imports four names from those two
 * packages so that a dragged block keeps its place while other people edit the same page.
 * They bring in Yjs, y-protocols and lib0: about 116 kB of the notes editor (37 kB gzip)
 * that never runs here, because Outpost has no shared editing and never registers the sync
 * plugin. The handle asks the plugin for its state, finds none, and goes on without it.
 *
 * So the build and the tests are told to use this file wherever those two packages are
 * asked for (`resolve.alias` in vite.config.ts). It gives the handle the same answers the
 * real packages give when nothing is being synchronised. The packages stay in package.json:
 * the handle names them as peers. If a later version of the handle imports another name,
 * the build stops and says which; `no-collaboration.test.ts` says so first.
 *
 * Shared editing, if it is ever added, needs the real packages: take the two aliases out.
 */
import { PluginKey, type Transaction } from "@tiptap/pm/state";

/** The key of the sync plugin. Nothing registers a plugin under it, so its state is always undefined. */
export const ySyncPluginKey = new PluginKey("y-sync");

/** Whether a change came from another person's edit: the sync plugin marks those, and there is none. */
export function isChangeOrigin(transaction: Transaction): boolean {
  return !!transaction.getMeta(ySyncPluginKey);
}

/** Reached only with the sync plugin's state, which does not exist here. */
export function absolutePositionToRelativePosition(): null {
  return null;
}

/** Reached only with the sync plugin's state, which does not exist here. */
export function relativePositionToAbsolutePosition(): null {
  return null;
}
