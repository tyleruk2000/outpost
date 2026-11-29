/**
 * Country lookups stay quick: a route's coverage samples a point every 5 km, a map's
 * country is looked at on a grid of 289 points, and both run on a Raspberry Pi.
 *
 * Measured in units of a calibration loop run beside them (`work-cost.ts`), not in
 * milliseconds: a budget of 250 ms failed at 711 on a machine shared with a full test run,
 * where the lookups alone take a fraction of it. The budgets are a few times what the
 * work costs now; a slow path (every outline scanned for every point, the outlines
 * decoded again) costs many times more.
 */
import { describe, expect, it } from "vitest";
import { countryOfPoint } from "../src/modules/layers/borders.ts";
import { countryOfArea } from "../src/modules/maps/map-data.ts";
import { coverageOf } from "../src/modules/roads/coverage.ts";
import { costInUnits } from "./work-cost.ts";

/** In calibration units; what each costs here is printed as the test runs. */
const BUDGET = { points: 30, route: 12, area: 5 };

/**
 * A spread of points over Europe, none repeated, so no answer is remembered: each round
 * moves them all by a little more than the resolution answers are remembered at.
 */
function points(count: number, round: number): Array<{ lat: number; lon: number }> {
  return Array.from({ length: count }, (_, i) => ({
    lat: 36 + ((i * 7919) % 2400) / 100 + round * 0.0001,
    lon: -9 + ((i * 104729) % 3700) / 100 + round * 0.0001,
  }));
}

const shift = (round: number) => round * 0.0001;

const report = (what: string, cost: { units: number; ms: number; unitMs: number }) =>
  console.info(`${what}: ${cost.units.toFixed(2)} units (${cost.ms.toFixed(1)} ms; a unit ${cost.unitMs.toFixed(1)} ms)`);

describe("how much work country lookups are", () => {
  it("2,000 points", () => {
    countryOfPoint(51.5, -0.12); // the outlines decoded once
    const rounds = Array.from({ length: 5 }, (_, round) => points(2000, round));
    const cost = costInUnits((round) => {
      for (const p of rounds[round]!) countryOfPoint(p.lat, p.lon);
    });
    report("2,000 country lookups", cost);
    expect(cost.units).toBeLessThan(BUDGET.points);
  });

  it("a long route's coverage, and a map's country", () => {
    const route = costInUnits((round) => {
      coverageOf(
        [
          { lat: 51.5074 + shift(round), lon: -0.1278 },
          { lat: 41.9028 + shift(round), lon: 12.4964 },
          { lat: 59.3293 + shift(round), lon: 18.0686 },
        ],
        [],
        [],
        () => null,
      );
    });
    report("coverage London–Rome–Stockholm", route);
    expect(route.units).toBeLessThan(BUDGET.route);
    const area = costInUnits((round) => {
      countryOfArea([5.71 + shift(round), 45.13 + shift(round), 6.47, 45.6], null);
    });
    report("one map's country (289 points)", area);
    expect(area.units).toBeLessThan(BUDGET.area);
  });
});
