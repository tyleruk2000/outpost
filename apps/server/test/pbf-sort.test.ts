/**
 * The country file's reader sorts the ids a round asks for. As one sort of the whole run that was a
 * single stretch of work, 1.1 s on a Pi 5 for England (27 December 2026), in which the server answered
 * nothing. It is sorted a part at a time, with a turn offered to the thread's other work between parts.
 */
import { describe, expect, it } from "vitest";
import { sortUnique } from "../src/core/geo/pbf.ts";

/** Repeatable numbers below `below`: the same run every time, so a failure can be had again. */
function numbers(count: number, below: number, seed = 7): Float64Array {
  const out = new Float64Array(count);
  let state = seed;
  for (let i = 0; i < count; i += 1) {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    out[i] = state % below;
  }
  return out;
}

const plain = (ids: Float64Array, count: number) => [...new Set(ids.subarray(0, count))].sort((a, b) => a - b);

describe("sorting a round's ids", () => {
  it.each([
    ["few repeats", 200_000, 5_000_000_000],
    ["mostly repeats", 200_000, 50],
    ["all the same", 100_000, 1],
    ["fewer than a part", 900, 400],
    ["none", 0, 10],
  ])("leaves them in order with each once: %s", async (_name, count, below) => {
    const ids = numbers(count + 10, below);
    const expected = plain(ids, count);
    const unique = await sortUnique(ids, count, async () => {}, 1_000);
    expect(unique).toBe(expected.length);
    expect(Array.from(ids.subarray(0, unique))).toEqual(expected);
  });

  it("offers the thread's other work a turn after every part, not once at the end", async () => {
    let turns = 0;
    const ids = numbers(400_000, 5_000_000_000);
    await sortUnique(
      ids,
      400_000,
      async () => {
        turns += 1;
      },
      10_000,
    );
    // Forty parts of 10,000 at the least, and the passes that divide the run into them.
    expect(turns).toBeGreaterThan(40);
  });
});
