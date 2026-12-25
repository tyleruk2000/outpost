import {
  BACKUP_KEEP_MAX,
  type BackupSchedule,
  type BackupScheduleSettings,
  type BackupStagedResponse,
  type BackupStatus,
  formatBytes,
  type JobDto,
  type StoredBackup,
  type StoredBackupsResponse,
  weekdayName,
} from "@outpost/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CircleAlert, DatabaseBackup, Download, Ellipsis, FlaskConical, Lock, LockOpen, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { OnThisPi } from "@/components/on-this-pi";
import { ErrorState, Notice, Rows } from "@/components/page";
import { NumberSetting, SettingRow, SettingsSection } from "@/components/settings/parts";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Badge, Progress, Segmented, Select, Skeleton } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { useServerEvent } from "@/lib/events";
import { notify } from "@/lib/notify";
import { useStorage } from "@/lib/queries";
import { formatDateTime } from "@/lib/utils";
import { passphraseProblem, RestorePassphrase } from "./backup-protection";
import { RecheckPart } from "./backup-recheck";
import {
  backupSummary,
  checkedText,
  checkText,
  damagedLine,
  kindText,
  madeByText,
  protectionText,
  retryText,
  scheduleText,
  stagedText,
  waitingTitle,
} from "./backup-text";
import { RestoreTestPart } from "./restore-test";
import { RESTORE_LABEL, RestoreWords } from "./restore-words";

const OFF = "off";
/** Monday first, as the week is written here. */
const DAYS = [1, 2, 3, 4, 5, 6, 0];

/** A time of day that saves when the person leaves the field or presses Enter. */
function TimeSetting({ id, value, disabled, onSave }: { id: string; value: string; disabled: boolean; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft)) return setDraft(value);
    if (draft !== value) onSave(draft);
  };
  return (
    <Input
      id={id}
      type="time"
      value={draft}
      disabled={disabled}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => event.key === "Enter" && (event.target as HTMLInputElement).blur()}
      className="tabular w-36"
    />
  );
}

/**
 * Backups made on a schedule and kept on a storage location: where, how often and how
 * many, how things stand, and the backups that are there now.
 */
