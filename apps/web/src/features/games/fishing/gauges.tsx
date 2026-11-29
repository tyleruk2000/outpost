/**
 * The gauges beside the water, each with words as well as a bar: the cast's power with the band
 * for a tidy cast, the winding pace of a lure with its steady band, and the line's tension with
 * the part where it is near breaking marked by stripes as well as colour.
 */
import { cn } from "@/lib/utils";
import { BITE, paceWord, SPOT_POWER, TENSION, tensionWord } from "./engine";

/** A gauge with words: a bar on a track, a marked part of it, and what the number means. */
function Gauge({
  name,
  value,
  words,
  mark,
  markLabel,
  danger,
  more,
}: {
  name: string;
  value: number;
  words: string;
  mark: [number, number];
  markLabel: string;
  danger?: boolean;
  /** A little more, after the name: "12 m out · fresh". */
  more?: string;
}) {
  const percent = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="grid gap-1">
      <div className="flex items-baseline justify-between gap-3 text-small">
        <span className="text-ink-muted">
          {name}
          {more ? <span className="tabular"> · {more}</span> : null}
        </span>
        <span className="tabular font-medium text-ink">
          {words}, {percent}%
        </span>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a native meter cannot draw the marked part of the track */}
      <div
        role="meter"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}%, ${words.toLowerCase()}`}
        className="relative h-5 overflow-hidden rounded-control border border-border-strong bg-surface-strong"
      >
        <div
          aria-hidden
          className={cn("absolute inset-y-0", danger ? "bg-danger-soft" : "bg-primary-soft")}
          style={{
            left: `${mark[0] * 100}%`,
            width: `${(mark[1] - mark[0]) * 100}%`,
            backgroundImage: danger ? "repeating-linear-gradient(135deg, var(--danger) 0 2px, transparent 2px 7px)" : undefined,
          }}
        />
        <div
          aria-hidden
          className={cn("absolute inset-y-1 left-0 rounded-r-[3px]", danger && value >= mark[0] ? "bg-danger" : "bg-primary")}
          style={{ width: `${percent}%` }}
        />
      </div>
      <div aria-hidden className={cn("relative h-4 text-micro text-ink-muted", danger && "max-md:hidden")}>
        <span
          className="absolute whitespace-nowrap"
          style={mark[0] > 0.5 ? { right: `${(1 - mark[1]) * 100}%` } : { left: `${mark[0] * 100}%` }}
        >
          {markLabel}
        </span>
      </div>
    </div>
  );
}

export function TensionGauge({ tension, more }: { tension: number; more?: string }) {
  return (
    <Gauge
      name="Line tension"
      value={tension}
      words={tensionWord(tension)}
      mark={[TENSION.warn, 1]}
      markLabel="Near breaking past here"
      danger
      more={more}
    />
  );
}

export function PowerGauge({ power, spot }: { power: number; spot: number }) {
  const band = SPOT_POWER[spot] ?? SPOT_POWER[1]!;
  const tidy = power >= band[0] && power <= band[1];
  return (
    <Gauge
      name="Cast power"
      value={power}
      words={tidy ? "Just right" : power < band[0] ? "Gentle" : "Hard"}
      mark={band}
      markLabel="Tidy cast"
    />
  );
}

export function PaceGauge({ pace }: { pace: number }) {
  return <Gauge name="Winding pace" value={pace} words={paceWord(pace)} mark={[...BITE.pace]} markLabel="Steady" />;
}

/** A steady winding speed in words: "steady (55%)". */
export function windWords(speed: number): string {
  return `${paceWord(speed).toLowerCase()} (${Math.round(speed * 100)}%)`;
}
