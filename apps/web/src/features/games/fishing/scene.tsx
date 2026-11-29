/**
 * The place, drawn in SVG with the game's own colours: the sky of the time of day with the sun
 * or the moon, the far bank or the horizon, the water (or the ice), reeds, rocks or sand at the
 * near edge, and the bank or a boat with the rod. The float sits at the spot cast to, trembles
 * before a bite and goes under at one; with no float the rod tip nods and pulls round instead.
 * A hooked fish is a shadow at the end of the line, which sags when it is slack. Things bob and
 * tremble only where motion is welcome: with reduced motion they hold still, and every state is
 * also in words beside the picture.
 */
import { useId } from "react";
import { type Period, type Round, rulesOf } from "./engine";
import type { Kind } from "./place";

const W = 400;
const H = 240;
/** Where the bait sits at each spot, nearest first, and where the rod's tip is. */
const SPOT_AT: Array<[number, number]> = [
  [112, 204],
  [204, 172],
  [282, 140],
];
const LANDING: [number, number] = [300, 224];

const SKY: Record<Period, string> = {
  dawn: "var(--game-fish-sky-dawn)",
  morning: "var(--game-fish-sky-morning)",
  afternoon: "var(--game-fish-sky-afternoon)",
  dusk: "var(--game-fish-sky-dusk)",
  night: "var(--game-fish-sky-night)",
};

/** The sun's place through the day, low at dawn and dusk; at night the moon instead. */
const SUN_AT: Record<Period, [number, number, number]> = {
  dawn: [46, 104, 13],
  morning: [112, 44, 12],
  afternoon: [262, 38, 12],
  dusk: [352, 100, 14],
  night: [316, 36, 10],
};

/** The reeds' stems, fixed so the picture is the same every time: x, foot, height, lean. */
const REEDS: Array<[number, number, number, number]> = Array.from({ length: 26 }, (_, index) => {
  const x = 4 + index * 3.4 + ((index * 37) % 7);
  const foot = 214 + ((index * 53) % 16);
  const height = 34 + ((index * 29) % 30);
  const lean = ((index * 17) % 9) - 4;
  return [x, foot, height, lean];
});

const STARS: Array<[number, number]> = [
  [30, 22],
  [74, 52],
  [128, 18],
  [176, 64],
  [212, 30],
  [250, 72],
  [362, 58],
  [384, 20],
  [150, 88],
  [96, 82],
];

type Setting = "still" | "river" | "sea" | "ice";
const SETTING: Record<Kind, Setting> = {
  lake: "still",
  pond: "still",
  river: "river",
  stream: "river",
  ice: "ice",
  estuary: "sea",
  shore: "sea",
  reef: "sea",
  kelp: "sea",
  "open-sea": "sea",
  deep: "sea",
};