export function AutomaticBackups() {
  const client = useQueryClient();
  const storage = useStorage();
  const schedule = useQuery({ queryKey: ["backup", "schedule"], queryFn: () => api.get<BackupSchedule>("/api/backup/schedule") });
  // Shared with the Backup section above: whether backups are protected changes what is said about where they are kept.
  const status = useQuery({ queryKey: ["backup", "status"], queryFn: () => api.get<BackupStatus>("/api/backup/status") });
  const protection = status.data?.protection;
  const refresh = () => client.invalidateQueries({ queryKey: ["backup"] });
  // A location coming or going changes whether backups can be made and which are there to
  // list; each step of a backup under way changes the rest of what is said here.
  useServerEvent("storage.changed", () => {
    for (const key of ["schedule", "stored"]) void client.invalidateQueries({ queryKey: ["backup", key] });
  });
  useServerEvent("job.updated", ({ data }) => {
    const type = (data as JobDto | undefined)?.type;
    if (type === "backup.run" || type === "backup.test-restore" || type === "backup.recheck") void refresh();
  });

  const save = useMutation({
    mutationFn: (patch: Partial<BackupScheduleSettings>) => api.patch<BackupSchedule>("/api/backup/schedule", patch),
    onSuccess: (data) => {
      client.setQueryData(["backup", "schedule"], data);
      return client.invalidateQueries({ queryKey: ["backup", "stored"] });
    },
    onError: (error) => notify.error(errorMessage(error)),
  });
  const run = useMutation({
    mutationFn: () => api.post<{ job: JobDto }>("/api/backup/run"),
    onSuccess: refresh,
    onError: (error) => notify.error(errorMessage(error)),
  });

  const data = schedule.data;
  const settings = data?.settings;
  const on = Boolean(settings?.locationId);
  const locations = storage.data?.locations ?? [];
  const busy = save.isPending;

  return (
    <SettingsSection
      id="automatic-backups"
      title="Automatic backups"
      description="The same backup, made on a schedule and kept on storage you choose. Each one is read back and checked after it is written."
    >
      {schedule.isPending ? (
        <div className="grid gap-4" aria-busy>
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : schedule.isError || !data || !settings ? (
        <ErrorState error={schedule.error} onRetry={() => schedule.refetch()} />
      ) : (
        <>
          {on ? (
            <div>
              <p className="text-small text-ink">{backupSummary(data)}</p>
              {data.active ? (
                <div className="mt-2">
                  <Progress tone="lamp" label="Backup" />
                  <p className="mt-1.5 text-small text-ink-muted">
                    {data.active.state === "paused" ? "Paused" : (data.active.progress.message ?? "Waiting for its turn")}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {data.waiting ? (
            <Notice
              tone={data.waiting.reason === "failed" ? "danger" : "warning"}
              icon={<CircleAlert aria-hidden />}
              title={waitingTitle(data.waiting)}
            >
              {data.waiting.message}
              {data.waiting.reason === "failed" ? ` ${retryText(data.waiting)}` : ""}
            </Notice>
          ) : on && data.location && !data.location.connected ? (
            // Said before a backup is missed, not only once one is overdue.
            <Notice tone="warning" icon={<CircleAlert aria-hidden />} title={`“${data.location.name}” is not connected`}>
              Backups wait until it is back. Plug the drive in or reconnect the share, or choose another location below.
            </Notice>
          ) : data.lastFailure && !data.active ? (
            <Notice tone="danger" icon={<CircleAlert aria-hidden />} title={`A backup failed on ${formatDateTime(data.lastFailure.at)}`}>
              {data.lastFailure.message}
            </Notice>
          ) : null}

          <SettingRow
            htmlFor="backup-location"
            label="Keep backups on"
            hint={
              <>
                Outpost writes them to a folder named{" "}
                <span className="font-mono text-[0.8125rem] text-ink [overflow-wrap:anywhere]">{data.folder}</span> on the location you
                choose, and nowhere else.{" "}
                {protection?.on
                  ? "Backups are encrypted with your passphrase: anyone who can open that folder can copy them and see when each was made, and cannot read them without it."
                  : "A backup holds your notes, saved places and settings as they are, not encrypted: anyone who can open that folder can read them, so choose storage you trust."}
              </>
            }
            control={
              <Select
                id="backup-location"
                value={settings.locationId ?? OFF}
                disabled={busy}
                onChange={(value) => save.mutate({ locationId: value === OFF ? null : value })}
                className="w-64 max-w-full"
                options={[
                  { value: OFF, label: "Off", description: on ? "Backups already made stay where they are" : undefined },
                  ...(settings.locationId && !data.location
                    ? [{ value: settings.locationId, label: "A location that was removed", disabled: true }]
                    : []),
                  ...locations.map((location) => ({
                    value: location.id,
                    label: location.name,
                    description: location.status === "available" ? undefined : "Not connected",
                    disabled: location.status !== "available" && location.id !== settings.locationId,
                  })),
                ]}
              />
            }
          />

          {on ? (
            <>
              <SettingRow
                label="How often"
                hint={`${scheduleText(settings)}, by the clock of the computer Outpost runs on. If Outpost is off or the location is not connected then, the backup is made as soon as both are back.`}
                control={
                  <span className="flex flex-wrap items-center justify-end gap-2">
                    <Segmented
                      label="How often"
                      value={settings.frequency}
                      onChange={(frequency) => save.mutate({ frequency })}
                      options={[
                        { value: "daily", label: "Daily" },
                        { value: "weekly", label: "Weekly" },
                      ]}
                    />
                    {settings.frequency === "weekly" ? (
                      <Select
                        aria-label="Day of the week"
                        value={String(settings.weekday)}
                        // Not disabled while the choice saves: a list that closes onto a disabled button drops the keyboard's
                        // place to the top of the page (owner's review, 24 Nov 2026). A second choice simply saves again.
                        onChange={(value) => save.mutate({ weekday: Number(value) })}
                        className="w-36"
                        options={DAYS.map((day) => ({ value: String(day), label: weekdayName(day) }))}
                      />
                    ) : null}
                  </span>
                }
              />
              <SettingRow
                htmlFor="backup-time"
                label="Time"
                control={<TimeSetting id="backup-time" value={settings.time} disabled={busy} onSave={(time) => save.mutate({ time })} />}
              />
              <SettingRow
                htmlFor="backup-keep"
                label="How many to keep"
                hint={
                  <>
                    The newest {settings.keep} scheduled {settings.keep === 1 ? "backup" : "backups"} and the newest {settings.keep} started
                    by hand are kept. Older ones are deleted after each backup; no other file in the folder is ever touched, nor another
                    Outpost's backups kept there.
                    {data.right.allowed ? "" : " Keeping fewer can only be set at the computer Outpost runs on."}
                  </>
                }
                control={
                  <NumberSetting
                    id="backup-keep"
                    value={settings.keep}
                    min={1}
                    max={BACKUP_KEEP_MAX}
                    disabled={busy}
                    onSave={(keep) => save.mutate({ keep })}
                    unit="of each"
                  />
                }
              />
              <SettingRow
                label="Make one now"
                hint={
                  data.location?.connected === false
                    ? `Waits for “${data.location.name}” to be connected. Does not change when the next scheduled one is made.`
                    : "Does not change when the next scheduled one is made."
                }
                control={
                  <Button onClick={() => run.mutate()} loading={run.isPending} disabled={Boolean(data.active) || !data.location?.connected}>
                    <DatabaseBackup /> Back up now
                  </Button>
                }
              />
              {data.location ? <StoredBackups schedule={data} locationName={data.location.name} protection={protection} /> : null}
              {data.location ? <RestoreTestPart schedule={data} /> : null}
            </>
          ) : null}
        </>
      )}
    </SettingsSection>
  );
}

/** The backups on the chosen location: download one, restore one, delete one. */
function StoredBackups({
  schedule,
  locationName,
  protection,
}: {
  schedule: BackupSchedule;
  locationName: string;
  protection: BackupStatus["protection"] | undefined;
}) {
  const client = useQueryClient();
  const stored = useQuery({ queryKey: ["backup", "stored"], queryFn: () => api.get<StoredBackupsResponse>("/api/backup/stored") });
  const [restoring, setRestoringBackup] = useState<StoredBackup>();
  const [deleting, setDeleting] = useState<StoredBackup>();
  /** A protected backup to test, while its passphrase is asked for. */
  const [testing, setTesting] = useState<StoredBackup>();
  const [testPassphrase, setTestPassphrase] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [problem, setProblem] = useState<string>();
  const setRestoring = (backup: StoredBackup | undefined) => {
    setPassphrase("");
    setProblem(undefined);
    setRestoringBackup(backup);
  };
  /** A protected backup cannot be opened from a device that may not send its passphrase. */
  const cannotOpen = Boolean(restoring?.protected) && protection?.right.allowed === false;
  const refresh = () => client.invalidateQueries({ queryKey: ["backup"] });
  const allowed = schedule.right.allowed;

  const restore = useMutation({
    mutationFn: (backup: StoredBackup) =>
      api.post<BackupStagedResponse>(
        `/api/backup/stored/${encodeURIComponent(backup.name)}/restore`,
        backup.protected ? { passphrase } : undefined,
      ),
    onSuccess: (staged) => {
      setRestoring(undefined);
      toast.success(stagedText(staged.createdAt, staged.supervised));
      return refresh();
    },
    onError: (error) => {
      // A passphrase that was wrong is said beside the field, and the dialog stays for another try.
      if (passphraseProblem(error)) return setProblem(errorMessage(error));
      setRestoring(undefined);
      notify.error(errorMessage(error));
    },
  });
  const test = useMutation({
    mutationFn: ({ backup, passphrase: typed }: { backup: StoredBackup; passphrase?: string }) =>
      api.post<{ job: JobDto }>(
        `/api/backup/stored/${encodeURIComponent(backup.name)}/test`,
        typed === undefined ? undefined : { passphrase: typed },
      ),
    onSuccess: () => {
      setTesting(undefined);
      setTestPassphrase("");
      toast.success("Testing a restore. Nothing here is changed; the result is shown below the list.");
      return refresh();
    },
    onError: (error) => {
      setTesting(undefined);
      notify.error(errorMessage(error));
    },
  });
  const startTest = (backup: StoredBackup) => (backup.protected ? setTesting(backup) : test.mutate({ backup }));
  const remove = useMutation({
    mutationFn: (backup: StoredBackup) => api.delete(`/api/backup/stored/${encodeURIComponent(backup.name)}`),
    onSuccess: () => {
      setDeleting(undefined);
      return refresh();
    },
    onError: (error) => {
      setDeleting(undefined);
      notify.error(errorMessage(error));
    },
  });

  const backups = stored.data?.backups ?? [];
  const network = schedule.location?.network;
  const damaged = damagedLine(backups, network);
  return (
    <div className="grid gap-6">
      <div>
        <h3 className="text-small font-medium text-ink">Backups on {locationName}</h3>
        {damaged ? (
          <Notice tone="danger" icon={<CircleAlert aria-hidden />} title={damaged} className="mt-2">
            Each is marked Found damaged below. They are kept, not counted as backups, and not deleted automatically: delete them by hand
            once you have a good backup.
          </Notice>
        ) : null}
        {stored.isPending ? (
          <div className="mt-3 grid gap-3" aria-busy>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : stored.isError ? (
          <div className="mt-3">
            <ErrorState error={stored.error} onRetry={() => stored.refetch()} />
          </div>
        ) : !stored.data.available ? (
          <p className="mt-1 text-small text-ink-muted">They cannot be listed now. {stored.data.reason}</p>
        ) : backups.length === 0 ? (
          <p className="mt-1 text-small text-ink-muted">
            None yet. The first is made at the next scheduled time, or now if you choose <span className="text-ink">Back up now</span>.
          </p>
        ) : (
          <>
            <Rows className="mt-3">
              {backups.map((backup) => {
                const check = checkText[backup.check];
                const checked = checkedText(backup, network);
                // Read through memory: verified, but a weaker check, and shown so.
                const tone = backup.check === "verified" && backup.readFrom === "memory" ? "warning" : check.tone;
                const maker = madeByText(backup);
                const made = formatDateTime(backup.createdAt);
                return (
                  <li key={backup.name} className="flex items-start gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="tabular text-small font-medium text-ink">{made}</span>
                        <Badge tone={tone}>
                          {backup.check === "verified" ? <Check aria-hidden /> : <CircleAlert aria-hidden />} {check.label}
                        </Badge>
                        <Badge tone="neutral">
                          {backup.protected ? <Lock aria-hidden /> : <LockOpen aria-hidden />}{" "}
                          {backup.protected ? "Protected" : "Not protected"}
                        </Badge>
                        {maker ? <Badge tone="neutral">{maker.label}</Badge> : null}
                      </p>
                      <p className="tabular mt-0.5 text-small text-ink-muted">
                        {kindText[backup.kind]}
                        <span aria-hidden> · </span>
                        {formatBytes(backup.sizeBytes)}
                        {backup.appVersion ? (
                          <>
                            <span aria-hidden> · </span>
                            made by Outpost {backup.appVersion}
                          </>
                        ) : null}
                      </p>
                      {checked ? <p className="mt-0.5 text-small text-ink-muted">{checked}</p> : null}
                      {check.explain && backup.check !== "damaged" ? (
                        <p className="mt-0.5 text-small text-ink-muted">{check.explain}</p>
                      ) : null}
                      {maker ? <p className="mt-0.5 text-small text-ink-muted">{maker.explain}</p> : null}
                      {backup.check !== "unreadable" && protectionText(backup) ? (
                        <p className="mt-0.5 text-small text-ink-muted">{protectionText(backup)}</p>
                      ) : null}
                    </div>
                    <Menu>
                      <MenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" className="max-md:size-11" aria-label={`Actions for the backup of ${made}`}>
                          <Ellipsis />
                        </Button>
                      </MenuTrigger>
                      <MenuContent>
                        <MenuItem asChild>
                          <a href={`/api/backup/stored/${encodeURIComponent(backup.name)}/download`} download={backup.name}>
                            <Download /> Download
                          </a>
                        </MenuItem>
                        {backup.check !== "unreadable" && !(backup.protected && protection?.right.allowed === false) ? (
                          <MenuItem disabled={Boolean(schedule.restoreTestActive)} onSelect={() => startTest(backup)}>
                            <FlaskConical /> Test a restore
                          </MenuItem>
                        ) : null}
                        {allowed && backup.check !== "unreadable" ? (
                          <MenuItem onSelect={() => setRestoring(backup)}>
                            <RotateCcw /> {backup.check === "damaged" ? "Restore this one anyway" : "Restore this one"}
                          </MenuItem>
                        ) : null}
                        {allowed ? (
                          <>
                            <MenuSeparator />
                            <MenuItem danger onSelect={() => setDeleting(backup)}>
                              <Trash2 /> Delete
                            </MenuItem>
                          </>
                        ) : null}
                      </MenuContent>
                    </Menu>
                  </li>
                );
              })}
            </Rows>
            {allowed ? null : (
              <>
                <p className="mt-2 text-small text-ink-muted">Restoring and deleting are offered at the computer Outpost runs on.</p>
                <OnThisPi />
              </>
            )}
          </>
        )}

        <ConfirmDialog
          open={Boolean(restoring)}
          onOpenChange={(open) => !open && !restore.isPending && setRestoring(undefined)}
          title="Restore from this backup?"
          description={
            <RestoreWords
              lead={
                <>
                  The backup of <span className="font-medium text-ink">{restoring ? formatDateTime(restoring.createdAt) : ""}</span>, from{" "}
                  {locationName}, is checked first.
                  {restoring?.check === "damaged"
                    ? " It was found damaged when it was read again from where it is kept: it may not restore, or may bring back only part of what it held. Restore a backup that is verified if there is one."
                    : null}
                  {restoring?.madeBy === "another"
                    ? " It was made by another Outpost that keeps its backups in the same folder: restoring it brings that Outpost's data here."
                    : restoring?.madeBy === "unknown"
                      ? " It may have been made by another Outpost that keeps its backups in the same folder."
                      : null}
                </>
              }
            />
          }
          confirmLabel={RESTORE_LABEL}
          confirmVariant="primary"
          loading={restore.isPending}
          onConfirm={() => {
            if (!restoring || cannotOpen) return;
            if (restoring.protected && passphrase === "") return setProblem("Type the passphrase this backup was made under.");
            setProblem(undefined);
            restore.mutate(restoring);
          }}
        >
          {restoring?.protected ? (
            <RestorePassphrase
              value={passphrase}
              onChange={setPassphrase}
              problem={problem}
              earlier={restoring.currentPassphrase === false}
              right={protection?.right}
            />
          ) : null}
        </ConfirmDialog>
        <ConfirmDialog
          open={Boolean(testing)}
          onOpenChange={(open) => !open && !test.isPending && setTesting(undefined)}
          title="Test a restore of this backup?"
          description={
            <>
              The backup of <span className="font-medium text-ink">{testing ? formatDateTime(testing.createdAt) : ""}</span> is protected.
              Its passphrase opens it for the test only and is not kept. Nothing here is changed.
            </>
          }
          confirmLabel="Test a restore"
          confirmVariant="primary"
          loading={test.isPending}
          onConfirm={() => testing && testPassphrase !== "" && test.mutate({ backup: testing, passphrase: testPassphrase })}
        >
          <RestorePassphrase
            value={testPassphrase}
            onChange={setTestPassphrase}
            problem={undefined}
            earlier={testing?.currentPassphrase === false}
            right={protection?.right}
          />
        </ConfirmDialog>
        <ConfirmDialog
          open={Boolean(deleting)}
          onOpenChange={(open) => !open && setDeleting(undefined)}
          title="Delete this backup?"
          description={
            <>
              The backup of <span className="font-medium text-ink">{deleting ? formatDateTime(deleting.createdAt) : ""}</span> (
              {formatBytes(deleting?.sizeBytes)}) will be deleted from {locationName}. This cannot be undone.
            </>
          }
          confirmLabel="Delete backup"
          loading={remove.isPending}
          onConfirm={() => deleting && remove.mutate(deleting)}
        />
      </div>
      {stored.data?.available && backups.length > 0 ? <RecheckPart schedule={schedule} backups={backups} protection={protection} /> : null}
    </div>
  );
}
