/**
 * Portable drives: take Outpost and part of the library away on a USB disk that starts
 * with a double-click on another computer. Three steps, because it is a sequence:
 * where it goes, what goes on it, then a look at exactly what will be written.
 */
import {
  type CollectionsResponse,
  type ContactListResponse,
  type DocumentFacets,
  formatBytes,
  type JobDto,
  type JobResponse,
  listWords,
  type PortableFetchable,
  type PortableFetchOutcome,
  type PortableMapChoice,
  type PortableNamesChoice,
  type PortablePlan,
  type PortablePlatform,
  type PortableRequest,
  type PortableStatus,
} from "@outpost/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, CornerDownLeft, TriangleAlert, Usb } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Notice, Section } from "@/components/page";
import { StepList } from "@/components/step-list";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Checkbox, Progress, Skeleton } from "@/components/ui/misc";
import { useHouseholds } from "@/features/households/use-household";
import { api, errorMessage } from "@/lib/api";
import { useServerConnection, useServerEvent } from "@/lib/events";
import { notify } from "@/lib/notify";
import { usePageVisible } from "@/lib/page-visible";
import { cn, formatDate, plural } from "@/lib/utils";
import { FolderPicker, type PickedFolder } from "./folder-picker";
import { CheckRow, dialogColumn, phoneSheet, phoneSheetFooter, SwitchRow } from "./parts";
import { FetchStep, fat32Words, mapsOnDrive, totalWords, useDriveFetched } from "./portable-fetch-step";
import { type MapSizes, mapChoiceKey, mapsToGet } from "./portable-map-step";
import { namesChoiceKey, namesToGet } from "./portable-names-step";
import { RoutesToTake } from "./portable-roads-step";

const steps = ["Where", "What to take", "Also get for this drive", "Check and write"] as const;
const CHECK = steps.length - 1;

/** A drive carries every household's people and papers: with several, it says which. */
function DriveHouseholds() {
  const households = useHouseholds();
  const list = Array.isArray(households.data?.households) ? households.data.households : [];
  if (list.length < 2) return null;
  return (
    <p className="mt-3 text-small text-ink-muted" data-testid="drive-households">
      It carries every household, with its people, supplies, plans and papers: {listWords(list.map((household) => household.name))}.
    </p>
  );
}

const FINISHED = ["succeeded", "failed", "cancelled"];

/**
 * The job writing a drive, kept current from its own progress events. Only while those
 * cannot arrive (the event stream is down) is it asked for every few seconds, and not
 * while the page is hidden; when the stream comes back every query is refreshed anyway.
 */
export function usePortableJob(jobId: string | undefined) {
  const client = useQueryClient();
  const shown = usePageVisible();
  const connected = useServerConnection();
  useServerEvent("job.updated", ({ id, data }) => {
    if (jobId && id === jobId && data) client.setQueryData(["jobs", "detail", jobId], { job: data as JobDto });
  });
  return useQuery({
    queryKey: ["jobs", "detail", jobId],
    queryFn: () => api.get<JobResponse>(`/api/jobs/${jobId}`),
    enabled: Boolean(jobId),
    select: (data) => data.job,
    refetchInterval: (query) => (shown && !connected && !FINISHED.includes(query.state.data?.job.state ?? "") ? 1500 : false),
  });
}

function WizardSteps({ current }: { current: number }) {
  return (
    <>
      {/* Four steps do not fit across a phone, so there it says where you are in words. */}
      <p className="border-b border-border px-5 py-2.5 text-small text-ink-muted md:hidden">
        Step {current + 1} of {steps.length}
        <span className="mx-2 text-border-strong" aria-hidden>
          /
        </span>
        <span className="font-semibold text-ink">{steps[current]}</span>
      </p>
      <StepList steps={steps} current={current} className="gap-x-5 gap-y-1 border-b border-border px-5 py-3 max-md:hidden" />
    </>
  );
}

/**
 * Contacts on the drive or not. Left off, the drive still carries whatever was typed into
 * an emergency plan's own text, names and numbers included, by design: it says so.
 */
