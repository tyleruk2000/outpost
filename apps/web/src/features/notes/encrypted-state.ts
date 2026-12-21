/** An encrypted page on screen: what is held once it is open, and how the saving of its text stands. */
import type { NoteDoc } from "@outpost/shared";
import type { ShelfKey } from "@/features/encryption/keys-data";
import type { PageLock } from "@/features/encryption/pages";

export interface Open {
  content: NoteDoc;
  lock: PageLock;
  /** True for a message Outpost did not write, shown as plain paragraphs. */
  foreign: boolean;
  /** The key the page was opened with, kept so that its passphrase can be asked for again. */
  key: ShelfKey | null;
}

export type TextState =
  | { kind: "saved" }
  | { kind: "unsaved" }
  | { kind: "saving" }
  | { kind: "error"; message: string }
  /** The key the page was opened with has been locked: nothing can be saved until it is unlocked again. */
  | { kind: "key-locked" };
