/**
 * Two of the radio calculators drawn: where the wire goes for each kind of antenna, with
 * the lengths the calculator gives, and why two antennas' horizons add up, over an
 * Earth drawn small enough for its curve to show.
 */

import { type Point, polar, textWidth } from "@/features/diagrams/geometry";
import { Arrow, Label, Line, Mark, Path, Plate, type PlateBox } from "@/features/diagrams/plate";
import { formatFigure } from "@/lib/tool-kit";
import type { AntennaKind } from "./formulas";

const metres = (value: number) => `${formatFigure(value, { decimals: 2 })} m`;
const km = (value: number) => `${formatFigure(value / 1000, { decimals: 1 })} km`;

/** A dimension: a line with open heads at both ends and its figure beside it. */
function Dimension({ from, to, text, font, below = false }: { from: Point; to: Point; text: string; font: number; below?: boolean }) {
  const mid: Point = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  const vertical = Math.abs(to[0] - from[0]) < 1;
  return (
    <g>
      <Arrow from={from} to={to} stroke="guide" both />
      <Label
        at={vertical ? [mid[0] + font * 0.6, mid[1]] : [mid[0], mid[1] + (below ? font * 0.95 : -font * 0.95)]}
        anchor={vertical ? "start" : "middle"}
        tone="figure"
      >
        {text}
      </Label>
    </g>
  );
}

/**
 * Words broken into lines no wider than `room`, a word to a line at the least: on a phone with the largest text,
 * "coax to the radio" ran past the edge of the drawing on one line. Reckoned at 85% of `textWidth`, which
 * allows for the widest letters: for these lower-case names in full it broke lines that fitted at ordinary sizes.
 */