export function ContactsChoice({ count, take, onChange }: { count: number; take: boolean; onChange: (take: boolean) => void }) {
  if (count === 0) return null;
  return (
    <>
      <SwitchRow
        label="Contacts"
        description={`${plural(count, "contact")}. They are other people's details: leave them off a drive you will hand to someone else.`}
        checked={take}
        onCheckedChange={onChange}
      />
      {take ? null : (
        <p className="pb-2 text-small text-ink-muted">Plans are included as written, with any names and numbers typed into them.</p>
      )}
    </>
  );
}

/**
 * Whether the drive is encrypted, which only the person can say: Outpost does not encrypt a drive and cannot tell
 * that something else has. Earlier versions of pages hold words since deleted from them, so they go only then.
 */
export function EncryptedChoice({ encrypted, onChange }: { encrypted: boolean; onChange: (encrypted: boolean) => void }) {
  return (
    <>
      <SwitchRow
        label="This drive is encrypted"
        description="Turn on only for a drive locked with BitLocker, FileVault, LUKS or VeraCrypt. Outpost cannot tell, so it goes by what you say here."
        checked={encrypted}
        onCheckedChange={onChange}
      />
      <p className="pb-2 text-small text-ink-muted">
        {encrypted
          ? "Earlier versions of your pages go on the drive too, with the words you have since deleted from them."
          : "Pages go as they are now. Their earlier versions stay at home, so words you deleted from a page are not on the drive."}
      </p>
    </>
  );
}

/** The catalogue items got for the drive, in one line for the last step. */
export function fetchSummary(plan: Pick<PortablePlan, "fetch">): string {
  const toGet = plan.fetch.filter((item) => !item.alreadyOnDrive);
  const kept = plan.fetch.length - toGet.length;
  const partial = toGet.reduce((sum, item) => sum + item.partialBytes, 0);
  const parts: string[] = [];
  if (toGet.length > 0) {
    const left = toGet.map((item) => ({
      bytes: item.bytes === null ? null : Math.max(0, item.bytes - item.partialBytes),
      sizeIsEstimate: item.sizeIsEstimate,
    }));
    parts.push(`${toGet.length} to download, ${totalWords(left)}`);
  }
  if (partial > 0) parts.push(`${formatBytes(partial)} already downloaded`);
  if (kept > 0) parts.push(`${kept} kept from before`);
  return parts.join("; ");
}

