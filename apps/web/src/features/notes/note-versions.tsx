/**
 * `/notes/:id/versions`: what a page said before, listed by time, one shown beside the
 * page as it is now, and put back as the newest version. Restoring keeps what the page
 * says now as a version of its own, so nothing is lost by it.
 */
import {
  formatBytes,
  type NoteDoc,
  type NoteResponse,
  type NoteSaveResponse,
  type NoteVersionDetail,
  type NoteVersionItem,
  type NoteVersionsResponse,
  type RestoreNoteVersionBody,
} from "@outpost/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, LockKeyhole } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { EmptyState, ErrorState, Notice, Page, PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Segmented, Skeleton } from "@/components/ui/misc";
import { ApiError, api, errorMessage } from "@/lib/api";
import { formatTimeOfDay } from "@/lib/clock";
import { notify } from "@/lib/notify";
import { cn, formatDateTime, formatShortDate, plural, timeAgo } from "@/lib/utils";
import { NoteEditor } from "./editor/note-editor";
import { displayTitle, noteKeys } from "./notes-data";

export const versionKeys = {
  list: (id: string) => ["notes", "versions", id] as const,
  one: (id: string, versionId: string) => ["notes", "version", id, versionId] as const,
};

const nothing = () => {};
const noSubPage = async () => undefined;

/** A page's words, read only. Keyed by the caller, since the editor takes its content once. */
function ReadOnlyPage({ noteId, title, content }: { noteId: string; title: string; content: NoteDoc }) {
  return (
    <div className="min-w-0">
      <h3 className="font-title text-heading text-ink">{displayTitle(title)}</h3>
      <div className="mt-4">
        <NoteEditor
          noteId={noteId}
          content={content}
          editable={false}
          onChange={nothing}
          onBlur={nothing}
          onEditor={nothing}
          createSubPage={noSubPage}
        />
      </div>
    </div>
  );
}

function EncryptedVersion() {
  return (
    <Notice icon={<LockKeyhole />} title="This version is encrypted">
      An encrypted page keeps only encrypted versions, which Outpost cannot read. Restore it to open it with its passphrase on the page;
      what the page says now is kept as a version first.
    </Notice>
  );
}

/**
 * Each version's date and time as its row gives it: to the minute, or to the second where
 * another version in the list was saved in the same minute, so that the rows can be told apart.
 */
function rowTimes(versions: NoteVersionItem[]): Map<string, string> {
  const seen = new Map<string, number>();
  for (const entry of versions) {
    const text = formatDateTime(entry.savedAt);
    seen.set(text, (seen.get(text) ?? 0) + 1);
  }
  return new Map(
    versions.map((entry) => {
      const text = formatDateTime(entry.savedAt);
      return [
        entry.id,
        (seen.get(text) ?? 0) > 1 ? `${formatShortDate(entry.savedAt)}, ${formatTimeOfDay(entry.savedAt, { seconds: true })}` : text,
      ];
    }),
  );
}

function VersionRow({
  version,
  time,
  selected,
  onSelect,
}: {
  version: NoteVersionItem;
  time: string;
  selected: boolean;
  onSelect(): void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex min-h-11 w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left hover:bg-surface",
          selected && "bg-primary-soft text-primary-soft-ink hover:bg-primary-soft",
        )}
      >
        <span className="tabular text-small font-medium text-ink">{time}</span>
        <span className="text-small text-ink-muted">
          {timeAgo(version.savedAt)}
          {version.encrypted ? " · encrypted" : ""}
        </span>
      </button>
    </li>
  );
}

/** `time` is the version's date and time as its row gives it, so the heading matches the row chosen. */
function Comparison({ id, version, time, now }: { id: string; version: NoteVersionDetail; time: string; now: NoteResponse["note"] }) {
  const [shown, setShown] = useState<"then" | "now">("then");
  const then = (
    <section aria-label={`As it was on ${time}`} className={cn("min-w-0", shown !== "then" && "max-lg:hidden")}>
      <p className="mb-3 text-small text-ink-muted max-lg:hidden">As it was on {time}</p>
      {version.encrypted ? (
        <EncryptedVersion />
      ) : (
        <ReadOnlyPage key={version.id} noteId={id} title={version.title} content={version.content} />
      )}
    </section>
  );
  const current = (
    <section aria-label="As it is now" className={cn("min-w-0 lg:border-l lg:border-border lg:pl-8", shown !== "now" && "max-lg:hidden")}>
      <p className="mb-3 text-small text-ink-muted max-lg:hidden">As it is now</p>
      {now.encrypted ? (
        <Notice icon={<LockKeyhole />}>The page is encrypted now. Open it to read it.</Notice>
      ) : (
        <ReadOnlyPage key={now.updatedAt} noteId={id} title={now.title} content={now.content} />
      )}
    </section>
  );
  return (
    <>
      <Segmented
        label="Which to show"
        value={shown}
        onChange={setShown}
        options={[
          { value: "then", label: "This version" },
          { value: "now", label: "Now" },
        ]}
        className="mb-5 lg:hidden"
      />
      <div className="grid gap-8 lg:grid-cols-2">
        {then}
        {current}
      </div>
    </>
  );
}

