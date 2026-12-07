/**
 * How long the radio reach takes over all 720 bearings out to 100 km, for one radio, over the hardest ground: flat sea
 * level everywhere (every sample near the ray, from a low and from a high aerial) and very rough ground. Run by hand
 * (`node scripts/bench-radio-reach.ts`); it is not part of the test suite, since timings vary from one machine to another.
 */
import { RANGE_BEARINGS, RANGE_RADIOS, radioReachOf, rangeDistances, viewshedOf } from "../packages/shared/src/index.ts";

const distances = Float64Array.from(rangeDistances());
const samples = distances.length;

function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const flat = new Float32Array(RANGE_BEARINGS * samples);
const rough = new Float32Array(RANGE_BEARINGS * samples);
const random = seeded(7);
for (let b = 0; b < RANGE_BEARINGS; b += 1)
  for (let i = 0; i < samples; i += 1) {
    const d = distances[i]!;
    rough[b * samples + i] = 400 + 300 * Math.sin(d / 3000 + b) + 120 * Math.sin(d / 700 + 2 * b) + 200 * random();
  }

const cases = [
  { name: "flat sea, aerial 10 m, station 1.5 m", heights: flat, groundMeters: 0, aerialMeters: 10, stationMeters: 1.5 },
  { name: "flat sea, aerial 1000 m, station 1.5 m", heights: flat, groundMeters: 0, aerialMeters: 1000, stationMeters: 1.5 },
  { name: "rough ground, aerial 2 m, station 1.5 m", heights: rough, groundMeters: 500, aerialMeters: 2, stationMeters: 1.5 },
  { name: "rough ground, summit 1300 m, station 1.5 m", heights: rough, groundMeters: 1300, aerialMeters: 1.5, stationMeters: 1.5 },
];

for (const test of cases) {
  for (const radio of RANGE_RADIOS) {
    const input = { ...test, bearings: RANGE_BEARINGS, distances, radio: radio.id };
    radioReachOf(input);
    const times: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const started = performance.now();
      radioReachOf(input);
      times.push(performance.now() - started);
    }
    times.sort((a, b) => a - b);
    console.log(
      `${test.name.padEnd(44)} ${radio.id.padEnd(11)} median ${times[2]!.toFixed(0).padStart(4)} ms, worst ${times[4]!.toFixed(0).padStart(4)} ms`,
    );
  }
  const started = performance.now();
  viewshedOf({ ...test, bearings: RANGE_BEARINGS, distances });
  console.log(`${test.name.padEnd(44)} line of sight alone: ${(performance.now() - started).toFixed(0)} ms`);
}
