/**
 * The address of one highlight (`/library/highlights/<id>`), which search results and
 * pages in Notes link to. It leads on to wherever the passage is read now: the document,
 * or the page of the archive in whichever copy of it is installed. When the archive is not
 * installed the passage and its note are shown here, with why it cannot be opened.
 */
import type { HighlightLookupResponse } from "@outpost/shared";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useParams } from "react-router";
import { ErrorState, Notice, Page, PageHeader } from "@/components/page";
import { Skeleton } from "@/components/ui/misc";
import { api } from "@/lib/api";

export default function HighlightPage() {
  const { id = "" } = useParams();
  const found = useQuery({
    queryKey: ["highlights", "one", id],
    queryFn: () => api.get<HighlightLookupResponse>(`/api/highlights/${encodeURIComponent(id)}`),
  });

  if (found.isPending) {
    return (
      <Page width="reading" aria-busy>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="mt-6 h-24" />
      </Page>
    );
  }
  if (found.isError) {
    return (
      <Page width="reading">
        <ErrorState error={found.error} onRetry={() => found.refetch()} />
      </Page>
    );
  }
  if (found.data.kind === "document") return <Navigate to={found.data.highlight.url} replace />;
  const highlight = found.data.highlight;
  if (highlight.readerUrl) return <Navigate to={highlight.readerUrl} replace />;

  return (
    <Page width="reading">
      <PageHeader title={highlight.title || "A highlight"} description={highlight.archiveTitle} />
      <blockquote className="rounded-control bg-surface px-4 py-3 font-title text-body text-ink">{highlight.exact}</blockquote>
      {highlight.note ? <p className="mt-3 whitespace-pre-line text-body text-ink-muted">{highlight.note}</p> : null}
      <Notice tone="info" title="The collection this was marked in is not here" className="mt-6">
        {highlight.archiveTitle} is not installed, so the page cannot be opened. The highlight is kept, and will be on the page again when
        the collection is added. Look for it under{" "}
        <Link to="/explore" className="text-primary underline underline-offset-2">
          Explore
        </Link>
        .
      </Notice>
    </Page>
  );
}