/** The notes on licences of the catalogue items got for the drive, each under its title, for the last step. */
export function FetchLicenceNotes({ fetch }: { fetch: PortablePlan["fetch"] }) {
  const noted = fetch.filter((item) => item.licenseNote);
  if (noted.length === 0) return null;
  return (
    <div data-testid="fetch-licence-notes">
      <p className="text-small font-medium text-ink">Notes on licences</p>
      <ul className="mt-1 grid gap-1 text-small text-ink-muted">
        {noted.map((item) => (
          <li key={item.entryId}>
            <span className="font-medium text-ink">{item.title}</span>: {item.licenseNote}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What a finished write could not get, each with its reason. Nothing is said when everything came. */
function FetchOutcomes({ outcomes }: { outcomes: PortableFetchOutcome[] }) {
  const failed = outcomes.filter((item) => item.state === "failed");
  if (failed.length === 0) return null;
  return (
    <Notice tone="warning" icon={<TriangleAlert />} title={`${plural(failed.length, "item")} could not be got for the drive`}>
      <ul className="mt-1 grid gap-1">
        {failed.map((item) => (
          <li key={item.entryId}>
            <span className="font-medium">{item.title}</span>: {item.error}
          </li>
        ))}
      </ul>
      <p className="mt-1">The rest of the drive works. Writing it again tries these once more, continuing what was downloaded.</p>
    </Notice>
  );
}

function Fact({ label, value, strong, path }: { label: string; value: string; strong?: boolean; path?: boolean }) {
  return (
    <div
      className={cn(
        "border-b border-border py-2 last:border-b-0",
        // A path is long and has no good place to break: on a phone it goes under its label.
        path ? "grid gap-0.5 md:flex md:items-baseline md:justify-between md:gap-6" : "flex items-baseline justify-between gap-6",
      )}
    >
      <dt className="shrink-0 text-small text-ink-muted">{label}</dt>
      <dd
        className={cn(
          "min-w-0 text-small text-ink",
          path ? "font-mono text-[0.8125rem] break-all md:text-right" : "tabular text-right",
          strong && "font-semibold",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

export function Wizard({ status, onClose, startAt }: { status: PortableStatus; onClose: () => void; startAt?: string }) {
  const [step, setStep] = useState(0);
  const [folder, setFolder] = useState<PickedFolder>({ path: undefined, writable: false });
  const [platforms, setPlatforms] = useState<PortablePlatform[]>(() => (status.thisComputer ? [status.thisComputer] : ["win-x64"]));
  const [allDocuments, setAllDocuments] = useState(true);
  const [takeContacts, setTakeContacts] = useState(true);
  // Said by the person, for the drive chosen: another folder starts from "not encrypted" again.
  const [encryptedFolder, setEncryptedFolder] = useState<string>();
  const driveEncrypted = folder.path !== undefined && encryptedFolder === folder.path;
  const [collectionIds, setCollectionIds] = useState<string[]>([]);
  /** Routes held here to take: the road networks ticked. */
  const [roadNetworkIds, setRoadNetworkIds] = useState<string[]>([]);
  /** Catalogue items not held here, to download straight onto the drive. */
  const [fetchEntryIds, setFetchEntryIds] = useState<string[]>([]);
  /** Maps, and hills and heights, of ready-made areas not held here, to cut from the map source straight onto the drive. */
  const [fetchMaps, setFetchMaps] = useState<PortableMapChoice[]>([]);
  /** Lists of place names not held here, to download onto the drive and read into its own database. */
  const [fetchNames, setFetchNames] = useState<PortableNamesChoice[]>([]);
  /** What the map source said each of them is, when Check size was pressed: the same whichever drive is chosen. */
  const [mapSizes, setMapSizes] = useState<MapSizes>({});
  /** The drive whose earlier fetches have been ticked: once for each drive, and after that the person decides. */
  const [tickedFor, setTickedFor] = useState<string>();
  /** Going on although what the drive already holds could not be read. */
  const [earlierLeftOut, setEarlierLeftOut] = useState(false);
  // Another drive: its own choice, from nothing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset whenever the folder changes
  useEffect(() => {
    setFetchEntryIds([]);
    setFetchMaps([]);
    setFetchNames([]);
    setTickedFor(undefined);
    setEarlierLeftOut(false);
  }, [folder.path]);
  const [replaceExisting, setReplaceExisting] = useState(false);
  /** Undefined until the person chooses: then the server's default (remove when this write leaves off what the drive carried). */
  const [removeEarlier, setRemoveEarlier] = useState<boolean>();
  const [jobId, setJobId] = useState<string>();

  const collections = useQuery({ queryKey: ["collections", "all"], queryFn: () => api.get<CollectionsResponse>("/api/collections") });
  const facets = useQuery({ queryKey: ["documents", "facets"], queryFn: () => api.get<DocumentFacets>("/api/documents/facets") });
  const contacts = useQuery({
    queryKey: ["contacts", "count"],
    queryFn: () => api.get<ContactListResponse>("/api/contacts", { limit: 1 }),
  });

  const installed = collections.data?.collections ?? [];
  // Shared with the step that lists them: the same queries, read from the cache.
  const fetchable = useQuery({
    queryKey: ["portable", "fetchable"],
    queryFn: () => api.get<PortableFetchable>("/api/portable/fetchable"),
    enabled: step >= 2,
  });
  const fetchedBefore = useDriveFetched(step >= 2 ? folder.path : undefined);
  // What an earlier write got for this drive is ticked here, not by the step that shows it, so that it
  // is in the plan however soon the person goes on, and ticked only once however often they come back.
  useEffect(() => {
    if (!fetchedBefore.data || !folder.path || tickedFor === folder.path) return;
    setTickedFor(folder.path);
    // A map is named by its area, not by an entry of the catalogue.
    const earlier = fetchedBefore.data.fetched.filter((item) => !item.map && !item.names).map((item) => item.entryId);
    const earlierNames = fetchedBefore.data.fetched.flatMap((item) => (item.names ? [item.names] : []));
    if (earlierNames.length > 0) {
      setFetchNames((list) => [...list, ...earlierNames.filter((names) => !list.some((choice) => choice.dataset === names.dataset))]);
    }
    if (earlier.length > 0) setFetchEntryIds((list) => [...new Set([...list, ...earlier])]);
    const earlierMaps = fetchedBefore.data.fetched.flatMap((item) => (item.map ? [item.map] : []));
    if (earlierMaps.length > 0) {
      setFetchMaps((list) => [...list, ...earlierMaps.filter((map) => !list.some((choice) => mapChoiceKey(choice) === mapChoiceKey(map)))]);
    }
  }, [fetchedBefore.data, folder.path, tickedFor]);
  const heldMaps = useMemo(() => mapsOnDrive(fetchedBefore.data), [fetchedBefore.data]);
  // A map to download goes with the size the map source gave for it; one kept on the drive needs none.
  const mapsRequested = useMemo<PortableMapChoice[]>(
    () =>
      fetchMaps.map((choice) => {
        const size = heldMaps.has(mapChoiceKey(choice)) ? undefined : mapSizes[mapChoiceKey(choice)];
        return size === undefined
          ? { regionId: choice.regionId, part: choice.part }
          : { regionId: choice.regionId, part: choice.part, sizeBytes: size };
      }),
    [fetchMaps, heldMaps, mapSizes],
  );
  // The plan checks the drive's room against those sizes, so the step is not left before each is known.
  const namesRequested = useMemo<PortableNamesChoice[]>(
    () =>
      fetchNames.map((choice) => {
        const size = heldMaps.has(namesChoiceKey(choice)) ? undefined : mapSizes[namesChoiceKey(choice)];
        return size === undefined ? { dataset: choice.dataset } : { dataset: choice.dataset, sizeBytes: size };
      }),
    [fetchNames, heldMaps, mapSizes],
  );
  const mapsUnsized =
    mapsToGet(fetchMaps, heldMaps).some((choice) => mapSizes[mapChoiceKey(choice)] === undefined) ||
    namesToGet(fetchNames, heldMaps).some((choice) => mapSizes[namesChoiceKey(choice)] === undefined);
  const referenceToGet = new Set([
    ...(fetchable.data?.groups ?? []).flatMap((group) =>
      group.entries.filter((entry) => entry.kind === "reference").map((entry) => entry.id),
    ),
    ...(fetchedBefore.data?.fetched ?? []).filter((item) => item.kind === "reference").map((item) => item.entryId),
  ]);
  // Reference collections are only readable with kiwix-serve beside them.
  const takesReference =
    installed.some((item) => item.kind === "zim" && collectionIds.includes(item.id)) || fetchEntryIds.some((id) => referenceToGet.has(id));
  const request = useMemo<PortableRequest>(
    () => ({
      targetPath: folder.path ?? "",
      platforms,
      collectionIds,
      roadNetworkIds,
      documents: allDocuments ? "all" : "none",
      contacts: takeContacts ? "all" : "none",
      driveEncrypted,
      reader: takesReference,
      replaceExisting,
      fetchEntryIds,
      fetchMaps: mapsRequested,
      fetchNames: namesRequested,
      ...(removeEarlier === undefined ? {} : { earlierCopy: removeEarlier ? ("remove" as const) : ("keep" as const) }),
    }),
    [
      folder.path,
      platforms,
      collectionIds,
      roadNetworkIds,
      allDocuments,
      takeContacts,
      driveEncrypted,
      takesReference,
      replaceExisting,
      removeEarlier,
      fetchEntryIds,
      mapsRequested,
      namesRequested,
    ],
  );

  const plan = useQuery({
    queryKey: ["portable", "plan", request],
    queryFn: () => api.post<PortablePlan>("/api/portable/plan", request),
    enabled: step === CHECK && Boolean(folder.path) && !jobId,
    staleTime: 0,
    gcTime: 0,
  });

  const start = useMutation({
    mutationFn: () => api.post<{ job: JobDto }>("/api/portable/build", request),
    onSuccess: (data) => setJobId(data.job.id),
  });

  const client = useQueryClient();
  const removeCopy = useMutation({
    mutationFn: (name: string) => api.post("/api/portable/earlier-copies/remove", { targetPath: request.targetPath, name }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["portable", "plan"] }),
  });

  const job = usePortableJob(jobId);
  const cancel = useMutation({
    mutationFn: () => api.post(`/api/jobs/${jobId}/cancel`),
    onError: (error) => notify.error(errorMessage(error)),
  });

  const toggle = <T,>(list: T[], value: T, on: boolean) => (on ? [...new Set([...list, value])] : list.filter((item) => item !== value));
  const data = plan.data;
  // Until what the drive already holds is known (or the person chose to go on without it), an update would drop it.
  const earlierUnread = fetchedBefore.isError && !earlierLeftOut;
  // Nor can the step be left while the drive is still being asked.
  const earlierPending = Boolean(folder.path) && (fetchedBefore.isPending || (fetchedBefore.isSuccess && tickedFor !== folder.path));
  const blocked = !data || data.problems.length > 0 || (data.target.isOutpostDrive && !replaceExisting) || earlierUnread;

  // ── While writing, and afterwards ──
  if (jobId) {
    const current = job.data;
    const fraction = current?.progress.total ? current.progress.current / current.progress.total : undefined;
    const finished = current?.state === "succeeded";
    const stopped = current?.state === "failed" || current?.state === "cancelled";
    return (
      <>
        <DialogBody className={dialogColumn}>
          {finished ? (
            <>
              <Notice tone="success" icon={<CircleCheck />} title="The drive is ready">
                Eject it before unplugging it. On another computer, open the folder and start Outpost:
              </Notice>
              <dl>
                <Fact label="Mac" value="Double-click “Start Outpost.command”" />
                <Fact label="Windows" value="Double-click “Start Outpost.bat”" />
                <Fact label="Linux" value="Run “sh start-outpost.sh” in a terminal" />
              </dl>
              <FetchOutcomes outcomes={(current?.result?.fetched as PortableFetchOutcome[] | undefined) ?? []} />
              <p className="text-small text-ink-muted">
                A README on the drive repeats this. Notes and documents added while running from the drive are saved on the drive. When it
                comes home, bring them back from Storage with “Bring back changes from a drive”.
              </p>
            </>
          ) : stopped ? (
            <Notice
              tone="danger"
              icon={<CircleAlert />}
              title={current?.state === "cancelled" ? "Writing was cancelled" : "The drive could not be finished"}
            >
              {current?.error ?? "Files already copied are still on the drive. Writing it again continues from there."}
            </Notice>
          ) : (
            <div>
              <div className="mb-2 flex items-baseline justify-between gap-4">
                <p className="text-small font-medium text-ink">{current?.progress.message ?? "Getting ready"}</p>
                {current?.progress.total ? (
                  <p className="tabular text-small text-ink-muted">
                    {formatBytes(current.progress.current)} of {formatBytes(current.progress.total)}
                  </p>
                ) : null}
              </div>
              <Progress value={fraction} tone="lamp" label="Writing the drive" />
              <p className="mt-3 text-small text-ink-muted">
                Keep the drive plugged in. You can close this window; the work carries on and shows under Downloads and tasks.
              </p>
            </div>
          )}
        </DialogBody>
        <DialogFooter className={phoneSheetFooter}>
          {finished || stopped ? null : (
            <>
              <Button onClick={() => cancel.mutate()} loading={cancel.isPending}>
                Cancel writing
              </Button>
              <Button onClick={onClose}>Close</Button>
            </>
          )}
          {finished || stopped ? (
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          ) : null}
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <WizardSteps current={step} />
      <DialogBody className={dialogColumn}>
        {step === 0 ? (
          <>
            <FolderPicker label="Folder on the drive" onChange={setFolder} newFolderSuggestion="Outpost" startAt={startAt} />
            <p className="text-small text-ink-muted">
              Choose an empty folder, make a new one, or pick a folder that is already an Outpost drive to update it. Outpost writes only
              inside this folder. exFAT is the best format for a drive used on Mac, Windows and Linux.
            </p>
          </>
        ) : null}

        {step === 1 ? (
          <>
            <fieldset>
              <legend className="text-small font-semibold text-ink">Computers it should start on</legend>
              <p className="mt-0.5 text-small text-ink-muted">
                Each adds a small program that runs Outpost there, about 50 MB to download once and 110 MB on the drive.
              </p>
              <ul className="mt-1 divide-y divide-border border-y border-border">
                {status.platforms.map((item) => (
                  <CheckRow
                    key={item.platform}
                    id={`platform-${item.platform}`}
                    checked={platforms.includes(item.platform)}
                    onChange={(on) => setPlatforms((list) => toggle(list, item.platform, on))}
                    title={item.platform === status.thisComputer ? `${item.label} (like this one)` : item.label}
                    trailing={item.cached ? "Ready" : `Downloads from ${status.runtimeSource}`}
                  />
                ))}
              </ul>
            </fieldset>

            <fieldset>
              <legend className="text-small font-semibold text-ink">What goes on it</legend>
              <p className="mt-0.5 text-small text-ink-muted">Your notes, tags, saved places and settings always come along.</p>
              <div className="mt-3 border-y border-border py-1.5">
                <SwitchRow
                  label="All documents"
                  description={
                    facets.data ? `${plural(facets.data.total, "document")}, ${formatBytes(facets.data.totalBytes)}` : "Counting…"
                  }
                  checked={allDocuments}
                  onCheckedChange={setAllDocuments}
                />
                {contacts.data ? <ContactsChoice count={contacts.data.all} take={takeContacts} onChange={setTakeContacts} /> : null}
                <EncryptedChoice encrypted={driveEncrypted} onChange={(on) => setEncryptedFolder(on ? folder.path : undefined)} />
              </div>
              <DriveHouseholds />

              {collections.isPending ? (
                <div className="mt-3 grid gap-2" aria-busy>
                  <Skeleton />
                  <Skeleton className="w-2/3" />
                </div>
              ) : installed.length === 0 ? (
                <p className="mt-3 text-small text-ink-muted">
                  No collections or maps are installed yet. You can make a drive now and update it after downloading some.
                </p>
              ) : (
                <>
                  <div className="mt-4 flex items-center justify-between gap-4">
                    <span className="text-small font-medium text-ink">Collections and maps</span>
                    <button
                      type="button"
                      className="text-small text-primary underline underline-offset-2 max-md:-mr-2 max-md:min-h-11 max-md:px-2 md:pointer-coarse:-mr-2 md:pointer-coarse:min-h-11 md:pointer-coarse:px-2"
                      onClick={() =>
                        setCollectionIds(
                          collectionIds.length === installed.length
                            ? []
                            : installed.filter((item) => item.locationAvailable).map((item) => item.id),
                        )
                      }
                    >
                      {collectionIds.length === installed.length ? "Choose none" : "Choose all"}
                    </button>
                  </div>
                  <ul className="mt-1 divide-y divide-border border-y border-border">
                    {installed.map((item) => (
                      <CheckRow
                        key={item.id}
                        id={`collection-${item.id}`}
                        checked={collectionIds.includes(item.id)}
                        disabled={!item.locationAvailable || item.status !== "installed"}
                        onChange={(on) => setCollectionIds((list) => toggle(list, item.id, on))}
                        title={item.title}
                        detail={
                          !item.locationAvailable
                            ? `On ${item.locationName}, which is not connected`
                            : item.status !== "installed"
                              ? `Not available: ${item.status}`
                              : undefined
                        }
                        trailing={formatBytes(item.sizeBytes)}
                      />
                    ))}
                  </ul>
                </>
              )}
              <RoutesToTake chosen={roadNetworkIds} onChange={setRoadNetworkIds} />
            </fieldset>
          </>
        ) : null}

        {step === 2 ? (
          <FetchStep
            targetPath={folder.path}
            chosen={fetchEntryIds}
            onChange={setFetchEntryIds}
            maps={fetchMaps}
            onMapsChange={setFetchMaps}
            mapSizes={mapSizes}
            onMapSizes={setMapSizes}
            names={fetchNames}
            onNamesChange={setFetchNames}
            earlierLeftOut={earlierLeftOut}
            onLeaveEarlierOut={() => setEarlierLeftOut(true)}
          />
        ) : null}

        {step === CHECK ? (
          plan.isPending ? (
            <div className="grid gap-2" aria-busy>
              <Skeleton className="h-9" />
              <Skeleton className="h-9" />
              <Skeleton className="h-9" />
            </div>
          ) : plan.isError ? (
            <Notice tone="danger" icon={<CircleAlert />} title="This folder cannot be used">
              {errorMessage(plan.error)}
            </Notice>
          ) : data ? (
            <>
              <dl>
                <Fact label="Folder" value={data.target.path} path />
                <Fact label="Starts on" value={data.runtimes.map((runtime) => runtime.label).join(", ")} />
                <Fact
                  label="Documents"
                  value={
                    data.documents.count === 0
                      ? "None"
                      : `${plural(data.documents.count, "document")}, ${formatBytes(data.documents.bytes)}`
                  }
                />
                <Fact
                  label="Collections and maps"
                  value={
                    data.collections.length === 0
                      ? "None"
                      : `${data.collections.length}, ${formatBytes(data.collections.reduce((sum, item) => sum + item.bytes, 0))}`
                  }
                />
                <Fact
                  label="Earlier versions of pages"
                  value={driveEncrypted ? "On the drive, which you said is encrypted" : "Stay at home: the drive is not encrypted"}
                />
                {data.roads.length > 0 ? (
                  <Fact
                    label="Routes"
                    value={`${data.roads.map((network) => network.name).join(", ")}, ${formatBytes(data.roads.reduce((sum, network) => sum + network.bytes, 0))}`}
                  />
                ) : null}
                {data.fetch.length > 0 ? <Fact label="Also get for this drive" value={fetchSummary(data)} /> : null}
                {data.reader.length > 0 ? (
                  <Fact
                    label="Reader for reference collections"
                    value={
                      data.reader.some((item) => item.supported)
                        ? `Included for ${data.reader
                            .filter((item) => item.supported)
                            .map((item) => item.label)
                            .join(", ")}`
                        : "Not available for the chosen computers"
                    }
                  />
                ) : null}
                <Fact label="Still to write" value={formatBytes(data.bytesToWrite)} strong />
                <Fact label="Free on the drive" value={formatBytes(data.target.freeBytes)} />
              </dl>
              <FetchLicenceNotes fetch={data.fetch} />
              {data.problems.map((problem) => (
                <Notice key={problem} tone="danger" icon={<CircleAlert />}>
                  {problem}
                </Notice>
              ))}
              {data.warnings.map((warning) => (
                <Notice key={warning} tone="warning" icon={<TriangleAlert />}>
                  {warning}
                </Notice>
              ))}
              {data.fileSystem === "fat"
                ? fat32Words(
                    data.fetch.filter((item) => !item.alreadyOnDrive).map((item) => ({ name: item.title, bytes: item.bytes })),
                    true,
                  ).map((line) => (
                    <Notice key={line} tone="warning" icon={<TriangleAlert />}>
                      {line}
                    </Notice>
                  ))
                : null}
              {data.target.isOutpostDrive ? (
                <label
                  htmlFor="replace-existing"
                  className="flex cursor-pointer items-start gap-3 rounded-panel border border-border p-3.5"
                >
                  <Checkbox
                    id="replace-existing"
                    checked={replaceExisting}
                    onCheckedChange={(value) => setReplaceExisting(value === true)}
                    aria-labelledby="replace-existing-title"
                    className="mt-0.5"
                  />
                  <span className="min-w-0 text-small text-ink">
                    <span id="replace-existing-title" className="font-medium">
                      Replace the notes and library index on this drive
                    </span>
                    <span className="mt-0.5 block text-ink-muted">
                      It was last written on {data.target.lastWritten ? formatDate(Date.parse(data.target.lastWritten)) : "an earlier date"}
                      . If anything was written on the drive since then, bring it back first (Storage, “Bring back changes from a drive”):
                      updating does not do that. What the drive holds now is moved into a dated folder on the drive, not deleted, and can
                      still be brought back from there.
                    </span>
                  </span>
                </label>
              ) : null}
              {data.target.isOutpostDrive ? (
                <label htmlFor="remove-earlier" className="flex cursor-pointer items-start gap-3 rounded-panel border border-border p-3.5">
                  <Checkbox
                    id="remove-earlier"
                    checked={removeEarlier ?? data.earlierCopies.removeByDefault}
                    onCheckedChange={(value) => setRemoveEarlier(value === true)}
                    aria-labelledby="remove-earlier-title"
                    className="mt-0.5"
                  />
                  <span className="min-w-0 text-small text-ink">
                    <span id="remove-earlier-title" className="font-medium">
                      Remove the earlier copy
                    </span>
                    <span className="mt-0.5 block text-ink-muted">
                      The copy of the drive’s data kept on the drive still holds everything that was on it before
                      {data.earlierCopies.leftOff.length > 0
                        ? `, the ${data.earlierCopies.leftOff.join(" and ")} this write leaves off among it`
                        : ""}
                      . Removed once the new copy is in place, with any earlier copies before it; anything written on the drive and not yet
                      brought back goes with it.
                    </span>
                  </span>
                </label>
              ) : null}
              {data.earlierCopies.copies.length > 0 ? (
                <div data-testid="earlier-copies">
                  <p className="text-small font-medium text-ink">Earlier copies on this drive</p>
                  <ul className="mt-1 divide-y divide-border">
                    {data.earlierCopies.copies.map((copy) => (
                      <li key={copy.name} className="flex items-center justify-between gap-3 py-2 text-small">
                        <span className="min-w-0 text-ink">
                          Kept {formatDate(Date.parse(copy.savedAt))}
                          <span className="block truncate font-mono text-[0.8125rem] text-ink-muted">{copy.name}</span>
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={removeCopy.isPending && removeCopy.variables === copy.name}
                          onClick={() => removeCopy.mutate(copy.name)}
                        >
                          Remove
                        </Button>
                      </li>
                    ))}
                  </ul>
                  {removeCopy.isError ? <Notice tone="danger">{errorMessage(removeCopy.error)}</Notice> : null}
                </div>
              ) : null}
              {start.isError ? <Notice tone="danger">{errorMessage(start.error)}</Notice> : null}
            </>
          ) : null
        ) : null}
      </DialogBody>
      <DialogFooter className={cn("justify-between", phoneSheetFooter)}>
        <Button variant="ghost" onClick={step === 0 ? onClose : () => setStep(step - 1)}>
          {step === 0 ? "Cancel" : "Back"}
        </Button>
        {step < CHECK ? (
          <Button
            variant="primary"
            disabled={
              step === 0
                ? !folder.path || !folder.writable
                : platforms.length === 0 || (step === 2 && (earlierUnread || earlierPending || mapsUnsized))
            }
            onClick={() => setStep(step + 1)}
          >
            Continue
          </Button>
        ) : (
          <Button variant="primary" disabled={blocked} loading={start.isPending} onClick={() => start.mutate()}>
            Write drive
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

export function PortableDriveSection() {
  const [open, setOpen] = useState(false);
  const status = useQuery({ queryKey: ["portable", "status"], queryFn: () => api.get<PortableStatus>("/api/portable/status") });

  // "Update this drive", from the end of a merge: the wizard opens at that drive's folder.
  const [params, setParams] = useSearchParams();
  const updating = params.get("update-drive") ?? undefined;
  const [startAt, setStartAt] = useState<string>();
  useEffect(() => {
    if (!updating) return;
    setStartAt(updating);
    setOpen(true);
    setParams(
      (current) => {
        current.delete("update-drive");
        return current;
      },
      { replace: true },
    );
  }, [updating, setParams]);

  // A fresh wizard each time it is opened.
  const [session, setSession] = useState(0);
  useEffect(() => {
    if (open) setSession((value) => value + 1);
  }, [open]);

  return (
    <Section
      title="Take it with you"
      description="Put Outpost and part of your library on a USB drive that runs on another computer with nothing to install."
    >
      <div className="flex max-w-[70ch] flex-wrap items-start gap-x-6 gap-y-3">
        <p className="min-w-[min(16rem,100%)] flex-1 text-small text-ink-muted">
          {status.data?.runningFromDrive
            ? "This Outpost is running from a portable drive. You can make another drive from it."
            : "The drive holds its own copy of the app, your notes, and the documents, collections and maps you choose. Plug it in, double-click, and it opens in the browser, with no network needed. What you write on it while away can be brought back here afterwards."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => {
              setStartAt(undefined);
              setOpen(true);
            }}
            disabled={!status.data}
          >
            <Usb /> Make a portable drive
          </Button>
          <Button asChild>
            <Link to="/storage/merge">
              <CornerDownLeft /> Bring back changes from a drive
            </Link>
          </Button>
        </div>
      </div>
      {status.data && !status.data.packagedAppAvailable ? (
        <Notice tone="info" className="mt-4 max-w-[70ch]">
          This Outpost is running from source code, so it has no packaged app to copy yet. Run{" "}
          <span className="font-mono text-[0.8125rem]">node scripts/build-app.mjs</span> once, then come back.
        </Notice>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Make a portable drive" size="lg" className={phoneSheet}>
          {status.data ? <Wizard key={session} status={status.data} onClose={() => setOpen(false)} startAt={startAt} /> : null}
        </DialogContent>
      </Dialog>
    </Section>
  );
}
