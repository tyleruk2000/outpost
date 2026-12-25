/**
 * The whole-coverage view from a point: of the repeaters held, how many stand inside the estimated range drawn from it,
 * and which. For a hilltop or a planned site: "from up here, which repeaters could I work?"
 *
 * Nothing new is worked out. The range is the one already on the map (`drawnRange`: the ground in sight, or with a
 * radio the ground within its reach); each repeater's listed position is looked up in it, at the nearest bearing and
 * the sample it falls in, as the shading is drawn. The repeaters are asked of this Outpost's own list, nearest first,
 * out to the furthest ground the range reaches and no further.
 *
 * What it is not: the range is worked out for a station at the height chosen (a handheld's 1.5 m unless told
 * otherwise) and, with a radio, a set of the same kind. A repeater's aerial is higher and better than that, so the
 * count is cautious; and it takes no account of which band a repeater is on. The card says so.
 */
import {
  bearingDegrees,
  formatMHz,
  haversineMeters,
  type RepeaterDto,
  type RepeaterListResponse,
  rangeGrid,
  rangeRadio,
  reachGrid,
  type SightRange,
} from "@outpost/shared";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { useRepeatersOverview } from "@/features/repeaters/data";
import { isReachDrawn, rangeExtent, reachLevelAt, reachLevelWord, seenAt } from "@/features/repeaters/map/range";
import { api, errorMessage } from "@/lib/api";
import { formatDistance, formatTrueBearing } from "@/lib/map/geo";
import { cn, plural } from "@/lib/utils";

/** How many are asked for at a time: the most the list gives in one answer. */
const PAGE = 200;
/** The most repeaters looked up for one range, nearest first; beyond it the card says the rest were not checked. */
export const REPEATERS_CHECKED_MOST = 600;

export interface RepeaterInRange {
  repeater: RepeaterDto;
  /** From the point to the repeater's listed position. */
  meters: number;
  /** The compass bearing from the point to it, in degrees. */
  bearingDeg: number;
  /** How strong the radio's reach is there (1 weak, 2 good, 3 strong); null for line of sight, which has no strengths. */
  level: 1 | 2 | 3 | null;
}

/**
 * Those of `repeaters` whose listed position is inside the range as the map draws it, nearest first. `range` is what
 * `drawnRange` gives. With no terrain the range is the smooth-Earth horizon, a plain circle, and so is this.
 */
export function repeatersInRange(range: SightRange, repeaters: readonly RepeaterDto[]): RepeaterInRange[] {
  const flat = range.coverage === "none" || range.bearingCount === 0;
  const sight = flat ? null : rangeGrid(range);
  const reach = !flat && isReachDrawn(range) ? reachGrid(range) : null;
  const extent = rangeExtent(range);
  const inside: RepeaterInRange[] = [];
  for (const repeater of repeaters) {
    if (repeater.lat === null || repeater.lon === null) continue;
    const meters = haversineMeters(range.at.lat, range.at.lon, repeater.lat, repeater.lon);
    if (meters > extent) continue;
    const bearingDeg = bearingDegrees(range.at.lat, range.at.lon, repeater.lat, repeater.lon);
    let level: RepeaterInRange["level"] = null;
    if (reach) {
      const found = reachLevelAt(range, reach, bearingDeg, meters);
      if (found === 0) continue;
      level = found;
    } else if (sight && seenAt(range, sight, bearingDeg, meters) < 0.5) continue;
    inside.push({ repeater, meters, bearingDeg, level });
  }
  return inside.sort((a, b) => a.meters - b.meters || a.repeater.callsign.localeCompare(b.repeater.callsign));
}

/** The repeaters held within a distance of a place, nearest first, off-air ones left out: up to `REPEATERS_CHECKED_MOST`. */
async function repeatersNear(near: string, withinKm: number, signal?: AbortSignal): Promise<{ total: number; repeaters: RepeaterDto[] }> {
  const repeaters: RepeaterDto[] = [];
  let total = 0;
  while (repeaters.length < REPEATERS_CHECKED_MOST) {
    const page = await api.get<RepeaterListResponse>(
      "/api/repeaters",
      { near, withinKm, hideOffAir: "1", limit: PAGE, offset: repeaters.length },
      signal,
    );
    total = page.total;
    repeaters.push(...page.repeaters);
    if (page.repeaters.length < PAGE || repeaters.length >= total) break;
  }
  return { total, repeaters };
}

