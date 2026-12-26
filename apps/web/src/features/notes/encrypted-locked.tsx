import { CircleAlert, LockKeyhole, LockKeyholeOpen, TriangleAlert } from "lucide-react";
import type { FormEvent } from "react";
import { Link } from "react-router";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import type { MessageNeeds } from "@/features/encryption/engine";
import { keyLabel } from "@/features/encryption/format";
import type { ShelfKey, useShelf, useUnlocked } from "@/features/encryption/keys-data";
import { PassphraseInput, UnlockForm } from "@/features/encryption/parts";

export function EncryptedPageLocked({
  available,
  needs,
  openError,
  passphrase,
  setPassphrase,
  opening,
  openWithPassphrase,
  openWithKey,
  addressed,
  myKey,
  unlocked,
  shelf,
}: {
  /** False over plain HTTP, where the browser allows no cryptography. */
  available: boolean;
  /** What the message needs to be opened; null until it has been read. */
  needs: MessageNeeds | null;
  openError: string | null;
  passphrase: string;
  setPassphrase: (passphrase: string) => void;
  opening: boolean;
  openWithPassphrase: (event: FormEvent) => void;
  openWithKey: (entry: ShelfKey) => void;
  /** The keys on this device the page is locked with, and the one of them whose private half is here. */
  addressed: ShelfKey[];
  myKey: ShelfKey | undefined;
  unlocked: ReturnType<typeof useUnlocked>;
  shelf: ReturnType<typeof useShelf>;
}) {
  return (
    <div className="rounded-panel border border-border p-5 md:p-6" data-testid="encrypted-page-locked">
      <h2 className="flex items-center gap-2 text-lead font-semibold text-ink">
        <LockKeyhole className="size-5 text-ink-muted" aria-hidden /> This page is encrypted
      </h2>
      <p className="mt-1.5 max-w-[60ch] text-small text-ink-muted">
        Its text is stored on Outpost as an OpenPGP message. It is decrypted here, in this browser; the passphrase and the text are not sent
        anywhere.
      </p>
      <div className="mt-4 grid max-w-md gap-4">
        {!available ? (
          <Notice tone="warning" icon={<TriangleAlert />} title="This needs HTTPS">
            This page was opened over plain HTTP, where browsers do not allow the cryptography this needs. Turn HTTPS on under{" "}
            <Link to="/settings#https" className="font-medium text-primary underline underline-offset-2">
              Settings, HTTPS on your network
            </Link>
            , or open Outpost on the computer it runs on.
          </Notice>
        ) : !needs && !openError ? (
          <Skeleton className="h-10" />
        ) : (
          <>
            {needs?.passphrase ? (
              <form onSubmit={openWithPassphrase} className="grid gap-2">
                <Field label="Passphrase for this page">
                  {(ids) => (
                    <div className="flex flex-wrap gap-2">
                      <PassphraseInput
                        {...ids}
                        className="min-w-[min(12rem,100%)] flex-1"
                        value={passphrase}
                        onChange={(event) => setPassphrase(event.target.value)}
                        autoFocus
                      />
                      <Button type="submit" variant="primary" loading={opening} disabled={!passphrase}>
                        Unlock
                      </Button>
                    </div>
                  )}
                </Field>
              </form>
            ) : null}
            {needs && needs.keyIds.length > 0 ? (
              myKey ? (
                unlocked.has(myKey.fingerprint) ? (
                  <div>
                    <Button variant="primary" loading={opening} onClick={() => openWithKey(myKey)}>
                      <LockKeyholeOpen /> Open with {keyLabel(myKey.info)}’s key
                    </Button>
                  </div>
                ) : (
                  <UnlockForm entry={myKey} submitLabel="Unlock" onUnlocked={() => openWithKey(myKey)} />
                )
              ) : shelf.isPending ? (
                <Skeleton className="h-10" />
              ) : (
                <p className="text-small text-ink">
                  It is locked with {addressed[0] ? `${keyLabel(addressed[0].info)}’s key` : `a key (ID ${needs.keyIds[0]?.toUpperCase()})`}
                  , whose private half is not on this device. Open it on the device that has that key, or import the private key under{" "}
                  <Link to="/encryption" className="text-primary underline underline-offset-2">
                    Encryption
                  </Link>
                  .
                </p>
              )
            ) : null}
            {openError ? (
              <Notice tone="danger" icon={<CircleAlert />}>
                {openError}
              </Notice>
            ) : null}
          </>
        )}
      </div>
      <p className="mt-5 max-w-[60ch] text-small text-ink-muted">
        The title and tags above are not encrypted, and neither is the fact that this page is. Without the passphrase or key the text cannot
        be recovered by anyone, Outpost included.
      </p>
    </div>
  );
}