export function NoteVersionsScreen({ id }: { id: string }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const note = useQuery({ queryKey: noteKeys.detail(id), queryFn: () => api.get<NoteResponse>(`/api/notes/${id}`) });
  const list = useQuery({ queryKey: versionKeys.list(id), queryFn: () => api.get<NoteVersionsResponse>(`/api/notes/${id}/versions`) });
  const [chosen, setChosen] = useState<string | null>(null);
  const versions = list.data?.versions ?? [];
  const selectedId = chosen && versions.some((entry) => entry.id === chosen) ? chosen : (versions[0]?.id ?? null);
  const version = useQuery({
    queryKey: versionKeys.one(id, selectedId ?? ""),
    queryFn: () => api.get<{ version: NoteVersionDetail }>(`/api/notes/${id}/versions/${selectedId}`),
    enabled: selectedId !== null,
    // A version never changes once kept.
    staleTime: Number.POSITIVE_INFINITY,
  });

  const restore = useMutation({
    mutationFn: ({ versionId, ...body }: RestoreNoteVersionBody & { versionId: string }) =>
      api.post<NoteSaveResponse>(`/api/notes/${id}/versions/${versionId}/restore`, body satisfies RestoreNoteVersionBody),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: noteKeys.detail(id) });
      toast.success("Restored. What the page said before is kept as an earlier version.");
      navigate(`/notes/${id}`);
    },
    onError: (error) => notify.error(errorMessage(error)),
  });

  const title = note.data ? displayTitle(note.data.note.title) : "the page";
  const header = (
    <PageHeader
      title="Earlier versions"
      description={
        note.data
          ? `Of ${title}. Every save is kept for an hour, then the last of each hour for a day, then the last of each day.`
          : undefined
      }
      back={{ to: `/notes/${id}`, label: title }}
    />
  );

  const failed = note.error ?? list.error;
  if (failed instanceof ApiError && failed.status === 404) {
    // As the page itself says when it is not there: trying again would not bring it back, and there is no page to go back to.
    return (
      <Page width="reading">
        <h1 className="font-title text-title text-ink">This page does not exist</h1>
        <p className="mt-2 text-ink-muted">
          It may have been deleted for good, or the link may be wrong. Pages moved to the trash can still be restored.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button asChild variant="primary">
            <Link to="/notes">Go to Notes</Link>
          </Button>
          <Button asChild>
            <Link to="/notes?view=trash">Look in the trash</Link>
          </Button>
        </div>
      </Page>
    );
  }
  if (note.isError || list.isError) {
    return (
      <Page>
        {header}
        <ErrorState
          error={note.error ?? list.error}
          onRetry={() => {
            void note.refetch();
            void list.refetch();
          }}
        />
      </Page>
    );
  }
  if (note.isPending || list.isPending) {
    return (
      <Page aria-busy>
        {header}
        <div className="grid gap-8 md:grid-cols-[minmax(0,min(15rem,35%))_minmax(0,1fr)]">
          <Skeleton className="h-48" />
          <div className="space-y-3">
            <Skeleton className="h-8 w-1/2" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        </div>
      </Page>
    );
  }
  if (versions.length === 0) {
    return (
      <Page>
        {header}
        <EmptyState
          title="No earlier versions yet"
          action={
            <Button variant="primary" onClick={() => navigate(`/notes/${id}`)}>
              Back to the page
            </Button>
          }
        >
          A version is kept each time a change to the page is saved. Edit the page and its earlier versions will be listed here.
        </EmptyState>
      </Page>
    );
  }

  const selected = versions.find((entry) => entry.id === selectedId);
  const times = rowTimes(versions);
  return (
    <Page width="full" className="max-w-[90rem]">
      {header}
      <div className="grid gap-8 md:grid-cols-[minmax(0,min(15rem,35%))_minmax(0,1fr)]">
        <nav aria-label="Versions">
          <ul className="divide-y divide-border border-y border-border">
            {versions.map((entry) => (
              <VersionRow
                key={entry.id}
                version={entry}
                time={times.get(entry.id) ?? formatDateTime(entry.savedAt)}
                selected={entry.id === selectedId}
                onSelect={() => setChosen(entry.id)}
              />
            ))}
          </ul>
          <p className="mt-3 text-small text-ink-muted">
            {plural(versions.length, "version")}, {formatBytes(versions.reduce((sum, entry) => sum + entry.sizeBytes, 0))}
          </p>
        </nav>
        <div className="min-w-0">
          {note.data.note.trashedAt !== null ? (
            // The server refuses to change a page in the trash, so no version can be put back until the page is.
            <Notice tone="warning" icon={<ArchiveRestore />} title="This page is in the trash" className="mb-6">
              Restore the page first, from the page or the trash; then an earlier version can be put back.
            </Notice>
          ) : selected ? (
            <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button
                variant="primary"
                onClick={() => restore.mutate({ versionId: selected.id, baseUpdatedAt: note.data.note.updatedAt })}
                loading={restore.isPending}
              >
                Restore this version
              </Button>
              <p className="text-small text-ink-muted">It becomes the newest; what the page says now is kept.</p>
            </div>
          ) : null}
          {version.isError ? (
            <ErrorState error={version.error} onRetry={() => version.refetch()} />
          ) : version.data ? (
            <Comparison
              id={id}
              version={version.data.version}
              time={times.get(version.data.version.id) ?? formatDateTime(version.data.version.savedAt)}
              now={note.data.note}
            />
          ) : (
            <div className="space-y-3" aria-busy>
              <Skeleton className="h-8 w-1/2" />
              <Skeleton className="h-4 w-full" />
            </div>
          )}
        </div>
      </div>
    </Page>
  );
}
