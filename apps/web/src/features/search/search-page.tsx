import {
  formatDecimal,
  parseCoordinates,
  SEARCH_MODES,
  SEARCH_QUERY_MAX,
  type SearchCard,
  type SearchMode,
  type SearchResponse,
  type SearchResult,
  type SearchSuggestion,
} from "@outpost/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, LoaderCircle, MapPin, Search as SearchIcon, X } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigationType, useSearchParams } from "react-router";
import { ANSWER_CARD_LABEL, AnswerCardContent } from "@/components/answer-card";
import { findPlaces, type Place } from "@/components/find-places";
import { EmptyState, ErrorState, Notice, Page } from "@/components/page";
import { ScreensUnder } from "@/components/screens-under";
import { returnsToPlace } from "@/components/scroll-memory";
import { Highlighted, kindMeta, kindOf, resultHref } from "@/components/search-hit";
import { Button } from "@/components/ui/button";
import { Segmented, Select, Skeleton } from "@/components/ui/misc";
import { findGuides, useGuideIndex } from "@/features/help/guide-places";
import { AnswersOffer } from "@/features/setup/answers-offer";
import { api } from "@/lib/api";
import {
  oneList,
  REFERENCE_SETTLE_MS,
  type ReferenceSearch,
  referenceProgress,
  referenceTrouble,
  useReferenceSearch,
  useSteadyOrder,
} from "@/lib/reference-search";
import { cn, plural } from "@/lib/utils";
import { AnswerArea, AnswerHint } from "./answer";

const PAGE_SIZE = 20;
/** How long after the last keystroke the words typed are searched for. */
const TYPING_SETTLE_MS = 220;
/** How many screens a search offers to go to, at most: the quick search's matching, on the search page. */
const PLACES_SHOWN = 3;

/**
 * The screens of Outpost that match the words, as the quick search finds them: "safe drinking water" offers
 * Tools: Water, which holds the treatment tables. Above the results, since it is a place to go, not a match.
 */
