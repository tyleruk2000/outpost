/**
 * Highlights on the page of an archive the reader is showing.
 *
 * The page is in a sandboxed frame that cannot be looked into from here, so the script
 * the server adds to it (packages/shared/src/reader-marks.ts) does the two things that
 * need the page's text: it says which words are selected, and it paints the passages it
 * is handed. What it says is not trusted: reports are taken only from the reader's own
 * frame, each field is checked, and a highlight is only ever saved by a press here.
 *
 * What is handed to the page: for each highlight of that one page its id, its words and
 * the words either side. Never a note, and nothing about any other page.
 */
import { MAX_HIGHLIGHT_CHARS, type ReferenceHighlightDto } from "@outpost/shared";
import { Highlighter } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import { ErrorState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog, DialogBody, DialogContent } from "@/components/ui/dialog";
import { Skeleton, Tooltip } from "@/components/ui/misc";
import { MarkDialog } from "@/features/library/highlights/highlight-layer";
import { useHighlightEdits, useReferenceHighlightChanges, useReferenceHighlights } from "@/features/library/highlights/highlights-data";
import { HighlightRow } from "@/features/library/highlights/highlights-panel";
import type { TextQuote } from "@/features/library/highlights/quote";
import { plural } from "@/lib/utils";
import { isFromFrame } from "./frame-message";

/** The page the frame says it is showing. */
interface Shown {
  /** Its address as the page gave it, which is what the page answers to. */
  pathname: string;
  /** Its address inside the archive. */
  path: string;
  title: string;
  /** Counts each time the page says it is there, so that a page loaded again is marked again. */
  seen: number;
}

/** What the page said of the passages it was handed. */
interface Marked {
  path: string;
  missing: Set<string>;
  painted: boolean;
}

const text = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");

/** A page of the archive framed at `basePath`: its address inside it, or nothing. */
function pageIn(pathname: unknown, basePath: string): string | undefined {
  if (typeof pathname !== "string" || pathname.length > 2000 || !pathname.startsWith(basePath)) return undefined;
  try {
    const path = decodeURIComponent(pathname.slice(basePath.length));
    return path.split("/").includes("..") || /\p{Cc}/u.test(path) ? undefined : path;
  } catch {
    return undefined;
  }
}

