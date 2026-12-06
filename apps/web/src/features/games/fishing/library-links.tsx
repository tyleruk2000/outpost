/**
 * On a fish's page, a button to look in this Outpost's own library for that fish (preserving, cooking,
 * telling it apart, or anything else), by this Outpost's search, under the fish's name. Nothing is asked
 * until the button is pressed; then only this Outpost is asked, through its search, which keeps each
 * household's own things to itself. Nothing goes to the internet.
 */
import type { SearchResult } from "@outpost/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { Species } from "./data";

/** Kinds of result that are reading matter: documents, notes, collections, catalogue entries and reference articles. */
const READING = new Set(["document", "note", "collection", "catalog", "reference"]);
const SHOWN = 3;

export function LibraryLinks({ species }: { species: Species }) {
  const name = species.name;
  const [asked, setAsked] = useState(false);
  const { data, isPending, isError, refetch, isFetching } = useQuery({
    queryKey: ["search", "fishing", name],
    // Only reading matter is asked for (`kinds`), so places on the map cannot crowd it out of the few results asked for.
    queryFn: ({ signal }) =>
      api.get<{ results: SearchResult[] }>("/api/search", { q: name, mode: "keyword", kinds: [...READING].join(","), limit: 8 }, signal),
    enabled: asked,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const results = (data?.results ?? []).filter((result) => READING.has(result.kind));
  return (
    <div className="border-t border-border pt-3 text-small" data-testid="fishing-library">
      <h3 className="mb-1 font-medium text-ink">In this Outpost&apos;s library</h3>
      {!asked ? (
        <Button variant="secondary" size="sm" onClick={() => setAsked(true)}>
          What your library has on {name}
        </Button>
      ) : isPending ? (
        <p className="text-ink-muted" role="status">
          Looking in this Outpost&apos;s library…
        </p>
      ) : isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-ink-muted" role="status">
            The library could not be searched just now.
          </p>
          <Button variant="secondary" size="sm" loading={isFetching} onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : results.length === 0 ? (
        <p className="text-ink-muted" role="status">
          Nothing in this Outpost&apos;s library mentions &ldquo;{name}&rdquo;.
        </p>
      ) : (
        <>
          <p className="text-ink-muted">Found by the name &ldquo;{name}&rdquo;: for telling it apart, cooking or keeping it, or more.</p>
          <ul className="mt-1 grid gap-1">
            {results.slice(0, SHOWN).map((result) => (
              <li key={`${result.kind}:${result.entityId}`}>
                <Link to={result.url} className="text-primary underline underline-offset-2">
                  {result.title}
                </Link>
                {result.subtitle ? <span className="text-ink-muted"> · {result.subtitle}</span> : null}
              </li>
            ))}
          </ul>
          <Link to={`/search?q=${encodeURIComponent(name)}`} className="mt-1 inline-block text-primary underline underline-offset-2">
            Search the library for &ldquo;{name}&rdquo;
          </Link>
        </>
      )}
    </div>
  );
}
