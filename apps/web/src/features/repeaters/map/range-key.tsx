import { REACH_STRENGTHS } from "./range";

/** How many colours the reach's ramp has (`--map-reach-1` to `-7`). */
export const REACH_RAMP_STOPS = 7;

/**
 * The reach's ramp as the key draws it: the same tokens as the map, weakest at the left, evenly spread as the map
 * spreads them over 0 to 30 dB (`REACH_RAMP_TOP_DB`). In the night style the tokens are its one red at three depths.
 */
export const REACH_RAMP_GRADIENT = `linear-gradient(to right, ${Array.from(
  { length: REACH_RAMP_STOPS },
  (_, index) => `var(--map-reach-${index + 1})`,
).join(", ")})`;

/** The strengths weakest first, as they lie along the bar: each a third of it, weak from 0 dB, good 10, strong 20. */
const ALONG_THE_BAR = [...REACH_STRENGTHS].reverse();

/**
 * What the lines of an estimated range on the map mean, in one short row under the answer: the ground in sight, the
 * typical range and the distance rings, each beside a swatch drawn as the map draws it. With a radio's reach
 * (`reach`), a bar of the ramp the map colours it by in place of "In sight", weakest at the left, with each strength
 * named where it begins and a few words for it: strength is told in words as well as colour.
 */
export function RangeKey({
  typical,
  reach = false,
  outlined = false,
}: {
  typical: boolean;
  reach?: boolean;
  /**
   * Drawn as outlines only, beside a point's range, which alone is shaded then (`shadedOf`): the edge is keyed, not the
   * colours, which are the point's and keyed by its card. The key of the repeaters' ranges went on showing the ramp as
   * theirs (outpost-6dsx).
   */
  outlined?: boolean;
}) {
  return (
    <ul aria-label="What the map shows" className="flex flex-wrap gap-x-3 gap-y-1 text-micro text-ink-muted">
      {outlined ? (
        <li className="flex items-center gap-1.5">
          <svg aria-hidden viewBox="0 0 18 6" className="h-1.5 w-[18px]">
            <line x1="0" x2="18" y1="3" y2="3" stroke={reach ? "var(--ink-muted)" : "var(--map-range)"} strokeWidth="2" />
          </svg>
          {reach ? "Edge of the reach" : "Edge of the ground in sight"}
        </li>
      ) : reach ? (
        <li className="basis-full" data-testid="reach-key">
          <span aria-hidden data-testid="reach-bar" className="block h-2.5 rounded-sm" style={{ background: REACH_RAMP_GRADIENT }} />
          <ul aria-label="Strength, weakest first" className="mt-1 grid grid-cols-3 gap-x-1.5">
            {ALONG_THE_BAR.map((strength) => (
              <li key={strength.level} className="border-l border-border-strong pl-1">
                <span className="block font-medium text-ink">{strength.name}</span>
                {strength.about}
              </li>
            ))}
          </ul>
        </li>
      ) : (
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-3 rounded-sm border-2 border-[var(--map-range)] bg-[var(--map-range)]/55" />
          In sight
        </li>
      )}
      {typical ? (
        <li className="flex items-center gap-1.5">
          <svg aria-hidden viewBox="0 0 18 6" className="h-1.5 w-[18px]">
            <line x1="0" x2="18" y1="3" y2="3" stroke="var(--map-range-typical)" strokeWidth="2.5" strokeDasharray="5 2.5" />
          </svg>
          {reach ? "Usual reach" : "Typical range"}
        </li>
      ) : null}
      <li className="flex items-center gap-1.5">
        <svg aria-hidden viewBox="0 0 18 6" className="h-1.5 w-[18px]">
          <line x1="0" x2="18" y1="3" y2="3" stroke="var(--ink-muted)" strokeWidth="1.25" />
        </svg>
        Distance rings
      </li>
    </ul>
  );
}