function GoTo({ places }: { places: Array<Place & { about?: string }> }) {
  return (
    <section aria-labelledby="go-to" className="mt-4 max-w-[46rem]">
      <h2 id="go-to" className="text-small font-medium text-ink-muted">
        Go to
      </h2>
      <ul className="mt-1 divide-y divide-border border-y border-border">
        {places.map((place) => (
          <li key={place.to}>
            <Link
              to={place.to}
              className="group -mx-2 flex min-h-11 items-start gap-3 rounded-control px-2 py-2.5 text-ink transition-colors duration-(--duration-fast) hover:bg-surface"
            >
              <place.icon aria-hidden className="mt-0.5 size-[18px] shrink-0 text-ink-muted" strokeWidth={1.6} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium group-hover:underline group-hover:decoration-primary group-hover:underline-offset-4">
                  {place.parent ? <span className="font-normal text-ink-muted">{place.parent.label}:</span> : null}
                  {place.parent ? " " : null}
                  {place.label}
                </span>
                {"about" in place && typeof place.about === "string" ? (
                  <span className="mt-0.5 line-clamp-1 text-small text-ink-muted sm:line-clamp-2">{place.about}</span>
                ) : null}
              </span>
              <ChevronRight aria-hidden className="mt-1 size-4 shrink-0 text-ink-faint" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A position typed as the search ("54.4542, -3.2116", "NY 215 072"): the map, opened there. The empty screen promises
 * it, and no passage holds such words.
 */
function mapAt(q: string): (Place & { about?: string }) | null {
  const position = parseCoordinates(q);
  if (!position) return null;
  const typed = q.trim();
  // Only what plainly is a position: the parser also takes "IP68" (a Maidenhead square), "M25" (an Irish grid square),
  // "TL 2024" (a kilometre square) and "12 34", which as searches are a rating, a motorway, a year and two numbers.
  if (position.format === "maidenhead") return null;
  if ((position.format === "osgb" || position.format === "irish") && (position.precisionMeters ?? 0) > 100) return null;
  if (position.format === "decimal" && !/[.°NSEW]/i.test(typed)) return null;
  const decimal = formatDecimal(position.lat, position.lon);
  return {
    to: `/maps?lat=${position.lat.toFixed(5)}&lon=${position.lon.toFixed(5)}&z=15`,
    label: typed,
    icon: MapPin,
    parent: { to: "/maps", label: "Maps" },
    about: position.format === "decimal" ? "Open the map here." : `Open the map here: ${decimal}.`,
  };
}

/** The one place in Outpost that is plainly the answer (components/answer-card.tsx), above the results. */
function AnswerCard({ card }: { card: SearchCard }) {
  return (
    <section aria-labelledby="answer-card" className="mt-4 max-w-[46rem]">
      <h2 id="answer-card" className="sr-only">
        {ANSWER_CARD_LABEL}
      </h2>
      <Link
        to={card.url}
        className="group flex min-h-11 items-start gap-3 rounded-panel border border-border bg-surface px-4 py-3 text-ink transition-colors duration-(--duration-fast) hover:border-border-strong"
      >
        <AnswerCardContent card={card} />
        <ChevronRight aria-hidden className="mt-1 size-4 shrink-0 text-ink-faint" />
      </Link>
    </section>
  );
}

/** The same title elsewhere (a collection, its document, its catalogue entry), named under the one shown. */
function AlsoIn({ result }: { result: SearchResult }) {
  if (!result.alsoIn?.length) return null;
  return (
    // Above the link that covers the whole row (ResultRow), and each tall enough to press: 24 px, 44 on a touch screen.
    <p className="relative z-10 mt-1 text-small text-ink-muted">
      Also in:{" "}
      {result.alsoIn.map((other, index) => (
        <span key={`${other.kind}:${other.url}`}>
          {index > 0 ? ", " : null}
          <Link
            to={other.url}
            className="inline-flex min-h-6 items-center text-primary underline underline-offset-2 pointer-coarse:min-h-11"
          >
            {[kindOf(other.kind).label, other.collection ?? other.subtitle].filter(Boolean).join(", ")}
          </Link>
        </span>
      ))}
    </p>
  );
}

/** "Also showing results for purify water": the collections were asked for the near word of one the library does not hold. */
function Instead({ suggestion, className }: { suggestion: SearchSuggestion; className?: string }) {
  const suggested = new Set(suggestion.words.map((word) => word.toLowerCase()));
  return (
    <p className={cn("text-small text-ink-muted", className)}>
      Also showing results for{" "}
      {suggestion.query.split(/([\p{L}\p{N}]+)/u).map((part, index) =>
        suggested.has(part.toLowerCase()) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed string, in order
          <strong key={index} className="font-semibold text-ink">
            {part}
          </strong>
        ) : (
          part
        ),
      )}
      .
    </p>
  );
}

function ResultRow({ result, heading: Heading = "h2" }: { result: SearchResult; heading?: "h2" | "h3" }) {
  const kind = kindOf(result.kind);
  const context = [kind.label, result.collection, result.subtitle].filter(Boolean);
  return (
    // The whole row opens the result: its title's link is stretched over it (the passages are what a person reads to
    // choose, and a 28 px title as wide as its words was the only thing that could be pressed). Long unbroken words
    // (a web address, a key, the dotted leaders of a contents page) break rather than push the page sideways.
    <li className="group/row relative isolate py-5 [overflow-wrap:anywhere] before:absolute before:-inset-x-2 before:inset-y-0 before:-z-10 before:rounded-control before:transition-colors before:duration-(--duration-fast) hover:before:bg-surface has-[a:active]:before:bg-surface-strong">
      {/* Where it is from gives way to why it is here down to 10 rem, and then the why goes under it: squeezed beside it at
          320 px with Largest text it was one letter a line, and kept whole it pushed the page sideways. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p className="flex min-w-0 flex-1 basis-40 flex-wrap items-center gap-x-2 text-small text-ink-muted">
          <kind.icon aria-hidden className="size-3.5 shrink-0" />
          {context.map((part, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed, ordered list of context parts
            <span key={index} className="truncate">
              {index > 0 ? (
                <span aria-hidden className="mr-2 text-border-strong">
                  /
                </span>
              ) : null}
              {part}
            </span>
          ))}
        </p>
        {/* Why it is here, in words: a percentage would claim more than a ranking knows. */}
        {result.why ? <span className="ml-auto max-w-full text-right text-micro text-ink-faint">{result.why}</span> : null}
      </div>
      <Heading className="mt-1 font-title text-lead hyphens-auto break-words">
        <Link
          to={resultHref(result)}
          className="text-ink decoration-primary decoration-1 underline-offset-[0.22em] after:absolute after:-inset-x-2 after:inset-y-0 after:rounded-control group-hover/row:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-focus"
        >
          <Highlighted segments={result.titleSegments.length ? result.titleSegments : [{ text: result.title, hit: false }]} />
        </Link>
      </Heading>
      {result.passages.length > 0 ? (
        <ul className="mt-2 grid gap-1.5">
          {result.passages.map((passage, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: passages have no identity beyond their order
            <li key={index} className="max-w-[78ch] text-small leading-relaxed text-ink-muted">
              {passage.page || passage.heading ? (
                <span className="mr-2 text-ink-faint">
                  {[passage.page ? `Page ${passage.page}` : null, passage.heading].filter(Boolean).join(", ")}
                </span>
              ) : null}
              <Highlighted segments={passage.segments} />
            </li>
          ))}
        </ul>
      ) : null}
      {result.tags.length > 0 ? <p className="mt-2 text-micro text-ink-faint">{result.tags.map((tag) => `#${tag}`).join("  ")}</p> : null}
      <AlsoIn result={result} />
    </li>
  );
}

const MODE_WORDS: Record<SearchMode, string> = {
  keyword: "found by their words",
  hybrid: "found by words and by meaning",
  semantic: "found by meaning",
};

const quoted = (words: string[]) => words.map((word) => `“${word}”`).join(" or ");

/**
 * Said when too few results hold every word and results holding most of them follow. When a word typed is in nothing
 * the library holds, that is said first (the whole library only once every reference collection was searched too, as
 * with no results at all); and when what is left only says what to do ("treating"), the results are not about the
 * question, and are listed apart.
 */
function relaxedSentence(everyWord: number, notInLibrary: string[] = [], apart = false, wholeLibrary = false): string {
  if (notInLibrary.length > 0) {
    const none = `${wholeLibrary ? "Nothing in your library mentions" : "Nothing of your own mentions"} ${quoted(notInLibrary)}`;
    return apart
      ? `${none}. Pages with only your other words are below, and are not about it.`
      : `${none}; showing results with the rest of your words.`;
  }
  if (everyWord === 0) return "No result has every word; showing results with some.";
  return `Only ${plural(everyWord, "result")} ${everyWord === 1 ? "has" : "have"} every word; results with some of them follow.`;
}

/** "Did you mean purify water?", the suggested words in bold, as a link that searches for it. */
function DidYouMean({ suggestion, to }: { suggestion: SearchSuggestion; to: string }) {
  const suggested = new Set(suggestion.words.map((word) => word.toLowerCase()));
  return (
    <p className="mt-2 text-body text-ink">
      Did you mean{" "}
      <Link to={to} className="text-primary underline underline-offset-2">
        {suggestion.query.split(/([\p{L}\p{N}]+)/u).map((part, index) =>
          suggested.has(part.toLowerCase()) ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed string, in order
            <strong key={index} className="font-semibold">
              {part}
            </strong>
          ) : (
            part
          ),
        )}
      </Link>
      ?
    </p>
  );
}

/**
 * What else was searched besides the words typed ("Also searched: tire"), with a way to
 * search for only what was typed; or, when that is what was asked, a way back.
 */
function AlsoSearched({ also, exact, onExact }: { also: string[]; exact: boolean; onExact: (exact: boolean) => void }) {
  if (exact) {
    return (
      <p className="mt-1 text-small text-ink-muted">
        Searched only for what you typed.{" "}
        <button type="button" onClick={() => onExact(false)} className="text-primary underline underline-offset-2">
          Search other spellings and words too
        </button>
      </p>
    );
  }
  if (also.length === 0) return null;
  return (
    <p className="mt-1 text-small text-ink-muted">
      Also searched: {also.join(", ")}.{" "}
      <button type="button" onClick={() => onExact(true)} className="text-primary underline underline-offset-2">
        Search only for what you typed
      </button>
    </p>
  );
}

/** Places on the map and repeaters whose names match: apart from the results, so that a town called Waterfields does not bury what is about water. */
function PlacesStrip({ places }: { places: SearchResult[] }) {
  return (
    <section aria-labelledby="places-results" className="mt-4 max-w-[46rem]">
      <h2 id="places-results" className="text-small font-medium text-ink-muted">
        Places and repeaters
      </h2>
      <ul className="mt-1 divide-y divide-border border-y border-border">
        {places.map((place) => (
          <li key={`${place.kind}:${place.entityId}`}>
            <Link
              to={resultHref(place)}
              className="group -mx-2 flex min-h-11 items-baseline gap-3 rounded-control px-2 py-2.5 text-ink transition-colors duration-(--duration-fast) hover:bg-surface"
            >
              <span className="min-w-0 flex-1">
                <span className="font-medium group-hover:underline group-hover:decoration-primary group-hover:underline-offset-4">
                  {place.title}
                </span>
                {place.subtitle ? <span className="ml-2 text-small text-ink-muted">{place.subtitle}</span> : null}
              </span>
              <span className="shrink-0 text-micro text-ink-faint">{kindOf(place.kind).label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the server says about the search itself: search by meaning not set up, or still reading the library. */
function Warnings({ warnings }: { warnings: SearchResponse["warnings"] }) {
  return warnings.map((warning) => (
    <Notice
      key={warning.source}
      tone="info"
      className="mt-3 max-w-[46rem]"
      action={
        warning.source === "semantic" ? (
          <Link to="/settings#semantic" className="text-primary underline underline-offset-2">
            Set up search by meaning
          </Link>
        ) : undefined
      }
    >
      {warning.message}
    </Notice>
  ));
}

function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  return (
    <nav aria-label="Result pages" className="mt-6 flex flex-wrap items-center gap-3">
      <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <span className="tabular text-small text-ink-muted">
        Page {page} of {pages}
      </span>
      <Button disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </nav>
  );
}

/** While collections are still answering: a quiet line that says so and how far it has got. */
function StillSearching({ reference, className }: { reference: ReferenceSearch; className?: string }) {
  return (
    <p className={cn("flex items-center gap-2 text-small text-ink-muted", className)}>
      <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin" />
      <span className="tabular">{referenceProgress(reference)}</span>
    </p>
  );
}

/** Which collections are missing from the results, and why. */
function ReferenceTrouble({ reference }: { reference: ReferenceSearch }) {
  if (reference.status !== "done") return null;
  return (
    <>
      {referenceTrouble(reference).map((sentence) => (
        <Notice key={sentence} tone="info" className="mt-3 max-w-[46rem]">
          {sentence}
        </Notice>
      ))}
    </>
  );
}

/**
 * Under the reference articles, once the search has ended: the collections that were not
 * searched because those likeliest to hold the answer found enough, and the button that
 * searches them too.
 */
function SearchAll({ reference, onAll, className }: { reference: ReferenceSearch; onAll: () => void; className?: string }) {
  if (reference.status !== "done" || reference.more === 0) return null;
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2", className)}>
      <Button onClick={onAll}>Search all reference collections</Button>
      <p className="text-small text-ink-muted">
        {plural(reference.collections, "collection")} likeliest to hold this {reference.collections === 1 ? "was" : "were"} searched;{" "}
        {plural(reference.more, "other")} {reference.more === 1 ? "was" : "were"} not.
      </p>
    </div>
  );
}

/** While the pointer, a finger or focus holds the list still: how many results are waiting to be put in their places. */
function Waiting({ count, noun = "article" }: { count: number; noun?: string }) {
  if (count === 0) return null;
  return (
    <p className="tabular mt-2 text-small text-ink-muted" role="status">
      {plural(count, `more ${noun}`)} found, put in place once you move away from the list.
    </p>
  );
}

/**
 * One line under the count of a person's own results that says where the search of
 * reference collections has got to, and how many of their articles are in the list. It is
 * there from the first results, so that nothing below it moves when the collections answer.
 * On a phone it wraps rather than being cut off at the edge.
 */
function ReferenceLine({ reference, inList, firstPage }: { reference: ReferenceSearch; inList: number; firstPage: boolean }) {
  const found = reference.results.length;
  const missing = reference.missing.length;
  const where =
    !firstPage || inList === 0
      ? `${plural(found, "article")} in reference collections, under Reference`
      : inList === found
        ? `${plural(found, "article")} from reference collections ${found === 1 ? "is" : "are"} in this list`
        : `The best ${inList} of ${found} articles from reference collections are in this list`;
  return (
    <p className="tabular mt-1 text-small text-ink-muted" role="status">
      {reference.status !== "done"
        ? referenceProgress(reference)
        : reference.problem
          ? "Reference collections were not searched; the reason is below."
          : `${found > 0 ? where : "No article in your reference collections matches"}${
              missing > 0 ? `. ${plural(missing, "collection")} ${missing === 1 ? "is" : "are"} missing; see below.` : "."
            }`}
    </p>
  );
}

/**
 * True when the column is narrower than 48 of the root's ems: a phone, or a tablet with its text at 200%. Then the
 * filters are one drop-down instead of a row of tabs, and the explanations of the results fold under "About these
 * results", so that the first screen holds results: at 200% on an upright iPad the first title was 1,589 px down a
 * 1,180 px screen. Measured from the column, and again when the text size changes (a 1rem sentinel is watched too).
 */
function useNarrow() {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const sentinel = document.createElement("span");
    sentinel.setAttribute("aria-hidden", "true");
    sentinel.style.cssText = "position:absolute;visibility:hidden;width:1rem;height:0;pointer-events:none";
    element.append(sentinel);
    const check = () => {
      const width = element.getBoundingClientRect().width;
      const rem = sentinel.getBoundingClientRect().width || 16;
      setNarrow(width > 0 && width < 48 * rem);
      setWidth(width);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(element);
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
      sentinel.remove();
    };
  }, [element]);
  return [setElement, narrow, width] as const;
}

/**
 * The width a row of tabs needs on one line, measured from a hidden copy of it (and again when the text size changes
 * its width). Infinity until it is measured, so that nothing is shown as tabs that would not fit.
 */
function useOneRowWidth() {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    if (!element) {
      setWidth(Number.POSITIVE_INFINITY);
      return;
    }
    const check = () => setWidth(element.getBoundingClientRect().width || Number.POSITIVE_INFINITY);
    check();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(check);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, width] as const;
}

/** A column this wide or wider is a desktop's or a laptop's, whatever the text size: not a phone or an upright tablet. */
const WIDE_COLUMN_PX = 768;

/** On a narrow column, what explains the results, folded into one line under the count. */
function AboutTheseResults({ children }: { children: ReactNode }) {
  return (
    <details className="group mt-1 text-small">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 font-medium text-primary [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="size-4 transition-transform duration-(--duration-fast) group-open:rotate-90 motion-reduce:transition-none"
        />
        About these results
      </summary>
      <div className="grid gap-1 pb-2 pl-5">{children}</div>
    </details>
  );
}

export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  // No longer than the server takes: a longer one, pasted or in an address, was refused with its error in code words.
  const q = (params.get("q") ?? "").slice(0, SEARCH_QUERY_MAX);
  // A filter or way of searching the app does not know (an old or mistyped address) is Everything, as it would be asked.
  const kindParam = params.get("kind") ?? "";
  const kind = kindParam in kindMeta ? kindParam : "";
  const modeParam = params.get("mode");
  const mode = SEARCH_MODES.find((known) => known === modeParam);
  const page = Math.max(1, Number(params.get("page")) || 1);
  /** Only what was typed: no other spellings or ways of saying it. */
  const exact = params.get("exact") === "1";
  /** Every reference collection, not only those likeliest to hold the answer. */
  const allCollections = params.get("collections") === "all";
  /** What is nearest in meaning even when no word typed is in the library: asked for with a press. */
  const loose = params.get("loose") === "1";
  const [draft, setDraft] = useState(q);
  const [frame, narrow, frameWidth] = useNarrow();
  const [tabsRow, oneRowWidth] = useOneRowWidth();
  const inputRef = useRef<HTMLInputElement>(null);
  const arrival = useNavigationType();
  const { key: entry } = useLocation();

  // The screen exists to be typed into, so the field has focus when it opens; but not on Back or Forward, which
  // return to the results at the place they were left (components/scroll-memory.ts): focus on the field there
  // scrolled the page back up to it on an iPhone. Nor does focus move the page itself.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the screen opens
  useEffect(() => {
    if (!returnsToPlace(entry, arrival)) inputRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => setDraft(q), [q]);

  // Search as the person types, without filling the history with half-typed words.
  useEffect(() => {
    if (draft === q) return;
    const timer = window.setTimeout(() => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (draft) next.set("q", draft);
          else next.delete("q");
          next.delete("page");
          // Searching only for what was typed, or every collection, belongs to the words it was asked for.
          next.delete("exact");
          next.delete("collections");
          next.delete("loose");
          return next;
        },
        { replace: true },
      );
    }, TYPING_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [draft, q, setParams]);

  const search = useQuery({
    queryKey: ["search", "page", q, kind, mode ?? "", page, exact, loose],
    queryFn: ({ signal }) =>
      api.get<SearchResponse>(
        "/api/search",
        // Reference collections are asked separately (below), so that these results never wait on them.
        {
          q,
          kinds: kind || undefined,
          mode,
          limit: PAGE_SIZE,
          offset: kind === "reference" ? 0 : (page - 1) * PAGE_SIZE,
          reference: "later",
          exact: exact ? "1" : undefined,
          loose: loose ? "1" : undefined,
        },
        signal,
      ),
    enabled: q.trim().length > 0,
    placeholderData: keepPreviousData,
  });
  // The words in the address have already waited `TYPING_SETTLE_MS` after the last keystroke; the collections wait the rest.
  const reference = useReferenceSearch(
    q,
    search.data?.referenceToCome === true,
    exact,
    allCollections,
    Math.max(0, REFERENCE_SETTLE_MS - TYPING_SETTLE_MS),
  );
  // One list in score order; still while the pointer is over it, so that nothing moves under it.
  const steady = useSteadyOrder(reference.results, `${q}\n${exact}\n${allCollections}`);

  const setParam = (key: string, value: string | undefined) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      if (key !== "page") next.delete("page");
      return next;
    });

  const data = search.data;
  // An address past the last page (results gone since it was made, or a number typed by hand) shows the last page there
  // is: it said "Nothing matches" over tabs that counted the results.
  const lastPage = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const pastTheEnd = kind !== "reference" && data !== undefined && !search.isPlaceholderData && page > lastPage;
  useEffect(() => {
    if (!pastTheEnd) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (lastPage > 1) next.set("page", String(lastPage));
        else next.delete("page");
        return next;
      },
      { replace: true },
    );
  }, [pastTheEnd, lastPage, setParams]);
  /** The address of a search for `query`, with the same filters. */
  const searchFor = (query: string) => {
    const next = new URLSearchParams(params);
    next.set("q", query);
    next.delete("page");
    next.delete("exact");
    next.delete("collections");
    next.delete("loose");
    return `/search?${next}`;
  };
  const facets = Object.entries({
    // The filter chosen stays a tab, at 0, when the words typed since find nothing of its kind: otherwise no tab was
    // chosen, none could be reached with Tab, and "clear the filter" named something not on the screen.
    ...(kind && kind !== "reference" && data ? { [kind]: 0 } : {}),
    ...(data?.facets ?? {}),
  })
    .filter(([key]) => key !== "reference")
    // Most first, and what would have to be downloaded after every kind that is on this device.
    .sort((a, b) => Number(a[0] === "catalog") - Number(b[0] === "catalog") || b[1] - a[1]);
  // Reference comes last and is there from the first results, so the other tabs never move when its count arrives.
  const referenceTab = data?.referenceToCome || kind === "reference" || reference.results.length > 0;
  const referenceCount = reference.results.length > 0 || reference.status === "done" ? reference.results.length : undefined;
  const tabs = [
    ["", "Everything", undefined] as const,
    ...facets.map(([key, count]) => [key, kindMeta[key]?.plural ?? key, count] as const),
    ...(referenceTab ? [["reference", kindMeta.reference!.plural, referenceCount] as const] : []),
  ];
  // A phone's or an upright tablet's column, or a wide one at large text where the tabs would take more than a line,
  // chooses with one drop-down. A wide column at large text keeps the tabs, and their counts, while they fit on a line:
  // one line of tabs is no taller than the drop-down's, and nothing is hidden behind a press.
  const showAsList = narrow && !(frameWidth >= WIDE_COLUMN_PX && oneRowWidth <= frameWidth);
  // On "Everything", reference results follow a person's own. They count as something to show while they may still come.
  const referenceBelow = kind === "" && Boolean(data?.referenceToCome) && reference.status !== "idle";
  const trouble = referenceTrouble(reference);
  const referenceHasSomething = reference.status === "searching" || reference.results.length > 0 || trouble.length > 0;
  /** Your own and every reference collection were searched, all of them answering: only then is it "your library". */
  const wholeLibrarySearched =
    referenceBelow && reference.status === "done" && reference.more === 0 && reference.missing.length === 0 && !reference.problem;
  const referencePages = Math.max(1, Math.ceil(steady.shown.length / PAGE_SIZE));
  const referencePage = Math.min(page, referencePages);
  // On "Everything", what would have to be downloaded is listed apart, last of all: after a person's own results and after
  // what the reference collections hold, which are on this device too. The server ranks it last as well (docs/search.md).
  const everything = kind === "";
  const own = data ? (everything ? data.results.filter((result) => result.kind !== "catalog") : data.results) : [];
  // On "Everything", one list: the best reference articles go in among a person's own where their scores put them, on
  // the first page; when more pages of the person's own follow, only those that rank on this one. Every article is under
  // Reference.
  const morePages = Boolean(data && data.total > page * PAGE_SIZE);
  const lastOwn = own.at(-1)?.score;
  const merged =
    everything && page === 1 && referenceBelow
      ? oneList(own, reference.results, { above: morePages && lastOwn !== undefined ? lastOwn : undefined })
      : own;
  // Still while a pointer, finger or focus is in it: nothing moves under what is about to be pressed.
  const list = useSteadyOrder(merged, `${q}\n${exact}\n${allCollections}\n${kind}\n${page}\n${mode ?? ""}`);
  const inList = merged.filter((result) => result.kind === "reference").length;
  const toDownload = everything && data ? data.results.filter((result) => result.kind === "catalog") : [];
  // Added once the reference collections have answered, so that it never moves under a finger.
  const toDownloadShown = toDownload.length > 0 && !(referenceBelow && reference.status !== "done");
  const guides = useGuideIndex(everything && Boolean(q.trim()));
  const card = everything && page === 1 && q.trim() ? (data?.card ?? null) : null;
  // The answer card is not offered twice.
  const places =
    everything && page === 1 && q.trim()
      ? [mapAt(q), ...findPlaces(q), ...findGuides(q, guides)]
          .filter((place): place is Place & { about?: string } => place !== null && place.to !== card?.url)
          .slice(0, PLACES_SHOWN)
      : [];
  const semanticOffered = data && !data.warnings.some((warning) => warning.source === "semantic") && data.mode !== "keyword";

  return (
    <Page>
      <h1 className="sr-only">Search</h1>
      {/* The box, and beside it (under it on a phone) the screens under Search: How search works. */}
      <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
        <div className="relative w-full max-w-[46rem] min-w-0 flex-[1_1_30rem]">
          <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-ink-muted" />
          <input
            ref={inputRef}
            type="search"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Search everything you keep"
            aria-label="Search your library"
            enterKeyHint="search"
            maxLength={SEARCH_QUERY_MAX}
            className="h-13 w-full rounded-panel border border-border-strong bg-page pr-12 pl-12 text-lead text-ink placeholder:text-ink-faint hover:border-ink-faint focus-visible:border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus [&::-webkit-search-cancel-button]:hidden"
          />
          {draft ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Clear search"
              className="absolute top-1/2 right-3 -translate-y-1/2"
              onClick={() => {
                setDraft("");
                inputRef.current?.focus();
              }}
            >
              <X />
            </Button>
          ) : null}
        </div>
        {/* Once there are results, these give way to them: "How were these found?" leads to the same place. */}
        <ScreensUnder parent="/search" className={q.trim() ? "hidden" : undefined} />
      </div>

      <AnswerArea q={q} mode={mode} referenceResults={q.trim() ? reference.results.length : 0} />
      {/* With no writing model, what a question could get and the button to set it up: here, and after the results. */}
      {!q.trim() ? <AnswersOffer className="mt-6" /> : null}

      {!q.trim() ? (
        <EmptyState title="One search for everything you keep" seed={11} className="mt-8">
          <p>
            Type a word or a question. Results come from your documents (down to the page), your notes, installed collections and saved
            places.
          </p>
          <ul className="mt-4 grid gap-1.5 text-small">
            <li>
              <span className="font-mono text-[0.8125rem] text-ink">"clove hitch"</span> finds the exact phrase
            </li>
            <li>
              <span className="font-mono text-[0.8125rem] text-ink">water -chlorine</span> leaves out a word
            </li>
            <li>
              <span className="font-mono text-[0.8125rem] text-ink">54.4542, -3.2116</span> or{" "}
              <span className="font-mono text-[0.8125rem] text-ink">NY 215 072</span> opens the map there
            </li>
          </ul>
          <AnswerHint />
        </EmptyState>
      ) : (
        <>
          <div ref={frame} className="relative mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border">
            {/* On a wide column at large text, the tabs on one line, measured to see whether they fit there. */}
            {narrow && frameWidth >= WIDE_COLUMN_PX ? (
              <div aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
                <div ref={tabsRow} className="flex w-max gap-x-5">
                  {tabs.map(([key, label, count]) => (
                    <span key={key || "all"} className="flex items-center gap-1.5 text-small font-medium whitespace-nowrap">
                      {label}
                      {count !== undefined ? <span className="tabular text-micro">{count}</span> : null}
                      {key === "reference" ? <span className="size-3" /> : null}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
            {showAsList ? (
              <div className="flex w-full items-center gap-3 pb-3">
                <label htmlFor="search-show" className="shrink-0 text-small text-ink-muted">
                  Show
                </label>
                <Select
                  id="search-show"
                  value={kind || "all"}
                  onChange={(next) => setParam("kind", next === "all" ? undefined : next)}
                  className="min-w-0 flex-1 text-body"
                  options={[
                    { value: "all", label: "Everything" },
                    ...facets.map(([key, count]) => ({ value: key, label: `${kindMeta[key]?.plural ?? key} (${count})` })),
                    ...(referenceTab
                      ? [
                          {
                            value: "reference",
                            label:
                              referenceCount === undefined
                                ? kindMeta.reference!.plural
                                : `${kindMeta.reference!.plural} (${referenceCount})`,
                          },
                        ]
                      : []),
                  ]}
                />
                {reference.status === "searching" ? (
                  <LoaderCircle
                    aria-label="Still searching reference collections"
                    className="size-4 shrink-0 animate-spin text-ink-faint"
                  />
                ) : null}
              </div>
            ) : (
              <div
                role="tablist"
                aria-label="Filter results"
                // One stop for Tab, and the arrow keys move along it, as tabs do everywhere else (WAI-ARIA tabs).
                onKeyDown={(event) => {
                  const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
                  const at = tabs.indexOf(event.target as HTMLButtonElement);
                  if (at < 0) return;
                  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
                  if (to === undefined) return;
                  event.preventDefault();
                  const next = tabs[(to + tabs.length) % tabs.length];
                  next?.focus();
                  next?.click();
                }}
                // Wraps rather than scrolling: on a phone the names past the right edge were filters nobody found.
                className="-mb-px flex flex-wrap gap-x-5 gap-y-0"
              >
                {tabs.map(([key, label, count]) => (
                  <button
                    key={key || "all"}
                    type="button"
                    role="tab"
                    aria-selected={kind === key}
                    tabIndex={kind === key ? 0 : -1}
                    onClick={() => setParam("kind", key || undefined)}
                    className={cn(
                      "relative flex items-center gap-1.5 border-b-2 border-transparent pt-1 pb-2.5 text-small font-medium whitespace-nowrap text-ink-muted transition-colors duration-(--duration-fast) hover:text-ink max-md:min-h-11 md:pointer-coarse:min-h-11",
                      kind === key && "border-primary text-ink",
                    )}
                  >
                    {label}
                    {count !== undefined ? (
                      <span className="tabular text-micro text-ink-faint">
                        <span className="sr-only">, </span>
                        {count}
                      </span>
                    ) : null}
                    {key === "reference" && reference.status === "searching" ? (
                      <LoaderCircle aria-hidden className="size-3 animate-spin text-ink-faint" />
                    ) : null}
                  </button>
                ))}
              </div>
            )}
            {!narrow && (semanticOffered || mode) ? (
              <Segmented
                label="How to search"
                value={mode ?? data?.mode ?? "keyword"}
                onChange={(next) => setParam("mode", next)}
                className="mb-2"
                options={[
                  { value: "hybrid", label: "Best of both" },
                  { value: "keyword", label: "Exact words" },
                  { value: "semantic", label: "By meaning" },
                ]}
              />
            ) : null}
          </div>

          {card ? <AnswerCard card={card} /> : null}
          {places.length > 0 ? <GoTo places={places} /> : null}
          {kind === "reference" ? (
            <section aria-label="Reference results">
              {reference.results.length > 0 ? (
                <>
                  <p className="tabular mt-4 text-small text-ink-muted" role="status">
                    {plural(reference.results.length, "article")} in reference collections
                    {reference.status === "searching" ? " so far." : "."}
                  </p>
                  {reference.instead ? <Instead suggestion={reference.instead} className="mt-1" /> : null}
                  <ReferenceTrouble reference={reference} />
                  <ol className="mt-1 divide-y divide-border" {...steady.hold}>
                    {steady.shown.slice((referencePage - 1) * PAGE_SIZE, referencePage * PAGE_SIZE).map((result) => (
                      <ResultRow key={`${result.kind}:${result.entityId}`} result={result} />
                    ))}
                  </ol>
                  <Waiting count={steady.waiting} />
                  {reference.status === "searching" ? <StillSearching reference={reference} className="mt-2" /> : null}
                  <SearchAll reference={reference} onAll={() => setParam("collections", "all")} className="mt-4" />
                  {referencePages > 1 ? (
                    <Pager page={referencePage} pages={referencePages} onPage={(next) => setParam("page", String(next))} />
                  ) : null}
                </>
              ) : reference.status === "searching" || search.isPending ? (
                <StillSearching reference={reference} className="mt-6" />
              ) : (
                <div className="mt-8 max-w-[52ch]">
                  <h2 className="font-title text-heading">Nothing in your reference collections matches “{q}”</h2>
                  <p className="mt-2 text-ink-muted">Check the spelling, or try fewer or different words.</p>
                  <ReferenceTrouble reference={reference} />
                  <SearchAll reference={reference} onAll={() => setParam("collections", "all")} className="mt-4" />
                </div>
              )}
            </section>
          ) : search.isPending ? (
            // One column no wider than the screen: a grid's column is otherwise as wide as the widest line (20 rem), past a 320 px phone's edge.
            <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-7" aria-busy>
              {[0, 1, 2].map((row) => (
                <div key={row} className="grid grid-cols-[minmax(0,1fr)] gap-2">
                  <Skeleton className="h-3 w-40" />
                  <Skeleton className="h-5 w-80 max-w-full" />
                  <Skeleton className="h-3 w-full max-w-[36rem]" />
                </div>
              ))}
            </div>
          ) : search.isError ? (
            <div className="mt-6">
              <ErrorState error={search.error} onRetry={() => search.refetch()} />
            </div>
          ) : data && data.results.length === 0 && data.places.length === 0 && !(referenceBelow && referenceHasSomething) ? (
            <div className="mt-8 max-w-[52ch]">
              <h2 className="font-title text-heading">Nothing matches “{data.query}”</h2>
              {/* Words no passage of your own holds. The whole library only once every reference collection was searched
                  too; otherwise your own, with the way to search the rest. Not beside "No word of it is in your library". */}
              {data.notInLibrary?.length && !data.looseHeld ? (
                <>
                  <p className="mt-2 text-body text-ink">
                    {wholeLibrarySearched ? "Nothing in your library mentions" : "Nothing of your own mentions"} {quoted(data.notInLibrary)}
                    .
                  </p>
                  {referenceBelow ? (
                    <SearchAll reference={reference} onAll={() => setParam("collections", "all")} className="mt-3" />
                  ) : null}
                </>
              ) : null}
              {data.didYouMean ? <DidYouMean suggestion={data.didYouMean} to={searchFor(data.didYouMean.query)} /> : null}
              {/* Why nothing may have been found: by meaning while the library is still being read, say. */}
              <Warnings warnings={data.warnings} />
              {/* On a narrow column the switch is folded with the results' explanations; with no results it is here. */}
              {narrow && (semanticOffered || mode) ? (
                <Segmented
                  label="How to search"
                  value={mode ?? data.mode}
                  onChange={(next) => setParam("mode", next)}
                  className="mt-3"
                  options={[
                    { value: "hybrid", label: "Best of both" },
                    { value: "keyword", label: "Exact words" },
                    { value: "semantic", label: "By meaning" },
                  ]}
                />
              ) : null}
              {data.looseHeld ? (
                <p className="mt-2 text-ink-muted">
                  No word of it is in your library.{" "}
                  <Button variant="link" className="align-baseline" onClick={() => setParam("loose", "1")}>
                    Show {plural(data.looseHeld, "loosely related page")}
                  </Button>
                  , nearest in meaning but probably not about it.
                </p>
              ) : null}
              <AlsoSearched also={data.alsoSearched} exact={exact} onExact={(only) => setParam("exact", only ? "1" : undefined)} />
              <p className="mt-2 text-ink-muted">
                Check the spelling, try fewer or different words, or clear the filter. If you expected a document here, its text may still
                be processing: see{" "}
                <Link to="/downloads" className="text-primary underline underline-offset-2">
                  Downloads
                </Link>
                .
              </p>
            </div>
          ) : data ? (
            <>
              <div className={cn("transition-opacity", search.isPlaceholderData && "opacity-60")}>
                {/* Only on the first page: a later one holding only what is to download follows pages of a person's own. */}
                {own.length === 0 && page === 1 ? (
                  <p className="mt-4 text-small text-ink-muted" aria-live="polite">
                    Nothing of your own matches “{data.query}”.
                    {data.looseHeld ? (
                      <>
                        {" "}
                        <Button variant="link" size="sm" className="align-baseline" onClick={() => setParam("loose", "1")}>
                          Show {plural(data.looseHeld, "loosely related page")}
                        </Button>
                      </>
                    ) : null}
                  </p>
                ) : (
                  <p className="tabular mt-4 text-small text-ink-muted" aria-live="polite">
                    {plural(data.total, "result")}, {MODE_WORDS[data.mode]}
                    <span className="text-ink-faint"> in {data.tookMs} ms. </span>
                    <Link
                      to={`/search/how-it-works?q=${encodeURIComponent(data.query)}`}
                      className="text-primary underline underline-offset-2"
                    >
                      How were these found?
                    </Link>
                  </p>
                )}
                {own.length > 0 && data.relaxed ? (
                  <p className="mt-1 text-small text-ink">
                    {relaxedSentence(data.everyWord, data.notInLibrary ?? [], data.apart ?? false, wholeLibrarySearched)}
                  </p>
                ) : null}
                {/* A word nothing holds ("zzqqxxyy") still has things nearest to it in meaning: say that nothing was found. */}
                {own.length > 0 &&
                own.every((result) => result.sources.length > 0 && result.sources.every((source) => source === "semantic")) ? (
                  <p className="mt-1 text-small text-ink">
                    Nothing has these words. These are only the nearest in meaning, and may not be about it at all.
                  </p>
                ) : null}
                {(() => {
                  const ignored =
                    own.length > 0 && data.ignored.length > 0 ? (
                      <p className="mt-1 text-small text-ink-muted">
                        Left out of the search, as words that only shape a question: {data.ignored.map((word) => `“${word}”`).join(", ")}.
                      </p>
                    ) : null;
                  const also =
                    own.length > 0 ? (
                      <AlsoSearched also={data.alsoSearched} exact={exact} onExact={(only) => setParam("exact", only ? "1" : undefined)} />
                    ) : null;
                  if (!narrow) return [ignored, also];
                  const modes =
                    semanticOffered || mode ? (
                      <Segmented
                        label="How to search"
                        value={mode ?? data.mode}
                        onChange={(next) => setParam("mode", next)}
                        className="mt-2 justify-self-start"
                        options={[
                          { value: "hybrid", label: "Best of both" },
                          { value: "keyword", label: "Exact words" },
                          { value: "semantic", label: "By meaning" },
                        ]}
                      />
                    ) : null;
                  return ignored || modes || data.alsoSearched.length > 0 ? (
                    <AboutTheseResults key="about">
                      {ignored}
                      {also}
                      {modes}
                    </AboutTheseResults>
                  ) : null;
                })()}
                {data.didYouMean ? <DidYouMean suggestion={data.didYouMean} to={searchFor(data.didYouMean.query)} /> : null}
                {data.householdShown ? (
                  <p className="mt-1 text-small text-ink-muted">
                    Emergency plans and supplies are those of {data.householdShown}, the current household.
                  </p>
                ) : null}
                {data.placesFirst && data.places.length > 0 ? <PlacesStrip places={data.places} /> : null}
                {referenceBelow ? <ReferenceLine reference={reference} inList={inList} firstPage={page === 1} /> : null}
                {referenceBelow && reference.instead ? <Instead suggestion={reference.instead} className="mt-1" /> : null}
                <Warnings warnings={data.warnings} />
                {list.shown.length > 0 && data.apart && data.notInLibrary?.length ? (
                  // Not about the question: the words left only say what to do. Apart, under a heading that says so.
                  <section aria-labelledby="apart-results" className="mt-4">
                    <h2 id="apart-results" className="text-small font-medium text-ink-muted">
                      Not about {quoted(data.notInLibrary)}: pages with your other words
                    </h2>
                    <ol className="mt-1 divide-y divide-border" {...list.hold}>
                      {list.shown.map((result) => (
                        <ResultRow key={`${result.kind}:${result.entityId}`} result={result} />
                      ))}
                    </ol>
                  </section>
                ) : list.shown.length > 0 ? (
                  // Reference articles join it as they come, in score order; a person's own never wait for them.
                  <ol className="mt-1 divide-y divide-border" {...list.hold}>
                    {list.shown.map((result) => (
                      <ResultRow key={`${result.kind}:${result.entityId}`} result={result} />
                    ))}
                  </ol>
                ) : null}
                <Waiting count={list.waiting} noun="result" />
                {referenceBelow ? (
                  <>
                    <ReferenceTrouble reference={reference} />
                    {reference.status === "searching" ? <StillSearching reference={reference} className="mt-2" /> : null}
                    {reference.status === "done" && reference.results.length > inList ? (
                      <Button className="mt-4" onClick={() => setParam("kind", "reference")}>
                        See all {reference.results.length} reference results
                      </Button>
                    ) : null}
                    <SearchAll reference={reference} onAll={() => setParam("collections", "all")} className="mt-4" />
                  </>
                ) : null}
                {data.total > PAGE_SIZE ? (
                  <Pager page={page} pages={Math.ceil(data.total / PAGE_SIZE)} onPage={(next) => setParam("page", String(next))} />
                ) : null}
                {!data.placesFirst && data.places.length > 0 ? <PlacesStrip places={data.places} /> : null}
                {everything && page === 1 ? <AnswersOffer question={data.query} className="mt-8" /> : null}
              </div>
              {toDownloadShown ? (
                <section aria-labelledby="download-results" className="mt-8 border-t border-border pt-5">
                  <h2 id="download-results" className="text-lead font-medium text-ink">
                    Available to download
                  </h2>
                  <p className="mt-1 text-small text-ink-muted">Not on this device: each needs a connection to download first.</p>
                  <ol className="divide-y divide-border">
                    {toDownload.map((result) => (
                      <ResultRow key={`${result.kind}:${result.entityId}`} result={result} heading="h3" />
                    ))}
                  </ol>
                </section>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </Page>
  );
}