export function PageHighlights({
  collectionId,
  archiveTitle,
  frame,
  frameBase,
}: {
  collectionId: string;
  archiveTitle: string;
  frame: RefObject<HTMLIFrameElement | null>;
  /** The address the archive's pages are framed under. */
  frameBase: string;
}) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const wanted = params.get("highlight");
  const [shown, setShown] = useState<Shown | null>(null);
  const [picked, setPicked] = useState<TextQuote | null>(null);
  const [marking, setMarking] = useState<TextQuote | null>(null);
  const [marked, setMarked] = useState<Marked | null>(null);
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<ReferenceHighlightDto | null>(null);
  const shownRef = useRef<Shown | null>(null);
  shownRef.current = shown;

  const onPage = useReferenceHighlights(collectionId, shown?.path, shown !== null);
  const inArchive = useReferenceHighlights(collectionId, undefined, open);
  const { create, toNotes } = useReferenceHighlightChanges();
  const { remove } = useHighlightEdits();

  // What the page reports: where it is, what is selected, and which passages it found.
  useEffect(() => {
    const basePath = new URL(frameBase, window.location.origin).pathname;
    let clearing = 0;
    const onMessage = (event: MessageEvent) => {
      if (!isFromFrame(event, frame.current)) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== "object") return;
      const path = pageIn(data.path, basePath);
      if (path === undefined) return;
      if (data.type === "outpost:reader") {
        const before = shownRef.current;
        if (before?.path !== path) {
          setPicked(null);
          setMarked(null);
        }
        const next: Shown = {
          pathname: data.path as string,
          path,
          title: text(data.title, 200) || (before?.path === path ? before.title : ""),
          seen: (before?.seen ?? 0) + 1,
        };
        shownRef.current = next;
        setShown(next);
      } else if (data.type === "outpost:selection" && path === shownRef.current?.path) {
        window.clearTimeout(clearing);
        const exact = text(data.exact, MAX_HIGHLIGHT_CHARS * 2).trim();
        if (exact) setPicked({ exact, prefix: text(data.prefix, 200), suffix: text(data.suffix, 200) });
        // A press on Highlight can take the selection away on a phone before the press lands: it is kept a moment.
        else clearing = window.setTimeout(() => setPicked(null), 500);
      } else if (data.type === "outpost:marked" && path === shownRef.current?.path) {
        const missing = Array.isArray(data.missing) ? data.missing.slice(0, 500).filter((id): id is string => typeof id === "string") : [];
        setMarked({ path, missing: new Set(missing), painted: data.painted === true });
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(clearing);
    };
  }, [frame, frameBase]);

  // Handing the page its passages: when it says it is there, and whenever they change.
  const list = onPage.data?.highlights;
  const pathname = shown?.pathname;
  const seen = shown?.seen;
  useEffect(() => {
    if (!list || pathname === undefined || seen === undefined) return;
    // The frame has no origin of its own to name, so the message cannot be addressed more narrowly than this; it
    // carries only this page's passages (the words, not the notes), and only once the frame has said it is this page.
    frame.current?.contentWindow?.postMessage(
      {
        type: "outpost:marks",
        path: pathname,
        marks: list.map(({ id, exact, prefix, suffix }) => ({ id, exact, prefix, suffix })),
        current: wanted,
      },
      "*",
    );
  }, [list, pathname, seen, wanted, frame]);

  const save = (note: string) => {
    if (!marking || !shown) return;
    if (marking.exact.length > MAX_HIGHLIGHT_CHARS) {
      toast(`A highlight can mark up to ${MAX_HIGHLIGHT_CHARS.toLocaleString("en-GB")} characters. Select a shorter passage.`);
      return;
    }
    create.mutate(
      { collectionId, path: shown.path, title: shown.title, ...marking, note },
      {
        onSuccess: () => {
          setMarking(null);
          setPicked(null);
          toast.success("Highlighted. It is listed under Highlights.");
        },
      },
    );
  };

  const copy = () =>
    toNotes.mutate(
      { collectionId },
      {
        onSuccess: ({ note }) =>
          toast.success("Copied to a new page in Notes.", { action: { label: "Open it", onClick: () => navigate(`/notes/${note.id}`) } }),
      },
    );

  const here = list ?? [];
  const elsewhere = (inArchive.data?.highlights ?? []).filter((entry) => entry.path !== shown?.path);
  const missing = marked && marked.path === shown?.path ? marked.missing : new Set<string>();
  const count = here.length;
  const label = count > 0 ? `Highlights: ${plural(count, "highlight")} on this page` : "Highlights";

  return (
    <>
      <Tooltip label={count > 0 ? `${plural(count, "highlight")} on this page` : "Highlights"}>
        <Button variant="ghost" size="icon" aria-label={label} onClick={() => setOpen(true)} className="relative">
          <Highlighter />
          {count > 0 ? (
            <span aria-hidden className="tabular absolute top-0.5 right-0.5 rounded-full bg-surface-strong px-1 text-micro text-ink">
              {count}
            </span>
          ) : null}
        </Button>
      </Tooltip>

      {picked && !marking && shown ? (
        <div className="fixed bottom-4 left-1/2 z-(--z-popover) -translate-x-1/2 max-md:bottom-[calc(var(--mobile-nav-height,calc(3.5rem+env(safe-area-inset-bottom)))+0.75rem)]">
          <Button
            variant="secondary"
            size="sm"
            className="shadow-float max-md:min-h-11"
            // Taken at the press, not the release: the page may let go of its selection in between.
            onPointerDown={(event) => {
              event.preventDefault();
              setMarking(picked);
            }}
            onClick={() => setMarking(picked)}
          >
            <Highlighter /> Highlight
          </Button>
        </div>
      ) : null}
      <MarkDialog
        selected={marking ? { quote: marking } : null}
        description="Kept in Outpost only. The collection is not changed."
        onClose={() => setMarking(null)}
        onSave={save}
        saving={create.isPending}
      />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Highlights" description={archiveTitle}>
          <DialogBody className="grid gap-5">
            <section>
              <h3 className="mb-1 text-small font-semibold text-ink">On this page</h3>
              {!shown || onPage.isPending ? (
                <div className="grid gap-2" aria-busy>
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-4/5" />
                </div>
              ) : onPage.isError ? (
                <ErrorState error={onPage.error} onRetry={() => onPage.refetch()} />
              ) : here.length === 0 ? (
                <p className="text-small text-ink-muted">
                  Select words on the page and press <span className="font-medium text-ink">Highlight</span> to mark them, with a line about
                  them if you like. Highlights are kept in Outpost; the collection is not changed.
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {here.map((entry) => (
                    <HighlightRow
                      key={entry.id}
                      highlight={entry}
                      to={entry.readerUrl}
                      place={null}
                      remark={
                        missing.has(entry.id)
                          ? "These words are not on the page now. It may have changed since they were marked."
                          : undefined
                      }
                      onGo={() => setOpen(false)}
                      onDelete={() => setDeleting(entry)}
                    />
                  ))}
                </ul>
              )}
              {marked && !marked.painted && here.length > 0 ? (
                <p className="mt-2 text-small text-ink-muted">
                  This browser cannot mark passages on the page itself; they are listed here.
                </p>
              ) : null}
            </section>
            <section>
              <h3 className="mb-1 text-small font-semibold text-ink">On other pages of this collection</h3>
              {inArchive.isPending ? (
                <div className="grid gap-2" aria-busy>
                  <Skeleton className="h-4 w-full" />
                </div>
              ) : inArchive.isError ? (
                <ErrorState error={inArchive.error} onRetry={() => inArchive.refetch()} />
              ) : elsewhere.length === 0 ? (
                <p className="text-small text-ink-muted">None yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {elsewhere.map((entry) => (
                    <HighlightRow
                      key={entry.id}
                      highlight={entry}
                      to={entry.readerUrl}
                      place={entry.title || entry.path}
                      onGo={() => setOpen(false)}
                      onDelete={() => setDeleting(entry)}
                    />
                  ))}
                </ul>
              )}
            </section>
            {here.length + elsewhere.length > 0 ? (
              <div>
                <Button size="sm" onClick={copy} loading={toNotes.isPending} className="max-md:min-h-11">
                  Copy this collection's highlights to a page in Notes
                </Button>
              </div>
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => (next ? null : setDeleting(null))}
        title="Delete this highlight?"
        description={
          deleting
            ? `“${deleting.exact.slice(0, 160)}${deleting.exact.length > 160 ? "…" : ""}”${deleting.note ? " and its note" : ""} will no longer be marked. The collection is not changed.`
            : ""
        }
        confirmLabel="Delete highlight"
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) });
        }}
        loading={remove.isPending}
      />
    </>
  );
}
