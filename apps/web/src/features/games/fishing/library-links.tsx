/**
 * On a fish's page, what this Outpost's own library holds on that fish (preserving, cooking, telling
 * it apart, or anything else), found by this Outpost's search by the fish's name. Only this Outpost
 * is asked, through its search, which keeps each household's own things to itself; nothing goes out
 * to the internet. When the library holds nothing on it, nothing is said.
 */
import type { SearchResult } from "@outpost/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "@/lib/api";
import type { Species } from "./data";

/** Kinds of result that are reading matter: documents, notes, collections, catalogue entries and reference articles. */
const READING = new Set(["document", "note", "collection", "catalog", "reference"]);
const SHOWN = 3;

export function LibraryLinks({ species }: { species: Species }) {
  const name = species.name;
  const { data } = useQuery({
    queryKey: ["search", "fishing", name],
    queryFn: ({ signal }) => api.get<{ results: SearchResult[] }>("/api/search", { q: name, mode: "keyword", limit: 8 }, signal),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const results = (data?.results ?? []).filter((result) => READING.has(result.kind));
  if (results.length === 0) return null;
  return (
    <div className="border-t border-border pt-3 text-small" data-testid="fishing-library">
      <h3 className="mb-1 font-medium text-ink">In this Outpost&apos;s library</h3>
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
    </div>
  );
}