function lerp(a: [number, number], b: [number, number], t: number): [number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Where a hooked fish is: on the way from its spot to the near bank, by how much line is left out. */
function fishAt(round: Round): [number, number] {
  const start = round.setup.metres[round.cast] || 1;
  const metres = round.fish?.metres ?? start;
  const out = Math.max(0, Math.min(1.35, metres / start));
  const from = SPOT_AT[round.cast]!;
  // Beyond the spot (the fish took line), the way goes on out past it.
  return out <= 1 ? lerp(LANDING, from, out) : lerp(from, [from[0] - 30, from[1] - 18], (out - 1) / 0.35);
}

export function Scene({ round, period, calm, kind }: { round: Round; period: Period; calm: boolean; kind: Kind }) {
  const clip = useId();
  const setting = SETTING[kind];
  const afloatBoat = round.setup.method === "boat" || round.setup.method === "trolling" || kind === "open-sea" || kind === "deep";
  const waterTop = setting === "sea" ? 104 : setting === "river" ? 124 : 116;
  const [sunX, sunY, sunR] = SUN_AT[period];
  const night = period === "night";
  const { phase } = round;
  const rules = rulesOf(round);
  const out = phase === "waiting" || phase === "bite";
  const playing = phase === "playing";
  const aiming = phase === "ready" || phase === "charging" || phase === "landed" || phase === "lost";
  const sign = out && (phase === "bite" || round.clock >= round.trembleAt) && round.setup.pools[round.cast]!.length > 0;
  const tip: [number, number] = afloatBoat ? [330, 150] : [334, 132];
  let end: [number, number] = playing ? fishAt(round) : SPOT_AT[out ? round.cast : round.spot]!;
  // A lure comes in towards the bank as it is wound.
  if (out && rules.retrieve)
    end = lerp(LANDING, SPOT_AT[round.cast]!, Math.max(0, round.lureMetres / (round.setup.metres[round.cast] || 1)));
  // Trolled lures are out behind the boat, deeper for a deeper spot.
  if (out && round.setup.method === "trolling") end = [60 + round.cast * 30, waterTop + 30 + round.cast * 12];
  const tension = playing
    ? (round.fish?.tension ?? 0)
    : out
      ? phase === "bite" && rules.signal !== "float"
        ? 0.7
        : sign && rules.signal !== "float"
          ? 0.35
          : 0.15
      : 0;
  // The line sags when slack and runs straight when tight; the rod bends with it.
  const sag = 34 * (1 - Math.min(1, tension * 1.4));
  const mid: [number, number] = [(tip[0] + end[0]) / 2, (tip[1] + end[1]) / 2 + sag];
  const bend = 14 * tension;
  const strength = round.fish?.strength ?? 0.3;
  const running = playing && (round.fish?.running ?? 0) > 0;
  const target = SPOT_AT[round.spot]!;
  const nod = !calm && sign && phase === "waiting" && rules.signal !== "float" ? "fishing-tremble" : undefined;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block size-full" aria-hidden preserveAspectRatio="xMidYMid slice">
      <style>
        {"@keyframes fishing-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(1.4px)}}.fishing-bob{animation:fishing-bob 2.6s ease-in-out infinite}" +
          "@keyframes fishing-tremble{0%,100%{transform:translateY(0)}30%{transform:translateY(1.6px)}70%{transform:translateY(-0.6px)}}.fishing-tremble{animation:fishing-tremble .32s linear infinite}" +
          "@keyframes fishing-run{0%,100%{transform:translateX(0)}50%{transform:translateX(-5px)}}.fishing-run{animation:fishing-run .5s ease-in-out infinite}" +
          "@media (prefers-reduced-motion: reduce){.fishing-bob,.fishing-tremble,.fishing-run{animation:none}}"}
      </style>
      <clipPath id={clip}>
        <rect x="0" y={waterTop} width={W} height={H - waterTop} />
      </clipPath>

      {/* The sky, the sun or the moon and stars */}
      <rect width={W} height={waterTop + 4} fill={SKY[period]} />
      {night ? (
        <>
          {STARS.map(([x, y]) => (
            <circle key={`${x},${y}`} cx={x} cy={y} r="1.1" fill="var(--game-fish-moon)" />
          ))}
          <circle cx={sunX} cy={sunY} r={sunR} fill="var(--game-fish-moon)" />
          <circle cx={sunX + 4} cy={sunY - 3} r={sunR - 1} fill={SKY.night} />
        </>
      ) : (
        <circle cx={sunX} cy={sunY} r={sunR} fill="var(--game-fish-sun)" />
      )}

      {/* The far bank and its trees, or a headland on the horizon */}
      {setting === "sea" ? (
        <path
          d={`M300 ${waterTop} Q330 ${waterTop - 14} 360 ${waterTop - 10} T400 ${waterTop - 6} V${waterTop + 2} H300 Z`}
          fill="var(--game-fish-far)"
        />
      ) : (
        <>
          <path
            d={`M0 ${waterTop - 8} Q50 ${waterTop - 20} 104 ${waterTop - 12} T214 ${waterTop - 16} T320 ${waterTop - 12} T400 ${waterTop - 16} V${waterTop + 6} H0 Z`}
            fill="var(--game-fish-far)"
          />
          {[
            [30, 9],
            [44, 12],
            [150, 8],
            [232, 11],
            [248, 8],
            [356, 10],
          ].map(([x, r]) => (
            <circle key={x} cx={x} cy={waterTop - 16 - r! + 3} r={r} fill="var(--game-fish-trees)" />
          ))}
        </>
      )}

      {/* The water, deeper out, with a few ripples; or the ice, with holes at the spots */}
      {setting === "ice" ? (
        <>
          <rect y={waterTop} width={W} height={H - waterTop} fill="var(--game-fish-ice)" />
          <g stroke="var(--game-fish-ice-edge)" strokeWidth="0.8" fill="none" opacity="0.7">
            <path d="M40 140l40 8M150 132l30 10M240 190l50-6M300 150l40 12M90 212l40-4" />
          </g>
          {SPOT_AT.map(([x, y]) => (
            <ellipse
              key={x}
              cx={x}
              cy={y}
              rx="11"
              ry="4"
              fill="var(--game-fish-water-deep)"
              stroke="var(--game-fish-ice-edge)"
              strokeWidth="1"
            />
          ))}
        </>
      ) : (
        <>
          <rect y={waterTop} width={W} height={H - waterTop} fill="var(--game-fish-water)" />
          <path d={`M0 ${waterTop} H${W} V150 Q300 160 200 152 T0 156 Z`} fill="var(--game-fish-water-deep)" />
          <g stroke="var(--game-fish-ripple)" strokeWidth="1" strokeLinecap="round" opacity="0.8">
            {setting === "river" ? (
              <path d="M40 140l24 2M120 150l30 3M230 146l26 2M300 168l30 3M150 196l28 3M60 180l22 2M340 200l24 2" />
            ) : (
              <path d="M60 132h22M150 126h16M240 160h24M330 176h18M180 196h20M70 170h14" />
            )}
          </g>
          {kind === "pond" ? (
            <g fill="var(--game-fish-lily)">
              <path d="M150 210a9 4 0 1 0 1 0z" />
              <path d="M172 216a7 3 0 1 0 1 0z" />
              <path d="M60 190a8 3 0 1 0 1 0z" />
            </g>
          ) : null}
        </>
      )}

      {/* Where the next cast goes */}
      {aiming ? (
        <ellipse
          cx={target[0]}
          cy={target[1]}
          rx="16"
          ry="5"
          fill="none"
          stroke="var(--game-fish-target)"
          strokeWidth="1.6"
          strokeDasharray="4 3"
        />
      ) : null}

      {/* A hooked fish: its shadow under the water, with a wake while it runs */}
      {playing ? (
        <g clipPath={`url(#${clip})`}>
          <g transform={`translate(${end[0]} ${end[1] + 5})`}>
            <g className={running && !calm ? "fishing-run" : undefined}>
              <ellipse rx={7 + 12 * Math.min(1.3, strength)} ry={2.5 + 3 * Math.min(1.3, strength)} fill="var(--game-fish-shadow)" />
              {running ? (
                <path
                  d={`M${-10 - 12 * strength} -4 L0 -1 L${-10 - 12 * strength} 2`}
                  fill="none"
                  stroke="var(--game-fish-ripple)"
                  strokeWidth="1.2"
                />
              ) : null}
            </g>
          </g>
        </g>
      ) : null}

      {/* Rings on the water at a sign and at a bite */}
      {out ? (
        <g transform={`translate(${end[0]} ${end[1]})`} fill="none" stroke="var(--game-fish-ripple)">
          <ellipse rx="7" ry="2" strokeWidth="1" />
          {sign ? <ellipse rx={phase === "bite" ? 15 : 11} ry={phase === "bite" ? 4.5 : 3.2} strokeWidth="1" /> : null}
          {phase === "bite" ? <ellipse rx="22" ry="6.5" strokeWidth="0.8" opacity="0.7" /> : null}
        </g>
      ) : null}

      {/* The float: it bobs while waiting, trembles before a bite, and is pulled under at one */}
      {out && rules.signal === "float" ? (
        <g transform={`translate(${end[0]} ${end[1]})`}>
          <g className={calm ? undefined : phase === "waiting" ? (sign ? "fishing-tremble" : "fishing-bob") : undefined}>
            <g transform={phase === "bite" ? "translate(0 7)" : undefined}>
              <rect
                x="-2.2"
                y="-11"
                width="4.4"
                height="5"
                rx="1.6"
                fill="var(--game-fish-float-tip)"
                stroke="var(--game-fish-edge)"
                strokeWidth="0.6"
              />
              <rect
                x="-2.2"
                y="-6.5"
                width="4.4"
                height="6.5"
                rx="1.8"
                fill="var(--game-fish-float)"
                stroke="var(--game-fish-edge)"
                strokeWidth="0.6"
              />
            </g>
          </g>
        </g>
      ) : null}
      {/* A fly on the surface: a small bright point */}
      {out && rules.signal === "rise" && phase === "waiting" ? (
        <circle cx={end[0]} cy={end[1] - 1} r="2" fill="var(--game-fish-float-tip)" />
      ) : null}

      {/* The line from the rod's tip */}
      {out || playing ? (
        <path
          d={`M${tip[0]} ${tip[1] + bend * 0.6} Q${mid[0]} ${mid[1]} ${end[0]} ${end[1] - (out && rules.signal === "float" ? 9 : 0)}`}
          fill="none"
          stroke="var(--game-fish-line)"
          strokeWidth="0.9"
        />
      ) : null}

      {/* A landed fish, held up before it goes back */}
      {phase === "landed" && round.fish ? <LandedFish strength={round.fish.strength} /> : null}

      {/* The near edge: reeds in fresh water, rocks by the sea */}
      {setting === "still" || setting === "river" ? (
        <>
          <g stroke="var(--game-fish-reed)" strokeWidth="1.6" strokeLinecap="round" fill="none">
            {REEDS.map(([x, foot, height, lean]) => (
              <path key={x} d={`M${x} ${foot} q${lean / 2} ${-height / 2} ${lean} ${-height}`} />
            ))}
          </g>
          {REEDS.filter((_, index) => index % 3 === 0).map(([x, foot, height, lean]) => (
            <rect key={x} x={x + lean - 1.8} y={foot - height - 2} width="3.6" height="9" rx="1.8" fill="var(--game-fish-reed-head)" />
          ))}
        </>
      ) : setting === "sea" && !afloatBoat ? (
        <g fill="var(--game-fish-rock)" stroke="var(--game-fish-edge)" strokeWidth="0.6">
          <path d="M0 214 Q14 196 34 200 Q52 190 64 206 Q74 214 70 232 H0 Z" />
          <path d="M70 226 Q84 214 98 222 Q106 228 104 236 H70 Z" />
        </g>
      ) : null}

      {/* The bank, the beach or a boat, and the rod */}
      {afloatBoat ? (
        <path
          d="M250 214 L400 210 V240 H262 Q252 230 250 214 Z"
          fill="var(--game-fish-boat)"
          stroke="var(--game-fish-edge)"
          strokeWidth="1.2"
        />
      ) : (
        <path
          d="M0 230 Q110 222 210 228 T400 220 V240 H0 Z"
          fill={setting === "sea" ? "var(--game-fish-sand)" : setting === "ice" ? "var(--game-fish-ice-edge)" : "var(--game-fish-bank)"}
          stroke="var(--game-fish-bank-edge)"
          strokeWidth="1.2"
        />
      )}
      <g className={nod}>
        <path
          d={`M396 242 Q${366 - bend} ${(afloatBoat ? 186 : 170) + bend} ${tip[0]} ${tip[1] + bend * 0.6}`}
          fill="none"
          stroke="var(--game-fish-rod)"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </g>

      {/* The light of the time of day, laid over everything */}
      {period === "dusk" ? <rect width={W} height={H} fill="var(--game-fish-dusk-wash)" /> : null}
      {night ? <rect y={waterTop} width={W} height={H - waterTop} fill="var(--game-fish-night-wash)" /> : null}
    </svg>
  );
}

