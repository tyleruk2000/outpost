/**
 * What an encrypted page does while it is on screen: reads what its message needs, opens
 * it with a passphrase or a key, keeps what is typed and saves it, each time as a fresh
 * encryption of the whole page, and locks it again when asked, when idle and when left.
 * Nothing decrypted leaves the browser or is written to its storage.
 */
import { encryptedNoteDoc, type NoteDetail, type NoteDoc, type NoteResponse } from "@outpost/shared";
import type { QueryClient } from "@tanstack/react-query";
import type { Editor } from "@tiptap/react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { getEngine, type MessageNeeds } from "@/features/encryption/engine";
import { canUsePrivate, type ShelfKey, type useShelf } from "@/features/encryption/keys-data";
import { openPage, type PageLock, sealPage } from "@/features/encryption/pages";
import { keepUnlocked, lockAll, UNLOCK_IDLE_MS, unlockedKey } from "@/features/encryption/session";
import { errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";
import type { Open, TextState } from "./encrypted-state";
import { noteKeys, saveNote } from "./notes-data";
import type { usePageSaver } from "./use-page-saver";

/** How long after the last keystroke an edit is encrypted and saved. Longer than for a plain page: each save encrypts the whole page twice over. */
const SAVE_DELAY_MS = 2000;

export function useEncryptedPage({
  note,
  armor,
  available,
  shelf,
  client,
  saver,
}: {
  note: NoteDetail;
  /** The page's text as it is stored: one OpenPGP message. */
  armor: string;
  /** False over plain HTTP, where the browser allows no cryptography. */
  available: boolean;
  shelf: ReturnType<typeof useShelf>;
  client: QueryClient;
  /** The queue that saves the title and tags: a save of the text is made on top of what it has saved. */
  saver: ReturnType<typeof usePageSaver>["saver"];
}) {
  const [needs, setNeeds] = useState<MessageNeeds | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState<TextState>({ kind: "saved" });

  const editorRef = useRef<Editor | null>(null);
  const openRef = useRef<Open | null>(null);
  openRef.current = open;
  /** The armour this screen last decrypted or saved: a different one arriving means the page was changed elsewhere. */
  const knownArmor = useRef(armor);

  // ── What the message needs, read from its outside ──
  useEffect(() => {
    if (!available || !armor) return;
    let cancelled = false;
    getEngine()
      .then((engine) => engine.messageNeeds(armor))
      .then(
        (found) => !cancelled && setNeeds(found),
        (failure: unknown) => !cancelled && setOpenError(errorMessage(failure)),
      );
    return () => {
      cancelled = true;
    };
  }, [armor, available]);

  const addressed: ShelfKey[] = needs
    ? (shelf.data?.keys ?? []).filter((entry) => entry.info.keyIds.some((id) => needs.keyIds.includes(id)))
    : [];
  const myKey = addressed.find((entry) => canUsePrivate(entry));
  const strangers = needs ? needs.keyIds.filter((id) => !addressed.some((entry) => entry.info.keyIds.includes(id))) : [];
  /** Saving re-encrypts the page the way it was locked. That is only safe when that way is the page's only lock. */
  const canEdit =
    open !== null &&
    needs !== null &&
    (open.lock.kind === "passphrase"
      ? needs.keyIds.length === 0
      : !needs.passphrase && needs.keyIds.length === 1 && strangers.length === 0);

  // ── Locking ──
  const lockPage = useCallback(() => {
    setOpen(null);
    setEditing(false);
    setText({ kind: "saved" });
    setPassphrase("");
    editorRef.current = null;
    typed.current = null;
  }, []);

  // ── Saving the text ──
  const saving = useRef<Promise<void> | null>(null);
  const dirty = useRef(false);
  /**
   * The text as last typed, taken at every change. The editor's document is a value that later typing does not
   * alter, so keeping the latest one costs nothing, and it is still here after the editor has been destroyed:
   * a save that starts once the page has been left has only this to go by.
   */
  const typed = useRef<{ toJSON(): unknown } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const saveText = useCallback(async (): Promise<void> => {
    // One save at a time. Whatever was typed while another was under way is saved after it, from what was typed.
    while (saving.current) await saving.current;
    let current = openRef.current;
    if (!current || !dirty.current) return;
    if (current.lock.kind === "key") {
      // Saving is a use of the key. One that was forgotten cannot check what it encrypts, so nothing is tried with it:
      // the page asks for the passphrase, and what was typed stays unsaved until then.
      const held = unlockedKey(current.lock.fingerprint);
      if (!held) {
        setText({ kind: "key-locked" });
        return;
      }
      if (held !== current.lock.unlocked) {
        current = { ...current, lock: { ...current.lock, unlocked: held } };
        openRef.current = current;
        setOpen(current);
      }
    }
    const { lock } = current;
    // Taken together, with nothing awaited in between: from here on, "not dirty" means exactly this text.
    const content = typed.current ? (typed.current.toJSON() as NoteDoc) : current.content;
    dirty.current = false;
    setText({ kind: "saving" });
    const run = (async () => {
      try {
        const engine = await getEngine();
        const sealed = await sealPage(engine, content, lock);
        const queue = saver.current;
        // The title's own save goes first, so that this one is made on top of it.
        queue?.flush();
        for (let waited = 0; queue && !queue.isClean() && queue.status().kind === "saving" && waited < 100; waited += 1) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const stored = encryptedNoteDoc(sealed);
        const { note: saved } = await saveNote(note.id, { content: stored, baseUpdatedAt: queue?.baseUpdatedAt() ?? note.updatedAt });
        queue?.rebase(saved.updatedAt);
        knownArmor.current = sealed.trim();
        client.setQueryData<NoteResponse>(noteKeys.detail(note.id), (data) =>
          data ? { note: { ...data.note, ...saved, content: stored } } : data,
        );
        if (openRef.current) openRef.current = { ...openRef.current, content };
        setOpen((before) => (before ? { ...before, content } : before));
        setText(dirty.current ? { kind: "unsaved" } : { kind: "saved" });
      } catch (failure) {
        dirty.current = true;
        setText({ kind: "error", message: errorMessage(failure) });
      } finally {
        saving.current = null;
      }
    })();
    saving.current = run;
    await run;
  }, [client, note.id, note.updatedAt, saver]);

  const onTextChange = useCallback(() => {
    const editor = editorRef.current;
    if (editor && !editor.isDestroyed) typed.current = editor.state.doc;
    dirty.current = true;
    setText((before) => (before.kind === "saving" || before.kind === "key-locked" ? before : { kind: "unsaved" }));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void saveText(), SAVE_DELAY_MS);
  }, [saveText]);

  const finishEditing = async () => {
    clearTimeout(timer.current);
    await saveText();
    if (!dirty.current) setEditing(false);
  };

  // Leaving the page with something unsaved: it is encrypted and saved on the way out, and the browser is asked to wait for a closing tab.
  const latestSave = useRef(saveText);
  latestSave.current = saveText;
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty.current || saving.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      clearTimeout(timer.current);
      if (dirty.current || saving.current) {
        // The key is still needed to check what is saved, by a save under way as much as by one yet to start.
        // It is forgotten as soon as that is done.
        void latestSave.current().then(() => {
          if (dirty.current) notify.error("Your last changes to an encrypted page could not be saved before you left it.");
          typed.current = null;
          lockAll();
        });
      } else lockAll();
    };
  }, []);

  // Idle: the decrypted text and the passphrase are forgotten after five minutes without a key or a pointer.
  // Anything unsaved is saved first; if it cannot be, the page stays open with it.
  const isOpen = open !== null;
  useEffect(() => {
    if (!isOpen) return;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const onIdle = () => {
      if (!dirty.current && !saving.current) {
        lockPage();
        return;
      }
      const fired = idle;
      void latestSave.current().then(() => {
        // A key or a pointer in the meantime: the person is back, and the clock has started again.
        if (stopped || idle !== fired) return;
        if (dirty.current) arm();
        else lockPage();
      });
    };
    const arm = () => {
      clearTimeout(idle);
      idle = setTimeout(onIdle, UNLOCK_IDLE_MS);
      // Use of the page is use of the key it was opened with: the key's own five minutes start again with the page's.
      // The page's clock is set first, so that it runs out first and can still save with the key.
      const lock = openRef.current?.lock;
      if (lock?.kind === "key") keepUnlocked(lock.fingerprint);
    };
    arm();
    window.addEventListener("keydown", arm, true);
    window.addEventListener("pointerdown", arm, true);
    return () => {
      stopped = true;
      clearTimeout(idle);
      window.removeEventListener("keydown", arm, true);
      window.removeEventListener("pointerdown", arm, true);
    };
  }, [isOpen, lockPage]);

  // The page was encrypted again somewhere else: what is on this screen is no longer the page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts to a new message arriving, not to the other values it reads
  useEffect(() => {
    if (armor === knownArmor.current) return;
    if (dirty.current || saving.current) return; // The next save reports the conflict.
    knownArmor.current = armor;
    if (openRef.current) {
      lockPage();
      toast("This page was changed on another device. Unlock it again to see the newer version.");
    }
  }, [armor]);

  // ── Opening ──
  const openWith = async (lock: PageLock, key: ShelfKey | null = null) => {
    setOpening(true);
    setOpenError(null);
    try {
      const engine = await getEngine();
      const page = await openPage(engine, armor, lock);
      knownArmor.current = armor;
      setPassphrase("");
      setOpen({ ...page, lock, key });
    } catch (failure) {
      setOpenError(errorMessage(failure));
    } finally {
      setOpening(false);
    }
  };

  const openWithPassphrase = (event: FormEvent) => {
    event.preventDefault();
    void openWith({ kind: "passphrase", passphrase });
  };

  const openWithKey = (entry: ShelfKey) => {
    const key = unlockedKey(entry.fingerprint);
    if (key) void openWith({ kind: "key", fingerprint: entry.fingerprint, publicKey: entry.publicKey, unlocked: key }, entry);
  };

  const onEditor = useCallback((editor: Editor | null) => {
    if (editor) editorRef.current = editor;
  }, []);

  return {
    needs,
    openError,
    passphrase,
    setPassphrase,
    opening,
    open,
    editing,
    setEditing,
    text,
    editorRef,
    openRef,
    addressed,
    myKey,
    canEdit,
    lockPage,
    dirty,
    timer,
    saveText,
    onTextChange,
    finishEditing,
    openWithPassphrase,
    openWithKey,
    onEditor,
  };
}
