/**
 * The lake, drawn in SVG with the game's own colours: the sky of the time of day with the sun
 * or the moon, the far bank and its trees, deep water out under it, reeds at the near edge, the
 * near bank and the rod. The float sits at the spot cast to, trembles before a bite and goes
 * under at one; a hooked fish is a shadow at the end of the line, which sags when it is slack.
 * The float bobs and trembles only where motion is welcome: with reduced motion it holds still,
 * and every state is also in words beside the picture.
 */
import { useId } from "react";
import { type Period, type Round, SPOT_METRES, type Spot } from "./engine";

const W = 400;
const H = 240;
const WATER_TOP = 116;
/** Where the float sits at each spot, and where the rod's tip is. */
const FLOAT_AT: Record<Spot, [number, number]> = { reeds: [112, 204], open: [204, 172], deep: [282, 138] };
const TIP: [number, number] = [334, 132];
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

function lerp(a: [number, number], b: [number, number], t: number): [number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Where a hooked fish is: on the way from its spot to the near bank, by how much line is left out. */
function fishAt(round: Round): [number, number] {
  const metres = round.fish?.metres ?? SPOT_METRES[round.spot];
  const out = Math.max(0, Math.min(1.35, metres / SPOT_METRES[round.spot]));
  const from = FLOAT_AT[round.spot];
  // Beyond the spot (the fish took line), the way goes on out past it.
  return out <= 1 ? lerp(LANDING, from, out) : lerp(from, [from[0] - 30, from[1] - 18], (out - 1) / 0.35);
}

export function Scene({ round, period, calm }: { round: Round; period: Period; calm: boolean }) {
  const clip = useId();
  const [sunX, sunY, sunR] = SUN_AT[period];
  const night = period === "night";
  const { phase } = round;
  const afloat = phase === "waiting" || phase === "bite";
  const playing = phase === "playing";
  const aiming = phase === "ready" || phase === "charging" || phase === "landed" || phase === "lost";
  const tension = playing ? (round.fish?.tension ?? 0) : afloat ? 0.15 : 0;
  const end: [number, number] = playing ? fishAt(round) : FLOAT_AT[round.spot];
  // The line sags when slack and runs straight when tight; the rod bends with it.
  const sag = 34 * (1 - Math.min(1, tension * 1.4));
  const mid: [number, number] = [(TIP[0] + end[0]) / 2, (TIP[1] + end[1]) / 2 + sag];
  const bend = 14 * tension;
  const strength = round.fish?.strength ?? 0.3;
  const running = playing && (round.fish?.running ?? 0) > 0;
  const target = FLOAT_AT[round.spot];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block size-full" aria-hidden preserveAspectRatio="xMidYMid slice">
      <style>
        {"@keyframes fishing-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(1.4px)}}.fishing-bob{animation:fishing-bob 2.6s ease-in-out infinite}" +
          "@keyframes fishing-tremble{0%,100%{transform:translateY(0)}30%{transform:translateY(1.6px)}70%{transform:translateY(-0.6px)}}.fishing-tremble{animation:fishing-tremble .32s linear infinite}" +
          "@keyframes fishing-run{0%,100%{transform:translateX(0)}50%{transform:translateX(-5px)}}.fishing-run{animation:fishing-run .5s ease-in-out infinite}" +
          "@media (prefers-reduced-motion: reduce){.fishing-bob,.fishing-tremble,.fishing-run{animation:none}}"}
      </style>
      <clipPath id={clip}>
        <rect x="0" y={WATER_TOP} width={W} height={H - WATER_TOP} />
      </clipPath>

      {/* The sky, the sun or the moon and stars */}
      <rect width={W} height={WATER_TOP + 4} fill={SKY[period]} />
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

      {/* The far bank and its trees */}
      <path d="M0 108 Q50 96 104 104 T214 100 T320 104 T400 100 V122 H0 Z" fill="var(--game-fish-far)" />
      {[
        [30, 100, 9],
        [44, 98, 12],
        [150, 99, 8],
        [232, 96, 11],
        [248, 99, 8],
        [356, 97, 10],
      ].map(([x, y, r]) => (
        <circle key={x} cx={x} cy={y! - r! + 3} r={r} fill="var(--game-fish-trees)" />
      ))}

      {/* The water, deeper out under the far bank, with a few ripples */}
      <rect y={WATER_TOP} width={W} height={H - WATER_TOP} fill="var(--game-fish-water)" />
      <path d={`M0 ${WATER_TOP} H${W} V150 Q300 160 200 152 T0 156 Z`} fill="var(--game-fish-water-deep)" />
      <g stroke="var(--game-fish-ripple)" strokeWidth="1" strokeLinecap="round" opacity="0.8">
        <path d="M60 132h22M150 126h16M240 160h24M330 176h18M180 196h20M70 170h14" />
      </g>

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
              <ellipse rx={7 + 12 * strength} ry={2.5 + 3 * strength} fill="var(--game-fish-shadow)" />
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

      {/* The float: it bobs while waiting, trembles before a bite, and is pulled under at one */}
      {afloat ? (
        <g transform={`translate(${end[0]} ${end[1]})`}>
          <ellipse rx="7" ry="2" fill="none" stroke="var(--game-fish-ripple)" strokeWidth="1" />
          {phase === "bite" || round.clock >= round.trembleAt ? (
            <ellipse
              rx={phase === "bite" ? 15 : 11}
              ry={phase === "bite" ? 4.5 : 3.2}
              fill="none"
              stroke="var(--game-fish-ripple)"
              strokeWidth="1"
            />
          ) : null}
          {phase === "bite" ? (
            <ellipse rx="22" ry="6.5" fill="none" stroke="var(--game-fish-ripple)" strokeWidth="0.8" opacity="0.7" />
          ) : null}
          <g
            className={
              calm ? undefined : phase === "waiting" ? (round.clock >= round.trembleAt ? "fishing-tremble" : "fishing-bob") : undefined
            }
          >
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

      {/* The line from the rod's tip */}
      {afloat || playing ? (
        <path
          d={`M${TIP[0]} ${TIP[1]} Q${mid[0]} ${mid[1]} ${end[0]} ${end[1] - (afloat ? 9 : 0)}`}
          fill="none"
          stroke="var(--game-fish-line)"
          strokeWidth="0.9"
        />
      ) : null}

      {/* A landed fish, held up at the bank before it goes back */}
      {phase === "landed" && round.fish ? <LandedFish strength={round.fish.strength} /> : null}

      {/* The reeds at the near edge */}
      <g stroke="var(--game-fish-reed)" strokeWidth="1.6" strokeLinecap="round" fill="none">
        {REEDS.map(([x, foot, height, lean]) => (
          <path key={x} d={`M${x} ${foot} q${lean / 2} ${-height / 2} ${lean} ${-height}`} />
        ))}
      </g>
      {REEDS.filter((_, index) => index % 3 === 0).map(([x, foot, height, lean]) => (
        <rect key={x} x={x + lean - 1.8} y={foot - height - 2} width="3.6" height="9" rx="1.8" fill="var(--game-fish-reed-head)" />
      ))}

      {/* The near bank and the rod */}
      <path
        d="M0 230 Q110 222 210 228 T400 220 V240 H0 Z"
        fill="var(--game-fish-bank)"
        stroke="var(--game-fish-bank-edge)"
        strokeWidth="1.2"
      />
      <path
        d={`M396 242 Q${366 - bend} ${170 + bend} ${TIP[0]} ${TIP[1] + bend * 0.6}`}
        fill="none"
        stroke="var(--game-fish-rod)"
        strokeWidth="3"
        strokeLinecap="round"
      />

      {/* The light of the time of day, laid over everything */}
      {period === "dusk" ? <rect width={W} height={H} fill="var(--game-fish-dusk-wash)" /> : null}
      {night ? <rect y={WATER_TOP} width={W} height={H - WATER_TOP} fill="var(--game-fish-night-wash)" /> : null}
    </svg>
  );
}

/** A fish held up by the bank: bigger for a stronger fish. */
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
