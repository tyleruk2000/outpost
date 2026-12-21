import { LockKeyhole, LockKeyholeOpen, Pencil } from "lucide-react";
import type { RefObject } from "react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { IDLE_MINUTES } from "@/features/encryption/parts";
import type { Open, TextState } from "./encrypted-state";

export function EncryptedOpenBar({
  open,
  editing,
  setEditing,
  canEdit,
  text,
  finishEditing,
  saveText,
  lockPage,
  timer,
  dirty,
}: {
  open: Open;
  editing: boolean;
  setEditing: (editing: boolean) => void;
  canEdit: boolean;
  text: TextState;
  finishEditing: () => Promise<void>;
  saveText: () => Promise<void>;
  lockPage: () => void;
  /** The wait before the next save, and whether anything typed is still unsaved. */
  timer: RefObject<ReturnType<typeof setTimeout> | undefined>;
  dirty: RefObject<boolean>;
}) {
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center gap-2 border-y border-border py-2.5">
        <p className="mr-auto flex items-center gap-1.5 text-small text-ink-muted">
          <LockKeyholeOpen className="size-4" aria-hidden />
          Decrypted on this device. {editing ? "Changes are encrypted before they are saved." : `Locks after ${IDLE_MINUTES} idle minutes.`}
        </p>
        {editing ? (
          <Button size="sm" variant="primary" loading={text.kind === "saving"} onClick={() => void finishEditing()}>
            Done
          </Button>
        ) : canEdit ? (
          <Button size="sm" onClick={() => setEditing(true)}>
            <Pencil /> Edit
          </Button>
        ) : null}
        <Button
          size="sm"
          disabled={text.kind === "saving"}
          onClick={async () => {
            clearTimeout(timer.current);
            await saveText();
            if (!dirty.current) lockPage();
          }}
        >
          <LockKeyhole /> Lock
        </Button>
      </div>
      {open.foreign ? (
        <Notice tone="info" title="This message was not written by Outpost" className="mb-5">
          It is shown as plain text. {canEdit ? "If you edit it, it is saved in Outpost’s own form." : ""}
        </Notice>
      ) : null}
      {!canEdit ? (
        <p className="mb-5 text-small text-ink-muted">
          This page can be read here but not edited: it has more than one lock (a passphrase and a key, or several keys), and saving from
          here would keep only the one you used. Remove the encryption, then encrypt the page again.
        </p>
      ) : null}
    </>
  );
}
