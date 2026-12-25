/**
 * "Check stored backups again": each stored backup read again from the drive or share itself,
 * and what was found recorded beside it (outpost-ayh8). Its progress while it runs, and what
 * the last check found. Nothing in the folder is deleted or changed.
 */
import type { BackupRecheckRequest, BackupSchedule, BackupStatus, JobDto, StoredBackup } from "@outpost/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, ScanSearch } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Checkbox, Progress } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";
import { RestorePassphrase } from "./backup-protection";
import { placeWord, recheckText } from "./backup-text";

export function RecheckPart({
  schedule,
  backups,
  protection,
}: {
  schedule: BackupSchedule;
  backups: StoredBackup[];
  protection: BackupStatus["protection"] | undefined;
}) {
  const client = useQueryClient();
  const [others, setOthers] = useState(false);
  const [asking, setAsking] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const active = schedule.recheckActive;
  const result = schedule.recheck;
  const place = placeWord(schedule.location?.network);
  const hasOthers = backups.some((backup) => backup.madeBy !== "this");
  const passedOverProtected = result?.passedOver.filter((entry) => backups.find((backup) => backup.name === entry.name)?.protected) ?? [];
  const mayType = protection?.right.allowed !== false;

  const start = useMutation({
    mutationFn: (body: BackupRecheckRequest) => api.post<{ job: JobDto }>("/api/backup/stored/recheck", body),
    onSuccess: () => {
      setAsking(false);
      setPassphrase("");
      toast.success(`Checking the stored backups again, from ${place}. Nothing in the folder is changed.`);
      return client.invalidateQueries({ queryKey: ["backup"] });
    },
    onError: (error) => {
      setAsking(false);
      notify.error(errorMessage(error));
    },
  });
  const scope = others ? "all" : "own";
  const total = active?.progress.total ?? null;

  return (
    <div>
      <h3 className="text-small font-medium text-ink">Check stored backups again</h3>
      <p className="mt-1 text-small text-ink-muted">
        Reads every backup again from {place} itself, not from this computer's memory, and notes beside each one whether it reads back
        whole. Nothing is deleted or changed.
      </p>
      {active ? (
        <div className="mt-2">
          <Progress tone="lamp" label="Checking stored backups again" value={total ? active.progress.current / total : null} />
          <p className="mt-1.5 text-small text-ink-muted">
            {active.state === "paused" ? "Paused" : (active.progress.message ?? "Waiting for its turn")}
          </p>
        </div>
      ) : null}
      {result && !active ? (
        <div className="mt-2 grid gap-1">
          {result.damaged > 0 ? (
            <Notice tone="danger" icon={<CircleAlert aria-hidden />} title={recheckText(result)}>
              Backups found damaged are marked in the list. They are kept, not counted, and can be deleted by hand.
            </Notice>
          ) : (
            <p className="text-small text-ink">{recheckText(result)}</p>
          )}
          {result.passedOver.length > 0 ? (
            <ul className="grid gap-0.5 text-small text-ink-muted">
              {result.passedOver.map((entry) => (
                <li key={entry.name} className="[overflow-wrap:anywhere]">
                  Not checked: <span className="font-mono text-[0.8125rem]">{entry.name}</span>. {entry.reason}
                </li>
              ))}
            </ul>
          ) : null}
          {result.others.length > 0 ? (
            <p className="text-small text-ink-muted">
              Of another Outpost's backups, {result.others.filter((other) => other.result === "damaged").length} of {result.others.length}{" "}
              were found damaged. Nothing was written beside them.
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button onClick={() => start.mutate({ scope })} loading={start.isPending && !asking} disabled={Boolean(active)}>
          <ScanSearch /> Check stored backups again
        </Button>
        {passedOverProtected.length > 0 && mayType && !active ? (
          <Button variant="secondary" onClick={() => setAsking(true)}>
            Check protected ones with the passphrase
          </Button>
        ) : null}
        {hasOthers ? (
          <label htmlFor="recheck-others" className="flex cursor-pointer items-center gap-2.5 text-small text-ink">
            <Checkbox id="recheck-others" checked={others} onCheckedChange={(checked) => setOthers(checked === true)} />
            Include another Outpost's backups (only read)
          </label>
        ) : null}
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={(open) => !open && !start.isPending && setAsking(false)}
        title="Check protected backups again?"
        description="The passphrase opens them for this check only and is not kept. Nothing in the folder is changed."
        confirmLabel="Check stored backups again"
        confirmVariant="primary"
        loading={start.isPending}
        onConfirm={() => passphrase !== "" && start.mutate({ scope, passphrase })}
      >
        <RestorePassphrase value={passphrase} onChange={setPassphrase} problem={undefined} earlier={false} right={protection?.right} />
      </ConfirmDialog>
    </div>
  );
}