function wrap(text: string, room: number, font: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    const last = lines[lines.length - 1];
    if (last !== undefined && textWidth(`${last} ${word}`, font) * 0.85 <= room) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** The space from one line of a label to the next. */
const LINE = 1.45;

/** A label of one or more lines, the first centred on `at`. */
function Lines({ at, lines, font }: { at: Point; lines: string[]; font: number }) {
  return (
    <>
      {lines.map((line, index) => (
        <Label key={line} at={[at[0], at[1] + index * font * LINE]} anchor="start">
          {line}
        </Label>
      ))}
    </>
  );
}

export function AntennaPlate({ kind, total, leg }: { kind: AntennaKind; total: number; leg: number | null }) {
  const words =
    kind === "dipole"
      ? `A half-wave dipole: two legs of ${metres(leg!)} either side of the feed point, ${metres(total)} tip to tip, the coax joined at the middle.`
      : kind === "efhw"
        ? `An end-fed half-wave: one wire of ${metres(total)}, fed at one end through a matching transformer.`
        : `A quarter-wave vertical: an upright of ${metres(total)} fed at its foot, working against radials or a ground plane.`;
  return (
    <Plate
      name={`antenna-${kind}`}
      maxWidth={32}
      caption={words}
      description={`A drawing of the antenna with its lengths marked. ${words}`}
      height={(box) => (kind === "quarter" ? verticalLayout(box).height : wireLayout(box).height)}
    >
      {(box) => (kind === "quarter" ? vertical(box) : wire(box))}
    </Plate>
  );

  /** Where a wire antenna's parts go: the labels take more lines, and the drawing more height, when the room is narrow for the text. */
  function wireLayout(box: PlateBox) {
    const f = box.font;
    const left = f * 1.2;
    const right = box.width - f * 1.2;
    const y = f * 3;
    if (kind === "dipole") {
      const feedX = (left + right) / 2;
      const coax = wrap("coax to the radio", box.width - (feedX + f * 0.6), f);
      // One line sits beside the middle of the feed line, as it always has; more start higher and the feed line reaches past them.
      const coaxAt = y + (coax.length === 1 ? f * 2.4 : f * 1.6);
      const feedEnd = Math.max(y + f * 3.4, coaxAt + (coax.length - 1) * f * LINE + f * 0.8);
      return { f, left, right, y, feedX, coax, coaxAt, feedEnd, transformer: [], height: feedEnd + f * 3.2 };
    }
    const room = box.width - (left + f * 1.1);
    const transformer = wrap("matching transformer", room, f);
    const coax = wrap("coax to the radio", room, f);
    const coaxAt = y + f * 3.2 + (transformer.length - 1) * f * LINE;
    const feedEnd = coaxAt + (coax.length - 1) * f * LINE + f * 0.8;
    return { f, left, right, y, feedX: left + f * 0.7, coax, coaxAt, feedEnd, transformer, height: Math.max(f * 9.6, feedEnd + f * 1.6) };
  }

  function wire(box: PlateBox) {
    const { f, left, right, y, feedX, coax, coaxAt, feedEnd, transformer } = wireLayout(box);
    const wireLeft = kind === "dipole" ? left : feedX;
    return (
      <g>
        <line x1={wireLeft} y1={y} x2={right} y2={y} className="stroke-ink" strokeWidth={2} strokeLinecap="round" />
        {kind === "dipole" ? <circle cx={wireLeft} cy={y} r={3} className="fill-page stroke-ink" strokeWidth={1.5} /> : null}
        <circle cx={right} cy={y} r={3} className="fill-page stroke-ink" strokeWidth={1.5} />
        {kind === "dipole" ? (
          <>
            <Dimension from={[left, y - f * 1.1]} to={[feedX - 3, y - f * 1.1]} text={metres(leg!)} font={f} />
            <Dimension from={[feedX + 3, y - f * 1.1]} to={[right, y - f * 1.1]} text={metres(leg!)} font={f} />
            <Mark at={[feedX, y]} accent />
            <Line from={[feedX, y + 4]} to={[feedX, feedEnd]} stroke="object" />
            <Lines at={[feedX + f * 0.6, coaxAt]} lines={coax} font={f} />
            <Dimension from={[left, feedEnd + f]} to={[right, feedEnd + f]} text={`${metres(total)} tip to tip`} font={f} below />
          </>
        ) : (
          <>
            <rect
              x={left - f * 0.7}
              y={y - f * 0.55}
              width={f * 1.4}
              height={f * 1.1}
              rx={2}
              className="fill-page stroke-primary"
              strokeWidth={2}
            />
            <Lines at={[left + f * 1.1, y + f * 1.5]} lines={transformer} font={f} />
            <Line from={[left, y + f * 0.55]} to={[left, feedEnd]} stroke="object" />
            <Lines at={[left + f * 1.1, coaxAt]} lines={coax} font={f} />
            <Dimension from={[feedX, y - f * 1.1]} to={[right, y - f * 1.1]} text={metres(total)} font={f} />
          </>
        )}
      </g>
    );
  }

  /** The upright's drawing, taller by a line for each line more that the words under the radials take. */
  function verticalLayout(box: PlateBox) {
    const f = box.font;
    const drawing = Math.min(box.rem * 14, box.width * 0.7);
    const x = box.width * 0.45;
    const radial = Math.min(box.width * 0.3, f * 8);
    const ground = wrap("radials or a ground plane", box.width - (x - radial), f);
    return { f, drawing, x, radial, ground, height: drawing + (ground.length - 1) * f * LINE };
  }

  function vertical(box: PlateBox) {
    const { f, drawing, x, radial, ground } = verticalLayout(box);
    const top = f * 1;
    const foot = drawing - radial * 0.32 - f * 2.2;
    return (
      <g>
        <line x1={x} y1={top} x2={x} y2={foot - 4} className="stroke-ink" strokeWidth={2} strokeLinecap="round" />
        <circle cx={x} cy={top} r={3} className="fill-page stroke-ink" strokeWidth={1.5} />
        <Mark at={[x, foot]} accent />
        {[-1, 1].map((side) => (
          <Line key={side} from={[x, foot]} to={[x + side * radial, foot + radial * 0.32]} stroke="object" />
        ))}
        <Dimension from={[x + f * 1.2, top]} to={[x + f * 1.2, foot - 4]} text={metres(total)} font={f} />
        <Lines at={[x - radial, foot + radial * 0.32 + f * 1.1]} lines={ground} font={f} />
        <Label at={[x - f * 0.7, foot - f * 1]} anchor="end">
          feed
        </Label>
      </g>
    );
  }
}

/**
 * Two antennas over a smooth Earth, the line of sight between their tops just grazing it.
 * The Earth is drawn far smaller than it is, with its curve and the masts in the right
 * proportion to each other: each distance is the real one written beside it.
 */
export function HorizonPlate({
  heightA,
  heightB,
  horizonA,
  horizonB,
}: {
  heightA: number;
  heightB: number;
  horizonA: number;
  horizonB: number;
}) {
  const total = horizonA + horizonB;
  return (
    <Plate
      name="radio-horizon"
      maxWidth={34}
      caption={`The line of sight from the top of one antenna to the other just grazes the Earth's curve. Each antenna sees ${heightB > 0 ? "its own horizon" : "to its horizon"}: ${km(horizonA)} for yours${heightB > 0 ? `, ${km(horizonB)} for the other` : ""}; together ${km(total)}. The Earth is drawn far smaller than it is so that its curve shows.`}
      description={`An arc of the Earth with an antenna at each end. A straight line from the top of one to the top of the other touches the Earth at one point between them, ${km(horizonA)} from yours and ${km(horizonB)} from the other.`}
      height={(box) => layout(box).height}
    >
      {(box) => draw(layout(box))}
    </Plate>
  );

  function layout(box: PlateBox) {
    const f = box.font;
    const spread = 46;
    const a = total > 0 ? (spread * horizonA) / total : spread / 2;
    const b = spread - a;
    const tan = (deg: number) => Math.tan((deg * Math.PI) / 180);
    const side = Math.max(f * 1.2, textWidth(`${formatFigure(Math.max(heightA, heightB))} m`, f) + f);
    const r = (box.width - 2 * side) / (tan(a) + tan(b));
    const drop = (deg: number) => r * (1 - Math.cos((deg * Math.PI) / 180));
    const deepest = Math.max(drop(a + 4), drop(b + 4));
    // The two horizons' figures sit over their own spans; where those are too short for both (a phone with the
    // largest text) the other antenna's goes on a row above, and the drawing starts a row lower.
    const touchX = side + r * tan(a);
    const endA = (side + touchX) / 2 + textWidth(km(horizonA), f) / 2;
    const startB = (touchX + touchX + r * tan(b)) / 2 - textWidth(km(horizonB), f) / 2;
    const stacked = heightB > 0 && endA + f * 0.5 > startB;
    const top = f * (stacked ? 3 + LINE : 3);
    return { f, a, b, r, side, top, stacked, height: top + deepest + f * 3.4, width: box.width, tan };
  }

  function draw({ f, a, b, r, side, top, stacked, height, tan }: ReturnType<typeof layout>) {
    const touch: Point = [side + r * tan(a), top];
    const centre: Point = [touch[0], top + r];
    const footA = polar(centre[0], centre[1], r, -a);
    const footB = polar(centre[0], centre[1], r, b);
    const topA: Point = [touch[0] - r * tan(a), top];
    const topB: Point = [touch[0] + r * tan(b), top];
    const arc = Array.from({ length: 41 }, (_, i) => polar(centre[0], centre[1], r, -(a + 4) + ((a + b + 8) * i) / 40));
    const ticks = arc
      .filter((_, i) => i % 2 === 0)
      .map(([x, y]) => {
        const [ix, iy] = polar(x, y, 7, 180 + (Math.atan2(x - centre[0], centre[1] - y) * 180) / Math.PI - 30);
        return `M${x.toFixed(1)},${(y + 1).toFixed(1)}L${ix.toFixed(1)},${iy.toFixed(1)}`;
      })
      .join("");
    const dimY = height - f * 1.4;
    return (
      <g>
        <path d={ticks} className="stroke-ink-muted" strokeWidth={1} strokeLinecap="round" />
        <Path d={arc.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("")} stroke="object" />
        <Line from={topA} to={topB} stroke="subject" />
        <Line from={footA} to={topA} stroke="object" />
        {heightB > 0 ? <Line from={footB} to={topB} stroke="object" /> : null}
        <Mark at={touch} accent r={3.5} />
        <Label at={[(topA[0] + footA[0]) / 2 - f * 0.5, (topA[1] + footA[1]) / 2]} anchor="end" tone="figure">
          {`${formatFigure(heightA)} m`}
        </Label>
        {heightB > 0 ? (
          <Label at={[(topB[0] + footB[0]) / 2 + f * 0.5, (topB[1] + footB[1]) / 2]} anchor="start" tone="figure">
            {`${formatFigure(heightB)} m`}
          </Label>
        ) : null}
        <Dimension from={[topA[0], top - f * 1.3]} to={[touch[0], top - f * 1.3]} text={km(horizonA)} font={f} />
        {heightB > 0 ? (
          <Dimension
            from={[touch[0], top - f * (stacked ? 1.3 + LINE : 1.3)]}
            to={[topB[0], top - f * (stacked ? 1.3 + LINE : 1.3)]}
            text={km(horizonB)}
            font={f}
          />
        ) : null}
        <Dimension from={[topA[0], dimY]} to={[topB[0], dimY]} text={`${km(horizonA + horizonB)} in all`} font={f} below={false} />
      </g>
    );
  }
}
