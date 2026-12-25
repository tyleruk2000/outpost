import { type DownloadDto, formatBytes } from "@outpost/shared";
import { Pause, Play, RotateCw, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Checkbox, Progress } from "@/components/ui/misc";
import { focusAfterRemoval } from "@/lib/focus-after-removal";
import { cn } from "@/lib/utils";
import { describeDownload, mapTaskTitle, removalDeletesPartialFile } from "./download-text";
import { useDownloadAction, useRemoveDownload } from "./use-downloads";

/**
 * Where one download stands: a bar fed by real bytes, then the numbers in words. Amber
 * while bytes are arriving or being checked; grey when it is waiting or paused.
 */
export function DownloadProgress({
  download,
  className,
  stateShown,
}: {
  download: DownloadDto;
  className?: string;
  /** The state is already said beside this (a download's own page), so a stalled download leads with why. */
  stateShown?: boolean;
}) {
  const view = describeDownload(download, { stateShown });
  return (
    <div className={className}>
      {view.bar ? (
        <Progress
          value={view.alive || view.fraction !== undefined ? view.fraction : 0}
          tone={view.alive ? "lamp" : "muted"}
          label={`Progress of ${mapTaskTitle(download.title)}`}
          className="mb-2"
        />
      ) : null}
      <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-small" aria-live="off">
        <span className={cn("tabular min-w-0", view.tone === "danger" ? "text-danger" : "text-ink")}>{view.status}</span>
        {view.detail ? <span className="tabular text-ink-muted">{view.detail}</span> : null}
      </p>
    </div>
  );
}

/**
 * Pause, resume, cancel or retry: whichever the download's state allows. `confirmCancel`: Cancel asks first, in these
 * words (Offline maps, where one download can be the routes and the nearby places of a country at once).
 */
export function DownloadControls({
  download,
  className,
  confirmCancel,
}: {
  download: DownloadDto;
  className?: string;
  confirmCancel?: { title: string; description: string } | null;
}) {
  const action = useDownloadAction(download.id);
  const [asking, setAsking] = useState(false);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const busy = action.isPending ? action.variables : undefined;
  const { state } = download;
  const active = state === "queued" || state === "running" || state === "verifying" || state === "paused";

  return (
    <div className={cn("flex shrink-0 items-center gap-1", className)}>
      {state === "running" || state === "queued" ? (
        <Button
          variant="ghost"
          size="sm"
          loading={busy === "pause"}
          onClick={() => action.mutate("pause")}
          aria-label={`Pause ${mapTaskTitle(download.title)}`}
        >
          {busy === "pause" ? null : <Pause />} Pause
        </Button>
      ) : null}
      {state === "paused" ? (
        <Button
          variant="ghost"
          size="sm"
          loading={busy === "resume"}
          onClick={() => action.mutate("resume")}
          aria-label={`Resume ${mapTaskTitle(download.title)}`}
        >
          {busy === "resume" ? null : <Play />} Resume
        </Button>
      ) : null}
      {state === "failed" || state === "cancelled" ? (
        <Button
          variant={state === "failed" ? "secondary" : "ghost"}
          size="sm"
          loading={busy === "retry"}
          onClick={() => action.mutate("retry")}
          aria-label={`Retry ${mapTaskTitle(download.title)}`}
        >
          {busy === "retry" ? null : <RotateCw />} Retry
        </Button>
      ) : null}
      {active ? (
        <Button
          ref={cancelButton}
          variant="ghost"
          size="sm"
          loading={busy === "cancel"}
          onClick={(event) => {
            if (confirmCancel) return setAsking(true);
            // The row goes to History, and this button with it.
            focusAfterRemoval(event.currentTarget);
            action.mutate("cancel");
          }}
          aria-label={`Cancel ${mapTaskTitle(download.title)}`}
        >
          {busy === "cancel" ? null : <X />} Cancel
        </Button>
      ) : null}
      {confirmCancel ? (
        <ConfirmDialog
          open={asking}
          onOpenChange={setAsking}
          title={confirmCancel.title}
          description={confirmCancel.description}
          confirmLabel="Cancel the download"
          cancelLabel="Keep downloading"
          loading={busy === "cancel"}
          onConfirm={() => {
            focusAfterRemoval(cancelButton.current);
            action.mutate("cancel", { onSettled: () => setAsking(false) });
          }}
        />
      ) : null}
    </div>
  );
}

/** Ask each time about a kept file. A partial transfer has its own confirmation. */
export function RemoveDownloadButton({ download, label, onRemoved }: { download: DownloadDto; label: string; onRemoved?: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [deleteFile, setDeleteFile] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const fileId = useId();
  const kept = download.keptFile;
  const deleteKeptFile = kept?.available === true && deleteFile;
  const remove = useRemoveDownload(download.id);
  const ask = kept || removalDeletesPartialFile(download);
  const confirmLabel = kept
    ? deleteKeptFile
      ? "Remove and delete the file"
      : "Remove and keep the file"
    : "Remove and delete the partial file";
  return (
    <>
      <Button
        ref={opener}
        variant="ghost"
        size="sm"
        loading={remove.isPending && !confirming}
        onClick={() => {
          if (!ask) {
            focusAfterRemoval(opener.current);
            return remove.mutate(false, { onSuccess: onRemoved });
          }
          setDeleteFile(false);
          setConfirming(true);
        }}
        aria-label={`${label}: ${mapTaskTitle(download.title)}`}
      >
        {label}
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Remove the download of “${mapTaskTitle(download.title)}”?`}
        description={
          kept ? (
            <p className="[overflow-wrap:anywhere]">
              You chose to keep <bdi>{kept.name}</bdi> ({formatBytes(kept.sizeBytes)}) on “{download.locationName}”.
              {kept.available
                ? " Removing the download leaves this file in place unless you choose to delete it too."
                : " This location is disconnected, so only the download record can be removed."}
            </p>
          ) : (
            `The ${formatBytes(download.receivedBytes)} already downloaded to “${download.locationName}” will be deleted. To get this collection later, the download starts from the beginning.`
          )
        }
        confirmLabel={confirmLabel}
        confirmVariant={kept && !deleteKeptFile ? "primary" : "danger"}
        onConfirm={() => {
          focusAfterRemoval(opener.current);
          remove.mutate(deleteKeptFile, {
            onSuccess: () => {
              setConfirming(false);
              onRemoved?.();
            },
          });
        }}
        loading={remove.isPending}
      >
        {kept?.available ? (
          <label htmlFor={fileId} className="flex min-h-11 cursor-pointer items-center gap-2.5 text-small text-ink">
            <Checkbox
              id={fileId}
              checked={deleteFile}
              disabled={remove.isPending}
              onCheckedChange={(value) => setDeleteFile(value === true)}
            />
            Also delete the file
          </label>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