const quiet = "text-small text-ink-muted";

/**
 * On the card of a point's range, once the range is known: "4 repeaters inside this range", opening to the list. Shows
 * nothing, and asks for no list, where no repeater with a position is held.
 */
export function RangeRepeaters({
  range,
  station,
}: {
  /** The range as the map draws it (`drawnRange`). */
  range: SightRange;
  /** The other station the range was worked out for, as words in a sentence: "a handheld". */
  station: string;
}) {
  const [open, setOpen] = useState(false);
  const overview = useRepeatersOverview();
  const held = (overview.data?.withPosition ?? 0) > 0;
  const near = `${range.at.lat.toFixed(5)},${range.at.lon.toFixed(5)}`;
  const withinKm = Math.max(1, Math.ceil(rangeExtent(range) / 1000));
  const nearby = useQuery({
    queryKey: ["repeaters", "in-range", near, withinKm],
    queryFn: ({ signal }) => repeatersNear(near, withinKm, signal),
    enabled: held,
    staleTime: 60_000,
  });
  const inside = useMemo(() => (nearby.data ? repeatersInRange(range, nearby.data.repeaters) : null), [range, nearby.data]);
  if (!held) return null;
  if (nearby.isError)
    return (
      <p className={quiet} role="alert">
        The repeaters inside this range could not be counted: {errorMessage(nearby.error)}{" "}
        <Button size="sm" variant="ghost" onClick={() => void nearby.refetch()}>
          Try again
        </Button>
      </p>
    );
  if (!inside || !nearby.data)
    return (
      <p className={quiet} role="status">
        Counting the repeaters inside this range…
      </p>
    );
  const unchecked = nearby.data.total > nearby.data.repeaters.length;
  const radio = range.reach && isReachDrawn(range) ? rangeRadio(range.reach.radio).name : null;
  const limits = (
    <p className={quiet}>
      Counted by each repeater's listed position against the shading on the map; those listed as off air are left out. The range is worked
      out for {station} at the other end{radio ? `, with a ${radio} whatever band a repeater is on` : ", for any band"}. A repeater's aerial
      is usually higher and better than that, so one just outside may still be worked, and one inside is not promised.
      {unchecked
        ? ` Only the nearest ${REPEATERS_CHECKED_MOST} were checked; ${plural(nearby.data.total - nearby.data.repeaters.length, "more")} held further out were not.`
        : ""}
    </p>
  );
  if (inside.length === 0)
    return (
      <div className="grid gap-1">
        <p className="text-small text-ink">None of the repeaters held stands inside this range.</p>
        {unchecked ? limits : null}
      </div>
    );
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        className="tabular flex min-h-11 items-center gap-2 text-left text-small font-medium text-ink hover:text-primary"
      >
        <ChevronRight aria-hidden className={cn("size-4 text-ink-muted transition-transform", open && "rotate-90")} />
        {plural(inside.length, "repeater")} inside this range
      </button>
      {open ? (
        <div className="grid gap-1.5 pb-1 pl-6">
          <ul
            aria-label="Repeaters inside this range"
            className="scroll-quiet max-h-56 divide-y divide-border overflow-y-auto border-y border-border"
          >
            {inside.map(({ repeater, meters, bearingDeg, level }) => (
              <li key={repeater.id} className="tabular flex flex-wrap items-baseline gap-x-2 py-1.5 text-small text-ink-muted">
                <Link
                  to={`/radio/repeaters/${repeater.id}`}
                  className="font-medium text-primary underline underline-offset-2 hover:no-underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
                >
                  {repeater.callsign}
                </Link>
                <span className="font-mono text-ink">{formatMHz(repeater.outputHz)} MHz</span>
                <span>
                  {formatDistance(meters)}, {formatTrueBearing(bearingDeg)}
                </span>
                {level !== null ? <span>{reachLevelWord(level)}</span> : null}
              </li>
            ))}
          </ul>
          {limits}
        </div>
      ) : null}
    </div>
  );
}