/** A fish held up: bigger for a stronger fish. */
function LandedFish({ strength }: { strength: number }) {
  const scale = 0.7 + 0.8 * Math.min(1.2, strength);
  return (
    <g transform={`translate(262 200) scale(${scale})`}>
      <path d="M14 0 L24 -7 L22 0 L24 7 Z" fill="var(--game-fish-fish)" stroke="var(--game-fish-edge)" strokeWidth="0.6" />
      <ellipse rx="16" ry="6.5" fill="var(--game-fish-fish)" stroke="var(--game-fish-edge)" strokeWidth="0.6" />
      <path d="M-14 1.5 Q0 6 14 1.5" fill="var(--game-fish-fish-belly)" opacity="0.8" />
      <circle cx="-9.5" cy="-1.5" r="1.3" fill="var(--game-fish-edge)" />
      <path d="M-4 -6 L2 -10 L6 -5.5" fill="var(--game-fish-fish)" stroke="var(--game-fish-edge)" strokeWidth="0.5" />
    </g>
  );
}

/** A small fish drawn as an outline for a kind not yet caught, and filled for one caught. */
export function FishMark({ caught }: { caught: boolean }) {
  return (
    <svg viewBox="-26 -10 52 20" aria-hidden className="h-4 w-10 shrink-0">
      <path
        d="M14 0 L24 -7 L22 0 L24 7 Z M-16 0 A16 6.5 0 1 0 16 0 A16 6.5 0 1 0 -16 0 Z"
        fill={caught ? "var(--primary)" : "none"}
        stroke={caught ? "var(--primary)" : "var(--ink-muted)"}
        strokeWidth="1.6"
        strokeDasharray={caught ? undefined : "3 2"}
      />
    </svg>
  );
}
