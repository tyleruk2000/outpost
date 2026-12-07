/** Walking over the terrain in Safari on an iPhone, with a finger (walking-terrain.ts). */
import { test } from "./fixtures";
import { walkingRouteOverHills, walkOverTerrain } from "./walking-terrain";

test("reachable on foot over the terrain, by touch", async ({ page }, info) => {
  test.setTimeout(180_000);
  await walkOverTerrain(page, info, (target) => target.tap(), false);
});

test.describe("on an iPad held upright", () => {
  // An iPad held upright has the phone's Directions (maps-redesign.md, part 4): the picker over the whole screen, and the
  // route's sheet as a 24rem panel at the leading edge, with the climb under the totals and the steps a page of it.
  test.use({ viewport: { width: 820, height: 1180 } });

  test("a walking route timed over the hills, by touch", async ({ page }, info) => {
    test.setTimeout(180_000);
    await walkingRouteOverHills(page, info, (target) => target.tap(), false);
  });
});
