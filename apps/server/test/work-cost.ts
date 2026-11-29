/**
 * How much work something is: this thread's CPU time for it, against its CPU time for a
 * fixed piece of work run in the same process at the same moment, rather than wall time.
 *
 * A budget in milliseconds judged the machine: a lookup that takes 60 ms alone took 711
 * on four cores shared with a full test run. Here the work and a calibration loop are
 * timed in turn, several times, in CPU time, which the machine's other work does not add
 * to; dividing by the calibration takes out how fast the machine is (this one or a Pi).
 * What is compared is the ratio, which a slow path (a scan of every outline, an answer
 * decoded again each time) multiplies many times over and the machine's load does not.
 */

/** A square of `sides` corners about (0, 0), for the calibration's point-in-polygon tests. */
function ring(sides: number): Float64Array {
  const out = new Float64Array(sides * 2);
  for (let i = 0; i < sides; i += 1) {
    const angle = (i / sides) * Math.PI * 2;
    const r = 10 + (i % 7);
    out[i * 2] = Math.cos(angle) * r;
    out[i * 2 + 1] = Math.sin(angle) * r;
  }
  return out;
}

const CALIBRATION_RING = ring(500);
let sink = 0;

/**
 * One unit of work: 2,000 points tested against a ring of 500 corners by ray casting, a
 * million edge tests, the kind of arithmetic a country lookup does. A few milliseconds.
 */
export function calibrationUnit(): void {
  const xy = CALIBRATION_RING;
  const n = xy.length / 2;
  let inside = 0;
  for (let p = 0; p < 2000; p += 1) {
    const x = ((p * 7919) % 3000) / 100 - 15;
    const y = ((p * 104729) % 3000) / 100 - 15;
    let odd = false;
    for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
      const xi = xy[i * 2]!;
      const yi = xy[i * 2 + 1]!;
      const xj = xy[j * 2]!;
      const yj = xy[j * 2 + 1]!;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
    }
    if (odd) inside += 1;
  }
  sink += inside;
}

/** Milliseconds of this thread's own CPU time: a moment the machine gives to other work is not counted. */
const cpuMs = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};

const timed = (work: () => void): number => {
  const start = cpuMs();
  work();
  return cpuMs() - start;
};

/**
 * `work`'s cost in calibration units: this thread's CPU time over `rounds` runs of it, over
 * its CPU time for as many runs of `calibrationUnit` (five at a time, so that each reading
 * is well above the clock's steps), the two taken in turn. CPU time leaves out the moments
 * the machine gave to others, so the whole of each is added up rather than the fastest
 * kept: the system's accounting can make one short reading nothing. `work` is told which
 * round it is, so that work whose answers are remembered can ask something new each round.
 */
export function costInUnits(work: (round: number) => void, rounds = 5): { units: number; ms: number; unitMs: number } {
  let ms = 0;
  let unitMs = 0;
  calibrationUnit(); // compiled before it is timed
  for (let round = 0; round < rounds; round += 1) {
    unitMs +=
      timed(() => {
        for (let i = 0; i < 5; i += 1) calibrationUnit();
      }) / 5;
    ms += timed(() => work(round));
  }
  // Keeps the calibration's answer alive, so that it is not optimised away.
  if (sink < 0) throw new Error("unreachable");
  return { units: ms / unitMs, ms: ms / rounds, unitMs: unitMs / rounds };
}
