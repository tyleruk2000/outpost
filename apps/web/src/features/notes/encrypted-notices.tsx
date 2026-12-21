/** What an encrypted page says above its title when something has not been saved, or an old draft is still kept. */
import type { NoteDetail } from "@outpost/shared";
import { CircleAlert, History, TriangleAlert } from "lucide-react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { UnlockForm } from "@/features/encryption/parts";
import type { Open, TextState } from "./encrypted-state";
import { clearDraft, type usePageSaver } from "./use-page-saver";

export function EncryptedNotices({
  note,
  staleDraft,
  setStaleDraft,
  status,
  text,
  open,
  saveText,
}: {
  note: NoteDetail;
  /** True while a draft from before the page was encrypted is kept in this tab. */
  staleDraft: boolean;
  setStaleDraft: (stale: boolean) => void;
  status: ReturnType<typeof usePageSaver>["status"];
  text: TextState;
  open: Open | null;
  saveText: () => Promise<void>;
}) {
  return (
    <div className="grid gap-3 empty:hidden [&:not(:empty)]:mb-6">
      {staleDraft ? (
        <Notice tone="warning" icon={<History />} title="An old draft of this page is kept in this tab, not encrypted">
          <p>
            It is from before the page was encrypted, and holds text that was never saved. It stays in this tab’s storage until it is
            discarded or the tab is closed.
          </p>
          <Button
            size="sm"
            className="mt-2"
            onClick={() => {
              clearDraft(note.id);
              setStaleDraft(false);
            }}
          >
            Discard the draft
          </Button>
        </Notice>
      ) : null}
      {status.kind === "conflict" || status.kind === "error" ? (
        <Notice tone="warning" icon={<TriangleAlert />} title="The title or tags could not be saved">
          {status.kind === "error" ? status.message : "They were changed somewhere else as well."} Reload the page to see what is stored.
        </Notice>
      ) : null}
      {text.kind === "error" ? (
        <Notice
          tone="danger"
          icon={<CircleAlert />}
          title="Your changes to the text have not been saved"
          action={
            <Button size="sm" className="shrink-0" onClick={() => void saveText()}>
              Try again
            </Button>
          }
        >
          {text.message} They are still here on this screen, and nothing has been stored in their place.
        </Notice>
      ) : null}
      {text.kind === "key-locked" ? (
        <Notice tone="danger" icon={<CircleAlert />} title="Your changes to the text have not been saved">
          <p>
            The key this page was opened with has been locked again, and the page cannot be encrypted and checked without it. Your changes
            are still here on this screen, and nothing has been stored in their place.
          </p>
          {open?.key ? (
            <div className="mt-3 max-w-md">
              <UnlockForm entry={open.key} submitLabel="Unlock and save" onUnlocked={() => void saveText()} />
            </div>
          ) : null}
        </Notice>
      ) : null}
    </div>
  );
}
